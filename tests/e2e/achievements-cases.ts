import { readFileSync } from 'node:fs';
import type { BrowserContextOptions, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { HISTORY_KEY, openRecords, readHistory, seedHistory } from './records-page';
import { openDebugGame, playFixedWin } from './zhen-sha-helpers';
import { achievementUnitLabel } from '../../src/share/achievement-copy';
import { nextAchievement } from '../../src/share/achievement-feedback';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_STORAGE_KEY,
  ACHIEVEMENT_PROGRESS_VERSION,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  unlockedAchievementCount,
  type AchievementGameId,
  type AchievementProgress,
} from '../../src/share/achievements';
import { DEFAULT_DEBUG_SEED } from '../../src/games/zhen-sha/debug';
import { SAVE_FILE_KEY_PREFIX } from '../../src/share/save-file';

/**
 * Browser-level closed loop for the achievements wall, shared by every
 * Playwright project that wires `defineAchievementCases()` in.
 *
 * The unit suites pin the catalogue, the page module, the router, the records
 * entry and the lobby card line in isolation. These cases prove the shipped
 * app really carries the whole story in a browser:
 *
 * 1. A seeded local progress (snake 9 rounds, tetris 1 round, dailyDays 2)
 *    renders the summary and all eighteen badges exactly as the catalogue
 *    evaluates them, and the `#/records` 「成就墙」 entry reaches the same page.
 * 2. The six lobby cards project the same seeded progress (`成就 n/2`), while
 *    the blank card keeps no achievement line.
 * 3. One real, deterministic Zhen Sha settlement advances that game's count by
 *    one through the shared settlement writer, not by editing storage.
 * 4. Exporting the save from `#/records` and importing it into a brand-new
 *    context reproduces the same summary and all eighteen badge states, with
 *    `playground:v1:achievement.progress` byte-for-byte identical.
 * 5. Clearing `report.history` never lowers achievement progress, and the whole
 *    flow makes no fetch / XMLHttpRequest / WebSocket call.
 * 6. The shared `achievement-next` callout renders the title, condition and
 *    `还差 N 局 / 天` wording derived from `nextAchievement`'s stable unit key
 *    and the shared `achievement-copy` table, switches to the complete state
 *    once all 18 badges are unlocked, and stays fully readable without
 *    horizontal scroll at 320x640 in every project.
 *
 * `achievements.spec.ts` (desktop Chromium) and the later phone and WebKit
 * entries only wire this function in, so the projects cannot drift into
 * separately maintained copies. All seeding, network probing, download and
 * file-selection helpers live here; the existing e2e helper modules are only
 * imported, never changed.
 */

/** Canonical achievements wall route from `src/app/router.ts`. */
const ACHIEVEMENTS_HASH = '#/achievements';

/** Document title the shell appends to the achievements page title. */
const ACHIEVEMENTS_TITLE = '成就墙 · Playground Arcade';

