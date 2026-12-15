/**
 * Tetris difficulty parameter table.
 *
 * The module is pure: it has no DOM, engine or view dependency and adds no
 * runtime dependency. It reuses the shared easy / normal / hard tier contract
 * and parser so callers cannot drift from the rest of the arcade.
 *
 * Only gravity changes between tiers. Board size and the lines needed to level
 * up stay identical to the existing defaults, and `normal` keeps the exact
 * values from `DEFAULT_TETRIS_CONFIG` so existing play feels unchanged.
 */

import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_TIERS,
  parseDifficulty,
} from '../../share/difficulty';

/** One of the shared easy / normal / hard difficulty tiers. */
export type TetrisDifficulty = (typeof DIFFICULTY_TIERS)[number];

/** The six Tetris configuration fields that differ or stay fixed by tier. */
export interface TetrisDifficultyConfig {
  readonly width: number;
  readonly height: number;
  readonly linesPerLevel: number;
  readonly initialGravityMs: number;
  readonly gravityStepMs: number;
  readonly minGravityMs: number;
}

/** Tier used when no valid difficulty is supplied. */
export const DEFAULT_TETRIS_DIFFICULTY: TetrisDifficulty = DEFAULT_DIFFICULTY;

/** Difficulty tiers ordered from easiest to hardest. */
export const TETRIS_DIFFICULTY_TIERS: readonly TetrisDifficulty[] =
  DIFFICULTY_TIERS;

/**
 * Frozen per-tier Tetris configuration parameters.
 *
 * `normal` matches the engine defaults field for field. Every tier keeps the
 * same width, height and linesPerLevel; only the gravity fields change.
 */
export const TETRIS_DIFFICULTY_CONFIGS: Readonly<
  Record<TetrisDifficulty, TetrisDifficultyConfig>
> = Object.freeze({
  easy: Object.freeze({
    width: 10,
    height: 20,
    linesPerLevel: 10,
    initialGravityMs: 1100,
    gravityStepMs: 60,
    minGravityMs: 100,
  }),
  normal: Object.freeze({
    width: 10,
    height: 20,
    linesPerLevel: 10,
    initialGravityMs: 800,
    gravityStepMs: 70,
    minGravityMs: 80,
  }),
  hard: Object.freeze({
    width: 10,
    height: 20,
    linesPerLevel: 10,
    initialGravityMs: 550,
    gravityStepMs: 80,
    minGravityMs: 60,
  }),
});

/**
 * Resolve the frozen Tetris parameters for one difficulty tier.
 *
 * Missing, unknown or otherwise invalid values fall back to `normal` through
 * the shared parser and never throw.
 */
export function tetrisConfigForDifficulty(
  difficulty: unknown,
): TetrisDifficultyConfig {
  return TETRIS_DIFFICULTY_CONFIGS[parseDifficulty(difficulty)];
}
