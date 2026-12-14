/**
 * Lightweight Canvas 2D runtime shared by the games after they migrate off
 * Phaser. It owns the parts every 2D game needs the same way: one canvas in the
 * mount container, a device-pixel-ratio backing store, a container-driven
 * resize, the animation loop with monotonic time, keyboard / pointer input,
 * a tiny immediate-mode drawing layer, image loading with a no-op fallback,
 * first-frame `ready`, visibility pause / resume and idempotent teardown.
 *
 * The module is intentionally engine-free: it has no static (or dynamic)
 * import of Phaser or Three.js. The blank example (and future migrated games)
 * imports it from its game view, so it stays out of the entry bundle and only
 * ships in the chunk of the game that adopts it.
 *
 * Test seams (`createContext`, `createImage`, `requestFrame`, `cancelFrame`)
 * exist because jsdom has neither a real canvas implementation nor a
 * deterministic animation clock. Production callers omit them.
 */

/** `data-testid` every mounted game canvas gets. */
export const CANVAS_TEST_ID = 'game-canvas';
/** Default accessible label used when the caller provides none. */
export const DEFAULT_ARIA_LABEL = '游戏画布';
/** Largest frame delta handed to `update`, in milliseconds. */
export const DEFAULT_MAX_DELTA = 100;

const FALLBACK_WIDTH = 640;
const FALLBACK_HEIGHT = 480;
const DEFAULT_FILL = '#ffffff';
const DEFAULT_FONT = '16px sans-serif';
const DEFAULT_TEXT_ALIGN: CanvasTextAlign = 'start';
const DEFAULT_TEXT_BASELINE: CanvasTextBaseline = 'alphabetic';

/** A point in logical (CSS pixel) canvas coordinates. */
export interface Canvas2DPoint {
  readonly x: number;
  readonly y: number;
}

/** Logical canvas size in CSS pixels. */
export interface Canvas2DSize {
  readonly width: number;
  readonly height: number;
}

/** A rectangle in logical canvas coordinates. */
export interface Canvas2DRect extends Canvas2DPoint, Canvas2DSize {}

/** A circle in logical canvas coordinates. */
export interface Canvas2DCircle extends Canvas2DPoint {
  readonly radius: number;
}

/** An axis-aligned ellipse in logical canvas coordinates. */
export interface Canvas2DEllipse extends Canvas2DPoint {
  readonly radiusX: number;
  readonly radiusY: number;
}

/**
 * The clock handed to `update`. `now` is the runtime's monotonic clock in
 * milliseconds: it only moves forward, accumulates the capped deltas (so it
 * never jumps by a pause), and is also exposed as `runtime.time`.
 */
export interface Canvas2DTime {
  readonly now: number;
}

