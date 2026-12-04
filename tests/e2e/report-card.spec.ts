import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  MINESWEEPER_WIN_CELL_TEST_ID,
  SHARED_SAVE_SCENARIOS,
  ZHEN_SHA_SAVE_SCENARIO,
  type ReportCardScenario,
} from './report-card-cases';
import { playFixedWin } from './zhen-sha-helpers';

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
 * Zhen Sha is deliberately the only game without the shared save action: the
 * fixed-win duel must keep exactly its original "保存战绩符" button and must not
 * grow a second shared "保存战报" button.
 */

/** The two layouts the report-card contract promises to support. */
const VIEWPORTS = {
  desktop: { width: 1440, height: 1000 },
  phone: { width: 320, height: 640 },
} as const;

/** Settlement waits include the Phaser scene boot on a cold CI container. */
const SETTLE_TIMEOUT = 20_000;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Wait until a game has mounted and installed its debug seam. */
async function waitForDebugGame(page: Page, gameId: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const api = (window as unknown as { __playground?: { gameId?: string } })
            .__playground;
          return api?.gameId ?? null;
        }),
      { timeout: SETTLE_TIMEOUT },
    )
    .toBe(gameId);
}

/**
 * Drive the deterministic debug URL to its settlement.
 *
 * Every step below is a fixed input, not a timing-sensitive loop: the snake
 * turns up once, 2048 slides left once, Minesweeper reveals the one winning
 * cell, Zhen Sha runs the shared fixed-win sequence, and Tetris / Breakout
 * settle from their debug state without further play.
 */
async function settleScenario(page: Page, scenario: ReportCardScenario): Promise<void> {
  await page.goto(scenario.debugUrl);
  await waitForDebugGame(page, scenario.gameId);

  switch (scenario.gameId) {
    case 'snake':
      await expect(page.locator('[data-testid="snake-board"] canvas')).toBeVisible();
      await page
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      await page.keyboard.press('ArrowUp');
      break;
    case 'tetris':
      // The debug board already covers the spawn rows, so the mount is over.
      await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
      break;
    case '2048':
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
      await page
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      await page.keyboard.press('ArrowLeft');
      break;
    case 'breakout':
      // One life plus a ball below the paddle: the first fixed step misses.
      await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
      break;
    case 'minesweeper':
      await expect(page.locator('[data-cell]')).toHaveCount(81);
      await page.getByTestId(MINESWEEPER_WIN_CELL_TEST_ID).click();
      break;
    case 'zhen-sha': {
      await playFixedWin(page);
      break;
    }
  }

  await expect(page.getByTestId('overlay-title')).toHaveText(
    scenario.settlementTitle,
    { timeout: SETTLE_TIMEOUT },
  );
  await expect(page.locator(scenario.primaryEvidence.selector)).toContainText(
    scenario.primaryEvidence.text,
  );
}

/**
 * Assert the save button is wholly inside the given viewport, keeps the 44px
 * touch target, actually receives the pointer at its centre, and that the page
 * has no horizontal scroll.
 */
async function expectSaveButtonLayout(
  page: Page,
  scenario: ReportCardScenario,
  viewport: { readonly width: number; readonly height: number },
): Promise<void> {
  const button = page.locator(scenario.saveButtonSelector);
  await expect(button).toHaveCount(1);
  await expect(button).toBeVisible();
  await expect(button).toContainText(scenario.saveButtonLabel);

  const box = await button.boundingBox();
  if (box === null) {
    throw new Error(`${scenario.gameId} save button has no bounding box`);
  }

  const label = `${scenario.gameId} @ ${viewport.width}x${viewport.height}`;
  expect(box.height, `${label}: save button height`).toBeGreaterThanOrEqual(44);
  expect(box.x, `${label}: save button left edge`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${label}: save button top edge`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label}: save button right edge`).toBeLessThanOrEqual(
    viewport.width + 0.5,
  );
  expect(box.y + box.height, `${label}: save button bottom edge`).toBeLessThanOrEqual(
    viewport.height + 0.5,
  );

  // A sticky header or an ancestor's overflow could cover a button whose
  // rectangle is technically inside the viewport; hit-testing its centre is
  // what proves it is actually reachable.
  const hitLabel = await page.evaluate(
    ({ x, y }) => {
      const element = document.elementFromPoint(x, y);
      return element?.closest('button')?.textContent?.trim() ?? null;
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  expect(hitLabel, `${label}: save button hit test`).toBe(scenario.saveButtonLabel);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${label}: page should not scroll horizontally`).toBeLessThanOrEqual(
    1,
  );
}

/** Read the downloaded PNG and prove its IHDR declares a 1080x1440 image. */
function expectReportCardPng(png: Buffer): void {
  expect(png.byteLength).toBeGreaterThan(24);
  expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
  expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
  expect(png.readUInt32BE(16)).toBe(1080);
  expect(png.readUInt32BE(20)).toBe(1440);
}

/** Click the real save button and return the bytes of the browser download. */
async function downloadReportCard(
  page: Page,
  scenario: ReportCardScenario,
): Promise<Buffer> {
  const button = page.locator(scenario.saveButtonSelector);
  const downloadPromise = page.waitForEvent('download');
  await button.click();
  const download = await downloadPromise;

  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(
    new RegExp(`^report-card-${scenario.gameId}-\\d+\\.png$`),
  );

  const downloadPath = await download.path();
  if (downloadPath === null) {
    throw new Error(`${scenario.gameId} download has no local path`);
  }
  return readFileSync(downloadPath);
}

test.describe('desktop report card', () => {
  for (const scenario of SHARED_SAVE_SCENARIOS) {
    test(`${scenario.gameId}: saves a real 1080x1440 PNG and stays tappable at 320x640`, async ({
      page,
    }) => {
      await page.setViewportSize(VIEWPORTS.desktop);
      await settleScenario(page, scenario);

      // Five shared games carry exactly one shared action and no legacy seal.
      await expect(page.locator('[data-testid="report-save-action"]')).toHaveCount(1);
      await expect(page.locator('[data-testid="overlay-save-seal"]')).toHaveCount(0);
      await expectSaveButtonLayout(page, scenario, VIEWPORTS.desktop);

      const png = await downloadReportCard(page, scenario);
      expectReportCardPng(png);

      // The same settlement must remain usable after the layout collapses to
      // the narrowest supported phone width.
      await page.setViewportSize(VIEWPORTS.phone);
      await expect(page.getByTestId('overlay-title')).toHaveText(
        scenario.settlementTitle,
      );
      await expectSaveButtonLayout(page, scenario, VIEWPORTS.phone);
    });
  }

  test('zhen-sha keeps its original 保存战绩符 and has no second save button', async ({
    page,
  }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    await settleScenario(page, ZHEN_SHA_SAVE_SCENARIO);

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
