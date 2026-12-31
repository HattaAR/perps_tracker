import {
  buildMidMapFromAssetCtxs,
  buildSpotMetaLookup,
  calculateAccountEquity,
  computeWalletTodaySummaryChunked,
  deriveWalletStatusBadge,
  enrichFill,
  fetchUserFillsByTimePaginated,
  isMarketMakerWallet,
  isSnapshotForTodayWib,
  parseLedgerUpdates,
  parsePerpPositions,
  recomputeWalletTodaySummaryFromDb,
  revalidatePositionOpenCache,
  type ParsedPerpPosition,
  type PricedSpotBalance,
  type SequencedFill,
  type SpotMetaLookup,
  type WalletTodaySummary,
} from '../domain';
import {
  HIP3_DISCOVERY_TTL_MS,
  isBorrowLendCacheFresh,
  isHip3ScanFresh,
  isUserAbstractionFresh,
  normalizeWalletAddress,
  pruneStaleDailyData,
  trackerDb,
  upsertFillsToday,
  upsertLedgerToday,
  type Hip3DexSeenEntry,
  type PositionOpenTimeRecord,
  type StoredFillRecord,
  type StoredLedgerRecord,
  type TrackerDatabase,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
  type WibCleanupResult,
} from '../db/trackerDb';
import type { ClearinghouseState } from '../schemas/hyperliquidApi';
import type { DataService } from './dataService';
import { calculateRestWeight } from './hyperliquidClient';
import { RateLimitQueue, type RateLimitLane } from './rateLimitQueue';
import { getStartOfTodayWibMs, getWibDayKey } from '../utils/timeWib';
import { createAbortError, throwIfAborted, yieldToMainThread } from '../utils/yieldMainThread';

/**
 * Quantity-based dust threshold per tech-spec.md section 5.1 ($500).
 * Pure market price changes without changes to `szi` or `total` ALWAYS produce diff = $0.
 */
export const QUANTITY_DUST_THRESHOLD_USD = 500;

/**
 * Per-wallet cooldown in Lane 2 (`3 minutes`, within 3–5 min guardrail) so super-active HFT
 * wallets never get re-pulled repeatedly every sweep cycle.
 */
export const FILLS_WALLET_COOLDOWN_MS = 3 * 60 * 1000;

/**
 * Smart Tier `IDLE` slow-refresh interval (`12 minutes`, within 10–15 min guardrail).
 * Wallets whose latest snapshot is `IDLE` (0 open positions) only resync every 12m
 * unless force-refreshed (`Refresh Semua`) or opened by the user.
 */
export const IDLE_WALLET_SWEEP_INTERVAL_MS = 12 * 60 * 1000;

/**
 * Slow round-robin ledger sweep settings (Lane 1B `100 w/mnt` = 5 wallets/min × 20w):
 * Never guesses transfers from balance jumps; pulls real `userNonFundingLedgerUpdates`,
 * with a 7-minute pause (within 5–10 min guardrail) between full rounds.
 */
export const LEDGER_WALLET_COOLDOWN_MS = 7 * 60 * 1000;
export const LEDGER_ROUND_ROBIN_BATCH_SIZE = 5;

/** Safe max pages during background sweep for non-active wallets (full 5 pages only on active click). */
export const BACKGROUND_COLD_START_FILLS_MAX_PAGES = 1;
export const BACKGROUND_PRIORITY_FILLS_MAX_PAGES = 2;

/** Batch size for coalesced `walletSnapshots.bulkPut` writes during position sweeps. */
export const SNAPSHOT_BATCH_WRITE_SIZE = 5;

/** Chunk sizes for non-blocking fills enrichment and IndexedDB writes. */
export const FILL_ENRICH_CHUNK_SIZE = 350;
export const FILL_DB_WRITE_CHUNK_SIZE = 500;

/** Minimum gap between mid-cycle progress emissions (reduces postMessage / React churn). */
export const PROGRESS_EMIT_THROTTLE_MS = 180;

/** Auto-prune inactive HIP-3 DEXes with 0 open positions & 0 fills for 14 days (tech-spec 5.2). */
export const HIP3_INACTIVE_PRUNE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Watchlist-wide `portfolio` cache TTL (`10 minutes`) so heavy `portfolio` requests
 * (20w each) are NEVER spammed on every 1m/2m sweep — refreshed only when missing,
 * expired (>10m), or explicitly force-refreshed by the user.
 */
export const WATCHLIST_PORTFOLIO_CACHE_TTL_MS = 10 * 60 * 1000;

/** Polite delay between consecutive `portfolio` REST calls on top of Lane 1A (250 w/mnt). */
export const PORTFOLIO_REQUEST_PACING_MS = 350;

export type SweepIntervalMode = '1m' | '2m' | '5m' | 'manual';

export const DEFAULT_SWEEP_INTERVAL_MODE: SweepIntervalMode = '2m';

export const SWEEP_INTERVAL_DELAY_MS: Readonly<Record<SweepIntervalMode, number | null>> = {
  '1m': 60_000,
  '2m': 120_000,
  '5m': 300_000,
  manual: null,
};

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/**
 * Worker-safe chunked conversion from raw fills -> `StoredFillRecord[]` (zero `window` refs).
 */
async function convertFillsToStoredRecordsChunked(
  address: string,
  fills: readonly SequencedFill[],
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
  options: {
    chunkSize?: number;
    signal?: AbortSignal;
    yieldFn?: () => Promise<void>;
  } = {},
): Promise<StoredFillRecord[]> {
  if (fills.length === 0) return [];
  throwIfAborted(options.signal);

  const normalizedAddr = normalizeWalletAddress(address);
  const chunkSize = Math.max(50, options.chunkSize ?? FILL_ENRICH_CHUNK_SIZE);
  const yieldFn = options.yieldFn ?? (() => yieldToMainThread(16, options.signal));
  const out: StoredFillRecord[] = new Array(fills.length);

  for (let i = 0; i < fills.length; i++) {
    if (i > 0 && i % chunkSize === 0) {
      throwIfAborted(options.signal);
      await yieldFn();
    }
    const raw = fills[i]!;
    const enriched = enrichFill(raw, spotLookup, allMids);
    out[i] = {
      address: normalizedAddr,
      coin: raw.coin,
      tid: raw.tid,
      oid: raw.oid,
      hash: raw.hash,
      px: raw.px,
      sz: raw.sz,
      side: raw.side,
      time: raw.time,
      startPosition: raw.startPosition,
      dir: raw.dir,
      closedPnl: raw.closedPnl,
      fee: raw.fee,
      feeToken: raw.feeToken,
      feeUsd: enriched.feeUsd,
      quotePriceUsd: enriched.quotePriceUsd,
      notionalUsd: enriched.notionalUsd,
      market: enriched.market,
      baseSymbol: enriched.resolved.baseSymbol,
      responseSeq: raw.responseSeq,
    };
  }

  throwIfAborted(options.signal);
  return out;
}

export interface QuantityDiffInput {
  previousPositions: readonly Pick<ParsedPerpPosition, 'coin' | 'szi' | 'markPx'>[];
  currentPositions: readonly Pick<ParsedPerpPosition, 'coin' | 'szi' | 'markPx'>[];
  previousSpotBalances: readonly Pick<PricedSpotBalance, 'tokenIndex' | 'total' | 'priceUsd'>[];
  currentSpotBalances: readonly Pick<PricedSpotBalance, 'tokenIndex' | 'total' | 'priceUsd'>[];
  dustThresholdUsd?: number;
}

export interface QuantityDiffResult {
  qtyDiffPerpUsd: number;
  qtyDiffSpotUsd: number;
  totalQtyDiffUsd: number;
  exceedsDustThreshold: boolean;
}

/**
 * Computes quantity-based portfolio change between two sweeps:
 * - Perp (Main + HIP-3): `Σ(|szi_now[coin] - szi_prev[coin]| * markPx_now[coin])`
 * - Spot: `Σ(|total_now[token] - total_prev[token]| * spotPx_now[token])`
 *
 * Price movement alone (when `szi` and `total` are unchanged) ALWAYS yields `0`
 * and NEVER triggers `userFillsByTime`.
 */
