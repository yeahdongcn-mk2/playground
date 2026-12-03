import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { games } from '../../src/games/registry';
import {
  SNAKE_REPORT_SUMMARY_ACCENT,
  SNAKE_REPORT_SUMMARY_TITLE,
  toReportSummary as snakeReportSummary,
} from '../../src/games/snake/report';
import {
  TETRIS_REPORT_SUMMARY_ACCENT,
  TETRIS_REPORT_SUMMARY_TITLE,
  toReportSummary as tetrisReportSummary,
} from '../../src/games/tetris/report';
import type { Board, TetrisSnapshot } from '../../src/games/tetris/engine';
import type { SnakeSnapshot } from '../../src/games/snake/engine';
import {
  REPORT_SUMMARY_PLACEHOLDER,
  reportSummaryPlaceholder,
  type ReportSummary,
} from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SNAKE_SOURCE = join(ROOT, 'src', 'games', 'snake', 'report.ts');
const TETRIS_SOURCE = join(ROOT, 'src', 'games', 'tetris', 'report.ts');

const TIME_LABEL = '2026-12-03 21:25';

/** A fixed finish: four body cells, a 120 point score and a 132 ms tick. */
const SNAKE_FIXTURE: SnakeSnapshot = {
  width: 20,
  height: 20,
  snake: [
    { x: 12, y: 8 },
    { x: 11, y: 8 },
    { x: 10, y: 8 },
    { x: 9, y: 8 },
  ],
  food: { x: 3, y: 4 },
  direction: 'right',
  status: 'gameover',
  score: 120,
  stepMs: 132,
  baseStepMs: 150,
};

const EXPECTED_SNAKE: ReportSummary = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'lost',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: TIME_LABEL,
  accent: '#a3e635',
};

/** A realistic locked board; the summary never reads it, only the numbers. */
function emptyBoard(width = 10, height = 20): Board {
  return Array.from({ length: height }, () =>
    Array.from({ length: width }, () => null),
  );
}

const TETRIS_FIXTURE: TetrisSnapshot = {
  width: 10,
  height: 20,
  board: emptyBoard(),
  active: null,
  next: 'T',
  status: 'gameover',
  score: 2400,
  lines: 12,
  level: 2,
  gravityMs: 730,
};

const EXPECTED_TETRIS: ReportSummary = {
  gameId: 'tetris',
  gameTitle: '俄罗斯方块',
  result: 'lost',
  primaryNumber: 2400,
  secondaryNumbers: [12, 2],
  timeLabel: TIME_LABEL,
  accent: '#c084fc',
};

function snakeWith(overrides: Record<string, unknown>): SnakeSnapshot {
  return { ...SNAKE_FIXTURE, ...overrides } as unknown as SnakeSnapshot;
}

function tetrisWith(overrides: Record<string, unknown>): TetrisSnapshot {
  return { ...TETRIS_FIXTURE, ...overrides } as unknown as TetrisSnapshot;
}

function expectSnakePlaceholder(summary: ReportSummary): void {
  expect(summary).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  expect(summary.gameId).toBe('unknown');
  expect(summary.result).toBe('ended');
  expect(summary.primaryNumber).toBe(0);
  expect(summary.secondaryNumbers).toEqual([]);
}

function expectTetrisPlaceholder(summary: ReportSummary): void {
  expect(summary).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  expect(summary.gameId).toBe('unknown');
  expect(summary.result).toBe('ended');
  expect(summary.primaryNumber).toBe(0);
  expect(summary.secondaryNumbers).toEqual([]);
}

/** Build a snapshot whose requested field throws when read. */
function hostileSnapshot(
  source: Record<string, unknown>,
  field: string,
): Record<string, unknown> {
  const snapshot = { ...source };
  Object.defineProperty(snapshot, field, {
    enumerable: true,
    get() {
      throw new Error(`hostile ${field}`);
    },
  });
  return snapshot;
}

