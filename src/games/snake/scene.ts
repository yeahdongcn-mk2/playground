import {
  cssColor,
  type Canvas2DPoint,
  type Canvas2DRuntime,
  type Canvas2DSize,
} from '../../engine/canvas2d';
import { directionFromCode, isEditableTarget } from '../../core/input';
import {
  INTERACTIVE_FOCUS_SELECTOR,
  shouldPreserveNativeActivation,
} from '../../share/keyboard-controls';
import type { Direction, SnakeEngine, SnakeSnapshot, StepResult } from './engine';
import { advanceFixedTicks } from './fixed-ticks';
import {
  drawSnakeBoard,
  drawSnakeFood,
  drawSnakeHead,
  lerpColor,
  snakeBoardMetrics,
  type SnakeBoardMetrics,
} from './render';

const COLORS = {
  canvas: 0x070b14,
  board: 0x0b1526,
  grid: 0x16263f,
  border: 0x263a58,
  head: 0xd9f99d,
  bodyStart: 0xa3e635,
  bodyEnd: 0x4d7c0f,
  eye: 0x0a101d,
  food: 0xfb7185,
  foodGlow: 0xfb7185,
  leaf: 0x4ade80,
  flash: 0xa3e635,
} as const;

const DEATH_FLASH_MS = 220;
const SHAKE_MS = 160;
const WIN_FLASH_MS = 240;
const SWIPE_THRESHOLD = 24;

export interface SnakeSceneCallbacks {
  onStep(result: StepResult): void;
  onDirection(direction: Direction): void;
  onPrimaryAction(): void;
  onPauseToggle(): void;
  onRestart(): void;
  onReady?(): void;
  /** Fired after a debug fixed-tick capture sequence has been advanced. */
  onFixedTicks?(ticks: number): void;
}

/**
 * Scene-owned timing that travels with an engine snapshot so a remounted scene
 * continues the same tick cadence.
 */
export interface SnakeSceneTiming {
  /** Milliseconds accumulated toward the next simulation tick. */
  readonly accumulator: number;
}

interface ShakeOffset {
  readonly x: number;
  readonly y: number;
}

/**
 * Canvas 2D presentation layer for Snake. It owns drawing and keyboard /
 * pointer input only; every rule lives in SnakeEngine so the game stays
 * testable without a browser.
 *
 * The view creates the Canvas 2D runtime and forwards its update / resize /
 * input / ready callbacks, so all geometry is derived from the current
 * container size on every draw instead of a fixed logical size.
 */
export class SnakeScene {
  private readonly engine: SnakeEngine;
  private readonly callbacks: SnakeSceneCallbacks;
  private readonly reduceMotion: boolean;
  /**
   * Remember native key events so a view that forwards the same event object
   * twice (or a test driving the seam directly) cannot replay one turn.
   */
  private handledKeyEvents = new WeakSet<KeyboardEvent>();

  private runtime: Canvas2DRuntime | null = null;
  private size: Canvas2DSize = { width: 0, height: 0 };
  private pointerOrigin: Canvas2DPoint | null = null;

  private accumulator = 0;
  private deathFlashUntil = 0;
  private shakeUntil = 0;
  private winFlashUntil = 0;
  private readyNotified = false;
  private fixedTicks: number | null = null;
  private frozen = false;
  private disposed = false;
  private lastTime = 0;

  constructor(engine: SnakeEngine, callbacks: SnakeSceneCallbacks, reduceMotion = false) {
    this.engine = engine;
    this.callbacks = callbacks;
    this.reduceMotion = reduceMotion;
  }

  /** Attach the drawing surface the view created. */
  attach(runtime: Canvas2DRuntime): void {
    if (this.disposed) {
      return;
    }
    this.runtime = runtime;
    if (this.size.width === 0 || this.size.height === 0) {
      this.size = {
        width: Math.max(1, runtime.width),
        height: Math.max(1, runtime.height),
      };
    }
  }

  /** Clear transient run state when a fresh round starts. */
  resetRunState(): void {
    this.accumulator = 0;
    this.deathFlashUntil = 0;
    this.shakeUntil = 0;
    this.winFlashUntil = 0;
    this.frozen = false;
    this.pointerOrigin = null;
  }

  /** Read the elapsed tick timing to persist alongside the engine snapshot. */
  readTiming(): SnakeSceneTiming {
    return { accumulator: this.accumulator };
  }

  /**
   * Restore timing saved by `readTiming()` into a fresh scene. Invalid values
   * are rejected instead of poisoning the tick accumulator.
   */
  restoreTiming(timing: unknown): void {
    if (typeof timing !== 'object' || timing === null || Array.isArray(timing)) {
      throw new Error('Snake scene timing must be an object.');
    }
    const accumulator = (timing as { accumulator?: unknown }).accumulator;
    if (
      typeof accumulator !== 'number' ||
      !Number.isFinite(accumulator) ||
      accumulator < 0
    ) {
      throw new Error('Snake scene timing accumulator must be a non-negative finite number.');
    }
    this.accumulator = accumulator;
  }

