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
  expect(box.x, `${label} should start at or after the left edge`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${label} should start at or after the top edge`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label} should end inside the viewport width`).toBeLessThanOrEqual(
    viewport.width,
  );
  expect(box.y + box.height, `${label} should end inside the viewport height`).toBeLessThanOrEqual(
    viewport.height,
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
      // hub under test is the production lobby built from #430.
      await test.step('zhen-sha lobby at 320x640', async () => {
        await page.setViewportSize({ width: 320, height: 640 });
        expect(page.viewportSize()).toEqual({ width: 320, height: 640 });
        await page.goto('/');
        expect(
          await page.evaluate(() => window.scrollY),
          'the page should start unscrolled',
        ).toBe(0);

        const card = page.getByTestId('game-card-zhen-sha');
        await expect(card).toHaveCount(1);
        await expect(card).toHaveClass(/game-card--feature/);
        await expect(card).toBeVisible();
        await expectFullyInViewport(
          page,
          card,
          'the zhen-sha featured card on the first screen',
        );
        await expectNotObstructed(card, 'the zhen-sha featured card');

        // The 战绩册 entry sits under the featured card in the same visual
        // column, so it must share the unscrolled 320x640 first screen with
        // the card and remain a real, focusable link.
        const recordsEntry = page.getByTestId('enter-records');
        await expect(recordsEntry, 'the records entry should appear once').toHaveCount(1);
        await expect(
          recordsEntry,
          'the records entry should link to the records route',
        ).toHaveAttribute('href', '#/records');
        await expect(recordsEntry).toBeVisible();
        await expectFullyInViewport(
          page,
          recordsEntry,
          'the records entry on the first screen',
        );
        await expectNotObstructed(recordsEntry, 'the records entry');
        await recordsEntry.focus();
        await expect(
          recordsEntry,
          'the records entry should take keyboard focus',
        ).toBeFocused();
        expect(
          await page.evaluate(() => window.scrollY),
          'checking the entry must not scroll the lobby',
        ).toBe(0);

        // At the <=860px breakpoint #430 orders the featured visual above the
        // hero copy. The card and the records entry fill the first screen; the
        // hero copy then follows, so the CTA sits outside the first screen at
        // scrollY=0. Issue #252's human acceptance asks for the featured card
        // inside the first screen and a CTA that is visible, linked and
        // unobstructed; the scroll below proves the CTA can be scrolled fully
        // into view and is hit-testable, not that it starts in the first
        // screen. Moving the CTA into the first screen is a #430 narrow-layout
        // change outside this test-only task.
        const cta = page.getByTestId('enter-zhen-sha');
        await expect(cta).toBeVisible();
        await expect(cta).toHaveAttribute('href', '#/games/zhen-sha');
        await cta.scrollIntoViewIfNeeded();
        await expect(cta).toBeInViewport({ ratio: 1 });
        await expectNotObstructed(cta, 'the hero CTA');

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
