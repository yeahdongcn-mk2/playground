import type { Locator, Page } from '@playwright/test';
import type { MinesweeperSnapshot } from '../../src/games/minesweeper/engine';
import {
  announcerMessageFor,
  keyboardControlsFor,
} from '../../src/share/keyboard-controls';
import { expect, test } from './fixtures';
import {
  cellLocator,
  difficultyButton,
  endCellPress,
  expectFirstScreenContract,
  expectNoHorizontalOverflow,
  LOSS_MINES,
  openMinesweeper,
  readState,
  startCellPress,
} from './minesweeper-helpers';

/**
 * Shared Minesweeper keyboard closed loop.
 *
 * `minesweeper.spec.ts` (desktop Chromium), `minesweeper.mobile.spec.ts`
 * (Pixel 7) and `minesweeper.mobile.webkit.spec.ts` (iPhone SE, WebKit) only
 * wire `defineMinesweeperKeyboardCases()` in; every assertion stays in this
 * module so the three projects cannot drift into separate keyboard contracts.
 *
 * The full round is played from a seeded `?debug=1&seed=...` board with real
 * keyboard presses only. `page.evaluate` is used for read-only debug snapshots,
 * API auto-repeat probes and DOM measurements, never to mutate board state.
 */

const ROWS = 9;
const COLS = 9;
const CELL_COUNT = ROWS * COLS;
const SEED = 7;
const MIN_CELL_SIZE_AT_320 = 34;
const MIN_TOUCH_TARGET = 44;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

interface CellPosition {
  readonly row: number;
  readonly col: number;
}

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __minesweeperKeyboardNetworkProbe?: NetworkProbeState;
}

/** Install fetch / XHR / WebSocket counters before the first navigation. */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: NetworkProbeState = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as NetworkProbeWindow).__minesweeperKeyboardNetworkProbe =
      probe;

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      probe.fetch += 1;
      probe.urls.push(String(input));
      return originalFetch(input, init);
    };

    const originalOpen = XMLHttpRequest.prototype.open as (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ) => void;
    XMLHttpRequest.prototype.open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async = true,
      username?: string | null,
      password?: string | null,
    ): void {
      probe.xhr += 1;
      probe.urls.push(String(url));
      Reflect.apply(originalOpen, this, [method, url, async, username, password]);
    } as typeof XMLHttpRequest.prototype.open;

    const NativeWebSocket = window.WebSocket;
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        probe.websocket += 1;
        probe.urls.push(String(args[0]));
        return Reflect.construct(target, args);
      },
    });
  });
}

/** Read the counters of the probe installed by {@link installNetworkProbe}. */
function readNetworkProbe(page: Page): Promise<NetworkProbeState> {
  return page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__minesweeperKeyboardNetworkProbe;
    if (!probe) {
      throw new Error('the minesweeper keyboard network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

/** Clear the counters after the probe self-test or after a load phase. */
async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__minesweeperKeyboardNetworkProbe;
    if (!probe) {
      throw new Error('the minesweeper keyboard network probe is not installed');
    }
    probe.fetch = 0;
    probe.xhr = 0;
    probe.websocket = 0;
    probe.urls.length = 0;
  });
}

/**
 * Prove all three counters are wired before measuring the flow. The `data:`
 * fetch and XHR `open` stay local; constructing WebSocket without arguments is
 * rejected synchronously by WebIDL after the proxy has counted it, so no
 * socket or console error is created.
 */
async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  const websocketRejected = await page.evaluate(async () => {
    await fetch('data:text/plain,minesweeper-keyboard-probe').catch(
      () => undefined,
    );
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,minesweeper-keyboard-probe');
    } catch {
      // Counting happens in `open`; a platform rejecting the data: URL still
      // proves the wrapper ran.
    }
    try {
      Reflect.construct(window.WebSocket as unknown as Function, []);
      return false;
    } catch {
      return true;
    }
  });
  expect(
    websocketRejected,
    'the WebSocket self-test must fail before it can connect',
  ).toBe(true);
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, 'the fetch probe must count the self-test fetch').toBe(1);
  expect(probe.xhr, 'the XHR probe must count the self-test open').toBe(1);
  expect(
    probe.websocket,
    'the WebSocket probe must count the self-test construction',
  ).toBe(1);
  await resetNetworkProbe(page);
}

