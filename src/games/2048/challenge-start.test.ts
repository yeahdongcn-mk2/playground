// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioService } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { Game2048Snapshot } from './engine';
import { game2048 } from './index';

/**
 * Challenge-start wiring for 2048.
 *
 * The test mounts through the real game module (so the optional `start`
 * pass-through from `index.ts` to `view.ts` is exercised), runs the real
 * engine and reads its immutable snapshot. The Canvas 2D runtime and the scene
 * are the same immediate-ready seams the regular view test uses; jsdom has no
 * canvas renderer.
 */

vi.mock('../../engine/canvas2d', () => ({
  createCanvas2D: (config: { onResize?: (size: { width: number; height: number }) => void; onReady?: () => void }) => {
    config.onResize?.({ width: 480, height: 480 });
    queueMicrotask(() => config.onReady?.());
    return {
      width: 480,
      height: 480,
      pause: (): void => {},
      resume: (): void => {},
      destroy: (): void => {},
    };
  },
}));

const sceneState = vi.hoisted(() => ({
  state: null as Game2048Snapshot | null,
}));

vi.mock('./scene', () => ({
  Game2048Scene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(options: { onReady?: () => void } = {}) {
      this.onReady = options.onReady;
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

    render(state: Game2048Snapshot): void {
      sceneState.state = state;
    }

    destroy(): void {}
  },
}));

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

interface MountedRound {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
}

/** The debug seam as seen from outside: the snapshot plus its opening seed. */
interface TestDebugApi {
  readonly getState: () => Game2048Snapshot & { seed: number };
}

function debugApi(): TestDebugApi | undefined {
  return (window as unknown as { __playground?: TestDebugApi }).__playground;
}

/** Mount a brand-new game and keep it open while the caller reads its seams. */
async function mountRound(start?: GameStart): Promise<MountedRound> {
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await game2048.mount(
    root,
    createServices(new MemoryStore()),
    new AbortController().signal,
    start,
  );
  return { root, handle };
}

function closeRound(round: MountedRound): void {
  round.handle.destroy();
  round.root.remove();
  sceneState.state = null;
}

/** Mount a brand-new game, read the scene's opening snapshot and tear it down. */
async function mountFresh(start?: GameStart): Promise<Game2048Snapshot> {
  const round = await mountRound(start);
  try {
    const state = sceneState.state;
    if (!state) {
      throw new Error('Expected the mocked scene to receive the opening state');
    }
    return state;
  } finally {
    closeRound(round);
  }
}

/** Mount a brand-new debug game and read the seam's opening snapshot. */
async function mountDebugState(
  start?: GameStart,
): Promise<Game2048Snapshot & { seed: number }> {
  const round = await mountRound(start);
  try {
    const api = debugApi();
    if (!api) {
      throw new Error('Expected the 2048 debug API');
    }
    return api.getState();
  } finally {
    closeRound(round);
  }
}

beforeEach(() => {
  window.location.hash = '#/games/2048';
});

afterEach(() => {
  window.location.hash = '';
  document.body.replaceChildren();
  sceneState.state = null;
  delete (window as unknown as { __playground?: unknown }).__playground;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('2048 challenge start', () => {
  it('opens the same pure state twice for one challenge start', async () => {
    const start: GameStart = {
      seed: 20_261_206,
      config: { difficulty: 'normal' },
    };

    const first = await mountFresh(start);
    const second = await mountFresh(start);

    expect(second).toEqual(first);
    expect(first.board.flat().filter((cell) => cell !== null)).toHaveLength(2);
    expect(first.score).toBe(0);
    expect(first.status).toBe('playing');
  });

  it('opens a different board when the challenge seed changes', async () => {
    const first = await mountFresh({ seed: 1, config: { difficulty: 'normal' } });
    const second = await mountFresh({ seed: 2, config: { difficulty: 'normal' } });

    expect(second).not.toEqual(first);
  });

  it('lets the challenge seed win over the debug seed', async () => {
    window.location.hash = '#/games/2048?debug=1&seed=1';
    const debugState = await mountFresh();

    const start: GameStart = { seed: 135, config: { difficulty: 'easy' } };
    const startState = await mountFresh(start);
    window.location.hash = '#/games/2048';
    const plainStartState = await mountFresh(start);

    expect(startState).not.toEqual(debugState);
    expect(startState).toEqual(plainStartState);
  });

  it('reports the query seed through the debug snapshot when no start is given', async () => {
    vi.stubEnv('DEV', false);
    window.location.hash = '#/games/2048?debug=1&seed=135';

    const state = await mountDebugState();

    expect(state.seed).toBe(135);
  });

  it('reports the challenge start seed over the debug query seed', async () => {
    vi.stubEnv('DEV', false);
    window.location.hash = '#/games/2048?debug=1&seed=1';
    const start: GameStart = {
      seed: 20_261_206,
      config: { difficulty: 'normal' },
    };

    const state = await mountDebugState(start);

    expect(state.seed).toBe(start.seed);
    expect(state.status).toBe('playing');
  });

  it('normalizes a negative debug seed into the uint32 range', async () => {
    vi.stubEnv('DEV', false);
    window.location.hash = '#/games/2048?debug=1&seed=-3';
    const debugState = await mountDebugState();

    // The explicit positive seed opens the same board, so the debug state and
    // the engine agree on the normalized opening the query seed describes.
    const equivalent = await mountDebugState({
      seed: 4_294_967_293,
      config: { difficulty: 'normal' },
    });

    expect(debugState.seed).toBe(4_294_967_293);
    expect(debugState.board).toEqual(equivalent.board);
  });

  it('does not install the debug seam when debug is disabled', async () => {
    vi.stubEnv('DEV', false);
    window.location.hash = '#/games/2048';

    const round = await mountRound();
    try {
      expect(debugApi()).toBeUndefined();
    } finally {
      closeRound(round);
    }
  });

  it('keeps the default random source when no start is given', async () => {
    vi.stubEnv('DEV', false);

    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);

    await mountFresh();

    expect(now).toHaveBeenCalled();
    expect(random).toHaveBeenCalled();
  });

  it('does not read the default random source for a challenge start', async () => {
    vi.stubEnv('DEV', false);

    const random = vi.spyOn(Math, 'random');

    await mountFresh({ seed: 7, config: { difficulty: 'hard' } });

    expect(random).not.toHaveBeenCalled();
  });
});
