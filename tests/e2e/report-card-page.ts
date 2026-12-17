import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import {
  MINESWEEPER_WIN_CELL_TEST_ID,
  type ReportCardScenario,
  type ReportCardSettlement,
  type ReportDeepLinkErrorCase,
  type ReportDeepLinkScenario,
} from './report-card-cases';
import { seed2048BestScores } from './2048-helpers';
import { playFixedWin } from './zhen-sha-helpers';

/**
 * Shared browser-level report-card helpers.
 *
 * The desktop `report-card.spec.ts` and the phone `report-card-mobile-cases.ts`
 * both drive the same deterministic settlements and the same read-only
 * `#/report/<game>/<code>` deep links. Keeping the waits and the geometry
 * assertions here means the two projects cannot drift into separate copies.
 */

/** The touch-target minimum every report-card action must keep. */
const MIN_TOUCH_TARGET = 44;

/** Settlement waits include the Canvas 2D runtime boot on a cold CI container. */
const SETTLE_TIMEOUT = 20_000;

/** The two layouts the report-card contract promises to support. */
export const REPORT_CARD_VIEWPORTS = {
  desktop: { width: 1440, height: 1000 },
  phone: { width: 320, height: 640 },
} as const;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Visible result copy, matching the three shared card outcomes. */
const RESULT_LABELS: Readonly<Record<ReportDeepLinkScenario['result'], string>> = {
  won: '胜利',
  lost: '失败',
  ended: '结束',
};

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
 * Drive the deterministic debug URL to one of its settlement variants.
 *
 * Every step below is a fixed input, not a timing-sensitive loop: the snake
 * turns up once, 2048 slides left once, Minesweeper reveals the one winning
 * cell, Zhen Sha runs the shared fixed-win sequence, and Tetris / Breakout
 * settle from their debug state without further play. A variant that needs a
 * pre-existing record (2048's no-moves state) seeds storage before navigation.
 */
export async function settleScenario(
  page: Page,
  scenario: ReportCardScenario,
  settlement: ReportCardSettlement,
): Promise<void> {
  if (settlement.seed2048BestScores !== undefined) {
    await seed2048BestScores(page, settlement.seed2048BestScores);
  }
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
    settlement.title,
    { timeout: SETTLE_TIMEOUT },
  );
  if (settlement.body !== undefined) {
    await expect(page.getByTestId('overlay-body')).toHaveText(settlement.body);
  }
  await expect(page.locator(settlement.primaryEvidence.selector)).toContainText(
    settlement.primaryEvidence.text,
  );
  if (settlement.overlayScore !== undefined) {
    await expect(page.getByTestId('overlay-score')).toHaveText(
      settlement.overlayScore,
    );
  }
}

/**
 * Assert the save button is wholly inside the given viewport, keeps the 44px
 * touch target, actually receives the pointer at its centre, and that the page
 * has no horizontal scroll.
 */
