import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  HISTORY_KEY,
  SNAKE_CARD,
  expectNoHorizontalScroll,
  expectRecordsCleared,
  expectRecordsRoute,
  expectSeededRecords,
  followNewestRecord,
  installNetworkProbe,
  openRecords,
  readHash,
  readNetworkCalls,
  replayFromReport,
  resetNetworkProbe,
  seedHistory,
} from './records-page';

/**
 * Browser-level acceptance for the read-only records page (`#/records`) and the
 * hub's "战绩册" entry, shared by the desktop Chromium, Pixel 7 and WebKit
 * projects.
 *
 * The unit suites prove the page module, the router, the hub markup and the
 * shared best-score contract in isolation; these cases play the whole path in
 * a real document: seed the versioned local history and the four games x three
 * tiers of `playground:v1:<gameId>.best.<difficulty>` keys before the first
 * navigation, list the history newest first across a reload, follow a saved
 * card into its `#/report/<game>/<code>` deep link, replay the same game,
 * clear only the history key, and keep the records page and its always-rendered
 * 「本机最高分」section inside a 320 x 640 viewport with no fetch /
 * XMLHttpRequest / WebSocket traffic.
 *
 * `records.spec.ts`, `records.mobile.spec.ts` and
 * `records.mobile.webkit.spec.ts` only wire this function in, so the three
 * projects cannot drift into separately maintained copies.
 */

const BEST_SCORE_PREFIX = 'playground:v1:';
const BEST_SCORE_GAME_IDS = ['snake', 'tetris', '2048', 'breakout'] as const;
type BestScoreGameId = (typeof BEST_SCORE_GAME_IDS)[number];
const BEST_SCORE_DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
type BestScoreDifficulty = (typeof BEST_SCORE_DIFFICULTIES)[number];
type ExpectedBestScores = Readonly<
  Record<BestScoreGameId, Readonly<Record<BestScoreDifficulty, string>>>
>;

const BEST_SCORE_GAME_TITLES: Readonly<Record<BestScoreGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
};

const BEST_SCORE_DIFFICULTY_LABELS: Readonly<
  Record<BestScoreDifficulty, string>
> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
};

const SNAKE_LEGACY_BEST_SCORE_KEY = `${BEST_SCORE_PREFIX}snake.highscore`;
const GAME_2048_LEGACY_BEST_SCORE_KEY = `${BEST_SCORE_PREFIX}2048.best`;

function bestScoreKey(
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
): string {
  return `${BEST_SCORE_PREFIX}${gameId}.best.${difficulty}`;
}

const ALL_BEST_SCORE_KEYS: readonly string[] = [
  ...BEST_SCORE_GAME_IDS.flatMap((gameId) =>
    BEST_SCORE_DIFFICULTIES.map((difficulty) =>
      bestScoreKey(gameId, difficulty),
    ),
  ),
  SNAKE_LEGACY_BEST_SCORE_KEY,
  GAME_2048_LEGACY_BEST_SCORE_KEY,
];

/**
 * Full happy-path seed: all twelve tier keys exist, both legacy keys exist, and
 * the two normal-tier rows prove both directions of the new/legacy `max` rule:
 * snake keeps the larger new score (120 > 90), 2048 keeps the larger legacy
 * score (65536 > 4096).
 */
const SEEDED_BEST_SCORE_VALUES: Readonly<Record<string, string>> = {
  [bestScoreKey('snake', 'easy')]: '12',
  [bestScoreKey('snake', 'normal')]: '120',
  [bestScoreKey('snake', 'hard')]: '2048',
  [bestScoreKey('tetris', 'easy')]: '640',
  [bestScoreKey('tetris', 'normal')]: '1280',
  [bestScoreKey('tetris', 'hard')]: '2560',
  [bestScoreKey('2048', 'easy')]: '512',
  [bestScoreKey('2048', 'normal')]: '4096',
  [bestScoreKey('2048', 'hard')]: '8192',
  [bestScoreKey('breakout', 'easy')]: '100',
  [bestScoreKey('breakout', 'normal')]: '250',
  [bestScoreKey('breakout', 'hard')]: '500',
  [SNAKE_LEGACY_BEST_SCORE_KEY]: '90',
  [GAME_2048_LEGACY_BEST_SCORE_KEY]: '65536',
};

