// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioService } from '../../core/audio';
import type { GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { Game2048Snapshot } from './engine';
import { game2048 } from './index';

/**
 * Challenge-start wiring for 2048.
 *
 * The test mounts through the real game module (so the optional `start`
 * pass-through from `index.ts` to `view.ts` is exercised), runs the real
 * engine and reads its immutable snapshot. Phaser and the scene are the same
 * immediate-ready seams the regular view test uses; jsdom has no canvas or
 * WebGL renderer.
 */

vi.mock('../../engine/phaser2d', () => ({
  createPhaser2DGame: () => ({
    game: { loop: { sleep: (): void => {}, wake: (): void => {} } },
    destroy: (): void => {},
  }),
}));

const sceneState = vi.hoisted(() => ({
  state: null as Game2048Snapshot | null,
}));

vi.mock('./scene', () => ({
  Game2048Scene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(options: { onReady?: () => void }) {
      this.onReady = options.onReady;
      queueMicrotask(() => this.onReady?.());
    }

    render(state: Game2048Snapshot): void {
      sceneState.state = state;
    }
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

/** Mount a brand-new game, read its opening snapshot and tear it down. */
async function mountFresh(start?: GameStart): Promise<Game2048Snapshot> {
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await game2048.mount(
    root,
    createServices(new MemoryStore()),
    new AbortController().signal,
    start,
  );
  try {
    const state = sceneState.state;
    if (!state) {
      throw new Error('Expected the mocked scene to receive the opening state');
    }
    return state;
  } finally {
    handle.destroy();
    root.remove();
    sceneState.state = null;
  }
}

beforeEach(() => {
  window.location.hash = '#/games/2048';
});

afterEach(() => {
  window.location.hash = '';
  document.body.replaceChildren();
  sceneState.state = null;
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
