import { isStablecoinSymbol } from '../constants/stablecoins';
import {
  normalizeWalletAddress,
  type PortfolioCacheRecord,
  type StoredFillRecord,
  type TrackerDatabase,
  type WalletSnapshotRecord,
  type WalletStatusBadge,
  type WatchlistWalletRecord,
} from '../db/trackerDb';
import type { Portfolio } from '../schemas/hyperliquidApi';
import type { SpotFlowDirection, TokenSpotFlow } from './fills';
import { getStartOfTodayWibMs, getWibDayKey } from '../utils/timeWib';
import { throwIfAborted, yieldToMainThread } from '../utils/yieldMainThread';

export type WatchlistFilterMode = 'ALL' | 'PINNED' | 'PERP_ACTIVE' | 'PERP' | 'SPOT';
export type WatchlistPnlFilter = 'ALL' | 'PROFIT' | 'LOSS';
export type WatchlistPnlBasis = 'activeUPnl' | '7d' | '30d' | 'allTime';
export type WatchlistSortMode = 'accountValue' | 'uPnl' | 'marginUsed' | 'lastActive' | 'addedAt';
export type AggregationCompleteness = 'complete' | 'partial' | 'empty';

export const WATCHLIST_PNL_BASIS_META: Readonly<
  Record<
    WatchlistPnlBasis,
    {
      shortLabel: string;
      label: string;
      sortLabel: string;
      sourceHint: string;
    }
  >
> = {
  activeUPnl: {
    shortLabel: 'uPnL Aktif',
    label: 'uPnL Aktif',
    sortLabel: 'uPnL Aktif',
    sourceHint: 'Posisi perp terbuka (clearinghouseState)',
  },
  '7d': {
    shortLabel: '7D',
    label: 'PnL 7D',
    sortLabel: 'PnL 7D',
    sourceHint: 'Kumulatif 7 hari (portfolio · week)',
  },
  '30d': {
    shortLabel: '30D',
    label: 'PnL 30D',
    sortLabel: 'PnL 30D',
    sourceHint: 'Kumulatif 30 hari (portfolio · month)',
  },
  allTime: {
    shortLabel: 'All-Time',
    label: 'PnL All-Time',
    sortLabel: 'PnL All-Time',
    sourceHint: 'Kumulatif sepanjang waktu (portfolio · allTime)',
  },
};

export interface WatchlistAggregationResult {
  /** Perp Exposure (strictly isolated from Spot) */
  perpLongUsd: number;
  perpShortUsd: number;
  totalPerpExposureUsd: number;
  longPct: number;
  shortPct: number;
  totalPerpUPnlUsd: number;
  perpUPnlIsEstimated: true;

  /** Spot Holdings & Net Spot Flow Today (non-stablecoin only) */
  totalSpotHoldingsUsd: number;
  totalSpotStableUsd: number;
  totalSpotNonStableUsd: number;
  spotBuyTodayUsd: number;
  spotSellTodayUsd: number;
  netSpotFlowTodayUsd: number;
  spotFlowDirection: SpotFlowDirection;
  spotFlowByToken: TokenSpotFlow[];

  /** Sweep progress & completeness transparency */
  totalWallets: number;
  positionsLoadedCount: number;
  fillsLoadedCount: number;
  incompleteBalanceCount: number;
  completeness: AggregationCompleteness;
}

export interface WatchlistRowWithSnapshot {
  wallet: WatchlistWalletRecord;
  snapshot: WalletSnapshotRecord | null;
  /**
   * Single source of truth numeric PnL (USD) for the selected `pnlBasis`.
   * Strictly `null` when data is not loaded yet or non-finite; `0` when loaded and flat.
   * Used identically by card display, Profit/Loss filter, and numeric sorting.
   */
  pnlValueUsd: number | null;
  pnlBasis: WatchlistPnlBasis;
}

export interface FilterSortWatchlistOptions {
  query?: string;
  filter?: WatchlistFilterMode;
  pinnedOnly?: boolean;
  excludeMarketMakers?: boolean;
  matchPositionCoins?: boolean;
  minEquityUsd?: number | null;
  pnlFilter?: WatchlistPnlFilter;
  pnlBasis?: WatchlistPnlBasis;
  portfoliosByAddress?:
    | ReadonlyMap<string, Pick<PortfolioCacheRecord, 'portfolio'>>
    | Readonly<Record<string, Pick<PortfolioCacheRecord, 'portfolio'>>>;
  tag?: string | null;
  categoryId?: string | null;
  sortBy?: WatchlistSortMode;
  sortDirection?: 'desc' | 'asc';
  pinFirst?: boolean;
}

