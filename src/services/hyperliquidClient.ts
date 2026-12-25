import type { ZodType, ZodTypeDef } from 'zod';
import {
  AllMidsSchema,
  BorrowLendUserStateSchema,
  ClearinghouseStateSchema,
  MetaAndAssetCtxsSchema,
  OpenOrdersSchema,
  PerpDexsSchema,
  PortfolioSchema,
  RawFillSchema,
  SpotClearinghouseStateSchema,
  SpotMetaAndAssetCtxsSchema,
  SpotMetaSchema,
  SubAccountsSchema,
  UserAbstractionSchema,
  UserNonFundingLedgerUpdatesSchema,
  UserVaultEquitiesSchema,
  type AllMids,
  type BorrowLendUserState,
  type ClearinghouseState,
  type MetaAndAssetCtxs,
  type OpenOrder,
  type PerpDexs,
  type Portfolio,
  type RawFill,
  type RawLedgerUpdate,
  type SpotClearinghouseState,
  type SpotMeta,
  type SpotMetaAndAssetCtxs,
  type SubAccounts,
  type UserAbstractionMode,
  type VaultEquity,
} from '../schemas/hyperliquidApi';
import { throwIfAborted, yieldToMainThread } from '../utils/yieldMainThread';

export const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';
export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface HyperliquidClientOptions {
  baseUrl?: string;
  fetchFn?: FetchLike;
  /** Default per-request timeout in ms (default 20,000ms; set <= 0 to disable). */
  timeoutMs?: number;
}

export interface RequestOptions {
  signal?: AbortSignal;
  /** Optional per-request timeout override in ms. */
  timeoutMs?: number;
}

export class HyperliquidTimeoutError extends Error {
  readonly endpointType: string;
  readonly timeoutMs: number;

  constructor(endpointType: string, timeoutMs: number) {
    super(`Hyperliquid API request timed out after ${timeoutMs}ms on "${endpointType}"`);
    this.name = 'HyperliquidTimeoutError';
    this.endpointType = endpointType;
    this.timeoutMs = timeoutMs;
  }
}

export class HyperliquidApiError extends Error {
  readonly status: number;
  readonly endpointType: string;
  readonly retryAfterMs: number | null;
  readonly responseBody?: string;

  constructor(params: {
    message: string;
    status: number;
    endpointType: string;
    retryAfterMs?: number | null;
    responseBody?: string;
  }) {
    super(params.message);
    this.name = 'HyperliquidApiError';
    this.status = params.status;
    this.endpointType = params.endpointType;
    this.retryAfterMs = params.retryAfterMs ?? null;
    this.responseBody = params.responseBody;
  }
}

export class HyperliquidSchemaError extends Error {
  readonly endpointType: string;
  readonly issues: string[];

  constructor(endpointType: string, issues: string[]) {
    super(`Hyperliquid response validation failed for "${endpointType}": ${issues.join('; ')}`);
    this.name = 'HyperliquidSchemaError';
    this.endpointType = endpointType;
    this.issues = issues;
  }
}

const WEIGHT_2_ENDPOINTS = new Set([
  'l2Book',
  'allMids',
  'clearinghouseState',
  'orderStatus',
  'spotClearinghouseState',
  'exchangeStatus',
]);

const ITEM_PENALTY_ENDPOINTS = new Set([
  'userFills',
  'userFillsByTime',
  'userNonFundingLedgerUpdates',
]);

