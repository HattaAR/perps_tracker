import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';

type Listener = () => void;

export interface LiveMidsStoreOptions {
  throttleMs?: number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

/**
 * Isolated external store for high-frequency WebSocket `allMids` ticks.
 *
 * Designed for React `useSyncExternalStore`:
 * - Batches incoming updates on a throttle window (default 300ms).
 * - Supports per-coin subscriptions so ticking `ETH` NEVER re-renders a `BTC` cell,
 *   and heavy components like `PnlChart` (which never subscribe here) get 0 re-renders!
 */
export class LiveMidsStore {
  private mids: Record<string, string> = {};
  private pending: Record<string, string> = {};
  private hasPending = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly throttleMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

  private readonly globalListeners = new Set<Listener>();
  private readonly coinListeners = new Map<string, Set<Listener>>();

  constructor(options: LiveMidsStoreOptions = {}) {
    this.throttleMs = options.throttleMs ?? 300;
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => globalThis.clearTimeout(handle));
  }

  /**
   * Stages incoming `allMids` map for throttled flush (or flushes immediately if throttleMs <= 0).
   */
  applyMidsUpdate(incoming: Readonly<Record<string, string>>): void {
    let anyNew = false;
    for (const [coin, price] of Object.entries(incoming)) {
      if (this.mids[coin] !== price || this.pending[coin] !== price) {
        this.pending[coin] = price;
        anyNew = true;
      }
    }
    if (!anyNew) return;
    this.hasPending = true;

    if (this.throttleMs <= 0) {
      this.flushNow();
      return;
    }

    if (this.flushTimer === null) {
      this.flushTimer = this.setTimer(() => {
        this.flushTimer = null;
        this.flushNow();
      }, this.throttleMs);
    }
  }

