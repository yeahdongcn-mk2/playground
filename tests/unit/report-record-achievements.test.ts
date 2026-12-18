import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import { recordDaily, recordReportCard } from '../../src/games/report-record';
import {
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_STORAGE_KEY,
  readAchievementProgress,
} from '../../src/share/achievements';
import type { DailyGameId } from '../../src/share/daily';
import {
  DAILY_RECORD_STORAGE_KEY,
  DAILY_RECORD_VERSION,
  createDailyRecords,
} from '../../src/share/daily-record';
import type { ReportCard } from '../../src/share/report-card';
import {
  REPORT_HISTORY_STORAGE_KEY,
  REPORT_HISTORY_VERSION,
  createReportHistory,
} from '../../src/share/report-history';

const NAMESPACE = 'test:v1';
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const DATE = '2026-12-07';
const NEXT_DATE = '2026-12-08';

/** In-memory namespaced store; the values map is inspected directly for raw shapes. */
class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

/** A store that rejects writes for one namespaced key and accepts the rest. */
class FailingKeyStore extends MemoryStore {
  private readonly failingKey: string;

  constructor(failingKey: string) {
    super();
    this.failingKey = failingKey;
  }

  override setItem(key: string, value: string): void {
    if (key === this.failingKey) {
      throw new Error('quota exceeded');
    }
    super.setItem(key, value);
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
    if (key === namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY)) {
      this.achievementReads += 1;
      if (this.failingReads.has(this.achievementReads)) {
        throw new Error('transient achievement read failure');
      }
    }
    return super.getItem(key);
  }
}

function namespaced(key: string): string {
  return `${NAMESPACE}:${key}`;
}

function storageFor(store: KeyValueStore): StorageService {
  return new StorageService(store, NAMESPACE);
}

function card(overrides: Partial<ReportCard> = {}): ReportCard {
  return {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [1, 2],
    timeLabel: '2026-01-01 12:00',
    accent: '#a3e635',
    ...overrides,
  };
}

function readAchievements(store: KeyValueStore) {
  return readAchievementProgress(storageFor(store));
}

function readHistory(store: KeyValueStore) {
  return createReportHistory(storageFor(store)).list();
}

function readDaily(store: KeyValueStore) {
  return createDailyRecords(storageFor(store)).list();
}

function rawPayload(store: KeyValueStore, key: string): unknown {
  return JSON.parse(store.getItem(namespaced(key)) ?? 'null');
}

function zeroPlays() {
  return Object.fromEntries(ACHIEVEMENT_GAME_IDS.map((gameId) => [gameId, 0]));
}

