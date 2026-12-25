import { ARKHAM_ENTITY_URL_REGEX } from '../constants/explorers';

const EVM_ADDRESS_GLOBAL_REGEX = /0x[a-f0-9]{40}/gi;
const ARKHAM_ENTITY_SLUG_REGEX = /arkm\.com\/explorer\/entity\/([^/?#\s]+)/i;

export type SmartPasteSource =
  | 'raw'
  | 'hyperdash'
  | 'hyperbot'
  | 'hypurrscan'
  | 'arkham'
  | 'hyperliquid'
  | 'url';

export interface SmartPasteValidEntry {
  address: string;
  lineNumber: number;
  rawLine: string;
  source: SmartPasteSource;
}

export interface SmartPasteDuplicateEntry {
  address: string;
  lineNumber: number;
  rawLine: string;
  reason: 'already_in_watchlist' | 'duplicate_in_input';
}

export interface SmartPasteEntityLink {
  lineNumber: number;
  rawLine: string;
  entitySlug: string | null;
  guidance: string;
}

export interface SmartPasteInvalidLine {
  lineNumber: number;
  rawLine: string;
  reason: string;
}

export interface SmartPasteResult {
  validNew: SmartPasteValidEntry[];
  duplicates: SmartPasteDuplicateEntry[];
  entityLinks: SmartPasteEntityLink[];
  invalidLines: SmartPasteInvalidLine[];
  totalLinesProcessed: number;
}

export const ARKHAM_ENTITY_GUIDANCE_MESSAGE =
  'Tautan halaman entitas Arkham (arkm.com/explorer/entity/...) tidak mengandung alamat 0x... tunggal sehingga tidak bisa dipantau langsung. Buka halaman tersebut di Arkham lalu salin alamat 0x... individualnya ke sini.';

function detectLineSource(line: string): SmartPasteSource {
  const lower = line.toLowerCase();
  if (lower.includes('hyperdash.com')) return 'hyperdash';
  if (lower.includes('hyperbot')) return 'hyperbot';
  if (lower.includes('hypurrscan.io')) return 'hypurrscan';
  if (lower.includes('arkm.com')) return 'arkham';
  if (lower.includes('hyperliquid.xyz')) return 'hyperliquid';
  if (lower.includes('http://') || lower.includes('https://')) return 'url';
  return 'raw';
}

/**
 * Multi-line Smart Paste parser for bulk wallet import (tech-spec.md section 6.2):
 * - Extracts all valid `0x...` / `0X...` EVM addresses from raw text or explorer URLs
 *   (Hyperdash, Hyperbot, Hypurrscan, Arkham address, Hyperliquid Explorer).
 * - Deduplicates against both `existingAddresses` and earlier lines within the same input.
 * - Detects Arkham entity pages (`arkm.com/explorer/entity/...`) and emits friendly guidance.
 * - Flags non-empty lines with no address and no entity URL as `invalidLines`.
 */
export function parseSmartPasteInput(
  rawText: string,
  existingAddresses: Iterable<string> = [],
): SmartPasteResult {
  const existingSet = new Set<string>();
  for (const addr of existingAddresses) {
    existingSet.add(addr.trim().toLowerCase());
  }

  const seenInInput = new Set<string>();
  const validNew: SmartPasteValidEntry[] = [];
  const duplicates: SmartPasteDuplicateEntry[] = [];
  const entityLinks: SmartPasteEntityLink[] = [];
  const invalidLines: SmartPasteInvalidLine[] = [];

  const lines = rawText.split(/\r?\n/);
  let totalLinesProcessed = 0;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    totalLinesProcessed++;
    const lineNumber = idx + 1;
    const matches = trimmed.match(EVM_ADDRESS_GLOBAL_REGEX);

    if (matches && matches.length > 0) {
      const source = detectLineSource(trimmed);
      for (const rawMatch of matches) {
        const address = rawMatch.toLowerCase();
        if (existingSet.has(address)) {
          duplicates.push({
            address,
            lineNumber,
            rawLine: trimmed,
            reason: 'already_in_watchlist',
          });
        } else if (seenInInput.has(address)) {
          duplicates.push({
            address,
            lineNumber,
            rawLine: trimmed,
            reason: 'duplicate_in_input',
          });
        } else {
          seenInInput.add(address);
          validNew.push({
            address,
            lineNumber,
            rawLine: trimmed,
            source,
          });
        }
      }
      return;
    }

    if (ARKHAM_ENTITY_URL_REGEX.test(trimmed)) {
      const slugMatch = trimmed.match(ARKHAM_ENTITY_SLUG_REGEX);
      entityLinks.push({
        lineNumber,
        rawLine: trimmed,
        entitySlug: slugMatch?.[1] ?? null,
        guidance: ARKHAM_ENTITY_GUIDANCE_MESSAGE,
      });
      return;
    }

    invalidLines.push({
      lineNumber,
      rawLine: trimmed,
      reason: 'Tidak ditemukan alamat 0x valid (42 karakter hex) pada baris ini.',
    });
  });

  return {
    validNew,
    duplicates,
    entityLinks,
    invalidLines,
    totalLinesProcessed,
  };
}
