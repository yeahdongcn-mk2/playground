import type { Page } from '@playwright/test';
import type { Game2048Snapshot } from '../../src/games/2048/engine';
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

type Board = Game2048Snapshot['board'];

/** Local achievement progress key seeded before a settlement under test. */
const ACHIEVEMENT_PROGRESS_KEY = 'playground:v1:achievement.progress';

/**
 * Seed one game's settled-round count before the page boots so a settlement
 * either unlocks a badge (count 0) or only renders the next-badge row (count 1).
 */
async function seed2048AchievementPlays(
  page: Page,
  plays: number,
): Promise<void> {
  await page.addInitScript(
    ({ key, count }) => {
      localStorage.setItem(
        key,
        JSON.stringify({ version: 1, plays: { '2048': count }, dailyDays: 0 }),
      );
    },
    { key: ACHIEVEMENT_PROGRESS_KEY, count: plays },
  );
}

interface SettlementLayoutMeasurement {
  readonly label: string;
  readonly height: number;
  readonly visibleHeight: number;
  readonly isButton: boolean;
  readonly hitTarget: boolean;
}

/**
 * Measure the real browser layout at 320x640: every unlocked / next badge row
 * and action button must be fully visible inside its clipping chain without
 * scrolling, each action keeps a 44px visible touch target, the feedback block
 * must not overlap any action button, and nothing scrolls sideways.
 *
 * A rect-only or CSS-text assertion cannot catch the in-stage `overflow:
 * hidden` clip this replaces; the measurement walks the real clipping ancestors
 * (stopping at a fixed-position layer, which ancestors cannot clip) and hit-tests
 * each element's visible centre.
 */
async function expectSettlementLayoutAt320(page: Page): Promise<void> {
  // The ready-only discard control keeps its `[hidden]` node in the overlay
  // DOM at settlement; verify it is present but hidden before measuring only
  // the visible action buttons.
  const discard = page.getByTestId('run-discard');
  await expect(discard).toHaveCount(1);
  await expect(discard).toBeHidden();
  const measurement = await page.evaluate(() => {
    const overlay = document.querySelector<HTMLElement>(
      '[data-testid="overlay"]',
    );
    if (overlay === null) {
      throw new Error('2048 overlay is missing');
    }
    const feedback = overlay.querySelector<HTMLElement>(
      '[data-testid="achievement-feedback"]',
    );
    if (feedback === null) {
      throw new Error('2048 achievement feedback is missing');
    }
    const targets: Array<{
      label: string;
      element: HTMLElement;
      isButton: boolean;
    }> = [];
    for (const element of feedback.querySelectorAll<HTMLElement>(
      '[data-testid^="achievement-unlocked-"]',
    )) {
      targets.push({
        label: element.dataset.testid ?? 'unlocked badge',
        element,
        isButton: false,
      });
    }
    const next = feedback.querySelector<HTMLElement>(
      '[data-testid="achievement-next"]',
    );
    if (next === null) {
      throw new Error('2048 achievement next-badge row is missing');
    }
    targets.push({ label: 'achievement-next', element: next, isButton: false });
    const buttons = overlay.querySelectorAll<HTMLElement>(
      '[data-testid="overlay-actions"] button:not([hidden])',
    );
    if (buttons.length === 0) {
      throw new Error('2048 settlement buttons are missing');
    }
    for (const element of buttons) {
      targets.push({
        label: `action button ${element.textContent?.trim() ?? ''}`,
        element,
        isButton: true,
      });
    }

    const feedbackRect = feedback.getBoundingClientRect();
    const overlapsButton = Array.from(buttons).some((button) => {
      const rect = button.getBoundingClientRect();
      return !(
        rect.right <= feedbackRect.left ||
        rect.left >= feedbackRect.right ||
        rect.bottom <= feedbackRect.top ||
        rect.top >= feedbackRect.bottom
      );
    });

    const measurements: SettlementLayoutMeasurement[] = [];
    for (const { label, element, isButton } of targets) {
      const rect = element.getBoundingClientRect();
      let top = 0;
      let bottom = window.innerHeight;
      for (
        let node = element.parentElement;
        node !== null;
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        const nodeRect = node.getBoundingClientRect();
        if (style.overflowY !== 'visible') {
          top = Math.max(top, nodeRect.top);
          bottom = Math.min(bottom, nodeRect.bottom);
        }
        if (style.position === 'fixed') {
          break;
        }
      }
      const visibleTop = Math.max(rect.top, top);
      const visibleBottom = Math.min(rect.bottom, bottom);
      const visibleHeight = Math.max(0, visibleBottom - visibleTop);
      const centerY = (visibleTop + visibleBottom) / 2;
      const centerX = rect.left + rect.width / 2;
      const hit =
        visibleHeight > 0 ? document.elementFromPoint(centerX, centerY) : null;
      measurements.push({
        label,
        height: rect.height,
        visibleHeight,
        isButton,
        hitTarget: hit === element || element.contains(hit),
      });
    }

    return {
      measurements,
      overlapsButton,
      overlayHorizontalOverflow: overlay.scrollWidth - overlay.clientWidth,
    };
  });

  expect(
    measurement.overlayHorizontalOverflow,
    'the settlement overlay must not scroll horizontally',
  ).toBeLessThanOrEqual(1);
  expect(
    measurement.overlapsButton,
    'the achievement feedback must not cover any settlement button',
  ).toBe(false);
  for (const item of measurement.measurements) {
    expect(item.height, `${item.label} height`).toBeGreaterThan(0);
    expect(
      item.visibleHeight,
      `${item.label} must be fully visible at 320x640`,
    ).toBeGreaterThanOrEqual(item.height - 1);
    if (item.isButton) {
      expect(
        item.visibleHeight,
        `${item.label} must keep a 44px visible touch target`,
      ).toBeGreaterThanOrEqual(44);
    }
    expect(
      item.hitTarget,
      `${item.label} must be the visible hit target`,
    ).toBe(true);
  }
}