describe('snake report summary', () => {
  it('maps a finished round to the complete summary', () => {
    expect(snakeReportSummary(SNAKE_FIXTURE, TIME_LABEL)).toEqual(EXPECTED_SNAKE);
  });

  it('identifies the game with the registry title and lime accent', () => {
    const meta = games.find((game) => game.meta.id === 'snake')?.meta;
    const summary = snakeReportSummary(SNAKE_FIXTURE, TIME_LABEL);

    expect(summary.gameId).toBe('snake');
    expect(summary.gameTitle).toBe(SNAKE_REPORT_SUMMARY_TITLE);
    expect(summary.accent).toBe(SNAKE_REPORT_SUMMARY_ACCENT);
    expect(meta?.title).toBe(SNAKE_REPORT_SUMMARY_TITLE);
    expect(meta?.accent).toBe(SNAKE_REPORT_SUMMARY_ACCENT);
  });

  it('uses the caller-formatted time label and trims surrounding space', () => {
    const summary = snakeReportSummary(
      SNAKE_FIXTURE,
      `  ${TIME_LABEL}  `,
    );

    expect(summary.timeLabel).toBe(TIME_LABEL);
  });

  it('keeps the score as the headline and the body length plus tick as support', () => {
    const summary = snakeReportSummary(SNAKE_FIXTURE, TIME_LABEL);

    expect(summary.primaryNumber).toBe(120);
    expect(summary.secondaryNumbers).toEqual([4, 132]);
    expect(summary.secondaryNumbers).toHaveLength(2);
  });

  it('maps a won round to won', () => {
    expect(snakeReportSummary(snakeWith({ status: 'won' }), TIME_LABEL)).toEqual(
      { ...EXPECTED_SNAKE, result: 'won' },
    );
  });

  it.each(['ready', 'running', 'paused'] as const)(
    'maps the non-terminal %s status to ended',
    (status) => {
      expect(snakeReportSummary(snakeWith({ status }), TIME_LABEL)).toEqual({
        ...EXPECTED_SNAKE,
        result: 'ended',
      });
    },
  );

  it('accepts a zero-score finish at the lower boundary', () => {
    const summary = snakeReportSummary(
      snakeWith({
        score: 0,
        status: 'gameover',
        snake: [{ x: 0, y: 0 }],
        stepMs: 150,
      }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_SNAKE,
      primaryNumber: 0,
      secondaryNumbers: [1, 150],
    });
  });

  it('is deterministic and never reuses the object or its number array', () => {
    const first = snakeReportSummary(SNAKE_FIXTURE, TIME_LABEL);
    const second = snakeReportSummary(SNAKE_FIXTURE, TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
  });

  it('does not mutate the snapshot it reads', () => {
    const before = structuredClone(SNAKE_FIXTURE);

    snakeReportSummary(SNAKE_FIXTURE, TIME_LABEL);

    expect(SNAKE_FIXTURE).toEqual(before);
  });

  it.each<unknown>([
    undefined,
    null,
    'snake',
    42,
    [],
    () => SNAKE_FIXTURE,
    {},
    snakeWith({ score: undefined }),
    snakeWith({ score: -1 }),
    snakeWith({ score: 1.5 }),
    snakeWith({ score: Number.NaN }),
    snakeWith({ score: Number.POSITIVE_INFINITY }),
    snakeWith({ snake: undefined }),
    snakeWith({ snake: 'body' }),
    snakeWith({ snake: [] }),
    snakeWith({ status: undefined }),
    snakeWith({ status: 'draw' }),
    snakeWith({ stepMs: undefined }),
    snakeWith({ stepMs: 0 }),
    snakeWith({ stepMs: Number.NaN }),
    snakeWith({ stepMs: Number.POSITIVE_INFINITY }),
  ])('returns the shared placeholder for invalid snapshot %#', (snapshot) => {
    expectSnakePlaceholder(
      snakeReportSummary(snapshot as unknown as SnakeSnapshot, TIME_LABEL),
    );
  });

  it.each<unknown>([undefined, null, '', '   ', 42])(
    'returns the shared placeholder for the unusable time label %#',
    (timeLabel) => {
      expectSnakePlaceholder(
        snakeReportSummary(SNAKE_FIXTURE, timeLabel as unknown as string),
      );
    },
  );

  it('does not let a hostile getter escape', () => {
    for (const field of ['score', 'snake', 'status', 'stepMs']) {
      const snapshot = hostileSnapshot(
        SNAKE_FIXTURE as unknown as Record<string, unknown>,
        field,
      );
      const summary = snakeReportSummary(
        snapshot as unknown as SnakeSnapshot,
        TIME_LABEL,
      );
      expectSnakePlaceholder(summary);
    }
  });

  it('hands back a fresh placeholder on every fallback', () => {
    const first = snakeReportSummary({} as SnakeSnapshot, TIME_LABEL);
    const second = snakeReportSummary({} as SnakeSnapshot, TIME_LABEL);

    expect(first).toEqual(REPORT_SUMMARY_PLACEHOLDER);
    expect(first).not.toBe(REPORT_SUMMARY_PLACEHOLDER);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first).toEqual(reportSummaryPlaceholder());
  });
});

