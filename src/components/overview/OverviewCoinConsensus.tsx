import { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { computeCoinConsensus } from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { formatCompactUsd } from '../../utils/format';

interface OverviewCoinConsensusProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers: boolean;
  onToggleExcludeMarketMakers: () => void;
  hideBalances: boolean;
  onSelectPerpCoin: (coin: string) => void;
  onSelectSpotToken: (symbol: string) => void;
}

/**
 * Block 2 of Overview Page:
 * 2 borderless columns (Perp Top Coins vs Spot Non-Stablecoin Top Tokens) inside a single L1 panel,
 * equipped with the `Kecualikan Market Maker (MM)` toggle so MM hedging does not skew sentiment.
 */
export function OverviewCoinConsensus({
  wallets,
  snapshots,
  excludeMarketMakers,
  onToggleExcludeMarketMakers,
  hideBalances,
  onSelectPerpCoin,
  onSelectSpotToken,
}: OverviewCoinConsensusProps) {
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

  const consensus = useMemo(
    () =>
      computeCoinConsensus({
        wallets,
        snapshots,
        excludeMarketMakers,
        liveMids,
        perpLimit: 8,
        spotLimit: 8,
      }),
    [wallets, snapshots, excludeMarketMakers, liveMids],
  );

  return (
    <section
      aria-label="Konsensus per Koin"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-6 py-5 space-y-4"
    >
      {/* Header Row with Exclude Market Maker (MM) Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[15px] font-semibold text-[#F5F7FA] tracking-[-0.005em]">
            Konsensus per Koin
          </h2>
          <span className="text-[11.5px] text-[#6E7785] tabular-nums-strict">
            · {consensus.includedWalletCount} wallet
            {consensus.excludedMarketMakerCount > 0
              ? ` · ${consensus.excludedMarketMakerCount} MM dikecualikan`
              : ''}
          </span>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={excludeMarketMakers}
          onClick={onToggleExcludeMarketMakers}
          className={`h-[30px] px-3 rounded-[8px] border inline-flex items-center gap-2 text-[11.5px] font-medium transition-colors cursor-pointer ${
            excludeMarketMakers
              ? 'bg-[#161B22] border-[#D4F63D]/30 text-[#F5F7FA]'
              : 'bg-transparent border-white/[0.08] text-[#8B94A3] hover:text-[#F5F7FA] hover:bg-white/[0.03]'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full transition-colors ${
              excludeMarketMakers ? 'bg-[#D4F63D]' : 'bg-[#5A6372]'
            }`}
          />
          <span>Kecualikan Market Maker (MM)</span>
        </button>
      </div>

      {/* 2 Borderless Columns separated by a single hairline divider */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)] gap-6 items-start">
        {/* Left Column: Top Perp Coins (Long vs Short) */}
        <div className="min-w-0">
          <div className="pb-2.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6E7785] border-b border-white/[0.04]">
            <span>PERP · LONG VS SHORT</span>
            <span>TOTAL EKSPOSUR</span>
          </div>

          {consensus.perpCoins.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-[#5A6372]">
              Belum ada posisi Perp aktif pada filter wallet saat ini.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {consensus.perpCoins.map((item) => {
                const longWidth = Math.max(0, Math.min(100, item.longPct));
                const shortWidth = Math.max(0, 100 - longWidth);
                const biasBadge =
                  item.biasDirection === 'LONG'
                    ? 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]'
                    : item.biasDirection === 'SHORT'
                      ? 'bg-[rgba(239,68,68,0.12)] text-[#EF4444]'
                      : 'bg-white/[0.06] text-[#8B94A3]';

                return (
                  <button
                    key={item.coin}
                    type="button"
                    onClick={() => onSelectPerpCoin(item.coin)}
                    className="w-full text-left min-h-[56px] py-2.5 px-2 -mx-2 rounded-[8px] hover:bg-white/[0.025] focus:bg-white/[0.03] focus:outline-none transition-colors cursor-pointer group flex flex-col justify-center gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13px] font-semibold text-[#F5F7FA] truncate">
                          {item.ticker}
                        </span>
                        {item.hip3Badge ? (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(196,181,253,0.12)] text-[#C4B5FD] text-[9.5px] font-semibold shrink-0">
                            {item.hip3Badge}
                          </span>
                        ) : null}
                        <span
                          className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase tracking-[0.04em] shrink-0 ${biasBadge}`}
                        >
                          {item.biasDirection}
                        </span>
                        <span className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
                          {item.longWalletCount}L · {item.shortWalletCount}S
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-right tabular-nums-strict shrink-0">
                        <span className="text-[13px] font-semibold text-[#F5F7FA]">
                          {formatCompactUsd(item.totalExposureUsd, { hideBalances })}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-[#5A6372] group-hover:text-[#F5F7FA] transition-colors" />
                      </div>
                    </div>

                    {/* Crisp 4px Long vs Short ratio bar */}
                    <div className="flex items-center gap-2.5 pr-5">
                      <div className="flex-1 h-[4px] rounded-full bg-white/[0.06] overflow-hidden flex gap-[2px]">
                        {longWidth > 0 ? (
                          <div
                            className="h-full rounded-full bg-[#22C55E]"
                            style={{ width: `${longWidth}%` }}
                          />
                        ) : null}
                        {shortWidth > 0 ? (
                          <div
                            className="h-full rounded-full bg-[#EF4444]"
                            style={{ width: `${shortWidth}%` }}
                          />
                        ) : null}
                      </div>
                      <span className="text-[10.5px] text-[#6E7785] tabular-nums-strict whitespace-nowrap">
                        <span className="text-[#22C55E]">{item.longPct.toFixed(0)}%</span>
                        {' / '}
                        <span className="text-[#EF4444]">{item.shortPct.toFixed(0)}%</span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Hairline Vertical Divider */}
        <div className="hidden lg:block h-full min-h-[160px] w-px bg-white/[0.04]" />

        {/* Right Column: Top Spot Non-Stablecoin Tokens (Akumulasi vs Distribusi) */}
        <div className="min-w-0">
          <div className="pb-2.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6E7785] border-b border-white/[0.04]">
            <span>SPOT NON-STABLECOIN · HARI INI (WIB)</span>
            <span>NET FLOW</span>
          </div>

          {consensus.spotTokens.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-[#5A6372]">
              Belum ada arus Spot non-stablecoin hari ini (stablecoin dikecualikan).
            </div>
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {consensus.spotTokens.map((tok) => {
                const isAcc = tok.netFlowUsd > 1e-6;
                const isDist = tok.netFlowUsd < -1e-6;
                const badgeClass = isAcc
                  ? 'bg-[rgba(34,211,238,0.12)] text-[#22D3EE]'
                  : isDist
                    ? 'bg-[rgba(251,146,60,0.12)] text-[#FB923C]'
                    : 'bg-white/[0.06] text-[#8B94A3]';
                const badgeLabel = isAcc
                  ? '+ Akumulasi'
                  : isDist
                    ? '- Distribusi'
                    : 'Netral';

                return (
                  <button
                    key={tok.symbol}
                    type="button"
                    onClick={() => onSelectSpotToken(tok.symbol)}
                    className="w-full text-left min-h-[56px] py-2.5 px-2 -mx-2 rounded-[8px] hover:bg-white/[0.025] focus:bg-white/[0.03] focus:outline-none transition-colors cursor-pointer group flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#F5F7FA] truncate">
                          {tok.symbol}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold shrink-0 ${badgeClass}`}
                        >
                          {badgeLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6E7785] tabular-nums-strict">
                        {tok.totalWalletCount} wallet ({tok.buyerWalletCount} beli ·{' '}
                        {tok.sellerWalletCount} jual)
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 text-right tabular-nums-strict shrink-0">
                      <div>
                        <div
                          className={`text-[13px] font-semibold ${
                            isAcc
                              ? 'text-[#22D3EE]'
                              : isDist
                                ? 'text-[#FB923C]'
                                : 'text-[#8B94A3]'
                          }`}
                        >
                          {formatCompactUsd(tok.netFlowUsd, { signed: true, hideBalances })}
                        </div>
                        <div className="text-[10.5px] text-[#5A6372]">
                          Beli {formatCompactUsd(tok.buyUsd, { hideBalances })} · Jual{' '}
                          {formatCompactUsd(tok.sellUsd, { hideBalances })}
                        </div>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-[#5A6372] group-hover:text-[#F5F7FA] transition-colors" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
