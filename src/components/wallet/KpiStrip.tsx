import { useMemo } from 'react';
import {
  FUNDING_EXCLUDED_DISCLOSURE,
  WATCHLIST_PNL_BASIS_META,
  type AccountEquityResult,
  type ParsedPerpPosition,
  type RealizedPnlScope,
  type RealizedPnlTodayResult,
  type WatchlistPnlBasis,
} from '../../domain';
import type {
  PortfolioPeriodKey,
  PortfolioPeriodSummary,
} from '../../hooks/useSingleWalletData';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { formatCompactUsd } from '../../utils/format';
import { InfoTooltip, SegmentedControl, type SegmentedOption } from '../ui/Primitives';
import { HeroNumber } from './HeroNumber';

interface KpiStripProps {
  equity: AccountEquityResult;
  positions: readonly ParsedPerpPosition[];
  totalPerpUPnlUsd: number;
  mainPerpUPnlUsd: number;
  hip3PerpUPnlUsd: number;
  realizedScope: RealizedPnlScope;
  onChangeRealizedScope: (scope: RealizedPnlScope) => void;
  realizedPnlAll: RealizedPnlTodayResult | null;
  realizedPnlPerp: RealizedPnlTodayResult | null;
  portfolioPeriod: PortfolioPeriodKey;
  onChangePortfolioPeriod: (period: PortfolioPeriodKey) => void;
  portfolioSummary: PortfolioPeriodSummary;
  isBorrowLendLoading: boolean;
  hideBalances: boolean;
  pnlBasis?: WatchlistPnlBasis;
}

const REALIZED_SCOPE_OPTIONS: readonly SegmentedOption<RealizedPnlScope>[] = [
  { value: 'ALL', label: 'All' },
  { value: 'PERP_ONLY', label: 'Perp' },
];

function signedColor(value: number | null): string {
  if (value === null || Math.abs(value) < 1e-9) return 'text-text-primary';
  return value > 0 ? 'text-perp-long' : 'text-perp-short';
}

/**
 * Isolated leaf cell subscribing selectively to `useLiveMidsForCoins` so live `allMids`
 * ticks update uPnL Aktif (Estimasi) without re-rendering sibling cells or `PnlChart`.
 */
