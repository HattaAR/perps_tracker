import type {
  ClearinghouseState,
  RawPerpPosition,
} from '../schemas/hyperliquidApi';
import type { DataService } from '../services/dataService';
import { formatPositionDuration } from '../utils/timeWib';
import {
  DEFAULT_MAX_FILL_PAGES,
  fetchUserFillsByTimePaginated,
  getFillDedupeKey,
  HYPERLIQUID_FILLS_PAGE_LIMIT,
  orderFillsChronologically,
  type SequencedFill,
} from './fills';
import { resolveCoinDisplay } from './spotMeta';

export const POSITION_OPEN_UNKNOWN_LABEL = 'Tidak diketahui';
export const EMPTY_DISPLAY_FALLBACK = '—';

export type PositionDirection = 'LONG' | 'SHORT';
export type LiqRiskLevel = 'LOW' | 'MED' | 'HIGH' | 'NONE';

export interface LiquidationMetrics {
  liquidationPx: number | null;
  liquidationPxDisplay: string;
  distancePct: number | null;
  distanceDisplay: string;
  risk: LiqRiskLevel;
  riskLabel: 'Low' | 'Med' | 'High' | '—';
}

export interface ParsedPerpPosition {
  coin: string;
  ticker: string;
  dex: string;
  isHip3: boolean;
  hip3Badge: string | null;
  direction: PositionDirection;
  szi: number;
  absSize: number;
  entryPx: number;
  snapshotMarkPx: number;
  markPx: number;
  positionValueUsd: number;
  unrealizedPnlUsd: number;
  roePct: number;
  marginUsedUsd: number;
  leverageType: string;
  leverageValue: number;
  /** Net cumulative funding since position opened in USD (+ received, - paid). Derived from `-cumFunding.sinceOpen`. */
  fundingSinceOpenUsd?: number | null;
  isEstimated: boolean;
  liquidation: LiquidationMetrics;
}

export interface PositionOpenResult {
  status: 'known' | 'unknown';
  openedAt: number | null;
  displayText: string | null;
  durationDisplay: string;
  openingFill: SequencedFill | null;
}

export interface PositionOpenCacheEntry {
  coin: string;
  openedAt: number | null;
  direction: 1 | -1;
  lastValidatedFillTime: number;
  status: 'known' | 'unknown';
}

const ZERO_EPSILON = 1e-12;

function signOf(value: number): -1 | 0 | 1 {
  if (Math.abs(value) < ZERO_EPSILON) return 0;
  return value > 0 ? 1 : -1;
}

function toFiniteNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Calculates snapshot mark price strictly from `positionValue / |szi|`.
 */
export function calculateSnapshotMarkPx(positionValue: string | number, szi: string | number): number {
  const absSzi = Math.abs(toFiniteNumber(szi));
  if (absSzi < ZERO_EPSILON) return 0;
  return toFiniteNumber(positionValue) / absSzi;
}

/**
 * Computes liquidation distance & `Liq. Risk` badge (`Low >= 10%`, `Med 5%–<10%`, `High < 5%`)
 * with strict `—` fallback when `liquidationPx` is null, empty, or `<= 0`.
 */
export function calculateLiquidationMetrics(params: {
  szi: number;
  markPx: number;
  liquidationPxRaw: string | number | null | undefined;
}): LiquidationMetrics {
  const { szi, markPx, liquidationPxRaw } = params;

  const parsedLiq =
    liquidationPxRaw === null || liquidationPxRaw === undefined || liquidationPxRaw === ''
      ? null
      : Number(liquidationPxRaw);

  const liquidationPx =
    parsedLiq !== null && Number.isFinite(parsedLiq) && parsedLiq > 0 ? parsedLiq : null;

  if (liquidationPx === null || !Number.isFinite(markPx) || markPx <= 0 || Math.abs(szi) < ZERO_EPSILON) {
    return {
      liquidationPx: null,
      liquidationPxDisplay: EMPTY_DISPLAY_FALLBACK,
      distancePct: null,
      distanceDisplay: EMPTY_DISPLAY_FALLBACK,
      risk: 'NONE',
      riskLabel: EMPTY_DISPLAY_FALLBACK,
    };
  }

  let distancePct: number;
  if (szi > 0) {
    distancePct = markPx <= liquidationPx ? 0 : ((markPx - liquidationPx) / markPx) * 100;
  } else {
    distancePct = markPx >= liquidationPx ? 0 : ((liquidationPx - markPx) / markPx) * 100;
  }

  let risk: LiqRiskLevel;
  let riskLabel: 'Low' | 'Med' | 'High';
  if (distancePct >= 10) {
    risk = 'LOW';
    riskLabel = 'Low';
  } else if (distancePct >= 5) {
    risk = 'MED';
    riskLabel = 'Med';
  } else {
    risk = 'HIGH';
    riskLabel = 'High';
  }

  return {
    liquidationPx,
    liquidationPxDisplay: String(liquidationPx),
    distancePct,
    distanceDisplay: `${distancePct.toFixed(1)}%`,
    risk,
    riskLabel,
  };
}

