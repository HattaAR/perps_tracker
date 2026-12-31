import { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ChevronDown,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  WATCHLIST_PNL_BASIS_META,
  type WatchlistFilterMode,
  type WatchlistPnlBasis,
  type WatchlistPnlFilter,
  type WatchlistSortMode,
} from '../../domain';
import type { WatchlistSortDirection } from '../../store/watchlistStore';
import { formatCompactUsd } from '../../utils/format';
import { SearchInput } from '../ui/Primitives';

export function getWatchlistSortLabel(
  sortBy: WatchlistSortMode,
  pnlBasis: WatchlistPnlBasis = 'activeUPnl',
): string {
  switch (sortBy) {
    case 'accountValue':
      return 'Ekuitas';
    case 'uPnl':
      return WATCHLIST_PNL_BASIS_META[pnlBasis].sortLabel;
    case 'marginUsed':
      return 'Margin Terpakai';
    case 'lastActive':
      return 'Terakhir Aktif';
    case 'addedAt':
      return 'Urutan';
  }
}

const SORT_KEYS: readonly WatchlistSortMode[] = [
  'accountValue',
  'uPnl',
  'marginUsed',
  'lastActive',
  'addedAt',
];

export const PNL_BASIS_OPTIONS: ReadonlyArray<{
  value: WatchlistPnlBasis;
  label: string;
  title: string;
}> = [
  {
    value: 'activeUPnl',
    label: 'uPnL Aktif',
    title: 'Total Unrealized PnL dari posisi perp terbuka saat ini (clearinghouseState)',
  },
  {
    value: '7d',
    label: '7D',
    title: 'PnL kumulatif akun 7 hari terakhir (portfolio · week)',
  },
  {
    value: '30d',
    label: '30D',
    title: 'PnL kumulatif akun 30 hari terakhir (portfolio · month)',
  },
  {
    value: 'allTime',
    label: 'All-Time',
    title: 'PnL kumulatif akun sepanjang waktu (portfolio · allTime)',
  },
];

export const EQUITY_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'Semua' },
  { value: 10_000, label: '$10K+' },
  { value: 100_000, label: '$100K+' },
  { value: 1_000_000, label: '$1M+' },
  { value: 10_000_000, label: '$10M+' },
];

const CATEGORY_OPTIONS: ReadonlyArray<{ id: 'ALL' | 'PINNED' | 'PERP' | 'SPOT'; label: string }> = [
  { id: 'ALL', label: 'Semua' },
  { id: 'PINNED', label: 'Dibintangi' },
  { id: 'PERP', label: 'Perp' },
  { id: 'SPOT', label: 'Spot' },
];

const PNL_OPTIONS: ReadonlyArray<{
  value: WatchlistPnlFilter;
  label: string;
  dotClass?: string;
}> = [
  { value: 'ALL', label: 'Semua' },
  { value: 'PROFIT', label: 'Profit', dotClass: 'bg-perp-long' },
  { value: 'LOSS', label: 'Rugi', dotClass: 'bg-perp-short' },
];

/**
 * Parses flexible minimum USD inputs such as `50000`, `50,000`, `250k`, `1.5m`, `$2M`.
 */
export function parseFlexibleUsdInput(raw: string): number {
  const cleaned = raw.trim().replace(/[$,_\s]/g, '').toLowerCase();
  if (!cleaned) return 0;

  const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/);
  if (!match) {
    const numeric = Number(cleaned);
    return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
  }

  const base = Number(match[1]);
  if (!Number.isFinite(base) || base <= 0) return 0;

  const suffix = match[2];
  if (suffix === 'k') return Math.round(base * 1_000);
  if (suffix === 'm') return Math.round(base * 1_000_000);
  if (suffix === 'b') return Math.round(base * 1_000_000_000);
  return Math.round(base);
}

function formatEditableUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1_000_000 && value % 1_000_000 === 0) return `${value / 1_000_000}M`;
  if (value >= 1_000 && value % 1_000 === 0) return `${value / 1_000}K`;
  return String(Math.round(value));
}

export function countActiveWatchlistFilters(params: {
  query: string;
  filter: WatchlistFilterMode;
  minEquityUsd: number;
  pnlFilter: WatchlistPnlFilter;
}): number {
  let count = 0;
  if (params.query.trim().length > 0) count++;
  if (params.filter !== 'ALL') count++;
  if (params.minEquityUsd > 0) count++;
  if (params.pnlFilter !== 'ALL') count++;
  return count;
}

