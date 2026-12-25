import { useEffect, useState } from 'react';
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

interface OverviewUnifiedFeedProps {
  wallets: readonly WatchlistWalletRecord[];
  spotLookup: SpotMetaLookup | null;
  /** Bumped subtly (from throttled snapshots) when background sync finishes writing new data. */
  refreshSignal: number;
  excludeMarketMakers: boolean;
  onToggleExcludeMarketMakers: () => void;
  hideBalances: boolean;
  onSelectActivity: (item: UnifiedActivityItem) => void;
  db?: TrackerDatabase;
}

const TYPE_TABS: ReadonlyArray<{ id: UnifiedActivityFilterType; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'PERP', label: 'Perp' },
  { id: 'SPOT', label: 'Spot' },
  { id: 'TRANSFER', label: 'Transfer' },
];

const MIN_NOTIONAL_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 10_000, label: '≥ $10K' },
  { value: 1_000, label: '≥ $1K' },
  { value: 0, label: '$0' },
];

function getActivityBadgeClass(item: UnifiedActivityItem): string {
  if (item.kind === 'TRANSFER') {
    if (item.isSelfTransfer || item.direction === 'INTERNAL') {
      return 'bg-white/[0.06] text-[#94A3B8]';
    }
    if (item.direction === 'IN') {
      return 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]';
    }
    return 'bg-[rgba(244,63,94,0.13)] text-[#F43F5E]';
  }

  if (item.kind === 'OUTCOME') {
    return 'bg-[rgba(244,114,182,0.13)] text-[#F472B6]';
  }
  if (item.isFlip) {
    return 'bg-[rgba(192,132,252,0.13)] text-[#C084FC]';
  }
  if (item.kind === 'SPOT') {
    return item.badge === 'SPOT BUY'
      ? 'bg-[rgba(34,211,238,0.12)] text-[#22D3EE]'
      : 'bg-[rgba(251,146,60,0.12)] text-[#FB923C]';
  }
  if (item.badge.includes('LONG')) {
    return 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]';
  }
  if (item.badge.includes('SHORT')) {
    return 'bg-[rgba(239,68,68,0.12)] text-[#EF4444]';
  }
  return 'bg-white/[0.07] text-[#E5E7EB]';
}

// Lightweight per-db session cache so returning from Detail Wallet -> Overview
// renders the last feed instantly without flashing a loading skeleton while refreshing.
const lastFeedByDb = new WeakMap<
  TrackerDatabase,
  { key: string; result: UnifiedActivityFeedResult }
>();

