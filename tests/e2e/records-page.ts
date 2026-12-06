import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import {
  REPORT_HISTORY_LIMIT,
  REPORT_HISTORY_STORAGE_KEY,
  REPORT_HISTORY_VERSION,
} from '../../src/share/report-history';

/**
 * Shared browser-level helpers for the records page (`#/records`).
 *
 * `records.spec.ts`, `records.mobile.spec.ts` and
 * `records.mobile.webkit.spec.ts` all run the same shared cases, so this
 * module owns the seeded history, the offline network probe, the read-only
 * report deep link and the clear-only-this-key assertions. The settlement
 * spec reuses the same history reader and probe.
 */

/** The namespaced local key that holds the whole records list. */
export const HISTORY_KEY = `playground:v1:${REPORT_HISTORY_STORAGE_KEY}`;

/**
 * A real, unrelated app key that the records flow never rewrites. The seeded
 * `snake.lastPlayed` would change when "再玩一局" opens the snake game, so it
 * cannot prove byte-preservation; the sound preference is written only by the
 * sound toggle.
 */
export const UNRELATED_KEY = 'playground:v1:settings.sound';
export const UNRELATED_VALUE = 'off';

/** Session marker that keeps a later reload from re-seeding a cleared list. */
const SEED_MARKER_KEY = 'records-history-seeded';

/** Prefix every saved record's read-only deep link must start with. */
export const REPORT_HREF_PREFIX = '#/report/';

/** The shared 30-record cap the page and the docs must keep. */
export const RECORDS_LIMIT = REPORT_HISTORY_LIMIT;

export interface StoredReportCard {
  readonly gameId: string;
  readonly gameTitle: string;
  readonly result: 'won' | 'lost' | 'ended';
  readonly primaryNumber: number;
  readonly secondaryNumbers: readonly number[];
  readonly timeLabel: string;
  readonly accent: string;
}

export interface StoredHistory {
  readonly version: number;
  readonly entries: ReadonlyArray<{
    readonly at: number;
    readonly card: StoredReportCard;
  }>;
}

export const SNAKE_CARD: StoredReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 42,
  secondaryNumbers: [12.5, 3],
  timeLabel: '2026-12-05 21:30',
  accent: '#22d3ee',
};

export const TETRIS_CARD: StoredReportCard = {
  gameId: 'tetris',
  gameTitle: '俄罗斯方块',
  result: 'ended',
  primaryNumber: 1280,
  secondaryNumbers: [8],
  timeLabel: '2026-12-04 19:05',
  accent: '#f0abfc',
};

/** Newer record first, matching the order the page must keep. */
export const SEEDED_HISTORY: StoredHistory = {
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
export async function seedHistory(page: Page): Promise<void> {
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
 * The counter is reset once the page is ready, so only the records / report /
 * replay / clear flow is measured.
 */
export async function installNetworkProbe(page: Page): Promise<void> {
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

/** Drop the load-time requests so only the driven flow is counted. */
export async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as NetworkProbeWindow).__recordsNetworkCalls = 0;
  });
}

export async function readNetworkCalls(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as NetworkProbeWindow).__recordsNetworkCalls ?? -1,
  );
}

/** Open the records page and wait for the lazy page module and its title. */
export async function openRecords(page: Page): Promise<void> {
  await page.goto('/#/records');
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page).toHaveTitle('战绩册 · Playground Arcade');
}

/** Wait for the records route after an in-page hash navigation. */
export async function expectRecordsRoute(page: Page): Promise<void> {
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page).toHaveTitle('战绩册 · Playground Arcade');
}

export async function readHash(page: Page): Promise<string> {
  return page.evaluate(() => window.location.hash);
}

/** Read the namespaced report-history table as the app wrote it. */
export async function readHistory(page: Page): Promise<StoredHistory | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as StoredHistory);
  }, HISTORY_KEY);
}

/** Assert the page has no horizontal scroll at the current viewport. */
export async function expectNoHorizontalScroll(
  page: Page,
  label: string,
): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth, `${label} must not scroll horizontally`).toBe(
    metrics.clientWidth,
  );
}

/** Assert the two seeded records render newest first as real deep links. */
export async function expectSeededRecords(page: Page): Promise<void> {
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
}

/**
 * Follow the newest record into its read-only `#/report/<game>/<code>` deep
 * link and return that href so the caller can assert the hash stayed the same.
 */
export async function followNewestRecord(page: Page): Promise<string> {
  const firstHref = await page
    .getByTestId('records-entry')
    .first()
    .getAttribute('href');
  if (firstHref === null || !firstHref.startsWith(REPORT_HREF_PREFIX)) {
    throw new Error(`the newest record has no ${REPORT_HREF_PREFIX} href`);
  }

  await page.getByTestId('records-entry').first().click();
  await expect.poll(() => readHash(page)).toBe(firstHref);
  await expect(page.locator('#report-title')).toHaveText(SNAKE_CARD.gameTitle, {
    timeout: 20_000,
  });
  await expect(page.locator('canvas.report-page__canvas')).toBeVisible();
  return firstHref;
}

/** "再玩一局" returns to the same game and mounts its view. */
export async function replayFromReport(
  page: Page,
  gameId: string,
): Promise<void> {
  await page.getByTestId('report-play-again').click();
  await expect.poll(() => readHash(page)).toBe(`#/games/${gameId}`);
  await expect(
    page.locator(
      `[data-testid="${gameId}-game"] [data-testid="${gameId}-board"] canvas`,
    ),
  ).toBeVisible({ timeout: 20_000 });
}

/**
 * Clear the history and assert the empty state plus byte-preservation of an
 * unrelated stored key: the only removed key is the report-history one.
 */
export async function expectRecordsCleared(page: Page): Promise<void> {
  await page.getByTestId('records-clear').click();
  await expect(page.getByTestId('records-empty')).toBeVisible();
  await expect(page.getByTestId('records-entry')).toHaveCount(0);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), UNRELATED_KEY),
  ).toBe(UNRELATED_VALUE);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY),
  ).toBeNull();
}
