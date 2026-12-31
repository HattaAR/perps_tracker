/**
 * Dedicated Module Web Worker running the multi-wallet Background Sweep Engine,
 * Rate-Limit Queue (`1,100 w/mnt` + `100 w/mnt` buffer), JSON parsing/validation,
 * `$500` quantity-diff calculation, WIB midnight auto-pruning, and batched Dexie writes
 * completely off the UI main thread.
 */
import { normalizeWalletAddress, trackerDb } from '../db/trackerDb';
import { createDataService } from '../services/dataService';
import {
  LANE_WEIGHT_BUDGETS,
  RateLimitQueue,
  WORKER_LANE_WEIGHT_BUDGET,
} from '../services/rateLimitQueue';
import {
  BackgroundSyncEngine,
  DEFAULT_SWEEP_INTERVAL_MODE,
} from '../services/sweepEngine';
import type { SweepWorkerCommand, SweepWorkerEvent } from './sweepWorkerTypes';

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<SweepWorkerCommand>) => void) | null;
  postMessage: (message: SweepWorkerEvent) => void;
}

const workerSelf = globalThis as unknown as WorkerScopeLike;

const workerDataService = createDataService();

// Locked strictly to Worker lanes (250 + 100 + 350 = 700 w/mnt) so combined with
// Main Thread Lane 3 (400 w/mnt), total IP budget NEVER exceeds 1,100 w/mnt (+ 100 buffer).
const workerRateLimitQueue = new RateLimitQueue({
  laneBudgets: {
    background: LANE_WEIGHT_BUDGETS.background,
    ledger: LANE_WEIGHT_BUDGETS.ledger,
    fills: LANE_WEIGHT_BUDGETS.fills,
    active: 0,
  },
  globalBudget: WORKER_LANE_WEIGHT_BUDGET,
  on429Backoff: (backoffUntilMs) => {
    workerSelf.postMessage({ type: 'BACKOFF_429', backoffUntilMs });
  },
});

const engine = new BackgroundSyncEngine({
  dataService: workerDataService,
  queue: workerRateLimitQueue,
  db: trackerDb,
  intervalMode: DEFAULT_SWEEP_INTERVAL_MODE,
  onProgress: (progress) => {
    workerSelf.postMessage({ type: 'PROGRESS', progress });
  },
  onCacheUpdated: (detail) => {
    workerSelf.postMessage({ type: 'CACHE_UPDATED', detail });
  },
  onPruned: (result) => {
    workerSelf.postMessage({ type: 'PRUNED', result });
  },
});

// Non-aborting FIFO priority queue for `SYNC_WALLET_NOW`:
// Clicking "+ Pantau" twice rapidly queues Wallet B behind Wallet A instead of aborting Wallet A!
const pendingPriorityAddresses = new Set<string>();
let prioritySyncAbort: AbortController | null = null;
let drainingPriorityQueue = false;
let midnightWatchHandle: ReturnType<typeof setInterval> | null = null;

async function drainPrioritySyncQueue(): Promise<void> {
  if (drainingPriorityQueue) return;
  drainingPriorityQueue = true;

  try {
    while (pendingPriorityAddresses.size > 0) {
      if (!prioritySyncAbort || prioritySyncAbort.signal.aborted) {
        prioritySyncAbort = new AbortController();
      }
      const { signal } = prioritySyncAbort;
      const batch = Array.from(pendingPriorityAddresses);
      pendingPriorityAddresses.clear();

      await engine.syncWalletsNow(batch, signal);
      if (signal.aborted) break;
    }
  } catch {
    // Aborted or failed gracefully
  } finally {
    drainingPriorityQueue = false;
    if (pendingPriorityAddresses.size > 0 && !prioritySyncAbort?.signal.aborted) {
      void drainPrioritySyncQueue();
    }
  }
}

function ensureMidnightWatcher(): void {
  if (midnightWatchHandle !== null) return;
  // Lightweight 60s check so `00:00 WIB` auto-prunes even when sweep mode is `manual`
  midnightWatchHandle = globalThis.setInterval(() => {
    void engine.pruneIfDayChanged().catch(() => {});
  }, 60_000);
}

function stopMidnightWatcher(): void {
  if (midnightWatchHandle !== null) {
    globalThis.clearInterval(midnightWatchHandle);
    midnightWatchHandle = null;
  }
}

workerSelf.onmessage = (event: MessageEvent<SweepWorkerCommand>) => {
  const cmd = event.data;
  if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') return;

  try {
    switch (cmd.type) {
      case 'START_SWEEP': {
        ensureMidnightWatcher();
        engine.setActiveAddress(cmd.activeAddress);
        engine.setIntervalMode(cmd.intervalMode);
        engine.setPaused(cmd.paused);
        engine.start();
        break;
      }

      case 'FORCE_REFRESH_ALL': {
        void engine.triggerManualSweep();
        break;
      }

      case 'STOP_SWEEP': {
        pendingPriorityAddresses.clear();
        prioritySyncAbort?.abort();
        prioritySyncAbort = null;
        engine.cancelCurrentCycle();
        break;
      }

      case 'SYNC_WALLET_NOW': {
        for (const raw of cmd.addresses) {
          const norm = normalizeWalletAddress(raw);
          if (norm) pendingPriorityAddresses.add(norm);
        }
        if (prioritySyncAbort?.signal.aborted) {
          prioritySyncAbort = null;
        }
        void drainPrioritySyncQueue();
        break;
      }

      case 'SYNC_PORTFOLIOS': {
        void engine.syncWatchlistPortfolios({
          force: cmd.force,
          addresses: cmd.addresses,
        });
        break;
      }

      case 'UPDATE_CONFIG': {
        engine.setIntervalMode(cmd.intervalMode);
        break;
      }

      case 'SET_ACTIVE_WALLET': {
        engine.setActiveAddress(cmd.address);
        break;
      }

      case 'SET_PAUSED': {
        engine.setPaused(cmd.paused);
        break;
      }

      case 'REGISTER_HIP3_DEX': {
        void engine.registerDetectedHip3Dex(cmd.address, cmd.dex);
        break;
      }

      case 'CATCH_UP_RECONNECT': {
        void engine.catchUpAfterReconnect(cmd.addresses);
        break;
      }

      case 'PRUNE_DAILY_DATA': {
        void engine.pruneIfDayChanged(cmd.todayKeyWib);
        break;
      }

      case 'SYNC_BACKOFF_429': {
        workerRateLimitQueue.applyExternalBackoff(cmd.backoffUntilMs);
        break;
      }

      case 'SHUTDOWN': {
        pendingPriorityAddresses.clear();
        prioritySyncAbort?.abort();
        prioritySyncAbort = null;
        stopMidnightWatcher();
        engine.stop();
        break;
      }
    }
  } catch (err) {
    workerSelf.postMessage({
      type: 'ERROR',
      message: err instanceof Error ? err.message : 'Unexpected sweep worker error',
    });
  }
};
