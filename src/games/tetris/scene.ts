import { directionFromCode, isEditableTarget } from '../../core/input';
import {
  INTERACTIVE_FOCUS_SELECTOR,
  NATIVE_ACTIVATION_CODES,
} from '../../share/keyboard-controls';
import {
  cssColor,
  type Canvas2DPoint,
  type Canvas2DRuntime,
  type Canvas2DSize,
} from '../../engine/canvas2d';
import type { Cell, StepResult, TetrisEngine, TetrisSnapshot } from './engine';
import { TETROMINO_COLORS } from './palette';

export type TetrisAction =
  | 'left'
  | 'right'
  | 'rotate'
  | 'softDrop'
  | 'hardDrop'
  | 'primary'
  | 'pause'
  | 'restart';

export interface TetrisSceneCallbacks {
  /** A keyboard action the DOM shell should apply to the shared engine. */
  onAction(action: TetrisAction): void;
  /** Fired after every gravity or soft-drop tick so the HUD can follow. */
  onStep(result: StepResult): void;
  onReady?(): void;
}

/**
 * Accumulated tick clocks owned by the scene, persisted alongside the engine
 * snapshot so a resumed round orders its next gravity or soft-drop tick at the
 * same moment as the uninterrupted round.
 */
export interface TetrisSceneTimingSnapshot {
  readonly gravityClock: number;
  readonly softDropClock: number;
}

/**
 * Validate untrusted persisted timing data, returning a defensive copy or
 * `null` when either clock is missing, negative, non-finite or not a number.
 */
export function validateTetrisSceneTimingSnapshot(
  value: unknown,
): TetrisSceneTimingSnapshot | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const gravityClock = candidate.gravityClock;
  const softDropClock = candidate.softDropClock;
  if (
    typeof gravityClock !== 'number' ||
    !Number.isFinite(gravityClock) ||
    gravityClock < 0 ||
    typeof softDropClock !== 'number' ||
    !Number.isFinite(softDropClock) ||
    softDropClock < 0
  ) {
    return null;
  }
  return { gravityClock, softDropClock };
}

interface BoardMetrics {
  readonly width: number;
  readonly height: number;
  readonly cell: number;
  readonly boardWidth: number;
  readonly boardHeight: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

interface ShakeOffset {
  readonly x: number;
  readonly y: number;
}

const SOFT_DROP_MS = 45;
const MAX_FRAME_DELTA = 250;
const SHAKE_MS = 180;
const SHAKE_INTENSITY = 0.006;
const CLEARED_FLASH_MS = 180;
/** Canvas 2D full-board flash used by a line clear (34, 211, 238). */
const CLEAR_FLASH_MS = 140;
const CLEAR_FLASH_COLOR = 0x22d3ee;
/** Canvas 2D full-board flash used by a hard drop clear (192, 132, 252). */
const HARD_DROP_FLASH_MS = 120;
const HARD_DROP_FLASH_COLOR = 0xc084fc;
const COLORS = {
  canvas: 0x04070e,
  frame: 0x0b1526,
  board: 0x0a1322,
  grid: 0x17243a,
  border: 0x263a58,
  highlight: 0xffffff,
  gameOver: 0xf87171,
} as const;

/**
 * Canvas 2D presentation layer for Tetris. The rules stay in TetrisEngine;
 * this scene draws a snapshot through the shared Canvas 2D runtime and
 * translates shared keyboard input into engine actions owned by the DOM shell.
 *
 * The scene only draws through the shared Canvas 2D runtime. The view creates
 * the runtime, forwards its update / resize / keyboard / pointer / ready
 * callbacks and hands the scene the drawing surface through `attach`.
 */
export class TetrisScene {
  private readonly engine: TetrisEngine;
  private readonly callbacks: TetrisSceneCallbacks;
  private readonly reduceMotion: boolean;
  /**
   * Keep native events tracked so a single press never rotates or restarts
   * twice if the runtime or a test dispatches the same event object again.
   */
  private readonly handledKeyEvents = new WeakSet<KeyboardEvent>();

