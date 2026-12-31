import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_STORAGE_KEY,
  ACHIEVEMENT_PROGRESS_VERSION,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  hasRecordedAchievementProgress,
  readAchievementProgress,
  readAchievementProgressSnapshot,
  recordAchievementDailyDay,
  recordAchievementPlay,
  unlockedAchievementCount,
  type AchievementEvaluation,
  type AchievementGameId,
  type AchievementProgress,
} from '../../src/share/achievements';

const NAMESPACE = 'test:v1';
const KEY = `${NAMESPACE}:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;
const SOURCE = readFileSync(
  new URL('../../src/share/achievements.ts', import.meta.url),
  'utf8',
);

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();
  readonly reads: string[] = [];
  readonly writes: Array<[string, string]> = [];
  readonly removals: string[] = [];

  getItem(key: string): string | null {
    this.reads.push(key);
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writes.push([key, value]);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.removals.push(key);
    this.values.delete(key);
  }
}

class ThrowingStore implements KeyValueStore {
  getItem(): string | null {
    throw new Error('storage unavailable');
  }

  setItem(): void {
    throw new Error('quota exceeded');
  }

  removeItem(): void {
    throw new Error('storage unavailable');
  }
}

/** Memory store whose achievement-key reads throw on selected call numbers. */
class FlakyAchievementReadStore extends MemoryStore {
  private achievementReads = 0;
  private readonly failingReads: ReadonlySet<number>;

  constructor(...failingReads: number[]) {
    super();
    this.failingReads = new Set(failingReads);
  }

  override getItem(key: string): string | null {
    if (key === KEY) {
      this.achievementReads += 1;
      if (this.failingReads.has(this.achievementReads)) {
        throw new Error('transient storage failure');
      }
    }
    return super.getItem(key);
  }
}

function createStore(): MemoryStore {
  return new MemoryStore();
}

function serviceFor(store: KeyValueStore): StorageService {
  return new StorageService(store, NAMESPACE);
}

/** Seed the namespaced key exactly as the module would store a payload. */
function seed(store: MemoryStore, payload: unknown): void {
  store.setItem(KEY, JSON.stringify(payload) ?? 'null');
}

function seedRaw(store: MemoryStore, raw: string): void {
  store.setItem(KEY, raw);
}

/** Build a complete progress value with every unspecified count at 0. */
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

/** A sparse count map for one game, used by the per-game boundary loops. */
function onlyGame(
  gameId: AchievementGameId,
  count: number,
): Partial<Record<AchievementGameId, number>> {
  const plays: Partial<Record<AchievementGameId, number>> = {};
  plays[gameId] = count;
  return plays;
}

function evaluationOf(
  results: readonly AchievementEvaluation[],
  id: string,
): AchievementEvaluation {
  const result = results.find((candidate) => candidate.id === id);
  if (result === undefined) {
    throw new Error(`evaluation is missing ${id}`);
  }
  return result;
}

describe('achievement catalogue', () => {
  it('has exactly ACHIEVEMENT_TOTAL unique entries', () => {
    expect(ACHIEVEMENT_TOTAL).toBe(18);
    expect(ACHIEVEMENT_CATALOG).toHaveLength(ACHIEVEMENT_TOTAL);
    expect(new Set(ACHIEVEMENT_CATALOG.map((badge) => badge.id)).size).toBe(
      ACHIEVEMENT_TOTAL,
    );
  });

  it('pins the storage key, schema version and literal contract order', () => {
    expect(ACHIEVEMENT_PROGRESS_STORAGE_KEY).toBe('achievement.progress');
    expect(ACHIEVEMENT_PROGRESS_VERSION).toBe(1);
    expect(KEY).toBe('test:v1:achievement.progress');
    expect(ACHIEVEMENT_CATALOG.map((badge) => badge.id)).toEqual([
      'snake.first',
      'snake.ten',
      'tetris.first',
      'tetris.ten',
      '2048.first',
      '2048.ten',
      'breakout.first',
      'breakout.ten',
      'minesweeper.first',
      'minesweeper.ten',
      'zhen-sha.first',
      'zhen-sha.ten',
      'all-games',
      'plays-10',
      'plays-50',
      'daily-3',
      'daily-10',
      'daily-30',
    ]);
  });

  it('defines first and ten badges for the six games in registry order', () => {
    const perGame = ACHIEVEMENT_CATALOG.slice(0, 12);
    expect(perGame.map((badge) => badge.gameId)).toEqual(
      ACHIEVEMENT_GAME_IDS.flatMap((gameId) => [gameId, gameId]),
    );
    for (const gameId of ACHIEVEMENT_GAME_IDS) {
      const badges = ACHIEVEMENT_CATALOG.filter(
        (badge) => badge.gameId === gameId,
      );
      expect(badges.map((badge) => badge.id)).toEqual([
        `${gameId}.first`,
        `${gameId}.ten`,
      ]);
      expect(badges.map((badge) => badge.target)).toEqual([1, 10]);
    }
  });

  it('defines the six global badges with null gameId and exact targets', () => {
    const globals = ACHIEVEMENT_CATALOG.slice(12);
    expect(globals.map((badge) => badge.id)).toEqual([
      'all-games',
      'plays-10',
      'plays-50',
      'daily-3',
      'daily-10',
      'daily-30',
    ]);
    expect(globals.every((badge) => badge.gameId === null)).toBe(true);
    expect(globals.map((badge) => badge.target)).toEqual([6, 10, 50, 3, 10, 30]);
  });

  it('gives every badge a unique Chinese title and a checkable condition', () => {
    expect(
      new Set(ACHIEVEMENT_CATALOG.map((badge) => badge.title)).size,
    ).toBe(ACHIEVEMENT_TOTAL);

    for (const badge of ACHIEVEMENT_CATALOG) {
      expect(badge.title).toMatch(/[\u4e00-\u9fff]/);
      expect(badge.condition).toMatch(/[\u4e00-\u9fff]/);
      expect(badge.condition).toContain(String(badge.target));
      if (badge.gameId !== null) {
        expect(badge.condition).toContain(badge.title.split('·')[0]);
      }
      expect(badge.id.length).toBeGreaterThan(0);
      expect(badge.target).toBeGreaterThan(0);
    }
  });

  it('keeps the module free of clocks, DOM, network and extra runtime imports', () => {
    expect(SOURCE).not.toMatch(/\bDate\.now\b/);
    expect(SOURCE).not.toMatch(/\bnew Date\b/);
    expect(SOURCE).not.toMatch(/\bwindow\./);
    expect(SOURCE).not.toMatch(/\bdocument\./);
    expect(SOURCE).not.toMatch(/\blocalStorage\b/);
    expect(SOURCE).not.toMatch(/\bfetch\s*\(/);
    expect(
      [...SOURCE.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
        (match) => match[1],
      ),
    ).toEqual(['../core/storage', '../core/validation', './game-titles']);
  });

  it('reuses the shared game title table and validation helpers', () => {
    expect(SOURCE).toMatch(
      /import\s*\{\s*GAME_TITLES\s*\}\s*from\s*'\.\/game-titles';/,
    );
    expect(SOURCE).toMatch(
      /import\s*\{\s*isIntegerAtLeast\s*,\s*isRecord\s*\}\s*from\s*'\.\.\/core\/validation';/,
    );
    expect(SOURCE).not.toMatch(/const GAME_TITLES\b/);
    expect(SOURCE).not.toMatch(
      /\bfunction\s+(?:isCount|isIntegerAtLeast|isPlainObject)\b/,
    );
  });
});

describe('readAchievementProgress', () => {
  it('returns empty progress without creating the key when it is absent', () => {
    const store = createStore();

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress).toEqual(progressWith());
    expect(store.values.has(KEY)).toBe(false);
    expect(store.removals).toEqual([]);
  });

  it('reads valid stored counts and the daily count', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: 3, tetris: 0, 'zhen-sha': 10 },
      dailyDays: 7,
    });

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress).toEqual(
      progressWith({ snake: 3, tetris: 0, 'zhen-sha': 10 }, 7),
    );
    expect(store.removals).toEqual([]);
  });

  it('ignores unknown game ids while keeping known counts', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: 2, 'not-a-game': 9, blank: 4 },
      dailyDays: 1,
    });

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress).toEqual(progressWith({ snake: 2 }, 1));
    expect(Object.keys(progress.plays).sort()).toEqual(
      [...ACHIEVEMENT_GAME_IDS].sort(),
    );
  });

  it('keeps an all-zero stored progress as a legal value', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: 0, tetris: 0 },
      dailyDays: 0,
    });

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress).toEqual(progressWith({}, 0));
    expect(store.values.has(KEY)).toBe(true);
    expect(store.removals).toEqual([]);
  });

  it('reads a negative known count as 0 without deleting the payload', () => {
    const store = createStore();
    seed(store, { version: 1, plays: { snake: -3 }, dailyDays: 2 });

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress).toEqual(progressWith({ snake: 0 }, 2));
    expect(store.values.has(KEY)).toBe(true);
    expect(store.removals).toEqual([]);
  });

  it('reads a fractional known count as 0 without deleting the payload', () => {
    const store = createStore();
    seed(store, { version: 1, plays: { tetris: 1.5 }, dailyDays: 0 });

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress.plays.tetris).toBe(0);
    expect(store.values.has(KEY)).toBe(true);
    expect(store.removals).toEqual([]);
  });

  it('reads string, boolean and array known counts as 0', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: '3', tetris: true, '2048': [1] },
      dailyDays: 0,
    });

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress).toEqual(progressWith());
    expect(store.values.has(KEY)).toBe(true);
    expect(store.removals).toEqual([]);
  });

  it('keeps accepting whole counts above the safe-integer range', () => {
    const store = createStore();
    const huge = 9007199254740992; // 2 ** 53, a whole but unsafe integer
    seed(store, { version: 1, plays: { snake: huge }, dailyDays: huge });

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress.plays.snake).toBe(huge);
    expect(progress.dailyDays).toBe(huge);
    expect(store.values.has(KEY)).toBe(true);
    expect(store.removals).toEqual([]);
  });

  it('reads NaN and infinite counts as 0', () => {
    const store = createStore();
    // JSON has no NaN literal: JSON.stringify(NaN) writes null, and 1e999
    // parses back as Infinity.
    seedRaw(
      store,
      '{"version":1,"plays":{"snake":null,"tetris":1e999},"dailyDays":0}',
    );

    const progress = readAchievementProgress(serviceFor(store));

    expect(progress.plays.snake).toBe(0);
    expect(progress.plays.tetris).toBe(0);
  });

  const corruptPayloads: ReadonlyArray<readonly [string, string]> = [
    ['corrupt JSON', '{not json'],
    ['a null root', 'null'],
    ['an array root', '[]'],
    ['a string root', '"progress"'],
    ['version 0', JSON.stringify({ version: 0, plays: {}, dailyDays: 0 })],
    ['version 2', JSON.stringify({ version: 2, plays: {}, dailyDays: 0 })],
    ['a missing version', JSON.stringify({ plays: {}, dailyDays: 0 })],
    [
      'a string plays field',
      JSON.stringify({ version: 1, plays: 'snake', dailyDays: 0 }),
    ],
    [
      'an array plays field',
      JSON.stringify({ version: 1, plays: [1, 2], dailyDays: 0 }),
    ],
    [
      'a null plays field',
      JSON.stringify({ version: 1, plays: null, dailyDays: 0 }),
    ],
    [
      'a negative dailyDays',
      JSON.stringify({ version: 1, plays: {}, dailyDays: -1 }),
    ],
    [
      'a fractional dailyDays',
      JSON.stringify({ version: 1, plays: {}, dailyDays: 1.5 }),
    ],
    [
      'a string dailyDays',
      JSON.stringify({ version: 1, plays: {}, dailyDays: '3' }),
    ],
    [
      'an infinite dailyDays',
      '{"version":1,"plays":{},"dailyDays":1e999}',
    ],
    ['a missing dailyDays', JSON.stringify({ version: 1, plays: {} })],
  ];

  for (const [label, raw] of corruptPayloads) {
    it(`resets the whole payload and removes the key for ${label}`, () => {
      const store = createStore();
      seedRaw(store, raw);

      const progress = readAchievementProgress(serviceFor(store));

      expect(progress).toEqual(progressWith());
      expect(store.values.has(KEY)).toBe(false);
      expect(store.removals).toContain(KEY);
    });
  }

  it('returns empty progress when the store throws', () => {
    const service = serviceFor(new ThrowingStore());

    expect(() => readAchievementProgress(service)).not.toThrow();
    expect(readAchievementProgress(service)).toEqual(progressWith());
  });

  it('returns empty progress when there is no store', () => {
    const service = new StorageService(null, NAMESPACE);

    expect(readAchievementProgress(service)).toEqual(progressWith());
  });
});

describe('readAchievementProgressSnapshot', () => {
  it('returns stored progress as ok without writing or removing the key', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: 3, tetris: 4 },
      dailyDays: 2,
    });
    const writesBefore = store.writes.length;

    const snapshot = readAchievementProgressSnapshot(serviceFor(store));

    expect(snapshot).toEqual({
      status: 'ok',
      progress: progressWith({ snake: 3, tetris: 4 }, 2),
    });
    expect(store.values.has(KEY)).toBe(true);
    expect(store.writes).toHaveLength(writesBefore);
    expect(store.removals).toEqual([]);
  });

  it('reports a missing key as missing with empty progress and no writes', () => {
    const store = createStore();

    const snapshot = readAchievementProgressSnapshot(serviceFor(store));

    expect(snapshot).toEqual({ status: 'missing', progress: progressWith() });
    expect(store.values.has(KEY)).toBe(false);
    expect(store.writes).toEqual([]);
    expect(store.removals).toEqual([]);
  });

  it('reports a corrupt payload as corrupt, resets and removes the key', () => {
    const store = createStore();
    seedRaw(store, '{not json');

    const snapshot = readAchievementProgressSnapshot(serviceFor(store));

    expect(snapshot).toEqual({ status: 'corrupt', progress: progressWith() });
    expect(store.values.has(KEY)).toBe(false);
    expect(store.removals).toContain(KEY);
  });

  it('reports a failed read without deleting or changing the stored key', () => {
    const store = new FlakyAchievementReadStore(1);
    seed(store, {
      version: 1,
      plays: { snake: 5, tetris: 2 },
      dailyDays: 4,
    });
    const before = store.values.get(KEY);

    const snapshot = readAchievementProgressSnapshot(serviceFor(store));

    expect(snapshot).toEqual({ status: 'failed', progress: null });
    expect(store.values.get(KEY)).toBe(before);
    expect(store.removals).toEqual([]);
    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({ snake: 5, tetris: 2 }, 4),
    );
  });

  it('reports a missing store as missing with empty progress', () => {
    const snapshot = readAchievementProgressSnapshot(
      new StorageService(null, NAMESPACE),
    );

    expect(snapshot).toEqual({ status: 'missing', progress: progressWith() });
  });
});

describe('recordAchievementPlay', () => {
  it('increments only the requested game and keeps other counts', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: 2, tetris: 4, '2048': 1 },
      dailyDays: 3,
    });

    recordAchievementPlay('snake', serviceFor(store));

    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({ snake: 3, tetris: 4, '2048': 1 }, 3),
    );
  });

  it('starts from empty progress when the key is absent', () => {
    const store = createStore();

    recordAchievementPlay('breakout', serviceFor(store));

    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({ breakout: 1 }, 0),
    );
  });

  it('accumulates repeated calls for the same game', () => {
    const store = createStore();
    const service = serviceFor(store);

    recordAchievementPlay('minesweeper', service);
    recordAchievementPlay('minesweeper', service);
    recordAchievementPlay('minesweeper', service);

    expect(readAchievementProgress(service).plays.minesweeper).toBe(3);
  });

  it('accepts each of the six tracked games', () => {
    for (const gameId of ACHIEVEMENT_GAME_IDS) {
      const store = createStore();
      const service = serviceFor(store);

      recordAchievementPlay(gameId, service);

      expect(readAchievementProgress(service)).toEqual(
        progressWith(onlyGame(gameId, 1)),
      );
    }
  });

  it('ignores ids outside the six tracked games without touching storage', () => {
    const store = createStore();
    const service = serviceFor(store);

    recordAchievementPlay('blank', service);
    recordAchievementPlay('unknown', service);
    recordAchievementPlay('', service);

    expect(store.reads).toEqual([]);
    expect(store.writes).toEqual([]);
    expect(store.removals).toEqual([]);
  });

  it('replaces a corrupt payload with valid progress after one play', () => {
    const store = createStore();
    seedRaw(store, '{not json');

    recordAchievementPlay('snake', serviceFor(store));

    expect(store.removals).toContain(KEY);
    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({ snake: 1 }),
    );
  });

  it('writes only the six tracked play keys', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: 1, 'not-a-game': 8 },
      dailyDays: 0,
    });

    recordAchievementPlay('tetris', serviceFor(store));

    const stored = JSON.parse(store.values.get(KEY) ?? 'null') as {
      plays: Record<string, number>;
    };
    expect(Object.keys(stored.plays).sort()).toEqual(
      [...ACHIEVEMENT_GAME_IDS].sort(),
    );
    expect(stored.plays['not-a-game']).toBeUndefined();
  });

  it('leaves other namespaced storage keys untouched', () => {
    const store = createStore();
    const reportKey = `${NAMESPACE}:report.history`;
    const dailyKey = `${NAMESPACE}:daily.history`;
    store.setItem(reportKey, 'report-value');
    store.setItem(dailyKey, 'daily-value');
    const service = serviceFor(store);

    recordAchievementPlay('snake', service);
    recordAchievementDailyDay(service);

    expect(store.values.get(reportKey)).toBe('report-value');
    expect(store.values.get(dailyKey)).toBe('daily-value');
  });

  it('stays silent when the store throws', () => {
    const service = serviceFor(new ThrowingStore());

    expect(() => recordAchievementPlay('snake', service)).not.toThrow();
  });

  it('skips the write and preserves stored progress when the read fails', () => {
    const store = new FlakyAchievementReadStore(1);
    seed(store, {
      version: 1,
      plays: { snake: 5, tetris: 4 },
      dailyDays: 3,
    });
    const before = store.values.get(KEY);
    const writesBefore = store.writes.length;

    expect(() => recordAchievementPlay('snake', serviceFor(store))).not.toThrow();

    expect(store.values.get(KEY)).toBe(before);
    expect(store.writes).toHaveLength(writesBefore);
    expect(store.removals).toEqual([]);
    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({ snake: 5, tetris: 4 }, 3),
    );
    // The failure was transient: the next successful call still increments.
    recordAchievementPlay('snake', serviceFor(store));
    expect(readAchievementProgress(serviceFor(store)).plays.snake).toBe(6);
  });
});

describe('recordAchievementDailyDay', () => {
  it('increments only dailyDays and keeps every game count', () => {
    const store = createStore();
    seed(store, {
      version: 1,
      plays: { snake: 2, tetris: 5 },
      dailyDays: 4,
    });

    recordAchievementDailyDay(serviceFor(store));

    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({ snake: 2, tetris: 5 }, 5),
    );
  });

  it('starts at one from empty progress', () => {
    const store = createStore();

    recordAchievementDailyDay(serviceFor(store));

    expect(readAchievementProgress(serviceFor(store)).dailyDays).toBe(1);
  });

  it('accumulates repeated calls', () => {
    const store = createStore();
    const service = serviceFor(store);

    recordAchievementDailyDay(service);
    recordAchievementDailyDay(service);

    expect(readAchievementProgress(service).dailyDays).toBe(2);
  });

  it('stays silent when the store throws', () => {
    const service = serviceFor(new ThrowingStore());

    expect(() => recordAchievementDailyDay(service)).not.toThrow();
  });

  it('replaces a corrupt payload with valid progress after one daily day', () => {
    const store = createStore();
    seedRaw(store, '{not json');

    recordAchievementDailyDay(serviceFor(store));

    expect(store.removals).toContain(KEY);
    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({}, 1),
    );
  });

  it('skips the write and preserves stored progress when the read fails', () => {
    const store = new FlakyAchievementReadStore(1);
    seed(store, {
      version: 1,
      plays: { snake: 5, tetris: 4 },
      dailyDays: 3,
    });
    const before = store.values.get(KEY);
    const writesBefore = store.writes.length;

    expect(() =>
      recordAchievementDailyDay(serviceFor(store)),
    ).not.toThrow();

    expect(store.values.get(KEY)).toBe(before);
    expect(store.writes).toHaveLength(writesBefore);
    expect(store.removals).toEqual([]);
    expect(readAchievementProgress(serviceFor(store))).toEqual(
      progressWith({ snake: 5, tetris: 4 }, 3),
    );
  });
});

describe('hasRecordedAchievementProgress', () => {
  it('is false for empty and all-zero progress', () => {
    expect(hasRecordedAchievementProgress(progressWith())).toBe(false);
    expect(
      hasRecordedAchievementProgress(progressWith({ snake: 0, tetris: 0 }, 0)),
    ).toBe(false);
  });

  it('is true when any play count or the daily count is positive', () => {
    expect(hasRecordedAchievementProgress(progressWith({ snake: 1 }))).toBe(
      true,
    );
    expect(hasRecordedAchievementProgress(progressWith({}, 1))).toBe(true);
  });
});

describe('evaluateAchievements', () => {
  it('returns 18 results in catalogue order for empty progress', () => {
    const results = evaluateAchievements(progressWith());

    expect(results.map((result) => result.id)).toEqual(
      ACHIEVEMENT_CATALOG.map((badge) => badge.id),
    );
    expect(results).toHaveLength(ACHIEVEMENT_TOTAL);
    expect(results.every((result) => result.progress === 0)).toBe(true);
    expect(results.every((result) => result.unlocked === false)).toBe(true);
  });

  it('keeps each per-game badge locked at target - 1 and unlocked at target', () => {
    for (const gameId of ACHIEVEMENT_GAME_IDS) {
      const firstLocked = evaluationOf(
        evaluateAchievements(progressWith()),
        `${gameId}.first`,
      );
      expect(firstLocked).toEqual({
        id: `${gameId}.first`,
        unlocked: false,
        progress: 0,
        target: 1,
      });

      const firstUnlocked = evaluationOf(
        evaluateAchievements(progressWith(onlyGame(gameId, 1))),
        `${gameId}.first`,
      );
      expect(firstUnlocked).toEqual({
        id: `${gameId}.first`,
        unlocked: true,
        progress: 1,
        target: 1,
      });

      const tenLocked = evaluationOf(
        evaluateAchievements(progressWith(onlyGame(gameId, 9))),
        `${gameId}.ten`,
      );
      expect(tenLocked).toEqual({
        id: `${gameId}.ten`,
        unlocked: false,
        progress: 9,
        target: 10,
      });

      const tenUnlocked = evaluationOf(
        evaluateAchievements(progressWith(onlyGame(gameId, 10))),
        `${gameId}.ten`,
      );
      expect(tenUnlocked).toEqual({
        id: `${gameId}.ten`,
        unlocked: true,
        progress: 10,
        target: 10,
      });
    }
  });

  it('counts all-games as the number of games with at least one round', () => {
    const fiveGames = progressWith({
      snake: 1,
      tetris: 1,
      '2048': 1,
      breakout: 1,
      minesweeper: 1,
    });
    expect(evaluationOf(evaluateAchievements(fiveGames), 'all-games')).toEqual({
      id: 'all-games',
      unlocked: false,
      progress: 5,
      target: 6,
    });

    const oneGameManyRounds = progressWith({ snake: 5 });
    expect(
      evaluationOf(evaluateAchievements(oneGameManyRounds), 'all-games'),
    ).toEqual({
      id: 'all-games',
      unlocked: false,
      progress: 1,
      target: 6,
    });

    const sixGames = progressWith({
      snake: 1,
      tetris: 1,
      '2048': 1,
      breakout: 1,
      minesweeper: 1,
      'zhen-sha': 1,
    });
    expect(evaluationOf(evaluateAchievements(sixGames), 'all-games')).toEqual({
      id: 'all-games',
      unlocked: true,
      progress: 6,
      target: 6,
    });
  });

  it('sums the six games for the plays badges at 9 / 10 and 49 / 50', () => {
    const nine = progressWith({
      snake: 4,
      tetris: 5,
      '2048': 0,
      breakout: 0,
      minesweeper: 0,
      'zhen-sha': 0,
    });
    expect(evaluationOf(evaluateAchievements(nine), 'plays-10')).toEqual({
      id: 'plays-10',
      unlocked: false,
      progress: 9,
      target: 10,
    });

    const ten = progressWith({
      snake: 5,
      tetris: 5,
      '2048': 0,
      breakout: 0,
      minesweeper: 0,
      'zhen-sha': 0,
    });
    expect(evaluationOf(evaluateAchievements(ten), 'plays-10')).toEqual({
      id: 'plays-10',
      unlocked: true,
      progress: 10,
      target: 10,
    });

    const fortyNine = progressWith({
      snake: 9,
      tetris: 9,
      '2048': 9,
      breakout: 9,
      minesweeper: 9,
      'zhen-sha': 4,
    });
    expect(evaluationOf(evaluateAchievements(fortyNine), 'plays-50')).toEqual({
      id: 'plays-50',
      unlocked: false,
      progress: 49,
      target: 50,
    });

    const fifty = progressWith({
      snake: 9,
      tetris: 9,
      '2048': 9,
      breakout: 9,
      minesweeper: 9,
      'zhen-sha': 5,
    });
    expect(evaluationOf(evaluateAchievements(fifty), 'plays-50')).toEqual({
      id: 'plays-50',
      unlocked: true,
      progress: 50,
      target: 50,
    });
  });

  it('uses dailyDays for the daily badges at 3 / 10 / 30', () => {
    const cases: ReadonlyArray<readonly [number, string, number, boolean]> = [
      [2, 'daily-3', 3, false],
      [3, 'daily-3', 3, true],
      [9, 'daily-10', 10, false],
      [10, 'daily-10', 10, true],
      [29, 'daily-30', 30, false],
      [30, 'daily-30', 30, true],
    ];

    for (const [dailyDays, id, target, unlocked] of cases) {
      const result = evaluationOf(
        evaluateAchievements(progressWith({}, dailyDays)),
        id,
      );
      expect(result.unlocked).toBe(unlocked);
      expect(result.progress).toBe(Math.min(dailyDays, target));
      expect(result.target).toBe(target);
    }
  });

  it('clamps progress to the target and unlocks at or above it', () => {
    const results = evaluateAchievements(
      progressWith(
        {
          snake: 25,
          tetris: 12,
          '2048': 3,
          breakout: 0,
          minesweeper: 0,
          'zhen-sha': 0,
        },
        99,
      ),
    );

    expect(evaluationOf(results, 'snake.first').progress).toBe(1);
    expect(evaluationOf(results, 'snake.ten').progress).toBe(10);
    expect(evaluationOf(results, 'snake.ten').unlocked).toBe(true);
    expect(evaluationOf(results, 'tetris.ten').progress).toBe(10);
    expect(evaluationOf(results, '2048.ten').progress).toBe(3);
    expect(evaluationOf(results, 'plays-50').progress).toBe(40);
    expect(evaluationOf(results, 'plays-50').unlocked).toBe(false);
    expect(evaluationOf(results, 'daily-30').progress).toBe(30);
    expect(evaluationOf(results, 'daily-30').unlocked).toBe(true);
  });

  it('does not modify its input and is deep-equal across two calls', () => {
    const input = progressWith(
      {
        snake: 3,
        tetris: 9,
        '2048': 1,
        breakout: 0,
        minesweeper: 4,
        'zhen-sha': 10,
      },
      7,
    );
    const before = structuredClone(input);

    const first = evaluateAchievements(input);
    const second = evaluateAchievements(input);

    expect(input).toEqual(before);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    first.forEach((result, index) => {
      expect(result).not.toBe(second[index]);
    });
  });
});

describe('unlockedAchievementCount', () => {
  it('returns 0 for empty progress', () => {
    expect(unlockedAchievementCount(progressWith())).toBe(0);
  });

  it('counts the six first badges plus all-games when every game has one round', () => {
    const oneEach = progressWith({
      snake: 1,
      tetris: 1,
      '2048': 1,
      breakout: 1,
      minesweeper: 1,
      'zhen-sha': 1,
    });

    expect(unlockedAchievementCount(oneEach)).toBe(7);
  });

  it('returns 18 when every badge target is reached', () => {
    const complete = progressWith(
      {
        snake: 10,
        tetris: 10,
        '2048': 10,
        breakout: 10,
        minesweeper: 10,
        'zhen-sha': 10,
      },
      30,
    );

    expect(unlockedAchievementCount(complete)).toBe(ACHIEVEMENT_TOTAL);
  });

  it('agrees with the sum of per-badge unlocked flags', () => {
    const samples: AchievementProgress[] = [
      progressWith(),
      progressWith({ snake: 1, tetris: 4 }, 2),
      progressWith({ snake: 9, tetris: 9, '2048': 9 }, 9),
      progressWith(
        {
          snake: 10,
          tetris: 10,
          '2048': 10,
          breakout: 10,
          minesweeper: 10,
          'zhen-sha': 10,
        },
        30,
      ),
    ];

    for (const sample of samples) {
      const unlocked = evaluateAchievements(sample).filter(
        (result) => result.unlocked,
      ).length;
      expect(unlockedAchievementCount(sample)).toBe(unlocked);
    }
  });

  it('always returns an integer in 0..ACHIEVEMENT_TOTAL', () => {
    const count = unlockedAchievementCount(
      progressWith({ snake: 10, tetris: 10 }, 10),
    );

    expect(Number.isInteger(count)).toBe(true);
    expect(count).toBeGreaterThanOrEqual(0);
    expect(count).toBeLessThanOrEqual(ACHIEVEMENT_TOTAL);
  });
});
