// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act, cloneElement, isValidElement, Profiler, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Eliminate Recharts `width(0)/height(0)` warning in happy-dom while still rendering the real AreaChart
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      isValidElement(children)
        ? cloneElement(children as ReactElement<{ width?: number; height?: number }>, {
            width: 640,
            height: 208,
          })
        : null,
  };
});

import type {
  AccountEquityResult,
  ParsedPerpPosition,
  WatchlistAggregationResult,
} from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import { useRealtimeEngine, type RealtimeEngineState } from '../../hooks/useRealtimeEngine';
import type { PortfolioWindow } from '../../schemas/hyperliquidApi';
import {
  TabLockManager,
  type BroadcastChannelLike,
  type StorageLike,
  type TabLockRole,
} from '../../services/tabLock';
import { liveMidsStore } from '../../store/liveMidsStore';
import { SweepProgressStore, useSweepProgress } from '../../store/sweepProgressStore';
import { useWatchlistStore } from '../../store/watchlistStore';
import { TopAggregationBar } from '../layout/TopAggregationBar';
import { AddWalletSmartPasteModal } from '../modals/AddWalletSmartPasteModal';
import { BackupJsonModal } from '../modals/BackupJsonModal';
import { EditWalletModal } from '../modals/EditWalletModal';
import { PassiveModeBanner } from '../states/WalletStates';
import { PerpPositionsTable } from '../tabs/PerpPositionsTable';
import { KpiStrip } from '../wallet/KpiStrip';
import { PnlChart } from '../wallet/PnlChart';
import { WalletHeader } from '../wallet/WalletHeader';

// Ensure React 19 act environment flag is active in happy-dom
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Mock ResizeObserver for Recharts ResponsiveContainer in happy-dom
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  liveMidsStore.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  liveMidsStore.clear();
});

const SAMPLE_EQUITY: AccountEquityResult = {
  mode: 'default',
  accountValueUsd: 500_000,
  mainPerpAccountValueUsd: 500_000,
  hip3PerpAccountValueUsd: 0,
  spotTotalUsd: 0,
  spotStableUsd: 0,
  spotNonStableUsd: 0,
  netBorrowLendUsd: 0,
  borrowLendSummary: {
    entries: [],
    totalSupplyUsd: 0,
    totalBorrowUsd: 0,
    netBorrowLendUsd: 0,
    unpricedTokens: [],
  },
  spotSummary: {
    balances: [],
    spotTotalUsd: 0,
    spotStableUsd: 0,
    spotNonStableUsd: 0,
    unpricedTokens: [],
  },
  requiresBorrowLend: false,
  equityCompleteness: 'complete',
  balanceStatus: 'lengkap',
  reconciliationDeltaUsd: null,
};

const SAMPLE_POSITIONS: ParsedPerpPosition[] = [
  {
    coin: 'BTC',
    ticker: 'BTC',
    dex: '',
    isHip3: false,
    hip3Badge: null,
    direction: 'LONG',
    szi: 2,
    absSize: 2,
    entryPx: 90_000,
    snapshotMarkPx: 100_000,
    markPx: 100_000,
    positionValueUsd: 200_000,
    unrealizedPnlUsd: 20_000,
    roePct: 100,
    marginUsedUsd: 20_000,
    leverageType: 'cross',
    leverageValue: 10,
    isEstimated: false,
    liquidation: {
      liquidationPx: 80_000,
      liquidationPxDisplay: '80000',
      distancePct: 20,
      distanceDisplay: '20.0%',
      risk: 'LOW',
      riskLabel: 'Low',
    },
  },
];

const SAMPLE_PORTFOLIO_WINDOW: PortfolioWindow = {
  accountValueHistory: [
    [1_766_600_000_000, '480000'],
    [1_766_650_000_000, '500000'],
  ],
  pnlHistory: [
    [1_766_600_000_000, '10000'],
    [1_766_650_000_000, '25000'],
  ],
  vlm: '1000000',
};

