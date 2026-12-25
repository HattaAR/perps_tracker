import { isStablecoinSymbol } from '../constants/stablecoins';
import type {
  MetaAndAssetCtxs,
  SpotMeta,
  SpotMetaAndAssetCtxs,
  SpotToken,
  SpotUniverseEntry,
} from '../schemas/hyperliquidApi';

export type MarketKind = 'PERP' | 'SPOT' | 'OUTCOME';

export interface SpotPairInfo {
  universeIndex: number;
  /** Raw Hyperliquid universe identifier used in `allMids` (e.g. `"PURR/USDC"`, `"@142"`). */
  universeName: string;
  /** Normalized human-readable pair name (e.g. `"PURR/USDC"`, `"UBTC/USDC"`, never `"#0"` or `"@142"`). */
  pairName: string;
  base: SpotToken;
  quote: SpotToken;
  isCanonical: boolean;
}

export interface SpotMetaLookup {
  tokenByIndex: ReadonlyMap<number, SpotToken>;
  tokenBySymbol: ReadonlyMap<string, SpotToken>;
  pairByUniverseName: ReadonlyMap<string, SpotPairInfo>;
  pairByPairName: ReadonlyMap<string, SpotPairInfo>;
  pairsByBaseTokenIndex: ReadonlyMap<number, readonly SpotPairInfo[]>;
}

export interface ResolvedCoin {
  rawCoin: string;
  market: MarketKind;
  isHip3: boolean;
  dex: string;
  /** Ticker/symbol of the primary asset (e.g. `"BTC"`, `"XYZ100"`, `"UBTC"`, `"#12"`). */
  baseSymbol: string;
  quoteSymbol: string | null;
  /** Primary display name (e.g. `"BTC"`, `"XYZ100"`, `"PURR"`, `"#12"`). */
  displayName: string;
  /** Normal pair display name for SPOT markets (e.g. `"PURR/USDC"`, `"UBTC/USDC"`), null otherwise. */
  pairName: string | null;
  /** Raw `allMids` key for SPOT markets (e.g. `"PURR/USDC"`, `"@142"`). */
  universeName: string | null;
  baseToken: SpotToken | null;
  quoteToken: SpotToken | null;
}

export type TokenPriceSource =
  | 'stablecoin'
  | 'spot-usdc'
  | 'spot-stablecoin'
  | 'spot-non-stable-quote'
  | 'perp-fallback'
  | 'unpriced';

export interface TokenPriceResolution {
  priceUsd: number;
  unpriced: boolean;
  source: TokenPriceSource;
  pairName?: string;
  universeName?: string;
}

function parsePositiveNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function makeFallbackToken(index: number, name: string): SpotToken {
  return {
    name,
    szDecimals: 0,
    weiDecimals: 0,
    index,
  };
}

/**
 * Builds fast lookup tables from Hyperliquid `spotMeta` so balances can be resolved
 * strictly via `b.token` (numeric index) and fills/orders via `@index` or `BASE/QUOTE`.
 */
export function buildSpotMetaLookup(spotMeta: SpotMeta): SpotMetaLookup {
  const tokenByIndex = new Map<number, SpotToken>();
  const tokenBySymbol = new Map<string, SpotToken>();

  for (const token of spotMeta.tokens) {
    tokenByIndex.set(token.index, token);
    const upper = token.name.toUpperCase();
    const existing = tokenBySymbol.get(upper);
    // Prefer canonical token or token index 0 (USDC) when symbols collide.
    if (
      !existing ||
      token.index === 0 ||
      (token.isCanonical && !existing.isCanonical)
    ) {
      tokenBySymbol.set(upper, token);
    }
  }

  const pairByUniverseName = new Map<string, SpotPairInfo>();
  const pairByPairName = new Map<string, SpotPairInfo>();
  const pairsByBaseMutable = new Map<number, SpotPairInfo[]>();

  for (const entry of spotMeta.universe) {
    const [baseIdx, quoteIdx] = entry.tokens;
    const base = tokenByIndex.get(baseIdx) ?? makeFallbackToken(baseIdx, `TOKEN_${baseIdx}`);
    const quote = tokenByIndex.get(quoteIdx) ?? makeFallbackToken(quoteIdx, `TOKEN_${quoteIdx}`);

    // Always construct normalized BASE/QUOTE pair name (e.g. PURR/USDC, never #0 or @142).
    const pairName = `${base.name}/${quote.name}`;
    const info: SpotPairInfo = {
      universeIndex: entry.index,
      universeName: entry.name,
      pairName,
      base,
      quote,
      isCanonical: Boolean(entry.isCanonical),
    };

    pairByUniverseName.set(entry.name, info);
    const pairKey = pairName.toUpperCase();
    if (!pairByPairName.has(pairKey) || info.isCanonical) {
      pairByPairName.set(pairKey, info);
    }

    const baseList = pairsByBaseMutable.get(baseIdx);
    if (baseList) {
      baseList.push(info);
    } else {
      pairsByBaseMutable.set(baseIdx, [info]);
    }
  }

  return {
    tokenByIndex,
    tokenBySymbol,
    pairByUniverseName,
    pairByPairName,
    pairsByBaseTokenIndex: pairsByBaseMutable,
  };
}

