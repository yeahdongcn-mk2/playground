import type { Locator, Page } from '@playwright/test';
import type {
  Cell,
  MinesweeperConfig,
  MinesweeperSnapshot,
} from '../../src/games/minesweeper/engine';
import { expect } from './fixtures';
import {
  FOCUS_VIEWPORT_TOLERANCE,
  formatFocusSettleFailure,
  focusViewportSignature,
  isFocusedInsideViewport,
  type FocusViewportSnapshot,
} from './minesweeper-focus';
import {
  cancelTouch,
  dispatchTouchPointerEvent,
  endTouch,
  moveTouch,
  startTouch,
  TOUCH_POINTER_ID,
  type TouchGesture,
} from './touch-input';

export interface OpenMinesweeperOptions {
  /** Fixed mine layout, e.g. `[{ row: 0, col: 0 }, ...]`. */
  readonly mines?: readonly Cell[];
  /** Raw `mines=...` value, used to exercise malformed parser input. */
  readonly rawMines?: string;
  /** Seed for the deterministic debug PRNG. */
  readonly seed?: number;
  /** Debug board configuration: rows, columns, mines and first-click policy. */
  readonly rows?: number;
  readonly cols?: number;
  readonly mineCount?: number;
  readonly safeFirst?: boolean;
  /**
   * Expected number of cells. Defaults to `rows * cols`; an explicit value
   * lets a test assert the default board after an invalid config falls back.
   */
  readonly expectedCells?: number;
}

/** A mine wall on row 4 plus one mine in the corner. */
export const LOSS_MINES: readonly Cell[] = [
  { row: 0, col: 0 },
  ...Array.from({ length: 9 }, (_, col) => ({ row: 4, col })),
];

/**
 * The first click below the mine wall. It reveals part of the board without
 * ending the game, so a later click on (0, 0) can lose deterministically.
 */
export const LOSS_SAFE_CLICK = { row: 7, col: 4 } as const;

/** Clicking this mine after {@link LOSS_SAFE_CLICK} loses the game. */
export const LOSS_MINE_CLICK = { row: 0, col: 0 } as const;

/** A block of mines in the top-left corner; revealing (8, 8) wins at once. */
export const WIN_MINES: readonly Cell[] = [
  ...Array.from({ length: 3 }, (_, row) =>
    Array.from({ length: 3 }, (_, col) => ({ row, col })),
  ).flat(),
  { row: 0, col: 3 },
];

/** A blank corner whose flood fill reveals every safe cell. */
export const WIN_CLICK = { row: 8, col: 8 } as const;

/** Fixed first reveal used by the deterministic debug-seed regression tests. */
export const FIRST_REVEAL = { row: 8, col: 8 } as const;

/** Stable row-major signature of a snapshot's planted mine layout. */
export function mineSignature(state: MinesweeperSnapshot): string {
  return state.board
    .flat()
    .filter((cell) => cell.mine)
    .map((cell) => `${cell.row},${cell.col}`)
    .join(';');
}

/**
 * Reveal the fixed first cell and return the resulting mine layout signature.
 * The first reveal is always safe, so the game keeps playing.
 */
export async function revealFirstCellMines(page: Page): Promise<string> {
  await cellLocator(page, FIRST_REVEAL.row, FIRST_REVEAL.col).click();
  await expect(page.getByTestId('status')).toHaveText('进行中');
  const state = await readState(page);
  expect(state.status).toBe('playing');
  expect(state.board.flat().filter((cell) => cell.mine)).toHaveLength(10);
  return mineSignature(state);
}

/**
 * Dismiss an opening resume prompt left by an earlier mount on the same page.
 *
 * Hash-only navigation destroys the old view after it flushed its playing
 * round to `playground:v1:minesweeper.run`, so a second `openMinesweeper()`
 * within one test can land on the resume prompt instead of a fresh board.
 * Clicking `run-discard` clears that key and restarts the ready board, which
 * keeps the gameplay tests' original fresh-board semantics. The prompt is
 * already mounted by the time `openMinesweeper()` observes the new debug API,
 * so the check cannot race the mount. Returns whether a prompt was dismissed.
 */