/**
 * Safely coerces a numeric candidate into a finite JS `number`, or returns `null`
 * for `null`, `undefined`, empty string, `NaN`, or `±Infinity`.
 */
export function toFiniteNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Extracts the latest finite PnL (USD) from a Hyperliquid `portfolio` response
 * for a uniform period key (`day` | `week` | `month` | `allTime`).
 * Returns `null` if the portfolio or period entry is not loaded yet.
 */
export function extractPortfolioPeriodPnl(
  portfolio: Portfolio | null | undefined,
  periodKey: 'day' | 'week' | 'month' | 'allTime',
): number | null {
  if (!portfolio || !Array.isArray(portfolio)) return null;
  const entry = portfolio.find(([period]) => period === periodKey);
  if (!entry) return null;
  const history = entry[1]?.pnlHistory;
  if (!Array.isArray(history)) return null;
  if (history.length === 0) return 0;

  let latestTs = -Infinity;
  let latestVal: number | null = null;
  for (const point of history) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const ts = toFiniteNumberOrNull(point[0]);
    const val = toFiniteNumberOrNull(point[1]);
    if (ts !== null && val !== null && ts >= latestTs) {
      latestTs = ts;
      latestVal = val;
    }
  }
  return latestVal;
}

/**
 * Resolves the single authoritative numeric PnL (USD) for a wallet under `pnlBasis`:
 * - `activeUPnl`: `snapshot.perpUPnlUsd` from `clearinghouseState` (open Perp + HIP-3 positions)
 * - `7d`: latest `pnlHistory` value from `portfolio` -> `week`
 * - `30d`: latest `pnlHistory` value from `portfolio` -> `month`
 * - `allTime`: latest `pnlHistory` value from `portfolio` -> `allTime`
 */
export function getWalletPnlValue(params: {
  snapshot: WalletSnapshotRecord | null;
  portfolioRecord?: Pick<PortfolioCacheRecord, 'portfolio'> | null;
  pnlBasis: WatchlistPnlBasis;
}): number | null {
  const { snapshot, portfolioRecord, pnlBasis } = params;
  if (pnlBasis === 'activeUPnl') {
    if (!snapshot) return null;
    return toFiniteNumberOrNull(snapshot.perpUPnlUsd);
  }
  const periodKey = pnlBasis === '7d' ? 'week' : pnlBasis === '30d' ? 'month' : 'allTime';
  return extractPortfolioPeriodPnl(portfolioRecord?.portfolio ?? null, periodKey);
}

/**
 * Sums total Perpetual margin used across all active positions in a wallet snapshot.
 */
export function getSnapshotMarginUsedUsd(snapshot: WalletSnapshotRecord | null): number {
  if (!snapshot || !Array.isArray(snapshot.positions) || snapshot.positions.length === 0) {
    return 0;
  }
  let total = 0;
  for (const pos of snapshot.positions) {
    if (Number.isFinite(pos.marginUsedUsd) && pos.marginUsedUsd > 0) {
      total += pos.marginUsedUsd;
    }
  }
  return total;
}

/**
 * Derives the explicit visual status badge distinguishing Perp vs Spot vs Combo vs IDLE.
 */
export function deriveWalletStatusBadge(
  snapshot: Pick<
    WalletSnapshotRecord,
    'positions' | 'perpLongUsd' | 'perpShortUsd' | 'spotNonStableUsd' | 'spotBalances'
  >,
): WalletStatusBadge {
  const hasPerp =
    snapshot.positions.length > 0 || snapshot.perpLongUsd + snapshot.perpShortUsd > 1e-6;
  const hasNonStableSpot =
    snapshot.spotNonStableUsd > 1 ||
    snapshot.spotBalances.some((b) => !b.isStablecoin && b.total > 1e-8 && b.valueUsd > 1);

  if (hasPerp && hasNonStableSpot) return 'PERP+SPOT';
  if (hasPerp) {
    return snapshot.perpLongUsd >= snapshot.perpShortUsd ? 'LONG' : 'SHORT';
  }
  if (hasNonStableSpot) return 'SPOT';
  return 'IDLE';
}

function classifyDirection(netFlowUsd: number): SpotFlowDirection {
  if (netFlowUsd > 1e-9) return 'Akumulasi';
  if (netFlowUsd < -1e-9) return 'Distribusi';
  return 'Netral';
}

