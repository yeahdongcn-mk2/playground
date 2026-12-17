import { expect, test } from './fixtures';
import {
  countTiles,
  DIFFICULTY_KEY,
  difficultyButton,
  expectNoHorizontalOverflow,
  MERGE_BOARD,
  NEAR_STUCK_BOARD,
  open2048,
  readState,
  readStatus,
  readStoredBestScore,
  readStoredLegacyBestScore,
  seed2048BestScores,
  startGame,
} from './2048-helpers';
import { endTouch, moveTouch, startTouch } from './touch-input';

/**
 * Shared 2048 phone cases for the Chromium `mobile` project and the WebKit
 * `mobile-webkit` project. The swipe-to-start / merge / score assertion runs on
 * both engines; the two project entries only wire this module in, so they
 * cannot drift.
 */
export function define2048MobileCases(): void {
  test.describe('2048 on a phone viewport', () => {
    test('swipes from the ready overlay to start, merge and score', async ({ page }) => {
      await open2048(page, { board: MERGE_BOARD });
      await expectNoHorizontalOverflow(page);
      await expect(page.getByTestId('swipe-hint')).toBeVisible();

      const board = page.getByTestId('2048-board');
      const box = await board.boundingBox();
      expect(box).not.toBeNull();
      const startX = (box?.x ?? 0) + 12;
      const endX = startX + 108;
      const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;

      // Touch pointer events, not a mouse drag: the shared helper dispatches
      // the pointerdown / pointermove / pointerup sequence a finger produces on
      // both engines. The swipe starts on the overlay backdrop beside the card,
      // so it also covers swipe-to-start; the overlay bubbles the events up to
      // the stage listener while it is still visible.
      const swipe = await startTouch(page, { x: startX, y });
      await moveTouch(swipe, { x: startX + 54, y });
      await moveTouch(swipe, { x: endX, y });
      await endTouch(swipe);

      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('score')).toHaveText('8');
      await expect.poll(async () => (await readState(page)).board[0]?.[3]).toBe(4);
      await expectNoHorizontalOverflow(page);
    });

    test('shows the new-record settlement after a run ends with no moves', async ({
      page,
    }) => {
      await open2048(page, { board: NEAR_STUCK_BOARD });
      await startGame(page);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(() => readStatus(page)).toBe('gameover');
      await expect(page.getByTestId('overlay-title')).toHaveText('新纪录！');
      await expect(page.getByTestId('overlay-body')).toHaveText('这局刷新了你的最高分。');
      await expect(page.getByTestId('overlay-score')).toHaveText(
        '本局 4 分 · 最高 4 分 · 最大方块 16',
      );
      await expect(page.getByTestId('status')).toHaveText('已结束');
      await expectNoHorizontalOverflow(page);
    });

    test('shows the no-moves settlement when the current tier record is higher', async ({
      page,
    }) => {
      await seed2048BestScores(page, { normal: 64 });
      await open2048(page, { board: NEAR_STUCK_BOARD });
      await startGame(page);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(() => readStatus(page)).toBe('gameover');
      await expect(page.getByTestId('overlay-title')).toHaveText('无路可走');
      await expect(page.getByTestId('overlay-body')).toHaveText(
        '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
      );
      await expect(page.getByTestId('overlay-score')).toHaveText(
        '本局 4 分 · 最高 64 分 · 最大方块 16',
      );
      await expect(page.getByTestId('best')).toHaveText('64');
      await expect(page.getByTestId('status')).toHaveText('已结束');
      await expectNoHorizontalOverflow(page);
    });

    test('selects a difficulty on a 320px screen and keeps it after reload', async ({
      page,
    }) => {
      await open2048(page, { seed: 135 });
      await page.setViewportSize({ width: 320, height: 640 });
      const selector = page.getByTestId('difficulty-selector');
      await selector.scrollIntoViewIfNeeded();
      await expect(selector).toBeVisible();
      await expect(selector.locator('[data-difficulty="easy"]')).toHaveText('简单');
      await expect(selector.locator('[data-difficulty="normal"]')).toHaveText('普通');
      await expect(selector.locator('[data-difficulty="hard"]')).toHaveText('困难');
      await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      expect(await countTiles(page)).toBe(2);
      await expectNoHorizontalOverflow(page);

      for (const tier of ['easy', 'normal', 'hard'] as const) {
        const box = await difficultyButton(page, tier).boundingBox();
        expect(box, `${tier} button should render`).not.toBeNull();
        expect(box?.height ?? 0, `${tier} touch target`).toBeGreaterThanOrEqual(44);
      }

      await difficultyButton(page, 'hard').tap();
      await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect.poll(() => countTiles(page)).toBe(3);
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('hard');
      await expectNoHorizontalOverflow(page);

      await page.reload();
      await expect(page.getByTestId('2048-game')).toBeVisible();
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
      await expect.poll(() => readStatus(page)).toBe('playing');
      const reloaded = page.getByTestId('difficulty-selector');
      await reloaded.scrollIntoViewIfNeeded();
      await expect(reloaded.locator('[data-difficulty="hard"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(reloaded.locator('[aria-pressed="true"]')).toHaveCount(1);
      expect(await countTiles(page)).toBe(3);
      await expectNoHorizontalOverflow(page);

      // Restarting keeps the selected tier and its opening tile count.
      await startGame(page);
      await page.keyboard.press('KeyR');
      await expect.poll(() => countTiles(page)).toBe(3);
      await expect(reloaded.locator('[data-difficulty="hard"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('hard');
      await expectNoHorizontalOverflow(page);
    });

    test('shows each tier best on a phone screen, keeps it after reload and records a higher current-tier score', async ({
      page,
    }) => {
      await seed2048BestScores(page, { easy: 5, hard: 90 });
      await open2048(page, { seed: 135 });
      await page.setViewportSize({ width: 320, height: 640 });
      const selector = page.getByTestId('difficulty-selector');
      await selector.scrollIntoViewIfNeeded();
      await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('best')).toHaveText('0');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      expect(await readStoredBestScore(page, 'easy')).toBe('5');
      expect(await readStoredBestScore(page, 'hard')).toBe('90');
      expect(await readStoredLegacyBestScore(page)).toBeNull();
      await expectNoHorizontalOverflow(page);

      await difficultyButton(page, 'hard').tap();
      await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('best')).toHaveText('90');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('status')).toHaveText('准备开始');

      await difficultyButton(page, 'easy').tap();
      await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('best')).toHaveText('5');
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('easy');

      await difficultyButton(page, 'normal').tap();
      await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('best')).toHaveText('0');
      await difficultyButton(page, 'easy').tap();
      await expect(page.getByTestId('best')).toHaveText('5');
      expect(await readStoredBestScore(page, 'easy')).toBe('5');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      expect(await readStoredBestScore(page, 'hard')).toBe('90');

      await page.reload();
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
      const reloaded = page.getByTestId('difficulty-selector');
      await reloaded.scrollIntoViewIfNeeded();
      await expect(reloaded.locator('[data-difficulty="easy"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByTestId('best')).toHaveText('5');
      expect(await readStoredBestScore(page, 'easy')).toBe('5');

      // A deterministic merge scores 8, strictly above easy's 5: the HUD updates
      // immediately, only easy's key is written and the other keys stay untouched.
      await open2048(page, { board: MERGE_BOARD });
      await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('ArrowLeft');
      await expect(page.getByTestId('score')).toHaveText('8');
      await expect(page.getByTestId('best')).toHaveText('8');
      expect(await readStoredBestScore(page, 'easy')).toBe('8');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      expect(await readStoredBestScore(page, 'hard')).toBe('90');
      expect(await readStoredLegacyBestScore(page)).toBeNull();

      await page.reload();
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
      const afterScore = page.getByTestId('difficulty-selector');
      await afterScore.scrollIntoViewIfNeeded();
      await expect(afterScore.locator('[data-difficulty="easy"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByTestId('best')).toHaveText('8');
      expect(await readStoredBestScore(page, 'easy')).toBe('8');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      expect(await readStoredBestScore(page, 'hard')).toBe('90');
      await expectNoHorizontalOverflow(page);
    });
  });
}
