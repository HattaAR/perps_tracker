import { isStablecoinSymbol } from '../constants/stablecoins';
import type { RawFill } from '../schemas/hyperliquidApi';
import { getStartOfTodayWibMs } from '../utils/timeWib';
import { throwIfAborted, yieldToMainThread } from '../utils/yieldMainThread';
import {
  resolveCoinDisplay,
  resolveTokenUsdPrice,
  resolveTokenUsdPriceBySymbol,
  type MarketKind,
  type ResolvedCoin,
  type SpotMetaLookup,
} from './spotMeta';

export const HYPERLIQUID_FILLS_PAGE_LIMIT = 2000;
export const DEFAULT_MAX_FILL_PAGES = 5;
export const DEFAULT_MIN_NOTIONAL_USD = 1000;
export const FUNDING_EXCLUDED_DISCLOSURE = 'Belum termasuk funding';

export interface SequencedFill extends RawFill {
  /** Monotonic sequence capturing original response order (NEVER derived from `tid`). */
  responseSeq?: number;
}

export interface PaginatedFillsResult {
  fills: SequencedFill[];
  pagesFetched: number;
  hitResponseCap: boolean;
  hitMaxPages: boolean;
  hitSameMsOverflow: boolean;
  stoppedByLoopGuard: boolean;
}

export interface FeeConversionResult {
  feeUsd: number;
  unpriced: boolean;
  feeToken: string;
  rawFee: number;
}

export interface EnrichedFill {
  raw: SequencedFill;
  resolved: ResolvedCoin;
  market: MarketKind;
  px: number;
  sz: number;
  quotePriceUsd: number;
  notionalUsd: number;
  closedPnlUsd: number;
  feeUsd: number;
  feeUnpriced: boolean;
  netRealizedPnlUsd: number;
}

export type RealizedPnlScope = 'ALL' | 'PERP_ONLY';

export interface RealizedPnlTodayResult {
  scope: RealizedPnlScope;
  startOfTodayWibMs: number;
  selectedRealizedPnlUsd: number;
  allRealizedPnlUsd: number;
  perpRealizedPnlUsd: number;
  spotRealizedPnlUsd: number;
  outcomeRealizedPnlUsd: number;
  perpClosedPnlUsd: number;
  spotClosedPnlUsd: number;
  perpFeeUsd: number;
  spotFeeUsd: number;
  totalFeeUsd: number;
  unpricedFeeCount: number;
  fillCount: number;
  disclosure: typeof FUNDING_EXCLUDED_DISCLOSURE;
}

export interface GroupedOidFill {
  groupKey: string;
  oid: number;
  coin: string;
  resolved: ResolvedCoin;
  market: MarketKind;
  isFlip: boolean;
  displayDir: string;
  totalSz: number;
  totalNotionalUsd: number;
  avgPx: number;
  totalClosedPnlUsd: number;
  totalFeeUsd: number;
  netRealizedPnlUsd: number;
  feeUnpriced: boolean;
  earliestTime: number;
  latestTime: number;
  fillCount: number;
  rawFills: EnrichedFill[];
}

export type SpotFlowDirection = 'Akumulasi' | 'Distribusi' | 'Netral';

export interface TokenSpotFlow {
  symbol: string;
  buyUsd: number;
  sellUsd: number;
  netFlowUsd: number;
  direction: SpotFlowDirection;
  fillCount: number;
}

export interface NetSpotFlowSummary {
  totalBuyUsd: number;
  totalSellUsd: number;
  totalNetFlowUsd: number;
  direction: SpotFlowDirection;
  byToken: TokenSpotFlow[];
}

/**
 * Composite deduplication key consistent with Dexie PK `[address+coin+tid]`.
 */
export function getFillDedupeKey(fill: Pick<RawFill, 'coin' | 'tid'>): string {
  return `${fill.coin}:${fill.tid}`;
}

function getFillDelta(fill: Pick<RawFill, 'side' | 'sz'>): number {
  const sz = Number(fill.sz) || 0;
  return fill.side === 'B' ? sz : -sz;
}

