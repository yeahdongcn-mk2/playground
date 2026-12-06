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
