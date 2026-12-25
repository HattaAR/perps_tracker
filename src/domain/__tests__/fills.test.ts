import { describe, expect, it, vi } from 'vitest';
import type { RawFill, SpotMeta } from '../../schemas/hyperliquidApi';
import {
  formatPositionDuration,
  getStartOfTodayWibMs,
  isTodayWib,
} from '../../utils/timeWib';
import {
  calculateNetSpotFlowToday,
  calculateRealizedPnlToday,
  convertFeeToUsd,
  fetchUserFillsByTimePaginated,
  FUNDING_EXCLUDED_DISCLOSURE,
  groupFillsByOid,
  orderFillsChronologically,
} from '../fills';
import { buildSpotMetaLookup } from '../spotMeta';

const SPOT_META: SpotMeta = {
  tokens: [
    { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0, isCanonical: true },
    { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1, isCanonical: true },
    { name: 'HYPE', szDecimals: 2, weiDecimals: 8, index: 150, isCanonical: true },
    { name: 'UBTC', szDecimals: 5, weiDecimals: 8, index: 197, isCanonical: true },
    { name: 'UZEC', szDecimals: 2, weiDecimals: 8, index: 220, isCanonical: true },
    { name: 'MEME', szDecimals: 2, weiDecimals: 8, index: 301, isCanonical: true },
    { name: 'USDT0', szDecimals: 2, weiDecimals: 8, index: 268, isCanonical: true },
    { name: 'NEURAL', szDecimals: 2, weiDecimals: 8, index: 404, isCanonical: true },
    { name: 'USDUC', szDecimals: 2, weiDecimals: 8, index: 405, isCanonical: true },
  ],
  universe: [
    { tokens: [1, 0], name: 'PURR/USDC', index: 0, isCanonical: true },
    { tokens: [150, 0], name: '@107', index: 107, isCanonical: true },
    { tokens: [197, 0], name: '@142', index: 142, isCanonical: true },
    { tokens: [220, 0], name: '@220', index: 220, isCanonical: true },
    { tokens: [268, 0], name: '@268', index: 268, isCanonical: true },
    { tokens: [301, 150], name: '@301', index: 301, isCanonical: true }, // MEME/HYPE
    { tokens: [404, 0], name: '@404', index: 404, isCanonical: true }, // NEURAL/USDC
    { tokens: [405, 0], name: '@405', index: 405, isCanonical: true }, // USDUC/USDC
  ],
};

const LOOKUP = buildSpotMetaLookup(SPOT_META);
const ALL_MIDS: Record<string, string> = {
  'PURR/USDC': '0.25',
  '@107': '30', // HYPE = $30
  '@142': '100000', // UBTC = $100,000
  '@220': '50', // UZEC = $50
  '@268': '1', // USDT0 = $1
  '@301': '0.5', // MEME/HYPE = 0.5 HYPE ($15)
  '@404': '2', // NEURAL = $2
  '@405': '0.1', // USDUC = $0.1
};

function makeFill(overrides: Partial<RawFill>): RawFill {
  return {
    coin: 'BTC',
    px: '100000',
    sz: '0.01',
    side: 'B',
    time: Date.parse('2026-12-25T05:00:00Z'), // 12:00:00 WIB
    startPosition: '0',
    dir: 'Open Long',
    closedPnl: '0',
    hash: '0xabc',
    oid: 1001,
    crossed: true,
    fee: '0.5',
    feeToken: 'USDC',
    tid: 1,
    ...overrides,
  };
}

describe('WIB time helpers', () => {
  it('computes exact 00:00:00 WIB boundary across midnight', () => {
    const nowMs = Date.parse('2026-12-25T10:54:29Z'); // 2026-12-25 17:54:29 WIB
    const startWib = getStartOfTodayWibMs(nowMs);
    expect(startWib).toBe(Date.parse('2026-12-24T17:00:00.000Z')); // 2026-12-25 00:00:00 WIB

    expect(isTodayWib(startWib, nowMs)).toBe(true);
    expect(isTodayWib(startWib - 1, nowMs)).toBe(false);
    expect(isTodayWib(startWib + 24 * 60 * 60 * 1000 - 1, nowMs)).toBe(true);
    expect(isTodayWib(startWib + 24 * 60 * 60 * 1000, nowMs)).toBe(false);
  });

  it('formats position duration cleanly', () => {
    const now = 1_766_660_000_000;
    expect(formatPositionDuration(null, now)).toBe('—');
    expect(formatPositionDuration(now - 42 * 60_000, now)).toBe('42m');
    expect(formatPositionDuration(now - (14 * 60 + 25) * 60_000, now)).toBe('14j 25m');
    expect(formatPositionDuration(now - (3 * 24 + 8) * 3_600_000, now)).toBe('3h 8j');
  });
});

