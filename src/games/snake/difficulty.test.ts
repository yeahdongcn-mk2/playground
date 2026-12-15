import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SNAKE_DIFFICULTY,
  SNAKE_DIFFICULTIES,
  SNAKE_DIFFICULTY_CONFIGS,
  snakeConfigForDifficulty,
  type SnakeDifficulty,
} from './difficulty';
import { DEFAULT_SNAKE_CONFIG, SnakeEngine, type SnakeConfig } from './engine';

describe('snake difficulty table', () => {
  it('defines the exact pacing values for all three tiers', () => {
    expect(SNAKE_DIFFICULTIES).toEqual(['easy', 'normal', 'hard']);
    expect(DEFAULT_SNAKE_DIFFICULTY).toBe('normal');

    const expected: Record<
      SnakeDifficulty,
      Pick<SnakeConfig, 'initialStepMs' | 'minStepMs' | 'speedUpMs'>
    > = {
      easy: { initialStepMs: 190, minStepMs: 95, speedUpMs: 5 },
      normal: { initialStepMs: 150, minStepMs: 70, speedUpMs: 6 },
      hard: { initialStepMs: 115, minStepMs: 55, speedUpMs: 7 },
    };
    for (const tier of SNAKE_DIFFICULTIES) {
      expect(SNAKE_DIFFICULTY_CONFIGS[tier]).toMatchObject(expected[tier]);
    }
  });

  it('keeps normal identical to the engine default config', () => {
    expect(SNAKE_DIFFICULTY_CONFIGS.normal).toBe(DEFAULT_SNAKE_CONFIG);
    expect(SNAKE_DIFFICULTY_CONFIGS.normal).toEqual(DEFAULT_SNAKE_CONFIG);
  });

  it('keeps board size, starting length and scoring identical across tiers', () => {
    const invariant = {
      width: DEFAULT_SNAKE_CONFIG.width,
      height: DEFAULT_SNAKE_CONFIG.height,
      initialLength: DEFAULT_SNAKE_CONFIG.initialLength,
      scorePerFood: DEFAULT_SNAKE_CONFIG.scorePerFood,
    };
    for (const tier of SNAKE_DIFFICULTIES) {
      expect(SNAKE_DIFFICULTY_CONFIGS[tier]).toMatchObject(invariant);
      expect(snakeConfigForDifficulty(tier)).toBe(
        SNAKE_DIFFICULTY_CONFIGS[tier],
      );
    }
  });

  it('falls back to normal for unknown difficulty values', () => {
    for (const invalid of [undefined, null, '', 'insane', 'EASY', 1]) {
      expect(snakeConfigForDifficulty(invalid)).toBe(DEFAULT_SNAKE_CONFIG);
    }
  });
});

/**
 * Deterministic RNG that places each spawned fruit directly ahead along
 * row 10, starting at x = 12 (the first fruit is pinned at x = 11). This lets
 * a test eat repeatedly without depending on Math.random or on the fruit
 * spawning elsewhere on the board.
 */
function createRowRng(getEngine: () => SnakeEngine): () => number {
  let nextX = 12;
  return () => {
    const state = getEngine().state;
    const targetX = nextX;
    nextX += 1;
    const occupied = new Set(
      state.snake.map((cell) => `${cell.x},${cell.y}`),
    );
    let desiredIndex = -1;
    let freeCount = 0;
    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        if (occupied.has(`${x},${y}`)) {
          continue;
        }
        if (x === targetX && y === 10) {
          desiredIndex = freeCount;
        }
        freeCount += 1;
      }
    }
    if (desiredIndex < 0 || freeCount === 0) {
      return 0;
    }
    return (desiredIndex + 0.5) / freeCount;
  };
}

function createEngine(
  tier: SnakeDifficulty,
  rng: () => number,
): SnakeEngine {
  return new SnakeEngine({
    ...SNAKE_DIFFICULTY_CONFIGS[tier],
    rng,
    initialFood: { x: 11, y: 10 },
  });
}

