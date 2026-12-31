import { memo, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ShieldAlert } from 'lucide-react';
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

type PerpSortKey = 'value' | 'upnl' | 'liqRisk' | 'margin';
type PerpSortDir = 'desc' | 'asc';

interface PerpPositionsTableProps {
  positions: readonly ParsedPerpPosition[];
  positionOpenMap: Readonly<Record<string, PositionOpenResult>>;
  isOpenTimesLoading: boolean;
  hideBalances: boolean;
}

const MOBILE_SORT_OPTIONS: ReadonlyArray<{ key: PerpSortKey; label: string }> = [
  { key: 'value', label: 'Nilai' },
  { key: 'upnl', label: 'uPnL' },
  { key: 'liqRisk', label: 'Risiko Liq' },
  { key: 'margin', label: 'Margin' },
];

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
 * never re-renders `BTC`, `SOL`, or `PnlChart`. Includes subtle `Funding sinceOpen` sub-line (`B2`).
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
  const fundingUsd = pos.fundingSinceOpenUsd;
  const hasFunding =
    fundingUsd !== null && fundingUsd !== undefined && Math.abs(fundingUsd) >= 1;

  return (
    <tr className="h-[62px] hover:bg-white/[0.025] transition-colors">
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
        {hasFunding ? (
          <div
            title="Akumulasi funding bersih sejak posisi dibuka (+ diterima, - dibayar)"
            className={`text-[10px] ${
              fundingUsd > 0 ? 'text-perp-long/85' : 'text-perp-short/85'
            }`}
          >
            Fund {formatCompactUsd(fundingUsd, { signed: true, hideBalances })}
          </div>
        ) : null}
      </td>

      <td className="px-2 text-right align-middle num-mono text-[11.5px]">
        {openInfo ? (
          openInfo.status === 'known' && openInfo.openedAt !== null ? (
            <span className="text-text-secondary">{formatWibDateTime(openInfo.openedAt)}</span>
          ) : (
            <span className="italic text-text-dim font-sans">{POSITION_OPEN_UNKNOWN_LABEL}</span>
          )
        ) : isOpenTimesLoading ? (
          <span className="text-text-muted font-sans">Memuat…</span>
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
  const fundingUsd = pos.fundingSinceOpenUsd;
  const hasFunding =
    fundingUsd !== null && fundingUsd !== undefined && Math.abs(fundingUsd) >= 1;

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

      {/* Row 3: Liquidation Risk | Funding & Open Duration */}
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

        <div className="flex items-center gap-2 text-[10.5px] shrink-0">
          {hasFunding ? (
            <span
              className={
                fundingUsd > 0 ? 'text-perp-long/90' : 'text-perp-short/90'
              }
            >
              Fund {formatCompactUsd(fundingUsd, { signed: true, hideBalances })}
            </span>
          ) : null}
          <span className="text-text-muted">
            {openInfo && openInfo.status === 'known'
              ? openInfo.durationDisplay
              : isOpenTimesLoading
                ? 'Memuat…'
                : 'Est.'}
          </span>
        </div>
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
  const [sortBy, setSortBy] = useState<PerpSortKey>('value');
  const [sortDir, setSortDir] = useState<PerpSortDir>('desc');

  const highRiskCount = useMemo(
    () => positions.filter((p) => p.liquidation.risk === 'HIGH').length,
    [positions],
  );

  const sortedPositions = useMemo(() => {
    const copy = [...positions];
    const mult = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      if (sortBy === 'liqRisk') {
        const dA = a.liquidation.distancePct ?? Number.POSITIVE_INFINITY;
        const dB = b.liquidation.distancePct ?? Number.POSITIVE_INFINITY;
        if (dA !== dB) return (dA - dB) * mult;
        return b.positionValueUsd - a.positionValueUsd;
      }
      if (sortBy === 'upnl') {
        if (a.unrealizedPnlUsd !== b.unrealizedPnlUsd) {
          return (a.unrealizedPnlUsd - b.unrealizedPnlUsd) * mult;
        }
        return b.positionValueUsd - a.positionValueUsd;
      }
      if (sortBy === 'margin') {
        if (a.marginUsedUsd !== b.marginUsedUsd) {
          return (a.marginUsedUsd - b.marginUsedUsd) * mult;
        }
        return b.positionValueUsd - a.positionValueUsd;
      }
      return (a.positionValueUsd - b.positionValueUsd) * mult;
    });
    return copy;
  }, [positions, sortBy, sortDir]);

  const handleSort = (key: PerpSortKey) => {
    if (sortBy === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      // Liquidation risk defaults to ascending (nearest to liquidation first!)
      setSortDir(key === 'liqRisk' ? 'asc' : 'desc');
    }
  };

  const renderSortArrow = (key: PerpSortKey) => {
    if (sortBy !== key) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-accent-blue shrink-0" aria-hidden="true" />
    ) : (
      <ArrowUp className="w-3 h-3 text-accent-blue shrink-0" aria-hidden="true" />
    );
  };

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
      {/* High Liquidation Risk Quick-Sort Banner (replaces redundant separate Risk tab!) */}
      {highRiskCount > 0 ? (
        <div className="px-4 sm:px-5 py-2 bg-[#1D1214] border-b border-perp-short/25 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="inline-flex items-center gap-1.5 text-[#FECACA] font-medium">
            <ShieldAlert className="w-3.5 h-3.5 text-perp-short shrink-0" aria-hidden="true" />
            <span>
              <strong className="num-mono">{highRiskCount}</strong> posisi mendekati harga likuidasi
              (&lt;5%)
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setSortBy('liqRisk');
              setSortDir('asc');
            }}
            className="text-[11px] font-semibold text-perp-short hover:underline cursor-pointer"
          >
            Urutkan jarak terdekat
          </button>
        </div>
      ) : null}

      {/* Desktop Sortable Table (md+) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[980px] border-collapse">
          <thead>
            <tr className="h-[36px] bg-surface-plot/70 border-b border-white/[0.06] text-[10.5px] font-medium text-text-muted">
              <th className="pl-5 pr-2 text-left">Koin</th>
              <th className="px-2 text-left">Arah &amp; Lev</th>
              <th className="px-2 text-right">
                <button
                  type="button"
                  onClick={() => handleSort('value')}
                  className={`inline-flex items-center justify-end gap-1 cursor-pointer transition-colors ${
                    sortBy === 'value' ? 'text-text-primary font-semibold' : 'hover:text-text-primary'
                  }`}
                >
                  <span>Nilai (USD)</span>
                  {renderSortArrow('value')}
                </button>
              </th>
              <th className="px-2 text-right" title="Harga masuk rata-rata">
                Entry
              </th>
              <th className="px-2 text-right" title="Harga pasar terkini (live)">
                Mark
              </th>
              <th className="px-2 text-right">
                <button
                  type="button"
                  onClick={() => handleSort('margin')}
                  className={`inline-flex items-center justify-end gap-1 cursor-pointer transition-colors ${
                    sortBy === 'margin' ? 'text-text-primary font-semibold' : 'hover:text-text-primary'
                  }`}
                >
                  <span>Margin</span>
                  {renderSortArrow('margin')}
                </button>
              </th>
              <th className="pl-4 pr-2 text-left">
                <button
                  type="button"
                  onClick={() => handleSort('liqRisk')}
                  className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    sortBy === 'liqRisk' ? 'text-text-primary font-semibold' : 'hover:text-text-primary'
                  }`}
                >
                  <span>Liq. Price &amp; Risk</span>
                  {renderSortArrow('liqRisk')}
                </button>
              </th>
              <th className="px-2 text-right">
                <button
                  type="button"
                  onClick={() => handleSort('upnl')}
                  className={`inline-flex items-center justify-end gap-1 cursor-pointer transition-colors ${
                    sortBy === 'upnl' ? 'text-text-primary font-semibold' : 'hover:text-text-primary'
                  }`}
                >
                  <span>uPnL &amp; Funding</span>
                  {renderSortArrow('upnl')}
                </button>
              </th>
              <th className="px-2 text-right">Dibuka Sejak (WIB)</th>
              <th className="pl-2 pr-5 text-right">Lama</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {sortedPositions.map((pos) => (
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

      {/* Mobile Compact Sort Ribbon + Stacked Cards (< md, zero horizontal overflow at 390px) */}
      <div className="md:hidden">
        {positions.length > 1 ? (
          <div className="px-4 py-2 border-b border-white/[0.06] bg-surface-plot/50 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[10.5px] text-text-muted shrink-0">Urut:</span>
            {MOBILE_SORT_OPTIONS.map((opt) => {
              const active = sortBy === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSort(opt.key)}
                  className={`h-[36px] px-3 rounded-full border text-[11.5px] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-surface-elevated border-white/[0.16] text-text-primary font-semibold'
                      : 'bg-surface-input border-border-default text-text-muted hover:text-text-primary'
                  }`}
                >
                  <span>{opt.label}</span>
                  {renderSortArrow(opt.key)}
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="divide-y divide-white/[0.06]">
          {sortedPositions.map((pos) => (
            <LivePerpPositionCard
              key={`mob:${pos.dex || 'main'}:${pos.coin}`}
              pos={pos}
              openInfo={positionOpenMap[pos.coin]}
              isOpenTimesLoading={isOpenTimesLoading}
              hideBalances={hideBalances}
            />
          ))}
        </div>
      </div>
    </>
  );
}
