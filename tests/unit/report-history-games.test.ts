// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../src/core/audio';
import type { GameHandle, GameServices } from '../../src/core/game';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import type { Canvas2DConfig, Canvas2DRuntime } from '../../src/engine/canvas2d';
import { createReportHistory, type ReportHistoryEntry } from '../../src/share/report-history';
import type { BreakoutEngine, BreakoutStatus } from '../../src/games/breakout/engine';
import type { SnakeEngine } from '../../src/games/snake/engine';
import type { TetrisEngine } from '../../src/games/tetris/engine';
import { mount2048 } from '../../src/games/2048/view';
import { mountBreakout } from '../../src/games/breakout/view';
import { mountMinesweeper } from '../../src/games/minesweeper/view';
import { mountSnake } from '../../src/games/snake/snake-view';
import { mountTetris } from '../../src/games/tetris/tetris-view';
import {
  mountZhenSha,
  type ZhenShaDebugApiWithSettlement,
} from '../../src/games/zhen-sha/zhen-sha-view';

/**
 * Cross-game matrix for the automatic report-history write (#718).
 *
 * The six per-view tests prove each game in depth; this file is the single
 * place that drives all six real views through their existing debug seams and
 * reads the stored table through a fresh `StorageService`, so one missing
 * `recordReportCard` call cannot hide behind per-game coverage drift. Deleting
 * any view's `recordReportCard` call makes the matching case here fail
 * (verified by mutation).
 *
 * Most cases use one fixed terminal state per game and assert the exact
 * gameId / result / primaryNumber, exactly one stored record, and that a
 * duplicate sync and a restart do not append. Breakout additionally asserts a
 * cleared level writes nothing; 2048 and Tetris also cover restarting into a
 * new run.
 *
 * Phaser, the four Phaser scenes and the shared PNG renderer are replaced, as
 * the per-game jsdom view tests do (the renderer is never exercised here);
 * every game engine, view, overlay and the shared report-history module stay
 * real.
 */

const harness = vi.hoisted(() => ({
  breakoutEngine: null as unknown,
  breakoutCallbacks: null as null | {
    onStep: (result: unknown) => void;
    onReady?: () => void;
  },
  snakeEngine: null as unknown,
  snakeCallbacks: null as null | {
    onStep: (result: unknown) => void;
    onReady?: () => void;
  },
  tetrisEngine: null as unknown,
  tetrisCallbacks: null as null | {
    onAction: (action: string) => void;
    onStep: (result: string) => void;
    onReady?: () => void;
  },
}));

