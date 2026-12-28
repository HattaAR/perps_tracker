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
  Activity,
  Eye,
  EyeOff,
  LayoutGrid,
  List,
  Lock,
  Menu,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Star,
  Wallet,
  X,
} from 'lucide-react';
import type {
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
  SearchInput,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
  type StatusBadgeTone,
} from '../ui/Primitives';

export type AppActiveView = 'overview' | 'wallet';
export type TopNavSection = 'overview' | 'wallet' | 'activity' | 'risk';

const INTERVAL_OPTIONS: readonly SegmentedOption<SweepIntervalMode>[] = [
  { value: '1m', label: '1m', title: 'Sapuan otomatis tiap 1 menit setelah selesai' },
  { value: '2m', label: '2m', title: 'Sapuan otomatis tiap 2 menit setelah selesai' },
  { value: '5m', label: '5m', title: 'Sapuan otomatis tiap 5 menit setelah selesai' },
  { value: 'manual', label: 'Manual', title: 'Hanya sapu saat tombol Refresh diklik' },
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
  onToggleHideBalances: () => void;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onTakeOverLeadership?: () => void;
}

/**
 * Isolated leaf subscribed directly to `sweepProgressStore` so background Worker
 * `PROGRESS` ticks NEVER re-render `App`, `AppTopBar`, `WatchlistRightRail`, or `PnlChart`.
 */