export interface WalletTodaySummary {
  /** Calendar date key (`YYYY-MM-DD`, Asia/Jakarta) binding daily metrics to today WIB. */
  dayKeyWib: string;
  todaySummaryDateWib: number;
  spotBuyTodayUsd: number;
  spotSellTodayUsd: number;
  netSpotFlowTodayUsd: number;
  realizedPnlTodayAllUsd: number;
  realizedPnlTodayPerpUsd: number;
  spotFlowByTokenToday: TokenSpotFlow[];
  lastActiveTime: number | null;
}

/**
 * Checks whether a snapshot's daily summary metrics belong strictly to today's WIB calendar day.
 * - If `dayKeyWib` is populated (`YYYY-MM-DD`), it MUST strictly equal `todayKeyWib`.
 * - Otherwise falls back to `todaySummaryDateWib === startOfTodayWibMs` for legacy snapshots.
 * Any snapshot from a previous WIB day automatically yields `false` (daily metrics treated as 0).
 */
export function isSnapshotForTodayWib(
  snap: Pick<WalletSnapshotRecord, 'dayKeyWib' | 'todaySummaryDateWib'> | null | undefined,
  todayKeyWib: string,
  startOfTodayWibMs: number,
): boolean {
  if (!snap) return false;
  if (typeof snap.dayKeyWib === 'string' && snap.dayKeyWib.trim().length > 0) {
    return snap.dayKeyWib.trim() === todayKeyWib;
  }
  return snap.todaySummaryDateWib === startOfTodayWibMs;
}

function accumulateFillIntoSummary(
  fill: StoredFillRecord,
  startOfTodayWibMs: number,
  state: {
    spotBuyTodayUsd: number;
    spotSellTodayUsd: number;
    perpRealizedPnlUsd: number;
    spotRealizedPnlUsd: number;
    lastActiveTime: number | null;
    tokenMap: Map<string, { symbol: string; buyUsd: number; sellUsd: number; fillCount: number }>;
  },
): void {
  if (fill.time < startOfTodayWibMs) return;

  if (state.lastActiveTime === null || fill.time > state.lastActiveTime) {
    state.lastActiveTime = fill.time;
  }

  const closedPnl = Number(fill.closedPnl) || 0;
  const feeUsd = Number.isFinite(fill.feeUsd) ? fill.feeUsd : 0;
  const netRealized = closedPnl - feeUsd;

  if (fill.market === 'PERP') {
    state.perpRealizedPnlUsd += netRealized;
    return;
  }

  if (fill.market === 'SPOT') {
    state.spotRealizedPnlUsd += netRealized;

    const baseSymbol = fill.baseSymbol.trim();
    if (!baseSymbol || isStablecoinSymbol(baseSymbol)) return;

    const notional = Number.isFinite(fill.notionalUsd)
      ? fill.notionalUsd
      : (Number(fill.px) || 0) * (Number(fill.sz) || 0) * (fill.quotePriceUsd || 1);

    const isBuy = fill.dir === 'Buy' || (fill.dir !== 'Sell' && fill.side === 'B');
    const key = baseSymbol.toUpperCase();
    const acc = state.tokenMap.get(key) ?? {
      symbol: baseSymbol,
      buyUsd: 0,
      sellUsd: 0,
      fillCount: 0,
    };

    if (isBuy) {
      acc.buyUsd += notional;
      state.spotBuyTodayUsd += notional;
    } else {
      acc.sellUsd += notional;
      state.spotSellTodayUsd += notional;
    }
    acc.fillCount++;
    state.tokenMap.set(key, acc);
  }
}

function finalizeWalletTodaySummary(
  startOfTodayWibMs: number,
  state: {
    spotBuyTodayUsd: number;
    spotSellTodayUsd: number;
    perpRealizedPnlUsd: number;
    spotRealizedPnlUsd: number;
    lastActiveTime: number | null;
    tokenMap: Map<string, { symbol: string; buyUsd: number; sellUsd: number; fillCount: number }>;
  },
): WalletTodaySummary {
  const spotFlowByTokenToday: TokenSpotFlow[] = Array.from(state.tokenMap.values())
    .map((entry) => {
      const netFlowUsd = entry.buyUsd - entry.sellUsd;
      return {
        symbol: entry.symbol,
        buyUsd: entry.buyUsd,
        sellUsd: entry.sellUsd,
        netFlowUsd,
        direction: classifyDirection(netFlowUsd),
        fillCount: entry.fillCount,
      };
    })
    .sort((a, b) => Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd));

  return {
    dayKeyWib: getWibDayKey(startOfTodayWibMs),
    todaySummaryDateWib: startOfTodayWibMs,
    spotBuyTodayUsd: state.spotBuyTodayUsd,
    spotSellTodayUsd: state.spotSellTodayUsd,
    netSpotFlowTodayUsd: state.spotBuyTodayUsd - state.spotSellTodayUsd,
    realizedPnlTodayAllUsd: state.perpRealizedPnlUsd + state.spotRealizedPnlUsd,
    realizedPnlTodayPerpUsd: state.perpRealizedPnlUsd,
    spotFlowByTokenToday,
    lastActiveTime: state.lastActiveTime,
  };
}

