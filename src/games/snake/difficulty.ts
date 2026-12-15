/**
 * Snake difficulty tiers.
 *
 * Pure data: each tier only changes the engine's pacing parameters. The board
 * size, starting length and score per food stay identical across all three
 * tiers, and `normal` reuses {@link DEFAULT_SNAKE_CONFIG} directly so the
 * default feel cannot drift from the engine's documented default.
 */

import type { ChallengeDifficulty } from '../../share/challenge-link';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_TIERS,
  parseDifficulty,
} from '../../share/difficulty';
import { DEFAULT_SNAKE_CONFIG, type SnakeConfig } from './engine';

/** Difficulty tier accepted by the Snakes engine and shared with challenge links. */
export type SnakeDifficulty = ChallengeDifficulty;

/** The three tiers in selector order, from easiest to hardest. */
export const SNAKE_DIFFICULTIES = DIFFICULTY_TIERS;

/** Tier used when no valid preference or start configuration is available. */
export const DEFAULT_SNAKE_DIFFICULTY: SnakeDifficulty = DEFAULT_DIFFICULTY;

const EASY_CONFIG: Readonly<SnakeConfig> = Object.freeze({
  ...DEFAULT_SNAKE_CONFIG,
  initialStepMs: 190,
  minStepMs: 95,
  speedUpMs: 5,
});

const HARD_CONFIG: Readonly<SnakeConfig> = Object.freeze({
  ...DEFAULT_SNAKE_CONFIG,
  initialStepMs: 115,
  minStepMs: 55,
  speedUpMs: 7,
});

/**
 * Complete engine configuration for each tier.
 *
 * `normal` is the exact same object as `DEFAULT_SNAKE_CONFIG`, so its values
 * are the engine defaults rather than a copy that could drift over time.
 */
export const SNAKE_DIFFICULTY_CONFIGS: Readonly<
  Record<SnakeDifficulty, Readonly<SnakeConfig>>
> = Object.freeze({
  easy: EASY_CONFIG,
  normal: DEFAULT_SNAKE_CONFIG,
  hard: HARD_CONFIG,
});

/** Look up one tier's engine configuration; unknown input falls back to normal. */
export function snakeConfigForDifficulty(
  difficulty: unknown,
): Readonly<SnakeConfig> {
  return SNAKE_DIFFICULTY_CONFIGS[parseDifficulty(difficulty)];
}
