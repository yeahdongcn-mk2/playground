/**
 * Small runtime helpers shared by the game views.
 *
 * Every view used to carry its own copy of these functions. Keeping one copy
 * here means the bundler emits a shared chunk instead of repeating the same
 * bytes in seven game chunks, and later views can reuse the same behaviour.
 */

import type { GameStart } from '../core/game';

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

/**
 * Create the listener-scoped abort signal a view uses for its DOM and runtime
 * listeners, forwarding an abort from the mount signal to it.
 *
 * Returns `[signal, dispose]`. Aborting `mountSignal` aborts `signal`, so
 * signal-bound listeners stop even before the shell finishes destroying the
 * view. `dispose()` is idempotent: it detaches the bridge from `mountSignal`
 * and aborts `signal`. When the mount signal is already aborted, `signal`
 * starts aborted and no listener is attached.
 */
export function createMountSignal(
  mountSignal: AbortSignal,
): readonly [signal: AbortSignal, dispose: () => void] {
  const controller = new AbortController();
  const onMountAbort = (): void => controller.abort();
  let disposed: boolean | undefined;
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    mountSignal.removeEventListener('abort', onMountAbort);
    controller.abort();
  };
  if (mountSignal.aborted) {
    controller.abort();
  } else {
    mountSignal.addEventListener('abort', onMountAbort, { once: true });
  }
  return [controller.signal, dispose];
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
  return (
    import.meta.env.DEV ||
    new URLSearchParams(window.location.hash.split('?')[1]).has('debug')
  );
}

/**
 * The parsed debug query, or `null` outside debug mode.
 *
 * Views that need one or more query parameters can gate and parse in one call
 * instead of repeating `debugEnabled() ? debugParams() : ...` at each seam.
 * Outside debug mode it returns `null`. In debug mode — always true on the dev
 * server — it returns {@link debugParams} even without a `debug` flag or hash
 * query, so callers still check for the parameters they need. The parsed query
 * keeps the {@link debugParams} hash-then-search precedence.
 */
export function debugQuery(): URLSearchParams | null {
  return debugEnabled() ? debugParams() : null;
}

/** Fresh non-deterministic opening seed, used when no seed is injected. */
export function nextSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/**
 * Typed view of the shared `window.__playground` test seam.
 *
 * Every game view installs one API object under this property and removes it
 * when the mount is destroyed. The property name is shared across games, so
 * this one generic cast replaces the per-view `DebugWindow` interfaces and
 * conflicting global `Window` declarations. The returned object is the live
 * window: assigning `api.__playground` exposes it to tests, and deleting the
 * property removes only this seam.
 */
export function debugWindow<TApi>(): { __playground?: TApi } {
  return window as unknown as { __playground?: TApi };
}

/**
 * Install one view's debug API on the shared `window.__playground` seam and
 * return an idempotent uninstall callback.
 *
 * Uninstalling removes the seam only while it still holds this exact API
 * object, so a later mount that replaced the seam keeps its own API and an
 * earlier view's teardown can never delete it. Callers gate installation on
 * {@link debugEnabled} themselves; this helper only owns the install / remove
 * lifecycle.
 */
export function installDebugApi<TApi>(api: TApi): () => void {
  const seam = debugWindow<TApi>();
  seam.__playground = api;
  let installed = true;
  return () => {
    if (!installed) {
      return;
    }
    installed = false;
    if (seam.__playground === api) {
      delete seam.__playground;
    }
  };
}

/**
 * Resolve one bounded debug integer query parameter.
 *
 * The token is trimmed; an absent, blank, non-integer, non-finite or
 * out-of-range value returns `undefined` instead of throwing. Both ends of the
 * inclusive `[min, max]` range are accepted, and callers pass the tightest
 * range their seam accepts (for example a uint32 seed or a non-negative step
 * count).
 */
export function resolveDebugInt(
  raw: string | null | undefined,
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
export function resolveDebugSeed(raw: string | null | undefined): number | undefined {
  return resolveDebugInt(raw, 0, 0xffff_ffff);
}

/** Resolve a debug `ticks` parameter to a bounded tick count. */
export function resolveDebugTicks(raw: string | null | undefined): number | undefined {
  return resolveDebugInt(raw, 0, 100_000);
}

/**
 * Resolve the seed that opens one mounted round.
 *
 * A challenge / daily `start` seed wins over the debug seam. Otherwise an
 * explicit `debugSeed` (already filtered by `debugEnabled` and
 * {@link resolveDebugSeed} or a game's fixed default) pins the round, and
 * without either a fresh random seed is drawn. Every result is normalized to
 * the uint32 range with `>>> 0`, matching both the engine RNG and the
 * challenge-link wire format; `0` is a valid seed and is never mistaken for
 * "absent".
 */
export function resolveOpeningSeed(
  start: Pick<GameStart, 'seed'> | undefined,
  debugSeed: number | undefined,
): number {
  if (start) {
    return start.seed >>> 0;
  }
  return debugSeed === undefined ? nextSeed() : debugSeed >>> 0;
}

/**
 * Resolve a debug `seed` parameter for games whose seam defaults to a fixed
 * seed when the value is missing or not a finite number.
 */
export function resolveDebugSeedOrDefault(
  raw: string | null | undefined,
  fallback: number,
): number {
  const token = raw?.trim() ?? '';
  if (token === '') {
    return fallback;
  }
  const seed = Number(token);
  return Number.isFinite(seed) ? seed : fallback;
}
