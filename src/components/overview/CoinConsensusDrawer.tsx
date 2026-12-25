import { useEffect, useMemo } from 'react';
import { ChevronRight, Star, X } from 'lucide-react';
import {
  selectPerpCoinDrawerBreakdown,
  selectSpotTokenDrawerBreakdown,
  type PerpCoinDrawerRow,
  type SpotTokenDrawerRow,
} from '../../domain';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import { useLiveMidsSnapshot } from '../../store/liveMidsStore';
import {
  formatCompactUsd,
  formatPct,
  formatPrice,
  shortenAddress,
} from '../../utils/format';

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

function getLiqBadgeClass(risk: PerpCoinDrawerRow['liquidation']['risk']): string {
  switch (risk) {
    case 'HIGH':
      return 'bg-[rgba(239,68,68,0.14)] text-[#EF4444]';
    case 'MED':
      return 'bg-[rgba(234,179,8,0.14)] text-[#EAB308]';
    case 'LOW':
      return 'bg-[rgba(34,197,94,0.12)] text-[#22C55E]';
    default:
      return 'text-[#5A6372]';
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
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />
          <span className={`text-[11px] font-semibold uppercase tracking-[0.06em] ${accentClass}`}>
            {title}
          </span>
          <span className="text-[11px] text-[#6E7785] tabular-nums-strict">
            · {rows.length} wallet
          </span>
        </div>
        <span className={`text-[12.5px] font-semibold tabular-nums-strict ${accentClass}`}>
          {formatCompactUsd(totalUsd, { hideBalances })}
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="py-5 text-[12px] text-[#5A6372]">
          Tidak ada wallet memegang posisi {title.toLowerCase()} pada koin ini.
        </div>
      ) : (
        <div className="divide-y divide-white/[0.04]">
          {rows.map((row) => {
            const isPnlPos = row.unrealizedPnlUsd >= 0;
            const liqClass = getLiqBadgeClass(row.liquidation.risk);

            return (
              <button
                key={`${row.walletAddress}:${row.coin}:${row.direction}`}
                type="button"
                onClick={() => onPickWallet(row.walletAddress)}
                className="w-full text-left py-3 px-2 -mx-2 rounded-[8px] hover:bg-white/[0.03] transition-colors cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-3">
                  {/* Left: Wallet Label, Short Addr, Leverage */}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      {row.walletPinned ? (
                        <Star className="w-3 h-3 text-[#EAB308] fill-[#EAB308] shrink-0" />
                      ) : null}
                      <span className="text-[13px] font-semibold text-[#F5F7FA] truncate">
                        {row.walletLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#6E7785] tabular-nums-strict">
                      {shortenAddress(row.walletAddress)} · {row.leverageValue}x{' '}
                      {row.leverageType === 'isolated' ? 'Isol' : 'Cross'}
                    </div>
                  </div>

                  {/* Right: Size USD + Entry Price + Chevron */}
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right tabular-nums-strict">
                      <div className="text-[13px] font-semibold text-[#F5F7FA]">
                        {formatCompactUsd(row.positionValueUsd, { hideBalances })}
                      </div>
                      <div className="text-[11px] text-[#6E7785]">
                        Entry {formatPrice(row.entryPx)}
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[#5A6372] group-hover:text-[#F5F7FA] transition-colors" />
                  </div>
                </div>

                {/* Secondary Detail Line: uPnL ($ & %, Estimasi) | Jarak Likuidasi */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums-strict">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-semibold ${
                        isPnlPos ? 'text-[#22C55E]' : 'text-[#EF4444]'
                      }`}
                    >
                      uPnL {formatCompactUsd(row.unrealizedPnlUsd, { signed: true, hideBalances })}{' '}
                      ({formatPct(row.roePct, true)})
                    </span>
                    <span className="text-[#5A6372]">· Estimasi</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[#6E7785]">Liq.</span>
                    <span className="text-[#E5E7EB]">{row.liquidation.distanceDisplay}</span>
                    {row.liquidation.risk !== 'NONE' ? (
                      <span
                        className={`px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold uppercase tracking-[0.04em] ${liqClass}`}
                      >
                        {row.liquidation.riskLabel}
                      </span>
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
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />
          <span className={`text-[11px] font-semibold uppercase tracking-[0.06em] ${accentClass}`}>
            {title}
          </span>
          <span className="text-[11px] text-[#6E7785] tabular-nums-strict">
            · {rows.length} wallet
          </span>
        </div>
        <span className={`text-[12.5px] font-semibold tabular-nums-strict ${accentClass}`}>
          {formatCompactUsd(totalNetUsd, { signed: true, hideBalances })}
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="py-5 text-[12px] text-[#5A6372]">
          Tidak ada wallet pada kelompok ini hari ini (WIB).
        </div>
      ) : (
        <div className="divide-y divide-white/[0.04]">
          {rows.map((row) => (
            <button
              key={`${row.walletAddress}:${row.symbol}`}
              type="button"
              onClick={() => onPickWallet(row.walletAddress)}
              className="w-full text-left py-3 px-2 -mx-2 rounded-[8px] hover:bg-white/[0.03] transition-colors cursor-pointer group flex items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  {row.walletPinned ? (
                    <Star className="w-3 h-3 text-[#EAB308] fill-[#EAB308] shrink-0" />
                  ) : null}
                  <span className="text-[13px] font-semibold text-[#F5F7FA] truncate">
                    {row.walletLabel}
                  </span>
                </div>
                <div className="text-[11px] text-[#6E7785] tabular-nums-strict">
                  {shortenAddress(row.walletAddress)} · {row.fillCount} fills hari ini
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="text-right tabular-nums-strict">
                  <div className={`text-[13px] font-semibold ${accentClass}`}>
                    {formatCompactUsd(row.netFlowUsd, { signed: true, hideBalances })}
                  </div>
                  <div className="text-[10.5px] text-[#5A6372]">
                    Beli {formatCompactUsd(row.buyUsd, { hideBalances })} · Jual{' '}
                    {formatCompactUsd(row.sellUsd, { hideBalances })}
                  </div>
                </div>
                <ChevronRight className="w-3.5 h-3.5 text-[#5A6372] group-hover:text-[#F5F7FA] transition-colors" />
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Interactive Slide-Over Drawer for Coin Consensus (Perp & Spot Non-Stablecoin):
 * - Outer guard returns `null` BEFORE subscribing to `useLiveMidsSnapshot()` so
 *   a closed drawer incurs ZERO `allMids` subscriptions and ZERO background re-renders!
 */
export function CoinConsensusDrawer(props: CoinConsensusDrawerProps) {
  if (!props.target) return null;
  return <CoinConsensusDrawerContent {...props} target={props.target} />;
}

function CoinConsensusDrawerContent({
  target,
  wallets,
  snapshots,
  excludeMarketMakers,
  hideBalances,
  onClose,
  onSelectWallet,
}: Omit<CoinConsensusDrawerProps, 'target'> & { target: ConsensusDrawerTarget }) {
  const liveMids = useLiveMidsSnapshot();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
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
      className="fixed inset-0 z-50 flex justify-end"
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        data-testid="consensus-drawer-backdrop"
        className="fixed inset-0 bg-[#07080A]/70 backdrop-blur-[2px]"
      />

      {/* Slide-Over Panel (#0E1116, border #FFFFFF12) */}
      <aside className="relative z-10 w-full max-w-[520px] h-full bg-[#0E1116] border-l border-white/[0.12] shadow-2xl flex flex-col">
        {/* Drawer Header */}
        <div className="px-6 py-5 border-b border-white/[0.07] space-y-2.5 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[18px] leading-[24px] font-semibold text-[#F5F7FA]">
                  {perpData ? perpData.ticker : spotData?.symbol}
                </h2>
                {perpData?.hip3Badge ? (
                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(196,181,253,0.12)] text-[#C4B5FD] text-[10px] font-semibold">
                    {perpData.hip3Badge}
                  </span>
                ) : null}
                <span className="text-[11.5px] text-[#6E7785]">
                  · {perpData ? 'Konsensus Perp' : 'Konsensus Spot (Hari Ini WIB)'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#8B94A3] tabular-nums-strict">
                {perpData ? (
                  <>
                    <span>
                      Total {formatCompactUsd(perpData.totalExposureUsd, { hideBalances })}
                    </span>
                    <span className="text-[#38404D]">·</span>
                    <span className="text-[#22C55E]">
                      Long {perpData.longPct.toFixed(0)}%
                    </span>
                    <span className="text-[#38404D]">/</span>
                    <span className="text-[#EF4444]">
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
                            ? 'text-[#22D3EE]'
                            : spotData.totalNetFlowUsd < 0
                              ? 'text-[#FB923C]'
                              : 'text-[#E5E7EB]'
                        }
                      >
                        {formatCompactUsd(spotData.totalNetFlowUsd, {
                          signed: true,
                          hideBalances,
                        })}
                      </strong>
                    </span>
                    <span className="text-[#38404D]">·</span>
                    <span>Beli {formatCompactUsd(spotData.totalBuyUsd, { hideBalances })}</span>
                    <span className="text-[#38404D]">·</span>
                    <span>Jual {formatCompactUsd(spotData.totalSellUsd, { hideBalances })}</span>
                  </>
                ) : null}

                {excludeMarketMakers ? (
                  <>
                    <span className="text-[#38404D]">·</span>
                    <span className="inline-flex items-center gap-1 text-[#D4F63D]/90 font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#D4F63D]" />
                      <span>MM dikecualikan</span>
                    </span>
                  </>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel konsensus"
              className="w-8 h-8 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.08] flex items-center justify-center text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Perp ratio bar inside header */}
          {perpData && perpData.totalExposureUsd > 1e-6 ? (
            <div className="h-[4px] w-full rounded-full bg-white/[0.06] overflow-hidden flex gap-[2px]">
              {perpData.longPct > 0 ? (
                <div
                  className="h-full rounded-full bg-[#22C55E]"
                  style={{ width: `${perpData.longPct}%` }}
                />
              ) : null}
              {perpData.shortPct > 0 ? (
                <div
                  className="h-full rounded-full bg-[#EF4444]"
                  style={{ width: `${perpData.shortPct}%` }}
                />
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Drawer Scrollable Body (Zero nested bordered cards) */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {perpData ? (
            <>
              <PerpDrawerSection
                title="Long"
                accentClass="text-[#22C55E]"
                dotClass="bg-[#22C55E]"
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
                accentClass="text-[#EF4444]"
                dotClass="bg-[#EF4444]"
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
                accentClass="text-[#22D3EE]"
                dotClass="bg-[#22D3EE]"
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
                accentClass="text-[#FB923C]"
                dotClass="bg-[#FB923C]"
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

        {/* Footer Micro Note */}
        <div className="px-6 py-3 border-t border-white/[0.05] text-[11px] text-[#5A6372] flex items-center justify-between shrink-0">
          <span>Data 100% dari cache Dexie + live allMids (0 kuota API)</span>
          <span>Klik baris untuk buka detail</span>
        </div>
      </aside>
    </div>
  );
}
