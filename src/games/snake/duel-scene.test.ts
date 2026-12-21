// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  cssColor,
  type Canvas2DShapeStyle,
  type Canvas2DRuntime,
} from '../../engine/canvas2d';
import { SnakeDuel, type DuelPlayer, type DuelStepResult } from './duel';
import type { Direction } from './engine';
import { SnakeDuelScene } from './duel-scene';
import type { SnakeDuelSceneCallbacks } from './duel-view-contract';

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'games', 'snake', 'duel-scene.ts'),
  'utf8',
);

const CANVAS = cssColor(0x070b14);
const BOARD = cssColor(0x0b1526);
const GRID = cssColor(0x16263f, 0.75);
const BORDER = cssColor(0x263a58, 0.9);
const EYE = cssColor(0x0a101d);
const FOOD = cssColor(0xfb7185);
const FOOD_GLOW = cssColor(0xfb7185, 0.16);
const FOOD_HIGHLIGHT = cssColor(0xffffff, 0.55);
const LEAF = cssColor(0x4ade80);
const P1_HEAD = cssColor(0xd9f99d);
const P1_BODY_START = cssColor(0xa3e635);
const P1_BODY_END = cssColor(0x4d7c0f, 0.92);
const P1_PATTERN = cssColor(0xf7fee7, 0.62);
const DEAD_ALPHA = 0.4;
const P2_HEAD = cssColor(0x7dd3fc);
const P2_BODY_START = cssColor(0x38bdf8);
const P2_BODY_END = cssColor(0x2563eb, 0.92);
const P2_PATTERN = cssColor(0xe0f2fe, 0.66);

type Rect = { x: number; y: number; width: number; height: number };
type Circle = { x: number; y: number; radius: number };
type Ellipse = { x: number; y: number; radiusX: number; radiusY: number };