describe('recordReportCard achievement progress', () => {
  it('counts one play for each of the six games', () => {
    const store = new MemoryStore();
    const storage = storageFor(store);

    ACHIEVEMENT_GAME_IDS.forEach((gameId, index) => {
      recordReportCard(card({ gameId }), storage, NOW + index);
    });

    expect(readAchievements(store).plays).toEqual(
      Object.fromEntries(ACHIEVEMENT_GAME_IDS.map((gameId) => [gameId, 1])),
    );
    expect(readHistory(store)).toHaveLength(ACHIEVEMENT_GAME_IDS.length);
  });

  it('does not count blank or unknown game ids', () => {
    const store = new MemoryStore();
    const storage = storageFor(store);

    recordReportCard(card({ gameId: 'blank' }), storage, NOW);
    recordReportCard(card({ gameId: 'unknown' }), storage, NOW + 1);

    expect(readAchievements(store).plays).toEqual(zeroPlays());
  });

  it('counts a play for an unusable injected time while the history stays empty', () => {
    const store = new MemoryStore();
    const storage = storageFor(store);

    recordReportCard(card(), storage, Number.NaN);
    recordReportCard(card(), storage, Number.POSITIVE_INFINITY);

    expect(readAchievements(store).plays.snake).toBe(2);
    expect(readHistory(store)).toEqual([]);
  });

  it('counts a repeated identical card twice while the history keeps one', () => {
    const store = new MemoryStore();
    const storage = storageFor(store);

    recordReportCard(card(), storage, NOW);
    recordReportCard(card(), storage, NOW + 60_000);

    expect(readAchievements(store).plays.snake).toBe(2);
    expect(readHistory(store)).toEqual([{ card: card(), at: NOW }]);
  });

  it('keeps the report history when the achievement store rejects writes', () => {
    const store = new FailingKeyStore(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
    );
    const storage = storageFor(store);

    expect(() => recordReportCard(card(), storage, NOW)).not.toThrow();

    expect(readHistory(store)).toEqual([{ card: card(), at: NOW }]);
    expect(readAchievements(store).plays.snake).toBe(0);
  });

  it('keeps the achievement count when the report history store rejects writes', () => {
    const store = new FailingKeyStore(namespaced(REPORT_HISTORY_STORAGE_KEY));
    const storage = storageFor(store);

    expect(() => recordReportCard(card(), storage, NOW)).not.toThrow();

    expect(readAchievements(store).plays.snake).toBe(1);
    expect(readHistory(store)).toEqual([]);
  });

  it('writes report.history in its versioned card/time shape', () => {
    const store = new MemoryStore();

    recordReportCard(card(), storageFor(store), NOW);

    expect(rawPayload(store, REPORT_HISTORY_STORAGE_KEY)).toEqual({
      version: REPORT_HISTORY_VERSION,
      entries: [{ card: card(), at: NOW }],
    });
  });

  it('does not throw when every storage write fails', () => {
    const storage = storageFor(new ThrowingStore());

    expect(() => recordReportCard(card(), storage, NOW)).not.toThrow();
  });

  it('preserves stored progress when the achievement read fails', () => {
    const store = new FlakyAchievementReadStore(1);
    const seeded = {
      version: 1,
      plays: { snake: 5, tetris: 4 },
      dailyDays: 2,
    };
    store.setItem(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
      JSON.stringify(seeded),
    );
    const before = store.values.get(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
    );

    expect(() => recordReportCard(card(), storageFor(store), NOW)).not.toThrow();

    expect(
      store.values.get(namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY)),
    ).toBe(before);
    expect(readAchievements(store)).toEqual({
      version: 1,
      plays: {
        snake: 5,
        tetris: 4,
        '2048': 0,
        breakout: 0,
        minesweeper: 0,
        'zhen-sha': 0,
      },
      dailyDays: 2,
    });
    expect(readHistory(store)).toEqual([{ card: card(), at: NOW }]);
    // The read failure was transient: a later settlement still counts.
    recordReportCard(card(), storageFor(store), NOW + 1000);
    expect(readAchievements(store).plays.snake).toBe(6);
  });
});

