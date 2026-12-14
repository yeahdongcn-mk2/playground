/**
 * Small runtime helpers shared by the game views.
 *
 * Every view used to carry its own copy of these functions. Keeping one copy
 * here means the bundler emits a shared chunk instead of repeating the same
 * bytes in seven game chunks, and later views can reuse the same behaviour.
 */

/**
 * Convert a `0xRRGGBB` numeric palette entry to a CSS colour string.
 *
 * The game scenes keep their palettes as numbers while Canvas 2D fill / stroke
 * styles take strings, so this is the one conversion both migrated scenes
 * share. Only the low 24 bits are a colour (fractional input is floored) and
 * `alpha` is clamped to `[0, 1]`: opaque input becomes `#rrggbb`, anything
 * lower stays an `rgba(r, g, b, a)` string. Non-finite input degrades instead
 * of producing an invalid style — a non-finite `rgb` is black and a non-finite
 * `alpha` is opaque — matching the runtime's no-op-over-throw drawing style.
 */
export function cssColor(rgb: number, alpha = 1): string {
  // Masking also maps NaN and ±Infinity to 0, matching the non-finite fallback.
  const value = Math.floor(rgb) & 0xffffff;
  const clamped = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  if (clamped >= 1) {
    return `#${value.toString(16).padStart(6, '0')}`;
  }
  const red = (value >> 16) & 0xff;
  const green = (value >> 8) & 0xff;
  const blue = value & 0xff;
  return `rgba(${red}, ${green}, ${blue}, ${clamped})`;
}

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
