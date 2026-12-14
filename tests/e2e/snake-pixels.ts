import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openSnake, readState, readStatus, startGame } from './snake-helpers';

/**
 * Shared canvas-pixel sampling and assertions for Snake.
 *
 * Snake renders through the Canvas 2D runtime: a real browser 2D context
 * composites the board, translucent snake body, eyes, fruit, leaf and grid
 * into the canvas backing store. The helpers here read those final pixels
 * instead of trusting the engine state or draw calls, so all three Playwright
 * projects (desktop Chromium, Pixel 7 and mobile-webkit) exercise the same
 * assertions through `defineSnakePixelCases()`.
 *
 * Pure helpers accept a plain `{ width, height, data }` RGBA buffer so
 * `tests/unit/snake-pixels.test.ts` can lock the color counting, compositing,
 * signature and no-skip contracts without launching a browser.
 */

/** Selector for the Snake canvas inside the board container. */
export const SNAKE_BOARD_CANVAS_SELECTOR = '[data-testid="snake-board"] canvas';
/** Deterministic first fruit used by the READY and eat assertions. */
export const SNAKE_FIXED_FOOD = '11,10';
/** A fruit far from the opening tick, so the snake moves without eating. */
export const SNAKE_MOVE_FOOD = '0,0';
/** Debug seed that makes the post-eat replacement fruit deterministic. */
export const SNAKE_DEBUG_SEED = 7;

/**
 * Snake's scene palette, kept byte-for-byte equal to `COLORS` in
 * `src/games/snake/scene.ts`. The unit test parses the scene source and fails
 * when either side drifts.
 */
