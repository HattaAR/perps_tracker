import { isStablecoinSymbol } from '../constants/stablecoins';
import type {
  BorrowLendUserState,
  ClearinghouseState,
  SpotClearinghouseState,
  UserAbstractionMode,
} from '../schemas/hyperliquidApi';
import {
  resolveTokenUsdPrice,
  type SpotMetaLookup,
  type TokenPriceSource,
} from './spotMeta';

export type EquityCompleteness = 'complete' | 'incomplete';
export type BalanceStatusLabel = 'lengkap' | 'belum lengkap';

export interface PricedSpotBalance {
  tokenIndex: number;
  coin: string;
  symbol: string;
  isStablecoin: boolean;
  total: number;
  hold: number;
  available: number;
  priceUsd: number;
  priceSource: TokenPriceSource;
  unpriced: boolean;
  valueUsd: number;
  entryNtlUsd: number | null;
  avgBuyPxUsd: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
}

export interface SpotBalancesSummary {
  balances: PricedSpotBalance[];
  spotTotalUsd: number;
  spotStableUsd: number;
  spotNonStableUsd: number;
  unpricedTokens: string[];
}

export interface BorrowLendEntrySummary {
  tokenIndex: number;
  symbol: string;
  supply: number;
  borrow: number;
  priceUsd: number;
  supplyUsd: number;
  borrowUsd: number;
  netUsd: number;
  unpriced: boolean;
}

export interface BorrowLendSummary {
  entries: BorrowLendEntrySummary[];
  totalSupplyUsd: number;
  totalBorrowUsd: number;
  netBorrowLendUsd: number;
  unpricedTokens: string[];
}

export interface AccountEquityInput {
  mode: UserAbstractionMode;
  mainClearinghouse: ClearinghouseState;
  hip3Clearinghouses?: Readonly<Record<string, ClearinghouseState>>;
  spotState: SpotClearinghouseState;
  spotLookup: SpotMetaLookup;
  allMids: Record<string, string>;
  borrowLendState?: BorrowLendUserState;
  /**
   * Timestamp (ms) when `borrowLendUserState` was last fetched for this wallet.
   * For `unifiedAccount` and `portfolioMargin`, if this is `null` or `undefined`,
   * the balance status MUST be marked `"belum lengkap"`.
   */
  borrowLendFetchedAt?: number | null;
  /** Optional latest value from `portfolio.day.accountValueHistory` for reconciliation. */
  portfolioDayLatestUsd?: number | null;
}

export interface AccountEquityResult {
  mode: UserAbstractionMode;
  accountValueUsd: number;
  mainPerpAccountValueUsd: number;
  hip3PerpAccountValueUsd: number;
  /** Free withdrawable Perp margin reported by Hyperliquid `clearinghouseState.withdrawable`. */
  withdrawableUsd?: number | null;
  spotTotalUsd: number;
  spotStableUsd: number;
  spotNonStableUsd: number;
  netBorrowLendUsd: number;
  borrowLendSummary: BorrowLendSummary;
  spotSummary: SpotBalancesSummary;
  requiresBorrowLend: boolean;
  equityCompleteness: EquityCompleteness;
  balanceStatus: BalanceStatusLabel;
  reconciliationDeltaUsd: number | null;
}

function toFiniteNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Computes USD value for all Spot balances strictly via numeric `b.token` index lookup
 * against `spotMeta.universe`.
 */
