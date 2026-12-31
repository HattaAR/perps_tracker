import { z } from 'zod';

/**
 * Strict Zod schema for Watchlist Import / Export JSON backup (per tech-spec.md section 6.2).
 * Uses `.strict()` on root, category, and wallet objects so unexpected/corrupted keys are rejected cleanly.
 * Backward-compatible with legacy v1 exports that omit `categories` and `categoryIds`.
 */
export const WatchlistExportCategoryColorSchema = z.enum([
  'blue',
  'emerald',
  'purple',
  'amber',
  'orange',
  'rose',
  'cyan',
  'slate',
]);

export const WatchlistExportCategorySchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1, 'ID kategori wajib diisi')
      .max(64, 'ID kategori maksimal 64 karakter'),
    name: z
      .string()
      .trim()
      .min(1, 'Nama kategori wajib diisi')
      .max(40, 'Nama kategori maksimal 40 karakter'),
    color: WatchlistExportCategoryColorSchema.optional().default('slate'),
    createdAt: z
      .number()
      .int()
      .positive('createdAt kategori harus berupa timestamp bulat positif')
      .optional(),
  })
  .strict();

export const WatchlistExportWalletSchema = z
  .object({
    address: z
      .string()
      .trim()
      .regex(/^0x[a-fA-F0-9]{40}$/, 'Format alamat 0x tidak valid (wajib 42 karakter hex)'),
    label: z.string().max(80, 'Label maksimal 80 karakter'),
    note: z.string().max(300, 'Catatan maksimal 300 karakter').default(''),
    tags: z
      .array(z.string().max(32, 'Tag maksimal 32 karakter'))
      .max(10, 'Maksimal 10 tag per wallet')
      .default([]),
    categoryIds: z
      .array(z.string().trim().min(1).max(64, 'ID kategori maksimal 64 karakter'))
      .max(20, 'Maksimal 20 kategori per wallet')
      .optional(),
    pinned: z.boolean().default(false),
    addedAt: z.number().int().positive('addedAt harus berupa timestamp bulat positif'),
  })
  .strict();

export const WatchlistExportSchema = z
  .object({
    schemaVersion: z.literal(1),
    exportedAt: z.string().datetime({ message: 'exportedAt harus berupa ISO datetime valid' }),
    categories: z
      .array(WatchlistExportCategorySchema)
      .max(50, 'Maksimal 50 kategori')
      .optional(),
    wallets: z.array(WatchlistExportWalletSchema),
  })
  .strict();

export type WatchlistExportCategory = z.infer<typeof WatchlistExportCategorySchema>;
export type WatchlistExportWallet = z.infer<typeof WatchlistExportWalletSchema>;
export type WatchlistExportPayload = z.infer<typeof WatchlistExportSchema>;

export interface WatchlistValidationIssue {
  path: string;
  message: string;
  formatted: string;
}

export type WatchlistJsonParseResult =
  | { success: true; data: WatchlistExportPayload }
  | { success: false; error: string; issues: WatchlistValidationIssue[] };

function formatIssuePath(pathSegments: ReadonlyArray<string | number>): string {
  if (pathSegments.length === 0) return 'root';
  return pathSegments
    .map((seg, i) => {
      if (typeof seg === 'number') return `[${seg}]`;
      return i === 0 ? seg : `.${seg}`;
    })
    .join('');
}

export function parseWatchlistExportJson(rawJson: string): WatchlistJsonParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const message =
      err instanceof Error ? `JSON tidak valid: ${err.message}` : 'Sintaks JSON tidak valid';
    return {
      success: false,
      error: message,
      issues: [{ path: 'root', message, formatted: `root — ${message}` }],
    };
  }

  const result = WatchlistExportSchema.safeParse(parsed);
  if (!result.success) {
    const issues: WatchlistValidationIssue[] = result.error.issues.map((issue) => {
      const path = formatIssuePath(issue.path);
      const message = issue.message;
      return {
        path,
        message,
        formatted: `${path} — ${message}`,
      };
    });

    return {
      success: false,
      error: issues.map((item) => item.formatted).join('; '),
      issues,
    };
  }

  return { success: true, data: result.data };
}