describe('fetchUserFillsByTimePaginated (forward-inclusive + dedupe + anti-loop)', () => {
  it('advances inclusively using lastFill.time (no ±1ms), deduplicates (coin, tid), and keeps boundary ms fills', async () => {
    const page1: RawFill[] = [
      makeFill({ time: 1000, tid: 10, coin: 'BTC' }),
      makeFill({ time: 1500, tid: 12, coin: 'BTC' }),
      makeFill({ time: 1800, tid: 14, coin: 'BTC' }),
      makeFill({ time: 2000, tid: 20, coin: 'BTC' }),
      makeFill({ time: 2000, tid: 15, coin: 'BTC' }), // inverted tid on boundary ms
    ];
    const page2: RawFill[] = [
      // Overlapping boundary fills returned again because startTime === 2000 (inclusive!)
      makeFill({ time: 2000, tid: 20, coin: 'BTC' }),
      makeFill({ time: 2000, tid: 15, coin: 'BTC' }),
      // Additional fill on the exact same boundary ms 2000 that +1ms would have DROPPED!
      makeFill({ time: 2000, tid: 18, coin: 'ETH' }),
      makeFill({ time: 3000, tid: 30, coin: 'BTC' }),
    ];

    const calls: number[] = [];
    const fetchPage = vi.fn(async ({ startTime }: { startTime: number }) => {
      calls.push(startTime);
      return calls.length === 1 ? page1 : page2;
    });

    const res = await fetchUserFillsByTimePaginated(fetchPage, {
      startTime: 1000,
      endTime: 5000,
      pageLimit: 5, // simulate 2000-item cap: page1 has 5 (full), page2 has 4 (<5, final)
    });

    // Cursor MUST advance to 2000 (exact lastFill.time), NOT 2001!
    expect(calls).toEqual([1000, 2000]);
    expect(res.pagesFetched).toBe(2);
    expect(res.hitResponseCap).toBe(true);
    expect(res.stoppedByLoopGuard).toBe(false);
    // 7 unique fills preserved in exact arrival order (never sorted by tid!)
    expect(res.fills.map((f) => `${f.coin}:${f.tid}`)).toEqual([
      'BTC:10',
      'BTC:12',
      'BTC:14',
      'BTC:20',
      'BTC:15',
      'ETH:18',
      'BTC:30',
    ]);
  });

  it('halts immediately via anti-infinite-loop guard when all fills on a full page share identical ms', async () => {
    const sameMsPage: RawFill[] = [
      makeFill({ time: 5000, tid: 1 }),
      makeFill({ time: 5000, tid: 2 }),
      makeFill({ time: 5000, tid: 3 }),
    ];

    const fetchPage = vi.fn(async () => sameMsPage);
    const res = await fetchUserFillsByTimePaginated(fetchPage, {
      startTime: 5000,
      pageLimit: 3,
      maxPages: 5,
    });

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(res.hitSameMsOverflow).toBe(true);
    expect(res.stoppedByLoopGuard).toBe(true);
    expect(res.fills).toHaveLength(3);
  });

  it('halts cleanly when subsequent full page yields 0 new unique fills', async () => {
    const page1: RawFill[] = [
      makeFill({ time: 1000, tid: 1 }),
      makeFill({ time: 2000, tid: 2 }),
    ];
    const fetchPage = vi.fn(async () => page1);

    const res = await fetchUserFillsByTimePaginated(fetchPage, {
      startTime: 1000,
      pageLimit: 2,
      maxPages: 5,
    });

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(res.stoppedByLoopGuard).toBe(true);
    expect(res.fills).toHaveLength(2);
  });
});