  private runtime: Canvas2DRuntime | null = null;
  private size: Canvas2DSize = { width: 0, height: 0 };
  private gravityClock = 0;
  private softDropClock = 0;
  private softDropHeld = false;
  private gamepadSoftDropHeld = false;
  private readyFired = false;
  private disposed = false;
  private now = 0;
  private clearedFlashUntil = 0;
  private flashUntil = 0;
  private flashStartedAt = 0;
  private flashDuration = 0;
  private flashColor: number = COLORS.highlight;
  private shakeUntil = 0;

  constructor(engine: TetrisEngine, callbacks: TetrisSceneCallbacks, reduceMotion = false) {
    this.engine = engine;
    this.callbacks = callbacks;
    this.reduceMotion = reduceMotion;
  }

  /** Attach the drawing surface and listen for window blur while mounted. */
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
    window.addEventListener('blur', this.handleWindowBlur);
    this.draw(this.engine.state, this.now);
  }

  /** Called by the view after the runtime painted its first real frame. */
  notifyReady(): void {
    if (this.readyFired || this.disposed) {
      return;
    }
    this.readyFired = true;
    this.callbacks.onReady?.();
  }

  /** Reset transient presentation state at the start of a new round. */
  resetRunState(): void {
    this.gravityClock = 0;
    this.softDropClock = 0;
    this.softDropHeld = false;
    this.gamepadSoftDropHeld = false;
    this.clearedFlashUntil = 0;
  }

  /**
   * Hold or release the gamepad soft drop. Keyboard and gamepad holds are
   * independent: releasing one source keeps accelerated fall running while the
   * other is still held, so the two inputs coexist without preempting.
   */
  setGamepadSoftDrop(held: boolean): void {
    if (this.disposed) {
      return;
    }
    this.gamepadSoftDropHeld = held;
    if (!held && !this.softDropHeld) {
      this.softDropClock = 0;
    }
  }

  /**
   * Readable timing snapshot for persisting a round. The clocks are outside
   * the engine, so the view saves them alongside the engine snapshot.
   */
  getTimingSnapshot(): TetrisSceneTimingSnapshot {
    return {
      gravityClock: this.gravityClock,
      softDropClock: this.softDropClock,
    };
  }

  /**
   * Restore clocks previously read from {@link getTimingSnapshot}. A fresh
   * scene starts from zero; restoring the accumulated time lets the resumed
   * round cross its next gravity or soft-drop threshold on the same frame as
   * the uninterrupted round. Key hold state is not part of the snapshot.
   */
  restoreTimingSnapshot(snapshot: unknown): void {
    const normalized = validateTetrisSceneTimingSnapshot(snapshot);
    if (!normalized) {
      throw new Error('Invalid Tetris scene timing snapshot.');
    }
    this.gravityClock = normalized.gravityClock;
    this.softDropClock = normalized.softDropClock;
  }

  /** A short, motion-safe flash for satisfying line clears and hard drops. */
  flashClear(): void {
    if (this.reduceMotion || this.disposed) {
      return;
    }
    this.startFlash(HARD_DROP_FLASH_MS, HARD_DROP_FLASH_COLOR, this.now);
  }

  update(time: number, delta: number): void {
    if (this.disposed) {
      return;
    }
    this.now = time;
    const frameDelta = Math.min(delta, MAX_FRAME_DELTA);

    const softDropHeld = this.softDropHeld || this.gamepadSoftDropHeld;
    if (this.engine.currentStatus === 'running') {
      if (softDropHeld) {
        this.softDropClock += frameDelta;
        let guard = 0;
        while (
          softDropHeld &&
          this.engine.currentStatus === 'running' &&
          this.softDropClock >= SOFT_DROP_MS &&
          guard < 8
        ) {
          this.softDropClock -= SOFT_DROP_MS;
          guard += 1;
          if (this.engine.softDrop()) {
            this.callbacks.onStep('moved');
          } else {
            // The piece is resting on the stack; let the gravity tick lock it
            // instead of waiting for the next slower gravity interval.
            const result = this.engine.step();
            this.callbacks.onStep(result);
            this.handleFeedback(result, time);
          }
        }
      } else {
        this.softDropClock = 0;
      }

      this.gravityClock += frameDelta;
      let guard = 0;
      while (this.engine.currentStatus === 'running' && guard < 8) {
        const interval = this.engine.state.gravityMs;
        if (this.gravityClock < interval) {
          break;
        }
        this.gravityClock -= interval;
        guard += 1;
        const result = this.engine.step();
        this.callbacks.onStep(result);
        this.handleFeedback(result, time);
      }
    } else {
      this.gravityClock = 0;
      this.softDropClock = 0;
    }

    this.draw(this.engine.state, time);
  }