describe('recordDaily achievement progress', () => {
  it('counts the first accepted day, and writes daily.history in its versioned shape', () => {
    const store = new MemoryStore();

    recordDaily(DATE, 'snake', card(), storageFor(store));

    expect(readAchievements(store).dailyDays).toBe(1);
    expect(rawPayload(store, DAILY_RECORD_STORAGE_KEY)).toEqual({
      version: DAILY_RECORD_VERSION,
      entries: [{ date: DATE, game: 'snake', card: card() }],
    });
  });

  it('keeps the day count at one when the same day is accepted again', () => {
    const store = new MemoryStore();
    const storage = storageFor(store);

    recordDaily(DATE, 'snake', card(), storage);
    recordDaily(DATE, 'snake', card({ primaryNumber: 99 }), storage);

    expect(readAchievements(store).dailyDays).toBe(1);
    expect(readDaily(store)).toEqual([
      { date: DATE, game: 'snake', card: card() },
    ]);
  });

  it('counts a second distinct day', () => {
    const store = new MemoryStore();
    const storage = storageFor(store);

    recordDaily(DATE, 'snake', card(), storage);
    recordDaily(NEXT_DATE, 'tetris', card({ gameId: 'tetris' }), storage);

    expect(readAchievements(store).dailyDays).toBe(2);
    expect(readDaily(store)).toHaveLength(2);
  });

  it('does not count an invalid date', () => {
    const store = new MemoryStore();
    const storage = storageFor(store);

    recordDaily('2026-02-30', 'snake', card(), storage);
    recordDaily('not-a-date', 'snake', card(), storage);

    expect(readAchievements(store).dailyDays).toBe(0);
    expect(readDaily(store)).toEqual([]);
  });

  it('does not count a game the daily rotation never offers', () => {
    const store = new MemoryStore();

    recordDaily(
      DATE,
      'blank' as unknown as DailyGameId,
      card({ gameId: 'blank' }),
      storageFor(store),
    );

    expect(readAchievements(store).dailyDays).toBe(0);
    expect(readDaily(store)).toEqual([]);
  });

  it('does not count an invalid card', () => {
    const store = new MemoryStore();

    recordDaily(
      DATE,
      'snake',
      { ...card(), primaryNumber: Number.NaN } as ReportCard,
      storageFor(store),
    );

    expect(readAchievements(store).dailyDays).toBe(0);
    expect(readDaily(store)).toEqual([]);
  });

  it('keeps the daily record when the achievement store rejects writes', () => {
    const store = new FailingKeyStore(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
    );
    const storage = storageFor(store);

    expect(() =>
      recordDaily(DATE, 'snake', card(), storage),
    ).not.toThrow();

    expect(readDaily(store)).toEqual([
      { date: DATE, game: 'snake', card: card() },
    ]);
    expect(readAchievements(store).dailyDays).toBe(0);
  });

  it('keeps the day count when the daily history store rejects writes', () => {
    const store = new FailingKeyStore(namespaced(DAILY_RECORD_STORAGE_KEY));
    const storage = storageFor(store);

    expect(() =>
      recordDaily(DATE, 'snake', card(), storage),
    ).not.toThrow();

    expect(readAchievements(store).dailyDays).toBe(1);
    expect(readDaily(store)).toEqual([]);
  });

  it('does not throw when every storage write fails', () => {
    const storage = storageFor(new ThrowingStore());

    expect(() => recordDaily(DATE, 'snake', card(), storage)).not.toThrow();
  });

  it('preserves stored progress when the achievement read fails', () => {
    const store = new FlakyAchievementReadStore(1);
    store.setItem(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
      JSON.stringify({
        version: 1,
        plays: { snake: 5, tetris: 4 },
        dailyDays: 4,
      }),
    );
    const before = store.values.get(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
    );

    expect(() =>
      recordDaily(DATE, 'snake', card(), storageFor(store)),
    ).not.toThrow();

    expect(
      store.values.get(namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY)),
    ).toBe(before);
    expect(readAchievements(store)).toEqual({
      version: 1,
      plays: {
        snake: 5,
        tetris: 4,
        '2048': 0,
        breakout: 0,
        minesweeper: 0,
        'zhen-sha': 0,
      },
      dailyDays: 4,
    });
    expect(readDaily(store)).toEqual([
      { date: DATE, game: 'snake', card: card() },
    ]);
  });

  it('keeps the play count when only the daily achievement read fails', () => {
    const store = new FlakyAchievementReadStore(2);
    store.setItem(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
      JSON.stringify({
        version: 1,
        plays: { snake: 5 },
        dailyDays: 2,
      }),
    );

    recordReportCard(card(), storageFor(store), NOW);
    recordDaily(DATE, 'snake', card(), storageFor(store));

    expect(readAchievements(store).plays.snake).toBe(6);
    expect(readAchievements(store).dailyDays).toBe(2);
    expect(readDaily(store)).toEqual([
      { date: DATE, game: 'snake', card: card() },
    ]);
  });

  it('keeps the daily count when only the play achievement read fails', () => {
    const store = new FlakyAchievementReadStore(1);
    store.setItem(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
      JSON.stringify({
        version: 1,
        plays: { snake: 5 },
        dailyDays: 2,
      }),
    );

    recordReportCard(card(), storageFor(store), NOW);
    recordDaily(DATE, 'snake', card(), storageFor(store));

    expect(readAchievements(store).plays.snake).toBe(5);
    expect(readAchievements(store).dailyDays).toBe(3);
    expect(readHistory(store)).toEqual([{ card: card(), at: NOW }]);
    expect(readDaily(store)).toEqual([
      { date: DATE, game: 'snake', card: card() },
    ]);
  });
});
