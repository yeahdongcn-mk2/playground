// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../src/core/audio';
import type {
  GameHandle,
  GameModule,
  GameServices,
  GameStart,
} from '../../src/core/game';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import type { Canvas2DConfig, Canvas2DRuntime } from '../../src/engine/canvas2d';
import { difficultyConfigFor } from '../../src/games/2048/difficulty';
import {
  createSeededRng,
  Game2048Engine,
  type Game2048Snapshot,
} from '../../src/games/2048/engine';
import type { BreakoutEngine } from '../../src/games/breakout/engine';
import {
  DAILY_QUERY_PARAM,
  parseDailyRoute,
  parseDailyStart,
  type DailyStart,
} from '../../src/games/daily-start';
import type { MinesweeperSnapshot } from '../../src/games/minesweeper/engine';
import { games } from '../../src/games/registry';
import type { SnakeEngine } from '../../src/games/snake/engine';
import type { TetrisEngine } from '../../src/games/tetris/engine';
import { DEFAULT_DEBUG_SEED } from '../../src/games/zhen-sha/debug';
import {
  DAILY_GAME_IDS,
  DAILY_START_CONFIG,
  dailyPlanFor,
  isDailyGameId,
  type DailyGameId,
} from '../../src/share/daily';
import {
  DIFFICULTY_GAME_IDS,
  difficultyStorageKey,
  type DifficultyGameId,
} from '../../src/share/difficulty';

/**
 * Explicit budget for the async mount cases in this file.
 *
 * The registry and local-difficulty cases mount every daily game through its
 * real `GameModule.mount` entry point, several of them twice or more per case.
 * On a loaded host those mounts can overrun Vitest's default 5000ms budget even
 * when the behaviour is correct, so the file-level default widens every case
 * instead of leaving them on the default. Assertions, behaviour and case counts
 * are unchanged.
 */
const DAILY_START_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: DAILY_START_TEST_TIMEOUT_MS });

/**
 * One recording stand-in per 2D scene.
 *
 * The aggregate cases mount through the real game modules, so each game builds
 * its real engine; replacing only the scene keeps the JS engine under test
 * without a canvas or WebGL renderer, the same seam the per-game daily
 * settlement tests use. The DOM games expose their state through the existing
 * `?debug=1` `window.__playground` seam instead.
 */
const sceneHarness = vi.hoisted(() => ({
  snake: [] as SnakeEngine[],
  tetris: [] as TetrisEngine[],
  breakout: [] as BreakoutEngine[],
  game2048: null as Game2048Snapshot | null,
}));

/** The callbacks a migrated view hands to `createCanvas2D`. */
type FakeCanvas2DConfig = Pick<
  Canvas2DConfig,
  | 'onReady'
  | 'onUpdate'
  | 'onResize'
  | 'onKeyDown'
  | 'onKeyUp'
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerLeave'
>;

/** The subset of `Canvas2DRuntime` the shared game views call. */
type FakeCanvas2DRuntime = Pick<
  Canvas2DRuntime,
  'width' | 'height' | 'time' | 'ready' | 'pause' | 'resume' | 'destroy'
>;

/**
 * Shared Canvas 2D runtime seam.
 *
 * The four shared tests route every 2D game through `createCanvas2D`. The fake
 * records every config callback (a future per-game assertion can drive update /
 * input) and resolves `ready` in the same microtask as `onReady`, the way the
 * real runtime does after its first painted frame. Destroying before that
 * microtask leaves `ready` pending.
 */
const canvasHarness = vi.hoisted(() => ({
  configs: [] as FakeCanvas2DConfig[],
  runtimes: [] as FakeCanvas2DRuntime[],
}));