export async function discardResumePromptIfPresent(
  page: Page,
): Promise<boolean> {
  const prompt = page.getByTestId('run-resume-prompt');
  if ((await prompt.count()) === 0) {
    return false;
  }
  await expect(prompt).toBeVisible();
  await page.getByTestId('run-discard').click();
  await expect(prompt).toHaveCount(0);
  // Discarding restarts the board and focuses the restart control, which can
  // scroll a tall phone board down; a fresh open starts at the top of the page.
  await page.evaluate(() => window.scrollTo(0, 0));
  return true;
}

export function cellLocator(page: Page, row: number, col: number): Locator {
  return page.getByTestId(`cell-${row}-${col}`);
}

export type DifficultyId = 'beginner' | 'intermediate' | 'expert';

/** The preset button for one built-in difficulty. */
export function difficultyButton(page: Page, id: DifficultyId): Locator {
  return page.getByTestId(`difficulty-${id}`);
}

/**
 * Assert exactly one preset is pressed, or none for a custom board. The three
 * built-in ids are checked every time so a stale `aria-pressed` is caught.
 */
export async function expectActiveDifficulty(
  page: Page,
  active: DifficultyId | null,
): Promise<void> {
  const ids: readonly DifficultyId[] = ['beginner', 'intermediate', 'expert'];
  for (const id of ids) {
    await expect(difficultyButton(page, id)).toHaveAttribute(
      'aria-pressed',
      String(id === active),
    );
  }
}

/** Fill the three custom fields and submit the form. */
export async function submitCustomDifficulty(
  page: Page,
  rows: number | string,
  cols: number | string,
  mines: number | string,
): Promise<void> {
  await page.getByTestId('custom-rows').fill(String(rows));
  await page.getByTestId('custom-cols').fill(String(cols));
  await page.getByTestId('custom-mines').fill(String(mines));
  await page.getByTestId('custom-difficulty-submit').click();
}

/** Wait until the live clock has advanced past a displayed 0:00. */
export async function expectClockRunning(page: Page): Promise<void> {
  await expect(page.getByTestId('status')).toHaveText('进行中');
  await expect(page.getByTestId('timer')).not.toHaveText('0:00');
}

