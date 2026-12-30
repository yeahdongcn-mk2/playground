import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME,
  type ChallengeComparableComparison,
  type ChallengeComparison,
  type ChallengeIncomparableComparison,
  type ChallengeIncomparableReason,
  type ChallengeReportableGameId,
  type ChallengeSide,
} from '../../src/share/challenge-contract';
import { compareChallenge } from '../../src/share/challenge-compare';
import { REPORT_SUMMARY_GAME_IDS } from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'challenge-compare.ts');

const TIME_LABEL = '2026-12-06 12:00';

/** The report title each game actually shows, so fixtures stay realistic. */
const GAME_TITLES: Readonly<Record<ChallengeReportableGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

/** One side of a comparison for a reportable game. */
function side(
  gameId: ChallengeReportableGameId,
  primaryNumber: number,
): ChallengeSide {
  return {
    gameId,
    gameTitle: GAME_TITLES[gameId],
    primaryNumber,
    timeLabel: TIME_LABEL,
  };
}

/**
 * Builds a side with runtime-invalid fields while keeping the test's static
 * type: production input is unvalidated card data, so the comparison must cope
 * with values the contract's types do not describe.
 */
function rawSide(overrides: Readonly<Record<string, unknown>>): ChallengeSide {
  return { ...side('snake', 100), ...overrides } as unknown as ChallengeSide;
}

/** Asserts a comparable result and returns it narrowed for field checks. */
function expectComparable(
  result: ChallengeComparison,
  outcome: ChallengeComparableComparison['outcome'],
): ChallengeComparableComparison {
  expect(result.outcome).toBe(outcome);
  if (result.outcome === 'incomparable') {
    throw new Error(
      `expected ${outcome}, received incomparable (${result.reason})`,
    );
  }
  expect(result.reason).toBeNull();
  return result;
}

/** Asserts an incomparable result and returns it narrowed for field checks. */
function expectIncomparable(
  result: ChallengeComparison,
  reason: ChallengeIncomparableReason,
): ChallengeIncomparableComparison {
  expect(result.outcome).toBe('incomparable');
  if (result.outcome !== 'incomparable') {
    throw new Error(`expected incomparable, received ${result.outcome}`);
  }
  expect(result.reason).toBe(reason);
  return result;
}

/**
 * For each of the six games, the target number that makes you win or lose when
 * your primary number is 100. Minesweeper is the only lower-is-better game, so
 * its numbers are the other way around.
 */
const COMPARABLE_GAMES: readonly {
  readonly gameId: ChallengeReportableGameId;
  /** Friend's number worse than 100, so you win. */
  readonly winningNumber: number;
  /** Friend's number better than 100, so you lose. */
  readonly losingNumber: number;
}[] = [
  { gameId: 'snake', winningNumber: 80, losingNumber: 120 },
  { gameId: 'tetris', winningNumber: 80, losingNumber: 120 },
  { gameId: '2048', winningNumber: 80, losingNumber: 120 },
  { gameId: 'breakout', winningNumber: 80, losingNumber: 120 },
  { gameId: 'minesweeper', winningNumber: 120, losingNumber: 80 },
  { gameId: 'zhen-sha', winningNumber: 80, losingNumber: 120 },
];

describe('compareChallenge comparable rounds', () => {
  it('covers every reportable game exactly once', () => {
    expect(COMPARABLE_GAMES.map(({ gameId }) => gameId).sort()).toEqual(
      [...REPORT_SUMMARY_GAME_IDS].sort(),
    );
  });

  it('reports win, loss and tie for each of the six games', () => {
    for (const { gameId, winningNumber, losingNumber } of COMPARABLE_GAMES) {
      const yours = side(gameId, 100);

      const won = expectComparable(
        compareChallenge(yours, side(gameId, winningNumber)),
        'win',
      );
      expect(won.yours).toBe(yours);
      expect(won.target.gameId).toBe(gameId);

      expectComparable(
        compareChallenge(yours, side(gameId, losingNumber)),
        'loss',
      );

      const tied = expectComparable(
        compareChallenge(yours, side(gameId, 100)),
        'tie',
      );
      expect(tied.yours).toBe(yours);
    }
  });

  it('keeps the winning and losing numbers aligned with the direction table', () => {
    for (const { gameId, winningNumber, losingNumber } of COMPARABLE_GAMES) {
      const direction = CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME[gameId];
      if (direction === 'higher-is-better') {
        expect(winningNumber).toBeLessThan(100);
        expect(losingNumber).toBeGreaterThan(100);
      } else {
        expect(winningNumber).toBeGreaterThan(100);
        expect(losingNumber).toBeLessThan(100);
      }
    }
  });

  it('lets a lower minesweeper time win and a higher time lose', () => {
    const faster = side('minesweeper', 38);
    const slower = side('minesweeper', 52);

    expectComparable(compareChallenge(faster, slower), 'win');
    expectComparable(compareChallenge(slower, faster), 'loss');
  });

  it('lets a higher score win for the five higher-is-better games', () => {
    for (const gameId of REPORT_SUMMARY_GAME_IDS) {
      if (gameId === 'minesweeper') {
        continue;
      }
      const higher = side(gameId, 200);
      const lower = side(gameId, 100);

      expectComparable(compareChallenge(higher, lower), 'win');
      expectComparable(compareChallenge(lower, higher), 'loss');
    }
  });

  it('carries both sides unchanged and no reason when comparable', () => {
    const yours = side('snake', 42);
    const target = side('snake', 42);
    const result = expectComparable(compareChallenge(yours, target), 'tie');

    expect(result.yours).toBe(yours);
    expect(result.target).toBe(target);
    expect(result.reason).toBeNull();
  });
});

