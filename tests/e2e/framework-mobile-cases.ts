import type { Locator, Page } from '@playwright/test';
import { waitForBlankSettled } from '../../scripts/lib/blank-settle.mjs';
import { canvasBox, expect, openBlankGame, test } from './fixtures';
import {
  collectFrameworkTapDiagnostics,
  formatFrameworkTapDiagnostics,
  installFrameworkTapProbe,
  readFrameworkTapPageSnapshot,
  readFrameworkTapProbe,
  type FrameworkTapTarget,
} from './framework-diagnostics';

/** The product-level position tolerance already used by this case. */
const TAP_TOLERANCE = 8;

/** The six entries that stay in the lobby grid below the hero. */
const GRID_GAME_IDS = ['snake', 'tetris', '2048', 'breakout', 'minesweeper', 'blank'] as const;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Assert a locator's border box is completely inside the visible viewport. */
async function expectFullyInViewport(
  page: Page,
  target: Locator,
  label: string,
  tolerance = 0,
): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport, 'viewport size should be available').not.toBeNull();
  if (viewport === null) {
    return;
  }
  const box = await target.boundingBox();
  expect(box, `${label} should render a box`).not.toBeNull();
  if (box === null) {
    return;
  }
  expect(box.width, `${label} should have a non-zero width`).toBeGreaterThan(0);
  expect(box.height, `${label} should have a non-zero height`).toBeGreaterThan(0);
  expect(box.x, `${label} should start at or after the left edge`).toBeGreaterThanOrEqual(
    -tolerance,
  );
  expect(box.y, `${label} should start at or after the top edge`).toBeGreaterThanOrEqual(
    -tolerance,
  );
  expect(box.x + box.width, `${label} should end inside the viewport width`).toBeLessThanOrEqual(
    viewport.width + tolerance,
  );
  expect(box.y + box.height, `${label} should end inside the viewport height`).toBeLessThanOrEqual(
    viewport.height + tolerance,
  );
}

/** Assert the element hit at the locator's centre is the locator or a descendant. */
async function expectNotObstructed(target: Locator, label: string): Promise<void> {
  const obstructed = await target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return top === null || !(top === element || element.contains(top));
  });
  expect(obstructed, `${label} must not be covered by another element`).toBe(false);
}

/**
 * Assert the four secondary links fit inside the viewport, keep the shared
 * 44px touch height and never force a horizontal scroll.
 *
 * The `.hero-secondary-entries` rules only show up in a real browser. The
 * four labels are wider than the old three-link row, so on phones and in the
 * narrow two-column band they wrap onto multiple lines. This helper therefore
 * checks the whole group rather than insisting on one row: every anchor's box
 * stays inside the viewport and the row's own box, each anchor is at least
 * 44px tall, the group wraps onto at least `minRows` lines when the caller
 * pins that, and the document has no sideways overflow. Sizing the group to
 * its max-content instead of the available track would fail these checks.
 */
