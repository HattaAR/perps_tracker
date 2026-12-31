import { memo, useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PortfolioWindow } from '../../schemas/hyperliquidApi';
import type {
  PortfolioPeriodKey,
  PortfolioScope,
} from '../../hooks/useSingleWalletData';
import { formatCompactUsd } from '../../utils/format';
import { formatWibDateTime, formatWibTime, WIB_OFFSET_MS } from '../../utils/timeWib';
import { NestedCard, SegmentedControl, type SegmentedOption } from '../ui/Primitives';
import { HeroNumber } from './HeroNumber';

type ChartMetricMode = 'pnl' | 'equity';

interface PnlChartProps {
  windowData: PortfolioWindow | null;
  period: PortfolioPeriodKey;
  scope: PortfolioScope;
  hideBalances: boolean;
  onChangePeriod: (period: PortfolioPeriodKey) => void;
  onChangeScope: (scope: PortfolioScope) => void;
}

interface ChartPoint {
  ts: number;
  value: number;
  xLabel: string;
}

const METRIC_OPTIONS: readonly SegmentedOption<ChartMetricMode>[] = [
  { value: 'pnl', label: 'PnL' },
  { value: 'equity', label: 'Ekuitas' },
];

const TIMEFRAME_OPTIONS: readonly SegmentedOption<PortfolioPeriodKey>[] = [
  { value: 'day', label: '1D' },
  { value: 'week', label: '1W' },
  { value: 'month', label: '1M' },
  { value: 'allTime', label: 'ALL' },
];

const SCOPE_OPTIONS: readonly SegmentedOption<PortfolioScope>[] = [
  { value: 'ALL', label: 'All' },
  { value: 'PERP_ONLY', label: 'Perp' },
];

const ID_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function formatAxisTick(ts: number, period: PortfolioPeriodKey): string {
  const d = new Date(ts + WIB_OFFSET_MS);
  if (period === 'day') {
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = ID_MONTHS[d.getUTCMonth()] ?? 'Jan';
  return `${day} ${mon}`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload: ChartPoint }>;
  period: PortfolioPeriodKey;
  metric: ChartMetricMode;
  hideBalances: boolean;
}