async function cellCenter(
  page: Page,
  row: number,
  col: number,
): Promise<{ x: number; y: number }> {
  const box = await cellLocator(page, row, col).boundingBox();
  if (!box) {
    throw new Error(`cell-${row}-${col} has no bounding box`);
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A real touch tap, so both engines emit the pointer/click pair a finger does. */
export async function tapCell(page: Page, row: number, col: number): Promise<void> {
  const point = await cellCenter(page, row, col);
  await page.touchscreen.tap(point.x, point.y);
}

/**
 * Dispatch a synthetic touch PointerEvent on a cell. A single gesture needs
 * more control than `page.touchscreen` offers (two pointer ids at once, or a
 * click that arrives after a long hold), so the suppression tests inject the
 * exact events on the cell. Touch events keep the real `pointerType: 'touch'`;
 * the mouse-mediated release click is 'mouse' with `detail: 1`.
 */
export async function dispatchTouchPointer(
  page: Page,
  row: number,
  col: number,
  type: 'pointerdown' | 'pointerup' | 'click',
  pointerId: number,
): Promise<void> {
  const point = await cellCenter(page, row, col);
  const click = type === 'click';
  await dispatchTouchPointerEvent(page, type, point, pointerId, {
    target: cellLocator(page, row, col),
    detail: click ? 1 : 0,
    pointerType: click ? 'mouse' : 'touch',
  });
}

/**
 * One held touch. The shared helper dispatches the pointer events a real touch
 * produces (`pointerdown` / `pointermove` / `pointerup` plus the release click)
 * on both engines, so Chromium and WebKit exercise the same view code path.
 */
export interface CellPress {
  readonly gesture: TouchGesture;
  readonly row: number;
  readonly col: number;
  readonly point: { readonly x: number; readonly y: number };
}

/** Begin a held touch press on a cell and keep it down until released. */
export async function startCellPress(
  page: Page,
  row: number,
  col: number,
): Promise<CellPress> {
  const point = await cellCenter(page, row, col);
  const gesture = await startTouch(page, point, {
    target: cellLocator(page, row, col),
    pointerId: TOUCH_POINTER_ID,
  });
  return {
    gesture,
    row,
    col,
    point,
  };
}

export async function moveCellPress(
  press: CellPress,
  dx: number,
  dy: number,
): Promise<void> {
  await moveTouch(press.gesture, {
    x: press.point.x + dx,
    y: press.point.y + dy,
  });
}

/** Release a press with the release click a real touch would produce. */
export async function endCellPress(press: CellPress): Promise<void> {
  // A long press or cancelled gesture must consume this release click.
  await endTouch(press.gesture, { click: true });
}

/** Cancel a press (browser scroll or gesture takeover). */
export async function cancelCellPress(press: CellPress): Promise<void> {
  await cancelTouch(press.gesture);
}

export async function longPressCell(
  page: Page,
  row: number,
  col: number,
  holdMs = 650,
): Promise<void> {
  const press = await startCellPress(page, row, col);
  await page.waitForTimeout(holdMs);
  await endCellPress(press);
}

/** Assert the document does not scroll horizontally. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}

/** Assert an element is fully inside the current phone viewport. */
export async function expectInsideViewport(
  page: Page,
  locator: Locator,
  label: string,
): Promise<void> {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  expect(box, `${label} should have a bounding box`).not.toBeNull();
  expect(viewport, 'viewport size should be available').not.toBeNull();
  if (!box || !viewport) {
    return;
  }
  expect(box.x, `${label} should start inside the viewport`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${label} should start inside the viewport`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label} should end inside the viewport`).toBeLessThanOrEqual(
    viewport.width + FOCUS_VIEWPORT_TOLERANCE,
  );
  expect(box.y + box.height, `${label} should end inside the viewport`).toBeLessThanOrEqual(
    viewport.height + FOCUS_VIEWPORT_TOLERANCE,
  );
}

export interface FocusInsideViewportOptions {
  /**
   * Failure budget for the poll; defaults to 5 seconds. It is not a fixed
   * wait: the helper returns as soon as the condition holds.
   */
  readonly timeout?: number;
  /** First poll interval; later retries back off to twice and four times it. */
  readonly pollInterval?: number;
}

/** Read one focus / scroll / layout observation for `locator`. */
async function readFocusViewportSnapshot(
  page: Page,
  locator: Locator,
): Promise<FocusViewportSnapshot> {
  const viewport = page.viewportSize();
  if (!viewport) {
    throw new Error('focus / viewport helper requires a fixed viewport size');
  }
  const state = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const active = document.activeElement;
    const activeTestId =
      active instanceof HTMLElement ? (active.dataset.testid ?? null) : null;
    return {
      focused: active === element,
      activeTestId,
      activeTag: active?.tagName.toLowerCase() ?? null,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      targetTestId: element.getAttribute('data-testid'),
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      },
      at: performance.now(),
    };
  });
  return {
    ...state,
    viewport: { width: viewport.width, height: viewport.height },
  };
}

/**
 * Wait until `locator` is `document.activeElement` and its whole bounding box
 * is inside the current viewport, keeping the same strict left / top bound and
 * 0.5px right / bottom tolerance as {@link expectInsideViewport}.
 *
 * Focus alone is not enough: after a restart WebKit applies the focus
 * auto-scroll a moment after the synchronous `focus()` call, and the board
 * reflow can move the control again. An immediate `toBeFocused()` +
 * `boundingBox()` pair therefore races the browser under parallel load. This
 * helper polls the combined condition instead of widening the coordinate
 * assertion, skipping, or waiting a fixed long time.
 *
 * On timeout the error carries the trigger snapshot, the latest `scrollY` /
 * rect / viewport / active-element testid and tag, and the deduplicated reflow
 * history, so "the focus auto-scroll never landed" stays distinguishable from
 * "layout was still settling" and from a product layout regression.
 */