/** Full local key that holds the versioned achievement progress. */
const ACHIEVEMENT_KEY = `${SAVE_FILE_KEY_PREFIX}${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;

/** Session-scoped key the network probe uses to survive page navigations. */
const NETWORK_PROBE_KEY = '__achievements_e2e_network_probe__';

/**
 * Seeded progress for the shared cases.
 *
 * The counts deliberately cover all three per-card summaries: `0/2` (0 rounds),
 * `1/2` (1..9 rounds) and no `2/2` card, while `snake: 9` keeps its ten-round
 * badge locked and `tetris: 1` unlocks only the first-round badge. Together
 * that is exactly three unlocked badges: snake first, tetris first and the
 * ten-round global badge. `dailyDays: 2` stays below the three-day global.
 */
const SEEDED_PLAYS: Readonly<Record<AchievementGameId, number>> = {
  snake: 9,
  tetris: 1,
  '2048': 0,
  breakout: 0,
  minesweeper: 0,
  'zhen-sha': 0,
};

const SEEDED_DAILY_DAYS = 2;

const SEEDED_PROGRESS: AchievementProgress = {
  version: ACHIEVEMENT_PROGRESS_VERSION,
  plays: SEEDED_PLAYS,
  dailyDays: SEEDED_DAILY_DAYS,
};

/** The seeded progress after one real Zhen Sha settlement. */
const SETTLED_PROGRESS: AchievementProgress = {
  ...SEEDED_PROGRESS,
  plays: {
    ...SEEDED_PLAYS,
    'zhen-sha': SEEDED_PLAYS['zhen-sha'] + 1,
  },
};

/**
 * Progress whose closest locked badge is the three-day check-in.
 *
 * Every first-round badge is already unlocked, so the shared rule reports
 * `daily-3` with `还差 1 天` instead of a rounds badge.
 */
const DAILY_NEXT_PROGRESS: AchievementProgress = {
  version: ACHIEVEMENT_PROGRESS_VERSION,
  plays: {
    snake: 1,
    tetris: 1,
    '2048': 1,
    breakout: 1,
    minesweeper: 1,
    'zhen-sha': 1,
  },
  dailyDays: 2,
};

/** Progress that unlocks all 18 badges: ten rounds per game and 30 days. */
const FULLY_UNLOCKED_PROGRESS: AchievementProgress = {
  version: ACHIEVEMENT_PROGRESS_VERSION,
  plays: {
    snake: 10,
    tetris: 10,
    '2048': 10,
    breakout: 10,
    minesweeper: 10,
    'zhen-sha': 10,
  },
  dailyDays: 30,
};

/** Narrow phone viewport the wall must fit without horizontal scroll. */
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** Allowed sub-pixel slack for scroll-width and layout comparisons. */
const SCROLL_SLACK_PX = 1;

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __achievementsNetworkProbe?: NetworkProbeState;
}

interface WallBadgeSnapshot {
  readonly id: string;
  readonly state: string | null;
  readonly progress: string | null;
  readonly target: string | null;
}

interface AchievementCaseOptions {
  /**
   * Explicit skip reason for the export / import case.
   *
   * A browser that cannot drive the real download or the file chooser (the
   * WebKit entry may be restricted here) passes its own measured reason; this
   * module never guesses a browser's behaviour. The other cases always run.
   */
  readonly saveTransferSkipReason?: string;
}

interface SaveFileDocument {
  readonly format: string;
  readonly version: number;
  readonly app: string;
  readonly exportedAt: number;
  readonly keys: Record<string, string>;
}

interface CapturedSave {
  readonly filename: string;
  readonly text: string;
}

interface StoredAchievementPayload {
  readonly version?: number;
  readonly plays?: Readonly<Record<string, number>>;
  readonly dailyDays?: number;
}

/**
 * Install fetch / XMLHttpRequest / WebSocket counters before the first
 * navigation.
 *
 * The counters persist in `sessionStorage`, so a flow that navigates between
 * `#/achievements`, `#/games/...` and `#/records` measures every document, not
 * just the last one. Only calls the page's own scripts make are counted;
 * document, module and image loads go through the browser network stack. The
 * counters are exercised once by {@link verifyNetworkProbe}, so a zero cannot
 * come from a wrapper that never ran.
 */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript((storageKey) => {
    const empty = (): NetworkProbeState => ({
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    });
    const read = (): NetworkProbeState => {
      try {
        const raw = sessionStorage.getItem(storageKey);
        if (raw !== null) {
          return JSON.parse(raw) as NetworkProbeState;
        }
      } catch {
        // A context that denies sessionStorage still gets an in-document probe.
      }
      return empty();
    };

    const probe = read();
    (window as unknown as NetworkProbeWindow).__achievementsNetworkProbe = probe;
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
  }, NETWORK_PROBE_KEY);
}

