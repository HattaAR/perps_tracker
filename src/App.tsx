import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Lock, RefreshCw, Square } from 'lucide-react';
import {
  buildSpotMetaLookup,
  computeOverviewKpis,
  type RealizedPnlScope,
  type WatchlistFilterMode,
  type WatchlistSortMode,
} from './domain';
import type { SpotMeta } from './schemas/hyperliquidApi';
import {
  pruneStaleDailyData,
  trackerDb,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from './db/trackerDb';
import {
  createSeedWatchlistRecords,
  useWatchlistStore,
} from './store/watchlistStore';
import type { WatchlistImportMode } from './services/watchlistBackup';
import type { SweepIntervalMode } from './services/sweepEngine';
import { MAX_WS_USER_FILLS_SUBSCRIPTIONS } from './services/wsManager';
import {
  WatchlistSidebar,
  type AppActiveView,
} from './components/layout/WatchlistSidebar';
import {
  OverviewPage,
  type OverviewNavigateTarget,
} from './components/overview/OverviewPage';
import { WalletHeader } from './components/wallet/WalletHeader';
import { KpiStrip } from './components/wallet/KpiStrip';
import { PnlChart } from './components/wallet/PnlChart';
import { WalletDetailTabs } from './components/tabs/WalletDetailTabs';
import { TodayFillsPanel } from './components/activity/TodayFillsPanel';
import { TodayTransfersPanel } from './components/activity/TodayTransfersPanel';
import {
  FillsCapWarningBanner,
  FriendlyErrorBanner,
  PassiveModeBanner,
  WalletIdleEmptyState,
  WalletLoadingSkeleton,
} from './components/states/WalletStates';
import { AddWalletSmartPasteModal } from './components/modals/AddWalletSmartPasteModal';
import { EditWalletModal } from './components/modals/EditWalletModal';
import { BackupJsonModal } from './components/modals/BackupJsonModal';
import {
  ToastContainer,
  type ToastItem,
} from './components/ui/ToastContainer';
import { useRealtimeEngine } from './hooks/useRealtimeEngine';
import {
  useSingleWalletData,
  type DetailTabId,
  type PortfolioPeriodKey,
  type PortfolioScope,
} from './hooks/useSingleWalletData';
import { useThrottledValue } from './hooks/useThrottledValue';
import { useSweepProgress } from './store/sweepProgressStore';
import { shortenAddress } from './utils/format';

const MAX_PINNED_LIVE_WS = MAX_WS_USER_FILLS_SUBSCRIPTIONS - 1;

interface CompactSweepStripProps {
  totalWallets: number;
  mmWalletCount: number;
  nonMmWalletCount: number;
  positionsSyncedCount: number;
  nonMmFillsSyncedCount: number;
  ledgerSyncedCount: number;
  isLeader: boolean;
  sweepIntervalMode: SweepIntervalMode;
  onSelectOverview: () => void;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
}

/**
 * Isolated leaf strip subscribing directly to `sweepProgressStore` so Worker
 * `PROGRESS` ticks NEVER re-render `App.tsx`, `WatchlistSidebar`, or `PnlChart`.
 */
const CompactSweepStrip = memo(function CompactSweepStrip({
  totalWallets,
  mmWalletCount,
  nonMmWalletCount,
  positionsSyncedCount,
  nonMmFillsSyncedCount,
  ledgerSyncedCount,
  isLeader,
  sweepIntervalMode,
  onSelectOverview,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
}: CompactSweepStripProps) {
  const sweepProgress = useSweepProgress();

  const posCount = Math.min(
    totalWallets,
    sweepProgress.running ? sweepProgress.positionsSynced : positionsSyncedCount,
  );
  const nonMmFillsCount = Math.min(
    nonMmWalletCount,
    sweepProgress.running
      ? (sweepProgress.nonMmFillsSynced ??
        Math.min(nonMmWalletCount, sweepProgress.fillsSynced))
      : nonMmFillsSyncedCount,
  );
  const ledgerCount = Math.min(
    totalWallets,
    sweepProgress.running ? sweepProgress.ledgerSynced : ledgerSyncedCount,
  );

  return (
    <div
      aria-label="Kontrol Sapuan Ringkas"
      className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.05] text-[11.5px]"
    >
      <div className="flex flex-wrap items-center gap-2.5 text-[#6E7785] tabular-nums-strict">
        <button
          type="button"
          onClick={onSelectOverview}
          className="inline-flex items-center gap-1.5 text-[#8B94A3] hover:text-[#F5F7FA] font-medium transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Overview</span>
        </button>
        <span className="text-[#38404D]">·</span>
        <span className="inline-flex items-center gap-1.5 text-[#8B94A3]">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              !isLeader
                ? 'bg-[#94A3B8]'
                : sweepProgress.running
                  ? 'bg-[#D4F63D] animate-pulse'
                  : 'bg-[#22C55E]'
            }`}
          />
          <span>
            Positions {posCount}/{totalWallets} · Fills {nonMmFillsCount}/{nonMmWalletCount}
            {mmWalletCount > 0 ? ` (${mmWalletCount} MM on-demand)` : ''} · Ledger {ledgerCount}/
            {totalWallets}
          </span>
        </span>
      </div>

      {!isLeader ? (
        <span className="inline-flex items-center gap-1.5 text-[11px] text-[#8B94A3]">
          <Lock className="w-3 h-3 text-[#F59E0B]" />
          <span>Mode Pasif · Read-Cache</span>
        </span>
      ) : (
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Interval sapuan latar belakang"
            className="h-[26px] rounded-[7px] bg-[#11141A] border border-white/[0.06] p-0.5 inline-flex items-center"
          >
            {(
              [
                { mode: '1m', label: '1m' },
                { mode: '2m', label: '2m' },
                { mode: '5m', label: '5m' },
                { mode: 'manual', label: 'Manual' },
              ] as const
            ).map((opt) => {
              const active = sweepIntervalMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeSweepIntervalMode(opt.mode)}
                  className={`h-full px-1.5 rounded-[5px] text-[10.5px] tabular-nums-strict transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#161B22] text-[#D4F63D] font-semibold'
                      : 'text-[#6E7785] hover:text-[#E5E7EB]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {sweepProgress.running ? (
            <button
              type="button"
              onClick={onCancelSweep}
              className="h-[26px] px-2.5 rounded-[7px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FEF08A] transition-colors cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>Hentikan Sapuan</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRefreshAll}
              disabled={totalWallets === 0}
              className="h-[26px] px-2.5 rounded-[7px] hover:bg-white/[0.05] disabled:opacity-40 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh Semua</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export function App() {
  const wallets = useWatchlistStore((s) => s.wallets);
  const selectedAddress = useWatchlistStore((s) => s.selectedAddress);
  const uiPrefs = useWatchlistStore((s) => s.uiPrefs);
  const selectAddress = useWatchlistStore((s) => s.selectAddress);
  const addWallets = useWatchlistStore((s) => s.addWallets);
  const updateWallet = useWatchlistStore((s) => s.updateWallet);
  const removeWallet = useWatchlistStore((s) => s.removeWallet);
  const togglePin = useWatchlistStore((s) => s.togglePin);
  const setUiPrefs = useWatchlistStore((s) => s.setUiPrefs);
  const exportJson = useWatchlistStore((s) => s.exportJson);
  const importJson = useWatchlistStore((s) => s.importJson);
  const hydrateFromDb = useWatchlistStore((s) => s.hydrateFromDb);
  const syncWalletsFromExternal = useWatchlistStore((s) => s.syncWalletsFromExternal);

  const [activeView, setActiveView] = useState<AppActiveView>('overview');
  const [activeTab, setActiveTab] = useState<DetailTabId>('perp');
  const [pendingScrollToTransfers, setPendingScrollToTransfers] = useState(false);
  const [realizedScope, setRealizedScope] = useState<RealizedPnlScope>('ALL');
  const [portfolioScope, setPortfolioScope] = useState<PortfolioScope>('ALL');
  const [excludeMarketMakers, setExcludeMarketMakers] = useState(true);
  const [feedRefreshSignal, setFeedRefreshSignal] = useState(0);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<WatchlistWalletRecord | null>(null);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const dbHydratedRef = useRef(false);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
    toastTimersRef.current.set(id, timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Hydrate watchlist from Dexie & run WIB auto-pruning on app mount
  useEffect(() => {
    let active = true;
    void (async () => {
      await pruneStaleDailyData(undefined, trackerDb).catch(() => {});
      await hydrateFromDb(trackerDb).catch(() => {});
      if (active) {
        dbHydratedRef.current = true;
      }
    })();
    return () => {
      active = false;
    };
  }, [hydrateFromDb]);

  // Cross-tab live sync for `wallets` table (Dexie BroadcastChannel + localStorage `storage` event)
  const liveDbWallets = useLiveQuery(
    () => trackerDb.wallets.orderBy('sortOrder').toArray(),
    [],
    undefined,
  );

  useEffect(() => {
    if (!dbHydratedRef.current || !liveDbWallets) return;
    syncWalletsFromExternal(liveDbWallets);
  }, [liveDbWallets, syncWalletsFromExternal]);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== 'hl-tracker-watchlist-v1') return;
      void trackerDb.wallets
        .orderBy('sortOrder')
        .toArray()
        .then((records) => {
          syncWalletsFromExternal(records);
        })
        .catch(() => {});
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [syncWalletsFromExternal]);

  // Live Dexie snapshot query ONLY (NEVER scans raw `fillsToday` table!),
  // throttled at 500ms so Sidebar & Top Aggregation Bar never re-render 22x/sec during sweeps.
  const rawLiveSnapshots = useLiveQuery(() => trackerDb.walletSnapshots.toArray(), [], []);
  const liveSnapshots = useThrottledValue(rawLiveSnapshots, 500);

  const snapshotsByAddress = useMemo(() => {
    const map = new Map<string, WalletSnapshotRecord>();
    for (const snap of liveSnapshots) {
      map.set(snap.address.toLowerCase(), snap);
    }
    return map;
  }, [liveSnapshots]);

  // O(W) lightweight Overview snapshot summary (never reads raw `fillsToday`),
  // synced with `excludeMarketMakers` so Sidebar high-liq dot matches Overview 1:1.
  const overviewSnapshotSummary = useMemo(
    () =>
      computeOverviewKpis({
        wallets,
        snapshots: liveSnapshots,
        excludeMarketMakers,
      }),
    [wallets, liveSnapshots, excludeMarketMakers],
  );

  const activeWalletRecord = useMemo(
    () => wallets.find((w) => w.address === selectedAddress) ?? null,
    [wallets, selectedAddress],
  );

  const existingAddresses = useMemo(() => wallets.map((w) => w.address), [wallets]);

  const totalPinnedCount = useMemo(
    () => wallets.filter((w) => w.pinned).length,
    [wallets],
  );

  const effectiveAddress = selectedAddress ?? wallets[0]?.address ?? null;
  const activeWalletAddressForEngine = activeView === 'wallet' ? effectiveAddress : null;

  // Track active HIP-3 DEXes from Dexie snapshot for dynamic WS allMids subscription
  const activeHip3DexsFromSnapshot = useMemo(() => {
    if (!activeWalletAddressForEngine) return [] as string[];
    const snap = snapshotsByAddress.get(activeWalletAddressForEngine);
    return snap?.activeHip3Dexs.map((d) => d.dex) ?? [];
  }, [activeWalletAddressForEngine, snapshotsByAddress]);

  const handleLeaderChange = useCallback(
    (nextRole: 'leader' | 'passive') => {
      if (nextRole === 'passive') {
        pushToast({
          tone: 'warning',
          title: 'Tab beralih ke Mode Pasif',
          description: 'Tab lain mengambil alih sinkronisasi API & WebSocket.',
        });
      }
    },
    [pushToast],
  );

  const cachedSpotMetaRecord = useLiveQuery(
    () => trackerDb.metaCache.get('spotMeta'),
    [],
    undefined,
  );
  const cachedSpotLookup = useMemo(
    () =>
      cachedSpotMetaRecord?.data
        ? buildSpotMetaLookup(cachedSpotMetaRecord.data as SpotMeta)
        : null,
    [cachedSpotMetaRecord],
  );

  const sweepIntervalMode: SweepIntervalMode = uiPrefs.sweepIntervalMode ?? '2m';

  // Realtime Engine: Single-Tab Lock + Dedicated Sweep Web Worker (700w + 400w) + WS + Visibility Auto-Pause
  // NOTE: Never subscribes to `liveMidsStore` OR `sweepProgressStore`, so neither price ticks nor sweep progress re-render App!
  const realtime = useRealtimeEngine({
    wallets,
    activeAddress: activeWalletAddressForEngine,
    activeHip3Dexs: activeHip3DexsFromSnapshot,
    spotLookup: cachedSpotLookup,
    sweepIntervalMode,
    onLeaderChange: handleLeaderChange,
  });

  // Debounce Overview Unified Feed reloads (2,000ms) across BOTH snapshot batches & cross-tab CACHE_UPDATED events
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFeedRefreshSignal((n) => n + 1);
    }, 2_000);
    return () => window.clearTimeout(timer);
  }, [liveSnapshots, realtime.cacheSyncTick]);

  const handleChangeSweepIntervalMode = useCallback(
    (mode: SweepIntervalMode) => {
      setUiPrefs({ sweepIntervalMode: mode });
    },
    [setUiPrefs],
  );

  const handleToggleCollapseSidebar = useCallback(() => {
    setUiPrefs({ sidebarCollapsed: !useWatchlistStore.getState().uiPrefs.sidebarCollapsed });
  }, [setUiPrefs]);

  const handleChangeSidebarFilter = useCallback(
    (filter: WatchlistFilterMode) => {
      setUiPrefs({
        sidebarFilter: filter === 'PERP_ACTIVE' ? 'PERP' : filter,
      });
    },
    [setUiPrefs],
  );

  const handleChangeSidebarSort = useCallback(
    (sortBy: WatchlistSortMode) => {
      setUiPrefs({ sortBy });
    },
    [setUiPrefs],
  );

  const handleToggleHideBalances = useCallback(() => {
    setUiPrefs({ hideBalances: !useWatchlistStore.getState().uiPrefs.hideBalances });
  }, [setUiPrefs]);

  const handleToggleExcludeMarketMakers = useCallback(() => {
    setExcludeMarketMakers((prev) => !prev);
  }, []);

  const handleOpenAddModal = useCallback(() => setIsAddModalOpen(true), []);
  const handleCloseAddModal = useCallback(() => setIsAddModalOpen(false), []);
  const handleOpenEditModal = useCallback((w: WatchlistWalletRecord) => setEditingWallet(w), []);
  const handleCloseEditModal = useCallback(() => setEditingWallet(null), []);
  const handleOpenBackupModal = useCallback(() => setIsBackupModalOpen(true), []);
  const handleCloseBackupModal = useCallback(() => setIsBackupModalOpen(false), []);

  // Only load heavy single-wallet Lane 3 detail when viewing Wallet Detail (saves quota on Overview!)
  const wallet = useSingleWalletData(
    activeWalletAddressForEngine,
    activeTab,
    realtime.isLeader,
  );

  const handleSelectOverview = useCallback(() => {
    setActiveView('overview');
    setPendingScrollToTransfers(false);
  }, []);

  const handleSelectAddress = useCallback(
    (address: string) => {
      selectAddress(address);
      setActiveTab('perp');
      setPendingScrollToTransfers(false);
      setActiveView('wallet');
    },
    [selectAddress],
  );

  const handleNavigateFromOverview = useCallback(
    (target: OverviewNavigateTarget) => {
      selectAddress(target.address);
      setActiveTab(target.tab ?? 'perp');
      setPendingScrollToTransfers(Boolean(target.scrollToTransfers));
      setActiveView('wallet');
    },
    [selectAddress],
  );

  // Scroll smoothly to Transfers panel when user clicks a Transfer row in Overview Unified Feed
  useEffect(() => {
    if (
      activeView !== 'wallet' ||
      !pendingScrollToTransfers ||
      wallet.isLoading ||
      !wallet.equity
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      const el = document.getElementById('today-transfers-panel');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setPendingScrollToTransfers(false);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [activeView, pendingScrollToTransfers, wallet.isLoading, wallet.equity]);

  // Memoized stable callbacks for React.memo(PnlChart)
  const handleChangePortfolioPeriod = useCallback(
    (period: PortfolioPeriodKey) => {
      setUiPrefs({ portfolioPeriod: period });
    },
    [setUiPrefs],
  );

  const handleChangePortfolioScope = useCallback((scope: PortfolioScope) => {
    setPortfolioScope(scope);
  }, []);

  const handleMonitorAddress = useCallback(
    async (address: string, suggestedLabel?: string) => {
      const normalized = address.trim().toLowerCase();
      const existing = wallets.find((w) => w.address === normalized);

      if (existing) {
        selectAddress(normalized);
        setActiveTab('perp');
        setActiveView('wallet');
        pushToast({
          tone: 'lime',
          title: 'Membuka wallet dari watchlist',
          description: `${existing.label} (${shortenAddress(normalized)})`,
        });
        return;
      }

      const { added } = await addWallets(
        [
          {
            address: normalized,
            label: suggestedLabel || `Pantauan ${shortenAddress(normalized)}`,
          },
        ],
        trackerDb,
      );

      selectAddress(normalized);
      setActiveTab('perp');
      setActiveView('wallet');

      if (added.length > 0) {
        realtime.syncWalletsNow(added.map((w) => w.address));
        pushToast({
          tone: 'success',
          title: 'Ditambahkan ke Watchlist Dexie',
          description: `${added[0]!.label} (${shortenAddress(normalized)})`,
        });
      }
    },
    [wallets, selectAddress, addWallets, realtime, pushToast],
  );

  const handleAddSmartPaste = useCallback(
    async (entries: ReadonlyArray<{ address: string; label?: string }>) => {
      const { added } = await addWallets(entries, trackerDb);
      if (added.length > 0) {
        // Immediately trigger priority Worker sync for newly added wallet(s)
        realtime.syncWalletsNow(added.map((w) => w.address));
        selectAddress(added[0]!.address);
        setActiveTab('perp');
        setActiveView('wallet');
        pushToast({
          tone: 'success',
          title: `${added.length} wallet ditambahkan ke watchlist`,
          description: `Menyinkronkan ${added[0]!.label} (${shortenAddress(added[0]!.address)})...`,
        });
      }
    },
    [addWallets, realtime, selectAddress, pushToast],
  );

  const handleTogglePinWithLimitHint = useCallback(
    async (record: WatchlistWalletRecord) => {
      const willPin = !record.pinned;
      await togglePin(record.address, trackerDb);
      if (willPin && totalPinnedCount + 1 > MAX_PINNED_LIVE_WS) {
        pushToast({
          tone: 'warning',
          title: `Batas prioritas live WS tercapai (${totalPinnedCount + 1}/${MAX_PINNED_LIVE_WS} Pinned)`,
          description: `Maks. ${MAX_WS_USER_FILLS_SUBSCRIPTIONS} user unik aktif di WebSocket (1 aktif + ${MAX_PINNED_LIVE_WS} Pinned teratas).`,
        });
      }
    },
    [togglePin, totalPinnedCount, pushToast],
  );

  const handleSaveEdit = useCallback(
    async (
      address: string,
      patch: { label: string; note: string; tags: string[]; pinned: boolean },
    ) => {
      await updateWallet(address, patch, trackerDb);
      pushToast({
        tone: 'lime',
        title: 'Perubahan wallet disimpan',
        description: `${patch.label} (${shortenAddress(address)})`,
      });
    },
    [updateWallet, pushToast],
  );

  const handleDeleteWallet = useCallback(
    async (address: string) => {
      const target = wallets.find((w) => w.address === address);
      await removeWallet(address, trackerDb);
      pushToast({
        tone: 'warning',
        title: 'Wallet dihapus dari watchlist',
        description: target
          ? `${target.label} (${shortenAddress(address)})`
          : shortenAddress(address),
      });
    },
    [wallets, removeWallet, pushToast],
  );

  const handleImportJson = useCallback(
    async (rawJson: string, mode: WatchlistImportMode) => {
      const res = await importJson(rawJson, mode, trackerDb);
      if (res.ok) {
        if (mode === 'replace' && res.totalCount > 0) {
          realtime.refreshAll();
        } else if (res.addedCount > 0) {
          realtime.refreshAll();
        }
        pushToast({
          tone: 'success',
          title:
            mode === 'replace'
              ? `Watchlist diganti (${res.totalCount} wallet)`
              : `Impor selesai (+${res.addedCount} baru, ${res.skippedCount} duplikat dilewati)`,
          description: 'Tersimpan aman ke Dexie IndexedDB',
        });
      }
      return res;
    },
    [importJson, realtime, pushToast],
  );

  const handleLoadSeedWallets = useCallback(async () => {
    const seeds = createSeedWatchlistRecords();
    const { added } = await addWallets(seeds, trackerDb);
    if (added.length > 0) {
      realtime.syncWalletsNow(added.map((w) => w.address));
      selectAddress(added[0]!.address);
      pushToast({
        tone: 'success',
        title: `${added.length} wallet uji nyata dimuat`,
        description: 'Mencakup akun default, unifiedAccount, Borrow/Lend, dan HIP-3',
      });
    }
  }, [addWallets, realtime, selectAddress, pushToast]);

  const handleTakeOverLeadership = useCallback(() => {
    realtime.takeOverLeadership();
    pushToast({
      tone: 'lime',
      title: 'Kepemimpinan tab diambil alih',
      description: 'Tab ini kini aktif menjalankan WebSocket & Rate-Limit Queue (1.100 w/mnt).',
    });
  }, [realtime, pushToast]);

  const portfolioPeriod = uiPrefs.portfolioPeriod as PortfolioPeriodKey;
  const activePortfolioSummary =
    portfolioScope === 'PERP_ONLY'
      ? wallet.portfolioPerpSummary
      : wallet.portfolioAllSummary;

  const activePortfolioWindow = useMemo(
    () => wallet.getPortfolioWindow(portfolioPeriod, portfolioScope),
    [wallet.getPortfolioWindow, portfolioPeriod, portfolioScope],
  );

  const subAccountCount =
    wallet.subAccountsTab.status === 'loaded'
      ? wallet.subAccountsTab.data.subAccounts.length
      : null;

  const handleLoadSeedWalletsClick = useCallback(() => {
    void handleLoadSeedWallets();
  }, [handleLoadSeedWallets]);

  const handleMonitorSubAccount = useCallback(
    (addr: string, subLabel: string) => {
      void handleMonitorAddress(addr, `Sub · ${subLabel}`);
    },
    [handleMonitorAddress],
  );

  const handleRetryDetailTab = useCallback(
    (tab: DetailTabId) => {
      wallet.ensureTabLoaded(tab);
    },
    [wallet.ensureTabLoaded],
  );

  const walletLabel =
    activeWalletRecord?.label ??
    (effectiveAddress ? `Wallet ${shortenAddress(effectiveAddress)}` : 'Watchlist');

  return (
    <div className="min-h-screen bg-[#07080A] text-[#F5F7FA] flex">
      {/* Multi-Wallet Watchlist Sidebar (280px ↔ Collapsed 64px) with permanent Overview item */}
      <WatchlistSidebar
        activeView={activeView}
        wallets={wallets}
        snapshotsByAddress={snapshotsByAddress}
        selectedAddress={effectiveAddress}
        highLiqRiskCount={overviewSnapshotSummary.highLiqRiskPositionCount}
        collapsed={uiPrefs.sidebarCollapsed}
        filter={uiPrefs.sidebarFilter as WatchlistFilterMode}
        sortBy={uiPrefs.sortBy as WatchlistSortMode}
        hideBalances={uiPrefs.hideBalances}
        onSelectOverview={handleSelectOverview}
        onToggleCollapse={handleToggleCollapseSidebar}
        onSelectAddress={handleSelectAddress}
        onChangeFilter={handleChangeSidebarFilter}
        onChangeSort={handleChangeSidebarSort}
        onOpenAddModal={handleOpenAddModal}
        onOpenEditModal={handleOpenEditModal}
        onOpenBackupModal={handleOpenBackupModal}
        onLoadSeedWallets={handleLoadSeedWalletsClick}
      />

      {/* Main Content Area (1160px optimal on 1440px viewport) */}
      <main className="flex-1 min-w-0 px-7 py-5">
        <div className="max-w-[1160px] mx-auto space-y-5">
          {/* Single-Tab Lock Passive Mode Banner — shown ONLY once roleResolved && role === 'passive' */}
          {realtime.isPassive ? (
            <PassiveModeBanner onTakeOver={handleTakeOverLeadership} />
          ) : null}

          {activeView === 'overview' ? (
            <OverviewPage
              wallets={wallets}
              snapshots={liveSnapshots}
              spotLookup={cachedSpotLookup}
              sweepIntervalMode={sweepIntervalMode}
              isLeader={realtime.isLeader}
              wsStatus={realtime.wsStatus}
              hideBalances={uiPrefs.hideBalances}
              feedRefreshSignal={feedRefreshSignal}
              excludeMarketMakers={excludeMarketMakers}
              onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
              onToggleHideBalances={handleToggleHideBalances}
              onChangeSweepIntervalMode={handleChangeSweepIntervalMode}
              onRefreshAll={realtime.refreshAll}
              onCancelSweep={realtime.stopRefreshAll}
              onNavigateToWallet={handleNavigateFromOverview}
              onOpenAddModal={handleOpenAddModal}
              onLoadSeedWallets={handleLoadSeedWalletsClick}
            />
          ) : (
            <>
              {/* Isolated leaf strip reading `sweepProgressStore` directly (0 App re-renders!) */}
              <CompactSweepStrip
                totalWallets={wallets.length}
                mmWalletCount={overviewSnapshotSummary.mmWalletCount}
                nonMmWalletCount={overviewSnapshotSummary.nonMmWalletCount}
                positionsSyncedCount={overviewSnapshotSummary.positionsSyncedCount}
                nonMmFillsSyncedCount={overviewSnapshotSummary.nonMmFillsSyncedCount}
                ledgerSyncedCount={overviewSnapshotSummary.ledgerSyncedCount}
                isLeader={realtime.isLeader}
                sweepIntervalMode={sweepIntervalMode}
                onSelectOverview={handleSelectOverview}
                onChangeSweepIntervalMode={handleChangeSweepIntervalMode}
                onRefreshAll={realtime.refreshAll}
                onCancelSweep={realtime.stopRefreshAll}
              />

              {!effectiveAddress ? (
                <section className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-8 py-16 text-center space-y-4">
                  <div className="w-11 h-11 rounded-full bg-[#161B22] border border-white/[0.07] mx-auto flex items-center justify-center text-[18px] text-[#6E7785]">
                    ∅
                  </div>
                  <div className="space-y-1.5">
                    <h1 className="text-[16px] font-semibold text-[#F5F7FA]">
                      Belum Ada Wallet di Watchlist
                    </h1>
                    <p className="text-[12.5px] text-[#6E7785] max-w-[440px] mx-auto">
                      Tempel satu atau banyak alamat 0x... melalui Smart Paste, atau muat 22
                      alamat uji nyata Hyperliquid untuk mulai memantau.
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsAddModalOpen(true)}
                      className="h-[36px] px-4 rounded-[9px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.09] inline-flex items-center gap-2 text-[12.5px] font-semibold text-[#F5F7FA] transition-colors cursor-pointer"
                    >
                      <span className="text-[#D4F63D] font-bold text-[15px]">+</span>
                      <span>Tambah Wallet (Smart Paste)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLoadSeedWallets()}
                      className="h-[36px] px-4 rounded-[9px] hover:bg-white/[0.04] text-[12.5px] font-medium text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer"
                    >
                      Muat Contoh Wallet Uji (22)
                    </button>
                  </div>
                </section>
              ) : (
                <>
                  <WalletHeader
                    address={wallet.address}
                    label={walletLabel}
                    note={activeWalletRecord?.note}
                    pinned={Boolean(activeWalletRecord?.pinned)}
                    mode={wallet.mode}
                    activeHip3Dexs={wallet.activeHip3Dexs}
                    subAccountCount={subAccountCount}
                    positionCount={wallet.positions.length}
                    isLeader={realtime.isLeader}
                    wsStatus={realtime.wsStatus}
                    isLoading={wallet.isLoading}
                    isRefreshing={wallet.isRefreshing}
                    isFromCache={wallet.isFromCache}
                    hasError={Boolean(wallet.error)}
                    lastUpdatedAt={wallet.lastUpdatedAt}
                    hideBalances={uiPrefs.hideBalances}
                    onToggleHideBalances={() =>
                      setUiPrefs({ hideBalances: !uiPrefs.hideBalances })
                    }
                    onTogglePin={() => {
                      if (activeWalletRecord) {
                        void handleTogglePinWithLimitHint(activeWalletRecord);
                      }
                    }}
                    onOpenEdit={() => {
                      if (activeWalletRecord) {
                        setEditingWallet(activeWalletRecord);
                      }
                    }}
                    onRefresh={wallet.refresh}
                  />

                  {wallet.error ? (
                    <FriendlyErrorBanner message={wallet.error} onRetry={wallet.refresh} />
                  ) : null}

                  {wallet.borrowLendError && !wallet.error ? (
                    <div className="rounded-[12px] bg-[#14130D] border border-[#EAB308]/20 px-4 py-3 text-[12px] text-[#FEF08A]">
                      Status saldo masih ditandai <strong>belum lengkap</strong> karena{' '}
                      <code>borrowLendUserState</code> gagal dimuat: {wallet.borrowLendError}
                    </div>
                  ) : null}

                  {wallet.isLoading ? (
                    <WalletLoadingSkeleton />
                  ) : wallet.equity ? (
                    <>
                      <KpiStrip
                        equity={wallet.equity}
                        positions={wallet.positions}
                        totalPerpUPnlUsd={wallet.totalPerpUPnlUsd}
                        mainPerpUPnlUsd={wallet.mainPerpUPnlUsd}
                        hip3PerpUPnlUsd={wallet.hip3PerpUPnlUsd}
                        realizedScope={realizedScope}
                        onChangeRealizedScope={setRealizedScope}
                        realizedPnlAll={wallet.realizedPnlAll}
                        realizedPnlPerp={wallet.realizedPnlPerp}
                        portfolioPeriod={portfolioPeriod}
                        onChangePortfolioPeriod={handleChangePortfolioPeriod}
                        portfolioSummary={activePortfolioSummary}
                        isBorrowLendLoading={wallet.isBorrowLendLoading}
                        hideBalances={uiPrefs.hideBalances}
                      />

                      {wallet.fillsPagination ? (
                        <FillsCapWarningBanner pagination={wallet.fillsPagination} />
                      ) : null}

                      {/* Strictly React.memo isolated from allMids ticks */}
                      <PnlChart
                        windowData={activePortfolioWindow}
                        period={portfolioPeriod}
                        scope={portfolioScope}
                        hideBalances={uiPrefs.hideBalances}
                        onChangePeriod={handleChangePortfolioPeriod}
                        onChangeScope={handleChangePortfolioScope}
                      />

                      {wallet.isWalletIdle ? (
                        <WalletIdleEmptyState
                          label={walletLabel}
                          address={wallet.address}
                          accountValueUsd={wallet.equity.accountValueUsd}
                          hideBalances={uiPrefs.hideBalances}
                        />
                      ) : null}

                      <WalletDetailTabs
                        activeTab={activeTab}
                        onChangeTab={setActiveTab}
                        positions={wallet.positions}
                        positionOpenMap={wallet.positionOpenMap}
                        isOpenTimesLoading={wallet.isOpenTimesLoading}
                        spotSummary={wallet.equity.spotSummary}
                        spotLookup={wallet.spotLookup}
                        allMids={wallet.allMids}
                        openOrdersTab={wallet.openOrdersTab}
                        subAccountsTab={wallet.subAccountsTab}
                        hideBalances={uiPrefs.hideBalances}
                        onMonitorSubAccount={handleMonitorSubAccount}
                        onRetryTab={handleRetryDetailTab}
                      />

                      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.58fr)_minmax(0,1fr)] gap-5 items-start">
                        <TodayFillsPanel
                          walletAddress={wallet.address}
                          todayFills={wallet.todayFills}
                          spotLookup={wallet.spotLookup}
                          allMids={wallet.allMids}
                          startOfTodayWibMs={wallet.startOfTodayWibMs}
                          netSpotFlow={wallet.netSpotFlow}
                          hideBalances={uiPrefs.hideBalances}
                        />
                        <div id="today-transfers-panel" className="scroll-mt-6">
                          <TodayTransfersPanel
                            transfers={wallet.todayTransfers}
                            hideBalances={uiPrefs.hideBalances}
                            onMonitorAddress={(addr) => void handleMonitorAddress(addr)}
                          />
                        </div>
                      </div>
                    </>
                  ) : null}
                </>
              )}
            </>
          )}
        </div>
      </main>

      <AddWalletSmartPasteModal
        open={isAddModalOpen}
        existingAddresses={existingAddresses}
        onClose={handleCloseAddModal}
        onAddWallets={handleAddSmartPaste}
      />

      <EditWalletModal
        wallet={editingWallet}
        totalPinnedCount={totalPinnedCount}
        onClose={handleCloseEditModal}
        onSave={handleSaveEdit}
        onDelete={handleDeleteWallet}
      />

      <BackupJsonModal
        open={isBackupModalOpen}
        walletCount={wallets.length}
        onClose={handleCloseBackupModal}
        onExportJson={exportJson}
        onImportJson={handleImportJson}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
