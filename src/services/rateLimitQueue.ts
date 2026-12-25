import { HyperliquidApiError } from './hyperliquidClient';

export type RateLimitLane = 'background' | 'ledger' | 'fills' | 'active';

/**
 * Exact active lane budgets (strictly totaling 1,100 w/mnt + 100 w/mnt empty buffer
 * below Hyperliquid's 1,200 w/mnt per-IP limit):
 * - Lane 1A (`background`): 250 w/mnt (position sweeps + maintenance: Borrow/Lend 1h, HIP-3 24h)
 * - Lane 1B (`ledger`):     100 w/mnt (slow round-robin `userNonFundingLedgerUpdates`, ~5 wallets/min × 20w)
 * - Lane 2  (`fills`):      350 w/mnt (userFillsByTime / userFills + Priority Diff Queue)
 * - Lane 3  (`active`):     400 w/mnt (high-priority active wallet + paced "Dibuka sejak")
 */
export const LANE_WEIGHT_BUDGETS: Readonly<Record<RateLimitLane, number>> = {
  background: 250,
  ledger: 100,
  fills: 350,
  active: 400,
};

export const GLOBAL_ACTIVE_WEIGHT_BUDGET = 1100;
export const EMPTY_BUFFER_WEIGHT = 100;
export const RATE_LIMIT_WINDOW_MS = 60_000;

export const DEFAULT_BACKOFF_BASE_MS = 2_000;
export const DEFAULT_BACKOFF_MAX_MS = 16_000;
export const DEFAULT_MAX_RETRIES = 3;

interface WeightLedgerEntry {
  lane: RateLimitLane;
  weight: number;
  timestamp: number;
}

interface QueuedTask<T> {
  id: number;
  lane: RateLimitLane;
  priority: number;
  estimatedWeight: number;
  signal?: AbortSignal;
  maxRetries: number;
  attempt: number;
  computeExtraWeight?: (result: T) => number;
  fn: (signal?: AbortSignal) => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
  abortHandler?: () => void;
}

export interface EnqueueOptions<T> {
  lane: RateLimitLane;
  weight: number;
  /** Higher number executes earlier within the same lane (default 0). */
  priority?: number;
  signal?: AbortSignal;
  maxRetries?: number;
  /** Optional post-response dynamic weight callback (e.g. `+ceil(items.length / 20)`). */
  computeExtraWeight?: (result: T) => number;
}

export interface RateLimitQueueOptions {
  laneBudgets?: Partial<Record<RateLimitLane, number>>;
  globalBudget?: number;
  windowMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  maxRetries?: number;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  /** Optional hook invoked when HTTP 429 triggers backoff (for Worker ↔ Main Thread sync). */
  on429Backoff?: (backoffUntilMs: number) => void;
}

export interface RateLimitQueueMetrics {
  windowMs: number;
  globalBudget: number;
  bufferReserved: number;
  globalUsed: number;
  globalRemaining: number;
  laneUsed: Record<RateLimitLane, number>;
  laneRemaining: Record<RateLimitLane, number>;
  queuedByLane: Record<RateLimitLane, number>;
  inFlightCount: number;
  backoffUntilMs: number | null;
  total429Count: number;
  totalExecuted: number;
}

const LANE_PRIORITY_ORDER: readonly RateLimitLane[] = ['active', 'fills', 'background', 'ledger'];

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function isRetryableNetworkOrServerError(err: unknown): boolean {
  if (err instanceof HyperliquidApiError) {
    return err.status === 429 || err.status >= 500 || err.status === 408;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'HyperliquidSchemaError') {
      return false;
    }
    return true;
  }
  return false;
}

export class RateLimitQueue {
  private readonly laneBudgets: Record<RateLimitLane, number>;
  private readonly globalBudget: number;
  private readonly windowMs: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly defaultMaxRetries: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;
  private on429BackoffListener?: (backoffUntilMs: number) => void;

