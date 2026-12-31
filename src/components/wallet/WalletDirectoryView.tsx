import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowDownUp,
  ArrowDownWideNarrow,
  ArrowUp,
  ArrowUpNarrowWide,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Inbox,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  X,
} from 'lucide-react';
import {
  filterAndSortWatchlist,
  getSnapshotMarginUsedUsd,
  getWalletPnlValue,
  isMarketMakerWallet,
  walletHasCategory,
  WATCHLIST_PNL_BASIS_META,
  type ParsedPerpPosition,
  type WalletCategory,
  type WatchlistFilterMode,
  type WatchlistPnlBasis,
  type WatchlistPnlFilter,
  type WatchlistRowWithSnapshot,
  type WatchlistSortMode,
} from '../../domain';
import type {
  PortfolioCacheRecord,
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type {
  WalletSectionId,
  WatchlistSortDirection,
} from '../../store/watchlistStore';
import { formatCompactUsd, shortenAddress } from '../../utils/format';
import { Button, InfoTooltip, SearchInput } from '../ui/Primitives';
import {
  EQUITY_PRESETS,
  getWatchlistSortLabel,
  parseFlexibleUsdInput,
  PNL_BASIS_OPTIONS,
} from './WatchlistFilterControls';

export interface WalletDirectoryViewProps {
  wallets: readonly WatchlistWalletRecord[];
  categories: readonly WalletCategory[];
  activeSectionId: WalletSectionId;
  snapshotsByAddress: ReadonlyMap<string, WalletSnapshotRecord>;
  portfoliosByAddress?: ReadonlyMap<string, PortfolioCacheRecord>;
  selectedAddress: string | null;
  isLeader?: boolean;
  hideBalances: boolean;
  excludeMarketMakers?: boolean;
  whaleThresholdUsd?: number;
  query: string;
  filter: WatchlistFilterMode;
  minEquityUsd: number;
  pnlFilter: WatchlistPnlFilter;
  pnlBasis?: WatchlistPnlBasis;
  sortBy: WatchlistSortMode;
  sortDirection: WatchlistSortDirection;
  onChangeSection: (sectionId: WalletSectionId) => void;
  onOpenCreateCategory: () => void;
  onOpenEditCategory: (categoryId: string) => void;
  onOpenManageCategories: () => void;
  onChangeQuery: (query: string) => void;
  onChangeFilter: (filter: WatchlistFilterMode) => void;
  onChangeMinEquityUsd: (minUsd: number) => void;
  onChangePnlFilter: (pnlFilter: WatchlistPnlFilter) => void;
  onChangePnlBasis?: (basis: WatchlistPnlBasis) => void;
  onChangeSortBy: (sortBy: WatchlistSortMode) => void;
  onChangeSortDirection: (dir: WatchlistSortDirection) => void;
  onToggleExcludeMarketMakers?: () => void;
  onResetFilters: () => void;
  onRefreshPortfolios?: () => void;
  onTogglePin?: (wallet: WatchlistWalletRecord) => void;
  onSelectWallet: (address: string) => void;
  onOpenEditModal: (wallet: WatchlistWalletRecord) => void;
  onOpenAddModal: () => void;
  onOpenBackupModal: () => void;
  onLoadSeedWallets: () => void;
}

const SORT_KEYS: readonly WatchlistSortMode[] = [
  'accountValue',
  'uPnl',
  'marginUsed',
  'lastActive',
  'addedAt',
];

const MARKET_CATEGORY_OPTIONS: ReadonlyArray<{
  id: 'ALL' | 'PERP' | 'SPOT';
  label: string;
}> = [
  { id: 'ALL', label: 'Semua Pasar' },
  { id: 'PERP', label: 'Perp Aktif' },
  { id: 'SPOT', label: 'Spot Non-Stable' },
];

const PNL_FILTER_OPTIONS: ReadonlyArray<{ value: WatchlistPnlFilter; label: string }> = [
  { value: 'ALL', label: 'Semua' },
  { value: 'PROFIT', label: 'Profit' },
  { value: 'LOSS', label: 'Rugi' },
];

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

function getFeaturedPosition(
  snapshot: WalletSnapshotRecord | null,
  query: string,
): { pos: ParsedPerpPosition; matchedQuery: boolean } | null {
  if (!snapshot || snapshot.positions.length === 0) return null;
  const q = query.trim().toLowerCase();
  if (q) {
    let matchedBest: ParsedPerpPosition | null = null;
    for (const p of snapshot.positions) {
      const hit =
        p.ticker.toLowerCase().includes(q) ||
        p.coin.toLowerCase().includes(q) ||
        (p.hip3Badge?.toLowerCase().includes(q) ?? false);
      if (hit && (!matchedBest || p.positionValueUsd > matchedBest.positionValueUsd)) {
        matchedBest = p;
      }
    }
    if (matchedBest) return { pos: matchedBest, matchedQuery: true };
  }

  let best = snapshot.positions[0]!;
  for (let i = 1; i < snapshot.positions.length; i++) {
    if (snapshot.positions[i]!.positionValueUsd > best.positionValueUsd) {
      best = snapshot.positions[i]!;
    }
  }
  return { pos: best, matchedQuery: false };
}

function getNetPerpSummary(snapshot: WalletSnapshotRecord | null): {
  totalUsd: number;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
} | null {
  if (!snapshot) return null;
  const longUsd = Number.isFinite(snapshot.perpLongUsd) ? snapshot.perpLongUsd : 0;
  const shortUsd = Number.isFinite(snapshot.perpShortUsd) ? snapshot.perpShortUsd : 0;
  const totalUsd = longUsd + shortUsd;
  if (totalUsd <= 1e-6) return null;
  const net = longUsd - shortUsd;
  const bias: 'LONG' | 'SHORT' | 'NEUTRAL' =
    Math.abs(net) < totalUsd * 0.05 ? 'NEUTRAL' : net > 0 ? 'LONG' : 'SHORT';
  return { totalUsd, bias };
}

function formatEditableUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1_000_000 && value % 1_000_000 === 0) return `${value / 1_000_000}M`;
  if (value >= 1_000 && value % 1_000 === 0) return `${value / 1_000}K`;
  return String(Math.round(value));
}

const DESKTOP_ROW_HEIGHT = 72;
const MOBILE_CARD_HEIGHT = 156;

/**
 * Page 2 — `Daftar Wallet` (Focused Productivity Screener & Working Directory):
 * - Dynamic section bar: `Semua`, `Dibintangi`, + user-created custom categories + `+ Kategori`
 * - Strictly flat ordering in `Semua` (and every section) — never forces starred wallets to top
 * - Independent sort state per section (`sortBy`, `sortDirection`, `pnlBasis` persisted in localStorage)
 * - Combinable Smart Filter presets (`Mega Whale`, `Posisi Aktif`, `Lagi Profit`, `Lagi Rugi`) on any section
 * - Full-window `@tanstack/react-virtual` list (zero double-scrollbar, zero mobile horizontal overflow)
 */
