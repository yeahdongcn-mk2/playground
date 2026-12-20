import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import { parseRoute } from '../../src/app/router';
import type { Game2048Snapshot } from '../../src/games/2048/engine';

export const DIFFICULTY_KEY = 'playground:v1:2048.difficulty';

/** Namespaced localStorage key for the resumable normal/daily 2048 round. */
export const RUN_SAVE_KEY = 'playground:v1:2048.run';

export type BestScoreTier = 'easy' | 'normal' | 'hard';

const BEST_SCORE_KEY_PREFIX = 'playground:v1:2048.best.';
const LEGACY_BEST_SCORE_KEY = 'playground:v1:2048.best';
const BEST_SCORE_SEED_MARKER = 'playground:e2e:2048-best-seeded';

/** Namespaced localStorage key for one tier's 2048 best score. */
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

/** Read the legacy single-key normal high score, which must stay untouched. */
export function readStoredLegacyBestScore(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), LEGACY_BEST_SCORE_KEY);
}

export interface Seed2048BestScoresOptions {
  readonly easy?: number;
  readonly normal?: number;
  readonly hard?: number;
}

/**
 * Seed per-tier best scores once per browser context before the 2048 view
 * mounts. `addInitScript` also runs on later reloads, so the sessionStorage
 * marker stops a reload from restoring the seeded value over a score the test
 * just recorded.
 */