  /**
   * Debug/capture seam. The next update advances exactly `ticks` engine ticks
   * instead of the wall-clock `delta`, draws that final state and freezes the
   * run afterwards. The captured state therefore depends only on the engine
   * seed, the initial fruit and this tick count, not on frame timing. Normal
   * play never calls this.
   */
  requestFixedTicks(ticks: number): void {
    this.fixedTicks = Math.max(0, Math.floor(ticks));
  }

  update(time: number, delta: number): void {
    if (this.disposed || this.runtime === null) {
      return;
    }

    if (this.fixedTicks !== null) {
      const ticks = this.fixedTicks;
      this.fixedTicks = null;
      this.accumulator = 0;
      advanceFixedTicks(ticks, () => {
        if (this.engine.currentStatus !== 'running') {
          return false;
        }
        const result = this.engine.step();
        this.callbacks.onStep(result);
        this.handleFeedback(result, time);
        return this.engine.currentStatus === 'running';
      });
      this.lastTime = time;
      this.drawGame(this.engine.state, time);
      this.frozen = true;
      // Canvas 2D draws into a retained backing store, so the marker can fire
      // as soon as the final state has been painted. `frozen` keeps later
      // frames from ticking the engine or clearing the captured pixels.
      this.callbacks.onFixedTicks?.(ticks);
      return;
    }

    if (this.frozen) {
      return;
    }

    this.lastTime = time;
    const status = this.engine.currentStatus;

    if (status === 'running') {
      this.accumulator += Math.min(delta, 250);
      let guard = 0;
      while (this.engine.currentStatus === 'running' && guard < 8) {
        const state = this.engine.state;
        if (this.accumulator < state.stepMs) {
          break;
        }
        this.accumulator -= state.stepMs;
        const result = this.engine.step();
        this.callbacks.onStep(result);
        this.handleFeedback(result, time);
        guard += 1;
      }
    } else {
      this.accumulator = 0;
    }

    this.drawGame(this.engine.state, time);
  }

  /** Follow the container size and repaint the retained scene at the new geometry. */
  resize(size: Canvas2DSize): void {
    if (this.disposed) {
      return;
    }
    this.size = {
      width: Math.max(1, size.width),
      height: Math.max(1, size.height),
    };
    if (this.runtime !== null) {
      // Resizing the runtime resets the backing store, so repaint both layers
      // instead of only recalculating metrics.
      this.drawGame(this.engine.state, this.lastTime);
    }
  }

