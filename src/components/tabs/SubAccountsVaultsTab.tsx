import { ExternalLink, Plus } from 'lucide-react';
import { getHyperliquidExplorerUrl } from '../../constants/explorers';
import { calculateSpotBalances, type SpotMetaLookup } from '../../domain';
import type { SubAccount, VaultEquity } from '../../schemas/hyperliquidApi';
import type { LazyTabState } from '../../hooks/useSingleWalletData';
import { formatCompactUsd, formatUsd, shortenAddress } from '../../utils/format';
import { formatWibDateTime } from '../../utils/timeWib';
import { Button, SkeletonBlock } from '../ui/Primitives';
import { HeroNumber } from '../wallet/HeroNumber';

interface SubAccountsVaultsTabProps {
  tabState: LazyTabState<{ subAccounts: SubAccount[]; vaults: VaultEquity[] }>;
  spotLookup: SpotMetaLookup | null;
  allMids: Record<string, string>;
  hideBalances: boolean;
  onMonitorSubAccount: (address: string, label: string) => void;
  onRetry: () => void;
}

export function SubAccountsVaultsTab({
  tabState,
  spotLookup,
  allMids,
  hideBalances,
  onMonitorSubAccount,
  onRetry,
}: SubAccountsVaultsTabProps) {
  if (tabState.status === 'loading' || tabState.status === 'idle') {
    return (
      <div className="p-5 space-y-2.5" aria-busy="true">
        {[1, 2, 3].map((row) => (
          <SkeletonBlock key={row} className="h-[46px] w-full rounded-[6px]" />
        ))}
      </div>
    );
  }

  if (tabState.status === 'error') {
    return (
      <div className="px-5 py-10 text-center space-y-3">
        <p className="text-[12.5px] text-[#FCA5A5]">
          {tabState.error ?? 'Gagal memuat data Sub-Accounts & Vaults.'}
        </p>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Coba Lagi
        </Button>
      </div>
    );
  }

  const { subAccounts, vaults } = tabState.data;

  const parsedSubs = subAccounts.map((sub) => {
    const perpEq = Number(sub.clearinghouseState.marginSummary.accountValue) || 0;
    const spotSummary = spotLookup
      ? calculateSpotBalances(sub.spotState, spotLookup, allMids)
      : null;
    const spotEq = spotSummary?.spotTotalUsd ?? 0;
    const activePerps = sub.clearinghouseState.assetPositions.filter(
      (p) => Math.abs(Number(p.position.szi)) > 1e-12,
    ).length;
    const activeSpots = sub.spotState.balances.filter((b) => Number(b.total) > 1e-8).length;

    return {
      sub,
      perpEq,
      spotEq,
      totalEq: perpEq + spotEq,
      activePerps,
      activeSpots,
    };
  });

  const totalSubEquity = parsedSubs.reduce((acc, item) => acc + item.totalEq, 0);
  const totalVaultEquity = vaults.reduce((acc, v) => acc + (Number(v.equity) || 0), 0);
  const nowMs = Date.now();

  if (parsedSubs.length === 0 && vaults.length === 0) {
    return (
      <div className="px-5 py-12 text-center space-y-1.5">
        <p className="text-[13px] font-medium text-text-body">
          Tidak ditemukan Sub-Account maupun Vault Equity
        </p>
        <p className="text-[11.5px] text-text-muted">
          Alamat ini tidak memiliki sub-account aktif dan tidak menyetor dana ke vault Hyperliquid.
        </p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* Section 1: Sub-Accounts */}
      <div>
        <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-text-primary">
            Sub-Accounts ({parsedSubs.length})
          </h3>
          <span className="text-[11px] text-text-muted num-mono">
            Total Ekuitas {formatCompactUsd(totalSubEquity, { hideBalances })}
          </span>
        </div>

        {parsedSubs.length === 0 ? (
          <div className="px-5 pb-5 text-[12px] text-text-muted">
            Tidak ada sub-account terdaftar pada wallet ini.
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse">
                <thead>
                  <tr className="h-[34px] bg-surface-plot/70 border-y border-white/[0.06] text-[10.5px] font-medium text-text-muted">
                    <th className="pl-5 pr-2 text-left">Sub-Account &amp; Alamat</th>
                    <th className="px-2 text-right">Ekuitas Perp</th>
                    <th className="px-2 text-right">Ekuitas Spot</th>
                    <th className="px-2 text-right">Posisi Aktif</th>
                    <th className="pl-2 pr-5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {parsedSubs.map(({ sub, perpEq, spotEq, activePerps, activeSpots }) => (
                    <tr
                      key={sub.subAccountUser}
                      className="h-[52px] hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="pl-5 pr-2 align-middle">
                        <div className="text-[12.5px] font-semibold text-text-primary">
                          {sub.name || 'Sub-Account'}
                        </div>
                        <div className="text-[10.5px] text-text-muted num-mono">
                          {shortenAddress(sub.subAccountUser, 10, 6)}
                        </div>
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[12.5px] font-semibold text-text-primary">
                        {perpEq > 0 ? (
                          formatUsd(perpEq, { hideBalances })
                        ) : (
                          <span className="text-text-dim font-normal">$0.00</span>
                        )}
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[12.5px] text-text-secondary">
                        {formatUsd(spotEq, { hideBalances })}
                      </td>

                      <td className="px-2 text-right align-middle num-mono text-[11.5px] text-text-secondary">
                        {activePerps} Perp · {activeSpots} Spot
                      </td>

                      <td className="pl-2 pr-5 text-right align-middle">
                        <button
                          type="button"
                          onClick={() =>
                            onMonitorSubAccount(
                              sub.subAccountUser.toLowerCase(),
                              sub.name || shortenAddress(sub.subAccountUser),
                            )
                          }
                          className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent-brand hover:underline transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Pantau Sub-Account</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-white/[0.06] border-t border-white/[0.06]">
              {parsedSubs.map(({ sub, perpEq, spotEq, activePerps, activeSpots }) => (
                <div key={`mob:${sub.subAccountUser}`} className="px-4 py-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-text-primary truncate">
                        {sub.name || 'Sub-Account'}
                      </div>
                      <div className="text-[10.5px] text-text-muted num-mono">
                        {shortenAddress(sub.subAccountUser, 8, 5)}
                      </div>
                    </div>
                    <span className="text-[11px] text-text-secondary num-mono shrink-0">
                      {activePerps} Perp · {activeSpots} Spot
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11.5px] num-mono">
                    <div>
                      <div className="text-[9.5px] text-text-muted font-sans">Ekuitas Perp</div>
                      <div className="font-semibold text-text-primary">
                        {formatUsd(perpEq, { hideBalances })}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[9.5px] text-text-muted font-sans">Ekuitas Spot</div>
                      <div className="text-text-secondary">
                        {formatUsd(spotEq, { hideBalances })}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() =>
                      onMonitorSubAccount(
                        sub.subAccountUser.toLowerCase(),
                        sub.name || shortenAddress(sub.subAccountUser),
                      )
                    }
                  >
                    <Plus className="w-3.5 h-3.5 text-accent-brand" aria-hidden="true" />
                    <span>Pantau Sub-Account</span>
                  </Button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Section 2: Vault Equities */}
      <div>
        <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-text-primary">
            Vault Equities ({vaults.length})
          </h3>
          <span className="text-[11px] text-text-muted num-mono">
            Total Ekuitas Vault {formatUsd(totalVaultEquity, { hideBalances })}
          </span>
        </div>

        {vaults.length === 0 ? (
          <div className="px-5 pb-5 text-[12px] text-text-muted">
            Tidak ada saldo ekuitas di vault Hyperliquid.
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[660px] border-collapse">
                <thead>
                  <tr className="h-[34px] bg-surface-plot/70 border-y border-white/[0.06] text-[10.5px] font-medium text-text-muted">
                    <th className="pl-5 pr-2 text-left">Vault &amp; Alamat</th>
                    <th className="px-2 text-right">Ekuitas USD</th>
                    <th className="px-2 text-right">Status Lock Time</th>
                    <th className="pl-2 pr-5 text-right">Explorer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {vaults.map((v) => {
                    const equityVal = Number(v.equity) || 0;
                    const lockedUntil = v.lockedUntilTimestamp ?? 0;
                    const isLocked = lockedUntil > nowMs;

                    return (
                      <tr
                        key={v.vaultAddress}
                        className="h-[52px] hover:bg-white/[0.025] transition-colors"
                      >
                        <td className="pl-5 pr-2 align-middle">
                          <div className="text-[12.5px] font-semibold text-text-primary">
                            Hyperliquid Vault
                          </div>
                          <div className="text-[10.5px] text-text-muted num-mono">
                            {shortenAddress(v.vaultAddress, 10, 6)}
                          </div>
                        </td>

                        <td className="px-2 text-right align-middle text-[12.5px] font-semibold text-text-primary">
                          <HeroNumber value={equityVal} hideBalances={hideBalances} />
                        </td>

                        <td className="px-2 text-right align-middle text-[11.5px] num-mono">
                          {isLocked ? (
                            <span>
                              <span className="text-risk-med font-semibold">Locked</span>
                              <span className="text-text-muted">
                                {' '}
                                · s.d. {formatWibDateTime(lockedUntil)}
                              </span>
                            </span>
                          ) : (
                            <span>
                              <span className="text-perp-long font-semibold">Unlocked</span>
                              <span className="text-text-muted font-sans"> · Siap ditarik</span>
                            </span>
                          )}
                        </td>

                        <td className="pl-2 pr-5 text-right align-middle">
                          <a
                            href={getHyperliquidExplorerUrl(v.vaultAddress)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11.5px] text-text-secondary hover:text-accent-brand transition-colors"
                          >
                            <span>Explorer</span>
                            <ExternalLink className="w-3 h-3 opacity-70" />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-white/[0.06] border-t border-white/[0.06]">
              {vaults.map((v) => {
                const equityVal = Number(v.equity) || 0;
                const lockedUntil = v.lockedUntilTimestamp ?? 0;
                const isLocked = lockedUntil > nowMs;
                return (
                  <div key={`mob:${v.vaultAddress}`} className="px-4 py-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-text-primary">
                          Hyperliquid Vault
                        </div>
                        <div className="text-[10.5px] text-text-muted num-mono">
                          {shortenAddress(v.vaultAddress, 8, 5)}
                        </div>
                      </div>
                      <div className="text-[13px] font-semibold text-text-primary shrink-0">
                        <HeroNumber value={equityVal} hideBalances={hideBalances} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="num-mono">
                        {isLocked ? (
                          <span className="text-risk-med font-semibold">
                            Locked s.d. {formatWibDateTime(lockedUntil)}
                          </span>
                        ) : (
                          <span className="text-perp-long font-semibold">Unlocked</span>
                        )}
                      </span>
                      <a
                        href={getHyperliquidExplorerUrl(v.vaultAddress)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 py-1 text-text-secondary hover:text-accent-brand"
                      >
                        <span>Explorer</span>
                        <ExternalLink className="w-3 h-3 opacity-70" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
