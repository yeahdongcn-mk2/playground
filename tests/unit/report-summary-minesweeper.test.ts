import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  MinesweeperBoard,
  MinesweeperCell,
  MinesweeperSnapshot,
} from '../../src/games/minesweeper/engine';
import {
  MINESWEEPER_REPORT_ACCENT,
  MINESWEEPER_REPORT_TITLE,
  toReportSummary,
} from '../../src/games/minesweeper/report';
import {
  REPORT_SUMMARY_PLACEHOLDER,
  type ReportSummary,
} from '../../src/share/report-summary';

const SOURCE_PATH = join(
  resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'),
  'src',
  'games',
  'minesweeper',
  'report.ts',
);

const TIME_LABEL = '2026-12-03 21:25';

/** Build one hidden cell; the summary never reads the layout. */
function cellAt(row: number, col: number): MinesweeperCell {
  return {
    row,
    col,
    mine: false,
    revealed: false,
    flagged: false,
    adjacentMines: 0,
  };
}

/** Build a well-shaped board for a fixed fixture. */
function boardOf(rows: number, cols: number): MinesweeperBoard {
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, col) => cellAt(row, col)),
  );
}

const WON_FIXTURE: MinesweeperSnapshot = {
  rows: 9,
  cols: 9,
  mineCount: 10,
  flaggedCount: 10,
  remainingMines: 0,
  status: 'won',
  elapsedMs: 12345,
  explodedCell: null,
  board: boardOf(9, 9),
};

const LOST_FIXTURE: MinesweeperSnapshot = {
  rows: 9,
  cols: 9,
  mineCount: 10,
  flaggedCount: 1,
  remainingMines: 9,
  status: 'lost',
  elapsedMs: 5000,
  explodedCell: { row: 2, col: 3 },
  board: boardOf(9, 9),
};

const PLAYING_FIXTURE: MinesweeperSnapshot = {
  rows: 16,
  cols: 16,
  mineCount: 40,
  flaggedCount: 2,
  remainingMines: 38,
  status: 'playing',
  elapsedMs: 2500,
  explodedCell: null,
  board: boardOf(16, 16),
};

const READY_FIXTURE: MinesweeperSnapshot = {
  rows: 9,
  cols: 9,
  mineCount: 10,
  flaggedCount: 0,
  remainingMines: 10,
  status: 'ready',
  elapsedMs: 0,
  explodedCell: null,
  board: boardOf(9, 9),
};

const EXPECTED_WON: ReportSummary = {
  gameId: 'minesweeper',
  gameTitle: '扫雷',
  result: 'won',
  primaryNumber: 12.3,
  secondaryNumbers: [10, 81, 0],
  timeLabel: TIME_LABEL,
  accent: '#f472b6',
};

const EXPECTED_LOST: ReportSummary = {
  ...EXPECTED_WON,
  result: 'lost',
  primaryNumber: 5,
  secondaryNumbers: [10, 81, 9],
};

const EXPECTED_PLAYING: ReportSummary = {
  ...EXPECTED_WON,
  result: 'ended',
  primaryNumber: 2.5,
  secondaryNumbers: [40, 256, 38],
};

const EXPECTED_READY: ReportSummary = {
  ...EXPECTED_WON,
  result: 'ended',
  primaryNumber: 0,
  secondaryNumbers: [10, 81, 10],
};

function snapshotWith(overrides: Record<string, unknown>): MinesweeperSnapshot {
  return { ...WON_FIXTURE, ...overrides } as unknown as MinesweeperSnapshot;
}

function expectPlaceholder(summary: ReportSummary): void {
  expect(summary).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  expect(summary.gameId).toBe('unknown');
  expect(summary.result).toBe('ended');
}

