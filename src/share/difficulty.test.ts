import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import {
  CHALLENGE_DIFFICULTIES,
  type ChallengeDifficulty,
} from '../../src/share/challenge-link';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_GAME_IDS,
  DIFFICULTY_KEY_SUFFIX,
  DIFFICULTY_LABELS,
  DIFFICULTY_STORAGE_KEYS,
  DIFFICULTY_TIERS,
  difficultyStorageKey,
  parseDifficulty,
  readDifficulty,
  writeDifficulty,
  type DifficultyGameId,
} from '../../src/share/difficulty';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'difficulty.ts');
const NAMESPACE = 'playground:v1';
const GAMES: readonly DifficultyGameId[] = ['snake', 'tetris', '2048', 'breakout'];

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

describe('difficulty tier contract', () => {
  it('orders the three tiers from easy to hard and matches the challenge list', () => {
    expect(DIFFICULTY_TIERS).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTY_TIERS).toEqual(CHALLENGE_DIFFICULTIES);
  });

  it('maps each tier to its Chinese label', () => {
    expect(DIFFICULTY_LABELS).toEqual({
      easy: '简单',
      normal: '普通',
      hard: '困难',
    });
    expect(Object.isFrozen(DIFFICULTY_LABELS)).toBe(true);
  });

  it('defaults to normal', () => {
    expect(DEFAULT_DIFFICULTY).toBe('normal');
  });

  it('publishes the four local games and their <gameId>.difficulty keys', () => {
    expect(DIFFICULTY_GAME_IDS).toEqual(GAMES);
    expect(DIFFICULTY_KEY_SUFFIX).toBe('.difficulty');
    expect(Object.keys(DIFFICULTY_STORAGE_KEYS).sort()).toEqual(
      [...GAMES].sort(),
    );
    for (const gameId of GAMES) {
      expect(DIFFICULTY_STORAGE_KEYS[gameId]).toBe(`${gameId}.difficulty`);
      expect(difficultyStorageKey(gameId)).toBe(`${gameId}.difficulty`);
    }
    expect(Object.isFrozen(DIFFICULTY_STORAGE_KEYS)).toBe(true);
  });
});

describe('parseDifficulty', () => {
  it('returns each valid tier unchanged', () => {
    for (const tier of DIFFICULTY_TIERS) {
      expect(parseDifficulty(tier)).toBe(tier);
    }
  });

  it('falls back to normal for every invalid input without throwing', () => {
    const invalid: readonly unknown[] = [
      undefined,
      null,
      '',
      ' ',
      '   ',
      'EASY',
      'Normal',
      'HARD',
      ' easy',
      'easy ',
      'normal\n',
      'easy-hard',
      'medium',
      'insane',
      '0',
      0,
      1,
      NaN,
      Infinity,
      true,
      false,
      {},
      [],
      ['easy'],
      { difficulty: 'hard' },
      Object.create(null),
      Symbol('easy'),
      () => 'hard',
    ];

    for (const value of invalid) {
      expect(() => parseDifficulty(value)).not.toThrow();
      expect(parseDifficulty(value)).toBe('normal');
    }
  });
});

