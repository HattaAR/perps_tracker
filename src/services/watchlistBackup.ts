import {
  normalizeWalletAddress,
  type TrackerDatabase,
  type WatchlistWalletRecord,
} from '../db/trackerDb';
import {
  DEFAULT_WALLET_CATEGORY_COLOR,
  isWalletCategoryColor,
  normalizeCategoryIds,
  type WalletCategory,
} from '../domain/categories';
import {
  parseWatchlistExportJson,
  WatchlistExportSchema,
  type WatchlistExportCategory,
  type WatchlistExportPayload,
  type WatchlistExportWallet,
  type WatchlistValidationIssue,
} from '../schemas/watchlistExport';

export type WatchlistImportMode = 'merge' | 'replace';

export interface WatchlistImportOptions {
  /** Current user-defined categories stored locally, used for lossless merge & ID remapping. */
  existingCategories?: readonly WalletCategory[];
  /**
   * Only applies in `merge` mode: when true, updates `label`, `categoryIds`, and `pinned`
   * on wallets that already exist in the watchlist so laptop <-> mobile sync stays seamless.
   */
  updateExistingMetadata?: boolean;
}

export interface WatchlistImportResult {
  ok: boolean;
  mode: WatchlistImportMode;
  addedCount: number;
  updatedCount?: number;
  skippedCount: number;
  replacedCount: number;
  totalCount: number;
  categoriesAddedCount?: number;
  categories?: WalletCategory[];
  wallets: WatchlistWalletRecord[];
  error: string | null;
  issues: WatchlistValidationIssue[];
}

export interface ExportableWalletLike {
  address: string;
  label: string;
  note?: string;
  tags?: string[];
  categoryIds?: string[];
  pinned?: boolean;
  addedAt: number;
}

/**
 * Builds a schema-verified strict Watchlist Export payload (schemaVersion 1),
 * including user-defined dynamic categories and wallet category links.
 */
export function buildWatchlistExportPayload(
  wallets: readonly ExportableWalletLike[],
  exportedAtDate = new Date(),
  categories: readonly WalletCategory[] = [],
): WatchlistExportPayload {
  const sanitizedCategories: WatchlistExportCategory[] = [];
  const seenCategoryIds = new Set<string>();

  for (const cat of categories) {
    const id = cat.id.trim().slice(0, 64);
    const name = cat.name.trim().slice(0, 40);
    if (!id || !name || seenCategoryIds.has(id)) continue;
    seenCategoryIds.add(id);
    sanitizedCategories.push({
      id,
      name,
      color: isWalletCategoryColor(cat.color) ? cat.color : DEFAULT_WALLET_CATEGORY_COLOR,
      createdAt: Math.max(1, Math.trunc(cat.createdAt || Date.now())),
    });
    if (sanitizedCategories.length >= 50) break;
  }

  const payload: WatchlistExportPayload = {
    schemaVersion: 1,
    exportedAt: exportedAtDate.toISOString(),
    ...(sanitizedCategories.length > 0 ? { categories: sanitizedCategories } : {}),
    wallets: wallets.map((w): WatchlistExportWallet => {
      const validCatIds = normalizeCategoryIds(w.categoryIds, seenCategoryIds);
      return {
        address: normalizeWalletAddress(w.address),
        label: w.label.slice(0, 80),
        note: (w.note ?? '').slice(0, 300),
        tags: (w.tags ?? []).slice(0, 10).map((t) => t.slice(0, 32)),
        ...(validCatIds.length > 0 ? { categoryIds: validCatIds } : {}),
        pinned: Boolean(w.pinned),
        addedAt: Math.max(1, Math.trunc(w.addedAt)),
      };
    }),
  };

  // Self-validate with strict schema so exports are guaranteed importable
  return WatchlistExportSchema.parse(payload);
}

export function serializeWatchlistExportJson(
  wallets: readonly ExportableWalletLike[],
  exportedAtDate = new Date(),
  categories: readonly WalletCategory[] = [],
): string {
  return JSON.stringify(
    buildWatchlistExportPayload(wallets, exportedAtDate, categories),
    null,
    2,
  );
}

/**
 * Exports all wallets currently stored in Dexie `wallets` table sorted by `sortOrder`.
 */
export async function exportWatchlistFromDb(
  db: TrackerDatabase,
  exportedAtDate = new Date(),
  categories: readonly WalletCategory[] = [],
): Promise<string> {
  const records = await db.wallets.orderBy('sortOrder').toArray();
  return serializeWatchlistExportJson(records, exportedAtDate, categories);
}