/**
 * Computes lightweight per-wallet today (WIB) summary fields persisted onto `walletSnapshots`
 * so the Aggregation Bar & Sidebar never need to scan the raw `fillsToday` table.
 */
export function computeWalletTodaySummary(
  fills: readonly StoredFillRecord[],
  startOfTodayWibMs: number,
): WalletTodaySummary {
  const state = {
    spotBuyTodayUsd: 0,
    spotSellTodayUsd: 0,
    perpRealizedPnlUsd: 0,
    spotRealizedPnlUsd: 0,
    lastActiveTime: null as number | null,
    tokenMap: new Map<string, { symbol: string; buyUsd: number; sellUsd: number; fillCount: number }>(),
  };

  for (const fill of fills) {
    accumulateFillIntoSummary(fill, startOfTodayWibMs, state);
  }

  return finalizeWalletTodaySummary(startOfTodayWibMs, state);
}

/**
 * Non-blocking chunked version of `computeWalletTodaySummary` yielding every `chunkSize` rows
 * so even a 10,000-fill market maker wallet never freezes the main thread.
 */
export async function computeWalletTodaySummaryChunked(
  fills: readonly StoredFillRecord[],
  startOfTodayWibMs: number,
  options: {
    chunkSize?: number;
    signal?: AbortSignal;
    yieldFn?: () => Promise<void>;
  } = {},
): Promise<WalletTodaySummary> {
  const chunkSize = Math.max(50, options.chunkSize ?? 400);
  const yieldFn = options.yieldFn ?? (() => yieldToMainThread(16, options.signal));

  const state = {
    spotBuyTodayUsd: 0,
    spotSellTodayUsd: 0,
    perpRealizedPnlUsd: 0,
    spotRealizedPnlUsd: 0,
    lastActiveTime: null as number | null,
    tokenMap: new Map<string, { symbol: string; buyUsd: number; sellUsd: number; fillCount: number }>(),
  };

  for (let i = 0; i < fills.length; i++) {
    if (i > 0 && i % chunkSize === 0) {
      throwIfAborted(options.signal);
      await yieldFn();
    }
    accumulateFillIntoSummary(fills[i]!, startOfTodayWibMs, state);
  }

  throwIfAborted(options.signal);
  return finalizeWalletTodaySummary(startOfTodayWibMs, state);
}

/**
 * Recomputes today's lightweight summary for ONE wallet directly from Dexie `[address+time]` index
 * with chunked main-thread yielding.
 */
export async function recomputeWalletTodaySummaryFromDb(
  db: TrackerDatabase,
  address: string,
  startOfTodayWibMs: number,
  options: {
    chunkSize?: number;
    signal?: AbortSignal;
    yieldFn?: () => Promise<void>;
  } = {},
): Promise<WalletTodaySummary> {
  throwIfAborted(options.signal);
  const norm = normalizeWalletAddress(address);
  const walletFills = await db.fillsToday
    .where('[address+time]')
    .between([norm, startOfTodayWibMs], [norm, Number.MAX_SAFE_INTEGER])
    .toArray();
  throwIfAborted(options.signal);
  return computeWalletTodaySummaryChunked(walletFills, startOfTodayWibMs, options);
}

/**
 * Computes live multi-wallet aggregation separating Perp Exposure from Spot Holdings
 * and non-stablecoin Net Spot Flow Today (`>= 00:00:00 WIB`).
 *
 * FAST PATH (default): when `fillsToday` is omitted, aggregates strictly from lightweight
 * pre-computed daily summary fields on `walletSnapshots` (`O(W)` across wallets — NEVER scans
 * tens of thousands of raw `fillsToday` rows on the UI thread!).
 *
 * Strictly excludes `STABLECOIN_SYMBOLS` (while KEEPING `NEURAL` and `USDUC`),
 * as well as `PERP` and `OUTCOME` (`#...`) fills, from Net Spot Flow.
 */
