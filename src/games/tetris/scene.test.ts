// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createCanvas2D, type Canvas2DRuntime } from '../../engine/canvas2d';
import {
  createSeededRng,
  TetrisEngine,
  type Board,
  type BoardCell,
  type StepResult,
  type TetrisEngineOptions,
} from './engine';
import { TetrisScene, type TetrisAction } from './scene';

/**
 * The scene runs against the real Canvas 2D runtime through its documented
 * test seams: a fake 2D context and a manual frame scheduler. jsdom has no
 * renderer and no animation clock, so the tests drive `onUpdate` exactly as
 * the browser would.
 */

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fillStyle: string;
  readonly strokeStyle: string;
  readonly lineWidth: number;
  readonly kind: 'fill' | 'stroke';
}

function createFakeContext() {
  const records = {
    fills: [] as string[],
    rects: [] as RecordedRect[],
  };
  const context = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'start' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn((x: number, y: number, width: number, height: number) => {
      records.rects.push({
        x,
        y,
        width,
        height,
        fillStyle: context.fillStyle,
        strokeStyle: context.strokeStyle,
        lineWidth: context.lineWidth,
        kind: 'fill',
      });
    }),
    strokeRect: vi.fn((x: number, y: number, width: number, height: number) => {
      records.rects.push({
        x,
        y,
        width,
        height,
        fillStyle: context.fillStyle,
        strokeStyle: context.strokeStyle,
        lineWidth: context.lineWidth,
        kind: 'stroke',
      });
    }),
    beginPath: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(() => {
      records.fills.push(context.fillStyle);
    }),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
  };
  return { context, records };
}

type FakeContext = ReturnType<typeof createFakeContext>['context'];
type FakeRecords = ReturnType<typeof createFakeContext>['records'];

function createScheduler() {
  let nextHandle = 1;
  const pending = new Map<number, FrameRequestCallback>();
  return {
    request: vi.fn((callback: FrameRequestCallback): number => {
      const handle = nextHandle;
      nextHandle += 1;
      pending.set(handle, callback);
      return handle;
    }),
    cancel: vi.fn((handle: number): void => {
      pending.delete(handle);
    }),
    frame(timestamp: number): void {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) {
        callback(timestamp);
      }
    },
  };
}

type FakeScheduler = ReturnType<typeof createScheduler>;

interface CallbackSpies {
  onAction: Mock<(action: TetrisAction) => void>;
  onStep: Mock<(result: StepResult) => void>;
  onReady: Mock<() => void>;
}

interface SceneHarness {
  readonly runtime: Canvas2DRuntime;
  readonly scene: TetrisScene;
  readonly callbacks: CallbackSpies;
  readonly parent: HTMLElement;
  readonly context: FakeContext;
  readonly records: FakeRecords;
  readonly scheduler: FakeScheduler;
  readonly canvas: HTMLCanvasElement;
  frame(timestamp: number): void;
}

const activeRuntimes: Canvas2DRuntime[] = [];
const activeScenes: TetrisScene[] = [];

function createHarness(
  engine: TetrisEngine,
  options: {
    width?: number;
    height?: number;
    reduceMotion?: boolean;
  } = {},
): SceneHarness {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  Object.defineProperty(parent, 'clientWidth', {
    configurable: true,
    get: () => options.width ?? 360,
  });
  Object.defineProperty(parent, 'clientHeight', {
    configurable: true,
    get: () => options.height ?? 720,
  });

  const { context, records } = createFakeContext();
  const scheduler = createScheduler();
  const callbacks: CallbackSpies = {
    onAction: vi.fn<(action: TetrisAction) => void>(),
    onStep: vi.fn<(result: StepResult) => void>(),
    onReady: vi.fn<() => void>(),
  };
  const scene = new TetrisScene(engine, callbacks, options.reduceMotion ?? false);
  const runtime = createCanvas2D({
    parent,
    devicePixelRatio: 1,
    maxDelta: 250,
    createContext: () => context as unknown as CanvasRenderingContext2D,
    requestFrame: scheduler.request,
    cancelFrame: scheduler.cancel,
    onResize: (size) => scene.resize(size),
    onUpdate: (time, delta) => scene.update(time, delta),
    onKeyDown: (event) => scene.keyDown(event),
    onKeyUp: (event) => scene.keyUp(event),
    onPointerDown: (point) => scene.pointerDown(point),
    onPointerMove: (point, event) => scene.pointerMove(point, event),
    onPointerUp: (point) => scene.pointerUp(point),
    onPointerLeave: (point) => scene.pointerLeave(point),
    onReady: () => scene.notifyReady(),
  });
  scene.attach(runtime);
  activeRuntimes.push(runtime);
  activeScenes.push(scene);

  return {
    runtime,
    scene,
    callbacks,
    parent,
    context,
    records,
    scheduler,
    canvas: runtime.canvas,
    frame(timestamp: number): void {
      scheduler.frame(timestamp);
    },
  };
}

