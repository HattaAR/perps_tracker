import { describe, expect, it } from 'vitest';
import {
  ARKHAM_ENTITY_GUIDANCE_MESSAGE,
  parseSmartPasteInput,
} from '../smartPaste';

const EXISTING_ADDR = '0x5d2822d7cf7f3aeefa3b92826645b5838b75caca';
const ADDR_1 = '0x7e1ad5e2bbe30d6d202e7c41036ea0a07c560be9';
const ADDR_2 = '0x380b7a85ca1db98b6b11008db09454987ecd5b84';
const ADDR_3 = '0xf17ee7727b73d356efcca6156f96e0be27de1332';
const ADDR_4 = '0x0faa3e7171bcb97ac2ca4713d88a733431b0ee00';
const ADDR_5 = '0xe4e953c3e5968ca8686fa8b332bda521012d7fc3';

describe('parseSmartPasteInput (multi-line mixed extraction, dedupe & Arkham entity detection)', () => {
  it('separates valid new addresses, watchlist/input duplicates, Arkham entity links, and invalid lines', () => {
    const multiLineInput = `
      https://hyperdash.com/address/${ADDR_1.toUpperCase()}
      https://hypurrscan.io/address/${ADDR_2}
      ${ADDR_3.toUpperCase()}
      https://arkm.com/explorer/address/${ADDR_4}
      https://app.hyperliquid.xyz/explorer/address/${ADDR_5}

      ${EXISTING_ADDR}
      https://hyperdash.com/address/${ADDR_1}
      https://arkm.com/explorer/entity/wintermute
      https://arkm.com/explorer/entity/jump-trading?tab=transfers
      not-an-address-at-all
      0x12345tooShort
    `;

    const result = parseSmartPasteInput(multiLineInput, [EXISTING_ADDR.toUpperCase()]);

    // (a) Valid new unique addresses
    expect(result.validNew.map((e) => e.address)).toEqual([
      ADDR_1,
      ADDR_2,
      ADDR_3,
      ADDR_4,
      ADDR_5,
    ]);
    expect(result.validNew.map((e) => e.source)).toEqual([
      'hyperdash',
      'hypurrscan',
      'raw',
      'arkham',
      'hyperliquid',
    ]);

    // (b) Duplicates (1 already in watchlist + 1 repeated within pasted text)
    expect(result.duplicates).toHaveLength(2);
    expect(result.duplicates[0]).toMatchObject({
      address: EXISTING_ADDR,
      reason: 'already_in_watchlist',
    });
    expect(result.duplicates[1]).toMatchObject({
      address: ADDR_1,
      reason: 'duplicate_in_input',
    });

    // (c) Arkham entity links detected with friendly Indonesian guidance
    expect(result.entityLinks).toHaveLength(2);
    expect(result.entityLinks[0]).toMatchObject({
      entitySlug: 'wintermute',
      guidance: ARKHAM_ENTITY_GUIDANCE_MESSAGE,
    });
    expect(result.entityLinks[1]?.entitySlug).toBe('jump-trading');

    // (d) Invalid non-empty lines flagged cleanly (blank lines ignored)
    expect(result.invalidLines).toHaveLength(2);
    expect(result.invalidLines.map((l) => l.rawLine)).toEqual([
      'not-an-address-at-all',
      '0x12345tooShort',
    ]);
  });

  it('extracts multiple addresses pasted on a single line', () => {
    const res = parseSmartPasteInput(`${ADDR_1}, ${ADDR_2} ${ADDR_1}`);
    expect(res.validNew.map((e) => e.address)).toEqual([ADDR_1, ADDR_2]);
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0]).toMatchObject({
      address: ADDR_1,
      reason: 'duplicate_in_input',
    });
  });
});
