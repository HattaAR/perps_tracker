import { AlertTriangle, Inbox, RefreshCw, ShieldAlert } from 'lucide-react';
import type { PaginatedFillsResult } from '../../domain';
import { formatUsd, shortenAddress } from '../../utils/format';

interface PassiveModeBannerProps {
  onTakeOver: () => void;
}

/**
 * Single-Tab Lock Passive Mode Banner — Matte Obsidian flush strip.
 */
export function PassiveModeBanner({ onTakeOver }: PassiveModeBannerProps) {
  return (
    <div
      role="status"
      data-testid="passive-mode-banner"
      className="bg-[#17130C] border-b border-[#E5A93B]/28 px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <ShieldAlert
          className="w-4 h-4 text-[#E5A93B] shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-0.5 min-w-0">
          <div className="text-[12.5px] font-semibold text-[#FDE68A]">
            Mode Pasif · Single-Tab Lock Aktif di Tab Lain
          </div>
          <p className="text-[11.5px] leading-[1.45] text-[#C7B27C]">
            Sinkronisasi API &amp; WebSocket berjalan di tab utama agar kuota 1.200 w/mnt aman.
            Tab ini membaca cache IndexedDB secara read-only.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onTakeOver}
        className="h-[36px] sm:h-[30px] px-3.5 sm:px-3 rounded-[6px] bg-[#241D11] hover:bg-[#302616] border border-[#E5A93B]/35 text-[12px] sm:text-[11.5px] font-semibold text-[#FDE68A] transition-colors cursor-pointer shrink-0"
      >
        Ambil Alih
      </button>
    </div>
  );
}

/**
 * Unified Bento Loading Skeleton matching the redesigned Detail Wallet geometry:
 * Identity + Hero Equity -> 2×2 / 4-Col Operational KPIs -> Allocation + PnL Chart -> Detail Table
 */