function keyEvent(
  type: 'keydown' | 'keyup',
  code: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  return new KeyboardEvent(type, {
    code,
    key: code,
    bubbles: true,
    cancelable: true,
    ...init,
  });
}

function makeEngine(
  options: TetrisEngineOptions = {},
  startAfter = true,
): TetrisEngine {
  const engine = new TetrisEngine({
    rng: createSeededRng(1),
    initialPiece: 'O',
    ...options,
  });
  if (startAfter) {
    engine.start();
  }
  return engine;
}

function emptyRows(count: number): BoardCell[][] {
  return Array.from({ length: count }, () =>
    Array.from({ length: 10 }, () => null as BoardCell),
  );
}

afterEach(() => {
  for (const scene of activeScenes) {
    scene.destroy();
  }
  for (const runtime of activeRuntimes) {
    runtime.destroy();
  }
  activeScenes.length = 0;
  activeRuntimes.length = 0;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('ready handshake', () => {
  it('fires onReady only after a real runtime frame painted, exactly once', () => {
    const engine = makeEngine({ initialPiece: 'O' }, false);
    const harness = createHarness(engine);

    // attach() draws once, but ready belongs to the runtime's first frame.
    expect(harness.callbacks.onReady).not.toHaveBeenCalled();

    harness.frame(16);
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
    expect(harness.runtime.isReady).toBe(true);

    harness.frame(32);
    harness.scene.notifyReady();
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
  });

  it('does not fire ready when the scene is destroyed before the first frame', () => {
    const engine = makeEngine({ initialPiece: 'O' }, false);
    const harness = createHarness(engine);

    harness.scene.destroy();
    harness.runtime.destroy();
    harness.scene.notifyReady();

    expect(harness.callbacks.onReady).not.toHaveBeenCalled();
  });
});

describe('fixed stepping and soft drop', () => {
  it('accumulates gravity ticks and caps a huge frame delta at 250ms', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;
    harness.callbacks.onStep.mockClear();

    // A 10s frame is capped at 250ms, so it must not trigger the 800ms tick.
    harness.scene.update(100, 10_000);
    expect(engine.state.active?.y).toBe(startY);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();

    harness.scene.update(350, 250);
    harness.scene.update(600, 250);
    expect(engine.state.active?.y).toBe(startY);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();

    // 250 + 250 + 250 + 250 = 1000ms: one 800ms tick, 200ms left over.
    harness.scene.update(850, 250);
    expect(engine.state.active?.y).toBe(startY + 1);
    expect(harness.callbacks.onStep).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.onStep).toHaveBeenCalledWith('moved');
  });

  it('soft-drops once on keydown, repeats while held every 45ms and stops on keyup', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;
    harness.callbacks.onStep.mockClear();

    const down = keyEvent('keydown', 'ArrowDown');
    harness.scene.keyDown(down);
    expect(down.defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.onAction).toHaveBeenCalledWith('softDrop');

    // A repeated keydown fires the tap action only once but keeps it held.
    const repeat = keyEvent('keydown', 'ArrowDown', { repeat: true });
    harness.scene.keyDown(repeat);
    expect(harness.callbacks.onAction).toHaveBeenCalledTimes(1);

    harness.scene.update(100, 44);
    expect(engine.state.active?.y).toBe(startY);

    harness.scene.update(145, 1);
    expect(engine.state.active?.y).toBe(startY + 1);
    expect(harness.callbacks.onStep).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.onStep).toHaveBeenLastCalledWith('moved');

    // 90ms held advances two 45ms soft-drop steps.
    harness.scene.update(235, 90);
    expect(engine.state.active?.y).toBe(startY + 3);
    expect(harness.callbacks.onStep).toHaveBeenCalledTimes(3);

    harness.scene.keyUp(keyEvent('keyup', 'ArrowDown'));
    harness.callbacks.onStep.mockClear();
    harness.scene.update(280, 45);
    expect(engine.state.active?.y).toBe(startY + 3);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
  });

  it('locks a resting piece through step instead of waiting for gravity', () => {
    const board: Board = [
      ...emptyRows(18),
      Array.from({ length: 10 }, () => null as BoardCell),
      Array.from({ length: 10 }, (_, column) =>
        column < 8 ? ('I' as BoardCell) : null,
      ),
    ];
    const engine = makeEngine({
      initialPiece: { type: 'O', x: 8, y: 18 },
      initialBoard: board,
    });
    const harness = createHarness(engine);
    harness.callbacks.onStep.mockClear();

    harness.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    harness.scene.update(45, 45);

    expect(engine.state.lines).toBe(1);
    expect(harness.callbacks.onStep).toHaveBeenCalledWith('cleared');
  });
});

