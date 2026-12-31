import { memo, useMemo, useState } from 'react';
import { Activity, ShieldAlert, ShieldOff } from 'lucide-react';
import {
  selectLiquidationRiskPositions,
  type OverviewKpis,
  type SpotMetaLookup,
  type UnifiedActivityItem,
} from '../../domain';
import type {
  TrackerDatabase,
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { DetailTabId } from '../../hooks/useSingleWalletData';
import { formatCompactUsd } from '../../utils/format';
import { OverviewLiqRiskTable } from '../overview/OverviewLiqRiskTable';
import { OverviewUnifiedFeed } from '../overview/OverviewUnifiedFeed';
import { InfoTooltip } from '../ui/Primitives';

export type ActivityRiskTab = 'feed' | 'risk';

export interface ActivityRiskPageProps {
  activeTab: ActivityRiskTab;
  onChangeTab: (tab: ActivityRiskTab) => void;
  wallets: readonly WatchlistWalletRecord[];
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
 * - Card 1: High Risk count + Total At-Risk USD (`B1`) -> opens Liquidation Radar
 * - Card 2: Med Risk count + Total At-Risk USD -> opens Radar AND enables `Tampilkan Med` (`T10`)
 * - Card 3: Real interactive `Tanpa MM` switch card (`T10`, removes redundant toolbar button `T11`)
 */
export const ActivityRiskPage = memo(function ActivityRiskPage({
  activeTab,
  onChangeTab,
  wallets,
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

  const riskSummary = useMemo(() => {
    const allRisk = selectLiquidationRiskPositions({
      wallets,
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
  }, [wallets, snapshots, excludeMarketMakers]);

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
          {/* Card 1: High Liquidation Risk + Total At-Risk USD (`B1`) */}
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

          {/* Card 2: Med Liquidation Risk — automatically enables `Tampilkan Med` on click (`T10`) */}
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

          {/* Card 3: Genuine Interactive Market Maker Toggle (`T10`, `T11`) */}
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
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.07] bg-surface-frame/70 flex flex-wrap items-center justify-between gap-3">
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
              className={`h-[38px] sm:h-[30px] px-3.5 rounded-full text-[12px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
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
              className={`h-[38px] sm:h-[30px] px-3.5 rounded-full text-[12px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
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

          <span className="text-[11px] text-text-muted hidden sm:inline">
            Klik baris untuk langsung membuka Detail Wallet
          </span>
        </div>

        {activeTab === 'feed' ? (
          <OverviewUnifiedFeed
            wallets={wallets}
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
            wallets={wallets}
            snapshots={snapshots}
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