const TopBarSweepControls = memo(function TopBarSweepControls({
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
  onToggleHideBalances,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
  onTakeOverLeadership,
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

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
      {/* Compact Interval Selector (Desktop xl/lg) */}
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

      {/* Refresh / Stop Icon Button + Compact Isolated Progress */}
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

      {/* Eye Balance Visibility Toggle */}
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

      {/* Compact mobile live/passive indicator (< sm) */}
      <span
        title={progressSummary}
        className="sm:hidden inline-flex items-center justify-center h-[36px] w-[28px] rounded-[7px] bg-surface-elevated border border-border-default shrink-0"
      >
        <span
          className={`w-2 h-2 rounded-full ${
            !isLeader
              ? 'bg-risk-med'
              : sweepProgress.running
                ? 'bg-accent-brand animate-pulse'
                : wsStatus === 'live'
                  ? 'bg-perp-long'
                  : wsStatus === 'reconnecting' || wsStatus === 'connecting'
                    ? 'bg-risk-med animate-pulse'
                    : 'bg-text-muted'
          }`}
          aria-hidden="true"
        />
      </span>

      {/* Leader / Passive Status Badge (sm+) */}
      <div
        className="hidden sm:flex items-center gap-1.5"
        title={progressSummary}
        data-testid="topbar-sweep-progress"
      >
        {!isLeader && onTakeOverLeadership ? (
          <button
            type="button"
            onClick={onTakeOverLeadership}
            title="Tab lain sedang aktif. Klik untuk ambil alih sinkronisasi."
            className="h-[32px] px-2.5 rounded-[7px] bg-[#17130C] hover:bg-[#221A0E] border border-[#E5A93B]/35 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#FDE68A] transition-colors cursor-pointer"
          >
            <Lock className="w-3 h-3 text-[#E5A93B]" aria-hidden="true" />
            <span>Pasif · Ambil Alih</span>
          </button>
        ) : (
          <div className="h-[32px] px-2.5 rounded-[7px] bg-surface-elevated border border-border-default inline-flex items-center gap-2">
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
  { id: 'wallet', label: 'Detail Wallet' },
  { id: 'activity', label: 'Aktivitas' },
  { id: 'risk', label: 'Risiko' },
];

/**
 * Full-width 56px Top Navigation Bar (Zero left sidebar).
 * - Left: Coral-orange emblem + HL·TRACK + plain borderless text navigation tabs
 * - Center: Quick wallet search `Cari wallet...` with ⌘K keycap
 * - Right: Interval selector, isolated sweep refresh/stop, eye toggle, Leader/Passive status
 */
export const AppTopBar = memo(function AppTopBar({
  activeSection,
  wallets,
  snapshotsByAddress,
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
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);

  const shortcutHint = useMemo(() => {
    if (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform ?? '')) {
      return '⌘K';
    }
    return '⌘K';
  }, []);

  const quickResults = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    const list = q
      ? wallets.filter(
          (w) =>
            w.label.toLowerCase().includes(q) ||
            w.address.toLowerCase().includes(q) ||
            w.note.toLowerCase().includes(q) ||
            w.tags.some((t) => t.toLowerCase().includes(q)),
        )
      : wallets;
    return list.slice(0, 8);
  }, [wallets, quickQuery]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [quickQuery, searchOpen, mobileSearchOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const isDesktop =
          typeof window !== 'undefined' ? window.innerWidth >= 768 : true;
        if (isDesktop) {
          setSearchOpen(true);
          desktopInputRef.current?.focus();
          desktopInputRef.current?.select();
        } else {
          setMobileSearchOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (mobileSearchOpen) {
      mobileInputRef.current?.focus();
    }
  }, [mobileSearchOpen]);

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

  const handleSelectQuickWallet = useCallback(
    (address: string) => {
      setSearchOpen(false);
      setMobileSearchOpen(false);
      setQuickQuery('');
      onSelectAddress(address);
    },
    [onSelectAddress],
  );

  const handleSearchKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSearchOpen(false);
        setMobileSearchOpen(false);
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
        if (target) {
          handleSelectQuickWallet(target.address);
        }
      }
    },
    [quickResults, highlightedIdx, handleSelectQuickWallet],
  );

  const renderQuickResultList = () => (
    <div
      role="listbox"
      aria-label="Hasil pencarian cepat wallet"
      className="py-1.5 max-h-[320px] overflow-y-auto"
    >
      {quickResults.length === 0 ? (
        <div className="px-3.5 py-4 text-center space-y-2">
          <p className="text-[12px] text-text-secondary">
            Tidak ada wallet cocok untuk &ldquo;{quickQuery}&rdquo;
          </p>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => {
              setSearchOpen(false);
              setMobileSearchOpen(false);
              onOpenAddModal();
            }}
          >
            <Plus className="w-3 h-3 text-accent-brand" />
            <span>Tambah via Smart Paste</span>
          </Button>
        </div>
      ) : (
        quickResults.map((w, idx) => {
          const snap = snapshotsByAddress.get(w.address);
          const isHighlighted = idx === highlightedIdx;
          const isSelected = activeSection === 'wallet' && selectedAddress === w.address;
          return (
            <button
              key={w.address}
              type="button"
              role="option"
              aria-selected={isSelected}
              onMouseEnter={() => setHighlightedIdx(idx)}
              onClick={() => handleSelectQuickWallet(w.address)}
              className={`w-full px-3 py-2 flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
                isHighlighted ? 'bg-surface-hover' : 'hover:bg-surface-hover/70'
              }`}
            >
              <div className="min-w-0 flex-1">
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
                  {w.tags[0] ? ` · ${w.tags[0]}` : ''}
                </div>
              </div>
              <span className="text-[12px] font-semibold text-text-body num-mono shrink-0">
                {snap
                  ? formatCompactUsd(snap.accountValueUsd, { hideBalances })
                  : '—'}
              </span>
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <header
      aria-label="Navigasi Utama HL-TRACK"
      className="sticky top-0 z-30 bg-header border-b border-white/[0.08] pt-[env(safe-area-inset-top)] shrink-0"
    >
      <div className="h-[52px] lg:h-[56px] max-w-[1600px] mx-auto px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3">
        {/* Left: Tablet Drawer Trigger + Brand Emblem + Desktop Plain Nav */}
        <div className="flex items-center gap-2.5 sm:gap-5 lg:gap-6 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileWatchlist}
            aria-label="Buka Watchlist"
            className="hidden sm:inline-flex lg:hidden h-[36px] px-2.5 rounded-[7px] bg-surface-elevated hover:bg-surface-hover border border-border-default items-center gap-1.5 text-text-primary transition-colors cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4 text-text-secondary" />
            <span className="text-[11px] font-semibold num-mono text-text-secondary">
              {totalWallets}
            </span>
          </button>

          {/* Brand Emblem — Coral-Orange Square + HL·TRACK */}
          <button
            type="button"
            onClick={() => onSelectSection('overview')}
            className="inline-flex items-center gap-2 sm:gap-2.5 shrink-0 cursor-pointer"
            aria-label="HL·TRACK ke Overview"
          >
            <span className="w-[28px] h-[28px] sm:w-[30px] sm:h-[30px] rounded-[7px] bg-accent-brand flex items-center justify-center shrink-0">
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <rect x="2.5" y="3" width="11" height="2.2" rx="1" fill="#FFFFFF" />
                <rect x="2.5" y="6.9" width="8.2" height="2.2" rx="1" fill="#FFFFFF" />
                <rect x="2.5" y="10.8" width="5.4" height="2.2" rx="1" fill="#FFFFFF" />
              </svg>
            </span>
            <span className="text-[15px] sm:text-[16px] font-bold tracking-[-0.02em] text-text-primary">
              HL·TRACK
            </span>
          </button>

          {/* Desktop Plain Text Navigation (no boxes, no borders — crisp bright white active) */}
          <nav
            aria-label="Navigasi Halaman"
            className="hidden lg:flex items-center gap-6"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeSection === item.id;
              const isDisabled = item.id === 'wallet' && wallets.length === 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => onSelectSection(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-1 text-[13.5px] transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1.5 ${
                    isActive
                      ? 'text-text-primary font-semibold'
                      : 'text-text-muted hover:text-text-body font-medium'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.id === 'risk' && highLiqRiskCount > 0 ? (
                    <span className="px-1.5 py-0.2 rounded-full bg-[rgba(229,83,83,0.16)] text-perp-short text-[10px] font-semibold num-mono leading-[16px]">
                      {highLiqRiskCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Center-Right: Quick Search `Cari wallet...` + ⌘K */}
        <div
          ref={searchContainerRef}
          className="hidden md:block relative flex-1 max-w-[280px] lg:max-w-[300px] ml-auto"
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
            shortcutHint={shortcutHint}
            placeholder="Cari wallet..."
            aria-label="Cari wallet"
            aria-expanded={searchOpen}
            aria-autocomplete="list"
          />

          {searchOpen ? (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] rounded-[8px] bg-surface-panel border border-border-strong z-40 overflow-hidden shadow-2xl">
              <div className="px-3 py-1.5 border-b border-border-subtle flex items-center justify-between text-[10.5px] text-text-muted">
                <span>Lompat Cepat Wallet</span>
                <span className="num-mono">↑↓ · Enter · Esc</span>
              </div>
              {renderQuickResultList()}
            </div>
          ) : null}
        </div>

        {/* Right: Mobile Search Icon + Isolated Sweep Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="md:hidden">
            <Button
              variant="secondary"
              size="icon"
              onClick={() => setMobileSearchOpen((open) => !open)}
              aria-label="Cari wallet"
            >
              {mobileSearchOpen ? (
                <X className="w-3.5 h-3.5 text-text-secondary" />
              ) : (
                <Search className="w-3.5 h-3.5 text-text-secondary" />
              )}
            </Button>
          </div>

          <TopBarSweepControls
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
            progressStore={progressStore}
            onToggleHideBalances={onToggleHideBalances}
            onChangeSweepIntervalMode={onChangeSweepIntervalMode}
            onRefreshAll={onRefreshAll}
            onCancelSweep={onCancelSweep}
            onTakeOverLeadership={onTakeOverLeadership}
          />
        </div>
      </div>

      {/* Mobile Quick Search Bar (< md) */}
      {mobileSearchOpen ? (
        <div className="md:hidden border-t border-white/[0.06] px-3 py-2.5 bg-header space-y-2">
          <SearchInput
            ref={mobileInputRef}
            value={quickQuery}
            onValueChange={setQuickQuery}
            onKeyDown={handleSearchKeyDown}
            placeholder="Cari label, tag, atau 0x..."
            aria-label="Pencarian cepat wallet mobile"
          />
          <div className="rounded-[8px] bg-surface-panel border border-border-default overflow-hidden max-h-[55dvh] overflow-y-auto overscroll-contain">
            {renderQuickResultList()}
          </div>
        </div>
      ) : null}
    </header>
  );
});

export interface MobileBottomNavProps {
  activeSection: TopNavSection;
  walletsCount: number;
  highLiqRiskCount: number;
  onSelectSection: (section: TopNavSection) => void;
  onOpenWatchlist: () => void;
}

/**
 * One-handed fixed bottom thumb navigation for mobile/tablet (< lg).
 * Safe-area aware for notched phones & gesture bars.
 */
export const MobileBottomNav = memo(function MobileBottomNav({
  activeSection,
  walletsCount,
  highLiqRiskCount,
  onSelectSection,
  onOpenWatchlist,
}: MobileBottomNavProps) {
  const items: ReadonlyArray<{
    id: TopNavSection | 'watchlist';
    label: string;
    disabled?: boolean;
  }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'wallet', label: 'Detail', disabled: walletsCount === 0 },
    { id: 'activity', label: 'Aktivitas' },
    { id: 'risk', label: 'Risiko' },
    { id: 'watchlist', label: 'Watchlist' },
  ];

  return (
    <nav
      aria-label="Navigasi Bawah Mobile"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-header/95 backdrop-blur-md border-t border-white/[0.10] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 h-[58px]">
        {items.map((item) => {
          const isWatchlist = item.id === 'watchlist';
          const isActive = !isWatchlist && activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              aria-label={isWatchlist ? 'Buka Watchlist Drawer' : item.label}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                if (item.id === 'watchlist') {
                  onOpenWatchlist();
                } else {
                  onSelectSection(item.id);
                }
              }}
              className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors cursor-pointer disabled:opacity-35 active:bg-white/[0.04] ${
                isActive ? 'text-accent-brand' : 'text-text-muted hover:text-text-body'
              }`}
            >
              {isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 inset-x-3 h-[2px] rounded-b-full bg-accent-brand"
                />
              ) : null}
              <span className="relative inline-flex items-center justify-center">
                {item.id === 'overview' ? (
                  <LayoutGrid className="w-[18px] h-[18px]" aria-hidden="true" />
                ) : item.id === 'wallet' ? (
                  <Wallet className="w-[18px] h-[18px]" aria-hidden="true" />
                ) : item.id === 'activity' ? (
                  <Activity className="w-[18px] h-[18px]" aria-hidden="true" />
                ) : item.id === 'risk' ? (
                  <ShieldAlert className="w-[18px] h-[18px]" aria-hidden="true" />
                ) : (
                  <List className="w-[18px] h-[18px]" aria-hidden="true" />
                )}

                {item.id === 'risk' && highLiqRiskCount > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-perp-short text-white text-[9.5px] font-bold num-mono leading-[16px] text-center">
                    {highLiqRiskCount > 9 ? '9+' : highLiqRiskCount}
                  </span>
                ) : isWatchlist && walletsCount > 0 ? (
                  <span className="absolute -top-1.5 -right-3 px-1 h-[14px] rounded-[4px] bg-surface-elevated border border-white/[0.12] text-text-secondary text-[9px] font-semibold num-mono leading-[12px]">
                    {walletsCount}
                  </span>
                ) : null}
              </span>
              <span className="leading-none truncate max-w-[68px]">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
