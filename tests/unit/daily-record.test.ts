import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import { runtimeImportsFrom } from './import-helpers';
import { DAILY_GAME_IDS, type DailyGameId } from '../../src/share/daily';
import {
  REPORT_CARD_KNOWN_GAME_IDS,
  REPORT_CARD_UNKNOWN_GAME_ID,
  type ReportCard,
} from '../../src/share/report-card';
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

/**
 * Shift one `YYYY-MM-DD` key by whole UTC calendar days.
 *
 * `Date.UTC` maps years 0000-0099 to 1900-1999, so a low year is shifted by 400
 * years first and the same 400-year cycle is taken off the result again; this
 * keeps the helper usable for the low-year cases instead of silently producing a
 * 20th-century key.
 */
function dateKeyPlusDays(date: string, offsetDays: number): string {
  const parts = date.split('-').map(Number);
  const yearNumber = parts[0] ?? 0;
  const utcYear = yearNumber < 100 ? yearNumber + 400 : yearNumber;
  const ms =
    Date.UTC(utcYear, (parts[1] ?? 1) - 1, parts[2] ?? 1) +
    offsetDays * 86_400_000;
  const shifted = new Date(ms);
  const year = String(
    shifted.getUTCFullYear() - (yearNumber < 100 ? 400 : 0),
  ).padStart(4, '0');
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Known spring and autumn DST transition days per zone. The streak cases run
 * under each zone so a local-midnight implementation cannot hide behind the UTC
 * default of the CI container. Besides negative and positive offsets, London
 * flips between UTC+0 and UTC+1: its adjacent local midnights can land on the
 * same or on non-adjacent UTC days, so a self-consistent local parse counts the
 * wrong streak even when its own probe accepts every date.
 */
const DST_TRANSITIONS = [
  { zone: 'America/New_York', dates: ['2026-03-08', '2026-11-01'] },
  { zone: 'Europe/Berlin', dates: ['2026-03-29', '2026-10-25'] },
  { zone: 'Europe/London', dates: ['2026-03-29', '2026-10-25'] },
] as const;

/**
 * Run `run` with a fixed IANA timezone, restoring the previous one afterwards.
 * `process.env.TZ` is read by Node's Date implementation at call time, so this
 * changes the current process without spawning a child. This is POSIX-only,
 * which is fine for the Linux CI; elsewhere the offset guard fails loudly
 * instead of silently passing.
 */
function withTimeZone<T>(zone: string, run: () => T): T {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = previous;
    }
  }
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
    // A different game on the same date must still be ignored: the record is
    // unique per date, not per (date, game).
    expect(
      records.add(
        '2026-12-07',
        'tetris',
        card({ gameId: 'tetris', primaryNumber: 2, timeLabel: 'second' }),
      ),
    ).toBe(false);

    const entries = records.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.game).toBe('minesweeper');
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

  it('accepts every game id a report card can carry', () => {
    const { records } = createRecords();
    // Every real id must be accepted. The module reads the shared report-card
    // predicates (pinned by the source-guard check below) instead of keeping a
    // local id copy that could drift.
    const cardGameIds: readonly ReportCard['gameId'][] = [
      ...REPORT_CARD_KNOWN_GAME_IDS,
      REPORT_CARD_UNKNOWN_GAME_ID,
    ];

    cardGameIds.forEach((gameId, index) => {
      expect(
        records.add(
          dateKeyPlusDays('2026-01-01', index),
          'snake',
          card({ gameId }),
        ),
        gameId,
      ).toBe(true);
    });

    expect(records.list()).toHaveLength(cardGameIds.length);
    expect(records.list().map((entry) => entry.card.gameId).sort()).toEqual(
      [...cardGameIds].sort(),
    );
  });

  it('rejects a card whose game id is not in the report-card contract', () => {
    const { store, records } = createRecords();
    const forged = { ...card(), gameId: 'poker' } as unknown as ReportCard;

    expect(records.add('2026-12-07', 'snake', forged)).toBe(false);
    expect(records.list()).toEqual([]);
    expect(store.getItem(KEY)).toBeNull();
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

describe('daily record low-year date keys', () => {
  it('accepts the real 0000-02-29 leap day', () => {
    const { store, records } = createRecords();

    expect(
      records.add('0000-02-29', 'snake', card({ timeLabel: '0000-02-29' })),
    ).toBe(true);
    expect(records.find('0000-02-29')?.date).toBe('0000-02-29');
    expect(storedPayload(store)).toMatchObject({
      entries: [{ date: '0000-02-29' }],
    });
  });

  it('rejects low-year dates that do not exist', () => {
    const { records } = createRecords();

    // 0000 is a leap year, 0099 is not, and 0000-02-30 never exists.
    expect(records.add('0000-02-30', 'snake', card())).toBe(false);
    expect(records.add('0099-02-29', 'snake', card())).toBe(false);
    expect(records.list()).toEqual([]);
    expect(records.streak('0099-02-29')).toBe(0);
  });

  it('counts a streak across the 0099 -> 0100 boundary', () => {
    const { records } = createRecords();
    const next = dateKeyPlusDays('0099-12-31', 1);

    expect(next).toBe('0100-01-01');
    expect(
      records.add('0099-12-31', 'snake', card({ timeLabel: '0099-12-31' })),
    ).toBe(true);
    expect(records.add(next, 'snake', card({ timeLabel: next }))).toBe(true);

    // The two dates are adjacent days: the 0000-0099 +400 correction and the
    // -146097 day shift must both be present for this to be 2.
    expect(records.streak(next)).toBe(2);
    expect(records.list().map((entry) => entry.date)).toEqual([
      '0100-01-01',
      '0099-12-31',
    ]);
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
      'a card with an unknown game id',
      [
        {
          date: '2026-12-07',
          game: 'snake',
          card: { ...card(), gameId: 'poker' },
        },
      ],
    ],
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

  it('counts the streak across both daylight-saving changes in every zone', () => {
    for (const { zone, dates } of DST_TRANSITIONS) {
      withTimeZone(zone, () => {
        for (const date of dates) {
          const year = Number(date.slice(0, 4));
          const month = Number(date.slice(5, 7));
          const day = Number(date.slice(8, 10));
          // Guard: if the process TZ did not switch (e.g. it fell back to
          // UTC), these offsets would be equal and a local-midnight
          // implementation could pass without ever being tested.
          expect(
            new Date(year, month - 1, day).getTimezoneOffset(),
            `${zone} ${date} offset`,
          ).not.toBe(
            new Date(year, month - 1, day + 1).getTimezoneOffset(),
          );

          const { records } = createRecords();
          const previous = dateKeyPlusDays(date, -1);
          const next = dateKeyPlusDays(date, 1);
          saveDays(records, [previous, date, next]);

          expect(records.streak(next), `${zone} ${date} streak`).toBe(3);
        }
      });
    }
  });

  it('restores the previous timezone when the body throws', () => {
    const before = process.env.TZ;

    expect(() =>
      withTimeZone('America/New_York', () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(process.env.TZ).toBe(before);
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

/** Source with comments removed, so prose cannot satisfy a guard check. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

const DAILY_RECORD_DATE_KEY_DUPLICATE_TOKENS = [
  'DATE_KEY_PATTERN',
  'GREGORIAN_400_YEAR_DAYS',
  'MS_PER_DAY',
  'parseDayNumber',
  '146_097',
  '146097',
  'Date.UTC',
  '\\d{4}',
] as const;

/**
 * Date-key reuse issues for a daily-record module source; an empty list means
 * the source imports and calls the shared parser without keeping a second copy.
 */
function dailyRecordDateKeyGuardIssues(source: string): string[] {
  const code = stripComments(source);
  const issues: string[] = [];
  if (!runtimeImportsFrom(source, './date-key').includes('parseDateKey')) {
    issues.push('must import parseDateKey from ./date-key');
  }
  if (!/\bparseDateKey\s*\(/.test(code)) {
    issues.push('must call parseDateKey()');
  }
  if (/\b(?:function|const|let|var)\s+parseDateKey\b/.test(code)) {
    issues.push('must not define a local parseDateKey');
  }
  for (const token of DAILY_RECORD_DATE_KEY_DUPLICATE_TOKENS) {
    if (code.includes(token)) {
      issues.push(`must not duplicate ${token}`);
    }
  }
  return issues;
}

describe('daily-record source guard', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = stripComments(source);
  const importMatches = [
    ...source.matchAll(/^\s*import\s+(type\s+)?[\s\S]*?from\s+'([^']+)';/gm),
  ];
  const valueImports = importMatches
    .filter((match) => match[1] === undefined)
    .map((match) => match[2]);
  const typeImports = importMatches
    .filter((match) => match[1] !== undefined)
    .map((match) => match[2]);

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

  it('keeps only shared storage, validation, date-key, contract and envelope helpers as runtime imports', () => {
    // core/storage, core/validation, ./date-key, ./report-card and
    // ./stored-entries are the only runtime dependencies, while the daily type
    // is imported with `import type` and erased from the build.
    expect(valueImports).toEqual([
      '../core/storage',
      '../core/validation',
      './date-key',
      './report-card',
      './stored-entries',
    ]);
    expect(typeImports).toEqual(['./daily']);
  });

  it('reuses the shared stored-envelope decode, sort and dedup helpers', () => {
    expect(code).toMatch(/import\s*\{[\s\S]*?decodeStoredEntries[\s\S]*?\}\s*from\s*'\.\/stored-entries';/);
    expect(code).toContain('decodeStoredEntries(');
    expect(code).toContain('uniqueBy(');
    expect(code).toContain('encodeStoredEnvelope(DAILY_RECORD_VERSION, entries)');
    expect(code).not.toMatch(
      /\bfunction\s+(?:isPlainObject|isFiniteNonNegative|hasDenseNumbers|sortNewestFirst)\b/,
    );
  });

  it('reuses the shared date-key parser instead of duplicating it', () => {
    expect(dailyRecordDateKeyGuardIssues(source)).toEqual([]);
  });

  it.each([
    {
      name: 'accepts a multi-symbol import from ./date-key',
      candidate: [
        "import { isCalendarDateKey, parseDateKey } from './date-key';",
        "export const date = parseDateKey('2026-12-07');",
      ].join('\n'),
      expected: [],
    },
    {
      name: 'fails when parseDateKey is not imported from ./date-key',
      candidate: [
        "import { isCalendarDateKey } from './date-key';",
        "export const date = parseDateKey('2026-12-07');",
      ].join('\n'),
      expected: ['must import parseDateKey from ./date-key'],
    },
    {
      name: 'fails when parseDateKey is imported but never called',
      candidate: [
        "import { parseDateKey } from './date-key';",
        "export const date = '2026-12-07';",
      ].join('\n'),
      expected: ['must call parseDateKey()'],
    },
  ])('$name', ({ candidate, expected }) => {
    expect(dailyRecordDateKeyGuardIssues(candidate)).toEqual(expected);
  });

  it('uses the shared daily and report-card game id guards instead of local copies', () => {
    expect(code).toMatch(/from\s+'\.\/report-card';/);
    expect(code).toContain('isReportSummaryGameId(');
    expect(code).toContain('isReportCardKnownGameId(');
    expect(code).not.toMatch(/\bfunction\s+isDailyGameIdValue\b/);
    expect(code).not.toContain('DAILY_GAME_IDS');
    expect(code).not.toContain('REPORT_CARD_GAME_IDS');
  });
});
