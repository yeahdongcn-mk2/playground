import { expect, test } from './fixtures';
import {
  HISTORY_KEY,
  SNAKE_CARD,
  expectNoHorizontalScroll,
  expectRecordsCleared,
  expectRecordsRoute,
  expectSeededRecords,
  followNewestRecord,
  installNetworkProbe,
  openRecords,
  readHash,
  readNetworkCalls,
  replayFromReport,
  resetNetworkProbe,
  seedHistory,
} from './records-page';

/**
 * Browser-level acceptance for the read-only records page (`#/records`) and the
 * hub's "战绩册" entry, shared by the desktop Chromium, Pixel 7 and WebKit
 * projects.
 *
 * The unit suites prove the page module, the router and the hub markup in
 * isolation; these cases play the whole path in a real document: seed the
 * versioned local history before the first navigation, list it newest first
 * across a reload, follow a saved card into its `#/report/<game>/<code>` deep
 * link, replay the same game, clear only the history key, and keep the records
 * page inside a 320 x 640 viewport with no fetch / XMLHttpRequest traffic.
 *
 * `records.spec.ts`, `records.mobile.spec.ts` and
 * `records.mobile.webkit.spec.ts` only wire this function in, so the three
 * projects cannot drift into separately maintained copies.
 */
export function defineRecordsCases(): void {
  test('lists seeded records newest first across reload, follows the deep link, replays, and clears only its own key', async ({
    page,
  }) => {
    await seedHistory(page);
    await openRecords(page);

    // The records page owns the only h1 on the screen.
    await expect(page.locator('h1')).toHaveCount(1);
    await expectSeededRecords(page);

    // The newest record opens the existing read-only report deep link, and
    // "再玩一局" goes back to the same game and mounts its view.
    await followNewestRecord(page);
    await replayFromReport(page, SNAKE_CARD.gameId);

    // Back on the records page, clearing must show the empty state and remove
    // only the report-history key.
    await page.evaluate(() => {
      window.location.hash = '#/records';
    });
    await expectRecordsRoute(page);
    await expectRecordsCleared(page);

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

    await expectNoHorizontalScroll(page, 'the records page at 320x640');
    await expect(page.locator('h1')).toHaveCount(1);

    await expectSeededRecords(page);
    const entries = page.getByTestId('records-entry');
    const firstEntry = entries.first();
    await firstEntry.focus();
    await expect(firstEntry).toBeFocused();

    const clearButton = page.getByTestId('records-clear');
    await clearButton.focus();
    await expect(clearButton).toBeFocused();

    // Positive control: a real request must increment the probe, so a later
    // zero means the flow stayed offline rather than the probe never running.
    await page.evaluate(async () => {
      await fetch('/');
    });
    expect(await readNetworkCalls(page)).toBeGreaterThan(0);
    await resetNetworkProbe(page);

    await followNewestRecord(page);
    await replayFromReport(page, SNAKE_CARD.gameId);

    await page.evaluate(() => {
      window.location.hash = '#/records';
    });
    await expectRecordsRoute(page);
    await expectRecordsCleared(page);

    expect(
      await readNetworkCalls(page),
      'fetch / XMLHttpRequest calls during record → report → replay → records → clear',
    ).toBe(0);
  });

  test('keeps the hub records entry as a focusable anchor when scrolled into view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');

    const entry = page.getByTestId('enter-records');
    await expect(entry).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // src/app/hub.ts renders `.hero-visual` in DOM order as
    // `renderSecondaryEntries()` first — the `.hero-secondary-entries` row
    // that holds this `enter-records` link — and the featured card after it.
    // Issue #1134 moved that row ahead of the featured card, so at 320x640
    // and scrollY=0 the whole row is already inside the first screen
    // (records entry y ~= 512.48, bottom ~= 558.03 < 640). The
    // scrollIntoViewIfNeeded() below is only a defensive scroll for layout
    // drift; the entry must still be a native, focusable anchor.
    await entry.scrollIntoViewIfNeeded();
    const box = await entry.boundingBox();
    if (box === null) {
      throw new Error('the hub records entry has no bounding box');
    }
    // 1px tolerance: Chromium can leave a sub-pixel scroll remainder.
    expect(box.y, 'records entry top edge').toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height, 'records entry bottom edge').toBeLessThanOrEqual(
      641,
    );
    expect(box.x, 'records entry left edge').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'records entry right edge').toBeLessThanOrEqual(
      320.5,
    );

    expect(await entry.evaluate((element) => element.tagName)).toBe('A');
    expect(
      await entry.evaluate((element) => (element as HTMLElement).tabIndex),
      'a native link is in the tab order',
    ).toBe(0);
    await expect(entry).toHaveAttribute('href', '#/records');
    await entry.focus();
    await expect(entry).toBeFocused();

    await expectNoHorizontalScroll(page, 'the hub at 320x640');

    await entry.click();
    await expect.poll(() => readHash(page)).toBe('#/records');
    await expect(page.getByTestId('records-page')).toBeVisible();
  });
}
