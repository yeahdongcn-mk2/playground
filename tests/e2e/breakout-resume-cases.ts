import type { Page } from '@playwright/test';
import type {
  BreakoutEngineSnapshot,
  BreakoutSnapshot,
} from '../../src/games/breakout/engine';
import { expect, test } from './fixtures';
import {
  BALL_UNDER_FIRST_BRICK,
  type BreakoutBrickSpec,
  type BreakoutTier,
  difficultyButton,
  expectNoHorizontalOverflow,
  openBreakout,
  readState,
  readStatus,
  readStoredBestScore,
  RUN_SAVE_KEY,
} from './breakout-helpers';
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
 * Shared breakout resume-save cases for the desktop Chromium entry
 * (`breakout.spec.ts`), the Pixel 7 entry (`breakout.mobile.spec.ts`) and the
 * WebKit entry (`breakout.mobile.webkit.spec.ts`).
 *
 * Every assertion lives here so the three projects cannot drift into
 * separately maintained copies. Only the normal mode uses
 * `playground:v1:breakout.run`: a deterministic debug ball scores one brick,
 * the window blur saves the running round, and a reload opens the ready resume
 * prompt with `run-resume` / `run-discard`. Resuming restores the exact saved
 * brick layout, score, lives, level, speed, difficulty and HUD and still moves
 * the paddle; a two-brick opening settles to levelclear and clears the key; a
 * discard removes only this game's run key and opens the fresh opening chosen
 * by the reloaded debug URL. The 320x640 case pins no horizontal scroll, both
 * buttons fully inside the viewport, no overlap and a >=44px touch height.
 */

const OTHER_RUN_KEY = 'playground:v1:snake.run';
const MIN_TOUCH_HEIGHT = 44;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;
const DIFFICULTY: BreakoutTier = 'hard';
const ROUND_SEED = 7;
const PLAIN_DEBUG_URL = '#/games/breakout?debug=1&seed=99';
const PLAIN_DEBUG_SEED = 99;

/** A slower ball gives the test a stable window to pause right after one hit. */
const SLOW_BALL_UNDER_FIRST_BRICK = {
  ...BALL_UNDER_FIRST_BRICK,
  vy: -100,
} as const;

/** Only two bricks: the first hit scores 10 and leaves one brick on the board. */
const RESUME_BRICKS: readonly BreakoutBrickSpec[] = [
  { row: 0, col: 0 },
  { row: 0, col: 1 },
];

/** After the first hit the falling ball reaches the last brick and clears the level. */
const SETTLE_BRICKS: readonly BreakoutBrickSpec[] = [
  { row: 0, col: 0 },
  { row: 7, col: 0 },
];

interface SavedBreakoutRun {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string;
  readonly savedAt: number;
  readonly state: {
    readonly version: number;
    readonly difficulty: string;
    readonly seed: number;
    readonly engine: BreakoutEngineSnapshot;
  };
}

interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface SavedRoundOptions {
  readonly difficulty: BreakoutTier | null;
  readonly bricks: readonly BreakoutBrickSpec[];
}

async function readRunKey(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), RUN_SAVE_KEY);
}

