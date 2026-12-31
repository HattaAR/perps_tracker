import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
} from 'lucide-react';
import {
  DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
  DEFAULT_OVERVIEW_FEED_PAGE_SIZE,
  loadUnifiedActivityFeedFromDb,
  type ActivityFeedSortMode,
  type SpotMetaLookup,
  type UnifiedActivityFeedResult,
  type UnifiedActivityFilterType,
  type UnifiedActivityItem,
} from '../../domain';
import {
  trackerDb,
  type TrackerDatabase,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from '../../db/trackerDb';
import { formatCompactUsd, formatPrice, formatUsd, shortenAddress } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';
import {
  Button,
  SearchInput,
  SegmentedControl,
  SkeletonBlock,
  type SegmentedOption,
} from '../ui/Primitives';
import { parseFlexibleUsdInput } from '../wallet/WatchlistFilterControls';

interface OverviewUnifiedFeedProps {
  wallets: readonly WatchlistWalletRecord[];
  /** Identifier for the active wallet scope/category so cache invalidates cleanly across equal-sized categories. */
  scopeKey?: string;
  sortBy?: ActivityFeedSortMode;
  onChangeSortBy?: (sort: ActivityFeedSortMode) => void;
  snapshots?: readonly WalletSnapshotRecord[];
  spotLookup: SpotMetaLookup | null;
  refreshSignal: number;
  excludeMarketMakers: boolean;
  onToggleExcludeMarketMakers?: () => void;
  hideBalances: boolean;
  whaleThresholdUsd?: number;
  defaultMinNotionalUsd?: number;
  onMonitorAddress?: (address: string) => void;
  onSelectActivity: (item: UnifiedActivityItem) => void;
  db?: TrackerDatabase;
}

const TYPE_OPTIONS: readonly SegmentedOption<UnifiedActivityFilterType>[] = [
  { value: 'ALL', label: 'Semua' },
  { value: 'PERP', label: 'Perp' },
  { value: 'SPOT', label: 'Spot' },
  { value: 'TRANSFER', label: 'Transfer' },
];

const WHALE_FEED_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 500_000, label: '≥ $500K' },
  { value: 100_000, label: '≥ $100K' },
  { value: 50_000, label: '≥ $50K' },
  { value: 10_000, label: '≥ $10K' },
  { value: 0, label: '$0' },
];

function formatEditableMinUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000 && value % 1_000_000 === 0) return `${value / 1_000_000}m`;
  if (value >= 1_000 && value % 1_000 === 0) return `${value / 1_000}k`;
  return String(Math.round(value));
}

function getActivityBadgeClass(item: UnifiedActivityItem): string {
  if (item.kind === 'TRANSFER') {
    if (item.isSelfTransfer || item.direction === 'INTERNAL') {
      return 'bg-white/[0.06] text-text-secondary';
    }
    if (item.direction === 'IN') {
      return 'bg-[rgba(46,184,114,0.12)] text-perp-long';
    }
    return 'bg-[rgba(229,83,83,0.12)] text-perp-short';
  }

  if (item.kind === 'OUTCOME') {
    return 'bg-[rgba(244,114,182,0.13)] text-outcome';
  }
  if (item.isFlip) {
    return 'bg-[rgba(192,132,252,0.13)] text-perp-flip';
  }
  if (item.kind === 'SPOT') {
    return item.badge === 'SPOT BUY'
      ? 'bg-[rgba(56,189,248,0.12)] text-spot-buy'
      : 'bg-[rgba(229,169,59,0.12)] text-spot-sell';
  }
  if (item.badge.includes('LONG')) {
    return 'bg-[rgba(46,184,114,0.12)] text-perp-long';
  }
  if (item.badge.includes('SHORT')) {
    return 'bg-[rgba(229,83,83,0.12)] text-perp-short';
  }
  return 'bg-white/[0.07] text-text-body';
}

const lastFeedByDb = new WeakMap<
  TrackerDatabase,
  { key: string; result: UnifiedActivityFeedResult }
>();

