import {
  buildMidMapFromAssetCtxs,
  buildSpotMetaLookup,
  enrichFill,
  type SequencedFill,
  type SpotMetaLookup,
} from '../domain';
import {
  META_CACHE_TTL_MS,
  normalizeWalletAddress,
  trackerDb,
  type StoredFillRecord,
} from '../db/trackerDb';
import type { PerpDexs, SpotMeta } from '../schemas/hyperliquidApi';
import {
  createDataService,
  type DirectHyperliquidDataService,
} from './dataService';
import { calculateRestWeight } from './hyperliquidClient';
import { rateLimitQueue } from './rateLimitQueue';
import { throwIfAborted, yieldToMainThread } from '../utils/yieldMainThread';

export interface SharedMarketMetaCache {
  spotLookup: SpotMetaLookup;
  hip3DexNames: string[];
  baseMids: Record<string, string>;
  fetchedAt: number;
}

const META_TTL_MS = 10 * 60 * 1000;

export const sharedHyperliquidService: DirectHyperliquidDataService = createDataService();

let sessionMarketMeta: SharedMarketMetaCache | null = null;

/**
 * Loads shared Hyperliquid market metadata (`spotMeta`, `perpDexs`, `allMids`) cleanly:
 * 1. Reuses in-memory session cache (< 10m).
 * 2. Reuses Dexie `metaCache` (`spotMeta` & `perpDexs`, TTL 6h) populated by the Sweep Web Worker
 *    so the Main Thread avoids duplicate 20w metadata calls.
 * 3. Routes every actual REST request strictly through `rateLimitQueue` (`lane: 'active'`).
 */
export async function getSharedMarketMeta(
  signal?: AbortSignal,
  forceRefresh = false,
): Promise<SharedMarketMetaCache> {
  const nowMs = Date.now();
  if (
    !forceRefresh &&
    sessionMarketMeta &&
    nowMs - sessionMarketMeta.fetchedAt < META_TTL_MS
  ) {
    return sessionMarketMeta;
  }

  // Try hydrating spotMeta + perpDexs from Dexie metaCache written by the Sweep Worker
  if (!forceRefresh) {
    try {
      const [cachedSpot, cachedDexs] = await Promise.all([
        trackerDb.metaCache.get('spotMeta'),
        trackerDb.metaCache.get('perpDexs'),
      ]);
      const spotFresh =
        cachedSpot?.data && nowMs - cachedSpot.updatedAt < META_CACHE_TTL_MS;
      const dexsFresh =
        Array.isArray(cachedDexs?.data) && nowMs - cachedDexs.updatedAt < META_CACHE_TTL_MS;

      if (spotFresh && dexsFresh) {
        const spotLookup = buildSpotMetaLookup(cachedSpot.data as SpotMeta);
        const hip3DexNames = (cachedDexs.data as PerpDexs)
          .filter((d): d is NonNullable<typeof d> => d !== null && d.name.trim().length > 0)
          .map((d) => d.name.trim());
        const mainMids = await rateLimitQueue
          .enqueue((sig) => sharedHyperliquidService.getAllMids({ signal: sig }), {
            lane: 'active',
            weight: calculateRestWeight('allMids'),
            signal,
          })
          .catch(() => ({} as Record<string, string>));

        sessionMarketMeta = {
          spotLookup,
          hip3DexNames,
          baseMids: mainMids,
          fetchedAt: Date.now(),
        };
        return sessionMarketMeta;
      }
    } catch {
      // Fall through to queued REST fetch
    }
  }

  const [spotMetaAndCtxs, perpDexs, mainMids] = await Promise.all([
    rateLimitQueue.enqueue(
      (sig) => sharedHyperliquidService.getSpotMetaAndAssetCtxs({ signal: sig }),
      { lane: 'active', weight: calculateRestWeight('spotMetaAndAssetCtxs'), signal },
    ),
    rateLimitQueue.enqueue((sig) => sharedHyperliquidService.getPerpDexs({ signal: sig }), {
      lane: 'active',
      weight: calculateRestWeight('perpDexs'),
      signal,
    }),
    rateLimitQueue.enqueue((sig) => sharedHyperliquidService.getAllMids({ signal: sig }), {
      lane: 'active',
      weight: calculateRestWeight('allMids'),
      signal,
    }),
  ]);

  const spotLookup = buildSpotMetaLookup(spotMetaAndCtxs[0]);
  const ctxMids = buildMidMapFromAssetCtxs(spotMetaAndCtxs);
  const baseMids: Record<string, string> = { ...ctxMids, ...mainMids };
  const hip3DexNames = perpDexs
    .filter((dex): dex is NonNullable<typeof dex> => dex !== null && dex.name.trim().length > 0)
    .map((dex) => dex.name.trim());

  const fetchedAt = Date.now();
  await trackerDb.metaCache
    .bulkPut([
      { key: 'spotMeta', data: spotMetaAndCtxs[0], updatedAt: fetchedAt },
      { key: 'perpDexs', data: perpDexs, updatedAt: fetchedAt },
    ])
    .catch(() => {});

  sessionMarketMeta = {
    spotLookup,
    hip3DexNames,
    baseMids,
    fetchedAt,
  };
  return sessionMarketMeta;
}

export const DEFAULT_FILL_ENRICH_CHUNK_SIZE = 350;

/**
 * Non-blocking chunked conversion from raw fills -> `StoredFillRecord[]`.
 * Yields back to the browser event loop every ~350 fills so 2,000–10,000 fill batches
 * never block the main thread longer than ~16ms.
 */
export async function toStoredFillRecordsChunked(
  address: string,
  fills: readonly SequencedFill[],
  spotLookup: SpotMetaLookup,
  allMids: Record<string, string>,
  options: {
    chunkSize?: number;
    signal?: AbortSignal;
    yieldFn?: () => Promise<void>;
  } = {},
): Promise<StoredFillRecord[]> {
  if (fills.length === 0) return [];
  throwIfAborted(options.signal);

  const normalizedAddr = normalizeWalletAddress(address);
  const chunkSize = Math.max(50, options.chunkSize ?? DEFAULT_FILL_ENRICH_CHUNK_SIZE);
  const yieldFn = options.yieldFn ?? (() => yieldToMainThread(16, options.signal));
  const out: StoredFillRecord[] = new Array(fills.length);

  for (let i = 0; i < fills.length; i++) {
    if (i > 0 && i % chunkSize === 0) {
      throwIfAborted(options.signal);
      await yieldFn();
    }
    const raw = fills[i]!;
    const enriched = enrichFill(raw, spotLookup, allMids);
    out[i] = {
      address: normalizedAddr,
      coin: raw.coin,
      tid: raw.tid,
      oid: raw.oid,
      hash: raw.hash,
      px: raw.px,
      sz: raw.sz,
      side: raw.side,
      time: raw.time,
      startPosition: raw.startPosition,
      dir: raw.dir,
      closedPnl: raw.closedPnl,
      fee: raw.fee,
      feeToken: raw.feeToken,
      feeUsd: enriched.feeUsd,
      quotePriceUsd: enriched.quotePriceUsd,
      notionalUsd: enriched.notionalUsd,
      market: enriched.market,
      baseSymbol: enriched.resolved.baseSymbol,
      responseSeq: raw.responseSeq,
    };
  }

  throwIfAborted(options.signal);
  return out;
}