function sanitizeImportedCategories(
  rawCategories: readonly WatchlistExportCategory[] | undefined,
  nowMs: number,
): WalletCategory[] {
  if (!Array.isArray(rawCategories) || rawCategories.length === 0) return [];
  const seenIds = new Set<string>();
  const out: WalletCategory[] = [];
  for (let i = 0; i < rawCategories.length; i++) {
    const item = rawCategories[i]!;
    const id = item.id.trim().slice(0, 64);
    const name = item.name.trim().slice(0, 40);
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      name,
      color: isWalletCategoryColor(item.color) ? item.color : DEFAULT_WALLET_CATEGORY_COLOR,
      createdAt: item.createdAt && item.createdAt > 0 ? Math.trunc(item.createdAt) : nowMs + i,
    });
    if (out.length >= 50) break;
  }
  return out;
}

/**
 * Imports a JSON watchlist backup into Dexie with strict Zod validation:
 * - If validation fails (unknown key, invalid address, wrong schemaVersion, malformed JSON),
 *   returns specific per-field errors WITHOUT touching existing Dexie data.
 * - Backward-compatible with legacy JSON backups that do not contain `categories` or `categoryIds`.
 * - `merge`: inserts brand-new addresses; optionally updates label, categories & pinned for existing
 *   wallets when `options.updateExistingMetadata` is true.
 * - `replace`: atomically clears and writes the full watchlist inside a single Dexie `rw` transaction.
 */