vi.mock('../../src/games/snake/scene', () => ({
  SnakeScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: SnakeEngine,
      callbacks: { onReady?: () => void },
      _reduceMotion = false,
    ) {
      sceneHarness.snake.push(engine);
      this.onReady = callbacks.onReady;
      callbacks.onReady?.();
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

    requestFixedTicks(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/games/tetris/scene', () => ({
  TetrisScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: TetrisEngine,
      callbacks: { onReady?: () => void },
    ) {
      sceneHarness.tetris.push(engine);
      this.onReady = callbacks.onReady;
      // The Canvas 2D view still expects its scene to announce the first frame.
      callbacks.onReady?.();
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

vi.mock('../../src/games/2048/scene', () => ({
  Game2048Scene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(options: { onReady?: () => void } = {}) {
      this.onReady = options.onReady;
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

    render(state: Game2048Snapshot): void {
      sceneHarness.game2048 = state;
    }

    destroy(): void {}
  },
}));

vi.mock('../../src/games/breakout/scene', () => ({
  BreakoutScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: BreakoutEngine,
      callbacks: { onReady?: () => void },
    ) {
      sceneHarness.breakout.push(engine);
      this.onReady = callbacks.onReady;
      // The Canvas 2D view still expects its scene to announce the first frame.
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

    destroy(): void {}
  },
}));

vi.mock('../../src/engine/canvas2d', () => ({
  createCanvas2D: (config: FakeCanvas2DConfig) => {
    let resolveReady: (() => void) | null = null;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const runtime: FakeCanvas2DRuntime = {
      width: 640,
      height: 480,
      time: { now: 0 },
      ready,
      pause: (): void => {},
      resume: (): void => {},
      destroy: (): void => {
        resolveReady = null;
      },
    };
    canvasHarness.configs.push(config);
    canvasHarness.runtimes.push(runtime);
    // `ready` means "the first frame painted pixels": resolve it in the same
    // microtask as onReady, and leave it pending if destroyed first.
    queueMicrotask(() => {
      const resolve = resolveReady;
      if (resolve === null) {
        return;
      }
      resolveReady = null;
      resolve();
      config.onReady?.();
    });
    return runtime;
  },
}));

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAILY_START_SOURCE = join(ROOT, 'src', 'games', 'daily-start.ts');

/**
 * One pinned day per daily game.
 *
 * The dates and seeds are copied from the documented rotation table, so a
 * change to the epoch, the rotation order or the seed mix breaks this file
 * even if both sides of a "route agrees with dailyPlanFor" comparison move
 * together.
 */
interface DailyFixture {
  readonly gameId: DailyGameId;
  readonly date: string;
  readonly seed: number;
}

const DAILY_FIXTURES: readonly DailyFixture[] = [
  { gameId: 'snake', date: '2026-12-09', seed: 2442308431 },
  { gameId: 'tetris', date: '2026-12-10', seed: 725132980 },
  { gameId: '2048', date: '2026-12-11', seed: 2840208695 },
  { gameId: 'breakout', date: '2026-12-12', seed: 303542199 },
  { gameId: 'minesweeper', date: '2026-12-07', seed: 3235330369 },
  { gameId: 'zhen-sha', date: '2026-12-08', seed: 2562317378 },
];

const INVALID_DATES: readonly string[] = [
  '2026-2-3',
  '2026-13-01',
  '2026-02-30',
  '2026-12-7',
  '2026/12/09',
  ' 2026-12-09',
  '2026-12-09 ',
  'not-a-date',
];

/** The one fixture for a game, so tests never index the array unchecked. */
function fixtureFor(gameId: DailyGameId): DailyFixture {
  const fixture = DAILY_FIXTURES.find((entry) => entry.gameId === gameId);
  if (fixture === undefined) {
    throw new Error(`missing daily fixture for ${gameId}`);
  }
  return fixture;
}

/** A date whose rotation belongs to a different game than `gameId`. */
function dateForAnotherGame(gameId: DailyGameId): string {
  const other = DAILY_FIXTURES.find((entry) => entry.gameId !== gameId);
  if (other === undefined) {
    throw new Error(`missing a second daily fixture for ${gameId}`);
  }
  return other.date;
}

/** The hash a daily game link would carry for one date key. */
function hashFor(gameId: string, date: string): string {
  return `#/games/${gameId}?${DAILY_QUERY_PARAM}=${date}`;
}

describe('daily start parsing', () => {
  it('covers every daily-enabled game exactly once', () => {
    expect(DAILY_FIXTURES.map((fixture) => fixture.gameId).sort()).toEqual(
      [...DAILY_GAME_IDS].sort(),
    );
    expect(DAILY_FIXTURES).toHaveLength(DAILY_GAME_IDS.length);
  });

  it('parses a valid date for every game into seed, config and date', () => {
    for (const fixture of DAILY_FIXTURES) {
      const route = parseDailyRoute(
        hashFor(fixture.gameId, fixture.date),
        fixture.gameId,
      );

      expect(route).toEqual({
        status: 'valid',
        seed: fixture.seed,
        config: { difficulty: 'normal' },
        daily: fixture.date,
      });
    }
  });

  it('agrees with dailyPlanFor for every pinned day', () => {
    for (const fixture of DAILY_FIXTURES) {
      const plan = dailyPlanFor(fixture.date, fixture.gameId);
      if (!plan.ok) {
        throw new Error(`expected a valid daily plan for ${fixture.date}`);
      }
      const route = parseDailyRoute(
        hashFor(fixture.gameId, fixture.date),
        fixture.gameId,
      );
      if (route.status !== 'valid') {
        throw new Error(`expected a valid daily route for ${fixture.date}`);
      }

      expect(route.seed).toBe(plan.seed);
      expect(route.config).toEqual(plan.config);
      expect(route.daily).toBe(plan.date);
      expect(route.config).toEqual(DAILY_START_CONFIG);
    }
  });

  it('returns the { seed, config, daily } start through the wrapper', () => {
    for (const fixture of DAILY_FIXTURES) {
      const start = parseDailyStart(
        hashFor(fixture.gameId, fixture.date),
        fixture.gameId,
      );

      expect(start).toEqual({
        seed: fixture.seed,
        config: { difficulty: 'normal' },
        daily: fixture.date,
      });
      // The wrapper never exposes the route's status field.
      expect(start).not.toHaveProperty('status');
      expect(start).not.toHaveProperty('challenge');
    }
  });

  it('reads the date beside other query parameters and without a leading #', () => {
    for (const fixture of DAILY_FIXTURES) {
      const expected = {
        seed: fixture.seed,
        config: { difficulty: 'normal' },
        daily: fixture.date,
      };

      expect(
        parseDailyStart(
          `#/games/${fixture.gameId}?debug=1&${DAILY_QUERY_PARAM}=${fixture.date}`,
          fixture.gameId,
        ),
      ).toEqual(expected);
      expect(
        parseDailyStart(
          `/games/${fixture.gameId}?${DAILY_QUERY_PARAM}=${fixture.date}&debug=1`,
          fixture.gameId,
        ),
      ).toEqual(expected);
    }
  });

  it('uses the first daily parameter when the query repeats it', () => {
    const fixture = fixtureFor('snake');
    const other = fixtureFor('tetris');

    expect(
      parseDailyRoute(
        `#/games/snake?daily=${fixture.date}&daily=${other.date}`,
        'snake',
      ),
    ).toEqual({
      status: 'valid',
      seed: fixture.seed,
      config: { difficulty: 'normal' },
      daily: fixture.date,
    });
    // The first value is the one used; an unusable one wins over a later
    // usable value, matching URLSearchParams.get.
    expect(
      parseDailyRoute(`#/games/snake?daily=&daily=${fixture.date}`, 'snake'),
    ).toEqual({ status: 'invalid', reason: 'empty-date' });
  });

  it('returns a fresh route value on every call', () => {
    const fixture = fixtureFor('snake');
    const hash = hashFor(fixture.gameId, fixture.date);

    const first = parseDailyRoute(hash, fixture.gameId);
    const second = parseDailyRoute(hash, fixture.gameId);

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });
});

describe('daily start fallbacks', () => {
  it('reports none when the daily parameter is absent', () => {
    const cases = [
      '',
      '#',
      '#/',
      '#/games/snake',
      '#/games/snake?debug=1',
      '#/games/snake?other=value',
    ];

    for (const hash of cases) {
      expect(parseDailyRoute(hash, 'snake')).toEqual({ status: 'none' });
    }

    // A game outside the six daily ids without the parameter is still `none`:
    // the shell must not show the daily notice for an ordinary route.
    expect(parseDailyRoute('#/games/blank', 'blank')).toEqual({
      status: 'none',
    });
  });

  it('reports invalid for an empty daily value', () => {
    const cases = [
      '#/games/snake?daily',
      '#/games/snake?daily=',
      '#/games/snake?debug=1&daily=',
    ];

    for (const hash of cases) {
      expect(parseDailyRoute(hash, 'snake')).toEqual({
        status: 'invalid',
        reason: 'empty-date',
      });
    }
  });

  it('reports invalid for an unreal or malformed date', () => {
    for (const date of INVALID_DATES) {
      expect(parseDailyRoute(hashFor('snake', date), 'snake')).toEqual({
        status: 'invalid',
        reason: 'invalid-date',
      });
    }
  });

  it('reports invalid when the date belongs to another game', () => {
    for (const fixture of DAILY_FIXTURES) {
      for (const gameId of DAILY_GAME_IDS) {
        if (gameId === fixture.gameId) {
          continue;
        }
        expect(
          parseDailyRoute(hashFor(gameId, fixture.date), gameId),
        ).toEqual({
          status: 'invalid',
          reason: 'game-mismatch',
        });
      }
    }
  });

  it('reports invalid when the route game is outside the six daily games', () => {
    const date = fixtureFor('snake').date;

    for (const gameId of ['blank', 'unknown-game', '']) {
      expect(parseDailyRoute(hashFor(gameId, date), gameId)).toEqual({
        status: 'invalid',
        reason: 'unsupported-game',
      });
    }
  });

  it('keeps the daily parameter independent from a challenge parameter', () => {
    // The challenge/daily precedence is an app routing policy. The parser
    // itself still reports the daily date, so the app layer can decide.
    const fixture = fixtureFor('snake');

    expect(
      parseDailyRoute(
        `#/games/snake?daily=${fixture.date}&challenge=whatever`,
        'snake',
      ),
    ).toEqual({
      status: 'valid',
      seed: fixture.seed,
      config: { difficulty: 'normal' },
      daily: fixture.date,
    });
  });
});

describe('daily start contract', () => {
  it('composes with the mount start contract', () => {
    const start: DailyStart = {
      seed: 7,
      config: { difficulty: 'normal' },
      daily: '2026-12-09',
    };
    const mountStart: GameStart = start;

    expect(mountStart).toEqual({
      seed: 7,
      config: { difficulty: 'normal' },
      daily: '2026-12-09',
    });
  });

  it('exports the documented query parameter', () => {
    expect(DAILY_QUERY_PARAM).toBe('daily');
  });
});

describe('daily start source purity', () => {
  const source = readFileSync(DAILY_START_SOURCE, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  it('does not read the page, the clock, storage or the network', () => {
    const forbidden = [
      /\bdocument\b/,
      /\bwindow\b/,
      /\bfetch\b/,
      /\bDate\b/,
      /\bperformance\b/,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bnavigator\b/,
      /\bXMLHttpRequest\b/,
      /\bMath\s*\.\s*random\b/,
      /\bcrypto\b/,
      /\bprocess\b/,
      /\bIntl\b/,
      /\batob\b/,
      /\bbtoa\b/,
    ];

    for (const pattern of forbidden) {
      expect(code).not.toMatch(pattern);
    }
  });

  it('imports only the mount type and the shared daily contract', () => {
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers.sort()).toEqual([
      '../core/game',
      '../share/daily',
    ]);
    expect(code).toMatch(
      /import\s+type\s+\{[^}]*\bGameStart\b[^}]*\}\s+from\s+'\.\.\/core\/game'/,
    );
    expect(code).not.toMatch(/\bimport\s*\(/);
  });
});

/**
 * Aggregate daily-start harness.
 *
 * The cases below mount every daily registry game through its real
 * `GameModule.mount` entry point. The four 2D scenes are replaced with the
 * recording stand-ins declared at the top of this file; the two DOM games use
 * the existing `?debug=1` `window.__playground` seam. Each opening mounts, plays
 * the smallest deterministic action that exposes the seeded state, snapshots
 * that pure state and tears the round down again.
 */

interface DailyOpening {
  readonly start: DailyStart | null;
  readonly snapshot: unknown;
}

interface GameHarness {
  readonly gameId: DailyGameId;
  readonly game: GameModule;
  /** Add the existing debug observation seam where the DOM game needs one. */
  readonly observe: (hash: string) => string;
  /** Draw the opening randomness that the ordinary entry would draw. */
  readonly play: (root: HTMLElement) => void;
  /** Read the pure opening state after {@link play}. */
  readonly capture: (root: HTMLElement) => unknown;
  /**
   * Assert the captured opening came from the daily plan rather than a default.
   *
   * Only minesweeper and zhen-sha need this: their ordinary fallback opening is
   * deterministic inside the debug seam, so dropping the start would leave two
   * equal snapshots. The other four games draw from `Math.random` when the
   * start is dropped, so their snapshot equality already falsifies that
   * regression.
   */
  readonly assertStart?: (snapshot: unknown, fixture: DailyFixture) => void;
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

function createServices(
  store: MemoryStore = new MemoryStore(),
): GameServices {
  const storage = new StorageService(store);
  return { storage, audio: new AudioService(storage), reduceMotion: true };
}

/** Look one daily game up in the static registry, never a direct import. */
function registryGame(gameId: DailyGameId): GameModule {
  const game = games.find((candidate) => candidate.meta.id === gameId);
  if (game === undefined) {
    throw new Error(`the registry is missing daily game ${gameId}`);
  }
  return game;
}

/** Append the existing state-observation seam to a hash route. */
function debugSeamHash(hash: string): string {
  return `${hash}${hash.includes('?') ? '&' : '?'}debug=1`;
}

function lastEngine<T>(engines: readonly T[], gameId: string): T {
  const engine = engines.at(-1);
  if (engine === undefined) {
    throw new Error(`${gameId} should construct one engine`);
  }
  return engine;
}

function clickButton(root: HTMLElement, selector: string): void {
  const button = root.querySelector<HTMLButtonElement>(selector);
  if (button === null) {
    throw new Error(`expected the control ${selector}`);
  }
  button.click();
}

interface DebugApi {
  readonly getState: () => unknown;
}

function debugApi(): DebugApi {
  const api = (window as unknown as { __playground?: DebugApi }).__playground;
  if (api === undefined) {
    throw new Error('expected the ?debug=1 state seam');
  }
  return api;
}

/** The deterministic part of a minesweeper snapshot; elapsed time is a clock. */
function minesweeperPureState(state: MinesweeperSnapshot): unknown {
  return {
    rows: state.rows,
    cols: state.cols,
    mineCount: state.mineCount,
    flaggedCount: state.flaggedCount,
    remainingMines: state.remainingMines,
    status: state.status,
    explodedCell: state.explodedCell,
    board: state.board,
  };
}

const HARNESSES: readonly GameHarness[] = [
  {
    gameId: 'snake',
    game: registryGame('snake'),
    observe: (hash) => hash,
    play: () => {},
    capture: () => lastEngine(sceneHarness.snake, 'snake').state,
  },
  {
    gameId: 'tetris',
    game: registryGame('tetris'),
    observe: (hash) => hash,
    play: () => {},
    capture: () => lastEngine(sceneHarness.tetris, 'tetris').state,
  },
  {
    gameId: '2048',
    game: registryGame('2048'),
    observe: (hash) => hash,
    play: () => {},
    capture: () => {
      const snapshot = sceneHarness.game2048;
      if (snapshot === null) {
        throw new Error('2048 should paint its opening snapshot');
      }
      return snapshot;
    },
  },
  {
    gameId: 'breakout',
    game: registryGame('breakout'),
    observe: (hash) => hash,
    play: (root) =>
      clickButton(root, '[data-testid="overlay"] [data-action="primary"]'),
    capture: () => lastEngine(sceneHarness.breakout, 'breakout').state,
  },
  {
    gameId: 'minesweeper',
    game: registryGame('minesweeper'),
    observe: debugSeamHash,
    play: (root) => clickButton(root, '[data-testid="cell-3-3"]'),
    capture: () =>
      minesweeperPureState(debugApi().getState() as MinesweeperSnapshot),
    assertStart: (snapshot) => {
      // The daily plan is `difficulty: 'normal'`, the intermediate preset.
      // The debug fallback would open the 9x9 beginner board instead.
      expect(snapshot).toMatchObject({ rows: 16, cols: 16, mineCount: 40 });
    },
  },
  {
    gameId: 'zhen-sha',
    game: registryGame('zhen-sha'),
    observe: debugSeamHash,
    play: () => {},
    capture: () => debugApi().getState(),
    assertStart: (snapshot, fixture) => {
      // Zhen Sha has no random rules, so the daily seed is the only evidence
      // that the plan reached the view instead of its pinned debug seed.
      expect(snapshot).toMatchObject({ seed: fixture.seed });
    },
  },
];

/**
 * Mount one start (or the ordinary opening) with the supplied services, let
 * the caller inspect the live DOM, then play and snapshot the state.
 */
async function mountAndCaptureWith(
  harness: GameHarness,
  services: GameServices,
  start: GameStart | undefined,
  observe?: (root: HTMLElement) => void,
): Promise<unknown> {
  const root = document.createElement('div');
  document.body.append(root);
  let handle: GameHandle | undefined;
  try {
    handle = await harness.game.mount(
      root,
      services,
      new AbortController().signal,
      start,
    );
    observe?.(root);
    harness.play(root);
    return harness.capture(root);
  } finally {
    handle?.destroy();
    root.remove();
  }
}

/** Mount one start (or the ordinary opening), play, and snapshot the state. */
async function mountAndCapture(
  harness: GameHarness,
  start?: GameStart,
): Promise<unknown> {
  return mountAndCaptureWith(harness, createServices(), start);
}

/** Mount a hash route exactly like the route layer: parse, then mount. */
async function openFromHash(
  harness: GameHarness,
  rawHash: string,
): Promise<DailyOpening> {
  const hash = harness.observe(rawHash);
  window.location.hash = hash;
  const start = parseDailyStart(hash, harness.gameId);
  const snapshot = await mountAndCapture(harness, start ?? undefined);
  return { start, snapshot };
}

const ORIGINAL_GET_CONTEXT = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);

/** jsdom has no 2D canvas; zhen-sha only paints, so absorb draw calls. */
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

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value: (): CanvasRenderingContext2D => noopContext(),
  });
  vi.stubGlobal('requestAnimationFrame', (): number => 1);
  vi.stubGlobal('cancelAnimationFrame', (): void => {});
  sceneHarness.snake.length = 0;
  sceneHarness.tetris.length = 0;
  sceneHarness.breakout.length = 0;
  sceneHarness.game2048 = null;
  window.location.hash = '';
});

