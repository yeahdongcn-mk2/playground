/**
 * Shared contract for the daily round ("每日一局").
 *
 * One local calendar day rotates through the six complete games in
 * {@link REPORT_SUMMARY_GAME_IDS} order. The rotation is anchored to the fixed
 * epoch {@link DAILY_EPOCH_DATE_KEY}: 1970-01-01 is day 0 and therefore starts
 * the rotation at snake; each following calendar day advances one game, and
 * the seventh day returns to the first. The day number is the UTC-midnight
 * difference between a date key's three calendar components and the epoch, so
 * a local daylight-saving change cannot add or drop a day.
 *
 * A date key is exactly `YYYY-MM-DD` in the caller's local calendar. The
 * module never reads a clock, randomness, storage, the page or the network:
 * every value is derived from the date key and game id supplied by the caller.
 * Invalid input returns a stable {@link DailyError} value instead of throwing.
 *
 * The seed for one `(date, game)` pair is a bijective uint32 mix of the pair's
 * ordinal `(dayNumber * 6 + gameIndex)`, so the same pair always keeps the
 * same seed while different dates or games keep different seeds.
 */

import type { ChallengeStartConfig } from './challenge-link';
import { REPORT_SUMMARY_GAME_IDS } from './report-summary';

/** The six games a daily round rotates through, in registry order. */
export const DAILY_GAME_IDS = REPORT_SUMMARY_GAME_IDS;

/** A game id a daily round may select. */
export type DailyGameId = (typeof DAILY_GAME_IDS)[number];

/** Number of games in one full daily rotation. */
export const DAILY_ROTATION_DAYS = DAILY_GAME_IDS.length;

/** Epoch date key: 1970-01-01 is day 0 and the start of the rotation. */
export const DAILY_EPOCH_DATE_KEY = '1970-01-01';

/** Fixed start configuration shared by every daily round. */
export const DAILY_START_CONFIG: ChallengeStartConfig = Object.freeze({
  difficulty: 'normal',
});

/** Why a daily-round helper rejected its input. */
export type DailyErrorCode =
  | 'invalid-date'
  | 'unknown-game'
  | 'game-mismatch';

/** A stable rejection value; helpers return it instead of throwing. */
export interface DailyError {
  readonly ok: false;
  readonly code: DailyErrorCode;
  readonly message: string;
}

/** Returned for every date that is not a real `YYYY-MM-DD` calendar day. */
export const DAILY_INVALID_DATE: DailyError = Object.freeze({
  ok: false,
  code: 'invalid-date',
  message: '日期必须是本机 YYYY-MM-DD 的合法自然日',
});

/** Returned when a game id is not one of the six daily games. */
export const DAILY_UNKNOWN_GAME: DailyError = Object.freeze({
  ok: false,
  code: 'unknown-game',
  message: '游戏不在每日一局的六款游戏中',
});

/** Returned when an expected game id differs from the date's own rotation. */
export const DAILY_GAME_MISMATCH: DailyError = Object.freeze({
  ok: false,
  code: 'game-mismatch',
  message: '日期对应的游戏与请求的游戏不一致',
});

/** One fully resolved daily round. */
export interface DailyPlan {
  readonly ok: true;
  /** The original `YYYY-MM-DD` date key. */
  readonly date: string;
  /** The game this date rotates to. */
  readonly gameId: DailyGameId;
  /** Deterministic uint32 seed for this `(date, game)` pair. */
  readonly seed: number;
  /** Fixed `{ difficulty: 'normal' }` start configuration. */
  readonly config: ChallengeStartConfig;
}

const MS_PER_DAY = 86_400_000;

/** Whole days in one 400-year Gregorian cycle, used for years 0000-0099. */
const GREGORIAN_400_YEAR_DAYS = 146_097;

/** Exactly four digits for the year, two for the month and two for the day. */
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

interface ParsedDateKey {
  readonly date: string;
  readonly dayNumber: number;
}

/** True when `value` is a stable daily-round error. */
export function isDailyError(value: unknown): value is DailyError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'ok' in value &&
    (value as { readonly ok?: unknown }).ok === false
  );
}

/** True when `value` is one of the six daily games. */
export function isDailyGameId(value: unknown): value is DailyGameId {
  return (
    typeof value === 'string' &&
    (DAILY_GAME_IDS as readonly string[]).includes(value)
  );
}

