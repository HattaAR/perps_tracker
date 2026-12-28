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
import { SegmentedControl, StatusBadge, type SegmentedOption } from '../ui/Primitives';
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

const REALIZED_SCOPE_OPTIONS: readonly SegmentedOption<RealizedPnlScope>[] = [
  { value: 'ALL', label: 'All' },
  { value: 'PERP_ONLY', label: 'Perp' },
];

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
  if (value === null || Math.abs(value) < 1e-9) return 'text-text-primary';
  return value > 0 ? 'text-perp-long' : 'text-perp-short';
}

/**
 * Isolated leaf cell subscribing selectively to `useLiveMidsForCoins` so live `allMids`
 * ticks update Unrealized PnL (Estimasi) without re-rendering sibling cells or `PnlChart`.
 */
function LiveUnrealizedPnlCell({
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

  const isPos = totalUPnl > 1e-9;
  const isNeg = totalUPnl < -1e-9;

  return (
    <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0 sm:border-b xl:border-r xl:border-b-0 border-white/[0.08]">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13.5px] font-semibold text-text-primary truncate">
            Unrealized PnL
          </span>
          <span className="text-[10.5px] text-text-muted shrink-0">Estimasi</span>
        </div>
        <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
          PERP · LIVE MIDS
        </div>
      </div>

      <div className={`text-[22px] sm:text-[23px] leading-[28px] font-semibold truncate ${signedColor(totalUPnl)}`}>
        <HeroNumber value={totalUPnl} signed hideBalances={hideBalances} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] num-mono">
        <span className="text-text-muted truncate">
          Main {formatCompactUsd(mainUPnl, { signed: true, hideBalances })} · HIP-3{' '}
          {formatCompactUsd(hip3UPnl, { signed: true, hideBalances })}
        </span>
        <span
          className={`font-semibold shrink-0 ${
            isPos ? 'text-perp-long' : isNeg ? 'text-perp-short' : 'text-text-muted'
          }`}
        >
          {isPos ? '▲' : isNeg ? '▼' : '•'}
        </span>
      </div>
    </div>
  );
}

/**
 * Row 1 of Detail Wallet Left Column — 4-Column Welded Ticker Strip:
 * `Total Ekuitas` | `Unrealized PnL (Est.)` | `Realized PnL (WIB)` | `Spot Holdings`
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
  portfolioPeriod,
  portfolioSummary,
  isBorrowLendLoading,
  hideBalances,
}: KpiStripProps) {
  const activeRealized =
    realizedScope === 'PERP_ONLY' ? realizedPnlPerp : realizedPnlAll;
  const realizedVal = activeRealized?.selectedRealizedPnlUsd ?? 0;

  const isIncomplete = equity.balanceStatus === 'belum lengkap';
  const totalPerpEquity = equity.mainPerpAccountValueUsd + equity.hip3PerpAccountValueUsd;
  const periodPnl = portfolioSummary[portfolioPeriod];
  const nonStablePct =
    equity.spotTotalUsd > 1e-6
      ? (equity.spotNonStableUsd / equity.spotTotalUsd) * 100
      : 0;

  return (
    <section
      aria-label="Ringkasan KPI Akun"
      className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 divide-white/[0.08]"
    >
      {/* Cell 1: Total Ekuitas */}
      <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0 sm:border-r sm:border-b xl:border-b-0 border-white/[0.08]">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-semibold text-text-primary truncate">
              Total Ekuitas
            </span>
            {isIncomplete ? (
              <StatusBadge
                tone="provisional"
                className="text-[9.5px] px-1.5 py-0"
                title="Ekuitas borrowLendUserState sedang ditarik atau belum tersedia (TTL 1 jam)"
              >
                {isBorrowLendLoading ? 'memuat B/L' : 'belum lengkap'}
              </StatusBadge>
            ) : null}
          </div>
          <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
            {getModeDescriptor(equity.mode)}
          </div>
        </div>

        <div className="text-[22px] sm:text-[23px] leading-[28px] font-semibold text-text-primary truncate">
          <HeroNumber value={equity.accountValueUsd} hideBalances={hideBalances} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] num-mono">
          <span className="text-text-muted truncate">
            {equity.requiresBorrowLend
              ? `Spot ${formatCompactUsd(equity.spotTotalUsd, { hideBalances })} · B/L ${formatCompactUsd(equity.netBorrowLendUsd, { signed: true, hideBalances })}`
              : `Perp ${formatCompactUsd(totalPerpEquity, { hideBalances })} · Spot ${formatCompactUsd(equity.spotTotalUsd, { hideBalances })}`}
          </span>
          {periodPnl !== null ? (
            <span
              className={`font-semibold shrink-0 ${
                periodPnl >= 0 ? 'text-perp-long' : 'text-perp-short'
              }`}
            >
              {periodPnl >= 0 ? '▲' : '▼'}
            </span>
          ) : null}
        </div>
      </div>

      {/* Cell 2: Unrealized PnL (Est.) */}
      <LiveUnrealizedPnlCell
        positions={positions}
        fallbackMainUPnl={mainPerpUPnlUsd}
        fallbackHip3UPnl={hip3PerpUPnlUsd}
        fallbackTotalUPnl={totalPerpUPnlUsd}
        hideBalances={hideBalances}
      />

      {/* Cell 3: Realized PnL (WIB) */}
      <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0 sm:border-r border-white/[0.08]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-text-primary truncate">
              Realized PnL
            </div>
            <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
              HARI INI (WIB)
            </div>
          </div>
          <SegmentedControl
            options={REALIZED_SCOPE_OPTIONS}
            value={realizedScope}
            onChange={onChangeRealizedScope}
            ariaLabel="Cakupan Realized PnL"
            size="xs"
          />
        </div>

        <div className={`text-[22px] sm:text-[23px] leading-[28px] font-semibold truncate ${signedColor(realizedVal)}`}>
          <HeroNumber value={realizedVal} signed hideBalances={hideBalances} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
          <span className="inline-flex items-center gap-1 text-text-muted truncate">
            <Info className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{FUNDING_EXCLUDED_DISCLOSURE}</span>
          </span>
          <span
            className={`num-mono font-semibold shrink-0 ${
              realizedVal > 1e-9
                ? 'text-perp-long'
                : realizedVal < -1e-9
                  ? 'text-perp-short'
                  : 'text-text-muted'
            }`}
          >
            {realizedVal > 1e-9 ? '▲' : realizedVal < -1e-9 ? '▼' : '•'}
          </span>
        </div>
      </div>

      {/* Cell 4: Spot Holdings */}
      <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-semibold text-text-primary truncate">
              Spot Holdings
            </span>
            <span className="text-[10.5px] text-spot-buy num-mono font-semibold shrink-0">
              {nonStablePct.toFixed(0)}% Aset
            </span>
          </div>
          <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
            NON-STABLE + KAS
          </div>
        </div>

        <div className="text-[22px] sm:text-[23px] leading-[28px] font-semibold text-text-primary truncate">
          <HeroNumber value={equity.spotTotalUsd} hideBalances={hideBalances} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] num-mono">
          <span className="text-text-muted truncate">
            Non-Stable {formatCompactUsd(equity.spotNonStableUsd, { hideBalances })}
          </span>
          <span className="text-text-secondary shrink-0">
            Kas {formatCompactUsd(equity.spotStableUsd, { hideBalances })}
          </span>
        </div>
      </div>
    </section>
  );
}
