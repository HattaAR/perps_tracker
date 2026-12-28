import { memo, useCallback, useMemo, useState } from 'react';
import { Activity, ChevronRight, Inbox, Plus } from 'lucide-react';
import {
  collectSpotTokenMidKeys,
  computeCoinConsensus,
  computeOverviewKpis,
  type SpotMetaLookup,
  type UnifiedActivityItem,
} from '../../domain';
import type {
  TrackerDatabase,
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { DetailTabId } from '../../hooks/useSingleWalletData';
import type { BackgroundSyncProgress } from '../../services/sweepEngine';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import { useSweepProgress } from '../../store/sweepProgressStore';
import { formatCompactUsd } from '../../utils/format';
import { Button, SearchInput, StatusBadge } from '../ui/Primitives';
import {
  CoinConsensusDrawer,
  type ConsensusDrawerTarget,
} from './CoinConsensusDrawer';
import { OverviewExposurePanel } from './OverviewExposurePanel';
import { OverviewLiqRiskTable } from './OverviewLiqRiskTable';
import { OverviewMarketConsensus } from './OverviewMarketConsensus';
import { OverviewTickerStrip } from './OverviewTickerStrip';
import { OverviewUnifiedFeed } from './OverviewUnifiedFeed';

export type OverviewBottomTab = 'feed' | 'risk' | 'consensus';

export interface OverviewNavigateTarget {
  address: string;
  tab?: DetailTabId;
  scrollToTransfers?: boolean;
}

interface OverviewPageProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  spotLookup: SpotMetaLookup | null;
  sweepProgress?: BackgroundSyncProgress;
  hideBalances: boolean;
  feedRefreshSignal: number;
  excludeMarketMakers: boolean;
  activeBottomTab: OverviewBottomTab;
  onChangeBottomTab: (tab: OverviewBottomTab) => void;
  onToggleExcludeMarketMakers: () => void;
  onNavigateToWallet: (target: OverviewNavigateTarget) => void;
  onOpenAddModal: () => void;
  onLoadSeedWallets: () => void;
  db?: TrackerDatabase;
}

/**
 * Unified 3-Row Overview Left Column (`~72%` desktop width) inside welded Bento Grid:
 * - Row 1: 4-Col Ticker Strip (`Perp Long | Perp Short | Net Spot Flow | Realized PnL`)
 * - Row 2: 35% : 65% Asymmetric Split (`Konsensus Market` | `Eksposur & Sentimen Watchlist`)
 * - Row 3: Full-Width Main Tabbed Table (`Feed Aktivitas | Risiko Likuidasi | Semua Konsensus`)
 * Subscribes granularly via `useLiveMidsForCoins(..., 1_000)` ONLY to coins actually held.
 */