function readNetworkProbe(page: Page): Promise<NetworkProbeState> {
  return page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__achievementsNetworkProbe;
    if (!probe) {
      throw new Error('the achievements network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

/** Assert no page-level fetch, XHR or WebSocket happened across the flow. */
async function expectNoNetworkCalls(page: Page, label: string): Promise<void> {
  const probe = await readNetworkProbe(page);
  expect(
    probe.fetch,
    `${label}: the app must not call fetch (${probe.urls.join(', ')})`,
  ).toBe(0);
  expect(
    probe.xhr,
    `${label}: the app must not open an XHR (${probe.urls.join(', ')})`,
  ).toBe(0);
  expect(
    probe.websocket,
    `${label}: the app must not open a WebSocket (${probe.urls.join(', ')})`,
  ).toBe(0);
}

/**
 * Exercise all three counters once, after the zero assertion, so the zeros are
 * proven to come from live wrappers rather than probes that never ran.
 */
async function verifyNetworkProbe(page: Page): Promise<void> {
  const before = await readNetworkProbe(page);
  await page.evaluate(async () => {
    await fetch('data:text/plain,achievements-network-probe').catch(
      () => undefined,
    );
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,achievements-network-probe');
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
  const after = await readNetworkProbe(page);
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

/**
 * Seed the versioned achievement progress once per context.
 *
 * The conditional write lets later navigations keep the progress the app wrote
 * (for example after a real settlement), while the first document still starts
 * from the seeded value.
 */
async function seedAchievementProgress(
  page: Page,
  progress: AchievementProgress = SEEDED_PROGRESS,
): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => {
      if (localStorage.getItem(key) === null) {
        localStorage.setItem(key, value);
      }
    },
    { key: ACHIEVEMENT_KEY, value: JSON.stringify(progress) },
  );
}

/** Replace the stored progress for a later state in the same test. */
async function replaceAchievementProgress(
  page: Page,
  progress: AchievementProgress,
): Promise<void> {
  await page.evaluate(
    ({ key, value }) => {
      localStorage.setItem(key, value);
    },
    { key: ACHIEVEMENT_KEY, value: JSON.stringify(progress) },
  );
  await page.reload();
}

function readAchievementBytes(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), ACHIEVEMENT_KEY);
}

async function readStoredAchievement(
  page: Page,
): Promise<StoredAchievementPayload> {
  const raw = await readAchievementBytes(page);
  if (raw === null) {
    throw new Error('the seeded achievement progress is missing');
  }
  return JSON.parse(raw) as StoredAchievementPayload;
}

/** Every badge node in document order, read as its data attributes. */
function readWallSnapshot(page: Page): Promise<WallBadgeSnapshot[]> {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>('li[data-testid^="achievement-"]'),
    ).map((badge) => {
      const testId = badge.getAttribute('data-testid') ?? '';
      return {
        id: testId.slice('achievement-'.length),
        state: badge.getAttribute('data-state'),
        progress: badge.getAttribute('data-progress'),
        target: badge.getAttribute('data-target'),
      };
    }),
  );
}

/**
 * Assert the wall renders exactly the catalogue evaluation of `progress`:
 * the summary count, catalogue order and every badge's state / progress /
 * target.
 */
async function expectAchievementsWall(
  page: Page,
  progress: AchievementProgress,
): Promise<void> {
  await expect(page.getByTestId('achievements-page')).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute(
    'data-route',
    'achievements',
  );
  await expect(page).toHaveTitle(ACHIEVEMENTS_TITLE);

  const unlocked = unlockedAchievementCount(progress);
  await expect(page.getByTestId('achievements-summary')).toHaveText(
    `已解锁 ${unlocked} / ${ACHIEVEMENT_TOTAL}`,
  );

  const badges = await readWallSnapshot(page);
  expect(
    badges.map((badge) => badge.id),
    'the wall must render the catalogue in order',
  ).toEqual(ACHIEVEMENT_CATALOG.map((definition) => definition.id));

  for (const evaluation of evaluateAchievements(progress)) {
    expect(
      badges.find((badge) => badge.id === evaluation.id),
      `badge ${evaluation.id} must carry its catalogue evaluation`,
    ).toEqual({
      id: evaluation.id,
      state: evaluation.unlocked ? 'unlocked' : 'locked',
      progress: String(evaluation.progress),
      target: String(evaluation.target),
    });
  }
}

