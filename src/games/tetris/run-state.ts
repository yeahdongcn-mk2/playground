/**
 * Resumable run-state contract for Tetris.
 *
 * The shared `run-save` module owns the storage envelope (`mode`, `daily`,
 * `savedAt`) and mode/day matching. This module owns only the game state
 * stored in that envelope: the difficulty tier, the round's opening seed, the
 * complete `TetrisEngine.snapshot()` and the scene's accumulated
 * `gravityClock` / `softDropClock` from `TetrisScene.getTimingSnapshot()`.
 *
 * `parseTetrisRunState` is the validator meant for
 * `readRunSave(storage, 'tetris', parseTetrisRunState, expected)`. It performs
 * no storage I/O and no mode/day matching. It returns a clean defensive copy
 * only for a resumable unfinished round (engine status `running` or `paused`)
 * whose RNG progress is recorded as a non-null uint32, and `null` otherwise.
 */

import {
  TETRIS_DIFFICULTY_CONFIGS,
  TETRIS_DIFFICULTY_TIERS,
  type TetrisDifficulty,
} from './difficulty';
import {
  TetrisEngine,
  validateTetrisEngineSnapshot,
  type TetrisConfig,
  type TetrisEngineSnapshot,
} from './engine';
import type { TetrisScene, TetrisSceneTimingSnapshot } from './scene';

/**
 * Engine snapshot with resumable RNG progress recorded.
 *
 * Tetris's default 7-bag stream is mulberry32; `rngState` must be a uint32 so
 * a fresh engine can continue the exact same bag draws.
 */
export type ResumableTetrisEngineSnapshot = TetrisEngineSnapshot & {
  readonly rngState: number;
};

/** Complete unfinished-round state stored under `tetris.run`. */
export interface TetrisRunState {
  readonly difficulty: TetrisDifficulty;
  /** Opening seed of the round, kept for restart and settlement metadata. */
  readonly roundSeed: number;
  /** Complete engine snapshot, including board, pieces, bag and RNG progress. */
  readonly engine: ResumableTetrisEngineSnapshot;
  /** Accumulated scene clocks from `TetrisScene.getTimingSnapshot()`. */
  readonly timing: TetrisSceneTimingSnapshot;
}

/** Fresh engine and metadata restored from a validated run state. */
export interface TetrisRunRestore {
  readonly engine: TetrisEngine;
  readonly difficulty: TetrisDifficulty;
  readonly roundSeed: number;
  readonly timing: TetrisSceneTimingSnapshot;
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

function isTetrisDifficulty(value: unknown): value is TetrisDifficulty {
  return (
    typeof value === 'string' &&
    (TETRIS_DIFFICULTY_TIERS as readonly string[]).includes(value)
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

/**
 * Validate scene clocks. Deliberately mirrors
 * `validateTetrisSceneTimingSnapshot` from `./scene` so this module can be
 * imported by the view without statically pulling in the lazily loaded Canvas
 * scene chunk.
 */
function parseTiming(value: unknown): TetrisSceneTimingSnapshot | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const gravityClock = value.gravityClock;
  const softDropClock = value.softDropClock;
  if (
    typeof gravityClock !== 'number' ||
    !Number.isFinite(gravityClock) ||
    gravityClock < 0 ||
    typeof softDropClock !== 'number' ||
    !Number.isFinite(softDropClock) ||
    softDropClock < 0
  ) {
    return null;
  }
  return { gravityClock, softDropClock };
}

function configMatchesDifficulty(
  config: TetrisConfig,
  difficulty: TetrisDifficulty,
): boolean {
  const expected = TETRIS_DIFFICULTY_CONFIGS[difficulty];
  return (
    config.width === expected.width &&
    config.height === expected.height &&
    config.linesPerLevel === expected.linesPerLevel &&
    config.initialGravityMs === expected.initialGravityMs &&
    config.gravityStepMs === expected.gravityStepMs &&
    config.minGravityMs === expected.minGravityMs
  );
}

/**
 * Capture the current unfinished round from a live engine and scene.
 *
 * The result is plain JSON data. Throws when the engine's RNG cannot record
 * progress (`rngState === null`), so a captured Tetris run is always resumable.
 */
export function captureTetrisRunState(
  engine: TetrisEngine,
  scene: Pick<TetrisScene, 'getTimingSnapshot'>,
  difficulty: TetrisDifficulty,
  roundSeed: number,
): TetrisRunState {
  const snapshot = engine.snapshot();
  if (!isUint32(snapshot.rngState)) {
    throw new Error('Tetris run state requires a resumable seeded RNG.');
  }
  const timing = scene.getTimingSnapshot();
  return {
    difficulty,
    roundSeed,
    engine: { ...snapshot, rngState: snapshot.rngState },
    timing: { gravityClock: timing.gravityClock, softDropClock: timing.softDropClock },
  };
}

/**
 * Validate untrusted `tetris.run` state and return a normalized clean copy, or
 * `null` when the state is not a resumable unfinished round.
 *
 * Only `running` and `paused` engine snapshots are accepted. Missing or
 * malformed fields, an unknown difficulty tier, a non-uint32 seed, bad scene
 * clocks, a corrupt engine snapshot, a null/non-uint32 RNG state, a config that
 * does not match the stored difficulty tier, `ready` and `gameover` all return
 * `null`. The input is never mutated.
 */
export function parseTetrisRunState(value: unknown): TetrisRunState | null {
  if (!isPlainObject(value)) {
    return null;
  }

  const difficulty = value.difficulty;
  if (!isTetrisDifficulty(difficulty)) {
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

  const engine = validateTetrisEngineSnapshot(value.engine);
  if (engine === null) {
    return null;
  }
  if (engine.status !== 'running' && engine.status !== 'paused') {
    return null;
  }
  const rngState = engine.rngState;
  if (!isUint32(rngState)) {
    return null;
  }
  if (!configMatchesDifficulty(engine.config, difficulty)) {
    return null;
  }

  return {
    difficulty,
    roundSeed,
    engine: { ...engine, rngState },
    timing: { gravityClock: timing.gravityClock, softDropClock: timing.softDropClock },
  };
}

/**
 * Build a fresh engine from a validated run state and return the metadata a
 * fresh scene needs (`restoreTimingSnapshot(restored.timing)`). Returns `null`
 * instead of throwing when the state is invalid.
 */
export function restoreTetrisRunState(value: unknown): TetrisRunRestore | null {
  const state = parseTetrisRunState(value);
  if (state === null) {
    return null;
  }

  let engine: TetrisEngine;
  try {
    engine = TetrisEngine.fromSnapshot(state.engine);
  } catch {
    return null;
  }

  return {
    engine,
    difficulty: state.difficulty,
    roundSeed: state.roundSeed,
    timing: {
      gravityClock: state.timing.gravityClock,
      softDropClock: state.timing.softDropClock,
    },
  };
}
