import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import {
  BEST_SCORE_GAME_IDS,
  LEGACY_BEST_SCORE_KEYS,
  bestScoreStorageKey,
  readBestScore,
  readBestScores,
  recordBestScore,
  type BestScoreDifficulty,
  type BestScoreGameId,
} from '../../src/share/best-scores';
import { DIFFICULTY_TIERS } from '../../src/share/difficulty';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'best-scores.ts');
const NAMESPACE = 'playground:v1';
const GAMES: readonly BestScoreGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
];
const TIERS: readonly BestScoreDifficulty[] = ['easy', 'normal', 'hard'];
const LEGACY_KEYS: readonly (readonly [
  'snake' | '2048',
  string,
  string,
])[] = [
  ['snake', 'snake.highscore', 'snake'],
  ['2048', '2048.best', '2048'],
];

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();
  readonly gets: string[] = [];
  readonly sets: string[] = [];
  readonly removes: string[] = [];

  getItem(key: string): string | null {
    this.gets.push(key);
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.sets.push(key);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.removes.push(key);
    this.values.delete(key);
  }

  seed(entries: readonly (readonly [string, string])[]): void {
    for (const [key, value] of entries) {
      this.values.set(key, value);
    }
  }

  clearLogs(): void {
    this.gets.length = 0;
    this.sets.length = 0;
    this.removes.length = 0;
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

class WriteThrowingStore extends MemoryStore {
  override setItem(): void {
    throw new Error('quota exceeded');
  }
}

function namespacedKey(key: string): string {
  return `${NAMESPACE}:${key}`;
}

function newStorage(): { store: MemoryStore; storage: StorageService } {
  const store = new MemoryStore();
  return { store, storage: new StorageService(store) };
}

describe('best score constants and key names', () => {
  it('publishes the four games in fixed order as a frozen constant', () => {
    expect(BEST_SCORE_GAME_IDS).toEqual([
      'snake',
      'tetris',
      '2048',
      'breakout',
    ]);
    expect(GAMES).toEqual([...BEST_SCORE_GAME_IDS]);
    expect(Object.isFrozen(BEST_SCORE_GAME_IDS)).toBe(true);
  });

  it('publishes the frozen legacy key map for snake and 2048 only', () => {
    expect(LEGACY_BEST_SCORE_KEYS).toEqual({
      snake: 'snake.highscore',
      '2048': '2048.best',
    });
    expect(Object.keys(LEGACY_BEST_SCORE_KEYS).sort()).toEqual([
      '2048',
      'snake',
    ]);
    expect(LEGACY_BEST_SCORE_KEYS.tetris).toBeUndefined();
    expect(LEGACY_BEST_SCORE_KEYS.breakout).toBeUndefined();
    expect(Object.isFrozen(LEGACY_BEST_SCORE_KEYS)).toBe(true);
  });

  it('uses the shared difficulty tiers and <gameId>.best.<difficulty> keys', () => {
    expect(TIERS).toEqual(DIFFICULTY_TIERS);
    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        expect(bestScoreStorageKey(gameId, tier)).toBe(
          `${gameId}.best.${tier}`,
        );
      }
    }
  });
});

