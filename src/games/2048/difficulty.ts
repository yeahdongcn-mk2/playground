/**
 * 2048 difficulty parameters.
 *
 * The module is pure: it has no DOM, engine or view dependency and adds no
 * runtime dependency. It reuses the shared easy / normal / hard tier contract
 * and parser so callers cannot drift from the rest of the arcade.
 *
 * The three tiers share the same 4x4 board, scoring and spawn-position rules;
 * only the chance that a spawned tile is a 4 and the number of tiles placed
 * when a round starts change. `normal` is defined from the engine defaults so
 * it stays item-for-item equal to the original tuning.
 */
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_TIERS,
  parseDifficulty,
} from '../../share/difficulty';
import {
  DEFAULT_FOUR_CHANCE,
  STARTING_TILES,
} from './engine';

/** One of the shared easy / normal / hard difficulty tiers. */
export type Game2048Difficulty = (typeof DIFFICULTY_TIERS)[number];

/** Tier used when no valid difficulty is supplied. */
export const DEFAULT_GAME_2048_DIFFICULTY: Game2048Difficulty =
  DEFAULT_DIFFICULTY;

/** Difficulty tiers ordered from easiest to hardest. */
export const GAME_2048_DIFFICULTY_TIERS: readonly Game2048Difficulty[] =
  DIFFICULTY_TIERS;

/** Engine tuning controlled by the selected difficulty tier. */
export interface Game2048DifficultyConfig {
  readonly fourChance: number;
  readonly initialTiles: number;
}

/** Parameter table for the three difficulty tiers, ordered easy to hard. */
export const DIFFICULTY_CONFIGS: Readonly<
  Record<Game2048Difficulty, Game2048DifficultyConfig>
> = Object.freeze({
  easy: Object.freeze({ fourChance: 0.05, initialTiles: 2 }),
  normal: Object.freeze({
    fourChance: DEFAULT_FOUR_CHANCE,
    initialTiles: STARTING_TILES,
  }),
  hard: Object.freeze({ fourChance: 0.2, initialTiles: 3 }),
});

/**
 * Resolve the frozen engine tuning for one difficulty tier.
 *
 * Missing, unknown or otherwise invalid values fall back to `normal` through
 * the shared parser and never throw.
 */
export function difficultyConfigFor(
  difficulty: unknown,
): Game2048DifficultyConfig {
  return DIFFICULTY_CONFIGS[parseDifficulty(difficulty)];
}
