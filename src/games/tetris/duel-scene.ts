/**
 * Canvas 2D presentation and input layer for the two-player Tetris duel.
 *
 * The rules live in `TetrisDuel`; the scene only reads immutable snapshots,
 * draws two boards side by side through the shared Canvas 2D runtime, routes
 * mapped keys into duel actions and advances the duel with fixed simulation
 * ticks. It never touches persistent state, wall-clock time, the network or
 * DOM entry points. User-visible labels come from `duel-view-copy.ts`.
 */

import {
  cssColor,
  type Canvas2DRuntime,
  type Canvas2DShapeStyle,
  type Canvas2DSize,
} from '../../engine/canvas2d';
import {
  GARBAGE_CELL,
  DEFAULT_DUEL_TICK_MS,
  type DuelPlayer,
  type DuelPlayerSnapshot,
  type TetrisDuel,
  type TetrisDuelSnapshot,
} from './duel';
import { tetrominoCells, type TetrominoType } from './engine';
import { TETROMINO_COLORS } from './palette';
import {
  INTERACTIVE_FOCUS_SELECTOR,
  resolveDuelKeyAction,
  shouldIgnoreDuelKey,
  type DuelKeyAction,
  type FocusTargetDescriptor,
  type TetrisDuelSceneCallbacks,
  type TetrisDuelSnapshotSource,
} from './duel-view-contract';
import { DUEL_PLAYER_LABELS, duelResultLabel } from './duel-view-copy';

const MAX_FRAME_DELTA = 250;
const MAX_TICKS_PER_FRAME = 8;
const HEADER_CELL_ROWS = 2.4;

const COLORS = {
  canvas: 0x04070e,
  frame: 0x0b1526,
  board: 0x0a1322,
  grid: 0x17243a,
  border: 0x263a58,
  preview: 0x0f1c31,
  highlight: 0xffffff,
  text: 0xe2e8f0,
  stat: 0xcbd5e1,
  garbage: 0x64748b,
  garbagePattern: 0xf1f5f9,
  scrim: 0x020617,
  overlayMark: 0xf8fafc,
} as const;

const PLAYER_ACCENTS: Readonly<Record<DuelPlayer, number>> = Object.freeze({
  player1: 0x38bdf8,
  player2: 0xf472b6,
});

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface BoardMetrics {
  readonly header: Rect;
  readonly preview: Rect;
  readonly board: Rect;
  readonly cell: number;
}

interface SceneMetrics {
  readonly player1: BoardMetrics;
  readonly player2: BoardMetrics;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    deepFreeze(record[key]);
  }
  return Object.freeze(value);
}

function focusTargetFor(event: KeyboardEvent): FocusTargetDescriptor | null {
  const target = event.target;
  if (!(target instanceof Element)) {
    return null;
  }
  const control = target.closest(INTERACTIVE_FOCUS_SELECTOR) ?? target;
  const tagName = control.tagName;
  const href =
    tagName.toUpperCase() === 'A' && control.hasAttribute('href')
      ? control.getAttribute('href')
      : null;
  const role = control.getAttribute('role');
  let isContentEditable = false;
  if (control instanceof HTMLElement) {
    const attribute = control.getAttribute('contenteditable');
    isContentEditable =
      control.isContentEditable ||
      (attribute !== null && attribute.toLowerCase() !== 'false');
  }
  return { tagName, href, role, isContentEditable };
}

function fontFor(size: number, weight = 600): string {
  return `${weight} ${Math.max(1, size)}px ui-sans-serif, system-ui, sans-serif`;
}

function fill(color: string): Canvas2DShapeStyle {
  return { fill: color };
}

/**
 * Canvas 2D scene for one `TetrisDuel` round.
 *
 * The view creates the runtime and forwards update, resize, input and ready
 * callbacks. The scene paints both players' boards, labels, scores, lines,
 * levels, next-piece previews and distinct garbage rows, and exposes a deeply
 * frozen read-only snapshot for the debug seam.
 */
