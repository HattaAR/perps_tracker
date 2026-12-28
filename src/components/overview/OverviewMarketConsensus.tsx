import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { CoinConsensusResult } from '../../domain';
import { formatCompactUsd } from '../../utils/format';
import { SegmentedControl, type SegmentedOption } from '../ui/Primitives';

type ConsensusMode = 'perp' | 'spot';

interface OverviewMarketConsensusProps {
  consensus: CoinConsensusResult;
  hideBalances: boolean;
  onSelectPerpCoin: (coin: string) => void;
  onSelectSpotToken: (symbol: string) => void;
  onViewAllConsensus: () => void;
}

const MODE_OPTIONS: readonly SegmentedOption<ConsensusMode>[] = [
  { value: 'perp', label: 'Perp' },
  { value: 'spot', label: 'Spot' },
];

const SEGMENT_COLORS = [
  { bar: 'bg-accent-brand', dot: 'bg-accent-brand', text: 'text-accent-brand' },
  { bar: 'bg-perp-long', dot: 'bg-perp-long', text: 'text-perp-long' },
  { bar: 'bg-spot-buy', dot: 'bg-spot-buy', text: 'text-spot-buy' },
  { bar: 'bg-spot-sell', dot: 'bg-spot-sell', text: 'text-spot-sell' },
] as const;

/**
 * Row 2 Left Panel (`35%`) of Overview Bento Grid:
 * Stacked segmented horizontal proportion bar (coral-orange / emerald / cyan)
 * + ranked compact list of top Perp / Spot coins. Clicking any item opens `CoinConsensusDrawer`.
 */
