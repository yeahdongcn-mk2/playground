import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  cellLocator,
  expectCleanBoard,
  expectNoHorizontalOverflow,
  LOSS_MINE_CLICK,
  LOSS_MINES,
  LOSS_SAFE_CLICK,
  openMinesweeper,
  readState,
} from './minesweeper-helpers';
import {
  asDailyRunEnvelope,
  expectNoResumeEntry,
  expectResumeGameMounted,
  installRunKeyAudit,
  prepareResumeStorage,
  readRunKeyAudit,
  RESUME_RUN_KEYS,
  resumeChallengePath,
  resumeDailyPath,
  resumeNormalDebugPath,
  snapshotPlaygroundStorage,
  startRoundWithSaveActivity,
  stopRunKeyAudit,
  verifyResumeDailyDates,
  withoutStorageKey,
} from './resume-cross-mode';

/**
 * Shared minesweeper resume-save cases for the desktop Chromium entry
 * (`minesweeper.spec.ts`), the Pixel 7 entry (`minesweeper.mobile.spec.ts`)
 * and the WebKit entry (`minesweeper.mobile.webkit.spec.ts`).
 *
 * Every assertion lives here so the three projects cannot drift into
 * separately maintained copies. Only the normal (non challenge / ghost /
 * daily) mode uses `playground:v1:minesweeper.run`: a playing round is written
 * on every change and on pagehide, the next mount shows the opening resume
 * prompt with `run-resume` / `run-discard`, resuming restores the exact board
 * and clock, continuing writes the same run again, and settling (win or loss)
 * clears the key so a later entry has no prompt. The 320x640 case pins no
 * horizontal scroll, both buttons fully inside the viewport and a >=44px touch
 * height.
 */

const RUN_KEY = 'playground:v1:minesweeper.run';
const MIN_TOUCH_HEIGHT = 44;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** A vertical mine wall at column 4 with one corner mine. */
const SPLIT_MINES = [
  { row: 0, col: 0 },
  ...Array.from({ length: 9 }, (_, row) => ({ row, col: 4 })),
];

interface SavedMinesweeperRun {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string;
  readonly state: {
    readonly seed: number;
    readonly engine: {
      readonly status: string;
      readonly elapsedMs: number;
      readonly cells: readonly { readonly revealed: boolean; readonly flagged: boolean }[];
    };
  };
}

async function readRunKey(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), RUN_KEY);
}

function parseRun(raw: string): SavedMinesweeperRun {
  return JSON.parse(raw) as SavedMinesweeperRun;
}

async function reloadMinesweeper(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId('minesweeper-game')).toBeVisible();
  await expect(page.getByTestId('minesweeper-board')).toBeVisible();
}

async function expectResumePrompt(page: Page): Promise<Locator> {
  const prompt = page.getByTestId('run-resume-prompt');
  await expect(prompt).toBeVisible();
  await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
  await expect(page.getByTestId('run-discard')).toHaveText('重新开始');
  return prompt;
}

