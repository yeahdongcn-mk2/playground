import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_VERSION,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  type AchievementDefinition,
  type AchievementEvaluation,
  type AchievementGameId,
  type AchievementProgress,
} from './achievements';
import {
  achievementUnit,
  newlyUnlockedAchievements,
  nextAchievement,
  type AchievementHighlight,
  type AchievementUnit,
  type NextAchievement,
} from './achievement-feedback';

const SOURCE = readFileSync(
  new URL('./achievement-feedback.ts', import.meta.url),
  'utf8',
);

const DAILY_IDS = ['daily-3', 'daily-10', 'daily-30'] as const;
const DAILY_ID_SET: ReadonlySet<string> = new Set(DAILY_IDS);

function progressWith(
  plays: Readonly<Partial<Record<AchievementGameId, number>>> = {},
  dailyDays = 0,
): AchievementProgress {
  const counts = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    counts[gameId] = plays[gameId] ?? 0;
  }
  return {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays: counts,
    dailyDays,
  };
}

function everyGame(count: number): Partial<Record<AchievementGameId, number>> {
  const plays: Partial<Record<AchievementGameId, number>> = {};
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    plays[gameId] = count;
  }
  return plays;
}

function definitionOf(id: string): AchievementDefinition {
  const definition = ACHIEVEMENT_CATALOG.find((badge) => badge.id === id);
  if (definition === undefined) throw new Error(`missing achievement: ${id}`);
  return definition;
}

function evaluationOf(
  progress: AchievementProgress,
  id: string,
): AchievementEvaluation {
  const evaluation = evaluateAchievements(progress).find(
    (candidate) => candidate.id === id,
  );
  if (evaluation === undefined) throw new Error(`missing evaluation: ${id}`);
  return evaluation;
}

function idsOf(highlights: readonly AchievementHighlight[]): string[] {
  return highlights.map((highlight) => highlight.definition.id);
}

function requireNext(progress: AchievementProgress): NextAchievement {
  const next = nextAchievement(progress);
  if (next === null) throw new Error('expected a next achievement');
  return next;
}

function freezeProgress(progress: AchievementProgress): AchievementProgress {
  Object.freeze(progress.plays);
  Object.freeze(progress);
  return progress;
}

describe('nextAchievement', () => {
  it('returns the first catalogue badge for empty progress', () => {
    const progress = progressWith();
    const next = requireNext(progress);

    expect(next.definition).toBe(definitionOf('snake.first'));
    expect(next.definition).toBe(ACHIEVEMENT_CATALOG[0]);
    expect(next.evaluation).toEqual(evaluationOf(progress, 'snake.first'));
    expect(next.evaluation.unlocked).toBe(false);
    expect(next.remaining).toBe(1);
    expect(next.unit).toBe('rounds');
  });

  it('skips unlocked badges and advances in catalogue order', () => {
    const next = requireNext(progressWith({ snake: 1 }));

    expect(next.definition.id).toBe('tetris.first');
    expect(next.remaining).toBe(1);
    expect(next.unit).toBe('rounds');
  });

  it('picks the smallest remaining progress instead of catalogue order', () => {
    const progress = progressWith(everyGame(1));
    const next = requireNext(progress);

    expect(next.definition.id).toBe('daily-3');
    expect(next.evaluation).toEqual(evaluationOf(progress, 'daily-3'));
    expect(next.remaining).toBe(3);
    expect(next.unit).toBe('days');
  });

  it('breaks equal remaining by catalogue order', () => {
    const progress = progressWith(everyGame(7));
    const next = requireNext(progress);
    const lockedRemaining = evaluateAchievements(progress)
      .filter((evaluation) => !evaluation.unlocked)
      .map((evaluation) => evaluation.target - evaluation.progress);
    const minimum = Math.min(...lockedRemaining);

    expect(minimum).toBe(3);
    expect(next.definition.id).toBe('snake.ten');
    expect(next.remaining).toBe(minimum);
  });

  it('reports daily-* remaining in days', () => {
    const daily3 = requireNext(progressWith(everyGame(1), 1));
    expect(daily3.definition.id).toBe('daily-3');
    expect(daily3.remaining).toBe(2);
    expect(daily3.unit).toBe('days');

    const daily30 = requireNext(progressWith(everyGame(10), 29));
    expect(daily30.definition.id).toBe('daily-30');
    expect(daily30.remaining).toBe(1);
    expect(daily30.unit).toBe('days');
  });

  it('keeps remaining a positive integer with clamped progress', () => {
    const allDone = progressWith(everyGame(100), 100);
    expect(nextAchievement(allDone)).toBeNull();

    const next = requireNext(progressWith({ snake: 100 }));
    expect(next.definition.id).toBe('tetris.first');
    expect(Number.isInteger(next.remaining)).toBe(true);
    expect(next.remaining).toBeGreaterThan(0);
  });

  it('returns null when all 18 badges are unlocked', () => {
    const progress = progressWith(everyGame(10), 30);

    expect(
      evaluateAchievements(progress).filter((evaluation) => evaluation.unlocked),
    ).toHaveLength(ACHIEVEMENT_TOTAL);
    expect(nextAchievement(progress)).toBeNull();
  });
});

