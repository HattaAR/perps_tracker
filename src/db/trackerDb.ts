import Dexie, { type Table } from 'dexie';
import type {
  BalanceStatusLabel,
  EquityCompleteness,
  MarketKind,
  ParsedPerpPosition,
  PricedSpotBalance,
  TokenSpotFlow,
} from '../domain';
import type {
  BorrowLendUserState,
  Portfolio,
  UserAbstractionMode,
} from '../schemas/hyperliquidApi';
import {
  getStartOfTodayWibMs,
  getWibDayKey,
  parseWibDayKeyToStartMs,
} from '../utils/timeWib';
import { throwIfAborted, yieldToMainThread } from '../utils/yieldMainThread';

export const DEFAULT_TRACKER_DB_NAME = 'hl-wallet-tracker-v1';

/** Cache TTL constants per tech-spec.md */
export const BORROW_LEND_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
export const HIP3_DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const USER_ABSTRACTION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const PORTFOLIO_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
export const META_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export type WalletStatusBadge = 'LONG' | 'SHORT' | 'SPOT' | 'PERP+SPOT' | 'IDLE';

export interface WatchlistWalletRecord {
  /** Lowercase 42-char EVM address (PK). */
  address: string;
  label: string;
  note: string;
  tags: string[];
  /** Optional user-created dynamic category IDs attached to this wallet. */
  categoryIds?: string[];
  pinned: boolean;
  addedAt: number;
  sortOrder: number;
}

export interface MetaCacheRecord {
  key: 'spotMeta' | 'spotMetaAndAssetCtxs' | 'perpDexs';
  data: unknown;
  updatedAt: number;
}

export interface Hip3DexSeenEntry {
  dex: string;
  lastSeenAt: number;
}

export interface WalletSnapshotRecord {
  /** Lowercase EVM address (PK). */
  address: string;
  updatedAt: number;
  mode: UserAbstractionMode;
  modeFetchedAt: number;
  activeHip3Dexs: Hip3DexSeenEntry[];
  lastFullHip3ScanAt: number | null;
  borrowLendState: BorrowLendUserState;
  borrowLendFetchedAt: number | null;
  equityCompleteness: EquityCompleteness;
  balanceStatus: BalanceStatusLabel;
  accountValueUsd: number;
  perpLongUsd: number;
  perpShortUsd: number;
  perpUPnlUsd: number;
  spotTotalUsd: number;
  spotStableUsd: number;
  spotNonStableUsd: number;
  netBorrowLendUsd: number;
  positions: ParsedPerpPosition[];
  spotBalances: PricedSpotBalance[];
  statusBadge: WalletStatusBadge;
  lastActiveTime: number | null;
  lastFillSyncedAt: number | null;
  lastLedgerSyncedAt?: number | null;
  /** Calendar date key (`YYYY-MM-DD`, Asia/Jakarta) binding all daily metrics below to today WIB. */
  dayKeyWib?: string | null;
  /** Pre-computed today (WIB) summary fields so TopAggregationBar & Sidebar never scan raw `fillsToday`. */
  todaySummaryDateWib?: number | null;
  netSpotFlowTodayUsd?: number;
  spotBuyTodayUsd?: number;
  spotSellTodayUsd?: number;
  realizedPnlTodayAllUsd?: number;
  realizedPnlTodayPerpUsd?: number;
  spotFlowByTokenToday?: TokenSpotFlow[];
}

/**
 * Stored fill record in `fillsToday`.
 * Composite PK: `[address+coin+tid]` (STRICTLY NO `++id`).
 */
export interface StoredFillRecord {
  address: string;
  coin: string;
  tid: number;
  oid: number;
  hash: string;
  px: string;
  sz: string;
  side: string;
  time: number;
  startPosition: string;
  dir: string;
  closedPnl: string;
  fee: string;
  feeToken?: string;
  feeUsd: number;
  quotePriceUsd: number;
  notionalUsd: number;
  market: MarketKind;
  baseSymbol: string;
  responseSeq?: number;
}

/**
 * Stored ledger update in `ledgerToday`.
 * Composite PK: `[address+hash+time+deltaType]` (STRICTLY NO `++id`).
 */
