import { useState } from 'react';
import { Info } from 'lucide-react';
import type { OverviewKpis, RealizedPnlScope } from '../../domain';
import { formatCompactUsd } from '../../utils/format';
import { SegmentedControl, StatusBadge, type SegmentedOption } from '../ui/Primitives';
import { HeroNumber } from '../wallet/HeroNumber';

interface OverviewTickerStripProps {
  kpis: OverviewKpis;
  isPositionsProvisional: boolean;
  isFillsProvisional: boolean;
  hideBalances: boolean;
}

const REALIZED_SCOPE_OPTIONS: readonly SegmentedOption<RealizedPnlScope>[] = [
  { value: 'ALL', label: 'All' },
  { value: 'PERP_ONLY', label: 'Perp' },
];

function ProvisionalPill() {
  return (
    <StatusBadge
      tone="provisional"
      title="Sapuan latar belakang masih berjalan atau belum mencakup seluruh watchlist; angka ini bersifat sementara."
      className="text-[9.5px] px-1.5 py-0 font-medium"
    >
      Sementara
    </StatusBadge>
  );
}

/**
 * Row 1 of Overview Left Column — 4-Column Welded Ticker Strip in ONE single bento row.
 * Cells: `Perp Long` | `Perp Short` | `Net Spot Flow (WIB)` | `Realized PnL (WIB)`
 */
export function OverviewTickerStrip({
  kpis,
  isPositionsProvisional,
  isFillsProvisional,
  hideBalances,
}: OverviewTickerStripProps) {
  const [realizedScope, setRealizedScope] = useState<RealizedPnlScope>('ALL');

  const realizedVal =
    realizedScope === 'PERP_ONLY'
      ? kpis.realizedPnlTodayPerpUsd
      : kpis.realizedPnlTodayAllUsd;

  const spotNetPos = kpis.netSpotFlowTodayUsd > 1e-9;
  const spotNetNeg = kpis.netSpotFlowTodayUsd < -1e-9;
  const realizedPos = realizedVal > 1e-9;
  const realizedNeg = realizedVal < -1e-9;

  return (
    <section
      aria-label="Ticker Ringkasan Overview"
      className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 divide-white/[0.08]"
    >
      {/* Cell 1: Perp Long */}
      <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0 sm:border-r sm:border-b xl:border-b-0 border-white/[0.08]">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-semibold text-text-primary truncate">
              Perp Long
            </span>
            {isPositionsProvisional ? <ProvisionalPill /> : null}
          </div>
          <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
            PERP · ESTIMASI
          </div>
        </div>

        <div className="text-[22px] sm:text-[23px] leading-[28px] font-semibold text-text-primary truncate">
          <HeroNumber value={kpis.perpLongUsd} hideBalances={hideBalances} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
          <span className="text-text-muted truncate">Porsi Eksposur</span>
          <span className="num-mono font-semibold text-perp-long shrink-0">
            ▲ {kpis.longPct.toFixed(1)}%
          </span>
        </div>
      </div>

      {/* Cell 2: Perp Short */}
      <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0 sm:border-b xl:border-r xl:border-b-0 border-white/[0.08]">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-semibold text-text-primary truncate">
              Perp Short
            </span>
            <span className="text-[10px] text-text-muted num-mono">
              {kpis.excludedMmCount > 0 ? `-${kpis.excludedMmCount} MM` : 'Penuh'}
            </span>
          </div>
          <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
            PERP · ESTIMASI
          </div>
        </div>

        <div className="text-[22px] sm:text-[23px] leading-[28px] font-semibold text-text-primary truncate">
          <HeroNumber value={kpis.perpShortUsd} hideBalances={hideBalances} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
          <span className="text-text-muted num-mono truncate">
            uPnL{' '}
            <span
              className={
                kpis.totalPerpUPnlUsd >= 0 ? 'text-perp-long' : 'text-perp-short'
              }
            >
              {formatCompactUsd(kpis.totalPerpUPnlUsd, { signed: true, hideBalances })}
            </span>
          </span>
          <span className="num-mono font-semibold text-perp-short shrink-0">
            ▼ {kpis.shortPct.toFixed(1)}%
          </span>
        </div>
      </div>

      {/* Cell 3: Net Spot Flow (WIB) */}
      <div className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0 sm:border-r border-white/[0.08]">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-semibold text-text-primary truncate">
              Net Spot Flow
            </span>
            {isPositionsProvisional || isFillsProvisional ? <ProvisionalPill /> : null}
          </div>
          <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
            WIB · NON-STABLECOIN
          </div>
        </div>

        <div
          data-testid="overview-net-spot-flow"
          className={`text-[22px] sm:text-[23px] leading-[28px] font-semibold truncate ${
            spotNetPos
              ? 'text-spot-buy'
              : spotNetNeg
                ? 'text-spot-sell'
                : 'text-text-primary'
          }`}
        >
          <HeroNumber value={kpis.netSpotFlowTodayUsd} signed hideBalances={hideBalances} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
          <span className="text-text-muted num-mono truncate">
            Spot{' '}
            <span
              data-testid="overview-spot-nonstable-value"
              className="text-text-body font-medium"
            >
              {formatCompactUsd(kpis.totalSpotNonStableUsd, { hideBalances })}
            </span>
          </span>
          <span
            className={`num-mono font-semibold shrink-0 ${
              spotNetPos
                ? 'text-spot-buy'
                : spotNetNeg
                  ? 'text-spot-sell'
                  : 'text-text-muted'
            }`}
          >
            {spotNetPos ? '▲ Akumulasi' : spotNetNeg ? '▼ Distribusi' : '• Netral'}
          </span>
        </div>
      </div>

      {/* Cell 4: Realized PnL (WIB) */}
      <div
        data-testid="overview-kpi-realized"
        className="p-4 sm:p-5 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13.5px] font-semibold text-text-primary truncate">
                Realized PnL
              </span>
              {isFillsProvisional ? <ProvisionalPill /> : null}
            </div>
            <div className="text-[10.5px] text-text-muted uppercase tracking-[0.04em] num-mono">
              HARI INI (WIB)
            </div>
          </div>
          <SegmentedControl
            options={REALIZED_SCOPE_OPTIONS}
            value={realizedScope}
            onChange={setRealizedScope}
            ariaLabel="Cakupan Realized PnL"
            size="xs"
          />
        </div>

        <div
          className={`text-[22px] sm:text-[23px] leading-[28px] font-semibold truncate ${
            realizedPos
              ? 'text-perp-long'
              : realizedNeg
                ? 'text-perp-short'
                : 'text-text-primary'
          }`}
        >
          <HeroNumber value={realizedVal} signed hideBalances={hideBalances} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
          <span className="inline-flex items-center gap-1 text-text-muted truncate">
            <Info className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{kpis.fundingExcludedDisclosure}</span>
          </span>
          <span
            className={`num-mono font-semibold shrink-0 ${
              realizedPos
                ? 'text-perp-long'
                : realizedNeg
                  ? 'text-perp-short'
                  : 'text-text-muted'
            }`}
          >
            {realizedPos ? '▲ Profit' : realizedNeg ? '▼ Rugi' : '• Impas'}
          </span>
        </div>
      </div>
    </section>
  );
}
