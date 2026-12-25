export type TabLockRole = 'leader' | 'passive';

export const DEFAULT_TAB_LOCK_CHANNEL = 'hl-tracker-tab-lock-v1';
export const DEFAULT_TAB_LEASE_STORAGE_KEY = 'hl-tracker-leader-lease-v1';
export const DEFAULT_WEB_LOCK_NAME = 'hl-wallet-tracker-leader';
export const DEFAULT_HEARTBEAT_MS = 2_000;
export const DEFAULT_LEASE_TTL_MS = 6_000;
export const DEFAULT_TAKEOVER_WEBLOCK_RETRY_MS = 150;

export interface LeaderLeaseRecord {
  leaderId: string;
  epoch: number;
  updatedAt: number;
  expiresAt: number;
}

export type TabBusMessage =
  | { type: 'LEADER_HEARTBEAT'; lease: LeaderLeaseRecord }
  | { type: 'LEADER_TAKEOVER'; lease: LeaderLeaseRecord }
  | { type: 'LEADER_RELEASED'; formerLeaderId: string; epoch: number }
  | { type: 'CACHE_UPDATED'; senderId: string; address?: string; kind?: string }
  | { type: 'SWEEP_PROGRESS'; senderId: string; payload: unknown };

export interface BroadcastChannelLike {
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WebLocksLike {
  request(
    name: string,
    options: { ifAvailable?: boolean },
    callback: (lock: unknown | null) => Promise<void> | void,
  ): Promise<void>;
}

export interface TabLockManagerOptions {
  tabId?: string;
  channelName?: string;
  leaseStorageKey?: string;
  webLockName?: string;
  heartbeatMs?: number;
  leaseTtlMs?: number;
  takeoverWebLockRetryMs?: number;
  now?: () => number;
  createChannel?: (name: string) => BroadcastChannelLike | null;
  storage?: StorageLike | null;
  webLocks?: WebLocksLike | null;
  setTimerFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimerFn?: (handle: ReturnType<typeof setTimeout>) => void;
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (handle: ReturnType<typeof setInterval>) => void;
  onRoleChange?: (role: TabLockRole, leaderId: string | null) => void;
  onBusMessage?: (message: TabBusMessage) => void;
}

function generateTabId(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function defaultCreateChannel(name: string): BroadcastChannelLike | null {
  if (typeof globalThis.BroadcastChannel !== 'function') return null;
  try {
    return new globalThis.BroadcastChannel(name) as unknown as BroadcastChannelLike;
  } catch {
    return null;
  }
}

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

function defaultWebLocks(): WebLocksLike | null {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.locks &&
      typeof navigator.locks.request === 'function'
    ) {
      return navigator.locks as unknown as WebLocksLike;
    }
  } catch {
    // ignore
  }
  return null;
}

function parseLease(raw: string | null): LeaderLeaseRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LeaderLeaseRecord>;
    if (
      typeof parsed.leaderId === 'string' &&
      typeof parsed.epoch === 'number' &&
      typeof parsed.expiresAt === 'number' &&
      typeof parsed.updatedAt === 'number'
    ) {
      return parsed as LeaderLeaseRecord;
    }
  } catch {
    // ignore malformed lease
  }
  return null;
}

/**
 * Single-Tab Execution Lock ensuring strictly ONE Leader tab executes RateLimitQueue,
 * BackgroundSyncEngine, and WebSocket, while additional tabs run cleanly in Passive Mode.
 *
 * Combines `BroadcastChannel` + `localStorage` lease/heartbeat with optional Web Locks API
 * and supports instant, clean `takeOverLeadership()` (`Ambil Alih`) where the previous
 * Leader automatically steps down to Passive Mode.
 */
export class TabLockManager {
  readonly tabId: string;

  private readonly channelName: string;
  private readonly leaseStorageKey: string;
  private readonly webLockName: string;
  private readonly heartbeatMs: number;
  private readonly leaseTtlMs: number;
  private readonly takeoverWebLockRetryMs: number;
  private readonly now: () => number;
  private readonly createChannel: (name: string) => BroadcastChannelLike | null;
  private readonly storage: StorageLike | null;
  private readonly webLocks: WebLocksLike | null;
  private readonly setTimerFn: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimerFn: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly setIntervalFn: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearIntervalFn: (handle: ReturnType<typeof setInterval>) => void;

