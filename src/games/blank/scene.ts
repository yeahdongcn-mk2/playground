import {
  clampPoint,
  DirectionState,
  directionFromCode,
  isEditableTarget,
  type Point,
} from '../../core/input';
import type {
  Canvas2DImage,
  Canvas2DPoint,
  Canvas2DRuntime,
  Canvas2DSize,
} from '../../engine/canvas2d';

export type InteractionMode = 'idle' | 'keyboard' | 'pointer';

export interface BlankState {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly mode: InteractionMode;
  readonly trail: number;
}

export interface BlankSceneCallbacks {
  onReady(): void;
  onState(state: BlankState): void;
  onFirstInput(): void;
}

interface TrailDot {
  x: number;
  y: number;
  life: number;
}

const ORB_SRC = `${import.meta.env.BASE_URL}games/blank/orb.svg`;
const ORB_SIZE = 76;
const SPEED = 360;
const POINTER_SPEED = 820;
const MAX_DELTA = 100;
const TRAIL_INTERVAL = 38;
const TRAIL_LIMIT = 26;
const TRAIL_LIFETIME = 1.15;
const STATE_INTERVAL = 100;

const BACKGROUND = '#090f1a';
const GRID_LINE = 'rgba(30, 41, 59, 0.55)';
const BACKDROP_FILL = 'rgba(14, 165, 233, 0.05)';
const BACKDROP_STROKE = 'rgba(34, 211, 238, 0.12)';
const ORB_GLOW = 'rgba(34, 211, 238, 0.09)';
const TARGET_STROKE = 'rgba(103, 232, 249, 0.7)';
const TARGET_FILL = 'rgba(103, 232, 249, 0.9)';
const FALLBACK_FILL = 'rgba(103, 232, 249, 0.95)';
const FALLBACK_STROKE = 'rgba(207, 250, 254, 0.9)';

function trailFill(life: number): string {
  return `rgba(34, 211, 238, ${Math.max(0, life) * 0.22})`;
}

/**
 * The blank game's presentation layer. It intentionally contains no game rules:
 * it demonstrates the reusable parts of the Canvas 2D runtime — asset loading
 * with a programmatic fallback, the frame loop, keyboard / pointer / touch
 * input, responsive sizing and clean teardown.
 *
 * The scene is engine-agnostic: the view creates the runtime, forwards its
 * update / resize / input / ready callbacks and hands the scene the drawing
 * surface through `attach`. Nothing here imports Phaser.
 */
export class BlankScene {
  private readonly callbacks: BlankSceneCallbacks;
  private readonly reduceMotion: boolean;
  private readonly directions = new DirectionState();
  private readonly trail: TrailDot[] = [];

  private runtime: Canvas2DRuntime | null = null;
  private size: Canvas2DSize = { width: 0, height: 0 };
  private orb: Point = { x: 0, y: 0 };
  private orbImage: Canvas2DImage | null = null;
  private assetsSettled = false;
  private target: Point | null = null;
  private mode: InteractionMode = 'idle';
  private trailClock = 0;
  private stateClock = 0;
  private firstInputFired = false;
  private readyNotified = false;
  private disposed = false;

  constructor(callbacks: BlankSceneCallbacks, reduceMotion = false) {
    this.callbacks = callbacks;
    this.reduceMotion = reduceMotion;
  }

  /** Attach the drawing surface and start the one-off orb asset load. */
  attach(runtime: Canvas2DRuntime): void {
    if (this.disposed) {
      return;
    }
    this.runtime = runtime;
    if (this.size.width === 0 || this.size.height === 0) {
      this.size = { width: runtime.width, height: runtime.height };
      this.recenter();
    }
    window.addEventListener('blur', this.handleWindowBlur);
    void runtime.loadImage(ORB_SRC).then((image) => {
      if (this.disposed) {
        return;
      }
      // A missing/failed SVG keeps the scene alive with the drawn fallback.
      this.orbImage = image.ok ? image : null;
      this.assetsSettled = true;
    });
  }

