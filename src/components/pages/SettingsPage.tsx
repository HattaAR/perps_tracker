import { memo, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Check,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderPlus,
  Lock,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  WATCHLIST_PNL_BASIS_META,
  type WalletCategory,
  type WatchlistPnlBasis,
} from '../../domain';
import {
  getDailyCacheStats,
  trackerDb,
  type WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { SweepIntervalMode } from '../../services/sweepEngine';
import type { WsConnectionStatus } from '../../services/wsManager';
import { useSweepProgress } from '../../store/sweepProgressStore';
import { formatCompactUsd } from '../../utils/format';
import {
  Button,
  NestedCard,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
} from '../ui/Primitives';
import { PNL_BASIS_OPTIONS } from '../wallet/WatchlistFilterControls';

const INTERVAL_OPTIONS: readonly SegmentedOption<SweepIntervalMode>[] = [
  { value: '1m', label: '1 Menit' },
  { value: '2m', label: '2 Menit' },
  { value: '5m', label: '5 Menit' },
  { value: 'manual', label: 'Manual' },
];

const WHALE_THRESHOLD_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 5_000_000, label: '≥ $5M' },
  { value: 10_000_000, label: '≥ $10M' },
  { value: 25_000_000, label: '≥ $25M' },
  { value: 50_000_000, label: '≥ $50M' },
];

const FEED_MIN_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 10_000, label: '≥ $10K' },
  { value: 50_000, label: '≥ $50K' },
  { value: 100_000, label: '≥ $100K' },
  { value: 250_000, label: '≥ $250K' },
  { value: 500_000, label: '≥ $500K' },
];

export interface SettingsPageProps {
  wallets: readonly WatchlistWalletRecord[];
  categories: readonly WalletCategory[];
  walletCount: number;
  pinnedCount: number;
  mmWalletCount: number;
  positionsSyncedCount: number;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  sweepIntervalMode: SweepIntervalMode;
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  pnlBasis: WatchlistPnlBasis;
  whaleThresholdUsd: number;
  feedMinNotionalUsd: number;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onToggleExcludeMarketMakers: () => void;
  onToggleHideBalances: () => void;
  onChangePnlBasis: (basis: WatchlistPnlBasis) => void;
  onChangeWhaleThresholdUsd: (usd: number) => void;
  onChangeFeedMinNotionalUsd: (usd: number) => void;
  onOpenCreateCategory: () => void;
  onOpenEditCategory: (categoryId: string) => void;
  onDeleteCategory: (categoryId: string) => Promise<void>;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onRefreshPortfolios: () => void;
  onTakeOverLeadership: () => void;
  onClearDailyCache: () => Promise<void>;
  onExportJson: () => string;
  onOpenImportModal: () => void;
  onLoadSeedWallets: () => void;
}

/**
 * Dedicated `Pengaturan` Page:
 * 1. `Standar Pemantauan Whale` (persisted default whale threshold, feed min, MM filter, PnL basis, privacy)
 * 2. `Sinkronisasi & Cache Data Harian` (Single-Tab Lock + safe temporary cache cleaner)
 * 3. `Cadangan Watchlist JSON` (Export as safe primary CTA, Import opens focused import view)
 */
