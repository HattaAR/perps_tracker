import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  TrackerDatabase,
  upsertFillsToday,
  type StoredFillRecord,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from '../../db/trackerDb';
import { getStartOfTodayWibMs } from '../../utils/timeWib';
import {
  computeWatchlistAggregationFromDb,
  deriveWalletStatusBadge,
  filterAndSortWatchlist,
} from '../watchlistAggregation';

const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-agg-${suffix}-${Date.now()}-${Math.random()}`);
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

const W_ALPHA: WatchlistWalletRecord = {
  address: '0x5d2822d7cf7f3aeefa3b92826645b5838b75caca',
  label: 'Whale Alpha',
  note: 'Swing BTC + hedging HIP-3',
  tags: ['Swing', 'HIP-3'],
  pinned: true,
  addedAt: 1000,
  sortOrder: 0,
};

const W_SPOT: WatchlistWalletRecord = {
  address: '0x7e1ad5e2bbe30d6d202e7c41036ea0a07c560be9',
  label: 'Spot Accumulator',
  note: 'Akumulasi UBTC dan NEURAL',
  tags: ['Spot'],
  pinned: false,
  addedAt: 2000,
  sortOrder: 1,
};

const W_IDLE: WatchlistWalletRecord = {
  address: '0x1f250df59a777d61cb8bd043c12970f3afe4f925',
  label: 'Dormant Vault',
  note: 'Menunggu entry',
  tags: ['Idle'],
  pinned: false,
  addedAt: 3000,
  sortOrder: 2,
};

function makeSnap(overrides: Partial<WalletSnapshotRecord>): WalletSnapshotRecord {
  return {
    address: W_ALPHA.address,
    updatedAt: 1_766_660_000_000,
    mode: 'unifiedAccount',
    modeFetchedAt: 1_766_660_000_000,
    activeHip3Dexs: [],
    lastFullHip3ScanAt: 1_766_660_000_000,
    borrowLendState: null,
    borrowLendFetchedAt: 1_766_660_000_000,
    equityCompleteness: 'complete',
    balanceStatus: 'lengkap',
    accountValueUsd: 0,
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
    lastActiveTime: null,
    lastFillSyncedAt: 1_766_660_000_000,
    ...overrides,
  };
}

function makeFill(overrides: Partial<StoredFillRecord>): StoredFillRecord {
  return {
    address: W_SPOT.address,
    coin: '@142',
    tid: 1,
    oid: 100,
    hash: '0xh',
    px: '100',
    sz: '10',
    side: 'B',
    time: Date.parse('2026-12-25T05:00:00Z'),
    startPosition: '0',
    dir: 'Buy',
    closedPnl: '0',
    fee: '0',
    feeToken: 'USDC',
    feeUsd: 0,
    quotePriceUsd: 1,
    notionalUsd: 1000,
    market: 'SPOT',
    baseSymbol: 'UBTC',
    ...overrides,
  };
}

describe('Watchlist multi-wallet aggregation from Dexie', () => {
  it('separates Perp Exposure vs Spot Holdings, excludes stablecoins, and INCLUDES NEURAL/USDUC in Net Spot Flow', async () => {
    const db = createTestDb('agg-main');
    const nowMs = Date.parse('2026-12-25T08:00:00Z'); // 15:00 WIB
    const startWib = getStartOfTodayWibMs(nowMs);

    await db.wallets.bulkPut([W_ALPHA, W_SPOT, W_IDLE]);

    const snapAlpha = makeSnap({
      address: W_ALPHA.address,
      accountValueUsd: 24_000_000,
      perpLongUsd: 60_000_000,
      perpShortUsd: 40_000_000,
      perpUPnlUsd: 3_500_000,
      spotTotalUsd: 15_000_000,
      spotStableUsd: 15_000_000,
      spotNonStableUsd: 0,
      statusBadge: 'LONG',
      equityCompleteness: 'incomplete',
      balanceStatus: 'belum lengkap',
      lastActiveTime: startWib + 5000,
    });

    const snapSpot = makeSnap({
      address: W_SPOT.address,
      accountValueUsd: 2_000_000,
      perpLongUsd: 0,
      perpShortUsd: 0,
      perpUPnlUsd: 0,
      spotTotalUsd: 2_000_000,
      spotStableUsd: 500_000,
      spotNonStableUsd: 1_500_000,
      statusBadge: 'SPOT',
      lastActiveTime: startWib + 10_000,
    });

    const snapIdle = makeSnap({
      address: W_IDLE.address,
      accountValueUsd: 1_000,
      spotTotalUsd: 1_000,
      spotStableUsd: 1_000,
      statusBadge: 'IDLE',
      lastFillSyncedAt: null,
      lastActiveTime: startWib - 500_000,
    });

    await db.walletSnapshots.bulkPut([snapAlpha, snapSpot, snapIdle]);

    await upsertFillsToday(db, [
      // Yesterday WIB -> excluded
      makeFill({ tid: 1, time: startWib - 1, baseSymbol: 'UBTC', notionalUsd: 99_000 }),
      // Stablecoin Spot (USDC / USDT0) -> excluded from Net Spot Flow
      makeFill({ tid: 2, time: startWib + 1000, baseSymbol: 'USDT0', notionalUsd: 500_000 }),
      // Perp fill -> excluded from Net Spot Flow
      makeFill({
        tid: 3,
        time: startWib + 2000,
        coin: 'BTC',
        market: 'PERP',
        baseSymbol: 'BTC',
        notionalUsd: 250_000,
      }),
      // Outcome (#12) -> excluded from Net Spot Flow
      makeFill({
        tid: 4,
        time: startWib + 3000,
        coin: '#12',
        market: 'OUTCOME',
        baseSymbol: '#12',
        notionalUsd: 40_000,
      }),
      // Untracked wallet -> excluded
      makeFill({
        tid: 5,
        address: '0x9999999999999999999999999999999999999999',
        time: startWib + 4000,
        baseSymbol: 'UBTC',
        notionalUsd: 88_000,
      }),
      // Eligible non-stablecoin buys & sells:
      // NEURAL Buy +$10,000 (MUST BE INCLUDED!)
      makeFill({ tid: 6, time: startWib + 5000, coin: '@404', baseSymbol: 'NEURAL', dir: 'Buy', side: 'B', notionalUsd: 10_000 }),
      // USDUC Sell -$4,000 (MUST BE INCLUDED!)
      makeFill({ tid: 7, time: startWib + 6000, coin: '@405', baseSymbol: 'USDUC', dir: 'Sell', side: 'A', notionalUsd: 4_000 }),
      // UBTC Buy +$20,000 on W_ALPHA
      makeFill({
        tid: 8,
        address: W_ALPHA.address,
        time: startWib + 7000,
        coin: '@142',
        baseSymbol: 'UBTC',
        dir: 'Buy',
        side: 'B',
        notionalUsd: 20_000,
      }),
    ]);

    const agg = await computeWatchlistAggregationFromDb(db, { nowMs });

    // Perp Exposure
    expect(agg.perpLongUsd).toBe(60_000_000);
    expect(agg.perpShortUsd).toBe(40_000_000);
    expect(agg.totalPerpExposureUsd).toBe(100_000_000);
    expect(agg.longPct).toBeCloseTo(60, 6);
    expect(agg.shortPct).toBeCloseTo(40, 6);
    expect(agg.totalPerpUPnlUsd).toBe(3_500_000);
    expect(agg.perpUPnlIsEstimated).toBe(true);

    // Spot Holdings
    expect(agg.totalSpotHoldingsUsd).toBe(17_001_000);
    expect(agg.totalSpotStableUsd).toBe(15_501_000);
    expect(agg.totalSpotNonStableUsd).toBe(1_500_000);

    // Net Spot Flow Today: Buy (10k + 20k = 30k) - Sell (4k) = +26k Akumulasi
    expect(agg.spotBuyTodayUsd).toBeCloseTo(30_000, 6);
    expect(agg.spotSellTodayUsd).toBeCloseTo(4_000, 6);
    expect(agg.netSpotFlowTodayUsd).toBeCloseTo(26_000, 6);
    expect(agg.spotFlowDirection).toBe('Akumulasi');
    expect(agg.spotFlowByToken.map((t) => t.symbol)).toEqual(['UBTC', 'NEURAL', 'USDUC']);

    // Progress & Completeness transparency
    expect(agg.totalWallets).toBe(3);
    expect(agg.positionsLoadedCount).toBe(3);
    expect(agg.fillsLoadedCount).toBe(2);
    expect(agg.incompleteBalanceCount).toBe(1);
    expect(agg.completeness).toBe('partial');
  });

  it('derives accurate wallet status badges', () => {
    expect(
      deriveWalletStatusBadge(makeSnap({ perpLongUsd: 100, perpShortUsd: 20, spotNonStableUsd: 500 })),
    ).toBe('PERP+SPOT');
    expect(deriveWalletStatusBadge(makeSnap({ perpLongUsd: 50, perpShortUsd: 200 }))).toBe('SHORT');
    expect(deriveWalletStatusBadge(makeSnap({ spotNonStableUsd: 500 }))).toBe('SPOT');
    expect(deriveWalletStatusBadge(makeSnap({ spotStableUsd: 100_000 }))).toBe('IDLE');
  });
});

describe('filterAndSortWatchlist', () => {
  const snapshots = new Map<string, WalletSnapshotRecord>([
    [
      W_ALPHA.address,
      makeSnap({
        address: W_ALPHA.address,
        accountValueUsd: 24_000_000,
        perpLongUsd: 10_000_000,
        perpUPnlUsd: -50_000,
        statusBadge: 'LONG',
        lastActiveTime: 100,
      }),
    ],
    [
      W_SPOT.address,
      makeSnap({
        address: W_SPOT.address,
        accountValueUsd: 2_000_000,
        perpUPnlUsd: 200_000,
        spotNonStableUsd: 1_500_000,
        statusBadge: 'SPOT',
        lastActiveTime: 300,
      }),
    ],
    [
      W_IDLE.address,
      makeSnap({
        address: W_IDLE.address,
        accountValueUsd: 500,
        perpUPnlUsd: 0,
        statusBadge: 'IDLE',
        lastActiveTime: 200,
      }),
    ],
  ]);

  const allWallets = [W_ALPHA, W_SPOT, W_IDLE];

  it('searches by label, address, note, and tag', () => {
    expect(filterAndSortWatchlist(allWallets, snapshots, { query: 'neural' }).map((r) => r.wallet.label)).toEqual([
      'Spot Accumulator',
    ]);
    expect(filterAndSortWatchlist(allWallets, snapshots, { query: 'hip-3' }).map((r) => r.wallet.label)).toEqual([
      'Whale Alpha',
    ]);
    expect(filterAndSortWatchlist(allWallets, snapshots, { query: 'f925' }).map((r) => r.wallet.label)).toEqual([
      'Dormant Vault',
    ]);
  });

  it('filters by Pinned, Perp Active, Spot, and tag', () => {
    expect(filterAndSortWatchlist(allWallets, snapshots, { filter: 'PINNED' }).map((r) => r.wallet.label)).toEqual([
      'Whale Alpha',
    ]);
    expect(filterAndSortWatchlist(allWallets, snapshots, { filter: 'PERP_ACTIVE' }).map((r) => r.wallet.label)).toEqual([
      'Whale Alpha',
    ]);
    expect(filterAndSortWatchlist(allWallets, snapshots, { filter: 'SPOT' }).map((r) => r.wallet.label)).toEqual([
      'Spot Accumulator',
    ]);
    expect(filterAndSortWatchlist(allWallets, snapshots, { tag: 'Swing' }).map((r) => r.wallet.label)).toEqual([
      'Whale Alpha',
    ]);
  });

  it('sorts by Account Value, Unrealized PnL, and Last Active accurately', () => {
    expect(
      filterAndSortWatchlist(allWallets, snapshots, { sortBy: 'accountValue' }).map(
        (r) => r.wallet.label,
      ),
    ).toEqual(['Whale Alpha', 'Spot Accumulator', 'Dormant Vault']);

    expect(
      filterAndSortWatchlist(allWallets, snapshots, { sortBy: 'uPnl' }).map(
        (r) => r.wallet.label,
      ),
    ).toEqual(['Spot Accumulator', 'Dormant Vault', 'Whale Alpha']);

    expect(
      filterAndSortWatchlist(allWallets, snapshots, { sortBy: 'lastActive' }).map(
        (r) => r.wallet.label,
      ),
    ).toEqual(['Spot Accumulator', 'Dormant Vault', 'Whale Alpha']);
  });
});
