import type { Page } from '@playwright/test';
import type { TetrisSnapshot } from '../../src/games/tetris/engine';
import { difficultyButton, expectDifficultySelector } from './difficulty-e2e';
import { expect, test } from './fixtures';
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
  startRoundWithSaveActivity,
  stopRunKeyAudit,
  verifyResumeDailyDates,
  withoutStorageKey,
} from './resume-cross-mode';
import {
  boardWithBottomGap,
  expectNoHorizontalOverflow,
  lockedCellCount,
  openTetris,
  readState,
  readStatus,
  readStoredBestScore,
  TETRIS_HEIGHT,
} from './tetris-helpers';

/**
 * Shared Tetris resume-save cases for the desktop Chromium entry
 * (`tetris.spec.ts`), the Pixel 7 entry (`tetris.mobile.spec.ts`) and the
 * WebKit entry (`tetris.mobile.webkit.spec.ts`).
 *
 * Every assertion lives here so the three projects cannot drift into
 * separately maintained copies. Only the normal (non challenge / ghost /
 * daily) mode uses `playground:v1:tetris.run`: the round moves and hard-drops
 * a piece to clear a line, changes its HUD / board / score, pauses, reloads
 * into the opening resume prompt with `run-resume` / `run-discard`, resuming
 * restores the exact engine / HUD / board / score / difficulty, and the round
 * can be played on to settlement. Settling clears the key and a later entry
 * has no prompt; discarding clears only this game's run key and starts a
 * fresh round. The 320x640 case pins no horizontal scroll, both buttons fully
 * inside the viewport, no overlap and a >=44px touch height.
 */

const RUN_KEY = 'playground:v1:tetris.run';
const OTHER_RUN_KEY = 'playground:v1:snake.run';
const MIN_TOUCH_HEIGHT = 44;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;
const DIFFICULTY = 'hard' as const;
const GRAVITY_MS = 550;

interface StoredActivePiece {
  readonly type: string;
  readonly rotation: number;
  readonly x: number;
  readonly y: number;
}

interface SavedTetrisRun {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string;
  readonly savedAt: number;
  readonly state: {
    readonly difficulty: string;
    readonly roundSeed: number;
    readonly engine: {
      readonly status: string;
      readonly board: readonly (readonly (string | null)[])[];
      readonly active: StoredActivePiece | null;
      readonly next: string;
      readonly score: number;
      readonly lines: number;
      readonly level: number;
      readonly gravityMs: number;
      readonly rngState: number | null;
    };
    readonly timing: {
      readonly gravityClock: number;
      readonly softDropClock: number;
    };
  };
}

interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function readRunKey(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), RUN_KEY);
}

function parseRun(raw: string): SavedTetrisRun {
  return JSON.parse(raw) as SavedTetrisRun;
}

async function snapshotStorage(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const entries: Record<string, string> = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key === null) {
        continue;
      }
      const value = localStorage.getItem(key);
      if (value !== null) {
        entries[key] = value;
      }
    }
    return entries;
  });
}

async function reloadTetris(page: Page): Promise<void> {
  await page.reload();
  await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
  await expect.poll(() => readStatus(page)).toBe('ready');
}

function expectedSpeedText(state: TetrisSnapshot): string {
  const initialGravityMs = DIFFICULTY === 'hard' ? GRAVITY_MS : 0;
  return `${(initialGravityMs / state.gravityMs).toFixed(2)}×`;
}

async function expectResumePrompt(page: Page): Promise<void> {
  await expect(page.getByTestId('overlay')).toBeVisible();
  const actions = page.getByTestId('overlay-actions');
  await expect(actions).toBeVisible();
  await expect(page.locator('[data-action="primary"]')).toHaveCount(1);
  await expect(actions.locator('[data-action="primary"]')).toHaveCount(1);
  const resume = actions.locator('[data-testid="run-resume"]');
  await expect(resume).toHaveText('继续上一局');
  await expect(resume).toHaveAttribute('data-action', 'primary');
  await expect(actions.locator('[data-testid="run-discard"]')).toHaveText(
    '重新开始',
  );
}

/**
 * Play a hard-difficulty normal round: move the O piece right, hard-drop it
 * to clear the bottom line (score 100, board changes), then pause it so the
 * saved snapshot is stable before reloading.
 */
