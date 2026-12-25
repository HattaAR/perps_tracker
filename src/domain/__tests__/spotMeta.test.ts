import { describe, expect, it } from 'vitest';
import { isStablecoinSymbol, STABLECOIN_SYMBOLS } from '../../constants/stablecoins';
import type { MetaAndAssetCtxs, SpotMeta, SpotMetaAndAssetCtxs } from '../../schemas/hyperliquidApi';
import {
  buildMidMapFromAssetCtxs,
  buildSpotMetaLookup,
  resolveCoinDisplay,
  resolveTokenUsdPrice,
  resolveTokenUsdPriceBySymbol,
} from '../spotMeta';

const SAMPLE_SPOT_META: SpotMeta = {
  tokens: [
    { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0, isCanonical: true },
    { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1, isCanonical: true },
    { name: 'UBTC', szDecimals: 5, weiDecimals: 8, index: 197, isCanonical: true },
    { name: 'HYPE', szDecimals: 2, weiDecimals: 8, index: 150, isCanonical: true },
    { name: 'USDT0', szDecimals: 2, weiDecimals: 8, index: 268, isCanonical: true },
    { name: 'ALT_STABLE_QUOTED', szDecimals: 2, weiDecimals: 8, index: 300, isCanonical: true },
    { name: 'MEME_HYPE_QUOTED', szDecimals: 2, weiDecimals: 8, index: 301, isCanonical: true },
    { name: 'CYCLE_A', szDecimals: 2, weiDecimals: 8, index: 400, isCanonical: true },
    { name: 'CYCLE_B', szDecimals: 2, weiDecimals: 8, index: 401, isCanonical: true },
    { name: 'SOL', szDecimals: 2, weiDecimals: 8, index: 402, isCanonical: true },
    { name: 'ORPHAN', szDecimals: 2, weiDecimals: 8, index: 403, isCanonical: true },
    { name: 'NEURAL', szDecimals: 2, weiDecimals: 8, index: 404, isCanonical: true },
    { name: 'USDUC', szDecimals: 2, weiDecimals: 8, index: 405, isCanonical: true },
  ],
  universe: [
    { tokens: [1, 0], name: 'PURR/USDC', index: 0, isCanonical: true },
    { tokens: [150, 0], name: '@107', index: 107, isCanonical: true },
    { tokens: [197, 0], name: '@142', index: 142, isCanonical: true },
    { tokens: [300, 268], name: '@300', index: 300, isCanonical: true },
    { tokens: [301, 150], name: '@301', index: 301, isCanonical: true },
    { tokens: [400, 401], name: '@400', index: 400, isCanonical: true },
    { tokens: [401, 400], name: '@401', index: 401, isCanonical: true },
    { tokens: [404, 0], name: '@404', index: 404, isCanonical: true },
    { tokens: [405, 0], name: '@405', index: 405, isCanonical: true },
  ],
};

describe('STABLECOIN_SYMBOLS', () => {
  it('includes true stablecoins and strictly excludes NEURAL and USDUC', () => {
    expect(STABLECOIN_SYMBOLS.has('USDC')).toBe(true);
    expect(STABLECOIN_SYMBOLS.has('USDT0')).toBe(true);
    expect(STABLECOIN_SYMBOLS.has('USDE')).toBe(true);
    expect(isStablecoinSymbol('usdc')).toBe(true);
    expect(isStablecoinSymbol('NEURAL')).toBe(false);
    expect(isStablecoinSymbol('USDUC')).toBe(false);
    expect(isStablecoinSymbol('neural')).toBe(false);
    expect(isStablecoinSymbol('usduc')).toBe(false);
  });
});

describe('resolveCoinDisplay & market classification', () => {
  const lookup = buildSpotMetaLookup(SAMPLE_SPOT_META);

  it('classifies # prefixed coins strictly as OUTCOME (never Perp or Spot)', () => {
    const out12 = resolveCoinDisplay('#12', lookup);
    expect(out12.market).toBe('OUTCOME');
    expect(out12.isHip3).toBe(false);
    expect(out12.displayName).toBe('#12');
    expect(out12.pairName).toBeNull();

    const out0 = resolveCoinDisplay('#0', lookup);
    expect(out0.market).toBe('OUTCOME');
    expect(out0.pairName).toBeNull();
  });

  it('resolves SPOT pairs with normal BASE/QUOTE pair names (e.g. PURR/USDC, UBTC/USDC, never #0)', () => {
    const purr = resolveCoinDisplay('PURR/USDC', lookup);
    expect(purr.market).toBe('SPOT');
    expect(purr.baseSymbol).toBe('PURR');
    expect(purr.quoteSymbol).toBe('USDC');
    expect(purr.pairName).toBe('PURR/USDC');
    expect(purr.universeName).toBe('PURR/USDC');

    const ubtc = resolveCoinDisplay('@142', lookup);
    expect(ubtc.market).toBe('SPOT');
    expect(ubtc.baseSymbol).toBe('UBTC');
    expect(ubtc.quoteSymbol).toBe('USDC');
    expect(ubtc.displayName).toBe('UBTC');
    expect(ubtc.pairName).toBe('UBTC/USDC');
    expect(ubtc.universeName).toBe('@142');
  });

  it('classifies HIP-3 and Main Perp coins accurately', () => {
    const hip3 = resolveCoinDisplay('xyz:XYZ100', lookup);
    expect(hip3.market).toBe('PERP');
    expect(hip3.isHip3).toBe(true);
    expect(hip3.dex).toBe('xyz');
    expect(hip3.baseSymbol).toBe('XYZ100');

    const main = resolveCoinDisplay('BTC', lookup);
    expect(main.market).toBe('PERP');
    expect(main.isHip3).toBe(false);
    expect(main.dex).toBe('');
    expect(main.baseSymbol).toBe('BTC');
  });
});

