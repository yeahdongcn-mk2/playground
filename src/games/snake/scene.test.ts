// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  cssColor,
  type Canvas2DShapeStyle,
  type Canvas2DRuntime,
} from '../../engine/canvas2d';
import { createSeededRng, SnakeEngine, type StepResult } from './engine';
import { SnakeScene, type SnakeSceneCallbacks } from './scene';

const CANVAS = cssColor(0x070b14);
const BOARD = cssColor(0x0b1526);
const GRID = cssColor(0x16263f, 0.75);
const BORDER = cssColor(0x263a58, 0.9);
const HEAD = cssColor(0xd9f99d);
const BODY_START = cssColor(0xa3e635);
const BODY_MID = cssColor(0x78b122, 0.92);
const BODY_END = cssColor(0x4d7c0f, 0.92);
const EYE = cssColor(0x0a101d);
const FOOD = cssColor(0xfb7185);
const FOOD_GLOW = cssColor(0xfb7185, 0.16);
const FOOD_HIGHLIGHT = cssColor(0xffffff, 0.55);
const LEAF = cssColor(0x4ade80);
const DEAD_BODY = cssColor(0xf87171);
const DEAD_TAIL = cssColor(0xf87171, 0.92);
const WIN_FLASH = cssColor(0xa3e635, 0.45);

type Rect = { x: number; y: number; width: number; height: number };
type Circle = { x: number; y: number; radius: number };
type Ellipse = { x: number; y: number; radiusX: number; radiusY: number };

interface RecordingCalls {
  readonly log: string[];
  readonly clear: string[];
  readonly rect: Array<{ rect: Rect; style: Canvas2DShapeStyle }>;
  readonly rounded: Array<{
    rect: Rect;
    radius: number;
    style: Canvas2DShapeStyle;
  }>;
  readonly circle: Array<{ circle: Circle; style: Canvas2DShapeStyle }>;
  readonly ellipse: Array<{ ellipse: Ellipse; style: Canvas2DShapeStyle }>;
}

function createRecordingRuntime(width = 400, height = 300): {
  runtime: RecordingCalls;
  api: Canvas2DRuntime;
} {
  const runtime: RecordingCalls = {
    log: [],
    clear: [],
    rect: [],
    rounded: [],
    circle: [],
    ellipse: [],
  };
  const api = {
    width,
    height,
    clear: vi.fn((color?: string): void => {
      runtime.log.push('clear');
      runtime.clear.push(color ?? '');
    }),
    drawRect: vi.fn((rect: Rect, style: Canvas2DShapeStyle = {}): void => {
      runtime.rect.push({ rect, style });
    }),
    drawRoundedRect: vi.fn(
      (rect: Rect, radius: number, style: Canvas2DShapeStyle = {}): void => {
        runtime.rounded.push({ rect, radius, style });
      },
    ),
    drawCircle: vi.fn(
      (circle: Circle, style: Canvas2DShapeStyle = {}): void => {
        runtime.circle.push({ circle, style });
      },
    ),
    drawEllipse: vi.fn(
      (ellipse: Ellipse, style: Canvas2DShapeStyle = {}): void => {
        runtime.ellipse.push({ ellipse, style });
      },
    ),
  };
  return { runtime, api: api as unknown as Canvas2DRuntime };
}

function createCallbacks(log: string[] = []): {
  callbacks: SnakeSceneCallbacks;
  spies: {
    onStep: ReturnType<typeof vi.fn>;
    onDirection: ReturnType<typeof vi.fn>;
    onPrimaryAction: ReturnType<typeof vi.fn>;
    onPauseToggle: ReturnType<typeof vi.fn>;
    onRestart: ReturnType<typeof vi.fn>;
    onReady: ReturnType<typeof vi.fn>;
    onFixedTicks: ReturnType<typeof vi.fn>;
  };
} {
  const spies = {
    onStep: vi.fn((result: StepResult): void => {
      log.push(`step:${result}`);
    }),
    onDirection: vi.fn(),
    onPrimaryAction: vi.fn(),
    onPauseToggle: vi.fn(),
    onRestart: vi.fn(),
    onReady: vi.fn(),
    onFixedTicks: vi.fn((ticks: number): void => {
      log.push(`fixed:${ticks}`);
    }),
  };
  return {
    callbacks: {
      onStep: (result) => spies.onStep(result),
      onDirection: (direction) => spies.onDirection(direction),
      onPrimaryAction: () => spies.onPrimaryAction(),
      onPauseToggle: () => spies.onPauseToggle(),
      onRestart: () => spies.onRestart(),
      onReady: () => spies.onReady(),
      onFixedTicks: (ticks) => spies.onFixedTicks(ticks),
    },
    spies,
  };
}

