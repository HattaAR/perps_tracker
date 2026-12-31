import { memo, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownUp,
  ArrowUpRight,
  BarChart3,
  ChevronRight,
  Flame,
  Inbox,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Star,
  Trophy,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  filterAndSortWatchlist,
  getSnapshotMarginUsedUsd,
  getWalletPnlValue,
  isMarketMakerWallet,
  WATCHLIST_PNL_BASIS_META,
  type CoinConsensusResult,
  type OverviewKpis,
  type WatchlistPnlBasis,
  type WatchlistSortMode,
} from '../../domain';
import type {
  PortfolioCacheRecord,
  WalletSnapshotRecord,
  WalletStatusBadge,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import { formatCompactUsd, formatUsd, shortenAddress } from '../../utils/format';
import {
  Button,
  NestedCard,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
  type StatusBadgeTone,
} from '../ui/Primitives';

type DashboardChartTab = 'longShort' | 'pnlDist' | 'spotFlow';
type TopWhalesSortKey = 'accountValue' | 'uPnl';

export interface DashboardPageProps {
  wallets: readonly WatchlistWalletRecord[];
  totalWatchlistCount: number;
  scopeLabel: string;
  snapshotsByAddress: ReadonlyMap<string, WalletSnapshotRecord>;
  portfoliosByAddress: ReadonlyMap<string, PortfolioCacheRecord>;
  kpis: OverviewKpis;
  consensus: CoinConsensusResult;
  isPositionsProvisional: boolean;
  excludeMarketMakers: boolean;
  pnlBasis: WatchlistPnlBasis;
  sortBy: WatchlistSortMode;
  isLeader: boolean;
  hideBalances: boolean;
  onChangeSortBy: (sort: WatchlistSortMode) => void;
  onOpenAddModal: () => void;
  onOpenBackupModal: () => void;
  onRefreshAll: () => void;
  onLoadSeedWallets: () => void;
  onResetScopeAndFilters: () => void;
  onNavigateToWallets: () => void;
  onNavigateToWalletDetail: (address: string) => void;
  onNavigateToConsensus: (coin?: string) => void;
}

const COIN_BAR_COLORS = ['#4B9CE2', '#9B8AFB', '#E88D48', '#34D399', '#F87171'] as const;
const SHARE_BAR_COLORS = ['#E88D48', '#4B9CE2', '#9B8AFB', '#34D399', '#60A5FA', '#F472B6'] as const;

const CHART_TAB_OPTIONS: readonly SegmentedOption<DashboardChartTab>[] = [
  { value: 'longShort', label: 'Long vs Short' },
  { value: 'pnlDist', label: 'Distribusi PnL' },
  { value: 'spotFlow', label: 'Arus Spot' },
];

function formatHeroDisplayUsd(
  value: number,
  options: { signed?: boolean; hideBalances?: boolean } = {},
): string {
  if (options.hideBalances) return '••••••';
  if (!Number.isFinite(value)) return '$0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return formatCompactUsd(value, options);
  }
  const sign = value < 0 ? '-' : options.signed && value > 0 ? '+' : '';
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

function getInitials(label: string, address: string): string {
  const cleaned = label.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase();
  }
  if (words.length === 1 && words[0]!.length >= 2) {
    return words[0]!.slice(0, 2).toUpperCase();
  }
  return address.slice(2, 4).toUpperCase();
}

function badgeToneForWallet(badge: WalletStatusBadge | undefined): StatusBadgeTone {
  switch (badge) {
    case 'LONG':
      return 'long';
    case 'SHORT':
      return 'short';
    case 'SPOT':
    case 'PERP+SPOT':
      return 'spotBuy';
    default:
      return 'neutral';
  }
}

interface DonutSlice {
  id: string;
  label: string;
  shortLabel: string;
  value: number;
  pct: number;
  color: string;
}

/**
 * Crisp precision SVG Donut Ring with thin gaps & center metric.
 * Avoids ResizeObserver flicker and stays pixel-sharp at every breakpoint.
 */