function PnlChartTooltip({
  active,
  payload,
  period,
  metric,
  hideBalances,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const isEquity = metric === 'equity';
  const isPositive = point.value >= 0;

  return (
    <div className="rounded-[10px] bg-[#F4F4F6] text-[#0B0B0D] px-3.5 py-2 shadow-2xl space-y-0.5">
      <div className="text-[10.5px] text-[#52525B] num-mono">
        {period === 'day' ? formatWibTime(point.ts) : formatWibDateTime(point.ts)}
      </div>
      <div
        className={`text-[13.5px] font-bold ${
          isEquity
            ? 'text-[#0B0B0D]'
            : isPositive
              ? 'text-[#059669]'
              : 'text-[#DC2626]'
        }`}
      >
        <HeroNumber value={point.value} signed={!isEquity} hideBalances={hideBalances} />
      </div>
    </div>
  );
}

/**
 * Cumulative PnL & Account Equity Curve Nested Card on Detail Wallet (`B4`).
 * - Toggle between `PnL` (`pnlHistory`) and `Ekuitas` (`accountValueHistory`)
 * - Adaptive green/red stroke on PnL curve + period trading volume (`vlm`)
 * - Wrapped in `React.memo` with ZERO `allMids` subscriptions
 */
export const PnlChart = memo(function PnlChart({
  windowData,
  period,
  scope,
  hideBalances,
  onChangePeriod,
  onChangeScope,
}: PnlChartProps) {
  const [metric, setMetric] = useState<ChartMetricMode>('pnl');

  const points = useMemo<ChartPoint[]>(() => {
    if (!windowData) return [];
    const series =
      metric === 'equity' ? windowData.accountValueHistory : windowData.pnlHistory;
    if (!series || series.length === 0) return [];
    return series
      .map(([ts, rawVal]) => {
        const value = Number(rawVal);
        return {
          ts,
          value: Number.isFinite(value) ? value : 0,
          xLabel: formatAxisTick(ts, period),
        };
      })
      .sort((a, b) => a.ts - b.ts);
  }, [windowData, period, metric]);

  const latestVal = points.length > 0 ? points[points.length - 1]!.value : 0;
  const firstVal = points.length > 0 ? points[0]!.value : 0;
  const deltaVal = latestVal - firstVal;

  const periodVolumeUsd = useMemo(() => {
    if (!windowData?.vlm) return null;
    const parsed = Number(windowData.vlm);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [windowData?.vlm]);

  const isEquity = metric === 'equity';
  const isPnlNegative = !isEquity && latestVal < -1e-6;
  const isTrendPositive = deltaVal >= -1e-6;

  // Adaptive color: Green for positive PnL, Red for negative PnL, Cobalt for Equity curve
  const strokeColor = isEquity
    ? '#4B9CE2'
    : isPnlNegative
      ? '#F87171'
      : '#34D399';
  const gradientId = isEquity
    ? 'hlEquityGradMatte'
    : isPnlNegative
      ? 'hlPnlNegGradMatte'
      : 'hlPnlPosGradMatte';

  return (
    <NestedCard
      microHeader={isEquity ? 'GRAFIK EKUITAS AKUN' : 'GRAFIK PNL KUMULATIF'}
      icon={<TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />}
      ariaLabel={isEquity ? 'Grafik Ekuitas Akun' : 'Grafik PnL Kumulatif'}
      headerRight={
        <div className="flex items-center gap-1.5">
          <SegmentedControl
            options={METRIC_OPTIONS}
            value={metric}
            onChange={setMetric}
            ariaLabel="Pilih mode grafik PnL atau Ekuitas"
            size="xs"
            accentActive
          />
          <SegmentedControl
            options={SCOPE_OPTIONS}
            value={scope}
            onChange={onChangeScope}
            ariaLabel="Cakupan grafik"
            size="xs"
          />
        </div>
      }
      innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div
            className={`text-[22px] sm:text-[26px] leading-[28px] sm:leading-[30px] font-semibold tracking-[-0.02em] truncate ${
              isEquity
                ? 'text-text-primary'
                : latestVal > 1e-6
                  ? 'text-perp-long'
                  : latestVal < -1e-6
                    ? 'text-perp-short'
                    : 'text-text-primary'
            }`}
          >
            <HeroNumber value={latestVal} signed={!isEquity} hideBalances={hideBalances} />
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] sm:text-[11.5px] num-mono">
            <span>
              <span
                className={
                  isTrendPositive
                    ? 'text-perp-long font-medium'
                    : 'text-perp-short font-medium'
                }
              >
                {isTrendPositive ? '▲' : '▼'}{' '}
                {formatCompactUsd(deltaVal, { signed: true, hideBalances })}
              </span>
              <span className="text-text-muted font-sans"> perubahan periode</span>
            </span>

            {periodVolumeUsd !== null ? (
              <>
                <span className="text-text-dim" aria-hidden="true">
                  ·
                </span>
                <span className="text-text-muted">
                  Vol{' '}
                  <strong className="text-text-body font-medium">
                    {formatCompactUsd(periodVolumeUsd, { hideBalances })}
                  </strong>
                </span>
              </>
            ) : null}
          </div>
        </div>

        <SegmentedControl
          options={TIMEFRAME_OPTIONS}
          value={period}
          onChange={onChangePeriod}
          ariaLabel="Rentang waktu grafik"
          size="xs"
          accentActive
          className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex"
        />
      </div>

      <div className="h-[196px] sm:h-[224px] w-full rounded-[10px] bg-surface-plot/75 border border-white/[0.04] px-1.5 sm:px-2 pt-3 pb-1 overflow-hidden">
        {points.length < 2 ? (
          <div className="h-full flex items-center justify-center text-[12px] text-text-muted text-center px-4">
            Belum ada riwayat grafik {isEquity ? 'ekuitas' : 'PnL'} yang cukup untuk periode ini.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={190}>
            <AreaChart
              data={points}
              margin={{ top: 10, right: 14, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
                  <stop offset="68%" stopColor={strokeColor} stopOpacity={0.05} />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                horizontal
                vertical
                strokeDasharray="3 3"
                stroke="rgba(255, 255, 255, 0.045)"
              />
              <XAxis
                dataKey="xLabel"
                axisLine={false}
                tickLine={false}
                minTickGap={48}
                tick={{ fill: '#767681', fontSize: 10.5, fontFamily: 'IBM Plex Mono' }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={52}
                tickFormatter={(val: number) =>
                  hideBalances ? '•••' : formatCompactUsd(val, { signed: !isEquity })
                }
                tick={{ fill: '#767681', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
              />
              <Tooltip
                cursor={{
                  stroke: strokeColor,
                  strokeWidth: 1,
                  strokeDasharray: '3 3',
                }}
                content={
                  <PnlChartTooltip
                    period={period}
                    metric={metric}
                    hideBalances={hideBalances}
                  />
                }
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={strokeColor}
                strokeWidth={2}
                fill={`url(#${gradientId})`}
                isAnimationActive={false}
                activeDot={{
                  r: 5,
                  fill: '#121215',
                  stroke: strokeColor,
                  strokeWidth: 2.5,
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </NestedCard>
  );
});