/**
 * Reconstructs execution order for fills of a single coin sharing an identical millisecond
 * using `startPosition` continuity chain (`prev.startPosition + prevDelta === next.startPosition`),
 * falling back to `responseSeq` / original index order.
 *
 * NEVER sorts by `tid` (live verification showed ~50% `tid` inversions within identical ms).
 */
function orderSameTimestampCoinFills(
  entries: ReadonlyArray<{ fill: SequencedFill; originalIdx: number }>,
  expectedStartPosition?: number,
): Array<{ fill: SequencedFill; originalIdx: number }> {
  if (entries.length <= 1) {
    return [...entries];
  }

  // If every fill already carries an explicit responseSeq, preserve original response order.
  if (entries.every((e) => e.fill.responseSeq !== undefined)) {
    return [...entries].sort((a, b) => a.fill.responseSeq! - b.fill.responseSeq!);
  }

  const TOLERANCE = 1e-8;
  const parsed = entries.map((e) => {
    const startPos = Number(e.fill.startPosition);
    const delta = getFillDelta(e.fill);
    return {
      entry: e,
      startPos,
      endPos: startPos + delta,
      valid: Number.isFinite(startPos) && Number.isFinite(delta) && Math.abs(delta) > 0,
    };
  });

  if (!parsed.every((p) => p.valid)) {
    return [...entries].sort((a, b) => a.originalIdx - b.originalIdx);
  }

  const used = new Set<number>();
  const chain: Array<{ fill: SequencedFill; originalIdx: number }> = [];

  const findStartIdx = (): number => {
    // 1. Prefer node whose startPos matches prior timestamp's ending position
    if (expectedStartPosition !== undefined && Number.isFinite(expectedStartPosition)) {
      const idx = parsed.findIndex(
        (p, i) => !used.has(i) && Math.abs(p.startPos - expectedStartPosition) <= TOLERANCE,
      );
      if (idx !== -1) return idx;
    }

    // 2. Otherwise pick a node whose startPos is not equal to any other unused node's endPos
    const headIdx = parsed.findIndex((candidate, i) => {
      if (used.has(i)) return false;
      return !parsed.some(
        (other, j) =>
          j !== i && !used.has(j) && Math.abs(other.endPos - candidate.startPos) <= TOLERANCE,
      );
    });
    if (headIdx !== -1) return headIdx;

    // 3. Fallback: first unused in original order
    return parsed.findIndex((_, i) => !used.has(i));
  };

  while (chain.length < parsed.length) {
    const startIdx = findStartIdx();
    if (startIdx === -1) break;

    let currentIdx = startIdx;
    while (currentIdx !== -1) {
      used.add(currentIdx);
      const current = parsed[currentIdx]!;
      chain.push(current.entry);

      const nextIdx = parsed.findIndex(
        (candidate, j) =>
          !used.has(j) && Math.abs(candidate.startPos - current.endPos) <= TOLERANCE,
      );
      currentIdx = nextIdx;
    }
  }

  return chain;
}

/**
 * Orders fills chronologically ascending (`oldest -> newest`) WITHOUT EVER sorting by `tid`.
 * - For `sourceOrder === 'descending'` (e.g. `userFills`), reverses array order first.
 * - Preserves original array order / `responseSeq`, and resolves identical-millisecond ties
 *   per coin using `startPosition` continuity when fills lack `responseSeq`.
 */