async function playScoredPausedRound(page: Page): Promise<TetrisSnapshot> {
  await openTetris(page, { piece: 'O', board: boardWithBottomGap() });
  await difficultyButton(page, DIFFICULTY).click();
  await expectDifficultySelector(page, DIFFICULTY);
  await expect
    .poll(async () => (await readState(page)).gravityMs)
    .toBe(GRAVITY_MS);

  await page
    .getByTestId('overlay-actions')
    .locator('[data-action="primary"]')
    .click();
  await expect.poll(() => readStatus(page)).toBe('running');
  const spawned = await readState(page);
  expect(spawned.active?.type).toBe('O');
  const spawnX = spawned.active?.x;
  expect(typeof spawnX).toBe('number');
  if (spawnX === undefined) {
    throw new Error('Tetris O piece should have a spawn column');
  }

  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press('ArrowRight');
  }
  await expect
    .poll(async () => (await readState(page)).active?.x)
    .toBe(spawnX + 4);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('score')).toHaveText('100');
  await expect(page.getByTestId('lines')).toHaveText('1');
  await expect(page.getByTestId('level')).toHaveText('1');

  const scored = await readState(page);
  expect(scored.score).toBe(100);
  expect(scored.lines).toBe(1);
  expect(scored.level).toBe(1);
  expect(scored.board).not.toEqual(spawned.board);
  expect(lockedCellCount(scored)).toBe(2);
  expect(scored.board[TETRIS_HEIGHT - 1]?.[8]).toBe('O');
  expect(scored.board[TETRIS_HEIGHT - 1]?.[9]).toBe('O');

  await page.keyboard.press('KeyP');
  await expect.poll(() => readStatus(page)).toBe('paused');
  const paused = await readState(page);
  expect(paused.status).toBe('paused');
  expect(paused.score).toBe(100);
  expect(paused.lines).toBe(1);
  expect(paused.level).toBe(1);
  expect(paused.gravityMs).toBe(GRAVITY_MS);
  expect(paused.board).toEqual(scored.board);
  await expect(page.getByTestId('speed')).toHaveText(
    expectedSpeedText(paused),
  );
  // Wait for the asynchronous best-score write before comparing storage
  // snapshots, so only tetris.run can change afterwards.
  await expect.poll(() => readStoredBestScore(page, DIFFICULTY)).toBe('100');
  return paused;
}

/** Hard-drop real touches until the stack tops out, all in one page task. */
async function hardDropUntilGameOver(page: Page): Promise<string> {
  return page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: {
          gameId?: string;
          getState: () => { status: string };
        };
      }
    ).__playground;
    if (api?.gameId !== 'tetris') {
      throw new Error('Playwright tetris debug API is not available');
    }
    const button = document.querySelector<HTMLButtonElement>(
      '[data-testid="touch-controls"] [data-action="hardDrop"]',
    );
    if (!button) {
      throw new Error('Tetris touch hard-drop button is missing');
    }
    for (let index = 0; index < 100; index += 1) {
      const current = api.getState().status;
      if (current !== 'running') {
        return current;
      }
      button.click();
    }
    return api.getState().status;
  });
}

/** Assert both resume buttons are fully inside 320x640, non-overlapping and >=44px tall. */
async function expectResumeButtonsInViewport(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport).toEqual(NARROW_VIEWPORT);
  if (!viewport) {
    return;
  }
  const boxes = new Map<string, BoundingBox>();
  for (const testId of ['run-resume', 'run-discard'] as const) {
    const button = page.getByTestId(testId);
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box, `${testId} should have a bounding box`).not.toBeNull();
    if (!box) {
      continue;
    }
    boxes.set(testId, box);
    expect(box.width, `${testId} width`).toBeGreaterThan(0);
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

  const resumeBox = boxes.get('run-resume');
  const discardBox = boxes.get('run-discard');
  if (resumeBox && discardBox) {
    const overlapX =
      Math.min(resumeBox.x + resumeBox.width, discardBox.x + discardBox.width) -
      Math.max(resumeBox.x, discardBox.x);
    const overlapY =
      Math.min(
        resumeBox.y + resumeBox.height,
        discardBox.y + discardBox.height,
      ) - Math.max(resumeBox.y, discardBox.y);
    expect(
      overlapX <= 0 || overlapY <= 0,
      'resume and discard buttons should not overlap',
    ).toBe(true);
  }

  for (const [testId, box] of boxes) {
    const hitTestId = await page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest<HTMLElement>('[data-testid]')
          ?.dataset.testid ?? null,
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(hitTestId, `${testId} center should not be covered`).toBe(testId);
  }
}

