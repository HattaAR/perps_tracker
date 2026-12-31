import { memo, useMemo, useState } from 'react';
import { Activity, ShieldAlert, ShieldOff, Star } from 'lucide-react';
import {
  isMarketMakerWallet,
  selectLiquidationRiskPositions,
  walletHasCategory,
  type ActivityFeedSortMode,
  type LiquidationRiskSortMode,
  type OverviewKpis,
  type SpotMetaLookup,
  type UnifiedActivityItem,
  type WalletCategory,
} from '../../domain';
import type {
  TrackerDatabase,
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { DetailTabId } from '../../hooks/useSingleWalletData';
import type { WalletSectionId } from '../../store/watchlistStore';
import { formatCompactUsd } from '../../utils/format';
import { OverviewLiqRiskTable } from '../overview/OverviewLiqRiskTable';
import { OverviewUnifiedFeed } from '../overview/OverviewUnifiedFeed';
import { InfoTooltip } from '../ui/Primitives';

export type ActivityRiskTab = 'feed' | 'risk';

export interface ActivityRiskPageProps {
  activeTab: ActivityRiskTab;
  onChangeTab: (tab: ActivityRiskTab) => void;
  wallets: readonly WatchlistWalletRecord[];
  categories: readonly WalletCategory[];
  selectedCategoryFilter: WalletSectionId;
  onChangeCategoryFilter: (sectionId: WalletSectionId) => void;
  feedSortBy: ActivityFeedSortMode;
  onChangeFeedSortBy: (sort: ActivityFeedSortMode) => void;
  liqRiskSortBy: LiquidationRiskSortMode;
  onChangeLiqRiskSortBy: (sort: LiquidationRiskSortMode) => void;
  snapshots: readonly WalletSnapshotRecord[];
  spotLookup: SpotMetaLookup | null;
  kpis: OverviewKpis;
  feedRefreshSignal: number;
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  whaleThresholdUsd?: number;
  defaultFeedMinNotionalUsd?: number;
  onToggleExcludeMarketMakers: () => void;
  onMonitorAddress?: (address: string) => void;
  onNavigateToWallet: (target: {
    address: string;
    tab?: DetailTabId;
    scrollToTransfers?: boolean;
  }) => void;
  db?: TrackerDatabase;
}

/**
 * Dedicated `Aktivitas & Risiko` Page:
 * - Dynamic wallet category selector (`Semua`, `Dibintangi`, + all user-created categories)
 *   applied consistently to both `Feed Aktivitas` and `Radar Likuidasi` (and Risk Pulse summary)
 * - Explicit persisted sort controls:
 *   - `Feed Aktivitas`: `Terbaru` | `Nominal USD Terbesar`
 *   - `Radar Likuidasi`: `Jarak Likuidasi Terdekat` | `Ukuran Posisi Terbesar`
 */
export const ActivityRiskPage = memo(function ActivityRiskPage({
  activeTab,
  onChangeTab,
  wallets,
  categories,
  selectedCategoryFilter,
  onChangeCategoryFilter,
  feedSortBy,
  onChangeFeedSortBy,
  liqRiskSortBy,
  onChangeLiqRiskSortBy,
  snapshots,
  spotLookup,
  kpis,
  feedRefreshSignal,
  excludeMarketMakers,
  hideBalances,
  whaleThresholdUsd = 10_000_000,
  defaultFeedMinNotionalUsd,
  onToggleExcludeMarketMakers,
  onMonitorAddress,
  onNavigateToWallet,
  db,
}: ActivityRiskPageProps) {
  const [includeMediumRisk, setIncludeMediumRisk] = useState(false);

  const categoryIdSet = useMemo(
    () => new Set(categories.map((c) => c.id)),
    [categories],
  );

  const resolvedCategoryFilter: WalletSectionId =
    selectedCategoryFilter === 'ALL' ||
    selectedCategoryFilter === 'PINNED' ||
    categoryIdSet.has(selectedCategoryFilter)
      ? selectedCategoryFilter
      : 'ALL';

  // Counts shown in category picker reflect current Tanpa MM toggle consistently
  const categoryCounts = useMemo(() => {
    const base = excludeMarketMakers
      ? wallets.filter((w) => !isMarketMakerWallet(w))
      : wallets;
    let pinned = 0;
    const byCategory = new Map<string, number>();
    for (const w of base) {
      if (w.pinned) pinned++;
      for (const id of w.categoryIds ?? []) {
        byCategory.set(id, (byCategory.get(id) ?? 0) + 1);
      }
    }
    return {
      all: base.length,
      pinned,
      byCategory,
    };
  }, [wallets, excludeMarketMakers]);

  // Wallets scoped by the selected category (applies to Risk Summary, Feed Aktivitas & Radar Likuidasi)
  const categoryScopedWallets = useMemo(() => {
    if (resolvedCategoryFilter === 'ALL') return wallets;
    if (resolvedCategoryFilter === 'PINNED') {
      return wallets.filter((w) => w.pinned);
    }
    return wallets.filter((w) => walletHasCategory(w, resolvedCategoryFilter));
  }, [wallets, resolvedCategoryFilter]);

  const riskSummary = useMemo(() => {
    const allRisk = selectLiquidationRiskPositions({
      wallets: categoryScopedWallets,
      snapshots,
      includeMediumRisk: true,
      excludeMarketMakers,
    });
    let high = 0;
    let med = 0;
    let highUsd = 0;
    let medUsd = 0;
    for (const r of allRisk) {
      if (r.risk === 'HIGH') {
        high++;
        highUsd += r.positionValueUsd;
      } else if (r.risk === 'MED') {
        med++;
        medUsd += r.positionValueUsd;
      }
    }
    return { high, med, highUsd, medUsd, total: allRisk.length };
  }, [categoryScopedWallets, snapshots, excludeMarketMakers]);

  const handleSelectActivity = (item: UnifiedActivityItem) => {
    if (item.kind === 'TRANSFER') {
      onNavigateToWallet({
        address: item.walletAddress,
        tab: 'perp',
        scrollToTransfers: true,
      });
      return;
    }
    if (item.kind === 'SPOT') {
      onNavigateToWallet({ address: item.walletAddress, tab: 'spot' });
      return;
    }
    onNavigateToWallet({ address: item.walletAddress, tab: 'perp' });
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* Page Title + Compact Interactive Risk & MM Pulse Ribbon */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-text-primary leading-tight">
              Aktivitas &amp; Risiko
            </h1>
            <p className="text-[12.5px] text-text-muted mt-0.5">
              Pantau transaksi besar, Flip arah, transfer dana hari ini (WIB), dan posisi mendekati
              likuidasi.
            </p>
          </div>
          <span className="text-[11px] text-text-muted num-mono">
            Fills {kpis.nonMmFillsSyncedCount}/{kpis.nonMmWalletCount} non-MM · Ledger{' '}
            {kpis.ledgerSyncedCount}/{wallets.length}
          </span>
        </div>

        <div className="rounded-[14px] bg-surface-panel border border-white/[0.075] grid grid-cols-2 sm:grid-cols-3 overflow-hidden">
          {/* Card 1: High Liquidation Risk + Total At-Risk USD */}
          <button
            type="button"
            onClick={() => onChangeTab('risk')}
            className="px-3.5 sm:px-4 py-3 text-left space-y-1 hover:bg-white/[0.03] transition-colors cursor-pointer border-r border-b sm:border-b-0 border-white/[0.06] min-w-0"
          >
            <div className="inline-flex items-center gap-1 text-[10.5px] font-medium text-text-muted">
              <span className="truncate">Risiko Tinggi (&lt;5%)</span>
              <span className="hidden sm:inline-flex">
                <InfoTooltip
                  label="Penjelasan Risiko Likuidasi Tinggi"
                  align="left"
                  content="Posisi Perp dengan jarak harga kurang dari 5% menuju titik likuidasi — sangat rentan terlikuidasi saat pergerakan tajam."
                />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-1.5 num-mono">
              <span
                className={`text-[16px] sm:text-[17px] font-semibold ${
                  riskSummary.high > 0 ? 'text-perp-short' : 'text-perp-long'
                }`}
              >
                {riskSummary.high} pos
              </span>
              {riskSummary.highUsd > 0 ? (
                <span className="text-[11px] sm:text-[11.5px] font-medium text-perp-short/90 truncate">
                  {formatCompactUsd(riskSummary.highUsd, { hideBalances })}
                </span>
              ) : null}
            </div>
          </button>

          {/* Card 2: Med Liquidation Risk */}
          <button
            type="button"
            onClick={() => {
              setIncludeMediumRisk(true);
              onChangeTab('risk');
            }}
            className="px-3.5 sm:px-4 py-3 text-left space-y-1 hover:bg-white/[0.03] transition-colors cursor-pointer border-b sm:border-b-0 sm:border-r border-white/[0.06] min-w-0"
          >
            <div className="text-[10.5px] font-medium text-text-muted truncate">
              Risiko Sedang (5–10%)
            </div>
            <div className="flex items-baseline justify-between gap-1.5 num-mono">
              <span
                className={`text-[16px] sm:text-[17px] font-semibold ${
                  riskSummary.med > 0 ? 'text-risk-med' : 'text-text-body'
                }`}
              >
                {riskSummary.med} pos
              </span>
              {riskSummary.medUsd > 0 ? (
                <span className="text-[11px] sm:text-[11.5px] font-medium text-risk-med/90 truncate">
                  {formatCompactUsd(riskSummary.medUsd, { hideBalances })}
                </span>
              ) : null}
            </div>
          </button>

          {/* Card 3: Genuine Interactive Market Maker Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={excludeMarketMakers}
            onClick={onToggleExcludeMarketMakers}
            className="col-span-2 sm:col-span-1 px-3.5 sm:px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors cursor-pointer min-h-[52px]"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-text-muted">
                <ShieldOff
                  className={`w-3 h-3 ${
                    excludeMarketMakers ? 'text-accent-blue' : 'text-text-muted'
                  }`}
                  aria-hidden="true"
                />
                <span>Filter Market Maker (MM)</span>
              </div>
              <div className="text-[13.5px] font-semibold text-text-primary truncate">
                {excludeMarketMakers ? 'Tanpa MM (Fokus Whale)' : 'Semua Wallet (+MM)'}
              </div>
            </div>
            <span
              aria-hidden="true"
              className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 ${
                excludeMarketMakers
                  ? 'bg-accent-blue'
                  : 'bg-surface-elevated border border-border-default'
              }`}
            >
              <span
                className={`block w-4 h-4 rounded-full transition-transform ${
                  excludeMarketMakers
                    ? 'translate-x-4 bg-white'
                    : 'translate-x-0 bg-text-secondary'
                }`}
              />
            </span>
          </button>
        </div>
      </div>

      {/* Main Feed / Liquidation Panel */}
      <section className="rounded-[18px] bg-surface-panel border border-white/[0.075] overflow-hidden min-w-0">
        {/* Compact Unified Header: Tab Switcher + Dynamic Wallet Category Picker */}
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.07] bg-surface-frame/70 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              role="tablist"
              aria-label="Tab Aktivitas dan Risiko"
              className="w-full sm:w-auto grid grid-cols-2 sm:inline-flex items-center gap-1 rounded-full bg-surface-input border border-border-default p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'feed'}
                onClick={() => onChangeTab('feed')}
                className={`h-[38px] sm:h-[32px] px-3.5 rounded-full text-[12px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  activeTab === 'feed'
                    ? 'bg-surface-elevated text-text-primary font-semibold'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                <Activity className="w-3.5 h-3.5 text-accent-blue" aria-hidden="true" />
                <span>Feed Aktivitas</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'risk'}
                onClick={() => onChangeTab('risk')}
                className={`h-[38px] sm:h-[32px] px-3.5 rounded-full text-[12px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  activeTab === 'risk'
                    ? 'bg-surface-elevated text-text-primary font-semibold'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5 text-perp-short" aria-hidden="true" />
                <span>Radar Likuidasi</span>
                {riskSummary.high > 0 ? (
                  <span className="px-1.5 rounded-full bg-perp-short text-white text-[10px] font-bold num-mono leading-[16px]">
                    {riskSummary.high}
                  </span>
                ) : null}
              </button>
            </div>

            <span className="text-[11px] text-text-muted hidden md:inline">
              Klik baris untuk langsung membuka Detail Wallet
            </span>
          </div>

          {/* Single-line Horizontal Wallet Category Filter (Unified Neutral Matte & Consistent Pill Scale) */}
          <div
            role="group"
            aria-label="Filter kategori wallet untuk Aktivitas dan Risiko"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            <span className="text-[11.5px] font-medium text-text-muted shrink-0 pr-0.5">
              Cakupan:
            </span>

            <button
              type="button"
              aria-pressed={resolvedCategoryFilter === 'ALL'}
              onClick={() => onChangeCategoryFilter('ALL')}
              className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                resolvedCategoryFilter === 'ALL'
                  ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                  : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
              }`}
            >
              <span>Semua</span>
              <span
                className={`text-[10.5px] num-mono ${
                  resolvedCategoryFilter === 'ALL'
                    ? 'text-[#0B0B0D]/70 font-semibold'
                    : 'text-text-muted'
                }`}
              >
                {categoryCounts.all}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={resolvedCategoryFilter === 'PINNED'}
              onClick={() => onChangeCategoryFilter('PINNED')}
              className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                resolvedCategoryFilter === 'PINNED'
                  ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                  : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
              }`}
            >
              <Star
                className={`w-3 h-3 shrink-0 ${
                  resolvedCategoryFilter === 'PINNED'
                    ? 'text-[#B45309] fill-[#B45309]'
                    : 'text-risk-med fill-risk-med'
                }`}
                aria-hidden="true"
              />
              <span>Dibintangi</span>
              <span
                className={`text-[10.5px] num-mono ${
                  resolvedCategoryFilter === 'PINNED'
                    ? 'text-[#0B0B0D]/70 font-semibold'
                    : 'text-text-muted'
                }`}
              >
                {categoryCounts.pinned}
              </span>
            </button>

            {categories.map((cat) => {
              const active = resolvedCategoryFilter === cat.id;
              const count = categoryCounts.byCategory.get(cat.id) ?? 0;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeCategoryFilter(cat.id)}
                  className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                      : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
                  }`}
                >
                  <span className="max-w-[140px] truncate">{cat.name}</span>
                  <span
                    className={`text-[10.5px] num-mono ${
                      active ? 'text-[#0B0B0D]/70 font-semibold' : 'text-text-muted'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {activeTab === 'feed' ? (
          <OverviewUnifiedFeed
            wallets={categoryScopedWallets}
            scopeKey={resolvedCategoryFilter}
            sortBy={feedSortBy}
            onChangeSortBy={onChangeFeedSortBy}
            snapshots={snapshots}
            spotLookup={spotLookup}
            refreshSignal={feedRefreshSignal}
            excludeMarketMakers={excludeMarketMakers}
            onToggleExcludeMarketMakers={onToggleExcludeMarketMakers}
            hideBalances={hideBalances}
            whaleThresholdUsd={whaleThresholdUsd}
            defaultMinNotionalUsd={defaultFeedMinNotionalUsd}
            onMonitorAddress={onMonitorAddress}
            onSelectActivity={handleSelectActivity}
            db={db}
          />
        ) : (
          <OverviewLiqRiskTable
            wallets={categoryScopedWallets}
            snapshots={snapshots}
            sortBy={liqRiskSortBy}
            onChangeSortBy={onChangeLiqRiskSortBy}
            excludeMarketMakers={excludeMarketMakers}
            hideBalances={hideBalances}
            includeMediumRisk={includeMediumRisk}
            onChangeIncludeMediumRisk={setIncludeMediumRisk}
            onSelectWalletPerp={(address) =>
              onNavigateToWallet({ address, tab: 'perp' })
            }
          />
        )}
      </section>
    </div>
  );
});
