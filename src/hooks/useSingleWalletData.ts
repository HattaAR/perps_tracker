import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  buildSpotMetaLookup,
  calculateAccountEquity,
  calculateNetSpotFlowToday,
  calculateRealizedPnlToday,
  computeWalletTodaySummaryChunked,
  deriveWalletStatusBadge,
  fetchUserFillsByTimePaginated,
  findPositionOpenedAt,
  FUNDING_EXCLUDED_DISCLOSURE,
  getFillDedupeKey,
  HYPERLIQUID_FILLS_PAGE_LIMIT,
  isSnapshotForTodayWib,
  parseLedgerUpdates,
  parsePerpPositions,
  POSITION_OPEN_UNKNOWN_LABEL,
  recomputeWalletTodaySummaryFromDb,
  type AccountEquityResult,
  type NetSpotFlowSummary,
  type PaginatedFillsResult,
  type ParsedLedgerTransfer,
  type ParsedPerpPosition,
  type PositionOpenResult,
  type RealizedPnlScope,
  type RealizedPnlTodayResult,
  type SequencedFill,
  type SpotFlowDirection,
  type SpotMetaLookup,
  type WalletTodaySummary,
} from '../domain';
import {
  ensureWibDayRollover,
  isBorrowLendCacheFresh,
  isHip3ScanFresh,
  isUserAbstractionFresh,
  trackerDb,
  upsertFillsToday,
  upsertLedgerToday,
  type Hip3DexSeenEntry,
  type PositionOpenTimeRecord,
  type StoredLedgerRecord,
  type WalletSnapshotRecord,
} from '../db/trackerDb';
import type {
  BorrowLendUserState,
  ClearinghouseState,
  OpenOrder,
  Portfolio,
  PortfolioWindow,
  SpotClearinghouseState,
  SpotMeta,
  SubAccount,
  UserAbstractionMode,
  VaultEquity,
} from '../schemas/hyperliquidApi';
import {
  calculateRestWeight,
  HyperliquidApiError,
  HyperliquidSchemaError,
} from '../services/hyperliquidClient';
import { rateLimitQueue } from '../services/rateLimitQueue';
import {
  getSharedMarketMeta,
  sharedHyperliquidService,
  toStoredFillRecordsChunked,
} from '../services/watchlistSweep';
import { liveMidsStore } from '../store/liveMidsStore';
import { formatPositionDuration, getStartOfTodayWibMs, getWibDayKey } from '../utils/timeWib';
import { yieldToMainThread } from '../utils/yieldMainThread';
import { useThrottledValue } from './useThrottledValue';

/**
 * Hard cap on raw `fillsToday` rows loaded reactively into Detail UI (`TodayFillsPanel`
 * only displays up to 120 oid groups, so 600 newest fills keeps 10,000-fill MM wallets
 * instant < 5ms while full-day KPI totals come `O(1)` from chunked `walletSnapshots`).
 */
export const DETAIL_FILLS_LIVE_LIMIT = 600;

export type DetailTabId = 'perp' | 'spot' | 'orders' | 'subaccounts';
export type PortfolioPeriodKey = 'day' | 'week' | 'month' | 'allTime';
export type PortfolioScope = 'ALL' | 'PERP_ONLY';

export interface LazyTabState<T> {
  status: 'idle' | 'loading' | 'loaded' | 'error';
  data: T;
  error: string | null;
  fetchedAt: number | null;
}

export interface PortfolioPeriodSummary {
  day: number | null;
  week: number | null;
  month: number | null;
  allTime: number | null;
}

export interface SingleWalletViewModel {
  address: string;
  isLoading: boolean;
  isRefreshing: boolean;
  isFromCache: boolean;
  isBorrowLendLoading: boolean;
  isOpenTimesLoading: boolean;
  error: string | null;
  borrowLendError: string | null;
  lastUpdatedAt: number | null;
  startOfTodayWibMs: number;
  mode: UserAbstractionMode | null;
  activeHip3Dexs: string[];
  spotLookup: SpotMetaLookup | null;
  allMids: Record<string, string>;
  equity: AccountEquityResult | null;
  positions: ParsedPerpPosition[];
  positionOpenMap: Record<string, PositionOpenResult>;
  mainPerpUPnlUsd: number;
  hip3PerpUPnlUsd: number;
  totalPerpUPnlUsd: number;
  portfolio: Portfolio | null;
  portfolioAllSummary: PortfolioPeriodSummary;
  portfolioPerpSummary: PortfolioPeriodSummary;
  todayFills: SequencedFill[];
  fillsPagination: PaginatedFillsResult | null;
  realizedPnlAll: RealizedPnlTodayResult | null;
  realizedPnlPerp: RealizedPnlTodayResult | null;
  netSpotFlow: NetSpotFlowSummary | null;
  todayTransfers: ParsedLedgerTransfer[];
  openOrdersTab: LazyTabState<OpenOrder[]>;
  subAccountsTab: LazyTabState<{ subAccounts: SubAccount[]; vaults: VaultEquity[] }>;
  isWalletIdle: boolean;
  refresh: () => void;
  ensureTabLoaded: (tab: DetailTabId) => void;
  getPortfolioWindow: (period: PortfolioPeriodKey, scope: PortfolioScope) => PortfolioWindow | null;
}

function extractPortfolioLatestPnl(
  portfolio: Portfolio | null,
  key: string,
): number | null {
  if (!portfolio) return null;
  const entry = portfolio.find(([period]) => period === key);
  if (!entry) return null;
  const history = entry[1].pnlHistory;
  if (history.length === 0) return 0;
  const latest = Number(history[history.length - 1]![1]);
  return Number.isFinite(latest) ? latest : null;
}

function extractPortfolioLatestAccountValue(portfolio: Portfolio | null): number | null {
  if (!portfolio) return null;
  const dayEntry = portfolio.find(([period]) => period === 'day');
  if (!dayEntry) return null;
  const history = dayEntry[1].accountValueHistory;
  if (history.length === 0) return null;
  const latest = Number(history[history.length - 1]![1]);
  return Number.isFinite(latest) ? latest : null;
}

function formatFriendlyError(err: unknown): string {
  if (err instanceof HyperliquidApiError) {
    if (err.status === 429) {
      return 'Batas kuota API Hyperliquid (HTTP 429) tercapai sementara. Antrean sedang menerapkan backoff otomatis.';
    }
    return `Gagal memuat data dari Hyperliquid API (HTTP ${err.status} pada ${err.endpointType}).`;
  }
  if (err instanceof HyperliquidSchemaError) {
    return `Format respons Hyperliquid tidak sesuai skema pada ${err.endpointType}.`;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError') return '';
    return `Koneksi ke Hyperliquid API gagal: ${err.message}`;
  }
  return 'Terjadi kesalahan tidak terduga saat memuat data wallet.';
}

