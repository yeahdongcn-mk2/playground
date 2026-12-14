import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SNAKE_BOARD_CANVAS_SELECTOR,
  SNAKE_BODY_ALPHA,
  SNAKE_PALETTE,
  colorShare,
  compositeOver,
  countColors,
  countPixelMatches,
  decodeCanvasImage,
  defineSnakePixelCases,
  isCanvasEmpty,
  lerpRgb,
  paletteCounts,
  paletteShares,
  pixelSignature,
  readSnakeCanvasPixels,
  rgb,
  snakeBodyTarget,
  type SnakeCanvasImage,
} from '../e2e/snake-pixels';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SNAKE_SCENE_SOURCE = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'scene.ts'),
  'utf8',
);
const SNAKE_PIXELS_SOURCE = readFileSync(
  join(ROOT, 'tests', 'e2e', 'snake-pixels.ts'),
  'utf8',
);

type Rgba = readonly [red: number, green: number, blue: number, alpha: number];

function filledImage(width: number, height: number, color: Rgba): SnakeCanvasImage {
  const data = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = color[0];
    data[offset + 1] = color[1];
    data[offset + 2] = color[2];
    data[offset + 3] = color[3];
  }
  return { width, height, data };
}

function pixelsImage(
  width: number,
  height: number,
  pixels: readonly Rgba[],
): SnakeCanvasImage {
  const data = new Uint8Array(width * height * 4);
  pixels.forEach((color, index) => {
    const offset = index * 4;
    data[offset] = color[0];
    data[offset + 1] = color[1];
    data[offset + 2] = color[2];
    data[offset + 3] = color[3];
  });
  return { width, height, data };
}

