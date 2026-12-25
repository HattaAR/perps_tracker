import { memo, useCallback, useState } from 'react';
import type { SpotMetaLookup, UnifiedActivityItem } from '../../domain';
import type {
  TrackerDatabase,
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type {
  BackgroundSyncProgress,
  SweepIntervalMode,
} from '../../services/sweepEngine';
import type { WsConnectionStatus } from '../../services/wsManager';
import type { DetailTabId } from '../../hooks/useSingleWalletData';
import {
  CoinConsensusDrawer,
  type ConsensusDrawerTarget,
} from './CoinConsensusDrawer';
import { OverviewCoinConsensus } from './OverviewCoinConsensus';
import { OverviewKpiStrip } from './OverviewKpiStrip';
import { OverviewLiqRiskTable } from './OverviewLiqRiskTable';
import { OverviewUnifiedFeed } from './OverviewUnifiedFeed';

export interface OverviewNavigateTarget {
  address: string;
  tab?: DetailTabId;
  scrollToTransfers?: boolean;
}

interface OverviewPageProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  spotLookup: SpotMetaLookup | null;
  /** Optional override (primarily for tests); omitted in live app so OverviewKpiStrip reads `sweepProgressStore`. */
  sweepProgress?: BackgroundSyncProgress;
  sweepIntervalMode?: SweepIntervalMode;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  hideBalances: boolean;
  feedRefreshSignal: number;
  /** Optional controlled state so Sidebar high-liq indicator stays 1:1 synced with Overview. */
  excludeMarketMakers?: boolean;
  onToggleExcludeMarketMakers?: () => void;
  onToggleHideBalances: () => void;
  onChangeSweepIntervalMode?: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onNavigateToWallet: (target: OverviewNavigateTarget) => void;
  onOpenAddModal: () => void;
  onLoadSeedWallets: () => void;
  db?: TrackerDatabase;
}

/**
 * Default landing page (`Overview` v1 — 100% Dark Mode Nixtio aesthetic):
 * 1. Combined KPI Strip + Moved Watchlist Aggregation Bar
 * 2. Coin Consensus (Perp & Spot Non-Stablecoin) with `Kecualikan Market Maker (MM)`
 * 3. Cross-Wallet Liquidation Risk Table (`High < 5%`, optional `Med 5%–10%`)
 * 4. Single Unified Activity Feed Today (WIB) with type/min-notional/MM filters & pagination
 */
export const OverviewPage = memo(function OverviewPage({
  wallets,
  snapshots,
  spotLookup,
  sweepProgress,
  sweepIntervalMode = '2m',
  isLeader,
  wsStatus,
  hideBalances,
  feedRefreshSignal,
  excludeMarketMakers: controlledExcludeMM,
  onToggleExcludeMarketMakers: controlledToggleMM,
  onToggleHideBalances,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
  onNavigateToWallet,
  onOpenAddModal,
  onLoadSeedWallets,
  db,
}: OverviewPageProps) {
  // Default `true` so directional sentiment & feed start clean from MM hedging; toggleable with 1 click
  const [internalExcludeMM, setInternalExcludeMM] = useState(true);
  const excludeMarketMakers = controlledExcludeMM ?? internalExcludeMM;
  const [drawerTarget, setDrawerTarget] = useState<ConsensusDrawerTarget | null>(null);

  const handleToggleMM = useCallback(() => {
    if (controlledToggleMM) {
      controlledToggleMM();
    } else {
      setInternalExcludeMM((prev) => !prev);
    }
  }, [controlledToggleMM]);

  const handleJumpToLiqRisk = useCallback(() => {
    const el = document.getElementById('overview-liq-risk');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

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

  if (wallets.length === 0) {
    return (
      <section className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-8 py-16 text-center space-y-4">
        <div className="w-11 h-11 rounded-full bg-[#161B22] border border-white/[0.07] mx-auto flex items-center justify-center text-[18px] text-[#6E7785]">
          ∅
        </div>
        <div className="space-y-1.5">
          <h1 className="text-[16px] font-semibold text-[#F5F7FA]">
            Belum Ada Wallet di Watchlist
          </h1>
          <p className="text-[12.5px] text-[#6E7785] max-w-[440px] mx-auto">
            Tempel satu atau banyak alamat 0x... melalui Smart Paste, atau muat 22 alamat uji
            nyata Hyperliquid untuk mulai memantau ringkasan Overview.
          </p>
        </div>
        <div className="flex items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={onOpenAddModal}
            className="h-[36px] px-4 rounded-[9px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.09] inline-flex items-center gap-2 text-[12.5px] font-semibold text-[#F5F7FA] transition-colors cursor-pointer"
          >
            <span className="text-[#D4F63D] font-bold text-[15px]">+</span>
            <span>Tambah Wallet (Smart Paste)</span>
          </button>
          <button
            type="button"
            onClick={onLoadSeedWallets}
            className="h-[36px] px-4 rounded-[9px] hover:bg-white/[0.04] text-[12.5px] font-medium text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer"
          >
            Muat Contoh Wallet Uji (22)
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Block 1: Combined KPI Strip + Moved Aggregation Bar (Synced with excludeMarketMakers) */}
      <OverviewKpiStrip
        wallets={wallets}
        snapshots={snapshots}
        spotLookup={spotLookup}
        sweepProgress={sweepProgress}
        sweepIntervalMode={sweepIntervalMode}
        excludeMarketMakers={excludeMarketMakers}
        isLeader={isLeader}
        wsStatus={wsStatus}
        hideBalances={hideBalances}
        onToggleHideBalances={onToggleHideBalances}
        onChangeSweepIntervalMode={onChangeSweepIntervalMode}
        onRefreshAll={onRefreshAll}
        onCancelSweep={onCancelSweep}
        onJumpToLiqRisk={handleJumpToLiqRisk}
      />

      {/* Block 2: Perp & Spot Non-Stablecoin Coin Consensus + Exclude MM Toggle + Interactive Drawer */}
      <OverviewCoinConsensus
        wallets={wallets}
        snapshots={snapshots}
        excludeMarketMakers={excludeMarketMakers}
        onToggleExcludeMarketMakers={handleToggleMM}
        hideBalances={hideBalances}
        onSelectPerpCoin={(coin) => setDrawerTarget({ kind: 'perp', coin })}
        onSelectSpotToken={(symbol) => setDrawerTarget({ kind: 'spot', symbol })}
      />

      {/* Block 3: Cross-Wallet Liquidation Risk Table (High < 5%, optional Med 5%–10%) */}
      <OverviewLiqRiskTable
        wallets={wallets}
        snapshots={snapshots}
        excludeMarketMakers={excludeMarketMakers}
        hideBalances={hideBalances}
        onSelectWalletPerp={(address) =>
          onNavigateToWallet({ address, tab: 'perp' })
        }
      />

      {/* Block 4: Unified Activity Feed Today (WIB) */}
      <OverviewUnifiedFeed
        wallets={wallets}
        spotLookup={spotLookup}
        refreshSignal={feedRefreshSignal}
        excludeMarketMakers={excludeMarketMakers}
        onToggleExcludeMarketMakers={handleToggleMM}
        hideBalances={hideBalances}
        onSelectActivity={handleSelectActivity}
        db={db}
      />

      {/* Zero-API Slide-Over Drawer for Perp & Spot Coin Consensus */}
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