function keydown(
  code: string,
  init: KeyboardEventInit = {},
  target?: HTMLElement,
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    code,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (target) {
    Object.defineProperty(event, 'target', { configurable: true, value: target });
  }
  return event;
}

describe('snake scene Canvas 2D drawing', () => {
  it('paints the board, grid, snake gradient, eyes, fruit and border through the runtime', () => {
    const engine = new SnakeEngine({
      rng: createSeededRng(7),
      initialFood: { x: 11, y: 10 },
    });
    const { runtime, api } = createRecordingRuntime();
    const { callbacks } = createCallbacks();
    const scene = new SnakeScene(engine, callbacks);

    scene.attach(api);
    scene.update(1000, 16);

    expect(runtime.clear).toEqual([CANVAS]);
    // 400x300: size 300, pad 19, board 262, offsetX 50, offsetY 0.
    expect(runtime.rounded[0]).toMatchObject({
      rect: { x: 59, y: 9, width: 282, height: 282 },
      style: { fill: BOARD },
    });
    expect(
      runtime.rounded.find((call) => call.style.stroke === BORDER),
    ).toMatchObject({
      style: { stroke: BORDER, lineWidth: 1 },
    });
    expect(
      runtime.rect.filter((call) => call.style.fill === GRID),
    ).toHaveLength(42);
    expect(runtime.rect.some((call) => call.rect.width === 1)).toBe(true);
    expect(runtime.rect.some((call) => call.rect.height === 1)).toBe(true);

    const roundedFills = runtime.rounded.map((call) => call.style.fill);
    expect(roundedFills).toContain(BODY_END);
    expect(roundedFills).toContain(BODY_MID);
    expect(roundedFills).toContain(BODY_START);
    expect(roundedFills).toContain(HEAD);

    const circleFills = runtime.circle.map((call) => call.style.fill);
    expect(circleFills).toContain(FOOD_GLOW);
    expect(circleFills).toContain(FOOD);
    expect(circleFills).toContain(FOOD_HIGHLIGHT);
    expect(circleFills.filter((fill) => fill === EYE)).toHaveLength(2);
    expect(runtime.ellipse).toHaveLength(1);
    expect(runtime.ellipse[0]?.style).toEqual({ fill: LEAF });
    expect(runtime.ellipse[0]?.ellipse.radiusX).toBeCloseTo(1.31, 5);
    expect(runtime.ellipse[0]?.ellipse.radiusY).toBeCloseTo(0.655, 5);

    // The head sits at cell (10, 10); facing right puts both eyes on its right side.
    const eyes = runtime.circle.filter((call) => call.style.fill === EYE);
    expect(eyes[0]?.circle.x).toBeCloseTo(209.432, 3);
    expect(eyes[0]?.circle.y).toBeCloseTo(154.716, 3);
    expect(eyes[1]?.circle.y).toBeCloseTo(158.384, 3);
    expect(eyes[0]?.circle.radius).toBeCloseTo(1.8, 3);
  });

  it('draws death red and a decaying shake, then clears both when the feedback ends', () => {
    const engine = dyingEngine();
    engine.start();
    const { runtime, api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(engine, callbacks);
    scene.attach(api);
    scene.update(1000, 150);
    runtime.rounded.length = 0;
    runtime.rect.length = 0;
    runtime.circle.length = 0;
    runtime.ellipse.length = 0;
    runtime.clear.length = 0;
    scene.update(1000, 150);

    expect(spies.onStep).toHaveBeenLastCalledWith('died');
    const deadFills = runtime.rounded.map((call) => call.style.fill);
    expect(deadFills).toContain(DEAD_BODY);
    expect(deadFills).toContain(DEAD_TAIL);
    expect(runtime.rounded[0]?.rect.y).not.toBeCloseTo(9, 3);

    runtime.rounded.length = 0;
    runtime.clear.length = 0;
    scene.update(1300, 16);
    expect(runtime.rounded.map((call) => call.style.fill)).not.toContain(
      DEAD_BODY,
    );
    expect(runtime.rounded[0]?.rect).toEqual({
      x: 59,
      y: 9,
      width: 282,
      height: 282,
    });
  });

  it('omits death flash, shake and win flash when reduced motion is requested', () => {
    const deathEngine = dyingEngine();
    deathEngine.start();
    const deathRuntime = createRecordingRuntime();
    const death = new SnakeScene(
      deathEngine,
      createCallbacks().callbacks,
      true,
    );
    death.attach(deathRuntime.api);
    death.requestFixedTicks(2);
    death.update(1000, 16);
    expect(deathEngine.currentStatus).toBe('gameover');
    expect(deathRuntime.runtime.rounded.map((call) => call.style.fill)).not.toContain(
      DEAD_BODY,
    );
    expect(deathRuntime.runtime.rounded[0]?.rect.y).toBe(9);

    const winEngine = winningEngine();
    winEngine.start();
    const winRuntime = createRecordingRuntime();
    const win = new SnakeScene(winEngine, createCallbacks().callbacks, true);
    win.attach(winRuntime.api);
    win.update(1000, 150);
    expect(winEngine.currentStatus).toBe('won');
    expect(winRuntime.runtime.rect.map((call) => call.style.fill)).not.toContain(
      WIN_FLASH,
    );
  });

  it('flashes the full canvas green after a won tick', () => {
    const engine = winningEngine();
    engine.start();
    const { runtime, api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(engine, callbacks);
    scene.attach(api);
    scene.update(1000, 150);

    expect(spies.onStep).toHaveBeenCalledWith('won');
    expect(runtime.rect).toContainEqual({
      rect: { x: 0, y: 0, width: 400, height: 300 },
      style: { fill: WIN_FLASH },
    });

    runtime.rect.length = 0;
    scene.update(1300, 16);
    expect(runtime.rect.map((call) => call.style.fill)).not.toContain(WIN_FLASH);
  });
});

function dyingEngine(): SnakeEngine {
  // Head one cell from the right wall: the first tick reaches it, the second
  // crosses it and ends the run.
  return new SnakeEngine({
    width: 20,
    height: 20,
    initialSnake: [
      { x: 18, y: 10 },
      { x: 17, y: 10 },
      { x: 16, y: 10 },
    ],
    initialDirection: 'right',
    initialFood: { x: 0, y: 0 },
  });
}

function winningEngine(): SnakeEngine {
  // A 4x4 board with one free cell directly left of the head; eating it fills
  // the board and leaves nowhere for the next fruit, so the step wins.
  return new SnakeEngine({
    width: 4,
    height: 4,
    initialLength: 15,
    initialSnake: [
      { x: 1, y: 3 },
      { x: 2, y: 3 },
      { x: 3, y: 3 },
      { x: 3, y: 2 },
      { x: 2, y: 2 },
      { x: 1, y: 2 },
      { x: 0, y: 2 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 3, y: 0 },
      { x: 2, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 0 },
    ],
    initialDirection: 'left',
    initialFood: { x: 0, y: 3 },
  });
}

describe('snake scene keyboard and pointer input', () => {
  it('maps directions and actions, ignores repeats and deduplicates one event', () => {
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(new SnakeEngine(), callbacks);
    scene.attach(api);

    const right = keydown('ArrowRight');
    scene.keyDown(right);
    scene.keyDown(right);
    expect(spies.onDirection).toHaveBeenCalledTimes(1);
    expect(spies.onDirection).toHaveBeenCalledWith('right');
    expect(right.defaultPrevented).toBe(true);

    scene.keyDown(keydown('KeyW'));
    scene.keyDown(keydown('KeyA'));
    scene.keyDown(keydown('KeyS'));
    expect(spies.onDirection.mock.calls.map((call) => call[0])).toEqual([
      'right',
      'up',
      'left',
      'down',
    ]);

    const space = keydown('Space');
    scene.keyDown(space);
    expect(spies.onPrimaryAction).toHaveBeenCalledTimes(1);
    expect(space.defaultPrevented).toBe(true);
    scene.keyDown(keydown('Space', { repeat: true }));
    expect(spies.onPrimaryAction).toHaveBeenCalledTimes(1);
    scene.keyDown(keydown('Enter'));
    expect(spies.onPrimaryAction).toHaveBeenCalledTimes(2);
    scene.keyDown(keydown('Enter', { repeat: true }));
    const pause = keydown('KeyP');
    scene.keyDown(pause);
    expect(pause.defaultPrevented).toBe(true);
    const escape = keydown('Escape');
    scene.keyDown(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(spies.onPauseToggle).toHaveBeenCalledTimes(2);
    scene.keyDown(keydown('KeyP', { repeat: true }));
    scene.keyDown(keydown('Escape', { repeat: true }));
    expect(spies.onPauseToggle).toHaveBeenCalledTimes(2);
    const restart = keydown('KeyR');
    scene.keyDown(restart);
    expect(restart.defaultPrevented).toBe(true);
    expect(spies.onRestart).toHaveBeenCalledTimes(1);
    scene.keyDown(keydown('KeyR', { repeat: true }));
    expect(spies.onRestart).toHaveBeenCalledTimes(1);
    scene.keyDown(keydown('Tab'));
    expect(spies.onPrimaryAction).toHaveBeenCalledTimes(2);

    expect(() => scene.keyUp(keydown('ArrowRight'))).not.toThrow();
  });

  it('lets native controls handle Space/Enter but keeps the global action on D-pad keys', () => {
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(new SnakeEngine(), callbacks);
    scene.attach(api);

    const link = document.createElement('a');
    link.href = '#/';
    const linkSpace = keydown('Space', {}, link);
    scene.keyDown(linkSpace);
    expect(spies.onPrimaryAction).not.toHaveBeenCalled();
    expect(linkSpace.defaultPrevented).toBe(false);

    const button = document.createElement('button');
    const buttonEnter = keydown('Enter', {}, button);
    scene.keyDown(buttonEnter);
    expect(spies.onPrimaryAction).not.toHaveBeenCalled();
    expect(buttonEnter.defaultPrevented).toBe(false);

    const dpad = document.createElement('button');
    dpad.dataset.direction = 'up';
    const dpadSpace = keydown('Space', {}, dpad);
    scene.keyDown(dpadSpace);
    expect(spies.onPrimaryAction).toHaveBeenCalledTimes(1);
    expect(dpadSpace.defaultPrevented).toBe(true);

    const directionCalls = spies.onDirection.mock.calls.length;
    const input = document.createElement('input');
    const editable = keydown('ArrowRight', {}, input);
    scene.keyDown(editable);
    expect(spies.onDirection).toHaveBeenCalledTimes(directionCalls);
    expect(editable.defaultPrevented).toBe(false);
  });

  it('preserves native Space/Enter on every interactive control but keeps game shortcuts', () => {
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(new SnakeEngine(), callbacks);
    scene.attach(api);

    const link = document.createElement('a');
    link.href = '#/';
    const linkSpace = keydown('Space', {}, link);
    scene.keyDown(linkSpace);
    expect(spies.onPrimaryAction).not.toHaveBeenCalled();
    expect(linkSpace.defaultPrevented).toBe(false);

    const button = document.createElement('button');
    const buttonEnter = keydown('Enter', {}, button);
    scene.keyDown(buttonEnter);
    expect(spies.onPrimaryAction).not.toHaveBeenCalled();
    expect(buttonEnter.defaultPrevented).toBe(false);

    const roleButton = document.createElement('div');
    roleButton.setAttribute('role', 'button');
    const roleEnter = keydown('Enter', {}, roleButton);
    scene.keyDown(roleEnter);
    expect(spies.onPrimaryAction).not.toHaveBeenCalled();
    expect(roleEnter.defaultPrevented).toBe(false);

    // Letter shortcuts and direction keys still work while a control is focused.
    const pauseWhileFocused = keydown('KeyP', {}, button);
    scene.keyDown(pauseWhileFocused);
    expect(spies.onPauseToggle).toHaveBeenCalledTimes(1);
    expect(pauseWhileFocused.defaultPrevented).toBe(true);
    const directionWhileFocused = keydown('ArrowRight', {}, button);
    scene.keyDown(directionWhileFocused);
    expect(spies.onDirection).toHaveBeenCalledWith('right');
    expect(directionWhileFocused.defaultPrevented).toBe(true);

    const directionCalls = spies.onDirection.mock.calls.length;
    const input = document.createElement('input');
    const editable = keydown('ArrowRight', {}, input);
    scene.keyDown(editable);
    expect(spies.onDirection).toHaveBeenCalledTimes(directionCalls);
    expect(editable.defaultPrevented).toBe(false);
  });

  it('preserves native Space/Enter on contenteditable hosts and follows the shared ancestor contract', () => {
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(new SnakeEngine(), callbacks);
    scene.attach(api);

    // jsdom leaves `isContentEditable` undefined, so these cases exercise the
    // attribute fallback in keyDown(), matching the shared focus contract.
    for (const value of ['', 'plaintext-only', 'TRUE']) {
      const host = document.createElement('div');
      host.setAttribute('contenteditable', value);
      const editable = document.createElement('span');
      host.append(editable);
      for (const code of ['Space', 'Enter']) {
        const event = keydown(code, {}, editable);
        scene.keyDown(event);
        expect(spies.onPrimaryAction).not.toHaveBeenCalled();
        expect(spies.onPauseToggle).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      }
    }

    // A standalone contenteditable="false" element is not interactive, so the
    // game still owns Space/Enter there.
    const plain = document.createElement('div');
    plain.setAttribute('contenteditable', 'false');
    const plainSpace = keydown('Space', {}, plain);
    scene.keyDown(plainSpace);
    expect(spies.onPrimaryAction).toHaveBeenCalledTimes(1);
    expect(plainSpace.defaultPrevented).toBe(true);

    // A contenteditable="false" child inside a contenteditable="true" host is
    // interactive through its ancestor, matching INTERACTIVE_FOCUS_SELECTOR.
    const nestedHost = document.createElement('div');
    nestedHost.setAttribute('contenteditable', 'true');
    const nestedFalse = document.createElement('span');
    nestedFalse.setAttribute('contenteditable', 'false');
    nestedHost.append(nestedFalse);
    const nestedEnter = keydown('Enter', {}, nestedFalse);
    scene.keyDown(nestedEnter);
    expect(spies.onPrimaryAction).toHaveBeenCalledTimes(1);
    expect(nestedEnter.defaultPrevented).toBe(false);

    // Other shortcuts keep their game meaning inside an editable host.
    const pause = keydown('KeyP', {}, plain);
    scene.keyDown(pause);
    expect(spies.onPauseToggle).toHaveBeenCalledTimes(1);
    expect(pause.defaultPrevented).toBe(true);
  });

  it('steers on a board swipe and ignores short moves or cancelled gestures', () => {
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(new SnakeEngine(), callbacks);
    scene.attach(api);

    scene.pointerDown({ x: 100, y: 100 });
    scene.pointerMove({ x: 130, y: 100 });
    scene.pointerUp({ x: 130, y: 100 });
    expect(spies.onDirection).toHaveBeenLastCalledWith('right');

    scene.pointerDown({ x: 100, y: 100 });
    scene.pointerUp({ x: 70, y: 100 });
    expect(spies.onDirection).toHaveBeenLastCalledWith('left');

    scene.pointerDown({ x: 100, y: 100 });
    scene.pointerUp({ x: 100, y: 60 });
    expect(spies.onDirection).toHaveBeenLastCalledWith('up');

    scene.pointerDown({ x: 100, y: 100 });
    scene.pointerUp({ x: 100, y: 140 });
    expect(spies.onDirection).toHaveBeenLastCalledWith('down');

    const callsBefore = spies.onDirection.mock.calls.length;
    scene.pointerDown({ x: 100, y: 100 });
    scene.pointerUp({ x: 110, y: 100 });
    scene.pointerUp({ x: 140, y: 100 });
    expect(spies.onDirection).toHaveBeenCalledTimes(callsBefore);

    scene.pointerDown({ x: 100, y: 100 });
    scene.pointerLeave();
    scene.pointerUp({ x: 140, y: 100 });
    expect(spies.onDirection).toHaveBeenCalledTimes(callsBefore);

    scene.pointerDown({ x: 100, y: 100 });
    scene.pointerUp(
      { x: 140, y: 100 },
      new Event('pointercancel') as PointerEvent,
    );
    expect(spies.onDirection).toHaveBeenCalledTimes(callsBefore);
  });
});

describe('snake scene lifecycle and fixed ticks', () => {
  it('advances exactly the requested fixed ticks, draws, freezes and resets', () => {
    const options = () => ({
      rng: createSeededRng(7),
      initialFood: { x: 11, y: 10 },
    });
    const engine = new SnakeEngine(options());
    engine.start();
    const reference = new SnakeEngine(options());
    reference.start();

    const log: string[] = [];
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks(log);
    const scene = new SnakeScene(engine, callbacks);
    scene.attach(api);

    scene.requestFixedTicks(3);
    scene.update(500, 16);

    for (let index = 0; index < 3; index += 1) {
      reference.step();
    }
    expect(engine.state).toEqual(reference.state);
    expect(log).toEqual([
      'step:ate',
      'step:moved',
      'step:moved',
      'fixed:3',
    ]);
    expect(spies.onFixedTicks).toHaveBeenCalledTimes(1);
    expect(spies.onFixedTicks).toHaveBeenCalledWith(3);

    scene.update(516, 16);
    expect(spies.onStep).toHaveBeenCalledTimes(3);
    expect(log.at(-1)).toBe('fixed:3');

    scene.resetRunState();
    scene.update(600, 150);
    expect(spies.onStep).toHaveBeenCalledTimes(4);
    expect(spies.onStep).toHaveBeenLastCalledWith('moved');
  });

  it('stops a fixed-tick sequence early when the run dies but marks the request', () => {
    const engine = dyingEngine();
    engine.start();
    const log: string[] = [];
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks(log);
    const scene = new SnakeScene(engine, callbacks);
    scene.attach(api);

    scene.requestFixedTicks(10);
    scene.update(1000, 16);

    expect(spies.onStep).toHaveBeenCalledTimes(2);
    expect(spies.onStep).toHaveBeenLastCalledWith('died');
    expect(spies.onFixedTicks).toHaveBeenCalledWith(10);
    expect(log.filter((entry) => entry.startsWith('fixed:'))).toEqual(['fixed:10']);
  });

  it('redraws at the resized geometry', () => {
    const { runtime, api } = createRecordingRuntime();
    const { callbacks } = createCallbacks();
    const scene = new SnakeScene(new SnakeEngine(), callbacks);
    scene.attach(api);
    scene.update(0, 16);

    const clearsBefore = runtime.clear.length;
    runtime.rounded.length = 0;
    scene.resize({ width: 320, height: 640 });

    expect(runtime.clear.length).toBe(clearsBefore + 1);
    // 320x640: size 320, pad 20, board 280, offsetX 0, offsetY 160.
    expect(runtime.rounded[0]).toMatchObject({
      rect: { x: 10, y: 170, width: 300, height: 300 },
    });
  });

  it('notifies ready exactly once and stops all callbacks after destroy', () => {
    const { runtime, api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeScene(new SnakeEngine(), callbacks);

    scene.attach(api);
    expect(spies.onReady).not.toHaveBeenCalled();
    scene.notifyReady();
    scene.notifyReady();
    expect(spies.onReady).toHaveBeenCalledTimes(1);

    scene.destroy();
    scene.destroy();
    const clears = runtime.clear.length;
    scene.update(16, 16);
    scene.resize({ width: 100, height: 100 });
    scene.keyDown(keydown('KeyR'));
    scene.pointerDown({ x: 0, y: 0 });
    scene.pointerUp({ x: 50, y: 0 });
    scene.notifyReady();

    expect(runtime.clear.length).toBe(clears);
    expect(spies.onRestart).not.toHaveBeenCalled();
    expect(spies.onDirection).not.toHaveBeenCalled();
    expect(spies.onReady).toHaveBeenCalledTimes(1);
  });
});

describe('snake scene timing snapshot', () => {
  it('restores elapsed tick timing and continues like an uninterrupted scene', () => {
    const makeEngine = (): SnakeEngine => {
      const engine = new SnakeEngine({
        rng: createSeededRng(7),
        initialFood: { x: 11, y: 10 },
      });
      engine.start();
      return engine;
    };
    const referenceEngine = makeEngine();
    const referenceLog: string[] = [];
    const referenceRuntime = createRecordingRuntime();
    const referenceScene = new SnakeScene(
      referenceEngine,
      createCallbacks(referenceLog).callbacks,
    );
    referenceScene.attach(referenceRuntime.api);
    // 100 ms is below the 150 ms opening step, so the timing is partial.
    referenceScene.update(1000, 100);
    expect(referenceScene.readTiming()).toEqual({ accumulator: 100 });
    expect(referenceLog).toEqual([]);

    const saved = JSON.parse(
      JSON.stringify({
        engine: referenceEngine.snapshot(),
        timing: referenceScene.readTiming(),
      }),
    ) as { engine: unknown; timing: unknown };

    const restoredEngine = SnakeEngine.fromSnapshot(saved.engine);
    const restoredLog: string[] = [];
    const restoredRuntime = createRecordingRuntime();
    const restoredScene = new SnakeScene(
      restoredEngine,
      createCallbacks(restoredLog).callbacks,
    );
    restoredScene.attach(restoredRuntime.api);
    restoredScene.restoreTiming(saved.timing);

    const frames = [
      [1016, 60],
      [1032, 150],
      [1048, 10],
      [1064, 500],
      [1080, 30],
      [1096, 144],
    ] as const;
    referenceRuntime.runtime.clear.length = 0;
    restoredRuntime.runtime.clear.length = 0;
    for (const [time, delta] of frames) {
      referenceScene.update(time, delta);
      restoredScene.update(time, delta);
      expect(restoredEngine.state).toEqual(referenceEngine.state);
      expect(restoredScene.readTiming()).toEqual(referenceScene.readTiming());
      expect(restoredLog).toEqual(referenceLog);
      expect(restoredRuntime.runtime.clear.length).toBe(
        referenceRuntime.runtime.clear.length,
      );
    }
    expect(referenceLog).toContain('step:ate');
    expect(restoredLog).toContain('step:ate');
  });

  it('validates restored timing and returns defensive copies', () => {
    const scene = new SnakeScene(new SnakeEngine(), createCallbacks().callbacks);
    const timing = scene.readTiming();
    expect(timing).toEqual({ accumulator: 0 });
    (timing as { accumulator: number }).accumulator = 99;
    expect(scene.readTiming()).toEqual({ accumulator: 0 });

    expect(() => scene.restoreTiming(null)).toThrow(/must be an object/);
    expect(() => scene.restoreTiming([])).toThrow(/must be an object/);
    expect(() => scene.restoreTiming({ accumulator: -1 })).toThrow(/non-negative/);
    expect(() => scene.restoreTiming({ accumulator: Number.NaN })).toThrow(
      /non-negative/,
    );
    expect(() =>
      scene.restoreTiming({ accumulator: Number.POSITIVE_INFINITY }),
    ).toThrow(/non-negative/);
    expect(() => scene.restoreTiming({ accumulator: '100' })).toThrow(
      /non-negative/,
    );
    expect(scene.readTiming()).toEqual({ accumulator: 0 });

    scene.restoreTiming({ accumulator: 42 });
    expect(scene.readTiming()).toEqual({ accumulator: 42 });
  });
});

describe('snake Canvas 2D migration source guard', () => {
  const root = join(process.cwd(), 'src', 'games', 'snake');
  const read = (file: string): string =>
    readFileSync(join(root, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
  const readComments = (file: string): string =>
    [
      ...readFileSync(join(root, file), 'utf8').matchAll(
        /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
      ),
    ]
      .map((match) => match[0])
      .join('\n');

  it('removes migration-era Phaser wording from every snake source comment', () => {
    const files = readdirSync(root).filter(
      (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const comments = readComments(file);
      expect(comments, file).not.toMatch(/phaser/i);
    }
  });

  it('removes Phaser and the old adapter from the snake sources', () => {
    for (const file of ['index.ts', 'scene.ts', 'snake-view.ts']) {
      const source = read(file);
      expect(source, file).not.toMatch(
        /(?:from|import|require\()\s*\(?\s*['"]phaser['"]/,
      );
      expect(source, file).not.toContain('phaser2d');
      expect(source, file).not.toContain('createPhaser2DGame');
      expect(source, file).not.toContain('Phaser.Core.Events');
      expect(source, file).not.toContain('POST_RENDER');
    }
  });

  it('loads only the Canvas 2D runtime and scene dynamically from the view', () => {
    const source = read('snake-view.ts');
    const dynamicImports = [
      ...source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((match) => match[1]);
    expect(dynamicImports).toEqual(['../../engine/canvas2d', './scene']);

    const staticValueImports = [
      ...source.matchAll(/^import\s+(?!type\b)[^;]+from\s+['"]([^'"]+)['"]/gm),
    ].map((match) => match[1]);
    expect(staticValueImports).not.toContain('../../engine/canvas2d');
    expect(staticValueImports).not.toContain('./scene');
  });
});