/** Assert both resume buttons are fully inside the 320x640 viewport and tall enough. */
async function expectResumeButtonsInViewport(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport).toEqual({ width: 320, height: 640 });
  if (!viewport) {
    return;
  }
  for (const testId of ['run-resume', 'run-discard'] as const) {
    const button = page.getByTestId(testId);
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box, `${testId} should have a bounding box`).not.toBeNull();
    if (!box) {
      continue;
    }
    expect(box.x, `${testId} left edge`).toBeGreaterThanOrEqual(0);
    expect(box.y, `${testId} top edge`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${testId} right edge`).toBeLessThanOrEqual(
      viewport.width + 0.5,
    );
    expect(box.y + box.height, `${testId} bottom edge`).toBeLessThanOrEqual(
      viewport.height + 0.5,
    );
    expect(box.height, `${testId} touch height`).toBeGreaterThanOrEqual(
      MIN_TOUCH_HEIGHT,
    );
  }
}

/** Reveal a safe cell and flag a known mine, then wait until the clock moved. */
async function startNormalRound(page: Page, mines: typeof SPLIT_MINES): Promise<void> {
  await openMinesweeper(page, { mines });
  await cellLocator(page, 0, 4).click({ button: 'right' });
  await expect(cellLocator(page, 0, 4)).toHaveAttribute('data-state', 'flagged');
  await cellLocator(page, 8, 0).click();
  await expect(page.getByTestId('status')).toHaveText('进行中');
  await expect(page.getByTestId('timer')).not.toHaveText('0:00', {
    timeout: 5_000,
  });
}

/** Cover the normal resume loop: reload prompt, restore, continue and settle. */
export function defineMinesweeperResumeCases(): void {
  test.describe('minesweeper resume cases', () => {
    test('resumes a normal round after reload and clears the run save on a win', async ({
      page,
    }) => {
      await startNormalRound(page, SPLIT_MINES);

      const before = await readState(page);
      expect(before.status).toBe('playing');
      expect(before.elapsedMs).toBeGreaterThanOrEqual(1_000);
      expect(before.board[8]?.[0]?.revealed).toBe(true);
      expect(before.board[0]?.[4]?.flagged).toBe(true);
      await expect(page.getByTestId('remaining-mines')).toHaveText('9');
      await expect(page.getByTestId('flag-count')).toHaveText('1');

      const savedRaw = await readRunKey(page);
      expect(savedRaw).not.toBeNull();
      if (savedRaw === null) {
        return;
      }
      const saved = parseRun(savedRaw);
      expect(saved.version).toBe(1);
      expect(saved.gameId).toBe('minesweeper');
      expect(saved.mode).toBe('normal');
      expect(saved.state.engine.status).toBe('playing');
      expect(saved.state.engine.elapsedMs).toBeGreaterThanOrEqual(1_000);

      await reloadMinesweeper(page);
      const prompt = await expectResumePrompt(page);
      // The prompt blocks every action and keeps the stored round untouched
      // until the player picks one of its buttons.
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('timer')).toHaveText('0:00');
      expect((await readState(page)).status).toBe('ready');
      const promptRaw = await readRunKey(page);
      expect(promptRaw).not.toBeNull();
      await expect(page.getByTestId('run-resume')).toBeVisible();
      await expect(page.getByTestId('run-discard')).toBeVisible();
      expect(await readRunKey(page)).toBe(promptRaw);

      await page.getByTestId('run-resume').click();
      await expect(prompt).toHaveCount(0);
      await expect(page.getByTestId('status')).toHaveText('进行中');
      const resumed = await readState(page);
      expect(resumed.status).toBe('playing');
      expect(resumed.elapsedMs).toBeGreaterThanOrEqual(before.elapsedMs);
      expect(resumed.board[8]?.[0]?.revealed).toBe(true);
      expect(resumed.board[0]?.[4]?.flagged).toBe(true);
      await expect(page.getByTestId('remaining-mines')).toHaveText('9');
      await expect(page.getByTestId('flag-count')).toHaveText('1');
      await expect(page.getByTestId('timer')).not.toHaveText('0:00');

      // Continuing from the restored board wins the round and clears the key.
      await cellLocator(page, 8, 8).click();
      await expect(page.getByTestId('status')).toHaveText('胜利');
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect.poll(() => readRunKey(page)).toBeNull();

      await reloadMinesweeper(page);
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('timer')).toHaveText('0:00');
      await expectCleanBoard(page);
      expect(await readRunKey(page)).toBeNull();
    });

    test('resumes a normal round after reload and clears the run save on a loss', async ({
      page,
    }) => {
      await openMinesweeper(page, { mines: LOSS_MINES });
      await cellLocator(page, LOSS_MINE_CLICK.row, LOSS_MINE_CLICK.col).click({
        button: 'right',
      });
      await cellLocator(page, LOSS_SAFE_CLICK.row, LOSS_SAFE_CLICK.col).click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('timer')).not.toHaveText('0:00', {
        timeout: 5_000,
      });
      const before = await readState(page);
      expect(before.board[LOSS_SAFE_CLICK.row]?.[LOSS_SAFE_CLICK.col]?.revealed).toBe(
        true,
      );
      expect(before.board[LOSS_MINE_CLICK.row]?.[LOSS_MINE_CLICK.col]?.flagged).toBe(
        true,
      );

      await reloadMinesweeper(page);
      const prompt = await expectResumePrompt(page);
      await page.getByTestId('run-resume').click();
      await expect(prompt).toHaveCount(0);
      await expect(page.getByTestId('status')).toHaveText('进行中');
      const resumed = await readState(page);
      expect(resumed.elapsedMs).toBeGreaterThanOrEqual(before.elapsedMs);
      expect(resumed.board[LOSS_SAFE_CLICK.row]?.[LOSS_SAFE_CLICK.col]?.revealed).toBe(
        true,
      );
      expect(resumed.board[LOSS_MINE_CLICK.row]?.[LOSS_MINE_CLICK.col]?.flagged).toBe(
        true,
      );

      // A different, unflagged mine is still a real loss after the resume.
      await cellLocator(page, 4, 4).click();
      await expect(page.getByTestId('status')).toHaveText('踩雷结束');
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect.poll(() => readRunKey(page)).toBeNull();

      await reloadMinesweeper(page);
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expectCleanBoard(page);
      expect(await readRunKey(page)).toBeNull();
    });

    test('run-discard clears the saved round and starts a fresh game', async ({
      page,
    }) => {
      await startNormalRound(page, SPLIT_MINES);

      await reloadMinesweeper(page);
      const prompt = await expectResumePrompt(page);
      expect(await readRunKey(page)).not.toBeNull();

      await page.getByTestId('run-discard').click();
      await expect(prompt).toHaveCount(0);
      expect(await readRunKey(page)).toBeNull();
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('timer')).toHaveText('0:00');
      await expect(page.getByTestId('remaining-mines')).toHaveText('10');
      await expect(page.getByTestId('flag-count')).toHaveText('0');
      await expectCleanBoard(page);

      // The cleared key cannot reopen the prompt on the next entry.
      await reloadMinesweeper(page);
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect(page.getByTestId('status')).toHaveText('待开始');

      // Playing the fresh round writes a new snapshot without the old flag.
      await cellLocator(page, 8, 0).click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect.poll(() => readRunKey(page)).not.toBeNull();
      const freshRaw = await readRunKey(page);
      if (freshRaw !== null) {
        const fresh = parseRun(freshRaw);
        expect(fresh.mode).toBe('normal');
        expect(fresh.state.engine.status).toBe('playing');
        expect(fresh.state.engine.cells[0]?.flagged).toBe(false);
      }
      const fresh = await readState(page);
      expect(fresh.board[0]?.[4]?.flagged).toBe(false);
      expect(fresh.flaggedCount).toBe(0);
    });

    test('keeps both resume buttons visible with >=44px touch height at 320x640', async ({
      page,
    }) => {
      await page.setViewportSize(NARROW_VIEWPORT);
      await openMinesweeper(page, { mines: LOSS_MINES });
      await cellLocator(page, LOSS_MINE_CLICK.row, LOSS_MINE_CLICK.col).click({
        button: 'right',
      });
      await cellLocator(page, LOSS_SAFE_CLICK.row, LOSS_SAFE_CLICK.col).click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect.poll(() => readRunKey(page)).not.toBeNull();

      await reloadMinesweeper(page);
      await expectResumePrompt(page);
      await expectNoHorizontalOverflow(page);
      await expectResumeButtonsInViewport(page);
    });

    test('challenge rounds never read, write or delete any run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'minesweeper',
        '{"stale":"challenge-does-not-touch"}',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeChallengePath('minesweeper'));
      await expectResumeGameMounted(page, 'minesweeper');
      await expectNoResumeEntry(page, 'minesweeper');
      await startRoundWithSaveActivity(page, 'minesweeper');

      const audit = await readRunKeyAudit(page);
      expect(audit).toEqual({ reads: [], writes: [], removes: [] });
      await stopRunKeyAudit(page);
      expect(await snapshotPlaygroundStorage(page)).toEqual(before);
    });

    test('corrupt run snapshots self-heal only the game run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'minesweeper',
        '{"version":1,"gameId":"minesweeper","mode":"normal","savedAt":1,"state":{"broken":',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeNormalDebugPath('minesweeper'));
      await expectResumeGameMounted(page, 'minesweeper');
      await expectNoResumeEntry(page, 'minesweeper');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads.length).toBeGreaterThan(0);
      expect(audit.reads.every((key) => key === RUN_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([RUN_KEY]);
      await stopRunKeyAudit(page);
      expect(await snapshotPlaygroundStorage(page)).toEqual(
        withoutStorageKey(before, RESUME_RUN_KEYS.minesweeper),
      );
    });

    test('a mismatched daily link neither resumes nor rewrites the stored run key', async ({
      page,
    }) => {
      await startNormalRound(page, SPLIT_MINES);
      const raw = await readRunKey(page);
      expect(raw).not.toBeNull();
      if (raw === null) {
        return;
      }
      const dates = verifyResumeDailyDates('minesweeper');
      const before = await prepareResumeStorage(
        page,
        'minesweeper',
        asDailyRunEnvelope(raw, dates.stored),
      );
      await installRunKeyAudit(page);

      await page.goto(resumeDailyPath('minesweeper', dates.mismatch));
      await expectResumeGameMounted(page, 'minesweeper');
      await expect(page.getByTestId('daily-notice')).toHaveCount(0);
      await expectNoResumeEntry(page, 'minesweeper');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads).toContain(RUN_KEY);
      expect(audit.reads.every((key) => key === RUN_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([]);
      await stopRunKeyAudit(page);
      expect(await snapshotPlaygroundStorage(page)).toEqual(before);
    });
  });
}
