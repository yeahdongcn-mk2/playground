import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import {
  DEFAULT_BREAKOUT_CONFIG,
  type BreakoutSnapshot,
} from '../../src/games/breakout/engine';

export const DIFFICULTY_KEY = 'playground:v1:breakout.difficulty';

/** Namespaced localStorage key of an unfinished ordinary/daily breakout round. */
export const RUN_SAVE_KEY = 'playground:v1:breakout.run';

export type BreakoutTier = 'easy' | 'normal' | 'hard';

const BEST_SCORE_KEY_PREFIX = 'playground:v1:breakout.best.';
const BEST_SCORE_SEED_MARKER = 'playground:e2e:breakout-best-seeded';

/** Namespaced localStorage key for one tier's breakout best score. */
export function bestScoreKey(tier: BreakoutTier): string {
  return `${BEST_SCORE_KEY_PREFIX}${tier}`;
}

export interface SeedBreakoutBestScoresOptions {
  readonly easy?: number;
  readonly normal?: number;
  readonly hard?: number;
}

/**
 * Seed per-tier best scores once per browser context before the breakout view
 * mounts. `addInitScript` also runs on later reloads, so the sessionStorage
 * marker stops a reload from restoring the seeded value over a score the test
 * just recorded.
 */
export async function seedBreakoutBestScores(
  page: Page,
  scores: SeedBreakoutBestScoresOptions,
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

/** Read one tier's raw best-score value from localStorage. */
export function readStoredBestScore(
  page: Page,
  tier: BreakoutTier,
): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), bestScoreKey(tier));
}

/** One difficulty button inside the breakout selector. */
export function difficultyButton(
  page: Page,
  tier: BreakoutTier,
): Locator {
  return page
    .getByTestId('difficulty-selector')
    .locator(`[data-difficulty="${tier}"]`);
}

export interface BreakoutBrickSpec {
  readonly row: number;
  readonly col: number;
}

export interface OpenBreakoutOptions {
  /** Fixed starting bricks in the engine's logical grid. */
  readonly bricks?: readonly BreakoutBrickSpec[];
  /** Fixed starting ball in logical court units. */
  readonly ball?: { readonly x: number; readonly y: number; readonly vx: number; readonly vy: number };
  readonly level?: number;
  readonly seed?: number;
  /** Starting lives (1-9 debug override). */
  readonly lives?: number;
  /** Ball speed in logical units per second (max 680). */
  readonly speed?: number;
}

const BRICK_WIDTH =
  (DEFAULT_BREAKOUT_CONFIG.width -
    2 * DEFAULT_BREAKOUT_CONFIG.brickSideMargin -
    (DEFAULT_BREAKOUT_CONFIG.brickColumns - 1) * DEFAULT_BREAKOUT_CONFIG.brickGap) /
  DEFAULT_BREAKOUT_CONFIG.brickColumns;

/** A ball already aimed at the bottom edge of brick (row 0, col 0). */
export const BALL_UNDER_FIRST_BRICK = {
  x: DEFAULT_BREAKOUT_CONFIG.brickSideMargin + BRICK_WIDTH / 2,
  y:
    DEFAULT_BREAKOUT_CONFIG.brickTop +
    DEFAULT_BREAKOUT_CONFIG.brickHeight +
    DEFAULT_BREAKOUT_CONFIG.ballRadius -
    1,
  vx: 0,
  vy: -200,
} as const;

function ballParam(ball: OpenBreakoutOptions['ball']): string {
  return [ball?.x, ball?.y, ball?.vx, ball?.vy].join(',');
}

export async function openBreakout(
  page: Page,
  options: OpenBreakoutOptions = {},
): Promise<void> {
  const params = new URLSearchParams({ debug: '1' });
  if (options.bricks) {
    params.set(
      'bricks',
      options.bricks.map((brick) => `${brick.row},${brick.col}`).join(';'),
    );
  }
  if (options.ball) {
    params.set('ball', ballParam(options.ball));
  }
  if (options.level !== undefined) {
    params.set('level', String(options.level));
  }
  if (options.seed !== undefined) {
    params.set('seed', String(options.seed));
  }
  if (options.lives !== undefined) {
    params.set('lives', String(options.lives));
  }
  if (options.speed !== undefined) {
    params.set('speed', String(options.speed));
  }

  await page.goto(`/#/games/breakout?${params.toString()}`);
  await expect(page.getByTestId('breakout-game')).toBeVisible();
  await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
  await expect(page.getByTestId('breakout-game')).not.toHaveAttribute(
    'data-status',
    'loading',
  );
  await expect.poll(() => readStatus(page)).not.toBe('missing');
}