  private readonly roleListeners = new Set<(role: TabLockRole, leaderId: string | null) => void>();
  private readonly busListeners = new Set<(message: TabBusMessage) => void>();

  private channel: BroadcastChannelLike | null = null;
  private role: TabLockRole = 'passive';
  private leaderId: string | null = null;
  private currentEpoch = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private monitorTimer: ReturnType<typeof setInterval> | null = null;
  private takeoverWebLockRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private releaseWebLock: (() => void) | null = null;
  private started = false;
  private destroyed = false;

  constructor(options: TabLockManagerOptions = {}) {
    this.tabId = options.tabId ?? generateTabId();
    this.channelName = options.channelName ?? DEFAULT_TAB_LOCK_CHANNEL;
    this.leaseStorageKey = options.leaseStorageKey ?? DEFAULT_TAB_LEASE_STORAGE_KEY;
    this.webLockName = options.webLockName ?? DEFAULT_WEB_LOCK_NAME;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.leaseTtlMs = options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
    this.takeoverWebLockRetryMs =
      options.takeoverWebLockRetryMs ?? DEFAULT_TAKEOVER_WEBLOCK_RETRY_MS;
    this.now = options.now ?? (() => Date.now());
    this.createChannel = options.createChannel ?? defaultCreateChannel;
    this.storage = options.storage !== undefined ? options.storage : defaultStorage();
    this.webLocks = options.webLocks !== undefined ? options.webLocks : defaultWebLocks();
    this.setTimerFn = options.setTimerFn ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimerFn = options.clearTimerFn ?? ((handle) => globalThis.clearTimeout(handle));
    this.setIntervalFn =
      options.setIntervalFn ?? ((fn, ms) => globalThis.setInterval(fn, ms));
    this.clearIntervalFn =
      options.clearIntervalFn ?? ((handle) => globalThis.clearInterval(handle));

    if (options.onRoleChange) {
      this.roleListeners.add(options.onRoleChange);
    }
    if (options.onBusMessage) {
      this.busListeners.add(options.onBusMessage);
    }
  }

  getRole(): TabLockRole {
    return this.role;
  }

  isLeader(): boolean {
    return this.role === 'leader';
  }

  getLeaderId(): string | null {
    return this.leaderId;
  }

  getEpoch(): number {
    return this.currentEpoch;
  }

  onRoleChange(listener: (role: TabLockRole, leaderId: string | null) => void): () => void {
    this.roleListeners.add(listener);
    return () => {
      this.roleListeners.delete(listener);
    };
  }

  onBusMessage(listener: (message: TabBusMessage) => void): () => void {
    this.busListeners.add(listener);
    return () => {
      this.busListeners.delete(listener);
    };
  }

  /**
   * Starts leader election: acquires leadership if no valid lease exists;
   * otherwise enters Passive Mode and monitors for leader crash/release.
   */
  async start(): Promise<TabLockRole> {
    if (this.started || this.destroyed) return this.role;
    this.started = true;

    this.channel = this.createChannel(this.channelName);
    if (this.channel) {
      this.channel.onmessage = (event) => {
        this.handleChannelMessage(event.data);
      };
    }

    const existingLease = this.readLease();
    const currentNow = this.now();
    const hasActiveOtherLeader =
      existingLease !== null &&
      existingLease.leaderId !== this.tabId &&
      existingLease.expiresAt > currentNow;

    if (hasActiveOtherLeader) {
      this.currentEpoch = Math.max(this.currentEpoch, existingLease.epoch);
      this.enterPassive(existingLease.leaderId);
    } else {
      const nextEpoch = (existingLease?.epoch ?? 0) + 1;
      const acquiredWebLock = await this.tryAcquireWebLockIfAvailable();
      if (acquiredWebLock || this.webLocks === null) {
        this.enterLeader(nextEpoch, false);
      } else {
        // Another tab holds the Web Lock even if storage lease wasn't written yet
        const refreshedLease = this.readLease();
        this.enterPassive(refreshedLease?.leaderId ?? 'other-tab');
      }
    }

    // Monitor lease liveness for automatic failover if Leader closes/crashes
    this.monitorTimer = this.setIntervalFn(() => {
      this.checkLeaseFailover();
    }, this.heartbeatMs);

    return this.role;
  }

