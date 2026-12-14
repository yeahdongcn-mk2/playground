// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createCanvas2D,
  type Canvas2DImageElement,
  type Canvas2DRuntime,
} from '../../engine/canvas2d';
import { BlankScene, type BlankState } from './scene';

/**
 * The scene runs against the real Canvas 2D runtime through its documented
 * test seams: a fake 2D context, a fake image element and a manual frame
 * scheduler. jsdom has no renderer and no animation clock, so the tests drive
 * `onUpdate` exactly as the browser would.
 */

function createFakeContext() {
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'start' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
  };
}

type FakeContext = ReturnType<typeof createFakeContext>;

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
    get pendingCount(): number {
      return pending.size;
    },
  };
}

type FakeScheduler = ReturnType<typeof createScheduler>;

function createFakeImage() {
  const listeners = new Map<string, Set<EventListener>>();
  const image: Canvas2DImageElement = {
    width: 0,
    height: 0,
    src: '',
    addEventListener(type: string, listener: EventListener): void {
      const bucket = listeners.get(type) ?? new Set<EventListener>();
      bucket.add(listener);
      listeners.set(type, bucket);
    },
    removeEventListener(type: string, listener: EventListener): void {
      listeners.get(type)?.delete(listener);
    },
  };
  return {
    image,
    emit(type: 'load' | 'error'): void {
      for (const listener of listeners.get(type) ?? []) {
        listener(new Event(type));
      }
    },
  };
}

interface CallbackSpies {
  onReady: Mock<() => void>;
  onState: Mock<(state: BlankState) => void>;
  onFirstInput: Mock<() => void>;
}

interface SceneHarness {
  readonly runtime: Canvas2DRuntime;
  readonly scene: BlankScene;
  readonly callbacks: CallbackSpies;
  readonly parent: HTMLElement;
  readonly context: FakeContext;
  readonly scheduler: FakeScheduler;
  readonly canvas: HTMLCanvasElement;
  frame(timestamp: number): void;
  settleImage(ok: boolean): Promise<void>;
  press(code: string, init?: KeyboardEventInit): void;
  release(code: string): void;
}

const activeRuntimes: Canvas2DRuntime[] = [];
const activeScenes: BlankScene[] = [];

function createHarness(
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
    get: () => options.width ?? 400,
  });
  Object.defineProperty(parent, 'clientHeight', {
    configurable: true,
    get: () => options.height ?? 300,
  });

  const context = createFakeContext();
  const scheduler = createScheduler();
  const fakeImage = createFakeImage();
  const callbacks: CallbackSpies = {
    onReady: vi.fn<() => void>(),
    onState: vi.fn<(state: BlankState) => void>(),
    onFirstInput: vi.fn<() => void>(),
  };
  const scene = new BlankScene(callbacks, options.reduceMotion ?? false);

  const runtime = createCanvas2D({
    parent,
    devicePixelRatio: 1,
    createContext: () => context as unknown as CanvasRenderingContext2D,
    createImage: () => fakeImage.image,
    requestFrame: scheduler.request,
    cancelFrame: scheduler.cancel,
    onResize: (size) => scene.resize(size),
    onUpdate: (time, delta) => scene.update(time, delta),
    onKeyDown: (event) => scene.keyDown(event),
    onKeyUp: (event) => scene.keyUp(event),
    onPointerDown: (point) => scene.pointerDown(point),
    onPointerMove: (point, event) => scene.pointerMove(point, event),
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
    scheduler,
    canvas: runtime.canvas,
    frame(timestamp: number): void {
      scheduler.frame(timestamp);
    },
    async settleImage(ok: boolean): Promise<void> {
      if (ok) {
        fakeImage.image.width = 128;
        fakeImage.image.height = 128;
      }
      fakeImage.emit(ok ? 'load' : 'error');
      // Let the loadImage promise hand the asset to the scene.
      await Promise.resolve();
    },
    press(code: string, init: KeyboardEventInit = {}): void {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { code, key: code, bubbles: true, ...init }),
      );
    },
    release(code: string): void {
      window.dispatchEvent(
        new KeyboardEvent('keyup', { code, key: code, bubbles: true }),
      );
    },
  };
}

function lastState(callbacks: CallbackSpies): BlankState {
  const calls = callbacks.onState.mock.calls;
  const state = calls[calls.length - 1]?.[0];
  if (state === undefined) {
    throw new Error('Expected at least one onState call');
  }
  return state as BlankState;
}