function buildCachedEquity(snap: WalletSnapshotRecord): AccountEquityResult {
  const requiresBorrowLend =
    snap.mode === 'unifiedAccount' || snap.mode === 'portfolioMargin';

  return {
    mode: snap.mode,
    accountValueUsd: snap.accountValueUsd,
    mainPerpAccountValueUsd: requiresBorrowLend
      ? 0
      : Math.max(0, snap.accountValueUsd - snap.spotTotalUsd),
    hip3PerpAccountValueUsd: 0,
    withdrawableUsd: null,
    spotTotalUsd: snap.spotTotalUsd,
    spotStableUsd: snap.spotStableUsd,
    spotNonStableUsd: snap.spotNonStableUsd,
    netBorrowLendUsd: snap.netBorrowLendUsd,
    borrowLendSummary: {
      entries: [],
      totalSupplyUsd: Math.max(0, snap.netBorrowLendUsd),
      totalBorrowUsd: Math.max(0, -snap.netBorrowLendUsd),
      netBorrowLendUsd: snap.netBorrowLendUsd,
      unpricedTokens: [],
    },
    spotSummary: {
      balances: snap.spotBalances,
      spotTotalUsd: snap.spotTotalUsd,
      spotStableUsd: snap.spotStableUsd,
      spotNonStableUsd: snap.spotNonStableUsd,
      unpricedTokens: [],
    },
    requiresBorrowLend,
    equityCompleteness: snap.equityCompleteness,
    balanceStatus: snap.balanceStatus,
    reconciliationDeltaUsd: null,
  };
}

function buildRealizedPnlFromSnapshot(
  snap: WalletSnapshotRecord,
  scope: RealizedPnlScope,
  startOfTodayWibMs: number,
  fillCountHint: number,
): RealizedPnlTodayResult {
  const all = Number.isFinite(snap.realizedPnlTodayAllUsd ?? 0)
    ? (snap.realizedPnlTodayAllUsd ?? 0)
    : 0;
  const perp = Number.isFinite(snap.realizedPnlTodayPerpUsd ?? 0)
    ? (snap.realizedPnlTodayPerpUsd ?? 0)
    : 0;
  const spot = all - perp;

  return {
    scope,
    startOfTodayWibMs,
    selectedRealizedPnlUsd: scope === 'PERP_ONLY' ? perp : all,
    allRealizedPnlUsd: all,
    perpRealizedPnlUsd: perp,
    spotRealizedPnlUsd: spot,
    outcomeRealizedPnlUsd: 0,
    perpClosedPnlUsd: perp,
    spotClosedPnlUsd: spot,
    perpFeeUsd: 0,
    spotFeeUsd: 0,
    totalFeeUsd: 0,
    unpricedFeeCount: 0,
    fillCount: fillCountHint,
    disclosure: FUNDING_EXCLUDED_DISCLOSURE,
  };
}

function buildNetSpotFlowFromSnapshot(snap: WalletSnapshotRecord): NetSpotFlowSummary {
  const totalBuyUsd = Number.isFinite(snap.spotBuyTodayUsd ?? 0)
    ? (snap.spotBuyTodayUsd ?? 0)
    : 0;
  const totalSellUsd = Number.isFinite(snap.spotSellTodayUsd ?? 0)
    ? (snap.spotSellTodayUsd ?? 0)
    : 0;
  const totalNetFlowUsd = totalBuyUsd - totalSellUsd;
  const direction: SpotFlowDirection =
    totalNetFlowUsd > 1e-9
      ? 'Akumulasi'
      : totalNetFlowUsd < -1e-9
        ? 'Distribusi'
        : 'Netral';

  return {
    totalBuyUsd,
    totalSellUsd,
    totalNetFlowUsd,
    direction,
    byToken: Array.isArray(snap.spotFlowByTokenToday) ? snap.spotFlowByTokenToday : [],
  };
}