function parseRun(raw: string): SavedBreakoutRun {
  return JSON.parse(raw) as SavedBreakoutRun;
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

async function reloadBreakout(page: Page): Promise<void> {
  await page.reload();
  await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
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
  await expect(page.getByTestId('breakout-game')).toHaveAttribute(
    'data-run-save',
    'resume',
  );
}

/**
 * Open the deterministic two-brick debug round (optionally under the non-default
 * hard tier), score one brick, pause on window blur and wait for the run save
 * and best score to settle.
 */
async function playSavedRound(
  page: Page,
  options: SavedRoundOptions,
): Promise<BreakoutSnapshot> {
  if (options.difficulty !== null) {
    await openBreakout(page, { seed: PLAIN_DEBUG_SEED });
    await difficultyButton(page, options.difficulty).scrollIntoViewIfNeeded();
    await difficultyButton(page, options.difficulty).click();
    await expect(difficultyButton(page, options.difficulty)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
  await openBreakout(page, {
    bricks: options.bricks,
    ball: SLOW_BALL_UNDER_FIRST_BRICK,
    seed: ROUND_SEED,
  });
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('score')).toHaveText('10');
  await expect(page.getByTestId('bricks-left')).toHaveText('1');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(() => readRunKey(page)).not.toBeNull();
  const tier = options.difficulty ?? 'normal';
  await expect.poll(() => readStoredBestScore(page, tier)).toBe('10');

  const expectedLives = options.difficulty === 'hard' ? 2 : 3;
  const state = await readState(page);
  expect(state.status).toBe('running');
  expect(state.score).toBe(10);
  expect(state.bricks).toHaveLength(1);
  expect(state.lives).toBe(expectedLives);
  expect(state.level).toBe(1);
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

export function defineBreakoutResumeCases(): void {
  test.describe('breakout resume cases', () => {
    test('resumes a scored normal round after reload with the exact board, HUD and difficulty', async ({
      page,
    }) => {
      const before = await playSavedRound(page, {
        difficulty: DIFFICULTY,
        bricks: RESUME_BRICKS,
      });

      const savedRaw = await readRunKey(page);
      expect(savedRaw).not.toBeNull();
      if (savedRaw === null) {
        return;
      }
      const saved = parseRun(savedRaw);
      expect(saved.version).toBe(1);
      expect(saved.gameId).toBe('breakout');
      expect(saved.mode).toBe('normal');
      expect(saved.state.difficulty).toBe(DIFFICULTY);
      expect(saved.state.seed).toBe(ROUND_SEED);
      expect(saved.state.engine.status).toBe('running');
      expect(saved.state.engine.score).toBe(10);
      expect(saved.state.engine.lives).toBe(2);
      expect(saved.state.engine.level).toBe(1);
      expect(saved.state.engine.config.paddleWidth).toBe(72);
      expect(saved.state.engine.config.ballSpeed).toBe(380);
      expect(saved.state.engine.config.lives).toBe(2);
      expect(saved.state.engine.bricks).toEqual(before.bricks);
      expect(saved.state.engine.ball).toMatchObject({
        x: before.ball.x,
        y: before.ball.y,
        vx: before.ball.vx,
        vy: before.ball.vy,
        attached: before.ball.attached,
      });

      // Reload into a fresh plain debug opening so the restored board can only
      // come from the run save.
      await page.evaluate((url) => history.replaceState(null, '', url), PLAIN_DEBUG_URL);
      await reloadBreakout(page);
      await expectResumePrompt(page);
      await expect(page.getByTestId('overlay-title')).toHaveText('击碎整面砖墙');
      await expect(difficultyButton(page, DIFFICULTY)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      const fresh = await readState(page);
      expect(fresh.status).toBe('ready');
      expect(fresh.score).toBe(0);
      expect(fresh.bricks).toHaveLength(40);
      await expect(page.getByTestId('bricks-left')).toHaveText('40');

      const waitingRaw = await readRunKey(page);
      expect(waitingRaw).not.toBeNull();
      if (waitingRaw !== null) {
        const waiting = parseRun(waitingRaw);
        expect(waiting.gameId).toBe('breakout');
        expect(waiting.mode).toBe('normal');
        expect(waiting.state.difficulty).toBe(DIFFICULTY);
        expect(waiting.state.engine.score).toBe(10);
        expect(waiting.state.engine.bricks).toEqual(before.bricks);
        expect(waiting.state.engine.ball).toMatchObject({
          x: before.ball.x,
          y: before.ball.y,
          vx: before.ball.vx,
          vy: before.ball.vy,
          attached: before.ball.attached,
        });
      }

      await page.getByTestId('run-resume').click();
      // Pause right away so the resumed ball cannot drift while the HUD is
      // compared against the pre-reload snapshot.
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('score')).toHaveText('10');
      await expect(page.getByTestId('bricks-left')).toHaveText('1');
      await expect(page.getByTestId('lives')).toHaveText('2');
      await expect(page.getByTestId('level')).toHaveText('1');
      await expect(page.getByTestId('speed')).toHaveText('380');
      await expect(page.getByTestId('best')).toHaveText('10');
      await expect(difficultyButton(page, DIFFICULTY)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();

      const resumed = await readState(page);
      expect(resumed.status).toBe('running');
      expect(resumed.score).toBe(10);
      expect(resumed.lives).toBe(2);
      expect(resumed.level).toBe(1);
      expect(resumed.ballSpeed).toBe(380);
      expect(resumed.paddle.width).toBe(72);
      expect(resumed.bricks).toEqual(before.bricks);
      const resumedRaw = await readRunKey(page);
      expect(resumedRaw).not.toBeNull();
      if (resumedRaw !== null) {
        const resumedSave = parseRun(resumedRaw);
        expect(resumedSave.state.engine.score).toBe(10);
        expect(resumedSave.state.engine.bricks).toEqual(before.bricks);
        expect(resumedSave.state.engine.status).toBe('running');
      }

      // Resume the loop and confirm the paddle still responds to input.
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const paddleBefore = (await readState(page)).paddle.x;
      await page.keyboard.down('ArrowRight');
      try {
        await expect
          .poll(async () => (await readState(page)).paddle.x)
          .toBeGreaterThan(paddleBefore);
      } finally {
        await page.keyboard.up('ArrowRight');
      }
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      const afterInput = await readState(page);
      expect(afterInput.status).toBe('running');
      expect(afterInput.score).toBeGreaterThanOrEqual(10);
    });

    test('clears breakout.run after settling a resumed round and hides the resume entry on re-entry', async ({
      page,
    }) => {
      await playSavedRound(page, {
        difficulty: DIFFICULTY,
        bricks: SETTLE_BRICKS,
      });
      await page.evaluate((url) => history.replaceState(null, '', url), PLAIN_DEBUG_URL);
      await reloadBreakout(page);
      await expectResumePrompt(page);
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('overlay')).toBeHidden();

      // The saved ball is already falling toward the last brick in row 7.
      await expect.poll(() => readStatus(page), { timeout: 10_000 }).toBe(
        'levelclear',
      );
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('第 1 关清空');
      await expect(page.getByTestId('status')).toHaveText('已过关');
      await expect(page.getByTestId('score')).toHaveText('20');
      await expect(page.getByTestId('bricks-left')).toHaveText('0');
      await expect.poll(() => readRunKey(page)).toBeNull();

      await page.goto('/#/');
      await expect(page.getByTestId('game-card-breakout')).toBeVisible();
      await openBreakout(page, { seed: PLAIN_DEBUG_SEED });
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('击碎整面砖墙');
      await expect(
        page.getByTestId('overlay-actions').locator('[data-action="primary"]'),
      ).toHaveText('开始游戏');
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();
      expect(await readRunKey(page)).toBeNull();
    });

    test('run-discard clears only breakout.run and starts a fresh round', async ({
      page,
    }) => {
      await playSavedRound(page, {
        difficulty: DIFFICULTY,
        bricks: RESUME_BRICKS,
      });
      const oldRaw = await readRunKey(page);
      expect(oldRaw).not.toBeNull();
      await page.evaluate(
        ({ key, value }) => localStorage.setItem(key, value),
        { key: OTHER_RUN_KEY, value: 'keep-other-run' },
      );

      await page.evaluate((url) => history.replaceState(null, '', url), PLAIN_DEBUG_URL);
      await reloadBreakout(page);
      await expectResumePrompt(page);
      const beforeStorage = await snapshotStorage(page);
      expect(beforeStorage[OTHER_RUN_KEY]).toBe('keep-other-run');

      await page.getByTestId('run-discard').click();
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('bricks-left')).toHaveText('40');
      await expect(page.getByTestId('lives')).toHaveText('2');
      await expect(page.getByTestId('level')).toHaveText('1');
      await expect(difficultyButton(page, DIFFICULTY)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();
      const fresh = await readState(page);
      expect(fresh.status).toBe('running');
      expect(fresh.score).toBe(0);
      expect(fresh.bricks).toHaveLength(40);
      expect(fresh.lives).toBe(2);
      expect(fresh.level).toBe(1);

      await expect.poll(() => readRunKey(page)).not.toBeNull();
      const newRaw = await readRunKey(page);
      expect(newRaw).not.toBeNull();
      expect(newRaw).not.toBe(oldRaw);
      if (newRaw !== null) {
        const freshRun = parseRun(newRaw);
        expect(freshRun.version).toBe(1);
        expect(freshRun.gameId).toBe('breakout');
        expect(freshRun.mode).toBe('normal');
        expect(freshRun.state.difficulty).toBe(DIFFICULTY);
        expect(freshRun.state.seed).toBe(PLAIN_DEBUG_SEED);
        expect(freshRun.state.engine.status).toBe('running');
        expect(freshRun.state.engine.score).toBe(0);
        expect(freshRun.state.engine.bricks).toHaveLength(40);
        expect(freshRun.state.engine.lives).toBe(2);
        expect(freshRun.state.engine.level).toBe(1);
        expect(freshRun.state.engine.config.paddleWidth).toBe(72);
        expect(freshRun.state.engine.config.ballSpeed).toBe(380);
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
      await openBreakout(page, { seed: PLAIN_DEBUG_SEED });
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('击碎整面砖墙');
      await expect(
        page.getByTestId('overlay-actions').locator('[data-action="primary"]'),
      ).toHaveText('开始游戏');
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toBeHidden();
      await expectNoHorizontalOverflow(page);

      await openBreakout(page, {
        bricks: RESUME_BRICKS,
        ball: SLOW_BALL_UNDER_FIRST_BRICK,
        seed: ROUND_SEED,
      });
      await expect(page.getByTestId('score')).toHaveText('10');
      await expect(page.getByTestId('bricks-left')).toHaveText('1');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await expect.poll(() => readRunKey(page)).not.toBeNull();

      await page.evaluate((url) => history.replaceState(null, '', url), PLAIN_DEBUG_URL);
      await reloadBreakout(page);
      await expectResumePrompt(page);
      await expectNoHorizontalOverflow(page);
      await expectResumeButtonsInViewport(page);
    });

    test('challenge rounds never read, write or delete any run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'breakout',
        '{"stale":"challenge-does-not-touch"}',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeChallengePath('breakout'));
      await expectResumeGameMounted(page, 'breakout');
      await expectNoResumeEntry(page, 'breakout');
      await startRoundWithSaveActivity(page, 'breakout');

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
        'breakout',
        '{"version":1,"gameId":"breakout","mode":"normal","savedAt":1,"state":{"broken":',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeNormalDebugPath('breakout'));
      await expectResumeGameMounted(page, 'breakout');
      await expectNoResumeEntry(page, 'breakout');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads.length).toBeGreaterThan(0);
      expect(audit.reads.every((key) => key === RUN_SAVE_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([RUN_SAVE_KEY]);
      await stopRunKeyAudit(page);
      expect(await snapshotStorage(page)).toEqual(
        withoutStorageKey(before, RESUME_RUN_KEYS.breakout),
      );
    });

    test('a mismatched daily link neither resumes nor rewrites the stored run key', async ({
      page,
    }) => {
      await playSavedRound(page, {
        difficulty: DIFFICULTY,
        bricks: RESUME_BRICKS,
      });
      const raw = await readRunKey(page);
      expect(raw).not.toBeNull();
      if (raw === null) {
        return;
      }
      const dates = verifyResumeDailyDates('breakout');
      const before = await prepareResumeStorage(
        page,
        'breakout',
        asDailyRunEnvelope(raw, dates.stored),
      );
      await installRunKeyAudit(page);

      await page.goto(resumeDailyPath('breakout', dates.mismatch));
      await expectResumeGameMounted(page, 'breakout');
      await expect(page.getByTestId('daily-notice')).toHaveCount(0);
      await expectNoResumeEntry(page, 'breakout');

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
