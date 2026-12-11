/**
 * Types for the achievements storage-write probe predicate
 * (`scripts/lib/storage-writes.mjs`).
 */

/** One `Storage` mutation recorded by an in-page probe. */
export interface StorageWrite {
  /** `set`, `remove` or `clear`. */
  readonly op: string;
  /** Key for set / remove; `null` for `clear()`. */
  readonly key: string | null;
}

/** Prefix of the app's versioned local-state keys. */
export const PLAYGROUND_KEY_PREFIX: string;

/**
 * Whether one recorded write should be treated as writing playground state.
 * Set / remove writes match by key prefix; a `clear()` records a `null` key and
 * is conservatively treated as matching because the probe records no Storage
 * area.
 */
export function isPlaygroundStorageWrite(write: StorageWrite): boolean;
