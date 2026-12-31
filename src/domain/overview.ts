import { getArkhamAddressUrl, getHyperdashAddressUrl } from '../constants/explorers';
import { isStablecoinSymbol } from '../constants/stablecoins';
import {
  normalizeWalletAddress,
  type StoredFillRecord,
  type StoredLedgerRecord,
  type TrackerDatabase,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from '../db/trackerDb';
import { getStartOfTodayWibMs, getWibDayKey } from '../utils/timeWib';
import { throwIfAborted } from '../utils/yieldMainThread';
import {
  FUNDING_EXCLUDED_DISCLOSURE,
  type SpotFlowDirection,
} from './fills';
import {
  calculateLiquidationMetrics,
  type ParsedPerpPosition,
  type PositionDirection,
} from './positions';
import {
  resolveCoinDisplay,
  resolveTokenUsdPrice,
  type MarketKind,
  type SpotMetaLookup,
} from './spotMeta';
import { isSnapshotForTodayWib } from './watchlistAggregation';

export const DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD = 10_000;
export const DEFAULT_OVERVIEW_FEED_PAGE_SIZE = 50;

const MARKET_MAKER_TAG_SET = new Set(['mm', 'market maker', 'market-maker', 'marketmaker']);

/**
 * Returns `true` if the wallet carries a `MM` or `Market Maker` tag (case-insensitive).
 * Used to exclude hedging/market-making wallets from directional sentiment & activity feeds.
 */
export function isMarketMakerWallet(
  wallet: Pick<WatchlistWalletRecord, 'tags'> | null | undefined,
): boolean {
  if (!wallet || wallet.tags.length === 0) return false;
  return wallet.tags.some((tag) => MARKET_MAKER_TAG_SET.has(tag.trim().toLowerCase()));
}

function classifySpotFlowDirection(netFlowUsd: number): SpotFlowDirection {
  if (netFlowUsd > 1e-9) return 'Akumulasi';
  if (netFlowUsd < -1e-9) return 'Distribusi';
  return 'Netral';
}

function estimateLivePosition(
  pos: ParsedPerpPosition,
  liveMids?: Readonly<Record<string, string>>,
): {
  markPx: number;
  positionValueUsd: number;
  unrealizedPnlUsd: number;
  roePct: number;
  isEstimated: boolean;
  liquidation: ReturnType<typeof calculateLiquidationMetrics>;
} {
  const rawMid = liveMids?.[pos.coin];
  const mid = rawMid !== undefined ? Number(rawMid) : NaN;
  const hasLiveMid = Number.isFinite(mid) && mid > 0;

  if (!hasLiveMid) {
    return {
      markPx: pos.markPx,
      positionValueUsd: pos.positionValueUsd,
      unrealizedPnlUsd: pos.unrealizedPnlUsd,
      roePct: pos.roePct,
      isEstimated: pos.isEstimated,
      liquidation: pos.liquidation,
    };
  }

  const positionValueUsd = pos.absSize * mid;
  const unrealizedPnlUsd = pos.unrealizedPnlUsd + pos.szi * (mid - pos.snapshotMarkPx);
  const roePct =
    pos.marginUsedUsd > 0 ? (unrealizedPnlUsd / pos.marginUsedUsd) * 100 : pos.roePct;
  const liquidation = calculateLiquidationMetrics({
    szi: pos.szi,
    markPx: mid,
    liquidationPxRaw: pos.liquidation.liquidationPx,
  });

  return {
    markPx: mid,
    positionValueUsd,
    unrealizedPnlUsd,
    roePct,
    isEstimated: true,
    liquidation,
  };
}

export interface OverviewKpis {
  totalEquityUsd: number;
  incompleteBalanceCount: number;

  totalWallets: number;
  mmWalletCount: number;
  nonMmWalletCount: number;
  activeWalletCount: number;
  idleWalletCount: number;
  unsyncedWalletCount: number;
  activeRatioPct: number;

  positionsSyncedCount: number;
  fillsSyncedCount: number;
  nonMmFillsSyncedCount: number;
  ledgerSyncedCount: number;

  excludeMarketMakers: boolean;
  excludedMmCount: number;

  perpLongUsd: number;
  perpShortUsd: number;
  totalPerpExposureUsd: number;
  longPct: number;
  shortPct: number;
  totalPerpUPnlUsd: number;
  perpUPnlIsEstimated: true;

  totalSpotHoldingsUsd: number;
  totalSpotStableUsd: number;
  totalSpotNonStableUsd: number;
  spotBuyTodayUsd: number;
  spotSellTodayUsd: number;
  netSpotFlowTodayUsd: number;
  spotFlowDirection: SpotFlowDirection;
  spotFlowExcludedMmCount: number;

  realizedPnlTodayAllUsd: number;
  realizedPnlTodayPerpUsd: number;
  fundingExcludedDisclosure: typeof FUNDING_EXCLUDED_DISCLOSURE;

  highLiqRiskPositionCount: number;
  medLiqRiskPositionCount: number;
  dayKeyWib: string;
}

/**
 * Computes combined Overview KPIs strictly from lightweight `walletSnapshots` (`O(W)`).
 * - NEVER scans raw `fillsToday`.
 * - Strictly separates `totalSpotNonStableUsd` (excluding all `STABLECOIN_SYMBOLS`, keeping `NEURAL`/`USDUC`)
 *   from `totalSpotHoldingsUsd` / `totalEquityUsd`.
 * - Binds all daily metrics (`realizedPnlToday`, `netSpotFlowToday`, `spotBuyToday`, `spotSellToday`)
 *   to `dayKeyWib` (`YYYY-MM-DD`, Asia/Jakarta); snapshots from previous WIB days automatically evaluate to `0`.
 * - Syncs Net Spot Flow Hari Ini with `excludeMarketMakers` using the exact same token pipeline as `computeCoinConsensus`.
 */
export function computeOverviewKpis(params: {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers?: boolean;
  liveMids?: Readonly<Record<string, string>>;
  spotLookup?: SpotMetaLookup | null;
  nowMs?: number;
  startOfTodayWibMs?: number;
}): OverviewKpis {
  const {
    wallets,
    snapshots,
    excludeMarketMakers = false,
    liveMids,
    spotLookup = null,
    nowMs = Date.now(),
  } = params;
  const startOfTodayWibMs = params.startOfTodayWibMs ?? getStartOfTodayWibMs(nowMs);
  const todayKeyWib = getWibDayKey(startOfTodayWibMs);

  const walletByAddr = new Map<string, WatchlistWalletRecord>();
  const mmAddresses = new Set<string>();
  for (const w of wallets) {
    const addr = normalizeWalletAddress(w.address);
    walletByAddr.set(addr, w);
    if (isMarketMakerWallet(w)) {
      mmAddresses.add(addr);
    }
  }

  const snapByAddr = new Map<string, WalletSnapshotRecord>();
  for (const snap of snapshots) {
    const addr = normalizeWalletAddress(snap.address);
    if (walletByAddr.has(addr)) {
      snapByAddr.set(addr, snap);
    }
  }

  const hasLiveMids = Boolean(liveMids && Object.keys(liveMids).length > 0);
  const midsRecord: Record<string, string> | null = hasLiveMids ? { ...liveMids } : null;

  let totalEquityUsd = 0;
  let incompleteBalanceCount = 0;
  let activeWalletCount = 0;
  let idleWalletCount = 0;
  let positionsSyncedCount = 0;
  let fillsSyncedCount = 0;
  let nonMmFillsSyncedCount = 0;
  let ledgerSyncedCount = 0;

  let perpLongUsd = 0;
  let perpShortUsd = 0;
  let totalPerpUPnlUsd = 0;

  let totalSpotHoldingsUsd = 0;
  let totalSpotStableUsd = 0;
  let totalSpotNonStableUsd = 0;
  let spotBuyTodayUsd = 0;
  let spotSellTodayUsd = 0;
  const mmWalletCount = mmAddresses.size;
  const excludedMmCount = excludeMarketMakers ? mmWalletCount : 0;
  const spotFlowExcludedMmCount = excludedMmCount;

  let realizedPnlTodayAllUsd = 0;
  let realizedPnlTodayPerpUsd = 0;

  let highLiqRiskPositionCount = 0;
  let medLiqRiskPositionCount = 0;

  for (const snap of snapByAddr.values()) {
    const addr = normalizeWalletAddress(snap.address);
    const isMM = mmAddresses.has(addr);
    const excludeFromDirectional = excludeMarketMakers && isMM;
    positionsSyncedCount++;

    // Total Ekuitas ALWAYS reflects the FULL watchlist (including MM wallets)
    totalEquityUsd += Number.isFinite(snap.accountValueUsd) ? snap.accountValueUsd : 0;

    if (snap.equityCompleteness === 'incomplete' || snap.balanceStatus === 'belum lengkap') {
      incompleteBalanceCount++;
    }

    if (snap.statusBadge === 'IDLE') {
      idleWalletCount++;
    } else {
      activeWalletCount++;
    }

    if (snap.lastFillSyncedAt !== null && snap.lastFillSyncedAt >= startOfTodayWibMs) {
      fillsSyncedCount++;
      if (!isMM) {
        nonMmFillsSyncedCount++;
      }
    }
    if (
      snap.lastLedgerSyncedAt !== undefined &&
      snap.lastLedgerSyncedAt !== null &&
      snap.lastLedgerSyncedAt >= startOfTodayWibMs
    ) {
      ledgerSyncedCount++;
    }

    // Perp Exposure, uPnL & Liquidation Risk counts (synced 1:1 with excludeMarketMakers)
    if (!excludeFromDirectional) {
      if (snap.positions.length > 0) {
        for (const pos of snap.positions) {
          const est = estimateLivePosition(pos, liveMids);
          if (pos.direction === 'LONG') perpLongUsd += est.positionValueUsd;
          else perpShortUsd += est.positionValueUsd;
          totalPerpUPnlUsd += est.unrealizedPnlUsd;

          if (est.liquidation.risk === 'HIGH') highLiqRiskPositionCount++;
          else if (est.liquidation.risk === 'MED') medLiqRiskPositionCount++;
        }
      } else {
        perpLongUsd += Number.isFinite(snap.perpLongUsd) ? snap.perpLongUsd : 0;
        perpShortUsd += Number.isFinite(snap.perpShortUsd) ? snap.perpShortUsd : 0;
        totalPerpUPnlUsd += Number.isFinite(snap.perpUPnlUsd) ? snap.perpUPnlUsd : 0;
      }
    }

    // Spot Holdings: strictly separate stablecoins (`STABLECOIN_SYMBOLS`) from non-stablecoin tokens
    if (snap.spotBalances.length > 0) {
      for (const bal of snap.spotBalances) {
        const isStable =
          bal.tokenIndex === 0 || bal.isStablecoin || isStablecoinSymbol(bal.symbol);
        if (isStable) {
          const val = Number.isFinite(bal.valueUsd) ? bal.valueUsd : 0;
          totalSpotHoldingsUsd += val;
          totalSpotStableUsd += val;
        } else {
          let val = Number.isFinite(bal.valueUsd) ? bal.valueUsd : 0;
          if (midsRecord && spotLookup) {
            const priceRes = resolveTokenUsdPrice(bal.tokenIndex, spotLookup, midsRecord);
            if (!priceRes.unpriced && priceRes.priceUsd > 0) {
              val = bal.total * priceRes.priceUsd;
            }
          }
          totalSpotHoldingsUsd += val;
          totalSpotNonStableUsd += val;
        }
      }
    } else {
      const stable = Number.isFinite(snap.spotStableUsd) ? snap.spotStableUsd : 0;
      const nonStable = Number.isFinite(snap.spotNonStableUsd) ? snap.spotNonStableUsd : 0;
      const total = Number.isFinite(snap.spotTotalUsd) ? snap.spotTotalUsd : stable + nonStable;
      totalSpotHoldingsUsd += total;
      totalSpotStableUsd += stable;
      totalSpotNonStableUsd += nonStable;
    }

    // Daily WIB metrics strictly bound to `dayKeyWib` AND synced with `excludeMarketMakers`
    if (isSnapshotForTodayWib(snap, todayKeyWib, startOfTodayWibMs) && !excludeFromDirectional) {
      realizedPnlTodayAllUsd += Number.isFinite(snap.realizedPnlTodayAllUsd ?? 0)
        ? (snap.realizedPnlTodayAllUsd ?? 0)
        : 0;
      realizedPnlTodayPerpUsd += Number.isFinite(snap.realizedPnlTodayPerpUsd ?? 0)
        ? (snap.realizedPnlTodayPerpUsd ?? 0)
        : 0;

      // Single source of truth for Net Spot Flow Hari Ini (matches Konsensus Spot 1:1!)
      const hasTokenList =
        Array.isArray(snap.spotFlowByTokenToday) && snap.spotFlowByTokenToday.length > 0;
      if (hasTokenList) {
        for (const tok of snap.spotFlowByTokenToday!) {
          const symbol = tok.symbol.trim();
          if (!symbol || isStablecoinSymbol(symbol)) continue;
          spotBuyTodayUsd += Number.isFinite(tok.buyUsd) ? tok.buyUsd : 0;
          spotSellTodayUsd += Number.isFinite(tok.sellUsd) ? tok.sellUsd : 0;
        }
      } else {
        spotBuyTodayUsd += Number.isFinite(snap.spotBuyTodayUsd ?? 0)
          ? (snap.spotBuyTodayUsd ?? 0)
          : 0;
        spotSellTodayUsd += Number.isFinite(snap.spotSellTodayUsd ?? 0)
          ? (snap.spotSellTodayUsd ?? 0)
          : 0;
      }
    }
  }

  const totalWallets = wallets.length;
  const nonMmWalletCount = Math.max(0, totalWallets - mmWalletCount);
  const unsyncedWalletCount = Math.max(0, totalWallets - positionsSyncedCount);
  const activeRatioPct =
    positionsSyncedCount > 0 ? (activeWalletCount / positionsSyncedCount) * 100 : 0;

  const totalPerpExposureUsd = perpLongUsd + perpShortUsd;
  const longPct = totalPerpExposureUsd > 0 ? (perpLongUsd / totalPerpExposureUsd) * 100 : 0;
  const shortPct = totalPerpExposureUsd > 0 ? (perpShortUsd / totalPerpExposureUsd) * 100 : 0;
  const netSpotFlowTodayUsd = spotBuyTodayUsd - spotSellTodayUsd;

  return {
    totalEquityUsd,
    incompleteBalanceCount,
    totalWallets,
    mmWalletCount,
    nonMmWalletCount,
    activeWalletCount,
    idleWalletCount,
    unsyncedWalletCount,
    activeRatioPct,
    positionsSyncedCount,
    fillsSyncedCount,
    nonMmFillsSyncedCount,
    ledgerSyncedCount,
    excludeMarketMakers,
    excludedMmCount,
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
    spotFlowDirection: classifySpotFlowDirection(netSpotFlowTodayUsd),
    spotFlowExcludedMmCount,
    realizedPnlTodayAllUsd,
    realizedPnlTodayPerpUsd,
    fundingExcludedDisclosure: FUNDING_EXCLUDED_DISCLOSURE,
    highLiqRiskPositionCount,
    medLiqRiskPositionCount,
    dayKeyWib: todayKeyWib,
  };
}

export interface PerpCoinConsensusItem {
  coin: string;
  ticker: string;
  dex: string;
  isHip3: boolean;
  hip3Badge: string | null;
  longWalletCount: number;
  shortWalletCount: number;
  totalWalletCount: number;
  longWalletAddresses: string[];
  shortWalletAddresses: string[];
  longUsd: number;
  shortUsd: number;
  totalExposureUsd: number;
  netExposureUsd: number;
  longPct: number;
  shortPct: number;
  biasDirection: 'LONG' | 'SHORT' | 'NEUTRAL';
  totalUPnlUsd: number;
}

export interface SpotTokenConsensusItem {
  symbol: string;
  buyUsd: number;
  sellUsd: number;
  netFlowUsd: number;
  direction: SpotFlowDirection;
  buyerWalletCount: number;
  sellerWalletCount: number;
  totalWalletCount: number;
  fillCount: number;
}

export interface CoinConsensusResult {
  perpCoins: PerpCoinConsensusItem[];
  spotTokens: SpotTokenConsensusItem[];
  excludeMarketMakers: boolean;
  includedWalletCount: number;
  excludedMarketMakerCount: number;
}

/**
 * Aggregates Perp directional consensus and Spot non-stablecoin flow consensus across wallets
 * strictly from lightweight `walletSnapshots` (zero raw `fillsToday` scan).
 *
 * When `excludeMarketMakers` is true, wallets tagged `MM` / `Market Maker` (case-insensitive)
 * are excluded so hedging positions do not skew sentiment.
 */
export function computeCoinConsensus(params: {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers?: boolean;
  liveMids?: Readonly<Record<string, string>>;
  nowMs?: number;
  startOfTodayWibMs?: number;
  perpLimit?: number;
  spotLimit?: number;
}): CoinConsensusResult {
  const {
    wallets,
    snapshots,
    excludeMarketMakers = false,
    liveMids,
    nowMs = Date.now(),
    perpLimit,
    spotLimit,
  } = params;
  const startOfTodayWibMs = params.startOfTodayWibMs ?? getStartOfTodayWibMs(nowMs);
  const todayKeyWib = getWibDayKey(startOfTodayWibMs);

  const allowedAddresses = new Set<string>();
  let excludedMarketMakerCount = 0;

  for (const wallet of wallets) {
    const addr = normalizeWalletAddress(wallet.address);
    if (excludeMarketMakers && isMarketMakerWallet(wallet)) {
      excludedMarketMakerCount++;
      continue;
    }
    allowedAddresses.add(addr);
  }

  const perpAccMap = new Map<
    string,
    {
      coin: string;
      ticker: string;
      dex: string;
      isHip3: boolean;
      hip3Badge: string | null;
      longWallets: Set<string>;
      shortWallets: Set<string>;
      allWallets: Set<string>;
      longUsd: number;
      shortUsd: number;
      totalUPnlUsd: number;
    }
  >();

  const spotAccMap = new Map<
    string,
    {
      symbol: string;
      buyUsd: number;
      sellUsd: number;
      buyerWallets: Set<string>;
      sellerWallets: Set<string>;
      allWallets: Set<string>;
      fillCount: number;
    }
  >();

  for (const snap of snapshots) {
    const addr = normalizeWalletAddress(snap.address);
    if (!allowedAddresses.has(addr)) continue;

    // 1. Perp consensus
    for (const pos of snap.positions) {
      const est = estimateLivePosition(pos, liveMids);
      let acc = perpAccMap.get(pos.coin);
      if (!acc) {
        acc = {
          coin: pos.coin,
          ticker: pos.ticker,
          dex: pos.dex,
          isHip3: pos.isHip3,
          hip3Badge: pos.hip3Badge,
          longWallets: new Set<string>(),
          shortWallets: new Set<string>(),
          allWallets: new Set<string>(),
          longUsd: 0,
          shortUsd: 0,
          totalUPnlUsd: 0,
        };
        perpAccMap.set(pos.coin, acc);
      }

      acc.allWallets.add(addr);
      if (pos.direction === 'LONG') {
        acc.longWallets.add(addr);
        acc.longUsd += est.positionValueUsd;
      } else {
        acc.shortWallets.add(addr);
        acc.shortUsd += est.positionValueUsd;
      }
      acc.totalUPnlUsd += est.unrealizedPnlUsd;
    }

    // 2. Spot non-stablecoin consensus from pre-computed daily summaries bound to dayKeyWib
    if (isSnapshotForTodayWib(snap, todayKeyWib, startOfTodayWibMs) && snap.spotFlowByTokenToday) {
      for (const tok of snap.spotFlowByTokenToday) {
        const symbol = tok.symbol.trim();
        if (!symbol || isStablecoinSymbol(symbol)) continue;

        const key = symbol.toUpperCase();
        let acc = spotAccMap.get(key);
        if (!acc) {
          acc = {
            symbol,
            buyUsd: 0,
            sellUsd: 0,
            buyerWallets: new Set<string>(),
            sellerWallets: new Set<string>(),
            allWallets: new Set<string>(),
            fillCount: 0,
          };
          spotAccMap.set(key, acc);
        }

        acc.buyUsd += tok.buyUsd;
        acc.sellUsd += tok.sellUsd;
        acc.fillCount += tok.fillCount;
        acc.allWallets.add(addr);
        if (tok.buyUsd > 1e-6) acc.buyerWallets.add(addr);
        if (tok.sellUsd > 1e-6) acc.sellerWallets.add(addr);
      }
    }
  }

  let perpCoins: PerpCoinConsensusItem[] = Array.from(perpAccMap.values())
    .map((acc) => {
      const totalExposureUsd = acc.longUsd + acc.shortUsd;
      const netExposureUsd = acc.longUsd - acc.shortUsd;
      const longPct = totalExposureUsd > 0 ? (acc.longUsd / totalExposureUsd) * 100 : 0;
      const shortPct = totalExposureUsd > 0 ? (acc.shortUsd / totalExposureUsd) * 100 : 0;
      const biasDirection: 'LONG' | 'SHORT' | 'NEUTRAL' =
        netExposureUsd > 1e-6 ? 'LONG' : netExposureUsd < -1e-6 ? 'SHORT' : 'NEUTRAL';

      return {
        coin: acc.coin,
        ticker: acc.ticker,
        dex: acc.dex,
        isHip3: acc.isHip3,
        hip3Badge: acc.hip3Badge,
        longWalletCount: acc.longWallets.size,
        shortWalletCount: acc.shortWallets.size,
        totalWalletCount: acc.allWallets.size,
        longWalletAddresses: Array.from(acc.longWallets),
        shortWalletAddresses: Array.from(acc.shortWallets),
        longUsd: acc.longUsd,
        shortUsd: acc.shortUsd,
        totalExposureUsd,
        netExposureUsd,
        longPct,
        shortPct,
        biasDirection,
        totalUPnlUsd: acc.totalUPnlUsd,
      };
    })
    .sort((a, b) => b.totalExposureUsd - a.totalExposureUsd);

  if (perpLimit !== undefined && perpLimit >= 0) {
    perpCoins = perpCoins.slice(0, perpLimit);
  }

  let spotTokens: SpotTokenConsensusItem[] = Array.from(spotAccMap.values())
    .map((acc) => {
      const netFlowUsd = acc.buyUsd - acc.sellUsd;
      return {
        symbol: acc.symbol,
        buyUsd: acc.buyUsd,
        sellUsd: acc.sellUsd,
        netFlowUsd,
        direction: classifySpotFlowDirection(netFlowUsd),
        buyerWalletCount: acc.buyerWallets.size,
        sellerWalletCount: acc.sellerWallets.size,
        totalWalletCount: acc.allWallets.size,
        fillCount: acc.fillCount,
      };
    })
    .sort((a, b) => Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd));

  if (spotLimit !== undefined && spotLimit >= 0) {
    spotTokens = spotTokens.slice(0, spotLimit);
  }

  return {
    perpCoins,
    spotTokens,
    excludeMarketMakers,
    includedWalletCount: allowedAddresses.size,
    excludedMarketMakerCount,
  };
}

