// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TrackerDatabase,
  upsertFillsToday,
  upsertLedgerToday,
  type StoredFillRecord,
  type StoredLedgerRecord,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { ParsedPerpPosition } from '../../domain';
import { liveMidsStore } from '../../store/liveMidsStore';
import { getStartOfTodayWibMs, getWibDayKey } from '../../utils/timeWib';
import {
  WatchlistSidebar,
  type AppActiveView,
} from '../layout/WatchlistSidebar';
import { CoinConsensusDrawer } from '../overview/CoinConsensusDrawer';
import { OverviewKpiStrip } from '../overview/OverviewKpiStrip';
import {
  OverviewPage,
  type OverviewNavigateTarget,
} from '../overview/OverviewPage';
import { PassiveModeBanner } from '../states/WalletStates';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-overview-ui-${suffix}-${Date.now()}-${Math.random()}`);
  createdDbs.push(db);
  return db;
}

async function flushAsyncUi(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  }
}

beforeEach(() => {
  liveMidsStore.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => {
    root.unmount();
  });
  container.remove();
  liveMidsStore.clear();
  while (createdDbs.length > 0) {
    const db = createdDbs.pop()!;
    db.close();
    await db.delete();
  }
});

const START_WIB = getStartOfTodayWibMs();

const W_WHALE: WatchlistWalletRecord = {
  address: '0x1111111111111111111111111111111111111111',
  label: 'Directional Whale',
  note: 'Swing BTC',
  tags: ['Swing'],
  pinned: true,
  addedAt: 1,
  sortOrder: 0,
};

const W_SPOT: WatchlistWalletRecord = {
  address: '0x2222222222222222222222222222222222222222',
  label: 'Spot Accumulator',
  note: 'Akumulasi HYPE',
  tags: ['Spot'],
  pinned: false,
  addedAt: 2,
  sortOrder: 1,
};

const W_MM: WatchlistWalletRecord = {
  address: '0x3333333333333333333333333333333333333333',
  label: 'Wintermute Desk',
  note: 'Market making',
  tags: ['MM'],
  pinned: false,
  addedAt: 3,
  sortOrder: 2,
};

function makePos(overrides: Partial<ParsedPerpPosition>): ParsedPerpPosition {
  const szi = overrides.szi ?? 10;
  const markPx = overrides.markPx ?? 100_000;
  return {
    coin: 'BTC',
    ticker: 'BTC',
    dex: '',
    isHip3: false,
    hip3Badge: null,
    direction: szi >= 0 ? 'LONG' : 'SHORT',
    szi,
    absSize: Math.abs(szi),
    entryPx: 95_000,
    snapshotMarkPx: markPx,
    markPx,
    positionValueUsd: Math.abs(szi) * markPx,
    unrealizedPnlUsd: 50_000,
    roePct: 25,
    marginUsedUsd: 100_000,
    leverageType: 'cross',
    leverageValue: 10,
    isEstimated: false,
    liquidation: {
      liquidationPx: 97_000,
      liquidationPxDisplay: '97000',
      distancePct: 3.0,
      distanceDisplay: '3.0%',
      risk: 'HIGH',
      riskLabel: 'High',
    },
    ...overrides,
  };
}

function makeSnap(overrides: Partial<WalletSnapshotRecord>): WalletSnapshotRecord {
  return {
    address: W_WHALE.address,
    updatedAt: START_WIB + 60_000,
    mode: 'unifiedAccount',
    modeFetchedAt: START_WIB + 60_000,
    activeHip3Dexs: [],
    lastFullHip3ScanAt: START_WIB + 60_000,
    borrowLendState: null,
    borrowLendFetchedAt: START_WIB + 60_000,
    equityCompleteness: 'complete',
    balanceStatus: 'lengkap',
    accountValueUsd: 2_000_000,
    perpLongUsd: 1_000_000,
    perpShortUsd: 0,
    perpUPnlUsd: 50_000,
    spotTotalUsd: 500_000,
    spotStableUsd: 500_000,
    spotNonStableUsd: 0,
    netBorrowLendUsd: 0,
    positions: [],
    spotBalances: [],
    statusBadge: 'LONG',
    lastActiveTime: START_WIB + 60_000,
    lastFillSyncedAt: START_WIB + 60_000,
    lastLedgerSyncedAt: START_WIB + 60_000,
    dayKeyWib: getWibDayKey(START_WIB),
    todaySummaryDateWib: START_WIB,
    netSpotFlowTodayUsd: 0,
    spotBuyTodayUsd: 0,
    spotSellTodayUsd: 0,
    realizedPnlTodayAllUsd: 10_000,
    realizedPnlTodayPerpUsd: 10_000,
    spotFlowByTokenToday: [],
    ...overrides,
  };
}

describe('Overview Page UI (Navigation, Exclude MM Toggle, Liq Risk & Unified Activity Feed)', () => {
  it('navigates Overview <-> Detail Wallet (including sidebar collapse, Passive Banner persistence, MM toggle, and Feed filters)', async () => {
    const db = createTestDb('full-flow');
    const wallets = [W_WHALE, W_SPOT, W_MM];

    const snapshots: WalletSnapshotRecord[] = [
      makeSnap({
        address: W_WHALE.address,
        accountValueUsd: 5_000_000,
        perpLongUsd: 2_000_000,
        positions: [
          makePos({
            coin: 'BTC',
            szi: 20,
            markPx: 100_000,
            positionValueUsd: 2_000_000,
            liquidation: {
              liquidationPx: 97_200,
              liquidationPxDisplay: '97200',
              distancePct: 2.8,
              distanceDisplay: '2.8%',
              risk: 'HIGH',
              riskLabel: 'High',
            },
          }),
        ],
      }),
      makeSnap({
        address: W_SPOT.address,
        accountValueUsd: 1_500_000,
        statusBadge: 'PERP+SPOT',
        perpLongUsd: 500_000,
        spotTotalUsd: 1_000_000,
        spotNonStableUsd: 800_000,
        spotBuyTodayUsd: 80_000,
        netSpotFlowTodayUsd: 80_000,
        spotFlowByTokenToday: [
          {
            symbol: 'HYPE',
            buyUsd: 80_000,
            sellUsd: 0,
            netFlowUsd: 80_000,
            direction: 'Akumulasi',
            fillCount: 2,
          },
        ],
        positions: [
          makePos({
            coin: 'SOL',
            ticker: 'SOL',
            szi: 2_500,
            markPx: 200,
            positionValueUsd: 500_000,
            liquidation: {
              liquidationPx: 185,
              liquidationPxDisplay: '185',
              distancePct: 7.5,
              distanceDisplay: '7.5%',
              risk: 'MED',
              riskLabel: 'Med',
            },
          }),
        ],
      }),
      makeSnap({
        address: W_MM.address,
        accountValueUsd: 20_000_000,
        statusBadge: 'SHORT',
        perpLongUsd: 0,
        perpShortUsd: 9_000_000,
        positions: [
          makePos({
            coin: 'BTC',
            direction: 'SHORT',
            szi: -90,
            markPx: 100_000,
            positionValueUsd: 9_000_000,
            liquidation: {
              liquidationPx: 130_000,
              liquidationPxDisplay: '130000',
              distancePct: 30.0,
              distanceDisplay: '30.0%',
              risk: 'LOW',
              riskLabel: 'Low',
            },
          }),
        ],
      }),
    ];

    const fills: StoredFillRecord[] = [
      // Directional Whale BTC Perp $45,000 (>= $10k)
      {
        address: W_WHALE.address,
        coin: 'BTC',
        tid: 1,
        oid: 101,
        hash: '0xf1',
        px: '100000',
        sz: '0.45',
        side: 'B',
        time: START_WIB + 10_000,
        startPosition: '0',
        dir: 'Open Long',
        closedPnl: '0',
        fee: '10',
        feeToken: 'USDC',
        feeUsd: 10,
        quotePriceUsd: 1,
        notionalUsd: 45_000,
        market: 'PERP',
        baseSymbol: 'BTC',
      },
      // Spot Accumulator HYPE Spot Buy $3,500 (< $10k default, visible at >= $1K!)
      {
        address: W_SPOT.address,
        coin: '@107',
        tid: 2,
        oid: 202,
        hash: '0xf2',
        px: '35',
        sz: '100',
        side: 'B',
        time: START_WIB + 20_000,
        startPosition: '0',
        dir: 'Buy',
        closedPnl: '0',
        fee: '1',
        feeToken: 'USDC',
        feeUsd: 1,
        quotePriceUsd: 1,
        notionalUsd: 3_500,
        market: 'SPOT',
        baseSymbol: 'HYPE',
      },
      // Wintermute MM ETH Short $450,000 (excluded when Kecualikan MM is ON!)
      {
        address: W_MM.address,
        coin: 'ETH',
        tid: 3,
        oid: 303,
        hash: '0xf3',
        px: '3000',
        sz: '150',
        side: 'A',
        time: START_WIB + 30_000,
        startPosition: '0',
        dir: 'Open Short',
        closedPnl: '0',
        fee: '0',
        feeToken: 'USDC',
        feeUsd: 0,
        quotePriceUsd: 1,
        notionalUsd: 450_000,
        market: 'PERP',
        baseSymbol: 'ETH',
      },
    ];

    const ledgers: StoredLedgerRecord[] = [
      {
        address: W_SPOT.address,
        hash: '0xsend1',
        time: START_WIB + 40_000,
        deltaType: 'send',
        rawDelta: { type: 'send' },
        badge: 'SEND OUT',
        direction: 'OUT',
        token: 'USDC',
        amount: 60_000,
        usdcValue: 60_000,
        counterparty: '0x9999999999999999999999999999999999999999',
        isSelfTransfer: false,
        hasDestination: true,
      },
    ];

    await upsertFillsToday(db, fills, { yieldFn: async () => {} });
    await upsertLedgerToday(db, ledgers, { yieldFn: async () => {} });

    const snapshotsMap = new Map(snapshots.map((s) => [s.address, s]));
    const navEvents: OverviewNavigateTarget[] = [];

    function OverviewShell() {
      const [activeView, setActiveView] = useState<AppActiveView>('overview');
      const [collapsed, setCollapsed] = useState(false);
      const [selected, setSelected] = useState<string | null>(W_WHALE.address);
      const [lastNav, setLastNav] = useState<OverviewNavigateTarget | null>(null);

      return (
        <div>
          <WatchlistSidebar
            activeView={activeView}
            wallets={wallets}
            snapshotsByAddress={snapshotsMap}
            selectedAddress={selected}
            highLiqRiskCount={1}
            collapsed={collapsed}
            filter="ALL"
            sortBy="accountValue"
            hideBalances={false}
            onSelectOverview={() => setActiveView('overview')}
            onToggleCollapse={() => setCollapsed((c) => !c)}
            onSelectAddress={(addr) => {
              setSelected(addr);
              setActiveView('wallet');
            }}
            onChangeFilter={() => {}}
            onChangeSort={() => {}}
            onOpenAddModal={() => {}}
            onOpenEditModal={() => {}}
            onOpenBackupModal={() => {}}
            onLoadSeedWallets={() => {}}
          />
          <main>
            <PassiveModeBanner onTakeOver={() => {}} />
            {activeView === 'overview' ? (
              <OverviewPage
                wallets={wallets}
                snapshots={snapshots}
                spotLookup={null}
                sweepProgress={{
                  running: false,
                  total: 3,
                  positionsSynced: 3,
                  fillsSynced: 3,
                  ledgerSynced: 3,
                  priorityFillsPending: 0,
                  lastCycleCompletedAt: START_WIB + 60_000,
                }}
                isLeader={false}
                wsStatus="offline"
                hideBalances={false}
                feedRefreshSignal={1}
                onToggleHideBalances={() => {}}
                onRefreshAll={() => {}}
                onCancelSweep={() => {}}
                onNavigateToWallet={(target) => {
                  navEvents.push(target);
                  setLastNav(target);
                  setSelected(target.address);
                  setActiveView('wallet');
                }}
                onOpenAddModal={() => {}}
                onLoadSeedWallets={() => {}}
                db={db}
              />
            ) : (
              <div data-testid="wallet-detail-view">
                Detail Wallet: {selected} · tab={lastNav?.tab ?? 'perp'} · scrollTransfers=
                {String(Boolean(lastNav?.scrollToTransfers))}
              </div>
            )}
          </main>
        </div>
      );
    }

    act(() => {
      root.render(<OverviewShell />);
    });
    await flushAsyncUi();

    // 1. Default view is Overview, Passive Banner is present, and MM is excluded by default
    expect(container.textContent).toContain('Overview Watchlist');
    expect(container.querySelector('[data-testid="passive-mode-banner"]')).not.toBeNull();
    expect(container.textContent).toContain('1 MM dikecualikan');
    expect(container.textContent).toContain('Positions 3/3 · Fills 2/2 (1 MM on-demand) · Ledger 3/3');

    // Feed at default >= $10,000 + Kecualikan MM ON shows SEND OUT ($60K) & BTC OPEN LONG ($45K), NOT Wintermute ($450K) and NOT HYPE ($3.5K)
    const feedSection = container.querySelector(
      'section[aria-label="Feed Aktivitas Terpadu Hari Ini (WIB)"]',
    )!;
    expect(feedSection.textContent).toContain('SEND OUT');
    expect(feedSection.textContent).toContain('OPEN LONG');
    expect(feedSection.textContent).not.toContain('Wintermute Desk');
    expect(feedSection.textContent).not.toContain('SPOT BUY');

    // 2. Toggle "Kecualikan Market Maker (MM)" OFF -> Wintermute Desk ($450K ETH) appears & BTC bias flips SHORT!
    const consensusSection = container.querySelector('section[aria-label="Konsensus per Koin"]')!;
    const mmSwitch = consensusSection.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(mmSwitch.getAttribute('aria-checked')).toBe('true');

    act(() => {
      mmSwitch.click();
    });
    await flushAsyncUi();

    expect(mmSwitch.getAttribute('aria-checked')).toBe('false');
    expect(consensusSection.textContent).toContain('SHORT');
    expect(feedSection.textContent).toContain('Wintermute Desk');

    // 3. Filter Feed: lower min notional to >= $1K & switch to Spot tab -> HYPE SPOT BUY ($3,500) appears!
    const preset1K = Array.from(feedSection.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('≥ $1K'),
    )!;
    const spotTab = Array.from(feedSection.querySelectorAll('button[role="tab"]')).find(
      (b) => b.textContent?.trim() === 'Spot',
    ) as HTMLButtonElement;

    act(() => {
      preset1K.click();
      spotTab.click();
    });
    await flushAsyncUi();

    expect(feedSection.textContent).toContain('SPOT BUY');
    expect(feedSection.textContent).not.toContain('SEND OUT');

    // 4. Click Spot row in Feed -> navigates to Spot Accumulator detail with tab='spot'!
    const spotRow = feedSection.querySelector('tbody tr') as HTMLTableRowElement;
    act(() => {
      spotRow.click();
    });

    expect(container.querySelector('[data-testid="wallet-detail-view"]')?.textContent).toContain(
      `Detail Wallet: ${W_SPOT.address} · tab=spot`,
    );
    // Passive Mode Banner MUST still be rendered on Detail Wallet view!
    expect(container.querySelector('[data-testid="passive-mode-banner"]')).not.toBeNull();

    // 5. Collapse sidebar (64px) & click permanent Overview icon -> returns to Overview!
    const collapseBtn = container.querySelector('button[aria-label="Lipat sidebar"]') as HTMLButtonElement;
    act(() => {
      collapseBtn.click();
    });
    const collapsedOverviewBtn = container.querySelector(
      'button[aria-label="Overview Watchlist"]',
    ) as HTMLButtonElement;
    expect(collapsedOverviewBtn).not.toBeNull();

    act(() => {
      collapsedOverviewBtn.click();
    });
    await flushAsyncUi();
    expect(container.textContent).toContain('Overview Watchlist');

    // 6. Liquidation Risk table: toggle "Tampilkan Med (5%–10%)" -> SOL (7.5% Med) appears alongside BTC (2.8% High)
    const liqSection = container.querySelector(
      'section[aria-label="Daftar Posisi Berisiko Likuidasi"]',
    )!;
    expect(liqSection.textContent).toContain('BTC');
    expect(liqSection.textContent).not.toContain('SOL');

    const medSwitch = liqSection.querySelector('button[role="switch"]') as HTMLButtonElement;
    act(() => {
      medSwitch.click();
    });
    expect(liqSection.textContent).toContain('SOL');

    // Click BTC High Risk row -> opens Directional Whale Detail on tab='perp'
    const firstLiqRow = liqSection.querySelector('tbody tr') as HTMLTableRowElement;
    act(() => {
      firstLiqRow.click();
    });
    expect(navEvents[navEvents.length - 1]).toEqual({
      address: W_WHALE.address,
      tab: 'perp',
    });

    // Return to Overview -> filter Transfer -> click SEND OUT -> scrollToTransfers: true!
    const backOverviewBtn = container.querySelector(
      'button[aria-label="Overview Watchlist"]',
    ) as HTMLButtonElement;
    act(() => {
      backOverviewBtn.click();
    });
    await flushAsyncUi();

    const feedAgain = container.querySelector(
      'section[aria-label="Feed Aktivitas Terpadu Hari Ini (WIB)"]',
    )!;
    const transferTab = Array.from(feedAgain.querySelectorAll('button[role="tab"]')).find(
      (b) => b.textContent?.trim() === 'Transfer',
    ) as HTMLButtonElement;
    act(() => {
      transferTab.click();
    });
    await flushAsyncUi();

    const transferRow = feedAgain.querySelector('tbody tr') as HTMLTableRowElement;
    act(() => {
      transferRow.click();
    });
    expect(navEvents[navEvents.length - 1]).toEqual({
      address: W_SPOT.address,
      tab: 'perp',
      scrollToTransfers: true,
    });
  });

  it('shows non-stablecoin Spot Holdings, unified X/totalWatchlist denominators, and Sementara badge that clears once sweep completes', () => {
    const wallets = [W_WHALE, W_SPOT, W_MM];
    // Only 2 of 3 snapshots loaded (W_MM not synced yet) & sweepProgress.running = true
    const partialSnapshots: WalletSnapshotRecord[] = [
      makeSnap({
        address: W_WHALE.address,
        accountValueUsd: 5_000_000,
        spotTotalUsd: 1_000_000,
        spotStableUsd: 1_000_000,
        spotNonStableUsd: 0,
      }),
      makeSnap({
        address: W_SPOT.address,
        accountValueUsd: 1_500_000,
        spotTotalUsd: 1_500_000,
        spotStableUsd: 700_000,
        spotNonStableUsd: 800_000,
        lastFillSyncedAt: null,
        lastLedgerSyncedAt: null,
      }),
    ];

    act(() => {
      root.render(
        <OverviewKpiStrip
          wallets={wallets}
          snapshots={partialSnapshots}
          spotLookup={null}
          sweepProgress={{
            running: true,
            total: 3,
            positionsSynced: 2,
            fillsSynced: 1,
            ledgerSynced: 1,
            priorityFillsPending: 0,
            lastCycleCompletedAt: null,
          }}
          excludeMarketMakers={true}
          isLeader={true}
          wsStatus="live"
          hideBalances={false}
          onToggleHideBalances={() => {}}
          onRefreshAll={() => {}}
          onCancelSweep={() => {}}
        />,
      );
    });

    // Spot Non-Stablecoin MUST display $800.0K (NOT $2.50M total spot with $1.7M stablecoins!)
    expect(container.querySelector('[data-testid="overview-spot-nonstable-value"]')?.textContent).toBe(
      '$800.0K',
    );
    // Unified denominator = 3 for Positions/Ledger and 2 non-MM (1 MM on-demand) for Fills
    expect(container.textContent).toContain('Positions 2/3 · Fills 1/2 (1 MM on-demand) · Ledger 1/3');
    expect(container.querySelector('[data-testid="overview-kpi-equity"]')?.textContent).toContain(
      '2/3 wallet',
    );
    // Subtle `Sementara` badge MUST appear on Equity, Realized PnL, and Spot Flow while incomplete/running
    expect(container.querySelector('[data-testid="overview-kpi-equity"]')?.textContent).toContain(
      'Sementara',
    );
    expect(container.querySelector('[data-testid="overview-kpi-realized"]')?.textContent).toContain(
      'Sementara',
    );

    // Complete sync (3/3 snapshots + running: false) -> `Sementara` MUST vanish!
    const completeSnapshots: WalletSnapshotRecord[] = [
      ...partialSnapshots.map((s) => ({
        ...s,
        lastFillSyncedAt: START_WIB + 60_000,
        lastLedgerSyncedAt: START_WIB + 60_000,
      })),
      makeSnap({
        address: W_MM.address,
        accountValueUsd: 2_000_000,
        spotTotalUsd: 2_000_000,
        spotStableUsd: 2_000_000,
        spotNonStableUsd: 0,
      }),
    ];

    act(() => {
      root.render(
        <OverviewKpiStrip
          wallets={wallets}
          snapshots={completeSnapshots}
          spotLookup={null}
          sweepProgress={{
            running: false,
            total: 3,
            positionsSynced: 3,
            fillsSynced: 3,
            ledgerSynced: 3,
            priorityFillsPending: 0,
            lastCycleCompletedAt: START_WIB + 70_000,
          }}
          excludeMarketMakers={true}
          isLeader={true}
          wsStatus="live"
          hideBalances={false}
          onToggleHideBalances={() => {}}
          onRefreshAll={() => {}}
          onCancelSweep={() => {}}
        />,
      );
    });

    expect(container.textContent).toContain('Positions 3/3 · Fills 2/2 (1 MM on-demand) · Ledger 3/3');
    expect(container.textContent).not.toContain('Sementara');
  });

  it('opens and closes Perp & Spot Coin Consensus Slide-Over Drawer (sorted largest USD first, synced with excludeMarketMakers, and click navigates to Detail Wallet)', async () => {
    const db = createTestDb('drawer-flow');
    const wallets = [W_WHALE, W_SPOT, W_MM];
    const snapshots: WalletSnapshotRecord[] = [
      makeSnap({
        address: W_WHALE.address,
        positions: [
          makePos({ coin: 'BTC', szi: 5, markPx: 100_000, positionValueUsd: 500_000, unrealizedPnlUsd: 15_000 }),
        ],
        spotFlowByTokenToday: [
          { symbol: 'HYPE', buyUsd: 120_000, sellUsd: 0, netFlowUsd: 120_000, direction: 'Akumulasi', fillCount: 3 },
        ],
      }),
      makeSnap({
        address: W_SPOT.address,
        positions: [
          makePos({ coin: 'BTC', szi: 20, markPx: 100_000, positionValueUsd: 2_000_000, unrealizedPnlUsd: 60_000 }),
        ],
        spotFlowByTokenToday: [
          { symbol: 'HYPE', buyUsd: 0, sellUsd: 40_000, netFlowUsd: -40_000, direction: 'Distribusi', fillCount: 1 },
        ],
      }),
      makeSnap({
        address: W_MM.address,
        positions: [
          makePos({ coin: 'BTC', direction: 'SHORT', szi: -90, markPx: 100_000, positionValueUsd: 9_000_000, unrealizedPnlUsd: -30_000 }),
        ],
        spotFlowByTokenToday: [
          { symbol: 'HYPE', buyUsd: 0, sellUsd: 500_000, netFlowUsd: -500_000, direction: 'Distribusi', fillCount: 25 },
        ],
      }),
    ];

    const navEvents: OverviewNavigateTarget[] = [];

    act(() => {
      root.render(
        <OverviewPage
          wallets={wallets}
          snapshots={snapshots}
          spotLookup={null}
          sweepProgress={{
            running: false,
            total: 3,
            positionsSynced: 3,
            fillsSynced: 3,
            ledgerSynced: 3,
            priorityFillsPending: 0,
            lastCycleCompletedAt: START_WIB + 60_000,
          }}
          isLeader={true}
          wsStatus="live"
          hideBalances={false}
          feedRefreshSignal={1}
          onToggleHideBalances={() => {}}
          onRefreshAll={() => {}}
          onCancelSweep={() => {}}
          onNavigateToWallet={(target) => navEvents.push(target)}
          onOpenAddModal={() => {}}
          onLoadSeedWallets={() => {}}
          db={db}
        />,
      );
    });
    await flushAsyncUi();

    // Top Net Spot Flow MUST equal Spot Consensus (+$120k - $40k = +$80.0K with MM excluded!)
    expect(container.querySelector('[data-testid="overview-net-spot-flow"]')?.textContent).toBe(
      '+$80.0K',
    );

    // 1. Click BTC row in Perp Consensus -> opens Perp Drawer with "MM dikecualikan", Longs sorted largest first
    const consensusSection = container.querySelector('section[aria-label="Konsensus per Koin"]')!;
    const btcButton = Array.from(consensusSection.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('BTC'),
    ) as HTMLButtonElement;
    act(() => {
      btcButton.click();
    });

    const drawer = container.querySelector('[data-testid="coin-consensus-drawer"]')!;
    expect(drawer).not.toBeNull();
    expect(drawer.textContent).toContain('MM dikecualikan');
    expect(drawer.textContent).not.toContain('Wintermute Desk'); // MM Short excluded!
    expect(drawer.textContent).toContain('Estimasi');

    const longSection = drawer.querySelector('section[aria-label="Kelompok Long"]')!;
    const longButtons = Array.from(longSection.querySelectorAll('button'));
    expect(longButtons).toHaveLength(2);
    // Spot Accumulator ($2.0M) MUST appear BEFORE Directional Whale ($500K)!
    expect(longButtons[0]!.textContent).toContain('Spot Accumulator');
    expect(longButtons[1]!.textContent).toContain('Directional Whale');

    // Click top Long wallet row -> closes drawer and navigates to tab 'perp'
    act(() => {
      (longButtons[0] as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="coin-consensus-drawer"]')).toBeNull();
    expect(navEvents[0]).toEqual({ address: W_SPOT.address, tab: 'perp' });

    // 2. Toggle Kecualikan MM OFF -> re-open BTC drawer -> Wintermute Desk ($9.0M Short) appears!
    const mmSwitch = consensusSection.querySelector('button[role="switch"]') as HTMLButtonElement;
    act(() => {
      mmSwitch.click();
    });
    // Top Net Spot Flow immediately syncs to -$420.0K!
    expect(container.querySelector('[data-testid="overview-net-spot-flow"]')?.textContent).toBe(
      '-$420.0K',
    );

    act(() => {
      btcButton.click();
    });
    const drawerWithMM = container.querySelector('[data-testid="coin-consensus-drawer"]')!;
    expect(drawerWithMM.textContent).not.toContain('MM dikecualikan');
    expect(drawerWithMM.textContent).toContain('Wintermute Desk');

    // Close via Escape key
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container.querySelector('[data-testid="coin-consensus-drawer"]')).toBeNull();

    // 3. Click HYPE row in Spot Consensus -> opens Spot Drawer (Akumulasi & Distribusi) -> click wallet opens tab 'spot'
    const hypeButton = Array.from(consensusSection.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('HYPE'),
    ) as HTMLButtonElement;
    act(() => {
      hypeButton.click();
    });

    const spotDrawer = container.querySelector('[data-testid="coin-consensus-drawer"]')!;
    expect(spotDrawer.textContent).toContain('Akumulasi (Buy)');
    expect(spotDrawer.textContent).toContain('Distribusi (Sell)');

    const accSection = spotDrawer.querySelector('section[aria-label="Kelompok Akumulasi (Buy)"]')!;
    const accRow = accSection.querySelector('button') as HTMLButtonElement;
    expect(accRow.textContent).toContain('Directional Whale');

    act(() => {
      accRow.click();
    });
    expect(container.querySelector('[data-testid="coin-consensus-drawer"]')).toBeNull();
    expect(navEvents[1]).toEqual({ address: W_WHALE.address, tab: 'spot' });
  });

  it('clears Sementara badge once non-MM fills complete (even when MM lastFillSyncedAt is null) and keeps LiqRisk card synced 1:1 with table', async () => {
    const db = createTestDb('mm-provisional-clear');
    const wallets = [W_WHALE, W_MM];
    const todayKey = getWibDayKey(START_WIB);
    const snapshots: WalletSnapshotRecord[] = [
      makeSnap({
        address: W_WHALE.address,
        accountValueUsd: 2_000_000,
        statusBadge: 'LONG',
        dayKeyWib: todayKey,
        lastFillSyncedAt: START_WIB + 5_000,
        lastLedgerSyncedAt: START_WIB + 5_000,
        realizedPnlTodayAllUsd: 15_000,
        positions: [
          {
            coin: 'BTC',
            ticker: 'BTC',
            dex: '',
            isHip3: false,
            hip3Badge: null,
            direction: 'LONG',
            szi: 5,
            absSize: 5,
            entryPx: 98_000,
            snapshotMarkPx: 100_000,
            markPx: 100_000,
            positionValueUsd: 500_000,
            unrealizedPnlUsd: 10_000,
            roePct: 10,
            marginUsedUsd: 100_000,
            leverageType: 'cross',
            leverageValue: 5,
            isEstimated: false,
            liquidation: {
              liquidationPx: 97_500,
              liquidationPxDisplay: '97500',
              distancePct: 2.5,
              distanceDisplay: '2.5%',
              risk: 'HIGH',
              riskLabel: 'High',
            },
          },
        ],
      }),
      makeSnap({
        address: W_MM.address,
        accountValueUsd: 10_000_000,
        statusBadge: 'SHORT',
        dayKeyWib: todayKey,
        lastFillSyncedAt: null, // Smart Tier MM intentionally skips background fills
        lastLedgerSyncedAt: START_WIB + 5_000,
        positions: [
          {
            coin: 'ETH',
            ticker: 'ETH',
            dex: '',
            isHip3: false,
            hip3Badge: null,
            direction: 'SHORT',
            szi: -100,
            absSize: 100,
            entryPx: 3_000,
            snapshotMarkPx: 3_000,
            markPx: 3_000,
            positionValueUsd: 300_000,
            unrealizedPnlUsd: -5_000,
            roePct: -5,
            marginUsedUsd: 50_000,
            leverageType: 'cross',
            leverageValue: 6,
            isEstimated: false,
            liquidation: {
              liquidationPx: 3_060,
              liquidationPxDisplay: '3060',
              distancePct: 2.0,
              distanceDisplay: '2.0%',
              risk: 'HIGH',
              riskLabel: 'High',
            },
          },
        ],
      }),
    ];

    act(() => {
      root.render(
        <OverviewPage
          wallets={wallets}
          snapshots={snapshots}
          spotLookup={null}
          sweepProgress={{
            running: false,
            total: 2,
            positionsSynced: 2,
            fillsSynced: 2,
            mmTotal: 1,
            nonMmTotal: 1,
            nonMmFillsSynced: 1,
            ledgerSynced: 2,
            priorityFillsPending: 0,
            lastCycleCompletedAt: START_WIB + 60_000,
          }}
          isLeader={true}
          wsStatus="live"
          hideBalances={false}
          feedRefreshSignal={1}
          onToggleHideBalances={() => {}}
          onRefreshAll={() => {}}
          onCancelSweep={() => {}}
          onNavigateToWallet={() => {}}
          onOpenAddModal={() => {}}
          onLoadSeedWallets={() => {}}
          db={db}
        />,
      );
    });
    await flushAsyncUi();

    // Non-MM fills are 1/1 -> NO "Sementara" badge anywhere on Overview!
    expect(container.textContent).toContain('Positions 2/2 · Fills 1/1 (1 MM on-demand) · Ledger 2/2');
    expect(container.textContent).not.toContain('Sementara');

    // Total Ekuitas stays FULL ($12M = $2M + $10M) with subtle note
    const equityCard = container.querySelector('[data-testid="overview-kpi-equity"]')!;
    expect(equityCard.textContent).toContain('$12,000,000');
    expect(equityCard.textContent).toContain('termasuk 1 MM');

    // With default excludeMarketMakers=true -> LiqRisk card shows 1, LiqRisk table shows 1 row (only W_WHALE!)
    const liqSection = container.querySelector('#overview-liq-risk')!;
    expect(liqSection.textContent).toContain('1 posisi');
    expect(container.textContent).toContain('1posisi berisiko tinggi');
  });

  it('registers ZERO allMids subscriptions when CoinConsensusDrawer is closed (target === null)', () => {
    const subSpy = vi.spyOn(liveMidsStore, 'subscribeAll');

    act(() => {
      root.render(
        <CoinConsensusDrawer
          target={null}
          wallets={[W_WHALE]}
          snapshots={[]}
          excludeMarketMakers={true}
          hideBalances={false}
          onClose={() => {}}
          onSelectWallet={() => {}}
        />,
      );
    });

    expect(subSpy).not.toHaveBeenCalled();
    subSpy.mockRestore();
  });
});