interface Debug2048State extends Game2048Snapshot {
  readonly seed: number;
}

interface Debug2048Api {
  gameId?: string;
  getState?: () => Debug2048State;
  __mobile2048StaleInstance?: boolean;
}

interface Debug2048Window {
  __playground?: Debug2048Api;
  __mobile2048StaleDocument?: boolean;
}

/**
 * Read the mounted instance's board, score, status and debug seed. Returns null
 * while the document is still mounting, so reload assertions can poll for the
 * fresh instance instead of touching a missing or stale debug API.
 */
async function readMountedState(page: Page): Promise<{
  board: Board;
  score: number;
  status: Game2048Snapshot['status'];
  seed: number;
} | null> {
  return page.evaluate(() => {
    const debug = window as unknown as Debug2048Window;
    const api = debug.__playground;
    if (api?.gameId !== '2048' || !api.getState) {
      return null;
    }
    const state = api.getState();
    return {
      board: state.board,
      score: state.score,
      status: state.status,
      seed: state.seed,
    };
  });
}

/** Assert the mounted instance requested this exact board and its debug seed. */
async function expectReadyBoard(
  page: Page,
  expected: { readonly board: Board; readonly seed: number },
): Promise<void> {
  await expect
    .poll(
      async () => {
        const state = await readMountedState(page);
        if (state === null) {
          return null;
        }
        return {
          board: state.board,
          score: state.score,
          status: state.status,
          seed: state.seed,
        };
      },
      {
        message: `2048 must mount a ready instance for the requested board (seed ${expected.seed})`,
      },
    )
    .toEqual({
      board: expected.board.map((row) => [...row]),
      score: 0,
      status: 'playing',
      seed: expected.seed,
    });
}

/** Assert a freshly loaded instance is ready for the requested seed and tier. */
async function expectReadySeed(
  page: Page,
  expected: { readonly seed: number; readonly tiles: number },
): Promise<void> {
  await expect
    .poll(
      async () => {
        const state = await readMountedState(page);
        if (state === null) {
          return null;
        }
        return {
          boardReady:
            state.board.length === 4 &&
            state.board.every((row) => row.length === 4),
          score: state.score,
          status: state.status,
          seed: state.seed,
          tiles: state.board.flat().filter((value) => value !== null).length,
        };
      },
      {
        message: `2048 must mount a ready instance for seed ${expected.seed} with ${expected.tiles} opening tiles`,
      },
    )
    .toEqual({
      boardReady: true,
      score: 0,
      status: 'playing',
      seed: expected.seed,
      tiles: expected.tiles,
    });
}

/** Mark the current document and mounted debug API before a same-route reopen. */
async function markCurrentDocumentAndInstance(page: Page): Promise<void> {
  await page.evaluate(() => {
    const debug = window as unknown as Debug2048Window;
    debug.__mobile2048StaleDocument = true;
    if (debug.__playground) {
      debug.__playground.__mobile2048StaleInstance = true;
    }
  });
}