/** Minimal image element contract, so tests can inject a fake image. */
export interface Canvas2DImageElement {
  width: number;
  height: number;
  src: string;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

/** The result of `loadImage`; `ok: false` is the degradable failure state. */
export interface Canvas2DImage {
  readonly ok: boolean;
  readonly width: number;
  readonly height: number;
  readonly element: Canvas2DImageElement | null;
}

/** Fill / stroke style shared by the shape helpers. */
export interface Canvas2DShapeStyle {
  readonly fill?: string;
  readonly stroke?: string;
  readonly lineWidth?: number;
}

/** Text style for `drawText`; omitted alignment fields reset to canvas defaults. */
export interface Canvas2DTextStyle {
  readonly color?: string;
  readonly font?: string;
  readonly align?: CanvasTextAlign;
  readonly baseline?: CanvasTextBaseline;
  readonly maxWidth?: number;
}

/**
 * Convert a `0xRRGGBB` numeric palette entry to a CSS colour string.
 *
 * Only the low 24 bits are used (fractional input is floored), so the numeric
 * colours the games already keep in their palettes pass through unchanged.
 * `alpha` is clamped to `[0, 1]` and kept as is: `1` becomes `#rrggbb`,
 * anything lower stays an `rgba(r, g, b, a)` string instead of being dropped.
 * Non-finite input degrades instead of producing an invalid colour: a
 * non-finite `rgb` becomes black (opaque `#000000`, or `rgba(0, 0, 0, a)`
 * when translucent) and a non-finite `alpha` becomes opaque, matching the
 * runtime's no-op-over-throw drawing style.
 */
export function cssColor(rgb: number, alpha = 1): string {
  const value = Number.isFinite(rgb) ? Math.floor(rgb) & 0xffffff : 0;
  const clamped = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  if (clamped >= 1) {
    return `#${value.toString(16).padStart(6, '0')}`;
  }
  const red = (value >> 16) & 0xff;
  const green = (value >> 8) & 0xff;
  const blue = value & 0xff;
  return `rgba(${red}, ${green}, ${blue}, ${clamped})`;
}

/** Options accepted by `createCanvas2D`. */
export interface Canvas2DConfig {
  /** Mount container; the canvas is appended here. */
  readonly parent: HTMLElement;
  readonly ariaLabel?: string;
  /** Fallback dimensions used only while the parent measures zero. */
  readonly width?: number;
  readonly height?: number;
  /** Overrides `window.devicePixelRatio`, mainly for deterministic tests. */
  readonly devicePixelRatio?: number;
  /** Capped frame delta in milliseconds. Defaults to `DEFAULT_MAX_DELTA`. */
  readonly maxDelta?: number;
  /** Called once per frame; the caller draws through the runtime helpers. */
  readonly onUpdate?: (time: number, delta: number) => void;
  /** Called after the first frame that painted at least one pixel. */
  readonly onReady?: () => void;
  /**
   * Called after the initial sizing and after every container size change.
   * The initial call is synchronous inside the constructor, before
   * `createCanvas2D` returns, so it must not close over the runtime value.
   */
  readonly onResize?: (size: Canvas2DSize) => void;
  readonly onKeyDown?: (event: KeyboardEvent) => void;
  readonly onKeyUp?: (event: KeyboardEvent) => void;
  readonly onPointerDown?: (point: Canvas2DPoint, event: PointerEvent) => void;
  readonly onPointerMove?: (point: Canvas2DPoint, event: PointerEvent) => void;
  readonly onPointerUp?: (point: Canvas2DPoint, event: PointerEvent) => void;
  readonly onPointerLeave?: (point: Canvas2DPoint, event: PointerEvent) => void;
  /** Test seam: return a fake 2D context instead of calling `getContext`. */
  readonly createContext?: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null;
  /** Test seam: create the image element `loadImage` drives. */
  readonly createImage?: () => Canvas2DImageElement;
  /** Test seam: schedule / cancel one animation frame. */
  readonly requestFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelFrame?: (handle: number) => void;
}

/** Minimal scheduler abstraction over `requestAnimationFrame`. */
interface FrameScheduler {
  readonly request: (callback: FrameRequestCallback) => number;
  readonly cancel: (handle: number) => void;
}

function defaultFrameScheduler(): FrameScheduler {
  if (typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function') {
    return {
      request: (callback) => requestAnimationFrame(callback),
      cancel: (handle) => cancelAnimationFrame(handle),
    };
  }
  // Non-visual environments (for example a future Node smoke test) get a
  // timer-based fallback; the real browser always takes the branch above.
  return {
    request: (callback) => setTimeout(() => callback(performance.now()), 16) as unknown as number,
    cancel: (handle) => clearTimeout(handle),
  };
}

/**
 * One mounted canvas plus its loop, size, input and drawing helpers.
 *
 * Construction mounts the canvas and starts the loop. A frame consists of the
 * capped delta, the monotonic clock update, one `onUpdate` call and the ready
 * check; drawing helpers mark the frame as painted, so `ready` (and `onReady`)
 * only settles once a frame actually issued a drawing call. Calls made outside
 * a frame also count, because the next frame still proves the paint happened.
 */
export class Canvas2DRuntime {
  readonly canvas: HTMLCanvasElement;
  /** Resolves after the first painted frame; stays pending if destroyed first. */
  readonly ready: Promise<void>;

  private readonly config: Canvas2DConfig;
  private readonly context: CanvasRenderingContext2D;
  private readonly maxDelta: number;
  private readonly scheduler: FrameScheduler;
  private readonly createImageElement: () => Canvas2DImageElement;
  private readonly clock = { now: 0 };