export interface WatchlistFilterControlsProps {
  variant: 'rail' | 'directory';
  query: string;
  filter: WatchlistFilterMode;
  minEquityUsd: number;
  pnlFilter: WatchlistPnlFilter;
  pnlBasis?: WatchlistPnlBasis;
  sortBy: WatchlistSortMode;
  sortDirection: WatchlistSortDirection;
  matchedCount: number;
  totalCount: number;
  /** Number of wallets that currently have loaded PnL data for the active `pnlBasis`. */
  pnlLoadedCount?: number;
  isLeader?: boolean;
  /** In `rail` mode, lets parent control or toggle the collapsible advanced tray */
  advancedOpen?: boolean;
  onToggleAdvanced?: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onChangeQuery: (query: string) => void;
  onChangeFilter: (filter: WatchlistFilterMode) => void;
  onChangeMinEquityUsd: (minUsd: number) => void;
  onChangePnlFilter: (pnlFilter: WatchlistPnlFilter) => void;
  onChangePnlBasis?: (basis: WatchlistPnlBasis) => void;
  onChangeSortBy: (sortBy: WatchlistSortMode) => void;
  onChangeSortDirection: (dir: WatchlistSortDirection) => void;
  onRefreshPortfolios?: () => void;
  onResetAll: () => void;
}

/**
 * Unified, responsive Watchlist Filter & Sort system:
 * - Search + Category (`Semua`, `Pinned`, `Perp`, `Spot`)
 * - Explicit PnL Basis selector (`uPnL Aktif` | `7D` | `30D` | `All-Time`)
 * - Minimum USD Equity quick presets + flexible custom minimum input (`50k`, `250000`, `1.5m`)
 * - PnL Status filter (`Semua`, `Profit`, `Rugi`) locked to the selected PnL basis
 * - Whale Sort (`Ekuitas`, `uPnL Aktif / PnL 7D / 30D / All-Time`, `Margin Terpakai`, `Terakhir Aktif`, `Urutan`) + Asc/Desc
 * - Result counter + compact Reset action
 */