/**
 * Parses a single raw Hyperliquid Perp position (Main or HIP-3), optionally applying
 * live `allMids` estimation while preserving `positionValue / |szi|` as the base mark price.
 */
export function parseSinglePerpPosition(
  raw: RawPerpPosition,
  options: {
    dex?: string;
    liveAllMids?: Record<string, string>;
  } = {},
): ParsedPerpPosition | null {
  const szi = toFiniteNumber(raw.szi);
  const absSize = Math.abs(szi);
  if (absSize < ZERO_EPSILON) {
    return null;
  }

  const resolved = resolveCoinDisplay(raw.coin);
  const dex = resolved.isHip3 ? resolved.dex : (options.dex?.trim() ?? '');
  const isHip3 = dex.length > 0;
  const ticker = resolved.baseSymbol;

  const entryPx = toFiniteNumber(raw.entryPx);
  const snapshotPositionValue = toFiniteNumber(raw.positionValue);
  const snapshotUnrealizedPnl = toFiniteNumber(raw.unrealizedPnl);
  const snapshotMarkPx = calculateSnapshotMarkPx(snapshotPositionValue, szi);
  const marginUsedUsd = toFiniteNumber(raw.marginUsed);

  const liveMidRaw = options.liveAllMids?.[raw.coin];
  const liveMid = liveMidRaw !== undefined ? Number(liveMidRaw) : NaN;
  const hasValidLiveMid = Number.isFinite(liveMid) && liveMid > 0;

  const markPx = hasValidLiveMid ? liveMid : snapshotMarkPx;
  const positionValueUsd = hasValidLiveMid ? absSize * liveMid : snapshotPositionValue;
  const unrealizedPnlUsd = hasValidLiveMid
    ? snapshotUnrealizedPnl + szi * (liveMid - snapshotMarkPx)
    : snapshotUnrealizedPnl;

  const roePct =
    marginUsedUsd > 0
      ? (unrealizedPnlUsd / marginUsedUsd) * 100
      : toFiniteNumber(raw.returnOnEquity) * 100;

  const liquidation = calculateLiquidationMetrics({
    szi,
    markPx,
    liquidationPxRaw: raw.liquidationPx,
  });

  // Hyperliquid `cumFunding.sinceOpen` is positive when paid, negative when received -> invert so + = earned, - = paid
  const rawFundingSinceOpen =
    raw.cumFunding?.sinceOpen !== undefined && raw.cumFunding.sinceOpen !== ''
      ? Number(raw.cumFunding.sinceOpen)
      : NaN;
  const fundingSinceOpenUsd = Number.isFinite(rawFundingSinceOpen)
    ? rawFundingSinceOpen === 0
      ? 0
      : -rawFundingSinceOpen
    : null;

  return {
    coin: raw.coin,
    ticker,
    dex,
    isHip3,
    hip3Badge: isHip3 ? `HIP-3 · ${dex}` : null,
    direction: szi > 0 ? 'LONG' : 'SHORT',
    szi,
    absSize,
    entryPx,
    snapshotMarkPx,
    markPx,
    positionValueUsd,
    unrealizedPnlUsd,
    roePct,
    marginUsedUsd,
    leverageType: raw.leverage.type,
    leverageValue: raw.leverage.value,
    fundingSinceOpenUsd,
    isEstimated: hasValidLiveMid,
    liquidation,
  };
}

/**
 * Merges active Perp positions from Main clearinghouse and all HIP-3 clearinghouses.
 */
export function parsePerpPositions(params: {
  mainClearinghouse: ClearinghouseState;
  hip3Clearinghouses?: Readonly<Record<string, ClearinghouseState>>;
  liveAllMids?: Record<string, string>;
}): ParsedPerpPosition[] {
  const { mainClearinghouse, hip3Clearinghouses = {}, liveAllMids } = params;
  const positions: ParsedPerpPosition[] = [];

  for (const wrapper of mainClearinghouse.assetPositions) {
    const parsed = parseSinglePerpPosition(wrapper.position, { dex: '', liveAllMids });
    if (parsed) positions.push(parsed);
  }

  for (const [dex, ch] of Object.entries(hip3Clearinghouses)) {
    for (const wrapper of ch.assetPositions) {
      const parsed = parseSinglePerpPosition(wrapper.position, { dex, liveAllMids });
      if (parsed) positions.push(parsed);
    }
  }

  return positions;
}

