import type { Frame, Locator, Page } from '@playwright/test';
import { difficultyConfigFor } from '../../src/games/2048/difficulty';
import {
  createSeededRng as create2048Rng,
  Game2048Engine,
  parseGame2048RunState,
} from '../../src/games/2048/engine';
import { applyBreakoutDifficulty } from '../../src/games/breakout/difficulty';
import {
  BreakoutEngine,
  createSeededRng as createBreakoutRng,
  DEFAULT_BREAKOUT_CONFIG,
  validateBreakoutEngineSnapshot,
} from '../../src/games/breakout/engine';
import { createSeededRng as createMinesweeperRng, MinesweeperEngine } from '../../src/games/minesweeper/engine';
import { snakeConfigForDifficulty } from '../../src/games/snake/difficulty';
import { createSeededRng as createSnakeRng, SnakeEngine } from '../../src/games/snake/engine';
import { parseSnakeRunState } from '../../src/games/snake/run-state';
import { tetrisConfigForDifficulty } from '../../src/games/tetris/difficulty';
import { createSeededRng as createTetrisRng, TetrisEngine } from '../../src/games/tetris/engine';
import { parseTetrisRunState } from '../../src/games/tetris/run-state';
import { parseZhenShaSavedState, ZhenShaEngine } from '../../src/games/zhen-sha/engine';
import { TUTORIAL_DONE, TUTORIAL_STORAGE_KEY } from '../../src/games/zhen-sha/tutorial';
import { GHOST_RUN_VERSION, validateGhostRun } from '../../src/share/ghost-contract';
import { formatDailyDateKey } from '../../src/share/daily';
import { expect, test } from './fixtures';
import { open2048 } from './2048-helpers';
import { openBreakout } from './breakout-helpers';
import { expectDifficultySelector } from './difficulty-e2e';
import { openMinesweeper } from './minesweeper-helpers';
import {
  expectNoNetworkCalls,
  installNetworkProbe,
  verifyNetworkProbe,
} from './network-probe';
import { expectNoResumeEntry } from './resume-cross-mode';
import { openSnake } from './snake-helpers';
import { openTetris } from './tetris-helpers';

/**
 * Closed loop for clearing all local app data from `#/settings`, shared by the
 * desktop Chromium, Pixel 7 and mobile-webkit projects.
 *
 * Every assertion lives in this module:
 *
 * - before the first navigation, every known `playground:v1:` key is seeded
 *   with a valid value (six games' best scores, difficulty, resumable runs,
 *   records, daily check-in, achievements, ghosts, settings and play history)
 *   next to two unrelated non-prefix keys that must stay byte-identical;
 * - opening the clear confirmation and cancelling, pressing Escape or simply
 *   not confirming leaves every key, value and Cache Storage entry untouched;
 * - once the service worker is ready, a marker Cache Storage cache with known
 *   content is seeded and its name in `caches.keys()` and its contents must
 *   stay unchanged across cancel / Escape, confirmation and the reload;
 * - confirming clears every `playground:v1:` key, keeps the non-prefix keys,
 *   announces the removed count, leaves the confirm button disabled, makes no
 *   fetch / XHR / WebSocket request, logs no console error and neither reloads
 *   nor navigates the document;
 * - a reload still contains no app keys; the lobby shows empty daily / records
 *   / achievements / ghost / resume entries, the six games open without the old
 *   resume or best score and at default difficulty, and settings return to
 *   volume 100 / sound on / motion system / text scale 标准 with a 16px root
 *   and a working header sound toggle;
 * - at 320x640 (default normal text scale; the seeded xlarge tier's header
 *   overflow is tracked by #2398) and 1440x1000 the page has no horizontal
 *   scroll and the actionable buttons meet the 44px touch target; the
 *   confirmation region is keyboard-operable with a visible focus ring.
 *
 * `clear-local-data.spec.ts` (desktop Chromium),
 * `clear-local-data.mobile.spec.ts` (Chromium phone) and
 * `clear-local-data.mobile.webkit.spec.ts` (WebKit phone) only wire
 * `defineClearLocalDataCases()` in; every assertion stays in this module so the
 * three projects cannot drift into separately maintained copies.
 */

const APP_PREFIX = 'playground:v1:';
const SEED_MARKER_KEY = '__clear_local_data_seeded__';
const RUN_SAVE_VERSION = 1;
const SEEDED_AT = Date.parse('2026-12-08T11:00:00.000Z');
const SEED = 7;
const MARKER_CACHE_NAME = 'clear-local-data-e2e-marker-v1';
const MARKER_CACHE_URL = '/__clear_local_data_marker__';
const MARKER_CACHE_BODY = 'clear-local-data-marker-v1';
const SERVICE_WORKER_TIMEOUT_MS = 20_000;

