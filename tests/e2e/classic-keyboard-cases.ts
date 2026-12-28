import type { Locator, Page } from '@playwright/test';
import { announcerMessageFor } from '../../src/share/keyboard-controls';
import { expect, test } from './fixtures';
import {
  NEAR_STUCK_BOARD,
  open2048,
  readState as read2048State,
  readStatus as read2048Status,
} from './2048-helpers';
import {
  openBreakout,
  readState as readBreakoutState,
  readStatus as readBreakoutStatus,
} from './breakout-helpers';
import {
  openSnake,
  readState as readSnakeState,
  readStatus as readSnakeStatus,
} from './snake-helpers';
import {
  openTetris,
  readState as readTetrisState,
  readStatus as readTetrisStatus,
  TETRIS_HEIGHT,
  TETRIS_WIDTH,
} from './tetris-helpers';
import {
  expectNoNetworkCalls,
  installNetworkProbe,
  verifyNetworkProbe,
} from './network-probe';

/**
 * Shared keyboard-only closed loops for the four classic arcade games.
 *
 * `snake`, `tetris`, `2048` and `breakout` each wire the same
 * `defineClassicKeyboardCases(gameId)` call in their desktop Chromium
 * (`*.spec.ts`), Pixel 7 (`*.mobile.spec.ts`) and mobile-webkit
 * (`*.mobile.webkit.spec.ts`) entries. Every assertion lives in this module so
 * the three projects cannot drift into separate keyboard contracts.
 *
 * Each loop starts from a deterministic `?debug=1` opening, keeps the READY
 * primary focus the game set on first paint, plays one real keyboard action,
 * pauses and resumes with `KeyP`, finishes the round, then focuses and
 * activates the settlement save action with Tab / Enter. `page.evaluate` is
 * used only for read-only debug snapshots and DOM focus checks.
 */

type ClassicGameId = 'snake' | 'tetris' | '2048' | 'breakout';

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

interface ActiveFocusSummary {
  readonly tagName: string;
  readonly testId: string | null;
  readonly hidden: boolean;
}

/** Read the focused element and whether any hidden ancestor or style hides it. */
function readActiveFocus(page: Page): Promise<ActiveFocusSummary> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) {
      return { tagName: 'none', testId: null, hidden: true };
    }
    const style = getComputedStyle(active);
    const hidden =
      active.closest('[hidden], [aria-hidden="true"]') !== null ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      active.getClientRects().length === 0;
    return {
      tagName: active.tagName,
      testId: active.dataset.testid ?? null,
      hidden,
    };
  });
}

/** Assert focus never stays on a hidden or detached element. */
async function expectActiveFocusVisible(
  page: Page,
  label: string,
): Promise<void> {
  const focus = await readActiveFocus(page);
  expect(
    focus.hidden,
    `${label}: focus must stay on a visible element, got ${focus.tagName}` +
      (focus.testId ? ` [data-testid="${focus.testId}"]` : ''),
  ).toBe(false);
}

/** Read the view's visible status attribute (`data-status`). */
async function readUiStatus(page: Page, testId: string): Promise<string | null> {
  return page.getByTestId(testId).getAttribute('data-status');
}

/** Tab until the target control owns focus, failing when focus cycles away. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 16; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
    await page.keyboard.press('Tab');
  }
  expect(
    await target.evaluate((element) => element === document.activeElement),
    'Tab must reach the settlement action within 16 presses',
  ).toBe(true);
}

interface ClassicGameCase {
  readonly gameId: ClassicGameId;
  readonly testId: string;
  readonly open: (page: Page) => Promise<void>;
  readonly activeStatus: 'running' | 'playing';
  readonly action: (page: Page) => Promise<void>;
  readonly finish: (page: Page) => Promise<void>;
}

/**
 * Rows with one gap each, so locking the O piece at the top clears nothing.
 * Four empty rows leave the O piece two safe gravity ticks (1.6 s) to fall,
 * lock it above the fill on the third tick (2.4 s), and end the round on the
 * fourth tick (3.2 s), so the start / action / pause / resume part of the loop
 * never races the 800 ms initial gravity tick on slow mobile-webkit.
 */
function nearFullTetrisBoard(): string[] {
  const emptyRow = '.'.repeat(TETRIS_WIDTH);
  const gapRow = `${'I'.repeat(TETRIS_WIDTH - 1)}.`;
  return [
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    ...Array.from({ length: TETRIS_HEIGHT - 4 }, () => gapRow),
  ];
}

