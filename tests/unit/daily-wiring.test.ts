// @vitest-environment jsdom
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
import type { BreakoutSceneCallbacks } from '../../src/games/breakout/scene';
import type { MinesweeperSnapshot } from '../../src/games/minesweeper/engine';
import { games } from '../../src/games/registry';
import type { SnakeEngine } from '../../src/games/snake/engine';
import type { SnakeSceneCallbacks } from '../../src/games/snake/scene';
import type { TetrisEngine } from '../../src/games/tetris/engine';
import type { TetrisSceneCallbacks } from '../../src/games/tetris/scene';
import type { ZhenShaDebugApiWithSettlement } from '../../src/games/zhen-sha/zhen-sha-view';
import {
  DAILY_GAME_IDS,
  dailyPlanFor,
  isDailyGameId,
  type DailyGameId,
} from '../../src/share/daily';
import {
  DIFFICULTY_GAME_IDS,
  difficultyStorageKey,
  type DifficultyGameId,
} from '../../src/share/difficulty';
import {
  DAILY_RECORD_STORAGE_KEY,
  createDailyRecords,
  type DailyRecordEntry,
} from '../../src/share/daily-record';
import {
  REPORT_HISTORY_STORAGE_KEY,
  createReportHistory,
  type ReportHistoryEntry,
} from '../../src/share/report-history';

/**
 * Explicit budget for this file's async mount and settlement cases.
 *
 * The daily settlement cases mount real game views into jsdom and settle each
 * game twice; the local difficulty cases also mount a daily round and an
 * ordinary round per case. On a loaded host those mounts can overrun Vitest's
 * default 5000ms budget even when the behaviour is correct, so the file-level
 * default widens every case instead of leaving them on the default. Assertions,
 * behaviour and case counts are unchanged.
 */
const DAILY_WIRING_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: DAILY_WIRING_TEST_TIMEOUT_MS });

/**
 * Cross-game daily settlement wiring.
 *
 * The per-game tests already prove one view's daily write. This file mounts
 * every daily-enabled registry game through its real `GameModule.mount` entry,
 * opens the round from the shared `dailyPlanFor` start, drives it to a real
 * terminal settlement and checks the two storage contracts together:
 *
 * - one day's first settlement freezes `daily.history`; a second same-day
 *   settlement leaves the raw payload byte-for-byte identical and never writes
 *   the key again;
 * - the ordinary `report.history` still appends exactly one record per
 *   settlement, so the daily write neither suppresses nor duplicates it.
 *
 * The four 2D games replace only their scene with a recording stand-in (jsdom
 * has no canvas or WebGL renderer); the two DOM games use their existing
 * `?debug=1` observation and fixed-tick seams. No production code is changed.
 */

