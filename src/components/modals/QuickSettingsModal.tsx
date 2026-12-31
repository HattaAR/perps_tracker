import { memo, useEffect } from 'react';
import {
  Database,
  Eye,
  EyeOff,
  Lock,
  Radio,
  RefreshCw,
  ShieldOff,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { SweepIntervalMode } from '../../services/sweepEngine';
import type { WsConnectionStatus } from '../../services/wsManager';
import { useSweepProgress } from '../../store/sweepProgressStore';
import {
  Button,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
} from '../ui/Primitives';

const INTERVAL_OPTIONS: readonly SegmentedOption<SweepIntervalMode>[] = [
  { value: '1m', label: '1m' },
  { value: '2m', label: '2m' },
  { value: '5m', label: '5m' },
  { value: 'manual', label: 'Manual' },
];

export interface QuickSettingsModalProps {
  open: boolean;
  walletCount: number;
  pinnedCount: number;
  mmWalletCount: number;
  positionsSyncedCount: number;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  sweepIntervalMode: SweepIntervalMode;
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  onClose: () => void;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onToggleExcludeMarketMakers: () => void;
  onToggleHideBalances: () => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onTakeOverLeadership: () => void;
  onOpenBackupModal: () => void;
  onLoadSeedWallets: () => void;
}

/**
 * Lightweight Preferences & Sync Modal triggered from the Sidebar footer.
 * Keeps Sync Interval (`1m/2m/5m/Manual`), Single-Tab Lock, `Kecualikan MM`, Privacy Mode,
 * and JSON Backup cleanly accessible without bloating the 3-page main sidebar.
 */
export const QuickSettingsModal = memo(function QuickSettingsModal({
  open,
  walletCount,
  pinnedCount,
  mmWalletCount,
  positionsSyncedCount,
  isLeader,
  wsStatus,
  sweepIntervalMode,
  excludeMarketMakers,
  hideBalances,
  onClose,
  onChangeSweepIntervalMode,
  onToggleExcludeMarketMakers,
  onToggleHideBalances,
  onRefreshAll,
  onCancelSweep,
  onTakeOverLeadership,
  onOpenBackupModal,
  onLoadSeedWallets,
}: QuickSettingsModalProps) {
  const sweepProgress = useSweepProgress();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const posSynced = Math.min(
    walletCount,
    sweepProgress.running ? sweepProgress.positionsSynced : positionsSyncedCount,
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pengaturan Sinkronisasi & Preferensi"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[520px] rounded-t-[16px] sm:rounded-[16px] bg-surface-panel border-t sm:border border-white/[0.11] shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
      >
        <div className="px-5 py-4 bg-canvas border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-text-primary">
              Pengaturan Sync &amp; Tampilan
            </h2>
            <p className="text-[11.5px] text-text-muted mt-0.5">
              100% Read-Only · Single-Tab Lock menjaga kuota API Hyperliquid tetap aman
            </p>
          </div>
          <Button variant="secondary" size="icon" onClick={onClose} aria-label="Tutup pengaturan">
            <X className="w-4 h-4 text-text-secondary" />
          </Button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Sync Status & Interval */}
          <div className="rounded-[12px] bg-surface-plot border border-white/[0.07] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-text-primary">
                <Radio className="w-4 h-4 text-accent-blue" aria-hidden="true" />
                <span>Status Sinkronisasi</span>
              </div>
              <StatusBadge
                tone={!isLeader ? 'passive' : wsStatus === 'live' ? 'live' : 'reconnecting'}
                dot
                pulse={sweepProgress.running}
              >
                {!isLeader ? 'Mode Pasif' : wsStatus === 'live' ? 'Leader · Live' : 'Leader'}
              </StatusBadge>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-text-secondary">Interval Sapuan Otomatis</span>
                <span className="text-text-muted num-mono">
                  {posSynced}/{walletCount} tersinkron
                </span>
              </div>
              <SegmentedControl
                options={INTERVAL_OPTIONS}
                value={sweepIntervalMode}
                onChange={onChangeSweepIntervalMode}
                ariaLabel="Interval sinkronisasi otomatis"
                accentActive
                className="w-full grid grid-cols-4"
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-text-muted">
                {!isLeader
                  ? 'Tab lain sedang memegang koneksi API & WebSocket.'
                  : 'Worker berjalan terpisah agar UI tetap responsif.'}
              </span>
              {!isLeader ? (
                <Button variant="warning" size="xs" onClick={onTakeOverLeadership}>
                  <Lock className="w-3 h-3" />
                  <span>Ambil Alih</span>
                </Button>
              ) : sweepProgress.running ? (
                <Button variant="warning" size="xs" onClick={onCancelSweep}>
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>Hentikan</span>
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={onRefreshAll}
                  disabled={walletCount === 0}
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Sync Sekarang</span>
                </Button>
              )}
            </div>
          </div>

          {/* Toggles: Kecualikan MM & Mode Privasi */}
          <div className="space-y-2.5">
            <div className="rounded-[12px] bg-surface-plot border border-white/[0.07] p-3.5 flex items-center justify-between gap-3">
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
                  <p className="text-[11px] text-text-muted leading-snug mt-0.5">
                    Menyaring {mmWalletCount} wallet bertag MM dari konsensus &amp; feed agar arah
                    taruhan whale tidak tercampur hedging.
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
                  excludeMarketMakers ? 'bg-accent-blue' : 'bg-surface-elevated'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                    excludeMarketMakers ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="rounded-[12px] bg-surface-plot border border-white/[0.07] p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                {hideBalances ? (
                  <EyeOff className="w-4 h-4 mt-0.5 text-accent-blue shrink-0" />
                ) : (
                  <Eye className="w-4 h-4 mt-0.5 text-text-muted shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-text-primary">
                    Mode Privasi Nominal Saldo
                  </div>
                  <p className="text-[11px] text-text-muted leading-snug mt-0.5">
                    Samarkan semua nilai USD dan PnL saat berbagi layar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={hideBalances}
                onClick={onToggleHideBalances}
                aria-label="Toggle Sembunyikan Saldo"
                className={`w-10 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                  hideBalances ? 'bg-accent-blue' : 'bg-surface-elevated'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                    hideBalances ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Local Data & Backup Shortcut */}
          <div className="rounded-[12px] bg-surface-plot border border-white/[0.07] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Database className="w-4 h-4 text-text-secondary shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-text-primary">
                  Watchlist Lokal ({walletCount} wallet · {pinnedCount} dibintangi)
                </div>
                <div className="text-[11px] text-text-muted">
                  Tersimpan aman di browser Anda · Anti-duplikat otomatis
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {walletCount === 0 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    onLoadSeedWallets();
                    onClose();
                  }}
                >
                  <Sparkles className="w-3 h-3 text-accent-blue" />
                  <span>Muat 22 Uji</span>
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="xs"
                onClick={() => {
                  onClose();
                  onOpenBackupModal();
                }}
              >
                <span>Export / Import JSON</span>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
