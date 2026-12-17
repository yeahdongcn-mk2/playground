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
  expectReportPageLayout,
  expectSaveButtonLayout,
  openReportDeepLink,
  settleScenario,
} from './report-card-page';

/**
 * Shared report-card phone cases for the Chromium `mobile` project and the
 * WebKit `mobile-webkit` project.
 *
 * Both engines run the same shared settlements (including both 2048 new-record
 * and no-moves variants, with real 1080x1440 PNG downloads and the 320x640
 * save-button screen), Zhen Sha's single legacy save control, the five legal
 * and eleven unusable deep links, and the narrow deep-link layout. The two
 * project entries only wire this module in, so Chromium and WebKit cannot drift
 * into separately maintained copies.
 */
export function defineReportCardMobileCases(): void {
  test.describe('report card on a phone viewport', () => {
    for (const scenario of SHARED_SAVE_SCENARIOS) {
      for (const settlement of scenario.settlements) {
        test(`${scenario.gameId} (${settlement.id}): one save action downloads a real 1080x1440 PNG and stays tappable at 320x640`, async ({
          page,
        }) => {
          const viewport = page.viewportSize();
          if (viewport === null) {
            throw new Error('the phone project should expose a viewport');
          }

          await settleScenario(page, scenario, settlement);

          // The shared action is the only save control on the five shared games.
          await expect(page.locator('[data-testid="report-save-action"]')).toHaveCount(1);
          await expect(page.locator('[data-testid="overlay-save-seal"]')).toHaveCount(0);
          await expectSaveButtonLayout(page, scenario, viewport);

          const png = await downloadReportCard(page, scenario);
          expectReportCardPng(png);

          // The settlement must stay usable at the narrowest supported width.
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

      // The legacy control still meets the phone touch target.
      const box = await page.getByTestId('overlay-save-seal').boundingBox();
      if (box === null) {
        throw new Error('zhen-sha save seal has no bounding box');
      }
      expect(box.height).toBeGreaterThanOrEqual(44);
    });

    for (const scenario of REPORT_DEEP_LINK_SCENARIOS) {
      test(`${scenario.gameId}: renders the shared card at #/report/<game>/<code>`, async ({
        page,
      }) => {
        await openReportDeepLink(page, scenario.hash);
        await expectReportCardPage(page, scenario);
      });
    }

    for (const errorCase of REPORT_DEEP_LINK_ERROR_CASES) {
      test(`${errorCase.reason}: ${errorCase.description}`, async ({ page }) => {
        await openReportDeepLink(page, errorCase.hash);
        await expectReportPageError(page, errorCase);
      });
    }

    test.describe('at the 320x640 minimum viewport', () => {
      test('legal deep links keep the card canvas and both actions inside the width', async ({
        page,
      }) => {
        await page.setViewportSize(REPORT_CARD_VIEWPORTS.phone);
        for (const scenario of REPORT_DEEP_LINK_SCENARIOS) {
          await openReportDeepLink(page, scenario.hash);
          await expectReportCardPage(page, scenario);
          await expectReportPageLayout(page, REPORT_CARD_VIEWPORTS.phone);
        }
      });

      test('unusable deep links keep the home action tappable', async ({ page }) => {
        await page.setViewportSize(REPORT_CARD_VIEWPORTS.phone);
        for (const errorCase of REPORT_DEEP_LINK_ERROR_CASES) {
          await openReportDeepLink(page, errorCase.hash);
          await expectReportPageError(page, errorCase);
          await expectReportPageLayout(page, REPORT_CARD_VIEWPORTS.phone);
        }
      });
    });
  });
}
