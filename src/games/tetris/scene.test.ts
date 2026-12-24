// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  resize(width: number, height: number): void;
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
  let parentWidth = options.width ?? 360;
  let parentHeight = options.height ?? 720;
  Object.defineProperty(parent, 'clientWidth', {
    configurable: true,
    get: () => parentWidth,
  });
  Object.defineProperty(parent, 'clientHeight', {
    configurable: true,
    get: () => parentHeight,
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
    resize(width: number, height: number): void {
      parentWidth = width;
      parentHeight = height;
      window.dispatchEvent(new Event('orientationchange'));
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

  it('holds gamepad soft drop across frames and stops on release', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;
    harness.callbacks.onStep.mockClear();

    harness.scene.setGamepadSoftDrop(true);
    harness.scene.update(45, 45);
    expect(engine.state.active?.y).toBe(startY + 1);
    harness.scene.update(90, 45);
    expect(engine.state.active?.y).toBe(startY + 2);

    harness.scene.setGamepadSoftDrop(false);
    harness.callbacks.onStep.mockClear();
    harness.scene.update(135, 45);
    expect(engine.state.active?.y).toBe(startY + 2);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
  });

  it('keeps soft drop running while either the keyboard or gamepad still holds it', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;

    // A keyboard release must not stop a gamepad hold.
    harness.scene.setGamepadSoftDrop(true);
    harness.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    harness.scene.keyUp(keyEvent('keyup', 'ArrowDown'));
    harness.scene.update(45, 45);
    expect(engine.state.active?.y).toBe(startY + 1);

    // A gamepad release must not stop a keyboard hold.
    harness.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    harness.scene.setGamepadSoftDrop(false);
    harness.scene.update(90, 45);
    expect(engine.state.active?.y).toBe(startY + 2);

    harness.scene.keyUp(keyEvent('keyup', 'ArrowDown'));
    harness.callbacks.onStep.mockClear();
    harness.scene.update(135, 45);
    expect(engine.state.active?.y).toBe(startY + 2);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
  });

  it('releases gamepad soft drop on window blur and ignores it after destroy', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;

    harness.scene.setGamepadSoftDrop(true);
    harness.scene.update(45, 45);
    expect(engine.state.active?.y).toBe(startY + 1);

    window.dispatchEvent(new Event('blur'));
    harness.callbacks.onStep.mockClear();
    harness.scene.update(90, 45);
    expect(engine.state.active?.y).toBe(startY + 1);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();

    harness.scene.setGamepadSoftDrop(true);
    harness.scene.destroy();
    harness.scene.setGamepadSoftDrop(true);
    harness.scene.update(135, 45);
    expect(engine.state.active?.y).toBe(startY + 1);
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

describe('timing snapshot and restore', () => {
  it('continues the same gravity rhythm after restoring engine and scene snapshots', () => {
    const originalEngine = makeEngine({
      rng: createSeededRng(11),
      initialPiece: 'T',
    });
    const original = createHarness(originalEngine);

    // Three capped frames total 600ms, just short of the 800ms gravity tick.
    original.scene.update(250, 250);
    original.scene.update(500, 250);
    original.scene.update(600, 100);
    expect(originalEngine.state.active?.y).toBe(0);
    expect(original.scene.getTimingSnapshot()).toEqual({
      gravityClock: 600,
      softDropClock: 0,
    });

    const saved = JSON.parse(
      JSON.stringify({
        engine: originalEngine.snapshot(),
        timing: original.scene.getTimingSnapshot(),
      }),
    ) as { engine: unknown; timing: unknown };

    const restoredEngine = TetrisEngine.fromSnapshot(saved.engine);
    expect(restoredEngine.state).toEqual(originalEngine.state);
    const restored = createHarness(restoredEngine);
    restored.scene.restoreTimingSnapshot(saved.timing);
    expect(restored.scene.getTimingSnapshot()).toEqual(
      original.scene.getTimingSnapshot(),
    );

    original.callbacks.onStep.mockClear();
    restored.callbacks.onStep.mockClear();
    const frames: readonly (readonly [number, number])[] = [
      [800, 200],
      [1000, 200],
      [1250, 250],
      [1500, 250],
      [1750, 250],
      [2000, 250],
      [2250, 250],
    ];
    for (const [time, delta] of frames) {
      original.scene.update(time, delta);
      restored.scene.update(time, delta);
      expect(restoredEngine.state).toEqual(originalEngine.state);
      expect(restored.scene.getTimingSnapshot()).toEqual(
        original.scene.getTimingSnapshot(),
      );
      expect(restored.callbacks.onStep.mock.calls).toEqual(
        original.callbacks.onStep.mock.calls,
      );
    }
    expect(original.callbacks.onStep.mock.calls.length).toBeGreaterThan(0);
    expect(originalEngine.state.active?.y).toBe(2);
  });

  it('restores an in-flight soft-drop clock so the next held frame drops on time', () => {
    const originalEngine = makeEngine({ initialPiece: 'T' });
    const original = createHarness(originalEngine);
    original.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    original.scene.update(100, 40);
    expect(originalEngine.state.active?.y).toBe(0);
    expect(original.scene.getTimingSnapshot()).toEqual({
      gravityClock: 40,
      softDropClock: 40,
    });

    const saved = JSON.parse(
      JSON.stringify({
        engine: originalEngine.snapshot(),
        timing: original.scene.getTimingSnapshot(),
      }),
    ) as { engine: unknown; timing: unknown };

    const restoredEngine = TetrisEngine.fromSnapshot(saved.engine);
    const restored = createHarness(restoredEngine);
    restored.scene.restoreTimingSnapshot(saved.timing);
    restored.scene.keyDown(keyEvent('keydown', 'ArrowDown'));

    original.scene.update(105, 5);
    restored.scene.update(105, 5);

    expect(originalEngine.state.active?.y).toBe(1);
    expect(restoredEngine.state).toEqual(originalEngine.state);
    expect(restored.scene.getTimingSnapshot()).toEqual(
      original.scene.getTimingSnapshot(),
    );
    expect(restored.callbacks.onStep.mock.calls).toEqual(
      original.callbacks.onStep.mock.calls,
    );
    expect(restored.callbacks.onStep).toHaveBeenCalledWith('moved');
  });

  it('rejects invalid timing snapshots and resets clocks with the run state', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    harness.scene.update(100, 100);
    expect(harness.scene.getTimingSnapshot()).toEqual({
      gravityClock: 100,
      softDropClock: 0,
    });

    for (const invalid of [
      null,
      undefined,
      [],
      {},
      { gravityClock: -1, softDropClock: 0 },
      { gravityClock: 0, softDropClock: Number.NaN },
      { gravityClock: Number.POSITIVE_INFINITY, softDropClock: 0 },
      { gravityClock: '5', softDropClock: 0 },
    ]) {
      expect(() => harness.scene.restoreTimingSnapshot(invalid)).toThrow(
        /Invalid Tetris scene timing snapshot/,
      );
    }
    expect(harness.scene.getTimingSnapshot()).toEqual({
      gravityClock: 100,
      softDropClock: 0,
    });

    harness.scene.resetRunState();
    expect(harness.scene.getTimingSnapshot()).toEqual({
      gravityClock: 0,
      softDropClock: 0,
    });
  });
});

describe('keyboard input', () => {
  it('maps movement, rotation, drop, primary, pause and restart with preventDefault', () => {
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

    expect(press('Enter').defaultPrevented).toBe(true);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('primary');
    press('Enter', { repeat: true });
    expect(
      harness.callbacks.onAction.mock.calls.filter((call) => call[0] === 'primary'),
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

  it('preserves native Space/Enter on interactive controls while keeping other game keys', () => {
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
    for (const code of ['Space', 'Enter']) {
      const event = keyEvent('keydown', code);
      button.dispatchEvent(event);
      expect(harness.callbacks.onAction).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    }

    // A touch key is a native button too: Space/Enter activate it natively.
    const touchKey = document.createElement('button');
    touchKey.className = 'tetris-key';
    document.body.append(touchKey);
    for (const code of ['Space', 'Enter']) {
      const event = keyEvent('keydown', code);
      touchKey.dispatchEvent(event);
      expect(harness.callbacks.onAction).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    }

    // Custom interactive roles keep native activation even on a descendant.
    const roleButton = document.createElement('div');
    roleButton.setAttribute('role', 'button');
    roleButton.tabIndex = 0;
    const roleChild = document.createElement('span');
    roleButton.append(roleChild);
    document.body.append(roleButton);
    for (const code of ['Space', 'Enter']) {
      const event = keyEvent('keydown', code);
      roleChild.dispatchEvent(event);
      expect(harness.callbacks.onAction).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    }

    // Keys other than Space/Enter still keep their game meaning on a button.
    const buttonLeft = keyEvent('keydown', 'ArrowLeft');
    button.dispatchEvent(buttonLeft);
    expect(harness.callbacks.onAction).toHaveBeenLastCalledWith('left');
    expect(buttonLeft.defaultPrevented).toBe(true);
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

  it('clears the accumulated gravity clock while the engine is paused', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;
    harness.callbacks.onStep.mockClear();

    // Three capped frames total 750ms, just short of the 800ms interval.
    harness.scene.update(250, 250);
    harness.scene.update(500, 250);
    harness.scene.update(750, 250);
    expect(engine.state.active?.y).toBe(startY);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();

    engine.pause();
    harness.scene.update(1000, 250);
    harness.scene.update(1250, 250);
    engine.resume();
    // Without the pause reset, the next 250ms frame would reach 1000ms and
    // trigger a gravity step immediately after resuming.
    harness.scene.update(1500, 250);
    expect(engine.state.active?.y).toBe(startY);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
  });

  it('clears the accumulated soft-drop clock while the engine is paused', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const harness = createHarness(engine);
    const startY = engine.state.active?.y ?? 0;
    harness.callbacks.onStep.mockClear();

    harness.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    // Hold for 40ms, leaving the 45ms soft-drop clock nearly due.
    harness.scene.update(40, 40);
    expect(engine.state.active?.y).toBe(startY);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();

    engine.pause();
    harness.scene.update(500, 250);
    engine.resume();
    // A 10ms frame would cross 45ms if the pre-pause clock survived.
    harness.scene.update(510, 10);
    expect(engine.state.active?.y).toBe(startY);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
    harness.scene.keyUp(keyEvent('keyup', 'ArrowDown'));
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

  it('redraws background, board and blocks at the new geometry after resize', () => {
    const harness = createHarness(makeEngine({ initialPiece: 'O' }, false));
    harness.records.rects.length = 0;
    harness.records.fills.length = 0;
    harness.context.fillRect.mockClear();
    harness.context.moveTo.mockClear();
    harness.context.lineTo.mockClear();

    harness.resize(800, 400);

    expect(harness.runtime.width).toBe(800);
    expect(harness.runtime.height).toBe(400);
    expect(harness.canvas.style.width).toBe('800px');
    expect(harness.canvas.style.height).toBe('400px');

    // Background uses the new logical size.
    expect(
      harness.records.rects.some(
        (rect) =>
          rect.kind === 'fill' &&
          rect.x === 0 &&
          rect.y === 0 &&
          rect.width === 800 &&
          rect.height === 400 &&
          rect.fillStyle === '#04070e',
      ),
    ).toBe(true);

    // 800x400: padding 14, cell 18.6, board 186x372 at (307, 14).
    const boardRect = harness.records.rects.find(
      (rect) => rect.kind === 'fill' && rect.fillStyle === '#0a1322',
    );
    expect(boardRect).toBeDefined();
    expect(boardRect?.x).toBeCloseTo(307);
    expect(boardRect?.y).toBeCloseTo(14);
    expect(boardRect?.width).toBeCloseTo(186);
    expect(boardRect?.height).toBeCloseTo(372);

    // Grid line from the first column boundary to the board's bottom edge.
    const lines = harness.context.lineTo.mock.calls as unknown as [number, number][];
    expect(
      lines.some(
        ([x, y]) => Math.abs(x - 325.6) < 1e-6 && Math.abs(y - 386) < 1e-6,
      ),
    ).toBe(true);

    // Spawn O block cell (4, 0) starts its rounded path at the new cell size.
    const blockInset = Math.max(1, 18.6 * 0.06);
    const blockX = 307 + 4 * 18.6 + blockInset;
    const blockY = 14 + blockInset;
    const blockSize = 18.6 - blockInset * 2;
    const blockRadius = Math.min(6, blockSize * 0.22);
    const pathStarts = harness.context.moveTo.mock.calls as unknown as [number, number][];
    expect(
      pathStarts.some(
        ([x, y]) =>
          Math.abs(x - (blockX + blockRadius)) < 1e-6 &&
          Math.abs(y - blockY) < 1e-6,
      ),
    ).toBe(true);
    expect(harness.records.fills).toContain('#facc15');
  });

  it('does not draw when resized after destroy', () => {
    const harness = createHarness(makeEngine({ initialPiece: 'O' }, false));
    const drawsBeforeDestroy = harness.records.rects.length;
    harness.scene.destroy();
    harness.context.fillRect.mockClear();

    harness.resize(800, 400);
    harness.scene.resize({ width: 500, height: 500 });

    // The runtime really resized and forwarded to the disposed scene.
    expect(harness.runtime.width).toBe(800);
    expect(harness.runtime.height).toBe(400);
    expect(harness.records.rects).toHaveLength(drawsBeforeDestroy);
    expect(harness.context.fillRect).not.toHaveBeenCalled();
  });

  it('flashClear fades out over its duration and expires unless reduceMotion is set', () => {
    const harness = createHarness(makeEngine({ initialPiece: 'O' }, false));
    const flashRect = (fillStyle: string): boolean =>
      harness.records.rects.some(
        (rect) =>
          rect.kind === 'fill' &&
          rect.x === 0 &&
          rect.y === 0 &&
          rect.width === 360 &&
          rect.height === 720 &&
          rect.fillStyle === fillStyle,
      );

    harness.scene.flashClear();
    harness.scene.update(0, 0);
    expect(flashRect('#c084fc')).toBe(true);

    // Halfway through the 120ms flash the overlay is 50% opaque.
    harness.records.rects.length = 0;
    harness.scene.update(60, 60);
    expect(flashRect('rgba(192, 132, 252, 0.5)')).toBe(true);
    expect(flashRect('#c084fc')).toBe(false);

    // Past the deadline the flash is no longer drawn.
    harness.records.rects.length = 0;
    harness.scene.update(121, 60);
    expect(
      harness.records.rects.some(
        (rect) =>
          rect.kind === 'fill' &&
          (rect.fillStyle === '#c084fc' ||
            rect.fillStyle.startsWith('rgba(192, 132, 252,')),
      ),
    ).toBe(false);

    const still = createHarness(
      makeEngine({ initialPiece: 'O' }, false),
      { reduceMotion: true },
    );
    still.scene.flashClear();
    still.scene.update(0, 0);
    still.scene.update(60, 60);
    expect(
      still.records.rects.some(
        (rect) =>
          rect.kind === 'fill' &&
          (rect.fillStyle === '#c084fc' ||
            rect.fillStyle.startsWith('rgba(192, 132, 252,')),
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

    // Halfway through the 140ms clear flash, alpha is 0.5.
    flashing.records.rects.length = 0;
    flashing.scene.update(570, 0);
    expect(
      flashing.records.rects.some(
        (rect) => rect.fillStyle === 'rgba(34, 211, 238, 0.5)',
      ),
    ).toBe(true);
    expect(flashing.records.rects.some((rect) => rect.fillStyle === '#22d3ee')).toBe(false);

    // Expired flashes and the brief board highlight stop drawing.
    flashing.records.rects.length = 0;
    flashing.scene.update(641, 0);
    expect(
      flashing.records.rects.some(
        (rect) =>
          rect.fillStyle === '#22d3ee' ||
          rect.fillStyle.startsWith('rgba(34, 211, 238,'),
      ),
    ).toBe(false);
    flashing.records.rects.length = 0;
    flashing.scene.update(681, 0);
    expect(
      flashing.records.rects.some(
        (rect) => rect.fillStyle === 'rgba(255, 255, 255, 0.08)',
      ),
    ).toBe(false);

    const still = createHarness(clearingEngine(), { reduceMotion: true });
    still.scene.keyDown(keyEvent('keydown', 'ArrowDown'));
    still.scene.update(500, 45);
    expect(still.records.rects.some((rect) => rect.fillStyle === '#22d3ee')).toBe(false);
    expect(
      still.records.rects.some(
        (rect) => rect.fillStyle === 'rgba(255, 255, 255, 0.08)',
      ),
    ).toBe(true);
    still.scene.update(570, 0);
    expect(
      still.records.rects.some(
        (rect) =>
          rect.fillStyle === '#22d3ee' ||
          rect.fillStyle.startsWith('rgba(34, 211, 238,'),
      ),
    ).toBe(false);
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

describe('tetris Canvas 2D comment guard', () => {
  it('does not describe the current scene or flashes as Phaser in comments', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'games', 'tetris', 'scene.ts'),
      'utf8',
    );
    const comments = [...source.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)]
      .map((match) => match[0])
      .join('\n');

    expect(comments).toContain('Canvas 2D');
    expect(comments).not.toMatch(/phaser/i);
  });
});
