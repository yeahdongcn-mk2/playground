import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REPORT_SUMMARY_GAME_IDS,
  reportSummaryPlaceholder,
} from '../../src/share/report-summary';
import {
  CHALLENGE_INCOMPARABLE_REASONS,
  CHALLENGE_OUTCOME_LABELS,
  CHALLENGE_OUTCOMES,
  CHALLENGE_PRIMARY_DIRECTIONS,
  CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME,
  type ChallengeComparison,
  type ChallengeIncomparableReason,
  type ChallengeOutcome,
  type ChallengeReportableGameId,
  type ChallengeSide,
  type CompareChallenge,
} from '../../src/share/challenge-contract';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'challenge-contract.ts');

const MINESWEEPER_SIDE: ChallengeSide = {
  gameId: 'minesweeper',
  gameTitle: '扫雷',
  primaryNumber: 38,
  timeLabel: '2026-12-06 12:00',
};

const MINESWEEPER_FRIEND_SIDE: ChallengeSide = {
  gameId: 'minesweeper',
  gameTitle: '扫雷',
  primaryNumber: 52,
  timeLabel: '2026-12-05 21:30',
};

const SNAKE_SIDE: ChallengeSide = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  primaryNumber: 100,
  timeLabel: '2026-12-06 12:00',
};

const SNAKE_FRIEND_SIDE: ChallengeSide = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  primaryNumber: 200,
  timeLabel: '2026-12-05 21:30',
};

/** Narrows a raw side game id the way a comparison module has to. */
function isChallengeReportableGameId(
  gameId: ChallengeSide['gameId'],
): gameId is ChallengeReportableGameId {
  return (REPORT_SUMMARY_GAME_IDS as readonly string[]).includes(gameId);
}

