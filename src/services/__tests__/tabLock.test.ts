import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TabLockManager,
  type BroadcastChannelLike,
  type StorageLike,
  type TabBusMessage,
  type TabLockRole,
  type WebLocksLike,
} from '../tabLock';

class InMemoryBroadcastHub {
  private readonly channels = new Map<string, Set<InMemoryChannel>>();

  createChannel(name: string): BroadcastChannelLike {
    const ch = new InMemoryChannel(name, this);
    let set = this.channels.get(name);
    if (!set) {
      set = new Set();
      this.channels.set(name, set);
    }
    set.add(ch);
    return ch;
  }

  broadcast(name: string, sender: InMemoryChannel, message: unknown): void {
    const set = this.channels.get(name);
    if (!set) return;
    for (const peer of Array.from(set)) {
      if (peer !== sender) {
        peer.onmessage?.({ data: message });
      }
    }
  }

  remove(name: string, ch: InMemoryChannel): void {
    this.channels.get(name)?.delete(ch);
  }
}

class InMemoryChannel implements BroadcastChannelLike {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  constructor(
    private readonly name: string,
    private readonly hub: InMemoryBroadcastHub,
  ) {}

  postMessage(message: unknown): void {
    this.hub.broadcast(this.name, this, message);
  }

  close(): void {
    this.hub.remove(this.name, this);
  }
}

class InMemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('TabLockManager (Single-Tab Execution Lock)', () => {
  it('elects Tab 1 as Leader, keeps Tab 2 Passive, and cleanly hands over on takeOverLeadership() ("Ambil Alih")', async () => {
    vi.useFakeTimers();
    const hub = new InMemoryBroadcastHub();
    const storage = new InMemoryStorage();
    let nowMs = 10_000;

    const tab1Roles: TabLockRole[] = [];
    const tab2Roles: TabLockRole[] = [];
    const tab2BusMessages: TabBusMessage[] = [];

    const tab1 = new TabLockManager({
      tabId: 'tab-1',
      now: () => nowMs,
      storage,
      webLocks: null,
      createChannel: (n) => hub.createChannel(n),
      onRoleChange: (r) => tab1Roles.push(r),
    });

    const tab2 = new TabLockManager({
      tabId: 'tab-2',
      now: () => nowMs,
      storage,
      webLocks: null,
      createChannel: (n) => hub.createChannel(n),
      onRoleChange: (r) => tab2Roles.push(r),
      onBusMessage: (m) => tab2BusMessages.push(m),
    });

    // Step 1: Tab 1 starts -> Leader
    expect(await tab1.start()).toBe('leader');
    expect(tab1.isLeader()).toBe(true);
    expect(tab1.getLeaderId()).toBe('tab-1');

    // Step 2: Tab 2 starts -> automatically enters Passive Mode
    expect(await tab2.start()).toBe('passive');
    expect(tab2.isLeader()).toBe(false);
    expect(tab2.getLeaderId()).toBe('tab-1');

    // Leader broadcasts cache update -> Passive Tab 2 receives it
    tab1.broadcastCacheUpdated('0xabc', 'snapshot');
    expect(tab2BusMessages).toHaveLength(1);
    expect(tab2BusMessages[0]).toMatchObject({
      type: 'CACHE_UPDATED',
      senderId: 'tab-1',
      address: '0xabc',
    });

    // Step 3: Tab 2 clicks "Ambil Alih" (takeOverLeadership)
    // -> Tab 2 becomes Leader AND Tab 1 immediately steps down to Passive!
    expect(tab2.takeOverLeadership()).toBe('leader');
    expect(tab2.isLeader()).toBe(true);
    expect(tab2.getLeaderId()).toBe('tab-2');
    expect(tab1.getRole()).toBe('passive');
    expect(tab1.isLeader()).toBe(false);
    expect(tab1.getLeaderId()).toBe('tab-2');

    expect(tab1Roles).toEqual(['leader', 'passive']);
    expect(tab2Roles).toEqual(['passive', 'leader']);

    // Step 4: Tab 2 closes cleanly -> Tab 1 automatically promotes back to Leader
    tab2.destroy();
    expect(tab1.getRole()).toBe('leader');
    expect(tab1.isLeader()).toBe(true);
    expect(tab1.getLeaderId()).toBe('tab-1');

    tab1.destroy();
  });

  it('automatically promotes Passive tab when Leader crashes and lease expires', async () => {
    vi.useFakeTimers();
    const hub = new InMemoryBroadcastHub();
    const storage = new InMemoryStorage();
    let nowMs = 50_000;

    // Simulate dead/crashed leader leaving a lease in localStorage that expires at +6,000ms
    storage.setItem(
      'hl-tracker-leader-lease-v1',
      JSON.stringify({
        leaderId: 'crashed-tab',
        epoch: 1,
        updatedAt: nowMs,
        expiresAt: nowMs + 6_000,
      }),
    );

    const survivor = new TabLockManager({
      tabId: 'tab-survivor',
      heartbeatMs: 2_000,
      leaseTtlMs: 6_000,
      now: () => nowMs,
      storage,
      webLocks: null,
      createChannel: (n) => hub.createChannel(n),
    });

    expect(await survivor.start()).toBe('passive');
    expect(survivor.getLeaderId()).toBe('crashed-tab');

    // Advance past stale lease TTL (6,000ms) -> monitor timer auto-promotes survivor to Leader
    nowMs += 7_000;
    vi.advanceTimersByTime(2_000);

    expect(survivor.getRole()).toBe('leader');
    expect(survivor.isLeader()).toBe(true);
    expect(survivor.getLeaderId()).toBe('tab-survivor');

    survivor.destroy();
  });

  it('retries Web Lock acquisition (~150ms) after takeOverLeadership() so lock cleanly transfers once former Leader releases it', async () => {
    vi.useFakeTimers();
    const hub = new InMemoryBroadcastHub();
    const storage = new InMemoryStorage();
    let nowMs = 80_000;

    // Simulate Web Locks API where releasing takes a brief async tick after LEADER_TAKEOVER
    let lockHeld = false;
    const mockWebLocks: WebLocksLike = {
      async request(_name, options, callback) {
        if (options.ifAvailable && lockHeld) {
          await callback(null);
          return;
        }
        lockHeld = true;
        try {
          await callback({ name: _name });
        } finally {
          lockHeld = false;
        }
      },
    };

    // Delay BroadcastChannel delivery by 40ms to model real async cross-tab messaging
    const asyncHub = {
      createChannel(name: string): BroadcastChannelLike {
        const ch = hub.createChannel(name);
        const origPost = ch.postMessage.bind(ch);
        return {
          get onmessage() {
            return ch.onmessage;
          },
          set onmessage(fn) {
            ch.onmessage = fn;
          },
          postMessage(msg: unknown) {
            setTimeout(() => origPost(msg), 40);
          },
          close() {
            ch.close();
          },
        };
      },
    };

    const tab1 = new TabLockManager({
      tabId: 'tab-1',
      now: () => nowMs,
      storage,
      webLocks: mockWebLocks,
      createChannel: (n) => asyncHub.createChannel(n),
    });

    const tab2 = new TabLockManager({
      tabId: 'tab-2',
      now: () => nowMs,
      storage,
      webLocks: mockWebLocks,
      takeoverWebLockRetryMs: 150,
      createChannel: (n) => asyncHub.createChannel(n),
    });

    expect(await tab1.start()).toBe('leader');
    expect(tab1.hasWebLock()).toBe(true);

    expect(await tab2.start()).toBe('passive');
    expect(tab2.hasWebLock()).toBe(false);

    // Tab 2 clicks "Ambil Alih" -> immediate lock attempt fails while Tab 1 still holds lock (broadcast takes 40ms)
    tab2.takeOverLeadership();
    await vi.advanceTimersByTimeAsync(10);
    expect(tab2.isLeader()).toBe(true);
    expect(tab2.hasWebLock()).toBe(false);

    // At 40ms Tab 1 receives LEADER_TAKEOVER, steps down & releases Web Lock; at 150ms Tab 2's retry acquires it!
    await vi.advanceTimersByTimeAsync(160);
    expect(tab1.getRole()).toBe('passive');
    expect(tab1.hasWebLock()).toBe(false);
    expect(tab2.hasWebLock()).toBe(true);

    tab1.destroy();
    tab2.destroy();
  });
});
