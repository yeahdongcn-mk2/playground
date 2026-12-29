/**
 * Small runtime helpers shared by the game views.
 *
 * Every view used to carry its own copy of these functions. Keeping one copy
 * here means the bundler emits a shared chunk instead of repeating the same
 * bytes in seven game chunks, and later views can reuse the same behaviour.
 */

/** Build the `AbortError` thrown or rejected when a mount is cancelled. */
export function abortError(): DOMException {
  return new DOMException('Game mount aborted', 'AbortError');
}

/**
 * Wait for a game to become ready, giving up as soon as its mount signal is
 * aborted. The abort listener is removed whichever way `ready` settles, and
 * aborting rejects with the same `AbortError` a cancelled mount throws.
 */
export function waitForReady(ready: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(abortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    ready.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** Blur the focused element, but only when it is an `HTMLElement`. */
export function blurActiveElement(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement) {
    active.blur();
  }
}

/** `querySelectorAll` as an array, so callers can use array methods directly. */
export function queryAll<T extends Element>(root: ParentNode, selector: string): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

/**
 * Parse the debug query string after the hash route, falling back to the page
 * search query when the hash carries no `?` query. Shared by every game view
 * so one query parser stays in the lazy view runtime chunk.
 */
export function debugParams(): URLSearchParams {
  const hash = window.location.hash;
  const queryIndex = hash.indexOf('?');
  return new URLSearchParams(
    queryIndex >= 0 ? hash.slice(queryIndex + 1) : window.location.search,
  );
}

/** True on the Vite dev server, or in a build opened with `?debug=1`. */
export function debugEnabled(): boolean {
  if (import.meta.env.DEV) {
    return true;
  }
  const query = window.location.hash.split('?')[1];
  return query ? new URLSearchParams(query).has('debug') : false;
}

/** Fresh non-deterministic opening seed, used when no seed is injected. */
export function nextSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

function parseDebugInt(
  raw: string | null,
  min: number,
  max: number,
): number | undefined {
  const token = raw?.trim() ?? '';
  if (token === '') {
    return undefined;
  }
  const value = Number(token);
  if (!Number.isInteger(value) || value < min || value > max) {
    return undefined;
  }
  return value;
}

/** Resolve a debug `seed` parameter to a uint32, or `undefined` when absent. */
export function resolveDebugSeed(raw: string | null): number | undefined {
  return parseDebugInt(raw, 0, 0xffff_ffff);
}

/** Resolve a debug `ticks` parameter to a bounded tick count. */
export function resolveDebugTicks(raw: string | null): number | undefined {
  return parseDebugInt(raw, 0, 100_000);
}

/**
 * Resolve a debug `seed` parameter for games whose seam defaults to a fixed
 * seed when the value is missing or not a finite number.
 */
export function resolveDebugSeedOrDefault(
  raw: string | null,
  fallback: number,
): number {
  const token = raw?.trim() ?? '';
  if (token === '') {
    return fallback;
  }
  const seed = Number(token);
  return Number.isFinite(seed) ? seed : fallback;
}
