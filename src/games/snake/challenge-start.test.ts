// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { SnakeEngine } from './engine';
import { snakeGame } from './index';
import { mountSnake } from './snake-view';

/**
 * Challenge-start wiring for snake.
 *
 * A challenge opens the game through its normal `mount` entry point, so these
 * tests call `snakeGame.mount` rather than the view directly. The scene is
 * replaced with one recording stand-in (the same approach as the view tests),
 * which exposes the real engine the view constructed.
 */

const harness = vi.hoisted(() => ({
  engines: [] as SnakeEngine[],
}));

vi.mock('./scene', () => ({
  SnakeScene: class {
    private readonly callbacks: { onReady?: () => void };

    constructor(engine: SnakeEngine, callbacks: { onReady?: () => void }) {
      harness.engines.push(engine);
      this.callbacks = callbacks;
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
      this.callbacks.onReady?.();
    }
    resetRunState(): void {}
    requestFixedTicks(): void {}
    destroy(): void {}
  },
}));

vi.mock('../../engine/canvas2d', () => ({
  createCanvas2D: (config: {
    onKeyDown?: (event: KeyboardEvent) => void;
    onReady?: () => void;
    onResize?: (size: { width: number; height: number }) => void;
  }) => {
    const onKeyDown = (event: KeyboardEvent): void => config.onKeyDown?.(event);
    window.addEventListener('keydown', onKeyDown);
    config.onResize?.({ width: 480, height: 480 });
    queueMicrotask(() => config.onReady?.());
    return {
      width: 480,
      height: 480,
      pause: (): void => {},
      resume: (): void => {},
      destroy: (): void => {
        window.removeEventListener('keydown', onKeyDown);
      },
    };
  },
}));

/**
 * Keep the real view so a mount still builds the full game, but wrap its entry
 * point so the test can assert the game module forwarded `start` unchanged.
 */
vi.mock('./snake-view', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./snake-view')>();
  return { ...actual, mountSnake: vi.fn(actual.mountSnake) };
});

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

function createServices(): GameServices {
  const storage = new StorageService(new MemoryStore());
  return { storage, audio: new AudioService(storage), reduceMotion: true };
}

interface MountedSnake {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
  readonly engine: SnakeEngine;
}

/** The fixed start one challenge link would carry for both mounts. */
const START: GameStart = {
  seed: 0x1234abcd,
  config: { difficulty: 'normal' },
};

let mounted: MountedSnake[] = [];

async function mountSnakeGame(
  hash: string,
  start?: GameStart,
): Promise<MountedSnake> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await snakeGame.mount(
    root,
    createServices(),
    new AbortController().signal,
    start,
  );
  const engine = harness.engines.at(-1);
  if (!engine) {
    throw new Error('the snake view should construct one engine');
  }
  const view = { root, handle, engine };
  mounted.push(view);
  return view;
}

beforeEach(() => {
  harness.engines.length = 0;
  vi.mocked(mountSnake).mockClear();
});

afterEach(() => {
  for (const view of mounted) {
    view.handle.destroy();
    view.root.remove();
  }
  mounted = [];
  harness.engines.length = 0;
  document.body.replaceChildren();
  window.location.hash = '';
  vi.restoreAllMocks();
});

describe('snake challenge start', () => {
  it('opens the same initial state from the same start twice', async () => {
    const first = await mountSnakeGame('#/games/snake', START);
    const second = await mountSnakeGame('#/games/snake', START);

    // A fresh snapshot each time, but the RNG seed, starting snake and fruit
    // must match exactly.
    expect(second.engine.state).toEqual(first.engine.state);
  });

  it('opens a different first fruit for a different challenge seed', async () => {
    const first = await mountSnakeGame('#/games/snake', { ...START, seed: 1 });
    const second = await mountSnakeGame('#/games/snake', { ...START, seed: 2 });

    // The start seed, not a constant, chooses the opening fruit.
    expect(second.engine.state.food).not.toEqual(first.engine.state.food);
  });

  it('forwards the whole start to the view unchanged', async () => {
    const start: GameStart = {
      seed: 7,
      config: { difficulty: 'hard' },
    };

    await mountSnakeGame('#/games/snake', start);

    const call = vi.mocked(mountSnake).mock.calls.at(-1);
    expect(call?.[3]).toBe(start);
  });

  it('keeps the challenge seed ahead of the debug seed', async () => {
    const withDebugSeed = await mountSnakeGame(
      '#/games/snake?debug=1&seed=2',
      START,
    );
    const plain = await mountSnakeGame('#/games/snake', START);
    const debugOnly = await mountSnakeGame('#/games/snake?debug=1&seed=2');

    expect(withDebugSeed.engine.state).toEqual(plain.engine.state);
    // Without a challenge start the debug seed still picks its own opening.
    expect(debugOnly.engine.state).not.toEqual(plain.engine.state);
  });

  it('keeps the debug food seam when a start is given', async () => {
    const view = await mountSnakeGame('#/games/snake?debug=1&food=0,0', START);

    expect(view.engine.state.food).toEqual({ x: 0, y: 0 });
  });

  it('does not touch the random source when a start is given', async () => {
    const random = vi.spyOn(Math, 'random');

    await mountSnakeGame('#/games/snake', START);

    expect(random).not.toHaveBeenCalled();
  });
});

describe('snake default opening', () => {
  it('still seeds the round from the existing random source', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const now = vi.spyOn(Date, 'now');

    await mountSnakeGame('#/games/snake');

    expect(random).toHaveBeenCalled();
    expect(now).toHaveBeenCalled();
  });

  it('lets a different random draw change the opening', async () => {
    // Pin the clock: with a real clock the two mounts could land in the same
    // millisecond (or collide on one that happens to spawn the same fruit),
    // making the assertion below flaky. The fixed timestamp is one where the
    // two draws below are known to produce different openings.
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const random = vi.spyOn(Math, 'random');

    random.mockReturnValue(0);
    const first = await mountSnakeGame('#/games/snake');
    random.mockReturnValue(0.5);
    const second = await mountSnakeGame('#/games/snake');

    // The two draws produce different seeds, so the first fruit differs.
    expect(second.engine.state).not.toEqual(first.engine.state);
  });
});