describe('challenge outcome copy', () => {
  it('lists exactly the four outcomes in display order', () => {
    expect([...CHALLENGE_OUTCOMES]).toEqual([
      'win',
      'loss',
      'tie',
      'incomparable',
    ]);
    expect(Object.keys(CHALLENGE_OUTCOME_LABELS)).toEqual([
      ...CHALLENGE_OUTCOMES,
    ]);
  });

  it('gives every outcome the one stable label the result block may show', () => {
    expect(CHALLENGE_OUTCOME_LABELS).toEqual({
      win: '胜',
      loss: '负',
      tie: '平',
      incomparable: '无法比较',
    });
  });

  it('never reuses a label across two outcomes', () => {
    const labels = Object.values(CHALLENGE_OUTCOME_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('freezes the label table so a renderer cannot mutate the shared copy', () => {
    expect(Object.isFrozen(CHALLENGE_OUTCOME_LABELS)).toBe(true);
  });
});

describe('challenge incomparable reasons', () => {
  it('covers exactly the four required categories', () => {
    expect([...CHALLENGE_INCOMPARABLE_REASONS]).toEqual([
      'target-missing',
      'unsupported-game',
      'game-mismatch',
      'invalid-field',
    ]);
    expect(new Set(CHALLENGE_INCOMPARABLE_REASONS).size).toBe(4);
  });

  it('keeps each reason a distinct string literal', () => {
    const reasons: readonly ChallengeIncomparableReason[] = [
      ...CHALLENGE_INCOMPARABLE_REASONS,
    ];
    for (const reason of reasons) {
      expect(typeof reason).toBe('string');
      expect(reason.length).toBeGreaterThan(0);
    }
  });
});

describe('challenge primary-number directions', () => {
  it('defines a direction for all six report-summary games', () => {
    // `Object.keys` sorts integer-like keys ("2048") first, so compare the
    // key sets rather than the insertion order.
    expect(Object.keys(CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME).sort()).toEqual(
      [...REPORT_SUMMARY_GAME_IDS].sort(),
    );
    for (const gameId of REPORT_SUMMARY_GAME_IDS) {
      expect(CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME[gameId]).toBeDefined();
    }
  });

  it('makes minesweeper the only lower-is-better game', () => {
    const lowerIsBetter = Object.entries(
      CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME,
    ).filter(([, direction]) => direction === 'lower-is-better');

    expect(lowerIsBetter).toEqual([['minesweeper', 'lower-is-better']]);
    expect(CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME.minesweeper).toBe(
      'lower-is-better',
    );
  });

  it('only uses a declared direction value', () => {
    for (const direction of Object.values(
      CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME,
    )) {
      expect(CHALLENGE_PRIMARY_DIRECTIONS).toContain(direction);
    }
  });

  it('freezes the direction table', () => {
    expect(Object.isFrozen(CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME)).toBe(true);
  });
});

describe('challenge comparison contract consumption', () => {
  it('accepts a finished report summary as one comparison side', () => {
    const side: ChallengeSide = reportSummaryPlaceholder();

    expect(side.gameId).toBe('unknown');
    expect(side.primaryNumber).toBe(0);
    expect(side.timeLabel).toBe('时间未知');
  });

  it('lets a comparison module satisfy the CompareChallenge signature', () => {
    // Reads the shared direction table instead of hard-coding a direction, so
    // the test double stays correct for both rules: minesweeper (lower wins)
    // and snake (higher wins).
    const compare: CompareChallenge = (yours, target) => {
      if (target === null) {
        return {
          outcome: 'incomparable',
          reason: 'target-missing',
          yours,
          target: null,
        };
      }

      const yourGameId = yours.gameId;
      const targetGameId = target.gameId;
      if (
        !isChallengeReportableGameId(yourGameId) ||
        !isChallengeReportableGameId(targetGameId)
      ) {
        return {
          outcome: 'incomparable',
          reason: 'unsupported-game',
          yours,
          target,
        };
      }
      if (yourGameId !== targetGameId) {
        return {
          outcome: 'incomparable',
          reason: 'game-mismatch',
          yours,
          target,
        };
      }
      if (
        !Number.isFinite(yours.primaryNumber) ||
        !Number.isFinite(target.primaryNumber)
      ) {
        return {
          outcome: 'incomparable',
          reason: 'invalid-field',
          yours,
          target,
        };
      }

      const direction = CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME[yourGameId];
      const targetWins =
        direction === 'higher-is-better'
          ? target.primaryNumber > yours.primaryNumber
          : target.primaryNumber < yours.primaryNumber;
      let outcome: 'win' | 'loss' | 'tie';
      if (target.primaryNumber === yours.primaryNumber) {
        outcome = 'tie';
      } else {
        // `targetWins` is true when the friend's number is the better one.
        outcome = targetWins ? 'loss' : 'win';
      }
      return { outcome, reason: null, yours, target };
    };

    const comparableCases: readonly {
      readonly yours: ChallengeSide;
      readonly target: ChallengeSide;
      readonly outcome: 'win' | 'loss' | 'tie';
    }[] = [
      // Minesweeper is lower-is-better: the slower target loses.
      {
        yours: MINESWEEPER_SIDE,
        target: MINESWEEPER_FRIEND_SIDE,
        outcome: 'win',
      },
      {
        yours: MINESWEEPER_SIDE,
        target: { ...MINESWEEPER_FRIEND_SIDE, primaryNumber: 20 },
        outcome: 'loss',
      },
      // Snake is higher-is-better: the larger target wins.
      { yours: SNAKE_SIDE, target: SNAKE_FRIEND_SIDE, outcome: 'loss' },
      {
        yours: SNAKE_SIDE,
        target: { ...SNAKE_FRIEND_SIDE, primaryNumber: 50 },
        outcome: 'win',
      },
      {
        yours: SNAKE_SIDE,
        target: {
          ...SNAKE_FRIEND_SIDE,
          primaryNumber: SNAKE_SIDE.primaryNumber,
        },
        outcome: 'tie',
      },
    ];
    for (const { yours, target, outcome } of comparableCases) {
      expect(compare(yours, target).outcome).toBe(outcome);
    }

    const missing = compare(MINESWEEPER_SIDE, null);
    expect(missing.outcome).toBe('incomparable');
    if (missing.outcome === 'incomparable') {
      expect(missing.reason).toBe('target-missing');
      expect(missing.target).toBeNull();
    }

    expect(
      compare(reportSummaryPlaceholder(), SNAKE_FRIEND_SIDE),
    ).toMatchObject({ outcome: 'incomparable', reason: 'unsupported-game' });
    expect(compare(MINESWEEPER_SIDE, SNAKE_FRIEND_SIDE)).toMatchObject({
      outcome: 'incomparable',
      reason: 'game-mismatch',
    });
    expect(
      compare(MINESWEEPER_SIDE, {
        ...MINESWEEPER_FRIEND_SIDE,
        primaryNumber: Number.NaN,
      }),
    ).toMatchObject({ outcome: 'incomparable', reason: 'invalid-field' });
  });

  it('lets a result block narrow the comparison and read both sides', () => {
    const comparisonFor = (
      outcome: Exclude<ChallengeOutcome, 'incomparable'>,
    ): ChallengeComparison => ({
      outcome,
      reason: null,
      yours: MINESWEEPER_SIDE,
      target: MINESWEEPER_FRIEND_SIDE,
    });

    const incomparable: ChallengeComparison = {
      outcome: 'incomparable',
      reason: 'game-mismatch',
      yours: MINESWEEPER_SIDE,
      target: { ...MINESWEEPER_FRIEND_SIDE, gameId: 'snake', gameTitle: '贪食蛇' },
    };

    expect(resultBlockText(comparisonFor('win'))).toBe(
      '胜：38 / 52',
    );
    expect(resultBlockText(comparisonFor('loss'))).toBe(
      '负：38 / 52',
    );
    expect(resultBlockText(comparisonFor('tie'))).toBe(
      '平：38 / 52',
    );
    expect(resultBlockText(incomparable)).toBe('无法比较：game-mismatch');
  });
});

/** Minimal result-block consumer used to prove the exported types compose. */
function resultBlockText(comparison: ChallengeComparison): string {
  const label = CHALLENGE_OUTCOME_LABELS[comparison.outcome];
  if (comparison.outcome === 'incomparable') {
    return `${label}：${comparison.reason}`;
  }
  return `${label}：${comparison.yours.primaryNumber} / ${comparison.target.primaryNumber}`;
}

describe('challenge contract module purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  it('imports only the report-summary and report-card contracts', () => {
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(['./report-card', './report-summary']).toContain(specifier);
    }
    expect(code).not.toMatch(/\bimport\s*\(/);
  });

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
      samples: [
        'const startedAt = performance.now();',
        'const { now } = performance;',
      ],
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
      name: 'the process clock',
      pattern: /\bprocess\b/,
      samples: ['process.hrtime.bigint();'],
    },
    {
      name: 'locale or date formatting',
      pattern: /\bIntl\b/,
      samples: ['new Intl.DateTimeFormat();'],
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
      name: 'IndexedDB',
      pattern: /\bindexedDB\b/,
      samples: ['indexedDB.open("challenge");'],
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
      name: 'EventSource',
      pattern: /\bEventSource\b/,
      samples: ['new EventSource("/events");'],
    },
    {
      name: 'the network',
      pattern: /\bfetch\b/,
      samples: ['fetch("/challenge");'],
    },
    {
      name: 'CommonJS require',
      pattern: /\brequire\s*\(/,
      samples: ['require("node:fs");'],
    },
  ];

  it('never names the clock, randomness, storage, the browser or the network', () => {
    for (const { name, pattern } of forbiddenGlobals) {
      expect(code, `challenge-contract must not touch ${name}`).not.toMatch(
        pattern,
      );
    }
  });

  it('would catch a forbidden clock or storage call added later', () => {
    for (const { name, pattern, samples } of forbiddenGlobals) {
      for (const sample of samples) {
        expect(pattern.test(sample), `${name}: ${sample}`).toBe(true);
      }
    }
  });

  it('uses no explicit any in the shared contract', () => {
    expect(code).not.toMatch(/\bany\b/);
  });
});
