import { useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ChevronDown, ChevronRight, ShieldCheck } from 'lucide-react';
import {
  selectLiquidationRiskPositions,
  type LiquidationRiskSortMode,
} from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { formatCompactUsd, formatPrice, shortenAddress } from '../../utils/format';
import { SearchInput, StatusBadge } from '../ui/Primitives';

interface OverviewLiqRiskTableProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  sortBy?: LiquidationRiskSortMode;
  onChangeSortBy?: (sort: LiquidationRiskSortMode) => void;
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  includeMediumRisk?: boolean;
  onChangeIncludeMediumRisk?: (next: boolean) => void;
  onSelectWalletPerp: (address: string) => void;
}

const MIN_SIZE_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'Semua Size' },
  { value: 100_000, label: '≥ $100K' },
  { value: 500_000, label: '≥ $500K' },
  { value: 1_000_000, label: '≥ $1M' },
];

/**
 * Liquidation Risk Radar Table (`T10`, `F12`, `B1`):
 * - Controlled/uncontrolled `includeMediumRisk` so clicking Med card activates Med view immediately
 * - Coin/Wallet search + Minimum Position Size USD filter (`≥ $100K / $500K / $1M`)
 * - Displays live **Total At-Risk USD** right in the header strip
 */
export function OverviewLiqRiskTable({
  wallets,
  snapshots,
  sortBy: controlledSortBy,
  onChangeSortBy,
  excludeMarketMakers,
  hideBalances,
  includeMediumRisk: controlledIncludeMed,
  onChangeIncludeMediumRisk,
  onSelectWalletPerp,
}: OverviewLiqRiskTableProps) {
  const [internalIncludeMed, setInternalIncludeMed] = useState(false);
  const [internalSortBy, setInternalSortBy] = useState<LiquidationRiskSortMode>('closestLiq');
  const [searchQuery, setSearchQuery] = useState('');
  const [minPositionUsd, setMinPositionUsd] = useState<number>(0);

  const sortBy = controlledSortBy ?? internalSortBy;
  const handleChangeSortBy = (next: LiquidationRiskSortMode) => {
    if (onChangeSortBy) onChangeSortBy(next);
    else setInternalSortBy(next);
  };

  const includeMediumRisk = controlledIncludeMed ?? internalIncludeMed;
  const toggleIncludeMed = () => {
    const next = !includeMediumRisk;
    if (onChangeIncludeMediumRisk) {
      onChangeIncludeMediumRisk(next);
    } else {
      setInternalIncludeMed(next);
    }
  };

  const watchedPerpCoins = useMemo(() => {
    const coins = new Set<string>();
    for (const snap of snapshots) {
      for (const pos of snap.positions) {
        if (pos.coin) coins.add(pos.coin);
      }
    }
    return Array.from(coins);
  }, [snapshots]);

  const liveMids = useLiveMidsForCoins(watchedPerpCoins, 1_000);

  const baseRiskyPositions = useMemo(
    () =>
      selectLiquidationRiskPositions({
        wallets,
        snapshots,
        includeMediumRisk,
        excludeMarketMakers,
        liveMids,
      }),
    [wallets, snapshots, includeMediumRisk, excludeMarketMakers, liveMids],
  );

  const riskyPositions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = baseRiskyPositions.filter((pos) => {
      if (minPositionUsd > 0 && pos.positionValueUsd < minPositionUsd) return false;
      if (q) {
        return (
          pos.ticker.toLowerCase().includes(q) ||
          pos.coin.toLowerCase().includes(q) ||
          pos.walletLabel.toLowerCase().includes(q) ||
          pos.walletAddress.toLowerCase().includes(q) ||
          (pos.hip3Badge?.toLowerCase().includes(q) ?? false)
        );
      }
      return true;
    });

    if (sortBy === 'largestSize') {
      return [...filtered].sort((a, b) => {
        if (b.positionValueUsd !== a.positionValueUsd) {
          return b.positionValueUsd - a.positionValueUsd;
        }
        return a.distancePct - b.distancePct;
      });
    }

    return filtered;
  }, [baseRiskyPositions, minPositionUsd, searchQuery, sortBy]);

  const totalAtRiskUsd = useMemo(
    () => riskyPositions.reduce((sum, p) => sum + p.positionValueUsd, 0),
    [riskyPositions],
  );

  return (
    <div id="overview-liq-risk" aria-label="Daftar Posisi Berisiko Likuidasi">
      {/* Inline Filter & Total At-Risk Summary Toolbar (`F12`, `B1`) */}
      <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] num-mono">
            <span className="text-text-muted">
              {includeMediumRisk ? 'High (<5%) & Med (5%–10%)' : 'High (<5%)'} ·{' '}
              <strong className="text-text-primary">{riskyPositions.length}</strong> posisi
            </span>
            {totalAtRiskUsd > 0 ? (
              <>
                <span className="text-text-dim" aria-hidden="true">
                  ·
                </span>
                <span className="text-perp-short font-semibold">
                  Total Terancam: {formatCompactUsd(totalAtRiskUsd, { hideBalances })}
                </span>
              </>
            ) : null}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={includeMediumRisk}
            onClick={toggleIncludeMed}
            className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
              includeMediumRisk
                ? 'bg-[#221A0E] border-[#E5A93B]/40 text-[#FDE68A]'
                : 'bg-surface-input hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary'
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full ${
                includeMediumRisk ? 'bg-risk-med' : 'bg-text-dim'
              }`}
            />
            <span>Tampilkan Med (5%–10%)</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
            <SearchInput
              value={searchQuery}
              onValueChange={setSearchQuery}
              placeholder="Cari koin atau wallet…"
              aria-label="Filter posisi berisiko likuidasi"
              size="sm"
              containerClassName="flex-1 min-w-0 sm:w-[210px] sm:flex-initial"
            />

            <div className="relative inline-flex items-center shrink-0">
              <ArrowDownWideNarrow
                className="w-3.5 h-3.5 text-text-muted absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <select
                value={sortBy}
                onChange={(e) => handleChangeSortBy(e.target.value as LiquidationRiskSortMode)}
                aria-label="Urutkan Radar Likuidasi"
                className="appearance-none h-[38px] sm:h-[34px] pl-8 pr-8 rounded-full bg-surface-input hover:bg-surface-elevated border border-border-default text-[16px] sm:text-[12px] font-medium text-text-body cursor-pointer max-w-[178px] sm:max-w-none truncate"
              >
                <option value="closestLiq" className="bg-surface-panel text-text-primary">
                  Urut: Jarak Likuidasi Terdekat
                </option>
                <option value="largestSize" className="bg-surface-panel text-text-primary">
                  Urut: Ukuran Posisi Terbesar
                </option>
              </select>
              <ChevronDown
                className="w-3.5 h-3.5 text-text-muted absolute right-2.5 pointer-events-none"
                aria-hidden="true"
              />
            </div>
          </div>

          <div
            role="group"
            aria-label="Filter ukuran posisi minimum"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:ml-auto pb-0.5"
          >
            {MIN_SIZE_PRESETS.map((preset) => {
              const active = minPositionUsd === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMinPositionUsd(preset.value)}
                  className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] num-mono transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                      : 'bg-surface-input hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {riskyPositions.length === 0 ? (
        <div className="px-5 py-12 text-center space-y-2">
          <div className="w-9 h-9 rounded-[8px] bg-[rgba(46,184,114,0.10)] border border-perp-long/25 mx-auto flex items-center justify-center text-perp-long">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-[13px] font-medium text-text-body">
            {searchQuery.trim() || minPositionUsd > 0
              ? 'Tidak ada posisi berisiko cocok dengan filter saat ini'
              : 'Tidak ada posisi berisiko likuidasi saat ini'}
          </p>
          <p className="text-[11.5px] text-text-muted max-w-[420px] mx-auto">
            {searchQuery.trim() || minPositionUsd > 0
              ? 'Hapus pencarian atau pilih "Semua Size" untuk melihat seluruh posisi berisiko.'
              : includeMediumRisk
                ? 'Seluruh posisi Perp lintas watchlist berada pada jarak aman (≥ 10% dari harga likuidasi).'
                : 'Seluruh posisi Perp lintas watchlist memiliki jarak ≥ 5% dari harga likuidasi.'}
          </p>
        </div>
      ) : (
        <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse">
              <thead>
                <tr className="h-[36px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
                  <th className="pl-5 pr-3 text-left">Wallet</th>
                  <th className="px-3 text-left">Koin &amp; Arah</th>
                  <th className="px-3 text-right">Size USD</th>
                  <th className="px-3 text-right">Mark / Liq. Price</th>
                  <th className="px-3 text-right">Jarak &amp; Risiko</th>
                  <th className="pl-3 pr-2 text-right">uPnL (Est.)</th>
                  <th className="w-[28px] pr-3" aria-label="Buka detail" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {riskyPositions.map((pos) => {
                  const isHigh = pos.risk === 'HIGH';
                  const dangerFillPct = Math.max(
                    12,
                    Math.min(100, Math.round((1 - Math.min(pos.distancePct, 10) / 10) * 100)),
                  );
                  return (
                    <tr
                      key={`${pos.walletAddress}:${pos.coin}`}
                      tabIndex={0}
                      onClick={() => onSelectWalletPerp(pos.walletAddress)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectWalletPerp(pos.walletAddress);
                        }
                      }}
                      className="group h-[52px] hover:bg-white/[0.025] focus:bg-white/[0.04] transition-colors cursor-pointer"
                    >
                      <td className="pl-5 pr-3 align-middle">
                        <div className="text-[12.5px] font-semibold text-text-primary truncate max-w-[175px]">
                          {pos.walletLabel}
                        </div>
                        <div className="text-[10.5px] text-text-muted num-mono">
                          {shortenAddress(pos.walletAddress)}
                        </div>
                      </td>

                      <td className="px-3 align-middle">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-text-primary">
                            {pos.ticker}
                          </span>
                          <StatusBadge
                            tone={pos.direction === 'LONG' ? 'long' : 'short'}
                            className="text-[9.5px] uppercase px-1.5 py-0 rounded-[4px] num-mono"
                          >
                            {pos.direction} {pos.leverageValue}x
                          </StatusBadge>
                          {pos.hip3Badge ? (
                            <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9.5px] font-semibold">
                              {pos.hip3Badge}
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-3 text-right align-middle num-mono">
                        <span className="text-[12.5px] font-semibold text-text-primary">
                          {formatCompactUsd(pos.positionValueUsd, { hideBalances })}
                        </span>
                      </td>

                      <td className="px-3 text-right align-middle num-mono">
                        <div className="text-[12px] text-text-body">
                          {formatPrice(pos.markPx)}
                        </div>
                        <div className="text-[10.5px] text-perp-short/90">
                          Liq {formatPrice(pos.liquidationPx)}
                        </div>
                      </td>

                      <td className="px-3 text-right align-middle num-mono">
                        <div className="inline-flex items-center justify-end gap-2">
                          <div className="w-[52px] h-[5px] rounded-full bg-surface-elevated overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                isHigh ? 'bg-risk-high' : 'bg-risk-med'
                              }`}
                              style={{ width: `${dangerFillPct}%` }}
                            />
                          </div>
                          <span className="text-[11.5px] text-text-body w-[40px] text-right">
                            {pos.distanceDisplay}
                          </span>
                          <StatusBadge
                            tone={isHigh ? 'short' : 'provisional'}
                            className="text-[9.5px] uppercase px-1.5 py-0 rounded-[4px]"
                          >
                            {pos.riskLabel}
                          </StatusBadge>
                        </div>
                      </td>

                      <td className="pl-3 pr-2 text-right align-middle num-mono">
                        <span
                          className={`text-[12.5px] font-semibold ${
                            pos.unrealizedPnlUsd >= 0 ? 'text-perp-long' : 'text-perp-short'
                          }`}
                        >
                          {formatCompactUsd(pos.unrealizedPnlUsd, {
                            signed: true,
                            hideBalances,
                          })}
                        </span>
                      </td>

                      <td className="pr-3.5 text-right align-middle">
                        <ChevronRight
                          className="w-3.5 h-3.5 text-text-dim group-hover:text-text-primary inline-block transition-colors"
                          aria-hidden="true"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Rows (< md) */}
          <div className="md:hidden divide-y divide-white/[0.05]">
            {riskyPositions.map((pos) => {
              const isHigh = pos.risk === 'HIGH';
              const dangerFillPct = Math.max(
                12,
                Math.min(100, Math.round((1 - Math.min(pos.distancePct, 10) / 10) * 100)),
              );
              return (
                <button
                  key={`mob:${pos.walletAddress}:${pos.coin}`}
                  type="button"
                  onClick={() => onSelectWalletPerp(pos.walletAddress)}
                  className="w-full text-left px-4 py-3.5 space-y-2 hover:bg-white/[0.025] active:bg-white/[0.045] transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[13px] font-semibold text-text-primary">
                          {pos.ticker}
                        </span>
                        <StatusBadge
                          tone={pos.direction === 'LONG' ? 'long' : 'short'}
                          className="text-[9.5px] px-1.5 py-0 num-mono"
                        >
                          {pos.direction} {pos.leverageValue}x
                        </StatusBadge>
                        <StatusBadge
                          tone={isHigh ? 'short' : 'provisional'}
                          className="text-[9.5px] px-1.5 py-0"
                        >
                          {pos.riskLabel} · {pos.distanceDisplay}
                        </StatusBadge>
                      </div>
                      <div className="text-[11px] text-text-secondary truncate mt-0.5">
                        {pos.walletLabel}
                      </div>
                    </div>
                    <div className="text-right num-mono shrink-0">
                      <div className="text-[12.5px] font-semibold text-text-primary">
                        {formatCompactUsd(pos.positionValueUsd, { hideBalances })}
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          pos.unrealizedPnlUsd >= 0 ? 'text-perp-long' : 'text-perp-short'
                        }`}
                      >
                        {formatCompactUsd(pos.unrealizedPnlUsd, { signed: true, hideBalances })}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-[10.5px] num-mono">
                    <span className="text-text-muted truncate">
                      Mark {formatPrice(pos.markPx)} ·{' '}
                      <span className="text-perp-short">Liq {formatPrice(pos.liquidationPx)}</span>
                    </span>
                    <div className="w-[54px] h-[5px] rounded-full bg-surface-elevated overflow-hidden shrink-0">
                      <div
                        className={`h-full rounded-full ${isHigh ? 'bg-risk-high' : 'bg-risk-med'}`}
                        style={{ width: `${dangerFillPct}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
