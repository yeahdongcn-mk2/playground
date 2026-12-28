/**
 * Shared "clear local data" contract for the local `playground:v1:` namespace.
 *
 * {@link resetLocalData} removes every key that starts with
 * `SAVE_FILE_KEY_PREFIX` and nothing else. The storage object is always passed
 * in by the caller, so this module never reads a global `localStorage`, the
 * DOM, a clock or the network, and its only runtime import is the local
 * save-file prefix constant. Keys outside the prefix are never removed and
 * their values are never read or written: the contract only uses `length`,
 * `key` and `removeItem`.
 *
 * Key enumeration finishes before the first removal, so a throwing `length` or
 * `key` leaves storage untouched. A throwing `removeItem` is reported as a
 * failure together with the number of keys actually removed, never as success.
 */

import { SAVE_FILE_KEY_PREFIX } from './save-file';

/**
 * The storage surface {@link resetLocalData} needs: the enumerable delete
 * subset of `Storage`, so a real `localStorage` can be passed directly.
 */
export interface LocalDataResetStorage {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

/** Stable machine code for why clearing local data failed. */
export type LocalDataResetErrorCode =
  | 'storage-unavailable'
  | 'storage-read-failed'
  | 'storage-remove-failed';

/** A successful clear of every `playground:v1:` key. */
export interface LocalDataResetSuccess {
  readonly ok: true;
  /** Number of `playground:v1:` keys that were removed. */
  readonly removed: number;
}

/** A failed clear; `removed` counts prefix keys deleted before the failure. */
export interface LocalDataResetFailure {
  readonly ok: false;
  readonly code: LocalDataResetErrorCode;
  readonly reason: string;
  readonly removed: number;
}

/** Outcome of {@link resetLocalData}. */
export type LocalDataResetResult =
  | LocalDataResetSuccess
  | LocalDataResetFailure;

function failure(
  code: LocalDataResetErrorCode,
  reason: string,
  removed: number,
): LocalDataResetFailure {
  return { ok: false, code, reason, removed };
}

/**
 * Snapshot the current `playground:v1:` keys before any removal.
 *
 * Keys outside the namespace are skipped without reading their values, and
 * taking the snapshot first means a later index shift from deleting keys
 * cannot make the loop miss one.
 */
function collectLocalDataKeys(storage: LocalDataResetStorage): string[] {
  const keys: string[] = [];
  const count = storage.length;
  for (let index = 0; index < count; index += 1) {
    const key = storage.key(index);
    if (key !== null && key.startsWith(SAVE_FILE_KEY_PREFIX)) {
      keys.push(key);
    }
  }
  return keys;
}

/**
 * Remove every `playground:v1:` key from `storage` and report the outcome.
 *
 * Missing (`null`) storage is a failure. `length` or `key` throwing is a
 * failure with nothing removed; `removeItem` throwing is a failure carrying
 * the count already removed. Keys outside the prefix are never removed and
 * their values are never read or written.
 */
export function resetLocalData(
  storage: LocalDataResetStorage | null,
): LocalDataResetResult {
  if (storage === null) {
    return failure('storage-unavailable', 'Browser storage is unavailable.', 0);
  }

  let keys: string[];
  try {
    keys = collectLocalDataKeys(storage);
  } catch {
    return failure('storage-read-failed', 'Could not read browser storage.', 0);
  }

  let removed = 0;
  try {
    for (const key of keys) {
      storage.removeItem(key);
      removed += 1;
    }
  } catch {
    return failure(
      'storage-remove-failed',
      'Could not clear local data from browser storage.',
      removed,
    );
  }

  return { ok: true, removed };
}