export function orderFillsChronologically(
  fills: readonly SequencedFill[],
  sourceOrder: 'ascending' | 'descending' = 'ascending',
): SequencedFill[] {
  if (fills.length <= 1) {
    return [...fills];
  }

  const base = sourceOrder === 'descending' ? [...fills].reverse() : [...fills];
  const indexed = base.map((fill, originalIdx) => ({ fill, originalIdx }));

  // Only trust responseSeq directly when fills are already in ascending response order
  const allHaveResponseSeq =
    sourceOrder === 'ascending' && indexed.every((e) => e.fill.responseSeq !== undefined);

  // Group strictly by distinct timestamps ascending
  const byTime = new Map<number, Array<{ fill: SequencedFill; originalIdx: number }>>();
  for (const item of indexed) {
    const bucket = byTime.get(item.fill.time);
    if (bucket) {
      bucket.push(item);
    } else {
      byTime.set(item.fill.time, [item]);
    }
  }

  const sortedTimes = Array.from(byTime.keys()).sort((a, b) => a - b);
  const lastEndPosByCoin = new Map<string, number>();
  const result: SequencedFill[] = [];

  for (const ts of sortedTimes) {
    const bucket = byTime.get(ts)!;
    if (bucket.length === 1) {
      const single = bucket[0]!.fill;
      result.push(single);
      const endPos = Number(single.startPosition) + getFillDelta(single);
      if (Number.isFinite(endPos)) {
        lastEndPosByCoin.set(single.coin, endPos);
      }
      continue;
    }

    if (allHaveResponseSeq) {
      bucket.sort((a, b) => a.fill.responseSeq! - b.fill.responseSeq!);
      for (const item of bucket) {
        result.push(item.fill);
        const endPos = Number(item.fill.startPosition) + getFillDelta(item.fill);
        if (Number.isFinite(endPos)) {
          lastEndPosByCoin.set(item.fill.coin, endPos);
        }
      }
      continue;
    }

    // Separate per coin while keeping first-appearance coin order within this millisecond
    const coinOrder: string[] = [];
    const perCoin = new Map<string, Array<{ fill: SequencedFill; originalIdx: number }>>();
    for (const item of bucket) {
      const list = perCoin.get(item.fill.coin);
      if (list) {
        list.push(item);
      } else {
        coinOrder.push(item.fill.coin);
        perCoin.set(item.fill.coin, [item]);
      }
    }

    for (const coin of coinOrder) {
      const coinEntries = perCoin.get(coin)!;
      const ordered = orderSameTimestampCoinFills(coinEntries, lastEndPosByCoin.get(coin));
      for (const item of ordered) {
        result.push(item.fill);
        const endPos = Number(item.fill.startPosition) + getFillDelta(item.fill);
        if (Number.isFinite(endPos)) {
          lastEndPosByCoin.set(coin, endPos);
        }
      }
    }
  }

  return result;
}

/**
 * Forward-inclusive pagination for `userFillsByTime` per tech-spec.md section 4.4:
 * - Cursor advances to `lastFill.time` inclusively (NO `±1 ms` shift!)
 * - Deduplicates via composite `(coin, tid)` key
 * - Preserves original array execution order via `responseSeq` (NEVER sorts by `tid`)
 * - Anti-infinite-loop guards: stops on `newUniqueCount === 0`, same-ms 2,000-item overflow,
 *   backward cursor, or `maxPages` (default 5 = 10,000 fills API retention).
 */
export async function fetchUserFillsByTimePaginated(
  fetchPage: (params: {
    startTime: number;
    endTime?: number;
    aggregateByTime: false;
    signal?: AbortSignal;
  }) => Promise<RawFill[]>,
  options: {
    startTime: number;
    endTime?: number;
    maxPages?: number;
    pageLimit?: number;
    signal?: AbortSignal;
    /** Optional yield hook called between pages & large dedupe chunks to keep UI responsive. */
    yieldFn?: () => Promise<void>;
    dedupeChunkSize?: number;
  },
): Promise<PaginatedFillsResult> {
  const maxPages = options.maxPages ?? DEFAULT_MAX_FILL_PAGES;
  const pageLimit = options.pageLimit ?? HYPERLIQUID_FILLS_PAGE_LIMIT;
  const dedupeChunkSize = Math.max(100, options.dedupeChunkSize ?? 500);

  let cursorStart = options.startTime;
  const seenKeys = new Set<string>();
  const fills: SequencedFill[] = [];
  let nextSeq = 0;

  let pagesFetched = 0;
  let hitResponseCap = false;
  let hitMaxPages = false;
  let hitSameMsOverflow = false;
  let stoppedByLoopGuard = false;

  for (let page = 1; page <= maxPages; page++) {
    throwIfAborted(options.signal);

    const batch = await fetchPage({
      startTime: cursorStart,
      endTime: options.endTime,
      aggregateByTime: false,
      signal: options.signal,
    });
    throwIfAborted(options.signal);
    pagesFetched = page;

    let newUniqueCount = 0;
    for (let i = 0; i < batch.length; i++) {
      if (options.yieldFn && i > 0 && i % dedupeChunkSize === 0) {
        throwIfAborted(options.signal);
        await options.yieldFn();
      }
      const fill = batch[i]!;
      const key = getFillDedupeKey(fill);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        fills.push({ ...fill, responseSeq: nextSeq++ });
        newUniqueCount++;
      }
    }

    if (batch.length < pageLimit) {
      break;
    }

    hitResponseCap = true;
    const firstFill = batch[0];
    const lastFill = batch[batch.length - 1];
    if (!firstFill || !lastFill) {
      break;
    }

    if (firstFill.time === lastFill.time) {
      hitSameMsOverflow = true;
      stoppedByLoopGuard = true;
      break;
    }

    const nextStart = lastFill.time;
    if (newUniqueCount === 0 || nextStart < cursorStart) {
      stoppedByLoopGuard = true;
      break;
    }

    if (page >= maxPages) {
      hitMaxPages = true;
      break;
    }

    // Advance inclusively (no +1ms!) so remaining fills at `lastFill.time` are never dropped.
    cursorStart = nextStart;

    if (options.yieldFn) {
      await options.yieldFn();
    } else if (options.signal) {
      await yieldToMainThread(0, options.signal);
    }
  }

  return {
    fills,
    pagesFetched,
    hitResponseCap,
    hitMaxPages,
    hitSameMsOverflow,
    stoppedByLoopGuard,
  };
}

