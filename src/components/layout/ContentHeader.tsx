import { memo, useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  WATCHLIST_PNL_BASIS_META,
  type WatchlistPnlBasis,
  type WatchlistPnlFilter,
} from '../../domain';
import { formatCompactUsd } from '../../utils/format';
import {
  EQUITY_PRESETS,
  parseFlexibleUsdInput,
  PNL_BASIS_OPTIONS,
} from '../wallet/WatchlistFilterControls';

export interface BreadcrumbSegment {
  label: string;
  onClick?: () => void;
}

export interface ContentHeaderProps {
  breadcrumbs: readonly BreadcrumbSegment[];
  title: string;
  minEquityUsd: number;
  pnlFilter: WatchlistPnlFilter;
  pnlBasis: WatchlistPnlBasis;
  excludeMarketMakers: boolean;
  isLeader: boolean;
  rightMetaText?: string;
  onChangeMinEquityUsd: (minUsd: number) => void;
  onChangePnlFilter: (filter: WatchlistPnlFilter) => void;
  onChangePnlBasis: (basis: WatchlistPnlBasis) => void;
  onToggleExcludeMarketMakers: () => void;
  onRefreshPortfolios: () => void;
  onResetFilters: () => void;
}

const PNL_FILTER_ITEMS: ReadonlyArray<{
  value: WatchlistPnlFilter;
  label: string;
  dotClass?: string;
}> = [
  { value: 'ALL', label: 'Semua' },
  { value: 'PROFIT', label: 'Profit', dotClass: 'bg-perp-long' },
  { value: 'LOSS', label: 'Rugi', dotClass: 'bg-perp-short' },
];

function formatEditableUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1_000_000 && value % 1_000_000 === 0) return `${value / 1_000_000}M`;
  if (value >= 1_000 && value % 1_000 === 0) return `${value / 1_000}K`;
  return String(Math.round(value));
}

/**
 * Page Content Header inside the matte `#121215` workspace panel:
 * 1. Top slim Breadcrumb row with subtle divider
 * 2. Page Title on left + exact 2 clean pill controls on right:
 *    - `Filter` button (opens clean USD & PnL filter popover)
 *    - `Periode PnL` dropdown (`uPnL Aktif`, `7D`, `30D`, `All-Time`)
 */
