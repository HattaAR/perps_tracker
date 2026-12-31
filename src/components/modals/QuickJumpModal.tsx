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
  ArrowRight,
  BarChart3,
  Download,
  Eye,
  EyeOff,
  Plus,
  Search,
  Settings,
  Star,
  Wallet,
  X,
} from 'lucide-react';
import {
  getWalletPnlValue,
  WATCHLIST_PNL_BASIS_META,
  type WatchlistPnlBasis,
} from '../../domain';
import type {
  PortfolioCacheRecord,
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import { formatCompactUsd, shortenAddress } from '../../utils/format';
import type { TopBarSearchableCoin } from '../layout/AppTopBar';
import { StatusBadge } from '../ui/Primitives';

export interface QuickJumpModalProps {
  open: boolean;
  wallets: readonly WatchlistWalletRecord[];
  snapshotsByAddress: ReadonlyMap<string, WalletSnapshotRecord>;
  portfoliosByAddress: ReadonlyMap<string, PortfolioCacheRecord>;
  searchableCoins: readonly TopBarSearchableCoin[];
  pnlBasis: WatchlistPnlBasis;
  hideBalances: boolean;
  onClose: () => void;
  onSelectWallet: (address: string) => void;
  onSelectCoin: (coin: string) => void;
  onOpenAddModal: () => void;
  onOpenBackupModal: () => void;
  onOpenSettingsModal: () => void;
  onToggleHideBalances: () => void;
}

type JumpEntry =
  | { kind: 'wallet'; key: string; wallet: WatchlistWalletRecord }
  | { kind: 'coin'; key: string; coin: TopBarSearchableCoin }
  | { kind: 'action'; key: string; id: 'add' | 'backup' | 'settings' | 'privacy'; label: string; hint: string };

/**
 * Focused `Ctrl+K` / `⌘K` Quick Jump Command Palette.
 * Lets the user jump immediately to any tracked wallet, any active coin in Pasar & Radar,
 * or run quick utilities without hunting through menus.
 */
export const QuickJumpModal = memo(function QuickJumpModal({
  open,
  wallets,
  snapshotsByAddress,
  portfoliosByAddress,
  searchableCoins,
  pnlBasis,
  hideBalances,
  onClose,
  onSelectWallet,
  onSelectCoin,
  onOpenAddModal,
  onOpenBackupModal,
  onOpenSettingsModal,
  onToggleHideBalances,
}: QuickJumpModalProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const entries = useMemo<JumpEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const result: JumpEntry[] = [];

    const matchedWallets = (
      q
        ? wallets.filter(
            (w) =>
              w.label.toLowerCase().includes(q) ||
              w.address.toLowerCase().includes(q) ||
              w.note.toLowerCase().includes(q) ||
              w.tags.some((t) => t.toLowerCase().includes(q)),
          )
        : [...wallets].sort((a, b) => Number(b.pinned) - Number(a.pinned))
    ).slice(0, q ? 7 : 5);

    for (const wallet of matchedWallets) {
      result.push({ kind: 'wallet', key: `w:${wallet.address}`, wallet });
    }

    const matchedCoins = (
      q
        ? searchableCoins.filter(
            (c) => c.ticker.toLowerCase().includes(q) || c.coin.toLowerCase().includes(q),
          )
        : searchableCoins
    ).slice(0, q ? 5 : 4);

    for (const coin of matchedCoins) {
      result.push({ kind: 'coin', key: `c:${coin.coin}`, coin });
    }

    const quickActions: Array<Extract<JumpEntry, { kind: 'action' }>> = [
      {
        kind: 'action',
        key: 'a:add',
        id: 'add',
        label: 'Tambah Wallet Baru (Smart Paste)',
        hint: 'Tempel alamat 0x atau tautan explorer',
      },
      {
        kind: 'action',
        key: 'a:backup',
        id: 'backup',
        label: 'Export / Import Watchlist JSON',
        hint: 'Cadangkan atau pulihkan daftar lokal',
      },
      {
        kind: 'action',
        key: 'a:settings',
        id: 'settings',
        label: 'Pengaturan Sync & Market Maker',
        hint: 'Interval 1m/2m/5m/Manual & Single-Tab Lock',
      },
      {
        kind: 'action',
        key: 'a:privacy',
        id: 'privacy',
        label: hideBalances ? 'Tampilkan Nominal Saldo' : 'Sembunyikan Nominal Saldo',
        hint: 'Mode privasi layar',
      },
    ];

    const matchedActions = q
      ? quickActions.filter(
          (a) =>
            a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q),
        )
      : quickActions.slice(0, 3);

    for (const act of matchedActions) {
      result.push(act);
    }

    return result;
  }, [query, wallets, searchableCoins, hideBalances]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  const executeEntry = useCallback(
    (entry: JumpEntry) => {
      onClose();
      if (entry.kind === 'wallet') {
        onSelectWallet(entry.wallet.address);
      } else if (entry.kind === 'coin') {
        onSelectCoin(entry.coin.coin);
      } else {
        if (entry.id === 'add') onOpenAddModal();
        else if (entry.id === 'backup') onOpenBackupModal();
        else if (entry.id === 'settings') onOpenSettingsModal();
        else if (entry.id === 'privacy') onToggleHideBalances();
      }
    },
    [
      onClose,
      onSelectWallet,
      onSelectCoin,
      onOpenAddModal,
      onOpenBackupModal,
      onOpenSettingsModal,
      onToggleHideBalances,
    ],
  );

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (entries.length === 0 ? 0 : (prev + 1) % entries.length));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        entries.length === 0 ? 0 : (prev - 1 + entries.length) % entries.length,
      );
      return;
    }
    if (e.key === 'Enter' && entries.length > 0) {
      e.preventDefault();
      const chosen = entries[activeIndex] ?? entries[0];
      if (chosen) executeEntry(chosen);
    }
  };

  if (!open) return null;

  const pnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];

  let lastGroup: JumpEntry['kind'] | null = null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Loncat Cepat Wallet, Koin, atau Aksi"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-[2px] flex items-end sm:items-start justify-center p-0 sm:p-3 sm:pt-[12vh]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[580px] rounded-t-[18px] sm:rounded-[16px] bg-[#141418] border-t sm:border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] sm:max-h-[76dvh]"
      >
        {/* Bottom-sheet grab handle on mobile (< sm) */}
        <div
          className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0"
          aria-hidden="true"
        >
          <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
        </div>

        {/* Top Search Bar */}
        <div className="px-4 h-[54px] border-b border-white/[0.08] flex items-center gap-3 shrink-0">
          <Search className="w-4 h-4 text-text-muted shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Loncat ke wallet, 0x…, koin (BTC, HYPE), atau aksi…"
            aria-label="Pencarian cepat"
            className="flex-1 bg-transparent text-[16px] sm:text-[14px] text-text-primary placeholder:text-text-muted focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Bersihkan pencarian"
              className="w-8 h-8 sm:w-6 sm:h-6 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-text-muted hover:text-text-primary cursor-pointer"
            >
              <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup pencarian cepat"
                className="sm:hidden w-8 h-8 rounded-full bg-surface-elevated flex items-center justify-center text-text-secondary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[10px] text-text-muted num-mono">
                ESC
              </kbd>
            </>
          )}
        </div>

        {/* Results */}
        <div className="overflow-y-auto overscroll-contain py-2 px-2 space-y-0.5">
          {entries.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-1.5">
              <p className="text-[13px] font-medium text-text-primary">
                Tidak ditemukan hasil untuk &ldquo;{query}&rdquo;
              </p>
              <p className="text-[11.5px] text-text-muted">
                Coba ketik label wallet, potongan alamat 0x, atau ticker koin seperti BTC / ETH / HYPE.
              </p>
            </div>
          ) : (
            entries.map((entry, idx) => {
              const showGroupHeader = entry.kind !== lastGroup;
              lastGroup = entry.kind;
              const isSelected = idx === activeIndex;

              const groupTitle =
                entry.kind === 'wallet'
                  ? 'Wallet Terpantau'
                  : entry.kind === 'coin'
                    ? 'Konsensus Koin (Konsensus Pasar)'
                    : 'Aksi Cepat';

              return (
                <div key={entry.key}>
                  {showGroupHeader ? (
                    <div className="px-2.5 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-text-dim">
                      {groupTitle}
                    </div>
                  ) : null}

                  {entry.kind === 'wallet' ? (
                    (() => {
                      const w = entry.wallet;
                      const snap = snapshotsByAddress.get(w.address.toLowerCase()) ?? null;
                      const port = portfoliosByAddress.get(w.address.toLowerCase()) ?? null;
                      const pnlVal = getWalletPnlValue({
                        snapshot: snap,
                        portfolioRecord: port,
                        pnlBasis,
                      });
                      return (
                        <button
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => executeEntry(entry)}
                          className={`w-full px-3 py-2.5 rounded-[10px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                            isSelected ? 'bg-surface-elevated' : 'hover:bg-white/[0.04]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Wallet className="w-4 h-4 text-text-muted shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                {w.pinned ? (
                                  <Star className="w-3 h-3 text-risk-med fill-risk-med shrink-0" />
                                ) : null}
                                <span className="text-[13px] font-medium text-text-primary truncate">
                                  {w.label}
                                </span>
                              </div>
                              <div className="text-[11px] text-text-muted num-mono truncate">
                                {shortenAddress(w.address, 6, 5)}
                                {w.tags[0] ? ` · ${w.tags[0]}` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="text-right num-mono shrink-0">
                            <div className="text-[12.5px] font-semibold text-text-primary">
                              {snap && Number.isFinite(snap.accountValueUsd)
                                ? formatCompactUsd(snap.accountValueUsd, { hideBalances })
                                : '—'}
                            </div>
                            {pnlVal !== null && Math.abs(pnlVal) > 1e-6 ? (
                              <div
                                className={`text-[10.5px] font-medium ${
                                  pnlVal > 0 ? 'text-perp-long' : 'text-perp-short'
                                }`}
                              >
                                {formatCompactUsd(pnlVal, { signed: true, hideBalances })}{' '}
                                <span className="text-text-dim font-sans">{pnlMeta.shortLabel}</span>
                              </div>
                            ) : null}
                          </div>
                        </button>
                      );
                    })()
                  ) : entry.kind === 'coin' ? (
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => executeEntry(entry)}
                      className={`w-full px-3 py-2.5 rounded-[10px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        isSelected ? 'bg-surface-elevated' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <BarChart3 className="w-4 h-4 text-accent-blue shrink-0" aria-hidden="true" />
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[13px] font-semibold text-text-primary">
                            {entry.coin.ticker}
                          </span>
                          <StatusBadge
                            tone={
                              entry.coin.biasDirection === 'LONG'
                                ? 'long'
                                : entry.coin.biasDirection === 'SHORT'
                                  ? 'short'
                                  : 'neutral'
                            }
                            className="text-[9.5px] px-1.5 py-0"
                          >
                            {entry.coin.biasDirection}
                          </StatusBadge>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[12.5px] font-medium text-text-body num-mono">
                          {formatCompactUsd(entry.coin.totalExposureUsd, { hideBalances })}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-text-dim" aria-hidden="true" />
                      </div>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => executeEntry(entry)}
                      className={`w-full px-3 py-2 rounded-[10px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        isSelected ? 'bg-surface-elevated' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.id === 'add' ? (
                          <Plus className="w-4 h-4 text-text-primary shrink-0" />
                        ) : entry.id === 'backup' ? (
                          <Download className="w-4 h-4 text-text-secondary shrink-0" />
                        ) : entry.id === 'settings' ? (
                          <Settings className="w-4 h-4 text-text-secondary shrink-0" />
                        ) : hideBalances ? (
                          <Eye className="w-4 h-4 text-text-secondary shrink-0" />
                        ) : (
                          <EyeOff className="w-4 h-4 text-text-secondary shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-text-primary truncate">
                            {entry.label}
                          </div>
                          <div className="text-[11px] text-text-muted truncate">{entry.hint}</div>
                        </div>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-text-dim shrink-0" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hint */}
        <div className="px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:py-2.5 bg-canvas/70 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-text-muted shrink-0">
          <span className="hidden sm:inline">Gunakan ↑ ↓ untuk memilih, Enter untuk membuka</span>
          <span className="sm:hidden">Ketuk hasil untuk langsung membuka</span>
          <span className="hidden sm:inline num-mono">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
});