const SAMPLE_AGGREGATION: WatchlistAggregationResult = {
  perpLongUsd: 200_000,
  perpShortUsd: 0,
  totalPerpExposureUsd: 200_000,
  longPct: 100,
  shortPct: 0,
  totalPerpUPnlUsd: 20_000,
  perpUPnlIsEstimated: true,
  totalSpotHoldingsUsd: 0,
  totalSpotStableUsd: 0,
  totalSpotNonStableUsd: 0,
  spotBuyTodayUsd: 0,
  spotSellTodayUsd: 0,
  netSpotFlowTodayUsd: 0,
  spotFlowDirection: 'Netral',
  spotFlowByToken: [],
  totalWallets: 1,
  positionsLoadedCount: 1,
  fillsLoadedCount: 1,
  incompleteBalanceCount: 0,
  completeness: 'complete',
};

const SAMPLE_SNAPSHOT: WalletSnapshotRecord = {
  address: '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
  updatedAt: 1_766_650_000_000,
  mode: 'default',
  modeFetchedAt: 1_766_650_000_000,
  activeHip3Dexs: [],
  lastFullHip3ScanAt: 1_766_650_000_000,
  borrowLendState: null,
  borrowLendFetchedAt: null,
  equityCompleteness: 'complete',
  balanceStatus: 'lengkap',
  accountValueUsd: 500_000,
  perpLongUsd: 200_000,
  perpShortUsd: 0,
  perpUPnlUsd: 20_000,
  spotTotalUsd: 0,
  spotStableUsd: 0,
  spotNonStableUsd: 0,
  netBorrowLendUsd: 0,
  positions: SAMPLE_POSITIONS,
  spotBalances: [],
  statusBadge: 'LONG',
  lastActiveTime: 1_766_650_000_000,
  lastFillSyncedAt: 1_766_650_000_000,
};