/**
 * Resolves the USD price of a fill's quote asset:
 * - Perp & Outcome are quoted in USD/USDC -> `1`
 * - Spot pair quoted in USDC / stablecoin -> `1`
 * - Spot pair quoted in non-stablecoin (e.g. `TOKEN/HYPE`) -> `resolveTokenUsdPrice(quote.index)`
 */
export function getFillQuotePriceUsd(
  fill: Pick<RawFill, 'coin'>,
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
): number {
  const resolved = resolveCoinDisplay(fill.coin, spotLookup);
  if (resolved.market !== 'SPOT') {
    return 1;
  }
  if (!resolved.quoteToken) {
    if (resolved.quoteSymbol && !isStablecoinSymbol(resolved.quoteSymbol)) {
      return resolveTokenUsdPriceBySymbol(resolved.quoteSymbol, spotLookup, allMids).priceUsd;
    }
    return 1;
  }
  if (isStablecoinSymbol(resolved.quoteToken.name)) {
    return 1;
  }
  return resolveTokenUsdPrice(resolved.quoteToken.index, spotLookup, allMids).priceUsd;
}

/**
 * Converts fill `fee` from `feeToken` to USD while strictly preserving negative maker rebates.
 */
export function convertFeeToUsd(
  fill: Pick<RawFill, 'coin' | 'px' | 'fee' | 'feeToken'>,
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
): FeeConversionResult {
  const rawFee = Number(fill.fee || 0);
  const feeToken = (fill.feeToken || 'USDC').trim().toUpperCase();

  if (!Number.isFinite(rawFee) || rawFee === 0) {
    return { feeUsd: 0, unpriced: false, feeToken, rawFee: 0 };
  }

  if (isStablecoinSymbol(feeToken)) {
    return { feeUsd: rawFee, unpriced: false, feeToken, rawFee };
  }

  const resolved = resolveCoinDisplay(fill.coin, spotLookup);
  const quotePriceUsd = getFillQuotePriceUsd(fill, spotLookup, allMids);
  const px = Number(fill.px);

  // Priority 1: feeToken == base token -> use execution price in USD (`fill.px * quotePriceUsd`)
  if (
    resolved.baseSymbol.toUpperCase() === feeToken &&
    Number.isFinite(px) &&
    px > 0 &&
    quotePriceUsd > 0
  ) {
    return {
      feeUsd: rawFee * px * quotePriceUsd,
      unpriced: false,
      feeToken,
      rawFee,
    };
  }

  // Priority 2: feeToken == quote token (for non-stablecoin quoted Spot pairs)
  if (
    resolved.quoteToken &&
    resolved.quoteToken.name.toUpperCase() === feeToken &&
    quotePriceUsd > 0
  ) {
    return {
      feeUsd: rawFee * quotePriceUsd,
      unpriced: false,
      feeToken,
      rawFee,
    };
  }

  // Priority 3: resolve token USD price via spotMeta + allMids
  const resolvedFeeToken = resolveTokenUsdPriceBySymbol(feeToken, spotLookup, allMids);
  if (!resolvedFeeToken.unpriced && resolvedFeeToken.priceUsd > 0) {
    return {
      feeUsd: rawFee * resolvedFeeToken.priceUsd,
      unpriced: false,
      feeToken,
      rawFee,
    };
  }

  return { feeUsd: 0, unpriced: true, feeToken, rawFee };
}