describe('newlyUnlockedAchievements', () => {
  it('returns an empty list when nothing changes', () => {
    expect(
      newlyUnlockedAchievements(progressWith(), progressWith()),
    ).toEqual([]);
  });

  it('reports a single unlocked badge with its definition and after evaluation', () => {
    const before = progressWith();
    const after = progressWith({ snake: 1 });
    const highlights = newlyUnlockedAchievements(before, after);

    expect(idsOf(highlights)).toEqual(['snake.first']);
    const first = highlights[0];
    if (first === undefined) throw new Error('expected snake.first highlight');
    expect(first.definition).toBe(definitionOf('snake.first'));
    expect(first.evaluation).toEqual(evaluationOf(after, 'snake.first'));
    expect(first.evaluation.unlocked).toBe(true);
  });

  it('reports several badges unlocked at once in catalogue order', () => {
    const before = progressWith({ snake: 9 });
    const after = progressWith({
      snake: 10,
      tetris: 1,
      '2048': 1,
      breakout: 1,
      minesweeper: 1,
      'zhen-sha': 1,
    });
    const highlights = newlyUnlockedAchievements(before, after);
    const expectedIds = [
      'snake.ten',
      'tetris.first',
      '2048.first',
      'breakout.first',
      'minesweeper.first',
      'zhen-sha.first',
      'all-games',
      'plays-10',
    ];

    expect(idsOf(highlights)).toEqual(expectedIds);
    expect(idsOf(highlights)).toContain('snake.ten');
    expect(idsOf(highlights)).toContain('plays-10');
    expect(idsOf(highlights)).toContain('all-games');
    expect(idsOf(highlights)).not.toContain('snake.first');

    for (const highlight of highlights) {
      expect(highlight.definition).toBe(definitionOf(highlight.definition.id));
      expect(highlight.evaluation).toEqual(
        evaluationOf(after, highlight.definition.id),
      );
      expect(highlight.evaluation.unlocked).toBe(true);
    }
  });

  it('does not repeat badges unlocked before the settlement', () => {
    const highlights = newlyUnlockedAchievements(
      progressWith({ snake: 9 }),
      progressWith({ snake: 10 }),
    );

    expect(idsOf(highlights)).toEqual(['snake.ten', 'plays-10']);
    expect(idsOf(highlights)).not.toContain('snake.first');
  });

  it('returns an empty list for identical progress', () => {
    const params: Partial<Record<AchievementGameId, number>> = {
      snake: 4,
      tetris: 2,
      '2048': 1,
    };

    expect(
      newlyUnlockedAchievements(
        progressWith(params, 3),
        progressWith(params, 3),
      ),
    ).toEqual([]);
  });

  it('returns an empty list when progress decreases', () => {
    const before = progressWith({ snake: 5, tetris: 5, '2048': 5 }, 5);

    expect(
      newlyUnlockedAchievements(
        before,
        progressWith({ snake: 4, tetris: 5, '2048': 5 }, 4),
      ),
    ).toEqual([]);
    expect(newlyUnlockedAchievements(before, progressWith())).toEqual([]);
  });
});

describe('achievementUnit', () => {
  it('defines a stable unit key for every one of the 18 catalogue badges', () => {
    expect(ACHIEVEMENT_CATALOG).toHaveLength(ACHIEVEMENT_TOTAL);
    const counts: Record<AchievementUnit, number> = {
      rounds: 0,
      days: 0,
      games: 0,
    };

    for (const definition of ACHIEVEMENT_CATALOG) {
      const unit = achievementUnit(definition);
      expect(['rounds', 'days', 'games']).toContain(unit);
      counts[unit] = (counts[unit] ?? 0) + 1;
    }

    expect(counts).toEqual({ rounds: 14, days: 3, games: 1 });
  });

  it('uses days for daily-*, games for all-games and rounds for the rest', () => {
    for (const id of DAILY_IDS) {
      expect(achievementUnit(definitionOf(id))).toBe('days');
    }
    expect(achievementUnit(definitionOf('all-games'))).toBe('games');

    for (const definition of ACHIEVEMENT_CATALOG) {
      if (definition.id === 'all-games' || DAILY_ID_SET.has(definition.id)) {
        continue;
      }
      expect(achievementUnit(definition)).toBe('rounds');
    }
  });

  it('defaults an unknown badge id to rounds', () => {
    const custom: AchievementDefinition = {
      ...definitionOf('snake.first'),
      id: 'custom.badge',
    };

    expect(achievementUnit(custom)).toBe('rounds');
  });

  it('reports the unit key of the next daily badge as days', () => {
    const next = requireNext(progressWith(everyGame(1), 2));

    expect(next.definition.id).toBe('daily-3');
    expect(next.remaining).toBe(1);
    expect(next.unit).toBe('days');
  });

  it('reports the unit key of a per-game next badge as rounds', () => {
    const next = requireNext(progressWith());

    expect(next.unit).toBe('rounds');
  });
});