describe('PnlChart React.memo isolation from live allMids ticks', () => {
  it('updates Unrealized PnL KPI, Perp row, & TopAggregationBar live on allMids ticks with ZERO PnlChart re-renders', () => {
    expect((PnlChart as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for('react.memo'),
    );

    const onChartRender = vi.fn();

    function RealtimeHarness() {
      const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'allTime'>('month');
      const [scope, setScope] = useState<'ALL' | 'PERP_ONLY'>('ALL');
      const [realizedScope, setRealizedScope] = useState<'ALL' | 'PERP_ONLY'>('ALL');

      const handlePeriod = useCallback((p: 'day' | 'week' | 'month' | 'allTime') => setPeriod(p), []);
      const handleScope = useCallback((s: 'ALL' | 'PERP_ONLY') => setScope(s), []);
      const summary = useMemo(
        () => ({ day: 1000, week: 5000, month: 25000, allTime: 100000 }),
        [],
      );
      const snapshots = useMemo(() => [SAMPLE_SNAPSHOT], []);
      const sweepProgress = useMemo(
        () => ({
          running: true,
          positionsSynced: 3,
          fillsSynced: 2,
          ledgerSynced: 1,
          total: 10,
          priorityFillsPending: 1,
          lastCycleCompletedAt: null,
        }),
        [],
      );

      return (
        <div>
          <TopAggregationBar
            aggregation={SAMPLE_AGGREGATION}
            snapshots={snapshots}
            spotLookup={null}
            sweepProgress={sweepProgress}
            isLeader={true}
            hideBalances={false}
            onRefreshAll={() => {}}
            onCancelSweep={() => {}}
          />
          <KpiStrip
            equity={SAMPLE_EQUITY}
            positions={SAMPLE_POSITIONS}
            totalPerpUPnlUsd={20_000}
            mainPerpUPnlUsd={20_000}
            hip3PerpUPnlUsd={0}
            realizedScope={realizedScope}
            onChangeRealizedScope={setRealizedScope}
            realizedPnlAll={null}
            realizedPnlPerp={null}
            portfolioPeriod={period}
            onChangePortfolioPeriod={handlePeriod}
            portfolioSummary={summary}
            isBorrowLendLoading={false}
            hideBalances={false}
          />
          <Profiler id="pnl-chart" onRender={onChartRender}>
            <PnlChart
              windowData={SAMPLE_PORTFOLIO_WINDOW}
              period={period}
              scope={scope}
              hideBalances={false}
              onChangePeriod={handlePeriod}
              onChangeScope={handleScope}
            />
          </Profiler>
          <PerpPositionsTable
            positions={SAMPLE_POSITIONS}
            positionOpenMap={{}}
            isOpenTimesLoading={false}
            hideBalances={false}
          />
        </div>
      );
    }

    act(() => {
      root.render(<RealtimeHarness />);
    });

    // Baseline after initial mount (Recharts ResponsiveContainer may commit once internally on mount)
    const rendersAfterMount = onChartRender.mock.calls.length;
    expect(rendersAfterMount).toBeGreaterThanOrEqual(1);
    expect(container.textContent).toContain('$100,000.00');
    expect(container.textContent).toContain('+$20,000.00');
    expect(container.textContent).toContain('Positions 3/10 · Fills 2/10');

    // Push multiple live WebSocket allMids ticks (BTC moves $100,000 -> $102,000 => +$4,000 uPnL -> +$24,000)
    act(() => {
      liveMidsStore.applyMidsUpdate({ BTC: '100500', ETH: '3400' });
      liveMidsStore.flushNow();
      liveMidsStore.applyMidsUpdate({ BTC: '101500', SOL: '190' });
      liveMidsStore.flushNow();
      liveMidsStore.applyMidsUpdate({ BTC: '102000', HYPE: '28.5' });
      liveMidsStore.flushNow();
    });

    // Live UI cells (Perp Row, KPI Unrealized PnL, TopAggregationBar) MUST reflect updated BTC price
    expect(container.textContent).toContain('$102,000.00');
    expect(container.textContent).toContain('+$24,000.00');
    expect(container.textContent).toContain('$204.0K');
    expect(container.textContent).toContain('Estimasi');

    // PnlChart MUST have ZERO additional renders from allMids ticks!
    expect(onChartRender).toHaveBeenCalledTimes(rendersAfterMount);
  });
});

class TestHub {
  private readonly peers = new Map<string, Set<TestChannel>>();
  create(name: string): BroadcastChannelLike {
    const ch = new TestChannel(name, this);
    let set = this.peers.get(name);
    if (!set) {
      set = new Set();
      this.peers.set(name, set);
    }
    set.add(ch);
    return ch;
  }
  send(name: string, from: TestChannel, data: unknown): void {
    for (const peer of this.peers.get(name) ?? []) {
      if (peer !== from) peer.onmessage?.({ data });
    }
  }
  remove(name: string, ch: TestChannel): void {
    this.peers.get(name)?.delete(ch);
  }
}

class TestChannel implements BroadcastChannelLike {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  constructor(
    private readonly name: string,
    private readonly hub: TestHub,
  ) {}
  postMessage(data: unknown): void {
    this.hub.send(this.name, this, data);
  }
  close(): void {
    this.hub.remove(this.name, this);
  }
}

class MemStorage implements StorageLike {
  private readonly m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe('PassiveModeBanner & Ambil Alih takeover + WalletHeader status states', () => {
  it('renders PassiveModeBanner when tab is Passive and transfers leadership cleanly when "Ambil Alih" is clicked', async () => {
    const hub = new TestHub();
    const storage = new MemStorage();

    const tab1 = new TabLockManager({
      tabId: 'tab-leader',
      storage,
      webLocks: null,
      createChannel: (n) => hub.create(n),
    });
    const tab2 = new TabLockManager({
      tabId: 'tab-passive',
      storage,
      webLocks: null,
      createChannel: (n) => hub.create(n),
    });

    await tab1.start();
    await tab2.start();
    expect(tab1.getRole()).toBe('leader');
    expect(tab2.getRole()).toBe('passive');

    function Tab2Shell() {
      const [role, setRole] = useState<TabLockRole>(() => tab2.getRole());

      useEffect(() => {
        return tab2.onRoleChange((next) => setRole(next));
      }, []);

      return (
        <div>
          {role === 'passive' ? (
            <PassiveModeBanner onTakeOver={() => tab2.takeOverLeadership()} />
          ) : null}
          <WalletHeader
            address="0x0ddf9bae2af4b874b96d287a5ad42eb47138a902"
            label="XYZ100 Whale"
            pinned={false}
            mode="unifiedAccount"
            activeHip3Dexs={[]}
            subAccountCount={null}
            positionCount={1}
            isLeader={role === 'leader'}
            wsStatus={role === 'leader' ? 'live' : 'offline'}
            isLoading={false}
            isRefreshing={false}
            isFromCache={role === 'passive'}
            hasError={false}
            lastUpdatedAt={null}
            hideBalances={false}
            onToggleHideBalances={() => {}}
            onTogglePin={() => {}}
            onOpenEdit={() => {}}
            onRefresh={() => {}}
          />
        </div>
      );
    }

    act(() => {
      root.render(<Tab2Shell />);
    });

    // Passive banner is visible & header shows "Mode Pasif"
    const banner = container.querySelector('[data-testid="passive-mode-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('Mode Pasif · Single-Tab Lock Aktif di Tab Lain');
    expect(container.textContent).toContain('Mode Pasif');

    // Click "Ambil Alih" button
    const takeOverBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Ambil Alih'),
    );
    expect(takeOverBtn).toBeDefined();

    act(() => {
      takeOverBtn!.click();
    });

    // Tab 2 is now Leader (banner gone, header shows "Live"), and Tab 1 stepped down to Passive!
    expect(tab2.getRole()).toBe('leader');
    expect(tab1.getRole()).toBe('passive');
    expect(container.querySelector('[data-testid="passive-mode-banner"]')).toBeNull();
    expect(container.textContent).toContain('Live');

    // Unmount PassiveEngineHarness cleanly before tearing down tab1 (avoids LEADER_RELEASED state update post-test)
    act(() => {
      root.unmount();
    });
    tab1.destroy();
    tab2.destroy();
  });

  it('guards Passive Tab boot with roleResolved=false (zero transient isLeader=true) and bumps cacheSyncTick on CACHE_UPDATED', async () => {
    const hub = new TestHub();
    const storage = new MemStorage();

    // Tab 1 already holds an active Leader lease
    const tab1 = new TabLockManager({
      tabId: 'tab-leader-1',
      storage,
      webLocks: null,
      createChannel: (n) => hub.create(n),
    });
    await tab1.start();

    const observedLeaderFlags: boolean[] = [];
    let latestState: RealtimeEngineState | null = null;

    function PassiveEngineHarness() {
      const rt = useRealtimeEngine({
        wallets: [],
        activeAddress: null,
        activeHip3Dexs: [],
        spotLookup: null,
        createTabLock: (opts) =>
          new TabLockManager({
            tabId: 'tab-passive-2',
            storage,
            webLocks: null,
            createChannel: (n) => hub.create(n),
            onRoleChange: opts.onRoleChange,
            onBusMessage: opts.onBusMessage,
          }),
      });
      observedLeaderFlags.push(rt.isLeader);
      latestState = rt;
      return null;
    }

    act(() => {
      root.render(<PassiveEngineHarness />);
    });

    // Wait for async tabLock.start() election to resolve
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // CRITICAL: Tab 2 NEVER had isLeader === true during initial mount or after resolving!
    expect(observedLeaderFlags.every((flag) => flag === false)).toBe(true);
    expect(latestState!.roleResolved).toBe(true);
    expect(latestState!.isLeader).toBe(false);
    expect(latestState!.isPassive).toBe(true);

    // Leader broadcasts CACHE_UPDATED -> Passive Tab debounced cacheSyncTick increments!
    const tickBefore = latestState!.cacheSyncTick;
    act(() => {
      tab1.broadcastCacheUpdated('0x1111111111111111111111111111111111111111', 'fills');
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1_100));
    });
    expect(latestState!.cacheSyncTick).toBeGreaterThan(tickBefore);

    // Unmount PassiveEngineHarness cleanly before tearing down tab1 (avoids LEADER_RELEASED state update post-test)
    act(() => {
      root.unmount();
    });
    tab1.destroy();
  });

  it('closes AddWalletSmartPasteModal, EditWalletModal, and BackupJsonModal on Escape key', () => {
    const onCloseAdd = vi.fn();
    const onCloseEdit = vi.fn();
    const onCloseBackup = vi.fn();
    const sampleWallet: WatchlistWalletRecord = {
      address: '0x1111111111111111111111111111111111111111',
      label: 'Whale One',
      note: '',
      tags: ['Swing'],
      pinned: false,
      addedAt: 1,
      sortOrder: 0,
    };

    act(() => {
      root.render(
        <div>
          <AddWalletSmartPasteModal
            open={true}
            existingAddresses={[]}
            onClose={onCloseAdd}
            onAddWallets={async () => {}}
          />
          <EditWalletModal
            wallet={sampleWallet}
            onClose={onCloseEdit}
            onSave={async () => {}}
            onDelete={async () => {}}
          />
          <BackupJsonModal
            open={true}
            walletCount={1}
            onClose={onCloseBackup}
            onExportJson={() => '{}'}
            onImportJson={async () => ({
              ok: true,
              mode: 'merge',
              addedCount: 0,
              skippedCount: 0,
              replacedCount: 0,
              totalCount: 1,
              wallets: [sampleWallet],
              error: null,
              issues: [],
            })}
          />
        </div>,
      );
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(onCloseAdd).toHaveBeenCalledTimes(1);
    expect(onCloseEdit).toHaveBeenCalledTimes(1);
    expect(onCloseBackup).toHaveBeenCalledTimes(1);
  });

  it('syncs cross-tab watchlist updates via syncWalletsFromExternal and isolates sweepProgressStore updates', () => {
    const originalWallets = useWatchlistStore.getState().wallets;
    const externalList: WatchlistWalletRecord[] = [
      {
        address: '0x9999999999999999999999999999999999999999',
        label: 'Added In Tab 1',
        note: 'Cross-tab live sync',
        tags: ['Whale'],
        pinned: true,
        addedAt: 100,
        sortOrder: 0,
      },
    ];

    useWatchlistStore.getState().syncWalletsFromExternal(externalList);
    expect(useWatchlistStore.getState().wallets).toEqual(externalList);

    // Calling again with identical values is a referential no-op
    const refBefore = useWatchlistStore.getState().wallets;
    useWatchlistStore.getState().syncWalletsFromExternal(externalList);
    expect(useWatchlistStore.getState().wallets).toBe(refBefore);

    // Restore store cleanly
    useWatchlistStore.getState().syncWalletsFromExternal(originalWallets);

    // Verify SweepProgressStore isolates updates to subscribed leaf only
    const isolatedStore = new SweepProgressStore({ throttleMs: 0 });
    let parentRenders = 0;
    let leafRenders = 0;

    function ProgressLeaf() {
      leafRenders++;
      const prog = useSweepProgress(isolatedStore);
      return (
        <span data-testid="leaf-prog">
          {prog.positionsSynced}/{prog.total}
        </span>
      );
    }

    function ParentShell() {
      parentRenders++;
      return (
        <div>
          <ProgressLeaf />
        </div>
      );
    }

    act(() => {
      root.render(<ParentShell />);
    });
    expect(parentRenders).toBe(1);
    expect(leafRenders).toBe(1);

    act(() => {
      isolatedStore.setProgress({
        running: true,
        total: 22,
        positionsSynced: 12,
        fillsSynced: 4,
        mmTotal: 1,
        nonMmTotal: 21,
        nonMmFillsSynced: 3,
        ledgerSynced: 5,
        priorityFillsPending: 0,
        lastCycleCompletedAt: null,
      });
    });

    expect(container.querySelector('[data-testid="leaf-prog"]')?.textContent).toBe('12/22');
    expect(leafRenders).toBe(2);
    expect(parentRenders).toBe(1); // ZERO parent re-renders!
  });
});
