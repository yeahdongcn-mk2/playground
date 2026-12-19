// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Canvas2DRuntime } from '../../engine/canvas2d';
import {
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
  type RunSaveExpected,
  type RunSaveStorage,
} from '../../share/run-save';
import {
  TETRIS_DIFFICULTY_CONFIGS,
  type TetrisDifficulty,
} from './difficulty';
import {
  createSeededRng,
  TetrisEngine,
  type BoardCell,
  type TetrisEngineSnapshot,
} from './engine';
import {
  TetrisScene,
  validateTetrisSceneTimingSnapshot,
  type TetrisSceneCallbacks,
  type TetrisSceneTimingSnapshot,
} from './scene';
import {
  captureTetrisRunState,
  parseTetrisRunState,
  restoreTetrisRunState,
  type TetrisRunState,
} from './run-state';

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value);
}

function createNoopRuntime(): Canvas2DRuntime {
  const noop = (): void => undefined;
  return {
    width: 400,
    height: 300,
    clear: noop,
    drawText: noop,
    drawRect: noop,
    drawRoundedRect: noop,
    drawCircle: noop,
    drawEllipse: noop,
    drawLine: noop,
    drawImage: noop,
    loadImage: noop,
  } as unknown as Canvas2DRuntime;
}

function createEmptyBoard(): BoardCell[][] {
  return Array.from({ length: 20 }, () =>
    Array.from({ length: 10 }, () => null as BoardCell),
  );
}

/** Bottom row with a two-cell gap under the spawned O piece. */
function boardWithClearableRow(): BoardCell[][] {
  const board = createEmptyBoard();
  board[19] = Array.from({ length: 10 }, (_, column) =>
    column < 4 || column > 5 ? ('I' as BoardCell) : null,
  );
  return board;
}

function createCallbacks(
  engine: TetrisEngine,
  log: string[] = [],
): TetrisSceneCallbacks {
  return {
    onAction: (action) => {
      log.push(`action:${action}`);
      if (action === 'softDrop') {
        engine.softDrop();
      }
    },
    onStep: (result) => {
      log.push(`step:${result}`);
    },
  };
}

function keyEvent(
  type: 'keydown' | 'keyup',
  init: KeyboardEventInit = {},
): KeyboardEvent {
  return new KeyboardEvent(type, {
    code: 'ArrowDown',
    key: 'ArrowDown',
    bubbles: true,
    cancelable: true,
    ...init,
  });
}

interface MidRun {
  readonly engine: TetrisEngine;
  readonly scene: TetrisScene;
  readonly log: string[];
  readonly difficulty: TetrisDifficulty;
  readonly roundSeed: number;
}

/**
 * A running hard-tier round with one cleared line, a moved/rotated piece, a
 * partly consumed queue and bag, RNG progress and 40ms on both scene clocks.
 */
function createMidRun(): MidRun {
  const difficulty: TetrisDifficulty = 'hard';
  const roundSeed = 1234;
  const engine = new TetrisEngine({
    ...TETRIS_DIFFICULTY_CONFIGS[difficulty],
    rng: createSeededRng(roundSeed),
    initialPiece: 'O',
    initialBoard: boardWithClearableRow(),
  });
  engine.start();
  const drop = engine.hardDrop();
  if (drop === null || drop.clearedLines !== 1) {
    throw new Error('Fixture must clear exactly one line.');
  }
  engine.moveLeft();
  engine.rotate('cw');
  engine.softDrop();

  const log: string[] = [];
  const scene = new TetrisScene(engine, createCallbacks(engine, log));
  scene.attach(createNoopRuntime());
  // Holding down fires one tap immediately, then the frame banks 40ms toward
  // the 45ms soft-drop interval and 40ms toward the 550ms hard-tier gravity.
  scene.keyDown(keyEvent('keydown'));
  scene.update(100, 40);
  return { engine, scene, log, difficulty, roundSeed };
}

function requireParsed(value: unknown): TetrisRunState {
  const parsed = parseTetrisRunState(value);
  expect(parsed).not.toBeNull();
  if (parsed === null) {
    throw new Error('Expected Tetris run state to parse.');
  }
  return parsed;
}

