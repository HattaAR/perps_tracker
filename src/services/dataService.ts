import type {
  AllMids,
  BorrowLendUserState,
  ClearinghouseState,
  MetaAndAssetCtxs,
  OpenOrder,
  PerpDexs,
  Portfolio,
  RawFill,
  RawLedgerUpdate,
  SpotClearinghouseState,
  SpotMeta,
  SpotMetaAndAssetCtxs,
  SubAccounts,
  UserAbstractionMode,
  VaultEquity,
} from '../schemas/hyperliquidApi';
import {
  HyperliquidClient,
  type HyperliquidClientOptions,
  type RequestOptions,
} from './hyperliquidClient';

/** TTL for `borrowLendUserState` per tech-spec.md (1 hour). */
export const BORROW_LEND_TTL_MS = 60 * 60 * 1000;

export interface CachedResult<T> {
  data: T;
  fetchedAt: number;
  fromCache: boolean;
}

export interface MultiDexClearinghouseStates {
  main: ClearinghouseState;
  hip3: Record<string, ClearinghouseState>;
}

/**
 * Abstract DataService interface isolating UI & domain hooks from direct REST calls
 * (ready for Phase 2 LocalCollectorDataService drop-in replacement).
 */
export interface DataService {
  getClearinghouseState(
    user: string,
    options?: RequestOptions & { dex?: string },
  ): Promise<ClearinghouseState>;
  getAllClearinghouseStates(
    user: string,
    hip3Dexs?: readonly string[],
    options?: RequestOptions,
  ): Promise<MultiDexClearinghouseStates>;
  getSpotClearinghouseState(
    user: string,
    options?: RequestOptions,
  ): Promise<SpotClearinghouseState>;
  getAllMids(options?: RequestOptions & { dex?: string }): Promise<AllMids>;
  getSpotMeta(options?: RequestOptions): Promise<SpotMeta>;
  getSpotMetaAndAssetCtxs(options?: RequestOptions): Promise<SpotMetaAndAssetCtxs>;
  getMetaAndAssetCtxs(options?: RequestOptions & { dex?: string }): Promise<MetaAndAssetCtxs>;
  getPerpDexs(options?: RequestOptions): Promise<PerpDexs>;
  getUserAbstraction(user: string, options?: RequestOptions): Promise<UserAbstractionMode>;
  getBorrowLendUserState(
    user: string,
    options?: RequestOptions & { forceRefresh?: boolean },
  ): Promise<BorrowLendUserState>;
  getBorrowLendUserStateWithMeta(
    user: string,
    options?: RequestOptions & { forceRefresh?: boolean },
  ): Promise<CachedResult<BorrowLendUserState>>;
  getBorrowLendCacheMeta(user: string): { fetchedAt: number } | null;
  getPortfolio(user: string, options?: RequestOptions): Promise<Portfolio>;
  getOpenOrders(
    user: string,
    options?: RequestOptions & { dex?: string; useFrontend?: boolean },
  ): Promise<OpenOrder[]>;
  getUserSubAccounts(user: string, options?: RequestOptions): Promise<SubAccounts>;
  getUserVaultEquities(user: string, options?: RequestOptions): Promise<VaultEquity[]>;
  getUserFills(
    user: string,
    options?: RequestOptions & { aggregateByTime?: boolean },
  ): Promise<RawFill[]>;
  getUserFillsByTime(
    user: string,
    params: {
      startTime: number;
      endTime?: number;
      aggregateByTime?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<RawFill[]>;
  getUserNonFundingLedgerUpdates(
    user: string,
    params: {
      startTime: number;
      endTime?: number;
      signal?: AbortSignal;
    },
  ): Promise<RawLedgerUpdate[]>;
}

export interface DirectDataServiceOptions extends HyperliquidClientOptions {
  client?: HyperliquidClient;
  borrowLendTtlMs?: number;
  now?: () => number;
}

export class DirectHyperliquidDataService implements DataService {
  private readonly client: HyperliquidClient;
  private readonly borrowLendTtlMs: number;
  private readonly now: () => number;
  private readonly borrowLendCache = new Map<
    string,
    { data: BorrowLendUserState; fetchedAt: number }
  >();

  constructor(options: DirectDataServiceOptions = {}) {
    this.client = options.client ?? new HyperliquidClient(options);
    this.borrowLendTtlMs = options.borrowLendTtlMs ?? BORROW_LEND_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  clearBorrowLendCache(user?: string): void {
    if (user) {
      this.borrowLendCache.delete(user.trim().toLowerCase());
      return;
    }
    this.borrowLendCache.clear();
  }

  getBorrowLendCacheMeta(user: string): { fetchedAt: number } | null {
    const entry = this.borrowLendCache.get(user.trim().toLowerCase());
    if (!entry) return null;
    return { fetchedAt: entry.fetchedAt };
  }

  async getClearinghouseState(
    user: string,
    options?: RequestOptions & { dex?: string },
  ): Promise<ClearinghouseState> {
    return this.client.fetchClearinghouseState(user, options);
  }

  async getAllClearinghouseStates(
    user: string,
    hip3Dexs: readonly string[] = [],
    options?: RequestOptions,
  ): Promise<MultiDexClearinghouseStates> {
    const uniqueDexs = Array.from(
      new Set(hip3Dexs.map((dex) => dex.trim()).filter((dex) => dex.length > 0)),
    );
    const [main, ...hip3States] = await Promise.all([
      this.client.fetchClearinghouseState(user, options),
      ...uniqueDexs.map((dex) =>
        this.client.fetchClearinghouseState(user, { ...options, dex }),
      ),
    ]);

    const hip3: Record<string, ClearinghouseState> = {};
    uniqueDexs.forEach((dex, index) => {
      const state = hip3States[index];
      if (state) {
        hip3[dex] = state;
      }
    });

    return { main, hip3 };
  }

  async getSpotClearinghouseState(
    user: string,
    options?: RequestOptions,
  ): Promise<SpotClearinghouseState> {
    return this.client.fetchSpotClearinghouseState(user, options);
  }

  async getAllMids(options?: RequestOptions & { dex?: string }): Promise<AllMids> {
    return this.client.fetchAllMids(options);
  }

  async getSpotMeta(options?: RequestOptions): Promise<SpotMeta> {
    return this.client.fetchSpotMeta(options);
  }

  async getSpotMetaAndAssetCtxs(options?: RequestOptions): Promise<SpotMetaAndAssetCtxs> {
    return this.client.fetchSpotMetaAndAssetCtxs(options);
  }

  async getMetaAndAssetCtxs(
    options?: RequestOptions & { dex?: string },
  ): Promise<MetaAndAssetCtxs> {
    return this.client.fetchMetaAndAssetCtxs(options);
  }

  async getPerpDexs(options?: RequestOptions): Promise<PerpDexs> {
    return this.client.fetchPerpDexs(options);
  }

  async getUserAbstraction(user: string, options?: RequestOptions): Promise<UserAbstractionMode> {
    return this.client.fetchUserAbstraction(user, options);
  }

  async getBorrowLendUserStateWithMeta(
    user: string,
    options: RequestOptions & { forceRefresh?: boolean } = {},
  ): Promise<CachedResult<BorrowLendUserState>> {
    const key = user.trim().toLowerCase();
    const currentNow = this.now();
    const cached = this.borrowLendCache.get(key);

    if (
      !options.forceRefresh &&
      cached &&
      currentNow - cached.fetchedAt < this.borrowLendTtlMs
    ) {
      return {
        data: cached.data,
        fetchedAt: cached.fetchedAt,
        fromCache: true,
      };
    }

    const data = await this.client.fetchBorrowLendUserState(key, options);
    const fetchedAt = this.now();
    this.borrowLendCache.set(key, { data, fetchedAt });
    return {
      data,
      fetchedAt,
      fromCache: false,
    };
  }

  async getBorrowLendUserState(
    user: string,
    options?: RequestOptions & { forceRefresh?: boolean },
  ): Promise<BorrowLendUserState> {
    const result = await this.getBorrowLendUserStateWithMeta(user, options);
    return result.data;
  }

  async getPortfolio(user: string, options?: RequestOptions): Promise<Portfolio> {
    return this.client.fetchPortfolio(user, options);
  }

  async getOpenOrders(
    user: string,
    options?: RequestOptions & { dex?: string; useFrontend?: boolean },
  ): Promise<OpenOrder[]> {
    return this.client.fetchOpenOrders(user, options);
  }

  async getUserSubAccounts(user: string, options?: RequestOptions): Promise<SubAccounts> {
    return this.client.fetchUserSubAccounts(user, options);
  }

  async getUserVaultEquities(user: string, options?: RequestOptions): Promise<VaultEquity[]> {
    return this.client.fetchUserVaultEquities(user, options);
  }

  async getUserFills(
    user: string,
    options?: RequestOptions & { aggregateByTime?: boolean },
  ): Promise<RawFill[]> {
    return this.client.fetchUserFills(user, options);
  }

  async getUserFillsByTime(
    user: string,
    params: {
      startTime: number;
      endTime?: number;
      aggregateByTime?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<RawFill[]> {
    return this.client.fetchUserFillsByTime(user, params);
  }

  async getUserNonFundingLedgerUpdates(
    user: string,
    params: {
      startTime: number;
      endTime?: number;
      signal?: AbortSignal;
    },
  ): Promise<RawLedgerUpdate[]> {
    return this.client.fetchUserNonFundingLedgerUpdates(user, params);
  }
}

export function createDataService(options?: DirectDataServiceOptions): DirectHyperliquidDataService {
  return new DirectHyperliquidDataService(options);
}
