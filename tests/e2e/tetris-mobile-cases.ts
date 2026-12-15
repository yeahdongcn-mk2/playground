import { expect, test } from './fixtures';
import {
  expectNoHorizontalOverflow,
  lockedCellCount,
  openTetris,
  readState,
  readStatus,
  startGame,
} from './tetris-helpers';

/**
 * Shared tetris phone cases for the Chromium `mobile` project and the WebKit
 * `mobile-webkit` project. Touch buttons, keyboard / touch mixed input and the
 * game-over restart path run against the same assertions on both engines; the
 * two project entries only wire this module in, so they cannot drift.
 */
export function defineTetrisMobileCases(): void {
  test.describe('tetris on a phone viewport', () => {
    test('touch buttons start, move, rotate, pause and drop the piece', async ({ page }) => {
      await openTetris(page, { piece: 'T' });
      await expectNoHorizontalOverflow(page);

      const controls = page.getByTestId('touch-controls');
      await expect(controls).toBeVisible();
      await controls.scrollIntoViewIfNeeded();

      const board = await page.getByTestId('tetris-board').boundingBox();
      const pad = await controls.boundingBox();
      expect(board).not.toBeNull();
      expect(pad).not.toBeNull();
      expect(pad?.y ?? 0).toBeGreaterThanOrEqual((board?.y ?? 0) + (board?.height ?? 0));

      const startX = (await readState(page)).active?.x ?? 0;

      // The first tap starts the round and still moves the piece.
      await controls.locator('[data-action="left"]').click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect.poll(async () => (await readState(page)).active?.x).toBe(startX - 1);

      await controls.locator('[data-action="right"]').click();
      await controls.locator('[data-action="right"]').click();
      await expect.poll(async () => (await readState(page)).active?.x).toBe(startX + 1);

      await controls.locator('[data-action="rotate"]').click();
      const rotated = await readState(page);
      expect(rotated.active?.rotation).toBe(1);

      await controls.locator('[data-action="pause"]').click();
      await expect.poll(() => readStatus(page)).toBe('paused');
      await expect(page.getByTestId('overlay-title')).toHaveText('已暂停');
      await controls.locator('[data-action="pause"]').click();
      await expect.poll(() => readStatus(page)).toBe('running');

      await controls.locator('[data-action="hardDrop"]').click();
      await expect.poll(async () => lockedCellCount(await readState(page))).toBe(4);
      await expect.poll(() => readStatus(page)).toBe('running');
      await expectNoHorizontalOverflow(page);
    });

    test('difficulty selector fits 320x640 with 44px targets and survives reload', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await openTetris(page, { piece: 'T' });
      await expectNoHorizontalOverflow(page);

      const selector = page.getByTestId('difficulty-selector');
      await selector.scrollIntoViewIfNeeded();
      await expect(selector).toBeVisible();
      const buttons = selector.locator('button[data-difficulty]');
      await expect(buttons).toHaveCount(3);
      await expect(buttons.nth(0)).toHaveText('简单');
      await expect(buttons.nth(1)).toHaveText('普通');
      await expect(buttons.nth(2)).toHaveText('困难');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(buttons.nth(1)).toHaveAttribute('aria-pressed', 'true');
      for (let index = 0; index < 3; index += 1) {
        const box = await buttons.nth(index).boundingBox();
        expect(box).not.toBeNull();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320.5);
      }

      await buttons.nth(2).tap();
      await expect(buttons.nth(2)).toHaveAttribute('aria-pressed', 'true');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expectNoHorizontalOverflow(page);
      expect(
        await page.evaluate(() => localStorage.getItem('playground:v1:tetris.difficulty')),
      ).toBe('hard');
      expect((await readState(page)).gravityMs).toBe(550);

      await page.reload();
      await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
      await expect.poll(() => readStatus(page)).toBe('ready');
      const reloaded = page.getByTestId('difficulty-selector');
      await expect(reloaded.locator('[data-difficulty="hard"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(reloaded.locator('[aria-pressed="true"]')).toHaveCount(1);
      expect((await readState(page)).gravityMs).toBe(550);
      await expectNoHorizontalOverflow(page);

      // Restarting keeps the selected tier and its gravity.
      await startGame(page);
      await page.keyboard.press('KeyR');
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect(reloaded.locator('[data-difficulty="hard"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect((await readState(page)).gravityMs).toBe(550);
      expect(
        await page.evaluate(() => localStorage.getItem('playground:v1:tetris.difficulty')),
      ).toBe('hard');
      await expectNoHorizontalOverflow(page);
    });

    test('stacks to the top, shows the game-over overlay and restarts', async ({ page }) => {
      await openTetris(page);
      const hardDrop = page.getByTestId('touch-controls').locator('[data-action="hardDrop"]');

      for (let index = 0; index < 60; index += 1) {
        if ((await readStatus(page)) === 'gameover') {
          break;
        }
        await hardDrop.click();
      }
      await expect.poll(() => readStatus(page), { timeout: 15_000 }).toBe('gameover');
      await expect(page.getByTestId('overlay-title')).toHaveText('堆到顶了');

      await page.getByTestId('overlay').getByRole('button', { name: '再来一局' }).click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expectNoHorizontalOverflow(page);
    });
  });
}
