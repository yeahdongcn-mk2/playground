import type { Page } from '@playwright/test';
import { formatDailyDateKey } from '../../src/share/daily';
import { expect, test } from './fixtures';

/**
 * Lobby "today" progress closed loop shared by the desktop Chromium, Pixel 7
 * and mobile-webkit (iPhone SE (3rd gen)) projects.
 *
 * The lobby's secondary row paints three counters from three independent
 * stores: whether today's daily check-in exists (`playground:v1:daily.history`),
 * how many saved reports exist (`playground:v1:report.history`) and how many of
 * the 18 badges are unlocked (`playground:v1:achievement.progress`). The fixed
 * clock and the UTC browser timezone make `formatDailyDateKey` resolve the same
 * day in every project, and both cases seed the stores through
 * `page.addInitScript` so they exist before the app boots:
 *
 * - the unplayed case keeps a check-in for another day, so 「今日一局 · 未打」
 *   proves the hub compares the date key instead of "the history is
 *   non-empty"; the counts stay at `0 条` and `0/18`;
 * - the played case stores today's check-in plus two reports and one play per
 *   game. One play per game unlocks the six first-round badges and 「六款全能」,
 *   so the row must paint `今日一局 · 已打`, `战绩册 · 2 条` and `成就墙 · 7/18`.
 *
 * Each case also pins the three entries as plain anchors with the canonical
 * `#/daily`, `#/records` and `#/achievements` targets, and checks that the row
 * neither scrolls sideways nor drops a target below 44px at 320x640.
 *
 * `hub-today.spec.ts` (desktop Chromium), `hub-today.mobile.spec.ts` (Chromium
 * phone) and `hub-today.mobile.webkit.spec.ts` (WebKit phone) only wire this
 * module in, so the three projects cannot drift into separately maintained
 * copies.
 */

/** Local noon in UTC on the fixed day, so no host timezone shifts the date. */
const FIXED_TIME = new Date('2026-12-08T12:00:00Z');

/** The date key {@link FIXED_TIME} must resolve to; checked by both cases. */
const FIXED_DATE_KEY = '2026-12-08';

/** A check-in day the hub must not treat as today. */
const OTHER_DATE_KEY = '2026-12-07';

/** Namespaced app keys the lobby reads; the shell owns the reads. */
const DAILY_STORAGE_KEY = 'playground:v1:daily.history';
const REPORT_STORAGE_KEY = 'playground:v1:report.history';
const ACHIEVEMENT_STORAGE_KEY = 'playground:v1:achievement.progress';

/** Canonical targets the three secondary entries must keep. */
const DAILY_HREF = '#/daily';
const RECORDS_HREF = '#/records';
const ACHIEVEMENTS_HREF = '#/achievements';

/** The three lobby entries this case owns, in row order. */
const ENTRY_IDS = ['enter-daily', 'enter-records', 'enter-achievements'] as const;

/** Total badges in the shared catalogue, for the `成就墙 · X/18` label. */
const ACHIEVEMENT_TOTAL = 18;

/** Seeded reports in the played case: two distinct valid cards. */
const PLAYED_RECORD_COUNT = 2;

/** Badges unlocked by one play in each of the six games. */
const PLAYED_ACHIEVEMENT_COUNT = 7;

/** Minimum touch target, in CSS pixels, for every entry. */
const MIN_TOUCH_TARGET = 44;

/** The documented minimum viewport, in CSS pixels. */
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** Allowed sub-pixel slack for a scroll-width comparison. */
const SCROLL_SLACK_PX = 1;

type DailyGameIdPayload =
  | 'snake'
  | 'tetris'
  | '2048'
  | 'breakout'
  | 'minesweeper'
  | 'zhen-sha';

interface StoredReportCard {
  readonly gameId: string;
  readonly gameTitle: string;
  readonly result: 'won' | 'lost' | 'ended';
  readonly primaryNumber: number;
  readonly secondaryNumbers: readonly number[];
  readonly timeLabel: string;
  readonly accent: string;
}

interface StoredDailyEntry {
  readonly date: string;
  readonly game: DailyGameIdPayload;
  readonly card: StoredReportCard;
}

interface StoredReportEntry {
  readonly at: number;
  readonly card: StoredReportCard;
}

/** The versioned achievement payload shape `src/share/achievements.ts` writes. */
interface StoredAchievementProgress {
  readonly version: number;
  readonly plays: Readonly<Record<DailyGameIdPayload, number>>;
  readonly dailyDays: number;
}

interface LobbySeed {
  readonly dailyEntries: readonly StoredDailyEntry[];
  readonly reportEntries: readonly StoredReportEntry[];
  readonly plays: StoredAchievementProgress['plays'];
}

interface StoredDailyPayload {
  readonly entries?: ReadonlyArray<{ readonly date?: unknown }>;
}

interface LobbyEntryExpectation {
  readonly dailyStatus: '未打' | '已打';
  readonly recordCount: number;
  readonly achievementCount: number;
}