const NARROW_VIEWPORT = { width: 320, height: 640 } as const;
const DESKTOP_VIEWPORT = { width: 1440, height: 1000 } as const;
const MIN_TOUCH_TARGET = 44;
const SCROLL_SLACK_PX = 1;

const GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

const NON_PREFIX_KEYS: Readonly<Record<string, string>> = {
  'other-app:keep': '{"owner":"another-app","keep":true}',
  'playground:v10:keep': '{"version":10,"keep":"future"}',
};

const SEEDED_CARD = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 42,
  secondaryNumbers: [12.5, 3],
  timeLabel: '2026-12-08 11:00',
  accent: '#22d3ee',
} as const;

function defineRunSave(gameId: string, state: unknown): string {
  return JSON.stringify({
    version: RUN_SAVE_VERSION,
    gameId,
    mode: 'normal',
    savedAt: SEEDED_AT,
    state,
  });
}

function seededSnakeRun(): string {
  const engine = new SnakeEngine({
    ...snakeConfigForDifficulty('normal'),
    rng: createSnakeRng(SEED),
  });
  engine.start();
  engine.step();
  const state = {
    difficulty: 'normal',
    roundSeed: SEED,
    engine: engine.snapshot(),
    timing: { accumulator: 0 },
  };
  if (parseSnakeRunState(state) === null) {
    throw new Error('the seeded snake run must be resumable');
  }
  return defineRunSave('snake', state);
}

function seededTetrisRun(): string {
  const engine = new TetrisEngine({
    ...tetrisConfigForDifficulty('normal'),
    rng: createTetrisRng(SEED),
  });
  engine.start();
  const state = {
    difficulty: 'normal',
    roundSeed: SEED,
    engine: engine.snapshot(),
    timing: { gravityClock: 0, softDropClock: 0 },
  };
  if (parseTetrisRunState(state) === null) {
    throw new Error('the seeded tetris run must be resumable');
  }
  return defineRunSave('tetris', state);
}

function seeded2048Run(): string {
  const engine = new Game2048Engine({
    ...difficultyConfigFor('normal'),
    rng: create2048Rng(SEED),
  });
  const state = {
    version: 1,
    difficulty: 'normal',
    seed: SEED,
    engine: engine.snapshotRunState(),
  };
  const parsed = parseGame2048RunState(state.engine);
  const config = difficultyConfigFor('normal');
  if (
    parsed === null ||
    parsed.status !== 'playing' ||
    parsed.fourChance !== config.fourChance ||
    parsed.initialTiles !== config.initialTiles
  ) {
    throw new Error('the seeded 2048 run must be resumable');
  }
  return defineRunSave('2048', state);
}

function seededBreakoutRun(): string {
  const engine = new BreakoutEngine({
    ...applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'normal'),
    rng: createBreakoutRng(SEED),
  });
  const state = {
    version: 1,
    difficulty: 'normal',
    seed: SEED,
    engine: engine.snapshot(),
  };
  const snapshot = validateBreakoutEngineSnapshot(state.engine);
  if (
    snapshot === null ||
    (snapshot.status !== 'ready' && snapshot.status !== 'running')
  ) {
    throw new Error('the seeded breakout run must be resumable');
  }
  return defineRunSave('breakout', state);
}

function seededMinesweeperRun(): string {
  const engine = new MinesweeperEngine({ rng: createMinesweeperRng(SEED) });
  engine.reveal(0, 0);
  const state = {
    seed: SEED,
    engine: engine.exportState(),
  };
  return defineRunSave('minesweeper', state);
}

/**
 * The seeded `zhen-sha.run` state is a real playing engine export, guarded by
 * the same saved-state parser the view uses before accepting a resume.
 */
function seededZhenShaRunSave(): string {
  const engine = new ZhenShaEngine();
  const state = { engine: engine.exportState(), events: [] };
  const parsed = parseZhenShaSavedState(state.engine);
  if (parsed === null || parsed.status !== 'playing') {
    throw new Error('the seeded zhen-sha run must be resumable');
  }
  return defineRunSave('zhen-sha', state);
}

/** The local date key the seeded daily record claims under the fixed clock. */
function seededDailyDateKey(): string {
  const key = formatDailyDateKey(new Date(SEEDED_AT));
  if (typeof key !== 'string') {
    throw new Error('the seeded instant must format as a daily date key');
  }
  return key;
}

function seededGhostRun(): unknown {
  const validation = validateGhostRun({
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
  });
  if (!validation.ok) {
    throw new Error(`the seeded ghost run must be valid: ${validation.message}`);
  }
  return validation.run;
}

