// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCanvas2D,
  cssColor,
  type Canvas2DRuntime,
  type Canvas2DShapeStyle,
  type Canvas2DTextStyle,
} from '../../engine/canvas2d';
import type { Game2048Snapshot } from './engine';
import { COLORS, FALLBACK_TILE, TILE_STYLES } from './palette';
import { Game2048Scene } from './scene';

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface RoundedCall {
  readonly rect: Rect;
  readonly radius: number;
  readonly style: Canvas2DShapeStyle;
}

interface TextCall {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly style: Canvas2DTextStyle;
}

function createRuntime(width = 480, height = 480) {
  const calls = {
    clear: [] as Array<string | undefined>,
    rounded: [] as RoundedCall[],
    text: [] as TextCall[],
  };
  const runtime = {
    width,
    height,
    clear: vi.fn((color?: string): void => {
      calls.clear.push(color);
    }),
    drawRoundedRect: vi.fn(
      (
        rect: Rect,
        radius: number,
        style: Canvas2DShapeStyle = {},
      ): void => {
        calls.rounded.push({ rect: { ...rect }, radius, style: { ...style } });
      },
    ),
    drawText: vi.fn(
      (
        text: string,
        x: number,
        y: number,
        style: Canvas2DTextStyle = {},
      ): void => {
        calls.text.push({ text, x, y, style: { ...style } });
      },
    ),
    drawRect: vi.fn(),
  };
  return { runtime, api: runtime as unknown as Canvas2DRuntime, calls };
}

function snapshot(
  board: readonly (readonly (number | null)[])[],
): Game2048Snapshot {
  return { size: 4, board, score: 0, status: 'playing' };
}

const FIXED_BOARD = [
  [2, 4, 8, 16],
  [32, 64, 128, 256],
  [512, 1024, 2048, null],
  [null, null, null, null],
] as const;

const TEXT_FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

function findRounded(
  calls: readonly RoundedCall[],
  predicate: (call: RoundedCall) => boolean,
): RoundedCall {
  const call = calls.find(predicate);
  if (!call) {
    throw new Error('Expected a matching drawRoundedRect call');
  }
  return call;
}