/**
 * Classifies a Hyperliquid `coin` string strictly per tech-spec.md section 4.3:
 * 1. `#...` -> `OUTCOME` (NEVER Perp Main or Spot)
 * 2. `@...` or `BASE/QUOTE` -> `SPOT` (normal pair name e.g. `PURR/USDC`, never `#0`)
 * 3. `dex:COIN` -> `PERP` (`isHip3: true`)
 * 4. Otherwise -> `PERP` (`isHip3: false`, Main Perp)
 */
export function resolveCoinDisplay(
  coin: string,
  spotLookup?: SpotMetaLookup,
): ResolvedCoin {
  const trimmed = coin.trim();

  // Rule 1: `#` prefix is strictly OUTCOME market
  if (trimmed.startsWith('#')) {
    return {
      rawCoin: trimmed,
      market: 'OUTCOME',
      isHip3: false,
      dex: '',
      baseSymbol: trimmed,
      quoteSymbol: null,
      displayName: trimmed,
      pairName: null,
      universeName: null,
      baseToken: null,
      quoteToken: null,
    };
  }

  // Rule 2: `@index` or `BASE/QUOTE` is SPOT market
  if (trimmed.startsWith('@') || trimmed.includes('/')) {
    const byUniverse = spotLookup?.pairByUniverseName.get(trimmed);
    const byPairName =
      byUniverse ?? spotLookup?.pairByPairName.get(trimmed.toUpperCase());

    if (byPairName) {
      return {
        rawCoin: trimmed,
        market: 'SPOT',
        isHip3: false,
        dex: '',
        baseSymbol: byPairName.base.name,
        quoteSymbol: byPairName.quote.name,
        displayName: byPairName.base.name,
        pairName: byPairName.pairName,
        universeName: byPairName.universeName,
        baseToken: byPairName.base,
        quoteToken: byPairName.quote,
      };
    }

    if (trimmed.includes('/')) {
      const [rawBase = trimmed, rawQuote = 'USDC'] = trimmed.split('/');
      const baseToken = spotLookup?.tokenBySymbol.get(rawBase.toUpperCase()) ?? null;
      const quoteToken = spotLookup?.tokenBySymbol.get(rawQuote.toUpperCase()) ?? null;
      return {
        rawCoin: trimmed,
        market: 'SPOT',
        isHip3: false,
        dex: '',
        baseSymbol: rawBase,
        quoteSymbol: rawQuote,
        displayName: rawBase,
        pairName: `${rawBase}/${rawQuote}`,
        universeName: trimmed,
        baseToken,
        quoteToken,
      };
    }

    return {
      rawCoin: trimmed,
      market: 'SPOT',
      isHip3: false,
      dex: '',
      baseSymbol: trimmed,
      quoteSymbol: null,
      displayName: trimmed,
      pairName: null,
      universeName: trimmed,
      baseToken: null,
      quoteToken: null,
    };
  }

  // Rule 3: `dex:TICKER` is HIP-3 Perp
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const dex = trimmed.slice(0, colonIdx);
    const ticker = trimmed.slice(colonIdx + 1);
    return {
      rawCoin: trimmed,
      market: 'PERP',
      isHip3: true,
      dex,
      baseSymbol: ticker,
      quoteSymbol: 'USDC',
      displayName: ticker,
      pairName: null,
      universeName: null,
      baseToken: null,
      quoteToken: null,
    };
  }

  // Rule 4: Main Perp
  return {
    rawCoin: trimmed,
    market: 'PERP',
    isHip3: false,
    dex: '',
    baseSymbol: trimmed,
    quoteSymbol: 'USDC',
    displayName: trimmed,
    pairName: null,
    universeName: null,
    baseToken: null,
    quoteToken: null,
  };
}

