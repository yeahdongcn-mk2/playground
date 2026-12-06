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

const FRIEND_SIDE: ChallengeSide = {
  gameId: 'minesweeper',
  gameTitle: '扫雷',
  primaryNumber: 52,
  timeLabel: '2026-12-05 21:30',
};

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
    const compare: CompareChallenge = (yours, target) => {
      if (target === null) {
        return {
          outcome: 'incomparable',
          reason: 'target-missing',
          yours,
          target: null,
        };
      }
      if (target.primaryNumber === yours.primaryNumber) {
        return { outcome: 'tie', reason: null, yours, target };
      }
      return {
        outcome:
          target.primaryNumber > yours.primaryNumber ? 'win' : 'loss',
        reason: null,
        yours,
        target,
      };
    };

    const tied = compare(MINESWEEPER_SIDE, {
      ...FRIEND_SIDE,
      primaryNumber: MINESWEEPER_SIDE.primaryNumber,
    });
    const won = compare(MINESWEEPER_SIDE, FRIEND_SIDE);
    const missing = compare(MINESWEEPER_SIDE, null);

    expect(tied.outcome).toBe('tie');
    expect(won.outcome).toBe('win');
    expect(missing.outcome).toBe('incomparable');
    if (missing.outcome === 'incomparable') {
      expect(missing.reason).toBe('target-missing');
      expect(missing.target).toBeNull();
    }
  });

  it('lets a result block narrow the comparison and read both sides', () => {
    const comparisonFor = (
      outcome: Exclude<ChallengeOutcome, 'incomparable'>,
    ): ChallengeComparison => ({
      outcome,
      reason: null,
      yours: MINESWEEPER_SIDE,
      target: FRIEND_SIDE,
    });

    const incomparable: ChallengeComparison = {
      outcome: 'incomparable',
      reason: 'game-mismatch',
      yours: MINESWEEPER_SIDE,
      target: { ...FRIEND_SIDE, gameId: 'snake', gameTitle: '贪食蛇' },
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

  it('imports only the report-summary and report-card contracts', () => {
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(['./report-card', './report-summary']).toContain(specifier);
    }
    expect(source).not.toMatch(/\bimport\s*\(/);
  });

  it('never names the clock, randomness, storage or the network', () => {
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(source).not.toContain('localStorage');
    expect(source).not.toContain('document');
    expect(source).not.toContain('window');
    expect(source).not.toContain('fetch');
  });

  it('uses no explicit any in the shared contract', () => {
    expect(source).not.toMatch(/\bany\b/);
  });
});