describe('orderFillsChronologically (NEVER sorts by tid)', () => {
  it('preserves original responseSeq order when tid is inverted within the same millisecond', () => {
    const fills = [
      { ...makeFill({ time: 1000, tid: 999, startPosition: '0', sz: '1' }), responseSeq: 0 },
      { ...makeFill({ time: 1000, tid: 100, startPosition: '1', sz: '2' }), responseSeq: 1 },
      { ...makeFill({ time: 1000, tid: 500, startPosition: '3', sz: '1' }), responseSeq: 2 },
    ];

    const ordered = orderFillsChronologically(fills, 'ascending');
    expect(ordered.map((f) => f.tid)).toEqual([999, 100, 500]);
  });

  it('reconstructs exact same-ms order via startPosition continuity even when shuffled without responseSeq', () => {
    // True execution order: 0 -> +2 (tid 900) -> +5 (tid 100) -> +6 (tid 450)
    const shuffled: RawFill[] = [
      makeFill({ time: 2000, tid: 100, side: 'B', startPosition: '2', sz: '3' }),
      makeFill({ time: 2000, tid: 450, side: 'B', startPosition: '5', sz: '1' }),
      makeFill({ time: 2000, tid: 900, side: 'B', startPosition: '0', sz: '2' }),
    ];

    const ordered = orderFillsChronologically(shuffled, 'ascending');
    expect(ordered.map((f) => f.tid)).toEqual([900, 100, 450]);
  });
});

describe('convertFeeToUsd (non-USDC feeToken & negative rebates)', () => {
  it('preserves negative maker rebate in USDC and non-USDC tokens', () => {
    const usdcRebate = convertFeeToUsd(
      makeFill({ coin: 'BTC', px: '100000', fee: '-12.5', feeToken: 'USDC' }),
      LOOKUP,
      ALL_MIDS,
    );
    expect(usdcRebate.feeUsd).toBeCloseTo(-12.5, 8);
    expect(usdcRebate.unpriced).toBe(false);

    // Base token fee on UBTC/USDC spot buy (0.001 UBTC at execution px $98,000 = $98)
    const baseTokenFee = convertFeeToUsd(
      makeFill({ coin: '@142', px: '98000', fee: '0.001', feeToken: 'UBTC' }),
      LOOKUP,
      ALL_MIDS,
    );
    expect(baseTokenFee.feeUsd).toBeCloseTo(98, 8);

    // Negative rebate in base token HYPE on @107 at execution px $31 (-2 HYPE = -$62)
    const nonUsdcRebate = convertFeeToUsd(
      makeFill({ coin: '@107', px: '31', fee: '-2', feeToken: 'HYPE' }),
      LOOKUP,
      ALL_MIDS,
    );
    expect(nonUsdcRebate.feeUsd).toBeCloseTo(-62, 8);
  });

  it('multiplies quotePriceUsd for non-stablecoin quoted Spot pairs and resolves third-party feeToken', () => {
    // MEME/HYPE (@301), px = 0.5 HYPE, HYPE = $30 -> 1 MEME = $15
    // Fee = 2 MEME -> 2 * 0.5 * 30 = $30
    const baseFeeOnHypeQuote = convertFeeToUsd(
      makeFill({ coin: '@301', px: '0.5', fee: '2', feeToken: 'MEME' }),
      LOOKUP,
      ALL_MIDS,
    );
    expect(baseFeeOnHypeQuote.feeUsd).toBeCloseTo(30, 8);

    // Fee paid in quote token HYPE (0.1 HYPE * $30 = $3)
    const quoteFeeOnHypeQuote = convertFeeToUsd(
      makeFill({ coin: '@301', px: '0.5', fee: '0.1', feeToken: 'HYPE' }),
      LOOKUP,
      ALL_MIDS,
    );
    expect(quoteFeeOnHypeQuote.feeUsd).toBeCloseTo(3, 8);

    // Third-party feeToken UZEC resolved via spotMeta + allMids ($50/UZEC)
    const thirdPartyFee = convertFeeToUsd(
      makeFill({ coin: 'BTC', px: '100000', fee: '0.4', feeToken: 'UZEC' }),
      LOOKUP,
      ALL_MIDS,
    );
    expect(thirdPartyFee.feeUsd).toBeCloseTo(20, 8);

    // Unknown feeToken gracefully marked unpriced
    const unknownFee = convertFeeToUsd(
      makeFill({ coin: 'BTC', px: '100000', fee: '5', feeToken: 'UNKNOWN_XYZ' }),
      LOOKUP,
      ALL_MIDS,
    );
    expect(unknownFee.unpriced).toBe(true);
    expect(unknownFee.feeUsd).toBe(0);
  });
});