  /**
   * Commits staged mid updates immediately and notifies ONLY listeners for changed coins
   * (plus global snapshot listeners).
   */
  flushNow(): void {
    if (this.flushTimer !== null) {
      this.clearTimer(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.hasPending) return;

    const changedCoins: string[] = [];
    const nextMids = { ...this.mids };

    for (const [coin, price] of Object.entries(this.pending)) {
      if (nextMids[coin] !== price) {
        nextMids[coin] = price;
        changedCoins.push(coin);
      }
    }

    this.pending = {};
    this.hasPending = false;

    if (changedCoins.length === 0) return;
    this.mids = nextMids;

    // Notify ONLY per-coin subscribers whose coin actually ticked
    for (const coin of changedCoins) {
      const subs = this.coinListeners.get(coin);
      if (subs) {
        for (const listener of subs) {
          listener();
        }
      }
    }

    // Notify global listeners once per batch flush
    for (const listener of this.globalListeners) {
      listener();
    }
  }

  clear(): void {
    if (this.flushTimer !== null) {
      this.clearTimer(this.flushTimer);
      this.flushTimer = null;
    }
    const prevCoins = Object.keys(this.mids);
    this.mids = {};
    this.pending = {};
    this.hasPending = false;

    for (const coin of prevCoins) {
      const subs = this.coinListeners.get(coin);
      if (subs) {
        for (const listener of subs) {
          listener();
        }
      }
    }
    for (const listener of this.globalListeners) {
      listener();
    }
  }

  getSnapshot = (): Readonly<Record<string, string>> => this.mids;

  getMid(coin: string): string | undefined {
    return this.mids[coin];
  }

  getNumericMid(coin: string): number | null {
    const raw = this.mids[coin];
    if (raw === undefined) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  subscribeAll = (listener: Listener): (() => void) => {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  };

  subscribeCoin(coin: string, listener: Listener): () => void {
    let set = this.coinListeners.get(coin);
    if (!set) {
      set = new Set<Listener>();
      this.coinListeners.set(coin, set);
    }
    set.add(listener);
    return () => {
      const existing = this.coinListeners.get(coin);
      if (!existing) return;
      existing.delete(listener);
      if (existing.size === 0) {
        this.coinListeners.delete(coin);
      }
    };
  }
}

export const liveMidsStore = new LiveMidsStore();

export function useLiveMid(coin: string): string | undefined {
  return useSyncExternalStore(
    (onStoreChange) => liveMidsStore.subscribeCoin(coin, onStoreChange),
    () => liveMidsStore.getMid(coin),
    () => undefined,
  );
}

export function useLiveMidsSnapshot(
  store: LiveMidsStore = liveMidsStore,
): Readonly<Record<string, string>> {
  return useSyncExternalStore(
    store.subscribeAll,
    store.getSnapshot,
    store.getSnapshot,
  );
}

const EMPTY_MIDS_SNAPSHOT: Readonly<Record<string, string>> = Object.freeze({});

/**
 * Granular `allMids` subscription hook built on `liveMidsStore.subscribeCoin`:
 * - Subscribes ONLY to the specific `coins` actually held/displayed by the caller.
 * - Unrelated coins ticking in Hyperliquid `allMids` trigger ZERO notifications & ZERO re-renders!
 * - Optional `throttleMs` (e.g. `1000` on Overview) limits recomputation frequency further
 *   via leading + trailing throttle while keeping exact referential stability (`Object.is`)
 *   when none of the watched coins changed value.
 */
export function useLiveMidsForCoins(
  coins: readonly string[],
  throttleMs = 0,
  store: LiveMidsStore = liveMidsStore,
): Readonly<Record<string, string>> {
  const coinsKey = useMemo(() => {
    if (coins.length === 0) return '';
    const unique = new Set<string>();
    for (const raw of coins) {
      const cleaned = raw.trim();
      if (cleaned) unique.add(cleaned);
    }
    return Array.from(unique).sort().join('\0');
  }, [coins]);

  const watchedCoins = useMemo(
    () => (coinsKey ? coinsKey.split('\0') : []),
    [coinsKey],
  );

  const cachedRef = useRef<{
    key: string;
    snapshot: Readonly<Record<string, string>>;
  }>({ key: '', snapshot: EMPTY_MIDS_SNAPSHOT });

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (watchedCoins.length === 0) {
        return () => {};
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      let lastEmitAt = 0;

      const handleTick = () => {
        if (throttleMs <= 0) {
          onStoreChange();
          return;
        }
        const now = Date.now();
        const elapsed = now - lastEmitAt;
        if (lastEmitAt === 0 || elapsed >= throttleMs) {
          if (timer !== null) {
            globalThis.clearTimeout(timer);
            timer = null;
          }
          lastEmitAt = now;
          onStoreChange();
          return;
        }
        if (timer === null) {
          const remaining = Math.max(0, throttleMs - elapsed);
          timer = globalThis.setTimeout(() => {
            timer = null;
            lastEmitAt = Date.now();
            onStoreChange();
          }, remaining);
        }
      };

      const unsubs = watchedCoins.map((coin) => store.subscribeCoin(coin, handleTick));
      return () => {
        if (timer !== null) {
          globalThis.clearTimeout(timer);
          timer = null;
        }
        for (const unsub of unsubs) {
          unsub();
        }
      };
    },
    [watchedCoins, throttleMs, store],
  );

  const getSnapshot = useCallback((): Readonly<Record<string, string>> => {
    if (watchedCoins.length === 0) {
      return EMPTY_MIDS_SNAPSHOT;
    }

    const prev = cachedRef.current;
    const sameKey = prev.key === coinsKey;

    let presentCount = 0;
    let changed = !sameKey;

    for (const coin of watchedCoins) {
      const mid = store.getMid(coin);
      if (mid !== undefined) {
        presentCount++;
      }
      if (!changed && prev.snapshot[coin] !== mid) {
        changed = true;
      }
    }

    if (!changed && Object.keys(prev.snapshot).length === presentCount) {
      return prev.snapshot;
    }

    if (presentCount === 0) {
      cachedRef.current = { key: coinsKey, snapshot: EMPTY_MIDS_SNAPSHOT };
      return EMPTY_MIDS_SNAPSHOT;
    }

    const next: Record<string, string> = {};
    for (const coin of watchedCoins) {
      const mid = store.getMid(coin);
      if (mid !== undefined) {
        next[coin] = mid;
      }
    }
    cachedRef.current = { key: coinsKey, snapshot: next };
    return next;
  }, [watchedCoins, coinsKey, store]);

  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_MIDS_SNAPSHOT);
}