const SEEDED_EXPECTED_BEST_SCORES: ExpectedBestScores = {
  snake: { easy: '12', normal: '120', hard: '2048' },
  tetris: { easy: '640', normal: '1280', hard: '2560' },
  '2048': { easy: '512', normal: '65536', hard: '8192' },
  breakout: { easy: '100', normal: '250', hard: '500' },
};

/**
 * Boundary seed for the phone case: one missing normal-tier new key that must
 * fall back to `snake.highscore` (90), one missing tier with no legacy key that
 * must paint `0`, an invalid string, a fractional string, a negative value and
 * the legacy `max` where the old 2048 key wins.
 */
const BOUNDARY_BEST_SCORE_VALUES: Readonly<Record<string, string>> = {
  [bestScoreKey('snake', 'easy')]: '12',
  // snake normal's new key is missing, so normal falls back to legacy 90.
  [bestScoreKey('snake', 'hard')]: '-7',
  [bestScoreKey('tetris', 'easy')]: 'abc',
  [bestScoreKey('tetris', 'normal')]: '12.5',
  [bestScoreKey('tetris', 'hard')]: '2560',
  [bestScoreKey('2048', 'easy')]: '512',
  [bestScoreKey('2048', 'normal')]: '4096',
  [bestScoreKey('2048', 'hard')]: '8192',
  [bestScoreKey('breakout', 'easy')]: '100',
  [bestScoreKey('breakout', 'normal')]: '250',
  // breakout hard's new key is missing and there is no legacy key, so it is 0.
  [SNAKE_LEGACY_BEST_SCORE_KEY]: '90',
  [GAME_2048_LEGACY_BEST_SCORE_KEY]: '65536',
};

const BOUNDARY_EXPECTED_BEST_SCORES: ExpectedBestScores = {
  snake: { easy: '12', normal: '90', hard: '0' },
  tetris: { easy: '0', normal: '0', hard: '2560' },
  '2048': { easy: '512', normal: '65536', hard: '8192' },
  breakout: { easy: '100', normal: '250', hard: '0' },
};

const EMPTY_EXPECTED_BEST_SCORES: ExpectedBestScores = {
  snake: { easy: '0', normal: '0', hard: '0' },
  tetris: { easy: '0', normal: '0', hard: '0' },
  '2048': { easy: '0', normal: '0', hard: '0' },
  breakout: { easy: '0', normal: '0', hard: '0' },
};

const ACTION_TEST_IDS = [
  'save-export',
  'save-import',
  'records-clear',
  'enter-achievements',
  'records-home',
] as const;

/** Session marker that keeps a later reload from re-seeding best scores. */
const BEST_SCORE_SEED_MARKER_KEY = '__records_best_scores_seeded__';

/**
 * Session-scoped key the full network probe uses to survive page reloads.
 * The probe counts the app's own fetch / XHR / WebSocket traffic; document,
 * module and image loads stay in the browser network stack.
 */
const RECORDS_NETWORK_PROBE_KEY = '__records_e2e_network_probe__';

interface RecordsNetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface RecordsNetworkProbeWindow extends Window {
  __recordsZeroNetworkProbe?: RecordsNetworkProbeState;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Seed the per-difficulty best-score keys once per context, before the app
 * boots. A session marker keeps later reloads from restoring keys the app
 * might have removed or cleared, so a reload assertion cannot be masked by the
 * seed script.
 */
async function seedBestScores(
  page: Page,
  values: Readonly<Record<string, string>>,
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
    { markerKey: BEST_SCORE_SEED_MARKER_KEY, entries: values },
  );
}

function expectedStoredBestScores(
  seeds: Readonly<Record<string, string>>,
): Record<string, string | null> {
  const expected: Record<string, string | null> = {};
  for (const key of ALL_BEST_SCORE_KEYS) {
    expected[key] = seeds[key] ?? null;
  }
  return expected;
}

function readStoredBestScores(
  page: Page,
): Promise<Record<string, string | null>> {
  return page.evaluate((keys) => {
    const stored: Record<string, string | null> = {};
    for (const key of keys) {
      stored[key] = localStorage.getItem(key);
    }
    return stored;
  }, [...ALL_BEST_SCORE_KEYS]);
}

async function expectStoredBestScoreSeeds(
  page: Page,
  seeds: Readonly<Record<string, string>>,
  label: string,
): Promise<void> {
  expect(await readStoredBestScores(page), label).toEqual(
    expectedStoredBestScores(seeds),
  );
}

