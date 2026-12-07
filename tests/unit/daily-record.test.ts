import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import { DAILY_GAME_IDS, type DailyGameId } from '../../src/share/daily';
import type { ReportCard } from '../../src/share/report-card';
import {
  DAILY_RECORD_LIMIT,
  DAILY_RECORD_STORAGE_KEY,
  DAILY_RECORD_VERSION,
  DailyRecords,
  createDailyRecords,
} from '../../src/share/daily-record';

const NAMESPACE = 'test:v1';
const KEY = `${NAMESPACE}:${DAILY_RECORD_STORAGE_KEY}`;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'daily-record.ts');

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

function card(overrides: Partial<ReportCard> = {}): ReportCard {
  return {
    gameId: 'minesweeper',
    gameTitle: '扫雷',
    result: 'ended',
    primaryNumber: 42,
    secondaryNumbers: [1, 2],
    timeLabel: '2026-12-07 10:00',
    accent: '#38bdf8',
    ...overrides,
  };
}

function createRecords(
  store: MemoryStore = new MemoryStore(),
): { store: MemoryStore; records: DailyRecords } {
  return {
    store,
    records: new DailyRecords(new StorageService(store, NAMESPACE)),
  };
}

/** Shift one `YYYY-MM-DD` key by whole UTC calendar days. */
function dateKeyPlusDays(date: string, offsetDays: number): string {
  const parts = date.split('-').map(Number);
  const ms =
    Date.UTC(parts[0] ?? 0, (parts[1] ?? 1) - 1, parts[2] ?? 1) +
    offsetDays * 86_400_000;
  const shifted = new Date(ms);
  const year = String(shifted.getUTCFullYear()).padStart(4, '0');
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function saveDays(records: DailyRecords, dates: readonly string[]): void {
  for (const date of dates) {
    expect(records.add(date, 'snake', card({ timeLabel: date }))).toBe(true);
  }
}

function seed(store: MemoryStore, payload: unknown): void {
  store.setItem(KEY, JSON.stringify(payload) ?? 'null');
}

function storedPayload(store: MemoryStore): unknown {
  return JSON.parse(store.getItem(KEY) ?? 'null');
}

describe('daily record storage contract', () => {
  it('writes the versioned payload under the namespaced key', () => {
    const { store, records } = createRecords();
    const first = card();

    expect(records.add('2026-12-07', 'minesweeper', first)).toBe(true);

    expect(DAILY_RECORD_VERSION).toBe(1);
    expect(DAILY_RECORD_STORAGE_KEY).toBe('daily.history');
    expect(storedPayload(store)).toEqual({
      version: 1,
      entries: [
        {
          date: '2026-12-07',
          game: 'minesweeper',
          card: {
            gameId: 'minesweeper',
            gameTitle: '扫雷',
            result: 'ended',
            primaryNumber: 42,
            secondaryNumbers: [1, 2],
            timeLabel: '2026-12-07 10:00',
            accent: '#38bdf8',
          },
        },
      ],
    });
  });

  it('ignores the second write for the same day and keeps the first card', () => {
    const { store, records } = createRecords();

    expect(
      records.add(
        '2026-12-07',
        'minesweeper',
        card({ primaryNumber: 1, timeLabel: 'first' }),
      ),
    ).toBe(true);
    expect(
      records.add(
        '2026-12-07',
        'minesweeper',
        card({ primaryNumber: 2, timeLabel: 'second' }),
      ),
    ).toBe(false);

    const entries = records.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card.primaryNumber).toBe(1);
    expect(entries[0]?.card.timeLabel).toBe('first');
    expect(records.find('2026-12-07')?.card.primaryNumber).toBe(1);
    expect(storedPayload(store)).toMatchObject({
      entries: [{ card: { primaryNumber: 1 } }],
    });
  });

  it('keeps the first card across instances reading the same store', () => {
    const store = new MemoryStore();
    const first = new DailyRecords(new StorageService(store, NAMESPACE));
    const second = new DailyRecords(new StorageService(store, NAMESPACE));

    expect(
      first.add('2026-12-07', 'minesweeper', card({ primaryNumber: 7 })),
    ).toBe(true);
    expect(
      second.add('2026-12-07', 'minesweeper', card({ primaryNumber: 8 })),
    ).toBe(false);
    expect(second.find('2026-12-07')?.card.primaryNumber).toBe(7);
  });

  it('writes separate days and lists them newest first', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-12-07', '2026-12-08']);

    expect(records.list().map((entry) => entry.date)).toEqual([
      '2026-12-08',
      '2026-12-07',
    ]);
  });

  it('accepts every game id the daily rotation can select', () => {
    const { records } = createRecords();

    DAILY_GAME_IDS.forEach((game, index) => {
      expect(
        records.add(
          dateKeyPlusDays('2026-01-01', index),
          game,
          card({ gameId: game }),
        ),
      ).toBe(true);
    });

    expect(records.list()).toHaveLength(DAILY_GAME_IDS.length);
    expect(records.list().map((entry) => entry.game).sort()).toEqual(
      [...DAILY_GAME_IDS].sort(),
    );
  });

  it('ignores an invalid date, an unknown game or an unusable card', () => {
    const { store, records } = createRecords();
    const unknownGame = 'unknown-game' as unknown as DailyGameId;

    expect(records.add('2026-02-30', 'snake', card())).toBe(false);
    expect(records.add('2026-12-7', 'snake', card())).toBe(false);
    expect(records.add('2026-12-07', unknownGame, card())).toBe(false);
    expect(
      records.add('2026-12-07', 'snake', card({ accent: 'not-a-colour' })),
    ).toBe(false);

    expect(records.list()).toEqual([]);
    expect(store.getItem(KEY)).toBeNull();
  });

  it('keeps at most 180 days and drops the oldest when a new day arrives', () => {
    const { records } = createRecords();
    const oldest = '2026-01-01';

    for (let offset = 0; offset <= DAILY_RECORD_LIMIT; offset += 1) {
      expect(
        records.add(
          dateKeyPlusDays(oldest, offset),
          'snake',
          card({ timeLabel: dateKeyPlusDays(oldest, offset) }),
        ),
      ).toBe(true);
    }

    const entries = records.list();
    expect(DAILY_RECORD_LIMIT).toBe(180);
    expect(entries).toHaveLength(DAILY_RECORD_LIMIT);
    expect(entries.some((entry) => entry.date === oldest)).toBe(false);
    expect(entries[0]?.date).toBe(
      dateKeyPlusDays(oldest, DAILY_RECORD_LIMIT),
    );
    expect(entries.at(-1)?.date).toBe(dateKeyPlusDays(oldest, 1));
  });

  it('trims an over-long payload on read instead of trusting it', () => {
    const { store, records } = createRecords();
    const entries = Array.from({ length: DAILY_RECORD_LIMIT + 5 }, (_, index) => ({
      date: dateKeyPlusDays('2025-01-01', index),
      game: 'snake',
      card: card({ timeLabel: dateKeyPlusDays('2025-01-01', index) }),
    }));
    seed(store, { version: DAILY_RECORD_VERSION, entries });

    const listed = records.list();
    expect(listed).toHaveLength(DAILY_RECORD_LIMIT);
    expect(listed[0]?.date).toBe(
      dateKeyPlusDays('2025-01-01', DAILY_RECORD_LIMIT + 4),
    );
    expect(listed.at(-1)?.date).toBe(
      dateKeyPlusDays('2025-01-01', 5),
    );
  });

  it('keeps the first entry when a hand-edited payload repeats a date', () => {
    const { store, records } = createRecords();
    seed(store, {
      version: DAILY_RECORD_VERSION,
      entries: [
        { date: '2026-12-07', game: 'snake', card: card({ primaryNumber: 1 }) },
        { date: '2026-12-07', game: 'tetris', card: card({ primaryNumber: 2 }) },
      ],
    });

    const entries = records.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.game).toBe('snake');
    expect(entries[0]?.card.primaryNumber).toBe(1);
  });
});

