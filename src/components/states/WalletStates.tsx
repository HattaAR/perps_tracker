import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { PaginatedFillsResult } from '../../domain';
import { formatUsd, shortenAddress } from '../../utils/format';

interface PassiveModeBannerProps {
  onTakeOver: () => void;
}

/**
 * Single-Tab Lock Passive Mode Banner matching FigCraft Frame 3 State 3A.
 */
export function PassiveModeBanner({ onTakeOver }: PassiveModeBannerProps) {
  return (
    <div
      role="status"
      data-testid="passive-mode-banner"
      className="rounded-[12px] bg-[#17130C] border border-[#F59E0B]/20 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-start gap-3 min-w-0 flex-1">
        <span className="w-[3px] self-stretch rounded-[2px] bg-[#F59E0B] shrink-0" />
        <div className="space-y-0.5 min-w-0">
          <div className="text-[12.5px] font-semibold text-[#FDE68A]">
            Mode Pasif · Single-Tab Lock Aktif di Tab Lain
          </div>
          <p className="text-[11.5px] leading-[1.45] text-[#C9AC74]">
            Sinkronisasi API &amp; WebSocket sedang berjalan di tab utama agar kuota 1.200 w/mnt
            aman. Tab ini membaca cache IndexedDB secara read-only.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onTakeOver}
        className="h-[28px] px-3 rounded-[7px] bg-[#261E11] hover:bg-[#332716] border border-[#F59E0B]/[0.27] text-[11px] font-semibold text-[#FDE68A] transition-colors cursor-pointer shrink-0"
      >
        Ambil Alih
      </button>
    </div>
  );
}

export function WalletLoadingSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Memuat data wallet">
      {/* 4 KPI Cards Skeleton */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-[126px] rounded-[16px] bg-[#0E1116] border border-white/[0.07] p-[18px] flex flex-col justify-between"
          >
            <div className="flex items-center justify-between">
              <div className="h-2.5 w-24 rounded-[4px] skeleton-shimmer" />
              <div className="h-2.5 w-14 rounded-[4px] skeleton-shimmer" />
            </div>
            <div className="h-7 w-40 rounded-[6px] skeleton-shimmer" />
            <div className="h-2.5 w-32 rounded-[4px] skeleton-shimmer" />
          </div>
        ))}
      </div>

      {/* Chart Skeleton */}
      <div className="h-[284px] rounded-[16px] bg-[#0E1116] border border-white/[0.07] p-6 flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-4 w-36 rounded-[4px] skeleton-shimmer" />
            <div className="h-4 w-24 rounded-[4px] skeleton-shimmer" />
          </div>
          <div className="flex items-center gap-2">
            {[1, 2, 3, 4].map((k) => (
              <div key={k} className="h-6 w-9 rounded-[6px] skeleton-shimmer" />
            ))}
          </div>
        </div>
        <div className="h-[196px] rounded-[12px] skeleton-shimmer opacity-50" />
      </div>

      {/* Table Skeleton (Frame 3 State 4C) */}
      <div className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] overflow-hidden">
        <div className="h-[52px] px-6 border-b border-white/[0.04] flex items-center justify-between">
          <div className="flex items-center gap-6">
            <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
            <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
            <div className="h-3.5 w-20 rounded-[4px] skeleton-shimmer" />
          </div>
          <div className="h-3 w-36 rounded-[4px] skeleton-shimmer" />
        </div>
        <div className="divide-y divide-white/[0.04]">
          {[1, 2, 3, 4].map((row) => (
            <div
              key={row}
              className="h-[54px] px-6 flex items-center justify-between gap-4"
            >
              <div className="h-3.5 w-20 rounded-[4px] skeleton-shimmer" />
              <div className="h-4 w-14 rounded-[5px] skeleton-shimmer" />
              <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
              <div className="h-3.5 w-24 rounded-[4px] skeleton-shimmer" />
              <div className="h-3.5 w-28 rounded-[4px] skeleton-shimmer" />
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
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] overflow-hidden"
    >
      <div className="px-6 py-3.5 border-b border-white/[0.04] flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-[13px]">
          <span className="font-semibold text-[#F5F7FA]">{label}</span>
          <span className="text-[11.5px] text-[#5A6372] tabular-nums-strict">
            · {shortenAddress(address)}
          </span>
          <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.05] text-[10px] font-semibold text-[#6E7785] tracking-[0.04em]">
            IDLE
          </span>
        </div>
        <span className="text-[13px] font-semibold text-[#8B94A3] tabular-nums-strict">
          {formatUsd(accountValueUsd, { hideBalances })}
        </span>
      </div>

      <div className="px-8 py-9 flex flex-col items-center justify-center text-center space-y-2.5">
        <div className="w-10 h-10 rounded-full bg-[#161B22] border border-white/[0.07] flex items-center justify-center text-[17px] text-[#6E7785]">
          ∅
        </div>
        <h3 className="text-[14px] font-semibold text-[#F5F7FA]">
          Wallet Tidak Memiliki Aktivitas Terbuka
        </h3>
        <p className="max-w-[460px] text-[12px] leading-[1.55] text-[#6E7785]">
          Tidak ditemukan posisi Perp aktif, limit order terbuka, maupun transaksi atau transfer
          dana hari ini sejak 00:00 WIB.
        </p>
        <div className="pt-1 text-[11px] text-[#5A6372] tabular-nums-strict">
          0 Posisi Perp · 0 Open Orders · 0 Transfer Hari Ini
        </div>
      </div>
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
      className="rounded-[12px] bg-[#14130D] border border-[#EAB308]/[0.18] px-4 py-3.5 flex items-start gap-3"
    >
      <span className="w-[3px] self-stretch rounded-full bg-[#EAB308] shrink-0" />
      <div className="space-y-1">
        <div className="text-[12.5px] font-semibold text-[#FEF08A]">
          Batas 2.000 Fills/Respons Tercapai (Maks. 10.000 Riwayat Terbaru API)
        </div>
        <p className="text-[11.5px] leading-[1.5] text-[#B8AD7A]">
          Akun super-aktif ini melebihi 2.000 fills sejak 00:00 WIB ({pagination.pagesFetched}{' '}
          halaman ditarik, {pagination.fills.length.toLocaleString('en-US')} fill unik).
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
      className="rounded-[14px] bg-[#181013] border border-[#EF4444]/[0.24] px-5 py-4 flex flex-wrap items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3 min-w-0">
        <span className="w-[3px] self-stretch rounded-full bg-[#EF4444] shrink-0" />
        <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="text-[13px] font-semibold text-[#FECACA]">
            Gagal Memuat Data Live Hyperliquid
          </div>
          <p className="text-[12px] text-[#FCA5A5]/85 leading-[1.45]">{message}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={onRetry}
        className="h-[32px] px-3.5 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] inline-flex items-center gap-2 text-[12px] font-medium text-[#F5F7FA] transition-colors cursor-pointer shrink-0"
      >
        <RefreshCw className="w-3.5 h-3.5 text-[#D4F63D]" />
        <span>Coba Lagi</span>
      </button>
    </div>
  );
}
