import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Game2048Snapshot } from '../../src/games/2048/engine';
import {
  GAME_2048_REPORT_ACCENT,
  GAME_2048_REPORT_TITLE,
  toReportSummary as to2048ReportSummary,
} from '../../src/games/2048/report';
import type { BreakoutSnapshot } from '../../src/games/breakout/engine';
import {
  BREAKOUT_REPORT_ACCENT,
  BREAKOUT_REPORT_TITLE,
  toReportSummary as toBreakoutReportSummary,
} from '../../src/games/breakout/report';
import {
  REPORT_SUMMARY_PLACEHOLDER,
  reportSummaryPlaceholder,
  type ReportSummary,
} from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TIME_LABEL = '2026-12-03 21:25';

/** A fixed, complete 2048 snapshot; the largest tile is in the third row. */
const SNAPSHOT_2048: Game2048Snapshot = {
  size: 4,
  board: [
    [2, 4, 8, 16],
    [32, 64, 128, 256],
    [512, 1024, 2048, null],
    [null, null, null, null],
  ],
  score: 12345,
  status: 'gameover',
};

/** The complete summary every 2048 mapping test starts from. */
const EXPECTED_2048: ReportSummary = {
  gameId: '2048',
  gameTitle: '2048',
  result: 'lost',
  primaryNumber: 12345,
  secondaryNumbers: [2048, 5],
  timeLabel: TIME_LABEL,
  accent: '#fbbf24',
};

/** A fixed, complete Breakout snapshot at the level-3 game-over boundary. */
const SNAPSHOT_BREAKOUT: BreakoutSnapshot = {
  width: 480,
  height: 720,
  paddle: { x: 240, y: 670, width: 96, height: 14 },
  ball: { x: 240, y: 300, radius: 8, vx: 120, vy: -240, attached: false },
  bricks: [],
  score: 1250,
  lives: 2,
  level: 3,
  ballSpeed: 400,
  status: 'gameover',
};

/** The complete summary every Breakout mapping test starts from. */
const EXPECTED_BREAKOUT: ReportSummary = {
  gameId: 'breakout',
  gameTitle: '打砖块',
  result: 'lost',
  primaryNumber: 1250,
  secondaryNumbers: [3, 2],
  timeLabel: TIME_LABEL,
  accent: '#22d3ee',
};

function snapshot2048(overrides: Record<string, unknown>): Game2048Snapshot {
  return { ...SNAPSHOT_2048, ...overrides } as unknown as Game2048Snapshot;
}

function snapshotBreakout(overrides: Record<string, unknown>): BreakoutSnapshot {
  return { ...SNAPSHOT_BREAKOUT, ...overrides } as unknown as BreakoutSnapshot;
}

function expectPlaceholder(summary: ReportSummary): void {
  expect(summary).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  expect(summary).toEqual(reportSummaryPlaceholder());
  expect(summary.gameId).toBe('unknown');
  expect(summary.result).toBe('ended');
  expect(summary.secondaryNumbers).toEqual([]);
}

/** Run one 2048 input through the adapter and require the shared placeholder. */
function expect2048Placeholder(finalState: unknown): void {
  expect(() =>
    to2048ReportSummary(finalState as Game2048Snapshot, TIME_LABEL),
  ).not.toThrow();
  expectPlaceholder(
    to2048ReportSummary(finalState as Game2048Snapshot, TIME_LABEL),
  );
}

/** Run one Breakout input through the adapter and require the placeholder. */
function expectBreakoutPlaceholder(finalState: unknown): void {
  expect(() =>
    toBreakoutReportSummary(finalState as BreakoutSnapshot, TIME_LABEL),
  ).not.toThrow();
  expectPlaceholder(
    toBreakoutReportSummary(finalState as BreakoutSnapshot, TIME_LABEL),
  );
}

