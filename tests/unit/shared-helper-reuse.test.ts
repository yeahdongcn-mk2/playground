import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isDocumentCandidate, requireDocument } from '../../src/core/dom';
import {
  isPlainObject,
  isRecord,
  isUsableTime,
} from '../../src/core/validation';
import {
  createSeededRngWithOptions,
  normalizeSeededRngState,
} from '../../src/games/seeded-rng';
import { failure, messageFailure } from '../../src/share/failure';
import { formatNumber } from '../../src/share/format';
import { importsFrom } from './import-helpers';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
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

    for (const value of [0, -1.5, 42, Number.MAX_VALUE]) {
      expect(isUsableTime(value), String(value)).toBe(true);
    }
    for (const value of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '12',
      null,
      undefined,
      {},
      [],
      new Number(5),
    ]) {
      expect(isUsableTime(value), String(value)).toBe(false);
      expect(formatNumber(value), String(value)).toBe('0');
    }
    expect(formatNumber(42.5)).toBe('42.5');
    expect(formatNumber(1.2345)).toBe('1.235');
    expect(formatNumber(-12)).toBe('-12');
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
        'src/games/zhen-sha/engine.ts',
        'isPlainObject',
        '../../core/validation',
      ],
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

    const zhenShaEngine = read('src/games/zhen-sha/engine.ts');
    expect(
      importsFrom(zhenShaEngine, '../../core/validation'),
      'src/games/zhen-sha/engine.ts should import isCount',
    ).toContain('isCount');
    expect(
      zhenShaEngine,
      'src/games/zhen-sha/engine.ts should not define local isPlainRecord or isSafeCount',
    ).not.toMatch(/\bfunction\s+(?:isPlainRecord|isSafeCount)\b/);
  });

  it('reuses the shared stored sentinel and non-negative finite guard for Minesweeper scores', () => {
    const source = read('src/games/minesweeper/scores.ts');
    expect(
      importsFrom(source, '../../share/stored-entries'),
      'scores.ts should import ABSENT_STORED_VALUE',
    ).toContain('ABSENT_STORED_VALUE');
    expect(
      importsFrom(source, '../../core/validation'),
      'scores.ts should import isNonNegativeFinite and isRecord',
    ).toEqual(expect.arrayContaining(['isNonNegativeFinite', 'isRecord']));
    expect(source, 'scores.ts should not define a local sentinel').not.toMatch(
      /\b(?:const|let|var)\s+ABSENT_VALUE\b/,
    );
    expect(source, 'scores.ts should not define a local elapsed guard').not.toMatch(
      /\bfunction\s+isValidElapsed\b/,
    );
    expect(source, 'scores.ts should not duplicate the sentinel literal').not
      .toContain('\\u0000absent');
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
          'feedbackRegionsMarkup',
          'homeButtonMarkup',
          'pageElement',
          'reportNumberParts',
          'requireDocument',
          'resultLabel',
          'sortedEntries',
          'RenderableEntry',
        ],
      ],
      ['src/app/achievements-page.ts', ['requireDocument']],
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

    const shareImports: Array<[string, Array<[string, string]>]> = [
      ['src/share/challenge-link.ts', [['./failure', 'messageFailure']]],
      ['src/share/report-link.ts', [['./failure', 'messageFailure']]],
      [
        'src/share/ghost-link.ts',
        [
          ['../core/dom', 'resolveDocument'],
          ['./failure', 'messageFailure'],
        ],
      ],
      ['src/share/save-file.ts', [['./failure', 'failure']]],
      ['src/share/local-data-reset.ts', [['./failure', 'failure']]],
      ['src/share/report-history.ts', [['../core/validation', 'isUsableTime']]],
      ['src/share/ghost-ledger.ts', [['../core/validation', 'isUsableTime']]],
      ['src/share/report-card-renderer.ts', [['./format', 'formatNumber']]],
    ];
    for (const [path, imports] of shareImports) {
      const source = read(path);
      expect(source, path).not.toMatch(
        /\bfunction\s+(?:failure|messageFailure|requireDocument|formatNumber|isUsableTime)\b/,
      );
      expect(source, path).not.toMatch(
        /from\s+['"](?:\.\.\/app|\.\/page-shared|\.\.\/games|\.\.\/core\/dom\/page)/,
      );
      for (const [specifier, helper] of imports) {
        expect(
          importsFrom(source, specifier),
          `${path} should import ${helper} from ${specifier}`,
        ).toContain(helper);
      }
    }

    expect(failure('bad-code', '原因')).toEqual({
      ok: false,
      code: 'bad-code',
      reason: '原因',
    });
    expect(failure('storage-remove-failed', '原因', { removed: 2 })).toEqual({
      ok: false,
      code: 'storage-remove-failed',
      reason: '原因',
      removed: 2,
    });
    expect(
      failure('storage-remove-failed', '原因', {
        ok: true,
        code: 'forged',
        reason: 'forged',
        removed: 2,
      }),
    ).toEqual({
      ok: false,
      code: 'storage-remove-failed',
      reason: '原因',
      removed: 2,
    });
    expect(messageFailure('empty', '消息')).toEqual({
      ok: false,
      code: 'empty',
      message: '消息',
    });
    for (const invalid of [
      () => failure('', '原因'),
      () => failure('code', ''),
      () => messageFailure('', '消息'),
      () => messageFailure('code', ''),
      () => messageFailure(1 as unknown as string, '消息'),
      () => messageFailure('code', null as unknown as string),
    ]) {
      expect(invalid).toThrow(TypeError);
    }
    expect(messageFailure).toBeTypeOf('function');

    const formatModule = read('src/share/format.ts');
    expect(formatModule).not.toMatch(/\bfunction\s+formatNumber\b/);
    expect(formatNumber(1.2345)).toBe('1.235');
  });

  it('delegates document lookup to one DOM helper instead of local copies', () => {
    const doc = {
      createElement: () => ({}),
      querySelector: () => null,
    } as unknown as Document;
    expect(isDocumentCandidate(doc)).toBe(true);
    expect(isDocumentCandidate(null)).toBe(false);
    expect(isDocumentCandidate([])).toBe(false);
    expect(requireDocument(doc, '页面')).toBe(doc);
    expect(() => requireDocument(null as unknown as Document, '页面')).toThrow(
      TypeError,
    );

    for (const path of [
      'src/games/ghost-link-action.ts',
      'src/games/challenge-settlement.ts',
      'src/games/report-link-action.ts',
      'src/games/report-save-action.ts',
      'src/games/achievement-settlement.ts',
    ]) {
      const source = read(path);
      expect(importsFrom(source, '../core/dom'), path).toContain(
        'requireDocument',
      );
      expect(source, path).not.toContain('resolveDocument');
      expect(source, path).not.toMatch(/\bfunction\s+requireDocument\b/);
      expect(source, path).not.toContain('globalThis.document');
    }
    const ghostLink = read('src/share/ghost-link.ts');
    expect(importsFrom(ghostLink, '../core/dom')).toContain('resolveDocument');
    expect(ghostLink).not.toMatch(/\bfunction\s+requireDocument\b/);
    expect(ghostLink).not.toContain('globalThis.document');
    const pageShared = read('src/app/page-shared.ts');
    expect(importsFrom(pageShared, '../core/dom')).toContain('requireDocument');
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