export async function expectFocusedInsideViewport(
  page: Page,
  locator: Locator,
  label: string,
  { timeout = 5_000, pollInterval = 50 }: FocusInsideViewportOptions = {},
): Promise<void> {
  const trigger = await readFocusViewportSnapshot(page, locator);
  const reflow: FocusViewportSnapshot[] = [];
  let latest = trigger;
  let sampleCount = 1;

  try {
    await expect
      .poll(
        async () => {
          const snapshot = await readFocusViewportSnapshot(page, locator);
          sampleCount += 1;
          latest = snapshot;
          const previous = reflow.at(-1) ?? trigger;
          if (focusViewportSignature(snapshot) !== focusViewportSignature(previous)) {
            reflow.push(snapshot);
          }
          return isFocusedInsideViewport(snapshot);
        },
        {
          timeout,
          intervals: [pollInterval, pollInterval * 2, pollInterval * 4],
        },
      )
      .toBe(true);
  } catch (error) {
    throw new Error(
      formatFocusSettleFailure({
        label,
        timeout,
        trigger,
        latest,
        reflow,
        sampleCount,
      }),
      { cause: error },
    );
  }
}

export interface FirstScreenContractOptions {
  /**
   * Also assert the compact restart entry is fully inside the first screen.
   * Every supported phone viewport (including the 360x640 / 375x667 short
   * screens fixed for Issue #60) now guarantees the entry in both Chromium
   * and WebKit.
   */
  readonly restartEntry?: boolean;
}

/**
 * The shared narrow-screen first-screen contract for a phone viewport: the page
 * does not scroll horizontally, all 81 cells are at least `minimumCellSize` px
 * in both directions and roughly square, and both HUD readouts, the back link
 * and the touch hint are fully inside the viewport.
 *
 * `restartEntry` also asserts the compact restart entry is fully inside the
 * first screen; it is safe to enable for every viewport covered by the
 * Chromium and WebKit contract matrices.
 */
export async function expectFirstScreenContract(
  page: Page,
  minimumCellSize: number,
  options: FirstScreenContractOptions = {},
): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBe(0);

  const cellBoxes = await page.locator('[data-cell]').evaluateAll((cells) =>
    cells.map((cell) => {
      const box = cell.getBoundingClientRect();
      return { width: box.width, height: box.height };
    }),
  );
  expect(cellBoxes, 'the 9x9 board should render 81 cells').toHaveLength(81);
  for (const [index, box] of cellBoxes.entries()) {
    expect(box.width, `cell ${index} width`).toBeGreaterThanOrEqual(minimumCellSize);
    expect(box.height, `cell ${index} height`).toBeGreaterThanOrEqual(minimumCellSize);
    expect(box.width, `cell ${index} aspect ratio`).toBeCloseTo(box.height, 1);
  }

  await expectInsideViewport(
    page,
    page.getByTestId('remaining-mines'),
    'remaining mines',
  );
  await expectInsideViewport(page, page.getByTestId('timer'), 'timer');
  await expectInsideViewport(
    page,
    page.getByRole('link', { name: /返回大厅/ }),
    'back link',
  );

  const touchHint = page.getByTestId('touch-hint');
  await expect(touchHint).toBeVisible();
  await expectInsideViewport(page, touchHint, 'touch hint');

  if (options.restartEntry) {
    await expectRestartEntryInFirstScreen(page);
  }
}

/**
 * Assert the compact restart entry is fully inside the first screen. The
 * shared viewport helper allows a 0.5px tolerance; the narrow contract requires
 * the exact bounds, so this checks x + width <= viewport width and
 * y + height <= viewport height directly.
 */
export async function expectRestartEntryInFirstScreen(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport, 'viewport size should be available').not.toBeNull();
  const restartBox = await page.getByTestId('mobile-restart-button').boundingBox();
  expect(restartBox, 'restart button should have a bounding box').not.toBeNull();
  if (!viewport || !restartBox) {
    return;
  }
  expect(restartBox.x, 'restart button x').toBeGreaterThanOrEqual(0);
  expect(restartBox.y, 'restart button y').toBeGreaterThanOrEqual(0);
  expect(restartBox.x + restartBox.width, 'restart button right edge').toBeLessThanOrEqual(
    viewport.width,
  );
  expect(
    restartBox.y + restartBox.height,
    'restart button bottom edge',
  ).toBeLessThanOrEqual(viewport.height);
}

