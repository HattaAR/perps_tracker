import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
  DEFAULT_OVERVIEW_FEED_PAGE_SIZE,
  loadUnifiedActivityFeedFromDb,
  type SpotMetaLookup,
  type UnifiedActivityFeedResult,
  type UnifiedActivityFilterType,
  type UnifiedActivityItem,
} from '../../domain';
import {
  trackerDb,
  type TrackerDatabase,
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

interface OverviewUnifiedFeedProps {
  wallets: readonly WatchlistWalletRecord[];
  spotLookup: SpotMetaLookup | null;
  refreshSignal: number;
  excludeMarketMakers: boolean;
  onToggleExcludeMarketMakers: () => void;
  hideBalances: boolean;
  onSelectActivity: (item: UnifiedActivityItem) => void;
  db?: TrackerDatabase;
}

const TYPE_OPTIONS: readonly SegmentedOption<UnifiedActivityFilterType>[] = [
  { value: 'ALL', label: 'Semua' },
  { value: 'PERP', label: 'Perp' },
  { value: 'SPOT', label: 'Spot' },
  { value: 'TRANSFER', label: 'Transfer' },
];

type MinPresetKey = '10000' | '1000' | '0' | 'custom';

const MIN_PRESET_OPTIONS: readonly SegmentedOption<'10000' | '1000' | '0'>[] = [
  { value: '10000', label: '≥ $10K' },
  { value: '1000', label: '≥ $1K' },
  { value: '0', label: '$0' },
];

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
 * Embedded borderless Unified Activity Feed Today (WIB) for Row 3 Tab 1.
 * Loads on-demand via bounded reverse-time Dexie cursor (ZERO `allMids` subscription).
 */
export function OverviewUnifiedFeed({
  wallets,
  spotLookup,
  refreshSignal,
  excludeMarketMakers,
  onToggleExcludeMarketMakers,
  hideBalances,
  onSelectActivity,
  db = trackerDb,
}: OverviewUnifiedFeedProps) {
  const [typeFilter, setTypeFilter] = useState<UnifiedActivityFilterType>('ALL');
  const [minNotionalUsd, setMinNotionalUsd] = useState<number>(
    DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
  );
  const [customMinInput, setCustomMinInput] = useState<string>(
    String(DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState<number>(1);

  const cacheKey = `${typeFilter}:${minNotionalUsd}:${excludeMarketMakers}:${page}:${wallets.length}`;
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
        minNotionalUsd: DEFAULT_OVERVIEW_FEED_MIN_NOTIONAL_USD,
        typeFilter: 'ALL',
        excludeMarketMakers,
        excludedMarketMakerCount: 0,
      },
  );

  useEffect(() => {
    setPage(1);
  }, [typeFilter, minNotionalUsd, excludeMarketMakers]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const currentKey = `${typeFilter}:${minNotionalUsd}:${excludeMarketMakers}:${page}:${wallets.length}`;
    if (lastFeedByDb.get(db)?.key !== currentKey) {
      setIsLoading(true);
    }

    void loadUnifiedActivityFeedFromDb(db, {
      wallets,
      spotLookup,
      typeFilter,
      minNotionalUsd,
      excludeMarketMakers,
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
  }, [db, wallets, spotLookup, typeFilter, minNotionalUsd, excludeMarketMakers, page, refreshSignal]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return feed.items;
    return feed.items.filter((item) => {
      if (
        item.walletLabel.toLowerCase().includes(q) ||
        item.walletAddress.toLowerCase().includes(q) ||
        item.badge.toLowerCase().includes(q)
      ) {
        return true;
      }
      if (item.kind === 'TRANSFER') {
        return (
          item.token.toLowerCase().includes(q) ||
          (item.counterparty?.toLowerCase().includes(q) ?? false)
        );
      }
      return (
        item.displayName.toLowerCase().includes(q) ||
        (item.hip3Badge?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [feed.items, searchQuery]);

  const activePresetKey: MinPresetKey =
    minNotionalUsd === 10_000
      ? '10000'
      : minNotionalUsd === 1_000
        ? '1000'
        : minNotionalUsd === 0
          ? '0'
          : 'custom';

  const handleSelectPresetKey = (key: '10000' | '1000' | '0') => {
    const val = Number(key);
    setMinNotionalUsd(val);
    setCustomMinInput(String(val));
  };

  const handleCustomMinChange = (raw: string) => {
    setCustomMinInput(raw);
    const cleaned = raw.replace(/[^0-9.]/g, '');
    if (cleaned === '') {
      setMinNotionalUsd(0);
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed >= 0) {
      setMinNotionalUsd(parsed);
    }
  };

  return (
    <div aria-label="Feed Aktivitas Terpadu Hari Ini (WIB)">
      {/* Inline Filter Toolbar */}
      <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.06]">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
          <SegmentedControl
            options={TYPE_OPTIONS}
            value={typeFilter}
            onChange={setTypeFilter}
            ariaLabel="Filter tipe aktivitas"
            mode="tabs"
            size="xs"
            className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex"
          />

          <SearchInput
            value={searchQuery}
            onValueChange={setSearchQuery}
            placeholder="Filter koin, wallet..."
            aria-label="Filter aktivitas harian"
            size="xs"
            containerClassName="w-full sm:w-[190px]"
          />

          <span className="hidden xl:inline text-[11px] text-text-muted num-mono">
            {feed.totalMatchingCount} peristiwa WIB
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <SegmentedControl
            options={MIN_PRESET_OPTIONS}
            value={activePresetKey === 'custom' ? ('custom' as '10000') : activePresetKey}
            onChange={handleSelectPresetKey}
            ariaLabel="Preset nominal minimum"
            size="xs"
            accentActive
          />

          <label className="inline-flex items-center gap-1 h-[34px] sm:h-[26px] px-2.5 sm:px-2 rounded-[6px] bg-surface-input border border-border-default focus-within:border-accent-brand-border text-[11.5px] sm:text-[10.5px] text-text-muted transition-colors">
            <span>Min $</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Nominal minimum USD"
              value={customMinInput}
              onChange={(e) => handleCustomMinChange(e.target.value)}
              className="w-[68px] sm:w-[52px] bg-transparent text-[16px] sm:text-[10.5px] text-text-primary num-mono focus:outline-none"
            />
          </label>

          <button
            type="button"
            role="switch"
            aria-checked={excludeMarketMakers}
            onClick={onToggleExcludeMarketMakers}
            className={`h-[34px] sm:h-[26px] px-2.5 sm:px-2 rounded-[6px] border inline-flex items-center gap-1.5 text-[11.5px] sm:text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              excludeMarketMakers
                ? 'bg-surface-elevated border-accent-brand-border text-text-primary'
                : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary'
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full ${
                excludeMarketMakers ? 'bg-accent-brand' : 'bg-text-dim'
              }`}
            />
            <span>Kecualikan MM</span>
          </button>
        </div>
      </div>

      {/* Table / Stacked Mobile Body */}
      {isLoading && feed.items.length === 0 ? (
        <div className="p-4 sm:p-5 space-y-2.5" aria-busy="true">
          {[1, 2, 3, 4].map((row) => (
            <SkeletonBlock key={row} className="h-[46px] w-full rounded-[6px]" />
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="px-5 py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-text-body">
            {searchQuery.trim()
              ? `Tidak ada aktivitas cocok dengan "${searchQuery.trim()}"`
              : minNotionalUsd > 0
                ? `Tidak ada aktivitas di atas $${minNotionalUsd.toLocaleString('en-US')} sejak 00:00 WIB`
                : 'Belum ada aktivitas hari ini (WIB) di cache lokal'}
          </p>
          <p className="text-[11.5px] text-text-muted">
            {searchQuery.trim()
              ? 'Hapus kata kunci untuk melihat seluruh daftar peristiwa.'
              : minNotionalUsd > 0
                ? 'Turunkan filter ke ≥ $1K atau $0 untuk melihat transaksi lebih kecil.'
                : 'Sapuan latar belakang sedang mengisi transaksi & transfer terbaru secara bertahap.'}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse">
              <thead>
                <tr className="h-[36px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
                  <th className="pl-5 pr-3 text-left">Jam WIB</th>
                  <th className="px-3 text-left">Wallet</th>
                  <th className="px-3 text-left">Aksi &amp; Aset</th>
                  <th className="px-3 text-right">Nilai USD</th>
                  <th className="pl-3 pr-5 text-right">Detail / PnL</th>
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
                      className="h-[52px] hover:bg-white/[0.025] focus:bg-white/[0.04] transition-colors cursor-pointer"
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

                      <td className="pl-3 pr-5 text-right align-middle num-mono">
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
              return (
                <button
                  key={`mob:${item.id}`}
                  type="button"
                  onClick={() => onSelectActivity(item)}
                  className="w-full text-left px-4 py-3.5 space-y-1.5 hover:bg-white/[0.025] active:bg-white/[0.045] transition-colors cursor-pointer"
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