interface ExpectedNextBadge {
  readonly state: 'in-progress' | 'complete';
  readonly label: string;
  readonly paragraphs: readonly string[];
}

/**
 * Expected next-badge callout content derived from the shared
 * `nextAchievement` rule, never from a copied ordering or unit table.
 */
function expectedNextBadge(progress: AchievementProgress): ExpectedNextBadge {
  const next = nextAchievement(progress);
  if (next === null) {
    const completeText = '18 枚徽章已全部解锁';
    return {
      state: 'complete',
      label: completeText,
      paragraphs: ['下一枚徽章', completeText],
    };
  }

  const remainingText = `还差 ${next.remaining} ${achievementUnitLabel(next.unit)}`;
  return {
    state: 'in-progress',
    label: `下一枚徽章：${next.definition.title}，${next.definition.condition}，${remainingText}`,
    paragraphs: [
      '下一枚徽章',
      next.definition.title,
      next.definition.condition,
      remainingText,
    ],
  };
}

/** Assert the callout shows exactly the shared next-badge wording and state. */
async function expectNextAchievement(
  page: Page,
  progress: AchievementProgress,
): Promise<void> {
  const expected = expectedNextBadge(progress);
  const block = page.getByTestId('achievement-next');
  await expect(block).toBeVisible();
  await expect(block).toHaveAttribute('data-state', expected.state);
  await expect(block).toHaveAttribute('aria-label', expected.label);

  const paragraphs = block.locator('p');
  await expect(paragraphs).toHaveCount(expected.paragraphs.length);
  for (const [index, text] of expected.paragraphs.entries()) {
    await expect(paragraphs.nth(index)).toHaveText(text);
  }
}

/** `scrollWidth - innerWidth` / `scrollWidth - clientWidth` at the viewport. */
function readHorizontalOverflow(page: Page): Promise<{
  byInnerWidth: number;
  byClientWidth: number;
}> {
  return page.evaluate(() => {
    const root = document.documentElement;
    return {
      byInnerWidth: root.scrollWidth - window.innerWidth,
      byClientWidth: root.scrollWidth - root.clientWidth,
    };
  });
}

/** Assert neither the window nor the document viewport picks up h-scroll. */
async function expectNoHorizontalScroll(
  page: Page,
  label: string,
): Promise<void> {
  const overflow = await readHorizontalOverflow(page);
  expect(
    overflow.byInnerWidth,
    `${label} must not scroll horizontally (scrollWidth - innerWidth)`,
  ).toBeLessThanOrEqual(SCROLL_SLACK_PX);
  expect(
    overflow.byClientWidth,
    `${label} must not scroll horizontally (scrollWidth - clientWidth)`,
  ).toBeLessThanOrEqual(SCROLL_SLACK_PX);
}

async function waitForViewportWidth(page: Page, width: number): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
}

/**
 * Assert the next-badge block and each of its lines fit the 320x640 viewport
 * without being clipped or overflowing the block.
 */
