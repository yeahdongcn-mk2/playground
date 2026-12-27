import { directionFromCode, isEditableTarget } from '../../core/input';
import { cssColor } from '../../engine/canvas2d';
import {
  INTERACTIVE_FOCUS_SELECTOR,
  NATIVE_ACTIVATION_CODES,
} from '../../share/keyboard-controls';
import type {
  Canvas2DPoint,
  Canvas2DRuntime,
  Canvas2DSize,
} from '../../engine/canvas2d';
import type {
  BreakoutEngine,
  BreakoutSnapshot,
  BreakoutUpdate,
} from './engine';
import { advanceFixedSteps } from './fixed-steps';
import { courtMetrics, courtXFromPoint, type CourtMetrics } from './geometry';
import { BREAKOUT_COLORS as COLORS, BRICK_COLORS } from './palette';

export interface BreakoutSceneCallbacks {
  /** Fired after a simulation update that hit the paddle, changed score, lives or status. */
  onStep(result: BreakoutUpdate): void;
  onReady?(): void;
  /** Fired after a debug fixed-step capture sequence has been advanced. */
  onFixedSteps?(steps: number): void;
  /** View-level Space / Enter action when no control owns the key. */
  onPrimaryAction?(): void;
  /** View-level KeyP / Escape pause-toggle action. */
  onPauseToggle?(): void;
  /** View-level KeyR action. */
  onRestart?(): void;
}

/**
 * Normalize legacy events without `KeyboardEvent.code` so `code` stays
 * primary while key names map to the same shared contract codes. Single
 * letters become `Key<X>`, Space/Spacebar becomes `Space`, and names such as
 * `Enter` / `Escape` / arrows pass through unchanged.
 */
function keyboardCodeFor(event: KeyboardEvent): string {
  if (event.code) {
    return event.code;
  }
  if (event.key === ' ' || event.key === 'Spacebar') {
    return 'Space';
  }
  if (/^[a-z]$/i.test(event.key)) {
    return `Key${event.key.toUpperCase()}`;
  }
  return event.key;
}

/** Whether the event target or focused element is an interactive control. */
function isInteractiveKeyboardTarget(event: KeyboardEvent): boolean {
  const candidates: Array<EventTarget | null> = [
    event.target,
    document.activeElement,
  ];
  return candidates.some(
    (candidate) =>
      candidate instanceof Element &&
      candidate.closest(INTERACTIVE_FOCUS_SELECTOR) !== null,
  );
}

/** Whether typing belongs to a form field or editor rather than the game. */
function isEditableKeyboardTarget(event: KeyboardEvent): boolean {
  return (
    isEditableTarget(event.target) ||
    isEditableTarget(document.activeElement)
  );
}

const FEEDBACK_MS = 150;

/**
 * Canvas 2D presentation layer for Breakout. The rules, collisions and scoring
 * stay in BreakoutEngine; this scene drives the shared fixed-step simulation
 * from the runtime's update loop, owns input handling, and draws one immutable
 * snapshot per frame through the Canvas 2D runtime primitives.
 */
export class BreakoutScene {
  private readonly engine: BreakoutEngine;
  private readonly callbacks: BreakoutSceneCallbacks;
  private readonly reduceMotion: boolean;
  private readonly held = new Set<'left' | 'right'>();
  private readonly gamepadHeld = new Set<'left' | 'right'>();

  private runtime: Canvas2DRuntime | null = null;
  private size: Canvas2DSize = { width: 0, height: 0 };
  /** True only once the first painted frame has delivered the ready callback. */
  private readyFired = false;
  private stopped = false;
  /** View-level pause state, independent of the engine's own status. */
  private paused = false;
  private fixedSteps: number | null = null;
  private dragPointerId: number | null = null;
  private now = 0;
  private flashUntil = 0;
  private shakeUntil = 0;

  constructor(
    engine: BreakoutEngine,
    callbacks: BreakoutSceneCallbacks,
    reduceMotion = false,
  ) {
    this.engine = engine;
    this.callbacks = callbacks;
    this.reduceMotion = reduceMotion;
  }