export function computeWatchlistAggregation(params: {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  fillsToday?: readonly StoredFillRecord[];
  nowMs?: number;
  startOfTodayWibMs?: number;
}): WatchlistAggregationResult {
  const { wallets, snapshots, fillsToday, nowMs = Date.now() } = params;
  const startOfTodayWibMs = params.startOfTodayWibMs ?? getStartOfTodayWibMs(nowMs);
  const todayKeyWib = getWibDayKey(startOfTodayWibMs);

  const trackedAddresses = new Set(wallets.map((w) => w.address.toLowerCase()));
  const snapshotMap = new Map<string, WalletSnapshotRecord>();
  for (const snap of snapshots) {
    const addr = snap.address.toLowerCase();
    if (trackedAddresses.has(addr)) {
      snapshotMap.set(addr, snap);
    }
  }

  let perpLongUsd = 0;
  let perpShortUsd = 0;
  let totalPerpUPnlUsd = 0;
  let totalSpotHoldingsUsd = 0;
  let totalSpotStableUsd = 0;
  let totalSpotNonStableUsd = 0;
  let positionsLoadedCount = 0;
  let fillsLoadedCount = 0;
  let incompleteBalanceCount = 0;

  const tokenMap = new Map<
    string,
    { symbol: string; buyUsd: number; sellUsd: number; fillCount: number }
  >();
  let spotBuyTodayUsd = 0;
  let spotSellTodayUsd = 0;

  for (const snap of snapshotMap.values()) {
    positionsLoadedCount++;
    perpLongUsd += Number.isFinite(snap.perpLongUsd) ? snap.perpLongUsd : 0;
    perpShortUsd += Number.isFinite(snap.perpShortUsd) ? snap.perpShortUsd : 0;
    totalPerpUPnlUsd += Number.isFinite(snap.perpUPnlUsd) ? snap.perpUPnlUsd : 0;
    totalSpotHoldingsUsd += Number.isFinite(snap.spotTotalUsd) ? snap.spotTotalUsd : 0;
    totalSpotStableUsd += Number.isFinite(snap.spotStableUsd) ? snap.spotStableUsd : 0;
    totalSpotNonStableUsd += Number.isFinite(snap.spotNonStableUsd) ? snap.spotNonStableUsd : 0;

    if (snap.lastFillSyncedAt !== null) {
      fillsLoadedCount++;
    }
    if (snap.equityCompleteness === 'incomplete' || snap.balanceStatus === 'belum lengkap') {
      incompleteBalanceCount++;
    }

    // Fast O(W) path: aggregate today's spot flow purely from pre-computed snapshot summaries bound to dayKeyWib
    if (fillsToday === undefined && isSnapshotForTodayWib(snap, todayKeyWib, startOfTodayWibMs)) {
      const hasTokenBreakdown = Array.isArray(snap.spotFlowByTokenToday) && snap.spotFlowByTokenToday.length > 0;
      if (hasTokenBreakdown) {
        for (const tok of snap.spotFlowByTokenToday!) {
          const baseSymbol = tok.symbol.trim();
          if (!baseSymbol || isStablecoinSymbol(baseSymbol)) continue;
          const key = baseSymbol.toUpperCase();
          const acc = tokenMap.get(key) ?? {
            symbol: baseSymbol,
            buyUsd: 0,
            sellUsd: 0,
            fillCount: 0,
          };
          acc.buyUsd += tok.buyUsd;
          acc.sellUsd += tok.sellUsd;
          acc.fillCount += tok.fillCount;
          spotBuyTodayUsd += tok.buyUsd;
          spotSellTodayUsd += tok.sellUsd;
          tokenMap.set(key, acc);
        }
      } else {
        const buy = Number.isFinite(snap.spotBuyTodayUsd ?? 0) ? (snap.spotBuyTodayUsd ?? 0) : 0;
        const sell = Number.isFinite(snap.spotSellTodayUsd ?? 0) ? (snap.spotSellTodayUsd ?? 0) : 0;
        spotBuyTodayUsd += buy;
        spotSellTodayUsd += sell;
      }
    }
  }

  const totalPerpExposureUsd = perpLongUsd + perpShortUsd;
  const longPct = totalPerpExposureUsd > 0 ? (perpLongUsd / totalPerpExposureUsd) * 100 : 0;
  const shortPct = totalPerpExposureUsd > 0 ? (perpShortUsd / totalPerpExposureUsd) * 100 : 0;

  // Optional raw-fills path (when explicitly passed by callers/tests)
  if (fillsToday !== undefined) {
    for (const fill of fillsToday) {
      if (fill.time < startOfTodayWibMs) continue;
      if (!trackedAddresses.has(fill.address.toLowerCase())) continue;
      if (fill.market !== 'SPOT') continue;

      const baseSymbol = fill.baseSymbol.trim();
      if (!baseSymbol || isStablecoinSymbol(baseSymbol)) continue;

      const notional = Number.isFinite(fill.notionalUsd)
        ? fill.notionalUsd
        : (Number(fill.px) || 0) * (Number(fill.sz) || 0) * (fill.quotePriceUsd || 1);

      const isBuy = fill.dir === 'Buy' || (fill.dir !== 'Sell' && fill.side === 'B');
      const key = baseSymbol.toUpperCase();
      const acc = tokenMap.get(key) ?? {
        symbol: baseSymbol,
        buyUsd: 0,
        sellUsd: 0,
        fillCount: 0,
      };

      if (isBuy) {
        acc.buyUsd += notional;
        spotBuyTodayUsd += notional;
      } else {
        acc.sellUsd += notional;
        spotSellTodayUsd += notional;
      }
      acc.fillCount++;
      tokenMap.set(key, acc);
    }
  }

  const spotFlowByToken: TokenSpotFlow[] = Array.from(tokenMap.values())
    .map((entry) => {
      const netFlowUsd = entry.buyUsd - entry.sellUsd;
      return {
        symbol: entry.symbol,
        buyUsd: entry.buyUsd,
        sellUsd: entry.sellUsd,
        netFlowUsd,
        direction: classifyDirection(netFlowUsd),
        fillCount: entry.fillCount,
      };
    })
    .sort((a, b) => Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd));

  const netSpotFlowTodayUsd = spotBuyTodayUsd - spotSellTodayUsd;
  const totalWallets = wallets.length;

  let completeness: AggregationCompleteness = 'empty';
  if (totalWallets > 0 && positionsLoadedCount > 0) {
    completeness =
      positionsLoadedCount === totalWallets &&
      fillsLoadedCount === totalWallets &&
      incompleteBalanceCount === 0
        ? 'complete'
        : 'partial';
  }

  return {
    perpLongUsd,
    perpShortUsd,
    totalPerpExposureUsd,
    longPct,
    shortPct,
    totalPerpUPnlUsd,
    perpUPnlIsEstimated: true,
    totalSpotHoldingsUsd,
    totalSpotStableUsd,
    totalSpotNonStableUsd,
    spotBuyTodayUsd,
    spotSellTodayUsd,
    netSpotFlowTodayUsd,
    spotFlowDirection: classifyDirection(netSpotFlowTodayUsd),
    spotFlowByToken,
    totalWallets,
    positionsLoadedCount,
    fillsLoadedCount,
    incompleteBalanceCount,
    completeness,
  };
}

