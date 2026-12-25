import {
  normalizeWalletAddress,
  type TrackerDatabase,
  type WatchlistWalletRecord,
} from '../db/trackerDb';
import {
  parseWatchlistExportJson,
  WatchlistExportSchema,
  type WatchlistExportPayload,
  type WatchlistExportWallet,
  type WatchlistValidationIssue,
} from '../schemas/watchlistExport';

export type WatchlistImportMode = 'merge' | 'replace';

export interface WatchlistImportResult {
  ok: boolean;
  mode: WatchlistImportMode;
  addedCount: number;
  skippedCount: number;
  replacedCount: number;
  totalCount: number;
  wallets: WatchlistWalletRecord[];
  error: string | null;
  issues: WatchlistValidationIssue[];
}

export interface ExportableWalletLike {
  address: string;
  label: string;
  note?: string;
  tags?: string[];
  pinned?: boolean;
  addedAt: number;
}

/**
 * Builds a schema-verified strict Watchlist Export payload (schemaVersion 1).
 */
export function buildWatchlistExportPayload(
  wallets: readonly ExportableWalletLike[],
  exportedAtDate = new Date(),
): WatchlistExportPayload {
  const payload: WatchlistExportPayload = {
    schemaVersion: 1,
    exportedAt: exportedAtDate.toISOString(),
    wallets: wallets.map((w): WatchlistExportWallet => ({
      address: normalizeWalletAddress(w.address),
      label: w.label.slice(0, 80),
      note: (w.note ?? '').slice(0, 300),
      tags: (w.tags ?? []).slice(0, 10).map((t) => t.slice(0, 32)),
      pinned: Boolean(w.pinned),
      addedAt: Math.max(1, Math.trunc(w.addedAt)),
    })),
  };

  // Self-validate with strict schema so exports are guaranteed importable
  return WatchlistExportSchema.parse(payload);
}

export function serializeWatchlistExportJson(
  wallets: readonly ExportableWalletLike[],
  exportedAtDate = new Date(),
): string {
  return JSON.stringify(buildWatchlistExportPayload(wallets, exportedAtDate), null, 2);
}

/**
 * Exports all wallets currently stored in Dexie `wallets` table sorted by `sortOrder`.
 */
export async function exportWatchlistFromDb(
  db: TrackerDatabase,
  exportedAtDate = new Date(),
): Promise<string> {
  const records = await db.wallets.orderBy('sortOrder').toArray();
  return serializeWatchlistExportJson(records, exportedAtDate);
}

/**
 * Imports a JSON watchlist backup into Dexie with strict Zod validation:
 * - If validation fails (unknown key, invalid address, wrong schemaVersion, malformed JSON),
 *   returns specific per-field errors WITHOUT touching existing Dexie data.
 * - `merge`: inserts only brand-new addresses, strictly preserving existing labels/notes/tags/pins.
 * - `replace`: atomically clears and writes the full watchlist inside a single Dexie `rw` transaction.
 */
export async function importWatchlistJsonToDb(
  db: TrackerDatabase,
  rawJson: string,
  mode: WatchlistImportMode,
): Promise<WatchlistImportResult> {
  const parsed = parseWatchlistExportJson(rawJson);
  if (!parsed.success) {
    const existing = await db.wallets.orderBy('sortOrder').toArray();
    return {
      ok: false,
      mode,
      addedCount: 0,
      skippedCount: 0,
      replacedCount: 0,
      totalCount: existing.length,
      wallets: existing,
      error: parsed.error,
      issues: parsed.issues,
    };
  }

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
      const nextRecords: WatchlistWalletRecord[] = uniqueIncoming.map((w, idx) => ({
        address: w.address,
        label: w.label,
        note: w.note,
        tags: [...w.tags],
        pinned: w.pinned,
        addedAt: w.addedAt,
        sortOrder: idx,
      }));
      if (nextRecords.length > 0) {
        await db.wallets.bulkPut(nextRecords);
      }
      return {
        ok: true,
        mode,
        addedCount: nextRecords.length,
        skippedCount: internalDuplicates,
        replacedCount: nextRecords.length,
        totalCount: nextRecords.length,
        wallets: nextRecords,
        error: null,
        issues: [],
      };
    }

    // mode === 'merge': skip any address already present so existing notes/tags/pins are never overwritten
    const existing = await db.wallets.orderBy('sortOrder').toArray();
    const existingSet = new Set(existing.map((w) => w.address));
    let nextSortOrder =
      existing.length > 0 ? Math.max(...existing.map((w) => w.sortOrder)) + 1 : 0;

    const toInsert: WatchlistWalletRecord[] = [];
    let skippedExisting = 0;

    for (const item of uniqueIncoming) {
      if (existingSet.has(item.address)) {
        skippedExisting++;
        continue;
      }
      toInsert.push({
        address: item.address,
        label: item.label,
        note: item.note,
        tags: [...item.tags],
        pinned: item.pinned,
        addedAt: item.addedAt,
        sortOrder: nextSortOrder++,
      });
    }

    if (toInsert.length > 0) {
      await db.wallets.bulkPut(toInsert);
    }

    const finalWallets = await db.wallets.orderBy('sortOrder').toArray();
    return {
      ok: true,
      mode,
      addedCount: toInsert.length,
      skippedCount: skippedExisting + internalDuplicates,
      replacedCount: 0,
      totalCount: finalWallets.length,
      wallets: finalWallets,
      error: null,
      issues: [],
    };
  });
}
