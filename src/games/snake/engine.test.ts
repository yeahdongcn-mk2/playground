import { describe, expect, it } from 'vitest';
import {
  createSeededRng,
  DEFAULT_SNAKE_CONFIG,
  SnakeEngine,
  type Cell,
  type Direction,
} from './engine';

function makeEngine(
  options: ConstructorParameters<typeof SnakeEngine>[0] = {},
): SnakeEngine {
  return new SnakeEngine({ rng: () => 0, ...options });
}

function headOf(engine: SnakeEngine): Cell {
  const head = engine.state.snake[0];
  if (!head) {
    throw new Error('Snake has no head');
  }
  return head;
}

/** An RNG past its opening food roll, i.e. what a continuing `restart()` sees. */
function seededRngAfterOpeningRoll(seed: number): () => number {
  const rng = createSeededRng(seed);
  rng();
  return rng;
}

describe('SnakeEngine', () => {
  it('starts ready with a three-cell snake and food off the snake', () => {
    const engine = makeEngine({ width: 10, height: 10 });

    expect(engine.state.status).toBe('ready');
    expect(engine.state.score).toBe(0);
    expect(engine.state.direction).toBe('right');
    expect(engine.state.snake).toEqual([
      { x: 5, y: 5 },
      { x: 4, y: 5 },
      { x: 3, y: 5 },
    ]);
    expect(engine.state.food).toEqual({ x: 0, y: 0 });
  });

  it('moves one cell per step once started', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    engine.start();

    expect(engine.step()).toBe('moved');
    expect(headOf(engine)).toEqual({ x: 6, y: 5 });
    expect(engine.step()).toBe('moved');
    expect(headOf(engine)).toEqual({ x: 7, y: 5 });
  });

  it('rejects a 180-degree reversal', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    engine.start();

    expect(engine.turn('left')).toBe(false);
    expect(engine.state.direction).toBe('right');
    engine.step();
    expect(headOf(engine)).toEqual({ x: 6, y: 5 });
  });

  it('queues quick turns and applies one direction per tick', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    engine.start();

    expect(engine.turn('up')).toBe(true);
    expect(engine.turn('left')).toBe(true);
    expect(engine.turn('down')).toBe(false);

    engine.step();
    expect(headOf(engine)).toEqual({ x: 5, y: 4 });
    engine.step();
    expect(headOf(engine)).toEqual({ x: 4, y: 4 });
  });

  it('ignores turns while not running', () => {
    const engine = makeEngine({ width: 10, height: 10 });

    expect(engine.turn('up')).toBe(false);
    engine.start();
    engine.pause();
    expect(engine.turn('up')).toBe(false);
    engine.resume();
    expect(engine.turn('up')).toBe(true);
  });

  it('eats food, grows, scores and increases speed', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    engine.start();
    expect(engine.turn('up')).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      expect(engine.step()).toBe('moved');
    }
    expect(headOf(engine)).toEqual({ x: 5, y: 0 });
    expect(engine.turn('left')).toBe(true);

    for (let i = 0; i < 4; i += 1) {
      expect(engine.step()).toBe('moved');
    }
    expect(engine.step()).toBe('ate');

    expect(engine.state.score).toBe(10);
    expect(engine.state.snake).toHaveLength(4);
    expect(engine.state.stepMs).toBe(144);
    expect(engine.state.food).toEqual({ x: 4, y: 0 });
  });

  it('dies against a wall and keeps the score', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    engine.start();

    for (let i = 0; i < 4; i += 1) {
      expect(engine.step()).toBe('moved');
    }
    expect(headOf(engine)).toEqual({ x: 9, y: 5 });
    expect(engine.step()).toBe('died');
    expect(engine.state.status).toBe('gameover');
    expect(engine.state.snake).toHaveLength(3);
    expect(engine.state.score).toBe(0);
    expect(engine.step()).toBe('idle');
  });

  it('derives the starting direction from a custom layout', () => {
    const engine = makeEngine({
      width: 10,
      height: 10,
      initialSnake: [
        { x: 5, y: 5 },
        { x: 6, y: 5 },
        { x: 7, y: 5 },
      ],
      initialFood: { x: 9, y: 9 },
    });
    engine.start();

    expect(engine.state.direction).toBe('left');
    expect(engine.step()).toBe('moved');
    expect(headOf(engine)).toEqual({ x: 4, y: 5 });
  });

  it('dies when a turn sends the head into its own body', () => {
    const engine = makeEngine({
      width: 5,
      height: 5,
      initialSnake: [
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 3, y: 3 },
        { x: 2, y: 3 },
        { x: 1, y: 3 },
        { x: 1, y: 2 },
      ],
      initialDirection: 'up',
      initialFood: { x: 4, y: 4 },
    });
    engine.start();

    expect(engine.step()).toBe('moved');
    expect(engine.turn('right')).toBe(true);
    expect(engine.step()).toBe('moved');
    expect(engine.turn('down')).toBe(true);
    expect(engine.step()).toBe('died');
    expect(engine.state.status).toBe('gameover');
  });

  it('rejects a starting direction that is off the board or hits the body', () => {
    expect(() =>
      makeEngine({
        width: 5,
        height: 5,
        initialSnake: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 2, y: 0 },
        ],
      }),
    ).toThrow(/points off the board/);
    expect(() =>
      makeEngine({
        width: 5,
        height: 5,
        initialSnake: [
          { x: 2, y: 2 },
          { x: 2, y: 3 },
          { x: 3, y: 3 },
          { x: 3, y: 2 },
          { x: 3, y: 1 },
        ],
        initialDirection: 'right',
      }),
    ).toThrow(/points into the snake/);
  });

  it('fits a large starting snake for each starting direction', () => {
    for (const direction of ['up', 'right', 'down', 'left'] satisfies Direction[]) {
      const engine = makeEngine({
        width: 8,
        height: 8,
        initialLength: 6,
        initialDirection: direction,
      });
      expect(engine.state.status).toBe('ready');
      expect(engine.state.snake).toHaveLength(6);
      for (const cell of engine.state.snake) {
        expect(cell.x).toBeGreaterThanOrEqual(0);
        expect(cell.x).toBeLessThan(8);
        expect(cell.y).toBeGreaterThanOrEqual(0);
        expect(cell.y).toBeLessThan(8);
      }
    }
  });

  it('clamps an rng that returns exactly 1 to the last free cell', () => {
    const engine = makeEngine({ width: 4, height: 4, rng: () => 1 });
    expect(engine.state.food).not.toBeNull();
    expect(engine.state.food).not.toEqual({ x: 1, y: 1 });
  });

  it('allows the head to follow the vacating tail', () => {
    const engine = makeEngine({
      width: 5,
      height: 5,
      initialSnake: [
        { x: 2, y: 2 },
        { x: 1, y: 2 },
        { x: 1, y: 3 },
        { x: 2, y: 3 },
      ],
      initialDirection: 'down',
      initialFood: { x: 4, y: 4 },
    });
    engine.start();

    expect(engine.step()).toBe('moved');
    expect(headOf(engine)).toEqual({ x: 2, y: 3 });
    expect(engine.state.status).toBe('running');
    expect(engine.state.snake).toHaveLength(4);
  });

  it('wins when the snake fills the board', () => {
    const engine = makeEngine({
      width: 5,
      height: 5,
      initialSnake: [
        { x: 0, y: 1 },
        { x: 0, y: 2 },
        { x: 0, y: 3 },
        { x: 0, y: 4 },
        { x: 1, y: 4 },
        { x: 2, y: 4 },
        { x: 3, y: 4 },
        { x: 4, y: 4 },
        { x: 4, y: 3 },
        { x: 3, y: 3 },
        { x: 2, y: 3 },
        { x: 1, y: 3 },
        { x: 1, y: 2 },
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 4, y: 2 },
        { x: 4, y: 1 },
        { x: 3, y: 1 },
        { x: 2, y: 1 },
        { x: 1, y: 1 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
        { x: 3, y: 0 },
        { x: 4, y: 0 },
      ],
      initialDirection: 'up',
      initialFood: { x: 0, y: 0 },
    });
    engine.start();

    expect(engine.step()).toBe('won');
    expect(engine.state.status).toBe('won');
    expect(engine.state.snake).toHaveLength(25);
    expect(engine.state.score).toBe(10);
  });

  it('pauses and resumes without advancing the simulation', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    engine.start();
    engine.step();
    const before = engine.state;

    engine.pause();
    expect(engine.state.status).toBe('paused');
    expect(engine.step()).toBe('idle');
    expect(engine.state.snake).toEqual(before.snake);

    engine.resume();
    expect(engine.state.status).toBe('running');
    expect(engine.step()).toBe('moved');
  });

  it('toggles pause only between running and paused', () => {
    const engine = makeEngine({ width: 10, height: 10 });

    engine.togglePause();
    expect(engine.state.status).toBe('ready');

    engine.start();
    engine.togglePause();
    expect(engine.state.status).toBe('paused');
    expect(engine.step()).toBe('idle');

    engine.togglePause();
    expect(engine.state.status).toBe('running');
    expect(engine.step()).toBe('moved');
  });

  it('resets score, speed, layout and status on restart', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    engine.start();
    engine.step();
    engine.step();
    engine.togglePause();

    engine.restart();

    expect(engine.state.status).toBe('ready');
    expect(engine.state.score).toBe(0);
    expect(engine.state.stepMs).toBe(150);
    expect(engine.state.snake).toEqual([
      { x: 5, y: 5 },
      { x: 4, y: 5 },
      { x: 3, y: 5 },
    ]);
    expect(engine.state.food).toEqual({ x: 0, y: 0 });
  });

  it('restart(seed) reopens the round like a fresh engine with that seed', () => {
    const seed = 2024;
    const engine = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(seed) });
    engine.start();
    engine.step();
    engine.step();

    engine.restart(seed);

    const fresh = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(seed) });
    expect(engine.state).toEqual(fresh.state);
    expect(engine.state.status).toBe('ready');
  });

  it('treats seed 0 as a valid seed instead of continuing the current RNG', () => {
    const oldSeed = 2024;
    const engine = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(oldSeed) });
    engine.start();
    engine.step();

    engine.restart(0);

    // 0 is a valid uint32. An `if (seed)` guard would skip the reseed and keep
    // drawing from the old sequence instead of matching a fresh seed-0 engine.
    const fresh = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(0) });
    expect(engine.state).toEqual(fresh.state);
    // Compare with what the old RNG's next roll would draw: that is exactly the
    // food a truthiness guard would leave behind after its reset().
    const continued = new SnakeEngine({
      width: 10,
      height: 10,
      rng: seededRngAfterOpeningRoll(oldSeed),
    });
    expect(engine.state.food).not.toEqual(continued.state.food);
  });

  it('restart(seed) switches to the new seed while restart() keeps the old RNG', () => {
    const oldSeed = 2024;
    const newSeed = 2025;

    const engine = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(oldSeed) });
    // An RNG already past its opening roll: its next food is what "continue the
    // old sequence" produces on the following reset.
    const continued = new SnakeEngine({
      width: 10,
      height: 10,
      rng: seededRngAfterOpeningRoll(oldSeed),
    });
    expect(engine.state.food).not.toEqual(continued.state.food);

    engine.restart(newSeed);
    const reseeded = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(newSeed) });
    expect(engine.state.food).toEqual(reseeded.state.food);
    expect(engine.state.food).not.toEqual(continued.state.food);

    const compatible = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(oldSeed) });
    compatible.restart();
    expect(compatible.state.food).toEqual(continued.state.food);
  });

  it('returns defensive snapshots', () => {
    const engine = makeEngine({ width: 10, height: 10 });
    const snapshot = engine.state;
    const head = snapshot.snake[0] as { x: number; y: number };
    head.x = 99;

    expect(headOf(engine)).toEqual({ x: 5, y: 5 });
  });

  it('rejects invalid boards and starting layouts', () => {
    expect(() => makeEngine({ width: 3, height: 10 })).toThrow(/at least 4x4/);
    expect(() => makeEngine({ initialLength: 1 })).toThrow(/at least 2 segments/);
    expect(() =>
      makeEngine({
        width: 5,
        height: 5,
        initialSnake: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
        ],
      }),
    ).toThrow(/contiguous/);
    expect(() => makeEngine({ width: 5, height: 5, initialFood: { x: 5, y: 0 } })).toThrow(
      /food is out of bounds/,
    );
    expect(() => makeEngine({ initialLength: 21 })).toThrow(/layout is out of bounds/);
    expect(() => makeEngine({ initialSnake: [] })).toThrow(/at least two cells/);
    expect(() =>
      makeEngine({
        initialSnake: [
          { x: 5, y: 5 },
          { x: 6, y: 5 },
          { x: 7, y: 5 },
        ],
        initialDirection: 'right',
      }),
    ).toThrow(/points into the snake/);
    expect(() =>
      makeEngine({
        initialSnake: [
          { x: 5, y: 5 },
          { x: 6, y: 5 },
          { x: 7, y: 5 },
        ],
        initialFood: { x: 5, y: 5 },
      }),
    ).toThrow(/overlap the snake/);
  });

  it('produces the same food placement with the same seed', () => {
    const first = createSeededRng(7);
    const second = createSeededRng(7);
    const a = new SnakeEngine({ rng: first });
    const b = new SnakeEngine({ rng: second });

    expect(a.state.food).toEqual(b.state.food);
    expect(a.state.food).not.toBeNull();
  });

  it('keeps the snake fully inside the board for each starting direction', () => {
    for (const direction of ['up', 'right', 'down', 'left'] satisfies Direction[]) {
      const engine = makeEngine({
        width: 8,
        height: 8,
        initialLength: 4,
        initialDirection: direction,
      });
      for (const cell of engine.state.snake) {
        expect(cell.x).toBeGreaterThanOrEqual(0);
        expect(cell.x).toBeLessThan(8);
        expect(cell.y).toBeGreaterThanOrEqual(0);
        expect(cell.y).toBeLessThan(8);
      }
    }
  });
});