function arcRadii(context: FakeContext): number[] {
  return context.arc.mock.calls.map((call) => call[2] as number);
}

/** Radii of the circles drawn at one point, excluding the 2.5px target dot. */
function ringRadiiAt(context: FakeContext, x: number, y: number): number[] {
  return context.arc.mock.calls
    .filter((call) => call[0] === x && call[1] === y && (call[2] as number) > 10)
    .map((call) => call[2] as number);
}

function dispatchPointer(
  canvas: HTMLCanvasElement,
  type: string,
  clientX: number,
  clientY: number,
  buttons: number,
): void {
  const EventConstructor = (window.PointerEvent ?? MouseEvent) as typeof MouseEvent;
  canvas.dispatchEvent(
    new EventConstructor(type, {
      clientX,
      clientY,
      buttons,
      pointerId: 1,
      bubbles: true,
    } as MouseEventInit),
  );
}

/** Run frames until `predicate` accepts the latest emitted state, or throw. */
function runUntil(
  harness: SceneHarness,
  predicate: (state: BlankState) => boolean,
  start: number,
  step = 100,
  budget = 60,
): BlankState {
  let timestamp = start;
  for (let index = 0; index < budget; index += 1) {
    timestamp += step;
    harness.frame(timestamp);
    const state = lastState(harness.callbacks);
    if (predicate(state)) {
      return state;
    }
  }
  throw new Error(`Scene did not reach the expected state; last ${JSON.stringify(lastState(harness.callbacks))}`);
}

afterEach(() => {
  for (const scene of activeScenes) {
    scene.destroy();
  }
  activeScenes.length = 0;
  for (const runtime of activeRuntimes) {
    runtime.destroy();
  }
  activeRuntimes.length = 0;
  vi.restoreAllMocks();
  document.body.replaceChildren();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
});

describe('initial state and readiness', () => {
  it('reports the centred idle state before the first frame', () => {
    const harness = createHarness();

    expect(lastState(harness.callbacks)).toEqual({
      x: 200,
      y: 150,
      width: 400,
      height: 300,
      mode: 'idle',
      trail: 0,
    });
  });

  it('waits for the orb asset, then reports ready exactly once', async () => {
    const harness = createHarness();

    harness.frame(0);
    expect(harness.callbacks.onReady).not.toHaveBeenCalled();
    expect(harness.context.fillRect).not.toHaveBeenCalled();

    await harness.settleImage(true);
    harness.frame(16);
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
    expect(harness.context.drawImage).toHaveBeenCalledTimes(1);
    expect(harness.context.fillRect).toHaveBeenCalledWith(0, 0, 400, 300);

    // The runtime settles ready once; a repeated notification stays a no-op.
    harness.scene.notifyReady();
    harness.frame(32);
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
  });

  it('keeps the scene alive with a programmatic orb when the SVG fails', async () => {
    const harness = createHarness({ reduceMotion: true });

    await harness.settleImage(false);
    harness.frame(0);

    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
    expect(harness.context.drawImage).not.toHaveBeenCalled();
    // The fallback orb is a 38px-radius circle (ORB_SIZE / 2).
    expect(arcRadii(harness.context)).toContain(38);
  });
});

