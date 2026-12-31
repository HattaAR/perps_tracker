import { memo } from 'react';
import { PieChart } from 'lucide-react';
import type { AccountEquityResult } from '../../domain';
import { formatCompactUsd } from '../../utils/format';
import { InfoTooltip, NestedCard } from '../ui/Primitives';

export interface WalletAllocationPanelProps {
  equity: AccountEquityResult;
  positionCount: number;
  subAccountCount: number | null;
  hideBalances: boolean;
}

/**
 * Asset Allocation & Dry Powder ("Sisa Peluru") Nested Card paired alongside `PnlChart`.
 */
export const WalletAllocationPanel = memo(function WalletAllocationPanel({
  equity,
  positionCount,
  subAccountCount,
  hideBalances,
}: WalletAllocationPanelProps) {
  const perpEquityUsd = equity.requiresBorrowLend
    ? Math.max(0, equity.accountValueUsd - equity.spotTotalUsd)
    : Math.max(0, equity.mainPerpAccountValueUsd + equity.hip3PerpAccountValueUsd);
  const spotNonStableUsd = Math.max(0, equity.spotNonStableUsd);
  const spotStableUsd = Math.max(0, equity.spotStableUsd);
  const allocSum = perpEquityUsd + spotNonStableUsd + spotStableUsd;

  const perpPct = allocSum > 1e-6 ? (perpEquityUsd / allocSum) * 100 : 0;
  const spotNonStablePct = allocSum > 1e-6 ? (spotNonStableUsd / allocSum) * 100 : 0;
  const spotStablePct = allocSum > 1e-6 ? (spotStableUsd / allocSum) * 100 : 0;

  const hasWithdrawable =
    equity.withdrawableUsd !== null && equity.withdrawableUsd !== undefined;
  const withdrawableUsd = hasWithdrawable ? Math.max(0, equity.withdrawableUsd!) : null;
  // Avoid double-counting for unified/portfolioMargin where spot stablecoin backs perp margin
  const dryPowderUsd =
    withdrawableUsd !== null
      ? equity.requiresBorrowLend
        ? Math.max(withdrawableUsd, spotStableUsd)
        : withdrawableUsd + spotStableUsd
      : spotStableUsd;
  const dryPowderPct =
    equity.accountValueUsd > 1e-6
      ? Math.min(100, (dryPowderUsd / equity.accountValueUsd) * 100)
      : 0;

  const segments = [
    {
      id: 'perp',
      label: equity.requiresBorrowLend ? 'Borrow / Lend & Perp' : 'Perp Margin',
      usd: perpEquityUsd,
      pct: perpPct,
      barClass: 'bg-accent-blue',
      dotClass: 'bg-accent-blue',
      pctClass: 'text-accent-blue',
    },
    {
      id: 'spot-nonstable',
      label: 'Spot Non-Stablecoin',
      usd: spotNonStableUsd,
      pct: spotNonStablePct,
      barClass: 'bg-accent-purple',
      dotClass: 'bg-accent-purple',
      pctClass: 'text-accent-purple',
    },
    {
      id: 'spot-stable',
      label: 'Kas Stablecoin',
      usd: spotStableUsd,
      pct: spotStablePct,
      barClass: 'bg-[#D4D4D8]',
      dotClass: 'bg-[#D4D4D8]',
      pctClass: 'text-text-body',
    },
  ];

  const activeSegments = segments.filter((s) => s.pct > 0.5);

  return (
    <NestedCard
      microHeader="ALOKASI ASET & SISA PELURU"
      icon={<PieChart className="w-3.5 h-3.5" aria-hidden="true" />}
      ariaLabel="Alokasi Aset dan Sisa Dana Bebas Wallet"
      headerRight={
        <span className="text-[10.5px] text-text-muted num-mono">
          {positionCount} pos{subAccountCount !== null ? ` · ${subAccountCount} sub` : ''}
        </span>
      }
      innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          {allocSum > 1e-6 && activeSegments.length > 0 ? (
            <div className="flex items-end gap-1.5">
              {activeSegments.map((seg) => (
                <div
                  key={seg.id}
                  style={{ flexBasis: `${Math.max(16, seg.pct)}%` }}
                  className="min-w-0 space-y-1"
                >
                  <div className={`text-[10.5px] font-semibold num-mono truncate ${seg.pctClass}`}>
                    {seg.pct.toFixed(0)}%
                  </div>
                  <div className={`h-[10px] w-full rounded-full ${seg.barClass}`} />
                </div>
              ))}
            </div>
          ) : (
            <div className="h-[10px] w-full rounded-full matte-hatched-track" />
          )}
        </div>

        <div className="divide-y divide-white/[0.06]">
          {segments.map((seg) => (
            <div
              key={seg.id}
              className="py-2.5 flex items-center justify-between gap-2 text-[12px]"
            >
              <span className="inline-flex items-center gap-2 text-text-secondary min-w-0">
                <span className={`w-2 h-2 rounded-full shrink-0 ${seg.dotClass}`} />
                <span className="truncate">{seg.label}</span>
              </span>
              <div className="text-right num-mono shrink-0 flex items-baseline gap-2">
                <span className="font-semibold text-text-primary">
                  {formatCompactUsd(seg.usd, { hideBalances })}
                </span>
                <span className="text-[10.5px] text-text-muted w-[34px] text-right">
                  {seg.pct.toFixed(0)}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Dry Powder / Free Withdrawable Margin Indicator (`B2`) */}
      <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-medium text-text-secondary">
            <span>Sisa Peluru (Dana Bebas)</span>
            <InfoTooltip
              label="Penjelasan Sisa Peluru / Dana Bebas"
              align="left"
              content="Estimasi margin Perp bebas (Withdrawable) dan kas Stablecoin yang belum terkunci margin — menunjukkan cadangan dana whale untuk tambah posisi atau average down."
            />
          </span>
          <span className="num-mono font-semibold text-perp-long">
            {formatCompactUsd(dryPowderUsd, { hideBalances })}
            <span className="text-text-muted font-normal ml-1">({dryPowderPct.toFixed(0)}%)</span>
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 text-[10.5px] text-text-muted num-mono">
          <span>
            Withdrawable:{' '}
            <strong className="text-text-body font-medium">
              {withdrawableUsd !== null
                ? formatCompactUsd(withdrawableUsd, { hideBalances })
                : '—'}
            </strong>
          </span>
          <span>
            Stablecoin:{' '}
            <strong className="text-text-body font-medium">
              {formatCompactUsd(spotStableUsd, { hideBalances })}
            </strong>
          </span>
        </div>
      </div>
    </NestedCard>
  );
});
