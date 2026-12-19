/**
 * Resumable run-state contract for Snake.
 *
 * The shared `run-save` module owns the storage envelope (`mode`, `daily`,
 * `savedAt`) and mode/day matching. This module owns only the game state
 * stored in that envelope: the difficulty tier, the round's opening seed, the
 * complete `SnakeEngine.snapshot()` and the scene's elapsed tick timing from
 * `SnakeScene.readTiming()`.
 *
 * `parseSnakeRunState` is the validator meant for
 * `readRunSave(storage, 'snake', parseSnakeRunState, expected)`. It performs no
 * storage I/O and no mode/day matching. It returns a clean defensive copy only
 * for a resumable unfinished round (engine status `running` or `paused`), and
 * `null` for malformed data or any other status.
 */

import {
  SNAKE_DIFFICULTIES,
  SNAKE_DIFFICULTY_CONFIGS,
  type SnakeDifficulty,
} from './difficulty';
import {
  SnakeEngine,
  type SnakeEngineSnapshot,
} from './engine';
import type { SnakeScene, SnakeSceneTiming } from './scene';

/** Complete unfinished-round state stored under `snake.run`. */
export interface SnakeRunState {
  readonly difficulty: SnakeDifficulty;
  /** Opening seed of the round, kept for restart and settlement metadata. */
  readonly roundSeed: number;
  /** Complete engine snapshot, including turn queue and RNG progress. */
  readonly engine: SnakeEngineSnapshot;
  /** Elapsed tick timing from `SnakeScene.readTiming()`. */
  readonly timing: SnakeSceneTiming;
}

/** Fresh engine and metadata restored from a validated run state. */
export interface SnakeRunRestore {
  readonly engine: SnakeEngine;
  readonly difficulty: SnakeDifficulty;
  readonly roundSeed: number;
  readonly timing: SnakeSceneTiming;
}

const MAX_RUN_SEED = 0xffff_ffff;

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function isSnakeDifficulty(value: unknown): value is SnakeDifficulty {
  return (
    typeof value === 'string' &&
    (SNAKE_DIFFICULTIES as readonly string[]).includes(value)
  );
}

function isUint32(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_RUN_SEED
  );
}

function parseTiming(value: unknown): SnakeSceneTiming | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const accumulator = value.accumulator;
  if (
    typeof accumulator !== 'number' ||
    !Number.isFinite(accumulator) ||
    accumulator < 0
  ) {
    return null;
  }
  return { accumulator };
}

function configMatchesDifficulty(
  config: SnakeEngineSnapshot['config'],
  difficulty: SnakeDifficulty,
): boolean {
  const expected = SNAKE_DIFFICULTY_CONFIGS[difficulty];
  return (
    config.width === expected.width &&
    config.height === expected.height &&
    config.initialLength === expected.initialLength &&
    config.initialStepMs === expected.initialStepMs &&
    config.minStepMs === expected.minStepMs &&
    config.speedUpMs === expected.speedUpMs &&
    config.scorePerFood === expected.scorePerFood
  );
}

/**
 * Capture the current unfinished round from a live engine and scene.
 *
 * The result is plain JSON data. `SnakeEngine.snapshot()` rejects engines
 * whose RNG cannot expose deterministic progress.
 */
export function captureSnakeRunState(
  engine: SnakeEngine,
  scene: Pick<SnakeScene, 'readTiming'>,
  difficulty: SnakeDifficulty,
  roundSeed: number,
): SnakeRunState {
  return {
    difficulty,
    roundSeed,
    engine: engine.snapshot(),
    timing: scene.readTiming(),
  };
}

/**
 * Validate untrusted `snake.run` state and return a normalized clean copy, or
 * `null` when the state is not a resumable unfinished round.
 *
 * Only `running` and `paused` engine snapshots are accepted. Missing or
 * malformed fields, an unknown difficulty tier, a non-uint32 seed, bad scene
 * timing, a corrupt engine snapshot, a non-uint32/missing RNG state, a config
 * that does not match the stored difficulty tier, `ready`, `gameover` and `won`
 * all return `null`. The input is never mutated.
 */
export function parseSnakeRunState(value: unknown): SnakeRunState | null {
  if (!isPlainObject(value)) {
    return null;
  }

  const difficulty = value.difficulty;
  if (!isSnakeDifficulty(difficulty)) {
    return null;
  }
  const roundSeed = value.roundSeed;
  if (!isUint32(roundSeed)) {
    return null;
  }
  const timing = parseTiming(value.timing);
  if (timing === null) {
    return null;
  }

  let engine: SnakeEngine;
  try {
    engine = SnakeEngine.fromSnapshot(value.engine);
  } catch {
    return null;
  }
  const status = engine.currentStatus;
  if (status !== 'running' && status !== 'paused') {
    return null;
  }

  let engineSnapshot: SnakeEngineSnapshot;
  try {
    engineSnapshot = engine.snapshot();
  } catch {
    return null;
  }
  if (!isUint32(engineSnapshot.rngState)) {
    return null;
  }
  if (!configMatchesDifficulty(engineSnapshot.config, difficulty)) {
    return null;
  }

  return {
    difficulty,
    roundSeed,
    engine: engineSnapshot,
    timing: { accumulator: timing.accumulator },
  };
}

/**
 * Build a fresh engine from a validated run state and return the metadata a
 * fresh scene needs (`restoreTiming(restored.timing)`). Returns `null` instead
 * of throwing when the state is invalid.
 */
export function restoreSnakeRunState(value: unknown): SnakeRunRestore | null {
  const state = parseSnakeRunState(value);
  if (state === null) {
    return null;
  }

  let engine: SnakeEngine;
  try {
    engine = SnakeEngine.fromSnapshot(state.engine);
  } catch {
    return null;
  }

  return {
    engine,
    difficulty: state.difficulty,
    roundSeed: state.roundSeed,
    timing: { accumulator: state.timing.accumulator },
  };
}
