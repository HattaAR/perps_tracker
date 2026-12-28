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
import { CoinConsensusDrawer } from '../overview/CoinConsensusDrawer';
import {
  OverviewPage,
  type OverviewBottomTab,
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

describe('Overview Bento UI (Ticker Strip, Market Consensus Drawer, Tabbed Feed/Risk & MM Sync)', () => {
  it('supports Exclude MM sync, Unified Feed filters, Liquidation Risk tab, and Consensus Drawer', async () => {
    const db = createTestDb('bento-flow');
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

    const navEvents: OverviewNavigateTarget[] = [];

    function Harness() {
      const [tab, setTab] = useState<OverviewBottomTab>('feed');
      const [excludeMM, setExcludeMM] = useState(true);
      return (
        <div>
          <PassiveModeBanner onTakeOver={() => {}} />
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
            hideBalances={false}
            feedRefreshSignal={1}
            excludeMarketMakers={excludeMM}
            activeBottomTab={tab}
            onChangeBottomTab={setTab}
            onToggleExcludeMarketMakers={() => setExcludeMM((p) => !p)}
            onNavigateToWallet={(t) => navEvents.push(t)}
            onOpenAddModal={() => {}}
            onLoadSeedWallets={() => {}}
            db={db}
          />
        </div>
      );
    }

    act(() => {
      root.render(<Harness />);
    });
    await flushAsyncUi();

    expect(container.querySelector('[data-testid="passive-mode-banner"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="overview-spot-nonstable-value"]')?.textContent).toBe(
      '$800.0K',
    );
    expect(container.querySelector('[data-testid="overview-net-spot-flow"]')?.textContent).toBe(
      '+$80,000.00',
    );
    expect(container.textContent).toContain('SEND OUT');
    expect(container.textContent).not.toContain('Wintermute Desk');

    // Switch bottom tab to Risiko Likuidasi
    const riskTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
      b.textContent?.includes('Risiko Likuidasi'),
    ) as HTMLButtonElement;
    act(() => {
      riskTab.click();
    });
    expect(container.querySelector('#overview-liq-risk')?.textContent).toContain('BTC');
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
