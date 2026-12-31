// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cssColor, type Canvas2DRuntime } from '../../engine/canvas2d';
import {
  FIXED_STEP_MS,
  type BreakoutEngine,
  type BreakoutSnapshot,
  type BreakoutUpdate,
} from './engine';
import { BREAKOUT_COLORS, BRICK_COLORS } from './palette';
import { BreakoutScene, type BreakoutSceneCallbacks } from './scene';

/**
 * The scene runs against a minimal Canvas 2D runtime replacement: it records
 * drawing, pause and teardown calls so jsdom needs no real canvas. The runtime
 * itself is covered by engine/canvas2d.test.ts and the view test; here the
 * handoff from the runtime callbacks into the scene is the unit under test.
 */
interface FakeRuntime {
  readonly width: number;
  readonly height: number;
  readonly time: { readonly now: number };
  readonly clear: Mock;
  readonly drawRect: Mock;
  readonly drawRoundedRect: Mock;
  readonly drawCircle: Mock;
  readonly pause: Mock;
  readonly resume: Mock;
  readonly destroy: Mock;
}

interface FakeEngine {
  state: BreakoutSnapshot;
  currentStatus: BreakoutSnapshot['status'];
  readonly width: number;
  readonly height: number;
  readonly update: Mock;
  readonly setPaddleDirection: Mock;
  readonly movePaddleTo: Mock;
}

const SNAPSHOT: BreakoutSnapshot = {
  width: 480,
  height: 720,
  paddle: { x: 240, y: 680, width: 88, height: 12 },
  ball: { x: 240, y: 668, radius: 7, vx: 0, vy: 0, attached: true },
  bricks: [],
  score: 0,
  lives: 3,
  level: 1,
  ballSpeed: 340,
  status: 'ready',
};

function zeroUpdate(): BreakoutUpdate {
  return {
    destroyedBricks: [],
    scoreGained: 0,
    lifeLost: false,
    levelCleared: false,
    gameOver: false,
    paddleHit: false,
    status: 'running',
    steps: 0,
  };
}

function createRuntime(
  width = 480,
  height = 720,
  events: string[] = [],
): FakeRuntime {
  return {
    width,
    height,
    time: { now: 0 },
    clear: vi.fn(() => {
      events.push('draw');
    }),
    drawRect: vi.fn(),
    drawRoundedRect: vi.fn(),
    drawCircle: vi.fn(),
    pause: vi.fn(() => {
      events.push('pause');
    }),
    resume: vi.fn(),
    destroy: vi.fn(),
  };
}

function createEngine(overrides: Partial<BreakoutSnapshot> = {}): FakeEngine {
  return {
    state: { ...SNAPSHOT, ...overrides },
    currentStatus: 'ready',
    width: SNAPSHOT.width,
    height: SNAPSHOT.height,
    update: vi.fn(() => zeroUpdate()),
    setPaddleDirection: vi.fn(),
    movePaddleTo: vi.fn(),
  };
}

interface Harness {
  readonly scene: BreakoutScene;
  readonly engine: FakeEngine;
  readonly runtime: FakeRuntime;
  readonly callbacks: {
    readonly onStep: Mock;
    readonly onReady: Mock;
    readonly onFixedSteps: Mock;
    readonly onPrimaryAction: Mock;
    readonly onPauseToggle: Mock;
    readonly onRestart: Mock;
  };
}

function createScene(
  options: {
    engine?: FakeEngine;
    runtime?: FakeRuntime;
    reduceMotion?: boolean;
  } = {},
): Harness {
  const engine = options.engine ?? createEngine();
  const runtime = options.runtime ?? createRuntime();
  const callbacks: Harness['callbacks'] = {
    onStep: vi.fn(),
    onReady: vi.fn(),
    onFixedSteps: vi.fn(),
    onPrimaryAction: vi.fn(),
    onPauseToggle: vi.fn(),
    onRestart: vi.fn(),
  };
  const scene = new BreakoutScene(
    engine as unknown as BreakoutEngine,
    callbacks as BreakoutSceneCallbacks,
    options.reduceMotion ?? false,
  );
  return { scene, engine, runtime, callbacks };
}