describe('compareChallenge incomparable reasons', () => {
  it('reports target-missing with a null target when no target is supplied', () => {
    const yours = side('minesweeper', 38);
    const result = expectIncomparable(
      compareChallenge(yours, null),
      'target-missing',
    );

    expect(result.target).toBeNull();
    expect(result.yours).toBe(yours);
  });

  it('checks for a missing target before any side is validated', () => {
    const invalid = rawSide({
      gameId: 'blank',
      gameTitle: '',
      primaryNumber: Number.NaN,
    });

    const result = expectIncomparable(
      compareChallenge(invalid, null),
      'target-missing',
    );
    expect(result.target).toBeNull();
    expect(result.yours).toBe(invalid);
  });

  it('reports unsupported-game when either game id is outside the six games', () => {
    const yours = side('snake', 100);

    const unsupportedTarget = rawSide({ gameId: 'blank' });
    const targetOnly = expectIncomparable(
      compareChallenge(yours, unsupportedTarget),
      'unsupported-game',
    );
    expect(targetOnly.target).toBe(unsupportedTarget);

    const unsupportedYours = rawSide({ gameId: 'unknown' });
    const yoursOnly = expectIncomparable(
      compareChallenge(unsupportedYours, side('snake', 100)),
      'unsupported-game',
    );
    expect(yoursOnly.yours).toBe(unsupportedYours);
    expect(yoursOnly.target).not.toBeNull();
  });

  it('reports unsupported-game for a non-string or wrongly-cased game id', () => {
    for (const gameId of [
      42,
      null,
      undefined,
      true,
      {},
      [],
      Symbol('snake'),
      'Snake',
      'tetris ',
    ]) {
      const yours = rawSide({ gameId });
      const result = expectIncomparable(
        compareChallenge(yours, side('snake', 100)),
        'unsupported-game',
      );
      expect(result.target).not.toBeNull();
    }
  });

  it('checks unsupported game ids before the mismatch and field checks', () => {
    const yours = side('snake', 100);
    const unsupportedTarget = rawSide({
      gameId: 'blank',
      gameTitle: '',
      primaryNumber: Number.NaN,
    });

    expectIncomparable(
      compareChallenge(yours, unsupportedTarget),
      'unsupported-game',
    );
  });

  it('reports game-mismatch with the actual target when two games differ', () => {
    const yours = side('minesweeper', 38);
    const target = side('2048', 4096);
    const result = expectIncomparable(
      compareChallenge(yours, target),
      'game-mismatch',
    );

    expect(result.yours).toBe(yours);
    expect(result.target).toBe(target);
  });

  it('checks the game mismatch before malformed fields', () => {
    const yours = side('snake', 100);
    const target = rawSide({
      gameId: 'tetris',
      gameTitle: '',
      primaryNumber: Number.NaN,
      timeLabel: '',
    });

    expectIncomparable(
      compareChallenge(yours, target),
      'game-mismatch',
    );
  });

  it('reports invalid-field for a non-finite primary number on either side', () => {
    const targetCases: readonly number[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const primaryNumber of targetCases) {
      const target = rawSide({ primaryNumber });
      const result = expectIncomparable(
        compareChallenge(side('snake', 100), target),
        'invalid-field',
      );
      expect(result.target).toBe(target);
    }

    for (const primaryNumber of targetCases) {
      const yours = rawSide({ primaryNumber });
      expectIncomparable(
        compareChallenge(yours, side('snake', 100)),
        'invalid-field',
      );
    }

    expectIncomparable(
      compareChallenge(
        rawSide({ primaryNumber: '100' }),
        side('snake', 100),
      ),
      'invalid-field',
    );
    expectIncomparable(
      compareChallenge(
        side('snake', 100),
        rawSide({ primaryNumber: undefined }),
      ),
      'invalid-field',
    );
  });

  it('reports invalid-field for blank or non-string titles and time labels', () => {
    const invalidYours: readonly Readonly<Record<string, unknown>>[] = [
      { gameTitle: '' },
      { gameTitle: '   ' },
      { gameTitle: 42 },
      { gameTitle: undefined },
      { timeLabel: '' },
      { timeLabel: '\t\n' },
      { timeLabel: 42 },
      { timeLabel: undefined },
    ];
    for (const overrides of invalidYours) {
      const yours = rawSide(overrides);
      const result = expectIncomparable(
        compareChallenge(yours, side('snake', 100)),
        'invalid-field',
      );
      expect(result.yours).toBe(yours);
    }

    const invalidTargets: readonly Readonly<Record<string, unknown>>[] = [
      { gameTitle: '' },
      { gameTitle: '   ' },
      { gameTitle: null },
      { timeLabel: '' },
      { timeLabel: '  ' },
      { timeLabel: null },
    ];
    for (const overrides of invalidTargets) {
      const target = rawSide(overrides);
      const result = expectIncomparable(
        compareChallenge(side('snake', 100), target),
        'invalid-field',
      );
      expect(result.target).toBe(target);
    }
  });
});

