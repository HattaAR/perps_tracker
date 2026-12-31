import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Tag,
} from 'lucide-react';
import { getExplorerLinks } from '../../constants/explorers';
import type { AccountEquityResult, WalletCategory } from '../../domain';
import type { UserAbstractionMode } from '../../schemas/hyperliquidApi';
import type { WsConnectionStatus } from '../../services/wsManager';
import { formatCompactUsd, shortenAddress } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';
import { StatusBadge, type StatusBadgeTone } from '../ui/Primitives';
import { HeroNumber } from './HeroNumber';

interface WalletHeaderProps {
  address: string;
  label: string;
  note?: string;
  tags?: readonly string[];
  categories?: readonly WalletCategory[];
  walletCategoryIds?: readonly string[];
  pinned: boolean;
  mode: UserAbstractionMode | null;
  activeHip3Dexs: readonly string[];
  subAccountCount: number | null;
  positionCount: number;
  equity: AccountEquityResult | null;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  isLoading: boolean;
  isRefreshing: boolean;
  isFromCache: boolean;
  hasError: boolean;
  lastUpdatedAt: number | null;
  hideBalances: boolean;
  isBorrowLendLoading?: boolean;
  isMarketMaker?: boolean;
  backLabel?: string;
  totalWallets?: number;
  onBackToList?: () => void;
  onPrevWallet?: () => void;
  onNextWallet?: () => void;
  onTogglePin: () => void;
  onToggleWalletCategory?: (categoryId: string) => void;
  onOpenCreateCategory?: () => void;
  onOpenManageCategories?: () => void;
  onOpenEdit: () => void;
  onRefresh: () => void;
}

function getLiveStatusMeta(params: {
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  hasError: boolean;
}): { tone: StatusBadgeTone; label: string; pulse: boolean } {
  if (!params.isLeader) {
    return { tone: 'passive', label: 'Mode Pasif', pulse: false };
  }
  if (params.hasError) {
    return { tone: 'short', label: 'Error', pulse: false };
  }
  if (params.wsStatus === 'live') {
    return { tone: 'live', label: 'WS Live', pulse: false };
  }
  if (params.wsStatus === 'reconnecting' || params.wsStatus === 'connecting') {
    return { tone: 'reconnecting', label: 'Menghubungkan', pulse: true };
  }
  return { tone: 'offline', label: 'Offline', pulse: false };
}