function attach(harness: Harness): void {
  harness.scene.attach(harness.runtime as unknown as Canvas2DRuntime);
}

function keydown(code: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    code,
    key: code,
    bubbles: true,
    cancelable: true,
    ...init,
  });
}

function keyup(code: string): KeyboardEvent {
  return new KeyboardEvent('keyup', { code, key: code, bubbles: true, cancelable: true });
}

function pointer(
  type: string,
  init: Partial<PointerEventInit> & { readonly pointerId: number },
): PointerEvent {
  return new PointerEvent(type, {
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    bubbles: true,
    ...init,
  });
}

function courtRect(runtime: FakeRuntime): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} {
  const call = runtime.drawRoundedRect.mock.calls.find(
    (candidate) =>
      (candidate[2] as { fill?: string } | undefined)?.fill ===
      cssColor(BREAKOUT_COLORS.court, 1),
  );
  if (!call) {
    throw new Error('Expected the court rounded rectangle');
  }
  return call[0] as {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

function ballCenter(runtime: FakeRuntime): { readonly x: number; readonly y: number } {
  const call = runtime.drawCircle.mock.calls.find(
    (candidate) =>
      (candidate[1] as { fill?: string } | undefined)?.fill ===
      cssColor(BREAKOUT_COLORS.ball, 1),
  );
  if (!call) {
    throw new Error('Expected the ball circle');
  }
  const circle = call[0] as { readonly x: number; readonly y: number; readonly radius: number };
  return { x: circle.x, y: circle.y };
}

describe('BreakoutScene ready contract', () => {
  it('does not fire onReady until the runtime reports the first painted frame', () => {
    const harness = createScene();
    attach(harness);

    expect(harness.runtime.clear).toHaveBeenCalledWith(cssColor(BREAKOUT_COLORS.canvas, 1));
    expect(harness.callbacks.onReady).not.toHaveBeenCalled();

    // An update paints a frame but ready is owned by the runtime's onReady,
    // which only fires after the first painted frame completes.
    harness.scene.update(16, 16);
    expect(harness.callbacks.onReady).not.toHaveBeenCalled();

    harness.scene.notifyReady();
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);

    harness.scene.notifyReady();
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
  });

  it('does not fire onReady again when the scene is attached after ready', () => {
    const harness = createScene();
    attach(harness);
    harness.scene.notifyReady();
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);

    const replacement = createRuntime();
    harness.scene.attach(replacement as unknown as Canvas2DRuntime);
    expect(harness.callbacks.onReady).toHaveBeenCalledTimes(1);
    expect(replacement.clear).toHaveBeenCalledTimes(1);
  });

  it('drops a pending ready callback and cleanup work when destroyed before the first frame', () => {
    const harness = createScene();
    attach(harness);
    const drawsBeforeDestroy = harness.runtime.clear.mock.calls.length;
    const teardownCalls = harness.engine.setPaddleDirection.mock.calls.length;

    harness.scene.destroy();
    harness.scene.destroy();

    expect(harness.engine.setPaddleDirection.mock.calls.length - teardownCalls).toBe(1);
    harness.scene.notifyReady();
    expect(harness.callbacks.onReady).not.toHaveBeenCalled();
    harness.scene.update(16, 16);
    harness.scene.resize({ width: 200, height: 300 });
    const detachedRuntime = createRuntime();
    harness.scene.attach(detachedRuntime as unknown as Canvas2DRuntime);
    expect(detachedRuntime.clear).not.toHaveBeenCalled();
    expect(harness.runtime.clear).toHaveBeenCalledTimes(drawsBeforeDestroy);
    expect(harness.runtime.pause).not.toHaveBeenCalled();
  });
});

