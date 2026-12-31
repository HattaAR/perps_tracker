import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  BarChart3,
  ChevronRight,
  Eye,
  EyeOff,
  Lock,
  Menu,
  Plus,
  RefreshCw,
  Search,
  ShieldOff,
  Square,
  Star,
} from 'lucide-react';
import {
  getWalletPnlValue,
  WATCHLIST_PNL_BASIS_META,
  type WatchlistPnlBasis,
} from '../../domain';
import type {
  PortfolioCacheRecord,
  WalletSnapshotRecord,
  WalletStatusBadge,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { SweepIntervalMode } from '../../services/sweepEngine';
import type { WsConnectionStatus } from '../../services/wsManager';
import { useSweepProgress, type SweepProgressStore } from '../../store/sweepProgressStore';
import { formatCompactUsd, shortenAddress } from '../../utils/format';
import {
  Button,
  InfoTooltip,
  SearchInput,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
  type StatusBadgeTone,
} from '../ui/Primitives';

export type AppActiveView = 'overview' | 'wallet';
export type TopNavSection = 'overview' | 'wallet' | 'activity' | 'risk';

export interface TopBarSearchableCoin {
  coin: string;
  ticker: string;
  totalExposureUsd: number;
  biasDirection: 'LONG' | 'SHORT' | 'NEUTRAL';
}

export interface TopBarBreadcrumbItem {
  label: string;
  onClick?: () => void;
}

const INTERVAL_OPTIONS: readonly SegmentedOption<SweepIntervalMode>[] = [
  { value: '1m', label: '1m', title: 'Sapuan otomatis tiap 1 menit setelah selesai' },
  { value: '2m', label: '2m', title: 'Sapuan otomatis tiap 2 menit setelah selesai' },
  { value: '5m', label: '5m', title: 'Sapuan otomatis tiap 5 menit setelah selesai' },
  { value: 'manual', label: 'Manual', title: 'Hanya sapu saat tombol Sync diklik' },
];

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

interface TopBarSweepControlsProps {
  shellMode: 'topbar' | 'sidebar';
  totalWallets: number;
  mmWalletCount: number;
  nonMmWalletCount: number;
  positionsSyncedCount: number;
  nonMmFillsSyncedCount: number;
  ledgerSyncedCount: number;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  sweepIntervalMode: SweepIntervalMode;
  hideBalances: boolean;
  excludeMarketMakers: boolean;
  progressStore?: SweepProgressStore;
  onToggleHideBalances: () => void;
  onToggleExcludeMarketMakers?: () => void;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onTakeOverLeadership?: () => void;
  onOpenAddModal?: () => void;
}

/**
 * Isolated leaf subscribed directly to `sweepProgressStore` so background Worker
 * `PROGRESS` ticks NEVER re-render `App`, `AppTopBar`, or `PnlChart`.
 */
const TopBarSweepControls = memo(function TopBarSweepControls({
  shellMode,
  totalWallets,
  mmWalletCount,
  nonMmWalletCount,
  positionsSyncedCount,
  nonMmFillsSyncedCount,
  ledgerSyncedCount,
  isLeader,
  wsStatus,
  sweepIntervalMode,
  hideBalances,
  excludeMarketMakers,
  progressStore,
  onToggleHideBalances,
  onToggleExcludeMarketMakers,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
  onTakeOverLeadership,
  onOpenAddModal,
}: TopBarSweepControlsProps) {
  const sweepProgress = useSweepProgress(progressStore);

  const posCount = Math.min(
    totalWallets,
    sweepProgress.running ? sweepProgress.positionsSynced : positionsSyncedCount,
  );
  const nonMmFillsCount = Math.min(
    nonMmWalletCount,
    sweepProgress.running
      ? (sweepProgress.nonMmFillsSynced ??
        Math.min(nonMmWalletCount, sweepProgress.fillsSynced))
      : nonMmFillsSyncedCount,
  );
  const ledgerCount = Math.min(
    totalWallets,
    sweepProgress.running ? sweepProgress.ledgerSynced : ledgerSyncedCount,
  );

  const progressSummary = `Positions ${posCount}/${totalWallets} · Fills ${nonMmFillsCount}/${nonMmWalletCount}${
    mmWalletCount > 0 ? ` (${mmWalletCount} MM on-demand)` : ''
  } · Ledger ${ledgerCount}/${totalWallets}`;

  const statusMeta: { tone: StatusBadgeTone; label: string; pulse: boolean } = !isLeader
    ? { tone: 'passive', label: 'Mode Pasif', pulse: false }
    : sweepProgress.running
      ? { tone: 'brand', label: `Sapuan ${posCount}/${totalWallets}`, pulse: true }
      : wsStatus === 'live'
        ? { tone: 'live', label: 'Leader', pulse: false }
        : wsStatus === 'reconnecting' || wsStatus === 'connecting'
          ? { tone: 'reconnecting', label: 'Reconnecting', pulse: true }
          : { tone: 'offline', label: 'Leader · Offline', pulse: false };

  if (shellMode === 'sidebar') {
    const mobileSyncDotClass = !isLeader
      ? 'bg-risk-med'
      : sweepProgress.running
        ? 'bg-accent-blue animate-pulse'
        : wsStatus === 'live'
          ? 'bg-perp-long'
          : 'bg-text-muted';

    return (
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Compact Mobile Sync / Stop / Takeover Pill (< lg — comfortable 40px touch target) */}
        <div className="lg:hidden inline-flex items-center">
          {!isLeader && onTakeOverLeadership ? (
            <button
              type="button"
              onClick={onTakeOverLeadership}
              title="Mode Pasif · Ambil alih kepemimpinan tab"
              aria-label="Ambil alih kepemimpinan tab"
              className="h-[40px] sm:h-[34px] px-3 sm:px-2.5 rounded-full bg-[#241B0D] hover:bg-[#312412] border border-[#F59E0B]/35 text-[11.5px] sm:text-[11px] font-semibold text-[#FDE68A] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-[#F59E0B] shrink-0" aria-hidden="true" />
              <span>Ambil</span>
            </button>
          ) : sweepProgress.running ? (
            <button
              type="button"
              onClick={onCancelSweep}
              title={`Hentikan sapuan (${posCount}/${totalWallets})`}
              aria-label="Hentikan sapuan"
              className="h-[40px] sm:h-[34px] px-3 sm:px-2.5 rounded-full bg-[#241B0D] hover:bg-[#312412] border border-[#F59E0B]/35 text-[#FDE68A] inline-flex items-center gap-1.5 text-[11px] font-medium num-mono cursor-pointer"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${mobileSyncDotClass}`} aria-hidden="true" />
              <Square className="w-2.5 h-2.5 fill-current shrink-0" aria-hidden="true" />
              <span>
                {posCount}/{totalWallets}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRefreshAll}
              disabled={totalWallets === 0}
              title={`Sinkronkan semua wallet (${posCount}/${totalWallets})`}
              aria-label="Sinkronkan semua wallet"
              className="h-[40px] w-[40px] sm:h-[34px] sm:w-[34px] rounded-full bg-surface-frame hover:bg-surface-elevated border border-border-default text-text-secondary hover:text-text-primary relative inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
              <span
                aria-hidden="true"
                className={`absolute top-2 right-2 sm:top-1.5 sm:right-1.5 w-1.5 h-1.5 rounded-full ${mobileSyncDotClass}`}
              />
            </button>
          )}
        </div>

        {/* Market Maker Exclusion Toggle with Indonesian Helper Tooltip */}
        {onToggleExcludeMarketMakers ? (
          <div className="hidden sm:inline-flex items-center gap-1 rounded-full bg-surface-frame border border-border-default pl-2.5 pr-1.5 h-[34px]">
            <button
              type="button"
              role="switch"
              aria-checked={excludeMarketMakers}
              onClick={onToggleExcludeMarketMakers}
              className="inline-flex items-center gap-1.5 text-[11.5px] font-medium cursor-pointer"
            >
              <ShieldOff
                className={`w-3.5 h-3.5 ${
                  excludeMarketMakers ? 'text-accent-blue' : 'text-text-muted'
                }`}
                aria-hidden="true"
              />
              <span className={excludeMarketMakers ? 'text-text-primary' : 'text-text-muted'}>
                {excludeMarketMakers ? 'Tanpa MM' : 'Semua MM'}
              </span>
            </button>
            <InfoTooltip
              label="Penjelasan filter Market Maker"
              align="right"
              content="Market Maker (MM) sering membuka posisi hedging dua arah. Aktifkan 'Tanpa MM' agar bias Long/Short dan radar pasar mencerminkan taruhan murni whale."
            />
          </div>
        ) : null}

        {/* Privacy Eye Icon */}
        <button
          type="button"
          onClick={onToggleHideBalances}
          title={hideBalances ? 'Tampilkan nominal saldo' : 'Sembunyikan nominal saldo'}
          aria-label={hideBalances ? 'Tampilkan nominal saldo' : 'Sembunyikan nominal saldo'}
          className={`h-[40px] w-[40px] sm:h-[34px] sm:w-[34px] rounded-full border inline-flex items-center justify-center transition-colors cursor-pointer ${
            hideBalances
              ? 'bg-surface-elevated border-white/[0.16] text-text-primary'
              : 'bg-surface-frame hover:bg-surface-elevated border-border-default text-text-muted hover:text-text-primary'
          }`}
        >
          {hideBalances ? (
            <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
          ) : (
            <Eye className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
          )}
        </button>

        {/* High-Contrast Primary CTA (+ Tambah Wallet) */}
        {onOpenAddModal ? (
          <Button
            variant="primary"
            size="sm"
            onClick={onOpenAddModal}
            aria-label="Tambah Wallet"
            className="h-[40px] w-[40px] sm:w-auto sm:h-[34px] px-0 sm:px-3.5 rounded-full"
          >
            <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Tambah Wallet</span>
          </Button>
        ) : null}

        <span className="sr-only" data-testid="topbar-sweep-progress">
          {statusMeta.label} {posCount}/{totalWallets}
        </span>
      </div>
    );
  }

  // Backward-compatible legacy `topbar` mode (preserves existing component tests)
  return (
    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
      {isLeader ? (
        <div className="hidden lg:inline-flex">
          <SegmentedControl
            options={INTERVAL_OPTIONS}
            value={sweepIntervalMode}
            onChange={onChangeSweepIntervalMode}
            ariaLabel="Interval sapuan otomatis"
            title="Jeda setelah 1 putaran sapuan selesai"
            size="xs"
            accentActive
          />
        </div>
      ) : null}

      <Button
        variant="secondary"
        size="icon"
        onClick={onToggleHideBalances}
        title={hideBalances ? 'Tampilkan angka saldo' : 'Sembunyikan angka saldo'}
        aria-label={hideBalances ? 'Tampilkan angka saldo' : 'Sembunyikan angka saldo'}
      >
        {hideBalances ? (
          <EyeOff className="w-3.5 h-3.5 text-text-secondary" />
        ) : (
          <Eye className="w-3.5 h-3.5 text-text-secondary" />
        )}
      </Button>

      {isLeader ? (
        sweepProgress.running ? (
          <Button
            variant="warning"
            size="icon"
            onClick={onCancelSweep}
            title={`Hentikan Sapuan · ${progressSummary}`}
            aria-label="Hentikan Sapuan"
          >
            <Square className="w-3 h-3 fill-current" />
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="icon"
            onClick={onRefreshAll}
            disabled={totalWallets === 0}
            title={`Refresh Semua · ${progressSummary}`}
            aria-label="Refresh Semua"
          >
            <RefreshCw className="w-3.5 h-3.5 text-text-secondary" />
          </Button>
        )
      ) : null}

      <div
        className="hidden sm:flex items-center gap-1.5"
        title={progressSummary}
        data-testid="topbar-sweep-progress"
      >
        {!isLeader && onTakeOverLeadership ? (
          <button
            type="button"
            onClick={onTakeOverLeadership}
            className="h-[34px] px-2.5 rounded-full bg-[#241B0D] hover:bg-[#312412] border border-[#F59E0B]/35 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#FDE68A] cursor-pointer"
          >
            <Lock className="w-3 h-3 text-[#F59E0B]" aria-hidden="true" />
            <span>Pasif · Ambil Alih</span>
          </button>
        ) : (
          <div className="h-[34px] px-2.5 rounded-full bg-surface-elevated border border-border-default inline-flex items-center gap-2">
            <StatusBadge
              tone={statusMeta.tone}
              dot
              pulse={statusMeta.pulse}
              className="border-0 bg-transparent px-0 py-0 text-[11px]"
            >
              {statusMeta.label}
            </StatusBadge>
            <span className="hidden 2xl:inline text-[10.5px] text-text-muted num-mono border-l border-white/[0.08] pl-2">
              {posCount}/{totalWallets}
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

export interface AppTopBarProps {
  activeSection: TopNavSection;
  wallets: readonly WatchlistWalletRecord[];
  snapshotsByAddress: ReadonlyMap<string, WalletSnapshotRecord>;
  portfoliosByAddress?: ReadonlyMap<string, PortfolioCacheRecord>;
  pnlBasis?: WatchlistPnlBasis;
  selectedAddress: string | null;
  highLiqRiskCount: number;
  totalWallets: number;
  mmWalletCount: number;
  nonMmWalletCount: number;
  positionsSyncedCount: number;
  nonMmFillsSyncedCount: number;
  ledgerSyncedCount: number;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  sweepIntervalMode: SweepIntervalMode;
  hideBalances: boolean;
  progressStore?: SweepProgressStore;
  /** Clean 3-page Sidebar Shell props */
  shellMode?: 'topbar' | 'sidebar';
  breadcrumbs?: readonly TopBarBreadcrumbItem[];
  excludeMarketMakers?: boolean;
  searchableCoins?: readonly TopBarSearchableCoin[];
  onOpenQuickJump?: () => void;
  onToggleExcludeMarketMakers?: () => void;
  onSelectCoin?: (coin: string) => void;
  onOpenSidebar?: () => void;
  onSelectSection: (section: TopNavSection) => void;
  onSelectAddress: (address: string) => void;
  onOpenMobileWatchlist: () => void;
  onOpenAddModal: () => void;
  onToggleHideBalances: () => void;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onTakeOverLeadership?: () => void;
}

const NAV_ITEMS: ReadonlyArray<{ id: TopNavSection; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'wallet', label: 'Wallet' },
  { id: 'activity', label: 'Aktivitas' },
  { id: 'risk', label: 'Risiko' },
];

type GlobalSearchResult =
  | { kind: 'wallet'; key: string; wallet: WatchlistWalletRecord }
  | { kind: 'coin'; key: string; coin: TopBarSearchableCoin };

/**
 * Ultra-Clean Single-Row Top Bar:
 * - Left: Mobile menu trigger + quiet Breadcrumb (no duplicate filters!)
 * - Center: Quick Jump Search pill (`Ctrl+K`)
 * - Right: `Tanpa MM` toggle + Privacy Eye + crisp white `+ Tambah Wallet`
 */
export const AppTopBar = memo(function AppTopBar({
  activeSection,
  wallets,
  snapshotsByAddress,
  portfoliosByAddress,
  pnlBasis = 'activeUPnl',
  selectedAddress,
  highLiqRiskCount,
  totalWallets,
  mmWalletCount,
  nonMmWalletCount,
  positionsSyncedCount,
  nonMmFillsSyncedCount,
  ledgerSyncedCount,
  isLeader,
  wsStatus,
  sweepIntervalMode,
  hideBalances,
  progressStore,
  shellMode = 'topbar',
  breadcrumbs = [],
  excludeMarketMakers = true,
  searchableCoins = [],
  onOpenQuickJump,
  onToggleExcludeMarketMakers,
  onSelectCoin,
  onSelectSection,
  onSelectAddress,
  onOpenMobileWatchlist,
  onOpenAddModal,
  onToggleHideBalances,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
  onTakeOverLeadership,
}: AppTopBarProps) {
  const [quickQuery, setQuickQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);

  const isSidebarShell = shellMode === 'sidebar';

  const quickResults = useMemo<GlobalSearchResult[]>(() => {
    const q = quickQuery.trim().toLowerCase();
    const matchedWallets = (
      q
        ? wallets.filter(
            (w) =>
              w.label.toLowerCase().includes(q) ||
              w.address.toLowerCase().includes(q) ||
              w.note.toLowerCase().includes(q) ||
              w.tags.some((t) => t.toLowerCase().includes(q)),
          )
        : wallets
    ).slice(0, 6);

    const out: GlobalSearchResult[] = matchedWallets.map((wallet) => ({
      kind: 'wallet',
      key: `w:${wallet.address}`,
      wallet,
    }));

    if (q && searchableCoins.length > 0 && onSelectCoin) {
      const matchedCoins = searchableCoins
        .filter(
          (c) => c.ticker.toLowerCase().includes(q) || c.coin.toLowerCase().includes(q),
        )
        .slice(0, 4);
      for (const coin of matchedCoins) {
        out.push({ kind: 'coin', key: `c:${coin.coin}`, coin });
      }
    }
    return out;
  }, [wallets, searchableCoins, onSelectCoin, quickQuery]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [quickQuery, searchOpen]);

  useEffect(() => {
    if (isSidebarShell) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        desktopInputRef.current?.focus();
        desktopInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSidebarShell]);

  useEffect(() => {
    if (!searchOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(ev.target as Node)
      ) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [searchOpen]);

  const handleSelectQuickResult = useCallback(
    (item: GlobalSearchResult) => {
      setSearchOpen(false);
      setQuickQuery('');
      if (item.kind === 'wallet') {
        onSelectAddress(item.wallet.address);
      } else if (onSelectCoin) {
        onSelectCoin(item.coin.coin);
      }
    },
    [onSelectAddress, onSelectCoin],
  );

  const handleSearchKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSearchOpen(false);
        desktopInputRef.current?.blur();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSearchOpen(true);
        setHighlightedIdx((prev) =>
          quickResults.length === 0 ? 0 : (prev + 1) % quickResults.length,
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSearchOpen(true);
        setHighlightedIdx((prev) =>
          quickResults.length === 0
            ? 0
            : (prev - 1 + quickResults.length) % quickResults.length,
        );
        return;
      }
      if (e.key === 'Enter' && quickResults.length > 0) {
        e.preventDefault();
        const target = quickResults[highlightedIdx] ?? quickResults[0];
        if (target) handleSelectQuickResult(target);
      }
    },
    [quickResults, highlightedIdx, handleSelectQuickResult],
  );

  return (
    <header
      aria-label="Navigasi Global HL·TRACK"
      className="sticky top-0 z-30 bg-header/95 backdrop-blur-md pt-[env(safe-area-inset-top)] shrink-0"
    >
      <div
        className={`${
          isSidebarShell
            ? 'h-[58px] px-3 sm:px-5 lg:pr-5 lg:pl-2'
            : 'h-[54px] px-3 sm:px-5 max-w-[1600px] mx-auto border-b border-white/[0.07]'
        } flex items-center justify-between gap-2.5 sm:gap-3`}
      >
        {/* Left: Quiet Breadcrumb (Sidebar Shell — zero duplicate mobile hamburger!) OR Legacy Brand + Nav */}
        {isSidebarShell ? (
          <div className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="lg:hidden w-[26px] h-[26px] rounded-[7px] bg-[#F4F4F6] flex items-center justify-center shrink-0"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <rect x="2.6" y="3.2" width="10.8" height="2.2" rx="1.1" fill="#0B0B0D" />
                <rect x="2.6" y="6.9" width="7.8" height="2.2" rx="1.1" fill="#0B0B0D" />
                <rect x="2.6" y="10.6" width="5.2" height="2.2" rx="1.1" fill="#0B0B0D" />
              </svg>
            </span>

            <nav aria-label="Lokasi halaman" className="flex items-center gap-1.5 min-w-0 text-[13px]">
              {breadcrumbs.map((seg, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <span
                    key={`${seg.label}:${idx}`}
                    className="inline-flex items-center gap-1.5 min-w-0"
                  >
                    {idx > 0 ? (
                      <ChevronRight
                        className="w-3.5 h-3.5 text-text-dim shrink-0"
                        aria-hidden="true"
                      />
                    ) : null}
                    {seg.onClick && !isLast ? (
                      <button
                        type="button"
                        onClick={seg.onClick}
                        className="text-text-muted hover:text-text-primary transition-colors cursor-pointer truncate"
                      >
                        {seg.label}
                      </button>
                    ) : (
                      <span
                        className={
                          isLast
                            ? 'text-text-primary font-semibold truncate'
                            : 'text-text-muted truncate'
                        }
                      >
                        {seg.label}
                      </span>
                    )}
                  </span>
                );
              })}
            </nav>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 sm:gap-5 lg:gap-6 min-w-0">
            <button
              type="button"
              onClick={onOpenMobileWatchlist}
              aria-label="Buka Watchlist"
              className="hidden sm:inline-flex lg:hidden h-[36px] px-2.5 rounded-full bg-surface-elevated border border-border-default items-center gap-1.5 text-text-primary cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4 text-text-secondary" />
              <span className="text-[11px] font-semibold num-mono text-text-secondary">
                {totalWallets}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('overview')}
              className="inline-flex items-center gap-2 shrink-0 cursor-pointer"
              aria-label="HL·TRACK ke Overview"
            >
              <span className="w-[28px] h-[28px] rounded-[8px] bg-[#F4F4F6] flex items-center justify-center shrink-0">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="2.6" y="3.2" width="10.8" height="2.2" rx="1.1" fill="#0B0B0D" />
                  <rect x="2.6" y="6.9" width="7.8" height="2.2" rx="1.1" fill="#0B0B0D" />
                  <rect x="2.6" y="10.6" width="5.2" height="2.2" rx="1.1" fill="#0B0B0D" />
                </svg>
              </span>
              <span className="text-[15px] font-bold tracking-[-0.02em] text-text-primary">
                HL·TRACK
              </span>
            </button>

            <nav aria-label="Navigasi Halaman" className="hidden lg:flex items-center gap-6">
              {NAV_ITEMS.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectSection(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative py-1 text-[13px] transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      isActive
                        ? 'text-text-primary font-semibold'
                        : 'text-text-muted hover:text-text-body font-medium'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.id === 'risk' && highLiqRiskCount > 0 ? (
                      <span className="px-1.5 rounded-full bg-[rgba(248,113,113,0.16)] text-perp-short text-[10px] font-semibold num-mono leading-[16px]">
                        {highLiqRiskCount}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>
        )}

        {/* Center-Right: Quick Jump Trigger (`Ctrl+K`) + Right Controls */}
        <div className="flex items-center gap-2 ml-auto min-w-0">
          {isSidebarShell && onOpenQuickJump ? (
            <>
              <button
                type="button"
                onClick={onOpenQuickJump}
                aria-label="Loncat cepat ke wallet atau koin (Ctrl+K)"
                className="hidden md:flex items-center justify-between gap-3 h-[34px] w-[250px] lg:w-[290px] px-3.5 rounded-full bg-surface-frame hover:bg-surface-panel border border-border-default hover:border-border-strong text-[12px] text-text-muted hover:text-text-body transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <Search className="w-3.5 h-3.5 text-text-muted shrink-0" aria-hidden="true" />
                  <span className="truncate">Loncat ke wallet atau koin...</span>
                </span>
                <kbd className="px-1.5 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[10px] font-medium text-text-muted num-mono shrink-0">
                  Ctrl+K
                </kbd>
              </button>

              <button
                type="button"
                onClick={onOpenQuickJump}
                aria-label="Cari cepat wallet atau koin"
                className="md:hidden h-[40px] w-[40px] sm:h-[34px] sm:w-[34px] rounded-full bg-surface-frame hover:bg-surface-elevated border border-border-default flex items-center justify-center text-text-secondary hover:text-text-primary cursor-pointer shrink-0"
              >
                <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            <div
              ref={searchContainerRef}
              className="hidden md:block relative w-[240px] lg:w-[290px]"
            >
              <SearchInput
                ref={desktopInputRef}
                value={quickQuery}
                onValueChange={(val) => {
                  setQuickQuery(val);
                  setSearchOpen(true);
                }}
                onFocus={() => setSearchOpen(true)}
                onKeyDown={handleSearchKeyDown}
                shortcutHint="⌘K"
                placeholder="Cari wallet..."
                aria-label="Cari wallet"
                aria-expanded={searchOpen}
                aria-autocomplete="list"
              />
              {searchOpen ? (
                <div className="absolute left-0 right-0 top-[calc(100%+8px)] rounded-[14px] bg-[#16161B] border border-white/[0.12] z-50 overflow-hidden shadow-2xl">
                  <div role="listbox" className="py-1.5 max-h-[320px] overflow-y-auto">
                    {quickResults.map((item, idx) => {
                      const isHighlighted = idx === highlightedIdx;
                      if (item.kind === 'coin') {
                        return (
                          <button
                            key={item.key}
                            type="button"
                            role="option"
                            aria-selected={false}
                            onMouseEnter={() => setHighlightedIdx(idx)}
                            onClick={() => handleSelectQuickResult(item)}
                            className={`w-full px-3.5 py-2 flex items-center justify-between text-left cursor-pointer ${
                              isHighlighted ? 'bg-surface-hover' : ''
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-text-primary">
                              <BarChart3 className="w-3.5 h-3.5 text-accent-blue" />
                              {item.coin.ticker}
                            </span>
                            <span className="text-[12px] text-text-body num-mono">
                              {formatCompactUsd(item.coin.totalExposureUsd, { hideBalances })}
                            </span>
                          </button>
                        );
                      }
                      const w = item.wallet;
                      const snap = snapshotsByAddress.get(w.address) ?? null;
                      const port = portfoliosByAddress?.get(w.address.trim().toLowerCase()) ?? null;
                      const pnlVal = getWalletPnlValue({
                        snapshot: snap,
                        portfolioRecord: port,
                        pnlBasis,
                      });
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="option"
                          aria-selected={activeSection === 'wallet' && selectedAddress === w.address}
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onClick={() => handleSelectQuickResult(item)}
                          className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer ${
                            isHighlighted ? 'bg-surface-hover' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              {w.pinned ? (
                                <Star className="w-3 h-3 text-risk-med fill-risk-med shrink-0" />
                              ) : null}
                              <span className="text-[12.5px] font-semibold text-text-primary truncate">
                                {w.label}
                              </span>
                              {snap?.statusBadge ? (
                                <StatusBadge
                                  tone={badgeToneForWallet(snap.statusBadge)}
                                  className="text-[9.5px] px-1.5 py-0"
                                >
                                  {snap.statusBadge}
                                </StatusBadge>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-text-muted num-mono truncate">
                              {shortenAddress(w.address)}
                            </div>
                          </div>
                          <div className="text-right num-mono shrink-0">
                            <div className="text-[12px] font-semibold text-text-body">
                              {snap && Number.isFinite(snap.accountValueUsd)
                                ? formatCompactUsd(snap.accountValueUsd, { hideBalances })
                                : '—'}
                            </div>
                            {pnlVal !== null && Math.abs(pnlVal) > 1e-6 ? (
                              <div
                                className={`text-[10px] ${
                                  pnlVal > 0 ? 'text-perp-long' : 'text-perp-short'
                                }`}
                              >
                                {formatCompactUsd(pnlVal, { signed: true, hideBalances })}{' '}
                                {WATCHLIST_PNL_BASIS_META[pnlBasis].shortLabel}
                              </div>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          )}

          <TopBarSweepControls
            shellMode={shellMode}
            totalWallets={totalWallets}
            mmWalletCount={mmWalletCount}
            nonMmWalletCount={nonMmWalletCount}
            positionsSyncedCount={positionsSyncedCount}
            nonMmFillsSyncedCount={nonMmFillsSyncedCount}
            ledgerSyncedCount={ledgerSyncedCount}
            isLeader={isLeader}
            wsStatus={wsStatus}
            sweepIntervalMode={sweepIntervalMode}
            hideBalances={hideBalances}
            excludeMarketMakers={excludeMarketMakers}
            progressStore={progressStore}
            onToggleHideBalances={onToggleHideBalances}
            onToggleExcludeMarketMakers={onToggleExcludeMarketMakers}
            onChangeSweepIntervalMode={onChangeSweepIntervalMode}
            onRefreshAll={onRefreshAll}
            onCancelSweep={onCancelSweep}
            onTakeOverLeadership={onTakeOverLeadership}
            onOpenAddModal={onOpenAddModal}
          />
        </div>
      </div>
    </header>
  );
});
