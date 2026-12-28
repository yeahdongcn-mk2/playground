import type { Page } from '@playwright/test';
import { dailyPlanFor } from '../../src/share/daily';
import {
  challengeHref,
  encodeChallengeLink,
} from '../../src/share/challenge-link';
import {
  GHOST_RUN_VERSION,
  type GhostRun,
} from '../../src/share/ghost-contract';
import { encodeGhostLink, ghostHref } from '../../src/share/ghost-link';
import { expect } from './fixtures';

/**
 * Shared helpers for the cross-mode resume-save assertions run by the six
 * game resume-case modules on the desktop Chromium, Pixel 7 and mobile-webkit
 * projects.
 *
 * The helpers seed the whole `playground:v1:` namespace, audit every
 * localStorage read / write / remove on the six `.run` keys, and compare the
 * storage snapshot byte for byte. The game-specific modules only drive their
 * own debug seam and wire the shared assertions.
 */

export const RESUME_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

export type ResumeGameId = (typeof RESUME_GAME_IDS)[number];

export const RESUME_RUN_KEYS: Record<ResumeGameId, string> = {
  snake: 'playground:v1:snake.run',
  tetris: 'playground:v1:tetris.run',
  '2048': 'playground:v1:2048.run',
  breakout: 'playground:v1:breakout.run',
  minesweeper: 'playground:v1:minesweeper.run',
  'zhen-sha': 'playground:v1:zhen-sha.run',
};

const GAME_TEST_IDS: Record<ResumeGameId, string> = {
  snake: 'snake-game',
  tetris: 'tetris-game',
  '2048': '2048-game',
  breakout: 'breakout-game',
  minesweeper: 'minesweeper-game',
  'zhen-sha': 'zhen-sha-game',
};

const GAME_TITLES: Record<ResumeGameId, string> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

/**
 * Fixed shell clock for the seeded storage scenario.
 *
 * Opening a game records `<gameId>.lastPlayed` through the app shell. Freezing
 * `Date.now()` and seeding the same timestamp lets the assertion compare every
 * other `playground:v1:` key byte for byte without excusing the legitimate
 * play-history write.
 */
export const RESUME_FIXED_NOW_MS = Date.parse('2026-12-21T12:00:00.000Z');

/**
 * Two valid daily dates per game whose stored day and opened day differ.
 *
 * Both dates rotate to the same game (six days apart) and are not the fixed
 * shell "today" above, so the second link is a valid daily route suffering
 * only from the stored envelope's date mismatch.
 */
export const RESUME_DAILY_DATES: Record<
  ResumeGameId,
  { readonly stored: string; readonly mismatch: string }
> = {
  snake: { stored: '2026-12-03', mismatch: '2026-11-27' },
  tetris: { stored: '2026-12-04', mismatch: '2026-11-28' },
  '2048': { stored: '2026-12-05', mismatch: '2026-11-29' },
  breakout: { stored: '2026-12-06', mismatch: '2026-11-30' },
  minesweeper: { stored: '2026-12-07', mismatch: '2026-12-01' },
  'zhen-sha': { stored: '2026-12-08', mismatch: '2026-12-02' },
};

const GHOST_FIXTURE: GhostRun = {
  version: GHOST_RUN_VERSION,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'block', tick: 360 },
    { action: 'block', tick: 540 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 3 },
};

export interface RunKeyAuditSnapshot {
  readonly reads: readonly string[];
  readonly writes: readonly string[];
  readonly removes: readonly string[];
}

/** Full hash path of a normal debug game round. */
export function resumeNormalDebugPath(gameId: ResumeGameId): string {
  return `/#/games/${gameId}?debug=1`;
}

/** Full hash path of a valid challenge link for one game. */
export function resumeChallengePath(gameId: ResumeGameId): string {
  const code = encodeChallengeLink({
    gameId,
    seed: 20261221,
    config: { difficulty: 'normal' },
    card: {
      gameId,
      gameTitle: GAME_TITLES[gameId],
      result: 'lost',
      primaryNumber: 0,
      secondaryNumbers: [0, 0],
      timeLabel: '2026-12-06 12:00',
      accent: '#8ab4f8',
    },
  });
  return `/${challengeHref(gameId, code)}&debug=1`;
}

/** Full hash path of a valid Zhen Sha ghost replay. */
export function resumeGhostPath(): string {
  return `/${ghostHref(encodeGhostLink(GHOST_FIXTURE))}&debug=1`;
}

/** Full hash path of a valid daily route for this game on `date`. */
export function resumeDailyPath(gameId: ResumeGameId, date: string): string {
  return `/#/games/${gameId}?daily=${date}&debug=1`;
}

/** Fail fast when one of the fixed daily dates does not rotate to the game. */
export function verifyResumeDailyDates(
  gameId: ResumeGameId,
): { readonly stored: string; readonly mismatch: string } {
  const dates = RESUME_DAILY_DATES[gameId];
  for (const date of [dates.stored, dates.mismatch]) {
    const plan = dailyPlanFor(date, gameId);
    if (!plan.ok || plan.gameId !== gameId) {
      throw new Error(`daily date ${date} does not open ${gameId}`);
    }
  }
  if (dates.stored === dates.mismatch) {
    throw new Error('stored and mismatched daily dates must differ');
  }
  return dates;
}

