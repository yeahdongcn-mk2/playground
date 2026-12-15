import { expect, test } from './fixtures';
import {
  DIFFICULTY_KEY,
  difficultyButton,
  expectNoHorizontalOverflow,
  openSnake,
  readState,
  readStatus,
  startGame,
} from './snake-helpers';

/**
 * Shared snake phone cases for the Chromium `mobile` project and the WebKit
 * `mobile-webkit` project. The D-pad layout, touch / keyboard mixed input and
 * the game-over restart path run against the same assertions on both engines;
 * the two project entries only wire this module in, so they cannot drift.
 */
export function defineSnakeMobileCases(): void {
  test.describe('snake on a phone viewport', () => {
    test('shows the D-pad under the board, starts and steers the game', async ({ page }) => {
      await openSnake(page, { food: '11,10' });
      await expectNoHorizontalOverflow(page);

      // Issue #318 t3: the READY title must already paint the final `--text`
      // color with no running transition. A stuck reduced-motion color
      // transition would capture a black title and drift the WebKit PNG.
      const readyTitle = await page.getByTestId('overlay-title').evaluate((element) => ({
        color: getComputedStyle(element).color,
        animations: element.getAnimations().length,
      }));
      expect(readyTitle.color).toBe('rgb(226, 232, 240)');
      expect(readyTitle.animations).toBe(0);

      const dpad = page.getByTestId('dpad');
      await expect(dpad).toBeVisible();
      await dpad.scrollIntoViewIfNeeded();

      const board = await page.getByTestId('snake-board').boundingBox();
      const pad = await dpad.boundingBox();
      expect(board).not.toBeNull();
      expect(pad).not.toBeNull();
      expect(pad?.y ?? 0).toBeGreaterThanOrEqual((board?.y ?? 0) + (board?.height ?? 0));

      await dpad.locator('[data-direction="up"]').click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect.poll(async () => (await readState(page)).direction).toBe('up');
      await expect(page.getByTestId('overlay')).toBeHidden();

      await dpad.locator('.snake-key--center').click();
      await expect.poll(() => readStatus(page)).toBe('paused');
      await dpad.locator('.snake-key--center').click();
      await expect.poll(() => readStatus(page)).toBe('running');

      // A fresh run keeps the final steering check away from the wall.
      await page.keyboard.press('KeyR');
      await expect.poll(() => readStatus(page)).toBe('running');

      // Focus stays on the D-pad after a tap; arrow keys must still steer.
      await dpad.locator('[data-direction="up"]').click();
      await page.keyboard.press('ArrowRight');
      await expect.poll(async () => (await readState(page)).direction).toBe('right');
    });

    test('Space pauses after a D-pad direction tap', async ({ page }) => {
      await openSnake(page);
      const dpad = page.getByTestId('dpad');
      await dpad.scrollIntoViewIfNeeded();

      // A reversal is ignored while ready, so focus stays on the left button.
      await dpad.locator('[data-direction="left"]').click();
      await page.keyboard.press('Space');
      await expect.poll(() => readStatus(page)).toBe('running');

      await dpad.locator('[data-direction="up"]').click();
      await page.keyboard.press('Space');
      await expect.poll(() => readStatus(page)).toBe('paused');
    });

    test('can die and restart from the overlay on a phone', async ({ page }) => {
      await openSnake(page, { food: '0,0' });
      const dpad = page.getByTestId('dpad');
      await dpad.locator('[data-direction="up"]').click();
      await expect.poll(() => readStatus(page)).toBe('running');

      await expect.poll(() => readStatus(page), { timeout: 9000 }).toBe('gameover');
      await expect(page.getByTestId('overlay-title')).toHaveText('撞上了');

      await page.getByTestId('overlay').getByRole('button', { name: '再来一局' }).click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expectNoHorizontalOverflow(page);
    });

    test('selects a difficulty on a 320px screen and keeps it after reload', async ({
      page,
    }) => {
      await openSnake(page, { food: '11,10' });
      await page.setViewportSize({ width: 320, height: 640 });
      const selector = page.getByTestId('difficulty-selector');
      await selector.scrollIntoViewIfNeeded();
      await expect(selector).toBeVisible();
      await expect(selector.locator('[data-difficulty="easy"]')).toHaveText('简单');
      await expect(selector.locator('[data-difficulty="normal"]')).toHaveText('普通');
      await expect(selector.locator('[data-difficulty="hard"]')).toHaveText('困难');
      await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expectNoHorizontalOverflow(page);

      for (const tier of ['easy', 'normal', 'hard'] as const) {
        const box = await difficultyButton(page, tier).boundingBox();
        expect(box, `${tier} button should render`).not.toBeNull();
        expect(box?.height ?? 0, `${tier} touch target`).toBeGreaterThanOrEqual(44);
      }

      await difficultyButton(page, 'hard').tap();
      await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
      await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('length')).toHaveText('3');
      expect((await readState(page)).stepMs).toBe(115);
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('hard');
      await expectNoHorizontalOverflow(page);

      await page.reload();
      await expect(page.locator('[data-testid="snake-board"] canvas')).toBeVisible();
      await expect.poll(() => readStatus(page)).toBe('ready');
      const reloaded = page.getByTestId('difficulty-selector');
      await reloaded.scrollIntoViewIfNeeded();
      await expect(reloaded.locator('[data-difficulty="hard"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(reloaded.locator('[aria-pressed="true"]')).toHaveCount(1);
      expect((await readState(page)).stepMs).toBe(115);
      await expectNoHorizontalOverflow(page);

      // Restarting keeps the remembered tier and its pacing.
      await startGame(page);
      await page.keyboard.press('KeyR');
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect(difficultyButton(page, 'hard')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect((await readState(page)).stepMs).toBe(115);
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('hard');
      await expectNoHorizontalOverflow(page);
    });
  });
}