export function enrichFill(
  fill: SequencedFill,
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
): EnrichedFill {
  const resolved = resolveCoinDisplay(fill.coin, spotLookup);
  const px = Number(fill.px) || 0;
  const sz = Number(fill.sz) || 0;
  const quotePriceUsd = getFillQuotePriceUsd(fill, spotLookup, allMids);
  const notionalUsd = px * sz * quotePriceUsd;
  const closedPnlUsd = Number(fill.closedPnl) || 0;
  const feeRes = convertFeeToUsd(fill, spotLookup, allMids);
  const netRealizedPnlUsd = closedPnlUsd - feeRes.feeUsd;

  return {
    raw: fill,
    resolved,
    market: resolved.market,
    px,
    sz,
    quotePriceUsd,
    notionalUsd,
    closedPnlUsd,
    feeUsd: feeRes.feeUsd,
    feeUnpriced: feeRes.unpriced,
    netRealizedPnlUsd,
  };
}

/**
 * Calculates Realized PnL Today (`>= 00:00:00 WIB`) using `Σ(closedPnl - feeUsd)`
 * for Perp + Spot, with breakdown & toggle support (`ALL` vs `PERP_ONLY`).
 * Outcome (`#...`) fills are tracked separately and excluded from Perp + Spot KPI.
 */
export function calculateRealizedPnlToday(
  fills: readonly SequencedFill[],
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
  options: {
    nowMs?: number;
    startOfTodayWibMs?: number;
    scope?: RealizedPnlScope;
  } = {},
): RealizedPnlTodayResult {
  const startOfTodayWibMs = options.startOfTodayWibMs ?? getStartOfTodayWibMs(options.nowMs);
  const scope: RealizedPnlScope = options.scope ?? 'ALL';

  let perpClosedPnlUsd = 0;
  let spotClosedPnlUsd = 0;
  let perpFeeUsd = 0;
  let spotFeeUsd = 0;
  let outcomeRealizedPnlUsd = 0;
  let unpricedFeeCount = 0;
  let perpCount = 0;
  let spotCount = 0;

  for (const fill of fills) {
    if (fill.time < startOfTodayWibMs) continue;
    const enriched = enrichFill(fill, spotLookup, allMids);

    if (enriched.market === 'PERP') {
      perpClosedPnlUsd += enriched.closedPnlUsd;
      perpFeeUsd += enriched.feeUsd;
      if (enriched.feeUnpriced) unpricedFeeCount++;
      perpCount++;
    } else if (enriched.market === 'SPOT') {
      spotClosedPnlUsd += enriched.closedPnlUsd;
      spotFeeUsd += enriched.feeUsd;
      if (enriched.feeUnpriced) unpricedFeeCount++;
      spotCount++;
    } else {
      outcomeRealizedPnlUsd += enriched.netRealizedPnlUsd;
    }
  }

  const perpRealizedPnlUsd = perpClosedPnlUsd - perpFeeUsd;
  const spotRealizedPnlUsd = spotClosedPnlUsd - spotFeeUsd;
  const allRealizedPnlUsd = perpRealizedPnlUsd + spotRealizedPnlUsd;

  return {
    scope,
    startOfTodayWibMs,
    selectedRealizedPnlUsd: scope === 'PERP_ONLY' ? perpRealizedPnlUsd : allRealizedPnlUsd,
    allRealizedPnlUsd,
    perpRealizedPnlUsd,
    spotRealizedPnlUsd,
    outcomeRealizedPnlUsd,
    perpClosedPnlUsd,
    spotClosedPnlUsd,
    perpFeeUsd,
    spotFeeUsd,
    totalFeeUsd: scope === 'PERP_ONLY' ? perpFeeUsd : perpFeeUsd + spotFeeUsd,
    unpricedFeeCount,
    fillCount: scope === 'PERP_ONLY' ? perpCount : perpCount + spotCount,
    disclosure: FUNDING_EXCLUDED_DISCLOSURE,
  };
}

