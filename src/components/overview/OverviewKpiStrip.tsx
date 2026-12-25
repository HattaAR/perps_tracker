import { useMemo, useState } from 'react';
import { Eye, EyeOff, Info, Lock, RefreshCw, Square } from 'lucide-react';
import {
  collectSpotTokenMidKeys,
  computeOverviewKpis,
  type RealizedPnlScope,
  type SpotMetaLookup,
} from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import type {
  BackgroundSyncProgress,
  SweepIntervalMode,
} from '../../services/sweepEngine';
import type { WsConnectionStatus } from '../../services/wsManager';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { useSweepProgress } from '../../store/sweepProgressStore';
import { formatCompactUsd } from '../../utils/format';
import { HeroNumber } from '../wallet/HeroNumber';

interface OverviewKpiStripProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  spotLookup: SpotMetaLookup | null;
  /** Optional override (primarily for tests); in live app subscribes directly to `sweepProgressStore`. */
  sweepProgress?: BackgroundSyncProgress;
  sweepIntervalMode?: SweepIntervalMode;
  excludeMarketMakers: boolean;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  hideBalances: boolean;
  onToggleHideBalances: () => void;
  onChangeSweepIntervalMode?: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onJumpToLiqRisk?: () => void;
}

const INTERVAL_OPTIONS: ReadonlyArray<{ mode: SweepIntervalMode; label: string }> = [
  { mode: '1m', label: '1m' },
  { mode: '2m', label: '2m' },
  { mode: '5m', label: '5m' },
  { mode: 'manual', label: 'Manual' },
];

function ProvisionalBadge() {
  return (
    <span
      title="Sapuan latar belakang masih berjalan atau belum mencakup seluruh watchlist; angka ini bersifat sementara."
      className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(251,191,36,0.11)] text-[#FBBF24]/90 text-[9.5px] font-medium normal-case tracking-normal"
    >
      Sementara
    </span>
  );
}

function signedColor(value: number): string {
  if (Math.abs(value) < 1e-9) return 'text-[#F5F7FA]';
  return value > 0 ? 'text-[#22C55E]' : 'text-[#EF4444]';
}

/**
 * Block 1 of Overview Page:
 * - Clean Header with sweep progress (`Positions · Fills · Ledger`) & Refresh/Stop controls
 * - Moved Watchlist Aggregation Bar (Perp Exposure Long/Short vs Spot Holdings & Net Flow)
 * - 4 Balanced Hero KPI Cards (Total Ekuitas, Realized PnL WIB, Unrealized PnL Est., Risiko Likuidasi)
 *
 * Subscribes selectively to `liveMidsStore` inside this component so `OverviewUnifiedFeed`
 * never re-renders on live price ticks.
 */