const sceneHarness = vi.hoisted(() => ({
  snake: [] as Array<{ readonly engine: unknown; readonly callbacks: unknown }>,
  tetris: [] as Array<{ readonly engine: unknown; readonly callbacks: unknown }>,
  breakout: [] as Array<{ readonly engine: unknown; readonly callbacks: unknown }>,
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
      engine: unknown,
      callbacks: unknown,
      _reduceMotion = false,
    ) {
      sceneHarness.snake.push({ engine, callbacks });
      this.onReady = (callbacks as SnakeSceneCallbacks).onReady;
      this.onReady?.();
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

    constructor(engine: unknown, callbacks: unknown) {
      sceneHarness.tetris.push({ engine, callbacks });
      this.onReady = (callbacks as TetrisSceneCallbacks).onReady;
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

    constructor(engine: unknown, callbacks: unknown) {
      sceneHarness.breakout.push({ engine, callbacks });
      this.onReady = (callbacks as BreakoutSceneCallbacks).onReady;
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

/** Namespaced storage key the daily store writes, as the browser sees it. */
const DAILY_HISTORY_KEY = `playground:v1:${DAILY_RECORD_STORAGE_KEY}`;

/** Namespaced storage key the report history writes, as the browser sees it. */
const REPORT_HISTORY_KEY = `playground:v1:${REPORT_HISTORY_STORAGE_KEY}`;

/** Pinned debug seed for ordinary remounts so 2048's board is reproducible. */
const ORDINARY_DEBUG_SEED = 3;

/** Frozen instant of each settlement; the two rounds sit an hour apart. */
const FIRST_SETTLEMENT_AT = new Date(2026, 11, 4, 8, 5, 30);
const SECOND_SETTLEMENT_AT = new Date(2026, 11, 4, 9, 5, 30);

/**
 * One pinned day per daily game.
 *
 * The dates are the documented rotation days, so a change to the epoch or the
 * rotation order breaks this file instead of silently testing another game.
 */
interface DailyFixture {
  readonly gameId: DailyGameId;
  readonly date: string;
}

const DAILY_FIXTURES: readonly DailyFixture[] = [
  { gameId: 'snake', date: '2026-12-09' },
  { gameId: 'tetris', date: '2026-12-10' },
  { gameId: '2048', date: '2026-12-11' },
  { gameId: 'breakout', date: '2026-12-12' },
  { gameId: 'minesweeper', date: '2026-12-07' },
  { gameId: 'zhen-sha', date: '2026-12-08' },
];

function fixtureFor(gameId: DailyGameId): DailyFixture {
  const fixture = DAILY_FIXTURES.find((entry) => entry.gameId === gameId);
  if (fixture === undefined) {
    throw new Error(`missing daily fixture for ${gameId}`);
  }
  return fixture;
}

/** The production daily start for one pinned day. */
function dailyStartFor(gameId: DailyGameId): GameStart {
  const fixture = fixtureFor(gameId);
  const plan = dailyPlanFor(fixture.date, gameId);
  if (!plan.ok) {
    throw new Error(`expected a valid daily plan for ${fixture.date}`);
  }
  expect(plan.gameId).toBe(gameId);
  return { seed: plan.seed, config: plan.config, daily: plan.date };
}

/** Look one daily game up in the static registry, never a direct import. */
function registryGame(gameId: DailyGameId): GameModule {
  const game = games.find((candidate) => candidate.meta.id === gameId);
  if (game === undefined) {
    throw new Error(`the registry is missing daily game ${gameId}`);
  }
  return game;
}

interface StoreWrite {
  readonly key: string;
  readonly value: string;
}

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();
  readonly writes: StoreWrite[] = [];

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
    this.writes.push({ key, value });
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  /** Number of writes to one key, so a rewrite is visible even if equal. */
  writesFor(key: string): number {
    return this.writes.filter((write) => write.key === key).length;
  }
}

function createServices(store: MemoryStore): GameServices {
  const storage = new StorageService(store);
  return { storage, audio: new AudioService(storage), reduceMotion: true };
}

interface CapturedScene<Engine, Callbacks> {
  readonly engine: Engine;
  readonly callbacks: Callbacks;
}

function lastSnakeScene(): CapturedScene<SnakeEngine, SnakeSceneCallbacks> {
  const scene = sceneHarness.snake.at(-1);
  if (scene === undefined) {
    throw new Error('snake should construct one scene');
  }
  return scene as CapturedScene<SnakeEngine, SnakeSceneCallbacks>;
}

function lastTetrisScene(): CapturedScene<TetrisEngine, TetrisSceneCallbacks> {
  const scene = sceneHarness.tetris.at(-1);
  if (scene === undefined) {
    throw new Error('tetris should construct one scene');
  }
  return scene as CapturedScene<TetrisEngine, TetrisSceneCallbacks>;
}

function lastBreakoutScene(): CapturedScene<BreakoutEngine, BreakoutSceneCallbacks> {
  const scene = sceneHarness.breakout.at(-1);
  if (scene === undefined) {
    throw new Error('breakout should construct one scene');
  }
  return scene as CapturedScene<BreakoutEngine, BreakoutSceneCallbacks>;
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`expected the element ${selector}`);
  }
  return element;
}

function textOf(root: HTMLElement, testId: string): string {
  return (
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.textContent?.trim() ??
    ''
  );
}

function pressedDifficulties(root: HTMLElement): string[] {
  return Array.from(
    root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] button[data-difficulty]',
    ),
  )
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.dataset.difficulty ?? '');
}

function difficultyPreferenceKey(gameId: DifficultyGameId): string {
  return `playground:v1:${difficultyStorageKey(gameId)}`;
}

function pressKey(code: string): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }),
  );
}

function clickCell(root: HTMLElement, row: number, col: number): void {
  required<HTMLButtonElement>(root, `[data-testid="cell-${row}-${col}"]`).click();
}

function minesweeperState(): MinesweeperSnapshot {
  const api = (
    window as unknown as {
      __playground?: { readonly getState: () => MinesweeperSnapshot };
    }
  ).__playground;
  if (api === undefined) {
    throw new Error('expected the minesweeper debug seam');
  }
  return api.getState();
}

function zhenShaApi(): ZhenShaDebugApiWithSettlement {
  const api = (
    window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }
  ).__playground;
  if (api === undefined) {
    throw new Error('expected the zhen-sha debug seam');
  }
  return api;
}

