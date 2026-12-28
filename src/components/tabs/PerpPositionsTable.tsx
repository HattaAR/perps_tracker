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
  formatUsd,
} from '../../utils/format';
import { formatWibDateTime } from '../../utils/timeWib';
import { StatusBadge } from '../ui/Primitives';

interface PerpPositionsTableProps {
  positions: readonly ParsedPerpPosition[];
  positionOpenMap: Readonly<Record<string, PositionOpenResult>>;
  isOpenTimesLoading: boolean;
  hideBalances: boolean;
}

function getRiskBarSpec(
  risk: ParsedPerpPosition['liquidation']['risk'],
  distancePct: number | null,
) {
  if (risk === 'NONE' || distancePct === null) return null;
  const dangerRatio = Math.max(
    14,
    Math.min(100, Math.round(100 - Math.min(distancePct, 40) * 2.1)),
  );
  if (risk === 'HIGH') {
    return {
      widthPct: Math.max(72, dangerRatio),
      barClass: 'bg-risk-high',
      tone: 'short' as const,
      label: 'High',
    };
  }
  if (risk === 'MED') {
    return {
      widthPct: Math.max(46, Math.min(72, dangerRatio)),
      barClass: 'bg-risk-med',
      tone: 'provisional' as const,
      label: 'Med',
    };
  }
  return {
    widthPct: Math.min(40, Math.max(18, dangerRatio)),
    barClass: 'bg-risk-low',
    tone: 'long' as const,
    label: 'Low',
  };
}

function useLivePositionSnapshot(pos: ParsedPerpPosition) {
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

  return { markPx, positionValueUsd, unrealizedPnlUsd, roePct, liquidation };
}

