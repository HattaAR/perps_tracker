import { z } from 'zod';
import { isStablecoinSymbol } from '../constants/stablecoins';
import {
  enrichFill,
  isSnapshotForTodayWib,
  recomputeWalletTodaySummaryFromDb,
  resolveCoinDisplay,
  type SpotFlowDirection,
  type SpotMetaLookup,
  type TokenSpotFlow,
} from '../domain';
import {
  ensureWibDayRollover,
  normalizeWalletAddress,
  trackerDb,
  upsertFillsToday,
  type StoredFillRecord,
  type TrackerDatabase,
} from '../db/trackerDb';
import { AllMidsSchema, RawFillSchema } from '../schemas/hyperliquidApi';
import { liveMidsStore, type LiveMidsStore } from '../store/liveMidsStore';
import { getStartOfTodayWibMs, getWibDayKey } from '../utils/timeWib';

export const HYPERLIQUID_WS_URL = 'wss://api.hyperliquid.xyz/ws';

/**
 * Hard cap per tech-spec.md section 3.2 & 5.3:
 * Max 1 active wallet + up to 7 pinned wallets = <= 8 unique users
 * (strictly below Hyperliquid's 10 unique user WS limit per IP).
 */
export const MAX_WS_USER_FILLS_SUBSCRIPTIONS = 8;
export const MAX_WS_HIP3_ALLMIDS_DEXS = 3;

export const WS_PING_INTERVAL_MS = 30_000;
export const WS_RECONNECT_BASE_MS = 1_000;
export const WS_RECONNECT_MAX_MS = 30_000;
export const WS_SUMMARY_DEBOUNCE_MS = 2_500;

export type WsConnectionStatus = 'offline' | 'connecting' | 'live' | 'reconnecting';

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

const WS_READY_OPEN = 1;

const WsEnvelopeSchema = z
  .object({
    channel: z.string(),
    data: z.unknown().optional(),
  })
  .passthrough();

const WsAllMidsDataSchema = z
  .object({
    mids: AllMidsSchema,
  })
  .passthrough();

const WsUserFillsDataSchema = z
  .object({
    user: z.string(),
    isSnapshot: z.boolean().optional(),
    fills: z.array(RawFillSchema),
  })
  .passthrough();

/**
 * Computes the deterministic <= 8 unique lowercase user addresses for `userFills` WS subscriptions:
 * Slot 1 is ALWAYS `activeAddress` (when provided), followed by up to 7 unique `pinnedAddresses`.
 */
export function selectWsUserFillsTargets(
  activeAddress: string | null | undefined,
  pinnedAddresses: readonly string[],
  maxUsers = MAX_WS_USER_FILLS_SUBSCRIPTIONS,
): string[] {
  const cap = Math.max(0, Math.min(maxUsers, MAX_WS_USER_FILLS_SUBSCRIPTIONS));
  const result: string[] = [];
  const seen = new Set<string>();

  if (activeAddress && activeAddress.trim().length > 0) {
    const norm = normalizeWalletAddress(activeAddress);
    if (norm && result.length < cap) {
      seen.add(norm);
      result.push(norm);
    }
  }

  for (const addr of pinnedAddresses) {
    if (result.length >= cap) break;
    const norm = normalizeWalletAddress(addr);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(norm);
  }

  return result;
}

export interface HyperliquidWsManagerOptions {
  url?: string;
  db?: TrackerDatabase;
  midsStore?: LiveMidsStore;
  getSpotLookup?: () => SpotMetaLookup | null;
  webSocketCtor?: WebSocketConstructor;
  pingIntervalMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  /** Per-address debounce window (ms) coalescing WS summary writes to walletSnapshots (default 2,500ms). */
  summaryFlushDebounceMs?: number;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (handle: ReturnType<typeof setInterval>) => void;
  onStatusChange?: (status: WsConnectionStatus) => void;
  onReconnectCatchUp?: (subscribedUsers: readonly string[]) => void | Promise<void>;
  onUserFillsReceived?: (event: {
    address: string;
    isSnapshot: boolean;
    fills: StoredFillRecord[];
  }) => void;
  onHip3DexDetected?: (address: string, dex: string) => void;
}