describe('daily record fallbacks', () => {
  it('returns an empty list and a zero streak for a missing key', () => {
    const { records } = createRecords();

    expect(records.list()).toEqual([]);
    expect(records.find('2026-12-07')).toBeNull();
    expect(records.streak('2026-12-07')).toBe(0);
  });

  it('treats corrupt JSON as an empty list and removes the key', () => {
    const { store, records } = createRecords();
    store.setItem(KEY, 'not-json');

    expect(records.list()).toEqual([]);
    expect(store.getItem(KEY)).toBeNull();
  });

  it('treats a stored empty string as corrupt, not absent', () => {
    const { store, records } = createRecords();
    store.setItem(KEY, '');

    expect(records.list()).toEqual([]);
    expect(store.getItem(KEY)).toBeNull();
  });

  it('treats an unsupported version as an empty list and removes the key', () => {
    const { store, records } = createRecords();
    seed(store, {
      version: DAILY_RECORD_VERSION + 1,
      entries: [
        { date: '2026-12-07', game: 'snake', card: card() },
      ],
    });

    expect(records.list()).toEqual([]);
    expect(store.getItem(KEY)).toBeNull();
  });

  it('treats a non-array entries field as an empty list and removes the key', () => {
    const { store, records } = createRecords();
    seed(store, { version: DAILY_RECORD_VERSION, entries: {} });

    expect(records.list()).toEqual([]);
    expect(store.getItem(KEY)).toBeNull();
  });

  it.each([
    ['a non-object entry', [null]],
    [
      'an invalid calendar date',
      [{ date: '2026-02-30', game: 'snake', card: card() }],
    ],
    [
      'an unknown game id',
      [{ date: '2026-12-07', game: 'poker', card: card() }],
    ],
    ['a missing card', [{ date: '2026-12-07', game: 'snake' }]],
    [
      'a malformed card',
      [{ date: '2026-12-07', game: 'snake', card: {} }],
    ],
    [
      'a card with too many supporting numbers',
      [
        {
          date: '2026-12-07',
          game: 'snake',
          card: card({ secondaryNumbers: [1, 2, 3, 4] }),
        },
      ],
    ],
  ])('falls back on %s and removes the key', (label, entries) => {
    const { store, records } = createRecords();
    seed(store, { version: DAILY_RECORD_VERSION, entries });

    expect(records.list()).toEqual([]);
    expect(store.getItem(KEY), label).toBeNull();
  });

  it('stays silent when storage is missing', () => {
    const records = new DailyRecords(new StorageService(null));

    expect(records.add('2026-12-07', 'snake', card())).toBe(true);
    expect(records.list()).toEqual([]);
    expect(records.find('2026-12-07')).toBeNull();
    expect(records.streak('2026-12-07')).toBe(0);
    expect(() => records.clear()).not.toThrow();
  });

  it('stays silent when storage throws', () => {
    const records = new DailyRecords(new StorageService(new ThrowingStore()));

    expect(() =>
      records.add('2026-12-07', 'snake', card()),
    ).not.toThrow();
    expect(records.list()).toEqual([]);
    expect(records.find('2026-12-07')).toBeNull();
    expect(records.streak('2026-12-07')).toBe(0);
    expect(() => records.clear()).not.toThrow();
  });

  it('creates a default instance without a usable page storage', () => {
    const records = createDailyRecords();

    expect(records.list()).toEqual([]);
    expect(records.streak('2026-12-07')).toBe(0);
  });
});

