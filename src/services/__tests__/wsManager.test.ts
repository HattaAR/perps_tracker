import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSpotMetaLookup } from '../../domain';
import {
  TrackerDatabase,
  upsertFillsToday,
  type StoredFillRecord,
  type WalletSnapshotRecord,
} from '../../db/trackerDb';
import type { SpotMeta } from '../../schemas/hyperliquidApi';
import { LiveMidsStore } from '../../store/liveMidsStore';
import { createSeedWatchlistRecords } from '../../store/watchlistStore';
import { getStartOfTodayWibMs, getWibDayKey } from '../../utils/timeWib';
import {
  HyperliquidWsManager,
  MAX_WS_USER_FILLS_SUBSCRIPTIONS,
  selectWsUserFillsTargets,
  type WebSocketLike,
} from '../wsManager';

const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-ws-${suffix}-${Date.now()}-${Math.random()}`);
  createdDbs.push(db);
  return db;
}

class MockWebSocket implements WebSocketLike {
  static instances: MockWebSocket[] = [];
  readyState = 0; // CONNECTING
  sent: Array<Record<string, unknown>> = [];
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.readyState = 3; // CLOSED
    this.onclose?.({});
  }

  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.({});
  }

  simulateMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  simulateDrop(): void {
    this.readyState = 3;
    this.onclose?.({});
  }
}

afterEach(async () => {
  MockWebSocket.instances = [];
  vi.useRealTimers();
  while (createdDbs.length > 0) {
    const db = createdDbs.pop()!;
    db.close();
    await db.delete();
  }
});

const SAMPLE_SPOT_META: SpotMeta = {
  tokens: [
    { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0, isCanonical: true },
    { name: 'UBTC', szDecimals: 5, weiDecimals: 8, index: 197, isCanonical: true },
  ],
  universe: [{ tokens: [197, 0], name: '@142', index: 142, isCanonical: true }],
};

function makeAddress(n: number): string {
  return `0x${String(n).padStart(40, '0')}`;
}

describe('WebSocket userFills hard cap <= 8 & diff-based unsubscribe-before-subscribe', () => {
  it('caps userFills targets strictly at <= 8 unique addresses (1 active + up to 7 pinned)', () => {
    const active = makeAddress(99);
    const pinned = Array.from({ length: 12 }, (_, i) => makeAddress(i + 1));

    const targets = selectWsUserFillsTargets(active, [active.toUpperCase(), ...pinned]);
    expect(targets).toHaveLength(MAX_WS_USER_FILLS_SUBSCRIPTIONS);
    expect(targets).toHaveLength(8);
    expect(targets[0]).toBe(active);
    expect(new Set(targets).size).toBe(8);
  });

  it('sends unsubscribe BEFORE subscribe when switching active wallet so subscriptions never exceed 8', () => {
    const db = createTestDb('ws-cap');
    const midsStore = new LiveMidsStore({ throttleMs: 0 });
    const pinned = Array.from({ length: 7 }, (_, i) => makeAddress(i + 1));

    const manager = new HyperliquidWsManager({
      db,
      midsStore,
      webSocketCtor: MockWebSocket,
    });

    manager.setUserTargets(makeAddress(10), pinned);
    manager.connect();
    const sock = MockWebSocket.instances[0]!;
    sock.simulateOpen();

    expect(manager.getSubscribedUsers()).toHaveLength(8);
    sock.sent = [];

    // Switch active wallet from 10 -> 11 while 7 pinned remain
    manager.setUserTargets(makeAddress(11), pinned);
    expect(manager.getSubscribedUsers()).toHaveLength(8);
    expect(manager.getSubscribedUsers()).toContain(makeAddress(11));
    expect(manager.getSubscribedUsers()).not.toContain(makeAddress(10));

    // Unsubscribe of old active MUST precede subscribe of new active
    expect(sock.sent).toEqual([
      { method: 'unsubscribe', subscription: { type: 'userFills', user: makeAddress(10) } },
      { method: 'subscribe', subscription: { type: 'userFills', user: makeAddress(11) } },
    ]);

    manager.disconnect();
  });
});

describe('LiveMidsStore isolation & WS + REST bulkPut deduplication', () => {
  it('notifies ONLY subscribers of changed coins during throttled batch flush', () => {
    vi.useFakeTimers();
    const store = new LiveMidsStore({ throttleMs: 300 });
    const btcCalls = vi.fn();
    const ethCalls = vi.fn();
    const globalCalls = vi.fn();

    store.subscribeCoin('BTC', btcCalls);
    store.subscribeCoin('ETH', ethCalls);
    store.subscribeAll(globalCalls);

    // Rapid ETH-only ticks
    store.applyMidsUpdate({ ETH: '3000' });
    store.applyMidsUpdate({ ETH: '3010' });
    expect(ethCalls).not.toHaveBeenCalled();

    vi.advanceTimersByTime(300);
    expect(ethCalls).toHaveBeenCalledTimes(1);
    expect(btcCalls).toHaveBeenCalledTimes(0); // BTC subscriber NOT re-rendered!
    expect(globalCalls).toHaveBeenCalledTimes(1);
    expect(store.getMid('ETH')).toBe('3010');
  });

  it('idempotently merges WS userFills with existing REST fills via bulkPut on [address+coin+tid] and enforces WIB cutoff', async () => {
    const db = createTestDb('ws-dedupe');
    const midsStore = new LiveMidsStore({ throttleMs: 0 });
    const spotLookup = buildSpotMetaLookup(SAMPLE_SPOT_META);
    const nowMs = Date.parse('2026-12-25T06:00:00Z'); // 13:00 WIB
    const startWib = getStartOfTodayWibMs(nowMs);
    const wallet = makeAddress(42);

    // Pre-existing REST fill in Dexie
    const existingRestFill: StoredFillRecord = {
      address: wallet,
      coin: 'BTC',
      tid: 500,
      oid: 100,
      hash: '0xrest',
      px: '95000',
      sz: '1',
      side: 'B',
      time: startWib + 10_000,
      startPosition: '0',
      dir: 'Open Long',
      closedPnl: '0',
      fee: '10',
      feeToken: 'USDC',
      feeUsd: 10,
      quotePriceUsd: 1,
      notionalUsd: 95_000,
      market: 'PERP',
      baseSymbol: 'BTC',
    };
    await upsertFillsToday(db, [existingRestFill]);

    const detectedHip3: Array<{ address: string; dex: string }> = [];
    const manager = new HyperliquidWsManager({
      db,
      midsStore,
      getSpotLookup: () => spotLookup,
      webSocketCtor: MockWebSocket,
      now: () => nowMs,
      onHip3DexDetected: (address, dex) => detectedHip3.push({ address, dex }),
    });

    manager.setUserTargets(wallet, []);
    manager.connect();
    const sock = MockWebSocket.instances[0]!;
    sock.simulateOpen();

    // WS pushes: (1) duplicate of REST fill tid=500, (2) brand-new HIP-3 fill tid=501, (3) yesterday fill tid=499
    sock.simulateMessage({
      channel: 'userFills',
      data: {
        user: wallet,
        isSnapshot: false,
        fills: [
          {
            coin: 'BTC',
            px: '95000',
            sz: '1',
            side: 'B',
            time: startWib + 10_000,
            startPosition: '0',
            dir: 'Open Long',
            closedPnl: '0',
            hash: '0xrest',
            oid: 100,
            crossed: true,
            fee: '10',
            feeToken: 'USDC',
            tid: 500,
          },
          {
            coin: 'xyz:XYZ100',
            px: '150',
            sz: '20',
            side: 'A',
            time: startWib + 20_000,
            startPosition: '0',
            dir: 'Open Short',
            closedPnl: '0',
            hash: '0xhip3',
            oid: 101,
            crossed: true,
            fee: '1.5',
            feeToken: 'USDC',
            tid: 501,
          },
          {
            coin: 'BTC',
            px: '90000',
            sz: '1',
            side: 'B',
            time: startWib - 5000, // Yesterday WIB -> MUST NOT enter fillsToday
            startPosition: '0',
            dir: 'Open Long',
            closedPnl: '0',
            hash: '0xyesterday',
            oid: 99,
            crossed: true,
            fee: '5',
            feeToken: 'USDC',
            tid: 499,
          },
        ],
      },
    });

    // Wait for async Dexie bulkPut inside handleMessage
    await new Promise((r) => setTimeout(r, 40));

    const stored = await db.fillsToday.toArray();
    expect(stored).toHaveLength(2); // tid 500 (deduped!) + tid 501 (new), tid 499 excluded
    expect(stored.map((f) => `${f.coin}:${f.tid}`).sort()).toEqual([
      'BTC:500',
      'xyz:XYZ100:501',
    ]);
    expect(detectedHip3).toEqual([{ address: wallet, dex: 'xyz' }]);

    manager.disconnect();
  });

  it('sends ping keepalive, auto-reconnects with exponential backoff, and triggers catch-up sync', async () => {
    vi.useFakeTimers();
    const db = createTestDb('ws-reconnect');
    const midsStore = new LiveMidsStore({ throttleMs: 0 });
    const catchUpSpy = vi.fn();
    const statuses: string[] = [];

    const manager = new HyperliquidWsManager({
      db,
      midsStore,
      webSocketCtor: MockWebSocket,
      pingIntervalMs: 30_000,
      reconnectBaseMs: 1_000,
      random: () => 0,
      onStatusChange: (s) => statuses.push(s),
      onReconnectCatchUp: catchUpSpy,
    });

    manager.setUserTargets(makeAddress(1), []);
    manager.setActiveHip3Dexs(['xyz']);
    manager.connect();

    const sock1 = MockWebSocket.instances[0]!;
    sock1.simulateOpen();
    expect(manager.getStatus()).toBe('live');
    expect(catchUpSpy).not.toHaveBeenCalled();

    // Ping fires at 30s
    vi.advanceTimersByTime(30_000);
    expect(sock1.sent).toContainEqual({ method: 'ping' });

    // Simulate network drop -> reconnecting
    sock1.simulateDrop();
    expect(manager.getStatus()).toBe('reconnecting');

    // Reconnect timer fires after 1s -> opens second socket -> triggers catch-up sync
    vi.advanceTimersByTime(1_000);
    expect(MockWebSocket.instances).toHaveLength(2);
    const sock2 = MockWebSocket.instances[1]!;
    sock2.simulateOpen();

    expect(manager.getStatus()).toBe('live');
    expect(catchUpSpy).toHaveBeenCalledTimes(1);
    expect(catchUpSpy).toHaveBeenCalledWith([makeAddress(1)]);
    expect(statuses).toContain('reconnecting');

    manager.disconnect();
  });

  it('coalesces burst WS userFills via 2.5s debounce with O(k) incremental snapshot delta (zero fillsToday.toArray scan) and unpins MM Institutional seed by default', async () => {
    // Verify seed default for MM Institutional is pinned: false
    const seeds = createSeedWatchlistRecords();
    const mmSeed = seeds.find(
      (s) => s.address === '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00',
    );
    expect(mmSeed).toBeDefined();
    expect(mmSeed?.pinned).toBe(false);

    const db = createTestDb('ws-coalesce-incremental');
    const midsStore = new LiveMidsStore({ throttleMs: 0 });
    const spotLookup = buildSpotMetaLookup(SAMPLE_SPOT_META);
    const nowMs = Date.parse('2026-12-25T06:00:00Z');
    const startWib = getStartOfTodayWibMs(nowMs);
    const todayKey = getWibDayKey(startWib);
    const wallet = makeAddress(77);

    const baseSnap: WalletSnapshotRecord = {
      address: wallet,
      updatedAt: nowMs - 10_000,
      mode: 'default',
      modeFetchedAt: nowMs - 10_000,
      activeHip3Dexs: [],
      lastFullHip3ScanAt: nowMs - 10_000,
      borrowLendState: null,
      borrowLendFetchedAt: null,
      equityCompleteness: 'complete',
      balanceStatus: 'lengkap',
      accountValueUsd: 500_000,
      perpLongUsd: 0,
      perpShortUsd: 0,
      perpUPnlUsd: 0,
      spotTotalUsd: 0,
      spotStableUsd: 0,
      spotNonStableUsd: 0,
      netBorrowLendUsd: 0,
      positions: [],
      spotBalances: [],
      statusBadge: 'IDLE',
      lastActiveTime: startWib + 1_000,
      lastFillSyncedAt: startWib + 1_000,
      lastLedgerSyncedAt: startWib + 1_000,
      dayKeyWib: todayKey,
      todaySummaryDateWib: startWib,
      spotBuyTodayUsd: 10_000,
      spotSellTodayUsd: 0,
      netSpotFlowTodayUsd: 10_000,
      realizedPnlTodayAllUsd: 1_000,
      realizedPnlTodayPerpUsd: 1_000,
      spotFlowByTokenToday: [
        { symbol: 'UBTC', buyUsd: 10_000, sellUsd: 0, netFlowUsd: 10_000, direction: 'Akumulasi', fillCount: 1 },
      ],
    };
    await db.walletSnapshots.put(baseSnap);

    const pendingTimers = new Map<number, () => void>();
    let timerSeq = 1;
    const setTimer = vi.fn((fn: () => void, _ms: number) => {
      const id = timerSeq++;
      pendingTimers.set(id, fn);
      return id as unknown as ReturnType<typeof setTimeout>;
    });
    const clearTimer = vi.fn((id: ReturnType<typeof setTimeout>) => {
      pendingTimers.delete(id as unknown as number);
    });

    const snapshotPutSpy = vi.spyOn(db.walletSnapshots, 'put');
    const fillsToArraySpy = vi.spyOn(db.fillsToday, 'where');

    const manager = new HyperliquidWsManager({
      db,
      midsStore,
      getSpotLookup: () => spotLookup,
      webSocketCtor: MockWebSocket,
      summaryFlushDebounceMs: 2_500,
      setTimer,
      clearTimer,
      now: () => nowMs,
    });

    manager.setUserTargets(wallet, []);
    manager.connect();
    const sock = MockWebSocket.instances[0]!;
    sock.simulateOpen();

    // Burst 3 separate WS messages (2 brand-new fills + 1 duplicate of tid 901!)
    const pushFill = (tid: number, coin: string, dir: string, px: string, sz: string, closedPnl: string, fee: string) =>
      sock.simulateMessage({
        channel: 'userFills',
        data: {
          user: wallet,
          isSnapshot: false,
          fills: [
            {
              coin,
              px,
              sz,
              side: dir === 'Buy' ? 'B' : 'A',
              time: startWib + 50_000 + tid,
              startPosition: '0',
              dir,
              closedPnl,
              hash: `0xws${tid}`,
              oid: 800 + tid,
              crossed: true,
              fee,
              feeToken: 'USDC',
              tid,
            },
          ],
        },
      });

    pushFill(901, 'BTC', 'Close Long', '100000', '1', '500', '10'); // +$490 Perp realized
    pushFill(902, '@142', 'Buy', '100000', '0.2', '0', '5'); // +$20,000 UBTC spot buy, -$5 spot fee
    await new Promise((r) => setTimeout(r, 40));
    pushFill(901, 'BTC', 'Close Long', '100000', '1', '500', '10'); // duplicate -> MUST NOT double-count!
    await new Promise((r) => setTimeout(r, 40));

    // Before debounce fires: ZERO snapshot writes!
    expect(snapshotPutSpy).not.toHaveBeenCalled();

    // Fire coalesced debounce timer
    await manager.flushPendingSummariesNow();

    // Exactly 1 coalesced write, ZERO full-wallet `fillsToday.where('[address+time]')` scan!
    expect(snapshotPutSpy).toHaveBeenCalledTimes(1);
    expect(fillsToArraySpy).not.toHaveBeenCalledWith('[address+time]');

    const updated = await db.walletSnapshots.get(wallet);
    expect(updated?.realizedPnlTodayPerpUsd).toBeCloseTo(1_490, 4); // 1000 + 490
    expect(updated?.realizedPnlTodayAllUsd).toBeCloseTo(1_485, 4); // 1000 + 490 - 5
    expect(updated?.spotBuyTodayUsd).toBeCloseTo(30_000, 4); // 10,000 + 20,000
    expect(updated?.netSpotFlowTodayUsd).toBeCloseTo(30_000, 4);

    manager.disconnect();
  });
});
