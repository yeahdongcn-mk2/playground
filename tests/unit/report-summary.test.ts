import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Game2048Snapshot } from '../../src/games/2048/engine';
import type { BreakoutSnapshot } from '../../src/games/breakout/engine';
import type {
  MinesweeperBoard,
  MinesweeperCell,
  MinesweeperSnapshot,
} from '../../src/games/minesweeper/engine';
import {
  toReportSummary,
  type ReportSummaryGameId,
} from '../../src/games/report-summary';
import type { SnakeSnapshot } from '../../src/games/snake/engine';
import type { Board, TetrisSnapshot } from '../../src/games/tetris/engine';
import type {
  SettlementSlash,
  ZhenShaSettlement,
} from '../../src/games/zhen-sha/settlement';
import type { ZhenShaReportState } from '../../src/games/zhen-sha/report';
import {
  REPORT_SUMMARY_GAME_IDS,
  REPORT_SUMMARY_PLACEHOLDER,
  isReportSummaryGameId,
  reportSummaryPlaceholder,
  type ReportSummary,
} from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TIME_LABEL = '2026-12-03 21:25';
const LONG_ELAPSED_MS = 86_400_000;

/** Assert the one shared fallback shape, field by field. */
function expectPlaceholder(summary: ReportSummary): void {
  expect(summary).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  expect(summary).toEqual(reportSummaryPlaceholder());
  expect(summary.gameId).toBe('unknown');
  expect(summary.gameTitle).toBe('未知游戏');
  expect(summary.result).toBe('ended');
  expect(summary.primaryNumber).toBe(0);
  expect(summary.secondaryNumbers).toEqual([]);
  expect(summary.timeLabel).toBe('时间未知');
  expect(summary.accent).toBe('#857f87');
}

/** A fixed, complete snake finish with a four-cell body and a 120 score. */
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

/** An empty, correctly sized Tetris board; the summary never reads it. */
function emptyBoard(width = 10, height = 20): Board {
  return Array.from({ length: height }, () =>
    Array.from({ length: width }, () => null),
  );
}

/** A fixed Tetris finish at level 2 with 12 cleared lines. */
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

/** A fixed, complete 2048 board whose largest tile is 2048. */
const GAME_2048_FIXTURE: Game2048Snapshot = {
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

const EXPECTED_2048: ReportSummary = {
  gameId: '2048',
  gameTitle: '2048',
  result: 'lost',
  primaryNumber: 12345,
  secondaryNumbers: [2048, 5],
  timeLabel: TIME_LABEL,
  accent: '#fbbf24',
};

/** A fixed, complete Breakout game-over snapshot at level 3. */
const BREAKOUT_FIXTURE: BreakoutSnapshot = {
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

const EXPECTED_BREAKOUT: ReportSummary = {
  gameId: 'breakout',
  gameTitle: '打砖块',
  result: 'lost',
  primaryNumber: 1250,
  secondaryNumbers: [3, 2],
  timeLabel: TIME_LABEL,
  accent: '#22d3ee',
};

/** Build one hidden Minesweeper cell; the summary never reads the layout. */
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

/** Build a well-shaped Minesweeper board for one fixture. */
function boardOf(rows: number, cols: number): MinesweeperBoard {
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, col) => cellAt(row, col)),
  );
}

