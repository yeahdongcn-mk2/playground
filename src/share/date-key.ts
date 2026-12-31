/**
 * Shared strict `YYYY-MM-DD` date-key contract.
 *
 * Three share modules (daily rounds, daily records and run saves) need the same
 * definition of a real calendar day: exactly four year digits, two month digits
 * and two day digits, with no clock, timezone, page or network dependency.
 * `Date.UTC` maps years 0000-0099 to 1900-1999, so a year below 100 is shifted
 * by 400 years and one 146097-day Gregorian cycle is subtracted again.
 * Rebuilding the instant and comparing the UTC components back rejects
 * normalising inputs such as `2026-02-30` or `2026-13-01`.
 */

const MS_PER_DAY = 86_400_000;

/** Whole days in one 400-year Gregorian cycle, used for years 0000-0099. */
const GREGORIAN_400_YEAR_DAYS = 146_097;

/** Exactly four digits for the year, two for the month and two for the day. */
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** One validated date key and its UTC calendar day number. */
export interface ParsedDateKey {
  /** The original, unmodified `YYYY-MM-DD` key. */
  readonly date: string;
  /** UTC days from 1970-01-01; 1970-01-01 is 0. */
  readonly dayNumber: number;
}

/**
 * Parse a strict `YYYY-MM-DD` date key into its day number.
 *
 * Years below 100 are shifted by the 400-year Gregorian cycle because
 * `Date.UTC` maps years 0000-0099 to 1900-1999, and the same 146097-day cycle
 * is subtracted from the day number. Rebuilding the instant and comparing the
 * UTC components rejects normalising inputs such as `2026-02-30` or
 * `2026-13-01`. Invalid input returns `null`; the function never throws.
 */
export function parseDateKey(value: unknown): ParsedDateKey | null {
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

  const dayNumber =
    Math.floor(utcMs / MS_PER_DAY) -
    (year < 100 ? GREGORIAN_400_YEAR_DAYS : 0);
  return { date: value, dayNumber };
}

/** True when `value` is a real calendar day in strict `YYYY-MM-DD` form. */
export function isCalendarDateKey(value: unknown): value is string {
  return parseDateKey(value) !== null;
}

/** Zero-pad one non-negative integer to at least `width` decimal digits. */
export function padDecimal(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/**
 * Join local calendar components as `YYYY-MM-DD` without validating them.
 *
 * Callers that must reject impossible dates parse the result with
 * {@link parseDateKey}; this helper only owns the shared zero-padding and
 * separator layout.
 */
export function formatDateKeyParts(
  year: number,
  month: number,
  day: number,
): string {
  return `${padDecimal(year, 4)}-${padDecimal(month, 2)}-${padDecimal(day, 2)}`;
}

/** Join local clock components as `HH:mm` with shared zero-padding. */
export function formatClockParts(hours: number, minutes: number): string {
  return `${padDecimal(hours, 2)}:${padDecimal(minutes, 2)}`;
}
