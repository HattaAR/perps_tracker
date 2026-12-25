// @vitest-environment happy-dom
import { act, useMemo } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveMidsStore, useLiveMidsForCoins } from '../liveMidsStore';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
});

describe('useLiveMidsForCoins granular subscription hook', () => {
  it('triggers ZERO re-renders on unrelated coins and updates immediately when a watched coin ticks', () => {
    const store = new LiveMidsStore({ throttleMs: 0 });
    store.applyMidsUpdate({ BTC: '100000', ETH: '3000', PEPE: '0.00001' });

    let renderCount = 0;

    function BtcWatcher() {
      renderCount++;
      const watched = useMemo(() => ['BTC'], []);
      const mids = useLiveMidsForCoins(watched, 0, store);
      return <span data-testid="btc-mid">{mids.BTC ?? 'none'}</span>;
    }

    act(() => {
      root.render(<BtcWatcher />);
    });

    expect(renderCount).toBe(1);
    expect(container.querySelector('[data-testid="btc-mid"]')?.textContent).toBe('100000');

    // Tick unrelated coins (ETH, SOL, PEPE) -> MUST produce ZERO re-renders!
    act(() => {
      store.applyMidsUpdate({ ETH: '3100', SOL: '200', PEPE: '0.00002' });
      store.applyMidsUpdate({ ETH: '3200', DOGE: '0.40' });
    });
    expect(renderCount).toBe(1);

    // Tick watched coin (BTC) -> triggers exactly 1 re-render with latest price!
    act(() => {
      store.applyMidsUpdate({ BTC: '101500' });
    });
    expect(renderCount).toBe(2);
    expect(container.querySelector('[data-testid="btc-mid"]')?.textContent).toBe('101500');
  });

  it('throttles rapid watched-coin bursts according to throttleMs (1000ms leading + trailing)', () => {
    vi.useFakeTimers();
    const store = new LiveMidsStore({ throttleMs: 0 });
    store.applyMidsUpdate({ BTC: '100000' });

    let renderCount = 0;

    function ThrottledOverviewWatcher() {
      renderCount++;
      const watched = useMemo(() => ['BTC', 'ETH'], []);
      const mids = useLiveMidsForCoins(watched, 1_000, store);
      return <span data-testid="throttled-mid">{mids.BTC ?? 'none'}</span>;
    }

    act(() => {
      root.render(<ThrottledOverviewWatcher />);
    });
    expect(renderCount).toBe(1);

    // Leading tick emits immediately
    act(() => {
      store.applyMidsUpdate({ BTC: '100100' });
    });
    expect(renderCount).toBe(2);
    expect(container.querySelector('[data-testid="throttled-mid"]')?.textContent).toBe('100100');

    // Burst of 4 ticks within 500ms -> held until 1000ms window elapses!
    act(() => {
      vi.advanceTimersByTime(200);
      store.applyMidsUpdate({ BTC: '100200' });
      vi.advanceTimersByTime(200);
      store.applyMidsUpdate({ BTC: '100300' });
      vi.advanceTimersByTime(200);
      store.applyMidsUpdate({ BTC: '100400' });
    });
    expect(renderCount).toBe(2); // Still 2 during throttle window!

    // Advance past remaining 400ms -> trailing tick commits final price '100400' once!
    act(() => {
      vi.advanceTimersByTime(450);
    });
    expect(renderCount).toBe(3);
    expect(container.querySelector('[data-testid="throttled-mid"]')?.textContent).toBe('100400');
  });
});