export function useSingleWalletData(
  address: string | null,
  activeTab: DetailTabId,
  isLeader = true,
): SingleWalletViewModel {
  const normalizedAddress = (address ?? '').trim().toLowerCase();

  const abortRef = useRef<AbortController | null>(null);
  const tabAbortRef = useRef<Record<string, AbortController>>({});
  const lastLoadedAddressRef = useRef<string | null>(null);

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [loadedAddress, setLoadedAddress] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(normalizedAddress));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isFromCache, setIsFromCache] = useState(false);
  const [isBorrowLendLoading, setIsBorrowLendLoading] = useState(false);
  const [isOpenTimesLoading, setIsOpenTimesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [borrowLendError, setBorrowLendError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [startOfTodayWibMs, setStartOfTodayWibMs] = useState<number>(() =>
    getStartOfTodayWibMs(),
  );

  const [mode, setMode] = useState<UserAbstractionMode | null>(null);
  const [spotLookup, setSpotLookup] = useState<SpotMetaLookup | null>(null);
  const [allMids, setAllMids] = useState<Record<string, string>>({});
  const [mainCh, setMainCh] = useState<ClearinghouseState | null>(null);
  const [hip3ChMap, setHip3ChMap] = useState<Record<string, ClearinghouseState>>({});
  const [spotState, setSpotState] = useState<SpotClearinghouseState | null>(null);
  const [borrowLendState, setBorrowLendState] = useState<BorrowLendUserState>(null);
  const [borrowLendFetchedAt, setBorrowLendFetchedAt] = useState<number | null>(null);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [fillsPagination, setFillsPagination] = useState<PaginatedFillsResult | null>(null);
  const [positionOpenMap, setPositionOpenMap] = useState<Record<string, PositionOpenResult>>({});

  const [openOrdersTab, setOpenOrdersTab] = useState<LazyTabState<OpenOrder[]>>({
    status: 'idle',
    data: [],
    error: null,
    fetchedAt: null,
  });

  const [subAccountsTab, setSubAccountsTab] = useState<
    LazyTabState<{ subAccounts: SubAccount[]; vaults: VaultEquity[] }>
  >({
    status: 'idle',
    data: { subAccounts: [], vaults: [] },
    error: null,
    fetchedAt: null,
  });

  // Reactive Dexie live queries (bounded `fillsToday` so 10,000-fill MM wallets never freeze UI!)
  const liveSnapshot = useLiveQuery(
    () => (normalizedAddress ? trackerDb.walletSnapshots.get(normalizedAddress) : undefined),
    [normalizedAddress],
    undefined,
  );

  const rawLiveDexieFills = useLiveQuery(
    async () => {
      if (!normalizedAddress) return [];
      const newestFirst = await trackerDb.fillsToday
        .where('[address+time]')
        .between(
          [normalizedAddress, startOfTodayWibMs],
          [normalizedAddress, Number.MAX_SAFE_INTEGER],
        )
        .reverse()
        .limit(DETAIL_FILLS_LIVE_LIMIT)
        .toArray();
      return newestFirst.reverse();
    },
    [normalizedAddress, startOfTodayWibMs],
    [],
  );
  const liveDexieFills = useThrottledValue(rawLiveDexieFills, 350);

  const liveDexieLedger = useLiveQuery(
    () =>
      normalizedAddress
        ? trackerDb.ledgerToday
            .where('[address+time]')
            .between(
              [normalizedAddress, startOfTodayWibMs],
              [normalizedAddress, Number.MAX_SAFE_INTEGER],
            )
            .reverse()
            .limit(300)
            .toArray()
        : [],
    [normalizedAddress, startOfTodayWibMs],
    [],
  );

  const livePortfolioRecord = useLiveQuery(
    () => (normalizedAddress ? trackerDb.portfolioCache.get(normalizedAddress) : undefined),
    [normalizedAddress],
    undefined,
  );

  const liveOpenTimeRecords = useLiveQuery(
    () =>
      normalizedAddress
        ? trackerDb.positionOpenTimes.where('address').equals(normalizedAddress).toArray()
        : [],
    [normalizedAddress],
    [],
  );

  const cachedSpotMetaRecord = useLiveQuery(
    () => trackerDb.metaCache.get('spotMeta'),
    [],
    undefined,
  );

  const effectiveSpotLookup = useMemo<SpotMetaLookup | null>(() => {
    if (spotLookup) return spotLookup;
    if (cachedSpotMetaRecord?.data) {
      return buildSpotMetaLookup(cachedSpotMetaRecord.data as SpotMeta);
    }
    return null;
  }, [spotLookup, cachedSpotMetaRecord]);

  const isLiveForCurrent = Boolean(normalizedAddress && loadedAddress === normalizedAddress);

  const activeHip3Dexs = useMemo(() => {
    if (isLiveForCurrent) {
      const liveDexs = Object.keys(hip3ChMap);
      if (liveDexs.length > 0) return liveDexs;
    }
    return liveSnapshot?.activeHip3Dexs.map((d) => d.dex) ?? [];
  }, [isLiveForCurrent, hip3ChMap, liveSnapshot]);

  // Core wallet fetch effect (2-Stage Progressive Load + Zero Cross-Wallet Stale Bleed):
  // - Passive Mode (`!isLeader`): reads purely from Dexie `useLiveQuery` with ZERO REST requests!
  // - Leader Mode (`isLeader`):
  //   * Immediately clears previous wallet's live state on address switch (zero stale bleed!)
  //   * Hydrates instantly from Dexie `walletSnapshots`
  //   * Stage 1 (Fast Core): fetches equity, positions, spot, portfolio -> renders in ~300–500ms!
  //   * Stage 2 (Non-Blocking On-Demand): fetches incremental fills (or full up to 5p for MM/cold start)
  //     + ledger + "Dibuka sejak", updating `walletSnapshots` daily summary chunked so MM KPIs stay exact!
  useEffect(() => {
    if (!normalizedAddress) {
      abortRef.current?.abort();
      Object.values(tabAbortRef.current).forEach((c) => c.abort());
      tabAbortRef.current = {};
      lastLoadedAddressRef.current = null;
      setLoadedAddress(null);
      setIsLoading(false);
      setIsRefreshing(false);
      setMainCh(null);
      setHip3ChMap({});
      setSpotState(null);
      setPortfolio(null);
      setFillsPagination(null);
      setPositionOpenMap({});
      setMode(null);
      setLastUpdatedAt(null);
      return;
    }

    abortRef.current?.abort();
    Object.values(tabAbortRef.current).forEach((c) => c.abort());
    tabAbortRef.current = {};

    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    const isAddressSwitch = lastLoadedAddressRef.current !== normalizedAddress;
    const isManualRefresh = refreshNonce > 0 && !isAddressSwitch;
    lastLoadedAddressRef.current = normalizedAddress;

    // Synchronously clear previous wallet's live state on switch so Wallet A NEVER bleeds into Wallet B!
    if (isAddressSwitch) {
      setLoadedAddress(null);
      setMode(null);
      setMainCh(null);
      setHip3ChMap({});
      setSpotState(null);
      setBorrowLendState(null);
      setBorrowLendFetchedAt(null);
      setPortfolio(null);
      setFillsPagination(null);
      setPositionOpenMap({});
      setLastUpdatedAt(null);
    }

    setError(null);
    setBorrowLendError(null);
    setOpenOrdersTab({ status: 'idle', data: [], error: null, fetchedAt: null });
    setSubAccountsTab({
      status: 'idle',
      data: { subAccounts: [], vaults: [] },
      error: null,
      fetchedAt: null,
    });

    const nowMs = Date.now();
    const todayStart = getStartOfTodayWibMs(nowMs);
    const todayKeyWib = getWibDayKey(todayStart);
    setStartOfTodayWibMs(todayStart);

    // Passive Mode: strictly read-only from Dexie IndexedDB (ZERO REST requests!)
    if (!isLeader) {
      setLoadedAddress(null);
      setMainCh(null);
      setHip3ChMap({});
      setSpotState(null);
      setPortfolio(null);
      setFillsPagination(null);
      setPositionOpenMap({});
      setMode(null);
      setIsLoading(false);
      setIsRefreshing(false);
      setIsFromCache(true);
      setIsBorrowLendLoading(false);
      setIsOpenTimesLoading(false);
      return () => {
        controller.abort();
      };
    }

    let cancelled = false;

    async function runLeaderWalletLoad() {
      let hydratedFromCache = false;
      let cachedSnapRecord: WalletSnapshotRecord | null = null;

      try {
        await ensureWibDayRollover(trackerDb, nowMs);
        const snap = await trackerDb.walletSnapshots.get(normalizedAddress);
        if (cancelled || signal.aborted) return;

        if (snap) {
          hydratedFromCache = true;
          cachedSnapRecord = snap;
          setMode(snap.mode);
          setBorrowLendState(snap.borrowLendState);
          setBorrowLendFetchedAt(snap.borrowLendFetchedAt);
          setLastUpdatedAt(snap.updatedAt);
          setIsFromCache(true);
          setIsLoading(false);
          setIsRefreshing(true);
        }
      } catch {
        // Proceed with live network load
      }

      if (!hydratedFromCache) {
        if (isManualRefresh) {
          setIsRefreshing(true);
        } else {
          setIsLoading(true);
          setIsFromCache(false);
        }
      }

      try {
        // =========================================================================
        // STAGE 1 — Fast Core (Equity, Positions, Spot, Portfolio): renders in ~300-500ms!
        // =========================================================================
        const meta = await getSharedMarketMeta(signal, false);
        if (cancelled || signal.aborted) return;
        setSpotLookup(meta.spotLookup);

        const needModeFetch =
          isManualRefresh ||
          !cachedSnapRecord ||
          !isUserAbstractionFresh(cachedSnapRecord, nowMs);

        const [
          freshMainMids,
          fetchedMode,
          fetchedMainCh,
          fetchedSpotState,
          fetchedPortfolio,
        ] = await Promise.all([
          rateLimitQueue
            .enqueue((sig) => sharedHyperliquidService.getAllMids({ signal: sig }), {
              lane: 'active',
              weight: calculateRestWeight('allMids'),
              signal,
            })
            .catch(() => meta.baseMids),
          needModeFetch
            ? rateLimitQueue.enqueue(
                (sig) =>
                  sharedHyperliquidService.getUserAbstraction(normalizedAddress, { signal: sig }),
                { lane: 'active', weight: calculateRestWeight('userAbstraction'), signal },
              )
            : Promise.resolve(cachedSnapRecord!.mode),
          rateLimitQueue.enqueue(
            (sig) =>
              sharedHyperliquidService.getClearinghouseState(normalizedAddress, { signal: sig }),
            { lane: 'active', weight: calculateRestWeight('clearinghouseState'), signal },
          ),
          rateLimitQueue.enqueue(
            (sig) =>
              sharedHyperliquidService.getSpotClearinghouseState(normalizedAddress, {
                signal: sig,
              }),
            { lane: 'active', weight: calculateRestWeight('spotClearinghouseState'), signal },
          ),
          rateLimitQueue.enqueue(
            (sig) => sharedHyperliquidService.getPortfolio(normalizedAddress, { signal: sig }),
            { lane: 'active', weight: calculateRestWeight('portfolio'), signal },
          ),
        ]);

        if (cancelled || signal.aborted) return;

        // Measured HIP-3 scan: only query known active DEXes when 24h scan is fresh (unless manual refresh)
        const runFullHip3Scan =
          isManualRefresh || !cachedSnapRecord || !isHip3ScanFresh(cachedSnapRecord, nowMs);
        const hip3Targets = runFullHip3Scan
          ? meta.hip3DexNames
          : (cachedSnapRecord?.activeHip3Dexs.map((d) => d.dex) ?? []);

        const hip3Results = await Promise.all(
          hip3Targets.map(async (dex) => {
            try {
              const ch = await rateLimitQueue.enqueue(
                (sig) =>
                  sharedHyperliquidService.getClearinghouseState(normalizedAddress, {
                    dex,
                    signal: sig,
                  }),
                { lane: 'active', weight: calculateRestWeight('clearinghouseState'), signal },
              );
              const hasActivePositions = ch.assetPositions.some(
                (p) => Math.abs(Number(p.position.szi)) > 1e-12,
              );
              const hasAccountValue = Math.abs(Number(ch.marginSummary.accountValue)) > 1e-6;
              return hasActivePositions || hasAccountValue ? ([dex, ch] as const) : null;
            } catch {
              return null;
            }
          }),
        );

        if (cancelled || signal.aborted) return;

        const activeHip3: Record<string, ClearinghouseState> = {};
        const activeHip3Seen: Hip3DexSeenEntry[] = [];
        const fetchTime = Date.now();
        for (const item of hip3Results) {
          if (item) {
            activeHip3[item[0]] = item[1];
            activeHip3Seen.push({ dex: item[0], lastSeenAt: fetchTime });
          }
        }

        const combinedMids: Record<string, string> = {
          ...meta.baseMids,
          ...freshMainMids,
        };
        liveMidsStore.applyMidsUpdate(combinedMids);

        let currentBlState: BorrowLendUserState = null;
        let currentBlFetchedAt: number | null = null;
        if (
          (fetchedMode === 'unifiedAccount' || fetchedMode === 'portfolioMargin') &&
          !isManualRefresh &&
          isBorrowLendCacheFresh(cachedSnapRecord, fetchTime)
        ) {
          currentBlState = cachedSnapRecord?.borrowLendState ?? null;
          currentBlFetchedAt = cachedSnapRecord?.borrowLendFetchedAt ?? null;
        }

        // Commit Stage 1 immediately -> User sees live KPIs, PnL Chart, Perp & Spot right away!
        setLoadedAddress(normalizedAddress);
        setMode(fetchedMode);
        setMainCh(fetchedMainCh);
        setHip3ChMap(activeHip3);
        setSpotState(fetchedSpotState);
        setPortfolio(fetchedPortfolio);
        setAllMids(combinedMids);
        setBorrowLendState(currentBlState);
        setBorrowLendFetchedAt(currentBlFetchedAt);
        setLastUpdatedAt(fetchTime);
        setIsFromCache(false);
        setIsLoading(false);

        const persistSnapshot = async (
          blData: BorrowLendUserState,
          blTime: number | null,
          summaryOverride?: {
            summary: WalletTodaySummary;
            lastFillSyncedAt: number | null;
            lastLedgerSyncedAt: number | null;
            lastActiveTime: number | null;
          },
        ) => {
          if (cancelled || signal.aborted) return;
          const latestExisting =
            (await trackerDb.walletSnapshots.get(normalizedAddress)) ?? cachedSnapRecord;

          const computedEquity = calculateAccountEquity({
            mode: fetchedMode,
            mainClearinghouse: fetchedMainCh,
            hip3Clearinghouses: activeHip3,
            spotState: fetchedSpotState,
            spotLookup: meta.spotLookup,
            allMids: combinedMids,
            borrowLendState: blData,
            borrowLendFetchedAt: blTime,
          });
          const parsedPos = parsePerpPositions({
            mainClearinghouse: fetchedMainCh,
            hip3Clearinghouses: activeHip3,
          });
          let perpLongUsd = 0;
          let perpShortUsd = 0;
          let perpUPnlUsd = 0;
          for (const pos of parsedPos) {
            if (pos.direction === 'LONG') perpLongUsd += pos.positionValueUsd;
            else perpShortUsd += pos.positionValueUsd;
            perpUPnlUsd += pos.unrealizedPnlUsd;
          }

          const hasExistingToday = isSnapshotForTodayWib(
            latestExisting,
            todayKeyWib,
            todayStart,
          );
          const summary = summaryOverride?.summary;

          const snapRecord: WalletSnapshotRecord = {
            address: normalizedAddress,
            updatedAt: Date.now(),
            mode: fetchedMode,
            modeFetchedAt: needModeFetch
              ? fetchTime
              : (latestExisting?.modeFetchedAt ?? fetchTime),
            activeHip3Dexs: activeHip3Seen,
            lastFullHip3ScanAt: runFullHip3Scan
              ? fetchTime
              : (latestExisting?.lastFullHip3ScanAt ?? fetchTime),
            borrowLendState: blData,
            borrowLendFetchedAt: blTime,
            equityCompleteness: computedEquity.equityCompleteness,
            balanceStatus: computedEquity.balanceStatus,
            accountValueUsd: computedEquity.accountValueUsd,
            perpLongUsd,
            perpShortUsd,
            perpUPnlUsd,
            spotTotalUsd: computedEquity.spotTotalUsd,
            spotStableUsd: computedEquity.spotStableUsd,
            spotNonStableUsd: computedEquity.spotNonStableUsd,
            netBorrowLendUsd: computedEquity.netBorrowLendUsd,
            positions: parsedPos,
            spotBalances: computedEquity.spotSummary.balances,
            statusBadge: deriveWalletStatusBadge({
              positions: parsedPos,
              perpLongUsd,
              perpShortUsd,
              spotNonStableUsd: computedEquity.spotNonStableUsd,
              spotBalances: computedEquity.spotSummary.balances,
            }),
            lastActiveTime:
              Math.max(
                summaryOverride?.lastActiveTime ?? 0,
                latestExisting?.lastActiveTime ?? 0,
              ) || null,
            lastFillSyncedAt:
              summaryOverride?.lastFillSyncedAt ?? latestExisting?.lastFillSyncedAt ?? null,
            lastLedgerSyncedAt:
              summaryOverride?.lastLedgerSyncedAt ?? latestExisting?.lastLedgerSyncedAt ?? null,
            dayKeyWib: summary
              ? summary.dayKeyWib
              : hasExistingToday
                ? todayKeyWib
                : null,
            todaySummaryDateWib: summary
              ? summary.todaySummaryDateWib
              : hasExistingToday
                ? todayStart
                : null,
            spotBuyTodayUsd: summary
              ? summary.spotBuyTodayUsd
              : hasExistingToday
                ? (latestExisting?.spotBuyTodayUsd ?? 0)
                : 0,
            spotSellTodayUsd: summary
              ? summary.spotSellTodayUsd
              : hasExistingToday
                ? (latestExisting?.spotSellTodayUsd ?? 0)
                : 0,
            netSpotFlowTodayUsd: summary
              ? summary.netSpotFlowTodayUsd
              : hasExistingToday
                ? (latestExisting?.netSpotFlowTodayUsd ?? 0)
                : 0,
            realizedPnlTodayAllUsd: summary
              ? summary.realizedPnlTodayAllUsd
              : hasExistingToday
                ? (latestExisting?.realizedPnlTodayAllUsd ?? 0)
                : 0,
            realizedPnlTodayPerpUsd: summary
              ? summary.realizedPnlTodayPerpUsd
              : hasExistingToday
                ? (latestExisting?.realizedPnlTodayPerpUsd ?? 0)
                : 0,
            spotFlowByTokenToday: summary
              ? summary.spotFlowByTokenToday
              : hasExistingToday
                ? (latestExisting?.spotFlowByTokenToday ?? [])
                : [],
          };

          await trackerDb.walletSnapshots.put(snapRecord).catch(() => {});
        };

        // Persist Stage 1 snapshot + portfolioCache immediately (keeps Overview & Passive tabs fresh)
        await Promise.all([
          trackerDb.portfolioCache
            .put({
              address: normalizedAddress,
              portfolio: fetchedPortfolio,
              fetchedAt: fetchTime,
            })
            .catch(() => {}),
          persistSnapshot(currentBlState, currentBlFetchedAt),
        ]);

        // Borrow/Lend for unifiedAccount / portfolioMargin via Lane 3 (TTL 1h, non-blocking)
        let latestBlState = currentBlState;
        let latestBlFetchedAt = currentBlFetchedAt;
        if (
          (fetchedMode === 'unifiedAccount' || fetchedMode === 'portfolioMargin') &&
          (isManualRefresh || currentBlFetchedAt === null)
        ) {
          setIsBorrowLendLoading(true);
          rateLimitQueue
            .enqueue(
              (sig) =>
                sharedHyperliquidService.getBorrowLendUserStateWithMeta(normalizedAddress, {
                  forceRefresh: isManualRefresh,
                  signal: sig,
                }),
              { lane: 'active', weight: calculateRestWeight('borrowLendUserState'), signal },
            )
            .then(async (blRes) => {
              if (cancelled || signal.aborted) return;
              latestBlState = blRes.data;
              latestBlFetchedAt = blRes.fetchedAt;
              setBorrowLendState(blRes.data);
              setBorrowLendFetchedAt(blRes.fetchedAt);
              setBorrowLendError(null);
              await persistSnapshot(blRes.data, blRes.fetchedAt);
            })
            .catch((err) => {
              if (cancelled || signal.aborted) return;
              const msg = formatFriendlyError(err);
              if (msg) setBorrowLendError(msg);
            })
            .finally(() => {
              if (!cancelled && !signal.aborted) {
                setIsBorrowLendLoading(false);
              }
            });
        } else {
          setIsBorrowLendLoading(false);
        }

        // =========================================================================
        // STAGE 2 — Non-Blocking Activity (Incremental Fills / Full MM On-Demand + Ledger + OpenTimes)
        // =========================================================================
        const hasTodayFillsCursor =
          !isManualRefresh &&
          cachedSnapRecord?.lastFillSyncedAt !== null &&
          cachedSnapRecord?.lastFillSyncedAt !== undefined &&
          cachedSnapRecord.lastFillSyncedAt >= todayStart;

        const fillsStartCursor = hasTodayFillsCursor
          ? cachedSnapRecord!.lastFillSyncedAt!
          : todayStart;

        const hasTodayLedgerCursor =
          !isManualRefresh &&
          cachedSnapRecord?.lastLedgerSyncedAt !== null &&
          cachedSnapRecord?.lastLedgerSyncedAt !== undefined &&
          cachedSnapRecord.lastLedgerSyncedAt >= todayStart;

        const ledgerStartCursor = hasTodayLedgerCursor
          ? cachedSnapRecord!.lastLedgerSyncedAt!
          : todayStart;

        const [fetchedLedgerRaw, paginatedTodayFills] = await Promise.all([
          rateLimitQueue.enqueue(
            (sig) =>
              sharedHyperliquidService.getUserNonFundingLedgerUpdates(normalizedAddress, {
                startTime: ledgerStartCursor,
                endTime: Date.now(),
                signal: sig,
              }),
            {
              lane: 'active',
              weight: calculateRestWeight('userNonFundingLedgerUpdates'),
              computeExtraWeight: (items) => Math.ceil(items.length / 20),
              signal,
            },
          ),
          fetchUserFillsByTimePaginated(
            (pageParams) =>
              rateLimitQueue.enqueue(
                (sig) =>
                  sharedHyperliquidService.getUserFillsByTime(normalizedAddress, {
                    ...pageParams,
                    signal: sig,
                  }),
                {
                  lane: 'active',
                  weight: calculateRestWeight('userFillsByTime'),
                  computeExtraWeight: (items) => Math.ceil(items.length / 20),
                  signal,
                },
              ),
            {
              startTime: fillsStartCursor,
              endTime: Date.now(),
              maxPages: 5,
              signal,
              yieldFn: () => yieldToMainThread(16, signal),
            },
          ),
        ]);

        if (cancelled || signal.aborted) return;

        setFillsPagination(paginatedTodayFills);

        const parsedTransfers = parseLedgerUpdates(fetchedLedgerRaw, normalizedAddress, {
          startOfTodayWibMs: todayStart,
        });

        const storedFills = await toStoredFillRecordsChunked(
          normalizedAddress,
          paginatedTodayFills.fills,
          meta.spotLookup,
          combinedMids,
          {
            chunkSize: 350,
            signal,
            yieldFn: () => yieldToMainThread(16, signal),
          },
        );
        if (cancelled || signal.aborted) return;

        const storedLedger: StoredLedgerRecord[] = parsedTransfers.map((tr, i) => ({
          address: normalizedAddress,
          hash: tr.hash,
          time: tr.time,
          deltaType: tr.deltaType,
          rawDelta: (fetchedLedgerRaw[i]?.delta ?? { type: tr.deltaType }) as Record<
            string,
            unknown
          >,
          badge: tr.badge,
          direction: tr.direction,
          token: tr.token,
          amount: tr.amount,
          usdcValue: tr.usdcValue,
          counterparty: tr.counterparty,
          isSelfTransfer: tr.isSelfTransfer,
          hasDestination: tr.hasDestination,
        }));

        await Promise.all([
          upsertFillsToday(trackerDb, storedFills, {
            chunkSize: 500,
            signal,
            yieldFn: () => yieldToMainThread(16, signal),
          }).catch(() => {}),
          upsertLedgerToday(trackerDb, storedLedger).catch(() => {}),
        ]);
        if (cancelled || signal.aborted) return;

        // Compute full-day summary chunked (critical for MM wallets whose background fills were skipped!)
        const snapNow = (await trackerDb.walletSnapshots.get(normalizedAddress)) ?? cachedSnapRecord;
        const snapHasTodaySummary = isSnapshotForTodayWib(snapNow, todayKeyWib, todayStart);

        let todaySummary: WalletTodaySummary;
        if (!hasTodayFillsCursor) {
          // Full fetch from 00:00 WIB (includes MM wallets opened on-demand & manual refresh)
          todaySummary = await computeWalletTodaySummaryChunked(storedFills, todayStart, {
            chunkSize: 350,
            signal,
            yieldFn: () => yieldToMainThread(16, signal),
          });
        } else if (storedFills.length > 0 || !snapHasTodaySummary) {
          todaySummary = await recomputeWalletTodaySummaryFromDb(
            trackerDb,
            normalizedAddress,
            todayStart,
            {
              chunkSize: 350,
              signal,
              yieldFn: () => yieldToMainThread(16, signal),
            },
          );
        } else {
          todaySummary = {
            dayKeyWib: todayKeyWib,
            todaySummaryDateWib: todayStart,
            spotBuyTodayUsd: snapNow?.spotBuyTodayUsd ?? 0,
            spotSellTodayUsd: snapNow?.spotSellTodayUsd ?? 0,
            netSpotFlowTodayUsd: snapNow?.netSpotFlowTodayUsd ?? 0,
            realizedPnlTodayAllUsd: snapNow?.realizedPnlTodayAllUsd ?? 0,
            realizedPnlTodayPerpUsd: snapNow?.realizedPnlTodayPerpUsd ?? 0,
            spotFlowByTokenToday: snapNow?.spotFlowByTokenToday ?? [],
            lastActiveTime: snapNow?.lastActiveTime ?? null,
          };
        }
        if (cancelled || signal.aborted) return;

        const latestFillTs =
          paginatedTodayFills.fills.length > 0
            ? paginatedTodayFills.fills[paginatedTodayFills.fills.length - 1]!.time
            : null;
        const latestTransferTs = parsedTransfers.length > 0 ? parsedTransfers[0]!.time : null;
        const stage2DoneAt = Date.now();

        await persistSnapshot(latestBlState, latestBlFetchedAt, {
          summary: todaySummary,
          lastFillSyncedAt: latestFillTs ?? stage2DoneAt,
          lastLedgerSyncedAt: stage2DoneAt,
          lastActiveTime:
            Math.max(
              latestFillTs ?? 0,
              todaySummary.lastActiveTime ?? 0,
              latestTransferTs ?? 0,
              snapNow?.lastActiveTime ?? 0,
            ) || null,
        });

        setIsRefreshing(false);

        // Resolve "Dibuka sejak" paced through Lane 3 (400 w/mnt)
        const parsedPositions = parsePerpPositions({
          mainClearinghouse: fetchedMainCh,
          hip3Clearinghouses: activeHip3,
        });

        if (parsedPositions.length > 0) {
          setIsOpenTimesLoading(true);
          const resolvedMap: Record<string, PositionOpenResult> = {};
          const unresolved: ParsedPerpPosition[] = [];

          for (const pos of parsedPositions) {
            const fromToday = findPositionOpenedAt(
              paginatedTodayFills.fills,
              pos.coin,
              pos.szi,
              { sourceOrder: 'ascending', nowMs: fetchTime },
            );
            if (fromToday.status === 'known') {
              resolvedMap[pos.coin] = fromToday;
            } else {
              unresolved.push(pos);
            }
          }

          if (Object.keys(resolvedMap).length > 0) {
            setPositionOpenMap((prev) => ({ ...prev, ...resolvedMap }));
          }

          if (unresolved.length > 0) {
            try {
              const fastFills = await rateLimitQueue.enqueue(
                (sig) =>
                  sharedHyperliquidService.getUserFills(normalizedAddress, {
                    aggregateByTime: false,
                    signal: sig,
                  }),
                {
                  lane: 'active',
                  weight: calculateRestWeight('userFills'),
                  computeExtraWeight: (items) => Math.ceil(items.length / 20),
                  signal,
                },
              );
              if (cancelled || signal.aborted) return;

              const fastSequenced: SequencedFill[] = [...fastFills]
                .reverse()
                .map((fill, idx) => ({ ...fill, responseSeq: idx }));

              const stillUnresolved: ParsedPerpPosition[] = [];
              for (const pos of unresolved) {
                const res = findPositionOpenedAt(fastSequenced, pos.coin, pos.szi, {
                  sourceOrder: 'ascending',
                  nowMs: fetchTime,
                });
                if (res.status === 'known') {
                  resolvedMap[pos.coin] = res;
                } else {
                  stillUnresolved.push(pos);
                }
              }

              setPositionOpenMap((prev) => ({ ...prev, ...resolvedMap }));

              if (
                stillUnresolved.length > 0 &&
                fastFills.length >= HYPERLIQUID_FILLS_PAGE_LIMIT
              ) {
                const deep = await fetchUserFillsByTimePaginated(
                  (pageParams) =>
                    rateLimitQueue.enqueue(
                      (sig) =>
                        sharedHyperliquidService.getUserFillsByTime(normalizedAddress, {
                          ...pageParams,
                          signal: sig,
                        }),
                      {
                        lane: 'active',
                        weight: calculateRestWeight('userFillsByTime'),
                        computeExtraWeight: (items) => Math.ceil(items.length / 20),
                        signal,
                      },
                    ),
                  {
                    startTime: 0,
                    endTime: fetchTime,
                    maxPages: 5,
                    signal,
                    yieldFn: () => yieldToMainThread(16, signal),
                  },
                );
                if (cancelled || signal.aborted) return;

                const seen = new Set<string>();
                const combined: SequencedFill[] = [];
                let seq = 0;
                for (const fill of deep.fills) {
                  const key = getFillDedupeKey(fill);
                  if (!seen.has(key)) {
                    seen.add(key);
                    combined.push({ ...fill, responseSeq: seq++ });
                  }
                }
                for (const fill of fastSequenced) {
                  const key = getFillDedupeKey(fill);
                  if (!seen.has(key)) {
                    seen.add(key);
                    combined.push({ ...fill, responseSeq: seq++ });
                  }
                }

                for (const pos of stillUnresolved) {
                  resolvedMap[pos.coin] = findPositionOpenedAt(combined, pos.coin, pos.szi, {
                    sourceOrder: 'ascending',
                    nowMs: fetchTime,
                  });
                }
              } else {
                for (const pos of stillUnresolved) {
                  resolvedMap[pos.coin] = {
                    status: 'unknown',
                    openedAt: null,
                    displayText: POSITION_OPEN_UNKNOWN_LABEL,
                    durationDisplay: formatPositionDuration(null, fetchTime),
                    openingFill: null,
                  };
                }
              }

              if (!cancelled && !signal.aborted) {
                setPositionOpenMap({ ...resolvedMap });
              }
            } catch {
              if (!cancelled && !signal.aborted) {
                for (const pos of unresolved) {
                  if (!resolvedMap[pos.coin]) {
                    resolvedMap[pos.coin] = {
                      status: 'unknown',
                      openedAt: null,
                      displayText: POSITION_OPEN_UNKNOWN_LABEL,
                      durationDisplay: '—',
                      openingFill: null,
                    };
                  }
                }
                setPositionOpenMap({ ...resolvedMap });
              }
            } finally {
              if (!cancelled && !signal.aborted) {
                setIsOpenTimesLoading(false);
              }
            }
          } else {
            setIsOpenTimesLoading(false);
          }

          const openRecords: PositionOpenTimeRecord[] = parsedPositions.map((pos) => {
            const info = resolvedMap[pos.coin];
            return {
              address: normalizedAddress,
              coin: pos.coin,
              openedAt: info?.openedAt ?? null,
              direction: pos.szi >= 0 ? 1 : -1,
              lastValidatedFillTime: fetchTime,
              status: info?.status ?? 'unknown',
            };
          });
          if (openRecords.length > 0) {
            await trackerDb.positionOpenTimes.bulkPut(openRecords).catch(() => {});
          }
        } else {
          setIsOpenTimesLoading(false);
        }
      } catch (err) {
        if (cancelled || signal.aborted) return;
        const msg = formatFriendlyError(err);
        if (msg) setError(msg);
        setIsLoading(false);
        setIsRefreshing(false);
        setIsBorrowLendLoading(false);
        setIsOpenTimesLoading(false);
      }
    }

    void runLeaderWalletLoad();

    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalizedAddress, refreshNonce, isLeader]);

  // Lazy-load tab fetcher (strictly disabled in Passive Mode)
  const ensureTabLoaded = useCallback(
    (tab: DetailTabId) => {
      if (!normalizedAddress || isLoading || !isLeader) return;

      if (tab === 'orders') {
        if (openOrdersTab.status === 'loading' || openOrdersTab.status === 'loaded') return;
        tabAbortRef.current.orders?.abort();
        const controller = new AbortController();
        tabAbortRef.current.orders = controller;

        setOpenOrdersTab((prev) => ({ ...prev, status: 'loading', error: null }));

        const dexList = activeHip3Dexs;
        Promise.all([
          rateLimitQueue.enqueue(
            (sig) =>
              sharedHyperliquidService.getOpenOrders(normalizedAddress, {
                useFrontend: true,
                signal: sig,
              }),
            { lane: 'active', weight: calculateRestWeight('frontendOpenOrders'), signal: controller.signal },
          ),
          ...dexList.map((dex) =>
            rateLimitQueue
              .enqueue(
                (sig) =>
                  sharedHyperliquidService.getOpenOrders(normalizedAddress, {
                    dex,
                    useFrontend: true,
                    signal: sig,
                  }),
                {
                  lane: 'active',
                  weight: calculateRestWeight('frontendOpenOrders'),
                  signal: controller.signal,
                },
              )
              .catch(() => [] as OpenOrder[]),
          ),
        ])
          .then((results) => {
            if (controller.signal.aborted) return;
            const seen = new Set<string>();
            const merged: OpenOrder[] = [];
            for (const list of results) {
              for (const order of list) {
                const key = `${order.coin}:${order.oid}`;
                if (!seen.has(key)) {
                  seen.add(key);
                  merged.push(order);
                }
              }
            }
            merged.sort((a, b) => b.timestamp - a.timestamp);
            setOpenOrdersTab({
              status: 'loaded',
              data: merged,
              error: null,
              fetchedAt: Date.now(),
            });
          })
          .catch((err) => {
            if (controller.signal.aborted) return;
            setOpenOrdersTab((prev) => ({
              ...prev,
              status: 'error',
              error: formatFriendlyError(err) || 'Gagal memuat open orders.',
            }));
          });
      }

      if (tab === 'subaccounts') {
        if (subAccountsTab.status === 'loading' || subAccountsTab.status === 'loaded') return;
        tabAbortRef.current.subaccounts?.abort();
        const controller = new AbortController();
        tabAbortRef.current.subaccounts = controller;

        setSubAccountsTab((prev) => ({ ...prev, status: 'loading', error: null }));

        Promise.all([
          rateLimitQueue.enqueue(
            (sig) => sharedHyperliquidService.getUserSubAccounts(normalizedAddress, { signal: sig }),
            { lane: 'active', weight: calculateRestWeight('subAccounts'), signal: controller.signal },
          ),
          rateLimitQueue.enqueue(
            (sig) =>
              sharedHyperliquidService.getUserVaultEquities(normalizedAddress, { signal: sig }),
            {
              lane: 'active',
              weight: calculateRestWeight('userVaultEquities'),
              signal: controller.signal,
            },
          ),
        ])
          .then(([subs, vaults]) => {
            if (controller.signal.aborted) return;
            setSubAccountsTab({
              status: 'loaded',
              data: {
                subAccounts: subs ?? [],
                vaults,
              },
              error: null,
              fetchedAt: Date.now(),
            });
          })
          .catch((err) => {
            if (controller.signal.aborted) return;
            setSubAccountsTab((prev) => ({
              ...prev,
              status: 'error',
              error: formatFriendlyError(err) || 'Gagal memuat sub-account dan vault.',
            }));
          });
      }
    },
    [
      normalizedAddress,
      isLoading,
      isLeader,
      openOrdersTab.status,
      subAccountsTab.status,
      activeHip3Dexs,
    ],
  );

  useEffect(() => {
    if (isLeader && !isLoading && !error && (activeTab === 'orders' || activeTab === 'subaccounts')) {
      ensureTabLoaded(activeTab);
    }
  }, [activeTab, isLeader, isLoading, error, ensureTabLoaded]);

  const effectivePortfolio =
    (isLiveForCurrent ? portfolio : null) ?? livePortfolioRecord?.portfolio ?? null;

  const equity = useMemo<AccountEquityResult | null>(() => {
    if (isLiveForCurrent && mode && mainCh && spotState && effectiveSpotLookup) {
      return calculateAccountEquity({
        mode,
        mainClearinghouse: mainCh,
        hip3Clearinghouses: hip3ChMap,
        spotState,
        spotLookup: effectiveSpotLookup,
        allMids,
        borrowLendState,
        borrowLendFetchedAt,
        portfolioDayLatestUsd: extractPortfolioLatestAccountValue(effectivePortfolio),
      });
    }
    if (liveSnapshot) {
      return buildCachedEquity(liveSnapshot);
    }
    return null;
  }, [
    isLiveForCurrent,
    mode,
    mainCh,
    hip3ChMap,
    spotState,
    effectiveSpotLookup,
    allMids,
    borrowLendState,
    borrowLendFetchedAt,
    effectivePortfolio,
    liveSnapshot,
  ]);

  const positions = useMemo<ParsedPerpPosition[]>(() => {
    if (isLiveForCurrent && mainCh) {
      const parsed = parsePerpPositions({
        mainClearinghouse: mainCh,
        hip3Clearinghouses: hip3ChMap,
      });
      return parsed.sort((a, b) => b.positionValueUsd - a.positionValueUsd);
    }
    if (liveSnapshot) {
      return [...liveSnapshot.positions].sort(
        (a, b) => b.positionValueUsd - a.positionValueUsd,
      );
    }
    return [];
  }, [isLiveForCurrent, mainCh, hip3ChMap, liveSnapshot]);

  const { mainPerpUPnlUsd, hip3PerpUPnlUsd, totalPerpUPnlUsd } = useMemo(() => {
    let mainSum = 0;
    let hip3Sum = 0;
    for (const pos of positions) {
      if (pos.isHip3) hip3Sum += pos.unrealizedPnlUsd;
      else mainSum += pos.unrealizedPnlUsd;
    }
    return {
      mainPerpUPnlUsd: mainSum,
      hip3PerpUPnlUsd: hip3Sum,
      totalPerpUPnlUsd: mainSum + hip3Sum,
    };
  }, [positions]);

  const effectiveFillsPagination = isLiveForCurrent ? fillsPagination : null;

  // Reactive Today Fills (bounded to newest 600 rows for instant UI rendering!)
  const todayFills = useMemo<SequencedFill[]>(() => {
    if (liveDexieFills.length > 0) {
      return liveDexieFills.map((f, idx) => ({
        coin: f.coin,
        px: f.px,
        sz: f.sz,
        side: f.side,
        time: f.time,
        startPosition: f.startPosition,
        dir: f.dir,
        closedPnl: f.closedPnl,
        hash: f.hash,
        oid: f.oid,
        crossed: true,
        fee: f.fee,
        feeToken: f.feeToken,
        tid: f.tid,
        responseSeq: f.responseSeq ?? idx,
      }));
    }
    if (effectiveFillsPagination && effectiveFillsPagination.fills.length > 0) {
      return effectiveFillsPagination.fills.slice(-DETAIL_FILLS_LIVE_LIMIT);
    }
    return [];
  }, [liveDexieFills, effectiveFillsPagination]);

  // Reactive Today Transfers from Dexie
  const todayTransfers = useMemo<ParsedLedgerTransfer[]>(() => {
    if (liveDexieLedger.length === 0) return [];
    const raw = liveDexieLedger.map((l) => ({
      time: l.time,
      hash: l.hash,
      delta: {
        type: l.deltaType,
        ...l.rawDelta,
      },
    }));
    return parseLedgerUpdates(raw, normalizedAddress, { startOfTodayWibMs });
  }, [liveDexieLedger, normalizedAddress, startOfTodayWibMs]);

  // Reactive Position Open Times map combining live resolution + Dexie cache (guarded by loadedAddress!)
  const effectivePositionOpenMap = useMemo<Record<string, PositionOpenResult>>(() => {
    const merged: Record<string, PositionOpenResult> = {};
    const now = Date.now();
    for (const rec of liveOpenTimeRecords) {
      merged[rec.coin] = {
        status: rec.status,
        openedAt: rec.openedAt,
        displayText: rec.status === 'known' ? null : POSITION_OPEN_UNKNOWN_LABEL,
        durationDisplay: formatPositionDuration(rec.openedAt, now),
        openingFill: null,
      };
    }
    return isLiveForCurrent ? { ...merged, ...positionOpenMap } : merged;
  }, [liveOpenTimeRecords, positionOpenMap, isLiveForCurrent]);

  // O(1) snapshot-backed daily KPIs when snapshot already holds today's chunked summary
  // (accurate for 10,000-fill MM wallets AND accurate in Passive Mode with `allMids = {}`!)
  const todayKeyWib = useMemo(() => getWibDayKey(startOfTodayWibMs), [startOfTodayWibMs]);
  const hasSnapshotTodaySummary = Boolean(
    liveSnapshot &&
      isSnapshotForTodayWib(liveSnapshot, todayKeyWib, startOfTodayWibMs) &&
      liveSnapshot.lastFillSyncedAt !== null &&
      liveSnapshot.lastFillSyncedAt >= startOfTodayWibMs,
  );

  const realizedPnlAll = useMemo<RealizedPnlTodayResult | null>(() => {
    if (hasSnapshotTodaySummary && liveSnapshot) {
      return buildRealizedPnlFromSnapshot(liveSnapshot, 'ALL', startOfTodayWibMs, todayFills.length);
    }
    if (!effectiveSpotLookup) return null;
    return calculateRealizedPnlToday(todayFills, effectiveSpotLookup, allMids, {
      startOfTodayWibMs,
      scope: 'ALL' as RealizedPnlScope,
    });
  }, [hasSnapshotTodaySummary, liveSnapshot, todayFills, effectiveSpotLookup, allMids, startOfTodayWibMs]);

  const realizedPnlPerp = useMemo<RealizedPnlTodayResult | null>(() => {
    if (hasSnapshotTodaySummary && liveSnapshot) {
      return buildRealizedPnlFromSnapshot(
        liveSnapshot,
        'PERP_ONLY',
        startOfTodayWibMs,
        todayFills.length,
      );
    }
    if (!effectiveSpotLookup) return null;
    return calculateRealizedPnlToday(todayFills, effectiveSpotLookup, allMids, {
      startOfTodayWibMs,
      scope: 'PERP_ONLY' as RealizedPnlScope,
    });
  }, [hasSnapshotTodaySummary, liveSnapshot, todayFills, effectiveSpotLookup, allMids, startOfTodayWibMs]);

  const netSpotFlow = useMemo<NetSpotFlowSummary | null>(() => {
    if (hasSnapshotTodaySummary && liveSnapshot) {
      return buildNetSpotFlowFromSnapshot(liveSnapshot);
    }
    if (!effectiveSpotLookup) return null;
    return calculateNetSpotFlowToday(todayFills, effectiveSpotLookup, allMids, {
      startOfTodayWibMs,
    });
  }, [hasSnapshotTodaySummary, liveSnapshot, todayFills, effectiveSpotLookup, allMids, startOfTodayWibMs]);

  const portfolioAllSummary = useMemo<PortfolioPeriodSummary>(
    () => ({
      day: extractPortfolioLatestPnl(effectivePortfolio, 'day'),
      week: extractPortfolioLatestPnl(effectivePortfolio, 'week'),
      month: extractPortfolioLatestPnl(effectivePortfolio, 'month'),
      allTime: extractPortfolioLatestPnl(effectivePortfolio, 'allTime'),
    }),
    [effectivePortfolio],
  );

  const portfolioPerpSummary = useMemo<PortfolioPeriodSummary>(
    () => ({
      day: extractPortfolioLatestPnl(effectivePortfolio, 'perpDay'),
      week: extractPortfolioLatestPnl(effectivePortfolio, 'perpWeek'),
      month: extractPortfolioLatestPnl(effectivePortfolio, 'perpMonth'),
      allTime: extractPortfolioLatestPnl(effectivePortfolio, 'perpAllTime'),
    }),
    [effectivePortfolio],
  );

  const getPortfolioWindow = useCallback(
    (period: PortfolioPeriodKey, scope: PortfolioScope): PortfolioWindow | null => {
      if (!effectivePortfolio) return null;
      const keyMap: Record<PortfolioPeriodKey, string> =
        scope === 'PERP_ONLY'
          ? {
              day: 'perpDay',
              week: 'perpWeek',
              month: 'perpMonth',
              allTime: 'perpAllTime',
            }
          : {
              day: 'day',
              week: 'week',
              month: 'month',
              allTime: 'allTime',
            };
      const targetKey = keyMap[period];
      const match = effectivePortfolio.find(([k]) => k === targetKey);
      return match ? match[1] : null;
    },
    [effectivePortfolio],
  );

  const effectiveIsLoading = isLoading && !liveSnapshot && !isLiveForCurrent;

  const isWalletIdle = useMemo(() => {
    if (effectiveIsLoading || error || !equity) return false;
    const hasOpenOrders =
      openOrdersTab.status === 'loaded' && openOrdersTab.data.length > 0;
    const hasNonStableSpot =
      equity.spotNonStableUsd > 1 ||
      equity.spotSummary.balances.some((b) => !b.isStablecoin && b.total > 1e-8 && b.valueUsd > 1);
    return (
      !hasNonStableSpot &&
      positions.length === 0 &&
      todayFills.length === 0 &&
      todayTransfers.length === 0 &&
      !hasOpenOrders
    );
  }, [
    effectiveIsLoading,
    error,
    equity,
    positions.length,
    todayFills.length,
    todayTransfers.length,
    openOrdersTab.status,
    openOrdersTab.data.length,
  ]);

  const refresh = useCallback(() => {
    if (!isLeader) return;
    setRefreshNonce((n) => n + 1);
  }, [isLeader]);

  return {
    address: normalizedAddress,
    isLoading: effectiveIsLoading,
    isRefreshing,
    isFromCache: !isLeader || (!isLiveForCurrent && Boolean(liveSnapshot)) || isFromCache,
    isBorrowLendLoading,
    isOpenTimesLoading,
    error,
    borrowLendError,
    lastUpdatedAt: (isLiveForCurrent ? lastUpdatedAt : null) ?? liveSnapshot?.updatedAt ?? null,
    startOfTodayWibMs,
    mode: (isLiveForCurrent ? mode : null) ?? liveSnapshot?.mode ?? null,
    activeHip3Dexs,
    spotLookup: effectiveSpotLookup,
    allMids,
    equity,
    positions,
    positionOpenMap: effectivePositionOpenMap,
    mainPerpUPnlUsd,
    hip3PerpUPnlUsd,
    totalPerpUPnlUsd,
    portfolio: effectivePortfolio,
    portfolioAllSummary,
    portfolioPerpSummary,
    todayFills,
    fillsPagination: effectiveFillsPagination,
    realizedPnlAll,
    realizedPnlPerp,
    netSpotFlow,
    todayTransfers,
    openOrdersTab,
    subAccountsTab,
    isWalletIdle,
    refresh,
    ensureTabLoaded,
    getPortfolioWindow,
  };
}
