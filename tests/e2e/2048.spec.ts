import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { define2048ResumeCases } from './2048-resume-cases';
import {
  expect,
  installListenerProbe,
  listenerCount,
  pendingLongTimerCount,
  test,
  trackProbeTarget,
} from './fixtures';
import {
  countTiles,
  destroyDebugGame,
  DIFFICULTY_KEY,
  difficultyButton,
  expectNoHorizontalOverflow,
  MERGE_BOARD,
  NEAR_STUCK_BOARD,
  open2048,
  readCanvasColorCounts,
  readCanvasPixelCount,
  readState,
  readStatus,
  readStoredBestScore,
  readStoredLegacyBestScore,
  seed2048BestScores,
  startGame,
} from './2048-helpers';
import { define2048SettlementAchievementCases } from './settlement-achievement-cases';
import { COLORS, TILE_STYLES } from '../../src/games/2048/palette';
import type { Page } from '@playwright/test';
import type { Game2048Snapshot } from '../../src/games/2048/engine';

const rgb = (fill: number): string =>
  `${(fill >> 16) & 0xff},${(fill >> 8) & 0xff},${fill & 0xff}`;
const tileFill = (value: number): string => {
  const style = TILE_STYLES[value];
  if (!style) {
    throw new Error(`No tile style for ${value}`);
  }
  return rgb(style.fill);
};

/** Ready board with empty cells and all four low tile colors. */
const COLOR_BOARD = [
  [2, 2, 4, 4],
  [8, 8, 16, 16],
  [null, null, null, null],
  [null, null, null, null],
] as const;

const TILE_COLORS = [2, 4, 8, 16].map(tileFill);
const MERGED_TILE_COLORS = [8, 16, 32].map(tileFill);

/** Easy tier opening board for seed 135: two tiles at (0,1) and (3,1). */
const EASY_SEED_135_BOARD = [
  [null, 2, null, null],
  [null, null, null, null],
  [null, null, null, null],
  [null, 2, null, null],
] as const;

interface OpenInstanceProbeWindow {
  __desktop2048OldDocument?: boolean;
  __playground?: {
    gameId: string;
    __desktop2048OldInstance?: boolean;
  };
}

/** Debug snapshot actually returned by the seam, including the round seed. */
interface Debug2048State extends Game2048Snapshot {
  readonly seed: number;
}

/** Mark the current document and mounted API so a same-document reuse is visible. */
async function markCurrent2048Instance(page: Page): Promise<void> {
  await page.evaluate(() => {
    const debug = window as unknown as OpenInstanceProbeWindow;
    debug.__desktop2048OldDocument = true;
    if (debug.__playground) {
      debug.__playground.__desktop2048OldInstance = true;
    }
  });
}

/**
 * Assert the previous document and instance are gone, then return the fresh
 * instance's debug snapshot for board, seed and score checks.
 */
async function expectFresh2048Instance(page: Page): Promise<Debug2048State> {
  const probe = await page.evaluate(() => {
    const debug = window as unknown as OpenInstanceProbeWindow;
    return {
      keptOldDocument: debug.__desktop2048OldDocument === true,
      keptOldInstance: debug.__playground?.__desktop2048OldInstance === true,
      gameId: debug.__playground?.gameId ?? null,
    };
  });
  expect(probe).toEqual({
    keptOldDocument: false,
    keptOldInstance: false,
    gameId: '2048',
  });
  return (await readState(page)) as Debug2048State;
}

