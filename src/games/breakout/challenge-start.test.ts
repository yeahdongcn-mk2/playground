// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioService } from '../../core/audio';
import type { GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import {
  createSeededRng,
  type BreakoutEngine,
  type BreakoutSnapshot,
} from './engine';
import { breakoutGame } from './index';

/**
 * Challenge-start wiring for Breakout.
 *
 * The test mounts through the real game module (so the optional `start`
 * pass-through from `index.ts` to `view.ts` is exercised) and clicks the real
 * overlay button to serve. The serve direction is the first value the engine
 * draws from its RNG, so the post-serve snapshot proves the challenge seed is
 * wired and that two fresh openings of one start are identical. The Canvas 2D
 * runtime and the scene are the immediate-ready seams the regular view test uses.
 */

const sceneState = vi.hoisted(() => ({
  engine: null as BreakoutEngine | null,
}));

vi.mock('./scene', () => ({
  BreakoutScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: BreakoutEngine,
      callbacks: { onReady?: () => void },
    ) {
      sceneState.engine = engine;
      this.onReady = callbacks.onReady;
      queueMicrotask(() => this.onReady?.());
    }

    attach(): void {}

    update(): void {}

    resize(): void {}

    keyDown(): void {}

    keyUp(): void {}

    pointerDown(): void {}

    pointerMove(): void {}

    pointerUp(): void {}

    pointerLeave(): void {}

    notifyReady(): void {
      this.onReady?.();
    }

    requestFixedSteps(): void {}

    releaseInput(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../engine/canvas2d', () => ({
  createCanvas2D: (config: { onReady?: () => void }) => {
    const ready = Promise.resolve();
    queueMicrotask(() => config.onReady?.());
    return {
      width: 480,
      height: 720,
      time: { now: 0 },
      ready,
      pause: (): void => {},
      resume: (): void => {},
      destroy: (): void => {},
    };
  },
}));

interface Opening {
  readonly before: BreakoutSnapshot;
  readonly after: BreakoutSnapshot;
}

class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function createServices(store: MemoryStore): GameServices {
  return {
    storage: new StorageService(store),
    audio: { play: vi.fn(), unlock: vi.fn() } as unknown as AudioService,
    reduceMotion: false,
  };
}

/**
 * Mount a fresh game, capture the pre-serve state, press the real primary
 * button and capture the running state. The handle is always torn down.
 */
async function mountFresh(
  start?: GameStart,
  hash = '#/games/breakout',
): Promise<Opening> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await breakoutGame.mount(
    root,
    createServices(new MemoryStore()),
    new AbortController().signal,
    start,
  );
  try {
    const engine = sceneState.engine;
    if (!engine) {
      throw new Error('Expected the mocked scene to receive the engine');
    }
    const before = engine.state;
    const primary = root.querySelector<HTMLButtonElement>(
      '[data-testid="overlay"] [data-action="primary"]',
    );
    if (!primary) {
      throw new Error('Expected the overlay primary button');
    }
    primary.click();
    return { before, after: engine.state };
  } finally {
    handle.destroy();
    root.remove();
    sceneState.engine = null;
  }
}

beforeEach(() => {
  window.location.hash = '#/games/breakout';
});

