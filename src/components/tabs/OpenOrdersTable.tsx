import {
  getFillQuotePriceUsd,
  resolveCoinDisplay,
  type SpotMetaLookup,
} from '../../domain';
import type { OpenOrder } from '../../schemas/hyperliquidApi';
import type { LazyTabState } from '../../hooks/useSingleWalletData';
import { formatPrice, formatSize, formatUsd } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';
import { Button, SkeletonBlock } from '../ui/Primitives';

export type OrderMarketFilter = 'ALL' | 'PERP' | 'SPOT';

interface OpenOrdersTableProps {
  tabState: LazyTabState<OpenOrder[]>;
  filter: OrderMarketFilter;
  spotLookup: SpotMetaLookup | null;
  allMids: Record<string, string>;
  hideBalances: boolean;
  onRetry: () => void;
}

export function OpenOrdersTable({
  tabState,
  filter,
  spotLookup,
  allMids,
  hideBalances,
  onRetry,
}: OpenOrdersTableProps) {
  if (tabState.status === 'loading' || tabState.status === 'idle') {
    return (
      <div className="p-5 space-y-2.5" aria-busy="true">
        {[1, 2, 3].map((row) => (
          <SkeletonBlock key={row} className="h-[44px] w-full rounded-[6px]" />
        ))}
      </div>
    );
  }

  if (tabState.status === 'error') {
    return (
      <div className="px-5 py-10 text-center space-y-3">
        <p className="text-[12.5px] text-[#FCA5A5]">
          {tabState.error ?? 'Gagal memuat daftar Open Orders.'}
        </p>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Coba Lagi
        </Button>
      </div>
    );
  }

  const enriched = tabState.data
    .map((order) => {
      const resolved = resolveCoinDisplay(order.coin, spotLookup ?? undefined);
      const quotePriceUsd = spotLookup
        ? getFillQuotePriceUsd({ coin: order.coin }, spotLookup, allMids)
        : 1;
      const limitPx = Number(order.limitPx) || 0;
      const triggerPx = order.triggerPx ? Number(order.triggerPx) : 0;
      const effectivePx = order.isTrigger && triggerPx > 0 ? triggerPx : limitPx;
      const sz = Number(order.sz) || 0;
      const origSz = Number(order.origSz ?? order.sz) || sz;
      const orderValueUsd = Math.abs(sz) * effectivePx * quotePriceUsd;

      return {
        order,
        resolved,
        isBuy: order.side === 'B',
        effectivePx,
        sz,
        origSz,
        orderValueUsd,
      };
    })
    .filter((item) => {
      if (filter === 'ALL') return true;
      return item.resolved.market === filter;
    });

  if (enriched.length === 0) {
    return (
      <div className="px-5 py-12 text-center space-y-1.5">
        <p className="text-[13px] font-medium text-text-body">
          Tidak ada Open Orders aktif
          {filter !== 'ALL' ? ` untuk filter ${filter}` : ''}
        </p>
        <p className="text-[11.5px] text-text-muted">
          Tidak ditemukan antrean limit order atau trigger TP/SL terbuka saat ini.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse">
          <thead>
            <tr className="h-[36px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
              <th className="pl-5 pr-2 text-left">Market</th>
              <th className="px-2 text-left">Koin</th>
              <th className="px-2 text-left">Arah &amp; Tipe Order</th>
              <th className="px-2 text-right">Limit / Trigger Px</th>
              <th className="px-2 text-right">Size / Orig Size</th>
              <th className="px-2 text-right">Nilai Order</th>
              <th className="pl-2 pr-5 text-right">Waktu (WIB)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {enriched.map(({ order, resolved, isBuy, effectivePx, sz, origSz, orderValueUsd }) => {
              const isSpot = resolved.market === 'SPOT';
              const isOutcome = resolved.market === 'OUTCOME';
              const isReduceOrTpsl = Boolean(
                order.reduceOnly || order.isPositionTpsl || order.isTrigger,
              );

              let marketBadgeClass = 'bg-white/[0.07] text-text-body';
              let sideTitle = isBuy ? 'Limit Long' : 'Limit Short';
              let sideColorClass = isBuy ? 'text-perp-long' : 'text-perp-short';
              let sideSubtitle = `${order.orderType ?? 'Limit'}${order.tif ? ` · ${order.tif}` : ''}`;

              if (isOutcome) {
                marketBadgeClass = 'bg-[rgba(244,114,182,0.13)] text-outcome';
                sideTitle = isBuy ? 'Outcome Buy' : 'Outcome Sell';
                sideColorClass = 'text-outcome';
              } else if (isSpot) {
                if (isBuy) {
                  marketBadgeClass = 'bg-[rgba(56,189,248,0.12)] text-spot-buy';
                  sideTitle = 'Limit Buy';
                  sideColorClass = 'text-spot-buy';
                  sideSubtitle = `Rencana akumulasi${order.tif ? ` · ${order.tif}` : ''}`;
                } else {
                  marketBadgeClass = 'bg-[rgba(229,169,59,0.12)] text-spot-sell';
                  sideTitle = 'Limit Sell';
                  sideColorClass = 'text-spot-sell';
                  sideSubtitle = 'Tembok jual · Distribusi';
                }
              } else if (isReduceOrTpsl) {
                marketBadgeClass = 'bg-white/[0.07] text-text-body';
                sideTitle = order.isPositionTpsl
                  ? 'TP / SL · Reduce-Only'
                  : `${isBuy ? 'Buy' : 'Sell'} · Reduce-Only`;
                sideColorClass = 'text-risk-med';
                sideSubtitle = `${order.orderType ?? 'Trigger'}${
                  order.reduceOnly ? ' · Reduce-Only' : ''
                }`;
              } else if (isBuy) {
                marketBadgeClass = 'bg-[rgba(46,184,114,0.12)] text-perp-long';
              } else {
                marketBadgeClass = 'bg-[rgba(229,83,83,0.12)] text-perp-short';
              }

              return (
                <tr
                  key={`${order.coin}:${order.oid}`}
                  className="h-[54px] hover:bg-white/[0.025] transition-colors"
                >
                  <td className="pl-5 pr-2 align-middle">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase tracking-[0.04em] ${marketBadgeClass}`}
                      >
                        {resolved.market}
                      </span>
                      {resolved.isHip3 ? (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9.5px] font-semibold">
                          HIP-3 · {resolved.dex}
                        </span>
                      ) : null}
                    </div>
                  </td>

                  <td className="px-2 align-middle">
                    <div className="text-[12.5px] font-semibold text-text-primary">
                      {resolved.displayName}
                    </div>
                    <div className="text-[10.5px] text-text-muted">
                      {isSpot
                        ? resolved.pairName ?? order.coin
                        : resolved.isHip3
                          ? order.coin
                          : 'Main Perp'}
                    </div>
                  </td>

                  <td className="px-2 align-middle">
                    <div className={`text-[12.5px] font-semibold ${sideColorClass}`}>
                      {sideTitle}
                    </div>
                    <div className="text-[10.5px] text-text-muted">{sideSubtitle}</div>
                  </td>

                  <td className="px-2 text-right align-middle num-mono text-[12.5px] font-semibold text-text-primary">
                    {order.isTrigger ? `Trigger ${formatPrice(effectivePx)}` : formatPrice(effectivePx)}
                  </td>

                  <td className="px-2 text-right align-middle num-mono text-[12px] text-text-secondary">
                    {hideBalances ? '••••' : `${formatSize(sz)} / ${formatSize(origSz)}`}
                  </td>

                  <td className="px-2 text-right align-middle num-mono text-[12.5px] font-semibold text-text-primary">
                    {formatUsd(orderValueUsd, { hideBalances })}
                  </td>

                  <td className="pl-2 pr-5 text-right align-middle num-mono text-[11.5px] text-text-muted">
                    {formatWibTime(order.timestamp)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Stacked Order Cards (< md) */}
      <div className="md:hidden divide-y divide-white/[0.06]">
        {enriched.map(({ order, resolved, isBuy, effectivePx, sz, origSz, orderValueUsd }) => {
          const isSpot = resolved.market === 'SPOT';
          const isOutcome = resolved.market === 'OUTCOME';
          const isReduceOrTpsl = Boolean(
            order.reduceOnly || order.isPositionTpsl || order.isTrigger,
          );

          let marketBadgeClass = 'bg-white/[0.07] text-text-body';
          let sideTitle = isBuy ? 'Limit Long' : 'Limit Short';
          let sideColorClass = isBuy ? 'text-perp-long' : 'text-perp-short';

          if (isOutcome) {
            marketBadgeClass = 'bg-[rgba(244,114,182,0.13)] text-outcome';
            sideTitle = isBuy ? 'Outcome Buy' : 'Outcome Sell';
            sideColorClass = 'text-outcome';
          } else if (isSpot) {
            marketBadgeClass = isBuy
              ? 'bg-[rgba(56,189,248,0.12)] text-spot-buy'
              : 'bg-[rgba(229,169,59,0.12)] text-spot-sell';
            sideTitle = isBuy ? 'Limit Buy' : 'Limit Sell';
            sideColorClass = isBuy ? 'text-spot-buy' : 'text-spot-sell';
          } else if (isReduceOrTpsl) {
            sideTitle = order.isPositionTpsl
              ? 'TP / SL'
              : `${isBuy ? 'Buy' : 'Sell'} Reduce-Only`;
            sideColorClass = 'text-risk-med';
          } else {
            marketBadgeClass = isBuy
              ? 'bg-[rgba(46,184,114,0.12)] text-perp-long'
              : 'bg-[rgba(229,83,83,0.12)] text-perp-short';
          }

          return (
            <div key={`mob:${order.coin}:${order.oid}`} className="px-4 py-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase ${marketBadgeClass}`}
                    >
                      {resolved.market}
                    </span>
                    <span className="text-[13.5px] font-semibold text-text-primary">
                      {resolved.displayName}
                    </span>
                    {resolved.isHip3 ? (
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9.5px] font-semibold">
                        {resolved.dex}
                      </span>
                    ) : null}
                  </div>
                  <div className={`text-[11.5px] font-semibold ${sideColorClass}`}>
                    {sideTitle}
                  </div>
                </div>

                <div className="text-right num-mono shrink-0">
                  <div className="text-[13px] font-semibold text-text-primary">
                    {formatUsd(orderValueUsd, { hideBalances })}
                  </div>
                  <div className="text-[10.5px] text-text-muted">
                    {formatWibTime(order.timestamp).replace(' WIB', '')} WIB
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] num-mono text-text-secondary">
                <span>
                  {order.isTrigger ? 'Trigger ' : 'Limit '}
                  <strong className="text-text-primary">{formatPrice(effectivePx)}</strong>
                </span>
                <span className="text-text-muted">
                  Size {hideBalances ? '••••' : `${formatSize(sz)} / ${formatSize(origSz)}`}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
