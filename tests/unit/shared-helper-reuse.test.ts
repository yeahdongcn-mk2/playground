import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isPlainObject, isRecord } from '../../src/core/validation';
import {
  createSeededRngWithOptions,
  normalizeSeededRngState,
} from '../../src/games/seeded-rng';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

/** Named bindings imported from one module specifier, ignoring `type` and aliases. */
function importsFrom(source: string, specifier: string): string[] {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names: string[] = [];
  for (const match of source.matchAll(
    new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'${escaped}'`, 'g'),
  )) {
    for (const entry of match[1]?.split(',') ?? []) {
      const name = entry
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (name !== undefined && name.length > 0) {
        names.push(name);
      }
    }
  }
  return names;
}

describe('shared validation helpers', () => {
  it('separates loose records from plain objects and rejects arrays', () => {
    class Sample {
      readonly value = 1;
    }
    expect(isRecord({})).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
    expect(isRecord(new Sample())).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('record')).toBe(false);

    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(true);
    expect(isPlainObject(new Sample())).toBe(false);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(null)).toBe(false);
  });

  it('keeps the game engines on the shared validation module', () => {
    const files: Array<[string, string, string]> = [
      ['src/games/2048/engine.ts', 'isPlainObject', '../../core/validation'],
      ['src/games/snake/engine.ts', 'isRecord', '../../core/validation'],
      ['src/games/tetris/engine.ts', 'isRecord', '../../core/validation'],
      ['src/games/breakout/engine.ts', 'isRecord', '../../core/validation'],
      [
        'src/games/minesweeper/engine.ts',
        'isPlainObject',
        '../../core/validation',
      ],
      ['src/games/snake/run-state.ts', 'isPlainObject', '../../core/validation'],
      [
        'src/games/tetris/run-state.ts',
        'isPlainObject',
        '../../core/validation',
      ],
      ['src/games/minesweeper/scores.ts', 'isRecord', '../../core/validation'],
      [
        'src/games/minesweeper/online/protocol.ts',
        'isRecord',
        '../../../core/validation',
      ],
    ];
    for (const [path, helper, specifier] of files) {
      const source = read(path);
      expect(
        importsFrom(source, specifier),
        `${path} should import ${helper}`,
      ).toContain(helper);
      expect(source, `${path} should not keep a local guard`).not.toMatch(
        /\bfunction\s+(?:isRecord|isPlainObject|isPlainRecord)\b/,
      );
    }
  });
});

describe('shared seeded RNG', () => {
  it('produces the same resumable mulberry32 stream for one seed', () => {
    const first = createSeededRngWithOptions(1);
    const values = [first(), first(), first()];
    const state = first.getState();
    const resumed = createSeededRngWithOptions(0);
    resumed.setState(state);

    expect(values).toEqual(
      [0.6270739405881613, 0.002735721180215478, 0.5274470399599522],
    );
    expect(resumed()).toBe(first());
    expect(first.getState()).toBe(resumed.getState());
  });

  it('keeps each engine error flavor while sharing the state validation', () => {
    const plain = createSeededRngWithOptions(1);
    expect(() => plain.setState(1.5)).toThrow(
      new Error('Seeded RNG state must be a uint32 integer.'),
    );
    expect(() => plain.setState(-1)).toThrow(Error);

    const ranged = createSeededRngWithOptions(1, { range: true });
    expect(() => ranged.setState(0x1_0000_0000)).toThrow(RangeError);

    const labeled = createSeededRngWithOptions(1, {
      label: 'Snake RNG state',
    });
    expect(() => labeled.setState('1' as unknown as number)).toThrow(
      new Error('Snake RNG state must be a uint32.'),
    );
    expect(normalizeSeededRngState(7, 'Snapshot rngState')).toBe(7);
    expect(() => normalizeSeededRngState(7.5, 'Snapshot rngState')).toThrow(
      'Snapshot rngState must be a uint32.',
    );
  });

  it('brands a generator only when asked', () => {
    const brand = Symbol('brand');
    const branded = createSeededRngWithOptions(1, { brand });
    const unbranded = createSeededRngWithOptions(1);

    expect((branded as unknown as Record<symbol, unknown>)[brand]).toBe(true);
    expect((unbranded as unknown as Record<symbol, unknown>)[brand]).toBe(
      undefined,
    );
  });

  it('keeps the mulberry32 implementation in the shared module only', () => {
    const shared = read('src/games/seeded-rng.ts');
    expect(shared).toContain('0x6d2b79f5');
    for (const path of [
      'src/games/2048/engine.ts',
      'src/games/snake/engine.ts',
      'src/games/tetris/engine.ts',
      'src/games/breakout/engine.ts',
      'src/games/minesweeper/engine.ts',
    ]) {
      const source = read(path);
      expect(importsFrom(source, '../seeded-rng'), path).toContain(
        'createSeededRngWithOptions',
      );
      expect(source, `${path} should not duplicate the mulberry32 stream`).not
        .toContain('0x6d2b79f5');
    }
  });
});

describe('shared app and scene reuse', () => {
  it('wires the hub and page modules to the shared page helpers', () => {
    const expectations: Array<[string, string[]]> = [
      [
        'src/app/hub.ts',
        ['formatCount', 'formatDuration'],
      ],
      [
        'src/app/report-page.ts',
        ['canvasTextAlternative', 'requireDocument', 'resultLabel'],
      ],
      [
        'src/app/records-page.ts',
        [
          'formatNumber',
          'requireDocument',
          'resultLabel',
          'sortedEntries',
          'RenderableEntry',
        ],
      ],
      ['src/app/achievements-page.ts', ['requireDocument']],
      [
        'src/app/about-page.ts',
        ['requireDocument', 'cardMarkup', 'buttonMarkup'],
      ],
      [
        'src/app/settings-page.ts',
        [
          'requireDocument',
          'cardMarkup',
          'buttonMarkup',
          'liveRegionMarkup',
          'announceStatus',
        ],
      ],
    ];
    for (const [path, helpers] of expectations) {
      const source = read(path);
      const imports = importsFrom(source, './page-shared');
      for (const helper of helpers) {
        expect(imports, `${path} should import ${helper}`).toContain(helper);
      }
    }

    expect(read('src/app/hub.ts')).not.toMatch(
      /\bfunction\s+(?:formatCount|formatGhostDuration)\b/,
    );
    expect(read('src/app/report-page.ts')).not.toMatch(
      /\b(?:function\s+(?:requireDocument|formatNumber)|const\s+RESULT_LABELS)\b/,
    );
    expect(read('src/app/records-page.ts')).not.toMatch(
      /\bfunction\s+(?:requireDocument|formatNumber|isRenderableEntry|sortedEntries)\b/,
    );
    expect(read('src/app/records-page.ts')).not.toContain('const RESULT_LABELS');
    expect(read('src/app/achievements-page.ts')).not.toMatch(
      /\bfunction\s+requireDocument\b/,
    );
  });

  it('delegates document lookup to one DOM helper instead of local copies', () => {
    for (const path of [
      'src/games/ghost-link-action.ts',
      'src/games/challenge-settlement.ts',
      'src/games/report-link-action.ts',
      'src/games/report-save-action.ts',
      'src/share/ghost-link.ts',
    ]) {
      const source = read(path);
      expect(importsFrom(source, '../core/dom'), path).toContain(
        'resolveDocument',
      );
      expect(source, path).not.toContain('globalThis.document');
    }
    const pageShared = read('src/app/page-shared.ts');
    expect(importsFrom(pageShared, '../core/dom')).toContain('resolveDocument');
    expect(pageShared).not.toContain('globalThis.document');
  });

  it('shares snake render geometry and canvas helpers between both scenes', () => {
    for (const path of [
      'src/games/snake/scene.ts',
      'src/games/snake/duel-scene.ts',
    ]) {
      const source = read(path);
      const imports = importsFrom(source, './render');
      for (const helper of [
        'drawSnakeBoard',
        'drawSnakeFood',
        'drawSnakeHead',
        'snakeBoardMetrics',
      ]) {
        expect(imports, `${path} should import ${helper}`).toContain(helper);
      }
      expect(source, path).not.toMatch(
        /\bfunction\s+(?:eyePositions|lerpColor)\b/,
      );
    }
  });

  it('reuses report validation from the shared summary and renderer helpers', () => {
    const reportFiles: Array<[string, string[]]> = [
      ['src/games/2048/report.ts', ['isRecord', 'isCount', 'isTimeLabel']],
      ['src/games/snake/report.ts', ['isRecord', 'isCount', 'isTimeLabel']],
      ['src/games/tetris/report.ts', ['isRecord', 'isCount', 'isTimeLabel']],
      [
        'src/games/breakout/report.ts',
        ['isRecord', 'isCount', 'isTimeLabel'],
      ],
      [
        'src/games/minesweeper/report.ts',
        ['isRecord', 'isCount', 'isElapsedMs'],
      ],
      ['src/games/zhen-sha/report.ts', ['isRecord']],
      [
        'src/games/zhen-sha/report-card-adapter.ts',
        ['isRecord', 'isCount', 'isElapsedMs', 'isTimeLabel'],
      ],
    ];
    for (const [path, helpers] of reportFiles) {
      const source = read(path);
      const imports = importsFrom(source, '../../share/report-summary');
      for (const helper of helpers) {
        expect(imports, `${path} should import ${helper}`).toContain(helper);
      }
      expect(source, `${path} should not keep local guards`).not.toMatch(
        /\bfunction\s+(?:isRecord|isCount|isElapsedMs|isTimeLabel)\b/,
      );
    }

    const renderer = read('src/share/report-card-renderer.ts');
    expect(renderer).toContain('export function defaultCreateCanvas(');
    expect(renderer).toContain('export function dataUrlToBlob(');
    const settlement = read('src/games/zhen-sha/settlement.ts');
    expect(
      importsFrom(settlement, '../../share/report-card-renderer'),
    ).toEqual(expect.arrayContaining(['dataUrlToBlob', 'defaultCreateCanvas']));
    expect(settlement).not.toMatch(
      /\bfunction\s+(?:defaultCreateCanvas|dataUrlToBlob)\b/,
    );
  });
});