const MINESWEEPER_WON: MinesweeperSnapshot = {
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

const MINESWEEPER_LOST: MinesweeperSnapshot = {
  ...MINESWEEPER_WON,
  flaggedCount: 1,
  remainingMines: 9,
  status: 'lost',
  elapsedMs: 5000,
  explodedCell: { row: 2, col: 3 },
};

const MINESWEEPER_PLAYING: MinesweeperSnapshot = {
  ...MINESWEEPER_WON,
  rows: 16,
  cols: 16,
  mineCount: 40,
  flaggedCount: 2,
  remainingMines: 38,
  status: 'playing',
  elapsedMs: 2500,
  board: boardOf(16, 16),
};

const EXPECTED_MINESWEEPER_WON: ReportSummary = {
  gameId: 'minesweeper',
  gameTitle: '扫雷',
  result: 'won',
  primaryNumber: 12.3,
  secondaryNumbers: [10, 81, 0],
  timeLabel: TIME_LABEL,
  accent: '#f472b6',
};

/** A fixed three-arc blade-light trail; only its length is summary-visible. */
const SLASHES: readonly SettlementSlash[] = [
  {
    step: 12,
    tone: 'gold',
    start: { x: 0.22, y: 0.5 },
    control: { x: 0.5, y: 0.4 },
    end: { x: 0.78, y: 0.56 },
  },
  {
    step: 24,
    tone: 'cinnabar',
    start: { x: 0.24, y: 0.52 },
    control: { x: 0.52, y: 0.42 },
    end: { x: 0.8, y: 0.58 },
  },
  {
    step: 36,
    tone: 'ash',
    start: { x: 0.26, y: 0.54 },
    control: { x: 0.54, y: 0.44 },
    end: { x: 0.82, y: 0.6 },
  },
];

const ZHEN_SHA_SETTLEMENT: ZhenShaSettlement = {
  perfects: 7,
  elapsedMs: 12349,
  boss: { name: '赤面', phase: 2 },
  slashes: SLASHES,
};

const ZHEN_SHA_WON: ZhenShaReportState = {
  settlement: ZHEN_SHA_SETTLEMENT,
  status: 'won',
};

const EXPECTED_ZHEN_SHA: ReportSummary = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞',
  result: 'won',
  primaryNumber: 7,
  secondaryNumbers: [12.3, 2, 3],
  timeLabel: TIME_LABEL,
  accent: '#f6c453',
};

function snakeWith(overrides: Record<string, unknown>): SnakeSnapshot {
  return { ...SNAKE_FIXTURE, ...overrides } as unknown as SnakeSnapshot;
}

function tetrisWith(overrides: Record<string, unknown>): TetrisSnapshot {
  return { ...TETRIS_FIXTURE, ...overrides } as unknown as TetrisSnapshot;
}

function game2048With(overrides: Record<string, unknown>): Game2048Snapshot {
  return { ...GAME_2048_FIXTURE, ...overrides } as unknown as Game2048Snapshot;
}

function breakoutWith(overrides: Record<string, unknown>): BreakoutSnapshot {
  return { ...BREAKOUT_FIXTURE, ...overrides } as unknown as BreakoutSnapshot;
}

function minesweeperWith(
  overrides: Record<string, unknown>,
): MinesweeperSnapshot {
  return { ...MINESWEEPER_WON, ...overrides } as unknown as MinesweeperSnapshot;
}

function settlementWith(
  overrides: Record<string, unknown>,
): ZhenShaSettlement {
  return { ...ZHEN_SHA_SETTLEMENT, ...overrides } as unknown as ZhenShaSettlement;
}

function zhenShaWith(overrides: Record<string, unknown>): ZhenShaReportState {
  return { ...ZHEN_SHA_WON, ...overrides } as unknown as ZhenShaReportState;
}

/** Every valid fixture, keyed by the id the dispatcher selects with it. */
const FIXTURES: readonly (readonly [ReportSummaryGameId, unknown])[] = [
  ['snake', SNAKE_FIXTURE],
  ['tetris', TETRIS_FIXTURE],
  ['2048', GAME_2048_FIXTURE],
  ['breakout', BREAKOUT_FIXTURE],
  ['minesweeper', MINESWEEPER_WON],
  ['zhen-sha', ZHEN_SHA_WON],
];

