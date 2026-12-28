import { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { selectLiquidationRiskPositions } from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { formatCompactUsd, formatPrice, shortenAddress } from '../../utils/format';
import { StatusBadge } from '../ui/Primitives';

interface OverviewLiqRiskTableProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  onSelectWalletPerp: (address: string) => void;
}

/**
 * Embedded borderless Liquidation Risk table for Row 3 Tab 2 (`Risiko Likuidasi`).
 * Subscribes granularly via `useLiveMidsForCoins(..., 1_000)` only to held Perp coins.
 */
export function OverviewLiqRiskTable({
  wallets,
  snapshots,
  excludeMarketMakers,
  hideBalances,
  onSelectWalletPerp,
}: OverviewLiqRiskTableProps) {
  const [includeMediumRisk, setIncludeMediumRisk] = useState(false);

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

  const riskyPositions = useMemo(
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

  return (
    <div id="overview-liq-risk" aria-label="Daftar Posisi Berisiko Likuidasi">
      {/* Inline Sub-Toolbar */}
      <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
        <span className="text-[11.5px] text-text-muted num-mono">
          {includeMediumRisk ? 'High (< 5%) & Med (5%–10%)' : 'High (< 5%)'} ·{' '}
          {riskyPositions.length} posisi ditemukan
        </span>

        <button
          type="button"
          role="switch"
          aria-checked={includeMediumRisk}
          onClick={() => setIncludeMediumRisk((prev) => !prev)}
          className={`h-[34px] sm:h-[26px] px-3 sm:px-2.5 rounded-[6px] border inline-flex items-center gap-1.5 text-[11.5px] sm:text-[11px] font-medium transition-colors cursor-pointer ${
            includeMediumRisk
              ? 'bg-[#221A0E] border-[#E5A93B]/40 text-[#FDE68A]'
              : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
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

      {riskyPositions.length === 0 ? (
        <div className="px-5 py-12 text-center space-y-2">
          <div className="w-9 h-9 rounded-[8px] bg-[rgba(46,184,114,0.10)] border border-perp-long/25 mx-auto flex items-center justify-center text-perp-long">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-[13px] font-medium text-text-body">
            Tidak ada posisi berisiko likuidasi saat ini
          </p>
          <p className="text-[11.5px] text-text-muted max-w-[420px] mx-auto">
            {includeMediumRisk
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
                  <th className="pl-3 pr-5 text-right">uPnL (Est.)</th>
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
                      className="h-[52px] hover:bg-white/[0.025] focus:bg-white/[0.04] transition-colors cursor-pointer"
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

                      <td className="pl-3 pr-5 text-right align-middle num-mono">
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
