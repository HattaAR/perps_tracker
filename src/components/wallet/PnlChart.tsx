import { memo, useMemo } from 'react';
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
import { HeroNumber } from './HeroNumber';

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
  pnl: number;
  xLabel: string;
}

const TIMEFRAMES: ReadonlyArray<{ key: PortfolioPeriodKey; label: string }> = [
  { key: 'day', label: '1D' },
  { key: 'week', label: '1W' },
  { key: 'month', label: '1M' },
  { key: 'allTime', label: 'ALL' },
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
  hideBalances: boolean;
}

function PnlChartTooltip({ active, payload, period, hideBalances }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const isPositive = point.pnl >= 0;
  return (
    <div className="rounded-[10px] bg-[#161B22] border border-white/[0.10] px-3.5 py-2.5 shadow-xl">
      <div className="text-[11px] text-[#8B94A3] tabular-nums-strict">
        {period === 'day' ? formatWibTime(point.ts) : formatWibDateTime(point.ts)}
      </div>
      <div
        className={`mt-0.5 text-[14px] font-semibold ${
          isPositive ? 'text-[#D4F63D]' : 'text-[#EF4444]'
        }`}
      >
        <HeroNumber value={point.pnl} signed hideBalances={hideBalances} />
      </div>
    </div>
  );
}

/**
 * Cumulative PnL Chart (Recharts smooth spline), wrapped in `React.memo`
 * so high-frequency price ticks never trigger unnecessary chart re-renders.
 */
export const PnlChart = memo(function PnlChart({
  windowData,
  period,
  scope,
  hideBalances,
  onChangePeriod,
  onChangeScope,
}: PnlChartProps) {
  const points = useMemo<ChartPoint[]>(() => {
    if (!windowData || windowData.pnlHistory.length === 0) return [];
    return windowData.pnlHistory
      .map(([ts, rawVal]) => {
        const pnl = Number(rawVal);
        return {
          ts,
          pnl: Number.isFinite(pnl) ? pnl : 0,
          xLabel: formatAxisTick(ts, period),
        };
      })
      .sort((a, b) => a.ts - b.ts);
  }, [windowData, period]);

  const latestPnl = points.length > 0 ? points[points.length - 1]!.pnl : 0;
  const isPositive = latestPnl >= 0;
  const strokeColor = isPositive ? '#D4F63D' : '#EF4444';
  const gradientId = isPositive ? 'hlPnlGradLime' : 'hlPnlGradRed';

  return (
    <section
      aria-label="Grafik PnL Kumulatif"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-6 pt-[22px] pb-5 space-y-4"
    >
      {/* Chart Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-semibold text-[#F5F7FA] tracking-[-0.005em]">
            Grafik PnL Kumulatif
          </h2>
          <span
            className={`text-[15px] font-semibold ${
              isPositive ? 'text-[#22C55E]' : 'text-[#EF4444]'
            }`}
          >
            <HeroNumber value={latestPnl} signed hideBalances={hideBalances} />
          </span>

          <div className="flex items-center gap-1 pl-2 text-[11.5px]">
            <button
              type="button"
              onClick={() => onChangeScope('ALL')}
              className={`px-2 py-0.5 rounded-[6px] transition-colors cursor-pointer ${
                scope === 'ALL'
                  ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                  : 'text-[#6E7785] hover:text-[#E5E7EB]'
              }`}
            >
              All Account
            </button>
            <button
              type="button"
              onClick={() => onChangeScope('PERP_ONLY')}
              className={`px-2 py-0.5 rounded-[6px] transition-colors cursor-pointer ${
                scope === 'PERP_ONLY'
                  ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                  : 'text-[#6E7785] hover:text-[#E5E7EB]'
              }`}
            >
              Perp Only
            </button>
          </div>
        </div>

        {/* Native Hyperliquid Timeframe Pills (1D | 1W | 1M | ALL) */}
        <div className="flex items-center gap-1.5">
          {TIMEFRAMES.map((tf) => {
            const active = tf.key === period;
            return (
              <button
                key={tf.key}
                type="button"
                onClick={() => onChangePeriod(tf.key)}
                className={`h-[24px] px-2.5 rounded-[6px] text-[11px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[rgba(212,246,61,0.11)] text-[#D4F63D]'
                    : 'text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Borderless Plot Area with Ambient Radial Glow */}
      <div className="h-[208px] w-full ambient-glow-chart rounded-[12px]">
        {points.length < 2 ? (
          <div className="h-full flex items-center justify-center text-[12px] text-[#5A6372]">
            Belum ada riwayat grafik PnL yang cukup untuk periode ini.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
            <AreaChart
              data={points}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="hlPnlGradLime" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#D4F63D" stopOpacity={0.18} />
                  <stop offset="65%" stopColor="#D4F63D" stopOpacity={0.04} />
                  <stop offset="100%" stopColor="#D4F63D" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="hlPnlGradRed" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#EF4444" stopOpacity={0.18} />
                  <stop offset="65%" stopColor="#EF4444" stopOpacity={0.04} />
                  <stop offset="100%" stopColor="#EF4444" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                horizontal
                vertical={false}
                stroke="rgba(255, 255, 255, 0.04)"
              />
              <XAxis
                dataKey="xLabel"
                axisLine={false}
                tickLine={false}
                minTickGap={48}
                tick={{ fill: '#5A6372', fontSize: 11 }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={64}
                tickFormatter={(val: number) =>
                  hideBalances ? '•••' : formatCompactUsd(val, { signed: true })
                }
                tick={{ fill: '#5A6372', fontSize: 11 }}
              />
              <Tooltip
                cursor={{
                  stroke: 'rgba(255, 255, 255, 0.10)',
                  strokeWidth: 1,
                }}
                content={
                  <PnlChartTooltip period={period} hideBalances={hideBalances} />
                }
              />
              <Area
                type="monotone"
                dataKey="pnl"
                stroke={strokeColor}
                strokeWidth={2.25}
                fill={`url(#${gradientId})`}
                isAnimationActive={false}
                activeDot={{
                  r: 5,
                  fill: '#0E1116',
                  stroke: strokeColor,
                  strokeWidth: 2.5,
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
});
