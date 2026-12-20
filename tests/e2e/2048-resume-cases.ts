import type { Page } from '@playwright/test';
import type {
  Game2048RunState,
  Game2048Snapshot,
} from '../../src/games/2048/engine';
import { expect, test } from './fixtures';
import {
  DIFFICULTY_KEY,
  difficultyButton,
  expectNoHorizontalOverflow,
  MERGE_BOARD,
  NEAR_STUCK_BOARD,
  open2048,
  readState,
  readStatus,
  readStoredBestScore,
  RUN_SAVE_KEY,
  startGame,
} from './2048-helpers';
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

/**
 * Shared 2048 resume-save cases for the desktop Chromium entry
 * (`2048.spec.ts`), the Pixel 7 entry (`2048.mobile.spec.ts`) and the WebKit
 * entry (`2048.mobile.webkit.spec.ts`).
 *
 * Every assertion lives here so the three projects cannot drift into
 * separately maintained copies. Only the normal mode uses
 * `playground:v1:2048.run`: the round plays two valid moves on an easy-to-
 * verify debug board until its score, max tile and board change, reloads into
 * the opening resume prompt with `run-resume` / `run-discard`, resuming
 * restores the exact board / score / difficulty / HUD and accepts further
 * moves, and a dead-end board settles to gameover, clears the key and hides
 * the resume entry on re-entry. Discarding removes only this game's run key
 * and opens a fresh round. The 320x640 case pins no horizontal scroll, both
 * buttons fully inside the viewport, no overlap and a >=44px touch height.
 */

const OTHER_RUN_KEY = 'playground:v1:breakout.run';
const MIN_TOUCH_HEIGHT = 44;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;
const DIFFICULTY = 'hard' as const;
const ROUND_SEED = 135;
const SETTLE_SEED = 1;

interface Saved2048Run {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string;
  readonly savedAt: number;
  readonly state: {
    readonly version: number;
    readonly difficulty: string;
    readonly seed: number;
    readonly engine: Game2048RunState;
  };
}

interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function readRunKey(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), RUN_SAVE_KEY);
}

function parseRun(raw: string): Saved2048Run {
  return JSON.parse(raw) as Saved2048Run;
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

async function reload2048(page: Page): Promise<void> {
  await page.reload();
  await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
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
  const discard = actions.locator('[data-testid="run-discard"]');
  await expect(discard).toHaveText('重新开始');
  await expect(discard).toBeVisible();
  await expect(page.getByTestId('2048-game')).toHaveAttribute(
    'data-run-save',
    'resume',
  );
}

/**
 * Play two deterministic moves on the debug merge board under the non-default
 * hard tier, then wait for the run save and best score to settle.
 */
async function playScoredRound(page: Page): Promise<Game2048Snapshot> {
  await open2048(page, { board: MERGE_BOARD, seed: ROUND_SEED });
  await difficultyButton(page, DIFFICULTY).click();
  await expect(difficultyButton(page, DIFFICULTY)).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByTestId('overlay-actions').locator('[data-action="primary"]')).toHaveText(
    '开始游戏',
  );
  await startGame(page);
  await expect.poll(() => readStatus(page)).toBe('playing');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('score')).toHaveText('8');
  await expect(page.getByTestId('max-tile')).toHaveText('4');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('score')).toHaveText('16');
  await expect(page.getByTestId('max-tile')).toHaveText('8');

  const state = await readState(page);
  expect(state.status).toBe('playing');
  expect(state.score).toBe(16);
  expect(state.board).toEqual([
    [null, null, null, null],
    [null, null, null, null],
    [null, null, null, 2],
    [8, null, 2, null],
  ]);
  await expect.poll(() => readRunKey(page)).not.toBeNull();
  await expect.poll(() => readStoredBestScore(page, DIFFICULTY)).toBe('16');
  await expect(page.getByTestId('best')).toHaveText('16');
  return state;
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

