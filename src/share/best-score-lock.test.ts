import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import {
  BEST_SCORE_GAME_IDS,
  LEGACY_BEST_SCORE_KEYS,
  bestScoreStorageKey,
  readBestScore,
  type BestScoreDifficulty,
  type BestScoreGameId,
} from '../../src/share/best-scores';
import {
  BEST_SCORE_LOCK_NAME,
  getBestScoreLockCapability,
  getBestScoreLockStatus,
  recordBestScore,
  resetBestScoreLockStatus,
  subscribeBestScoreLockStatus,
  type BestScoreLockFallbackReason,
  type BestScoreLockManager,
  type BestScoreLockOptions,
  type BestScoreLockStatus,
} from '../../src/share/best-score-lock';
import { DIFFICULTY_TIERS } from '../../src/share/difficulty';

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
  readonly setEntries: (readonly [string, string])[] = [];
  readonly removes: string[] = [];
  onGet: ((key: string) => void) | undefined;

  getItem(key: string): string | null {
    this.gets.push(key);
    const value = this.values.get(key) ?? null;
    this.onGet?.(key);
    return value;
  }

  setItem(key: string, value: string): void {
    this.sets.push(key);
    this.setEntries.push([key, value]);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.removes.push(key);
    this.values.delete(key);
  }

  clearLogs(): void {
    this.gets.length = 0;
    this.sets.length = 0;
    this.setEntries.length = 0;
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

class SilentDropStore extends MemoryStore {
  override setItem(): void {
    // Mimics a storage layer that accepts a write but keeps nothing.
  }
}

class ReadBackThrowingStore extends MemoryStore {
  private throwOnNextGet = false;

  override setItem(key: string, value: string): void {
    super.setItem(key, value);
    this.throwOnNextGet = true;
  }

  override getItem(key: string): string | null {
    if (this.throwOnNextGet) {
      this.throwOnNextGet = false;
      throw new Error('read back failed');
    }
    return super.getItem(key);
  }
}

class SetThrowingStorage extends StorageService {
  override set(): void {
    throw new Error('set failed');
  }
}

/** A deterministic lock manager that runs callbacks one at a time in order. */
class SerializingLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];
  readonly events: string[] = [];
  private tail: Promise<void> = Promise.resolve();

  request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
    this.requests.push(name);
    const run = this.tail.then(async () => {
      this.events.push('enter');
      try {
        return await callback();
      } finally {
        this.events.push('leave');
      }
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

class RejectingLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];

  request<T>(name: string): Promise<T> {
    this.requests.push(name);
    return Promise.reject(new Error('lock request denied'));
  }
}

class ThrowingLockManager implements BestScoreLockManager {
  request<T>(): Promise<T> {
    throw new Error('lock access denied');
  }
}

class PostCallbackRejectingLockManager implements BestScoreLockManager {
  calls = 0;

  async request<T>(_name: string, callback: () => T | Promise<T>): Promise<T> {
    this.calls += 1;
    await callback();
    throw new Error('lock lost after callback');
  }
}

class SkippingLockManager implements BestScoreLockManager {
  calls = 0;

  request<T>(): Promise<T> {
    this.calls += 1;
    return Promise.resolve(undefined as unknown as T);
  }
}

function namespacedKey(key: string): string {
  return `${NAMESPACE}:${key}`;
}

function newStorage(): { store: MemoryStore; storage: StorageService } {
  const store = new MemoryStore();
  return { store, storage: new StorageService(store) };
}

