import { memo, useState } from 'react';
import { Layers } from 'lucide-react';
import type {
  NetSpotFlowSummary,
  ParsedLedgerTransfer,
  ParsedPerpPosition,
  PositionOpenResult,
  SequencedFill,
  SpotBalancesSummary,
  SpotMetaLookup,
} from '../../domain';
import type { OpenOrder, SubAccount, VaultEquity } from '../../schemas/hyperliquidApi';
import type { DetailTabId, LazyTabState } from '../../hooks/useSingleWalletData';
import { TodayFillsPanel } from '../activity/TodayFillsPanel';
import { TodayTransfersPanel } from '../activity/TodayTransfersPanel';
import { SegmentedControl, type SegmentedOption } from '../ui/Primitives';
import { OpenOrdersTable, type OrderMarketFilter } from './OpenOrdersTable';
import { PerpPositionsTable } from './PerpPositionsTable';
import { SpotBalancesTable } from './SpotBalancesTable';
import { SubAccountsVaultsTab } from './SubAccountsVaultsTab';

export type WalletPanelTabId = DetailTabId | 'activity';
type ActivitySubView = 'both' | 'fills' | 'transfers';

interface WalletDetailTabsProps {
  walletAddress: string;
  activeTab: WalletPanelTabId;
  onChangeTab: (tab: WalletPanelTabId) => void;
  positions: readonly ParsedPerpPosition[];
  positionOpenMap: Readonly<Record<string, PositionOpenResult>>;
  isOpenTimesLoading: boolean;
  spotSummary: SpotBalancesSummary | null;
  spotLookup: SpotMetaLookup | null;
  allMids: Record<string, string>;
  openOrdersTab: LazyTabState<OpenOrder[]>;
  subAccountsTab: LazyTabState<{ subAccounts: SubAccount[]; vaults: VaultEquity[] }>;
  todayFills: readonly SequencedFill[];
  startOfTodayWibMs: number;
  netSpotFlow: NetSpotFlowSummary | null;
  todayTransfers: readonly ParsedLedgerTransfer[];
  hideBalances: boolean;
  onMonitorSubAccount: (address: string, label: string) => void;
  onMonitorAddress: (address: string) => void;
  onRetryTab: (tab: DetailTabId) => void;
}

const ORDER_FILTER_OPTIONS: readonly SegmentedOption<OrderMarketFilter>[] = [
  { value: 'ALL', label: 'Semua' },
  { value: 'PERP', label: 'Perp' },
  { value: 'SPOT', label: 'Spot' },
];

const ACTIVITY_SUB_OPTIONS: readonly SegmentedOption<ActivitySubView>[] = [
  { value: 'both', label: 'Gabungan' },
  { value: 'fills', label: 'Transaksi' },
  { value: 'transfers', label: 'Transfer' },
];

/**
 * Row 3 of Detail Wallet Left Column — Full-Width Consolidated Tabbed Table Panel.
 * Houses all 5 wallet detail sections in ONE unified bento frame:
 * `Perp Positions` | `Spot Balances` | `Open Orders` | `Transaksi & Transfer Hari Ini` | `Sub-Accounts`
 */