export interface PerpCoinDrawerRow {
  walletAddress: string;
  walletLabel: string;
  walletPinned: boolean;
  coin: string;
  ticker: string;
  hip3Badge: string | null;
  direction: PositionDirection;
  szi: number;
  absSize: number;
  positionValueUsd: number;
  entryPx: number;
  markPx: number;
  unrealizedPnlUsd: number;
  roePct: number;
  marginUsedUsd: number;
  leverageValue: number;
  leverageType: string;
  liquidation: ReturnType<typeof calculateLiquidationMetrics>;
  isEstimated: boolean;
}

export interface PerpCoinDrawerBreakdown {
  coin: string;
  ticker: string;
  hip3Badge: string | null;
  longs: PerpCoinDrawerRow[];
  shorts: PerpCoinDrawerRow[];
  totalLongUsd: number;
  totalShortUsd: number;
  totalExposureUsd: number;
  longPct: number;
  shortPct: number;
  totalUPnlUsd: number;
  /** Latest live or snapshot mark price for this coin. */
  markPx: number | null;
  /** Position-value-weighted average entry price across Long wallets. */
  weightedAvgLongEntryPx: number | null;
  /** Position-value-weighted average entry price across Short wallets. */
  weightedAvgShortEntryPx: number | null;
  /** Total notional USD of positions at HIGH liquidation risk (<5%). */
  atRiskHighUsd: number;
  /** Total notional USD of positions at MED liquidation risk (5%-10%). */
  atRiskMedUsd: number;
  /** Number of positions at HIGH or MED liquidation risk. */
  atRiskCount: number;
  excludeMarketMakers: boolean;
  excludedMarketMakerCount: number;
}