/**
 * Finds the opening / flip timestamp (`"Dibuka sejak"`) of an active Perp position
 * from fill history WITHOUT sorting by `tid`.
 *
 * Uses strict dual condition:
 *   `(Math.abs(posBefore) < 1e-12 || Math.sign(posBefore) !== Math.sign(currentSzi))`
 *   `&& Math.sign(posAfter) === Math.sign(currentSzi)`
 *
 * Returns `"Tidak diketahui"` (`openedAt: null`) whenever the opening fill is absent.
 */
export function findPositionOpenedAt(
  fills: readonly SequencedFill[],
  coin: string,
  currentSzi: number,
  options: {
    sourceOrder?: 'ascending' | 'descending';
    nowMs?: number;
  } = {},
): PositionOpenResult {
  const targetSign = signOf(currentSzi);
  if (targetSign === 0) {
    return {
      status: 'unknown',
      openedAt: null,
      displayText: POSITION_OPEN_UNKNOWN_LABEL,
      durationDisplay: EMPTY_DISPLAY_FALLBACK,
      openingFill: null,
    };
  }

  const coinFills = fills.filter((f) => f.coin === coin);
  if (coinFills.length === 0) {
    return {
      status: 'unknown',
      openedAt: null,
      displayText: POSITION_OPEN_UNKNOWN_LABEL,
      durationDisplay: EMPTY_DISPLAY_FALLBACK,
      openingFill: null,
    };
  }

  const ordered = orderFillsChronologically(coinFills, options.sourceOrder ?? 'ascending');

  for (let i = ordered.length - 1; i >= 0; i--) {
    const fill = ordered[i]!;
    const delta = fill.side === 'B' ? Number(fill.sz) : -Number(fill.sz);
    const posBefore = Number(fill.startPosition);
    if (!Number.isFinite(posBefore) || !Number.isFinite(delta)) continue;

    const posAfter = posBefore + delta;
    const beforeSign = signOf(posBefore);
    const afterSign = signOf(posAfter);

    if (afterSign !== targetSign) {
      // Position became flat or flipped opposite after this fill -> older fills belong to a previous cycle.
      break;
    }

    const isOpenOrFlip =
      (Math.abs(posBefore) < ZERO_EPSILON || beforeSign !== targetSign) &&
      afterSign === targetSign;

    if (isOpenOrFlip) {
      return {
        status: 'known',
        openedAt: fill.time,
        displayText: null,
        durationDisplay: formatPositionDuration(fill.time, options.nowMs),
        openingFill: fill,
      };
    }
  }

  return {
    status: 'unknown',
    openedAt: null,
    displayText: POSITION_OPEN_UNKNOWN_LABEL,
    durationDisplay: EMPTY_DISPLAY_FALLBACK,
    openingFill: null,
  };
}

/**
 * Revalidates a cached `"Dibuka sejak"` entry against newly fetched fills after an offline gap.
 * If any new fill closed the position to `0` or flipped its direction, the old cache is
 * invalidated and recalculated against the new cycle's fills.
 */
