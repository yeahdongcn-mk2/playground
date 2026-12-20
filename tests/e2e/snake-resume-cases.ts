import type { Page } from '@playwright/test';
import type {
  SnakeEngineSnapshot,
  SnakeSnapshot,
} from '../../src/games/snake/engine';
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
  DIFFICULTY_KEY,
  expectNoHorizontalOverflow,
  openSnake,
  readState,
  readStatus,
  readStoredBestScore,
} from './snake-helpers';

/**
 * Shared snake resume-save cases for the desktop Chromium entry
 * (`snake.spec.ts`), the Pixel 7 entry (`snake.mobile.spec.ts`) and the WebKit
 * entry (`snake.mobile.webkit.spec.ts`).
 *
 * Every assertion lives here so the three projects cannot drift into
 * separately maintained copies. Only the normal (non challenge / daily) mode
 * uses `playground:v1:snake.run`: the round plays a few valid ticks and a
 * direction turn until its HUD, snake body and score change, pauses, reloads
 * into the opening resume prompt with `run-resume` / `run-discard`, resuming
 * restores the exact engine / HUD / board / score / difficulty, and the round
 * can be played on to settlement. Settling clears the key and a later entry
 * has no prompt; discarding clears only this game's run key and starts a
 * fresh round. The 320x640 case pins no horizontal scroll, both buttons fully
 * inside the viewport, no overlap and a >=44px touch height.
 */

const RUN_KEY = 'playground:v1:snake.run';
const OTHER_RUN_KEY = 'playground:v1:tetris.run';
const MIN_TOUCH_HEIGHT = 44;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;
const DIFFICULTY = 'easy' as const;
const INITIAL_STEP_MS = 190;
const SCORED_STEP_MS = 185;
// Seed 7 spawns the fruit after the first one at (4,0), off the upward path
// from column 14, so the resumed run settles at 10 instead of eating a second
// fruit by chance.
const ROUND_SEED = 7;
const DIFFICULTY_SEED_MARKER = 'playground:e2e:snake-difficulty-seeded';