export async function openMinesweeper(
  page: Page,
  options: OpenMinesweeperOptions = {},
): Promise<void> {
  const params = new URLSearchParams({ debug: '1' });
  if (options.mines) {
    params.set(
      'mines',
      options.mines.map((mine) => `${mine.row},${mine.col}`).join(';'),
    );
  }
  if (options.rawMines !== undefined) {
    params.set('mines', options.rawMines);
  }
  if (options.seed !== undefined) {
    params.set('seed', String(options.seed));
  }
  if (options.rows !== undefined) {
    params.set('rows', String(options.rows));
  }
  if (options.cols !== undefined) {
    params.set('cols', String(options.cols));
  }
  if (options.mineCount !== undefined) {
    params.set('mineCount', String(options.mineCount));
  }
  if (options.safeFirst !== undefined) {
    params.set('safeFirst', options.safeFirst ? '1' : '0');
  }

  // Mark the current debug API so the wait below cannot accept the previous
  // mount's DOM after a hash-only goto (which does not reload the document).
  await page.evaluate(() => {
    const api = (window as unknown as { __playground?: { stale?: boolean } })
      .__playground;
    if (api) {
      api.stale = true;
    }
  });
  await page.goto(`/#/games/minesweeper?${params.toString()}`);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const api = (window as unknown as { __playground?: { stale?: boolean } })
          .__playground;
        return api !== undefined && api.stale !== true;
      }),
    )
    .toBe(true);
  await expect(page.getByTestId('minesweeper-game')).toBeVisible();
  await expect(page.getByTestId('minesweeper-board')).toBeVisible();
  const expectedCells =
    options.expectedCells ?? (options.rows ?? 9) * (options.cols ?? 9);
  await expect(page.locator('[data-cell]')).toHaveCount(expectedCells);
  await expect(page.getByTestId('status')).toHaveText('待开始');
}

/** Call the debug-only setConfig seam to rebuild the board. */
export async function setDebugConfig(
  page: Page,
  config: MinesweeperConfig,
): Promise<void> {
  await page.evaluate((nextConfig) => {
    const api = (
      window as unknown as {
        __playground?: {
          gameId: string;
          setConfig?: (config: MinesweeperConfig) => void;
        };
      }
    ).__playground;
    if (api?.gameId !== 'minesweeper' || !api.setConfig) {
      throw new Error('Minesweeper debug setConfig seam is not available');
    }
    api.setConfig(nextConfig);
  }, config);
}

export function readState(page: Page): Promise<MinesweeperSnapshot> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => MinesweeperSnapshot };
      }
    ).__playground;
    if (!api) {
      throw new Error('Playwright minesweeper debug API is not available');
    }
    return api.getState();
  });
}

export async function readStatus(
  page: Page,
): Promise<MinesweeperSnapshot['status'] | 'missing'> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; getState: () => MinesweeperSnapshot };
      }
    ).__playground;
    return api?.getState().status ?? 'missing';
  });
}

/** Assert a restarted board has no revealed cells or leftover cell glyphs. */
export async function expectCleanBoard(page: Page): Promise<void> {
  await expect(page.locator('[data-revealed="true"]')).toHaveCount(0);
  await expect(page.locator('[data-number]')).toHaveCount(0);
  await expect(page.locator('[data-mine="true"]')).toHaveCount(0);
  await expect
    .poll(() =>
      page.locator('[data-cell]').evaluateAll((cells) =>
        cells
          .map((cell) => (cell.textContent ?? '').trim())
          .filter((text) => text.length > 0),
      ),
    )
    .toEqual([]);
}

/** Assert the normal entry or a destroyed mount left no debug seam behind. */
export async function expectNoDebugSeam(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => (window as unknown as { __playground?: unknown }).__playground,
    ),
  ).toBeUndefined();
}

/** Call the debug-only destroy seam without changing the route. */
export async function destroyDebugGame(page: Page): Promise<void> {
  await page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: { gameId: string; destroy?: () => void };
      }
    ).__playground;
    if (api?.gameId !== 'minesweeper' || !api.destroy) {
      throw new Error('Minesweeper debug destroy seam is not available');
    }
    api.destroy();
  });
}