describe('SnakeEngine.setConfig', () => {
  it('rejects a board size change without touching config or round state', () => {
    const engine = makeEngine({
      width: 10,
      height: 10,
      initialFood: { x: 6, y: 5 },
    });
    engine.start();
    expect(engine.step()).toBe('ate');
    const before = engine.state;

    for (const sizeChange of [{ width: 12 }, { height: 12 }]) {
      expect(() =>
        engine.setConfig({
          ...DEFAULT_SNAKE_CONFIG,
          width: 10,
          height: 10,
          initialStepMs: 100,
          minStepMs: 50,
          ...sizeChange,
        }),
      ).toThrow(/board size cannot change/);
      expect(engine.state).toEqual(before);
    }

    engine.restart();
    expect(engine.state.status).toBe('ready');
    expect(engine.state.score).toBe(0);
    expect(engine.state.stepMs).toBe(150);
    expect(engine.state.baseStepMs).toBe(150);
  });

  it('rolls back an invalid config and keeps the previous pacing on restart', () => {
    const engine = makeEngine({
      width: 10,
      height: 10,
      initialFood: { x: 6, y: 5 },
    });
    engine.start();
    expect(engine.step()).toBe('ate');
    const before = engine.state;

    expect(() =>
      engine.setConfig({
        ...DEFAULT_SNAKE_CONFIG,
        width: 10,
        height: 10,
        minStepMs: 200,
      }),
    ).toThrow(/step timing is invalid/);
    expect(engine.state).toEqual(before);

    engine.restart();
    expect(engine.state.status).toBe('ready');
    expect(engine.state.score).toBe(0);
    expect(engine.state.stepMs).toBe(150);
    expect(engine.state.baseStepMs).toBe(150);
    engine.start();
    expect(engine.step()).toBe('ate');
    expect(engine.state.stepMs).toBe(144);
  });

  it('rolls back when the new config cannot build a valid layout', () => {
    const engine = makeEngine({ width: 4, height: 4 });
    const before = engine.state;

    expect(() =>
      engine.setConfig({
        ...DEFAULT_SNAKE_CONFIG,
        width: 4,
        height: 4,
        initialLength: 5,
      }),
    ).toThrow(/layout is out of bounds/);
    expect(engine.state).toEqual(before);

    engine.restart();
    expect(engine.state.snake).toHaveLength(3);
    expect(engine.state.baseStepMs).toBe(150);
  });
});

