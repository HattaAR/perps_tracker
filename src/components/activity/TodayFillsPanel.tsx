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

function getActionBadgeSpec(group: GroupedOidFill): { label: string; className: string } {
  if (group.market === 'OUTCOME') {
    return {
      label: 'OUTCOME',
      className: 'bg-[rgba(244,114,182,0.13)] text-[#F472B6]',
    };
  }
  if (group.isFlip) {
    return {
      label: `⇄ ${group.displayDir.toUpperCase()}`,
      className: 'bg-[rgba(192,132,252,0.13)] text-[#C084FC]',
    };
  }
  if (group.market === 'SPOT') {
    if (group.displayDir === 'SPOT BUY') {
      return {
        label: 'SPOT BUY',
        className: 'bg-[rgba(34,211,238,0.12)] text-[#22D3EE]',
      };
    }
    return {
      label: 'SPOT SELL',
      className: 'bg-[rgba(251,146,60,0.12)] text-[#FB923C]',
    };
  }

  const upper = group.displayDir.toUpperCase();
  if (upper.includes('LONG')) {
    return {
      label: upper,
      className: 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]',
    };
  }
  if (upper.includes('SHORT')) {
    return {
      label: upper,
      className: 'bg-[rgba(239,68,68,0.12)] text-[#EF4444]',
    };
  }
  return {
    label: upper || 'PERP',
    className: 'bg-white/[0.07] text-[#E5E7EB]',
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
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const groupedFills = useMemo(() => {
    if (!spotLookup) return [];
    const mappedFilter: 'ALL' | MarketKind = marketFilter;
    return groupFillsByOid(todayFills, spotLookup, allMids, {
      walletAddress,
      minNotionalUsd,
      marketFilter: mappedFilter,
      startOfTodayWibMs,
    });
  }, [todayFills, spotLookup, allMids, walletAddress, minNotionalUsd, marketFilter, startOfTodayWibMs]);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const topSpotFlows = netSpotFlow?.byToken.slice(0, 4) ?? [];

  return (
    <section
      aria-label="Transaksi Hari Ini (WIB)"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-6 pt-[22px] pb-4 flex flex-col"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[#F5F7FA]">
            Transaksi Hari Ini
          </h2>
          <span className="text-[11.5px] text-[#5A6372]">· Sejak 00:00 WIB</span>
        </div>
        <span className="text-[11.5px] text-[#6E7785] tabular-nums-strict">
          {groupedFills.length} grup oid · {todayFills.length} fill
        </span>
      </div>

      {/* Controls Row */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {(['ALL', 'PERP', 'SPOT'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setMarketFilter(opt)}
              className={`h-[26px] px-2.5 rounded-[6px] text-[11.5px] transition-colors cursor-pointer ${
                marketFilter === opt
                  ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                  : 'text-[#6E7785] hover:text-[#E5E7EB]'
              }`}
            >
              {opt === 'ALL' ? 'All' : opt === 'PERP' ? 'Perp' : 'Spot'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[#5A6372]">
          <span>Grup per oid ·</span>
          <button
            type="button"
            onClick={() =>
              setMinNotionalUsd((prev) => (prev === 1000 ? 0 : 1000))
            }
            title="Klik untuk beralih antara minimum $1,000 dan $0 (semua)"
            className="h-[26px] px-2.5 rounded-[6px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.07] text-[11px] font-semibold text-[#F5F7FA] transition-colors cursor-pointer tabular-nums-strict"
          >
            {minNotionalUsd > 0 ? `Min $${minNotionalUsd.toLocaleString('en-US')}` : 'Min $0 (Semua)'}
          </button>
        </div>
      </div>

      {/* Borderless Net Spot Flow Strip (Non-Stablecoin) */}
      <div className="mt-3 py-2.5 border-y border-white/[0.04] flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
          NET SPOT FLOW (NON-STABLECOIN)
        </span>
        {topSpotFlows.length > 0 ? (
          <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-semibold tabular-nums-strict">
            {topSpotFlows.map((item) => (
              <span
                key={item.symbol}
                className={
                  item.netFlowUsd >= 0 ? 'text-[#22D3EE]' : 'text-[#FB923C]'
                }
              >
                {item.symbol}{' '}
                {formatCompactUsd(item.netFlowUsd, { signed: true, hideBalances })}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-[11px] text-[#5A6372]">
            Belum ada arus Spot non-stablecoin hari ini
          </span>
        )}
      </div>

      {/* Borderless Grouped Activity Feed */}
      {groupedFills.length === 0 ? (
        <div className="py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-[#E5E7EB]">
            {todayFills.length > 0 && minNotionalUsd > 0
              ? `Tidak ada order di atas $${minNotionalUsd.toLocaleString('en-US')}`
              : 'Belum ada transaksi sejak 00:00 WIB'}
          </p>
          <p className="text-[11.5px] text-[#5A6372]">
            {todayFills.length > 0 && minNotionalUsd > 0
              ? 'Klik tombol Min $1,000 di atas untuk menampilkan semua transaksi ($0).'
              : 'Seluruh eksekusi Perp, HIP-3, Spot, maupun Outcome hari ini akan muncul di sini.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
          <table className="w-full min-w-[580px] border-collapse">
            <thead>
              <tr className="h-[34px] border-b border-white/[0.04] text-[10px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
                <th className="pr-2 text-left">JAM WIB</th>
                <th className="px-2 text-left">KOIN</th>
                <th className="px-2 text-left">AKSI / GRUP OID</th>
                <th className="px-2 text-right">HARGA</th>
                <th className="px-2 text-right">NILAI USD</th>
                <th className="pl-2 text-right">PNL / FEE</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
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
                    <tr className="h-[54px] hover:bg-white/[0.02] transition-colors">
                      {/* JAM WIB */}
                      <td className="pr-2 align-middle text-[11.5px] text-[#6E7785] tabular-nums-strict whitespace-nowrap">
                        {formatWibTime(group.latestTime).replace(' WIB', '')}
                      </td>

                      {/* KOIN */}
                      <td className="px-2 align-middle">
                        <span className="text-[12.5px] font-semibold text-[#F5F7FA]">
                          {group.resolved.displayName}
                        </span>
                      </td>

                      {/* AKSI / GRUP OID */}
                      <td className="px-2 align-middle">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold tracking-[0.04em] ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          {group.resolved.isHip3 ? (
                            <span className="text-[10.5px] text-[#C4B5FD]">
                              · {group.resolved.dex}
                            </span>
                          ) : null}
                          {hasMultiple ? (
                            <button
                              type="button"
                              onClick={() => toggleExpand(group.groupKey)}
                              className="inline-flex items-center gap-0.5 text-[10.5px] text-[#6E7785] hover:text-[#F5F7FA] transition-colors cursor-pointer"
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

                      {/* HARGA */}
                      <td className="px-2 text-right align-middle tabular-nums-strict text-[12px] text-[#8B94A3]">
                        {formatPrice(group.avgPx)}
                      </td>

                      {/* NILAI USD */}
                      <td className="px-2 text-right align-middle tabular-nums-strict text-[12.5px] font-semibold text-[#F5F7FA]">
                        {formatUsd(group.totalNotionalUsd, { hideBalances, decimals: 0 })}
                      </td>

                      {/* PNL / FEE */}
                      <td className="pl-2 text-right align-middle tabular-nums-strict">
                        <div
                          className={`text-[12px] font-semibold ${
                            group.totalClosedPnlUsd > 1e-6
                              ? 'text-[#22C55E]'
                              : group.totalClosedPnlUsd < -1e-6
                                ? 'text-[#EF4444]'
                                : 'text-[#6E7785] font-normal'
                          }`}
                        >
                          {Math.abs(group.totalClosedPnlUsd) > 1e-6
                            ? formatUsd(group.totalClosedPnlUsd, { signed: true, hideBalances })
                            : '$0.00'}
                        </div>
                        <div className="text-[10.5px] text-[#5A6372]">
                          {feeIsRebate ? (
                            <span className="text-[#22C55E]">
                              Rebate +{formatUsd(Math.abs(group.totalFeeUsd), { hideBalances })}
                            </span>
                          ) : (
                            <>Fee -{formatUsd(Math.abs(group.totalFeeUsd), { hideBalances })}</>
                          )}
                          {isNonUsdcFee ? ` (${firstFeeToken})` : ''}
                        </div>
                      </td>
                    </tr>

                    {/* Expanded raw partial fills (subtle bg, zero nested border card) */}
                    {isExpanded && hasMultiple
                      ? group.rawFills.map((sub) => (
                          <tr
                            key={`${sub.raw.coin}:${sub.raw.tid}`}
                            className="h-[38px] bg-[#12151C] text-[11px] text-[#6E7785]"
                          >
                            <td className="pr-2 pl-3 align-middle tabular-nums-strict">
                              {formatWibTime(sub.raw.time).replace(' WIB', '')}
                            </td>
                            <td className="px-2 align-middle text-[#8B94A3]">
                              tid {sub.raw.tid}
                            </td>
                            <td className="px-2 align-middle">
                              {sub.raw.dir} · {formatSize(sub.sz)}
                            </td>
                            <td className="px-2 text-right align-middle tabular-nums-strict">
                              {formatPrice(sub.px)}
                            </td>
                            <td className="px-2 text-right align-middle tabular-nums-strict">
                              {formatUsd(sub.notionalUsd, { hideBalances })}
                            </td>
                            <td className="pl-2 text-right align-middle tabular-nums-strict">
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
          {groupedFills.length > 120 ? (
            <div className="pt-3 text-center text-[11px] text-[#5A6372]">
              Menampilkan 120 dari {groupedFills.length} grup transaksi hari ini.
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