beforeEach(() => {
  resetBestScoreLockStatus();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('lock capability and degradation status', () => {
  it('exports a fixed shared lock name and probes explicit lock sources', () => {
    expect(BEST_SCORE_LOCK_NAME).toBe('playground:v1:best-scores');
    expect(getBestScoreLockCapability(null)).toEqual({
      supported: false,
      lockName: BEST_SCORE_LOCK_NAME,
    });
    expect(getBestScoreLockCapability(new SerializingLockManager())).toEqual({
      supported: true,
      lockName: BEST_SCORE_LOCK_NAME,
    });
    expect(
      getBestScoreLockCapability({
        request: 'not-a-function',
      } as unknown as BestScoreLockManager),
    ).toEqual({
      supported: false,
      lockName: BEST_SCORE_LOCK_NAME,
    });
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
  });

  it('reports unsupported when a source request getter throws', () => {
    const locks = {
      get request(): never {
        throw new Error('request getter denied');
      },
    } as unknown as BestScoreLockManager;
    expect(getBestScoreLockCapability(locks)).toEqual({
      supported: false,
      lockName: BEST_SCORE_LOCK_NAME,
    });
  });

  it('uses ambient navigator.locks when present and degrades when absent', async () => {
    const locks = new SerializingLockManager();
    vi.stubGlobal('navigator', { locks });
    expect(getBestScoreLockCapability()).toEqual({
      supported: true,
      lockName: BEST_SCORE_LOCK_NAME,
    });

    const locked = newStorage();
    await expect(
      recordBestScore(locked.storage, 'snake', 'normal', 10),
    ).resolves.toBe(true);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(locks.events).toEqual(['enter', 'leave']);
    expect(
      locked.store.values.get(namespacedKey('snake.best.normal')),
    ).toBe('10');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    vi.stubGlobal('navigator', {});
    expect(getBestScoreLockCapability()).toEqual({
      supported: false,
      lockName: BEST_SCORE_LOCK_NAME,
    });
    const reasons: BestScoreLockFallbackReason[] = [];
    const lockFree = newStorage();
    await expect(
      recordBestScore(lockFree.storage, 'snake', 'normal', 10, {
        onFallback: (reason) => reasons.push(reason),
      }),
    ).resolves.toBe(true);
    expect(
      lockFree.store.values.get(namespacedKey('snake.best.normal')),
    ).toBe('10');
    expect(reasons).toEqual(['unsupported']);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });
  });

  it('treats a throwing navigator access as unsupported', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      get() {
        throw new Error('navigator denied');
      },
    });
    try {
      expect(() => getBestScoreLockCapability()).not.toThrow();
      expect(getBestScoreLockCapability()).toEqual({
        supported: false,
        lockName: BEST_SCORE_LOCK_NAME,
      });
      const { store, storage } = newStorage();
      await expect(
        recordBestScore(storage, 'tetris', 'easy', 5),
      ).resolves.toBe(true);
      expect(store.values.get(namespacedKey('tetris.best.easy'))).toBe('5');
      expect(getBestScoreLockStatus()).toEqual({
        degraded: true,
        fallbackReason: 'unsupported',
        degradedAttempts: 1,
      });
    } finally {
      if (descriptor === undefined) {
        Reflect.deleteProperty(globalThis, 'navigator');
      } else {
        Object.defineProperty(globalThis, 'navigator', descriptor);
      }
    }
  });

  it('notifies subscribers, isolates throwing observers and supports reset', async () => {
    const statuses: BestScoreLockStatus[] = [];
    const unsubscribe = subscribeBestScoreLockStatus((status) => {
      statuses.push(status);
    });
    const throwingUnsubscribe = subscribeBestScoreLockStatus(() => {
      throw new Error('observer failed');
    });
    try {
      resetBestScoreLockStatus();
      const resetStatus: BestScoreLockStatus = {
        degraded: false,
        fallbackReason: null,
        degradedAttempts: 0,
      };
      expect(statuses.at(-1)).toEqual(resetStatus);

      const { store, storage } = newStorage();
      await expect(
        recordBestScore(storage, '2048', 'normal', 10, {
          locks: null,
          onFallback: () => {
            throw new Error('callback failed');
          },
        }),
      ).resolves.toBe(true);
      expect(store.values.get(namespacedKey('2048.best.normal'))).toBe('10');
      expect(statuses.at(-1)).toEqual({
        degraded: true,
        fallbackReason: 'unsupported',
        degradedAttempts: 1,
      });

      resetBestScoreLockStatus();
      expect(statuses.at(-1)).toEqual(resetStatus);
      expect(getBestScoreLockStatus()).toEqual(resetStatus);
    } finally {
      throwingUnsubscribe();
      unsubscribe();
    }
  });
});

