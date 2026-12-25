import { describe, expect, it } from 'vitest';
import { parseSingleWalletInput } from '../addressInput';
import { formatCompactUsd, shortenAddress, splitHeroUsd } from '../format';

const SAMPLE_ADDR = '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00';

describe('parseSingleWalletInput', () => {
  it('extracts lowercase 0x address from raw address, Hyperdash, Hypurrscan, and Arkham URLs', () => {
    expect(parseSingleWalletInput(SAMPLE_ADDR.toUpperCase())).toEqual({
      ok: true,
      address: SAMPLE_ADDR,
      source: 'raw',
    });

    expect(
      parseSingleWalletInput(`https://hyperdash.com/address/${SAMPLE_ADDR.toUpperCase()}`),
    ).toEqual({
      ok: true,
      address: SAMPLE_ADDR,
      source: 'hyperdash',
    });

    expect(parseSingleWalletInput(`https://hypurrscan.io/address/${SAMPLE_ADDR}`)).toEqual({
      ok: true,
      address: SAMPLE_ADDR,
      source: 'hypurrscan',
    });

    expect(parseSingleWalletInput(`https://arkm.com/explorer/address/${SAMPLE_ADDR}`)).toEqual({
      ok: true,
      address: SAMPLE_ADDR,
      source: 'arkham',
    });
  });

  it('rejects Arkham entity URLs with a friendly Indonesian guidance message', () => {
    const res = parseSingleWalletInput('https://arkm.com/explorer/entity/wintermute');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('arkham_entity');
      expect(res.message).toContain('arkm.com/explorer/entity/');
    }
  });
});

describe('format helpers', () => {
  it('splits hero currency into prefix, whole, and dimmed decimal parts', () => {
    expect(splitHeroUsd(80_231_690.91)).toEqual({
      prefix: '$',
      whole: '80,231,690',
      decimals: '.91',
    });
    expect(splitHeroUsd(-118_126.85, { signed: true })).toEqual({
      prefix: '-$',
      whole: '118,126',
      decimals: '.85',
    });
    expect(splitHeroUsd(142_850.25, { signed: true, hideBalances: true })).toEqual({
      prefix: '',
      whole: '••••••',
      decimals: '',
    });
  });

  it('formats compact USD and shortened addresses consistently', () => {
    expect(formatCompactUsd(43_550_000)).toBe('$43.55M');
    expect(formatCompactUsd(-118_100, { signed: true })).toBe('-$118.1K');
    expect(shortenAddress(SAMPLE_ADDR)).toBe('0xecb6...2b00');
  });
});