describe('readBestScore', () => {
  it('falls back to 0 for missing keys and reads only the relevant keys', () => {
    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        const { store, storage } = newStorage();
        const newKey = namespacedKey(bestScoreStorageKey(gameId, tier));
        const legacyKey = LEGACY_BEST_SCORE_KEYS[gameId];
        const expectedGets =
          tier === 'normal' && legacyKey !== undefined
            ? [newKey, namespacedKey(legacyKey)]
            : [newKey];

        expect(readBestScore(storage, gameId, tier)).toBe(0);
        expect(store.gets).toEqual(expectedGets);
        expect(store.sets).toEqual([]);
        expect(store.removes).toEqual([]);
        expect(store.values.size).toBe(0);
      }
    }
  });

  it('reads valid non-negative safe integers from the playground:v1 namespace', () => {
    const validValues = [0, 1, 42, 9007199254740991];
    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        const { store, storage } = newStorage();
        const key = namespacedKey(bestScoreStorageKey(gameId, tier));
        for (const value of validValues) {
          store.values.set(key, String(value));
          expect(readBestScore(storage, gameId, tier)).toBe(value);
        }
      }
    }
  });

  it('falls back to 0 for every invalid stored value', () => {
    const invalidValues = [
      '',
      ' ',
      'abc',
      '12abc',
      '-1',
      '-0',
      '00',
      '01',
      '007',
      '+5',
      '0x10',
      '1.5',
      '1.0',
      '1e3',
      'Infinity',
      '-Infinity',
      'NaN',
      ' 42',
      '42 ',
      '9007199254740992',
    ];
    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        for (const stored of invalidValues) {
          const { store, storage } = newStorage();
          const key = namespacedKey(bestScoreStorageKey(gameId, tier));
          store.values.set(key, stored);
          expect(readBestScore(storage, gameId, tier)).toBe(0);
          expect(store.values.get(key)).toBe(stored);
          expect(store.sets).toEqual([]);
          expect(store.removes).toEqual([]);
        }
      }
    }
  });

  it('falls back to the legacy key for the normal tier only', () => {
    for (const [gameId, legacyKey] of LEGACY_KEYS) {
      const { store, storage } = newStorage();
      const legacyStorageKey = namespacedKey(legacyKey);
      store.values.set(legacyStorageKey, '120');

      expect(readBestScore(storage, gameId, 'normal')).toBe(120);
      expect(readBestScore(storage, gameId, 'easy')).toBe(0);
      expect(readBestScore(storage, gameId, 'hard')).toBe(0);
      expect(store.values.get(legacyStorageKey)).toBe('120');
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
    }
  });

  it('takes the larger valid new or legacy value for the normal tier', () => {
    const cases: readonly (readonly [string | undefined, string | undefined, number])[] = [
      [undefined, '120', 120],
      ['bad', '120', 120],
      ['80', undefined, 80],
      ['80', 'bad', 80],
      ['80', '120', 120],
      ['150', '120', 150],
      ['120', '120', 120],
      ['bad', 'bad', 0],
      ['0', '120', 120],
      ['120', '0', 120],
    ];
    for (const [gameId, legacyKey] of LEGACY_KEYS) {
      for (const [newValue, legacyValue, expected] of cases) {
        const { store, storage } = newStorage();
        if (newValue !== undefined) {
          store.values.set(
            namespacedKey(bestScoreStorageKey(gameId, 'normal')),
            newValue,
          );
        }
        if (legacyValue !== undefined) {
          store.values.set(namespacedKey(legacyKey), legacyValue);
        }

        expect(readBestScore(storage, gameId, 'normal')).toBe(expected);
        expect(store.sets).toEqual([]);
        expect(store.removes).toEqual([]);
      }
    }
  });

  it('never reads a legacy key for easy or hard', () => {
    const legacySeeds: readonly (readonly [string, string])[] = [
      [namespacedKey('snake.highscore'), '500'],
      [namespacedKey('2048.best'), '500'],
      [namespacedKey('tetris.highscore'), '500'],
      [namespacedKey('breakout.highscore'), '500'],
    ];
    for (const gameId of GAMES) {
      for (const tier of ['easy', 'hard'] as const) {
        const { store, storage } = newStorage();
        store.seed(legacySeeds);
        store.clearLogs();

        expect(readBestScore(storage, gameId, tier)).toBe(0);
        expect(store.gets).toEqual([
          namespacedKey(bestScoreStorageKey(gameId, tier)),
        ]);
        expect(store.sets).toEqual([]);
        expect(store.removes).toEqual([]);
        for (const [key, value] of legacySeeds) {
          expect(store.values.get(key)).toBe(value);
        }
      }
    }
  });

  it('gives tetris and breakout no legacy fallback for the normal tier', () => {
    for (const gameId of ['tetris', 'breakout'] as const) {
      const { store, storage } = newStorage();
      const legacySeeds: readonly (readonly [string, string])[] = [
        [namespacedKey(`${gameId}.highscore`), '900'],
        [namespacedKey(`${gameId}.best`), '900'],
        [namespacedKey(`${gameId}.best.legacy`), '900'],
      ];
      store.seed(legacySeeds);
      store.clearLogs();

      expect(readBestScore(storage, gameId, 'normal')).toBe(0);
      expect(store.gets).toEqual([
        namespacedKey(bestScoreStorageKey(gameId, 'normal')),
      ]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      for (const [key, value] of legacySeeds) {
        expect(store.values.get(key)).toBe(value);
      }
    }
  });

  it('isolates games and tiers from each other', () => {
    const { store, storage } = newStorage();
    const seeded = new Map<string, string>();
    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        const key = namespacedKey(bestScoreStorageKey(gameId, tier));
        const value = String(100 + GAMES.indexOf(gameId) * 10 + TIERS.indexOf(tier));
        store.values.set(key, value);
        seeded.set(key, value);
      }
    }
    store.values.set(namespacedKey('snake.highscore'), '5');
    store.values.set(namespacedKey('2048.best'), '7');

    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        const value = Number(
          seeded.get(namespacedKey(bestScoreStorageKey(gameId, tier))),
        );
        expect(readBestScore(storage, gameId, tier)).toBe(value);
      }
    }
    expect(store.sets).toEqual([]);
    expect(store.removes).toEqual([]);
  });
});