describe('keyboard movement', () => {
  it('moves with arrow keys and WASD and clamps at the safe margin', async () => {
    const harness = createHarness();
    await harness.settleImage(true);
    harness.frame(0);

    harness.press('ArrowRight');
    const right = runUntil(
      harness,
      (state) => state.x === 362,
      0,
    );
    expect(right.mode).toBe('keyboard');
    expect(right.x).toBe(362);

    harness.release('ArrowRight');
    const released = lastState(harness.callbacks);
    harness.frame(5_000);
    expect(lastState(harness.callbacks).x).toBe(released.x);

    harness.press('KeyS');
    const down = runUntil(harness, (state) => state.y === 262, 5_000);
    expect(down.y).toBe(262);
    expect(down.mode).toBe('keyboard');
  });

  it('ignores modifier shortcuts and editable targets', async () => {
    const harness = createHarness();
    await harness.settleImage(true);
    harness.frame(0);
    const before = lastState(harness.callbacks);

    harness.press('ArrowLeft', { ctrlKey: true });
    harness.frame(1_000);
    harness.press('ArrowLeft', { metaKey: true });
    harness.frame(2_000);
    harness.press('ArrowLeft', { altKey: true });
    harness.frame(3_000);
    expect(lastState(harness.callbacks)).toEqual(before);

    const input = document.createElement('input');
    harness.parent.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'ArrowLeft', key: 'ArrowLeft', bubbles: true }),
    );
    harness.frame(4_000);
    expect(lastState(harness.callbacks)).toEqual(before);
  });

  it('releases held directions on keyup and window blur', async () => {
    const harness = createHarness();
    await harness.settleImage(true);
    harness.frame(0);

    harness.press('ArrowRight');
    harness.frame(1_000);
    const moving = lastState(harness.callbacks);
    expect(moving.x).toBeGreaterThan(200);

    harness.release('ArrowRight');
    harness.frame(1_100);
    const stopped = lastState(harness.callbacks);
    harness.frame(1_200);
    expect(lastState(harness.callbacks).x).toBe(stopped.x);

    harness.press('ArrowLeft');
    harness.frame(1_300);
    const left = lastState(harness.callbacks);
    expect(left.x).toBeLessThan(stopped.x);

    window.dispatchEvent(new Event('blur'));
    harness.frame(1_400);
    const blurred = lastState(harness.callbacks);
    harness.frame(1_500);
    expect(lastState(harness.callbacks).x).toBe(blurred.x);

    expect(harness.callbacks.onFirstInput).toHaveBeenCalledTimes(1);
  });
});

describe('pointer input', () => {
  it('snaps to a click, follows a pressed drag and ignores hover movement', async () => {
    const harness = createHarness();
    await harness.settleImage(true);
    harness.frame(0);

    dispatchPointer(harness.canvas, 'pointerdown', 100, 80, 1);
    const clicked = runUntil(harness, (state) => state.x === 100 && state.y === 80, 0);
    expect(clicked.mode).toBe('pointer');
    expect(harness.callbacks.onFirstInput).toHaveBeenCalledTimes(1);

    dispatchPointer(harness.canvas, 'pointermove', 300, 200, 1);
    const dragged = runUntil(harness, (state) => state.x === 300 && state.y === 200, 1_000);
    expect(dragged.mode).toBe('pointer');

    dispatchPointer(harness.canvas, 'pointermove', 60, 60, 0);
    harness.frame(2_000);
    expect(lastState(harness.callbacks)).toMatchObject({ x: 300, y: 200 });

    // A pointer outside the canvas is clamped to the same safe margin.
    dispatchPointer(harness.canvas, 'pointerdown', -50, 9_999, 1);
    const clamped = runUntil(harness, (state) => state.x === 38 && state.y === 262, 2_000);
    expect(clamped.x).toBe(38);
    expect(clamped.y).toBe(262);
  });

  it('clamps the pointer target on resize', async () => {
    const harness = createHarness({ width: 800, height: 600 });
    await harness.settleImage(true);
    harness.frame(0);

    dispatchPointer(harness.canvas, 'pointerdown', 700, 500, 1);
    runUntil(harness, (state) => state.x === 700 && state.y === 500, 0, 100, 10);

    Object.defineProperty(harness.parent, 'clientWidth', {
      configurable: true,
      get: () => 240,
    });
    Object.defineProperty(harness.parent, 'clientHeight', {
      configurable: true,
      get: () => 180,
    });
    window.dispatchEvent(new Event('orientationchange'));

    const resized = lastState(harness.callbacks);
    expect(resized.width).toBe(240);
    expect(resized.height).toBe(180);
    expect(resized.x).toBe(202);
    expect(resized.y).toBe(142);
  });
});

describe('trail', () => {
  it('decays over time and caps the live dot count', async () => {
    const harness = createHarness({ width: 1_200, height: 800 });
    await harness.settleImage(true);
    harness.frame(0);

    harness.press('ArrowRight');
    const trails: number[] = [];
    for (let index = 1; index <= 40; index += 1) {
      harness.frame(index * 38);
      trails.push(lastState(harness.callbacks).trail);
    }
    expect(Math.max(...trails)).toBe(26);
    expect(trails[trails.length - 1]).toBe(26);

    harness.release('ArrowRight');
    for (let index = 1; index <= 25; index += 1) {
      harness.frame(1_520 + index * 100);
    }
    expect(lastState(harness.callbacks).trail).toBe(0);
  });
});

