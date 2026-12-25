import { describe, expect, it, vi } from 'vitest';
import type { ClearinghouseState, RawFill, RawPerpPosition } from '../../schemas/hyperliquidApi';
import {
  calculateLiquidationMetrics,
  calculateSnapshotMarkPx,
  findPositionOpenedAt,
  parsePerpPositions,
  parseSinglePerpPosition,
  POSITION_OPEN_UNKNOWN_LABEL,
  resolvePositionOpenedAtOnDemand,
  revalidatePositionOpenCache,
} from '../positions';

function makeRawPos(overrides: Partial<RawPerpPosition> = {}): RawPerpPosition {
  return {
    coin: 'BTC',
    szi: '2',
    leverage: { type: 'cross', value: 20 },
    entryPx: '90000',
    positionValue: '200000', // markPx = 200000 / 2 = 100000
    unrealizedPnl: '20000',
    returnOnEquity: '2',
    liquidationPx: '85000',
    marginUsed: '10000',
    ...overrides,
  };
}

function makeFill(overrides: Partial<RawFill>): RawFill {
  return {
    coin: 'BTC',
    px: '90000',
    sz: '1',
    side: 'B',
    time: 1_000_000,
    startPosition: '0',
    dir: 'Open Long',
    closedPnl: '0',
    hash: '0x1',
    oid: 1,
    crossed: true,
    fee: '0',
    feeToken: 'USDC',
    tid: 1,
    ...overrides,
  };
}

describe('Mark price, Live estimation, Liquidation Risk & Fallback —', () => {
  it('computes markPx strictly from positionValue / |szi|', () => {
    expect(calculateSnapshotMarkPx('200000', '2')).toBeCloseTo(100_000, 8);
    expect(calculateSnapshotMarkPx('9180000', '-58460.15')).toBeCloseTo(157.030045253, 6);
    expect(calculateSnapshotMarkPx('100', '0')).toBe(0);
  });

  it('returns strict fallback "—" when liquidationPx is null, empty, or <= 0', () => {
    for (const badLiq of [null, undefined, '', '0', '-50']) {
      const liq = calculateLiquidationMetrics({
        szi: 2,
        markPx: 100_000,
        liquidationPxRaw: badLiq,
      });
      expect(liq.liquidationPx).toBeNull();
      expect(liq.liquidationPxDisplay).toBe('—');
      expect(liq.distancePct).toBeNull();
      expect(liq.distanceDisplay).toBe('—');
      expect(liq.risk).toBe('NONE');
      expect(liq.riskLabel).toBe('—');
    }
  });

  it('classifies Liq. Risk boundaries for LONG and SHORT positions', () => {
    // LONG: mark 100, liq 90 -> 10.0% => Low
    expect(
      calculateLiquidationMetrics({ szi: 1, markPx: 100, liquidationPxRaw: '90' }),
    ).toMatchObject({ risk: 'LOW', riskLabel: 'Low', distancePct: 10 });

    // LONG: mark 100, liq 94 -> 6.0% => Med
    expect(
      calculateLiquidationMetrics({ szi: 1, markPx: 100, liquidationPxRaw: '94' }),
    ).toMatchObject({ risk: 'MED', riskLabel: 'Med', distancePct: 6 });

    // SHORT: mark 100, liq 104 -> 4.0% => High
    expect(
      calculateLiquidationMetrics({ szi: -1, markPx: 100, liquidationPxRaw: '104' }),
    ).toMatchObject({ risk: 'HIGH', riskLabel: 'High', distancePct: 4 });

    // SHORT: mark >= liq -> 0% High
    expect(
      calculateLiquidationMetrics({ szi: -1, markPx: 110, liquidationPxRaw: '105' }),
    ).toMatchObject({ risk: 'HIGH', distancePct: 0 });
  });

  it('applies live allMids delta estimation accurately while flagging isEstimated', () => {
    const snapshot = parseSinglePerpPosition(makeRawPos());
    expect(snapshot?.markPx).toBe(100_000);
    expect(snapshot?.unrealizedPnlUsd).toBe(20_000);
    expect(snapshot?.isEstimated).toBe(false);

    // Live mid moves +$500 -> +2 * 500 = +$1,000 uPnL delta -> $21,000
    const live = parseSinglePerpPosition(makeRawPos(), {
      liveAllMids: { BTC: '100500' },
    });
    expect(live?.markPx).toBe(100_500);
    expect(live?.unrealizedPnlUsd).toBeCloseTo(21_000, 6);
    expect(live?.isEstimated).toBe(true);
  });

  it('merges Main Perp and HIP-3 positions with HIP-3 badges and skips zero-size rows', () => {
    const main: ClearinghouseState = {
      marginSummary: { accountValue: '100', totalNtlPos: '0', totalRawUsd: '100', totalMarginUsed: '0' },
      assetPositions: [
        { type: 'oneWay', position: makeRawPos({ coin: 'BTC', szi: '1', positionValue: '100000' }) },
        { type: 'oneWay', position: makeRawPos({ coin: 'ETH', szi: '0', positionValue: '0' }) },
      ],
    };
    const xyz: ClearinghouseState = {
      marginSummary: { accountValue: '50', totalNtlPos: '0', totalRawUsd: '50', totalMarginUsed: '0' },
      assetPositions: [
        {
          type: 'oneWay',
          position: makeRawPos({
            coin: 'xyz:XYZ100',
            szi: '-10',
            positionValue: '1500',
            liquidationPx: null,
          }),
        },
      ],
    };

    const merged = parsePerpPositions({
      mainClearinghouse: main,
      hip3Clearinghouses: { xyz },
    });

    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ coin: 'BTC', isHip3: false, hip3Badge: null, direction: 'LONG' });
    expect(merged[1]).toMatchObject({
      coin: 'xyz:XYZ100',
      ticker: 'XYZ100',
      dex: 'xyz',
      isHip3: true,
      hip3Badge: 'HIP-3 · xyz',
      direction: 'SHORT',
      markPx: 150,
    });
    expect(merged[1]!.liquidation.riskLabel).toBe('—');
  });
});