describe('toReportSummary dispatch', () => {
  it('covers exactly the six shared game ids', () => {
    expect(FIXTURES.map(([gameId]) => gameId)).toEqual([
      ...REPORT_SUMMARY_GAME_IDS,
    ]);

    for (const [gameId, fixture] of FIXTURES) {
      expect(toReportSummary(gameId, fixture, TIME_LABEL).gameId).toBe(gameId);
    }
  });

  it('maps snake to the complete shared summary and keeps every branch', () => {
    expect(toReportSummary('snake', SNAKE_FIXTURE, TIME_LABEL)).toEqual(
      EXPECTED_SNAKE,
    );
    expect(
      toReportSummary('snake', snakeWith({ status: 'won' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_SNAKE, result: 'won' });
    expect(
      toReportSummary('snake', snakeWith({ status: 'running' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_SNAKE, result: 'ended' });
  });

  it('maps the snake zero-score boundary to a zero headline', () => {
    const summary = toReportSummary(
      'snake',
      snakeWith({ score: 0, snake: [{ x: 0, y: 0 }], stepMs: 150 }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_SNAKE,
      primaryNumber: 0,
      secondaryNumbers: [1, 150],
    });
  });

  it('maps tetris to the complete shared summary and keeps every branch', () => {
    expect(toReportSummary('tetris', TETRIS_FIXTURE, TIME_LABEL)).toEqual(
      EXPECTED_TETRIS,
    );
    expect(
      toReportSummary('tetris', tetrisWith({ status: 'running' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_TETRIS, result: 'ended' });
  });

  it('maps the tetris zero-score boundary to a zero headline', () => {
    expect(
      toReportSummary(
        'tetris',
        tetrisWith({ score: 0, lines: 0, level: 1 }),
        TIME_LABEL,
      ),
    ).toEqual({
      ...EXPECTED_TETRIS,
      primaryNumber: 0,
      secondaryNumbers: [0, 1],
    });
  });

  it('maps 2048 to the complete shared summary and keeps every branch', () => {
    expect(toReportSummary('2048', GAME_2048_FIXTURE, TIME_LABEL)).toEqual(
      EXPECTED_2048,
    );
    expect(
      toReportSummary('2048', game2048With({ status: 'playing' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_2048, result: 'ended' });
  });

  it('maps the 2048 zero-score boundary from the board', () => {
    expect(
      toReportSummary(
        '2048',
        game2048With({
          score: 0,
          board: [
            [2, null, null, null],
            [null, null, null, null],
            [null, null, null, null],
            [null, null, null, null],
          ],
        }),
        TIME_LABEL,
      ),
    ).toEqual({
      ...EXPECTED_2048,
      primaryNumber: 0,
      secondaryNumbers: [2, 15],
    });
  });

  it('maps breakout to the complete shared summary and keeps every branch', () => {
    expect(toReportSummary('breakout', BREAKOUT_FIXTURE, TIME_LABEL)).toEqual(
      EXPECTED_BREAKOUT,
    );
    expect(
      toReportSummary(
        'breakout',
        breakoutWith({ status: 'levelclear' }),
        TIME_LABEL,
      ),
    ).toEqual({ ...EXPECTED_BREAKOUT, result: 'won' });
    expect(
      toReportSummary(
        'breakout',
        breakoutWith({ status: 'running' }),
        TIME_LABEL,
      ),
    ).toEqual({ ...EXPECTED_BREAKOUT, result: 'ended' });
  });

  it('maps the breakout zero-score and zero-lives boundary', () => {
    expect(
      toReportSummary(
        'breakout',
        breakoutWith({ score: 0, lives: 0, level: 1 }),
        TIME_LABEL,
      ),
    ).toEqual({
      ...EXPECTED_BREAKOUT,
      primaryNumber: 0,
      secondaryNumbers: [1, 0],
    });
  });

  it('maps minesweeper to the complete shared summary and keeps every branch', () => {
    expect(toReportSummary('minesweeper', MINESWEEPER_WON, TIME_LABEL)).toEqual(
      EXPECTED_MINESWEEPER_WON,
    );
    expect(
      toReportSummary('minesweeper', MINESWEEPER_LOST, TIME_LABEL),
    ).toEqual({
      ...EXPECTED_MINESWEEPER_WON,
      result: 'lost',
      primaryNumber: 5,
      secondaryNumbers: [10, 81, 9],
    });
    expect(
      toReportSummary('minesweeper', MINESWEEPER_PLAYING, TIME_LABEL),
    ).toEqual({
      ...EXPECTED_MINESWEEPER_WON,
      result: 'ended',
      primaryNumber: 2.5,
      secondaryNumbers: [40, 256, 38],
    });
  });

  it('maps the minesweeper zero-time boundary to positive zero', () => {
    const summary = toReportSummary(
      'minesweeper',
      minesweeperWith({ elapsedMs: 0 }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_MINESWEEPER_WON,
      primaryNumber: 0,
    });
    expect(Object.is(summary.primaryNumber, -0)).toBe(false);
  });

  it('keeps a very long minesweeper run as whole elapsed seconds', () => {
    expect(
      toReportSummary(
        'minesweeper',
        minesweeperWith({ status: 'lost', elapsedMs: LONG_ELAPSED_MS }),
        TIME_LABEL,
      ),
    ).toEqual({
      ...EXPECTED_MINESWEEPER_WON,
      result: 'lost',
      primaryNumber: 86400,
      secondaryNumbers: [10, 81, 0],
    });
  });

  it('maps zhen-sha to the complete shared summary and keeps every branch', () => {
    expect(toReportSummary('zhen-sha', ZHEN_SHA_WON, TIME_LABEL)).toEqual(
      EXPECTED_ZHEN_SHA,
    );
    expect(
      toReportSummary('zhen-sha', zhenShaWith({ status: 'lost' }), TIME_LABEL),
    ).toEqual({ ...EXPECTED_ZHEN_SHA, result: 'lost' });
    expect(
      toReportSummary(
        'zhen-sha',
        zhenShaWith({ status: 'playing' }),
        TIME_LABEL,
      ),
    ).toEqual({ ...EXPECTED_ZHEN_SHA, result: 'ended' });
  });

  it('maps the zhen-sha zero-time and zero-perfect boundary', () => {
    const summary = toReportSummary(
      'zhen-sha',
      zhenShaWith({
        settlement: settlementWith({ perfects: 0, elapsedMs: 0 }),
        status: 'playing',
      }),
      TIME_LABEL,
    );

    expect(summary).toEqual({
      ...EXPECTED_ZHEN_SHA,
      result: 'ended',
      primaryNumber: 0,
      secondaryNumbers: [0, 2, 3],
    });
    expect(Object.is(summary.secondaryNumbers[0], -0)).toBe(false);
  });

  it('keeps a very long zhen-sha duel as whole elapsed seconds', () => {
    expect(
      toReportSummary(
        'zhen-sha',
        zhenShaWith({
          settlement: settlementWith({ elapsedMs: LONG_ELAPSED_MS }),
        }),
        TIME_LABEL,
      ),
    ).toEqual({
      ...EXPECTED_ZHEN_SHA,
      secondaryNumbers: [86400, 2, 3],
    });
  });

  it('maps every remaining non-terminal status to ended', () => {
    for (const status of ['ready', 'paused'] as const) {
      expect(
        toReportSummary('snake', snakeWith({ status }), TIME_LABEL).result,
      ).toBe('ended');
      expect(
        toReportSummary('tetris', tetrisWith({ status }), TIME_LABEL).result,
      ).toBe('ended');
    }
    expect(
      toReportSummary(
        'minesweeper',
        minesweeperWith({ status: 'ready' }),
        TIME_LABEL,
      ).result,
    ).toBe('ended');
  });
});

describe('toReportSummary fallbacks', () => {
  it('returns the shared placeholder for an unknown game id', () => {
    for (const gameId of [
      'blank',
      'unknown',
      '',
      'snake ',
      ' SNAKE',
      'SNAKE',
      'tetris ',
      '2048x',
      'not-a-game',
      'zhen_sha',
      0,
      1,
      true,
      null,
      undefined,
      {},
      [],
    ]) {
      expectPlaceholder(toReportSummary(gameId, SNAKE_FIXTURE, TIME_LABEL));
    }
  });

  it('returns the shared placeholder for a non-object final state', () => {
    for (const [gameId] of FIXTURES) {
      for (const finalState of [
        undefined,
        null,
        'snapshot',
        42,
        true,
        [],
        () => SNAKE_FIXTURE,
      ]) {
        expectPlaceholder(toReportSummary(gameId, finalState, TIME_LABEL));
      }
    }
  });

  it('replaces every adapter fallback with the shared placeholder', () => {
    expectPlaceholder(toReportSummary('snake', {}, TIME_LABEL));
    expectPlaceholder(
      toReportSummary('snake', snakeWith({ score: -1 }), TIME_LABEL),
    );
    expectPlaceholder(toReportSummary('tetris', {}, TIME_LABEL));
    expectPlaceholder(
      toReportSummary('tetris', tetrisWith({ level: 0 }), TIME_LABEL),
    );
    expectPlaceholder(toReportSummary('2048', {}, TIME_LABEL));
    expectPlaceholder(
      toReportSummary('2048', game2048With({ board: [] }), TIME_LABEL),
    );
    expectPlaceholder(toReportSummary('breakout', {}, TIME_LABEL));
    expectPlaceholder(
      toReportSummary('breakout', breakoutWith({ lives: -1 }), TIME_LABEL),
    );
    expectPlaceholder(toReportSummary('minesweeper', {}, TIME_LABEL));
    expectPlaceholder(
      toReportSummary('minesweeper', minesweeperWith({ elapsedMs: -1 }), TIME_LABEL),
    );
    expectPlaceholder(toReportSummary('zhen-sha', {}, TIME_LABEL));
    expectPlaceholder(
      toReportSummary(
        'zhen-sha',
        zhenShaWith({ settlement: settlementWith({ slashes: [] }) }),
        TIME_LABEL,
      ),
    );
  });

  it('returns the shared placeholder for an unusable time label', () => {
    for (const [gameId, fixture] of FIXTURES) {
      for (const timeLabel of ['', '   ', undefined, null, 42]) {
        expectPlaceholder(
          toReportSummary(
            gameId,
            fixture,
            timeLabel as unknown as string,
          ),
        );
      }
    }
  });

  it('does not let a hostile getter escape', () => {
    const hostile = {
      get status(): never {
        throw new Error('status is not readable');
      },
    };

    for (const [gameId] of FIXTURES) {
      expect(() =>
        toReportSummary(gameId, hostile, TIME_LABEL),
      ).not.toThrow();
      expectPlaceholder(toReportSummary(gameId, hostile, TIME_LABEL));
    }
  });

  it('returns deep-equal fallbacks whose arrays are never shared', () => {
    const first = toReportSummary('unknown', SNAKE_FIXTURE, TIME_LABEL);
    const second = toReportSummary('unknown', SNAKE_FIXTURE, TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first.secondaryNumbers).not.toBe(
      REPORT_SUMMARY_PLACEHOLDER.secondaryNumbers,
    );
  });
});

describe('toReportSummary purity', () => {
  it('is deterministic and never reuses a summary or its number array', () => {
    for (const [gameId, fixture] of FIXTURES) {
      const first = toReportSummary(gameId, fixture, TIME_LABEL);
      const second = toReportSummary(gameId, fixture, TIME_LABEL);

      expect(first).toEqual(second);
      expect(first).not.toBe(second);
      expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    }
  });

  it('does not mutate any final state it reads', () => {
    for (const [gameId, fixture] of FIXTURES) {
      const before = structuredClone(fixture);

      toReportSummary(gameId, fixture, TIME_LABEL);

      expect(fixture).toEqual(before);
    }
  });

  it('does not let a revoked proxy escape as an exception', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();

    expect(() => toReportSummary('snake', proxy, TIME_LABEL)).not.toThrow();
    expectPlaceholder(toReportSummary('snake', proxy, TIME_LABEL));
  });
});

describe('toReportSummary shared game id predicate', () => {
  it('accepts every valid id the shared predicate accepts', () => {
    for (const [gameId, fixture] of FIXTURES) {
      expect(isReportSummaryGameId(gameId)).toBe(true);
      expect(toReportSummary(gameId, fixture, TIME_LABEL).gameId).toBe(gameId);
    }
  });

  it('returns the placeholder for unknown and non-string ids the shared predicate rejects', () => {
    for (const gameId of [
      'unknown',
      'blank',
      'SNAKE',
      'snake ',
      0,
      1,
      true,
      null,
      undefined,
      {},
      [],
    ]) {
      expect(isReportSummaryGameId(gameId)).toBe(false);
      expectPlaceholder(toReportSummary(gameId, SNAKE_FIXTURE, TIME_LABEL));
    }
  });
});

describe('report summary source constraints', () => {
  const paths: readonly (readonly [string, string])[] = [
    ['snake', join(ROOT, 'src', 'games', 'snake', 'report.ts')],
    ['tetris', join(ROOT, 'src', 'games', 'tetris', 'report.ts')],
    ['2048', join(ROOT, 'src', 'games', '2048', 'report.ts')],
    ['breakout', join(ROOT, 'src', 'games', 'breakout', 'report.ts')],
    ['minesweeper', join(ROOT, 'src', 'games', 'minesweeper', 'report.ts')],
    ['zhen-sha', join(ROOT, 'src', 'games', 'zhen-sha', 'report.ts')],
    ['dispatch', join(ROOT, 'src', 'games', 'report-summary.ts')],
  ];
  const sources = paths.map(
    ([name, path]) => [name, readFileSync(path, 'utf8')] as const,
  );

  it('scans all six adapters and the dispatcher', () => {
    expect(sources.map(([name]) => name)).toEqual([
      'snake',
      'tetris',
      '2048',
      'breakout',
      'minesweeper',
      'zhen-sha',
      'dispatch',
    ]);
  });

  it('never names the browser globals or storage the adapters avoid', () => {
    for (const [, source] of sources) {
      for (const forbidden of ['document', 'window', 'localStorage']) {
        expect(source).not.toContain(forbidden);
      }
    }
  });

  it('never reads the clock or a randomness source', () => {
    for (const [, source] of sources) {
      expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
      expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    }
  });

  it('uses no explicit any in the dispatch module', () => {
    const dispatch = sources.find(([name]) => name === 'dispatch');
    expect(dispatch).toBeDefined();
    if (dispatch === undefined) {
      return;
    }
    expect(dispatch[1]).not.toMatch(/\bany\b/);
  });

  it('loads nothing dynamically in the dispatch module', () => {
    const dispatch = sources.find(([name]) => name === 'dispatch');
    expect(dispatch).toBeDefined();
    if (dispatch === undefined) {
      return;
    }
    expect(dispatch[1]).not.toMatch(/\bimport\s*\(/);
  });

  it('imports the shared game id predicate instead of a local copy', () => {
    const dispatch = sources.find(([name]) => name === 'dispatch');
    expect(dispatch).toBeDefined();
    if (dispatch === undefined) {
      return;
    }
    expect(dispatch[1]).not.toMatch(/\bfunction\s+isReportSummaryGameId\b/);
    expect(dispatch[1]).toMatch(
      /import\s*\{[\s\S]*?\bisReportSummaryGameId\b[\s\S]*?\}\s*from\s*'\.\.\/share\/report-summary'/,
    );
    expect(dispatch[1]).toMatch(/\bisReportSummaryGameId\s*\(\s*gameId\s*\)/);
  });
});