  resize(size: Canvas2DSize): void {
    if (this.disposed) {
      return;
    }
    this.size = {
      width: Math.max(1, size.width),
      height: Math.max(1, size.height),
    };
    this.draw(this.engine.state, this.now);
  }

  keyDown(event: KeyboardEvent): void {
    if (this.disposed) {
      return;
    }
    if (this.handledKeyEvents.has(event)) {
      return;
    }
    this.handledKeyEvents.add(event);

    // Never steal browser or OS shortcuts (Ctrl/Cmd/Alt + key).
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    const target = event.target;
    if (isEditableTarget(target)) {
      return;
    }

    // Space/Enter keep their native activation on every interactive control,
    // including touch buttons and custom role=button elements. Other keys keep
    // their game meaning even while such a control owns focus.
    if (
      target instanceof Element &&
      target.closest(INTERACTIVE_FOCUS_SELECTOR) !== null &&
      (NATIVE_ACTIVATION_CODES as readonly string[]).includes(event.code)
    ) {
      return;
    }

    const direction = directionFromCode(event.code);
    if (direction) {
      event.preventDefault();
      if (direction === 'down') {
        // Accelerated fall is driven by the scene's update loop while held;
        // still fire once immediately so a tap always moves one cell.
        this.softDropHeld = true;
        if (!event.repeat) {
          this.callbacks.onAction('softDrop');
        }
        return;
      }
      if (direction === 'up') {
        if (!event.repeat) {
          this.callbacks.onAction('rotate');
        }
        return;
      }
      // Left/right keep moving on the browser's key-repeat events.
      this.callbacks.onAction(direction);
      return;
    }

    switch (event.code) {
      case 'Space':
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onAction('hardDrop');
        }
        break;
      case 'Enter':
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onAction('primary');
        }
        break;
      case 'KeyP':
      case 'Escape':
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onAction('pause');
        }
        break;
      case 'KeyR':
        event.preventDefault();
        if (!event.repeat) {
          this.callbacks.onAction('restart');
        }
        break;
      default:
        break;
    }
  }

  keyUp(event: KeyboardEvent): void {
    if (this.disposed) {
      return;
    }
    if (directionFromCode(event.code) === 'down') {
      this.softDropHeld = false;
      if (!this.gamepadSoftDropHeld) {
        this.softDropClock = 0;
      }
    }
  }

  // Tetris uses the DOM touch buttons for pointer input; the runtime
  // callbacks still forward here so the scene keeps the shared contract.
  pointerDown(_point: Canvas2DPoint): void {
    // Pointer input is intentionally handled by the DOM controls.
  }

  pointerMove(_point: Canvas2DPoint, _event: PointerEvent): void {
    // Pointer input is intentionally handled by the DOM controls.
  }

  pointerUp(_point: Canvas2DPoint): void {
    // Pointer input is intentionally handled by the DOM controls.
  }

  pointerLeave(_point: Canvas2DPoint): void {
    // Pointer input is intentionally handled by the DOM controls.
  }

  destroy(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.softDropHeld = false;
    this.gamepadSoftDropHeld = false;
    this.softDropClock = 0;
    window.removeEventListener('blur', this.handleWindowBlur);
    this.runtime = null;
  }

  private readonly handleWindowBlur = (): void => {
    this.softDropHeld = false;
    this.gamepadSoftDropHeld = false;
    this.softDropClock = 0;
  };

  private startFlash(duration: number, color: number, time: number): void {
    this.flashStartedAt = time;
    this.flashDuration = duration;
    this.flashUntil = time + duration;
    this.flashColor = color;
  }

  private handleFeedback(result: StepResult, time: number): void {
    if (result === 'cleared') {
      this.clearedFlashUntil = time + CLEARED_FLASH_MS;
      if (!this.reduceMotion) {
        this.startFlash(CLEAR_FLASH_MS, CLEAR_FLASH_COLOR, time);
      }
    } else if (result === 'gameover' && !this.reduceMotion) {
      this.shakeUntil = time + SHAKE_MS;
    }
  }

  private shakeOffset(time: number): ShakeOffset {
    if (this.reduceMotion || time >= this.shakeUntil) {
      return { x: 0, y: 0 };
    }
    return {
      x: (Math.random() * 2 - 1) * SHAKE_INTENSITY * this.size.width,
      y: (Math.random() * 2 - 1) * SHAKE_INTENSITY * this.size.height,
    };
  }

  private metrics(state: TetrisSnapshot): BoardMetrics {
    const width = this.size.width;
    const height = this.size.height;
    const padding = Math.max(8, Math.round(Math.min(width, height) * 0.035));
    const cell = Math.max(
      1,
      Math.min(
        (width - padding * 2) / state.width,
        (height - padding * 2) / state.height,
      ),
    );
    const boardWidth = cell * state.width;
    const boardHeight = cell * state.height;
    return {
      width,
      height,
      cell,
      boardWidth,
      boardHeight,
      offsetX: (width - boardWidth) / 2,
      offsetY: (height - boardHeight) / 2,
    };
  }

  private draw(state: TetrisSnapshot, time: number): void {
    const runtime = this.runtime;
    if (!runtime) {
      return;
    }
    const base = this.metrics(state);
    const shake = this.shakeOffset(time);
    const view: BoardMetrics = {
      ...base,
      offsetX: base.offsetX + shake.x,
      offsetY: base.offsetY + shake.y,
    };

    runtime.clear(cssColor(COLORS.canvas));

    const frameInset = Math.max(4, Math.round(view.cell * 0.32));
    const frameRadius = Math.min(18, view.cell * 0.7);
    const frameRect = {
      x: view.offsetX - frameInset,
      y: view.offsetY - frameInset,
      width: view.boardWidth + frameInset * 2,
      height: view.boardHeight + frameInset * 2,
    };
    runtime.drawRoundedRect(frameRect, frameRadius, { fill: cssColor(COLORS.frame) });
    runtime.drawRect(
      {
        x: view.offsetX,
        y: view.offsetY,
        width: view.boardWidth,
        height: view.boardHeight,
      },
      { fill: cssColor(COLORS.board) },
    );

    for (let column = 1; column < state.width; column += 1) {
      const x = view.offsetX + column * view.cell;
      runtime.drawLine(x, view.offsetY, x, view.offsetY + view.boardHeight, {
        stroke: cssColor(COLORS.grid, 0.7),
        lineWidth: 1,
      });
    }
    for (let row = 1; row < state.height; row += 1) {
      const y = view.offsetY + row * view.cell;
      runtime.drawLine(view.offsetX, y, view.offsetX + view.boardWidth, y, {
        stroke: cssColor(COLORS.grid, 0.7),
        lineWidth: 1,
      });
    }

    runtime.drawRoundedRect(frameRect, frameRadius, {
      stroke: cssColor(COLORS.border, 0.9),
      lineWidth: 1,
    });

    for (let row = 0; row < state.height; row += 1) {
      const boardRow = state.board[row];
      if (!boardRow) {
        continue;
      }
      for (let column = 0; column < state.width; column += 1) {
        const type = boardRow[column];
        if (!type) {
          continue;
        }
        this.drawBlock(runtime, view, column, row, TETROMINO_COLORS[type].core, 0.94);
      }
    }

    const active = state.active;
    if (active) {
      const ghost = this.ghostCells(state);
      for (const cell of ghost) {
        this.drawGhost(runtime, view, cell, TETROMINO_COLORS[active.type].core);
      }
      for (const cell of active.cells) {
        this.drawBlock(runtime, view, cell.x, cell.y, TETROMINO_COLORS[active.type].core, 1);
      }
    }

    if (time < this.clearedFlashUntil) {
      runtime.drawRect(
        {
          x: view.offsetX,
          y: view.offsetY,
          width: view.boardWidth,
          height: view.boardHeight,
        },
        { fill: cssColor(COLORS.highlight, 0.08) },
      );
    }

    if (state.status === 'gameover') {
      runtime.drawRect(
        {
          x: view.offsetX,
          y: view.offsetY,
          width: view.boardWidth,
          height: view.boardHeight,
        },
        { stroke: cssColor(COLORS.gameOver, 0.55), lineWidth: 2 },
      );
    }

    if (!this.reduceMotion && time < this.flashUntil && time >= this.flashStartedAt) {
      const elapsed = time - this.flashStartedAt;
      const alpha =
        this.flashDuration > 0
          ? Math.min(1, Math.max(0, 1 - elapsed / this.flashDuration))
          : 0;
      if (alpha > 0) {
        runtime.drawRect(
          { x: 0, y: 0, width: view.width, height: view.height },
          { fill: cssColor(this.flashColor, alpha) },
        );
      }
    }
  }

  private drawBlock(
    runtime: Canvas2DRuntime,
    view: BoardMetrics,
    column: number,
    row: number,
    color: number,
    alpha: number,
  ): void {
    const inset = Math.max(1, view.cell * 0.06);
    const x = view.offsetX + column * view.cell + inset;
    const y = view.offsetY + row * view.cell + inset;
    const size = Math.max(1, view.cell - inset * 2);
    const radius = Math.min(6, size * 0.22);
    runtime.drawRoundedRect({ x, y, width: size, height: size }, radius, {
      fill: cssColor(color, alpha),
    });
    runtime.drawRoundedRect({ x, y, width: size, height: size }, radius, {
      stroke: cssColor(COLORS.highlight, 0.16),
      lineWidth: 1,
    });
  }

  private drawGhost(
    runtime: Canvas2DRuntime,
    view: BoardMetrics,
    cell: Cell,
    color: number,
  ): void {
    const inset = Math.max(1, view.cell * 0.12);
    const x = view.offsetX + cell.x * view.cell + inset;
    const y = view.offsetY + cell.y * view.cell + inset;
    const size = Math.max(1, view.cell - inset * 2);
    const radius = Math.min(5, size * 0.2);
    runtime.drawRoundedRect({ x, y, width: size, height: size }, radius, {
      fill: cssColor(color, 0.07),
    });
    runtime.drawRoundedRect({ x, y, width: size, height: size }, radius, {
      stroke: cssColor(color, 0.4),
      lineWidth: 1.5,
    });
  }

  private ghostCells(state: TetrisSnapshot): Cell[] {
    const active = state.active;
    if (!active) {
      return [];
    }
    const occupied = new Set<string>();
    state.board.forEach((row, y) => {
      row.forEach((cell, x) => {
        if (cell) {
          occupied.add(`${x},${y}`);
        }
      });
    });

    let drop = 0;
    search: while (drop < state.height) {
      const next = active.cells.map((cell) => ({
        x: cell.x,
        y: cell.y + drop + 1,
      }));
      for (const cell of next) {
        if (
          cell.y >= state.height ||
          cell.x < 0 ||
          cell.x >= state.width ||
          occupied.has(`${cell.x},${cell.y}`)
        ) {
          break search;
        }
      }
      drop += 1;
    }

    return active.cells.map((cell) => ({
      x: cell.x,
      y: cell.y + drop,
    }));
  }
}
