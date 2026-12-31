import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  DEFAULT_MIN_NOTIONAL_USD,
  groupFillsByOid,
  type GroupedOidFill,
  type MarketKind,
  type NetSpotFlowSummary,
  type SequencedFill,
  type SpotMetaLookup,
} from '../../domain';
import {
  formatCompactUsd,
  formatPrice,
  formatSize,
  formatUsd,
} from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';
import { SearchInput, SegmentedControl, type SegmentedOption } from '../ui/Primitives';

type FillFilterTab = 'ALL' | 'PERP' | 'SPOT';

interface TodayFillsPanelProps {
  walletAddress: string;
  todayFills: readonly SequencedFill[];
  spotLookup: SpotMetaLookup | null;
  allMids: Record<string, string>;
  startOfTodayWibMs: number;
  netSpotFlow: NetSpotFlowSummary | null;
  hideBalances: boolean;
}

const MARKET_OPTIONS: readonly SegmentedOption<FillFilterTab>[] = [
  { value: 'ALL', label: 'Semua' },
  { value: 'PERP', label: 'Perp' },
  { value: 'SPOT', label: 'Spot' },
];

const FILL_MIN_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: '$0' },
  { value: 1_000, label: '$1K' },
  { value: 10_000, label: '$10K' },
  { value: 50_000, label: '$50K' },
  { value: 100_000, label: '$100K' },
];

function getActionBadgeSpec(group: GroupedOidFill): { label: string; className: string } {
  if (group.market === 'OUTCOME') {
    return {
      label: 'OUTCOME',
      className: 'bg-[rgba(244,114,182,0.13)] text-outcome',
    };
  }
  if (group.isFlip) {
    return {
      label: `⇄ ${group.displayDir.toUpperCase()}`,
      className: 'bg-[rgba(192,132,252,0.13)] text-perp-flip',
    };
  }
  if (group.market === 'SPOT') {
    if (group.displayDir === 'SPOT BUY') {
      return {
        label: 'SPOT BUY',
        className: 'bg-[rgba(56,189,248,0.12)] text-spot-buy',
      };
    }
    return {
      label: 'SPOT SELL',
      className: 'bg-[rgba(229,169,59,0.12)] text-spot-sell',
    };
  }

  const upper = group.displayDir.toUpperCase();
  if (upper.includes('LONG')) {
    return {
      label: upper,
      className: 'bg-[rgba(46,184,114,0.12)] text-perp-long',
    };
  }
  if (upper.includes('SHORT')) {
    return {
      label: upper,
      className: 'bg-[rgba(229,83,83,0.12)] text-perp-short',
    };
  }
  return {
    label: upper || 'PERP',
    className: 'bg-white/[0.07] text-text-body',
  };
}