export function WalletLoadingSkeleton() {
  return (
    <div
      className="divide-y divide-white/[0.08]"
      aria-busy="true"
      aria-label="Memuat data wallet"
    >
      {/* Identity + Hero Equity Skeleton */}
      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="h-7 w-36 rounded-[6px] skeleton-shimmer" />
          <div className="flex items-center gap-1.5">
            <div className="h-7 w-20 rounded-[6px] skeleton-shimmer" />
            <div className="h-7 w-7 rounded-[6px] skeleton-shimmer" />
          </div>
        </div>
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-[10px] skeleton-shimmer shrink-0" />
            <div className="space-y-2">
              <div className="h-6 w-44 rounded-[5px] skeleton-shimmer" />
              <div className="h-4 w-36 rounded-[4px] skeleton-shimmer" />
            </div>
          </div>
          <div className="space-y-2 md:text-right">
            <div className="h-3 w-20 rounded-[4px] skeleton-shimmer md:ml-auto" />
            <div className="h-8 w-44 rounded-[5px] skeleton-shimmer" />
          </div>
        </div>
      </div>

      {/* 2×2 / 4-Col Metrics Skeleton */}
      <div className="grid grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-[108px] p-4 sm:p-5 flex flex-col justify-between border-r border-b xl:border-b-0 border-white/[0.08]"
          >
            <div className="flex items-center justify-between">
              <div className="h-3 w-20 rounded-[4px] skeleton-shimmer" />
              <div className="h-3 w-10 rounded-[4px] skeleton-shimmer" />
            </div>
            <div className="h-6 w-28 rounded-[5px] skeleton-shimmer" />
            <div className="h-3 w-24 rounded-[4px] skeleton-shimmer" />
          </div>
        ))}
      </div>

      {/* Allocation + Chart Skeleton */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,32fr)_minmax(0,68fr)] divide-y xl:divide-y-0 xl:divide-x divide-white/[0.08]">
        <div className="p-5 space-y-4">
          <div className="h-4 w-28 rounded-[4px] skeleton-shimmer" />
          <div className="h-5 w-full rounded-[5px] skeleton-shimmer" />
          <div className="space-y-3 pt-1">
            <div className="h-4 w-full rounded-[4px] skeleton-shimmer" />
            <div className="h-4 w-5/6 rounded-[4px] skeleton-shimmer" />
            <div className="h-4 w-4/6 rounded-[4px] skeleton-shimmer" />
          </div>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-2">
              <div className="h-3.5 w-32 rounded-[4px] skeleton-shimmer" />
              <div className="h-7 w-40 rounded-[5px] skeleton-shimmer" />
            </div>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4].map((k) => (
                <div key={k} className="h-6 w-9 rounded-[5px] skeleton-shimmer" />
              ))}
            </div>
          </div>
          <div className="h-[196px] rounded-[6px] skeleton-shimmer opacity-60" />
        </div>
      </div>

      {/* Table Skeleton */}
      <div>
        <div className="h-[48px] px-5 border-b border-white/[0.08] flex items-center gap-6">
          <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
          <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
          <div className="h-3.5 w-20 rounded-[4px] skeleton-shimmer" />
        </div>
        <div className="divide-y divide-border-subtle">
          {[1, 2, 3, 4].map((row) => (
            <div key={row} className="h-[52px] px-5 flex items-center justify-between gap-4">
              <div className="h-3.5 w-20 rounded-[4px] skeleton-shimmer" />
              <div className="h-4 w-16 rounded-[4px] skeleton-shimmer" />
              <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
              <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
              <div className="h-3.5 w-20 rounded-[4px] skeleton-shimmer" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface WalletIdleEmptyStateProps {
  label: string;
  address: string;
  accountValueUsd: number;
  hideBalances: boolean;
}

export function WalletIdleEmptyState({
  label,
  address,
  accountValueUsd,
  hideBalances,
}: WalletIdleEmptyStateProps) {
  return (
    <section
      aria-label="Wallet Tidak Memiliki Aktivitas Terbuka"
      className="px-5 py-4 bg-surface-plot/70 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-[6px] bg-surface-elevated border border-border-default flex items-center justify-center text-text-muted shrink-0">
          <Inbox className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-text-primary truncate">{label}</span>
            <span className="text-[11px] text-text-muted num-mono">
              {shortenAddress(address)}
            </span>
            <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.06] text-[10px] font-semibold text-text-secondary">
              IDLE
            </span>
          </div>
          <p className="text-[11.5px] text-text-secondary">
            Tidak ada posisi Perp terbuka, open orders, atau transaksi hari ini sejak 00:00 WIB.
          </p>
        </div>
      </div>

      <span className="text-[13px] font-semibold text-text-secondary num-mono shrink-0">
        {formatUsd(accountValueUsd, { hideBalances })}
      </span>
    </section>
  );
}

interface FillsCapWarningBannerProps {
  pagination: PaginatedFillsResult;
}

export function FillsCapWarningBanner({ pagination }: FillsCapWarningBannerProps) {
  if (!pagination.hitResponseCap && !pagination.hitMaxPages && !pagination.hitSameMsOverflow) {
    return null;
  }

  return (
    <div
      role="status"
      className="bg-[#17130C] px-4 sm:px-5 py-3 flex items-start gap-2.5"
    >
      <AlertTriangle className="w-4 h-4 text-[#E5A93B] shrink-0 mt-0.5" aria-hidden="true" />
      <div className="space-y-0.5">
        <div className="text-[12.5px] font-semibold text-[#FDE68A]">
          Batas 2.000 Fills/Respons Tercapai (Maks. 10.000 Riwayat Terbaru API)
        </div>
        <p className="text-[11.5px] leading-[1.5] text-[#C7B27C]">
          Akun super-aktif ini melebihi 2.000 fills sejak 00:00 WIB (
          <span className="num-mono">{pagination.pagesFetched}</span> halaman ditarik,{' '}
          <span className="num-mono">{pagination.fills.length.toLocaleString('en-US')}</span>{' '}
          fill unik).
          {pagination.hitMaxPages
            ? ' Batas 5 halaman (10.000 fills) tercapai sehingga transaksi lebih baru/lebih awal mungkin terpotong.'
            : pagination.hitSameMsOverflow
              ? ' Terdeteksi >2.000 fills pada milidetik identik; paginasi dihentikan aman untuk mencegah infinite loop.'
              : ' Aplikasi telah memaginasi maju inklusif secara bertahap tanpa duplikasi.'}
        </p>
      </div>
    </div>
  );
}

interface FriendlyErrorBannerProps {
  message: string;
  onRetry: () => void;
}

export function FriendlyErrorBanner({ message, onRetry }: FriendlyErrorBannerProps) {
  return (
    <div
      role="alert"
      className="bg-[#191012] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <AlertTriangle className="w-4 h-4 text-[#E55353] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-0.5 min-w-0">
          <div className="text-[13px] font-semibold text-[#FECACA]">
            Gagal Memuat Data Live Hyperliquid
          </div>
          <p className="text-[12px] text-[#FCA5A5]/85 leading-[1.45]">{message}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={onRetry}
        className="h-[36px] sm:h-[30px] px-3.5 sm:px-3 rounded-[6px] bg-surface-elevated hover:bg-surface-hover border border-border-default inline-flex items-center gap-2 text-[12px] font-medium text-text-primary transition-colors cursor-pointer shrink-0"
      >
        <RefreshCw className="w-3.5 h-3.5 text-accent-brand" aria-hidden="true" />
        <span>Coba Lagi</span>
      </button>
    </div>
  );
}
