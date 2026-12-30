import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_PLACEHOLDER,
  REPORT_CARD_WIDTH,
  reportCardPngFilename,
  type ReportCard,
  type ReportCardRenderOptions,
} from '../../src/share/report-card';
import {
  REPORT_CARD_PNG_MIME,
  drawReportCard,
  exportReportCardPng,
} from '../../src/share/report-card-renderer';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'report-card-renderer.ts');

const VALID: ReportCard = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞',
  result: 'won',
  primaryNumber: 7,
  secondaryNumbers: [42, 0.5, 3],
  timeLabel: '2026-12-03 21:25',
  accent: '#f6c453',
};

interface FakeCanvasContext {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  beginPath(): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
}

/** Minimal 2D context stub that records every primitive the renderer uses. */
function createFakeContext(): {
  readonly context: CanvasRenderingContext2D;
  readonly calls: string[];
  readonly scales: Array<readonly [number, number]>;
} {
  const calls: string[] = [];
  const scales: Array<readonly [number, number]> = [];
  const context: FakeCanvasContext = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save() {
      calls.push('save');
    },
    restore() {
      calls.push('restore');
    },
    scale(x, y) {
      scales.push([x, y]);
      calls.push(`scale:${x},${y}`);
    },
    clearRect(x, y, width, height) {
      calls.push(`clearRect:${x},${y},${width},${height}`);
    },
    fillRect(x, y, width, height) {
      calls.push(`fillRect:${this.fillStyle}:${x},${y},${width},${height}`);
    },
    beginPath() {
      calls.push('beginPath');
    },
    arc(x, y, radius, start, end) {
      calls.push(`arc:${x},${y},${radius},${start},${end}`);
    },
    moveTo(x, y) {
      calls.push(`moveTo:${x},${y}`);
    },
    lineTo(x, y) {
      calls.push(`lineTo:${x},${y}`);
    },
    stroke() {
      calls.push(
        `stroke:${this.strokeStyle}:${this.lineWidth}:${this.globalAlpha}`,
      );
    },
    fillText(text, x, y) {
      // Text goes last so a label that itself contains ':' still round-trips.
      calls.push(
        `fillText:${this.fillStyle}:${this.font}:${this.globalAlpha}:${x},${y}:${text}`,
      );
    },
  };

  return {
    context: context as unknown as CanvasRenderingContext2D,
    calls,
    scales,
  };
}

interface FakeExportCanvasOptions {
  readonly withoutToBlob?: boolean;
  readonly toBlobNull?: boolean;
  readonly toBlobError?: boolean;
  readonly withoutContext?: boolean;
}

interface FakeExportCanvas {
  readonly canvas: HTMLCanvasElement;
  /** Every 2D drawing call, in order; used to build deterministic PNG bytes. */
  readonly calls: string[];
  readonly requestedSizes: Array<readonly [number, number]>;
  readonly toBlobTypes: string[];
  readonly toDataUrlTypes: string[];
}

/**
 * Fake offscreen canvas whose `toBlob` / `toDataURL` encode the recorded
 * drawing calls. Two exports are byte-identical only when they issued exactly
 * the same primitive calls, which makes determinism observable without a real
 * Canvas implementation.
 */
function createFakeExportCanvas(
  options: FakeExportCanvasOptions = {},
): FakeExportCanvas {
  const { context, calls } = createFakeContext();
  const requestedSizes: Array<readonly [number, number]> = [];
  const toBlobTypes: string[] = [];
  const toDataUrlTypes: string[] = [];

  const canvas: {
    width: number;
    height: number;
    getContext(kind: string): CanvasRenderingContext2D | null;
    toBlob?: (callback: BlobCallback, type?: string) => void;
    toDataURL(type?: string): string;
  } = {
    width: 0,
    height: 0,
    getContext() {
      return options.withoutContext === true ? null : context;
    },
    toBlob(callback, type) {
      toBlobTypes.push(type ?? '');
      if (options.toBlobError === true) {
        throw new Error('toBlob unavailable');
      }
      if (options.toBlobNull === true) {
        callback(null);
        return;
      }
      callback(new Blob([calls.join('\n')], { type: REPORT_CARD_PNG_MIME }));
    },
    toDataURL(type) {
      toDataUrlTypes.push(type ?? '');
      return `data:image/png;base64,${Buffer.from(calls.join('\n')).toString(
        'base64',
      )}`;
    },
  };

  if (options.withoutToBlob === true) {
    delete canvas.toBlob;
  }

  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    calls,
    requestedSizes,
    toBlobTypes,
    toDataUrlTypes,
  };
}