/** The daily card the played case stores for the fixed day. */
const ZHEN_SHA_CARD: StoredReportCard = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞',
  result: 'won',
  primaryNumber: 36,
  secondaryNumbers: [3, 12],
  timeLabel: '2026-12-08 12:00',
  accent: '#f0abfc',
};

/** A valid tetris card; the unplayed case stores it under another date. */
const TETRIS_CARD: StoredReportCard = {
  gameId: 'tetris',
  gameTitle: '俄罗斯方块',
  result: 'lost',
  primaryNumber: 2048,
  secondaryNumbers: [8, 64],
  timeLabel: '2026-12-02 10:00',
  accent: '#38bdf8',
};

/** A valid snake card for the report history. */
const SNAKE_CARD: StoredReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: '2026-12-03 21:25',
  accent: '#a3e635',
};

/** No rounds in any game, so the wall stays at 0/18. */
const NO_PLAYS: StoredAchievementProgress['plays'] = {
  snake: 0,
  tetris: 0,
  '2048': 0,
  breakout: 0,
  minesweeper: 0,
  'zhen-sha': 0,
};

/** One round in each game: six first-round badges plus 「六款全能」. */
const ONE_PLAY_EACH: StoredAchievementProgress['plays'] = {
  snake: 1,
  tetris: 1,
  '2048': 1,
  breakout: 1,
  minesweeper: 1,
  'zhen-sha': 1,
};

/** The date key the fixed instant formats to, guarded where it is used. */
function fixedDateKey(): string {
  const key = formatDailyDateKey(FIXED_TIME);
  if (typeof key !== 'string') {
    throw new Error('the fixed hub-today instant must format as a date key');
  }
  return key;
}

/** Freeze the browser clock before the first navigation. */
async function installFixedClock(page: Page): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
}

/**
 * Seed the three local stores before the app boots.
 *
 * `addInitScript` runs before every document's own scripts, so both the first
 * navigation and any reload see the same values; the app's self-heal removals
 * only fire for invalid payloads, and these payloads satisfy each store's
 * versioned contract.
 */
async function seedLobbyStorage(page: Page, seed: LobbySeed): Promise<void> {
  await page.addInitScript(
    ({
      dailyKey,
      reportKey,
      achievementKey,
      dailyEntries,
      reportEntries,
      plays,
    }) => {
      localStorage.setItem(
        dailyKey,
        JSON.stringify({ version: 1, entries: dailyEntries }),
      );
      localStorage.setItem(
        reportKey,
        JSON.stringify({ version: 1, entries: reportEntries }),
      );
      localStorage.setItem(
        achievementKey,
        JSON.stringify({ version: 1, plays, dailyDays: 0 }),
      );
    },
    {
      dailyKey: DAILY_STORAGE_KEY,
      reportKey: REPORT_STORAGE_KEY,
      achievementKey: ACHIEVEMENT_STORAGE_KEY,
      dailyEntries: [...seed.dailyEntries],
      reportEntries: [...seed.reportEntries],
      plays: { ...seed.plays },
    },
  );
}

/** Wait until the lobby projection owns the screen. */
async function openLobby(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
  await expect(page.getByTestId('game-card-blank')).toBeVisible();
  await expect(page.locator('.hero-secondary-entries')).toHaveCount(1);
}

/**
 * Assert the three secondary entries render the expected today state.
 *
 * Each locator is anchored on `a[data-testid=...]` so the entry must stay a
 * real anchor, not a div with a click handler. The records and achievements
 * labels are compared with `toHaveText` because their whole visible label is
 * owned by this contract; the daily label keeps its game title in `<small>`,
 * so its fixed status phrase is compared exactly while the opposite phrase
 * must be absent.
 */
async function expectLobbyEntries(
  page: Page,
  expected: LobbyEntryExpectation,
): Promise<void> {
  const daily = page.locator('a[data-testid="enter-daily"]');
  await expect(daily).toHaveCount(1);
  await expect(daily).toBeVisible();
  await expect(daily).toHaveAttribute('href', DAILY_HREF);
  await expect(daily).toContainText(`今日一局 · ${expected.dailyStatus}`);
  await expect(daily).not.toContainText(
    expected.dailyStatus === '未打' ? '今日一局 · 已打' : '今日一局 · 未打',
  );

  const records = page.locator('a[data-testid="enter-records"]');
  await expect(records).toHaveCount(1);
  await expect(records).toBeVisible();
  await expect(records).toHaveAttribute('href', RECORDS_HREF);
  await expect(records).toHaveText(`战绩册 · ${expected.recordCount} 条`);

  const achievements = page.locator('a[data-testid="enter-achievements"]');
  await expect(achievements).toHaveCount(1);
  await expect(achievements).toBeVisible();
  await expect(achievements).toHaveAttribute('href', ACHIEVEMENTS_HREF);
  await expect(achievements).toHaveText(
    `成就墙 · ${expected.achievementCount}/${ACHIEVEMENT_TOTAL}`,
  );
}