/**
 * Zero-API-quota selector powering the Perp Coin Consensus Slide-Over Drawer.
 * Reads 100% from Dexie `walletSnapshots` + local `liveMids`, uses the exact same live uPnL/ROE
 * math as `PerpPositionsTable`, splits Long vs Short sorted by largest Size USD first,
 * and stays 100% synced with `excludeMarketMakers`.
 */
export function selectPerpCoinDrawerBreakdown(params: {
  coin: string;
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers?: boolean;
  liveMids?: Readonly<Record<string, string>>;
}): PerpCoinDrawerBreakdown {
  const {
    coin,
    wallets,
    snapshots,
    excludeMarketMakers = false,
    liveMids,
  } = params;

  const walletByAddr = new Map<string, WatchlistWalletRecord>();
  let excludedMarketMakerCount = 0;

  for (const w of wallets) {
    const addr = normalizeWalletAddress(w.address);
    if (excludeMarketMakers && isMarketMakerWallet(w)) {
      excludedMarketMakerCount++;
      continue;
    }
    walletByAddr.set(addr, w);
  }

  const longs: PerpCoinDrawerRow[] = [];
  const shorts: PerpCoinDrawerRow[] = [];
  let totalLongUsd = 0;
  let totalShortUsd = 0;
  let totalUPnlUsd = 0;
  let weightedLongEntryNum = 0;
  let weightedLongEntryDen = 0;
  let weightedShortEntryNum = 0;
  let weightedShortEntryDen = 0;
  let atRiskHighUsd = 0;
  let atRiskMedUsd = 0;
  let atRiskCount = 0;
  let markPx: number | null = null;
  const rawDirectMid = liveMids?.[coin];
  const parsedDirectMid = rawDirectMid !== undefined ? Number(rawDirectMid) : NaN;
  if (Number.isFinite(parsedDirectMid) && parsedDirectMid > 0) {
    markPx = parsedDirectMid;
  }

  let ticker = resolveCoinDisplay(coin).baseSymbol;
  let hip3Badge: string | null = resolveCoinDisplay(coin).isHip3
    ? `HIP-3 · ${resolveCoinDisplay(coin).dex}`
    : null;

  for (const snap of snapshots) {
    const addr = normalizeWalletAddress(snap.address);
    const wallet = walletByAddr.get(addr);
    if (!wallet) continue;

    for (const pos of snap.positions) {
      if (pos.coin !== coin) continue;
      const est = estimateLivePosition(pos, liveMids);
      ticker = pos.ticker;
      hip3Badge = pos.hip3Badge;
      if (markPx === null && Number.isFinite(est.markPx) && est.markPx > 0) {
        markPx = est.markPx;
      }

      const row: PerpCoinDrawerRow = {
        walletAddress: addr,
        walletLabel: wallet.label,
        walletPinned: wallet.pinned,
        coin: pos.coin,
        ticker: pos.ticker,
        hip3Badge: pos.hip3Badge,
        direction: pos.direction,
        szi: pos.szi,
        absSize: pos.absSize,
        positionValueUsd: est.positionValueUsd,
        entryPx: pos.entryPx,
        markPx: est.markPx,
        unrealizedPnlUsd: est.unrealizedPnlUsd,
        roePct: est.roePct,
        marginUsedUsd: pos.marginUsedUsd,
        leverageValue: pos.leverageValue,
        leverageType: pos.leverageType,
        liquidation: est.liquidation,
        isEstimated: est.isEstimated,
      };

      totalUPnlUsd += est.unrealizedPnlUsd;
      if (est.liquidation.risk === 'HIGH') {
        atRiskHighUsd += est.positionValueUsd;
        atRiskCount++;
      } else if (est.liquidation.risk === 'MED') {
        atRiskMedUsd += est.positionValueUsd;
        atRiskCount++;
      }

      if (pos.direction === 'LONG') {
        totalLongUsd += est.positionValueUsd;
        if (pos.entryPx > 0 && est.positionValueUsd > 0) {
          weightedLongEntryNum += pos.entryPx * est.positionValueUsd;
          weightedLongEntryDen += est.positionValueUsd;
        }
        longs.push(row);
      } else {
        totalShortUsd += est.positionValueUsd;
        if (pos.entryPx > 0 && est.positionValueUsd > 0) {
          weightedShortEntryNum += pos.entryPx * est.positionValueUsd;
          weightedShortEntryDen += est.positionValueUsd;
        }
        shorts.push(row);
      }
    }
  }

  longs.sort((a, b) => b.positionValueUsd - a.positionValueUsd);
  shorts.sort((a, b) => b.positionValueUsd - a.positionValueUsd);

  const totalExposureUsd = totalLongUsd + totalShortUsd;
  return {
    coin,
    ticker,
    hip3Badge,
    longs,
    shorts,
    totalLongUsd,
    totalShortUsd,
    totalExposureUsd,
    longPct: totalExposureUsd > 0 ? (totalLongUsd / totalExposureUsd) * 100 : 0,
    shortPct: totalExposureUsd > 0 ? (totalShortUsd / totalExposureUsd) * 100 : 0,
    totalUPnlUsd,
    markPx,
    weightedAvgLongEntryPx:
      weightedLongEntryDen > 0 ? weightedLongEntryNum / weightedLongEntryDen : null,
    weightedAvgShortEntryPx:
      weightedShortEntryDen > 0 ? weightedShortEntryNum / weightedShortEntryDen : null,
    atRiskHighUsd,
    atRiskMedUsd,
    atRiskCount,
    excludeMarketMakers,
    excludedMarketMakerCount,
  };
}