interface SavedSnakeRun {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string;
  readonly savedAt: number;
  readonly state: {
    readonly difficulty: string;
    readonly roundSeed: number;
    readonly engine: SnakeEngineSnapshot;
    readonly timing: { readonly accumulator: number };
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

function parseRun(raw: string): SavedSnakeRun {
  return JSON.parse(raw) as SavedSnakeRun;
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

async function reloadSnake(page: Page): Promise<void> {
  await page.reload();
  await expect(page.locator('[data-testid="snake-board"] canvas')).toBeVisible();
  await expect.poll(() => readStatus(page)).toBe('ready');
}

function expectedSpeedText(state: SnakeSnapshot): string {
  return `${(state.baseStepMs / state.stepMs).toFixed(2)}×`;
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
 * Seed the stored difficulty preference before the snake view mounts.
 *
 * Clicking the already active tier is a no-op: it never draws a fresh random
 * round seed, so the debug seed passed to `openSnake` keeps pinning the fruit
 * sequence after the first one.
 */
async function seedDifficultyPreference(page: Page): Promise<void> {
  await page.addInitScript(
    ({ key, value, marker }) => {
      if (!sessionStorage.getItem(marker)) {
        localStorage.setItem(key, value);
        sessionStorage.setItem(marker, '1');
      }
    },
    {
      key: DIFFICULTY_KEY,
      value: DIFFICULTY,
      marker: DIFFICULTY_SEED_MARKER,
    },
  );
}

/**
 * Play an easy-difficulty normal round until it scored one fruit and turned
 * up, then pause it so the saved snapshot is stable before reloading.
 */
async function playScoredPausedRound(page: Page): Promise<SnakeSnapshot> {
  // Place the fruit several ticks ahead so the same debug URL cannot be eaten
  // on the first fresh tick after `重新开始`; the turn still happens well
  // before the right wall.
  await seedDifficultyPreference(page);
  await openSnake(page, { food: '14,10', seed: ROUND_SEED });
  await difficultyButton(page, DIFFICULTY).click();
  await expectDifficultySelector(page, DIFFICULTY);
  await expect
    .poll(async () => (await readState(page)).stepMs)
    .toBe(INITIAL_STEP_MS);

  await page
    .getByTestId('overlay-actions')
    .locator('[data-action="primary"]')
    .click();
  await expect.poll(() => readStatus(page)).toBe('running');
  await expect(page.getByTestId('score')).toHaveText('10', { timeout: 5_000 });
  await expect(page.getByTestId('length')).toHaveText('4');
  await expect(page.getByTestId('best')).toHaveText('10');

  const scored = await readState(page);
  expect(scored.score).toBe(10);
  expect(scored.snake).toHaveLength(4);
  expect(scored.stepMs).toBe(SCORED_STEP_MS);
  expect(scored.direction).toBe('right');
  const headBeforeTurn = scored.snake[0];
  expect(headBeforeTurn).not.toBeUndefined();
  expect(scored.food).not.toBeNull();
  expect(
    scored.food !== null &&
      scored.food.x === headBeforeTurn?.x &&
      scored.food.y < (headBeforeTurn?.y ?? 0),
    'the pinned seed must keep the replacement fruit off the upward path',
  ).toBe(false);

  // A valid turn changes the direction and the next tick moves the snake head
  // up, so the persisted board / snake body differs from a straight run.
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(async () => (await readState(page)).direction)
    .toBe('up');
  await expect
    .poll(async () => (await readState(page)).snake[0]?.y)
    .toBeLessThan(headBeforeTurn?.y ?? 0);

  await page.keyboard.press('KeyP');
  await expect.poll(() => readStatus(page)).toBe('paused');
  const paused = await readState(page);
  expect(paused.status).toBe('paused');
  expect(paused.direction).toBe('up');
  expect(paused.score).toBe(10);
  expect(paused.stepMs).toBe(SCORED_STEP_MS);
  await expect(page.getByTestId('speed')).toHaveText(
    expectedSpeedText(paused),
  );
  // Wait for the asynchronous best-score write before comparing storage
  // snapshots, so only snake.run can change afterwards.
  await expect.poll(() => readStoredBestScore(page, DIFFICULTY)).toBe('10');
  const savedRaw = await readRunKey(page);
  expect(savedRaw).not.toBeNull();
  if (savedRaw !== null) {
    expect(parseRun(savedRaw).state.roundSeed).toBe(ROUND_SEED);
  }
  return paused;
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

export function defineSnakeResumeCases(): void {
  test.describe('snake resume cases', () => {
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
      expect(saved.gameId).toBe('snake');
      expect(saved.mode).toBe('normal');
      expect(saved.state.difficulty).toBe(DIFFICULTY);
      expect(saved.state.engine.status).toBe('paused');
      expect(saved.state.engine.score).toBe(10);
      expect(saved.state.engine.stepMs).toBe(SCORED_STEP_MS);
      expect(saved.state.engine.snake).toEqual(before.snake);
      expect(saved.state.engine.food).toEqual(before.food);
      expect(saved.state.engine.direction).toBe('up');
      expect(saved.state.timing.accumulator).toBeGreaterThanOrEqual(0);

      await reloadSnake(page);
      await expectResumePrompt(page);
      // The fresh ready screen waits behind the prompt without replacing the
      // stored round with fresh ready state; the saved engine snapshot keeps
      // the scored paused round until the player chooses. (The pause pagehide
      // handler may rewrite only the envelope timestamp / timing bytes.)
      const promptRaw = await readRunKey(page);
      expect(promptRaw).not.toBeNull();
      if (promptRaw !== null) {
        const promptSaved = parseRun(promptRaw);
        expect(promptSaved.version).toBe(1);
        expect(promptSaved.gameId).toBe('snake');
        expect(promptSaved.mode).toBe('normal');
        expect(promptSaved.state.difficulty).toBe(DIFFICULTY);
        expect(promptSaved.state.roundSeed).toBe(saved.state.roundSeed);
        expect(promptSaved.state.engine).toEqual(saved.state.engine);
        expect(promptSaved.state.timing.accumulator).toBeGreaterThanOrEqual(0);
      }
      expect((await readState(page)).status).toBe('ready');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('length')).toHaveText('3');
      await expectDifficultySelector(page, DIFFICULTY);

      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toHaveCount(0);
      await expect.poll(() => readStatus(page)).toBe('paused');
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('已暂停');
      await expect(page.getByTestId('score')).toHaveText('10');
      await expect(page.getByTestId('length')).toHaveText('4');
      await expect(page.getByTestId('best')).toHaveText('10');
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
        expect(persisted.state.engine.snake).toEqual(before.snake);
        expect(persisted.state.engine.score).toBe(10);
        expect(persisted.state.engine.direction).toBe('up');
        expect(persisted.state.engine.status).toBe('paused');
      }

      // The restored round keeps accepting input: unpause and turn left.
      const headBeforeContinue = resumed.snake[0];
      expect(headBeforeContinue).not.toBeUndefined();
      await page.keyboard.press('KeyP');
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect(page.getByTestId('overlay')).toBeHidden();
      await page.keyboard.press('ArrowLeft');
      await expect
        .poll(async () => (await readState(page)).direction)
        .toBe('left');
      await expect
        .poll(async () => (await readState(page)).snake[0]?.x)
        .toBeLessThan(headBeforeContinue?.x ?? 0);
      await expect(page.getByTestId('score')).toHaveText('10');
    });

    test('clears snake.run after settling a resumed round and hides the resume entry on re-entry', async ({
      page,
    }) => {
      await playScoredPausedRound(page);

      await reloadSnake(page);
      await expectResumePrompt(page);
      await page.getByTestId('run-resume').click();
      await expect.poll(() => readStatus(page)).toBe('paused');

      // Leaving the resumed round running upward hits the top wall, settles
      // the round and clears the save.
      await page.keyboard.press('KeyP');
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect
        .poll(() => readStatus(page), { timeout: 10_000 })
        .toBe('gameover');
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-kicker')).toHaveText('GAME OVER');
      await expect(page.getByTestId('overlay-score')).toContainText('本局 10 分');
      await expect.poll(() => readRunKey(page)).toBeNull();

      await page.goto('/#/');
      await expect(page.getByTestId('game-card-snake')).toBeVisible();
      await openSnake(page, { food: '0,0' });
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toHaveCount(0);
      await expect(
        page.getByTestId('overlay-actions').locator('[data-action="primary"]'),
      ).toHaveText('开始游戏');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('length')).toHaveText('3');
      expect(await readRunKey(page)).toBeNull();
    });

    test('run-discard clears only snake.run and starts a fresh round', async ({
      page,
    }) => {
      const before = await playScoredPausedRound(page);
      const oldRaw = await readRunKey(page);
      expect(oldRaw).not.toBeNull();

      await page.evaluate(
        ({ key, value }) => localStorage.setItem(key, value),
        { key: OTHER_RUN_KEY, value: '{"keep":true}' },
      );
      await reloadSnake(page);
      await expectResumePrompt(page);
      const beforeStorage = await snapshotStorage(page);
      expect(beforeStorage[OTHER_RUN_KEY]).toBe('{"keep":true}');

      await page.getByTestId('run-discard').click();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('run-discard')).toHaveCount(0);
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect.poll(() => readStatus(page)).toBe('running');
      const fresh = await readState(page);
      // Pause the fresh round before the debug fruit four ticks ahead can be
      // eaten, so every fresh-state assertion below is stable.
      await page.keyboard.press('KeyP');
      await expect.poll(() => readStatus(page)).toBe('paused');
      await expect(page.getByTestId('score')).toHaveText('0');
      await expect(page.getByTestId('length')).toHaveText('3');
      expect(fresh.status).toBe('running');
      expect(fresh.score).toBe(0);
      expect(fresh.stepMs).toBe(INITIAL_STEP_MS);
      expect(fresh.snake).toHaveLength(3);
      expect(fresh.direction).toBe('right');
      expect(fresh.snake).not.toEqual(before.snake);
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
        expect(freshSaved.gameId).toBe('snake');
        expect(freshSaved.mode).toBe('normal');
        expect(freshSaved.state.difficulty).toBe(DIFFICULTY);
        expect(freshSaved.state.engine.status).toBe('paused');
        expect(freshSaved.state.engine.score).toBe(0);
        expect(freshSaved.state.engine.snake).toHaveLength(3);
        expect(freshSaved.state.engine.stepMs).toBe(INITIAL_STEP_MS);
      }
    });