export interface StoredLedgerRecord {
  address: string;
  hash: string;
  time: number;
  deltaType: string;
  rawDelta: Record<string, unknown>;
  badge: string;
  direction: 'IN' | 'OUT' | 'INTERNAL';
  token: string;
  amount: number;
  usdcValue: number;
  counterparty: string | null;
  isSelfTransfer: boolean;
  hasDestination: boolean;
}

/**
 * Cached "Dibuka sejak" entry per `[address+coin]`.
 */
export interface PositionOpenTimeRecord {
  address: string;
  coin: string;
  openedAt: number | null;
  direction: 1 | -1;
  lastValidatedFillTime: number;
  status: 'known' | 'unknown';
}

export interface PortfolioCacheRecord {
  address: string;
  portfolio: Portfolio;
  fetchedAt: number;
}

export interface AppMetaRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

/**
 * Local IndexedDB store powered by Dexie.
 *
 * CRITICAL GUARDRAILS (tech-spec.md section 6.1):
 * - NEVER uses `++id` on event tables (`fillsToday`, `ledgerToday`).
 * - `fillsToday` uses composite PK `[address+coin+tid]`.
 * - `ledgerToday` uses composite PK `[address+hash+time+deltaType]`.
 * - All event writes MUST use `bulkPut` for 100% idempotency across REST + WebSocket.
 */
export class TrackerDatabase extends Dexie {
  wallets!: Table<WatchlistWalletRecord, string>;
  metaCache!: Table<MetaCacheRecord, string>;
  walletSnapshots!: Table<WalletSnapshotRecord, string>;
  fillsToday!: Table<StoredFillRecord, [string, string, number]>;
  ledgerToday!: Table<StoredLedgerRecord, [string, string, number, string]>;
  positionOpenTimes!: Table<PositionOpenTimeRecord, [string, string]>;
  portfolioCache!: Table<PortfolioCacheRecord, string>;
  appMeta!: Table<AppMetaRecord, string>;

  constructor(dbName = DEFAULT_TRACKER_DB_NAME) {
    super(dbName);

    this.version(1).stores({
      wallets: 'address, pinned, addedAt, sortOrder',
      metaCache: 'key, updatedAt',
      walletSnapshots: 'address, updatedAt, mode, lastActiveTime',
      fillsToday: '[address+coin+tid], [address+time], [address+coin+time], [address+oid], time',
      ledgerToday: '[address+hash+time+deltaType], [address+time], time',
      positionOpenTimes: '[address+coin], address',
      portfolioCache: 'address, fetchedAt',
      appMeta: 'key',
    });
  }

  /** Alias matching `positionOpenCache` naming in tech-spec.md section 6.1. */
  get positionOpenCache(): Table<PositionOpenTimeRecord, [string, string]> {
    return this.positionOpenTimes;
  }
}

export const trackerDb = new TrackerDatabase();

export function normalizeWalletAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function isBorrowLendCacheFresh(
  snapshot: Pick<WalletSnapshotRecord, 'borrowLendFetchedAt'> | null | undefined,
  nowMs = Date.now(),
  ttlMs = BORROW_LEND_CACHE_TTL_MS,
): boolean {
  if (!snapshot || snapshot.borrowLendFetchedAt === null) return false;
  return nowMs - snapshot.borrowLendFetchedAt < ttlMs;
}

export function isHip3ScanFresh(
  snapshot: Pick<WalletSnapshotRecord, 'lastFullHip3ScanAt'> | null | undefined,
  nowMs = Date.now(),
  ttlMs = HIP3_DISCOVERY_TTL_MS,
): boolean {
  if (!snapshot || snapshot.lastFullHip3ScanAt === null) return false;
  return nowMs - snapshot.lastFullHip3ScanAt < ttlMs;
}

export function isUserAbstractionFresh(
  snapshot: Pick<WalletSnapshotRecord, 'modeFetchedAt'> | null | undefined,
  nowMs = Date.now(),
  ttlMs = USER_ABSTRACTION_TTL_MS,
): boolean {
  if (!snapshot || !Number.isFinite(snapshot.modeFetchedAt)) return false;
  return nowMs - snapshot.modeFetchedAt < ttlMs;
}