/** Assert no page-level fetch, XHR or WebSocket happened since the last reset. */
async function expectNoNetworkCalls(page: Page, label: string): Promise<void> {
  const probe = await readNetworkProbe(page);
  expect(
    probe.fetch,
    `${label}: the app must not call fetch (${probe.urls.join(', ')})`,
  ).toBe(0);
  expect(
    probe.xhr,
    `${label}: the app must not open an XHR (${probe.urls.join(', ')})`,
  ).toBe(0);
  expect(
    probe.websocket,
    `${label}: the app must not open a WebSocket (${probe.urls.join(', ')})`,
  ).toBe(0);
}

/** Collect console errors emitted by the app during one case. */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

/** Assert a control keeps the 44px minimum on both axes. */
async function expectTouchTarget(target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  expect(box, `${label} must render a box`).not.toBeNull();
  if (box === null) {
    return;
  }
  expect(box.width, `${label} must be at least 44px wide`).toBeGreaterThanOrEqual(
    MIN_TOUCH_TARGET,
  );
  expect(box.height, `${label} must be at least 44px tall`).toBeGreaterThanOrEqual(
    MIN_TOUCH_TARGET,
  );
}

/** Return the data-testid of the focused cell, or null when focus is elsewhere. */
function activeCellTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) {
      return null;
    }
    const testId = active.getAttribute('data-testid');
    return testId?.startsWith('cell-') === true ? testId : null;
  });
}

/**
 * Tab from the page entry until a board cell owns focus, mirroring a keyboard
 * user entering the game. Bounded so a focus regression fails quickly instead
 * of looping forever.
 */