/** Assert neither the old document nor its debug API survived the reopen. */
async function expectFreshDocumentAndInstance(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const debug = window as unknown as Debug2048Window;
          return {
            keptOldDocument: debug.__mobile2048StaleDocument === true,
            keptOldInstance: debug.__playground?.__mobile2048StaleInstance === true,
            gameId: debug.__playground?.gameId ?? null,
          };
        }),
      { message: 'open2048 must mount a fresh document and debug instance' },
    )
    .toEqual({
      keptOldDocument: false,
      keptOldInstance: false,
      gameId: '2048',
    });
}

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
      await expectReadyBoard(page, { board: MERGE_BOARD, seed: 1 });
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
      await page.setViewportSize({ width: 320, height: 640 });
      await open2048(page, { board: NEAR_STUCK_BOARD, seed: 135 });
      await expectReadyBoard(page, { board: NEAR_STUCK_BOARD, seed: 135 });
      await startGame(page);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(() => readStatus(page)).toBe('gameover');
      await expect(page.getByTestId('overlay-title')).toHaveText('新纪录！');
      await expect(page.getByTestId('overlay-body')).toHaveText('这局刷新了你的最高分。');
      await expect(page.getByTestId('overlay-score')).toHaveText(
        '本局 4 分 · 最高 4 分 · 最大方块 16',
      );
      await expect(page.getByTestId('status')).toHaveText('已结束');
      // A fresh profile unlocks 2048·首局 and still renders the next badge row.
      await expect(page.getByTestId('achievement-feedback')).toBeVisible();
      await expect(
        page.locator('[data-testid="achievement-unlocked-2048.first"]'),
      ).toHaveCount(1);
      await expect(page.getByTestId('achievement-next')).toContainText('下一枚：');
      await expectSettlementLayoutAt320(page);
      await expectNoHorizontalOverflow(page);
    });

    test('shows the no-moves settlement when the current tier record is higher', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await seed2048BestScores(page, { normal: 64 });
      await seed2048AchievementPlays(page, 1);
      await open2048(page, { board: NEAR_STUCK_BOARD, seed: 135 });
      await expectReadyBoard(page, { board: NEAR_STUCK_BOARD, seed: 135 });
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
      // A profile that already played one round shows only the next badge row.
      await expect(page.getByTestId('achievement-feedback')).toBeVisible();
      await expect(
        page.locator('[data-testid^="achievement-unlocked-"]'),
      ).toHaveCount(0);
      await expect(page.getByTestId('achievement-next')).toContainText('下一枚：');
      await expectSettlementLayoutAt320(page);
      await expectNoHorizontalOverflow(page);
    });

    test('selects a difficulty on a 320px screen and keeps it after reload', async ({
      page,
    }) => {
      await open2048(page, { seed: 135 });
      await expectReadySeed(page, { seed: 135, tiles: 2 });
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
      await expectReadySeed(page, { seed: 135, tiles: 3 });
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
      await expectReadySeed(page, { seed: 135, tiles: 2 });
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
      await expectReadySeed(page, { seed: 135, tiles: 2 });
      const reloaded = page.getByTestId('difficulty-selector');
      await reloaded.scrollIntoViewIfNeeded();
      await expect(reloaded.locator('[data-difficulty="easy"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByTestId('best')).toHaveText('5');
      expect(await readStoredBestScore(page, 'easy')).toBe('5');

      // Reopening on the same route must replace the document and debug API;
      // the returned instance must already hold the requested deterministic
      // board and seed at score 0 before the first move is sent.
      await markCurrentDocumentAndInstance(page);
      await open2048(page, { board: MERGE_BOARD });
      await expectFreshDocumentAndInstance(page);
      await expectReadyBoard(page, { board: MERGE_BOARD, seed: 1 });
      await expect(page.getByTestId('score')).toHaveText('0');

      // A deterministic merge scores 8, strictly above easy's 5: the HUD updates
      // immediately, only easy's key is written and the other keys stay untouched.
      await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('ArrowLeft');
      await expect(page.getByTestId('score')).toHaveText('8');
      await expect(page.getByTestId('best')).toHaveText('8');
      await expect.poll(() => readStoredBestScore(page, 'easy')).toBe('8');
      expect(await readStoredBestScore(page, 'normal')).toBeNull();
      expect(await readStoredBestScore(page, 'hard')).toBe('90');
      expect(await readStoredLegacyBestScore(page)).toBeNull();

      await page.reload();
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
      await expectReadyBoard(page, { board: MERGE_BOARD, seed: 1 });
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
