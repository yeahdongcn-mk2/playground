import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { expect, test } from './fixtures';
import {
  boardWithBottomGap,
  expectNoHorizontalOverflow,
  lockedCellCount,
  openTetris,
  readState,
  readStatus,
  readStoredBestScore,
  seedTetrisBestScores,
  startGame,
  TETRIS_HEIGHT,
  TETRIS_WIDTH,
} from './tetris-helpers';
import { defineTetrisSettlementAchievementCases } from './settlement-achievement-cases';
import { defineTetrisDuelDesktopCases } from './tetris-duel-cases';
import { defineTetrisResumeCases } from './tetris-resume-cases';

test.describe('tetris gameplay', () => {
  test('hub card opens the game and the back link returns to the hub', async ({ page }) => {
    await page.goto('/');
    const card = page.getByTestId('game-card-tetris');
    await expect(card).toBeVisible();
    await expect(card).toContainText('俄罗斯方块');
    await card.click();

    await expect(page).toHaveURL(/#\/games\/tetris$/);
    await expect(page.getByTestId('tetris-game')).toBeVisible();
    await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
    await expect(page.getByTestId('status')).toHaveText('待开始');

    await page.getByRole('link', { name: /返回大厅/ }).click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.getByTestId('game-card-tetris')).toBeVisible();
    await expect(page.locator('[data-testid="tetris-board"] canvas')).toHaveCount(0);
  });

  test('keyboard moves and rotates the falling piece before it locks', async ({ page }) => {
    await openTetris(page, { piece: 'T' });
    await startGame(page);

    const spawned = await readState(page);
    expect(spawned.active?.type).toBe('T');
    expect(spawned.active?.rotation).toBe(0);
    const startX = spawned.active?.x ?? 0;

    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await readState(page)).active?.x).toBe(startX - 1);

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await readState(page)).active?.x).toBe(startX + 1);

    await page.keyboard.press('ArrowUp');
    const rotated = await readState(page);
    expect(rotated.active?.rotation).toBe(1);

    await page.keyboard.press('Space');
    await expect.poll(async () => lockedCellCount(await readState(page))).toBe(4);
    await expect.poll(() => readStatus(page)).toBe('running');
  });

  test('clears a line with a hard drop and updates score and lines', async ({ page }) => {
    await openTetris(page, { piece: 'O', board: boardWithBottomGap() });
    await startGame(page);

    for (let step = 0; step < 4; step += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await expect.poll(async () => (await readState(page)).active?.x).toBe(8);

    await page.keyboard.press('Space');

    await expect(page.getByTestId('score')).toHaveText('100');
    await expect(page.getByTestId('lines')).toHaveText('1');
    await expect(page.getByTestId('level')).toHaveText('1');

    const state = await readState(page);
    expect(state.score).toBe(100);
    expect(state.lines).toBe(1);
    // Only the O piece's upper half survives once the completed row clears.
    expect(lockedCellCount(state)).toBe(2);
    expect(state.board[TETRIS_HEIGHT - 1]?.[8]).toBe('O');
    expect(state.board[TETRIS_HEIGHT - 1]?.[9]).toBe('O');
    await expect(page.getByTestId('overlay')).toBeHidden();
  });

  test('pause and continue freeze the run', async ({ page }) => {
    await openTetris(page, { piece: 'T' });
    await startGame(page);

    await page.keyboard.press('KeyP');
    await expect.poll(() => readStatus(page)).toBe('paused');
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('已暂停');

    const frozen = await readState(page);
    // Wait past one full gravity interval (800ms) so a pause regression would
    // have produced at least one tick and moved the piece.
    await page.waitForTimeout(1_000);
    const still = await readState(page);
    expect(still.status).toBe('paused');
    expect(still.active?.x).toBe(frozen.active?.x);
    expect(still.active?.y).toBe(frozen.active?.y);

    await page.getByTestId('pause-button').click();
    await expect.poll(() => readStatus(page)).toBe('running');
    await expect(page.getByTestId('overlay')).toBeHidden();

    await page.getByTestId('pause-button').click();
    await expect.poll(() => readStatus(page)).toBe('paused');
    await page.getByTestId('overlay').getByRole('button', { name: '继续游戏' }).click();
    await expect.poll(() => readStatus(page)).toBe('running');
  });

  test('difficulty selector switches tiers, restarts the run and persists across reload', async ({
    page,
  }) => {
    await seedTetrisBestScores(page, { easy: 5, hard: 90 });
    await openTetris(page, { piece: 'O', board: boardWithBottomGap() });
    const selector = page.getByTestId('difficulty-selector');
    const buttons = selector.locator('button[data-difficulty]');
    await expect(selector).toBeVisible();
    await expect(buttons).toHaveCount(3);
    await expect(buttons.nth(0)).toHaveText('简单');
    await expect(buttons.nth(1)).toHaveText('普通');
    await expect(buttons.nth(2)).toHaveText('困难');
    await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
    await expect(selector.locator('[data-difficulty="normal"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    for (let index = 0; index < 3; index += 1) {
      const box = await buttons.nth(index).boundingBox();
      expect(box).not.toBeNull();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    // The normal tier has no record while easy / hard do: it shows 0 and
    // never borrows another tier's record.
    await expect(page.getByTestId('best')).toHaveText('0');
    expect(await readStoredBestScore(page, 'normal')).toBeNull();
    expect(await readStoredBestScore(page, 'easy')).toBe('5');
    expect(await readStoredBestScore(page, 'hard')).toBe('90');

    // Clear a line so switching tiers has a score to reset.
    await startGame(page);
    for (let step = 0; step < 4; step += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.press('Space');
    await expect(page.getByTestId('score')).toHaveText('100');
    // The score strictly beats normal's empty record: the HUD updates at once
    // and only normal's key is written.
    await expect(page.getByTestId('best')).toHaveText('100');
    await expect.poll(() => readStoredBestScore(page, 'normal')).toBe('100');
    expect(await readStoredBestScore(page, 'easy')).toBe('5');
    expect(await readStoredBestScore(page, 'hard')).toBe('90');

    await selector.locator('[data-difficulty="hard"]').click();
    await expect(selector.locator('[data-difficulty="hard"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
    // Switching tiers shows hard's own 90 immediately, not normal's new 100.
    await expect(page.getByTestId('best')).toHaveText('90');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('status')).toHaveText('待开始');
    expect(
      await page.evaluate(() => localStorage.getItem('playground:v1:tetris.difficulty')),
    ).toBe('hard');
    expect((await readState(page)).gravityMs).toBe(550);
    expect(lockedCellCount(await readState(page))).toBe(TETRIS_WIDTH - 2);

    await page.reload();
    await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
    await expect.poll(() => readStatus(page)).toBe('ready');
    await expect(
      page.getByTestId('difficulty-selector').locator('[data-difficulty="hard"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    // The selected tier's record survives a reload.
    await expect(page.getByTestId('best')).toHaveText('90');
    expect(await readStoredBestScore(page, 'hard')).toBe('90');
    expect((await readState(page)).gravityMs).toBe(550);

    // Restarting keeps the selected tier, its gravity and its record.
    await startGame(page);
    await page.keyboard.press('KeyR');
    await expect.poll(() => readStatus(page)).toBe('running');
    await expect(
      page.getByTestId('difficulty-selector').locator('[data-difficulty="hard"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('best')).toHaveText('90');
    expect(await readStoredBestScore(page, 'hard')).toBe('90');
    expect((await readState(page)).gravityMs).toBe(550);
    expect(
      await page.evaluate(() => localStorage.getItem('playground:v1:tetris.difficulty')),
    ).toBe('hard');

    // The buttons are keyboard operable and persist the chosen tier too.
    const easy = page
      .getByTestId('difficulty-selector')
      .locator('[data-difficulty="easy"]');
    await easy.focus();
    await page.keyboard.press('Enter');
    await expect(easy).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByTestId('difficulty-selector').locator('[aria-pressed="true"]'),
    ).toHaveCount(1);
    // easy shows its own 5, not hard's 90 or normal's 100.
    await expect(page.getByTestId('best')).toHaveText('5');
    expect((await readState(page)).gravityMs).toBe(1100);
    expect(
      await page.evaluate(() => localStorage.getItem('playground:v1:tetris.difficulty')),
    ).toBe('easy');

    // easy's seeded 5 is strictly beaten by the deterministic 100-point line
    // clear: the HUD updates immediately, only easy's key is rewritten and the
    // other tiers keep their own records.
    await startGame(page);
    for (let step = 0; step < 4; step += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.press('Space');
    await expect(page.getByTestId('score')).toHaveText('100');
    await expect(page.getByTestId('best')).toHaveText('100');
    await expect.poll(() => readStoredBestScore(page, 'easy')).toBe('100');
    expect(await readStoredBestScore(page, 'normal')).toBe('100');
    expect(await readStoredBestScore(page, 'hard')).toBe('90');

    await page.reload();
    await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
    await expect.poll(() => readStatus(page)).toBe('ready');
    await expect(
      page.getByTestId('difficulty-selector').locator('[data-difficulty="easy"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('best')).toHaveText('100');
    expect(await readStoredBestScore(page, 'easy')).toBe('100');
    expect(await readStoredBestScore(page, 'normal')).toBe('100');
    expect(await readStoredBestScore(page, 'hard')).toBe('90');
  });

  test('stacks to the top, ends the run and restarts from the overlay', async ({ page }) => {
    // A deterministic first piece keeps the spawn position check below stable.
    await openTetris(page, { piece: 'T' });
    await startGame(page);

    // Accelerated fall keeps this quick, while the last key is not Space so
    // the focused "play again" button cannot be activated by the same press.
    await page.keyboard.down('ArrowDown');
    await expect.poll(() => readStatus(page), { timeout: 30_000 }).toBe('gameover');
    await page.keyboard.up('ArrowDown');

    await expect(page.getByTestId('overlay-title')).toHaveText('堆到顶了');
    await expect(page.getByTestId('overlay-score')).toContainText('本局');
    await expect(page.getByTestId('status')).toHaveText('已结束');

    await page.getByTestId('overlay').getByRole('button', { name: '再来一局' }).click();
    await expect.poll(() => readStatus(page)).toBe('running');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('lines')).toHaveText('0');
    await expect(page.getByTestId('overlay')).toBeHidden();

    // Make R's restart observable: move off spawn and lock a piece first.
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await readState(page)).active?.x).toBe(2);
    await page.keyboard.press('Space');
    await expect.poll(async () => lockedCellCount(await readState(page))).toBe(4);

    // R restarts the run: the stack is cleared and the piece returns to spawn.
    await page.keyboard.press('KeyR');
    await expect.poll(() => readStatus(page)).toBe('running');
    await expect(page.getByTestId('score')).toHaveText('0');
    const afterRestart = await readState(page);
    expect(lockedCellCount(afterRestart)).toBe(0);
    expect(afterRestart.active?.type).toBe('T');
    expect(afterRestart.active?.x).toBe(3);
    expect(afterRestart.active?.rotation).toBe(0);

    await page.getByRole('link', { name: /返回大厅/ }).click();
    await expect(page.getByTestId('game-card-tetris')).toBeVisible();
    await expect(page.locator('[data-testid="tetris-board"] canvas')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });
});

defineTetrisResumeCases();
defineTetrisSettlementAchievementCases();
defineTetrisDuelDesktopCases();
defineClassicKeyboardCases('tetris');
