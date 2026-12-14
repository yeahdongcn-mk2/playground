// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../core/audio';
import type { Canvas2DConfig } from '../../engine/canvas2d';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { TetrisEngine } from './engine';
import { tetrisGame } from './index';
import { mountTetris } from './tetris-view';

/**
 * Challenge-start wiring for tetris.
 *
 * A challenge opens the game through its normal `mount` entry point, so these
 * tests call `tetrisGame.mount` rather than the view directly. The scene is
 * replaced with one recording stand-in (the same approach as the view tests),
 * which exposes the real engine the view constructed.
 */

const harness = vi.hoisted(() => ({
  engines: [] as TetrisEngine[],
}));

vi.mock('./scene', () => ({
  TetrisScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: TetrisEngine,
      callbacks: { onReady?: () => void },
    ) {
      harness.engines.push(engine);
      this.onReady = callbacks.onReady;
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

    resetRunState(): void {}

    flashClear(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../engine/canvas2d', () => ({
  createCanvas2D: (config: Canvas2DConfig) => {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-testid', 'game-canvas');
    config.parent.appendChild(canvas);
    const runtime = {
      canvas,
      width: 320,
      height: 640,
      time: { now: 0 },
      ready: Promise.resolve(),
      pause(): void {},
      resume(): void {},
      destroy(): void {
        canvas.remove();
      },
    };
    config.onResize?.({ width: runtime.width, height: runtime.height });
    queueMicrotask(() => config.onReady?.());
    return runtime;
  },
}));

/**
 * Keep the real view so a mount still builds the full game, but wrap its entry
 * point so the test can assert the game module forwarded `start` unchanged.
 */
vi.mock('./tetris-view', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./tetris-view')>();
  return { ...actual, mountTetris: vi.fn(actual.mountTetris) };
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

interface MountedTetris {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
  readonly engine: TetrisEngine;
}

/** The fixed start one challenge link would carry for both mounts. */
const START: GameStart = {
  seed: 0x0badf00d,
  config: { difficulty: 'hard' },
};

let mounted: MountedTetris[] = [];

async function mountTetrisGame(
  hash: string,
  start?: GameStart,
): Promise<MountedTetris> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await tetrisGame.mount(
    root,
    createServices(),
    new AbortController().signal,
    start,
  );
  const engine = harness.engines.at(-1);
  if (!engine) {
    throw new Error('the tetris view should construct one engine');
  }
  const view = { root, handle, engine };
  mounted.push(view);
  return view;
}

beforeEach(() => {
  harness.engines.length = 0;
  vi.mocked(mountTetris).mockClear();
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

describe('tetris challenge start', () => {
  it('opens the same initial state from the same start twice', async () => {
    const first = await mountTetrisGame('#/games/tetris', START);
    const second = await mountTetrisGame('#/games/tetris', START);

    // A fresh snapshot each time, but the seeded piece bag, active piece and
    // board must match exactly.
    expect(second.engine.state).toEqual(first.engine.state);
  });

  it('opens a different piece bag for a different challenge seed', async () => {
    const first = await mountTetrisGame('#/games/tetris', { ...START, seed: 1 });
    const second = await mountTetrisGame('#/games/tetris', { ...START, seed: 2 });

    // The start seed, not a constant, drives the shuffled piece bag.
    expect(second.engine.state).not.toEqual(first.engine.state);
  });

  it('forwards the whole start to the view unchanged', async () => {
    const start: GameStart = {
      seed: 7,
      config: { difficulty: 'normal' },
    };

    await mountTetrisGame('#/games/tetris', start);

    const call = vi.mocked(mountTetris).mock.calls.at(-1);
    expect(call?.[3]).toBe(start);
  });

  it('keeps the debug piece seam when a start is given', async () => {
    const view = await mountTetrisGame('#/games/tetris?debug=1&piece=O', START);

    expect(view.engine.state.active?.type).toBe('O');
  });

  it('does not touch the random source when a start is given', async () => {
    const random = vi.spyOn(Math, 'random');

    await mountTetrisGame('#/games/tetris', START);

    expect(random).not.toHaveBeenCalled();
  });
});

describe('tetris default opening', () => {
  it('still seeds the round from the existing random source', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const now = vi.spyOn(Date, 'now');

    await mountTetrisGame('#/games/tetris');

    expect(random).toHaveBeenCalled();
    expect(now).toHaveBeenCalled();
  });

  it('lets a different random draw change the opening', async () => {
    // Pin the clock: with a real clock the two mounts could land in the same
    // millisecond (or collide on one that happens to shuffle the same opening),
    // making the assertion below flaky. The fixed timestamp is one where the
    // two draws below are known to produce different openings.
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const random = vi.spyOn(Math, 'random');

    random.mockReturnValue(0);
    const first = await mountTetrisGame('#/games/tetris');
    random.mockReturnValue(0.5);
    const second = await mountTetrisGame('#/games/tetris');

    // The two draws produce different seeds, so the shuffled piece bag differs.
    expect(second.engine.state).not.toEqual(first.engine.state);
  });
});