function LiveUnrealizedPnlCell({
  positions,
  fallbackMainUPnl,
  fallbackHip3UPnl,
  fallbackTotalUPnl,
  periodPnlLabel,
  periodPnlVal,
  hideBalances,
}: {
  positions: readonly ParsedPerpPosition[];
  fallbackMainUPnl: number;
  fallbackHip3UPnl: number;
  fallbackTotalUPnl: number;
  periodPnlLabel: string | null;
  periodPnlVal: number | null;
  hideBalances: boolean;
}) {
  const watchedCoins = useMemo(() => positions.map((p) => p.coin), [positions]);
  const liveMids = useLiveMidsForCoins(watchedCoins, 0);

  const { mainUPnl, hip3UPnl, totalUPnl } = useMemo(() => {
    if (positions.length === 0) {
      return {
        mainUPnl: fallbackMainUPnl,
        hip3UPnl: fallbackHip3UPnl,
        totalUPnl: fallbackTotalUPnl,
      };
    }

    let mainSum = 0;
    let hip3Sum = 0;

    for (const pos of positions) {
      const rawMid = liveMids[pos.coin];
      const liveMid = rawMid !== undefined ? Number(rawMid) : NaN;
      const uPnl =
        Number.isFinite(liveMid) && liveMid > 0
          ? pos.unrealizedPnlUsd + pos.szi * (liveMid - pos.snapshotMarkPx)
          : pos.unrealizedPnlUsd;

      if (pos.isHip3) hip3Sum += uPnl;
      else mainSum += uPnl;
    }

    return {
      mainUPnl: mainSum,
      hip3UPnl: hip3Sum,
      totalUPnl: mainSum + hip3Sum,
    };
  }, [positions, liveMids, fallbackMainUPnl, fallbackHip3UPnl, fallbackTotalUPnl]);

  const isPos = totalUPnl > 1e-9;
  const isNeg = totalUPnl < -1e-9;

  return (
    <div className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0 border-r border-b xl:border-b-0 border-white/[0.07]">
      <div className="flex items-center justify-between gap-1 min-w-0">
        <span className="inline-flex items-center gap-1 text-[11px] sm:text-[11.5px] font-medium text-text-muted truncate">
          <span className="truncate">uPnL Aktif</span>
          <span className="hidden sm:inline-flex">
            <InfoTooltip
              label="Penjelasan uPnL Aktif"
              align="left"
              content="Estimasi untung/rugi berjalan dari posisi Perp yang masih terbuka, diperbarui langsung dari harga mid WebSocket."
            />
          </span>
        </span>
        <span
          className={`text-[10px] font-semibold shrink-0 ${
            isPos ? 'text-perp-long' : isNeg ? 'text-perp-short' : 'text-text-dim'
          }`}
        >
          {isPos ? '▲' : isNeg ? '▼' : 'Est.'}
        </span>
      </div>

      <div
        className={`text-[16px] sm:text-[21px] leading-[21px] sm:leading-[25px] font-semibold truncate ${signedColor(
          totalUPnl,
        )}`}
      >
        <HeroNumber value={totalUPnl} signed hideBalances={hideBalances} />
      </div>

      <div className="text-[10.5px] sm:text-[11px] text-text-muted num-mono truncate">
        {periodPnlLabel && periodPnlVal !== null ? (
          <>
            {periodPnlLabel}{' '}
            <span className={periodPnlVal >= 0 ? 'text-perp-long' : 'text-perp-short'}>
              {formatCompactUsd(periodPnlVal, { signed: true, hideBalances })}
            </span>
          </>
        ) : (
          <>
            Main {formatCompactUsd(mainUPnl, { signed: true, hideBalances })}
            {Math.abs(hip3UPnl) > 1e-6
              ? ` · HIP-3 ${formatCompactUsd(hip3UPnl, { signed: true, hideBalances })}`
              : ''}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Compact 2×2 Mobile / 4-Column Desktop KPI Ribbon for `Detail Wallet`
 * — keeps mobile height tight so `Posisi Perp` is immediately visible without long scrolling!
 */
export function KpiStrip({
  equity,
  positions,
  totalPerpUPnlUsd,
  mainPerpUPnlUsd,
  hip3PerpUPnlUsd,
  realizedScope,
  onChangeRealizedScope,
  realizedPnlAll,
  realizedPnlPerp,
  portfolioSummary,
  hideBalances,
  pnlBasis = 'activeUPnl',
}: KpiStripProps) {
  const activeRealized =
    realizedScope === 'PERP_ONLY' ? realizedPnlPerp : realizedPnlAll;
  const realizedVal = activeRealized?.selectedRealizedPnlUsd ?? 0;

  const { marginUsedUsd, perpLongUsd, perpShortUsd } = useMemo(() => {
    let margin = 0;
    let longUsd = 0;
    let shortUsd = 0;
    for (const pos of positions) {
      if (Number.isFinite(pos.marginUsedUsd) && pos.marginUsedUsd > 0) {
        margin += pos.marginUsedUsd;
      }
      if (pos.direction === 'LONG') longUsd += pos.positionValueUsd;
      else shortUsd += pos.positionValueUsd;
    }
    return { marginUsedUsd: margin, perpLongUsd: longUsd, perpShortUsd: shortUsd };
  }, [positions]);

  const totalNotionalUsd = perpLongUsd + perpShortUsd;
  const marginPctOfEquity =
    equity.accountValueUsd > 1e-6 && marginUsedUsd > 0
      ? Math.min(999, (marginUsedUsd / equity.accountValueUsd) * 100)
      : 0;
  const effectiveLeverage =
    equity.accountValueUsd > 1e-6 && totalNotionalUsd > 0
      ? totalNotionalUsd / equity.accountValueUsd
      : 0;

  // Free cash / dry powder hint (`B2`)
  const freeCashUsd =
    equity.withdrawableUsd !== null && equity.withdrawableUsd !== undefined
      ? equity.requiresBorrowLend
        ? Math.max(equity.withdrawableUsd, equity.spotStableUsd)
        : equity.withdrawableUsd + equity.spotStableUsd
      : equity.spotStableUsd;

  const periodPnlLabel =
    pnlBasis === 'activeUPnl' ? null : WATCHLIST_PNL_BASIS_META[pnlBasis].label;
  const periodPnlVal =
    pnlBasis === '7d'
      ? portfolioSummary.week
      : pnlBasis === '30d'
        ? portfolioSummary.month
        : pnlBasis === 'allTime'
          ? portfolioSummary.allTime
          : null;

  return (
    <section
      aria-label="Ringkasan Metrik Operasional Wallet"
      className="rounded-[16px] bg-surface-panel border border-white/[0.075] grid grid-cols-2 xl:grid-cols-4 overflow-hidden min-w-0"
    >
      {/* Cell 1: uPnL Aktif */}
      <LiveUnrealizedPnlCell
        positions={positions}
        fallbackMainUPnl={mainPerpUPnlUsd}
        fallbackHip3UPnl={hip3PerpUPnlUsd}
        fallbackTotalUPnl={totalPerpUPnlUsd}
        periodPnlLabel={periodPnlLabel}
        periodPnlVal={periodPnlVal}
        hideBalances={hideBalances}
      />

      {/* Cell 2: Margin Terpakai */}
      <div className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0 border-b xl:border-b-0 xl:border-r border-white/[0.07]">
        <div className="flex items-center justify-between gap-1 min-w-0">
          <span className="text-[11px] sm:text-[11.5px] font-medium text-text-muted truncate">
            Margin Terpakai
          </span>
          <span className="text-[10px] sm:text-[10.5px] text-text-dim num-mono shrink-0">
            {positions.length} pos
          </span>
        </div>

        <div className="text-[16px] sm:text-[21px] leading-[21px] sm:leading-[25px] font-semibold text-text-primary truncate">
          <HeroNumber value={marginUsedUsd} hideBalances={hideBalances} />
        </div>

        <div className="text-[10.5px] sm:text-[11px] text-text-muted num-mono truncate">
          {totalNotionalUsd > 0
            ? `Nosional ${formatCompactUsd(totalNotionalUsd, { hideBalances })}`
            : 'Tanpa posisi aktif'}
        </div>
      </div>

      {/* Cell 3: Rasio Margin & Sisa Peluru */}
      <div className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0 border-r border-white/[0.07]">
        <div className="flex items-center justify-between gap-1 min-w-0">
          <span className="inline-flex items-center gap-1 text-[11px] sm:text-[11.5px] font-medium text-text-muted truncate">
            <span className="truncate">Rasio Margin</span>
            <span className="hidden sm:inline-flex">
              <InfoTooltip
                label="Penjelasan rasio margin dan leverage"
                align="center"
                content="Aman (<35%), Moderat (35%–65%), Agresif (>65%). Leverage efektif = total nilai posisi dibagi total ekuitas."
              />
            </span>
          </span>
          <span
            className={`text-[10.5px] sm:text-[11px] font-semibold num-mono shrink-0 ${
              marginPctOfEquity >= 65
                ? 'text-perp-short'
                : marginPctOfEquity >= 35
                  ? 'text-accent-orange'
                  : 'text-perp-long'
            }`}
          >
            {effectiveLeverage > 0 ? `${effectiveLeverage.toFixed(2)}x` : '0.00x'}
          </span>
        </div>

        <div className="text-[16px] sm:text-[21px] leading-[21px] sm:leading-[25px] font-semibold text-text-primary num-mono truncate">
          {marginPctOfEquity.toFixed(1)}%
        </div>

        <div className="text-[10.5px] sm:text-[11px] text-text-muted num-mono truncate">
          {marginPctOfEquity >= 65 ? 'Agresif' : marginPctOfEquity >= 35 ? 'Moderat' : 'Aman'} ·
          Bebas {formatCompactUsd(freeCashUsd, { hideBalances })}
        </div>
      </div>

      {/* Cell 4: Realized Today (WIB) */}
      <div className="p-3 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
        <div className="flex items-center justify-between gap-1 min-w-0">
          <span className="text-[11px] sm:text-[11.5px] font-medium text-text-muted truncate">
            Realized
          </span>
          <SegmentedControl
            options={REALIZED_SCOPE_OPTIONS}
            value={realizedScope}
            onChange={onChangeRealizedScope}
            ariaLabel="Cakupan Realized PnL"
            size="xs"
            className="!h-[24px] sm:!h-[26px]"
          />
        </div>

        <div
          className={`text-[16px] sm:text-[21px] leading-[21px] sm:leading-[25px] font-semibold truncate ${signedColor(
            realizedVal,
          )}`}
        >
          <HeroNumber value={realizedVal} signed hideBalances={hideBalances} />
        </div>

        <div
          className="text-[10px] sm:text-[10.5px] text-text-muted truncate"
          title={FUNDING_EXCLUDED_DISCLOSURE}
        >
          {FUNDING_EXCLUDED_DISCLOSURE}
        </div>
      </div>
    </section>
  );
}
