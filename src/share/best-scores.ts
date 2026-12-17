/**
 * Shared per-difficulty best-score contract for the four local games.
 *
 * Snake, Tetris, 2048 and Breakout keep one high score per difficulty tier.
 * New scores live under `<gameId>.best.<difficulty>` inside the `StorageService`
 * namespace (`playground:v1:`), alongside the existing `<gameId>.difficulty`
 * keys. Snake and 2048 also have legacy single high-score keys that belong to
 * the normal tier; reading the normal tier takes the larger of the new key and
 * the legacy key, while easy and hard never consult a legacy key.
 *
 * The module is pure: it imports only the storage type and the shared tier
 * constants, reads no clock, randomness, engine or DOM, and never throws for
 * invalid inputs or unavailable storage. Stored values are valid only when
 * they are canonical non-negative safe integers; every other value falls back
 * to `0`.
 */

import type { StorageService } from '../core/storage';
import { DIFFICULTY_TIERS } from './difficulty';

/** The four games that keep one local high score per difficulty tier. */
export const BEST_SCORE_GAME_IDS = Object.freeze([
  'snake',
  'tetris',
  '2048',
  'breakout',
] as const);

/** A game id that owns per-difficulty best-score keys. */
export type BestScoreGameId = (typeof BEST_SCORE_GAME_IDS)[number];

/** One of the shared difficulty tiers, ordered from easy to hard. */
export type BestScoreDifficulty = (typeof DIFFICULTY_TIERS)[number];

/** A game id that still has a legacy single high-score key. */
export type LegacyBestScoreGameId = 'snake' | '2048';

/**
 * Legacy single high-score keys migrated into the normal tier.
 *
 * Snake and 2048 used these un-tiered keys before per-difficulty scores
 * existed. Tetris and Breakout have no legacy key. The mapping is frozen and
 * read-only; it is never written.
 */
export const LEGACY_BEST_SCORE_KEYS: Readonly<
  Partial<Record<BestScoreGameId, string>>
> = Object.freeze({
  snake: 'snake.highscore',
  '2048': '2048.best',
});

/** The three stored best scores for one game. */
export interface BestScoreTiers {
  readonly easy: number;
  readonly normal: number;
  readonly hard: number;
}

const GAME_IDS: readonly string[] = BEST_SCORE_GAME_IDS;
const DIFFICULTY_VALUES: readonly string[] = DIFFICULTY_TIERS;
const NON_NEGATIVE_INTEGER = /^(?:0|[1-9]\d*)$/;

function isBestScoreGameId(value: unknown): value is BestScoreGameId {
  return typeof value === 'string' && GAME_IDS.includes(value);
}

function isBestScoreDifficulty(value: unknown): value is BestScoreDifficulty {
  return typeof value === 'string' && DIFFICULTY_VALUES.includes(value);
}

/**
 * Parse one stored raw score.
 *
 * Only canonical decimal non-negative integers (`"0"` or `[1-9]` followed by
 * digits) that convert to a safe integer are accepted. Empty strings, leading
 * zeros, whitespace, signs, fractions, exponents, non-finite values, negative
 * numbers and unsafe integers all return `null`.
 */
function parseStoredScore(raw: unknown): number | null {
  if (typeof raw !== 'string' || !NON_NEGATIVE_INTEGER.test(raw)) {
    return null;
  }
  const score = Number(raw);
  return Number.isSafeInteger(score) && score >= 0 ? score : null;
}

/** Read and parse one key without throwing when storage is unavailable. */
function readStoredScore(storage: StorageService, key: string): number | null {
  try {
    return parseStoredScore(storage.getString(key, ''));
  } catch {
    return null;
  }
}

/**
 * Return the un-namespaced storage key for one game and difficulty tier.
 *
 * Through `StorageService` the key lands at
 * `playground:v1:<gameId>.best.<difficulty>`.
 */
export function bestScoreStorageKey(
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
): string {
  return `${gameId}.best.${difficulty}`;
}

/**
 * Read one game's best score for one difficulty tier.
 *
 * An invalid game id or difficulty, a missing key, an unreadable storage and
 * every invalid stored value resolve to `0`. The normal tier also reads the
 * game's legacy single high-score key when the game has one and returns the
 * larger of the two valid values; easy and hard never read a legacy key.
 */
export function readBestScore(
  storage: StorageService,
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
): number {
  if (!isBestScoreGameId(gameId) || !isBestScoreDifficulty(difficulty)) {
    return 0;
  }
  const newKey = bestScoreStorageKey(gameId, difficulty);
  const current = readStoredScore(storage, newKey) ?? 0;
  if (difficulty !== 'normal') {
    return current;
  }
  const legacyKey = LEGACY_BEST_SCORE_KEYS[gameId];
  if (legacyKey === undefined) {
    return current;
  }
  const legacy = readStoredScore(storage, legacyKey) ?? 0;
  return Math.max(current, legacy);
}

/**
 * Read all three difficulty-tier best scores for one game.
 *
 * Returns `{ easy, normal, hard }` of non-negative integers. An invalid game id
 * or unreadable storage resolves to zeros without throwing.
 */
export function readBestScores(
  storage: StorageService,
  gameId: BestScoreGameId,
): BestScoreTiers {
  return {
    easy: readBestScore(storage, gameId, 'easy'),
    normal: readBestScore(storage, gameId, 'normal'),
    hard: readBestScore(storage, gameId, 'hard'),
  };
}

/**
 * Record a new best score for one game and difficulty tier.
 *
 * Writes only when `score` is a finite non-negative safe integer and strictly
 * greater than the tier's current best score (including the legacy fallback for
 * the normal tier). On success only the current game and tier's new key is
 * written; the legacy key and every other key stay untouched. Storage errors
 * and unavailable storage are silent and return `false`. A successful write is
 * verified by reading the new key back, because `StorageService.set` swallows
 * write failures.
 */
export function recordBestScore(
  storage: StorageService,
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
  score: number,
): boolean {
  if (!isBestScoreGameId(gameId) || !isBestScoreDifficulty(difficulty)) {
    return false;
  }
  if (typeof score !== 'number' || !Number.isSafeInteger(score) || score < 0) {
    return false;
  }
  const current = readBestScore(storage, gameId, difficulty);
  if (score <= current) {
    return false;
  }
  const newKey = bestScoreStorageKey(gameId, difficulty);
  try {
    storage.set(newKey, score);
  } catch {
    return false;
  }
  return readStoredScore(storage, newKey) === score;
}