const SEEDED_APP_KEYS: Readonly<Record<string, string>> = {
  [`${APP_PREFIX}snake.best.easy`]: '11',
  [`${APP_PREFIX}snake.best.normal`]: '12',
  [`${APP_PREFIX}snake.best.hard`]: '13',
  [`${APP_PREFIX}snake.highscore`]: '14',
  [`${APP_PREFIX}snake.difficulty`]: 'hard',
  [`${APP_PREFIX}snake.run`]: seededSnakeRun(),
  [`${APP_PREFIX}snake.lastPlayed`]: String(SEEDED_AT - 60_000),
  [`${APP_PREFIX}tetris.best.easy`]: '21',
  [`${APP_PREFIX}tetris.best.normal`]: '22',
  [`${APP_PREFIX}tetris.best.hard`]: '23',
  [`${APP_PREFIX}tetris.difficulty`]: 'hard',
  [`${APP_PREFIX}tetris.run`]: seededTetrisRun(),
  [`${APP_PREFIX}tetris.lastPlayed`]: String(SEEDED_AT - 120_000),
  [`${APP_PREFIX}2048.best.easy`]: '31',
  [`${APP_PREFIX}2048.best.normal`]: '32',
  [`${APP_PREFIX}2048.best.hard`]: '33',
  [`${APP_PREFIX}2048.best`]: '34',
  [`${APP_PREFIX}2048.difficulty`]: 'hard',
  [`${APP_PREFIX}2048.run`]: seeded2048Run(),
  [`${APP_PREFIX}2048.lastPlayed`]: String(SEEDED_AT - 180_000),
  [`${APP_PREFIX}breakout.best.easy`]: '41',
  [`${APP_PREFIX}breakout.best.normal`]: '42',
  [`${APP_PREFIX}breakout.best.hard`]: '43',
  [`${APP_PREFIX}breakout.difficulty`]: 'hard',
  [`${APP_PREFIX}breakout.run`]: seededBreakoutRun(),
  [`${APP_PREFIX}breakout.lastPlayed`]: String(SEEDED_AT - 240_000),
  [`${APP_PREFIX}minesweeper.scores`]: JSON.stringify({
    version: 1,
    records: { beginner: 4_321, intermediate: 54_321, expert: 654_321 },
  }),
  [`${APP_PREFIX}minesweeper.run`]: seededMinesweeperRun(),
  [`${APP_PREFIX}minesweeper.lastPlayed`]: String(SEEDED_AT - 300_000),
  [`${APP_PREFIX}${TUTORIAL_STORAGE_KEY}`]: TUTORIAL_DONE,
  [`${APP_PREFIX}zhen-sha.run`]: seededZhenShaRunSave(),
  [`${APP_PREFIX}zhen-sha.lastPlayed`]: String(SEEDED_AT - 360_000),
  [`${APP_PREFIX}settings.sound`]: 'off',
  [`${APP_PREFIX}settings.volume`]: '35',
  [`${APP_PREFIX}settings.motion`]: 'reduce',
  [`${APP_PREFIX}settings.textScale`]: 'xlarge',
  [`${APP_PREFIX}report.history`]: JSON.stringify({
    version: 1,
    entries: [{ at: SEEDED_AT - 420_000, card: SEEDED_CARD }],
  }),
  [`${APP_PREFIX}daily.history`]: JSON.stringify({
    version: 1,
    entries: [
      { date: seededDailyDateKey(), game: 'snake', card: SEEDED_CARD },
    ],
  }),
  [`${APP_PREFIX}achievement.progress`]: JSON.stringify({
    version: 1,
    plays: {
      snake: 2,
      tetris: 2,
      '2048': 2,
      breakout: 2,
      minesweeper: 2,
      'zhen-sha': 2,
    },
    dailyDays: 1,
  }),
  [`${APP_PREFIX}ghost.history`]: JSON.stringify({
    version: 1,
    entries: [{ game: 'zhen-sha', at: SEEDED_AT - 480_000, run: seededGhostRun() }],
  }),
};

const SEEDED_KEY_COUNT = Object.keys(SEEDED_APP_KEYS).length;

/** Pin the browser clock so today's daily key matches the seeded record. */
async function installFixedClock(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(SEEDED_AT));
}

/** Install the deterministic key set once, before the first navigation. */
async function seedStorage(
  page: Page,
  overrides: Readonly<Record<string, string>> = {},
): Promise<void> {
  await page.addInitScript(
    ({ markerKey, entries }) => {
      if (sessionStorage.getItem(markerKey) === '1') {
        return;
      }
      for (const [key, value] of Object.entries(entries)) {
        localStorage.setItem(key, value);
      }
      sessionStorage.setItem(markerKey, '1');
    },
    {
      markerKey: SEED_MARKER_KEY,
      entries: { ...SEEDED_APP_KEYS, ...NON_PREFIX_KEYS, ...overrides },
    },
  );
}

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

