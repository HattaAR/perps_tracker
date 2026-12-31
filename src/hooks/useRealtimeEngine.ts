import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpotMetaLookup } from '../domain';
import { trackerDb, type WatchlistWalletRecord } from '../db/trackerDb';
import { rateLimitQueue } from '../services/rateLimitQueue';
import {
  DEFAULT_SWEEP_INTERVAL_MODE,
  type BackgroundSyncProgress,
  type SweepIntervalMode,
} from '../services/sweepEngine';
import { SweepWorkerClient } from '../services/sweepWorkerClient';
import {
  TabLockManager,
  type TabBusMessage,
  type TabLockRole,
} from '../services/tabLock';
import {
  HyperliquidWsManager,
  selectWsUserFillsTargets,
  type WsConnectionStatus,
} from '../services/wsManager';
import { liveMidsStore } from '../store/liveMidsStore';
import { sweepProgressStore } from '../store/sweepProgressStore';

export interface RealtimeEngineState {
  role: TabLockRole;
  /** `false` until initial leader election completes (prevents Tab 2 from firing transient REST calls on boot). */
  roleResolved: boolean;
  /** Strictly `true` ONLY when `roleResolved && role === 'leader'`. */
  isLeader: boolean;
  /** Strictly `true` ONLY when `roleResolved && role === 'passive'`. */
  isPassive: boolean;
  leaderId: string | null;
  wsStatus: WsConnectionStatus;
  wsSubscribedUsers: string[];
  /** Debounced counter incremented when `CACHE_UPDATED` arrives (keeps Passive Tab feeds live). */
  cacheSyncTick: number;
  takeOverLeadership: () => void;
  refreshAll: () => void;
  stopRefreshAll: () => void;
  syncWalletsNow: (addresses: readonly string[]) => void;
  syncPortfolios: (options?: { force?: boolean; addresses?: readonly string[] }) => void;
}

interface UseRealtimeEngineParams {
  wallets: readonly WatchlistWalletRecord[];
  activeAddress: string | null;
  activeHip3Dexs: readonly string[];
  spotLookup: SpotMetaLookup | null;
  sweepIntervalMode?: SweepIntervalMode;
  onLeaderChange?: (role: TabLockRole) => void;
  /** Optional custom TabLockManager factory for deterministic unit tests. */
  createTabLock?: (options: {
    onRoleChange: (role: TabLockRole, leaderId: string | null) => void;
    onBusMessage: (msg: TabBusMessage) => void;
  }) => TabLockManager;
}

const CACHE_UPDATED_DEBOUNCE_MS = 1_000;

/**
 * Coordinates Single-Tab Execution Lock, Dedicated Sweep Web Worker (off-main-thread
 * `700 w/mnt` Rate-Limit Queue + Smart Tier `IDLE`/`MM` + WIB Auto-Pruning),
 * `visibilitychange` Auto-Pause, and Native WebSocket Manager (`allMids` + `<= 8` `userFills`).
 *
 * IMPORTANT:
 * - Only the Leader Tab spawns the Dedicated Sweep Web Worker and WebSocket.
 * - Passive Tabs wait on `roleResolved` (0 transient REST calls on boot), run 0 Workers/WS,
 *   and listen for `CACHE_UPDATED` + `SWEEP_PROGRESS` via `BroadcastChannel`.
 * - Pushes Worker `PROGRESS` into isolated `sweepProgressStore` (`useSyncExternalStore`) so
 *   `App.tsx` experiences ZERO re-renders during background sweeps!
 * - Never subscribes to `liveMidsStore` ticks (keeping `PnlChart` at 0 re-renders).
 */