  /**
   * Explicit `Ambil Alih` takeover: promotes this passive tab to Leader, increments epoch,
   * writes fresh lease, and broadcasts `LEADER_TAKEOVER` so the previous Leader immediately
   * steps down to Passive Mode and releases its Web Lock.
   * Schedules a lightweight 150ms retry to acquire the Web Lock after the former Leader releases it.
   */
  takeOverLeadership(): TabLockRole {
    if (this.destroyed) return this.role;
    if (this.role === 'leader') return 'leader';

    const existing = this.readLease();
    const nextEpoch = Math.max(this.currentEpoch, existing?.epoch ?? 0) + 1;
    this.enterLeader(nextEpoch, true);
    this.scheduleWebLockAcquireAfterTakeover();
    return this.role;
  }

  hasWebLock(): boolean {
    return this.releaseWebLock !== null;
  }

  private clearTakeoverWebLockRetry(): void {
    if (this.takeoverWebLockRetryTimer !== null) {
      this.clearTimerFn(this.takeoverWebLockRetryTimer);
      this.takeoverWebLockRetryTimer = null;
    }
  }

  private scheduleWebLockAcquireAfterTakeover(): void {
    this.clearTakeoverWebLockRetry();
    if (!this.webLocks || this.destroyed || this.role !== 'leader') return;

    void this.tryAcquireWebLockIfAvailable().then((acquired) => {
      if (acquired || this.destroyed || this.role !== 'leader') return;
      this.takeoverWebLockRetryTimer = this.setTimerFn(() => {
        this.takeoverWebLockRetryTimer = null;
        if (!this.destroyed && this.role === 'leader' && this.releaseWebLock === null) {
          void this.tryAcquireWebLockIfAvailable();
        }
      }, this.takeoverWebLockRetryMs);
    });
  }

  broadcastCacheUpdated(address?: string, kind?: string): void {
    this.postBusMessage({
      type: 'CACHE_UPDATED',
      senderId: this.tabId,
      address,
      kind,
    });
  }

  broadcastSweepProgress(payload: unknown): void {
    this.postBusMessage({
      type: 'SWEEP_PROGRESS',
      senderId: this.tabId,
      payload,
    });
  }