function getModeLabel(mode: UserAbstractionMode | null): string | null {
  switch (mode) {
    case 'unifiedAccount':
      return 'Unified Account';
    case 'portfolioMargin':
      return 'Portfolio Margin';
    case 'dexAbstraction':
      return 'Dex Abstraction';
    case 'default':
      return 'Standard';
    case 'disabled':
      return 'Standard (Non-Unified)';
    default:
      return null;
  }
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

/**
 * Compact Identity & Hero Equity Header on `Detail Wallet`:
 * - Clean top utility strip outside the card (Kembali, Prev/Next, clear live status + separate Refresh, Star, Edit)
 * - Compact single-block Identity + Hero Total Equity card with `Explorer ▾` dropdown (zero wasted vertical rows on 390px!)
 */
export function WalletHeader({
  address,
  label,
  note,
  tags = [],
  categories = [],
  walletCategoryIds = [],
  pinned,
  mode,
  activeHip3Dexs,
  equity,
  isLeader,
  wsStatus,
  isLoading,
  isRefreshing,
  isFromCache,
  hasError,
  lastUpdatedAt,
  hideBalances,
  isBorrowLendLoading = false,
  isMarketMaker = false,
  backLabel = 'Kembali',
  onBackToList,
  onPrevWallet,
  onNextWallet,
  onTogglePin,
  onToggleWalletCategory,
  onOpenCreateCategory,
  onOpenManageCategories,
  onOpenEdit,
  onRefresh,
}: WalletHeaderProps) {
  const [copied, setCopied] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const explorerRef = useRef<HTMLDivElement | null>(null);
  const categoryMenuRef = useRef<HTMLDivElement | null>(null);

  const attachedCategories = categories.filter((c) => walletCategoryIds.includes(c.id));

  const links = getExplorerLinks(address);
  const liveStatus = getLiveStatusMeta({ isLeader, wsStatus, hasError });
  const modeLabel = getModeLabel(mode);
  const isIncomplete = equity?.balanceStatus === 'belum lengkap';
  const totalPerpEquity = equity
    ? equity.mainPerpAccountValueUsd + equity.hip3PerpAccountValueUsd
    : 0;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!explorerOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (explorerRef.current && !explorerRef.current.contains(e.target as Node)) {
        setExplorerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExplorerOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [explorerOpen]);

  useEffect(() => {
    if (!categoryMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (categoryMenuRef.current && !categoryMenuRef.current.contains(e.target as Node)) {
        setCategoryMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCategoryMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [categoryMenuOpen]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1600);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const explorerItems = [
    { href: links.arkham, name: 'Arkham Intelligence' },
    { href: links.hypurrscan, name: 'Hypurrscan' },
    { href: links.hyperdash, name: 'Hyperdash' },
    { href: links.hyperliquid, name: 'Hyperliquid Explorer' },
  ] as const;

  return (
    <div className="space-y-2.5 min-w-0">
      {/* Slim Top Navigation & Action Strip (outside card — eliminates duplicated nested header row) */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {onBackToList ? (
            <button
              type="button"
              onClick={onBackToList}
              title={backLabel}
              className="h-[40px] sm:h-[32px] px-3.5 sm:px-3 rounded-full bg-surface-panel hover:bg-surface-elevated border border-border-default hover:border-border-strong inline-flex items-center gap-1.5 text-[12.5px] sm:text-[12px] font-medium text-text-body hover:text-text-primary transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
              <span>Kembali</span>
            </button>
          ) : null}

          {onPrevWallet && onNextWallet ? (
            <div
              role="group"
              aria-label="Pindah antar wallet"
              className="inline-flex items-center rounded-full bg-surface-panel border border-border-default overflow-hidden shrink-0"
            >
              <button
                type="button"
                onClick={onPrevWallet}
                title="Wallet sebelumnya"
                aria-label="Wallet sebelumnya"
                className="h-[40px] w-[40px] sm:h-[32px] sm:w-[32px] flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors cursor-pointer border-r border-border-default"
              >
                <ChevronLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onNextWallet}
                title="Wallet berikutnya"
                aria-label="Wallet berikutnya"
                className="h-[40px] w-[40px] sm:h-[32px] sm:w-[32px] flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-surface-elevated transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {lastUpdatedAt ? (
            <span className="hidden md:inline text-[11px] text-text-muted num-mono pl-1 truncate">
              {!isLeader
                ? `Cache · ${formatWibTime(lastUpdatedAt)}`
                : isFromCache && isRefreshing
                  ? 'Menyegarkan…'
                  : `Sinkron ${formatWibTime(lastUpdatedAt)}`}
            </span>
          ) : null}
        </div>

        {/* Distinct Status Badge + Separate Explicit Refresh, Star, Edit Controls */}
        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          <StatusBadge
            tone={liveStatus.tone}
            dot
            pulse={liveStatus.pulse}
            className="hidden sm:inline-flex h-[32px] px-2.5 rounded-full text-[11px]"
          >
            {liveStatus.label}
          </StatusBadge>

          {isLeader ? (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading || isRefreshing}
              title="Muat ulang data wallet ini sekarang"
              aria-label="Segarkan data wallet"
              className="h-[40px] w-[40px] sm:w-auto sm:h-[32px] sm:px-3 rounded-full bg-surface-panel hover:bg-surface-elevated border border-border-default hover:border-border-strong inline-flex items-center justify-center gap-1.5 text-[11.5px] font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${
                  isLoading || isRefreshing ? 'animate-spin text-accent-blue' : ''
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Segarkan</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onTogglePin}
            title={pinned ? 'Lepas dari Dibintangi' : 'Tandai Dibintangi (prioritas live WS)'}
            aria-label={pinned ? 'Lepas dari Dibintangi' : 'Tandai Dibintangi'}
            aria-pressed={pinned}
            className={`h-[40px] w-[40px] sm:h-[32px] sm:w-[32px] rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
              pinned
                ? 'bg-[rgba(245,158,11,0.14)] border-risk-med/35 text-risk-med'
                : 'bg-surface-panel hover:bg-surface-elevated border-border-default text-text-muted hover:text-text-primary'
            }`}
          >
            <Star className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${pinned ? 'fill-risk-med' : ''}`} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenEdit}
            title="Edit label, catatan & tag wallet"
            aria-label="Edit wallet"
            className="h-[40px] w-[40px] sm:w-auto sm:h-[32px] sm:px-3 rounded-full bg-surface-panel hover:bg-surface-elevated border border-border-default hover:border-border-strong inline-flex items-center justify-center gap-1.5 text-[11.5px] font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
            <span className="hidden sm:inline">Edit</span>
          </button>
        </div>
      </div>

      {/* Compact Matte Identity & Hero Equity Card */}
      <section
        aria-label="Identitas dan Ekuitas Wallet"
        className="rounded-[16px] bg-surface-panel border border-white/[0.075] p-3.5 sm:p-5 min-w-0"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5">
          {/* Left: Identity, Copy Address, Compact Explorer Menu, Tags */}
          <div className="flex items-start gap-3 min-w-0">
            <span
              aria-hidden="true"
              className="w-[38px] h-[38px] sm:w-[44px] sm:h-[44px] rounded-[10px] bg-surface-elevated border border-white/[0.1] flex items-center justify-center text-[13px] sm:text-[14px] font-semibold text-text-primary num-mono shrink-0"
            >
              {getInitials(label, address)}
            </span>

            <div className="min-w-0 space-y-1.5 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h1 className="text-[17px] sm:text-[20px] leading-[22px] sm:leading-[25px] font-semibold tracking-[-0.02em] text-text-primary truncate max-w-full">
                  {label}
                </h1>
                {isMarketMaker ? (
                  <span className="px-1.5 py-0.5 rounded-[5px] bg-[rgba(245,158,11,0.14)] border border-risk-med/30 text-[10px] font-semibold text-risk-med shrink-0">
                    MM
                  </span>
                ) : null}
                {modeLabel ? (
                  <span className="px-1.5 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[10px] font-medium text-text-secondary shrink-0">
                    {modeLabel}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopy}
                  title={`Salin alamat: ${address}`}
                  className="h-[36px] sm:h-[30px] px-3 rounded-full bg-surface-input hover:bg-surface-hover border border-border-default inline-flex items-center gap-1.5 text-[12px] sm:text-[11.5px] text-text-secondary hover:text-text-primary num-mono transition-colors cursor-pointer"
                >
                  <span>{shortenAddress(address, 6, 4)}</span>
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-perp-long" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
                  )}
                </button>

                {/* Compact Explorer Dropdown (replaces full bottom row of 4 external buttons) */}
                <div ref={explorerRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setExplorerOpen((prev) => !prev)}
                    aria-expanded={explorerOpen}
                    aria-haspopup="menu"
                    className="h-[36px] sm:h-[30px] px-3 rounded-full bg-surface-input hover:bg-surface-hover border border-border-default inline-flex items-center gap-1.5 text-[12px] sm:text-[11.5px] font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
                    <span>Explorer</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-text-muted transition-transform ${
                        explorerOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {explorerOpen ? (
                    <div
                      role="menu"
                      aria-label="Tautan explorer eksternal"
                      className="absolute left-0 top-[calc(100%+6px)] w-[196px] rounded-[12px] bg-[#16161B] border border-white/[0.13] shadow-2xl p-1.5 z-40"
                    >
                      {explorerItems.map((ext) => (
                        <a
                          key={ext.name}
                          role="menuitem"
                          href={ext.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setExplorerOpen(false)}
                          className="w-full px-2.5 py-2 rounded-[8px] text-[12px] font-medium text-text-body hover:text-text-primary hover:bg-white/[0.05] flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="truncate">{ext.name}</span>
                          <ExternalLink className="w-3 h-3 text-text-muted shrink-0" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  ) : null}
                </div>

                {activeHip3Dexs.map((dex) => (
                  <span
                    key={dex}
                    className="px-2 py-0.5 rounded-[5px] bg-[rgba(155,138,251,0.14)] text-hip3 text-[10.5px] font-semibold"
                  >
                    HIP-3 · {dex}
                  </span>
                ))}

                {/* Unified Neutral Matte User-Created Category Badges */}
                {attachedCategories.map((cat) => (
                  <span
                    key={cat.id}
                    className="inline-flex items-center px-2 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[11px] font-medium text-text-body max-w-[140px]"
                  >
                    <span className="truncate">{cat.name}</span>
                  </span>
                ))}

                {/* Quick Category Picker Popover */}
                {onToggleWalletCategory ? (
                  <div ref={categoryMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setCategoryMenuOpen((prev) => !prev)}
                      aria-expanded={categoryMenuOpen}
                      aria-haspopup="menu"
                      title="Atur kategori untuk wallet ini"
                      className="h-[36px] sm:h-[30px] px-3 rounded-full bg-surface-input hover:bg-surface-hover border border-dashed border-white/[0.18] hover:border-border-strong inline-flex items-center gap-1.5 text-[12px] sm:text-[11.5px] font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
                    >
                      <Tag className="w-3.5 h-3.5 text-text-muted shrink-0" aria-hidden="true" />
                      <span>{attachedCategories.length > 0 ? 'Kategori' : '+ Kategori'}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-text-muted transition-transform ${
                          categoryMenuOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {categoryMenuOpen ? (
                      <div
                        role="menu"
                        aria-label="Pilih kategori wallet"
                        className="absolute left-0 top-[calc(100%+6px)] w-[224px] max-w-[calc(100vw-2rem)] rounded-[12px] bg-[#16161B] border border-white/[0.13] shadow-2xl p-1.5 z-40 space-y-1"
                      >
                        <div className="px-2.5 py-1 text-[10.5px] font-medium text-text-muted">
                          Kategori Wallet Ini
                        </div>

                        {categories.length === 0 ? (
                          <div className="px-2.5 py-2 text-[11.5px] text-text-muted leading-[1.4]">
                            Belum ada kategori buatan Anda.
                          </div>
                        ) : (
                          <div className="max-h-[190px] overflow-y-auto overscroll-contain space-y-0.5">
                            {categories.map((cat) => {
                              const checked = walletCategoryIds.includes(cat.id);
                              return (
                                <button
                                  key={cat.id}
                                  type="button"
                                  role="menuitemcheckbox"
                                  aria-checked={checked}
                                  onClick={() => onToggleWalletCategory(cat.id)}
                                  className={`w-full px-2.5 py-2 rounded-[8px] text-[12px] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                                    checked
                                      ? 'bg-white/[0.07] text-text-primary font-medium'
                                      : 'text-text-secondary hover:text-text-primary hover:bg-white/[0.04]'
                                  }`}
                                >
                                  <span className="truncate">{cat.name}</span>
                                  {checked ? (
                                    <Check
                                      className="w-3.5 h-3.5 text-text-primary shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {onOpenCreateCategory || onOpenManageCategories ? (
                          <div className="pt-1 border-t border-white/[0.07] flex items-center justify-between gap-1 px-1">
                            {onOpenCreateCategory ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setCategoryMenuOpen(false);
                                  onOpenCreateCategory();
                                }}
                                className="px-2 py-1.5 rounded-[7px] text-[11.5px] font-medium text-text-primary hover:bg-white/[0.06] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Kategori Baru</span>
                              </button>
                            ) : null}
                            {onOpenManageCategories && categories.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setCategoryMenuOpen(false);
                                  onOpenManageCategories();
                                }}
                                className="px-2 py-1.5 rounded-[7px] text-[11.5px] font-medium text-text-muted hover:text-text-primary hover:bg-white/[0.05] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Kelola</span>
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {tags.map((t) => (
                  <span
                    key={t}
                    className="px-1.5 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[10px] font-medium text-text-secondary"
                  >
                    {t}
                  </span>
                ))}
              </div>

              {note && note.trim().length > 0 ? (
                <p className="text-[11.5px] text-text-muted leading-[1.4] max-w-[65ch] line-clamp-1 sm:line-clamp-2">
                  {note}
                </p>
              ) : null}
            </div>
          </div>

          {/* Right: Authoritative Hero Total Equity */}
          {equity ? (
            <div className="md:text-right flex items-end justify-between md:block gap-3 shrink-0 pt-2.5 md:pt-0 border-t md:border-t-0 border-white/[0.06]">
              <div className="space-y-0.5">
                <div className="flex items-center md:justify-end gap-1.5">
                  <span className="text-[10.5px] font-medium text-text-muted uppercase tracking-[0.06em]">
                    Total Ekuitas
                  </span>
                  {isIncomplete ? (
                    <StatusBadge
                      tone="provisional"
                      className="text-[9.5px] px-1.5 py-0"
                      title="Ekuitas borrowLendUserState sedang ditarik atau belum tersedia (TTL 1 jam)"
                    >
                      {isBorrowLendLoading ? 'Memuat B/L' : 'Belum lengkap'}
                    </StatusBadge>
                  ) : null}
                </div>

                <div className="text-[24px] sm:text-[30px] leading-[28px] sm:leading-[34px] font-semibold tracking-[-0.025em] text-text-primary">
                  <HeroNumber value={equity.accountValueUsd} hideBalances={hideBalances} />
                </div>
              </div>

              <div className="text-right text-[11px] text-text-muted num-mono space-y-0.5">
                <div>
                  {equity.requiresBorrowLend
                    ? `Spot ${formatCompactUsd(equity.spotTotalUsd, { hideBalances })} · B/L ${formatCompactUsd(equity.netBorrowLendUsd, { signed: true, hideBalances })}`
                    : `Perp ${formatCompactUsd(totalPerpEquity, { hideBalances })} · Spot ${formatCompactUsd(equity.spotTotalUsd, { hideBalances })}`}
                </div>
                {lastUpdatedAt ? (
                  <div className="md:hidden text-[10px] text-text-dim">
                    {formatWibTime(lastUpdatedAt)}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