describe('local difficulty storage', () => {
  it('reads normal for a missing key under the full playground:v1 namespace', () => {
    for (const gameId of GAMES) {
      const store = new MemoryStore();
      const storage = new StorageService(store);

      expect(readDifficulty(storage, gameId)).toBe('normal');
      expect(store.gets).toEqual([`${NAMESPACE}:${gameId}.difficulty`]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      expect(store.values.size).toBe(0);
    }
  });

  it('falls back to normal for invalid stored values', () => {
    const invalid = ['', ' ', 'EASY', 'Normal', 'HARD', 'medium', 'insane', '0'];
    for (const gameId of GAMES) {
      for (const stored of invalid) {
        const store = new MemoryStore();
        const storage = new StorageService(store);
        const key = `${NAMESPACE}:${gameId}.difficulty`;
        store.setItem(key, stored);
        store.sets.length = 0;

        expect(readDifficulty(storage, gameId)).toBe('normal');
        expect(store.gets).toEqual([key]);
        expect(store.sets).toEqual([]);
        expect(store.removes).toEqual([]);
        expect(store.values.get(key)).toBe(stored);
      }
    }
  });

  it('writes a valid tier to playground:v1:<gameId>.difficulty and reads it back', () => {
    for (const gameId of GAMES) {
      for (const tier of DIFFICULTY_TIERS) {
        const store = new MemoryStore();
        const storage = new StorageService(store);
        const key = `${NAMESPACE}:${gameId}.difficulty`;

        expect(writeDifficulty(storage, gameId, tier)).toBe(tier);
        expect(store.sets).toEqual([key]);
        expect(store.values.get(key)).toBe(tier);
        expect(readDifficulty(storage, gameId)).toBe(tier);
        expect(store.removes).toEqual([]);
      }
    }
  });

  it('reads existing valid stored values for every game', () => {
    for (const gameId of GAMES) {
      for (const tier of DIFFICULTY_TIERS) {
        const store = new MemoryStore();
        const key = `${NAMESPACE}:${gameId}.difficulty`;
        store.setItem(key, tier);
        const storage = new StorageService(store);

        expect(readDifficulty(storage, gameId)).toBe(tier);
        expect(store.gets).toEqual([key]);
      }
    }
  });

  it('normalises an invalid runtime value passed to write before storing it', () => {
    const store = new MemoryStore();
    const storage = new StorageService(store);

    expect(
      writeDifficulty(storage, 'snake', 'insane' as ChallengeDifficulty),
    ).toBe('normal');
    expect(store.values.get(`${NAMESPACE}:snake.difficulty`)).toBe('normal');
    expect(readDifficulty(storage, 'snake')).toBe('normal');
  });

  it('only touches the selected key and leaves every other key unchanged', () => {
    const store = new MemoryStore();
    const storage = new StorageService(store);
    const unrelated = new Map<string, string>([
      ['playground:v1:snake.highScore', '1200'],
      ['playground:v1:tetris.difficulty', 'hard'],
      ['playground:v1:report.history', '{"version":1,"entries":[]}'],
      ['theme', 'dark'],
    ]);
    for (const [key, value] of unrelated) {
      store.setItem(key, value);
    }
    store.sets.length = 0;
    const before = new Map(store.values);

    expect(writeDifficulty(storage, 'snake', 'easy')).toBe('easy');

    expect(store.sets).toEqual(['playground:v1:snake.difficulty']);
    expect(store.removes).toEqual([]);
    for (const [key, value] of unrelated) {
      expect(store.values.get(key)).toBe(value);
    }
    expect(store.values.get('playground:v1:snake.difficulty')).toBe('easy');
    expect(store.values.size).toBe(before.size + 1);

    const afterWrite = new Map(store.values);
    store.gets.length = 0;
    expect(readDifficulty(storage, 'snake')).toBe('easy');
    expect(store.gets).toEqual(['playground:v1:snake.difficulty']);
    expect(store.sets).toEqual(['playground:v1:snake.difficulty']);
    expect(store.removes).toEqual([]);
    expect(store.values).toEqual(afterWrite);
  });

  it('stays quiet and falls back to normal when storage throws or is unavailable', () => {
    const throwing = new StorageService(new ThrowingStore());
    expect(readDifficulty(throwing, 'tetris')).toBe('normal');
    expect(() => writeDifficulty(throwing, 'tetris', 'hard')).not.toThrow();
    expect(writeDifficulty(throwing, 'tetris', 'hard')).toBe('hard');

    const unavailable = new StorageService(null);
    expect(readDifficulty(unavailable, '2048')).toBe('normal');
    expect(() => writeDifficulty(unavailable, '2048', 'easy')).not.toThrow();
  });
});

describe('difficulty module purity', () => {
  it('has no DOM access and imports only types from shared modules', () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');

    expect(source).not.toMatch(/\b(?:window|document)\b/);
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );
    expect(imports).toEqual(['../core/storage', './challenge-link']);
    const importClauses = [...source.matchAll(/import\s+([\s\S]*?)\s+from\s+['"]/g)].map(
      (match) => match[1] ?? '',
    );
    expect(importClauses).toHaveLength(2);
    for (const clause of importClauses) {
      expect(clause.trim().startsWith('type ')).toBe(true);
    }
  });
});
