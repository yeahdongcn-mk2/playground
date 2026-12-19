import { expect, test } from './fixtures';
import {
  BALL_UNDER_FIRST_BRICK,
  DIFFICULTY_KEY,
  difficultyButton,
  expectNoHorizontalOverflow,
  openBreakout,
  readState,
  readStoredBestScore,
  seedBreakoutBestScores,
  startGame,
} from './breakout-helpers';
import { endTouch, moveTouch, startTouch } from './touch-input';

/**
 * Shared breakout phone cases for the Chromium `mobile` project and the WebKit
 * `mobile-webkit` project. The paddle drag and no-horizontal-overflow checks
 * run on both engines; the two project entries only wire this module in, so
 * they cannot drift.
 */
export function defineBreakoutMobileCases(): void {
  test.describe('breakout on a phone viewport', () => {
    test('touch drags the paddle and the page does not overflow', async ({ page }) => {
      await openBreakout(page);
      await expectNoHorizontalOverflow(page);
      await expect(page.getByTestId('touch-hint')).toBeVisible();
      await expect(page.getByTestId('lives')).toHaveText('3');

      await page
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');

      const board = page.getByTestId('breakout-board');
      const box = await board.boundingBox();
      expect(box).not.toBeNull();
      const x = box?.x ?? 0;
      const y = box?.y ?? 0;
      const width = box?.width ?? 0;
      const height = box?.height ?? 0;

      // Touch pointer events, not a mouse drag: the shared helper dispatches
      // the pointerdown / pointermove / pointerup sequence a finger produces on
      // both engines. The drag starts on the left and ends on the right, so the
      // paddle must follow to the right half of the court.
      const touchY = y + height * 0.82;
      const drag = await startTouch(page, { x: x + width * 0.15, y: touchY });
      await moveTouch(drag, { x: x + width * 0.5, y: touchY });
      await moveTouch(drag, { x: x + width * 0.88, y: touchY });
      await endTouch(drag);

      await expect
        .poll(async () => (await readState(page)).paddle.x)
        .toBeGreaterThan(320);
      await expectNoHorizontalOverflow(page);
    });

    test('selects a difficulty on a 320px screen and keeps it after reload', async ({
      page,
    }) => {
      // Seed easy and hard so the default normal tier proves both that a
      // missing record shows 0 and that other tiers' records never leak. The
      // hard tier starts at 5 so the deterministic 10-point hit can beat it.
      await seedBreakoutBestScores(page, { easy: 120, hard: 5 });
      await openBreakout(page, { seed: 99 });
      await page.setViewportSize({ width: 320, height: 640 });
      const selector = page.getByTestId('difficulty-selector');
      await selector.scrollIntoViewIfNeeded();
      await expect(selector).toBeVisible();
      await expect(selector.locator('[data-difficulty="easy"]')).toHaveText('简单');
      await expect(selector.locator('[data-difficulty="normal"]')).toHaveText('普通');
      await expect(selector.locator('[data-difficulty="hard"]')).toHaveText('困难');
      await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(page.getByTestId('best')).toHaveText('0');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      const initial = await readState(page);
      expect(initial.lives).toBe(3);
      expect(initial.paddle.width).toBe(96);
      await expectNoHorizontalOverflow(page);

      for (const tier of ['easy', 'normal', 'hard'] as const) {
        const box = await difficultyButton(page, tier).boundingBox();
        expect(box, `${tier} button should render`).not.toBeNull();
        expect(box?.height ?? 0, `${tier} touch target`).toBeGreaterThanOrEqual(44);
      }

      await difficultyButton(page, 'hard').tap();
      await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('best')).toHaveText('5');
      await expect(page.getByTestId('lives')).toHaveText('2');
      const hard = await readState(page);
      expect(hard).toMatchObject({ status: 'ready', score: 0, lives: 2, ballSpeed: 380 });
      expect(hard.paddle.width).toBe(72);
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('hard');
      await expectNoHorizontalOverflow(page);

      // Switching to the unrecorded normal tier shows 0, then switching back
      // restores the hard record.
      await difficultyButton(page, 'normal').tap();
      await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('best')).toHaveText('0');
      await difficultyButton(page, 'hard').tap();
      await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('best')).toHaveText('5');
      await expectNoHorizontalOverflow(page);

      await page.reload();
      await expect(page.getByTestId('breakout-game')).toBeVisible();
      await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
      const reloaded = page.getByTestId('difficulty-selector');
      await reloaded.scrollIntoViewIfNeeded();
      await expect(reloaded.locator('[data-difficulty="hard"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(reloaded.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(page.getByTestId('lives')).toHaveText('2');
      await expect(page.getByTestId('best')).toHaveText('5');
      expect(await readStoredBestScore(page, 'hard')).toBe('5');
      expect(await readStoredBestScore(page, 'easy')).toBe('120');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      const reopened = await readState(page);
      expect(reopened).toMatchObject({ status: 'ready', lives: 2, ballSpeed: 380 });
      expect(reopened.paddle.width).toBe(72);
      await expectNoHorizontalOverflow(page);

      // Restarting keeps the selected tier and its pacing.
      await startGame(page);
      await page.getByTestId('restart-button').click();
      await expect
        .poll(async () => (await readState(page)).status)
        .toBe('running');
      const restarted = await readState(page);
      expect(restarted).toMatchObject({ lives: 2, ballSpeed: 380 });
      expect(restarted.paddle.width).toBe(72);
      await expect(reloaded.locator('[data-difficulty="hard"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('hard');
      await expectNoHorizontalOverflow(page);

      // A deterministic 10-point hit strictly beats the hard-tier record of 5:
      // the HUD updates immediately, only hard's key is written, and the new
      // record survives a reload without the seed overwriting it. The restart
      // above saved a running round, so the reopened debug opening offers the
      // resume choice first; discard it to start the fresh hard-tier round.
      await openBreakout(page, {
        bricks: [
          { row: 0, col: 0 },
          { row: 0, col: 1 },
        ],
        ball: BALL_UNDER_FIRST_BRICK,
      });
      await expect(page.getByTestId('overlay-title')).toHaveText('击碎整面砖墙');
      await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
      await page.getByTestId('run-discard').click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('score')).toHaveText('10');
      await expect(page.getByTestId('best')).toHaveText('10');
      await expect.poll(() => readStoredBestScore(page, 'hard')).toBe('10');
      expect(await readStoredBestScore(page, 'easy')).toBe('120');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await page.reload();
      await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
      // The unfinished hard-tier round was saved on blur; resume it and check
      // the restored score, difficulty and pacing instead of the debug opening.
      await expect(page.getByTestId('overlay-title')).toHaveText('击碎整面砖墙');
      await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
      await expect(page.getByTestId('run-discard')).toHaveText('重新开始');
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await expect(page.getByTestId('score')).toHaveText('10');
      await expect(page.getByTestId('best')).toHaveText('10');
      const resumed = await readState(page);
      expect(resumed).toMatchObject({ status: 'running', score: 10, lives: 2, ballSpeed: 380 });
      expect(resumed.paddle.width).toBe(72);
      await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => readStoredBestScore(page, 'hard')).toBe('10');
      expect(await readStoredBestScore(page, 'easy')).toBe('120');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      await expectNoHorizontalOverflow(page);
    });
  });
}