export async function importWatchlistJsonToDb(
  db: TrackerDatabase,
  rawJson: string,
  mode: WatchlistImportMode,
  options: WatchlistImportOptions = {},
): Promise<WatchlistImportResult> {
  const existingCategories = options.existingCategories ? [...options.existingCategories] : [];
  const updateExistingMetadata = Boolean(options.updateExistingMetadata);

  const parsed = parseWatchlistExportJson(rawJson);
  if (!parsed.success) {
    const existing = await db.wallets.orderBy('sortOrder').toArray();
    return {
      ok: false,
      mode,
      addedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      replacedCount: 0,
      totalCount: existing.length,
      categoriesAddedCount: 0,
      categories: existingCategories,
      wallets: existing,
      error: parsed.error,
      issues: parsed.issues,
    };
  }

  const nowMs = Date.now();
  const hasCategoriesFieldInPayload = Array.isArray(parsed.data.categories);
  const incomingCategories = sanitizeImportedCategories(parsed.data.categories, nowMs);

  // Deduplicate incoming JSON entries by lowercase address (keeping first occurrence)
  const seenIncoming = new Set<string>();
  const uniqueIncoming: WatchlistExportWallet[] = [];
  let internalDuplicates = 0;

  for (const item of parsed.data.wallets) {
    const normalized = normalizeWalletAddress(item.address);
    if (seenIncoming.has(normalized)) {
      internalDuplicates++;
      continue;
    }
    seenIncoming.add(normalized);
    uniqueIncoming.push({
      ...item,
      address: normalized,
    });
  }

  return db.transaction('rw', db.wallets, async () => {
    if (mode === 'replace') {
      await db.wallets.clear();
      const validCatIds = new Set(incomingCategories.map((c) => c.id));
      const nextRecords: WatchlistWalletRecord[] = uniqueIncoming.map((w, idx) => {
        const categoryIds = normalizeCategoryIds(w.categoryIds, validCatIds);
        return {
          address: w.address,
          label: w.label,
          note: w.note,
          tags: [...w.tags],
          ...(categoryIds.length > 0 ? { categoryIds } : {}),
          pinned: w.pinned,
          addedAt: w.addedAt,
          sortOrder: idx,
        };
      });
      if (nextRecords.length > 0) {
        await db.wallets.bulkPut(nextRecords);
      }
      return {
        ok: true,
        mode,
        addedCount: nextRecords.length,
        updatedCount: 0,
        skippedCount: internalDuplicates,
        replacedCount: nextRecords.length,
        totalCount: nextRecords.length,
        categoriesAddedCount: incomingCategories.length,
        categories: incomingCategories,
        wallets: nextRecords,
        error: null,
        issues: [],
      };
    }

    // mode === 'merge': merge categories cleanly (dedupe by id or case-insensitive name)
    const mergedCategories: WalletCategory[] = existingCategories.map((c) => ({ ...c }));
    const categoryIdxById = new Map<string, number>();
    const categoryIdxByNameLower = new Map<string, number>();
    mergedCategories.forEach((c, idx) => {
      categoryIdxById.set(c.id, idx);
      categoryIdxByNameLower.set(c.name.trim().toLowerCase(), idx);
    });

    const idRemap = new Map<string, string>();
    let categoriesAddedCount = 0;

    for (const incomingCat of incomingCategories) {
      const byIdIdx = categoryIdxById.get(incomingCat.id);
      if (byIdIdx !== undefined) {
        idRemap.set(incomingCat.id, incomingCat.id);
        if (updateExistingMetadata) {
          mergedCategories[byIdIdx] = {
            ...mergedCategories[byIdIdx]!,
            name: incomingCat.name,
            color: incomingCat.color,
          };
        }
        continue;
      }

      const nameKey = incomingCat.name.trim().toLowerCase();
      const byNameIdx = categoryIdxByNameLower.get(nameKey);
      if (byNameIdx !== undefined) {
        const matchedExisting = mergedCategories[byNameIdx]!;
        idRemap.set(incomingCat.id, matchedExisting.id);
        if (updateExistingMetadata) {
          mergedCategories[byNameIdx] = {
            ...matchedExisting,
            color: incomingCat.color,
          };
        }
        continue;
      }

      if (mergedCategories.length < 50) {
        const nextIdx = mergedCategories.length;
        mergedCategories.push(incomingCat);
        categoryIdxById.set(incomingCat.id, nextIdx);
        categoryIdxByNameLower.set(nameKey, nextIdx);
        idRemap.set(incomingCat.id, incomingCat.id);
        categoriesAddedCount++;
      }
    }

    const validMergedCatIds = new Set(mergedCategories.map((c) => c.id));
    const remapWalletCategoryIds = (rawIds: readonly string[] | undefined): string[] => {
      if (!Array.isArray(rawIds) || rawIds.length === 0) return [];
      const mapped = rawIds.map((id) => idRemap.get(id.trim()) ?? id.trim());
      return normalizeCategoryIds(mapped, validMergedCatIds);
    };

    const existing = await db.wallets.orderBy('sortOrder').toArray();
    const existingByAddr = new Map<string, WatchlistWalletRecord>();
    for (const w of existing) {
      existingByAddr.set(normalizeWalletAddress(w.address), w);
    }
    let nextSortOrder =
      existing.length > 0 ? Math.max(...existing.map((w) => w.sortOrder)) + 1 : 0;

    const toPut: WatchlistWalletRecord[] = [];
    let addedCount = 0;
    let updatedCount = 0;
    let skippedExisting = 0;

    for (const item of uniqueIncoming) {
      const existingRecord = existingByAddr.get(item.address);
      if (existingRecord) {
        if (!updateExistingMetadata) {
          skippedExisting++;
          continue;
        }

        // Only overwrite categories if incoming payload carries category info; legacy JSON keeps local categories intact
        const incomingHasCategoryInfo =
          hasCategoriesFieldInPayload || item.categoryIds !== undefined;
        const nextCategoryIds = incomingHasCategoryInfo
          ? remapWalletCategoryIds(item.categoryIds)
          : normalizeCategoryIds(existingRecord.categoryIds, validMergedCatIds);

        const nextLabel = item.label.trim() ? item.label.slice(0, 80) : existingRecord.label;
        const updatedRecord: WatchlistWalletRecord = {
          ...existingRecord,
          label: nextLabel,
          pinned: item.pinned,
          categoryIds: nextCategoryIds,
        };
        toPut.push(updatedRecord);
        updatedCount++;
        continue;
      }

      const categoryIds = remapWalletCategoryIds(item.categoryIds);
      toPut.push({
        address: item.address,
        label: item.label,
        note: item.note,
        tags: [...item.tags],
        ...(categoryIds.length > 0 ? { categoryIds } : {}),
        pinned: item.pinned,
        addedAt: item.addedAt,
        sortOrder: nextSortOrder++,
      });
      addedCount++;
    }

    if (toPut.length > 0) {
      await db.wallets.bulkPut(toPut);
    }

    const finalWallets = await db.wallets.orderBy('sortOrder').toArray();
    return {
      ok: true,
      mode,
      addedCount,
      updatedCount,
      skippedCount: skippedExisting + internalDuplicates,
      replacedCount: 0,
      totalCount: finalWallets.length,
      categoriesAddedCount,
      categories: mergedCategories,
      wallets: finalWallets,
      error: null,
      issues: [],
    };
  });
}
