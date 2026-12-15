/**
 * 2048 difficulty parameters.
 *
 * The three tiers share the same 4x4 board, scoring and spawn-position rules;
 * only the chance that a spawned tile is a 4 and the number of tiles placed
 * when a round starts change. `normal` is defined from the engine defaults so
 * it stays item-for-item equal to the original tuning.
 */
import type { ChallengeDifficulty } from '../../share/challenge-link';
import {
  DEFAULT_FOUR_CHANCE,
  STARTING_TILES,
} from './engine';

/** Engine tuning controlled by the selected difficulty tier. */
export interface Game2048DifficultyConfig {
  readonly fourChance: number;
  readonly initialTiles: number;
}

/** Parameter table for the three difficulty tiers, ordered easy to hard. */
export const DIFFICULTY_CONFIGS: Readonly<
  Record<ChallengeDifficulty, Game2048DifficultyConfig>
> = Object.freeze({
  easy: Object.freeze({ fourChance: 0.05, initialTiles: 2 }),
  normal: Object.freeze({
    fourChance: DEFAULT_FOUR_CHANCE,
    initialTiles: STARTING_TILES,
  }),
  hard: Object.freeze({ fourChance: 0.2, initialTiles: 3 }),
});

/** Return the immutable engine tuning for one difficulty tier. */
export function difficultyConfigFor(
  difficulty: ChallengeDifficulty,
): Game2048DifficultyConfig {
  return DIFFICULTY_CONFIGS[difficulty];
}