/**
 * Convenience reader that computes watchlist aggregation directly from Dexie tables.
 * Uses pre-computed `walletSnapshots` summaries when populated (avoiding raw `fillsToday` scans).
 */
export async function computeWatchlistAggregationFromDb(
  db: TrackerDatabase,
  options: { nowMs?: number; snapshotSummariesOnly?: boolean } = {},
): Promise<WatchlistAggregationResult> {
  const nowMs = options.nowMs ?? Date.now();
  const startOfTodayWibMs = getStartOfTodayWibMs(nowMs);
  const todayKeyWib = getWibDayKey(startOfTodayWibMs);

  const [wallets, snapshots] = await Promise.all([
    db.wallets.orderBy('sortOrder').toArray(),
    db.walletSnapshots.toArray(),
  ]);

  const hasPrecomputedSummaries =
    options.snapshotSummariesOnly === true ||
    snapshots.some((s) => isSnapshotForTodayWib(s, todayKeyWib, startOfTodayWibMs));

  if (hasPrecomputedSummaries) {
    return computeWatchlistAggregation({
      wallets,
      snapshots,
      nowMs,
      startOfTodayWibMs,
    });
  }

  const fillsToday = await db.fillsToday
    .where('time')
    .aboveOrEqual(startOfTodayWibMs)
    .toArray();

  return computeWatchlistAggregation({
    wallets,
    snapshots,
    fillsToday,
    nowMs,
    startOfTodayWibMs,
  });
}