/** Full tetris board: every spawn collides, so a mounted round ends at once. */
const TETRIS_FULL_BOARD = Array.from({ length: 20 }, () => 'I'.repeat(10)).join(
  '/',
);

/** Full 2048 board whose first left press merges the top row and ends the run. */
const GAME_2048_STUCK_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';

/**
 * One terminal settlement per game through the seam each view already exposes.
 *
 * The assertions inside throw on a non-terminal outcome instead of silently
 * reading storage before the round actually finished.
 */
interface GameHarness {
  readonly gameId: DailyGameId;
  readonly game: GameModule;
  /** Debug query that exposes the deterministic terminal state for this game. */
  readonly debugQuery: string;
  /** Drive the mounted round to its terminal settlement. */
  readonly settle: (root: HTMLElement) => void;
}

const HARNESSES: readonly GameHarness[] = [
  {
    gameId: 'snake',
    game: registryGame('snake'),
    debugQuery: '&food=0,0',
    settle: (root) => {
      const scene = lastSnakeScene();
      required<HTMLButtonElement>(
        root,
        '[data-testid="overlay"] [data-action="primary"]',
      ).click();
      scene.engine.turn('up');
      for (let step = 0; step < 100; step += 1) {
        if (scene.engine.currentStatus !== 'running') {
          break;
        }
        scene.callbacks.onStep(scene.engine.step());
      }
      if (scene.engine.currentStatus !== 'gameover') {
        throw new Error('snake should collide with the top wall');
      }
    },
  },
  {
    gameId: 'tetris',
    game: registryGame('tetris'),
    debugQuery: `&board=${TETRIS_FULL_BOARD}`,
    settle: () => {
      // The mounted full board is already game over; one more sync proves the
      // settlement is created exactly once for the round.
      lastTetrisScene().callbacks.onStep('idle');
    },
  },
  {
    gameId: '2048',
    game: registryGame('2048'),
    debugQuery: `&board=${GAME_2048_STUCK_BOARD}&seed=135`,
    settle: (root) => {
      pressKey('ArrowLeft');
      if (textOf(root, 'status') !== '已结束') {
        throw new Error('2048 should be stuck after the first merge');
      }
    },
  },
  {
    gameId: 'breakout',
    game: registryGame('breakout'),
    debugQuery: '&lives=1&ball=240,700,0,600',
    settle: () => {
      const scene = lastBreakoutScene();
      for (let step = 0; step < 2_000; step += 1) {
        const update = scene.engine.update(1000 / 120);
        scene.callbacks.onStep(update);
        if (scene.engine.currentStatus === 'gameover') {
          return;
        }
      }
      throw new Error('breakout should exhaust its last life');
    },
  },
  {
    gameId: 'minesweeper',
    game: registryGame('minesweeper'),
    debugQuery: '',
    settle: (root) => {
      // The first reveal is safe, then one clicked mine ends the round.
      clickCell(root, 8, 8);
      const mine = minesweeperState()
        .board.flat()
        .find((cell) => cell.mine);
      if (mine === undefined) {
        throw new Error('expected a mine in the daily board');
      }
      clickCell(root, mine.row, mine.col);
      if (required<HTMLElement>(root, '[data-testid="minesweeper-game"]').dataset.status !== 'lost') {
        throw new Error('minesweeper should expose its loss');
      }
    },
  },
  {
    gameId: 'zhen-sha',
    game: registryGame('zhen-sha'),
    debugQuery: '',
    settle: () => {
      // Ten seconds of unanswered attacks end the duel.
      const api = zhenShaApi();
      api.step(600);
      if (api.getState().status !== 'lost') {
        throw new Error('zhen-sha should lose after unanswered attacks');
      }
    },
  },
];

interface MountedGame {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
}

let liveMounts: MountedGame[] = [];

/** Mount one registry game, exactly like the route layer: start already parsed. */
async function mountGame(
  harness: GameHarness,
  services: GameServices,
  start: GameStart,
): Promise<MountedGame> {
  const query = `debug=1${harness.debugQuery}&daily=${start.daily ?? ''}`;
  window.location.hash = `#/games/${harness.gameId}?${query}`;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await harness.game.mount(
    root,
    services,
    new AbortController().signal,
    start,
  );
  const mount = { root, handle };
  liveMounts.push(mount);
  return mount;
}