export function revalidatePositionOpenCache(params: {
  cache: PositionOpenCacheEntry;
  currentSzi: number;
  recentFills: readonly SequencedFill[];
  sourceOrder?: 'ascending' | 'descending';
  nowMs?: number;
}): {
  entry: PositionOpenCacheEntry;
  wasInvalidated: boolean;
  result: PositionOpenResult;
} {
  const { cache, currentSzi, recentFills, sourceOrder = 'ascending', nowMs = Date.now() } = params;
  const currentSign = signOf(currentSzi);

  const relevantFills = orderFillsChronologically(
    recentFills.filter((f) => f.coin === cache.coin && f.time >= cache.lastValidatedFillTime),
    sourceOrder,
  );

  const latestFillTime =
    relevantFills.length > 0
      ? relevantFills[relevantFills.length - 1]!.time
      : cache.lastValidatedFillTime;

  let closedOrFlipped = currentSign !== 0 && currentSign !== cache.direction;

  for (const fill of relevantFills) {
    const delta = fill.side === 'B' ? Number(fill.sz) : -Number(fill.sz);
    const posBefore = Number(fill.startPosition);
    if (!Number.isFinite(posBefore) || !Number.isFinite(delta)) continue;

    const posAfter = posBefore + delta;
    const afterSign = signOf(posAfter);
    if (Math.abs(posAfter) < ZERO_EPSILON || afterSign !== cache.direction) {
      closedOrFlipped = true;
      break;
    }
  }

  if (!closedOrFlipped) {
    const updatedEntry: PositionOpenCacheEntry = {
      ...cache,
      lastValidatedFillTime: Math.max(cache.lastValidatedFillTime, latestFillTime, nowMs),
    };
    return {
      entry: updatedEntry,
      wasInvalidated: false,
      result: {
        status: updatedEntry.status,
        openedAt: updatedEntry.openedAt,
        displayText: updatedEntry.status === 'known' ? null : POSITION_OPEN_UNKNOWN_LABEL,
        durationDisplay: formatPositionDuration(updatedEntry.openedAt, nowMs),
        openingFill: null,
      },
    };
  }

  // Cache invalidated: determine opening timestamp from the post-close/post-flip cycle
  const recalculated = findPositionOpenedAt(relevantFills, cache.coin, currentSzi, {
    sourceOrder: 'ascending',
    nowMs,
  });

  const nextDirection: 1 | -1 = currentSign === -1 ? -1 : 1;
  const updatedEntry: PositionOpenCacheEntry = {
    coin: cache.coin,
    openedAt: recalculated.openedAt,
    direction: nextDirection,
    lastValidatedFillTime: Math.max(cache.lastValidatedFillTime, latestFillTime, nowMs),
    status: recalculated.status,
  };

  return {
    entry: updatedEntry,
    wasInvalidated: true,
    result: recalculated,
  };
}

/**
 * On-demand resolver for `"Dibuka sejak"` using the 2-stage strategy per tech-spec.md section 4.6:
 * 1. Fast-Path (1 request): `userFills` (descending -> reversed to ascending).
 * 2. Deep-Path (only if fast-path missed AND returned a full 2,000-fill batch):
 *    forward-inclusive `userFillsByTime` pagination (up to `maxPages`, default 5).
 */
export async function resolvePositionOpenedAtOnDemand(params: {
  dataService: Pick<DataService, 'getUserFills' | 'getUserFillsByTime'>;
  user: string;
  coin: string;
  currentSzi: number;
  nowMs?: number;
  maxPages?: number;
  signal?: AbortSignal;
}): Promise<PositionOpenResult & { usedDeepPath: boolean; pagesFetched: number }> {
  const {
    dataService,
    user,
    coin,
    currentSzi,
    nowMs = Date.now(),
    maxPages = DEFAULT_MAX_FILL_PAGES,
    signal,
  } = params;

  // Step 1: Fast-Path (`userFills`, descending -> reversed to ascending)
  const fastFills = await dataService.getUserFills(user, {
    aggregateByTime: false,
    signal,
  });

  const fastSequenced: SequencedFill[] = [...fastFills]
    .reverse()
    .map((fill, idx) => ({ ...fill, responseSeq: idx }));

  const fastResult = findPositionOpenedAt(fastSequenced, coin, currentSzi, {
    sourceOrder: 'ascending',
    nowMs,
  });

  if (fastResult.status === 'known' || fastFills.length < HYPERLIQUID_FILLS_PAGE_LIMIT) {
    return {
      ...fastResult,
      usedDeepPath: false,
      pagesFetched: 1,
    };
  }

  // Step 2: Deep-Path (forward-inclusive `userFillsByTime` pagination)
  const deep = await fetchUserFillsByTimePaginated(
    (pageParams) => dataService.getUserFillsByTime(user, pageParams),
    {
      startTime: 0,
      endTime: nowMs,
      maxPages,
      signal,
    },
  );

  // Merge deep fills with any newer fast fills without breaking order or sorting by tid
  const seen = new Set<string>();
  const combined: SequencedFill[] = [];
  let seq = 0;

  for (const fill of deep.fills) {
    const key = getFillDedupeKey(fill);
    if (!seen.has(key)) {
      seen.add(key);
      combined.push({ ...fill, responseSeq: seq++ });
    }
  }
  for (const fill of fastSequenced) {
    const key = getFillDedupeKey(fill);
    if (!seen.has(key)) {
      seen.add(key);
      combined.push({ ...fill, responseSeq: seq++ });
    }
  }

  const deepResult = findPositionOpenedAt(combined, coin, currentSzi, {
    sourceOrder: 'ascending',
    nowMs,
  });

  return {
    ...deepResult,
    usedDeepPath: true,
    pagesFetched: 1 + deep.pagesFetched,
  };
}