describe('readBestScores', () => {
  it('returns { easy, normal, hard } for all four games', () => {
    for (const gameId of GAMES) {
      const { store, storage } = newStorage();
      store.values.set(
        namespacedKey(bestScoreStorageKey(gameId, 'easy')),
        '11',
      );
      store.values.set(
        namespacedKey(bestScoreStorageKey(gameId, 'normal')),
        '22',
      );
      store.values.set(
        namespacedKey(bestScoreStorageKey(gameId, 'hard')),
        '33',
      );
      const legacyKey = LEGACY_BEST_SCORE_KEYS[gameId];
      const expectedNormal = legacyKey === undefined ? 22 : 44;
      if (legacyKey !== undefined) {
        store.values.set(namespacedKey(legacyKey), '44');
      }

      const scores = readBestScores(storage, gameId);
      expect(scores).toEqual({ easy: 11, normal: expectedNormal, hard: 33 });
      expect(Object.keys(scores)).toEqual(['easy', 'normal', 'hard']);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
    }
  });

  it('returns zeros for missing keys, an invalid game id and broken storage', () => {
    for (const stored of ['00', '01', '007']) {
      for (const gameId of GAMES) {
        const { store, storage } = newStorage();
        for (const tier of TIERS) {
          store.values.set(
            namespacedKey(bestScoreStorageKey(gameId, tier)),
            stored,
          );
        }
        expect(readBestScores(storage, gameId)).toEqual({
          easy: 0,
          normal: 0,
          hard: 0,
        });
        expect(store.sets).toEqual([]);
        expect(store.removes).toEqual([]);
      }
    }

    const { store, storage } = newStorage();
    expect(readBestScores(storage, 'snake')).toEqual({
      easy: 0,
      normal: 0,
      hard: 0,
    });
    store.clearLogs();
    expect(
      readBestScores(storage, 'chess' as unknown as BestScoreGameId),
    ).toEqual({ easy: 0, normal: 0, hard: 0 });
    expect(store.gets).toEqual([]);
    expect(store.sets).toEqual([]);

    const throwing = new StorageService(new ThrowingStore());
    expect(readBestScores(throwing, '2048')).toEqual({
      easy: 0,
      normal: 0,
      hard: 0,
    });
    const unavailable = new StorageService(null);
    expect(readBestScores(unavailable, 'tetris')).toEqual({
      easy: 0,
      normal: 0,
      hard: 0,
    });
  });
});

