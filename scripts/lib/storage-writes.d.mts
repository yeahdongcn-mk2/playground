/**
 * Types for the shared storage-write probe predicates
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
 * Whether one recorded write touched a `playground:v1:` key. `clear()` records
 * a `null` key and matches because it removes every key.
 */
export function isPlaygroundStorageWrite(write: StorageWrite): boolean;
