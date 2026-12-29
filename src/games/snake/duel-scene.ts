/**
 * Canvas 2D presentation and input layer for the two-player Snake duel.
 *
 * The scene draws the shared board, shared fruit and both snakes from the
 * immutable snapshots owned by `SnakeDuel`. Every rule lives in `duel.ts`; the
 * scene only turns mapped key presses into duel actions, advances the duel on
 * the wall clock or a fixed tick sequence, and paints the result.
 *
 * It is deliberately self-contained: it never reads or writes persistent
 * state, never carries user-visible copy (the view owns the HUD and result
 * text) and never performs network I/O. Arrow keys are routed to player 1 and
 * WASD to player 2 by the shared contract, so the two snakes can be steered
 * at the same time.
 */

import {
  cssColor,
  type Canvas2DRuntime,
  type Canvas2DSize,
} from '../../engine/canvas2d';
import { isEditableTarget } from '../../core/input';
import type {
  DuelPlayer,
  DuelPlayerSnapshot,
  SnakeDuel,
  SnakeDuelSnapshot,
} from './duel';
import {
  resolveDuelKeyAction,
  type SnakeDuelSceneCallbacks,
  type SnakeDuelSnapshotSource,
} from './duel-view-contract';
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
  eye: 0x0a101d,
  food: 0xfb7185,
  foodGlow: 0xfb7185,
  leaf: 0x4ade80,
} as const;

interface PlayerPalette {
  readonly head: number;
  readonly bodyStart: number;
  readonly bodyEnd: number;
  readonly pattern: number;
}

/**
 * Per-player palettes. Player 1 stays lime/green; player 2 uses a distinct
 * blue/cyan ramp. Together with the per-player body pattern this keeps the
 * snakes distinguishable without relying on colour alone.
 */
const PLAYER_PALETTES: Readonly<Record<DuelPlayer, PlayerPalette>> = Object.freeze({
  player1: Object.freeze({
    head: 0xd9f99d,
    bodyStart: 0xa3e635,
    bodyEnd: 0x4d7c0f,
    pattern: 0xf7fee7,
  }),
  player2: Object.freeze({
    head: 0x7dd3fc,
    bodyStart: 0x38bdf8,
    bodyEnd: 0x2563eb,
    pattern: 0xe0f2fe,
  }),
});

const MAX_FRAME_DELTA = 250;
const MAX_TICKS_PER_FRAME = 8;
const DEAD_ALPHA = 0.4;

/**
 * Canvas 2D scene for one `SnakeDuel` round.
 *
 * The view creates the runtime and forwards its update, resize, input and
 * ready callbacks, mirroring the single-player `SnakeScene` seam. The scene
 * paints the shared board and fruit plus two palette- and pattern-distinct
 * snakes, and exposes a read-only snapshot for the debug seam.
 */
export class SnakeDuelScene implements SnakeDuelSnapshotSource {
  private readonly duel: SnakeDuel;
  private readonly callbacks: SnakeDuelSceneCallbacks;
  private readonly reduceMotion: boolean;
  /**
   * Remember native key events so a view forwarding the same event twice (or
   * a test driving the seam directly) cannot replay one turn or toggle.
   */
  private handledKeyEvents = new WeakSet<KeyboardEvent>();

  private runtime: Canvas2DRuntime | null = null;
  private size: Canvas2DSize = { width: 0, height: 0 };

  private accumulator = 0;
  private pausedFlag = false;
  private readyNotified = false;
  private fixedTicks: number | null = null;
  private frozen = false;
  private disposed = false;
  private lastTime = 0;

  constructor(
    duel: SnakeDuel,
    callbacks: SnakeDuelSceneCallbacks,
    reduceMotion = false,
  ) {
    this.duel = duel;
    this.callbacks = callbacks;
    this.reduceMotion = reduceMotion;
  }

  /** Whether the scene is currently holding back the running duel. */
  get paused(): boolean {
    return this.pausedFlag;
  }

