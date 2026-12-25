import { memo, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ArrowRight,
  ChevronsLeft,
  LayoutGrid,
  Pencil,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import {
  filterAndSortWatchlist,
  type WatchlistFilterMode,
  type WatchlistSortMode,
} from '../../domain';
import type {
  WalletSnapshotRecord,
  WalletStatusBadge,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import { formatCompactUsd, shortenAddress } from '../../utils/format';

export type AppActiveView = 'overview' | 'wallet';

interface WatchlistSidebarProps {
  activeView: AppActiveView;
  wallets: readonly WatchlistWalletRecord[];
  snapshotsByAddress: ReadonlyMap<string, WalletSnapshotRecord>;
  selectedAddress: string | null;
  highLiqRiskCount?: number;
  collapsed: boolean;
  filter: WatchlistFilterMode;
  sortBy: WatchlistSortMode;
  hideBalances: boolean;
  onSelectOverview: () => void;
  onToggleCollapse: () => void;
  onSelectAddress: (address: string) => void;
  onChangeFilter: (filter: WatchlistFilterMode) => void;
  onChangeSort: (sort: WatchlistSortMode) => void;
  onOpenAddModal: () => void;
  onOpenEditModal: (wallet: WatchlistWalletRecord) => void;
  onOpenBackupModal: (initialTab?: 'export' | 'import') => void;
  onLoadSeedWallets: () => void;
}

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

function getSignalBadgeClass(badge: WalletStatusBadge): string {
  switch (badge) {
    case 'LONG':
      return 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]';
    case 'SHORT':
      return 'bg-[rgba(239,68,68,0.12)] text-[#EF4444]';
    case 'SPOT':
    case 'PERP+SPOT':
      return 'bg-[rgba(34,211,238,0.12)] text-[#22D3EE]';
    default:
      return 'text-[#5A6372]';
  }
}

function getStatusDotColor(badge: WalletStatusBadge | undefined): string {
  switch (badge) {
    case 'LONG':
      return '#22C55E';
    case 'SHORT':
      return '#EF4444';
    case 'SPOT':
    case 'PERP+SPOT':
      return '#22D3EE';
    default:
      return '#5A6372';
  }
}

const SORT_LABELS: Record<WatchlistSortMode, string> = {
  accountValue: 'Account Value',
  uPnl: 'Unrealized PnL',
  lastActive: 'Terakhir Aktif',
  addedAt: 'Urutan Tambah',
};

export const WatchlistSidebar = memo(function WatchlistSidebar({
  activeView,
  wallets,
  snapshotsByAddress,
  selectedAddress,
  highLiqRiskCount = 0,
  collapsed,
  filter,
  sortBy,
  hideBalances,
  onSelectOverview,
  onToggleCollapse,
  onSelectAddress,
  onChangeFilter,
  onChangeSort,
  onOpenAddModal,
  onOpenEditModal,
  onOpenBackupModal,
  onLoadSeedWallets,
}: WatchlistSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const isOverviewActive = activeView === 'overview';

  const filteredRows = useMemo(
    () =>
      filterAndSortWatchlist(wallets, snapshotsByAddress, {
        query: searchQuery,
        filter,
        sortBy,
        sortDirection: 'desc',
        pinFirst: false,
      }),
    [wallets, snapshotsByAddress, searchQuery, filter, sortBy],
  );

  // Collapsed Mode (64px — Frame 3 State 4A)
  if (collapsed) {
    return (
      <aside
        aria-label="Sidebar Watchlist Ringkas"
        className="w-[64px] shrink-0 bg-[#0B0D11] border-r border-white/[0.07] flex flex-col items-center py-3.5 gap-2.5 min-h-screen sticky top-0 h-screen"
      >
        <span className="w-2.5 h-2.5 rounded-full bg-[#D4F63D] shrink-0" title="HL·TRACK" />

        <button
          type="button"
          onClick={onToggleCollapse}
          title="Perluas sidebar watchlist"
          aria-label="Perluas sidebar watchlist"
          className="w-9 h-8 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] flex items-center justify-center text-[#9CA3AF] hover:text-[#F5F7FA] transition-colors cursor-pointer shrink-0"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onSelectOverview}
          title="Overview Watchlist"
          aria-label="Overview Watchlist"
          aria-current={isOverviewActive ? 'page' : undefined}
          className={`relative w-full h-[44px] flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            isOverviewActive ? 'bg-[#161A20]' : 'hover:bg-white/[0.025]'
          }`}
        >
          {isOverviewActive ? (
            <span className="absolute left-0 top-2 bottom-2 w-[2px] rounded-full bg-[#D4F63D]" />
          ) : null}
          <div
            className={`relative w-9 h-9 rounded-[9px] flex items-center justify-center ${
              isOverviewActive
                ? 'bg-[#1E2530] text-[#D4F63D]'
                : 'bg-[#13171F] text-[#8B94A3] hover:text-[#F5F7FA]'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
            {highLiqRiskCount > 0 ? (
              <span
                className="absolute top-1 right-1 w-[5px] h-[5px] rounded-full bg-[#EF4444]"
                title={`${highLiqRiskCount} posisi berisiko likuidasi High`}
              />
            ) : null}
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenAddModal}
          title="Tambah Wallet (Smart Paste)"
          aria-label="Tambah Wallet (Smart Paste)"
          className="w-9 h-[34px] rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] flex items-center justify-center text-[#D4F63D] font-bold text-[16px] leading-none transition-colors cursor-pointer shrink-0"
        >
          +
        </button>

        <div className="w-9 h-px bg-white/[0.06] shrink-0" />

        <div className="flex-1 w-full overflow-y-auto flex flex-col items-center gap-1.5 py-0.5">
          {filteredRows.map(({ wallet, snapshot }) => {
            const isActive = activeView === 'wallet' && selectedAddress === wallet.address;
            const initials = getInitials(wallet.label, wallet.address);
            const dotColor = getStatusDotColor(snapshot?.statusBadge);
            const tooltip = `${wallet.label} (${shortenAddress(wallet.address)})${
              snapshot
                ? ` · ${formatCompactUsd(snapshot.accountValueUsd, { hideBalances })} · ${snapshot.statusBadge}`
                : ''
            }`;

            return (
              <button
                key={wallet.address}
                type="button"
                onClick={() => onSelectAddress(wallet.address)}
                title={tooltip}
                className={`relative w-full h-[44px] flex items-center justify-center transition-colors cursor-pointer ${
                  isActive ? 'bg-[#161A20]' : 'hover:bg-white/[0.025]'
                }`}
              >
                {isActive ? (
                  <span className="absolute left-0 top-2 bottom-2 w-[2px] rounded-full bg-[#D4F63D]" />
                ) : null}
                <div
                  className={`w-9 h-9 rounded-[9px] flex flex-col items-center justify-center gap-[3px] ${
                    isActive
                      ? 'bg-[#1E2530] text-[#F5F7FA]'
                      : 'bg-[#13171F] text-[#8B94A3]'
                  }`}
                >
                  <span className="text-[11px] font-semibold leading-none">{initials}</span>
                  <div className="flex items-center gap-[3px]">
                    {wallet.pinned ? (
                      <span className="w-[4.5px] h-[4.5px] rounded-full bg-[#EAB308]" />
                    ) : null}
                    <span
                      className="w-[4.5px] h-[4.5px] rounded-full"
                      style={{ backgroundColor: dotColor }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="w-9 h-px bg-white/[0.06] shrink-0" />

        <button
          type="button"
          onClick={() => onOpenBackupModal('export')}
          title="Export / Import Watchlist JSON"
          aria-label="Export / Import Watchlist JSON"
          className="w-9 h-8 rounded-[8px] hover:bg-white/[0.05] flex items-center justify-center text-[#5A6372] hover:text-[#E5E7EB] transition-colors cursor-pointer shrink-0"
        >
          <ArrowDownUp className="w-3.5 h-3.5" />
        </button>
      </aside>
    );
  }

  // Expanded Mode (280px — Frame 1 v2)
  return (
    <aside
      aria-label="Sidebar Watchlist Multi-Wallet"
      className="w-[280px] shrink-0 bg-[#0A0C10] border-r border-white/[0.06] flex flex-col h-screen sticky top-0"
    >
      {/* Top Brand Header */}
      <div className="h-[58px] px-[18px] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#D4F63D] inline-block" />
          <span className="text-[15px] font-bold tracking-[-0.01em] text-[#F5F7FA]">
            HL·TRACK
          </span>
          <span className="text-[11px] text-[#5A6372]">· Read-only</span>
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Lipat sidebar (64px)"
          aria-label="Lipat sidebar"
          className="w-7 h-7 rounded-[6px] hover:bg-white/[0.05] flex items-center justify-center text-[#6E7785] hover:text-[#F5F7FA] transition-colors cursor-pointer"
        >
          <ChevronsLeft className="w-4 h-4" />
        </button>
      </div>

      {/* Permanent Top Navigation: Overview */}
      <div className="px-2 pb-2 shrink-0">
        <button
          type="button"
          onClick={onSelectOverview}
          aria-current={isOverviewActive ? 'page' : undefined}
          className={`relative w-full h-[40px] rounded-[8px] pl-4 pr-3 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
            isOverviewActive
              ? 'bg-[#161A20] text-[#F5F7FA]'
              : 'text-[#8B94A3] hover:bg-white/[0.025] hover:text-[#F5F7FA]'
          }`}
        >
          {isOverviewActive ? (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#D4F63D]" />
          ) : null}
          <span className="inline-flex items-center gap-2.5 text-[13px] font-semibold">
            <LayoutGrid
              className={`w-4 h-4 ${isOverviewActive ? 'text-[#D4F63D]' : 'text-[#6E7785]'}`}
            />
            <span>Overview</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#6E7785] tabular-nums-strict">
            {highLiqRiskCount > 0 ? (
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#EF4444]"
                title={`${highLiqRiskCount} posisi Liq. Risk High (< 5%)`}
              />
            ) : null}
            <span>{wallets.length}</span>
          </span>
        </button>
      </div>

      <div className="h-px bg-white/[0.04] mx-4 mb-3 shrink-0" />

      {/* Primary Sleek Dark CTA (+ Lime Icon, NOT solid neon block) */}
      <div className="px-4 pb-3 shrink-0">
        <button
          type="button"
          onClick={onOpenAddModal}
          className="w-full h-[38px] rounded-[10px] bg-[#161B22] hover:bg-[#1C232D] border border-white/[0.08] flex items-center justify-center gap-2 text-[13px] font-semibold text-[#F5F7FA] transition-colors cursor-pointer"
        >
          <span className="text-[#D4F63D] font-bold text-[16px] leading-none">+</span>
          <span>Tambah Wallet</span>
        </button>
      </div>

      {/* Search, Filter Tabs & Sort Bar */}
      <div className="px-4 pb-2.5 space-y-2.5 shrink-0">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-[#5A6372] absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari label, tag, atau 0x..."
            aria-label="Cari wallet"
            className="w-full h-[34px] rounded-[8px] bg-[#11141A] border border-white/[0.05] pl-8 pr-3 text-[12px] text-[#E5E7EB] placeholder:text-[#5A6372] focus:outline-none focus:border-white/[0.14] transition-colors"
          />
        </div>

        <div className="flex items-center gap-1">
          {(
            [
              { id: 'ALL', label: `All (${wallets.length})` },
              { id: 'PINNED', label: 'Pinned' },
              { id: 'PERP', label: 'Perp' },
              { id: 'SPOT', label: 'Spot' },
            ] as const
          ).map((item) => {
            const active =
              filter === item.id || (item.id === 'PERP' && filter === 'PERP_ACTIVE');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeFilter(item.id)}
                className={`h-[26px] px-2 rounded-[6px] text-[11px] transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                    : 'text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between pt-0.5 px-0.5">
          <span className="text-[10.5px] text-[#5A6372] uppercase tracking-[0.04em]">
            WATCHLIST · {filteredRows.length} WALLET
          </span>
          <select
            value={sortBy}
            onChange={(e) => onChangeSort(e.target.value as WatchlistSortMode)}
            aria-label="Urutkan watchlist"
            className="bg-transparent text-[11px] font-semibold text-[#8B94A3] hover:text-[#F5F7FA] focus:outline-none cursor-pointer text-right"
          >
            {(Object.keys(SORT_LABELS) as WatchlistSortMode[]).map((key) => (
              <option key={key} value={key} className="bg-[#0E1116] text-[#F5F7FA]">
                {SORT_LABELS[key]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="h-px bg-white/[0.04] shrink-0" />

      {/* Borderless Watchlist Rows */}
      <div className="flex-1 overflow-y-auto px-2 py-2">
        {wallets.length === 0 ? (
          <div className="px-3 py-8 text-center space-y-3">
            <p className="text-[12.5px] font-medium text-[#E5E7EB]">
              Watchlist masih kosong
            </p>
            <p className="text-[11px] text-[#5A6372] leading-[1.5]">
              Tambahkan alamat 0x... lewat Smart Paste atau muat daftar wallet uji nyata.
            </p>
            <button
              type="button"
              onClick={onLoadSeedWallets}
              className="w-full h-[34px] rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] inline-flex items-center justify-center gap-1.5 text-[11.5px] font-medium text-[#F5F7FA] transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D4F63D]" />
              <span>Muat Contoh Wallet Uji (22)</span>
            </button>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="px-3 py-8 text-center space-y-1.5">
            <p className="text-[12.5px] text-[#8B94A3]">Tidak ada wallet yang cocok</p>
            <p className="text-[11px] text-[#5A6372]">
              Coba ubah kata kunci pencarian atau filter kategori.
            </p>
          </div>
        ) : (
          filteredRows.map(({ wallet, snapshot }, idx) => {
            const isActive = activeView === 'wallet' && selectedAddress === wallet.address;
            const badge = snapshot?.statusBadge;
            const isIdle = !badge || badge === 'IDLE';
            const uPnl = snapshot?.perpUPnlUsd ?? null;
            const isIncomplete = snapshot?.balanceStatus === 'belum lengkap';
            const firstTagOrMode =
              wallet.tags[0] ?? (snapshot ? snapshot.mode : undefined);

            return (
              <div key={wallet.address}>
                <div
                  className={`group relative rounded-[8px] transition-colors ${
                    isActive ? 'bg-[#161A20]' : 'hover:bg-white/[0.025]'
                  }`}
                >
                  {isActive ? (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#D4F63D]" />
                  ) : null}

                  <button
                    type="button"
                    onClick={() => onSelectAddress(wallet.address)}
                    className="w-full text-left py-3 pl-4 pr-3.5 space-y-1 cursor-pointer"
                  >
                    {/* Row 1: Pin + Label + Signal Pill */}
                    <div className="flex items-center justify-between gap-2 pr-4">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {wallet.pinned ? (
                          <Star className="w-3 h-3 text-[#EAB308] fill-[#EAB308] shrink-0" />
                        ) : null}
                        <span
                          className={`text-[13px] truncate ${
                            isActive
                              ? 'font-semibold text-[#F5F7FA]'
                              : isIdle && snapshot
                                ? 'font-normal text-[#8B94A3]'
                                : 'font-semibold text-[#E5E7EB]'
                          }`}
                        >
                          {wallet.label}
                        </span>
                      </div>

                      {badge ? (
                        <span
                          className={`text-[9.5px] font-semibold tracking-[0.04em] uppercase px-1.5 py-0.5 rounded-[4px] shrink-0 ${getSignalBadgeClass(
                            badge,
                          )}`}
                        >
                          {badge}
                        </span>
                      ) : null}
                    </div>

                    {/* Row 2: Short Addr + Tag/Mode | uPnL Est. */}
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[#6E7785] tabular-nums-strict truncate">
                        {shortenAddress(wallet.address)}
                        {firstTagOrMode ? ` · ${firstTagOrMode}` : ''}
                      </span>
                      {uPnl !== null ? (
                        <span
                          title="Unrealized PnL berdasarkan snapshot terakhir"
                          className={`tabular-nums-strict font-semibold shrink-0 ${
                            Math.abs(uPnl) < 1e-6
                              ? 'text-[#5A6372] font-normal'
                              : uPnl > 0
                                ? 'text-[#22C55E]'
                                : 'text-[#EF4444]'
                          }`}
                        >
                          {Math.abs(uPnl) < 1e-6
                            ? '$0.00'
                            : formatCompactUsd(uPnl, { signed: true, hideBalances })}
                        </span>
                      ) : null}
                    </div>

                    {/* Row 3: Account Value + inline belum lengkap */}
                    <div className="flex items-center gap-1.5 text-[13px] tabular-nums-strict">
                      <span
                        className={`font-semibold ${
                          isActive
                            ? 'text-[#F5F7FA]'
                            : snapshot
                              ? 'text-[#E5E7EB]'
                              : 'text-[#5A6372] font-normal text-[11.5px]'
                        }`}
                      >
                        {snapshot
                          ? formatCompactUsd(snapshot.accountValueUsd, { hideBalances })
                          : 'Belum disinkronkan'}
                      </span>
                      {isIncomplete ? (
                        <span className="text-[10px] font-semibold text-[#FBBF24]">
                          · belum lengkap
                        </span>
                      ) : null}
                    </div>
                  </button>

                  {/* Hover Ghost Edit Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenEditModal(wallet);
                    }}
                    title={`Edit ${wallet.label}`}
                    aria-label={`Edit ${wallet.label}`}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 absolute top-2.5 right-2 p-1 rounded-[5px] bg-[#161B22]/90 text-[#8B94A3] hover:text-[#F5F7FA] transition-opacity cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                </div>

                {idx < filteredRows.length - 1 ? (
                  <div className="h-px bg-white/[0.04] mx-2" />
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Footer Ghost Backup Triggers */}
      <div className="h-[48px] border-t border-white/[0.04] px-4 flex items-center justify-center gap-3 text-[12px] text-[#8B94A3] shrink-0">
        <button
          type="button"
          onClick={() => onOpenBackupModal('export')}
          className="hover:text-[#F5F7FA] transition-colors cursor-pointer"
        >
          ↑ Export JSON
        </button>
        <span className="text-[#38404D]">·</span>
        <button
          type="button"
          onClick={() => onOpenBackupModal('import')}
          className="hover:text-[#F5F7FA] transition-colors cursor-pointer"
        >
          ↓ Import JSON
        </button>
      </div>
    </aside>
  );
});