export interface SpotTokenDrawerRow {
  walletAddress: string;
  walletLabel: string;
  walletPinned: boolean;
  symbol: string;
  buyUsd: number;
  sellUsd: number;
  netFlowUsd: number;
  fillCount: number;
}

export interface SpotTokenDrawerBreakdown {
  symbol: string;
  accumulators: SpotTokenDrawerRow[];
  distributors: SpotTokenDrawerRow[];
  totalBuyUsd: number;
  totalSellUsd: number;
  totalNetFlowUsd: number;
  direction: SpotFlowDirection;
  excludeMarketMakers: boolean;
  excludedMarketMakerCount: number;
}

/**
 * Zero-API-quota selector powering the Spot Token Consensus Slide-Over Drawer.
 * Reads strictly from today's (`dayKeyWib`) pre-computed `spotFlowByTokenToday` on `walletSnapshots`,
 * splits Accumulators (Buy) vs Distributors (Sell) sorted by largest USD volume first,
 * and stays 100% synced with `excludeMarketMakers`.
 */
export function selectSpotTokenDrawerBreakdown(params: {
  symbol: string;
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers?: boolean;
  nowMs?: number;
  startOfTodayWibMs?: number;
}): SpotTokenDrawerBreakdown {
  const {
    symbol,
    wallets,
    snapshots,
    excludeMarketMakers = false,
    nowMs = Date.now(),
  } = params;
  const startOfTodayWibMs = params.startOfTodayWibMs ?? getStartOfTodayWibMs(nowMs);
  const todayKeyWib = getWibDayKey(startOfTodayWibMs);
  const targetUpper = symbol.trim().toUpperCase();

  const walletByAddr = new Map<string, WatchlistWalletRecord>();
  let excludedMarketMakerCount = 0;

  for (const w of wallets) {
    const addr = normalizeWalletAddress(w.address);
    if (excludeMarketMakers && isMarketMakerWallet(w)) {
      excludedMarketMakerCount++;
      continue;
    }
    walletByAddr.set(addr, w);
  }

  const accumulators: SpotTokenDrawerRow[] = [];
  const distributors: SpotTokenDrawerRow[] = [];
  let totalBuyUsd = 0;
  let totalSellUsd = 0;
  let displaySymbol = symbol.trim();

  if (targetUpper && !isStablecoinSymbol(targetUpper)) {
    for (const snap of snapshots) {
      const addr = normalizeWalletAddress(snap.address);
      const wallet = walletByAddr.get(addr);
      if (!wallet) continue;
      if (!isSnapshotForTodayWib(snap, todayKeyWib, startOfTodayWibMs)) continue;

      const tok = (snap.spotFlowByTokenToday ?? []).find(
        (t) => t.symbol.trim().toUpperCase() === targetUpper,
      );
      if (!tok) continue;

      displaySymbol = tok.symbol;
      const buyUsd = Number.isFinite(tok.buyUsd) ? tok.buyUsd : 0;
      const sellUsd = Number.isFinite(tok.sellUsd) ? tok.sellUsd : 0;
      const netFlowUsd = buyUsd - sellUsd;
      if (buyUsd <= 1e-6 && sellUsd <= 1e-6) continue;

      totalBuyUsd += buyUsd;
      totalSellUsd += sellUsd;

      const row: SpotTokenDrawerRow = {
        walletAddress: addr,
        walletLabel: wallet.label,
        walletPinned: wallet.pinned,
        symbol: tok.symbol,
        buyUsd,
        sellUsd,
        netFlowUsd,
        fillCount: tok.fillCount,
      };

      if (netFlowUsd >= 0) {
        accumulators.push(row);
      } else {
        distributors.push(row);
      }
    }
  }

  accumulators.sort((a, b) => {
    if (Math.abs(b.netFlowUsd - a.netFlowUsd) > 1e-6) return b.netFlowUsd - a.netFlowUsd;
    return b.buyUsd - a.buyUsd;
  });
  distributors.sort((a, b) => {
    const diff = Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd);
    if (Math.abs(diff) > 1e-6) return diff;
    return b.sellUsd - a.sellUsd;
  });

  const totalNetFlowUsd = totalBuyUsd - totalSellUsd;

  return {
    symbol: displaySymbol,
    accumulators,
    distributors,
    totalBuyUsd,
    totalSellUsd,
    totalNetFlowUsd,
    direction: classifySpotFlowDirection(totalNetFlowUsd),
    excludeMarketMakers,
    excludedMarketMakerCount,
  };
}