async function tabToBoardCell(page: Page): Promise<string> {
  for (let index = 0; index < 60; index += 1) {
    const focused = await activeCellTestId(page);
    if (focused !== null) {
      return focused;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error('Tab never reached a Minesweeper board cell');
}

/** Assert the exact cell is focused. */
async function expectFocusedCell(
  page: Page,
  position: CellPosition,
): Promise<void> {
  await expect(
    cellLocator(page, position.row, position.col),
    `cell ${position.row},${position.col} should own focus`,
  ).toBeFocused();
}

/** Assert the board exposes exactly one roving tab stop at this cell. */
async function expectRovingTabStop(
  page: Page,
  position: CellPosition,
): Promise<void> {
  const tabIndexes = await page.locator('[data-cell]').evaluateAll((cells) =>
    cells.map((cell) => ({
      id: cell.getAttribute('data-testid'),
      tabIndex: (cell as HTMLElement).tabIndex,
    })),
  );
  expect(tabIndexes, 'the board should still have 81 cells').toHaveLength(
    CELL_COUNT,
  );
  const stops = tabIndexes
    .filter((entry) => entry.tabIndex === 0)
    .map((entry) => entry.id);
  expect(stops, 'exactly one board cell should be tabbable').toEqual([
    `cell-${position.row}-${position.col}`,
  ]);
  expect(
    tabIndexes.filter((entry) => entry.tabIndex === -1),
    'all other cells should be removed from the Tab order',
  ).toHaveLength(CELL_COUNT - 1);
}

/** Move focus with arrow keys only, then assert the landing cell owns focus. */
async function moveFocusWithArrows(
  page: Page,
  from: CellPosition,
  to: CellPosition,
): Promise<void> {
  await expectFocusedCell(page, from);
  const rowDelta = to.row - from.row;
  const colDelta = to.col - from.col;
  const rowKey = rowDelta > 0 ? 'ArrowDown' : 'ArrowUp';
  const colKey = colDelta > 0 ? 'ArrowRight' : 'ArrowLeft';
  for (let step = 0; step < Math.abs(rowDelta); step += 1) {
    await page.keyboard.press(rowKey);
  }
  for (let step = 0; step < Math.abs(colDelta); step += 1) {
    await page.keyboard.press(colKey);
  }
  await expectFocusedCell(page, to);
}

/** The address of a cell in row-major order, for stable mine ordering. */
function positionOf(row: number, col: number): CellPosition {
  return { row, col };
}

function comparePositions(a: CellPosition, b: CellPosition): number {
  return a.row - b.row || a.col - b.col;
}

function minesOf(snapshot: MinesweeperSnapshot): CellPosition[] {
  return snapshot.board
    .flatMap((row, rowIndex) =>
      row
        .map((cell, colIndex) =>
          cell.mine ? positionOf(rowIndex, colIndex) : null,
        )
        .filter((position): position is CellPosition => position !== null),
    )
    .sort(comparePositions);
}

function firstUnrevealedSafeCell(
  snapshot: MinesweeperSnapshot,
  requireNumber: boolean,
): CellPosition | null {
  for (let row = 0; row < snapshot.rows; row += 1) {
    for (let col = 0; col < snapshot.cols; col += 1) {
      const cell = snapshot.board[row]?.[col];
      if (
        cell &&
        !cell.mine &&
        !cell.revealed &&
        (!requireNumber || cell.adjacentMines > 0)
      ) {
        return positionOf(row, col);
      }
    }
  }
  return null;
}

function rowColLabel(position: CellPosition): string {
  return `第 ${position.row + 1} 行第 ${position.col + 1} 列`;
}

export function defineMinesweeperKeyboardCases(): void {
  test.describe('minesweeper keyboard controls', () => {
    test('moves focus with arrows only, clamps at the board edges and keeps the shared keyboard legend', async ({
      page,
    }) => {
      const consoleErrors = watchConsole(page);
      await installNetworkProbe(page);
      await openMinesweeper(page, { seed: SEED });
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('remaining-mines')).toHaveText('10');
      await expectNoNetworkCalls(page, 'loading the seeds keyboard board');
      await verifyNetworkProbe(page);

      // The three help panels are part of the visible copy contract and derive
      // their action text from the shared Minesweeper key table.
      const controls = keyboardControlsFor('minesweeper');
      expect(controls.length, 'minesweeper should have keyboard controls').toBeGreaterThan(
        0,
      );
      for (const testId of [
        'keyboard-help-controls',
        'keyboard-help-difficulty',
        'keyboard-help-scores',
      ]) {
        const help = page.getByTestId(testId);
        await expect(help, `${testId} should be visible`).toBeVisible();
        for (const control of controls) {
          await expect(help).toContainText(control.action);
        }
        await expect(help).toContainText('Enter');
        await expect(help).toContainText('空格');
        await expect(help).toContainText('F');
      }

      const focused = await tabToBoardCell(page);
      expect(focused, 'Tab should reach the top-left roving stop').toBe(
        'cell-0-0',
      );
      await expectFocusedCell(page, positionOf(0, 0));
      await expectRovingTabStop(page, positionOf(0, 0));

      // The top-left corner clamps without moving focus or the tab stop.
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowLeft');
      await expectFocusedCell(page, positionOf(0, 0));
      await expectRovingTabStop(page, positionOf(0, 0));

      // All four directions move focus and the single roving tab stop.
      await page.keyboard.press('ArrowRight');
      await expectFocusedCell(page, positionOf(0, 1));
      await page.keyboard.press('ArrowDown');
      await expectFocusedCell(page, positionOf(1, 1));
      await page.keyboard.press('ArrowLeft');
      await expectFocusedCell(page, positionOf(1, 0));
      await page.keyboard.press('ArrowUp');
      await expectFocusedCell(page, positionOf(0, 0));
      await expectRovingTabStop(page, positionOf(0, 0));

      const bottomRight = positionOf(ROWS - 1, COLS - 1);
      await moveFocusWithArrows(page, positionOf(0, 0), bottomRight);
      await expectRovingTabStop(page, bottomRight);

      // The bottom-right corner clamps too; stepping back moves normally.
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await expectFocusedCell(page, bottomRight);
      await page.keyboard.press('ArrowUp');
      await expectFocusedCell(page, positionOf(ROWS - 2, COLS - 1));
      await page.keyboard.press('ArrowLeft');
      await expectFocusedCell(page, positionOf(ROWS - 2, COLS - 2));
      await expectRovingTabStop(page, positionOf(ROWS - 2, COLS - 2));

      // Keyboard focus movement alone never starts the round or reveals a cell.
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('flag-count')).toHaveText('0');
      await expect(page.locator('[data-revealed="true"]')).toHaveCount(0);
      await expectNoNetworkCalls(page, 'keyboard-only focus navigation');
      expect(consoleErrors, 'keyboard focus console errors').toEqual([]);
    });

    test('flags with KeyF, reveals once with Enter / Space and keeps the mouse and touch shortcuts', async ({
      page,
    }, testInfo) => {
      const consoleErrors = watchConsole(page);
      await installNetworkProbe(page);
      await openMinesweeper(page, { mines: LOSS_MINES });
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expectNoNetworkCalls(page, 'loading the keyboard flag board');
      await verifyNetworkProbe(page);

      const focused = await tabToBoardCell(page);
      expect(focused, 'keyboard should start on the top-left cell').toBe(
        'cell-0-0',
      );
      await expectFocusedCell(page, positionOf(0, 0));
      const announcer = page.getByTestId('announcer');
      const mine = cellLocator(page, 0, 0);

      // KeyF toggles a flag on without revealing the mine; the focus, counts,
      // cell aria label and shared announcer copy all update together.
      await page.keyboard.press('KeyF');
      await expect(mine).toHaveAttribute('data-state', 'flagged');
      await expect(mine).toHaveText('⚑');
      await expect(mine).toHaveAttribute('aria-label', /已插旗/);
      await expect(mine).not.toHaveAttribute('data-revealed', 'true');
      await expect(page.getByTestId('remaining-mines')).toHaveText('9');
      await expect(page.getByTestId('flag-count')).toHaveText('1');
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(announcer).toHaveText(
        announcerMessageFor('minesweeper', 'flag'),
      );
      await expectFocusedCell(page, positionOf(0, 0));
      await expectRovingTabStop(page, positionOf(0, 0));

      // A second KeyF only clears the flag; it never reveals the cell.
      await page.keyboard.press('KeyF');
      await expect(mine).toHaveAttribute('data-state', 'hidden');
      await expect(mine).toHaveText('');
      await expect(mine).toHaveAttribute('aria-label', /未翻开/);
      await expect(mine).not.toHaveAttribute('data-revealed', 'true');
      await expect(page.getByTestId('remaining-mines')).toHaveText('10');
      await expect(page.getByTestId('flag-count')).toHaveText('0');
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(announcer).toHaveText(
        announcerMessageFor('minesweeper', 'unflag'),
      );
      await expectFocusedCell(page, positionOf(0, 0));

      // Enter reveals the focused safe cell exactly once. The first reveal uses
      // the shared start message with the cell label in one live-region update.
      const enterTarget = positionOf(7, 4);
      await moveFocusWithArrows(page, positionOf(0, 0), enterTarget);
      const enterCell = cellLocator(page, enterTarget.row, enterTarget.col);
      await page.keyboard.press('Enter');
      await expect(enterCell).toHaveAttribute('data-revealed', 'true');
      await expect(enterCell).toHaveAttribute('aria-label', /已翻开/);
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(announcer).toContainText(
        announcerMessageFor('minesweeper', 'start'),
      );
      await expect(announcer).toContainText(
        `${rowColLabel(enterTarget)}，已翻开`,
      );
      await expectFocusedCell(page, enterTarget);
      await expectRovingTabStop(page, enterTarget);

      const stateAfterEnter = await readState(page);
      const announcedAfterEnter = await announcer.textContent();
      // Enter on the already-revealed focused cell is a no-op: no repeat
      // announcement, no state transition and no extra reveal.
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(announcer).toHaveText(announcedAfterEnter ?? '');
      const repeatedState = await readState(page);
      expect(repeatedState.board).toEqual(stateAfterEnter.board);
      expect(repeatedState.status).toBe(stateAfterEnter.status);
      expect(repeatedState.flaggedCount).toBe(stateAfterEnter.flaggedCount);
      expect(repeatedState.remainingMines).toBe(stateAfterEnter.remainingMines);

      // Right-click still toggles a flag through the existing pointer path.
      const rightClickCell = cellLocator(page, 4, 0);
      await rightClickCell.click({ button: 'right' });
      await expect(rightClickCell).toHaveAttribute('data-state', 'flagged');
      await expect(rightClickCell).toHaveAttribute('aria-label', /已插旗/);
      await expect(page.getByTestId('flag-count')).toHaveText('1');
      await expect(page.getByTestId('remaining-mines')).toHaveText('9');
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await rightClickCell.click({ button: 'right' });
      await expect(rightClickCell).toHaveAttribute('data-state', 'hidden');
      await expect(page.getByTestId('flag-count')).toHaveText('0');
      await expect(page.getByTestId('remaining-mines')).toHaveText('10');

      // The existing 500 ms long-press path still flags on a touch hold and
      // swallows the release click instead of revealing the cell.
      const longPressCell = cellLocator(page, 4, 1);
      const held = await startCellPress(page, 4, 1);
      try {
        await expect(page.getByTestId('status')).toHaveText('进行中');
        await page.waitForTimeout(650);
        await expect(longPressCell).toHaveAttribute('data-state', 'flagged');
      } finally {
        await endCellPress(held);
      }
      await expect(longPressCell).toHaveAttribute('data-state', 'flagged');
      await expect(longPressCell).not.toHaveAttribute('data-revealed', 'true');
      await expect(page.getByTestId('flag-count')).toHaveText('1');
      await expect(page.getByTestId('remaining-mines')).toHaveText('9');
      await expect(page.getByTestId('status')).toHaveText('进行中');

      // Restore the keyboard roving focus after the pointer / touch checks,
      // then use Space to reveal another focused safe cell through the native
      // button activation path and announce that cell's row / column.
      await enterCell.focus();
      await expectFocusedCell(page, enterTarget);
      const stateBeforeSpace = await readState(page);
      const spaceTarget = firstUnrevealedSafeCell(stateBeforeSpace, true);
      expect(spaceTarget, 'the board should have an unrevealed number cell').not.toBeNull();
      if (spaceTarget === null) {
        return;
      }
      await moveFocusWithArrows(page, enterTarget, spaceTarget);
      const spaceCell = cellLocator(page, spaceTarget.row, spaceTarget.col);
      await page.keyboard.press('Space');
      await expect(spaceCell).toHaveAttribute('data-revealed', 'true');
      await expect(spaceCell).toHaveAttribute('aria-label', /已翻开/);
      await expect(announcer).toContainText(
        `${rowColLabel(spaceTarget)}，已翻开`,
      );
      await expectFocusedCell(page, spaceTarget);
      await expectRovingTabStop(page, spaceTarget);

      // The 320x640 first-screen contract, 44px target sizing and zero
      // horizontal scroll stay intact on all three projects. The touch-only
      // hint and compact restart are asserted where coarse pointers render them.
      await page.setViewportSize(NARROW_VIEWPORT);
      await expect
        .poll(() => page.evaluate(() => window.innerWidth))
        .toBe(NARROW_VIEWPORT.width);
      await expectNoHorizontalOverflow(page);
      if (testInfo.project.name !== 'chromium') {
        await expectFirstScreenContract(page, MIN_CELL_SIZE_AT_320, {
          restartEntry: true,
        });
        await expectTouchTarget(
          page.getByTestId('mobile-restart-button'),
          'compact restart',
        );
      }
      for (const [label, target] of [
        ['beginner preset', difficultyButton(page, 'beginner')],
        ['intermediate preset', difficultyButton(page, 'intermediate')],
        ['expert preset', difficultyButton(page, 'expert')],
        ['custom submit', page.getByTestId('custom-difficulty-submit')],
      ] as const) {
        await expectTouchTarget(target, label);
      }
      await expectNoNetworkCalls(page, 'keyboard, mouse and touch interactions');
      expect(consoleErrors, 'keyboard shortcut console errors').toEqual([]);
    });

    test('wins a seeded round with keyboard reveals and flags only', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      const consoleErrors = watchConsole(page);
      await installNetworkProbe(page);
      await openMinesweeper(page, { seed: SEED });
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('remaining-mines')).toHaveText('10');
      await expectNoNetworkCalls(page, 'loading the seeded keyboard round');
      await verifyNetworkProbe(page);

      const startCell = await tabToBoardCell(page);
      expect(startCell, 'the seeded round should start on cell 0,0').toBe(
        'cell-0-0',
      );
      await expectFocusedCell(page, positionOf(0, 0));
      const announcer = page.getByTestId('announcer');

      // First reveal starts the round; safeFirst guarantees this seeded cell is
      // safe while the mine layout remains the debug / seed board.
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('status')).toHaveText('进行中');
      const firstState = await readState(page);
      expect(firstState.status, 'the first keyboard reveal starts playing').toBe(
        'playing',
      );
      expect(minesOf(firstState), 'the seeded board should hold ten mines').toHaveLength(
        10,
      );
      expect(firstState.flaggedCount).toBe(0);
      expect(firstState.remainingMines).toBe(10);

      // Flag every mine using only arrows and KeyF.
      const mines = minesOf(firstState);
      let focusedPosition = positionOf(0, 0);
      for (const [index, mine] of mines.entries()) {
        await moveFocusWithArrows(page, focusedPosition, mine);
        focusedPosition = mine;
        await page.keyboard.press('KeyF');
        const mineCell = cellLocator(page, mine.row, mine.col);
        await expect(mineCell).toHaveAttribute('data-state', 'flagged');
        await expect(mineCell).toHaveAttribute('aria-label', /已插旗/);
        await expect(mineCell).not.toHaveAttribute('data-revealed', 'true');
        await expect(page.getByTestId('flag-count')).toHaveText(
          String(index + 1),
        );
        await expect(page.getByTestId('remaining-mines')).toHaveText(
          String(10 - (index + 1)),
        );
        await expectFocusedCell(page, mine);
        await expectRovingTabStop(page, mine);
      }
      await expect(page.getByTestId('flag-count')).toHaveText('10');
      await expect(page.getByTestId('remaining-mines')).toHaveText('0');
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(announcer).toHaveText(
        announcerMessageFor('minesweeper', 'flag'),
      );
      expect(
        (await readState(page)).status,
        'flagging every mine must not end the round',
      ).toBe('playing');

      // Reveal every remaining safe cell with alternating Enter and Space.
      let revealPresses = 0;
      for (let step = 0; step < CELL_COUNT; step += 1) {
        const snapshot = await readState(page);
        if (snapshot.status === 'won') {
          break;
        }
        const nextSafe = firstUnrevealedSafeCell(snapshot, false);
        expect(
          nextSafe,
          'a playing board should always have an unrevealed safe cell',
        ).not.toBeNull();
        if (nextSafe === null) {
          break;
        }
        await moveFocusWithArrows(page, focusedPosition, nextSafe);
        focusedPosition = nextSafe;
        await page.keyboard.press(revealPresses % 2 === 0 ? 'Enter' : 'Space');
        revealPresses += 1;
        const safeCell = cellLocator(page, nextSafe.row, nextSafe.col);
        await expect(safeCell).toHaveAttribute('data-revealed', 'true');
        await expect(safeCell).toHaveAttribute('aria-label', /已翻开/);
        const afterReveal = await readState(page);
        if (afterReveal.status === 'won') {
          // The winning reveal moves focus to the settlement overlay; the
          // overlay focus contract is asserted below.
          break;
        }
        await expectFocusedCell(page, nextSafe);
        await expectRovingTabStop(page, nextSafe);
        await expect(announcer).toContainText(
          `${rowColLabel(nextSafe)}，已翻开`,
        );
      }
      expect(revealPresses, 'the round should need at least one keyboard reveal').toBeGreaterThan(
        0,
      );

      const finalState = await readState(page);
      expect(finalState.status, 'all safe cells revealed should win').toBe('won');
      expect(finalState.remainingMines).toBe(0);
      expect(finalState.flaggedCount).toBe(10);
      await expect(page.getByTestId('status')).toHaveText('胜利');
      await expect(page.locator('[data-revealed="true"]')).toHaveCount(
        CELL_COUNT - mines.length,
      );

      // Every flagged mine keeps its flag markup and label through settlement.
      for (const mine of mines) {
        const mineCell = cellLocator(page, mine.row, mine.col);
        await expect(mineCell).toHaveAttribute('data-state', 'flagged');
        await expect(mineCell).toHaveText('⚑');
        await expect(mineCell).toHaveAttribute('aria-label', /已插旗/);
        await expect(mineCell).not.toHaveAttribute('data-revealed', 'true');
      }

      // The win overlay is visible, owned by keyboard focus, and announces the
      // shared minesweeper win message.
      const overlay = page.getByTestId('overlay');
      await expect(overlay).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('扫雷成功');
      await expect(page.getByTestId('overlay-primary')).toBeFocused();
      await expect(page.getByTestId('overlay-primary')).toHaveText('再来一局');
      await expect(announcer).toHaveText(
        announcerMessageFor('minesweeper', 'win'),
      );
      await expectTouchTarget(
        page.getByTestId('overlay-primary'),
        'overlay primary action',
      );

      // The winning settled board still has no horizontal scroll at 320x640
      // and never touches fetch / XHR / WebSocket.
      await page.setViewportSize(NARROW_VIEWPORT);
      await expect
        .poll(() => page.evaluate(() => window.innerWidth))
        .toBe(NARROW_VIEWPORT.width);
      await expectNoHorizontalOverflow(page);
      await expectNoNetworkCalls(page, 'winning the seeded keyboard round');
      expect(consoleErrors, 'keyboard full-round console errors').toEqual([]);
    });
  });
}