describe('toReportSummary mapping', () => {
  it('maps a won game to the complete shared summary', () => {
    expect(toReportSummary(WON_FIXTURE, TIME_LABEL)).toEqual(EXPECTED_WON);
  });

  it('maps a lost game to lost and keeps the elapsed headline', () => {
    expect(toReportSummary(LOST_FIXTURE, TIME_LABEL)).toEqual(EXPECTED_LOST);
  });

  it('maps a still-playing game to ended', () => {
    expect(toReportSummary(PLAYING_FIXTURE, TIME_LABEL)).toEqual(
      EXPECTED_PLAYING,
    );
  });

  it('maps a ready game with zero elapsed to ended and positive zero', () => {
    const summary = toReportSummary(READY_FIXTURE, TIME_LABEL);

    expect(summary).toEqual(EXPECTED_READY);
    expect(Object.is(summary.primaryNumber, 0)).toBe(true);
    expect(Object.is(summary.primaryNumber, -0)).toBe(false);
  });

  it('names the game, its pink accent and the trimmed caller time label', () => {
    const summary = toReportSummary(WON_FIXTURE, `  ${TIME_LABEL}  `);

    expect(summary.gameId).toBe('minesweeper');
    expect(summary.gameTitle).toBe('扫雷');
    expect(summary.accent).toBe('#f472b6');
    expect(summary.timeLabel).toBe(TIME_LABEL);
    expect(MINESWEEPER_REPORT_TITLE).toBe('扫雷');
    expect(MINESWEEPER_REPORT_ACCENT).toBe('#f472b6');
  });

  it('rounds elapsed milliseconds to one decimal of a second', () => {
    for (const [elapsedMs, expected] of [
      [0, 0],
      [49, 0],
      [50, 0.1],
      [999, 1],
      [12349, 12.3],
      [12350, 12.4],
    ] as const) {
      expect(
        toReportSummary(snapshotWith({ elapsedMs }), TIME_LABEL).primaryNumber,
      ).toBe(expected);
    }
  });

  it('clamps a negative remaining mine count to zero', () => {
    const summary = toReportSummary(
      snapshotWith({ flaggedCount: 11, remainingMines: -1 }),
      TIME_LABEL,
    );

    expect(summary.secondaryNumbers).toEqual([10, 81, 0]);
  });

  it('is deterministic and never reuses the summary or its number array', () => {
    const first = toReportSummary(WON_FIXTURE, TIME_LABEL);
    const second = toReportSummary(WON_FIXTURE, TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
  });

  it('does not mutate the snapshot it reads', () => {
    const before = structuredClone(WON_FIXTURE);

    toReportSummary(WON_FIXTURE, TIME_LABEL);

    expect(WON_FIXTURE).toEqual(before);
  });
});

describe('toReportSummary fallbacks', () => {
  it('returns the shared placeholder for a missing or non-object snapshot', () => {
    for (const snapshot of [undefined, null, 0, 'snapshot', [], () => WON_FIXTURE]) {
      expectPlaceholder(
        toReportSummary(
          snapshot as unknown as MinesweeperSnapshot,
          TIME_LABEL,
        ),
      );
    }
  });

  it('returns the shared placeholder for an unknown or missing status', () => {
    for (const status of [undefined, null, '', 'paused', 'WON', 1]) {
      expectPlaceholder(
        toReportSummary(snapshotWith({ status }), TIME_LABEL),
      );
    }
  });

  it('returns the shared placeholder for an unusable elapsed duration', () => {
    for (const elapsedMs of [
      undefined,
      null,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expectPlaceholder(
        toReportSummary(snapshotWith({ elapsedMs }), TIME_LABEL),
      );
    }
  });

  it('returns the shared placeholder for unusable board counters', () => {
    for (const overrides of [
      { rows: 0 },
      { rows: 9.5 },
      { cols: -9 },
      { mineCount: 0 },
      { mineCount: 8.5 },
      { mineCount: 81 },
      { remainingMines: Number.NaN },
      { remainingMines: 1.5 },
      { remainingMines: '0' },
    ]) {
      expectPlaceholder(
        toReportSummary(snapshotWith(overrides), TIME_LABEL),
      );
    }
  });

  it('returns the shared placeholder when the time label is missing or blank', () => {
    for (const timeLabel of [undefined, null, '', '   ', 42]) {
      expectPlaceholder(
        toReportSummary(
          WON_FIXTURE,
          timeLabel as unknown as string,
        ),
      );
    }
  });

  it('never escapes an exception from a hostile getter', () => {
    const hostile = Object.defineProperty({}, 'rows', {
      get() {
        throw new Error('boom');
      },
    });

    expect(() =>
      toReportSummary(hostile as unknown as MinesweeperSnapshot, TIME_LABEL),
    ).not.toThrow();
    expectPlaceholder(
      toReportSummary(hostile as unknown as MinesweeperSnapshot, TIME_LABEL),
    );
  });

  it('hands back a fresh placeholder whose array is never shared', () => {
    const first = toReportSummary(
      null as unknown as MinesweeperSnapshot,
      TIME_LABEL,
    );
    const second = toReportSummary(
      null as unknown as MinesweeperSnapshot,
      TIME_LABEL,
    );

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first.secondaryNumbers).toEqual([]);
  });
});

describe('report summary adapter purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');

  it('only imports the shared summary contract and the engine types', () => {
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers).toEqual([
      '../../share/report-summary',
      './engine',
    ]);
  });

  it('never reads a clock or a randomness source', () => {
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
  });

  it('never names the browser globals or storage the adapter must avoid', () => {
    for (const name of ['document', 'window', 'localStorage', 'fetch']) {
      expect(source).not.toContain(name);
    }
  });

  it('uses no explicit any', () => {
    expect(source).not.toMatch(/\bany\b/);
  });
});