  /** Called by the view when the runtime painted its first frame. */
  notifyReady(): void {
    if (this.readyNotified || this.disposed) {
      return;
    }
    this.readyNotified = true;
    this.callbacks.onReady();
  }

  /** Called by the DOM shell's reset button. */
  reset(): void {
    if (this.disposed) {
      return;
    }
    this.target = null;
    this.directions.clear();
    this.mode = 'idle';
    this.trail.length = 0;
    this.trailClock = 0;
    this.recenter();
    this.emitState();
  }

  update(time: number, delta: number): void {
    if (this.disposed || this.runtime === null || !this.assetsSettled) {
      return;
    }
    const dt = Math.min(delta, MAX_DELTA) / 1000;
    const { width, height } = this.size;
    const margin = this.safeMargin();

    const keyboard = this.directions.vector();
    let moved = false;

    if (keyboard.x !== 0 || keyboard.y !== 0) {
      this.mode = 'keyboard';
      this.target = null;
      const next = clampPoint(
        {
          x: this.orb.x + keyboard.x * SPEED * dt,
          y: this.orb.y + keyboard.y * SPEED * dt,
        },
        { width, height },
        margin,
      );
      moved = next.x !== this.orb.x || next.y !== this.orb.y;
      this.orb = next;
    } else if (this.target) {
      this.mode = 'pointer';
      const dx = this.target.x - this.orb.x;
      const dy = this.target.y - this.orb.y;
      const distance = Math.hypot(dx, dy);
      if (distance <= 0.75) {
        this.orb = this.target;
        this.target = null;
      } else {
        const step = Math.min(distance, POINTER_SPEED * dt);
        const next = clampPoint(
          {
            x: this.orb.x + (dx / distance) * step,
            y: this.orb.y + (dy / distance) * step,
          },
          { width, height },
          margin,
        );
        moved = next.x !== this.orb.x || next.y !== this.orb.y;
        this.orb = next;
      }
    }

    this.updateTrail(delta, moved);
    this.drawScene(time);

    this.stateClock += delta;
    if (this.stateClock >= STATE_INTERVAL) {
      this.stateClock = 0;
      this.emitState();
    }
  }

  resize(size: Canvas2DSize): void {
    if (this.disposed) {
      return;
    }
    const previous = this.size;
    this.size = {
      width: Math.max(1, size.width),
      height: Math.max(1, size.height),
    };
    if (previous.width === 0 || previous.height === 0) {
      this.recenter();
    } else {
      const margin = this.safeMargin();
      this.orb = clampPoint(this.orb, this.size, margin);
      if (this.target) {
        this.target = clampPoint(this.target, this.size, margin);
      }
    }
    this.emitState();
  }

  keyDown(event: KeyboardEvent): void {
    if (this.disposed) {
      return;
    }
    // Leave browser and OS shortcuts (Ctrl/Cmd/Alt + key) alone.
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const direction = directionFromCode(event.code);
    if (!direction || isEditableTarget(event.target)) {
      return;
    }
    event.preventDefault();
    this.directions.press(direction);
    this.mode = 'keyboard';
    this.triggerFirstInput();
  }

  keyUp(event: KeyboardEvent): void {
    if (this.disposed) {
      return;
    }
    const direction = directionFromCode(event.code);
    if (!direction) {
      return;
    }
    event.preventDefault();
    this.directions.release(direction);
  }

  pointerDown(point: Canvas2DPoint): void {
    if (this.disposed) {
      return;
    }
    this.aimAt(point);
    this.mode = 'pointer';
    this.triggerFirstInput();
  }

  pointerMove(point: Canvas2DPoint, event: PointerEvent): void {
    if (this.disposed) {
      return;
    }
    // The runtime keeps move events coming during a captured drag; only a
    // pressed pointer (mouse button or touch) should steer the orb.
    if (event.buttons === 0) {
      return;
    }
    this.aimAt(point);
    this.mode = 'pointer';
  }

  destroy(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.directions.clear();
    window.removeEventListener('blur', this.handleWindowBlur);
  }

  private readonly handleWindowBlur = (): void => {
    this.directions.clear();
  };