export function calculateQuantityDiffUsd(input: QuantityDiffInput): QuantityDiffResult {
  const threshold = input.dustThresholdUsd ?? QUANTITY_DUST_THRESHOLD_USD;

  const prevPerp = new Map<string, { szi: number; markPx: number }>();
  for (const p of input.previousPositions) {
    prevPerp.set(p.coin, { szi: p.szi, markPx: p.markPx });
  }

  const currPerp = new Map<string, { szi: number; markPx: number }>();
  for (const p of input.currentPositions) {
    currPerp.set(p.coin, { szi: p.szi, markPx: p.markPx });
  }

  const allPerpCoins = new Set<string>([...prevPerp.keys(), ...currPerp.keys()]);
  let qtyDiffPerpUsd = 0;

  for (const coin of allPerpCoins) {
    const prev = prevPerp.get(coin);
    const curr = currPerp.get(coin);
    const prevSzi = prev?.szi ?? 0;
    const currSzi = curr?.szi ?? 0;
    const deltaQty = Math.abs(currSzi - prevSzi);
    if (deltaQty < 1e-12) continue;

    const refPrice = curr && curr.markPx > 0 ? curr.markPx : (prev?.markPx ?? 0);
    qtyDiffPerpUsd += deltaQty * refPrice;
  }

  const prevSpot = new Map<number, { total: number; priceUsd: number }>();
  for (const b of input.previousSpotBalances) {
    prevSpot.set(b.tokenIndex, { total: b.total, priceUsd: b.priceUsd });
  }

  const currSpot = new Map<number, { total: number; priceUsd: number }>();
  for (const b of input.currentSpotBalances) {
    currSpot.set(b.tokenIndex, { total: b.total, priceUsd: b.priceUsd });
  }

  const allTokens = new Set<number>([...prevSpot.keys(), ...currSpot.keys()]);
  let qtyDiffSpotUsd = 0;

  for (const tokenIndex of allTokens) {
    const prev = prevSpot.get(tokenIndex);
    const curr = currSpot.get(tokenIndex);
    const prevTotal = prev?.total ?? 0;
    const currTotal = curr?.total ?? 0;
    const deltaQty = Math.abs(currTotal - prevTotal);
    if (deltaQty < 1e-12) continue;

    const refPrice = curr && curr.priceUsd > 0 ? curr.priceUsd : (prev?.priceUsd ?? 0);
    qtyDiffSpotUsd += deltaQty * refPrice;
  }

  const totalQtyDiffUsd = qtyDiffPerpUsd + qtyDiffSpotUsd;
  return {
    qtyDiffPerpUsd,
    qtyDiffSpotUsd,
    totalQtyDiffUsd,
    exceedsDustThreshold: totalQtyDiffUsd >= threshold,
  };
}

/**
 * Smart Tier `IDLE` classification: true if the wallet's last snapshot is `IDLE` with 0 open positions.
 */
export function isIdleTierWallet(
  snapshot: Pick<WalletSnapshotRecord, 'statusBadge' | 'positions'> | null | undefined,
): boolean {
  if (!snapshot) return false;
  return snapshot.statusBadge === 'IDLE' && snapshot.positions.length === 0;
}

/**
 * Decides whether a wallet should have its positions/balances swept on this pass:
 * - Always `true` when `force === true` (`Refresh Semua` / newly added wallet) or no snapshot exists.
 * - For `IDLE` wallets, skips background position sweeps until `idleIntervalMs` (default 12m) elapses.
 */
export function shouldSweepWalletPosition(params: {
  snapshot: Pick<WalletSnapshotRecord, 'statusBadge' | 'positions' | 'updatedAt'> | null | undefined;
  force?: boolean;
  nowMs?: number;
  idleIntervalMs?: number;
}): boolean {
  const {
    snapshot,
    force = false,
    nowMs = Date.now(),
    idleIntervalMs = IDLE_WALLET_SWEEP_INTERVAL_MS,
  } = params;

  if (force || !snapshot) return true;
  if (!isIdleTierWallet(snapshot)) return true;
  return nowMs - snapshot.updatedAt >= idleIntervalMs;
}

/**
 * Smart Tier `MM`: Market Maker wallets (`MM` / `Market Maker` tag, case-insensitive)
 * are skipped during background `fills` sweeps (positions, spot, and slow ledger still run;
 * MM fills are only fetched on-demand when the user opens that wallet's detail page).
 */
export function shouldSkipBackgroundFillsForWallet(
  wallet: Pick<WatchlistWalletRecord, 'tags'> | null | undefined,
): boolean {
  return isMarketMakerWallet(wallet);
}

export type Hip3ScanTrigger = 'import' | 'active_open' | 'periodic';

/**
 * Determines whether a wallet should undergo a full `perpDexs` HIP-3 scan:
 * - Always true on `import` if never scanned before.
 * - True on `active_open` or `periodic` when `lastFullHip3ScanAt` is null or >= 24 hours old.
 */
export function shouldRunFullHip3Scan(
  snapshot: Pick<WalletSnapshotRecord, 'lastFullHip3ScanAt'> | null | undefined,
  trigger: Hip3ScanTrigger,
  nowMs = Date.now(),
  ttlMs = HIP3_DISCOVERY_TTL_MS,
): boolean {
  if (!snapshot || snapshot.lastFullHip3ScanAt === null) {
    return true;
  }
  if (trigger === 'import') {
    return false;
  }
  return !isHip3ScanFresh(snapshot, nowMs, ttlMs);
}

/**
 * Auto-prunes HIP-3 DEXes with 0 open positions and 0 recent fills for >= 14 days.
 */
export function pruneInactiveHip3Dexs(
  entries: readonly Hip3DexSeenEntry[],
  activePositionDexs: ReadonlySet<string>,
  nowMs = Date.now(),
  pruneMs = HIP3_INACTIVE_PRUNE_MS,
): Hip3DexSeenEntry[] {
  return entries.filter((entry) => {
    if (activePositionDexs.has(entry.dex)) return true;
    return nowMs - entry.lastSeenAt < pruneMs;
  });
}

/**
 * Revalidates all cached `"Dibuka sejak"` records in Dexie for a wallet against newly fetched fills
 * (after offline gap or WS reconnect), strictly enforcing `Math.sign(posAfter) === Math.sign(currentSzi)`
 * and fallback `"Tidak diketahui"` without ever guessing.
 */
export async function revalidateWalletPositionOpenTimes(params: {
  db: TrackerDatabase;
  address: string;
  currentPositions: readonly Pick<ParsedPerpPosition, 'coin' | 'szi'>[];
  recentFills: readonly SequencedFill[];
  nowMs?: number;
}): Promise<{ invalidatedCoins: string[]; updatedRecords: PositionOpenTimeRecord[] }> {
  const { db, currentPositions, recentFills, nowMs = Date.now() } = params;
  const address = normalizeWalletAddress(params.address);

  const existingRecords = await db.positionOpenTimes.where('address').equals(address).toArray();
  const existingByCoin = new Map<string, PositionOpenTimeRecord>();
  for (const rec of existingRecords) {
    existingByCoin.set(rec.coin, rec);
  }

  const invalidatedCoins: string[] = [];
  const updatedRecords: PositionOpenTimeRecord[] = [];

  for (const pos of currentPositions) {
    const cached = existingByCoin.get(pos.coin);
    if (!cached) continue;

    const reval = revalidatePositionOpenCache({
      cache: {
        coin: cached.coin,
        openedAt: cached.openedAt,
        direction: cached.direction,
        lastValidatedFillTime: cached.lastValidatedFillTime,
        status: cached.status,
      },
      currentSzi: pos.szi,
      recentFills,
      sourceOrder: 'ascending',
      nowMs,
    });

    if (reval.wasInvalidated) {
      invalidatedCoins.push(pos.coin);
    }

    updatedRecords.push({
      address,
      coin: reval.entry.coin,
      openedAt: reval.entry.openedAt,
      direction: reval.entry.direction,
      lastValidatedFillTime: reval.entry.lastValidatedFillTime,
      status: reval.entry.status,
    });
  }

  if (updatedRecords.length > 0) {
    await db.positionOpenTimes.bulkPut(updatedRecords);
  }

  return { invalidatedCoins, updatedRecords };
}

export interface BackgroundSyncProgress {
  running: boolean;
  total: number;
  positionsSynced: number;
  fillsSynced: number;
  /** Number of MM wallets skipped from background fills (synced on-demand on detail open). */
  mmTotal?: number;
  /** Number of non-MM wallets eligible for background fills (`total - mmTotal`). */
  nonMmTotal?: number;
  /** Number of non-MM wallets whose background fills are synced for today WIB. */
  nonMmFillsSynced?: number;
  ledgerSynced: number;
  priorityFillsPending: number;
  lastCycleCompletedAt: number | null;
  intervalMode?: SweepIntervalMode;
  paused?: boolean;
}

export interface BackgroundSyncEngineOptions {
  dataService: DataService;
  queue: RateLimitQueue;
  db?: TrackerDatabase;
  dustThresholdUsd?: number;
  fillsCooldownMs?: number;
  idleSweepIntervalMs?: number;
  ledgerCooldownMs?: number;
  ledgerBatchPerCycle?: number;
  intervalMode?: SweepIntervalMode;
  /** Legacy numeric override for delay-after-complete (primarily for unit tests). */
  sweepIntervalMs?: number;
  backgroundColdStartMaxPages?: number;
  backgroundPriorityMaxPages?: number;
  snapshotBatchSize?: number;
  progressThrottleMs?: number;
  yieldFn?: (signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  setTimerFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimerFn?: (handle: ReturnType<typeof setTimeout>) => void;
  onProgress?: (progress: BackgroundSyncProgress) => void;
  onCacheUpdated?: (detail: {
    address: string;
    kind: 'snapshot' | 'fills' | 'ledger' | 'portfolio';
  }) => void;
  onPruned?: (result: WibCleanupResult) => void;
}

/**
 * Pure, Vitest-testable Multi-Wallet Background Sync Engine designed to run inside a
 * Dedicated Web Worker (or cleanly in-process as fallback when `Worker` is unavailable):
 * - Lane 1A (`250 w/mnt`): position + spot sweep (batched `bulkPut`), Smart Tier `IDLE` (12m),
 *   cold-start userAbstraction, Borrow/Lend (1h), HIP-3 scan (24h).
 * - Lane 1B (`100 w/mnt`): slow round-robin `userNonFundingLedgerUpdates` (~5 wallets/min × 20w)
 *   into `ledgerToday` via `bulkPut` (7m pause between full rounds; never guesses transfers).
 * - Lane 2  (`350 w/mnt`): sequential (concurrency = 1) Priority Diff Queue ($500 quantity diff +
 *   3m cooldown + 1–2 page safe cap; skips `MM`/`Market Maker` tags in background).
 * - Lane 3  (`400 w/mnt`): active wallet priority lane.
 * - Delay-After-Complete scheduling (`1m | 2m | 5m | manual`, default `2m`) + tab `visibilitychange` auto-pause.
 * - Automatic WIB midnight (`00:00 WIB`) pruning via `pruneStaleDailyData(todayKeyWib)`.
 */
export class BackgroundSyncEngine {
  private readonly dataService: DataService;
  private readonly queue: RateLimitQueue;
  private readonly db: TrackerDatabase;
  private readonly dustThresholdUsd: number;
  private readonly fillsCooldownMs: number;
  private readonly idleSweepIntervalMs: number;
  private readonly ledgerCooldownMs: number;
  private readonly ledgerBatchPerCycle: number;
  private readonly customSweepDelayMs: number | null;
  private readonly backgroundColdStartMaxPages: number;
  private readonly backgroundPriorityMaxPages: number;
  private readonly snapshotBatchSize: number;
  private readonly progressThrottleMs: number;
  private readonly yieldFn: (signal?: AbortSignal) => Promise<void>;
  private readonly now: () => number;
  private readonly setTimerFn: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimerFn: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly onProgress?: (progress: BackgroundSyncProgress) => void;
  private readonly onCacheUpdated?: (detail: {
    address: string;
    kind: 'snapshot' | 'fills' | 'ledger' | 'portfolio';
  }) => void;
  private readonly onPruned?: (result: WibCleanupResult) => void;