vi.mock('../../src/engine/phaser2d', () => ({
  createPhaser2DGame: () => ({
    game: { loop: { sleep: (): void => {}, wake: (): void => {} } },
    destroy: (): void => {},
  }),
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
 * Canvas 2D seam beside the existing Phaser one.
 *
 * t2 / t3 migrate Tetris and Breakout only inside their own directories, so
 * these four shared tests keep both runtime mocks: games still on Phaser use
 * `createPhaser2DGame`, migrated games use `createCanvas2D`. The fake records
 * every config callback (a future per-game assertion can drive update / input)
 * and resolves `ready` in the same microtask as `onReady`, the way the real
 * runtime does after its first painted frame. Destroying before that microtask
 * leaves `ready` pending.
 */
const canvasHarness = vi.hoisted(() => ({
  configs: [] as FakeCanvas2DConfig[],
  runtimes: [] as FakeCanvas2DRuntime[],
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

    render(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/games/breakout/scene', () => ({
  BreakoutScene: class {
    constructor(engine: unknown, callbacks: unknown) {
      harness.breakoutEngine = engine;
      harness.breakoutCallbacks = callbacks as NonNullable<
        typeof harness.breakoutCallbacks
      >;
      // The Phaser view still expects its scene to announce the first frame.
      queueMicrotask(() => harness.breakoutCallbacks?.onReady?.());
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
      harness.breakoutCallbacks?.onReady?.();
    }

    requestFixedSteps(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/games/snake/scene', () => ({
  SnakeScene: class {
    constructor(
      engine: unknown,
      callbacks: unknown,
      _reduceMotion = false,
    ) {
      harness.snakeEngine = engine;
      harness.snakeCallbacks = callbacks as NonNullable<
        typeof harness.snakeCallbacks
      >;
      harness.snakeCallbacks.onReady?.();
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
      harness.snakeCallbacks?.onReady?.();
    }

    resetRunState(): void {}

    requestFixedTicks(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/games/tetris/scene', () => ({
  TetrisScene: class {
    constructor(engine: unknown, callbacks: unknown) {
      harness.tetrisEngine = engine;
      harness.tetrisCallbacks = callbacks as NonNullable<
        typeof harness.tetrisCallbacks
      >;
      // The Phaser view still expects its scene to announce the first frame.
      queueMicrotask(() => harness.tetrisCallbacks?.onReady?.());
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
      harness.tetrisCallbacks?.onReady?.();
    }

    resetRunState(): void {}

    flashClear(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/share/report-card-renderer', () => ({
  exportReportCardPng: async (): Promise<Blob> =>
    new Blob(['png'], { type: 'image/png' }),
}));

const NOW = new Date(2026, 11, 4, 8, 5, 30).getTime();
const LATER = new Date(2026, 11, 4, 9, 30, 0).getTime();

/** Full 2048 board whose first left move merges once and ends the run. */
const STUCK_2048_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';
/** 2048 board with no legal move at all, so mount is already settled. */
const DEAD_2048_BOARD = '2,4,2,4/4,2,4,2/2,4,2,4/4,2,4,2';

/** Breakout with one life and a ball that falls out almost immediately. */
const BREAKOUT_GAMEOVER_HASH = '#/games/breakout?debug=1&lives=1&ball=240,700,0,600';
/** Breakout with the only remaining brick pre-placed and the ball heading into it. */
const BREAKOUT_LEVELCLEAR_HASH = '#/games/breakout?debug=1&bricks=0,0&ball=44,130,0,-600';

/** 5x5 minesweeper board with one fixed mine at (0,0). */
const MINESWEEPER_LOSS_HASH =
  '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0&mines=0,0';
const MINESWEEPER_MINE = { row: 0, col: 0 } as const;

/** Fixed fruit at (0,0) keeps it out of the straight-up death path. */
const SNAKE_LOSS_HASH = '#/games/snake?debug=1&food=0,0';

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

const handles: GameHandle[] = [];
const originalGetContext = HTMLCanvasElement.prototype.getContext;

/**
 * One fake 2D context per canvas: every method is a recording no-op and every
 * property assignment sticks, matching the per-game view tests' stand-ins.
 */
const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

function fakeContext(): CanvasRenderingContext2D {
  const target: Record<PropertyKey, unknown> = {};
  return new Proxy(target, {
    get(object, property) {
      if (property in object) {
        return object[property];
      }
      const noop = (): undefined => undefined;
      object[property] = noop;
      return noop;
    },
    set(object, property, value) {
      object[property] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  harness.breakoutEngine = null;
  harness.breakoutCallbacks = null;
  harness.snakeEngine = null;
  harness.snakeCallbacks = null;
  harness.tetrisCallbacks = null;
  HTMLCanvasElement.prototype.getContext = vi.fn(function (
    this: HTMLCanvasElement,
  ) {
    let context = contexts.get(this);
    if (context === undefined) {
      context = fakeContext();
      contexts.set(this, context);
    }
    return context;
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()?.destroy();
  }
  document.body.replaceChildren();
  delete (window as unknown as { __playground?: unknown }).__playground;
  window.location.hash = '';
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  vi.useRealTimers();
});

function servicesFor(store: MemoryStore): GameServices {
  const storage = new StorageService(store);
  return { storage, audio: new AudioService(storage), reduceMotion: true };
}

function appendRoot(): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  return root;
}

function track(handle: GameHandle): void {
  handles.push(handle);
}

function historyOf(store: MemoryStore): ReportHistoryEntry[] {
  return createReportHistory(new StorageService(store)).list();
}

function requireOne(
  store: MemoryStore,
  expected: {
    readonly gameId: string;
    readonly result: 'won' | 'lost';
    readonly primaryNumber: number;
  },
): ReportHistoryEntry {
  const entries = historyOf(store);
  expect(entries, 'exactly one record').toHaveLength(1);
  const entry = entries[0];
  if (entry === undefined) {
    throw new Error('Expected one report-history record');
  }
  expect(entry.card).toMatchObject(expected);
  expect(entry.at).toBe(NOW);
  return entry;
}

function requireStillOne(store: MemoryStore): void {
  const entries = historyOf(store);
  expect(entries, 'duplicate sync / restart must not append').toHaveLength(1);
  // The first settlement's time stays frozen, so the record was not replaced.
  expect(entries[0]?.at).toBe(NOW);
}

function elementIn<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Expected element ${selector}`);
  }
  return element;
}

function pressKey(code: string): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      code,
      key: code,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function click(root: ParentNode, selector: string): void {
  elementIn<HTMLButtonElement>(root, selector).dispatchEvent(
    new MouseEvent('click', { bubbles: true }),
  );
}

function breakoutEngine(): BreakoutEngine {
  const engine = harness.breakoutEngine as BreakoutEngine | null;
  if (engine === null) {
    throw new Error('Expected the mocked Breakout scene to receive the engine');
  }
  return engine;
}

function snakeEngine(): SnakeEngine {
  const engine = harness.snakeEngine as SnakeEngine | null;
  if (engine === null) {
    throw new Error('Expected the mocked Snake scene to receive the engine');
  }
  return engine;
}

function tetrisEngine(): TetrisEngine {
  const engine = harness.tetrisEngine as TetrisEngine | null;
  if (engine === null) {
    throw new Error('Expected the mocked Tetris scene to receive the engine');
  }
  return engine;
}

/** Advance the real Breakout engine until it reaches `status`, syncing frames. */
function advanceBreakoutUntil(status: BreakoutStatus): void {
  const engine = breakoutEngine();
  for (let step = 0; step < 2_000; step += 1) {
    const result = engine.update(1000 / 120);
    harness.breakoutCallbacks?.onStep(result);
    if (engine.currentStatus === status) {
      return;
    }
  }
  throw new Error(`Breakout did not reach ${status}`);
}

/** Drive the real Tetris engine with hard drops until the stack tops out. */
function playTetrisUntilGameOver(root: HTMLElement): void {
  for (let drop = 0; drop < 500; drop += 1) {
    if (
      elementIn<HTMLElement>(root, '[data-testid="tetris-game"]').dataset
        .status === 'gameover'
    ) {
      return;
    }
    harness.tetrisCallbacks?.onAction('hardDrop');
  }
  throw new Error('Tetris did not reach gameover within 500 hard drops');
}

describe('automatic report history across the six games', () => {
  it('2048 appends one loss record and does not append on a settled-board resync', async () => {
    // A board with no legal move is settled as soon as the view mounts.
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = `#/games/2048?debug=1&board=${DEAD_2048_BOARD}&seed=135`;
    track(
      await mount2048(root, servicesFor(store), new AbortController().signal),
    );

    requireOne(store, { gameId: '2048', result: 'lost', primaryNumber: 0 });

    // Starting the already-finished run syncs the same settlement again, which
    // also enables the restart button and proves the press was handled.
    vi.setSystemTime(LATER);
    pressKey('ArrowLeft');
    expect(
      elementIn<HTMLButtonElement>(root, '[data-testid="restart-button"]').disabled,
    ).toBe(false);
    requireStillOne(store);
  });

  it('2048 records the merged score of a played-out loss', async () => {
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = `#/games/2048?debug=1&board=${STUCK_2048_BOARD}&seed=135`;
    track(
      await mount2048(root, servicesFor(store), new AbortController().signal),
    );

    pressKey('ArrowLeft');

    expect(
      elementIn<HTMLElement>(root, '[data-testid="status"]').textContent,
    ).toBe('已结束');
    requireOne(store, { gameId: '2048', result: 'lost', primaryNumber: 4 });

    // Restarting clears the settlement without appending it again.
    vi.setSystemTime(LATER);
    click(root, '[data-testid="restart-button"]');
    requireStillOne(store);

    // The next finished run is a new settlement and appends its own record.
    pressKey('ArrowLeft');
    expect(historyOf(store)).toHaveLength(2);
  });

  it('Breakout appends one loss record and ignores repeated terminal syncs', async () => {
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = BREAKOUT_GAMEOVER_HASH;
    track(
      await mountBreakout(root, servicesFor(store), new AbortController().signal),
    );

    advanceBreakoutUntil('gameover');
    const score = breakoutEngine().state.score;
    requireOne(store, {
      gameId: 'breakout',
      result: 'lost',
      primaryNumber: score,
    });

    // A repeated terminal frame and a restart must not append.
    vi.setSystemTime(LATER);
    advanceBreakoutUntil('gameover');
    requireStillOne(store);
    click(root, '[data-testid="overlay"] [data-action="primary"]');
    expect(breakoutEngine().currentStatus).toBe('running');
    requireStillOne(store);
  });

  it('Breakout never writes a record for a cleared level', async () => {
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = BREAKOUT_LEVELCLEAR_HASH;
    track(
      await mountBreakout(root, servicesFor(store), new AbortController().signal),
    );

    advanceBreakoutUntil('levelclear');

    // The cleared level keeps its manual save button but is not terminal.
    expect(
      root.querySelectorAll('[data-testid="report-save-button"]'),
    ).toHaveLength(1);
    expect(historyOf(store)).toHaveLength(0);
    click(root, '[data-testid="overlay"] [data-action="primary"]');
    expect(historyOf(store)).toHaveLength(0);
  });

  it('Minesweeper appends one loss record and does not append on restart', async () => {
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = MINESWEEPER_LOSS_HASH;
    track(
      await mountMinesweeper(
        root,
        servicesFor(store),
        new AbortController().signal,
      ),
    );

    elementIn<HTMLButtonElement>(
      root,
      `[data-testid="cell-${MINESWEEPER_MINE.row}-${MINESWEEPER_MINE.col}"]`,
    ).click();

    requireOne(store, {
      gameId: 'minesweeper',
      result: 'lost',
      primaryNumber: 0,
    });

    vi.setSystemTime(LATER);
    click(root, '[data-testid="restart-button"]');
    expect(
      elementIn<HTMLElement>(root, '[data-testid="minesweeper-game"]').dataset
        .status,
    ).toBe('ready');
    requireStillOne(store);
  });

  it('Snake appends one loss record and does not append on repeated syncs or restart', async () => {
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = SNAKE_LOSS_HASH;
    track(
      await mountSnake(root, servicesFor(store), new AbortController().signal),
    );

    // Start the debug run, then steer straight into the top wall.
    click(root, '[data-testid="overlay"] [data-action="primary"]');
    const engine = snakeEngine();
    engine.turn('up');
    for (let step = 0; step < 100; step += 1) {
      if (engine.currentStatus !== 'running') {
        break;
      }
      const result = engine.step();
      harness.snakeCallbacks?.onStep(result);
    }
    expect(engine.currentStatus).toBe('gameover');

    requireOne(store, { gameId: 'snake', result: 'lost', primaryNumber: 0 });

    // Later terminal frame callbacks reuse the frozen settlement.
    vi.setSystemTime(LATER);
    harness.snakeCallbacks?.onStep('idle');
    harness.snakeCallbacks?.onStep('idle');
    requireStillOne(store);

    // "再来一局" starts a new round; the old settlement must not be appended.
    click(root, '[data-testid="overlay"] [data-action="primary"]');
    expect(engine.currentStatus).toBe('running');
    requireStillOne(store);
  });

  it('Tetris appends one record when a full board tops out and keeps it across resyncs', async () => {
    const store = new MemoryStore();
    const root = appendRoot();
    const rows = Array.from({ length: 20 }, () => 'I'.repeat(10));
    window.location.hash = `#/games/tetris?debug=1&board=${rows.join('/')}`;
    track(
      await mountTetris(root, servicesFor(store), new AbortController().signal),
    );

    requireOne(store, { gameId: 'tetris', result: 'lost', primaryNumber: 0 });

    vi.setSystemTime(LATER);
    harness.tetrisCallbacks?.onStep('idle');
    harness.tetrisCallbacks?.onStep('idle');
    requireStillOne(store);
  });

  it('Tetris does not append when a played-out loss is restarted', async () => {
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = '#/games/tetris?debug=1';
    track(
      await mountTetris(root, servicesFor(store), new AbortController().signal),
    );

    playTetrisUntilGameOver(root);
    requireOne(store, {
      gameId: 'tetris',
      result: 'lost',
      primaryNumber: tetrisEngine().state.score,
    });

    vi.setSystemTime(LATER);
    click(root, '[data-testid="overlay"] [data-action="primary"]');
    expect(
      elementIn<HTMLElement>(root, '[data-testid="tetris-game"]').dataset.status,
    ).toBe('running');
    requireStillOne(store);
  });

  it('Zhen Sha appends one won record and does not append on later steps or restart', () => {
    const store = new MemoryStore();
    const root = appendRoot();
    window.location.hash = '#/games/zhen-sha?debug=1';
    track(mountZhenSha(root, servicesFor(store), new AbortController().signal));

    const api = (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement })
      .__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Expected the Zhen Sha debug seam');
    }

    // Fixed win: three perfect parries at ticks 180 / 360 / 540, then a
    // charge + strike inside the break.
    api.step(180);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.input('charge');
    api.step(1);
    api.input('strike');
    api.step(1);
    expect(api.getState().status).toBe('won');

    requireOne(store, { gameId: 'zhen-sha', result: 'won', primaryNumber: 3 });

    // Later frames reuse the frozen settlement; restarting is not a settlement.
    vi.setSystemTime(LATER);
    api.step(12);
    requireStillOne(store);
    elementIn<HTMLButtonElement>(root, '[data-testid="overlay-restart"]').click();
    expect(api.getState().status).toBe('playing');
    requireStillOne(store);
  });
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
