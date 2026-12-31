/**
 * Shared helpers for versioned lists of stored records.
 *
 * The daily record, ghost ledger and report history modules each keep a
 * JSON list behind one storage key as `{ version, entries: [...] }`. They
 * share the same envelope parsing, newest-first ordering and first-wins
 * de-duplication; only entry validation and each module's own contract stay
 * local. Keeping the shared mechanics here means one implementation defines
 * how a corrupt envelope is detected and how entries are ordered, while every
 * public storage key, format and limit remains with its owning module.
 *
 * The module imports only the pure validation helper and touches no DOM,
 * storage, clock or network.
 */

import { isRecord } from '../core/validation';

/** Non-JSON sentinel so a stored empty string is treated as corrupt, not absent. */
export const ABSENT_STORED_VALUE = '\u0000absent';

/**
 * Parse one stored `{ version, entries }` envelope.
 *
 * Returns the raw entry array only when the text is valid JSON, the top-level
 * value is a record carrying exactly the expected `version` and an array
 * `entries`. `null` means corrupt storage; callers remove their key as before.
 * Entry validation, de-duplication and limits stay with the owning module.
 */
export function decodeStoredEnvelope(
  raw: string,
  version: number,
): readonly unknown[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== version) {
    return null;
  }
  const entries = parsed.entries;
  return Array.isArray(entries) ? entries : null;
}

/**
 * Decode and validate one stored entry list through a per-entry decoder.
 *
 * Returns `null` when the envelope is corrupt, has the wrong version or is not
 * an entry array, so callers can remove the key. By default one invalid entry
 * also returns `null`; pass `{ skipInvalid: true }` for ledgers whose contract
 * is to keep every readable entry and skip the bad ones. Each module still
 * owns its entry validation, order and retention rules.
 */
export function decodeStoredEntries<T>(
  raw: string,
  version: number,
  decodeEntry: (raw: unknown) => T | null,
  options: { readonly skipInvalid?: boolean } = {},
): T[] | null {
  const rawEntries = decodeStoredEnvelope(raw, version);
  if (rawEntries === null) {
    return null;
  }

  const entries: T[] = [];
  for (const rawEntry of rawEntries) {
    const entry = decodeEntry(rawEntry);
    if (entry === null) {
      if (options.skipInvalid === true) {
        continue;
      }
      return null;
    }
    entries.push(entry);
  }
  return entries;
}

/** Serialize one `{ version, entries }` envelope exactly as storage holds it. */
export function encodeStoredEnvelope(
  version: number,
  entries: readonly unknown[],
): string {
  return JSON.stringify({ version, entries });
}

/**
 * Return a new list ordered newest first by a numeric timestamp or a sortable
 * date key. Equal keys keep their original relative order and the input array
 * is never mutated.
 */
export function sortNewestFirst<T>(
  entries: readonly T[],
  orderKey: (entry: T) => number | string,
): T[] {
  return [...entries].sort((left, right) => {
    const leftKey = orderKey(left);
    const rightKey = orderKey(right);
    if (typeof leftKey === 'number' && typeof rightKey === 'number') {
      return rightKey - leftKey;
    }
    return String(rightKey).localeCompare(String(leftKey));
  });
}

/**
 * Keep only the first entry for each key, preserving input order.
 *
 * Used for first-write-wins de-duplication of stored list entries.
 */
export function uniqueBy<T>(
  entries: readonly T[],
  keyOf: (entry: T) => string,
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const entry of entries) {
    const key = keyOf(entry);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(entry);
  }
  return result;
}
