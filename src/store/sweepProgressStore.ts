import { useSyncExternalStore } from 'react';
import {
  DEFAULT_SWEEP_INTERVAL_MODE,
  type BackgroundSyncProgress,
} from '../services/sweepEngine';

type Listener = () => void;

export const DEFAULT_SWEEP_PROGRESS: BackgroundSyncProgress = {
  running: false,
  total: 0,
  positionsSynced: 0,
  fillsSynced: 0,
  mmTotal: 0,
  nonMmTotal: 0,
  nonMmFillsSynced: 0,
  ledgerSynced: 0,
  priorityFillsPending: 0,
  lastCycleCompletedAt: null,
  intervalMode: DEFAULT_SWEEP_INTERVAL_MODE,
  paused: false,
};

export interface SweepProgressStoreOptions {
  throttleMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

/**
 * Isolated external store for Background Sweep progress (`Positions · Fills · Ledger`).
 *
 * By keeping Worker `PROGRESS` ticks outside React root state (`App.tsx`), background
 * sweeps produce ZERO re-renders in `App`, `WatchlistSidebar`, `PnlChart`, or modals —
 * only the compact progress badges that explicitly call `useSweepProgress()` update
 * (throttled at 500ms, with immediate emission whenever `running` toggles so the
 * `Refresh Semua` / `Hentikan Sapuan` button flips instantaneously).
 */
export class SweepProgressStore {
  private snapshot: BackgroundSyncProgress = { ...DEFAULT_SWEEP_PROGRESS };
  private pending: BackgroundSyncProgress | null = null;
  private lastEmitAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<Listener>();

  private readonly throttleMs: number;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

  constructor(options: SweepProgressStoreOptions = {}) {
    this.throttleMs = options.throttleMs ?? 500;
    this.now = options.now ?? (() => Date.now());
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => globalThis.clearTimeout(handle));
  }

  private isEqual(a: BackgroundSyncProgress, b: BackgroundSyncProgress): boolean {
    return (
      a.running === b.running &&
      a.total === b.total &&
      a.positionsSynced === b.positionsSynced &&
      a.fillsSynced === b.fillsSynced &&
      a.mmTotal === b.mmTotal &&
      a.nonMmTotal === b.nonMmTotal &&
      a.nonMmFillsSynced === b.nonMmFillsSynced &&
      a.ledgerSynced === b.ledgerSynced &&
      a.priorityFillsPending === b.priorityFillsPending &&
      a.lastCycleCompletedAt === b.lastCycleCompletedAt &&
      a.intervalMode === b.intervalMode &&
      a.paused === b.paused
    );
  }

  private commit(next: BackgroundSyncProgress): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.pending = null;
    if (this.isEqual(this.snapshot, next)) return;

    this.snapshot = { ...next };
    this.lastEmitAt = this.now();
    for (const listener of this.listeners) {
      listener();
    }
  }

  setProgress(next: BackgroundSyncProgress): void {
    const runningChanged = next.running !== this.snapshot.running;
    const totalChanged = next.total !== this.snapshot.total;
    const currentNow = this.now();
    const elapsed = currentNow - this.lastEmitAt;

    if (
      this.throttleMs <= 0 ||
      this.lastEmitAt === 0 ||
      runningChanged ||
      totalChanged ||
      elapsed >= this.throttleMs
    ) {
      this.commit(next);
      return;
    }

    this.pending = { ...next };
    if (this.timer === null) {
      const remaining = Math.max(0, this.throttleMs - elapsed);
      this.timer = this.setTimer(() => {
        this.timer = null;
        if (this.pending) {
          this.commit(this.pending);
        }
      }, remaining);
    }
  }

  reset(initial?: Partial<BackgroundSyncProgress>): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.pending = null;
    this.lastEmitAt = 0;
    this.snapshot = { ...DEFAULT_SWEEP_PROGRESS, ...initial };
    for (const listener of this.listeners) {
      listener();
    }
  }

  getSnapshot = (): BackgroundSyncProgress => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export const sweepProgressStore = new SweepProgressStore({ throttleMs: 500 });

export function useSweepProgress(
  store: SweepProgressStore = sweepProgressStore,
): BackgroundSyncProgress {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