describe('reduced motion', () => {
  it('cancels the target ring and orb pulse when reduceMotion is set', async () => {
    const reduced = createHarness({ width: 1_000, height: 1_000, reduceMotion: true });
    await reduced.settleImage(true);
    reduced.frame(0);
    dispatchPointer(reduced.canvas, 'pointerdown', 900, 900, 1);
    reduced.frame(100);
    reduced.frame(200);
    reduced.context.arc.mockClear();
    reduced.context.drawImage.mockClear();
    reduced.frame(300);

    expect(ringRadiiAt(reduced.context, 900, 900)).toEqual([16]);
    expect(reduced.context.drawImage.mock.calls[0]?.[3]).toBe(76);
  });

  it('keeps the pulse alive when reduceMotion is off', async () => {
    const animated = createHarness({ width: 1_000, height: 1_000, reduceMotion: false });
    await animated.settleImage(true);
    animated.frame(0);
    dispatchPointer(animated.canvas, 'pointerdown', 900, 900, 1);
    animated.frame(100);
    animated.frame(200);
    animated.context.arc.mockClear();
    animated.context.drawImage.mockClear();
    animated.frame(300);

    const radii = ringRadiiAt(animated.context, 900, 900);
    expect(radii).toHaveLength(1);
    expect(radii[0]).toBeGreaterThan(16);
    expect(animated.context.drawImage.mock.calls[0]?.[3]).toBeGreaterThan(76);
  });
});

describe('reset', () => {
  it('centres the orb and clears a pending pointer target', async () => {
    const harness = createHarness();
    await harness.settleImage(true);
    harness.frame(0);

    dispatchPointer(harness.canvas, 'pointerdown', 350, 250, 1);
    harness.frame(100);
    const moving = lastState(harness.callbacks);
    expect(moving.mode).toBe('pointer');
    expect(moving.x).toBeGreaterThan(200);
    expect(moving.y).toBeGreaterThan(150);

    harness.scene.reset();
    expect(lastState(harness.callbacks)).toMatchObject({
      x: 200,
      y: 150,
      mode: 'idle',
      trail: 0,
    });

    // reset() dropped the pending target, so the orb stays centred.
    harness.frame(200);
    harness.frame(300);
    expect(lastState(harness.callbacks)).toMatchObject({ x: 200, y: 150 });
  });

  it('releases held keyboard directions', async () => {
    const harness = createHarness();
    await harness.settleImage(true);
    harness.frame(0);

    harness.press('ArrowRight');
    harness.frame(100);
    expect(lastState(harness.callbacks).x).toBeGreaterThan(200);

    harness.scene.reset();
    harness.frame(200);
    harness.frame(300);
    expect(lastState(harness.callbacks)).toMatchObject({ x: 200, y: 150 });
  });
});

describe('teardown', () => {
  it('removes the scene blur hook and releases the runtime listener, RAF and canvas', async () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const documentAdd = vi.spyOn(document, 'addEventListener');
    const documentRemove = vi.spyOn(document, 'removeEventListener');
    const blurBaseline = count(windowAdd, windowRemove, 'blur');
    const visibilityBaseline = count(documentAdd, documentRemove, 'visibilitychange');

    const harness = createHarness();
    await harness.settleImage(true);
    harness.frame(0);

    expect(count(windowAdd, windowRemove, 'blur') - blurBaseline).toBe(1);
    expect(count(documentAdd, documentRemove, 'visibilitychange') - visibilityBaseline).toBe(1);
    expect(harness.scheduler.pendingCount).toBe(1);
    expect(harness.canvas.isConnected).toBe(true);

    harness.scene.destroy();
    harness.runtime.destroy();
    harness.scene.destroy();

    expect(count(windowAdd, windowRemove, 'blur')).toBe(blurBaseline);
    expect(count(documentAdd, documentRemove, 'visibilitychange')).toBe(visibilityBaseline);
    expect(harness.scheduler.pendingCount).toBe(0);
    expect(harness.canvas.isConnected).toBe(false);
  });

  it('ignores a late image load after teardown', async () => {
    const harness = createHarness();
    harness.scene.destroy();
    harness.runtime.destroy();

    await expect(harness.settleImage(true)).resolves.toBeUndefined();
    expect(harness.context.fillRect).not.toHaveBeenCalled();
    expect(harness.callbacks.onReady).not.toHaveBeenCalled();
  });
});

interface CallRecorder {
  mock: { calls: unknown[][] };
}

function count(add: CallRecorder, remove: CallRecorder, type: string): number {
  return (
    add.mock.calls.filter((call) => call[0] === type).length -
    remove.mock.calls.filter((call) => call[0] === type).length
  );
}