export const DEFAULT_FILLS_BULK_PUT_CHUNK_SIZE = 500;

export interface UpsertFillsTodayOptions {
  chunkSize?: number;
  signal?: AbortSignal;
  yieldFn?: () => Promise<void>;
}

/**
 * Idempotently writes fills into `fillsToday` using `bulkPut` keyed by `[address+coin+tid]`.
 * Automatically splits large batches (> 500 rows) into chunks with brief main-thread yields
 * so 2,000–10,000 fill market-maker batches never block the UI thread.
 */
export async function upsertFillsToday(
  db: TrackerDatabase,
  fills: readonly StoredFillRecord[],
  options: UpsertFillsTodayOptions = {},
): Promise<number> {
  if (fills.length === 0) return 0;
  throwIfAborted(options.signal);

  const chunkSize = Math.max(1, options.chunkSize ?? DEFAULT_FILLS_BULK_PUT_CHUNK_SIZE);
  const yieldFn =
    options.yieldFn ?? (() => yieldToMainThread(16, options.signal));

  if (fills.length <= chunkSize) {
    const normalized = fills.map((f) => ({
      ...f,
      address: normalizeWalletAddress(f.address),
    }));
    await db.fillsToday.bulkPut(normalized);
    return normalized.length;
  }

  let written = 0;
  for (let offset = 0; offset < fills.length; offset += chunkSize) {
    throwIfAborted(options.signal);
    const sliceEnd = Math.min(offset + chunkSize, fills.length);
    const chunk: StoredFillRecord[] = new Array(sliceEnd - offset);
    for (let i = offset; i < sliceEnd; i++) {
      const f = fills[i]!;
      chunk[i - offset] = {
        ...f,
        address: normalizeWalletAddress(f.address),
      };
    }
    await db.fillsToday.bulkPut(chunk);
    written += chunk.length;

    if (sliceEnd < fills.length) {
      await yieldFn();
    }
  }

  return written;
}

/**
 * Idempotently writes ledger events into `ledgerToday` using `bulkPut`
 * keyed by `[address+hash+time+deltaType]`, splitting large batches with main-thread yields.
 */
export async function upsertLedgerToday(
  db: TrackerDatabase,
  entries: readonly StoredLedgerRecord[],
  options: UpsertFillsTodayOptions = {},
): Promise<number> {
  if (entries.length === 0) return 0;
  throwIfAborted(options.signal);

  const chunkSize = Math.max(1, options.chunkSize ?? DEFAULT_FILLS_BULK_PUT_CHUNK_SIZE);
  const yieldFn = options.yieldFn ?? (() => yieldToMainThread(16, options.signal));

  if (entries.length <= chunkSize) {
    const normalized = entries.map((e) => ({
      ...e,
      address: normalizeWalletAddress(e.address),
    }));
    await db.ledgerToday.bulkPut(normalized);
    return normalized.length;
  }

  let written = 0;
  for (let offset = 0; offset < entries.length; offset += chunkSize) {
    throwIfAborted(options.signal);
    const sliceEnd = Math.min(offset + chunkSize, entries.length);
    const chunk: StoredLedgerRecord[] = new Array(sliceEnd - offset);
    for (let i = offset; i < sliceEnd; i++) {
      const e = entries[i]!;
      chunk[i - offset] = {
        ...e,
        address: normalizeWalletAddress(e.address),
      };
    }
    await db.ledgerToday.bulkPut(chunk);
    written += chunk.length;

    if (sliceEnd < entries.length) {
      await yieldFn();
    }
  }

  return written;
}

export interface WibCleanupResult {
  todayKeyWib: string;
  startOfTodayWibMs: number;
  dayChanged: boolean;
  prunedFills: number;
  prunedLedger: number;
  resetSnapshots: number;
}

const LAST_WIB_DAY_META_KEY = 'lastWibDayStartMs';
const LAST_WIB_DAY_KEY_META_KEY = 'lastWibDayKey';

/**
 * Auto-prunes stale daily rows (`fillsToday` & `ledgerToday` with `time < 00:00:00 WIB`)
 * and resets outdated daily summary fields on `walletSnapshots` bound to `todayKeyWib`.
 * Safe to invoke on startup, Worker boot, and whenever midnight `00:00 WIB` rolls over.
 */