export class HyperliquidWsManager {
  private readonly url: string;
  private readonly db: TrackerDatabase;
  private readonly midsStore: LiveMidsStore;
  private readonly getSpotLookup: () => SpotMetaLookup | null;
  private readonly webSocketCtor: WebSocketConstructor;
  private readonly pingIntervalMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly summaryFlushDebounceMs: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly setIntervalFn: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearIntervalFn: (handle: ReturnType<typeof setInterval>) => void;

  private readonly onReconnectCatchUp?: (subscribedUsers: readonly string[]) => void | Promise<void>;
  private readonly onUserFillsReceived?: (event: {
    address: string;
    isSnapshot: boolean;
    fills: StoredFillRecord[];
  }) => void;
  private readonly onHip3DexDetected?: (address: string, dex: string) => void;

  private readonly statusListeners = new Set<(status: WsConnectionStatus) => void>();

  private socket: WebSocketLike | null = null;
  private status: WsConnectionStatus = 'offline';
  private enabled = false;
  private hasEverConnected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private lastPongAt: number | null = null;

  private desiredHip3Dexs = new Set<string>();
  private subscribedHip3Dexs = new Set<string>();
  private desiredUsers = new Set<string>();
  private subscribedUsers = new Set<string>();

  private readonly pendingSummaryByAddress = new Map<
    string,
    {
      incrementalFills: StoredFillRecord[];
      seenKeys: Set<string>;
      latestFillTime: number;
      startOfTodayWibMs: number;
      needsFullRecompute: boolean;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();

  constructor(options: HyperliquidWsManagerOptions = {}) {
    this.url = options.url ?? HYPERLIQUID_WS_URL;
    this.db = options.db ?? trackerDb;
    this.midsStore = options.midsStore ?? liveMidsStore;
    this.getSpotLookup = options.getSpotLookup ?? (() => null);
    this.webSocketCtor =
      options.webSocketCtor ??
      (globalThis.WebSocket as unknown as WebSocketConstructor);
    this.pingIntervalMs = options.pingIntervalMs ?? WS_PING_INTERVAL_MS;
    this.reconnectBaseMs = options.reconnectBaseMs ?? WS_RECONNECT_BASE_MS;
    this.reconnectMaxMs = options.reconnectMaxMs ?? WS_RECONNECT_MAX_MS;
    this.summaryFlushDebounceMs = options.summaryFlushDebounceMs ?? WS_SUMMARY_DEBOUNCE_MS;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => globalThis.clearTimeout(handle));
    this.setIntervalFn =
      options.setIntervalFn ?? ((fn, ms) => globalThis.setInterval(fn, ms));
    this.clearIntervalFn =
      options.clearIntervalFn ?? ((handle) => globalThis.clearInterval(handle));

    if (options.onStatusChange) {
      this.statusListeners.add(options.onStatusChange);
    }
    this.onReconnectCatchUp = options.onReconnectCatchUp;
    this.onUserFillsReceived = options.onUserFillsReceived;
    this.onHip3DexDetected = options.onHip3DexDetected;
  }

  getStatus(): WsConnectionStatus {
    return this.status;
  }

  getLastPongAt(): number | null {
    return this.lastPongAt;
  }

  getSubscribedUsers(): string[] {
    return Array.from(this.subscribedUsers);
  }

  getDesiredUsers(): string[] {
    return Array.from(this.desiredUsers);
  }

  getSubscribedHip3Dexs(): string[] {
    return Array.from(this.subscribedHip3Dexs);
  }

