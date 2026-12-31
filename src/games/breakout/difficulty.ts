/**
 * Breakout difficulty parameter table.
 *
 * The module is pure: it has no DOM, engine or view dependency and adds no
 * runtime dependency. It reuses the shared easy / normal / hard tier contract
 * and parser so callers cannot drift from the rest of the arcade.
 *
 * Only lives, paddle width and the ball speed curve change between tiers.
 * Every other configuration value, brick layout, scoring rule and generation
 * rule stays unchanged, and `normal` keeps the exact values from
 * `DEFAULT_BREAKOUT_CONFIG` so existing play feels unchanged.
 */

import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_TIERS,
  parseDifficulty,
} from '../../share/difficulty';

/** One of the shared easy / normal / hard difficulty tiers. */
export type BreakoutDifficulty = (typeof DIFFICULTY_TIERS)[number];

/** The five Breakout engine parameters that vary by difficulty tier. */
export interface BreakoutDifficultyConfig {
  readonly lives: number;
  readonly paddleWidth: number;
  readonly ballSpeed: number;
  readonly ballSpeedGain: number;
  readonly maxBallSpeed: number;
}

/** Tier used when no valid difficulty is supplied. */
export const DEFAULT_BREAKOUT_DIFFICULTY: BreakoutDifficulty =
  DEFAULT_DIFFICULTY;

/** Difficulty tiers ordered from easiest to hardest. */
export const BREAKOUT_DIFFICULTY_TIERS: readonly BreakoutDifficulty[] =
  DIFFICULTY_TIERS;

function tierConfig(
  lives: number,
  paddleWidth: number,
  ballSpeed: number,
  ballSpeedGain: number,
  maxBallSpeed: number,
): BreakoutDifficultyConfig {
  return Object.freeze({
    lives,
    paddleWidth,
    ballSpeed,
    ballSpeedGain,
    maxBallSpeed,
  });
}

/**
 * Frozen per-tier Breakout difficulty parameters.
 *
 * `normal` matches the engine defaults field for field. Applying these
 * overrides on top of the default configuration changes nothing else.
 */
export const BREAKOUT_DIFFICULTY_CONFIGS: Readonly<
  Record<BreakoutDifficulty, BreakoutDifficultyConfig>
> = Object.freeze({
  easy: tierConfig(5, 128, 280, 30, 600),
  normal: tierConfig(3, 96, 320, 40, 680),
  hard: tierConfig(2, 72, 380, 50, 760),
});

/**
 * Resolve the frozen Breakout difficulty parameters for one tier.
 *
 * Missing, unknown or otherwise invalid values fall back to `normal` through
 * the shared parser and never throw.
 */
export function breakoutConfigForDifficulty(
  difficulty: unknown,
): BreakoutDifficultyConfig {
  return BREAKOUT_DIFFICULTY_CONFIGS[parseDifficulty(difficulty)];
}

/**
 * Overlay one tier's difficulty parameters on top of a base configuration.
 *
 * The base is left untouched; the returned object is a new frozen value with
 * every base field preserved except the five difficulty parameters.
 */
export function applyBreakoutDifficulty<T extends object>(
  baseConfig: T,
  difficulty: unknown,
): Readonly<T & BreakoutDifficultyConfig> {
  return Object.freeze({
    ...baseConfig,
    ...breakoutConfigForDifficulty(difficulty),
  });
}