async function readStorage(page: Page): Promise<Record<string, string>> {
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

async function expectStorageEquals(
  page: Page,
  expected: Readonly<Record<string, string>>,
  label: string,
): Promise<void> {
  const actual = await readStorage(page);
  expect(
    Object.keys(actual).sort(),
    `${label}: local storage keys`,
  ).toEqual(Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) {
    expect(actual[key], `${label}: ${key}`).toBe(value);
  }
}

interface CacheSnapshot {
  readonly names: readonly string[];
  readonly markerEntries: readonly {
    readonly url: string;
    readonly body: string | null;
  }[];
}

/**
 * Wait for the page's active service worker.
 *
 * `navigator.serviceWorker.ready` never rejects on its own, so racing it with a
 * timer turns a silent registration failure into a readable error instead of a
 * test timeout.
 */
async function waitForServiceWorkerReady(page: Page): Promise<void> {
  await page.evaluate(async (timeoutMs) => {
    if (!('serviceWorker' in navigator)) {
      throw new Error('navigator.serviceWorker is unavailable in the preview build');
    }
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        window.setTimeout(
          () =>
            reject(
              new Error(`service worker was not ready within ${timeoutMs} ms`),
            ),
          timeoutMs,
        );
      }),
    ]);
  }, SERVICE_WORKER_TIMEOUT_MS);
}

/**
 * Seed one marker Cache Storage cache with known content. Its name deliberately
 * avoids the `playground-arcade-` prefix so the service worker's own stale-cache
 * cleanup can never be mistaken for the clear-local-data implementation.
 */
async function seedMarkerCache(page: Page): Promise<void> {
  await page.evaluate(
    async ({ cacheName, url, body }) => {
      const cache = await caches.open(cacheName);
      await cache.put(
        new Request(url),
        new Response(body, {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
      );
    },
    {
      cacheName: MARKER_CACHE_NAME,
      url: MARKER_CACHE_URL,
      body: MARKER_CACHE_BODY,
    },
  );
}

async function readCacheSnapshot(page: Page): Promise<CacheSnapshot> {
  return page.evaluate(async (cacheName) => {
    const names = (await caches.keys()).slice().sort();
    if (!(await caches.has(cacheName))) {
      return { names, markerEntries: [] };
    }
    const cache = await caches.open(cacheName);
    const requests = await cache.keys();
    const markerEntries: { url: string; body: string | null }[] = [];
    for (const request of requests) {
      const response = await cache.match(request);
      markerEntries.push({
        url: new URL(request.url).pathname,
        body: response === undefined ? null : await response.text(),
      });
    }
    markerEntries.sort((left, right) => left.url.localeCompare(right.url));
    return { names, markerEntries };
  }, MARKER_CACHE_NAME);
}

async function expectCacheSnapshotEquals(
  page: Page,
  expected: CacheSnapshot,
  label: string,
): Promise<void> {
  const actual = await readCacheSnapshot(page);
  expect(actual.names, `${label}: Cache Storage keys`).toEqual(expected.names);
  expect(
    actual.markerEntries,
    `${label}: marker cache contents`,
  ).toEqual(expected.markerEntries);
}

/** Wait for the service worker, seed the marker cache, and snapshot both. */
async function prepareMarkerCache(page: Page): Promise<CacheSnapshot> {
  await waitForServiceWorkerReady(page);
  await seedMarkerCache(page);
  const snapshot = await readCacheSnapshot(page);
  expect(
    snapshot.names,
    'the marker Cache Storage cache must be listed',
  ).toContain(MARKER_CACHE_NAME);
  expect(
    snapshot.markerEntries,
    'the marker cache must keep its known content',
  ).toEqual([{ url: MARKER_CACHE_URL, body: MARKER_CACHE_BODY }]);
  return snapshot;
}

async function expectSettingsPage(page: Page): Promise<void> {
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'settings');
  await expect(page.locator('#view')).toHaveClass(/view--settings/);
  await expect(page).toHaveTitle('设置 · Playground Arcade');
  await expect(page.getByTestId('settings-page')).toBeVisible();
}

async function expectLobby(page: Page): Promise<void> {
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
  await expect(page.getByTestId('game-card-blank')).toBeVisible();
}

async function expectNoHorizontalScroll(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollWidth - overflow.clientWidth,
    `${label} must not scroll horizontally (${overflow.scrollWidth}px content in ${overflow.clientWidth}px)`,
  ).toBeLessThanOrEqual(SCROLL_SLACK_PX);
}

async function expectTouchTarget(target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  expect(box, `${label} must render a box`).not.toBeNull();
  if (box === null) {
    return;
  }
  expect(box.width, `${label} must be at least ${MIN_TOUCH_TARGET}px wide`)
    .toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
  expect(box.height, `${label} must be at least ${MIN_TOUCH_TARGET}px tall`)
    .toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
}