describe('BreakoutScene drawing', () => {
  it('draws the court, tiered bricks, paddle, ball and court edge with cssColor', () => {
    const bricks = BRICK_COLORS.map((_, colorTier) => ({
      id: colorTier + 1,
      row: 0,
      col: colorTier,
      x: 24 + colorTier * 44,
      y: 72,
      width: 40,
      height: 24,
      colorTier,
      points: 10,
    }));
    const engine = createEngine({
      bricks,
      paddle: { x: 240, y: 680, width: 96, height: 14 },
      ball: { x: 240, y: 668, radius: 8, vx: 0, vy: 0, attached: true },
    });
    const harness = createScene({ engine });
    attach(harness);

    const roundedFills = harness.runtime.drawRoundedRect.mock.calls.map(
      (call) => (call[2] as { fill?: string } | undefined)?.fill,
    );
    expect(roundedFills).toContain(cssColor(BREAKOUT_COLORS.court, 1));
    for (const color of BRICK_COLORS) {
      expect(roundedFills).toContain(cssColor(color, 1));
    }
    expect(roundedFills).toContain(cssColor(BREAKOUT_COLORS.paddle, 1));

    const circleFills = harness.runtime.drawCircle.mock.calls.map(
      (call) => (call[1] as { fill?: string } | undefined)?.fill,
    );
    expect(circleFills).toContain(cssColor(BREAKOUT_COLORS.ball, 1));

    const strokes = harness.runtime.drawRoundedRect.mock.calls.map(
      (call) => (call[2] as { stroke?: string } | undefined)?.stroke,
    );
    expect(strokes).toContain(cssColor(BREAKOUT_COLORS.courtEdge, 0.9));
    expect(harness.runtime.clear).toHaveBeenCalledWith(cssColor(BREAKOUT_COLORS.canvas, 1));
  });

  it('calls onStep with the result on a paddle hit and not on an inert update', () => {
    const harness = createScene();
    attach(harness);
    const baselineCourt = courtRect(harness.runtime);
    const baselineBall = ballCenter(harness.runtime);
    const hit = { ...zeroUpdate(), paddleHit: true };
    harness.runtime.drawRoundedRect.mockClear();
    harness.runtime.drawCircle.mockClear();
    harness.engine.update.mockImplementationOnce(() => hit);
    harness.scene.update(100, 16);

    expect(harness.callbacks.onStep).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.onStep).toHaveBeenCalledWith(hit);
    expect(harness.callbacks.onStep.mock.calls[0]?.[0]).toMatchObject({
      paddleHit: true,
    });
    // A paddle hit alone keeps the existing visual feedback untouched: neither
    // flash (drawRect) nor shake (court/ball offset) is triggered.
    expect(harness.runtime.drawRect).not.toHaveBeenCalled();
    expect(courtRect(harness.runtime)).toEqual(baselineCourt);
    expect(ballCenter(harness.runtime)).toEqual(baselineBall);

    harness.callbacks.onStep.mockClear();
    harness.engine.update.mockImplementationOnce(() => zeroUpdate());
    harness.scene.update(116, 16);
    expect(harness.callbacks.onStep).not.toHaveBeenCalled();
  });

  it('draws hit feedback unless reduce motion is requested', () => {
    const clearing = (): BreakoutUpdate => ({
      ...zeroUpdate(),
      levelCleared: true,
      status: 'levelclear',
    });
    const animated = createScene();
    animated.engine.update.mockImplementation(clearing);
    attach(animated);
    animated.scene.update(100, 16);
    expect(animated.runtime.drawRect).toHaveBeenCalledWith(
      expect.objectContaining({ x: 0, y: 0, width: 480, height: 720 }),
      expect.objectContaining({
        fill: expect.stringContaining('rgba(34, 211, 238,'),
      }),
    );

    const still = createScene({ reduceMotion: true });
    still.engine.update.mockImplementation(clearing);
    attach(still);
    still.scene.update(100, 16);
    expect(still.runtime.drawRect).not.toHaveBeenCalled();
  });

  it('shakes the court and ball on life lost or game over, then settles after 150ms', () => {
    const outcomes: readonly BreakoutUpdate[] = [
      { ...zeroUpdate(), lifeLost: true, status: 'ready' },
      { ...zeroUpdate(), gameOver: true, status: 'gameover' },
    ];
    for (const outcome of outcomes) {
      const harness = createScene();
      attach(harness);
      const baselineCourt = courtRect(harness.runtime);
      const baselineBall = ballCenter(harness.runtime);

      harness.runtime.drawRoundedRect.mockClear();
      harness.runtime.drawCircle.mockClear();
      harness.engine.update.mockImplementationOnce(() => outcome);
      harness.scene.update(100, 16);

      const shakenCourt = courtRect(harness.runtime);
      const shakenBall = ballCenter(harness.runtime);
      const offsetX = shakenCourt.x - baselineCourt.x;
      const offsetY = shakenCourt.y - baselineCourt.y;
      expect(Math.hypot(offsetX, offsetY)).toBeGreaterThan(0);
      expect(shakenBall.x - baselineBall.x).toBeCloseTo(offsetX);
      expect(shakenBall.y - baselineBall.y).toBeCloseTo(offsetY);

      harness.runtime.drawRoundedRect.mockClear();
      harness.runtime.drawCircle.mockClear();
      harness.engine.update.mockImplementationOnce(() => zeroUpdate());
      harness.scene.update(250, 16);

      expect(courtRect(harness.runtime)).toEqual(baselineCourt);
      expect(ballCenter(harness.runtime)).toEqual(baselineBall);
    }
  });

  it('suppresses the shake feedback when reduce motion is requested', () => {
    const harness = createScene({ reduceMotion: true });
    attach(harness);
    const baselineCourt = courtRect(harness.runtime);
    const baselineBall = ballCenter(harness.runtime);

    harness.runtime.drawRoundedRect.mockClear();
    harness.runtime.drawCircle.mockClear();
    harness.engine.update.mockImplementationOnce(() => ({
      ...zeroUpdate(),
      lifeLost: true,
      status: 'ready',
    }));
    harness.scene.update(100, 16);

    expect(courtRect(harness.runtime)).toEqual(baselineCourt);
    expect(ballCenter(harness.runtime)).toEqual(baselineBall);
  });

  it('redraws on resize after the runtime updates the canvas size', () => {
    const harness = createScene();
    attach(harness);
    const draws = harness.runtime.clear.mock.calls.length;
    harness.scene.resize({ width: 320, height: 480 });
    expect(harness.runtime.clear.mock.calls.length).toBe(draws + 1);
  });
});