async function expectSecondaryEntriesFitViewport(
  page: Page,
  minRows = 1,
): Promise<void> {
  const row = page.locator('.hero-secondary-entries');
  await expect(row, 'the secondary lobby row exists').toHaveCount(1);
  const entryIds = [
    'enter-daily',
    'enter-records',
    'enter-achievements',
    'enter-ghosts',
  ] as const;
  const entries = row.locator(
    '[data-testid="enter-daily"], [data-testid="enter-records"], ' +
      '[data-testid="enter-achievements"], [data-testid="enter-ghosts"]',
  );
  await expect(entries, 'the row holds the four secondary entries').toHaveCount(4);
  for (const id of entryIds) {
    await expect(page.getByTestId(id), `${id} renders once`).toHaveCount(1);
  }
  await row.scrollIntoViewIfNeeded();

  const viewport = page.viewportSize();
  expect(viewport, 'viewport size should be available').not.toBeNull();
  if (viewport === null) {
    return;
  }

  const boxes = await entries.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        height: rect.height,
      };
    }),
  );
  expect(boxes, 'the four secondary entries render a box').toHaveLength(4);
  for (const [index, box] of boxes.entries()) {
    expect(
      box.height,
      `secondary entry ${index} touch height`,
    ).toBeGreaterThanOrEqual(44);
    expect(
      box.left,
      `secondary entry ${index} starts inside the viewport`,
    ).toBeGreaterThanOrEqual(-0.5);
    expect(
      box.right,
      `secondary entry ${index} ends inside the viewport width`,
    ).toBeLessThanOrEqual(viewport.width + 0.5);
  }

  const rowBox = await row.boundingBox();
  expect(rowBox, 'the secondary row renders a box').not.toBeNull();
  if (rowBox === null) {
    return;
  }
  expect(rowBox.x, 'the row starts inside the viewport').toBeGreaterThanOrEqual(-0.5);
  expect(
    rowBox.x + rowBox.width,
    'the row ends inside the viewport width',
  ).toBeLessThanOrEqual(viewport.width + 0.5);
  // Every anchor sits inside the row's own box, so a wrapped entry cannot spill
  // sideways into the next visual section or below the section at 320px.
  for (const [index, box] of boxes.entries()) {
    expect(
      box.left,
      `secondary entry ${index} stays inside the row's left`,
    ).toBeGreaterThanOrEqual(rowBox.x - 0.5);
    expect(
      box.right,
      `secondary entry ${index} stays inside the row's right`,
    ).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
    expect(
      box.top,
      `secondary entry ${index} stays inside the row's top`,
    ).toBeGreaterThanOrEqual(rowBox.y - 0.5);
    expect(
      box.bottom,
      `secondary entry ${index} stays inside the row's bottom`,
    ).toBeLessThanOrEqual(rowBox.y + rowBox.height + 0.5);
  }

  // Count separate visual lines by clustering tops that differ by more than a
  // subpixel. At 320px the caller requires at least two lines, so a future
  // change that squeezes the four labels back into one line cannot pass just
  // because it still happens to fit.
  const sortedTops = boxes.map((box) => box.top).sort((a, b) => a - b);
  let rows = 0;
  let previousTop: number | null = null;
  for (const top of sortedTops) {
    if (previousTop === null || top - previousTop > 1) {
      rows += 1;
    }
    previousTop = top;
  }
  expect(
    rows,
    'the secondary entries wrap onto the expected number of lines',
  ).toBeGreaterThanOrEqual(minRows);

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollWidth,
    'the secondary entries must not force horizontal scrolling',
  ).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

/**
 * Shared framework mobile case for the Chromium `mobile` project and the
 * WebKit `mobile-webkit` project. Keeping the assertions here means the touch
 * interaction is verified once and executed by both engines instead of being
 * copied into a second spec.
 *
 * The tap result is awaited with the blank scene's deterministic settle loop:
 * the readout must stay on the tapped canvas point with no trail left for
 * several consecutive samples. A wall-clock poll can pass on one lucky frame
 * and fail on a cold CI start (issue #117), so it is not used here. The wait is
 * still wrapped with the tap diagnostics so a failure reports whether the tap
 * reached the canvas, whether the readout moved and whether the frame loop
 * advanced instead of only a timeout.
 */