  private readonly queues: Record<RateLimitLane, QueuedTask<unknown>[]> = {
    active: [],
    fills: [],
    background: [],
    ledger: [],
  };
  private readonly ledger: WeightLedgerEntry[] = [];
  private nextTaskId = 1;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightCount = 0;
  private globalBackoffUntilMs = 0;
  private backgroundPauseUntilMs = 0;
  private consecutive429 = 0;
  private total429Count = 0;
  private totalExecuted = 0;
  private paused = false;

  constructor(options: RateLimitQueueOptions = {}) {
    this.laneBudgets = {
      background: options.laneBudgets?.background ?? LANE_WEIGHT_BUDGETS.background,
      ledger: options.laneBudgets?.ledger ?? LANE_WEIGHT_BUDGETS.ledger,
      fills: options.laneBudgets?.fills ?? LANE_WEIGHT_BUDGETS.fills,
      active: options.laneBudgets?.active ?? LANE_WEIGHT_BUDGETS.active,
    };
    const sumLanes =
      this.laneBudgets.background +
      this.laneBudgets.ledger +
      this.laneBudgets.fills +
      this.laneBudgets.active;
    this.globalBudget = options.globalBudget ?? Math.min(GLOBAL_ACTIVE_WEIGHT_BUDGET, sumLanes);
    this.windowMs = options.windowMs ?? RATE_LIMIT_WINDOW_MS;
    this.backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    this.backoffMaxMs = options.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
    this.defaultMaxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => globalThis.clearTimeout(handle));
    this.on429BackoffListener = options.on429Backoff;
  }

  /**
   * Registers or replaces the cross-context 429 backoff listener (Worker ↔ Main Thread).
   */
  set429BackoffListener(listener?: (backoffUntilMs: number) => void): void {
    this.on429BackoffListener = listener;
  }

  /**
   * Synchronizes an external HTTP 429 backoff window (e.g. received from the peer Worker
   * or Main Thread) so both contexts pause together without tripping the IP 1,200 w/mnt cap.
   */
  applyExternalBackoff(backoffUntilMs: number): void {
    if (!Number.isFinite(backoffUntilMs)) return;
    const nowMs = this.now();
    if (backoffUntilMs <= nowMs) return;
    const delayMs = backoffUntilMs - nowMs;
    this.globalBackoffUntilMs = Math.max(this.globalBackoffUntilMs, backoffUntilMs);
    this.backgroundPauseUntilMs = Math.max(
      this.backgroundPauseUntilMs,
      nowMs + Math.round(delayMs * 1.5),
    );
    const waitMs = this.computeNextWaitMs(nowMs);
    if (waitMs !== null && !this.paused) {
      this.scheduleWake(waitMs);
    }
  }

  /**
   * Pauses/resumes dispatching (used when switching between Leader and Passive tab roles).
   */
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.pump();
    } else if (this.wakeTimer !== null) {
      this.clearTimer(this.wakeTimer);
      this.wakeTimer = null;
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  /**
   * Cancels all queued (not yet started) tasks across all lanes (or a specific lane).
   */
  clearPending(lane?: RateLimitLane): void {
    const targets: readonly RateLimitLane[] = lane ? [lane] : LANE_PRIORITY_ORDER;
    for (const targetLane of targets) {
      const items = this.queues[targetLane].splice(0);
      for (const task of items) {
        if (task.signal && task.abortHandler) {
          task.signal.removeEventListener('abort', task.abortHandler);
        }
        task.reject(createAbortError());
      }
    }
    const hasAnyRemaining = LANE_PRIORITY_ORDER.some((l) => this.queues[l].length > 0);
    if (!hasAnyRemaining && this.wakeTimer !== null) {
      this.clearTimer(this.wakeTimer);
      this.wakeTimer = null;
    }
  }

  /**
   * Records additional dynamic item weight post-response (e.g. `+ceil(items.length / 20)`).
   */
  recordExtraWeight(lane: RateLimitLane, extraWeight: number): void {
    if (!Number.isFinite(extraWeight) || extraWeight <= 0) return;
    this.ledger.push({
      lane,
      weight: Math.ceil(extraWeight),
      timestamp: this.now(),
    });
  }

  enqueue<T>(
    fn: (signal?: AbortSignal) => Promise<T>,
    options: EnqueueOptions<T>,
  ): Promise<T> {
    if (options.signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask<T> = {
        id: this.nextTaskId++,
        lane: options.lane,
        priority: options.priority ?? 0,
        estimatedWeight: Math.max(1, Math.ceil(options.weight)),
        signal: options.signal,
        maxRetries: options.maxRetries ?? this.defaultMaxRetries,
        attempt: 0,
        computeExtraWeight: options.computeExtraWeight,
        fn,
        resolve,
        reject,
      };

      if (options.signal) {
        const onAbort = () => {
          const list = this.queues[task.lane];
          const idx = list.findIndex((item) => item.id === task.id);
          if (idx !== -1) {
            list.splice(idx, 1);
            reject(createAbortError());
          }
        };
        task.abortHandler = onAbort;
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      this.insertByPriority(task as QueuedTask<unknown>);
      this.pump();
    });
  }

  getMetrics(): RateLimitQueueMetrics {
    const currentNow = this.now();
    this.pruneExpiredEntries(currentNow);

    const laneUsed: Record<RateLimitLane, number> = {
      background: 0,
      ledger: 0,
      fills: 0,
      active: 0,
    };
    let globalUsed = 0;

    for (const entry of this.ledger) {
      laneUsed[entry.lane] += entry.weight;
      globalUsed += entry.weight;
    }

    return {
      windowMs: this.windowMs,
      globalBudget: this.globalBudget,
      bufferReserved: EMPTY_BUFFER_WEIGHT,
      globalUsed,
      globalRemaining: Math.max(0, this.globalBudget - globalUsed),
      laneUsed,
      laneRemaining: {
        background: Math.max(0, this.laneBudgets.background - laneUsed.background),
        ledger: Math.max(0, this.laneBudgets.ledger - laneUsed.ledger),
        fills: Math.max(0, this.laneBudgets.fills - laneUsed.fills),
        active: Math.max(0, this.laneBudgets.active - laneUsed.active),
      },
      queuedByLane: {
        background: this.queues.background.length,
        ledger: this.queues.ledger.length,
        fills: this.queues.fills.length,
        active: this.queues.active.length,
      },
      inFlightCount: this.inFlightCount,
      backoffUntilMs:
        this.globalBackoffUntilMs > currentNow ? this.globalBackoffUntilMs : null,
      total429Count: this.total429Count,
      totalExecuted: this.totalExecuted,
    };
  }

  private insertByPriority(task: QueuedTask<unknown>): void {
    const list = this.queues[task.lane];
    let insertIdx = list.length;
    for (let i = 0; i < list.length; i++) {
      if (task.priority > list[i]!.priority) {
        insertIdx = i;
        break;
      }
    }
    list.splice(insertIdx, 0, task);
  }

  private pruneExpiredEntries(currentNow: number): void {
    const cutoff = currentNow - this.windowMs;
    while (this.ledger.length > 0 && this.ledger[0]!.timestamp <= cutoff) {
      this.ledger.shift();
    }
  }

  private getCurrentUsage(currentNow: number): {
    globalUsed: number;
    laneUsed: Record<RateLimitLane, number>;
  } {
    this.pruneExpiredEntries(currentNow);
    const laneUsed: Record<RateLimitLane, number> = {
      background: 0,
      ledger: 0,
      fills: 0,
      active: 0,
    };
    let globalUsed = 0;
    for (const entry of this.ledger) {
      laneUsed[entry.lane] += entry.weight;
      globalUsed += entry.weight;
    }
    return { globalUsed, laneUsed };
  }

  private canDispatchLane(
    lane: RateLimitLane,
    weight: number,
    currentNow: number,
    usage: { globalUsed: number; laneUsed: Record<RateLimitLane, number> },
  ): boolean {
    if (currentNow < this.globalBackoffUntilMs) {
      return false;
    }
    if (lane !== 'active' && currentNow < this.backgroundPauseUntilMs) {
      return false;
    }

    const laneBudget = this.laneBudgets[lane];
    const fitsLane =
      usage.laneUsed[lane] + weight <= laneBudget ||
      (usage.laneUsed[lane] === 0 && weight > laneBudget);
    const fitsGlobal =
      usage.globalUsed + weight <= this.globalBudget ||
      (usage.globalUsed === 0 && weight > this.globalBudget);

    return fitsLane && fitsGlobal;
  }

  private computeNextWaitMs(currentNow: number): number | null {
    const hasPending = LANE_PRIORITY_ORDER.some((lane) => this.queues[lane].length > 0);
    if (!hasPending) return null;

    let minDelay = Number.POSITIVE_INFINITY;

    if (this.globalBackoffUntilMs > currentNow) {
      minDelay = Math.min(minDelay, this.globalBackoffUntilMs - currentNow);
    }

    const hasNonActivePending =
      this.queues.fills.length > 0 ||
      this.queues.background.length > 0 ||
      this.queues.ledger.length > 0;
    if (hasNonActivePending && this.backgroundPauseUntilMs > currentNow) {
      minDelay = Math.min(minDelay, this.backgroundPauseUntilMs - currentNow);
    }

    if (this.ledger.length > 0) {
      const oldestExpiry = this.ledger[0]!.timestamp + this.windowMs - currentNow;
      minDelay = Math.min(minDelay, Math.max(10, oldestExpiry + 1));
    }

    return Number.isFinite(minDelay) ? Math.max(10, minDelay) : 50;
  }

  private scheduleWake(delayMs: number): void {
    if (this.wakeTimer !== null) {
      this.clearTimer(this.wakeTimer);
    }
    this.wakeTimer = this.setTimer(() => {
      this.wakeTimer = null;
      this.pump();
    }, delayMs);
  }

  private computeBackoffDelayMs(attempt: number, retryAfterMs: number | null): number {
    if (retryAfterMs !== null && retryAfterMs > 0) {
      const jitter = Math.round(retryAfterMs * 0.1 * this.random());
      return retryAfterMs + jitter;
    }
    const exp = Math.min(this.backoffMaxMs, this.backoffBaseMs * 2 ** Math.max(0, attempt - 1));
    const jitter = Math.round(exp * 0.25 * this.random());
    return exp + jitter;
  }

  private pump(): void {
    if (this.paused) return;

    const currentNow = this.now();
    let dispatchedAny = true;

    while (dispatchedAny && !this.paused) {
      dispatchedAny = false;
      const usage = this.getCurrentUsage(currentNow);

      for (const lane of LANE_PRIORITY_ORDER) {
        const list = this.queues[lane];
        if (list.length === 0) continue;

        const nextTask = list[0]!;
        if (nextTask.signal?.aborted) {
          list.shift();
          nextTask.reject(createAbortError());
          dispatchedAny = true;
          break;
        }

        if (this.canDispatchLane(lane, nextTask.estimatedWeight, currentNow, usage)) {
          list.shift();
          if (nextTask.signal && nextTask.abortHandler) {
            nextTask.signal.removeEventListener('abort', nextTask.abortHandler);
            nextTask.abortHandler = undefined;
          }

          this.ledger.push({
            lane,
            weight: nextTask.estimatedWeight,
            timestamp: currentNow,
          });
          this.executeTask(nextTask);
          dispatchedAny = true;
          break;
        }
      }
    }

    const waitMs = this.computeNextWaitMs(this.now());
    if (waitMs !== null) {
      this.scheduleWake(waitMs);
    }
  }

  private executeTask(task: QueuedTask<unknown>): void {
    this.inFlightCount++;
    this.totalExecuted++;

    Promise.resolve()
      .then(() => task.fn(task.signal))
      .then((result) => {
        this.inFlightCount = Math.max(0, this.inFlightCount - 1);
        this.consecutive429 = 0;

        if (task.computeExtraWeight) {
          const extra = task.computeExtraWeight(result);
          if (extra > 0) {
            this.recordExtraWeight(task.lane, extra);
          }
        }
        task.resolve(result);
        this.pump();
      })
      .catch((err: unknown) => {
        this.inFlightCount = Math.max(0, this.inFlightCount - 1);

        if (task.signal?.aborted) {
          task.reject(createAbortError());
          this.pump();
          return;
        }

        const is429 = err instanceof HyperliquidApiError && err.status === 429;
        const retryable = isRetryableNetworkOrServerError(err);

        if (is429) {
          this.total429Count++;
          this.consecutive429++;
          const delayMs = this.computeBackoffDelayMs(
            this.consecutive429,
            err.retryAfterMs,
          );
          const nowMs = this.now();
          // Pause all traffic briefly on 429, and keep background/fills paused slightly longer
          // so Lane 3 (active wallet) always recovers first!
          this.globalBackoffUntilMs = Math.max(this.globalBackoffUntilMs, nowMs + delayMs);
          this.backgroundPauseUntilMs = Math.max(
            this.backgroundPauseUntilMs,
            nowMs + Math.round(delayMs * 1.5),
          );
          this.on429BackoffListener?.(this.globalBackoffUntilMs);
        }

        if (retryable && task.attempt < task.maxRetries) {
          task.attempt++;
          const retryDelayMs = is429
            ? Math.max(0, this.globalBackoffUntilMs - this.now())
            : this.computeBackoffDelayMs(task.attempt, null);

          let retryTimer: ReturnType<typeof setTimeout> | null = null;
          const onRetryAbort = () => {
            if (retryTimer !== null) {
              this.clearTimer(retryTimer);
              retryTimer = null;
            }
            task.reject(createAbortError());
          };

          if (task.signal) {
            task.signal.addEventListener('abort', onRetryAbort, { once: true });
          }

          retryTimer = this.setTimer(() => {
            retryTimer = null;
            if (task.signal) {
              task.signal.removeEventListener('abort', onRetryAbort);
            }
            if (task.signal?.aborted) {
              task.reject(createAbortError());
              return;
            }
            // Re-queue with slight priority boost so retried call isn't starved
            task.priority += 1;
            if (task.signal) {
              const onQueuedAbort = () => {
                const list = this.queues[task.lane];
                const idx = list.findIndex((item) => item.id === task.id);
                if (idx !== -1) {
                  list.splice(idx, 1);
                  task.reject(createAbortError());
                }
              };
              task.abortHandler = onQueuedAbort;
              task.signal.addEventListener('abort', onQueuedAbort, { once: true });
            }
            this.insertByPriority(task);
            this.pump();
          }, retryDelayMs);
        } else {
          task.reject(err);
        }

        this.pump();
      });
  }
}

/**
 * Main-Thread RateLimitQueue singleton strictly locked to Lane 3 (`active: 400 w/mnt`).
 * Combined with the Dedicated Sweep Worker's `700 w/mnt` (`background 250 + ledger 100 + fills 350`),
 * the mathematical IP ceiling stays strictly `<= 1,100 w/mnt` (+ `100 w/mnt` empty buffer).
 */
export const WORKER_LANE_WEIGHT_BUDGET =
  LANE_WEIGHT_BUDGETS.background + LANE_WEIGHT_BUDGETS.ledger + LANE_WEIGHT_BUDGETS.fills; // 700 w/mnt

export const MAIN_THREAD_ACTIVE_WEIGHT_BUDGET = LANE_WEIGHT_BUDGETS.active; // 400 w/mnt

export const rateLimitQueue = new RateLimitQueue({
  laneBudgets: {
    background: 0,
    ledger: 0,
    fills: 0,
    active: MAIN_THREAD_ACTIVE_WEIGHT_BUDGET,
  },
  globalBudget: MAIN_THREAD_ACTIVE_WEIGHT_BUDGET,
});