/**
 * Unified Activity Feed Today (WIB):
 * - Full-day Dexie cache search (`F11`) — searches ALL cached events today, not just 50 rows
 * - Mega-whale nominal presets (`≥ $500K / $100K / $50K / $10K / $0`) + flexible `100k`/`1m` input (`F10`)
 * - Critical signal chips (`⇄ Hanya Flip`, `Whale ≥ $10M`) + inline Transfer `+ Pantau` / `Arkham` (`B5`)
 * - Streamlined 2-row toolbar with duplicate MM button removed (`T11`)
 */
export function OverviewUnifiedFeed({
  wallets,
  scopeKey = 'ALL',
  sortBy: controlledSortBy,
  onChangeSortBy,
  snapshots,
  spotLookup,
  refreshSignal,
  excludeMarketMakers,
  hideBalances,
  whaleThresholdUsd = 10_000_000,
  defaultMinNotionalUsd = DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
  onMonitorAddress,
  onSelectActivity,
  db = trackerDb,
}: OverviewUnifiedFeedProps) {
  const [typeFilter, setTypeFilter] = useState<UnifiedActivityFilterType>('ALL');
  const [internalSortBy, setInternalSortBy] = useState<ActivityFeedSortMode>('newest');
  const [minNotionalUsd, setMinNotionalUsd] = useState<number>(defaultMinNotionalUsd);
  const [customMinInput, setCustomMinInput] = useState<string>(() =>
    formatEditableMinUsd(defaultMinNotionalUsd),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [flipsOnly, setFlipsOnly] = useState(false);
  const [whaleOnly, setWhaleOnly] = useState(false);
  const [page, setPage] = useState<number>(1);
  const isEditingMinRef = useRef(false);

  const sortBy = controlledSortBy ?? internalSortBy;
  const handleChangeSortBy = (next: ActivityFeedSortMode) => {
    if (onChangeSortBy) onChangeSortBy(next);
    else setInternalSortBy(next);
  };

  useEffect(() => {
    setMinNotionalUsd(defaultMinNotionalUsd);
    if (!isEditingMinRef.current) {
      setCustomMinInput(formatEditableMinUsd(defaultMinNotionalUsd));
    }
  }, [defaultMinNotionalUsd]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const scopedWallets = useMemo(() => {
    if (!whaleOnly || !snapshots || snapshots.length === 0) return wallets;
    const snapMap = new Map<string, WalletSnapshotRecord>();
    for (const s of snapshots) {
      snapMap.set(s.address.trim().toLowerCase(), s);
    }
    return wallets.filter((w) => {
      const snap = snapMap.get(w.address.trim().toLowerCase());
      return Boolean(
        snap &&
          Number.isFinite(snap.accountValueUsd) &&
          snap.accountValueUsd >= whaleThresholdUsd,
      );
    });
  }, [wallets, snapshots, whaleOnly, whaleThresholdUsd]);

  const cacheKey = `${scopeKey}:${typeFilter}:${sortBy}:${minNotionalUsd}:${excludeMarketMakers}:${flipsOnly}:${whaleOnly}:${debouncedQuery.toLowerCase()}:${page}:${scopedWallets.length}`;
  const cachedEntry = lastFeedByDb.get(db);
  const initialCached = cachedEntry?.key === cacheKey ? cachedEntry.result : null;

  const [isLoading, setIsLoading] = useState<boolean>(!initialCached);
  const [feed, setFeed] = useState<UnifiedActivityFeedResult>(
    () =>
      initialCached ?? {
        items: [],
        totalMatchingCount: 0,
        hasMore: false,
        page: 1,
        pageSize: DEFAULT_OVERVIEW_FEED_PAGE_SIZE,
        minNotionalUsd: defaultMinNotionalUsd,
        typeFilter: 'ALL',
        excludeMarketMakers,
        excludedMarketMakerCount: 0,
      },
  );

  useEffect(() => {
    setPage(1);
  }, [scopeKey, typeFilter, sortBy, minNotionalUsd, excludeMarketMakers, flipsOnly, whaleOnly, debouncedQuery]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const currentKey = `${scopeKey}:${typeFilter}:${sortBy}:${minNotionalUsd}:${excludeMarketMakers}:${flipsOnly}:${whaleOnly}:${debouncedQuery.toLowerCase()}:${page}:${scopedWallets.length}`;
    if (lastFeedByDb.get(db)?.key !== currentKey) {
      setIsLoading(true);
    }

    void loadUnifiedActivityFeedFromDb(db, {
      wallets: scopedWallets,
      spotLookup,
      typeFilter,
      sortBy,
      minNotionalUsd,
      excludeMarketMakers,
      flipsOnly,
      searchQuery: debouncedQuery,
      page,
      pageSize: DEFAULT_OVERVIEW_FEED_PAGE_SIZE,
      signal: controller.signal,
    })
      .then((result) => {
        if (cancelled || controller.signal.aborted) return;
        lastFeedByDb.set(db, { key: currentKey, result });
        setFeed(result);
        setIsLoading(false);
      })
      .catch(() => {
        if (!cancelled && !controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    db,
    scopeKey,
    scopedWallets,
    spotLookup,
    typeFilter,
    sortBy,
    minNotionalUsd,
    excludeMarketMakers,
    flipsOnly,
    whaleOnly,
    debouncedQuery,
    page,
    refreshSignal,
  ]);

  const handleSelectPreset = (val: number) => {
    isEditingMinRef.current = false;
    setMinNotionalUsd(val);
    setCustomMinInput(formatEditableMinUsd(val));
  };

  const handleCustomMinChange = (raw: string) => {
    setCustomMinInput(raw);
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '0') {
      setMinNotionalUsd(0);
      return;
    }
    const parsed = parseFlexibleUsdInput(trimmed);
    setMinNotionalUsd(parsed);
  };

  const whaleLabel = formatCompactUsd(whaleThresholdUsd);
  const canFilterWhale = Boolean(snapshots && snapshots.length > 0);
  const visibleItems = feed.items;

  return (
    <div aria-label="Feed Aktivitas Terpadu Hari Ini (WIB)">
      {/* Streamlined 2-Row Toolbar (zero duplicate MM switch; mobile ~390px compact!) */}
      <div className="px-4 sm:px-5 py-3 space-y-2.5 border-b border-white/[0.06]">
        {/* Row 1: Market Type + Full-Day Search + Sort + Count */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
          <SegmentedControl
            options={TYPE_OPTIONS}
            value={typeFilter}
            onChange={(next) => {
              setTypeFilter(next);
              if (next === 'TRANSFER' || next === 'SPOT') {
                setFlipsOnly(false);
              }
            }}
            ariaLabel="Filter tipe aktivitas"
            mode="tabs"
            size="sm"
            className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex shrink-0"
          />

          <div className="flex items-center gap-2 flex-1 min-w-0">
            <SearchInput
              value={searchQuery}
              onValueChange={setSearchQuery}
              placeholder="Cari koin, wallet, 0x…"
              aria-label="Cari seluruh aktivitas harian"
              size="sm"
              containerClassName="flex-1 min-w-0 sm:max-w-[240px]"
            />

            <div className="relative inline-flex items-center shrink-0">
              <ArrowDownWideNarrow
                className="w-3.5 h-3.5 text-text-muted absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <select
                value={sortBy}
                onChange={(e) => handleChangeSortBy(e.target.value as ActivityFeedSortMode)}
                aria-label="Urutkan Feed Aktivitas"
                className="appearance-none h-[38px] sm:h-[34px] pl-8 pr-8 rounded-full bg-surface-input hover:bg-surface-elevated border border-border-default text-[16px] sm:text-[12px] font-medium text-text-body cursor-pointer max-w-[168px] sm:max-w-none truncate"
              >
                <option value="newest" className="bg-surface-panel text-text-primary">
                  Urut: Terbaru
                </option>
                <option value="largestUsd" className="bg-surface-panel text-text-primary">
                  Urut: Nominal USD Terbesar
                </option>
              </select>
              <ChevronDown
                className="w-3.5 h-3.5 text-text-muted absolute right-2.5 pointer-events-none"
                aria-hidden="true"
              />
            </div>
          </div>

          <span className="hidden xl:inline ml-auto text-[11px] text-text-muted num-mono shrink-0">
            {feed.totalMatchingCount} peristiwa WIB
          </span>
        </div>

        {/* Row 2: Scrollable Single-Line Whale Presets + Flexible Min $ + Critical Signal Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {WHALE_FEED_PRESETS.map((preset) => {
            const active = minNotionalUsd === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectPreset(preset.value)}
                className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] num-mono transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                    : 'bg-surface-input hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
                }`}
              >
                {preset.label}
              </button>
            );
          })}

          <label className="inline-flex items-center gap-1.5 h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full bg-surface-input border border-border-default focus-within:border-accent-brand-border text-[12px] text-text-muted transition-colors shrink-0">
            <span>Min $</span>
            <input
              type="text"
              inputMode="text"
              aria-label="Nominal minimum USD (mendukung 100k, 1m)"
              value={customMinInput}
              onFocus={() => {
                isEditingMinRef.current = true;
              }}
              onBlur={() => {
                isEditingMinRef.current = false;
                setCustomMinInput(formatEditableMinUsd(minNotionalUsd));
              }}
              onChange={(e) => handleCustomMinChange(e.target.value)}
              placeholder="100k"
              className="w-[56px] bg-transparent text-[16px] sm:text-[12px] text-text-primary num-mono focus:outline-none"
            />
          </label>

          <span className="h-4 w-px bg-white/[0.08] mx-0.5 shrink-0" aria-hidden="true" />

          {/* Critical Signal Chip 1: Only Flips */}
          <button
            type="button"
            aria-pressed={flipsOnly}
            onClick={() => {
              const next = !flipsOnly;
              setFlipsOnly(next);
              if (next && (typeFilter === 'SPOT' || typeFilter === 'TRANSFER')) {
                setTypeFilter('PERP');
              }
            }}
            className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              flipsOnly
                ? 'bg-[rgba(167,139,250,0.18)] border-perp-flip/40 text-perp-flip font-semibold'
                : 'bg-surface-input hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Hanya Flip</span>
          </button>

          {/* Critical Signal Chip 2: Mega Whale Scope */}
          {canFilterWhale ? (
            <button
              type="button"
              aria-pressed={whaleOnly}
              onClick={() => setWhaleOnly((prev) => !prev)}
              className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                whaleOnly
                  ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                  : 'bg-surface-input hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
              }`}
            >
              <span>Whale ≥ {whaleLabel}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Table / Stacked Mobile Body */}
      {isLoading && visibleItems.length === 0 ? (
        <div className="p-4 sm:p-5 space-y-2.5" aria-busy="true">
          {[1, 2, 3, 4].map((row) => (
            <SkeletonBlock key={row} className="h-[46px] w-full rounded-[6px]" />
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="px-5 py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-text-body">
            {debouncedQuery
              ? `Tidak ada aktivitas hari ini cocok dengan "${debouncedQuery}"`
              : flipsOnly
                ? 'Belum ada sinyal Flip posisi (Long ↔ Short) yang cocok hari ini'
                : minNotionalUsd > 0
                  ? `Tidak ada aktivitas di atas $${minNotionalUsd.toLocaleString('en-US')} sejak 00:00 WIB`
                  : 'Belum ada aktivitas hari ini (WIB) di cache lokal'}
          </p>
          <p className="text-[11.5px] text-text-muted">
            {debouncedQuery || flipsOnly || whaleOnly
              ? 'Coba longgarkan kata kunci, matikan chip Flip/Whale, atau turunkan batas nominal minimum.'
              : minNotionalUsd > 0
                ? 'Pilih batas lebih rendah (≥ $10K atau $0) untuk melihat transaksi lebih kecil.'
                : 'Sapuan latar belakang sedang mengisi transaksi & transfer terbaru secara bertahap.'}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse">
              <thead>
                <tr className="h-[36px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
                  <th className="pl-5 pr-3 text-left">Jam WIB</th>
                  <th className="px-3 text-left">Wallet</th>
                  <th className="px-3 text-left">Aksi &amp; Aset</th>
                  <th className="px-3 text-right">Nilai USD</th>
                  <th className="pl-3 pr-2 text-right">Detail / PnL</th>
                  <th className="w-[28px] pr-3" aria-label="Buka detail" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {visibleItems.map((item) => {
                  const badgeClass = getActivityBadgeClass(item);
                  return (
                    <tr
                      key={item.id}
                      tabIndex={0}
                      onClick={() => onSelectActivity(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectActivity(item);
                        }
                      }}
                      className="group h-[56px] hover:bg-white/[0.025] focus:bg-white/[0.04] transition-colors cursor-pointer"
                    >
                      <td className="pl-5 pr-3 align-middle text-[11.5px] text-text-muted num-mono whitespace-nowrap">
                        {formatWibTime(item.time).replace(' WIB', '')}
                      </td>

                      <td className="px-3 align-middle">
                        <div className="text-[12.5px] font-semibold text-text-primary truncate max-w-[170px]">
                          {item.walletLabel}
                        </div>
                        <div className="text-[10.5px] text-text-muted num-mono">
                          {shortenAddress(item.walletAddress)}
                        </div>
                      </td>

                      <td className="px-3 align-middle">
                        {item.kind === 'TRANSFER' ? (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase tracking-[0.04em] ${badgeClass}`}
                              >
                                {item.badge}
                              </span>
                              <span className="text-[12.5px] font-semibold text-text-primary">
                                {item.token}
                              </span>
                              {item.counterparty ? (
                                <span className="text-[11px] text-text-muted num-mono">
                                  · {item.direction === 'OUT' ? 'Ke' : 'Dari'}{' '}
                                  {shortenAddress(item.counterparty)}
                                </span>
                              ) : item.deltaType === 'withdraw' ? (
                                <span className="text-[11px] text-text-muted">
                                  · Tujuan L1 tidak tersedia
                                </span>
                              ) : null}
                            </div>

                            {/* Quick Transfer Actions (`B5`): 1-click Pantau / Arkham directly on Feed row */}
                            {item.canMonitorCounterparty && item.counterparty ? (
                              <div className="flex items-center gap-2.5 text-[10.5px]">
                                {onMonitorAddress ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onMonitorAddress(item.counterparty!);
                                    }}
                                    className="inline-flex items-center gap-0.5 font-semibold text-accent-blue hover:underline cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" aria-hidden="true" />
                                    <span>Pantau</span>
                                  </button>
                                ) : null}
                                {item.counterpartyArkhamUrl ? (
                                  <a
                                    href={item.counterpartyArkhamUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-0.5 text-text-secondary hover:text-text-primary"
                                  >
                                    <span>Arkham</span>
                                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                                  </a>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase tracking-[0.04em] ${badgeClass}`}
                            >
                              {item.isFlip ? `⇄ ${item.badge}` : item.badge}
                            </span>
                            <span className="text-[12.5px] font-semibold text-text-primary">
                              {item.displayName}
                            </span>
                            {item.hip3Badge ? (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9.5px] font-semibold">
                                {item.hip3Badge}
                              </span>
                            ) : null}
                            {item.fillCount > 1 ? (
                              <span className="text-[10.5px] text-text-muted num-mono">
                                · {item.fillCount} fills
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>

                      <td className="px-3 text-right align-middle num-mono">
                        <span className="text-[12.5px] font-semibold text-text-primary">
                          {formatUsd(item.notionalUsd, { hideBalances, decimals: 0 })}
                        </span>
                      </td>

                      <td className="pl-3 pr-2 text-right align-middle num-mono">
                        {item.kind === 'TRANSFER' ? (
                          <span className="text-[11.5px] text-text-muted font-sans">
                            {item.isSelfTransfer
                              ? 'Self DEX'
                              : item.direction === 'IN'
                                ? 'Dana Masuk'
                                : 'Dana Keluar'}
                          </span>
                        ) : (
                          <div>
                            <div
                              className={`text-[12px] font-semibold ${
                                item.closedPnlUsd > 1e-6
                                  ? 'text-perp-long'
                                  : item.closedPnlUsd < -1e-6
                                    ? 'text-perp-short'
                                    : 'text-text-muted font-normal'
                              }`}
                            >
                              {Math.abs(item.closedPnlUsd) > 1e-6
                                ? formatCompactUsd(item.closedPnlUsd, {
                                    signed: true,
                                    hideBalances,
                                  })
                                : `@ ${formatPrice(item.avgPx)}`}
                            </div>
                            <div className="text-[10.5px] text-text-muted">
                              {item.feeUsd < -1e-9
                                ? `Rebate +${formatUsd(Math.abs(item.feeUsd), { hideBalances })}`
                                : `Fee -${formatUsd(Math.abs(item.feeUsd), { hideBalances })}`}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="pr-3.5 text-right align-middle">
                        <ChevronRight
                          className="w-3.5 h-3.5 text-text-dim group-hover:text-text-primary inline-block transition-colors"
                          aria-hidden="true"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Rows (< md, zero horizontal overflow) */}
          <div className="md:hidden divide-y divide-white/[0.05]">
            {visibleItems.map((item) => {
              const badgeClass = getActivityBadgeClass(item);
              const showTransferActions =
                item.kind === 'TRANSFER' &&
                item.canMonitorCounterparty &&
                Boolean(item.counterparty);

              return (
                <div
                  key={`mob:${item.id}`}
                  className="px-4 py-3.5 space-y-2 hover:bg-white/[0.025] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectActivity(item)}
                    className="w-full text-left space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase ${badgeClass}`}
                        >
                          {item.kind !== 'TRANSFER' && item.isFlip
                            ? `⇄ ${item.badge}`
                            : item.badge}
                        </span>
                        <span className="text-[12.5px] font-semibold text-text-primary truncate">
                          {item.kind === 'TRANSFER' ? item.token : item.displayName}
                        </span>
                      </div>
                      <span className="text-[12.5px] font-semibold text-text-primary num-mono shrink-0">
                        {formatUsd(item.notionalUsd, { hideBalances, decimals: 0 })}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-text-secondary truncate">
                        {item.walletLabel}{' '}
                        <span className="text-text-muted num-mono">
                          · {formatWibTime(item.time).replace(' WIB', '')}
                        </span>
                      </span>
                      <span className="num-mono shrink-0">
                        {item.kind === 'TRANSFER' ? (
                          <span className="text-text-muted font-sans">
                            {item.isSelfTransfer
                              ? 'Self DEX'
                              : item.direction === 'IN'
                                ? 'Masuk'
                                : 'Keluar'}
                          </span>
                        ) : Math.abs(item.closedPnlUsd) > 1e-6 ? (
                          <span
                            className={`font-semibold ${
                              item.closedPnlUsd > 0 ? 'text-perp-long' : 'text-perp-short'
                            }`}
                          >
                            {formatCompactUsd(item.closedPnlUsd, {
                              signed: true,
                              hideBalances,
                            })}
                          </span>
                        ) : (
                          <span className="text-text-muted">@ {formatPrice(item.avgPx)}</span>
                        )}
                      </span>
                    </div>
                  </button>

                  {showTransferActions && item.kind === 'TRANSFER' && item.counterparty ? (
                    <div className="flex items-center gap-3 pt-0.5 text-[11px]">
                      <span className="text-text-muted num-mono">
                        {item.direction === 'OUT' ? 'Ke' : 'Dari'}{' '}
                        {shortenAddress(item.counterparty, 6, 4)}
                      </span>
                      {onMonitorAddress ? (
                        <button
                          type="button"
                          onClick={() => onMonitorAddress(item.counterparty!)}
                          className="inline-flex items-center gap-1 font-semibold text-accent-blue hover:underline cursor-pointer"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                          <span>Pantau</span>
                        </button>
                      ) : null}
                      {item.counterpartyArkhamUrl ? (
                        <a
                          href={item.counterpartyArkhamUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-text-secondary hover:text-text-primary"
                        >
                          <span>Arkham</span>
                          <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {feed.hasMore ? (
            <div className="py-3.5 border-t border-white/[0.06] flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage((p) => p + 1)}
                className="num-mono"
              >
                Muat lebih banyak ({feed.items.length} / {feed.totalMatchingCount})
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
