import { ExternalLink } from 'lucide-react';
import { getHyperliquidExplorerUrl } from '../../constants/explorers';
import { calculateSpotBalances, type SpotMetaLookup } from '../../domain';
import type { SubAccount, VaultEquity } from '../../schemas/hyperliquidApi';
import type { LazyTabState } from '../../hooks/useSingleWalletData';
import { formatCompactUsd, formatUsd, shortenAddress } from '../../utils/format';
import { formatWibDateTime } from '../../utils/timeWib';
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
      <div className="px-6 py-6 space-y-3">
        {[1, 2, 3].map((row) => (
          <div
            key={row}
            className="h-[48px] flex items-center justify-between gap-4 border-b border-white/[0.04] last:border-b-0"
          >
            <div className="h-4 w-44 rounded skeleton-shimmer" />
            <div className="h-3.5 w-24 rounded skeleton-shimmer" />
            <div className="h-3.5 w-24 rounded skeleton-shimmer" />
            <div className="h-3.5 w-28 rounded skeleton-shimmer" />
          </div>
        ))}
      </div>
    );
  }

  if (tabState.status === 'error') {
    return (
      <div className="px-6 py-10 text-center space-y-3">
        <p className="text-[13px] text-[#FCA5A5]">
          {tabState.error ?? 'Gagal memuat data Sub-Accounts & Vaults.'}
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
      <div className="px-6 py-12 text-center space-y-1.5">
        <p className="text-[13.5px] font-medium text-[#E5E7EB]">
          Tidak ditemukan Sub-Account maupun Vault Equity
        </p>
        <p className="text-[12px] text-[#5A6372]">
          Alamat ini tidak memiliki sub-account aktif dan tidak menyetor dana ke vault Hyperliquid.
        </p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-white/[0.04]">
      {/* Section 1: Sub-Accounts (Borderless, Zero Card-ception) */}
      <div>
        <div className="px-6 pt-5 pb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-semibold text-[#F5F7FA]">
            Sub-Accounts ({parsedSubs.length})
          </h3>
          <span className="text-[11px] text-[#5A6372] tabular-nums-strict">
            Total Ekuitas Sub-Account {formatCompactUsd(totalSubEquity, { hideBalances })} · Klik
            Pantau untuk inspeksi langsung
          </span>
        </div>

        {parsedSubs.length === 0 ? (
          <div className="px-6 pb-6 pt-2 text-[12px] text-[#5A6372]">
            Tidak ada sub-account terdaftar pada wallet ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse">
              <thead>
                <tr className="h-[36px] border-y border-white/[0.04] text-[10px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
                  <th className="pl-6 pr-2 text-left">SUB-ACCOUNT &amp; ALAMAT</th>
                  <th className="px-2 text-right">EKUITAS PERP</th>
                  <th className="px-2 text-right">EKUITAS SPOT</th>
                  <th className="px-2 text-right">POSISI AKTIF</th>
                  <th className="pl-2 pr-6 text-right">AKSI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {parsedSubs.map(({ sub, perpEq, spotEq, activePerps, activeSpots }) => (
                  <tr
                    key={sub.subAccountUser}
                    className="h-[54px] hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="pl-6 pr-2 align-middle">
                      <div className="text-[13px] font-semibold text-[#F5F7FA]">
                        {sub.name || 'Sub-Account'}
                      </div>
                      <div className="text-[11px] text-[#5A6372] tabular-nums-strict">
                        {shortenAddress(sub.subAccountUser, 10, 6)}
                      </div>
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] font-semibold text-[#F5F7FA]">
                      {perpEq > 0 ? (
                        formatUsd(perpEq, { hideBalances })
                      ) : (
                        <span className="text-[#5A6372] font-normal">$0.00</span>
                      )}
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[13px] text-[#8B94A3]">
                      {formatUsd(spotEq, { hideBalances })}
                    </td>

                    <td className="px-2 text-right align-middle tabular-nums-strict text-[12px] text-[#8B94A3]">
                      {activePerps} Perp · {activeSpots} Spot
                    </td>

                    <td className="pl-2 pr-6 text-right align-middle">
                      <button
                        type="button"
                        onClick={() =>
                          onMonitorSubAccount(
                            sub.subAccountUser.toLowerCase(),
                            sub.name || shortenAddress(sub.subAccountUser),
                          )
                        }
                        className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#E5E7EB] hover:text-[#F5F7FA] transition-colors cursor-pointer"
                      >
                        <span className="text-[#D4F63D] font-bold">+</span>
                        <span>Pantau Sub-Account</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 2: Vault Equities (Borderless) */}
      <div>
        <div className="px-6 pt-5 pb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-semibold text-[#F5F7FA]">
            Vault Equities ({vaults.length})
          </h3>
          <span className="text-[11px] text-[#5A6372] tabular-nums-strict">
            Total Ekuitas Vault {formatUsd(totalVaultEquity, { hideBalances })} · {vaults.length}{' '}
            vault aktif
          </span>
        </div>

        {vaults.length === 0 ? (
          <div className="px-6 pb-6 pt-2 text-[12px] text-[#5A6372]">
            Tidak ada saldo ekuitas di vault Hyperliquid.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse">
              <thead>
                <tr className="h-[36px] border-y border-white/[0.04] text-[10px] font-semibold uppercase tracking-[0.05em] text-[#5A6372]">
                  <th className="pl-6 pr-2 text-left">VAULT &amp; ALAMAT</th>
                  <th className="px-2 text-right">EKUITAS USD</th>
                  <th className="px-2 text-right">STATUS LOCK TIME</th>
                  <th className="pl-2 pr-6 text-right">EXPLORER</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {vaults.map((v) => {
                  const equityVal = Number(v.equity) || 0;
                  const lockedUntil = v.lockedUntilTimestamp ?? 0;
                  const isLocked = lockedUntil > nowMs;

                  return (
                    <tr
                      key={v.vaultAddress}
                      className="h-[54px] hover:bg-white/[0.02] transition-colors"
                    >
                      <td className="pl-6 pr-2 align-middle">
                        <div className="text-[13px] font-semibold text-[#F5F7FA]">
                          Hyperliquid Vault
                        </div>
                        <div className="text-[11px] text-[#5A6372] tabular-nums-strict">
                          {shortenAddress(v.vaultAddress, 10, 6)}
                        </div>
                      </td>

                      <td className="px-2 text-right align-middle text-[13px] font-semibold text-[#F5F7FA]">
                        <HeroNumber value={equityVal} hideBalances={hideBalances} />
                      </td>

                      <td className="px-2 text-right align-middle text-[12px] tabular-nums-strict">
                        {isLocked ? (
                          <span>
                            <span className="text-[#EAB308] font-medium">Locked</span>
                            <span className="text-[#6E7785]">
                              {' '}
                              · s.d. {formatWibDateTime(lockedUntil)}
                            </span>
                          </span>
                        ) : (
                          <span>
                            <span className="text-[#22C55E] font-medium">Unlocked</span>
                            <span className="text-[#6E7785]"> · Siap ditarik</span>
                          </span>
                        )}
                      </td>

                      <td className="pl-2 pr-6 text-right align-middle">
                        <a
                          href={getHyperliquidExplorerUrl(v.vaultAddress)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[12px] text-[#8B94A3] hover:text-[#F5F7FA] transition-colors"
                        >
                          <span>HL Explorer</span>
                          <ExternalLink className="w-3 h-3 opacity-70" />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
