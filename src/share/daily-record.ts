/**
 * Versioned local daily check-in records ("每日打卡").
 *
 * One calendar day's first finished daily round is frozen as one record:
 * `{ date, game, card }`. The whole list lives behind the single
 * `StorageService` key `daily.history` as
 * `{ version: 1, entries: [{ date, game, card }] }`, so #834 (writing a result
 * at game over) and #835 (reading today's result and the streak) share one
 * storage contract. The first write for a date wins: a later result for the
 * same day is ignored instead of overwriting or appending. At most
 * {@link DAILY_RECORD_LIMIT} days are kept and the oldest are dropped.
 *
 * The module never reads a clock, the page or the network: `add` takes the date
 * key and `streak` takes `today` from the caller, and browser storage arrives
 * through `core/storage`'s factory. Bad payloads (corrupt JSON, a non-1
 * version, an invalid field) fall back to an empty list and the key is removed,
 * and every public method stays quiet when storage is missing, full or
 * throwing.
 *
 * The runtime imports are the shared storage factory, pure validation helpers,
 * strict date-key parsing, the shared report-card game-id predicates and the
 * shared stored-envelope mechanics; `DailyGameId` stays a type-only import.
 * The six daily game ids and the report-card game ids are read from the shared
 * report-card contract instead of local list copies.
 */

import { createBrowserStorage, type StorageService } from '../core/storage';
import {
  hasDenseNumbers,
  isNonNegativeFinite,
  isRecord,
} from '../core/validation';
import { parseDateKey } from './date-key';
import type { DailyGameId } from './daily';
import {
  REPORT_CARD_UNKNOWN_GAME_ID,
  isReportCardKnownGameId,
  isReportSummaryGameId,
  type ReportCard,
} from './report-card';
import {
  ABSENT_STORED_VALUE,
  decodeStoredEntries,
  encodeStoredEnvelope,
  sortNewestFirst,
  uniqueBy,
} from './stored-entries';

/** Namespaced key that holds the whole daily record list. */
export const DAILY_RECORD_STORAGE_KEY = 'daily.history';

/** Schema version written to and accepted from storage. */
export const DAILY_RECORD_VERSION = 1;

/** Maximum number of days kept; adding beyond this drops the oldest. */
export const DAILY_RECORD_LIMIT = 180;

/** Maximum supporting numbers one report card may carry. */
const REPORT_CARD_MAX_SECONDARY_NUMBERS = 3;

/** The accepted accent colour shape: #rgb, #rrggbb or #rrggbbaa. */
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** One daily record: the local date key, its game and the first card saved. */
export interface DailyRecordEntry {
  readonly date: string;
  readonly game: DailyGameId;
  readonly card: ReportCard;
}

/** True when `value` is a game id the report-card contract accepts. */
function isReportCardGameIdValue(value: unknown): boolean {
  return (
    value === REPORT_CARD_UNKNOWN_GAME_ID || isReportCardKnownGameId(value)
  );
}

/**
 * Check that a stored card still satisfies the shared report-card shape.
 *
 * This is a structural check only, so it does not call the full report-card
 * validators. The game id is checked through the shared report-card predicate
 * rather than only for being a non-empty string, so a hand-edited payload with
 * an unknown id is treated as corrupt record data, which discards the whole
 * stored list.
 */
function isReportCardValue(value: unknown): value is ReportCard {
  if (!isRecord(value)) {
    return false;
  }
  const secondaryNumbers = value.secondaryNumbers;
  if (!Array.isArray(secondaryNumbers)) {
    return false;
  }
  if (
    secondaryNumbers.length > REPORT_CARD_MAX_SECONDARY_NUMBERS ||
    !hasDenseNumbers(secondaryNumbers)
  ) {
    return false;
  }

  return (
    isReportCardGameIdValue(value.gameId) &&
    typeof value.gameTitle === 'string' &&
    value.gameTitle.trim().length > 0 &&
    (value.result === 'won' ||
      value.result === 'lost' ||
      value.result === 'ended') &&
    isNonNegativeFinite(value.primaryNumber) &&
    secondaryNumbers.every((number) => isNonNegativeFinite(number)) &&
    typeof value.timeLabel === 'string' &&
    value.timeLabel.trim().length > 0 &&
    typeof value.accent === 'string' &&
    HEX_COLOR.test(value.accent)
  );
}

/** Copy exactly the report-card fields so stray keys never reach storage. */
function snapshotCard(card: ReportCard): ReportCard {
  return {
    gameId: card.gameId,
    gameTitle: card.gameTitle,
    result: card.result,
    primaryNumber: card.primaryNumber,
    secondaryNumbers: [...card.secondaryNumbers],
    timeLabel: card.timeLabel,
    accent: card.accent,
  };
}

/** Date keys are canonical `YYYY-MM-DD`, so plain string order is date order. */
function sortDailyRecords(
  entries: readonly DailyRecordEntry[],
): DailyRecordEntry[] {
  return sortNewestFirst(entries, (entry) => entry.date);
}

