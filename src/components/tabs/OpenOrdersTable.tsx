import {
  getFillQuotePriceUsd,
  resolveCoinDisplay,
  type SpotMetaLookup,
} from '../../domain';
import type { OpenOrder } from '../../schemas/hyperliquidApi';
import type { LazyTabState } from '../../hooks/useSingleWalletData';
import { formatPrice, formatSize, formatUsd } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';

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
      <div className="px-6 py-6 space-y-3">
        {[1, 2, 3].map((row) => (
          <div
            key={row}
            className="h-[46px] flex items-center justify-between gap-4 border-b border-white/[0.04] last:border-b-0"
          >
            <div className="h-4 w-16 rounded skeleton-shimmer" />
            <div className="h-3.5 w-24 rounded skeleton-shimmer" />
            <div className="h-3.5 w-32 rounded skeleton-shimmer" />
            <div className="h-3.5 w-20 rounded skeleton-shimmer" />
            <div className="h-3.5 w-24 rounded skeleton-shimmer" />
          </div>
        ))}
      </div>
    );
  }

  if (tabState.status === 'error') {
    return (
      <div className="px-6 py-10 text-center space-y-3">
        <p className="text-[13px] text-[#FCA5A5]">
          {tabState.error ?? 'Gagal memuat daftar Open Orders.'}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="px-3.5 py-1.5 rounded-[8px] bg-[#161B22] border border-white/[0.08] text-[12px] text-[#F5F7FA] hover:bg-[#1E2530] cursor-pointer"
        >
          Coba Lagi
        </button>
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
      <div className="px-6 py-12 text-center space-y-1.5">
        <p className="text-[13.5px] font-medium text-[#E5E7EB]">
          Tidak ada Open Orders aktif
          {filter !== 'ALL' ? ` untuk filter ${filter}` : ''}
        </p>
        <p className="text-[12px] text-[#5A6372]">
          Tidak ditemukan antrean limit order atau trigger TP/SL terbuka saat ini.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[880px] border-collapse">
        <thead>
          <tr className="h-[40px] border-b border-white/[0.04] text-[10px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
            <th className="pl-6 pr-2 text-left">MARKET</th>
            <th className="px-2 text-left">KOIN</th>
            <th className="px-2 text-left">ARAH &amp; TIPE ORDER</th>
            <th className="px-2 text-right">LIMIT / TRIGGER PX</th>
            <th className="px-2 text-right">SIZE / ORIG SIZE</th>
            <th className="px-2 text-right">NILAI ORDER</th>
            <th className="pl-2 pr-6 text-right">WAKTU (WIB)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {enriched.map(({ order, resolved, isBuy, effectivePx, sz, origSz, orderValueUsd }) => {
            const isSpot = resolved.market === 'SPOT';
            const isOutcome = resolved.market === 'OUTCOME';
            const isReduceOrTpsl = Boolean(order.reduceOnly || order.isPositionTpsl || order.isTrigger);

            let marketBadgeClass = 'bg-white/[0.07] text-[#E5E7EB]';
            let sideTitle = isBuy ? 'Limit Long' : 'Limit Short';
            let sideColorClass = isBuy ? 'text-[#22C55E]' : 'text-[#EF4444]';
            let sideSubtitle = `${order.orderType ?? 'Limit'}${order.tif ? ` · ${order.tif}` : ''}`;

            if (isOutcome) {
              marketBadgeClass = 'bg-[rgba(244,114,182,0.13)] text-[#F472B6]';
              sideTitle = isBuy ? 'Outcome Buy' : 'Outcome Sell';
              sideColorClass = 'text-[#F472B6]';
            } else if (isSpot) {
              if (isBuy) {
                marketBadgeClass = 'bg-[rgba(34,211,238,0.12)] text-[#22D3EE]';
                sideTitle = 'Limit Buy';
                sideColorClass = 'text-[#22D3EE]';
                sideSubtitle = `Rencana akumulasi${order.tif ? ` · ${order.tif}` : ''}`;
              } else {
                marketBadgeClass = 'bg-[rgba(251,146,60,0.12)] text-[#FB923C]';
                sideTitle = 'Limit Sell';
                sideColorClass = 'text-[#FB923C]';
                sideSubtitle = `Tembok jual · Distribusi`;
              }
            } else if (isReduceOrTpsl) {
              marketBadgeClass = 'bg-white/[0.07] text-[#E5E7EB]';
              sideTitle = order.isPositionTpsl
                ? 'TP / SL · Reduce-Only'
                : `${isBuy ? 'Buy' : 'Sell'} · Reduce-Only`;
              sideColorClass = 'text-[#EAB308]';
              sideSubtitle = `${order.orderType ?? 'Trigger'}${
                order.reduceOnly ? ' · Reduce-Only' : ''
              }`;
            } else if (isBuy) {
              marketBadgeClass = 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]';
            } else {
              marketBadgeClass = 'bg-[rgba(239,68,68,0.12)] text-[#EF4444]';
            }

            return (
              <tr
                key={`${order.coin}:${order.oid}`}
                className="h-[56px] hover:bg-white/[0.02] transition-colors"
              >
                {/* MARKET */}
                <td className="pl-6 pr-2 align-middle">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-[5px] text-[10px] font-semibold tracking-[0.04em] ${marketBadgeClass}`}
                    >
                      {resolved.market}
                    </span>
                    {resolved.isHip3 ? (
                      <span className="px-1.5 py-0.5 rounded-[5px] bg-[rgba(167,139,250,0.13)] text-[#C4B5FD] text-[9.5px] font-semibold">
                        HIP-3 · {resolved.dex}
                      </span>
                    ) : null}
                  </div>
                </td>

                {/* KOIN */}
                <td className="px-2 align-middle">
                  <div className="text-[13px] font-semibold text-[#F5F7FA]">
                    {resolved.displayName}
                  </div>
                  <div className="text-[11px] text-[#5A6372]">
                    {isSpot
                      ? resolved.pairName ?? order.coin
                      : resolved.isHip3
                        ? order.coin
                        : 'Main Perp'}
                  </div>
                </td>

                {/* ARAH & TIPE */}
                <td className="px-2 align-middle">
                  <div className={`text-[13px] font-semibold ${sideColorClass}`}>
                    {sideTitle}
                  </div>
                  <div className="text-[11px] text-[#6E7785]">{sideSubtitle}</div>
                </td>

                {/* LIMIT / TRIGGER PX */}
                <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] font-semibold text-[#F5F7FA]">
                  {order.isTrigger ? `⚡ ${formatPrice(effectivePx)}` : formatPrice(effectivePx)}
                </td>

                {/* SIZE / ORIG SIZE */}
                <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] text-[#8B94A3]">
                  {hideBalances ? '••••' : `${formatSize(sz)} / ${formatSize(origSz)}`}
                </td>

                {/* NILAI ORDER */}
                <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] font-semibold text-[#F5F7FA]">
                  {formatUsd(orderValueUsd, { hideBalances })}
                </td>

                {/* WAKTU WIB */}
                <td className="pl-2 pr-6 text-right align-middle tabular-nums-strict text-[12px] text-[#6E7785]">
                  {formatWibTime(order.timestamp)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
