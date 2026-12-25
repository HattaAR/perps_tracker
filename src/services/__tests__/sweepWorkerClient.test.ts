import { describe, expect, it, vi } from 'vitest';
import type { SweepWorkerCommand, SweepWorkerEvent } from '../../workers/sweepWorkerTypes';
import { SweepWorkerClient } from '../sweepWorkerClient';

class MockDedicatedWorker {
  onmessage: ((ev: MessageEvent<SweepWorkerEvent>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  readonly posted: SweepWorkerCommand[] = [];
  terminated = false;

  postMessage(cmd: SweepWorkerCommand): void {
    this.posted.push(cmd);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitEvent(event: SweepWorkerEvent): void {
    this.onmessage?.({ data: event } as MessageEvent<SweepWorkerEvent>);
  }
}

describe('SweepWorkerClient Dedicated Worker protocol', () => {
  it('posts START_SWEEP, SYNC_WALLET_NOW, STOP_SWEEP, SYNC_BACKOFF_429, forwards PROGRESS/BACKOFF_429, and terminates cleanly on stop()', () => {
    const mockWorker = new MockDedicatedWorker();
    const progressEvents: unknown[] = [];
    const backoffEvents: number[] = [];

    const client = new SweepWorkerClient({
      intervalMode: '2m',
      createWorker: () => mockWorker as unknown as Worker,
      onProgress: (p) => progressEvents.push(p),
      on429Backoff: (until) => backoffEvents.push(until),
    });

    client.setActiveAddress('0x1111111111111111111111111111111111111111');
    client.start();

    expect(client.isUsingDedicatedWorker()).toBe(true);
    expect(mockWorker.posted[0]).toEqual({
      type: 'START_SWEEP',
      intervalMode: '2m',
      activeAddress: '0x1111111111111111111111111111111111111111',
      paused: false,
    });

    // Rapid consecutive SYNC_WALLET_NOW calls both forward normalized addresses cleanly
    client.syncWalletsNow(['0xAAAA000000000000000000000000000000000001']);
    client.syncWalletsNow(['0xBBBB000000000000000000000000000000000002']);
    expect(mockWorker.posted).toContainEqual({
      type: 'SYNC_WALLET_NOW',
      addresses: ['0xaaaa000000000000000000000000000000000001'],
    });
    expect(mockWorker.posted).toContainEqual({
      type: 'SYNC_WALLET_NOW',
      addresses: ['0xbbbb000000000000000000000000000000000002'],
    });

    // Bidirectional 429 backoff sync
    client.notifyExternal429Backoff(999_000);
    expect(mockWorker.posted).toContainEqual({
      type: 'SYNC_BACKOFF_429',
      backoffUntilMs: 999_000,
    });

    mockWorker.emitEvent({ type: 'BACKOFF_429', backoffUntilMs: 888_000 });
    expect(backoffEvents).toEqual([888_000]);

    mockWorker.emitEvent({
      type: 'PROGRESS',
      progress: {
        running: false,
        total: 22,
        positionsSynced: 22,
        fillsSynced: 22,
        mmTotal: 1,
        nonMmTotal: 21,
        nonMmFillsSynced: 21,
        ledgerSynced: 22,
        priorityFillsPending: 0,
        lastCycleCompletedAt: 123_456,
      },
    });
    expect(progressEvents).toHaveLength(1);

    // Stop sweep aborts active cycle without terminating Worker
    client.cancelCurrentCycle();
    expect(mockWorker.posted).toContainEqual({ type: 'STOP_SWEEP' });
    expect(mockWorker.terminated).toBe(false);

    // Transition to Passive Mode / unmount -> sends SHUTDOWN and terminates Worker cleanly!
    client.stop();
    expect(mockWorker.posted).toContainEqual({ type: 'SHUTDOWN' });
    expect(mockWorker.terminated).toBe(true);
    expect(client.isUsingDedicatedWorker()).toBe(false);
  });

  it('falls back cleanly to in-process engine when Worker is disabled and queues rapid SYNC_WALLET_NOW calls without aborting prior addresses', async () => {
    const onProgress = vi.fn();
    const client = new SweepWorkerClient({
      disableWorker: true,
      intervalMode: 'manual',
      onProgress,
    });

    client.start();
    expect(client.isUsingDedicatedWorker()).toBe(false);

    // Spy on internal fallbackEngine.syncWalletsNow to verify Wallet A is NOT aborted when Wallet B arrives
    const internal = client as unknown as {
      fallbackEngine: {
        syncWalletsNow: (addrs: readonly string[], signal?: AbortSignal) => Promise<{ synced: string[] }>;
      };
    };

    const calls: Array<{ addrs: string[]; abortedDuringRun: boolean }> = [];
    const firstGate: { release: (() => void) | null } = { release: null };

    vi.spyOn(internal.fallbackEngine, 'syncWalletsNow').mockImplementation(
      async (addrs, signal) => {
        const entry = { addrs: [...addrs], abortedDuringRun: false };
        calls.push(entry);
        signal?.addEventListener('abort', () => {
          entry.abortedDuringRun = true;
        });
        if (calls.length === 1) {
          await new Promise<void>((resolve) => {
            firstGate.release = resolve;
          });
        }
        return { synced: [...addrs] };
      },
    );

    const wA = '0xaaaa000000000000000000000000000000000001';
    const wB = '0xbbbb000000000000000000000000000000000002';
    client.syncWalletsNow([wA]);
    client.syncWalletsNow([wB]);

    // Release Wallet A -> Wallet B runs sequentially right after, and Wallet A was NEVER aborted!
    firstGate.release?.();
    await new Promise((r) => setTimeout(r, 20));

    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({ addrs: [wA], abortedDuringRun: false });
    expect(calls[1]).toEqual({ addrs: [wB], abortedDuringRun: false });

    client.stop();
  });
});
