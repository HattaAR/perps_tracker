import { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { selectLiquidationRiskPositions } from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { formatCompactUsd, formatPrice, shortenAddress } from '../../utils/format';

interface OverviewLiqRiskTableProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  onSelectWalletPerp: (address: string) => void;
}

/**
 * Block 3 of Overview Page:
 * Borderless cross-wallet table of Perp positions nearing liquidation (`High < 5%` by default,
 * with optional toggle to include `Med 5%–10%`). Clicking any row opens that wallet's Perp tab.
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
    <section
      id="overview-liq-risk"
      aria-label="Daftar Posisi Berisiko Likuidasi"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-6 py-5 space-y-3"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[15px] font-semibold text-[#F5F7FA] tracking-[-0.005em]">
            Posisi Berisiko Likuidasi
          </h2>
          <span className="text-[11.5px] text-[#6E7785] tabular-nums-strict">
            · {includeMediumRisk ? 'High (< 5%) & Med (5%–10%)' : 'High (< 5%)'} ·{' '}
            {riskyPositions.length} posisi
          </span>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={includeMediumRisk}
          onClick={() => setIncludeMediumRisk((prev) => !prev)}
          className={`h-[28px] px-2.5 rounded-[7px] border inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
            includeMediumRisk
              ? 'bg-[#161B22] border-[#EAB308]/35 text-[#FEF08A]'
              : 'bg-transparent border-white/[0.08] text-[#8B94A3] hover:text-[#F5F7FA] hover:bg-white/[0.03]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              includeMediumRisk ? 'bg-[#EAB308]' : 'bg-[#5A6372]'
            }`}
          />
          <span>Tampilkan Med (5%–10%)</span>
        </button>
      </div>

      {riskyPositions.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          <div className="w-10 h-10 rounded-full bg-[rgba(34,197,94,0.09)] mx-auto flex items-center justify-center text-[#22C55E]">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <p className="text-[13px] font-medium text-[#E5E7EB]">
            Tidak ada posisi berisiko likuidasi saat ini
          </p>
          <p className="text-[11.5px] text-[#5A6372]">
            {includeMediumRisk
              ? 'Seluruh posisi Perp lintas watchlist berada pada jarak aman (≥ 10% dari harga likuidasi).'
              : 'Seluruh posisi Perp lintas watchlist memiliki jarak ≥ 5% dari harga likuidasi.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse">
            <thead>
              <tr className="h-[36px] border-b border-white/[0.04] text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
                <th className="pr-3 text-left">WALLET</th>
                <th className="px-3 text-left">KOIN &amp; ARAH</th>
                <th className="px-3 text-right">SIZE USD</th>
                <th className="px-3 text-right">MARK / LIQ. PRICE</th>
                <th className="px-3 text-right">JARAK &amp; RISIKO</th>
                <th className="pl-3 text-right">UPNL (EST.)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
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
                    className="h-[56px] hover:bg-white/[0.025] focus:bg-white/[0.03] focus:outline-none transition-colors cursor-pointer"
                  >
                    {/* WALLET */}
                    <td className="pr-3 align-middle">
                      <div className="text-[13px] font-semibold text-[#F5F7FA] truncate max-w-[190px]">
                        {pos.walletLabel}
                      </div>
                      <div className="text-[11px] text-[#5A6372] tabular-nums-strict">
                        {shortenAddress(pos.walletAddress)}
                      </div>
                    </td>

                    {/* KOIN & ARAH */}
                    <td className="px-3 align-middle">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-[#F5F7FA]">
                          {pos.ticker}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase tracking-[0.04em] ${
                            pos.direction === 'LONG'
                              ? 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]'
                              : 'bg-[rgba(239,68,68,0.12)] text-[#EF4444]'
                          }`}
                        >
                          {pos.direction} {pos.leverageValue}x
                        </span>
                        {pos.hip3Badge ? (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(196,181,253,0.12)] text-[#C4B5FD] text-[9.5px] font-semibold">
                            {pos.hip3Badge}
                          </span>
                        ) : null}
                      </div>
                    </td>

                    {/* SIZE USD */}
                    <td className="px-3 text-right align-middle tabular-nums-strict">
                      <span className="text-[13px] font-semibold text-[#F5F7FA]">
                        {formatCompactUsd(pos.positionValueUsd, { hideBalances })}
                      </span>
                    </td>

                    {/* MARK / LIQ PRICE */}
                    <td className="px-3 text-right align-middle tabular-nums-strict">
                      <div className="text-[12.5px] text-[#E5E7EB]">
                        {formatPrice(pos.markPx)}
                      </div>
                      <div className="text-[11px] text-[#EF4444]/90">
                        Liq {formatPrice(pos.liquidationPx)}
                      </div>
                    </td>

                    {/* JARAK & RISIKO */}
                    <td className="px-3 text-right align-middle tabular-nums-strict">
                      <div className="inline-flex items-center justify-end gap-2">
                        <div className="w-[56px] h-[5px] rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isHigh ? 'bg-[#EF4444]' : 'bg-[#EAB308]'
                            }`}
                            style={{ width: `${dangerFillPct}%` }}
                          />
                        </div>
                        <span className="text-[12px] text-[#E5E7EB] w-[42px] text-right">
                          {pos.distanceDisplay}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase tracking-[0.04em] ${
                            isHigh
                              ? 'bg-[rgba(239,68,68,0.14)] text-[#EF4444]'
                              : 'bg-[rgba(234,179,8,0.14)] text-[#EAB308]'
                          }`}
                        >
                          {pos.riskLabel}
                        </span>
                      </div>
                    </td>

                    {/* UPNL (EST.) */}
                    <td className="pl-3 text-right align-middle tabular-nums-strict">
                      <span
                        className={`text-[13px] font-semibold ${
                          pos.unrealizedPnlUsd >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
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
      )}
    </section>
  );
}