  /**
   * Cleanly releases leadership (if held) and tears down timers/BroadcastChannel.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    const wasLeader = this.role === 'leader';
    this.clearTakeoverWebLockRetry();
    this.stopHeartbeat();
    if (this.monitorTimer !== null) {
      this.clearIntervalFn(this.monitorTimer);
      this.monitorTimer = null;
    }

    if (wasLeader) {
      const stored = this.readLease();
      if (stored && stored.leaderId === this.tabId) {
        this.clearLease();
      }
      this.postBusMessage({
        type: 'LEADER_RELEASED',
        formerLeaderId: this.tabId,
        epoch: this.currentEpoch,
      });
      this.releaseWebLockNow();
    }

    if (this.channel) {
      try {
        this.channel.onmessage = null;
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }

    this.role = 'passive';
    this.leaderId = null;
  }

  private enterLeader(epoch: number, isTakeover: boolean): void {
    const prevRole = this.role;
    const prevLeader = this.leaderId;

    this.role = 'leader';
    this.leaderId = this.tabId;
    this.currentEpoch = epoch;

    const lease = this.writeLease(epoch);
    this.startHeartbeat();

    this.postBusMessage(
      isTakeover
        ? { type: 'LEADER_TAKEOVER', lease }
        : { type: 'LEADER_HEARTBEAT', lease },
    );

    if (prevRole !== 'leader' || prevLeader !== this.tabId) {
      this.emitRoleChange('leader', this.tabId);
    }
  }

  private enterPassive(newLeaderId: string | null): void {
    const prevRole = this.role;
    const prevLeader = this.leaderId;

    this.clearTakeoverWebLockRetry();
    this.stopHeartbeat();
    this.releaseWebLockNow();

    this.role = 'passive';
    this.leaderId = newLeaderId;

    if (prevRole !== 'passive' || prevLeader !== newLeaderId) {
      this.emitRoleChange('passive', newLeaderId);
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = this.setIntervalFn(() => {
      if (this.role !== 'leader' || this.destroyed) return;
      const lease = this.writeLease(this.currentEpoch);
      this.postBusMessage({ type: 'LEADER_HEARTBEAT', lease });
    }, this.heartbeatMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      this.clearIntervalFn(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private checkLeaseFailover(): void {
    if (this.destroyed || this.role === 'leader') return;
    const lease = this.readLease();
    const currentNow = this.now();

    if (!lease || lease.expiresAt <= currentNow) {
      const nextEpoch = Math.max(this.currentEpoch, lease?.epoch ?? 0) + 1;
      this.enterLeader(nextEpoch, false);
      void this.tryAcquireWebLockIfAvailable();
    } else if (lease.leaderId !== this.leaderId) {
      this.leaderId = lease.leaderId;
      this.currentEpoch = Math.max(this.currentEpoch, lease.epoch);
    }
  }

  private handleChannelMessage(raw: unknown): void {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) return;
    const msg = raw as TabBusMessage;

    switch (msg.type) {
      case 'LEADER_TAKEOVER': {
        if (msg.lease.leaderId === this.tabId) return;
        if (msg.lease.epoch >= this.currentEpoch) {
          this.currentEpoch = msg.lease.epoch;
          this.enterPassive(msg.lease.leaderId);
        }
        break;
      }

      case 'LEADER_HEARTBEAT': {
        if (msg.lease.leaderId === this.tabId) return;
        if (this.role === 'leader') {
          // Resolve split-brain deterministically: higher epoch wins, tie-break by lexicographical tabId
          const otherWins =
            msg.lease.epoch > this.currentEpoch ||
            (msg.lease.epoch === this.currentEpoch && msg.lease.leaderId > this.tabId);
          if (otherWins) {
            this.currentEpoch = msg.lease.epoch;
            this.enterPassive(msg.lease.leaderId);
          }
        } else {
          this.currentEpoch = Math.max(this.currentEpoch, msg.lease.epoch);
          this.leaderId = msg.lease.leaderId;
        }
        break;
      }

      case 'LEADER_RELEASED': {
        if (this.role === 'passive' && msg.formerLeaderId !== this.tabId) {
          const nextEpoch = Math.max(this.currentEpoch, msg.epoch) + 1;
          this.enterLeader(nextEpoch, false);
          void this.tryAcquireWebLockIfAvailable();
        }
        break;
      }

      case 'CACHE_UPDATED':
      case 'SWEEP_PROGRESS': {
        if (msg.senderId === this.tabId) return;
        for (const listener of this.busListeners) {
          listener(msg);
        }
        break;
      }
    }
  }

  private readLease(): LeaderLeaseRecord | null {
    if (!this.storage) return null;
    try {
      return parseLease(this.storage.getItem(this.leaseStorageKey));
    } catch {
      return null;
    }
  }

  private writeLease(epoch: number): LeaderLeaseRecord {
    const currentNow = this.now();
    const lease: LeaderLeaseRecord = {
      leaderId: this.tabId,
      epoch,
      updatedAt: currentNow,
      expiresAt: currentNow + this.leaseTtlMs,
    };
    if (this.storage) {
      try {
        this.storage.setItem(this.leaseStorageKey, JSON.stringify(lease));
      } catch {
        // ignore storage quota issues
      }
    }
    return lease;
  }

  private clearLease(): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(this.leaseStorageKey);
    } catch {
      // ignore
    }
  }

  private postBusMessage(msg: TabBusMessage): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(msg);
    } catch {
      // ignore closed channel errors
    }
  }

  private emitRoleChange(role: TabLockRole, leaderId: string | null): void {
    for (const listener of this.roleListeners) {
      listener(role, leaderId);
    }
  }

  private async tryAcquireWebLockIfAvailable(): Promise<boolean> {
    if (!this.webLocks || this.releaseWebLock !== null) return Boolean(this.releaseWebLock);

    return new Promise<boolean>((resolve) => {
      void this.webLocks!
        .request(this.webLockName, { ifAvailable: true }, (lock) => {
          if (!lock) {
            resolve(false);
            return;
          }
          resolve(true);
          return new Promise<void>((release) => {
            this.releaseWebLock = release;
          });
        })
        .catch(() => resolve(false));
    });
  }

  private releaseWebLockNow(): void {
    if (this.releaseWebLock) {
      const release = this.releaseWebLock;
      this.releaseWebLock = null;
      release();
    }
  }
}