function readLocalStorage(page: Page): Promise<Record<string, string>> {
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

/**
 * Assert the `#/records` 「本机最高分」section renders all four games x three
 * tiers with readable Chinese game / tier labels and the expected value on
 * every `records-best-<gameId>-<difficulty>` test id.
 */
async function expectBestScores(
  page: Page,
  expected: ExpectedBestScores,
): Promise<void> {
  const section = page.getByTestId('records-best');
  await expect(section).toHaveCount(1);
  await expect(section).toBeVisible();
  await expect(section.locator('h2')).toHaveText('本机最高分');
  await expect(
    section.locator('dd[data-testid^="records-best-"]'),
  ).toHaveCount(12);
  await expect(
    page.locator('[data-testid^="records-best-game-"]'),
  ).toHaveCount(4);

  for (const gameId of BEST_SCORE_GAME_IDS) {
    const game = page.getByTestId(`records-best-game-${gameId}`);
    await expect(game, `${gameId} 最高分组`).toHaveCount(1);
    await expect(game).toBeVisible();
    await expect(game.locator('h3')).toHaveText(
      BEST_SCORE_GAME_TITLES[gameId],
    );
    await expect(
      game.locator('dd[data-testid^="records-best-"]'),
    ).toHaveCount(3);
    for (const difficulty of BEST_SCORE_DIFFICULTIES) {
      const value = game.getByTestId(
        `records-best-${gameId}-${difficulty}`,
      );
      await expect(value, `${gameId}-${difficulty} 最高分`).toHaveCount(1);
      await expect(value).toBeVisible();
      await expect(value).toHaveText(expected[gameId][difficulty]);
      await expect(value.locator('xpath=..').locator('dt')).toHaveText(
        BEST_SCORE_DIFFICULTY_LABELS[difficulty],
      );
    }
  }
}

/**
 * Install fetch / XMLHttpRequest / WebSocket counters before the first
 * navigation, persisted through `sessionStorage` so a reload keeps counting.
 * The counters are exercised once by {@link expectNoNetworkAndVerifyProbe}
 * after the flow's zero assertion, so a zero proves live wrappers never ran.
 */
async function installRecordsNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript((storageKey) => {
    const empty = (): RecordsNetworkProbeState => ({
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    });
    const read = (): RecordsNetworkProbeState => {
      try {
        const raw = sessionStorage.getItem(storageKey);
        if (raw !== null) {
          return JSON.parse(raw) as RecordsNetworkProbeState;
        }
      } catch {
        // A context that denies sessionStorage still gets an in-document probe.
      }
      return empty();
    };

    const probe = read();
    (window as unknown as RecordsNetworkProbeWindow).__recordsZeroNetworkProbe =
      probe;
    const persist = (): void => {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(probe));
      } catch {
        // Persistence is a bonus; the in-document counters keep working.
      }
    };

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      probe.fetch += 1;
      probe.urls.push(String(input));
      persist();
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
      persist();
      Reflect.apply(originalOpen, this, [method, url, async, username, password]);
    } as typeof XMLHttpRequest.prototype.open;

    const NativeWebSocket = window.WebSocket;
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        probe.websocket += 1;
        probe.urls.push(String(args[0]));
        persist();
        return Reflect.construct(target, args);
      },
    });
  }, RECORDS_NETWORK_PROBE_KEY);
}