export const WalletDetailTabs = memo(function WalletDetailTabs({
  walletAddress,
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
  todayFills,
  startOfTodayWibMs,
  netSpotFlow,
  todayTransfers,
  hideBalances,
  onMonitorSubAccount,
  onMonitorAddress,
  onRetryTab,
}: WalletDetailTabsProps) {
  const [orderFilter, setOrderFilter] = useState<OrderMarketFilter>('ALL');
  const [activitySubView, setActivitySubView] = useState<ActivitySubView>('both');

  const spotCount = spotSummary
    ? spotSummary.balances.filter((b) => b.total > 1e-8).length
    : 0;
  const ordersCount =
    openOrdersTab.status === 'loaded' ? openOrdersTab.data.length : null;
  const subVaultCount =
    subAccountsTab.status === 'loaded'
      ? subAccountsTab.data.subAccounts.length + subAccountsTab.data.vaults.length
      : null;
  const activityCount = todayFills.length + todayTransfers.length;

  const tabs: ReadonlyArray<{
    id: WalletPanelTabId;
    label: string;
    mobileLabel: string;
    count: number | null;
  }> = [
    { id: 'perp', label: 'Perp Positions', mobileLabel: 'Perp', count: positions.length },
    { id: 'spot', label: 'Spot Balances', mobileLabel: 'Spot', count: spotCount },
    { id: 'orders', label: 'Open Orders', mobileLabel: 'Orders', count: ordersCount },
    {
      id: 'activity',
      label: 'Transaksi & Transfer Hari Ini',
      mobileLabel: 'Aktivitas',
      count: activityCount,
    },
    { id: 'subaccounts', label: 'Sub-Accounts', mobileLabel: 'Sub-Akun', count: subVaultCount },
  ];

  return (
    <section
      aria-label="Panel Detail Posisi, Saldo, Order dan Aktivitas"
      className="flex flex-col min-w-0"
    >
      {/* Inline Header with Tabs + Contextual Right Filter */}
      <div className="px-3 sm:px-5 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-3 w-full sm:w-auto min-w-0 max-w-full overflow-x-auto no-scrollbar">
          <span className="hidden sm:flex w-8 h-8 rounded-[7px] bg-surface-elevated border border-border-default items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-accent-brand" aria-hidden="true" />
          </span>
          <div role="tablist" className="flex items-center gap-1 rounded-[7px] bg-surface-input border border-border-default p-0.5 shrink-0">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  onClick={() => onChangeTab(tab.id)}
                  className={`h-[36px] sm:h-[28px] px-3 sm:px-2.5 rounded-[5px] inline-flex items-center gap-1.5 text-[12px] sm:text-[11.5px] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-surface-elevated text-text-primary font-semibold border border-border-default'
                      : 'text-text-muted hover:text-text-primary border border-transparent'
                  }`}
                >
                  <span className="sm:hidden">{tab.mobileLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                  {tab.count !== null ? (
                    <span
                      className={`num-mono text-[10.5px] ${
                        isActive ? 'text-accent-brand font-semibold' : 'text-text-dim'
                      }`}
                    >
                      {tab.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Contextual Right Controls */}
        <div className="flex items-center gap-2 text-[11px] text-text-muted">
          {activeTab === 'orders' ? (
            <SegmentedControl
              options={ORDER_FILTER_OPTIONS}
              value={orderFilter}
              onChange={setOrderFilter}
              ariaLabel="Filter market open orders"
              size="xs"
            />
          ) : activeTab === 'activity' ? (
            <SegmentedControl
              options={ACTIVITY_SUB_OPTIONS}
              value={activitySubView}
              onChange={setActivitySubView}
              ariaLabel="Filter tampilan aktivitas hari ini"
              size="xs"
              accentActive
            />
          ) : activeTab === 'perp' ? (
            <span className="hidden sm:inline num-mono">Mark = posVal / |szi| · Live Est.</span>
          ) : activeTab === 'spot' ? (
            <span className="hidden sm:inline">spotMeta · Estimasi via allMids</span>
          ) : (
            <span className="hidden sm:inline">
              {subAccountsTab.status === 'loaded'
                ? `${subAccountsTab.data.subAccounts.length} sub · ${subAccountsTab.data.vaults.length} vault`
                : 'Lazy-loaded'}
            </span>
          )}
        </div>
      </div>

      {/* Active Tab Content */}
      <div className="min-w-0">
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
        ) : activeTab === 'activity' ? (
          <div
            className={
              activitySubView === 'both'
                ? 'grid grid-cols-1 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] divide-y xl:divide-y-0 xl:divide-x divide-white/[0.08]'
                : ''
            }
          >
            {activitySubView !== 'transfers' ? (
              <TodayFillsPanel
                walletAddress={walletAddress}
                todayFills={todayFills}
                spotLookup={spotLookup}
                allMids={allMids}
                startOfTodayWibMs={startOfTodayWibMs}
                netSpotFlow={netSpotFlow}
                hideBalances={hideBalances}
              />
            ) : null}
            {activitySubView !== 'fills' ? (
              <div id="today-transfers-panel" className="scroll-mt-16">
                <TodayTransfersPanel
                  transfers={todayTransfers}
                  hideBalances={hideBalances}
                  onMonitorAddress={onMonitorAddress}
                />
              </div>
            ) : null}
          </div>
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
