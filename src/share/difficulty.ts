/**
 * Shared difficulty-tier contract and local preference memory.
 *
 * Snake, Tetris, 2048 and Breakout all use the same three tiers, ordered from
 * easy to hard: `easy`, `normal`, `hard`. The tier type is the challenge-link
 * contract's {@link ChallengeDifficulty}, so a locally remembered preference
 * can be passed to a game start configuration without translation.
 *
 * The module is pure: it has no DOM dependency, imports no game engine or view
 * and adds no runtime dependency. Type-only imports keep the tier union and the
 * storage interface out of the emitted JavaScript. Parsing never throws; every
 * missing or unrecognised value falls back to `normal`.
 */

import type { StorageService } from '../core/storage';
import type { ChallengeDifficulty } from './challenge-link';

/** Difficulty tiers ordered from the easiest to the hardest. */
export const DIFFICULTY_TIERS = [
  'easy',
  'normal',
  'hard',
] as const satisfies readonly ChallengeDifficulty[];

/** Chinese label shown for each tier in a selector. */
export const DIFFICULTY_LABELS: Readonly<Record<ChallengeDifficulty, string>> =
  Object.freeze({
    easy: '简单',
    normal: '普通',
    hard: '困难',
  });

/** Tier used when no valid preference is stored or supplied. */
export const DEFAULT_DIFFICULTY: ChallengeDifficulty = 'normal';

/** The four games that keep one local difficulty preference each. */
export const DIFFICULTY_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
] as const;

/** A game id that owns a local difficulty preference key. */
export type DifficultyGameId = (typeof DIFFICULTY_GAME_IDS)[number];

/** Suffix of every game-scoped difficulty key inside the storage namespace. */
export const DIFFICULTY_KEY_SUFFIX = '.difficulty';

/** Un-namespaced storage key for each game's local difficulty preference. */
export const DIFFICULTY_STORAGE_KEYS: Readonly<Record<DifficultyGameId, string>> =
  Object.freeze({
    snake: 'snake.difficulty',
    tetris: 'tetris.difficulty',
    '2048': '2048.difficulty',
    breakout: 'breakout.difficulty',
  });

/** Return the un-namespaced storage key for one game's difficulty preference. */
export function difficultyStorageKey(gameId: DifficultyGameId): string {
  return `${gameId}${DIFFICULTY_KEY_SUFFIX}`;
}

/**
 * Parse a stored or configured difficulty value.
 *
 * Only the three exact lowercase tier strings are accepted and returned
 * unchanged. Missing values, empty strings, unknown strings, different casing,
 * whitespace, numbers, objects and every other input fall back to `normal`
 * without throwing.
 */
export function parseDifficulty(value: unknown): ChallengeDifficulty {
  if (typeof value !== 'string') {
    return DEFAULT_DIFFICULTY;
  }
  const tiers: readonly string[] = DIFFICULTY_TIERS;
  return tiers.includes(value)
    ? (value as ChallengeDifficulty)
    : DEFAULT_DIFFICULTY;
}

/**
 * Read one game's local difficulty preference through `StorageService`.
 *
 * A missing key, an unreadable storage or a stored value outside the three
 * tiers resolves to `normal`. Only the requested game's key is read.
 */
export function readDifficulty(
  storage: StorageService,
  gameId: DifficultyGameId,
): ChallengeDifficulty {
  return parseDifficulty(
    storage.getString(DIFFICULTY_STORAGE_KEYS[gameId], DEFAULT_DIFFICULTY),
  );
}

/**
 * Persist one game's local difficulty preference through `StorageService`.
 *
 * An invalid runtime value is normalised to `normal` before writing, so the
 * stored value is always one of the three tiers. Only the requested game's key
 * is written; other keys are neither modified nor removed. Returns the tier
 * that was written.
 */
export function writeDifficulty(
  storage: StorageService,
  gameId: DifficultyGameId,
  difficulty: ChallengeDifficulty,
): ChallengeDifficulty {
  const tier = parseDifficulty(difficulty);
  storage.set(DIFFICULTY_STORAGE_KEYS[gameId], tier);
  return tier;
}
