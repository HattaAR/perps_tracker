import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Inbox, Plus } from 'lucide-react';
import {
  buildSpotMetaLookup,
  computeOverviewKpis,
  type RealizedPnlScope,
  type WatchlistFilterMode,
  type WatchlistSortMode,
} from './domain';
import type { SpotMeta } from './schemas/hyperliquidApi';
import {
  pruneStaleDailyData,
  trackerDb,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from './db/trackerDb';
import {
  createSeedWatchlistRecords,
  useWatchlistStore,
} from './store/watchlistStore';
import type { WatchlistImportMode } from './services/watchlistBackup';
import type { SweepIntervalMode } from './services/sweepEngine';
import { MAX_WS_USER_FILLS_SUBSCRIPTIONS } from './services/wsManager';
import {
  AppTopBar,
  MobileBottomNav,
  type AppActiveView,
  type TopNavSection,
} from './components/layout/AppTopBar';
import { WatchlistRightRail } from './components/layout/WatchlistRightRail';
import {
  OverviewPage,
  type OverviewBottomTab,
  type OverviewNavigateTarget,
} from './components/overview/OverviewPage';
import { WalletHeader } from './components/wallet/WalletHeader';
import { KpiStrip } from './components/wallet/KpiStrip';
import { PnlChart } from './components/wallet/PnlChart';
import {
  WalletDetailTabs,
  type WalletPanelTabId,
} from './components/tabs/WalletDetailTabs';
import {
  FillsCapWarningBanner,
  FriendlyErrorBanner,
  PassiveModeBanner,
  WalletIdleEmptyState,
  WalletLoadingSkeleton,
} from './components/states/WalletStates';
import { AddWalletSmartPasteModal } from './components/modals/AddWalletSmartPasteModal';
import { EditWalletModal } from './components/modals/EditWalletModal';
import { BackupJsonModal } from './components/modals/BackupJsonModal';
import { Button } from './components/ui/Primitives';
import {
  ToastContainer,
  type ToastItem,
} from './components/ui/ToastContainer';
import { useRealtimeEngine } from './hooks/useRealtimeEngine';
import {
  useSingleWalletData,
  type DetailTabId,
  type PortfolioPeriodKey,
  type PortfolioScope,
} from './hooks/useSingleWalletData';
import { useThrottledValue } from './hooks/useThrottledValue';
import { shortenAddress } from './utils/format';

const MAX_PINNED_LIVE_WS = MAX_WS_USER_FILLS_SUBSCRIPTIONS - 1;

export function App() {
  const wallets = useWatchlistStore((s) => s.wallets);
  const selectedAddress = useWatchlistStore((s) => s.selectedAddress);
  const uiPrefs = useWatchlistStore((s) => s.uiPrefs);
  const selectAddress = useWatchlistStore((s) => s.selectAddress);
  const addWallets = useWatchlistStore((s) => s.addWallets);
  const updateWallet = useWatchlistStore((s) => s.updateWallet);
  const removeWallet = useWatchlistStore((s) => s.removeWallet);
  const togglePin = useWatchlistStore((s) => s.togglePin);
  const setUiPrefs = useWatchlistStore((s) => s.setUiPrefs);
  const exportJson = useWatchlistStore((s) => s.exportJson);
  const importJson = useWatchlistStore((s) => s.importJson);
  const hydrateFromDb = useWatchlistStore((s) => s.hydrateFromDb);
  const syncWalletsFromExternal = useWatchlistStore((s) => s.syncWalletsFromExternal);

  const [activeView, setActiveView] = useState<AppActiveView>('overview');
  const [topNavSection, setTopNavSection] = useState<TopNavSection>('overview');
  const [overviewBottomTab, setOverviewBottomTab] = useState<OverviewBottomTab>('feed');
  const [activePanelTab, setActivePanelTab] = useState<WalletPanelTabId>('perp');
  const [pendingScrollToTransfers, setPendingScrollToTransfers] = useState(false);
  const [realizedScope, setRealizedScope] = useState<RealizedPnlScope>('ALL');
  const [portfolioScope, setPortfolioScope] = useState<PortfolioScope>('ALL');
  const [excludeMarketMakers, setExcludeMarketMakers] = useState(true);
  const [feedRefreshSignal, setFeedRefreshSignal] = useState(0);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<WatchlistWalletRecord | null>(null);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const dbHydratedRef = useRef(false);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
    toastTimersRef.current.set(id, timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Hydrate watchlist from Dexie & run WIB auto-pruning on mount
  useEffect(() => {
    let active = true;
    void (async () => {
      await pruneStaleDailyData(undefined, trackerDb).catch(() => {});
      await hydrateFromDb(trackerDb).catch(() => {});
      if (active) {
        dbHydratedRef.current = true;
      }
    })();
    return () => {
      active = false;
    };
  }, [hydrateFromDb]);

  // Cross-tab live sync for `wallets` table
  const liveDbWallets = useLiveQuery(
    () => trackerDb.wallets.orderBy('sortOrder').toArray(),
    [],
    undefined,
  );

  useEffect(() => {
    if (!dbHydratedRef.current || !liveDbWallets) return;
    syncWalletsFromExternal(liveDbWallets);
  }, [liveDbWallets, syncWalletsFromExternal]);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== 'hl-tracker-watchlist-v1') return;
      void trackerDb.wallets
        .orderBy('sortOrder')
        .toArray()
        .then((records) => {
          syncWalletsFromExternal(records);
        })
        .catch(() => {});
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [syncWalletsFromExternal]);

  // Live Dexie snapshot query throttled at 500ms (NEVER scans raw `fillsToday`)
  const rawLiveSnapshots = useLiveQuery(() => trackerDb.walletSnapshots.toArray(), [], []);
  const liveSnapshots = useThrottledValue(rawLiveSnapshots, 500);

  const snapshotsByAddress = useMemo(() => {
    const map = new Map<string, WalletSnapshotRecord>();
    for (const snap of liveSnapshots) {
      map.set(snap.address.toLowerCase(), snap);
    }
    return map;
  }, [liveSnapshots]);

  const overviewSnapshotSummary = useMemo(
    () =>
      computeOverviewKpis({
        wallets,
        snapshots: liveSnapshots,
        excludeMarketMakers,
      }),
    [wallets, liveSnapshots, excludeMarketMakers],
  );

  const activeWalletRecord = useMemo(
    () => wallets.find((w) => w.address === selectedAddress) ?? null,
    [wallets, selectedAddress],
  );

  const existingAddresses = useMemo(() => wallets.map((w) => w.address), [wallets]);
  const totalPinnedCount = useMemo(
    () => wallets.filter((w) => w.pinned).length,
    [wallets],
  );

  const effectiveAddress = selectedAddress ?? wallets[0]?.address ?? null;
  const activeWalletAddressForEngine = activeView === 'wallet' ? effectiveAddress : null;

  const activeHip3DexsFromSnapshot = useMemo(() => {
    if (!activeWalletAddressForEngine) return [] as string[];
    const snap = snapshotsByAddress.get(activeWalletAddressForEngine);
    return snap?.activeHip3Dexs.map((d) => d.dex) ?? [];
  }, [activeWalletAddressForEngine, snapshotsByAddress]);

  const handleLeaderChange = useCallback(
    (nextRole: 'leader' | 'passive') => {
      if (nextRole === 'passive') {
        pushToast({
          tone: 'warning',
          title: 'Tab beralih ke Mode Pasif',
          description: 'Tab lain mengambil alih sinkronisasi API & WebSocket.',
        });
      }
    },
    [pushToast],
  );

  const cachedSpotMetaRecord = useLiveQuery(
    () => trackerDb.metaCache.get('spotMeta'),
    [],
    undefined,
  );
  const cachedSpotLookup = useMemo(
    () =>
      cachedSpotMetaRecord?.data
        ? buildSpotMetaLookup(cachedSpotMetaRecord.data as SpotMeta)
        : null,
    [cachedSpotMetaRecord],
  );

  const sweepIntervalMode: SweepIntervalMode = uiPrefs.sweepIntervalMode ?? '2m';

  // Realtime Engine: Single-Tab Lock + Sweep Worker + WS + Visibility Auto-Pause
  // NEVER subscribes to `liveMidsStore` or `sweepProgressStore` so App stays isolated.
  const realtime = useRealtimeEngine({
    wallets,
    activeAddress: activeWalletAddressForEngine,
    activeHip3Dexs: activeHip3DexsFromSnapshot,
    spotLookup: cachedSpotLookup,
    sweepIntervalMode,
    onLeaderChange: handleLeaderChange,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFeedRefreshSignal((n) => n + 1);
    }, 2_000);
    return () => window.clearTimeout(timer);
  }, [liveSnapshots, realtime.cacheSyncTick]);

  const dataHookTab: DetailTabId = activePanelTab === 'activity' ? 'perp' : activePanelTab;
  const wallet = useSingleWalletData(
    activeWalletAddressForEngine,
    dataHookTab,
    realtime.isLeader,
  );

  const handleChangeSweepIntervalMode = useCallback(
    (mode: SweepIntervalMode) => setUiPrefs({ sweepIntervalMode: mode }),
    [setUiPrefs],
  );

  const handleChangeWatchlistFilter = useCallback(
    (filter: WatchlistFilterMode) => {
      setUiPrefs({ sidebarFilter: filter === 'PERP_ACTIVE' ? 'PERP' : filter });
    },
    [setUiPrefs],
  );

  const handleChangeWatchlistSort = useCallback(
    (sortBy: WatchlistSortMode) => setUiPrefs({ sortBy }),
    [setUiPrefs],
  );

  const handleToggleHideBalances = useCallback(() => {
    setUiPrefs({ hideBalances: !useWatchlistStore.getState().uiPrefs.hideBalances });
  }, [setUiPrefs]);

  const handleToggleExcludeMarketMakers = useCallback(() => {
    setExcludeMarketMakers((prev) => !prev);
  }, []);

  const handleOpenAddModal = useCallback(() => setIsAddModalOpen(true), []);
  const handleCloseAddModal = useCallback(() => setIsAddModalOpen(false), []);
  const handleOpenEditModal = useCallback((w: WatchlistWalletRecord) => setEditingWallet(w), []);
  const handleCloseEditModal = useCallback(() => setEditingWallet(null), []);
  const handleOpenBackupModal = useCallback(() => setIsBackupModalOpen(true), []);
  const handleCloseBackupModal = useCallback(() => setIsBackupModalOpen(false), []);
  const handleOpenMobileDrawer = useCallback(() => setIsMobileDrawerOpen(true), []);
  const handleCloseMobileDrawer = useCallback(() => setIsMobileDrawerOpen(false), []);

  const handleSelectTopSection = useCallback(
    (section: TopNavSection) => {
      if (section === 'wallet') {
        if (!effectiveAddress) return;
        setActiveView('wallet');
        setTopNavSection('wallet');
        return;
      }

      setActiveView('overview');
      setTopNavSection(section);
      setPendingScrollToTransfers(false);

      if (section === 'activity') {
        setOverviewBottomTab('feed');
        window.setTimeout(() => {
          document
            .getElementById('overview-main-panel')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      } else if (section === 'risk') {
        setOverviewBottomTab('risk');
        window.setTimeout(() => {
          document
            .getElementById('overview-main-panel')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [effectiveAddress],
  );

  const handleChangeOverviewBottomTab = useCallback((tab: OverviewBottomTab) => {
    setOverviewBottomTab(tab);
    setTopNavSection(tab === 'risk' ? 'risk' : tab === 'feed' ? 'overview' : 'overview');
  }, []);

  const handleSelectAddress = useCallback(
    (address: string) => {
      selectAddress(address);
      setActivePanelTab('perp');
      setPendingScrollToTransfers(false);
      setActiveView('wallet');
      setTopNavSection('wallet');
    },
    [selectAddress],
  );

  const handleNavigateFromOverview = useCallback(
    (target: OverviewNavigateTarget) => {
      selectAddress(target.address);
      setActivePanelTab(target.scrollToTransfers ? 'activity' : (target.tab ?? 'perp'));
      setPendingScrollToTransfers(Boolean(target.scrollToTransfers));
      setActiveView('wallet');
      setTopNavSection('wallet');
    },
    [selectAddress],
  );

  useEffect(() => {
    if (
      activeView !== 'wallet' ||
      !pendingScrollToTransfers ||
      wallet.isLoading ||
      !wallet.equity
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      const el = document.getElementById('today-transfers-panel');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setPendingScrollToTransfers(false);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [activeView, pendingScrollToTransfers, wallet.isLoading, wallet.equity]);

  const handleChangePortfolioPeriod = useCallback(
    (period: PortfolioPeriodKey) => setUiPrefs({ portfolioPeriod: period }),
    [setUiPrefs],
  );

  const handleChangePortfolioScope = useCallback((scope: PortfolioScope) => {
    setPortfolioScope(scope);
  }, []);

  const handleMonitorAddress = useCallback(
    async (address: string, suggestedLabel?: string) => {
      const normalized = address.trim().toLowerCase();
      const existing = wallets.find((w) => w.address === normalized);

      if (existing) {
        selectAddress(normalized);
        setActivePanelTab('perp');
        setActiveView('wallet');
        setTopNavSection('wallet');
        pushToast({
          tone: 'brand',
          title: 'Membuka wallet dari watchlist',
          description: `${existing.label} (${shortenAddress(normalized)})`,
        });
        return;
      }

      const { added } = await addWallets(
        [
          {
            address: normalized,
            label: suggestedLabel || `Pantauan ${shortenAddress(normalized)}`,
          },
        ],
        trackerDb,
      );

      selectAddress(normalized);
      setActivePanelTab('perp');
      setActiveView('wallet');
      setTopNavSection('wallet');

      if (added.length > 0) {
        realtime.syncWalletsNow(added.map((w) => w.address));
        pushToast({
          tone: 'success',
          title: 'Ditambahkan ke Watchlist Dexie',
          description: `${added[0]!.label} (${shortenAddress(normalized)})`,
        });
      }
    },
    [wallets, selectAddress, addWallets, realtime, pushToast],
  );

  const handleAddSmartPaste = useCallback(
    async (entries: ReadonlyArray<{ address: string; label?: string }>) => {
      const { added } = await addWallets(entries, trackerDb);
      if (added.length > 0) {
        realtime.syncWalletsNow(added.map((w) => w.address));
        selectAddress(added[0]!.address);
        setActivePanelTab('perp');
        setActiveView('wallet');
        setTopNavSection('wallet');
        pushToast({
          tone: 'success',
          title: `${added.length} wallet ditambahkan ke watchlist`,
          description: `Menyinkronkan ${added[0]!.label} (${shortenAddress(added[0]!.address)})...`,
        });
      }
    },
    [addWallets, realtime, selectAddress, pushToast],
  );

  const handleTogglePinWithLimitHint = useCallback(
    async (record: WatchlistWalletRecord) => {
      const willPin = !record.pinned;
      await togglePin(record.address, trackerDb);
      if (willPin && totalPinnedCount + 1 > MAX_PINNED_LIVE_WS) {
        pushToast({
          tone: 'warning',
          title: `Batas prioritas live WS tercapai (${totalPinnedCount + 1}/${MAX_PINNED_LIVE_WS} Pinned)`,
          description: `Maks. ${MAX_WS_USER_FILLS_SUBSCRIPTIONS} user unik aktif di WebSocket (1 aktif + ${MAX_PINNED_LIVE_WS} Pinned teratas).`,
        });
      }
    },
    [togglePin, totalPinnedCount, pushToast],
  );

  const handleSaveEdit = useCallback(
    async (
      address: string,
      patch: { label: string; note: string; tags: string[]; pinned: boolean },
    ) => {
      await updateWallet(address, patch, trackerDb);
      pushToast({
        tone: 'brand',
        title: 'Perubahan wallet disimpan',
        description: `${patch.label} (${shortenAddress(address)})`,
      });
    },
    [updateWallet, pushToast],
  );

  const handleDeleteWallet = useCallback(
    async (address: string) => {
      const target = wallets.find((w) => w.address === address);
      await removeWallet(address, trackerDb);
      pushToast({
        tone: 'warning',
        title: 'Wallet dihapus dari watchlist',
        description: target
          ? `${target.label} (${shortenAddress(address)})`
          : shortenAddress(address),
      });
    },
    [wallets, removeWallet, pushToast],
  );

  const handleImportJson = useCallback(
    async (rawJson: string, mode: WatchlistImportMode) => {
      const res = await importJson(rawJson, mode, trackerDb);
      if (res.ok) {
        if ((mode === 'replace' && res.totalCount > 0) || res.addedCount > 0) {
          realtime.refreshAll();
        }
        pushToast({
          tone: 'success',
          title:
            mode === 'replace'
              ? `Watchlist diganti (${res.totalCount} wallet)`
              : `Impor selesai (+${res.addedCount} baru, ${res.skippedCount} duplikat dilewati)`,
          description: 'Tersimpan aman ke Dexie IndexedDB',
        });
      }
      return res;
    },
    [importJson, realtime, pushToast],
  );

  const handleLoadSeedWallets = useCallback(async () => {
    const seeds = createSeedWatchlistRecords();
    const { added } = await addWallets(seeds, trackerDb);
    if (added.length > 0) {
      realtime.syncWalletsNow(added.map((w) => w.address));
      selectAddress(added[0]!.address);
      pushToast({
        tone: 'success',
        title: `${added.length} wallet uji nyata dimuat`,
        description: 'Mencakup akun default, unifiedAccount, Borrow/Lend, dan HIP-3',
      });
    }
  }, [addWallets, realtime, selectAddress, pushToast]);

  const handleTakeOverLeadership = useCallback(() => {
    realtime.takeOverLeadership();
    pushToast({
      tone: 'brand',
      title: 'Kepemimpinan tab diambil alih',
      description: 'Tab ini kini aktif menjalankan WebSocket & Rate-Limit Queue (1.100 w/mnt).',
    });
  }, [realtime, pushToast]);

  const portfolioPeriod = uiPrefs.portfolioPeriod as PortfolioPeriodKey;
  const activePortfolioSummary =
    portfolioScope === 'PERP_ONLY'
      ? wallet.portfolioPerpSummary
      : wallet.portfolioAllSummary;

  const activePortfolioWindow = useMemo(
    () => wallet.getPortfolioWindow(portfolioPeriod, portfolioScope),
    [wallet.getPortfolioWindow, portfolioPeriod, portfolioScope],
  );

  const subAccountCount =
    wallet.subAccountsTab.status === 'loaded'
      ? wallet.subAccountsTab.data.subAccounts.length
      : null;

  const handleLoadSeedWalletsClick = useCallback(() => {
    void handleLoadSeedWallets();
  }, [handleLoadSeedWallets]);

  const handleMonitorSubAccount = useCallback(
    (addr: string, subLabel: string) => {
      void handleMonitorAddress(addr, `Sub · ${subLabel}`);
    },
    [handleMonitorAddress],
  );

  const handleRetryDetailTab = useCallback(
    (tab: DetailTabId) => {
      wallet.ensureTabLoaded(tab);
    },
    [wallet.ensureTabLoaded],
  );

  const handleRailRefresh = useCallback(() => {
    if (activeView === 'wallet' && effectiveAddress) {
      wallet.refresh();
    } else {
      realtime.refreshAll();
    }
  }, [activeView, effectiveAddress, wallet.refresh, realtime.refreshAll]);

  const walletLabel =
    activeWalletRecord?.label ??
    (effectiveAddress ? `Wallet ${shortenAddress(effectiveAddress)}` : 'Watchlist');

  const activeSnap = effectiveAddress
    ? snapshotsByAddress.get(effectiveAddress.toLowerCase()) ?? null
    : null;
  const activeWalletEquityUsd =
    wallet.equity?.accountValueUsd ?? activeSnap?.accountValueUsd ?? null;
  const activeWalletModeLabel = wallet.mode ?? activeSnap?.mode ?? null;
  const activeWalletIncomplete =
    (wallet.equity?.balanceStatus ?? activeSnap?.balanceStatus) === 'belum lengkap';

  const isPositionsProvisional =
    wallets.length > 0 && overviewSnapshotSummary.positionsSyncedCount < wallets.length;

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex flex-col overflow-x-clip pb-[calc(64px+env(safe-area-inset-bottom))] lg:pb-0">
      {/* Full-Width 56px Top Navigation Bar (NO left sidebar) */}
      <AppTopBar
        activeSection={topNavSection}
        wallets={wallets}
        snapshotsByAddress={snapshotsByAddress}
        selectedAddress={effectiveAddress}
        highLiqRiskCount={overviewSnapshotSummary.highLiqRiskPositionCount}
        totalWallets={wallets.length}
        mmWalletCount={overviewSnapshotSummary.mmWalletCount}
        nonMmWalletCount={overviewSnapshotSummary.nonMmWalletCount}
        positionsSyncedCount={overviewSnapshotSummary.positionsSyncedCount}
        nonMmFillsSyncedCount={overviewSnapshotSummary.nonMmFillsSyncedCount}
        ledgerSyncedCount={overviewSnapshotSummary.ledgerSyncedCount}
        isLeader={realtime.isLeader}
        wsStatus={realtime.wsStatus}
        sweepIntervalMode={sweepIntervalMode}
        hideBalances={uiPrefs.hideBalances}
        onSelectSection={handleSelectTopSection}
        onSelectAddress={handleSelectAddress}
        onOpenMobileWatchlist={handleOpenMobileDrawer}
        onOpenAddModal={handleOpenAddModal}
        onToggleHideBalances={handleToggleHideBalances}
        onChangeSweepIntervalMode={handleChangeSweepIntervalMode}
        onRefreshAll={realtime.refreshAll}
        onCancelSweep={realtime.stopRefreshAll}
        onTakeOverLeadership={handleTakeOverLeadership}
      />

      {/* Single-Tab Lock Passive Mode Banner */}
      {realtime.isPassive ? (
        <PassiveModeBanner onTakeOver={handleTakeOverLeadership} />
      ) : null}

      {/* Welded 2-Column Asymmetric Bento Grid:
          - Mobile (< lg): Hero Equity + 2×2 Actions (order-1) -> Main Content (order-2) -> Prioritas Cepat (order-3)
          - Desktop (lg+): ~72% Left Main (col 1, spanning 2 rows) | ~28% Docked Right Rail (col 2) */}
      <div className="flex-1 w-full max-w-[1600px] mx-auto lg:border-x border-white/[0.08] flex flex-col lg:grid lg:grid-cols-[minmax(0,72fr)_minmax(310px,28fr)] lg:grid-rows-[auto_1fr]">
        {/* LEFT COLUMN (~72% on lg+, order-2 on mobile below Hero+Actions) */}
        <main className="order-2 lg:order-none lg:col-start-1 lg:row-start-1 lg:row-span-2 lg:border-r lg:border-white/[0.08] bg-surface-panel min-w-0 flex flex-col">
          {activeView === 'overview' ? (
            <OverviewPage
              wallets={wallets}
              snapshots={liveSnapshots}
              spotLookup={cachedSpotLookup}
              hideBalances={uiPrefs.hideBalances}
              feedRefreshSignal={feedRefreshSignal}
              excludeMarketMakers={excludeMarketMakers}
              activeBottomTab={overviewBottomTab}
              onChangeBottomTab={handleChangeOverviewBottomTab}
              onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
              onNavigateToWallet={handleNavigateFromOverview}
              onOpenAddModal={handleOpenAddModal}
              onLoadSeedWallets={handleLoadSeedWalletsClick}
            />
          ) : !effectiveAddress ? (
            <div className="px-6 py-20 text-center space-y-4">
              <div className="w-11 h-11 rounded-[8px] bg-surface-elevated border border-border-default mx-auto flex items-center justify-center text-text-muted">
                <Inbox className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-[17px] font-semibold text-text-primary">
                  Belum Ada Wallet di Watchlist
                </h1>
                <p className="text-[12.5px] text-text-secondary max-w-[440px] mx-auto">
                  Tempel satu atau banyak alamat 0x... melalui Smart Paste, atau muat 22 alamat
                  uji nyata Hyperliquid untuk mulai memantau.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <Button variant="primary" size="md" onClick={handleOpenAddModal}>
                  <Plus className="w-4 h-4" />
                  <span>Tambah Wallet (Smart Paste)</span>
                </Button>
                <Button variant="secondary" size="md" onClick={handleLoadSeedWalletsClick}>
                  <span>Muat Contoh Wallet Uji (22)</span>
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-white/[0.08] min-w-0">
              {wallet.error ? (
                <FriendlyErrorBanner message={wallet.error} onRetry={wallet.refresh} />
              ) : null}

              {wallet.borrowLendError && !wallet.error ? (
                <div className="bg-[#17130C] px-5 py-3 text-[12px] text-[#FDE68A]">
                  Status saldo masih ditandai <strong>belum lengkap</strong> karena{' '}
                  <code className="num-mono">borrowLendUserState</code> gagal dimuat:{' '}
                  {wallet.borrowLendError}
                </div>
              ) : null}

              {wallet.fillsPagination ? (
                <FillsCapWarningBanner pagination={wallet.fillsPagination} />
              ) : null}

              {wallet.isLoading ? (
                <WalletLoadingSkeleton />
              ) : wallet.equity ? (
                <>
                  {/* ROW 1: 4-Column Welded Ticker Strip */}
                  <KpiStrip
                    equity={wallet.equity}
                    positions={wallet.positions}
                    totalPerpUPnlUsd={wallet.totalPerpUPnlUsd}
                    mainPerpUPnlUsd={wallet.mainPerpUPnlUsd}
                    hip3PerpUPnlUsd={wallet.hip3PerpUPnlUsd}
                    realizedScope={realizedScope}
                    onChangeRealizedScope={setRealizedScope}
                    realizedPnlAll={wallet.realizedPnlAll}
                    realizedPnlPerp={wallet.realizedPnlPerp}
                    portfolioPeriod={portfolioPeriod}
                    onChangePortfolioPeriod={handleChangePortfolioPeriod}
                    portfolioSummary={activePortfolioSummary}
                    isBorrowLendLoading={wallet.isBorrowLendLoading}
                    hideBalances={uiPrefs.hideBalances}
                  />

                  {/* ROW 2: Asymmetric Split 35% (Identitas & Alokasi) : 65% (Grafik PnL Kumulatif) */}
                  <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,35fr)_minmax(0,65fr)] divide-y xl:divide-y-0 xl:divide-x divide-white/[0.08]">
                    <WalletHeader
                      address={wallet.address}
                      label={walletLabel}
                      note={activeWalletRecord?.note}
                      tags={activeWalletRecord?.tags}
                      pinned={Boolean(activeWalletRecord?.pinned)}
                      mode={wallet.mode}
                      activeHip3Dexs={wallet.activeHip3Dexs}
                      subAccountCount={subAccountCount}
                      positionCount={wallet.positions.length}
                      equity={wallet.equity}
                      isLeader={realtime.isLeader}
                      wsStatus={realtime.wsStatus}
                      isLoading={wallet.isLoading}
                      isRefreshing={wallet.isRefreshing}
                      isFromCache={wallet.isFromCache}
                      hasError={Boolean(wallet.error)}
                      lastUpdatedAt={wallet.lastUpdatedAt}
                      hideBalances={uiPrefs.hideBalances}
                      onTogglePin={() => {
                        if (activeWalletRecord) {
                          void handleTogglePinWithLimitHint(activeWalletRecord);
                        }
                      }}
                      onOpenEdit={() => {
                        if (activeWalletRecord) {
                          setEditingWallet(activeWalletRecord);
                        }
                      }}
                      onRefresh={wallet.refresh}
                    />

                    {/* Strictly React.memo isolated from live allMids ticks */}
                    <PnlChart
                      windowData={activePortfolioWindow}
                      period={portfolioPeriod}
                      scope={portfolioScope}
                      hideBalances={uiPrefs.hideBalances}
                      onChangePeriod={handleChangePortfolioPeriod}
                      onChangeScope={handleChangePortfolioScope}
                    />
                  </div>

                  {wallet.isWalletIdle ? (
                    <WalletIdleEmptyState
                      label={walletLabel}
                      address={wallet.address}
                      accountValueUsd={wallet.equity.accountValueUsd}
                      hideBalances={uiPrefs.hideBalances}
                    />
                  ) : null}

                  {/* ROW 3: Full-Width Consolidated Tabbed Table Panel */}
                  <WalletDetailTabs
                    walletAddress={wallet.address}
                    activeTab={activePanelTab}
                    onChangeTab={setActivePanelTab}
                    positions={wallet.positions}
                    positionOpenMap={wallet.positionOpenMap}
                    isOpenTimesLoading={wallet.isOpenTimesLoading}
                    spotSummary={wallet.equity.spotSummary}
                    spotLookup={wallet.spotLookup}
                    allMids={wallet.allMids}
                    openOrdersTab={wallet.openOrdersTab}
                    subAccountsTab={wallet.subAccountsTab}
                    todayFills={wallet.todayFills}
                    startOfTodayWibMs={wallet.startOfTodayWibMs}
                    netSpotFlow={wallet.netSpotFlow}
                    todayTransfers={wallet.todayTransfers}
                    hideBalances={uiPrefs.hideBalances}
                    onMonitorSubAccount={handleMonitorSubAccount}
                    onMonitorAddress={(addr) => void handleMonitorAddress(addr)}
                    onRetryTab={handleRetryDetailTab}
                  />
                </>
              ) : null}
            </div>
          )}
        </main>

        {/* RIGHT COLUMN (~28%) — Docked Right Rail (Hero Equity + 2×2 Actions + Watchlist + Prioritas) */}
        <WatchlistRightRail
          activeView={activeView}
          wallets={wallets}
          snapshots={liveSnapshots}
          snapshotsByAddress={snapshotsByAddress}
          selectedAddress={effectiveAddress}
          activeWalletRecord={activeWalletRecord}
          activeWalletEquityUsd={activeWalletEquityUsd}
          activeWalletModeLabel={activeWalletModeLabel}
          activeWalletUpdatedAt={wallet.lastUpdatedAt}
          activeWalletIncomplete={activeWalletIncomplete}
          totalEquityUsd={overviewSnapshotSummary.totalEquityUsd}
          positionsSyncedCount={overviewSnapshotSummary.positionsSyncedCount}
          mmWalletCount={overviewSnapshotSummary.mmWalletCount}
          incompleteBalanceCount={overviewSnapshotSummary.incompleteBalanceCount}
          isPositionsProvisional={isPositionsProvisional}
          excludeMarketMakers={excludeMarketMakers}
          isLeader={realtime.isLeader}
          hideBalances={uiPrefs.hideBalances}
          filter={uiPrefs.sidebarFilter as WatchlistFilterMode}
          sortBy={uiPrefs.sortBy as WatchlistSortMode}
          mobileDrawerOpen={isMobileDrawerOpen}
          sweepIntervalMode={sweepIntervalMode}
          onChangeSweepIntervalMode={handleChangeSweepIntervalMode}
          onCloseMobileDrawer={handleCloseMobileDrawer}
          onSelectAddress={handleSelectAddress}
          onSelectPriorityPosition={handleSelectAddress}
          onChangeFilter={handleChangeWatchlistFilter}
          onChangeSort={handleChangeWatchlistSort}
          onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
          onOpenAddModal={handleOpenAddModal}
          onOpenEditModal={handleOpenEditModal}
          onOpenBackupModal={handleOpenBackupModal}
          onRefreshPrimary={handleRailRefresh}
          onLoadSeedWallets={handleLoadSeedWalletsClick}
        />
      </div>

      {/* Matte Obsidian Modals */}
      <AddWalletSmartPasteModal
        open={isAddModalOpen}
        existingAddresses={existingAddresses}
        onClose={handleCloseAddModal}
        onAddWallets={handleAddSmartPaste}
      />

      <EditWalletModal
        wallet={editingWallet}
        totalPinnedCount={totalPinnedCount}
        onClose={handleCloseEditModal}
        onSave={handleSaveEdit}
        onDelete={handleDeleteWallet}
      />

      <BackupJsonModal
        open={isBackupModalOpen}
        walletCount={wallets.length}
        onClose={handleCloseBackupModal}
        onExportJson={exportJson}
        onImportJson={handleImportJson}
      />

      <MobileBottomNav
        activeSection={topNavSection}
        walletsCount={wallets.length}
        highLiqRiskCount={overviewSnapshotSummary.highLiqRiskPositionCount}
        onSelectSection={handleSelectTopSection}
        onOpenWatchlist={handleOpenMobileDrawer}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
