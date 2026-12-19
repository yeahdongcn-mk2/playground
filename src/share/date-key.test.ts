import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../core/storage';
import { DAILY_GAME_IDS, dailyGameId, isDailyError } from './daily';
import { DailyRecords } from './daily-record';
import type { ReportCard } from './report-card';
import { isCalendarDateKey, parseDateKey } from './date-key';

interface ValidDayRow {
  readonly date: string;
  readonly dayNumber: number;
  readonly gameId: (typeof DAILY_GAME_IDS)[number];
}

/**
 * Valid keys with pinned day numbers and the game each date rotates to.
 *
 * The low-year rows pin the +400-year shift and the -146097-day correction:
 * dropping either half changes the day number, and the rotation check below
 * confirms the result agrees with the existing daily-round contract.
 */
const VALID_DAYS: readonly ValidDayRow[] = [
  { date: '0000-01-01', dayNumber: -719_528, gameId: 'minesweeper' },
  { date: '0000-02-29', dayNumber: -719_469, gameId: 'breakout' },
  { date: '0050-06-15', dayNumber: -701_100, gameId: 'snake' },
  { date: '0099-12-31', dayNumber: -683_004, gameId: 'snake' },
  { date: '0100-01-01', dayNumber: -683_003, gameId: 'tetris' },
  { date: '1969-12-31', dayNumber: -1, gameId: 'zhen-sha' },
  { date: '1970-01-01', dayNumber: 0, gameId: 'snake' },
  { date: '2000-01-01', dayNumber: 10_957, gameId: 'tetris' },
  { date: '2024-02-28', dayNumber: 19_781, gameId: 'zhen-sha' },
  { date: '2024-02-29', dayNumber: 19_782, gameId: 'snake' },
  { date: '2024-03-01', dayNumber: 19_783, gameId: 'tetris' },
  { date: '2026-12-07', dayNumber: 20_794, gameId: 'minesweeper' },
  { date: '2026-12-19', dayNumber: 20_806, gameId: 'minesweeper' },
  { date: '9999-12-31', dayNumber: 2_932_896, gameId: 'snake' },
];

/** Inputs that must never be accepted as a date key. */
const INVALID_VALUES: readonly unknown[] = [
  null,
  undefined,
  20261219,
  true,
  {},
  [],
  new Date(0),
  new String('2026-12-19'),
  '',
  '2026-1-1',
  '2026-12-7',
  '2026-2-3',
  '2026-02-30',
  '2026-02-29',
  '2025-02-29',
  '2026-13-01',
  '2026-00-10',
  '2026-12-00',
  '0000-02-30',
  '0099-02-29',
  '2026/12/19',
  ' 2026-12-19',
  '2026-12-19 ',
  '2026-12-19T00:00:00Z',
  '20261219',
  'not-a-date',
];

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

function card(date: string): ReportCard {
  return {
    gameId: 'snake',
    gameTitle: '贪吃蛇',
    result: 'ended',
    primaryNumber: 10,
    secondaryNumbers: [],
    timeLabel: date,
    accent: '#38bdf8',
  };
}

function expectParsed(value: unknown): NonNullable<ReturnType<typeof parseDateKey>> {
  const parsed = parseDateKey(value);
  if (parsed === null) {
    throw new Error(`expected ${String(value)} to parse`);
  }
  return parsed;
}

describe('date-key contract', () => {
  it.each(VALID_DAYS)(
    'parses $date with day number $dayNumber',
    ({ date, dayNumber, gameId }) => {
      expect(isCalendarDateKey(date)).toBe(true);
      expect(parseDateKey(date)).toEqual({ date, dayNumber });
      expect(gameId).toBe(
        DAILY_GAME_IDS[
          ((dayNumber % DAILY_GAME_IDS.length) + DAILY_GAME_IDS.length) %
            DAILY_GAME_IDS.length
        ],
      );
    },
  );

  it('agrees with the existing daily-round rotation and game ids', () => {
    for (const { date, dayNumber, gameId } of VALID_DAYS) {
      const existing = dailyGameId(date);
      expect(isDailyError(existing), date).toBe(false);
      expect(existing, date).toBe(gameId);

      const index =
        ((dayNumber % DAILY_GAME_IDS.length) + DAILY_GAME_IDS.length) %
        DAILY_GAME_IDS.length;
      expect(DAILY_GAME_IDS[index], date).toBe(existing);
    }
  });

  it('subtracts one 400-year cycle exactly for low years', () => {
    const low = expectParsed('0000-01-01').dayNumber;
    const shifted = expectParsed('0400-01-01').dayNumber;
    expect(shifted - low).toBe(146_097);

    const lowEnd = expectParsed('0099-12-31').dayNumber;
    const shiftedEnd = expectParsed('0499-12-31').dayNumber;
    expect(shiftedEnd - lowEnd).toBe(146_097);
  });

  it('keeps consecutive dates adjacent across the low-year boundary', () => {
    const pairs: readonly (readonly [string, string])[] = [
      ['0099-12-31', '0100-01-01'],
      ['2024-02-28', '2024-02-29'],
      ['2024-02-29', '2024-03-01'],
    ];

    for (const [before, after] of pairs) {
      expect(
        expectParsed(after).dayNumber - expectParsed(before).dayNumber,
        `${before} -> ${after}`,
      ).toBe(1);
    }
  });

  it('agrees with daily-record streak adjacency on valid keys', () => {
    const store = new MemoryStore();
    const records = new DailyRecords(new StorageService(store, 'test:v1'));

    const days = ['0099-12-31', '0100-01-01'];
    for (const date of days) {
      expect(records.add(date, 'snake', card(date)), date).toBe(true);
    }
    expect(records.streak(days[1] ?? '')).toBe(2);
    expect(
      expectParsed('0100-01-01').dayNumber -
        expectParsed('0099-12-31').dayNumber,
    ).toBe(1);
  });

  it('rejects non-strings, malformed keys and normalising dates', () => {
    for (const value of INVALID_VALUES) {
      expect(isCalendarDateKey(value), String(value)).toBe(false);
      expect(parseDateKey(value), String(value)).toBeNull();
    }
  });

  it('rejects every invalid key daily-round and daily-record reject', () => {
    const store = new MemoryStore();
    const records = new DailyRecords(new StorageService(store, 'test:v1'));

    for (const value of INVALID_VALUES) {
      if (typeof value !== 'string') {
        continue;
      }
      expect(isCalendarDateKey(value), value).toBe(false);
      expect(isDailyError(dailyGameId(value)), value).toBe(true);
      expect(records.add(value, 'snake', card(value)), value).toBe(false);
    }
  });
});
