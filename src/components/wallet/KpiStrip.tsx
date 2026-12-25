import { useMemo } from 'react';
import { Info } from 'lucide-react';
import {
  FUNDING_EXCLUDED_DISCLOSURE,
  type AccountEquityResult,
  type ParsedPerpPosition,
  type RealizedPnlScope,
  type RealizedPnlTodayResult,
} from '../../domain';
import type {
  PortfolioPeriodKey,
  PortfolioPeriodSummary,
} from '../../hooks/useSingleWalletData';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { formatCompactUsd } from '../../utils/format';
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
}

const PERIOD_LABELS: Record<PortfolioPeriodKey, { title: string; short: string }> = {
  day: { title: '24H PORTFOLIO PNL', short: '1D' },
  week: { title: '7D PORTFOLIO PNL', short: '1W' },
  month: { title: '30D PORTFOLIO PNL', short: '1M' },
  allTime: { title: 'ALL-TIME PORTFOLIO PNL', short: 'ALL' },
};

function getModeDescriptor(mode: AccountEquityResult['mode']): string {
  switch (mode) {
    case 'default':
    case 'disabled':
      return 'Main+HIP3+Spot';
    case 'unifiedAccount':
      return 'Unified';
    case 'portfolioMargin':
      return 'Portfolio Margin';
    case 'dexAbstraction':
      return 'Dex Abstraction';
  }
}

function signedColor(value: number | null): string {
  if (value === null || Math.abs(value) < 1e-9) return 'text-[#F5F7FA]';
  return value > 0 ? 'text-[#22C55E]' : 'text-[#EF4444]';
}

/**
 * Isolated leaf card subscribing selectively to `liveMidsStore` so live `allMids` ticks
 * update Unrealized PnL (Estimasi) smoothly without re-rendering sibling KPI cards or `PnlChart`.
 */