export const SNAKE_PALETTE = {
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

/** Alpha the scene uses for every body segment except the opaque head cell. */
export const SNAKE_BODY_ALPHA = 0.92;

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type RgbInput = number | Rgb;

/** RGBA bytes in row-major order, straight from `CanvasRenderingContext2D.getImageData`. */
export interface SnakeCanvasImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface PixelMatchOptions {
  /** Maximum absolute difference allowed per RGB channel; defaults to exact matching. */
  readonly tolerance?: number;
  /** Minimum alpha (1..255) a pixel needs to participate; defaults to 1. */
  readonly minAlpha?: number;
}

export interface PaletteTarget {
  readonly color: RgbInput;
  readonly tolerance?: number;
}

export type PaletteTargetInput = RgbInput | PaletteTarget;
export type PaletteSpec = Readonly<Record<string, PaletteTargetInput>>;

export interface EncodedSnakeCanvasImage {
  readonly width: number;
  readonly height: number;
  readonly base64: string;
}

export interface StableSnakeCanvasOptions {
  /** How long to wait for two identical painted samples; defaults to 10 seconds. */
  readonly timeout?: number;
  /** Delay between canvas samples in milliseconds; defaults to 50 ms. */
  readonly interval?: number;
}

/** Convert a `0xRRGGBB` scene color to its RGB channels. */
export function rgb(color: number): Rgb {
  const value = Number.isFinite(color) ? Math.floor(color) & 0xffffff : 0;
  return {
    r: (value >> 16) & 0xff,
    g: (value >> 8) & 0xff,
    b: value & 0xff,
  };
}

function channel(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(255, Math.max(0, Math.round(value)));
}

/** Accept either a `0xRRGGBB` number or an already split RGB triple. */
export function toRgb(color: RgbInput): Rgb {
  if (typeof color === 'number') {
    return rgb(color);
  }
  return {
    r: channel(color.r),
    g: channel(color.g),
    b: channel(color.b),
  };
}

/** Canonical `r,g,b` histogram key. */
export function rgbKey(color: RgbInput): string {
  const value = toRgb(color);
  return `${value.r},${value.g},${value.b}`;
}

/** Interpolate two RGB colors with the same clamped/rounded math as the scene. */
export function lerpRgb(from: RgbInput, to: RgbInput, t: number): Rgb {
  const start = toRgb(from);
  const end = toRgb(to);
  const clamped = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  return {
    r: Math.round(start.r + (end.r - start.r) * clamped),
    g: Math.round(start.g + (end.g - start.g) * clamped),
    b: Math.round(start.b + (end.b - start.b) * clamped),
  };
}

/**
 * Composite a fill color over an opaque background with the Canvas 2D
 * source-over formula. The scene draws the snake body at alpha 0.92 over the
 * board, so the pixels that reach `getImageData` are the composited values,
 * not the raw palette entries.
 */
export function compositeOver(
  foreground: RgbInput,
  alpha: number,
  background: RgbInput,
): Rgb {
  const source = toRgb(foreground);
  const destination = toRgb(background);
  const clamped = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  const mix = (front: number, back: number): number =>
    Math.round(front * clamped + back * (1 - clamped));
  return {
    r: mix(source.r, destination.r),
    g: mix(source.g, destination.g),
    b: mix(source.b, destination.b),
  };
}

/**
 * Final RGB of one snake body segment at index `segmentIndex` of
 * `segmentCount`, as composited over the board. The scene draws the head cell's
 * underlying body rectangle opaque and every later segment at alpha 0.92.
 */
export function snakeBodyTarget(
  segmentIndex: number,
  segmentCount: number,
  backgroundColor: RgbInput = SNAKE_PALETTE.board,
): Rgb {
  const lastIndex = Math.max(1, segmentCount - 1);
  const t = segmentIndex / lastIndex;
  const base = lerpRgb(SNAKE_PALETTE.bodyStart, SNAKE_PALETTE.bodyEnd, t);
  const alpha = segmentIndex === 0 ? 1 : SNAKE_BODY_ALPHA;
  return compositeOver(base, alpha, backgroundColor);
}

function declaredPixels(image: SnakeCanvasImage): number {
  return (
    Math.max(0, Math.floor(image.width)) *
    Math.max(0, Math.floor(image.height))
  );
}

function readablePixels(image: SnakeCanvasImage): number {
  return Math.min(declaredPixels(image), Math.floor(image.data.length / 4));
}

function pixelOffset(index: number): number {
  return index * 4;
}

function resolveTolerance(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}

function resolveMinAlpha(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 1;
  }
  return Math.min(255, Math.max(1, Math.floor(value)));
}

function paletteParts(input: PaletteTargetInput): {
  color: Rgb;
  tolerance: number | undefined;
} {
  if (typeof input === 'number') {
    return { color: rgb(input), tolerance: undefined };
  }
  if ('color' in input) {
    return { color: toRgb(input.color), tolerance: input.tolerance };
  }
  return { color: toRgb(input), tolerance: undefined };
}

/**
 * Exact RGB histogram of every visible pixel (`alpha > 0`). Fully transparent
 * pixels are skipped so an unpainted canvas reads as an empty histogram
 * instead of a black one. Keys are `r,g,b`.
 */