interface RecordingCalls {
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

function createCallbacks(): {
  callbacks: SnakeDuelSceneCallbacks;
  spies: {
    onStep: ReturnType<typeof vi.fn<(result: DuelStepResult) => void>>;
    onDirection: ReturnType<
      typeof vi.fn<(player: DuelPlayer, direction: Direction) => void>
    >;
    onPauseToggle: ReturnType<typeof vi.fn<() => void>>;
    onRestart: ReturnType<typeof vi.fn<() => void>>;
    onReady: ReturnType<typeof vi.fn<() => void>>;
    onFixedTicks: ReturnType<typeof vi.fn<(ticks: number) => void>>;
  };
} {
  const spies = {
    onStep: vi.fn<(result: DuelStepResult) => void>(),
    onDirection: vi.fn<(player: DuelPlayer, direction: Direction) => void>(),
    onPauseToggle: vi.fn<() => void>(),
    onRestart: vi.fn<() => void>(),
    onReady: vi.fn<() => void>(),
    onFixedTicks: vi.fn<(ticks: number) => void>(),
  };
  return {
    callbacks: {
      onStep: (result) => spies.onStep(result),
      onDirection: (player, direction) => spies.onDirection(player, direction),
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

function cell(x: number, y: number): { x: number; y: number } {
  return { x, y };
}

describe('SnakeDuelScene drawing', () => {
  it('paints one shared board and fruit plus two palette-and-pattern distinct snakes', () => {
    const duel = new SnakeDuel({ seed: 7, initialFood: { x: 11, y: 10 } });
    const { runtime, api } = createRecordingRuntime();
    const { callbacks } = createCallbacks();
    const scene = new SnakeDuelScene(duel, callbacks);

    scene.attach(api);
    scene.update(1000, 16);

    expect(runtime.clear).toEqual([CANVAS]);
    expect(runtime.rounded[0]).toMatchObject({
      rect: { x: 59, y: 9, width: 282, height: 282 },
      style: { fill: BOARD },
    });
    expect(runtime.rounded.find((call) => call.style.stroke === BORDER)).toMatchObject({
      style: { stroke: BORDER, lineWidth: 1 },
    });
    expect(runtime.rect.filter((call) => call.style.fill === GRID)).toHaveLength(42);

    // One shared fruit: glow, berry, highlight and leaf exactly once.
    const circleFills = runtime.circle.map((call) => call.style.fill);
    expect(circleFills.filter((fill) => fill === FOOD_GLOW)).toHaveLength(1);
    expect(circleFills.filter((fill) => fill === FOOD)).toHaveLength(1);
    expect(circleFills.filter((fill) => fill === FOOD_HIGHLIGHT)).toHaveLength(1);
    expect(runtime.ellipse).toHaveLength(1);
    expect(runtime.ellipse[0]?.style).toEqual({ fill: LEAF });

    const roundedFills = runtime.rounded.map((call) => call.style.fill);
    // Both players use their own head and body palettes.
    expect(roundedFills).toEqual(
      expect.arrayContaining([
        P1_HEAD,
        P1_BODY_START,
        P1_BODY_END,
        P2_HEAD,
        P2_BODY_START,
        P2_BODY_END,
      ]),
    );
    expect(P1_HEAD).not.toBe(P2_HEAD);
    expect(P1_BODY_START).not.toBe(P2_BODY_START);
    expect(P1_BODY_END).not.toBe(P2_BODY_END);

    // Player 1 wears a rounded stripe pattern; player 2 wears a dot pattern.
    expect(roundedFills).toContain(P1_PATTERN);
    expect(roundedFills).not.toContain(P2_PATTERN);
    expect(circleFills).toContain(P2_PATTERN);
    expect(circleFills).not.toContain(P1_PATTERN);

    // Two eyes per player, four in total, drawn from the same eye colour.
    expect(circleFills.filter((fill) => fill === EYE)).toHaveLength(4);
  });

  it('dims a dead snake body, head, eyes and pattern while keeping the survivor opaque', () => {
    const duel = new SnakeDuel({
      width: 5,
      height: 5,
      initialLength: 2,
      seed: 7,
      initialFood: { x: 2, y: 4 },
      initialPlayer1: [cell(3, 2), cell(2, 2)],
      initialPlayer2: [cell(1, 1), cell(0, 1)],
    });
    duel.start();
    const { runtime, api } = createRecordingRuntime();
    const scene = new SnakeDuelScene(duel, createCallbacks().callbacks);
    scene.attach(api);
    scene.requestFixedTicks(2);
    scene.update(1000, 16);

    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(true);

    const roundedFills = runtime.rounded.map((call) => call.style.fill);
    const circleFills = runtime.circle.map((call) => call.style.fill);

    // Player 1 died: its body, head overlay, stripe pattern and eyes are dimmed.
    expect(roundedFills).toContain(cssColor(0xd9f99d, DEAD_ALPHA));
    expect(roundedFills).toContain(cssColor(0xa3e635, DEAD_ALPHA));
    expect(roundedFills).toContain(cssColor(0x4d7c0f, 0.92 * DEAD_ALPHA));
    expect(roundedFills).toContain(cssColor(0xf7fee7, 0.62 * DEAD_ALPHA));
    expect(
      circleFills.filter((fill) => fill === cssColor(0x0a101d, DEAD_ALPHA)),
    ).toHaveLength(2);
    expect(roundedFills).not.toContain(P1_HEAD);
    expect(roundedFills).not.toContain(P1_BODY_START);

    // Player 2 survived and keeps its palette at full opacity.
    expect(roundedFills).toContain(P2_HEAD);
    expect(roundedFills).toContain(P2_BODY_START);
    expect(circleFills.filter((fill) => fill === EYE)).toHaveLength(2);
  });

  it('stops the fruit pulse when reduced motion is requested', () => {
    const foodRadii = (reduceMotion: boolean) => {
      const duel = new SnakeDuel({ seed: 7, initialFood: { x: 11, y: 10 } });
      const { runtime, api } = createRecordingRuntime();
      const scene = new SnakeDuelScene(
        duel,
        createCallbacks().callbacks,
        reduceMotion,
      );
      scene.attach(api);
      const measure = () => {
        const fills = runtime.circle
          .filter(
            (call) =>
              call.style.fill === FOOD_GLOW || call.style.fill === FOOD,
          )
          .map((call) => call.circle.radius);
        runtime.circle.length = 0;
        return fills;
      };
      scene.update(0, 16);
      const first = measure();
      scene.update((220 * Math.PI) / 2, 16);
      const second = measure();
      return { first, second };
    };

    const still = foodRadii(true);
    expect(still.first).toHaveLength(2);
    expect(still.second).toEqual(still.first);

    // The same two timestamps would visibly pulse without reduced motion.
    const animated = foodRadii(false);
    expect(animated.first).toHaveLength(2);
    expect(animated.second).not.toEqual(animated.first);
  });

  it('draws no fruit shapes when the shared board is full', () => {
    const duel = new SnakeDuel({
      width: 4,
      height: 4,
      initialLength: 2,
      seed: 3,
      initialFood: { x: 0, y: 0 },
      initialPlayer1: [
        cell(1, 0),
        cell(2, 0),
        cell(3, 0),
        cell(3, 1),
        cell(3, 2),
        cell(3, 3),
        cell(2, 3),
        cell(1, 3),
      ],
      initialPlayer2: [
        cell(2, 1),
        cell(2, 2),
        cell(1, 2),
        cell(1, 1),
        cell(0, 1),
        cell(0, 2),
        cell(0, 3),
      ],
    });
    duel.start();
    const { runtime, api } = createRecordingRuntime();
    const scene = new SnakeDuelScene(duel, createCallbacks().callbacks);
    scene.attach(api);
    scene.requestFixedTicks(1);
    scene.update(1000, 16);

    expect(duel.snapshot().food).toBeNull();
    expect(runtime.ellipse).toHaveLength(0);
    const circleFills = runtime.circle.map((call) => call.style.fill);
    expect(circleFills).not.toContain(FOOD_GLOW);
    expect(circleFills).not.toContain(FOOD);
    expect(circleFills).not.toContain(FOOD_HIGHLIGHT);
  });
});

describe('SnakeDuelScene input', () => {
  it('routes arrows to player 1 and WASD to player 2 and advances both snakes', () => {
    const duel = new SnakeDuel({ seed: 7 });
    duel.start();
    const initial = duel.snapshot();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeDuelScene(duel, callbacks);
    scene.attach(api);

    const arrowUp = keydown('ArrowUp');
    scene.keyDown(arrowUp);
    const keyW = keydown('KeyW');
    scene.keyDown(keyW);
    expect(arrowUp.defaultPrevented).toBe(true);
    expect(keyW.defaultPrevented).toBe(true);
    expect(spies.onDirection.mock.calls).toEqual([
      ['player1', 'up'],
      ['player2', 'up'],
    ]);

    scene.update(1000, 150);
    const afterUp = duel.snapshot();
    expect(afterUp.player1.direction).toBe('up');
    expect(afterUp.player2.direction).toBe('up');
    expect(afterUp.player1.snake[0]).toEqual({
      x: initial.player1.snake[0]!.x,
      y: initial.player1.snake[0]!.y - 1,
    });
    expect(afterUp.player2.snake[0]).toEqual({
      x: initial.player2.snake[0]!.x,
      y: initial.player2.snake[0]!.y - 1,
    });

    scene.keyDown(keydown('ArrowLeft'));
    scene.keyDown(keydown('KeyD'));
    scene.update(1032, 150);
    const afterSide = duel.snapshot();
    expect(afterSide.player1.direction).toBe('left');
    expect(afterSide.player2.direction).toBe('right');
    expect(spies.onStep).toHaveBeenCalledTimes(2);
    expect(spies.onStep).toHaveBeenLastCalledWith('moved');
  });

  it('notifies every mapped direction key with its owning player', () => {
    const duel = new SnakeDuel({ seed: 7 });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeDuelScene(duel, callbacks);
    scene.attach(api);

    const routing: Array<
      [string, 'player1' | 'player2', 'up' | 'down' | 'left' | 'right']
    > = [
      ['ArrowUp', 'player1', 'up'],
      ['ArrowDown', 'player1', 'down'],
      ['ArrowLeft', 'player1', 'left'],
      ['ArrowRight', 'player1', 'right'],
      ['KeyW', 'player2', 'up'],
      ['KeyA', 'player2', 'left'],
      ['KeyS', 'player2', 'down'],
      ['KeyD', 'player2', 'right'],
    ];
    for (const [code, player, direction] of routing) {
      const event = keydown(code);
      scene.keyDown(event);
      expect(event.defaultPrevented).toBe(true);
      expect(spies.onDirection).toHaveBeenLastCalledWith(player, direction);
    }
    expect(spies.onDirection).toHaveBeenCalledTimes(routing.length);
  });

  it('leaves 180-degree reversals to the duel rules and ignores unmapped or editable keys', () => {
    const duel = new SnakeDuel({ seed: 7 });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeDuelScene(duel, callbacks);
    scene.attach(api);

    // Player 1 starts facing right and player 2 facing left.
    scene.keyDown(keydown('ArrowLeft'));
    scene.keyDown(keydown('KeyD'));
    expect(spies.onDirection).toHaveBeenNthCalledWith(1, 'player1', 'left');
    expect(spies.onDirection).toHaveBeenNthCalledWith(2, 'player2', 'right');
    expect(duel.snapshot().player1.direction).toBe('right');
    expect(duel.snapshot().player2.direction).toBe('left');

    scene.update(1000, 150);
    const moved = duel.snapshot();
    expect(moved.player1.direction).toBe('right');
    expect(moved.player2.direction).toBe('left');
    expect(moved.player1.snake[0]).toEqual({ x: 6, y: 10 });
    expect(moved.player2.snake[0]).toEqual({ x: 13, y: 10 });

    const unmapped = keydown('KeyQ');
    scene.keyDown(unmapped);
    expect(unmapped.defaultPrevented).toBe(false);
    expect(spies.onDirection).toHaveBeenCalledTimes(2);

    const input = document.createElement('input');
    const editable = keydown('ArrowDown', {}, input);
    scene.keyDown(editable);
    expect(editable.defaultPrevented).toBe(false);
    expect(spies.onDirection).toHaveBeenCalledTimes(2);

    const quoted = keydown('ArrowDown');
    scene.keyDown(quoted);
    scene.keyDown(quoted);
    expect(spies.onDirection).toHaveBeenCalledTimes(3);
    expect(spies.onDirection).toHaveBeenLastCalledWith('player1', 'down');
  });

  it('toggles pause/resume with P and Escape and restarts with R', () => {
    const duel = new SnakeDuel({ seed: 7 });
    duel.start();
    const opening = duel.snapshot();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeDuelScene(duel, callbacks);
    scene.attach(api);

    const pause = keydown('KeyP');
    scene.keyDown(pause);
    expect(pause.defaultPrevented).toBe(true);
    expect(scene.paused).toBe(true);
    expect(spies.onPauseToggle).toHaveBeenCalledTimes(1);
    scene.update(1000, 150);
    expect(spies.onStep).not.toHaveBeenCalled();
    expect(duel.snapshot()).toEqual(opening);

    const escape = keydown('Escape');
    scene.keyDown(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(scene.paused).toBe(false);
    expect(spies.onPauseToggle).toHaveBeenCalledTimes(2);
    scene.update(1016, 150);
    expect(spies.onStep).toHaveBeenCalledTimes(1);
    expect(spies.onStep).toHaveBeenLastCalledWith('moved');

    // Key repeat must not toggle again or restart the round.
    scene.keyDown(keydown('KeyP', { repeat: true }));
    expect(spies.onPauseToggle).toHaveBeenCalledTimes(2);
    expect(scene.paused).toBe(false);
    scene.keyDown(keydown('KeyR', { repeat: true }));
    expect(spies.onRestart).not.toHaveBeenCalled();

    scene.keyDown(keydown('KeyP'));
    expect(scene.paused).toBe(true);
    const restart = keydown('KeyR');
    scene.keyDown(restart);
    expect(restart.defaultPrevented).toBe(true);
    expect(spies.onRestart).toHaveBeenCalledTimes(1);
    expect(scene.paused).toBe(false);

    // The view can also pause/resume explicitly through the scene seam.
    scene.setPaused(true);
    expect(scene.paused).toBe(true);
    scene.update(1032, 150);
    expect(spies.onStep).toHaveBeenCalledTimes(1);
    scene.setPaused(false);
    scene.update(1048, 150);
    expect(spies.onStep).toHaveBeenCalledTimes(2);
  });

  it('does not report a pause toggle when the duel is ready or over', () => {
    const readyDuel = new SnakeDuel({ seed: 7 });
    const readyRecording = createRecordingRuntime();
    const readyCallbacks = createCallbacks();
    const readyScene = new SnakeDuelScene(readyDuel, readyCallbacks.callbacks);
    readyScene.attach(readyRecording.api);

    const readyP = keydown('KeyP');
    readyScene.keyDown(readyP);
    const readyEscape = keydown('Escape');
    readyScene.keyDown(readyEscape);
    expect(readyP.defaultPrevented).toBe(true);
    expect(readyEscape.defaultPrevented).toBe(true);
    expect(readyScene.paused).toBe(false);
    expect(readyCallbacks.spies.onPauseToggle).not.toHaveBeenCalled();

    readyDuel.start();
    readyScene.keyDown(keydown('KeyP'));
    expect(readyScene.paused).toBe(true);
    expect(readyCallbacks.spies.onPauseToggle).toHaveBeenCalledTimes(1);
    readyScene.keyDown(keydown('Escape'));
    expect(readyScene.paused).toBe(false);
    expect(readyCallbacks.spies.onPauseToggle).toHaveBeenCalledTimes(2);

    const overDuel = new SnakeDuel({
      width: 5,
      height: 5,
      initialLength: 2,
      seed: 7,
      initialFood: { x: 2, y: 4 },
      initialPlayer1: [cell(3, 2), cell(2, 2)],
      initialPlayer2: [cell(1, 1), cell(0, 1)],
    });
    overDuel.start();
    expect(overDuel.step()).toBe('moved');
    expect(overDuel.step()).toBe('finished');
    expect(overDuel.currentStatus).toBe('over');
    const overCallbacks = createCallbacks();
    const overScene = new SnakeDuelScene(overDuel, overCallbacks.callbacks);

    const overP = keydown('KeyP');
    overScene.keyDown(overP);
    const overEscape = keydown('Escape');
    overScene.keyDown(overEscape);
    expect(overP.defaultPrevented).toBe(true);
    expect(overEscape.defaultPrevented).toBe(true);
    expect(overScene.paused).toBe(false);
    expect(overCallbacks.spies.onPauseToggle).not.toHaveBeenCalled();
  });

  it('clears paused state on R so the view can restart and step a fresh round', () => {
    const duel = new SnakeDuel({ seed: 7 });
    duel.start();
    const opening = duel.snapshot();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeDuelScene(
      duel,
      {
        ...callbacks,
        onRestart: () => {
          spies.onRestart();
          duel.reset(7);
          duel.start();
        },
      },
    );
    scene.attach(api);

    scene.update(1000, 150);
    expect(spies.onStep).toHaveBeenCalledTimes(1);
    scene.keyDown(keydown('KeyP'));
    expect(scene.paused).toBe(true);
    scene.keyDown(keydown('KeyR'));
    expect(spies.onRestart).toHaveBeenCalledTimes(1);
    expect(scene.paused).toBe(false);
    expect(duel.snapshot()).toEqual(opening);
    scene.update(2000, 150);
    expect(spies.onStep).toHaveBeenCalledTimes(2);
  });
});

describe('SnakeDuelScene wall clock and fixed ticks', () => {
  it('accumulates wall-clock deltas into whole ticks and caps a single frame', () => {
    const duel = new SnakeDuel({ seed: 7, initialFood: { x: 19, y: 0 } });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeDuelScene(duel, callbacks);
    scene.attach(api);

    scene.update(1000, 100);
    expect(spies.onStep).not.toHaveBeenCalled();
    scene.update(1016, 40);
    expect(spies.onStep).not.toHaveBeenCalled();
    scene.update(1032, 20);
    expect(spies.onStep).toHaveBeenCalledTimes(1);
    expect(spies.onStep).toHaveBeenLastCalledWith('moved');

    // A 1000 ms frame is capped at 250 ms, so it advances one 150 ms tick
    // instead of running several ticks at once.
    scene.update(1048, 1000);
    expect(spies.onStep).toHaveBeenCalledTimes(2);
    expect(duel.snapshot().player1.snake[0]?.x).toBe(7);
  });

  it('advances exactly the requested fixed ticks and reproduces a fixed seed', () => {
    const options = () => ({
      width: 30,
      height: 20,
      seed: 13,
      initialFood: { x: 8, y: 10 },
    });
    const duelA = new SnakeDuel(options());
    const duelB = new SnakeDuel(options());
    const reference = new SnakeDuel(options());
    duelA.start();
    duelB.start();
    reference.start();

    const expectedSteps: DuelStepResult[] = [];
    for (let index = 0; index < 5; index += 1) {
      expectedSteps.push(reference.step());
    }

    const recordingA = createRecordingRuntime();
    const recordingB = createRecordingRuntime();
    const callbacksA = createCallbacks();
    const callbacksB = createCallbacks();
    const sceneA = new SnakeDuelScene(duelA, callbacksA.callbacks);
    const sceneB = new SnakeDuelScene(duelB, callbacksB.callbacks);
    sceneA.attach(recordingA.api);
    sceneB.attach(recordingB.api);

    sceneA.requestFixedTicks(5);
    sceneB.requestFixedTicks(5);
    sceneA.update(500, 16);
    sceneB.update(500, 16);

    expect(duelA.snapshot()).toEqual(reference.snapshot());
    expect(duelB.snapshot()).toEqual(reference.snapshot());
    expect(sceneA.snapshot()).toEqual(sceneB.snapshot());
    expect(callbacksA.spies.onStep.mock.calls.map((call) => call[0])).toEqual(
      expectedSteps,
    );
    expect(callbacksB.spies.onStep.mock.calls.map((call) => call[0])).toEqual(
      expectedSteps,
    );
    expect(callbacksA.spies.onFixedTicks).toHaveBeenCalledTimes(1);
    expect(callbacksA.spies.onFixedTicks).toHaveBeenCalledWith(5);
    expect(recordingA.runtime).toEqual(recordingB.runtime);

    // The fixed-tick capture freezes until a fresh round resets the scene.
    const frozenSteps = callbacksA.spies.onStep.mock.calls.length;
    sceneA.update(516, 150);
    expect(callbacksA.spies.onStep).toHaveBeenCalledTimes(frozenSteps);
    expect(duelA.snapshot()).toEqual(reference.snapshot());

    sceneA.resetRunState();
    sceneA.update(1032, 150);
    expect(callbacksA.spies.onStep).toHaveBeenCalledTimes(frozenSteps + 1);
  });
});

describe('SnakeDuelScene lifecycle and snapshot', () => {
  it('redraws on resize, notifies ready once and stops everything after destroy', () => {
    const duel = new SnakeDuel({ seed: 7 });
    const { runtime, api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new SnakeDuelScene(duel, callbacks);
    scene.attach(api);
    scene.update(0, 16);

    const clearsBeforeResize = runtime.clear.length;
    runtime.rounded.length = 0;
    scene.resize({ width: 320, height: 640 });
    expect(runtime.clear.length).toBe(clearsBeforeResize + 1);
    // 320x640: size 320, pad 20, board 280, offsetX 0, offsetY 160.
    expect(runtime.rounded[0]).toMatchObject({
      rect: { x: 10, y: 170, width: 300, height: 300 },
    });

    expect(spies.onReady).not.toHaveBeenCalled();
    scene.notifyReady();
    scene.notifyReady();
    expect(spies.onReady).toHaveBeenCalledTimes(1);

    scene.destroy();
    scene.destroy();
    const clearsAfterDestroy = runtime.clear.length;
    scene.update(16, 16);
    scene.resize({ width: 100, height: 100 });
    scene.keyDown(keydown('KeyR'));
    scene.notifyReady();

    expect(runtime.clear.length).toBe(clearsAfterDestroy);
    expect(spies.onRestart).not.toHaveBeenCalled();
    expect(spies.onReady).toHaveBeenCalledTimes(1);
    expect(scene.snapshot()).toBeNull();
  });

  it('exposes a defensive read-only snapshot of the duel', () => {
    const duel = new SnakeDuel({ seed: 7 });
    const scene = new SnakeDuelScene(duel, createCallbacks().callbacks);

    const snapshot = scene.snapshot();
    expect(snapshot).toEqual(duel.snapshot());
    if (!snapshot) {
      throw new Error('a live scene must expose its duel snapshot');
    }

    const mutable = snapshot as unknown as {
      status: string;
      player1: { snake: Array<{ x: number; y: number }>; score: number };
    };
    mutable.status = 'over';
    mutable.player1.snake.push({ x: 0, y: 0 });
    mutable.player1.score = 999;

    expect(scene.snapshot()).toEqual(duel.snapshot());
    expect(duel.snapshot().status).toBe('ready');
    expect(duel.snapshot().player1.score).toBe(0);
  });

  it('keeps persistence, user-visible copy and network access out of the scene module', () => {
    expect(SOURCE).not.toMatch(/[\u4e00-\u9fff]/);
    for (const forbidden of [
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bsendBeacon\b/,
      /\bWebSocket\b/,
      /\bdrawText\s*\(/,
      /duel-view-copy/,
    ]) {
      expect(SOURCE).not.toMatch(forbidden);
    }
  });
});