  private spotLookup: SpotMetaLookup | null = null;
  private hip3DexNames: string[] = [];
  private baseMids: Record<string, string> = {};
  private metaFetchedAt = 0;

  private readonly priorityFillsQueue = new Set<string>();
  private readonly lastFillsAttemptByWallet = new Map<string, number>();
  private readonly lastLedgerAttemptByWallet = new Map<string, number>();
  private ledgerRoundRobinCursor = 0;
  private lastPrunedDayKeyWib: string | null = null;

  private activeWalletAddress: string | null = null;
  private intervalMode: SweepIntervalMode;
  private paused = false;
  private autoSweepEnabled = false;
  private nextCycleTimer: ReturnType<typeof setTimeout> | null = null;
  private activeCycleAbort: AbortController | null = null;
  private cycleInFlight: Promise<BackgroundSyncProgress> | null = null;
  private cycleSeq = 0;
  private portfolioAbort: AbortController | null = null;
  private portfolioSyncInFlight: Promise<{ fetched: number; skippedCached: number }> | null = null;
  private portfolioSyncSeq = 0;
  private lastProgressEmitAt = 0;
  private progress: BackgroundSyncProgress;

  constructor(options: BackgroundSyncEngineOptions) {
    this.dataService = options.dataService;
    this.queue = options.queue;
    this.db = options.db ?? trackerDb;
    this.dustThresholdUsd = options.dustThresholdUsd ?? QUANTITY_DUST_THRESHOLD_USD;
    this.fillsCooldownMs = options.fillsCooldownMs ?? FILLS_WALLET_COOLDOWN_MS;
    this.idleSweepIntervalMs = options.idleSweepIntervalMs ?? IDLE_WALLET_SWEEP_INTERVAL_MS;
    this.ledgerCooldownMs = options.ledgerCooldownMs ?? LEDGER_WALLET_COOLDOWN_MS;
    this.ledgerBatchPerCycle = Math.max(
      1,
      options.ledgerBatchPerCycle ?? LEDGER_ROUND_ROBIN_BATCH_SIZE,
    );
    this.intervalMode = options.intervalMode ?? DEFAULT_SWEEP_INTERVAL_MODE;
    this.customSweepDelayMs = options.sweepIntervalMs ?? null;
    this.backgroundColdStartMaxPages =
      options.backgroundColdStartMaxPages ?? BACKGROUND_COLD_START_FILLS_MAX_PAGES;
    this.backgroundPriorityMaxPages =
      options.backgroundPriorityMaxPages ?? BACKGROUND_PRIORITY_FILLS_MAX_PAGES;
    this.snapshotBatchSize = Math.max(1, options.snapshotBatchSize ?? SNAPSHOT_BATCH_WRITE_SIZE);
    this.progressThrottleMs = Math.max(0, options.progressThrottleMs ?? PROGRESS_EMIT_THROTTLE_MS);
    this.yieldFn = options.yieldFn ?? ((sig) => yieldToMainThread(16, sig));
    this.now = options.now ?? (() => Date.now());
    this.setTimerFn = options.setTimerFn ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimerFn = options.clearTimerFn ?? ((handle) => globalThis.clearTimeout(handle));
    this.onProgress = options.onProgress;
    this.onCacheUpdated = options.onCacheUpdated;
    this.onPruned = options.onPruned;

    this.progress = {
      running: false,
      total: 0,
      positionsSynced: 0,
      fillsSynced: 0,
      ledgerSynced: 0,
      priorityFillsPending: 0,
      lastCycleCompletedAt: null,
      intervalMode: this.intervalMode,
      paused: false,
    };
  }

  setActiveAddress(address: string | null): void {
    this.activeWalletAddress = address ? normalizeWalletAddress(address) : null;
  }

  getIntervalMode(): SweepIntervalMode {
    return this.intervalMode;
  }

  isPaused(): boolean {
    return this.paused;
  }

  hasScheduledNextCycle(): boolean {
    return this.nextCycleTimer !== null;
  }

  getSpotLookup(): SpotMetaLookup | null {
    return this.spotLookup;
  }

  getProgress(): BackgroundSyncProgress {
    return { ...this.progress };
  }

  getPriorityFillsQueue(): string[] {
    return Array.from(this.priorityFillsQueue);
  }

  isCycleRunning(): boolean {
    return this.cycleInFlight !== null;
  }

  private getEffectiveDelayMs(): number | null {
    if (this.intervalMode === 'manual') return null;
    if (this.customSweepDelayMs !== null) return this.customSweepDelayMs;
    return SWEEP_INTERVAL_DELAY_MS[this.intervalMode];
  }

  private clearScheduledNextCycle(): void {
    if (this.nextCycleTimer !== null) {
      this.clearTimerFn(this.nextCycleTimer);
      this.nextCycleTimer = null;
    }
  }

  /**
   * Delay-After-Complete scheduler: NEVER schedules a parallel timer while a cycle is running.
   * Respects `manual` mode and `paused` (e.g. `document.hidden`).
   */
  private scheduleNextCycle(customDelayOverrideMs?: number): void {
    this.clearScheduledNextCycle();
    if (!this.autoSweepEnabled || this.paused || this.cycleInFlight !== null) {
      return;
    }
    const baseDelay = this.getEffectiveDelayMs();
    if (baseDelay === null) {
      return;
    }
    const delayMs = Math.max(0, customDelayOverrideMs ?? baseDelay);
    this.nextCycleTimer = this.setTimerFn(() => {
      this.nextCycleTimer = null;
      if (
        this.autoSweepEnabled &&
        !this.paused &&
        this.intervalMode !== 'manual' &&
        this.cycleInFlight === null
      ) {
        void this.runSingleSweepCycle({ force: false });
      }
    }, delayMs);
  }

  /**
   * Updates sweep schedule interval (`1m | 2m | 5m | manual`) cleanly without restarting in-flight sweeps.
   */
  setIntervalMode(mode: SweepIntervalMode): void {
    this.intervalMode = mode;
    this.clearScheduledNextCycle();
    this.emitProgress({ intervalMode: mode }, true);

    if (this.autoSweepEnabled && !this.paused && mode !== 'manual' && this.cycleInFlight === null) {
      this.scheduleNextCycle();
    }
  }

  /**
   * Pauses/resumes automatic next-cycle scheduling (wired to `visibilitychange` / `document.hidden`).
   * Does not corrupt in-flight Dexie writes; stops next-cycle timers while hidden and resumes cleanly on focus.
   */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.emitProgress({ paused }, true);

    if (paused) {
      this.clearScheduledNextCycle();
      return;
    }

    // Tab became visible again -> resume cleanly if autoSweepEnabled & not manual
    if (this.autoSweepEnabled && this.intervalMode !== 'manual' && this.cycleInFlight === null) {
      const delayMs = this.getEffectiveDelayMs();
      if (delayMs === null) return;
      const lastDone = this.progress.lastCycleCompletedAt;
      if (lastDone === null) {
        void this.runSingleSweepCycle({ force: false });
      } else {
        const elapsed = Math.max(0, this.now() - lastDone);
        if (elapsed >= delayMs) {
          void this.runSingleSweepCycle({ force: false });
        } else {
          this.scheduleNextCycle(delayMs - elapsed);
        }
      }
    }
  }

  /**
   * Ensures stale daily data (`fillsToday` & `ledgerToday` before `00:00 WIB`) is pruned
   * on startup and whenever the WIB date (`Asia/Jakarta`) crosses midnight.
   */
  async pruneIfDayChanged(explicitDayKeyWib?: string): Promise<WibCleanupResult | null> {
    const currentNow = this.now();
    const todayKeyWib = explicitDayKeyWib ?? getWibDayKey(currentNow);
    if (this.lastPrunedDayKeyWib === todayKeyWib && explicitDayKeyWib === undefined) {
      return null;
    }
    const result = await pruneStaleDailyData(todayKeyWib, this.db, currentNow);
    this.lastPrunedDayKeyWib = result.todayKeyWib;
    this.onPruned?.(result);
    return result;
  }