  /** Attach the drawing surface and paint the initial snapshot. */
  attach(runtime: Canvas2DRuntime): void {
    if (this.stopped) {
      return;
    }
    this.runtime = runtime;
    if (this.size.width === 0 || this.size.height === 0) {
      this.size = { width: runtime.width, height: runtime.height };
    }
    this.now = runtime.time.now;
    this.draw(this.engine.state);
  }

  /** Called by the view once the runtime painted its first frame. */
  notifyReady(): void {
    if (this.stopped || this.readyFired) {
      return;
    }
    this.readyFired = true;
    this.callbacks.onReady?.();
  }

  /**
   * Debug/capture seam. The next update advances exactly `steps` fixed
   * simulation steps instead of the wall-clock `delta`, draws that final state
   * and pauses the runtime afterwards. The captured state therefore depends
   * only on the engine seed and this step count, not on frame timing. Normal
   * play never calls this.
   */
  requestFixedSteps(steps: number): void {
    this.fixedSteps = Math.max(0, Math.floor(steps));
  }

  update(time: number, delta: number): void {
    const runtime = this.runtime;
    if (this.stopped || runtime === null || this.paused) {
      return;
    }
    this.now = time;
    if (this.fixedSteps !== null) {
      const steps = this.fixedSteps;
      this.fixedSteps = null;
      advanceFixedSteps(steps, (fixedDelta) => this.advance(fixedDelta));
      this.draw(this.engine.state);
      runtime.pause();
      this.callbacks.onFixedSteps?.(steps);
      return;
    }
    this.advance(delta);
    this.draw(this.engine.state);
  }

  resize(size: Canvas2DSize): void {
    if (this.stopped) {
      return;
    }
    this.size = { width: size.width, height: size.height };
    if (this.runtime !== null) {
      this.draw(this.engine.state);
    }
  }

  /**
   * Track the view-level pause state. Pausing drops held direction keys and
   * pointer drags so the paddle cannot keep moving when the round resumes.
   */
  setPaused(paused: boolean): void {
    if (this.stopped) {
      return;
    }
    if (paused && !this.paused) {
      this.releaseInput();
    }
    this.paused = paused;
  }

  keyDown(event: KeyboardEvent): void {
    if (this.stopped) {
      return;
    }
    // Never steal browser or OS shortcuts (Ctrl/Cmd/Alt + key).
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (isEditableKeyboardTarget(event)) {
      return;
    }

    const code = keyboardCodeFor(event);
    const direction = directionFromCode(code);
    if (direction) {
      if (direction === 'left' || direction === 'right') {
        event.preventDefault();
        if (this.paused) {
          return;
        }
        this.held.add(direction);
        this.updatePaddleDirection();
      }
      return;
    }

    if (code === 'Space' || code === 'Enter') {
      // Let a focused interactive control keep its native keyboard activation.
      if (
        (NATIVE_ACTIVATION_CODES as readonly string[]).includes(code) &&
        isInteractiveKeyboardTarget(event)
      ) {
        return;
      }
      event.preventDefault();
      if (!event.repeat) {
        this.callbacks.onPrimaryAction?.();
      }
      return;
    }

    if (code === 'KeyP' || code === 'Escape') {
      if (this.engine.currentStatus === 'running') {
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onPauseToggle?.();
        }
      }
      return;
    }