describe('resolveTokenUsdPrice (via numeric token index)', () => {
  const lookup = buildSpotMetaLookup(SAMPLE_SPOT_META);
  const allMids: Record<string, string> = {
    'PURR/USDC': '0.25',
    '@107': '30.5', // HYPE/USDC
    '@142': '95000', // UBTC/USDC
    '@300': '2.4', // ALT_STABLE_QUOTED/USDT0
    '@301': '0.5', // MEME_HYPE_QUOTED/HYPE -> 0.5 * 30.5 = 15.25
    '@400': '2',
    '@401': '0.5',
    SOL: '185.2',
  };

  it('prices USDC and other stablecoins at $1', () => {
    expect(resolveTokenUsdPrice(0, lookup, allMids)).toMatchObject({
      priceUsd: 1,
      unpriced: false,
      source: 'stablecoin',
    });
    expect(resolveTokenUsdPrice(268, lookup, allMids)).toMatchObject({
      priceUsd: 1,
      unpriced: false,
      source: 'stablecoin',
    });
  });

  it('prioritizes USDC -> stablecoin -> non-stablecoin * quotePriceUsd -> perp fallback', () => {
    // Priority 1: USDC quote
    expect(resolveTokenUsdPrice(1, lookup, allMids)).toMatchObject({
      priceUsd: 0.25,
      source: 'spot-usdc',
      pairName: 'PURR/USDC',
    });
    expect(resolveTokenUsdPrice(197, lookup, allMids)).toMatchObject({
      priceUsd: 95000,
      source: 'spot-usdc',
      pairName: 'UBTC/USDC',
    });

    // Priority 2: other stablecoin quote (USDT0)
    expect(resolveTokenUsdPrice(300, lookup, allMids)).toMatchObject({
      priceUsd: 2.4,
      source: 'spot-stablecoin',
    });

    // Priority 3: non-stablecoin quote (HYPE -> 0.5 * 30.5 = 15.25)
    const nonStableQuoted = resolveTokenUsdPrice(301, lookup, allMids);
    expect(nonStableQuoted.source).toBe('spot-non-stable-quote');
    expect(nonStableQuoted.priceUsd).toBeCloseTo(15.25, 8);
    expect(nonStableQuoted.unpriced).toBe(false);

    // Fallback: perp mid matching ticker
    expect(resolveTokenUsdPrice(402, lookup, allMids)).toMatchObject({
      priceUsd: 185.2,
      source: 'perp-fallback',
    });
  });

  it('prevents infinite recursion on circular non-stablecoin quotes and flags unpriced tokens', () => {
    const cycleRes = resolveTokenUsdPrice(400, lookup, allMids);
    expect(cycleRes.unpriced).toBe(true);
    expect(cycleRes.priceUsd).toBe(0);

    const orphanRes = resolveTokenUsdPrice(403, lookup, allMids);
    expect(orphanRes.unpriced).toBe(true);
    expect(orphanRes.priceUsd).toBe(0);
  });

  it('resolves token price by symbol for feeToken conversion', () => {
    expect(resolveTokenUsdPriceBySymbol('HYPE', lookup, allMids).priceUsd).toBe(30.5);
    expect(resolveTokenUsdPriceBySymbol('MEME_HYPE_QUOTED', lookup, allMids).priceUsd).toBeCloseTo(
      15.25,
      8,
    );
  });

  it('builds a combined mid map from spotMetaAndAssetCtxs and metaAndAssetCtxs', () => {
    const spotTuple: SpotMetaAndAssetCtxs = [
      {
        tokens: SAMPLE_SPOT_META.tokens.slice(0, 3),
        universe: [
          { tokens: [1, 0], name: 'PURR/USDC', index: 0 },
          { tokens: [197, 0], name: '@142', index: 142 },
        ],
      },
      [
        { coin: 'PURR/USDC', midPx: '0.31', markPx: '0.30' },
        { coin: '@142', midPx: null, markPx: '94500' },
      ],
    ];
    const perpTuple: MetaAndAssetCtxs = [
      { universe: [{ name: 'BTC', szDecimals: 5 }] },
      [{ midPx: '94600', markPx: '94590' }],
    ];

    const mids = buildMidMapFromAssetCtxs(spotTuple, [perpTuple]);
    expect(mids['PURR/USDC']).toBe('0.31');
    expect(mids['@142']).toBe('94500');
    expect(mids['BTC']).toBe('94600');
  });
});