/**
 * Granular per-coin desktop table row subscribing ONLY to `useLiveMid(pos.coin)` so ticking `ETH`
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
  const { markPx, positionValueUsd, unrealizedPnlUsd, roePct, liquidation } =
    useLivePositionSnapshot(pos);

  const isLong = pos.direction === 'LONG';
  const isPnlPos = unrealizedPnlUsd >= 0;
  const riskSpec = getRiskBarSpec(liquidation.risk, liquidation.distancePct);

  return (
    <tr className="h-[58px] hover:bg-white/[0.025] transition-colors">
      <td className="pl-5 pr-2 align-middle">
        <div className="text-[13px] font-semibold text-text-primary">{pos.ticker}</div>
        {pos.isHip3 ? (
          <span className="mt-0.5 inline-block px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9.5px] font-semibold">
            {pos.hip3Badge}
          </span>
        ) : (
          <div className="text-[10.5px] text-text-muted">Main Perp</div>
        )}
      </td>

      <td className="px-2 align-middle">
        <StatusBadge
          tone={isLong ? 'long' : 'short'}
          className="text-[9.5px] uppercase tracking-[0.04em] px-1.5 py-0 rounded-[4px]"
        >
          {pos.direction}
        </StatusBadge>
        <div className="mt-1 text-[10.5px] text-text-muted num-mono capitalize">
          {pos.leverageValue}x {pos.leverageType}
        </div>
      </td>

      <td className="px-2 text-right align-middle num-mono text-[12.5px] font-semibold text-text-primary">
        {formatUsd(positionValueUsd, { hideBalances, decimals: 0 })}
      </td>

      <td className="px-2 text-right align-middle num-mono text-[12.5px] text-text-secondary">
        {formatPrice(pos.entryPx)}
      </td>

      <td className="px-2 text-right align-middle num-mono text-[12.5px] font-semibold text-text-primary">
        {formatPrice(markPx)}
      </td>

      <td className="px-2 text-right align-middle num-mono text-[12.5px] text-text-body">
        {formatCompactUsd(pos.marginUsedUsd, { hideBalances })}
      </td>

      <td className="pl-4 pr-2 align-middle">
        {riskSpec && liquidation.liquidationPx !== null ? (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[11.5px] num-mono">
              <span className="font-medium text-text-body">
                {formatPrice(liquidation.liquidationPx)}
              </span>
              <span className="text-[10.5px] text-text-muted">
                {liquidation.distanceDisplay}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-[52px] h-[4px] rounded-full bg-surface-elevated overflow-hidden">
                <div
                  className={`h-full rounded-full ${riskSpec.barClass}`}
                  style={{ width: `${riskSpec.widthPct}%` }}
                />
              </div>
              <StatusBadge
                tone={riskSpec.tone}
                className="text-[9px] px-1.5 py-0 rounded-[4px]"
              >
                {riskSpec.label}
              </StatusBadge>
            </div>
          </div>
        ) : (
          <span className="text-[12px] text-text-dim">—</span>
        )}
      </td>

      <td className="px-2 text-right align-middle num-mono">
        <div
          className={`text-[12.5px] font-semibold ${
            isPnlPos ? 'text-perp-long' : 'text-perp-short'
          }`}
        >
          {formatUsd(unrealizedPnlUsd, { signed: true, hideBalances })}
        </div>
        <div className="text-[10.5px] text-text-muted">{formatPct(roePct)} · Est.</div>
      </td>

      <td className="px-2 text-right align-middle num-mono text-[11.5px]">
        {openInfo ? (
          openInfo.status === 'known' && openInfo.openedAt !== null ? (
            <span className="text-text-secondary">{formatWibDateTime(openInfo.openedAt)}</span>
          ) : (
            <span className="italic text-text-dim font-sans">{POSITION_OPEN_UNKNOWN_LABEL}</span>
          )
        ) : isOpenTimesLoading ? (
          <span className="text-text-muted font-sans">Memuat...</span>
        ) : (
          <span className="italic text-text-dim font-sans">{POSITION_OPEN_UNKNOWN_LABEL}</span>
        )}
      </td>

      <td className="pl-2 pr-5 text-right align-middle num-mono text-[11.5px]">
        {openInfo && openInfo.status === 'known' ? (
          <span className="text-text-body">{openInfo.durationDisplay}</span>
        ) : (
          <span className="text-text-dim">—</span>
        )}
      </td>
    </tr>
  );
});

const LivePerpPositionCard = memo(function LivePerpPositionCard({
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
  const { markPx, positionValueUsd, unrealizedPnlUsd, roePct, liquidation } =
    useLivePositionSnapshot(pos);

  const isLong = pos.direction === 'LONG';
  const isPnlPos = unrealizedPnlUsd >= 0;
  const riskSpec = getRiskBarSpec(liquidation.risk, liquidation.distancePct);

  return (
    <div className="px-4 py-3.5 space-y-2.5">
      {/* Row 1: Coin + Direction/Lev | Nilai (USD) + uPnL */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[14px] font-semibold text-text-primary">{pos.ticker}</span>
            <StatusBadge
              tone={isLong ? 'long' : 'short'}
              className="text-[9.5px] uppercase tracking-[0.04em] px-1.5 py-0 rounded-[4px]"
            >
              {pos.direction} {pos.leverageValue}x
            </StatusBadge>
            {pos.isHip3 ? (
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[9.5px] font-semibold">
                {pos.hip3Badge}
              </span>
            ) : null}
          </div>
          <div className="text-[10.5px] text-text-muted capitalize">
            {pos.isHip3 ? 'HIP-3 Perp' : 'Main Perp'} · {pos.leverageType}
          </div>
        </div>

        <div className="text-right num-mono shrink-0">
          <div className="text-[13.5px] font-semibold text-text-primary">
            {formatUsd(positionValueUsd, { hideBalances, decimals: 0 })}
          </div>
          <div
            className={`text-[11.5px] font-semibold ${
              isPnlPos ? 'text-perp-long' : 'text-perp-short'
            }`}
          >
            {formatUsd(unrealizedPnlUsd, { signed: true, hideBalances })} ({formatPct(roePct)})
          </div>
        </div>
      </div>

      {/* Row 2: Separated Entry | Mark | Margin */}
      <div className="grid grid-cols-3 gap-2 rounded-[6px] bg-surface-plot/70 border border-white/[0.05] px-2.5 py-2 num-mono">
        <div className="min-w-0">
          <div className="text-[9.5px] text-text-muted font-sans">Entry</div>
          <div className="text-[11.5px] text-text-secondary truncate">
            {formatPrice(pos.entryPx)}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[9.5px] text-text-muted font-sans">Mark</div>
          <div className="text-[11.5px] font-semibold text-text-primary truncate">
            {formatPrice(markPx)}
          </div>
        </div>
        <div className="min-w-0 text-right">
          <div className="text-[9.5px] text-text-muted font-sans">Margin</div>
          <div className="text-[11.5px] text-text-body truncate">
            {formatCompactUsd(pos.marginUsedUsd, { hideBalances })}
          </div>
        </div>
      </div>

      {/* Row 3: Liquidation Risk | Open Duration */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] num-mono">
        {riskSpec && liquidation.liquidationPx !== null ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-text-muted font-sans">Liq</span>
            <span className="text-text-body font-medium">
              {formatPrice(liquidation.liquidationPx)}
            </span>
            <span className="text-text-muted">{liquidation.distanceDisplay}</span>
            <StatusBadge
              tone={riskSpec.tone}
              className="text-[9px] px-1.5 py-0 rounded-[4px]"
            >
              {riskSpec.label}
            </StatusBadge>
          </div>
        ) : (
          <span className="text-text-dim font-sans">Liq —</span>
        )}

        <span className="text-text-muted text-[10.5px] shrink-0">
          {openInfo && openInfo.status === 'known'
            ? openInfo.durationDisplay
            : isOpenTimesLoading
              ? 'Memuat...'
              : 'Est.'}
        </span>
      </div>
    </div>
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
      <div className="px-5 py-12 text-center space-y-1.5">
        <p className="text-[13px] font-medium text-text-body">
          Belum ada posisi Perp atau HIP-3 aktif
        </p>
        <p className="text-[11.5px] text-text-muted">
          Wallet ini sedang tidak memegang posisi Perpetual terbuka di Main Perp maupun DEX HIP-3.
        </p>
      </div>
    );
  }

  return (
    <>
      {/* Desktop Table (md+) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[980px] border-collapse">
          <thead>
            <tr className="h-[36px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
              <th className="pl-5 pr-2 text-left">Koin</th>
              <th className="px-2 text-left">Arah &amp; Lev</th>
              <th className="px-2 text-right">Nilai (USD)</th>
              <th className="px-2 text-right" title="Harga masuk rata-rata">
                Entry
              </th>
              <th className="px-2 text-right" title="Harga pasar terkini (live)">
                Mark
              </th>
              <th className="px-2 text-right">Margin</th>
              <th className="pl-4 pr-2 text-left">Liq. Price &amp; Risk</th>
              <th className="px-2 text-right">Unrealized PnL</th>
              <th className="px-2 text-right">Dibuka Sejak (WIB)</th>
              <th className="pl-2 pr-5 text-right">Lama</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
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

      {/* Mobile Stacked Cards (< md, zero horizontal overflow at 390px) */}
      <div className="md:hidden divide-y divide-white/[0.06]">
        {positions.map((pos) => (
          <LivePerpPositionCard
            key={`mob:${pos.dex || 'main'}:${pos.coin}`}
            pos={pos}
            openInfo={positionOpenMap[pos.coin]}
            isOpenTimesLoading={isOpenTimesLoading}
            hideBalances={hideBalances}
          />
        ))}
      </div>
    </>
  );
}