function findText(calls: readonly TextCall[], text: string): TextCall {
  const call = calls.find((candidate) => candidate.text === text);
  if (!call) {
    throw new Error(`Expected a drawText call for ${text}`);
  }
  return call;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('2048 scene drawing', () => {
  it('paints the frame, board, fixed tiles and text through the runtime', () => {
    const { api, calls } = createRuntime();
    const scene = new Game2048Scene();
    scene.attach(api);
    calls.clear.length = 0;
    calls.rounded.length = 0;
    calls.text.length = 0;
    scene.render(snapshot(FIXED_BOARD));

    expect(calls.clear.at(-1)).toBe(cssColor(COLORS.canvas));
    expect(calls.rounded).toHaveLength(30);
    expect(calls.text).toHaveLength(11);

    const frame = calls.rounded[0];
    expect(frame?.rect).toEqual({ x: 9, y: 9, width: 462, height: 462 });
    expect(frame?.radius).toBeCloseTo(24.8);
    expect(frame?.style).toEqual({ fill: cssColor(COLORS.frame) });

    const board = calls.rounded[1];
    expect(board?.rect).toEqual({ x: 26, y: 26, width: 428, height: 428 });
    expect(board?.radius).toBeCloseTo(18);
    expect(board?.style).toEqual({ fill: cssColor(COLORS.board) });

    const tileTwo = findRounded(
      calls.rounded,
      (call) => call.style.fill === cssColor(TILE_STYLES[2]?.fill ?? 0),
    );
    expect(tileTwo.rect.x).toBeCloseTo(30.28);
    expect(tileTwo.rect.y).toBeCloseTo(30.28);
    expect(tileTwo.rect.width).toBeCloseTo(98.44);
    expect(tileTwo.rect.height).toBeCloseTo(98.44);
    expect(tileTwo.radius).toBeCloseTo(10);
    expect(tileTwo.style).toEqual({ fill: cssColor(TILE_STYLES[2]?.fill ?? 0) });

    const tileStroke = calls.rounded.find(
      (call) => call.style.stroke === cssColor(COLORS.highlight, 0.14),
    );
    expect(tileStroke?.rect).toEqual(tileTwo.rect);
    expect(tileStroke?.style.lineWidth).toBe(1);
    expect(
      calls.rounded.filter(
        (call) => call.style.stroke === cssColor(COLORS.highlight, 0.14),
      ),
    ).toHaveLength(11);

    const empty = findRounded(
      calls.rounded,
      (call) =>
        call.style.fill === cssColor(COLORS.empty) &&
        Math.abs(call.rect.x - 351.28) < 0.001,
    );
    expect(empty.rect.y).toBeCloseTo(244.28);
    expect(
      calls.rounded.filter((call) => call.style.fill === cssColor(COLORS.empty)),
    ).toHaveLength(5);

    const textTwo = findText(calls.text, '2');
    expect(textTwo.x).toBeCloseTo(79.5);
    expect(textTwo.y).toBeCloseTo(79.5);
    expect(textTwo.style.color).toBe(cssColor(TILE_STYLES[2]?.text ?? 0));
    expect(textTwo.style.font).toBe(`bold 35px ${TEXT_FONT}`);
    expect(textTwo.style.align).toBe('center');
    expect(textTwo.style.baseline).toBe('middle');

    const text128 = findText(calls.text, '128');
    expect(text128.style.font).toBe(`bold 30px ${TEXT_FONT}`);
    const text1024 = findText(calls.text, '1024');
    expect(text1024.style.font).toBe(`bold 26px ${TEXT_FONT}`);

    const border = calls.rounded.at(-1);
    expect(border?.rect).toEqual(frame?.rect);
    expect(border?.radius).toBeCloseTo(24.8);
    expect(border?.style).toEqual({
      stroke: cssColor(COLORS.border, 0.9),
      lineWidth: 1,
    });
  });

  it('draws an empty 4x4 board before the first snapshot', () => {
    const { api, calls } = createRuntime();
    const scene = new Game2048Scene();
    scene.attach(api);

    expect(calls.clear).toHaveLength(1);
    expect(calls.text).toHaveLength(0);
    expect(calls.rounded).toHaveLength(19);
    expect(
      calls.rounded.filter((call) => call.style.fill === cssColor(COLORS.empty)),
    ).toHaveLength(16);
    expect(calls.rounded.at(-1)?.style.stroke).toBe(
      cssColor(COLORS.border, 0.9),
    );
  });

  it('keeps the fallback tile style for values beyond the palette', () => {
    const { api, calls } = createRuntime();
    const scene = new Game2048Scene();
    scene.attach(api);
    scene.render(
      snapshot([
        [4096, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
      ]),
    );

    const fallback = findRounded(
      calls.rounded,
      (call) => call.style.fill === cssColor(FALLBACK_TILE.fill),
    );
    expect(fallback.rect.x).toBeCloseTo(30.28);
    const text = findText(calls.text, '4096');
    expect(text.style.color).toBe(cssColor(FALLBACK_TILE.text));
  });

  it('repaints immediately on render and resize, and leaves update idle when clean', () => {
    const { api, calls } = createRuntime();
    const scene = new Game2048Scene();
    scene.attach(api);
    expect(calls.clear).toHaveLength(1);

    scene.render(snapshot(FIXED_BOARD));
    expect(calls.clear).toHaveLength(2);
    expect(calls.text).toHaveLength(11);

    scene.update(16, 16);
    expect(calls.clear).toHaveLength(2);

    const offset = calls.rounded.length;
    scene.resize({ width: 320, height: 320 });
    expect(calls.clear).toHaveLength(3);
    const resizedFrame = calls.rounded[offset];
    expect(resizedFrame?.rect).toEqual({ x: 7, y: 7, width: 306, height: 306 });
    expect(resizedFrame?.radius).toBeCloseTo(17.18);
    expect(calls.text).toHaveLength(22);
  });
});

describe('2048 scene contract', () => {
  it('exposes the shared scene contract with inert input hooks', () => {
    const methods = [
      'attach',
      'update',
      'resize',
      'keyDown',
      'keyUp',
      'pointerDown',
      'pointerMove',
      'pointerUp',
      'pointerLeave',
      'notifyReady',
      'render',
      'destroy',
    ] as const;
    for (const method of methods) {
      expect(typeof Game2048Scene.prototype[method], method).toBe('function');
    }

    const { api, calls } = createRuntime();
    const scene = new Game2048Scene();
    scene.attach(api);
    scene.render(snapshot(FIXED_BOARD));
    const before = calls.rounded.length;
    const point = { x: 1, y: 2 };
    const event = new Event('keydown') as KeyboardEvent;
    const pointer = new Event('pointerdown') as PointerEvent;
    scene.keyDown(event);
    scene.keyUp(event);
    scene.pointerDown(point, pointer);
    scene.pointerMove(point, pointer);
    scene.pointerUp(point, pointer);
    scene.pointerLeave(point, pointer);
    expect(calls.rounded).toHaveLength(before);
    expect(calls.text).toHaveLength(11);
  });

  it('fires the compatible onReady callback only after painting and only once', () => {
    const { api } = createRuntime();
    const onReady = vi.fn();
    const scene = new Game2048Scene({ onReady });
    expect(() => new Game2048Scene()).not.toThrow();

    scene.notifyReady();
    expect(onReady).not.toHaveBeenCalled();

    scene.attach(api);
    scene.notifyReady();
    expect(onReady).toHaveBeenCalledTimes(1);

    scene.notifyReady();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('becomes ready after the runtime paints its first frame', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    let nextHandle = 1;
    const pending = new Map<number, FrameRequestCallback>();
    const scheduler = {
      request: vi.fn((callback: FrameRequestCallback): number => {
        const handle = nextHandle;
        nextHandle += 1;
        pending.set(handle, callback);
        return handle;
      }),
      cancel: vi.fn((handle: number): void => {
        pending.delete(handle);
      }),
    };
    const frame = (timestamp: number): void => {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) {
        callback(timestamp);
      }
    };
    const context = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'start' as CanvasTextAlign,
      textBaseline: 'alphabetic' as CanvasTextBaseline,
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      fillText: vi.fn(),
    };
    const onReady = vi.fn();
    const scene = new Game2048Scene({ onReady });
    const runtime = createCanvas2D({
      parent,
      width: 320,
      height: 240,
      devicePixelRatio: 1,
      createContext: () => context as unknown as CanvasRenderingContext2D,
      requestFrame: scheduler.request,
      cancelFrame: scheduler.cancel,
      onResize: (size) => scene.resize(size),
      onUpdate: (time, delta) => scene.update(time, delta),
      onReady: () => scene.notifyReady(),
    });
    try {
      scene.attach(runtime);
      expect(onReady).not.toHaveBeenCalled();

      frame(16);
      expect(onReady).toHaveBeenCalledTimes(1);
      expect(context.fillRect).toHaveBeenCalled();

      scene.render(snapshot(FIXED_BOARD));
      expect(context.fillText).toHaveBeenCalledWith('2', expect.any(Number), expect.any(Number));

      frame(32);
      expect(onReady).toHaveBeenCalledTimes(1);
    } finally {
      scene.destroy();
      runtime.destroy();
    }
  });

  it('stops drawing and notifying after an idempotent destroy', () => {
    const { api, calls } = createRuntime();
    const onReady = vi.fn();
    const scene = new Game2048Scene({ onReady });
    scene.attach(api);
    scene.render(snapshot(FIXED_BOARD));
    const clears = calls.clear.length;
    const rounded = calls.rounded.length;

    scene.destroy();
    scene.destroy();
    scene.notifyReady();
    scene.render(snapshot(FIXED_BOARD));
    scene.resize({ width: 100, height: 100 });
    scene.update(48, 16);
    scene.keyDown(new Event('keydown') as KeyboardEvent);

    expect(onReady).not.toHaveBeenCalled();
    expect(calls.clear).toHaveLength(clears);
    expect(calls.rounded).toHaveLength(rounded);
  });
});

describe('2048 Canvas 2D migration source guard', () => {
  const DIR = resolve(process.cwd(), 'src', 'games', '2048');

  function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  }

  function readComments(file: string): string {
    return [
      ...readFileSync(join(DIR, file), 'utf8').matchAll(
        /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
      ),
    ]
      .map((match) => match[0])
      .join('\n');
  }

  it('keeps every 2048 non-test source comment free of Phaser wording', () => {
    const files = readdirSync(DIR).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const comments = readComments(file);
      expect(comments, file).not.toMatch(/phaser/i);
    }
  });

  it('keeps every 2048 source free of legacy Phaser adapter references', () => {
    const files = readdirSync(DIR).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    const legacyAdapter = new RegExp(
      ['phaser', '2d|create', 'Phaser', '2DGame'].join(''),
    );
    for (const file of files) {
      const source = stripComments(readFileSync(join(DIR, file), 'utf8'));
      expect(source, file).not.toMatch(
        /(?:from|import|require\()\s*\(?\s*['"]phaser['"]/,
      );
      expect(source, file).not.toMatch(legacyAdapter);
    }
  });

  it('dynamically imports only the Canvas 2D runtime and the scene in the view', () => {
    const source = stripComments(readFileSync(join(DIR, 'view.ts'), 'utf8'));
    const dynamicImports = [
      ...source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((match) => match[1]);
    expect(dynamicImports).toEqual(['../../engine/canvas2d', './scene']);

    const staticValueImports = [
      ...source.matchAll(/^import\s+(?!type\b)[^;]+from\s+['"]([^'"]+)['"]/gm),
    ].map((match) => match[1]);
    expect(staticValueImports).not.toContain('../../engine/canvas2d');
    expect(staticValueImports).not.toContain('./scene');
    expect(source).not.toMatch(/\brenderer\b/u);
  });
});