async function expectClearActionTargets(page: Page, label: string): Promise<void> {
  for (const [testId, name] of [
    ['settings-reset', 'settings-reset'],
    ['settings-home', 'settings-home'],
    ['enter-settings', 'enter-settings'],
  ] as const) {
    await expectTouchTarget(page.getByTestId(testId), `${label}: ${name}`);
  }
}

async function expectConfirmTargets(page: Page, label: string): Promise<void> {
  await expectTouchTarget(
    page.getByTestId('settings-reset-confirm-yes'),
    `${label}: settings-reset-confirm-yes`,
  );
  await expectTouchTarget(
    page.getByTestId('settings-reset-cancel'),
    `${label}: settings-reset-cancel`,
  );
}

async function activeTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const element = document.activeElement;
    return element instanceof HTMLElement
      ? element.getAttribute('data-testid')
      : null;
  });
}

/** Move keyboard focus to one control with real Tab presses, failing fast. */
async function focusByTab(page: Page, testId: string): Promise<Locator> {
  const target = page.getByTestId(testId);
  await expect(target).toBeVisible();
  for (let presses = 0; presses <= 60; presses += 1) {
    if ((await activeTestId(page)) === testId) {
      return target;
    }
    await page.keyboard.press('Tab');
  }
  expect(await activeTestId(page), `Tab must reach ${testId}`).toBe(testId);
  return target;
}

async function expectVisibleFocus(page: Page, testId: string): Promise<void> {
  await expect
    .poll(() => activeTestId(page), { message: `${testId} must own focus` })
    .toBe(testId);
  const style = await page.getByTestId(testId).evaluate((element) => {
    const computed = getComputedStyle(element);
    return {
      outlineStyle: computed.outlineStyle,
      outlineWidth: Number.parseFloat(computed.outlineWidth),
      outlineColor: computed.outlineColor,
    };
  });
  expect(
    style.outlineStyle,
    `${testId} must show a focus outline`,
  ).not.toBe('none');
  expect(
    style.outlineWidth,
    `${testId} focus outline must be at least 2px`,
  ).toBeGreaterThanOrEqual(2);
  expect(
    style.outlineColor,
    `${testId} focus outline must have a visible colour`,
  ).not.toBe('rgba(0, 0, 0, 0)');
}

async function expectConfirmClosed(page: Page, label: string): Promise<void> {
  await expect(
    page.getByTestId('settings-reset-confirm'),
    `${label}: the confirmation region must be hidden`,
  ).toBeHidden();
  await expect(
    page.getByTestId('settings-reset'),
    `${label}: the reset trigger must report collapsed`,
  ).toHaveAttribute('aria-expanded', 'false');
}

async function openConfirmByClick(page: Page): Promise<void> {
  await page.getByTestId('settings-reset').click();
  await expect(page.getByTestId('settings-reset-confirm')).toBeVisible();
  await expect(page.getByTestId('settings-reset')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
}

async function expectDefaultSettings(page: Page, label: string): Promise<void> {
  const sound = page.getByTestId('settings-sound');
  await expect(sound, `${label}: sound switch checked`).toBeChecked({
    checked: true,
  });
  await expect(sound, `${label}: sound switch aria-checked`).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByTestId('settings-volume'), `${label}: volume slider`)
    .toHaveValue('100');
  await expect(page.getByTestId('settings-volume-value'), `${label}: volume value`)
    .toHaveText('100');
  await expect(
    page.getByTestId('settings-motion-system'),
    `${label}: motion system radio`,
  ).toBeChecked({ checked: true });
  await expect(
    page.getByTestId('settings-motion-reduce'),
    `${label}: motion reduce radio`,
  ).toBeChecked({ checked: false });
  await expect(
    page.getByTestId('settings-text-normal'),
    `${label}: text scale normal radio`,
  ).toBeChecked({ checked: true });
  await expect(
    page.getByTestId('settings-text-large'),
    `${label}: text scale large radio`,
  ).toBeChecked({ checked: false });
  await expect(
    page.getByTestId('settings-text-xlarge'),
    `${label}: text scale xlarge radio`,
  ).toBeChecked({ checked: false });
  await expect(page.locator('html'), `${label}: root text scale`).toHaveAttribute(
    'data-text-scale',
    'normal',
  );
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          Number.parseFloat(
            getComputedStyle(document.documentElement).fontSize,
          ),
        ),
      { message: `${label}: root font size` },
    )
    .toBe(16);
  const soundToggle = page.getByTestId('sound-toggle');
  await expect(soundToggle, `${label}: header sound pressed`).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(soundToggle, `${label}: header sound label`).toHaveAttribute(
    'aria-label',
    '关闭音效',
  );
}