describe('daily record streak', () => {
  it('counts from today when today has a record', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-05-12', '2026-05-13', '2026-05-14']);

    expect(records.streak('2026-05-14')).toBe(3);
  });

  it('counts from yesterday when today has no record yet', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-05-12', '2026-05-13']);

    expect(records.streak('2026-05-14')).toBe(2);
  });

  it('returns zero when today and yesterday both have no record', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-05-10', '2026-05-11']);

    expect(records.streak('2026-05-13')).toBe(0);
  });

  it('stops counting at a missing day', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-05-10', '2026-05-12', '2026-05-13']);

    expect(records.streak('2026-05-13')).toBe(2);
  });

  it('counts a single isolated today record as one', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-05-10', '2026-05-13']);

    expect(records.streak('2026-05-13')).toBe(1);
  });

  it('does not count a run that only exists in the future', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-06-02', '2026-06-03']);

    expect(records.streak('2026-06-01')).toBe(0);
  });

  it('ignores future records while counting the current run', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-05-31', '2026-06-03']);

    expect(records.streak('2026-06-01')).toBe(1);
  });

  it('counts across a month boundary', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-01-30', '2026-01-31', '2026-02-01']);

    expect(records.streak('2026-02-01')).toBe(3);
  });

  it('counts across the spring daylight-saving change', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-03-07', '2026-03-08', '2026-03-09']);

    expect(records.streak('2026-03-09')).toBe(3);
  });

  it('counts across the autumn daylight-saving change', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-10-31', '2026-11-01', '2026-11-02']);

    expect(records.streak('2026-11-02')).toBe(3);
  });

  it('returns zero for an invalid today value', () => {
    const { records } = createRecords();
    saveDays(records, ['2026-05-12', '2026-05-13']);

    expect(records.streak('2026-02-30')).toBe(0);
    expect(records.streak('')).toBe(0);
  });
});

describe('daily record clear', () => {
  it('removes only daily.history and leaves every other key untouched', () => {
    const { store, records } = createRecords();
    const otherKeys = [
      `${NAMESPACE}:report.history`,
      `${NAMESPACE}:settings.sound`,
      ...DAILY_GAME_IDS.map((game) => `${NAMESPACE}:${game}.best`),
    ];
    store.setItem(otherKeys[0] ?? '', '{"version":1,"entries":[]}');
    store.setItem(otherKeys[1] ?? '', 'false');
    otherKeys.slice(2).forEach((key, index) => {
      store.setItem(key, String(index + 1));
    });
    saveDays(records, ['2026-12-06', '2026-12-07']);
    expect(store.getItem(KEY)).not.toBeNull();

    const before = new Map(store.values);
    records.clear();

    expect(store.getItem(KEY)).toBeNull();
    for (const [key, value] of before) {
      if (key === KEY) {
        continue;
      }
      expect(store.getItem(key), key).toBe(value);
    }
    expect(store.values.size).toBe(before.size - 1);
  });
});

describe('daily-record source guard', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const importLines = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('import '));
  const valueImports = importLines
    .filter((line) => !line.startsWith('import type '))
    .map((line) => /from\s+'([^']+)'/.exec(line)?.[1]);
  const typeImports = importLines
    .filter((line) => line.startsWith('import type '))
    .map((line) => /from\s+'([^']+)'/.exec(line)?.[1]);

  it('never reads a clock, the page, storage or the network itself', () => {
    for (const token of [
      'Date.now',
      'Math.random',
      'document',
      'window',
      'localStorage',
      'sessionStorage',
      'fetch',
      'XMLHttpRequest',
    ]) {
      expect(code, `must not contain ${token}`).not.toContain(token);
    }
  });

  it('keeps core/storage as its only runtime import', () => {
    expect(valueImports).toEqual(['../core/storage']);
    expect(typeImports).toEqual(['./daily', './report-card']);
  });
});
