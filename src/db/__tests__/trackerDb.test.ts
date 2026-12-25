import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BORROW_LEND_CACHE_TTL_MS,
  ensureWibDayRollover,
  HIP3_DISCOVERY_TTL_MS,
  isBorrowLendCacheFresh,
  isHip3ScanFresh,
  prunePreviousWibDayEvents,
  pruneStaleDailyData,
  TrackerDatabase,
  upsertFillsToday,
  upsertLedgerToday,
  type StoredFillRecord,
  type StoredLedgerRecord,
  type WalletSnapshotRecord,
} from '../trackerDb';
import { getStartOfTodayWibMs } from '../../utils/timeWib';

const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-test-${suffix}-${Date.now()}-${Math.random()}`);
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

function makeFillRecord(overrides: Partial<StoredFillRecord> = {}): StoredFillRecord {
  return {
    address: '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
    coin: 'BTC',
    tid: 1001,
    oid: 5001,
    hash: '0xhash1',
    px: '95000',
    sz: '0.5',
    side: 'B',
    time: Date.parse('2026-12-25T05:00:00Z'), // 12:00 WIB
    startPosition: '0',
    dir: 'Open Long',
    closedPnl: '0',
    fee: '10',
    feeToken: 'USDC',
    feeUsd: 10,
    quotePriceUsd: 1,
    notionalUsd: 47500,
    market: 'PERP',
    baseSymbol: 'BTC',
    responseSeq: 0,
    ...overrides,
  };
}

function makeLedgerRecord(overrides: Partial<StoredLedgerRecord> = {}): StoredLedgerRecord {
  return {
    address: '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
    hash: '0xledger1',
    time: Date.parse('2026-12-25T05:00:00Z'),
    deltaType: 'send',
    rawDelta: { type: 'send', usdcValue: '1000' },
    badge: 'SEND OUT',
    direction: 'OUT',
    token: 'USDC',
    amount: 1000,
    usdcValue: 1000,
    counterparty: '0x87f9a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e2cf',
    isSelfTransfer: false,
    hasDestination: true,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<WalletSnapshotRecord> = {}): WalletSnapshotRecord {
  return {
    address: '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
    updatedAt: 1_766_660_000_000,
    mode: 'unifiedAccount',
    modeFetchedAt: 1_766_660_000_000,
    activeHip3Dexs: [{ dex: 'xyz', lastSeenAt: 1_766_660_000_000 }],
    lastFullHip3ScanAt: 1_766_660_000_000,
    borrowLendState: null,
    borrowLendFetchedAt: 1_766_660_000_000,
    equityCompleteness: 'complete',
    balanceStatus: 'lengkap',
    accountValueUsd: 1_000_000,
    perpLongUsd: 500_000,
    perpShortUsd: 0,
    perpUPnlUsd: 25_000,
    spotTotalUsd: 1_000_000,
    spotStableUsd: 800_000,
    spotNonStableUsd: 200_000,
    netBorrowLendUsd: 0,
    positions: [],
    spotBalances: [],
    statusBadge: 'PERP+SPOT',
    lastActiveTime: 1_766_660_000_000,
    lastFillSyncedAt: Date.parse('2026-12-24T16:50:00Z'),
    ...overrides,
  };
}

describe('TrackerDatabase schema guardrails & bulkPut idempotency', () => {
  it('enforces compound primary keys with NO ++id autoincrement on fillsToday & ledgerToday', async () => {
    const db = createTestDb('schema');
    await db.open();

    // fillsToday PK MUST be [address+coin+tid] without ++id
    expect(db.fillsToday.schema.primKey.auto).toBe(false);
    expect(db.fillsToday.schema.primKey.keyPath).toEqual(['address', 'coin', 'tid']);

    // ledgerToday PK MUST be [address+hash+time+deltaType] without ++id
    expect(db.ledgerToday.schema.primKey.auto).toBe(false);
    expect(db.ledgerToday.schema.primKey.keyPath).toEqual([
      'address',
      'hash',
      'time',
      'deltaType',
    ]);

    // positionOpenTimes PK MUST be [address+coin] and alias positionOpenCache points to same table
    expect(db.positionOpenTimes.schema.primKey.auto).toBe(false);
    expect(db.positionOpenTimes.schema.primKey.keyPath).toEqual(['address', 'coin']);
    expect(db.positionOpenCache).toBe(db.positionOpenTimes);
  });

  it('deduplicates fillsToday idempotently via bulkPut on [address+coin+tid]', async () => {
    const db = createTestDb('fills-dedupe');

    const fill1 = makeFillRecord({ coin: 'BTC', tid: 777, px: '95000' });
    const fill1UpperDup = makeFillRecord({
      address: fill1.address.toUpperCase(),
      coin: 'BTC',
      tid: 777,
      px: '95000',
    });
    const fillSameTidOtherCoin = makeFillRecord({ coin: 'ETH', tid: 777, px: '3000' });
    const fillOtherWallet = makeFillRecord({
      address: '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00',
      coin: 'BTC',
      tid: 777,
    });

    await upsertFillsToday(db, [fill1, fillSameTidOtherCoin]);
    // Simulate overlapping inclusive pagination + WS duplicate write
    await upsertFillsToday(db, [fill1UpperDup, fillOtherWallet]);

    const all = await db.fillsToday.toArray();
    expect(all).toHaveLength(3);
  });

  it('deduplicates ledgerToday idempotently via bulkPut on [address+hash+time+deltaType]', async () => {
    const db = createTestDb('ledger-dedupe');

    const e1 = makeLedgerRecord({ hash: '0xh1', time: 1000, deltaType: 'send' });
    const e1Dup = makeLedgerRecord({
      address: e1.address.toUpperCase(),
      hash: '0xh1',
      time: 1000,
      deltaType: 'send',
    });
    const eSameHashDiffType = makeLedgerRecord({
      hash: '0xh1',
      time: 1000,
      deltaType: 'spotTransfer',
    });

    await upsertLedgerToday(db, [e1]);
    await upsertLedgerToday(db, [e1Dup, eSameHashDiffType]);

    const all = await db.ledgerToday.toArray();
    expect(all).toHaveLength(2);
  });

  it('tracks Borrow/Lend (1h) and HIP-3 scan (24h) TTL freshness accurately', () => {
    const t0 = 1_766_660_000_000;
    const snap = makeSnapshot({
      borrowLendFetchedAt: t0,
      lastFullHip3ScanAt: t0,
    });

    expect(isBorrowLendCacheFresh(snap, t0 + BORROW_LEND_CACHE_TTL_MS - 1)).toBe(true);
    expect(isBorrowLendCacheFresh(snap, t0 + BORROW_LEND_CACHE_TTL_MS)).toBe(false);
    expect(isBorrowLendCacheFresh({ borrowLendFetchedAt: null }, t0)).toBe(false);

    expect(isHip3ScanFresh(snap, t0 + HIP3_DISCOVERY_TTL_MS - 1)).toBe(true);
    expect(isHip3ScanFresh(snap, t0 + HIP3_DISCOVERY_TTL_MS)).toBe(false);
    expect(isHip3ScanFresh({ lastFullHip3ScanAt: null }, t0)).toBe(false);
  });

  it('prunes previous WIB day fills/ledger on 00:00:00 WIB rollover and keeps current day intact', async () => {
    const db = createTestDb('wib-rollover');

    const day1Now = Date.parse('2026-12-25T05:00:00Z'); // 2026-12-25 12:00:00 WIB
    const day1Start = getStartOfTodayWibMs(day1Now); // 2026-12-24T17:00:00Z = 2026-12-25 00:00:00 WIB

    await upsertFillsToday(db, [
      makeFillRecord({ tid: 1, time: day1Start - 1 }), // 23:59:59.999 WIB yesterday -> MUST BE PRUNED
      makeFillRecord({ tid: 2, time: day1Start }), // 00:00:00.000 WIB today -> MUST STAY
      makeFillRecord({ tid: 3, time: day1Start + 3_600_000 }), // 01:00:00 WIB today -> MUST STAY
    ]);

    await upsertLedgerToday(db, [
      makeLedgerRecord({ hash: '0xold', time: day1Start - 1000 }), // yesterday -> PRUNED
      makeLedgerRecord({ hash: '0xnew', time: day1Start + 5000 }), // today -> STAY
    ]);

    await db.walletSnapshots.put(
      makeSnapshot({ lastFillSyncedAt: day1Start - 60_000 }),
    );

    const firstRollover = await ensureWibDayRollover(db, day1Now);
    expect(firstRollover.dayChanged).toBe(true);
    expect(firstRollover.prunedFills).toBe(1);
    expect(firstRollover.prunedLedger).toBe(1);

    const remainingFills = await db.fillsToday.toArray();
    expect(remainingFills.map((f) => f.tid)).toEqual([2, 3]);
    const remainingLedger = await db.ledgerToday.toArray();
    expect(remainingLedger.map((l) => l.hash)).toEqual(['0xnew']);

    // Stale lastFillSyncedAt from yesterday should have been reset to null
    const snapAfter = await db.walletSnapshots.get(
      '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
    );
    expect(snapAfter?.lastFillSyncedAt).toBeNull();

    // Same WIB day -> rollover is a fast no-op
    const sameDayCheck = await ensureWibDayRollover(db, day1Now + 60_000);
    expect(sameDayCheck.dayChanged).toBe(false);
    expect(sameDayCheck.prunedFills).toBe(0);

    // Next WIB day (2026-12-26 00:00:01 WIB) -> prunes previous day automatically
    const day2Now = day1Start + 24 * 60 * 60 * 1000 + 1000;
    const day2Rollover = await prunePreviousWibDayEvents(db, day2Now);
    expect(day2Rollover.dayChanged).toBe(true);
    expect(day2Rollover.prunedFills).toBe(2);
    expect(day2Rollover.prunedLedger).toBe(1);
    expect(await db.fillsToday.count()).toBe(0);
    expect(await db.ledgerToday.count()).toBe(0);
  });

  it('persists and retrieves positionOpenTimes by [address+coin]', async () => {
    const db = createTestDb('open-times');
    await db.positionOpenTimes.put({
      address: '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
      coin: 'xyz:XYZ100',
      openedAt: 1_766_600_000_000,
      direction: -1,
      lastValidatedFillTime: 1_766_650_000_000,
      status: 'known',
    });

    const loaded = await db.positionOpenTimes.get([
      '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
      'xyz:XYZ100',
    ]);
    expect(loaded?.openedAt).toBe(1_766_600_000_000);
    expect(loaded?.direction).toBe(-1);
  });

  it('pruneStaleDailyData(todayKeyWib) removes pre-00:00 WIB fills & ledger rows, preserves today rows, and resets stale snapshot dayKeyWib metrics', async () => {
    const db = createTestDb('prune-stale-daily');
    // 2026-12-25 00:00:00 WIB === 2026-12-24T17:00:00.000Z
    const startOfTodayWibMs = Date.parse('2026-12-24T17:00:00.000Z');

    await upsertFillsToday(db, [
      makeFillRecord({ tid: 10, time: startOfTodayWibMs - 5000 }), // yesterday WIB -> delete
      makeFillRecord({ tid: 11, time: startOfTodayWibMs }), // exact 00:00:00 WIB -> keep
      makeFillRecord({ tid: 12, time: startOfTodayWibMs + 60_000 }), // today -> keep
    ]);

    await upsertLedgerToday(db, [
      makeLedgerRecord({ hash: '0xyesterday', time: startOfTodayWibMs - 1 }), // yesterday -> delete
      makeLedgerRecord({ hash: '0xtoday', time: startOfTodayWibMs + 1000 }), // today -> keep
    ]);

    await db.walletSnapshots.put(
      makeSnapshot({
        dayKeyWib: '2026-12-24',
        todaySummaryDateWib: startOfTodayWibMs - 86_400_000,
        realizedPnlTodayAllUsd: 99_000,
        netSpotFlowTodayUsd: 250_000,
        spotBuyTodayUsd: 250_000,
        spotSellTodayUsd: 0,
        lastFillSyncedAt: startOfTodayWibMs - 10_000,
        lastLedgerSyncedAt: startOfTodayWibMs - 10_000,
      }),
    );

    const res = await pruneStaleDailyData('2026-12-25', db, startOfTodayWibMs + 120_000);
    expect(res.todayKeyWib).toBe('2026-12-25');
    expect(res.prunedFills).toBe(1);
    expect(res.prunedLedger).toBe(1);
    expect(res.resetSnapshots).toBe(1);

    const remainingFills = await db.fillsToday.toArray();
    expect(remainingFills.map((f) => f.tid)).toEqual([11, 12]);
    const remainingLedger = await db.ledgerToday.toArray();
    expect(remainingLedger.map((l) => l.hash)).toEqual(['0xtoday']);

    const snap = await db.walletSnapshots.get('0x0ddf9bae2af4b874b96d287a5ad42eb47138a902');
    expect(snap?.dayKeyWib).toBe('2026-12-25');
    expect(snap?.realizedPnlTodayAllUsd).toBe(0);
    expect(snap?.netSpotFlowTodayUsd).toBe(0);
    expect(snap?.spotBuyTodayUsd).toBe(0);
    expect(snap?.lastFillSyncedAt).toBeNull();
    expect(snap?.lastLedgerSyncedAt).toBeNull();
  });
});