export const WatchlistFilterControls = memo(function WatchlistFilterControls({
  variant,
  query,
  filter,
  minEquityUsd,
  pnlFilter,
  pnlBasis = 'activeUPnl',
  sortBy,
  sortDirection,
  matchedCount,
  totalCount,
  pnlLoadedCount,
  isLeader = true,
  advancedOpen = false,
  onToggleAdvanced,
  searchInputRef,
  onChangeQuery,
  onChangeFilter,
  onChangeMinEquityUsd,
  onChangePnlFilter,
  onChangePnlBasis,
  onChangeSortBy,
  onChangeSortDirection,
  onRefreshPortfolios,
  onResetAll,
}: WatchlistFilterControlsProps) {
  const [customUsdText, setCustomUsdText] = useState(() => formatEditableUsd(minEquityUsd));
  const isEditingUsdRef = useRef(false);

  useEffect(() => {
    if (!isEditingUsdRef.current) {
      setCustomUsdText(formatEditableUsd(minEquityUsd));
    }
  }, [minEquityUsd]);

  const pnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];
  const activeFilterCount = countActiveWatchlistFilters({
    query,
    filter,
    minEquityUsd,
    pnlFilter,
  });
  const advancedActiveCount =
    (minEquityUsd > 0 ? 1 : 0) + (pnlFilter !== 'ALL' ? 1 : 0);

  const isDirectory = variant === 'directory';
  const showAdvancedTray = isDirectory || advancedOpen || advancedActiveCount > 0;
  const isPortfolioBasis = pnlBasis !== 'activeUPnl';
  const showPortfolioCacheStatus =
    isPortfolioBasis && totalCount > 0 && typeof pnlLoadedCount === 'number';
  const isPortfolioStillLoading =
    showPortfolioCacheStatus && pnlLoadedCount < totalCount;

  const handleUsdTextChange = (nextRaw: string) => {
    setCustomUsdText(nextRaw);
    const parsed = parseFlexibleUsdInput(nextRaw);
    onChangeMinEquityUsd(parsed);
  };

  const handleSelectPreset = (presetVal: number) => {
    isEditingUsdRef.current = false;
    setCustomUsdText(formatEditableUsd(presetVal));
    onChangeMinEquityUsd(presetVal);
  };

  const toggleSortDir = () => {
    onChangeSortDirection(sortDirection === 'desc' ? 'asc' : 'desc');
  };

  const sortDirectionLabel =
    sortDirection === 'desc'
      ? 'Urutkan dari tertinggi ke terendah'
      : 'Urutkan dari terendah ke tertinggi';

  return (
    <div className={isDirectory ? 'space-y-3' : 'space-y-2.5'}>
      {/* Row 1: Search + Sort + Direction (+ Advanced Filter toggle in rail mode) */}
      <div
        className={
          isDirectory
            ? 'flex flex-col md:flex-row md:items-center gap-2.5'
            : 'flex flex-col gap-2'
        }
      >
        <SearchInput
          ref={searchInputRef}
          value={query}
          onValueChange={onChangeQuery}
          placeholder="Cari label, tag, catatan, atau 0x..."
          aria-label="Filter daftar watchlist"
          size={isDirectory ? 'sm' : 'xs'}
          containerClassName={isDirectory ? 'w-full md:flex-1 md:max-w-[340px]' : 'w-full'}
        />

        <div className="flex items-center gap-1.5 justify-between md:justify-end min-w-0">
          {isDirectory ? (
            <div className="hidden xl:flex items-center gap-1 rounded-[7px] bg-surface-input border border-border-default p-0.5 shrink-0">
              {CATEGORY_OPTIONS.map((item) => {
                const active =
                  filter === item.id || (item.id === 'PERP' && filter === 'PERP_ACTIVE');
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeFilter(item.id)}
                    className={`h-[26px] px-2.5 rounded-[5px] text-[11.5px] transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-surface-elevated text-text-primary font-semibold border border-border-default'
                        : 'text-text-muted hover:text-text-primary border border-transparent'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Sort Select + Direction Toggle */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1 sm:flex-initial">
            <div className="relative flex-1 sm:flex-initial inline-flex items-center min-w-0">
              <select
                value={sortBy}
                onChange={(e) => onChangeSortBy(e.target.value as WatchlistSortMode)}
                aria-label="Urutkan watchlist"
                className={`w-full sm:w-auto appearance-none bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border rounded-[7px] ${
                  isDirectory
                    ? 'h-[40px] sm:h-[32px] pl-3 pr-8 text-[16px] sm:text-[12px]'
                    : 'h-[36px] sm:h-[28px] pl-2.5 pr-7 text-[16px] sm:text-[11px]'
                } font-medium text-text-body hover:text-text-primary transition-colors cursor-pointer`}
              >
                {SORT_KEYS.map((key) => (
                  <option key={key} value={key} className="bg-surface-panel text-text-primary">
                    Urut: {getWatchlistSortLabel(key, pnlBasis)}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="w-3.5 h-3.5 text-text-muted absolute right-2 pointer-events-none"
                aria-hidden="true"
              />
            </div>

            <button
              type="button"
              onClick={toggleSortDir}
              title={sortDirectionLabel}
              aria-label={sortDirectionLabel}
              className={`${
                isDirectory
                  ? 'h-[40px] w-[40px] sm:h-[32px] sm:w-[32px]'
                  : 'h-[36px] w-[36px] sm:h-[28px] sm:w-[28px]'
              } rounded-[7px] bg-surface-input hover:bg-surface-hover border border-border-default hover:border-border-strong flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer shrink-0`}
            >
              {sortDirection === 'desc' ? (
                <ArrowDownWideNarrow className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ArrowUpNarrowWide className="w-3.5 h-3.5 text-accent-brand" aria-hidden="true" />
              )}
            </button>

            {!isDirectory && onToggleAdvanced ? (
              <button
                type="button"
                onClick={onToggleAdvanced}
                aria-expanded={showAdvancedTray}
                aria-label="Filter nominal USD dan PnL"
                className={`h-[36px] sm:h-[28px] px-2.5 rounded-[7px] border inline-flex items-center gap-1.5 text-[12px] sm:text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                  showAdvancedTray || advancedActiveCount > 0
                    ? 'bg-accent-brand-dim border-accent-brand-border text-accent-brand'
                    : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary hover:border-border-strong'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
                <span>Filter</span>
                {advancedActiveCount > 0 ? (
                  <span className="px-1.5 py-0 rounded-full bg-accent-brand text-white text-[10px] font-bold num-mono leading-[15px]">
                    {advancedActiveCount}
                  </span>
                ) : null}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Row 2: Explicit PnL Basis Selector (`uPnL Aktif` | `7D` | `30D` | `All-Time`) + Category Pills */}
      <div
        className={
          isDirectory
            ? 'flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5'
            : 'space-y-2'
        }
      >
        {/* Basis PnL Selector — Always immediately accessible */}
        {onChangePnlBasis ? (
          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1 sm:flex-initial">
              <span className="text-[10.5px] font-medium text-text-muted shrink-0">
                Basis PnL
              </span>
              <div
                role="group"
                aria-label="Pilih periode basis PnL"
                className="grid grid-cols-4 gap-0.5 rounded-[6px] bg-surface-input border border-border-default p-0.5 flex-1 sm:flex-initial"
              >
                {PNL_BASIS_OPTIONS.map((opt) => {
                  const active = pnlBasis === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      title={opt.title}
                      onClick={() => onChangePnlBasis(opt.value)}
                      className={`h-[30px] sm:h-[24px] px-2 rounded-[5px] text-[11px] sm:text-[10.5px] ui-tabular transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-accent-brand-dim text-accent-brand font-semibold border border-accent-brand-border/70'
                          : 'text-text-muted hover:text-text-primary border border-transparent'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {showPortfolioCacheStatus ? (
              <div className="flex items-center gap-1.5 text-[10.5px] text-text-muted num-mono shrink-0">
                <span
                  title={pnlMeta.sourceHint}
                  className={isPortfolioStillLoading ? 'text-risk-med' : 'text-text-muted'}
                >
                  {isPortfolioStillLoading
                    ? `Muat ${pnlMeta.shortLabel}: ${pnlLoadedCount}/${totalCount}`
                    : `Cache ${pnlLoadedCount}/${totalCount}`}
                </span>
                {isLeader && onRefreshPortfolios ? (
                  <button
                    type="button"
                    onClick={onRefreshPortfolios}
                    title={`Perbarui cache ${pnlMeta.label} dari Hyperliquid`}
                    aria-label={`Perbarui cache ${pnlMeta.label}`}
                    className="w-6 h-6 sm:w-5 sm:h-5 rounded-[5px] bg-surface-input hover:bg-surface-hover border border-border-default flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-2.5 h-2.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Category Pills (`Semua`, `Pinned`, `Perp`, `Spot`) */}
        <div
          className={`${
            isDirectory ? 'xl:hidden ' : ''
          }flex items-center gap-1.5 overflow-x-auto no-scrollbar`}
        >
          {CATEGORY_OPTIONS.map((item) => {
            const active =
              filter === item.id || (item.id === 'PERP' && filter === 'PERP_ACTIVE');
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeFilter(item.id)}
                className={`h-[34px] sm:h-[26px] px-3 sm:px-2.5 rounded-[6px] text-[12px] sm:text-[11px] transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                  active
                    ? 'bg-surface-elevated border-border-strong text-text-primary font-semibold'
                    : 'bg-transparent border-border-subtle text-text-muted hover:text-text-primary hover:border-border-default'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 3: Whale Filters — Minimum USD Equity (Presets + Flexible Custom) & PnL Status */}
      {showAdvancedTray ? (
        <div
          data-testid="watchlist-whale-filters"
          className={`rounded-[8px] bg-surface-plot/75 border border-white/[0.06] ${
            isDirectory
              ? 'p-3 sm:p-3.5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-3 items-end'
              : 'p-2.5 space-y-2.5'
          }`}
        >
          {/* Minimum Equity USD Section */}
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium text-text-muted">
                Saldo / Ekuitas Minimum (USD)
              </span>
              {minEquityUsd > 0 ? (
                <span className="text-[10.5px] font-semibold text-accent-brand num-mono">
                  ≥ {formatCompactUsd(minEquityUsd)}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full">
                {EQUITY_PRESETS.map((preset) => {
                  const active = minEquityUsd === preset.value;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectPreset(preset.value)}
                      className={`h-[34px] sm:h-[26px] px-2.5 sm:px-2 rounded-[6px] text-[11.5px] sm:text-[10.5px] num-mono transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                        active
                          ? 'bg-accent-brand-dim border-accent-brand-border text-accent-brand font-semibold'
                          : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary hover:border-border-strong'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="relative flex items-center flex-1 min-w-[120px] sm:flex-initial sm:w-[138px]">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 text-[12px] sm:text-[11px] font-semibold text-text-muted num-mono"
                >
                  $
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={customUsdText}
                  onFocus={() => {
                    isEditingUsdRef.current = true;
                  }}
                  onBlur={() => {
                    isEditingUsdRef.current = false;
                    setCustomUsdText(formatEditableUsd(minEquityUsd));
                  }}
                  onChange={(e) => handleUsdTextChange(e.target.value)}
                  placeholder="Min mis. 250k"
                  aria-label="Nominal minimum ekuitas USD"
                  className="w-full h-[36px] sm:h-[26px] rounded-[6px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border pl-6 pr-7 text-[16px] sm:text-[11px] text-text-primary placeholder:text-text-dim num-mono transition-colors"
                />
                {customUsdText ? (
                  <button
                    type="button"
                    onClick={() => handleSelectPreset(0)}
                    aria-label="Hapus nominal minimum USD"
                    className="absolute right-1 w-6 h-6 sm:w-5 sm:h-5 rounded-[4px] flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-white/[0.06] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {/* PnL Filter Section — explicitly tied to selected PnL basis */}
          <div className="space-y-1.5 shrink-0">
            <span className="block text-[10.5px] font-medium text-text-muted">
              Status {pnlMeta.label}
            </span>
            <div
              role="group"
              aria-label={`Filter status ${pnlMeta.label}`}
              className="grid grid-cols-3 gap-1 rounded-[6px] bg-surface-input border border-border-default p-0.5"
            >
              {PNL_OPTIONS.map((opt) => {
                const active = pnlFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangePnlFilter(opt.value)}
                    className={`h-[32px] sm:h-[24px] px-2.5 rounded-[5px] text-[12px] sm:text-[11px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? opt.value === 'PROFIT'
                          ? 'bg-[rgba(46,184,114,0.16)] text-perp-long font-semibold border border-perp-long/30'
                          : opt.value === 'LOSS'
                            ? 'bg-[rgba(229,83,83,0.16)] text-perp-short font-semibold border border-perp-short/30'
                            : 'bg-surface-elevated text-text-primary font-semibold border border-border-default'
                        : 'text-text-muted hover:text-text-primary border border-transparent'
                    }`}
                  >
                    {opt.dotClass ? (
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                      />
                    ) : null}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Row 4: Result Summary & Compact Reset Button */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5 text-text-muted min-w-0">
          <span className="num-mono">
            <strong className="text-text-body font-semibold">{matchedCount}</strong> dari{' '}
            <strong className="text-text-secondary font-medium">{totalCount}</strong> wallet
          </span>
          {minEquityUsd > 0 && !showAdvancedTray ? (
            <span className="px-1.5 py-0.5 rounded-[4px] bg-accent-brand-dim text-accent-brand text-[10px] font-semibold num-mono">
              ≥ {formatCompactUsd(minEquityUsd)}
            </span>
          ) : null}
          {pnlFilter !== 'ALL' && !showAdvancedTray ? (
            <span
              className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-semibold ${
                pnlFilter === 'PROFIT'
                  ? 'bg-[rgba(46,184,114,0.14)] text-perp-long'
                  : 'bg-[rgba(229,83,83,0.14)] text-perp-short'
              }`}
            >
              {pnlFilter === 'PROFIT' ? 'Profit' : 'Rugi'} · {pnlMeta.shortLabel}
            </span>
          ) : null}
        </div>

        {activeFilterCount > 0 ? (
          <button
            type="button"
            onClick={() => {
              isEditingUsdRef.current = false;
              setCustomUsdText('');
              onResetAll();
            }}
            className="inline-flex items-center gap-1 px-2 py-1 -my-1 rounded-[5px] text-[11px] font-medium text-accent-brand hover:bg-accent-brand-dim transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Reset</span>
          </button>
        ) : null}
      </div>
    </div>
  );
});