export async function pruneStaleDailyData(
  todayKeyWib = getWibDayKey(),
  db: TrackerDatabase = trackerDb,
  nowMs = Date.now(),
): Promise<WibCleanupResult> {
  const normalizedDayKey = todayKeyWib.trim() || getWibDayKey(nowMs);
  const startOfTodayWibMs = parseWibDayKeyToStartMs(normalizedDayKey, nowMs);

  return db.transaction(
    'rw',
    [db.fillsToday, db.ledgerToday, db.walletSnapshots, db.appMeta],
    async () => {
      const [prevStartMeta, prevKeyMeta] = await Promise.all([
        db.appMeta.get(LAST_WIB_DAY_META_KEY),
        db.appMeta.get(LAST_WIB_DAY_KEY_META_KEY),
      ]);
      const prevDayStart = typeof prevStartMeta?.value === 'number' ? prevStartMeta.value : null;
      const prevDayKey = typeof prevKeyMeta?.value === 'string' ? prevKeyMeta.value : null;
      const dayChanged =
        prevDayKey !== normalizedDayKey ||
        prevDayStart === null ||
        prevDayStart < startOfTodayWibMs;

      const [prunedFills, prunedLedger] = await Promise.all([
        db.fillsToday.where('time').below(startOfTodayWibMs).delete(),
        db.ledgerToday.where('time').below(startOfTodayWibMs).delete(),
      ]);

      // Always synchronize any snapshot whose daily metrics do not match `todayKeyWib`
      const snapshots = await db.walletSnapshots.toArray();
      const toUpdate = snapshots
        .filter(
          (s) =>
            (s.lastFillSyncedAt !== null && s.lastFillSyncedAt < startOfTodayWibMs) ||
            (s.lastLedgerSyncedAt !== undefined &&
              s.lastLedgerSyncedAt !== null &&
              s.lastLedgerSyncedAt < startOfTodayWibMs) ||
            (s.dayKeyWib !== undefined &&
              s.dayKeyWib !== null &&
              s.dayKeyWib !== normalizedDayKey) ||
            (s.todaySummaryDateWib !== undefined &&
              s.todaySummaryDateWib !== null &&
              s.todaySummaryDateWib < startOfTodayWibMs),
        )
        .map((s) => ({
          ...s,
          lastFillSyncedAt:
            s.lastFillSyncedAt !== null && s.lastFillSyncedAt < startOfTodayWibMs
              ? null
              : s.lastFillSyncedAt,
          lastLedgerSyncedAt:
            s.lastLedgerSyncedAt !== undefined &&
            s.lastLedgerSyncedAt !== null &&
            s.lastLedgerSyncedAt < startOfTodayWibMs
              ? null
              : s.lastLedgerSyncedAt,
          dayKeyWib: normalizedDayKey,
          todaySummaryDateWib: startOfTodayWibMs,
          netSpotFlowTodayUsd: 0,
          spotBuyTodayUsd: 0,
          spotSellTodayUsd: 0,
          realizedPnlTodayAllUsd: 0,
          realizedPnlTodayPerpUsd: 0,
          spotFlowByTokenToday: [],
        }));

      if (toUpdate.length > 0) {
        await db.walletSnapshots.bulkPut(toUpdate);
      }

      if (dayChanged) {
        await db.appMeta.bulkPut([
          {
            key: LAST_WIB_DAY_META_KEY,
            value: startOfTodayWibMs,
            updatedAt: nowMs,
          },
          {
            key: LAST_WIB_DAY_KEY_META_KEY,
            value: normalizedDayKey,
            updatedAt: nowMs,
          },
        ]);
      }

      return {
        todayKeyWib: normalizedDayKey,
        startOfTodayWibMs,
        dayChanged,
        prunedFills,
        prunedLedger,
        resetSnapshots: toUpdate.length,
      };
    },
  );
}

/**
 * Deletes `fillsToday` and `ledgerToday` rows from previous WIB days (`time < 00:00:00 WIB`).
 * Automatically resets daily metrics on snapshots when a WIB day rollover occurred.
 */