describe('recordBestScore', () => {
  it('writes a strictly greater score to the new key for every game and tier', () => {
    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        const { store, storage } = newStorage();
        const key = namespacedKey(bestScoreStorageKey(gameId, tier));

        expect(recordBestScore(storage, gameId, tier, 10)).toBe(true);
        expect(store.sets).toEqual([key]);
        expect(store.values.get(key)).toBe('10');
        expect(store.removes).toEqual([]);
        expect(store.values.size).toBe(1);
        expect(readBestScore(storage, gameId, tier)).toBe(10);

        store.clearLogs();
        expect(recordBestScore(storage, gameId, tier, 10)).toBe(false);
        expect(recordBestScore(storage, gameId, tier, 9)).toBe(false);
        expect(recordBestScore(storage, gameId, tier, 0)).toBe(false);
        expect(store.sets).toEqual([]);
        expect(store.values.get(key)).toBe('10');

        store.clearLogs();
        expect(recordBestScore(storage, gameId, tier, 11)).toBe(true);
        expect(store.sets).toEqual([key]);
        expect(store.values.get(key)).toBe('11');
        expect(store.removes).toEqual([]);
        expect(readBestScore(storage, gameId, tier)).toBe(11);
      }
    }
  });

  it('rejects non-finite, negative, fractional, unsafe and non-number scores', () => {
    const invalidScores: readonly unknown[] = [
      NaN,
      Infinity,
      -Infinity,
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      '10',
      null,
      undefined,
      true,
      false,
      {},
      [],
    ];
    for (const score of invalidScores) {
      const { store, storage } = newStorage();
      expect(() =>
        recordBestScore(storage, 'snake', 'easy', score as number),
      ).not.toThrow();
      expect(recordBestScore(storage, 'snake', 'easy', score as number)).toBe(
        false,
      );
      expect(store.gets).toEqual([]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      expect(store.values.size).toBe(0);
    }
  });

  it('accepts the maximum safe integer and not one more', () => {
    const { store, storage } = newStorage();
    expect(
      recordBestScore(storage, 'tetris', 'hard', Number.MAX_SAFE_INTEGER),
    ).toBe(true);
    expect(store.values.get(namespacedKey('tetris.best.hard'))).toBe(
      String(Number.MAX_SAFE_INTEGER),
    );
    expect(readBestScore(storage, 'tetris', 'hard')).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(
      recordBestScore(storage, 'tetris', 'hard', Number.MAX_SAFE_INTEGER + 1),
    ).toBe(false);
  });

  it('compares the normal tier against the legacy score and never writes the legacy key', () => {
    for (const [gameId, legacyKey] of LEGACY_KEYS) {
      const newKey = namespacedKey(bestScoreStorageKey(gameId, 'normal'));
      const legacyStorageKey = namespacedKey(legacyKey);

      const rejected = newStorage();
      rejected.store.values.set(legacyStorageKey, '200');
      rejected.store.clearLogs();
      expect(recordBestScore(rejected.storage, gameId, 'normal', 150)).toBe(
        false,
      );
      expect(recordBestScore(rejected.storage, gameId, 'normal', 200)).toBe(
        false,
      );
      expect(rejected.store.sets).toEqual([]);
      expect(rejected.store.values.get(newKey)).toBeUndefined();
      expect(rejected.store.values.get(legacyStorageKey)).toBe('200');

      const accepted = newStorage();
      accepted.store.values.set(legacyStorageKey, '200');
      accepted.store.clearLogs();
      expect(recordBestScore(accepted.storage, gameId, 'normal', 201)).toBe(
        true,
      );
      expect(accepted.store.sets).toEqual([newKey]);
      expect(accepted.store.removes).toEqual([]);
      expect(accepted.store.values.get(newKey)).toBe('201');
      expect(accepted.store.values.get(legacyStorageKey)).toBe('200');
      expect(readBestScore(accepted.storage, gameId, 'normal')).toBe(201);
      expect(new Set(accepted.store.gets)).toEqual(
        new Set([newKey, legacyStorageKey]),
      );

      accepted.store.clearLogs();
      expect(recordBestScore(accepted.storage, gameId, 'normal', 200)).toBe(
        false,
      );
      expect(recordBestScore(accepted.storage, gameId, 'normal', 190)).toBe(
        false,
      );
      expect(accepted.store.sets).toEqual([]);
      expect(accepted.store.values.get(newKey)).toBe('201');
      expect(accepted.store.values.get(legacyStorageKey)).toBe('200');
    }
  });

  it('keeps easy and hard independent from the legacy score when recording', () => {
    for (const [gameId, legacyKey] of LEGACY_KEYS) {
      const { store, storage } = newStorage();
      const legacyStorageKey = namespacedKey(legacyKey);
      store.values.set(legacyStorageKey, '200');
      store.clearLogs();

      expect(recordBestScore(storage, gameId, 'easy', 10)).toBe(true);
      expect(recordBestScore(storage, gameId, 'hard', 5)).toBe(true);
      expect(store.sets).toEqual([
        namespacedKey(bestScoreStorageKey(gameId, 'easy')),
        namespacedKey(bestScoreStorageKey(gameId, 'hard')),
      ]);
      expect(store.values.get(namespacedKey(bestScoreStorageKey(gameId, 'easy')))).toBe('10');
      expect(store.values.get(namespacedKey(bestScoreStorageKey(gameId, 'hard')))).toBe('5');
      expect(store.values.get(legacyStorageKey)).toBe('200');
      expect(store.values.get(namespacedKey(bestScoreStorageKey(gameId, 'normal')))).toBeUndefined();
      expect(readBestScores(storage, gameId)).toEqual({
        easy: 10,
        normal: 200,
        hard: 5,
      });
    }
  });

  it('only writes the selected game and tier key and leaves every other key alone', () => {
    const { store, storage } = newStorage();
    const unrelated: readonly (readonly [string, string])[] = [
      [namespacedKey('snake.highscore'), '100'],
      [namespacedKey('2048.best'), '200'],
      [namespacedKey('snake.difficulty'), 'hard'],
      [namespacedKey('tetris.difficulty'), 'normal'],
      [namespacedKey('snake.best.easy'), '50'],
      [namespacedKey('snake.best.hard'), '60'],
      [namespacedKey('tetris.best.normal'), '70'],
      [namespacedKey('2048.best.easy'), '80'],
      [namespacedKey('breakout.best.hard'), '90'],
      [namespacedKey('report.history'), '{"version":1,"entries":[]}'],
      ['theme', 'dark'],
    ];
    store.seed(unrelated);
    const before = new Map(store.values);
    store.clearLogs();

    const targetKey = namespacedKey('snake.best.normal');
    expect(recordBestScore(storage, 'snake', 'normal', 500)).toBe(true);

    expect(store.sets).toEqual([targetKey]);
    expect(store.removes).toEqual([]);
    expect(store.values.get(targetKey)).toBe('500');
    for (const [key, value] of unrelated) {
      expect(store.values.get(key)).toBe(value);
    }
    expect(store.values.size).toBe(before.size + 1);
    const touchedReadKeys = new Set(store.gets);
    expect(touchedReadKeys).toEqual(
      new Set([targetKey, namespacedKey('snake.highscore')]),
    );
  });

  it('returns false for an invalid game id or difficulty without touching storage', () => {
    const invalidValues: readonly unknown[] = [
      '',
      ' ',
      'Snake',
      'EASY',
      'Normal',
      'insane',
      'medium',
      0,
      1,
      NaN,
      null,
      undefined,
      true,
      {},
      [],
      Symbol('snake'),
      () => 'snake',
    ];

    for (const invalidGameId of invalidValues) {
      const { store, storage } = newStorage();
      expect(() =>
        recordBestScore(
          storage,
          invalidGameId as BestScoreGameId,
          'easy',
          10,
        ),
      ).not.toThrow();
      expect(
        recordBestScore(storage, invalidGameId as BestScoreGameId, 'easy', 10),
      ).toBe(false);
      expect(store.gets).toEqual([]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      expect(store.values.size).toBe(0);
    }

    for (const invalidDifficulty of invalidValues) {
      const { store, storage } = newStorage();
      expect(() =>
        recordBestScore(
          storage,
          'snake',
          invalidDifficulty as BestScoreDifficulty,
          10,
        ),
      ).not.toThrow();
      expect(
        recordBestScore(
          storage,
          'snake',
          invalidDifficulty as BestScoreDifficulty,
          10,
        ),
      ).toBe(false);
      expect(store.gets).toEqual([]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      expect(store.values.size).toBe(0);
    }
  });

  it('returns false silently when storage throws or is unavailable', () => {
    const throwing = new StorageService(new ThrowingStore());
    expect(readBestScore(throwing, 'snake', 'normal')).toBe(0);
    expect(readBestScores(throwing, '2048')).toEqual({
      easy: 0,
      normal: 0,
      hard: 0,
    });
    expect(() =>
      recordBestScore(throwing, 'snake', 'normal', 100),
    ).not.toThrow();
    expect(recordBestScore(throwing, 'snake', 'normal', 100)).toBe(false);

    const unavailable = new StorageService(null);
    expect(readBestScore(unavailable, 'snake', 'easy')).toBe(0);
    expect(recordBestScore(unavailable, 'snake', 'easy', 100)).toBe(false);

    const writeThrowingStore = new WriteThrowingStore();
    writeThrowingStore.values.set(namespacedKey('snake.best.easy'), '5');
    const writeThrowing = new StorageService(writeThrowingStore);
    expect(readBestScore(writeThrowing, 'snake', 'easy')).toBe(5);
    expect(recordBestScore(writeThrowing, 'snake', 'easy', 10)).toBe(false);
    expect(writeThrowingStore.values.get(namespacedKey('snake.best.easy'))).toBe(
      '5',
    );
    expect(writeThrowingStore.removes).toEqual([]);

    const singleThrowStore = new WriteThrowingStore();
    expect(
      recordBestScore(
        new StorageService(singleThrowStore),
        'tetris',
        'hard',
        10,
      ),
    ).toBe(false);
  });
});

describe('invalid read arguments', () => {
  const invalidGameIds: readonly unknown[] = [
    '',
    ' ',
    'Snake',
    'minesweeper',
    'breakout ',
    0,
    1,
    null,
    undefined,
    true,
    {},
    [],
    Symbol('2048'),
    () => 'snake',
  ];
  const invalidDifficulties: readonly unknown[] = [
    '',
    ' ',
    'EASY',
    'Normal',
    'HARD',
    'medium',
    'insane',
    'normal\n',
    0,
    1,
    null,
    undefined,
    true,
    {},
    [],
    Symbol('normal'),
  ];

  it('returns 0 for an invalid game id without throwing or reading storage', () => {
    for (const invalidGameId of invalidGameIds) {
      for (const tier of TIERS) {
        const { store, storage } = newStorage();
        expect(() =>
          readBestScore(
            storage,
            invalidGameId as BestScoreGameId,
            tier,
          ),
        ).not.toThrow();
        expect(
          readBestScore(storage, invalidGameId as BestScoreGameId, tier),
        ).toBe(0);
        expect(store.gets).toEqual([]);
        expect(store.sets).toEqual([]);
        expect(store.removes).toEqual([]);
      }
    }
  });

  it('returns 0 for an invalid difficulty without throwing or reading storage', () => {
    for (const invalidDifficulty of invalidDifficulties) {
      for (const gameId of GAMES) {
        const { store, storage } = newStorage();
        expect(() =>
          readBestScore(
            storage,
            gameId,
            invalidDifficulty as BestScoreDifficulty,
          ),
        ).not.toThrow();
        expect(
          readBestScore(
            storage,
            gameId,
            invalidDifficulty as BestScoreDifficulty,
          ),
        ).toBe(0);
        expect(store.gets).toEqual([]);
        expect(store.sets).toEqual([]);
        expect(store.removes).toEqual([]);
      }
    }
  });
});

describe('best scores module purity', () => {
  it('imports only the storage type and the shared difficulty tier constants and keeps canonical scores', () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');

    expect(source).not.toMatch(/\b(?:window|document)\b/);
    expect(source).not.toMatch(
      /\b(?:Date|performance|setTimeout|setInterval|fetch)\b/,
    );
    expect(source).not.toMatch(/Math\.random/);
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );
    expect(imports).toEqual(['../core/storage', './difficulty']);
    const importClauses = [
      ...source.matchAll(/import\s+([\s\S]*?)\s+from\s+['"]/g),
    ].map((match) => match[1] ?? '');
    expect(importClauses).toHaveLength(2);
    expect((importClauses[0] ?? '').trim().startsWith('type ')).toBe(true);
    expect(importClauses[1] ?? '').toContain('DIFFICULTY_TIERS');

    const literal = source.match(/const NON_NEGATIVE_INTEGER = \/(.+)\/;/);
    expect(literal).not.toBeNull();
    const canonical = new RegExp(literal?.[1] ?? '(?!)');
    for (const valid of ['0', '1', '42', '9007199254740991']) {
      expect(canonical.test(valid)).toBe(true);
    }
    // '00' is the one leading-zero value whose numeric value is already 0, so
    // readBestScore cannot distinguish it from null without checking the pattern.
    for (const invalid of ['00', '01', '007', '000', '']) {
      expect(canonical.test(invalid)).toBe(false);
    }
  });
});
