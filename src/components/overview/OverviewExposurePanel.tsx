import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CoinConsensusResult, OverviewKpis } from '../../domain';
import { formatCompactUsd } from '../../utils/format';
import { SegmentedControl, type SegmentedOption } from '../ui/Primitives';
import { HeroNumber } from '../wallet/HeroNumber';

type ExposureLens = 'all' | 'perp' | 'spot';

interface OverviewExposurePanelProps {
  kpis: OverviewKpis;
  consensus: CoinConsensusResult;
  posSyncedCount: number;
  fillsNonMmSyncedCount: number;
  ledgerSyncedCount: number;
  hideBalances: boolean;
  onSelectPerpCoin: (coin: string) => void;
  onSelectSpotToken: (symbol: string) => void;
}

const LENS_OPTIONS: readonly SegmentedOption<ExposureLens>[] = [
  { value: 'all', label: 'Semua' },
  { value: 'perp', label: 'Perp' },
  { value: 'spot', label: 'Spot' },
];

interface PerpBarDatum {
  coin: string;
  ticker: string;
  longUsd: number;
  shortUsd: number;
  totalUsd: number;
  uPnlUsd: number;
}

interface SpotBarDatum {
  symbol: string;
  buyUsd: number;
  sellUsd: number;
  netFlowUsd: number;
}

function ExposureTooltip({
  active,
  payload,
  lens,
  hideBalances,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload: PerpBarDatum | SpotBarDatum }>;
  lens: ExposureLens;
  hideBalances: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const raw = payload[0]?.payload;
  if (!raw) return null;

  if (lens === 'spot') {
    const d = raw as SpotBarDatum;
    return (
      <div className="rounded-[8px] bg-[#15181E] border border-white/[0.12] px-3.5 py-2.5 text-[11.5px] space-y-1 shadow-2xl">
        <div className="font-semibold text-text-primary">{d.symbol} · Spot Hari Ini</div>
        <div className="num-mono text-spot-buy">
          Beli: {formatCompactUsd(d.buyUsd, { hideBalances })}
        </div>
        <div className="num-mono text-spot-sell">
          Jual: {formatCompactUsd(d.sellUsd, { hideBalances })}
        </div>
        <div className="num-mono font-semibold text-text-primary pt-0.5 border-t border-white/[0.08]">
          Net: {formatCompactUsd(d.netFlowUsd, { signed: true, hideBalances })}
        </div>
      </div>
    );
  }

  const d = raw as PerpBarDatum;
  return (
    <div className="rounded-[8px] bg-[#15181E] border border-white/[0.12] px-3.5 py-2.5 text-[11.5px] space-y-1 shadow-2xl">
      <div className="font-semibold text-text-primary">{d.ticker} · Perp Exposure</div>
      <div className="num-mono text-perp-long">
        Long: {formatCompactUsd(d.longUsd, { hideBalances })}
      </div>
      <div className="num-mono text-perp-short">
        Short: {formatCompactUsd(d.shortUsd, { hideBalances })}
      </div>
      <div className="num-mono text-text-secondary pt-0.5 border-t border-white/[0.08]">
        uPnL Est:{' '}
        <span className={d.uPnlUsd >= 0 ? 'text-perp-long' : 'text-perp-short'}>
          {formatCompactUsd(d.uPnlUsd, { signed: true, hideBalances })}
        </span>
      </div>
    </div>
  );
}

/**
 * Row 2 Right Panel (`65%`) of Overview Bento Grid:
 * Hero Exposure metric top-left, compact lens filter (`Semua | Perp | Spot`) top-right,
 * spacious Long vs Short + Spot Flow comparison chart, and bottom proportion bar strip.
 */
