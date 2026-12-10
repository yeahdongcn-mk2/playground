import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Desktop Chromium acceptance for the two achievements surfaces #969 wired into
 * the shipped shell: the「成就墙」entry in the records action area and the
 * per-card `成就 n/2` line on the six tracked lobby cards.
 *
 * `tests/unit/records-page.test.ts`, `tests/unit/hub.test.ts` and
 * `src/app/app.test.ts` pin the markup and the single-read contract in
 * isolation, and `tests/e2e/achievements-page.spec.ts` proves the wall itself.
 * This case is the browser-level proof that the real entry point reaches the
 * wall and that the lobby reads the seeded local progress: click `#/records`
 * →「成就墙」→`#/achievements`, return to the lobby, and compare every card
 * line with the seeded plays (0/2, 1/2 and 2/2) at 1440x1000 and 320x640 while
 * the blank card and the placeholder card keep no count and every full card
 * keeps its 「最近游玩」row. The whole flow stays offline (zero fetch / XHR /
 * WebSocket) and never scrolls horizontally.
 *
 * The WebKit and Pixel 7 projects keep their existing suites; only the desktop
 * Chromium project runs this file, so its name carries no `.mobile` /
 * `.webkit` marker.
 */

/** First screen of the flow: the records page owns the entry. */
const RECORDS_HASH = '#/records';

/** Canonical achievements wall hash from `src/app/router.ts`. */
const ACHIEVEMENTS_HASH = '#/achievements';

/** Document title the shell appends to the achievements page title. */
const ACHIEVEMENTS_TITLE = '成就墙 · Playground Arcade';

/** Namespaced app key the lobby projects the per-game summary from. */
const ACHIEVEMENT_PROGRESS_KEY = 'playground:v1:achievement.progress';

/** The six games with a two-badge pair; the canvas demo (`blank`) has none. */
const TRACKED_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;
type TrackedGameId = (typeof TRACKED_GAME_IDS)[number];

/**
 * Progress seeded before the app boots.
 *
 * The counts deliberately cover all three rendered summaries: 0 plays → 0/2,
 * 1..9 plays → 1/2 and 10+ plays → 2/2. `dailyDays` is part of the stored
 * contract but has no per-game card line.
 */
const SEEDED_PLAYS: Readonly<Record<TrackedGameId, number>> = {
  snake: 0,
  tetris: 1,
  '2048': 1,
  breakout: 10,
  minesweeper: 0,
  'zhen-sha': 10,
};

const DESKTOP_VIEWPORT = { width: 1440, height: 1000 } as const;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** Allowed sub-pixel slack for a scroll-width comparison. */
const SCROLL_SLACK_PX = 1;

interface NetworkCounters {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface ProbeWindow extends Window {
  __achievementsEntryNetworkProbe?: NetworkCounters;
}

/**
 * Count fetch / XHR / WebSocket calls made by the page.
 *
 * The wrappers are installed before the first navigation and only observe the
 * app's own calls; document, module and image loads go through the browser
 * network stack and are not counted. `tests/e2e/achievements-page.spec.ts`
 * and `tests/e2e/challenge-cases.ts` use the same probe shape, so a zero here
 * means the flow really stayed offline instead of a wrapper that never ran.
 */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const network: NetworkCounters = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as ProbeWindow).__achievementsEntryNetworkProbe = network;

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      network.fetch += 1;
      network.urls.push(String(input));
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
      network.xhr += 1;
      network.urls.push(String(url));
      Reflect.apply(originalOpen, this, [method, url, async, username, password]);
    } as typeof XMLHttpRequest.prototype.open;

    const NativeWebSocket = window.WebSocket;
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        network.websocket += 1;
        network.urls.push(String(args[0]));
        return Reflect.construct(target, args);
      },
    });
  });
}

/** Seed the versioned achievement progress before the app boots. */
async function seedAchievementProgress(page: Page): Promise<void> {
  await page.addInitScript(
    ({ key, plays }) => {
      localStorage.setItem(
        key,
        JSON.stringify({ version: 1, plays, dailyDays: 0 }),
      );
    },
    { key: ACHIEVEMENT_PROGRESS_KEY, plays: SEEDED_PLAYS },
  );
}

