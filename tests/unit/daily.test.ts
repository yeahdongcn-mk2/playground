import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ChallengeStartConfig } from '../../src/share/challenge-link';
import { runtimeImportsFrom } from './import-helpers';
import {
  DAILY_EPOCH_DATE_KEY,
  DAILY_GAME_IDS,
  DAILY_GAME_MISMATCH,
  DAILY_INVALID_DATE,
  DAILY_ROTATION_DAYS,
  DAILY_START_CONFIG,
  DAILY_UNKNOWN_GAME,
  dailyGameId,
  dailyPlanFor,
  dailySeed,
  formatDailyDateKey,
  isDailyError,
  type DailyGameId,
  type DailyPlan,
} from '../../src/share/daily';
import { REPORT_SUMMARY_GAME_IDS } from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAILY_SOURCE = join(ROOT, 'src', 'share', 'daily.ts');

/** The six daily games written out explicitly, independent of the module. */
const GAME_ORDER: readonly DailyGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];

interface DailyRow {
  readonly date: string;
  readonly gameId: DailyGameId;
  readonly seed: number;
}

/**
 * Twelve hand-written days from 2026-12-07. The game and seed columns were
 * derived once from the documented epoch and are pinned here, so changing the
 * rotation, the day arithmetic or the seed mix turns this table red.
 */
const TWELVE_DAYS: readonly DailyRow[] = [
  { date: '2026-12-07', gameId: 'minesweeper', seed: 3235330369 },
  { date: '2026-12-08', gameId: 'zhen-sha', seed: 2562317378 },
  { date: '2026-12-09', gameId: 'snake', seed: 2442308431 },
  { date: '2026-12-10', gameId: 'tetris', seed: 725132980 },
  { date: '2026-12-11', gameId: '2048', seed: 2840208695 },
  { date: '2026-12-12', gameId: 'breakout', seed: 303542199 },
  { date: '2026-12-13', gameId: 'minesweeper', seed: 746637629 },
  { date: '2026-12-14', gameId: 'zhen-sha', seed: 101027593 },
  { date: '2026-12-15', gameId: 'snake', seed: 3436942651 },
  { date: '2026-12-16', gameId: 'tetris', seed: 2735145142 },
  { date: '2026-12-17', gameId: '2048', seed: 217675213 },
  { date: '2026-12-18', gameId: 'breakout', seed: 1324335518 },
];

const INVALID_DATES: readonly unknown[] = [
  '',
  '2026-2-3',
  '2026-13-01',
  '2026-02-30',
  '2026-00-10',
  '2026-12-00',
  '2026-12-7',
  '2026/12/07',
  ' 2026-12-07',
  '2026-12-07 ',
  'not-a-date',
  '0000-02-30',
  '0099-02-29',
  '0099-13-01',
];

/**
 * Date keys whose year is below 100. `Date.UTC` maps 0000-0099 to 1900-1999,
 * so `parseDateKey` shifts such a year by 400 and subtracts one 146097-day
 * Gregorian cycle from the result. These rows pin the shifted day number: the
 * game id catches any day shift that is not a multiple of 6, the seed catches
 * any off-by-one day, and removing either half of the correction turns every
 * row red. The 0000-02-29 row also pins the leap-preserving property of the
 * +400 shift: 0000 is a leap year, while 0099-02-29 is not.
 */
const LOW_YEARS: readonly DailyRow[] = [
  { date: '0000-01-01', gameId: 'minesweeper', seed: 4181952216 },
  { date: '0000-02-29', gameId: 'breakout', seed: 731942177 },
  { date: '0050-06-15', gameId: 'snake', seed: 3896267579 },
  { date: '0099-12-31', gameId: 'snake', seed: 3198022771 },
];

/**
 * Known spring and fall DST transition days for each zone. The test switches
 * the process timezone to that zone and checks the day before and after each
 * transition, so a local-midnight implementation cannot hide behind the UTC
 * default of the CI container.
 */
const DST_TRANSITIONS = [
  { zone: 'America/New_York', dates: ['2026-03-08', '2026-11-01'] },
  { zone: 'Europe/Berlin', dates: ['2026-03-29', '2026-10-25'] },
] as const;

function asDateKey(value: unknown): string {
  return value as string;
}