export function OverviewExposurePanel({
  kpis,
  consensus,
  posSyncedCount,
  fillsNonMmSyncedCount,
  ledgerSyncedCount,
  hideBalances,
  onSelectPerpCoin,
  onSelectSpotToken,
}: OverviewExposurePanelProps) {
  const [lens, setLens] = useState<ExposureLens>('all');

  const perpData = useMemo<PerpBarDatum[]>(
    () =>
      consensus.perpCoins.slice(0, 7).map((item) => ({
        coin: item.coin,
        ticker: item.ticker,
        longUsd: item.longUsd,
        shortUsd: item.shortUsd,
        totalUsd: item.totalExposureUsd,
        uPnlUsd: item.totalUPnlUsd,
      })),
    [consensus.perpCoins],
  );

  const spotData = useMemo<SpotBarDatum[]>(
    () =>
      consensus.spotTokens.slice(0, 7).map((tok) => ({
        symbol: tok.symbol,
        buyUsd: tok.buyUsd,
        sellUsd: tok.sellUsd,
        netFlowUsd: tok.netFlowUsd,
      })),
    [consensus.spotTokens],
  );

  const heroValue =
    lens === 'spot' ? kpis.totalSpotNonStableUsd : kpis.totalPerpExposureUsd;
  const heroTitle =
    lens === 'spot'
      ? 'Spot Holdings Non-Stablecoin & Arus Hari Ini'
      : 'Eksposur & Sentimen Watchlist';

  const hasPerp = kpis.totalPerpExposureUsd > 1e-6;
  const longWidth = hasPerp ? Math.max(3, Math.min(97, kpis.longPct)) : 50;
  const shortWidth = hasPerp ? 100 - longWidth : 50;

  const spotFlowTotal = kpis.spotBuyTodayUsd + kpis.spotSellTodayUsd;
  const buyPct = spotFlowTotal > 0 ? (kpis.spotBuyTodayUsd / spotFlowTotal) * 100 : 50;
  const sellPct = spotFlowTotal > 0 ? 100 - buyPct : 50;

  return (
    <section
      aria-label="Ringkasan Eksposur dan Sentimen Watchlist"
      className="p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0"
    >
      {/* Top Row: Hero Exposure Number (Left) + Segmented Lens Control (Right) */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="text-[13px] font-medium text-text-secondary">{heroTitle}</div>
          <div className="text-[28px] sm:text-[31px] leading-[36px] font-bold text-text-primary truncate">
            <HeroNumber value={heroValue} hideBalances={hideBalances} />
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] num-mono">
            {lens === 'spot' ? (
              <span
                className={`font-semibold ${
                  kpis.netSpotFlowTodayUsd >= 0 ? 'text-spot-buy' : 'text-spot-sell'
                }`}
              >
                {kpis.netSpotFlowTodayUsd >= 0 ? '▲' : '▼'} Net Flow{' '}
                {formatCompactUsd(kpis.netSpotFlowTodayUsd, { signed: true, hideBalances })}
              </span>
            ) : (
              <span
                className={`font-semibold ${
                  kpis.totalPerpUPnlUsd >= 0 ? 'text-perp-long' : 'text-perp-short'
                }`}
              >
                {kpis.totalPerpUPnlUsd >= 0 ? '▲' : '▼'} uPnL{' '}
                {formatCompactUsd(kpis.totalPerpUPnlUsd, { signed: true, hideBalances })} (Estimasi)
              </span>
            )}
            <span className="text-text-muted">
              · {kpis.activeWalletCount} aktif / {kpis.idleWalletCount} idle
            </span>
          </div>
        </div>

        <div className="flex flex-col items-start sm:items-end gap-1.5 w-full sm:w-auto min-w-0">
          <SegmentedControl
            options={LENS_OPTIONS}
            value={lens}
            onChange={setLens}
            ariaLabel="Filter visualisasi eksposur"
            size="xs"
            accentActive
          />
          <span className="text-[10.5px] text-text-muted num-mono text-left sm:text-right break-words max-w-full">
            Positions {posSyncedCount}/{kpis.totalWallets} · Fills {fillsNonMmSyncedCount}/
            {kpis.nonMmWalletCount}
            {kpis.mmWalletCount > 0 ? ` (${kpis.mmWalletCount} MM on-demand)` : ''} · Ledger{' '}
            {ledgerSyncedCount}/{kpis.totalWallets}
          </span>
        </div>
      </div>

      {/* Spacious Chart Plot Area */}
      <div className="h-[192px] sm:h-[205px] w-full rounded-[6px] bg-surface-plot/70 border border-white/[0.04] px-1.5 sm:px-2 pt-3 pb-1 overflow-hidden">
        {lens === 'spot' ? (
          spotData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-[12px] text-text-muted">
              Belum ada arus Spot non-stablecoin sejak 00:00 WIB.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={170}>
              <BarChart
                data={spotData}
                margin={{ top: 6, right: 12, left: 0, bottom: 0 }}
                barGap={4}
              >
                <CartesianGrid
                  stroke="rgba(255, 255, 255, 0.045)"
                  strokeDasharray="3 3"
                  vertical
                  horizontal
                />
                <XAxis
                  dataKey="symbol"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#767D8B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={50}
                  tickFormatter={(v: number) =>
                    hideBalances ? '•••' : formatCompactUsd(v)
                  }
                  tick={{ fill: '#767D8B', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(255, 255, 255, 0.03)' }}
                  content={<ExposureTooltip lens="spot" hideBalances={hideBalances} />}
                />
                <Bar
                  dataKey="buyUsd"
                  name="Akumulasi"
                  fill="#38BDF8"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={24}
                  isAnimationActive={false}
                  onClick={(entry) => {
                    const payload = entry?.payload as SpotBarDatum | undefined;
                    if (payload?.symbol) onSelectSpotToken(payload.symbol);
                  }}
                  className="cursor-pointer"
                />
                <Bar
                  dataKey="sellUsd"
                  name="Distribusi"
                  fill="#E5A93B"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={24}
                  isAnimationActive={false}
                  onClick={(entry) => {
                    const payload = entry?.payload as SpotBarDatum | undefined;
                    if (payload?.symbol) onSelectSpotToken(payload.symbol);
                  }}
                  className="cursor-pointer"
                />
              </BarChart>
            </ResponsiveContainer>
          )
        ) : perpData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-[12px] text-text-muted">
            Belum ada posisi Perp terbuka pada filter watchlist saat ini.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={170}>
            <BarChart
              data={perpData}
              margin={{ top: 6, right: 12, left: 0, bottom: 0 }}
              barGap={4}
            >
              <CartesianGrid
                stroke="rgba(255, 255, 255, 0.045)"
                strokeDasharray="3 3"
                vertical
                horizontal
              />
              <XAxis
                dataKey="ticker"
                axisLine={false}
                tickLine={false}
                tick={{ fill: '#767D8B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={58}
                tickFormatter={(v: number) =>
                  hideBalances ? '•••' : formatCompactUsd(v)
                }
                tick={{ fill: '#767D8B', fontSize: 10.5, fontFamily: 'IBM Plex Mono' }}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255, 255, 255, 0.03)' }}
                content={<ExposureTooltip lens={lens} hideBalances={hideBalances} />}
              />
              <Bar
                dataKey="longUsd"
                name="Perp Long"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
                isAnimationActive={false}
                onClick={(entry) => {
                  const payload = entry?.payload as PerpBarDatum | undefined;
                  if (payload?.coin) onSelectPerpCoin(payload.coin);
                }}
                className="cursor-pointer"
              >
                {perpData.map((entry, idx) => (
                  <Cell
                    key={`long-${entry.coin}`}
                    fill={idx === 0 ? '#E8633A' : '#2EB872'}
                  />
                ))}
              </Bar>
              <Bar
                dataKey="shortUsd"
                name="Perp Short"
                fill="#E55353"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
                isAnimationActive={false}
                onClick={(entry) => {
                  const payload = entry?.payload as PerpBarDatum | undefined;
                  if (payload?.coin) onSelectPerpCoin(payload.coin);
                }}
                className="cursor-pointer"
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Bottom Proportional Comparison Strip (Perp Long vs Short + Spot Flow Today) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
        {/* Perp Long vs Short Meter */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center justify-between text-[11px] num-mono">
            <span className="text-perp-long font-semibold">
              Long {kpis.longPct.toFixed(0)}%
            </span>
            <span className="text-text-muted font-sans text-[10.5px]">Rasio Perp</span>
            <span className="text-perp-short font-semibold">
              Short {kpis.shortPct.toFixed(0)}%
            </span>
          </div>
          <div className="h-[7px] rounded-full bg-surface-elevated overflow-hidden flex gap-[2px]">
            {hasPerp ? (
              <>
                <div
                  className="h-full bg-perp-long rounded-l-full transition-all duration-300"
                  style={{ width: `${longWidth}%` }}
                />
                <div
                  className="h-full bg-perp-short rounded-r-full transition-all duration-300"
                  style={{ width: `${shortWidth}%` }}
                />
              </>
            ) : (
              <div className="h-full w-full bg-white/[0.05]" />
            )}
          </div>
        </div>

        {/* Spot Akumulasi vs Distribusi Meter */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center justify-between text-[11px] num-mono">
            <span className="text-spot-buy font-semibold">
              +Beli {formatCompactUsd(kpis.spotBuyTodayUsd, { hideBalances })}
            </span>
            <span className="text-text-muted font-sans text-[10.5px]">Arus Spot WIB</span>
            <span className="text-spot-sell font-semibold">
              -Jual {formatCompactUsd(kpis.spotSellTodayUsd, { hideBalances })}
            </span>
          </div>
          <div className="h-[7px] rounded-full bg-surface-elevated overflow-hidden flex gap-[2px]">
            {spotFlowTotal > 0 ? (
              <>
                <div
                  className="h-full bg-spot-buy rounded-l-full transition-all duration-300"
                  style={{ width: `${Math.max(3, Math.min(97, buyPct))}%` }}
                />
                <div
                  className="h-full bg-spot-sell rounded-r-full transition-all duration-300"
                  style={{ width: `${Math.max(3, Math.min(97, sellPct))}%` }}
                />
              </>
            ) : (
              <div className="h-full w-full bg-white/[0.05]" />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