export function countColors(image: SnakeCanvasImage): Record<string, number> {
  const counts: Record<string, number> = {};
  const total = readablePixels(image);
  for (let index = 0; index < total; index += 1) {
    const offset = pixelOffset(index);
    const alpha = image.data[offset + 3] ?? 0;
    if (alpha === 0) {
      continue;
    }
    const red = image.data[offset] ?? 0;
    const green = image.data[offset + 1] ?? 0;
    const blue = image.data[offset + 2] ?? 0;
    const key = `${red},${green},${blue}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Count visible pixels whose RGB channels all lie within `tolerance` of `target`. */
export function countPixelMatches(
  image: SnakeCanvasImage,
  target: RgbInput,
  options: PixelMatchOptions = {},
): number {
  const wanted = toRgb(target);
  const tolerance = resolveTolerance(options.tolerance);
  const minAlpha = resolveMinAlpha(options.minAlpha);
  const total = readablePixels(image);
  let matches = 0;
  for (let index = 0; index < total; index += 1) {
    const offset = pixelOffset(index);
    const alpha = image.data[offset + 3] ?? 0;
    if (alpha < minAlpha) {
      continue;
    }
    const red = image.data[offset] ?? 0;
    const green = image.data[offset + 1] ?? 0;
    const blue = image.data[offset + 2] ?? 0;
    if (
      Math.abs(red - wanted.r) <= tolerance &&
      Math.abs(green - wanted.g) <= tolerance &&
      Math.abs(blue - wanted.b) <= tolerance
    ) {
      matches += 1;
    }
  }
  return matches;
}

/**
 * Share of the declared canvas area that matches a color within tolerance.
 * Empty or zero-sized canvases return 0, never `NaN` or a truthy value.
 */
export function colorShare(
  image: SnakeCanvasImage,
  target: RgbInput,
  options: PixelMatchOptions = {},
): number {
  const total = declaredPixels(image);
  if (total === 0) {
    return 0;
  }
  return countPixelMatches(image, target, options) / total;
}

/** Count matching pixels for every named palette entry. */
export function paletteCounts(
  image: SnakeCanvasImage,
  palette: PaletteSpec,
  options: PixelMatchOptions = {},
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [name, input] of Object.entries(palette)) {
    const parts = paletteParts(input);
    counts[name] = countPixelMatches(image, parts.color, {
      tolerance: parts.tolerance ?? options.tolerance,
      minAlpha: options.minAlpha,
    });
  }
  return counts;
}

/** Share of the declared canvas area for every named palette entry. */
export function paletteShares(
  image: SnakeCanvasImage,
  palette: PaletteSpec,
  options: PixelMatchOptions = {},
): Record<string, number> {
  const counts = paletteCounts(image, palette, options);
  const total = declaredPixels(image);
  const shares: Record<string, number> = {};
  for (const [name, count] of Object.entries(counts)) {
    shares[name] = total === 0 ? 0 : count / total;
  }
  return shares;
}

/** True when the canvas has no pixel with alpha > 0 (unpainted or transparent). */
export function isCanvasEmpty(image: SnakeCanvasImage): boolean {
  const total = readablePixels(image);
  for (let index = 0; index < total; index += 1) {
    const alpha = image.data[pixelOffset(index) + 3] ?? 0;
    if (alpha > 0) {
      return false;
    }
  }
  return true;
}

/**
 * Spatial signature of a canvas buffer: FNV-1a over dimensions, byte length and
 * every RGBA byte in scan order. Unlike a color histogram this changes when a
 * snake of the same length simply moves, because pixel positions are part of
 * the signature.
 */
export function pixelSignature(image: SnakeCanvasImage): string {
  let hash = 0x811c9dc5;
  const mix = (byte: number): void => {
    hash = Math.imul(hash ^ (byte & 0xff), 0x01000193) >>> 0;
  };
  for (const value of [image.width, image.height, image.data.length]) {
    mix(value);
    mix(value >>> 8);
    mix(value >>> 16);
    mix(value >>> 24);
  }
  const length = Math.min(image.data.length, readablePixels(image) * 4);
  for (let index = 0; index < length; index += 1) {
    mix(image.data[index] ?? 0);
  }
  return `${image.width}x${image.height}:${hash.toString(16).padStart(8, '0')}`;
}

/** Decode the compact base64 payload returned by `page.evaluate`. */
export function decodeCanvasImage(raw: EncodedSnakeCanvasImage): SnakeCanvasImage {
  return {
    width: raw.width,
    height: raw.height,
    data: new Uint8Array(Buffer.from(raw.base64, 'base64')),
  };
}

/**
 * Read the Snake canvas backing store through its real 2D context. The bytes
 * are encoded as base64 inside the page so large DPR screenshots do not
 * serialize millions of JSON numbers across the Playwright bridge.
 */
export async function readSnakeCanvasPixels(
  page: Page,
): Promise<SnakeCanvasImage> {
  const raw = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="snake-board"] canvas',
    );
    if (!canvas) {
      throw new Error('Snake canvas is missing');
    }
    if (canvas.width <= 0 || canvas.height <= 0) {
      throw new Error('Snake canvas has no backing-store pixels');
    }
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Snake canvas is not a 2D canvas');
    }
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const bytes = image.data;
    const chunks: string[] = [];
    const chunkSize = 0x2000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const end = Math.min(bytes.length, offset + chunkSize);
      let binary = '';
      for (let index = offset; index < end; index += 1) {
        binary += String.fromCharCode(bytes[index] ?? 0);
      }
      chunks.push(binary);
    }
    return {
      width: image.width,
      height: image.height,
      base64: btoa(chunks.join('')),
    };
  });
  return decodeCanvasImage(raw);
}

/**
 * Wait until two consecutive non-blank samples have the same spatial
 * signature, then return the second image. A canvas that stays transparent or
 * never repeats fails with a timeout instead of returning an empty buffer.
 */
export async function readStableSnakeCanvas(
  page: Page,
  { timeout = 10_000, interval = 50 }: StableSnakeCanvasOptions = {},
): Promise<SnakeCanvasImage> {
  const deadline = Date.now() + timeout;
  let previousSignature: string | null = null;
  let sawPaintedSample = false;
  for (;;) {
    const image = await readSnakeCanvasPixels(page);
    if (isCanvasEmpty(image)) {
      previousSignature = null;
    } else {
      sawPaintedSample = true;
      const signature = pixelSignature(image);
      if (signature === previousSignature) {
        return image;
      }
      previousSignature = signature;
    }
    if (Date.now() >= deadline) {
      const detail = sawPaintedSample
        ? 'the painted frames never repeated'
        : 'every sample was fully transparent, so the canvas never painted';
      throw new Error(
        `Snake canvas did not render two identical painted samples within ${timeout} ms: ${detail}`,
      );
    }
    await new Promise<void>((resolve) => setTimeout(resolve, interval));
  }
}

const PALETTE_TOLERANCE = 12;
const BODY_TOLERANCE = 6;
const LEAF_TOLERANCE = 24;
const MIN_BOARD_SHARE = 0.3;
const MIN_HEAD_SHARE = 0.0002;
const MIN_BODY_SHARE = 0.0002;
const MIN_FRUIT_SHARE = 0.0001;

async function openSnakeFixedTicks(
  page: Page,
  options: { readonly food: string; readonly ticks: number },
): Promise<void> {
  const params = new URLSearchParams({
    debug: '1',
    food: options.food,
    seed: String(SNAKE_DEBUG_SEED),
    ticks: String(options.ticks),
  });
  await page.goto(`/#/games/snake?${params.toString()}`);
  await expect(page.locator(SNAKE_BOARD_CANVAS_SELECTOR)).toBeVisible();
  await expect.poll(() => readStatus(page)).toBe('ready');
}

async function startFixedTicks(page: Page, ticks: number): Promise<void> {
  await startGame(page);
  await expect(page.getByTestId('snake-game')).toHaveAttribute(
    'data-debug-ticks',
    String(ticks),
  );
}

/**
 * Register the shared Snake canvas-pixel cases. Desktop Chromium, Pixel 7 and
 * mobile-webkit spec files call this single function so the three projects
 * cannot drift apart or copy assertions.
 */
export function defineSnakePixelCases(): void {
  test.describe('snake canvas pixels', () => {
    test('paints the READY board, snake head/body and fixed fruit on the canvas', async ({
      page,
    }) => {
      await openSnake(page, { food: SNAKE_FIXED_FOOD });
      const image = await readStableSnakeCanvas(page);
      const state = await readState(page);

      expect(state.status).toBe('ready');
      expect(state.food).toEqual({ x: 11, y: 10 });
      expect(state.snake.length).toBeGreaterThan(2);

      expect(
        colorShare(image, SNAKE_PALETTE.board),
        'READY canvas should paint the board base color',
      ).toBeGreaterThan(MIN_BOARD_SHARE);
      expect(
        colorShare(image, SNAKE_PALETTE.head, { tolerance: PALETTE_TOLERANCE }),
        'READY canvas should paint the snake head',
      ).toBeGreaterThan(MIN_HEAD_SHARE);

      for (let index = 1; index < state.snake.length; index += 1) {
        const segment = state.snake[index];
        expect(segment, `READY snake should have body segment ${index}`).toBeDefined();
        expect(
          colorShare(image, snakeBodyTarget(index, state.snake.length), {
            tolerance: BODY_TOLERANCE,
          }),
          `READY canvas should paint translucent snake body segment ${index} at ${segment?.x},${segment?.y}`,
        ).toBeGreaterThan(MIN_BODY_SHARE);
      }

      expect(
        colorShare(image, SNAKE_PALETTE.food, { tolerance: PALETTE_TOLERANCE }),
        'READY canvas should paint the fixed fruit color',
      ).toBeGreaterThan(MIN_FRUIT_SHARE);
      expect(
        countPixelMatches(image, SNAKE_PALETTE.leaf, {
          tolerance: LEAF_TOLERANCE,
        }),
        'READY canvas should paint the fixed fruit leaf color',
      ).toBeGreaterThan(0);
      expect(
        colorShare(image, SNAKE_PALETTE.leaf, { tolerance: LEAF_TOLERANCE }),
        'READY canvas should reserve real pixels for the leaf',
      ).toBeGreaterThan(0);
    });

    test('moving the snake changes the canvas pixel signature', async ({ page }) => {
      await openSnakeFixedTicks(page, { food: SNAKE_MOVE_FOOD, ticks: 1 });
      const beforeImage = await readStableSnakeCanvas(page);
      const beforeState = await readState(page);
      const beforeSignature = pixelSignature(beforeImage);

      await startFixedTicks(page, 1);

      const afterImage = await readStableSnakeCanvas(page);
      const afterState = await readState(page);
      expect(afterState.snake[0]).not.toEqual(beforeState.snake[0]);
      expect(afterState.score).toBe(0);
      expect(afterState.food).toEqual(beforeState.food);
      expect(
        pixelSignature(afterImage),
        'one snake tick should repaint the canvas at new cell positions',
      ).not.toBe(beforeSignature);
    });

    test('eating the fixed fruit changes the canvas pixel signature', async ({ page }) => {
      await openSnakeFixedTicks(page, { food: SNAKE_FIXED_FOOD, ticks: 1 });
      const beforeImage = await readStableSnakeCanvas(page);
      const beforeState = await readState(page);
      expect(beforeState.food).toEqual({ x: 11, y: 10 });
      expect(beforeState.snake).toHaveLength(3);
      const beforeSignature = pixelSignature(beforeImage);

      await startFixedTicks(page, 1);

      const afterImage = await readStableSnakeCanvas(page);
      const afterState = await readState(page);
      expect(afterState.score).toBe(10);
      expect(afterState.snake).toHaveLength(4);
      expect(afterState.snake[0]).toEqual({ x: 11, y: 10 });
      expect(afterState.food).not.toEqual({ x: 11, y: 10 });
      expect(
        pixelSignature(afterImage),
        'eating the fixed fruit should repaint the canvas with the new length and fruit',
      ).not.toBe(beforeSignature);
      expect(
        colorShare(afterImage, SNAKE_PALETTE.food, {
          tolerance: PALETTE_TOLERANCE,
        }),
        'the replacement fruit should still be painted after eating',
      ).toBeGreaterThan(MIN_FRUIT_SHARE);
    });
  });
}