function getPairMid(pair: SpotPairInfo, allMids: Record<string, string>): number | null {
  return (
    parsePositiveNumber(allMids[pair.universeName]) ??
    parsePositiveNumber(allMids[pair.pairName])
  );
}

/**
 * Resolves a Spot token's USD price strictly via numeric `tokenIndex` (`b.token`)
 * against `spotMeta.universe` with priority:
 *   0. Token itself is USDC (index 0) or in `STABLECOIN_SYMBOLS` -> `$1`
 *   1. Spot pair quoted in USDC (`quote.index === 0`)
 *   2. Spot pair quoted in another stablecoin (`STABLECOIN_SYMBOLS`)
 *   3. Spot pair quoted in non-stablecoin -> `mid * resolveTokenUsdPrice(quote.index)`
 *   4. Fallback: matching Perp mid in `allMids`
 *   5. Unpriced (`priceUsd: 0, unpriced: true`)
 */
export function resolveTokenUsdPrice(
  tokenIndex: number,
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
  visited: ReadonlySet<number> = new Set(),
): TokenPriceResolution {
  const token = spotLookup.tokenByIndex.get(tokenIndex);

  if (tokenIndex === 0 || (token && isStablecoinSymbol(token.name))) {
    return { priceUsd: 1, unpriced: false, source: 'stablecoin' };
  }

  const pairs = spotLookup.pairsByBaseTokenIndex.get(tokenIndex) ?? [];

  // Priority 1: Quote is USDC (token index 0 or symbol USDC)
  for (const pair of pairs) {
    if (pair.quote.index === 0 || pair.quote.name.toUpperCase() === 'USDC') {
      const mid = getPairMid(pair, allMids);
      if (mid !== null) {
        return {
          priceUsd: mid,
          unpriced: false,
          source: 'spot-usdc',
          pairName: pair.pairName,
          universeName: pair.universeName,
        };
      }
    }
  }

  // Priority 2: Quote is another stablecoin in STABLECOIN_SYMBOLS
  for (const pair of pairs) {
    if (pair.quote.index !== 0 && isStablecoinSymbol(pair.quote.name)) {
      const mid = getPairMid(pair, allMids);
      if (mid !== null) {
        return {
          priceUsd: mid,
          unpriced: false,
          source: 'spot-stablecoin',
          pairName: pair.pairName,
          universeName: pair.universeName,
        };
      }
    }
  }

  // Priority 3: Quote is non-stablecoin -> multiply by quotePriceUsd (with cycle guard)
  const nextVisited = new Set(visited);
  nextVisited.add(tokenIndex);

  for (const pair of pairs) {
    if (
      pair.quote.index === 0 ||
      isStablecoinSymbol(pair.quote.name) ||
      nextVisited.has(pair.quote.index)
    ) {
      continue;
    }
    const mid = getPairMid(pair, allMids);
    if (mid === null) continue;

    const quoteResolution = resolveTokenUsdPrice(
      pair.quote.index,
      spotLookup,
      allMids,
      nextVisited,
    );
    if (!quoteResolution.unpriced && quoteResolution.priceUsd > 0) {
      return {
        priceUsd: mid * quoteResolution.priceUsd,
        unpriced: false,
        source: 'spot-non-stable-quote',
        pairName: pair.pairName,
        universeName: pair.universeName,
      };
    }
  }

  // Fallback: Perp mid if ticker matches
  if (token) {
    const perpMid =
      parsePositiveNumber(allMids[token.name]) ??
      parsePositiveNumber(allMids[token.name.toUpperCase()]);
    if (perpMid !== null) {
      return { priceUsd: perpMid, unpriced: false, source: 'perp-fallback' };
    }
  }

  return { priceUsd: 0, unpriced: true, source: 'unpriced' };
}

