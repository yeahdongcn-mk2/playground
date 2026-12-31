/**
 * Versioned local report history ("战绩册").
 *
 * One finished game's shared {@link ReportCard} plus the caller-injected time it
 * was saved at becomes one record. The whole list lives behind a single
 * `StorageService` key as `{ version: 1, entries: [{ at, card }] }`, so #718
 * (automatic writes at game over) and #717 (the `#/records` page) share one
 * storage contract.
 *
 * This module owns only the data shape and the storage rules. It never reads a
 * clock, the DOM, a canvas or the network: `append` takes the time directly or
 * uses the clock injected at construction, and browser storage arrives through
 * `core/storage`'s `createBrowserStorage` factory. Bad data (an old version,
 * corrupt JSON, an invalid field) falls back to an empty list and is removed,
 * and every public method stays silent when storage is missing, full or
 * throwing.
 */

import { createBrowserStorage, type StorageService } from '../core/storage';
import {
  hasDenseNumbers,
  isRecord,
  isUsableTime,
} from '../core/validation';
import {
  normalizeReportCard,
  validateReportCard,
  type ReportCard,
} from './report-card';
import {
  ABSENT_STORED_VALUE,
  decodeStoredEnvelope,
  encodeStoredEnvelope,
  sortNewestFirst,
} from './stored-entries';

/** Namespaced key that holds the whole record list. */
export const REPORT_HISTORY_STORAGE_KEY = 'report.history';

/** Schema version written to and accepted from storage. */
export const REPORT_HISTORY_VERSION = 1;

/** Maximum number of records kept; appending drops the oldest beyond this. */
export const REPORT_HISTORY_LIMIT = 30;

/** One saved record: a card and the caller-injected time it was saved at. */
export interface ReportHistoryEntry {
  readonly card: ReportCard;
  readonly at: number;
}

/**
 * Caller-supplied clock, in milliseconds since the epoch.
 *
 * The module never calls `Date.now()` itself, so tests and replays can freeze
 * time by injecting this function at construction.
 */
export type ReportHistoryClock = () => number;

function sameNumbers(left: readonly number[], right: readonly number[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

/**
 * True when both cards describe the same round with the same summary values.
 *
 * `append` rejects a sparse supporting-number array through the shared
 * {@link hasDenseNumbers} check because `JSON.stringify` would persist
 * `[1,null,3]`, which the next read rejects and clears — wiping every
 * previously saved record.
 */
function sameCard(left: ReportCard, right: ReportCard): boolean {
  return (
    left.gameId === right.gameId &&
    left.gameTitle === right.gameTitle &&
    left.result === right.result &&
    left.primaryNumber === right.primaryNumber &&
    left.timeLabel === right.timeLabel &&
    left.accent === right.accent &&
    sameNumbers(left.secondaryNumbers, right.secondaryNumbers)
  );
}

/**
 * Parse and validate one raw storage value.
 *
 * Returns `null` for any payload the module did not write: unknown versions,
 * corrupt JSON, a non-array `entries`, a non-finite `at` or a card that fails
 * the shared report-card contract. The reader treats `null` as corrupt data
 * and removes the key instead of partially trusting it.
 */
function decodeEntries(raw: string): ReportHistoryEntry[] | null {
  const rawEntries = decodeStoredEnvelope(raw, REPORT_HISTORY_VERSION);
  if (rawEntries === null) {
    return null;
  }

  const entries: ReportHistoryEntry[] = [];
  for (const rawEntry of rawEntries) {
    if (!isRecord(rawEntry)) {
      return null;
    }
    if (!isUsableTime(rawEntry.at)) {
      return null;
    }
    if (!validateReportCard(rawEntry.card).ok) {
      return null;
    }
    entries.push({ card: normalizeReportCard(rawEntry.card), at: rawEntry.at });
  }
  return entries;
}

/**
 * Local, versioned report history backed by one `StorageService` key.
 *
 * Every method is safe when storage is missing, full or throwing: reads fall
 * back to an empty list and writes are skipped, so a finished game never breaks
 * because its local storage cannot be saved.
 */
export class ReportHistory {
  private readonly storage: StorageService;
  private readonly clock: ReportHistoryClock | null;

  constructor(storage: StorageService, clock: ReportHistoryClock | null = null) {
    this.storage = storage;
    this.clock = clock;
  }

  /**
   * Append one finished round and keep only the newest
   * {@link REPORT_HISTORY_LIMIT} records.
   *
   * `at` is the caller-injected save time. When it is omitted, the clock passed
   * to the constructor supplies it; without either the call is a no-op rather
   * than consulting a global clock. A record is identified by its card content:
   * appending the same card again is ignored even when the injected time
   * differs, so re-rendering or re-exporting a finished result never duplicates
   * a record. A card carries no round id, so two distinct rounds that render
   * identical summaries are also collapsed into one record. An invalid card or
   * time is ignored as well, so it cannot poison the table on a later read.
   */
  append(card: ReportCard, at: number | undefined = this.clock?.()): void {
    if (!isUsableTime(at)) {
      return;
    }
    if (!validateReportCard(card).ok) {
      return;
    }

    const normalized = normalizeReportCard(card);
    if (!hasDenseNumbers(normalized.secondaryNumbers)) {
      return;
    }
    const entries = this.read();
    if (entries.some((entry) => sameCard(entry.card, normalized))) {
      return;
    }

    // Prepend the new record before the stable descending sort so a save whose
    // time ties older records stays ahead of them and cannot be the entry the
    // cap drops.
    const newest: ReportHistoryEntry = { card: normalized, at };
    this.write(
      sortNewestFirst([newest, ...entries], (entry) => entry.at).slice(
        0,
        REPORT_HISTORY_LIMIT,
      ),
    );
  }

  /** Every retained record, newest injected time first. */
  list(): ReportHistoryEntry[] {
    return this.read();
  }

  /**
   * Remove the whole report history.
   *
   * Only this module's key is removed, so other stored state such as the
   * last-played history or a game's best times stays untouched.
   */
  clear(): void {
    try {
      this.storage.remove(REPORT_HISTORY_STORAGE_KEY);
    } catch {
      // Storage can be unavailable; clearing is best-effort.
    }
  }

  private read(): ReportHistoryEntry[] {
    let raw: string;
    try {
      raw = this.storage.getString(
        REPORT_HISTORY_STORAGE_KEY,
        ABSENT_STORED_VALUE,
      );
    } catch {
      return [];
    }
    if (raw === ABSENT_STORED_VALUE) {
      return [];
    }

    const decoded = decodeEntries(raw);
    if (decoded === null) {
      this.clear();
      return [];
    }
    return sortNewestFirst(decoded, (entry) => entry.at).slice(
      0,
      REPORT_HISTORY_LIMIT,
    );
  }

  private write(entries: readonly ReportHistoryEntry[]): void {
    try {
      this.storage.set(
        REPORT_HISTORY_STORAGE_KEY,
        encodeStoredEnvelope(REPORT_HISTORY_VERSION, entries),
      );
    } catch {
      // A full or unavailable store silently skips the write.
    }
  }
}

/**
 * Create a report history for a game, defaulting to browser storage.
 *
 * `clock` is the optional caller-injected time source; pass it when callers
 * want `append(card)` without an explicit `at`.
 */
export function createReportHistory(
  storage: StorageService = createBrowserStorage(),
  clock: ReportHistoryClock | null = null,
): ReportHistory {
  return new ReportHistory(storage, clock);
}
