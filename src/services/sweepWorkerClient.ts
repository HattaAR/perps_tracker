import { normalizeWalletAddress, trackerDb, type WibCleanupResult } from '../db/trackerDb';
import { createDataService } from './dataService';
import {
  LANE_WEIGHT_BUDGETS,
  RateLimitQueue,
  WORKER_LANE_WEIGHT_BUDGET,
} from './rateLimitQueue';
import {
  BackgroundSyncEngine,
  DEFAULT_SWEEP_INTERVAL_MODE,
  type BackgroundSyncProgress,
  type SweepIntervalMode,
} from './sweepEngine';
import type { SweepWorkerCommand, SweepWorkerEvent } from '../workers/sweepWorkerTypes';

export interface SweepWorkerClientOptions {
  intervalMode?: SweepIntervalMode;
  onProgress?: (progress: BackgroundSyncProgress) => void;
  onCacheUpdated?: (detail: {
    address: string;
    kind: 'snapshot' | 'fills' | 'ledger' | 'portfolio';
  }) => void;
  onPruned?: (result: WibCleanupResult) => void;
  on429Backoff?: (backoffUntilMs: number) => void;
  onError?: (message: string) => void;
  /** Optional custom factory for unit-testing Dedicated Worker postMessage protocol cleanly. */
  createWorker?: () => Worker;
  /** Allows unit tests to disable Web Worker spawning and verify fallback cleanly. */
  disableWorker?: boolean;
}

/**
 * Main-thread bridge controlling the Dedicated Sweep Web Worker (`src/workers/sweep.worker.ts`).
 * - Spawned ONLY by the Leader Tab (Passive tabs NEVER create a Worker).
 * - Automatically falls back to an in-process `BackgroundSyncEngine` in environments without
 *   global `Worker` (e.g., Vitest / happy-dom / jsdom).
 */
export class SweepWorkerClient {
  private readonly onProgress?: (progress: BackgroundSyncProgress) => void;
  private readonly onCacheUpdated?: (detail: {
    address: string;
    kind: 'snapshot' | 'fills' | 'ledger' | 'portfolio';
  }) => void;
  private readonly onPruned?: (result: WibCleanupResult) => void;
  private readonly on429Backoff?: (backoffUntilMs: number) => void;
  private readonly onError?: (message: string) => void;
  private readonly createWorker?: () => Worker;
  private readonly disableWorker: boolean;

  private worker: Worker | null = null;
  private fallbackQueue: RateLimitQueue | null = null;
  private fallbackEngine: BackgroundSyncEngine | null = null;
  private fallbackPriorityAbort: AbortController | null = null;
  private readonly fallbackPendingPriority = new Set<string>();
  private fallbackDrainingPriority = false;

  private intervalMode: SweepIntervalMode;
  private activeAddress: string | null = null;
  private paused = false;
  private started = false;

  constructor(options: SweepWorkerClientOptions = {}) {
    this.intervalMode = options.intervalMode ?? DEFAULT_SWEEP_INTERVAL_MODE;
    this.onProgress = options.onProgress;
    this.onCacheUpdated = options.onCacheUpdated;
    this.onPruned = options.onPruned;
    this.on429Backoff = options.on429Backoff;
    this.onError = options.onError;
    this.createWorker = options.createWorker;
    this.disableWorker = Boolean(options.disableWorker);
  }

  isUsingDedicatedWorker(): boolean {
    return this.worker !== null;
  }

  private ensureBackend(): void {
    if (this.worker || this.fallbackEngine) return;

    if (!this.disableWorker && (this.createWorker || typeof Worker !== 'undefined')) {
      try {
        const w = this.createWorker
          ? this.createWorker()
          : new Worker(new URL('../workers/sweep.worker.ts', import.meta.url), {
              type: 'module',
            });
        w.onmessage = (event: MessageEvent<SweepWorkerEvent>) => {
          const msg = event.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'PROGRESS') {
            this.onProgress?.(msg.progress);
          } else if (msg.type === 'CACHE_UPDATED') {
            this.onCacheUpdated?.(msg.detail);
          } else if (msg.type === 'PRUNED') {
            this.onPruned?.(msg.result);
          } else if (msg.type === 'BACKOFF_429') {
            this.on429Backoff?.(msg.backoffUntilMs);
          } else if (msg.type === 'ERROR') {
            this.onError?.(msg.message);
          }
        };
        w.onerror = (ev) => {
          this.onError?.(ev.message || 'Sweep Web Worker runtime error');
        };
        this.worker = w;
        return;
      } catch {
        // Fall through cleanly to in-process fallback engine
      }
    }

    this.fallbackQueue = new RateLimitQueue({
      laneBudgets: {
        background: LANE_WEIGHT_BUDGETS.background,
        ledger: LANE_WEIGHT_BUDGETS.ledger,
        fills: LANE_WEIGHT_BUDGETS.fills,
        active: 0,
      },
      globalBudget: WORKER_LANE_WEIGHT_BUDGET,
      on429Backoff: (until) => this.on429Backoff?.(until),
    });