    if (code === 'KeyR') {
      event.preventDefault();
      if (!event.repeat) {
        this.callbacks.onRestart?.();
      }
    }
  }

  keyUp(event: KeyboardEvent): void {
    if (this.stopped) {
      return;
    }
    const direction = directionFromCode(keyboardCodeFor(event));
    if (direction !== 'left' && direction !== 'right') {
      return;
    }
    this.held.delete(direction);
    this.updatePaddleDirection();
  }

  /**
   * Hold or release one paddle direction from the gamepad. Keyboard and
   * gamepad holds are independent: releasing one source keeps the paddle
   * moving while the other is still held, so neither preempts the other.
   */
  setGamepadDirection(direction: 'left' | 'right', held: boolean): void {
    if (this.stopped) {
      return;
    }
    if (held) {
      if (this.paused) {
        return;
      }
      this.gamepadHeld.add(direction);
    } else {
      this.gamepadHeld.delete(direction);
    }
    this.updatePaddleDirection();
  }

  pointerDown(point: Canvas2DPoint, event: PointerEvent): void {
    if (this.stopped) {
      return;
    }
    if (!event.isPrimary) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    // The overlay covers the court while waiting for a serve; only a running,
    // unpaused court accepts paddle drags.
    if (this.paused || this.engine.currentStatus !== 'running') {
      return;
    }
    this.dragPointerId = event.pointerId;
    this.movePaddleToPoint(point);
  }

  pointerMove(point: Canvas2DPoint, event: PointerEvent): void {
    if (this.stopped || this.dragPointerId !== event.pointerId) {
      return;
    }
    if (this.paused || this.engine.currentStatus !== 'running') {
      return;
    }
    this.movePaddleToPoint(point);
  }

  pointerUp(_point: Canvas2DPoint, event: PointerEvent): void {
    if (this.dragPointerId === event.pointerId) {
      this.dragPointerId = null;
    }
  }

  pointerLeave(_point: Canvas2DPoint, _event: PointerEvent): void {
    // Captured drags keep receiving pointermove / pointerup outside the
    // canvas, so leaving the canvas does not end a drag.
  }

  /** Drop the active drag when the court leaves the running state. */
  releasePointer(): void {
    this.dragPointerId = null;
  }

  /** Clear held keys, gamepad holds and pointer drag state on blur or hide. */
  releaseInput(): void {
    this.held.clear();
    this.gamepadHeld.clear();
    this.dragPointerId = null;
    this.engine.setPaddleDirection(0);
  }

  destroy(): void {
    if (this.stopped) {
      return;
    }
    this.releaseInput();
    this.stopped = true;
    this.runtime = null;
    this.fixedSteps = null;
    this.held.clear();
    this.gamepadHeld.clear();
    this.dragPointerId = null;
  }

  private updatePaddleDirection(): void {
    const left = this.held.has('left') || this.gamepadHeld.has('left');
    const right = this.held.has('right') || this.gamepadHeld.has('right');
    this.engine.setPaddleDirection(left === right ? 0 : left ? -1 : 1);
  }

  private movePaddleToPoint(point: Canvas2DPoint): void {
    if (this.size.width <= 0 || this.size.height <= 0) {
      return;
    }
    this.engine.movePaddleTo(
      courtXFromPoint(
        point.x,
        this.size.width,
        this.size.height,
        this.engine.width,
        this.engine.height,
      ),
    );
  }

  private advance(delta: number): void {
    const result = this.engine.update(delta);
    if (
      result.destroyedBricks.length > 0 ||
      result.lifeLost ||
      result.levelCleared ||
      result.gameOver ||
      result.paddleHit
    ) {
      this.handleFeedback(result);
      this.callbacks.onStep(result);
    }
  }

  private handleFeedback(result: BreakoutUpdate): void {
    if (this.reduceMotion) {
      return;
    }
    if (result.levelCleared) {
      this.flashUntil = this.now + FEEDBACK_MS;
    } else if (result.gameOver || result.lifeLost) {
      this.shakeUntil = this.now + FEEDBACK_MS;
    }
  }

  private metrics(state: BreakoutSnapshot): CourtMetrics {
    return courtMetrics(
      this.size.width,
      this.size.height,
      state.width,
      state.height,
    );
  }

  private draw(state: BreakoutSnapshot): void {
    const runtime = this.runtime;
    if (runtime === null || this.stopped) {
      return;
    }
    const view = this.metrics(state);
    const width = this.size.width;
    const height = this.size.height;
    const radius = Math.min(20, view.width * 0.04);

    let shakeX = 0;
    let shakeY = 0;
    if (!this.reduceMotion && this.now < this.shakeUntil) {
      const amplitude =
        Math.min(width, height) * 0.004 * ((this.shakeUntil - this.now) / FEEDBACK_MS);
      shakeX = Math.sin(this.now * 0.11) * amplitude;
      shakeY = Math.cos(this.now * 0.13) * amplitude;
    }
    const offsetX = view.offsetX + shakeX;
    const offsetY = view.offsetY + shakeY;

    runtime.clear(cssColor(COLORS.canvas, 1));
    runtime.drawRoundedRect(
      { x: offsetX, y: offsetY, width: view.width, height: view.height },
      radius,
      { fill: cssColor(COLORS.court, 1) },
    );

    // A soft top band makes the brick field read as the far wall of the court.
    runtime.drawRoundedRect(
      { x: offsetX, y: offsetY, width: view.width, height: view.height * 0.18 },
      radius,
      { fill: cssColor(COLORS.courtHighlight, 0.04) },
    );

    const scale = view.scale;
    for (const brick of state.bricks) {
      const x = offsetX + brick.x * scale;
      const y = offsetY + brick.y * scale;
      const brickWidth = brick.width * scale;
      const brickHeight = brick.height * scale;
      const brickRadius = Math.min(6, brickHeight * 0.24);
      const color = BRICK_COLORS[brick.colorTier] ?? BRICK_COLORS[0];

      runtime.drawRoundedRect(
        { x, y, width: brickWidth, height: brickHeight },
        brickRadius,
        { fill: cssColor(color, 1) },
      );
      runtime.drawRoundedRect(
        { x, y, width: brickWidth, height: brickHeight },
        brickRadius,
        { stroke: cssColor(COLORS.brickHighlight, 0.22), lineWidth: 1 },
      );
      runtime.drawRoundedRect(
        {
          x: x + brickWidth * 0.12,
          y: y + brickHeight * 0.16,
          width: brickWidth * 0.76,
          height: Math.max(1, brickHeight * 0.1),
        },
        brickRadius * 0.4,
        { fill: cssColor(COLORS.brickHighlight, 0.24) },
      );
    }

    const paddle = state.paddle;
    const paddleX = offsetX + (paddle.x - paddle.width / 2) * scale;
    const paddleY = offsetY + paddle.y * scale;
    const paddleWidth = paddle.width * scale;
    const paddleHeight = paddle.height * scale;
    const paddleRadius = paddleHeight / 2;

    runtime.drawRoundedRect(
      {
        x: paddleX - paddleHeight * 0.35,
        y: paddleY - paddleHeight * 0.35,
        width: paddleWidth + paddleHeight * 0.7,
        height: paddleHeight * 1.7,
      },
      paddleRadius,
      { fill: cssColor(COLORS.paddle, 0.16) },
    );
    runtime.drawRoundedRect(
      { x: paddleX, y: paddleY, width: paddleWidth, height: paddleHeight },
      paddleRadius,
      { fill: cssColor(COLORS.paddle, 1) },
    );
    runtime.drawRoundedRect(
      { x: paddleX, y: paddleY, width: paddleWidth, height: paddleHeight },
      paddleRadius,
      { stroke: cssColor(COLORS.paddleEdge, 0.9), lineWidth: 1 },
    );
    runtime.drawRoundedRect(
      {
        x: paddleX + paddleWidth * 0.08,
        y: paddleY + paddleHeight * 0.14,
        width: paddleWidth * 0.84,
        height: Math.max(1, paddleHeight * 0.22),
      },
      paddleRadius * 0.5,
      { fill: cssColor(COLORS.paddleHighlight, 0.55) },
    );

    const ball = state.ball;
    const ballX = offsetX + ball.x * scale;
    const ballY = offsetY + ball.y * scale;
    const ballRadius = ball.radius * scale;

    runtime.drawCircle(
      { x: ballX, y: ballY, radius: ballRadius * 2.1 },
      { fill: cssColor(COLORS.ballGlow, 0.18) },
    );
    runtime.drawCircle(
      { x: ballX, y: ballY, radius: ballRadius },
      { fill: cssColor(COLORS.ball, 1) },
    );
    runtime.drawCircle(
      {
        x: ballX + ballRadius * 0.2,
        y: ballY + ballRadius * 0.2,
        radius: ballRadius * 0.45,
      },
      { fill: cssColor(COLORS.ballGlow, 0.65) },
    );

    runtime.drawRoundedRect(
      { x: offsetX, y: offsetY, width: view.width, height: view.height },
      radius,
      { stroke: cssColor(COLORS.courtEdge, 0.9), lineWidth: 2 },
    );

    if (!this.reduceMotion && this.now < this.flashUntil) {
      const alpha = Math.max(0, (this.flashUntil - this.now) / FEEDBACK_MS) * 0.35;
      runtime.drawRect({ x: 0, y: 0, width, height }, { fill: cssColor(0x22d3ee, alpha) });
    }
  }
}