function hasActivePerp(snapshot: WalletSnapshotRecord | null): boolean {
  if (!snapshot) return false;
  return (
    snapshot.positions.length > 0 ||
    snapshot.perpLongUsd + snapshot.perpShortUsd > 1e-6 ||
    snapshot.statusBadge === 'LONG' ||
    snapshot.statusBadge === 'SHORT' ||
    snapshot.statusBadge === 'PERP+SPOT'
  );
}

function hasNonStableSpot(snapshot: WalletSnapshotRecord | null): boolean {
  if (!snapshot) return false;
  return (
    snapshot.spotNonStableUsd > 1e-6 ||
    snapshot.spotBalances.some((b) => !b.isStablecoin && b.total > 1e-8) ||
    snapshot.statusBadge === 'SPOT' ||
    snapshot.statusBadge === 'PERP+SPOT'
  );
}

/**
 * Searches, filters (`All`, `Pinned`, `Perp Active`, `Spot`, minimum USD equity, PnL profit/loss + optional tag),
 * and sorts (`accountValue`, `uPnl` under `pnlBasis`, `marginUsed`, `lastActive`, `addedAt`) watchlist rows.
 *
 * Guarantees:
 * - Card display (`row.pnlValueUsd`), Profit/Loss filtering, and numeric sorting use the EXACT same `number | null` value.
 * - Positive, zero, and negative numbers sort accurately (`+$5M` -> `+$100K` -> `$0` -> `-$200K` -> `-$2M` for `desc`).
 * - Unloaded / non-finite metrics (`null` / `undefined` / `NaN`) ALWAYS sink to the bottom of their group.
 * - When `pinFirst` is true, Pinned wallets stay grouped on top and are sorted internally by the exact same metric,
 *   followed by Non-Pinned wallets sorted by the same metric.
 */
const MM_TAG_SET = new Set(['mm', 'market maker', 'market-maker', 'marketmaker']);

function hasMarketMakerTag(wallet: Pick<WatchlistWalletRecord, 'tags'>): boolean {
  return wallet.tags.some((t) => MM_TAG_SET.has(t.trim().toLowerCase()));
}

function snapshotMatchesCoinQuery(
  snapshot: WalletSnapshotRecord | null,
  queryLower: string,
): boolean {
  if (!snapshot || !queryLower) return false;
  for (const pos of snapshot.positions) {
    if (
      pos.ticker.toLowerCase().includes(queryLower) ||
      pos.coin.toLowerCase().includes(queryLower) ||
      (pos.hip3Badge?.toLowerCase().includes(queryLower) ?? false)
    ) {
      return true;
    }
  }
  for (const bal of snapshot.spotBalances) {
    if (
      !bal.isStablecoin &&
      bal.total > 1e-8 &&
      bal.symbol.toLowerCase().includes(queryLower)
    ) {
      return true;
    }
  }
  return false;
}

