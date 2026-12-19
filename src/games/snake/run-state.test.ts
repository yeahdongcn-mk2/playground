import { describe, expect, it, vi } from 'vitest';
import type { Canvas2DRuntime } from '../../engine/canvas2d';
import {
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
  type RunSaveExpected,
  type RunSaveStorage,
} from '../../share/run-save';
import {
  SNAKE_DIFFICULTY_CONFIGS,
  type SnakeDifficulty,
} from './difficulty';
import {
  createSeededRng,
  SnakeEngine,
  type SnakeEngineSnapshot,
} from './engine';
import {
  SnakeScene,
  type SnakeSceneCallbacks,
} from './scene';
import {
  captureSnakeRunState,
  parseSnakeRunState,
  restoreSnakeRunState,
  type SnakeRunState,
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

function createCallbacks(log: string[] = []): SnakeSceneCallbacks {
  return {
    onStep: (result) => {
      log.push(`step:${result}`);
    },
    onDirection: vi.fn(),
    onPrimaryAction: vi.fn(),
    onPauseToggle: vi.fn(),
    onRestart: vi.fn(),
  };
}

interface MidRun {
  readonly engine: SnakeEngine;
  readonly scene: SnakeScene;
  readonly log: string[];
  readonly difficulty: SnakeDifficulty;
  readonly roundSeed: number;
}

/**
 * A running hard-tier round after eating one pinned fruit, with queued turns,
 * advanced RNG state and 100ms of partial tick timing.
 */
function createMidRun(): MidRun {
  const difficulty: SnakeDifficulty = 'hard';
  const roundSeed = 2024;
  const engine = new SnakeEngine({
    ...SNAKE_DIFFICULTY_CONFIGS[difficulty],
    rng: createSeededRng(roundSeed),
    initialFood: { x: 11, y: 10 },
  });
  engine.start();
  const log: string[] = [];
  const scene = new SnakeScene(engine, createCallbacks(log));
  scene.attach(createNoopRuntime());
  // Hard starts at 115ms per tick. The first frame eats the pinned food and
  // speeds the round up to 108ms; the second leaves 100ms banked.
  scene.update(100, 115);
  engine.turn('up');
  engine.turn('left');
  scene.update(200, 100);
  return { engine, scene, log, difficulty, roundSeed };
}

function requireParsed(value: unknown): SnakeRunState {
  const parsed = parseSnakeRunState(value);
  expect(parsed).not.toBeNull();
  if (parsed === null) {
    throw new Error('Expected Snake run state to parse.');
  }
  return parsed;
}

function engineRecord(state: Record<string, unknown>): Record<string, unknown> {
  return state.engine as Record<string, unknown>;
}

describe('snake run state capture and restore', () => {
  it('captures the complete state and continues a restored round field for field', () => {
    const run = createMidRun();
    const captured = captureSnakeRunState(
      run.engine,
      run.scene,
      run.difficulty,
      run.roundSeed,
    );

    expect(captured.difficulty).toBe('hard');
    expect(captured.roundSeed).toBe(2024);
    expect(captured.timing).toEqual({ accumulator: 100 });
    expect(captured.engine).toEqual(run.engine.snapshot());
    expect(captured.engine).toMatchObject({
      status: 'running',
      score: 10,
      stepMs: 108,
      direction: 'right',
      turnQueue: ['up', 'left'],
      config: {
        width: 20,
        height: 20,
        initialLength: 3,
        initialStepMs: 115,
        minStepMs: 55,
        speedUpMs: 7,
        scorePerFood: 10,
      },
    });
    expect(Number.isInteger(captured.engine.rngState)).toBe(true);

    const saved = deepClone(captured);
    const parsed = requireParsed(saved);
    expect(parsed).toEqual(captured);

    const restored = restoreSnakeRunState(parsed);
    expect(restored).not.toBeNull();
    if (restored === null) {
      throw new Error('Expected Snake run state to restore.');
    }
    expect(restored.difficulty).toBe('hard');
    expect(restored.roundSeed).toBe(2024);

    const restoredLog: string[] = [];
    const restoredScene = new SnakeScene(
      restored.engine,
      createCallbacks(restoredLog),
    );
    restoredScene.attach(createNoopRuntime());
    restoredScene.restoreTiming(restored.timing);
    expect(restoredScene.readTiming()).toEqual(run.scene.readTiming());

    run.log.length = 0;
    restoredLog.length = 0;
    const frames: readonly (readonly [number, number])[] = [
      [216, 16],
      [250, 50],
      [400, 150],
      [450, 10],
      [550, 100],
      [650, 100],
      [800, 250],
      [900, 50],
    ];
    for (const [time, delta] of frames) {
      run.scene.update(time, delta);
      restoredScene.update(time, delta);
      expect(restored.engine.state).toEqual(run.engine.state);
      expect(restored.engine.snapshot()).toEqual(run.engine.snapshot());
      expect(restored.engine.snapshot().rngState).toBe(
        run.engine.snapshot().rngState,
      );
      expect(restoredScene.readTiming()).toEqual(run.scene.readTiming());
      expect(restoredLog).toEqual(run.log);
    }
    expect(run.log.length).toBeGreaterThan(0);
  });

  it('preserves RNG progress for later food spawns after restore', () => {
    const engine = new SnakeEngine({
      ...SNAKE_DIFFICULTY_CONFIGS.normal,
      rng: createSeededRng(77),
    });
    engine.start();
    const scene = new SnakeScene(engine, createCallbacks());
    scene.attach(createNoopRuntime());
    scene.update(100, 50);

    const captured = captureSnakeRunState(engine, scene, 'normal', 77);
    const restored = restoreSnakeRunState(deepClone(captured));
    expect(restored).not.toBeNull();
    if (restored === null) {
      throw new Error('Expected Snake run state to restore.');
    }

    // Both engines carry no pinned initial food, so restart keeps the current
    // RNG stream and immediately draws the next fruit from the saved state.
    engine.restart();
    restored.engine.restart();
    expect(restored.engine.snapshot()).toEqual(engine.snapshot());
    expect(restored.engine.state.food).toEqual(engine.state.food);

    engine.start();
    restored.engine.start();
    for (let index = 0; index < 5; index += 1) {
      expect(restored.engine.step()).toBe(engine.step());
      expect(restored.engine.state).toEqual(engine.state);
      expect(restored.engine.snapshot()).toEqual(engine.snapshot());
    }
  });

  it('restores a paused round and rejects invalid restore input', () => {
    const run = createMidRun();
    const paused = deepClone(
      captureSnakeRunState(
        run.engine,
        run.scene,
        run.difficulty,
        run.roundSeed,
      ),
    ) as unknown as Record<string, unknown>;
    engineRecord(paused).status = 'paused';

    const parsed = requireParsed(paused);
    expect(parsed.engine.status).toBe('paused');
    expect(restoreSnakeRunState(parsed)?.engine.currentStatus).toBe('paused');

    for (const invalid of [null, undefined, [], 'snake', 42, {}]) {
      expect(parseSnakeRunState(invalid)).toBeNull();
      expect(restoreSnakeRunState(invalid)).toBeNull();
    }
  });
});

describe('snake run state validation', () => {
  function capturedState(): SnakeRunState {
    const run = createMidRun();
    return captureSnakeRunState(
      run.engine,
      run.scene,
      run.difficulty,
      run.roundSeed,
    );
  }

  it('rejects missing and malformed fields, difficulty, seed and timing', () => {
    const base = capturedState();
    const expectRejected = (
      mutate: (copy: Record<string, unknown>) => void,
    ): void => {
      const copy = deepClone(base) as unknown as Record<string, unknown>;
      mutate(copy);
      expect(parseSnakeRunState(copy)).toBeNull();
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
      '2024',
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
      { accumulator: -1 },
      { accumulator: Number.NaN },
      { accumulator: Number.POSITIVE_INFINITY },
      { accumulator: '100' },
      5,
    ]) {
      expectRejected((copy) => {
        copy.timing = bad;
      });
    }
  });

  it('rejects corrupt engine snapshots and non-resumable statuses', () => {
    const base = capturedState();
    const expectRejected = (
      mutate: (copy: Record<string, unknown>) => void,
    ): void => {
      const copy = deepClone(base) as unknown as Record<string, unknown>;
      mutate(copy);
      expect(parseSnakeRunState(copy)).toBeNull();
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
      engineRecord(copy).snake = [
        { x: 99, y: 99 },
        { x: 98, y: 99 },
      ];
    });
    expectRejected((copy) => {
      engineRecord(copy).direction = 'north';
    });
    expectRejected((copy) => {
      engineRecord(copy).turnQueue = ['left'];
    });
    expectRejected((copy) => {
      copy.difficulty = 'easy';
    });
    expectRejected((copy) => {
      const engine = engineRecord(copy);
      engine.config = {
        ...(engine.config as Record<string, unknown>),
        initialStepMs: 999,
      };
    });
    expectRejected((copy) => {
      engineRecord(copy).status = 'gameover';
    });
    expectRejected((copy) => {
      engineRecord(copy).status = 'won';
      engineRecord(copy).food = null;
    });

    const readyEngine = new SnakeEngine({
      ...SNAKE_DIFFICULTY_CONFIGS.hard,
      rng: createSeededRng(2024),
      initialFood: { x: 11, y: 10 },
    });
    expect(parseSnakeRunState({
      difficulty: 'hard',
      roundSeed: 2024,
      engine: readyEngine.snapshot(),
      timing: { accumulator: 0 },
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

    const mutable = parsed.engine as unknown as {
      snake: Array<{ x: number; y: number }>;
    };
    const originalHead = deepClone(
      (frozen.engine as SnakeEngineSnapshot).snake[0],
    );
    mutable.snake[0]!.x = 99;
    expect((frozen.engine as SnakeEngineSnapshot).snake[0]).toEqual(
      originalHead,
    );
  });

  it('serves as the readRunSave validator without owning storage or mode matching', () => {
    const run = createMidRun();
    const state = captureSnakeRunState(
      run.engine,
      run.scene,
      run.difficulty,
      run.roundSeed,
    );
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
    expect(runSaveModeForStart({ challenge: { id: 'x' } })).toBeNull();
    expect(
      writeRunSave(storage, 'snake', {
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
    const entry = readRunSave(storage, 'snake', parseSnakeRunState, expected);
    expect(entry?.mode).toBe('daily');
    expect(entry?.state).toEqual(state);

    // run-save, not the parser, owns mode/day matching and leaves the key.
    expect(
      readRunSave(storage, 'snake', parseSnakeRunState, { mode: 'normal' }),
    ).toBeNull();
    expect(values.size).toBe(1);
  });
});