export interface OverviewLiquidationRiskItem {
  walletAddress: string;
  walletLabel: string;
  walletPinned: boolean;
  isMarketMaker: boolean;
  coin: string;
  ticker: string;
  dex: string;
  isHip3: boolean;
  hip3Badge: string | null;
  direction: PositionDirection;
  szi: number;
  absSize: number;
  entryPx: number;
  markPx: number;
  liquidationPx: number;
  distancePct: number;
  distanceDisplay: string;
  risk: 'HIGH' | 'MED';
  riskLabel: 'High' | 'Med';
  positionValueUsd: number;
  unrealizedPnlUsd: number;
  leverageValue: number;
  leverageType: string;
  isEstimated: boolean;
}

/**
 * Selects cross-wallet Perp positions nearing liquidation:
 * - Default (`includeMediumRisk: false`): strictly `HIGH` (`distancePct < 5%`).
 * - With `includeMediumRisk: true`: `HIGH` (`< 5%`) + `MED` (`5% <= distancePct < 10%`).
 * - Excludes any position with missing/null `liquidationPx` (`risk === 'NONE'`).
 * - Sorted strictly ascending by `distancePct` (closest to liquidation price first).
 */
export function selectLiquidationRiskPositions(params: {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  includeMediumRisk?: boolean;
  excludeMarketMakers?: boolean;
  liveMids?: Readonly<Record<string, string>>;
}): OverviewLiquidationRiskItem[] {
  const {
    wallets,
    snapshots,
    includeMediumRisk = false,
    excludeMarketMakers = false,
    liveMids,
  } = params;

  const walletByAddr = new Map<string, WatchlistWalletRecord>();
  for (const w of wallets) {
    if (excludeMarketMakers && isMarketMakerWallet(w)) continue;
    walletByAddr.set(normalizeWalletAddress(w.address), w);
  }

  const items: OverviewLiquidationRiskItem[] = [];

  for (const snap of snapshots) {
    const addr = normalizeWalletAddress(snap.address);
    const wallet = walletByAddr.get(addr);
    if (!wallet) continue;

    const isMM = isMarketMakerWallet(wallet);

    for (const pos of snap.positions) {
      const est = estimateLivePosition(pos, liveMids);
      const liq = est.liquidation;
      if (liq.liquidationPx === null || liq.distancePct === null) continue;
      if (liq.risk !== 'HIGH' && !(includeMediumRisk && liq.risk === 'MED')) {
        continue;
      }

      items.push({
        walletAddress: addr,
        walletLabel: wallet.label,
        walletPinned: wallet.pinned,
        isMarketMaker: isMM,
        coin: pos.coin,
        ticker: pos.ticker,
        dex: pos.dex,
        isHip3: pos.isHip3,
        hip3Badge: pos.hip3Badge,
        direction: pos.direction,
        szi: pos.szi,
        absSize: pos.absSize,
        entryPx: pos.entryPx,
        markPx: est.markPx,
        liquidationPx: liq.liquidationPx,
        distancePct: liq.distancePct,
        distanceDisplay: liq.distanceDisplay,
        risk: liq.risk,
        riskLabel: liq.risk === 'HIGH' ? 'High' : 'Med',
        positionValueUsd: est.positionValueUsd,
        unrealizedPnlUsd: est.unrealizedPnlUsd,
        leverageValue: pos.leverageValue,
        leverageType: pos.leverageType,
        isEstimated: est.isEstimated,
      });
    }
  }

  return items.sort((a, b) => {
    if (a.distancePct !== b.distancePct) {
      return a.distancePct - b.distancePct;
    }
    return b.positionValueUsd - a.positionValueUsd;
  });
}