describe('recordBestScore semantics with an injected lock', () => {
  it('writes strictly greater scores to the new key for every game and tier under the shared lock', async () => {
    const locks = new SerializingLockManager();
    let expectedRequests = 0;

    for (const gameId of GAMES) {
      for (const tier of TIERS) {
        const { store, storage } = newStorage();
        const key = namespacedKey(bestScoreStorageKey(gameId, tier));

        await expect(
          recordBestScore(storage, gameId, tier, 10, { locks }),
        ).resolves.toBe(true);
        expectedRequests += 1;
        expect(locks.requests.length).toBe(expectedRequests);
        expect(locks.requests.at(-1)).toBe(BEST_SCORE_LOCK_NAME);
        expect(store.sets).toEqual([key]);
        expect(store.setEntries).toEqual([[key, '10']]);
        expect(store.removes).toEqual([]);
        expect(store.values.size).toBe(1);
        expect(readBestScore(storage, gameId, tier)).toBe(10);

        store.clearLogs();
        await expect(
          recordBestScore(storage, gameId, tier, 10, { locks }),
        ).resolves.toBe(false);
        await expect(
          recordBestScore(storage, gameId, tier, 9, { locks }),
        ).resolves.toBe(false);
        await expect(
          recordBestScore(storage, gameId, tier, 0, { locks }),
        ).resolves.toBe(false);
        expectedRequests += 3;
        expect(locks.requests.length).toBe(expectedRequests);
        expect(store.sets).toEqual([]);
        expect(store.values.get(key)).toBe('10');

        store.clearLogs();
        await expect(
          recordBestScore(storage, gameId, tier, 11, { locks }),
        ).resolves.toBe(true);
        expectedRequests += 1;
        expect(store.setEntries).toEqual([[key, '11']]);
        expect(store.removes).toEqual([]);
        expect(store.values.get(key)).toBe('11');
        expect(readBestScore(storage, gameId, tier)).toBe(11);
      }
    }
  });

  it('rejects invalid scores without touching storage or the lock', async () => {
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
      Symbol('10'),
    ];
    const locks = new SerializingLockManager();

    for (const score of invalidScores) {
      const { store, storage } = newStorage();
      await expect(
        recordBestScore(
          storage,
          'snake',
          'easy',
          score as number,
          { locks },
        ),
      ).resolves.toBe(false);
      expect(store.gets).toEqual([]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      expect(store.values.size).toBe(0);
    }
    expect(locks.requests).toEqual([]);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    const lockFree = newStorage();
    await expect(
      recordBestScore(lockFree.storage, 'snake', 'easy', -1, { locks: null }),
    ).resolves.toBe(false);
    expect(lockFree.store.gets).toEqual([]);
    expect(lockFree.store.sets).toEqual([]);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
  });

  it('rejects invalid game ids and difficulties without touching storage or the lock', async () => {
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
    const locks = new SerializingLockManager();

    for (const invalidGameId of invalidValues) {
      const { store, storage } = newStorage();
      await expect(
        recordBestScore(
          storage,
          invalidGameId as BestScoreGameId,
          'easy',
          10,
          { locks },
        ),
      ).resolves.toBe(false);
      expect(store.gets).toEqual([]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      expect(store.values.size).toBe(0);
    }

    for (const invalidDifficulty of invalidValues) {
      const { store, storage } = newStorage();
      await expect(
        recordBestScore(
          storage,
          'snake',
          invalidDifficulty as BestScoreDifficulty,
          10,
          { locks },
        ),
      ).resolves.toBe(false);
      expect(store.gets).toEqual([]);
      expect(store.sets).toEqual([]);
      expect(store.removes).toEqual([]);
      expect(store.values.size).toBe(0);
    }

    expect(locks.requests).toEqual([]);
  });

  it('accepts the maximum safe integer and not one more', async () => {
    const locks = new SerializingLockManager();
    const { store, storage } = newStorage();

    await expect(
      recordBestScore(storage, 'tetris', 'hard', Number.MAX_SAFE_INTEGER, {
        locks,
      }),
    ).resolves.toBe(true);
    expect(
      store.values.get(namespacedKey('tetris.best.hard')),
    ).toBe(String(Number.MAX_SAFE_INTEGER));
    expect(readBestScore(storage, 'tetris', 'hard')).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    await expect(
      recordBestScore(
        storage,
        'tetris',
        'hard',
        Number.MAX_SAFE_INTEGER + 1,
        { locks },
      ),
    ).resolves.toBe(false);
  });

  it('compares the normal tier against legacy and never writes the legacy key', async () => {
    const locks = new SerializingLockManager();

    for (const [gameId, legacyKey] of LEGACY_KEYS) {
      const newKey = namespacedKey(bestScoreStorageKey(gameId, 'normal'));
      const legacyStorageKey = namespacedKey(legacyKey);

      const rejected = newStorage();
      rejected.store.values.set(legacyStorageKey, '200');
      rejected.store.clearLogs();
      await expect(
        recordBestScore(rejected.storage, gameId, 'normal', 150, { locks }),
      ).resolves.toBe(false);
      await expect(
        recordBestScore(rejected.storage, gameId, 'normal', 200, { locks }),
      ).resolves.toBe(false);
      expect(rejected.store.sets).toEqual([]);
      expect(rejected.store.values.get(newKey)).toBeUndefined();
      expect(rejected.store.values.get(legacyStorageKey)).toBe('200');

      const accepted = newStorage();
      accepted.store.values.set(legacyStorageKey, '200');
      accepted.store.clearLogs();
      await expect(
        recordBestScore(accepted.storage, gameId, 'normal', 201, { locks }),
      ).resolves.toBe(true);
      expect(accepted.store.sets).toEqual([newKey]);
      expect(accepted.store.setEntries).toEqual([[newKey, '201']]);
      expect(accepted.store.removes).toEqual([]);
      expect(accepted.store.values.get(newKey)).toBe('201');
      expect(accepted.store.values.get(legacyStorageKey)).toBe('200');
      expect(readBestScore(accepted.storage, gameId, 'normal')).toBe(201);
      expect(new Set(accepted.store.gets)).toEqual(
        new Set([newKey, legacyStorageKey]),
      );

      accepted.store.clearLogs();
      await expect(
        recordBestScore(accepted.storage, gameId, 'normal', 200, { locks }),
      ).resolves.toBe(false);
      await expect(
        recordBestScore(accepted.storage, gameId, 'normal', 190, { locks }),
      ).resolves.toBe(false);
      expect(accepted.store.sets).toEqual([]);
      expect(accepted.store.values.get(newKey)).toBe('201');
      expect(accepted.store.values.get(legacyStorageKey)).toBe('200');
    }
  });

  it('treats corrupt stored values as 0 and takes the larger valid normal-tier value', async () => {
    const locks = new SerializingLockManager();
    const corruptValues = [
      '',
      'abc',
      '-5',
      '1.5',
      ' 10',
      '10 ',
      '9007199254740992',
    ];

    for (const corrupt of corruptValues) {
      const easy = newStorage();
      easy.store.values.set(namespacedKey('snake.best.easy'), corrupt);
      easy.store.clearLogs();
      await expect(
        recordBestScore(easy.storage, 'snake', 'easy', 0, { locks }),
      ).resolves.toBe(false);
      await expect(
        recordBestScore(easy.storage, 'snake', 'easy', 1, { locks }),
      ).resolves.toBe(true);
      expect(easy.store.values.get(namespacedKey('snake.best.easy'))).toBe('1');

      const normal = newStorage();
      normal.store.values.set(namespacedKey('2048.best.normal'), corrupt);
      normal.store.values.set(namespacedKey('2048.best'), '200');
      normal.store.clearLogs();
      await expect(
        recordBestScore(normal.storage, '2048', 'normal', 150, { locks }),
      ).resolves.toBe(false);
      await expect(
        recordBestScore(normal.storage, '2048', 'normal', 201, { locks }),
      ).resolves.toBe(true);
      expect(normal.store.values.get(namespacedKey('2048.best.normal'))).toBe(
        '201',
      );
      expect(normal.store.values.get(namespacedKey('2048.best'))).toBe('200');
    }

    const bothValid = newStorage();
    bothValid.store.values.set(namespacedKey('snake.best.normal'), '300');
    bothValid.store.values.set(namespacedKey('snake.highscore'), '200');
    bothValid.store.clearLogs();
    await expect(
      recordBestScore(bothValid.storage, 'snake', 'normal', 250, { locks }),
    ).resolves.toBe(false);
    await expect(
      recordBestScore(bothValid.storage, 'snake', 'normal', 301, { locks }),
    ).resolves.toBe(true);
    expect(bothValid.store.values.get(namespacedKey('snake.best.normal'))).toBe(
      '301',
    );
    expect(bothValid.store.values.get(namespacedKey('snake.highscore'))).toBe(
      '200',
    );
  });

  it('keeps easy and hard independent from the legacy key and from each other', async () => {
    const locks = new SerializingLockManager();

    for (const [gameId, legacyKey] of LEGACY_KEYS) {
      const { store, storage } = newStorage();
      const legacyStorageKey = namespacedKey(legacyKey);
      store.values.set(legacyStorageKey, '200');
      store.clearLogs();

      await expect(
        recordBestScore(storage, gameId, 'easy', 10, { locks }),
      ).resolves.toBe(true);
      await expect(
        recordBestScore(storage, gameId, 'hard', 5, { locks }),
      ).resolves.toBe(true);
      expect(store.sets).toEqual([
        namespacedKey(bestScoreStorageKey(gameId, 'easy')),
        namespacedKey(bestScoreStorageKey(gameId, 'hard')),
      ]);
      expect(
        store.values.get(namespacedKey(bestScoreStorageKey(gameId, 'easy'))),
      ).toBe('10');
      expect(
        store.values.get(namespacedKey(bestScoreStorageKey(gameId, 'hard'))),
      ).toBe('5');
      expect(store.values.get(legacyStorageKey)).toBe('200');
      expect(
        store.values.get(namespacedKey(bestScoreStorageKey(gameId, 'normal'))),
      ).toBeUndefined();
      expect(readBestScore(storage, gameId, 'easy')).toBe(10);
      expect(readBestScore(storage, gameId, 'normal')).toBe(200);
      expect(readBestScore(storage, gameId, 'hard')).toBe(5);
    }
  });

  it('only writes the selected game and tier key and leaves every other key alone', async () => {
    const locks = new SerializingLockManager();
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
    for (const [key, value] of unrelated) {
      store.values.set(key, value);
    }
    const before = new Map(store.values);
    store.clearLogs();

    const targetKey = namespacedKey('snake.best.normal');
    await expect(
      recordBestScore(storage, 'snake', 'normal', 500, { locks }),
    ).resolves.toBe(true);

    expect(store.sets).toEqual([targetKey]);
    expect(store.removes).toEqual([]);
    expect(store.values.get(targetKey)).toBe('500');
    for (const [key, value] of unrelated) {
      expect(store.values.get(key)).toBe(value);
    }
    expect(store.values.size).toBe(before.size + 1);
    expect(new Set(store.gets)).toEqual(
      new Set([targetKey, namespacedKey('snake.highscore')]),
    );
  });

  it('returns false silently when storage throws, is unavailable or drops writes', async () => {
    const locks = new SerializingLockManager();
    const unavailable = new StorageService(null);
    await expect(
      recordBestScore(unavailable, 'snake', 'easy', 100, { locks }),
    ).resolves.toBe(false);

    const throwing = new StorageService(new ThrowingStore());
    await expect(
      recordBestScore(throwing, 'snake', 'normal', 100, { locks }),
    ).resolves.toBe(false);

    const writeThrowingStore = new WriteThrowingStore();
    writeThrowingStore.values.set(namespacedKey('snake.best.easy'), '5');
    const writeThrowing = new StorageService(writeThrowingStore);
    await expect(
      recordBestScore(writeThrowing, 'snake', 'easy', 10, { locks }),
    ).resolves.toBe(false);
    expect(
      writeThrowingStore.values.get(namespacedKey('snake.best.easy')),
    ).toBe('5');
    expect(writeThrowingStore.removes).toEqual([]);

    const silentDropStore = new SilentDropStore();
    silentDropStore.values.set(namespacedKey('tetris.best.hard'), '5');
    const silentDrop = new StorageService(silentDropStore);
    await expect(
      recordBestScore(silentDrop, 'tetris', 'hard', 10, { locks }),
    ).resolves.toBe(false);
    expect(
      silentDropStore.values.get(namespacedKey('tetris.best.hard')),
    ).toBe('5');

    const readBackThrowingStore = new ReadBackThrowingStore();
    const readBackThrowing = new StorageService(readBackThrowingStore);
    await expect(
      recordBestScore(readBackThrowing, '2048', 'easy', 10, { locks }),
    ).resolves.toBe(false);
    expect(
      readBackThrowingStore.values.get(namespacedKey('2048.best.easy')),
    ).toBe('10');

    const setThrowingStorage = new SetThrowingStorage(new MemoryStore());
    await expect(
      recordBestScore(setThrowingStorage, 'breakout', 'hard', 10, { locks }),
    ).resolves.toBe(false);

    const after = newStorage();
    await expect(
      recordBestScore(after.storage, 'snake', 'hard', 7, { locks }),
    ).resolves.toBe(true);
    expect(after.store.values.get(namespacedKey('snake.best.hard'))).toBe('7');
  });
});

describe('lock degradation paths', () => {
  it('degrades to lock-free writes when the lock request rejects', async () => {
    const locks = new RejectingLockManager();
    const { store, storage } = newStorage();
    const reasons: BestScoreLockFallbackReason[] = [];
    const statuses: BestScoreLockStatus[] = [];
    const unsubscribe = subscribeBestScoreLockStatus((status) => {
      statuses.push(status);
    });
    try {
      await expect(
        recordBestScore(storage, 'snake', 'normal', 10, {
          locks,
          onFallback: (reason) => reasons.push(reason),
        }),
      ).resolves.toBe(true);
      expect(
        store.values.get(namespacedKey('snake.best.normal')),
      ).toBe('10');
      expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
      expect(reasons).toEqual(['lock-request-failed']);
      expect(getBestScoreLockStatus()).toEqual({
        degraded: true,
        fallbackReason: 'lock-request-failed',
        degradedAttempts: 1,
      });
      expect(statuses).toEqual([getBestScoreLockStatus()]);

      await expect(
        recordBestScore(storage, 'snake', 'normal', 20, { locks }),
      ).resolves.toBe(true);
      expect(getBestScoreLockStatus()).toEqual({
        degraded: true,
        fallbackReason: 'lock-request-failed',
        degradedAttempts: 2,
      });
      expect(statuses.length).toBe(2);

      await expect(
        recordBestScore(storage, 'snake', 'normal', 20, { locks }),
      ).resolves.toBe(false);
      expect(getBestScoreLockStatus().degradedAttempts).toBe(3);
    } finally {
      unsubscribe();
    }
  });

  it('degrades when requesting the lock throws synchronously', async () => {
    const locks = new ThrowingLockManager();
    const { store, storage } = newStorage();
    await expect(
      recordBestScore(storage, 'snake', 'easy', 12, { locks }),
    ).resolves.toBe(true);
    expect(store.values.get(namespacedKey('snake.best.easy'))).toBe('12');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'lock-request-failed',
      degradedAttempts: 1,
    });
  });

  it('does not run the write twice or mark a fallback when the lock rejects after running the callback', async () => {
    const locks = new PostCallbackRejectingLockManager();
    const { store, storage } = newStorage();
    const reasons: BestScoreLockFallbackReason[] = [];
    await expect(
      recordBestScore(storage, 'tetris', 'normal', 30, {
        locks,
        onFallback: (reason) => reasons.push(reason),
      }),
    ).resolves.toBe(true);
    expect(locks.calls).toBe(1);
    expect(store.setEntries).toEqual([
      [namespacedKey('tetris.best.normal'), '30'],
    ]);
    expect(store.values.get(namespacedKey('tetris.best.normal'))).toBe('30');
    expect(reasons).toEqual([]);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
  });

  it('falls back when reading the injected lock getter throws', async () => {
    const { store, storage } = newStorage();
    const options: BestScoreLockOptions = {
      get locks(): BestScoreLockManager | null {
        throw new Error('locks getter failed');
      },
    };
    await expect(
      recordBestScore(storage, 'snake', 'easy', 10, options),
    ).resolves.toBe(true);
    expect(store.values.get(namespacedKey('snake.best.easy'))).toBe('10');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });
  });

  it('keeps the observed degradation sticky across later locked writes until reset', async () => {
    const { storage } = newStorage();
    await expect(
      recordBestScore(storage, 'snake', 'easy', 5, { locks: null }),
    ).resolves.toBe(true);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });

    const locks = new SerializingLockManager();
    await expect(
      recordBestScore(storage, 'snake', 'easy', 6, { locks }),
    ).resolves.toBe(true);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });

    resetBestScoreLockStatus();
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
  });

  it('handles lock managers that skip the callback or resolve non-boolean / false results', async () => {
    const locks = new SkippingLockManager();
    const { store, storage } = newStorage();
    await expect(
      recordBestScore(storage, 'breakout', 'easy', 42, { locks }),
    ).resolves.toBe(true);
    expect(locks.calls).toBe(1);
    expect(store.values.get(namespacedKey('breakout.best.easy'))).toBe('42');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'lock-request-failed',
      degradedAttempts: 1,
    });

    let calls = 0;
    const resolvingLocks: BestScoreLockManager = {
      async request<T>(_name: string, callback: () => T | Promise<T>): Promise<T> {
        calls += 1;
        await callback();
        return 'done' as unknown as T;
      },
    };
    const resolved = newStorage();
    await expect(
      recordBestScore(resolved.storage, 'snake', 'easy', 4, { locks: resolvingLocks }),
    ).resolves.toBe(true);
    expect(calls).toBe(1);
    expect(resolved.store.values.get(namespacedKey('snake.best.easy'))).toBe('4');

    const falseLocks: BestScoreLockManager = {
      async request<T>(_name: string, callback: () => T | Promise<T>): Promise<T> {
        await callback();
        return false as unknown as T;
      },
    };
    const second = newStorage();
    await expect(
      recordBestScore(second.storage, 'snake', 'easy', 4, { locks: falseLocks }),
    ).resolves.toBe(false);
    expect(second.store.values.get(namespacedKey('snake.best.easy'))).toBe('4');
  });

  it('marks unsupported degradation when locks are explicitly forced off', async () => {
    const { store, storage } = newStorage();
    const reasons: BestScoreLockFallbackReason[] = [];
    await expect(
      recordBestScore(storage, '2048', 'hard', 8, {
        locks: null,
        onFallback: (reason) => reasons.push(reason),
      }),
    ).resolves.toBe(true);
    expect(store.values.get(namespacedKey('2048.best.hard'))).toBe('8');
    expect(reasons).toEqual(['unsupported']);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });
  });
});