    test('keeps both resume buttons visible with >=44px touch height at 320x640', async ({
      page,
    }) => {
      await page.setViewportSize(NARROW_VIEWPORT);
      await openSnake(page, { food: '0,0' });
      await page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]')
        .click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await page.keyboard.press('KeyP');
      await expect.poll(() => readStatus(page)).toBe('paused');
      await expect.poll(() => readRunKey(page)).not.toBeNull();

      await reloadSnake(page);
      await expectResumePrompt(page);
      await expectNoHorizontalOverflow(page);
      await expectResumeButtonsInViewport(page);
    });

    test('challenge rounds never read, write or delete any run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'snake',
        '{"stale":"challenge-does-not-touch"}',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeChallengePath('snake'));
      await expectResumeGameMounted(page, 'snake');
      await expectNoResumeEntry(page, 'snake');
      await startRoundWithSaveActivity(page, 'snake');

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
        'snake',
        '{"version":1,"gameId":"snake","mode":"normal","savedAt":1,"state":{"broken":',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeNormalDebugPath('snake'));
      await expectResumeGameMounted(page, 'snake');
      await expectNoResumeEntry(page, 'snake');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads.length).toBeGreaterThan(0);
      expect(audit.reads.every((key) => key === RUN_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([RUN_KEY]);
      await stopRunKeyAudit(page);
      expect(await snapshotStorage(page)).toEqual(
        withoutStorageKey(before, RESUME_RUN_KEYS.snake),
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
      const dates = verifyResumeDailyDates('snake');
      const before = await prepareResumeStorage(
        page,
        'snake',
        asDailyRunEnvelope(raw, dates.stored),
      );
      await installRunKeyAudit(page);

      await page.goto(resumeDailyPath('snake', dates.mismatch));
      await expectResumeGameMounted(page, 'snake');
      await expect(page.getByTestId('daily-notice')).toHaveCount(0);
      await expectNoResumeEntry(page, 'snake');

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