interface IntervalProbeApi {
  count(): number;
}

interface IntervalProbeWindow {
  __intervalProbe?: IntervalProbeApi;
}

/**
 * Track active `setInterval` ids. The shared listener probe only tracks long
 * `setTimeout` timers, so it cannot observe the view's 250 ms clock interval.
 */
export async function installIntervalProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const active = new Set<number>();
    const nativeSetInterval = window.setInterval.bind(window);
    const nativeClearInterval = window.clearInterval.bind(window);
    window.setInterval = ((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ): number => {
      const id = nativeSetInterval(handler, timeout, ...args);
      active.add(id);
      return id;
    }) as typeof window.setInterval;
    window.clearInterval = ((id?: number): void => {
      if (typeof id === 'number') {
        active.delete(id);
      }
      nativeClearInterval(id);
    }) as typeof window.clearInterval;
    Object.assign(window, {
      __intervalProbe: {
        count: () => active.size,
      },
    });
  });
}

/** Number of intervals that are currently registered. */
export async function activeIntervalCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const api = (window as unknown as IntervalProbeWindow).__intervalProbe;
    if (!api) {
      throw new Error('Interval probe is not installed');
    }
    return api.count();
  });
}

interface AbortProbeApi {
  count(): number;
}

interface AbortProbeWindow {
  __abortProbe?: AbortProbeApi;
}

/**
 * Track active `abort` listeners added to `AbortSignal` instances. The view
 * registers two bounded listeners on mount — one bridging the mount signal to
 * its listener signal and one for the gamepad view subscription — and must
 * release both on destroy; the shared listener probe cannot identify a
 * transient signal by selector.
 *
 * Install this after `installListenerProbe`: it layers on the current
 * `addEventListener`, and the listener probe's own signal-bound cleanup would
 * otherwise be counted. Duplicate registrations of one listener on one signal
 * are counted once, and already-aborted signals are skipped because their
 * listeners can never fire.
 */
export async function installAbortProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const nativeAdd = EventTarget.prototype.addEventListener;
    const nativeRemove = EventTarget.prototype.removeEventListener;
    const trackers = new WeakMap<
      AbortSignal,
      Map<EventListenerOrEventListenerObject, EventListener>
    >();
    let active = 0;
    const isAbortListener = (target: EventTarget, type: string): boolean =>
      target instanceof AbortSignal && type === 'abort';

    EventTarget.prototype.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ): void {
      if (listener && isAbortListener(this, type)) {
        const signal = this as AbortSignal;
        if (!signal.aborted) {
          let signalTrackers = trackers.get(signal);
          if (!signalTrackers) {
            signalTrackers = new Map();
            trackers.set(signal, signalTrackers);
          }
          if (!signalTrackers.has(listener)) {
            const signalMap = signalTrackers;
            const tracker = (): void => {
              if (signalMap.delete(listener)) {
                active -= 1;
              }
            };
            signalMap.set(listener, tracker);
            active += 1;
            nativeAdd.call(signal, 'abort', tracker, { once: true });
          }
        }
      }
      nativeAdd.call(this, type, listener, options);
    } as typeof EventTarget.prototype.addEventListener;

    EventTarget.prototype.removeEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ): void {
      if (listener && isAbortListener(this, type)) {
        const signalTrackers = trackers.get(this as AbortSignal);
        const tracker = signalTrackers?.get(listener);
        if (signalTrackers && tracker) {
          signalTrackers.delete(listener);
          nativeRemove.call(this, 'abort', tracker);
          active -= 1;
        }
      }
      nativeRemove.call(this, type, listener, options);
    } as typeof EventTarget.prototype.removeEventListener;

    Object.assign(window, { __abortProbe: { count: () => active } });
  });
}

/** Number of active `abort` listeners on all observed AbortSignals. */
export async function abortListenerCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const api = (window as unknown as AbortProbeWindow).__abortProbe;
    if (!api) {
      throw new Error('Abort probe is not installed');
    }
    return api.count();
  });
}