afterEach(() => {
  window.location.hash = '';
  document.body.replaceChildren();
  sceneState.engine = null;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('breakout challenge start', () => {
  it('opens the same pure state twice for one challenge start', async () => {
    const start: GameStart = {
      seed: 20_261_206,
      config: { difficulty: 'normal' },
    };

    const first = await mountFresh(start);
    const second = await mountFresh(start);

    expect(second).toEqual(first);
    expect(first.after.status).toBe('running');
    expect(first.after.ball.attached).toBe(false);
    expect(first.after.ball.vx).not.toBe(0);
  });

  it('opens a different serve when the challenge seed changes', async () => {
    const first = await mountFresh({ seed: 1, config: { difficulty: 'normal' } });
    const second = await mountFresh({ seed: 7, config: { difficulty: 'normal' } });

    expect(first.after.ball.vx).toBeGreaterThan(0);
    expect(second.after.ball.vx).toBeLessThan(0);
  });

  it('lets the challenge seed win over the debug seed', async () => {
    const debugOpening = await mountFresh(
      undefined,
      '#/games/breakout?debug=1&seed=1',
    );

    const start: GameStart = { seed: 7, config: { difficulty: 'easy' } };
    const debugStartOpening = await mountFresh(
      start,
      '#/games/breakout?debug=1&seed=1',
    );
    const plainStartOpening = await mountFresh(start);

    expect(debugOpening.after.ball.vx).toBeGreaterThan(0);
    expect(debugStartOpening).toEqual(plainStartOpening);
    expect(debugStartOpening.after.ball.vx).toBeLessThan(0);
  });

  it('seeds an ordinary opening from the default random source', async () => {
    vi.stubEnv('DEV', false);

    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const random = vi.spyOn(Math, 'random');
    random.mockReturnValueOnce(0.1);
    const left = await mountFresh();

    random.mockReturnValueOnce(0.9);
    const right = await mountFresh();

    expect(now).toHaveBeenCalled();
    expect(random).toHaveBeenCalled();
    // An ordinary round now draws one seed from the default random source and
    // hands it to the engine; the serve direction still comes from that seed,
    // and the settlement records the same value.
    const direction = (draw: number): number => {
      const seed = (1_700_000_000_000 ^ Math.floor(draw * 0xffffffff)) >>> 0;
      return createSeededRng(seed)() < 0.5 ? -1 : 1;
    };
    expect(left.after.ball.vx).toBeLessThan(0);
    expect(right.after.ball.vx).toBeGreaterThan(0);
    expect(Math.sign(left.after.ball.vx)).toBe(direction(0.1));
    expect(Math.sign(right.after.ball.vx)).toBe(direction(0.9));
  });

  it('does not read the default random source for a challenge start', async () => {
    vi.stubEnv('DEV', false);

    const random = vi.spyOn(Math, 'random');

    await mountFresh({ seed: 7, config: { difficulty: 'hard' } });

    expect(random).not.toHaveBeenCalled();
  });

  it('applies the start config difficulty to every tier', async () => {
    const tiers = [
      { difficulty: 'easy', lives: 5, paddleWidth: 128, ballSpeed: 280 },
      { difficulty: 'normal', lives: 3, paddleWidth: 96, ballSpeed: 320 },
      { difficulty: 'hard', lives: 2, paddleWidth: 72, ballSpeed: 380 },
    ] as const;

    for (const tier of tiers) {
      const opening = await mountFresh({
        seed: 7,
        config: { difficulty: tier.difficulty },
      });
      expect(opening.before.lives).toBe(tier.lives);
      expect(opening.before.paddle.width).toBe(tier.paddleWidth);
      expect(opening.before.ballSpeed).toBe(tier.ballSpeed);
      expect(opening.after.lives).toBe(tier.lives);
    }
  });

  it('uses start.config over local preference, never writes on entry or restart, and writes an explicit switch', async () => {
    const store = new MemoryStore();
    const storageKey = 'playground:v1:breakout.difficulty';
    store.setItem(storageKey, 'normal');
    window.location.hash = '#/games/breakout?debug=1&seed=99';
    const root = document.createElement('div');
    document.body.append(root);
    const start: GameStart = { seed: 7, config: { difficulty: 'hard' } };
    const handle = await breakoutGame.mount(
      root,
      createServices(store),
      new AbortController().signal,
      start,
    );

    const pressedTier = (): string | null | undefined =>
      root
        .querySelector('[data-testid="difficulty-selector"] [aria-pressed="true"]')
        ?.getAttribute('data-difficulty');
    const button = <T extends HTMLButtonElement>(selector: string): T => {
      const element = root.querySelector<T>(selector);
      if (!element) {
        throw new Error(`Expected ${selector}`);
      }
      return element;
    };

    try {
      expect(sceneState.engine?.state).toMatchObject({
        lives: 2,
        ballSpeed: 380,
        status: 'ready',
      });
      expect(sceneState.engine?.state.paddle.width).toBe(72);
      expect(pressedTier()).toBe('hard');
      expect(store.getItem(storageKey)).toBe('normal');

      button('[data-testid="overlay"] [data-action="primary"]').click();
      expect(sceneState.engine?.state.status).toBe('running');

      button('[data-testid="restart-button"]').click();
      expect(sceneState.engine?.state).toMatchObject({
        lives: 2,
        ballSpeed: 380,
      });
      expect(sceneState.engine?.state.paddle.width).toBe(72);
      expect(pressedTier()).toBe('hard');
      expect(store.getItem(storageKey)).toBe('normal');

      button('[data-testid="difficulty-selector"] [data-difficulty="easy"]').click();
      expect(pressedTier()).toBe('easy');
      expect(sceneState.engine?.state).toMatchObject({
        status: 'ready',
        lives: 5,
        ballSpeed: 280,
      });
      expect(sceneState.engine?.state.paddle.width).toBe(128);
      expect(store.getItem(storageKey)).toBe('easy');
    } finally {
      handle.destroy();
      root.remove();
      sceneState.engine = null;
    }
  });

  it('does not write local preference when a start round finishes', async () => {
    const store = new MemoryStore();
    const storageKey = 'playground:v1:breakout.difficulty';
    store.setItem(storageKey, 'easy');
    window.location.hash = '#/games/breakout?debug=1&lives=1&ball=240,700,0,600';
    const root = document.createElement('div');
    document.body.append(root);
    const handle = await breakoutGame.mount(
      root,
      createServices(store),
      new AbortController().signal,
      { seed: 7, config: { difficulty: 'hard' } },
    );
    try {
      const engine = sceneState.engine;
      if (!engine) {
        throw new Error('Expected the mocked scene to receive the engine');
      }
      const primary = root.querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      );
      if (!primary) {
        throw new Error('Expected the overlay primary button');
      }
      primary.click();
      for (let step = 0; step < 2_000 && engine.currentStatus !== 'gameover'; step += 1) {
        engine.update(1000 / 120);
      }
      expect(engine.currentStatus).toBe('gameover');
      expect(store.getItem(storageKey)).toBe('easy');
    } finally {
      handle.destroy();
      root.remove();
      sceneState.engine = null;
    }
  });

  it('shows the start tier best score without overwriting the local preference', async () => {
    const store = new MemoryStore();
    const storageKey = 'playground:v1:breakout.difficulty';
    const bestKey = (tier: string): string =>
      `playground:v1:breakout.best.${tier}`;
    store.setItem(bestKey('easy'), '120');
    store.setItem(bestKey('normal'), '45');
    store.setItem(bestKey('hard'), '90');
    window.location.hash = '#/games/breakout?debug=1&seed=99';

    const mountAndRead = async (
      start: GameStart,
      preference: string,
    ): Promise<{ readonly best: string | null | undefined; readonly pressed: string | null | undefined }> => {
      store.setItem(storageKey, preference);
      const root = document.createElement('div');
      document.body.append(root);
      const handle = await breakoutGame.mount(
        root,
        createServices(store),
        new AbortController().signal,
        start,
      );
      try {
        return {
          best: root.querySelector('[data-testid="best"]')?.textContent,
          pressed: root
            .querySelector(
              '[data-testid="difficulty-selector"] [aria-pressed="true"]',
            )
            ?.getAttribute('data-difficulty'),
        };
      } finally {
        handle.destroy();
        root.remove();
        sceneState.engine = null;
      }
    };

    const challenge = await mountAndRead(
      { seed: 7, config: { difficulty: 'hard' } },
      'normal',
    );
    expect(challenge).toEqual({ best: '90', pressed: 'hard' });
    expect(store.getItem(storageKey)).toBe('normal');

    const daily = await mountAndRead(
      { seed: 7, config: { difficulty: 'normal' }, daily: '1970-01-04' },
      'hard',
    );
    expect(daily).toEqual({ best: '45', pressed: 'normal' });
    expect(store.getItem(storageKey)).toBe('hard');
  });
});