afterEach(() => {
  document.body.replaceChildren();
  window.location.hash = '';
  delete (window as unknown as { __playground?: unknown }).__playground;
  sceneHarness.snake.length = 0;
  sceneHarness.tetris.length = 0;
  sceneHarness.breakout.length = 0;
  sceneHarness.game2048 = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  if (ORIGINAL_GET_CONTEXT === undefined) {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
  } else {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      'getContext',
      ORIGINAL_GET_CONTEXT,
    );
  }
});

describe('aggregate daily start across the registry', () => {
  it('covers every daily-enabled registry game exactly once', () => {
    const registered = games
      .filter((game) => isDailyGameId(game.meta.id))
      .map((game) => game.meta.id)
      .sort();

    expect(registered).toEqual([...DAILY_GAME_IDS].sort());
    expect(registered).toHaveLength(6);
    expect(HARNESSES.map((harness) => harness.gameId).sort()).toEqual(
      registered,
    );
    expect(new Set(HARNESSES.map((harness) => harness.gameId)).size).toBe(
      HARNESSES.length,
    );
  });

  for (const harness of HARNESSES) {
    it(`opens ${harness.gameId} twice from one fixed daily start`, async () => {
      const fixture = fixtureFor(harness.gameId);
      const hash = hashFor(harness.gameId, fixture.date);
      const random = vi.spyOn(Math, 'random');

      const first = await openFromHash(harness, hash);
      const second = await openFromHash(harness, hash);

      // The route parser handed the mount the same seed, config and date.
      expect(first.start).toEqual({
        seed: fixture.seed,
        config: { difficulty: 'normal' },
        daily: fixture.date,
      });
      expect(second.start).toEqual(first.start);
      // Two fresh pure snapshots, but the same opening.
      expect(second.snapshot).toEqual(first.snapshot);
      expect(second.snapshot).not.toBe(first.snapshot);
      // The captured state proves the daily plan reached this game, not only
      // that two equal defaults happen to match.
      harness.assertStart?.(first.snapshot, fixture);
      // A daily start replaces the per-mount random source entirely.
      expect(random).not.toHaveBeenCalled();
    });

    it(`feeds ${harness.gameId} through the existing deterministic opening`, async () => {
      // The daily date only adds the settlement key; the opening must be the
      // exact same seed/config path a challenge link already uses.
      const fixture = fixtureFor(harness.gameId);
      const parsed = await openFromHash(
        harness,
        hashFor(harness.gameId, fixture.date),
      );
      const plan = dailyPlanFor(fixture.date, harness.gameId);
      if (!plan.ok) {
        throw new Error(`expected a valid daily plan for ${fixture.date}`);
      }
      const direct = await mountAndCapture(harness, {
        seed: plan.seed,
        config: plan.config,
      });

      expect(parsed.snapshot).toEqual(direct);
      expect(parsed.snapshot).not.toBe(direct);
    });

    it(`falls back to the ordinary ${harness.gameId} opening for a missing or unusable daily date`, async () => {
      // Pin the ordinary opening's random sources so the fallback mounts are
      // comparable and the equality below is not luck. Turning the debug seam
      // off keeps the fallback on the production random path.
      vi.stubEnv('DEV', false);
      vi.spyOn(Math, 'random').mockReturnValue(0.25);
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

      const base = `#/games/${harness.gameId}`;
      const ordinary = await openFromHash(harness, base);
      const empty = await openFromHash(harness, `${base}?daily=`);
      const invalid = await openFromHash(harness, `${base}?daily=not-a-date`);
      const mismatch = await openFromHash(
        harness,
        `${base}?daily=${dateForAnotherGame(harness.gameId)}`,
      );

      expect(ordinary.start).toBeNull();
      expect(empty.start).toBeNull();
      expect(invalid.start).toBeNull();
      expect(mismatch.start).toBeNull();
      expect(empty.snapshot).toEqual(ordinary.snapshot);
      expect(invalid.snapshot).toEqual(ordinary.snapshot);
      expect(mismatch.snapshot).toEqual(ordinary.snapshot);
      // The fallback is the ordinary opening, not a stray daily plan.
      if (harness.gameId === 'minesweeper') {
        expect(ordinary.snapshot).toMatchObject({
          rows: 9,
          cols: 9,
          mineCount: 10,
        });
      }
      if (harness.gameId === 'zhen-sha') {
        expect(ordinary.snapshot).toMatchObject({ seed: DEFAULT_DEBUG_SEED });
      }
    });
  }
});