describe('"Dibuka sejak" algorithm & cache revalidation', () => {
  it('enforces Math.sign(posAfter) === Math.sign(currentSzi) so close-to-0 fills are never treated as opens', () => {
    const fills: RawFill[] = [
      // Cycle 1: open LONG at t=1000, close to 0 at t=2000
      makeFill({ time: 1000, side: 'B', startPosition: '0', sz: '5', tid: 1 }),
      makeFill({ time: 2000, side: 'A', startPosition: '5', sz: '5', dir: 'Close Long', tid: 2 }),
      // Cycle 2: re-open LONG at t=3000, add at t=4000, partial close at t=5000
      makeFill({ time: 3000, side: 'B', startPosition: '0', sz: '3', tid: 3 }),
      makeFill({ time: 4000, side: 'B', startPosition: '3', sz: '2', tid: 4 }),
      makeFill({ time: 5000, side: 'A', startPosition: '5', sz: '1', dir: 'Close Long', tid: 5 }),
    ];

    const res = findPositionOpenedAt(fills, 'BTC', 4, { nowMs: 5000 + 3_600_000 });
    expect(res.status).toBe('known');
    expect(res.openedAt).toBe(3000);
    expect(res.openingFill?.tid).toBe(3);

    // If only Cycle 1 fills exist (ending flat at 0) while currentSzi is +2 -> MUST return "Tidak diketahui"!
    const staleRes = findPositionOpenedAt(fills.slice(0, 2), 'BTC', 2);
    expect(staleRes.status).toBe('unknown');
    expect(staleRes.openedAt).toBeNull();
    expect(staleRes.displayText).toBe(POSITION_OPEN_UNKNOWN_LABEL);
    expect(staleRes.durationDisplay).toBe('—');
  });

  it('detects flip fills (LONG -> SHORT and SHORT -> LONG) cleanly', () => {
    const fills: RawFill[] = [
      makeFill({ time: 1000, side: 'B', startPosition: '0', sz: '10', tid: 1 }),
      makeFill({ time: 2000, side: 'A', startPosition: '10', sz: '15', dir: 'Long > Short', tid: 2 }),
      makeFill({ time: 3000, side: 'A', startPosition: '-5', sz: '2', dir: 'Open Short', tid: 3 }),
    ];

    const res = findPositionOpenedAt(fills, 'BTC', -7);
    expect(res.status).toBe('known');
    expect(res.openedAt).toBe(2000);
    expect(res.openingFill?.tid).toBe(2);
  });

  it('handles inverted tid on same-ms fills without ever sorting by tid', () => {
    // At t=1000: tid=999 opened 0 -> +5, tid=100 added +5 -> +10
    const fills = [
      { ...makeFill({ time: 1000, side: 'B', startPosition: '0', sz: '5', tid: 999 }), responseSeq: 0 },
      { ...makeFill({ time: 1000, side: 'B', startPosition: '5', sz: '5', tid: 100 }), responseSeq: 1 },
    ];

    const res = findPositionOpenedAt(fills, 'BTC', 10);
    expect(res.status).toBe('known');
    expect(res.openingFill?.tid).toBe(999);
  });

  it('returns "Tidak diketahui" when opening fill is beyond API history retention', () => {
    const fills: RawFill[] = [
      makeFill({ time: 1000, side: 'B', startPosition: '10', sz: '2', tid: 1 }),
      makeFill({ time: 2000, side: 'A', startPosition: '12', sz: '1', tid: 2 }),
    ];

    const res = findPositionOpenedAt(fills, 'BTC', 11);
    expect(res.status).toBe('unknown');
    expect(res.openedAt).toBeNull();
    expect(res.displayText).toBe('Tidak diketahui');
    expect(res.durationDisplay).toBe('—');
  });

  it('uses userFills fast-path (1 request, reversed from descending) before touching userFillsByTime', async () => {
    const getUserFills = vi.fn(async () => [
      // Descending order (newest first) as returned by Hyperliquid userFills
      makeFill({ time: 3000, side: 'B', startPosition: '2', sz: '3', tid: 2 }),
      makeFill({ time: 2000, side: 'B', startPosition: '0', sz: '2', tid: 1 }),
    ]);
    const getUserFillsByTime = vi.fn(async () => []);

    const res = await resolvePositionOpenedAtOnDemand({
      dataService: { getUserFills, getUserFillsByTime },
      user: '0xabc',
      coin: 'BTC',
      currentSzi: 5,
      nowMs: 10_000,
    });

    expect(res.status).toBe('known');
    expect(res.openedAt).toBe(2000);
    expect(res.usedDeepPath).toBe(false);
    expect(getUserFills).toHaveBeenCalledTimes(1);
    expect(getUserFillsByTime).not.toHaveBeenCalled();
  });

  it('falls back to forward-inclusive userFillsByTime deep-path when fast-path hits 2,000-fill cap', async () => {
    // 2,000 recent add fills (all startPosition > 0, so opening fill is not in fast-path)
    const fastFills: RawFill[] = Array.from({ length: 2000 }, (_, i) =>
      makeFill({
        time: 500_000 - i,
        side: 'B',
        startPosition: String(2000 - i),
        sz: '1',
        tid: 10_000 - i,
      }),
    );

    const getUserFills = vi.fn(async () => fastFills);
    const getUserFillsByTime = vi.fn(async () => [
      // Deep-path returns ascending fills including original open at t=100_000
      makeFill({ time: 100_000, side: 'B', startPosition: '0', sz: '1', tid: 1 }),
    ]);

    const res = await resolvePositionOpenedAtOnDemand({
      dataService: { getUserFills, getUserFillsByTime },
      user: '0xabc',
      coin: 'BTC',
      currentSzi: 2001,
      nowMs: 600_000,
    });

    expect(res.status).toBe('known');
    expect(res.openedAt).toBe(100_000);
    expect(res.usedDeepPath).toBe(true);
    expect(getUserFills).toHaveBeenCalledTimes(1);
    expect(getUserFillsByTime).toHaveBeenCalledTimes(1);
  });

  it('revalidates cached openedAt after offline gap (keeps intact if unbroken, updates if closed & reopened)', () => {
    const initialCache = {
      coin: 'BTC',
      openedAt: 1000,
      direction: 1 as const,
      lastValidatedFillTime: 2000,
      status: 'known' as const,
    };

    // Case 1: Only scale-in fill while offline -> cache stays valid
    const kept = revalidatePositionOpenCache({
      cache: initialCache,
      currentSzi: 8,
      recentFills: [makeFill({ time: 3000, side: 'B', startPosition: '5', sz: '3', tid: 10 })],
      nowMs: 5000,
    });
    expect(kept.wasInvalidated).toBe(false);
    expect(kept.entry.openedAt).toBe(1000);
    expect(kept.entry.lastValidatedFillTime).toBe(5000);

    // Case 2: Closed to 0 at t=3000 and reopened at t=4000 while offline -> cache MUST invalidate
    const invalidated = revalidatePositionOpenCache({
      cache: initialCache,
      currentSzi: 4,
      recentFills: [
        makeFill({ time: 3000, side: 'A', startPosition: '5', sz: '5', dir: 'Close Long', tid: 11 }),
        makeFill({ time: 4000, side: 'B', startPosition: '0', sz: '4', dir: 'Open Long', tid: 12 }),
      ],
      nowMs: 6000,
    });
    expect(invalidated.wasInvalidated).toBe(true);
    expect(invalidated.entry.openedAt).toBe(4000);
    expect(invalidated.result.status).toBe('known');
  });
});