export function calculateRestWeight(endpointType: string, itemCount = 0): number {
  if (endpointType === 'userRole') return 60;
  const baseWeight = WEIGHT_2_ENDPOINTS.has(endpointType) ? 2 : 20;
  if (ITEM_PENALTY_ENDPOINTS.has(endpointType) && itemCount > 0) {
    return baseWeight + Math.ceil(itemCount / 20);
  }
  return baseWeight;
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const numericSeconds = Number(headerValue);
  if (Number.isFinite(numericSeconds) && numericSeconds >= 0) {
    return Math.round(numericSeconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

function isDevEnvironment(): boolean {
  try {
    return Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
  } catch {
    return false;
  }
}

function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

export const FAST_FILLS_VALIDATION_CHUNK_SIZE = 400;

/**
 * Ultra-fast structural guard matching `RawFillSchema.passthrough()` without invoking
 * full Zod object instantiation per item on 2,000–10,000 fill market-maker responses.
 * Unknown future fields are preserved natively (exact `.passthrough()` semantics).
 */
function isValidRawFillFast(value: unknown): value is RawFill {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.coin !== 'string' ||
    typeof obj.px !== 'string' ||
    typeof obj.sz !== 'string' ||
    typeof obj.side !== 'string' ||
    typeof obj.time !== 'number' ||
    typeof obj.startPosition !== 'string' ||
    typeof obj.dir !== 'string' ||
    typeof obj.closedPnl !== 'string' ||
    typeof obj.hash !== 'string' ||
    typeof obj.oid !== 'number' ||
    typeof obj.crossed !== 'boolean' ||
    typeof obj.fee !== 'string' ||
    typeof obj.tid !== 'number'
  ) {
    return false;
  }
  if (obj.feeToken !== undefined && typeof obj.feeToken !== 'string') return false;
  if (obj.cloid !== undefined && obj.cloid !== null && typeof obj.cloid !== 'string') return false;
  if (obj.twapId !== undefined && obj.twapId !== null && typeof obj.twapId !== 'number') {
    return false;
  }
  if (obj.builderFee !== undefined && typeof obj.builderFee !== 'string') return false;
  return true;
}

/**
 * Validates `userFills` / `userFillsByTime` responses safely without freezing the main thread:
 * 1. Verifies top-level array structure and validates the first item with `RawFillSchema.safeParse()`.
 * 2. Validates remaining items via lightweight native field checks in chunks (400 items) with
 *    main-thread yields between chunks for large payloads (> 400 fills).
 * 3. Falls back to `RawFillSchema.safeParse()` on any failing element to emit full Zod error details.
 */
export async function parseUserFillsBatchFast(
  rawJson: unknown,
  endpointType: string,
  options: {
    signal?: AbortSignal;
    chunkSize?: number;
    yieldFn?: () => Promise<void>;
  } = {},
): Promise<RawFill[]> {
  throwIfAborted(options.signal);

  if (!Array.isArray(rawJson)) {
    throw new HyperliquidSchemaError(endpointType, ['root: Expected array']);
  }
  if (rawJson.length === 0) {
    return [];
  }

  // Verify structural contract on first item using Zod `.passthrough().safeParse()`
  const firstCheck = RawFillSchema.safeParse(rawJson[0]);
  if (!firstCheck.success) {
    if (isDevEnvironment()) {
      console.warn(`[HyperliquidSchemaError] ${endpointType} (index 0):`, firstCheck.error.issues);
    }
    const issues = firstCheck.error.issues.map((issue) => {
      const path = ['0', ...issue.path].join('.');
      return `${path}: ${issue.message}`;
    });
    throw new HyperliquidSchemaError(endpointType, issues);
  }

  const chunkSize = Math.max(50, options.chunkSize ?? FAST_FILLS_VALIDATION_CHUNK_SIZE);
  const yieldFn = options.yieldFn ?? (() => yieldToMainThread(16, options.signal));
  const result: RawFill[] = new Array(rawJson.length);
  result[0] = firstCheck.data;

  for (let i = 1; i < rawJson.length; i++) {
    if (i % chunkSize === 0) {
      throwIfAborted(options.signal);
      await yieldFn();
    }

    const item = rawJson[i];
    if (isValidRawFillFast(item)) {
      result[i] = item;
    } else {
      const detailed = RawFillSchema.safeParse(item);
      if (!detailed.success) {
        if (isDevEnvironment()) {
          console.warn(
            `[HyperliquidSchemaError] ${endpointType} (index ${i}):`,
            detailed.error.issues,
          );
        }
        const issues = detailed.error.issues.map((issue) => {
          const path = [String(i), ...issue.path].join('.');
          return `${path}: ${issue.message}`;
        });
        throw new HyperliquidSchemaError(endpointType, issues);
      }
      result[i] = detailed.data;
    }
  }

  throwIfAborted(options.signal);
  return result;
}

export class HyperliquidClient {
  private readonly baseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly defaultTimeoutMs: number;

  constructor(options: HyperliquidClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? HYPERLIQUID_INFO_URL;
    this.fetchFn = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.defaultTimeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private async postInfoRaw(
    payload: Record<string, unknown> & { type: string },
    options: RequestOptions = {},
  ): Promise<unknown> {
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const callerSignal = options.signal;

    let effectiveSignal: AbortSignal | undefined = callerSignal;
    let timeoutController: AbortController | null = null;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    let detachCaller: (() => void) | null = null;

    if (timeoutMs > 0) {
      timeoutController = new AbortController();
      effectiveSignal = timeoutController.signal;

      if (callerSignal) {
        if (callerSignal.aborted) {
          timeoutController.abort();
        } else {
          const onCallerAbort = () => timeoutController?.abort();
          callerSignal.addEventListener('abort', onCallerAbort, { once: true });
          detachCaller = () => callerSignal.removeEventListener('abort', onCallerAbort);
        }
      }

      timeoutHandle = globalThis.setTimeout(() => {
        timedOut = true;
        timeoutController?.abort();
      }, timeoutMs);
    }

    let response: Response;
    try {
      response = await this.fetchFn(this.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: effectiveSignal,
      });
    } catch (err) {
      if (timedOut && !callerSignal?.aborted) {
        throw new HyperliquidTimeoutError(payload.type, timeoutMs);
      }
      throw err;
    } finally {
      if (timeoutHandle !== null) {
        globalThis.clearTimeout(timeoutHandle);
      }
      detachCaller?.();
    }

    if (!response.ok) {
      let responseBody: string | undefined;
      try {
        responseBody = await response.text();
      } catch {
        responseBody = undefined;
      }
      throw new HyperliquidApiError({
        message: `Hyperliquid API HTTP ${response.status} on "${payload.type}"`,
        status: response.status,
        endpointType: payload.type,
        retryAfterMs: parseRetryAfterMs(response.headers.get('Retry-After')),
        responseBody,
      });
    }

    return response.json();
  }

  async postInfo<T>(
    payload: Record<string, unknown> & { type: string },
    schema: ZodType<T, ZodTypeDef, unknown>,
    options: RequestOptions = {},
  ): Promise<T> {
    const rawJson: unknown = await this.postInfoRaw(payload, options);
    const parsed = schema.safeParse(rawJson);
    if (!parsed.success) {
      if (isDevEnvironment()) {
        console.warn(`[HyperliquidSchemaError] ${payload.type}:`, parsed.error.issues);
      }
      const issues = parsed.error.issues.map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
        return `${path}: ${issue.message}`;
      });
      throw new HyperliquidSchemaError(payload.type, issues);
    }

    return parsed.data;
  }

  async fetchClearinghouseState(
    user: string,
    options: RequestOptions & { dex?: string } = {},
  ): Promise<ClearinghouseState> {
    const payload: Record<string, unknown> & { type: string } = {
      type: 'clearinghouseState',
      user: normalizeAddress(user),
    };
    if (options.dex && options.dex.trim() !== '') {
      payload.dex = options.dex.trim();
    }
    return this.postInfo(payload, ClearinghouseStateSchema, options);
  }

  async fetchSpotClearinghouseState(
    user: string,
    options: RequestOptions = {},
  ): Promise<SpotClearinghouseState> {
    return this.postInfo(
      { type: 'spotClearinghouseState', user: normalizeAddress(user) },
      SpotClearinghouseStateSchema,
      options,
    );
  }

  async fetchAllMids(options: RequestOptions & { dex?: string } = {}): Promise<AllMids> {
    const payload: Record<string, unknown> & { type: string } = { type: 'allMids' };
    if (options.dex && options.dex.trim() !== '') {
      payload.dex = options.dex.trim();
    }
    return this.postInfo(payload, AllMidsSchema, options);
  }

  async fetchSpotMeta(options: RequestOptions = {}): Promise<SpotMeta> {
    return this.postInfo({ type: 'spotMeta' }, SpotMetaSchema, options);
  }

  async fetchSpotMetaAndAssetCtxs(options: RequestOptions = {}): Promise<SpotMetaAndAssetCtxs> {
    return this.postInfo({ type: 'spotMetaAndAssetCtxs' }, SpotMetaAndAssetCtxsSchema, options);
  }

  async fetchMetaAndAssetCtxs(
    options: RequestOptions & { dex?: string } = {},
  ): Promise<MetaAndAssetCtxs> {
    const payload: Record<string, unknown> & { type: string } = { type: 'metaAndAssetCtxs' };
    if (options.dex && options.dex.trim() !== '') {
      payload.dex = options.dex.trim();
    }
    return this.postInfo(payload, MetaAndAssetCtxsSchema, options);
  }

  async fetchPerpDexs(options: RequestOptions = {}): Promise<PerpDexs> {
    return this.postInfo({ type: 'perpDexs' }, PerpDexsSchema, options);
  }

  async fetchUserAbstraction(
    user: string,
    options: RequestOptions = {},
  ): Promise<UserAbstractionMode> {
    return this.postInfo(
      { type: 'userAbstraction', user: normalizeAddress(user) },
      UserAbstractionSchema,
      options,
    );
  }

  async fetchBorrowLendUserState(
    user: string,
    options: RequestOptions = {},
  ): Promise<BorrowLendUserState> {
    return this.postInfo(
      { type: 'borrowLendUserState', user: normalizeAddress(user) },
      BorrowLendUserStateSchema,
      options,
    );
  }

  async fetchPortfolio(user: string, options: RequestOptions = {}): Promise<Portfolio> {
    return this.postInfo(
      { type: 'portfolio', user: normalizeAddress(user) },
      PortfolioSchema,
      options,
    );
  }

  async fetchOpenOrders(
    user: string,
    options: RequestOptions & { dex?: string; useFrontend?: boolean } = {},
  ): Promise<OpenOrder[]> {
    const useFrontend = options.useFrontend ?? true;
    const payload: Record<string, unknown> & { type: string } = {
      type: useFrontend ? 'frontendOpenOrders' : 'openOrders',
      user: normalizeAddress(user),
    };
    if (options.dex && options.dex.trim() !== '') {
      payload.dex = options.dex.trim();
    }
    return this.postInfo(payload, OpenOrdersSchema, options);
  }

  /**
   * Fetches user sub-accounts via Hyperliquid `/info` endpoint `{ type: "subAccounts", user }`.
   */
  async fetchUserSubAccounts(user: string, options: RequestOptions = {}): Promise<SubAccounts> {
    return this.postInfo(
      { type: 'subAccounts', user: normalizeAddress(user) },
      SubAccountsSchema,
      options,
    );
  }

  async fetchUserVaultEquities(
    user: string,
    options: RequestOptions = {},
  ): Promise<VaultEquity[]> {
    return this.postInfo(
      { type: 'userVaultEquities', user: normalizeAddress(user) },
      UserVaultEquitiesSchema,
      options,
    );
  }

  async fetchUserFills(
    user: string,
    options: RequestOptions & { aggregateByTime?: boolean } = {},
  ): Promise<RawFill[]> {
    const rawJson = await this.postInfoRaw(
      {
        type: 'userFills',
        user: normalizeAddress(user),
        aggregateByTime: options.aggregateByTime ?? false,
      },
      options,
    );
    return parseUserFillsBatchFast(rawJson, 'userFills', { signal: options.signal });
  }

  async fetchUserFillsByTime(
    user: string,
    params: {
      startTime: number;
      endTime?: number;
      aggregateByTime?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<RawFill[]> {
    const payload: Record<string, unknown> & { type: string } = {
      type: 'userFillsByTime',
      user: normalizeAddress(user),
      startTime: params.startTime,
      aggregateByTime: params.aggregateByTime ?? false,
    };
    if (params.endTime !== undefined) {
      payload.endTime = params.endTime;
    }
    const rawJson = await this.postInfoRaw(payload, { signal: params.signal });
    return parseUserFillsBatchFast(rawJson, 'userFillsByTime', { signal: params.signal });
  }

  async fetchUserNonFundingLedgerUpdates(
    user: string,
    params: {
      startTime: number;
      endTime?: number;
      signal?: AbortSignal;
    },
  ): Promise<RawLedgerUpdate[]> {
    const payload: Record<string, unknown> & { type: string } = {
      type: 'userNonFundingLedgerUpdates',
      user: normalizeAddress(user),
      startTime: params.startTime,
    };
    if (params.endTime !== undefined) {
      payload.endTime = params.endTime;
    }
    return this.postInfo(payload, UserNonFundingLedgerUpdatesSchema, { signal: params.signal });
  }
}