async function expectNextBadgeReadable(
  page: Page,
  progress: AchievementProgress,
): Promise<void> {
  const expected = expectedNextBadge(progress);
  const block = page.getByTestId('achievement-next');
  await expect(block).toBeVisible();

  const layout = await page.evaluate(() => {
    const element = document.querySelector<HTMLElement>(
      '[data-testid="achievement-next"]',
    );
    if (element === null) {
      throw new Error('the achievement-next block is missing');
    }
    const blockRect = element.getBoundingClientRect();
    const paragraphs = Array.from(
      element.querySelectorAll<HTMLElement>('p'),
    ).map((paragraph) => {
      const rect = paragraph.getBoundingClientRect();
      const style = getComputedStyle(paragraph);
      return {
        text: (paragraph.textContent ?? '').trim(),
        visible:
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0,
        overflow: paragraph.scrollWidth - paragraph.clientWidth,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      };
    });
    return {
      viewportWidth: window.innerWidth,
      left: blockRect.left,
      right: blockRect.right,
      top: blockRect.top,
      bottom: blockRect.bottom,
      width: blockRect.width,
      height: blockRect.height,
      overflow: element.scrollWidth - element.clientWidth,
      paragraphs,
    };
  });

  expect(layout.viewportWidth).toBe(NARROW_VIEWPORT.width);
  expect(layout.width).toBeGreaterThan(0);
  expect(layout.height).toBeGreaterThan(0);
  expect(layout.left).toBeGreaterThanOrEqual(-SCROLL_SLACK_PX);
  expect(layout.right).toBeLessThanOrEqual(
    layout.viewportWidth + SCROLL_SLACK_PX,
  );
  expect(layout.overflow).toBeLessThanOrEqual(SCROLL_SLACK_PX);
  expect(layout.paragraphs.map((paragraph) => paragraph.text)).toEqual(
    expected.paragraphs,
  );
  for (const paragraph of layout.paragraphs) {
    expect(paragraph.visible, `"${paragraph.text}" must stay readable`).toBe(
      true,
    );
    expect(paragraph.overflow).toBeLessThanOrEqual(SCROLL_SLACK_PX);
    expect(paragraph.left).toBeGreaterThanOrEqual(layout.left - SCROLL_SLACK_PX);
    expect(paragraph.right).toBeLessThanOrEqual(
      layout.right + SCROLL_SLACK_PX,
    );
    expect(paragraph.top).toBeGreaterThanOrEqual(layout.top - SCROLL_SLACK_PX);
    expect(paragraph.bottom).toBeLessThanOrEqual(
      layout.bottom + SCROLL_SLACK_PX,
    );
  }
}

/** The `成就 n/m` line the catalogue evaluates for one game. */
function expectedCardLine(
  gameId: AchievementGameId,
  progress: AchievementProgress,
): string {
  const evaluations = evaluateAchievements(progress);
  const definitions = ACHIEVEMENT_CATALOG.filter(
    (definition) => definition.gameId === gameId,
  );
  const unlocked = definitions.filter(
    (definition) =>
      evaluations.find((evaluation) => evaluation.id === definition.id)
        ?.unlocked === true,
  ).length;
  return `成就 ${unlocked}/${definitions.length}`;
}

/** Every tracked card projects the seeded progress; no extra card line exists. */
async function expectLobbyCards(
  page: Page,
  progress: AchievementProgress,
): Promise<void> {
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
  await expect(
    page.locator('[data-testid^="game-card-achievements-"]'),
  ).toHaveCount(ACHIEVEMENT_GAME_IDS.length);

  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    await expect(
      page.getByTestId(`game-card-achievements-${gameId}`),
      `${gameId} must project the seeded progress`,
    ).toHaveText(expectedCardLine(gameId, progress));
  }

  await expect(page.getByTestId('game-card-achievements-blank')).toHaveCount(0);
}

/**
 * Build the clean import context from the running project.
 *
 * The transfer case's context B is outside the built-in `page` fixture, so it
 * repeats the project's base URL and device flags itself; `storageState` is
 * deliberately omitted because context B must start empty.
 */
function cleanContextOptions(): BrowserContextOptions {
  const use = test.info().project.use;
  const baseURL = use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('the Playwright project must define a baseURL');
  }

  const options: BrowserContextOptions = { baseURL };
  if (use.viewport) {
    options.viewport = use.viewport;
  }
  if (typeof use.deviceScaleFactor === 'number') {
    options.deviceScaleFactor = use.deviceScaleFactor;
  }
  if (typeof use.isMobile === 'boolean') {
    options.isMobile = use.isMobile;
  }
  if (typeof use.hasTouch === 'boolean') {
    options.hasTouch = use.hasTouch;
  }
  if (typeof use.userAgent === 'string') {
    options.userAgent = use.userAgent;
  }
  if (typeof use.reducedMotion === 'string') {
    options.reducedMotion = use.reducedMotion;
  }
  if (typeof use.locale === 'string') {
    options.locale = use.locale;
  }
  if (typeof use.colorScheme === 'string') {
    options.colorScheme = use.colorScheme;
  }
  if (use.serviceWorkers === 'allow' || use.serviceWorkers === 'block') {
    options.serviceWorkers = use.serviceWorkers;
  }
  return options;
}