export function readState(page: Page): Promise<BreakoutSnapshot> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => BreakoutSnapshot };
      }
    ).__playground;
    if (!api) {
      throw new Error('Playwright breakout debug API is not available');
    }
    return api.getState();
  });
}

export async function readStatus(
  page: Page,
): Promise<BreakoutSnapshot['status'] | 'missing'> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => BreakoutSnapshot };
      }
    ).__playground;
    return api?.getState().status ?? 'missing';
  });
}

export async function startGame(page: Page): Promise<void> {
  await page.getByTestId('overlay').getByRole('button', { name: '开始游戏' }).click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('status')).toHaveText('进行中');
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}

/**
 * Play until the current ball falls past the bottom without being saved.
 *
 * The loop runs inside the page so it can follow the ball every ~30 ms and
 * move the paddle to the opposite half. It starts a serve when the engine is
 * waiting for one, and returns once one life was lost. Deterministic seeds plus
 * the paddle-away strategy keep the test independent of the serve direction.
 */
export async function forceMiss(page: Page): Promise<void> {
  const outcome = await page.evaluate(async () => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => BreakoutSnapshot };
      }
    ).__playground;
    if (!api) {
      throw new Error('Playwright breakout debug API is not available');
    }
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="breakout-board"] canvas',
    );
    const overlay = document.querySelector<HTMLElement>('[data-testid="overlay"]');
    if (!canvas) {
      throw new Error('Breakout canvas is missing');
    }

    const startLives = api.getState().lives;
    if (startLives <= 0) {
      return 'already-over';
    }

    const deadline = performance.now() + 25_000;
    while (performance.now() < deadline) {
      const state = api.getState();
      if (state.lives < startLives) {
        return 'lost';
      }
      if (state.status === 'gameover' || state.status === 'levelclear') {
        return state.status;
      }
      if (state.status === 'ready' && overlay && !overlay.hidden) {
        overlay
          .querySelector<HTMLButtonElement>('button[data-action="primary"]')
          ?.click();
      }
      if (state.status === 'running') {
        const rect = canvas.getBoundingClientRect();
        const clientX =
          state.ball.x < state.width / 2 ? rect.right - 2 : rect.left + 2;
        const clientY = rect.top + rect.height * 0.8;
        const init = {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          clientX,
          clientY,
        };
        canvas.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
    }
    return 'timeout';
  });

  expect(outcome, 'the ball should be missed').toBe('lost');
}

/**
 * Exact RGB histogram of the Canvas 2D runtime's canvas backing store, keyed as
 * `r,g,b`. The breakout scene paints through a 2D context, so pixels can be read
 * directly and compared with the palette.
 */
