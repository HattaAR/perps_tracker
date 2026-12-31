import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronDown, Inbox, Layers, Plus } from 'lucide-react';
import {
  buildSpotMetaLookup,
  computeCoinConsensus,
  computeOverviewKpis,
  filterAndSortWatchlist,
  isMarketMakerWallet,
  walletHasCategory,
  type ActivityFeedSortMode,
  type LiquidationRiskSortMode,
  type RealizedPnlScope,
  type WatchlistFilterMode,
  type WatchlistPnlBasis,
  type WatchlistPnlFilter,
  type WatchlistSortMode,
} from './domain';
import type { SpotMeta } from './schemas/hyperliquidApi';
import {
  clearDailyMarketCache,
  pruneStaleDailyData,
  trackerDb,
  type PortfolioCacheRecord,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from './db/trackerDb';
import {
  createSeedWatchlistRecords,
  getSectionSortConfig,
  useWatchlistStore,
  type WalletSectionId,
  type WatchlistSortDirection,
} from './store/watchlistStore';
import type {
  WatchlistImportMode,
  WatchlistImportOptions,
} from './services/watchlistBackup';
import {
  WATCHLIST_PORTFOLIO_CACHE_TTL_MS,
  type SweepIntervalMode,
} from './services/sweepEngine';
import { MAX_WS_USER_FILLS_SUBSCRIPTIONS } from './services/wsManager';
import {
  AppSidebar,
  MobilePageBottomNav,
  type AppPageId,
} from './components/layout/AppSidebar';
import {
  AppTopBar,
  type TopBarBreadcrumbItem,
  type TopBarSearchableCoin,
  type TopNavSection,
} from './components/layout/AppTopBar';
import { ContentHeader } from './components/layout/ContentHeader';
import { DashboardPage } from './components/dashboard/DashboardPage';
import { ConsensusPage } from './components/pages/ConsensusPage';
import {
  ActivityRiskPage,
  type ActivityRiskTab,
} from './components/pages/ActivityRiskPage';
import { SettingsPage } from './components/pages/SettingsPage';
import { WalletHeader } from './components/wallet/WalletHeader';
import { WalletAllocationPanel } from './components/wallet/WalletAllocationPanel';
import { WalletDirectoryView } from './components/wallet/WalletDirectoryView';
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
import {
  CategoryManagerModal,
  type CategoryManagerModalMode,
} from './components/modals/CategoryManagerModal';
import { EditWalletModal } from './components/modals/EditWalletModal';
import { BackupJsonModal } from './components/modals/BackupJsonModal';
import { QuickJumpModal } from './components/modals/QuickJumpModal';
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

type DashboardWalletScope = 'ALL' | 'PINNED' | 'WHALE_10M' | `cat:${string}`;

const MAX_PINNED_LIVE_WS = MAX_WS_USER_FILLS_SUBSCRIPTIONS - 1;
const WHALE_10M_THRESHOLD_USD = 10_000_000;

const DASHBOARD_SCOPE_OPTIONS: ReadonlyArray<{
  value: 'ALL' | 'PINNED' | 'WHALE_10M';
  label: string;
  description: string;
}> = [
  { value: 'ALL', label: 'Semua Wallet', description: 'Seluruh wallet aktif di watchlist' },
  { value: 'PINNED', label: 'Dibintangi', description: 'Fokus wallet prioritas berbintang' },
  { value: 'WHALE_10M', label: 'Whale ≥ $10M', description: 'Ekuitas minimal $10M' },
];

const BACK_LABEL_BY_PAGE: Record<Exclude<AppPageId, 'walletDetail'>, string> = {
  dashboard: 'Kembali ke Dashboard',
  wallets: 'Kembali ke Daftar Wallet',
  consensus: 'Kembali ke Konsensus',
  activityRisk: 'Kembali ke Aktivitas',
  settings: 'Kembali ke Pengaturan',
};

interface ParsedHashRoute {
  page: AppPageId;
  address?: string;
  activityTab?: ActivityRiskTab;
}

function parseHashRoute(rawHash: string): ParsedHashRoute | null {
  const cleaned = rawHash.replace(/^#\/?/, '').trim();
  if (!cleaned) return null;
  const [pathPart] = cleaned.split('?');
  const path = (pathPart ?? '').toLowerCase();
  if (path === 'dashboard') return { page: 'dashboard' };
  if (path === 'wallets') return { page: 'wallets' };
  if (path === 'consensus') return { page: 'consensus' };
  if (path === 'activity') return { page: 'activityRisk', activityTab: 'feed' };
  if (path === 'risk') return { page: 'activityRisk', activityTab: 'risk' };
  if (path === 'settings') return { page: 'settings' };
  if (path.startsWith('wallet/')) {
    const addr = path.slice('wallet/'.length).trim().toLowerCase();
    if (/^0x[a-f0-9]{40}$/.test(addr)) {
      return { page: 'walletDetail', address: addr };
    }
    return { page: 'wallets' };
  }
  return null;
}

function buildHashForRoute(
  page: AppPageId,
  address: string | null,
  activityTab: ActivityRiskTab,
): string {
  switch (page) {
    case 'dashboard':
      return '#dashboard';
    case 'wallets':
      return '#wallets';
    case 'walletDetail':
      return address ? `#wallet/${address.toLowerCase()}` : '#wallets';
    case 'consensus':
      return '#consensus';
    case 'activityRisk':
      return activityTab === 'risk' ? '#risk' : '#activity';
    case 'settings':
      return '#settings';
  }
}

export function App() {
  const wallets = useWatchlistStore((s) => s.wallets);
  const categories = useWatchlistStore((s) => s.categories);
  const selectedAddress = useWatchlistStore((s) => s.selectedAddress);
  const uiPrefs = useWatchlistStore((s) => s.uiPrefs);
  const selectAddress = useWatchlistStore((s) => s.selectAddress);
  const addWallets = useWatchlistStore((s) => s.addWallets);
  const updateWallet = useWatchlistStore((s) => s.updateWallet);
  const removeWallet = useWatchlistStore((s) => s.removeWallet);
  const togglePin = useWatchlistStore((s) => s.togglePin);
  const createCategory = useWatchlistStore((s) => s.createCategory);
  const updateCategory = useWatchlistStore((s) => s.updateCategory);
  const deleteCategory = useWatchlistStore((s) => s.deleteCategory);
  const toggleWalletCategory = useWatchlistStore((s) => s.toggleWalletCategory);
  const setSectionSort = useWatchlistStore((s) => s.setSectionSort);
  const setUiPrefs = useWatchlistStore((s) => s.setUiPrefs);
  const exportJson = useWatchlistStore((s) => s.exportJson);
  const importJson = useWatchlistStore((s) => s.importJson);
  const hydrateFromDb = useWatchlistStore((s) => s.hydrateFromDb);
  const syncWalletsFromExternal = useWatchlistStore((s) => s.syncWalletsFromExternal);
  const syncCategoriesFromExternal = useWatchlistStore((s) => s.syncCategoriesFromExternal);

  // 5-Page Navigation + Drill-Down Detail Wallet (synced with browser/mobile Back via hash history)
  const initialHashRoute = useMemo<ParsedHashRoute | null>(
    () => (typeof window !== 'undefined' ? parseHashRoute(window.location.hash) : null),
    [],
  );
  const [activePage, setActivePage] = useState<AppPageId>(
    () => initialHashRoute?.page ?? 'dashboard',
  );
  const [returnPage, setReturnPage] = useState<Exclude<AppPageId, 'walletDetail'>>('wallets');
  const [activityRiskTab, setActivityRiskTab] = useState<ActivityRiskTab>(
    () => initialHashRoute?.activityTab ?? 'feed',
  );
  const [focusedConsensusCoin, setFocusedConsensusCoin] = useState<string | null>(null);
  const [dashboardScope, setDashboardScope] = useState<DashboardWalletScope>('ALL');
  const [dashboardScopeOpen, setDashboardScopeOpen] = useState(false);

  const [activePanelTab, setActivePanelTab] = useState<WalletPanelTabId>('perp');
  const [pendingScrollToTransfers, setPendingScrollToTransfers] = useState(false);
  const [realizedScope, setRealizedScope] = useState<RealizedPnlScope>('ALL');
  const [portfolioScope, setPortfolioScope] = useState<PortfolioScope>('ALL');
  const [feedRefreshSignal, setFeedRefreshSignal] = useState(0);
  const [watchlistSearchQuery, setWatchlistSearchQuery] = useState('');

  // Persisted global preferences (backward-compatible fallbacks for existing localStorage)
  const excludeMarketMakers = uiPrefs.excludeMarketMakers ?? true;
  const isSidebarCollapsed = uiPrefs.sidebarCollapsed ?? false;
  const whaleThresholdUsd = uiPrefs.whaleThresholdUsd ?? WHALE_10M_THRESHOLD_USD;
  const feedMinNotionalUsd = uiPrefs.feedMinNotionalUsd ?? 10_000;

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<WatchlistWalletRecord | null>(null);
  const [categoryModalMode, setCategoryModalMode] = useState<CategoryManagerModalMode | null>(null);
  const [backupModalMode, setBackupModalMode] = useState<'both' | 'import' | null>(null);
  const [isQuickJumpOpen, setIsQuickJumpOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const dashboardScopeRef = useRef<HTMLDivElement | null>(null);
  const dbHydratedRef = useRef(false);
  const inAppHistoryDepthRef = useRef(0);

  // Apply initial wallet address from URL hash if bookmarked/deep-linked
  useEffect(() => {
    if (initialHashRoute?.page === 'walletDetail' && initialHashRoute.address) {
      selectAddress(initialHashRoute.address);
    }
    if (typeof window !== 'undefined' && !window.location.hash) {
      try {
        window.history.replaceState(null, '', '#dashboard');
      } catch {
        // ignore restricted history environments
      }
    }
  }, [initialHashRoute, selectAddress]);

  const syncBrowserHash = useCallback(
    (
      page: AppPageId,
      options: {
        address?: string | null;
        activityTab?: ActivityRiskTab;
        replace?: boolean;
      } = {},
    ) => {
      if (typeof window === 'undefined') return;
      const nextHash = buildHashForRoute(
        page,
        options.address ?? selectedAddress,
        options.activityTab ?? activityRiskTab,
      );
      if (window.location.hash === nextHash) return;
      try {
        if (options.replace) {
          window.history.replaceState(null, '', nextHash);
        } else {
          window.history.pushState(null, '', nextHash);
          inAppHistoryDepthRef.current += 1;
        }
      } catch {
        // ignore restricted history environments
      }
    },
    [selectedAddress, activityRiskTab],
  );

  // Listen to browser/mobile Back & Forward buttons (`popstate` / `hashchange`)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const applyFromLocation = () => {
      const parsed = parseHashRoute(window.location.hash);
      if (!parsed) {
        setActivePage('dashboard');
        return;
      }
      if (parsed.page === 'walletDetail' && parsed.address) {
        selectAddress(parsed.address);
      }
      if (parsed.activityTab) {
        setActivityRiskTab(parsed.activityTab);
      }
      setPendingScrollToTransfers(false);
      setActivePage(parsed.page);
    };

    const onPopState = () => {
      inAppHistoryDepthRef.current = Math.max(0, inAppHistoryDepthRef.current - 1);
      applyFromLocation();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [selectAddress]);

  // Global Ctrl+K / Cmd+K Quick Jump Shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsQuickJumpOpen((prev) => !prev);
      } else if (e.key === 'Escape' && dashboardScopeOpen) {
        setDashboardScopeOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dashboardScopeOpen]);

  useEffect(() => {
    if (!dashboardScopeOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        dashboardScopeRef.current &&
        !dashboardScopeRef.current.contains(ev.target as Node)
      ) {
        setDashboardScopeOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [dashboardScopeOpen]);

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
      if (ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue) as {
            state?: { categories?: unknown };
          };
          if (Array.isArray(parsed?.state?.categories)) {
            syncCategoriesFromExternal(parsed.state.categories);
          }
        } catch {
          // ignore malformed storage updates
        }
      }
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
  }, [syncWalletsFromExternal, syncCategoriesFromExternal]);

  // Live Dexie snapshot + portfolioCache queries throttled at 500ms (NEVER scans raw `fillsToday`)
  const rawLiveSnapshots = useLiveQuery(() => trackerDb.walletSnapshots.toArray(), [], []);
  const liveSnapshots = useThrottledValue(rawLiveSnapshots, 500);

  const rawLivePortfolios = useLiveQuery(() => trackerDb.portfolioCache.toArray(), [], []);
  const livePortfolios = useThrottledValue(rawLivePortfolios, 500);

  const snapshotsByAddress = useMemo(() => {
    const map = new Map<string, WalletSnapshotRecord>();
    for (const snap of liveSnapshots) {
      map.set(snap.address.toLowerCase(), snap);
    }
    return map;
  }, [liveSnapshots]);

  const portfoliosByAddress = useMemo(() => {
    const map = new Map<string, PortfolioCacheRecord>();
    for (const rec of livePortfolios) {
      map.set(rec.address.trim().toLowerCase(), rec);
    }
    return map;
  }, [livePortfolios]);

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

  const watchlistFilter = (uiPrefs.sidebarFilter ?? 'ALL') as WatchlistFilterMode;
  const watchlistMinEquityUsd = uiPrefs.watchlistMinEquityUsd ?? 0;
  const watchlistPnlFilter = (uiPrefs.watchlistPnlFilter ?? 'ALL') as WatchlistPnlFilter;
  const watchlistPnlBasis = (uiPrefs.watchlistPnlBasis ?? 'activeUPnl') as WatchlistPnlBasis;
  const watchlistSortBy = (uiPrefs.sortBy ?? 'accountValue') as WatchlistSortMode;

  // Dynamic `Daftar Wallet` active section & independent sort state per section
  const activeDirectorySection: WalletSectionId = useMemo(() => {
    const raw = uiPrefs.activeDirectorySection ?? 'ALL';
    if (raw === 'ALL' || raw === 'PINNED') return raw;
    return categories.some((c) => c.id === raw) ? raw : 'ALL';
  }, [uiPrefs.activeDirectorySection, categories]);

  const directorySectionSort = useMemo(
    () => getSectionSortConfig(uiPrefs, activeDirectorySection),
    [uiPrefs, activeDirectorySection],
  );

  // Persisted `Aktivitas & Risiko` category filter & sort preferences
  const activityCategoryFilter: WalletSectionId = useMemo(() => {
    const raw = uiPrefs.activityCategoryFilter ?? 'ALL';
    if (raw === 'ALL' || raw === 'PINNED') return raw;
    return categories.some((c) => c.id === raw) ? raw : 'ALL';
  }, [uiPrefs.activityCategoryFilter, categories]);
  const activityFeedSort: ActivityFeedSortMode = uiPrefs.activityFeedSort ?? 'newest';
  const liqRiskSort: LiquidationRiskSortMode = uiPrefs.liqRiskSort ?? 'closestLiq';

  // Scope counts for Dashboard scope switcher (built-in + all user-created categories)
  const scopeCounts = useMemo(() => {
    let pinned = 0;
    let whale10m = 0;
    const byCategory = new Map<string, number>();
    for (const w of wallets) {
      if (w.pinned) pinned++;
      const snap = snapshotsByAddress.get(w.address.toLowerCase());
      if (snap && Number.isFinite(snap.accountValueUsd) && snap.accountValueUsd >= WHALE_10M_THRESHOLD_USD) {
        whale10m++;
      }
      for (const catId of w.categoryIds ?? []) {
        byCategory.set(catId, (byCategory.get(catId) ?? 0) + 1);
      }
    }
    return { all: wallets.length, pinned, whale10m, byCategory };
  }, [wallets, snapshotsByAddress]);

  const effectiveDashboardScope: DashboardWalletScope = useMemo(() => {
    if (dashboardScope.startsWith('cat:')) {
      const catId = dashboardScope.slice(4);
      return categories.some((c) => c.id === catId) ? dashboardScope : 'ALL';
    }
    return dashboardScope;
  }, [dashboardScope, categories]);

  // Scoped wallets specifically for the restored Dashboard view
  const dashboardScopedWallets = useMemo(() => {
    let base = wallets;
    if (effectiveDashboardScope === 'PINNED') {
      base = wallets.filter((w) => w.pinned);
    } else if (effectiveDashboardScope === 'WHALE_10M') {
      base = wallets.filter((w) => {
        const snap = snapshotsByAddress.get(w.address.toLowerCase());
        return Boolean(
          snap &&
            Number.isFinite(snap.accountValueUsd) &&
            snap.accountValueUsd >= WHALE_10M_THRESHOLD_USD,
        );
      });
    } else if (effectiveDashboardScope.startsWith('cat:')) {
      const catId = effectiveDashboardScope.slice(4);
      base = wallets.filter((w) => walletHasCategory(w, catId));
    }

    if (watchlistMinEquityUsd > 0 || watchlistPnlFilter !== 'ALL') {
      return filterAndSortWatchlist(base, snapshotsByAddress, {
        minEquityUsd: watchlistMinEquityUsd,
        pnlFilter: watchlistPnlFilter,
        pnlBasis: watchlistPnlBasis,
        portfoliosByAddress,
        sortBy: 'addedAt',
        sortDirection: 'asc',
        pinFirst: false,
      }).map((r) => r.wallet);
    }

    return base;
  }, [
    wallets,
    effectiveDashboardScope,
    snapshotsByAddress,
    portfoliosByAddress,
    watchlistMinEquityUsd,
    watchlistPnlFilter,
    watchlistPnlBasis,
  ]);

  // Full watchlist KPIs & Consensus (for sidebar, ConsensusPage, ActivityRiskPage, QuickJump)
  const fullOverviewSummary = useMemo(
    () =>
      computeOverviewKpis({
        wallets,
        snapshots: liveSnapshots,
        excludeMarketMakers,
        spotLookup: cachedSpotLookup,
      }),
    [wallets, liveSnapshots, excludeMarketMakers, cachedSpotLookup],
  );

  const fullMarketConsensus = useMemo(
    () =>
      computeCoinConsensus({
        wallets,
        snapshots: liveSnapshots,
        excludeMarketMakers,
      }),
    [wallets, liveSnapshots, excludeMarketMakers],
  );

  // Scoped KPIs & Consensus for the restored 3-Row Dashboard
  const dashboardOverviewSummary = useMemo(
    () =>
      computeOverviewKpis({
        wallets: dashboardScopedWallets,
        snapshots: liveSnapshots,
        excludeMarketMakers,
        spotLookup: cachedSpotLookup,
      }),
    [dashboardScopedWallets, liveSnapshots, excludeMarketMakers, cachedSpotLookup],
  );

  const dashboardMarketConsensus = useMemo(
    () =>
      computeCoinConsensus({
        wallets: dashboardScopedWallets,
        snapshots: liveSnapshots,
        excludeMarketMakers,
      }),
    [dashboardScopedWallets, liveSnapshots, excludeMarketMakers],
  );

  const searchableCoins = useMemo<TopBarSearchableCoin[]>(
    () =>
      fullMarketConsensus.perpCoins.slice(0, 40).map((c) => ({
        coin: c.coin,
        ticker: c.ticker,
        totalExposureUsd: c.totalExposureUsd,
        biasDirection: c.biasDirection,
      })),
    [fullMarketConsensus.perpCoins],
  );

  const activeWalletRecord = useMemo(
    () => wallets.find((w) => w.address === selectedAddress) ?? null,
    [wallets, selectedAddress],
  );

  const existingAddresses = useMemo(() => wallets.map((w) => w.address), [wallets]);
  const existingWalletHints = useMemo(
    () => wallets.map((w) => ({ address: w.address, label: w.label })),
    [wallets],
  );
  const totalPinnedCount = scopeCounts.pinned;

  const orderedWatchlistAddresses = useMemo(() => {
    const rows = filterAndSortWatchlist(wallets, snapshotsByAddress, {
      query: watchlistSearchQuery,
      filter: watchlistFilter === 'PINNED' ? 'ALL' : watchlistFilter,
      pinnedOnly: activeDirectorySection === 'PINNED',
      categoryId:
        activeDirectorySection !== 'ALL' && activeDirectorySection !== 'PINNED'
          ? activeDirectorySection
          : null,
      excludeMarketMakers,
      matchPositionCoins: true,
      minEquityUsd: watchlistMinEquityUsd,
      pnlFilter: watchlistPnlFilter,
      pnlBasis: directorySectionSort.pnlBasis,
      portfoliosByAddress,
      sortBy: directorySectionSort.sortBy,
      sortDirection: directorySectionSort.sortDirection,
      pinFirst: false,
    });
    return rows.length > 0 ? rows.map((r) => r.wallet.address) : wallets.map((w) => w.address);
  }, [
    wallets,
    snapshotsByAddress,
    portfoliosByAddress,
    watchlistSearchQuery,
    watchlistFilter,
    activeDirectorySection,
    excludeMarketMakers,
    watchlistMinEquityUsd,
    watchlistPnlFilter,
    directorySectionSort,
  ]);

  const effectiveAddress = selectedAddress ?? wallets[0]?.address ?? null;
  const activeWalletAddressForEngine =
    activePage === 'walletDetail' ? effectiveAddress : null;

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

  const sweepIntervalMode: SweepIntervalMode = uiPrefs.sweepIntervalMode ?? '2m';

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

  const dataHookTab: DetailTabId =
    activePanelTab === 'activity' ? 'perp' : activePanelTab;

  const wallet = useSingleWalletData(
    activeWalletAddressForEngine,
    dataHookTab,
    realtime.isLeader,
  );

  // Cache-first throttled portfolio sync when viewing 7D / 30D / All-Time PnL (Leader Tab only)
  const needsPortfolioPnl =
    watchlistPnlBasis !== 'activeUPnl' || directorySectionSort.pnlBasis !== 'activeUPnl';

  useEffect(() => {
    if (!realtime.isLeader || !needsPortfolioPnl || wallets.length === 0) {
      return;
    }
    realtime.syncPortfolios({ force: false });
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        realtime.syncPortfolios({ force: false });
      }
    }, WATCHLIST_PORTFOLIO_CACHE_TTL_MS);
    return () => window.clearInterval(timer);
  }, [realtime.isLeader, realtime.syncPortfolios, needsPortfolioPnl, wallets.length]);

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

  const handleChangeWatchlistMinEquityUsd = useCallback(
    (minUsd: number) => {
      setUiPrefs({ watchlistMinEquityUsd: Math.max(0, Math.round(minUsd)) });
    },
    [setUiPrefs],
  );

  const handleChangeWatchlistPnlFilter = useCallback(
    (pnlFilter: WatchlistPnlFilter) => {
      setUiPrefs({ watchlistPnlFilter: pnlFilter });
    },
    [setUiPrefs],
  );

  const handleChangeWatchlistPnlBasis = useCallback(
    (pnlBasis: WatchlistPnlBasis) => {
      setUiPrefs({ watchlistPnlBasis: pnlBasis });
      if (pnlBasis !== 'activeUPnl' && realtime.isLeader) {
        realtime.syncPortfolios({ force: false });
      }
    },
    [setUiPrefs, realtime.isLeader, realtime.syncPortfolios],
  );

  const handleRefreshPortfolios = useCallback(() => {
    if (!realtime.isLeader) return;
    realtime.syncPortfolios({ force: true });
  }, [realtime.isLeader, realtime.syncPortfolios]);

  const handleRefreshAll = useCallback(() => {
    realtime.refreshAll();
    if (needsPortfolioPnl) {
      realtime.syncPortfolios({ force: true });
    }
  }, [realtime.refreshAll, realtime.syncPortfolios, needsPortfolioPnl]);

  const handleChangeWatchlistSort = useCallback(
    (sortBy: WatchlistSortMode) => setUiPrefs({ sortBy }),
    [setUiPrefs],
  );

  // Independent per-section handlers for `Daftar Wallet`
  const handleChangeDirectorySection = useCallback(
    (sectionId: WalletSectionId) => {
      setUiPrefs({ activeDirectorySection: sectionId });
      const nextSort = getSectionSortConfig(useWatchlistStore.getState().uiPrefs, sectionId);
      if (nextSort.pnlBasis !== 'activeUPnl' && realtime.isLeader) {
        realtime.syncPortfolios({ force: false });
      }
    },
    [setUiPrefs, realtime.isLeader, realtime.syncPortfolios],
  );

  const handleChangeDirectorySortBy = useCallback(
    (sortBy: WatchlistSortMode) => {
      setSectionSort(activeDirectorySection, { sortBy });
    },
    [setSectionSort, activeDirectorySection],
  );

  const handleChangeDirectorySortDirection = useCallback(
    (sortDirection: WatchlistSortDirection) => {
      setSectionSort(activeDirectorySection, { sortDirection });
    },
    [setSectionSort, activeDirectorySection],
  );

  const handleChangeDirectoryPnlBasis = useCallback(
    (pnlBasis: WatchlistPnlBasis) => {
      setSectionSort(activeDirectorySection, { pnlBasis });
      if (pnlBasis !== 'activeUPnl' && realtime.isLeader) {
        realtime.syncPortfolios({ force: false });
      }
    },
    [setSectionSort, activeDirectorySection, realtime.isLeader, realtime.syncPortfolios],
  );

  // Persisted `Aktivitas & Risiko` filter & sort handlers
  const handleChangeActivityCategoryFilter = useCallback(
    (sectionId: WalletSectionId) => setUiPrefs({ activityCategoryFilter: sectionId }),
    [setUiPrefs],
  );

  const handleChangeActivityFeedSort = useCallback(
    (sort: ActivityFeedSortMode) => setUiPrefs({ activityFeedSort: sort }),
    [setUiPrefs],
  );

  const handleChangeLiqRiskSort = useCallback(
    (sort: LiquidationRiskSortMode) => setUiPrefs({ liqRiskSort: sort }),
    [setUiPrefs],
  );

  // Category CRUD & Modal handlers
  const handleOpenCreateCategory = useCallback(
    () => setCategoryModalMode({ view: 'create' }),
    [],
  );
  const handleOpenEditCategory = useCallback(
    (categoryId: string) => setCategoryModalMode({ view: 'edit', categoryId }),
    [],
  );
  const handleOpenManageCategories = useCallback(
    () => setCategoryModalMode({ view: 'manage' }),
    [],
  );
  const handleCloseCategoryModal = useCallback(() => setCategoryModalMode(null), []);

  const handleCreateCategory = useCallback(
    async (input: {
      name: string;
      walletAddresses?: string[];
    }) => {
      const created = await createCategory(input, trackerDb);
      if (created) {
        const count = input.walletAddresses?.length ?? 0;
        pushToast({
          tone: 'success',
          title: `Kategori "${created.name}" dibuat`,
          description:
            count > 0
              ? `${count} wallet langsung dimasukkan ke kategori ini.`
              : 'Anda bisa memasukkan wallet kapan saja lewat Edit Kategori atau Detail Wallet.',
        });
      }
      return created;
    },
    [createCategory, pushToast],
  );

  const handleUpdateCategory = useCallback(
    async (
      categoryId: string,
      patch: { name: string; walletAddresses: string[] },
    ) => {
      await updateCategory(categoryId, patch, trackerDb);
      pushToast({
        tone: 'brand',
        title: `Kategori "${patch.name}" diperbarui`,
        description: `${patch.walletAddresses.length} wallet terhubung ke kategori ini.`,
      });
    },
    [updateCategory, pushToast],
  );

  const handleDeleteCategory = useCallback(
    async (categoryId: string) => {
      const target = categories.find((c) => c.id === categoryId);
      await deleteCategory(categoryId, trackerDb);
      pushToast({
        tone: 'warning',
        title: target ? `Kategori "${target.name}" dihapus` : 'Kategori dihapus',
        description: 'Semua wallet di dalamnya tetap aman dan tidak ikut terhapus.',
      });
    },
    [categories, deleteCategory, pushToast],
  );

  const handleToggleWalletCategory = useCallback(
    async (address: string, categoryId: string) => {
      await toggleWalletCategory(address, categoryId, trackerDb);
    },
    [toggleWalletCategory],
  );

  const handleResetWatchlistFilters = useCallback(() => {
    setWatchlistSearchQuery('');
    setUiPrefs({
      sidebarFilter: 'ALL',
      watchlistMinEquityUsd: 0,
      watchlistPnlFilter: 'ALL',
    });
  }, [setUiPrefs]);

  const handleToggleHideBalances = useCallback(() => {
    setUiPrefs({ hideBalances: !useWatchlistStore.getState().uiPrefs.hideBalances });
  }, [setUiPrefs]);

  const handleToggleExcludeMarketMakers = useCallback(() => {
    const current = useWatchlistStore.getState().uiPrefs.excludeMarketMakers ?? true;
    setUiPrefs({ excludeMarketMakers: !current });
  }, [setUiPrefs]);

  const handleToggleSidebarCollapse = useCallback(() => {
    const current = useWatchlistStore.getState().uiPrefs.sidebarCollapsed ?? false;
    setUiPrefs({ sidebarCollapsed: !current });
  }, [setUiPrefs]);

  const handleChangeWhaleThresholdUsd = useCallback(
    (usd: number) => {
      setUiPrefs({ whaleThresholdUsd: Math.max(1_000_000, Math.round(usd)) });
    },
    [setUiPrefs],
  );

  const handleChangeFeedMinNotionalUsd = useCallback(
    (usd: number) => {
      setUiPrefs({ feedMinNotionalUsd: Math.max(0, Math.round(usd)) });
    },
    [setUiPrefs],
  );

  const handleClearDailyCache = useCallback(async () => {
    await clearDailyMarketCache(trackerDb);
    setFeedRefreshSignal((n) => n + 1);
    pushToast({
      tone: 'success',
      title: 'Cache harian berhasil dibersihkan',
      description: 'Daftar wallet, label, tag, dan tanda Dibintangi Anda tetap aman.',
    });
    if (realtime.isLeader && wallets.length > 0) {
      handleRefreshAll();
    }
  }, [pushToast, realtime.isLeader, wallets.length, handleRefreshAll]);

  const handleOpenAddModal = useCallback(() => setIsAddModalOpen(true), []);
  const handleCloseAddModal = useCallback(() => setIsAddModalOpen(false), []);
  const handleOpenEditModal = useCallback((w: WatchlistWalletRecord) => setEditingWallet(w), []);
  const handleCloseEditModal = useCallback(() => setEditingWallet(null), []);
  const handleOpenBackupModal = useCallback(() => setBackupModalMode('both'), []);
  const handleOpenImportOnlyModal = useCallback(() => setBackupModalMode('import'), []);
  const handleCloseBackupModal = useCallback(() => setBackupModalMode(null), []);
  const handleOpenQuickJump = useCallback(() => setIsQuickJumpOpen(true), []);
  const handleCloseQuickJump = useCallback(() => setIsQuickJumpOpen(false), []);
  const handleOpenMobileSidebar = useCallback(() => setIsMobileSidebarOpen(true), []);
  const handleCloseMobileSidebar = useCallback(() => setIsMobileSidebarOpen(false), []);

  const navigateToPage = useCallback(
    (page: AppPageId) => {
      setActivePage(page);
      setPendingScrollToTransfers(false);
      syncBrowserHash(page);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [syncBrowserHash],
  );

  const openWalletDetail = useCallback(
    (
      address: string,
      options: { tab?: WalletPanelTabId; scrollToTransfers?: boolean } = {},
    ) => {
      if (activePage !== 'walletDetail') {
        setReturnPage(activePage);
      }
      selectAddress(address);
      setActivePanelTab(
        options.scrollToTransfers ? 'activity' : (options.tab ?? 'perp'),
      );
      setPendingScrollToTransfers(Boolean(options.scrollToTransfers));
      setActivePage('walletDetail');
      syncBrowserHash('walletDetail', { address });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activePage, selectAddress, syncBrowserHash],
  );

  const handleBackFromWalletDetail = useCallback(() => {
    setPendingScrollToTransfers(false);
    if (typeof window !== 'undefined' && inAppHistoryDepthRef.current > 0) {
      window.history.back();
      return;
    }
    setActivePage(returnPage);
    syncBrowserHash(returnPage, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [returnPage, syncBrowserHash]);

  const handleNavigateToConsensus = useCallback(
    (coin?: string) => {
      if (coin) setFocusedConsensusCoin(coin);
      setActivePage('consensus');
      syncBrowserHash('consensus');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [syncBrowserHash],
  );

  const handleNavigateToActivityRisk = useCallback(
    (tab: ActivityRiskTab = 'feed') => {
      setActivityRiskTab(tab);
      setActivePage('activityRisk');
      syncBrowserHash('activityRisk', { activityTab: tab });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [syncBrowserHash],
  );

  const handleChangeActivityRiskTab = useCallback(
    (tab: ActivityRiskTab) => {
      setActivityRiskTab(tab);
      syncBrowserHash('activityRisk', { activityTab: tab, replace: true });
    },
    [syncBrowserHash],
  );

  const handleClearFocusedCoin = useCallback(() => {
    setFocusedConsensusCoin(null);
  }, []);

  const handleStepWallet = useCallback(
    (delta: -1 | 1) => {
      if (orderedWatchlistAddresses.length <= 1 || !effectiveAddress) return;
      const currentIdx = orderedWatchlistAddresses.indexOf(effectiveAddress);
      const baseIdx = currentIdx >= 0 ? currentIdx : 0;
      const nextIdx =
        (baseIdx + delta + orderedWatchlistAddresses.length) % orderedWatchlistAddresses.length;
      const nextAddress = orderedWatchlistAddresses[nextIdx];
      if (nextAddress) {
        selectAddress(nextAddress);
        setActivePanelTab('perp');
        syncBrowserHash('walletDetail', { address: nextAddress, replace: true });
      }
    },
    [orderedWatchlistAddresses, effectiveAddress, selectAddress, syncBrowserHash],
  );

  const handlePrevWallet = useCallback(() => handleStepWallet(-1), [handleStepWallet]);
  const handleNextWallet = useCallback(() => handleStepWallet(1), [handleStepWallet]);

  useEffect(() => {
    if (
      activePage !== 'walletDetail' ||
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
  }, [activePage, pendingScrollToTransfers, wallet.isLoading, wallet.equity]);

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
      const existing = wallets.find((w) => w.address.trim().toLowerCase() === normalized);

      if (existing) {
        openWalletDetail(normalized, { tab: 'perp' });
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

      openWalletDetail(normalized, { tab: 'perp' });

      if (added.length > 0) {
        const addedAddrs = added.map((w) => w.address);
        realtime.syncWalletsNow(addedAddrs);
        if (watchlistPnlBasis !== 'activeUPnl') {
          realtime.syncPortfolios({ addresses: addedAddrs });
        }
        pushToast({
          tone: 'success',
          title: 'Ditambahkan ke Watchlist Dexie',
          description: `${added[0]!.label} (${shortenAddress(normalized)})`,
        });
      }
    },
    [wallets, openWalletDetail, addWallets, realtime, watchlistPnlBasis, pushToast],
  );

  const handleAddSmartPaste = useCallback(
    async (entries: ReadonlyArray<{ address: string; label?: string }>) => {
      const { added, skipped } = await addWallets(entries, trackerDb);
      if (added.length > 0) {
        const addedAddrs = added.map((w) => w.address);
        realtime.syncWalletsNow(addedAddrs);
        if (watchlistPnlBasis !== 'activeUPnl') {
          realtime.syncPortfolios({ addresses: addedAddrs });
        }
        openWalletDetail(added[0]!.address, { tab: 'perp' });
        pushToast({
          tone: 'success',
          title: `${added.length} wallet baru ditambahkan`,
          description:
            skipped.length > 0
              ? `${skipped.length} duplikat dilewati · Menyinkronkan ${added[0]!.label}...`
              : `Menyinkronkan ${added[0]!.label} (${shortenAddress(added[0]!.address)})...`,
        });
      } else if (skipped.length > 0) {
        pushToast({
          tone: 'warning',
          title: 'Alamat sudah ada di Watchlist',
          description: `${skipped.length} alamat duplikat dilewati otomatis.`,
        });
      }
    },
    [addWallets, realtime, watchlistPnlBasis, openWalletDetail, pushToast],
  );

  const handleTogglePinWithLimitHint = useCallback(
    async (record: WatchlistWalletRecord) => {
      const willPin = !record.pinned;
      await togglePin(record.address, trackerDb);
      if (willPin && totalPinnedCount + 1 > MAX_PINNED_LIVE_WS) {
        pushToast({
          tone: 'warning',
          title: `Batas prioritas live WS tercapai (${totalPinnedCount + 1}/${MAX_PINNED_LIVE_WS} Dibintangi)`,
          description: `Maks. ${MAX_WS_USER_FILLS_SUBSCRIPTIONS} user unik aktif di WebSocket (1 aktif + ${MAX_PINNED_LIVE_WS} Dibintangi teratas).`,
        });
      }
    },
    [togglePin, totalPinnedCount, pushToast],
  );

  const handleSaveEdit = useCallback(
    async (
      address: string,
      patch: {
        label: string;
        note: string;
        tags: string[];
        categoryIds: string[];
        pinned: boolean;
      },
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
      if (activePage === 'walletDetail' && selectedAddress === address) {
        setActivePage('wallets');
        syncBrowserHash('wallets', { replace: true });
      }
      pushToast({
        tone: 'warning',
        title: 'Wallet dihapus dari watchlist',
        description: target
          ? `${target.label} (${shortenAddress(address)})`
          : shortenAddress(address),
      });
    },
    [wallets, removeWallet, activePage, selectedAddress, pushToast],
  );

  const handleImportJson = useCallback(
    async (
      rawJson: string,
      mode: WatchlistImportMode,
      options?: Pick<WatchlistImportOptions, 'updateExistingMetadata'>,
    ) => {
      const res = await importJson(rawJson, mode, trackerDb, options);
      if (res.ok) {
        if ((mode === 'replace' && res.totalCount > 0) || res.addedCount > 0) {
          handleRefreshAll();
        }
        if (mode === 'replace') {
          const restoredCatCount = res.categories?.length ?? 0;
          pushToast({
            tone: 'success',
            title: `Watchlist diganti (${res.totalCount} wallet)`,
            description:
              restoredCatCount > 0
                ? `${restoredCatCount} kategori dipulihkan · Tersimpan aman ke Dexie`
                : res.skippedCount > 0
                  ? `${res.skippedCount} duplikat internal dilewati otomatis`
                  : 'Tersimpan aman ke Dexie IndexedDB',
          });
        } else if (
          res.addedCount > 0 ||
          (res.updatedCount ?? 0) > 0 ||
          (res.categoriesAddedCount ?? 0) > 0
        ) {
          const parts: string[] = [];
          if (res.addedCount > 0) parts.push(`${res.addedCount} baru`);
          if ((res.updatedCount ?? 0) > 0) parts.push(`${res.updatedCount ?? 0} diperbarui`);
          if ((res.categoriesAddedCount ?? 0) > 0) {
            parts.push(`${res.categoriesAddedCount ?? 0} kategori baru`);
          }
          pushToast({
            tone: 'success',
            title: `Impor selesai: ${parts.join(' · ')}`,
            description:
              res.skippedCount > 0
                ? `${res.skippedCount} duplikat dilewati · Total ${res.totalCount} wallet`
                : `Total ${res.totalCount} wallet tersimpan di Dexie`,
          });
        } else {
          pushToast({
            tone: 'warning',
            title: 'Tidak ada perubahan baru ditambahkan',
            description:
              res.skippedCount > 0
                ? `${res.skippedCount} alamat sudah ada di Watchlist (duplikat dilewati)`
                : 'Daftar wallet pada file JSON kosong.',
          });
        }
      }
      return res;
    },
    [importJson, handleRefreshAll, pushToast],
  );

  const handleLoadSeedWallets = useCallback(async () => {
    const seeds = createSeedWatchlistRecords();
    const { added } = await addWallets(seeds, trackerDb);
    if (added.length > 0) {
      const addedAddrs = added.map((w) => w.address);
      realtime.syncWalletsNow(addedAddrs);
      if (watchlistPnlBasis !== 'activeUPnl') {
        realtime.syncPortfolios({ addresses: addedAddrs });
      }
      selectAddress(added[0]!.address);
      pushToast({
        tone: 'success',
        title: `${added.length} wallet uji nyata dimuat`,
        description: 'Mencakup akun default, unifiedAccount, Borrow/Lend, dan HIP-3',
      });
    }
  }, [addWallets, realtime, watchlistPnlBasis, selectAddress, pushToast]);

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

  const walletLabel =
    activeWalletRecord?.label ??
    (effectiveAddress ? `Wallet ${shortenAddress(effectiveAddress)}` : 'Watchlist');

  const isDashboardProvisional =
    dashboardScopedWallets.length > 0 &&
    dashboardOverviewSummary.positionsSyncedCount < dashboardScopedWallets.length;

  const activeScopeOption = useMemo(() => {
    if (effectiveDashboardScope.startsWith('cat:')) {
      const catId = effectiveDashboardScope.slice(4);
      const matched = categories.find((c) => c.id === catId);
      if (matched) {
        return {
          value: effectiveDashboardScope,
          label: matched.name,
          description: 'Kategori buatan Anda',
        };
      }
    }
    return (
      DASHBOARD_SCOPE_OPTIONS.find((opt) => opt.value === effectiveDashboardScope) ??
      DASHBOARD_SCOPE_OPTIONS[0]!
    );
  }, [effectiveDashboardScope, categories]);

  const legacyTopSection: TopNavSection =
    activePage === 'wallets' || activePage === 'walletDetail'
      ? 'wallet'
      : activePage === 'activityRisk'
        ? activityRiskTab === 'risk'
          ? 'risk'
          : 'activity'
        : 'overview';

  const topBreadcrumbs = useMemo<TopBarBreadcrumbItem[]>(() => {
    switch (activePage) {
      case 'dashboard':
        return [{ label: 'Dashboard' }, { label: 'Ringkasan Whale' }];
      case 'wallets':
        return [{ label: 'Daftar Wallet' }];
      case 'consensus':
        return [{ label: 'Konsensus Pasar' }];
      case 'activityRisk':
        return [{ label: 'Aktivitas & Risiko' }];
      case 'settings':
        return [{ label: 'Pengaturan' }];
      case 'walletDetail':
        return [
          { label: 'Daftar Wallet', onClick: () => navigateToPage('wallets') },
          { label: walletLabel },
        ];
    }
  }, [activePage, walletLabel, navigateToPage]);

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex overflow-x-clip">
      {/* Collapsible Left Sidebar — 5 Distinct Pages + Bottom Sync Dock & Backup JSON */}
      <AppSidebar
        activePage={activePage}
        totalWallets={wallets.length}
        positionsSyncedCount={fullOverviewSummary.positionsSyncedCount}
        highLiqRiskCount={fullOverviewSummary.highLiqRiskPositionCount}
        excludeMarketMakers={excludeMarketMakers}
        isLeader={realtime.isLeader}
        wsStatus={realtime.wsStatus}
        sweepIntervalMode={sweepIntervalMode}
        collapsed={isSidebarCollapsed}
        mobileOpen={isMobileSidebarOpen}
        onToggleCollapse={handleToggleSidebarCollapse}
        onCloseMobile={handleCloseMobileSidebar}
        onSelectPage={navigateToPage}
        onOpenBackupModal={handleOpenBackupModal}
        onChangeSweepIntervalMode={handleChangeSweepIntervalMode}
        onRefreshAll={handleRefreshAll}
        onCancelSweep={realtime.stopRefreshAll}
        onTakeOverLeadership={handleTakeOverLeadership}
      />

      {/* Right Workspace Column */}
      <div className="flex-1 min-w-0 flex flex-col pb-[calc(74px+env(safe-area-inset-bottom))] lg:pb-4 lg:pr-4">
        <AppTopBar
          shellMode="sidebar"
          breadcrumbs={topBreadcrumbs}
          activeSection={legacyTopSection}
          wallets={wallets}
          snapshotsByAddress={snapshotsByAddress}
          portfoliosByAddress={portfoliosByAddress}
          pnlBasis={watchlistPnlBasis}
          searchableCoins={searchableCoins}
          selectedAddress={effectiveAddress}
          highLiqRiskCount={fullOverviewSummary.highLiqRiskPositionCount}
          totalWallets={wallets.length}
          mmWalletCount={fullOverviewSummary.mmWalletCount}
          nonMmWalletCount={fullOverviewSummary.nonMmWalletCount}
          positionsSyncedCount={fullOverviewSummary.positionsSyncedCount}
          nonMmFillsSyncedCount={fullOverviewSummary.nonMmFillsSyncedCount}
          ledgerSyncedCount={fullOverviewSummary.ledgerSyncedCount}
          isLeader={realtime.isLeader}
          wsStatus={realtime.wsStatus}
          sweepIntervalMode={sweepIntervalMode}
          hideBalances={uiPrefs.hideBalances}
          excludeMarketMakers={excludeMarketMakers}
          onOpenQuickJump={handleOpenQuickJump}
          onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
          onOpenSidebar={handleOpenMobileSidebar}
          onSelectCoin={handleNavigateToConsensus}
          onSelectSection={(sec) => {
            if (sec === 'wallet') navigateToPage('wallets');
            else if (sec === 'risk') handleNavigateToActivityRisk('risk');
            else if (sec === 'activity') handleNavigateToActivityRisk('feed');
            else navigateToPage('dashboard');
          }}
          onSelectAddress={(addr) => openWalletDetail(addr, { tab: 'perp' })}
          onOpenMobileWatchlist={handleOpenMobileSidebar}
          onOpenAddModal={handleOpenAddModal}
          onToggleHideBalances={handleToggleHideBalances}
          onChangeSweepIntervalMode={handleChangeSweepIntervalMode}
          onRefreshAll={handleRefreshAll}
          onCancelSweep={realtime.stopRefreshAll}
          onTakeOverLeadership={handleTakeOverLeadership}
        />

        {/* Framed Matte `#121215` Main Canvas */}
        <div className="flex-1 min-w-0 flex flex-col matte-content-shell lg:rounded-[18px] overflow-x-clip">
          {realtime.isPassive ? (
            <PassiveModeBanner onTakeOver={handleTakeOverLeadership} />
          ) : null}

          {/* Restored Previous Dashboard ContentHeader (ONLY on Dashboard so other pages stay distinct!) */}
          {activePage === 'dashboard' ? (
            <div>
              <ContentHeader
                breadcrumbs={[{ label: 'Dashboard' }, { label: 'Ringkasan Whale' }]}
                title="Ringkasan Whale"
                minEquityUsd={watchlistMinEquityUsd}
                pnlFilter={watchlistPnlFilter}
                pnlBasis={watchlistPnlBasis}
                excludeMarketMakers={excludeMarketMakers}
                isLeader={realtime.isLeader}
                rightMetaText={`${activeScopeOption.label} · ${dashboardScopedWallets.length}/${wallets.length} wallet · Read-Only`}
                onChangeMinEquityUsd={handleChangeWatchlistMinEquityUsd}
                onChangePnlFilter={handleChangeWatchlistPnlFilter}
                onChangePnlBasis={handleChangeWatchlistPnlBasis}
                onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
                onRefreshPortfolios={handleRefreshPortfolios}
                onResetFilters={handleResetWatchlistFilters}
              />

              {/* Compact Dashboard Scope Selector Strip */}
              <div className="px-4 sm:px-6 pb-3 flex flex-wrap items-center justify-between gap-2">
                <div ref={dashboardScopeRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setDashboardScopeOpen((prev) => !prev)}
                    aria-haspopup="listbox"
                    aria-expanded={dashboardScopeOpen}
                    className="h-[38px] sm:h-[30px] px-3.5 sm:px-3 rounded-full bg-[#18181D] hover:bg-surface-elevated border border-border-default inline-flex items-center gap-2 text-[12px] sm:text-[11.5px] font-medium text-text-body hover:text-text-primary transition-colors cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5 text-text-muted shrink-0" aria-hidden="true" />
                    <span>Cakupan: {activeScopeOption.label}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-text-muted transition-transform ${
                        dashboardScopeOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {dashboardScopeOpen ? (
                    <div
                      role="listbox"
                      aria-label="Pilih cakupan Dashboard"
                      className="absolute left-0 top-[calc(100%+6px)] w-[256px] rounded-[14px] bg-[#16161B] border border-white/[0.12] shadow-2xl p-1.5 z-50"
                    >
                      {DASHBOARD_SCOPE_OPTIONS.map((opt) => {
                        const selected = opt.value === effectiveDashboardScope;
                        const count =
                          opt.value === 'ALL'
                            ? scopeCounts.all
                            : opt.value === 'PINNED'
                              ? scopeCounts.pinned
                              : scopeCounts.whale10m;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => {
                              setDashboardScope(opt.value);
                              setDashboardScopeOpen(false);
                            }}
                            className={`w-full px-2.5 py-2 rounded-[9px] flex items-start justify-between gap-2 text-left transition-colors cursor-pointer ${
                              selected
                                ? 'bg-surface-elevated text-text-primary'
                                : 'text-text-secondary hover:bg-white/[0.04] hover:text-text-primary'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-[12px] font-medium">
                                {opt.label}{' '}
                                <span className="text-[10.5px] text-text-muted num-mono">
                                  ({count})
                                </span>
                              </div>
                              <div className="text-[10.5px] text-text-muted mt-0.5">
                                {opt.description}
                              </div>
                            </div>
                            {selected ? (
                              <Check className="w-3.5 h-3.5 text-text-primary mt-0.5 shrink-0" />
                            ) : null}
                          </button>
                        );
                      })}

                      {categories.length > 0 ? (
                        <div className="mt-1 pt-1 border-t border-white/[0.07] max-h-[210px] overflow-y-auto overscroll-contain">
                          <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.06em] text-text-dim">
                            Kategori Anda
                          </div>
                          {categories.map((cat) => {
                            const scopeVal: DashboardWalletScope = `cat:${cat.id}`;
                            const selected = effectiveDashboardScope === scopeVal;
                            const count = scopeCounts.byCategory.get(cat.id) ?? 0;
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onClick={() => {
                                  setDashboardScope(scopeVal);
                                  setDashboardScopeOpen(false);
                                }}
                                className={`w-full px-2.5 py-2 rounded-[9px] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-surface-elevated text-text-primary'
                                    : 'text-text-secondary hover:bg-white/[0.04] hover:text-text-primary'
                                }`}
                              >
                                <span className="text-[12px] font-medium truncate">
                                  {cat.name}{' '}
                                  <span className="text-[10.5px] text-text-muted num-mono">
                                    ({count})
                                  </span>
                                </span>
                                {selected ? (
                                  <Check className="w-3.5 h-3.5 text-text-primary shrink-0" />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <main
            className={`flex-1 w-full px-4 sm:px-6 pb-6 min-w-0 ${
              activePage === 'dashboard' ? 'pt-1' : 'pt-5 sm:pt-6'
            }`}
          >
            {activePage === 'dashboard' ? (
              <DashboardPage
                wallets={dashboardScopedWallets}
                totalWatchlistCount={wallets.length}
                scopeLabel={activeScopeOption.label}
                snapshotsByAddress={snapshotsByAddress}
                portfoliosByAddress={portfoliosByAddress}
                kpis={dashboardOverviewSummary}
                consensus={dashboardMarketConsensus}
                isPositionsProvisional={isDashboardProvisional}
                excludeMarketMakers={excludeMarketMakers}
                pnlBasis={watchlistPnlBasis}
                sortBy={watchlistSortBy}
                isLeader={realtime.isLeader}
                hideBalances={uiPrefs.hideBalances}
                onChangeSortBy={handleChangeWatchlistSort}
                onOpenAddModal={handleOpenAddModal}
                onOpenBackupModal={handleOpenBackupModal}
                onRefreshAll={handleRefreshAll}
                onLoadSeedWallets={handleLoadSeedWalletsClick}
                onResetScopeAndFilters={() => {
                  setDashboardScope('ALL');
                  handleResetWatchlistFilters();
                }}
                onNavigateToWallets={() => navigateToPage('wallets')}
                onNavigateToWalletDetail={(addr) => openWalletDetail(addr, { tab: 'perp' })}
                onNavigateToConsensus={handleNavigateToConsensus}
              />
            ) : activePage === 'wallets' ? (
              <WalletDirectoryView
                wallets={wallets}
                categories={categories}
                activeSectionId={activeDirectorySection}
                snapshotsByAddress={snapshotsByAddress}
                portfoliosByAddress={portfoliosByAddress}
                selectedAddress={effectiveAddress}
                isLeader={realtime.isLeader}
                hideBalances={uiPrefs.hideBalances}
                excludeMarketMakers={excludeMarketMakers}
                whaleThresholdUsd={whaleThresholdUsd}
                query={watchlistSearchQuery}
                filter={watchlistFilter}
                minEquityUsd={watchlistMinEquityUsd}
                pnlFilter={watchlistPnlFilter}
                pnlBasis={directorySectionSort.pnlBasis}
                sortBy={directorySectionSort.sortBy}
                sortDirection={directorySectionSort.sortDirection}
                onChangeSection={handleChangeDirectorySection}
                onOpenCreateCategory={handleOpenCreateCategory}
                onOpenEditCategory={handleOpenEditCategory}
                onOpenManageCategories={handleOpenManageCategories}
                onChangeQuery={setWatchlistSearchQuery}
                onChangeFilter={handleChangeWatchlistFilter}
                onChangeMinEquityUsd={handleChangeWatchlistMinEquityUsd}
                onChangePnlFilter={handleChangeWatchlistPnlFilter}
                onChangePnlBasis={handleChangeDirectoryPnlBasis}
                onChangeSortBy={handleChangeDirectorySortBy}
                onChangeSortDirection={handleChangeDirectorySortDirection}
                onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
                onResetFilters={handleResetWatchlistFilters}
                onRefreshPortfolios={handleRefreshPortfolios}
                onTogglePin={(w) => void handleTogglePinWithLimitHint(w)}
                onSelectWallet={(addr) => openWalletDetail(addr, { tab: 'perp' })}
                onOpenEditModal={handleOpenEditModal}
                onOpenAddModal={handleOpenAddModal}
                onOpenBackupModal={handleOpenBackupModal}
                onLoadSeedWallets={handleLoadSeedWalletsClick}
              />
            ) : activePage === 'consensus' ? (
              <ConsensusPage
                wallets={wallets}
                categories={categories}
                snapshots={liveSnapshots}
                spotLookup={cachedSpotLookup}
                kpis={fullOverviewSummary}
                consensus={fullMarketConsensus}
                excludeMarketMakers={excludeMarketMakers}
                hideBalances={uiPrefs.hideBalances}
                whaleThresholdUsd={whaleThresholdUsd}
                initialCoin={focusedConsensusCoin}
                onClearInitialCoin={handleClearFocusedCoin}
                onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
                onSelectWallet={(addr, tab) => openWalletDetail(addr, { tab })}
              />
            ) : activePage === 'activityRisk' ? (
              <ActivityRiskPage
                activeTab={activityRiskTab}
                onChangeTab={handleChangeActivityRiskTab}
                wallets={wallets}
                categories={categories}
                selectedCategoryFilter={activityCategoryFilter}
                onChangeCategoryFilter={handleChangeActivityCategoryFilter}
                feedSortBy={activityFeedSort}
                onChangeFeedSortBy={handleChangeActivityFeedSort}
                liqRiskSortBy={liqRiskSort}
                onChangeLiqRiskSortBy={handleChangeLiqRiskSort}
                snapshots={liveSnapshots}
                spotLookup={cachedSpotLookup}
                kpis={fullOverviewSummary}
                feedRefreshSignal={feedRefreshSignal}
                excludeMarketMakers={excludeMarketMakers}
                hideBalances={uiPrefs.hideBalances}
                whaleThresholdUsd={whaleThresholdUsd}
                defaultFeedMinNotionalUsd={feedMinNotionalUsd}
                onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
                onMonitorAddress={(addr) => void handleMonitorAddress(addr)}
                onNavigateToWallet={(target) =>
                  openWalletDetail(target.address, {
                    tab: target.tab,
                    scrollToTransfers: target.scrollToTransfers,
                  })
                }
              />
            ) : activePage === 'settings' ? (
              <div className="space-y-4">
                <div>
                  <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-text-primary leading-tight">
                    Pengaturan
                  </h1>
                  <p className="text-[12.5px] text-text-muted mt-0.5">
                    Atur standar pemantauan whale, sinkronisasi, kategori wallet, pemeliharaan cache
                    harian, dan cadangan JSON lokal.
                  </p>
                </div>
                <SettingsPage
                  wallets={wallets}
                  categories={categories}
                  walletCount={wallets.length}
                  pinnedCount={totalPinnedCount}
                  mmWalletCount={fullOverviewSummary.mmWalletCount}
                  positionsSyncedCount={fullOverviewSummary.positionsSyncedCount}
                  isLeader={realtime.isLeader}
                  wsStatus={realtime.wsStatus}
                  sweepIntervalMode={sweepIntervalMode}
                  excludeMarketMakers={excludeMarketMakers}
                  hideBalances={uiPrefs.hideBalances}
                  pnlBasis={watchlistPnlBasis}
                  whaleThresholdUsd={whaleThresholdUsd}
                  feedMinNotionalUsd={feedMinNotionalUsd}
                  onChangeSweepIntervalMode={handleChangeSweepIntervalMode}
                  onToggleExcludeMarketMakers={handleToggleExcludeMarketMakers}
                  onToggleHideBalances={handleToggleHideBalances}
                  onChangePnlBasis={handleChangeWatchlistPnlBasis}
                  onChangeWhaleThresholdUsd={handleChangeWhaleThresholdUsd}
                  onChangeFeedMinNotionalUsd={handleChangeFeedMinNotionalUsd}
                  onOpenCreateCategory={handleOpenCreateCategory}
                  onOpenEditCategory={handleOpenEditCategory}
                  onDeleteCategory={handleDeleteCategory}
                  onRefreshAll={handleRefreshAll}
                  onCancelSweep={realtime.stopRefreshAll}
                  onRefreshPortfolios={handleRefreshPortfolios}
                  onTakeOverLeadership={handleTakeOverLeadership}
                  onClearDailyCache={handleClearDailyCache}
                  onExportJson={exportJson}
                  onOpenImportModal={handleOpenImportOnlyModal}
                  onLoadSeedWallets={handleLoadSeedWalletsClick}
                />
              </div>
            ) : !effectiveAddress ? (
              <div className="rounded-[18px] bg-surface-panel border border-white/[0.075] px-6 py-20 text-center space-y-4">
                <div className="w-11 h-11 rounded-[12px] bg-surface-elevated border border-border-default mx-auto flex items-center justify-center text-text-muted">
                  <Inbox className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-[17px] font-semibold text-text-primary">
                    Belum Ada Wallet Dipilih
                  </h2>
                  <p className="text-[12.5px] text-text-secondary max-w-[440px] mx-auto">
                    Tambahkan alamat 0x... melalui Smart Paste, atau muat 22 alamat uji nyata
                    Hyperliquid untuk mulai memantau.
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
              <div className="space-y-4 min-w-0">
                {wallet.error ? (
                  <div className="rounded-[14px] overflow-hidden border border-white/[0.08]">
                    <FriendlyErrorBanner message={wallet.error} onRetry={wallet.refresh} />
                  </div>
                ) : null}

                {wallet.borrowLendError && !wallet.error ? (
                  <div className="rounded-[12px] bg-[#1E180D] border border-[#F59E0B]/30 px-5 py-3 text-[12px] text-[#FDE68A]">
                    Status saldo masih ditandai <strong>belum lengkap</strong> karena{' '}
                    <code className="num-mono">borrowLendUserState</code> gagal dimuat:{' '}
                    {wallet.borrowLendError}
                  </div>
                ) : null}

                {wallet.fillsPagination ? (
                  <div className="rounded-[14px] overflow-hidden border border-white/[0.08]">
                    <FillsCapWarningBanner pagination={wallet.fillsPagination} />
                  </div>
                ) : null}

                {wallet.isLoading ? (
                  <div className="rounded-[16px] bg-surface-panel border border-white/[0.075] overflow-hidden">
                    <WalletLoadingSkeleton />
                  </div>
                ) : wallet.equity ? (
                  <>
                    <WalletHeader
                      address={wallet.address}
                      label={walletLabel}
                      note={activeWalletRecord?.note}
                      tags={activeWalletRecord?.tags}
                      categories={categories}
                      walletCategoryIds={activeWalletRecord?.categoryIds}
                      pinned={Boolean(activeWalletRecord?.pinned)}
                      isMarketMaker={isMarketMakerWallet(activeWalletRecord)}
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
                      isBorrowLendLoading={wallet.isBorrowLendLoading}
                      backLabel={BACK_LABEL_BY_PAGE[returnPage]}
                      totalWallets={wallets.length}
                      onBackToList={handleBackFromWalletDetail}
                      onPrevWallet={orderedWatchlistAddresses.length > 1 ? handlePrevWallet : undefined}
                      onNextWallet={orderedWatchlistAddresses.length > 1 ? handleNextWallet : undefined}
                      onTogglePin={() => {
                        if (activeWalletRecord) {
                          void handleTogglePinWithLimitHint(activeWalletRecord);
                        }
                      }}
                      onToggleWalletCategory={
                        activeWalletRecord
                          ? (catId) => void handleToggleWalletCategory(activeWalletRecord.address, catId)
                          : undefined
                      }
                      onOpenCreateCategory={handleOpenCreateCategory}
                      onOpenManageCategories={handleOpenManageCategories}
                      onOpenEdit={() => {
                        if (activeWalletRecord) {
                          setEditingWallet(activeWalletRecord);
                        }
                      }}
                      onRefresh={wallet.refresh}
                    />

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
                      pnlBasis={watchlistPnlBasis}
                    />

                    {wallet.isWalletIdle ? (
                      <div className="rounded-[14px] overflow-hidden border border-white/[0.08]">
                        <WalletIdleEmptyState
                          label={walletLabel}
                          address={wallet.address}
                          accountValueUsd={wallet.equity.accountValueUsd}
                          hideBalances={uiPrefs.hideBalances}
                        />
                      </div>
                    ) : null}

                    {/* Positions, Spot, Orders, Activity & Sub-Accounts lifted immediately below KPIs (`T5`) */}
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

                    {/* Allocation & Dry Powder + PnL / Equity Curve */}
                    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,34fr)_minmax(0,66fr)] gap-4">
                      <WalletAllocationPanel
                        equity={wallet.equity}
                        positionCount={wallet.positions.length}
                        subAccountCount={subAccountCount}
                        hideBalances={uiPrefs.hideBalances}
                      />

                      <PnlChart
                        windowData={activePortfolioWindow}
                        period={portfolioPeriod}
                        scope={portfolioScope}
                        hideBalances={uiPrefs.hideBalances}
                        onChangePeriod={handleChangePortfolioPeriod}
                        onChangeScope={handleChangePortfolioScope}
                      />
                    </div>
                  </>
                ) : null}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Modals */}
      <QuickJumpModal
        open={isQuickJumpOpen}
        wallets={wallets}
        snapshotsByAddress={snapshotsByAddress}
        portfoliosByAddress={portfoliosByAddress}
        searchableCoins={searchableCoins}
        pnlBasis={watchlistPnlBasis}
        hideBalances={uiPrefs.hideBalances}
        onClose={handleCloseQuickJump}
        onSelectWallet={(addr) => openWalletDetail(addr, { tab: 'perp' })}
        onSelectCoin={handleNavigateToConsensus}
        onOpenAddModal={handleOpenAddModal}
        onOpenBackupModal={handleOpenBackupModal}
        onOpenSettingsModal={() => navigateToPage('settings')}
        onToggleHideBalances={handleToggleHideBalances}
      />

      <AddWalletSmartPasteModal
        open={isAddModalOpen}
        existingAddresses={existingAddresses}
        existingWallets={existingWalletHints}
        onClose={handleCloseAddModal}
        onAddWallets={handleAddSmartPaste}
      />

      <EditWalletModal
        wallet={editingWallet}
        categories={categories}
        totalPinnedCount={totalPinnedCount}
        onClose={handleCloseEditModal}
        onCreateCategory={(input) => handleCreateCategory(input)}
        onSave={handleSaveEdit}
        onDelete={handleDeleteWallet}
      />

      <CategoryManagerModal
        mode={categoryModalMode}
        categories={categories}
        wallets={wallets}
        onClose={handleCloseCategoryModal}
        onCreateCategory={handleCreateCategory}
        onUpdateCategory={handleUpdateCategory}
        onDeleteCategory={handleDeleteCategory}
      />

      <BackupJsonModal
        open={backupModalMode !== null}
        focusMode={backupModalMode ?? 'both'}
        walletCount={wallets.length}
        categoryCount={categories.length}
        existingAddresses={existingAddresses}
        onClose={handleCloseBackupModal}
        onExportJson={exportJson}
        onImportJson={handleImportJson}
      />

      {/* Thumb-friendly Mobile Bottom Nav (< lg) */}
      <MobilePageBottomNav
        activePage={activePage}
        walletsCount={wallets.length}
        highLiqRiskCount={fullOverviewSummary.highLiqRiskPositionCount}
        onSelectPage={navigateToPage}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