function readSceneColors(): Record<string, number> {
  const start = SNAKE_SCENE_SOURCE.indexOf('const COLORS = {');
  const end = SNAKE_SCENE_SOURCE.indexOf('} as const;', start);
  expect(start, 'scene.ts should declare COLORS').toBeGreaterThanOrEqual(0);
  expect(end, 'scene.ts COLORS should be an as-const object').toBeGreaterThan(start);
  const entries: Array<[string, number]> = [];
  for (const match of SNAKE_SCENE_SOURCE.slice(start, end).matchAll(
    /(\w+):\s*0x([0-9a-fA-F]{6})/g,
  )) {
    const key = match[1];
    const hex = match[2];
    if (key === undefined || hex === undefined) {
      continue;
    }
    entries.push([key, Number.parseInt(hex, 16)]);
  }
  return Object.fromEntries(entries);
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

describe('snake pixel color statistics', () => {
  it('counts opaque RGB pixels, skips transparent pixels and reports shares', () => {
    const image = pixelsImage(2, 2, [
      [255, 0, 0, 255],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      // Transparent pixels sometimes retain matching RGB bytes; they must not count.
      [255, 0, 0, 0],
    ]);

    expect(countColors(image)).toEqual({
      '255,0,0': 2,
      '0,255,0': 1,
    });
    expect(rgb(0xff0000)).toEqual({ r: 255, g: 0, b: 0 });
    expect(colorShare(image, 0xff0000)).toBe(0.5);
    expect(colorShare(image, 0x00ff00)).toBe(0.25);
    expect(colorShare(image, 0x0000ff)).toBe(0);
  });

  it('matches palette colors with per-channel tolerance and alpha gating', () => {
    const target = rgb(SNAKE_PALETTE.head);
    const image = pixelsImage(4, 1, [
      [target.r, target.g, target.b, 255],
      [target.r + 5, target.g - 4, target.b + 3, 255],
      [target.r + 20, target.g, target.b, 255],
      [target.r, target.g, target.b, 0],
    ]);

    expect(countPixelMatches(image, SNAKE_PALETTE.head)).toBe(1);
    expect(
      countPixelMatches(image, SNAKE_PALETTE.head, { tolerance: 6 }),
    ).toBe(2);
    expect(
      countPixelMatches(image, SNAKE_PALETTE.head, { tolerance: 50 }),
    ).toBe(3);
    expect(colorShare(image, SNAKE_PALETTE.head, { tolerance: 6 })).toBe(0.5);

    const palette = {
      exact: { color: SNAKE_PALETTE.head },
      loose: { color: SNAKE_PALETTE.head, tolerance: 6 },
      unrelated: SNAKE_PALETTE.food,
    };
    expect(paletteCounts(image, palette)).toEqual({
      exact: 1,
      loose: 2,
      unrelated: 0,
    });
    expect(paletteShares(image, palette)).toEqual({
      exact: 0.25,
      loose: 0.5,
      unrelated: 0,
    });
  });

  it('never treats empty, transparent or single-colour canvases as containing the palette', () => {
    const required = {
      board: SNAKE_PALETTE.board,
      head: SNAKE_PALETTE.head,
      body: snakeBodyTarget(1, 3),
      food: SNAKE_PALETTE.food,
      leaf: SNAKE_PALETTE.leaf,
    } as const;

    const empty: SnakeCanvasImage = {
      width: 0,
      height: 0,
      data: new Uint8Array(),
    };
    expect(isCanvasEmpty(empty)).toBe(true);
    expect(countColors(empty)).toEqual({});
    expect(colorShare(empty, SNAKE_PALETTE.board)).toBe(0);
    expect(paletteCounts(empty, required)).toEqual({
      board: 0,
      head: 0,
      body: 0,
      food: 0,
      leaf: 0,
    });
    expect(paletteShares(empty, required)).toEqual({
      board: 0,
      head: 0,
      body: 0,
      food: 0,
      leaf: 0,
    });

    const transparent = filledImage(3, 3, [0, 0, 0, 0]);
    expect(isCanvasEmpty(transparent)).toBe(true);
    expect(countColors(transparent)).toEqual({});
    expect(colorShare(transparent, 0x000000)).toBe(0);
    for (const share of Object.values(paletteShares(transparent, required))) {
      expect(share).toBe(0);
    }

    const clearOnly = filledImage(
      4,
      4,
      [0x07, 0x0b, 0x14, 255],
    );
    expect(isCanvasEmpty(clearOnly)).toBe(false);
    expect(colorShare(clearOnly, SNAKE_PALETTE.canvas)).toBe(1);
    const shares = paletteShares(clearOnly, required);
    for (const [name, share] of Object.entries(shares)) {
      expect(share, `${name} must be absent from a flat clear-colour canvas`).toBe(0);
    }
  });

  it('composites the translucent body over the board and tolerates anti-aliased rounding', () => {
    // bodyStart 0xa3e635 at alpha 0.92 over board 0x0b1526.
    expect(
      compositeOver(SNAKE_PALETTE.bodyStart, SNAKE_BODY_ALPHA, SNAKE_PALETTE.board),
    ).toEqual({ r: 151, g: 213, b: 52 });
    expect(compositeOver(SNAKE_PALETTE.bodyStart, 1, SNAKE_PALETTE.board)).toEqual({
      r: 163,
      g: 230,
      b: 53,
    });
    expect(lerpRgb(SNAKE_PALETTE.bodyStart, SNAKE_PALETTE.bodyEnd, 0.5)).toEqual({
      r: 120,
      g: 177,
      b: 34,
    });

    // Index 0 is the opaque head-cell underlay; later segments use alpha 0.92.
    expect(snakeBodyTarget(0, 3)).toEqual({ r: 163, g: 230, b: 53 });
    expect(snakeBodyTarget(1, 3)).toEqual({ r: 111, g: 165, b: 34 });
    expect(snakeBodyTarget(2, 3)).toEqual({ r: 72, g: 116, b: 17 });

    const composited = snakeBodyTarget(2, 3);
    const rawBodyEnd = rgb(SNAKE_PALETTE.bodyEnd);
    const image = pixelsImage(3, 1, [
      [composited.r, composited.g, composited.b, 255],
      // An anti-aliased/rounding deviation inside tolerance.
      [composited.r + 3, composited.g - 2, composited.b + 2, 255],
      // The uncomposited palette entry proves the body alpha is not ignored.
      [rawBodyEnd.r, rawBodyEnd.g, rawBodyEnd.b, 255],
    ]);
    expect(countPixelMatches(image, composited, { tolerance: 6 })).toBe(2);
  });

  it('builds a deterministic spatial signature that changes when pixels move', () => {
    const layoutA = pixelsImage(2, 1, [
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
    const layoutB = pixelsImage(2, 1, [
      [0, 0, 255, 255],
      [255, 0, 0, 255],
    ]);
    // Same RGB histogram, different positions: only a spatial signature sees the move.
    expect(countColors(layoutA)).toEqual(countColors(layoutB));
    expect(pixelSignature(layoutA)).not.toBe(pixelSignature(layoutB));
    expect(pixelSignature(layoutA)).toBe(pixelSignature(layoutA));

    const changed = pixelsImage(2, 1, [
      [255, 0, 1, 255],
      [0, 0, 255, 255],
    ]);
    expect(pixelSignature(changed)).not.toBe(pixelSignature(layoutA));

    const emptyA: SnakeCanvasImage = {
      width: 2,
      height: 1,
      data: new Uint8Array(8),
    };
    const emptyB: SnakeCanvasImage = {
      width: 2,
      height: 1,
      data: new Uint8Array(8),
    };
    expect(pixelSignature(emptyA)).toBe(pixelSignature(emptyB));
    expect(pixelSignature(emptyA)).not.toBe(pixelSignature(layoutA));
    expect(pixelSignature(emptyA)).toMatch(/^2x1:[0-9a-f]{8}$/);
  });

  it('decodes the base64 canvas payload into RGBA bytes', () => {
    const decoded = decodeCanvasImage({
      width: 1,
      height: 1,
      base64: Buffer.from([1, 2, 3, 255]).toString('base64'),
    });
    expect(decoded.width).toBe(1);
    expect(decoded.height).toBe(1);
    expect(Array.from(decoded.data)).toEqual([1, 2, 3, 255]);
    expect(isCanvasEmpty(decoded)).toBe(false);
  });
});

describe('snake pixel palette and shared case contract', () => {
  it('keeps the shared palette aligned with src/games/snake/scene.ts COLORS', () => {
    const sceneColors = readSceneColors();
    expect(sceneColors).toEqual({ ...SNAKE_PALETTE });
    expect(Object.keys(SNAKE_PALETTE).sort()).toEqual(
      Object.keys(sceneColors).sort(),
    );
  });

  it('exports the single shared case entry and sampling tools without skips or fixmes', () => {
    expect(typeof defineSnakePixelCases).toBe('function');
    expect(typeof readSnakeCanvasPixels).toBe('function');

    const source = stripComments(SNAKE_PIXELS_SOURCE);
    expect(source).toContain('export function defineSnakePixelCases(');
    expect(source).toContain(SNAKE_BOARD_CANVAS_SELECTOR);
    expect(source).toMatch(/\btest\.describe\(/);
    expect(source).toMatch(/\btest\(/);
    expect(source).not.toMatch(/\b(?:test|it|describe)\.(?:skip|fixme|only|skipIf)\b/);
    expect(source).not.toMatch(/\b(?:skip|fixme)\s*\(/);
    expect(source).not.toMatch(/\.only\s*\(/);
  });
});
