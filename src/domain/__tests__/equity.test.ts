import { describe, expect, it } from 'vitest';
import type {
  BorrowLendUserState,
  ClearinghouseState,
  SpotClearinghouseState,
  SpotMeta,
} from '../../schemas/hyperliquidApi';
import { calculateAccountEquity } from '../equity';
import { buildSpotMetaLookup } from '../spotMeta';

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

const LOOKUP = buildSpotMetaLookup(SPOT_META);
const ALL_MIDS: Record<string, string> = {
  '@107': '30',
  '@142': '100000',
};

function makeCh(accountValue: string): ClearinghouseState {
  return {
    marginSummary: {
      accountValue,
      totalNtlPos: '0',
      totalRawUsd: accountValue,
      totalMarginUsed: '0',
    },
    assetPositions: [],
  };
}

const SPOT_STATE: SpotClearinghouseState = {
  balances: [
    { coin: 'USDC', token: 0, total: '1000000', hold: '100000' }, // $1,000,000
    { coin: 'UBTC', token: 197, total: '2.5', hold: '0', entryNtl: '200000' }, // $250,000 (+$50k uPnL)
  ],
};

describe('calculateAccountEquity across all 5 userAbstraction modes', () => {
  it('default mode sums mainPerp + hip3Perp + spotTotal without missing HIP-3', () => {
    const res = calculateAccountEquity({
      mode: 'default',
      mainClearinghouse: makeCh('500000'),
      hip3Clearinghouses: { xyz: makeCh('125000'), flx: makeCh('25000') },
      spotState: SPOT_STATE,
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
    });

    // 500k + (125k + 25k) + (1,000k + 250k) = 1,900,000
    expect(res.accountValueUsd).toBeCloseTo(1_900_000, 6);
    expect(res.equityCompleteness).toBe('complete');
    expect(res.balanceStatus).toBe('lengkap');
    expect(res.spotStableUsd).toBeCloseTo(1_000_000, 6);
    expect(res.spotNonStableUsd).toBeCloseTo(250_000, 6);
  });

  it('disabled mode matches default mode and sums mainPerp + hip3Perp + spotTotal', () => {
    const res = calculateAccountEquity({
      mode: 'disabled',
      mainClearinghouse: makeCh('28940000'),
      hip3Clearinghouses: { xyz: makeCh('14600000') },
      spotState: {
        balances: [{ coin: 'USDC', token: 0, total: '36690000', hold: '0' }],
      },
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
    });

    expect(res.accountValueUsd).toBeCloseTo(80_230_000, 6);
    expect(res.balanceStatus).toBe('lengkap');
  });

  it('unifiedAccount uses spotTotal + netBorrowLend ONLY (no double counting Perp) and marks "belum lengkap" before borrowLend fetch', () => {
    // Before borrowLendUserState has been fetched
    const incomplete = calculateAccountEquity({
      mode: 'unifiedAccount',
      mainClearinghouse: makeCh('9820000'), // MUST NOT be added!
      hip3Clearinghouses: { xyz: makeCh('500000') }, // MUST NOT be added!
      spotState: SPOT_STATE,
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
      borrowLendState: null,
      borrowLendFetchedAt: null,
    });

    expect(incomplete.accountValueUsd).toBeCloseTo(1_250_000, 6);
    expect(incomplete.requiresBorrowLend).toBe(true);
    expect(incomplete.equityCompleteness).toBe('incomplete');
    expect(incomplete.balanceStatus).toBe('belum lengkap');

    // After borrowLendUserState is fetched: supply 32 UBTC ($3.2M) + borrow 700,000 USDC (-$700k) = +$2.5M
    const borrowLend: BorrowLendUserState = {
      tokenToState: [
        [0, { borrow: { basis: '700000', value: '700000' }, supply: { basis: '0', value: '0' } }],
        [197, { borrow: { basis: '0', value: '0' }, supply: { basis: '32', value: '32' } }],
      ],
    };

    const complete = calculateAccountEquity({
      mode: 'unifiedAccount',
      mainClearinghouse: makeCh('9820000'),
      hip3Clearinghouses: { xyz: makeCh('500000') },
      spotState: SPOT_STATE,
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
      borrowLendState: borrowLend,
      borrowLendFetchedAt: 1_766_660_000_000,
    });

    // 1,250,000 (spot) + 2,500,000 (net borrow/lend) = 3,750,000
    expect(complete.netBorrowLendUsd).toBeCloseTo(2_500_000, 6);
    expect(complete.accountValueUsd).toBeCloseTo(3_750_000, 6);
    expect(complete.equityCompleteness).toBe('complete');
    expect(complete.balanceStatus).toBe('lengkap');
  });

  it('portfolioMargin behaves identically to unifiedAccount and marks "belum lengkap" until borrowLend is fetched', () => {
    const pending = calculateAccountEquity({
      mode: 'portfolioMargin',
      mainClearinghouse: makeCh('400000'),
      spotState: SPOT_STATE,
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
      borrowLendFetchedAt: undefined,
    });

    expect(pending.accountValueUsd).toBeCloseTo(1_250_000, 6);
    expect(pending.balanceStatus).toBe('belum lengkap');
    expect(pending.equityCompleteness).toBe('incomplete');

    const fetchedEmpty = calculateAccountEquity({
      mode: 'portfolioMargin',
      mainClearinghouse: makeCh('400000'),
      spotState: SPOT_STATE,
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
      borrowLendState: { tokenToState: [] },
      borrowLendFetchedAt: 1_766_660_000_000,
    });

    expect(fetchedEmpty.accountValueUsd).toBeCloseTo(1_250_000, 6);
    expect(fetchedEmpty.balanceStatus).toBe('lengkap');
    expect(fetchedEmpty.equityCompleteness).toBe('complete');
  });

  it('dexAbstraction (legacy) sums mainPerp + spotTotal and excludes hip3Perp to prevent double counting', () => {
    const res = calculateAccountEquity({
      mode: 'dexAbstraction',
      mainClearinghouse: makeCh('800000'),
      hip3Clearinghouses: { xyz: makeCh('350000') }, // MUST NOT be added!
      spotState: SPOT_STATE,
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
      portfolioDayLatestUsd: 2_050_000,
    });

    // 800k (main) + 1,250k (spot) = 2,050,000
    expect(res.accountValueUsd).toBeCloseTo(2_050_000, 6);
    expect(res.reconciliationDeltaUsd).toBeCloseTo(0, 6);
    expect(res.balanceStatus).toBe('lengkap');
  });

  it('computes Spot average buy price and unrealized PnL for non-stablecoins only', () => {
    const res = calculateAccountEquity({
      mode: 'default',
      mainClearinghouse: makeCh('0'),
      spotState: SPOT_STATE,
      spotLookup: LOOKUP,
      allMids: ALL_MIDS,
    });

    const usdc = res.spotSummary.balances.find((b) => b.tokenIndex === 0)!;
    const ubtc = res.spotSummary.balances.find((b) => b.tokenIndex === 197)!;

    expect(usdc.isStablecoin).toBe(true);
    expect(usdc.avgBuyPxUsd).toBeNull();
    expect(usdc.unrealizedPnlUsd).toBeNull();

    expect(ubtc.isStablecoin).toBe(false);
    expect(ubtc.avgBuyPxUsd).toBeCloseTo(80_000, 6);
    expect(ubtc.unrealizedPnlUsd).toBeCloseTo(50_000, 6);
    expect(ubtc.unrealizedPnlPct).toBeCloseTo(25, 6);
  });
});