  start(): void {
    if (this.autoSweepEnabled) return;
    this.autoSweepEnabled = true;

    // Always prune stale previous-WIB-day rows on startup (even in `manual` mode!)
    void this.pruneIfDayChanged().catch(() => {});

    if (!this.paused && this.intervalMode !== 'manual' && this.cycleInFlight === null) {
      void this.runSingleSweepCycle({ force: false });
    }
  }

  /**
   * Immediately cancels any in-flight sweep cycle (whether auto-started or manual),
   * aborts all in-flight HTTP requests via AbortController, and purges queued background/ledger/fills tasks.
   */
  cancelCurrentCycle(): void {
    this.cycleSeq++;
    this.clearScheduledNextCycle();
    if (this.activeCycleAbort) {
      this.activeCycleAbort.abort();
      this.activeCycleAbort = null;
    }
    this.cycleInFlight = null;
    if (this.portfolioAbort) {
      this.portfolioAbort.abort();
      this.portfolioAbort = null;
    }
    this.portfolioSyncInFlight = null;
    this.queue.clearPending('background');
    this.queue.clearPending('ledger');
    this.queue.clearPending('fills');
    this.emitProgress({ running: false }, true);

    if (this.autoSweepEnabled && !this.paused && this.intervalMode !== 'manual') {
      this.scheduleNextCycle();
    }
  }

  /**
   * Cancels any running sweep cleanly and kicks off one forced manual sweep cycle
   * (force-sweeps `IDLE` wallets & bypasses ledger round pause).
   */
  triggerManualSweep(): Promise<BackgroundSyncProgress> {
    this.cancelCurrentCycle();
    return this.runSingleSweepCycle({ force: true });
  }

  stop(): void {
    this.autoSweepEnabled = false;
    this.clearScheduledNextCycle();
    this.cancelCurrentCycle();
  }

  /**
   * Priority Auto-Sync for newly added wallet(s) (via `+ Tambah Wallet` / Smart Paste / `+ Pantau`).
   * Immediately fetches positions, Spot balances, non-MM fills, and ledger so newly added wallets
   * populate right away instead of remaining `"Belum disinkronkan"`.
   */
  async syncWalletsNow(
    addresses: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ synced: string[] }> {
    const unique = Array.from(
      new Set(addresses.map((a) => normalizeWalletAddress(a)).filter((a) => a.length > 0)),
    );
    if (unique.length === 0) return { synced: [] };

    await this.pruneIfDayChanged().catch(() => {});
    throwIfAborted(signal);

    const { spotLookup, hip3DexNames, allMids } = await this.ensureMarketMetadata(
      'background',
      signal,
    );
    throwIfAborted(signal);

    const synced: string[] = [];

    for (const addr of unique) {
      if (signal?.aborted) break;
      try {
        await this.sweepWalletPositions({
          address: addr,
          lane: 'background',
          priority: 25,
          trigger: 'import',
          allMids,
          spotLookup,
          hip3DexNames,
          deferDbWrite: false,
          signal,
        });

        const walletRec = await this.db.wallets.get(addr);
        const skipFills = shouldSkipBackgroundFillsForWallet(walletRec);

        if (!skipFills) {
          await this.syncWalletFills({
            address: addr,
            lane: 'fills',
            priority: 25,
            maxPages: this.backgroundColdStartMaxPages,
            bypassCooldown: true,
            signal,
          }).catch(() => {});
        }

        if (typeof this.dataService.getUserNonFundingLedgerUpdates === 'function') {
          await this.syncWalletLedger({
            address: addr,
            lane: 'ledger',
            priority: 25,
            bypassCooldown: true,
            signal,
          }).catch(() => {});
        }

        synced.push(addr);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) break;
      }

      if (!signal?.aborted) {
        await this.yieldFn(signal).catch(() => {});
      }
    }