  keyDown(event: KeyboardEvent): void {
    if (this.disposed) {
      return;
    }
    if (this.handledKeyEvents.has(event)) {
      return;
    }
    this.handledKeyEvents.add(event);

    // Editable fields own every key. Any other interactive control keeps its
    // native Space/Enter activation instead of being swallowed by a game
    // shortcut; direction keys and the letter shortcuts still reach the game.
    // A focused D-pad direction button is the one exception: it still uses the
    // global Space/Enter action so the documented pause shortcut keeps working
    // after a tap.
    const target = event.target instanceof Element ? event.target : null;
    if (isEditableTarget(target)) {
      return;
    }
    const gameDirection = target?.closest('[data-direction]') ?? null;
    const focusControl =
      target?.closest(INTERACTIVE_FOCUS_SELECTOR) ?? null;
    if (focusControl !== null && gameDirection === null) {
      const contentEditable = focusControl.getAttribute('contenteditable');
      const preservesNativeActivation = shouldPreserveNativeActivation(
        {
          tagName: focusControl.tagName,
          href: focusControl.getAttribute('href'),
          role: focusControl.getAttribute('role'),
          isContentEditable:
            focusControl instanceof HTMLElement &&
            (focusControl.isContentEditable ||
              contentEditable === '' ||
              (contentEditable !== null &&
                (contentEditable.toLowerCase() === 'true' ||
                  contentEditable.toLowerCase() === 'plaintext-only'))),
        },
        event.code,
      );
      if (preservesNativeActivation) {
        return;
      }
    }

    const direction = directionFromCode(event.code);
    if (direction) {
      event.preventDefault();
      this.callbacks.onDirection(direction);
      return;
    }

    switch (event.code) {
      case 'Space':
      case 'Enter':
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onPrimaryAction();
        }
        break;
      case 'KeyP':
      case 'Escape':
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onPauseToggle();
        }
        break;
      case 'KeyR':
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onRestart();
        }
        break;
      default:
        break;
    }
  }

  /** Snake turns are discrete keydown actions; keyup carries no extra state. */
  keyUp(_event: KeyboardEvent): void {
    // Intentionally empty: the runtime still forwards keyup for the contract.
  }

  pointerDown(point: Canvas2DPoint, _event?: PointerEvent): void {
    if (this.disposed) {
      return;
    }
    this.pointerOrigin = { x: point.x, y: point.y };
  }

  pointerMove(_point: Canvas2DPoint, _event?: PointerEvent): void {
    // The swipe is resolved on pointerup, matching the original board gesture.
  }

  pointerUp(point: Canvas2DPoint, event?: PointerEvent): void {
    if (this.disposed) {
      return;
    }
    const origin = this.pointerOrigin;
    this.pointerOrigin = null;
    // The runtime reports a cancelled gesture (e.g. pointercancel) through
    // pointerUp; cancel must clear the swipe without steering the snake.
    if (origin === null || event?.type === 'pointercancel') {
      return;
    }
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) {
      return;
    }
    if (Math.abs(dx) > Math.abs(dy)) {
      this.callbacks.onDirection(dx > 0 ? 'right' : 'left');
    } else {
      this.callbacks.onDirection(dy > 0 ? 'down' : 'up');
    }
  }

  pointerLeave(_point?: Canvas2DPoint, _event?: PointerEvent): void {
    this.pointerOrigin = null;
  }

  /** Called by the view when the runtime painted its first frame. */
  notifyReady(): void {
    if (this.readyNotified || this.disposed) {
      return;
    }
    this.readyNotified = true;
    this.callbacks.onReady?.();
  }

  /** Release the drawing surface and pending input. Idempotent. */
  destroy(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.runtime = null;
    this.pointerOrigin = null;
    this.fixedTicks = null;
    this.handledKeyEvents = new WeakSet<KeyboardEvent>();
  }

  private handleFeedback(result: StepResult, time: number): void {
    if (result === 'died') {
      if (this.reduceMotion) {
        this.deathFlashUntil = 0;
        this.shakeUntil = 0;
      } else {
        this.deathFlashUntil = time + DEATH_FLASH_MS;
        this.shakeUntil = time + SHAKE_MS;
      }
    } else if (result === 'won' && !this.reduceMotion) {
      this.winFlashUntil = time + WIN_FLASH_MS;
    }
  }

  private shakeOffset(time: number): ShakeOffset {
    if (this.reduceMotion || time >= this.shakeUntil) {
      return { x: 0, y: 0 };
    }
    const remaining = Math.max(0, this.shakeUntil - time);
    const progress = remaining / SHAKE_MS;
    const amplitude =
      Math.max(2, Math.min(this.size.width, this.size.height) * 0.004) * progress;
    const elapsed = SHAKE_MS - remaining;
    return {
      x: Math.sin(elapsed * 0.12) * amplitude,
      y: Math.cos(elapsed * 0.16) * amplitude * 0.7,
    };
  }

  private metrics(state: SnakeSnapshot, shift: ShakeOffset): SnakeBoardMetrics {
    return snakeBoardMetrics(
      this.size.width,
      this.size.height,
      state,
      shift.x,
      shift.y,
    );
  }

  private drawBoard(
    runtime: Canvas2DRuntime,
    state: SnakeSnapshot,
    view: SnakeBoardMetrics,
  ): void {
    drawSnakeBoard(runtime, state, view, COLORS);
  }

  private drawGame(state: SnakeSnapshot, time: number): void {
    const runtime = this.runtime;
    if (!runtime) {
      return;
    }
    const view = this.metrics(state, this.shakeOffset(time));
    this.drawBoard(runtime, state, view);

    const dying = time < this.deathFlashUntil;
    drawSnakeFood(runtime, state, view, time, this.reduceMotion, COLORS);

    const segments = state.snake;
    const lastIndex = Math.max(1, segments.length - 1);
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      const segment = segments[index];
      if (!segment) {
        continue;
      }
      const t = index / lastIndex;
      const color = dying ? 0xf87171 : lerpColor(COLORS.bodyStart, COLORS.bodyEnd, t);
      const x = view.offsetX + view.pad + segment.x * view.cellW;
      const y = view.offsetY + view.pad + segment.y * view.cellH;
      const inset = Math.max(1.5, (index === 0 ? 2 : 3.2) * (view.cellW / 28));
      runtime.drawRoundedRect(
        {
          x: x + inset,
          y: y + inset,
          width: view.cellW - inset * 2,
          height: view.cellH - inset * 2,
        },
        Math.min(9, view.cellW * 0.3),
        { fill: cssColor(color, index === 0 ? 1 : 0.92) },
      );
    }

    const head = segments[0];
    if (head) {
      drawSnakeHead(runtime, head, state.direction, view, COLORS);
    }

    if (!this.reduceMotion && time < this.winFlashUntil) {
      const remaining = Math.max(0, this.winFlashUntil - time);
      const alpha = (remaining / WIN_FLASH_MS) * 0.45;
      runtime.drawRect(
        { x: 0, y: 0, width: this.size.width, height: this.size.height },
        { fill: cssColor(COLORS.flash, alpha) },
      );
    }
  }
}
