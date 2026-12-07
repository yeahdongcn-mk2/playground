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
 * The only runtime import is `core/storage`; `DailyGameId` and `ReportCard` are
 * type-only imports. The six daily game ids are repeated in
 * {@link DAILY_GAME_IDS} and the report-card game ids in
 * {@link REPORT_CARD_GAME_IDS} because importing those values would add a
 * runtime dependency the guard forbids; the unit tests pin both copies to the
 * real lists.
 */

import { createBrowserStorage, type StorageService } from '../core/storage';
import type { DailyGameId } from './daily';
import type { ReportCard } from './report-card';

/** Namespaced key that holds the whole daily record list. */
export const DAILY_RECORD_STORAGE_KEY = 'daily.history';

/** Schema version written to and accepted from storage. */
export const DAILY_RECORD_VERSION = 1;

/** Maximum number of days kept; adding beyond this drops the oldest. */
export const DAILY_RECORD_LIMIT = 180;

const MS_PER_DAY = 86_400_000;

/** Whole days in one 400-year Gregorian cycle, used for years 0000-0099. */
const GREGORIAN_400_YEAR_DAYS = 146_097;

/** Exactly four digits for the year, two for the month and two for the day. */
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Non-JSON sentinel so a stored empty string is treated as corrupt, not absent. */
const ABSENT_VALUE = '\u0000absent';

/** The six games a daily round rotates through, in registry order. */
const DAILY_GAME_IDS: readonly DailyGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];

/**
 * Every game id a normalised report card can carry, including the placeholder.
 *
 * `share/report-card.ts` owns the real list, but importing it as a value would
 * add a second runtime dependency; the unit tests pin this copy in both
 * directions, so a new card game id cannot silently become unreadable here and
 * a dropped one cannot stay accepted.
 */
const REPORT_CARD_GAME_IDS: readonly ReportCard['gameId'][] = [
  '2048',
  'blank',
  'breakout',
  'minesweeper',
  'snake',
  'tetris',
  'zhen-sha',
  'unknown',
];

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

interface StoredDailyRecords {
  readonly version: typeof DAILY_RECORD_VERSION;
  readonly entries: readonly DailyRecordEntry[];
}

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** True when a number array has no holes; `JSON.stringify` would write nulls. */
function hasDenseNumbers(values: readonly number[]): boolean {
  for (let index = 0; index < values.length; index += 1) {
    if (!Object.hasOwn(values, index)) {
      return false;
    }
  }
  return true;
}

/**
 * Parse a strict `YYYY-MM-DD` date key into its day number.
 *
 * `Date.UTC` maps years 0000-0099 to 1900-1999, so a year below 100 is shifted
 * by 400 years and the same 146097-day cycle is subtracted again. Rebuilding
 * the instant and comparing the UTC components rejects normalising inputs such
 * as 2026-02-30 or 2026-13-01. The result is a calendar ordinal, so stepping
 * one day is timezone- and daylight-saving-independent.
 */
function parseDayNumber(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = DATE_KEY_PATTERN.exec(value);
  if (match === null) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcYear = year < 100 ? year + 400 : year;
  const utcMs = Date.UTC(utcYear, month - 1, day);
  const probe = new Date(utcMs);
  if (
    probe.getUTCFullYear() !== utcYear ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return (
    Math.floor(utcMs / MS_PER_DAY) -
    (year < 100 ? GREGORIAN_400_YEAR_DAYS : 0)
  );
}

/** True when `value` is one of the six daily games. */
function isDailyGameIdValue(value: unknown): value is DailyGameId {
  return (
    typeof value === 'string' &&
    (DAILY_GAME_IDS as readonly string[]).includes(value)
  );
}

/** True when `value` is a game id the report-card contract accepts. */
function isReportCardGameIdValue(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    REPORT_CARD_GAME_IDS.some((gameId) => gameId === value)
  );
}

/**
 * Check that a stored card still satisfies the shared report-card shape.
 *
 * This is a structural check only: the module keeps its runtime imports to
 * `core/storage`, so it cannot call the report-card validators. The game id is
 * checked against the pinned {@link REPORT_CARD_GAME_IDS} list rather than only
 * for being a non-empty string, so a hand-edited payload with an unknown id is
 * treated as corrupt record data, which discards the whole stored list.
 */
function isReportCardValue(value: unknown): value is ReportCard {
  if (!isPlainObject(value)) {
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
    isFiniteNonNegative(value.primaryNumber) &&
    secondaryNumbers.every((number) => isFiniteNonNegative(number)) &&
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
function sortNewestFirst(
  entries: readonly DailyRecordEntry[],
): DailyRecordEntry[] {
  return [...entries].sort((left, right) => right.date.localeCompare(left.date));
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
function decodeEntries(raw: string): DailyRecordEntry[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed) || parsed.version !== DAILY_RECORD_VERSION) {
    return null;
  }
  const rawEntries = parsed.entries;
  if (!Array.isArray(rawEntries)) {
    return null;
  }

  const seenDates = new Set<string>();
  const entries: DailyRecordEntry[] = [];
  for (const rawEntry of rawEntries as readonly unknown[]) {
    if (!isPlainObject(rawEntry)) {
      return null;
    }
    const date = rawEntry.date;
    if (typeof date !== 'string' || parseDayNumber(date) === null) {
      return null;
    }
    const game = rawEntry.game;
    if (!isDailyGameIdValue(game)) {
      return null;
    }
    const card = rawEntry.card;
    if (!isReportCardValue(card)) {
      return null;
    }
    if (seenDates.has(date)) {
      continue;
    }
    seenDates.add(date);
    entries.push({ date, game, card: snapshotCard(card) });
  }
  return entries;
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
    if (parseDayNumber(date) === null) {
      return false;
    }
    if (!isDailyGameIdValue(game)) {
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
      sortNewestFirst([entry, ...entries]).slice(0, DAILY_RECORD_LIMIT),
    );
    return true;
  }

  /** The record saved for one date, or `null` when that day has none. */
  find(date: string): DailyRecordEntry | null {
    if (parseDayNumber(date) === null) {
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
    const todayNumber = parseDayNumber(today);
    if (todayNumber === null) {
      return 0;
    }

    const days = new Set<number>();
    for (const entry of this.read()) {
      const dayNumber = parseDayNumber(entry.date);
      if (dayNumber !== null && dayNumber <= todayNumber) {
        days.add(dayNumber);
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
      raw = this.storage.getString(DAILY_RECORD_STORAGE_KEY, ABSENT_VALUE);
    } catch {
      return [];
    }
    if (raw === ABSENT_VALUE) {
      return [];
    }

    const decoded = decodeEntries(raw);
    if (decoded === null) {
      this.clear();
      return [];
    }
    return sortNewestFirst(decoded).slice(0, DAILY_RECORD_LIMIT);
  }

  private write(entries: readonly DailyRecordEntry[]): void {
    const payload: StoredDailyRecords = {
      version: DAILY_RECORD_VERSION,
      entries,
    };
    try {
      this.storage.set(DAILY_RECORD_STORAGE_KEY, JSON.stringify(payload));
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