/** Mount an ordinary round (no start) after a pinned debug seed. */
async function mountOrdinaryGame(
  harness: GameHarness,
  services: GameServices,
): Promise<MountedGame> {
  window.location.hash = `#/games/${harness.gameId}?debug=1&seed=${ORDINARY_DEBUG_SEED}`;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await harness.game.mount(
    root,
    services,
    new AbortController().signal,
  );
  const mount = { root, handle };
  liveMounts.push(mount);
  return mount;
}

function destroyMount(mount: MountedGame): void {
  mount.handle.destroy();
  mount.root.remove();
  liveMounts = liveMounts.filter((entry) => entry !== mount);
}

function firstDailyRecord(entries: readonly DailyRecordEntry[]): DailyRecordEntry {
  const entry = entries[0];
  if (entry === undefined) {
    throw new Error('expected one daily record');
  }
  return entry;
}

function reportCards(entries: readonly ReportHistoryEntry[]): readonly unknown[] {
  return entries.map((entry) => entry.card);
}

function harnessFor(gameId: DifficultyGameId): GameHarness {
  const harness = HARNESSES.find((entry) => entry.gameId === gameId);
  if (harness === undefined) {
    throw new Error(`missing daily harness for ${gameId}`);
  }
  return harness;
}

function capturedDifficultyState(gameId: DifficultyGameId): unknown {
  switch (gameId) {
    case 'snake':
      return lastSnakeScene().engine.state;
    case 'tetris':
      return lastTetrisScene().engine.state;
    case 'breakout':
      return lastBreakoutScene().engine.state;
    case '2048': {
      if (sceneHarness.game2048 === null) {
        throw new Error('2048 should paint its opening snapshot');
      }
      return sceneHarness.game2048;
    }
  }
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

function assertDifficultyEngine(
  gameId: DifficultyGameId,
  tier: 'easy' | 'normal' | 'hard',
  snapshot: unknown,
  seed: number,
): void {
  switch (gameId) {
    case 'snake': {
      const stepMs = { easy: 190, normal: 150, hard: 115 }[tier];
      expect(snapshot).toMatchObject({ stepMs, baseStepMs: stepMs });
      return;
    }
    case 'tetris': {
      const gravityMs = { easy: 1100, normal: 800, hard: 550 }[tier];
      expect(snapshot).toMatchObject({ gravityMs });
      return;
    }
    case 'breakout': {
      const expected = {
        easy: { lives: 5, ballSpeed: 280, paddle: { width: 128 } },
        normal: { lives: 3, ballSpeed: 320, paddle: { width: 96 } },
        hard: { lives: 2, ballSpeed: 380, paddle: { width: 72 } },
      }[tier];
      expect(snapshot).toMatchObject(expected);
      return;
    }
    case '2048':
      expect(snapshot).toEqual(expected2048Opening(seed, tier));
      return;
  }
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
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(FIRST_SETTLEMENT_AT);
  sceneHarness.snake.length = 0;
  sceneHarness.tetris.length = 0;
  sceneHarness.breakout.length = 0;
  sceneHarness.game2048 = null;
  window.location.hash = '';
});

