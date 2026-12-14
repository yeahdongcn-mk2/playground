import {
  cssColor,
  type Canvas2DPoint,
  type Canvas2DRuntime,
  type Canvas2DSize,
} from '../../engine/canvas2d';
import { BOARD_SIZE, type Game2048Snapshot } from './engine';
import { COLORS, FALLBACK_TILE, TILE_STYLES } from './palette';

const FONT_FAMILY = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

export interface Game2048SceneCallbacks {
  onReady?(): void;
}

interface BoardMetrics {
  readonly cell: number;
  readonly board: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

/**
 * Canvas 2D presentation layer for 2048. Rules and scoring live in the pure
 * engine; this scene only draws the latest snapshot through the shared
 * `Canvas2DRuntime` primitives. There is no animation loop work, so most draws
 * happen on demand after a move or a resize.
 *
 * The scene is engine-agnostic: the view creates the runtime, forwards its
 * update / resize / input / ready callbacks and hands the scene the drawing
 * surface through `attach`. Input is accepted on the contract surface, but the
 * view owns the window keyboard and stage swipe listeners, so these hooks do
 * nothing for 2048.
 */
export class Game2048Scene {
  private readonly callbacks: Game2048SceneCallbacks;
  private runtime: Canvas2DRuntime | null = null;
  private size: Canvas2DSize = { width: 0, height: 0 };
  private snapshot: Game2048Snapshot | null = null;
  private dirty = true;
  private painted = false;
  private readyFired = false;
  private destroyed = false;

  constructor(callbacks: Game2048SceneCallbacks = {}) {
    this.callbacks = callbacks;
  }

  /** Attach the drawing surface and paint the current snapshot if ready. */
  attach(runtime: Canvas2DRuntime): void {
    if (this.destroyed) {
      return;
    }
    this.runtime = runtime;
    if (this.size.width <= 0 || this.size.height <= 0) {
      this.size = { width: runtime.width, height: runtime.height };
    }
    this.dirty = true;
    this.draw();
  }

  /** Called by the runtime on every animation frame. */
  update(_time: number, _delta: number): void {
    if (this.destroyed) {
      return;
    }
    if (this.dirty) {
      this.draw();
    }
  }

  /** Called by the runtime after the initial sizing and every resize. */
  resize(size: Canvas2DSize): void {
    if (this.destroyed) {
      return;
    }
    this.size = { width: size.width, height: size.height };
    this.dirty = true;
    this.draw();
  }

  keyDown(_event: KeyboardEvent): void {}

  keyUp(_event: KeyboardEvent): void {}

  pointerDown(_point: Canvas2DPoint, _event: PointerEvent): void {}

  pointerMove(_point: Canvas2DPoint, _event: PointerEvent): void {}

  pointerUp(_point: Canvas2DPoint, _event: PointerEvent): void {}

  pointerLeave(_point: Canvas2DPoint, _event: PointerEvent): void {}

  /**
   * Called by the view when the runtime painted its first frame. Fires the
   * compatible `onReady` callback once, and only after this scene has painted.
   */
  notifyReady(): void {
    if (this.readyFired || this.destroyed || !this.painted) {
      return;
    }
    this.readyFired = true;
    this.callbacks.onReady?.();
  }

  /** Draw a new engine snapshot immediately. */
  render(snapshot: Game2048Snapshot): void {
    if (this.destroyed) {
      return;
    }
    this.snapshot = snapshot;
    this.dirty = true;
    this.draw();
  }

  /** Release scene state. The view owns destroying the runtime. */
  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.runtime = null;
    this.snapshot = null;
    this.dirty = false;
  }

  private metrics(): BoardMetrics {
    const width = this.size.width;
    const height = this.size.height;
    const padding = Math.max(10, Math.round(Math.min(width, height) * 0.055));
    const board = Math.max(1, Math.min(width, height) - padding * 2);
    return {
      cell: board / BOARD_SIZE,
      board,
      offsetX: (width - board) / 2,
      offsetY: (height - board) / 2,
    };
  }

  private draw(): void {
    const runtime = this.runtime;
    if (!runtime || this.destroyed) {
      return;
    }
    this.dirty = false;

    const view = this.metrics();
    runtime.clear(cssColor(COLORS.canvas));
    this.painted = true;

    const frameInset = Math.max(5, Math.round(view.cell * 0.16));
    const radius = Math.min(18, view.cell * 0.18);
    const frameRect = {
      x: view.offsetX - frameInset,
      y: view.offsetY - frameInset,
      width: view.board + frameInset * 2,
      height: view.board + frameInset * 2,
    };
    const frameRadius = radius + frameInset * 0.4;
    runtime.drawRoundedRect(frameRect, frameRadius, {
      fill: cssColor(COLORS.frame),
    });
    runtime.drawRoundedRect(
      {
        x: view.offsetX,
        y: view.offsetY,
        width: view.board,
        height: view.board,
      },
      radius,
      { fill: cssColor(COLORS.board) },
    );

    const gap = Math.max(2, view.cell * 0.08);
    const tileSize = Math.max(1, view.cell - gap);
    const tileRadius = Math.min(10, tileSize * 0.16);
    const state = this.snapshot;

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const x = view.offsetX + col * view.cell + gap / 2;
        const y = view.offsetY + row * view.cell + gap / 2;
        const tile = { x, y, width: tileSize, height: tileSize };
        const value = state?.board[row]?.[col] ?? null;

        if (value === null) {
          runtime.drawRoundedRect(tile, tileRadius, {
            fill: cssColor(COLORS.empty),
          });
          continue;
        }

        const style = TILE_STYLES[value] ?? FALLBACK_TILE;
        runtime.drawRoundedRect(tile, tileRadius, {
          fill: cssColor(style.fill),
        });
        runtime.drawRoundedRect(tile, tileRadius, {
          stroke: cssColor(COLORS.highlight, 0.14),
          lineWidth: 1,
        });

        const digits = String(value).length;
        const fontSize = Math.max(
          10,
          Math.round(tileSize * (digits >= 4 ? 0.26 : digits === 3 ? 0.3 : 0.36)),
        );
        runtime.drawText(
          String(value),
          x + tileSize / 2,
          y + tileSize / 2,
          {
            color: cssColor(style.text),
            font: `bold ${fontSize}px ${FONT_FAMILY}`,
            align: 'center',
            baseline: 'middle',
          },
        );
      }
    }

    runtime.drawRoundedRect(frameRect, frameRadius, {
      stroke: cssColor(COLORS.border, 0.9),
      lineWidth: 1,
    });
  }
}