describe('BreakoutScene fixed-step capture seam', () => {
  it('draws the final frame, pauses the runtime, then emits the capture marker', () => {
    const events: string[] = [];
    const runtime = createRuntime(480, 720, events);
    const harness = createScene({ runtime });
    harness.callbacks.onFixedSteps.mockImplementation((steps: number) => {
      events.push(`marker:${steps}`);
    });
    attach(harness);
    events.length = 0;
    harness.engine.update.mockClear();

    harness.scene.requestFixedSteps(3.9);
    harness.scene.update(100, 16);

    expect(harness.engine.update.mock.calls).toEqual([
      [FIXED_STEP_MS],
      [FIXED_STEP_MS],
      [FIXED_STEP_MS],
    ]);
    expect(runtime.pause).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.onFixedSteps).toHaveBeenCalledWith(3);
    expect(events).toEqual(['draw', 'pause', 'marker:3']);

    // The next update resumes normal wall-clock advancement and leaves the
    // loop running (the runtime resumes it explicitly through the view).
    events.length = 0;
    harness.engine.update.mockClear();
    harness.scene.update(116, 16);
    expect(harness.engine.update).toHaveBeenCalledWith(16);
    expect(events).toEqual(['draw']);
    expect(runtime.pause).toHaveBeenCalledTimes(1);
  });

  it('supports zero fixed steps and clamps negative requests', () => {
    for (const requested of [0, -4]) {
      const events: string[] = [];
      const runtime = createRuntime(480, 720, events);
      const harness = createScene({ runtime });
      attach(harness);
      events.length = 0;
      harness.engine.update.mockClear();

      harness.scene.requestFixedSteps(requested);
      harness.scene.update(0, 16);

      expect(harness.engine.update).not.toHaveBeenCalled();
      expect(harness.callbacks.onFixedSteps).toHaveBeenCalledWith(0);
      expect(events).toEqual(['draw', 'pause']);
    }
  });
});

