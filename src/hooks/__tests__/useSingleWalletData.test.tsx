// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  trackerDb,
  type WalletSnapshotRecord,
} from '../../db/trackerDb';
import type {
  ClearinghouseState,
  Portfolio,
  RawFill,
  SpotClearinghouseState,
  SpotMetaAndAssetCtxs,
} from '../../schemas/hyperliquidApi';
import { sharedHyperliquidService } from '../../services/watchlistSweep';
import { getStartOfTodayWibMs, getWibDayKey } from '../../utils/timeWib';
import {
  useSingleWalletData,
  type SingleWalletViewModel,
} from '../useSingleWalletData';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const W_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const W_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const W_MM = '0xcccccccccccccccccccccccccccccccccccccccc';

const MOCK_SPOT_META_TUPLE: SpotMetaAndAssetCtxs = [
  {
    tokens: [
      { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0, isCanonical: true },
      { name: 'HYPE', szDecimals: 2, weiDecimals: 8, index: 150, isCanonical: true },
    ],
    universe: [{ tokens: [150, 0], name: '@107', index: 107, isCanonical: true }],
  },
  [{ coin: '@107', markPx: '30', midPx: '30' }],
];

function makeCh(accountValue: string, coin?: string, szi?: string): ClearinghouseState {
  return {
    marginSummary: {
      accountValue,
      totalNtlPos: coin ? '50000' : '0',
      totalRawUsd: accountValue,
      totalMarginUsed: coin ? '5000' : '0',
    },
    assetPositions: coin
      ? [
          {
            type: 'oneWay',
            position: {
              coin,
              szi: szi ?? '1',
              leverage: { type: 'cross', value: 10 },
              entryPx: '50000',
              positionValue: '50000',
              unrealizedPnl: '1200',
              liquidationPx: '40000',
              marginUsed: '5000',
            },
          },
        ]
      : [],
  };
}

function makeSpot(usdc: string, hype = '0'): SpotClearinghouseState {
  return {
    balances: [
      { coin: 'USDC', token: 0, total: usdc, hold: '0', entryNtl: '0' },
      ...(Number(hype) > 0
        ? [{ coin: 'HYPE', token: 150, total: hype, hold: '0', entryNtl: '10000' }]
        : []),
    ],
  };
}

function makePortfolio(pnlVal: string): Portfolio {
  const t = Date.now();
  return [
    ['day', { accountValueHistory: [[t - 1000, '100000'], [t, '105000']], pnlHistory: [[t - 1000, '0'], [t, pnlVal]], vlm: '10000' }],
    ['week', { accountValueHistory: [[t, '105000']], pnlHistory: [[t, pnlVal]], vlm: '10000' }],
    ['month', { accountValueHistory: [[t, '105000']], pnlHistory: [[t, pnlVal]], vlm: '10000' }],
    ['allTime', { accountValueHistory: [[t, '105000']], pnlHistory: [[t, pnlVal]], vlm: '10000' }],
  ];
}

let container: HTMLDivElement;
let root: Root;

async function clearDbTables() {
  await Promise.all([
    trackerDb.wallets.clear(),
    trackerDb.walletSnapshots.clear(),
    trackerDb.fillsToday.clear(),
    trackerDb.ledgerToday.clear(),
    trackerDb.portfolioCache.clear(),
    trackerDb.positionOpenTimes.clear(),
    trackerDb.metaCache.clear(),
    trackerDb.appMeta.clear(),
  ]);
}

async function flushUi(ms = 35): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(async () => {
  await clearDbTables();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
  await clearDbTables();
});