function EquityCompositionDonut({
  slices,
  centerPct,
  centerLabel,
}: {
  slices: readonly DonutSlice[];
  centerPct: number;
  centerLabel: string;
}) {
  const size = 114;
  const strokeWidth = 10;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const activeSlices = slices.filter((s) => s.pct > 0.5);
  const gapPx = activeSlices.length > 1 ? 4 : 0;

  let offsetCursor = 0;

  return (
    <div
      className="relative flex items-center justify-center shrink-0 w-[88px] h-[88px] sm:w-[114px] sm:h-[114px]"
      aria-hidden="true"
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full h-full -rotate-90"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#23232B"
          strokeWidth={strokeWidth}
        />
        {activeSlices.map((slice) => {
          const rawLen = (slice.pct / 100) * circumference;
          const visibleLen = Math.max(2, rawLen - gapPx);
          const dashArray = `${visibleLen} ${Math.max(0, circumference - visibleLen)}`;
          const dashOffset = -offsetCursor;
          offsetCursor += rawLen;
          return (
            <circle
              key={slice.id}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={slice.color}
              strokeWidth={strokeWidth}
              strokeDasharray={dashArray}
              strokeDashoffset={dashOffset}
              strokeLinecap="butt"
            />
          );
        })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-1.5 sm:px-2">
        <span className="text-[15px] sm:text-[18px] font-semibold text-text-primary leading-tight num-mono">
          {centerPct > 0 ? `${Math.round(centerPct)}%` : '0%'}
        </span>
        <span className="text-[9.5px] sm:text-[10.5px] text-text-muted leading-tight mt-0.5 truncate max-w-[60px] sm:max-w-[74px]">
          {centerLabel}
        </span>
      </div>
    </div>
  );
}

interface ChartItem {
  id: string;
  label: string;
  subLabel?: string;
  primary: number;
  secondary: number;
  net: number;
  targetAddress?: string;
  targetCoin?: string;
}

/**
 * Main 3-Row True Matte Dark Mode Dashboard (`HL·TRACK`):
 * - Row 1: 3 Nested KPI Cards (`TOTAL EKUITAS WALLET`, `MARGIN & POSISI AKTIF`, `BIAS & SENTIMEN WHALE`)
 * - Row 2: 2-Column Split ~68% : 32% (`KONSENSUS & DISTRIBUSI WHALE` chart + `EKSPOSUR KOIN TERBESAR` bars)
 * - Row 3: Full-Width Table (`TOP WHALE TERPANTAU`) with click-to-detail navigation
 */
export const DashboardPage = memo(function DashboardPage({
  wallets,
  totalWatchlistCount,
  scopeLabel,
  snapshotsByAddress,
  portfoliosByAddress,
  kpis,
  consensus,
  isPositionsProvisional,
  excludeMarketMakers,
  pnlBasis,
  sortBy,
  isLeader,
  hideBalances,
  onChangeSortBy,
  onOpenAddModal,
  onOpenBackupModal,
  onRefreshAll,
  onLoadSeedWallets,
  onResetScopeAndFilters,
  onNavigateToWallets,
  onNavigateToWalletDetail,
  onNavigateToConsensus,
}: DashboardPageProps) {
  const [chartTab, setChartTab] = useState<DashboardChartTab>('longShort');

  const pnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];
  const activeTableSort: TopWhalesSortKey = sortBy === 'uPnl' ? 'uPnl' : 'accountValue';

  const aggregates = useMemo(() => {
    let totalMarginUsedUsd = 0;
    let longMarginUsd = 0;
    let shortMarginUsd = 0;
    let activePositionCount = 0;
    let totalPnlUsd = 0;
    let pnlLoadedCount = 0;
    let idleEquityUsd = 0;

    for (const wallet of wallets) {
      const addr = wallet.address.trim().toLowerCase();
      const snap = snapshotsByAddress.get(addr) ?? null;
      const portfolioRec = portfoliosByAddress.get(addr) ?? null;
      const isExcludedMm = excludeMarketMakers && isMarketMakerWallet(wallet);

      if (snap) {
        if (snap.statusBadge === 'IDLE' && Number.isFinite(snap.accountValueUsd)) {
          idleEquityUsd += snap.accountValueUsd;
        }
        if (!isExcludedMm) {
          totalMarginUsedUsd += getSnapshotMarginUsedUsd(snap);
          activePositionCount += snap.positions.length;
          for (const pos of snap.positions) {
            if (!Number.isFinite(pos.marginUsedUsd) || pos.marginUsedUsd <= 0) continue;
            if (pos.direction === 'LONG') longMarginUsd += pos.marginUsedUsd;
            else shortMarginUsd += pos.marginUsedUsd;
          }
        }
      }

      if (!isExcludedMm) {
        const pnlVal = getWalletPnlValue({
          snapshot: snap,
          portfolioRecord: portfolioRec,
          pnlBasis,
        });
        if (pnlVal !== null) {
          totalPnlUsd += pnlVal;
          pnlLoadedCount++;
        }
      }
    }

    const totalNotionalUsd = kpis.perpLongUsd + kpis.perpShortUsd;
    const marginUtilPct =
      kpis.totalEquityUsd > 1e-6 && totalMarginUsedUsd > 0
        ? Math.min(100, (totalMarginUsedUsd / kpis.totalEquityUsd) * 100)
        : 0;
    const effectiveLeverage =
      kpis.totalEquityUsd > 1e-6 && totalNotionalUsd > 0
        ? totalNotionalUsd / kpis.totalEquityUsd
        : 0;
    const pnlPctOfEquity =
      kpis.totalEquityUsd > 1e-6 && pnlLoadedCount > 0
        ? (totalPnlUsd / kpis.totalEquityUsd) * 100
        : null;

    const perpEquityPortion = Math.max(0, kpis.totalEquityUsd - kpis.totalSpotHoldingsUsd);
    const spotNonStable = Math.max(0, kpis.totalSpotNonStableUsd);
    const spotStable = Math.max(0, kpis.totalSpotStableUsd);
    const compositionTotal = perpEquityPortion + spotNonStable + spotStable;

    const slices: DonutSlice[] = [
      {
        id: 'perp',
        label: 'Perp Equity',
        shortLabel: 'Perp',
        value: perpEquityPortion,
        pct: compositionTotal > 1e-6 ? (perpEquityPortion / compositionTotal) * 100 : 0,
        color: '#4B9CE2',
      },
      {
        id: 'spot-nonstable',
        label: 'Spot Non-Stable',
        shortLabel: 'Spot',
        value: spotNonStable,
        pct: compositionTotal > 1e-6 ? (spotNonStable / compositionTotal) * 100 : 0,
        color: '#9B8AFB',
      },
      {
        id: 'spot-stable',
        label: 'Kas Stablecoin',
        shortLabel: 'Kas',
        value: spotStable,
        pct: compositionTotal > 1e-6 ? (spotStable / compositionTotal) * 100 : 0,
        color: '#D4D4D8',
      },
    ];

    const dominantSlice =
      [...slices].sort((a, b) => b.value - a.value)[0] ?? slices[0]!;

    return {
      totalMarginUsedUsd,
      longMarginUsd,
      shortMarginUsd,
      activePositionCount,
      totalPnlUsd,
      pnlLoadedCount,
      pnlPctOfEquity,
      totalNotionalUsd,
      marginUtilPct,
      effectiveLeverage,
      idleEquityUsd,
      slices,
      dominantSlice,
    };
  }, [
    wallets,
    snapshotsByAddress,
    portfoliosByAddress,
    excludeMarketMakers,
    pnlBasis,
    kpis.totalEquityUsd,
    kpis.totalSpotHoldingsUsd,
    kpis.totalSpotNonStableUsd,
    kpis.totalSpotStableUsd,
    kpis.perpLongUsd,
    kpis.perpShortUsd,
  ]);

  const topWhaleRows = useMemo(() => {
    const rows = filterAndSortWatchlist(wallets, snapshotsByAddress, {
      pnlBasis,
      portfoliosByAddress,
      sortBy: activeTableSort,
      sortDirection: 'desc',
      pinFirst: false,
    });
    return rows.slice(0, 7);
  }, [wallets, snapshotsByAddress, portfoliosByAddress, pnlBasis, activeTableSort]);

  const chartModel = useMemo(() => {
    if (chartTab === 'pnlDist') {
      const ranked = filterAndSortWatchlist(wallets, snapshotsByAddress, {
        pnlBasis,
        portfoliosByAddress,
        sortBy: 'uPnl',
        sortDirection: 'desc',
        pinFirst: false,
      })
        .filter((r) => r.pnlValueUsd !== null && Math.abs(r.pnlValueUsd) > 1e-6)
        .sort((a, b) => Math.abs(b.pnlValueUsd ?? 0) - Math.abs(a.pnlValueUsd ?? 0))
        .slice(0, 10);

      const items: ChartItem[] = ranked.map((r) => {
        const val = r.pnlValueUsd ?? 0;
        const shortLabel =
          r.wallet.label.length > 10
            ? `${r.wallet.label.slice(0, 9)}…`
            : r.wallet.label;
        return {
          id: r.wallet.address,
          label: shortLabel,
          subLabel: r.wallet.label,
          primary: val,
          secondary: 0,
          net: val,
          targetAddress: r.wallet.address,
        };
      });

      return {
        items,
        refLineValue: 0,
        refLineLabel: 'Titik Impas $0',
        summaryBadge: `${pnlMeta.label}: ${formatCompactUsd(aggregates.totalPnlUsd, {
          signed: true,
          hideBalances,
        })}`,
      };
    }

    if (chartTab === 'spotFlow') {
      const items: ChartItem[] = consensus.spotTokens.slice(0, 10).map((tok) => ({
        id: tok.symbol,
        label: tok.symbol,
        primary: tok.buyUsd,
        secondary: tok.sellUsd,
        net: tok.netFlowUsd,
        targetCoin: tok.symbol,
      }));
      const avgFlow =
        items.length > 0
          ? items.reduce((sum, i) => sum + (i.primary + i.secondary), 0) / (items.length * 2)
          : 0;
      return {
        items,
        refLineValue: avgFlow > 1 ? avgFlow : null,
        refLineLabel:
          avgFlow > 1
            ? `Rata-rata ${formatCompactUsd(avgFlow, { hideBalances })}`
            : null,
        summaryBadge: `Net Spot: ${formatCompactUsd(kpis.netSpotFlowTodayUsd, {
          signed: true,
          hideBalances,
        })}`,
      };
    }

    const items: ChartItem[] = consensus.perpCoins.slice(0, 10).map((c) => ({
      id: c.coin,
      label: c.ticker,
      primary: c.longUsd,
      secondary: c.shortUsd,
      net: c.netExposureUsd,
      targetCoin: c.coin,
    }));
    const avgSide =
      items.length > 0
        ? items.reduce((sum, i) => sum + Math.max(i.primary, i.secondary), 0) / items.length
        : 0;
    return {
      items,
      refLineValue: avgSide > 1 ? avgSide : null,
      refLineLabel:
        avgSide > 1
          ? `Rata-rata ${formatCompactUsd(avgSide, { hideBalances })}`
          : null,
      summaryBadge: `Long ${kpis.longPct.toFixed(0)}% · Short ${kpis.shortPct.toFixed(0)}%`,
    };
  }, [
    chartTab,
    wallets,
    snapshotsByAddress,
    portfoliosByAddress,
    pnlBasis,
    pnlMeta.label,
    aggregates.totalPnlUsd,
    consensus.perpCoins,
    consensus.spotTokens,
    kpis.netSpotFlowTodayUsd,
    kpis.longPct,
    kpis.shortPct,
    hideBalances,
  ]);

  const topCoins = useMemo(() => consensus.perpCoins.slice(0, 5), [consensus.perpCoins]);
  const maxCoinExposure = topCoins[0]?.totalExposureUsd ?? 0;

  if (totalWatchlistCount === 0) {
    return (
      <div className="matte-card-outer p-1.5">
        <div className="matte-card-inner px-6 py-16 text-center space-y-4">
          <div className="w-12 h-12 rounded-[12px] bg-surface-elevated border border-border-default mx-auto flex items-center justify-center text-text-secondary">
            <Inbox className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[18px] font-semibold text-text-primary">
              Watchlist HL·TRACK Masih Kosong
            </h2>
            <p className="text-[13px] text-text-secondary max-w-[460px] mx-auto leading-[1.55]">
              Tambahkan alamat 0x... lewat Smart Paste, impor file JSON cadangan, atau muat 22
              alamat uji nyata Hyperliquid untuk mulai memantau pergerakan whale secara read-only.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <Button variant="primary" size="md" onClick={onOpenAddModal}>
              <Plus className="w-4 h-4" />
              <span>Tambah Wallet</span>
            </Button>
            <Button variant="secondary" size="md" onClick={onOpenBackupModal}>
              <ArrowDownUp className="w-3.5 h-3.5" />
              <span>Export / Import JSON</span>
            </Button>
            <Button variant="ghost" size="md" onClick={onLoadSeedWallets}>
              <Sparkles className="w-3.5 h-3.5 text-accent-blue" />
              <span>Muat 22 Wallet Uji</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (wallets.length === 0) {
    return (
      <div className="matte-card-outer p-1.5">
        <div className="matte-card-inner px-6 py-16 text-center space-y-3.5">
          <p className="text-[15px] font-semibold text-text-primary">
            Tidak ada wallet yang cocok pada cakupan &ldquo;{scopeLabel}&rdquo;
          </p>
          <p className="text-[12.5px] text-text-muted max-w-[420px] mx-auto">
            Coba ubah cakupan atau reset filter USD &amp; PnL agar seluruh metrik whale tampil
            kembali.
          </p>
          <div className="pt-1">
            <Button variant="secondary" size="sm" onClick={onResetScopeAndFilters}>
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Cakupan &amp; Filter</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const totalExposure = kpis.perpLongUsd + kpis.perpShortUsd;
  const netBiasUsd = kpis.perpLongUsd - kpis.perpShortUsd;
  const biasHeadline =
    totalExposure < 1
      ? 'Netral'
      : kpis.longPct >= kpis.shortPct
        ? `${kpis.longPct.toFixed(0)}% Long`
        : `${kpis.shortPct.toFixed(0)}% Short`;

  const biasSubColor =
    netBiasUsd > 1e-6
      ? 'text-perp-long'
      : netBiasUsd < -1e-6
        ? 'text-perp-short'
        : 'text-text-muted';

  const marginBarDenominator = Math.max(kpis.totalEquityUsd, aggregates.totalMarginUsedUsd, 1);
  const longMarginPctBar = Math.min(100, (aggregates.longMarginUsd / marginBarDenominator) * 100);
  const shortMarginPctBar = Math.min(
    Math.max(0, 100 - longMarginPctBar),
    (aggregates.shortMarginUsd / marginBarDenominator) * 100,
  );

  const sentimentStripTotal = kpis.perpLongUsd + kpis.perpShortUsd + aggregates.idleEquityUsd;
  const stripLongPct =
    sentimentStripTotal > 1e-6 ? (kpis.perpLongUsd / sentimentStripTotal) * 100 : 0;
  const stripShortPct =
    sentimentStripTotal > 1e-6 ? (kpis.perpShortUsd / sentimentStripTotal) * 100 : 0;
  const stripIdlePct =
    sentimentStripTotal > 1e-6 ? (aggregates.idleEquityUsd / sentimentStripTotal) * 100 : 0;

  return (
    <div className="space-y-4 min-w-0">
      {/* =========================================================================
          ROW 1: 3 NESTED KPI CARDS WITH MICRO-HEADERS + `Lihat detail` LINKS
         ========================================================================= */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-4">
        {/* Card 1: TOTAL EKUITAS WALLET */}
        <NestedCard
          microHeader="TOTAL EKUITAS WALLET"
          icon={<Wallet className="w-3.5 h-3.5" aria-hidden="true" />}
          testId="overview-kpi-equity"
          className="xl:col-span-5"
          innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-3.5"
          headerRight={
            isLeader ? (
              <button
                type="button"
                onClick={onRefreshAll}
                title="Segarkan seluruh data ekuitas"
                aria-label="Segarkan data ekuitas"
                className="w-6 h-6 rounded-full hover:bg-white/[0.06] flex items-center justify-center text-text-muted hover:text-text-primary transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
              </button>
            ) : null
          }
        >
          <div className="flex items-center justify-between gap-4 min-w-0">
            <div className="min-w-0 flex-1 space-y-2.5">
              <div>
                <div
                  className="text-[26px] sm:text-[28px] leading-[32px] font-semibold tracking-[-0.025em] text-text-primary num-mono truncate"
                  title={formatUsd(kpis.totalEquityUsd, { hideBalances })}
                >
                  {formatHeroDisplayUsd(kpis.totalEquityUsd, { hideBalances })}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11.5px] flex-wrap">
                  {aggregates.pnlLoadedCount > 0 ? (
                    <span
                      className={`font-medium num-mono ${
                        aggregates.totalPnlUsd > 1e-6
                          ? 'text-perp-long'
                          : aggregates.totalPnlUsd < -1e-6
                            ? 'text-perp-short'
                            : 'text-text-secondary'
                      }`}
                    >
                      {formatCompactUsd(aggregates.totalPnlUsd, { signed: true, hideBalances })}
                      {aggregates.pnlPctOfEquity !== null
                        ? ` (${aggregates.pnlPctOfEquity >= 0 ? '+' : ''}${aggregates.pnlPctOfEquity.toFixed(1)}%)`
                        : ''}
                    </span>
                  ) : (
                    <span className="text-text-dim num-mono">—</span>
                  )}
                  <span className="text-text-muted">{pnlMeta.label}</span>
                </div>
              </div>

              <div className="pt-2.5 border-t border-white/[0.06] space-y-1.5 text-[11.5px]">
                {aggregates.slices.map((slice) => (
                  <div key={slice.id} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-text-secondary min-w-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: slice.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{slice.label}</span>
                    </span>
                    <span className="font-medium text-text-primary num-mono shrink-0">
                      {slice.pct.toFixed(0)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="shrink-0">
              <EquityCompositionDonut
                slices={aggregates.slices}
                centerPct={aggregates.dominantSlice.pct}
                centerLabel={aggregates.dominantSlice.shortLabel}
              />
            </div>
          </div>

          <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px]">
            <span className="text-text-muted inline-flex items-center gap-1.5 truncate num-mono">
              <Sparkles className="w-3 h-3 text-text-dim shrink-0" aria-hidden="true" />
              <span className="truncate">
                {kpis.positionsSyncedCount}/{wallets.length} tersinkron
                {isPositionsProvisional ? ' (sementara)' : ''}
              </span>
            </span>
            <button
              type="button"
              onClick={onNavigateToWallets}
              className="text-text-secondary hover:text-text-primary underline decoration-white/25 hover:decoration-white/70 transition-colors cursor-pointer shrink-0 font-medium"
            >
              Lihat detail
            </button>
          </div>
        </NestedCard>

        {/* Card 2: MARGIN & POSISI AKTIF */}
        <NestedCard
          microHeader="MARGIN & POSISI AKTIF"
          icon={<Layers className="w-3.5 h-3.5" aria-hidden="true" />}
          className="xl:col-span-4"
          innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
          headerRight={
            <span className="text-[10.5px] font-medium text-text-muted num-mono">
              {aggregates.activePositionCount} posisi
            </span>
          }
        >
          <div className="space-y-4">
            <div>
              <div
                className="text-[26px] sm:text-[28px] leading-[32px] font-semibold tracking-[-0.025em] text-text-primary num-mono truncate"
                title={formatUsd(aggregates.totalMarginUsedUsd, { hideBalances })}
              >
                {formatHeroDisplayUsd(aggregates.totalMarginUsedUsd, { hideBalances })}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11.5px] flex-wrap">
                <span
                  className={`font-medium num-mono ${
                    aggregates.marginUtilPct >= 65
                      ? 'text-perp-short'
                      : aggregates.marginUtilPct >= 35
                        ? 'text-accent-orange'
                        : 'text-perp-long'
                  }`}
                >
                  {aggregates.marginUtilPct.toFixed(1)}% utilisasi
                </span>
                <span className="text-text-muted">dari total ekuitas</span>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-[10.5px] text-text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-[2px] bg-accent-purple" aria-hidden="true" />
                  <span>Margin Long</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-[2px] bg-accent-blue" aria-hidden="true" />
                  <span>Margin Short</span>
                </span>
              </div>

              <div className="h-[11px] w-full rounded-full matte-hatched-track overflow-hidden flex gap-[2px] p-[1px] border border-white/[0.06]">
                {longMarginPctBar > 0.3 ? (
                  <div
                    className="h-full rounded-l-full bg-accent-purple transition-all duration-300"
                    style={{ width: `${Math.max(3, longMarginPctBar)}%` }}
                  />
                ) : null}
                {shortMarginPctBar > 0.3 ? (
                  <div
                    className={`h-full bg-accent-blue transition-all duration-300 ${
                      longMarginPctBar <= 0.3 ? 'rounded-l-full' : ''
                    } ${longMarginPctBar + shortMarginPctBar >= 98 ? 'rounded-r-full' : ''}`}
                    style={{ width: `${Math.max(3, shortMarginPctBar)}%` }}
                  />
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2 text-[10.5px] num-mono text-text-muted">
                <span>$0</span>
                <span className="text-text-body">
                  {formatCompactUsd(aggregates.longMarginUsd, { hideBalances })}
                </span>
                <span className="text-text-primary font-medium">
                  {formatCompactUsd(aggregates.totalMarginUsedUsd, { hideBalances })}
                </span>
                <span>{formatCompactUsd(kpis.totalEquityUsd, { hideBalances })}</span>
              </div>
            </div>
          </div>

          <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px]">
            <span className="text-text-muted truncate num-mono">
              Nosional {formatCompactUsd(aggregates.totalNotionalUsd, { hideBalances })} ·{' '}
              {aggregates.effectiveLeverage.toFixed(2)}x
            </span>
            <button
              type="button"
              onClick={() => onNavigateToConsensus()}
              className="text-text-secondary hover:text-text-primary underline decoration-white/25 hover:decoration-white/70 transition-colors cursor-pointer shrink-0 font-medium"
            >
              Lihat detail
            </button>
          </div>
        </NestedCard>

        {/* Card 3: BIAS & SENTIMEN WHALE */}
        <NestedCard
          microHeader="BIAS & SENTIMEN WHALE"
          icon={<Activity className="w-3.5 h-3.5" aria-hidden="true" />}
          className="md:col-span-2 xl:col-span-3"
          innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3.5">
            <div>
              <div className="text-[26px] sm:text-[28px] leading-[32px] font-semibold tracking-[-0.025em] text-text-primary num-mono truncate">
                {biasHeadline}
              </div>
              <div className={`mt-1 text-[11.5px] font-medium num-mono truncate ${biasSubColor}`}>
                {totalExposure < 1
                  ? 'Belum ada eksposur Perp aktif'
                  : `${formatCompactUsd(netBiasUsd, { signed: true, hideBalances })} bias bersih`}
              </div>
            </div>

            <div className="h-[5px] w-full flex items-center gap-1 rounded-full overflow-hidden bg-[#22222A]">
              {stripLongPct > 0.5 ? (
                <div
                  className="h-full rounded-full bg-perp-long"
                  style={{ width: `${Math.max(4, stripLongPct)}%` }}
                />
              ) : null}
              {stripShortPct > 0.5 ? (
                <div
                  className="h-full rounded-full bg-accent-orange"
                  style={{ width: `${Math.max(4, stripShortPct)}%` }}
                />
              ) : null}
              {stripIdlePct > 0.5 ? (
                <div
                  className="h-full rounded-full bg-[#555561]"
                  style={{ width: `${Math.max(4, stripIdlePct)}%` }}
                />
              ) : null}
            </div>

            <div className="space-y-2 text-[12px]">
              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2.5">
                <span className="inline-flex items-center gap-2 text-text-secondary min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-perp-long shrink-0" />
                  <span className="truncate">Long</span>
                </span>
                <span className="text-[11px] font-medium text-perp-long num-mono">
                  {kpis.longPct.toFixed(0)}%
                </span>
                <span className="text-text-primary font-medium num-mono text-right min-w-[58px]">
                  {formatCompactUsd(kpis.perpLongUsd, { hideBalances })}
                </span>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2.5">
                <span className="inline-flex items-center gap-2 text-text-secondary min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent-orange shrink-0" />
                  <span className="truncate">Short</span>
                </span>
                <span className="text-[11px] font-medium text-perp-short num-mono">
                  {kpis.shortPct.toFixed(0)}%
                </span>
                <span className="text-text-primary font-medium num-mono text-right min-w-[58px]">
                  {formatCompactUsd(kpis.perpShortUsd, { hideBalances })}
                </span>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2.5">
                <span className="inline-flex items-center gap-2 text-text-secondary min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#686875] shrink-0" />
                  <span className="truncate">Netral / Idle</span>
                </span>
                <span className="text-[11px] text-text-muted num-mono">
                  {kpis.idleWalletCount} wlt
                </span>
                <span className="text-text-body font-medium num-mono text-right min-w-[58px]">
                  {formatCompactUsd(aggregates.idleEquityUsd, { hideBalances })}
                </span>
              </div>
            </div>
          </div>
        </NestedCard>
      </div>

      {/* =========================================================================
          ROW 2: 2-COLUMN SPLIT (~68% : 32%)
         ========================================================================= */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,68fr)_minmax(0,32fr)] gap-4">
        {/* Wide Left Card: KONSENSUS & DISTRIBUSI WHALE */}
        <NestedCard
          microHeader="KONSENSUS & DISTRIBUSI WHALE"
          icon={<BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />}
          innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-text-primary truncate">
                {scopeLabel}
              </div>
              <div className="text-[11.5px] text-text-muted truncate">
                {wallets.length} wallet terpilih ·{' '}
                {excludeMarketMakers ? 'Market Maker dikecualikan' : 'Market Maker termasuk'}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <span className="hidden sm:inline-flex items-center h-[28px] px-2.5 rounded-[7px] bg-surface-plot border border-white/[0.07] text-[11px] text-text-secondary num-mono">
                {chartModel.summaryBadge}
              </span>
              <SegmentedControl
                options={CHART_TAB_OPTIONS}
                value={chartTab}
                onChange={setChartTab}
                ariaLabel="Pilih tampilan grafik utama"
                size="xs"
                accentActive
                className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex !h-[38px] sm:!h-[28px]"
              />
            </div>
          </div>

          <div className="h-[212px] sm:h-[256px] w-full pt-1 min-w-0">
            {chartModel.items.length === 0 ? (
              <div className="h-full rounded-[10px] bg-surface-plot/70 border border-white/[0.05] flex flex-col items-center justify-center gap-2 px-4 text-center">
                <p className="text-[12.5px] text-text-secondary">
                  {chartTab === 'longShort'
                    ? 'Belum ada posisi Perp terbuka pada cakupan saat ini.'
                    : chartTab === 'pnlDist'
                      ? `Data ${pnlMeta.label} belum termuat untuk cakupan ini.`
                      : 'Belum ada transaksi Spot non-stablecoin hari ini (WIB).'}
                </p>
                <Button variant="ghost" size="xs" onClick={() => onNavigateToConsensus()}>
                  <span>Lihat Konsensus Pasar</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
                <BarChart
                  data={chartModel.items}
                  margin={{ top: 14, right: 12, left: -4, bottom: 2 }}
                  barGap={3}
                  onClick={(state) => {
                    const activeLabel = state?.activeLabel;
                    if (typeof activeLabel !== 'string') return;
                    const match = chartModel.items.find((d) => d.label === activeLabel);
                    if (match?.targetAddress) {
                      onNavigateToWalletDetail(match.targetAddress);
                    } else if (match?.targetCoin) {
                      onNavigateToConsensus(match.targetCoin);
                    }
                  }}
                >
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray="3 3"
                    stroke="rgba(255, 255, 255, 0.05)"
                  />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    minTickGap={8}
                    interval="preserveStartEnd"
                    tick={{ fill: '#767681', fontSize: 10.5, fontFamily: 'IBM Plex Mono' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={48}
                    tickFormatter={(v: number) =>
                      hideBalances
                        ? '•••'
                        : formatCompactUsd(v, { signed: chartTab === 'pnlDist' })
                    }
                    tick={{ fill: '#767681', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  />
                  {chartModel.refLineValue !== null ? (
                    <ReferenceLine
                      y={chartModel.refLineValue}
                      stroke="rgba(52, 211, 153, 0.45)"
                      strokeDasharray="4 4"
                      label={
                        chartModel.refLineLabel
                          ? {
                              value: chartModel.refLineLabel,
                              position: 'insideTopRight',
                              fill: '#34D399',
                              fontSize: 10.5,
                              fontFamily: 'IBM Plex Mono',
                            }
                          : undefined
                      }
                    />
                  ) : null}
                  <Tooltip
                    cursor={{ fill: 'rgba(255, 255, 255, 0.035)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const d = payload[0]?.payload as ChartItem | undefined;
                      if (!d) return null;
                      return (
                        <div className="rounded-[10px] bg-[#F4F4F6] text-[#0B0B0D] px-3 py-2 shadow-2xl space-y-1 text-[11.5px] min-w-[148px]">
                          <div className="font-semibold text-[#0B0B0D] truncate">
                            {d.subLabel ?? d.label}
                          </div>
                          {chartTab === 'pnlDist' ? (
                            <div className="flex items-center justify-between gap-3 num-mono">
                              <span className="text-[#52525B]">{pnlMeta.shortLabel}</span>
                              <span
                                className={`font-bold ${
                                  d.primary >= 0 ? 'text-[#059669]' : 'text-[#DC2626]'
                                }`}
                              >
                                {formatCompactUsd(d.primary, { signed: true, hideBalances })}
                              </span>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center justify-between gap-3 num-mono">
                                <span className="text-[#52525B]">
                                  {chartTab === 'longShort' ? 'Long' : 'Beli Spot'}
                                </span>
                                <span className="font-semibold text-[#0B0B0D]">
                                  {formatCompactUsd(d.primary, { hideBalances })}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3 num-mono">
                                <span className="text-[#52525B]">
                                  {chartTab === 'longShort' ? 'Short' : 'Jual Spot'}
                                </span>
                                <span className="font-semibold text-[#0B0B0D]">
                                  {formatCompactUsd(d.secondary, { hideBalances })}
                                </span>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    }}
                  />

                  {chartTab === 'pnlDist' ? (
                    <Bar
                      dataKey="primary"
                      radius={[4, 4, 4, 4]}
                      maxBarSize={24}
                      isAnimationActive={false}
                      className="cursor-pointer"
                    >
                      {chartModel.items.map((entry) => (
                        <Cell
                          key={entry.id}
                          fill={entry.primary >= 0 ? '#4B9CE2' : '#F87171'}
                        />
                      ))}
                    </Bar>
                  ) : (
                    <>
                      <Bar
                        dataKey="primary"
                        name={chartTab === 'longShort' ? 'Long' : 'Beli Spot'}
                        fill={chartTab === 'longShort' ? '#4B9CE2' : '#34D399'}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={18}
                        isAnimationActive={false}
                        className="cursor-pointer"
                      />
                      <Bar
                        dataKey="secondary"
                        name={chartTab === 'longShort' ? 'Short' : 'Jual Spot'}
                        fill={chartTab === 'longShort' ? '#32323D' : '#E88D48'}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={18}
                        isAnimationActive={false}
                        className="cursor-pointer"
                      />
                    </>
                  )}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.05] text-[11px] text-text-muted">
            <div className="flex items-center gap-4">
              {chartTab === 'pnlDist' ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-[2px] bg-accent-blue" />
                    <span>Profit</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-[2px] bg-perp-short" />
                    <span>Rugi</span>
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-[2px] ${
                        chartTab === 'longShort' ? 'bg-accent-blue' : 'bg-perp-long'
                      }`}
                    />
                    <span>{chartTab === 'longShort' ? 'Eksposur Long' : 'Beli Spot'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-[2px] ${
                        chartTab === 'longShort' ? 'bg-[#4B4B5A]' : 'bg-accent-orange'
                      }`}
                    />
                    <span>{chartTab === 'longShort' ? 'Eksposur Short' : 'Jual Spot'}</span>
                  </span>
                </>
              )}
            </div>
            <span className="hidden sm:inline">
              Klik batang untuk membuka rincian {chartTab === 'pnlDist' ? 'wallet' : 'koin'}
            </span>
          </div>
        </NestedCard>

        {/* Right Card: EKSPOSUR KOIN TERBESAR */}
        <NestedCard
          microHeader="EKSPOSUR KOIN TERBESAR"
          icon={<Flame className="w-3.5 h-3.5" aria-hidden="true" />}
          headerRight={
            <button
              type="button"
              onClick={() => onNavigateToConsensus()}
              title="Buka halaman Konsensus Pasar"
              aria-label="Buka halaman Konsensus Pasar"
              className="w-6 h-6 rounded-full hover:bg-white/[0.06] flex items-center justify-center text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            >
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          }
          innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <div>
              <div className="text-[11.5px] text-text-muted">
                {consensus.perpCoins.length} koin perp aktif terpantau
              </div>
              <div
                className="mt-1 text-[26px] sm:text-[28px] leading-[32px] font-semibold tracking-[-0.025em] text-text-primary num-mono truncate"
                title={formatUsd(kpis.totalPerpExposureUsd, { hideBalances })}
              >
                {formatHeroDisplayUsd(kpis.totalPerpExposureUsd, { hideBalances })}
              </div>
              <div className="mt-1 text-[11.5px] num-mono">
                <span className="text-perp-long font-medium">{kpis.longPct.toFixed(0)}% Long</span>
                <span className="text-text-dim mx-1.5">·</span>
                <span className="text-perp-short font-medium">{kpis.shortPct.toFixed(0)}% Short</span>
              </div>
            </div>

            {topCoins.length === 0 ? (
              <div className="py-8 text-center text-[12px] text-text-muted">
                Belum ada posisi Perp terbuka.
              </div>
            ) : (
              <div className="space-y-2 sm:space-y-3 pt-1">
                {topCoins.map((coin, idx) => {
                  const pctOfTop =
                    maxCoinExposure > 1e-6
                      ? Math.max(8, (coin.totalExposureUsd / maxCoinExposure) * 100)
                      : 0;
                  const barColor = COIN_BAR_COLORS[idx] ?? COIN_BAR_COLORS[0];
                  return (
                    <button
                      key={coin.coin}
                      type="button"
                      onClick={() => onNavigateToConsensus(coin.coin)}
                      className="w-full min-h-[38px] sm:min-h-0 py-1 sm:py-0 flex items-center gap-3 group cursor-pointer text-left active:bg-white/[0.03] rounded-[6px]"
                    >
                      <span className="w-[54px] text-[12px] font-medium text-text-secondary group-hover:text-text-primary transition-colors truncate shrink-0">
                        {coin.ticker}
                      </span>
                      <div className="flex-1 h-[6px] rounded-full bg-[#24242C] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${pctOfTop}%`,
                            backgroundColor: barColor,
                          }}
                        />
                      </div>
                      <span className="w-[68px] text-right text-[12px] font-medium text-text-primary num-mono shrink-0">
                        {formatCompactUsd(coin.totalExposureUsd, { hideBalances })}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11.5px]">
            <span className="text-text-muted truncate">
              {topCoins[0] && kpis.totalPerpExposureUsd > 1e-6
                ? `${topCoins[0].ticker} menyumbang ${((topCoins[0].totalExposureUsd / kpis.totalPerpExposureUsd) * 100).toFixed(0)}% eksposur`
                : 'Belum ada eksposur dominan'}
            </span>
            <button
              type="button"
              onClick={() => onNavigateToConsensus()}
              className="text-text-secondary hover:text-text-primary underline decoration-white/25 hover:decoration-white/70 transition-colors cursor-pointer shrink-0 font-medium"
            >
              Lihat detail
            </button>
          </div>
        </NestedCard>
      </div>

      {/* =========================================================================
          ROW 3: FULL-WIDTH CLEAN TABLE (`TOP WHALE TERPANTAU`)
         ========================================================================= */}
      <NestedCard
        microHeader="TOP WHALE TERPANTAU"
        icon={<Trophy className="w-3.5 h-3.5" aria-hidden="true" />}
        headerRight={
          <div className="flex items-center gap-2">
            <div className="hidden sm:inline-flex items-center rounded-[7px] bg-surface-plot border border-border-default p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => onChangeSortBy('accountValue')}
                className={`px-2 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                  activeTableSort === 'accountValue'
                    ? 'bg-surface-elevated text-text-primary font-medium'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                Ekuitas
              </button>
              <button
                type="button"
                onClick={() => onChangeSortBy('uPnl')}
                className={`px-2 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                  activeTableSort === 'uPnl'
                    ? 'bg-surface-elevated text-text-primary font-medium'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                {pnlMeta.shortLabel}
              </button>
            </div>
            <button
              type="button"
              onClick={onNavigateToWallets}
              className="text-[11px] font-medium text-text-secondary hover:text-text-primary inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span>Lihat semua</span>
              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        }
        innerClassName="p-0 overflow-hidden"
      >
        {/* Desktop Spacious Table (md+) */}
        <div className="hidden md:block">
          <div className="px-5 py-2.5 border-b border-white/[0.06] grid grid-cols-[minmax(0,2fr)_minmax(118px,0.9fr)_minmax(156px,1.15fr)_minmax(150px,1.1fr)_minmax(124px,0.95fr)_24px] gap-4 text-[11px] font-medium text-text-muted">
            <span>Wallet</span>
            <span className="text-right">Ekuitas USD</span>
            <span>Margin &amp; Posisi</span>
            <span className="text-right">{pnlMeta.label}</span>
            <span>Porsi Ekuitas</span>
            <span className="sr-only">Detail</span>
          </div>

          <div className="divide-y divide-white/[0.05]">
            {topWhaleRows.map((row, idx) => {
              const { wallet, snapshot, pnlValueUsd } = row;
              const equity =
                snapshot && Number.isFinite(snapshot.accountValueUsd)
                  ? snapshot.accountValueUsd
                  : null;
              const marginUsed = getSnapshotMarginUsedUsd(snapshot);
              const posCount = snapshot?.positions.length ?? 0;
              const marginUtil =
                equity && equity > 1e-6 && marginUsed > 0
                  ? Math.min(100, (marginUsed / equity) * 100)
                  : 0;
              const equitySharePct =
                equity && kpis.totalEquityUsd > 1e-6
                  ? Math.min(100, (equity / kpis.totalEquityUsd) * 100)
                  : 0;
              const pnlRatioPct =
                pnlValueUsd !== null && equity && equity > 1e-6
                  ? (pnlValueUsd / equity) * 100
                  : null;
              const isMM = isMarketMakerWallet(wallet);
              const shareColor = SHARE_BAR_COLORS[idx % SHARE_BAR_COLORS.length];

              return (
                <button
                  key={wallet.address}
                  type="button"
                  onClick={() => onNavigateToWalletDetail(wallet.address)}
                  className="w-full px-5 h-[62px] grid grid-cols-[minmax(0,2fr)_minmax(118px,0.9fr)_minmax(156px,1.15fr)_minmax(150px,1.1fr)_minmax(124px,0.95fr)_24px] items-center gap-4 text-left hover:bg-white/[0.03] transition-colors cursor-pointer group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-[34px] h-[34px] rounded-[9px] bg-surface-elevated border border-white/[0.08] flex items-center justify-center text-[11px] font-semibold text-text-body num-mono shrink-0">
                      {getInitials(wallet.label, wallet.address)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {wallet.pinned ? (
                          <Star
                            className="w-3 h-3 text-risk-med fill-risk-med shrink-0"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span className="text-[13px] font-medium text-text-primary group-hover:text-white truncate">
                          {wallet.label}
                        </span>
                        {isMM ? (
                          <span className="px-1.5 py-0 rounded-[4px] bg-white/[0.06] text-[9.5px] font-medium text-text-muted shrink-0">
                            MM
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-text-muted num-mono truncate">
                        {shortenAddress(wallet.address, 6, 5)}
                      </div>
                    </div>
                  </div>

                  <div className="text-right min-w-0">
                    <div className="text-[13px] font-semibold text-text-primary num-mono truncate">
                      {equity !== null ? formatCompactUsd(equity, { hideBalances }) : '—'}
                    </div>
                    <div className="flex justify-end mt-0.5">
                      <StatusBadge
                        tone={badgeToneForWallet(snapshot?.statusBadge)}
                        className="text-[9.5px] px-1.5 py-0"
                      >
                        {snapshot?.statusBadge ?? 'IDLE'}
                      </StatusBadge>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="min-w-[68px]">
                      <div className="text-[12.5px] font-medium text-text-primary num-mono truncate">
                        {marginUsed > 0 ? formatCompactUsd(marginUsed, { hideBalances }) : '—'}
                      </div>
                      <div className="text-[10.5px] text-text-muted num-mono">
                        {posCount > 0 ? `${posCount} posisi` : 'Idle'}
                      </div>
                    </div>
                    <div className="flex-1 max-w-[68px] h-[5px] rounded-full bg-[#24242D] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          marginUtil >= 65
                            ? 'bg-perp-short'
                            : marginUtil >= 35
                              ? 'bg-accent-orange'
                              : 'bg-perp-long'
                        }`}
                        style={{ width: `${marginUsed > 0 ? Math.max(8, marginUtil) : 0}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 min-w-0 num-mono">
                    <span
                      className={`text-[13px] font-semibold truncate ${
                        pnlValueUsd === null
                          ? 'text-text-dim font-normal'
                          : pnlValueUsd > 1e-6
                            ? 'text-text-primary'
                            : pnlValueUsd < -1e-6
                              ? 'text-perp-short'
                              : 'text-text-muted'
                      }`}
                    >
                      {pnlValueUsd === null
                        ? '—'
                        : Math.abs(pnlValueUsd) > 1e-6
                          ? formatCompactUsd(pnlValueUsd, { signed: true, hideBalances })
                          : '$0'}
                    </span>
                    {pnlRatioPct !== null && Math.abs(pnlValueUsd ?? 0) > 1e-6 ? (
                      <span
                        className={`px-1.5 py-0.5 rounded-[5px] text-[10px] font-semibold shrink-0 ${
                          pnlRatioPct >= 0
                            ? 'bg-[rgba(52,211,153,0.14)] text-perp-long'
                            : 'bg-[rgba(248,113,113,0.14)] text-perp-short'
                        }`}
                      >
                        {pnlRatioPct >= 0 ? '+' : ''}
                        {Math.abs(pnlRatioPct) >= 100
                          ? pnlRatioPct.toFixed(0)
                          : pnlRatioPct.toFixed(1)}
                        %
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex-1 h-[5px] rounded-full bg-[#24242D] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${equitySharePct > 0 ? Math.max(6, equitySharePct) : 0}%`,
                          backgroundColor: shareColor,
                        }}
                      />
                    </div>
                    <span className="w-[40px] text-right text-[12px] font-medium text-text-body num-mono shrink-0">
                      {equitySharePct.toFixed(1)}%
                    </span>
                  </div>

                  <ChevronRight
                    className="w-4 h-4 text-text-dim group-hover:text-text-primary transition-colors justify-self-end"
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile Stacked Cards (< md, zero horizontal overflow at 390px) */}
        <div className="md:hidden divide-y divide-white/[0.06]">
          <div className="sm:hidden px-4 py-2.5 bg-surface-plot/50 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-text-muted">Urutkan berdasarkan</span>
            <div className="inline-flex items-center rounded-full bg-surface-input border border-border-default p-0.5">
              <button
                type="button"
                onClick={() => onChangeSortBy('accountValue')}
                className={`h-[30px] px-3 rounded-full text-[11.5px] transition-colors cursor-pointer ${
                  activeTableSort === 'accountValue'
                    ? 'bg-surface-elevated text-text-primary font-semibold'
                    : 'text-text-muted'
                }`}
              >
                Ekuitas
              </button>
              <button
                type="button"
                onClick={() => onChangeSortBy('uPnl')}
                className={`h-[30px] px-3 rounded-full text-[11.5px] transition-colors cursor-pointer ${
                  activeTableSort === 'uPnl'
                    ? 'bg-surface-elevated text-text-primary font-semibold'
                    : 'text-text-muted'
                }`}
              >
                {pnlMeta.shortLabel}
              </button>
            </div>
          </div>

          {topWhaleRows.map((row) => {
            const { wallet, snapshot, pnlValueUsd } = row;
            const equity =
              snapshot && Number.isFinite(snapshot.accountValueUsd)
                ? snapshot.accountValueUsd
                : null;
            const marginUsed = getSnapshotMarginUsedUsd(snapshot);
            const posCount = snapshot?.positions.length ?? 0;
            const equitySharePct =
              equity && kpis.totalEquityUsd > 1e-6
                ? Math.min(100, (equity / kpis.totalEquityUsd) * 100)
                : 0;

            return (
              <button
                key={`m:${wallet.address}`}
                type="button"
                onClick={() => onNavigateToWalletDetail(wallet.address)}
                className="w-full p-4 space-y-2.5 text-left active:bg-white/[0.03] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-[8px] bg-surface-elevated border border-white/[0.08] flex items-center justify-center text-[10.5px] font-semibold text-text-body num-mono shrink-0">
                      {getInitials(wallet.label, wallet.address)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {wallet.pinned ? (
                          <Star className="w-3 h-3 text-risk-med fill-risk-med shrink-0" />
                        ) : null}
                        <span className="text-[13px] font-semibold text-text-primary truncate">
                          {wallet.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-text-muted num-mono truncate">
                        {shortenAddress(wallet.address, 6, 4)}
                        {equitySharePct >= 0.1 ? ` · ${equitySharePct.toFixed(1)}%` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <StatusBadge
                      tone={badgeToneForWallet(snapshot?.statusBadge)}
                      className="text-[9.5px] px-1.5 py-0"
                    >
                      {snapshot?.statusBadge ?? 'IDLE'}
                    </StatusBadge>
                    <ChevronRight className="w-3.5 h-3.5 text-text-dim" aria-hidden="true" />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-[9px] bg-surface-plot border border-white/[0.05] px-3 py-2 num-mono">
                  <div className="min-w-0">
                    <div className="text-[9.5px] text-text-muted font-sans">Ekuitas</div>
                    <div className="text-[12px] font-semibold text-text-primary truncate">
                      {equity !== null ? formatCompactUsd(equity, { hideBalances }) : '—'}
                    </div>
                  </div>
                  <div className="min-w-0 text-center">
                    <div className="text-[9.5px] text-text-muted font-sans">
                      Margin ({posCount})
                    </div>
                    <div className="text-[12px] font-medium text-text-body truncate">
                      {marginUsed > 0 ? formatCompactUsd(marginUsed, { hideBalances }) : '—'}
                    </div>
                  </div>
                  <div className="min-w-0 text-right">
                    <div className="text-[9.5px] text-text-muted font-sans truncate">
                      {pnlMeta.shortLabel}
                    </div>
                    <div
                      className={`text-[12px] font-semibold truncate ${
                        pnlValueUsd === null
                          ? 'text-text-dim font-normal'
                          : pnlValueUsd > 1e-6
                            ? 'text-perp-long'
                            : pnlValueUsd < -1e-6
                              ? 'text-perp-short'
                              : 'text-text-muted'
                      }`}
                    >
                      {pnlValueUsd === null
                        ? '—'
                        : Math.abs(pnlValueUsd) > 1e-6
                          ? formatCompactUsd(pnlValueUsd, { signed: true, hideBalances })
                          : '$0'}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </NestedCard>
    </div>
  );
});