/**
 * Parse a strict `YYYY-MM-DD` date key into its day number.
 *
 * `Date.UTC` maps years 0000-0099 to 1900-1999, so a year below 100 is shifted
 * by 400 years and the same 146097-day cycle is subtracted from the result.
 * Rebuilding the instant and comparing the UTC components back rejects
 * normalising inputs such as 2026-02-30 or 2026-13-01.
 */
function parseDateKey(value: unknown): ParsedDateKey | null {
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

/** Non-negative rotation index for any day number, including pre-epoch days. */
function rotationIndex(dayNumber: number): number {
  return (
    ((dayNumber % DAILY_ROTATION_DAYS) + DAILY_ROTATION_DAYS) %
    DAILY_ROTATION_DAYS
  );
}

/**
 * Mix one uint32 ordinal into a well-distributed uint32 seed.
 *
 * Each step is a bijection on uint32: an odd multiplication and a right-shift
 * XOR both have an inverse. Distinct `(day, game)` ordinals therefore keep
 * distinct seeds.
 */
function mixSeed(ordinal: number): number {
  let hash = ordinal >>> 0;
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/** Seed for one day number and rotation index. */
function seedFor(dayNumber: number, gameIndex: number): number {
  return mixSeed(dayNumber * DAILY_ROTATION_DAYS + gameIndex);
}

/**
 * Format one caller-supplied instant as the local `YYYY-MM-DD` date key.
 *
 * The local calendar fields are read from the supplied {@link Date}; the
 * module itself never asks for the current time. An invalid `Date`, or one
 * whose local year falls outside 0000-9999, returns
 * {@link DAILY_INVALID_DATE}, so every emitted key is a `YYYY-MM-DD` value this
 * module's parser accepts.
 */
export function formatDailyDateKey(date: Date): string | DailyError {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    return DAILY_INVALID_DATE;
  }
  const yearNumber = date.getFullYear();
  if (yearNumber < 0 || yearNumber > 9999) {
    return DAILY_INVALID_DATE;
  }
  const year = String(yearNumber).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Game this date rotates to, or {@link DAILY_INVALID_DATE}.
 *
 * The result is derived only from the date key, so two calls for the same date
 * always return the same game.
 */
export function dailyGameId(date: string): DailyGameId | DailyError {
  const parsed = parseDateKey(date);
  if (parsed === null) {
    return DAILY_INVALID_DATE;
  }
  const gameId = DAILY_GAME_IDS[rotationIndex(parsed.dayNumber)];
  return gameId ?? DAILY_INVALID_DATE;
}

/**
 * Deterministic uint32 seed for one `(date, game)` pair.
 *
 * The same pair always returns the same seed; a different date or a different
 * game returns a different seed. Unknown games and invalid dates return a
 * stable error value instead of throwing.
 */
export function dailySeed(
  date: string,
  gameId: DailyGameId,
): number | DailyError {
  const parsed = parseDateKey(date);
  if (parsed === null) {
    return DAILY_INVALID_DATE;
  }
  if (!isDailyGameId(gameId)) {
    return DAILY_UNKNOWN_GAME;
  }
  return seedFor(parsed.dayNumber, DAILY_GAME_IDS.indexOf(gameId));
}

/**
 * Resolve one date into its game, seed and fixed start configuration.
 *
 * When `expectedGameId` is supplied, a date whose rotation picks another game
 * returns {@link DAILY_GAME_MISMATCH} so callers can validate a URL's
 * `?daily=<date>` and game pair in one step.
 */
export function dailyPlanFor(
  date: string,
  expectedGameId?: DailyGameId,
): DailyPlan | DailyError {
  const parsed = parseDateKey(date);
  if (parsed === null) {
    return DAILY_INVALID_DATE;
  }

  const gameIndex = rotationIndex(parsed.dayNumber);
  const gameId = DAILY_GAME_IDS[gameIndex];
  if (gameId === undefined) {
    return DAILY_INVALID_DATE;
  }

  if (expectedGameId !== undefined) {
    if (!isDailyGameId(expectedGameId)) {
      return DAILY_UNKNOWN_GAME;
    }
    if (expectedGameId !== gameId) {
      return DAILY_GAME_MISMATCH;
    }
  }

  return {
    ok: true,
    date: parsed.date,
    gameId,
    seed: seedFor(parsed.dayNumber, gameIndex),
    config: DAILY_START_CONFIG,
  };
}