export function OverviewKpiStrip({
  wallets,
  snapshots,
  spotLookup,
  sweepProgress: sweepProgressProp,
  sweepIntervalMode = '2m',
  excludeMarketMakers,
  isLeader,
  wsStatus,
  hideBalances,
  onToggleHideBalances,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
  onJumpToLiqRisk,
}: OverviewKpiStripProps) {
  const [realizedScope, setRealizedScope] = useState<RealizedPnlScope>('ALL');
  const storeSweepProgress = useSweepProgress();
  const sweepProgress = sweepProgressProp ?? storeSweepProgress;

  // Watch ONLY coins actually held across watchlist snapshots (throttled 1000ms)
  const watchedMidKeys = useMemo(() => {
    const keys = new Set<string>();
    const spotTokenIndices = new Set<number>();
    for (const snap of snapshots) {
      for (const pos of snap.positions) {
        if (pos.coin) keys.add(pos.coin);
      }
      for (const bal of snap.spotBalances) {
        if (!bal.isStablecoin && bal.tokenIndex > 0 && bal.total > 1e-8) {
          spotTokenIndices.add(bal.tokenIndex);
        }
      }
    }
    if (spotLookup && spotTokenIndices.size > 0) {
      for (const k of collectSpotTokenMidKeys(Array.from(spotTokenIndices), spotLookup)) {
        keys.add(k);
      }
    }
    return Array.from(keys);
  }, [snapshots, spotLookup]);

  const liveMids = useLiveMidsForCoins(watchedMidKeys, 1_000);

  const kpis = useMemo(
    () =>
      computeOverviewKpis({
        wallets,
        snapshots,
        excludeMarketMakers,
        liveMids,
        spotLookup,
      }),
    [wallets, snapshots, excludeMarketMakers, liveMids, spotLookup],
  );

  // Unified denominator across ALL Overview progress indicators:
  // - Positions & Ledger use total watchlist wallets (`totalCount`)
  // - Background Fills uses non-MM wallets (`nonMmTotal`) since Smart Tier MM skips background fills
  const totalCount = wallets.length;
  const mmCount = kpis.mmWalletCount;
  const nonMmTotal = kpis.nonMmWalletCount;
  const posCount = Math.min(
    totalCount,
    sweepProgress.running ? sweepProgress.positionsSynced : kpis.positionsSyncedCount,
  );
  const fillsNonMmCount = Math.min(
    nonMmTotal,
    sweepProgress.running
      ? (sweepProgress.nonMmFillsSynced ?? Math.min(nonMmTotal, sweepProgress.fillsSynced))
      : kpis.nonMmFillsSyncedCount,
  );
  const ledgerCount = Math.min(
    totalCount,
    sweepProgress.running ? sweepProgress.ledgerSynced : kpis.ledgerSyncedCount,
  );

  const isPositionsProvisional =
    totalCount > 0 && (sweepProgress.running || posCount < totalCount);
  const isFillsProvisional =
    nonMmTotal > 0 && (sweepProgress.running || fillsNonMmCount < nonMmTotal);

  const hasExposure = kpis.totalPerpExposureUsd > 1e-6;
  const longWidth = hasExposure ? Math.max(2, Math.min(98, kpis.longPct)) : 50;
  const shortWidth = hasExposure ? 100 - longWidth : 50;

  const realizedVal =
    realizedScope === 'PERP_ONLY'
      ? kpis.realizedPnlTodayPerpUsd
      : kpis.realizedPnlTodayAllUsd;

  const statusMeta = !isLeader
    ? { dot: 'bg-[#94A3B8]', text: 'text-[#94A3B8]', label: 'Mode Pasif' }
    : wsStatus === 'live'
      ? { dot: 'bg-[#22C55E]', text: 'text-[#22C55E]', label: 'Live' }
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? { dot: 'bg-[#EAB308]', text: 'text-[#EAB308]', label: 'Reconnecting...' }
        : { dot: 'bg-[#6E7785]', text: 'text-[#6E7785]', label: 'Offline' };

  return (
    <section aria-label="Ringkasan Overview Watchlist" className="space-y-4">
      {/* Clean Overview Header Bar (No redundant outer box — zero card-ception) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[20px] leading-[26px] font-semibold tracking-[-0.015em] text-[#F5F7FA]">
              Overview Watchlist
            </h1>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium">
              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
              <span className={statusMeta.text}>{statusMeta.label}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#6E7785] tabular-nums-strict">
            <span>
              {kpis.activeWalletCount} aktif · {kpis.idleWalletCount} idle
              {kpis.unsyncedWalletCount > 0 ? ` · ${kpis.unsyncedWalletCount} belum tersinkron` : ''}
            </span>
            <span className="text-[#38404D]">·</span>
            <span className="inline-flex items-center gap-1.5 text-[#8B94A3]">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  !isLeader
                    ? 'bg-[#94A3B8]'
                    : sweepProgress.running
                      ? 'bg-[#D4F63D] animate-pulse'
                      : posCount === totalCount && totalCount > 0
                        ? 'bg-[#22C55E]'
                        : 'bg-[#EAB308]'
                }`}
              />
              <span>
                Positions {posCount}/{totalCount} · Fills {fillsNonMmCount}/{nonMmTotal}
                {mmCount > 0 ? ` (${mmCount} MM on-demand)` : ''} · Ledger {ledgerCount}/
                {totalCount}
              </span>
            </span>
          </div>
        </div>

        {/* Right Controls: Eye Toggle + Interval Selector (1m|2m|5m|Manual) + Refresh / Hentikan Sapuan */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleHideBalances}
            title={hideBalances ? 'Tampilkan angka saldo' : 'Sembunyikan angka saldo'}
            aria-label={hideBalances ? 'Tampilkan angka saldo' : 'Sembunyikan angka saldo'}
            className="w-[34px] h-[34px] rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.07] flex items-center justify-center text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer"
          >
            {hideBalances ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>

          {isLeader && onChangeSweepIntervalMode ? (
            <div
              role="group"
              aria-label="Interval sapuan latar belakang"
              title="Jeda setelah 1 putaran selesai (Delay-After-Complete)"
              className="h-[34px] rounded-[8px] bg-[#11141A] border border-white/[0.06] p-0.5 inline-flex items-center"
            >
              {INTERVAL_OPTIONS.map((opt) => {
                const active = sweepIntervalMode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeSweepIntervalMode(opt.mode)}
                    className={`h-full px-2 rounded-[6px] text-[11px] tabular-nums-strict transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#161B22] text-[#D4F63D] font-semibold'
                        : 'text-[#6E7785] hover:text-[#E5E7EB]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          {!isLeader ? (
            <div
              title="Sinkronisasi aktif di tab utama. Klik Ambil Alih pada banner di atas."
              className="h-[34px] px-3.5 rounded-[8px] bg-[#161B22]/60 border border-white/[0.06] inline-flex items-center gap-1.5 text-[12px] text-[#8B94A3]"
            >
              <Lock className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span>Mode Pasif · Read-Cache</span>
            </div>
          ) : sweepProgress.running ? (
            <button
              type="button"
              onClick={onCancelSweep}
              className="h-[34px] px-3.5 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] inline-flex items-center gap-2 text-[12px] font-medium text-[#FEF08A] transition-colors cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Hentikan Sapuan</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRefreshAll}
              disabled={totalCount === 0}
              className="h-[34px] px-3.5 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] disabled:opacity-40 border border-white/[0.07] inline-flex items-center gap-2 text-[12px] font-medium text-[#F5F7FA] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#8B94A3]" />
              <span>Refresh Semua</span>
            </button>
          )}
        </div>
      </div>

      {/* Moved Watchlist Aggregation Bar (Perp Exposure vs Spot Holdings & Net Flow) */}
      <div
        aria-label="Bar Agregasi Eksposur & Arus Spot"
        className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-[22px] py-4 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)] gap-4 lg:gap-6 items-center"
      >
        {/* Zone 1: Perp Exposure */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-[0.06em]">
            <span className="text-[#8B94A3]">
              PERP EXPOSURE ·{' '}
              {kpis.excludedMmCount > 0
                ? `${kpis.nonMmWalletCount} WALLET NON-MM`
                : `${kpis.totalWallets} WALLET`}
            </span>
            <span className="text-[#6E7785] normal-case font-normal text-[11px]">
              {kpis.excludedMmCount > 0
                ? `· ${kpis.excludedMmCount} MM dikecualikan · Estimasi`
                : '· Estimasi'}
            </span>
          </div>

          <div className="h-[5px] w-full rounded-full bg-white/[0.06] overflow-hidden flex gap-[2px]">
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

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12px] font-semibold tabular-nums-strict">
            <span className="text-[#22C55E]">
              Long {formatCompactUsd(kpis.perpLongUsd, { hideBalances })} (
              {kpis.longPct.toFixed(0)}%)
            </span>
            <span className="text-[#EF4444]">
              Short {formatCompactUsd(kpis.perpShortUsd, { hideBalances })} (
              {kpis.shortPct.toFixed(0)}%)
            </span>
            <span className={signedColor(kpis.totalPerpUPnlUsd)}>
              uPnL{' '}
              {formatCompactUsd(kpis.totalPerpUPnlUsd, {
                signed: true,
                hideBalances,
              })}
            </span>
          </div>
        </div>

        {/* Hairline Divider */}
        <div className="hidden lg:block h-[54px] w-px bg-white/[0.04]" />

        {/* Zone 2: Spot Holdings (STRICTLY Non-Stablecoin) & Net Spot Flow Today */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3] truncate">
                SPOT HOLDINGS (NON-STABLECOIN) &amp; NET FLOW HARI INI
              </span>
              {isPositionsProvisional || isFillsProvisional ? <ProvisionalBadge /> : null}
            </div>
            {kpis.spotFlowExcludedMmCount > 0 ? (
              <span className="text-[10.5px] text-[#6E7785] shrink-0">
                · {kpis.spotFlowExcludedMmCount} MM dikecualikan
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 tabular-nums-strict">
            <span
              data-testid="overview-spot-nonstable-value"
              className="text-[18px] font-semibold text-[#F5F7FA]"
            >
              {formatCompactUsd(kpis.totalSpotNonStableUsd, { hideBalances })}
            </span>

            {kpis.spotBuyTodayUsd > 0 ? (
              <span className="px-2 py-0.5 rounded-[5px] bg-[rgba(34,211,238,0.12)] text-[#22D3EE] text-[10.5px] font-semibold">
                + Akumulasi {formatCompactUsd(kpis.spotBuyTodayUsd, { hideBalances })}
              </span>
            ) : null}

            {kpis.spotSellTodayUsd > 0 ? (
              <span className="px-2 py-0.5 rounded-[5px] bg-[rgba(251,146,60,0.12)] text-[#FB923C] text-[10.5px] font-semibold">
                - Distribusi {formatCompactUsd(kpis.spotSellTodayUsd, { hideBalances })}
              </span>
            ) : null}

            {kpis.spotBuyTodayUsd === 0 && kpis.spotSellTodayUsd === 0 ? (
              <span className="text-[11.5px] text-[#5A6372]">Belum ada arus Spot hari ini</span>
            ) : null}
          </div>

          <div className="text-[11.5px] text-[#6E7785] tabular-nums-strict truncate">
            Net Flow{' '}
            <span
              data-testid="overview-net-spot-flow"
              className={
                kpis.netSpotFlowTodayUsd > 0
                  ? 'text-[#22D3EE] font-medium'
                  : kpis.netSpotFlowTodayUsd < 0
                    ? 'text-[#FB923C] font-medium'
                    : 'text-[#8B94A3]'
              }
            >
              {formatCompactUsd(kpis.netSpotFlowTodayUsd, {
                signed: true,
                hideBalances,
              })}
            </span>{' '}
            · Kas Stablecoin {formatCompactUsd(kpis.totalSpotStableUsd, { hideBalances })} (dikecualikan)
          </div>
        </div>
      </div>

      {/* 4 Balanced Hero KPI Cards (Zero Top Gainers/Losers — Post-v1 Backlog) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Total Ekuitas (Hero with ambient radial glow) */}
        <div
          data-testid="overview-kpi-equity"
          className="min-h-[126px] rounded-[16px] bg-[#0E1116] ambient-glow-kpi border border-white/[0.08] p-[18px] flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3]">
                TOTAL EKUITAS
              </span>
              {isPositionsProvisional ? <ProvisionalBadge /> : null}
            </div>
            <span className="text-[11px] text-[#5A6372] tabular-nums-strict shrink-0">
              {posCount}/{totalCount} wallet
            </span>
          </div>

          <div className="text-[26px] leading-[32px] font-semibold text-[#F5F7FA] truncate">
            <HeroNumber value={kpis.totalEquityUsd} hideBalances={hideBalances} />
          </div>

          <div className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
            Aktif {kpis.activeWalletCount} ({kpis.activeRatioPct.toFixed(0)}%) · Idle{' '}
            {kpis.idleWalletCount}
            {kpis.excludedMmCount > 0 ? (
              <span className="text-[#8B94A3]"> · penuh (termasuk {kpis.mmWalletCount} MM)</span>
            ) : null}
            {kpis.incompleteBalanceCount > 0 ? (
              <span className="text-[#FBBF24]">
                {' '}
                · {kpis.incompleteBalanceCount} belum lengkap
              </span>
            ) : null}
          </div>
        </div>

        {/* KPI 2: Unrealized PnL Gabungan (Perp, Live Estimasi) */}
        <div className="min-h-[126px] rounded-[16px] bg-[#0E1116] border border-white/[0.07] p-[18px] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3]">
              UNREALIZED PNL (PERP)
            </span>
            <span className="text-[11px] text-[#6E7785]">· Estimasi</span>
          </div>

          <div
            className={`text-[26px] leading-[32px] font-semibold truncate ${signedColor(
              kpis.totalPerpUPnlUsd,
            )}`}
          >
            <HeroNumber value={kpis.totalPerpUPnlUsd} signed hideBalances={hideBalances} />
          </div>

          <div className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
            Eksposur {formatCompactUsd(kpis.totalPerpExposureUsd, { hideBalances })} · Total Spot{' '}
            {formatCompactUsd(kpis.totalSpotHoldingsUsd, { hideBalances })}
          </div>
        </div>

        {/* KPI 3: Realized PnL Hari Ini (WIB) */}
        <div
          data-testid="overview-kpi-realized"
          className="min-h-[126px] rounded-[16px] bg-[#0E1116] border border-white/[0.07] p-[18px] flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3] truncate">
                REALIZED PNL (WIB)
              </span>
              {isFillsProvisional ? <ProvisionalBadge /> : null}
            </div>
            <div className="flex items-center gap-1 text-[10.5px] shrink-0">
              <button
                type="button"
                onClick={() => setRealizedScope('ALL')}
                className={`px-1.5 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                  realizedScope === 'ALL'
                    ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                    : 'text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setRealizedScope('PERP_ONLY')}
                className={`px-1.5 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                  realizedScope === 'PERP_ONLY'
                    ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                    : 'text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                Perp
              </button>
            </div>
          </div>

          <div
            className={`text-[26px] leading-[32px] font-semibold truncate ${signedColor(
              realizedVal,
            )}`}
          >
            <HeroNumber value={realizedVal} signed hideBalances={hideBalances} />
          </div>

          <div className="flex items-center gap-1 text-[11px] text-[#5A6372]">
            <Info className="w-3 h-3 shrink-0" />
            <span className="truncate">
              {kpis.fundingExcludedDisclosure}
              {kpis.excludedMmCount > 0 ? ` · ${kpis.excludedMmCount} MM dikecualikan` : ''}
            </span>
          </div>
        </div>

        {/* KPI 4: Risiko Likuidasi (High < 5%) */}
        <button
          type="button"
          onClick={onJumpToLiqRisk}
          className="text-left min-h-[126px] rounded-[16px] bg-[#0E1116] hover:bg-[#12161D] border border-white/[0.07] p-[18px] flex flex-col justify-between transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8B94A3]">
              RISIKO LIKUIDASI
            </span>
            {kpis.highLiqRiskPositionCount > 0 ? (
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(239,68,68,0.13)] text-[#EF4444] text-[10px] font-semibold">
                High &lt; 5%
              </span>
            ) : (
              <span className="text-[11px] text-[#22C55E]">Zona Aman</span>
            )}
          </div>

          <div className="flex items-baseline gap-2 tabular-nums-strict">
            <span
              className={`text-[28px] leading-[32px] font-semibold tracking-[-0.02em] ${
                kpis.highLiqRiskPositionCount > 0 ? 'text-[#EF4444]' : 'text-[#F5F7FA]'
              }`}
            >
              {kpis.highLiqRiskPositionCount}
            </span>
            <span className="text-[12px] text-[#6E7785]">posisi berisiko tinggi</span>
          </div>

          <div className="text-[11px] text-[#6E7785] tabular-nums-strict truncate">
            {kpis.medLiqRiskPositionCount > 0
              ? `Med (5%–10%): ${kpis.medLiqRiskPositionCount} posisi · klik untuk lihat`
              : 'Tidak ada posisi jarak < 10% saat ini'}
          </div>
        </button>
      </div>
    </section>
  );
}