describe('keyboard input', () => {
  it('maps movement, rotation, drop, pause and restart with preventDefault', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);

    const press = (code: string, init: KeyboardEventInit = {}): KeyboardEvent => {
      const event = keyEvent('keydown', code, init);
      window.dispatchEvent(event);
      return event;
    };

    const left = press('ArrowLeft');
    expect(left.defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('left');

    // Left/right keep moving on browser key repeat.
    press('ArrowLeft', { repeat: true });
    expect(
      harness.callbacks.onAction.mock.calls.filter((call) => call[0] === 'left'),
    ).toHaveLength(2);

    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('right');

    expect(press('ArrowUp').defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('rotate');
    press('ArrowUp', { repeat: true });
    expect(
      harness.callbacks.onAction.mock.calls.filter((call) => call[0] === 'rotate'),
    ).toHaveLength(1);

    expect(press('Space').defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('hardDrop');
    press('Space', { repeat: true });
    expect(
      harness.callbacks.onAction.mock.calls.filter((call) => call[0] === 'hardDrop'),
    ).toHaveLength(1);

    expect(press('KeyP').defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('pause');
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(
      harness.callbacks.onAction.mock.calls.filter((call) => call[0] === 'pause'),
    ).toHaveLength(2);

    expect(press('KeyR').defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('restart');
    press('KeyR', { repeat: true });
    expect(
      harness.callbacks.onAction.mock.calls.filter((call) => call[0] === 'restart'),
    ).toHaveLength(1);
  });

  it('deduplicates the same native event object', () => {
    const harness = createHarness(makeEngine({ initialPiece: 'T' }));
    const event = keyEvent('keydown', 'KeyR');

    harness.scene.keyDown(event);
    harness.scene.keyDown(event);

    expect(harness.callbacks.onAction).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.onAction).toHaveBeenCalledWith('restart');
  });

  it('ignores shortcuts, editable targets and focused buttons except touch keys', () => {
    const harness = createHarness(makeEngine({ initialPiece: 'T' }));

    const modified = keyEvent('keydown', 'ArrowLeft', { ctrlKey: true });
    window.dispatchEvent(modified);
    expect(harness.callbacks.onAction).not.toHaveBeenCalled();
    expect(modified.defaultPrevented).toBe(false);

    const input = document.createElement('input');
    document.body.append(input);
    const typing = keyEvent('keydown', 'ArrowLeft');
    input.dispatchEvent(typing);
    expect(harness.callbacks.onAction).not.toHaveBeenCalled();
    expect(typing.defaultPrevented).toBe(false);

    const button = document.createElement('button');
    document.body.append(button);
    const buttonSpace = keyEvent('keydown', 'Space');
    button.dispatchEvent(buttonSpace);
    expect(harness.callbacks.onAction).not.toHaveBeenCalled();
    expect(buttonSpace.defaultPrevented).toBe(false);

    const touchKey = document.createElement('button');
    touchKey.className = 'tetris-key';
    document.body.append(touchKey);
    const touchSpace = keyEvent('keydown', 'Space');
    touchKey.dispatchEvent(touchSpace);
    expect(harness.callbacks.onAction).toHaveBeenCalledWith('hardDrop');
    expect(touchSpace.defaultPrevented).toBe(true);
  });
});

describe('focus and visibility pauses', () => {
  it('releases a held soft drop when the window loses focus', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;
    harness.callbacks.onStep.mockClear();

    harness.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    window.dispatchEvent(new Event('blur'));
    harness.scene.update(45, 45);

    expect(engine.state.active?.y).toBe(startY);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
  });

  it('clears gravity and soft-drop clocks while the engine is paused', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;
    harness.callbacks.onStep.mockClear();

    harness.scene.update(700, 700);
    expect(engine.state.active?.y).toBe(startY);
    engine.pause();
    harness.scene.update(1400, 250);
    harness.scene.update(1650, 250);
    engine.resume();
    // The pre-pause 250ms was discarded along with the pause frames.
    harness.scene.update(1900, 250);
    expect(engine.state.active?.y).toBe(startY);
  });
});