/**
 * Parse and validate one raw storage value.
 *
 * Returns `null` for any payload the module did not write: unknown versions,
 * corrupt JSON, a non-array `entries`, an invalid date or game, or a card that
 * fails the report-card shape. The reader treats `null` as corrupt data and
 * removes the key instead of partially trusting it. If a hand-edited payload
 * repeats a date, the first entry for that date is kept so the list stays
 * unique.
 */
function decodeEntry(rawEntry: unknown): DailyRecordEntry | null {
  if (!isRecord(rawEntry)) {
    return null;
  }
  const parsedDate = parseDateKey(rawEntry.date);
  if (parsedDate === null) {
    return null;
  }
  const game = rawEntry.game;
  if (!isReportSummaryGameId(game)) {
    return null;
  }
  const card = rawEntry.card;
  if (!isReportCardValue(card)) {
    return null;
  }
  return { date: parsedDate.date, game, card: snapshotCard(card) };
}

function decodeEntries(raw: string): DailyRecordEntry[] | null {
  const entries = decodeStoredEntries(
    raw,
    DAILY_RECORD_VERSION,
    decodeEntry,
  );
  return entries === null ? null : uniqueBy(entries, (entry) => entry.date);
}

/**
 * Local, versioned daily check-in records backed by one `StorageService` key.
 *
 * Every method is safe when storage is missing, full or throwing: reads fall
 * back to an empty list, writes are skipped and clearing is best-effort, so a
 * finished daily round never breaks the game because its record cannot be
 * saved.
 */
export class DailyRecords {
  private readonly storage: StorageService;

  constructor(storage: StorageService) {
    this.storage = storage;
  }

  /**
   * Save one day's first result and keep only the newest
   * {@link DAILY_RECORD_LIMIT} days.
   *
   * `date` is the caller-supplied local `YYYY-MM-DD` key. The first accepted
   * write for a date wins; a later call for the same date is ignored and leaves
   * the stored card untouched, so replaying or refreshing never changes the
   * day's result. An invalid date, an unknown game or an unusable card is
   * ignored. Returns true when the date was newly accepted.
   */
  add(date: string, game: DailyGameId, card: ReportCard): boolean {
    if (parseDateKey(date) === null) {
      return false;
    }
    if (!isReportSummaryGameId(game)) {
      return false;
    }
    if (!isReportCardValue(card)) {
      return false;
    }

    const entries = this.read();
    if (entries.some((entry) => entry.date === date)) {
      return false;
    }

    const entry: DailyRecordEntry = {
      date,
      game,
      card: snapshotCard(card),
    };
    this.write(
      sortDailyRecords([entry, ...entries]).slice(0, DAILY_RECORD_LIMIT),
    );
    return true;
  }

  /** The record saved for one date, or `null` when that day has none. */
  find(date: string): DailyRecordEntry | null {
    if (parseDateKey(date) === null) {
      return null;
    }
    return this.read().find((entry) => entry.date === date) ?? null;
  }

  /** Every retained record, newest date first. */
  list(): DailyRecordEntry[] {
    return this.read();
  }

  /**
   * Count the consecutive days ending at `today`.
   *
   * When `today` has a record the count starts there; otherwise it starts
   * yesterday, so a run is not lost before the day is played. A missing day
   * stops the count, and records after `today` never count. An invalid `today`
   * returns 0 instead of throwing.
   */
  streak(today: string): number {
    const parsedToday = parseDateKey(today);
    if (parsedToday === null) {
      return 0;
    }
    const todayNumber = parsedToday.dayNumber;

    const days = new Set<number>();
    for (const entry of this.read()) {
      const parsedEntry = parseDateKey(entry.date);
      if (parsedEntry !== null && parsedEntry.dayNumber <= todayNumber) {
        days.add(parsedEntry.dayNumber);
      }
    }

    let cursor = days.has(todayNumber) ? todayNumber : todayNumber - 1;
    let count = 0;
    while (days.has(cursor)) {
      count += 1;
      cursor -= 1;
    }
    return count;
  }

  /**
   * Remove the whole daily record list.
   *
   * Only this module's key is removed, so other stored state such as the report
   * history or a game's best score stays untouched.
   */
  clear(): void {
    try {
      this.storage.remove(DAILY_RECORD_STORAGE_KEY);
    } catch {
      // Storage can be unavailable; clearing is best-effort.
    }
  }

  private read(): DailyRecordEntry[] {
    let raw: string;
    try {
      raw = this.storage.getString(
        DAILY_RECORD_STORAGE_KEY,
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
    return sortDailyRecords(decoded).slice(0, DAILY_RECORD_LIMIT);
  }

  private write(entries: readonly DailyRecordEntry[]): void {
    try {
      this.storage.set(
        DAILY_RECORD_STORAGE_KEY,
        encodeStoredEnvelope(DAILY_RECORD_VERSION, entries),
      );
    } catch {
      // A full or unavailable store silently skips the write.
    }
  }
}

/** Create a daily record list, defaulting to browser storage. */
export function createDailyRecords(
  storage: StorageService = createBrowserStorage(),
): DailyRecords {
  return new DailyRecords(storage);
}