/** The three seeded keys, so a silently skipped init script cannot pass. */
async function expectSeededStores(page: Page): Promise<void> {
  const present = await page.evaluate(
    (keys) => keys.map((key) => localStorage.getItem(key) !== null),
    [DAILY_STORAGE_KEY, REPORT_STORAGE_KEY, ACHIEVEMENT_STORAGE_KEY] as const,
  );
  expect(
    present,
    'all three seeded stores must survive the lobby read',
  ).toEqual([true, true, true]);
}

/** Read the stored daily date keys to prove the seeded check-in was kept. */
async function readStoredDailyDates(page: Page): Promise<string[]> {
  const raw = await page.evaluate(
    (key) => localStorage.getItem(key),
    DAILY_STORAGE_KEY,
  );
  if (raw === null) {
    throw new Error('the seeded daily history must still be stored');
  }
  const parsed = JSON.parse(raw) as StoredDailyPayload;
  return (parsed.entries ?? []).map((entry) => String(entry.date ?? ''));
}

/**
 * Assert the row keeps the 320x640 contract.
 *
 * The desktop and both phone projects resize to the documented minimum, then
 * require the document to avoid horizontal scrolling and every own entry to
 * keep the 44px touch height. The state assertions run again after the resize
 * so the counters cannot silently disappear in the narrow layout.
 */
async function expectNarrowLobbyRow(
  page: Page,
  expected: LobbyEntryExpectation,
): Promise<void> {
  await page.setViewportSize(NARROW_VIEWPORT);
  await expect
    .poll(() => page.evaluate(() => window.innerWidth))
    .toBe(NARROW_VIEWPORT.width);

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollWidth - overflow.clientWidth,
    `the 320x640 lobby must not scroll horizontally (${overflow.scrollWidth}px content in ${overflow.clientWidth}px)`,
  ).toBeLessThanOrEqual(SCROLL_SLACK_PX);

  for (const testId of ENTRY_IDS) {
    const entry = page.getByTestId(testId);
    await entry.scrollIntoViewIfNeeded();
    const box = await entry.boundingBox();
    expect(box, `${testId} must render a box at 320x640`).not.toBeNull();
    if (box === null) {
      continue;
    }
    expect(
      box.height,
      `${testId} must keep the ${MIN_TOUCH_TARGET}px touch height at 320x640`,
    ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
  }

  await expectLobbyEntries(page, expected);
}

/**
 * Two cases, one per today state. The stores are seeded before the first
 * navigation in both cases, so the lobby's single boot-time read sees them and
 * neither case depends on state left by the other.
 */
export function defineHubTodayCases(): void {
  // The fixed instant is local noon in UTC; pinning the browser zone keeps the
  // date key identical on every CI host.
  test.use({ timezoneId: 'UTC' });

  test('keeps today unplayed from a check-in for another day, with zero counts', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    const todayKey = fixedDateKey();
    expect(
      todayKey,
      'the fixed hub-today instant must resolve to the pinned day',
    ).toBe(FIXED_DATE_KEY);

    await installFixedClock(page);
    await seedLobbyStorage(page, {
      dailyEntries: [
        { date: OTHER_DATE_KEY, game: 'tetris', card: TETRIS_CARD },
      ],
      reportEntries: [],
      plays: NO_PLAYS,
    });

    await openLobby(page);
    const expected: LobbyEntryExpectation = {
      dailyStatus: '未打',
      recordCount: 0,
      achievementCount: 0,
    };
    await expectLobbyEntries(page, expected);

    await expectSeededStores(page);

    // The other day's check-in must survive the lobby read: 「未打」 then means
    // "today has no record", not "the store could not be read".
    const storedDates = await readStoredDailyDates(page);
    expect(
      storedDates,
      'the other-day check-in must survive the lobby read',
    ).toEqual([OTHER_DATE_KEY]);
    expect(
      storedDates.includes(todayKey),
      'the seeded check-in must not be today',
    ).toBe(false);

    await expectNarrowLobbyRow(page, expected);
  });

  test("paints today's check-in, the report count and the unlocked badges", async ({
    page,
  }) => {
    test.setTimeout(120_000);

    const todayKey = fixedDateKey();
    expect(
      todayKey,
      'the fixed hub-today instant must resolve to the pinned day',
    ).toBe(FIXED_DATE_KEY);

    await installFixedClock(page);
    await seedLobbyStorage(page, {
      dailyEntries: [
        { date: todayKey, game: 'zhen-sha', card: ZHEN_SHA_CARD },
      ],
      reportEntries: [
        { at: 2_000, card: SNAKE_CARD },
        { at: 1_000, card: TETRIS_CARD },
      ],
      plays: ONE_PLAY_EACH,
    });

    await openLobby(page);
    const expected: LobbyEntryExpectation = {
      dailyStatus: '已打',
      recordCount: PLAYED_RECORD_COUNT,
      achievementCount: PLAYED_ACHIEVEMENT_COUNT,
    };
    await expectLobbyEntries(page, expected);

    await expectSeededStores(page);

    const storedDates = await readStoredDailyDates(page);
    expect(
      storedDates,
      "today's check-in must be the seeded one",
    ).toEqual([todayKey]);

    await expectNarrowLobbyRow(page, expected);
  });
}