function detectGroupDirection(
  rawFills: readonly EnrichedFill[],
  market: MarketKind,
): { isFlip: boolean; displayDir: string } {
  if (market === 'SPOT') {
    const first = rawFills[0]!;
    const isBuy = first.raw.dir === 'Buy' || (first.raw.dir !== 'Sell' && first.raw.side === 'B');
    return { isFlip: false, displayDir: isBuy ? 'SPOT BUY' : 'SPOT SELL' };
  }

  if (market === 'OUTCOME') {
    return { isFlip: false, displayDir: rawFills[0]?.raw.dir || 'OUTCOME' };
  }

  // Perp: detect explicit flip string or combined Close + Open opposite fills in same oid
  let hasCloseLong = false;
  let hasOpenShort = false;
  let hasCloseShort = false;
  let hasOpenLong = false;

  for (const item of rawFills) {
    const dir = item.raw.dir;
    if (dir === 'Long > Short' || dir === 'Short > Long') {
      return { isFlip: true, displayDir: dir };
    }
    if (dir === 'Close Long') hasCloseLong = true;
    if (dir === 'Open Short') hasOpenShort = true;
    if (dir === 'Close Short') hasCloseShort = true;
    if (dir === 'Open Long') hasOpenLong = true;
  }

  if (hasCloseLong && hasOpenShort) {
    return { isFlip: true, displayDir: 'Long > Short' };
  }
  if (hasCloseShort && hasOpenLong) {
    return { isFlip: true, displayDir: 'Short > Long' };
  }

  return { isFlip: false, displayDir: rawFills[rawFills.length - 1]?.raw.dir || '' };
}

/**
 * Groups raw fills by `oid` FIRST (calculating weighted average price, summed size,
 * summed USD notional, summed closedPnl, summed feeUsd, and flip detection), and ONLY
 * THEN applies the `minNotionalUsd` filter (default `$1,000`).
 */
export function groupFillsByOid(
  fills: readonly SequencedFill[],
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
  options: {
    walletAddress?: string;
    minNotionalUsd?: number;
    marketFilter?: 'ALL' | MarketKind;
    startOfTodayWibMs?: number;
  } = {},
): GroupedOidFill[] {
  const walletPrefix = (options.walletAddress ?? '').trim().toLowerCase();
  const minNotionalUsd = options.minNotionalUsd ?? DEFAULT_MIN_NOTIONAL_USD;
  const marketFilter = options.marketFilter ?? 'ALL';
  const startFilter = options.startOfTodayWibMs;

  const groups = new Map<string, EnrichedFill[]>();

  for (const fill of fills) {
    if (startFilter !== undefined && fill.time < startFilter) continue;
    const enriched = enrichFill(fill, spotLookup, allMids);
    const hasValidOid = Number.isFinite(fill.oid) && fill.oid > 0;
    const key = hasValidOid
      ? `${walletPrefix}:${fill.oid}`
      : `${walletPrefix}:tid:${fill.coin}:${fill.tid}`;

    const existing = groups.get(key);
    if (existing) {
      existing.push(enriched);
    } else {
      groups.set(key, [enriched]);
    }
  }

  const aggregated: GroupedOidFill[] = [];

  for (const [groupKey, rawFills] of groups.entries()) {
    const first = rawFills[0]!;
    let totalSz = 0;
    let weightedPxSum = 0;
    let totalNotionalUsd = 0;
    let totalClosedPnlUsd = 0;
    let totalFeeUsd = 0;
    let feeUnpriced = false;
    let earliestTime = first.raw.time;
    let latestTime = first.raw.time;

    for (const item of rawFills) {
      totalSz += item.sz;
      weightedPxSum += item.px * item.sz;
      totalNotionalUsd += item.notionalUsd;
      totalClosedPnlUsd += item.closedPnlUsd;
      totalFeeUsd += item.feeUsd;
      if (item.feeUnpriced) feeUnpriced = true;
      if (item.raw.time < earliestTime) earliestTime = item.raw.time;
      if (item.raw.time > latestTime) latestTime = item.raw.time;
    }

    const avgPx = totalSz > 0 ? weightedPxSum / totalSz : 0;
    const { isFlip, displayDir } = detectGroupDirection(rawFills, first.market);

    aggregated.push({
      groupKey,
      oid: first.raw.oid,
      coin: first.raw.coin,
      resolved: first.resolved,
      market: first.market,
      isFlip,
      displayDir,
      totalSz,
      totalNotionalUsd,
      avgPx,
      totalClosedPnlUsd,
      totalFeeUsd,
      netRealizedPnlUsd: totalClosedPnlUsd - totalFeeUsd,
      feeUnpriced,
      earliestTime,
      latestTime,
      fillCount: rawFills.length,
      rawFills,
    });
  }

  // Apply market filter and minimum notional filter ONLY AFTER grouping by oid
  return aggregated
    .filter((group) => {
      if (marketFilter !== 'ALL' && group.market !== marketFilter) return false;
      return group.totalNotionalUsd >= minNotionalUsd;
    })
    .sort((a, b) => b.latestTime - a.latestTime);
}

