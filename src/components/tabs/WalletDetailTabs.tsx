import { memo, useState } from 'react';
import type {
  ParsedPerpPosition,
  PositionOpenResult,
  SpotBalancesSummary,
  SpotMetaLookup,
} from '../../domain';
import type { OpenOrder, SubAccount, VaultEquity } from '../../schemas/hyperliquidApi';
import type { DetailTabId, LazyTabState } from '../../hooks/useSingleWalletData';
import { OpenOrdersTable, type OrderMarketFilter } from './OpenOrdersTable';
import { PerpPositionsTable } from './PerpPositionsTable';
import { SpotBalancesTable } from './SpotBalancesTable';
import { SubAccountsVaultsTab } from './SubAccountsVaultsTab';

interface WalletDetailTabsProps {
  activeTab: DetailTabId;
  onChangeTab: (tab: DetailTabId) => void;
  positions: readonly ParsedPerpPosition[];
  positionOpenMap: Readonly<Record<string, PositionOpenResult>>;
  isOpenTimesLoading: boolean;
  spotSummary: SpotBalancesSummary | null;
  spotLookup: SpotMetaLookup | null;
  allMids: Record<string, string>;
  openOrdersTab: LazyTabState<OpenOrder[]>;
  subAccountsTab: LazyTabState<{ subAccounts: SubAccount[]; vaults: VaultEquity[] }>;
  hideBalances: boolean;
  onMonitorSubAccount: (address: string, label: string) => void;
  onRetryTab: (tab: DetailTabId) => void;
}

export const WalletDetailTabs = memo(function WalletDetailTabs({
  activeTab,
  onChangeTab,
  positions,
  positionOpenMap,
  isOpenTimesLoading,
  spotSummary,
  spotLookup,
  allMids,
  openOrdersTab,
  subAccountsTab,
  hideBalances,
  onMonitorSubAccount,
  onRetryTab,
}: WalletDetailTabsProps) {
  const [orderFilter, setOrderFilter] = useState<OrderMarketFilter>('ALL');

  const spotCount = spotSummary
    ? spotSummary.balances.filter((b) => b.total > 1e-8).length
    : 0;
  const ordersCount =
    openOrdersTab.status === 'loaded' ? openOrdersTab.data.length : null;
  const subVaultCount =
    subAccountsTab.status === 'loaded'
      ? subAccountsTab.data.subAccounts.length + subAccountsTab.data.vaults.length
      : null;

  const tabs: ReadonlyArray<{ id: DetailTabId; label: string; count: number | null }> = [
    { id: 'perp', label: 'Perp Positions', count: positions.length },
    { id: 'spot', label: 'Spot Balances', count: spotCount },
    { id: 'orders', label: 'Open Orders', count: ordersCount },
    { id: 'subaccounts', label: 'Sub-Accounts & Vaults', count: subVaultCount },
  ];

  return (
    <section
      aria-label="Panel Detail Posisi, Saldo & Order"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] overflow-hidden"
    >
      {/* 52px Tab Bar with surgical #D4F63D active underline */}
      <div className="min-h-[52px] px-6 border-b border-white/[0.04] flex flex-wrap items-center justify-between gap-4">
        <div role="tablist" className="flex items-center gap-6 overflow-x-auto">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => onChangeTab(tab.id)}
                className={`relative h-[52px] inline-flex items-center gap-2 text-[13px] transition-colors cursor-pointer shrink-0 ${
                  isActive
                    ? 'font-semibold text-[#F5F7FA]'
                    : 'font-normal text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== null ? (
                  <span
                    className={`tabular-nums-strict text-[12px] ${
                      isActive ? 'text-[#8B94A3]' : 'text-[#5A6372]'
                    }`}
                  >
                    {tab.count}
                  </span>
                ) : null}
                {isActive ? (
                  <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#D4F63D] rounded-full" />
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Contextual Right Metadata / Filter (Frame 1 v2 & Frame 2) */}
        <div className="flex items-center gap-3 text-[11px] text-[#5A6372]">
          {activeTab === 'perp' ? (
            <span>Lazy-loaded · Mark = posVal / |szi|</span>
          ) : activeTab === 'spot' ? (
            <span>Pemetaan ticker spotMeta · Estimasi via allMids</span>
          ) : activeTab === 'orders' ? (
            <div className="flex items-center gap-2">
              {(['ALL', 'PERP', 'SPOT'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setOrderFilter(opt)}
                  className={`px-2.5 py-1 rounded-[6px] text-[11px] transition-colors cursor-pointer ${
                    orderFilter === opt
                      ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                      : 'text-[#6E7785] hover:text-[#E5E7EB]'
                  }`}
                >
                  {opt === 'ALL' ? 'All' : opt === 'PERP' ? 'Perp' : 'Spot'}
                </button>
              ))}
              {ordersCount !== null ? (
                <span className="pl-1 tabular-nums-strict">· {ordersCount} order aktif</span>
              ) : null}
            </div>
          ) : (
            <span>
              {subAccountsTab.status === 'loaded'
                ? `${subAccountsTab.data.subAccounts.length} sub-account · ${subAccountsTab.data.vaults.length} vault`
                : 'Lazy-loaded saat tab dibuka'}
            </span>
          )}
        </div>
      </div>

      {/* Tab Panel Body */}
      <div className="pb-2">
        {activeTab === 'perp' ? (
          <PerpPositionsTable
            positions={positions}
            positionOpenMap={positionOpenMap}
            isOpenTimesLoading={isOpenTimesLoading}
            hideBalances={hideBalances}
          />
        ) : activeTab === 'spot' && spotSummary ? (
          <SpotBalancesTable
            spotSummary={spotSummary}
            spotLookup={spotLookup}
            hideBalances={hideBalances}
          />
        ) : activeTab === 'orders' ? (
          <OpenOrdersTable
            tabState={openOrdersTab}
            filter={orderFilter}
            spotLookup={spotLookup}
            allMids={allMids}
            hideBalances={hideBalances}
            onRetry={() => onRetryTab('orders')}
          />
        ) : (
          <SubAccountsVaultsTab
            tabState={subAccountsTab}
            spotLookup={spotLookup}
            allMids={allMids}
            hideBalances={hideBalances}
            onMonitorSubAccount={onMonitorSubAccount}
            onRetry={() => onRetryTab('subaccounts')}
          />
        )}
      </div>
    </section>
  );
});