/** Turn a valid normal run snapshot into a valid daily envelope for one day. */
export function asDailyRunEnvelope(raw: string, daily: string): string {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  parsed.mode = 'daily';
  parsed.daily = daily;
  return JSON.stringify(parsed);
}

/** Snapshot every `playground:v1:` key currently stored in the page. */
export async function snapshotPlaygroundStorage(
  page: Page,
): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const entries: Record<string, string> = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key === null || !key.startsWith('playground:v1:')) {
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

/**
 * Wait until `page` observes exactly `expected` in the shared
 * `playground:v1:` namespace.
 *
 * `localStorage` is shared across tabs, but a second tab's renderer applies
 * writes made by another tab asynchronously: its snapshot can briefly expose
 * only part of a multi-key write. Polling the reader until its complete
 * snapshot equals the writer's keeps a later comparison from mistaking that
 * late propagation for the idle tab rewriting storage.
 */
export async function waitForPlaygroundStorageSnapshot(
  page: Page,
  expected: Record<string, string>,
): Promise<void> {
  await expect
    .poll(() => snapshotPlaygroundStorage(page), {
      timeout: 10_000,
      message:
        'the other tab should observe the complete playground:v1: storage snapshot',
    })
    .toEqual(expected);
}

async function writePlaygroundStorage(
  page: Page,
  entries: Record<string, string>,
): Promise<void> {
  await page.evaluate((nextEntries) => {
    const existing: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null && key.startsWith('playground:v1:')) {
        existing.push(key);
      }
    }
    for (const key of existing) {
      localStorage.removeItem(key);
    }
    for (const [key, value] of Object.entries(nextEntries)) {
      localStorage.setItem(key, value);
    }
  }, entries);
}

/**
 * Go to the lobby, freeze the shell clock, replace the `playground:v1:`
 * namespace with a deterministic seed set, and return the resulting snapshot.
 *
 * The seed set includes all six `.run` keys, all six `.lastPlayed` timestamps,
 * other game preferences / best scores and representative report / daily /
 * ghost / achievement / settings keys. `targetRunRaw` replaces this game's
 * `.run` value.
 */
export async function prepareResumeStorage(
  page: Page,
  gameId: ResumeGameId,
  targetRunRaw: string,
): Promise<Record<string, string>> {
  await page.goto('/#/');
  await expect(page.getByTestId('game-card-snake')).toBeVisible();
  await page.evaluate((fixedNow) => {
    Date.now = () => fixedNow;
  }, RESUME_FIXED_NOW_MS);

  const entries: Record<string, string> = {
    'playground:v1:report.history': '{"version":1,"entries":[]}',
    'playground:v1:daily.history': '{"version":1,"days":{}}',
    'playground:v1:ghost.history': '{"version":1,"entries":[]}',
    'playground:v1:achievement.progress':
      '{"version":1,"plays":{},"dailyDays":0}',
    'playground:v1:settings.sound': 'off',
    'playground:v1:snake.difficulty': 'easy',
    'playground:v1:tetris.difficulty': 'hard',
    'playground:v1:2048.difficulty': 'easy',
    'playground:v1:breakout.difficulty': 'hard',
    'playground:v1:snake.best.normal': '17',
    'playground:v1:tetris.best.normal': '23',
    'playground:v1:2048.best.normal': '31',
    'playground:v1:breakout.best.normal': '41',
  };
  for (const id of RESUME_GAME_IDS) {
    entries[RESUME_RUN_KEYS[id]] = `{"sentinel":"${id}"}`;
    entries[`playground:v1:${id}.lastPlayed`] = String(RESUME_FIXED_NOW_MS);
  }
  entries[RESUME_RUN_KEYS[gameId]] = targetRunRaw;

  await writePlaygroundStorage(page, entries);
  return snapshotPlaygroundStorage(page);
}

/** Start auditing every read / write / remove of a `.run` key. */
export async function installRunKeyAudit(page: Page): Promise<void> {
  await page.evaluate((runKeys) => {
    const audit = {
      reads: [] as string[],
      writes: [] as string[],
      removes: [] as string[],
    };
    const scope = window as unknown as {
      __resumeRunAudit?: typeof audit;
      __resumeRunAuditRestore?: () => void;
    };
    interface StorageRecord {
      getItem(this: Storage, key: string): string | null;
      setItem(this: Storage, key: string, value: string): void;
      removeItem(this: Storage, key: string): void;
    }
    const proto = Storage.prototype as unknown as StorageRecord;
    const originalGet = proto.getItem;
    const originalSet = proto.setItem;
    const originalRemove = proto.removeItem;
    const isRunKey = (key: unknown): key is string =>
      typeof key === 'string' && runKeys.includes(key);
    proto.getItem = function (this: Storage, key: string): string | null {
      if (isRunKey(key)) {
        audit.reads.push(key);
      }
      return originalGet.call(this, key);
    };
    proto.setItem = function (this: Storage, key: string, value: string): void {
      if (isRunKey(key)) {
        audit.writes.push(key);
      }
      originalSet.call(this, key, value);
    };
    proto.removeItem = function (this: Storage, key: string): void {
      if (isRunKey(key)) {
        audit.removes.push(key);
      }
      originalRemove.call(this, key);
    };
    scope.__resumeRunAudit = audit;
    scope.__resumeRunAuditRestore = () => {
      proto.getItem = originalGet;
      proto.setItem = originalSet;
      proto.removeItem = originalRemove;
    };
  }, Object.values(RESUME_RUN_KEYS));
}