export const OverviewPage = memo(function OverviewPage({
  wallets,
  snapshots,
  spotLookup,
  sweepProgress: sweepProgressProp,
  hideBalances,
  feedRefreshSignal,
  excludeMarketMakers,
  activeBottomTab,
  onChangeBottomTab,
  onToggleExcludeMarketMakers,
  onNavigateToWallet,
  onOpenAddModal,
  onLoadSeedWallets,
  db,
}: OverviewPageProps) {
  const [drawerTarget, setDrawerTarget] = useState<ConsensusDrawerTarget | null>(null);
  const [consensusSearch, setConsensusSearch] = useState('');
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

  const consensus = useMemo(
    () =>
      computeCoinConsensus({
        wallets,
        snapshots,
        excludeMarketMakers,
        liveMids,
      }),
    [wallets, snapshots, excludeMarketMakers, liveMids],
  );

  const totalCount = wallets.length;
  const nonMmTotal = kpis.nonMmWalletCount;
  const posSyncedCount = Math.min(
    totalCount,
    sweepProgress.running ? sweepProgress.positionsSynced : kpis.positionsSyncedCount,
  );
  const fillsNonMmSyncedCount = Math.min(
    nonMmTotal,
    sweepProgress.running
      ? (sweepProgress.nonMmFillsSynced ?? Math.min(nonMmTotal, sweepProgress.fillsSynced))
      : kpis.nonMmFillsSyncedCount,
  );
  const ledgerSyncedCount = Math.min(
    totalCount,
    sweepProgress.running ? sweepProgress.ledgerSynced : kpis.ledgerSyncedCount,
  );

  const isPositionsProvisional =
    totalCount > 0 && (sweepProgress.running || posSyncedCount < totalCount);
  const isFillsProvisional =
    nonMmTotal > 0 && (sweepProgress.running || fillsNonMmSyncedCount < nonMmTotal);

  const handleSelectActivity = useCallback(
    (item: UnifiedActivityItem) => {
      if (item.kind === 'TRANSFER') {
        onNavigateToWallet({
          address: item.walletAddress,
          tab: 'perp',
          scrollToTransfers: true,
        });
        return;
      }
      if (item.kind === 'SPOT') {
        onNavigateToWallet({
          address: item.walletAddress,
          tab: 'spot',
        });
        return;
      }
      onNavigateToWallet({
        address: item.walletAddress,
        tab: 'perp',
      });
    },
    [onNavigateToWallet],
  );

  const filteredConsensusPerp = useMemo(() => {
    const q = consensusSearch.trim().toLowerCase();
    if (!q) return consensus.perpCoins;
    return consensus.perpCoins.filter(
      (c) =>
        c.ticker.toLowerCase().includes(q) ||
        (c.hip3Badge?.toLowerCase().includes(q) ?? false),
    );
  }, [consensus.perpCoins, consensusSearch]);

  const filteredConsensusSpot = useMemo(() => {
    const q = consensusSearch.trim().toLowerCase();
    if (!q) return consensus.spotTokens;
    return consensus.spotTokens.filter((s) => s.symbol.toLowerCase().includes(q));
  }, [consensus.spotTokens, consensusSearch]);

  if (wallets.length === 0) {
    return (
      <div className="px-6 py-20 text-center space-y-4">
        <div className="w-11 h-11 rounded-[8px] bg-surface-elevated border border-border-default mx-auto flex items-center justify-center text-text-muted">
          <Inbox className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-[17px] font-semibold text-text-primary">
            Belum Ada Wallet di Watchlist
          </h1>
          <p className="text-[12.5px] text-text-secondary max-w-[440px] mx-auto">
            Tempel alamat 0x... melalui Smart Paste, atau muat 22 alamat uji nyata Hyperliquid
            untuk mulai memantau ringkasan Overview.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button variant="primary" size="md" onClick={onOpenAddModal}>
            <Plus className="w-4 h-4" />
            <span>Tambah Wallet (Smart Paste)</span>
          </Button>
          <Button variant="secondary" size="md" onClick={onLoadSeedWallets}>
            <span>Muat Contoh Wallet Uji (22)</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col divide-y divide-white/[0.08] min-w-0">
      {/* ROW 1: 4-Column Welded Ticker Strip */}
      <OverviewTickerStrip
        kpis={kpis}
        isPositionsProvisional={isPositionsProvisional}
        isFillsProvisional={isFillsProvisional}
        hideBalances={hideBalances}
      />

      {/* ROW 2: Asymmetric Split 35% : 65% */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,35fr)_minmax(0,65fr)] divide-y xl:divide-y-0 xl:divide-x divide-white/[0.08]">
        <OverviewMarketConsensus
          consensus={consensus}
          hideBalances={hideBalances}
          onSelectPerpCoin={(coin) => setDrawerTarget({ kind: 'perp', coin })}
          onSelectSpotToken={(symbol) => setDrawerTarget({ kind: 'spot', symbol })}
          onViewAllConsensus={() => onChangeBottomTab('consensus')}
        />

        <OverviewExposurePanel
          kpis={kpis}
          consensus={consensus}
          posSyncedCount={posSyncedCount}
          fillsNonMmSyncedCount={fillsNonMmSyncedCount}
          ledgerSyncedCount={ledgerSyncedCount}
          hideBalances={hideBalances}
          onSelectPerpCoin={(coin) => setDrawerTarget({ kind: 'perp', coin })}
          onSelectSpotToken={(symbol) => setDrawerTarget({ kind: 'spot', symbol })}
        />
      </div>

      {/* ROW 3: Full-Width Main Tabbed Table Panel */}
      <section
        id="overview-main-panel"
        aria-label="Panel Data Utama Overview"
        className="flex flex-col min-w-0"
      >
        {/* Inline Header with Icon + Title + Tabs */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-8 h-8 rounded-[7px] bg-surface-elevated border border-border-default flex items-center justify-center text-text-secondary shrink-0">
              <Activity className="w-4 h-4 text-accent-brand" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[14.5px] font-semibold text-text-primary leading-tight">
                {activeBottomTab === 'feed'
                  ? 'Feed Aktivitas Terpadu'
                  : activeBottomTab === 'risk'
                    ? 'Risiko Likuidasi Lintas Wallet'
                    : 'Semua Konsensus Market'}
              </h2>
              <p className="text-[11px] text-text-muted truncate">
                {activeBottomTab === 'feed'
                  ? 'Transaksi Perp, Spot & Transfer Hari Ini (WIB)'
                  : activeBottomTab === 'risk'
                    ? 'Posisi mendekati harga likuidasi (klik untuk detail)'
                    : `${consensus.perpCoins.length} koin Perp · ${consensus.spotTokens.length} token Spot non-stablecoin`}
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Tab Data Overview"
            className="w-full sm:w-auto flex items-center gap-1 rounded-[7px] bg-surface-input border border-border-default p-0.5 overflow-x-auto no-scrollbar max-w-full"
          >
            {(
              [
                { id: 'feed', label: 'Feed Aktivitas', badge: null },
                {
                  id: 'risk',
                  label: 'Risiko Likuidasi',
                  badge: kpis.highLiqRiskPositionCount > 0 ? kpis.highLiqRiskPositionCount : null,
                },
                { id: 'consensus', label: 'Semua Konsensus', badge: null },
              ] as const
            ).map((tab) => {
              const active = activeBottomTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeBottomTab(tab.id)}
                  className={`flex-1 sm:flex-initial justify-center h-[36px] sm:h-[28px] px-2.5 sm:px-3 rounded-[5px] text-[11.5px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-surface-elevated text-text-primary font-semibold border border-border-default'
                      : 'text-text-muted hover:text-text-primary border border-transparent'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.badge !== null ? (
                    <span className="px-1.5 py-0 rounded-full bg-[rgba(229,83,83,0.16)] text-perp-short text-[10px] font-semibold num-mono">
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Body */}
        {activeBottomTab === 'feed' ? (
          <OverviewUnifiedFeed
            wallets={wallets}
            spotLookup={spotLookup}
            refreshSignal={feedRefreshSignal}
            excludeMarketMakers={excludeMarketMakers}
            onToggleExcludeMarketMakers={onToggleExcludeMarketMakers}
            hideBalances={hideBalances}
            onSelectActivity={handleSelectActivity}
            db={db}
          />
        ) : activeBottomTab === 'risk' ? (
          <OverviewLiqRiskTable
            wallets={wallets}
            snapshots={snapshots}
            excludeMarketMakers={excludeMarketMakers}
            hideBalances={hideBalances}
            onSelectWalletPerp={(address) =>
              onNavigateToWallet({ address, tab: 'perp' })
            }
          />
        ) : (
          <div aria-label="Semua Konsensus Perp dan Spot">
            <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
              <SearchInput
                value={consensusSearch}
                onValueChange={setConsensusSearch}
                placeholder="Cari ticker koin atau token..."
                aria-label="Cari koin konsensus"
                size="xs"
                containerClassName="w-full sm:w-[240px]"
              />
              <span className="text-[11px] text-text-muted num-mono">
                {consensus.includedWalletCount} wallet
                {consensus.excludedMarketMakerCount > 0
                  ? ` · ${consensus.excludedMarketMakerCount} MM dikecualikan`
                  : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
              {/* All Perp Coins */}
              <div className="min-w-0">
                <div className="px-4 sm:px-5 py-2 bg-surface-plot/70 border-b border-white/[0.06] flex items-center justify-between text-[10.5px] font-medium text-text-muted">
                  <span>Perp · Long vs Short ({filteredConsensusPerp.length})</span>
                  <span>Total Eksposur</span>
                </div>
                {filteredConsensusPerp.length === 0 ? (
                  <div className="py-10 text-center text-[12px] text-text-muted">
                    Tidak ada koin Perp yang cocok.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {filteredConsensusPerp.map((item) => (
                      <button
                        key={item.coin}
                        type="button"
                        onClick={() => setDrawerTarget({ kind: 'perp', coin: item.coin })}
                        className="w-full px-4 sm:px-5 py-3 text-left hover:bg-white/[0.025] transition-colors cursor-pointer group flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[13px] font-semibold text-text-primary">
                              {item.ticker}
                            </span>
                            {item.hip3Badge ? (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9.5px] font-semibold">
                                {item.hip3Badge}
                              </span>
                            ) : null}
                            <StatusBadge
                              tone={
                                item.biasDirection === 'LONG'
                                  ? 'long'
                                  : item.biasDirection === 'SHORT'
                                    ? 'short'
                                    : 'neutral'
                              }
                              className="text-[9.5px] px-1.5 py-0"
                            >
                              {item.biasDirection}
                            </StatusBadge>
                            <span className="text-[10.5px] text-text-muted num-mono">
                              {item.longWalletCount}L · {item.shortWalletCount}S
                            </span>
                          </div>
                          <div className="h-[5px] max-w-[200px] rounded-full bg-surface-elevated overflow-hidden flex gap-[1px]">
                            <div
                              className="h-full bg-perp-long"
                              style={{ width: `${item.longPct}%` }}
                            />
                            <div
                              className="h-full bg-perp-short"
                              style={{ width: `${item.shortPct}%` }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 num-mono text-right">
                          <div>
                            <div className="text-[13px] font-semibold text-text-primary">
                              {formatCompactUsd(item.totalExposureUsd, { hideBalances })}
                            </div>
                            <div className="text-[10.5px] text-text-muted">
                              <span className="text-perp-long">{item.longPct.toFixed(0)}%</span>/
                              <span className="text-perp-short">{item.shortPct.toFixed(0)}%</span>
                            </div>
                          </div>
                          <ChevronRight className="w-3.5 h-3.5 text-text-dim group-hover:text-accent-brand transition-colors" />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* All Spot Non-Stablecoin Tokens */}
              <div className="min-w-0">
                <div className="px-4 sm:px-5 py-2 bg-surface-plot/70 border-b border-white/[0.06] flex items-center justify-between text-[10.5px] font-medium text-text-muted">
                  <span>Spot Non-Stablecoin · WIB ({filteredConsensusSpot.length})</span>
                  <span>Net Flow</span>
                </div>
                {filteredConsensusSpot.length === 0 ? (
                  <div className="py-10 text-center text-[12px] text-text-muted">
                    Tidak ada arus Spot non-stablecoin yang cocok hari ini.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {filteredConsensusSpot.map((tok) => {
                      const isAcc = tok.netFlowUsd > 1e-6;
                      const isDist = tok.netFlowUsd < -1e-6;
                      return (
                        <button
                          key={tok.symbol}
                          type="button"
                          onClick={() => setDrawerTarget({ kind: 'spot', symbol: tok.symbol })}
                          className="w-full px-4 sm:px-5 py-3 text-left hover:bg-white/[0.025] transition-colors cursor-pointer group flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[13px] font-semibold text-text-primary">
                                {tok.symbol}
                              </span>
                              <StatusBadge
                                tone={isAcc ? 'spotBuy' : isDist ? 'spotSell' : 'neutral'}
                                className="text-[9.5px] px-1.5 py-0"
                              >
                                {isAcc ? '+ Akumulasi' : isDist ? '- Distribusi' : 'Netral'}
                              </StatusBadge>
                            </div>
                            <div className="text-[10.5px] text-text-muted num-mono mt-0.5">
                              {tok.totalWalletCount} wallet ({tok.buyerWalletCount} beli ·{' '}
                              {tok.sellerWalletCount} jual)
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 num-mono text-right">
                            <div>
                              <div
                                className={`text-[13px] font-semibold ${
                                  isAcc
                                    ? 'text-spot-buy'
                                    : isDist
                                      ? 'text-spot-sell'
                                      : 'text-text-secondary'
                                }`}
                              >
                                {formatCompactUsd(tok.netFlowUsd, {
                                  signed: true,
                                  hideBalances,
                                })}
                              </div>
                              <div className="text-[10.5px] text-text-muted">
                                B {formatCompactUsd(tok.buyUsd, { hideBalances })} · J{' '}
                                {formatCompactUsd(tok.sellUsd, { hideBalances })}
                              </div>
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-text-dim group-hover:text-accent-brand transition-colors" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Zero-API Slide-Over Drawer for Coin Consensus */}
      <CoinConsensusDrawer
        target={drawerTarget}
        wallets={wallets}
        snapshots={snapshots}
        excludeMarketMakers={excludeMarketMakers}
        hideBalances={hideBalances}
        onClose={() => setDrawerTarget(null)}
        onSelectWallet={(address, tab) => onNavigateToWallet({ address, tab })}
      />
    </div>
  );
});
