import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  REPORT_HISTORY_STORAGE_KEY,
  REPORT_HISTORY_VERSION,
} from '../../src/share/report-history';

/**
 * Browser-level acceptance for the read-only records page (`#/records`) and the
 * hub's "战绩册" entry.
 *
 * The unit suites prove the page module, the router and the hub markup in
 * isolation; this spec plays the whole path in a real Chromium document: seed
 * the versioned local history before the first navigation, list it newest
 * first across a reload, follow a saved card into its `#/report/<game>/<code>`
 * deep link, replay the same game, clear only the history key, and keep the
 * page inside a 320 x 640 first screen with no fetch / XMLHttpRequest traffic.
 *
 * The file name has neither `mobile` nor `webkit`, so only the desktop Chromium
 * project runs it. Seeding is guarded by a session marker rather than repeated
 * on every navigation, because a reload after "清空战绩" must observe the empty
 * table instead of re-seeding it.
 */

const HISTORY_KEY = `playground:v1:${REPORT_HISTORY_STORAGE_KEY}`;
// A real, unrelated app key that the records flow never rewrites. The seeded
// `snake.lastPlayed` would change when "再玩一局" opens the snake game, so it
// cannot prove byte-preservation; the sound preference is written only by the
// sound toggle.
const UNRELATED_KEY = 'playground:v1:settings.sound';
const UNRELATED_VALUE = 'off';
const SEED_MARKER_KEY = 'records-history-seeded';
const REPORT_HREF_PREFIX = '#/report/';

interface StoredReportCard {
  readonly gameId: string;
  readonly gameTitle: string;
  readonly result: 'won' | 'lost' | 'ended';
  readonly primaryNumber: number;
  readonly secondaryNumbers: readonly number[];
  readonly timeLabel: string;
  readonly accent: string;
}

interface StoredHistory {
  readonly version: number;
  readonly entries: ReadonlyArray<{
    readonly at: number;
    readonly card: StoredReportCard;
  }>;
}

const SNAKE_CARD: StoredReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 42,
  secondaryNumbers: [12.5, 3],
  timeLabel: '2026-12-05 21:30',
  accent: '#22d3ee',
};

const TETRIS_CARD: StoredReportCard = {
  gameId: 'tetris',
  gameTitle: '俄罗斯方块',
  result: 'ended',
  primaryNumber: 1280,
  secondaryNumbers: [8],
  timeLabel: '2026-12-04 19:05',
  accent: '#f0abfc',
};

/** Newer record first, matching the order the page must keep. */
const SEEDED_HISTORY: StoredHistory = {
  version: REPORT_HISTORY_VERSION,
  entries: [
    { at: 1_800_000_000_000, card: SNAKE_CARD },
    { at: 1_799_000_000_000, card: TETRIS_CARD },
  ],
};

/**
 * Seed the versioned history (and one unrelated stored key) once per context.
 *
 * The write happens before the app boots, so the very first records paint
 * already has data. The session marker keeps later reloads from restoring the
 * history after the page cleared it.
 */
async function seedHistory(page: Page): Promise<void> {
  await page.addInitScript(
    ({ markerKey, historyKey, unrelatedKey, unrelatedValue, history }) => {
      if (sessionStorage.getItem(markerKey) === '1') {
        return;
      }
      localStorage.setItem(historyKey, JSON.stringify(history));
      localStorage.setItem(unrelatedKey, unrelatedValue);
      sessionStorage.setItem(markerKey, '1');
    },
    {
      markerKey: SEED_MARKER_KEY,
      historyKey: HISTORY_KEY,
      unrelatedKey: UNRELATED_KEY,
      unrelatedValue: UNRELATED_VALUE,
      history: SEEDED_HISTORY,
    },
  );
}

interface NetworkProbeWindow {
  __recordsNetworkCalls?: number;
}

/**
 * Count the two network APIs the app can call, installed before navigation.
 *
 * Mirrors the probe in `records-record.spec.ts`: the counter is reset once the
 * page is ready, so only the records/report/replay/clear flow is measured.
 */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = window as unknown as NetworkProbeWindow;
    probe.__recordsNetworkCalls = 0;

    const target = window as unknown as {
      fetch?: (...args: unknown[]) => Promise<unknown>;
    };
    const fetchImpl = target.fetch;
    if (typeof fetchImpl === 'function') {
      target.fetch = (...args: unknown[]) => {
        probe.__recordsNetworkCalls = (probe.__recordsNetworkCalls ?? 0) + 1;
        return fetchImpl(...args);
      };
    }

    const xhr = XMLHttpRequest.prototype as unknown as {
      open: (...args: unknown[]) => void;
    };
    const originalOpen = xhr.open;
    xhr.open = function (this: XMLHttpRequest, ...args: unknown[]): void {
      probe.__recordsNetworkCalls = (probe.__recordsNetworkCalls ?? 0) + 1;
      originalOpen.apply(this, args);
    };
  });
}

async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as NetworkProbeWindow).__recordsNetworkCalls = 0;
  });
}

async function readNetworkCalls(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as NetworkProbeWindow).__recordsNetworkCalls ?? -1,
  );
}

/** Open the records page and wait for the lazy page module and its title. */
async function openRecords(page: Page): Promise<void> {
  await page.goto('/#/records');
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page).toHaveTitle('战绩册 · Playground Arcade');
}

/** Wait for the records route after an in-page hash navigation. */
async function expectRecordsRoute(page: Page): Promise<void> {
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page).toHaveTitle('战绩册 · Playground Arcade');
}

async function readHash(page: Page): Promise<string> {
  return page.evaluate(() => window.location.hash);
}

