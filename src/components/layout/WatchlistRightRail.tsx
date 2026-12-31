import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDownUp,
  LayoutList,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldOff,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import {
  filterAndSortWatchlist,
  getSnapshotMarginUsedUsd,
  getWalletPnlValue,
  isMarketMakerWallet,
  selectLiquidationRiskPositions,
  WATCHLIST_PNL_BASIS_META,
  type WatchlistFilterMode,
  type WatchlistPnlBasis,
  type WatchlistPnlFilter,
  type WatchlistRowWithSnapshot,
  type WatchlistSortMode,
} from '../../domain';
import type {
  PortfolioCacheRecord,
  WalletSnapshotRecord,
  WalletStatusBadge,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { SweepIntervalMode } from '../../services/sweepEngine';
import type { WatchlistSortDirection } from '../../store/watchlistStore';
import { formatCompactUsd, shortenAddress } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';
import {
  Button,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
} from '../ui/Primitives';
import { HeroNumber } from '../wallet/HeroNumber';
import {
  countActiveWatchlistFilters,
  getWatchlistSortLabel,
  WatchlistFilterControls,
} from '../wallet/WatchlistFilterControls';
import type { AppActiveView } from './AppTopBar';

const MOBILE_INTERVAL_OPTIONS: readonly SegmentedOption<SweepIntervalMode>[] = [
  { value: '1m', label: '1m' },
  { value: '2m', label: '2m' },
  { value: '5m', label: '5m' },
  { value: 'manual', label: 'Manual' },
];

export interface WatchlistRightRailProps {
  activeView: AppActiveView;
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  snapshotsByAddress: ReadonlyMap<string, WalletSnapshotRecord>;
  portfoliosByAddress?: ReadonlyMap<string, PortfolioCacheRecord>;
  selectedAddress: string | null;
  activeWalletRecord: WatchlistWalletRecord | null;
  activeWalletEquityUsd: number | null;
  activeWalletModeLabel?: string | null;
  activeWalletUpdatedAt?: number | null;
  activeWalletIncomplete?: boolean;
  totalEquityUsd: number;
  positionsSyncedCount: number;
  mmWalletCount: number;
  incompleteBalanceCount: number;
  isPositionsProvisional: boolean;
  excludeMarketMakers: boolean;
  isLeader: boolean;
  hideBalances: boolean;
  filter: WatchlistFilterMode;
  sortBy: WatchlistSortMode;
  /** Optional controlled filter props (falls back to internal state when omitted) */
  searchQuery?: string;
  minEquityUsd?: number;
  pnlFilter?: WatchlistPnlFilter;
  pnlBasis?: WatchlistPnlBasis;
  sortDirection?: WatchlistSortDirection;
  mobileDrawerOpen: boolean;
  sweepIntervalMode?: SweepIntervalMode;
  onChangeSweepIntervalMode?: (mode: SweepIntervalMode) => void;
  onCloseMobileDrawer: () => void;
  onSelectAddress: (address: string) => void;
  onSelectPriorityPosition: (address: string) => void;
  onChangeSearchQuery?: (query: string) => void;
  onChangeFilter: (filter: WatchlistFilterMode) => void;
  onChangeMinEquityUsd?: (minUsd: number) => void;
  onChangePnlFilter?: (pnlFilter: WatchlistPnlFilter) => void;
  onChangePnlBasis?: (basis: WatchlistPnlBasis) => void;
  onChangeSort: (sort: WatchlistSortMode) => void;
  onChangeSortDirection?: (dir: WatchlistSortDirection) => void;
  onResetFilters?: () => void;
  onRefreshPortfolios?: () => void;
  onOpenDirectory?: () => void;
  onToggleExcludeMarketMakers: () => void;
  onOpenAddModal: () => void;
  onOpenEditModal: (wallet: WatchlistWalletRecord) => void;
  onOpenBackupModal: () => void;
  onRefreshPrimary: () => void;
  onLoadSeedWallets: () => void;
}

const RAIL_SECTION_HEIGHT = 28;
const RAIL_ROW_HEIGHT = 60;

type RailDisplayItem =
  | { kind: 'section'; key: string; title: string; count: number; pinned: boolean }
  | { kind: 'row'; key: string; row: WatchlistRowWithSnapshot };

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

function getEmblemStyle(badge: WalletStatusBadge | undefined): string {
  switch (badge) {
    case 'LONG':
      return 'bg-[rgba(46,184,114,0.14)] text-perp-long border-perp-long/30';
    case 'SHORT':
      return 'bg-[rgba(229,83,83,0.14)] text-perp-short border-perp-short/30';
    case 'SPOT':
    case 'PERP+SPOT':
      return 'bg-[rgba(56,189,248,0.14)] text-spot-buy border-spot-buy/30';
    default:
      return 'bg-surface-elevated text-text-secondary border-border-default';
  }
}

function getDirectionBadgeText(badge: WalletStatusBadge | undefined): {
  label: string;
  className: string;
} {
  switch (badge) {
    case 'LONG':
      return { label: 'LONG', className: 'text-perp-long' };
    case 'SHORT':
      return { label: 'SHORT', className: 'text-perp-short' };
    case 'SPOT':
      return { label: 'SPOT', className: 'text-spot-buy' };
    case 'PERP+SPOT':
      return { label: 'PERP+SPOT', className: 'text-spot-buy' };
    default:
      return { label: 'IDLE', className: 'text-text-dim' };
  }
}

function buildRailDisplayItems(
  rows: readonly WatchlistRowWithSnapshot[],
): RailDisplayItem[] {
  const pinnedRows = rows.filter((r) => r.wallet.pinned);
  const regularRows = rows.filter((r) => !r.wallet.pinned);
  const showSeparators = pinnedRows.length > 0 && regularRows.length > 0;

  if (!showSeparators) {
    return rows.map((row) => ({ kind: 'row', key: row.wallet.address, row }));
  }

  return [
    {
      kind: 'section',
      key: 'rail-sec:pinned',
      title: 'Dibintangi',
      count: pinnedRows.length,
      pinned: true,
    },
    ...pinnedRows.map((row): RailDisplayItem => ({
      kind: 'row',
      key: row.wallet.address,
      row,
    })),
    {
      kind: 'section',
      key: 'rail-sec:others',
      title: 'Lainnya',
      count: regularRows.length,
      pinned: false,
    },
    ...regularRows.map((row): RailDisplayItem => ({
      kind: 'row',
      key: row.wallet.address,
      row,
    })),
  ];
}

interface PriorityItem {
  key: string;
  walletAddress: string;
  walletLabel: string;
  ticker: string;
  direction: 'LONG' | 'SHORT';
  sizeUsd: number;
  kind: 'risk' | 'size';
  metricText: string;
  metricClass: string;
  subText: string;
}

interface VirtualWatchlistRowsProps {
  rows: readonly WatchlistRowWithSnapshot[];
  activeView: AppActiveView;
  selectedAddress: string | null;
  sortBy: WatchlistSortMode;
  pnlBasis: WatchlistPnlBasis;
  hideBalances: boolean;
  maxHeightClass?: string;
  onSelectAddress: (address: string) => void;
  onOpenEditModal: (wallet: WatchlistWalletRecord) => void;
}

/**
 * Clean 3-column virtualized watchlist (`Wallet | Ekuitas | PnL / Margin`).
 * Strictly ZERO `liveMidsStore` subscriptions — renders static Dexie snapshot & portfolioCache figures only.
 * Displays a subtle section separator when both Pinned and Non-Pinned wallets are visible.
 */
function VirtualWatchlistRows({
  rows,
  activeView,
  selectedAddress,
  sortBy,
  pnlBasis,
  hideBalances,
  maxHeightClass = 'h-[360px]',
  onSelectAddress,
  onOpenEditModal,
}: VirtualWatchlistRowsProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const displayItems = useMemo(() => buildRailDisplayItems(rows), [rows]);
  const pnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];
  const sortLabel = getWatchlistSortLabel(sortBy, pnlBasis);

  const virtualizer = useVirtualizer({
    count: displayItems.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (idx) => displayItems[idx]?.key ?? idx,
    estimateSize: (idx) =>
      displayItems[idx]?.kind === 'section' ? RAIL_SECTION_HEIGHT : RAIL_ROW_HEIGHT,
    overscan: 6,
    initialRect: { width: 340, height: 360 },
  });

  const virtualItems = virtualizer.getVirtualItems();
  const useVirtualized = virtualItems.length > 0;
  const showMarginMetric = sortBy === 'marginUsed';

  const renderSection = (item: Extract<RailDisplayItem, { kind: 'section' }>) => (
    <div className="h-[28px] px-4 bg-surface-plot/85 border-b border-white/[0.06] flex items-center justify-between gap-2 text-[10px]">
      <span className="inline-flex items-center gap-1 font-semibold text-text-secondary">
        {item.pinned ? (
          <Star className="w-2.5 h-2.5 text-risk-med fill-risk-med shrink-0" aria-hidden="true" />
        ) : null}
        <span>{item.title}</span>
        <span className="text-text-muted font-normal num-mono">({item.count})</span>
      </span>
      <span className="text-text-dim truncate">
        {item.pinned ? `Atas · ${sortLabel}` : sortLabel}
      </span>
    </div>
  );

  const renderRow = (row: WatchlistRowWithSnapshot) => {
    const { wallet, snapshot, pnlValueUsd } = row;
    const isActive = activeView === 'wallet' && selectedAddress === wallet.address;
    const badge = snapshot?.statusBadge;
    const dirInfo = getDirectionBadgeText(badge);
    const marginUsed = getSnapshotMarginUsedUsd(snapshot);
    const isIncomplete = snapshot?.balanceStatus === 'belum lengkap';
    const initials = getInitials(wallet.label, wallet.address);

    return (
      <div
        className={`group relative h-[60px] px-4 flex items-center transition-colors border-b border-white/[0.045] ${
          isActive
            ? 'bg-accent-brand-dim/45'
            : 'hover:bg-surface-hover/55'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectAddress(wallet.address)}
          className="w-full grid grid-cols-[minmax(0,1.28fr)_minmax(0,0.82fr)_minmax(0,0.9fr)] items-center gap-2 text-left cursor-pointer"
        >
          {/* Col 1: Emblem + Label + Short Address */}
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-[32px] h-[32px] rounded-full border flex items-center justify-center text-[10.5px] font-bold num-mono shrink-0 ${getEmblemStyle(
                badge,
              )}`}
            >
              {initials}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                {wallet.pinned ? (
                  <Star className="w-2.5 h-2.5 text-risk-med fill-risk-med shrink-0" />
                ) : null}
                <span
                  className={`text-[12.5px] truncate ${
                    isActive
                      ? 'font-semibold text-accent-brand'
                      : 'font-semibold text-text-primary'
                  }`}
                >
                  {wallet.label}
                </span>
              </div>
              <div className="text-[10.5px] text-text-muted num-mono truncate">
                {shortenAddress(wallet.address, 4, 4)}
                {isIncomplete ? ' · !' : ''}
              </div>
            </div>
          </div>

          {/* Col 2: Ekuitas */}
          <div className="text-right num-mono min-w-0">
            <div className="text-[12px] font-semibold text-text-primary truncate">
              {snapshot && Number.isFinite(snapshot.accountValueUsd)
                ? formatCompactUsd(snapshot.accountValueUsd, { hideBalances })
                : '—'}
            </div>
          </div>

          {/* Col 3: Margin Terpakai (when sorting by Margin) or Unified PnL for `pnlBasis` */}
          <div className="text-right num-mono min-w-0 pr-8 [@media(hover:hover)]:pr-0 group-hover:pr-7 transition-[padding]">
            {showMarginMetric ? (
              <div
                title="Total margin Perp terpakai berdasarkan snapshot terakhir"
                className={`text-[11.5px] font-semibold truncate ${
                  marginUsed > 0 ? 'text-accent-brand' : 'text-text-dim'
                }`}
              >
                {marginUsed > 0 ? formatCompactUsd(marginUsed, { hideBalances }) : '—'}
              </div>
            ) : pnlValueUsd === null ? (
              <div
                title={`Data ${pnlMeta.label} belum termuat`}
                className="text-[11.5px] text-text-dim"
              >
                —
              </div>
            ) : Math.abs(pnlValueUsd) > 1e-6 ? (
              <div
                title={`${pnlMeta.label} · ${pnlMeta.sourceHint}`}
                className={`text-[11.5px] font-semibold truncate ${
                  pnlValueUsd > 0 ? 'text-perp-long' : 'text-perp-short'
                }`}
              >
                {formatCompactUsd(pnlValueUsd, { signed: true, hideBalances })}
              </div>
            ) : (
              <div
                title={`${pnlMeta.label} · ${pnlMeta.sourceHint}`}
                className="text-[11px] text-text-muted"
              >
                $0
              </div>
            )}
            <div className={`text-[9.5px] font-semibold tracking-[0.03em] ${dirInfo.className}`}>
              {dirInfo.label}
            </div>
          </div>
        </button>

        {/* Subtle Hover / Touch Edit Button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenEditModal(wallet);
          }}
          title={`Edit ${wallet.label}`}
          aria-label={`Edit ${wallet.label}`}
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100 [@media(hover:none)]:bg-surface-elevated absolute right-2 w-7 h-7 sm:w-6 sm:h-6 rounded-[6px] bg-surface-panel border border-border-default flex items-center justify-center text-text-secondary hover:text-text-primary transition-opacity cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
        </button>
      </div>
    );
  };

  return (
    <div
      ref={scrollRef}
      data-testid="watchlist-virtual-scroll"
      className={`${maxHeightClass} overflow-y-auto`}
    >
      {useVirtualized ? (
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualItems.map((vItem) => {
            const item = displayItems[vItem.index];
            if (!item) return null;
            return (
              <div
                key={item.key}
                data-index={vItem.index}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${vItem.size}px`,
                  transform: `translateY(${vItem.start}px)`,
                }}
              >
                {item.kind === 'section' ? renderSection(item) : renderRow(item.row)}
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          {displayItems.map((item) => (
            <div key={item.key}>
              {item.kind === 'section' ? renderSection(item) : renderRow(item.row)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Docked Right Rail (~28% desktop column) + Mobile Watchlist Bottom Sheet (< lg).
 * 1. Top Block: Total Ekuitas Watchlist summary + 2×2 clean utility actions (hidden on mobile Detail Wallet to avoid duplication)
 * 2. Middle Block: Virtualized Watchlist with full USD/PnL/Basis/Sort/Category filter controls (`@tanstack/react-virtual`, ZERO `allMids` sub)
 * 3. Bottom Block: Top 5 Prioritas Cepat (Nearest Liquidation Risk / Largest Open Positions)
 */
export const WatchlistRightRail = memo(function WatchlistRightRail({
  activeView,
  wallets,
  snapshots,
  snapshotsByAddress,
  portfoliosByAddress,
  selectedAddress,
  activeWalletUpdatedAt,
  totalEquityUsd,
  positionsSyncedCount,
  mmWalletCount,
  incompleteBalanceCount,
  isPositionsProvisional,
  excludeMarketMakers,
  isLeader,
  hideBalances,
  filter,
  sortBy,
  searchQuery: searchQueryProp,
  minEquityUsd: minEquityUsdProp,
  pnlFilter: pnlFilterProp,
  pnlBasis: pnlBasisProp,
  sortDirection: sortDirectionProp,
  mobileDrawerOpen,
  sweepIntervalMode,
  onChangeSweepIntervalMode,
  onCloseMobileDrawer,
  onSelectAddress,
  onSelectPriorityPosition,
  onChangeSearchQuery,
  onChangeFilter,
  onChangeMinEquityUsd,
  onChangePnlFilter,
  onChangePnlBasis,
  onChangeSort,
  onChangeSortDirection,
  onResetFilters,
  onRefreshPortfolios,
  onOpenDirectory,
  onToggleExcludeMarketMakers,
  onOpenAddModal,
  onOpenEditModal,
  onOpenBackupModal,
  onRefreshPrimary,
  onLoadSeedWallets,
}: WatchlistRightRailProps) {
  const [internalSearchQuery, setInternalSearchQuery] = useState('');
  const [internalMinEquityUsd, setInternalMinEquityUsd] = useState(0);
  const [internalPnlFilter, setInternalPnlFilter] = useState<WatchlistPnlFilter>('ALL');
  const [internalPnlBasis, setInternalPnlBasis] = useState<WatchlistPnlBasis>('activeUPnl');
  const [internalSortDirection, setInternalSortDirection] = useState<WatchlistSortDirection>('desc');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const filterInputRef = useRef<HTMLInputElement | null>(null);

  const searchQuery = searchQueryProp ?? internalSearchQuery;
  const minEquityUsd = minEquityUsdProp ?? internalMinEquityUsd;
  const pnlFilter = pnlFilterProp ?? internalPnlFilter;
  const pnlBasis = pnlBasisProp ?? internalPnlBasis;
  const sortDirection = sortDirectionProp ?? internalSortDirection;
  const pnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];

  const handleQueryChange = (q: string) => {
    if (onChangeSearchQuery) onChangeSearchQuery(q);
    else setInternalSearchQuery(q);
  };

  const handleMinEquityChange = (val: number) => {
    if (onChangeMinEquityUsd) onChangeMinEquityUsd(val);
    else setInternalMinEquityUsd(val);
  };

  const handlePnlFilterChange = (val: WatchlistPnlFilter) => {
    if (onChangePnlFilter) onChangePnlFilter(val);
    else setInternalPnlFilter(val);
  };

  const handlePnlBasisChange = (basis: WatchlistPnlBasis) => {
    if (onChangePnlBasis) onChangePnlBasis(basis);
    else setInternalPnlBasis(basis);
  };

  const handleSortDirectionChange = (dir: WatchlistSortDirection) => {
    if (onChangeSortDirection) onChangeSortDirection(dir);
    else setInternalSortDirection(dir);
  };

  const handleResetAll = () => {
    if (onResetFilters) {
      onResetFilters();
    } else {
      setInternalSearchQuery('');
      setInternalMinEquityUsd(0);
      setInternalPnlFilter('ALL');
      onChangeFilter('ALL');
    }
  };

  // Close mobile drawer on Escape + lock body scroll
  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobileDrawer();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileDrawerOpen, onCloseMobileDrawer]);

  const filteredRows = useMemo(
    () =>
      filterAndSortWatchlist(wallets, snapshotsByAddress, {
        query: searchQuery,
        filter,
        minEquityUsd,
        pnlFilter,
        pnlBasis,
        portfoliosByAddress,
        sortBy,
        sortDirection,
        pinFirst: true,
      }),
    [
      wallets,
      snapshotsByAddress,
      portfoliosByAddress,
      searchQuery,
      filter,
      minEquityUsd,
      pnlFilter,
      pnlBasis,
      sortBy,
      sortDirection,
    ],
  );

  const pnlLoadedCount = useMemo(() => {
    let loaded = 0;
    for (const w of wallets) {
      const addr = w.address.trim().toLowerCase();
      const val = getWalletPnlValue({
        snapshot: snapshotsByAddress.get(addr) ?? null,
        portfolioRecord: portfoliosByAddress?.get(addr) ?? null,
        pnlBasis,
      });
      if (val !== null) loaded++;
    }
    return loaded;
  }, [wallets, snapshotsByAddress, portfoliosByAddress, pnlBasis]);

  const activeFilterCount = countActiveWatchlistFilters({
    query: searchQuery,
    filter,
    minEquityUsd,
    pnlFilter,
  });

  // Latest sync timestamp across snapshots
  const latestSyncMs = useMemo(() => {
    if (activeView === 'wallet' && activeWalletUpdatedAt) {
      return activeWalletUpdatedAt;
    }
    let maxTs = 0;
    for (const s of snapshots) {
      if (s.updatedAt > maxTs) maxTs = s.updatedAt;
    }
    return maxTs > 0 ? maxTs : null;
  }, [activeView, activeWalletUpdatedAt, snapshots]);

  // Top 5 Priority Items: Nearest High/Med Liq Risk first, topped up with Largest Positions (0 allMids sub)
  const priorityItems = useMemo<PriorityItem[]>(() => {
    const items: PriorityItem[] = [];
    const seen = new Set<string>();

    const risky = selectLiquidationRiskPositions({
      wallets,
      snapshots,
      includeMediumRisk: true,
      excludeMarketMakers,
    });

    for (const r of risky) {
      if (items.length >= 5) break;
      const key = `${r.walletAddress}:${r.coin}`;
      seen.add(key);
      items.push({
        key,
        walletAddress: r.walletAddress,
        walletLabel: r.walletLabel,
        ticker: r.ticker,
        direction: r.direction,
        sizeUsd: r.positionValueUsd,
        kind: 'risk',
        metricText: `${r.distanceDisplay}`,
        metricClass: r.risk === 'HIGH' ? 'text-perp-short' : 'text-risk-med',
        subText: r.risk === 'HIGH' ? 'Liq High' : 'Liq Med',
      });
    }

    if (items.length < 5) {
      const walletMap = new Map<string, WatchlistWalletRecord>();
      for (const w of wallets) {
        if (excludeMarketMakers && isMarketMakerWallet(w)) continue;
        walletMap.set(w.address.toLowerCase(), w);
      }

      const largestCandidates: Array<{
        key: string;
        walletAddress: string;
        walletLabel: string;
        ticker: string;
        direction: 'LONG' | 'SHORT';
        sizeUsd: number;
        uPnl: number;
        leverage: number;
      }> = [];

      for (const snap of snapshots) {
        const addr = snap.address.toLowerCase();
        const wallet = walletMap.get(addr);
        if (!wallet) continue;
        for (const pos of snap.positions) {
          const key = `${addr}:${pos.coin}`;
          if (seen.has(key)) continue;
          largestCandidates.push({
            key,
            walletAddress: addr,
            walletLabel: wallet.label,
            ticker: pos.ticker,
            direction: pos.direction,
            sizeUsd: pos.positionValueUsd,
            uPnl: pos.unrealizedPnlUsd,
            leverage: pos.leverageValue,
          });
        }
      }

      largestCandidates.sort((a, b) => b.sizeUsd - a.sizeUsd);
      for (const cand of largestCandidates) {
        if (items.length >= 5) break;
        items.push({
          key: cand.key,
          walletAddress: cand.walletAddress,
          walletLabel: cand.walletLabel,
          ticker: cand.ticker,
          direction: cand.direction,
          sizeUsd: cand.sizeUsd,
          kind: 'size',
          metricText: formatCompactUsd(cand.uPnl, { signed: true, hideBalances }),
          metricClass: cand.uPnl >= 0 ? 'text-perp-long' : 'text-perp-short',
          subText: `${cand.direction} ${cand.leverage}x`,
        });
      }
    }

    return items;
  }, [wallets, snapshots, excludeMarketMakers, hideBalances]);

  const handleFourthButtonClick = () => {
    if (onOpenDirectory) {
      onOpenDirectory();
      return;
    }
    setShowAdvancedFilters((prev) => {
      const next = !prev;
      if (next) {
        window.setTimeout(() => filterInputRef.current?.focus(), 40);
      }
      return next;
    });
  };

  const renderWatchlistBlock = (isDrawer: boolean) => (
    <div className={isDrawer ? 'flex-1 flex flex-col min-h-0' : 'flex flex-col'}>
      {/* Watchlist Block Header + Unified Filter Controls */}
      <div className="px-4 pt-3.5 pb-3 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[14px] font-semibold text-text-primary tracking-[-0.01em]">
              Watchlist
            </h2>
            <span className="px-1.5 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[10.5px] font-semibold text-text-secondary num-mono">
              {wallets.length}
            </span>
          </div>

          {onOpenDirectory ? (
            <button
              type="button"
              onClick={() => {
                if (isDrawer) onCloseMobileDrawer();
                onOpenDirectory();
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-text-secondary hover:text-accent-brand transition-colors cursor-pointer shrink-0"
            >
              <LayoutList className="w-3 h-3" aria-hidden="true" />
              <span>Daftar Penuh</span>
            </button>
          ) : null}
        </div>

        <WatchlistFilterControls
          variant="rail"
          query={searchQuery}
          filter={filter}
          minEquityUsd={minEquityUsd}
          pnlFilter={pnlFilter}
          pnlBasis={pnlBasis}
          sortBy={sortBy}
          sortDirection={sortDirection}
          matchedCount={filteredRows.length}
          totalCount={wallets.length}
          pnlLoadedCount={pnlLoadedCount}
          isLeader={isLeader}
          advancedOpen={showAdvancedFilters}
          onToggleAdvanced={() => setShowAdvancedFilters((prev) => !prev)}
          searchInputRef={isDrawer ? undefined : filterInputRef}
          onChangeQuery={handleQueryChange}
          onChangeFilter={onChangeFilter}
          onChangeMinEquityUsd={handleMinEquityChange}
          onChangePnlFilter={handlePnlFilterChange}
          onChangePnlBasis={handlePnlBasisChange}
          onChangeSortBy={onChangeSort}
          onChangeSortDirection={handleSortDirectionChange}
          onRefreshPortfolios={onRefreshPortfolios}
          onResetAll={handleResetAll}
        />
      </div>

      {/* 3-Column Subheader (`Wallet | Ekuitas | Explicit PnL Label or Margin`) */}
      <div className="px-4 py-1.5 border-y border-white/[0.06] bg-surface-plot/50 grid grid-cols-[minmax(0,1.28fr)_minmax(0,0.82fr)_minmax(0,0.9fr)] gap-2 text-[10.5px] font-medium text-text-muted shrink-0">
        <span>Wallet</span>
        <span className="text-right">Ekuitas</span>
        <span className="text-right truncate" title={pnlMeta.sourceHint}>
          {sortBy === 'marginUsed' ? 'Margin / Arah' : `${pnlMeta.label}`}
        </span>
      </div>

      {/* Virtualized Rows or Empty States */}
      {wallets.length === 0 ? (
        <div className="px-4 py-8 text-center space-y-3">
          <p className="text-[12.5px] font-medium text-text-body">
            Watchlist masih kosong
          </p>
          <p className="text-[11.5px] text-text-muted leading-[1.5]">
            Tambahkan alamat 0x... lewat Smart Paste atau muat 22 wallet uji nyata Hyperliquid.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (isDrawer) onCloseMobileDrawer();
              onLoadSeedWallets();
            }}
            className="w-full"
          >
            <Sparkles className="w-3.5 h-3.5 text-accent-brand" />
            <span>Muat Contoh Wallet Uji (22)</span>
          </Button>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="px-4 py-8 text-center space-y-2.5">
          <p className="text-[12.5px] font-medium text-text-secondary">
            Tidak ada wallet yang cocok
          </p>
          <p className="text-[11px] text-text-muted">
            Coba longgarkan batas USD minimum, filter {pnlMeta.label}, atau kata kunci pencarian.
          </p>
          {activeFilterCount > 0 ? (
            <Button variant="secondary" size="xs" onClick={handleResetAll}>
              <RotateCcw className="w-3 h-3 text-accent-brand" />
              <span>Reset Filter</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <VirtualWatchlistRows
          rows={filteredRows}
          activeView={activeView}
          selectedAddress={selectedAddress}
          sortBy={sortBy}
          pnlBasis={pnlBasis}
          hideBalances={hideBalances}
          maxHeightClass={isDrawer ? 'flex-1 min-h-0' : 'h-[360px]'}
          onSelectAddress={(addr) => {
            onSelectAddress(addr);
            if (isDrawer) onCloseMobileDrawer();
          }}
          onOpenEditModal={(w) => {
            if (isDrawer) onCloseMobileDrawer();
            onOpenEditModal(w);
          }}
        />
      )}
    </div>
  );

  return (
    <>
      {/* TOP BLOCK: Total Ekuitas Watchlist + 2×2 Utility Actions. */}
      <section
        aria-label="Ringkasan Ekuitas dan Aksi Cepat"
        data-testid="overview-kpi-equity"
        className={`${
          activeView === 'wallet' ? 'hidden lg:block ' : ''
        }order-1 lg:order-none lg:col-start-2 lg:row-start-1 bg-rail border-b border-white/[0.08] p-4 sm:p-5 space-y-3.5 min-w-0`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="text-[13.5px] font-semibold text-text-body truncate">
              Total Ekuitas Watchlist
            </h2>
            {isPositionsProvisional ? (
              <StatusBadge
                tone="provisional"
                className="text-[9.5px] px-1.5 py-0"
                title="Sapuan latar belakang masih berjalan atau belum mencakup seluruh watchlist."
              >
                Sementara
              </StatusBadge>
            ) : null}
          </div>

          <span className="px-2 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[10.5px] font-medium text-text-secondary num-mono shrink-0">
            {positionsSyncedCount}/{wallets.length} wallet
          </span>
        </div>

        {/* Big Hero Monospace Value */}
        <div className="space-y-1.5">
          <div className="text-[28px] sm:text-[30px] leading-[34px] font-bold text-text-primary truncate">
            <HeroNumber value={totalEquityUsd} hideBalances={hideBalances} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
            <div className="flex items-center gap-2 num-mono">
              <span>
                {latestSyncMs
                  ? `${formatWibTime(latestSyncMs).replace(' WIB', '')} WIB`
                  : 'Menunggu sinkronisasi'}
              </span>
              {isLeader ? (
                <button
                  type="button"
                  onClick={onRefreshPrimary}
                  disabled={wallets.length === 0}
                  className="inline-flex items-center gap-1 py-1 -my-1 text-text-secondary hover:text-text-primary transition-colors cursor-pointer disabled:opacity-40 font-sans"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  <span>Refresh</span>
                </button>
              ) : (
                <span className="text-text-dim font-sans">Read-Cache</span>
              )}
            </div>

            {excludeMarketMakers && mmWalletCount > 0 ? (
              <span className="text-[10.5px] text-text-muted">
                penuh (termasuk {mmWalletCount} MM)
              </span>
            ) : incompleteBalanceCount > 0 ? (
              <span className="text-[10.5px] text-incomplete">
                {incompleteBalanceCount} belum lengkap
              </span>
            ) : null}
          </div>

          {/* Mobile-only compact Sweep Interval selector */}
          {isLeader && sweepIntervalMode && onChangeSweepIntervalMode ? (
            <div className="lg:hidden pt-1 flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-text-muted">Interval Sapuan</span>
              <SegmentedControl
                options={MOBILE_INTERVAL_OPTIONS}
                value={sweepIntervalMode}
                onChange={onChangeSweepIntervalMode}
                ariaLabel="Interval sapuan otomatis mobile"
                size="xs"
                accentActive
              />
            </div>
          ) : null}
        </div>

        {/* 2×2 Read-Only Action Button Grid */}
        <div className="grid grid-cols-2 gap-2.5 pt-0.5">
          <button
            type="button"
            onClick={onOpenAddModal}
            className="h-[44px] lg:h-[40px] px-2.5 sm:px-3 rounded-[7px] bg-accent-cta hover:bg-accent-cta-hover active:bg-accent-cta-active text-white text-[12px] sm:text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Tambah Wallet</span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={excludeMarketMakers}
            onClick={onToggleExcludeMarketMakers}
            className={`h-[44px] lg:h-[40px] px-2.5 sm:px-3 rounded-[7px] border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              excludeMarketMakers
                ? 'bg-surface-elevated border-accent-brand-border text-text-primary'
                : 'bg-surface-elevated/70 border-border-default text-text-secondary hover:bg-surface-hover hover:text-text-primary'
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${
                excludeMarketMakers ? 'bg-accent-brand' : 'bg-text-dim'
              }`}
            />
            <ShieldOff className="w-3.5 h-3.5 shrink-0 opacity-75 hidden sm:inline" aria-hidden="true" />
            <span>Kecualikan MM</span>
          </button>

          <button
            type="button"
            onClick={onOpenBackupModal}
            className="h-[44px] lg:h-[40px] px-2.5 sm:px-3 rounded-[7px] bg-surface-elevated hover:bg-surface-hover border border-border-default hover:border-border-strong text-[12px] font-medium text-text-body hover:text-text-primary inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-text-secondary shrink-0" aria-hidden="true" />
            <span>Export / Import</span>
          </button>

          <button
            type="button"
            onClick={handleFourthButtonClick}
            className="h-[44px] lg:h-[40px] px-2.5 sm:px-3 rounded-[7px] bg-surface-elevated hover:bg-surface-hover border border-border-default hover:border-border-strong text-[12px] font-medium text-text-body hover:text-text-primary inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LayoutList className="w-3.5 h-3.5 text-text-secondary shrink-0" aria-hidden="true" />
            <span>Daftar Wallet</span>
          </button>
        </div>
      </section>

      {/* LOWER RAIL BLOCK: Virtualized Watchlist (lg+) + Prioritas Cepat */}
      <aside
        aria-label="Panel Watchlist dan Prioritas Cepat"
        className="order-3 lg:order-none lg:col-start-2 lg:row-start-2 bg-rail border-t lg:border-t-0 border-white/[0.08] flex flex-col divide-y divide-white/[0.08] min-w-0"
      >
        <div className="hidden lg:block">{renderWatchlistBlock(false)}</div>

        <div className="flex flex-col">
          <div className="px-4 pt-3.5 pb-2 flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-text-primary tracking-[-0.01em]">
              Prioritas Cepat
            </h2>
            <span className="text-[10.5px] text-text-muted">
              Liq. Terdekat / Terbesar
            </span>
          </div>

          <div className="px-4 py-1.5 border-y border-white/[0.06] bg-surface-plot/50 grid grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)_minmax(0,0.9fr)] gap-2 text-[10.5px] font-medium text-text-muted">
            <span>Posisi</span>
            <span className="text-right">Size USD</span>
            <span className="text-right">Jarak / uPnL</span>
          </div>

          {priorityItems.length === 0 ? (
            <div className="px-4 py-7 text-center text-[11.5px] text-text-muted">
              Belum ada posisi Perp terbuka pada filter saat ini.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {priorityItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectPriorityPosition(item.walletAddress)}
                  className="w-full px-4 py-3 lg:py-2.5 grid grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)_minmax(0,0.9fr)] items-center gap-2 text-left hover:bg-surface-hover/55 active:bg-surface-hover/80 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-[2px] rotate-45 shrink-0 ${
                        item.kind === 'risk'
                          ? 'bg-perp-short'
                          : item.direction === 'LONG'
                            ? 'bg-perp-long'
                            : 'bg-accent-brand'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[12.5px] lg:text-[12px] font-semibold text-text-primary truncate">
                        {item.ticker}
                      </div>
                      <div className="text-[10.5px] lg:text-[10px] text-text-muted truncate">
                        {item.walletLabel}
                      </div>
                    </div>
                  </div>

                  <div className="text-right text-[12px] lg:text-[11.5px] font-semibold text-text-body num-mono truncate">
                    {formatCompactUsd(item.sizeUsd, { hideBalances })}
                  </div>

                  <div className="text-right num-mono min-w-0">
                    <div className={`text-[12px] lg:text-[11.5px] font-semibold truncate ${item.metricClass}`}>
                      {item.metricText}
                    </div>
                    <div className="text-[10px] lg:text-[9.5px] text-text-muted truncate">
                      {item.subText}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Watchlist Bottom Sheet (< sm) / Slide-Over Drawer (sm..md) */}
      {mobileDrawerOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Watchlist Drawer"
          data-testid="mobile-watchlist-drawer"
          className="lg:hidden fixed inset-0 z-50 flex items-end sm:items-stretch justify-center sm:justify-start"
        >
          <div
            onClick={onCloseMobileDrawer}
            className="fixed inset-0 bg-black/75"
          />
          <aside className="relative z-10 w-full sm:w-[372px] h-[88dvh] sm:h-dvh rounded-t-[16px] sm:rounded-none bg-rail border-t sm:border-t-0 sm:border-r border-white/[0.12] flex flex-col overflow-hidden">
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0" aria-hidden="true">
              <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
            </div>

            <div className="h-[48px] sm:h-[52px] px-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-[5px] bg-accent-brand inline-flex items-center justify-center">
                  <span className="w-2.5 h-0.5 rounded-full bg-white" />
                </span>
                <span className="text-[14.5px] font-bold text-text-primary">
                  HL·TRACK
                </span>
                <span className="text-[11.5px] text-text-muted num-mono">
                  ({wallets.length})
                </span>
              </div>
              <button
                type="button"
                onClick={onCloseMobileDrawer}
                aria-label="Tutup Watchlist Drawer"
                className="w-9 h-9 rounded-[7px] hover:bg-white/[0.06] flex items-center justify-center text-text-secondary hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 flex flex-col overscroll-contain">
              {renderWatchlistBlock(true)}
            </div>

            <div className="px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-white/[0.08] grid grid-cols-2 gap-2 shrink-0 bg-rail">
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  onCloseMobileDrawer();
                  onOpenAddModal();
                }}
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Wallet</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                onClick={() => {
                  onCloseMobileDrawer();
                  onOpenBackupModal();
                }}
              >
                <ArrowDownUp className="w-3.5 h-3.5" />
                <span>Backup JSON</span>
              </Button>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
});