export class TetrisDuelScene implements TetrisDuelSnapshotSource {
  private readonly duel: TetrisDuel;
  private readonly callbacks: TetrisDuelSceneCallbacks;
  private runtime: Canvas2DRuntime | null = null;
  private size: Canvas2DSize = { width: 0, height: 0 };
  private accumulator = 0;
  private readyNotified = false;
  private fixedTicks: number | null = null;
  private frozen = false;
  private disposed = false;
  private handledKeyEvents = new WeakSet<KeyboardEvent>();
  private handledKeyUpEvents = new WeakSet<KeyboardEvent>();
  /**
   * Soft-drop sources are tracked per player so a keyboard release cannot stop
   * a gamepad hold (and vice versa); the duel keeps accelerated fall running
   * while either source is held.
   */
  private readonly keyboardSoftDrop = new Set<DuelPlayer>();
  private readonly gamepadSoftDrop = new Set<DuelPlayer>();

  private readonly handleWindowBlur = (): void => {
    if (this.disposed) {
      return;
    }
    this.keyboardSoftDrop.clear();
    this.gamepadSoftDrop.clear();
    this.duel.setSoftDrop('player1', false);
    this.duel.setSoftDrop('player2', false);
  };

  constructor(
    duel: TetrisDuel,
    callbacks: TetrisDuelSceneCallbacks,
    _reduceMotion = false,
  ) {
    this.duel = duel;
    this.callbacks = callbacks;
  }

  /** Whether the duel is paused without changing its rules state. */
  get paused(): boolean {
    return this.duel.currentStatus === 'paused';
  }

  /** Pause or resume the duel; a ready or finished round is left alone. */
  setPaused(paused: boolean): void {
    if (this.disposed) {
      return;
    }
    if (paused) {
      this.duel.pause();
    } else {
      this.duel.resume();
    }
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
    window.addEventListener('blur', this.handleWindowBlur);
    this.draw(this.duel.snapshot());
  }

  /** Clear transient scene state when a fresh round starts. */
  resetRunState(): void {
    this.accumulator = 0;
    this.fixedTicks = null;
    this.frozen = false;
  }

  /** Begin a ready duel, leaving running and finished rounds untouched. */
  start(): void {
    if (this.disposed) {
      return;
    }
    this.duel.start();
  }

  /** Restart both openings and clear transient fixed-tick capture state. */
  restart(): void {
    if (this.disposed) {
      return;
    }
    this.resetRunState();
    this.duel.reset();
  }

  /**
   * Debug/capture seam. The next update advances exactly `ticks` fixed duel
   * ticks instead of the injected frame delta, paints the final state and
   * freezes the run afterwards. The result depends only on the duel state and
   * the tick count, never on frame timing.
   */
  requestFixedTicks(ticks: number): void {
    this.fixedTicks = Number.isFinite(ticks)
      ? Math.max(0, Math.floor(ticks))
      : 0;
  }

  /** Read-only, deeply frozen snapshot of the current duel, or null after teardown. */
  snapshot(): TetrisDuelSnapshot | null {
    if (this.disposed) {
      return null;
    }
    return deepFreeze(this.duel.snapshot());
  }

  update(_time: number, delta: number): void {
    if (this.disposed || this.runtime === null) {
      return;
    }

    if (this.fixedTicks !== null) {
      const ticks = this.fixedTicks;
      this.fixedTicks = null;
      this.accumulator = 0;
      for (let index = 0; index < ticks; index += 1) {
        if (this.duel.currentStatus !== 'running') {
          break;
        }
        const result = this.duel.step(DEFAULT_DUEL_TICK_MS);
        this.callbacks.onStep(result);
        if (result === 'finished') {
          break;
        }
      }
      this.draw(this.duel.snapshot());
      this.frozen = true;
      this.callbacks.onFixedTicks?.(ticks);
      return;
    }

    if (this.frozen) {
      return;
    }

    const status = this.duel.currentStatus;
    if (status === 'running') {
      const clampedDelta = Number.isFinite(delta)
        ? Math.min(Math.max(delta, 0), MAX_FRAME_DELTA)
        : 0;
      this.accumulator += clampedDelta;
      let guard = 0;
      while (
        this.duel.currentStatus === 'running' &&
        guard < MAX_TICKS_PER_FRAME
      ) {
        if (this.accumulator < DEFAULT_DUEL_TICK_MS) {
          break;
        }
        this.accumulator -= DEFAULT_DUEL_TICK_MS;
        const result = this.duel.step(DEFAULT_DUEL_TICK_MS);
        this.callbacks.onStep(result);
        guard += 1;
      }
      if (this.duel.currentStatus !== 'running') {
        this.accumulator = 0;
      }
    } else {
      this.accumulator = 0;
    }

    this.draw(this.duel.snapshot());
  }