export function filterAndSortWatchlist(
  wallets: readonly WatchlistWalletRecord[],
  snapshotsByAddress: ReadonlyMap<string, WalletSnapshotRecord> | Readonly<Record<string, WalletSnapshotRecord>>,
  options: FilterSortWatchlistOptions = {},
): WatchlistRowWithSnapshot[] {
  const query = (options.query ?? '').trim().toLowerCase();
  const filter = options.filter ?? 'ALL';
  const pinnedOnly = options.pinnedOnly ?? false;
  const excludeMarketMakers = options.excludeMarketMakers ?? false;
  const matchPositionCoins = options.matchPositionCoins ?? true;
  const minEquityUsd =
    typeof options.minEquityUsd === 'number' && Number.isFinite(options.minEquityUsd) && options.minEquityUsd > 0
      ? options.minEquityUsd
      : 0;
  const pnlFilter = options.pnlFilter ?? 'ALL';
  const pnlBasis: WatchlistPnlBasis = options.pnlBasis ?? 'activeUPnl';
  const portfoliosByAddress = options.portfoliosByAddress;
  const tagFilter = options.tag ? options.tag.trim().toLowerCase() : null;
  const categoryIdFilter = options.categoryId ? options.categoryId.trim() : null;
  const sortBy = options.sortBy ?? 'accountValue';
  const sortDirection = options.sortDirection ?? 'desc';
  const pinFirst = options.pinFirst ?? false;

  const getSnap = (address: string): WalletSnapshotRecord | null => {
    const key = address.trim().toLowerCase();
    if (snapshotsByAddress instanceof Map) {
      return snapshotsByAddress.get(key) ?? null;
    }
    return (snapshotsByAddress as Readonly<Record<string, WalletSnapshotRecord>>)[key] ?? null;
  };

  const getPortfolioRecord = (
    address: string,
  ): Pick<PortfolioCacheRecord, 'portfolio'> | null => {
    if (!portfoliosByAddress) return null;
    const key = address.trim().toLowerCase();
    if (portfoliosByAddress instanceof Map) {
      return portfoliosByAddress.get(key) ?? null;
    }
    return (
      (portfoliosByAddress as Readonly<Record<string, Pick<PortfolioCacheRecord, 'portfolio'>>>)[
        key
      ] ?? null
    );
  };

  const rows: WatchlistRowWithSnapshot[] = wallets.map((wallet) => {
    const snapshot = getSnap(wallet.address);
    const portfolioRecord = getPortfolioRecord(wallet.address);
    const pnlValueUsd = getWalletPnlValue({
      snapshot,
      portfolioRecord,
      pnlBasis,
    });
    return {
      wallet,
      snapshot,
      pnlValueUsd,
      pnlBasis,
    };
  });

  const filtered = rows.filter(({ wallet, snapshot, pnlValueUsd }) => {
    if (excludeMarketMakers && hasMarketMakerTag(wallet)) {
      return false;
    }

    if (pinnedOnly && !wallet.pinned) {
      return false;
    }

    if (query) {
      const matchesLabel = wallet.label.toLowerCase().includes(query);
      const matchesAddress = wallet.address.toLowerCase().includes(query);
      const matchesNote = wallet.note.toLowerCase().includes(query);
      const matchesTag = wallet.tags.some((t) => t.toLowerCase().includes(query));
      const matchesCoin = matchPositionCoins && snapshotMatchesCoinQuery(snapshot, query);
      if (!matchesLabel && !matchesAddress && !matchesNote && !matchesTag && !matchesCoin) {
        return false;
      }
    }

    if (tagFilter) {
      if (!wallet.tags.some((t) => t.toLowerCase() === tagFilter)) {
        return false;
      }
    }

    if (categoryIdFilter) {
      if (!Array.isArray(wallet.categoryIds) || !wallet.categoryIds.includes(categoryIdFilter)) {
        return false;
      }
    }

    if (minEquityUsd > 0) {
      const eq = snapshot ? toFiniteNumberOrNull(snapshot.accountValueUsd) : null;
      if (eq === null || eq < minEquityUsd) {
        return false;
      }
    }

    if (pnlFilter === 'PROFIT') {
      if (pnlValueUsd === null || pnlValueUsd <= 1e-6) {
        return false;
      }
    } else if (pnlFilter === 'LOSS') {
      if (pnlValueUsd === null || pnlValueUsd >= -1e-6) {
        return false;
      }
    }

    switch (filter) {
      case 'PINNED':
        return wallet.pinned;
      case 'PERP_ACTIVE':
      case 'PERP':
        return hasActivePerp(snapshot);
      case 'SPOT':
        return hasNonStableSpot(snapshot);
      case 'ALL':
      default:
        return true;
    }
  });

  const dirMultiplier = sortDirection === 'asc' ? 1 : -1;

  const getMetric = (row: WatchlistRowWithSnapshot): number | null => {
    switch (sortBy) {
      case 'accountValue':
        return row.snapshot ? toFiniteNumberOrNull(row.snapshot.accountValueUsd) : null;
      case 'uPnl':
        return row.pnlValueUsd;
      case 'marginUsed':
        return row.snapshot ? toFiniteNumberOrNull(getSnapshotMarginUsedUsd(row.snapshot)) : null;
      case 'lastActive':
        return toFiniteNumberOrNull(row.snapshot?.lastActiveTime);
      case 'addedAt':
        return toFiniteNumberOrNull(row.wallet.addedAt);
    }
  };

  return filtered.sort((a, b) => {
    if (pinFirst && a.wallet.pinned !== b.wallet.pinned) {
      return a.wallet.pinned ? -1 : 1;
    }

    const valA = getMetric(a);
    const valB = getMetric(b);

    // Keep wallets without loaded/finite metric at the bottom of their group regardless of asc/desc
    if (valA === null && valB === null) {
      return a.wallet.sortOrder - b.wallet.sortOrder;
    }
    if (valA === null) return 1;
    if (valB === null) return -1;

    if (valA !== valB) {
      return valA < valB ? -1 * dirMultiplier : 1 * dirMultiplier;
    }

    return a.wallet.sortOrder - b.wallet.sortOrder;
  });
}