    return { synced };
  }

  /**
   * Throttled, cache-first sync of Hyperliquid `portfolio` (`week` / `month` / `allTime` PnL)
   * across Watchlist wallets into existing Dexie `portfolioCache`:
   * - Skips wallets whose `portfolioCache` record is fresher than `ttlMs` (default 10m) unless `force: true`.
   * - Runs sequentially (`concurrency = 1`) on Lane 1A (`background`, 250 w/mnt) with polite pacing
   *   so Hyperliquid IP rate limits (`1,200 w/mnt`) are strictly respected.
   * - Prioritizes Pinned wallets first so starred whales populate fastest.
   */
  syncWatchlistPortfolios(
    options: {
      force?: boolean;
      addresses?: readonly string[];
      ttlMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ fetched: number; skippedCached: number }> {
    const force = Boolean(options.force);
    const ttlMs = options.ttlMs ?? WATCHLIST_PORTFOLIO_CACHE_TTL_MS;

    if (this.portfolioSyncInFlight) {
      if (!force && (!options.addresses || options.addresses.length === 0)) {
        return this.portfolioSyncInFlight;
      }
      this.portfolioAbort?.abort();
      this.portfolioAbort = null;
      this.portfolioSyncInFlight = null;
    }

    const mySeq = ++this.portfolioSyncSeq;
    const abortCtrl = new AbortController();
    this.portfolioAbort = abortCtrl;

    let detachExternal: (() => void) | null = null;
    if (options.signal) {
      if (options.signal.aborted) {
        abortCtrl.abort();
      } else {
        const onExtAbort = () => abortCtrl.abort();
        options.signal.addEventListener('abort', onExtAbort, { once: true });
        detachExternal = () => options.signal?.removeEventListener('abort', onExtAbort);
      }
    }

    const run = async (): Promise<{ fetched: number; skippedCached: number }> => {
      const sig = abortCtrl.signal;
      let fetched = 0;
      let skippedCached = 0;

      if (typeof this.dataService.getPortfolio !== 'function') {
        return { fetched, skippedCached };
      }

      try {
        const allWallets = await this.db.wallets.orderBy('sortOrder').toArray();
        if (sig.aborted || this.portfolioSyncSeq !== mySeq) {
          return { fetched, skippedCached };
        }

        const explicitSet =
          options.addresses && options.addresses.length > 0
            ? new Set(options.addresses.map((a) => normalizeWalletAddress(a)).filter(Boolean))
            : null;

        // Pinned wallets first, preserving sortOrder within each group
        const orderedTargets = allWallets
          .filter((w) => !explicitSet || explicitSet.has(normalizeWalletAddress(w.address)))
          .sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return a.sortOrder - b.sortOrder;
          });

        const existingCacheRecords = await this.db.portfolioCache.toArray();
        const cacheByAddr = new Map<string, number>();
        for (const rec of existingCacheRecords) {
          cacheByAddr.set(normalizeWalletAddress(rec.address), rec.fetchedAt);
        }

        for (const wallet of orderedTargets) {
          if (sig.aborted || this.portfolioSyncSeq !== mySeq) break;
          if (this.paused && !force) break;

          const addr = normalizeWalletAddress(wallet.address);
          const cachedAt = cacheByAddr.get(addr);
          const currentNow = this.now();

          if (!force && cachedAt !== undefined && currentNow - cachedAt < ttlMs) {
            skippedCached++;
            continue;
          }

          try {
            const portfolio = await this.queue.enqueue(
              (reqSig) => this.dataService.getPortfolio(addr, { signal: reqSig }),
              {
                lane: 'background',
                priority: wallet.pinned ? 8 : 2,
                weight: calculateRestWeight('portfolio'),
                signal: sig,
              },
            );
            if (sig.aborted || this.portfolioSyncSeq !== mySeq) break;

            const fetchedAt = this.now();
            await this.db.portfolioCache.put({
              address: addr,
              portfolio,
              fetchedAt,
            });
            cacheByAddr.set(addr, fetchedAt);
            fetched++;
            this.onCacheUpdated?.({ address: addr, kind: 'portfolio' });

            // Polite pacing between consecutive portfolio fetches
            if (!sig.aborted && PORTFOLIO_REQUEST_PACING_MS > 0) {
              await new Promise<void>((resolve) => {
                const timer = this.setTimerFn(() => {
                  sig.removeEventListener('abort', onAbortWait);
                  resolve();
                }, PORTFOLIO_REQUEST_PACING_MS);
                const onAbortWait = () => {
                  this.clearTimerFn(timer);
                  resolve();
                };
                sig.addEventListener('abort', onAbortWait, { once: true });
              });
            }
          } catch (err) {
            if (isAbortError(err) || sig.aborted) break;
            // Continue gracefully to next wallet on single-wallet error
          }
        }
      } catch {
        // Ignore aborts/transient failures gracefully
      }

      return { fetched, skippedCached };
    };

    const promise = run().finally(() => {
      detachExternal?.();
      if (this.portfolioSyncSeq === mySeq) {
        this.portfolioAbort = null;
        this.portfolioSyncInFlight = null;
      }
    });

    this.portfolioSyncInFlight = promise;
    return promise;
  }

  /**
   * Registers an instantly detected HIP-3 DEX (e.g. from WS userFills) into a wallet's snapshot.
   */
  async registerDetectedHip3Dex(address: string, dex: string): Promise<void> {
    const normalized = normalizeWalletAddress(address);
    const cleanedDex = dex.trim();
    if (!cleanedDex) return;

    const existing = await this.db.walletSnapshots.get(normalized);
    if (!existing) return;

    const currentNow = this.now();
    const updatedList = existing.activeHip3Dexs.filter((d) => d.dex !== cleanedDex);
    updatedList.push({ dex: cleanedDex, lastSeenAt: currentNow });

    await this.db.walletSnapshots.put({
      ...existing,
      activeHip3Dexs: updatedList,
    });
  }

  /**
   * Ensures market metadata (`spotMetaAndAssetCtxs`, `perpDexs`, `allMids`) is loaded via Lane 1A.
   */
  async ensureMarketMetadata(
    lane: RateLimitLane = 'background',
    signal?: AbortSignal,
  ): Promise<{ spotLookup: SpotMetaLookup; hip3DexNames: string[]; allMids: Record<string, string> }> {
    const currentNow = this.now();
    if (this.spotLookup && currentNow - this.metaFetchedAt < 6 * 60 * 60 * 1000) {
      const freshMids = await this.queue
        .enqueue((sig) => this.dataService.getAllMids({ signal: sig }), {
          lane,
          weight: calculateRestWeight('allMids'),
          signal,
        })
        .catch(() => this.baseMids);

      return {
        spotLookup: this.spotLookup,
        hip3DexNames: this.hip3DexNames,
        allMids: { ...this.baseMids, ...freshMids },
      };
    }

    const [spotTuple, perpDexs, mainMids] = await Promise.all([
      this.queue.enqueue((sig) => this.dataService.getSpotMetaAndAssetCtxs({ signal: sig }), {
        lane,
        weight: calculateRestWeight('spotMetaAndAssetCtxs'),
        signal,
      }),
      this.queue.enqueue((sig) => this.dataService.getPerpDexs({ signal: sig }), {
        lane,
        weight: calculateRestWeight('perpDexs'),
        signal,
      }),
      this.queue.enqueue((sig) => this.dataService.getAllMids({ signal: sig }), {
        lane,
        weight: calculateRestWeight('allMids'),
        signal,
      }),
    ]);

    this.spotLookup = buildSpotMetaLookup(spotTuple[0]);
    this.baseMids = { ...buildMidMapFromAssetCtxs(spotTuple), ...mainMids };
    this.hip3DexNames = perpDexs
      .filter((d): d is NonNullable<typeof d> => d !== null && d.name.trim().length > 0)
      .map((d) => d.name.trim());
    this.metaFetchedAt = this.now();

    // Persist spotMeta + perpDexs into Dexie metaCache so Main Thread & Passive Tabs reuse them with 0 calls
    await this.db.metaCache
      .bulkPut([
        { key: 'spotMeta', data: spotTuple[0], updatedAt: this.metaFetchedAt },
        { key: 'perpDexs', data: perpDexs, updatedAt: this.metaFetchedAt },
      ])
      .catch(() => {});

    return {
      spotLookup: this.spotLookup,
      hip3DexNames: this.hip3DexNames,
      allMids: { ...this.baseMids },
    };
  }

  /**
   * Sweeps positions & balances for a single wallet in the chosen lane, evaluates the $500
   * quantity-based dust threshold, and enqueues non-MM wallets into Priority Fills Queue if exceeded.
   */
  async sweepWalletPositions(params: {
    address: string;
    lane: RateLimitLane;
    priority?: number;
    trigger: Hip3ScanTrigger;
    allMids: Record<string, string>;
    spotLookup: SpotMetaLookup;
    hip3DexNames: readonly string[];
    deferDbWrite?: boolean;
    skipPriorityFillsEnqueue?: boolean;
    signal?: AbortSignal;
  }): Promise<{
    snapshot: WalletSnapshotRecord;
    diff: QuantityDiffResult;
    queuedForPriorityFills: boolean;
  }> {
    const {
      lane,
      priority = 0,
      trigger,
      allMids,
      spotLookup,
      hip3DexNames,
      deferDbWrite = false,
      skipPriorityFillsEnqueue = false,
      signal,
    } = params;
    throwIfAborted(signal);
    const address = normalizeWalletAddress(params.address);
    const currentNow = this.now();
    const startOfTodayWibMs = getStartOfTodayWibMs(currentNow);

    const existing = await this.db.walletSnapshots.get(address);
    throwIfAborted(signal);

    // 1. userAbstraction (TTL 24h)
    let mode = existing?.mode;
    let modeFetchedAt = existing?.modeFetchedAt ?? currentNow;
    if (!mode || !isUserAbstractionFresh(existing, currentNow)) {
      mode = await this.queue.enqueue(
        (sig) => this.dataService.getUserAbstraction(address, { signal: sig }),
        { lane, priority, weight: calculateRestWeight('userAbstraction'), signal },
      );
      modeFetchedAt = this.now();
    }
    throwIfAborted(signal);

    // 2. Main clearinghouse + Spot clearinghouse (2w + 2w)
    const [mainCh, spotState] = await Promise.all([
      this.queue.enqueue(
        (sig) => this.dataService.getClearinghouseState(address, { signal: sig }),
        { lane, priority, weight: calculateRestWeight('clearinghouseState'), signal },
      ),
      this.queue.enqueue(
        (sig) => this.dataService.getSpotClearinghouseState(address, { signal: sig }),
        { lane, priority, weight: calculateRestWeight('spotClearinghouseState'), signal },
      ),
    ]);
    throwIfAborted(signal);

    // 3. Measured HIP-3 discovery (import, active_open, or periodic TTL 24h)
    const runFullScan = shouldRunFullHip3Scan(existing, trigger, currentNow);
    const dexTargets = runFullScan
      ? hip3DexNames
      : (existing?.activeHip3Dexs.map((d) => d.dex) ?? []);

    const hip3ChMap: Record<string, ClearinghouseState> = {};
    const activeDexSet = new Set<string>();
    const seenMap = new Map<string, Hip3DexSeenEntry>();
    for (const entry of existing?.activeHip3Dexs ?? []) {
      seenMap.set(entry.dex, entry);
    }

    for (const dex of dexTargets) {
      throwIfAborted(signal);
      try {
        const ch = await this.queue.enqueue(
          (sig) => this.dataService.getClearinghouseState(address, { dex, signal: sig }),
          { lane, priority, weight: calculateRestWeight('clearinghouseState'), signal },
        );
        const hasPos = ch.assetPositions.some((p) => Math.abs(Number(p.position.szi)) > 1e-12);
        const hasVal = Math.abs(Number(ch.marginSummary.accountValue)) > 1e-6;
        if (hasPos || hasVal) {
          hip3ChMap[dex] = ch;
          activeDexSet.add(dex);
          seenMap.set(dex, { dex, lastSeenAt: currentNow });
        }
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) throw createAbortError();
      }
    }
    throwIfAborted(signal);

    const prunedHip3 = pruneInactiveHip3Dexs(
      Array.from(seenMap.values()),
      activeDexSet,
      currentNow,
    );

    // 4. Borrow/Lend for unifiedAccount / portfolioMargin (TTL 1 hour)
    let borrowLendState = existing?.borrowLendState ?? null;
    let borrowLendFetchedAt = existing?.borrowLendFetchedAt ?? null;

    if (
      (mode === 'unifiedAccount' || mode === 'portfolioMargin') &&
      !isBorrowLendCacheFresh(existing, currentNow)
    ) {
      try {
        const bl = await this.queue.enqueue(
          (sig) => this.dataService.getBorrowLendUserStateWithMeta(address, { signal: sig }),
          { lane, priority, weight: calculateRestWeight('borrowLendUserState'), signal },
        );
        borrowLendState = bl.data;
        borrowLendFetchedAt = bl.fetchedAt;
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) throw createAbortError();
      }
    }

    const equity = calculateAccountEquity({
      mode,
      mainClearinghouse: mainCh,
      hip3Clearinghouses: hip3ChMap,
      spotState,
      spotLookup,
      allMids,
      borrowLendState,
      borrowLendFetchedAt,
    });

    const positions = parsePerpPositions({
      mainClearinghouse: mainCh,
      hip3Clearinghouses: hip3ChMap,
    });

    let perpLongUsd = 0;
    let perpShortUsd = 0;
    let perpUPnlUsd = 0;
    for (const pos of positions) {
      if (pos.direction === 'LONG') perpLongUsd += pos.positionValueUsd;
      else perpShortUsd += pos.positionValueUsd;
      perpUPnlUsd += pos.unrealizedPnlUsd;
    }

    // Evaluate $500 quantity-based dust threshold against previous snapshot
    const diff = calculateQuantityDiffUsd({
      previousPositions: existing?.positions ?? [],
      currentPositions: positions,
      previousSpotBalances: existing?.spotBalances ?? [],
      currentSpotBalances: equity.spotSummary.balances,
      dustThresholdUsd: this.dustThresholdUsd,
    });

    const statusBadge = deriveWalletStatusBadge({
      positions,
      perpLongUsd,
      perpShortUsd,
      spotNonStableUsd: equity.spotNonStableUsd,
      spotBalances: equity.spotSummary.balances,
    });

    // Preserve pre-computed today summary fields ONLY if bound to today's WIB calendar day (`dayKeyWib`)
    const todayKeyWib = getWibDayKey(startOfTodayWibMs);
    const hasTodaySummary = isSnapshotForTodayWib(existing, todayKeyWib, startOfTodayWibMs);

    const snapshot: WalletSnapshotRecord = {
      address,
      updatedAt: this.now(),
      mode,
      modeFetchedAt,
      activeHip3Dexs: prunedHip3,
      lastFullHip3ScanAt: runFullScan ? currentNow : (existing?.lastFullHip3ScanAt ?? null),
      borrowLendState,
      borrowLendFetchedAt,
      equityCompleteness: equity.equityCompleteness,
      balanceStatus: equity.balanceStatus,
      accountValueUsd: equity.accountValueUsd,
      perpLongUsd,
      perpShortUsd,
      perpUPnlUsd,
      spotTotalUsd: equity.spotTotalUsd,
      spotStableUsd: equity.spotStableUsd,
      spotNonStableUsd: equity.spotNonStableUsd,
      netBorrowLendUsd: equity.netBorrowLendUsd,
      positions,
      spotBalances: equity.spotSummary.balances,
      statusBadge,
      lastActiveTime: existing?.lastActiveTime ?? null,
      lastFillSyncedAt: existing?.lastFillSyncedAt ?? null,
      lastLedgerSyncedAt: existing?.lastLedgerSyncedAt ?? null,
      dayKeyWib: hasTodaySummary ? todayKeyWib : null,
      todaySummaryDateWib: hasTodaySummary ? startOfTodayWibMs : null,
      netSpotFlowTodayUsd: hasTodaySummary ? (existing?.netSpotFlowTodayUsd ?? 0) : 0,
      spotBuyTodayUsd: hasTodaySummary ? (existing?.spotBuyTodayUsd ?? 0) : 0,
      spotSellTodayUsd: hasTodaySummary ? (existing?.spotSellTodayUsd ?? 0) : 0,
      realizedPnlTodayAllUsd: hasTodaySummary ? (existing?.realizedPnlTodayAllUsd ?? 0) : 0,
      realizedPnlTodayPerpUsd: hasTodaySummary ? (existing?.realizedPnlTodayPerpUsd ?? 0) : 0,
      spotFlowByTokenToday: hasTodaySummary ? (existing?.spotFlowByTokenToday ?? []) : [],
    };

    if (!deferDbWrite) {
      await this.db.walletSnapshots.put(snapshot);
      this.onCacheUpdated?.({ address, kind: 'snapshot' });
    }

    let queuedForPriorityFills = false;
    if (existing && diff.exceedsDustThreshold && !skipPriorityFillsEnqueue) {
      this.priorityFillsQueue.add(address);
      queuedForPriorityFills = true;
      this.emitProgress({ priorityFillsPending: this.priorityFillsQueue.size });
    }

    return { snapshot, diff, queuedForPriorityFills };
  }

  /**
   * Incremental forward-inclusive fills catch-up for a wallet (Lane 2 `350 w/mnt` or Lane 3 active).
   */
  async syncWalletFills(params: {
    address: string;
    lane?: RateLimitLane;
    priority?: number;
    maxPages?: number;
    bypassCooldown?: boolean;
    signal?: AbortSignal;
  }): Promise<{ fetchedCount: number; skippedByCooldown: boolean; invalidatedOpenTimes: string[] }> {
    throwIfAborted(params.signal);
    const address = normalizeWalletAddress(params.address);
    const lane: RateLimitLane = params.lane ?? 'fills';
    const currentNow = this.now();

    if (!params.bypassCooldown) {
      const lastAttempt = this.lastFillsAttemptByWallet.get(address);
      if (lastAttempt !== undefined && currentNow - lastAttempt < this.fillsCooldownMs) {
        return { fetchedCount: 0, skippedByCooldown: true, invalidatedOpenTimes: [] };
      }
    }

    this.lastFillsAttemptByWallet.set(address, currentNow);
    await this.pruneIfDayChanged();
    throwIfAborted(params.signal);

    const startOfTodayWibMs = getStartOfTodayWibMs(currentNow);
    const existing = await this.db.walletSnapshots.get(address);
    const isIncremental =
      existing?.lastFillSyncedAt !== null &&
      existing?.lastFillSyncedAt !== undefined &&
      existing.lastFillSyncedAt >= startOfTodayWibMs;

    const cursorStart = isIncremental ? existing.lastFillSyncedAt! : startOfTodayWibMs;
    const isPriority = this.priorityFillsQueue.has(address);
    const resolvedMaxPages =
      params.maxPages ??
      (lane === 'active'
        ? 5
        : isPriority
          ? this.backgroundPriorityMaxPages
          : this.backgroundColdStartMaxPages);

    const { spotLookup, allMids } = await this.ensureMarketMetadata(lane, params.signal);
    throwIfAborted(params.signal);

    const yieldStep = () => this.yieldFn(params.signal);

    const paginated = await fetchUserFillsByTimePaginated(
      (pageParams) =>
        this.queue.enqueue(
          (sig) =>
            this.dataService.getUserFillsByTime(address, {
              ...pageParams,
              signal: sig,
            }),
          {
            lane,
            priority: params.priority ?? 0,
            weight: calculateRestWeight('userFillsByTime'),
            computeExtraWeight: (batch) => Math.ceil(batch.length / 20),
            signal: params.signal,
          },
        ),
      {
        startTime: cursorStart,
        endTime: this.now(),
        maxPages: resolvedMaxPages,
        signal: params.signal,
        yieldFn: yieldStep,
      },
    );
    throwIfAborted(params.signal);

    const stored = await convertFillsToStoredRecordsChunked(
      address,
      paginated.fills,
      spotLookup,
      allMids,
      {
        chunkSize: FILL_ENRICH_CHUNK_SIZE,
        signal: params.signal,
        yieldFn: yieldStep,
      },
    );
    throwIfAborted(params.signal);

    if (stored.length > 0) {
      await upsertFillsToday(this.db, stored, {
        chunkSize: FILL_DB_WRITE_CHUNK_SIZE,
        signal: params.signal,
        yieldFn: yieldStep,
      });
    }
    throwIfAborted(params.signal);

    let invalidatedOpenTimes: string[] = [];
    const latestSnap = (await this.db.walletSnapshots.get(address)) ?? existing;

    if (latestSnap) {
      const todayKeyWib = getWibDayKey(startOfTodayWibMs);
      const snapIsToday = isSnapshotForTodayWib(latestSnap, todayKeyWib, startOfTodayWibMs);
      let summary: WalletTodaySummary;
      if (!isIncremental) {
        summary = await computeWalletTodaySummaryChunked(stored, startOfTodayWibMs, {
          chunkSize: FILL_ENRICH_CHUNK_SIZE,
          signal: params.signal,
          yieldFn: yieldStep,
        });
      } else if (stored.length > 0 || !snapIsToday) {
        summary = await recomputeWalletTodaySummaryFromDb(
          this.db,
          address,
          startOfTodayWibMs,
          {
            chunkSize: FILL_ENRICH_CHUNK_SIZE,
            signal: params.signal,
            yieldFn: yieldStep,
          },
        );
      } else {
        summary = {
          dayKeyWib: todayKeyWib,
          todaySummaryDateWib: startOfTodayWibMs,
          spotBuyTodayUsd: latestSnap.spotBuyTodayUsd ?? 0,
          spotSellTodayUsd: latestSnap.spotSellTodayUsd ?? 0,
          netSpotFlowTodayUsd: latestSnap.netSpotFlowTodayUsd ?? 0,
          realizedPnlTodayAllUsd: latestSnap.realizedPnlTodayAllUsd ?? 0,
          realizedPnlTodayPerpUsd: latestSnap.realizedPnlTodayPerpUsd ?? 0,
          spotFlowByTokenToday: latestSnap.spotFlowByTokenToday ?? [],
          lastActiveTime: latestSnap.lastActiveTime,
        };
      }

      const latestFillTime =
        paginated.fills.length > 0
          ? paginated.fills[paginated.fills.length - 1]!.time
          : null;

      await this.db.walletSnapshots.put({
        ...latestSnap,
        lastFillSyncedAt: latestFillTime ?? this.now(),
        lastActiveTime:
          Math.max(
            latestFillTime ?? 0,
            summary.lastActiveTime ?? 0,
            latestSnap.lastActiveTime ?? 0,
          ) || null,
        dayKeyWib: summary.dayKeyWib,
        todaySummaryDateWib: summary.todaySummaryDateWib,
        spotBuyTodayUsd: summary.spotBuyTodayUsd,
        spotSellTodayUsd: summary.spotSellTodayUsd,
        netSpotFlowTodayUsd: summary.netSpotFlowTodayUsd,
        realizedPnlTodayAllUsd: summary.realizedPnlTodayAllUsd,
        realizedPnlTodayPerpUsd: summary.realizedPnlTodayPerpUsd,
        spotFlowByTokenToday: summary.spotFlowByTokenToday,
      });

      if (latestSnap.positions.length > 0 && paginated.fills.length > 0) {
        const reval = await revalidateWalletPositionOpenTimes({
          db: this.db,
          address,
          currentPositions: latestSnap.positions,
          recentFills: paginated.fills,
          nowMs: this.now(),
        });
        invalidatedOpenTimes = reval.invalidatedCoins;
      }
    }

    this.priorityFillsQueue.delete(address);
    this.onCacheUpdated?.({ address, kind: 'fills' });

    return {
      fetchedCount: stored.length,
      skippedByCooldown: false,
      invalidatedOpenTimes,
    };
  }

  /**
   * Slow round-robin ledger sync for a single wallet on Lane 1B (`100 w/mnt` = 5 wallets/min × 20w).
   */
  async syncWalletLedger(params: {
    address: string;
    lane?: RateLimitLane;
    priority?: number;
    bypassCooldown?: boolean;
    signal?: AbortSignal;
  }): Promise<{ fetchedCount: number; skippedByCooldown: boolean }> {
    throwIfAborted(params.signal);
    const address = normalizeWalletAddress(params.address);
    const lane: RateLimitLane = params.lane ?? 'ledger';
    const currentNow = this.now();

    if (typeof this.dataService.getUserNonFundingLedgerUpdates !== 'function') {
      return { fetchedCount: 0, skippedByCooldown: false };
    }

    if (!params.bypassCooldown) {
      const lastAttempt = this.lastLedgerAttemptByWallet.get(address);
      if (lastAttempt !== undefined && currentNow - lastAttempt < this.ledgerCooldownMs) {
        return { fetchedCount: 0, skippedByCooldown: true };
      }
    }

    this.lastLedgerAttemptByWallet.set(address, currentNow);
    await this.pruneIfDayChanged();
    throwIfAborted(params.signal);

    const startOfTodayWibMs = getStartOfTodayWibMs(currentNow);
    const existing = await this.db.walletSnapshots.get(address);
    const cursorStart =
      existing?.lastLedgerSyncedAt !== null &&
      existing?.lastLedgerSyncedAt !== undefined &&
      existing.lastLedgerSyncedAt >= startOfTodayWibMs
        ? existing.lastLedgerSyncedAt
        : startOfTodayWibMs;

    const rawLedger = await this.queue.enqueue(
      (sig) =>
        this.dataService.getUserNonFundingLedgerUpdates(address, {
          startTime: cursorStart,
          endTime: this.now(),
          signal: sig,
        }),
      {
        lane,
        priority: params.priority ?? 0,
        weight: calculateRestWeight('userNonFundingLedgerUpdates'),
        computeExtraWeight: (items) => Math.ceil(items.length / 20),
        signal: params.signal,
      },
    );
    throwIfAborted(params.signal);

    const yieldStep = () => this.yieldFn(params.signal);
    const parsedTransfers = parseLedgerUpdates(rawLedger, address, {
      startOfTodayWibMs,
    });

    const rawByKey = new Map<string, Record<string, unknown>>();
    for (const raw of rawLedger) {
      rawByKey.set(
        `${raw.hash}:${raw.time}:${raw.delta.type}`,
        raw.delta as Record<string, unknown>,
      );
    }

    const storedLedger: StoredLedgerRecord[] = parsedTransfers.map((tr) => ({
      address,
      hash: tr.hash,
      time: tr.time,
      deltaType: tr.deltaType,
      rawDelta:
        rawByKey.get(`${tr.hash}:${tr.time}:${tr.deltaType}`) ?? { type: tr.deltaType },
      badge: tr.badge,
      direction: tr.direction,
      token: tr.token,
      amount: tr.amount,
      usdcValue: tr.usdcValue,
      counterparty: tr.counterparty,
      isSelfTransfer: tr.isSelfTransfer,
      hasDestination: tr.hasDestination,
    }));

    if (storedLedger.length > 0) {
      await upsertLedgerToday(this.db, storedLedger, {
        chunkSize: FILL_DB_WRITE_CHUNK_SIZE,
        signal: params.signal,
        yieldFn: yieldStep,
      });
    }
    throwIfAborted(params.signal);

    const syncCompletedAt = this.now();
    const latestSnap = (await this.db.walletSnapshots.get(address)) ?? existing;
    if (latestSnap) {
      const latestTransferTime =
        parsedTransfers.length > 0 ? parsedTransfers[0]!.time : null;
      await this.db.walletSnapshots.put({
        ...latestSnap,
        lastLedgerSyncedAt: syncCompletedAt,
        lastActiveTime:
          Math.max(latestTransferTime ?? 0, latestSnap.lastActiveTime ?? 0) || null,
      });
    }

    this.onCacheUpdated?.({ address, kind: 'ledger' });
    return {
      fetchedCount: storedLedger.length,
      skippedByCooldown: false,
    };
  }

  /**
   * Runs one full sequential background sync pass across all Dexie watchlist wallets:
   * - Re-entrancy protected (never overlaps an already-running cycle).
   * - Automatically prunes stale previous-WIB-day IndexedDB rows on startup & midnight rollover.
   * - Smart Tier `IDLE`: skips position fetch for IDLE wallets within 12m (unless `force: true`).
   * - Smart Tier `MM`: skips background `fills` for `MM`/`Market Maker` wallets (positions/spot/ledger still run).
   * - Schedules next cycle ONLY AFTER completion (`delay-after-complete`) when not paused and not `manual`.
   */
  runSingleSweepCycle(
    optionsOrSignal?: AbortSignal | { signal?: AbortSignal; force?: boolean },
  ): Promise<BackgroundSyncProgress> {
    if (this.cycleInFlight) {
      return this.cycleInFlight;
    }

    const externalSignal =
      optionsOrSignal && 'aborted' in optionsOrSignal
        ? optionsOrSignal
        : optionsOrSignal?.signal;
    const force =
      optionsOrSignal && !('aborted' in optionsOrSignal)
        ? Boolean(optionsOrSignal.force)
        : false;

    this.clearScheduledNextCycle();
    const mySeq = ++this.cycleSeq;
    const cycleAbort = new AbortController();
    this.activeCycleAbort = cycleAbort;

    let detachExternal: (() => void) | null = null;
    if (externalSignal) {
      if (externalSignal.aborted) {
        cycleAbort.abort();
      } else {
        const onExternalAbort = () => cycleAbort.abort();
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        detachExternal = () => externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    const promise = this.executeSweepCycle(cycleAbort.signal, mySeq, force).finally(() => {
      detachExternal?.();
      if (this.cycleSeq === mySeq) {
        this.activeCycleAbort = null;
        this.cycleInFlight = null;
        // Delay-After-Complete: schedule next cycle ONLY after this pass finishes!
        if (this.autoSweepEnabled && !this.paused && this.intervalMode !== 'manual') {
          this.scheduleNextCycle();
        }
      }
    });

    this.cycleInFlight = promise;
    return promise;
  }

  private async executeSweepCycle(
    signal: AbortSignal,
    mySeq: number,
    force: boolean,
  ): Promise<BackgroundSyncProgress> {
    const isStale = () => signal.aborted || this.cycleSeq !== mySeq;

    try {
      if (isStale()) {
        this.emitProgress({ running: false }, true);
        return this.getProgress();
      }

      const cycleStartNow = this.now();
      await this.pruneIfDayChanged();
      if (isStale()) {
        this.emitProgress({ running: false }, true);
        return this.getProgress();
      }

      const startOfTodayWibMs = getStartOfTodayWibMs(cycleStartNow);
      const wallets = await this.db.wallets.orderBy('sortOrder').toArray();
      const existingSnapshots = await this.db.walletSnapshots.toArray();
      const existingSnapByAddr = new Map<string, WalletSnapshotRecord>();
      for (const s of existingSnapshots) {
        existingSnapByAddr.set(s.address.toLowerCase(), s);
      }

      const initialLedgerSynced = wallets.reduce((acc, w) => {
        const s = existingSnapByAddr.get(normalizeWalletAddress(w.address));
        return s?.lastLedgerSyncedAt !== null &&
          s?.lastLedgerSyncedAt !== undefined &&
          s.lastLedgerSyncedAt >= startOfTodayWibMs
          ? acc + 1
          : acc;
      }, 0);

      const mmCount = wallets.filter((w) => shouldSkipBackgroundFillsForWallet(w)).length;
      const nonMmTotal = Math.max(0, wallets.length - mmCount);

      this.emitProgress(
        {
          running: true,
          total: wallets.length,
          positionsSynced: 0,
          fillsSynced: 0,
          mmTotal: mmCount,
          nonMmTotal,
          nonMmFillsSynced: 0,
          ledgerSynced: initialLedgerSynced,
          priorityFillsPending: this.priorityFillsQueue.size,
        },
        true,
      );

      if (wallets.length === 0) {
        this.emitProgress({ running: false, lastCycleCompletedAt: this.now() }, true);
        return this.getProgress();
      }

      const { spotLookup, hip3DexNames, allMids } = await this.ensureMarketMetadata(
        'background',
        signal,
      );
      if (isStale()) {
        this.emitProgress({ running: false }, true);
        return this.getProgress();
      }

      // Phase 1: Sequential position sweep with Smart Tier `IDLE` (12m skip unless force) + coalesced batch writes
      let positionsSynced = 0;
      const pendingBatchSnapshots: WalletSnapshotRecord[] = [];
      const latestSnapshotsByAddress = new Map<string, WalletSnapshotRecord>();

      const flushSnapshotBatch = async () => {
        if (pendingBatchSnapshots.length === 0) return;
        const batch = pendingBatchSnapshots.splice(0, pendingBatchSnapshots.length);
        await this.db.walletSnapshots.bulkPut(batch);
        for (const snap of batch) {
          this.onCacheUpdated?.({ address: snap.address, kind: 'snapshot' });
        }
      };

      for (const wallet of wallets) {
        if (isStale()) break;
        const addr = normalizeWalletAddress(wallet.address);
        const existingSnap = existingSnapByAddr.get(addr);

        // Smart Tier IDLE: skip position REST calls if IDLE & synced within 12 minutes (unless forced)
        if (
          !shouldSweepWalletPosition({
            snapshot: existingSnap,
            force,
            nowMs: this.now(),
            idleIntervalMs: this.idleSweepIntervalMs,
          })
        ) {
          if (existingSnap) {
            latestSnapshotsByAddress.set(addr, existingSnap);
          }
          positionsSynced++;
          this.emitProgress({
            positionsSynced,
            priorityFillsPending: this.priorityFillsQueue.size,
          });
          continue;
        }

        const isMM = shouldSkipBackgroundFillsForWallet(wallet);

        try {
          const res = await this.sweepWalletPositions({
            address: addr,
            lane: 'background',
            trigger: 'periodic',
            allMids,
            spotLookup,
            hip3DexNames,
            deferDbWrite: true,
            skipPriorityFillsEnqueue: isMM,
            signal,
          });
          pendingBatchSnapshots.push(res.snapshot);
          latestSnapshotsByAddress.set(res.snapshot.address, res.snapshot);
          positionsSynced++;

          if (pendingBatchSnapshots.length >= this.snapshotBatchSize) {
            await flushSnapshotBatch();
          }

          this.emitProgress({
            positionsSynced,
            priorityFillsPending: this.priorityFillsQueue.size,
          });
        } catch (err) {
          if (isAbortError(err) || isStale()) break;
        }

        if (!isStale()) {
          await this.yieldFn(signal).catch(() => {});
        }
      }

      if (!isStale()) {
        await flushSnapshotBatch();
      } else {
        pendingBatchSnapshots.length = 0;
        this.emitProgress({ running: false }, true);
        return this.getProgress();
      }

      // Phase 2: Sequential (concurrency = 1) fills sweep:
      // - Smart Tier MM: ALWAYS skips background fills for `MM` / `Market Maker` wallets!
      // - Skips active wallet (Lane 3 + WS) and wallets already synced today with < $500 qty diff.
      const priorityTargets: string[] = [];
      const coldStartTargets: string[] = [];
      let fillsSynced = 0;
      let nonMmFillsSynced = 0;

      for (const wallet of wallets) {
        const addr = normalizeWalletAddress(wallet.address);
        const snap = latestSnapshotsByAddress.get(addr) ?? existingSnapByAddr.get(addr);
        const isCurrentlyActive = this.activeWalletAddress === addr;
        const isMM = shouldSkipBackgroundFillsForWallet(wallet);
        const hasTodayFills =
          snap?.lastFillSyncedAt !== null &&
          snap?.lastFillSyncedAt !== undefined &&
          snap.lastFillSyncedAt >= startOfTodayWibMs;

        if (isMM) {
          this.priorityFillsQueue.delete(addr);
          fillsSynced++;
          continue;
        }

        if (isCurrentlyActive) {
          this.priorityFillsQueue.delete(addr);
          fillsSynced++;
          nonMmFillsSynced++;
          continue;
        }

        if (this.priorityFillsQueue.has(addr)) {
          priorityTargets.push(addr);
        } else if (!hasTodayFills) {
          coldStartTargets.push(addr);
        } else {
          fillsSynced++;
          nonMmFillsSynced++;
        }
      }

      if (fillsSynced > 0 || nonMmFillsSynced > 0) {
        this.emitProgress({
          fillsSynced,
          nonMmFillsSynced,
          priorityFillsPending: this.priorityFillsQueue.size,
        });
      }

      const fillOrder: Array<{ address: string; isPriority: boolean }> = [
        ...priorityTargets.map((address) => ({ address, isPriority: true })),
        ...coldStartTargets.map((address) => ({ address, isPriority: false })),
      ];

      for (const target of fillOrder) {
        if (isStale()) break;
        try {
          await this.syncWalletFills({
            address: target.address,
            lane: 'fills',
            priority: target.isPriority ? 10 : 0,
            maxPages: target.isPriority
              ? this.backgroundPriorityMaxPages
              : this.backgroundColdStartMaxPages,
            signal,
          });
          fillsSynced++;
          nonMmFillsSynced++;
          this.emitProgress({
            fillsSynced,
            nonMmFillsSynced,
            priorityFillsPending: this.priorityFillsQueue.size,
          });
        } catch (err) {
          if (isAbortError(err) || isStale()) break;
        }

        if (!isStale()) {
          await this.yieldFn(signal).catch(() => {});
        }
      }

      if (isStale()) {
        this.emitProgress({ running: false }, true);
        return this.getProgress();
      }

      // Phase 3: Slow round-robin ledger sweep on Lane 1B (`100 w/mnt` = 5 wallets/min × 20w)
      // Includes MM wallets (so MM deposits/withdrawals/sends still appear) with 7m pause between full rounds.
      const ledgerSyncedSet = new Set<string>();
      const orderedWalletAddrs = wallets.map((w) => normalizeWalletAddress(w.address));
      const rotatedAddrs: string[] = [];
      if (orderedWalletAddrs.length > 0) {
        const startIdx = this.ledgerRoundRobinCursor % orderedWalletAddrs.length;
        for (let i = 0; i < orderedWalletAddrs.length; i++) {
          rotatedAddrs.push(orderedWalletAddrs[(startIdx + i) % orderedWalletAddrs.length]!);
        }
      }

      const ledgerUnsyncedToday: string[] = [];
      const ledgerStaleRefresh: string[] = [];
      const ledgerPhaseNow = this.now();

      for (const addr of rotatedAddrs) {
        const snap = latestSnapshotsByAddress.get(addr) ?? existingSnapByAddr.get(addr);
        const hasTodayLedger =
          snap?.lastLedgerSyncedAt !== null &&
          snap?.lastLedgerSyncedAt !== undefined &&
          snap.lastLedgerSyncedAt >= startOfTodayWibMs;

        if (hasTodayLedger) {
          ledgerSyncedSet.add(addr);
        }

        if (this.activeWalletAddress === addr) {
          continue;
        }

        if (!hasTodayLedger) {
          ledgerUnsyncedToday.push(addr);
        } else if (
          force ||
          (snap?.lastLedgerSyncedAt !== null &&
            snap?.lastLedgerSyncedAt !== undefined &&
            ledgerPhaseNow - snap.lastLedgerSyncedAt >= this.ledgerCooldownMs &&
            shouldSweepWalletPosition({
              snapshot: snap,
              force: false,
              nowMs: ledgerPhaseNow,
              idleIntervalMs: this.idleSweepIntervalMs,
            }))
        ) {
          ledgerStaleRefresh.push(addr);
        }
      }

      const ledgerBatchTargets = [...ledgerUnsyncedToday, ...ledgerStaleRefresh].slice(
        0,
        this.ledgerBatchPerCycle,
      );

      let ledgerSynced = ledgerSyncedSet.size;
      this.emitProgress({ ledgerSynced });

      if (typeof this.dataService.getUserNonFundingLedgerUpdates === 'function') {
        const minLedgerWeight = calculateRestWeight('userNonFundingLedgerUpdates');
        let ledgerAttemptedInBatch = 0;

        for (const addr of ledgerBatchTargets) {
          if (isStale()) break;
          if (
            ledgerAttemptedInBatch > 0 &&
            this.queue.getMetrics().laneRemaining.ledger < minLedgerWeight
          ) {
            break;
          }
          try {
            const res = await this.syncWalletLedger({
              address: addr,
              lane: 'ledger',
              bypassCooldown: force,
              signal,
            });
            ledgerAttemptedInBatch++;
            if (!res.skippedByCooldown) {
              ledgerSyncedSet.add(addr);
              ledgerSynced = ledgerSyncedSet.size;
              this.emitProgress({ ledgerSynced });
            }
          } catch (err) {
            if (isAbortError(err) || isStale()) break;
          }

          if (!isStale()) {
            await this.yieldFn(signal).catch(() => {});
          }
        }

        if (orderedWalletAddrs.length > 0 && ledgerAttemptedInBatch > 0) {
          this.ledgerRoundRobinCursor =
            (this.ledgerRoundRobinCursor + ledgerAttemptedInBatch) %
            orderedWalletAddrs.length;
        }
      }

      if (isStale()) {
        this.emitProgress({ running: false }, true);
        return this.getProgress();
      }

      this.emitProgress(
        {
          running: false,
          positionsSynced,
          fillsSynced,
          mmTotal: mmCount,
          nonMmTotal,
          nonMmFillsSynced,
          ledgerSynced,
          priorityFillsPending: this.priorityFillsQueue.size,
          lastCycleCompletedAt: this.now(),
        },
        true,
      );
      return this.getProgress();
    } catch (err) {
      if (this.cycleSeq === mySeq) {
        this.emitProgress({ running: false }, true);
      }
      if (isAbortError(err)) {
        return this.getProgress();
      }
      return this.getProgress();
    }
  }

  /**
   * Catch-up sync helper invoked after WebSocket reconnects.
   */
  async catchUpAfterReconnect(
    addresses: readonly string[],
    signal?: AbortSignal,
  ): Promise<void> {
    for (const addr of addresses) {
      if (signal?.aborted) break;
      const walletRec = await this.db.wallets.get(normalizeWalletAddress(addr));
      if (
        shouldSkipBackgroundFillsForWallet(walletRec) &&
        normalizeWalletAddress(addr) !== this.activeWalletAddress
      ) {
        continue;
      }
      await this.syncWalletFills({
        address: addr,
        lane: 'fills',
        priority: 20,
        bypassCooldown: true,
        signal,
      }).catch(() => {});
    }
  }

  private emitProgress(patch: Partial<BackgroundSyncProgress>, forceEmit = false): void {
    this.progress = { ...this.progress, ...patch };
    const currentNow = this.now();
    if (
      forceEmit ||
      this.progressThrottleMs === 0 ||
      currentNow - this.lastProgressEmitAt >= this.progressThrottleMs
    ) {
      this.lastProgressEmitAt = currentNow;
      this.onProgress?.({ ...this.progress });
    }
  }
}