export function TodayFillsPanel({
  walletAddress,
  todayFills,
  spotLookup,
  allMids,
  startOfTodayWibMs,
  netSpotFlow,
  hideBalances,
}: TodayFillsPanelProps) {
  const [marketFilter, setMarketFilter] = useState<FillFilterTab>('ALL');
  const [minNotionalUsd, setMinNotionalUsd] = useState<number>(DEFAULT_MIN_NOTIONAL_USD);
  const [coinQuery, setCoinQuery] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const groupedFills = useMemo(() => {
    if (!spotLookup) return [];
    const mappedFilter: 'ALL' | MarketKind = marketFilter;
    const base = groupFillsByOid(todayFills, spotLookup, allMids, {
      walletAddress,
      minNotionalUsd,
      marketFilter: mappedFilter,
      startOfTodayWibMs,
    });
    const q = coinQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (g) =>
        g.resolved.displayName.toLowerCase().includes(q) ||
        g.coin.toLowerCase().includes(q) ||
        (g.resolved.dex?.toLowerCase().includes(q) ?? false) ||
        g.displayDir.toLowerCase().includes(q),
    );
  }, [
    todayFills,
    spotLookup,
    allMids,
    walletAddress,
    minNotionalUsd,
    marketFilter,
    startOfTodayWibMs,
    coinQuery,
  ]);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const topSpotFlows = netSpotFlow?.byToken.slice(0, 4) ?? [];

  return (
    <section aria-label="Transaksi Hari Ini (WIB)" className="flex flex-col min-w-0">
      {/* Inline Sub-Header with Coin Search & Whale-Friendly Min Presets (`F6`) */}
      <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-text-primary">Transaksi (Fills)</h3>
            <span className="text-[11px] text-text-muted num-mono">
              · {groupedFills.length} grup ({todayFills.length} fill)
            </span>
          </div>

          <SegmentedControl
            options={MARKET_OPTIONS}
            value={marketFilter}
            onChange={setMarketFilter}
            ariaLabel="Filter market transaksi"
            size="xs"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <SearchInput
            value={coinQuery}
            onValueChange={setCoinQuery}
            placeholder="Cari koin (BTC, HYPE)…"
            aria-label="Filter transaksi berdasarkan koin"
            size="xs"
            containerClassName="w-full sm:w-[190px]"
          />

          <div
            role="group"
            aria-label="Filter nominal minimum transaksi"
            className="flex items-center gap-1 overflow-x-auto no-scrollbar sm:ml-auto"
          >
            <span className="text-[10.5px] text-text-muted shrink-0 mr-0.5">Min:</span>
            {FILL_MIN_PRESETS.map((preset) => {
              const active = minNotionalUsd === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMinNotionalUsd(preset.value)}
                  className={`h-[36px] sm:h-[26px] px-3 sm:px-2.5 rounded-full border text-[11.5px] sm:text-[11px] num-mono transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-surface-elevated border-white/[0.18] text-text-primary font-semibold'
                      : 'bg-surface-input border-border-default text-text-muted hover:text-text-primary'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Net Spot Flow Strip */}
      <div className="px-4 sm:px-5 py-2 border-b border-white/[0.06] bg-surface-plot/50 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
        <span className="font-medium text-text-muted uppercase tracking-[0.04em]">
          Net Spot Flow (Non-Stablecoin)
        </span>
        {topSpotFlows.length > 0 ? (
          <div className="flex flex-wrap items-center gap-3 font-semibold num-mono">
            {topSpotFlows.map((item) => (
              <span
                key={item.symbol}
                className={item.netFlowUsd >= 0 ? 'text-spot-buy' : 'text-spot-sell'}
              >
                {item.symbol}{' '}
                {formatCompactUsd(item.netFlowUsd, { signed: true, hideBalances })}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-text-dim">Belum ada arus Spot non-stablecoin hari ini</span>
        )}
      </div>

      {groupedFills.length === 0 ? (
        <div className="px-5 py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-text-body">
            {coinQuery.trim()
              ? `Tidak ada transaksi cocok dengan "${coinQuery.trim()}"`
              : todayFills.length > 0 && minNotionalUsd > 0
                ? `Tidak ada order di atas $${minNotionalUsd.toLocaleString('en-US')}`
                : 'Belum ada transaksi sejak 00:00 WIB'}
          </p>
          <p className="text-[11.5px] text-text-muted">
            {coinQuery.trim()
              ? 'Hapus kata kunci koin atau turunkan batas nominal minimum.'
              : todayFills.length > 0 && minNotionalUsd > 0
                ? 'Pilih batas nominal lebih rendah ($0 atau $1K) di atas untuk melihat order lebih kecil.'
                : 'Seluruh eksekusi Perp, HIP-3, Spot, maupun Outcome hari ini tampil di sini.'}
          </p>
        </div>
      ) : (
        <>
          <div className="hidden md:block overflow-x-auto max-h-[480px] overflow-y-auto">
            <table className="w-full min-w-[540px] border-collapse">
              <thead>
                <tr className="h-[34px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
                  <th className="pl-4 sm:pl-5 pr-2 text-left">Jam WIB</th>
                  <th className="px-2 text-left">Koin</th>
                  <th className="px-2 text-left">Aksi / Grup OID</th>
                  <th className="px-2 text-right">Harga</th>
                  <th className="px-2 text-right">Nilai USD</th>
                  <th className="pl-2 pr-4 sm:pr-5 text-right">PnL / Fee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {groupedFills.slice(0, 120).map((group) => {
                  const badge = getActionBadgeSpec(group);
                  const isExpanded = Boolean(expandedKeys[group.groupKey]);
                  const hasMultiple = group.fillCount > 1;
                  const firstFeeToken = group.rawFills[0]?.raw.feeToken;
                  const isNonUsdcFee =
                    Boolean(firstFeeToken) && firstFeeToken!.toUpperCase() !== 'USDC';
                  const feeIsRebate = group.totalFeeUsd < -1e-9;

                  return (
                    <Fragment key={group.groupKey}>
                      <tr className="h-[52px] hover:bg-white/[0.025] transition-colors">
                        <td className="pl-4 sm:pl-5 pr-2 align-middle text-[11px] text-text-muted num-mono whitespace-nowrap">
                          {formatWibTime(group.latestTime).replace(' WIB', '')}
                        </td>

                        <td className="px-2 align-middle">
                          <span className="text-[12.5px] font-semibold text-text-primary">
                            {group.resolved.displayName}
                          </span>
                        </td>

                        <td className="px-2 align-middle">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold tracking-[0.03em] ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {group.resolved.isHip3 ? (
                              <span className="text-[10px] text-hip3">· {group.resolved.dex}</span>
                            ) : null}
                            {hasMultiple ? (
                              <button
                                type="button"
                                onClick={() => toggleExpand(group.groupKey)}
                                className="inline-flex items-center gap-0.5 text-[10.5px] text-text-muted hover:text-text-primary transition-colors cursor-pointer num-mono"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-3 h-3" />
                                ) : (
                                  <ChevronRight className="w-3 h-3" />
                                )}
                                <span>{group.fillCount} fills</span>
                              </button>
                            ) : null}
                          </div>
                        </td>

                        <td className="px-2 text-right align-middle num-mono text-[11.5px] text-text-secondary">
                          {formatPrice(group.avgPx)}
                        </td>

                        <td className="px-2 text-right align-middle num-mono text-[12px] font-semibold text-text-primary">
                          {formatUsd(group.totalNotionalUsd, { hideBalances, decimals: 0 })}
                        </td>

                        <td className="pl-2 pr-4 sm:pr-5 text-right align-middle num-mono">
                          <div
                            className={`text-[11.5px] font-semibold ${
                              group.totalClosedPnlUsd > 1e-6
                                ? 'text-perp-long'
                                : group.totalClosedPnlUsd < -1e-6
                                  ? 'text-perp-short'
                                  : 'text-text-muted font-normal'
                            }`}
                          >
                            {Math.abs(group.totalClosedPnlUsd) > 1e-6
                              ? formatUsd(group.totalClosedPnlUsd, { signed: true, hideBalances })
                              : '$0.00'}
                          </div>
                          <div className="text-[10px] text-text-muted">
                            {feeIsRebate ? (
                              <span className="text-perp-long">
                                Rebate +{formatUsd(Math.abs(group.totalFeeUsd), { hideBalances })}
                              </span>
                            ) : (
                              <>Fee -{formatUsd(Math.abs(group.totalFeeUsd), { hideBalances })}</>
                            )}
                            {isNonUsdcFee ? ` (${firstFeeToken})` : ''}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && hasMultiple
                        ? group.rawFills.map((sub) => (
                            <tr
                              key={`${sub.raw.coin}:${sub.raw.tid}`}
                              className="h-[36px] bg-surface-expand text-[10.5px] text-text-muted"
                            >
                              <td className="pl-6 pr-2 align-middle num-mono">
                                {formatWibTime(sub.raw.time).replace(' WIB', '')}
                              </td>
                              <td className="px-2 align-middle text-text-secondary num-mono">
                                tid {sub.raw.tid}
                              </td>
                              <td className="px-2 align-middle">
                                {sub.raw.dir} · {formatSize(sub.sz)}
                              </td>
                              <td className="px-2 text-right align-middle num-mono">
                                {formatPrice(sub.px)}
                              </td>
                              <td className="px-2 text-right align-middle num-mono">
                                {formatUsd(sub.notionalUsd, { hideBalances })}
                              </td>
                              <td className="pl-2 pr-4 sm:pr-5 text-right align-middle num-mono">
                                Fee {sub.feeUsd < 0 ? '+' : '-'}
                                {formatUsd(Math.abs(sub.feeUsd), { hideBalances })}
                              </td>
                            </tr>
                          ))
                        : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Fill Cards (< md) */}
          <div className="md:hidden divide-y divide-white/[0.06] max-h-[520px] overflow-y-auto">
            {groupedFills.slice(0, 120).map((group) => {
              const badge = getActionBadgeSpec(group);
              const isExpanded = Boolean(expandedKeys[group.groupKey]);
              const hasMultiple = group.fillCount > 1;
              const feeIsRebate = group.totalFeeUsd < -1e-9;

              return (
                <div key={`mob:${group.groupKey}`} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold tracking-[0.03em] ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-[13px] font-semibold text-text-primary">
                        {group.resolved.displayName}
                      </span>
                      {group.resolved.isHip3 ? (
                        <span className="text-[10px] text-hip3">{group.resolved.dex}</span>
                      ) : null}
                    </div>
                    <span className="text-[13px] font-semibold text-text-primary num-mono shrink-0">
                      {formatUsd(group.totalNotionalUsd, { hideBalances, decimals: 0 })}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] num-mono">
                    <span className="text-text-muted">
                      {formatWibTime(group.latestTime).replace(' WIB', '')} · @{' '}
                      {formatPrice(group.avgPx)}
                    </span>
                    <span
                      className={
                        group.totalClosedPnlUsd > 1e-6
                          ? 'text-perp-long font-semibold'
                          : group.totalClosedPnlUsd < -1e-6
                            ? 'text-perp-short font-semibold'
                            : 'text-text-muted'
                      }
                    >
                      {Math.abs(group.totalClosedPnlUsd) > 1e-6
                        ? formatUsd(group.totalClosedPnlUsd, { signed: true, hideBalances })
                        : feeIsRebate
                          ? `+${formatUsd(Math.abs(group.totalFeeUsd), { hideBalances })}`
                          : `-${formatUsd(Math.abs(group.totalFeeUsd), { hideBalances })}`}
                    </span>
                  </div>

                  {hasMultiple ? (
                    <button
                      type="button"
                      onClick={() => toggleExpand(group.groupKey)}
                      className="inline-flex items-center gap-1 py-1 text-[11px] font-medium text-text-secondary hover:text-text-primary cursor-pointer num-mono"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>{group.fillCount} partial fills</span>
                    </button>
                  ) : null}

                  {isExpanded && hasMultiple ? (
                    <div className="mt-1 rounded-[6px] bg-surface-expand border border-white/[0.06] divide-y divide-white/[0.05]">
                      {group.rawFills.map((sub) => (
                        <div
                          key={`mobsub:${sub.raw.coin}:${sub.raw.tid}`}
                          className="px-2.5 py-2 flex items-center justify-between gap-2 text-[10.5px] text-text-muted num-mono"
                        >
                          <div className="min-w-0 truncate">
                            {formatWibTime(sub.raw.time).replace(' WIB', '')} · {formatSize(sub.sz)}{' '}
                            @ {formatPrice(sub.px)}
                          </div>
                          <span className="shrink-0 text-text-body">
                            {formatUsd(sub.notionalUsd, { hideBalances })}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {groupedFills.length > 120 ? (
            <div className="py-2.5 text-center text-[11px] text-text-muted border-t border-white/[0.05]">
              Menampilkan 120 dari {groupedFills.length} grup transaksi hari ini.
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