export function defineFrameworkMobileCases(): void {
  test.describe('mobile shell', () => {
    test('hub and blank canvas fit a phone viewport', async ({ page }) => {
      await installFrameworkTapProbe(page);
      await page.goto('/');
      await expect(page.getByTestId('game-card-blank')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        (await page.evaluate(() => window.innerWidth)) + 1,
      );

      await openBlankGame(page);
      const box = await canvasBox(page);
      const stage = await page.getByTestId('blank-stage').boundingBox();
      if (!stage) {
        throw new Error('Stage has no bounding box');
      }
      expect(box.width).toBeGreaterThan(280);
      expect(box.width).toBeLessThanOrEqual(stage.width);
      expect(stage.height).toBeGreaterThanOrEqual(300);
      expect(stage.height).toBeLessThanOrEqual(560);

      const targetX = box.x + box.width * 0.25;
      const targetY = box.y + box.height * 0.7;
      const target: FrameworkTapTarget = {
        viewportX: targetX,
        viewportY: targetY,
        localX: targetX - box.x,
        localY: targetY - box.y,
        tolerance: TAP_TOLERANCE,
      };

      const baseline = (await readFrameworkTapPageSnapshot(page)).readout;
      const probeBefore = await readFrameworkTapProbe(page);
      const startedAt = Date.now();
      let tapError: string | null = null;
      try {
        await page.touchscreen.tap(targetX, targetY);
      } catch (error) {
        tapError = errorMessage(error);
      }
      try {
        await waitForBlankSettled(
          page,
          { x: target.localX, y: target.localY },
          { tolerance: TAP_TOLERANCE },
        );
      } catch (error) {
        // A closed/crashed page makes collection throw too; keep the original
        // settle error (which names the last readout) and say that diagnostics
        // could not be collected.
        let diagnosticMessage: string;
        try {
          const diagnostics = await collectFrameworkTapDiagnostics(page, {
            target,
            canvas: box,
            baseline,
            probeBefore,
            elapsedMs: Date.now() - startedAt,
            tapError,
          });
          diagnosticMessage = formatFrameworkTapDiagnostics(diagnostics);
        } catch (collectionError) {
          diagnosticMessage = `诊断采集失败: ${errorMessage(collectionError)}`;
        }
        throw new Error(`${diagnosticMessage}\n\n原始断言错误: ${errorMessage(error)}`, {
          cause: error,
        });
      }

      // Falsifiable wiring check: the success path must prove the probe really
      // saw the tap. Without this, a probe that stopped counting would still
      // pass every test and only produce a wrong failure message later.
      const probeAfter = await readFrameworkTapProbe(page);
      const canvasHits =
        probeAfter.canvasPointerDown +
        probeAfter.canvasTouchStart -
        (probeBefore.canvasPointerDown + probeBefore.canvasTouchStart);
      expect(canvasHits, 'tap 探针应记录到 canvas 上的 pointerdown/touchstart').toBeGreaterThan(0);
      expect(probeAfter.lastPointerDown?.target ?? probeAfter.lastTouchStart?.target).toBe(
        'game-canvas',
      );

      await expect(page.getByTestId('input-mode')).toHaveText('指针 / 触屏');

      await page.getByTestId('reset').tap();
      await expect(page.getByTestId('game-status')).toHaveText('位置已重置');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        (await page.evaluate(() => window.innerWidth)) + 1,
      );

      // The narrowest supported phone width, exercised by both the Chromium
      // `mobile` project and the WebKit `mobile-webkit` project. This is a step
      // of the shared case, not a separate test, so the documented Playwright
      // manifest counts do not move when the narrow lobby assertions change.
      // The case title stays because the flake guard matches it by name. The
      // hub under test is the production lobby built from #1140, which
      // reverses the #430 narrow ordering so the copy and CTA come first.
      await test.step('zhen-sha lobby at 320x640', async () => {
        await page.setViewportSize({ width: 320, height: 640 });
        expect(page.viewportSize()).toEqual({ width: 320, height: 640 });
        await page.goto('/');
        expect(
          await page.evaluate(() => window.scrollY),
          'the page should start unscrolled',
        ).toBe(0);

        // Issue #1140 reverses the #430 narrow order: the arcade copy and its
        // single primary CTA come first, so the zhen-sha CTA must be fully
        // visible on the 320x640 first screen at scrollY=0. The 435px featured
        // card follows the copy and is checked after scrolling.
        const cta = page.getByTestId('enter-zhen-sha');
        await expect(cta).toHaveCount(1);
        await expect(cta).toBeVisible();
        await expect(cta).toHaveAttribute('href', '#/games/zhen-sha');
        await expectFullyInViewport(page, cta, 'the zhen-sha CTA on the first screen');
        await expectNotObstructed(cta, 'the hero CTA');
        const ctaBox = await cta.boundingBox();
        expect(ctaBox, 'the hero CTA should render a box').not.toBeNull();
        expect(ctaBox!.height, 'the hero CTA touch height').toBeGreaterThanOrEqual(44);

        // Pin the narrow-layout rule that gives the single primary CTA its own
        // full-width row (`.hero-actions .button--primary { flex: 1 1 100% }`).
        // Without it the CTA drops into the three-column row at ~91px wide and
        // its label wraps to a ~92.64px-tall button, which still passes the
        // first-screen, >=44px and no-overflow checks above. The width and
        // single-line height assertions are what make that regression red.
        expect(
          ctaBox!.width,
          'the primary CTA should span the hero actions row at 320px',
        ).toBeGreaterThan(250);
        expect(
          ctaBox!.height,
          'the primary CTA label should stay on one line at 320px',
        ).toBeLessThan(60);

        // The hero padding and hero-actions margin are first-screen rhythm
        // tweaks, not acceptance requirements: whether the opening fits is
        // already pinned by the in-viewport, touch-height and no-overflow
        // assertions above, so no separate numeric assertion tracks them.

        // Issue #1134 moves the four-link secondary row above the featured
        // card, so the ghost-wall entry is fully inside the 320x640 first
        // screen at scrollY=0 instead of waiting below the card.
        const ghostsEntry = page.getByTestId('enter-ghosts');
        await expect(ghostsEntry).toHaveCount(1);
        await expect(ghostsEntry).toBeVisible();
        await expect(ghostsEntry).toHaveAttribute('href', '#/ghosts');
        await expectFullyInViewport(
          page,
          ghostsEntry,
          'the ghost-wall entry on the 320x640 first screen',
        );
        await expectNotObstructed(ghostsEntry, 'the ghost-wall entry');
        expect(
          await page.evaluate(() => window.scrollY),
          'the first-screen check should not scroll the lobby',
        ).toBe(0);

        // Every CTA in the opening keeps the shared 44px touch target. Pin the
        // expected seven entries (primary, online room, blank, daily, records,
        // achievements and ghosts) so a vanished hero button cannot make this
        // loop pass vacuously.
        const heroButtons = page.locator('.hero .button');
        await expect(heroButtons).toHaveCount(7);
        for (let index = 0; index < (await heroButtons.count()); index += 1) {
          const button = heroButtons.nth(index);
          const box = await button.boundingBox();
          expect(box, `hero CTA ${index} should render a box`).not.toBeNull();
          expect(box!.height, `hero CTA ${index} touch height`).toBeGreaterThanOrEqual(44);
        }

        // The secondary group fits the phone viewport and the 900px two-column
        // hero where its visual track narrows (#1134). At 320px the four labels
        // must wrap onto at least two lines instead of scrolling sideways.
        await expectSecondaryEntriesFitViewport(page, 2);
        const phoneViewport = page.viewportSize();
        await page.setViewportSize({ width: 900, height: 900 });
        await page.waitForFunction(() => window.innerWidth === 900);
        await expectSecondaryEntriesFitViewport(page);
        if (phoneViewport !== null) {
          await page.setViewportSize(phoneViewport);
          await page.waitForFunction(
            (width) => window.innerWidth === width,
            phoneViewport.width,
          );
        }

        const card = page.getByTestId('game-card-zhen-sha');
        await expect(card).toHaveCount(1);
        await expect(card).toHaveClass(/game-card--feature/);
        await expect(card).toBeVisible();
        await card.scrollIntoViewIfNeeded();
        // 1px tolerance for Chromium's sub-pixel scroll remainder.
        await expectFullyInViewport(
          page,
          card,
          'the zhen-sha featured card after scrolling',
          1,
        );
        await expectNotObstructed(card, 'the zhen-sha featured card');

        // Only zhen-sha is promoted: the hero carries exactly one primary button.
        const primaryButtons = page.locator('.hero .button--primary');
        await expect(primaryButtons).toHaveCount(1);
        expect(
          await primaryButtons.evaluate((element) => element.getAttribute('data-testid')),
        ).toBe('enter-zhen-sha');

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        // The 1px tolerance matches the two existing phone overflow checks in
        // this case; WebKit can round subpixel layout to a different integer.
        expect(
          overflow.scrollWidth,
          'the lobby must not scroll horizontally at 320px',
        ).toBeLessThanOrEqual(overflow.clientWidth + 1);

        for (const id of GRID_GAME_IDS) {
          const entry = page.locator(`.game-grid [data-testid="game-card-${id}"]`);
          await expect(entry, `grid entry ${id} should appear exactly once`).toHaveCount(1);
          await expect(entry, `grid entry ${id} should link to its game`).toHaveAttribute(
            'href',
            `#/games/${id}`,
          );
          await expect(entry, `grid entry ${id} should render visible`).toBeVisible();
        }
      });
    });
  });
}