export function OverviewMarketConsensus({
  consensus,
  hideBalances,
  onSelectPerpCoin,
  onSelectSpotToken,
  onViewAllConsensus,
}: OverviewMarketConsensusProps) {
  const [mode, setMode] = useState<ConsensusMode>('perp');

  const topPerp = consensus.perpCoins.slice(0, 4);
  const topSpot = consensus.spotTokens.slice(0, 4);

  const perpTop3Total = topPerp
    .slice(0, 3)
    .reduce((sum, item) => sum + item.totalExposureUsd, 0);

  const spotTop3Total = topSpot
    .slice(0, 3)
    .reduce((sum, item) => sum + Math.abs(item.netFlowUsd), 0);

  return (
    <section
      aria-label="Konsensus Market"
      className="p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0"
    >
      <div className="space-y-4">
        {/* Header: Title + Perp | Spot Segmented Switch */}
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-text-primary tracking-[-0.01em] truncate">
            Konsensus Market
          </h2>
          <SegmentedControl
            options={MODE_OPTIONS}
            value={mode}
            onChange={setMode}
            ariaLabel="Mode konsensus market"
            size="xs"
          />
        </div>

        {mode === 'perp' ? (
          topPerp.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-text-muted">
              Belum ada posisi Perp aktif pada filter watchlist saat ini.
            </div>
          ) : (
            <>
              {/* Chunky 3-Segment Horizontal Ratio Bar with Top Delta/Share Labels */}
              <div className="space-y-1.5">
                <div className="flex items-end gap-1.5">
                  {topPerp.slice(0, 3).map((item, idx) => {
                    const sharePct =
                      perpTop3Total > 0
                        ? (item.totalExposureUsd / perpTop3Total) * 100
                        : 100 / Math.max(1, Math.min(3, topPerp.length));
                    const widthPct = Math.max(18, sharePct);
                    const style = SEGMENT_COLORS[idx] ?? SEGMENT_COLORS[0];
                    const isLongBias = item.biasDirection !== 'SHORT';
                    return (
                      <div
                        key={item.coin}
                        style={{ flexBasis: `${widthPct}%` }}
                        className="min-w-0 space-y-1.5"
                      >
                        <div className="flex items-center gap-1 text-[10.5px] num-mono font-semibold truncate">
                          <span className={isLongBias ? 'text-perp-long' : 'text-perp-short'}>
                            {isLongBias ? '▲' : '▼'} {sharePct.toFixed(0)}%
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectPerpCoin(item.coin)}
                          title={`${item.ticker}: ${formatCompactUsd(item.totalExposureUsd, {
                            hideBalances,
                          })} (${item.longPct.toFixed(0)}% Long)`}
                          className={`w-full h-[22px] rounded-[5px] ${style.bar} hover:opacity-90 transition-opacity cursor-pointer`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-[10.5px] text-text-muted num-mono">
                  <span>Top {Math.min(3, topPerp.length)} Perp</span>
                  <span>
                    {consensus.includedWalletCount} wallet
                    {consensus.excludedMarketMakerCount > 0
                      ? ` (-${consensus.excludedMarketMakerCount} MM)`
                      : ''}
                  </span>
                </div>
              </div>

              {/* Ranked Compact List */}
              <div className="divide-y divide-white/[0.06]">
                {topPerp.map((item, idx) => {
                  const style = SEGMENT_COLORS[idx] ?? SEGMENT_COLORS[3];
                  return (
                    <button
                      key={item.coin}
                      type="button"
                      onClick={() => onSelectPerpCoin(item.coin)}
                      className="w-full py-3 sm:py-2.5 text-left group hover:bg-white/[0.025] active:bg-white/[0.045] -mx-2 px-2 rounded-[6px] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`}
                            aria-hidden="true"
                          />
                          <span className="text-[12.5px] font-medium text-text-body group-hover:text-text-primary truncate">
                            {item.ticker}
                          </span>
                          {item.hip3Badge ? (
                            <span className="px-1.5 py-0 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9px] font-semibold shrink-0">
                              {item.hip3Badge}
                            </span>
                          ) : null}
                        </div>
                        <span className="text-[10.5px] num-mono text-text-muted shrink-0">
                          {item.longWalletCount}L · {item.shortWalletCount}S
                        </span>
                      </div>

                      <div className="mt-1 flex items-baseline justify-between gap-2 pl-4">
                        <span className="text-[14.5px] font-semibold text-text-primary num-mono truncate">
                          {formatCompactUsd(item.totalExposureUsd, { hideBalances })}
                        </span>
                        <span className="text-[11px] num-mono shrink-0 flex items-center gap-1">
                          <span
                            className={
                              item.biasDirection === 'SHORT'
                                ? 'text-perp-short'
                                : 'text-perp-long'
                            }
                          >
                            {item.biasDirection === 'SHORT'
                              ? `Short ${item.shortPct.toFixed(0)}%`
                              : `Long ${item.longPct.toFixed(0)}%`}
                          </span>
                          <ChevronRight className="w-3 h-3 text-text-dim group-hover:text-accent-brand transition-colors" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )
        ) : topSpot.length === 0 ? (
          <div className="py-10 text-center text-[12px] text-text-muted">
            Belum ada arus Spot non-stablecoin hari ini (WIB).
          </div>
        ) : (
          <>
            {/* Spot Horizontal Share Bar */}
            <div className="space-y-1.5">
              <div className="flex items-end gap-1.5">
                {topSpot.slice(0, 3).map((tok) => {
                  const sharePct =
                    spotTop3Total > 0
                      ? (Math.abs(tok.netFlowUsd) / spotTop3Total) * 100
                      : 100 / Math.max(1, Math.min(3, topSpot.length));
                  const isAcc = tok.netFlowUsd >= 0;
                  return (
                    <div
                      key={tok.symbol}
                      style={{ flexBasis: `${Math.max(18, sharePct)}%` }}
                      className="min-w-0 space-y-1.5"
                    >
                      <div className="text-[10.5px] num-mono font-semibold truncate">
                        <span className={isAcc ? 'text-spot-buy' : 'text-spot-sell'}>
                          {isAcc ? '▲' : '▼'} {sharePct.toFixed(0)}%
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectSpotToken(tok.symbol)}
                        className={`w-full h-[22px] rounded-[5px] ${
                          isAcc ? 'bg-spot-buy' : 'bg-spot-sell'
                        } hover:opacity-90 transition-opacity cursor-pointer`}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-text-muted num-mono">
                <span>Top {Math.min(3, topSpot.length)} Spot</span>
                <span>Non-Stablecoin · WIB</span>
              </div>
            </div>

            {/* Spot Top Tokens List */}
            <div className="divide-y divide-white/[0.06]">
              {topSpot.map((tok) => {
                const isAcc = tok.netFlowUsd > 1e-6;
                const isDist = tok.netFlowUsd < -1e-6;
                return (
                  <button
                    key={tok.symbol}
                    type="button"
                    onClick={() => onSelectSpotToken(tok.symbol)}
                    className="w-full py-3 sm:py-2.5 text-left group hover:bg-white/[0.025] active:bg-white/[0.045] -mx-2 px-2 rounded-[6px] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isAcc
                              ? 'bg-spot-buy'
                              : isDist
                                ? 'bg-spot-sell'
                                : 'bg-text-muted'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="text-[12.5px] font-medium text-text-body group-hover:text-text-primary truncate">
                          {tok.symbol}
                        </span>
                      </div>
                      <span className="text-[10.5px] text-text-muted num-mono shrink-0">
                        {tok.totalWalletCount} wallet
                      </span>
                    </div>

                    <div className="mt-1 flex items-baseline justify-between gap-2 pl-4">
                      <span
                        className={`text-[14.5px] font-semibold num-mono truncate ${
                          isAcc
                            ? 'text-spot-buy'
                            : isDist
                              ? 'text-spot-sell'
                              : 'text-text-primary'
                        }`}
                      >
                        {formatCompactUsd(tok.netFlowUsd, { signed: true, hideBalances })}
                      </span>
                      <span className="text-[10.5px] text-text-muted num-mono shrink-0 flex items-center gap-1">
                        <span>
                          {isAcc ? 'Akumulasi' : isDist ? 'Distribusi' : 'Netral'}
                        </span>
                        <ChevronRight className="w-3 h-3 text-text-dim group-hover:text-accent-brand transition-colors" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Footer Link to Full Consensus Tab */}
      <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
        <span className="text-text-muted">Klik koin untuk detail wallet</span>
        <button
          type="button"
          onClick={onViewAllConsensus}
          className="font-semibold text-accent-brand hover:underline py-1.5 -my-1.5 cursor-pointer"
        >
          Semua Konsensus
        </button>
      </div>
    </section>
  );
}
