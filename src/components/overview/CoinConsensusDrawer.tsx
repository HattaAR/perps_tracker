import { memo, useEffect, useMemo } from 'react';
import { ChevronRight, Star, X } from 'lucide-react';
import {
  selectPerpCoinDrawerBreakdown,
  selectSpotTokenDrawerBreakdown,
  type PerpCoinDrawerRow,
  type SpotTokenDrawerRow,
} from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import { useLiveMidsForCoins } from '../../store/liveMidsStore';
import {
  formatCompactUsd,
  formatPct,
  formatPrice,
  shortenAddress,
} from '../../utils/format';
import { Button, StatusBadge, type StatusBadgeTone } from '../ui/Primitives';

export type ConsensusDrawerTarget =
  | { kind: 'perp'; coin: string }
  | { kind: 'spot'; symbol: string };

interface CoinConsensusDrawerProps {
  target: ConsensusDrawerTarget | null;
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  onClose: () => void;
  onSelectWallet: (address: string, tab: 'perp' | 'spot') => void;
}

function getLiqBadgeTone(risk: PerpCoinDrawerRow['liquidation']['risk']): StatusBadgeTone {
  switch (risk) {
    case 'HIGH':
      return 'short';
    case 'MED':
      return 'provisional';
    case 'LOW':
      return 'long';
    default:
      return 'neutral';
  }
}