describe('compareChallenge purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  const forbiddenGlobals: readonly {
    readonly name: string;
    readonly pattern: RegExp;
    readonly samples: readonly string[];
  }[] = [
    {
      name: 'the wall clock',
      pattern: /\bDate\b/,
      samples: ['const now = new Date();', 'const now = Date();'],
    },
    {
      name: 'the performance clock',
      pattern: /\bperformance\b/,
      samples: ['const startedAt = performance.now();'],
    },
    {
      name: 'randomness',
      pattern: /\bMath\s*\.\s*random\b/,
      samples: ['const roll = Math.random();'],
    },
    {
      name: 'crypto randomness',
      pattern: /\bcrypto\b/,
      samples: ['crypto.randomUUID();'],
    },
    {
      name: 'local storage',
      pattern: /\blocalStorage\b/,
      samples: ['localStorage.getItem("challenge");'],
    },
    {
      name: 'session storage',
      pattern: /\bsessionStorage\b/,
      samples: ['sessionStorage.getItem("challenge");'],
    },
    {
      name: 'the document',
      pattern: /\bdocument\b/,
      samples: ['document.body.textContent;'],
    },
    {
      name: 'the window',
      pattern: /\bwindow\b/,
      samples: ['window.location.href;'],
    },
    {
      name: 'the navigator',
      pattern: /\bnavigator\b/,
      samples: ['navigator.sendBeacon("/challenge");'],
    },
    {
      name: 'XMLHttpRequest',
      pattern: /\bXMLHttpRequest\b/,
      samples: ['new XMLHttpRequest();'],
    },
    {
      name: 'WebSocket',
      pattern: /\bWebSocket\b/,
      samples: ['new WebSocket("wss://example.test");'],
    },
    {
      name: 'the network',
      pattern: /\bfetch\b/,
      samples: ['fetch("/challenge");'],
    },
    {
      name: 'a timer',
      pattern: /\bset(?:Timeout|Interval)\b/,
      samples: ['setTimeout(() => {}, 0);'],
    },
    {
      name: 'the Intl formatter',
      pattern: /\bIntl\b/,
      samples: ['new Intl.DateTimeFormat();'],
    },
    {
      name: 'the process clock',
      pattern: /\bprocess\b/,
      samples: ['process.hrtime.bigint();'],
    },
    {
      name: 'CommonJS require',
      pattern: /\brequire\s*\(/,
      samples: ['require("node:fs");'],
    },
  ];

  it('imports only the challenge contract and the report-summary contract', () => {
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(['./challenge-contract', './report-summary']).toContain(specifier);
    }
    expect(code).not.toMatch(/\bimport\s*\(/);
  });

  it('never names the clock, randomness, storage, the DOM or the network', () => {
    for (const { name, pattern } of forbiddenGlobals) {
      expect(code, `challenge-compare must not touch ${name}`).not.toMatch(
        pattern,
      );
    }
  });

  it('would catch a forbidden call added later', () => {
    for (const { name, pattern, samples } of forbiddenGlobals) {
      for (const sample of samples) {
        expect(pattern.test(sample), `${name}: ${sample}`).toBe(true);
      }
    }
  });

  it('uses no explicit any or CommonJS interop', () => {
    expect(code).not.toMatch(/\bany\b/);
    expect(code).not.toMatch(/\bmodule\s*\.\s*exports\b/);
  });

  it('does not mutate frozen inputs and stays deterministic', () => {
    const yours = Object.freeze(side('minesweeper', 38));
    const target = Object.freeze(side('minesweeper', 52));

    const first = compareChallenge(yours, target);
    const second = compareChallenge(yours, target);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(yours).toEqual(side('minesweeper', 38));
    expect(target).toEqual(side('minesweeper', 52));
  });

  it('returns a function that needs no clock, storage or DOM to run', () => {
    expect(typeof compareChallenge).toBe('function');
    expect(compareChallenge.length).toBe(2);
  });
});