function classifySpotFlowDirection(netFlowUsd: number): SpotFlowDirection {
  if (netFlowUsd > 0) return 'Akumulasi';
  if (netFlowUsd < 0) return 'Distribusi';
  return 'Netral';
}

/**
 * Calculates Net Spot Flow Today (`>= 00:00:00 WIB`) strictly for non-stablecoin SPOT tokens.
 * - Excludes `STABLECOIN_SYMBOLS` (while keeping `NEURAL` and `USDUC`).
 * - Excludes `PERP` and `OUTCOME` (`#...`) markets.
 */
export function calculateNetSpotFlowToday(
  fills: readonly SequencedFill[],
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
  options: {
    nowMs?: number;
    startOfTodayWibMs?: number;
  } = {},
): NetSpotFlowSummary {
  const startOfTodayWibMs = options.startOfTodayWibMs ?? getStartOfTodayWibMs(options.nowMs);
  const perToken = new Map<
    string,
    { symbol: string; buyUsd: number; sellUsd: number; fillCount: number }
  >();

  let totalBuyUsd = 0;
  let totalSellUsd = 0;

  for (const fill of fills) {
    if (fill.time < startOfTodayWibMs) continue;
    const enriched = enrichFill(fill, spotLookup, allMids);
    if (enriched.market !== 'SPOT') continue;

    const baseSymbol = enriched.resolved.baseSymbol;
    if (isStablecoinSymbol(baseSymbol)) continue;

    const isBuy = fill.dir === 'Buy' || (fill.dir !== 'Sell' && fill.side === 'B');
    const key = baseSymbol.toUpperCase();
    const acc = perToken.get(key) ?? {
      symbol: baseSymbol,
      buyUsd: 0,
      sellUsd: 0,
      fillCount: 0,
    };

    if (isBuy) {
      acc.buyUsd += enriched.notionalUsd;
      totalBuyUsd += enriched.notionalUsd;
    } else {
      acc.sellUsd += enriched.notionalUsd;
      totalSellUsd += enriched.notionalUsd;
    }
    acc.fillCount++;
    perToken.set(key, acc);
  }

  const byToken: TokenSpotFlow[] = Array.from(perToken.values())
    .map((entry) => {
      const netFlowUsd = entry.buyUsd - entry.sellUsd;
      return {
        symbol: entry.symbol,
        buyUsd: entry.buyUsd,
        sellUsd: entry.sellUsd,
        netFlowUsd,
        direction: classifySpotFlowDirection(netFlowUsd),
        fillCount: entry.fillCount,
      };
    })
    .sort((a, b) => Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd));

  const totalNetFlowUsd = totalBuyUsd - totalSellUsd;

  return {
    totalBuyUsd,
    totalSellUsd,
    totalNetFlowUsd,
    direction: classifySpotFlowDirection(totalNetFlowUsd),
    byToken,
  };
}
