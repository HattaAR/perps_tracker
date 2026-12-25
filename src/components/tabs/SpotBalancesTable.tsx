import { useMemo } from 'react';
import {
  collectSpotTokenMidKeys,
  resolveTokenUsdPrice,
  type SpotBalancesSummary,
  type SpotMetaLookup,
} from '../../domain';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import {
  formatCompactUsd,
  formatPct,
  formatPrice,
  formatSize,
  formatUsd,
} from '../../utils/format';
import { HeroNumber } from '../wallet/HeroNumber';

interface SpotBalancesTableProps {
  spotSummary: SpotBalancesSummary;
  spotLookup: SpotMetaLookup | null;
  hideBalances: boolean;
}

function getSpotSubtitle(
  tokenIndex: number,
  symbol: string,
  isStablecoin: boolean,
  spotLookup: SpotMetaLookup | null,
): string {
  if (tokenIndex === 0 || symbol.toUpperCase() === 'USDC') {
    return 'USD Coin · Kas/Kolateral';
  }

  const token = spotLookup?.tokenByIndex.get(tokenIndex);
  const pairs = spotLookup?.pairsByBaseTokenIndex.get(tokenIndex) ?? [];
  const primaryPair =
    pairs.find((p) => p.quote.index === 0) ?? pairs[0] ?? null;

  // Strictly use normal pair name (e.g. PURR/USDC, NEVER #0) so it never collides with OUTCOME
  const pairLabel = primaryPair ? primaryPair.pairName : null;
  const fullName = token?.fullName?.trim();

  if (pairLabel && fullName && fullName.toUpperCase() !== symbol.toUpperCase()) {
    return `${fullName} · ${pairLabel}`;
  }
  if (pairLabel) {
    return isStablecoin ? `${pairLabel} · Kas/Kolateral` : pairLabel;
  }
  if (fullName) {
    return fullName;
  }
  return isStablecoin ? 'Kas/Kolateral' : `Token index ${tokenIndex}`;
}