describe('calculateRealizedPnlToday (WIB, Perp + Spot, All | Perp Only)', () => {
  const nowMs = Date.parse('2026-12-25T10:00:00Z'); // 17:00 WIB
  const startWib = getStartOfTodayWibMs(nowMs);

  const fills: RawFill[] = [
    // Yesterday WIB (must be excluded)
    makeFill({ time: startWib - 1000, coin: 'BTC', closedPnl: '5000', fee: '10' }),
    // Today Perp close with maker rebate (-$5 fee -> net = 1000 - (-5) = +1005)
    makeFill({ time: startWib + 60_000, coin: 'BTC', closedPnl: '1000', fee: '-5', feeToken: 'USDC', tid: 2 }),
    // Today Spot sell with closedPnl & non-USDC fee (0.001 UBTC @ 100k = $100 fee -> net = 450 - 100 = +350)
    makeFill({
      time: startWib + 120_000,
      coin: '@142',
      px: '100000',
      sz: '0.5',
      side: 'A',
      dir: 'Sell',
      closedPnl: '450',
      fee: '0.001',
      feeToken: 'UBTC',
      tid: 3,
    }),
    // Today OUTCOME fill (separated from Perp + Spot KPI)
    makeFill({
      time: startWib + 180_000,
      coin: '#12',
      px: '0.6',
      sz: '1000',
      closedPnl: '200',
      fee: '2',
      tid: 4,
    }),
  ];

  it('computes All (Perp + Spot) and Perp Only modes with mandatory funding disclosure', () => {
    const allMode = calculateRealizedPnlToday(fills, LOOKUP, ALL_MIDS, {
      nowMs,
      scope: 'ALL',
    });
    expect(allMode.perpRealizedPnlUsd).toBeCloseTo(1005, 6);
    expect(allMode.spotRealizedPnlUsd).toBeCloseTo(350, 6);
    expect(allMode.allRealizedPnlUsd).toBeCloseTo(1355, 6);
    expect(allMode.selectedRealizedPnlUsd).toBeCloseTo(1355, 6);
    expect(allMode.outcomeRealizedPnlUsd).toBeCloseTo(198, 6);
    expect(allMode.disclosure).toBe(FUNDING_EXCLUDED_DISCLOSURE);

    const perpOnly = calculateRealizedPnlToday(fills, LOOKUP, ALL_MIDS, {
      nowMs,
      scope: 'PERP_ONLY',
    });
    expect(perpOnly.selectedRealizedPnlUsd).toBeCloseTo(1005, 6);
    expect(perpOnly.allRealizedPnlUsd).toBeCloseTo(1355, 6);
  });
});