function readRecordsNetworkProbe(
  page: Page,
): Promise<RecordsNetworkProbeState> {
  return page.evaluate(() => {
    const probe = (window as unknown as RecordsNetworkProbeWindow)
      .__recordsZeroNetworkProbe;
    if (!probe) {
      throw new Error('the records network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

async function resetRecordsNetworkProbe(page: Page): Promise<void> {
  await page.evaluate((storageKey) => {
    const probe = (window as unknown as RecordsNetworkProbeWindow)
      .__recordsZeroNetworkProbe;
    if (probe) {
      probe.fetch = 0;
      probe.xhr = 0;
      probe.websocket = 0;
      probe.urls = [];
    }
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ fetch: 0, xhr: 0, websocket: 0, urls: [] }),
      );
    } catch {
      // The in-document reset above still applies without sessionStorage.
    }
  }, RECORDS_NETWORK_PROBE_KEY);
}

/**
 * Assert the app made zero fetch / XHR / WebSocket calls, then exercise all
 * three counters once so the zeros cannot come from dead wrappers.
 */
async function expectNoNetworkAndVerifyProbe(
  page: Page,
  label: string,
): Promise<void> {
  const before = await readRecordsNetworkProbe(page);
  const urls = before.urls.join(', ');
  expect(before.fetch, `${label}: the app must not call fetch (${urls})`).toBe(
    0,
  );
  expect(before.xhr, `${label}: the app must not open an XHR (${urls})`).toBe(
    0,
  );
  expect(
    before.websocket,
    `${label}: the app must not open a WebSocket (${urls})`,
  ).toBe(0);

  await page.evaluate(async () => {
    await fetch('data:text/plain,records-network-probe').catch(
      () => undefined,
    );
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,records-network-probe');
    } catch {
      // Counting happens in `open`; a rejected data: URL still proves it ran.
    }
    try {
      // Invalid on purpose: the proxy counts the construction before the
      // browser rejects the URL, so no connection is attempted.
      new WebSocket('not-a-url');
    } catch {
      // The constructor throw is expected and is why no socket escapes.
    }
  });
  const after = await readRecordsNetworkProbe(page);
  expect(after.fetch, 'the fetch probe must count the self-test fetch').toBe(
    before.fetch + 1,
  );
  expect(after.xhr, 'the XHR probe must count the self-test open').toBe(
    before.xhr + 1,
  );
  expect(
    after.websocket,
    'the WebSocket probe must count the self-test construction',
  ).toBe(before.websocket + 1);
}

function boxesOverlap(left: Box, right: Box): boolean {
  const overlapX =
    Math.min(left.x + left.width, right.x + right.width) -
    Math.max(left.x, right.x);
  const overlapY =
    Math.min(left.y + left.height, right.y + right.height) -
    Math.max(left.y, right.y);
  return overlapX > 0.5 && overlapY > 0.5;
}