export async function prunePreviousWibDayEvents(
  db: TrackerDatabase,
  nowMs = Date.now(),
): Promise<WibCleanupResult> {
  return pruneStaleDailyData(getWibDayKey(nowMs), db, nowMs);
}

/**
 * Lightweight rollover check meant to run on startup or periodic sweep ticks.
 * Only executes deletion when the WIB calendar day has changed (or has not yet been initialized).
 */
export async function ensureWibDayRollover(
  db: TrackerDatabase,
  nowMs = Date.now(),
): Promise<WibCleanupResult> {
  const todayKeyWib = getWibDayKey(nowMs);
  const startOfTodayWibMs = getStartOfTodayWibMs(nowMs);
  const [prevStartMeta, prevKeyMeta] = await Promise.all([
    db.appMeta.get(LAST_WIB_DAY_META_KEY),
    db.appMeta.get(LAST_WIB_DAY_KEY_META_KEY),
  ]);
  const prevDayStart = typeof prevStartMeta?.value === 'number' ? prevStartMeta.value : null;
  const prevDayKey = typeof prevKeyMeta?.value === 'string' ? prevKeyMeta.value : null;

  if (prevDayKey === todayKeyWib && prevDayStart !== null && prevDayStart >= startOfTodayWibMs) {
    return {
      todayKeyWib,
      startOfTodayWibMs,
      dayChanged: false,
      prunedFills: 0,
      prunedLedger: 0,
      resetSnapshots: 0,
    };
  }

  return pruneStaleDailyData(todayKeyWib, db, nowMs);
}

export interface DailyCacheStats {
  snapshotsCount: number;
  fillsCount: number;
  ledgerCount: number;
  portfoliosCount: number;
}

/**
 * Reads row counts of temporary market/daily cache tables in IndexedDB.
 * Strictly read-only; never reads or modifies `wallets`.
 */
export async function getDailyCacheStats(
  db: TrackerDatabase = trackerDb,
): Promise<DailyCacheStats> {
  const [snapshotsCount, fillsCount, ledgerCount, portfoliosCount] = await Promise.all([
    db.walletSnapshots.count(),
    db.fillsToday.count(),
    db.ledgerToday.count(),
    db.portfolioCache.count(),
  ]);
  return { snapshotsCount, fillsCount, ledgerCount, portfoliosCount };
}

export interface ClearDailyCacheResult {
  clearedSnapshots: number;
  clearedFills: number;
  clearedLedger: number;
  clearedPortfolios: number;
  clearedOpenTimes: number;
}

/**
 * Safely clears ONLY temporary market/daily cache tables (`walletSnapshots`, `fillsToday`,
 * `ledgerToday`, `portfolioCache`, `positionOpenTimes`, `appMeta`).
 *
 * SAFETY INVARIANT: `db.wallets` (user watchlist, labels, notes, tags, pinned stars) is
 * NEVER included in this transaction and can NEVER be touched or deleted here.
 */
export async function clearDailyMarketCache(
  db: TrackerDatabase = trackerDb,
): Promise<ClearDailyCacheResult> {
  return db.transaction(
    'rw',
    [
      db.walletSnapshots,
      db.fillsToday,
      db.ledgerToday,
      db.portfolioCache,
      db.positionOpenTimes,
      db.appMeta,
    ],
    async () => {
      const [
        clearedSnapshots,
        clearedFills,
        clearedLedger,
        clearedPortfolios,
        clearedOpenTimes,
      ] = await Promise.all([
        db.walletSnapshots.count(),
        db.fillsToday.count(),
        db.ledgerToday.count(),
        db.portfolioCache.count(),
        db.positionOpenTimes.count(),
      ]);

      await Promise.all([
        db.walletSnapshots.clear(),
        db.fillsToday.clear(),
        db.ledgerToday.clear(),
        db.portfolioCache.clear(),
        db.positionOpenTimes.clear(),
        db.appMeta.clear(),
      ]);

      return {
        clearedSnapshots,
        clearedFills,
        clearedLedger,
        clearedPortfolios,
        clearedOpenTimes,
      };
    },
  );
}