  /** Pause or resume advancing the duel without changing its rules state. */
  setPaused(paused: boolean): void {
    if (this.disposed) {
      return;
    }
    this.pausedFlag = paused;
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

  /** Clear transient scene state when a fresh round starts. */
  resetRunState(): void {
    this.accumulator = 0;
    this.pausedFlag = false;
    this.frozen = false;
  }

  /**
   * Debug/capture seam. The next update advances exactly `ticks` duel ticks
   * instead of the wall-clock `delta`, draws that final state and freezes the
   * run afterwards. The captured state therefore depends only on the duel
   * seed, its opening layout and this tick count, not on frame timing. Normal
   * play never calls this.
   */
  requestFixedTicks(ticks: number): void {
    this.fixedTicks = Math.max(0, Math.floor(ticks));
  }

  /** Read-only defensive snapshot of the current duel, or null after teardown. */
  snapshot(): SnakeDuelSnapshot | null {
    if (this.disposed) {
      return null;
    }
    return this.duel.snapshot();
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
        if (this.duel.currentStatus !== 'running' || this.pausedFlag) {
          return false;
        }
        const result = this.duel.step();
        this.callbacks.onStep(result);
        return this.duel.currentStatus === 'running' && !this.pausedFlag;
      });
      this.lastTime = time;
      this.drawGame(this.duel.snapshot(), time);
      this.frozen = true;
      // Canvas 2D draws into a retained backing store, so the marker can fire
      // as soon as the final state has been painted. `frozen` keeps later
      // frames from ticking the duel or clearing the captured pixels.
      this.callbacks.onFixedTicks?.(ticks);
      return;
    }

    if (this.frozen) {
      return;
    }

    this.lastTime = time;
    const status = this.duel.currentStatus;

    if (status === 'running' && !this.pausedFlag) {
      const clampedDelta = Number.isFinite(delta)
        ? Math.min(Math.max(delta, 0), MAX_FRAME_DELTA)
        : 0;
      this.accumulator += clampedDelta;
      let guard = 0;
      while (
        this.duel.currentStatus === 'running' &&
        !this.pausedFlag &&
        guard < MAX_TICKS_PER_FRAME
      ) {
        const state = this.duel.snapshot();
        if (this.accumulator < state.stepMs) {
          break;
        }
        this.accumulator -= state.stepMs;
        const result = this.duel.step();
        this.callbacks.onStep(result);
        guard += 1;
      }
      if (this.duel.currentStatus !== 'running') {
        this.accumulator = 0;
      }
    } else if (status !== 'running') {
      this.accumulator = 0;
    }

    this.drawGame(this.duel.snapshot(), time);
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
      this.drawGame(this.duel.snapshot(), this.lastTime);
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

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (isEditableTarget(target)) {
      return;
    }

    const action = resolveDuelKeyAction(event.code);
    if (action === null) {
      return;
    }
    event.preventDefault();

    switch (action.type) {
      case 'turn':
        // Report the mapped direction even when the rules will reject a 180°
        // reversal, matching the single-player scene callback contract. Apply
        // the queued turn here so the scene drives the duel on its own.
        this.callbacks.onDirection(action.player, action.direction);
        if (!this.pausedFlag) {
          this.duel.turn(action.player, action.direction);
        }
        break;
      case 'pause-toggle':
        if (!event.repeat) {
          // The scene owns the pause flag, so only report a toggle when it
          // actually flips. A ready or finished duel has nothing to pause, and
          // the view must not show a pause overlay or announce a change that
          // did not happen.
          if (this.duel.currentStatus === 'running' || this.pausedFlag) {
            this.pausedFlag = !this.pausedFlag;
            this.callbacks.onPauseToggle();
          }
        }
        break;
      case 'restart':
        if (!event.repeat) {
          // A restart starts a fresh round; never keep the previous round's
          // paused or frozen capture state around.
          this.pausedFlag = false;
          this.accumulator = 0;
          this.frozen = false;
          this.callbacks.onRestart();
        }
        break;
    }
  }

  /** Duel turns are discrete keydown actions; keyup carries no extra state. */
  keyUp(_event: KeyboardEvent): void {
    // Intentionally empty: the runtime still forwards keyup for the contract.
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
    this.handledKeyEvents = new WeakSet<KeyboardEvent>();
  }

  private metrics(state: SnakeDuelSnapshot): SnakeBoardMetrics {
    return snakeBoardMetrics(this.size.width, this.size.height, state);
  }

  private drawBoard(
    runtime: Canvas2DRuntime,
    state: SnakeDuelSnapshot,
    view: SnakeBoardMetrics,
  ): void {
    drawSnakeBoard(runtime, state, view, COLORS);
  }

  private drawSnake(
    runtime: Canvas2DRuntime,
    player: DuelPlayerSnapshot,
    owner: DuelPlayer,
    view: SnakeBoardMetrics,
  ): void {
    const palette = PLAYER_PALETTES[owner];
    const segments = player.snake;
    const lastIndex = Math.max(1, segments.length - 1);
    const aliveAlpha = player.alive ? 1 : DEAD_ALPHA;

    for (let index = segments.length - 1; index >= 0; index -= 1) {
      const segment = segments[index];
      if (!segment) {
        continue;
      }
      const t = index / lastIndex;
      const x = view.offsetX + view.pad + segment.x * view.cellW;
      const y = view.offsetY + view.pad + segment.y * view.cellH;
      const inset =
        index === 0
          ? Math.max(1.5, 2 * (view.cellW / 28))
          : Math.max(1.5, 3.2 * (view.cellW / 28));
      const rect = {
        x: x + inset,
        y: y + inset,
        width: view.cellW - inset * 2,
        height: view.cellH - inset * 2,
      };
      const radius = Math.min(9, view.cellW * 0.3);
      const bodyColor = lerpColor(palette.bodyStart, palette.bodyEnd, t);
      runtime.drawRoundedRect(rect, radius, {
        fill: cssColor(bodyColor, index === 0 ? aliveAlpha : 0.92 * aliveAlpha),
      });

      if (index > 0) {
        this.drawPattern(runtime, owner, rect, palette, aliveAlpha);
      }
    }

    const head = segments[0];
    if (!head) {
      return;
    }
    drawSnakeHead(
      runtime,
      head,
      player.direction,
      view,
      { head: palette.head, eye: COLORS.eye },
      aliveAlpha,
    );
  }

  /**
   * Player-specific body pattern: player 1 wears a central stripe, player 2 a
   * central dot. The pattern is visible even when a player cannot rely on the
   * palette difference.
   */
  private drawPattern(
    runtime: Canvas2DRuntime,
    owner: DuelPlayer,
    rect: { x: number; y: number; width: number; height: number },
    palette: PlayerPalette,
    aliveAlpha: number,
  ): void {
    if (owner === 'player1') {
      const stripeWidth = rect.width * 0.46;
      const stripeHeight = Math.max(1.5, rect.height * 0.16);
      runtime.drawRoundedRect(
        {
          x: rect.x + (rect.width - stripeWidth) / 2,
          y: rect.y + (rect.height - stripeHeight) / 2,
          width: stripeWidth,
          height: stripeHeight,
        },
        stripeHeight / 2,
        { fill: cssColor(palette.pattern, 0.62 * aliveAlpha) },
      );
      return;
    }
    runtime.drawCircle(
      {
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
        radius: Math.max(1.5, Math.min(rect.width, rect.height) * 0.17),
      },
      { fill: cssColor(palette.pattern, 0.66 * aliveAlpha) },
    );
  }

  private drawGame(state: SnakeDuelSnapshot, time: number): void {
    const runtime = this.runtime;
    if (!runtime) {
      return;
    }
    const view = this.metrics(state);
    this.drawBoard(runtime, state, view);
    drawSnakeFood(runtime, state, view, time, this.reduceMotion, COLORS);
    this.drawSnake(runtime, state.player2, 'player2', view);
    this.drawSnake(runtime, state.player1, 'player1', view);
  }
}