export type UnifiedActivityFilterType = 'ALL' | 'PERP' | 'SPOT' | 'TRANSFER';
export type ActivityFeedSortMode = 'newest' | 'largestUsd';
export type LiquidationRiskSortMode = 'closestLiq' | 'largestSize';

export interface UnifiedFillActivityItem {
  id: string;
  kind: 'PERP' | 'SPOT' | 'OUTCOME';
  time: number;
  walletAddress: string;
  walletLabel: string;
  isMarketMaker: boolean;
  coin: string;
  displayName: string;
  baseSymbol: string;
  isHip3: boolean;
  hip3Badge: string | null;
  oid: number;
  fillCount: number;
  isFlip: boolean;
  badge: string;
  avgPx: number;
  totalSz: number;
  notionalUsd: number;
  closedPnlUsd: number;
  feeUsd: number;
  netRealizedPnlUsd: number;
}

export interface UnifiedTransferActivityItem {
  id: string;
  kind: 'TRANSFER';
  time: number;
  walletAddress: string;
  walletLabel: string;
  isMarketMaker: boolean;
  hash: string;
  deltaType: string;
  badge: string;
  direction: 'IN' | 'OUT' | 'INTERNAL';
  token: string;
  amount: number;
  notionalUsd: number;
  counterparty: string | null;
  hasDestination: boolean;
  isSelfTransfer: boolean;
  canMonitorCounterparty: boolean;
  counterpartyArkhamUrl: string | null;
  counterpartyHyperdashUrl: string | null;
  selfArkhamUrl: string | null;
}

export type UnifiedActivityItem = UnifiedFillActivityItem | UnifiedTransferActivityItem;

export interface UnifiedActivityFeedResult {
  items: UnifiedActivityItem[];
  totalMatchingCount: number;
  hasMore: boolean;
  page: number;
  pageSize: number;
  minNotionalUsd: number;
  typeFilter: UnifiedActivityFilterType;
  excludeMarketMakers: boolean;
  excludedMarketMakerCount: number;
}

interface FillGroupAccumulator {
  address: string;
  walletLabel: string;
  isMarketMaker: boolean;
  coin: string;
  oid: number;
  market: MarketKind;
  baseSymbol: string;
  displayName: string;
  isHip3: boolean;
  hip3Badge: string | null;
  dirs: Set<string>;
  firstDir: string;
  firstSide: string;
  totalSz: number;
  weightedPxSum: number;
  totalNotionalUsd: number;
  totalClosedPnlUsd: number;
  totalFeeUsd: number;
  latestTime: number;
  fillCount: number;
}

function deriveUnifiedFillBadge(acc: FillGroupAccumulator): { badge: string; isFlip: boolean } {
  if (acc.market === 'SPOT') {
    const isBuy =
      acc.firstDir === 'Buy' || (acc.firstDir !== 'Sell' && acc.firstSide === 'B');
    return { badge: isBuy ? 'SPOT BUY' : 'SPOT SELL', isFlip: false };
  }
  if (acc.market === 'OUTCOME') {
    return { badge: 'OUTCOME', isFlip: false };
  }

  for (const dir of acc.dirs) {
    if (dir.includes('>')) {
      return { badge: dir.toUpperCase(), isFlip: true };
    }
  }
  if (acc.dirs.has('Close Long') && acc.dirs.has('Open Short')) {
    return { badge: 'LONG > SHORT', isFlip: true };
  }
  if (acc.dirs.has('Close Short') && acc.dirs.has('Open Long')) {
    return { badge: 'SHORT > LONG', isFlip: true };
  }
  return { badge: (acc.firstDir || 'PERP').toUpperCase(), isFlip: false };
}

function finalizeFillGroups(
  groups: Iterable<FillGroupAccumulator>,
  minNotionalUsd: number,
): UnifiedFillActivityItem[] {
  const out: UnifiedFillActivityItem[] = [];
  for (const acc of groups) {
    if (acc.totalNotionalUsd < minNotionalUsd) continue;
    const { badge, isFlip } = deriveUnifiedFillBadge(acc);
    out.push({
      id: `fill:${acc.address}:${acc.coin}:${acc.oid}`,
      kind: acc.market,
      time: acc.latestTime,
      walletAddress: acc.address,
      walletLabel: acc.walletLabel,
      isMarketMaker: acc.isMarketMaker,
      coin: acc.coin,
      displayName: acc.displayName,
      baseSymbol: acc.baseSymbol,
      isHip3: acc.isHip3,
      hip3Badge: acc.hip3Badge,
      oid: acc.oid,
      fillCount: acc.fillCount,
      isFlip,
      badge,
      avgPx: acc.totalSz > 0 ? acc.weightedPxSum / acc.totalSz : 0,
      totalSz: acc.totalSz,
      notionalUsd: acc.totalNotionalUsd,
      closedPnlUsd: acc.totalClosedPnlUsd,
      feeUsd: acc.totalFeeUsd,
      netRealizedPnlUsd: acc.totalClosedPnlUsd - acc.totalFeeUsd,
    });
  }
  return out;
}

