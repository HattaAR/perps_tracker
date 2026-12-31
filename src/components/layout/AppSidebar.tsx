import { memo, useEffect } from 'react';
import {
  Activity,
  BarChart3,
  Download,
  LayoutDashboard,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  Square,
  Wallet,
  X,
} from 'lucide-react';
import type { SweepIntervalMode } from '../../services/sweepEngine';
import type { WsConnectionStatus } from '../../services/wsManager';
import { useSweepProgress, type SweepProgressStore } from '../../store/sweepProgressStore';
import { SegmentedControl, type SegmentedOption } from '../ui/Primitives';

export type AppPageId =
  | 'dashboard'
  | 'wallets'
  | 'walletDetail'
  | 'consensus'
  | 'activityRisk'
  | 'settings';

const INTERVAL_OPTIONS: readonly SegmentedOption<SweepIntervalMode>[] = [
  { value: '1m', label: '1m', title: 'Auto-sync tiap 1 menit setelah selesai' },
  { value: '2m', label: '2m', title: 'Auto-sync tiap 2 menit setelah selesai' },
  { value: '5m', label: '5m', title: 'Auto-sync tiap 5 menit setelah selesai' },
  { value: 'manual', label: 'Manual', title: 'Hanya sync saat tombol ditekan' },
];

export interface AppSidebarProps {
  activePage: AppPageId;
  totalWallets: number;
  positionsSyncedCount: number;
  highLiqRiskCount: number;
  excludeMarketMakers?: boolean;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  sweepIntervalMode: SweepIntervalMode;
  collapsed?: boolean;
  mobileOpen: boolean;
  progressStore?: SweepProgressStore;
  onToggleCollapse?: () => void;
  onCloseMobile: () => void;
  onSelectPage: (page: AppPageId) => void;
  onOpenBackupModal: () => void;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onTakeOverLeadership: () => void;
}

/**
 * Isolated bottom Sync Dock subscribed to `sweepProgressStore` so background Worker
 * progress ticks NEVER re-render `App` or active pages.
 */
const SidebarSyncDock = memo(function SidebarSyncDock({
  totalWallets,
  positionsSyncedCount,
  isLeader,
  wsStatus,
  sweepIntervalMode,
  progressStore,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
  onTakeOverLeadership,
}: {
  totalWallets: number;
  positionsSyncedCount: number;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  sweepIntervalMode: SweepIntervalMode;
  progressStore?: SweepProgressStore;
  onChangeSweepIntervalMode: (mode: SweepIntervalMode) => void;
  onRefreshAll: () => void;
  onCancelSweep: () => void;
  onTakeOverLeadership: () => void;
}) {
  const sweepProgress = useSweepProgress(progressStore);
  const posCount = Math.min(
    totalWallets,
    sweepProgress.running ? sweepProgress.positionsSynced : positionsSyncedCount,
  );

  const statusText = !isLeader
    ? 'Mode Pasif'
    : sweepProgress.running
      ? `Sync ${posCount}/${totalWallets}`
      : wsStatus === 'live'
        ? `Live · ${posCount}/${totalWallets}`
        : wsStatus === 'reconnecting' || wsStatus === 'connecting'
          ? 'Menghubungkan...'
          : `Siap · ${posCount}/${totalWallets}`;

  const dotClass = !isLeader
    ? 'bg-risk-med'
    : sweepProgress.running
      ? 'bg-accent-blue animate-pulse'
      : wsStatus === 'live'
        ? 'bg-perp-long'
        : 'bg-text-muted';

  return (
    <div className="rounded-[12px] bg-surface-frame border border-border-default p-2.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
          <span className="text-[11.5px] font-medium text-text-body num-mono truncate">
            {statusText}
          </span>
        </div>

        {!isLeader ? (
          <button
            type="button"
            onClick={onTakeOverLeadership}
            title="Ambil alih kepemimpinan tab"
            className="h-[24px] px-2 rounded-full bg-[#241B0D] hover:bg-[#312412] border border-[#F59E0B]/30 text-[10.5px] font-medium text-[#FDE68A] inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Lock className="w-2.5 h-2.5" aria-hidden="true" />
            <span>Ambil</span>
          </button>
        ) : sweepProgress.running ? (
          <button
            type="button"
            onClick={onCancelSweep}
            title="Hentikan sapuan berjalan"
            aria-label="Hentikan sapuan"
            className="h-[26px] w-[26px] rounded-full bg-[#241B0D] hover:bg-[#312412] border border-[#F59E0B]/30 text-[#FDE68A] flex items-center justify-center cursor-pointer shrink-0"
          >
            <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onRefreshAll}
            disabled={totalWallets === 0}
            title="Sinkronkan seluruh wallet sekarang"
            aria-label="Sinkronkan semua wallet"
            className="h-[26px] w-[26px] rounded-full bg-surface-elevated hover:bg-surface-hover border border-border-default text-text-secondary hover:text-text-primary flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 shrink-0"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
          </button>
        )}
      </div>

      {isLeader ? (
        <SegmentedControl
          options={INTERVAL_OPTIONS}
          value={sweepIntervalMode}
          onChange={onChangeSweepIntervalMode}
          ariaLabel="Interval sync otomatis"
          size="xs"
          accentActive
          className="w-full grid grid-cols-4"
        />
      ) : null}
    </div>
  );
});