describe('drawing and motion preferences', () => {
  it('draws the board, active piece and ghost with the shared palette colors', () => {
    const harness = createHarness(makeEngine({ initialPiece: 'O' }, false));

    expect(
      harness.records.rects.some(
        (rect) =>
          rect.kind === 'fill' &&
          rect.x === 0 &&
          rect.y === 0 &&
          rect.width === 360 &&
          rect.height === 720 &&
          rect.fillStyle === '#04070e',
      ),
    ).toBe(true);
    expect(harness.records.fills).toContain('#0b1526');
    expect(harness.records.fills).toContain('#facc15');
    expect(harness.records.fills).toContain('rgba(250, 204, 21, 0.07)');
    expect(harness.context.lineTo).toHaveBeenCalled();
  });

  it('flashClear draws a fading camera flash unless reduceMotion is set', () => {
    const harness = createHarness(makeEngine({ initialPiece: 'O' }, false));
    harness.scene.flashClear();
    harness.scene.update(0, 0);
    expect(
      harness.records.rects.some(
        (rect) =>
          rect.kind === 'fill' &&
          rect.x === 0 &&
          rect.y === 0 &&
          rect.width === 360 &&
          rect.height === 720 &&
          rect.fillStyle === '#c084fc',
      ),
    ).toBe(true);

    const still = createHarness(
      makeEngine({ initialPiece: 'O' }, false),
      { reduceMotion: true },
    );
    still.scene.flashClear();
    still.scene.update(0, 0);
    expect(
      still.records.rects.some(
        (rect) =>
          rect.kind === 'fill' &&
          rect.fillStyle === '#c084fc' &&
          rect.width === 360 &&
          rect.height === 720,
      ),
    ).toBe(false);
  });

  it('flashes on a line clear and respects reduceMotion', () => {
    const board: Board = [
      ...emptyRows(19),
      Array.from({ length: 10 }, (_, column) =>
        column < 8 ? ('I' as BoardCell) : null,
      ),
    ];
    const clearingEngine = (): TetrisEngine =>
      makeEngine({
        initialPiece: { type: 'O', x: 8, y: 18 },
        initialBoard: board,
      });

    const flashing = createHarness(clearingEngine());
    flashing.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    flashing.scene.update(500, 45);
    expect(flashing.records.rects.some((rect) => rect.fillStyle === '#22d3ee')).toBe(true);
    expect(
      flashing.records.rects.some(
        (rect) => rect.fillStyle === 'rgba(255, 255, 255, 0.08)',
      ),
    ).toBe(true);

    const still = createHarness(clearingEngine(), { reduceMotion: true });
    still.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    still.scene.update(500, 45);
    expect(still.records.rects.some((rect) => rect.fillStyle === '#22d3ee')).toBe(false);
    expect(
      still.records.rects.some(
        (rect) => rect.fillStyle === 'rgba(255, 255, 255, 0.08)',
      ),
    ).toBe(true);
  });

  it('shakes the board after gameover unless reduceMotion is set', () => {
    const guardedBoard: Board = [
      ...emptyRows(2),
      // Rows below the spawn are filled except for column 0, so they block the
      // piece without completing a line clear when it locks at the top.
      ...Array.from({ length: 18 }, () =>
        Array.from({ length: 10 }, (_, column) =>
          column === 0 ? null : ('I' as BoardCell),
        ),
      ),
    ];
    vi.spyOn(Math, 'random').mockReturnValue(0.75);
    const shaking = createHarness(
      makeEngine({
        initialPiece: { type: 'O', x: 4, y: 0 },
        initialBoard: guardedBoard,
      }),
    );
    shaking.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    shaking.scene.update(500, 45);

    const boardRect = shaking.records.rects
      .filter((rect) => rect.kind === 'fill' && rect.fillStyle === '#0a1322')
      .at(-1);
    expect(boardRect?.x).toBeCloseTo(13 + 1.08);
    expect(boardRect?.y).toBeCloseTo(26 + 2.16);
    expect(
      shaking.records.rects.some(
        (rect) => rect.strokeStyle === 'rgba(248, 113, 113, 0.55)',
      ),
    ).toBe(true);

    shaking.scene.update(700, 0);
    const settled = shaking.records.rects
      .filter((rect) => rect.kind === 'fill' && rect.fillStyle === '#0a1322')
      .at(-1);
    expect(settled?.x).toBeCloseTo(13);
    expect(settled?.y).toBeCloseTo(26);

    vi.restoreAllMocks();
    const still = createHarness(
      makeEngine({
        initialPiece: { type: 'O', x: 4, y: 0 },
        initialBoard: guardedBoard,
      }),
      { reduceMotion: true },
    );
    still.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    still.scene.update(500, 45);
    const stillBoard = still.records.rects
      .filter((rect) => rect.kind === 'fill' && rect.fillStyle === '#0a1322')
      .at(-1);
    expect(stillBoard?.x).toBeCloseTo(13);
    expect(stillBoard?.y).toBeCloseTo(26);
  });
});