/**
 * Dated 2048 rotation day whose daily seed paints distinct boards for easy,
 * normal and hard, unlike the pinned fixture day (where easy and normal draw
 * the same tiles). It keeps the stored-preference assertion falsifiable.
 */
const DAILY_2048_DISTINCT_DATE = '2027-02-21';

const INVALID_DIFFICULTIES = ['insane', 'HARD', ' normal '] as const;

function harnessFor(gameId: DifficultyGameId): GameHarness {
  const harness = HARNESSES.find((entry) => entry.gameId === gameId);
  if (harness === undefined) {
    throw new Error(`missing daily harness for ${gameId}`);
  }
  return harness;
}

/** The tiers whose button carries `aria-pressed="true"`. */
function pressedDifficulties(root: HTMLElement): string[] {
  return Array.from(
    root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] button[data-difficulty]',
    ),
  )
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.dataset.difficulty ?? '');
}

function expected2048Opening(
  seed: number,
  tier: 'easy' | 'normal' | 'hard',
): Game2048Snapshot {
  const config = difficultyConfigFor(tier);
  return new Game2048Engine({
    fourChance: config.fourChance,
    initialTiles: config.initialTiles,
    rng: createSeededRng(seed),
  }).state;
}

function assertNormalDifficultyEngine(
  gameId: DifficultyGameId,
  snapshot: unknown,
  seed: number,
): void {
  switch (gameId) {
    case 'snake':
      expect(snapshot).toMatchObject({ stepMs: 150, baseStepMs: 150 });
      return;
    case 'tetris':
      expect(snapshot).toMatchObject({ gravityMs: 800 });
      return;
    case 'breakout':
      expect(snapshot).toMatchObject({
        lives: 3,
        ballSpeed: 320,
        paddle: { width: 96 },
      });
      return;
    case '2048':
      expect(snapshot).toEqual(expected2048Opening(seed, 'normal'));
      // The seeds used below keep the three tiers distinct, so reading the
      // stored easy or hard preference instead of the daily start cannot
      // accidentally look like normal.
      expect(snapshot).not.toEqual(expected2048Opening(seed, 'easy'));
      expect(snapshot).not.toEqual(expected2048Opening(seed, 'hard'));
      return;
  }
}