describe('cross-tab interleaving', () => {
  it('serialises two tabs so a higher score written concurrently is not lost', async () => {
    const locks = new SerializingLockManager();
    const store = new MemoryStore();
    const tabA = new StorageService(store);
    const tabB = new StorageService(store);
    const targetKey = namespacedKey('snake.best.easy');
    store.values.set(targetKey, '5');
    store.clearLogs();

    let tabBPromise: Promise<boolean> | undefined;
    let triggered = false;
    store.onGet = (key) => {
      if (key === targetKey && !triggered) {
        triggered = true;
        // Tab B starts its higher-score write after tab A has read 5 but before
        // tab A writes 10. With the shared lock it must wait for tab A.
        tabBPromise = recordBestScore(tabB, 'snake', 'easy', 100, { locks });
      }
    };

    await expect(
      recordBestScore(tabA, 'snake', 'easy', 10, { locks }),
    ).resolves.toBe(true);
    expect(tabBPromise).toBeDefined();
    await expect(tabBPromise).resolves.toBe(true);

    expect(store.values.get(targetKey)).toBe('100');
    expect(readBestScore(tabA, 'snake', 'easy')).toBe(100);
    expect(store.setEntries).toEqual([
      [targetKey, '10'],
      [targetKey, '100'],
    ]);
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
    expect(locks.events).toEqual(['enter', 'leave', 'enter', 'leave']);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
  });

  it('uses the same lock name for concurrent writes in different games', async () => {
    const locks = new SerializingLockManager();
    const store = new MemoryStore();
    const tabA = new StorageService(store);
    const tabB = new StorageService(store);

    await expect(
      Promise.all([
        recordBestScore(tabA, 'snake', 'normal', 10, { locks }),
        recordBestScore(tabB, 'breakout', 'hard', 20, { locks }),
      ]),
    ).resolves.toEqual([true, true]);

    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
    expect(store.values.get(namespacedKey('snake.best.normal'))).toBe('10');
    expect(store.values.get(namespacedKey('breakout.best.hard'))).toBe('20');
  });

  it('does not protect against an external writer that bypasses the shared lock', async () => {
    const locks = new SerializingLockManager();
    const store = new MemoryStore();
    const storage = new StorageService(store);
    const targetKey = namespacedKey('snake.best.easy');
    store.values.set(targetKey, '5');
    store.clearLogs();

    let injected = false;
    store.onGet = (key) => {
      if (key === targetKey && !injected) {
        injected = true;
        // A writer that does not join the shared Web Lock writes between our
        // read and write; the lock cannot stop a non-participating writer.
        store.values.set(targetKey, '100');
      }
    };

    await expect(
      recordBestScore(storage, 'snake', 'easy', 10, { locks }),
    ).resolves.toBe(true);
    // The lock only serialises participating writers, so the stale 10 wins.
    expect(store.values.get(targetKey)).toBe('10');
    expect(store.setEntries).toEqual([[targetKey, '10']]);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
  });

  it('documents that lock-free degradation can still lose a higher concurrent score', async () => {
    const store = new MemoryStore();
    const tabA = new StorageService(store);
    const tabB = new StorageService(store);
    const targetKey = namespacedKey('snake.best.easy');
    store.values.set(targetKey, '5');
    store.clearLogs();

    let tabBPromise: Promise<boolean> | undefined;
    let triggered = false;
    store.onGet = (key) => {
      if (key === targetKey && !triggered) {
        triggered = true;
        // Without a lock tab B runs immediately between tab A's read and write.
        tabBPromise = recordBestScore(tabB, 'snake', 'easy', 100, {
          locks: null,
        });
      }
    };

    await expect(
      recordBestScore(tabA, 'snake', 'easy', 10, { locks: null }),
    ).resolves.toBe(true);
    expect(tabBPromise).toBeDefined();
    await expect(tabBPromise).resolves.toBe(true);

    // This is the documented degradation limitation: tab A's stale 10
    // overwrites tab B's higher 100 because the lock-free path has no mutual
    // exclusion. The test pins the loss so the limitation stays visible.
    expect(store.values.get(targetKey)).toBe('10');
    expect(readBestScore(tabA, 'snake', 'easy')).toBe(10);
    expect(store.setEntries).toEqual([
      [targetKey, '100'],
      [targetKey, '10'],
    ]);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 2,
    });
  });
});

describe('shared contract constants', () => {
  it('keeps the four game ids and three difficulty tiers aligned with best-scores', () => {
    expect([...BEST_SCORE_GAME_IDS]).toEqual([...GAMES]);
    expect([...DIFFICULTY_TIERS]).toEqual([...TIERS]);
    expect(Object.keys(LEGACY_BEST_SCORE_KEYS).sort()).toEqual([
      '2048',
      'snake',
    ]);
  });
});