describe('destroy', () => {
  it('removes its blur listener, stops ready and ignores input and updates', () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const blurBaseline =
      windowAdd.mock.calls.filter((call) => call[0] === 'blur').length -
      windowRemove.mock.calls.filter((call) => call[0] === 'blur').length;

    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    harness.frame(16);
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
    expect(
      windowAdd.mock.calls.filter((call) => call[0] === 'blur').length -
        windowRemove.mock.calls.filter((call) => call[0] === 'blur').length -
        blurBaseline,
    ).toBe(1);

    harness.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    harness.callbacks.onAction.mockClear();
    const drawsBefore = harness.records.rects.length;

    harness.scene.destroy();
    harness.scene.destroy();

    expect(
      windowAdd.mock.calls.filter((call) => call[0] === 'blur').length -
        windowRemove.mock.calls.filter((call) => call[0] === 'blur').length -
        blurBaseline,
    ).toBe(0);
    expect(harness.records.rects).toHaveLength(drawsBefore);

    // The runtime is still forwarding events until the view destroys it, but
    // the disposed scene must ignore them and must not fire ready again.
    window.dispatchEvent(keyEvent('keydown', 'ArrowLeft'));
    harness.scene.update(500, 45);
    harness.scene.notifyReady();
    expect(harness.callbacks.onAction).not.toHaveBeenCalled();
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
    expect(harness.records.rects).toHaveLength(drawsBefore);

    harness.runtime.destroy();
    expect(harness.runtime.isDestroyed).toBe(true);
    expect(harness.canvas.isConnected).toBe(false);
  });
});