async function boxFor(locator: Locator, label: string): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${label} has no bounding box`);
  }
  return box;
}

/**
 * 320 x 640 layout contract: every action CTA stays at least 44px tall, the
 * twelve best-score values sit inside the viewport width, and no value
 * overlaps another value, an action control, the best-score section boundary,
 * or the records list / empty state below it.
 */
async function expectPhoneLayout(
  page: Page,
  expected: ExpectedBestScores,
  withList: boolean,
): Promise<void> {
  const actionBoxes: Record<string, Box> = {};
  for (const testId of ACTION_TEST_IDS) {
    const action = page.getByTestId(testId);
    if (!withList && testId === 'records-clear') {
      await expect(action, '清空战绩在空战绩状态下不渲染').toHaveCount(0);
      continue;
    }
    await expect(action, `${testId} 在 320×640 可见`).toBeVisible();
    const box = await boxFor(action, testId);
    expect(box.width, `${testId} 宽度`).toBeGreaterThan(0);
    expect(box.height, `${testId} 触控高度 ≥44px`).toBeGreaterThanOrEqual(44);
    expect(box.x, `${testId} 左边界`).toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width, `${testId} 右边界`).toBeLessThanOrEqual(320.5);
    actionBoxes[testId] = box;
  }

  const valueBoxes: Box[] = [];
  for (const gameId of BEST_SCORE_GAME_IDS) {
    const game = page.getByTestId(`records-best-game-${gameId}`);
    for (const difficulty of BEST_SCORE_DIFFICULTIES) {
      const value = game.getByTestId(
        `records-best-${gameId}-${difficulty}`,
      );
      await expect(value).toBeVisible();
      await expect(value).toHaveText(expected[gameId][difficulty]);
      const box = await boxFor(value, `records-best-${gameId}-${difficulty}`);
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
      expect(box.x, `${gameId}-${difficulty} 左边界`).toBeGreaterThanOrEqual(
        -0.5,
      );
      expect(
        box.x + box.width,
        `${gameId}-${difficulty} 右边界`,
      ).toBeLessThanOrEqual(320.5);
      valueBoxes.push(box);
    }
  }
  expect(valueBoxes).toHaveLength(12);

  for (let left = 0; left < valueBoxes.length; left += 1) {
    for (let right = left + 1; right < valueBoxes.length; right += 1) {
      expect(
        boxesOverlap(valueBoxes[left] as Box, valueBoxes[right] as Box),
        '12 个最高分读数之间不得重叠',
      ).toBe(false);
    }
  }

  for (const [testId, actionBox] of Object.entries(actionBoxes)) {
    for (const valueBox of valueBoxes) {
      expect(
        boxesOverlap(valueBox, actionBox),
        `最高分读数不得与 ${testId} 重叠`,
      ).toBe(false);
    }
  }

  const tail = page.getByTestId(withList ? 'records-list' : 'records-empty');
  await expect(tail).toBeVisible();
  const tailBox = await boxFor(tail, withList ? 'records-list' : 'records-empty');
  for (const valueBox of valueBoxes) {
    expect(
      boxesOverlap(valueBox, tailBox),
      `最高分读数不得与 ${withList ? '战绩列表' : '空战绩状态'}重叠`,
    ).toBe(false);
  }

  const sectionBox = await boxFor(
    page.getByTestId('records-best'),
    'records-best',
  );
  for (const [testId, actionBox] of Object.entries(actionBoxes)) {
    expect(
      boxesOverlap(sectionBox, actionBox),
      `最高分区不得与 ${testId} 重叠`,
    ).toBe(false);
  }
  expect(
    boxesOverlap(sectionBox, tailBox),
    `最高分区不得与 ${withList ? '战绩列表' : '空战绩状态'}重叠`,
  ).toBe(false);
}

export function defineRecordsCases(): void {
  test('lists seeded records newest first across reload, follows the deep link, replays, and clears only its own key', async ({
    page,
  }) => {
    await seedHistory(page);
    await seedBestScores(page, SEEDED_BEST_SCORE_VALUES);
    await installRecordsNetworkProbe(page);
    await openRecords(page);

    // The records page owns the only h1 on the screen.
    await expect(page.locator('h1')).toHaveCount(1);
    await expectSeededRecords(page);

    // The always-rendered best-scores section shows all four games x three
    // tiers with Chinese labels, the normal-tier legacy max and zero-network
    // reads on the non-empty records state.
    await expectBestScores(page, SEEDED_EXPECTED_BEST_SCORES);
    await expectStoredBestScoreSeeds(
      page,
      SEEDED_BEST_SCORE_VALUES,
      'rendering non-empty records must not rewrite best-score keys',
    );

    // The newest record opens the existing read-only report deep link, and
    // "再玩一局" goes back to the same game and mounts its view.
    await followNewestRecord(page);
    await replayFromReport(page, SNAKE_CARD.gameId);

    // Back on the records page, clearing must show the empty state and remove
    // only the report-history key.
    await page.evaluate(() => {
      window.location.hash = '#/records';
    });
    await expectRecordsRoute(page);
    await expectBestScores(page, SEEDED_EXPECTED_BEST_SCORES);
    const storageBeforeClear = await readLocalStorage(page);
    await expectRecordsCleared(page);

    // Clearing must keep the best-scores section and every best-score key
    // exactly as seeded; only `report.history` disappears.
    const storageAfterClear = await readLocalStorage(page);
    const expectedAfterClear = { ...storageBeforeClear };
    delete expectedAfterClear[HISTORY_KEY];
    expect(
      storageAfterClear,
      'clearing records must delete only report.history',
    ).toEqual(expectedAfterClear);
    expect(storageAfterClear[HISTORY_KEY]).toBeUndefined();
    await expectStoredBestScoreSeeds(
      page,
      SEEDED_BEST_SCORE_VALUES,
      'clearing records must not touch best-score keys',
    );
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await expectBestScores(page, SEEDED_EXPECTED_BEST_SCORES);

    // Clearing must not come back after a reload, and the best-scores values
    // must still be there after the reload.
    await page.reload();
    await expectRecordsRoute(page);
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await expect(page.getByTestId('records-entry')).toHaveCount(0);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY),
    ).toBeNull();
    await expectBestScores(page, SEEDED_EXPECTED_BEST_SCORES);
    await expectStoredBestScoreSeeds(
      page,
      SEEDED_BEST_SCORE_VALUES,
      'reloading records must not rewrite best-score keys',
    );
    await expectNoNetworkAndVerifyProbe(
      page,
      'records → report → replay → records → clear → reload',
    );
  });

  test('fits 320x640 with one h1, focusable records controls, and no fetch or XHR during the flow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedHistory(page);
    await seedBestScores(page, BOUNDARY_BEST_SCORE_VALUES);
    await installNetworkProbe(page);
    await installRecordsNetworkProbe(page);
    await openRecords(page);

    await expectNoHorizontalScroll(page, 'the records page at 320x640');
    await expect(page.locator('h1')).toHaveCount(1);

    await expectSeededRecords(page);
    await expectBestScores(page, BOUNDARY_EXPECTED_BEST_SCORES);
    await expectPhoneLayout(page, BOUNDARY_EXPECTED_BEST_SCORES, true);
    await expectStoredBestScoreSeeds(
      page,
      BOUNDARY_BEST_SCORE_VALUES,
      'rendering the 320×640 records page must not rewrite best-score keys',
    );

    const entries = page.getByTestId('records-entry');
    const firstEntry = entries.first();
    await firstEntry.focus();
    await expect(firstEntry).toBeFocused();

    const clearButton = page.getByTestId('records-clear');
    await clearButton.focus();
    await expect(clearButton).toBeFocused();

    // Positive control: a real request must increment the probe, so a later
    // zero means the flow stayed offline rather than the probe never running.
    await page.evaluate(async () => {
      await fetch('/');
    });
    expect(await readNetworkCalls(page)).toBeGreaterThan(0);
    await resetNetworkProbe(page);
    await resetRecordsNetworkProbe(page);

    await followNewestRecord(page);
    await replayFromReport(page, SNAKE_CARD.gameId);

    await page.evaluate(() => {
      window.location.hash = '#/records';
    });
    await expectRecordsRoute(page);
    await expectRecordsCleared(page);

    // Empty-history state still renders the best-scores section with the same
    // boundary values, and clearing left every best-score key untouched.
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await expectNoHorizontalScroll(
      page,
      'the cleared records page at 320x640',
    );
    await expectBestScores(page, BOUNDARY_EXPECTED_BEST_SCORES);
    await expectStoredBestScoreSeeds(
      page,
      BOUNDARY_BEST_SCORE_VALUES,
      'clearing records at 320×640 must not touch best-score keys',
    );
    await expectPhoneLayout(page, BOUNDARY_EXPECTED_BEST_SCORES, false);

    expect(
      await readNetworkCalls(page),
      'fetch / XMLHttpRequest calls during record → report → replay → records → clear',
    ).toBe(0);
    await expectNoNetworkAndVerifyProbe(
      page,
      '320x640 record → report → replay → records → clear',
    );
  });

  test('keeps the hub records entry as a focusable anchor when scrolled into view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');

    const entry = page.getByTestId('enter-records');
    await expect(entry).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // src/app/hub.ts renders `.hero-visual` in DOM order as
    // `renderSecondaryEntries()` first — the `.hero-secondary-entries` row
    // that holds this `enter-records` link — and the featured card after it.
    // Issue #1134 moved that row ahead of the featured card, so at 320x640
    // and scrollY=0 the whole row is already inside the first screen
    // (records entry y ~= 512.48, bottom ~= 558.03 < 640). The
    // scrollIntoViewIfNeeded() below is only a defensive scroll for layout
    // drift; the entry must still be a native, focusable anchor.
    await entry.scrollIntoViewIfNeeded();
    const box = await entry.boundingBox();
    if (box === null) {
      throw new Error('the hub records entry has no bounding box');
    }
    // 1px tolerance: Chromium can leave a sub-pixel scroll remainder.
    expect(box.y, 'records entry top edge').toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height, 'records entry bottom edge').toBeLessThanOrEqual(
      641,
    );
    expect(box.x, 'records entry left edge').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'records entry right edge').toBeLessThanOrEqual(
      320.5,
    );

    expect(await entry.evaluate((element) => element.tagName)).toBe('A');
    expect(
      await entry.evaluate((element) => (element as HTMLElement).tabIndex),
      'a native link is in the tab order',
    ).toBe(0);
    await expect(entry).toHaveAttribute('href', '#/records');
    await entry.focus();
    await expect(entry).toBeFocused();

    await expectNoHorizontalScroll(page, 'the hub at 320x640');

    await entry.click();
    await expect.poll(() => readHash(page)).toBe('#/records');
    await expect(page.getByTestId('records-page')).toBeVisible();

    // A fresh context has no history and no best-score keys: the records page
    // must still render the section with all twelve values at 0.
    await expectBestScores(page, EMPTY_EXPECTED_BEST_SCORES);
    await expect(page.getByTestId('records-empty')).toBeVisible();
  });
}