function toUnifiedTransferItem(
  entry: StoredLedgerRecord,
  wallet: WatchlistWalletRecord,
): UnifiedTransferActivityItem {
  const addr = normalizeWalletAddress(entry.address);
  const isWithdraw = entry.deltaType === 'withdraw';
  const counterparty =
    !isWithdraw && !entry.isSelfTransfer && entry.hasDestination && entry.counterparty
      ? entry.counterparty.toLowerCase()
      : null;
  const canMonitorCounterparty = Boolean(counterparty && counterparty !== addr);

  return {
    id: `ledger:${addr}:${entry.hash}:${entry.time}:${entry.deltaType}`,
    kind: 'TRANSFER',
    time: entry.time,
    walletAddress: addr,
    walletLabel: wallet.label,
    isMarketMaker: isMarketMakerWallet(wallet),
    hash: entry.hash,
    deltaType: entry.deltaType,
    badge: entry.badge,
    direction: entry.direction,
    token: entry.token,
    amount: entry.amount,
    notionalUsd: Math.abs(entry.usdcValue),
    counterparty,
    hasDestination: canMonitorCounterparty,
    isSelfTransfer: entry.isSelfTransfer,
    canMonitorCounterparty,
    counterpartyArkhamUrl:
      canMonitorCounterparty && counterparty ? getArkhamAddressUrl(counterparty) : null,
    counterpartyHyperdashUrl:
      canMonitorCounterparty && counterparty ? getHyperdashAddressUrl(counterparty) : null,
    selfArkhamUrl: isWithdraw ? getArkhamAddressUrl(addr) : null,
  };
}

function matchesUnifiedActivityQuery(
  item: UnifiedActivityItem,
  queryLower: string,
): boolean {
  if (!queryLower) return true;
  if (
    item.walletLabel.toLowerCase().includes(queryLower) ||
    item.walletAddress.toLowerCase().includes(queryLower) ||
    item.badge.toLowerCase().includes(queryLower)
  ) {
    return true;
  }
  if (item.kind === 'TRANSFER') {
    return (
      item.token.toLowerCase().includes(queryLower) ||
      (item.counterparty?.toLowerCase().includes(queryLower) ?? false)
    );
  }
  return (
    item.displayName.toLowerCase().includes(queryLower) ||
    item.coin.toLowerCase().includes(queryLower) ||
    item.baseSymbol.toLowerCase().includes(queryLower) ||
    (item.hip3Badge?.toLowerCase().includes(queryLower) ?? false)
  );
}

/**
 * Pure builder for the Overview Unified Activity Feed (Today WIB):
 * - Combines `fillsToday` (grouped per `(address, coin, oid)` BEFORE applying `minNotionalUsd`)
 *   and `ledgerToday` (`withdraw` without destination & `INTERNAL DEX` strictly preserved).
 * - Filters by type (`ALL | PERP | SPOT | TRANSFER`), `minNotionalUsd` (default $10,000),
 *   `excludeMarketMakers` (tag `MM` / `Market Maker`), `flipsOnly`, and full-day `searchQuery`.
 * - Paginates cleanly (`page * pageSize`, default 50 newest items + "Muat lebih banyak").
 */
export function buildUnifiedActivityFeed(params: {
  wallets: readonly WatchlistWalletRecord[];
  fillsToday: readonly StoredFillRecord[];
  ledgerToday: readonly StoredLedgerRecord[];
  spotLookup?: SpotMetaLookup | null;
  typeFilter?: UnifiedActivityFilterType;
  sortBy?: ActivityFeedSortMode;
  minNotionalUsd?: number;
  excludeMarketMakers?: boolean;
  flipsOnly?: boolean;
  searchQuery?: string;
  page?: number;
  pageSize?: number;
  nowMs?: number;
  startOfTodayWibMs?: number;
}): UnifiedActivityFeedResult {
  const {
    wallets,
    fillsToday,
    ledgerToday,
    spotLookup = null,
    typeFilter = 'ALL',
    sortBy = 'newest',
    minNotionalUsd = DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
    excludeMarketMakers = false,
    flipsOnly = false,
    searchQuery = '',
    page = 1,
    pageSize = DEFAULT_OVERVIEW_FEED_PAGE_SIZE,
    nowMs = Date.now(),
  } = params;

  const startOfTodayWibMs = params.startOfTodayWibMs ?? getStartOfTodayWibMs(nowMs);
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const safeMinNotional = Math.max(0, minNotionalUsd);
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const walletByAddr = new Map<string, WatchlistWalletRecord>();
  let excludedMarketMakerCount = 0;

  for (const w of wallets) {
    const addr = normalizeWalletAddress(w.address);
    if (excludeMarketMakers && isMarketMakerWallet(w)) {
      excludedMarketMakerCount++;
      continue;
    }
    walletByAddr.set(addr, w);
  }

  const combined: UnifiedActivityItem[] = [];

  // 1. Group fills per (address, coin, oid) BEFORE applying minNotionalUsd
  if (typeFilter !== 'TRANSFER') {
    const groups = new Map<string, FillGroupAccumulator>();

    for (const fill of fillsToday) {
      if (fill.time < startOfTodayWibMs) continue;
      if (typeFilter === 'PERP' && fill.market !== 'PERP') continue;
      if (typeFilter === 'SPOT' && fill.market !== 'SPOT') continue;

      const addr = normalizeWalletAddress(fill.address);
      const wallet = walletByAddr.get(addr);
      if (!wallet) continue;

      const key = `${addr}:${fill.coin}:${fill.oid}`;
      const px = Number(fill.px) || 0;
      const sz = Number(fill.sz) || 0;
      const notional = Number.isFinite(fill.notionalUsd)
        ? fill.notionalUsd
        : px * sz * (fill.quotePriceUsd || 1);
      const closedPnl = Number(fill.closedPnl) || 0;
      const feeUsd = Number.isFinite(fill.feeUsd) ? fill.feeUsd : 0;

      let acc = groups.get(key);
      if (!acc) {
        const resolved = resolveCoinDisplay(fill.coin, spotLookup ?? undefined);
        acc = {
          address: addr,
          walletLabel: wallet.label,
          isMarketMaker: isMarketMakerWallet(wallet),
          coin: fill.coin,
          oid: fill.oid,
          market: fill.market,
          baseSymbol: fill.baseSymbol || resolved.baseSymbol,
          displayName: resolved.displayName || fill.baseSymbol || fill.coin,
          isHip3: resolved.isHip3,
          hip3Badge: resolved.isHip3 ? `HIP-3 · ${resolved.dex}` : null,
          dirs: new Set<string>(),
          firstDir: fill.dir,
          firstSide: fill.side,
          totalSz: 0,
          weightedPxSum: 0,
          totalNotionalUsd: 0,
          totalClosedPnlUsd: 0,
          totalFeeUsd: 0,
          latestTime: fill.time,
          fillCount: 0,
        };
        groups.set(key, acc);
      }

      acc.dirs.add(fill.dir);
      acc.totalSz += sz;
      acc.weightedPxSum += px * sz;
      acc.totalNotionalUsd += notional;
      acc.totalClosedPnlUsd += closedPnl;
      acc.totalFeeUsd += feeUsd;
      if (fill.time > acc.latestTime) acc.latestTime = fill.time;
      acc.fillCount++;
    }

    combined.push(...finalizeFillGroups(groups.values(), safeMinNotional));
  }

  // 2. Include ledger transfers (preserving withdraw without destination & INTERNAL DEX)
  if (!flipsOnly && (typeFilter === 'ALL' || typeFilter === 'TRANSFER')) {
    for (const entry of ledgerToday) {
      if (entry.time < startOfTodayWibMs) continue;
      const addr = normalizeWalletAddress(entry.address);
      const wallet = walletByAddr.get(addr);
      if (!wallet) continue;

      const valueUsd = Math.abs(entry.usdcValue);
      if (valueUsd < safeMinNotional) continue;

      combined.push(toUnifiedTransferItem(entry, wallet));
    }
  }

  const finalMatched = combined.filter((item) => {
    if (flipsOnly && (item.kind === 'TRANSFER' || !item.isFlip)) return false;
    if (normalizedQuery && !matchesUnifiedActivityQuery(item, normalizedQuery)) return false;
    return true;
  });

  finalMatched.sort((a, b) => {
    if (sortBy === 'largestUsd') {
      if (b.notionalUsd !== a.notionalUsd) return b.notionalUsd - a.notionalUsd;
      return b.time - a.time;
    }
    if (b.time !== a.time) return b.time - a.time;
    return b.notionalUsd - a.notionalUsd;
  });

  const visibleLimit = safePage * safePageSize;

  return {
    items: finalMatched.slice(0, visibleLimit),
    totalMatchingCount: finalMatched.length,
    hasMore: finalMatched.length > visibleLimit,
    page: safePage,
    pageSize: safePageSize,
    minNotionalUsd: safeMinNotional,
    typeFilter,
    excludeMarketMakers,
    excludedMarketMakerCount,
  };
}