export async function expectSaveButtonLayout(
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
  expect(box.height, `${label}: save button height`).toBeGreaterThanOrEqual(
    MIN_TOUCH_TARGET,
  );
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
  expect(hitLabel, `${label}: save button hit test`).toBe(
    scenario.saveButtonLabel,
  );

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${label}: page should not scroll horizontally`).toBeLessThanOrEqual(
    1,
  );
}

/** Read the downloaded PNG and prove its IHDR declares a 1080x1440 image. */
export function expectReportCardPng(png: Buffer): void {
  expect(png.byteLength).toBeGreaterThan(24);
  expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
  expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
  expect(png.readUInt32BE(16)).toBe(1080);
  expect(png.readUInt32BE(20)).toBe(1440);
}

/** Click the real save button and return the bytes of the browser download. */
export async function downloadReportCard(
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

/**
 * Open one `#/report/<game>/<code>` hash and wait for the lazily loaded page.
 *
 * The page module is a separate lazy chunk, so the wait explicitly allows the
 * same cold-container budget as a settlement.
 */
export async function openReportDeepLink(
  page: Page,
  hash: string,
): Promise<void> {
  await page.goto(`/${hash}`);
  await expect(page.locator('#report-title')).toBeVisible({
    timeout: SETTLE_TIMEOUT,
  });
}

/** Assert a legal deep link renders the decoded card and its two actions. */
export async function expectReportCardPage(
  page: Page,
  scenario: ReportDeepLinkScenario,
): Promise<void> {
  const label = scenario.gameId;

  await expect(page.locator('#report-title')).toHaveText(scenario.cardTitle);
  await expect(page.locator('.report-page__result')).toHaveText(
    `结果：${RESULT_LABELS[scenario.result]}`,
  );

  const canvas = page.locator('canvas.report-page__canvas');
  await expect(canvas).toHaveCount(1);
  await expect(canvas).toBeVisible();
  await expect(canvas, `${label}: card backing width`).toHaveAttribute(
    'width',
    '1080',
  );
  await expect(canvas, `${label}: card backing height`).toHaveAttribute(
    'height',
    '1440',
  );
  const ariaLabel = await canvas.getAttribute('aria-label');
  expect(ariaLabel, `${label}: canvas aria-label`).toContain(
    `主数字 ${scenario.primaryNumber}`,
  );

  await expect(
    page.locator('[data-testid="report-play-again"]'),
    `${label}: play-again link`,
  ).toHaveAttribute('href', `#/games/${scenario.gameId}`);
  await expect(
    page.locator('[data-testid="report-home"]'),
    `${label}: home link`,
  ).toHaveAttribute('href', '#/');
}

/** Assert an unusable deep link shows the pinned Chinese error state. */
export async function expectReportPageError(
  page: Page,
  errorCase: ReportDeepLinkErrorCase,
): Promise<void> {
  const label = errorCase.description;

  await expect(page.locator('#report-title')).toHaveText('战报链接不可用');
  await expect(page.locator('.report-page__error-detail')).toHaveText(
    errorCase.message,
  );
  await expect(page.locator('.report-page--error')).toHaveCount(1);
  await expect(page.locator('canvas'), `${label}: no card canvas`).toHaveCount(0);
  await expect(
    page.locator('[data-testid="report-play-again"]'),
    `${label}: no play-again link`,
  ).toHaveCount(0);
  await expect(
    page.locator('[data-testid="report-home"]'),
    `${label}: home link`,
  ).toHaveAttribute('href', '#/');
}

/**
 * Assert the narrow report-page layout contract.
 *
 * The page may scroll vertically and the actions do not have to be on the first
 * screen; what matters is that the card never widens the document, the rendered
 * canvas fits the viewport width, and every rendered action keeps a 44px touch
 * target whose horizontal edges stay inside the viewport. Error pages have no
 * canvas and only the home action; the helper checks whichever actions exist so
 * both page states share one layout contract.
 */
export async function expectReportPageLayout(
  page: Page,
  viewport: { readonly width: number; readonly height: number },
): Promise<void> {
  const label = `${viewport.width}x${viewport.height}`;

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${label}: report page should not scroll horizontally`).toBeLessThanOrEqual(
    1,
  );

  const canvas = page.locator('canvas.report-page__canvas');
  if ((await canvas.count()) > 0) {
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    if (box === null) {
      throw new Error(`${label}: report canvas has no bounding box`);
    }
    expect(box.width, `${label}: canvas rendered width`).toBeGreaterThan(0);
    expect(box.width, `${label}: canvas rendered width`).toBeLessThanOrEqual(
      viewport.width + 0.5,
    );
  }

  await expect(
    page.locator('[data-testid="report-home"]'),
    `${label}: home action`,
  ).toHaveCount(1);

  for (const testId of ['report-play-again', 'report-home'] as const) {
    const action = page.locator(`[data-testid="${testId}"]`);
    if ((await action.count()) === 0) {
      continue;
    }
    const box = await action.boundingBox();
    if (box === null) {
      throw new Error(`${label}: ${testId} has no bounding box`);
    }
    expect(box.height, `${label}: ${testId} height`).toBeGreaterThanOrEqual(
      MIN_TOUCH_TARGET,
    );
    expect(box.x, `${label}: ${testId} left edge`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${label}: ${testId} right edge`).toBeLessThanOrEqual(
      viewport.width + 0.5,
    );
  }
}