export function define2048ResumeCases(): void {
  test.describe('2048 resume cases', () => {
    test('resumes a scored normal round after reload with the exact board, HUD and difficulty', async ({
      page,
    }) => {
      const before = await playScoredRound(page);

      const savedRaw = await readRunKey(page);
      expect(savedRaw).not.toBeNull();
      if (savedRaw === null) {
        return;
      }
      const saved = parseRun(savedRaw);
      expect(saved.version).toBe(1);
      expect(saved.gameId).toBe('2048');
      expect(saved.mode).toBe('normal');
      expect(saved.state.difficulty).toBe(DIFFICULTY);
      expect(saved.state.seed).toBe(ROUND_SEED);
      expect(saved.state.engine.version).toBe(1);
      expect(saved.state.engine.status).toBe('playing');
      expect(saved.state.engine.score).toBe(16);
      expect(saved.state.engine.board).toEqual(before.board);
      expect(saved.state.engine.initialTiles).toBe(3);
      expect(saved.state.engine.fourChance).toBe(0.2);
      expect(Number.isInteger(saved.state.engine.rngState)).toBe(true);

      // The stored tier must win over the current preference on resume,
      // including the ready prompt's selector and best score.
      await page.evaluate(
        ({ key }) => localStorage.setItem(key, 'easy'),
        { key: DIFFICULTY_KEY },
      );
      await reload2048(page);
      await expectResumePrompt(page);
      await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
      await expect(difficultyButton(page, DIFFICULTY)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(difficultyButton(page, 'easy')).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      await expect(page.getByTestId('best')).toHaveText('16');
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('easy');
      const fresh = await readState(page);
      expect(fresh.board).toEqual(MERGE_BOARD);
      expect(fresh.score).toBe(0);

      const waitingRaw = await readRunKey(page);
      expect(waitingRaw).not.toBeNull();
      if (waitingRaw !== null) {
        const waiting = parseRun(waitingRaw);
        expect(waiting.state.engine.board).toEqual(before.board);
        expect(waiting.state.engine.score).toBe(16);
        expect(waiting.state.difficulty).toBe(DIFFICULTY);
      }

      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      expect(
        await page.evaluate((key) => localStorage.getItem(key), DIFFICULTY_KEY),
      ).toBe('easy');
      await expect(difficultyButton(page, DIFFICULTY)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByTestId('score')).toHaveText('16');
      await expect(page.getByTestId('best')).toHaveText('16');
      await expect(page.getByTestId('max-tile')).toHaveText('8');
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();
      const resumed = await readState(page);
      expect(resumed).toEqual(before);

      // The resumed round still accepts moves and persists them.
      await page.keyboard.press('ArrowLeft');
      await expect
        .poll(async () => (await readState(page)).board)
        .not.toEqual(before.board);
      const continued = await readState(page);
      expect(continued.status).toBe('playing');
      expect(continued.score).toBeGreaterThanOrEqual(before.score);
      const continuedRaw = await readRunKey(page);
      expect(continuedRaw).not.toBeNull();
      if (continuedRaw !== null) {
        expect(parseRun(continuedRaw).state.engine.board).toEqual(
          continued.board,
        );
      }
    });

    test('clears 2048.run after settling a resumed round and hides the resume entry on re-entry', async ({
      page,
    }) => {
      await open2048(page, { board: NEAR_STUCK_BOARD, seed: SETTLE_SEED });
      await startGame(page);
      await expect.poll(() => readStatus(page)).toBe('playing');
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('score')).toHaveText('4');
      await expect.poll(() => readRunKey(page)).not.toBeNull();
      const saved = await readState(page);
      expect(saved.status).toBe('playing');
      expect(saved.board).toEqual([
        [4, 4, 16, 8],
        [8, 4, 2, 16],
        [4, 8, 16, 2],
        [16, 2, 4, 8],
      ]);

      await reload2048(page);
      await expectResumePrompt(page);
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      expect(await readState(page)).toEqual(saved);

      // The only remaining move merges the top pair and leaves no legal move.
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('status')).toHaveText('已结束');
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-kicker')).toHaveText('GAME OVER');
      await expect(page.getByTestId('score')).toHaveText('12');
      await expect.poll(() => readRunKey(page)).toBeNull();

      await page.goto('/#/');
      await expect(page.getByTestId('game-card-2048')).toBeVisible();
      await page.getByTestId('game-card-2048').click();
      await expect(page.getByTestId('2048-game')).toBeVisible();
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
      await expect(
        page.getByTestId('overlay-actions').locator('[data-action="primary"]'),
      ).toHaveText('开始游戏');
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();
      expect(await readRunKey(page)).toBeNull();
    });

    test('run-discard clears only 2048.run and starts a fresh round', async ({
      page,
    }) => {
      const before = await playScoredRound(page);
      const oldRaw = await readRunKey(page);
      expect(oldRaw).not.toBeNull();
      await page.evaluate(
        ({ key, value }) => localStorage.setItem(key, value),
        { key: OTHER_RUN_KEY, value: 'keep-other-run' },
      );

      await reload2048(page);
      await expectResumePrompt(page);
      const beforeStorage = await snapshotStorage(page);
      expect(beforeStorage[OTHER_RUN_KEY]).toBe('keep-other-run');

      await page.getByTestId('run-discard').click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('max-tile')).toHaveText('2');
      await expect(difficultyButton(page, DIFFICULTY)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();
      const fresh = await readState(page);
      expect(fresh.score).toBe(0);
      expect(fresh.board).toEqual(MERGE_BOARD);
      expect(fresh.status).toBe('playing');
      expect(await readRunKey(page)).toBeNull();

      await page.keyboard.press('ArrowLeft');
      await expect(page.getByTestId('score')).toHaveText('8');
      await expect.poll(() => readRunKey(page)).not.toBeNull();
      const newRaw = await readRunKey(page);
      expect(newRaw).not.toBeNull();
      expect(newRaw).not.toBe(oldRaw);
      if (newRaw !== null) {
        const freshRun = parseRun(newRaw);
        expect(freshRun.version).toBe(1);
        expect(freshRun.gameId).toBe('2048');
        expect(freshRun.mode).toBe('normal');
        expect(freshRun.state.difficulty).toBe(DIFFICULTY);
        expect(freshRun.state.engine.score).toBe(8);
        expect(freshRun.state.engine.status).toBe('playing');
        expect(freshRun.state.engine.board).toEqual(
          [
            [4, null, 2, null],
            [4, null, null, null],
            [null, null, null, null],
            [null, null, null, null],
          ],
        );
        expect(freshRun.state.engine.board).not.toEqual(before.board);
      }

      const afterStorage = await snapshotStorage(page);
      expect(Object.keys(afterStorage).sort()).toEqual(
        Object.keys(beforeStorage).sort(),
      );
      for (const key of Object.keys(beforeStorage)) {
        if (key === RUN_SAVE_KEY) {
          continue;
        }
        expect(afterStorage[key], `${key} should stay untouched`).toBe(
          beforeStorage[key],
        );
      }
    });

    test('keeps both resume buttons visible with >=44px touch height at 320x640', async ({
      page,
    }) => {
      await page.setViewportSize(NARROW_VIEWPORT);
      await open2048(page, { board: MERGE_BOARD, seed: ROUND_SEED });
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
      await expect(
        page.getByTestId('overlay-actions').locator('[data-action="primary"]'),
      ).toHaveText('开始游戏');
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();
      await expectNoHorizontalOverflow(page);

      await startGame(page);
      await expect.poll(() => readStatus(page)).toBe('playing');
      await page.keyboard.press('ArrowLeft');
      await expect(page.getByTestId('score')).toHaveText('8');
      await expect.poll(() => readRunKey(page)).not.toBeNull();

      await reload2048(page);
      await expectResumePrompt(page);
      await expectNoHorizontalOverflow(page);
      await expectResumeButtonsInViewport(page);
    });

    test('challenge rounds never read, write or delete any run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        '2048',
        '{"stale":"challenge-does-not-touch"}',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeChallengePath('2048'));
      await expectResumeGameMounted(page, '2048');
      await expectNoResumeEntry(page, '2048');
      await startRoundWithSaveActivity(page, '2048');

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
        '2048',
        '{"version":1,"gameId":"2048","mode":"normal","savedAt":1,"state":{"broken":',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeNormalDebugPath('2048'));
      await expectResumeGameMounted(page, '2048');
      await expectNoResumeEntry(page, '2048');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads.length).toBeGreaterThan(0);
      expect(audit.reads.every((key) => key === RUN_SAVE_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([RUN_SAVE_KEY]);
      await stopRunKeyAudit(page);
      expect(await snapshotStorage(page)).toEqual(
        withoutStorageKey(before, RESUME_RUN_KEYS['2048']),
      );
    });

    test('a mismatched daily link neither resumes nor rewrites the stored run key', async ({
      page,
    }) => {
      await playScoredRound(page);
      const raw = await readRunKey(page);
      expect(raw).not.toBeNull();
      if (raw === null) {
        return;
      }
      const dates = verifyResumeDailyDates('2048');
      const before = await prepareResumeStorage(
        page,
        '2048',
        asDailyRunEnvelope(raw, dates.stored),
      );
      await installRunKeyAudit(page);

      await page.goto(resumeDailyPath('2048', dates.mismatch));
      await expectResumeGameMounted(page, '2048');
      await expect(page.getByTestId('daily-notice')).toHaveCount(0);
      await expectNoResumeEntry(page, '2048');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads).toContain(RUN_SAVE_KEY);
      expect(audit.reads.every((key) => key === RUN_SAVE_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([]);
      await stopRunKeyAudit(page);
      expect(await snapshotStorage(page)).toEqual(before);
    });
  });
}
