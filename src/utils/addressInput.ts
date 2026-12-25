import { ARKHAM_ENTITY_URL_REGEX } from '../constants/explorers';

const EVM_ADDRESS_MATCH_REGEX = /0x[a-f0-9]{40}/i;

export type AddressInputParseResult =
  | {
      ok: true;
      address: string;
      source: 'raw' | 'hyperdash' | 'hypurrscan' | 'arkham' | 'hyperliquid' | 'url';
    }
  | {
      ok: false;
      reason: 'empty' | 'arkham_entity' | 'invalid';
      message: string;
    };

/**
 * Extracts a normalized lowercase `0x...` address from raw input or explorer URLs
 * (Hyperdash, Hypurrscan, Arkham address, Hyperliquid Explorer).
 * Rejects Arkham entity pages with a friendly Indonesian explanation.
 */
export function parseSingleWalletInput(rawInput: string): AddressInputParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Masukkan alamat 0x... atau tempel tautan Hyperdash / Hypurrscan / Arkham.',
    };
  }

  const match = trimmed.match(EVM_ADDRESS_MATCH_REGEX);
  if (match) {
    const address = match[0].toLowerCase();
    const lower = trimmed.toLowerCase();
    let source: 'raw' | 'hyperdash' | 'hypurrscan' | 'arkham' | 'hyperliquid' | 'url' = 'raw';

    if (lower.includes('hyperdash.com')) source = 'hyperdash';
    else if (lower.includes('hypurrscan.io')) source = 'hypurrscan';
    else if (lower.includes('arkm.com')) source = 'arkham';
    else if (lower.includes('hyperliquid.xyz')) source = 'hyperliquid';
    else if (lower.startsWith('http://') || lower.startsWith('https://')) source = 'url';

    return { ok: true, address, source };
  }

  if (ARKHAM_ENTITY_URL_REGEX.test(trimmed)) {
    return {
      ok: false,
      reason: 'arkham_entity',
      message:
        'Tautan halaman entitas Arkham (arkm.com/explorer/entity/...) tidak memuat alamat 0x... tunggal. Buka halaman entitas tersebut lalu salin alamat 0x... individualnya ke sini.',
    };
  }

  return {
    ok: false,
    reason: 'invalid',
    message:
      'Alamat 0x tidak ditemukan. Pastikan input berisi alamat EVM 42 karakter atau tautan Hyperdash/Hypurrscan/Arkham yang valid.',
  };
}
