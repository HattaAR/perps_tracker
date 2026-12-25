import { memo } from 'react';
import {
  calculateLiquidationMetrics,
  POSITION_OPEN_UNKNOWN_LABEL,
  type ParsedPerpPosition,
  type PositionOpenResult,
} from '../../domain';
import { useLiveMid } from '../../store/liveMidsStore';
import {
  formatCompactUsd,
  formatPct,
  formatPrice,
  formatSize,
  formatUsd,
} from '../../utils/format';
import { formatWibDateTime } from '../../utils/timeWib';

interface PerpPositionsTableProps {
  positions: readonly ParsedPerpPosition[];
  positionOpenMap: Readonly<Record<string, PositionOpenResult>>;
  isOpenTimesLoading: boolean;
  hideBalances: boolean;
}

function getRiskBarSpec(risk: ParsedPerpPosition['liquidation']['risk'], distancePct: number | null) {
  if (risk === 'NONE' || distancePct === null) return null;
  const dangerRatio = Math.max(14, Math.min(100, Math.round(100 - Math.min(distancePct, 40) * 2.1)));
  if (risk === 'HIGH') {
    return {
      widthPct: Math.max(72, dangerRatio),
      barColor: '#EF4444',
      textColor: 'text-[#EF4444]',
      pillBg: 'bg-[rgba(239,68,68,0.14)]',
      label: 'High',
    };
  }
  if (risk === 'MED') {
    return {
      widthPct: Math.max(46, Math.min(72, dangerRatio)),
      barColor: '#EAB308',
      textColor: 'text-[#EAB308]',
      pillBg: 'bg-[rgba(234,179,8,0.14)]',
      label: 'Med',
    };
  }
  return {
    widthPct: Math.min(40, Math.max(18, dangerRatio)),
    barColor: '#22C55E',
    textColor: 'text-[#22C55E]',
    pillBg: 'bg-[rgba(34,197,94,0.12)]',
    label: 'Low',
  };
}

/**
 * Granular per-coin row subscribing ONLY to `useLiveMid(pos.coin)` so a tick on `ETH`
 * never re-renders `BTC`, `SOL`, or `PnlChart`.
 */