/** Click 「导出存档」 and read the real browser download as text. */
async function captureExportDownload(page: Page): Promise<CapturedSave> {
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('save-export').click();
  const download = await downloadPromise;
  expect(await download.failure()).toBeNull();

  const downloadPath = await download.path();
  if (downloadPath === null) {
    throw new Error('the save export download has no local path');
  }
  return {
    filename: download.suggestedFilename(),
    text: readFileSync(downloadPath, 'utf8'),
  };
}

/** Select one file through the records page's hidden file input. */
async function importSaveFile(
  page: Page,
  filename: string,
  text: string,
): Promise<void> {
  await page.setInputFiles('[data-testid="save-import-input"]', {
    name: filename,
    mimeType: 'application/json',
    buffer: Buffer.from(text, 'utf8'),
  });
}

export function defineAchievementCases(
  options: AchievementCaseOptions = {},
): void {
  const saveTransferSkipReason = options.saveTransferSkipReason;

  test.describe('achievements wall', () => {
    test('seeds the wall from the catalogue and enters it from the records page', async ({
      page,
    }) => {
      await installNetworkProbe(page);
      await seedAchievementProgress(page);

      // A direct first open already projects the seeded progress.
      await page.goto(`/${ACHIEVEMENTS_HASH}`);
      await expectAchievementsWall(page, SEEDED_PROGRESS);

      // The records action area is one of two entries into the wall; the lobby
      // hero holds the other one.
      await openRecords(page);
      const entry = page.getByTestId('enter-achievements');
      await expect(entry).toBeVisible();
      await expect(entry).toHaveAttribute('href', ACHIEVEMENTS_HASH);
      await expect(entry).toHaveText('成就墙');

      await entry.click();
      await expectAchievementsWall(page, SEEDED_PROGRESS);
      expect(new URL(page.url()).hash).toBe(ACHIEVEMENTS_HASH);

      // Returning home shows the same progress on all six tracked cards.
      await page.getByTestId('achievements-home').click();
      await expectLobbyCards(page, SEEDED_PROGRESS);

      await expectNoNetworkCalls(page, 'the seeded wall and lobby flow');
      await verifyNetworkProbe(page);
    });

    test('counts one real Zhen Sha settlement into the wall', async ({
      page,
    }) => {
      await installNetworkProbe(page);
      await seedAchievementProgress(page);

      // The debug route keeps the documented default seed and `playFixedWin`
      // drives absolute ticks, so the duel and its settlement are fixed.
      await openDebugGame(page);
      const before = await readStoredAchievement(page);
      expect(before.plays?.['zhen-sha']).toBe(0);

      const state = await playFixedWin(page);
      expect(state.status).toBe('won');
      expect(state.seed).toBe(DEFAULT_DEBUG_SEED);
      expect(state.settlement).not.toBeNull();

      // The real settlement writes both the achievements and the report
      // history through the shared settlement seam; editing storage alone
      // could not leave the history entry behind.
      const after = await readStoredAchievement(page);
      expect(after.plays?.['zhen-sha']).toBe(1);
      expect(after.dailyDays).toBe(SEEDED_DAILY_DAYS);
      const history = await readHistory(page);
      expect(
        history?.entries.some((entry) => entry.card.gameId === 'zhen-sha'),
      ).toBe(true);

      await page.goto(`/${ACHIEVEMENTS_HASH}`);
      await expectAchievementsWall(page, SETTLED_PROGRESS);
      await expect(
        page.getByTestId('achievement-zhen-sha.first'),
      ).toHaveAttribute('data-state', 'unlocked');
      await expect(
        page.getByTestId('achievement-zhen-sha.first'),
      ).toHaveAttribute('data-progress', '1');

      await expectNoNetworkCalls(page, 'the real settlement flow');
      await verifyNetworkProbe(page);
    });

    test('restores the same wall and progress bytes after a save export / import', async ({
      browser,
      page,
    }) => {
      if (saveTransferSkipReason !== undefined) {
        test.skip(true, saveTransferSkipReason);
      }
      test.slow();

      await installNetworkProbe(page);
      await seedAchievementProgress(page);
      await seedHistory(page);

      await page.goto(`/${ACHIEVEMENTS_HASH}`);
      await expectAchievementsWall(page, SEEDED_PROGRESS);
      const beforeSnapshot = await readWallSnapshot(page);
      const beforeBytes = await readAchievementBytes(page);
      if (beforeBytes === null) {
        throw new Error('the seeded achievement progress is missing');
      }

      await openRecords(page);
      await expect(page.getByTestId('records-entry').first()).toBeVisible();
      const saved = await captureExportDownload(page);
      expect(saved.filename).toMatch(
        /^playground-arcade-save-\d{8}-\d{6}\.json$/,
      );
      const save = JSON.parse(saved.text) as SaveFileDocument;
      expect(save.keys[ACHIEVEMENT_KEY]).toBe(beforeBytes);
      expect(
        await readAchievementBytes(page),
        'exporting must not rewrite the achievement progress',
      ).toBe(beforeBytes);

      const contextB = await browser.newContext(cleanContextOptions());
      const pageB = await contextB.newPage();
      const pageErrors: string[] = [];
      pageB.on('pageerror', (error) => pageErrors.push(error.message));
      try {
        await installNetworkProbe(pageB);
        await openRecords(pageB);
        await expect(pageB.getByTestId('records-empty')).toBeVisible();
        expect(
          await pageB.evaluate(() => localStorage.length),
          'context B must start with empty storage',
        ).toBe(0);

        const keyCount = Object.keys(save.keys).length;
        await importSaveFile(pageB, saved.filename, saved.text);
        const dialog = pageB.getByRole('alertdialog');
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText(
          `将用存档里的 ${keyCount} 个键整份覆盖本机数据`,
        );
        await pageB.getByTestId('save-import-confirm').click();
        await expect(pageB.getByTestId('save-import-status')).toHaveText(
          `已导入 ${keyCount} 个键`,
        );
        await expect(pageB.getByTestId('save-import-overlay')).toHaveCount(0);

        await pageB.goto(`/${ACHIEVEMENTS_HASH}`);
        await expectAchievementsWall(pageB, SEEDED_PROGRESS);
        expect(
          await readWallSnapshot(pageB),
          'the imported wall must equal the pre-export wall',
        ).toEqual(beforeSnapshot);
        const afterBytes = await readAchievementBytes(pageB);
        expect(afterBytes).toBe(beforeBytes);
        expect(afterBytes).toBe(save.keys[ACHIEVEMENT_KEY]);

        await expectNoNetworkCalls(page, 'context A export');
        await expectNoNetworkCalls(
          pageB,
          'context B import and achievements readback',
        );
        await verifyNetworkProbe(page);
        await verifyNetworkProbe(pageB);
        expect(pageErrors, 'context B must not throw').toEqual([]);
      } finally {
        await contextB.close();
      }
    });

    test('renders the next badge with shared wording, complete state and no narrow overflow', async ({
      page,
    }) => {
      await installNetworkProbe(page);
      await seedAchievementProgress(page);

      await page.goto(`/${ACHIEVEMENTS_HASH}`);
      await expectAchievementsWall(page, SEEDED_PROGRESS);
      await expectNextAchievement(page, SEEDED_PROGRESS);

      // Pin the shared rule's seeded answer: snake's ten-round badge is one
      // round away and precedes the other one-away badges in catalogue order.
      const seededNext = nextAchievement(SEEDED_PROGRESS);
      expect(seededNext?.definition.id).toBe('snake.ten');
      expect(seededNext?.definition.title).toBe('贪食蛇·十局');
      expect(seededNext?.definition.condition).toBe('在「贪食蛇」完成 10 局');
      expect(seededNext?.remaining).toBe(1);
      expect(seededNext?.unit).toBe('rounds');
      expect(achievementUnitLabel(seededNext?.unit ?? 'rounds')).toBe('局');

      // 320x640: no horizontal scroll, and every line of the block stays
      // visible inside both the block and the viewport.
      await page.setViewportSize(NARROW_VIEWPORT);
      await waitForViewportWidth(page, NARROW_VIEWPORT.width);
      await expectNoHorizontalScroll(
        page,
        'the 320x640 achievements wall next badge',
      );
      await expectNextBadgeReadable(page, SEEDED_PROGRESS);

      // The shared rule switches to the days unit for a daily badge.
      await replaceAchievementProgress(page, DAILY_NEXT_PROGRESS);
      await expectAchievementsWall(page, DAILY_NEXT_PROGRESS);
      await expectNextAchievement(page, DAILY_NEXT_PROGRESS);
      const dailyNext = nextAchievement(DAILY_NEXT_PROGRESS);
      expect(dailyNext?.definition.id).toBe('daily-3');
      expect(dailyNext?.definition.title).toBe('三日打卡');
      expect(dailyNext?.remaining).toBe(1);
      expect(dailyNext?.unit).toBe('days');
      expect(achievementUnitLabel(dailyNext?.unit ?? 'rounds')).toBe('天');
      await expectNoHorizontalScroll(
        page,
        'the 320x640 achievements wall daily next badge',
      );
      await expectNextBadgeReadable(page, DAILY_NEXT_PROGRESS);

      // All 18 badges unlocked: complete state, no remaining wording, and the
      // complete block still fits the 320x640 viewport.
      await replaceAchievementProgress(page, FULLY_UNLOCKED_PROGRESS);
      await expectAchievementsWall(page, FULLY_UNLOCKED_PROGRESS);
      await expectNextAchievement(page, FULLY_UNLOCKED_PROGRESS);
      const complete = page.getByTestId('achievement-next');
      await expect(complete).toHaveAttribute('data-state', 'complete');
      await expect(complete).toContainText('18 枚徽章已全部解锁');
      await expect(complete).not.toContainText('还差');
      await expectNoHorizontalScroll(
        page,
        'the 320x640 complete achievements wall',
      );
      await expectNextBadgeReadable(page, FULLY_UNLOCKED_PROGRESS);

      await expectNoNetworkCalls(page, 'the next-badge wall flow');
      await verifyNetworkProbe(page);
    });

    test('clearing the report history leaves achievement progress and the wall untouched', async ({
      page,
    }) => {
      await installNetworkProbe(page);
      await seedAchievementProgress(page);
      await seedHistory(page);

      await page.goto(`/${ACHIEVEMENTS_HASH}`);
      await expectAchievementsWall(page, SEEDED_PROGRESS);
      const beforeSnapshot = await readWallSnapshot(page);
      const beforeBytes = await readAchievementBytes(page);
      if (beforeBytes === null) {
        throw new Error('the seeded achievement progress is missing');
      }

      await openRecords(page);
      await expect(page.getByTestId('records-entry').first()).toBeVisible();
      await page.getByTestId('records-clear').click();
      await expect(page.getByTestId('records-empty')).toBeVisible();
      await expect(page.getByTestId('records-entry')).toHaveCount(0);
      expect(
        await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY),
        'clearing the records removes only the report-history key',
      ).toBeNull();
      expect(
        await readAchievementBytes(page),
        'clearing the records must not touch achievement progress',
      ).toBe(beforeBytes);

      await page.goto(`/${ACHIEVEMENTS_HASH}`);
      await expectAchievementsWall(page, SEEDED_PROGRESS);
      expect(
        await readWallSnapshot(page),
        'the wall must stay identical after the records were cleared',
      ).toEqual(beforeSnapshot);
      expect(await readAchievementBytes(page)).toBe(beforeBytes);

      await expectNoNetworkCalls(page, 'clearing the report history');
      await verifyNetworkProbe(page);
    });
  });
}
