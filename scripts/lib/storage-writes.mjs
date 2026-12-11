/**
 * Storage-write probe predicate for the achievements evidence capture script.
 *
 * `evidence/plan-achievements/capture.mjs` wraps `Storage.prototype.setItem` /
 * `removeItem` / `clear` before any app script runs and later asserts that a
 * read-only route did not write a `playground:v1:` key. `clear()` has no single
 * key, so the probe records it as `{ op: 'clear', key: null }`; a blanket
 * `write.key.startsWith(...)` would then throw `TypeError: Cannot read
 * properties of null` and turn a meaningful "the route wrote storage" assertion
 * into an unrelated crash. This module owns the null-safe check for that one
 * capture script.
 */

/** Storage keys owned by the app's versioned local state. */
export const PLAYGROUND_KEY_PREFIX = 'playground:v1:';

/**
 * Whether one recorded `Storage` write should be treated as writing
 * `playground:v1:` state.
 *
 * Set / remove writes are matched by key prefix. `clear()` has no key of its
 * own and removes every key, including the seeded `playground:v1:` state, so
 * its `null` key counts as a matching write instead of being skipped. The probe
 * records no Storage area, so any `clear()` (for example
 * `sessionStorage.clear()`) is conservatively reported too; the read-only
 * capture must not clear storage at all.
 *
 * @param {{ op: string, key: string | null }} write
 * @returns {boolean}
 */
export function isPlaygroundStorageWrite(write) {
  return (
    write.key === null || write.key.startsWith(PLAYGROUND_KEY_PREFIX)
  );
}