test.describe('2048 gameplay', () => {
  test('hub card opens the game and the back link returns to the hub', async ({ page }) => {
    await page.goto('/');
    const card = page.getByTestId('game-card-2048');
    await expect(card).toBeVisible();
    await expect(card).toContainText('2048');
    await expect(card).toContainText('方向键 / WASD 滑动');
    await expect(card).toContainText('触屏在棋盘上滑动');
    await expect(card).toContainText('Space / Enter 开始 / 继续');
    await expect(card).toContainText('P / Esc 暂停 / 继续');
    await expect(card).toContainText('R 开始 / 重新开始');
    await expect(card.locator('svg.game-2048-card-art')).toBeVisible();
    await expect(page.getByTestId('game-card-snake')).toBeVisible();
    await expect(page.getByTestId('game-card-tetris')).toBeVisible();

    await card.click();
    await expect(page).toHaveURL(/#\/games\/2048$/);
    await expect(page.getByTestId('2048-game')).toBeVisible();
    await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
    await expect(page.getByTestId('status')).toHaveText('准备开始');
    // The normal entry must not install the debug seam.
    expect(
      await page.evaluate(
        () => (window as unknown as { __playground?: unknown }).__playground,
      ),
    ).toBeUndefined();

    await page.getByRole('link', { name: /返回大厅/ }).click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.getByTestId('game-card-2048')).toBeVisible();
    await expect(page.locator('[data-testid="2048-board"] canvas')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test('arrow keys and WASD slide, merge and score', async ({ page }) => {
    await open2048(page, { board: MERGE_BOARD });

    // The first direction key starts the run and applies the move at once.
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('overlay')).toBeHidden();
    await expect(page.getByTestId('status')).toHaveText('进行中');
    await expect(page.getByTestId('score')).toHaveText('8');
    await expect.poll(async () => (await readState(page)).board[0]?.[0]).toBe(4);
    expect((await readState(page)).board[1]?.[0]).toBe(4);
    expect(await page.getByTestId('max-tile').textContent()).toBe('4');

    await page.keyboard.press('KeyW');
    await expect(page.getByTestId('score')).toHaveText('16');
    await expect.poll(async () => (await readState(page)).board[0]?.[0]).toBe(8);
    await expect(page.getByTestId('best')).toHaveText('16');

    // R restarts a run in progress and keeps the best score.
    await page.keyboard.press('KeyR');
    await expect.poll(() => readStatus(page)).toBe('playing');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('overlay')).toBeHidden();
    await expect(page.getByTestId('best')).toHaveText('16');

    // The normal tier best score lives in the current tier's namespaced
    // storage, never the legacy single key or another tier, and survives a reload.
    await expect.poll(() => readStoredBestScore(page, 'normal')).toBe('16');
    expect(await readStoredLegacyBestScore(page)).toBeNull();
    expect(await readStoredBestScore(page, 'easy')).toBeNull();
    expect(await readStoredBestScore(page, 'hard')).toBeNull();
    await page.reload();
    await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('best')).toHaveText('16');
    await expectNoHorizontalOverflow(page);
  });

  test('takes the debug seed from the URL instead of a fresh random seed', async ({
    page,
  }) => {
    // COLOR_BOARD + ArrowLeft merges into 4/8 and 16/32, then seed 135 spawns
    // a 2 at (0,3). The engine unit test pins the same board, seed and move.
    const seed135Board = [
      [4, 8, null, 2],
      [16, 32, null, null],
      [null, null, null, null],
      [null, null, null, null],
    ];

    // Omitting `seed` must wire the documented fallback (1) into the engine;
    // treating a missing value as 0 would land on a different starting board.
    await open2048(page);
    await expect.poll(async () => (await readState(page)).board).toEqual([
      [null, null, null, null],
      [null, null, null, 2],
      [null, null, 4, null],
      [null, null, null, null],
    ]);

    // Without a `board` parameter the seam still has to seed the two starting
    // tiles, which exercises the no-board `{ rng }` branch in the view.
    await page.goto('/#/');
    await expect(page.getByTestId('game-card-2048')).toBeVisible();
    await open2048(page, { seed: 135 });
    await expect.poll(async () => (await readState(page)).board).toEqual([
      [null, 2, null, null],
      [null, null, null, null],
      [null, null, null, null],
      [null, 2, null, null],
    ]);

    await page.goto('/#/');
    await expect(page.getByTestId('game-card-2048')).toBeVisible();
    await open2048(page, { board: COLOR_BOARD, seed: 135 });
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('score')).toHaveText('60');
    await expect.poll(async () => (await readState(page)).board).toEqual(seed135Board);

    // A second mount with the same seed must spawn at the same cell, so a
    // per-mount Date.now()/Math.random() fallback would almost certainly fail.
    await page.goto('/#/');
    await expect(page.getByTestId('game-card-2048')).toBeVisible();
    await open2048(page, { board: COLOR_BOARD, seed: 135 });
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await readState(page)).board).toEqual(seed135Board);

    // A different seed must move the spawn to the empty (2,0) cell; ignoring
    // the URL seed would make both exact-board assertions above unreliable.
    await page.goto('/#/');
    await expect(page.getByTestId('game-card-2048')).toBeVisible();
    await open2048(page, { board: COLOR_BOARD, seed: 136 });
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await readState(page)).board).toEqual([
      [4, 8, null, null],
      [16, 32, null, null],
      [2, null, null, null],
      [null, null, null, null],
    ]);
  });

  test('ends when no move is possible with a new record and restarts three ways', async ({
    page,
  }) => {
    await open2048(page, { board: NEAR_STUCK_BOARD });
    await startGame(page);

    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => readStatus(page)).toBe('gameover');
    await expect(page.getByTestId('overlay')).toBeVisible();
    // Empty storage: the 4-point run beats the standing 0 record, so the
    // settlement overlay announces the new record and shows the best score.
    await expect(page.getByTestId('overlay-title')).toHaveText('新纪录！');
    await expect(page.getByTestId('overlay-body')).toHaveText('这局刷新了你的最高分。');
    await expect(page.getByTestId('overlay-score')).toHaveText(
      '本局 4 分 · 最高 4 分 · 最大方块 16',
    );
    await expect(page.getByTestId('status')).toHaveText('已结束');

    // 1. The overlay's primary action.
    await page.getByTestId('overlay').getByRole('button', { name: '再来一局' }).click();
    await expect.poll(() => readStatus(page)).toBe('playing');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('overlay')).toBeHidden();
    expect((await readState(page)).board).toEqual(
      NEAR_STUCK_BOARD.map((row) => [...row]),
    );

    // 2. The side-panel restart button after another game over.
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => readStatus(page)).toBe('gameover');
    await expect(page.getByTestId('restart-button')).toBeEnabled();
    await page.getByTestId('restart-button').click();
    await expect.poll(() => readStatus(page)).toBe('playing');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('overlay')).toBeHidden();

    // 3. R after the fixed board reaches game over again.
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => readStatus(page)).toBe('gameover');
    await page.keyboard.press('KeyR');
    await expect.poll(() => readStatus(page)).toBe('playing');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('overlay')).toBeHidden();
    await expectNoHorizontalOverflow(page);
  });

  test('keeps the desktop side-panel restart reachable over the finished settlement', async ({
    page,
  }) => {
    // The desktop project runs at 1440x1000, where the finished card can be
    // taller than the square stage. The settlement must still stay in-stage
    // and scroll there: a viewport-fixed overlay covers the side panel and
    // intercepts its restart button.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open2048(page, { board: NEAR_STUCK_BOARD });
    await startGame(page);

    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => readStatus(page)).toBe('gameover');
    const overlay = page.getByTestId('overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveCSS('position', 'absolute');
    const restart = page.getByTestId('restart-button');
    await expect(restart).toBeEnabled();

    // Hit-test the button centre: the overlay must not cover the side panel.
    const hitsRestart = await page.evaluate(() => {
      const button = document.querySelector('[data-testid="restart-button"]');
      if (!(button instanceof HTMLElement)) {
        return false;
      }
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      return hit === button || (hit !== null && button.contains(hit));
    });
    expect(hitsRestart).toBe(true);

    await restart.click();
    await expect.poll(() => readStatus(page)).toBe('playing');
    await expect(overlay).toBeHidden();
  });

  test('keeps the no-moves settlement when the current tier record is higher', async ({
    page,
  }) => {
    await seed2048BestScores(page, { normal: 64 });
    await open2048(page, { board: NEAR_STUCK_BOARD });
    await startGame(page);

    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => readStatus(page)).toBe('gameover');
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('无路可走');
    await expect(page.getByTestId('overlay-body')).toHaveText(
      '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
    );
    await expect(page.getByTestId('overlay-score')).toHaveText(
      '本局 4 分 · 最高 64 分 · 最大方块 16',
    );
    await expect(page.getByTestId('best')).toHaveText('64');
    await expect(page.getByTestId('status')).toHaveText('已结束');
    expect(await readStoredBestScore(page, 'normal')).toBe('64');
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('2048 rendering and teardown', () => {
  test('draws the board and tiles on the Canvas 2D runtime canvas', async ({ page }) => {
    await open2048(page, { board: COLOR_BOARD, renderer: 'canvas' });
    await expect(page.getByTestId('status')).toHaveText('准备开始');

    const area = await readCanvasPixelCount(page);
    const share = (counts: Record<string, number>, color: string): number =>
      (counts[color] ?? 0) / area;
    const ready = await readCanvasColorCounts(page);
    // scene.draw() paints the frame, board, empty cells and tile fills. If
    // draw() is removed the Canvas 2D runtime only keeps its flat clear color,
    // so every share below drops to zero.
    for (const color of TILE_COLORS) {
      expect(share(ready, color), `canvas should draw tile color ${color}`).toBeGreaterThan(
        0.01,
      );
    }
    expect(share(ready, rgb(COLORS.empty)), 'canvas should draw empty cells').toBeGreaterThan(0.05);
    expect(share(ready, rgb(COLORS.board)), 'canvas should draw the board background').toBeGreaterThan(
      0.03,
    );

    const signature = (counts: Record<string, number>): string =>
      TILE_COLORS.map((color) => String(counts[color] ?? 0)).join('|');
    const before = signature(ready);

    // A merge changes the engine state and must also repaint the canvas.
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('status')).toHaveText('进行中');
    await expect(page.getByTestId('score')).toHaveText('60');
    await expect
      .poll(async () => signature(await readCanvasColorCounts(page)))
      .not.toBe(before);
    const after = await readCanvasColorCounts(page);
    // The merged 8/16/32 tiles must be on the canvas, so a repaint that just
    // clears the frame cannot satisfy the check above.
    for (const color of MERGED_TILE_COLORS) {
      expect(share(after, color), `canvas should draw merged tile ${color}`).toBeGreaterThan(
        0.005,
      );
    }
    expect(share(after, rgb(COLORS.empty)), 'canvas should still draw empty cells').toBeGreaterThan(
      0.05,
    );
  });

  test('R starts the game from READY instead of being a no-op', async ({ page }) => {
    await open2048(page, { board: MERGE_BOARD });
    await expect(page.getByTestId('status')).toHaveText('准备开始');
    await expect(page.getByTestId('overlay')).toBeVisible();

    await page.keyboard.press('KeyR');

    await expect(page.getByTestId('status')).toHaveText('进行中');
    await expect(page.getByTestId('overlay')).toBeHidden();
    await expect(page.getByTestId('score')).toHaveText('0');
    const state = await readState(page);
    expect(state.status).toBe('playing');
    // Both start and restart keep the fixed debug board, so the live region is
    // what distinguishes them: startRun announces "游戏开始" while a restart
    // would announce "游戏重新开始".
    await expect(page.getByTestId('announcer')).toHaveText('游戏开始');
    expect(state.board).toEqual(MERGE_BOARD.map((row) => [...row]));
  });

  test('releases keyboard, visibility, pointer listeners and the ready timer', async ({
    page,
  }) => {
    await installListenerProbe(page);
    await page.goto('/');
    const baselineKeydown = await listenerCount(page, 'window', 'keydown');
    const baselineVisibility = await listenerCount(page, 'document', 'visibilitychange');
    expect(await pendingLongTimerCount(page)).toBe(0);

    await open2048(page, { board: MERGE_BOARD });
    await trackProbeTarget(page, 'stage', '[data-testid="2048-stage"]');
    expect(await listenerCount(page, 'window', 'keydown')).toBeGreaterThan(baselineKeydown);
    expect(await listenerCount(page, 'document', 'visibilitychange')).toBeGreaterThan(
      baselineVisibility,
    );
    expect(await listenerCount(page, 'stage', 'pointerdown')).toBe(1);
    expect(await listenerCount(page, 'stage', 'pointerup')).toBe(1);
    // The 12 s ready timeout has to be cleared once the scene is ready.
    expect(await pendingLongTimerCount(page)).toBe(0);

    // Destroy the mount directly, without the route change aborting the mount
    // signal first. This makes the cleanup in GameHandle.destroy observable:
    // deleting controller.abort() would leave the signal-bound listeners.
    await destroyDebugGame(page);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect.poll(() => listenerCount(page, 'window', 'keydown')).toBe(baselineKeydown);
    await expect
      .poll(() => listenerCount(page, 'document', 'visibilitychange'))
      .toBe(baselineVisibility);
    await expect.poll(() => listenerCount(page, 'stage', 'pointerdown')).toBe(0);
    await expect.poll(() => listenerCount(page, 'stage', 'pointerup')).toBe(0);
    expect(await pendingLongTimerCount(page)).toBe(0);

    // The route remains usable and a second normal mount/teardown stays clean.
    await page.getByRole('link', { name: /返回大厅/ }).click();
    await expect(page.getByTestId('game-card-2048')).toBeVisible();
    await open2048(page, { board: MERGE_BOARD });
    await trackProbeTarget(page, 'stage', '[data-testid="2048-stage"]');
    await page.getByRole('link', { name: /返回大厅/ }).click();
    await expect(page.getByTestId('game-card-2048')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect.poll(() => listenerCount(page, 'window', 'keydown')).toBe(baselineKeydown);
    await expect
      .poll(() => listenerCount(page, 'document', 'visibilitychange'))
      .toBe(baselineVisibility);
    await expect.poll(() => listenerCount(page, 'stage', 'pointerdown')).toBe(0);
    await expect.poll(() => listenerCount(page, 'stage', 'pointerup')).toBe(0);
    expect(await pendingLongTimerCount(page)).toBe(0);
  });

  test('selects a difficulty, restarts with its tile count and keeps it after reload', async ({
    page,
  }) => {
    await open2048(page, { seed: 135 });
    const selector = page.getByTestId('difficulty-selector');
    await expect(selector).toBeVisible();
    await expect(selector.locator('[data-difficulty="easy"]')).toHaveText('简单');
    await expect(selector.locator('[data-difficulty="normal"]')).toHaveText('普通');
    await expect(selector.locator('[data-difficulty="hard"]')).toHaveText('困难');
    await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
    await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
    expect(await countTiles(page)).toBe(2);

    // Hard opens with three tiles on the fixed seed; switching does not start
    // the round while the READY overlay is still showing.
    await difficultyButton(page, 'hard').click();
    await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
    await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
    await expect.poll(() => countTiles(page)).toBe(3);
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('overlay')).toBeVisible();
    expect(
      await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
    ).toBe('hard');

    // A native button activated from the keyboard selects its tier.
    await difficultyButton(page, 'easy').focus();
    await page.keyboard.press('Enter');
    await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => countTiles(page)).toBe(2);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
    ).toBe('easy');

    await page.reload();
    await expect(page.getByTestId('2048-game')).toBeVisible();
    await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
    await expect.poll(() => readStatus(page)).toBe('playing');
    const reloaded = page.getByTestId('difficulty-selector');
    await expect(reloaded.locator('[data-difficulty="easy"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(reloaded.locator('[aria-pressed="true"]')).toHaveCount(1);
    expect(await countTiles(page)).toBe(2);
    await expectNoHorizontalOverflow(page);

    // The reload left the page on the 2048 route; reopening the requested seed
    // hits the same URL and must still mount a fresh instance, while keeping
    // the selected easy tier and its two-tile opening board.
    await markCurrent2048Instance(page);
    await open2048(page, { seed: 135 });
    const reopened = await expectFresh2048Instance(page);
    expect(reopened.board).toEqual(EASY_SEED_135_BOARD.map((row) => [...row]));
    expect(reopened.seed).toBe(135);
    expect(reopened.score).toBe(0);
    expect(reopened.status).toBe('playing');
    await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByTestId('difficulty-selector').locator('[aria-pressed="true"]'),
    ).toHaveCount(1);
    await expect(page.getByTestId('best')).toHaveText('0');
    expect(await countTiles(page)).toBe(2);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
    ).toBe('easy');

    // Restarting keeps the selected tier and its opening tile count.
    await startGame(page);
    await page.keyboard.press('KeyR');
    await expect.poll(() => countTiles(page)).toBe(2);
    await expect(difficultyButton(page, 'easy')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
    ).toBe('easy');
  });

  test('shows each tier best score, keeps it after reload and records a higher current-tier score', async ({
    page,
  }) => {
    await seed2048BestScores(page, { easy: 5, hard: 90 });
    await open2048(page, { seed: 135 });
    const selector = page.getByTestId('difficulty-selector');
    // The default normal tier has no record: it shows 0 and does not borrow
    // another tier's score.
    await expect(difficultyButton(page, 'normal')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('best')).toHaveText('0');
    expect(await readStoredBestScore(page, 'normal')).toBeNull();
    expect(await readStoredBestScore(page, 'easy')).toBe('5');
    expect(await readStoredBestScore(page, 'hard')).toBe('90');
    expect(await readStoredLegacyBestScore(page)).toBeNull();

    // Switching tiers shows that tier's record immediately without starting
    // the round.
    await difficultyButton(page, 'hard').click();
    await expect(difficultyButton(page, 'hard')).toHaveAttribute('aria-pressed', 'true');
    await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.getByTestId('best')).toHaveText('90');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('status')).toHaveText('准备开始');

    await difficultyButton(page, 'easy').focus();
    await page.keyboard.press('Enter');
    await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('best')).toHaveText('5');
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('status')).toHaveText('准备开始');
    expect(
      await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
    ).toBe('easy');

    await difficultyButton(page, 'normal').click();
    await expect(page.getByTestId('best')).toHaveText('0');
    await difficultyButton(page, 'easy').click();
    await expect(page.getByTestId('best')).toHaveText('5');
    expect(await readStoredBestScore(page, 'easy')).toBe('5');
    expect(await readStoredBestScore(page, 'normal')).toBeNull();
    expect(await readStoredBestScore(page, 'hard')).toBe('90');

    await page.reload();
    await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
    await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('best')).toHaveText('5');
    expect(await readStoredBestScore(page, 'easy')).toBe('5');

    // The reload left the page on the 2048 route, so this open is a same-route
    // reopen: it must replace the document and instance, then expose the
    // requested fixed board with the easy tier's 5-point record intact.
    await markCurrent2048Instance(page);
    await open2048(page, { board: MERGE_BOARD });
    const reopened = await expectFresh2048Instance(page);
    expect(reopened.board).toEqual(MERGE_BOARD.map((row) => [...row]));
    // No `seed` option: the debug seam must use its documented seed-1 fallback.
    expect(reopened.seed).toBe(1);
    expect(reopened.score).toBe(0);
    expect(reopened.status).toBe('playing');
    await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
    await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.getByTestId('score')).toHaveText('0');
    await expect(page.getByTestId('best')).toHaveText('5');
    expect(await readStoredBestScore(page, 'easy')).toBe('5');

    // A deterministic merge scores 8, strictly above easy's 5: the HUD updates
    // immediately, only easy's key is written and the other keys stay untouched.
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('score')).toHaveText('8');
    await expect(page.getByTestId('best')).toHaveText('8');
    await expect.poll(() => readStoredBestScore(page, 'easy')).toBe('8');
    expect(await readStoredBestScore(page, 'normal')).toBeNull();
    expect(await readStoredBestScore(page, 'hard')).toBe('90');
    expect(await readStoredLegacyBestScore(page)).toBeNull();

    await page.reload();
    await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
    await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('best')).toHaveText('8');
    expect(await readStoredBestScore(page, 'easy')).toBe('8');
    expect(await readStoredBestScore(page, 'normal')).toBeNull();
    expect(await readStoredBestScore(page, 'hard')).toBe('90');
    await expectNoHorizontalOverflow(page);
  });
});

define2048SettlementAchievementCases();

define2048ResumeCases();

defineClassicKeyboardCases('2048');
