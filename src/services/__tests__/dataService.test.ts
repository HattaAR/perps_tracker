import { describe, expect, it, vi } from 'vitest';
import { SpotClearinghouseStateSchema } from '../../schemas/hyperliquidApi';
import { parseWatchlistExportJson } from '../../schemas/watchlistExport';
import {
  BORROW_LEND_TTL_MS,
  DirectHyperliquidDataService,
} from '../dataService';
import {
  calculateRestWeight,
  HyperliquidApiError,
  HyperliquidClient,
  HyperliquidSchemaError,
  HyperliquidTimeoutError,
  parseUserFillsBatchFast,
  type FetchLike,
} from '../hyperliquidClient';

const TEST_WALLET = '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902';

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('DirectHyperliquidDataService (native fetch + Zod .passthrough().safeParse())', () => {
  it('fetches all required 1-wallet endpoints and preserves unknown fields via .passthrough()', async () => {
    const capturedPayloads: Array<Record<string, unknown>> = [];

    const fetchFn = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      capturedPayloads.push(payload);

      switch (payload.type) {
        case 'clearinghouseState':
          return jsonResponse({
            marginSummary: {
              accountValue: '1000',
              totalNtlPos: '500',
              totalRawUsd: '1000',
              totalMarginUsed: '50',
              futureExtraField: 'kept-by-passthrough',
            },
            assetPositions: [],
            brandNewTopLevelField: 42,
          });
        case 'spotClearinghouseState':
          return jsonResponse({
            balances: [{ coin: 'USDC', token: 0, total: '100', hold: '0', extraBalField: true }],
            tokenToAvailableAfterMaintenance: [[0, '100']],
          });
        case 'spotMetaAndAssetCtxs':
          return jsonResponse([
            {
              tokens: [{ name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 }],
              universe: [{ tokens: [0, 0], name: 'PURR/USDC', index: 0 }],
            },
            [{ coin: 'PURR/USDC', midPx: '0.25', unknownCtxField: 'ok' }],
          ]);
        case 'metaAndAssetCtxs':
          return jsonResponse([
            { universe: [{ name: 'BTC', szDecimals: 5 }] },
            [{ markPx: '100000', midPx: '100005', extraPerpCtx: 1 }],
          ]);
        case 'userAbstraction':
          return jsonResponse('unifiedAccount');
        case 'borrowLendUserState':
          return jsonResponse({
            tokenToState: [
              [0, { borrow: { basis: '0', value: '0' }, supply: { basis: '500', value: '500' } }],
            ],
            health: 'healthy',
          });
        case 'portfolio':
          return jsonResponse([
            ['day', { accountValueHistory: [[1000, '1500']], pnlHistory: [[1000, '20']], vlm: '10000' }],
          ]);
        case 'frontendOpenOrders':
        case 'openOrders':
          return jsonResponse([
            { coin: 'BTC', side: 'B', limitPx: '90000', sz: '0.5', oid: 11, timestamp: 1000 },
          ]);
        case 'subAccounts':
          return jsonResponse(null);
        case 'userVaultEquities':
          return jsonResponse([{ vaultAddress: '0xvault', equity: '250.5' }]);
        case 'userFills':
        case 'userFillsByTime':
          return jsonResponse([
            {
              coin: 'BTC',
              px: '100000',
              sz: '0.1',
              side: 'B',
              time: 1000,
              startPosition: '0',
              dir: 'Open Long',
              closedPnl: '0',
              hash: '0x1',
              oid: 1,
              crossed: true,
              fee: '0.5',
              feeToken: 'USDC',
              tid: 99,
              unannouncedField: 'preserved',
            },
          ]);
        case 'userNonFundingLedgerUpdates':
          return jsonResponse([{ time: 1000, hash: '0xh', delta: { type: 'deposit', usdc: '500' } }]);
        default:
          return jsonResponse({}, 400);
      }
    });

    const service = new DirectHyperliquidDataService({ fetchFn });

    const allCh = await service.getAllClearinghouseStates(TEST_WALLET, ['xyz']);
    expect((allCh.main as Record<string, unknown>).brandNewTopLevelField).toBe(42);
    expect(allCh.hip3.xyz).toBeDefined();

    await service.getSpotClearinghouseState(TEST_WALLET);
    await service.getSpotMetaAndAssetCtxs();
    await service.getMetaAndAssetCtxs();
    expect(await service.getUserAbstraction(TEST_WALLET)).toBe('unifiedAccount');
    await service.getBorrowLendUserState(TEST_WALLET);
    await service.getPortfolio(TEST_WALLET);
    await service.getOpenOrders(TEST_WALLET);
    expect(await service.getUserSubAccounts(TEST_WALLET)).toBeNull();
    expect(await service.getUserVaultEquities(TEST_WALLET)).toHaveLength(1);
    const fills = await service.getUserFills(TEST_WALLET);
    expect((fills[0] as Record<string, unknown>).unannouncedField).toBe('preserved');
    await service.getUserFillsByTime(TEST_WALLET, { startTime: 1000 });
    await service.getUserNonFundingLedgerUpdates(TEST_WALLET, { startTime: 1000 });

    // Confirm HIP-3 clearinghouseState included `dex: "xyz"` and userSubAccounts sent `type: "subAccounts"`
    expect(capturedPayloads).toContainEqual({
      type: 'clearinghouseState',
      user: TEST_WALLET,
      dex: 'xyz',
    });
    expect(capturedPayloads).toContainEqual({
      type: 'subAccounts',
      user: TEST_WALLET,
    });
  });

  it('caches borrowLendUserState for strictly 1 hour TTL and refetches after expiry', async () => {
    let fakeNow = 1_766_660_000_000;
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        tokenToState: [],
        health: 'healthy',
      }),
    );

    const service = new DirectHyperliquidDataService({
      fetchFn,
      now: () => fakeNow,
    });

    const first = await service.getBorrowLendUserStateWithMeta(TEST_WALLET);
    expect(first.fromCache).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // 59m59s later -> still cached
    fakeNow += BORROW_LEND_TTL_MS - 1000;
    const second = await service.getBorrowLendUserStateWithMeta(TEST_WALLET);
    expect(second.fromCache).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Exactly 1 hour later -> cache expired, refetches
    fakeNow += 1000;
    const third = await service.getBorrowLendUserStateWithMeta(TEST_WALLET);
    expect(third.fromCache).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('throws HyperliquidApiError with Retry-After on HTTP 429 and HyperliquidSchemaError on malformed JSON', async () => {
    const rateLimited = new DirectHyperliquidDataService({
      fetchFn: vi.fn(async () => jsonResponse({ error: 'too many requests' }, 429, { 'Retry-After': '4' })),
    });

    await expect(rateLimited.getUserAbstraction(TEST_WALLET)).rejects.toMatchObject({
      name: HyperliquidApiError.name,
      status: 429,
      retryAfterMs: 4000,
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const malformed = new DirectHyperliquidDataService({
        fetchFn: vi.fn(async () => jsonResponse({ wrongShape: true })),
      });

      await expect(malformed.getClearinghouseState(TEST_WALLET)).rejects.toBeInstanceOf(
        HyperliquidSchemaError,
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('calculates Hyperliquid REST weights accurately including item penalty', () => {
    expect(calculateRestWeight('clearinghouseState')).toBe(2);
    expect(calculateRestWeight('spotClearinghouseState')).toBe(2);
    expect(calculateRestWeight('userAbstraction')).toBe(20);
    expect(calculateRestWeight('userRole')).toBe(60);
    expect(calculateRestWeight('userFillsByTime', 2000)).toBe(120);
    expect(calculateRestWeight('userNonFundingLedgerUpdates', 21)).toBe(22);
  });

  it('validates large userFills batches via fast-path chunked validator, preserves unknown fields, yields, and rejects malformed items', async () => {
    const batch = Array.from({ length: 1000 }, (_, i) => ({
      coin: 'BTC',
      px: '100000',
      sz: '0.01',
      side: 'B',
      time: 1000 + i,
      startPosition: '0',
      dir: 'Open Long',
      closedPnl: '0',
      hash: `0x${i}`,
      oid: i + 1,
      crossed: true,
      fee: '0.1',
      feeToken: 'USDC',
      tid: 10_000 + i,
      extraPassthroughField: `ok-${i}`,
    }));

    const yieldSpy = vi.fn(async () => {});
    const parsed = await parseUserFillsBatchFast(batch, 'userFillsByTime', {
      chunkSize: 400,
      yieldFn: yieldSpy,
    });

    expect(parsed).toHaveLength(1000);
    expect((parsed[999] as Record<string, unknown>).extraPassthroughField).toBe('ok-999');
    // 1000 items with chunkSize 400 yields at indices 400 and 800
    expect(yieldSpy).toHaveBeenCalledTimes(2);

    // Malformed element at index 650 MUST still throw HyperliquidSchemaError
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const malformed = [...batch];
      malformed[650] = { ...batch[650]!, tid: 'not-a-number' as unknown as number };
      await expect(
        parseUserFillsBatchFast(malformed, 'userFillsByTime', {
          chunkSize: 400,
          yieldFn: async () => {},
        }),
      ).rejects.toBeInstanceOf(HyperliquidSchemaError);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('defensively parses spotClearinghouseState (null/missing entryNtl, numeric total/hold, extra evmEscrows, null balances, and skips corrupt items)', () => {
    // 1. Complex payload mirroring Whale #22 edge cases + 1 corrupted item
    const messyPayload = {
      balances: [
        { coin: 'USDC', token: 0, total: 1500.25, hold: 0, entryNtl: null, extraItemFlag: true },
        { coin: 'UBTC', token: '197', total: '0.5', hold: null }, // string token, null hold, missing entryNtl
        { coin: 'HYPE', total: '42', hold: '2' }, // omitted token index
        { totallyCorruptItem: 999 }, // missing coin -> gracefully skipped!
        null, // null item -> gracefully skipped!
      ],
      tokenToAvailableAfterMaintenance: null,
      evmEscrows: [{ token: 0, amount: '10' }],
      unexpectedRootProp: 'kept',
    };

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const parsed = SpotClearinghouseStateSchema.safeParse(messyPayload);
    warnSpy.mockRestore();
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.balances).toHaveLength(3);
      expect(parsed.data.balances[0]).toMatchObject({
        coin: 'USDC',
        token: 0,
        total: '1500.25',
        hold: '0',
        entryNtl: '0',
        extraItemFlag: true,
      });
      expect(parsed.data.balances[1]).toMatchObject({
        coin: 'UBTC',
        token: 197,
        total: '0.5',
        hold: '0',
        entryNtl: '0',
      });
      expect(parsed.data.balances[2]).toMatchObject({
        coin: 'HYPE',
        total: '42',
        hold: '2',
        entryNtl: '0',
      });
      expect(parsed.data.balances[2]!.token).toBeUndefined();
      expect((parsed.data as Record<string, unknown>).evmEscrows).toEqual([
        { token: 0, amount: '10' },
      ]);
      expect((parsed.data as Record<string, unknown>).unexpectedRootProp).toBe('kept');
    }

    // 2. Null or missing balances falls back cleanly to []
    const nullBalances = SpotClearinghouseStateSchema.safeParse({
      balances: null,
      evmEscrows: [],
    });
    expect(nullBalances.success).toBe(true);
    if (nullBalances.success) {
      expect(nullBalances.data.balances).toEqual([]);
    }
  });

  it('throws retryable HyperliquidTimeoutError when fetch hangs past timeoutMs, while caller abort throws AbortError', async () => {
    const hangingFetch: FetchLike = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      });

    const client = new HyperliquidClient({ fetchFn: hangingFetch, timeoutMs: 25 });
    await expect(client.fetchAllMids()).rejects.toBeInstanceOf(HyperliquidTimeoutError);

    // Caller abort MUST still reject with AbortError (NOT HyperliquidTimeoutError)
    const callerController = new AbortController();
    const pending = client.fetchAllMids({ signal: callerController.signal, timeoutMs: 5_000 });
    callerController.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('WatchlistExportSchema (.strict() for Import/Export JSON)', () => {
  it('accepts valid strict export JSON and rejects extra unexpected properties', () => {
    const valid = JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-12-25T10:00:00.000Z',
      wallets: [
        {
          address: TEST_WALLET,
          label: 'Whale Alpha',
          note: 'Swing BTC',
          tags: ['Swing'],
          pinned: true,
          addedAt: 1766660000000,
        },
      ],
    });
    expect(parseWatchlistExportJson(valid).success).toBe(true);

    const withExtraField = JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-12-25T10:00:00.000Z',
      unexpectedRootKey: true,
      wallets: [],
    });
    expect(parseWatchlistExportJson(withExtraField).success).toBe(false);
  });
});