describe('BreakoutScene input', () => {
  it('maps canvas pointer coordinates through the letterbox and ends the drag on pointer up', () => {
    const runtime = createRuntime(400, 300);
    const harness = createScene({ runtime });
    harness.engine.currentStatus = 'running';
    attach(harness);

    const down = pointer('pointerdown', { pointerId: 7 });
    harness.scene.pointerDown({ x: 200, y: 250 }, down);
    expect(harness.engine.movePaddleTo).toHaveBeenLastCalledWith(240);

    harness.scene.pointerMove({ x: 350, y: 250 }, pointer('pointermove', { pointerId: 7 }));
    expect(harness.engine.movePaddleTo).toHaveBeenLastCalledWith(480);

    harness.scene.pointerMove({ x: 120, y: 250 }, pointer('pointermove', { pointerId: 8 }));
    expect(harness.engine.movePaddleTo).toHaveBeenCalledTimes(2);

    harness.scene.pointerUp({ x: 0, y: 0 }, pointer('pointerup', { pointerId: 7 }));
    harness.scene.pointerMove({ x: 200, y: 250 }, pointer('pointermove', { pointerId: 7 }));
    expect(harness.engine.movePaddleTo).toHaveBeenCalledTimes(2);
  });

  it('ignores non-primary, secondary mouse and non-running pointer presses', () => {
    const harness = createScene();
    attach(harness);

    harness.scene.pointerDown(
      { x: 240, y: 200 },
      pointer('pointerdown', { pointerId: 1, isPrimary: false }),
    );
    harness.engine.currentStatus = 'running';
    harness.scene.pointerDown(
      { x: 240, y: 200 },
      pointer('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 2 }),
    );
    harness.engine.currentStatus = 'ready';
    harness.scene.pointerDown({ x: 240, y: 200 }, pointer('pointerdown', { pointerId: 1 }));

    expect(harness.engine.movePaddleTo).not.toHaveBeenCalled();
  });

  it('moves the paddle with the keyboard and routes view actions', () => {
    const harness = createScene();
    attach(harness);

    const left = keydown('ArrowLeft');
    harness.scene.keyDown(left);
    expect(left.defaultPrevented).toBe(true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    harness.scene.keyDown(keydown('ArrowRight'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
    harness.scene.keyUp(keyup('ArrowLeft'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(1);
    harness.scene.keyUp(keyup('ArrowRight'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);

    const space = keydown('Space');
    harness.scene.keyDown(space);
    expect(space.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(1);
    harness.scene.keyDown(keydown('Space', { repeat: true }));
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(1);

    harness.scene.keyDown(keydown('KeyR'));
    expect(harness.callbacks.onRestart).toHaveBeenCalledTimes(1);
    const repeatedRestart = keydown('KeyR', { repeat: true });
    harness.scene.keyDown(repeatedRestart);
    expect(repeatedRestart.defaultPrevented).toBe(true);
    expect(harness.callbacks.onRestart).toHaveBeenCalledTimes(1);

    // A focused control keeps its native Space / Enter activation.
    const button = document.createElement('button');
    document.body.append(button);
    const onButton = keydown('Space');
    button.dispatchEvent(onButton);
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(1);
    expect(onButton.defaultPrevented).toBe(false);
    button.remove();
  });

  it('releasePointer drops an active drag so later moves do not steer the paddle', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    harness.scene.pointerDown(
      { x: 240, y: 200 },
      pointer('pointerdown', { pointerId: 9 }),
    );
    expect(harness.engine.movePaddleTo).toHaveBeenCalledTimes(1);

    harness.scene.releasePointer();
    harness.scene.pointerMove(
      { x: 320, y: 200 },
      pointer('pointermove', { pointerId: 9 }),
    );
    expect(harness.engine.movePaddleTo).toHaveBeenCalledTimes(1);
  });

  it('clears held keys and drag state when input is released', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    harness.scene.keyDown(keydown('ArrowLeft'));
    harness.scene.pointerDown({ x: 240, y: 200 }, pointer('pointerdown', { pointerId: 3 }));
    harness.scene.releaseInput();

    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
    harness.scene.keyDown(keydown('ArrowRight'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(1);
    harness.scene.pointerMove({ x: 300, y: 200 }, pointer('pointermove', { pointerId: 3 }));
    expect(harness.engine.movePaddleTo).toHaveBeenCalledTimes(1);
  });

  it('releases held input when destroyed and ignores later key presses', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    harness.scene.keyDown(keydown('ArrowLeft'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    harness.scene.destroy();
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);

    harness.scene.keyDown(keydown('ArrowRight'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
  });

  it('moves the paddle with independent keyboard and gamepad holds', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    harness.scene.setGamepadDirection('left', true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    harness.scene.setGamepadDirection('right', true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);

    harness.scene.setGamepadDirection('left', false);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(1);

    // A keyboard hold keeps moving the paddle after the gamepad releases.
    harness.scene.keyDown(keydown('ArrowLeft'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
    harness.scene.setGamepadDirection('right', false);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);
    harness.scene.keyUp(keyup('ArrowLeft'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
  });

  it('drops gamepad holds on pause and releaseInput without clearing a resumed press', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    harness.scene.setGamepadDirection('left', true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    harness.scene.setPaused(true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
    harness.scene.setGamepadDirection('right', true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);

    harness.scene.setPaused(false);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
    harness.scene.setGamepadDirection('right', true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(1);

    harness.scene.releaseInput();
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
    harness.scene.setGamepadDirection('left', true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);
  });
});

afterEach(() => {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  document.body.replaceChildren();
});

describe('BreakoutScene keyboard contract', () => {
  function dispatchTo(
    harness: Harness,
    target: EventTarget,
    event: KeyboardEvent,
  ): KeyboardEvent {
    const listener = (current: Event): void => {
      harness.scene.keyDown(current as KeyboardEvent);
    };
    target.addEventListener('keydown', listener, { once: true });
    target.dispatchEvent(event);
    return event;
  }

  it('routes KeyP, Escape and legacy letter-key events to the pause toggle only while running', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    const pause = keydown('KeyP');
    harness.scene.keyDown(pause);
    expect(pause.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(1);

    const repeated = keydown('KeyP', { repeat: true });
    harness.scene.keyDown(repeated);
    expect(repeated.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(1);

    const escape = keydown('Escape');
    harness.scene.keyDown(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(2);

    const legacy = new KeyboardEvent('keydown', {
      key: 'p',
      bubbles: true,
      cancelable: true,
    });
    harness.scene.keyDown(legacy);
    expect(legacy.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(3);

    harness.engine.currentStatus = 'ready';
    const readyPause = keydown('KeyP');
    harness.scene.keyDown(readyPause);
    expect(readyPause.defaultPrevented).toBe(false);
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(3);
  });

  it('ignores editable targets and modifier-key shortcuts without preventing them', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.append(input, textarea, editable);

    for (const target of [input, textarea, editable]) {
      for (const code of ['ArrowLeft', 'Space', 'KeyP', 'KeyR']) {
        const event = dispatchTo(harness, target, keydown(code));
        expect(event.defaultPrevented, code).toBe(false);
      }
    }
    expect(harness.engine.setPaddleDirection).not.toHaveBeenCalled();
    expect(harness.callbacks.onPrimaryAction).not.toHaveBeenCalled();
    expect(harness.callbacks.onPauseToggle).not.toHaveBeenCalled();
    expect(harness.callbacks.onRestart).not.toHaveBeenCalled();

    // A focused field also owns events dispatched at the document or window.
    input.focus();
    const whileTyping = dispatchTo(harness, document.body, keydown('KeyP'));
    expect(whileTyping.defaultPrevented).toBe(false);
    expect(harness.callbacks.onPauseToggle).not.toHaveBeenCalled();
    input.blur();

    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const move = keydown('ArrowLeft', init);
      harness.scene.keyDown(move);
      expect(move.defaultPrevented).toBe(false);
      const pause = keydown('KeyP', init);
      harness.scene.keyDown(pause);
      expect(pause.defaultPrevented).toBe(false);
    }
    expect(harness.engine.setPaddleDirection).not.toHaveBeenCalled();
    expect(harness.callbacks.onPauseToggle).not.toHaveBeenCalled();
  });

  it('keeps the shared editable-target guard for textbox roles and contenteditable variants after merging main', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    const plain = document.createElement('div');
    plain.setAttribute('contenteditable', '');
    const plaintext = document.createElement('div');
    plaintext.setAttribute('contenteditable', 'plaintext-only');
    const upper = document.createElement('div');
    upper.setAttribute('contenteditable', 'TRUE');
    const textbox = document.createElement('div');
    textbox.setAttribute('role', 'textbox');
    const select = document.createElement('select');
    const option = document.createElement('option');
    option.textContent = 'hard';
    select.append(option);
    const nested = document.createElement('span');
    plaintext.append(nested);
    document.body.append(plain, plaintext, upper, textbox, select);

    for (const target of [plain, plaintext, upper, textbox, select, nested]) {
      for (const code of ['ArrowLeft', 'Space', 'KeyP', 'KeyR', 'Escape']) {
        const event = dispatchTo(harness, target, keydown(code));
        expect(event.defaultPrevented, `${code} on ${target.tagName}`).toBe(false);
      }
    }
    expect(harness.engine.setPaddleDirection).not.toHaveBeenCalled();
    expect(harness.callbacks.onPrimaryAction).not.toHaveBeenCalled();
    expect(harness.callbacks.onPauseToggle).not.toHaveBeenCalled();
    expect(harness.callbacks.onRestart).not.toHaveBeenCalled();

    // Ordinary game shortcuts still work after leaving the editable targets.
    const pause = keydown('KeyP');
    harness.scene.keyDown(pause);
    expect(pause.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(1);
  });

  it('keeps native Enter / Space activation on interactive controls while other keys stay game keys', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    const button = document.createElement('button');
    const link = document.createElement('a');
    link.href = '#/';
    const roleButton = document.createElement('div');
    roleButton.setAttribute('role', 'button');
    document.body.append(button, link, roleButton);

    for (const control of [button, link, roleButton]) {
      for (const code of ['Enter', 'Space']) {
        const event = dispatchTo(harness, control, keydown(code));
        expect(event.defaultPrevented, `${control.tagName}:${code}`).toBe(false);
      }
    }
    expect(harness.callbacks.onPrimaryAction).not.toHaveBeenCalled();

    // The focused control also wins when the event targets body/window.
    button.focus();
    for (const code of ['Enter', 'Space']) {
      const event = dispatchTo(harness, document.body, keydown(code));
      expect(event.defaultPrevented, code).toBe(false);
    }
    expect(harness.callbacks.onPrimaryAction).not.toHaveBeenCalled();

    // Other game shortcuts still work while a control owns focus.
    const left = dispatchTo(harness, button, keydown('ArrowLeft'));
    expect(left.defaultPrevented).toBe(true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    // A non-interactive Space / Enter still routes to the primary action.
    button.blur();
    const space = keydown('Space');
    harness.scene.keyDown(space);
    expect(space.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(1);
    const enter = keydown('Enter');
    harness.scene.keyDown(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(2);
    const repeatedEnter = keydown('Enter', { repeat: true });
    harness.scene.keyDown(repeatedEnter);
    expect(repeatedEnter.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(2);
  });

  it('blocks paddle input and drops held keys while paused while keeping shortcuts routed', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    harness.scene.keyDown(keydown('ArrowLeft'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    harness.scene.setPaused(true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);

    const right = keydown('ArrowRight');
    harness.scene.keyDown(right);
    expect(right.defaultPrevented).toBe(true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);

    harness.scene.keyDown(keydown('KeyP'));
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(1);
    harness.scene.keyDown(keydown('Escape'));
    expect(harness.callbacks.onPauseToggle).toHaveBeenCalledTimes(2);
    harness.scene.keyDown(keydown('Space'));
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(1);
    harness.scene.keyDown(keydown('KeyR'));
    expect(harness.callbacks.onRestart).toHaveBeenCalledTimes(1);

    harness.scene.setPaused(false);
    harness.scene.keyDown(keydown('ArrowRight'));
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(1);
  });

  it('freezes simulation, drawing and pointer dragging while paused', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);
    harness.scene.update(100, 16);
    harness.engine.update.mockClear();
    harness.runtime.clear.mockClear();
    harness.engine.movePaddleTo.mockClear();

    harness.scene.setPaused(true);
    harness.scene.update(116, 16);
    expect(harness.engine.update).not.toHaveBeenCalled();
    expect(harness.runtime.clear).not.toHaveBeenCalled();

    harness.scene.pointerDown(
      { x: 240, y: 200 },
      pointer('pointerdown', { pointerId: 11 }),
    );
    expect(harness.engine.movePaddleTo).not.toHaveBeenCalled();

    // Simulate an active pointer id surviving into the paused state so the
    // pointerMove guard itself is exercised, not only releaseInput().
    (harness.scene as unknown as { dragPointerId: number | null }).dragPointerId = 11;
    harness.scene.pointerMove(
      { x: 320, y: 200 },
      pointer('pointermove', { pointerId: 11 }),
    );
    expect(harness.engine.movePaddleTo).not.toHaveBeenCalled();

    // The same pointer moves again only once the scene is unpaused.
    harness.scene.setPaused(false);
    harness.scene.pointerMove(
      { x: 320, y: 200 },
      pointer('pointermove', { pointerId: 11 }),
    );
    expect(harness.engine.movePaddleTo).toHaveBeenCalledTimes(1);
  });

  it('normalizes legacy events without code for Space and direction keys', () => {
    const harness = createScene();
    harness.engine.currentStatus = 'running';
    attach(harness);

    const space = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    harness.scene.keyDown(space);
    expect(space.defaultPrevented).toBe(true);
    expect(harness.callbacks.onPrimaryAction).toHaveBeenCalledTimes(1);

    const left = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      bubbles: true,
      cancelable: true,
    });
    harness.scene.keyDown(left);
    expect(left.defaultPrevented).toBe(true);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    const up = keydown('ArrowUp');
    harness.scene.keyDown(up);
    expect(up.defaultPrevented).toBe(false);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(-1);

    const leftUp = new KeyboardEvent('keyup', {
      key: 'ArrowLeft',
      bubbles: true,
      cancelable: true,
    });
    harness.scene.keyUp(leftUp);
    expect(harness.engine.setPaddleDirection).toHaveBeenLastCalledWith(0);
  });
});
