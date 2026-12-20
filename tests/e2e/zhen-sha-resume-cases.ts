import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  openDebugGame,
  readState,
  type ZhenShaDebugApiWithSettlement,
  type ZhenShaDebugStateWithSettlement,
} from './zhen-sha-helpers';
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
  resumeGhostPath,
  resumeNormalDebugPath,
  snapshotPlaygroundStorage,
  startRoundWithSaveActivity,
  stopRunKeyAudit,
  verifyResumeDailyDates,
  withoutStorageKey,
} from './resume-cross-mode';

/**
 * Shared Zhen Sha resume-save cases for the desktop Chromium entry
 * (`zhen-sha.spec.ts`), the Pixel 7 entry (`zhen-sha.mobile.spec.ts`) and the
 * WebKit entry (`zhen-sha.mobile.webkit.spec.ts`).
 *
 * Every assertion lives here so the three projects cannot drift into
 * separately maintained copies. Only the normal (non challenge / ghost /
 * daily) mode uses `playground:v1:zhen-sha.run`: the deterministic debug seam
 * advances fixed ticks and inputs, the page reloads into the opening resume
 * prompt with `run-resume` / `run-discard`, resuming restores the exact step,
 * elapsed time, score, momentum, perfect count and boss state, and continuing
 * from there settles the duel and clears the key. Both the win and the loss
 * paths clear the save so a later entry has no prompt. The 320x640 case pins
 * no horizontal scroll, both buttons fully inside the viewport and a >=44px
 * touch height.
 */

const RUN_KEY = 'playground:v1:zhen-sha.run';
const MIN_TOUCH_HEIGHT = 44;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

interface SavedZhenShaRun {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string;
  readonly state: {
    readonly engine: {
      readonly status: string;
      readonly stepIndex: number;
      readonly momentum: number;
      readonly perfects: number;
      readonly score: number;
    };
    readonly events: readonly { readonly type: string; readonly step: number }[];
  };
}

async function readRunKey(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), RUN_KEY);
}

function parseRun(raw: string): SavedZhenShaRun {
  return JSON.parse(raw) as SavedZhenShaRun;
}

/** Wait until the debug seam is installed after a reload. */
async function waitDebugApi(page: Page): Promise<void> {
  await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __playground?: { gameId?: string } })
            .__playground?.gameId ?? null,
      ),
    )
    .toBe('zhen-sha');
}

async function reloadDebugGame(page: Page): Promise<void> {
  await page.reload();
  await waitDebugApi(page);
}

async function stepGame(page: Page, ticks: number): Promise<void> {
  await page.evaluate((count) => {
    const api = (
      window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }
    ).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(count);
  }, ticks);
}

async function inputAction(
  page: Page,
  action: 'block' | 'charge' | 'strike',
): Promise<void> {
  await page.evaluate((next) => {
    const api = (
      window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }
    ).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.input(next);
  }, action);
}

/** Land the first fixed perfect parry at tick 180 and stop at step 181. */
async function playFirstPerfect(page: Page): Promise<void> {
  await stepGame(page, 180);
  await inputAction(page, 'block');
  await stepGame(page, 1);
}

/** The duel fields a resume must restore exactly. */
function comparableState(state: ZhenShaDebugStateWithSettlement) {
  return {
    step: state.step,
    elapsedMs: state.elapsedMs,
    status: state.status,
    boss: state.boss,
    attack: state.attack,
    charging: state.charging,
    momentum: state.momentum,
    perfects: state.perfects,
    hits: state.hits,
    score: state.score,
    breakTicksLeft: state.breakTicksLeft,
    lastJudgement: state.lastJudgement,
  };
}

