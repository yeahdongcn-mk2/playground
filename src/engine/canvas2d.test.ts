// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAX_DELTA,
  type Canvas2DConfig,
  type Canvas2DImage,
  type Canvas2DImageElement,
  type Canvas2DRuntime,
  createCanvas2D,
  cssColor,
} from './canvas2d';

/**
 * Contract tests for the engine-free Canvas 2D runtime.
 *
 * jsdom has no 2D renderer and no deterministic animation clock, so every test
 * goes through the documented seams: a fake 2D context, a fake image element
 * and a manual frame scheduler. The real browser path (getContext,
 * requestAnimationFrame, ResizeObserver) is not exercised here.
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
    ellipse: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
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

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];

  readonly callback: ResizeObserverCallback;
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  trigger(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

interface Harness {
  readonly runtime: Canvas2DRuntime;
  readonly parent: HTMLElement;
  readonly context: FakeContext;
  readonly scheduler: FakeScheduler;
  setSize(width: number, height: number): void;
}

function createHarness(
  options: Partial<Canvas2DConfig> = {},
  initial: { width: number; height: number } = { width: 320, height: 240 },
): Harness {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  let size = { ...initial };
  Object.defineProperty(parent, 'clientWidth', {
    configurable: true,
    get: () => size.width,
  });
  Object.defineProperty(parent, 'clientHeight', {
    configurable: true,
    get: () => size.height,
  });

  const context = createFakeContext();
  const scheduler = createScheduler();
  const runtime = createCanvas2D({
    parent,
    devicePixelRatio: 1,
    createContext: () => context as unknown as CanvasRenderingContext2D,
    requestFrame: scheduler.request,
    cancelFrame: scheduler.cancel,
    ...options,
  });

  activeRuntimes.push(runtime);

  return {
    runtime,
    parent,
    context,
    scheduler,
    setSize(width: number, height: number): void {
      size = { width, height };
    },
  };
}

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

function dispatchPointer(
  canvas: HTMLCanvasElement,
  type: string,
  clientX: number,
  clientY: number,
): void {
  // jsdom ships PointerEvent, but MouseEvent keeps the smoke path working on
  // older jsdom versions; the runtime only reads the client coordinates.
  const EventConstructor = (window.PointerEvent ?? MouseEvent) as typeof MouseEvent;
  canvas.dispatchEvent(
    new EventConstructor(type, { clientX, clientY, bubbles: true }),
  );
}

function createFakeImage(): {
  readonly image: Canvas2DImageElement;
  emit(type: 'load' | 'error'): void;
} {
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
      const bucket = listeners.get(type);
      if (bucket === undefined) {
        return;
      }
      for (const listener of bucket) {
        listener(new Event(type));
      }
    },
  };
}

const activeRuntimes: Canvas2DRuntime[] = [];

beforeEach(() => {
  FakeResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  for (const runtime of activeRuntimes) {
    runtime.destroy();
  }
  activeRuntimes.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    value: 1,
  });
});

describe('canvas mounting', () => {
  it('mounts one labelled canvas into the parent container', () => {
    const harness = createHarness({ ariaLabel: '贪食蛇画布' });

    expect(harness.runtime.canvas.parentElement).toBe(harness.parent);
    expect(harness.parent.querySelectorAll('canvas')).toHaveLength(1);
    expect(harness.runtime.canvas.getAttribute('data-testid')).toBe('game-canvas');
    expect(harness.runtime.canvas.getAttribute('role')).toBe('img');
    expect(harness.runtime.canvas.getAttribute('aria-label')).toBe('贪食蛇画布');
    expect(harness.runtime.isDestroyed).toBe(false);
  });

  it('falls back to the default accessible label', () => {
    const harness = createHarness();

    expect(harness.runtime.canvas.getAttribute('aria-label')).toBe('游戏画布');
  });
});

describe('sizing', () => {
  it('sizes the backing store by devicePixelRatio and keeps CSS coordinates', () => {
    const harness = createHarness({ devicePixelRatio: 2 });

    expect(harness.runtime.width).toBe(320);
    expect(harness.runtime.height).toBe(240);
    expect(harness.runtime.pixelRatio).toBe(2);
    expect(harness.runtime.canvas.width).toBe(640);
    expect(harness.runtime.canvas.height).toBe(480);
    expect(harness.runtime.canvas.style.width).toBe('320px');
    expect(harness.runtime.canvas.style.height).toBe('240px');
    expect(harness.context.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);
  });

  it('uses window.devicePixelRatio when the config does not override it', () => {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: 2.5,
    });
    const harness = createHarness({ devicePixelRatio: undefined });

    expect(harness.runtime.pixelRatio).toBe(2.5);
    expect(harness.runtime.canvas.width).toBe(800);
    expect(harness.runtime.canvas.height).toBe(600);
    expect(harness.runtime.canvas.style.width).toBe('320px');
  });

  it('falls back to a ratio of 1 for an invalid devicePixelRatio', () => {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: 0,
    });
    const harness = createHarness({ devicePixelRatio: undefined });

    expect(harness.runtime.pixelRatio).toBe(1);
    expect(harness.runtime.canvas.width).toBe(320);
    expect(harness.runtime.canvas.height).toBe(240);
  });

  it('recomputes on ResizeObserver container changes and orientationchange', () => {
    const onResize = vi.fn();
    const harness = createHarness({ onResize });
    expect(onResize).toHaveBeenLastCalledWith({ width: 320, height: 240 });

    expect(FakeResizeObserver.instances).toHaveLength(1);
    const observer = FakeResizeObserver.instances[0];
    expect(observer).toBeDefined();
    expect(observer?.observe).toHaveBeenCalledWith(harness.parent);

    harness.setSize(400, 300);
    observer?.trigger();
    expect(harness.runtime.width).toBe(400);
    expect(harness.runtime.height).toBe(300);
    expect(harness.runtime.canvas.width).toBe(400);
    expect(harness.runtime.canvas.height).toBe(300);
    expect(onResize).toHaveBeenLastCalledWith({ width: 400, height: 300 });

    harness.setSize(500, 350);
    window.dispatchEvent(new Event('orientationchange'));
    expect(harness.runtime.width).toBe(500);
    expect(harness.runtime.height).toBe(350);
    expect(harness.runtime.canvas.width).toBe(500);
    expect(harness.runtime.canvas.height).toBe(350);
    expect(onResize).toHaveBeenLastCalledWith({ width: 500, height: 350 });
  });

  it('falls back to the configured size while the parent measures zero', () => {
    const harness = createHarness({ width: 123, height: 45 }, { width: 0, height: 0 });

    expect(harness.runtime.width).toBe(123);
    expect(harness.runtime.height).toBe(45);
    expect(harness.runtime.canvas.width).toBe(123);
  });
});

describe('animation loop', () => {
  it('reports monotonic time and caps delta, with time.now matching update', () => {
    let runtime: Canvas2DRuntime | null = null;
    const updates: Array<{ time: number; delta: number; now: number }> = [];
    const harness = createHarness({
      onUpdate: (time, delta) => {
        updates.push({
          time,
          delta,
          now: runtime === null ? -1 : runtime.time.now,
        });
      },
    });
    runtime = harness.runtime;

    harness.scheduler.frame(1000);
    harness.scheduler.frame(1016);
    harness.scheduler.frame(2016);
    harness.scheduler.frame(900);

    expect(updates).toHaveLength(4);
    expect(updates[0]).toEqual({ time: 0, delta: 0, now: 0 });
    expect(updates[1]).toEqual({ time: 16, delta: 16, now: 16 });
    // The 1000ms gap is capped, and a backwards timestamp never moves time.
    expect(updates[2]).toEqual({
      time: 16 + DEFAULT_MAX_DELTA,
      delta: DEFAULT_MAX_DELTA,
      now: 16 + DEFAULT_MAX_DELTA,
    });
    expect(updates[3]?.delta).toBe(0);
    for (let index = 1; index < updates.length; index += 1) {
      expect(updates[index]?.time ?? -1).toBeGreaterThanOrEqual(
        updates[index - 1]?.time ?? -1,
      );
    }
    expect(harness.runtime.isRunning).toBe(true);
  });

  it('honours a custom delta cap', () => {
    const deltas: number[] = [];
    const harness = createHarness({
      maxDelta: 20,
      onUpdate: (_time, delta) => deltas.push(delta),
    });

    harness.scheduler.frame(0);
    harness.scheduler.frame(500);

    expect(deltas).toEqual([0, 20]);
  });

  it('clamps a zero delta cap to at least one millisecond', () => {
    const deltas: number[] = [];
    const harness = createHarness({
      maxDelta: 0,
      onUpdate: (_time, delta) => deltas.push(delta),
    });

    harness.scheduler.frame(1000);
    harness.scheduler.frame(1004);

    expect(deltas).toEqual([0, 1]);
  });

  it('does not start the loop when the page is already hidden at construction', () => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });

    const harness = createHarness();

    expect(harness.scheduler.request).not.toHaveBeenCalled();
    expect(harness.scheduler.pendingCount).toBe(0);
    expect(harness.runtime.isRunning).toBe(false);

    setVisibility('visible');
    expect(harness.scheduler.request).toHaveBeenCalledTimes(1);
    expect(harness.runtime.isRunning).toBe(true);
  });

  it('stops scheduling frames while the page is hidden and restarts when visible', () => {
    const updates: Array<{ time: number; delta: number }> = [];
    const harness = createHarness({
      onUpdate: (time, delta) => updates.push({ time, delta }),
    });

    expect(harness.scheduler.pendingCount).toBe(1);
    harness.scheduler.frame(1000);
    harness.scheduler.frame(1016);
    expect(updates).toEqual([{ time: 0, delta: 0 }, { time: 16, delta: 16 }]);

    setVisibility('hidden');
    expect(harness.scheduler.pendingCount).toBe(0);
    expect(harness.runtime.isRunning).toBe(false);

    harness.scheduler.frame(1016);
    expect(updates).toHaveLength(2);

    setVisibility('visible');
    expect(harness.scheduler.pendingCount).toBe(1);
    expect(harness.runtime.isRunning).toBe(true);

    // Resuming resets the previous timestamp, so the hidden gap is not delta,
    // while the monotonic clock keeps the time it had reached before hiding.
    harness.scheduler.frame(50_000);
    expect(updates[2]).toEqual({ time: 16, delta: 0 });
    expect(harness.runtime.time.now).toBe(16);
  });
});

describe('input', () => {
  it('forwards keyboard events to the configured callbacks', () => {
    const onKeyDown = vi.fn();
    const onKeyUp = vi.fn();
    createHarness({ onKeyDown, onKeyUp });

    const down = new KeyboardEvent('keydown', {
      code: 'ArrowLeft',
      key: 'ArrowLeft',
      bubbles: true,
    });
    const up = new KeyboardEvent('keyup', {
      code: 'ArrowLeft',
      key: 'ArrowLeft',
      bubbles: true,
    });
    window.dispatchEvent(down);
    window.dispatchEvent(up);

    expect(onKeyDown).toHaveBeenCalledWith(down);
    expect(onKeyUp).toHaveBeenCalledWith(up);
  });

  it('reports pointer positions in canvas-local coordinates', () => {
    const onPointerDown = vi.fn();
    const onPointerMove = vi.fn();
    const onPointerUp = vi.fn();
    const onPointerLeave = vi.fn();
    const harness = createHarness({
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerLeave,
    });
    const canvas = harness.runtime.canvas;
    // The canvas is displayed at twice its logical size, so a client offset of
    // 32 CSS pixels maps to 16 logical pixels.
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 10,
      top: 20,
      width: 640,
      height: 480,
      right: 650,
      bottom: 500,
      x: 10,
      y: 20,
      toJSON: () => ({}),
    } as DOMRect);
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    Object.defineProperty(canvas, 'setPointerCapture', {
      configurable: true,
      value: setPointerCapture,
    });
    Object.defineProperty(canvas, 'releasePointerCapture', {
      configurable: true,
      value: releasePointerCapture,
    });

    dispatchPointer(canvas, 'pointerdown', 42, 68);
    dispatchPointer(canvas, 'pointermove', 90, 100);
    dispatchPointer(canvas, 'pointerup', 110, 120);
    dispatchPointer(canvas, 'pointercancel', 110, 120);
    dispatchPointer(canvas, 'pointerleave', 110, 120);

    expect(setPointerCapture).toHaveBeenCalledTimes(1);
    expect(releasePointerCapture).toHaveBeenCalledTimes(2);
    expect(onPointerDown).toHaveBeenCalledTimes(1);
    expect(onPointerDown.mock.calls[0]?.[0]).toEqual({ x: 16, y: 24 });
    expect(onPointerMove.mock.calls[0]?.[0]).toEqual({ x: 40, y: 40 });
    expect(onPointerUp).toHaveBeenCalledTimes(2);
    expect(onPointerUp.mock.calls[0]?.[0]).toEqual({ x: 50, y: 50 });
    expect(onPointerUp.mock.calls[1]?.[0]).toEqual({ x: 50, y: 50 });
    expect(onPointerLeave.mock.calls[0]?.[0]).toEqual({ x: 50, y: 50 });
  });
});

describe('drawing', () => {
  it('draws text with its style', () => {
    const harness = createHarness();

    harness.runtime.drawText('42', 10, 20, {
      color: '#fde68a',
      font: '20px monospace',
      align: 'center',
      baseline: 'middle',
      maxWidth: 50,
    });

    expect(harness.context.fillText).toHaveBeenCalledWith('42', 10, 20, 50);
    expect(harness.context.fillStyle).toBe('#fde68a');
    expect(harness.context.font).toBe('20px monospace');
    expect(harness.context.textAlign).toBe('center');
    expect(harness.context.textBaseline).toBe('middle');
  });

  it('draws text without a maxWidth via the three-argument fillText path', () => {
    const harness = createHarness();

    harness.runtime.drawText('42', 10, 20);

    // Exact-argument matching: a four-argument call (with an undefined or
    // explicit maxWidth) would not satisfy this assertion.
    expect(harness.context.fillText).toHaveBeenCalledWith('42', 10, 20);
    expect(harness.context.fillStyle).toBe('#ffffff');
    expect(harness.context.font).toBe('16px sans-serif');
    expect(harness.context.textAlign).toBe('start');
    expect(harness.context.textBaseline).toBe('alphabetic');
  });

  it('applies and restores text alignment at draw time', () => {
    const harness = createHarness();
    const seen: Array<{ align: CanvasTextAlign; baseline: CanvasTextBaseline }> = [];
    harness.context.fillText.mockImplementation(() => {
      seen.push({
        align: harness.context.textAlign,
        baseline: harness.context.textBaseline,
      });
    });

    harness.runtime.drawText('centered', 10, 20, {
      align: 'center',
      baseline: 'middle',
    });
    harness.runtime.drawText('42', 10, 20);

    // The snapshot proves the alignment was applied before fillText, not only
    // left behind after the call, and that the second draw reset it.
    expect(seen).toEqual([
      { align: 'center', baseline: 'middle' },
      { align: 'start', baseline: 'alphabetic' },
    ]);
  });

  it('draws rectangles, circles and lines', () => {
    const harness = createHarness();

    harness.runtime.drawRect({ x: 1, y: 2, width: 3, height: 4 }, { fill: '#123456' });
    expect(harness.context.fillRect).toHaveBeenLastCalledWith(1, 2, 3, 4);
    expect(harness.context.fillStyle).toBe('#123456');

    harness.runtime.drawRect(
      { x: 5, y: 6, width: 7, height: 8 },
      { stroke: '#654321', lineWidth: 2 },
    );
    expect(harness.context.strokeRect).toHaveBeenLastCalledWith(5, 6, 7, 8);
    expect(harness.context.strokeStyle).toBe('#654321');
    expect(harness.context.lineWidth).toBe(2);

    harness.runtime.drawCircle({ x: 30, y: 40, radius: 10 }, { fill: '#abcdef' });
    expect(harness.context.arc).toHaveBeenLastCalledWith(30, 40, 10, 0, Math.PI * 2);
    expect(harness.context.fill).toHaveBeenCalled();
    expect(harness.context.fillStyle).toBe('#abcdef');

    harness.runtime.drawCircle({ x: 50, y: 60, radius: 5 }, { stroke: '#fff' });
    expect(harness.context.stroke).toHaveBeenCalled();

    harness.runtime.drawLine(0, 0, 10, 20, { stroke: '#000', lineWidth: 3 });
    expect(harness.context.moveTo).toHaveBeenLastCalledWith(0, 0);
    expect(harness.context.lineTo).toHaveBeenLastCalledWith(10, 20);
    expect(harness.context.strokeStyle).toBe('#000');
    expect(harness.context.lineWidth).toBe(3);
  });

  it('fills a rounded rectangle with the clamped corner path', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect(
      { x: 10, y: 20, width: 40, height: 20 },
      10,
      { fill: '#123456' },
    );

    // Corner radius 10 on a 40x20 rect: straight top edge from 20 to 40, then
    // one quarter-round per corner.
    expect(harness.context.beginPath).toHaveBeenCalledTimes(1);
    expect(harness.context.moveTo).toHaveBeenLastCalledWith(20, 20);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(1, 40, 20);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(2, 50, 30);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(3, 20, 40);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(4, 10, 30);
    expect(harness.context.quadraticCurveTo).toHaveBeenCalledTimes(4);
    expect(harness.context.quadraticCurveTo).toHaveBeenNthCalledWith(1, 50, 20, 50, 30);
    expect(harness.context.quadraticCurveTo).toHaveBeenNthCalledWith(4, 10, 20, 20, 20);
    expect(harness.context.closePath).toHaveBeenCalledTimes(1);
    expect(harness.context.fill).toHaveBeenCalledTimes(1);
    expect(harness.context.fillStyle).toBe('#123456');
    expect(harness.context.stroke).not.toHaveBeenCalled();
  });

  it('strokes a rounded rectangle without defaulting to a white fill', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect(
      { x: 0, y: 0, width: 20, height: 10 },
      5,
      { stroke: '#654321' },
    );

    expect(harness.context.fill).not.toHaveBeenCalled();
    expect(harness.context.fillStyle).toBe('');
    expect(harness.context.stroke).toHaveBeenCalledTimes(1);
    expect(harness.context.strokeStyle).toBe('#654321');
    expect(harness.context.lineWidth).toBe(1);
  });

  it('fills and strokes a rounded rectangle with one shared path', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect(
      { x: 0, y: 0, width: 20, height: 10 },
      2,
      { fill: '#abcdef', stroke: '#111111', lineWidth: 3 },
    );

    expect(harness.context.fill).toHaveBeenCalledTimes(1);
    expect(harness.context.stroke).toHaveBeenCalledTimes(1);
    expect(harness.context.fillStyle).toBe('#abcdef');
    expect(harness.context.strokeStyle).toBe('#111111');
    expect(harness.context.lineWidth).toBe(3);
    // Both styles reuse the path built once before either paint.
    expect(harness.context.beginPath).toHaveBeenCalledTimes(1);
    expect(harness.context.moveTo).toHaveBeenCalledTimes(1);
    expect(harness.context.quadraticCurveTo).toHaveBeenCalledTimes(4);
  });

  it('clamps a negative radius to square corners', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect(
      { x: 10, y: 20, width: 40, height: 20 },
      -8,
      { fill: '#123456' },
    );

    expect(harness.context.moveTo).toHaveBeenLastCalledWith(10, 20);
    expect(harness.context.quadraticCurveTo).not.toHaveBeenCalled();
    expect(harness.context.lineTo).toHaveBeenCalledTimes(3);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(3, 10, 40);
  });

  it('clamps an oversized radius to half the shorter side', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect(
      { x: 10, y: 20, width: 40, height: 20 },
      100,
      { fill: '#123456' },
    );

    // min(40, 20) / 2 = 10, so every corner uses the same quarter-rounds as
    // the explicitly requested radius above.
    expect(harness.context.moveTo).toHaveBeenLastCalledWith(20, 20);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(1, 40, 20);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(2, 50, 30);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(3, 20, 40);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(4, 10, 30);
    expect(harness.context.quadraticCurveTo).toHaveBeenCalledTimes(4);
  });

  it('draws negative rounded-rectangle extents with square corners', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect(
      { x: 100, y: 100, width: -50, height: -40 },
      10,
      { fill: '#fff' },
    );

    // A negative extent has no positive half-minimum, so the radius clamps to
    // 0 while the path still goes in the opposite direction like drawRect.
    expect(harness.context.moveTo).toHaveBeenLastCalledWith(100, 100);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(1, 50, 100);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(2, 50, 60);
    expect(harness.context.lineTo).toHaveBeenNthCalledWith(3, 100, 60);
    expect(harness.context.quadraticCurveTo).not.toHaveBeenCalled();
  });

  it('does not draw a zero-width or zero-height rounded rectangle', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect({ x: 0, y: 0, width: 0, height: 10 }, 4, {
      fill: '#fff',
    });
    harness.runtime.drawRoundedRect({ x: 0, y: 0, width: 10, height: 0 }, 4, {
      stroke: '#fff',
    });

    expect(harness.context.beginPath).not.toHaveBeenCalled();
    expect(harness.context.fill).not.toHaveBeenCalled();
    expect(harness.context.stroke).not.toHaveBeenCalled();
    expect(harness.context.fillStyle).toBe('');
    expect(harness.context.strokeStyle).toBe('');
  });

  it('keeps rounded-rectangle coordinates logical under devicePixelRatio', () => {
    const harness = createHarness({ devicePixelRatio: 2 });

    harness.runtime.drawRoundedRect(
      { x: 6, y: 8, width: 20, height: 12 },
      4,
      { fill: '#002244' },
    );

    expect(harness.runtime.canvas.width).toBe(640);
    expect(harness.context.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);
    // The path uses CSS pixels; setTransform applies DPR once.
    expect(harness.context.moveTo).toHaveBeenLastCalledWith(10, 8);
    expect(harness.context.lineTo).toHaveBeenLastCalledWith(6, 12);
    expect(harness.context.quadraticCurveTo).toHaveBeenLastCalledWith(6, 8, 10, 8);
    expect(harness.context.fill).toHaveBeenCalledTimes(1);
  });

  it('draws negative rectangle extents in the opposite direction', () => {
    const harness = createHarness();

    harness.runtime.drawRect(
      { x: 100, y: 100, width: -50, height: -40 },
      { fill: '#fff', stroke: '#000' },
    );

    expect(harness.context.fillRect).toHaveBeenLastCalledWith(100, 100, -50, -40);
    expect(harness.context.strokeRect).toHaveBeenLastCalledWith(100, 100, -50, -40);
  });

  it('draws ellipses with fill, stroke and an elliptical path', () => {
    const harness = createHarness();

    harness.runtime.drawEllipse(
      { x: 30, y: 40, radiusX: 10, radiusY: 6 },
      { fill: '#abcdef', stroke: '#123456', lineWidth: 2 },
    );

    expect(harness.context.beginPath).toHaveBeenCalledTimes(1);
    expect(harness.context.ellipse).toHaveBeenLastCalledWith(
      30,
      40,
      10,
      6,
      0,
      0,
      Math.PI * 2,
    );
    expect(harness.context.closePath).toHaveBeenCalledTimes(1);
    expect(harness.context.fillStyle).toBe('#abcdef');
    expect(harness.context.fill).toHaveBeenCalledTimes(1);
    expect(harness.context.strokeStyle).toBe('#123456');
    expect(harness.context.lineWidth).toBe(2);
    expect(harness.context.stroke).toHaveBeenCalledTimes(1);
  });

  it('skips zero, negative and non-finite ellipses', () => {
    const harness = createHarness();

    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: 0, radiusY: 5 },
      { fill: '#fff', stroke: '#000' },
    );
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: 5, radiusY: 0 },
      { fill: '#fff', stroke: '#000' },
    );
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: -5, radiusY: 5 },
      { fill: '#fff', stroke: '#000' },
    );
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: 5, radiusY: -5 },
      { fill: '#fff', stroke: '#000' },
    );
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: Number.NaN, radiusY: 5 },
      { fill: '#fff', stroke: '#000' },
    );
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: 5, radiusY: Number.POSITIVE_INFINITY },
      { fill: '#fff', stroke: '#000' },
    );
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: Number.NEGATIVE_INFINITY, radiusY: 5 },
      { fill: '#fff', stroke: '#000' },
    );

    expect(harness.context.beginPath).not.toHaveBeenCalled();
    expect(harness.context.ellipse).not.toHaveBeenCalled();
    expect(harness.context.fill).not.toHaveBeenCalled();
    expect(harness.context.stroke).not.toHaveBeenCalled();
  });

  it('skips zero, negative and non-finite circles', () => {
    const harness = createHarness();

    for (const radius of [
      0,
      -5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      harness.runtime.drawCircle(
        { x: 0, y: 0, radius },
        { fill: '#fff', stroke: '#000' },
      );
    }

    expect(harness.context.beginPath).not.toHaveBeenCalled();
    expect(harness.context.arc).not.toHaveBeenCalled();
    expect(harness.context.closePath).not.toHaveBeenCalled();
    expect(harness.context.fill).not.toHaveBeenCalled();
    expect(harness.context.stroke).not.toHaveBeenCalled();
  });

  it('defaults a style-less shape to a white fill', () => {
    const harness = createHarness();

    harness.runtime.drawRect({ x: 0, y: 0, width: 10, height: 10 });
    expect(harness.context.fillStyle).toBe('#ffffff');
    expect(harness.context.fillRect).toHaveBeenCalled();
    expect(harness.context.fill).not.toHaveBeenCalled();

    harness.runtime.drawCircle({ x: 0, y: 0, radius: 10 });
    expect(harness.context.fillStyle).toBe('#ffffff');
    expect(harness.context.fill).toHaveBeenCalledTimes(1);

    // A rounded rectangle with no fill and no stroke follows the same public
    // contract, so dropping its DEFAULT_FILL fallback must fail here too.
    // Clearing the circle's white fill first means only this call can satisfy
    // the fill assertions below.
    harness.context.fillStyle = '';
    harness.runtime.drawRoundedRect({ x: 0, y: 0, width: 10, height: 10 }, 2);
    expect(harness.context.fillStyle).toBe('#ffffff');
    expect(harness.context.fill).toHaveBeenCalledTimes(2);
    expect(harness.context.stroke).not.toHaveBeenCalled();

    // The ellipse primitive follows the same style-less default.
    harness.context.fillStyle = '';
    harness.runtime.drawEllipse({ x: 0, y: 0, radiusX: 5, radiusY: 3 });
    expect(harness.context.fillStyle).toBe('#ffffff');
    expect(harness.context.fill).toHaveBeenCalledTimes(3);
  });

  it('does not fill a stroke-only rounded rect or ellipse', () => {
    const harness = createHarness();

    // Pretend a previous draw left a non-default width so the assertion proves
    // each helper applies its own `lineWidth ?? 1` default.
    harness.context.lineWidth = 7;
    harness.runtime.drawRoundedRect(
      { x: 0, y: 0, width: 10, height: 10 },
      2,
      { stroke: '#000' },
    );
    expect(harness.context.lineWidth).toBe(1);

    harness.context.lineWidth = 7;
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: 5, radiusY: 3 },
      { stroke: '#000' },
    );
    expect(harness.context.lineWidth).toBe(1);

    expect(harness.context.fill).not.toHaveBeenCalled();
    expect(harness.context.stroke).toHaveBeenCalledTimes(2);
  });

  it('does not stroke a fill-only rounded rect or ellipse', () => {
    const harness = createHarness();

    harness.runtime.drawRoundedRect(
      { x: 0, y: 0, width: 10, height: 10 },
      2,
      { fill: '#123456' },
    );
    harness.runtime.drawEllipse(
      { x: 0, y: 0, radiusX: 5, radiusY: 3 },
      { fill: '#123456' },
    );

    expect(harness.context.fill).toHaveBeenCalledTimes(2);
    expect(harness.context.stroke).not.toHaveBeenCalled();
  });

  it('clears with or without a background colour', () => {
    const harness = createHarness();

    harness.runtime.clear();
    expect(harness.context.clearRect).toHaveBeenCalledWith(0, 0, 320, 240);

    harness.runtime.clear('#070b14');
    expect(harness.context.fillRect).toHaveBeenCalledWith(0, 0, 320, 240);
    expect(harness.context.fillStyle).toBe('#070b14');
  });

  it('loads and draws an image', async () => {
    const fake = createFakeImage();
    const harness = createHarness({ createImage: () => fake.image });

    const loading = harness.runtime.loadImage('/games/2048/tile.svg');
    expect(fake.image.src).toBe('/games/2048/tile.svg');
    fake.image.width = 64;
    fake.image.height = 32;
    fake.emit('load');
    const asset = await loading;

    expect(asset).toMatchObject({ ok: true, width: 64, height: 32 });
    expect(asset.element).toBe(fake.image);

    harness.runtime.drawImage(asset, 5, 6);
    expect(harness.context.drawImage).toHaveBeenLastCalledWith(fake.image, 5, 6);
    harness.runtime.drawImage(asset, 7, 8, 16, 8);
    expect(harness.context.drawImage).toHaveBeenLastCalledWith(
      fake.image,
      7,
      8,
      16,
      8,
    );
  });

  it('degrades a failed image load to a no-op asset', async () => {
    const fake = createFakeImage();
    const harness = createHarness({ createImage: () => fake.image });

    const loading = harness.runtime.loadImage('/games/2048/missing.svg');
    fake.emit('error');
    const asset = await loading;

    expect(asset.ok).toBe(false);
    expect(asset.element).toBeNull();
    expect(asset.width).toBe(0);
    expect(asset.height).toBe(0);
    expect(() => harness.runtime.drawImage(asset, 0, 0)).not.toThrow();
    expect(harness.context.drawImage).not.toHaveBeenCalled();
  });
});

describe('cssColor', () => {
  it('converts numeric palette entries to CSS colours and keeps alpha', () => {
    expect(cssColor(0x112233)).toBe('#112233');
    expect(cssColor(0x112233, 1)).toBe('#112233');
    expect(cssColor(0xffffff)).toBe('#ffffff');
    expect(cssColor(0x000000)).toBe('#000000');
    expect(cssColor(0x112233, 0.5)).toBe('rgba(17, 34, 51, 0.5)');
    expect(cssColor(0xffffff, 0.12)).toBe('rgba(255, 255, 255, 0.12)');
    expect(cssColor(0x000000, 0)).toBe('rgba(0, 0, 0, 0)');
  });

  it('clamps alpha, masks out higher bits and falls back on non-finite input', () => {
    // Only the low 24 bits are a colour; the numeric palettes never exceed them.
    expect(cssColor(0xff112233, 0.25)).toBe('rgba(17, 34, 51, 0.25)');
    expect(cssColor(0x112233, 2)).toBe('#112233');
    expect(cssColor(0x112233, -1)).toBe('rgba(17, 34, 51, 0)');
    expect(cssColor(0x112233, Number.NaN)).toBe('#112233');
    expect(cssColor(0x112233, Number.POSITIVE_INFINITY)).toBe('#112233');
    expect(cssColor(0x112233, Number.NEGATIVE_INFINITY)).toBe('#112233');
    expect(cssColor(Number.NaN)).toBe('#000000');
    expect(cssColor(Number.POSITIVE_INFINITY)).toBe('#000000');
    // A non-finite rgb still goes through the alpha branch when translucent.
    expect(cssColor(Number.NaN, 0.5)).toBe('rgba(0, 0, 0, 0.5)');
    expect(cssColor(Number.NEGATIVE_INFINITY, 0.5)).toBe('rgba(0, 0, 0, 0.5)');
    // Alpha is preserved as-is apart from the [0, 1] clamp, so a near-opaque
    // value stays translucent instead of silently becoming #rrggbb.
    expect(cssColor(0x112233, 0.9999)).toBe('rgba(17, 34, 51, 0.9999)');
    expect(cssColor(0x112233, 0.30004)).toBe('rgba(17, 34, 51, 0.30004)');
    expect(cssColor(0x112233, 0.12345)).toBe('rgba(17, 34, 51, 0.12345)');
  });

  it('floors fractional rgb values and masks negatives into 24 bits', () => {
    expect(cssColor(0x112233 + 0.9)).toBe('#112233');
    // floor(-0.5) is -1, so masking yields #ffffff; truncating to 0 instead
    // would yield #000000, which pins the floor-before-mask contract.
    expect(cssColor(-0.5)).toBe('#ffffff');
    expect(cssColor(-1)).toBe('#ffffff');
    expect(cssColor(0x1000000)).toBe('#000000');
  });

  it('keeps cssColor defined only in src/engine/canvas2d.ts', () => {
    const sourceRoot = resolve(process.cwd(), 'src');
    const definition = /\bexport\s+function\s+cssColor\b/u;
    const definitions = sourceFiles(sourceRoot)
      .filter((file) => definition.test(readFileSync(file, 'utf8')))
      .map((file) => relative(sourceRoot, file).replaceAll('\\', '/'));

    expect(definitions).toEqual(['engine/canvas2d.ts']);
  });
});

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return /\.(?:ts|tsx)$/u.test(entry.name) ? [path] : [];
  });
}

describe('ready', () => {
  it('settles only after a frame paints a pixel, exactly once', async () => {
    const onReady = vi.fn();
    let runtime: Canvas2DRuntime | null = null;
    let paint = false;
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        if (paint && runtime !== null) {
          runtime.drawRect({ x: 0, y: 0, width: 8, height: 8 }, { fill: '#fff' });
        }
      },
    });
    runtime = harness.runtime;
    let resolved = false;
    void harness.runtime.ready.then(() => {
      resolved = true;
    });

    harness.scheduler.frame(1000);
    await Promise.resolve();
    expect(harness.runtime.isReady).toBe(false);
    expect(resolved).toBe(false);
    expect(onReady).not.toHaveBeenCalled();

    paint = true;
    harness.scheduler.frame(1016);
    await harness.runtime.ready;
    expect(harness.runtime.isReady).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(1);

    harness.scheduler.frame(1032);
    await Promise.resolve();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('settles ready for a fill-only and a stroke-only rounded rectangle', async () => {
    for (const style of [{ fill: '#fff' }, { stroke: '#000' }]) {
      const onReady = vi.fn();
      let runtime: Canvas2DRuntime | null = null;
      const harness = createHarness({
        onReady,
        onUpdate: () => {
          runtime?.drawRoundedRect(
            { x: 0, y: 0, width: 12, height: 8 },
            3,
            style,
          );
        },
      });
      runtime = harness.runtime;

      harness.scheduler.frame(1000);
      await harness.runtime.ready;
      expect(harness.runtime.isReady).toBe(true);
      expect(onReady).toHaveBeenCalledTimes(1);
    }
  });

  // The four cases below each draw one primitive through one style branch, so
  // deleting any single `this.painted = true` in drawRoundedRect / drawEllipse
  // (canvas2d.ts) leaves its case with an unsettled `ready`. A combined frame
  // would only prove that at least one of the four assignments ran.
  it('settles ready after a frame that only fills a rounded rect', async () => {
    let runtime: Canvas2DRuntime | null = null;
    const onReady = vi.fn();
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        runtime?.drawRoundedRect(
          { x: 0, y: 0, width: 8, height: 8 },
          2,
          { fill: '#fff' },
        );
      },
    });
    runtime = harness.runtime;

    harness.scheduler.frame(1000);
    expect(harness.runtime.isReady).toBe(true);
    await harness.runtime.ready;

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(harness.context.fill).toHaveBeenCalledTimes(1);
    expect(harness.context.stroke).not.toHaveBeenCalled();
  });

  it('settles ready after a frame that only strokes a rounded rect', async () => {
    let runtime: Canvas2DRuntime | null = null;
    const onReady = vi.fn();
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        runtime?.drawRoundedRect(
          { x: 0, y: 0, width: 8, height: 8 },
          2,
          { stroke: '#000' },
        );
      },
    });
    runtime = harness.runtime;

    harness.scheduler.frame(1000);
    expect(harness.runtime.isReady).toBe(true);
    await harness.runtime.ready;

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(harness.context.stroke).toHaveBeenCalledTimes(1);
    expect(harness.context.fill).not.toHaveBeenCalled();
  });

  it('settles ready after a frame that only fills an ellipse', async () => {
    let runtime: Canvas2DRuntime | null = null;
    const onReady = vi.fn();
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        runtime?.drawEllipse(
          { x: 4, y: 4, radiusX: 4, radiusY: 2 },
          { fill: '#fff' },
        );
      },
    });
    runtime = harness.runtime;

    harness.scheduler.frame(1000);
    expect(harness.runtime.isReady).toBe(true);
    await harness.runtime.ready;

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(harness.context.fill).toHaveBeenCalledTimes(1);
    expect(harness.context.stroke).not.toHaveBeenCalled();
  });

  it('settles ready after a frame that only strokes an ellipse', async () => {
    let runtime: Canvas2DRuntime | null = null;
    const onReady = vi.fn();
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        runtime?.drawEllipse(
          { x: 4, y: 4, radiusX: 4, radiusY: 2 },
          { stroke: '#000' },
        );
      },
    });
    runtime = harness.runtime;

    harness.scheduler.frame(1000);
    expect(harness.runtime.isReady).toBe(true);
    await harness.runtime.ready;

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(harness.context.stroke).toHaveBeenCalledTimes(1);
    expect(harness.context.fill).not.toHaveBeenCalled();
  });

  it('does not settle ready for zero-area, empty or transparently cleared drawing', async () => {
    const onReady = vi.fn();
    const fakeImage = createFakeImage();
    const image: Canvas2DImage = {
      ok: true,
      width: 16,
      height: 16,
      element: fakeImage.image,
    };
    const zeroSizeImage: Canvas2DImage = {
      ok: true,
      width: 0,
      height: 0,
      element: fakeImage.image,
    };
    let runtime: Canvas2DRuntime | null = null;
    let mode: 'idle' | 'zero' | 'draw-then-clear' | 'paint' = 'idle';
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        if (runtime === null) {
          return;
        }
        if (mode === 'zero') {
          // Every empty draw must stay a no-op; the guard for each helper is
          // what keeps `painted` false until a frame really draws a pixel.
          runtime.drawRect({ x: 0, y: 0, width: 0, height: 0 });
          runtime.drawRoundedRect({ x: 0, y: 0, width: 0, height: 10 }, 4);
          runtime.drawRoundedRect({ x: 0, y: 0, width: 10, height: 0 }, 4, {
            stroke: '#fff',
          });
          runtime.drawEllipse({ x: 0, y: 0, radiusX: 0, radiusY: 4 });
          runtime.drawEllipse({ x: 0, y: 0, radiusX: 4, radiusY: 0 });
          runtime.drawText('', 0, 0);
          runtime.drawCircle({ x: 0, y: 0, radius: 0 });
          runtime.drawCircle({ x: 0, y: 0, radius: -5 });
          runtime.drawCircle({ x: 0, y: 0, radius: Number.NaN });
          runtime.drawCircle({
            x: 0,
            y: 0,
            radius: Number.POSITIVE_INFINITY,
          });
          runtime.drawCircle({
            x: 0,
            y: 0,
            radius: Number.NEGATIVE_INFINITY,
          });
          runtime.drawLine(5, 5, 5, 5);
          runtime.drawImage(image, 0, 0, 0, 0);
          runtime.drawImage(image, 0, 0, -4, 16);
          runtime.drawImage(image, 0, 0, 16, -4);
          // With no explicit size the guard also reads the image dimensions.
          runtime.drawImage(zeroSizeImage, 0, 0);
        } else if (mode === 'draw-then-clear') {
          runtime.drawRect({ x: 0, y: 0, width: 8, height: 8 });
          runtime.clear();
        } else if (mode === 'paint') {
          runtime.drawCircle({ x: 4, y: 4, radius: 4 }, { fill: '#fff' });
        }
      },
    });
    runtime = harness.runtime;

    harness.scheduler.frame(1000);
    mode = 'zero';
    harness.scheduler.frame(1016);
    expect(harness.context.fillRect).not.toHaveBeenCalled();
    expect(harness.context.fillText).not.toHaveBeenCalled();
    expect(harness.context.arc).not.toHaveBeenCalled();
    expect(harness.context.beginPath).not.toHaveBeenCalled();
    expect(harness.context.ellipse).not.toHaveBeenCalled();
    expect(harness.context.moveTo).not.toHaveBeenCalled();
    expect(harness.context.lineTo).not.toHaveBeenCalled();
    expect(harness.context.drawImage).not.toHaveBeenCalled();
    // The empty text guard returns before touching the font defaults.
    expect(harness.context.font).toBe('');
    await Promise.resolve();
    expect(harness.runtime.isReady).toBe(false);
    expect(onReady).not.toHaveBeenCalled();

    mode = 'draw-then-clear';
    harness.scheduler.frame(1032);
    expect(harness.context.fillRect).toHaveBeenCalledTimes(1);
    expect(harness.context.clearRect).toHaveBeenCalled();
    await Promise.resolve();
    expect(harness.runtime.isReady).toBe(false);
    expect(onReady).not.toHaveBeenCalled();

    mode = 'paint';
    harness.scheduler.frame(1048);
    await harness.runtime.ready;
    expect(harness.runtime.isReady).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('does not settle ready after a resize discarded a pre-frame paint', async () => {
    const onReady = vi.fn();
    let runtime: Canvas2DRuntime | null = null;
    let paint = false;
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        if (paint && runtime !== null) {
          runtime.drawRect({ x: 0, y: 0, width: 4, height: 4 });
        }
      },
    });
    runtime = harness.runtime;

    // Paint outside a frame, then resize: a real browser drops those pixels.
    harness.runtime.drawRect({ x: 0, y: 0, width: 4, height: 4 });
    harness.setSize(400, 300);
    FakeResizeObserver.instances[0]?.trigger();
    expect(harness.runtime.width).toBe(400);

    harness.scheduler.frame(1000);
    await Promise.resolve();
    expect(harness.runtime.isReady).toBe(false);
    expect(onReady).not.toHaveBeenCalled();

    paint = true;
    harness.scheduler.frame(1016);
    await harness.runtime.ready;
    expect(harness.runtime.isReady).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('keeps the loop alive when onReady throws', () => {
    let runtime: Canvas2DRuntime | null = null;
    const onReady = vi.fn(() => {
      throw new Error('ready boom');
    });
    const harness = createHarness({
      onReady,
      onUpdate: () => {
        runtime?.drawRect({ x: 0, y: 0, width: 1, height: 1 });
      },
    });
    runtime = harness.runtime;

    expect(() => harness.scheduler.frame(1000)).toThrow('ready boom');
    expect(harness.scheduler.pendingCount).toBe(1);
    expect(harness.runtime.isRunning).toBe(true);
    expect(() => harness.scheduler.frame(1016)).not.toThrow();
  });
});

describe('pause and resume', () => {
  it('stops the RAF while paused and starts a fresh one on resume', () => {
    const updates: Array<{ time: number; delta: number }> = [];
    const harness = createHarness({
      onUpdate: (time, delta) => updates.push({ time, delta }),
    });

    harness.scheduler.frame(1000);
    harness.scheduler.frame(1016);
    expect(updates).toEqual([{ time: 0, delta: 0 }, { time: 16, delta: 16 }]);

    harness.runtime.pause();
    expect(harness.scheduler.pendingCount).toBe(0);
    expect(harness.runtime.isRunning).toBe(false);

    harness.scheduler.frame(1016);
    expect(updates).toHaveLength(2);

    harness.runtime.resume();
    expect(harness.scheduler.pendingCount).toBe(1);
    expect(harness.runtime.isRunning).toBe(true);

    // The pause gap is not delta, but the monotonic clock is not reset.
    harness.scheduler.frame(1048);
    expect(updates[2]).toEqual({ time: 16, delta: 0 });
    expect(harness.runtime.time.now).toBe(16);
  });

  it('does not duplicate the RAF when pause and resume run inside a frame', () => {
    let runtime: Canvas2DRuntime | null = null;
    const updates: number[] = [];
    const harness = createHarness({
      onUpdate: (time) => {
        updates.push(time);
        runtime?.pause();
        runtime?.resume();
      },
    });
    runtime = harness.runtime;

    harness.scheduler.frame(1000);
    expect(harness.scheduler.pendingCount).toBe(1);
    harness.scheduler.frame(1016);

    expect(updates).toEqual([0, 0]);
    expect(harness.scheduler.pendingCount).toBe(1);
  });

  it('does not resume into a hidden page until it becomes visible', () => {
    const harness = createHarness();
    harness.runtime.pause();
    setVisibility('hidden');

    harness.runtime.resume();
    expect(harness.scheduler.pendingCount).toBe(0);

    setVisibility('visible');
    expect(harness.scheduler.pendingCount).toBe(1);
  });
});

describe('destroy', () => {
  it('removes the canvas, observer, listeners and RAF, and is idempotent', () => {
    const onKeyDown = vi.fn();
    const onPointerDown = vi.fn();
    const harness = createHarness({ onKeyDown, onPointerDown });
    const observer = FakeResizeObserver.instances[0];
    expect(observer).toBeDefined();
    expect(harness.scheduler.pendingCount).toBe(1);

    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const documentRemove = vi.spyOn(document, 'removeEventListener');
    const canvasRemove = vi.spyOn(harness.runtime.canvas, 'removeEventListener');
    const removeCanvas = vi.spyOn(harness.runtime.canvas, 'remove');

    harness.runtime.destroy();

    expect(removeCanvas).toHaveBeenCalledTimes(1);
    expect(harness.runtime.canvas.isConnected).toBe(false);
    expect(harness.parent.querySelectorAll('canvas')).toHaveLength(0);
    expect(observer?.disconnect).toHaveBeenCalledTimes(1);
    expect(harness.scheduler.pendingCount).toBe(0);
    expect(harness.scheduler.cancel).toHaveBeenCalled();
    expect(harness.runtime.isDestroyed).toBe(true);
    expect(harness.runtime.isRunning).toBe(false);
    expect(windowRemove).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(windowRemove).toHaveBeenCalledWith('keyup', expect.any(Function));
    expect(windowRemove).toHaveBeenCalledWith(
      'orientationchange',
      expect.any(Function),
    );
    expect(documentRemove).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function),
    );
    expect(canvasRemove).toHaveBeenCalledWith('pointerdown', expect.any(Function));
    expect(canvasRemove).toHaveBeenCalledWith('pointermove', expect.any(Function));
    expect(canvasRemove).toHaveBeenCalledWith('pointerup', expect.any(Function));
    expect(canvasRemove).toHaveBeenCalledWith('pointerleave', expect.any(Function));
    expect(canvasRemove).toHaveBeenCalledWith('pointercancel', expect.any(Function));

    const windowRemoveCalls = windowRemove.mock.calls.length;
    harness.runtime.destroy();
    expect(removeCanvas).toHaveBeenCalledTimes(1);
    expect(observer?.disconnect).toHaveBeenCalledTimes(1);
    expect(windowRemove).toHaveBeenCalledTimes(windowRemoveCalls);

    // Every global and canvas input path is inert once destroyed.
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
    expect(onKeyDown).not.toHaveBeenCalled();
    dispatchPointer(harness.runtime.canvas, 'pointerdown', 1, 1);
    expect(onPointerDown).not.toHaveBeenCalled();
    harness.setSize(400, 300);
    window.dispatchEvent(new Event('orientationchange'));
    expect(harness.runtime.width).toBe(320);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(harness.scheduler.pendingCount).toBe(0);
  });

  it('leaves ready pending when destroyed before the first painted frame', async () => {
    const harness = createHarness();
    let resolved = false;
    void harness.runtime.ready.then(() => {
      resolved = true;
    });

    harness.runtime.destroy();
    await Promise.resolve();

    expect(harness.runtime.isReady).toBe(false);
    expect(resolved).toBe(false);
  });

  it('leaves no pending frame when destroyed before the first frame', () => {
    const harness = createHarness();
    const handle = harness.scheduler.request.mock.results[0]?.value;

    harness.runtime.destroy();

    expect(harness.scheduler.pendingCount).toBe(0);
    expect(harness.scheduler.cancel).toHaveBeenCalledWith(handle);
  });
});

describe('construction failure', () => {
  it('removes the canvas when the initial onResize callback throws', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    Object.defineProperty(parent, 'clientWidth', {
      configurable: true,
      get: () => 320,
    });
    Object.defineProperty(parent, 'clientHeight', {
      configurable: true,
      get: () => 240,
    });
    const context = createFakeContext();

    expect(() =>
      createCanvas2D({
        parent,
        createContext: () => context as unknown as CanvasRenderingContext2D,
        onResize: () => {
          throw new Error('resize boom');
        },
      }),
    ).toThrow('resize boom');
    expect(parent.querySelectorAll('canvas')).toHaveLength(0);
  });
});

describe('engine boundary', () => {
  it('does not import Phaser or Three.js', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/engine/canvas2d.ts'),
      'utf8',
    );

    expect(source).not.toMatch(/\bfrom\s+['"](?:phaser|three)(?:['"]|\/)/);
    expect(source).not.toMatch(/\bimport\s+['"](?:phaser|three)(?:['"]|\/)/);
    expect(source).not.toMatch(/\bimport\s*\(\s*['"](?:phaser|three)(?:['"]|\/)/);
    expect(source).not.toMatch(/\brequire\s*\(\s*['"](?:phaser|three)(?:['"]|\/)/);
  });
});