const SIDEBAR_PAGES: ReadonlyArray<{
  id: Exclude<AppPageId, 'walletDetail'>;
  label: string;
  hint: string;
}> = [
  { id: 'dashboard', label: 'Dashboard', hint: 'Ringkasan utama' },
  { id: 'wallets', label: 'Daftar Wallet', hint: 'Saring & detail' },
  { id: 'consensus', label: 'Konsensus Pasar', hint: 'Long vs Short koin' },
  { id: 'activityRisk', label: 'Aktivitas & Risiko', hint: 'Feed & likuidasi' },
  { id: 'settings', label: 'Pengaturan', hint: 'Sync & data lokal' },
];

/**
 * Collapsible Left Sidebar with 5 clearly separated pages (`Dashboard`, `Daftar Wallet`,
 * `Konsensus Pasar`, `Aktivitas & Risiko`, `Pengaturan`) plus bottom Sync Dock & Backup JSON.
 */
export const AppSidebar = memo(function AppSidebar({
  activePage,
  totalWallets,
  positionsSyncedCount,
  highLiqRiskCount,
  isLeader,
  wsStatus,
  sweepIntervalMode,
  collapsed = false,
  mobileOpen,
  progressStore,
  onToggleCollapse,
  onCloseMobile,
  onSelectPage,
  onOpenBackupModal,
  onChangeSweepIntervalMode,
  onRefreshAll,
  onCancelSweep,
  onTakeOverLeadership,
}: AppSidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen, onCloseMobile]);

  const handleNav = (page: AppPageId) => {
    onSelectPage(page);
    if (mobileOpen) onCloseMobile();
  };

  const renderSidebarBody = (isDrawer: boolean) => {
    const isCompact = !isDrawer && collapsed;

    return (
      <div className="flex flex-col h-full bg-rail text-text-primary select-none">
        {/* Brand Header + Collapse Toggle */}
        <div
          className={`h-[60px] flex items-center shrink-0 ${
            isCompact ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {isCompact ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Bentangkan sidebar"
              aria-label="Bentangkan sidebar"
              className="w-10 h-10 rounded-[10px] hover:bg-surface-elevated flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleNav('dashboard')}
                className="inline-flex items-center gap-2.5 cursor-pointer min-w-0"
                aria-label="HL·TRACK ke Dashboard"
              >
                <span className="w-[30px] h-[30px] rounded-[8px] bg-[#F4F4F6] flex items-center justify-center shrink-0">
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <rect x="2.6" y="3.2" width="10.8" height="2.2" rx="1.1" fill="#0B0B0D" />
                    <rect x="2.6" y="6.9" width="7.8" height="2.2" rx="1.1" fill="#0B0B0D" />
                    <rect x="2.6" y="10.6" width="5.2" height="2.2" rx="1.1" fill="#0B0B0D" />
                  </svg>
                </span>
                <div className="text-left min-w-0">
                  <div className="text-[14.5px] font-bold tracking-[-0.02em] text-text-primary leading-tight truncate">
                    HL·TRACK
                  </div>
                  <div className="text-[10px] font-medium text-text-muted leading-tight truncate">
                    Hyperliquid Read-Only
                  </div>
                </div>
              </button>

              {isDrawer ? (
                <button
                  type="button"
                  onClick={onCloseMobile}
                  aria-label="Tutup menu navigasi"
                  className="w-8 h-8 rounded-[8px] hover:bg-surface-elevated flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : onToggleCollapse ? (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  title="Lipat sidebar"
                  aria-label="Lipat sidebar"
                  className="w-8 h-8 rounded-[8px] hover:bg-surface-elevated flex items-center justify-center text-text-muted hover:text-text-primary transition-colors cursor-pointer shrink-0"
                >
                  <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
                </button>
              ) : null}
            </>
          )}
        </div>

        {/* 5 Distinct Pages */}
        <nav
          aria-label="Navigasi Utama HL·TRACK"
          className={`flex-1 overflow-y-auto no-scrollbar ${
            isCompact ? 'px-2 py-2.5 space-y-1.5' : 'px-3 py-1.5 space-y-1'
          }`}
        >
          {SIDEBAR_PAGES.map((page) => {
            const isActive =
              activePage === page.id ||
              (page.id === 'wallets' && activePage === 'walletDetail');

            const IconComp =
              page.id === 'dashboard'
                ? LayoutDashboard
                : page.id === 'wallets'
                  ? Wallet
                  : page.id === 'consensus'
                    ? BarChart3
                    : page.id === 'activityRisk'
                      ? Activity
                      : Settings;

            return (
              <button
                key={page.id}
                type="button"
                onClick={() => handleNav(page.id)}
                title={`${page.label} — ${page.hint}`}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full rounded-[11px] flex items-center transition-colors cursor-pointer relative ${
                  isCompact ? 'h-[40px] justify-center px-0' : 'px-3 py-2 justify-between gap-2'
                } ${
                  isActive
                    ? 'bg-surface-elevated text-text-primary border border-white/[0.09]'
                    : 'text-text-secondary hover:text-text-primary hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <span className={`inline-flex items-center ${isCompact ? '' : 'gap-2.5 min-w-0'}`}>
                  <IconComp
                    className={`w-[16px] h-[16px] shrink-0 ${
                      isActive ? 'text-text-primary' : 'text-text-muted'
                    }`}
                    aria-hidden="true"
                  />
                  {!isCompact ? (
                    <span className="text-left min-w-0">
                      <span
                        className={`block text-[13px] leading-tight truncate ${
                          isActive ? 'font-semibold text-text-primary' : 'font-medium'
                        }`}
                      >
                        {page.label}
                      </span>
                      <span className="block text-[10px] text-text-muted leading-tight mt-0.5 truncate">
                        {page.hint}
                      </span>
                    </span>
                  ) : null}
                </span>

                {page.id === 'wallets' && !isCompact ? (
                  <span
                    className={`px-1.5 py-0.5 rounded-[5px] text-[10.5px] font-medium num-mono shrink-0 ${
                      isActive
                        ? 'bg-white/[0.1] text-text-primary'
                        : 'bg-white/[0.05] text-text-muted'
                    }`}
                  >
                    {totalWallets}
                  </span>
                ) : page.id === 'activityRisk' && highLiqRiskCount > 0 ? (
                  isCompact ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-perp-short"
                    />
                  ) : (
                    <span
                      title={`${highLiqRiskCount} posisi berisiko likuidasi tinggi (<5%)`}
                      className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-perp-short text-white text-[10px] font-bold num-mono inline-flex items-center justify-center shrink-0"
                    >
                      {highLiqRiskCount}
                    </span>
                  )
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* Bottom Compact Sync Dock + Export/Import JSON */}
        {isCompact ? (
          <div className="p-2 pb-3 flex flex-col items-center gap-2 border-t border-white/[0.06] shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!isLeader) onTakeOverLeadership();
                else onRefreshAll();
              }}
              title={!isLeader ? 'Mode Pasif · Ambil Alih' : 'Sinkronkan Semua Wallet'}
              aria-label="Sinkronisasi"
              className="w-10 h-10 rounded-[10px] bg-surface-frame hover:bg-surface-elevated border border-border-default flex items-center justify-center text-text-secondary hover:text-text-primary cursor-pointer"
            >
              {!isLeader ? (
                <Lock className="w-4 h-4 text-risk-med" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenBackupModal}
              title="Export / Import JSON"
              aria-label="Export atau Import JSON"
              className="w-10 h-10 rounded-[10px] bg-surface-frame hover:bg-surface-elevated border border-border-default flex items-center justify-center text-text-secondary hover:text-text-primary cursor-pointer"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2 border-t border-white/[0.06] shrink-0">
            <SidebarSyncDock
              totalWallets={totalWallets}
              positionsSyncedCount={positionsSyncedCount}
              isLeader={isLeader}
              wsStatus={wsStatus}
              sweepIntervalMode={sweepIntervalMode}
              progressStore={progressStore}
              onChangeSweepIntervalMode={onChangeSweepIntervalMode}
              onRefreshAll={onRefreshAll}
              onCancelSweep={onCancelSweep}
              onTakeOverLeadership={onTakeOverLeadership}
            />

            <button
              type="button"
              onClick={() => {
                onOpenBackupModal();
                if (mobileOpen) onCloseMobile();
              }}
              className="w-full h-[34px] px-3 rounded-[9px] bg-surface-frame hover:bg-surface-elevated border border-border-default text-[11.5px] font-medium text-text-secondary hover:text-text-primary inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Export / Import JSON</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <aside
        aria-label="Sidebar Navigasi HL·TRACK"
        className={`hidden lg:flex lg:flex-col shrink-0 bg-rail sticky top-0 h-screen transition-[width] duration-200 ease-out ${
          collapsed ? 'w-[68px]' : 'w-[228px]'
        }`}
      >
        {renderSidebarBody(false)}
      </aside>

      {mobileOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu Navigasi Mobile"
          className="lg:hidden fixed inset-0 z-50 flex items-stretch justify-start"
        >
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 w-[268px] max-w-[84vw] h-dvh border-r border-white/[0.08] shadow-2xl">
            {renderSidebarBody(true)}
          </aside>
        </div>
      ) : null}
    </>
  );
});

export interface MobilePageBottomNavProps {
  activePage: AppPageId;
  walletsCount: number;
  highLiqRiskCount: number;
  onSelectPage: (page: AppPageId) => void;
}

/**
 * Thumb-friendly 5-tab mobile bottom navigation matching the 5 sidebar pages.
 */
export const MobilePageBottomNav = memo(function MobilePageBottomNav({
  activePage,
  walletsCount,
  highLiqRiskCount,
  onSelectPage,
}: MobilePageBottomNavProps) {
  const mobileLabels: Record<Exclude<AppPageId, 'walletDetail'>, string> = {
    dashboard: 'Dashboard',
    wallets: 'Wallet',
    consensus: 'Konsensus',
    activityRisk: 'Aktivitas',
    settings: 'Pengaturan',
  };

  return (
    <nav
      aria-label="Navigasi Bawah Mobile"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-canvas/95 backdrop-blur-md border-t border-white/[0.08] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 h-[62px]">
        {SIDEBAR_PAGES.map((item) => {
          const isActive =
            activePage === item.id ||
            (item.id === 'wallets' && activePage === 'walletDetail');
          const IconComp =
            item.id === 'dashboard'
              ? LayoutDashboard
              : item.id === 'wallets'
                ? Wallet
                : item.id === 'consensus'
                  ? BarChart3
                  : item.id === 'activityRisk'
                    ? Activity
                    : Settings;

          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectPage(item.id)}
              className={`relative flex flex-col items-center justify-center gap-1 min-h-[44px] text-[10.5px] font-medium transition-colors cursor-pointer active:bg-white/[0.05] ${
                isActive ? 'text-text-primary' : 'text-text-muted hover:text-text-body'
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                <IconComp className="w-[19px] h-[19px]" aria-hidden="true" />
                {item.id === 'activityRisk' && highLiqRiskCount > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-perp-short text-white text-[9.5px] font-bold num-mono leading-[16px] text-center">
                    {highLiqRiskCount > 9 ? '9+' : highLiqRiskCount}
                  </span>
                ) : item.id === 'wallets' && walletsCount > 0 ? (
                  <span className="absolute -top-1.5 -right-3 px-1 h-[14px] rounded-[4px] bg-surface-elevated border border-white/[0.1] text-text-secondary text-[9px] font-semibold num-mono leading-[12px]">
                    {walletsCount}
                  </span>
                ) : null}
              </span>
              <span className="leading-none truncate max-w-[68px]">
                {mobileLabels[item.id]}
              </span>
              {isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2.5px] rounded-full bg-text-primary"
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
});