function PerpDrawerSection({
  title,
  accentClass,
  dotClass,
  totalUsd,
  rows,
  hideBalances,
  onPickWallet,
}: {
  title: string;
  accentClass: string;
  dotClass: string;
  totalUsd: number;
  rows: readonly PerpCoinDrawerRow[];
  hideBalances: boolean;
  onPickWallet: (address: string) => void;
}) {
  return (
    <section aria-label={`Kelompok ${title}`} className="space-y-1">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-2">
          <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
          <span className={`text-[11px] font-semibold uppercase tracking-[0.05em] ${accentClass}`}>
            {title}
          </span>
          <span className="text-[11px] text-text-muted num-mono">· {rows.length} wallet</span>
        </div>
        <span className={`text-[12.5px] font-semibold num-mono ${accentClass}`}>
          {formatCompactUsd(totalUsd, { hideBalances })}
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="py-5 text-[12px] text-text-muted">
          Tidak ada wallet memegang posisi {title.toLowerCase()} pada koin ini.
        </div>
      ) : (
        <div className="divide-y divide-white/[0.05]">
          {rows.map((row) => {
            const isPnlPos = row.unrealizedPnlUsd >= 0;
            return (
              <button
                key={`${row.walletAddress}:${row.coin}:${row.direction}`}
                type="button"
                onClick={() => onPickWallet(row.walletAddress)}
                className="w-full text-left py-3 px-2 -mx-2 rounded-[6px] hover:bg-white/[0.03] transition-colors cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      {row.walletPinned ? (
                        <Star className="w-3 h-3 text-risk-med fill-risk-med shrink-0" />
                      ) : null}
                      <span className="text-[13px] font-semibold text-text-primary truncate">
                        {row.walletLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-text-muted num-mono">
                      {shortenAddress(row.walletAddress)} · {row.leverageValue}x{' '}
                      {row.leverageType === 'isolated' ? 'Isol' : 'Cross'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right num-mono">
                      <div className="text-[13px] font-semibold text-text-primary">
                        {formatCompactUsd(row.positionValueUsd, { hideBalances })}
                      </div>
                      <div className="text-[11px] text-text-muted">
                        Entry {formatPrice(row.entryPx)}
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-text-dim group-hover:text-accent-brand transition-colors" />
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] num-mono">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-semibold ${
                        isPnlPos ? 'text-perp-long' : 'text-perp-short'
                      }`}
                    >
                      uPnL {formatCompactUsd(row.unrealizedPnlUsd, { signed: true, hideBalances })}{' '}
                      ({formatPct(row.roePct, true)})
                    </span>
                    <span className="text-text-muted font-sans">· Estimasi</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-text-muted">Liq.</span>
                    <span className="text-text-body">{row.liquidation.distanceDisplay}</span>
                    {row.liquidation.risk !== 'NONE' ? (
                      <StatusBadge
                        tone={getLiqBadgeTone(row.liquidation.risk)}
                        className="text-[9.5px] uppercase px-1.5 py-0 rounded-[4px]"
                      >
                        {row.liquidation.riskLabel}
                      </StatusBadge>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function SpotDrawerSection({
  title,
  accentClass,
  dotClass,
  totalNetUsd,
  rows,
  hideBalances,
  onPickWallet,
}: {
  title: string;
  accentClass: string;
  dotClass: string;
  totalNetUsd: number;
  rows: readonly SpotTokenDrawerRow[];
  hideBalances: boolean;
  onPickWallet: (address: string) => void;
}) {
  return (
    <section aria-label={`Kelompok ${title}`} className="space-y-1">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-2">
          <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
          <span className={`text-[11px] font-semibold uppercase tracking-[0.05em] ${accentClass}`}>
            {title}
          </span>
          <span className="text-[11px] text-text-muted num-mono">· {rows.length} wallet</span>
        </div>
        <span className={`text-[12.5px] font-semibold num-mono ${accentClass}`}>
          {formatCompactUsd(totalNetUsd, { signed: true, hideBalances })}
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="py-5 text-[12px] text-text-muted">
          Tidak ada wallet pada kelompok ini hari ini (WIB).
        </div>
      ) : (
        <div className="divide-y divide-white/[0.05]">
          {rows.map((row) => (
            <button
              key={`${row.walletAddress}:${row.symbol}`}
              type="button"
              onClick={() => onPickWallet(row.walletAddress)}
              className="w-full text-left py-3 px-2 -mx-2 rounded-[6px] hover:bg-white/[0.03] transition-colors cursor-pointer group flex items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  {row.walletPinned ? (
                    <Star className="w-3 h-3 text-risk-med fill-risk-med shrink-0" />
                  ) : null}
                  <span className="text-[13px] font-semibold text-text-primary truncate">
                    {row.walletLabel}
                  </span>
                </div>
                <div className="text-[11px] text-text-muted num-mono">
                  {shortenAddress(row.walletAddress)} · {row.fillCount} fills hari ini
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="text-right num-mono">
                  <div className={`text-[13px] font-semibold ${accentClass}`}>
                    {formatCompactUsd(row.netFlowUsd, { signed: true, hideBalances })}
                  </div>
                  <div className="text-[10.5px] text-text-muted">
                    Beli {formatCompactUsd(row.buyUsd, { hideBalances })} · Jual{' '}
                    {formatCompactUsd(row.sellUsd, { hideBalances })}
                  </div>
                </div>
                <ChevronRight className="w-3.5 h-3.5 text-text-dim group-hover:text-accent-brand transition-colors" />
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Interactive Slide-Over Drawer for Coin Consensus.
 * Outer guard returns `null` BEFORE subscribing to `liveMidsStore` so
 * a closed drawer incurs ZERO `allMids` subscriptions and ZERO background re-renders.
 */
export const CoinConsensusDrawer = memo(function CoinConsensusDrawer(
  props: CoinConsensusDrawerProps,
) {
  if (!props.target) return null;
  return <CoinConsensusDrawerContent {...props} target={props.target} />;
});

function CoinConsensusDrawerContent({
  target,
  wallets,
  snapshots,
  excludeMarketMakers,
  hideBalances,
  onClose,
  onSelectWallet,
}: Omit<CoinConsensusDrawerProps, 'target'> & { target: ConsensusDrawerTarget }) {
  const watchedCoins = useMemo(
    () => (target.kind === 'perp' ? [target.coin] : []),
    [target],
  );
  const liveMids = useLiveMidsForCoins(watchedCoins, 500);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const perpData = useMemo(() => {
    if (target.kind !== 'perp') return null;
    return selectPerpCoinDrawerBreakdown({
      coin: target.coin,
      wallets,
      snapshots,
      excludeMarketMakers,
      liveMids,
    });
  }, [target, wallets, snapshots, excludeMarketMakers, liveMids]);

  const spotData = useMemo(() => {
    if (target.kind !== 'spot') return null;
    return selectSpotTokenDrawerBreakdown({
      symbol: target.symbol,
      wallets,
      snapshots,
      excludeMarketMakers,
    });
  }, [target, wallets, snapshots, excludeMarketMakers]);

  const accTotalNet = spotData
    ? spotData.accumulators.reduce((sum, r) => sum + r.netFlowUsd, 0)
    : 0;
  const distTotalNet = spotData
    ? spotData.distributors.reduce((sum, r) => sum + r.netFlowUsd, 0)
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        perpData
          ? `Detail Konsensus Perp ${perpData.ticker}`
          : spotData
            ? `Detail Konsensus Spot ${spotData.symbol}`
            : 'Detail Konsensus Koin'
      }
      data-testid="coin-consensus-drawer"
      className="fixed inset-0 z-50 flex items-end sm:items-stretch justify-end"
    >
      <div
        onClick={onClose}
        data-testid="consensus-drawer-backdrop"
        className="fixed inset-0 bg-black/75"
      />

      <aside className="relative z-10 w-full h-[88dvh] rounded-t-[14px] border-t sm:h-dvh sm:max-w-[500px] sm:rounded-none sm:border-t-0 sm:border-l bg-surface-panel border-white/[0.12] flex flex-col overflow-hidden">
        {/* Bottom-sheet grab handle on < sm */}
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center bg-rail shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
        </div>

        {/* Sticky Drawer Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-rail border-b border-white/[0.08] space-y-2.5 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[17px] leading-[22px] font-semibold text-text-primary">
                  {perpData ? perpData.ticker : spotData?.symbol}
                </h2>
                {perpData?.hip3Badge ? (
                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[10px] font-semibold">
                    {perpData.hip3Badge}
                  </span>
                ) : null}
                <span className="text-[11.5px] text-text-muted">
                  · {perpData ? 'Konsensus Perp' : 'Konsensus Spot (WIB)'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-text-secondary num-mono">
                {perpData ? (
                  <>
                    <span>
                      Total {formatCompactUsd(perpData.totalExposureUsd, { hideBalances })}
                    </span>
                    <span className="text-text-dim" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-perp-long">
                      Long {perpData.longPct.toFixed(0)}%
                    </span>
                    <span className="text-text-dim" aria-hidden="true">
                      /
                    </span>
                    <span className="text-perp-short">
                      Short {perpData.shortPct.toFixed(0)}%
                    </span>
                  </>
                ) : spotData ? (
                  <>
                    <span>
                      Net Flow{' '}
                      <strong
                        className={
                          spotData.totalNetFlowUsd > 0
                            ? 'text-spot-buy'
                            : spotData.totalNetFlowUsd < 0
                              ? 'text-spot-sell'
                              : 'text-text-body'
                        }
                      >
                        {formatCompactUsd(spotData.totalNetFlowUsd, {
                          signed: true,
                          hideBalances,
                        })}
                      </strong>
                    </span>
                    <span className="text-text-dim" aria-hidden="true">
                      ·
                    </span>
                    <span>Beli {formatCompactUsd(spotData.totalBuyUsd, { hideBalances })}</span>
                    <span className="text-text-dim" aria-hidden="true">
                      ·
                    </span>
                    <span>Jual {formatCompactUsd(spotData.totalSellUsd, { hideBalances })}</span>
                  </>
                ) : null}

                {excludeMarketMakers ? (
                  <>
                    <span className="text-text-dim" aria-hidden="true">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 text-accent-brand font-medium font-sans">
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-accent-brand"
                        aria-hidden="true"
                      />
                      <span>MM dikecualikan</span>
                    </span>
                  </>
                ) : null}
              </div>
            </div>

            <Button
              variant="secondary"
              size="icon"
              onClick={onClose}
              aria-label="Tutup panel konsensus"
              className="shrink-0"
            >
              <X className="w-4 h-4 text-text-secondary" />
            </Button>
          </div>

          {perpData && perpData.totalExposureUsd > 1e-6 ? (
            <>
              <div className="h-[6px] w-full rounded-full bg-surface-elevated overflow-hidden flex gap-[2px]">
                {perpData.longPct > 0 ? (
                  <div
                    className="h-full bg-perp-long"
                    style={{ width: `${perpData.longPct}%` }}
                  />
                ) : null}
                {perpData.shortPct > 0 ? (
                  <div
                    className="h-full bg-perp-short"
                    style={{ width: `${perpData.shortPct}%` }}
                  />
                ) : null}
              </div>

              {/* Compact Weighted Avg Entry (Long vs Short) & Liquidation Cluster Strip (`B1`) */}
              <div className="grid grid-cols-3 gap-2 rounded-[10px] bg-surface-plot/90 border border-white/[0.06] px-3 py-2 text-[10.5px] num-mono">
                <div className="min-w-0">
                  <div className="text-[9.5px] text-text-muted font-sans truncate">
                    Avg Entry Long
                  </div>
                  <div className="text-[11.5px] font-semibold text-perp-long truncate">
                    {perpData.weightedAvgLongEntryPx !== null
                      ? formatPrice(perpData.weightedAvgLongEntryPx)
                      : '—'}
                  </div>
                  {perpData.weightedAvgLongEntryPx !== null &&
                  perpData.markPx !== null &&
                  perpData.weightedAvgLongEntryPx > 0 ? (
                    <div
                      className={`text-[9.5px] ${
                        perpData.markPx >= perpData.weightedAvgLongEntryPx
                          ? 'text-perp-long/85'
                          : 'text-perp-short/85'
                      }`}
                    >
                      {formatPct(
                        ((perpData.markPx - perpData.weightedAvgLongEntryPx) /
                          perpData.weightedAvgLongEntryPx) *
                          100,
                        true,
                      )}{' '}
                      vs Mark
                    </div>
                  ) : null}
                </div>

                <div className="min-w-0 text-center">
                  <div className="text-[9.5px] text-text-muted font-sans truncate">
                    Avg Entry Short
                  </div>
                  <div className="text-[11.5px] font-semibold text-perp-short truncate">
                    {perpData.weightedAvgShortEntryPx !== null
                      ? formatPrice(perpData.weightedAvgShortEntryPx)
                      : '—'}
                  </div>
                  {perpData.weightedAvgShortEntryPx !== null &&
                  perpData.markPx !== null &&
                  perpData.weightedAvgShortEntryPx > 0 ? (
                    <div
                      className={`text-[9.5px] ${
                        perpData.markPx <= perpData.weightedAvgShortEntryPx
                          ? 'text-perp-long/85'
                          : 'text-perp-short/85'
                      }`}
                    >
                      {formatPct(
                        ((perpData.weightedAvgShortEntryPx - perpData.markPx) /
                          perpData.weightedAvgShortEntryPx) *
                          100,
                        true,
                      )}{' '}
                      vs Mark
                    </div>
                  ) : null}
                </div>

                <div className="min-w-0 text-right">
                  <div className="text-[9.5px] text-text-muted font-sans truncate">
                    Terancam Liq (&lt;10%)
                  </div>
                  <div
                    className={`text-[11.5px] font-semibold truncate ${
                      perpData.atRiskHighUsd > 0
                        ? 'text-perp-short'
                        : perpData.atRiskMedUsd > 0
                          ? 'text-risk-med'
                          : 'text-text-muted'
                    }`}
                  >
                    {perpData.atRiskHighUsd + perpData.atRiskMedUsd > 0
                      ? formatCompactUsd(perpData.atRiskHighUsd + perpData.atRiskMedUsd, {
                          hideBalances,
                        })
                      : 'Aman'}
                  </div>
                  {perpData.atRiskCount > 0 ? (
                    <div className="text-[9.5px] text-text-muted">
                      {perpData.atRiskHighUsd > 0
                        ? `<5%: ${formatCompactUsd(perpData.atRiskHighUsd, { hideBalances })}`
                        : `${perpData.atRiskCount} posisi Med`}
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 sm:py-5 space-y-6">
          {perpData ? (
            <>
              <PerpDrawerSection
                title="Long"
                accentClass="text-perp-long"
                dotClass="bg-perp-long"
                totalUsd={perpData.totalLongUsd}
                rows={perpData.longs}
                hideBalances={hideBalances}
                onPickWallet={(addr) => {
                  onClose();
                  onSelectWallet(addr, 'perp');
                }}
              />
              <PerpDrawerSection
                title="Short"
                accentClass="text-perp-short"
                dotClass="bg-perp-short"
                totalUsd={perpData.totalShortUsd}
                rows={perpData.shorts}
                hideBalances={hideBalances}
                onPickWallet={(addr) => {
                  onClose();
                  onSelectWallet(addr, 'perp');
                }}
              />
            </>
          ) : spotData ? (
            <>
              <SpotDrawerSection
                title="Akumulasi (Buy)"
                accentClass="text-spot-buy"
                dotClass="bg-spot-buy"
                totalNetUsd={accTotalNet}
                rows={spotData.accumulators}
                hideBalances={hideBalances}
                onPickWallet={(addr) => {
                  onClose();
                  onSelectWallet(addr, 'spot');
                }}
              />
              <SpotDrawerSection
                title="Distribusi (Sell)"
                accentClass="text-spot-sell"
                dotClass="bg-spot-sell"
                totalNetUsd={distTotalNet}
                rows={spotData.distributors}
                hideBalances={hideBalances}
                onPickWallet={(addr) => {
                  onClose();
                  onSelectWallet(addr, 'spot');
                }}
              />
            </>
          ) : null}
        </div>

        <div className="px-4 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:py-3 bg-rail border-t border-white/[0.06] text-[11px] text-text-muted flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span>Data 100% dari cache Dexie + live allMids (0 kuota API)</span>
          <span>Klik baris untuk detail wallet</span>
        </div>
      </aside>
    </div>
  );
}