  private widthValue = 0;
  private heightValue = 0;
  private pixelRatioValue = 1;
  private painted = false;
  private readySettled = false;
  private resolveReady: (() => void) | null = null;
  private frameHandle: number | null = null;
  private lastTimestamp: number | null = null;
  private explicitPaused = false;
  private hidden = false;
  private destroyed = false;
  private running = false;
  private inFrame = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(config: Canvas2DConfig) {
    this.config = config;
    this.maxDelta = Math.max(1, config.maxDelta ?? DEFAULT_MAX_DELTA);
    const schedulerDefaults = defaultFrameScheduler();
    this.scheduler = {
      request: config.requestFrame ?? schedulerDefaults.request,
      cancel: config.cancelFrame ?? schedulerDefaults.cancel,
    };
    this.createImageElement = config.createImage ?? (() => new Image());

    const canvas = document.createElement('canvas');
    this.canvas = canvas;
    const context = config.createContext?.(canvas) ?? canvas.getContext('2d');
    if (context === null) {
      throw new Error('Canvas 2D context is unavailable; pass createContext in tests.');
    }
    this.context = context;

    canvas.setAttribute('data-testid', CANVAS_TEST_ID);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', config.ariaLabel ?? DEFAULT_ARIA_LABEL);
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';

    this.ready = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });

    try {
      config.parent.appendChild(canvas);
      this.resize();

      window.addEventListener('keydown', this.handleKeyDown);
      window.addEventListener('keyup', this.handleKeyUp);
      window.addEventListener('orientationchange', this.handleOrientationChange);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      canvas.addEventListener('pointerdown', this.handlePointerDown);
      canvas.addEventListener('pointermove', this.handlePointerMove);
      canvas.addEventListener('pointerup', this.handlePointerUp);
      canvas.addEventListener('pointerleave', this.handlePointerLeave);
      canvas.addEventListener('pointercancel', this.handlePointerCancel);

      if (typeof ResizeObserver === 'function') {
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(config.parent);
      }

      this.hidden = document.visibilityState === 'hidden';
      this.syncLoop();
    } catch (error) {
      // A throwing onResize at construction time must not orphan the canvas.
      this.destroy();
      throw error;
    }
  }

  /** Logical canvas width in CSS pixels. */
  get width(): number {
    return this.widthValue;
  }

  /** Logical canvas height in CSS pixels. */
  get height(): number {
    return this.heightValue;
  }

  /** Ratio between the backing store and the logical canvas size. */
  get pixelRatio(): number {
    return this.pixelRatioValue;
  }

  /** Monotonic clock, updated once per frame; same value as `update`'s time. */
  get time(): Canvas2DTime {
    return this.clock;
  }

  /** Whether the first painted frame has settled `ready`. */
  get isReady(): boolean {
    return this.readySettled;
  }

  /** Whether a frame is currently scheduled (false while paused or hidden). */
  get isRunning(): boolean {
    return this.running;
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /** Pause the loop explicitly, for example while a game overlay is open. */
  pause(): void {
    if (this.destroyed || this.explicitPaused) {
      return;
    }
    this.explicitPaused = true;
    this.lastTimestamp = null;
    this.syncLoop();
  }

  /** Resume a loop paused through `pause` (hidden pages still stay asleep). */
  resume(): void {
    if (this.destroyed || !this.explicitPaused) {
      return;
    }
    this.explicitPaused = false;
    this.lastTimestamp = null;
    this.syncLoop();
  }

  /**
   * Remove the canvas, the resize observer, every global listener and any
   * scheduled frame. Repeated calls are safe no-ops.
   */
  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.running = false;
    if (this.frameHandle !== null) {
      this.scheduler.cancel(this.frameHandle);
      this.frameHandle = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.remove();
  }

  /**
   * Clear the whole canvas. Without a colour the pixels become transparent;
   * with a colour the fill counts as a painted frame.
   */
  clear(color?: string): void {
    if (color === undefined) {
      this.context.clearRect(0, 0, this.widthValue, this.heightValue);
      this.painted = false;
      return;
    }
    this.context.fillStyle = color;
    this.context.fillRect(0, 0, this.widthValue, this.heightValue);
    this.painted = true;
  }

  /** Draw one line of text at logical coordinates. */
  drawText(text: string, x: number, y: number, style: Canvas2DTextStyle = {}): void {
    if (text.length === 0) {
      return;
    }
    const context = this.context;
    context.fillStyle = style.color ?? DEFAULT_FILL;
    context.font = style.font ?? DEFAULT_FONT;
    // Restore the canvas defaults when a style omits alignment: otherwise the
    // result depends on whichever drawText call ran last, unlike fillStyle and
    // font which always fall back to the runtime defaults above.
    context.textAlign = style.align ?? DEFAULT_TEXT_ALIGN;
    context.textBaseline = style.baseline ?? DEFAULT_TEXT_BASELINE;
    if (style.maxWidth !== undefined) {
      context.fillText(text, x, y, style.maxWidth);
    } else {
      context.fillText(text, x, y);
    }
    this.painted = true;
  }

  /** Fill and / or stroke a rectangle. A style without fill or stroke fills white. */
  drawRect(rect: Canvas2DRect, style: Canvas2DShapeStyle = {}): void {
    // Canvas normalizes a negative extent and draws in the opposite direction,
    // so only a zero extent is an empty draw.
    if (rect.width === 0 || rect.height === 0) {
      return;
    }
    const context = this.context;
    const fill = style.fill ?? (style.stroke === undefined ? DEFAULT_FILL : undefined);
    if (fill !== undefined) {
      context.fillStyle = fill;
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
      this.painted = true;
    }
    if (style.stroke !== undefined) {
      context.strokeStyle = style.stroke;
      context.lineWidth = style.lineWidth ?? 1;
      context.strokeRect(rect.x, rect.y, rect.width, rect.height);
      this.painted = true;
    }
  }

  /**
   * Fill and / or stroke a rectangle with rounded corners. A style without
   * fill or stroke fills white, matching `drawRect` / `drawCircle`.
   *
   * `radius` is clamped to `0..min(width, height) / 2`; a zero width or height
   * is an empty draw. Negative extents keep drawing in the opposite direction,
   * like `drawRect`, with the radius clamped to 0 so the corners stay valid.
   */
  drawRoundedRect(
    rect: Canvas2DRect,
    radius: number,
    style: Canvas2DShapeStyle = {},
  ): void {
    if (rect.width === 0 || rect.height === 0) {
      return;
    }
    // A negative extent makes the upper bound negative; the outer max keeps
    // the radius at 0 instead of handing a negative arc radius to the canvas.
    const corner = Math.max(
      0,
      Math.min(radius, Math.min(rect.width, rect.height) / 2),
    );
    const context = this.context;
    const x = rect.x;
    const y = rect.y;
    const right = x + rect.width;
    const bottom = y + rect.height;
    context.beginPath();
    if (corner === 0) {
      context.moveTo(x, y);
      context.lineTo(right, y);
      context.lineTo(right, bottom);
      context.lineTo(x, bottom);
    } else {
      context.moveTo(x + corner, y);
      context.lineTo(right - corner, y);
      context.quadraticCurveTo(right, y, right, y + corner);
      context.lineTo(right, bottom - corner);
      context.quadraticCurveTo(right, bottom, right - corner, bottom);
      context.lineTo(x + corner, bottom);
      context.quadraticCurveTo(x, bottom, x, bottom - corner);
      context.lineTo(x, y + corner);
      context.quadraticCurveTo(x, y, x + corner, y);
    }
    context.closePath();
    const fill = style.fill ?? (style.stroke === undefined ? DEFAULT_FILL : undefined);
    if (fill !== undefined) {
      context.fillStyle = fill;
      context.fill();
      this.painted = true;
    }
    if (style.stroke !== undefined) {
      context.strokeStyle = style.stroke;
      context.lineWidth = style.lineWidth ?? 1;
      context.stroke();
      this.painted = true;
    }
  }

  /**
   * Fill and / or stroke a circle. A style without fill or stroke fills white.
   * The radius is clamped at zero and non-finite radii are treated as zero, so
   * an empty circle is a no-op.
   */
  drawCircle(circle: Canvas2DCircle, style: Canvas2DShapeStyle = {}): void {
    const radius = Number.isFinite(circle.radius)
      ? Math.max(0, circle.radius)
      : 0;
    if (radius === 0) {
      return;
    }
    const context = this.context;
    const fill = style.fill ?? (style.stroke === undefined ? DEFAULT_FILL : undefined);
    context.beginPath();
    context.arc(circle.x, circle.y, radius, 0, Math.PI * 2);
    context.closePath();
    if (fill !== undefined) {
      context.fillStyle = fill;
      context.fill();
      this.painted = true;
    }
    if (style.stroke !== undefined) {
      context.strokeStyle = style.stroke;
      context.lineWidth = style.lineWidth ?? 1;
      context.stroke();
      this.painted = true;
    }
  }

  /**
   * Fill and / or stroke an axis-aligned ellipse. Radii are clamped at zero and
   * non-finite radii are treated as zero, so an empty ellipse is a no-op just
   * like `drawCircle`; the fill / stroke defaults match `drawRect`. Rotation is
   * intentionally not part of the contract.
   */
  drawEllipse(ellipse: Canvas2DEllipse, style: Canvas2DShapeStyle = {}): void {
    const radiusX = Number.isFinite(ellipse.radiusX)
      ? Math.max(0, ellipse.radiusX)
      : 0;
    const radiusY = Number.isFinite(ellipse.radiusY)
      ? Math.max(0, ellipse.radiusY)
      : 0;
    if (radiusX === 0 || radiusY === 0) {
      return;
    }
    const context = this.context;
    const fill = style.fill ?? (style.stroke === undefined ? DEFAULT_FILL : undefined);
    context.beginPath();
    context.ellipse(ellipse.x, ellipse.y, radiusX, radiusY, 0, 0, Math.PI * 2);
    context.closePath();
    if (fill !== undefined) {
      context.fillStyle = fill;
      context.fill();
      this.painted = true;
    }
    if (style.stroke !== undefined) {
      context.strokeStyle = style.stroke;
      context.lineWidth = style.lineWidth ?? 1;
      context.stroke();
      this.painted = true;
    }
  }

  /** Stroke a line between two logical points. */
  drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    style: Canvas2DShapeStyle = {},
  ): void {
    if (x1 === x2 && y1 === y2) {
      return;
    }
    const context = this.context;
    context.strokeStyle = style.stroke ?? DEFAULT_FILL;
    context.lineWidth = style.lineWidth ?? 1;
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
    this.painted = true;
  }

  /**
   * Draw a loaded image. A failed image (`ok: false`) is a no-op, so callers
   * keep their programmatic fallback already drawn instead of throwing.
   */
  drawImage(
    image: Canvas2DImage,
    x: number,
    y: number,
    width?: number,
    height?: number,
  ): void {
    if (!image.ok || image.element === null) {
      return;
    }
    const drawWidth = width ?? image.width;
    const drawHeight = height ?? image.height;
    if (drawWidth <= 0 || drawHeight <= 0) {
      return;
    }
    const source = image.element as unknown as CanvasImageSource;
    if (width === undefined && height === undefined) {
      this.context.drawImage(source, x, y);
    } else {
      this.context.drawImage(source, x, y, drawWidth, drawHeight);
    }
    this.painted = true;
  }

  /**
   * Load an image. Failures resolve instead of rejecting: the returned asset
   * has `ok: false`, zero dimensions and `drawImage` degrades to a no-op.
   */
  loadImage(src: string): Promise<Canvas2DImage> {
    return new Promise<Canvas2DImage>((resolve) => {
      const element = this.createImageElement();
      let settled = false;
      const finish = (ok: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        element.removeEventListener('load', onLoad);
        element.removeEventListener('error', onError);
        resolve({
          ok,
          width: ok ? Math.max(0, Math.round(element.width)) : 0,
          height: ok ? Math.max(0, Math.round(element.height)) : 0,
          element: ok ? element : null,
        });
      };
      const onLoad = (): void => finish(true);
      const onError = (): void => finish(false);
      element.addEventListener('load', onLoad);
      element.addEventListener('error', onError);
      try {
        element.src = src;
      } catch {
        finish(false);
      }
    });
  }

  private syncLoop(): void {
    const shouldRun = !this.destroyed && !this.explicitPaused && !this.hidden;
    if (shouldRun) {
      // A frame is already executing, so its `finally` owns the next request.
      // Requesting here would orphan that handle and double the loop.
      if (!this.inFrame && this.frameHandle === null) {
        this.lastTimestamp = null;
        this.running = true;
        this.frameHandle = this.scheduler.request(this.frame);
      }
      return;
    }
    if (this.frameHandle !== null) {
      this.scheduler.cancel(this.frameHandle);
      this.frameHandle = null;
    }
    this.lastTimestamp = null;
    if (!this.inFrame) {
      this.running = false;
    }
  }

  private readonly frame = (timestamp: number): void => {
    this.frameHandle = null;
    if (this.destroyed) {
      this.running = false;
      return;
    }
    if (this.explicitPaused || this.hidden) {
      this.running = false;
      return;
    }

    const previous = this.lastTimestamp;
    this.lastTimestamp = timestamp;
    const rawDelta = previous === null ? 0 : timestamp - previous;
    const delta = Math.min(Math.max(rawDelta, 0), this.maxDelta);
    this.clock.now += delta;
    this.running = true;
    this.inFrame = true;

    try {
      this.config.onUpdate?.(this.clock.now, delta);
    } finally {
      this.inFrame = false;
      const shouldContinue = !this.destroyed && !this.explicitPaused && !this.hidden;
      // Schedule before settling `ready`: a throwing onReady callback must not
      // leave the runtime alive in name only.
      if (shouldContinue && this.frameHandle === null) {
        this.frameHandle = this.scheduler.request(this.frame);
        this.running = true;
      } else if (!shouldContinue) {
        this.running = false;
      }
      if (!this.destroyed) {
        this.settleReady();
      }
    }
  };

  private settleReady(): void {
    if (this.readySettled || !this.painted) {
      return;
    }
    this.readySettled = true;
    const resolve = this.resolveReady;
    this.resolveReady = null;
    resolve?.();
    this.config.onReady?.();
  }

  private resize(): void {
    if (this.destroyed) {
      return;
    }
    const parent = this.config.parent;
    const width = Math.max(
      1,
      Math.round(parent.clientWidth || this.config.width || FALLBACK_WIDTH),
    );
    const height = Math.max(
      1,
      Math.round(parent.clientHeight || this.config.height || FALLBACK_HEIGHT),
    );
    const requestedRatio =
      this.config.devicePixelRatio ??
      (typeof window === 'undefined' ? 1 : window.devicePixelRatio);
    const ratio =
      Number.isFinite(requestedRatio) && requestedRatio > 0 ? requestedRatio : 1;

    if (
      width === this.widthValue &&
      height === this.heightValue &&
      ratio === this.pixelRatioValue &&
      this.canvas.width > 0
    ) {
      return;
    }

    this.widthValue = width;
    this.heightValue = height;
    this.pixelRatioValue = ratio;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
    // Reallocating the backing store discards its pixels in a real browser.
    // Do not claim a painted frame until something draws again.
    if (!this.readySettled) {
      this.painted = false;
    }
    // Keep every drawing helper in logical (CSS pixel) coordinates; the
    // backing store stays `devicePixelRatio` times larger.
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.config.onResize?.({ width, height });
  }

  private pointFromEvent(event: PointerEvent): Canvas2DPoint {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? this.widthValue / rect.width : 1;
    const scaleY = rect.height > 0 ? this.heightValue / rect.height : 1;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    this.config.onKeyDown?.(event);
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.config.onKeyUp?.(event);
  };

  private readonly handleOrientationChange = (): void => {
    this.resize();
  };

  private readonly handleVisibilityChange = (): void => {
    const hidden = document.visibilityState === 'hidden';
    if (hidden === this.hidden) {
      return;
    }
    this.hidden = hidden;
    this.lastTimestamp = null;
    this.syncLoop();
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    // Keep move / up events coming when the pointer leaves the canvas during
    // a drag. Synthetic events and older environments may reject the capture.
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is an enhancement; the callbacks still work without it.
    }
    this.config.onPointerDown?.(this.pointFromEvent(event), event);
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    this.config.onPointerMove?.(this.pointFromEvent(event), event);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    try {
      this.canvas.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer was not captured (cancel, synthetic event or no support).
    }
    this.config.onPointerUp?.(this.pointFromEvent(event), event);
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    // A cancelled touch should release the same game input as a pointer up.
    this.handlePointerUp(event);
  };

  private readonly handlePointerLeave = (event: PointerEvent): void => {
    this.config.onPointerLeave?.(this.pointFromEvent(event), event);
  };
}

/** Mount the runtime; equivalent to `new Canvas2DRuntime(config)`. */
export function createCanvas2D(config: Canvas2DConfig): Canvas2DRuntime {
  return new Canvas2DRuntime(config);
}