export const DEFAULT_FEED_MAX_FILLS_MATCHED = 1_500;
export const DEFAULT_FEED_MAX_FILLS_SCAN = 15_000;
export const DEFAULT_FEED_MAX_LEDGER_MATCHED = 500;
export const DEFAULT_FEED_MAX_LEDGER_SCAN = 5_000;

/**
 * High-speed, bounded, single-cursor Dexie loader for the Overview Unified Activity Feed:
 * - Replaces 44 sequential per-wallet scans with ONE reverse `time`-indexed query per table.
 * - Filters `allowedAddressSet` (excluding MM wallets when `excludeMarketMakers` is active)
 *   and `typeFilter` (`PERP`/`SPOT`) BEFORE `.limit()`, bounded by a safe `.until()` cursor cap
 *   so thousands of MM fills can NEVER push out non-MM whale activity!
 * - Never pre-filters individual raw fills by `minNotionalUsd` (strictly groups per `oid` first!).
 */
export async function loadUnifiedActivityFeedFromDb(
  db: TrackerDatabase,
  options: {
    wallets: readonly WatchlistWalletRecord[];
    spotLookup?: SpotMetaLookup | null;
    typeFilter?: UnifiedActivityFilterType;
    sortBy?: ActivityFeedSortMode;
    minNotionalUsd?: number;
    excludeMarketMakers?: boolean;
    flipsOnly?: boolean;
    searchQuery?: string;
    page?: number;
    pageSize?: number;
    nowMs?: number;
    startOfTodayWibMs?: number;
    maxFillsMatched?: number;
    maxFillsScan?: number;
    maxLedgerMatched?: number;
    maxLedgerScan?: number;
    chunkSize?: number;
    signal?: AbortSignal;
    yieldFn?: () => Promise<void>;
  },
): Promise<UnifiedActivityFeedResult> {
  const {
    wallets,
    spotLookup = null,
    typeFilter = 'ALL',
    sortBy = 'newest',
    minNotionalUsd = DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
    excludeMarketMakers = false,
    flipsOnly = false,
    searchQuery = '',
    page = 1,
    pageSize = DEFAULT_OVERVIEW_FEED_PAGE_SIZE,
    nowMs = Date.now(),
    signal,
  } = options;

  throwIfAborted(signal);
  const startOfTodayWibMs = options.startOfTodayWibMs ?? getStartOfTodayWibMs(nowMs);
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const safeMinNotional = Math.max(0, minNotionalUsd);
  const hasNarrowFilter = Boolean(
    searchQuery.trim() || flipsOnly || safeMinNotional >= 50_000 || sortBy === 'largestUsd',
  );

  const maxFillsMatched = Math.max(
    1,
    options.maxFillsMatched ??
      Math.max(
        hasNarrowFilter ? 6_000 : DEFAULT_FEED_MAX_FILLS_MATCHED,
        safePage * safePageSize * 8,
      ),
  );
  const maxFillsScan = Math.max(
    maxFillsMatched,
    options.maxFillsScan ?? (hasNarrowFilter ? 25_000 : DEFAULT_FEED_MAX_FILLS_SCAN),
  );
  const maxLedgerMatched = Math.max(
    1,
    options.maxLedgerMatched ??
      Math.max(
        hasNarrowFilter ? 1_500 : DEFAULT_FEED_MAX_LEDGER_MATCHED,
        safePage * safePageSize * 2,
      ),
  );
  const maxLedgerScan = Math.max(
    maxLedgerMatched,
    options.maxLedgerScan ?? (hasNarrowFilter ? 8_000 : DEFAULT_FEED_MAX_LEDGER_SCAN),
  );

  const allowedAddressSet = new Set<string>();
  for (const w of wallets) {
    if (excludeMarketMakers && isMarketMakerWallet(w)) continue;
    allowedAddressSet.add(normalizeWalletAddress(w.address));
  }

  let fillsToday: StoredFillRecord[] = [];
  let ledgerToday: StoredLedgerRecord[] = [];

  if (allowedAddressSet.size > 0) {
    const fillsPromise: Promise<StoredFillRecord[]> =
      typeFilter !== 'TRANSFER'
        ? (() => {
            let scanned = 0;
            return db.fillsToday
              .where('time')
              .aboveOrEqual(startOfTodayWibMs)
              .reverse()
              .until(() => {
                if (signal?.aborted) return true;
                scanned++;
                return scanned > maxFillsScan;
              })
              .filter((fill) => {
                if (flipsOnly && fill.market !== 'PERP') return false;
                if (typeFilter === 'PERP' && fill.market !== 'PERP') return false;
                if (typeFilter === 'SPOT' && fill.market !== 'SPOT') return false;
                return allowedAddressSet.has(fill.address.toLowerCase());
              })
              .limit(maxFillsMatched)
              .toArray();
          })()
        : Promise.resolve([]);

    const ledgerPromise: Promise<StoredLedgerRecord[]> =
      !flipsOnly && (typeFilter === 'ALL' || typeFilter === 'TRANSFER')
        ? (() => {
            let scanned = 0;
            return db.ledgerToday
              .where('time')
              .aboveOrEqual(startOfTodayWibMs)
              .reverse()
              .until(() => {
                if (signal?.aborted) return true;
                scanned++;
                return scanned > maxLedgerScan;
              })
              .filter((entry) => {
                if (!allowedAddressSet.has(entry.address.toLowerCase())) return false;
                return Math.abs(entry.usdcValue) >= safeMinNotional;
              })
              .limit(maxLedgerMatched)
              .toArray();
          })()
        : Promise.resolve([]);

    [fillsToday, ledgerToday] = await Promise.all([fillsPromise, ledgerPromise]);
  }

  throwIfAborted(signal);
  return buildUnifiedActivityFeed({
    wallets,
    fillsToday,
    ledgerToday,
    spotLookup,
    typeFilter,
    sortBy,
    minNotionalUsd: safeMinNotional,
    excludeMarketMakers,
    flipsOnly,
    searchQuery,
    page: safePage,
    pageSize: safePageSize,
    nowMs,
    startOfTodayWibMs,
  });
}