function readNetwork(page: Page): Promise<NetworkCounters> {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow)
      .__achievementsEntryNetworkProbe;
    if (!probe) {
      throw new Error('the achievements entry network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

/** The `成就 n/2` text the seeded plays must render for one game. */
function expectedProgressText(plays: number): string {
  const unlocked = (plays >= 1 ? 1 : 0) + (plays >= 10 ? 1 : 0);
  return `成就 ${unlocked}/2`;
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
      // `innerWidth` includes a classic scrollbar while `clientWidth` excludes
      // it. Headless Chromium hides scrollbars so both match today; comparing
      // both keeps the no-horizontal-scroll claim honest in a headed run too.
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
 * Every tracked card must show the seeded summary, the blank card and the
 * placeholder card must show no achievement line at all, and the six-card
 * total must not be inflated by a stray seventh line.
 */
async function expectLobbyProgress(page: Page): Promise<void> {
  await expect(
    page.locator('[data-testid^="game-card-achievements-"]'),
  ).toHaveCount(TRACKED_GAME_IDS.length);

  for (const gameId of TRACKED_GAME_IDS) {
    await expect(
      page.getByTestId(`game-card-achievements-${gameId}`),
      `${gameId} must project the seeded progress`,
    ).toHaveText(expectedProgressText(SEEDED_PLAYS[gameId]));
  }

  // `blank` is a game card without a badge pair; the trailing grid article is
  // the「更多游戏」placeholder, not a real game.
  await expect(page.getByTestId('game-card-achievements-blank')).toHaveCount(0);
  await expect(
    page.locator(
      '.game-card--placeholder [data-testid^="game-card-achievements-"]',
    ),
  ).toHaveCount(0);
}

/** The achievement line must not have replaced the existing last-played row. */
async function expectLobbyLastPlayedRows(page: Page): Promise<void> {
  const cardIds: readonly string[] = [...TRACKED_GAME_IDS, 'blank'];
  for (const gameId of cardIds) {
    const row = page.getByTestId(`game-card-last-played-${gameId}`);
    await expect(row, `${gameId} must keep its last-played row`).toBeVisible();
    await expect(row).toContainText('最近游玩');
  }
}

test('enters the achievements wall from records and projects the seeded progress on the lobby cards', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await installNetworkProbe(page);
  await seedAchievementProgress(page);

  // 1. The records action area owns the entry into the wall.
  await page.goto(`/${RECORDS_HASH}`);
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'records');

  const entry = page.getByTestId('enter-achievements');
  await expect(entry).toBeVisible();
  await expect(entry).toHaveAttribute('href', ACHIEVEMENTS_HASH);
  await expect(entry).toHaveText('成就墙');
  await expectNoHorizontalScroll(
    page,
    'the 1440x1000 records action area',
  );

  // 2. The entry really reaches the lazily loaded wall.
  await entry.click();
  await expect(page.getByTestId('achievements-page')).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute(
    'data-route',
    'achievements',
  );
  await expect(page).toHaveTitle(ACHIEVEMENTS_TITLE);
  expect(new URL(page.url()).hash).toBe(ACHIEVEMENTS_HASH);

  // 3. The wall's own home link returns to the shell lobby.
  await page.getByTestId('achievements-home').click();
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
  await expect(page.getByTestId('game-card-zhen-sha')).toBeVisible();

  await expectLobbyProgress(page);
  await expectLobbyLastPlayedRows(page);
  await expectNoHorizontalScroll(page, 'the 1440x1000 lobby cards');

  // 4. The same entry and the same card lines hold at the 320x640 minimum.
  await page.setViewportSize(NARROW_VIEWPORT);
  await waitForViewportWidth(page, NARROW_VIEWPORT.width);
  await expectLobbyProgress(page);
  await expectNoHorizontalScroll(page, 'the 320x640 lobby cards');

  await page.getByTestId('enter-records').click();
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'records');
  await expect(entry).toBeVisible();
  await expectNoHorizontalScroll(
    page,
    'the 320x640 records action area',
  );

  await entry.click();
  await expect(page.getByTestId('achievements-page')).toBeVisible();

  // 5. The whole records -> wall -> lobby -> records -> wall flow stayed away
  // from the network.
  const network = await readNetwork(page);
  expect(
    network.fetch,
    `the achievements entry flow must not call fetch (${network.urls.join(', ')})`,
  ).toBe(0);
  expect(
    network.xhr,
    `the achievements entry flow must not open an XHR (${network.urls.join(', ')})`,
  ).toBe(0);
  expect(
    network.websocket,
    `the achievements entry flow must not open a WebSocket (${network.urls.join(', ')})`,
  ).toBe(0);

  // Exercise the counters once so the zeros cannot come from a dead wrapper.
  // The WebSocket constructor has no side-effect-free positive control (same
  // as achievements-page.spec.ts) and is covered only by the zero above.
  await page.evaluate(async () => {
    await fetch('data:text/plain,achievements-entry-probe').catch(
      () => undefined,
    );
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,achievements-entry-probe');
    } catch {
      // Counting happens in `open`; a platform rejecting the data: URL still
      // proves the wrapper ran.
    }
  });
  const control = await readNetwork(page);
  expect(control.fetch, 'the fetch probe must count the self-test fetch').toBe(
    1,
  );
  expect(control.xhr, 'the XHR probe must count the self-test open').toBe(1);
});