async function expectResumePrompt(page: Page): Promise<void> {
  await expect(page.getByTestId('run-resume-prompt')).toBeVisible();
  await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
  await expect(page.getByTestId('run-discard')).toHaveText('重新开始');
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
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

/** Cover the normal resume loop: reload prompt, restore, continue and settle. */
export function defineZhenShaResumeCases(): void {
  test.describe('zhen-sha resume cases', () => {
    test('resumes a normal duel after reload, continues to a win and clears the save', async ({
      page,
    }) => {
      await openDebugGame(page);
      await playFirstPerfect(page);

      const before = await readState(page);
      expect(before.status).toBe('playing');
      expect(before.step).toBe(181);
      expect(before.elapsedMs).toBeCloseTo(181 * (1000 / 120), 6);
      expect(before.perfects).toBe(1);
      expect(before.momentum).toBe(1);
      expect(before.score).toBe(300);
      expect(before.boss).toEqual({ name: '黑煞', phase: 1, guard: 'up' });
      await expect(page.getByTestId('score')).toHaveText('300');
      await expect(page.getByTestId('momentum')).toHaveAttribute('data-filled', '1');

      const savedRaw = await readRunKey(page);
      expect(savedRaw).not.toBeNull();
      if (savedRaw === null) {
        return;
      }
      const saved = parseRun(savedRaw);
      expect(saved.version).toBe(1);
      expect(saved.gameId).toBe('zhen-sha');
      expect(saved.mode).toBe('normal');
      expect(saved.state.engine.status).toBe('playing');
      expect(saved.state.engine.stepIndex).toBe(181);
      expect(saved.state.engine.momentum).toBe(1);
      expect(saved.state.engine.perfects).toBe(1);
      expect(saved.state.engine.score).toBe(300);
      expect(saved.state.events.length).toBeGreaterThan(0);

      await reloadDebugGame(page);
      await expectResumePrompt(page);
      // The prompt blocks every tick and input and keeps the stored duel
      // untouched until the player picks one of its buttons.
      const blocked = await readState(page);
      expect(blocked.step).toBe(0);
      expect(blocked.status).toBe('playing');
      expect(blocked.score).toBe(0);
      expect(blocked.perfects).toBe(0);
      const promptRaw = await readRunKey(page);
      expect(promptRaw).not.toBeNull();
      await stepGame(page, 10);
      await inputAction(page, 'block');
      const stillBlocked = await readState(page);
      expect(stillBlocked.step).toBe(0);
      expect(stillBlocked.perfects).toBe(0);
      expect(await readRunKey(page)).toBe(promptRaw);

      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      const resumed = await readState(page);
      expect(comparableState(resumed)).toEqual(comparableState(before));
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('score')).toHaveText('300');
      await expect(page.getByTestId('perfects')).toHaveText('1');
      await expect(page.getByTestId('momentum')).toHaveAttribute('data-filled', '1');

      // Two more perfect parries, then charge and strike inside the break.
      await stepGame(page, 179);
      await inputAction(page, 'block');
      await stepGame(page, 1);
      const second = await readState(page);
      expect(second.step).toBe(361);
      expect(second.perfects).toBe(2);
      expect(second.momentum).toBe(2);
      expect(second.score).toBe(600);

      await stepGame(page, 179);
      await inputAction(page, 'block');
      await stepGame(page, 1);
      const third = await readState(page);
      expect(third.step).toBe(541);
      expect(third.perfects).toBe(3);
      expect(third.momentum).toBe(3);
      expect(third.score).toBe(900);
      expect(third.boss.guard).toBe('broken');

      await inputAction(page, 'charge');
      await stepGame(page, 1);
      await inputAction(page, 'strike');
      await stepGame(page, 1);
      const won = await readState(page);
      expect(won.status).toBe('won');
      expect(won.perfects).toBe(3);
      expect(won.score).toBe(1900);
      expect(won.settlement).not.toBeNull();
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
      await expect(page.getByTestId('settlement-perfects')).toHaveText('3');
      await expect.poll(() => readRunKey(page)).toBeNull();

      await reloadDebugGame(page);
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect(page.getByTestId('overlay')).toBeHidden();
      const fresh = await readState(page);
      expect(fresh.step).toBe(0);
      expect(fresh.status).toBe('playing');
      expect(fresh.score).toBe(0);
      expect(fresh.perfects).toBe(0);
      expect(await readRunKey(page)).toBeNull();
    });

    test('resumes a normal duel after reload and clears the save on a loss', async ({
      page,
    }) => {
      await openDebugGame(page);
      await stepGame(page, 100);
      const before = await readState(page);
      expect(before.step).toBe(100);
      expect(before.status).toBe('playing');
      expect(before.attack).not.toBeNull();
      await expect.poll(() => readRunKey(page)).not.toBeNull();

      await reloadDebugGame(page);
      await expectResumePrompt(page);
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      const resumed = await readState(page);
      expect(comparableState(resumed)).toEqual(comparableState(before));

      // Leaving the next attacks unblocked loses the duel and clears the key.
      await stepGame(page, 600);
      const lost = await readState(page);
      expect(lost.status).toBe('lost');
      expect(lost.hits).toBe(3);
      expect(lost.perfects).toBe(0);
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('被黑煞击倒');
      await expect.poll(() => readRunKey(page)).toBeNull();

      await reloadDebugGame(page);
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect(page.getByTestId('overlay')).toBeHidden();
      const fresh = await readState(page);
      expect(fresh.step).toBe(0);
      expect(fresh.status).toBe('playing');
      expect(fresh.hits).toBe(0);
      expect(await readRunKey(page)).toBeNull();
    });

    test('run-discard clears the saved duel and starts a fresh run', async ({
      page,
    }) => {
      await openDebugGame(page);
      await playFirstPerfect(page);

      await reloadDebugGame(page);
      await expectResumePrompt(page);
      expect(await readRunKey(page)).not.toBeNull();

      await page.getByTestId('run-discard').click();
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect.poll(() => readRunKey(page)).toBeNull();
      const fresh = await readState(page);
      expect(fresh.step).toBe(0);
      expect(fresh.status).toBe('playing');
      expect(fresh.score).toBe(0);
      expect(fresh.momentum).toBe(0);
      expect(fresh.perfects).toBe(0);
      await expect(page.getByTestId('overlay')).toBeHidden();

      // Ticking the fresh duel writes a new snapshot without the old progress.
      await stepGame(page, 20);
      expect((await readState(page)).step).toBe(20);
      const freshRaw = await readRunKey(page);
      expect(freshRaw).not.toBeNull();
      if (freshRaw !== null) {
        const saved = parseRun(freshRaw);
        expect(saved.mode).toBe('normal');
        expect(saved.state.engine.status).toBe('playing');
        expect(saved.state.engine.stepIndex).toBe(20);
        expect(saved.state.engine.momentum).toBe(0);
        expect(saved.state.engine.perfects).toBe(0);
        expect(saved.state.engine.score).toBe(0);
      }
    });

    test('keeps both resume buttons visible with >=44px touch height at 320x640', async ({
      page,
    }) => {
      await page.setViewportSize(NARROW_VIEWPORT);
      await openDebugGame(page);
      await stepGame(page, 20);
      await expect.poll(() => readRunKey(page)).not.toBeNull();

      await reloadDebugGame(page);
      await expectResumePrompt(page);
      await expectNoHorizontalOverflow(page);
      await expectResumeButtonsInViewport(page);
    });

    test('challenge rounds never read, write or delete any run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'zhen-sha',
        '{"stale":"challenge-does-not-touch"}',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeChallengePath('zhen-sha'));
      await expectResumeGameMounted(page, 'zhen-sha');
      await expectNoResumeEntry(page, 'zhen-sha');
      await startRoundWithSaveActivity(page, 'zhen-sha');

      const audit = await readRunKeyAudit(page);
      expect(audit).toEqual({ reads: [], writes: [], removes: [] });
      await stopRunKeyAudit(page);
      expect(await snapshotPlaygroundStorage(page)).toEqual(before);
    });

    test('ghost replays never read, write or delete any run key', async ({
      page,
    }) => {
      const before = await prepareResumeStorage(
        page,
        'zhen-sha',
        '{"stale":"ghost-does-not-touch"}',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeGhostPath());
      await expectResumeGameMounted(page, 'zhen-sha');
      await expectNoResumeEntry(page, 'zhen-sha');
      await startRoundWithSaveActivity(page, 'zhen-sha');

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
        'zhen-sha',
        '{"version":1,"gameId":"zhen-sha","mode":"normal","savedAt":1,"state":{"broken":',
      );
      await installRunKeyAudit(page);

      await page.goto(resumeNormalDebugPath('zhen-sha'));
      await expectResumeGameMounted(page, 'zhen-sha');
      await expectNoResumeEntry(page, 'zhen-sha');

      const audit = await readRunKeyAudit(page);
      expect(audit.reads.length).toBeGreaterThan(0);
      expect(audit.reads.every((key) => key === RUN_KEY)).toBe(true);
      expect(audit.writes).toEqual([]);
      expect(audit.removes).toEqual([RUN_KEY]);
      await stopRunKeyAudit(page);
      expect(await snapshotPlaygroundStorage(page)).toEqual(
        withoutStorageKey(before, RESUME_RUN_KEYS['zhen-sha']),
      );
    });

    test('a mismatched daily link neither resumes nor rewrites the stored run key', async ({
      page,
    }) => {
      await openDebugGame(page);
      await playFirstPerfect(page);
      const raw = await readRunKey(page);
      expect(raw).not.toBeNull();
      if (raw === null) {
        return;
      }
      const dates = verifyResumeDailyDates('zhen-sha');
      const before = await prepareResumeStorage(
        page,
        'zhen-sha',
        asDailyRunEnvelope(raw, dates.stored),
      );
      await installRunKeyAudit(page);

      await page.goto(resumeDailyPath('zhen-sha', dates.mismatch));
      await expectResumeGameMounted(page, 'zhen-sha');
      await expect(page.getByTestId('daily-notice')).toHaveCount(0);
      await expectNoResumeEntry(page, 'zhen-sha');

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
