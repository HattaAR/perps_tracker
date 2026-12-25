import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  TrackerDatabase,
  upsertFillsToday,
  upsertLedgerToday,
  type StoredFillRecord,
  type StoredLedgerRecord,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from '../../db/trackerDb';
import { getStartOfTodayWibMs, getWibDayKey } from '../../utils/timeWib';
import {
  buildUnifiedActivityFeed,
  computeCoinConsensus,
  computeOverviewKpis,
  DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
  isMarketMakerWallet,
  loadUnifiedActivityFeedFromDb,
  selectLiquidationRiskPositions,
  selectPerpCoinDrawerBreakdown,
  selectSpotTokenDrawerBreakdown,
} from '../overview';
import type { ParsedPerpPosition } from '../positions';

const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-overview-${suffix}-${Date.now()}-${Math.random()}`);
  createdDbs.push(db);
  return db;
}

afterEach(async () => {
  while (createdDbs.length > 0) {
    const db = createdDbs.pop()!;
    db.close();
    await db.delete();
  }
});

const NOW_MS = Date.parse('2026-12-25T08:00:00Z'); // 15:00 WIB
const START_WIB = getStartOfTodayWibMs(NOW_MS);

const W_WHALE_1: WatchlistWalletRecord = {
  address: '0x1111111111111111111111111111111111111111',
  label: 'Directional Whale #1',
  note: 'Swing BTC/ETH',
  tags: ['Swing', 'Summary'], // "Summary" must NOT false-match "MM"!
  pinned: true,
  addedAt: 1,
  sortOrder: 0,
};

const W_WHALE_2: WatchlistWalletRecord = {
  address: '0x2222222222222222222222222222222222222222',
  label: 'Spot Accumulator #2',
  note: 'Spot + HIP-3',
  tags: ['Spot', 'HIP-3'],
  pinned: false,
  addedAt: 2,
  sortOrder: 1,
};

const W_MM_1: WatchlistWalletRecord = {
  address: '0x3333333333333333333333333333333333333333',
  label: 'Wintermute MM',
  note: 'Delta neutral hedger',
  tags: ['mm', 'HFT'],
  pinned: false,
  addedAt: 3,
  sortOrder: 2,
};

const W_MM_2: WatchlistWalletRecord = {
  address: '0x4444444444444444444444444444444444444444',
  label: 'Jump Desk',
  note: 'Market making',
  tags: ['Market Maker'],
  pinned: false,
  addedAt: 4,
  sortOrder: 3,
};

const W_IDLE: WatchlistWalletRecord = {
  address: '0x5555555555555555555555555555555555555555',
  label: 'Idle Vault',
  note: '',
  tags: [],
  pinned: false,
  addedAt: 5,
  sortOrder: 4,
};

function makePos(overrides: Partial<ParsedPerpPosition>): ParsedPerpPosition {
  const szi = overrides.szi ?? 1;
  const markPx = overrides.markPx ?? 100_000;
  const positionValueUsd = overrides.positionValueUsd ?? Math.abs(szi) * markPx;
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
    positionValueUsd,
    unrealizedPnlUsd: 5_000,
    roePct: 25,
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
    ...overrides,
  };
}

function makeSnap(overrides: Partial<WalletSnapshotRecord>): WalletSnapshotRecord {
  return {
    address: W_WHALE_1.address,
    updatedAt: NOW_MS,
    mode: 'unifiedAccount',
    modeFetchedAt: NOW_MS,
    activeHip3Dexs: [],
    lastFullHip3ScanAt: NOW_MS,
    borrowLendState: null,
    borrowLendFetchedAt: NOW_MS,
    equityCompleteness: 'complete',
    balanceStatus: 'lengkap',
    accountValueUsd: 1_000_000,
    perpLongUsd: 0,
    perpShortUsd: 0,
    perpUPnlUsd: 0,
    spotTotalUsd: 0,
    spotStableUsd: 0,
    spotNonStableUsd: 0,
    netBorrowLendUsd: 0,
    positions: [],
    spotBalances: [],
    statusBadge: 'IDLE',
    lastActiveTime: START_WIB + 1000,
    lastFillSyncedAt: START_WIB + 1000,
    lastLedgerSyncedAt: START_WIB + 1000,
    todaySummaryDateWib: START_WIB,
    netSpotFlowTodayUsd: 0,
    spotBuyTodayUsd: 0,
    spotSellTodayUsd: 0,
    realizedPnlTodayAllUsd: 0,
    realizedPnlTodayPerpUsd: 0,
    spotFlowByTokenToday: [],
    ...overrides,
  };
}

describe('isMarketMakerWallet tag detection', () => {
  it('matches MM and Market Maker case-insensitively without false-matching substrings like Summary', () => {
    expect(isMarketMakerWallet(W_WHALE_1)).toBe(false); // has "Summary"
    expect(isMarketMakerWallet(W_WHALE_2)).toBe(false);
    expect(isMarketMakerWallet(W_MM_1)).toBe(true); // "mm"
    expect(isMarketMakerWallet(W_MM_2)).toBe(true); // "Market Maker"
    expect(isMarketMakerWallet({ tags: ['  MARKET-MAKER '] })).toBe(true);
  });
});

describe('Overview KPIs & Coin Consensus with excludeMarketMakers', () => {
  const wallets = [W_WHALE_1, W_WHALE_2, W_MM_1, W_MM_2, W_IDLE];

  const snapshots: WalletSnapshotRecord[] = [
    makeSnap({
      address: W_WHALE_1.address,
      accountValueUsd: 5_000_000,
      statusBadge: 'LONG',
      perpLongUsd: 2_000_000,
      perpUPnlUsd: 120_000,
      spotTotalUsd: 1_000_000,
      spotStableUsd: 1_000_000,
      spotNonStableUsd: 0,
      realizedPnlTodayAllUsd: 45_000,
      realizedPnlTodayPerpUsd: 40_000,
      spotBuyTodayUsd: 50_000,
      spotSellTodayUsd: 0,
      netSpotFlowTodayUsd: 50_000,
      spotFlowByTokenToday: [
        { symbol: 'NEURAL', buyUsd: 50_000, sellUsd: 0, netFlowUsd: 50_000, direction: 'Akumulasi', fillCount: 2 },
      ],
      positions: [
        makePos({
          coin: 'BTC',
          szi: 20,
          markPx: 100_000,
          positionValueUsd: 2_000_000,
          unrealizedPnlUsd: 120_000,
          liquidation: {
            liquidationPx: 97_000,
            liquidationPxDisplay: '97000',
            distancePct: 3.0,
            distanceDisplay: '3.0%',
            risk: 'HIGH',
            riskLabel: 'High',
          },
        }),
      ],
    }),
    makeSnap({
      address: W_WHALE_2.address,
      accountValueUsd: 2_000_000,
      statusBadge: 'PERP+SPOT',
      perpLongUsd: 1_000_000,
      perpUPnlUsd: 30_000,
      spotTotalUsd: 1_500_000,
      spotStableUsd: 500_000,
      spotNonStableUsd: 1_000_000,
      realizedPnlTodayAllUsd: 15_000,
      realizedPnlTodayPerpUsd: 5_000,
      spotBuyTodayUsd: 100_000,
      spotSellTodayUsd: 20_000,
      netSpotFlowTodayUsd: 80_000,
      lastLedgerSyncedAt: null, // Not yet ledger-synced today
      spotFlowByTokenToday: [
        { symbol: 'UBTC', buyUsd: 100_000, sellUsd: 0, netFlowUsd: 100_000, direction: 'Akumulasi', fillCount: 3 },
        { symbol: 'USDUC', buyUsd: 0, sellUsd: 20_000, netFlowUsd: -20_000, direction: 'Distribusi', fillCount: 1 },
        // Guardrail: even if a stablecoin sneaks into array, consensus MUST still filter it out
        { symbol: 'USDT0', buyUsd: 999_000, sellUsd: 0, netFlowUsd: 999_000, direction: 'Akumulasi', fillCount: 1 },
      ],
      positions: [
        makePos({
          coin: 'BTC',
          szi: 10,
          markPx: 100_000,
          positionValueUsd: 1_000_000,
          unrealizedPnlUsd: 30_000,
          liquidation: {
            liquidationPx: 93_000,
            liquidationPxDisplay: '93000',
            distancePct: 7.0,
            distanceDisplay: '7.0%',
            risk: 'MED',
            riskLabel: 'Med',
          },
        }),
      ],
    }),
    makeSnap({
      address: W_MM_1.address,
      accountValueUsd: 20_000_000,
      statusBadge: 'SHORT',
      perpShortUsd: 10_000_000,
      perpUPnlUsd: -50_000,
      spotBuyTodayUsd: 0,
      spotSellTodayUsd: 300_000,
      netSpotFlowTodayUsd: -300_000,
      spotFlowByTokenToday: [
        { symbol: 'UBTC', buyUsd: 0, sellUsd: 300_000, netFlowUsd: -300_000, direction: 'Distribusi', fillCount: 40 },
      ],
      positions: [
        makePos({
          coin: 'BTC',
          direction: 'SHORT',
          szi: -100,
          markPx: 100_000,
          positionValueUsd: 10_000_000,
          unrealizedPnlUsd: -50_000,
          liquidation: {
            liquidationPx: 120_000,
            liquidationPxDisplay: '120000',
            distancePct: 20.0,
            distanceDisplay: '20.0%',
            risk: 'LOW',
            riskLabel: 'Low',
          },
        }),
      ],
    }),
    makeSnap({
      address: W_MM_2.address,
      accountValueUsd: 3_000_000,
      statusBadge: 'IDLE',
      lastFillSyncedAt: null,
      lastLedgerSyncedAt: null,
    }),
    makeSnap({
      address: W_IDLE.address,
      accountValueUsd: 100_000,
      statusBadge: 'IDLE',
      equityCompleteness: 'incomplete',
      balanceStatus: 'belum lengkap',
    }),
  ];

  it('computes combined Overview KPIs strictly from lightweight walletSnapshots (including Positions/Fills/Ledger progress & High Liq count)', () => {
    const kpis = computeOverviewKpis({
      wallets,
      snapshots,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });

    expect(kpis.totalEquityUsd).toBe(30_100_000);
    expect(kpis.totalWallets).toBe(5);
    expect(kpis.activeWalletCount).toBe(3);
    expect(kpis.idleWalletCount).toBe(2);
    expect(kpis.positionsSyncedCount).toBe(5);
    expect(kpis.fillsSyncedCount).toBe(4);
    expect(kpis.ledgerSyncedCount).toBe(3);
    expect(kpis.incompleteBalanceCount).toBe(1);

    expect(kpis.perpLongUsd).toBe(3_000_000);
    expect(kpis.perpShortUsd).toBe(10_000_000);
    expect(kpis.totalPerpExposureUsd).toBe(13_000_000);
    expect(kpis.totalPerpUPnlUsd).toBe(100_000);
    expect(kpis.perpUPnlIsEstimated).toBe(true);

    expect(kpis.spotBuyTodayUsd).toBe(150_000);
    expect(kpis.spotSellTodayUsd).toBe(320_000);
    expect(kpis.netSpotFlowTodayUsd).toBe(-170_000);
    expect(kpis.spotFlowDirection).toBe('Distribusi');

    expect(kpis.realizedPnlTodayAllUsd).toBe(60_000);
    expect(kpis.realizedPnlTodayPerpUsd).toBe(45_000);
    expect(kpis.fundingExcludedDisclosure).toBe('Belum termasuk funding');

    expect(kpis.highLiqRiskPositionCount).toBe(1);
    expect(kpis.medLiqRiskPositionCount).toBe(1);
  });

  it('flips directional consensus cleanly when excludeMarketMakers is toggled true vs false', () => {
    // With MM included: MM's $10M BTC hedge short overwhelms $3M directional longs -> SHORT bias!
    const withMM = computeCoinConsensus({
      wallets,
      snapshots,
      excludeMarketMakers: false,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(withMM.excludedMarketMakerCount).toBe(0);
    const btcWithMM = withMM.perpCoins.find((c) => c.coin === 'BTC')!;
    expect(btcWithMM.longWalletCount).toBe(2);
    expect(btcWithMM.shortWalletCount).toBe(1);
    expect(btcWithMM.biasDirection).toBe('SHORT');

    // Spot UBTC with MM: +$100k - $300k = -$200k Distribusi
    const ubtcWithMM = withMM.spotTokens.find((t) => t.symbol === 'UBTC')!;
    expect(ubtcWithMM.netFlowUsd).toBe(-200_000);
    expect(ubtcWithMM.direction).toBe('Distribusi');
    // Stablecoin USDT0 MUST be excluded, while NEURAL & USDUC MUST be kept
    expect(withMM.spotTokens.find((t) => t.symbol === 'USDT0')).toBeUndefined();
    expect(withMM.spotTokens.find((t) => t.symbol === 'NEURAL')?.netFlowUsd).toBe(50_000);
    expect(withMM.spotTokens.find((t) => t.symbol === 'USDUC')?.netFlowUsd).toBe(-20_000);

    // With excludeMarketMakers: true -> BOTH W_MM_1 ("mm") & W_MM_2 ("Market Maker") are excluded!
    const withoutMM = computeCoinConsensus({
      wallets,
      snapshots,
      excludeMarketMakers: true,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(withoutMM.excludedMarketMakerCount).toBe(2);
    expect(withoutMM.includedWalletCount).toBe(3);

    const btcNoMM = withoutMM.perpCoins.find((c) => c.coin === 'BTC')!;
    expect(btcNoMM.longWalletCount).toBe(2);
    expect(btcNoMM.shortWalletCount).toBe(0);
    expect(btcNoMM.longUsd).toBe(3_000_000);
    expect(btcNoMM.shortUsd).toBe(0);
    expect(btcNoMM.longPct).toBeCloseTo(100, 6);
    expect(btcNoMM.biasDirection).toBe('LONG');

    const ubtcNoMM = withoutMM.spotTokens.find((t) => t.symbol === 'UBTC')!;
    expect(ubtcNoMM.netFlowUsd).toBe(100_000);
    expect(ubtcNoMM.direction).toBe('Akumulasi');
    expect(ubtcNoMM.buyerWalletCount).toBe(1);
    expect(ubtcNoMM.sellerWalletCount).toBe(0);
  });
});

describe('Overview Unified Activity Feed (fillsToday + ledgerToday, minNotional, excludeMM, pagination)', () => {
  const wallets = [W_WHALE_1, W_WHALE_2, W_MM_1];

  const fills: StoredFillRecord[] = [
    // Split OID 5001 across 3 partial fills ($4,000 each = $12,000 total -> MUST PASS $10,000 filter!)
    ...[1, 2, 3].map((idx) => ({
      address: W_WHALE_1.address,
      coin: 'BTC',
      tid: idx,
      oid: 5001,
      hash: `0xf${idx}`,
      px: '100000',
      sz: '0.04',
      side: 'B',
      time: START_WIB + 10_000 + idx * 100,
      startPosition: '0',
      dir: 'Open Long',
      closedPnl: '0',
      fee: '1',
      feeToken: 'USDC',
      feeUsd: 1,
      quotePriceUsd: 1,
      notionalUsd: 4_000,
      market: 'PERP' as const,
      baseSymbol: 'BTC',
    })),
    // Small Spot order ($3,000 < $10,000 default -> excluded at $10k, included at $1k)
    {
      address: W_WHALE_2.address,
      coin: '@107',
      tid: 10,
      oid: 6001,
      hash: '0xspot1',
      px: '30',
      sz: '100',
      side: 'B',
      time: START_WIB + 20_000,
      startPosition: '0',
      dir: 'Buy',
      closedPnl: '0',
      fee: '0.5',
      feeToken: 'USDC',
      feeUsd: 0.5,
      quotePriceUsd: 1,
      notionalUsd: 3_000,
      market: 'SPOT' as const,
      baseSymbol: 'HYPE',
    },
    // Big MM trade ($500,000 -> excluded when excludeMarketMakers: true)
    {
      address: W_MM_1.address,
      coin: 'ETH',
      tid: 20,
      oid: 7001,
      hash: '0xmm1',
      px: '3500',
      sz: '142.857',
      side: 'A',
      time: START_WIB + 30_000,
      startPosition: '0',
      dir: 'Open Short',
      closedPnl: '0',
      fee: '0',
      feeToken: 'USDC',
      feeUsd: 0,
      quotePriceUsd: 1,
      notionalUsd: 500_000,
      market: 'PERP' as const,
      baseSymbol: 'ETH',
    },
  ];

  const ledgers: StoredLedgerRecord[] = [
    // Withdraw $50,000 -> NO destination & canMonitorCounterparty MUST be false
    {
      address: W_WHALE_1.address,
      hash: '0xwd1',
      time: START_WIB + 25_000,
      deltaType: 'withdraw',
      rawDelta: { type: 'withdraw', usdc: '50000' },
      badge: 'WITHDRAW',
      direction: 'OUT',
      token: 'USDC',
      amount: 50_000,
      usdcValue: 50_000,
      counterparty: null,
      isSelfTransfer: false,
      hasDestination: false,
    },
    // External send $80,000 -> HAS destination & canMonitorCounterparty MUST be true
    {
      address: W_WHALE_2.address,
      hash: '0xsend1',
      time: START_WIB + 40_000,
      deltaType: 'send',
      rawDelta: { type: 'send' },
      badge: 'SEND OUT',
      direction: 'OUT',
      token: 'USDC',
      amount: 80_000,
      usdcValue: 80_000,
      counterparty: '0x9999999999999999999999999999999999999999',
      isSelfTransfer: false,
      hasDestination: true,
    },
    // Self-send INTERNAL DEX $25,000 -> canMonitorCounterparty MUST be false
    {
      address: W_WHALE_1.address,
      hash: '0xself1',
      time: START_WIB + 15_000,
      deltaType: 'send',
      rawDelta: { type: 'send' },
      badge: 'INTERNAL DEX',
      direction: 'INTERNAL',
      token: 'USDC',
      amount: 25_000,
      usdcValue: 25_000,
      counterparty: null,
      isSelfTransfer: true,
      hasDestination: false,
    },
  ];

  it('groups fills by oid BEFORE $10,000 minNotional filter, merges ledger transfers, respects typeFilter & excludeMarketMakers', () => {
    expect(DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD).toBe(10_000);

    const feedAll = buildUnifiedActivityFeed({
      wallets,
      fillsToday: fills,
      ledgerToday: ledgers,
      excludeMarketMakers: true,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });

    // MM $500k trade & Spot $3k (< $10k) excluded; 4 items remain newest-first:
    // 1. SEND OUT $80k (t=40s)
    // 2. WITHDRAW $50k (t=25s)
    // 3. INTERNAL DEX $25k (t=15s)
    // 4. Grouped OID 5001 BTC $12k (t=10.3s, fillCount=3)
    expect(feedAll.excludedMarketMakerCount).toBe(1);
    expect(feedAll.totalMatchingCount).toBe(4);
    expect(feedAll.items.map((i) => i.badge)).toEqual([
      'SEND OUT',
      'WITHDRAW',
      'INTERNAL DEX',
      'OPEN LONG',
    ]);

    const sendItem = feedAll.items[0]!;
    expect(sendItem.kind).toBe('TRANSFER');
    if (sendItem.kind === 'TRANSFER') {
      expect(sendItem.canMonitorCounterparty).toBe(true);
      expect(sendItem.counterpartyArkhamUrl).toBe(
        'https://arkm.com/explorer/address/0x9999999999999999999999999999999999999999',
      );
    }

    const wdItem = feedAll.items[1]!;
    if (wdItem.kind === 'TRANSFER') {
      expect(wdItem.hasDestination).toBe(false);
      expect(wdItem.canMonitorCounterparty).toBe(false);
    }

    const internalItem = feedAll.items[2]!;
    if (internalItem.kind === 'TRANSFER') {
      expect(internalItem.isSelfTransfer).toBe(true);
      expect(internalItem.canMonitorCounterparty).toBe(false);
    }

    const groupedPerp = feedAll.items[3]!;
    expect(groupedPerp.kind).toBe('PERP');
    if (groupedPerp.kind === 'PERP') {
      expect(groupedPerp.notionalUsd).toBeCloseTo(12_000, 6);
      expect(groupedPerp.fillCount).toBe(3);
    }

    // Lower minNotionalUsd to $1,000 & filter SPOT -> returns only Spot $3k item
    const spotFeed = buildUnifiedActivityFeed({
      wallets,
      fillsToday: fills,
      ledgerToday: ledgers,
      typeFilter: 'SPOT',
      minNotionalUsd: 1_000,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(spotFeed.items).toHaveLength(1);
    expect(spotFeed.items[0]!.badge).toBe('SPOT BUY');
  });

  it('paginates 50 items per page with hasMore flag and loads cleanly from Dexie', async () => {
    const db = createTestDb('feed-pagination');
    await db.wallets.bulkPut([W_WHALE_1, W_MM_1]);

    // Insert 65 qualifying fills for W_WHALE_1 + 10 for W_MM_1
    const bulkFills: StoredFillRecord[] = Array.from({ length: 65 }, (_, i) => ({
      address: W_WHALE_1.address,
      coin: 'BTC',
      tid: 1000 + i,
      oid: 9000 + i,
      hash: `0xp${i}`,
      px: '100000',
      sz: '0.2',
      side: 'B',
      time: START_WIB + 1000 + i * 1000,
      startPosition: '0',
      dir: 'Open Long',
      closedPnl: '0',
      fee: '0',
      feeToken: 'USDC',
      feeUsd: 0,
      quotePriceUsd: 1,
      notionalUsd: 20_000,
      market: 'PERP',
      baseSymbol: 'BTC',
    }));
    await upsertFillsToday(db, bulkFills, { yieldFn: async () => {} });
    await upsertLedgerToday(db, ledgers, { yieldFn: async () => {} });

    const page1 = await loadUnifiedActivityFeedFromDb(db, {
      wallets: [W_WHALE_1, W_MM_1],
      excludeMarketMakers: true,
      page: 1,
      pageSize: 50,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
      yieldFn: async () => {},
    });

    expect(page1.items).toHaveLength(50);
    expect(page1.totalMatchingCount).toBe(67); // 65 fills + 2 W_WHALE_1 ledgers (withdraw + internal)
    expect(page1.hasMore).toBe(true);

    const page2 = await loadUnifiedActivityFeedFromDb(db, {
      wallets: [W_WHALE_1, W_MM_1],
      excludeMarketMakers: true,
      page: 2,
      pageSize: 50,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
      yieldFn: async () => {},
    });
    expect(page2.items).toHaveLength(67);
    expect(page2.hasMore).toBe(false);
  });
});

describe('Overview Liquidation Risk Position Selection', () => {
  const wallets = [W_WHALE_1, W_WHALE_2];

  const snapshots: WalletSnapshotRecord[] = [
    makeSnap({
      address: W_WHALE_1.address,
      positions: [
        // HIGH 4.2%
        makePos({
          coin: 'ETH',
          ticker: 'ETH',
          szi: 100,
          markPx: 3_000,
          snapshotMarkPx: 3_000,
          positionValueUsd: 300_000,
          liquidation: {
            liquidationPx: 2_874,
            liquidationPxDisplay: '2874',
            distancePct: 4.2,
            distanceDisplay: '4.2%',
            risk: 'HIGH',
            riskLabel: 'High',
          },
        }),
        // NONE (liquidationPx null -> MUST be excluded!)
        makePos({
          coin: 'SOL',
          ticker: 'SOL',
          szi: 500,
          markPx: 200,
          snapshotMarkPx: 200,
          positionValueUsd: 100_000,
          liquidation: {
            liquidationPx: null,
            liquidationPxDisplay: '—',
            distancePct: null,
            distanceDisplay: '—',
            risk: 'NONE',
            riskLabel: '—',
          },
        }),
      ],
    }),
    makeSnap({
      address: W_WHALE_2.address,
      positions: [
        // HIGH 1.5% (closest to liquidation -> MUST rank #1!)
        makePos({
          coin: 'xyz:XYZ100',
          ticker: 'XYZ100',
          dex: 'xyz',
          isHip3: true,
          hip3Badge: 'HIP-3 · xyz',
          direction: 'SHORT',
          szi: -1000,
          markPx: 100,
          snapshotMarkPx: 100,
          positionValueUsd: 100_000,
          liquidation: {
            liquidationPx: 101.5,
            liquidationPxDisplay: '101.5',
            distancePct: 1.5,
            distanceDisplay: '1.5%',
            risk: 'HIGH',
            riskLabel: 'High',
          },
        }),
        // MED 7.5% (only shown when includeMediumRisk: true)
        makePos({
          coin: 'BTC',
          ticker: 'BTC',
          szi: 5,
          markPx: 100_000,
          snapshotMarkPx: 100_000,
          positionValueUsd: 500_000,
          liquidation: {
            liquidationPx: 92_500,
            liquidationPxDisplay: '92500',
            distancePct: 7.5,
            distanceDisplay: '7.5%',
            risk: 'MED',
            riskLabel: 'Med',
          },
        }),
        // LOW 18% (always excluded)
        makePos({
          coin: 'HYPE',
          ticker: 'HYPE',
          szi: 1000,
          markPx: 30,
          snapshotMarkPx: 30,
          positionValueUsd: 30_000,
          liquidation: {
            liquidationPx: 24.6,
            liquidationPxDisplay: '24.6',
            distancePct: 18.0,
            distanceDisplay: '18.0%',
            risk: 'LOW',
            riskLabel: 'Low',
          },
        }),
      ],
    }),
  ];

  it('selects strictly High (< 5%) by default, optionally includes Med (5%–<10%), excludes null liqPx, and sorts closest first', () => {
    const highOnly = selectLiquidationRiskPositions({
      wallets,
      snapshots,
      includeMediumRisk: false,
    });
    expect(highOnly.map((p) => `${p.coin}:${p.risk}:${p.distancePct}`)).toEqual([
      'xyz:XYZ100:HIGH:1.5',
      'ETH:HIGH:4.2',
    ]);

    const highAndMed = selectLiquidationRiskPositions({
      wallets,
      snapshots,
      includeMediumRisk: true,
    });
    expect(highAndMed.map((p) => `${p.coin}:${p.risk}:${p.distancePct}`)).toEqual([
      'xyz:XYZ100:HIGH:1.5',
      'ETH:HIGH:4.2',
      'BTC:MED:7.5',
    ]);

    // Live allMids drop pushes BTC from $100k -> $94k (distance to $92.5k = 1.596% -> upgrades to HIGH!)
    const liveDrop = selectLiquidationRiskPositions({
      wallets,
      snapshots,
      includeMediumRisk: false,
      liveMids: { BTC: '94000' },
    });
    expect(liveDrop.map((p) => p.coin)).toEqual(['xyz:XYZ100', 'BTC', 'ETH']);
    expect(liveDrop[1]!.risk).toBe('HIGH');
    expect(liveDrop[1]!.isEstimated).toBe(true);
  });
});

describe('Overview Accuracy Guardrails: spotNonStableUsd, dayKeyWib reset, single-source Spot Flow, & Consensus Drawer', () => {
  it('strictly excludes all STABLECOIN_SYMBOLS (incl. USDC, USDS, TUSD) from spotNonStableUsd while keeping NEURAL/USDUC and full Account Value', () => {
    const snap = makeSnap({
      address: W_WHALE_1.address,
      accountValueUsd: 1_000_000, // Full unified account equity (includes stablecoins)
      spotTotalUsd: 1_000_000,
      spotStableUsd: 800_000,
      spotNonStableUsd: 200_000,
      spotBalances: [
        { tokenIndex: 0, coin: 'USDC', symbol: 'USDC', isStablecoin: true, total: 500_000, hold: 0, available: 500_000, priceUsd: 1, priceSource: 'stablecoin', unpriced: false, valueUsd: 500_000, entryNtlUsd: null, avgBuyPxUsd: null, unrealizedPnlUsd: null, unrealizedPnlPct: null },
        // Even if an older cached snapshot had isStablecoin: false for USDS/TUSD, defensive check MUST classify them as stablecoin!
        { tokenIndex: 310, coin: 'USDS', symbol: 'USDS', isStablecoin: false, total: 200_000, hold: 0, available: 200_000, priceUsd: 1, priceSource: 'stablecoin', unpriced: false, valueUsd: 200_000, entryNtlUsd: null, avgBuyPxUsd: null, unrealizedPnlUsd: null, unrealizedPnlPct: null },
        { tokenIndex: 311, coin: 'TUSD', symbol: 'TUSD', isStablecoin: false, total: 100_000, hold: 0, available: 100_000, priceUsd: 1, priceSource: 'stablecoin', unpriced: false, valueUsd: 100_000, entryNtlUsd: null, avgBuyPxUsd: null, unrealizedPnlUsd: null, unrealizedPnlPct: null },
        // Non-stablecoins MUST be summed (including NEURAL & USDUC!)
        { tokenIndex: 197, coin: 'UBTC', symbol: 'UBTC', isStablecoin: false, total: 1.5, hold: 0, available: 1.5, priceUsd: 100_000, priceSource: 'spot-usdc', unpriced: false, valueUsd: 150_000, entryNtlUsd: 140_000, avgBuyPxUsd: 93_333, unrealizedPnlUsd: 10_000, unrealizedPnlPct: 7.1 },
        { tokenIndex: 404, coin: 'NEURAL', symbol: 'NEURAL', isStablecoin: false, total: 15_000, hold: 0, available: 15_000, priceUsd: 2, priceSource: 'spot-usdc', unpriced: false, valueUsd: 30_000, entryNtlUsd: 25_000, avgBuyPxUsd: 1.66, unrealizedPnlUsd: 5_000, unrealizedPnlPct: 20 },
        { tokenIndex: 405, coin: 'USDUC', symbol: 'USDUC', isStablecoin: false, total: 200_000, hold: 0, available: 200_000, priceUsd: 0.1, priceSource: 'spot-usdc', unpriced: false, valueUsd: 20_000, entryNtlUsd: 18_000, avgBuyPxUsd: 0.09, unrealizedPnlUsd: 2_000, unrealizedPnlPct: 11.1 },
      ],
    });

    const kpis = computeOverviewKpis({
      wallets: [W_WHALE_1],
      snapshots: [snap],
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });

    expect(kpis.totalEquityUsd).toBe(1_000_000); // Full equity intact
    expect(kpis.totalSpotHoldingsUsd).toBe(1_000_000);
    expect(kpis.totalSpotStableUsd).toBe(800_000);
    expect(kpis.totalSpotNonStableUsd).toBe(200_000); // Strictly UBTC + NEURAL + USDUC
  });

  it('automatically zeroes daily metrics when snapshot dayKeyWib differs from today (Asia/Jakarta)', () => {
    const todayKey = getWibDayKey(NOW_MS);
    expect(todayKey).toBe('2026-12-25');

    const staleYesterdaySnap = makeSnap({
      address: W_WHALE_1.address,
      dayKeyWib: '2026-12-24', // Yesterday WIB!
      todaySummaryDateWib: START_WIB, // Even if ms matched by accident, dayKeyWib MUST win!
      realizedPnlTodayAllUsd: 88_888,
      realizedPnlTodayPerpUsd: 77_777,
      spotBuyTodayUsd: 500_000,
      spotSellTodayUsd: 100_000,
      netSpotFlowTodayUsd: 400_000,
      spotFlowByTokenToday: [
        { symbol: 'UBTC', buyUsd: 500_000, sellUsd: 100_000, netFlowUsd: 400_000, direction: 'Akumulasi', fillCount: 5 },
      ],
    });

    const freshTodaySnap = makeSnap({
      address: W_WHALE_2.address,
      dayKeyWib: '2026-12-25', // Today WIB
      realizedPnlTodayAllUsd: 12_000,
      realizedPnlTodayPerpUsd: 10_000,
      spotBuyTodayUsd: 30_000,
      spotSellTodayUsd: 5_000,
      netSpotFlowTodayUsd: 25_000,
      spotFlowByTokenToday: [
        { symbol: 'HYPE', buyUsd: 30_000, sellUsd: 5_000, netFlowUsd: 25_000, direction: 'Akumulasi', fillCount: 2 },
      ],
    });

    const kpis = computeOverviewKpis({
      wallets: [W_WHALE_1, W_WHALE_2],
      snapshots: [staleYesterdaySnap, freshTodaySnap],
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });

    // Yesterday's ghost numbers ($88,888 realized & $400,000 UBTC flow) MUST be 0!
    expect(kpis.realizedPnlTodayAllUsd).toBe(12_000);
    expect(kpis.realizedPnlTodayPerpUsd).toBe(10_000);
    expect(kpis.spotBuyTodayUsd).toBe(30_000);
    expect(kpis.spotSellTodayUsd).toBe(5_000);
    expect(kpis.netSpotFlowTodayUsd).toBe(25_000);

    const consensus = computeCoinConsensus({
      wallets: [W_WHALE_1, W_WHALE_2],
      snapshots: [staleYesterdaySnap, freshTodaySnap],
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(consensus.spotTokens.map((t) => t.symbol)).toEqual(['HYPE']);

    const staleSpotDrawer = selectSpotTokenDrawerBreakdown({
      symbol: 'UBTC',
      wallets: [W_WHALE_1, W_WHALE_2],
      snapshots: [staleYesterdaySnap, freshTodaySnap],
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(staleSpotDrawer.accumulators).toHaveLength(0);
    expect(staleSpotDrawer.totalNetFlowUsd).toBe(0);
  });

  it('keeps Top Net Spot Flow, Spot Consensus, and Perp/Spot Drawers 100% synced with excludeMarketMakers and sorted largest USD first', () => {
    const wallets = [W_WHALE_1, W_WHALE_2, W_MM_1];
    const snaps = [
      makeSnap({
        address: W_WHALE_1.address,
        dayKeyWib: '2026-12-25',
        positions: [
          makePos({ coin: 'BTC', szi: 5, markPx: 100_000, snapshotMarkPx: 100_000, positionValueUsd: 500_000, marginUsedUsd: 50_000, unrealizedPnlUsd: 10_000 }),
        ],
        spotFlowByTokenToday: [
          { symbol: 'UBTC', buyUsd: 120_000, sellUsd: 0, netFlowUsd: 120_000, direction: 'Akumulasi', fillCount: 2 },
        ],
      }),
      makeSnap({
        address: W_WHALE_2.address,
        dayKeyWib: '2026-12-25',
        positions: [
          makePos({ coin: 'BTC', szi: 20, markPx: 100_000, snapshotMarkPx: 100_000, positionValueUsd: 2_000_000, marginUsedUsd: 200_000, unrealizedPnlUsd: 40_000 }),
        ],
        spotFlowByTokenToday: [
          { symbol: 'UBTC', buyUsd: 0, sellUsd: 40_000, netFlowUsd: -40_000, direction: 'Distribusi', fillCount: 1 },
        ],
      }),
      makeSnap({
        address: W_MM_1.address,
        dayKeyWib: '2026-12-25',
        positions: [
          makePos({ coin: 'BTC', direction: 'SHORT', szi: -80, markPx: 100_000, snapshotMarkPx: 100_000, positionValueUsd: 8_000_000, marginUsedUsd: 800_000, unrealizedPnlUsd: -20_000 }),
        ],
        spotFlowByTokenToday: [
          { symbol: 'UBTC', buyUsd: 0, sellUsd: 500_000, netFlowUsd: -500_000, direction: 'Distribusi', fillCount: 30 },
        ],
      }),
    ];

    // With excludeMarketMakers: true
    const kpisNoMM = computeOverviewKpis({ wallets, snapshots: snaps, excludeMarketMakers: true, nowMs: NOW_MS, startOfTodayWibMs: START_WIB });
    const consensusNoMM = computeCoinConsensus({ wallets, snapshots: snaps, excludeMarketMakers: true, nowMs: NOW_MS, startOfTodayWibMs: START_WIB });
    const spotSumNoMM = consensusNoMM.spotTokens.reduce((s, t) => s + t.netFlowUsd, 0);
    expect(kpisNoMM.netSpotFlowTodayUsd).toBe(80_000);
    expect(kpisNoMM.netSpotFlowTodayUsd).toBe(spotSumNoMM); // Exact 1:1 consistency!
    expect(kpisNoMM.spotFlowExcludedMmCount).toBe(1);

    // Perp Drawer with excludeMarketMakers: true + live BTC tick $100k -> $101k
    const perpDrawerNoMM = selectPerpCoinDrawerBreakdown({
      coin: 'BTC',
      wallets,
      snapshots: snaps,
      excludeMarketMakers: true,
      liveMids: { BTC: '101000' },
    });
    expect(perpDrawerNoMM.excludedMarketMakerCount).toBe(1);
    expect(perpDrawerNoMM.shorts).toHaveLength(0); // MM short excluded!
    // Longs MUST be sorted largest Size USD first (W_WHALE_2 $2.02M before W_WHALE_1 $505k)
    expect(perpDrawerNoMM.longs.map((r) => r.walletAddress)).toEqual([
      W_WHALE_2.address,
      W_WHALE_1.address,
    ]);
    // Live uPnL & ROE check on W_WHALE_2 (20 BTC * +$1k = +$20k -> $60k / $200k margin = 30% ROE!)
    expect(perpDrawerNoMM.longs[0]!.unrealizedPnlUsd).toBeCloseTo(60_000, 4);
    expect(perpDrawerNoMM.longs[0]!.roePct).toBeCloseTo(30, 4);

    // Spot Drawer synced with excludeMarketMakers: true
    const spotDrawerNoMM = selectSpotTokenDrawerBreakdown({
      symbol: 'UBTC',
      wallets,
      snapshots: snaps,
      excludeMarketMakers: true,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(spotDrawerNoMM.accumulators.map((r) => r.walletAddress)).toEqual([W_WHALE_1.address]);
    expect(spotDrawerNoMM.distributors.map((r) => r.walletAddress)).toEqual([W_WHALE_2.address]);
    expect(spotDrawerNoMM.totalNetFlowUsd).toBe(80_000);

    // Toggle excludeMarketMakers: false -> MM appears in Shorts & Spot Distributors and matches KPIs!
    const kpisWithMM = computeOverviewKpis({ wallets, snapshots: snaps, excludeMarketMakers: false, nowMs: NOW_MS, startOfTodayWibMs: START_WIB });
    const spotDrawerWithMM = selectSpotTokenDrawerBreakdown({
      symbol: 'UBTC',
      wallets,
      snapshots: snaps,
      excludeMarketMakers: false,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(kpisWithMM.netSpotFlowTodayUsd).toBe(-420_000);
    expect(spotDrawerWithMM.totalNetFlowUsd).toBe(-420_000);
    // Distributors sorted largest USD first: W_MM_1 (-$500k) before W_WHALE_2 (-$40k)
    expect(spotDrawerWithMM.distributors.map((r) => r.walletAddress)).toEqual([
      W_MM_1.address,
      W_WHALE_2.address,
    ]);
  });

  it('syncs excludeMarketMakers across Perp Exposure, Liq Risk, Realized PnL & Net Spot Flow while keeping Total Ekuitas full and tracking non-MM fills denominator', () => {
    const wallets = [W_WHALE_1, W_MM_1];
    const snaps: WalletSnapshotRecord[] = [
      makeSnap({
        address: W_WHALE_1.address,
        accountValueUsd: 2_000_000,
        statusBadge: 'LONG',
        dayKeyWib: '2026-12-25',
        lastFillSyncedAt: START_WIB + 10_000,
        realizedPnlTodayAllUsd: 25_000,
        realizedPnlTodayPerpUsd: 20_000,
        spotFlowByTokenToday: [
          { symbol: 'HYPE', buyUsd: 50_000, sellUsd: 0, netFlowUsd: 50_000, direction: 'Akumulasi', fillCount: 2 },
        ],
        positions: [
          makePos({
            coin: 'BTC',
            szi: 5,
            markPx: 100_000,
            positionValueUsd: 500_000,
            unrealizedPnlUsd: 10_000,
            liquidation: {
              liquidationPx: 98_000,
              liquidationPxDisplay: '98000',
              distancePct: 2.0,
              distanceDisplay: '2.0%',
              risk: 'HIGH',
              riskLabel: 'High',
            },
          }),
        ],
      }),
      makeSnap({
        address: W_MM_1.address,
        accountValueUsd: 18_000_000,
        statusBadge: 'SHORT',
        dayKeyWib: '2026-12-25',
        lastFillSyncedAt: null, // Smart Tier MM skipped background fills!
        realizedPnlTodayAllUsd: 900_000,
        realizedPnlTodayPerpUsd: 900_000,
        spotFlowByTokenToday: [
          { symbol: 'HYPE', buyUsd: 0, sellUsd: 400_000, netFlowUsd: -400_000, direction: 'Distribusi', fillCount: 40 },
        ],
        positions: [
          makePos({
            coin: 'ETH',
            direction: 'SHORT',
            szi: -1000,
            markPx: 3_000,
            positionValueUsd: 3_000_000,
            unrealizedPnlUsd: -80_000,
            liquidation: {
              liquidationPx: 3_090,
              liquidationPxDisplay: '3090',
              distancePct: 3.0,
              distanceDisplay: '3.0%',
              risk: 'HIGH',
              riskLabel: 'High',
            },
          }),
        ],
      }),
    ];

    const kpisExcluded = computeOverviewKpis({
      wallets,
      snapshots: snaps,
      excludeMarketMakers: true,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    const liqTableExcluded = selectLiquidationRiskPositions({
      wallets,
      snapshots: snaps,
      excludeMarketMakers: true,
    });

    // Total Ekuitas stays FULL (2M + 18M = 20M)
    expect(kpisExcluded.totalEquityUsd).toBe(20_000_000);
    expect(kpisExcluded.mmWalletCount).toBe(1);
    expect(kpisExcluded.nonMmWalletCount).toBe(1);
    expect(kpisExcluded.nonMmFillsSyncedCount).toBe(1); // 1/1 non-MM complete!
    expect(kpisExcluded.excludedMmCount).toBe(1);

    // Directional & activity KPIs strictly exclude MM and match Liq Risk Table 1:1
    expect(kpisExcluded.perpLongUsd).toBe(500_000);
    expect(kpisExcluded.perpShortUsd).toBe(0);
    expect(kpisExcluded.totalPerpUPnlUsd).toBe(10_000);
    expect(kpisExcluded.highLiqRiskPositionCount).toBe(1);
    expect(kpisExcluded.highLiqRiskPositionCount).toBe(liqTableExcluded.length);
    expect(kpisExcluded.realizedPnlTodayAllUsd).toBe(25_000);
    expect(kpisExcluded.realizedPnlTodayPerpUsd).toBe(20_000);
    expect(kpisExcluded.netSpotFlowTodayUsd).toBe(50_000);

    // When toggle OFF -> MM included in Perp Exposure, Liq Risk, Realized PnL, and Net Spot Flow
    const kpisIncluded = computeOverviewKpis({
      wallets,
      snapshots: snaps,
      excludeMarketMakers: false,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });
    expect(kpisIncluded.totalEquityUsd).toBe(20_000_000);
    expect(kpisIncluded.perpShortUsd).toBe(3_000_000);
    expect(kpisIncluded.highLiqRiskPositionCount).toBe(2);
    expect(kpisIncluded.realizedPnlTodayAllUsd).toBe(925_000);
    expect(kpisIncluded.netSpotFlowTodayUsd).toBe(-350_000);
  });

  it('filters allowedAddressSet BEFORE .limit() in loadUnifiedActivityFeedFromDb so 200 newest MM fills never crowd out older non-MM whale fills', async () => {
    const db = createTestDb('feed-mm-filter-before-limit');
    const wallets = [W_WHALE_1, W_MM_1];

    // 2 older split fills (same oid!) from non-MM whale totaling $12,000 ($6k + $6k >= $10k)
    const whaleFills: StoredFillRecord[] = [
      {
        address: W_WHALE_1.address,
        coin: 'BTC',
        tid: 1,
        oid: 999,
        hash: '0xw1',
        px: '100000',
        sz: '0.06',
        side: 'B',
        time: START_WIB + 1_000,
        startPosition: '0',
        dir: 'Open Long',
        closedPnl: '0',
        fee: '1',
        feeUsd: 1,
        quotePriceUsd: 1,
        notionalUsd: 6_000,
        market: 'PERP',
        baseSymbol: 'BTC',
      },
      {
        address: W_WHALE_1.address,
        coin: 'BTC',
        tid: 2,
        oid: 999,
        hash: '0xw2',
        px: '100000',
        sz: '0.06',
        side: 'B',
        time: START_WIB + 1_050,
        startPosition: '0.06',
        dir: 'Open Long',
        closedPnl: '0',
        fee: '1',
        feeUsd: 1,
        quotePriceUsd: 1,
        notionalUsd: 6_000,
        market: 'PERP',
        baseSymbol: 'BTC',
      },
    ];

    // 200 NEWER fills from MM wallet sitting strictly on top of time index!
    const mmFills: StoredFillRecord[] = Array.from({ length: 200 }, (_, idx) => ({
      address: W_MM_1.address,
      coin: 'ETH',
      tid: 1000 + idx,
      oid: 5000 + idx,
      hash: `0xmm${idx}`,
      px: '3000',
      sz: '10',
      side: 'A',
      time: START_WIB + 50_000 + idx * 10,
      startPosition: '0',
      dir: 'Open Short',
      closedPnl: '0',
      fee: '1',
      feeUsd: 1,
      quotePriceUsd: 1,
      notionalUsd: 30_000,
      market: 'PERP',
      baseSymbol: 'ETH',
    }));

    await upsertFillsToday(db, [...whaleFills, ...mmFills], { yieldFn: async () => {} });

    // Even with tight maxFillsMatched = 20 (< 200 MM fills!), filtering BEFORE .limit()
    // skips all 200 MM rows and returns the older $12,000 grouped oid whale trade intact!
    const res = await loadUnifiedActivityFeedFromDb(db, {
      wallets,
      excludeMarketMakers: true,
      minNotionalUsd: 10_000,
      maxFillsMatched: 20,
      maxFillsScan: 1_000,
      nowMs: NOW_MS,
      startOfTodayWibMs: START_WIB,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0]!.walletAddress).toBe(W_WHALE_1.address);
    expect(res.items[0]!.notionalUsd).toBe(12_000);
    expect(res.excludedMarketMakerCount).toBe(1);
  });
});