describe('useSingleWalletData (anti-stale bleed, 2-stage progressive load, MM on-demand summary, Spot idle fix)', () => {
  it('clears Wallet A live state immediately on switch to Wallet B, renders Stage 1 before slow fills finish, and does not mislabel Spot holders as IDLE', async () => {
    const nowMs = Date.now();
    const startWib = getStartOfTodayWibMs(nowMs);
    const todayKey = getWibDayKey(startWib);

    // Seed Dexie metaCache so getSharedMarketMeta uses cached spotMeta/perpDexs cleanly
    await trackerDb.metaCache.bulkPut([
      { key: 'spotMeta', data: MOCK_SPOT_META_TUPLE[0], updatedAt: nowMs },
      { key: 'perpDexs', data: [null], updatedAt: nowMs },
    ]);

    // Pre-seed Wallet B cached snapshot (Spot holder with $30k HYPE, 0 Perp positions!)
    const snapB: WalletSnapshotRecord = {
      address: W_B,
      updatedAt: nowMs - 10_000,
      mode: 'default',
      modeFetchedAt: nowMs - 10_000,
      activeHip3Dexs: [],
      lastFullHip3ScanAt: nowMs - 10_000,
      borrowLendState: null,
      borrowLendFetchedAt: null,
      equityCompleteness: 'complete',
      balanceStatus: 'lengkap',
      accountValueUsd: 35_000,
      perpLongUsd: 0,
      perpShortUsd: 0,
      perpUPnlUsd: 0,
      spotTotalUsd: 35_000,
      spotStableUsd: 5_000,
      spotNonStableUsd: 30_000,
      netBorrowLendUsd: 0,
      positions: [],
      spotBalances: [
        {
          tokenIndex: 150,
          coin: 'HYPE',
          symbol: 'HYPE',
          isStablecoin: false,
          total: 1_000,
          hold: 0,
          available: 1_000,
          priceUsd: 30,
          priceSource: 'spot-usdc',
          unpriced: false,
          valueUsd: 30_000,
          entryNtlUsd: 10_000,
          avgBuyPxUsd: 10,
          unrealizedPnlUsd: 20_000,
          unrealizedPnlPct: 200,
        },
      ],
      statusBadge: 'SPOT',
      lastActiveTime: startWib + 500,
      lastFillSyncedAt: startWib + 500,
      lastLedgerSyncedAt: startWib + 500,
      dayKeyWib: todayKey,
      todaySummaryDateWib: startWib,
      realizedPnlTodayAllUsd: 0,
      realizedPnlTodayPerpUsd: 0,
      spotBuyTodayUsd: 0,
      spotSellTodayUsd: 0,
      netSpotFlowTodayUsd: 0,
      spotFlowByTokenToday: [],
    };
    await trackerDb.walletSnapshots.put(snapB);

    const slowFillsDeferred: { resolve: ((fills: RawFill[]) => void) | null } = { resolve: null };
    vi.spyOn(sharedHyperliquidService, 'getSpotMetaAndAssetCtxs').mockResolvedValue(MOCK_SPOT_META_TUPLE);
    vi.spyOn(sharedHyperliquidService, 'getPerpDexs').mockResolvedValue([null]);
    vi.spyOn(sharedHyperliquidService, 'getAllMids').mockResolvedValue({ '@107': '30', BTC: '50000' });
    vi.spyOn(sharedHyperliquidService, 'getUserAbstraction').mockResolvedValue('default');
    vi.spyOn(sharedHyperliquidService, 'getClearinghouseState').mockImplementation(async (addr) =>
      addr === W_A ? makeCh('500000', 'BTC', '1') : makeCh('0'),
    );
    vi.spyOn(sharedHyperliquidService, 'getSpotClearinghouseState').mockImplementation(async (addr) =>
      addr === W_A ? makeSpot('100000') : makeSpot('5000', '1000'),
    );
    vi.spyOn(sharedHyperliquidService, 'getPortfolio').mockImplementation(async (addr) =>
      addr === W_A ? makePortfolio('99999') : makePortfolio('1234'),
    );
    vi.spyOn(sharedHyperliquidService, 'getUserNonFundingLedgerUpdates').mockResolvedValue([]);
    vi.spyOn(sharedHyperliquidService, 'getUserFills').mockResolvedValue([]);
    vi.spyOn(sharedHyperliquidService, 'getUserFillsByTime').mockImplementation((addr) => {
      if (addr === W_B) {
        return new Promise<RawFill[]>((resolve) => {
          slowFillsDeferred.resolve = resolve;
        });
      }
      return Promise.resolve([]);
    });

    let latestVm: SingleWalletViewModel | null = null;
    function Harness({ addr }: { addr: string }) {
      latestVm = useSingleWalletData(addr, 'perp', true);
      return null;
    }

    // 1. Open Wallet A -> finishes loading with $99,999 day PnL & BTC position
    act(() => {
      root.render(<Harness addr={W_A} />);
    });
    await flushUi(80);
    expect(latestVm!.address).toBe(W_A);
    expect(latestVm!.portfolioAllSummary.day).toBe(99_999);
    expect(latestVm!.positions).toHaveLength(1);

    // 2. Switch to Wallet B (whose fills fetch is deliberately STILL pending!)
    act(() => {
      root.render(<Harness addr={W_B} />);
    });
    await flushUi(60);

    // CRITICAL: Zero Wallet A stale bleed! Wallet B renders Stage 1 immediately while Stage 2 fills are still pending!
    expect(latestVm!.address).toBe(W_B);
    expect(latestVm!.isLoading).toBe(false);
    expect(latestVm!.positions).toHaveLength(0);
    expect(latestVm!.portfolioAllSummary.day).toBe(1_234); // NEVER 99,999 from Wallet A!
    expect(latestVm!.equity?.spotNonStableUsd).toBe(30_000);
    // Spot holder ($30k HYPE) MUST NOT be flagged as IDLE!
    expect(latestVm!.isWalletIdle).toBe(false);

    // Release pending Stage 2 fills for clean teardown
    slowFillsDeferred.resolve?.([]);
    await flushUi(40);
  });

  it('persists chunked on-demand daily summary onto walletSnapshots when opening an MM wallet whose background fills were skipped', async () => {
    const nowMs = Date.now();
    const startWib = getStartOfTodayWibMs(nowMs);

    await trackerDb.metaCache.bulkPut([
      { key: 'spotMeta', data: MOCK_SPOT_META_TUPLE[0], updatedAt: nowMs },
      { key: 'perpDexs', data: [null], updatedAt: nowMs },
    ]);

    // Pre-existing MM snapshot from background sweep (`lastFillSyncedAt: null` because Smart Tier MM skipped fills!)
    await trackerDb.walletSnapshots.put({
      address: W_MM,
      updatedAt: nowMs - 5_000,
      mode: 'default',
      modeFetchedAt: nowMs - 5_000,
      activeHip3Dexs: [],
      lastFullHip3ScanAt: nowMs - 5_000,
      borrowLendState: null,
      borrowLendFetchedAt: null,
      equityCompleteness: 'complete',
      balanceStatus: 'lengkap',
      accountValueUsd: 5_000_000,
      perpLongUsd: 0,
      perpShortUsd: 0,
      perpUPnlUsd: 0,
      spotTotalUsd: 5_000_000,
      spotStableUsd: 5_000_000,
      spotNonStableUsd: 0,
      netBorrowLendUsd: 0,
      positions: [],
      spotBalances: [],
      statusBadge: 'IDLE',
      lastActiveTime: null,
      lastFillSyncedAt: null,
      lastLedgerSyncedAt: startWib + 1000,
      dayKeyWib: null,
      todaySummaryDateWib: null,
      realizedPnlTodayAllUsd: 0,
      realizedPnlTodayPerpUsd: 0,
      spotBuyTodayUsd: 0,
      spotSellTodayUsd: 0,
      netSpotFlowTodayUsd: 0,
      spotFlowByTokenToday: [],
    });

    const mmFills: RawFill[] = [
      {
        coin: 'BTC',
        px: '100000',
        sz: '1',
        side: 'A',
        time: startWib + 10_000,
        startPosition: '1',
        dir: 'Close Long',
        closedPnl: '4200',
        hash: '0xmm1',
        oid: 101,
        crossed: true,
        fee: '20',
        feeToken: 'USDC',
        tid: 1,
      },
      {
        coin: '@107',
        px: '30',
        sz: '500',
        side: 'B',
        time: startWib + 20_000,
        startPosition: '0',
        dir: 'Buy',
        closedPnl: '0',
        hash: '0xmm2',
        oid: 102,
        crossed: true,
        fee: '5',
        feeToken: 'USDC',
        tid: 2,
      },
    ];

    vi.spyOn(sharedHyperliquidService, 'getSpotMetaAndAssetCtxs').mockResolvedValue(MOCK_SPOT_META_TUPLE);
    vi.spyOn(sharedHyperliquidService, 'getPerpDexs').mockResolvedValue([null]);
    vi.spyOn(sharedHyperliquidService, 'getAllMids').mockResolvedValue({ '@107': '30' });
    vi.spyOn(sharedHyperliquidService, 'getUserAbstraction').mockResolvedValue('default');
    vi.spyOn(sharedHyperliquidService, 'getClearinghouseState').mockResolvedValue(makeCh('0'));
    vi.spyOn(sharedHyperliquidService, 'getSpotClearinghouseState').mockResolvedValue(makeSpot('5000000'));
    vi.spyOn(sharedHyperliquidService, 'getPortfolio').mockResolvedValue(makePortfolio('4175'));
    vi.spyOn(sharedHyperliquidService, 'getUserNonFundingLedgerUpdates').mockResolvedValue([]);
    vi.spyOn(sharedHyperliquidService, 'getUserFillsByTime').mockResolvedValue(mmFills);

    let latestVm: SingleWalletViewModel | null = null;
    function Harness() {
      latestVm = useSingleWalletData(W_MM, 'perp', true);
      return null;
    }

    act(() => {
      root.render(<Harness />);
    });
    await flushUi(120);

    // Stage 2 on-demand MUST update MM snapshot daily summaries chunked in Dexie!
    const updatedSnap = await trackerDb.walletSnapshots.get(W_MM);
    expect(updatedSnap?.lastFillSyncedAt).toBe(startWib + 20_000);
    expect(updatedSnap?.realizedPnlTodayPerpUsd).toBeCloseTo(4_180, 4); // 4200 - 20
    expect(updatedSnap?.realizedPnlTodayAllUsd).toBeCloseTo(4_175, 4); // 4200 - 20 - 5
    expect(updatedSnap?.spotBuyTodayUsd).toBeCloseTo(15_000, 4); // 500 * $30
    expect(updatedSnap?.netSpotFlowTodayUsd).toBeCloseTo(15_000, 4);

    // KPIs exposed to UI MUST reflect exact full-day MM values!
    expect(latestVm!.realizedPnlAll?.selectedRealizedPnlUsd).toBeCloseTo(4_175, 4);
    expect(latestVm!.realizedPnlPerp?.selectedRealizedPnlUsd).toBeCloseTo(4_180, 4);
    expect(latestVm!.netSpotFlow?.totalNetFlowUsd).toBeCloseTo(15_000, 4);
  });
});
