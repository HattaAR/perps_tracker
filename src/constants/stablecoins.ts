/**
 * Verified list of true stablecoin symbols from live Hyperliquid `spotMeta.tokens` (528 tokens).
 *
 * IMPORTANT: Non-stablecoins whose ticker happens to contain "USD" or "EUR"
 * (such as `NEURAL` = NeuralAI and `USDUC` = "Unstable Coin") MUST NOT be added here.
 */
export const STABLECOIN_SYMBOLS: ReadonlySet<string> = new Set([
  'USDC',
  'USDT',
  'USDT0',
  'USDE',
  'HUSDE',
  'USDH',
  'USDHL',
  'USDG',
  'USDXL',
  'FEUSD',
  'HUSD',
  'DUSD',
  'USDY',
  'USDN',
  'WUSDN',
  'RLUSD',
  'USDV',
  'DAI',
  'FDUSD',
  'USDS',
  'PYUSD',
  'TUSD',
  'EUR',
  'PEUR',
]);

export function isStablecoinSymbol(symbol: string | null | undefined): boolean {
  if (!symbol) return false;
  return STABLECOIN_SYMBOLS.has(symbol.trim().toUpperCase());
}