describe('tetris report summary', () => {
  it('maps a finished round to the complete summary', () => {
    expect(tetrisReportSummary(TETRIS_FIXTURE, TIME_LABEL)).toEqual(
      EXPECTED_TETRIS,
    );
  });

  it('identifies the game with the registry title and violet accent', () => {
    const meta = games.find((game) => game.meta.id === 'tetris')?.meta;
    const summary = tetrisReportSummary(TETRIS_FIXTURE, TIME_LABEL);

    expect(summary.gameId).toBe('tetris');
    expect(summary.gameTitle).toBe(TETRIS_REPORT_SUMMARY_TITLE);
    expect(summary.accent).toBe(TETRIS_REPORT_SUMMARY_ACCENT);
    expect(meta?.title).toBe(TETRIS_REPORT_SUMMARY_TITLE);
    expect(meta?.accent).toBe(TETRIS_REPORT_SUMMARY_ACCENT);
  });

  it('uses the caller-formatted time label and trims surrounding space', () => {
    const summary = tetrisReportSummary(
      TETRIS_FIXTURE,
      `  ${TIME_LABEL}  `,
    );

    expect(summary.timeLabel).toBe(TIME_LABEL);
  });

  it('keeps the score as the headline and lines plus level as support', () => {
    const summary = tetrisReportSummary(TETRIS_FIXTURE, TIME_LABEL);

    expect(summary.primaryNumber).toBe(2400);
    expect(summary.secondaryNumbers).toEqual([12, 2]);
    expect(summary.secondaryNumbers).toHaveLength(2);
  });

  it.each(['ready', 'running', 'paused'] as const)(
    'maps the non-terminal %s status to ended',
    (status) => {
      expect(tetrisReportSummary(tetrisWith({ status }), TIME_LABEL)).toEqual({
        ...EXPECTED_TETRIS,
        result: 'ended',
      });
    },
  );

  it('accepts a zero-score finish at the lower boundary', () => {
    const summary = tetrisReportSummary(
      tetrisWith({ score: 0, lines: 0, level: 1 }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_TETRIS,
      primaryNumber: 0,
      secondaryNumbers: [0, 1],
    });
  });

  it('is deterministic and never reuses the object or its number array', () => {
    const first = tetrisReportSummary(TETRIS_FIXTURE, TIME_LABEL);
    const second = tetrisReportSummary(TETRIS_FIXTURE, TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
  });

  it('does not mutate the snapshot it reads', () => {
    const before = structuredClone(TETRIS_FIXTURE);

    tetrisReportSummary(TETRIS_FIXTURE, TIME_LABEL);

    expect(TETRIS_FIXTURE).toEqual(before);
  });

  it.each<unknown>([
    undefined,
    null,
    'tetris',
    42,
    [],
    () => TETRIS_FIXTURE,
    {},
    tetrisWith({ score: undefined }),
    tetrisWith({ score: -1 }),
    tetrisWith({ score: 1.5 }),
    tetrisWith({ score: Number.NaN }),
    tetrisWith({ score: Number.POSITIVE_INFINITY }),
    tetrisWith({ lines: undefined }),
    tetrisWith({ lines: -1 }),
    tetrisWith({ lines: 1.5 }),
    tetrisWith({ lines: Number.NaN }),
    tetrisWith({ level: undefined }),
    tetrisWith({ level: 0 }),
    tetrisWith({ level: 1.5 }),
    tetrisWith({ level: Number.NaN }),
    tetrisWith({ status: undefined }),
    tetrisWith({ status: 'won' }),
  ])('returns the shared placeholder for invalid snapshot %#', (snapshot) => {
    expectTetrisPlaceholder(
      tetrisReportSummary(snapshot as unknown as TetrisSnapshot, TIME_LABEL),
    );
  });

  it.each<unknown>([undefined, null, '', '   ', 42])(
    'returns the shared placeholder for the unusable time label %#',
    (timeLabel) => {
      expectTetrisPlaceholder(
        tetrisReportSummary(TETRIS_FIXTURE, timeLabel as unknown as string),
      );
    },
  );

  it('does not let a hostile getter escape', () => {
    for (const field of ['score', 'lines', 'level', 'status']) {
      const snapshot = hostileSnapshot(
        TETRIS_FIXTURE as unknown as Record<string, unknown>,
        field,
      );
      const summary = tetrisReportSummary(
        snapshot as unknown as TetrisSnapshot,
        TIME_LABEL,
      );
      expectTetrisPlaceholder(summary);
    }
  });

  it('hands back a fresh placeholder on every fallback', () => {
    const first = tetrisReportSummary({} as TetrisSnapshot, TIME_LABEL);
    const second = tetrisReportSummary({} as TetrisSnapshot, TIME_LABEL);

    expect(first).toEqual(REPORT_SUMMARY_PLACEHOLDER);
    expect(first).not.toBe(REPORT_SUMMARY_PLACEHOLDER);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first).toEqual(reportSummaryPlaceholder());
  });

  it('only accepts statuses the engine can produce', () => {
    for (const status of ['won', 'finished', 'GAMEOVER', '', 1]) {
      expectTetrisPlaceholder(
        tetrisReportSummary(tetrisWith({ status }), TIME_LABEL),
      );
    }
  });
});

describe('report summary adapters stay pure', () => {
  const sources: readonly (readonly [string, string])[] = [
    ['snake', readFileSync(SNAKE_SOURCE, 'utf8')],
    ['tetris', readFileSync(TETRIS_SOURCE, 'utf8')],
  ];

  it('never reaches for browser globals, storage or a clock', () => {
    for (const [name, source] of sources) {
      expect(name).not.toBe('');
      for (const forbidden of [
        'document',
        'window',
        'localStorage',
        'sessionStorage',
        'indexedDB',
      ]) {
        expect(source).not.toContain(forbidden);
      }
      expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
      expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    }
  });

  it('never uses an explicit any', () => {
    for (const [, source] of sources) {
      expect(source).not.toMatch(/\bany\b/);
    }
  });
});
