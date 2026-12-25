import { afterEach, describe, expect, it, vi } from 'vitest';
import { HyperliquidApiError } from '../hyperliquidClient';
import {
  EMPTY_BUFFER_WEIGHT,
  GLOBAL_ACTIVE_WEIGHT_BUDGET,
  LANE_WEIGHT_BUDGETS,
  MAIN_THREAD_ACTIVE_WEIGHT_BUDGET,
  rateLimitQueue,
  RateLimitQueue,
  WORKER_LANE_WEIGHT_BUDGET,
} from '../rateLimitQueue';

afterEach(() => {
  vi.useRealTimers();
});

describe('RateLimitQueue (250 / 100 ledger / 350 fills / 400 active w/mnt + 100 empty buffer)', () => {
  it('enforces exact 250/100/350/400 lane budgets totaling 1,100 w/mnt with 100 w/mnt empty buffer', async () => {
    vi.useFakeTimers();
    let nowMs = 1_000_000;
    const queue = new RateLimitQueue({
      now: () => nowMs,
      random: () => 0,
    });

    expect(LANE_WEIGHT_BUDGETS).toEqual({
      background: 250,
      ledger: 100,
      fills: 350,
      active: 400,
    });
    expect(GLOBAL_ACTIVE_WEIGHT_BUDGET).toBe(1100);
    expect(EMPTY_BUFFER_WEIGHT).toBe(100);

    // Exhaust Lane 1A (background = 250w): 250w runs immediately, next 20w waits
    const ran: string[] = [];
    const pBg1 = queue.enqueue(
      async () => {
        ran.push('bg1');
        return 'bg1';
      },
      { lane: 'background', weight: 250 },
    );
    const pBg2 = queue.enqueue(
      async () => {
        ran.push('bg2');
        return 'bg2';
      },
      { lane: 'background', weight: 20 },
    );

    // Exhaust Lane 1B (ledger = 100w = 5 wallets x 20w): 5 run immediately, 6th waits!
    const ledgerImmediate = Array.from({ length: 5 }, (_, i) =>
      queue.enqueue(
        async () => {
          ran.push(`ledger-${i + 1}`);
          return `ledger-${i + 1}`;
        },
        { lane: 'ledger', weight: 20 },
      ),
    );
    const pLedger6 = queue.enqueue(
      async () => {
        ran.push('ledger-6');
        return 'ledger-6';
      },
      { lane: 'ledger', weight: 20 },
    );

    // Meanwhile, Lane 3 (active = 400w) MUST still dispatch immediately without waiting on Lane 1!
    const pActive = queue.enqueue(
      async () => {
        ran.push('active1');
        return 'active1';
      },
      { lane: 'active', weight: 400 },
    );

    // And Lane 2 (fills = 350w) ALSO dispatches up to 350w (total = 250 + 100 + 400 + 350 = 1,100w!)
    const pFills = queue.enqueue(
      async () => {
        ran.push('fills1');
        return 'fills1';
      },
      { lane: 'fills', weight: 350 },
    );

    await Promise.all([pBg1, ...ledgerImmediate, pActive, pFills]);
    expect(ran).toEqual([
      'bg1',
      'ledger-1',
      'ledger-2',
      'ledger-3',
      'ledger-4',
      'ledger-5',
      'active1',
      'fills1',
    ]);

    const metricsAtCap = queue.getMetrics();
    expect(metricsAtCap.globalUsed).toBe(1100);
    expect(metricsAtCap.globalRemaining).toBe(0);
    expect(metricsAtCap.bufferReserved).toBe(100);
    expect(metricsAtCap.laneUsed.background).toBe(250);
    expect(metricsAtCap.laneUsed.ledger).toBe(100);
    expect(metricsAtCap.laneRemaining.ledger).toBe(0);
    expect(metricsAtCap.queuedByLane.background).toBe(1);
    expect(metricsAtCap.queuedByLane.ledger).toBe(1);

    // Advance 60s sliding window -> bg2 and ledger-6 unblock and execute cleanly
    nowMs += 60_005;
    await vi.advanceTimersByTimeAsync(60_010);
    await expect(pBg2).resolves.toBe('bg2');
    await expect(pLedger6).resolves.toBe('ledger-6');
    expect(ran).toContain('bg2');
    expect(ran).toContain('ledger-6');
  });

  it('always dispatches active wallet lane ahead of fills, background, and ledger lanes', async () => {
    const queue = new RateLimitQueue({ random: () => 0 });
    queue.setPaused(true);

    const order: string[] = [];
    const pLedger = queue.enqueue(
      async () => {
        order.push('ledger');
      },
      { lane: 'ledger', weight: 20 },
    );
    const pBg = queue.enqueue(
      async () => {
        order.push('background');
      },
      { lane: 'background', weight: 20 },
    );
    const pFills = queue.enqueue(
      async () => {
        order.push('fills');
      },
      { lane: 'fills', weight: 20 },
    );
    const pActive = queue.enqueue(
      async () => {
        order.push('active');
      },
      { lane: 'active', weight: 20 },
    );

    queue.setPaused(false);
    await Promise.all([pLedger, pBg, pFills, pActive]);
    expect(order).toEqual(['active', 'fills', 'background', 'ledger']);
  });

  it('accounts for dynamic post-response item weight (+ceil(N/20))', async () => {
    const queue = new RateLimitQueue({ random: () => 0 });

    const items = Array.from({ length: 2000 }, (_, i) => i);
    await queue.enqueue(async () => items, {
      lane: 'fills',
      weight: 20,
      computeExtraWeight: (res) => Math.ceil(res.length / 20),
    });

    const metrics = queue.getMetrics();
    // 20 base + ceil(2000 / 20) = 120 weight recorded in fills lane
    expect(metrics.laneUsed.fills).toBe(120);
    expect(metrics.globalUsed).toBe(120);
  });

  it('handles HTTP 429 with exponential backoff + jitter, prioritizes active recovery, and never wedges queue', async () => {
    vi.useFakeTimers();
    let nowMs = 5_000_000;
    const queue = new RateLimitQueue({
      now: () => nowMs,
      random: () => 0.5, // deterministic jitter
      backoffBaseMs: 2_000,
      maxRetries: 2,
    });

    let attempts = 0;
    const flakyActive = queue.enqueue(
      async () => {
        attempts++;
        if (attempts === 1) {
          throw new HyperliquidApiError({
            message: 'HTTP 429',
            status: 429,
            endpointType: 'userFillsByTime',
            retryAfterMs: 2000,
          });
        }
        return 'recovered';
      },
      { lane: 'active', weight: 20 },
    );

    // Flush microtasks so the first attempt rejects with 429 and enters backoff
    await vi.advanceTimersByTimeAsync(0);

    const duringBackoff = queue.getMetrics();
    expect(duringBackoff.total429Count).toBe(1);
    expect(duringBackoff.backoffUntilMs).not.toBeNull();

    // Queue a background job while in 429 backoff; active recovers before background
    const completionOrder: string[] = [];
    const activeDone = flakyActive.then((val) => {
      completionOrder.push(val);
      return val;
    });
    const bgDone = queue
      .enqueue(
        async () => {
          completionOrder.push('bg-after-backoff');
          return 'bg-ok';
        },
        { lane: 'background', weight: 20 },
      );

    // Advance past active backoff (2000 + 10% * 0.5 = 2100ms), before background pause (3150ms)
    nowMs += 2_200;
    await vi.advanceTimersByTimeAsync(2_200);
    await expect(activeDone).resolves.toBe('recovered');
    expect(completionOrder).toEqual(['recovered']);

    // Advance past background pause -> background executes cleanly without deadlock
    nowMs += 1_500;
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(bgDone).resolves.toBe('bg-ok');
    expect(completionOrder).toEqual(['recovered', 'bg-after-backoff']);
  });

  it('aborts queued tasks cleanly via AbortSignal without spending weight', async () => {
    const queue = new RateLimitQueue();
    queue.setPaused(true);

    const controller = new AbortController();
    const fn = vi.fn(async () => 'never');
    const promise = queue.enqueue(fn, {
      lane: 'active',
      weight: 20,
      signal: controller.signal,
    });

    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    queue.setPaused(false);
    expect(fn).not.toHaveBeenCalled();
    expect(queue.getMetrics().globalUsed).toBe(0);
  });

  it('locks Worker (700w) + Main Thread singleton (400w) strictly to 1,100 w/mnt and synchronizes 429 backoff bidirectionally', async () => {
    expect(WORKER_LANE_WEIGHT_BUDGET).toBe(700);
    expect(MAIN_THREAD_ACTIVE_WEIGHT_BUDGET).toBe(400);
    expect(WORKER_LANE_WEIGHT_BUDGET + MAIN_THREAD_ACTIVE_WEIGHT_BUDGET).toBe(
      GLOBAL_ACTIVE_WEIGHT_BUDGET,
    );
    expect(rateLimitQueue.getMetrics().globalBudget).toBe(400);

    vi.useFakeTimers();
    let nowMs = 9_000_000;

    const workerQueue = new RateLimitQueue({
      laneBudgets: { background: 250, ledger: 100, fills: 350, active: 0 },
      globalBudget: WORKER_LANE_WEIGHT_BUDGET,
      now: () => nowMs,
      random: () => 0,
      maxRetries: 0,
    });
    const mainQueue = new RateLimitQueue({
      laneBudgets: { background: 0, ledger: 0, fills: 0, active: 400 },
      globalBudget: MAIN_THREAD_ACTIVE_WEIGHT_BUDGET,
      now: () => nowMs,
      random: () => 0,
      maxRetries: 0,
    });

    workerQueue.set429BackoffListener((until) => mainQueue.applyExternalBackoff(until));

    // Worker hits HTTP 429 with 3s Retry-After -> Main Thread MUST pause immediately too!
    await expect(
      workerQueue.enqueue(
        async () => {
          throw new HyperliquidApiError({
            message: '429',
            status: 429,
            endpointType: 'userFillsByTime',
            retryAfterMs: 3_000,
          });
        },
        { lane: 'fills', weight: 20 },
      ),
    ).rejects.toBeInstanceOf(HyperliquidApiError);

    expect(mainQueue.getMetrics().backoffUntilMs).toBe(nowMs + 3_000);

    let mainRan = false;
    const mainJob = mainQueue.enqueue(
      async () => {
        mainRan = true;
      },
      { lane: 'active', weight: 20 },
    );

    nowMs += 1_500;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(mainRan).toBe(false);

    nowMs += 2_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await mainJob;
    expect(mainRan).toBe(true);
  });
});