export const SettingsPage = memo(function SettingsPage({
  wallets,
  categories,
  walletCount,
  pinnedCount,
  mmWalletCount,
  positionsSyncedCount,
  isLeader,
  wsStatus,
  sweepIntervalMode,
  excludeMarketMakers,
  hideBalances,
  pnlBasis,
  whaleThresholdUsd,
  feedMinNotionalUsd,
  onChangeSweepIntervalMode,
  onToggleExcludeMarketMakers,
  onToggleHideBalances,
  onChangePnlBasis,
  onChangeWhaleThresholdUsd,
  onChangeFeedMinNotionalUsd,
  onOpenCreateCategory,
  onOpenEditCategory,
  onDeleteCategory,
  onRefreshAll,
  onCancelSweep,
  onRefreshPortfolios,
  onTakeOverLeadership,
  onClearDailyCache,
  onExportJson,
  onOpenImportModal,
  onLoadSeedWallets,
}: SettingsPageProps) {
  const sweepProgress = useSweepProgress();
  const [copiedJson, setCopiedJson] = useState(false);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [isDeletingCat, setIsDeletingCat] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const categoryMemberCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of wallets) {
      for (const id of w.categoryIds ?? []) {
        map.set(id, (map.get(id) ?? 0) + 1);
      }
    }
    return map;
  }, [wallets]);

  const cacheStats = useLiveQuery(() => getDailyCacheStats(trackerDb), [], {
    snapshotsCount: 0,
    fillsCount: 0,
    ledgerCount: 0,
    portfoliosCount: 0,
  });

  const posSynced = Math.min(
    walletCount,
    sweepProgress.running ? sweepProgress.positionsSynced : positionsSyncedCount,
  );
  const pnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];
  const totalCacheRows =
    cacheStats.snapshotsCount +
    cacheStats.fillsCount +
    cacheStats.ledgerCount +
    cacheStats.portfoliosCount;

  const handleDownloadJson = () => {
    const json = onExportJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hl-tracker-watchlist-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(onExportJson());
      setCopiedJson(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedJson(false);
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleConfirmClearCache = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    try {
      await onClearDailyCache();
      setConfirmClearCache(false);
    } finally {
      setIsClearingCache(false);
    }
  };

  return (
    <div className="max-w-[1120px] space-y-4 min-w-0">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card 1: Standar Pemantauan Whale (Persisted Defaults — unique to Pengaturan!) */}
        <NestedCard
          microHeader="STANDAR PEMANTAUAN WHALE"
          icon={<SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />}
          headerRight={
            <span className="text-[10.5px] text-perp-long font-medium">Tersimpan otomatis</span>
          }
          innerClassName="p-4 sm:p-5 space-y-4"
        >
          {/* Ambang Mega Whale Default */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="font-medium text-text-body">Ambang Mega Whale Default</span>
              <span className="text-[11px] text-accent-blue font-semibold num-mono">
                ≥ {formatCompactUsd(whaleThresholdUsd)}
              </span>
            </div>
            <div
              role="group"
              aria-label="Pilih ambang Mega Whale default"
              className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
            >
              {WHALE_THRESHOLD_OPTIONS.map((opt) => {
                const active = whaleThresholdUsd === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeWhaleThresholdUsd(opt.value)}
                    className={`h-[40px] sm:h-[34px] rounded-[9px] border text-[12px] num-mono transition-colors cursor-pointer ${
                      active
                        ? 'bg-surface-elevated border-white/[0.18] text-text-primary font-semibold'
                        : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-text-muted leading-[1.45]">
              Dipakai langsung oleh preset 1-klik Mega Whale di Daftar Wallet.
            </p>
          </div>

          {/* Nominal Minimum Feed Default */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="font-medium text-text-body">Nominal Minimum Feed Default</span>
              <span className="text-[11px] text-text-muted num-mono">
                ≥ {formatCompactUsd(feedMinNotionalUsd)}
              </span>
            </div>
            <div
              role="group"
              aria-label="Pilih nominal minimum Feed default"
              className="grid grid-cols-3 sm:grid-cols-5 gap-1.5"
            >
              {FEED_MIN_OPTIONS.map((opt) => {
                const active = feedMinNotionalUsd === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeFeedMinNotionalUsd(opt.value)}
                    className={`h-[40px] sm:h-[34px] rounded-[9px] border text-[12px] num-mono transition-colors cursor-pointer ${
                      active
                        ? 'bg-surface-elevated border-white/[0.18] text-text-primary font-semibold'
                        : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Default PnL Basis */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="font-medium text-text-body">Periode PnL Bawaan</span>
              {pnlBasis !== 'activeUPnl' && isLeader ? (
                <button
                  type="button"
                  onClick={onRefreshPortfolios}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-blue hover:underline cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  <span>Segarkan Cache {pnlMeta.shortLabel}</span>
                </button>
              ) : (
                <span className="text-[11px] text-text-muted">{pnlMeta.label}</span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {PNL_BASIS_OPTIONS.map((opt) => {
                const active = pnlBasis === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangePnlBasis(opt.value)}
                    className={`h-[40px] sm:h-[34px] rounded-[9px] border text-[12px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-surface-elevated border-white/[0.18] text-text-primary font-semibold'
                        : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Persisted Switches: Tanpa MM & Mode Privasi */}
          <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] divide-y divide-white/[0.06]">
            <div className="p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldOff
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    excludeMarketMakers ? 'text-accent-blue' : 'text-text-muted'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-text-primary">
                    Kecualikan Market Maker (MM)
                  </div>
                  <p className="text-[11px] text-text-muted leading-[1.4]">
                    Menyembunyikan {mmWalletCount} wallet bertag MM di Daftar Wallet, Konsensus,
                    &amp; Feed. Disimpan permanen.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={excludeMarketMakers}
                onClick={onToggleExcludeMarketMakers}
                aria-label="Toggle Kecualikan Market Maker"
                className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                  excludeMarketMakers
                    ? 'bg-accent-blue'
                    : 'bg-surface-elevated border border-border-default'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full transition-transform ${
                    excludeMarketMakers
                      ? 'translate-x-4 bg-white'
                      : 'translate-x-0 bg-text-secondary'
                  }`}
                />
              </button>
            </div>

            <div className="p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {hideBalances ? (
                  <EyeOff className="w-4 h-4 text-accent-blue shrink-0" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4 text-text-muted shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-text-primary">
                    Sembunyikan Nominal Saldo
                  </div>
                  <div className="text-[11px] text-text-muted">
                    Samarkan semua nilai USD &amp; PnL saat berbagi layar.
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={hideBalances}
                onClick={onToggleHideBalances}
                aria-label="Toggle Sembunyikan Nominal Saldo"
                className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                  hideBalances
                    ? 'bg-accent-blue'
                    : 'bg-surface-elevated border border-border-default'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full transition-transform ${
                    hideBalances ? 'translate-x-4 bg-white' : 'translate-x-0 bg-text-secondary'
                  }`}
                />
              </button>
            </div>
          </div>
        </NestedCard>

        {/* Card 2: Sinkronisasi & Kesehatan Cache Harian */}
        <NestedCard
          microHeader="SINKRONISASI & CACHE DATA HARIAN"
          icon={<Radio className="w-3.5 h-3.5" aria-hidden="true" />}
          headerRight={
            <StatusBadge
              tone={!isLeader ? 'passive' : wsStatus === 'live' ? 'live' : 'reconnecting'}
              dot
              pulse={sweepProgress.running}
            >
              {!isLeader ? 'Mode Pasif' : wsStatus === 'live' ? 'Leader · Live' : 'Leader'}
            </StatusBadge>
          }
          innerClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <p className="text-[12px] text-text-muted leading-[1.5]">
              Single-Tab Lock menjaga kuota API publik Hyperliquid (1.200 w/mnt) tetap aman saat
              Anda membuka lebih dari satu tab.
            </p>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-text-body">Interval Auto-Sync</span>
                <span className="text-[11px] text-text-muted">Jeda setelah 1 putaran selesai</span>
              </div>
              <SegmentedControl
                options={INTERVAL_OPTIONS}
                value={sweepIntervalMode}
                onChange={onChangeSweepIntervalMode}
                ariaLabel="Pengaturan interval auto-sync"
                accentActive
                className="w-full grid grid-cols-2 sm:grid-cols-4 h-auto p-1"
              />
            </div>

            <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="text-[12px] font-semibold text-text-primary num-mono">
                  {sweepProgress.running
                    ? `Menyinkronkan ${posSynced}/${walletCount} wallet…`
                    : `${posSynced}/${walletCount} wallet tersinkron`}
                </div>
                <div className="text-[11px] text-text-muted">
                  {!isLeader
                    ? 'Tab lain memegang kendali API & WebSocket.'
                    : 'Pembaruan berjalan di latar belakang agar tampilan tetap ringan.'}
                </div>
              </div>

              {!isLeader ? (
                <Button variant="warning" size="sm" onClick={onTakeOverLeadership}>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Ambil Alih Tab</span>
                </Button>
              ) : sweepProgress.running ? (
                <Button variant="warning" size="sm" onClick={onCancelSweep}>
                  <Square className="w-3 h-3 fill-current" />
                  <span>Hentikan</span>
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onRefreshAll}
                  disabled={walletCount === 0}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sync Semua</span>
                </Button>
              )}
            </div>
          </div>

          {/* Safe Temporary Cache Cleaner (`B6` — NEVER touches `wallets`!) */}
          <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="text-[12.5px] font-medium text-text-primary">
                  Cache Data Harian Lokal
                </div>
                <div className="text-[11px] text-text-muted num-mono">
                  {cacheStats.snapshotsCount} snapshot · {cacheStats.fillsCount} fills ·{' '}
                  {cacheStats.ledgerCount} transfer · {cacheStats.portfoliosCount} riwayat PnL
                </div>
              </div>

              {confirmClearCache ? (
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="warning"
                    size="xs"
                    disabled={isClearingCache}
                    onClick={() => void handleConfirmClearCache()}
                  >
                    {isClearingCache ? 'Membersihkan…' : 'Ya, Bersihkan'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={isClearingCache}
                    onClick={() => setConfirmClearCache(false)}
                  >
                    Batal
                  </Button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={totalCacheRows === 0 || isClearingCache}
                  onClick={() => setConfirmClearCache(true)}
                  className="shrink-0"
                >
                  <Trash2 className="w-3 h-3 text-text-secondary" />
                  <span>Bersihkan Cache Harian</span>
                </Button>
              )}
            </div>

            <p className="text-[11px] text-text-muted leading-[1.45]">
              Hanya menghapus cache harga, snapshot, &amp; transaksi harian sementara. Daftar
              wallet, label, tag, dan tanda <strong className="text-text-body">Dibintangi</strong>{' '}
              Anda tetap 100% aman.
            </p>
          </div>
        </NestedCard>
      </div>

      {/* Card 3: Kelola Kategori Wallet Buatan Pengguna */}
      <NestedCard
        microHeader="KATEGORI WALLET DINAMIS"
        icon={<FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />}
        headerRight={
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-text-muted num-mono">
              {categories.length} Kategori
            </span>
            <Button variant="secondary" size="sm" onClick={onOpenCreateCategory} className="h-[34px] sm:h-[30px]">
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>+ Kategori</span>
            </Button>
          </div>
        }
        innerClassName="p-4 sm:p-5 space-y-3.5"
      >
        <p className="text-[12px] text-text-secondary max-w-[70ch] leading-[1.5]">
          Semua kategori dibuat sendiri dari UI tanpa preset bawaan. Setiap kategori otomatis muncul
          sebagai section mandiri di <strong className="text-text-body">Daftar Wallet</strong> serta
          pilihan cakupan di <strong className="text-text-body">Dashboard</strong>,{' '}
          <strong className="text-text-body">Konsensus Pasar</strong>, dan{' '}
          <strong className="text-text-body">Aktivitas &amp; Risiko</strong>. Menghapus kategori
          tidak pernah menghapus wallet di dalamnya.
        </p>

        {categories.length === 0 ? (
          <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] px-4 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-[8px] bg-surface-elevated border border-border-default flex items-center justify-center text-text-muted shrink-0">
                <Tag className="w-3.5 h-3.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-text-primary">
                  Belum ada kategori buatan sendiri
                </div>
                <div className="text-[11px] text-text-muted">
                  Klik &ldquo;+ Kategori&rdquo; untuk membuat kategori baru dan mencentang banyak
                  wallet sekaligus.
                </div>
              </div>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={onOpenCreateCategory}
              className="shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Buat Kategori Pertama</span>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {categories.map((cat) => {
              const count = categoryMemberCounts.get(cat.id) ?? 0;
              const confirming = confirmDeleteCatId === cat.id;

              return (
                <div
                  key={cat.id}
                  className="rounded-[10px] bg-surface-plot border border-white/[0.06] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <Tag className="w-3.5 h-3.5 text-text-muted shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-text-primary truncate">
                        {cat.name}
                      </div>
                      <div className="text-[11px] text-text-muted num-mono">
                        {count} wallet
                      </div>
                    </div>
                  </div>

                  {confirming ? (
                    <div className="flex items-center gap-1.5 text-[11.5px]">
                      <Button
                        variant="danger"
                        size="xs"
                        disabled={isDeletingCat}
                        onClick={() => {
                          if (isDeletingCat) return;
                          setIsDeletingCat(true);
                          void onDeleteCategory(cat.id).finally(() => {
                            setIsDeletingCat(false);
                            setConfirmDeleteCatId(null);
                          });
                        }}
                      >
                        Ya, Hapus
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setConfirmDeleteCatId(null)}
                      >
                        Batal
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onOpenEditCategory(cat.id)}
                        className="h-[34px] sm:h-[30px]"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCatId(cat.id)}
                        aria-label={`Hapus kategori ${cat.name}`}
                        title={`Hapus kategori ${cat.name} (wallet tetap aman)`}
                        className="w-8 h-8 rounded-full text-text-muted hover:text-perp-short hover:bg-[#241315] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </NestedCard>

      {/* Card 4: Cadangan Watchlist JSON (Export = Primary safe action; Import = Secondary focused view) */}
      <NestedCard
        microHeader="CADANGAN WATCHLIST JSON"
        icon={<Database className="w-3.5 h-3.5" aria-hidden="true" />}
        headerRight={
          <div className="flex items-center gap-2 text-[11px] num-mono">
            <span className="text-text-primary font-medium">{walletCount} Wallet</span>
            <span className="text-text-dim">·</span>
            <span className="text-risk-med font-medium">{pinnedCount} Dibintangi</span>
            {categories.length > 0 ? (
              <>
                <span className="text-text-dim hidden sm:inline">·</span>
                <span className="text-accent-blue font-medium hidden sm:inline">
                  {categories.length} Kategori
                </span>
              </>
            ) : null}
          </div>
        }
        innerClassName="p-4 sm:p-5 space-y-4"
      >
        <p className="text-[12px] text-text-secondary max-w-[70ch] leading-[1.5]">
          Seluruh daftar wallet, label, kategori buatan Anda, catatan, tag, dan tanda Dibintangi
          tersimpan lokal di perangkat Anda — 100% read-only tanpa private key. File JSON versi lama
          tetap kompatibel saat diimpor.
        </p>

        <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[12px] text-text-secondary">
            <ShieldCheck className="w-4 h-4 text-perp-long shrink-0" aria-hidden="true" />
            <span>Validasi ketat skema v1 · Anti-duplikat otomatis saat Import</span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
            <Button variant="ghost" size="sm" onClick={() => void handleCopyJson()} className="h-[42px] sm:h-[34px]">
              {copiedJson ? (
                <Check className="w-3.5 h-3.5 text-perp-long" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedJson ? 'JSON Tersalin' : 'Salin JSON'}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={onOpenImportModal} className="h-[42px] sm:h-[34px]">
              <Upload className="w-3.5 h-3.5" />
              <span>Import JSON</span>
            </Button>
            <Button variant="primary" size="sm" onClick={handleDownloadJson} className="col-span-2 sm:col-span-1 h-[44px] sm:h-[34px]">
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
          {walletCount === 0 ? (
            <Button variant="ghost" size="sm" onClick={onLoadSeedWallets}>
              <Sparkles className="w-3.5 h-3.5 text-accent-blue" />
              <span>Muat 22 Wallet Uji Hyperliquid</span>
            </Button>
          ) : (
            <span className="text-[11px] text-text-dim">
              Tip: Simpan file Export JSON secara berkala sebagai cadangan pindah perangkat.
            </span>
          )}

          <span className="text-[11px] text-text-dim">
            HL·TRACK · 100% Read-Only · Data lokal tetap berada di perangkat Anda
          </span>
        </div>
      </NestedCard>
    </div>
  );
});