function LiveUnrealizedPnlCard({
  positions,
  fallbackMainUPnl,
  fallbackHip3UPnl,
  fallbackTotalUPnl,
  hideBalances,
}: {
  positions: readonly ParsedPerpPosition[];
  fallbackMainUPnl: number;
  fallbackHip3UPnl: number;
  fallbackTotalUPnl: number;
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

  return (
    <div className="min-h-[126px] rounded-[16px] bg-[#0E1116] border border-white/[0.07] p-[18px] flex flex-col justify-between">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3]">
          UNREALIZED PNL
        </span>
        <span className="text-[11px] text-[#6E7785]">· Estimasi</span>
      </div>

      <div className={`text-[26px] leading-[32px] font-semibold truncate ${signedColor(totalUPnl)}`}>
        <HeroNumber value={totalUPnl} signed hideBalances={hideBalances} />
      </div>

      <div className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
        Main {formatCompactUsd(mainUPnl, { signed: true, hideBalances })} · HIP-3{' '}
        {formatCompactUsd(hip3UPnl, { signed: true, hideBalances })}
      </div>
    </div>
  );
}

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
  portfolioPeriod,
  onChangePortfolioPeriod,
  portfolioSummary,
  isBorrowLendLoading,
  hideBalances,
}: KpiStripProps) {
  const activeRealized =
    realizedScope === 'PERP_ONLY' ? realizedPnlPerp : realizedPnlAll;
  const realizedVal = activeRealized?.selectedRealizedPnlUsd ?? 0;

  const activePortfolioPnl = portfolioSummary[portfolioPeriod] ?? 0;
  const otherPeriods = (['day', 'week', 'month', 'allTime'] as const).filter(
    (p) => p !== portfolioPeriod,
  );

  const isIncomplete = equity.balanceStatus === 'belum lengkap';
  const totalPerpEquity = equity.mainPerpAccountValueUsd + equity.hip3PerpAccountValueUsd;

  return (
    <section
      aria-label="Ringkasan KPI Akun"
      className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4"
    >
      {/* KPI 1: Account Value (Hero with soft ambient glow) */}
      <div className="min-h-[126px] rounded-[16px] bg-[#0E1116] ambient-glow-kpi border border-white/[0.08] p-[18px] flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3]">
              ACCOUNT VALUE
            </span>
            {isIncomplete ? (
              <span
                title="Ekuitas borrowLendUserState sedang ditarik atau belum tersedia (TTL 1 jam)"
                className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(251,191,36,0.13)] text-[#FBBF24] text-[9.5px] font-semibold"
              >
                {isBorrowLendLoading ? 'memuat B/L...' : 'belum lengkap'}
              </span>
            ) : null}
          </div>
          <span className="text-[11px] text-[#5A6372]">
            {getModeDescriptor(equity.mode)}
          </span>
        </div>

        <div className="text-[26px] leading-[32px] font-semibold text-[#F5F7FA] truncate">
          <HeroNumber value={equity.accountValueUsd} hideBalances={hideBalances} />
        </div>

        <div className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
          {equity.requiresBorrowLend ? (
            <>
              Spot {formatCompactUsd(equity.spotTotalUsd, { hideBalances })} · B/L{' '}
              {formatCompactUsd(equity.netBorrowLendUsd, { signed: true, hideBalances })}
            </>
          ) : (
            <>
              Perp {formatCompactUsd(totalPerpEquity, { hideBalances })} · Spot{' '}
              {formatCompactUsd(equity.spotTotalUsd, { hideBalances })}
            </>
          )}
        </div>
      </div>

      {/* KPI 2: Live Unrealized PnL (Estimasi, isolated liveMids subscription) */}
      <LiveUnrealizedPnlCard
        positions={positions}
        fallbackMainUPnl={mainPerpUPnlUsd}
        fallbackHip3UPnl={hip3PerpUPnlUsd}
        fallbackTotalUPnl={totalPerpUPnlUsd}
        hideBalances={hideBalances}
      />

      {/* KPI 3: Realized PnL Hari Ini (WIB) */}
      <div className="min-h-[126px] rounded-[16px] bg-[#0E1116] border border-white/[0.07] p-[18px] flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3]">
            REALIZED (WIB)
          </span>
          <div className="flex items-center gap-1 text-[10.5px]">
            <button
              type="button"
              onClick={() => onChangeRealizedScope('ALL')}
              className={`px-1.5 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                realizedScope === 'ALL'
                  ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                  : 'text-[#6E7785] hover:text-[#E5E7EB]'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => onChangeRealizedScope('PERP_ONLY')}
              className={`px-1.5 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                realizedScope === 'PERP_ONLY'
                  ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                  : 'text-[#6E7785] hover:text-[#E5E7EB]'
              }`}
            >
              Perp Only
            </button>
          </div>
        </div>

        <div className={`text-[26px] leading-[32px] font-semibold truncate ${signedColor(realizedVal)}`}>
          <HeroNumber value={realizedVal} signed hideBalances={hideBalances} />
        </div>

        <div className="space-y-0.5">
          <div className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
            Perp{' '}
            {formatCompactUsd(realizedPnlAll?.perpRealizedPnlUsd ?? 0, {
              signed: true,
              hideBalances,
            })}{' '}
            · Spot{' '}
            {formatCompactUsd(realizedPnlAll?.spotRealizedPnlUsd ?? 0, {
              signed: true,
              hideBalances,
            })}
          </div>
          <div className="flex items-center gap-1 text-[10.5px] text-[#5A6372]">
            <Info className="w-3 h-3 shrink-0" />
            <span>{FUNDING_EXCLUDED_DISCLOSURE}</span>
          </div>
        </div>
      </div>

      {/* KPI 4: Portfolio PnL Multi-Periode */}
      <div className="min-h-[126px] rounded-[16px] bg-[#0E1116] border border-white/[0.07] p-[18px] flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3]">
            {PERIOD_LABELS[portfolioPeriod].title}
          </span>
          <span className="text-[11px] text-[#5A6372] font-medium">
            {PERIOD_LABELS[portfolioPeriod].short}
          </span>
        </div>

        <div className={`text-[26px] leading-[32px] font-semibold truncate ${signedColor(activePortfolioPnl)}`}>
          <HeroNumber value={activePortfolioPnl} signed hideBalances={hideBalances} />
        </div>

        <div className="flex items-center gap-2 text-[11px] tabular-nums-strict overflow-x-auto">
          {otherPeriods.map((period) => {
            const val = portfolioSummary[period];
            return (
              <button
                key={period}
                type="button"
                onClick={() => onChangePortfolioPeriod(period)}
                className="inline-flex items-center gap-1 hover:opacity-100 opacity-85 transition-opacity cursor-pointer shrink-0"
              >
                <span className="text-[#5A6372]">{PERIOD_LABELS[period].short}</span>
                <span className={signedColor(val)}>
                  {val === null ? '—' : formatCompactUsd(val, { signed: true, hideBalances })}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