export function defineTetrisResumeCases(): void {
  test.describe('tetris resume cases', () => {
    test('resumes a scored normal round after reload with the exact engine, HUD and difficulty', async ({
      page,
    }) => {
      const before = await playScoredPausedRound(page);

      const savedRaw = await readRunKey(page);
      expect(savedRaw).not.toBeNull();
      if (savedRaw === null) {
        return;
      }
      const saved = parseRun(savedRaw);
      expect(saved.version).toBe(1);
      expect(saved.gameId).toBe('tetris');
      expect(saved.mode).toBe('normal');
      expect(saved.state.difficulty).toBe(DIFFICULTY);
      expect(saved.state.engine.status).toBe('paused');
      expect(saved.state.engine.board).toEqual(before.board);
      expect(saved.state.engine.active).toEqual(
        before.active
          ? {
              type: before.active.type,
              rotation: before.active.rotation,
              x: before.active.x,
              y: before.active.y,
            }
          : null,
      );
      expect(saved.state.engine.next).toBe(before.next);
      expect(saved.state.engine.score).toBe(100);
      expect(saved.state.engine.lines).toBe(1);
      expect(saved.state.engine.level).toBe(1);
      expect(saved.state.engine.gravityMs).toBe(GRAVITY_MS);
      expect(typeof saved.state.engine.rngState).toBe('number');
      expect(saved.state.timing.gravityClock).toBeGreaterThanOrEqual(0);
      expect(saved.state.timing.softDropClock).toBeGreaterThanOrEqual(0);

      await reloadTetris(page);
      await expectResumePrompt(page);
      // The fresh ready screen waits behind the prompt without touching the
      // stored round or adopting its progress before the player chooses.
      expect(await readRunKey(page)).toBe(savedRaw);
      const promptState = await readState(page);
      expect(promptState.status).toBe('ready');
      expect(promptState.score).toBe(0);
      expect(promptState.lines).toBe(0);
      expect(promptState.level).toBe(1);
      expect(lockedCellCount(promptState)).toBe(8);
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('lines')).toHaveText('0');
      await expect(page.getByTestId('level')).toHaveText('1');

      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toHaveCount(0);
      await expect.poll(() => readStatus(page)).toBe('paused');
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('已暂停');
      await expect(page.getByTestId('status')).toHaveText('已暂停');
      await expect(page.getByTestId('score')).toHaveText('100');
      await expect(page.getByTestId('lines')).toHaveText('1');
      await expect(page.getByTestId('level')).toHaveText('1');
      await expect(page.getByTestId('speed')).toHaveText(
        expectedSpeedText(before),
      );
      await expectDifficultySelector(page, DIFFICULTY);

      const resumed = await readState(page);
      expect(resumed).toEqual(before);
      const resumedRaw = await readRunKey(page);
      expect(resumedRaw).not.toBeNull();
      if (resumedRaw !== null) {
        const persisted = parseRun(resumedRaw);
        expect(persisted.state.difficulty).toBe(DIFFICULTY);
        expect(persisted.state.engine.board).toEqual(before.board);
        expect(persisted.state.engine.score).toBe(100);
        expect(persisted.state.engine.lines).toBe(1);
        expect(persisted.state.engine.gravityMs).toBe(GRAVITY_MS);
        expect(persisted.state.engine.status).toBe('paused');
      }

      // The restored round keeps accepting input: unpause and soft-drop.
      const activeBeforeContinue = resumed.active;
      expect(activeBeforeContinue).not.toBeNull();
      if (!activeBeforeContinue) {
        return;
      }
      await page.keyboard.press('KeyP');
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect(page.getByTestId('overlay')).toBeHidden();
      await page.keyboard.press('ArrowDown');
      await expect
        .poll(async () => (await readState(page)).active?.y)
        .toBeGreaterThan(activeBeforeContinue.y);
      await expect(page.getByTestId('score')).toHaveText('100');
    });

    test('clears tetris.run after settling a resumed round and hides the resume entry on re-entry', async ({
      page,
    }) => {
      await playScoredPausedRound(page);

      await reloadTetris(page);
      await expectResumePrompt(page);
      await page.getByTestId('run-resume').click();
      await expect.poll(() => readStatus(page)).toBe('paused');

      await page.keyboard.press('KeyP');
      await expect.poll(() => readStatus(page)).toBe('running');
      expect(await hardDropUntilGameOver(page)).toBe('gameover');
      await expect
        .poll(() => readStatus(page), { timeout: 10_000 })
        .toBe('gameover');
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-kicker')).toHaveText('GAME OVER');
      await expect.poll(() => readRunKey(page)).toBeNull();

      await page.goto('/#/');
      await expect(page.getByTestId('game-card-tetris')).toBeVisible();
      await openTetris(page, { piece: 'O', board: boardWithBottomGap() });
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toHaveCount(0);
      await expect(
        page.getByTestId('overlay-actions').locator('[data-action="primary"]'),
      ).toHaveText('开始游戏');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('lines')).toHaveText('0');
      expect(await readRunKey(page)).toBeNull();
    });

    test('run-discard clears only tetris.run and starts a fresh round', async ({
      page,
    }) => {
      const before = await playScoredPausedRound(page);
      const oldRaw = await readRunKey(page);
      expect(oldRaw).not.toBeNull();

      await page.evaluate(
        ({ key, value }) => localStorage.setItem(key, value),
        { key: OTHER_RUN_KEY, value: '{"keep":true}' },
      );
      await reloadTetris(page);
      await expectResumePrompt(page);
      const beforeStorage = await snapshotStorage(page);
      expect(beforeStorage[OTHER_RUN_KEY]).toBe('{"keep":true}');

      await page.getByTestId('run-discard').click();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toHaveCount(0);
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('lines')).toHaveText('0');
      await expect(page.getByTestId('level')).toHaveText('1');

      const fresh = await readState(page);
      expect(fresh.status).toBe('running');
      expect(fresh.score).toBe(0);
      expect(fresh.lines).toBe(0);
      expect(fresh.level).toBe(1);
      expect(fresh.gravityMs).toBe(GRAVITY_MS);
      expect(fresh.board).not.toEqual(before.board);
      expect(lockedCellCount(fresh)).toBe(8);
      await expect(page.getByTestId('speed')).toHaveText('1.00×');
      await expectDifficultySelector(page, DIFFICULTY);

      await expect.poll(() => readRunKey(page)).not.toBeNull();
      const newRaw = await readRunKey(page);
      expect(newRaw).not.toBe(oldRaw);
      const afterStorage = await snapshotStorage(page);
      expect(Object.keys(afterStorage).sort()).toEqual(
        Object.keys(beforeStorage).sort(),
      );
      for (const [key, value] of Object.entries(beforeStorage)) {
        if (key === RUN_KEY) {
          continue;
        }
        expect(afterStorage[key], `${key} should be untouched`).toBe(value);
      }
      if (newRaw !== null) {
        const freshSaved = parseRun(newRaw);
        expect(freshSaved.version).toBe(1);
        expect(freshSaved.gameId).toBe('tetris');
        expect(freshSaved.mode).toBe('normal');
        expect(freshSaved.state.difficulty).toBe(DIFFICULTY);
        expect(freshSaved.state.engine.status).toBe('running');
        expect(freshSaved.state.engine.score).toBe(0);
        expect(freshSaved.state.engine.lines).toBe(0);
        expect(freshSaved.state.engine.board).toEqual(fresh.board);
        expect(freshSaved.state.engine.gravityMs).toBe(GRAVITY_MS);
      }
    });

    test('keeps both resume buttons visible with >=44px touch height at 320x640', async ({
      page,
    }) => {
      await page.setViewportSize(NARROW_VIEWPORT);
      await openTetris(page, { piece: 'O' });
      await page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]')
        .click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await page.keyboard.press('KeyP');
      await expect.poll(() => readStatus(page)).toBe('paused');
      await expect.poll(() => readRunKey(page)).not.toBeNull();

      await reloadTetris(page);
      await expectResumePrompt(page);
      await expectNoHorizontalOverflow(page);
      await expectResumeButtonsInViewport(page);
    });

    test('challenge rounds never read, write or delete any run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'tetris',
        '{"stale":"challenge-does-not-touch"}',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeChallengePath('tetris'));
      await expectResumeGameMounted(page, 'tetris');
      await expectNoResumeEntry(page, 'tetris');
      await startRoundWithSaveActivity(page, 'tetris');

      const audit = await readRunKeyAudit(page);
      expect(audit).toEqual({ reads: [], writes: [], removes: [] });
      await stopRunKeyAudit(page);
      expect(await snapshotStorage(page)).toEqual(before);
    });

    test('corrupt run snapshots self-heal only the game run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'tetris',
        '{"version":1,"gameId":"tetris","mode":"normal","savedAt":1,"state":{"broken":',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeNormalDebugPath('tetris'));
      await expectResumeGameMounted(page, 'tetris');
      await expectNoResumeEntry(page, 'tetris');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads.length).toBeGreaterThan(0);
      expect(audit.reads.every((key) => key === RUN_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([RUN_KEY]);
      await stopRunKeyAudit(page);
      expect(await snapshotStorage(page)).toEqual(
        withoutStorageKey(before, RESUME_RUN_KEYS.tetris),
      );
    });

    test('a mismatched daily link neither resumes nor rewrites the stored run key', async ({
      page,
    }) => {
      await playScoredPausedRound(page);
      const raw = await readRunKey(page);
      expect(raw).not.toBeNull();
      if (raw === null) {
        return;
      }
      const dates = verifyResumeDailyDates('tetris');
      const before = await prepareResumeStorage(
        page,
        'tetris',
        asDailyRunEnvelope(raw, dates.stored),
      );
      await installRunKeyAudit(page);

      await page.goto(resumeDailyPath('tetris', dates.mismatch));
      await expectResumeGameMounted(page, 'tetris');
      await expect(page.getByTestId('daily-notice')).toHaveCount(0);
      await expectNoResumeEntry(page, 'tetris');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads).toContain(RUN_KEY);
      expect(audit.reads.every((key) => key === RUN_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([]);
      await stopRunKeyAudit(page);
      expect(await snapshotStorage(page)).toEqual(before);
    });
  });
}