describe('2048 report summary', () => {
  it('maps a complete game-over snapshot to the full shared object', () => {
    expect(to2048ReportSummary(SNAPSHOT_2048, TIME_LABEL)).toEqual(EXPECTED_2048);
  });

  it('names the game, its amber accent and the caller time label', () => {
    const summary = to2048ReportSummary(SNAPSHOT_2048, `  ${TIME_LABEL}  `);

    expect(summary.gameId).toBe('2048');
    expect(summary.gameTitle).toBe('2048');
    expect(summary.accent).toBe('#fbbf24');
    expect(summary.timeLabel).toBe(TIME_LABEL);
    expect(GAME_2048_REPORT_TITLE).toBe('2048');
    expect(GAME_2048_REPORT_ACCENT).toBe('#fbbf24');
  });

  it('maps game over to lost and a still-playing run to ended', () => {
    expect(
      to2048ReportSummary(snapshot2048({ status: 'playing' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_2048, result: 'ended' });
  });

  it('derives the largest tile and the empty cell count from the board', () => {
    const summary = to2048ReportSummary(
      snapshot2048({
        score: 100,
        board: [
          [4, 4, 4, 4],
          [8, null, null, 16],
          [null, null, null, null],
          [32, null, null, 64],
        ],
      }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_2048,
      primaryNumber: 100,
      secondaryNumbers: [64, 8],
    });
  });

  it('accepts the zero-score boundary without changing the board numbers', () => {
    const summary = to2048ReportSummary(
      snapshot2048({
        score: 0,
        board: [
          [2, null, null, null],
          [null, null, null, null],
          [null, null, null, null],
          [null, null, null, null],
        ],
      }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_2048,
      primaryNumber: 0,
      secondaryNumbers: [2, 15],
    });
  });

  it('is deterministic and never reuses the summary or its number array', () => {
    const first = to2048ReportSummary(SNAPSHOT_2048, TIME_LABEL);
    const second = to2048ReportSummary(SNAPSHOT_2048, TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
  });

  it('does not mutate the snapshot it reads', () => {
    const before = structuredClone(SNAPSHOT_2048);

    to2048ReportSummary(SNAPSHOT_2048, TIME_LABEL);

    expect(SNAPSHOT_2048).toEqual(before);
  });

  it('returns the shared placeholder for a non-object snapshot', () => {
    for (const finalState of [
      undefined,
      null,
      'snapshot',
      42,
      true,
      [],
      () => SNAPSHOT_2048,
    ]) {
      expect2048Placeholder(finalState);
    }
  });

  it('returns the shared placeholder for a missing or wrong board size', () => {
    for (const size of [undefined, null, 3, 5, '4']) {
      expect2048Placeholder(snapshot2048({ size }));
    }
  });

  it('returns the shared placeholder for a malformed board', () => {
    const shortBoard = [
      [2, null, null, null],
      [null, null, null, null],
      [null, null, null, null],
    ];
    const shortRow = [
      [2, null, null],
      [null, null, null, null],
      [null, null, null, null],
      [null, null, null, null],
    ];
    const invalidTiles = [
      [3, null, null, null],
      [-2, null, null, null],
      [1.5, null, null, null],
      [Number.NaN, null, null, null],
      ['2', null, null, null],
    ];
    const emptyBoard = Array.from({ length: 4 }, () =>
      Array<number | null>(4).fill(null),
    );

    for (const board of [
      undefined,
      'board',
      [],
      shortBoard,
      shortRow,
      [null, null, null, null],
      ...invalidTiles.map((invalidRow) => [
        invalidRow,
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
      ]),
      emptyBoard,
    ]) {
      expect2048Placeholder(snapshot2048({ board }));
    }
  });

  it('returns the shared placeholder for an unusable score', () => {
    for (const score of [
      undefined,
      null,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '10',
    ]) {
      expect2048Placeholder(snapshot2048({ score }));
    }
  });

  it('returns the shared placeholder for an unrecognised status', () => {
    for (const status of [
      undefined,
      null,
      '',
      'won',
      'lost',
      'ended',
      'paused',
      0,
    ]) {
      expect2048Placeholder(snapshot2048({ status }));
    }
  });

  it('returns the shared placeholder when the time label is unusable', () => {
    for (const timeLabel of ['', '   ', undefined, null, 42]) {
      expectPlaceholder(
        to2048ReportSummary(SNAPSHOT_2048, timeLabel as unknown as string),
      );
    }
  });

  it('returns the shared placeholder for a hostile getter without throwing', () => {
    const hostile = {
      ...SNAPSHOT_2048,
      get board(): never {
        throw new Error('board is not readable');
      },
    } as unknown as Game2048Snapshot;

    expect(() => to2048ReportSummary(hostile, TIME_LABEL)).not.toThrow();
    expectPlaceholder(to2048ReportSummary(hostile, TIME_LABEL));
  });
});

describe('breakout report summary', () => {
  it('maps a complete game-over snapshot to the full shared object', () => {
    expect(toBreakoutReportSummary(SNAPSHOT_BREAKOUT, TIME_LABEL)).toEqual(
      EXPECTED_BREAKOUT,
    );
  });

  it('names the game, its cyan accent and the caller time label', () => {
    const summary = toBreakoutReportSummary(
      SNAPSHOT_BREAKOUT,
      `  ${TIME_LABEL}  `,
    );

    expect(summary.gameId).toBe('breakout');
    expect(summary.gameTitle).toBe('打砖块');
    expect(summary.accent).toBe('#22d3ee');
    expect(summary.timeLabel).toBe(TIME_LABEL);
    expect(BREAKOUT_REPORT_TITLE).toBe('打砖块');
    expect(BREAKOUT_REPORT_ACCENT).toBe('#22d3ee');
  });

  it('maps a cleared level to won and a live run to ended', () => {
    expect(
      toBreakoutReportSummary(
        snapshotBreakout({ status: 'levelclear' }),
        TIME_LABEL,
      ),
    ).toEqual({ ...EXPECTED_BREAKOUT, result: 'won' });
    expect(
      toBreakoutReportSummary(snapshotBreakout({ status: 'running' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_BREAKOUT, result: 'ended' });
    expect(
      toBreakoutReportSummary(snapshotBreakout({ status: 'ready' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_BREAKOUT, result: 'ended' });
  });

  it('accepts the zero-score and zero-lives boundary', () => {
    const summary = toBreakoutReportSummary(
      snapshotBreakout({ score: 0, lives: 0, level: 1 }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_BREAKOUT,
      primaryNumber: 0,
      secondaryNumbers: [1, 0],
    });
  });

  it('is deterministic and never reuses the summary or its number array', () => {
    const first = toBreakoutReportSummary(SNAPSHOT_BREAKOUT, TIME_LABEL);
    const second = toBreakoutReportSummary(SNAPSHOT_BREAKOUT, TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
  });

  it('does not mutate the snapshot it reads', () => {
    const before = structuredClone(SNAPSHOT_BREAKOUT);

    toBreakoutReportSummary(SNAPSHOT_BREAKOUT, TIME_LABEL);

    expect(SNAPSHOT_BREAKOUT).toEqual(before);
  });

  it('returns the shared placeholder for a non-object snapshot', () => {
    for (const finalState of [
      undefined,
      null,
      'snapshot',
      42,
      true,
      [],
      () => SNAPSHOT_BREAKOUT,
    ]) {
      expectBreakoutPlaceholder(finalState);
    }
  });

  it('returns the shared placeholder when a needed field is missing', () => {
    for (const field of ['score', 'level', 'lives', 'status']) {
      const snapshot = { ...SNAPSHOT_BREAKOUT } as Record<string, unknown>;
      delete snapshot[field];
      expectBreakoutPlaceholder(snapshot);
    }
  });

  it('returns the shared placeholder for an unusable score', () => {
    for (const score of [
      undefined,
      null,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '100',
    ]) {
      expectBreakoutPlaceholder(snapshotBreakout({ score }));
    }
  });

  it('returns the shared placeholder for unusable lives or level', () => {
    for (const lives of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2']) {
      expectBreakoutPlaceholder(snapshotBreakout({ lives }));
    }
    for (const level of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1']) {
      expectBreakoutPlaceholder(snapshotBreakout({ level }));
    }
  });

  it('returns the shared placeholder for an unrecognised status', () => {
    for (const status of [
      undefined,
      null,
      '',
      'won',
      'lost',
      'ended',
      'paused',
      0,
    ]) {
      expectBreakoutPlaceholder(snapshotBreakout({ status }));
    }
  });

  it('returns the shared placeholder when the time label is unusable', () => {
    for (const timeLabel of ['', '   ', undefined, null, 42]) {
      expectPlaceholder(
        toBreakoutReportSummary(
          SNAPSHOT_BREAKOUT,
          timeLabel as unknown as string,
        ),
      );
    }
  });

  it('returns the shared placeholder for a hostile getter without throwing', () => {
    const hostile = {
      ...SNAPSHOT_BREAKOUT,
      get score(): never {
        throw new Error('score is not readable');
      },
    } as unknown as BreakoutSnapshot;

    expect(() => toBreakoutReportSummary(hostile, TIME_LABEL)).not.toThrow();
    expectPlaceholder(toBreakoutReportSummary(hostile, TIME_LABEL));
  });
});

describe('report summary adapter source purity', () => {
  const sources = [
    join(ROOT, 'src', 'games', '2048', 'report.ts'),
    join(ROOT, 'src', 'games', 'breakout', 'report.ts'),
  ].map((path) => ({ path, text: readFileSync(path, 'utf8') }));

  it('never reads the clock or a randomness source', () => {
    for (const { text } of sources) {
      expect(text).not.toMatch(/\bDate\s*\.\s*now\b/);
      expect(text).not.toMatch(/\bMath\s*\.\s*random\b/);
    }
  });

  it('never names the browser globals or storage the adapters avoid', () => {
    for (const { text } of sources) {
      for (const name of ['document', 'window', 'fetch', 'localStorage']) {
        expect(text).not.toContain(name);
      }
    }
  });

  it('only imports the shared contract and its own engine types', () => {
    const allowed = new Set(['./engine', '../../share/report-summary']);

    for (const { text } of sources) {
      const specifiers = [...text.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
        (match) => match[1],
      );

      expect(specifiers.length).toBeGreaterThan(0);
      for (const specifier of specifiers) {
        expect(allowed.has(specifier as string)).toBe(true);
      }
      expect(text).not.toMatch(/\bimport\s*\(/);
    }
  });

  it('uses no explicit any', () => {
    for (const { text } of sources) {
      expect(text).not.toMatch(/\bany\b/);
    }
  });
});
