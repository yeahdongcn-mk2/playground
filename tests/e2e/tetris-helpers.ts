import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import type { TetrisDuelSnapshot } from '../../src/games/tetris/duel';
import type { TetrisSnapshot, TetrominoType } from '../../src/games/tetris/engine';

export const TETRIS_WIDTH = 10;
export const TETRIS_HEIGHT = 20;

export type BestScoreTier = 'easy' | 'normal' | 'hard';

const BEST_SCORE_KEY_PREFIX = 'playground:v1:tetris.best.';
const BEST_SCORE_SEED_MARKER = 'playground:e2e:tetris-best-seeded';

/** Namespaced localStorage key for one tier's tetris best score. */
export function bestScoreKey(tier: BestScoreTier): string {
  return `${BEST_SCORE_KEY_PREFIX}${tier}`;
}

/** Read one tier's raw best-score value from localStorage. */
export function readStoredBestScore(
  page: Page,
  tier: BestScoreTier,
): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), bestScoreKey(tier));
}

export interface SeedTetrisBestScoresOptions {
  readonly easy?: number;
  readonly normal?: number;
  readonly hard?: number;
}

/**
 * Seed per-tier best scores once per browser context before the tetris view
 * mounts. `addInitScript` also runs on later reloads, so the sessionStorage
 * marker stops a reload from restoring the seeded value over a score the test
 * just recorded.
 */
export async function seedTetrisBestScores(
  page: Page,
  scores: SeedTetrisBestScoresOptions,
): Promise<void> {
  const pairs: Array<[string, string]> = [];
  for (const tier of ['easy', 'normal', 'hard'] as const) {
    const score = scores[tier];
    if (score !== undefined) {
      pairs.push([bestScoreKey(tier), String(score)]);
    }
  }
  if (pairs.length === 0) {
    return;
  }
  await page.addInitScript(
    ({ marker, entries }) => {
      if (sessionStorage.getItem(marker) !== null) {
        return;
      }
      for (const [key, value] of entries) {
        localStorage.setItem(key, value);
      }
      sessionStorage.setItem(marker, '1');
    },
    { marker: BEST_SCORE_SEED_MARKER, entries: pairs },
  );
}

/** A bottom row with a two-cell gap so an O piece completes it. */
export function boardWithBottomGap(): string[] {
  const gap = 2;
  const emptyRow = '.'.repeat(TETRIS_WIDTH);
  const bottom = `${'I'.repeat(TETRIS_WIDTH - gap)}${'.'.repeat(gap)}`;
  return [...Array.from({ length: TETRIS_HEIGHT - 1 }, () => emptyRow), bottom];
}

export interface OpenTetrisOptions {
  /** Dev-only first piece, e.g. "T". */
  piece?: TetrominoType;
  /**
   * Dev-only starting stack, one string per row from top to bottom. "." is an
   * empty cell and a piece letter fills the cell, e.g. `IIIIIIII..` for a
   * bottom row with a two-cell gap.
   */
  board?: readonly string[];
}

export async function openTetris(page: Page, options: OpenTetrisOptions = {}): Promise<void> {
  const params = new URLSearchParams({ debug: '1' });
  if (options.piece) {
    params.set('piece', options.piece);
  }
  if (options.board) {
    params.set('board', options.board.join('/'));
  }

  await page.goto(`/#/games/tetris?${params.toString()}`);
  await expect(page.getByTestId('tetris-game')).toBeVisible();
  await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
  await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
  await expect.poll(() => readStatus(page)).toBe('ready');
}

export interface OpenTetrisDuelOptions {
  /** Dev-only shared opening seed, e.g. 37. */
  readonly seed?: number;
  /** Dev-only player 1 starting stack, one string per row from top to bottom. */
  readonly p1Board?: readonly string[];
  /** Dev-only player 2 starting stack, one string per row from top to bottom. */
  readonly p2Board?: readonly string[];
  /** Dev-only player 1 first active piece. */
  readonly p1Piece?: TetrominoType;
  /** Dev-only player 2 first active piece. */
  readonly p2Piece?: TetrominoType;
  /** Dev-only player 1 upcoming pieces, consumed before the 7-bag. */
  readonly p1Next?: readonly TetrominoType[];
  /** Dev-only player 2 upcoming pieces, consumed before the 7-bag. */
  readonly p2Next?: readonly TetrominoType[];
  /** Dev-only fixed duel step count; the captured frame freezes afterwards. */
  readonly ticks?: number;
}

/** Open the tetris ready entry with the duel debug seam parameters applied. */
export async function openTetrisDuel(
  page: Page,
  options: OpenTetrisDuelOptions = {},
): Promise<void> {
  const params = new URLSearchParams({ debug: '1' });
  if (options.seed !== undefined) {
    params.set('seed', String(options.seed));
  }
  if (options.p1Board) {
    params.set('p1Board', options.p1Board.join('/'));
  }
  if (options.p2Board) {
    params.set('p2Board', options.p2Board.join('/'));
  }
  if (options.p1Piece) {
    params.set('p1Piece', options.p1Piece);
  }
  if (options.p2Piece) {
    params.set('p2Piece', options.p2Piece);
  }
  if (options.p1Next) {
    params.set('p1Next', options.p1Next.join(','));
  }
  if (options.p2Next) {
    params.set('p2Next', options.p2Next.join(','));
  }
  if (options.ticks !== undefined) {
    params.set('ticks', String(options.ticks));
  }

  await page.goto(`/#/games/tetris?${params.toString()}`);
  await expect(page.getByTestId('tetris-game')).toBeVisible();
  await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
  await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
  await expect.poll(() => readStatus(page)).toBe('ready');
}

/** Read the read-only two-player snapshot; `null` outside a duel. */
export function readDuelState(page: Page): Promise<TetrisDuelSnapshot | null> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: {
          gameId: string;
          getDuelState?: () => TetrisDuelSnapshot | null;
        };
      }
    ).__playground;
    if (!api) {
      throw new Error('Playwright debug API is not available');
    }
    return api.getDuelState?.() ?? null;
  });
}

export function readState(page: Page): Promise<TetrisSnapshot> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => TetrisSnapshot };
      }
    ).__playground;
    if (!api) {
      throw new Error('Playwright debug API is not available');
    }
    return api.getState();
  });
}

export async function readStatus(page: Page): Promise<TetrisSnapshot['status'] | 'missing'> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => TetrisSnapshot };
      }
    ).__playground;
    return api?.getState().status ?? 'missing';
  });
}

export async function startGame(page: Page): Promise<void> {
  await page.keyboard.press('Space');
  await expect.poll(() => readStatus(page)).toBe('running');
}

export function lockedCellCount(state: TetrisSnapshot): number {
  return state.board.flat().filter((cell) => cell !== null).length;
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}