describe('snake difficulty pacing', () => {
  it('starts each tier at its initial stepMs and speeds up by speedUpMs after food', () => {
    for (const tier of SNAKE_DIFFICULTIES) {
      const config = SNAKE_DIFFICULTY_CONFIGS[tier];
      let engine: SnakeEngine | null = null;
      engine = createEngine(tier, () => {
        // The first eat spawns x = 12; this test only needs one more apple.
        const state = engine!.state;
        const occupied = new Set(
          state.snake.map((cell) => `${cell.x},${cell.y}`),
        );
        let desiredIndex = -1;
        let freeCount = 0;
        for (let y = 0; y < state.height; y += 1) {
          for (let x = 0; x < state.width; x += 1) {
            if (occupied.has(`${x},${y}`)) {
              continue;
            }
            if (x === 12 && y === 10) {
              desiredIndex = freeCount;
            }
            freeCount += 1;
          }
        }
        return desiredIndex < 0 ? 0 : (desiredIndex + 0.5) / freeCount;
      });
      engine.start();
      expect(engine.state.stepMs).toBe(config.initialStepMs);
      expect(engine.step()).toBe('ate');
      expect(engine.state.stepMs).toBe(
        config.initialStepMs - config.speedUpMs,
      );
    }
  });

  it.each(SNAKE_DIFFICULTIES)(
    'clamps the %s tier speed at its minStepMs',
    (tier) => {
      const config = SNAKE_DIFFICULTY_CONFIGS[tier];
      const eatsToClamp =
        Math.floor(
          (config.initialStepMs - config.minStepMs) / config.speedUpMs,
        ) + 1;
      // A wider board leaves room for every eat along row 10; the pacing
      // fields under test are still the tier's exact values.
      const width = 2 * (eatsToClamp + 4);
      const height = config.height;
      const headStart = Math.floor(width / 2);
      const foodY = Math.floor(height / 2);
      expect(
        config.initialStepMs - eatsToClamp * config.speedUpMs,
      ).toBeLessThan(config.minStepMs);
      let engine: SnakeEngine | null = null;
      const rng = (): number => {
        const state = engine!.state;
        const occupied = new Set(
          state.snake.map((cell) => `${cell.x},${cell.y}`),
        );
        let freeCount = 0;
        let desiredIndex = -1;
        const nextX = headStart + 1 + Math.floor(state.snake.length - 3);
        for (let y = 0; y < state.height; y += 1) {
          for (let x = 0; x < state.width; x += 1) {
            if (occupied.has(`${x},${y}`)) {
              continue;
            }
            if (x === nextX && y === foodY) {
              desiredIndex = freeCount;
            }
            freeCount += 1;
          }
        }
        return desiredIndex < 0 || freeCount === 0
          ? 0
          : (desiredIndex + 0.5) / freeCount;
      };
      engine = new SnakeEngine({
        ...config,
        width,
        height,
        rng,
        initialFood: { x: headStart + 1, y: foodY },
      });
      engine.start();
      const steps: number[] = [engine.state.stepMs];
      for (let eats = 1; eats <= eatsToClamp + 1; eats += 1) {
        expect(engine.step()).toBe('ate');
        steps.push(engine.state.stepMs);
      }
      expect(steps[0]).toBe(config.initialStepMs);
      for (let eats = 1; eats <= eatsToClamp; eats += 1) {
        expect(steps[eats]).toBe(
          Math.max(
            config.minStepMs,
            config.initialStepMs - eats * config.speedUpMs,
          ),
        );
      }
      expect(steps[eatsToClamp]).toBe(config.minStepMs);
      // One more eat stays clamped at minStepMs instead of dropping below it.
      expect(steps[eatsToClamp + 1]).toBe(config.minStepMs);
      expect(engine.state.stepMs).toBe(config.minStepMs);
    },
  );

  it('pins the normal tier to the existing 144ms after one fruit', () => {
    let engine!: SnakeEngine;
    engine = createEngine('normal', createRowRng(() => engine));
    engine.start();
    expect(engine.state.stepMs).toBe(150);
    expect(engine.step()).toBe('ate');
    expect(engine.state.stepMs).toBe(144);
  });

  it('reapplies a tier config and resets the round to its initial state', () => {
    let engine!: SnakeEngine;
    engine = createEngine('normal', createRowRng(() => engine));
    engine.start();
    expect(engine.step()).toBe('ate');
    expect(engine.state.score).toBe(10);
    expect(engine.state.snake).toHaveLength(4);

    engine.setConfig(SNAKE_DIFFICULTY_CONFIGS.easy, 42);
    expect(engine.state.status).toBe('ready');
    expect(engine.state.score).toBe(0);
    expect(engine.state.snake).toHaveLength(
      DEFAULT_SNAKE_CONFIG.initialLength,
    );
    expect(engine.state.stepMs).toBe(190);
    expect(engine.state.baseStepMs).toBe(190);
  });
});