export function calculateSpotBalances(
  spotState: SpotClearinghouseState,
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
): SpotBalancesSummary {
  const balances: PricedSpotBalance[] = [];
  const unpricedTokens: string[] = [];

  let spotTotalUsd = 0;
  let spotStableUsd = 0;
  let spotNonStableUsd = 0;

  for (const raw of spotState.balances) {
    const rawTokenIdx =
      typeof raw.token === 'number' && Number.isFinite(raw.token) ? raw.token : undefined;
    const tokenMeta =
      rawTokenIdx !== undefined
        ? spotLookup.tokenByIndex.get(rawTokenIdx)
        : spotLookup.tokenBySymbol.get(raw.coin.trim().toUpperCase());
    const resolvedTokenIndex = tokenMeta?.index ?? rawTokenIdx ?? -1;
    const symbol = tokenMeta?.name ?? raw.coin;
    const total = toFiniteNumber(raw.total);
    const hold = toFiniteNumber(raw.hold);
    const available = Math.max(0, total - hold);
    const isStablecoin = resolvedTokenIndex === 0 || isStablecoinSymbol(symbol);

    const priceRes =
      resolvedTokenIndex >= 0
        ? resolveTokenUsdPrice(resolvedTokenIndex, spotLookup, allMids)
        : { priceUsd: isStablecoin ? 1 : 0, unpriced: !isStablecoin, source: (isStablecoin ? 'stablecoin' : 'unpriced') as TokenPriceSource };
    const valueUsd = total * priceRes.priceUsd;

    if (priceRes.unpriced && total > 0) {
      unpricedTokens.push(symbol);
    }

    const parsedEntryNtl =
      raw.entryNtl !== undefined && raw.entryNtl !== '' ? Number(raw.entryNtl) : NaN;
    // Treat defaulted '0' / empty entryNtl as unknown basis unless strictly positive
    const entryNtlUsd = Number.isFinite(parsedEntryNtl) && parsedEntryNtl > 0 ? parsedEntryNtl : null;

    const avgBuyPxUsd =
      !isStablecoin && entryNtlUsd !== null && total > 0 ? entryNtlUsd / total : null;

    const unrealizedPnlUsd =
      !isStablecoin && entryNtlUsd !== null && !priceRes.unpriced
        ? valueUsd - entryNtlUsd
        : null;

    const unrealizedPnlPct =
      unrealizedPnlUsd !== null && entryNtlUsd !== null && entryNtlUsd > 0
        ? (unrealizedPnlUsd / entryNtlUsd) * 100
        : null;

    spotTotalUsd += valueUsd;
    if (isStablecoin) {
      spotStableUsd += valueUsd;
    } else {
      spotNonStableUsd += valueUsd;
    }

    balances.push({
      tokenIndex: resolvedTokenIndex,
      coin: raw.coin,
      symbol,
      isStablecoin,
      total,
      hold,
      available,
      priceUsd: priceRes.priceUsd,
      priceSource: priceRes.source,
      unpriced: priceRes.unpriced,
      valueUsd,
      entryNtlUsd,
      avgBuyPxUsd,
      unrealizedPnlUsd,
      unrealizedPnlPct,
    });
  }

  return {
    balances,
    spotTotalUsd,
    spotStableUsd,
    spotNonStableUsd,
    unpricedTokens,
  };
}

/**
 * Computes net Borrow/Lend equity: `Σ((supply.value - borrow.value) * tokenPriceUsd)`
 * via `tokenIndex` lookup.
 */
export function calculateNetBorrowLendUsd(
  borrowLendState: BorrowLendUserState | undefined,
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
): BorrowLendSummary {
  if (!borrowLendState || borrowLendState.tokenToState.length === 0) {
    return {
      entries: [],
      totalSupplyUsd: 0,
      totalBorrowUsd: 0,
      netBorrowLendUsd: 0,
      unpricedTokens: [],
    };
  }

  const entries: BorrowLendEntrySummary[] = [];
  const unpricedTokens: string[] = [];
  let totalSupplyUsd = 0;
  let totalBorrowUsd = 0;
  let netBorrowLendUsd = 0;

  for (const [tokenIndex, state] of borrowLendState.tokenToState) {
    const tokenMeta = spotLookup.tokenByIndex.get(tokenIndex);
    const symbol = tokenMeta?.name ?? `TOKEN_${tokenIndex}`;
    const supply = toFiniteNumber(state.supply.value);
    const borrow = toFiniteNumber(state.borrow.value);
    const priceRes = resolveTokenUsdPrice(tokenIndex, spotLookup, allMids);

    const supplyUsd = supply * priceRes.priceUsd;
    const borrowUsd = borrow * priceRes.priceUsd;
    const netUsd = (supply - borrow) * priceRes.priceUsd;

    if (priceRes.unpriced && (supply > 0 || borrow > 0)) {
      unpricedTokens.push(symbol);
    }

    totalSupplyUsd += supplyUsd;
    totalBorrowUsd += borrowUsd;
    netBorrowLendUsd += netUsd;

    entries.push({
      tokenIndex,
      symbol,
      supply,
      borrow,
      priceUsd: priceRes.priceUsd,
      supplyUsd,
      borrowUsd,
      netUsd,
      unpriced: priceRes.unpriced,
    });
  }

  return {
    entries,
    totalSupplyUsd,
    totalBorrowUsd,
    netBorrowLendUsd,
    unpricedTokens,
  };
}