describe('invalid and missing progress', () => {
  const malformed: readonly unknown[] = [
    undefined,
    null,
    {},
    { plays: null, dailyDays: null },
    { plays: [], dailyDays: '3' },
    { plays: 'snake', dailyDays: '3' },
    42,
    'snake',
    true,
    {
      plays: {
        snake: -1,
        tetris: 1.5,
        '2048': Number.NaN,
        breakout: Number.POSITIVE_INFINITY,
        minesweeper: '9',
        'zhen-sha': null,
      },
      dailyDays: -4,
    },
  ];

  it('treats malformed or missing progress as zero without throwing', () => {
    for (const progress of malformed) {
      const input = progress as AchievementProgress;
      expect(() => nextAchievement(input)).not.toThrow();
      const next = requireNext(input);
      expect(next.definition.id).toBe('snake.first');
      expect(next.remaining).toBe(1);
      expect(next.evaluation.progress).toBe(0);
      expect(next.evaluation.unlocked).toBe(false);
      expect(newlyUnlockedAchievements(input, input)).toEqual([]);
    }
  });

  it('treats missing fields individually as zero', () => {
    const partial = { plays: { snake: 1 } } as unknown as AchievementProgress;

    expect(requireNext(partial).definition.id).toBe('tetris.first');
    expect(
      idsOf(
        newlyUnlockedAchievements({} as unknown as AchievementProgress, partial),
      ),
    ).toEqual(['snake.first']);
  });

  it('treats malformed before progress as empty when after unlocks a badge', () => {
    const after = progressWith({ snake: 1 });

    expect(
      idsOf(
        newlyUnlockedAchievements(
          null as unknown as AchievementProgress,
          after,
        ),
      ),
    ).toEqual(['snake.first']);
    expect(
      newlyUnlockedAchievements(
        after,
        { plays: { snake: -1 } } as unknown as AchievementProgress,
      ),
    ).toEqual([]);
  });
});

describe('purity', () => {
  it('does not mutate before, after or progress inputs', () => {
    const before = freezeProgress(
      progressWith({ snake: 1, tetris: 1 }, 1),
    );
    const after = freezeProgress(
      progressWith({ snake: 10, tetris: 10 }, 3),
    );
    const beforeSnapshot = JSON.stringify(before);
    const afterSnapshot = JSON.stringify(after);

    expect(newlyUnlockedAchievements(before, after).length).toBeGreaterThan(0);
    expect(JSON.stringify(before)).toBe(beforeSnapshot);
    expect(JSON.stringify(after)).toBe(afterSnapshot);

    const progress = freezeProgress(
      progressWith({ snake: 9, tetris: 9 }, 2),
    );
    const progressSnapshot = JSON.stringify(progress);
    expect(nextAchievement(progress)).not.toBeNull();
    expect(JSON.stringify(progress)).toBe(progressSnapshot);
  });

  it('returns fresh equal results on repeated calls', () => {
    const before = progressWith({ snake: 9 }, 2);
    const after = progressWith({ snake: 10, tetris: 1 }, 3);

    expect(newlyUnlockedAchievements(before, after)).toEqual(
      newlyUnlockedAchievements(before, after),
    );
    expect(nextAchievement(after)).toEqual(nextAchievement(after));
  });
});

describe('module contract', () => {
  it('imports only the shared achievement contract', () => {
    const specifiers = [...SOURCE.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers).toEqual(['./achievements']);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
  });

  it('stays free of clocks, storage, DOM, randomness and network', () => {
    expect(SOURCE).not.toMatch(/\bDate\b/);
    expect(SOURCE).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(SOURCE).not.toMatch(/\b(?:localStorage|sessionStorage|indexedDB)\b/);
    expect(SOURCE).not.toMatch(/\b(?:window|document|navigator)\s*\./);
    expect(SOURCE).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/);
    expect(SOURCE).not.toMatch(/\b(?:setTimeout|setInterval)\b/);
  });

  it('returns stable unit keys and contains no user-visible copy', () => {
    expect(SOURCE).toMatch(/export type AchievementUnit = 'rounds' \| 'days' \| 'games'/);
    expect(SOURCE).toContain("return 'games'");
    expect(SOURCE).toContain("return 'days'");
    expect(SOURCE).toContain("return 'rounds'");
    // No CJK copy (「局 / 天 / 款」 or any other label) belongs in the rule module.
    expect(SOURCE).not.toMatch(/[\u4e00-\u9fff]/);
    expect(SOURCE).not.toMatch(/from\s+['"][^'"]*achievement-copy/);
    expect(SOURCE).not.toMatch(/['"](?:局|天|款)['"]/);
  });
});