const CLASSIC_GAME_CASES: readonly ClassicGameCase[] = [
  {
    gameId: 'snake',
    testId: 'snake-game',
    open: (page) => openSnake(page, { food: '0,0', seed: 7 }),
    activeStatus: 'running',
    async action(page) {
      await page.keyboard.press('ArrowUp');
      await expect
        .poll(async () => (await readSnakeState(page)).direction)
        .toBe('up');
    },
    async finish(page) {
      await expect
        .poll(() => readSnakeStatus(page), { timeout: 8_000 })
        .toBe('gameover');
    },
  },
  {
    gameId: 'tetris',
    testId: 'tetris-game',
    open: (page) =>
      openTetris(page, { piece: 'O', board: nearFullTetrisBoard() }),
    activeStatus: 'running',
    async action(page) {
      await page.keyboard.press('ArrowLeft');
      await expect
        .poll(async () => (await readTetrisState(page)).active?.x ?? -1)
        .toBe(3);
    },
    async finish(page) {
      // Hard-dropping the O piece stacks it above the fill; the next gravity
      // tick locks the newly spawned piece, and the following spawn ends the
      // round.
      await page.keyboard.press('Space');
      await expect
        .poll(() => readTetrisStatus(page), { timeout: 5_000 })
        .toBe('gameover');
    },
  },
  {
    gameId: '2048',
    testId: '2048-game',
    open: (page) => open2048(page, { board: NEAR_STUCK_BOARD, seed: 7 }),
    activeStatus: 'playing',
    async action(page) {
      // Seed 7 spawns a 4 into the only open cell, so the first right move
      // scores 4 and a second right move becomes the terminal merge.
      await page.keyboard.press('ArrowRight');
      await expect
        .poll(async () => {
          const state = await read2048State(page);
          return `${state.status}:${state.score}`;
        })
        .toBe('playing:4');
    },
    async finish(page) {
      await page.keyboard.press('ArrowRight');
      await expect
        .poll(() => read2048Status(page), { timeout: 5_000 })
        .toBe('gameover');
    },
  },
  {
    gameId: 'breakout',
    testId: 'breakout-game',
    open: (page) =>
      openBreakout(page, { lives: 1, seed: 7, speed: 680 }),
    activeStatus: 'running',
    async action(page) {
      await page.keyboard.down('ArrowLeft');
      try {
        await expect
          .poll(async () => (await readBreakoutState(page)).paddle.x)
          .toBeLessThan(240);
      } finally {
        await page.keyboard.up('ArrowLeft');
      }
    },
    async finish(page) {
      await page.keyboard.down('ArrowLeft');
      try {
        await expect
          .poll(() => readBreakoutStatus(page), { timeout: 12_000 })
          .toBe('gameover');
      } finally {
        await page.keyboard.up('ArrowLeft');
      }
    },
  },
];

function classicCaseFor(gameId: ClassicGameId): ClassicGameCase {
  const found = CLASSIC_GAME_CASES.find((entry) => entry.gameId === gameId);
  if (!found) {
    throw new Error(`missing classic keyboard case for ${gameId}`);
  }
  return found;
}

async function runClassicKeyboardLoop(
  page: Page,
  gameCase: ClassicGameCase,
): Promise<void> {
  const { gameId, testId } = gameCase;
  const consoleErrors = watchConsole(page);
  await installNetworkProbe(page);

  await gameCase.open(page);
  await expectNoNetworkCalls(page, `loading the ${gameId} debug opening`);
  await verifyNetworkProbe(page);

  await expect
    .poll(() => readUiStatus(page, testId), {
      message: `${gameId} should open on the READY game screen`,
    })
    .toBe('ready');

  const announcer = page.getByTestId('announcer');
  const primary = page.locator(
    '[data-testid="overlay"] [data-action="primary"]',
  );
  await expect(primary).toBeVisible();
  await expect(
    primary,
    `${gameId} should keep READY primary focus after the app route mounts`,
  ).toBeFocused();
  await expectActiveFocusVisible(page, `${gameId} READY`);

  // Start by activating the focused READY primary button with the keyboard.
  await page.keyboard.press('Space');
  await expect
    .poll(() => readUiStatus(page, testId))
    .toBe(gameCase.activeStatus);
  await expect(announcer).toHaveText(announcerMessageFor(gameId, 'start'));
  await expectActiveFocusVisible(page, `${gameId} after starting`);

  // One real keyboard action in the playing field.
  await gameCase.action(page);
  await expectActiveFocusVisible(page, `${gameId} after its action`);

  // KeyP pauses and resumes without leaving focus on the hidden overlay.
  await page.keyboard.press('KeyP');
  await expect.poll(() => readUiStatus(page, testId)).toBe('paused');
  await expect(announcer).toHaveText(announcerMessageFor(gameId, 'pause'));
  await expectActiveFocusVisible(page, `${gameId} paused`);

  await page.keyboard.press('KeyP');
  await expect
    .poll(() => readUiStatus(page, testId))
    .toBe(gameCase.activeStatus);
  await expect(announcer).toHaveText(announcerMessageFor(gameId, 'resume'));
  await expectActiveFocusVisible(page, `${gameId} after resuming`);

  // Finish the round from the keyboard and assert the settlement announcement.
  await gameCase.finish(page);
  await expect.poll(() => readUiStatus(page, testId)).toBe('gameover');
  await expect(announcer).toHaveText(announcerMessageFor(gameId, 'end'));
  await expect(primary).toBeVisible();
  await expect(
    primary,
    `${gameId} settlement should focus its visible primary action`,
  ).toBeFocused();
  await expectActiveFocusVisible(page, `${gameId} settlement`);

  // Focus and activate a settlement action with Tab / Enter only.
  const save = page.getByTestId('report-save-button');
  await expect(save).toBeVisible();
  await expect(save).toHaveText('保存战报');
  await expect(page.getByTestId('challenge-button')).toBeVisible();
  await tabTo(page, save);
  await expect(save).toBeFocused();
  await expectActiveFocusVisible(page, `${gameId} settlement action`);
  await page.keyboard.press('Enter');
  await expect(announcer).toHaveText('战报已保存', { timeout: 15_000 });
  await expectActiveFocusVisible(page, `${gameId} after saving the report`);

  await expectNoNetworkCalls(page, `${gameId} keyboard closed loop`);
  expect(
    consoleErrors,
    `${gameId} keyboard closed loop console errors`,
  ).toEqual([]);
}

/**
 * Register the keyboard-only closed loop for one classic game.
 *
 * The desktop Chromium, Pixel 7 and mobile-webkit specs each call this once so
 * all three projects run the exact same case.
 */
export function defineClassicKeyboardCases(gameId: ClassicGameId): void {
  const gameCase = classicCaseFor(gameId);
  test.describe('classic game keyboard closed loops', () => {
    test(`${gameId} classic keyboard closed loop`, async ({ page }) => {
      test.setTimeout(90_000);
      await runClassicKeyboardLoop(page, gameCase);
    });
  });
}