describe('SnakeEngine snapshot and restore', () => {
  function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
  }

  function midRunEngine(): SnakeEngine {
    const engine = new SnakeEngine({
      width: 20,
      height: 20,
      initialLength: 3,
      initialStepMs: 120,
      minStepMs: 50,
      speedUpMs: 10,
      scorePerFood: 25,
      initialSnake: [
        { x: 10, y: 10 },
        { x: 9, y: 10 },
        { x: 8, y: 10 },
      ],
      initialDirection: 'right',
      initialFood: { x: 11, y: 10 },
      rng: createSeededRng(2024),
    });
    engine.start();
    expect(engine.step()).toBe('ate');
    expect(engine.turn('up')).toBe(true);
    expect(engine.turn('left')).toBe(true);
    return engine;
  }

  it('continues a running round in a fresh engine field for field', () => {
    const engine = midRunEngine();
    const saved = clone(engine.snapshot());
    const restored = SnakeEngine.fromSnapshot(saved);

    expect(restored.state).toEqual(engine.state);
    expect(restored.snapshot()).toEqual(engine.snapshot());
    expect(restored.snapshot()).toMatchObject({
      status: 'running',
      score: 25,
      stepMs: 110,
      direction: 'right',
      turnQueue: ['up', 'left'],
      config: {
        width: 20,
        height: 20,
        initialLength: 3,
        initialStepMs: 120,
        minStepMs: 50,
        speedUpMs: 10,
        scorePerFood: 25,
      },
    });

    const results: string[] = [];
    for (let index = 0; index < 2; index += 1) {
      const expected = engine.step();
      const actual = restored.step();
      expect(actual).toBe(expected);
      results.push(actual);
      expect(restored.state).toEqual(engine.state);
      expect(restored.snapshot()).toEqual(engine.snapshot());
    }
    expect(results).toEqual(['moved', 'moved']);
    expect(engine.turn('up')).toBe(true);
    expect(restored.turn('up')).toBe(true);
    for (let index = 0; index < 9; index += 1) {
      const expected = engine.step();
      const actual = restored.step();
      expect(actual).toBe(expected);
      expect(restored.state).toEqual(engine.state);
      expect(restored.snapshot()).toEqual(engine.snapshot());
    }
    expect(restored.state.status).toBe('running');

    // Restored engines also restart from the same initial layout and RNG.
    engine.restart();
    restored.restart();
    expect(restored.state).toEqual(engine.state);
    expect(restored.snapshot()).toEqual(engine.snapshot());
  });

  it('restores paused status, queued turns and a switched difficulty config', () => {
    const engine = new SnakeEngine({
      width: 10,
      height: 10,
      initialFood: { x: 6, y: 5 },
      rng: createSeededRng(1),
    });
    engine.setConfig(
      {
        ...DEFAULT_SNAKE_CONFIG,
        width: 10,
        height: 10,
        initialLength: 3,
        initialStepMs: 90,
        minStepMs: 40,
        speedUpMs: 5,
        scorePerFood: 20,
      },
      2025,
    );
    engine.start();
    expect(engine.step()).toBe('ate');
    expect(engine.turn('up')).toBe(true);
    engine.pause();

    const restored = SnakeEngine.fromSnapshot(clone(engine.snapshot()));
    expect(restored.state).toMatchObject({
      status: 'paused',
      score: 20,
      stepMs: 85,
      baseStepMs: 90,
    });
    expect(restored.state).toEqual(engine.state);
    expect(restored.snapshot()).toEqual(engine.snapshot());
    expect(restored.snapshot().turnQueue).toEqual(['up']);

    expect(restored.step()).toBe('idle');
    expect(engine.step()).toBe('idle');
    engine.resume();
    restored.resume();
    expect(restored.step()).toBe(engine.step());
    expect(restored.state).toEqual(engine.state);

    engine.restart(2025);
    restored.restart(2025);
    expect(restored.state).toEqual(engine.state);
    expect(restored.state.stepMs).toBe(90);
    expect(restored.state.baseStepMs).toBe(90);
    expect(restored.state.food).toEqual({ x: 6, y: 5 });
  });

  it('restores default-layout rounds and their opening food roll', () => {
    const engine = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(7) });
    const twin = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(7) });
    expect(engine.state).toEqual(twin.state);
    engine.start();
    engine.step();

    const restored = SnakeEngine.fromSnapshot(clone(engine.snapshot()));
    expect(restored.state).toEqual(engine.state);
    expect(restored.snapshot()).toEqual(engine.snapshot());
    expect(restored.snapshot().initialSnake).toBeNull();
    expect(restored.snapshot().initialFood).toBeNull();

    engine.restart();
    restored.restart();
    expect(restored.state).toEqual(engine.state);
    expect(restored.snapshot()).toEqual(engine.snapshot());

    engine.restart(0);
    restored.restart(0);
    expect(restored.state).toEqual(engine.state);
    expect(restored.snapshot()).toEqual(engine.snapshot());
  });

  it('captures seeded RNG progress so the next food spawn matches', () => {
    const engine = new SnakeEngine({
      width: 20,
      height: 20,
      initialFood: { x: 11, y: 10 },
      rng: createSeededRng(7),
    });
    engine.start();
    const beforeEat = SnakeEngine.fromSnapshot(clone(engine.snapshot()));

    expect(engine.step()).toBe('ate');
    expect(beforeEat.step()).toBe('ate');
    expect(engine.state.food).toEqual({ x: 4, y: 0 });
    expect(beforeEat.state.food).toEqual(engine.state.food);
    expect(beforeEat.state).toEqual(engine.state);
    expect(beforeEat.snapshot()).toEqual(engine.snapshot());

    const rng = createSeededRng(2024);
    for (let index = 0; index < 3; index += 1) {
      rng();
    }
    const savedState = rng.getState();
    const expected = [rng(), rng(), rng()];
    const resumed = createSeededRng(0);
    resumed.setState(savedState);
    expect([resumed(), resumed(), resumed()]).toEqual(expected);
  });

  it('validates ready-state fields against a fresh reset', () => {
    const engine = new SnakeEngine({ width: 10, height: 10, rng: createSeededRng(11) });
    const saved = clone(engine.snapshot());
    const restored = SnakeEngine.fromSnapshot(saved);
    expect(restored.snapshot()).toEqual(engine.snapshot());
    engine.start();
    restored.start();
    expect(restored.step()).toBe(engine.step());
    expect(restored.state).toEqual(engine.state);

    const readyBase = saved as unknown as Record<string, unknown>;
    const expectReadyRejected = (
      mutate: (copy: Record<string, unknown>) => void,
    ): void => {
      const copy = clone(readyBase);
      mutate(copy);
      expect(() => SnakeEngine.fromSnapshot(copy)).toThrow(/ready state/);
    };
    expectReadyRejected((copy) => {
      copy.score = 10;
    });
    expectReadyRejected((copy) => {
      copy.stepMs = 144;
    });
    expectReadyRejected((copy) => {
      copy.turnQueue = ['up'];
    });
  });

  it('rejects malformed snapshots and opaque RNGs', () => {
    const engine = new SnakeEngine({
      width: 20,
      height: 20,
      initialFood: { x: 11, y: 10 },
      rng: createSeededRng(7),
    });
    engine.start();
    expect(engine.step()).toBe('ate');
    const base = clone(engine.snapshot()) as unknown as Record<string, unknown>;

    const expectRejected = (mutate: (copy: Record<string, unknown>) => void): void => {
      const copy = clone(base);
      mutate(copy);
      expect(() => SnakeEngine.fromSnapshot(copy)).toThrow();
    };

    expect(() => SnakeEngine.fromSnapshot(null)).toThrow(/must be an object/);
    expect(() => SnakeEngine.fromSnapshot([])).toThrow(/must be an object/);
    expect(() => SnakeEngine.fromSnapshot({ ...base, initialSnake: undefined })).toThrow();
    expect(() => SnakeEngine.fromSnapshot({ ...base, initialFood: undefined })).toThrow();
    expect(() => SnakeEngine.fromSnapshot({ ...base, food: undefined })).toThrow();
    expectRejected((copy) => {
      copy.config = 'nope';
    });
    expectRejected((copy) => {
      copy.config = { ...(copy.config as object), width: 3 };
    });
    expectRejected((copy) => {
      copy.config = { ...(copy.config as object), minStepMs: 1_000 };
    });
    expectRejected((copy) => {
      copy.snake = [{ x: 99, y: 0 }, { x: 98, y: 0 }];
    });
    expectRejected((copy) => {
      copy.snake = [{ x: 1, y: 1 }, { x: 1, y: 1 }];
    });
    expectRejected((copy) => {
      copy.snake = [{ x: 3, y: 3 }, { x: 1, y: 1 }];
    });
    expectRejected((copy) => {
      copy.snake = [{ x: 1, y: 1 }];
    });
    expectRejected((copy) => {
      copy.food = null;
    });
    expectRejected((copy) => {
      copy.food = { x: 10, y: 10 };
    });
    expectRejected((copy) => {
      copy.food = { x: 20, y: 20 };
    });
    expectRejected((copy) => {
      copy.direction = 'north';
    });
    expectRejected((copy) => {
      copy.status = 'frozen';
    });
    expectRejected((copy) => {
      copy.turnQueue = ['up', 'left', 'down'];
    });
    expectRejected((copy) => {
      copy.turnQueue = ['left'];
    });
    expectRejected((copy) => {
      copy.turnQueue = ['up', 'up'];
    });
    expectRejected((copy) => {
      copy.rngState = -1;
    });
    expectRejected((copy) => {
      copy.rngState = 1.5;
    });
    expectRejected((copy) => {
      copy.rngState = '7';
    });
    expectRejected((copy) => {
      copy.score = -1;
    });
    expectRejected((copy) => {
      copy.stepMs = 0;
    });
    expectRejected((copy) => {
      copy.stepMs = 1;
    });
    expectRejected((copy) => {
      copy.stepMs = 1_000;
    });
    expectRejected((copy) => {
      copy.initialSnake = [{ x: 20, y: 0 }, { x: 19, y: 0 }];
    });
    expectRejected((copy) => {
      copy.initialFood = { x: 20, y: 20 };
    });
    expectRejected((copy) => {
      copy.initialDirection = 'sideways';
    });
    expectRejected((copy) => {
      copy.snake = 'nope';
    });

    const opaque = new SnakeEngine({ width: 10, height: 10, rng: () => 0 });
    expect(() => opaque.snapshot()).toThrow(/seeded RNG/);

    const mutable = clone(engine.snapshot()) as unknown as {
      snake: Array<{ x: number; y: number }>;
      config: { width: number };
    };
    const restored = SnakeEngine.fromSnapshot(mutable);
    mutable.snake[0]!.x = 99;
    mutable.config.width = 99;
    expect(restored.state.snake[0]).toEqual({ x: 11, y: 10 });
    expect(restored.state.width).toBe(20);

    const defensive = engine.snapshot();
    const head = defensive.snake[0] as { x: number; y: number };
    head.x = 99;
    (defensive.config as unknown as { width: number }).width = 99;
    expect(engine.state.snake[0]).toEqual({ x: 11, y: 10 });
    expect(engine.state.width).toBe(20);
  });
});