export function useRealtimeEngine({
  wallets,
  activeAddress,
  activeHip3Dexs,
  spotLookup,
  sweepIntervalMode = DEFAULT_SWEEP_INTERVAL_MODE,
  onLeaderChange,
  createTabLock,
}: UseRealtimeEngineParams): RealtimeEngineState {
  const [role, setRole] = useState<TabLockRole>('passive');
  const [roleResolved, setRoleResolved] = useState(false);
  const [leaderId, setLeaderId] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('offline');
  const [cacheSyncTick, setCacheSyncTick] = useState(0);

  const spotLookupRef = useRef<SpotMetaLookup | null>(spotLookup);
  spotLookupRef.current = spotLookup;

  const onLeaderChangeRef = useRef(onLeaderChange);
  onLeaderChangeRef.current = onLeaderChange;

  const createTabLockRef = useRef(createTabLock);
  createTabLockRef.current = createTabLock;

  const tabLockRef = useRef<TabLockManager | null>(null);
  const wsRef = useRef<HyperliquidWsManager | null>(null);
  const workerClientRef = useRef<SweepWorkerClient | null>(null);
  const activeAddressRef = useRef<string | null>(activeAddress);
  activeAddressRef.current = activeAddress;
  const intervalModeRef = useRef<SweepIntervalMode>(sweepIntervalMode);
  intervalModeRef.current = sweepIntervalMode;

  const pinnedAddresses = useMemo(
    () => wallets.filter((w) => w.pinned).map((w) => w.address),
    [wallets],
  );

  const wsSubscribedUsers = useMemo(
    () => selectWsUserFillsTargets(activeAddress, pinnedAddresses),
    [activeAddress, pinnedAddresses],
  );

  // Initialize TabLock + Dedicated Sweep Worker Client + HyperliquidWsManager once on mount
  useEffect(() => {
    let unmounted = false;
    let cacheSyncTimer: ReturnType<typeof setTimeout> | null = null;

    const bumpCacheSyncDebounced = () => {
      if (unmounted) return;
      if (cacheSyncTimer !== null) return;
      cacheSyncTimer = globalThis.setTimeout(() => {
        cacheSyncTimer = null;
        if (!unmounted) {
          setCacheSyncTick((n) => n + 1);
        }
      }, CACHE_UPDATED_DEBOUNCE_MS);
    };

    const workerClient = new SweepWorkerClient({
      intervalMode: intervalModeRef.current,
      onProgress: (prog) => {
        sweepProgressStore.setProgress(prog);
        tabLockRef.current?.broadcastSweepProgress(prog);
      },
      onCacheUpdated: (detail) => {
        tabLockRef.current?.broadcastCacheUpdated(detail.address, detail.kind);
        if (detail.kind === 'fills' || detail.kind === 'ledger') {
          bumpCacheSyncDebounced();
        }
      },
      on429Backoff: (backoffUntilMs) => {
        // Synchronize Worker HTTP 429 backoff -> Main Thread active queue
        rateLimitQueue.applyExternalBackoff(backoffUntilMs);
      },
    });
    // Synchronize Main Thread HTTP 429 backoff -> Worker background queue
    rateLimitQueue.set429BackoffListener((backoffUntilMs) => {
      workerClient.notifyExternal429Backoff(backoffUntilMs);
    });
    workerClient.setActiveAddress(activeAddressRef.current);
    workerClient.setPaused(typeof document !== 'undefined' ? document.hidden : false);

    const wsManager = new HyperliquidWsManager({
      db: trackerDb,
      midsStore: liveMidsStore,
      getSpotLookup: () => spotLookupRef.current,
      onStatusChange: (nextStatus) => {
        if (!unmounted) setWsStatus(nextStatus);
      },
      onReconnectCatchUp: (users) => {
        if (tabLockRef.current?.isLeader()) {
          workerClient.catchUpAfterReconnect(users);
        }
      },
      onHip3DexDetected: (addr, dex) => {
        workerClient.registerDetectedHip3Dex(addr, dex);
      },
      onUserFillsReceived: ({ address }) => {
        tabLockRef.current?.broadcastCacheUpdated(address, 'fills');
        bumpCacheSyncDebounced();
      },
    });

    const applyRole = (nextRole: TabLockRole, nextLeaderId: string | null) => {
      if (unmounted) return;
      setRole(nextRole);
      setRoleResolved(true);
      setLeaderId(nextLeaderId);

      if (nextRole === 'leader') {
        rateLimitQueue.setPaused(false);
        wsManager.connect();
        workerClient.setPaused(typeof document !== 'undefined' ? document.hidden : false);
        workerClient.start();
      } else {
        // Passive tab: terminate Worker completely & silence main-thread queue
        workerClient.stop();
        wsManager.disconnect();
        rateLimitQueue.clearPending('background');
        rateLimitQueue.clearPending('ledger');
        rateLimitQueue.clearPending('fills');
        rateLimitQueue.setPaused(true);
        setWsStatus('offline');
      }

      onLeaderChangeRef.current?.(nextRole);
    };

    const tabLockOptions = {
      onRoleChange: (nextRole: TabLockRole, nextLeader: string | null) => {
        applyRole(nextRole, nextLeader);
      },
      onBusMessage: (msg: TabBusMessage) => {
        if (msg.type === 'SWEEP_PROGRESS' && msg.payload && typeof msg.payload === 'object') {
          sweepProgressStore.setProgress(msg.payload as BackgroundSyncProgress);
        } else if (msg.type === 'CACHE_UPDATED') {
          bumpCacheSyncDebounced();
        }
      },
    };

    const tabLock = createTabLockRef.current
      ? createTabLockRef.current(tabLockOptions)
      : new TabLockManager(tabLockOptions);

    workerClientRef.current = workerClient;
    wsRef.current = wsManager;
    tabLockRef.current = tabLock;

    // Auto-pause background sweep scheduling when tab is hidden / browser minimized
    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (tabLockRef.current?.isLeader()) {
        workerClient.setPaused(document.hidden);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    void tabLock.start().then((initialRole) => {
      if (unmounted) return;
      applyRole(initialRole, tabLock.getLeaderId());
    });

    const handleBeforeUnload = () => {
      workerClient.stop();
      tabLock.destroy();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      unmounted = true;
      if (cacheSyncTimer !== null) {
        globalThis.clearTimeout(cacheSyncTimer);
        cacheSyncTimer = null;
      }
      rateLimitQueue.set429BackoffListener(undefined);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      workerClient.stop();
      wsManager.disconnect();
      tabLock.destroy();
      workerClientRef.current = null;
      wsRef.current = null;
      tabLockRef.current = null;
    };
  }, []);

  // Keep WS `userFills` target list (<= 8 unique users) & active wallet synced dynamically
  useEffect(() => {
    wsRef.current?.setUserTargets(activeAddress, pinnedAddresses);
    workerClientRef.current?.setActiveAddress(activeAddress);
  }, [activeAddress, pinnedAddresses]);

  // Keep Worker sweep interval mode (`1m | 2m | 5m | manual`) synced dynamically
  useEffect(() => {
    workerClientRef.current?.setIntervalMode(sweepIntervalMode);
  }, [sweepIntervalMode]);

  // Keep WS dynamic HIP-3 `allMids` synced to active wallet's HIP-3 DEXes
  const hip3Key = activeHip3Dexs.join(',');
  useEffect(() => {
    wsRef.current?.setActiveHip3Dexs(activeHip3Dexs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hip3Key]);

  const takeOverLeadership = useCallback(() => {
    tabLockRef.current?.takeOverLeadership();
  }, []);

  const refreshAll = useCallback(() => {
    if (!tabLockRef.current?.isLeader()) return;
    workerClientRef.current?.forceRefreshAll();
  }, []);

  const stopRefreshAll = useCallback(() => {
    workerClientRef.current?.cancelCurrentCycle();
  }, []);

  const syncWalletsNow = useCallback((addresses: readonly string[]) => {
    if (!tabLockRef.current?.isLeader()) return;
    workerClientRef.current?.syncWalletsNow(addresses);
  }, []);

  const syncPortfolios = useCallback(
    (options?: { force?: boolean; addresses?: readonly string[] }) => {
      if (!tabLockRef.current?.isLeader()) return;
      workerClientRef.current?.syncPortfolios(options);
    },
    [],
  );

  const isLeader = roleResolved && role === 'leader';
  const isPassive = roleResolved && role === 'passive';

  return {
    role,
    roleResolved,
    isLeader,
    isPassive,
    leaderId,
    wsStatus: isLeader ? wsStatus : 'offline',
    wsSubscribedUsers,
    cacheSyncTick,
    takeOverLeadership,
    refreshAll,
    stopRefreshAll,
    syncWalletsNow,
    syncPortfolios,
  };
}