/**
 * Collects the exact minimal set of `allMids` keys that can influence USD pricing for the
 * given Spot token indices (direct pair `universeName`/`pairName`, non-stable quote pairs,
 * and perp ticker fallback). Used with `useLiveMidsForCoins` so Spot panels only re-render
 * when actually held tokens tick.
 */
export function collectSpotTokenMidKeys(
  tokenIndices: readonly number[],
  spotLookup: SpotMetaLookup | null | undefined,
): string[] {
  if (!spotLookup || tokenIndices.length === 0) return [];
  const keys = new Set<string>();
  const visited = new Set<number>();

  const visitToken = (tokenIndex: number) => {
    if (tokenIndex <= 0 || visited.has(tokenIndex)) return;
    visited.add(tokenIndex);

    const token = spotLookup.tokenByIndex.get(tokenIndex);
    if (token && isStablecoinSymbol(token.name)) return;

    const pairs = spotLookup.pairsByBaseTokenIndex.get(tokenIndex) ?? [];
    for (const pair of pairs) {
      keys.add(pair.universeName);
      keys.add(pair.pairName);
      if (pair.quote.index !== 0 && !isStablecoinSymbol(pair.quote.name)) {
        visitToken(pair.quote.index);
      }
    }

    if (token) {
      keys.add(token.name);
      keys.add(token.name.toUpperCase());
    }
  };

  for (const idx of tokenIndices) {
    visitToken(idx);
  }

  return Array.from(keys);
}

/**
 * Resolves a token's USD price from its ticker symbol (used for `feeToken` conversion
 * when the fee token is neither the fill's base nor quote token).
 */
export function resolveTokenUsdPriceBySymbol(
  symbol: string,
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
): TokenPriceResolution {
  const upper = symbol.trim().toUpperCase();
  if (!upper) {
    return { priceUsd: 0, unpriced: true, source: 'unpriced' };
  }
  if (isStablecoinSymbol(upper)) {
    return { priceUsd: 1, unpriced: false, source: 'stablecoin' };
  }

  const token = spotLookup.tokenBySymbol.get(upper);
  if (token) {
    return resolveTokenUsdPrice(token.index, spotLookup, allMids);
  }

  const fallbackMid =
    parsePositiveNumber(allMids[symbol.trim()]) ?? parsePositiveNumber(allMids[upper]);
  if (fallbackMid !== null) {
    return { priceUsd: fallbackMid, unpriced: false, source: 'perp-fallback' };
  }

  return { priceUsd: 0, unpriced: true, source: 'unpriced' };
}

/**
 * Builds an `allMids`-compatible map directly from `spotMetaAndAssetCtxs` and optional
 * `metaAndAssetCtxs` responses (using `midPx ?? markPx`).
 */
export function buildMidMapFromAssetCtxs(
  spotMetaAndAssetCtxs?: SpotMetaAndAssetCtxs,
  metaAndAssetCtxsList?: readonly MetaAndAssetCtxs[],
): Record<string, string> {
  const mids: Record<string, string> = {};

  if (spotMetaAndAssetCtxs) {
    const [spotMeta, spotCtxs] = spotMetaAndAssetCtxs;
    spotMeta.universe.forEach((entry: SpotUniverseEntry, idx: number) => {
      const ctx = spotCtxs[idx];
      if (!ctx) return;
      const px = ctx.midPx ?? ctx.markPx;
      const key = ctx.coin ?? entry.name;
      if (px && parsePositiveNumber(px) !== null) {
        mids[key] = px;
        if (entry.name !== key) {
          mids[entry.name] = px;
        }
      }
    });
  }

  if (metaAndAssetCtxsList) {
    for (const [perpMeta, perpCtxs] of metaAndAssetCtxsList) {
      perpMeta.universe.forEach((entry, idx) => {
        const ctx = perpCtxs[idx];
        if (!ctx) return;
        const px = ctx.midPx ?? ctx.markPx;
        if (px && parsePositiveNumber(px) !== null) {
          mids[entry.name] = px;
        }
      });
    }
  }

  return mids;
}
