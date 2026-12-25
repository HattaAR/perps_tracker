import { useEffect, useRef, useState } from 'react';

/**
 * Leading + trailing throttle hook (default 500ms) for high-frequency Dexie
 * `useLiveQuery` updates so Sidebar & Top Aggregation Bar never re-render 22x/sec
 * during background sweeps while still hydrating instantaneously on initial load.
 */
export function useThrottledValue<T>(value: T, intervalMs = 500): T {
  const [throttled, setThrottled] = useState<T>(value);
  const lastEmitAtRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestValueRef = useRef<T>(value);
  latestValueRef.current = value;

  useEffect(() => {
    const now = Date.now();
    const elapsed = now - lastEmitAtRef.current;

    if (lastEmitAtRef.current === 0 || elapsed >= intervalMs) {
      if (timerRef.current !== null) {
        globalThis.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastEmitAtRef.current = now;
      setThrottled(value);
      return;
    }

    const remaining = Math.max(0, intervalMs - elapsed);
    if (timerRef.current === null) {
      timerRef.current = globalThis.setTimeout(() => {
        timerRef.current = null;
        lastEmitAtRef.current = Date.now();
        setThrottled(latestValueRef.current);
      }, remaining);
    }
  }, [value, intervalMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        globalThis.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return throttled;
}