function engineRecord(state: Record<string, unknown>): Record<string, unknown> {
  return state.engine as Record<string, unknown>;
}

describe('tetris run state capture and restore', () => {
  it('captures the complete state and continues a restored round field for field', () => {
    const run = createMidRun();
    const captured = captureTetrisRunState(
      run.engine,
      run.scene,
      run.difficulty,
      run.roundSeed,
    );

    expect(captured.difficulty).toBe('hard');
    expect(captured.roundSeed).toBe(1234);
    expect(captured.timing).toEqual({ gravityClock: 40, softDropClock: 40 });
    expect(captured.engine).toEqual(run.engine.snapshot());
    expect(captured.engine).toMatchObject({
      status: 'running',
      score: 100,
      lines: 1,
      level: 1,
      gravityMs: 550,
      config: {
        width: 10,
        height: 20,
        linesPerLevel: 10,
        initialGravityMs: 550,
        gravityStepMs: 80,
        minGravityMs: 60,
      },
    });
    expect(captured.engine.active).not.toBeNull();
    expect(captured.engine.next).toEqual(expect.any(String));
    expect(captured.engine.queue.length).toBeGreaterThanOrEqual(1);
    expect(captured.engine.bag.length).toBeGreaterThan(0);
    expect(captured.engine.board).toHaveLength(20);
    expect(Number.isInteger(captured.engine.rngState)).toBe(true);

    const saved = deepClone(captured);
    const parsed = requireParsed(saved);
    expect(parsed).toEqual(captured);

    const restored = restoreTetrisRunState(parsed);
    expect(restored).not.toBeNull();
    if (restored === null) {
      throw new Error('Expected Tetris run state to restore.');
    }
    expect(restored.difficulty).toBe('hard');
    expect(restored.roundSeed).toBe(1234);

    const restoredLog: string[] = [];
    const restoredScene = new TetrisScene(
      restored.engine,
      createCallbacks(restored.engine, restoredLog),
    );
    restoredScene.attach(createNoopRuntime());
    restoredScene.restoreTimingSnapshot(restored.timing);
    // Key hold state is not persisted; re-arm it without firing a new tap so
    // both scenes resume the saved soft-drop clock identically.
    restoredScene.keyDown(keyEvent('keydown', { repeat: true }));
    expect(restoredScene.getTimingSnapshot()).toEqual(
      run.scene.getTimingSnapshot(),
    );

    run.log.length = 0;
    restoredLog.length = 0;
    const frames: readonly (readonly [number, number])[] = [
      [140, 40],
      [200, 60],
      [300, 100],
      [400, 100],
      [600, 250],
      [700, 100],
      [800, 250],
    ];
    for (const [time, delta] of frames) {
      run.scene.update(time, delta);
      restoredScene.update(time, delta);
      expect(restored.engine.state).toEqual(run.engine.state);
      expect(restored.engine.snapshot()).toEqual(run.engine.snapshot());
      expect(restoredScene.getTimingSnapshot()).toEqual(
        run.scene.getTimingSnapshot(),
      );
      expect(restoredLog).toEqual(run.log);
    }
    expect(run.log.length).toBeGreaterThan(0);

    // Release soft drop and keep advancing both engines to exhaust the saved
    // bag and draw from the restored RNG stream.
    run.scene.keyUp(keyEvent('keyup'));
    restoredScene.keyUp(keyEvent('keyup'));
    const initialRngState = run.engine.snapshot().rngState;
    for (let index = 0; index < 10; index += 1) {
      expect(restored.engine.moveLeft()).toBe(run.engine.moveLeft());
      expect(restored.engine.state).toEqual(run.engine.state);
      expect(restored.engine.rotate('cw')).toBe(run.engine.rotate('cw'));
      expect(restored.engine.state).toEqual(run.engine.state);
      expect(restored.engine.softDrop()).toBe(run.engine.softDrop());
      expect(restored.engine.state).toEqual(run.engine.state);
      expect(restored.engine.hardDrop()).toEqual(run.engine.hardDrop());
      expect(restored.engine.state).toEqual(run.engine.state);
      expect(restored.engine.snapshot()).toEqual(run.engine.snapshot());
    }
    expect(run.engine.snapshot().rngState).not.toBe(initialRngState);

    run.scene.destroy();
    restoredScene.destroy();
  });

  it('restores a paused round and rejects invalid restore input', () => {
    const run = createMidRun();
    const paused = deepClone(
      captureTetrisRunState(
        run.engine,
        run.scene,
        run.difficulty,
        run.roundSeed,
      ),
    ) as unknown as Record<string, unknown>;
    engineRecord(paused).status = 'paused';

    const parsed = requireParsed(paused);
    expect(parsed.engine.status).toBe('paused');
    expect(restoreTetrisRunState(parsed)?.engine.currentStatus).toBe('paused');

    for (const invalid of [null, undefined, [], 'tetris', 42, {}]) {
      expect(parseTetrisRunState(invalid)).toBeNull();
      expect(restoreTetrisRunState(invalid)).toBeNull();
    }
    run.scene.destroy();
  });
});