/** Read the audit log without adding a storage read of its own. */
export async function readRunKeyAudit(
  page: Page,
): Promise<RunKeyAuditSnapshot> {
  return page.evaluate(() => {
    const scope = window as unknown as {
      __resumeRunAudit?: {
        reads: string[];
        writes: string[];
        removes: string[];
      };
    };
    const audit = scope.__resumeRunAudit;
    return {
      reads: audit === undefined ? [] : [...audit.reads],
      writes: audit === undefined ? [] : [...audit.writes],
      removes: audit === undefined ? [] : [...audit.removes],
    };
  });
}

/** Restore the localStorage methods patched by {@link installRunKeyAudit}. */
export async function stopRunKeyAudit(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = window as unknown as {
      __resumeRunAuditRestore?: () => void;
    };
    scope.__resumeRunAuditRestore?.();
  });
}

/** Wait until the debug seam of the mounted game is installed. */
export async function expectResumeGameMounted(
  page: Page,
  gameId: ResumeGameId,
): Promise<void> {
  await expect(page.getByTestId(GAME_TEST_IDS[gameId])).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __playground?: { gameId?: string } })
            .__playground?.gameId ?? null,
      ),
    )
    .toBe(gameId);
  await expect(page.getByTestId(GAME_TEST_IDS[gameId])).not.toHaveAttribute(
    'data-status',
    'loading',
  );
}

/** Assert that no resume prompt or resume action is offered. */
export async function expectNoResumeEntry(
  page: Page,
  gameId: ResumeGameId,
): Promise<void> {
  await expect(page.getByTestId('run-resume')).toHaveCount(0);
  await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
  if (gameId === '2048' || gameId === 'breakout') {
    await expect(page.getByTestId('run-discard')).toBeHidden();
  } else {
    await expect(page.getByTestId('run-discard')).toHaveCount(0);
  }
}

async function waitForFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
}

/**
 * Start a challenge / ghost round and make one state change that would write
 * a resume snapshot in normal mode, so the audit covers the whole mount and
 * play-save lifecycle rather than only the opening screen.
 */
export async function startRoundWithSaveActivity(
  page: Page,
  gameId: ResumeGameId,
): Promise<void> {
  switch (gameId) {
    case 'snake': {
      const primary = page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]');
      await expect(primary).toBeEnabled();
      await primary.click();
      await expect(page.getByTestId('snake-game')).toHaveAttribute(
        'data-status',
        'running',
      );
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('snake-game')).toHaveAttribute(
        'data-status',
        'paused',
      );
      return;
    }
    case 'tetris': {
      const primary = page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]');
      await expect(primary).toBeEnabled();
      await primary.click();
      await expect(page.getByTestId('tetris-game')).toHaveAttribute(
        'data-status',
        'running',
      );
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('tetris-game')).toHaveAttribute(
        'data-status',
        'paused',
      );
      return;
    }
    case '2048': {
      const primary = page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]');
      await expect(primary).toBeEnabled();
      await primary.click();
      await expect(page.getByTestId('2048-game')).toHaveAttribute(
        'data-status',
        'playing',
      );
      await page.keyboard.press('ArrowLeft');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await waitForFrame(page);
      return;
    }
    case 'breakout': {
      const primary = page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]');
      await expect(primary).toBeEnabled();
      await primary.click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await waitForFrame(page);
      return;
    }
    case 'minesweeper': {
      await page.getByTestId('cell-8-8').click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await waitForFrame(page);
      return;
    }
    case 'zhen-sha': {
      await page.evaluate(() => {
        const api = (
          window as unknown as {
            __playground?: {
              gameId?: string;
              step?: (ticks: number) => void;
              input?: (action: 'block' | 'charge' | 'strike') => void;
            };
          }
        ).__playground;
        if (api?.gameId !== 'zhen-sha') {
          throw new Error('Playwright zhen-sha debug API is not available');
        }
        api.step?.(180);
        api.input?.('block');
        api.step?.(1);
      });
      await waitForFrame(page);
      return;
    }
  }
}

/** Compare two storage snapshots, allowing only `removedKey` to disappear. */
export function withoutStorageKey(
  storage: Record<string, string>,
  removedKey: string,
): Record<string, string> {
  const expected = { ...storage };
  delete expected[removedKey];
  return expected;
}
