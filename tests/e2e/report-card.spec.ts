import { expect, test } from './fixtures';
import {
  REPORT_DEEP_LINK_ERROR_CASES,
  REPORT_DEEP_LINK_SCENARIOS,
  SHARED_SAVE_SCENARIOS,
  ZHEN_SHA_SAVE_SCENARIO,
} from './report-card-cases';
import {
  REPORT_CARD_VIEWPORTS,
  downloadReportCard,
  expectReportCardPage,
  expectReportCardPng,
  expectReportPageError,
  expectSaveButtonLayout,
  openReportDeepLink,
  settleScenario,
} from './report-card-page';

/**
 * Desktop report-card contract for the six report-summary games.
 *
 * The shared scenario table (`report-card-cases.ts`) owns the deterministic
 * debug URLs and the expected settlement text. This spec drives each debug URL
 * to its settlement, downloads the real PNG from the save button and checks the
 * PNG's IHDR dimensions. It also re-checks the same settlement at the 320x640
 * layout: the save button stays fully inside the viewport with a 44px height and
 * the page keeps no horizontal scroll.
 *
 * The deep-link contract is read-only: the five legal `#/report/<game>/<code>`
 * links must render the decoded card and the two actions, and every unusable
 * link from the error table must show its pinned Chinese error state instead of
 * a canvas.
 *
 * Zhen Sha is deliberately the only game without the shared save action: the
 * fixed-win duel must keep exactly its original "保存战绩符" button and must not
 * grow a second shared "保存战报" button.
 */

test.describe('desktop report card', () => {
  for (const scenario of SHARED_SAVE_SCENARIOS) {
    for (const settlement of scenario.settlements) {
      test(`${scenario.gameId} (${settlement.id}): saves a real 1080x1440 PNG and stays tappable at 320x640`, async ({
        page,
      }) => {
        await page.setViewportSize(REPORT_CARD_VIEWPORTS.desktop);
        await settleScenario(page, scenario, settlement);

        // Five shared games carry exactly one shared action and no legacy seal.
        await expect(page.locator('[data-testid="report-save-action"]')).toHaveCount(1);
        await expect(page.locator('[data-testid="overlay-save-seal"]')).toHaveCount(0);
        await expectSaveButtonLayout(page, scenario, REPORT_CARD_VIEWPORTS.desktop);

        const png = await downloadReportCard(page, scenario);
        expectReportCardPng(png);

        // The same settlement must remain usable after the layout collapses to
        // the narrowest supported phone width.
        await page.setViewportSize(REPORT_CARD_VIEWPORTS.phone);
        await expect(page.getByTestId('overlay-title')).toHaveText(
          settlement.title,
        );
        await expectSaveButtonLayout(page, scenario, REPORT_CARD_VIEWPORTS.phone);
      });
    }
  }

  test('zhen-sha keeps its original 保存战绩符 and has no second save button', async ({
    page,
  }) => {
    await page.setViewportSize(REPORT_CARD_VIEWPORTS.desktop);
    await settleScenario(
      page,
      ZHEN_SHA_SAVE_SCENARIO,
      ZHEN_SHA_SAVE_SCENARIO.settlements[0],
    );

    // The original seal is the only save control; the shared action must not
    // leak into the Zhen Sha settlement.
    await expect(page.getByTestId('overlay-save-seal')).toHaveCount(1);
    await expect(page.getByTestId('overlay-save-seal')).toHaveText('保存战绩符');
    await expect(page.locator('[data-testid="report-save-button"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="report-save-action"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /保存/ })).toHaveCount(1);

    // The legacy control still meets the desktop touch target.
    const box = await page.getByTestId('overlay-save-seal').boundingBox();
    if (box === null) {
      throw new Error('zhen-sha save seal has no bounding box');
    }
    expect(box.height).toBeGreaterThanOrEqual(44);
  });
});

test.describe('desktop report deep link', () => {
  for (const scenario of REPORT_DEEP_LINK_SCENARIOS) {
    test(`${scenario.gameId}: renders the shared card at #/report/<game>/<code>`, async ({
      page,
    }) => {
      await page.setViewportSize(REPORT_CARD_VIEWPORTS.desktop);
      await openReportDeepLink(page, scenario.hash);
      await expectReportCardPage(page, scenario);
    });
  }

  for (const errorCase of REPORT_DEEP_LINK_ERROR_CASES) {
    test(`${errorCase.reason}: ${errorCase.description}`, async ({ page }) => {
      await page.setViewportSize(REPORT_CARD_VIEWPORTS.desktop);
      await openReportDeepLink(page, errorCase.hash);
      await expectReportPageError(page, errorCase);
    });
  }
});
