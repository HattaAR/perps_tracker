export type WalletCategoryColor =
  | 'blue'
  | 'emerald'
  | 'purple'
  | 'amber'
  | 'orange'
  | 'rose'
  | 'cyan'
  | 'slate';

export interface WalletCategory {
  /** Stable unique identifier generated at creation time. */
  id: string;
  /** User-defined category name (1–40 chars). */
  name: string;
  /** Subtle accent color from the restrained matte dark-mode palette. */
  color: WalletCategoryColor;
  /** Creation timestamp (ms). */
  createdAt: number;
}

export interface WalletCategoryColorToken {
  id: WalletCategoryColor;
  label: string;
  dotHex: string;
  bgRgba: string;
  borderRgba: string;
  textHex: string;
}

export const WALLET_CATEGORY_COLOR_OPTIONS: readonly WalletCategoryColorToken[] = [
  {
    id: 'blue',
    label: 'Biru',
    dotHex: '#4B9CE2',
    bgRgba: 'rgba(75, 156, 226, 0.14)',
    borderRgba: 'rgba(75, 156, 226, 0.34)',
    textHex: '#8BC3F5',
  },
  {
    id: 'emerald',
    label: 'Hijau',
    dotHex: '#34D399',
    bgRgba: 'rgba(52, 211, 153, 0.13)',
    borderRgba: 'rgba(52, 211, 153, 0.32)',
    textHex: '#6EE7B7',
  },
  {
    id: 'purple',
    label: 'Ungu',
    dotHex: '#9B8AFB',
    bgRgba: 'rgba(155, 138, 251, 0.14)',
    borderRgba: 'rgba(155, 138, 251, 0.34)',
    textHex: '#C4B5FD',
  },
  {
    id: 'amber',
    label: 'Kuning',
    dotHex: '#F59E0B',
    bgRgba: 'rgba(245, 158, 11, 0.14)',
    borderRgba: 'rgba(245, 158, 11, 0.34)',
    textHex: '#FCD34D',
  },
  {
    id: 'orange',
    label: 'Oranye',
    dotHex: '#E88D48',
    bgRgba: 'rgba(232, 141, 72, 0.14)',
    borderRgba: 'rgba(232, 141, 72, 0.34)',
    textHex: '#FDBA74',
  },
  {
    id: 'rose',
    label: 'Merah Muda',
    dotHex: '#F472B6',
    bgRgba: 'rgba(244, 114, 182, 0.14)',
    borderRgba: 'rgba(244, 114, 182, 0.34)',
    textHex: '#F9A8D4',
  },
  {
    id: 'cyan',
    label: 'Sian',
    dotHex: '#38BDF8',
    bgRgba: 'rgba(56, 189, 248, 0.14)',
    borderRgba: 'rgba(56, 189, 248, 0.34)',
    textHex: '#7DD3FC',
  },
  {
    id: 'slate',
    label: 'Netral',
    dotHex: '#A1A1AA',
    bgRgba: 'rgba(255, 255, 255, 0.08)',
    borderRgba: 'rgba(255, 255, 255, 0.18)',
    textHex: '#D4D4D8',
  },
] as const;

const COLOR_TOKEN_MAP = new Map<WalletCategoryColor, WalletCategoryColorToken>(
  WALLET_CATEGORY_COLOR_OPTIONS.map((token) => [token.id, token]),
);

export const DEFAULT_WALLET_CATEGORY_COLOR: WalletCategoryColor = 'slate';

export function isWalletCategoryColor(value: unknown): value is WalletCategoryColor {
  return typeof value === 'string' && COLOR_TOKEN_MAP.has(value as WalletCategoryColor);
}

export function getWalletCategoryColorToken(
  color: WalletCategoryColor | string | undefined,
): WalletCategoryColorToken {
  if (color && COLOR_TOKEN_MAP.has(color as WalletCategoryColor)) {
    return COLOR_TOKEN_MAP.get(color as WalletCategoryColor)!;
  }
  return COLOR_TOKEN_MAP.get('blue')!;
}

export function createWalletCategoryId(nowMs = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `cat_${nowMs.toString(36)}_${rand}`;
}

export function normalizeCategoryIds(
  rawIds: readonly string[] | undefined | null,
  validCategoryIds?: ReadonlySet<string>,
): string[] {
  if (!Array.isArray(rawIds) || rawIds.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawIds) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    if (validCategoryIds && !validCategoryIds.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= 20) break;
  }
  return out;
}

export function walletHasCategory(
  wallet: { categoryIds?: readonly string[] } | null | undefined,
  categoryId: string,
): boolean {
  if (!wallet || !Array.isArray(wallet.categoryIds) || wallet.categoryIds.length === 0) {
    return false;
  }
  return wallet.categoryIds.includes(categoryId);
}