export const WalletDirectoryView = memo(function WalletDirectoryView({
  wallets,
  categories,
  activeSectionId,
  snapshotsByAddress,
  portfoliosByAddress,
  selectedAddress,
  isLeader = true,
  hideBalances,
  excludeMarketMakers = false,
  whaleThresholdUsd = 10_000_000,
  query,
  filter,
  minEquityUsd,
  pnlFilter,
  pnlBasis = 'activeUPnl',
  sortBy,
  sortDirection,
  onChangeSection,
  onOpenCreateCategory,
  onOpenEditCategory,
  onOpenManageCategories,
  onChangeQuery,
  onChangeFilter,
  onChangeMinEquityUsd,
  onChangePnlFilter,
  onChangePnlBasis,
  onChangeSortBy,
  onChangeSortDirection,
  onToggleExcludeMarketMakers,
  onResetFilters,
  onRefreshPortfolios,
  onTogglePin,
  onSelectWallet,
  onOpenEditModal,
  onOpenAddModal,
  onOpenBackupModal,
  onLoadSeedWallets,
}: WalletDirectoryViewProps) {
  const desktopListRef = useRef<HTMLDivElement | null>(null);
  const mobileListRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const isEditingUsdRef = useRef(false);

  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [customUsdText, setCustomUsdText] = useState(() => formatEditableUsd(minEquityUsd));
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [desktopScrollMargin, setDesktopScrollMargin] = useState(0);
  const [mobileScrollMargin, setMobileScrollMargin] = useState(0);

  const categoryById = useMemo(() => {
    const map = new Map<string, WalletCategory>();
    for (const cat of categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  // Resolve active section safely (falls back to ALL if custom category was removed)
  const resolvedSectionId: WalletSectionId =
    activeSectionId === 'ALL' || activeSectionId === 'PINNED' || categoryById.has(activeSectionId)
      ? activeSectionId
      : 'ALL';

  const activeCustomCategory =
    resolvedSectionId !== 'ALL' && resolvedSectionId !== 'PINNED'
      ? (categoryById.get(resolvedSectionId) ?? null)
      : null;

  const effectiveMarketFilter: WatchlistFilterMode = filter === 'PINNED' ? 'ALL' : filter;

  useEffect(() => {
    if (!isEditingUsdRef.current) {
      setCustomUsdText(formatEditableUsd(minEquityUsd));
    }
  }, [minEquityUsd]);

  useEffect(() => {
    if (!filterPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setFilterPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterPopoverOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [filterPopoverOpen]);

  useEffect(() => {
    if (!mobileSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileSheetOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileSheetOpen]);

  const pnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];
  const whaleLabel = formatCompactUsd(whaleThresholdUsd);

  // Respect global `Tanpa MM` consistently on Daftar Wallet
  const mmHiddenCount = useMemo(() => {
    if (!excludeMarketMakers) return 0;
    let count = 0;
    for (const w of wallets) {
      if (isMarketMakerWallet(w)) count++;
    }
    return count;
  }, [wallets, excludeMarketMakers]);

  const visibleBaseWallets = useMemo(
    () => (excludeMarketMakers ? wallets.filter((w) => !isMarketMakerWallet(w)) : wallets),
    [wallets, excludeMarketMakers],
  );

  // Section counts across `Semua`, `Dibintangi`, and every user-created category
  const sectionCounts = useMemo(() => {
    let pinned = 0;
    const byCategory = new Map<string, number>();
    for (const w of visibleBaseWallets) {
      if (w.pinned) pinned++;
      for (const catId of w.categoryIds ?? []) {
        byCategory.set(catId, (byCategory.get(catId) ?? 0) + 1);
      }
    }
    return {
      all: visibleBaseWallets.length,
      pinned,
      byCategory,
    };
  }, [visibleBaseWallets]);

  // Base wallets belonging to the currently active section (before smart presets / search)
  const sectionBaseWallets = useMemo(() => {
    if (resolvedSectionId === 'ALL') return visibleBaseWallets;
    if (resolvedSectionId === 'PINNED') {
      return visibleBaseWallets.filter((w) => w.pinned);
    }
    return visibleBaseWallets.filter((w) => walletHasCategory(w, resolvedSectionId));
  }, [visibleBaseWallets, resolvedSectionId]);

  // Collect custom tags for filter popover (scoped to visibleBaseWallets)
  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of visibleBaseWallets) {
      for (const rawTag of w.tags) {
        const tag = rawTag.trim();
        if (!tag) continue;
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
  }, [visibleBaseWallets]);

  useEffect(() => {
    if (
      selectedTag &&
      !availableTags.some((item) => item.tag.toLowerCase() === selectedTag.toLowerCase())
    ) {
      setSelectedTag(null);
    }
  }, [availableTags, selectedTag]);

  // Live counters for combinable Smart Filter chips scoped to the active section
  const presetCounts = useMemo(() => {
    let whale = 0;
    let profit = 0;
    let loss = 0;
    let active = 0;
    let pnlLoaded = 0;

    for (const w of sectionBaseWallets) {
      const addr = w.address.trim().toLowerCase();
      const snap = snapshotsByAddress.get(addr) ?? null;
      const port = portfoliosByAddress?.get(addr) ?? null;
      if (
        snap &&
        Number.isFinite(snap.accountValueUsd) &&
        snap.accountValueUsd >= whaleThresholdUsd
      ) {
        whale++;
      }
      if (
        snap &&
        (snap.positions.length > 0 || snap.perpLongUsd + snap.perpShortUsd > 1e-6)
      ) {
        active++;
      }
      const pnlVal = getWalletPnlValue({ snapshot: snap, portfolioRecord: port, pnlBasis });
      if (pnlVal !== null) {
        pnlLoaded++;
        if (pnlVal > 1e-6) profit++;
        else if (pnlVal < -1e-6) loss++;
      }
    }

    return {
      totalInSection: sectionBaseWallets.length,
      whale,
      profit,
      loss,
      active,
      pnlLoaded,
    };
  }, [
    sectionBaseWallets,
    snapshotsByAddress,
    portfoliosByAddress,
    pnlBasis,
    whaleThresholdUsd,
  ]);

  // Strictly FLAT ordering (`pinFirst: false`) governed purely by the active section's sort state!
  const filteredRows = useMemo(
    () =>
      filterAndSortWatchlist(wallets, snapshotsByAddress, {
        query,
        filter: effectiveMarketFilter,
        pinnedOnly: resolvedSectionId === 'PINNED',
        categoryId: activeCustomCategory ? activeCustomCategory.id : null,
        excludeMarketMakers,
        matchPositionCoins: true,
        minEquityUsd,
        pnlFilter,
        pnlBasis,
        portfoliosByAddress,
        tag: selectedTag,
        sortBy,
        sortDirection,
        pinFirst: false,
      }),
    [
      wallets,
      snapshotsByAddress,
      portfoliosByAddress,
      query,
      effectiveMarketFilter,
      resolvedSectionId,
      activeCustomCategory,
      excludeMarketMakers,
      minEquityUsd,
      pnlFilter,
      pnlBasis,
      selectedTag,
      sortBy,
      sortDirection,
    ],
  );

  const filteredTotals = useMemo(() => {
    let totalEquity = 0;
    let totalMargin = 0;
    for (const row of filteredRows) {
      if (row.snapshot && Number.isFinite(row.snapshot.accountValueUsd)) {
        totalEquity += row.snapshot.accountValueUsd;
      }
      totalMargin += getSnapshotMarginUsedUsd(row.snapshot);
    }
    return { totalEquity, totalMargin };
  }, [filteredRows]);

  const isWhaleChipActive = minEquityUsd >= whaleThresholdUsd && whaleThresholdUsd > 0;
  const isPerpChipActive =
    effectiveMarketFilter === 'PERP' || effectiveMarketFilter === 'PERP_ACTIVE';
  const isProfitChipActive = pnlFilter === 'PROFIT';
  const isLossChipActive = pnlFilter === 'LOSS';

  const hasSecondaryFilter =
    query.trim().length > 0 ||
    effectiveMarketFilter !== 'ALL' ||
    minEquityUsd > 0 ||
    pnlFilter !== 'ALL' ||
    selectedTag !== null;

  const advancedFilterCount =
    (minEquityUsd > 0 && minEquityUsd !== whaleThresholdUsd ? 1 : 0) +
    (effectiveMarketFilter === 'SPOT' ? 1 : 0) +
    (selectedTag ? 1 : 0);

  const handleResetSecondaryFilters = useCallback(() => {
    isEditingUsdRef.current = false;
    setCustomUsdText('');
    setSelectedTag(null);
    onResetFilters();
  }, [onResetFilters]);

  const handleToggleWhaleChip = () => {
    if (isWhaleChipActive) {
      isEditingUsdRef.current = false;
      setCustomUsdText('');
      onChangeMinEquityUsd(0);
    } else {
      isEditingUsdRef.current = false;
      setCustomUsdText(formatEditableUsd(whaleThresholdUsd));
      onChangeMinEquityUsd(whaleThresholdUsd);
    }
  };

  const handleTogglePerpChip = () => {
    onChangeFilter(isPerpChipActive ? 'ALL' : 'PERP');
  };

  const handleToggleProfitChip = () => {
    onChangePnlFilter(isProfitChipActive ? 'ALL' : 'PROFIT');
  };

  const handleToggleLossChip = () => {
    onChangePnlFilter(isLossChipActive ? 'ALL' : 'LOSS');
  };

  const handleColumnSort = (col: WatchlistSortMode) => {
    if (sortBy === col) {
      onChangeSortDirection(sortDirection === 'desc' ? 'asc' : 'desc');
    } else {
      onChangeSortBy(col);
      onChangeSortDirection('desc');
    }
  };

  // Measure vertical offsets for full-window virtualization (zero double scrollbars)
  useLayoutEffect(() => {
    const updateMargins = () => {
      if (desktopListRef.current) {
        const rect = desktopListRef.current.getBoundingClientRect();
        setDesktopScrollMargin(Math.max(0, Math.round(rect.top + window.scrollY)));
      }
      if (mobileListRef.current) {
        const rect = mobileListRef.current.getBoundingClientRect();
        setMobileScrollMargin(Math.max(0, Math.round(rect.top + window.scrollY)));
      }
    };
    updateMargins();
    window.addEventListener('resize', updateMargins);
    return () => window.removeEventListener('resize', updateMargins);
  }, [hasSecondaryFilter, selectedTag, mmHiddenCount, resolvedSectionId, filteredRows.length]);

  const desktopVirtualizer = useWindowVirtualizer({
    count: filteredRows.length,
    estimateSize: () => DESKTOP_ROW_HEIGHT,
    overscan: 6,
    scrollMargin: desktopScrollMargin,
  });

  const mobileVirtualizer = useWindowVirtualizer({
    count: filteredRows.length,
    estimateSize: () => MOBILE_CARD_HEIGHT,
    overscan: 5,
    scrollMargin: mobileScrollMargin,
  });

  if (wallets.length === 0) {
    return (
      <div className="rounded-[20px] bg-surface-panel border border-white/[0.07] px-6 py-20 text-center space-y-4 max-w-[640px] mx-auto my-8">
        <div className="w-11 h-11 rounded-[12px] bg-surface-elevated border border-border-default mx-auto flex items-center justify-center text-text-muted">
          <Inbox className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-[18px] font-semibold text-text-primary">
            Daftar Wallet Masih Kosong
          </h1>
          <p className="text-[13px] text-text-secondary max-w-[440px] mx-auto leading-[1.5]">
            Tambahkan alamat 0x… lewat Smart Paste, impor cadangan JSON, atau muat 22 alamat uji
            nyata Hyperliquid.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Button variant="primary" size="md" onClick={onOpenAddModal}>
            <Plus className="w-4 h-4" />
            <span>Tambah Wallet</span>
          </Button>
          <Button variant="secondary" size="md" onClick={onOpenBackupModal}>
            <ArrowDownUp className="w-3.5 h-3.5" />
            <span>Import JSON</span>
          </Button>
          <Button variant="ghost" size="md" onClick={onLoadSeedWallets}>
            <Sparkles className="w-3.5 h-3.5 text-accent-blue" />
            <span>Muat 22 Wallet Uji</span>
          </Button>
        </div>
      </div>
    );
  }

  const resolveWalletCategories = (wallet: WatchlistWalletRecord): WalletCategory[] => {
    if (!Array.isArray(wallet.categoryIds) || wallet.categoryIds.length === 0) return [];
    const out: WalletCategory[] = [];
    for (const id of wallet.categoryIds) {
      const cat = categoryById.get(id);
      if (cat) out.push(cat);
    }
    return out;
  };

  const renderCategoryBadges = (walletCats: readonly WalletCategory[], maxVisible = 2) => {
    if (walletCats.length === 0) return null;
    const shown = walletCats.slice(0, maxVisible);
    const overflow = walletCats.length - shown.length;
    return (
      <span className="inline-flex items-center gap-1 min-w-0 shrink-0">
        {shown.map((cat) => (
          <span
            key={cat.id}
            title={`Kategori: ${cat.name}`}
            className="inline-flex items-center px-1.5 py-0 rounded-[5px] bg-surface-elevated border border-border-default text-[10px] font-medium text-text-body max-w-[96px] leading-[17px] shrink-0"
          >
            <span className="truncate">{cat.name}</span>
          </span>
        ))}
        {overflow > 0 ? (
          <span className="px-1.5 py-0 rounded-[5px] bg-surface-elevated border border-border-default text-[10px] text-text-muted num-mono leading-[17px] shrink-0">
            +{overflow}
          </span>
        ) : null}
      </span>
    );
  };

  const renderDesktopRow = (row: WatchlistRowWithSnapshot) => {
    const { wallet, snapshot, pnlValueUsd } = row;
    const isSelected = selectedAddress === wallet.address;
    const marginUsed = getSnapshotMarginUsedUsd(snapshot);
    const equity =
      snapshot && Number.isFinite(snapshot.accountValueUsd) ? snapshot.accountValueUsd : null;
    const featured = getFeaturedPosition(snapshot, query);
    const topPos = featured?.pos ?? null;
    const extraPosCount = Math.max(0, (snapshot?.positions.length ?? 0) - 1);
    const netPerp = getNetPerpSummary(snapshot);
    const marginRatio =
      equity && equity > 1e-6 && marginUsed > 0 ? Math.min(100, (marginUsed / equity) * 100) : null;
    const isMM = isMarketMakerWallet(wallet);
    const walletCats = resolveWalletCategories(wallet);
    const pnlPct =
      pnlValueUsd !== null && equity && equity > 1e-6 ? (pnlValueUsd / equity) * 100 : null;

    return (
      <div
        className={`group h-[72px] px-4 sm:px-5 flex items-center border-b border-white/[0.05] transition-colors ${
          isSelected ? 'bg-white/[0.05]' : 'hover:bg-white/[0.03]'
        }`}
      >
        {/* 1-Click Quick Star (visual indicator — never forces row to top in `Semua`) */}
        {onTogglePin ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(wallet);
            }}
            title={wallet.pinned ? 'Lepas dari Dibintangi' : 'Tandai Dibintangi untuk prioritas'}
            aria-label={
              wallet.pinned ? `Lepas bintang ${wallet.label}` : `Bintangi ${wallet.label}`
            }
            className="w-7 h-7 mr-2 rounded-[7px] hover:bg-surface-elevated flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <Star
              className={`w-3.5 h-3.5 transition-colors ${
                wallet.pinned
                  ? 'text-risk-med fill-risk-med'
                  : 'text-text-dim hover:text-text-secondary'
              }`}
              aria-hidden="true"
            />
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => onSelectWallet(wallet.address)}
          className="flex-1 min-w-0 grid grid-cols-[minmax(0,1.75fr)_minmax(150px,1.1fr)_minmax(108px,0.85fr)_minmax(130px,0.95fr)_minmax(130px,1fr)] items-center gap-3.5 text-left cursor-pointer"
        >
          {/* Col 1: Identity + Compact Category Badges */}
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-[34px] h-[34px] rounded-[9px] bg-surface-elevated border border-white/[0.08] flex items-center justify-center text-[11px] font-semibold text-text-body num-mono shrink-0">
              {getInitials(wallet.label, wallet.address)}
            </span>
            <div className="min-w-0 space-y-0.5 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-medium text-text-primary group-hover:text-white truncate">
                  {wallet.label}
                </span>
                {isMM ? (
                  <span
                    title="Market Maker — penyedia likuiditas/hedging dua arah"
                    className="px-1.5 py-0 rounded-[4px] bg-[rgba(245,158,11,0.14)] text-risk-med text-[9.5px] font-semibold shrink-0"
                  >
                    MM
                  </span>
                ) : null}
                {renderCategoryBadges(walletCats, 2)}
              </div>
              <div className="text-[11px] text-text-muted num-mono truncate">
                {shortenAddress(wallet.address, 6, 5)}
                {wallet.note ? (
                  <span className="font-sans text-text-dim"> · {wallet.note}</span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Col 2: Top Active Position + Net Perp Exposure / Bias */}
          <div className="min-w-0 space-y-0.5">
            {topPos ? (
              <>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[11px] font-semibold num-mono ${
                      topPos.direction === 'LONG'
                        ? 'bg-[rgba(52,211,153,0.13)] text-perp-long'
                        : 'bg-[rgba(248,113,113,0.13)] text-perp-short'
                    } ${featured?.matchedQuery ? 'ring-1 ring-accent-blue/70' : ''}`}
                  >
                    <span>{topPos.ticker}</span>
                    <span>{topPos.direction === 'LONG' ? 'L' : 'S'}</span>
                    <span className="opacity-75">{topPos.leverageValue}x</span>
                  </span>
                  {extraPosCount > 0 ? (
                    <span className="text-[10.5px] text-text-muted num-mono">+{extraPosCount}</span>
                  ) : null}
                </div>
                {netPerp ? (
                  <div className="text-[10px] num-mono truncate">
                    <span
                      className={
                        netPerp.bias === 'LONG'
                          ? 'text-perp-long/90'
                          : netPerp.bias === 'SHORT'
                            ? 'text-perp-short/90'
                            : 'text-text-muted'
                      }
                    >
                      {netPerp.bias === 'LONG'
                        ? 'Net Long'
                        : netPerp.bias === 'SHORT'
                          ? 'Net Short'
                          : 'Seimbang'}
                    </span>
                    <span className="text-text-dim"> · </span>
                    <span className="text-text-muted">
                      {formatCompactUsd(netPerp.totalUsd, { hideBalances })}
                    </span>
                  </div>
                ) : null}
              </>
            ) : snapshot?.statusBadge === 'SPOT' ? (
              <span className="inline-flex px-2 py-0.5 rounded-[6px] bg-[rgba(75,156,226,0.13)] text-spot-buy text-[11px] font-medium">
                Spot Only
              </span>
            ) : (
              <span className="text-[11.5px] text-text-dim">Tanpa posisi</span>
            )}
          </div>

          {/* Col 3: Ekuitas USD */}
          <div className="text-right num-mono min-w-0">
            <div className="text-[13px] font-semibold text-text-primary truncate">
              {equity !== null ? formatCompactUsd(equity, { hideBalances }) : '—'}
            </div>
            {snapshot?.balanceStatus === 'belum lengkap' ? (
              <div className="text-[10px] text-incomplete font-sans">Belum lengkap</div>
            ) : null}
          </div>

          {/* Col 4: Margin & Risk Bar */}
          <div className="flex items-center justify-end gap-2.5 num-mono min-w-0">
            <div className="text-right min-w-0">
              <div className="text-[12.5px] font-medium text-text-body truncate">
                {marginUsed > 0 ? formatCompactUsd(marginUsed, { hideBalances }) : '—'}
              </div>
              {marginRatio !== null ? (
                <div
                  className={`text-[10px] font-sans ${
                    marginRatio >= 65
                      ? 'text-perp-short'
                      : marginRatio >= 35
                        ? 'text-accent-orange'
                        : 'text-text-muted'
                  }`}
                >
                  {marginRatio.toFixed(0)}% ·{' '}
                  {marginRatio >= 65 ? 'Agresif' : marginRatio >= 35 ? 'Moderat' : 'Aman'}
                </div>
              ) : null}
            </div>
            <div className="hidden xl:block w-[42px] h-[5px] rounded-full bg-[#24242D] overflow-hidden shrink-0">
              <div
                className={`h-full rounded-full ${
                  (marginRatio ?? 0) >= 65
                    ? 'bg-perp-short'
                    : (marginRatio ?? 0) >= 35
                      ? 'bg-accent-orange'
                      : 'bg-perp-long'
                }`}
                style={{ width: `${marginRatio ? Math.max(8, marginRatio) : 0}%` }}
              />
            </div>
          </div>

          {/* Col 5: PnL (Single Authoritative Source of Truth) */}
          <div className="text-right num-mono min-w-0" title={pnlMeta.sourceHint}>
            {pnlValueUsd === null ? (
              <div className="text-[12.5px] text-text-dim">—</div>
            ) : Math.abs(pnlValueUsd) > 1e-6 ? (
              <div
                className={`text-[13px] font-semibold truncate ${
                  pnlValueUsd > 0 ? 'text-perp-long' : 'text-perp-short'
                }`}
              >
                {formatCompactUsd(pnlValueUsd, { signed: true, hideBalances })}
              </div>
            ) : (
              <div className="text-[12.5px] text-text-muted">$0</div>
            )}
            <div className="text-[10px] text-text-muted font-sans truncate">
              {pnlValueUsd === null
                ? 'Belum termuat'
                : pnlPct !== null && Math.abs(pnlValueUsd) > 1e-6
                  ? `${pnlPct >= 0 ? '+' : ''}${Math.abs(pnlPct) >= 100 ? pnlPct.toFixed(0) : pnlPct.toFixed(1)}% · ${pnlMeta.shortLabel}`
                  : pnlMeta.shortLabel}
            </div>
          </div>
        </button>

        {/* Actions */}
        <div className="pl-2.5 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenEditModal(wallet);
            }}
            aria-label={`Edit ${wallet.label}`}
            title={`Edit ${wallet.label}`}
            className="w-8 h-8 rounded-[8px] text-text-dim hover:text-text-primary hover:bg-surface-elevated flex items-center justify-center transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onSelectWallet(wallet.address)}
            aria-label={`Buka detail ${wallet.label}`}
            className="w-8 h-8 rounded-[8px] text-text-dim group-hover:text-text-primary flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  const renderMobileCard = (row: WatchlistRowWithSnapshot) => {
    const { wallet, snapshot, pnlValueUsd } = row;
    const isSelected = selectedAddress === wallet.address;
    const marginUsed = getSnapshotMarginUsedUsd(snapshot);
    const equity =
      snapshot && Number.isFinite(snapshot.accountValueUsd) ? snapshot.accountValueUsd : null;
    const featured = getFeaturedPosition(snapshot, query);
    const topPos = featured?.pos ?? null;
    const extraPosCount = Math.max(0, (snapshot?.positions.length ?? 0) - 1);
    const marginRatio =
      equity && equity > 1e-6 && marginUsed > 0 ? Math.min(100, (marginUsed / equity) * 100) : null;
    const isMM = isMarketMakerWallet(wallet);
    const walletCats = resolveWalletCategories(wallet);

    return (
      <div
        className={`h-[156px] px-4 py-3 border-b border-white/[0.06] flex flex-col justify-between transition-colors ${
          isSelected ? 'bg-white/[0.05]' : 'active:bg-white/[0.03]'
        }`}
      >
        {/* Row 1: Identity + Category Badges + single 40px Star button */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <button
            type="button"
            onClick={() => onSelectWallet(wallet.address)}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer min-h-[42px]"
          >
            <span className="w-[34px] h-[34px] rounded-[8px] bg-surface-elevated border border-white/[0.08] flex items-center justify-center text-[10.5px] font-semibold text-text-body num-mono shrink-0">
              {getInitials(wallet.label, wallet.address)}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13.5px] font-semibold text-text-primary truncate">
                  {wallet.label}
                </span>
                {isMM ? (
                  <span className="px-1.5 py-0 rounded-[4px] bg-[rgba(245,158,11,0.14)] text-risk-med text-[9.5px] font-semibold shrink-0">
                    MM
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] text-text-muted num-mono shrink-0">
                  {shortenAddress(wallet.address, 5, 4)}
                </span>
                {renderCategoryBadges(walletCats, 2)}
              </div>
            </div>
          </button>

          {onTogglePin ? (
            <button
              type="button"
              onClick={() => onTogglePin(wallet)}
              aria-label={
                wallet.pinned ? `Lepas bintang ${wallet.label}` : `Bintangi ${wallet.label}`
              }
              className="w-10 h-10 rounded-[10px] bg-surface-elevated border border-border-default flex items-center justify-center cursor-pointer shrink-0 active:bg-surface-hover"
            >
              <Star
                className={`w-4 h-4 ${
                  wallet.pinned ? 'text-risk-med fill-risk-med' : 'text-text-muted'
                }`}
              />
            </button>
          ) : null}
        </div>

        {/* Row 2: Top Position (+N extra) & Margin Risk Status */}
        <button
          type="button"
          onClick={() => onSelectWallet(wallet.address)}
          className="flex items-center justify-between gap-2 text-left cursor-pointer min-w-0"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {topPos ? (
              <>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-semibold num-mono shrink-0 ${
                    topPos.direction === 'LONG'
                      ? 'bg-[rgba(52,211,153,0.14)] text-perp-long'
                      : 'bg-[rgba(248,113,113,0.14)] text-perp-short'
                  } ${featured?.matchedQuery ? 'ring-1 ring-accent-blue/70' : ''}`}
                >
                  <span>{topPos.ticker}</span>
                  <span>{topPos.direction === 'LONG' ? 'L' : 'S'}</span>
                  <span className="opacity-75">{topPos.leverageValue}x</span>
                </span>
                {extraPosCount > 0 ? (
                  <span className="text-[10.5px] text-text-muted num-mono shrink-0">
                    +{extraPosCount} pos
                  </span>
                ) : null}
              </>
            ) : snapshot?.statusBadge === 'SPOT' ? (
              <span className="px-1.5 py-0.5 rounded-[5px] bg-[rgba(75,156,226,0.13)] text-spot-buy text-[10px] font-medium">
                Spot Only
              </span>
            ) : (
              <span className="text-[10.5px] text-text-dim">Tanpa posisi aktif</span>
            )}
          </div>

          {marginRatio !== null ? (
            <span
              className={`text-[10.5px] font-medium num-mono shrink-0 ${
                marginRatio >= 65
                  ? 'text-perp-short'
                  : marginRatio >= 35
                    ? 'text-accent-orange'
                    : 'text-perp-long'
              }`}
            >
              Margin {marginRatio.toFixed(0)}% ·{' '}
              {marginRatio >= 65 ? 'Agresif' : marginRatio >= 35 ? 'Moderat' : 'Aman'}
            </span>
          ) : null}
        </button>

        {/* Row 3: 3-Column Metric Strip */}
        <button
          type="button"
          onClick={() => onSelectWallet(wallet.address)}
          className="grid grid-cols-3 gap-2 rounded-[8px] bg-surface-plot border border-white/[0.05] px-2.5 py-1.5 text-left num-mono cursor-pointer"
        >
          <div className="min-w-0">
            <div className="text-[9.5px] text-text-muted font-sans">Ekuitas</div>
            <div className="text-[12px] font-semibold text-text-primary truncate">
              {equity !== null ? formatCompactUsd(equity, { hideBalances }) : '—'}
            </div>
          </div>

          <div className="min-w-0 text-center">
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

          <div className="min-w-0 text-right">
            <div className="text-[9.5px] text-text-muted font-sans">Margin</div>
            <div className="text-[12px] font-semibold text-text-body truncate">
              {marginUsed > 0 ? formatCompactUsd(marginUsed, { hideBalances }) : '—'}
            </div>
          </div>
        </button>
      </div>
    );
  };

  const renderSortIcon = (col: WatchlistSortMode) => {
    if (sortBy !== col) return null;
    return sortDirection === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-accent-blue shrink-0" aria-hidden="true" />
    ) : (
      <ArrowUp className="w-3 h-3 text-accent-blue shrink-0" aria-hidden="true" />
    );
  };

  const desktopItems = desktopVirtualizer.getVirtualItems();
  const mobileItems = mobileVirtualizer.getVirtualItems();

  return (
    <div className="space-y-3 min-w-0">
      {/* Compact Header + Live Filtered Totals Inline */}
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-text-primary leading-tight">
              Daftar Wallet
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-surface-elevated border border-border-default text-[11px] font-medium text-text-secondary num-mono">
              {filteredRows.length}/{sectionBaseWallets.length}
            </span>
            {mmHiddenCount > 0 ? (
              <button
                type="button"
                onClick={onToggleExcludeMarketMakers}
                title="Klik untuk menampilkan kembali wallet Market Maker"
                className="px-2 py-0.5 rounded-full bg-accent-brand-dim border border-accent-brand-border/50 text-[10.5px] font-medium text-accent-blue inline-flex items-center gap-1 hover:bg-accent-brand-dim/80 transition-colors cursor-pointer"
              >
                <ShieldOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{mmHiddenCount} MM disembunyikan</span>
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-text-muted num-mono">
            <span>
              Total Ekuitas:{' '}
              <strong className="text-text-body font-medium">
                {formatCompactUsd(filteredTotals.totalEquity, { hideBalances })}
              </strong>
            </span>
            <span className="text-text-dim">·</span>
            <span>
              Margin Terpakai:{' '}
              <strong className="text-text-body font-medium">
                {formatCompactUsd(filteredTotals.totalMargin, { hideBalances })}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Row 1: Dynamic Section Tabs (`Semua`, `Dibintangi`, + User Custom Categories + `+ Kategori`) */}
      <div className="flex items-center gap-1.5 min-w-0">
        <div
          role="tablist"
          aria-label="Section kategori wallet"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 min-w-0 flex-1"
        >
          {/* Built-in: Semua */}
          <button
            type="button"
            role="tab"
            aria-selected={resolvedSectionId === 'ALL'}
            onClick={() => onChangeSection('ALL')}
            className={`h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              resolvedSectionId === 'ALL'
                ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
            }`}
          >
            <span>Semua</span>
            <span
              className={`text-[10.5px] num-mono ${
                resolvedSectionId === 'ALL' ? 'text-[#0B0B0D]/70 font-semibold' : 'text-text-muted'
              }`}
            >
              {sectionCounts.all}
            </span>
          </button>

          {/* Built-in: Dibintangi */}
          <button
            type="button"
            role="tab"
            aria-selected={resolvedSectionId === 'PINNED'}
            onClick={() => onChangeSection('PINNED')}
            className={`h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              resolvedSectionId === 'PINNED'
                ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
            }`}
          >
            <Star
              className={`w-3 h-3 shrink-0 ${
                resolvedSectionId === 'PINNED'
                  ? 'text-[#B45309] fill-[#B45309]'
                  : 'text-risk-med fill-risk-med'
              }`}
              aria-hidden="true"
            />
            <span>Dibintangi</span>
            <span
              className={`text-[10.5px] num-mono ${
                resolvedSectionId === 'PINNED'
                  ? 'text-[#0B0B0D]/70 font-semibold'
                  : 'text-text-muted'
              }`}
            >
              {sectionCounts.pinned}
            </span>
          </button>

          {/* 100% Dynamic User-Created Categories (Unified Neutral Matte Style) */}
          {categories.map((cat) => {
            const active = resolvedSectionId === cat.id;
            const count = sectionCounts.byCategory.get(cat.id) ?? 0;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeSection(cat.id)}
                className={`h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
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

          {/* `+ Kategori` CTA right in the section bar */}
          <button
            type="button"
            onClick={onOpenCreateCategory}
            data-testid="add-category-btn"
            className="h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border border-dashed border-white/[0.18] hover:border-border-strong bg-transparent hover:bg-surface-panel text-[12px] font-medium text-text-secondary hover:text-text-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5 text-text-muted shrink-0" aria-hidden="true" />
            <span>+ Kategori</span>
          </button>

          {/* Quick edit for active custom category or manage all categories */}
          {activeCustomCategory ? (
            <button
              type="button"
              onClick={() => onOpenEditCategory(activeCustomCategory.id)}
              title={`Edit & isi wallet kategori ${activeCustomCategory.name}`}
              aria-label={`Edit kategori ${activeCustomCategory.name}`}
              className="h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border border-border-default bg-surface-frame hover:bg-surface-elevated text-[12px] font-medium text-text-secondary hover:text-text-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Edit Kategori</span>
            </button>
          ) : categories.length > 0 ? (
            <button
              type="button"
              onClick={onOpenManageCategories}
              title="Kelola semua kategori buatan Anda"
              aria-label="Kelola kategori"
              className="h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border border-border-default bg-surface-frame hover:bg-surface-elevated text-[12px] font-medium text-text-muted hover:text-text-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Kelola</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Row 2: Combinable Smart Filter Presets (matched scale to Row 1 section tabs) */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <button
          type="button"
          aria-pressed={isWhaleChipActive}
          onClick={handleToggleWhaleChip}
          className={`h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            isWhaleChipActive
              ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
              : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
          }`}
        >
          {!isWhaleChipActive ? (
            <span className="w-1.5 h-1.5 rounded-full bg-accent-blue" aria-hidden="true" />
          ) : null}
          <span>Mega Whale ≥ {whaleLabel}</span>
          <span
            className={`text-[10.5px] num-mono ${
              isWhaleChipActive ? 'text-[#0B0B0D]/70 font-semibold' : 'text-text-muted'
            }`}
          >
            {presetCounts.whale}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={isPerpChipActive}
          onClick={handleTogglePerpChip}
          className={`h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            isPerpChipActive
              ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
              : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
          }`}
        >
          {!isPerpChipActive ? (
            <span className="w-1.5 h-1.5 rounded-full bg-accent-purple" aria-hidden="true" />
          ) : null}
          <span>Posisi Aktif</span>
          <span
            className={`text-[10.5px] num-mono ${
              isPerpChipActive ? 'text-[#0B0B0D]/70 font-semibold' : 'text-text-muted'
            }`}
          >
            {presetCounts.active}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={isProfitChipActive}
          onClick={handleToggleProfitChip}
          className={`h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            isProfitChipActive
              ? 'bg-[rgba(52,211,153,0.18)] text-perp-long border-perp-long/40 font-semibold'
              : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
          }`}
        >
          {!isProfitChipActive ? (
            <span className="w-1.5 h-1.5 rounded-full bg-perp-long" aria-hidden="true" />
          ) : null}
          <span>Lagi Profit</span>
          <span className="text-[10.5px] num-mono opacity-75">{presetCounts.profit}</span>
        </button>

        <button
          type="button"
          aria-pressed={isLossChipActive}
          onClick={handleToggleLossChip}
          className={`h-[38px] md:h-[32px] px-3.5 md:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            isLossChipActive
              ? 'bg-[rgba(248,113,113,0.18)] text-perp-short border-perp-short/40 font-semibold'
              : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
          }`}
        >
          {!isLossChipActive ? (
            <span className="w-1.5 h-1.5 rounded-full bg-perp-short" aria-hidden="true" />
          ) : null}
          <span>Lagi Rugi</span>
          <span className="text-[10.5px] num-mono opacity-75">{presetCounts.loss}</span>
        </button>

        {hasSecondaryFilter ? (
          <button
            type="button"
            onClick={handleResetSecondaryFilters}
            className="h-[38px] md:h-[32px] px-3 rounded-full text-[12px] font-medium text-text-muted hover:text-text-primary inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        ) : null}
      </div>

      {/* Main Full-Window Screener Workspace */}
      <section className="rounded-[18px] bg-surface-panel border border-white/[0.075] overflow-hidden flex flex-col min-w-0">
        {/* Compact Control Ribbon */}
        <div className="p-3 sm:p-3.5 border-b border-white/[0.07] space-y-2 bg-surface-frame/70">
          {/* Mobile Ultra-Compact Single Row (< md): Search + PnL Badge + Filter/Urut Bottom Sheet Trigger */}
          <div className="flex md:hidden items-center gap-2 min-w-0">
            <SearchInput
              value={query}
              onValueChange={onChangeQuery}
              placeholder="Cari wallet, 0x…, koin…"
              aria-label="Filter daftar watchlist atau koin posisi"
              size="sm"
              containerClassName="flex-1 min-w-0"
            />
            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              aria-label="Buka filter, periode PnL, dan urutan"
              className={`h-[40px] px-3 rounded-full border text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                advancedFilterCount > 0 || pnlBasis !== 'activeUPnl'
                  ? 'bg-surface-elevated border-white/[0.18] text-text-primary'
                  : 'bg-surface-input border-border-default text-text-body'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Filter</span>
              <span className="text-[10px] text-text-muted num-mono">
                · {pnlMeta.shortLabel}
              </span>
              {advancedFilterCount > 0 ? (
                <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-accent-blue text-white text-[10px] font-bold num-mono inline-flex items-center justify-center">
                  {advancedFilterCount}
                </span>
              ) : null}
            </button>
          </div>

          {/* Desktop Control Ribbon (md+) */}
          <div className="hidden md:flex flex-col lg:flex-row lg:items-center gap-2">
            {/* Search Input — searches label, address, note, tag, AND active position coins */}
            <SearchInput
              value={query}
              onValueChange={onChangeQuery}
              placeholder="Cari wallet, 0x…, tag, atau koin (BTC, HYPE)…"
              aria-label="Filter daftar watchlist atau koin posisi"
              size="sm"
              containerClassName="w-full lg:flex-1 lg:max-w-[340px]"
            />

            {/* Right Control Group: Section PnL Period + Filter Popover + Section Sort */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 lg:ml-auto">
              {onChangePnlBasis ? (
                <div className="inline-flex items-center gap-1">
                  <div
                    role="group"
                    aria-label="Pilih periode basis PnL untuk section ini"
                    className="inline-flex items-center rounded-full bg-surface-input border border-border-default p-0.5"
                  >
                    {PNL_BASIS_OPTIONS.map((opt) => {
                      const active = pnlBasis === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangePnlBasis(opt.value)}
                          className={`h-[28px] px-2.5 rounded-full text-[12px] transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-surface-elevated text-text-primary font-semibold'
                              : 'text-text-muted hover:text-text-primary'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <span className="hidden sm:inline-flex">
                    <InfoTooltip
                      label="Beda uPnL Aktif dan PnL 7D/30D/All-Time"
                      align="center"
                      content="uPnL Aktif menghitung untung/rugi berjalan dari posisi perp yang masih terbuka. 7D, 30D, dan All-Time memakai riwayat PnL kumulatif akun dari Hyperliquid. Disimpan mandiri untuk tiap section."
                    />
                  </span>

                  {pnlBasis !== 'activeUPnl' && isLeader && onRefreshPortfolios ? (
                    <button
                      type="button"
                      onClick={onRefreshPortfolios}
                      title={`Segarkan cache ${pnlMeta.label} (${presetCounts.pnlLoaded}/${sectionBaseWallets.length} termuat)`}
                      aria-label={`Segarkan cache ${pnlMeta.label}`}
                      className="h-[30px] px-2 rounded-full bg-surface-input hover:bg-surface-elevated border border-border-default text-[10.5px] text-text-muted hover:text-text-primary inline-flex items-center gap-1 num-mono cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      <span className="hidden sm:inline">
                        {presetCounts.pnlLoaded}/{sectionBaseWallets.length}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Filter Lanjutan Popover (Custom USD, Pasar, Tag Kustom, & Tanpa MM) */}
              <div ref={popoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setFilterPopoverOpen((p) => !p)}
                  aria-expanded={filterPopoverOpen}
                  className={`h-[34px] px-3 rounded-full border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    filterPopoverOpen || advancedFilterCount > 0
                      ? 'bg-surface-elevated border-white/[0.18] text-text-primary'
                      : 'bg-surface-input hover:bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Filter</span>
                  {advancedFilterCount > 0 ? (
                    <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-accent-blue text-white text-[10px] font-bold num-mono inline-flex items-center justify-center">
                      {advancedFilterCount}
                    </span>
                  ) : null}
                </button>

                {filterPopoverOpen ? (
                  <div
                    role="dialog"
                    aria-label="Filter Lanjutan Daftar Wallet"
                    className="absolute right-0 top-[calc(100%+8px)] w-[316px] max-w-[calc(100vw-2rem)] rounded-[14px] bg-[#16161B] border border-white/[0.13] shadow-2xl p-4 space-y-4 z-40"
                  >
                    <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
                      <span className="text-[12.5px] font-semibold text-text-primary">
                        Filter Lanjutan
                      </span>
                      {hasSecondaryFilter ? (
                        <button
                          type="button"
                          onClick={handleResetSecondaryFilters}
                          className="text-[11px] font-medium text-accent-blue hover:underline cursor-pointer"
                        >
                          Reset filter
                        </button>
                      ) : null}
                    </div>

                    {/* Min Equity USD */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-text-secondary font-medium">Saldo Minimum (USD)</span>
                        {minEquityUsd > 0 ? (
                          <span className="text-accent-blue font-semibold num-mono">
                            ≥ {formatCompactUsd(minEquityUsd)}
                          </span>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {EQUITY_PRESETS.map((p) => (
                          <button
                            key={p.value}
                            type="button"
                            onClick={() => {
                              isEditingUsdRef.current = false;
                              setCustomUsdText(formatEditableUsd(p.value));
                              onChangeMinEquityUsd(p.value);
                            }}
                            className={`h-[28px] rounded-[6px] text-[10.5px] num-mono border transition-colors cursor-pointer ${
                              minEquityUsd === p.value
                                ? 'bg-surface-elevated border-white/[0.2] text-text-primary font-semibold'
                                : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <div className="relative flex items-center">
                        <span className="absolute left-3 text-[11.5px] text-text-muted num-mono">
                          $
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={customUsdText}
                          onFocus={() => {
                            isEditingUsdRef.current = true;
                          }}
                          onBlur={() => {
                            isEditingUsdRef.current = false;
                            setCustomUsdText(formatEditableUsd(minEquityUsd));
                          }}
                          onChange={(e) => {
                            setCustomUsdText(e.target.value);
                            onChangeMinEquityUsd(parseFlexibleUsdInput(e.target.value));
                          }}
                          placeholder="Ketik mis. 250k atau 5m…"
                          aria-label="Nominal minimum ekuitas USD"
                          className="w-full h-[34px] rounded-[8px] bg-surface-input border border-border-default focus:border-white/25 pl-7 pr-8 text-[16px] sm:text-[12px] text-text-primary placeholder:text-text-dim num-mono"
                        />
                        {customUsdText ? (
                          <button
                            type="button"
                            onClick={() => {
                              isEditingUsdRef.current = false;
                              setCustomUsdText('');
                              onChangeMinEquityUsd(0);
                            }}
                            aria-label="Hapus batas minimum USD"
                            className="absolute right-2 text-text-muted hover:text-text-primary cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {/* Market Category */}
                    <div className="space-y-1.5">
                      <span className="block text-[11px] text-text-secondary font-medium">
                        Jenis Pasar
                      </span>
                      <div className="grid grid-cols-3 gap-1">
                        {MARKET_CATEGORY_OPTIONS.map((cat) => {
                          const active =
                            effectiveMarketFilter === cat.id ||
                            (cat.id === 'PERP' && effectiveMarketFilter === 'PERP_ACTIVE');
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => onChangeFilter(cat.id)}
                              className={`h-[30px] rounded-[7px] text-[11px] border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-surface-elevated border-white/[0.18] text-text-primary font-semibold'
                                  : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
                              }`}
                            >
                              {cat.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* PnL Status */}
                    <div className="space-y-1.5">
                      <span className="block text-[11px] text-text-secondary font-medium">
                        Status {pnlMeta.label}
                      </span>
                      <div className="grid grid-cols-3 gap-1 rounded-[8px] bg-surface-input border border-border-default p-1">
                        {PNL_FILTER_OPTIONS.map((opt) => {
                          const active = pnlFilter === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => onChangePnlFilter(opt.value)}
                              className={`h-[28px] rounded-[6px] text-[11.5px] transition-colors cursor-pointer ${
                                active
                                  ? opt.value === 'PROFIT'
                                    ? 'bg-[rgba(52,211,153,0.16)] text-perp-long font-semibold'
                                    : opt.value === 'LOSS'
                                      ? 'bg-[rgba(248,113,113,0.16)] text-perp-short font-semibold'
                                      : 'bg-surface-elevated text-text-primary font-semibold'
                                  : 'text-text-muted hover:text-text-primary'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Custom Tags Filter */}
                    {availableTags.length > 0 ? (
                      <div className="space-y-1.5">
                        <span className="inline-flex items-center gap-1 text-[11px] text-text-secondary font-medium">
                          <Tag className="w-3 h-3 text-text-muted" aria-hidden="true" />
                          <span>Saring Tag Kustom</span>
                        </span>
                        <div className="flex flex-wrap gap-1.5 max-h-[92px] overflow-y-auto">
                          {availableTags.map(({ tag, count }) => {
                            const active = selectedTag?.toLowerCase() === tag.toLowerCase();
                            return (
                              <button
                                key={tag}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setSelectedTag(active ? null : tag)}
                                className={`px-2 py-1 rounded-[6px] text-[11px] border inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-accent-brand-dim border-accent-brand-border text-accent-blue font-semibold'
                                    : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
                                }`}
                              >
                                <span>{tag}</span>
                                <span className="text-[10px] num-mono opacity-70">{count}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* Market Maker Toggle */}
                    {onToggleExcludeMarketMakers ? (
                      <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium text-text-primary">
                            Sembunyikan Market Maker (MM)
                          </div>
                          <div className="text-[10.5px] text-text-muted">
                            Kecualikan wallet bertag MM dari daftar &amp; total
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={excludeMarketMakers}
                          onClick={onToggleExcludeMarketMakers}
                          aria-label="Toggle sembunyikan Market Maker"
                          className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                            excludeMarketMakers ? 'bg-accent-blue' : 'bg-surface-elevated'
                          }`}
                        >
                          <span
                            className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                              excludeMarketMakers ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Section-Independent Sort Dropdown + Direction Toggle */}
              <div className="inline-flex items-center gap-1.5 ml-auto sm:ml-0">
                <div className="relative inline-flex items-center">
                  <select
                    value={sortBy}
                    onChange={(e) => onChangeSortBy(e.target.value as WatchlistSortMode)}
                    aria-label="Urutkan section saat ini"
                    className="appearance-none h-[34px] pl-3 pr-8 rounded-full bg-surface-input hover:bg-surface-elevated border border-border-default text-[16px] sm:text-[12px] font-medium text-text-body cursor-pointer"
                  >
                    {SORT_KEYS.map((key) => (
                      <option
                        key={key}
                        value={key}
                        className="bg-surface-panel text-text-primary"
                      >
                        Urut: {getWatchlistSortLabel(key, pnlBasis)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="w-3.5 h-3.5 text-text-muted absolute right-2.5 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onChangeSortDirection(sortDirection === 'desc' ? 'asc' : 'desc')
                  }
                  title={
                    sortDirection === 'desc'
                      ? 'Urutan: Tertinggi ke Terendah'
                      : 'Urutan: Terendah ke Tertinggi'
                  }
                  aria-label="Balik urutan"
                  className="h-[34px] w-[34px] rounded-full bg-surface-input hover:bg-surface-elevated border border-border-default flex items-center justify-center text-text-secondary hover:text-text-primary cursor-pointer shrink-0"
                >
                  {sortDirection === 'desc' ? (
                    <ArrowDownWideNarrow className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ArrowUpNarrowWide className="w-3.5 h-3.5 text-accent-blue" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Only show extra filter chips for non-preset custom filters */}
          {advancedFilterCount > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
              {minEquityUsd > 0 && minEquityUsd !== whaleThresholdUsd ? (
                <button
                  type="button"
                  onClick={() => {
                    isEditingUsdRef.current = false;
                    setCustomUsdText('');
                    onChangeMinEquityUsd(0);
                  }}
                  className="px-2.5 py-0.5 rounded-full bg-accent-brand-dim text-accent-blue inline-flex items-center gap-1 num-mono cursor-pointer"
                >
                  <span>Ekuitas ≥ {formatCompactUsd(minEquityUsd)}</span>
                  <X className="w-3 h-3" />
                </button>
              ) : null}
              {effectiveMarketFilter === 'SPOT' ? (
                <button
                  type="button"
                  onClick={() => onChangeFilter('ALL')}
                  className="px-2.5 py-0.5 rounded-full bg-surface-elevated text-text-body inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Pasar: Spot Non-Stable</span>
                  <X className="w-3 h-3" />
                </button>
              ) : null}
              {selectedTag ? (
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  className="px-2.5 py-0.5 rounded-full bg-accent-brand-dim text-accent-blue inline-flex items-center gap-1 cursor-pointer"
                >
                  <Tag className="w-2.5 h-2.5" aria-hidden="true" />
                  <span>Tag: {selectedTag}</span>
                  <X className="w-3 h-3" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleResetSecondaryFilters}
                className="ml-auto inline-flex items-center gap-1 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* Virtualized Flat Results Table (Single-window scroll — no forced pinned divider!) */}
        {filteredRows.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-3">
            {activeCustomCategory && sectionBaseWallets.length === 0 ? (
              <>
                <p className="text-[14px] font-semibold text-text-primary">
                  Kategori &ldquo;{activeCustomCategory.name}&rdquo; belum berisi wallet
                </p>
                <p className="text-[12px] text-text-muted max-w-[400px] mx-auto">
                  Pilih banyak wallet sekaligus lewat daftar centang cepat untuk mengisi kategori
                  ini.
                </p>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onOpenEditCategory(activeCustomCategory.id)}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Pilih Wallet ke Kategori Ini</span>
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => onChangeSection('ALL')}>
                    <span>Lihat Semua Wallet</span>
                  </Button>
                </div>
              </>
            ) : resolvedSectionId === 'PINNED' && sectionBaseWallets.length === 0 ? (
              <>
                <p className="text-[14px] font-semibold text-text-primary">
                  Belum ada wallet yang dibintangi
                </p>
                <p className="text-[12px] text-text-muted max-w-[400px] mx-auto">
                  Klik ikon bintang pada wallet mana pun di section Semua untuk menandai wallet
                  prioritas Anda.
                </p>
                <div className="pt-1">
                  <Button variant="secondary" size="sm" onClick={() => onChangeSection('ALL')}>
                    <span>Buka Section Semua</span>
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-[14px] font-semibold text-text-primary">
                  Tidak ada wallet cocok dengan filter saat ini
                </p>
                <p className="text-[12px] text-text-muted max-w-[400px] mx-auto">
                  Coba reset kombinasi filter aktif, pindah ke section &ldquo;Semua&rdquo;, atau
                  periksa apakah wallet bertag MM saat mode Tanpa MM menyala.
                </p>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  {hasSecondaryFilter ? (
                    <Button variant="secondary" size="sm" onClick={handleResetSecondaryFilters}>
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Filter</span>
                    </Button>
                  ) : null}
                  {resolvedSectionId !== 'ALL' ? (
                    <Button variant="ghost" size="sm" onClick={() => onChangeSection('ALL')}>
                      <span>Lihat Semua</span>
                    </Button>
                  ) : null}
                  {mmHiddenCount > 0 && onToggleExcludeMarketMakers ? (
                    <Button variant="ghost" size="sm" onClick={onToggleExcludeMarketMakers}>
                      <ShieldOff className="w-3.5 h-3.5" />
                      <span>Tampilkan {mmHiddenCount} MM</span>
                    </Button>
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="min-w-0">
            {/* Desktop Full-Window Virtualized Flat Table (md+) */}
            <div className="hidden md:block">
              <div className="px-4 sm:px-5 py-2.5 bg-surface-plot/70 border-b border-white/[0.06] flex items-center text-[11px] font-medium text-text-muted">
                {onTogglePin ? <span className="w-9 shrink-0" /> : null}
                <div className="flex-1 min-w-0 grid grid-cols-[minmax(0,1.75fr)_minmax(150px,1.1fr)_minmax(108px,0.85fr)_minmax(130px,0.95fr)_minmax(130px,1fr)] gap-3.5 items-center">
                  <span>Wallet</span>
                  <span>Posisi Utama &amp; Bias</span>
                  <button
                    type="button"
                    onClick={() => handleColumnSort('accountValue')}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer transition-colors ${
                      sortBy === 'accountValue'
                        ? 'text-text-primary font-semibold'
                        : 'hover:text-text-primary'
                    }`}
                  >
                    <span>Ekuitas (USD)</span>
                    {renderSortIcon('accountValue')}
                  </button>
                  <div className="inline-flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => handleColumnSort('marginUsed')}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        sortBy === 'marginUsed'
                          ? 'text-text-primary font-semibold'
                          : 'hover:text-text-primary'
                      }`}
                    >
                      <span>Margin</span>
                      {renderSortIcon('marginUsed')}
                    </button>
                    <InfoTooltip
                      label="Penjelasan tingkat risiko margin"
                      align="right"
                      content="Persentase margin terpakai dibanding ekuitas: Aman (<35%), Moderat (35%–65%), Agresif (>65%)."
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleColumnSort('uPnl')}
                    title={pnlMeta.sourceHint}
                    className={`inline-flex items-center justify-end gap-1 cursor-pointer transition-colors ${
                      sortBy === 'uPnl'
                        ? 'text-text-primary font-semibold'
                        : 'hover:text-text-primary'
                    }`}
                  >
                    <span>{pnlMeta.label}</span>
                    {renderSortIcon('uPnl')}
                  </button>
                </div>
                <span className="w-[74px] text-right shrink-0">Aksi</span>
              </div>

              <div ref={desktopListRef} data-testid="wallet-directory-virtual-desktop">
                {desktopItems.length > 0 ? (
                  <div
                    style={{
                      height: `${desktopVirtualizer.getTotalSize()}px`,
                      width: '100%',
                      position: 'relative',
                    }}
                  >
                    {desktopItems.map((vItem) => {
                      const row = filteredRows[vItem.index];
                      if (!row) return null;
                      return (
                        <div
                          key={row.wallet.address}
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            height: `${vItem.size}px`,
                            transform: `translateY(${vItem.start - desktopVirtualizer.options.scrollMargin}px)`,
                          }}
                        >
                          {renderDesktopRow(row)}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div>
                    {filteredRows.map((row) => (
                      <div key={row.wallet.address}>{renderDesktopRow(row)}</div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Mobile Full-Window Virtualized Flat Stacked Cards (< md, zero horizontal overflow) */}
            <div className="md:hidden">
              <div ref={mobileListRef} data-testid="wallet-directory-virtual-mobile">
                {mobileItems.length > 0 ? (
                  <div
                    style={{
                      height: `${mobileVirtualizer.getTotalSize()}px`,
                      width: '100%',
                      position: 'relative',
                    }}
                  >
                    {mobileItems.map((vItem) => {
                      const row = filteredRows[vItem.index];
                      if (!row) return null;
                      return (
                        <div
                          key={`mob:${row.wallet.address}`}
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            height: `${vItem.size}px`,
                            transform: `translateY(${vItem.start - mobileVirtualizer.options.scrollMargin}px)`,
                          }}
                        >
                          {renderMobileCard(row)}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div>
                    {filteredRows.map((row) => (
                      <div key={`mob:${row.wallet.address}`}>{renderMobileCard(row)}</div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Mobile Dedicated Filter, PnL Period & Sort Bottom Sheet (< md ONLY) */}
      {mobileSheetOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Filter dan Urutkan Daftar Wallet"
          className="md:hidden fixed inset-0 z-50 bg-black/80 flex items-end justify-center"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-[18px] bg-[#15151A] border-t border-white/[0.12] flex flex-col max-h-[86dvh] overflow-hidden shadow-2xl"
          >
            <div
              className="pt-2.5 pb-1 flex justify-center bg-rail shrink-0"
              aria-hidden="true"
            >
              <span className="w-10 h-1 rounded-full bg-white/[0.2]" />
            </div>

            <div className="px-4 py-3 bg-rail border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
              <h2 className="text-[15px] font-semibold text-text-primary">
                Filter, Periode PnL &amp; Urutan
              </h2>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                aria-label="Tutup panel filter"
                className="w-9 h-9 rounded-full bg-surface-elevated border border-border-default flex items-center justify-center text-text-secondary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-4 space-y-5 overflow-y-auto overscroll-contain">
              {/* 1. Periode PnL (Independent per section) */}
              {onChangePnlBasis ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-text-body">
                      Periode PnL (Section Ini)
                    </span>
                    {pnlBasis !== 'activeUPnl' && isLeader && onRefreshPortfolios ? (
                      <button
                        type="button"
                        onClick={onRefreshPortfolios}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent-blue cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" aria-hidden="true" />
                        <span>
                          Segarkan ({presetCounts.pnlLoaded}/{sectionBaseWallets.length})
                        </span>
                      </button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {PNL_BASIS_OPTIONS.map((opt) => {
                      const active = pnlBasis === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangePnlBasis(opt.value)}
                          className={`h-[40px] rounded-[10px] border text-[12.5px] transition-colors cursor-pointer ${
                            active
                              ? 'bg-surface-elevated border-white/[0.2] text-text-primary font-semibold'
                              : 'bg-surface-input border-border-default text-text-secondary'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* 2. Urutkan & Arah (Independent per section) */}
              <div className="space-y-2">
                <span className="block text-[12px] font-medium text-text-body">
                  Urutkan (Section Ini)
                </span>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <select
                      value={sortBy}
                      onChange={(e) => onChangeSortBy(e.target.value as WatchlistSortMode)}
                      aria-label="Urutkan daftar wallet"
                      className="w-full appearance-none h-[42px] pl-3.5 pr-8 rounded-[10px] bg-surface-input border border-border-default text-[16px] text-text-primary cursor-pointer"
                    >
                      {SORT_KEYS.map((key) => (
                        <option
                          key={key}
                          value={key}
                          className="bg-surface-panel text-text-primary"
                        >
                          {getWatchlistSortLabel(key, pnlBasis)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="w-4 h-4 text-text-muted absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSortDirection(sortDirection === 'desc' ? 'asc' : 'desc')
                    }
                    className="h-[42px] px-3.5 rounded-[10px] bg-surface-input border border-border-default inline-flex items-center gap-1.5 text-[12px] font-medium text-text-body shrink-0 cursor-pointer"
                  >
                    {sortDirection === 'desc' ? (
                      <>
                        <ArrowDownWideNarrow className="w-4 h-4" aria-hidden="true" />
                        <span>Tertinggi</span>
                      </>
                    ) : (
                      <>
                        <ArrowUpNarrowWide className="w-4 h-4 text-accent-blue" aria-hidden="true" />
                        <span>Terendah</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* 3. Saldo Minimum USD */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-text-body">Saldo Minimum (USD)</span>
                  {minEquityUsd > 0 ? (
                    <span className="text-accent-blue font-semibold num-mono">
                      ≥ {formatCompactUsd(minEquityUsd)}
                    </span>
                  ) : null}
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {EQUITY_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => {
                        isEditingUsdRef.current = false;
                        setCustomUsdText(formatEditableUsd(p.value));
                        onChangeMinEquityUsd(p.value);
                      }}
                      className={`h-[38px] rounded-[8px] text-[11px] num-mono border transition-colors cursor-pointer ${
                        minEquityUsd === p.value
                          ? 'bg-surface-elevated border-white/[0.2] text-text-primary font-semibold'
                          : 'bg-surface-input border-border-default text-text-secondary'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-[13px] text-text-muted num-mono">$</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={customUsdText}
                    onFocus={() => {
                      isEditingUsdRef.current = true;
                    }}
                    onBlur={() => {
                      isEditingUsdRef.current = false;
                      setCustomUsdText(formatEditableUsd(minEquityUsd));
                    }}
                    onChange={(e) => {
                      setCustomUsdText(e.target.value);
                      onChangeMinEquityUsd(parseFlexibleUsdInput(e.target.value));
                    }}
                    placeholder="Ketik mis. 250k atau 5m…"
                    aria-label="Nominal minimum ekuitas USD"
                    className="w-full h-[42px] rounded-[10px] bg-surface-input border border-border-default focus:border-white/25 pl-7 pr-9 text-[16px] text-text-primary placeholder:text-text-dim num-mono"
                  />
                  {customUsdText ? (
                    <button
                      type="button"
                      onClick={() => {
                        isEditingUsdRef.current = false;
                        setCustomUsdText('');
                        onChangeMinEquityUsd(0);
                      }}
                      aria-label="Hapus batas minimum USD"
                      className="absolute right-2.5 w-7 h-7 flex items-center justify-center text-text-muted cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  ) : null}
                </div>
              </div>

              {/* 4. Jenis Pasar */}
              <div className="space-y-2">
                <span className="block text-[12px] font-medium text-text-body">Jenis Pasar</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {MARKET_CATEGORY_OPTIONS.map((cat) => {
                    const active =
                      effectiveMarketFilter === cat.id ||
                      (cat.id === 'PERP' && effectiveMarketFilter === 'PERP_ACTIVE');
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => onChangeFilter(cat.id)}
                        className={`h-[40px] rounded-[9px] text-[12px] border transition-colors cursor-pointer ${
                          active
                            ? 'bg-surface-elevated border-white/[0.18] text-text-primary font-semibold'
                            : 'bg-surface-input border-border-default text-text-secondary'
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 5. Tag Kustom */}
              {availableTags.length > 0 ? (
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-text-body">
                    <Tag className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
                    <span>Tag Kustom</span>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {availableTags.map(({ tag, count }) => {
                      const active = selectedTag?.toLowerCase() === tag.toLowerCase();
                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedTag(active ? null : tag)}
                          className={`h-[36px] px-3 rounded-full text-[12px] border inline-flex items-center gap-1.5 cursor-pointer ${
                            active
                              ? 'bg-accent-brand-dim border-accent-brand-border text-accent-blue font-semibold'
                              : 'bg-surface-input border-border-default text-text-secondary'
                          }`}
                        >
                          <span>{tag}</span>
                          <span className="text-[10.5px] num-mono opacity-75">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* 6. Sembunyikan Market Maker */}
              {onToggleExcludeMarketMakers ? (
                <div className="rounded-[12px] bg-surface-plot border border-white/[0.06] p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-text-primary">
                      Sembunyikan Market Maker (MM)
                    </div>
                    <div className="text-[11px] text-text-muted">
                      Kecualikan wallet bertag MM dari daftar &amp; total
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={excludeMarketMakers}
                    onClick={onToggleExcludeMarketMakers}
                    aria-label="Toggle sembunyikan Market Maker"
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                      excludeMarketMakers ? 'bg-accent-blue' : 'bg-surface-elevated'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        excludeMarketMakers ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              ) : null}
            </div>

            <div className="px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-rail border-t border-white/[0.08] flex items-center gap-2.5 shrink-0">
              {hasSecondaryFilter ? (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={handleResetSecondaryFilters}
                  className="h-[44px] px-4"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </Button>
              ) : null}
              <Button
                variant="primary"
                size="md"
                onClick={() => setMobileSheetOpen(false)}
                className="flex-1 h-[44px]"
              >
                <span>Tampilkan {filteredRows.length} Wallet</span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
});