describe('daily opening ignores local difficulty preferences', () => {
  for (const gameId of DIFFICULTY_GAME_IDS) {
    for (const tier of ['easy', 'hard'] as const) {
      it(`opens ${gameId} at normal when ${tier} is stored locally`, async () => {
        const harness = harnessFor(gameId);
        const date =
          gameId === '2048' ? DAILY_2048_DISTINCT_DATE : fixtureFor(gameId).date;
        const plan = dailyPlanFor(date, gameId);
        if (!plan.ok) {
          throw new Error(`expected a valid daily plan for ${date}`);
        }
        const start = parseDailyStart(hashFor(gameId, date), gameId);
        const store = new MemoryStore();
        const key = `playground:v1:${difficultyStorageKey(gameId)}`;
        store.setItem(key, tier);
        const services = createServices(store);
        let pressed: string[] = [];

        const snapshot = await mountAndCaptureWith(
          harness,
          services,
          start ?? undefined,
          (root) => {
            pressed = pressedDifficulties(root);
          },
        );

        expect(start).not.toBeNull();
        expect(start?.config).toEqual({ difficulty: 'normal' });
        expect(pressed, `${gameId} stored ${tier}`).toEqual(['normal']);
        assertNormalDifficultyEngine(gameId, snapshot, plan.seed);
        expect(store.getItem(key)).toBe(tier);
      });
    }

    it(`falls back to normal when ${gameId} reads an invalid stored difficulty`, async () => {
      const harness = harnessFor(gameId);
      const key = `playground:v1:${difficultyStorageKey(gameId)}`;
      const seed = gameId === '2048' ? 3 : 99;

      for (const invalid of INVALID_DIFFICULTIES) {
        const store = new MemoryStore();
        store.setItem(key, invalid);
        const services = createServices(store);
        let pressed: string[] = [];
        window.location.hash = `#/games/${gameId}?debug=1&seed=${seed}`;

        const snapshot = await mountAndCaptureWith(
          harness,
          services,
          undefined,
          (root) => {
            pressed = pressedDifficulties(root);
          },
        );

        expect(pressed, `${gameId} invalid ${JSON.stringify(invalid)}`).toEqual([
          'normal',
        ]);
        assertNormalDifficultyEngine(gameId, snapshot, seed);
        // Reading an invalid value falls back without rewriting the stored raw value.
        expect(store.getItem(key)).toBe(invalid);
      }
    });
  }
});

