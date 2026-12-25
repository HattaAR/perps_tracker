/**
 * Main-thread yielding utility to keep UI responsive at ~60fps during large
 * background sweeps, fill parsing, and chunked IndexedDB writes.
 */

export function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

/**
 * Yields control back to the browser event loop (default 16ms ~ 1 animation frame)
 * so rendering, scrolling, and clicks never freeze during heavy loops.
 * Rejects immediately with `AbortError` if `signal` is aborted before or during the yield.
 */
export function yieldToMainThread(delayMs = 16, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, delayMs));

    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(createAbortError());
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}