  onStatusChange(listener: (status: WsConnectionStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  connect(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.reconnectAttempt = 0;
    this.openSocket(false);
  }

  disconnect(): void {
    this.enabled = false;
    this.clearReconnectTimer();
    this.stopPingLoop();
    this.clearPendingSummaryTimers();

    if (this.socket) {
      const sock = this.socket;
      this.socket = null;
      sock.onopen = null;
      sock.onclose = null;
      sock.onerror = null;
      sock.onmessage = null;
      try {
        sock.close(1000, 'client disconnect');
      } catch {
        // ignore socket close errors
      }
    }

    this.subscribedUsers.clear();
    this.subscribedHip3Dexs.clear();
    this.setStatus('offline');
  }

  /**
   * Updates `userFills` subscriptions with a strict hard cap of <= 8 unique users
   * (1 active wallet + up to 7 pinned wallets). Sends `unsubscribe` BEFORE `subscribe`.
   */
  setUserTargets(
    activeAddress: string | null | undefined,
    pinnedAddresses: readonly string[],
  ): string[] {
    const nextList = selectWsUserFillsTargets(activeAddress, pinnedAddresses);
    this.desiredUsers = new Set(nextList);
    this.syncUserSubscriptions();
    return nextList;
  }

  /**
   * Dynamically subscribes to `allMids` for up to 3 active HIP-3 DEXes (diff-based).
   */
  setActiveHip3Dexs(dexNames: readonly string[]): string[] {
    const cleaned = Array.from(
      new Set(dexNames.map((d) => d.trim()).filter((d) => d.length > 0)),
    ).slice(0, MAX_WS_HIP3_ALLMIDS_DEXS);
    this.desiredHip3Dexs = new Set(cleaned);
    this.syncHip3Subscriptions();
    return cleaned;
  }

  private setStatus(next: WsConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  private openSocket(isReconnect: boolean): void {
    if (!this.enabled) return;
    this.clearReconnectTimer();
    this.setStatus(isReconnect ? 'reconnecting' : 'connecting');

    let sock: WebSocketLike;
    try {
      sock = new this.webSocketCtor(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.socket = sock;
    this.subscribedUsers.clear();
    this.subscribedHip3Dexs.clear();

    sock.onopen = () => {
      if (!this.enabled || this.socket !== sock) return;
      const wasReconnect = this.hasEverConnected;
      this.hasEverConnected = true;
      this.reconnectAttempt = 0;
      this.setStatus('live');

      // 1. Always subscribe global allMids
      this.sendJson({ method: 'subscribe', subscription: { type: 'allMids' } });

      // 2. Sync dynamic HIP-3 allMids and capped userFills subscriptions
      this.syncHip3Subscriptions();
      this.syncUserSubscriptions();

      // 3. Start keepalive ping loop
      this.startPingLoop();

      // 4. Trigger REST catch-up sync after reconnect so no fills were missed during outage
      if (wasReconnect && this.onReconnectCatchUp) {
        void Promise.resolve(this.onReconnectCatchUp(Array.from(this.desiredUsers))).catch(
          () => {},
        );
      }
    };

    sock.onmessage = (event) => {
      if (this.socket !== sock) return;
      void this.handleMessage(event.data);
    };

    sock.onerror = () => {
      // Close handler manages reconnect cleanly
    };

    sock.onclose = () => {
      if (this.socket !== sock) return;
      this.socket = null;
      this.stopPingLoop();
      this.subscribedUsers.clear();
      this.subscribedHip3Dexs.clear();

      if (this.enabled) {
        this.scheduleReconnect();
      } else {
        this.setStatus('offline');
      }
    };
  }

  private sendJson(payload: Record<string, unknown>): boolean {
    if (!this.socket || this.socket.readyState !== WS_READY_OPEN) {
      return false;
    }
    try {
      this.socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private syncHip3Subscriptions(): void {
    if (!this.socket || this.socket.readyState !== WS_READY_OPEN) return;

    // Unsubscribe removed DEXes FIRST
    for (const dex of Array.from(this.subscribedHip3Dexs)) {
      if (!this.desiredHip3Dexs.has(dex)) {
        this.sendJson({
          method: 'unsubscribe',
          subscription: { type: 'allMids', dex },
        });
        this.subscribedHip3Dexs.delete(dex);
      }
    }

    // Subscribe newly added DEXes
    for (const dex of this.desiredHip3Dexs) {
      if (!this.subscribedHip3Dexs.has(dex)) {
        if (
          this.sendJson({
            method: 'subscribe',
            subscription: { type: 'allMids', dex },
          })
        ) {
          this.subscribedHip3Dexs.add(dex);
        }
      }
    }
  }

  private syncUserSubscriptions(): void {
    if (!this.socket || this.socket.readyState !== WS_READY_OPEN) return;

    // Unsubscribe outgoing users FIRST so active unique users NEVER exceed 8 mid-switch
    for (const user of Array.from(this.subscribedUsers)) {
      if (!this.desiredUsers.has(user)) {
        this.sendJson({
          method: 'unsubscribe',
          subscription: { type: 'userFills', user },
        });
        this.subscribedUsers.delete(user);
      }
    }

    // Subscribe incoming users up to hard cap <= 8
    for (const user of this.desiredUsers) {
      if (this.subscribedUsers.size >= MAX_WS_USER_FILLS_SUBSCRIPTIONS) break;
      if (!this.subscribedUsers.has(user)) {
        if (
          this.sendJson({
            method: 'subscribe',
            subscription: { type: 'userFills', user },
          })
        ) {
          this.subscribedUsers.add(user);
        }
      }
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingInterval = this.setIntervalFn(() => {
      this.sendJson({ method: 'ping' });
    }, this.pingIntervalMs);
  }

  private stopPingLoop(): void {
    if (this.pingInterval !== null) {
      this.clearIntervalFn(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    if (!this.enabled) return;

    this.setStatus('reconnecting');
    const exp = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** this.reconnectAttempt,
    );
    this.reconnectAttempt++;
    const jitter = Math.round(exp * 0.2 * this.random());

    this.reconnectTimer = this.setTimer(() => {
      this.reconnectTimer = null;
      this.openSocket(true);
    }, exp + jitter);
  }

  private clearPendingSummaryTimers(): void {
    for (const pending of this.pendingSummaryByAddress.values()) {
      if (pending.timer !== null) {
        this.clearTimer(pending.timer);
        pending.timer = null;
      }
    }
    this.pendingSummaryByAddress.clear();
  }

  /**
   * Immediately flushes any pending coalesced WS snapshot summaries (used by tests & clean shutdown).
   */
  async flushPendingSummariesNow(): Promise<void> {
    const addresses = Array.from(this.pendingSummaryByAddress.keys());
    for (const addr of addresses) {
      await this.flushWalletSummary(addr);
    }
  }

  private scheduleCoalescedSummaryUpdate(params: {
    address: string;
    brandNewFills: readonly StoredFillRecord[];
    latestFillTime: number;
    startOfTodayWibMs: number;
    isSnapshot: boolean;
  }): void {
    const { address, brandNewFills, latestFillTime, startOfTodayWibMs, isSnapshot } = params;
    let entry = this.pendingSummaryByAddress.get(address);
    if (!entry) {
      entry = {
        incrementalFills: [],
        seenKeys: new Set<string>(),
        latestFillTime,
        startOfTodayWibMs,
        needsFullRecompute: isSnapshot,
        timer: null,
      };
      this.pendingSummaryByAddress.set(address, entry);
    } else {
      if (entry.startOfTodayWibMs !== startOfTodayWibMs) {
        entry.incrementalFills = [];
        entry.seenKeys.clear();
        entry.startOfTodayWibMs = startOfTodayWibMs;
        entry.needsFullRecompute = true;
      }
      if (latestFillTime > entry.latestFillTime) {
        entry.latestFillTime = latestFillTime;
      }
      if (isSnapshot) {
        entry.needsFullRecompute = true;
      }
    }

    if (!entry.needsFullRecompute) {
      for (const fill of brandNewFills) {
        const dedupeKey = `${fill.coin}:${fill.tid}`;
        if (!entry.seenKeys.has(dedupeKey)) {
          entry.seenKeys.add(dedupeKey);
          entry.incrementalFills.push(fill);
        }
      }
    }

    if (entry.timer !== null) {
      this.clearTimer(entry.timer);
      entry.timer = null;
    }

    if (this.summaryFlushDebounceMs <= 0) {
      void this.flushWalletSummary(address);
      return;
    }

    entry.timer = this.setTimer(() => {
      const current = this.pendingSummaryByAddress.get(address);
      if (current) {
        current.timer = null;
      }
      void this.flushWalletSummary(address);
    }, this.summaryFlushDebounceMs);
  }

  private async flushWalletSummary(address: string): Promise<void> {
    const pending = this.pendingSummaryByAddress.get(address);
    if (!pending) return;

    if (pending.timer !== null) {
      this.clearTimer(pending.timer);
      pending.timer = null;
    }
    this.pendingSummaryByAddress.delete(address);

    try {
      const existingSnap = await this.db.walletSnapshots.get(address);
      if (!existingSnap) return;

      const currentNow = this.now();
      const startOfTodayWibMs = pending.startOfTodayWibMs;
      const todayKeyWib = getWibDayKey(startOfTodayWibMs);
      const snapIsToday = isSnapshotForTodayWib(existingSnap, todayKeyWib, startOfTodayWibMs);

      if (!pending.needsFullRecompute && snapIsToday) {
        // O(k) incremental delta accumulation — ZERO `fillsToday.toArray()` scan on main thread!
        // Safe even if user manually pins an active 10,000-fill Market Maker wallet!
        if (pending.incrementalFills.length === 0) return;

        let spotBuyTodayUsd = Number.isFinite(existingSnap.spotBuyTodayUsd ?? 0)
          ? (existingSnap.spotBuyTodayUsd ?? 0)
          : 0;
        let spotSellTodayUsd = Number.isFinite(existingSnap.spotSellTodayUsd ?? 0)
          ? (existingSnap.spotSellTodayUsd ?? 0)
          : 0;
        let realizedAll = Number.isFinite(existingSnap.realizedPnlTodayAllUsd ?? 0)
          ? (existingSnap.realizedPnlTodayAllUsd ?? 0)
          : 0;
        let realizedPerp = Number.isFinite(existingSnap.realizedPnlTodayPerpUsd ?? 0)
          ? (existingSnap.realizedPnlTodayPerpUsd ?? 0)
          : 0;

        const tokenMap = new Map<
          string,
          { symbol: string; buyUsd: number; sellUsd: number; fillCount: number }
        >();
        for (const existingTok of existingSnap.spotFlowByTokenToday ?? []) {
          const key = existingTok.symbol.trim().toUpperCase();
          if (!key) continue;
          tokenMap.set(key, {
            symbol: existingTok.symbol,
            buyUsd: existingTok.buyUsd,
            sellUsd: existingTok.sellUsd,
            fillCount: existingTok.fillCount,
          });
        }

        for (const fill of pending.incrementalFills) {
          if (fill.time < startOfTodayWibMs) continue;
          const closedPnl = Number(fill.closedPnl) || 0;
          const feeUsd = Number.isFinite(fill.feeUsd) ? fill.feeUsd : 0;
          const netRealized = closedPnl - feeUsd;

          if (fill.market === 'PERP') {
            realizedPerp += netRealized;
            realizedAll += netRealized;
          } else if (fill.market === 'SPOT') {
            realizedAll += netRealized;
            const baseSymbol = fill.baseSymbol.trim();
            if (!baseSymbol || isStablecoinSymbol(baseSymbol)) continue;

            const notional = Number.isFinite(fill.notionalUsd)
              ? fill.notionalUsd
              : (Number(fill.px) || 0) * (Number(fill.sz) || 0) * (fill.quotePriceUsd || 1);
            const isBuy = fill.dir === 'Buy' || (fill.dir !== 'Sell' && fill.side === 'B');
            const key = baseSymbol.toUpperCase();
            const acc = tokenMap.get(key) ?? {
              symbol: baseSymbol,
              buyUsd: 0,
              sellUsd: 0,
              fillCount: 0,
            };
            if (isBuy) {
              acc.buyUsd += notional;
              spotBuyTodayUsd += notional;
            } else {
              acc.sellUsd += notional;
              spotSellTodayUsd += notional;
            }
            acc.fillCount++;
            tokenMap.set(key, acc);
          }
        }

        const spotFlowByTokenToday: TokenSpotFlow[] = Array.from(tokenMap.values())
          .map((t) => {
            const netFlowUsd = t.buyUsd - t.sellUsd;
            const direction: SpotFlowDirection =
              netFlowUsd > 1e-9
                ? 'Akumulasi'
                : netFlowUsd < -1e-9
                  ? 'Distribusi'
                  : 'Netral';
            return {
              symbol: t.symbol,
              buyUsd: t.buyUsd,
              sellUsd: t.sellUsd,
              netFlowUsd,
              direction,
              fillCount: t.fillCount,
            };
          })
          .sort((a, b) => Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd));

        await this.db.walletSnapshots.put({
          ...existingSnap,
          lastFillSyncedAt:
            Math.max(existingSnap.lastFillSyncedAt ?? 0, pending.latestFillTime) || currentNow,
          lastActiveTime:
            Math.max(existingSnap.lastActiveTime ?? 0, pending.latestFillTime) || null,
          dayKeyWib: todayKeyWib,
          todaySummaryDateWib: startOfTodayWibMs,
          spotBuyTodayUsd,
          spotSellTodayUsd,
          netSpotFlowTodayUsd: spotBuyTodayUsd - spotSellTodayUsd,
          realizedPnlTodayAllUsd: realizedAll,
          realizedPnlTodayPerpUsd: realizedPerp,
          spotFlowByTokenToday,
        });
        return;
      }

      // Snapshot burst / first-of-day fallback: coalesced at most once per debounce window (chunked)
      const summary = await recomputeWalletTodaySummaryFromDb(
        this.db,
        address,
        startOfTodayWibMs,
      );
      await this.db.walletSnapshots.put({
        ...existingSnap,
        lastFillSyncedAt:
          Math.max(existingSnap.lastFillSyncedAt ?? 0, pending.latestFillTime) || currentNow,
        lastActiveTime:
          Math.max(
            existingSnap.lastActiveTime ?? 0,
            summary.lastActiveTime ?? 0,
            pending.latestFillTime,
          ) || null,
        dayKeyWib: summary.dayKeyWib,
        todaySummaryDateWib: summary.todaySummaryDateWib,
        spotBuyTodayUsd: summary.spotBuyTodayUsd,
        spotSellTodayUsd: summary.spotSellTodayUsd,
        netSpotFlowTodayUsd: summary.netSpotFlowTodayUsd,
        realizedPnlTodayAllUsd: summary.realizedPnlTodayAllUsd,
        realizedPnlTodayPerpUsd: summary.realizedPnlTodayPerpUsd,
        spotFlowByTokenToday: summary.spotFlowByTokenToday,
      });
    } catch {
      // Ignore DB closed/teardown errors gracefully
    }
  }

  private async handleMessage(rawData: unknown): Promise<void> {
    if (typeof rawData !== 'string') return;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawData);
    } catch {
      return;
    }

    const envelope = WsEnvelopeSchema.safeParse(parsedJson);
    if (!envelope.success) return;

    const { channel, data } = envelope.data;

    if (channel === 'pong') {
      this.lastPongAt = this.now();
      return;
    }

    if (channel === 'allMids') {
      const parsedMids = WsAllMidsDataSchema.safeParse(data);
      if (parsedMids.success) {
        this.midsStore.applyMidsUpdate(parsedMids.data.mids);
      }
      return;
    }

    if (channel === 'userFills') {
      const parsedFills = WsUserFillsDataSchema.safeParse(data);
      if (!parsedFills.success) return;

      const address = normalizeWalletAddress(parsedFills.data.user);
      const isSnapshot = Boolean(parsedFills.data.isSnapshot);
      const currentNow = this.now();

      // Keep 00:00:00 WIB boundary clean before writing incoming WS fills
      await ensureWibDayRollover(this.db, currentNow).catch(() => {});
      const startOfTodayWibMs = getStartOfTodayWibMs(currentNow);

      const spotLookup = this.getSpotLookup();
      const midsSnapshot = this.midsStore.getSnapshot();
      const midsRecord: Record<string, string> = { ...midsSnapshot };

      const storedToday: StoredFillRecord[] = [];
      const detectedDexs = new Set<string>();

      for (const rawFill of parsedFills.data.fills) {
        const resolved = resolveCoinDisplay(rawFill.coin, spotLookup ?? undefined);
        if (resolved.isHip3 && resolved.dex) {
          detectedDexs.add(resolved.dex);
        }

        if (rawFill.time < startOfTodayWibMs) continue;

        if (spotLookup) {
          const enriched = enrichFill(rawFill, spotLookup, midsRecord);
          storedToday.push({
            address,
            coin: rawFill.coin,
            tid: rawFill.tid,
            oid: rawFill.oid,
            hash: rawFill.hash,
            px: rawFill.px,
            sz: rawFill.sz,
            side: rawFill.side,
            time: rawFill.time,
            startPosition: rawFill.startPosition,
            dir: rawFill.dir,
            closedPnl: rawFill.closedPnl,
            fee: rawFill.fee,
            feeToken: rawFill.feeToken,
            feeUsd: enriched.feeUsd,
            quotePriceUsd: enriched.quotePriceUsd,
            notionalUsd: enriched.notionalUsd,
            market: enriched.market,
            baseSymbol: enriched.resolved.baseSymbol,
          });
        } else {
          const px = Number(rawFill.px) || 0;
          const sz = Number(rawFill.sz) || 0;
          const feeNum = Number(rawFill.fee) || 0;
          storedToday.push({
            address,
            coin: rawFill.coin,
            tid: rawFill.tid,
            oid: rawFill.oid,
            hash: rawFill.hash,
            px: rawFill.px,
            sz: rawFill.sz,
            side: rawFill.side,
            time: rawFill.time,
            startPosition: rawFill.startPosition,
            dir: rawFill.dir,
            closedPnl: rawFill.closedPnl,
            fee: rawFill.fee,
            feeToken: rawFill.feeToken,
            feeUsd: feeNum,
            quotePriceUsd: 1,
            notionalUsd: px * sz,
            market: resolved.market,
            baseSymbol: resolved.baseSymbol,
          });
        }
      }

      if (storedToday.length > 0) {
        // Identify strictly brand-new fills via O(k) composite-key lookup BEFORE bulkPut
        // so coalesced incremental summary deltas never double-count duplicate fills!
        let brandNewFills: StoredFillRecord[] = [];
        if (!isSnapshot) {
          const keys = storedToday.map(
            (f) => [f.address, f.coin, f.tid] as [string, string, number],
          );
          const existingRows = await this.db.fillsToday.bulkGet(keys).catch(() => []);
          const seenBatch = new Set<string>();
          for (let i = 0; i < storedToday.length; i++) {
            const fill = storedToday[i]!;
            const batchKey = `${fill.coin}:${fill.tid}`;
            if (existingRows[i] === undefined && !seenBatch.has(batchKey)) {
              seenBatch.add(batchKey);
              brandNewFills.push(fill);
            }
          }
        }

        // Strictly uses bulkPut keyed by [address+coin+tid] for 100% idempotency with REST
        await upsertFillsToday(this.db, storedToday);

        const latestWsFillTime = storedToday.reduce(
          (max, f) => (f.time > max ? f.time : max),
          0,
        );

        // Coalesced 2.5s debounce + O(k) incremental delta write (NEVER scans 10K rows per WS tick!)
        if (isSnapshot || brandNewFills.length > 0) {
          this.scheduleCoalescedSummaryUpdate({
            address,
            brandNewFills,
            latestFillTime: latestWsFillTime || currentNow,
            startOfTodayWibMs,
            isSnapshot,
          });
        }
      }

      if (this.onHip3DexDetected) {
        for (const dex of detectedDexs) {
          this.onHip3DexDetected(address, dex);
        }
      }

      this.onUserFillsReceived?.({
        address,
        isSnapshot,
        fills: storedToday,
      });
    }
  }
}