export async function readCanvasColorCounts(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="breakout-board"] canvas',
    );
    if (!canvas) {
      throw new Error('Breakout canvas is missing');
    }
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Breakout canvas is not a 2D canvas');
    }
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const counts: Record<string, number> = {};
    for (let index = 0; index < data.length; index += 4) {
      const key = `${data[index]},${data[index + 1]},${data[index + 2]}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  });
}

/**
 * Histogram key a cleared 2D canvas reads as. The breakout palette never paints
 * pure black, so a histogram made only of this key means nothing has painted.
 */
const TRANSPARENT_PIXEL = '0,0,0';

/** Deterministic signature of an exact RGB histogram, used to compare frames. */
export function canvasColorSignature(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([color, count]) => `${color}:${count}`)
    .join('|');
}

export interface StableCanvasColorCounts {
  /** Pixel count per exact RGB, keyed as `r,g,b`. */
  readonly counts: Record<string, number>;
  /** Sampled pixels, equal to the sum of `counts`. */
  readonly pixelCount: number;
  /** Histogram reads needed to observe two identical painted frames. */
  readonly samples: number;
}

export interface WaitForStableCanvasOptions {
  /** How long two identical painted frames may take; defaults to 10 seconds. */
  readonly timeout?: number;
  /** Delay between histogram reads in milliseconds; defaults to 50 ms. */
  readonly interval?: number;
}

/**
 * Read the canvas histogram only once two consecutive samples match exactly.
 *
 * The canvas can still be transparent right after mount because painting
 * happens on a later frame (issue #802 saw a flake where the sampled histogram
 * was empty). Blank samples never satisfy the wait: a canvas that never paints
 * fails with a timeout instead of returning an empty histogram. Every painted
 * frame is still returned as-is, so a renderer that stops drawing the court, a
 * brick tier, the paddle or the ball keeps failing the callers' pixel-share
 * assertions.
 */
export async function readStableCanvasColorCounts(
  page: Page,
  { timeout = 10_000, interval = 50 }: WaitForStableCanvasOptions = {},
): Promise<StableCanvasColorCounts> {
  const deadline = Date.now() + timeout;
  let previousSignature: string | null = null;
  let samples = 0;
  let lastPaintedCounts: Record<string, number> | undefined;

  for (;;) {
    const counts = await readCanvasColorCounts(page);
    const pixelCount = Object.values(counts).reduce((total, count) => total + count, 0);
    const blank = pixelCount > 0 && (counts[TRANSPARENT_PIXEL] ?? 0) === pixelCount;
    const signature = canvasColorSignature(counts);
    samples += 1;

    if (!blank) {
      lastPaintedCounts = counts;
      if (signature === previousSignature) {
        return { counts, pixelCount, samples };
      }
      previousSignature = signature;
    } else {
      // A blank frame cannot be paired with the frame before or after it.
      previousSignature = null;
    }

    if (Date.now() >= deadline) {
      break;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, interval));
  }

  const painted = lastPaintedCounts
    ? `the last painted sample had ${
        Object.keys(lastPaintedCounts).length
      } distinct RGB values but never repeated`
    : 'every sample was fully transparent, so the canvas never painted';
  throw new Error(
    `Breakout canvas did not render two identical painted samples within ${timeout} ms ` +
      `(${samples} histogram reads; ${painted}). A blank or unstable canvas must fail ` +
      'the rendering assertions instead of being accepted as a settled frame.',
  );
}

/** Number of pixels in the Canvas 2D runtime's canvas backing store. */
export async function readCanvasPixelCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="breakout-board"] canvas',
    );
    if (!canvas) {
      throw new Error('Breakout canvas is missing');
    }
    return canvas.width * canvas.height;
  });
}

/** Call the debug-only destroy seam without changing the route. */
export async function destroyDebugGame(page: Page): Promise<void> {
  await page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; destroy?: () => void };
      }
    ).__playground;
    if (api?.gameId !== 'breakout' || !api.destroy) {
      throw new Error('Breakout debug destroy seam is not available');
    }
    api.destroy();
  });
}

interface PageVisibilityProbeWindow {
  __pageHidden?: boolean;
}

/**
 * Override `document.hidden` and `document.visibilityState` and dispatch
 * `visibilitychange`. Both signals are stubbed because the Canvas 2D runtime
 * reads `visibilityState` while the breakout view reads `hidden`; stubbing only
 * one would let the two pause paths disagree.
 */
export async function setPageHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((hidden) => {
    const probe = window as unknown as PageVisibilityProbeWindow;
    if (probe.__pageHidden === undefined) {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () =>
          Boolean((window as unknown as PageVisibilityProbeWindow).__pageHidden),
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () =>
          (window as unknown as PageVisibilityProbeWindow).__pageHidden
            ? 'hidden'
            : 'visible',
      });
    }
    probe.__pageHidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/** Restore the real visibility getters after {@link setPageHidden}. */
export async function restorePageVisibility(page: Page): Promise<void> {
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    Reflect.deleteProperty(document, 'visibilityState');
    delete (window as unknown as PageVisibilityProbeWindow).__pageHidden;
  });
}
