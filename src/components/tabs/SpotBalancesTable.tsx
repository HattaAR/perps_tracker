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
  const primaryPair = pairs.find((p) => p.quote.index === 0) ?? pairs[0] ?? null;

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

  const {
    nonZeroBalances,
    totalUsd,
    stableUsd,
    nonStableUsd,
    nonStableUPnlSum,
    hasAnyNonStableUPnl,
  } = useMemo(() => {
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
        const priceUsd =
          !resolved.unpriced && resolved.priceUsd > 0 ? resolved.priceUsd : bal.priceUsd;
        const unpriced = resolved.unpriced && bal.unpriced;
        const valueUsd = bal.total * priceUsd;
        const unrealizedPnlUsd =
          bal.entryNtlUsd !== null && !unpriced
            ? valueUsd - bal.entryNtlUsd
            : bal.unrealizedPnlUsd;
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
      {/* Top Spot Summary Bar */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <span className="text-[11px] font-medium text-text-muted">Total Spot</span>
          <span className="text-[20px] leading-[24px] font-bold text-text-primary">
            <HeroNumber value={totalUsd} hideBalances={hideBalances} />
          </span>
        </div>

        <div className="text-left sm:text-right space-y-0.5 text-[11px] num-mono">
          <div className="text-text-body">
            Kas Stablecoin {formatCompactUsd(stableUsd, { hideBalances })} ({stablePct.toFixed(1)}%)
            {' · '}Non-Stablecoin {formatCompactUsd(nonStableUsd, { hideBalances })} (
            {nonStablePct.toFixed(1)}%)
          </div>
          <div className="text-text-muted font-sans">
            Stablecoin dikecualikan dari Net Spot Flow
            {hasAnyNonStableUPnl ? (
              <span className="num-mono">
                {' '}
                · uPnL{' '}
                <span className={nonStableUPnlSum >= 0 ? 'text-perp-long' : 'text-perp-short'}>
                  {formatCompactUsd(nonStableUPnlSum, { signed: true, hideBalances })} Est.
                </span>
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {nonZeroBalances.length === 0 ? (
        <div className="px-5 py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-text-body">Tidak ada saldo Spot aktif</p>
          <p className="text-[11.5px] text-text-muted">
            Wallet ini tidak memegang saldo token Spot di atas 0.
          </p>
        </div>
      ) : (
        <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse">
              <thead>
                <tr className="h-[36px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
                  <th className="pl-5 pr-2 text-left">Token</th>
                  <th className="px-2 text-right">Total</th>
                  <th className="px-2 text-right">Hold</th>
                  <th className="px-2 text-right">Estimasi USD</th>
                  <th className="px-2 text-right">Modal (Entry Ntl)</th>
                  <th className="px-2 text-right">Avg Entry</th>
                  <th className="pl-2 pr-5 text-right">Estimasi uPnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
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
                      className="h-[54px] hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="pl-5 pr-2 align-middle">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-text-primary">
                            {bal.symbol}
                          </span>
                          {bal.isStablecoin ? (
                            <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.05] text-text-secondary text-[9.5px] font-medium">
                              Stablecoin
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[10.5px] text-text-muted">{subtitle}</div>
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[12.5px] font-semibold text-text-primary">
                        {hideBalances ? '••••' : formatSize(bal.total)}
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[12.5px] text-text-secondary">
                        {hideBalances ? '••••' : formatSize(bal.hold)}
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[12.5px] font-semibold text-text-primary">
                        {bal.unpriced ? (
                          <span className="text-text-dim font-normal font-sans">Unpriced</span>
                        ) : (
                          formatUsd(bal.valueUsd, { hideBalances })
                        )}
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[12.5px] text-text-secondary">
                        {bal.isStablecoin || bal.entryNtlUsd === null ? (
                          <span className="text-text-dim">—</span>
                        ) : (
                          formatUsd(bal.entryNtlUsd, { hideBalances })
                        )}
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[12.5px] text-text-secondary">
                        {bal.isStablecoin || bal.avgBuyPxUsd === null ? (
                          <span className="text-text-dim">—</span>
                        ) : (
                          formatPrice(bal.avgBuyPxUsd)
                        )}
                      </td>

                      <td className="pl-2 pr-5 text-right align-middle num-mono">
                        {hasUPnl && bal.unrealizedPnlUsd !== null ? (
                          <div>
                            <div
                              className={`text-[12.5px] font-semibold ${
                                isUpnlPos ? 'text-perp-long' : 'text-perp-short'
                              }`}
                            >
                              {formatUsd(bal.unrealizedPnlUsd, { signed: true, hideBalances })}
                            </div>
                            {bal.unrealizedPnlPct !== null ? (
                              <div className="text-[10.5px] text-text-muted">
                                {formatPct(bal.unrealizedPnlPct)} · Est.
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[12.5px] text-text-dim">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Spot Cards (< md) */}
          <div className="md:hidden divide-y divide-white/[0.06]">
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
                <div key={`mob:${bal.tokenIndex}:${bal.coin}`} className="px-4 py-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[13.5px] font-semibold text-text-primary">
                          {bal.symbol}
                        </span>
                        {bal.isStablecoin ? (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.05] text-text-secondary text-[9.5px] font-medium">
                            Stablecoin
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10.5px] text-text-muted truncate">{subtitle}</div>
                    </div>

                    <div className="text-right num-mono shrink-0">
                      <div className="text-[13px] font-semibold text-text-primary">
                        {bal.unpriced ? (
                          <span className="text-text-dim font-normal font-sans">Unpriced</span>
                        ) : (
                          formatUsd(bal.valueUsd, { hideBalances })
                        )}
                      </div>
                      {hasUPnl && bal.unrealizedPnlUsd !== null ? (
                        <div
                          className={`text-[11px] font-semibold ${
                            isUpnlPos ? 'text-perp-long' : 'text-perp-short'
                          }`}
                        >
                          {formatUsd(bal.unrealizedPnlUsd, { signed: true, hideBalances })}
                          {bal.unrealizedPnlPct !== null ? ` (${formatPct(bal.unrealizedPnlPct)})` : ''}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-[6px] bg-surface-plot/70 border border-white/[0.05] px-2.5 py-2 num-mono">
                    <div className="min-w-0">
                      <div className="text-[9.5px] text-text-muted font-sans">Total</div>
                      <div className="text-[11.5px] text-text-body truncate">
                        {hideBalances ? '••••' : formatSize(bal.total)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[9.5px] text-text-muted font-sans">Hold</div>
                      <div className="text-[11.5px] text-text-secondary truncate">
                        {hideBalances ? '••••' : formatSize(bal.hold)}
                      </div>
                    </div>
                    <div className="min-w-0 text-right">
                      <div className="text-[9.5px] text-text-muted font-sans">Avg Entry</div>
                      <div className="text-[11.5px] text-text-secondary truncate">
                        {bal.isStablecoin || bal.avgBuyPxUsd === null
                          ? '—'
                          : formatPrice(bal.avgBuyPxUsd)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