describe('shared Canvas 2D scene mocks', () => {
  it('exposes the migrated 2048 and snake scene contract with compatible ready hand-off', async () => {
    const [{ SnakeScene }, { Game2048Scene }] = await Promise.all([
      import('../../src/games/snake/scene'),
      import('../../src/games/2048/scene'),
    ]);
    const migratedMethods = [
      'attach',
      'update',
      'resize',
      'keyDown',
      'keyUp',
      'pointerDown',
      'pointerMove',
      'pointerUp',
      'pointerLeave',
      'notifyReady',
      'destroy',
    ];
    for (const target of [SnakeScene.prototype, Game2048Scene.prototype]) {
      const prototype = target as unknown as Record<string, unknown>;
      for (const method of migratedMethods) {
        expect(typeof prototype[method], method).toBe('function');
      }
    }
    const snakePrototype = SnakeScene.prototype as unknown as Record<string, unknown>;
    expect(typeof snakePrototype.resetRunState).toBe('function');
    expect(typeof snakePrototype.requestFixedTicks).toBe('function');
    expect(
      typeof (Game2048Scene.prototype as unknown as Record<string, unknown>).render,
    ).toBe('function');

    const SnakeSceneCtor = SnakeScene as unknown as new (
      engine: unknown,
      callbacks: { onReady?: () => void },
      reduceMotion?: boolean,
    ) => { notifyReady(): void };
    const snakeReady = vi.fn();
    new SnakeSceneCtor({}, { onReady: snakeReady });
    expect(snakeReady).toHaveBeenCalledTimes(1);
    const snakeNotified = vi.fn();
    const snakeScene = new SnakeSceneCtor({}, { onReady: snakeNotified });
    snakeNotified.mockClear();
    snakeScene.notifyReady();
    expect(snakeNotified).toHaveBeenCalledTimes(1);

    const Game2048SceneCtor = Game2048Scene as unknown as new (options: {
      onReady?: () => void;
    }) => { notifyReady(): void };
    const game2048Ready = vi.fn();
    new Game2048SceneCtor({ onReady: game2048Ready });
    expect(game2048Ready).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(game2048Ready).toHaveBeenCalledTimes(1);
    const game2048Notified = vi.fn();
    const game2048Scene = new Game2048SceneCtor({
      onReady: game2048Notified,
    });
    game2048Scene.notifyReady();
    expect(game2048Notified).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });
});