    this.fallbackEngine = new BackgroundSyncEngine({
      dataService: createDataService(),
      queue: this.fallbackQueue,
      db: trackerDb,
      intervalMode: this.intervalMode,
      onProgress: (prog) => this.onProgress?.(prog),
      onCacheUpdated: (detail) => this.onCacheUpdated?.(detail),
      onPruned: (res) => this.onPruned?.(res),
    });
  }

  private postToWorker(command: SweepWorkerCommand): void {
    this.worker?.postMessage(command);
  }

  private async drainFallbackPriorityQueue(): Promise<void> {
    if (this.fallbackDrainingPriority || !this.fallbackEngine) return;
    this.fallbackDrainingPriority = true;

    try {
      while (this.fallbackPendingPriority.size > 0 && this.fallbackEngine) {
        if (!this.fallbackPriorityAbort || this.fallbackPriorityAbort.signal.aborted) {
          this.fallbackPriorityAbort = new AbortController();
        }
        const { signal } = this.fallbackPriorityAbort;
        const batch = Array.from(this.fallbackPendingPriority);
        this.fallbackPendingPriority.clear();

        await this.fallbackEngine.syncWalletsNow(batch, signal);
        if (signal.aborted) break;
      }
    } catch {
      // Aborted cleanly
    } finally {
      this.fallbackDrainingPriority = false;
      if (
        this.fallbackPendingPriority.size > 0 &&
        this.fallbackEngine &&
        !this.fallbackPriorityAbort?.signal.aborted
      ) {
        void this.drainFallbackPriorityQueue();
      }
    }
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.ensureBackend();

    if (this.worker) {
      this.postToWorker({
        type: 'START_SWEEP',
        intervalMode: this.intervalMode,
        activeAddress: this.activeAddress,
        paused: this.paused,
      });
    } else if (this.fallbackEngine) {
      this.fallbackEngine.setActiveAddress(this.activeAddress);
      this.fallbackEngine.setIntervalMode(this.intervalMode);
      this.fallbackEngine.setPaused(this.paused);
      this.fallbackEngine.start();
    }
  }

  forceRefreshAll(): void {
    if (!this.started) return;
    if (this.worker) {
      this.postToWorker({ type: 'FORCE_REFRESH_ALL' });
    } else {
      void this.fallbackEngine?.triggerManualSweep();
    }
  }

  cancelCurrentCycle(): void {
    if (this.worker) {
      this.postToWorker({ type: 'STOP_SWEEP' });
    } else {
      this.fallbackPendingPriority.clear();
      this.fallbackPriorityAbort?.abort();
      this.fallbackPriorityAbort = null;
      this.fallbackEngine?.cancelCurrentCycle();
    }
  }

  syncWalletsNow(addresses: readonly string[]): void {
    if (!this.started || addresses.length === 0) return;
    const list = addresses.map((a) => normalizeWalletAddress(a)).filter(Boolean);
    if (list.length === 0) return;

    if (this.worker) {
      this.postToWorker({ type: 'SYNC_WALLET_NOW', addresses: list });
    } else if (this.fallbackEngine) {
      for (const addr of list) {
        this.fallbackPendingPriority.add(addr);
      }
      if (this.fallbackPriorityAbort?.signal.aborted) {
        this.fallbackPriorityAbort = null;
      }
      void this.drainFallbackPriorityQueue();
    }
  }

  syncPortfolios(options: { force?: boolean; addresses?: readonly string[] } = {}): void {
    if (!this.started) return;
    const addresses = options.addresses
      ? options.addresses.map((a) => normalizeWalletAddress(a)).filter(Boolean)
      : undefined;

    if (this.worker) {
      this.postToWorker({
        type: 'SYNC_PORTFOLIOS',
        force: options.force,
        addresses,
      });
    } else if (this.fallbackEngine) {
      void this.fallbackEngine.syncWatchlistPortfolios({
        force: options.force,
        addresses,
      });
    }
  }

  notifyExternal429Backoff(backoffUntilMs: number): void {
    if (!this.started) return;
    if (this.worker) {
      this.postToWorker({ type: 'SYNC_BACKOFF_429', backoffUntilMs });
    } else {
      this.fallbackQueue?.applyExternalBackoff(backoffUntilMs);
    }
  }

  setIntervalMode(mode: SweepIntervalMode): void {
    this.intervalMode = mode;
    if (this.worker) {
      this.postToWorker({ type: 'UPDATE_CONFIG', intervalMode: mode });
    } else {
      this.fallbackEngine?.setIntervalMode(mode);
    }
  }

  setActiveAddress(address: string | null): void {
    this.activeAddress = address;
    if (this.worker) {
      this.postToWorker({ type: 'SET_ACTIVE_WALLET', address });
    } else {
      this.fallbackEngine?.setActiveAddress(address);
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (this.worker) {
      this.postToWorker({ type: 'SET_PAUSED', paused });
    } else {
      this.fallbackEngine?.setPaused(paused);
    }
  }

  registerDetectedHip3Dex(address: string, dex: string): void {
    if (!this.started) return;
    if (this.worker) {
      this.postToWorker({ type: 'REGISTER_HIP3_DEX', address, dex });
    } else {
      void this.fallbackEngine?.registerDetectedHip3Dex(address, dex);
    }
  }

  catchUpAfterReconnect(addresses: readonly string[]): void {
    if (!this.started || addresses.length === 0) return;
    if (this.worker) {
      this.postToWorker({ type: 'CATCH_UP_RECONNECT', addresses: [...addresses] });
    } else {
      void this.fallbackEngine?.catchUpAfterReconnect(addresses);
    }
  }

  /**
   * Stops background execution and terminates the Dedicated Web Worker cleanly
   * (called when a tab transitions to Passive Mode or unmounts).
   */
  stop(): void {
    this.started = false;
    if (this.worker) {
      try {
        this.postToWorker({ type: 'SHUTDOWN' });
      } catch {
        // ignore if already closing
      }
      this.worker.terminate();
      this.worker = null;
    }
    if (this.fallbackEngine) {
      this.fallbackPendingPriority.clear();
      this.fallbackPriorityAbort?.abort();
      this.fallbackPriorityAbort = null;
      this.fallbackEngine.stop();
      this.fallbackEngine = null;
      this.fallbackQueue = null;
    }
  }
}