export const ContentHeader = memo(function ContentHeader({
  breadcrumbs,
  title,
  minEquityUsd,
  pnlFilter,
  pnlBasis,
  excludeMarketMakers,
  isLeader,
  rightMetaText,
  onChangeMinEquityUsd,
  onChangePnlFilter,
  onChangePnlBasis,
  onToggleExcludeMarketMakers,
  onRefreshPortfolios,
  onResetFilters,
}: ContentHeaderProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [customUsdText, setCustomUsdText] = useState(() => formatEditableUsd(minEquityUsd));
  const isEditingUsdRef = useRef(false);

  const filterPopoverRef = useRef<HTMLDivElement | null>(null);
  const periodPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isEditingUsdRef.current) {
      setCustomUsdText(formatEditableUsd(minEquityUsd));
    }
  }, [minEquityUsd]);

  useEffect(() => {
    if (!filterOpen && !periodOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (
        filterOpen &&
        filterPopoverRef.current &&
        !filterPopoverRef.current.contains(target)
      ) {
        setFilterOpen(false);
      }
      if (
        periodOpen &&
        periodPopoverRef.current &&
        !periodPopoverRef.current.contains(target)
      ) {
        setPeriodOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFilterOpen(false);
        setPeriodOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [filterOpen, periodOpen]);

  const activeFilterCount =
    (minEquityUsd > 0 ? 1 : 0) + (pnlFilter !== 'ALL' ? 1 : 0);
  const activePnlMeta = WATCHLIST_PNL_BASIS_META[pnlBasis];

  const handleSelectPreset = (presetVal: number) => {
    isEditingUsdRef.current = false;
    setCustomUsdText(formatEditableUsd(presetVal));
    onChangeMinEquityUsd(presetVal);
  };

  const handleUsdTextChange = (nextRaw: string) => {
    setCustomUsdText(nextRaw);
    onChangeMinEquityUsd(parseFlexibleUsdInput(nextRaw));
  };

  return (
    <div className="shrink-0">
      {/* Row 1: Compact Breadcrumb Bar (hidden on < lg so mobile doesn't duplicate TopBar breadcrumb!) */}
      <div className="hidden lg:flex px-4 sm:px-6 h-[42px] border-b border-white/[0.06] items-center justify-between gap-3">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0 text-[12px]">
          {breadcrumbs.map((seg, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <span key={`${seg.label}:${idx}`} className="inline-flex items-center gap-1.5 min-w-0">
                {idx > 0 ? (
                  <ChevronRight className="w-3.5 h-3.5 text-text-dim shrink-0" aria-hidden="true" />
                ) : null}
                {seg.onClick && !isLast ? (
                  <button
                    type="button"
                    onClick={seg.onClick}
                    className="text-text-muted hover:text-text-primary transition-colors cursor-pointer truncate"
                  >
                    {seg.label}
                  </button>
                ) : (
                  <span
                    className={
                      isLast
                        ? 'text-text-primary font-medium truncate'
                        : 'text-text-muted truncate'
                    }
                  >
                    {seg.label}
                  </span>
                )}
              </span>
            );
          })}
        </nav>

        {rightMetaText ? (
          <span className="hidden sm:inline text-[11px] text-text-muted num-mono truncate shrink-0">
            {rightMetaText}
          </span>
        ) : null}
      </div>

      {/* Row 2: Crisp Page Title (Left) + Exact 2 Pill Controls (Right) */}
      <div className="px-4 sm:px-6 pt-3.5 sm:pt-4 pb-2.5 sm:pb-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <h1 className="text-[20px] sm:text-[23px] font-semibold tracking-[-0.025em] text-text-primary leading-tight truncate min-w-0">
          {title}
        </h1>

        <div className="flex items-center gap-2 shrink-0">
          {/* Pill 1: Filter Popover Button */}
          <div ref={filterPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setFilterOpen((prev) => !prev);
                setPeriodOpen(false);
              }}
              aria-expanded={filterOpen}
              aria-haspopup="dialog"
              className={`h-[40px] sm:h-[34px] px-3.5 rounded-full border text-[12px] font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                filterOpen || activeFilterCount > 0
                  ? 'bg-surface-elevated border-white/[0.18] text-text-primary'
                  : 'bg-[#18181D] hover:bg-surface-elevated border-border-default text-text-body hover:text-text-primary'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
              <span>Filter</span>
              {activeFilterCount > 0 ? (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-accent-blue text-white text-[10px] font-bold num-mono inline-flex items-center justify-center">
                  {activeFilterCount}
                </span>
              ) : (
                <ChevronDown
                  className={`w-3.5 h-3.5 text-text-muted transition-transform duration-150 ${
                    filterOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              )}
            </button>

            {filterOpen ? (
              <>
                <div
                  onClick={() => setFilterOpen(false)}
                  className="sm:hidden fixed inset-0 bg-black/70 z-40"
                />
                <div
                  role="dialog"
                  aria-label="Filter Ekuitas USD dan Status PnL"
                  className="fixed inset-x-0 bottom-0 sm:inset-auto sm:absolute sm:right-0 sm:top-[calc(100%+8px)] w-full sm:w-[310px] rounded-t-[18px] sm:rounded-[14px] bg-[#16161B] border-t sm:border border-white/[0.12] shadow-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4 space-y-4 z-50 max-h-[82dvh] overflow-y-auto overscroll-contain"
                >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.07]">
                  <span className="text-[12.5px] font-semibold text-text-primary">
                    Filter USD &amp; PnL
                  </span>
                  {activeFilterCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        isEditingUsdRef.current = false;
                        setCustomUsdText('');
                        onResetFilters();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-blue hover:underline cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  ) : null}
                </div>

                {/* Minimum USD Equity */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-text-secondary font-medium">
                      Ekuitas Minimum (USD)
                    </span>
                    {minEquityUsd > 0 ? (
                      <span className="text-accent-blue font-semibold num-mono">
                        ≥ {formatCompactUsd(minEquityUsd)}
                      </span>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {EQUITY_PRESETS.map((preset) => {
                      const active = minEquityUsd === preset.value;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleSelectPreset(preset.value)}
                          className={`h-[30px] rounded-[7px] text-[10.5px] num-mono border transition-colors cursor-pointer ${
                            active
                              ? 'bg-surface-elevated border-white/[0.2] text-text-primary font-semibold'
                              : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="relative flex items-center">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 text-[11.5px] font-semibold text-text-muted num-mono"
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
                      placeholder="Nominal khusus mis. 250k, 5m"
                      aria-label="Nominal ekuitas minimum USD"
                      className="w-full h-[34px] rounded-[8px] bg-surface-input border border-border-default focus:border-white/25 pl-7 pr-8 text-[16px] sm:text-[12px] text-text-primary placeholder:text-text-dim num-mono transition-colors"
                    />
                    {customUsdText ? (
                      <button
                        type="button"
                        onClick={() => handleSelectPreset(0)}
                        aria-label="Hapus nominal minimum USD"
                        className="absolute right-2 w-5 h-5 rounded-full flex items-center justify-center text-text-muted hover:text-text-primary cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* PnL Filter (Locked to Active PnL Basis) */}
                <div className="space-y-2">
                  <span className="block text-[11px] text-text-secondary font-medium">
                    Status {activePnlMeta.label}
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-[9px] bg-surface-input border border-border-default p-1">
                    {PNL_FILTER_ITEMS.map((item) => {
                      const active = pnlFilter === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangePnlFilter(item.value)}
                          className={`h-[30px] rounded-[6px] text-[11.5px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            active
                              ? item.value === 'PROFIT'
                                ? 'bg-[rgba(52,211,153,0.16)] text-perp-long font-semibold'
                                : item.value === 'LOSS'
                                  ? 'bg-[rgba(248,113,113,0.16)] text-perp-short font-semibold'
                                  : 'bg-surface-elevated text-text-primary font-semibold'
                              : 'text-text-muted hover:text-text-primary'
                          }`}
                        >
                          {item.dotClass ? (
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${item.dotClass}`}
                              aria-hidden="true"
                            />
                          ) : null}
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Market Maker Quick Switch */}
                <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-medium text-text-primary">
                      Kecualikan Market Maker
                    </div>
                    <div className="text-[10.5px] text-text-muted">
                      Saring wallet bertag MM dari bias pasar
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={excludeMarketMakers}
                    onClick={onToggleExcludeMarketMakers}
                    aria-label="Toggle kecualikan Market Maker"
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                      excludeMarketMakers ? 'bg-accent-blue' : 'bg-surface-elevated'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                        excludeMarketMakers ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setFilterOpen(false)}
                  className="sm:hidden w-full h-[42px] rounded-full bg-[#F4F4F6] text-[#0B0B0D] text-[13px] font-semibold cursor-pointer"
                >
                  Terapkan Filter
                </button>
              </div>
              </>
            ) : null}
          </div>

          {/* Pill 2: PnL Period Selector Dropdown (`uPnL Aktif`, `7D`, `30D`, `All-Time`) */}
          <div ref={periodPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setPeriodOpen((prev) => !prev);
                setFilterOpen(false);
              }}
              aria-expanded={periodOpen}
              aria-haspopup="listbox"
              aria-label="Pilih periode PnL"
              className={`h-[40px] sm:h-[34px] px-3.5 rounded-full border text-[12px] font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                periodOpen
                  ? 'bg-surface-elevated border-white/[0.18] text-text-primary'
                  : 'bg-[#18181D] hover:bg-surface-elevated border-border-default text-text-body hover:text-text-primary'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
              <span className="whitespace-nowrap">{activePnlMeta.label}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-text-muted transition-transform duration-150 ${
                  periodOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {periodOpen ? (
              <div
                role="listbox"
                aria-label="Daftar periode PnL"
                className="absolute right-0 top-[calc(100%+8px)] w-[240px] rounded-[14px] bg-[#16161B] border border-white/[0.12] shadow-2xl p-1.5 z-50"
              >
                <div className="px-2.5 py-1.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-[0.06em] text-text-muted">
                  <span>Periode PnL</span>
                  {pnlBasis !== 'activeUPnl' && isLeader ? (
                    <button
                      type="button"
                      onClick={() => {
                        onRefreshPortfolios();
                        setPeriodOpen(false);
                      }}
                      title="Segarkan cache portfolio Hyperliquid"
                      className="inline-flex items-center gap-1 normal-case tracking-normal text-accent-blue hover:underline cursor-pointer"
                    >
                      <RefreshCw className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>Segarkan</span>
                    </button>
                  ) : null}
                </div>

                {PNL_BASIS_OPTIONS.map((opt) => {
                  const selected = opt.value === pnlBasis;
                  const meta = WATCHLIST_PNL_BASIS_META[opt.value];
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onChangePnlBasis(opt.value);
                        setPeriodOpen(false);
                      }}
                      className={`w-full px-2.5 py-2 rounded-[9px] flex items-start justify-between gap-2 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-surface-elevated text-text-primary'
                          : 'text-text-secondary hover:bg-white/[0.04] hover:text-text-primary'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium">{opt.label}</div>
                        <div className="text-[10.5px] text-text-muted leading-snug mt-0.5 truncate">
                          {meta.sourceHint}
                        </div>
                      </div>
                      {selected ? (
                        <Check className="w-3.5 h-3.5 text-text-primary mt-0.5 shrink-0" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
});