/** Inject one fake canvas while recording every requested export size. */
function useFakeCanvas(
  fixture: FakeExportCanvas,
): (width: number, height: number) => HTMLCanvasElement {
  return (width, height) => {
    fixture.requestedSizes.push([width, height]);
    return fixture.canvas;
  };
}

/** Draw one card on a fixed 1080 x 1440 fake canvas and return its calls. */
function drawCalls(
  card: ReportCard,
  options: ReportCardRenderOptions = {},
): string[] {
  const fixture = createFakeExportCanvas();
  fixture.canvas.width = REPORT_CARD_WIDTH;
  fixture.canvas.height = REPORT_CARD_HEIGHT;
  drawReportCard(fixture.canvas, card, options);
  return fixture.calls;
}

/** Text arguments of every recorded `fillText` call, in order. */
function drawnTexts(calls: readonly string[]): string[] {
  return calls
    .filter((call) => call.startsWith('fillText:'))
    .map((call) => call.split(':').slice(5).join(':'));
}

async function blobBytes(blob: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

describe('report card rendering', () => {
  it('draws every field of a valid contract card', () => {
    const calls = drawCalls(VALID);
    const texts = drawnTexts(calls);

    expect(texts).toContain(VALID.gameId);
    expect(texts).toContain(VALID.gameTitle);
    expect(texts).toContain('胜');
    expect(texts).toContain('7');
    expect(texts).toContain('42');
    expect(texts).toContain('0.5');
    expect(texts).toContain('3');
    expect(texts).toContain('NO.1');
    expect(texts).toContain('NO.2');
    expect(texts).toContain('NO.3');
    expect(texts).not.toContain('NO.4');
    expect(texts).toContain(VALID.timeLabel);
    expect(calls.some((call) => call.includes(`fillRect:${VALID.accent}:`))).toBe(
      true,
    );
    expect(calls.some((call) => call.includes(`stroke:${VALID.accent}:`))).toBe(
      true,
    );
  });

  it('changes the drawing when any single contract field changes', () => {
    const baseline = drawCalls(VALID);
    const variants: ReadonlyArray<readonly [string, ReportCard]> = [
      ['gameId', { ...VALID, gameId: 'snake' }],
      ['gameTitle', { ...VALID, gameTitle: '贪食蛇' }],
      ['result', { ...VALID, result: 'lost' }],
      ['primaryNumber', { ...VALID, primaryNumber: 8 }],
      ['secondaryNumbers', { ...VALID, secondaryNumbers: [1] }],
      ['timeLabel', { ...VALID, timeLabel: '刚刚' }],
      ['accent', { ...VALID, accent: '#ff0000' }],
    ];

    for (const [field, variant] of variants) {
      expect(drawCalls(variant), field).not.toEqual(baseline);
    }
  });

  it('normalises an unknown game and illegal fields before drawing', () => {
    const invalid = {
      ...VALID,
      gameId: 'asteroids',
      gameTitle: '   ',
      result: 'win',
      primaryNumber: -4,
      secondaryNumbers: [1, Number.NaN, 9, 12],
      timeLabel: '',
      accent: 'red',
    } as unknown as ReportCard;

    const calls = drawCalls(invalid);
    const texts = drawnTexts(calls);

    expect(texts).toContain('unknown');
    expect(texts).toContain(REPORT_CARD_PLACEHOLDER.gameTitle);
    expect(texts).toContain('结束');
    expect(texts).toContain(REPORT_CARD_PLACEHOLDER.timeLabel);
    // Supporting numbers are capped at three and the invalid middle one is 0.
    expect(texts).toContain('9');
    expect(texts).not.toContain('12');
    expect(texts).not.toContain('NO.4');
    expect(
      calls.some((call) =>
        call.includes(`fillRect:${REPORT_CARD_PLACEHOLDER.accent}:`),
      ),
    ).toBe(true);
  });

  it('draws the placeholder card for non-object input without throwing', () => {
    const placeholderCalls = drawCalls(REPORT_CARD_PLACEHOLDER);

    for (const input of [null, undefined, 42, 'card', []]) {
      expect(() => drawCalls(input as unknown as ReportCard)).not.toThrow();
      expect(drawCalls(input as unknown as ReportCard)).toEqual(placeholderCalls);
    }
  });

  it('scales the 1080x1440 design to the incoming canvas size', () => {
    const fixture = createFakeExportCanvas();
    fixture.canvas.width = 540;
    fixture.canvas.height = 720;

    drawReportCard(fixture.canvas, VALID);

    expect(fixture.calls[0]).toBe('save');
    expect(fixture.calls[1]).toBe('clearRect:0,0,540,720');
    expect(fixture.calls).toContain('scale:0.5,0.5');
    expect(fixture.calls[fixture.calls.length - 1]).toBe('restore');
  });

  it('draws at the design size when the canvas already matches it', () => {
    const calls = drawCalls(VALID);

    expect(calls).toContain('scale:1,1');
    expect(calls).toContain(
      `clearRect:0,0,${REPORT_CARD_WIDTH},${REPORT_CARD_HEIGHT}`,
    );
  });

  it('honours explicit render options over the canvas dimensions', () => {
    const calls = drawCalls(VALID, { width: 270, height: 360 });

    expect(calls).toContain('scale:0.25,0.25');
    expect(calls).toContain('clearRect:0,0,270,360');
  });

  it('falls back to the design size for a zero-sized canvas', () => {
    const fixture = createFakeExportCanvas();
    fixture.canvas.width = 0;
    fixture.canvas.height = 0;

    drawReportCard(fixture.canvas, VALID);

    expect(fixture.calls).toContain('scale:1,1');
    expect(fixture.calls).toContain(
      `clearRect:0,0,${REPORT_CARD_WIDTH},${REPORT_CARD_HEIGHT}`,
    );
  });

  it('rejects a canvas without a 2D context', () => {
    const fixture = createFakeExportCanvas({ withoutContext: true });
    fixture.canvas.width = REPORT_CARD_WIDTH;
    fixture.canvas.height = REPORT_CARD_HEIGHT;

    expect(() => drawReportCard(fixture.canvas, VALID)).toThrow(
      /2D canvas 上下文/,
    );
  });
});

describe('report card PNG export', () => {
  it('draws a 1080x1440 offscreen canvas and encodes it with toBlob', async () => {
    const fixture = createFakeExportCanvas();

    const blob = await exportReportCardPng(VALID, {
      createCanvas: useFakeCanvas(fixture),
    });

    expect(fixture.requestedSizes).toEqual([
      [REPORT_CARD_WIDTH, REPORT_CARD_HEIGHT],
    ]);
    expect(fixture.canvas.width).toBe(REPORT_CARD_WIDTH);
    expect(fixture.canvas.height).toBe(REPORT_CARD_HEIGHT);
    expect(fixture.calls).toContain('scale:1,1');
    expect(drawnTexts(fixture.calls)).toContain(VALID.gameTitle);
    expect(fixture.toBlobTypes).toEqual([REPORT_CARD_PNG_MIME]);
    expect(fixture.toDataUrlTypes).toEqual([]);
    expect(blob.type).toBe(REPORT_CARD_PNG_MIME);
  });

  it('exports byte-identical PNG output twice for the same input', async () => {
    const first = createFakeExportCanvas();
    const second = createFakeExportCanvas();

    const firstBlob = await exportReportCardPng(VALID, {
      createCanvas: useFakeCanvas(first),
    });
    const secondBlob = await exportReportCardPng(VALID, {
      createCanvas: useFakeCanvas(second),
    });

    expect(first.calls).toEqual(second.calls);
    expect(await blobBytes(firstBlob)).toEqual(await blobBytes(secondBlob));
  });

  it('changes the exported bytes when the card changes', async () => {
    const first = createFakeExportCanvas();
    const second = createFakeExportCanvas();

    const firstBlob = await exportReportCardPng(VALID, {
      createCanvas: useFakeCanvas(first),
    });
    const secondBlob = await exportReportCardPng(
      { ...VALID, primaryNumber: 8, accent: '#ff0000' },
      { createCanvas: useFakeCanvas(second) },
    );

    expect(await blobBytes(firstBlob)).not.toEqual(await blobBytes(secondBlob));
  });

  it('falls back to toDataURL when the canvas has no toBlob', async () => {
    const fixture = createFakeExportCanvas({ withoutToBlob: true });

    const blob = await exportReportCardPng(VALID, {
      createCanvas: useFakeCanvas(fixture),
    });

    expect(fixture.toBlobTypes).toEqual([]);
    expect(fixture.toDataUrlTypes).toEqual([REPORT_CARD_PNG_MIME]);
    expect(await blobBytes(blob)).toEqual(
      Array.from(Buffer.from(fixture.calls.join('\n'))),
    );
  });

  it('falls back to toDataURL when toBlob returns null', async () => {
    const fixture = createFakeExportCanvas({ toBlobNull: true });

    const blob = await exportReportCardPng(VALID, {
      createCanvas: useFakeCanvas(fixture),
    });

    expect(fixture.toBlobTypes).toEqual([REPORT_CARD_PNG_MIME]);
    expect(fixture.toDataUrlTypes).toEqual([REPORT_CARD_PNG_MIME]);
    expect(await blobBytes(blob)).toEqual(
      Array.from(Buffer.from(fixture.calls.join('\n'))),
    );
  });

  it('falls back to toDataURL when toBlob throws', async () => {
    const fixture = createFakeExportCanvas({ toBlobError: true });

    const blob = await exportReportCardPng(VALID, {
      createCanvas: useFakeCanvas(fixture),
    });

    expect(fixture.toBlobTypes).toEqual([REPORT_CARD_PNG_MIME]);
    expect(fixture.toDataUrlTypes).toEqual([REPORT_CARD_PNG_MIME]);
    expect(blob.type).toBe(REPORT_CARD_PNG_MIME);
  });

  it('exports a deterministic placeholder for non-object input', async () => {
    const first = createFakeExportCanvas();
    const second = createFakeExportCanvas();

    const invalidBlob = await exportReportCardPng(null as unknown as ReportCard, {
      createCanvas: useFakeCanvas(first),
    });
    const placeholderBlob = await exportReportCardPng(REPORT_CARD_PLACEHOLDER, {
      createCanvas: useFakeCanvas(second),
    });

    expect(first.calls).toEqual(second.calls);
    expect(await blobBytes(invalidBlob)).toEqual(await blobBytes(placeholderBlob));
  });

  it('rejects when the offscreen canvas has no 2D context', async () => {
    const fixture = createFakeExportCanvas({ withoutContext: true });

    await expect(
      exportReportCardPng(VALID, { createCanvas: useFakeCanvas(fixture) }),
    ).rejects.toThrow(/2D canvas 上下文/);
  });
});

describe('report card PNG file names', () => {
  it('keeps the contract file name rule for the shared export', () => {
    expect(reportCardPngFilename(VALID, 1700000000000)).toBe(
      'report-card-zhen-sha-1700000000000.png',
    );
  });

  it('falls back to the unknown game id in the file name', () => {
    const card = { ...VALID, gameId: 'asteroids' } as unknown as ReportCard;
    expect(reportCardPngFilename(card, 7)).toBe('report-card-unknown-7.png');
  });

  it('is stable for a re-export and changes with the timestamp', () => {
    expect(reportCardPngFilename(VALID, 42)).toBe(
      reportCardPngFilename(VALID, 42),
    );
    expect(reportCardPngFilename(VALID, 1)).not.toBe(
      reportCardPngFilename(VALID, 2),
    );
  });
});

describe('report card renderer purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');

  it('imports only the shared contract module', () => {
    const specifiers = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );
    expect(specifiers).toEqual(['./format', './report-card']);
  });

  it('loads no external image, font file or URL', () => {
    expect(source).not.toMatch(/https?:\/\//);
    expect(source).not.toMatch(/\bdrawImage\b/);
    expect(source).not.toMatch(/createImageBitmap/);
    expect(source).not.toMatch(/\bnew\s+Image\b/);
    expect(source).not.toMatch(/FontFace/);
    expect(source).not.toMatch(/@font-face/i);
    expect(source).not.toMatch(/\burl\s*\(/i);
  });

  it('never names clocks, randomness or forbidden browser globals', () => {
    for (const token of [
      'window',
      'fetch',
      'localStorage',
      'Date.now',
      'Math.random',
    ]) {
      expect(source).not.toContain(token);
    }
  });

  it('confines the default canvas factory to the only platform access', () => {
    const factoryStart = source.indexOf('function defaultCreateCanvas');
    const factoryEnd = source.indexOf('function dataUrlToBlob');
    const documentUses = [...source.matchAll(/document/g)]
      .map((match) => match.index)
      .filter((index): index is number => index !== undefined);

    expect(factoryStart).toBeGreaterThan(-1);
    expect(factoryEnd).toBeGreaterThan(factoryStart);
    expect(documentUses).toHaveLength(1);
    expect(documentUses[0]).toBeGreaterThan(factoryStart);
    expect(documentUses[0]).toBeLessThan(factoryEnd);
  });
});
