import type { BrowserContextOptions, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { snakeConfigForDifficulty } from '../../src/games/snake/difficulty';
import { tetrisConfigForDifficulty } from '../../src/games/tetris/difficulty';
import { difficultyConfigFor } from '../../src/games/2048/difficulty';
import { breakoutConfigForDifficulty } from '../../src/games/breakout/difficulty';
import { readState as readSnakeState } from './snake-helpers';
import { readState as readTetrisState } from './tetris-helpers';
import {
  NEAR_STUCK_BOARD,
  readState as read2048State,
} from './2048-helpers';
import { readState as readBreakoutState } from './breakout-helpers';

/** The four games that remember a local difficulty preference. */
export const DIFFICULTY_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
] as const;

export type DifficultyGameId = (typeof DIFFICULTY_GAME_IDS)[number];

/** The three shared tiers, ordered from easiest to hardest. */
export const DIFFICULTY_TIERS = ['easy', 'normal', 'hard'] as const;

export type DifficultyTier = (typeof DIFFICULTY_TIERS)[number];

/** The exact localStorage key each game stores its preference under. */
export function difficultyKey(gameId: DifficultyGameId): string {
  return `playground:v1:${gameId}.difficulty`;
}

/** One tier button inside the shared difficulty selector. */
export function difficultyButton(
  page: Page,
  tier: DifficultyTier,
): Locator {
  return page
    .getByTestId('difficulty-selector')
    .locator(`[data-difficulty="${tier}"]`);
}

/** Read one game's stored local preference, or null when it is unset. */
export function readDifficultyPreference(
  page: Page,
  gameId: DifficultyGameId,
): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), difficultyKey(gameId));
}

/** Write one game's local preference before the next game mount. */
export async function writeDifficultyPreference(
  page: Page,
  gameId: DifficultyGameId,
  tier: DifficultyTier,
): Promise<void> {
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [difficultyKey(gameId), tier] as const,
  );
}

/** Assert the selector shows exactly the expected tier as pressed. */
export async function expectDifficultySelector(
  page: Page,
  tier: DifficultyTier,
): Promise<void> {
  const selector = page.getByTestId('difficulty-selector');
  await expect(selector).toBeVisible();
  await expect(difficultyButton(page, tier)).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(selector.locator('[aria-pressed="true"]')).toHaveCount(1);
}

/** Assert a freshly mounted game opened with the expected tier's tuning. */
export async function expectEngineDifficulty(
  page: Page,
  gameId: DifficultyGameId,
  tier: DifficultyTier,
): Promise<void> {
  switch (gameId) {
    case 'snake': {
      const state = await readSnakeState(page);
      expect(state.stepMs).toBe(
        snakeConfigForDifficulty(tier).initialStepMs,
      );
      break;
    }
    case 'tetris': {
      const state = await readTetrisState(page);
      expect(state.gravityMs).toBe(
        tetrisConfigForDifficulty(tier).initialGravityMs,
      );
      break;
    }
    case '2048': {
      const config = difficultyConfigFor(tier);
      const state = await read2048State(page);
      const tiles = state.board
        .flat()
        .filter((value) => value !== null).length;
      expect(tiles, `2048 ${tier} opening tile count`).toBe(
        config.initialTiles,
      );
      break;
    }
    case 'breakout': {
      const config = breakoutConfigForDifficulty(tier);
      const state = await readBreakoutState(page);
      expect(state.lives).toBe(config.lives);
      expect(state.ballSpeed).toBe(config.ballSpeed);
      expect(state.paddle.width).toBe(config.paddleWidth);
      break;
    }
  }
}

/** Assert both the selected button and the engine's opening tuning. */
export async function expectDifficultyTier(
  page: Page,
  gameId: DifficultyGameId,
  tier: DifficultyTier,
): Promise<void> {
  await expectDifficultySelector(page, tier);
  await expectEngineDifficulty(page, gameId, tier);
}

/** A full 20x10 Tetris stack, which ends the mounted round immediately. */
function fullTetrisBoard(): string[] {
  return Array.from({ length: 20 }, () => 'IIIIIIIIII');
}

/** Encode the near-stuck 2048 board for its debug query. */
function nearStuck2048Board(): string {
  return NEAR_STUCK_BOARD.map((row) =>
    row.map((value) => (value === null ? '.' : String(value))).join(','),
  ).join('/');
}

/**
 * Debug query that settles one game deterministically without changing the
 * round's seed, difficulty tier or daily/challenge start configuration.
 *
 * Snake uses its fixed tick count to hit the right wall, Tetris mounts a full
 * stack that ends immediately, 2048 starts one merge away from game over and
 * Breakout puts the only remaining life on a falling ball.
 */
export function difficultySettleQuery(gameId: DifficultyGameId): string {
  switch (gameId) {
    case 'snake':
      return 'debug=1&ticks=12';
    case 'tetris':
      return new URLSearchParams({
        debug: '1',
        board: fullTetrisBoard().join('/'),
      }).toString();
    case '2048':
      return new URLSearchParams({
        debug: '1',
        board: nearStuck2048Board(),
      }).toString();
    case 'breakout':
      return new URLSearchParams({
        debug: '1',
        lives: '1',
        ball: '240,700,0,600',
      }).toString();
  }
}

/**
 * Start or observe the deterministic terminal state of a round opened with
 * {@link difficultySettleQuery}, then wait for its settlement actions.
 */
export async function settleGameRound(
  page: Page,
  gameId: DifficultyGameId,
): Promise<void> {
  const root = page.getByTestId(`${gameId}-game`);
  switch (gameId) {
    case 'snake':
      await page
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      break;
    case 'tetris':
      // A full debug stack is already the terminal state on mount.
      break;
    case '2048':
      await page.keyboard.press('ArrowLeft');
      break;
    case 'breakout':
      // The debug ball resumes a running round directly, so no start click.
      break;
  }
  await expect(root).toHaveAttribute('data-status', 'gameover', {
    timeout: 20_000,
  });
  await expect(
    page.getByTestId('overlay-actions').getByTestId('challenge-action'),
  ).toBeVisible({ timeout: 20_000 });
}

/** Build a fresh browser context with the current project's device flags. */
export function cleanContextOptions(): BrowserContextOptions {
  const use = test.info().project.use;
  const baseURL = use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('the Playwright project must define a baseURL');
  }

  const options: BrowserContextOptions = { baseURL, timezoneId: 'UTC' };
  if (use.viewport) {
    options.viewport = use.viewport;
  }
  if (typeof use.deviceScaleFactor === 'number') {
    options.deviceScaleFactor = use.deviceScaleFactor;
  }
  if (typeof use.isMobile === 'boolean') {
    options.isMobile = use.isMobile;
  }
  if (typeof use.hasTouch === 'boolean') {
    options.hasTouch = use.hasTouch;
  }
  if (typeof use.userAgent === 'string') {
    options.userAgent = use.userAgent;
  }
  if (typeof use.reducedMotion === 'string') {
    options.reducedMotion = use.reducedMotion;
  }
  if (typeof use.locale === 'string') {
    options.locale = use.locale;
  }
  if (typeof use.colorScheme === 'string') {
    options.colorScheme = use.colorScheme;
  }
  if (use.serviceWorkers === 'allow' || use.serviceWorkers === 'block') {
    options.serviceWorkers = use.serviceWorkers;
  }
  // `storageState` is deliberately not copied: the fresh context must start
  // with empty storage, which is the premise of the challenge/difficulty case.
  return options;
}