export async function seed2048BestScores(
  page: Page,
  scores: Seed2048BestScoresOptions,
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

/** One difficulty button inside the 2048 selector. */
export function difficultyButton(
  page: Page,
  tier: BestScoreTier,
): Locator {
  return page
    .getByTestId('difficulty-selector')
    .locator(`[data-difficulty="${tier}"]`);
}

/** Number of occupied cells on the current 2048 board. */
export async function countTiles(page: Page): Promise<number> {
  const state = await readState(page);
  return state.board.flat().filter((value) => value !== null).length;
}

export interface Open2048Options {
  /** Debug-only starting board, row-major from top to bottom; null is empty. */
  board?: readonly (readonly (number | null)[])[];
  /** Legacy `renderer` query hint; 2048 always renders on the Canvas 2D runtime. */
  renderer?: 'canvas';
  /** Debug RNG seed; when omitted the seam falls back to seed 1. */
  seed?: number;
}

/** Fixed 2x2 block of equal tiles: moving left merges twice, scoring 8. */
export const MERGE_BOARD = [
  [2, 2, null, null],
  [2, 2, null, null],
  [null, null, null, null],
  [null, null, null, null],
] as const;

/**
 * Full board with a single merge pair. Moving left merges the pair, the only
 * spawned tile lands in the vacated top-right cell, and whichever 2/4 appears
 * leaves no equal neighbours: the run ends deterministically.
 */
export const NEAR_STUCK_BOARD = [
  [2, 2, 16, 8],
  [8, 4, 2, 16],
  [4, 8, 16, 2],
  [16, 2, 4, 8],
] as const;

function encodeBoard(board: readonly (readonly (number | null)[])[]): string {
  return board
    .map((row) => row.map((value) => (value === null ? '.' : String(value))).join(','))
    .join('/');
}

interface Open2048DebugApi {
  gameId: string;
  getState: () => Game2048Snapshot;
  destroy?: () => void;
  /** Marks the API mounted before this helper's navigation, so it cannot be reused. */
  __open2048Stale?: boolean;
}

interface Open2048DebugWindow {
  __playground?: Open2048DebugApi;
  /** Present only on the document that started a forced full reload. */
  __open2048ReloadedDocument?: boolean;
}

function is2048Route(page: Page): boolean {
  const url = page.url();
  if (url === '' || url === 'about:blank') {
    return false;
  }
  const route = parseRoute(new URL(url).hash);
  return route.kind === 'game' && route.id === '2048';
}

async function markCurrentDebugApiStale(page: Page): Promise<void> {
  await page.evaluate(() => {
    const debug = window as unknown as Open2048DebugWindow;
    if (debug.__playground) {
      debug.__playground.__open2048Stale = true;
    }
  });
}

/** Session marker consumed by the one-shot fresh-mount cleanup below. */
const RUN_SAVE_CLEAR_MARKER = 'playground:e2e:clear-2048-run-save';

/** Pages that already received the one-shot resume-save cleanup init script. */
const freshRunSavePages = new WeakSet<Page>();

/**
 * Drop any resumable 2048 round before the next mount. The old document may
 * flush its active round on `visibilitychange` / `pagehide` while navigating,
 * so the stored key is removed before navigation and again by a one-shot init
 * script at the start of the new document; the session marker makes that
 * script a no-op for later reloads and for tests that exercise resume itself.
 */
async function clearRunSaveForFreshMount(page: Page): Promise<void> {
  if (!freshRunSavePages.has(page)) {
    freshRunSavePages.add(page);
    await page.addInitScript(
      ({ runSaveKey, marker }) => {
        try {
          if (sessionStorage.getItem(marker) === null) {
            return;
          }
          localStorage.removeItem(runSaveKey);
          sessionStorage.removeItem(marker);
        } catch {
          // Opaque origins such as about:blank have no storage.
        }
      },
      { runSaveKey: RUN_SAVE_KEY, marker: RUN_SAVE_CLEAR_MARKER },
    );
  }
  if (!/^https?:/.test(page.url())) {
    return;
  }
  await page.evaluate(
    ({ runSaveKey, marker }) => {
      localStorage.removeItem(runSaveKey);
      sessionStorage.setItem(marker, '1');
    },
    { runSaveKey: RUN_SAVE_KEY, marker: RUN_SAVE_CLEAR_MARKER },
  );
}

export async function open2048(page: Page, options: Open2048Options = {}): Promise<void> {
  const params = new URLSearchParams({ debug: '1' });
  if (options.board) {
    params.set('board', encodeBoard(options.board));
  }
  if (options.renderer) {
    params.set('renderer', options.renderer);
  }
  if (options.seed !== undefined) {
    params.set('seed', String(options.seed));
  }
  const url = `/#/games/2048?${params.toString()}`;
  const wasOn2048Route = is2048Route(page);
  await clearRunSaveForFreshMount(page);

  if (wasOn2048Route) {
    // `page.goto` to another hash on the same route is a same-document
    // navigation: the old 2048 instance stays mounted, so old visibility,
    // title and status assertions still hold while the hashchange teardown
    // races the next input. Replace the URL without firing hashchange, then
    // reload so this call always mounts a fresh document and instance.
    await page.evaluate((targetUrl) => {
      const debug = window as unknown as Open2048DebugWindow;
      if (debug.__playground) {
        debug.__playground.__open2048Stale = true;
      }
      history.replaceState(null, '', targetUrl);
      debug.__open2048ReloadedDocument = true;
    }, url);
    await page.reload();
  } else {
    await markCurrentDebugApiStale(page);
    await page.goto(url);
  }

  await expect(page.getByTestId('2048-game')).toBeVisible();
  await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
  await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
  await expect.poll(() => readStatus(page)).toBe('playing');

  // Confirm the API belongs to the instance this call mounted: either the old
  // document is gone (same-route reload) or the previously mounted API was
  // marked stale before navigating, so a leftover instance cannot satisfy it.
  // This runs after the DOM readiness checks because those already wait for
  // the fresh mount under slow WebKit load; polling first would tighten the
  // existing budget and turn a slow but healthy mount into a false failure.
  await expect
    .poll(
      () =>
        page.evaluate((mustBeReloadedDocument) => {
          const debug = window as unknown as Open2048DebugWindow;
          if (
            mustBeReloadedDocument &&
            debug.__open2048ReloadedDocument === true
          ) {
            return false;
          }
          const api = debug.__playground;
          return (
            api !== undefined &&
            api.gameId === '2048' &&
            api.__open2048Stale !== true
          );
        }, wasOn2048Route),
      { message: '2048 debug API must belong to the freshly mounted instance' },
    )
    .toBe(true);

  // Every `open2048` is a fresh debug mount: a saved round from an earlier
  // open must never replace the requested ready board with the resume prompt.
  await expect(page.getByTestId('run-resume')).toHaveCount(0);
  await expect(page.getByTestId('run-discard')).toBeHidden();
  await expect(
    page.getByTestId('overlay').getByRole('button', { name: '开始游戏' }),
  ).toBeVisible();
}

export function readState(page: Page): Promise<Game2048Snapshot> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => Game2048Snapshot };
      }
    ).__playground;
    if (!api) {
      throw new Error('Playwright debug API is not available');
    }
    return api.getState();
  });
}

export async function readStatus(
  page: Page,
): Promise<Game2048Snapshot['status'] | 'missing'> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => Game2048Snapshot };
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
 * Exact RGB histogram of the Canvas 2D runtime's canvas backing store, keyed as
 * `r,g,b`. The 2048 scene paints through a 2D context, so pixels can be read
 * directly and compared with the palette.
 */
export async function readCanvasColorCounts(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="2048-board"] canvas',
    );
    if (!canvas) {
      throw new Error('2048 canvas is missing');
    }
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('2048 canvas is not a 2D canvas');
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

/** Call the debug-only destroy seam without changing the route. */
export async function destroyDebugGame(page: Page): Promise<void> {
  await page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; destroy?: () => void };
      }
    ).__playground;
    if (api?.gameId !== '2048' || !api.destroy) {
      throw new Error('2048 debug destroy seam is not available');
    }
    api.destroy();
  });
}

/** Number of pixels in the Canvas 2D runtime's canvas backing store. */
export async function readCanvasPixelCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="2048-board"] canvas',
    );
    if (!canvas) {
      throw new Error('2048 canvas is missing');
    }
    return canvas.width * canvas.height;
  });
}