test('lists seeded records newest first across reload, follows the deep link, replays, and clears only its own key', async ({
  page,
}) => {
  await seedHistory(page);
  await openRecords(page);

  // The records page owns the only h1 on the screen.
  await expect(page.locator('h1')).toHaveCount(1);

  const entries = page.getByTestId('records-entry');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toHaveAttribute('data-game-id', 'snake');
  await expect(entries.nth(1)).toHaveAttribute('data-game-id', 'tetris');
  await expect(entries.nth(0)).toContainText(SNAKE_CARD.gameTitle);
  await expect(entries.nth(1)).toContainText(TETRIS_CARD.gameTitle);

  for (let index = 0; index < 2; index += 1) {
    const entry = entries.nth(index);
    expect(await entry.evaluate((element) => element.tagName)).toBe('A');
    await expect(entry).toHaveAttribute('href', /^#\/report\//);
  }

  const firstHref = await entries.first().getAttribute('href');
  if (firstHref === null) {
    throw new Error('the newest record has no href');
  }
  expect(firstHref.startsWith(REPORT_HREF_PREFIX)).toBe(true);

  // A reload must keep the stored records and their order.
  await page.reload();
  await expectRecordsRoute(page);
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toHaveAttribute('data-game-id', 'snake');
  await expect(entries.nth(1)).toHaveAttribute('data-game-id', 'tetris');

  // The newest record opens the existing read-only report deep link.
  await entries.first().click();
  await expect.poll(() => readHash(page)).toBe(firstHref);
  await expect(page.locator('#report-title')).toHaveText(SNAKE_CARD.gameTitle, {
    timeout: 20_000,
  });
  await expect(page.locator('canvas.report-page__canvas')).toBeVisible();

  // "再玩一局" goes back to the same game and mounts its view.
  await page.getByTestId('report-play-again').click();
  await expect.poll(() => readHash(page)).toBe('#/games/snake');
  await expect(
    page.locator('[data-testid="snake-game"] [data-testid="snake-board"] canvas'),
  ).toBeVisible({ timeout: 20_000 });

  // Back on the records page, clearing must show the empty state and remove
  // only the report-history key.
  await page.evaluate(() => {
    window.location.hash = '#/records';
  });
  await expectRecordsRoute(page);
  await page.getByTestId('records-clear').click();
  await expect(page.getByTestId('records-empty')).toBeVisible();
  await expect(page.getByTestId('records-entry')).toHaveCount(0);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), UNRELATED_KEY),
  ).toBe(UNRELATED_VALUE);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY),
  ).toBeNull();

  // Clearing must not come back after a reload.
  await page.reload();
  await expectRecordsRoute(page);
  await expect(page.getByTestId('records-empty')).toBeVisible();
  await expect(page.getByTestId('records-entry')).toHaveCount(0);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY),
  ).toBeNull();
});

test('fits 320x640 with one h1, focusable records controls, and no fetch or XHR during the flow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seedHistory(page);
  await installNetworkProbe(page);
  await openRecords(page);

  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    'the records page must not scroll horizontally at 320x640',
  ).toBe(metrics.clientWidth);
  await expect(page.locator('h1')).toHaveCount(1);

  const entries = page.getByTestId('records-entry');
  await expect(entries).toHaveCount(2);
  const firstEntry = entries.first();
  await firstEntry.focus();
  await expect(firstEntry).toBeFocused();

  const clearButton = page.getByTestId('records-clear');
  await clearButton.focus();
  await expect(clearButton).toBeFocused();

  // Positive control: a real request must increment the probe, so a later zero
  // means the flow stayed offline rather than the probe never running.
  await page.evaluate(async () => {
    await fetch('/');
  });
  expect(await readNetworkCalls(page)).toBeGreaterThan(0);
  await resetNetworkProbe(page);

  await firstEntry.click();
  await expect(page.locator('#report-title')).toHaveText(SNAKE_CARD.gameTitle, {
    timeout: 20_000,
  });
  await expect(page.locator('canvas.report-page__canvas')).toBeVisible();

  await page.getByTestId('report-play-again').click();
  await expect(
    page.locator('[data-testid="snake-game"] [data-testid="snake-board"] canvas'),
  ).toBeVisible({ timeout: 20_000 });

  await page.evaluate(() => {
    window.location.hash = '#/records';
  });
  await expectRecordsRoute(page);
  await page.getByTestId('records-clear').click();
  await expect(page.getByTestId('records-empty')).toBeVisible();

  expect(
    await readNetworkCalls(page),
    'fetch / XMLHttpRequest calls during record → report → replay → records → clear',
  ).toBe(0);
});

test('keeps the hub records entry fully on the 320x640 first screen as a focusable anchor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');

  const entry = page.getByTestId('enter-records');
  await expect(entry).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const box = await entry.boundingBox();
  if (box === null) {
    throw new Error('the hub records entry has no bounding box');
  }
  expect(box.y, 'records entry top edge').toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, 'records entry bottom edge').toBeLessThanOrEqual(640);
  expect(box.x, 'records entry left edge').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, 'records entry right edge').toBeLessThanOrEqual(320.5);

  expect(await entry.evaluate((element) => element.tagName)).toBe('A');
  expect(
    await entry.evaluate((element) => (element as HTMLElement).tabIndex),
    'a native link is in the tab order',
  ).toBe(0);
  await expect(entry).toHaveAttribute('href', '#/records');
  await entry.focus();
  await expect(entry).toBeFocused();

  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    'the hub must not scroll horizontally at 320x640',
  ).toBe(metrics.clientWidth);

  await entry.click();
  await expect.poll(() => readHash(page)).toBe('#/records');
  await expect(page.getByTestId('records-page')).toBeVisible();
});