export function isBorrowLendRequiredForMode(mode: UserAbstractionMode): boolean {
  return mode === 'unifiedAccount' || mode === 'portfolioMargin';
}

/**
 * Calculates total wallet equity across all 5 `userAbstraction` modes without double counting:
 * - `default` / `disabled`: `mainCh.accountValue + Σ(hip3Ch.accountValue) + spotTotalUsd`
 * - `unifiedAccount` / `portfolioMargin`: `spotTotalUsd + netBorrowLendUsd`
 *   (NEVER adds `clearinghouseState.accountValue` or Perp uPnL; marks status `"belum lengkap"`
 *   until `borrowLendUserState` has been fetched)
 * - `dexAbstraction` (legacy): `mainCh.accountValue + spotTotalUsd`
 *   (NEVER adds `hip3Ch.accountValue`)
 */
export function calculateAccountEquity(input: AccountEquityInput): AccountEquityResult {
  const {
    mode,
    mainClearinghouse,
    hip3Clearinghouses = {},
    spotState,
    spotLookup,
    allMids,
    borrowLendState,
    borrowLendFetchedAt,
    portfolioDayLatestUsd,
  } = input;

  const mainPerpAccountValueUsd = toFiniteNumber(mainClearinghouse.marginSummary.accountValue);
  let hip3PerpAccountValueUsd = 0;
  let withdrawableTotal = 0;
  let hasWithdrawable = false;

  if (
    mainClearinghouse.withdrawable !== undefined &&
    mainClearinghouse.withdrawable !== null &&
    mainClearinghouse.withdrawable !== ''
  ) {
    const parsed = Number(mainClearinghouse.withdrawable);
    if (Number.isFinite(parsed)) {
      withdrawableTotal += Math.max(0, parsed);
      hasWithdrawable = true;
    }
  }

  for (const ch of Object.values(hip3Clearinghouses)) {
    hip3PerpAccountValueUsd += toFiniteNumber(ch.marginSummary.accountValue);
    if (ch.withdrawable !== undefined && ch.withdrawable !== null && ch.withdrawable !== '') {
      const parsed = Number(ch.withdrawable);
      if (Number.isFinite(parsed)) {
        withdrawableTotal += Math.max(0, parsed);
        hasWithdrawable = true;
      }
    }
  }
  const withdrawableUsd = hasWithdrawable ? withdrawableTotal : null;

  const spotSummary = calculateSpotBalances(spotState, spotLookup, allMids);
  const borrowLendSummary = calculateNetBorrowLendUsd(borrowLendState, spotLookup, allMids);
  const requiresBorrowLend = isBorrowLendRequiredForMode(mode);

  let accountValueUsd = 0;
  let equityCompleteness: EquityCompleteness = 'complete';
  let balanceStatus: BalanceStatusLabel = 'lengkap';

  switch (mode) {
    case 'default':
    case 'disabled': {
      accountValueUsd =
        mainPerpAccountValueUsd + hip3PerpAccountValueUsd + spotSummary.spotTotalUsd;
      break;
    }
    case 'unifiedAccount':
    case 'portfolioMargin': {
      accountValueUsd = spotSummary.spotTotalUsd + borrowLendSummary.netBorrowLendUsd;
      const hasFetchedBorrowLend = borrowLendFetchedAt !== null && borrowLendFetchedAt !== undefined;
      if (!hasFetchedBorrowLend) {
        equityCompleteness = 'incomplete';
        balanceStatus = 'belum lengkap';
      }
      break;
    }
    case 'dexAbstraction': {
      accountValueUsd = mainPerpAccountValueUsd + spotSummary.spotTotalUsd;
      break;
    }
  }

  const reconciliationDeltaUsd =
    portfolioDayLatestUsd !== null &&
    portfolioDayLatestUsd !== undefined &&
    Number.isFinite(portfolioDayLatestUsd)
      ? accountValueUsd - portfolioDayLatestUsd
      : null;

  return {
    mode,
    accountValueUsd,
    mainPerpAccountValueUsd,
    hip3PerpAccountValueUsd,
    withdrawableUsd,
    spotTotalUsd: spotSummary.spotTotalUsd,
    spotStableUsd: spotSummary.spotStableUsd,
    spotNonStableUsd: spotSummary.spotNonStableUsd,
    netBorrowLendUsd: borrowLendSummary.netBorrowLendUsd,
    borrowLendSummary,
    spotSummary,
    requiresBorrowLend,
    equityCompleteness,
    balanceStatus,
    reconciliationDeltaUsd,
  };
}