const LivePerpPositionRow = memo(function LivePerpPositionRow({
  pos,
  openInfo,
  isOpenTimesLoading,
  hideBalances,
}: {
  pos: ParsedPerpPosition;
  openInfo: PositionOpenResult | undefined;
  isOpenTimesLoading: boolean;
  hideBalances: boolean;
}) {
  const rawLiveMid = useLiveMid(pos.coin);
  const parsedLiveMid = rawLiveMid !== undefined ? Number(rawLiveMid) : NaN;
  const hasLiveMid = Number.isFinite(parsedLiveMid) && parsedLiveMid > 0;

  const markPx = hasLiveMid ? parsedLiveMid : pos.markPx;
  const positionValueUsd = hasLiveMid ? pos.absSize * parsedLiveMid : pos.positionValueUsd;
  const unrealizedPnlUsd = hasLiveMid
    ? pos.unrealizedPnlUsd + pos.szi * (parsedLiveMid - pos.snapshotMarkPx)
    : pos.unrealizedPnlUsd;
  const roePct =
    pos.marginUsedUsd > 0 ? (unrealizedPnlUsd / pos.marginUsedUsd) * 100 : pos.roePct;

  const liquidation = hasLiveMid
    ? calculateLiquidationMetrics({
        szi: pos.szi,
        markPx,
        liquidationPxRaw: pos.liquidation.liquidationPx,
      })
    : pos.liquidation;

  const isLong = pos.direction === 'LONG';
  const isPnlPos = unrealizedPnlUsd >= 0;
  const riskSpec = getRiskBarSpec(liquidation.risk, liquidation.distancePct);

  return (
    <tr className="h-[60px] hover:bg-white/[0.02] transition-colors">
      {/* KOIN */}
      <td className="pl-6 pr-2 align-middle">
        <div className="text-[13px] font-semibold text-[#F5F7FA]">{pos.ticker}</div>
        {pos.isHip3 ? (
          <span className="mt-0.5 inline-block px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-[#C4B5FD] text-[9.5px] font-semibold">
            {pos.hip3Badge}
          </span>
        ) : (
          <div className="text-[11px] text-[#5A6372]">Main Perp</div>
        )}
      </td>

      {/* ARAH & LEV */}
      <td className="px-2 align-middle">
        <span
          className={`inline-block px-2 py-0.5 rounded-[4px] text-[10px] font-semibold tracking-[0.04em] ${
            isLong
              ? 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]'
              : 'bg-[rgba(239,68,68,0.12)] text-[#EF4444]'
          }`}
        >
          {pos.direction}
        </span>
        <div className="mt-1 text-[11px] text-[#6E7785] tabular-nums-strict capitalize">
          {pos.leverageValue}x {pos.leverageType}
        </div>
      </td>

      {/* SIZE / NILAI */}
      <td className="px-2 text-right align-middle tabular-nums-strict">
        <div className="text-[13px] font-semibold text-[#F5F7FA]">
          {hideBalances
            ? '••••'
            : `${pos.szi < 0 ? '-' : ''}${formatSize(pos.absSize)} ${pos.ticker}`}
        </div>
        <div className="text-[11px] text-[#6E7785]">
          {formatUsd(positionValueUsd, { hideBalances, decimals: 0 })}
        </div>
      </td>

      {/* ENTRY / MARK */}
      <td className="px-2 text-right align-middle tabular-nums-strict">
        <div className="text-[11.5px] text-[#6E7785]">{formatPrice(pos.entryPx)}</div>
        <div className="text-[13px] font-semibold text-[#F5F7FA]">{formatPrice(markPx)}</div>
      </td>

      {/* MARGIN */}
      <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] text-[#E5E7EB]">
        {formatCompactUsd(pos.marginUsedUsd, { hideBalances })}
      </td>

      {/* LIQ. PRICE & RISK */}
      <td className="pl-5 pr-2 align-middle">
        {riskSpec && liquidation.liquidationPx !== null ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-[12px] tabular-nums-strict">
              <span className="font-medium text-[#E5E7EB]">
                {formatPrice(liquidation.liquidationPx)}
              </span>
              <span className="text-[11px] text-[#6E7785]">{liquidation.distanceDisplay}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-[56px] h-[4px] rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${riskSpec.widthPct}%`,
                    backgroundColor: riskSpec.barColor,
                  }}
                />
              </div>
              <span
                className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold ${riskSpec.pillBg} ${riskSpec.textColor}`}
              >
                {riskSpec.label}
              </span>
            </div>
          </div>
        ) : (
          <span className="text-[12px] text-[#5A6372]">— · —</span>
        )}
      </td>

      {/* UNREALIZED PNL */}
      <td className="px-2 text-right align-middle tabular-nums-strict">
        <div
          className={`text-[13px] font-semibold ${
            isPnlPos ? 'text-[#22C55E]' : 'text-[#EF4444]'
          }`}
        >
          {formatUsd(unrealizedPnlUsd, { signed: true, hideBalances })}
        </div>
        <div className="text-[11px] text-[#6E7785]">{formatPct(roePct)} · Est.</div>
      </td>

      {/* DIBUKA SEJAK (WIB) */}
      <td className="px-2 text-right align-middle tabular-nums-strict text-[12px]">
        {openInfo ? (
          openInfo.status === 'known' && openInfo.openedAt !== null ? (
            <span className="text-[#8B94A3]">{formatWibDateTime(openInfo.openedAt)}</span>
          ) : (
            <span className="italic text-[#5A6372]">{POSITION_OPEN_UNKNOWN_LABEL}</span>
          )
        ) : isOpenTimesLoading ? (
          <span className="text-[#5A6372]">Memuat...</span>
        ) : (
          <span className="italic text-[#5A6372]">{POSITION_OPEN_UNKNOWN_LABEL}</span>
        )}
      </td>

      {/* LAMA POSISI */}
      <td className="pl-2 pr-6 text-right align-middle tabular-nums-strict text-[12px]">
        {openInfo && openInfo.status === 'known' ? (
          <span className="text-[#E5E7EB]">{openInfo.durationDisplay}</span>
        ) : (
          <span className="text-[#5A6372]">—</span>
        )}
      </td>
    </tr>
  );
});

export function PerpPositionsTable({
  positions,
  positionOpenMap,
  isOpenTimesLoading,
  hideBalances,
}: PerpPositionsTableProps) {
  if (positions.length === 0) {
    return (
      <div className="px-6 py-12 text-center space-y-1.5">
        <p className="text-[13.5px] font-medium text-[#E5E7EB]">
          Belum ada posisi Perp atau HIP-3 aktif
        </p>
        <p className="text-[12px] text-[#5A6372]">
          Wallet ini sedang tidak memegang posisi Perpetual terbuka di Main Perp maupun DEX HIP-3.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[980px] border-collapse">
        <thead>
          <tr className="h-[40px] border-b border-white/[0.04] text-[10px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
            <th className="pl-6 pr-2 text-left">KOIN</th>
            <th className="px-2 text-left">ARAH &amp; LEV</th>
            <th className="px-2 text-right">SIZE / NILAI</th>
            <th className="px-2 text-right">ENTRY / MARK</th>
            <th className="px-2 text-right">MARGIN</th>
            <th className="pl-5 pr-2 text-left">LIQ. PRICE &amp; RISK</th>
            <th className="px-2 text-right">UNREALIZED PNL</th>
            <th className="px-2 text-right">DIBUKA SEJAK (WIB)</th>
            <th className="pl-2 pr-6 text-right">LAMA</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {positions.map((pos) => (
            <LivePerpPositionRow
              key={`${pos.dex || 'main'}:${pos.coin}`}
              pos={pos}
              openInfo={positionOpenMap[pos.coin]}
              isOpenTimesLoading={isOpenTimesLoading}
              hideBalances={hideBalances}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
