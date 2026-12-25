import { useMemo } from 'react';
import { Lock, RefreshCw, Square } from 'lucide-react';
import {
  resolveTokenUsdPrice,
  type SpotMetaLookup,
  type WatchlistAggregationResult,
} from '../../domain';
import type { WalletSnapshotRecord } from '../../db/trackerDb';
import type { BackgroundSyncProgress } from '../../services/sweepScheduler';
import { useLiveMidsSnapshot } from '../../store/liveMidsStore';
import { formatCompactUsd } from '../../utils/format';

interface TopAggregationBarProps {
  aggregation: WatchlistAggregationResult;
  snapshots: readonly WalletSnapshotRecord[];
  spotLookup: SpotMetaLookup | null;
  sweepProgress: BackgroundSyncProgress;
  isLeader: boolean;
  hideBalances: boolean;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
}

export function TopAggregationBar({
  aggregation,
  snapshots,
  spotLookup,
  sweepProgress,
  isLeader,
  hideBalances,
  onRefreshAll,
  onCancelSweep,
}: TopAggregationBarProps) {
  const liveMids = useLiveMidsSnapshot();

  // Selectively estimate live Perp Exposure, uPnL, and Spot Holdings via liveMidsStore
  const liveMetrics = useMemo(() => {
    const hasMids = Object.keys(liveMids).length > 0;
    if (!hasMids || snapshots.length === 0) {
      return {
        perpLongUsd: aggregation.perpLongUsd,
        perpShortUsd: aggregation.perpShortUsd,
        totalPerpExposureUsd: aggregation.totalPerpExposureUsd,
        longPct: aggregation.longPct,
        shortPct: aggregation.shortPct,
        totalPerpUPnlUsd: aggregation.totalPerpUPnlUsd,
        totalSpotHoldingsUsd: aggregation.totalSpotHoldingsUsd,
      };
    }

    const midsRecord: Record<string, string> = { ...liveMids };
    let perpLongUsd = 0;
    let perpShortUsd = 0;
    let totalPerpUPnlUsd = 0;
    let totalSpotHoldingsUsd = 0;

    for (const snap of snapshots) {
      if (snap.positions.length > 0) {
        for (const pos of snap.positions) {
          const rawMid = liveMids[pos.coin];
          const mid = rawMid !== undefined ? Number(rawMid) : NaN;
          const validMid = Number.isFinite(mid) && mid > 0;
          const notional = validMid ? pos.absSize * mid : pos.positionValueUsd;
          const uPnl = validMid
            ? pos.unrealizedPnlUsd + pos.szi * (mid - pos.snapshotMarkPx)
            : pos.unrealizedPnlUsd;

          if (pos.direction === 'LONG') perpLongUsd += notional;
          else perpShortUsd += notional;
          totalPerpUPnlUsd += uPnl;
        }
      } else {
        perpLongUsd += snap.perpLongUsd;
        perpShortUsd += snap.perpShortUsd;
        totalPerpUPnlUsd += snap.perpUPnlUsd;
      }

      if (spotLookup && snap.spotBalances.length > 0) {
        for (const bal of snap.spotBalances) {
          if (bal.isStablecoin) {
            totalSpotHoldingsUsd += bal.valueUsd;
          } else {
            const res = resolveTokenUsdPrice(bal.tokenIndex, spotLookup, midsRecord);
            totalSpotHoldingsUsd +=
              !res.unpriced && res.priceUsd > 0 ? bal.total * res.priceUsd : bal.valueUsd;
          }
        }
      } else {
        totalSpotHoldingsUsd += snap.spotTotalUsd;
      }
    }

    const totalPerpExposureUsd = perpLongUsd + perpShortUsd;
    return {
      perpLongUsd,
      perpShortUsd,
      totalPerpExposureUsd,
      longPct: totalPerpExposureUsd > 0 ? (perpLongUsd / totalPerpExposureUsd) * 100 : 0,
      shortPct: totalPerpExposureUsd > 0 ? (perpShortUsd / totalPerpExposureUsd) * 100 : 0,
      totalPerpUPnlUsd,
      totalSpotHoldingsUsd,
    };
  }, [aggregation, snapshots, spotLookup, liveMids]);

  const hasExposure = liveMetrics.totalPerpExposureUsd > 1e-6;
  const longWidth = hasExposure ? Math.max(2, Math.min(98, liveMetrics.longPct)) : 50;
  const shortWidth = hasExposure ? 100 - longWidth : 50;

  const posCount = sweepProgress.running
    ? sweepProgress.positionsSynced
    : aggregation.positionsLoadedCount;
  const fillsCount = sweepProgress.running
    ? sweepProgress.fillsSynced
    : aggregation.fillsLoadedCount;
  const totalCount =
    sweepProgress.running && sweepProgress.total > 0
      ? sweepProgress.total
      : aggregation.totalWallets;

  const isComplete =
    !sweepProgress.running &&
    aggregation.completeness === 'complete' &&
    totalCount > 0;

  return (
    <section
      aria-label="Bar Ringkasan Agregasi Watchlist"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-[22px] py-4 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)_1px_216px] gap-4 lg:gap-5 items-center"
    >
      {/* Zone 1: Perp Exposure (Long vs Short + uPnL Estimasi) */}
      <div className="space-y-2 min-w-0">
        <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.05em]">
          <span className="text-[#6E7785]">
            PERP EXPOSURE · {aggregation.totalWallets} WALLET
          </span>
          <span className="text-[#5A6372] normal-case font-normal text-[10.5px]">
            Estimasi
          </span>
        </div>

        {/* Long vs Short Proportion Track (4px) */}
        <div className="h-[4px] w-full rounded-full bg-white/[0.06] overflow-hidden flex gap-[2px]">
          {hasExposure ? (
            <>
              <div
                className="h-full rounded-full bg-[#22C55E] transition-all duration-300"
                style={{ width: `${longWidth}%` }}
              />
              <div
                className="h-full rounded-full bg-[#EF4444] transition-all duration-300"
                style={{ width: `${shortWidth}%` }}
              />
            </>
          ) : (
            <div className="h-full w-full bg-white/[0.04]" />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] font-semibold tabular-nums-strict">
          <span className="text-[#22C55E]">
            Long {formatCompactUsd(liveMetrics.perpLongUsd, { hideBalances })} (
            {liveMetrics.longPct.toFixed(0)}%)
          </span>
          <span className="text-[#EF4444]">
            Short {formatCompactUsd(liveMetrics.perpShortUsd, { hideBalances })} (
            {liveMetrics.shortPct.toFixed(0)}%)
          </span>
          <span
            className={
              liveMetrics.totalPerpUPnlUsd >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
            }
          >
            uPnL{' '}
            {formatCompactUsd(liveMetrics.totalPerpUPnlUsd, {
              signed: true,
              hideBalances,
            })}
          </span>
        </div>
      </div>

      {/* Hairline Divider 1 */}
      <div className="hidden lg:block h-[54px] w-px bg-white/[0.04]" />

      {/* Zone 2: Spot Holdings & Net Spot Flow Today (Non-Stablecoin) */}
      <div className="space-y-1.5 min-w-0">
        <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[#6E7785] truncate">
          SPOT HOLDINGS &amp; NET FLOW HARI INI · NON-STABLECOIN
        </div>

        <div className="flex flex-wrap items-center gap-2 tabular-nums-strict">
          <span className="text-[16px] font-semibold text-[#F5F7FA]">
            {formatCompactUsd(liveMetrics.totalSpotHoldingsUsd, { hideBalances })}
          </span>

          {aggregation.spotBuyTodayUsd > 0 ? (
            <span className="px-2 py-0.5 rounded-[5px] bg-[rgba(34,211,238,0.12)] text-[#22D3EE] text-[10.5px] font-semibold">
              + Akumulasi {formatCompactUsd(aggregation.spotBuyTodayUsd, { hideBalances })}
            </span>
          ) : null}

          {aggregation.spotSellTodayUsd > 0 ? (
            <span className="px-2 py-0.5 rounded-[5px] bg-[rgba(251,146,60,0.12)] text-[#FB923C] text-[10.5px] font-semibold">
              - Distribusi {formatCompactUsd(aggregation.spotSellTodayUsd, { hideBalances })}
            </span>
          ) : null}

          {aggregation.spotBuyTodayUsd === 0 && aggregation.spotSellTodayUsd === 0 ? (
            <span className="text-[11px] text-[#5A6372]">Belum ada arus Spot hari ini</span>
          ) : null}
        </div>

        <div className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
          Net Flow{' '}
          <span
            className={
              aggregation.netSpotFlowTodayUsd > 0
                ? 'text-[#22D3EE] font-medium'
                : aggregation.netSpotFlowTodayUsd < 0
                  ? 'text-[#FB923C] font-medium'
                  : 'text-[#8B94A3]'
            }
          >
            {formatCompactUsd(aggregation.netSpotFlowTodayUsd, {
              signed: true,
              hideBalances,
            })}
          </span>{' '}
          · Stablecoin dikecualikan
          {aggregation.incompleteBalanceCount > 0 ? (
            <span className="text-[#FBBF24]">
              {' '}
              · {aggregation.incompleteBalanceCount} belum lengkap
            </span>
          ) : null}
        </div>
      </div>

      {/* Hairline Divider 2 */}
      <div className="hidden lg:block h-[54px] w-px bg-white/[0.04]" />

      {/* Zone 3: Sweep Progress (`Positions X/Y · Fills X/Y`) & Rate-Limited Refresh Semua */}
      <div className="flex lg:flex-col items-center lg:items-end justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] text-[#8B94A3] tabular-nums-strict whitespace-nowrap">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              !isLeader
                ? 'bg-[#94A3B8]'
                : sweepProgress.running
                  ? 'bg-[#D4F63D] animate-pulse'
                  : isComplete
                    ? 'bg-[#22C55E]'
                    : 'bg-[#EAB308]'
            }`}
          />
          <span>
            Positions {posCount}/{totalCount} · Fills {fillsCount}/{totalCount}
          </span>
        </div>

        {!isLeader ? (
          <div
            title="Sinkronisasi aktif di tab utama. Klik Ambil Alih pada banner di atas untuk menyegarkan dari tab ini."
            className="w-[192px] h-[30px] rounded-[8px] bg-[#161B22]/60 border border-white/[0.06] inline-flex items-center justify-center gap-1.5 text-[11px] text-[#8B94A3]"
          >
            <Lock className="w-3 h-3 text-[#F59E0B]" />
            <span>Mode Pasif · Read-Cache</span>
          </div>
        ) : sweepProgress.running ? (
          <button
            type="button"
            onClick={onCancelSweep}
            className="w-[192px] h-[30px] rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] inline-flex items-center justify-center gap-2 text-[11.5px] font-medium text-[#FEF08A] transition-colors cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Hentikan Sapuan</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onRefreshAll}
            disabled={totalCount === 0}
            className="w-[192px] h-[30px] rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] disabled:opacity-40 border border-white/[0.07] inline-flex items-center justify-center gap-2 text-[11.5px] font-medium text-[#F5F7FA] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3 text-[#8B94A3]" />
            <span>Refresh Semua</span>
          </button>
        )}
      </div>
    </section>
  );
}
