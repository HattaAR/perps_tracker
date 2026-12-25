import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HIP3_DISCOVERY_TTL_MS,
  TrackerDatabase,
  upsertFillsToday,
  type StoredFillRecord,
  type WalletSnapshotRecord,
} from '../../db/trackerDb';
import { computeWatchlistAggregationFromDb } from '../../domain';
import type {
  ClearinghouseState,
  RawFill,
  RawLedgerUpdate,
  SpotMeta,
} from '../../schemas/hyperliquidApi';
import type { DataService } from '../dataService';
import { RateLimitQueue } from '../rateLimitQueue';
import {
  BACKGROUND_COLD_START_FILLS_MAX_PAGES,
  BackgroundSyncEngine,
  calculateQuantityDiffUsd,
  FILLS_WALLET_COOLDOWN_MS,
  HIP3_INACTIVE_PRUNE_MS,
  IDLE_WALLET_SWEEP_INTERVAL_MS,
  pruneInactiveHip3Dexs,
  revalidateWalletPositionOpenTimes,
  shouldRunFullHip3Scan,
  shouldSkipBackgroundFillsForWallet,
  shouldSweepWalletPosition,
} from '../sweepScheduler';

const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-sync-${suffix}-${Date.now()}-${Math.random()}`);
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

const SPOT_META: SpotMeta = {
  tokens: [
    { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0, isCanonical: true },
    { name: 'UBTC', szDecimals: 5, weiDecimals: 8, index: 197, isCanonical: true },
    { name: 'HYPE', szDecimals: 2, weiDecimals: 8, index: 150, isCanonical: true },
  ],
  universe: [
    { tokens: [150, 0], name: '@107', index: 107, isCanonical: true },
    { tokens: [197, 0], name: '@142', index: 142, isCanonical: true },
  ],
};

function makeChWithPos(coin: string, szi: string, markPx: number): ClearinghouseState {
  const absVal = Math.abs(Number(szi)) * markPx;
  return {
    marginSummary: {
      accountValue: '1000000',
      totalNtlPos: String(absVal),
      totalRawUsd: '1000000',
      totalMarginUsed: '50000',
    },
    assetPositions:
      Number(szi) === 0
        ? []
        : [
            {
              type: 'oneWay',
              position: {
                coin,
                szi,
                leverage: { type: 'cross', value: 10 },
                entryPx: String(markPx),
                positionValue: String(absVal),
                unrealizedPnl: '0',
                liquidationPx: null,
                marginUsed: '50000',
              },
            },
          ],
  };
}

describe('Quantity-based $500 Dust Threshold (Anti-Price-Fluctuation False Trigger)', () => {
  it('returns $0 diff when prices surge +200% without any change in szi or spot total', () => {
    const diff = calculateQuantityDiffUsd({
      previousPositions: [{ coin: 'BTC', szi: 10, markPx: 50_000 }],
      currentPositions: [{ coin: 'BTC', szi: 10, markPx: 150_000 }], // +$1,000,000 value swing, 0 qty change!
      previousSpotBalances: [{ tokenIndex: 197, total: 5, priceUsd: 50_000 }],
      currentSpotBalances: [{ tokenIndex: 197, total: 5, priceUsd: 150_000 }], // +$500,000 swing, 0 qty change!
    });

    expect(diff.qtyDiffPerpUsd).toBe(0);
    expect(diff.qtyDiffSpotUsd).toBe(0);
    expect(diff.totalQtyDiffUsd).toBe(0);
    expect(diff.exceedsDustThreshold).toBe(false);
  });

  it('ignores sub-$500 dust quantity changes and triggers >= $500 Perp or Spot quantity changes', () => {
    const dust = calculateQuantityDiffUsd({
      previousPositions: [{ coin: 'BTC', szi: 1, markPx: 100_000 }],
      currentPositions: [{ coin: 'BTC', szi: 1.004, markPx: 100_000 }], // 0.004 * 100k = $400 < $500
      previousSpotBalances: [],
      currentSpotBalances: [],
    });
    expect(dust.totalQtyDiffUsd).toBeCloseTo(400, 6);
    expect(dust.exceedsDustThreshold).toBe(false);

    const perpTriggered = calculateQuantityDiffUsd({
      previousPositions: [{ coin: 'BTC', szi: 1, markPx: 100_000 }],
      currentPositions: [{ coin: 'BTC', szi: 1.006, markPx: 100_000 }], // $600 >= $500
      previousSpotBalances: [],
      currentSpotBalances: [],
    });
    expect(perpTriggered.totalQtyDiffUsd).toBeCloseTo(600, 6);
    expect(perpTriggered.exceedsDustThreshold).toBe(true);

    const spotTriggered = calculateQuantityDiffUsd({
      previousPositions: [],
      currentPositions: [],
      previousSpotBalances: [{ tokenIndex: 150, total: 100, priceUsd: 30 }],
      currentSpotBalances: [{ tokenIndex: 150, total: 120, priceUsd: 30 }], // 20 * $30 = $600 >= $500
    });
    expect(spotTriggered.qtyDiffSpotUsd).toBeCloseTo(600, 6);
    expect(spotTriggered.exceedsDustThreshold).toBe(true);
  });
});

describe('HIP-3 Discovery triggers & 14-day inactive pruning', () => {
  it('enforces import, active_open, and 24h periodic triggers plus 14-day auto-prune', () => {
    const t0 = 1_766_660_000_000;
    expect(shouldRunFullHip3Scan(null, 'import', t0)).toBe(true);
    expect(shouldRunFullHip3Scan({ lastFullHip3ScanAt: t0 }, 'import', t0 + 1000)).toBe(false);
    expect(shouldRunFullHip3Scan({ lastFullHip3ScanAt: t0 }, 'active_open', t0 + 1000)).toBe(false);
    expect(
      shouldRunFullHip3Scan({ lastFullHip3ScanAt: t0 }, 'active_open', t0 + HIP3_DISCOVERY_TTL_MS),
    ).toBe(true);
    expect(
      shouldRunFullHip3Scan({ lastFullHip3ScanAt: t0 }, 'periodic', t0 + HIP3_DISCOVERY_TTL_MS),
    ).toBe(true);

    const pruned = pruneInactiveHip3Dexs(
      [
        { dex: 'xyz', lastSeenAt: t0 - HIP3_INACTIVE_PRUNE_MS - 1000 }, // active pos keeps it
        { dex: 'flx', lastSeenAt: t0 - HIP3_INACTIVE_PRUNE_MS - 1000 }, // stale -> pruned
        { dex: 'km', lastSeenAt: t0 - 1000 }, // recent -> kept
      ],
      new Set(['xyz']),
      t0,
    );
    expect(pruned.map((d) => d.dex)).toEqual(['xyz', 'km']);
  });
});

describe('BackgroundSyncEngine & offline position open cache revalidation', () => {
  it('queues Priority Fills ONLY when quantity diff >= $500 (never on pure price surge)', async () => {
    const db = createTestDb('priority-diff');
    const walletA = '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902'; // pure price surge
    const walletB = '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00'; // real quantity change
    const nowMs = Date.parse('2026-12-25T05:00:00Z');

    await db.wallets.bulkPut([
      { address: walletA, label: 'A', note: '', tags: [], pinned: false, addedAt: 1, sortOrder: 0 },
      { address: walletB, label: 'B', note: '', tags: [], pinned: false, addedAt: 2, sortOrder: 1 },
    ]);

    const prevSnapBase = (addr: string): WalletSnapshotRecord => ({
      address: addr,
      updatedAt: nowMs - 60_000,
      mode: 'default',
      modeFetchedAt: nowMs - 60_000,
      activeHip3Dexs: [],
      lastFullHip3ScanAt: nowMs - 60_000,
      borrowLendState: null,
      borrowLendFetchedAt: null,
      equityCompleteness: 'complete',
      balanceStatus: 'lengkap',
      accountValueUsd: 1_000_000,
      perpLongUsd: 100_000,
      perpShortUsd: 0,
      perpUPnlUsd: 0,
      spotTotalUsd: 0,
      spotStableUsd: 0,
      spotNonStableUsd: 0,
      netBorrowLendUsd: 0,
      positions: [
        {
          coin: 'BTC',
          ticker: 'BTC',
          dex: '',
          isHip3: false,
          hip3Badge: null,
          direction: 'LONG',
          szi: 1,
          absSize: 1,
          entryPx: 90_000,
          snapshotMarkPx: 100_000,
          markPx: 100_000,
          positionValueUsd: 100_000,
          unrealizedPnlUsd: 10_000,
          roePct: 20,
          marginUsedUsd: 50_000,
          leverageType: 'cross',
          leverageValue: 10,
          isEstimated: false,
          liquidation: {
            liquidationPx: null,
            liquidationPxDisplay: '—',
            distancePct: null,
            distanceDisplay: '—',
            risk: 'NONE',
            riskLabel: '—',
          },
        },
      ],
      spotBalances: [],
      statusBadge: 'LONG',
      lastActiveTime: null,
      lastFillSyncedAt: nowMs - 60_000,
    });

    await db.walletSnapshots.bulkPut([prevSnapBase(walletA), prevSnapBase(walletB)]);

    const mockDataService = {
      getSpotMetaAndAssetCtxs: vi.fn(async () => [SPOT_META, []]),
      getPerpDexs: vi.fn(async () => [null]),
      getAllMids: vi.fn(async () => ({ '@107': '30', '@142': '120000' })),
      getUserAbstraction: vi.fn(async () => 'default' as const),
      getClearinghouseState: vi.fn(async (addr: string) => {
        if (addr === walletA) {
          // Pure price move 100k -> 130k, szi STILL 1!
          return makeChWithPos('BTC', '1', 130_000);
        }
        // Wallet B increased size 1 -> 1.05 (+$5,000 >= $500)
        return makeChWithPos('BTC', '1.05', 100_000);
      }),
      getSpotClearinghouseState: vi.fn(async () => ({ balances: [] })),
      getUserFillsByTime: vi.fn(async () => [] as RawFill[]),
    } as unknown as DataService;

    const queue = new RateLimitQueue({ now: () => nowMs });
    const engine = new BackgroundSyncEngine({
      dataService: mockDataService,
      queue,
      db,
      now: () => nowMs,
    });

    const meta = await engine.ensureMarketMetadata('background');

    const resA = await engine.sweepWalletPositions({
      address: walletA,
      lane: 'background',
      trigger: 'periodic',
      allMids: meta.allMids,
      spotLookup: meta.spotLookup,
      hip3DexNames: meta.hip3DexNames,
    });
    expect(resA.diff.totalQtyDiffUsd).toBe(0);
    expect(resA.queuedForPriorityFills).toBe(false);

    const resB = await engine.sweepWalletPositions({
      address: walletB,
      lane: 'background',
      trigger: 'periodic',
      allMids: meta.allMids,
      spotLookup: meta.spotLookup,
      hip3DexNames: meta.hip3DexNames,
    });
    expect(resB.diff.totalQtyDiffUsd).toBeCloseTo(5000, 4);
    expect(resB.queuedForPriorityFills).toBe(true);
    expect(engine.getPriorityFillsQueue()).toEqual([walletB]);
  });

  it('revalidates cached Dexie positionOpenTimes after offline close & reopen', async () => {
    const db = createTestDb('reval-open');
    const wallet = '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902';

    await db.positionOpenTimes.put({
      address: wallet,
      coin: 'BTC',
      openedAt: 1000,
      direction: 1,
      lastValidatedFillTime: 2000,
      status: 'known',
    });

    const recentFills: RawFill[] = [
      {
        coin: 'BTC',
        px: '95000',
        sz: '5',
        side: 'A',
        time: 3000,
        startPosition: '5',
        dir: 'Close Long',
        closedPnl: '100',
        hash: '0x1',
        oid: 1,
        crossed: true,
        fee: '1',
        feeToken: 'USDC',
        tid: 11,
      },
      {
        coin: 'BTC',
        px: '94000',
        sz: '3',
        side: 'B',
        time: 4000,
        startPosition: '0',
        dir: 'Open Long',
        closedPnl: '0',
        hash: '0x2',
        oid: 2,
        crossed: true,
        fee: '1',
        feeToken: 'USDC',
        tid: 12,
      },
    ];

    const res = await revalidateWalletPositionOpenTimes({
      db,
      address: wallet,
      currentPositions: [{ coin: 'BTC', szi: 3 }],
      recentFills,
      nowMs: 5000,
    });

    expect(res.invalidatedCoins).toEqual(['BTC']);
    const updated = await db.positionOpenTimes.get([wallet, 'BTC']);
    expect(updated?.openedAt).toBe(4000);
    expect(updated?.status).toBe('known');
  });

  it('persists pre-computed today summaries on walletSnapshots, caps non-active background fills to 1 page, runs sequentially with yields, and skips unchanged wallets', async () => {
    const db = createTestDb('perf-sweep');
    const walletMM = '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902'; // cold-start heavy market maker
    const walletQuiet = '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00'; // already synced today & < $500 diff
    const walletActive = '0x5d2822d7cf7f3aeefa3b92826645b5838b75caca'; // currently open active wallet
    const nowMs = Date.parse('2026-12-25T08:00:00Z'); // 15:00 WIB
    const startWib = Date.parse('2026-12-24T17:00:00Z'); // 00:00 WIB

    expect(FILLS_WALLET_COOLDOWN_MS).toBeGreaterThanOrEqual(2 * 60 * 1000);
    expect(BACKGROUND_COLD_START_FILLS_MAX_PAGES).toBeLessThanOrEqual(2);

    await db.wallets.bulkPut([
      { address: walletMM, label: 'MM', note: '', tags: [], pinned: false, addedAt: 1, sortOrder: 0 },
      { address: walletQuiet, label: 'Quiet', note: '', tags: [], pinned: false, addedAt: 2, sortOrder: 1 },
      { address: walletActive, label: 'Active', note: '', tags: [], pinned: false, addedAt: 3, sortOrder: 2 },
    ]);

    // Pre-populate walletQuiet as already synced today with identical position -> should NEVER fetch fills!
    await db.walletSnapshots.put({
      address: walletQuiet,
      updatedAt: nowMs - 30_000,
      mode: 'default',
      modeFetchedAt: nowMs - 30_000,
      activeHip3Dexs: [],
      lastFullHip3ScanAt: nowMs - 30_000,
      borrowLendState: null,
      borrowLendFetchedAt: null,
      equityCompleteness: 'complete',
      balanceStatus: 'lengkap',
      accountValueUsd: 1_000_000,
      perpLongUsd: 100_000,
      perpShortUsd: 0,
      perpUPnlUsd: 0,
      spotTotalUsd: 0,
      spotStableUsd: 0,
      spotNonStableUsd: 0,
      netBorrowLendUsd: 0,
      positions: [
        {
          coin: 'BTC',
          ticker: 'BTC',
          dex: '',
          isHip3: false,
          hip3Badge: null,
          direction: 'LONG',
          szi: 1,
          absSize: 1,
          entryPx: 100_000,
          snapshotMarkPx: 100_000,
          markPx: 100_000,
          positionValueUsd: 100_000,
          unrealizedPnlUsd: 0,
          roePct: 0,
          marginUsedUsd: 50_000,
          leverageType: 'cross',
          leverageValue: 10,
          isEstimated: false,
          liquidation: {
            liquidationPx: null,
            liquidationPxDisplay: '—',
            distancePct: null,
            distanceDisplay: '—',
            risk: 'NONE',
            riskLabel: '—',
          },
        },
      ],
      spotBalances: [],
      statusBadge: 'LONG',
      lastActiveTime: startWib + 5000,
      lastFillSyncedAt: startWib + 5000,
      todaySummaryDateWib: startWib,
      spotBuyTodayUsd: 5_000,
      spotSellTodayUsd: 0,
      netSpotFlowTodayUsd: 5_000,
      realizedPnlTodayAllUsd: 250,
      realizedPnlTodayPerpUsd: 250,
      spotFlowByTokenToday: [
        {
          symbol: 'HYPE',
          buyUsd: 5_000,
          sellUsd: 0,
          netFlowUsd: 5_000,
          direction: 'Akumulasi',
          fillCount: 1,
        },
      ],
    });

    // Build a 2,000-fill page (exact Hyperliquid response cap!) for walletMM
    const mmFullPage: RawFill[] = Array.from({ length: 2000 }, (_, i) => ({
      coin: i === 0 ? '@107' : 'BTC',
      px: i === 0 ? '30' : '100000',
      sz: i === 0 ? '100' : '0.01',
      side: 'B',
      time: startWib + 1000 + i,
      startPosition: '0',
      dir: i === 0 ? 'Buy' : 'Open Long',
      closedPnl: i === 1 ? '100' : '0',
      hash: `0x${i}`,
      oid: 1000 + i,
      crossed: true,
      fee: '0',
      feeToken: 'USDC',
      tid: 100_000 + i,
    }));

    let inFlightFills = 0;
    let maxConcurrentFills = 0;
    const fillCallsByAddr: Record<string, number> = {};
    const yieldSpy = vi.fn(async () => {});

    const mockDataService = {
      getSpotMetaAndAssetCtxs: vi.fn(async () => [SPOT_META, []]),
      getPerpDexs: vi.fn(async () => [null]),
      getAllMids: vi.fn(async () => ({ '@107': '30', '@142': '100000' })),
      getUserAbstraction: vi.fn(async () => 'default' as const),
      getClearinghouseState: vi.fn(async () => makeChWithPos('BTC', '1', 100_000)),
      getSpotClearinghouseState: vi.fn(async () => ({ balances: [] })),
      getUserFillsByTime: vi.fn(async (addr: string) => {
        inFlightFills++;
        maxConcurrentFills = Math.max(maxConcurrentFills, inFlightFills);
        fillCallsByAddr[addr] = (fillCallsByAddr[addr] ?? 0) + 1;
        await Promise.resolve();
        inFlightFills--;
        return addr === walletMM ? mmFullPage : [];
      }),
    } as unknown as DataService;

    const queue = new RateLimitQueue({ now: () => nowMs });
    const engine = new BackgroundSyncEngine({
      dataService: mockDataService,
      queue,
      db,
      now: () => nowMs,
      yieldFn: yieldSpy,
    });
    engine.setActiveAddress(walletActive);

    const progress = await engine.runSingleSweepCycle();

    expect(progress.running).toBe(false);
    expect(progress.positionsSynced).toBe(3);
    expect(progress.fillsSynced).toBe(3);
    expect(maxConcurrentFills).toBe(1);
    expect(yieldSpy.mock.calls.length).toBeGreaterThanOrEqual(4);

    // Cold-start MM wallet MUST be capped at 1 page (NOT 5 pages!)
    expect(fillCallsByAddr[walletMM]).toBe(1);
    // Quiet wallet (< $500 diff, already synced today) MUST NOT fetch fills
    expect(fillCallsByAddr[walletQuiet]).toBeUndefined();
    // Active wallet MUST NOT fetch fills in Lane 2 background pass
    expect(fillCallsByAddr[walletActive]).toBeUndefined();

    // Verify pre-computed daily summary persisted onto walletMM's snapshot (HYPE buy 100 * $30 = $3,000)
    const mmSnap = await db.walletSnapshots.get(walletMM);
    expect(mmSnap?.todaySummaryDateWib).toBe(startWib);
    expect(mmSnap?.spotBuyTodayUsd).toBeCloseTo(3_000, 4);
    expect(mmSnap?.netSpotFlowTodayUsd).toBeCloseTo(3_000, 4);
    expect(mmSnap?.realizedPnlTodayAllUsd).toBeCloseTo(100, 4);

    // Aggregation from snapshots ONLY combines Quiet ($5k) + MM ($3k) = $8k without touching fillsToday!
    const agg = await computeWatchlistAggregationFromDb(db, {
      nowMs,
      snapshotSummariesOnly: true,
    });
    expect(agg.spotBuyTodayUsd).toBeCloseTo(8_000, 4);
    expect(agg.netSpotFlowTodayUsd).toBeCloseTo(8_000, 4);
  });

  it('splits large upsertFillsToday writes (> 1,000 rows) into 500-row chunks with main-thread yields', async () => {
    const db = createTestDb('chunked-bulkput');
    const wallet = '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902';
    const fills: StoredFillRecord[] = Array.from({ length: 1250 }, (_, i) => ({
      address: wallet,
      coin: 'BTC',
      tid: i + 1,
      oid: 500 + i,
      hash: `0xh${i}`,
      px: '100000',
      sz: '0.01',
      side: 'B',
      time: 1_766_660_000_000 + i,
      startPosition: '0',
      dir: 'Open Long',
      closedPnl: '0',
      fee: '0',
      feeToken: 'USDC',
      feeUsd: 0,
      quotePriceUsd: 1,
      notionalUsd: 1000,
      market: 'PERP',
      baseSymbol: 'BTC',
    }));

    const yieldSpy = vi.fn(async () => {});
    const written = await upsertFillsToday(db, fills, {
      chunkSize: 500,
      yieldFn: yieldSpy,
    });

    expect(written).toBe(1250);
    // 1250 rows in chunks of 500 => 3 chunks (500, 500, 250) => 2 yields between chunks
    expect(yieldSpy).toHaveBeenCalledTimes(2);
    expect(await db.fillsToday.count()).toBe(1250);
  });

  it('aborts in-flight fetches, stops sweep loops immediately, and clears queued tasks when cancelCurrentCycle() is invoked', async () => {
    const db = createTestDb('abort-instant');
    const w1 = '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902';
    const w2 = '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00';
    const nowMs = Date.parse('2026-12-25T08:00:00Z');

    await db.wallets.bulkPut([
      { address: w1, label: 'W1', note: '', tags: [], pinned: false, addedAt: 1, sortOrder: 0 },
      { address: w2, label: 'W2', note: '', tags: [], pinned: false, addedAt: 2, sortOrder: 1 },
    ]);

    let capturedSignal: AbortSignal | undefined;
    let resolveBlocker!: () => void;
    const w1Reached = new Promise<void>((r) => {
      resolveBlocker = r;
    });
    const fetchedAddresses: string[] = [];

    const mockDataService = {
      getSpotMetaAndAssetCtxs: vi.fn(async () => [SPOT_META, []]),
      getPerpDexs: vi.fn(async () => [null]),
      getAllMids: vi.fn(async () => ({ '@107': '30' })),
      getUserAbstraction: vi.fn(async (addr: string, opts?: { signal?: AbortSignal }) => {
        fetchedAddresses.push(addr);
        capturedSignal = opts?.signal;
        resolveBlocker();
        return new Promise<'default'>((_resolve, reject) => {
          opts?.signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        });
      }),
      getClearinghouseState: vi.fn(async () => makeChWithPos('BTC', '0', 100_000)),
      getSpotClearinghouseState: vi.fn(async () => ({ balances: [] })),
      getUserFillsByTime: vi.fn(async () => [] as RawFill[]),
    } as unknown as DataService;

    const queue = new RateLimitQueue({ now: () => nowMs });
    const engine = new BackgroundSyncEngine({
      dataService: mockDataService,
      queue,
      db,
      now: () => nowMs,
      yieldFn: async () => {},
    });

    const cyclePromise = engine.runSingleSweepCycle();
    await w1Reached;

    expect(engine.getProgress().running).toBe(true);

    // Click "Hentikan Sapuan" -> MUST abort immediately!
    engine.cancelCurrentCycle();

    expect(capturedSignal?.aborted).toBe(true);
    expect(engine.getProgress().running).toBe(false);
    expect(engine.isCycleRunning()).toBe(false);

    const finalProgress = await cyclePromise;
    expect(finalProgress.running).toBe(false);
    // Wallet 2 MUST NEVER have been requested after cancellation!
    expect(fetchedAddresses).toEqual([w1]);
    expect(queue.getMetrics().queuedByLane.background).toBe(0);
    expect(queue.getMetrics().queuedByLane.ledger).toBe(0);
    expect(queue.getMetrics().queuedByLane.fills).toBe(0);
  });

  it('runs slow round-robin ledger sweep on 100 w/mnt ledger lane (5 wallets/cycle), persists via bulkPut, preserves withdraw & INTERNAL DEX rules, and tracks ledgerSynced/total', async () => {
    const db = createTestDb('ledger-round-robin');
    let nowMs = Date.parse('2026-12-25T08:00:00Z'); // 15:00 WIB
    const startWib = Date.parse('2026-12-24T17:00:00Z');

    // 7 wallets -> cycle 1 sweeps first 5 wallets (5 x 20w = 100w!), cycle 2 sweeps remaining 2 wallets!
    const wallets = Array.from({ length: 7 }, (_, i) => ({
      address: `0x${String(i + 1).padStart(40, 'a')}`,
      label: `Wallet ${i + 1}`,
      note: '',
      tags: [],
      pinned: false,
      addedAt: i + 1,
      sortOrder: i,
    }));
    await db.wallets.bulkPut(wallets);

    const ledgerCalls: string[] = [];
    const mockDataService = {
      getSpotMetaAndAssetCtxs: vi.fn(async () => [SPOT_META, []]),
      getPerpDexs: vi.fn(async () => [null]),
      getAllMids: vi.fn(async () => ({ '@107': '30' })),
      getUserAbstraction: vi.fn(async () => 'default' as const),
      getClearinghouseState: vi.fn(async () => makeChWithPos('BTC', '0', 100_000)),
      getSpotClearinghouseState: vi.fn(async () => ({ balances: [] })),
      getUserFillsByTime: vi.fn(async () => [] as RawFill[]),
      getUserNonFundingLedgerUpdates: vi.fn(async (addr: string): Promise<RawLedgerUpdate[]> => {
        ledgerCalls.push(addr);
        if (addr === wallets[0]!.address) {
          return [
            {
              time: startWib + 5000,
              hash: '0xwithdraw1',
              delta: { type: 'withdraw', usdc: '50000', nonce: 1, fee: '1' },
            },
            {
              time: startWib + 6000,
              hash: '0xselfsend1',
              delta: {
                type: 'send',
                user: addr,
                destination: addr,
                sourceDex: '',
                destinationDex: 'xyz',
                token: 'USDC',
                amount: '25000',
                usdcValue: '25000',
              },
            },
          ];
        }
        return [];
      }),
    } as unknown as DataService;

    const queue = new RateLimitQueue({ now: () => nowMs });
    const engine = new BackgroundSyncEngine({
      dataService: mockDataService,
      queue,
      db,
      ledgerBatchPerCycle: 5,
      now: () => nowMs,
      yieldFn: async () => {},
    });

    // Cycle 1: sweeps wallets within the strict 100 w/mnt ledger lane budget without stalling!
    // Wallet 1 returns 2 items (20w + 1w = 21w), W2..W4 cost 20w each (total 81w; 19w left < 20w so W5 defers cleanly!)
    const prog1 = await engine.runSingleSweepCycle();
    expect(prog1.total).toBe(7);
    expect(prog1.ledgerSynced).toBe(4);
    expect(ledgerCalls).toHaveLength(4);
    expect(queue.getMetrics().laneUsed.ledger).toBe(81);
    expect(queue.getMetrics().laneUsed.ledger).toBeLessThanOrEqual(100);

    // Verify withdraw (no destination) and self-send (INTERNAL DEX) stored cleanly via bulkPut
    const storedW1 = await db.ledgerToday
      .where('[address+time]')
      .between([wallets[0]!.address, startWib], [wallets[0]!.address, Number.MAX_SAFE_INTEGER])
      .toArray();
    expect(storedW1).toHaveLength(2);
    const wd = storedW1.find((r) => r.deltaType === 'withdraw');
    const selfSend = storedW1.find((r) => r.deltaType === 'send');
    expect(wd?.hasDestination).toBe(false);
    expect(wd?.counterparty).toBeNull();
    expect(selfSend?.badge).toBe('INTERNAL DEX');
    expect(selfSend?.isSelfTransfer).toBe(true);
    expect(selfSend?.hasDestination).toBe(false);

    // Advance 61s (sliding window resets) -> Cycle 2 sweeps the remaining 3 wallets via round-robin!
    nowMs += 61_000;
    const prog2 = await engine.runSingleSweepCycle();
    expect(prog2.ledgerSynced).toBe(7);
    expect(ledgerCalls).toHaveLength(7);
    expect(new Set(ledgerCalls).size).toBe(7);
  });

  it('enforces Smart Tier IDLE (12m slow skip unless forced), Smart Tier MM (skips background fills), and priority syncWalletsNow', async () => {
    const db = createTestDb('smart-tier');
    let nowMs = Date.parse('2026-12-25T08:00:00Z'); // 15:00 WIB
    const startWib = Date.parse('2026-12-24T17:00:00Z');

    const wIdle = '0x1111111111111111111111111111111111111111';
    const wMM = '0x2222222222222222222222222222222222222222';
    const wNew = '0x3333333333333333333333333333333333333333';

    await db.wallets.bulkPut([
      { address: wIdle, label: 'Idle Wallet', note: '', tags: [], pinned: false, addedAt: 1, sortOrder: 0 },
      { address: wMM, label: 'Wintermute', note: '', tags: ['Market Maker'], pinned: false, addedAt: 2, sortOrder: 1 },
    ]);

    expect(shouldSkipBackgroundFillsForWallet({ tags: ['Market Maker'] })).toBe(true);
    expect(shouldSkipBackgroundFillsForWallet({ tags: ['mm'] })).toBe(true);
    expect(shouldSkipBackgroundFillsForWallet({ tags: ['Swing'] })).toBe(false);

    // Pre-seed wIdle as IDLE synced 5 minutes ago (< 12m IDLE threshold)
    const idleSnap: WalletSnapshotRecord = {
      address: wIdle,
      updatedAt: nowMs - 5 * 60 * 1000,
      mode: 'default',
      modeFetchedAt: nowMs - 5 * 60 * 1000,
      activeHip3Dexs: [],
      lastFullHip3ScanAt: nowMs - 5 * 60 * 1000,
      borrowLendState: null,
      borrowLendFetchedAt: null,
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
      lastFillSyncedAt: startWib + 1000,
      lastLedgerSyncedAt: startWib + 1000,
      dayKeyWib: '2026-12-25',
      todaySummaryDateWib: startWib,
    };
    await db.walletSnapshots.put(idleSnap);

    expect(shouldSweepWalletPosition({ snapshot: idleSnap, force: false, nowMs })).toBe(false);
    expect(shouldSweepWalletPosition({ snapshot: idleSnap, force: true, nowMs })).toBe(true);
    expect(
      shouldSweepWalletPosition({
        snapshot: idleSnap,
        force: false,
        nowMs: nowMs + IDLE_WALLET_SWEEP_INTERVAL_MS,
      }),
    ).toBe(true);

    const posCalls: string[] = [];
    const fillCalls: string[] = [];
    const ledgerCalls: string[] = [];

    const mockDataService = {
      getSpotMetaAndAssetCtxs: vi.fn(async () => [SPOT_META, []]),
      getPerpDexs: vi.fn(async () => [null]),
      getAllMids: vi.fn(async () => ({ '@107': '30' })),
      getUserAbstraction: vi.fn(async () => 'default' as const),
      getClearinghouseState: vi.fn(async (addr: string) => {
        posCalls.push(addr);
        return makeChWithPos('BTC', addr === wIdle ? '0' : '1', 100_000);
      }),
      getSpotClearinghouseState: vi.fn(async () => ({ balances: [] })),
      getUserFillsByTime: vi.fn(async (addr: string) => {
        fillCalls.push(addr);
        return [] as RawFill[];
      }),
      getUserNonFundingLedgerUpdates: vi.fn(async (addr: string) => {
        ledgerCalls.push(addr);
        return [] as RawLedgerUpdate[];
      }),
    } as unknown as DataService;

    const queue = new RateLimitQueue({ now: () => nowMs });
    const engine = new BackgroundSyncEngine({
      dataService: mockDataService,
      queue,
      db,
      now: () => nowMs,
      yieldFn: async () => {},
    });

    // Automatic pass (`force: false`):
    // - wIdle MUST be skipped for positions (5m < 12m)
    // - wMM gets positions + ledger, but MUST be skipped for background fills!
    const autoProg = await engine.runSingleSweepCycle({ force: false });
    expect(autoProg.positionsSynced).toBe(2);
    expect(autoProg.fillsSynced).toBe(2);
    expect(posCalls).toEqual([wMM]);
    expect(fillCalls).toEqual([]); // MM skipped, IDLE already synced today!
    expect(ledgerCalls).toEqual([wMM]);

    // Forced `Refresh Semua` (`triggerManualSweep`): wIdle IS swept immediately, wMM STILL skips background fills
    posCalls.length = 0;
    await engine.triggerManualSweep();
    expect(posCalls).toContain(wIdle);
    expect(posCalls).toContain(wMM);
    expect(fillCalls).toEqual([]);

    // Newly added wallet (`syncWalletsNow`): immediately populates snapshot + fills + ledger!
    await db.wallets.put({
      address: wNew,
      label: 'Brand New Whale',
      note: '',
      tags: ['Swing'],
      pinned: false,
      addedAt: 3,
      sortOrder: 2,
    });
    const resNew = await engine.syncWalletsNow([wNew]);
    expect(resNew.synced).toEqual([wNew]);
    expect(posCalls).toContain(wNew);
    expect(fillCalls).toContain(wNew);
    expect(ledgerCalls).toContain(wNew);
    expect(await db.walletSnapshots.get(wNew)).toBeDefined();
  });

  it('implements Delay-After-Complete scheduling, Manual mode (no auto timers), and Auto-Pause on document.hidden', async () => {
    const db = createTestDb('delay-after-complete');
    let nowMs = Date.parse('2026-12-25T08:00:00Z');
    const w1 = '0x4444444444444444444444444444444444444444';
    await db.wallets.put({
      address: w1,
      label: 'W1',
      note: '',
      tags: [],
      pinned: false,
      addedAt: 1,
      sortOrder: 0,
    });

    let sweepCount = 0;
    let resolveDelayedFetch: (() => void) | null = null;
    const mockDataService = {
      getSpotMetaAndAssetCtxs: vi.fn(async () => [SPOT_META, []]),
      getPerpDexs: vi.fn(async () => [null]),
      getAllMids: vi.fn(async () => ({ '@107': '30' })),
      getUserAbstraction: vi.fn(async () => 'default' as const),
      getClearinghouseState: vi.fn(async () => {
        sweepCount++;
        if (sweepCount === 1) {
          await new Promise<void>((resolve) => {
            resolveDelayedFetch = resolve;
          });
        }
        return makeChWithPos('BTC', '1', 100_000);
      }),
      getSpotClearinghouseState: vi.fn(async () => ({ balances: [] })),
      getUserFillsByTime: vi.fn(async () => [] as RawFill[]),
      getUserNonFundingLedgerUpdates: vi.fn(async () => [] as RawLedgerUpdate[]),
    } as unknown as DataService;

    let nextTimerId = 1;
    const activeTimers = new Map<number, { fn: () => void; ms: number }>();
    const setTimerFn = vi.fn((fn: () => void, ms: number) => {
      const id = nextTimerId++;
      activeTimers.set(id, { fn, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    });
    const clearTimerFn = vi.fn((handle: ReturnType<typeof setTimeout>) => {
      activeTimers.delete(handle as unknown as number);
    });

    const waitUntilIdle = async () => {
      for (let i = 0; i < 40; i++) {
        if (!engine.isCycleRunning()) return;
        await new Promise((r) => setTimeout(r, 5));
      }
    };

    const queue = new RateLimitQueue({ now: () => nowMs });
    const engine = new BackgroundSyncEngine({
      dataService: mockDataService,
      queue,
      db,
      intervalMode: '2m',
      now: () => nowMs,
      yieldFn: async () => {},
      setTimerFn,
      clearTimerFn,
    });

    // 1. Start in `2m` mode -> Cycle 1 begins; NO next-cycle timer scheduled while Cycle 1 is still running!
    engine.start();
    for (let i = 0; i < 30 && resolveDelayedFetch === null; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(sweepCount).toBe(1);
    expect(engine.isCycleRunning()).toBe(true);
    expect(engine.hasScheduledNextCycle()).toBe(false);
    expect(activeTimers.size).toBe(0);

    // Finish Cycle 1 -> Delay-After-Complete schedules exact 120,000ms (2m) timer AFTER completion
    resolveDelayedFetch!();
    await waitUntilIdle();
    expect(engine.hasScheduledNextCycle()).toBe(true);
    expect(activeTimers.size).toBe(1);
    const firstTimer = Array.from(activeTimers.values())[0]!;
    expect(firstTimer.ms).toBe(120_000);

    // 2. Auto-Pause (`document.hidden = true`) -> immediately cancels scheduled next-cycle timer
    engine.setPaused(true);
    expect(engine.hasScheduledNextCycle()).toBe(false);
    expect(activeTimers.size).toBe(0);
    expect(sweepCount).toBe(1);

    // 3. Resume (`document.hidden = false`) after >= 2m elapsed -> triggers Cycle 2 immediately
    nowMs += 150_000;
    engine.setPaused(false);
    await waitUntilIdle();
    expect(sweepCount).toBe(2);
    expect(engine.hasScheduledNextCycle()).toBe(true);
    expect(activeTimers.size).toBe(1);

    // Triggering the scheduled 2m timer runs Cycle 3 and reschedules 2m AFTER Cycle 3 completes
    nowMs += 120_000;
    const [timerId, timerEntry] = Array.from(activeTimers.entries())[0]!;
    activeTimers.delete(timerId);
    timerEntry.fn();
    await waitUntilIdle();
    expect(sweepCount).toBe(3);
    expect(engine.hasScheduledNextCycle()).toBe(true);

    // 4. Switch to `manual` mode -> clears scheduled timer and NEVER auto-schedules even after manual refresh
    engine.setIntervalMode('manual');
    expect(engine.hasScheduledNextCycle()).toBe(false);
    expect(activeTimers.size).toBe(0);

    await engine.triggerManualSweep();
    expect(sweepCount).toBe(4);
    expect(engine.hasScheduledNextCycle()).toBe(false);
    expect(activeTimers.size).toBe(0);

    engine.stop();
  });
});