/**
 * Block 4 of Overview Page:
 * Single unified cross-wallet Activity Feed Today (WIB) combining `fillsToday` (grouped per `oid`)
 * and `ledgerToday`, loaded on-demand via bounded time-indexed Dexie queries (ZERO `allMids`
 * subscription, ZERO full-table `useLiveQuery`).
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

  // Reset pagination whenever filters change
  useEffect(() => {
    setPage(1);
  }, [typeFilter, minNotionalUsd, excludeMarketMakers]);

  // Load feed asynchronously via single bounded reverse-time Dexie cursor + AbortController cleanup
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

  const handleSelectPresetMin = (val: number) => {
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
    <section
      aria-label="Feed Aktivitas Terpadu Hari Ini (WIB)"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-6 py-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[15px] font-semibold text-[#F5F7FA] tracking-[-0.005em]">
            Feed Aktivitas Terpadu
          </h2>
          <span className="text-[11.5px] text-[#6E7785] tabular-nums-strict">
            · Hari Ini (WIB) · {feed.totalMatchingCount} peristiwa
            {feed.excludedMarketMakerCount > 0
              ? ` · ${feed.excludedMarketMakerCount} MM dikecualikan`
              : ''}
          </span>
        </div>

        <span className="text-[11px] text-[#5A6372]">
          Klik baris untuk membuka detail wallet
        </span>
      </div>

      {/* Filter Toolbar (Clean single row, zero chip soup) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.04]">
        {/* Type Segmented Tabs: All | Perp | Spot | Transfer */}
        <div className="flex items-center gap-1" role="tablist" aria-label="Filter tipe aktivitas">
          {TYPE_TABS.map((tab) => {
            const active = typeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTypeFilter(tab.id)}
                className={`h-[28px] px-3 rounded-[7px] text-[11.5px] transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                    : 'text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Right Filters: Nominal Min Presets + Custom Input + Kecualikan MM */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            {MIN_NOTIONAL_PRESETS.map((preset) => {
              const active = minNotionalUsd === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => handleSelectPresetMin(preset.value)}
                  className={`h-[28px] px-2.5 rounded-[7px] text-[11px] tabular-nums-strict transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#161B22] text-[#D4F63D] font-semibold'
                      : 'text-[#6E7785] hover:text-[#E5E7EB]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-1 h-[28px] px-2 rounded-[7px] bg-[#11141A] border border-white/[0.06] text-[11px] text-[#6E7785]">
            <span>Min $</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Nominal minimum USD"
              value={customMinInput}
              onChange={(e) => handleCustomMinChange(e.target.value)}
              className="w-[64px] bg-transparent text-[#F5F7FA] tabular-nums-strict focus:outline-none"
            />
          </label>

          <button
            type="button"
            role="switch"
            aria-checked={excludeMarketMakers}
            onClick={onToggleExcludeMarketMakers}
            className={`h-[28px] px-2.5 rounded-[7px] border inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
              excludeMarketMakers
                ? 'bg-[#161B22] border-[#D4F63D]/30 text-[#F5F7FA]'
                : 'bg-transparent border-white/[0.08] text-[#8B94A3] hover:text-[#F5F7FA]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                excludeMarketMakers ? 'bg-[#D4F63D]' : 'bg-[#5A6372]'
              }`}
            />
            <span>Kecualikan MM</span>
          </button>
        </div>
      </div>

      {/* Feed Rows (Borderless table, >= 52px row height, hairline dividers) */}
      {isLoading && feed.items.length === 0 ? (
        <div className="space-y-2.5 py-4">
          {[1, 2, 3, 4].map((row) => (
            <div
              key={row}
              className="h-[52px] rounded-[8px] bg-[#13171F] animate-pulse"
            />
          ))}
        </div>
      ) : feed.items.length === 0 ? (
        <div className="py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-[#E5E7EB]">
            {minNotionalUsd > 0
              ? `Tidak ada aktivitas di atas $${minNotionalUsd.toLocaleString('en-US')} sejak 00:00 WIB`
              : 'Belum ada aktivitas hari ini (WIB) di cache lokal'}
          </p>
          <p className="text-[11.5px] text-[#5A6372]">
            {minNotionalUsd > 0
              ? 'Turunkan nominal minimum ke $1K atau $0 untuk melihat transaksi lebih kecil.'
              : 'Sapuan latar belakang sedang mengisi transaksi & transfer terbaru secara bertahap.'}
          </p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse">
              <thead>
                <tr className="h-[34px] border-b border-white/[0.04] text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
                  <th className="pr-3 text-left">JAM WIB</th>
                  <th className="px-3 text-left">WALLET</th>
                  <th className="px-3 text-left">AKSI &amp; ASET</th>
                  <th className="px-3 text-right">NILAI USD</th>
                  <th className="pl-3 text-right">DETAIL / PNL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {feed.items.map((item) => {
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
                      className="h-[54px] hover:bg-white/[0.025] focus:bg-white/[0.03] focus:outline-none transition-colors cursor-pointer"
                    >
                      {/* JAM WIB */}
                      <td className="pr-3 align-middle text-[11.5px] text-[#6E7785] tabular-nums-strict whitespace-nowrap">
                        {formatWibTime(item.time).replace(' WIB', '')}
                      </td>

                      {/* WALLET */}
                      <td className="px-3 align-middle">
                        <div className="text-[13px] font-semibold text-[#F5F7FA] truncate max-w-[180px]">
                          {item.walletLabel}
                        </div>
                        <div className="text-[11px] text-[#5A6372] tabular-nums-strict">
                          {shortenAddress(item.walletAddress)}
                        </div>
                      </td>

                      {/* AKSI & ASET */}
                      <td className="px-3 align-middle">
                        {item.kind === 'TRANSFER' ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold tracking-[0.04em] uppercase ${badgeClass}`}
                            >
                              {item.badge}
                            </span>
                            <span className="text-[12.5px] font-semibold text-[#F5F7FA]">
                              {item.token}
                            </span>
                            {item.counterparty ? (
                              <span className="text-[11px] text-[#6E7785] tabular-nums-strict">
                                · {item.direction === 'OUT' ? 'Ke' : 'Dari'}{' '}
                                {shortenAddress(item.counterparty)}
                              </span>
                            ) : item.deltaType === 'withdraw' ? (
                              <span className="text-[11px] text-[#5A6372]">
                                · Tujuan L1 tidak tersedia
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold tracking-[0.04em] uppercase ${badgeClass}`}
                            >
                              {item.isFlip ? `⇄ ${item.badge}` : item.badge}
                            </span>
                            <span className="text-[13px] font-semibold text-[#F5F7FA]">
                              {item.displayName}
                            </span>
                            {item.hip3Badge ? (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(196,181,253,0.12)] text-[#C4B5FD] text-[9.5px] font-semibold">
                                {item.hip3Badge}
                              </span>
                            ) : null}
                            {item.fillCount > 1 ? (
                              <span className="text-[11px] text-[#6E7785] tabular-nums-strict">
                                · {item.fillCount} fills
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>

                      {/* NILAI USD */}
                      <td className="px-3 text-right align-middle tabular-nums-strict">
                        <span className="text-[13px] font-semibold text-[#F5F7FA]">
                          {formatUsd(item.notionalUsd, { hideBalances, decimals: 0 })}
                        </span>
                      </td>

                      {/* DETAIL / PNL */}
                      <td className="pl-3 text-right align-middle tabular-nums-strict">
                        {item.kind === 'TRANSFER' ? (
                          <span className="text-[11.5px] text-[#6E7785]">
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
                                  ? 'text-[#22C55E]'
                                  : item.closedPnlUsd < -1e-6
                                    ? 'text-[#EF4444]'
                                    : 'text-[#6E7785] font-normal'
                              }`}
                            >
                              {Math.abs(item.closedPnlUsd) > 1e-6
                                ? formatCompactUsd(item.closedPnlUsd, {
                                    signed: true,
                                    hideBalances,
                                  })
                                : `@ ${formatPrice(item.avgPx)}`}
                            </div>
                            <div className="text-[10.5px] text-[#5A6372]">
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

          {feed.hasMore ? (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={() => setPage((p) => p + 1)}
                className="h-[34px] px-4 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] text-[12px] font-medium text-[#E5E7EB] transition-colors cursor-pointer tabular-nums-strict"
              >
                Muat lebih banyak ({feed.items.length} / {feed.totalMatchingCount})
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