/**
 * The snake capture script pins seed 7, the first fruit at (11,10) and three
 * fixed ticks. These values are what `after-snake-playing.png` draws; changing
 * the engine's food spawn order without re-capturing the committed PNG fails
 * here.
 */
describe('deterministic screenshot scenario', () => {
  const SCREENSHOT_SEED = 7;
  const SCREENSHOT_TICKS = 3;
  const FIRST_FRUIT = { x: 11, y: 10 };

  function advanceScreenshotRun(seed = SCREENSHOT_SEED): SnakeEngine {
    const engine = new SnakeEngine({
      rng: createSeededRng(seed),
      initialFood: FIRST_FRUIT,
    });
    engine.start();
    for (let index = 0; index < SCREENSHOT_TICKS; index += 1) {
      engine.step();
    }
    return engine;
  }

  it('reaches the same snake, next fruit and HUD state on the same seed and ticks', () => {
    const first = advanceScreenshotRun();
    const second = advanceScreenshotRun();

    expect(second.state).toEqual(first.state);
    expect(first.state).toMatchObject({
      status: 'running',
      direction: 'right',
      score: 10,
      stepMs: 144,
    });
    expect(first.state.snake).toEqual([
      { x: 13, y: 10 },
      { x: 12, y: 10 },
      { x: 11, y: 10 },
      { x: 10, y: 10 },
    ]);
    // The first fruit is fixed; this next fruit is the seeded RNG result.
    expect(first.state.food).toEqual({ x: 4, y: 0 });
  });

  it('moves the next fruit with a different seed, so the capture depends on it', () => {
    const screenshotRun = advanceScreenshotRun();
    const otherSeed = advanceScreenshotRun(1);

    expect(screenshotRun.state.food).toEqual({ x: 4, y: 0 });
    expect(otherSeed.state.food).toEqual({ x: 12, y: 12 });
    expect(otherSeed.state.food).not.toEqual(screenshotRun.state.food);
    expect(otherSeed.state.score).toBe(10);
  });
});