async function expectLobbyEmpty(page: Page): Promise<void> {
  await expect(page.getByTestId('enter-daily')).toContainText('今日一局 · 未打');
  await expect(page.getByTestId('enter-daily')).not.toContainText('已打');
  await expect(page.getByTestId('enter-records')).toHaveText('战绩册 · 0 条');
  await expect(page.getByTestId('enter-achievements')).toHaveText('成就墙 · 0/18');
  await expect(page.getByTestId('enter-ghosts')).toBeVisible();
  await expect(page.getByTestId('hub-ghost')).toHaveCount(0);
  for (const gameId of GAME_IDS) {
    await expect(
      page.getByTestId(`game-card-last-played-${gameId}`),
      `lobby: ${gameId} last-played entry`,
    ).toContainText('还没玩过');
    await expect(
      page.getByTestId(`game-card-achievements-${gameId}`),
      `lobby: ${gameId} achievement line`,
    ).toHaveText('成就 0/2');
  }
}

async function expectNoOldBest(page: Page, gameId: string): Promise<void> {
  await expect(
    page.getByTestId('best'),
    `${gameId}: old best score must be gone`,
  ).toHaveText('0');
  await expectDifficultySelector(page, 'normal');
}

/** Confirm with the mouse and prove the document stayed in place. */
async function confirmByClick(
  page: Page,
  expectedStorage: Readonly<Record<string, string>>,
): Promise<void> {
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  const url = page.url();
  const navigations: string[] = [];
  let tracking = true;
  const onNavigated = (frame: Frame): void => {
    if (tracking && frame === page.mainFrame()) {
      navigations.push(frame.url());
    }
  };
  page.on('framenavigated', onNavigated);
  try {
    await page.getByTestId('settings-reset-confirm-yes').click();
    await expect(page.getByTestId('settings-reset-status')).toHaveText(
      `已清空 ${SEEDED_KEY_COUNT} 条`,
    );
  } finally {
    tracking = false;
    page.off('framenavigated', onNavigated);
  }
  expect(navigations, 'confirming must not navigate or reload').toEqual([]);
  expect(
    await page.evaluate(() => performance.timeOrigin),
    'confirming must not reload the document',
  ).toBe(timeOrigin);
  expect(page.url(), 'confirming must keep the settings URL').toBe(url);
  await expectStorageEquals(page, expectedStorage, 'after confirming');
  await expect(
    page.getByTestId('settings-reset-alert'),
    'after confirming: no failure alert',
  ).toHaveText('');
  await expect(
    page.getByTestId('settings-reset-confirm-yes'),
    'after confirming: the confirm button stays disabled',
  ).toBeDisabled();
  await expectConfirmClosed(page, 'after confirming');
  await expect
    .poll(() => activeTestId(page))
    .toBe('settings-reset');
  await expectNoNetworkCalls(page, 'confirming the clear');
}

async function expectKeyboardFlow(
  page: Page,
  expectedStorage: Readonly<Record<string, string>>,
  mode: 'escape' | 'confirm',
  label: string,
  expectedCache: CacheSnapshot,
): Promise<void> {
  // Start from the document body so Tab has to reach the trigger every time.
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
  });
  const reset = await focusByTab(page, 'settings-reset');
  await expectVisibleFocus(page, 'settings-reset');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-reset-confirm')).toBeVisible();
  await expect(reset).toHaveAttribute('aria-expanded', 'true');
  await expectConfirmTargets(page, `${label} keyboard confirmation`);
  await expectNoHorizontalScroll(page, `${label} open confirmation`);
  await expect(page.getByTestId('settings-reset-confirm-yes')).toBeEnabled();

  await focusByTab(page, 'settings-reset-confirm-yes');
  await expectVisibleFocus(page, 'settings-reset-confirm-yes');
  await focusByTab(page, 'settings-reset-cancel');
  await expectVisibleFocus(page, 'settings-reset-cancel');

  if (mode === 'escape') {
    await page.keyboard.press('Escape');
    await expectConfirmClosed(page, `${label} after keyboard Escape`);
    await expectVisibleFocus(page, 'settings-reset');
    await expectStorageEquals(
      page,
      expectedStorage,
      `${label} after keyboard Escape`,
    );
    await expectCacheSnapshotEquals(
      page,
      expectedCache,
      `${label} after keyboard Escape`,
    );
    return;
  }

  // Reopen with Enter, reach the confirm button with Tab, then activate it.
  await page.keyboard.press('Escape');
  await expectConfirmClosed(page, `${label} before keyboard confirm`);
  await expectVisibleFocus(page, 'settings-reset');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-reset-confirm')).toBeVisible();
  await expect(reset).toHaveAttribute('aria-expanded', 'true');
  await focusByTab(page, 'settings-reset-confirm-yes');
  await expectVisibleFocus(page, 'settings-reset-confirm-yes');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-reset-status')).toHaveText(
    `已清空 ${SEEDED_KEY_COUNT} 条`,
  );
  await expect(page.getByTestId('settings-reset-confirm-yes')).toBeDisabled();
  await expectConfirmClosed(page, `${label} after keyboard confirm`);
  await expectStorageEquals(
    page,
    expectedStorage,
    `${label} after keyboard confirm`,
  );
  await expectCacheSnapshotEquals(
    page,
    expectedCache,
    `${label} after keyboard confirm`,
  );
  await expect
    .poll(() => activeTestId(page))
    .toBe('settings-reset');
}