  /** Follow the container size and repaint at the new geometry. */
  resize(size: Canvas2DSize): void {
    if (this.disposed) {
      return;
    }
    this.size = {
      width: Math.max(1, size.width),
      height: Math.max(1, size.height),
    };
    if (this.runtime !== null) {
      this.draw(this.duel.snapshot());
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

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    const action = resolveDuelKeyAction(event.code, 'press');
    if (action === null) {
      return;
    }
    if (shouldIgnoreDuelKey(focusTargetFor(event), event.code, 'press')) {
      return;
    }
    event.preventDefault();
    this.applyAction(action, event.repeat);
  }

  keyUp(event: KeyboardEvent): void {
    if (this.disposed) {
      return;
    }
    if (this.handledKeyUpEvents.has(event)) {
      return;
    }
    this.handledKeyUpEvents.add(event);

    const action = resolveDuelKeyAction(event.code, 'release');
    if (action === null) {
      return;
    }
    event.preventDefault();
    this.applyAction(action, false);
  }

  /**
   * Apply one logical gamepad action produced by the view from the shared
   * GamepadRuntime. Seat assignment and event mapping stay in the view; the
   * scene applies the same action paths as the keyboard, with an independent
   * soft-drop source and no synthesized keyboard or click event.
   */
  gamepadAction(action: DuelKeyAction): void {
    if (this.disposed) {
      return;
    }
    this.applyAction(action, false, 'gamepad');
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
    this.fixedTicks = null;
    this.keyboardSoftDrop.clear();
    this.gamepadSoftDrop.clear();
    window.removeEventListener('blur', this.handleWindowBlur);
    this.handledKeyEvents = new WeakSet<KeyboardEvent>();
    this.handledKeyUpEvents = new WeakSet<KeyboardEvent>();
  }

  private applyAction(
    action: DuelKeyAction,
    repeat: boolean,
    source: 'keyboard' | 'gamepad' = 'keyboard',
  ): void {
    switch (action.type) {
      case 'move':
        if (action.direction === 'left') {
          this.duel.moveLeft(action.player);
        } else {
          this.duel.moveRight(action.player);
        }
        this.callbacks.onAction(action);
        break;
      case 'rotate':
        if (repeat) {
          return;
        }
        this.duel.rotate(action.player);
        this.callbacks.onAction(action);
        break;
      case 'soft-drop': {
        if (repeat) {
          return;
        }
        const sourceSet =
          source === 'gamepad' ? this.gamepadSoftDrop : this.keyboardSoftDrop;
        if (action.phase === 'press') {
          sourceSet.add(action.player);
        } else {
          sourceSet.delete(action.player);
        }
        this.duel.setSoftDrop(
          action.player,
          this.keyboardSoftDrop.has(action.player) ||
            this.gamepadSoftDrop.has(action.player),
        );
        this.callbacks.onAction(action);
        break;
      }
      case 'hard-drop':
        if (repeat) {
          return;
        }
        this.duel.hardDrop(action.player);
        this.callbacks.onAction(action);
        break;
      case 'pause-toggle':
        if (repeat) {
          return;
        }
        this.duel.togglePause();
        this.callbacks.onAction(action);
        break;
      case 'restart':
        if (repeat) {
          return;
        }
        this.restart();
        this.callbacks.onAction(action);
        break;
    }
  }

  private metrics(state: TetrisDuelSnapshot): SceneMetrics {
    const width = Math.max(0, this.size.width);
    const height = Math.max(0, this.size.height);
    const pad = Math.min(
      Math.max(4, Math.round(Math.min(width, height) * 0.03)),
      width / 8,
      height / 8,
    );
    const gap = Math.min(
      Math.max(6, Math.round(width * 0.02)),
      width / 6,
    );
    const cols = Math.max(1, state.width);
    const rows = Math.max(1, state.height);
    const usableWidth = Math.max(0, width - pad * 2 - gap);
    const usableHeight = Math.max(0, height - pad * 2);
    const cell = Math.min(
      usableWidth / (cols * 2),
      usableHeight / (rows + HEADER_CELL_ROWS),
    );
    const boardWidth = cell * cols;
    const boardHeight = cell * rows;
    const headerHeight = cell * HEADER_CELL_ROWS;
    const contentWidth = boardWidth * 2 + gap;
    const startX = (width - contentWidth) / 2;
    const startY = (height - (boardHeight + headerHeight)) / 2;
    const boardTop = startY + headerHeight;
    const previewSize = Math.min(headerHeight * 0.78, boardWidth * 0.22);
    const inset = Math.min(cell * 0.15, boardWidth * 0.03);

    const build = (index: number): BoardMetrics => {
      const left = startX + index * (boardWidth + gap);
      const header = {
        x: left,
        y: startY,
        width: boardWidth,
        height: headerHeight,
      };
      const board = {
        x: left,
        y: boardTop,
        width: boardWidth,
        height: boardHeight,
      };
      const preview = {
        x: left + boardWidth - inset - previewSize,
        y: startY + (headerHeight - previewSize) / 2,
        width: previewSize,
        height: previewSize,
      };
      return { header, preview, board, cell };
    };

    return {
      player1: build(0),
      player2: build(1),
    };
  }

  private draw(state: TetrisDuelSnapshot): void {
    const runtime = this.runtime;
    if (!runtime) {
      return;
    }
    const metrics = this.metrics(state);
    runtime.clear(cssColor(COLORS.canvas));
    this.drawPlayer(
      runtime,
      state.player1,
      'player1',
      metrics.player1,
      state,
    );
    this.drawPlayer(
      runtime,
      state.player2,
      'player2',
      metrics.player2,
      state,
    );
    this.drawStatusOverlay(runtime, state, metrics);
  }

  private drawPlayer(
    runtime: Canvas2DRuntime,
    player: DuelPlayerSnapshot,
    owner: DuelPlayer,
    view: BoardMetrics,
    state: TetrisDuelSnapshot,
  ): void {
    const accent = PLAYER_ACCENTS[owner];
    const header = view.header;
    const inset = Math.min(view.cell * 0.15, header.width * 0.03);
    const radius = Math.min(12, Math.max(0, view.cell * 0.35));

    runtime.drawRoundedRect(header, radius, {
      fill: cssColor(COLORS.frame),
    });
    runtime.drawRoundedRect(header, radius, {
      stroke: cssColor(accent, 0.55),
      lineWidth: 1,
    });

    if (header.width > 0 && header.height > 0) {
      runtime.drawText(DUEL_PLAYER_LABELS[owner], header.x + inset, header.y + header.height * 0.34, {
        color: cssColor(COLORS.text),
        font: fontFor(Math.max(9, header.height * 0.3), 700),
        align: 'left',
        baseline: 'middle',
        maxWidth: Math.max(1, view.preview.x - inset - (header.x + inset)),
      });

      const statsWidth = Math.max(
        0,
        view.preview.x - inset - (header.x + inset),
      );
      const statY = header.y + header.height * 0.7;
      const statFont = fontFor(Math.max(8, header.height * 0.24), 600);
      const statValues = [
        String(player.score),
        String(player.lines),
        String(player.level),
      ];
      const statFractions = [0, 0.34, 0.68];
      for (let index = 0; index < statValues.length; index += 1) {
        const fraction = statFractions[index] ?? 0;
        runtime.drawText(
          statValues[index] ?? '',
          header.x + inset + statsWidth * fraction,
          statY,
          {
            color: cssColor(COLORS.stat),
            font: statFont,
            align: 'left',
            baseline: 'middle',
            maxWidth: Math.max(1, statsWidth / 3),
          },
        );
      }
    }

    this.drawPreview(runtime, view, player.next, accent);
    this.drawBoard(runtime, view, player, owner, accent, state);
  }

  private drawPreview(
    runtime: Canvas2DRuntime,
    view: BoardMetrics,
    next: TetrominoType,
    accent: number,
  ): void {
    const preview = view.preview;
    if (preview.width <= 0 || preview.height <= 0) {
      return;
    }
    const radius = Math.min(8, preview.width * 0.18);
    runtime.drawRoundedRect(preview, radius, {
      fill: cssColor(COLORS.preview),
    });
    runtime.drawRoundedRect(preview, radius, {
      stroke: cssColor(accent, 0.65),
      lineWidth: 1,
    });

    const cells = tetrominoCells(next, 0);
    if (cells.length === 0) {
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const cell of cells) {
      minX = Math.min(minX, cell.x);
      maxX = Math.max(maxX, cell.x);
      minY = Math.min(minY, cell.y);
      maxY = Math.max(maxY, cell.y);
    }
    const spanX = maxX - minX + 1;
    const spanY = maxY - minY + 1;
    const pad = preview.width * 0.14;
    const cellSize = Math.max(
      0,
      Math.min(
        (preview.width - pad * 2) / spanX,
        (preview.height - pad * 2) / spanY,
      ),
    );
    if (cellSize <= 0) {
      return;
    }
    const offsetX = preview.x + (preview.width - spanX * cellSize) / 2;
    const offsetY = preview.y + (preview.height - spanY * cellSize) / 2;
    const color = TETROMINO_COLORS[next].core;
    for (const cell of cells) {
      const x = offsetX + (cell.x - minX) * cellSize;
      const y = offsetY + (cell.y - minY) * cellSize;
      const cellInset = cellSize * 0.08;
      const size = cellSize - cellInset * 2;
      if (size <= 0) {
        continue;
      }
      runtime.drawRoundedRect(
        {
          x: x + cellInset,
          y: y + cellInset,
          width: size,
          height: size,
        },
        Math.min(4, size * 0.22),
        { fill: cssColor(color, 0.95) },
      );
    }
  }

  private drawBoard(
    runtime: Canvas2DRuntime,
    view: BoardMetrics,
    player: DuelPlayerSnapshot,
    owner: DuelPlayer,
    accent: number,
    state: TetrisDuelSnapshot,
  ): void {
    const board = view.board;
    const cols = state.width;
    const rows = state.height;
    const cell = view.cell;
    const radius = Math.min(12, Math.max(0, cell * 0.35));

    runtime.drawRoundedRect(board, radius, {
      fill: cssColor(COLORS.board),
    });

    if (cell > 0) {
      for (let column = 1; column < cols; column += 1) {
        const x = board.x + column * cell;
        runtime.drawLine(
          x,
          board.y,
          x,
          board.y + board.height,
          { stroke: cssColor(COLORS.grid, 0.7), lineWidth: 1 },
        );
      }
      for (let row = 1; row < rows; row += 1) {
        const y = board.y + row * cell;
        runtime.drawLine(
          board.x,
          y,
          board.x + board.width,
          y,
          { stroke: cssColor(COLORS.grid, 0.7), lineWidth: 1 },
        );
      }
    }

    runtime.drawRoundedRect(board, radius, {
      stroke: cssColor(accent, 0.85),
      lineWidth: 1,
    });

    for (let row = 0; row < rows; row += 1) {
      const boardRow = player.board[row];
      if (!boardRow) {
        continue;
      }
      for (let column = 0; column < cols; column += 1) {
        const value = boardRow[column];
        if (!value) {
          continue;
        }
        if (value === GARBAGE_CELL) {
          this.drawGarbageCell(runtime, view, column, row);
        } else {
          this.drawBlock(
            runtime,
            view,
            column,
            row,
            TETROMINO_COLORS[value].core,
            0.94,
          );
        }
      }
    }

    const active = player.active;
    if (active) {
      const color = TETROMINO_COLORS[active.type].core;
      for (const activeCell of active.cells) {
        if (
          activeCell.x < 0 ||
          activeCell.x >= cols ||
          activeCell.y < 0 ||
          activeCell.y >= rows
        ) {
          continue;
        }
        this.drawBlock(
          runtime,
          view,
          activeCell.x,
          activeCell.y,
          color,
          1,
        );
      }
    }

    // Player accent marker beside the board keeps the two sides identifiable
    // even when a screenshot is converted to grayscale.
    if (cell > 0) {
      runtime.drawRect(
        {
          x: owner === 'player1' ? board.x : board.x + board.width - cell * 0.12,
          y: board.y,
          width: Math.max(1, cell * 0.12),
          height: board.height,
        },
        fill(cssColor(accent, 0.5)),
      );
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
    const cell = view.cell;
    if (cell <= 0) {
      return;
    }
    const inset = cell * 0.06;
    const size = cell - inset * 2;
    if (size <= 0) {
      return;
    }
    const rect = {
      x: view.board.x + column * cell + inset,
      y: view.board.y + row * cell + inset,
      width: size,
      height: size,
    };
    const radius = Math.min(6, size * 0.22);
    runtime.drawRoundedRect(rect, radius, {
      fill: cssColor(color, alpha),
    });
    runtime.drawRoundedRect(rect, radius, {
      stroke: cssColor(COLORS.highlight, 0.16),
      lineWidth: 1,
    });
  }

  private drawGarbageCell(
    runtime: Canvas2DRuntime,
    view: BoardMetrics,
    column: number,
    row: number,
  ): void {
    const cell = view.cell;
    if (cell <= 0) {
      return;
    }
    const inset = cell * 0.06;
    const size = cell - inset * 2;
    if (size <= 0) {
      return;
    }
    const rect = {
      x: view.board.x + column * cell + inset,
      y: view.board.y + row * cell + inset,
      width: size,
      height: size,
    };
    const radius = Math.min(6, size * 0.22);
    runtime.drawRoundedRect(rect, radius, {
      fill: cssColor(COLORS.garbage),
    });
    runtime.drawRoundedRect(rect, radius, {
      stroke: cssColor(COLORS.garbagePattern, 0.45),
      lineWidth: Math.max(1, cell * 0.03),
    });
    const pad = Math.min(cell * 0.24, size * 0.35);
    const left = rect.x + pad;
    const top = rect.y + pad;
    const right = rect.x + rect.width - pad;
    const bottom = rect.y + rect.height - pad;
    if (right > left && bottom > top) {
      runtime.drawLine(left, top, right, bottom, {
        stroke: cssColor(COLORS.garbagePattern, 0.75),
        lineWidth: Math.max(1, cell * 0.04),
      });
      runtime.drawLine(right, top, left, bottom, {
        stroke: cssColor(COLORS.garbagePattern, 0.75),
        lineWidth: Math.max(1, cell * 0.04),
      });
    }
  }

  private drawStatusOverlay(
    runtime: Canvas2DRuntime,
    state: TetrisDuelSnapshot,
    metrics: SceneMetrics,
  ): void {
    const left = metrics.player1.board;
    const right = metrics.player2.board;
    if (left.width <= 0 || left.height <= 0) {
      return;
    }

    if (state.status === 'paused') {
      this.drawBoardScrim(runtime, left, 0.6);
      this.drawBoardScrim(runtime, right, 0.6);
      const centerX = (left.x + right.x + right.width) / 2;
      const centerY = left.y + left.height / 2;
      const barHeight = Math.max(0, Math.min(left.height * 0.18, 64));
      const barWidth = Math.max(0, barHeight * 0.22);
      const barGap = barWidth * 0.9;
      if (barWidth > 0 && barHeight > 0) {
        runtime.drawRoundedRect(
          {
            x: centerX - barGap / 2 - barWidth,
            y: centerY - barHeight / 2,
            width: barWidth,
            height: barHeight,
          },
          barWidth / 2,
          fill(cssColor(COLORS.overlayMark)),
        );
        runtime.drawRoundedRect(
          {
            x: centerX + barGap / 2,
            y: centerY - barHeight / 2,
            width: barWidth,
            height: barHeight,
          },
          barWidth / 2,
          fill(cssColor(COLORS.overlayMark)),
        );
      }
      return;
    }

    if (state.status === 'over') {
      this.drawBoardScrim(runtime, left, 0.62);
      this.drawBoardScrim(runtime, right, 0.62);
      const label = duelResultLabel(state.winner);
      if (label === null) {
        return;
      }
      const contentWidth = right.x + right.width - left.x;
      if (contentWidth <= 0) {
        return;
      }
      const centerX = this.size.width / 2;
      const centerY = left.y + left.height / 2;
      const fontSize = Math.min(
        this.size.width * 0.055,
        left.height * 0.11,
        48,
      );
      runtime.drawText(label, centerX, centerY, {
        color: cssColor(COLORS.overlayMark),
        font: fontFor(fontSize, 700),
        align: 'center',
        baseline: 'middle',
        maxWidth: contentWidth,
      });
    }
  }

  private drawBoardScrim(
    runtime: Canvas2DRuntime,
    board: Rect,
    alpha: number,
  ): void {
    if (board.width <= 0 || board.height <= 0) {
      return;
    }
    runtime.drawRect(board, fill(cssColor(COLORS.scrim, alpha)));
  }
}