/** Add whole calendar days to a date key without asking the module under test. */
function addDays(dateKey: string, days: number): string {
  const year = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(5, 7));
  const day = Number(dateKey.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

/**
 * Run `run` with a fixed IANA timezone, restoring the previous one afterwards.
 * `process.env.TZ` is read by Node's Date implementation at call time, so it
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

/** Rotation distance from `from` to `to`, in 0..5 steps. */
function rotationStep(from: string, to: string): number {
  return (
    (GAME_ORDER.indexOf(expectGameId(to)) -
      GAME_ORDER.indexOf(expectGameId(from)) +
      DAILY_ROTATION_DAYS) %
    DAILY_ROTATION_DAYS
  );
}

function expectGameId(date: string): DailyGameId {
  const gameId = dailyGameId(date);
  if (isDailyError(gameId)) {
    throw new Error(`expected a game id for ${date}, got ${gameId.code}`);
  }
  return gameId;
}

function expectSeed(date: string, gameId: DailyGameId): number {
  const seed = dailySeed(date, gameId);
  if (isDailyError(seed)) {
    throw new Error(`expected a seed for ${date}/${gameId}, got ${seed.code}`);
  }
  return seed;
}

function expectPlan(date: string, expectedGameId?: DailyGameId): DailyPlan {
  const plan = dailyPlanFor(date, expectedGameId);
  if (isDailyError(plan)) {
    throw new Error(`expected a plan for ${date}, got ${plan.code}`);
  }
  return plan;
}

function expectDateKey(date: Date): string {
  const key = formatDailyDateKey(date);
  if (isDailyError(key)) {
    throw new Error(`expected a date key, got ${key.code}`);
  }
  return key;
}

describe('daily rotation contract', () => {
  it('reuses the report-summary order for the six-day rotation', () => {
    expect([...DAILY_GAME_IDS]).toEqual([...GAME_ORDER]);
    expect([...DAILY_GAME_IDS]).toEqual([...REPORT_SUMMARY_GAME_IDS]);
    expect(DAILY_ROTATION_DAYS).toBe(6);
  });

  it('starts 2026-12-07 on minesweeper', () => {
    expect(expectGameId('2026-12-07')).toBe('minesweeper');
  });

  it('hits each of the six games exactly once over six consecutive days', () => {
    const gameIds = Array.from({ length: 6 }, (_unused, offset) =>
      expectGameId(addDays('2026-12-07', offset)),
    );

    expect(gameIds).toEqual([
      'minesweeper',
      'zhen-sha',
      'snake',
      'tetris',
      '2048',
      'breakout',
    ]);
    expect(new Set(gameIds).size).toBe(6);
  });

  it('returns to the first game on the seventh day', () => {
    for (let offset = 0; offset < 6; offset += 1) {
      const first = addDays('2026-12-07', offset);
      const seventh = addDays(first, 6);
      expect(expectGameId(seventh), `${first} -> ${seventh}`).toBe(
        expectGameId(first),
      );
    }
  });

  it.each(TWELVE_DAYS)('maps $date to $gameId', ({ date, gameId }) => {
    expect(expectGameId(date)).toBe(gameId);
    expect(expectPlan(date).gameId).toBe(gameId);
  });

  it('anchors the rotation at 1970-01-01 (snake) and the next day (tetris)', () => {
    expect(DAILY_EPOCH_DATE_KEY).toBe('1970-01-01');
    expect(expectGameId(DAILY_EPOCH_DATE_KEY)).toBe('snake');
    expect(expectGameId('1970-01-02')).toBe('tetris');
    expect(expectSeed('1970-01-01', 'snake')).toBe(0);
  });

  it('keeps a defined rotation before the epoch', () => {
    expect(expectGameId('1969-12-31')).toBe('zhen-sha');
    expect(expectGameId('1969-12-30')).toBe('minesweeper');
  });
});

describe('daily low-year date keys', () => {
  it.each(LOW_YEARS)(
    'parses $date with a year below 0100',
    ({ date, gameId, seed }) => {
      expect(expectGameId(date)).toBe(gameId);
      expect(expectSeed(date, gameId)).toBe(seed);
      expect(expectPlan(date).gameId).toBe(gameId);
      expect(expectPlan(date).seed).toBe(seed);
    },
  );

  it('round-trips a formatted year below 100 back into the parser', () => {
    const key = expectDateKey(new Date('0099-12-31T12:00:00'));

    expect(key).toBe('0099-12-31');
    expect(expectGameId(key)).toBe('snake');
    expect(expectSeed(key, 'snake')).toBe(3198022771);
  });

  it('adds exactly three rotation steps across one 400-year cycle', () => {
    // 400 Gregorian years are 146097 days and 146097 % 6 === 3, so the same
    // calendar day one cycle later lands three games ahead. The 0000/0099
    // pairs exercise the low-year correction from their own side; 0999/1399
    // are both >= 100 and serve as the ordinary-century control.
    expect(rotationStep('0000-01-01', '0400-01-01')).toBe(3);
    expect(rotationStep('0099-12-31', '0499-12-31')).toBe(3);
    expect(rotationStep('0999-01-01', '1399-01-01')).toBe(3);
    expect(expectGameId('0999-01-01')).toBe('minesweeper');
    expect(expectGameId('1399-01-01')).toBe('tetris');
  });
});

describe('daily seed contract', () => {
  it('returns the same seed for the same date and game', () => {
    for (const { date, gameId } of TWELVE_DAYS) {
      expect(expectSeed(date, gameId)).toBe(expectSeed(date, gameId));
      expect(expectSeed(date, gameId)).toBe(expectSeed(date, gameId));
    }
  });

  it('returns different seeds for different dates of the same game', () => {
    for (const gameId of GAME_ORDER) {
      expect(expectSeed('2026-12-07', gameId)).not.toBe(
        expectSeed('2026-12-08', gameId),
      );
    }
  });

  it('returns six different seeds for the six games on one date', () => {
    const seeds = GAME_ORDER.map((gameId) => expectSeed('2026-12-07', gameId));

    expect(new Set(seeds).size).toBe(6);
    expect(seeds).toEqual([
      4078225072, 2073394660, 4257462840, 2886790910, 3235330369, 3280451796,
    ]);
  });

  it('always returns an integer uint32 seed', () => {
    for (const { date } of TWELVE_DAYS) {
      for (const gameId of GAME_ORDER) {
        const seed = expectSeed(date, gameId);
        expect(Number.isInteger(seed), `${date}/${gameId}`).toBe(true);
        expect(seed, `${date}/${gameId}`).toBeGreaterThanOrEqual(0);
        expect(seed, `${date}/${gameId}`).toBeLessThanOrEqual(0xffffffff);
      }
    }
  });

  it.each(TWELVE_DAYS)('pins the seed for $date to $seed', ({ date, seed }) => {
    expect(expectSeed(date, expectGameId(date))).toBe(seed);
  });

  it('changes the seed when only the game changes on a fixed date', () => {
    const seeds = new Set(
      GAME_ORDER.map((gameId) => expectSeed('2026-12-07', gameId)),
    );

    expect(seeds.size).toBe(GAME_ORDER.length);
  });
});

describe('daily date-key boundaries', () => {
  it('separates 23:59:59 from the next day at 00:00:00', () => {
    const lastSecond = new Date(2026, 11, 7, 23, 59, 59);
    const firstSecond = new Date(2026, 11, 8, 0, 0, 0);

    expect(expectDateKey(lastSecond)).toBe('2026-12-07');
    expect(expectDateKey(firstSecond)).toBe('2026-12-08');
    expect(expectGameId(expectDateKey(lastSecond))).toBe('minesweeper');
    expect(expectGameId(expectDateKey(firstSecond))).toBe('zhen-sha');
  });

  it('pads the year, month and day to the fixed width', () => {
    expect(expectDateKey(new Date(2026, 0, 5, 9, 0, 0))).toBe('2026-01-05');
    expect(expectDateKey(new Date(999, 0, 1, 12, 0, 0))).toBe('0999-01-01');
    expect(expectDateKey(new Date(2026, 11, 31, 12, 0, 0))).toBe(
      '2026-12-31',
    );
  });

  it('keeps noon and midnight of the same local day on one date key', () => {
    const midnight = new Date(2026, 11, 7, 0, 0, 0);
    const noon = new Date(2026, 11, 7, 12, 0, 0);

    expect(expectDateKey(midnight)).toBe('2026-12-07');
    expect(expectDateKey(noon)).toBe('2026-12-07');
    expect(expectGameId(expectDateKey(noon))).toBe(
      expectGameId(expectDateKey(midnight)),
    );
  });

  it('returns the stable invalid-date value for an invalid Date', () => {
    expect(formatDailyDateKey(new Date(Number.NaN))).toBe(DAILY_INVALID_DATE);
    expect(formatDailyDateKey(new Date('not-a-date'))).toBe(
      DAILY_INVALID_DATE,
    );
    expect(formatDailyDateKey(new Date(Number.NaN))).toBe(DAILY_INVALID_DATE);
  });

  it('accepts the 0000 and 9999 local-year boundaries', () => {
    const firstSupportedDay = new Date(0);
    firstSupportedDay.setFullYear(0, 0, 1);
    firstSupportedDay.setHours(12, 0, 0, 0);
    expect(expectDateKey(firstSupportedDay)).toBe('0000-01-01');
    expect(expectGameId(expectDateKey(firstSupportedDay))).toBe('minesweeper');

    const lastSupportedDay = new Date(0);
    lastSupportedDay.setFullYear(9999, 11, 31);
    lastSupportedDay.setHours(12, 0, 0, 0);
    expect(expectDateKey(lastSupportedDay)).toBe('9999-12-31');
    expect(expectGameId(expectDateKey(lastSupportedDay))).toBe('snake');
  });

  it('rejects local years outside the 0000-9999 date-key contract', () => {
    const nextCentury = new Date(10000, 0, 1, 12, 0, 0);
    expect(formatDailyDateKey(nextCentury)).toBe(DAILY_INVALID_DATE);

    const negative = new Date(0);
    negative.setFullYear(-1, 0, 1);
    negative.setHours(12, 0, 0, 0);
    expect(formatDailyDateKey(negative)).toBe(DAILY_INVALID_DATE);
  });

  it('reads the local year, not the UTC year, at the 9999 boundary', () => {
    withTimeZone('America/New_York', () => {
      const lastLocalDay = new Date(0);
      lastLocalDay.setFullYear(9999, 11, 31);
      lastLocalDay.setHours(23, 30, 0, 0);

      expect(lastLocalDay.getUTCFullYear(), 'UTC year guard').toBe(10000);
      expect(expectDateKey(lastLocalDay)).toBe('9999-12-31');
    });
  });

  it('advances one rotation step on both sides of a DST transition', () => {
    for (const { zone, dates } of DST_TRANSITIONS) {
      withTimeZone(zone, () => {
        for (const date of dates) {
          const year = Number(date.slice(0, 4));
          const month = Number(date.slice(5, 7));
          const day = Number(date.slice(8, 10));
          // Guard: if the process TZ did not switch (e.g. it fell back to
          // UTC), these offsets would be equal and a local-midnight
          // implementation would pass without ever being tested.
          expect(
            new Date(year, month - 1, day).getTimezoneOffset(),
            `${zone} ${date} offset`,
          ).not.toBe(
            new Date(year, month - 1, day + 1).getTimezoneOffset(),
          );

          const previous = addDays(date, -1);
          const next = addDays(date, 1);
          // The transition day's midnight still uses the old offset, so
          // `previous -> date` is a 24h control; the 23h/25h gap (and the
          // local-midnight bug) sits on `date -> next`.
          expect(
            rotationStep(previous, date),
            `${zone} ${previous} -> ${date}`,
          ).toBe(1);
          expect(rotationStep(date, next), `${zone} ${date} -> ${next}`).toBe(
            1,
          );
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

  it('accepts real leap days and rejects normalised or malformed fake ones', () => {
    expect(expectGameId('2024-02-29')).toBe('snake');
    expect(expectGameId('2000-02-29')).toBe('snake');
    expect(dailyGameId('2023-02-29')).toBe(DAILY_INVALID_DATE);
    expect(dailyGameId('2025-02-29')).toBe(DAILY_INVALID_DATE);
    expect(dailyGameId('1900-02-29')).toBe(DAILY_INVALID_DATE);
    expect(dailyGameId('2026-1-1')).toBe(DAILY_INVALID_DATE);
    expect(expectGameId('1900-02-28')).toBe('breakout');
  });

  it('does not drift over 365 consecutive days', () => {
    let date = '2026-12-07';
    const startIndex = GAME_ORDER.indexOf('minesweeper');

    for (let offset = 0; offset < 365; offset += 1) {
      expect(expectGameId(date), date).toBe(
        GAME_ORDER[(startIndex + offset) % DAILY_ROTATION_DAYS],
      );
      date = addDays(date, 1);
    }
  });
});

describe('daily invalid input handling', () => {
  it.each(INVALID_DATES)('rejects %s without throwing', (value) => {
    expect(dailyGameId(asDateKey(value))).toBe(DAILY_INVALID_DATE);
    expect(dailySeed(asDateKey(value), 'snake')).toBe(DAILY_INVALID_DATE);
    expect(dailyPlanFor(asDateKey(value))).toBe(DAILY_INVALID_DATE);
    expect(dailyPlanFor(asDateKey(value), 'snake')).toBe(DAILY_INVALID_DATE);
  });

  it('rejects non-string date values with the same stable value', () => {
    for (const value of [42, null, undefined, true, {}, [], new Date(0)]) {
      expect(dailyGameId(asDateKey(value))).toBe(DAILY_INVALID_DATE);
      expect(dailySeed(asDateKey(value), 'snake')).toBe(DAILY_INVALID_DATE);
      expect(dailyPlanFor(asDateKey(value))).toBe(DAILY_INVALID_DATE);
    }
  });

  it('returns the same frozen error value on every rejection', () => {
    const first = dailyGameId('');
    const second = dailyPlanFor('2026-02-30');
    const third = dailySeed('2026-2-3', 'snake');

    expect(first).toBe(DAILY_INVALID_DATE);
    expect(second).toBe(DAILY_INVALID_DATE);
    expect(third).toBe(DAILY_INVALID_DATE);
    expect(Object.isFrozen(DAILY_INVALID_DATE)).toBe(true);
    expect(DAILY_INVALID_DATE.code).toBe('invalid-date');
  });

  it('rejects a game outside the daily rotation with a stable error', () => {
    const unknownGame = 'blank' as DailyGameId;

    expect(dailySeed('2026-12-07', unknownGame)).toBe(DAILY_UNKNOWN_GAME);
    expect(dailyPlanFor('2026-12-07', unknownGame)).toBe(DAILY_UNKNOWN_GAME);
    expect(Object.isFrozen(DAILY_UNKNOWN_GAME)).toBe(true);
  });

  it('rejects a date whose game differs from the expected game', () => {
    expect(dailyPlanFor('2026-12-07', 'snake')).toBe(DAILY_GAME_MISMATCH);
    expect(Object.isFrozen(DAILY_GAME_MISMATCH)).toBe(true);

    const plan = expectPlan('2026-12-07', 'minesweeper');
    expect(plan.gameId).toBe('minesweeper');
  });
});

describe('daily plan and start configuration', () => {
  it('resolves date, game, seed and config together', () => {
    const plan = expectPlan('2026-12-07');

    expect(plan.ok).toBe(true);
    expect(plan.date).toBe('2026-12-07');
    expect(plan.gameId).toBe('minesweeper');
    expect(plan.seed).toBe(3235330369);
    expect(plan.config).toBe(DAILY_START_CONFIG);
    expect(plan.seed).toBe(expectSeed(plan.date, plan.gameId));
  });

  it('agrees with dailySeed and dailyGameId for every pinned day', () => {
    for (const row of TWELVE_DAYS) {
      const plan = expectPlan(row.date);

      expect(plan.gameId).toBe(row.gameId);
      expect(plan.seed).toBe(row.seed);
      expect(plan.seed).toBe(expectSeed(row.date, row.gameId));
      expect(plan.gameId).toBe(expectGameId(row.date));
    }
  });

  it('returns a fresh plan object for each call', () => {
    const first = expectPlan('2026-12-07');
    const second = expectPlan('2026-12-07');

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
  });

  it('uses a frozen normal-difficulty ChallengeStartConfig', () => {
    const config: ChallengeStartConfig = DAILY_START_CONFIG;

    expect(config).toEqual({ difficulty: 'normal' });
    expect(Object.isFrozen(config)).toBe(true);
    expect(expectPlan('2026-12-07').config).toBe(config);
    expect(expectPlan('2026-12-08').config).toBe(config);
  });
});

/** Source with comments removed, so prose cannot satisfy a guard check. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

const DAILY_DATE_KEY_DUPLICATE_TOKENS = [
  'GREGORIAN_400_YEAR_DAYS',
  'DATE_KEY_PATTERN',
  'ParsedDateKey',
  'Date.UTC',
  '146_097',
  '146097',
] as const;

/**
 * Date-key reuse issues for a daily module source; an empty list means the
 * source imports and calls the shared parser without keeping a second copy.
 */
function dailyDateKeyGuardIssues(source: string): string[] {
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
  for (const token of DAILY_DATE_KEY_DUPLICATE_TOKENS) {
    if (code.includes(token)) {
      issues.push(`must not duplicate ${token}`);
    }
  }
  return issues;
}

describe('daily module purity', () => {
  const source = readFileSync(DAILY_SOURCE, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = stripComments(source);

  it('never reads a clock, randomness, storage, the page or the network', () => {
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
      expect(code).not.toContain(token);
    }
    expect(code).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(code).not.toMatch(/\bMath\s*\.\s*random\b/);
  });

  it('imports only the challenge start type, shared date-key, report-card and report-summary order', () => {
    const imports = [
      ...source.matchAll(
        /^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm,
      ),
    ].map((match) => match[1]);

    expect(imports).toEqual([
      './challenge-link',
      './date-key',
      './report-card',
      './report-summary',
    ]);
  });

  it('reuses the shared date-key parser without duplicating its logic', () => {
    expect(dailyDateKeyGuardIssues(source)).toEqual([]);
    expect(code).toContain(DAILY_EPOCH_DATE_KEY);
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
    expect(dailyDateKeyGuardIssues(candidate)).toEqual(expected);
  });
});