describe('groupFillsByOid BEFORE $1,000 minimum notional filter', () => {
  it('aggregates split partial fills under the same oid before applying $1,000 threshold', () => {
    const fills: RawFill[] = [
      // 4 partial fills of $300 each under oid 555 -> total $1,200 (MUST PASS $1,000 filter!)
      makeFill({ oid: 555, tid: 50, px: '100', sz: '3', time: 1000, fee: '0.3', closedPnl: '10' }),
      makeFill({ oid: 555, tid: 10, px: '102', sz: '3', time: 1001, fee: '0.3', closedPnl: '15' }),
      makeFill({ oid: 555, tid: 90, px: '98', sz: '3', time: 1002, fee: '0.3', closedPnl: '5' }),
      makeFill({ oid: 555, tid: 20, px: '100', sz: '3', time: 1003, fee: '0.3', closedPnl: '20' }),
      // Separate small order of $800 under oid 556 (filtered out at $1,000)
      makeFill({ oid: 556, tid: 100, px: '100', sz: '8', time: 1004 }),
    ];

    const filtered = groupFillsByOid(fills, LOOKUP, ALL_MIDS, {
      walletAddress: '0xabc',
      minNotionalUsd: 1000,
    });

    expect(filtered).toHaveLength(1);
    const group = filtered[0]!;
    expect(group.oid).toBe(555);
    expect(group.fillCount).toBe(4);
    expect(group.totalSz).toBeCloseTo(12, 8);
    expect(group.totalNotionalUsd).toBeCloseTo(1200, 8);
    expect(group.avgPx).toBeCloseTo(100, 8);
    expect(group.totalClosedPnlUsd).toBeCloseTo(50, 8);
    expect(group.totalFeeUsd).toBeCloseTo(1.2, 8);
    // Raw fills remain in original execution order (NEVER sorted by tid)
    expect(group.rawFills.map((r) => r.raw.tid)).toEqual([50, 10, 90, 20]);

    // When threshold is $0, small order appears too
    const unfiltered = groupFillsByOid(fills, LOOKUP, ALL_MIDS, {
      walletAddress: '0xabc',
      minNotionalUsd: 0,
    });
    expect(unfiltered).toHaveLength(2);
  });

  it('detects flip orders when a single oid combines Close Long + Open Short', () => {
    const fills: RawFill[] = [
      makeFill({ oid: 777, tid: 1, px: '2000', sz: '1', dir: 'Close Long', side: 'A', time: 1000 }),
      makeFill({ oid: 777, tid: 2, px: '2000', sz: '1', dir: 'Open Short', side: 'A', time: 1000 }),
    ];
    const groups = groupFillsByOid(fills, LOOKUP, ALL_MIDS, { minNotionalUsd: 1000 });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.isFlip).toBe(true);
    expect(groups[0]!.displayDir).toBe('Long > Short');
  });
});

describe('calculateNetSpotFlowToday', () => {
  const nowMs = Date.parse('2026-12-25T10:00:00Z');
  const startWib = getStartOfTodayWibMs(nowMs);

  it('excludes true stablecoins, OUTCOME, and PERP, while INCLUDING NEURAL and USDUC', () => {
    const fills: RawFill[] = [
      // Stablecoin Spot buy (USDT0/USDC) -> MUST BE EXCLUDED
      makeFill({ time: startWib + 1000, coin: '@268', px: '1', sz: '50000', side: 'B', dir: 'Buy', tid: 1 }),
      // Perp buy -> MUST BE EXCLUDED
      makeFill({ time: startWib + 2000, coin: 'BTC', px: '100000', sz: '1', side: 'B', dir: 'Open Long', tid: 2 }),
      // OUTCOME (#12) -> MUST BE EXCLUDED
      makeFill({ time: startWib + 3000, coin: '#12', px: '0.5', sz: '10000', side: 'B', dir: 'Buy', tid: 3 }),
      // NEURAL Spot buy ($2 * 1000 = +$2,000) -> MUST BE INCLUDED!
      makeFill({ time: startWib + 4000, coin: '@404', px: '2', sz: '1000', side: 'B', dir: 'Buy', tid: 4 }),
      // USDUC Spot sell ($0.1 * 5000 = -$500) -> MUST BE INCLUDED!
      makeFill({ time: startWib + 5000, coin: '@405', px: '0.1', sz: '5000', side: 'A', dir: 'Sell', tid: 5 }),
      // MEME/HYPE Spot buy (0.5 HYPE * 100 * $30/HYPE = +$1,500) -> quotePriceUsd multiplied!
      makeFill({ time: startWib + 6000, coin: '@301', px: '0.5', sz: '100', side: 'B', dir: 'Buy', tid: 6 }),
    ];

    const flow = calculateNetSpotFlowToday(fills, LOOKUP, ALL_MIDS, { nowMs });

    expect(flow.totalBuyUsd).toBeCloseTo(3500, 6);
    expect(flow.totalSellUsd).toBeCloseTo(500, 6);
    expect(flow.totalNetFlowUsd).toBeCloseTo(3000, 6);
    expect(flow.direction).toBe('Akumulasi');

    const symbols = flow.byToken.map((t) => t.symbol);
    expect(symbols).toContain('NEURAL');
    expect(symbols).toContain('USDUC');
    expect(symbols).toContain('MEME');
    expect(symbols).not.toContain('USDT0');
    expect(symbols).not.toContain('BTC');
    expect(symbols).not.toContain('#12');

    const usduc = flow.byToken.find((t) => t.symbol === 'USDUC')!;
    expect(usduc.netFlowUsd).toBeCloseTo(-500, 6);
    expect(usduc.direction).toBe('Distribusi');
  });
});