export function SpotBalancesTable({
  spotSummary,
  spotLookup,
  hideBalances,
}: SpotBalancesTableProps) {
  const watchedSpotKeys = useMemo(() => {
    const tokenIndices: number[] = [];
    for (const b of spotSummary.balances) {
      if (!b.isStablecoin && b.tokenIndex > 0 && b.total > 1e-8) {
        tokenIndices.push(b.tokenIndex);
      }
    }
    return collectSpotTokenMidKeys(tokenIndices, spotLookup);
  }, [spotSummary.balances, spotLookup]);

  const liveMids = useLiveMidsForCoins(watchedSpotKeys, 0);

  // Recompute live Spot USD values & uPnL via `b.token` index lookup when live `allMids` ticks arrive
  const { nonZeroBalances, totalUsd, stableUsd, nonStableUsd, nonStableUPnlSum, hasAnyNonStableUPnl } =
    useMemo(() => {
      const hasLiveMids = Object.keys(liveMids).length > 0 && spotLookup !== null;
      const midsRecord: Record<string, string> = hasLiveMids ? { ...liveMids } : {};

      let total = 0;
      let stable = 0;
      let nonStable = 0;
      let uPnlSum = 0;
      let anyUPnl = false;

      const list = spotSummary.balances
        .filter((b) => b.total > 1e-8)
        .map((bal) => {
          if (!hasLiveMids || bal.isStablecoin || !spotLookup) {
            total += bal.valueUsd;
            if (bal.isStablecoin) stable += bal.valueUsd;
            else {
              nonStable += bal.valueUsd;
              if (bal.unrealizedPnlUsd !== null) {
                uPnlSum += bal.unrealizedPnlUsd;
                anyUPnl = true;
              }
            }
            return bal;
          }

          const resolved = resolveTokenUsdPrice(bal.tokenIndex, spotLookup, midsRecord);
          const priceUsd = !resolved.unpriced && resolved.priceUsd > 0 ? resolved.priceUsd : bal.priceUsd;
          const unpriced = resolved.unpriced && bal.unpriced;
          const valueUsd = bal.total * priceUsd;
          const unrealizedPnlUsd =
            bal.entryNtlUsd !== null && !unpriced ? valueUsd - bal.entryNtlUsd : bal.unrealizedPnlUsd;
          const unrealizedPnlPct =
            unrealizedPnlUsd !== null && bal.entryNtlUsd !== null && bal.entryNtlUsd > 0
              ? (unrealizedPnlUsd / bal.entryNtlUsd) * 100
              : bal.unrealizedPnlPct;

          total += valueUsd;
          nonStable += valueUsd;
          if (unrealizedPnlUsd !== null) {
            uPnlSum += unrealizedPnlUsd;
            anyUPnl = true;
          }

          return {
            ...bal,
            priceUsd,
            unpriced,
            valueUsd,
            unrealizedPnlUsd,
            unrealizedPnlPct,
          };
        })
        .sort((a, b) => b.valueUsd - a.valueUsd);

      return {
        nonZeroBalances: list,
        totalUsd: total,
        stableUsd: stable,
        nonStableUsd: nonStable,
        nonStableUPnlSum: uPnlSum,
        hasAnyNonStableUPnl: anyUPnl,
      };
    }, [spotSummary.balances, spotLookup, liveMids]);

  const stablePct = totalUsd > 0 ? (stableUsd / totalUsd) * 100 : 0;
  const nonStablePct = totalUsd > 0 ? (nonStableUsd / totalUsd) * 100 : 0;

  return (
    <div>
      {/* Top Spot Holdings Summary Strip (Frame 2 Panel A) */}
      <div className="ambient-glow-spot px-6 py-[18px] border-b border-white/[0.04] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6E7785]">
            TOTAL SPOT HOLDINGS
          </div>
          <div className="text-[28px] leading-[34px] font-semibold text-[#F5F7FA]">
            <HeroNumber value={totalUsd} hideBalances={hideBalances} />
          </div>
        </div>

        <div className="text-right space-y-1">
          <div className="text-[12px] font-semibold text-[#E5E7EB] tabular-nums-strict">
            Kas Stablecoin {formatCompactUsd(stableUsd, { hideBalances })} (
            {stablePct.toFixed(1)}%) · Non-Stablecoin{' '}
            {formatCompactUsd(nonStableUsd, { hideBalances })} (
            {nonStablePct.toFixed(1)}%)
          </div>
          <div className="text-[11px] text-[#5A6372] tabular-nums-strict">
            Stablecoin dikecualikan dari Net Spot Flow
            {hasAnyNonStableUPnl ? (
              <>
                {' '}
                · uPnL Spot Non-Stablecoin{' '}
                <span className={nonStableUPnlSum >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                  {formatCompactUsd(nonStableUPnlSum, { signed: true, hideBalances })} Est.
                </span>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {nonZeroBalances.length === 0 ? (
        <div className="px-6 py-12 text-center space-y-1.5">
          <p className="text-[13.5px] font-medium text-[#E5E7EB]">
            Tidak ada saldo Spot aktif
          </p>
          <p className="text-[12px] text-[#5A6372]">
            Wallet ini tidak memegang saldo token Spot di atas 0.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr className="h-[40px] border-b border-white/[0.04] text-[10px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
                <th className="pl-6 pr-2 text-left">TOKEN</th>
                <th className="px-2 text-right">TOTAL</th>
                <th className="px-2 text-right">HOLD</th>
                <th className="px-2 text-right">ESTIMASI USD</th>
                <th className="px-2 text-right">MODAL (ENTRY NTL)</th>
                <th className="px-2 text-right">AVG ENTRY</th>
                <th className="pl-2 pr-6 text-right">ESTIMASI UPNL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {nonZeroBalances.map((bal) => {
                const subtitle = getSpotSubtitle(
                  bal.tokenIndex,
                  bal.symbol,
                  bal.isStablecoin,
                  spotLookup,
                );
                const hasUPnl = !bal.isStablecoin && bal.unrealizedPnlUsd !== null;
                const isUpnlPos = (bal.unrealizedPnlUsd ?? 0) >= 0;

                return (
                  <tr
                    key={`${bal.tokenIndex}:${bal.coin}`}
                    className="h-[56px] hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="pl-6 pr-2 align-middle">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#F5F7FA]">
                          {bal.symbol}
                        </span>
                        {bal.isStablecoin ? (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.05] text-[#8B94A3] text-[9.5px] font-medium">
                            Stablecoin
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-[#5A6372]">{subtitle}</div>
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] font-semibold text-[#F5F7FA]">
                      {hideBalances ? '••••' : formatSize(bal.total)}
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] text-[#8B94A3]">
                      {hideBalances ? '••••' : formatSize(bal.hold)}
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] font-semibold text-[#F5F7FA]">
                      {bal.unpriced ? (
                        <span className="text-[#5A6372] font-normal">Unpriced</span>
                      ) : (
                        formatUsd(bal.valueUsd, { hideBalances })
                      )}
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] text-[#8B94A3]">
                      {bal.isStablecoin || bal.entryNtlUsd === null ? (
                        <span className="text-[#5A6372]">—</span>
                      ) : (
                        formatUsd(bal.entryNtlUsd, { hideBalances })
                      )}
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] text-[#8B94A3]">
                      {bal.isStablecoin || bal.avgBuyPxUsd === null ? (
                        <span className="text-[#5A6372]">—</span>
                      ) : (
                        formatPrice(bal.avgBuyPxUsd)
                      )}
                    </td>

                    <td className="pl-2 pr-6 text-right align-middle tabular-nums-strict">
                      {hasUPnl && bal.unrealizedPnlUsd !== null ? (
                        <div>
                          <div
                            className={`text-[13px] font-semibold ${
                              isUpnlPos ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {formatUsd(bal.unrealizedPnlUsd, { signed: true, hideBalances })}
                          </div>
                          {bal.unrealizedPnlPct !== null ? (
                            <div className="text-[11px] text-[#6E7785]">
                              {formatPct(bal.unrealizedPnlPct)} · Est.
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-[13px] text-[#5A6372]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