async function expectGamesEmpty(page: Page): Promise<void> {
  await openSnake(page);
  await expectNoResumeEntry(page, 'snake');
  await expectNoOldBest(page, 'snake');

  await openTetris(page);
  await expectNoResumeEntry(page, 'tetris');
  await expectNoOldBest(page, 'tetris');

  await open2048(page, { keepRunSave: true });
  await expectNoResumeEntry(page, '2048');
  await expectNoOldBest(page, '2048');

  await openBreakout(page);
  await expectNoResumeEntry(page, 'breakout');
  await expectNoOldBest(page, 'breakout');

  await openMinesweeper(page);
  await expectNoResumeEntry(page, 'minesweeper');
  await expect(page.getByTestId('scores-empty')).toBeVisible();
  await expect(page.getByTestId('scores-presets')).toBeHidden();

  await page.goto('/#/games/zhen-sha');
  await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
  await expectNoResumeEntry(page, 'zhen-sha');
  await expect(page.getByTestId('tutorial-hint')).toBeVisible();
}

export function defineClearLocalDataCases(): void {
  test.describe('clear local data closed loop', () => {
    test('clears only playground:v1 keys after confirmation and resets lobby, games and settings', async ({
      page,
    }) => {
      test.setTimeout(240_000);

      const consoleErrors = watchConsole(page);
      await installFixedClock(page);
      await installNetworkProbe(page);
      await seedStorage(page);

      await page.setViewportSize(DESKTOP_VIEWPORT);
      await page.goto('/#/');
      await expectLobby(page);
      await expect(page.getByTestId('enter-daily')).toContainText(
        '今日一局 · 已打',
      );
      await expect(page.getByTestId('enter-daily')).not.toContainText('未打');
      await page.goto('/#/settings');
      await expectSettingsPage(page);
      await expectClearLayoutAndTargets(page, DESKTOP_VIEWPORT);
      const before = { ...SEEDED_APP_KEYS, ...NON_PREFIX_KEYS };
      await expectStorageEquals(page, before, 'seeded first load');
      await expect(page.getByTestId('settings-text-xlarge')).toBeChecked();
      await expect(page.locator('html')).toHaveAttribute(
        'data-text-scale',
        'xlarge',
      );
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              Number.parseFloat(
                getComputedStyle(document.documentElement).fontSize,
              ),
            ),
          { message: 'seeded non-normal text scale must drive a 24px root' },
        )
        .toBe(24);

      await verifyNetworkProbe(page);
      const cacheBefore = await prepareMarkerCache(page);

      // Not confirming: opening the region alone must leave storage and the
      // marker cache untouched.
      await openConfirmByClick(page);
      await expectStorageEquals(page, before, 'while the confirmation stays open');
      await expectCacheSnapshotEquals(
        page,
        cacheBefore,
        'while the confirmation stays open',
      );
      await expect(page.getByTestId('settings-reset-confirm-yes')).toBeEnabled();

      // Cancel.
      await page.getByTestId('settings-reset-cancel').click();
      await expectConfirmClosed(page, 'after cancel');
      await expectStorageEquals(page, before, 'after cancel');
      await expectCacheSnapshotEquals(page, cacheBefore, 'after cancel');
      await expect
        .poll(() => activeTestId(page))
        .toBe('settings-reset');

      // Escape.
      await openConfirmByClick(page);
      await page.keyboard.press('Escape');
      await expectConfirmClosed(page, 'after Escape');
      await expectStorageEquals(page, before, 'after Escape');
      await expectCacheSnapshotEquals(page, cacheBefore, 'after Escape');
      await expect
        .poll(() => activeTestId(page))
        .toBe('settings-reset');

      await openConfirmByClick(page);
      await expectConfirmTargets(page, 'desktop confirmation');
      await expectNoHorizontalScroll(
        page,
        'the open confirmation at 1440x1000',
      );
      await expect(page.getByTestId('settings-reset-confirm-yes')).toBeEnabled();

      await confirmByClick(page, { ...NON_PREFIX_KEYS });
      await expectCacheSnapshotEquals(page, cacheBefore, 'after confirming');
      await expectNoNetworkCalls(page, 'the clear flow');
      await expect(page.getByTestId('settings-reset-alert')).toHaveText('');
      await expectDefaultSettings(page, 'after confirming');

      await page.reload();
      await expectSettingsPage(page);
      await expectStorageEquals(page, { ...NON_PREFIX_KEYS }, 'after reload');
      await expectCacheSnapshotEquals(page, cacheBefore, 'after reload');
      await expectDefaultSettings(page, 'after reload');
      await expectNoNetworkCalls(page, 'the reload');

      // The header sound toggle is usable and stays in sync with the switch.
      const toggle = page.getByTestId('sound-toggle');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await expect(toggle).toHaveAttribute('aria-label', '开启音效');
      await expect(page.getByTestId('settings-sound')).toBeChecked({
        checked: false,
      });
      await expect
        .poll(() =>
          page.evaluate(() => localStorage.getItem('playground:v1:settings.sound')),
        )
        .toBe('off');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(toggle).toHaveAttribute('aria-label', '关闭音效');
      await expect(page.getByTestId('settings-sound')).toBeChecked({
        checked: true,
      });
      await expect
        .poll(() =>
          page.evaluate(() => localStorage.getItem('playground:v1:settings.sound')),
        )
        .toBe('on');

      await page.getByTestId('settings-home').click();
      await expectLobby(page);
      await expectLobbyEmpty(page);
      await expectNoHorizontalScroll(page, 'the empty lobby at 1440x1000');

      await expectGamesEmpty(page);
      await expectNoNetworkCalls(page, 'the games');
      await expect(consoleErrors, 'the flow must not log console errors').toEqual([]);
    });

    test('confirmation is keyboard-operable with visible focus at 320x640 and 1440x1000', async ({
      page,
    }) => {
      test.setTimeout(180_000);

      const consoleErrors = watchConsole(page);
      await installFixedClock(page);
      await installNetworkProbe(page);
      // The 320x640 layout contract is the default normal-tier one; seed the
      // normal text scale here because the xlarge header / nav overflow at
      // 320x640 belongs to #2398. The previous test still clears the seeded
      // xlarge tier and proves the post-clear normal state.
      await seedStorage(page, {
        [`${APP_PREFIX}settings.textScale`]: 'normal',
      });
      const before = {
        ...SEEDED_APP_KEYS,
        ...NON_PREFIX_KEYS,
        [`${APP_PREFIX}settings.textScale`]: 'normal',
      };

      await page.setViewportSize(NARROW_VIEWPORT);
      await page.goto('/#/settings');
      await expectSettingsPage(page);
      await expectClearLayoutAndTargets(page, NARROW_VIEWPORT);
      await expectStorageEquals(page, before, 'narrow seeded first load');
      await verifyNetworkProbe(page);
      const cacheBefore = await prepareMarkerCache(page);

      // Narrow viewport: open the confirmation with the keyboard, tab through
      // both actions with a visible ring, and close with Escape.
      await expectKeyboardFlow(
        page,
        before,
        'escape',
        '320x640',
        cacheBefore,
      );
      await expectNoHorizontalScroll(
        page,
        'the settings page at 320x640 after Escape',
      );
      await expectStorageEquals(page, before, '320x640 after Escape');

      // Desktop viewport: the same keyboard path confirms the seeded clear.
      await expectClearLayoutAndTargets(page, DESKTOP_VIEWPORT);
      await expectKeyboardFlow(
        page,
        { ...NON_PREFIX_KEYS },
        'confirm',
        '1440x1000',
        cacheBefore,
      );
      await expectNoHorizontalScroll(
        page,
        'the settings page at 1440x1000',
      );
      await expect(
        page.getByTestId('settings-reset-alert'),
        'keyboard flow: no failure alert',
      ).toHaveText('');

      await expectNoNetworkCalls(page, 'the keyboard flow');
      await expect(consoleErrors, 'the keyboard flow must not log console errors').toEqual([]);
    });
  });
}

/**
 * Assert the 320x640 / 1440x1000 layout contract for the clear-data controls.
 */
async function expectClearLayoutAndTargets(
  page: Page,
  viewport: { width: number; height: number },
): Promise<void> {
  if (
    page.viewportSize()?.width !== viewport.width ||
    page.viewportSize()?.height !== viewport.height
  ) {
    await page.setViewportSize(viewport);
  }
  await expectNoHorizontalScroll(
    page,
    `the settings page at ${viewport.width}x${viewport.height}`,
  );
  await expectClearActionTargets(page, `${viewport.width}x${viewport.height}`);
}
