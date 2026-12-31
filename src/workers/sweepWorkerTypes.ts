import type { WibCleanupResult } from '../db/trackerDb';
import type {
  BackgroundSyncProgress,
  SweepIntervalMode,
} from '../services/sweepEngine';

export type SweepWorkerCommand =
  | {
      type: 'START_SWEEP';
      intervalMode: SweepIntervalMode;
      activeAddress: string | null;
      paused: boolean;
    }
  | { type: 'FORCE_REFRESH_ALL' }
  | { type: 'STOP_SWEEP' }
  | { type: 'SYNC_WALLET_NOW'; addresses: string[] }
  | { type: 'SYNC_PORTFOLIOS'; force?: boolean; addresses?: string[] }
  | { type: 'UPDATE_CONFIG'; intervalMode: SweepIntervalMode }
  | { type: 'SET_ACTIVE_WALLET'; address: string | null }
  | { type: 'SET_PAUSED'; paused: boolean }
  | { type: 'REGISTER_HIP3_DEX'; address: string; dex: string }
  | { type: 'CATCH_UP_RECONNECT'; addresses: string[] }
  | { type: 'PRUNE_DAILY_DATA'; todayKeyWib?: string }
  | { type: 'SYNC_BACKOFF_429'; backoffUntilMs: number }
  | { type: 'SHUTDOWN' };

export type SweepWorkerEvent =
  | { type: 'PROGRESS'; progress: BackgroundSyncProgress }
  | {
      type: 'CACHE_UPDATED';
      detail: { address: string; kind: 'snapshot' | 'fills' | 'ledger' | 'portfolio' };
    }
  | { type: 'PRUNED'; result: WibCleanupResult }
  | { type: 'BACKOFF_429'; backoffUntilMs: number }
  | { type: 'ERROR'; message: string };