describe('tetris run state validation', () => {
  function capturedState(): TetrisRunState {
    const run = createMidRun();
    const state = captureTetrisRunState(
      run.engine,
      run.scene,
      run.difficulty,
      run.roundSeed,
    );
    run.scene.destroy();
    return state;
  }

  it('rejects missing and malformed fields, difficulty, seed and timing', () => {
    const base = capturedState();
    const expectRejected = (
      mutate: (copy: Record<string, unknown>) => void,
    ): void => {
      const copy = deepClone(base) as unknown as Record<string, unknown>;
      mutate(copy);
      expect(parseTetrisRunState(copy)).toBeNull();
    };

    for (const field of ['difficulty', 'roundSeed', 'engine', 'timing']) {
      expectRejected((copy) => {
        delete copy[field];
      });
    }
    for (const bad of [undefined, null, '', 'insane', 'EASY', 'Normal', 1]) {
      expectRejected((copy) => {
        copy.difficulty = bad;
      });
    }
    for (const bad of [
      undefined,
      null,
      -1,
      1.5,
      0x1_0000_0000,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '1234',
    ]) {
      expectRejected((copy) => {
        copy.roundSeed = bad;
      });
    }
    for (const bad of [
      undefined,
      null,
      [],
      {},
      { gravityClock: -1, softDropClock: 0 },
      { gravityClock: 0, softDropClock: -1 },
      { gravityClock: Number.NaN, softDropClock: 0 },
      { gravityClock: 0, softDropClock: Number.POSITIVE_INFINITY },
      { gravityClock: '5', softDropClock: 0 },
      { gravityClock: 0 },
      5,
    ]) {
      expectRejected((copy) => {
        copy.timing = bad;
      });
    }
  });

  it('rejects corrupt snapshots, empty RNG progress and non-resumable statuses', () => {
    const base = capturedState();
    const expectRejected = (
      mutate: (copy: Record<string, unknown>) => void,
    ): void => {
      const copy = deepClone(base) as unknown as Record<string, unknown>;
      mutate(copy);
      expect(parseTetrisRunState(copy)).toBeNull();
    };

    for (const bad of [undefined, null, [], 'engine', {}]) {
      expectRejected((copy) => {
        copy.engine = bad;
      });
    }
    for (const bad of [null, 1.5, -1, 0x1_0000_0000, '7']) {
      expectRejected((copy) => {
        engineRecord(copy).rngState = bad;
      });
    }
    expectRejected((copy) => {
      delete engineRecord(copy).rngState;
    });
    expectRejected((copy) => {
      engineRecord(copy).score = -1;
    });
    expectRejected((copy) => {
      engineRecord(copy).board = 'nope';
    });
    expectRejected((copy) => {
      engineRecord(copy).queue = [];
    });
    expectRejected((copy) => {
      engineRecord(copy).next = 'X';
    });
    expectRejected((copy) => {
      engineRecord(copy).active = null;
    });
    expectRejected((copy) => {
      copy.difficulty = 'easy';
    });
    expectRejected((copy) => {
      const engine = engineRecord(copy);
      engine.config = {
        ...(engine.config as Record<string, unknown>),
        initialGravityMs: 999,
      };
    });
    expectRejected((copy) => {
      engineRecord(copy).status = 'gameover';
      engineRecord(copy).active = null;
    });

    const readyEngine = new TetrisEngine({
      ...TETRIS_DIFFICULTY_CONFIGS.hard,
      rng: createSeededRng(1234),
      initialPiece: 'O',
    });
    expect(readyEngine.currentStatus).toBe('ready');
    expect(parseTetrisRunState({
      difficulty: 'hard',
      roundSeed: 1234,
      engine: readyEngine.snapshot(),
      timing: { gravityClock: 0, softDropClock: 0 },
    })).toBeNull();

    const opaque = new TetrisEngine({ initialPiece: 'O' });
    opaque.start();
    expect(() =>
      captureTetrisRunState(
        opaque,
        { getTimingSnapshot: () => ({ gravityClock: 0, softDropClock: 0 }) },
        'normal',
        1,
      ),
    ).toThrow(/seeded RNG/);
    expect(parseTetrisRunState({
      difficulty: 'normal',
      roundSeed: 1,
      engine: opaque.snapshot(),
      timing: { gravityClock: 0, softDropClock: 0 },
    })).toBeNull();
  });

  it('does not mutate or alias its input and strips unknown fields', () => {
    const base = capturedState();
    const frozen = deepFreeze({
      ...deepClone(base),
      mode: 'daily',
      daily: '2026-12-19',
      unknown: { nested: true },
    }) as unknown as Record<string, unknown>;

    const parsed = requireParsed(frozen);
    expect(parsed).toEqual(base);
    expect(parsed).not.toBe(frozen);
    expect(parsed.engine).not.toBe(frozen.engine);
    expect(parsed.timing).not.toBe(frozen.timing);
    expect(frozen).toEqual({
      ...base,
      mode: 'daily',
      daily: '2026-12-19',
      unknown: { nested: true },
    });

    const board = parsed.engine.board as BoardCell[][];
    const originalCell = (frozen.engine as TetrisEngineSnapshot).board[0]?.[0];
    board[0]![0] = 'I';
    expect((frozen.engine as TetrisEngineSnapshot).board[0]?.[0]).toBe(
      originalCell,
    );
  });

  it('serves as the readRunSave validator without owning storage or mode matching', () => {
    const state = capturedState();
    const values = new Map<string, string>();
    const storage: RunSaveStorage = {
      getItem(key: string): string | null {
        return values.get(key) ?? null;
      },
      setItem(key: string, value: string): void {
        values.set(key, value);
      },
      removeItem(key: string): void {
        values.delete(key);
      },
    };

    expect(runSaveModeForStart({ daily: '2026-12-19' })).toBe('daily');
    expect(runSaveModeForStart({ ghost: { id: 'x' } })).toBeNull();
    expect(
      writeRunSave(storage, 'tetris', {
        mode: 'daily',
        daily: '2026-12-19',
        savedAt: 1_700_000_000_000,
        state,
      }),
    ).toBe(true);

    const expected: RunSaveExpected = {
      mode: 'daily',
      daily: '2026-12-19',
    };
    const entry = readRunSave(storage, 'tetris', parseTetrisRunState, expected);
    expect(entry?.mode).toBe('daily');
    expect(entry?.state).toEqual(state);

    // run-save, not the parser, owns mode/day matching and leaves the key.
    expect(
      readRunSave(storage, 'tetris', parseTetrisRunState, { mode: 'normal' }),
    ).toBeNull();
    expect(values.size).toBe(1);
  });
});

describe('tetris run state timing contract', () => {
  it('parses the same clocks the scene validator accepts', () => {
    const timing: TetrisSceneTimingSnapshot = {
      gravityClock: 12.5,
      softDropClock: 3,
    };
    const run = createMidRun();
    const state = deepClone(
      captureTetrisRunState(
        run.engine,
        run.scene,
        run.difficulty,
        run.roundSeed,
      ),
    ) as unknown as Record<string, unknown>;
    state.timing = timing;
    const parsed = requireParsed(state);
    expect(validateTetrisSceneTimingSnapshot(timing)).toEqual(timing);
    expect(parsed.timing).toEqual(validateTetrisSceneTimingSnapshot(timing));
    run.scene.destroy();
  });
});