  private aimAt(point: Canvas2DPoint): void {
    this.target = clampPoint(point, this.size, this.safeMargin());
  }

  private triggerFirstInput(): void {
    if (this.firstInputFired) {
      return;
    }
    this.firstInputFired = true;
    this.callbacks.onFirstInput();
  }

  private recenter(): void {
    this.orb = { x: this.size.width / 2, y: this.size.height / 2 };
  }

  private safeMargin(): number {
    const { width, height } = this.size;
    return Math.max(0, Math.min(38, width / 2 - 1, height / 2 - 1));
  }

  private updateTrail(delta: number, moved: boolean): void {
    const dt = delta / 1000;
    for (const dot of this.trail) {
      dot.life -= dt / TRAIL_LIFETIME;
    }
    for (let index = this.trail.length - 1; index >= 0; index -= 1) {
      if ((this.trail[index]?.life ?? 0) <= 0) {
        this.trail.splice(index, 1);
      }
    }

    this.trailClock += delta;
    if (!moved || this.trailClock < TRAIL_INTERVAL) {
      return;
    }
    this.trailClock = 0;
    this.trail.push({ x: this.orb.x, y: this.orb.y, life: 1 });
    if (this.trail.length > TRAIL_LIMIT) {
      this.trail.shift();
    }
  }

  private drawScene(time: number): void {
    const runtime = this.runtime;
    if (!runtime) {
      return;
    }
    runtime.clear(BACKGROUND);
    this.drawBackdrop(runtime);

    for (const dot of this.trail) {
      runtime.drawCircle(
        { x: dot.x, y: dot.y, radius: 4 + dot.life * 10 },
        { fill: trailFill(dot.life) },
      );
    }

    runtime.drawCircle(
      { x: this.orb.x, y: this.orb.y, radius: ORB_SIZE * 0.85 },
      { fill: ORB_GLOW },
    );

    if (this.target) {
      const pulse = this.reduceMotion ? 0 : Math.sin(time / 180) * 2;
      runtime.drawCircle(
        { x: this.target.x, y: this.target.y, radius: 16 + pulse },
        { stroke: TARGET_STROKE, lineWidth: 1.5 },
      );
      runtime.drawCircle(
        { x: this.target.x, y: this.target.y, radius: 2.5 },
        { fill: TARGET_FILL },
      );
    }

    const scale = this.reduceMotion ? 1 : 1 + Math.sin(time / 420) * 0.045;
    const drawn = ORB_SIZE * scale;
    if (this.orbImage) {
      runtime.drawImage(
        this.orbImage,
        this.orb.x - drawn / 2,
        this.orb.y - drawn / 2,
        drawn,
        drawn,
      );
      return;
    }
    runtime.drawCircle(
      { x: this.orb.x, y: this.orb.y, radius: drawn / 2 },
      { fill: FALLBACK_FILL, stroke: FALLBACK_STROKE, lineWidth: 2 },
    );
  }

  private drawBackdrop(runtime: Canvas2DRuntime): void {
    const { width, height } = this.size;
    const step = Math.min(56, Math.max(32, Math.round(Math.min(width, height) / 12)));

    for (let x = (width % step) / 2; x <= width; x += step) {
      runtime.drawLine(x, 0, x, height, { stroke: GRID_LINE, lineWidth: 1 });
    }
    for (let y = (height % step) / 2; y <= height; y += step) {
      runtime.drawLine(0, y, width, y, { stroke: GRID_LINE, lineWidth: 1 });
    }

    const radius = Math.min(width, height) * 0.34;
    runtime.drawCircle(
      { x: width / 2, y: height / 2, radius },
      { fill: BACKDROP_FILL, stroke: BACKDROP_STROKE, lineWidth: 1 },
    );
  }

  private emitState(): void {
    this.callbacks.onState({
      x: Math.round(this.orb.x),
      y: Math.round(this.orb.y),
      width: Math.round(this.size.width),
      height: Math.round(this.size.height),
      mode: this.mode,
      trail: this.trail.length,
    });
  }
}