afterEach(() => {
  for (const mount of liveMounts) {
    try {
      mount.handle.destroy();
    } catch {
      // A failed test may already have torn part of the view down.
    }
    mount.root.remove();
  }
  liveMounts = [];
  document.body.replaceChildren();
  window.location.hash = '';
  delete (window as unknown as { __playground?: unknown }).__playground;
  sceneHarness.snake.length = 0;
  sceneHarness.tetris.length = 0;
  sceneHarness.breakout.length = 0;
  sceneHarness.game2048 = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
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

describe('daily settlement wiring across the six games', () => {
  it('covers every daily-enabled registry game exactly once', () => {
    const registered = games
      .filter((game) => isDailyGameId(game.meta.id))
      .map((game) => game.meta.id)
      .sort();

    expect(registered).toEqual([...DAILY_GAME_IDS].sort());
    expect(HARNESSES.map((harness) => harness.gameId).sort()).toEqual(registered);
    expect(new Set(HARNESSES.map((harness) => harness.gameId)).size).toBe(
      HARNESSES.length,
    );
  });

  for (const harness of HARNESSES) {
    it(`keeps one daily record and one report per ${harness.gameId} settlement`, async () => {
      const fixture = fixtureFor(harness.gameId);
      const start = dailyStartFor(harness.gameId);
      const store = new MemoryStore();
      const services = createServices(store);

      vi.setSystemTime(FIRST_SETTLEMENT_AT);
      const first = await mountGame(harness, services, start);
      harness.settle(first.root);

      // The first settlement writes the day's check-in exactly once.
      expect(store.writesFor(DAILY_HISTORY_KEY)).toBe(1);
      const firstRaw = store.getItem(DAILY_HISTORY_KEY);
      if (firstRaw === null) {
        throw new Error(`${harness.gameId} should write a daily record`);
      }
      const storedPayload = JSON.parse(firstRaw) as {
        readonly version: number;
        readonly entries: readonly unknown[];
      };
      expect(storedPayload.version).toBe(1);
      expect(storedPayload.entries).toHaveLength(1);

      const firstDaily = createDailyRecords(services.storage).list();
      expect(firstDaily).toHaveLength(1);
      expect(firstDailyRecord(firstDaily)).toMatchObject({
        date: fixture.date,
        game: harness.gameId,
      });
      expect(firstDailyRecord(firstDaily).card.gameId).toBe(harness.gameId);

      // The report history keeps its existing one-record-per-settlement rule.
      const firstReports = createReportHistory(services.storage).list();
      expect(firstReports).toHaveLength(1);
      expect(store.writesFor(REPORT_HISTORY_KEY)).toBe(1);
      expect(firstReports[0]?.at).toBe(FIRST_SETTLEMENT_AT.getTime());
      expect(firstReports[0]?.card).toEqual(firstDailyRecord(firstDaily).card);

      destroyMount(first);

      // A second opening of the same day is a fresh round with the same start.
      vi.setSystemTime(SECOND_SETTLEMENT_AT);
      const second = await mountGame(harness, services, start);
      harness.settle(second.root);

      // First write wins: no rewrite, and the raw payload is identical
      // character for character.
      expect(store.getItem(DAILY_HISTORY_KEY)).toBe(firstRaw);
      expect(store.writesFor(DAILY_HISTORY_KEY)).toBe(1);
      expect(createDailyRecords(services.storage).list()).toEqual(firstDaily);

      // The ordinary report history still appends one record for the second
      // settlement; the daily no-op neither suppresses nor duplicates it.
      const secondReports = createReportHistory(services.storage).list();
      expect(secondReports).toHaveLength(2);
      expect(store.writesFor(REPORT_HISTORY_KEY)).toBe(2);
      expect(secondReports[0]?.at).toBe(SECOND_SETTLEMENT_AT.getTime());
      expect(secondReports[0]?.card.timeLabel).not.toBe(
        firstReports[0]?.card.timeLabel,
      );
      expect(secondReports.at(-1)?.card).toEqual(firstDailyRecord(firstDaily).card);
      expect(reportCards(secondReports)).toContainEqual(
        firstDailyRecord(firstDaily).card,
      );

      destroyMount(second);
    });
  }
});

describe('daily settlement keeps local difficulty preferences', () => {
  for (const gameId of DIFFICULTY_GAME_IDS) {
    for (const tier of ['easy', 'hard'] as const) {
      it(`keeps ${gameId}'s stored ${tier} preference after a daily settlement and ordinary remount`, async () => {
        const harness = harnessFor(gameId);
        const fixture = fixtureFor(gameId);
        const dailyDate = fixture.date;
        const plan = dailyPlanFor(dailyDate, gameId);
        if (!plan.ok) {
          throw new Error(`expected a valid daily plan for ${dailyDate}`);
        }
        const start: GameStart = {
          seed: plan.seed,
          config: plan.config,
          daily: plan.date,
        };
        const store = new MemoryStore();
        const key = difficultyPreferenceKey(gameId);
        store.setItem(key, tier);
        const seededWrites = store.writesFor(key);
        const services = createServices(store);

        vi.setSystemTime(FIRST_SETTLEMENT_AT);
        const daily = await mountGame(harness, services, start);
        // The daily round opens at normal even though the preference says otherwise.
        expect(pressedDifficulties(daily.root)).toEqual(['normal']);
        harness.settle(daily.root);
        expect(store.getItem(key)).toBe(tier);
        expect(store.writesFor(key), `${gameId} daily settlement`).toBe(
          seededWrites,
        );
        destroyMount(daily);

        // After the daily settlement, the ordinary entry (no start) still
        // reads the original local preference and rebuilds that tier's engine.
        const ordinary = await mountOrdinaryGame(harness, services);
        expect(pressedDifficulties(ordinary.root)).toEqual([tier]);
        assertDifficultyEngine(
          gameId,
          tier,
          capturedDifficultyState(gameId),
          ORDINARY_DEBUG_SEED,
        );
        expect(store.getItem(key)).toBe(tier);
        expect(store.writesFor(key), `${gameId} ordinary entry`).toBe(
          seededWrites,
        );
        destroyMount(ordinary);
      });
    }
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
