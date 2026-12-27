// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioService, SoundEvent } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { ZhenShaDebugWindow } from './debug';
import { MAX_HITS } from './engine';
import { zhenShaGame } from './index';
import type {
  ZhenShaDebugApiWithSettlement,
  ZhenShaDebugStateWithSettlement,
} from './zhen-sha-view';

/**
 * Challenge-start wiring for Zhen Sha.
 *
 * The test mounts through the real game module, so the optional `start`
 * pass-through from `index.ts` to `zhen-sha-view.ts` is exercised. The
 * `?debug=1` seam is only an observation window: it pauses the wall-clock loop
 * and exposes the opening snapshot, exactly as the other view tests use it.
 *
 * The duel has no random source and no difficulty tiers, so a challenge start
 * must not change its rules; it only makes the validated `seed` (and an
 * unchanged `config`) part of this opening's readable state.
 */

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

interface OpenedRound {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
  readonly events: SoundEvent[];
  readonly api: ZhenShaDebugApiWithSettlement | undefined;
}

interface DebugOpening {
  readonly round: OpenedRound;
  readonly api: ZhenShaDebugApiWithSettlement;
  readonly initial: ZhenShaDebugStateWithSettlement;
}

const rounds: OpenedRound[] = [];

function createServices(events: SoundEvent[]): GameServices {
  const audio = {
    play: (sound: SoundEvent): void => {
      events.push(sound);
    },
    unlock: (): void => {},
  } as unknown as AudioService;
  return {
    storage: new StorageService(new MemoryStore()),
    audio,
    reduceMotion: false,
  };
}

/** Mount through the game module so the index start pass-through is exercised. */
async function mount(start?: GameStart): Promise<OpenedRound> {
  const root = document.createElement('div');
  document.body.append(root);
  const events: SoundEvent[] = [];
  const handle = await zhenShaGame.mount(
    root,
    createServices(events),
    new AbortController().signal,
    start,
  );
  const round: OpenedRound = {
    root,
    handle,
    events,
    api: (window as unknown as ZhenShaDebugWindow).__playground as
      | ZhenShaDebugApiWithSettlement
      | undefined,
  };
  rounds.push(round);
  return round;
}

/** Mount one fresh debug round and read the opening state it exposes. */
async function openDebugRound(
  start: GameStart | undefined,
  hash: string,
): Promise<DebugOpening> {
  window.location.hash = hash;
  const round = await mount(start);
  if (round.api === undefined) {
    throw new Error('Expected the zhen-sha debug seam to be installed');
  }
  return { round, api: round.api, initial: round.api.getState() };
}

/**
 * The scene and settlement canvases only need drawing calls that do nothing;
 * jsdom has no 2D implementation. A proxy keeps this stub independent of the
 * exact draw calls, so the test focuses on game state rather than painting.
 */
function noopContext(): CanvasRenderingContext2D {
  const values: Record<string, unknown> = {};
  return new Proxy(values, {
    get(target, property): unknown {
      if (!(property in target)) {
        target[property as string] = (): void => {};
      }
      return target[property as string];
    },
    set(target, property, value): boolean {
      target[property as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const ORIGINAL_GET_CONTEXT = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value: (): CanvasRenderingContext2D => noopContext(),
  });
  // A normal (non-debug) mount starts its wall-clock loop; these tests only
  // inspect the opening, so the loop never needs to run a frame.
  vi.stubGlobal('requestAnimationFrame', (): number => 1);
  vi.stubGlobal('cancelAnimationFrame', (): void => {});
});

afterEach(() => {
  for (const { root, handle } of rounds.splice(0)) {
    handle.destroy();
    root.remove();
  }
  delete (window as unknown as ZhenShaDebugWindow).__playground;
  document.body.replaceChildren();
  window.location.hash = '';
  vi.unstubAllGlobals();
  if (ORIGINAL_GET_CONTEXT === undefined) {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
  } else {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', ORIGINAL_GET_CONTEXT);
  }
});

describe('zhen-sha challenge start', () => {
  it('opens the same snapshot and event sequence twice for one challenge start', async () => {
    const start: GameStart = {
      seed: 20_261_206,
      config: { difficulty: 'hard' },
    };
    // The URL seed deliberately differs: a challenge start must win.
    const hash =
      '#/games/zhen-sha?debug=1&seed=99&inputs=block@180,block@360';

    const first = await openDebugRound(start, hash);
    const second = await openDebugRound(start, hash);

    expect(first.initial).toEqual(second.initial);
    expect(first.initial.seed).toBe(start.seed);

    first.api.step(400);
    second.api.step(400);

    const firstFinal = first.api.getState();
    const secondFinal = second.api.getState();
    expect(firstFinal).toEqual(secondFinal);
    expect(firstFinal).toMatchObject({
      seed: start.seed,
      status: 'playing',
      step: 400,
      perfects: 2,
      score: 600,
    });
    expect(first.round.events).toEqual(second.round.events);
    expect(first.round.events).toEqual(['perfect', 'perfect']);

    // Restarting the duel keeps the challenge seed of this opening.
    first.api.restart();
    expect(first.api.getState()).toMatchObject({
      seed: start.seed,
      status: 'playing',
      step: 0,
    });
  });

  it('keeps the existing debug opening and seed when no start is passed', async () => {
    const { api, initial } = await openDebugRound(
      undefined,
      '#/games/zhen-sha?debug=1&seed=9',
    );

    expect(initial).toMatchObject({
      seed: 9,
      status: 'playing',
      step: 0,
      perfects: 0,
      hits: 0,
      score: 0,
    });

    api.step(600);
    expect(api.getState()).toMatchObject({
      seed: 9,
      status: 'lost',
      hits: MAX_HITS,
    });
  });

  it('opens a challenge round without installing the debug seam outside ?debug=1', async () => {
    window.location.hash = '#/games/zhen-sha';
    const round = await mount({ seed: 7, config: { difficulty: 'easy' } });

    expect(round.api).toBeUndefined();
    expect(
      (window as unknown as ZhenShaDebugWindow).__playground,
    ).toBeUndefined();
    expect(
      round.root
        .querySelector('[data-testid="zhen-sha-canvas"]'),
    ).not.toBeNull();
    expect(
      round.root.querySelector('[data-testid="status"]')?.textContent?.trim(),
    ).toBe('进行中');
    expect(
      round.root.querySelector('[data-testid="score"]')?.textContent?.trim(),
    ).toBe('0');
  });

  it('carries the validated config without changing the duel rules', async () => {
    const easy = await openDebugRound(
      { seed: 1, config: { difficulty: 'easy' } },
      '#/games/zhen-sha?debug=1',
    );
    const hard = await openDebugRound(
      { seed: 2, config: { difficulty: 'hard' } },
      '#/games/zhen-sha?debug=1',
    );

    expect(easy.initial.seed).toBe(1);
    expect(hard.initial.seed).toBe(2);
    // Everything except the recorded seed is identical: no difficulty tier or
    // tuning exists in this duel, so the config only travels with the start.
    expect({ ...easy.initial, seed: hard.initial.seed }).toEqual(hard.initial);
  });
});
