import type { Page } from '@playwright/test';
import { dailyPlanFor } from '../../src/share/daily';
import { expect, test } from './fixtures';

/**
 * Offline closed loop for the installable shell (Issue #872 work0-0).
 *
 * The shared module first proves the online warm-up the issue asks for: `/`,
 * every one of the six game routes and `#/daily` are visited once, the service
 * worker is awaited through `navigator.serviceWorker.ready`, and an online
 * reload leaves the document controlled. Only then does each case cut the
 * network and cold-start a route from the cache.
 *
 * The fixed clock is local noon UTC on `2026-12-08`, the shared rotation's
 * Zhen Sha day. The date key is read from the real `dailyPlanFor` helper
 * instead of a copied rotation table, so the cases cannot drift from the
 * production calendar.
 *
 * Every case asserts the same offline contract: `navigator.onLine` is false, a
 * service worker still controls the document, the current cache name read
 * online from `/pwa-build.json` is the only cache, the precache entries (and
 * explicitly `phaser`, `snake` and `zhen-sha` chunks) are present, and neither
 * a `/ws` cache entry nor `caches.match('/ws')` exists. The offline online
 * room case only proves the degradation notice; recovery is out of scope.
 *
 * Three entries wire this module in: `pwa-offline.spec.ts` (desktop
 * Chromium), `pwa-offline.mobile.spec.ts` (Pixel 7 / `mobile`) and
 * `pwa-offline.mobile.webkit.spec.ts` (`mobile-webkit`). None of them may copy
 * a test or assertion, so the three projects cannot drift apart.
 */

/** Rotation day whose `dailyPlanFor` result must be Zhen Sha. */
const DAILY_DATE = '2026-12-08';
/** Local noon UTC, so the date key cannot move across midnight. */
const FIXED_TIME = new Date(`${DAILY_DATE}T12:00:00Z`);
const DAILY_GAME_ID = 'zhen-sha';
const DAILY_GAME_TITLE = '镇煞';
const DAILY_START_HREF = `#/games/${DAILY_GAME_ID}?daily=${DAILY_DATE}`;

/** Upper bound for registration and for a cached reload navigation. */
const SERVICE_WORKER_TIMEOUT_MS = 20_000;
/** Upper bound for mounting one game from the cache. */
const GAME_TIMEOUT_MS = 30_000;
/** Room for the warm-up plus a full offline cold start per case. */
const TEST_TIMEOUT_MS = 180_000;

/** The six playable games and the root element each one mounts. */
interface GameEntry {
  readonly id: string;
  readonly title: string;
  readonly rootTestId: string;
  readonly engine: 'phaser' | 'dom';
}

const PHASER_GAME: GameEntry = {
  id: 'breakout',
  title: '打砖块',
  rootTestId: 'breakout-game',
  engine: 'phaser',
};
const DOM_GAME: GameEntry = {
  id: 'minesweeper',
  title: '扫雷',
  rootTestId: 'minesweeper-game',
  engine: 'dom',
};

const GAMES: readonly GameEntry[] = [
  { id: 'snake', title: '贪食蛇', rootTestId: 'snake-game', engine: 'phaser' },
  { id: 'tetris', title: '俄罗斯方块', rootTestId: 'tetris-game', engine: 'phaser' },
  { id: '2048', title: '2048', rootTestId: '2048-game', engine: 'phaser' },
  PHASER_GAME,
  DOM_GAME,
  { id: 'zhen-sha', title: '镇煞', rootTestId: 'zhen-sha-game', engine: 'dom' },
];

/**
 * Guard the fixture before driving a browser: the fixed date must still
 * rotate to Zhen Sha according to the production helper.
 */
const DAILY_PLAN = dailyPlanFor(DAILY_DATE);
if (!DAILY_PLAN.ok) {
  throw new Error(`the fixed daily date must resolve: ${DAILY_PLAN.code}`);
}
if (DAILY_PLAN.gameId !== DAILY_GAME_ID) {
  throw new Error(
    `the fixed daily date must rotate to ${DAILY_GAME_ID}, got ${DAILY_PLAN.gameId}`,
  );
}

/** The two values the online warm-up reads from `/pwa-build.json`. */
interface PwaBuildInfo {
  readonly cacheName: string;
  readonly precache: readonly string[];
}

type OfflineSession = PwaBuildInfo;

/**
 * Wait for the page's active service worker.
 *
 * `navigator.serviceWorker.ready` never rejects on its own, so racing it with a
 * timer turns a silent registration failure into a readable error at the
 * exact step instead of a test timeout.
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
          () => reject(new Error(`service worker was not ready within ${timeoutMs} ms`)),
          timeoutMs,
        );
      }),
    ]);
  }, SERVICE_WORKER_TIMEOUT_MS);
}

/** Install the fixed clock before the first navigation and each cold start. */
async function installFixedClock(page: Page): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
}

/**
 * Read the generated build metadata while online.
 *
 * `page.request` bypasses the page's service worker, so this read cannot add
 * `/pwa-build.json` to the cache that the offline cache assertions inspect.
 */
async function readPwaBuildInfo(page: Page): Promise<PwaBuildInfo> {
  const url = new URL('/pwa-build.json', page.url()).toString();
  const response = await page.request.get(url);
  expect(response.ok(), 'the online warm-up must read /pwa-build.json').toBe(true);
  const payload: unknown = await response.json();
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('/pwa-build.json must be a JSON object');
  }
  const record = payload as { cacheName?: unknown; precache?: unknown };
  if (typeof record.cacheName !== 'string' || record.cacheName === '') {
    throw new Error('/pwa-build.json must carry a non-empty cacheName');
  }
  if (!Array.isArray(record.precache)) {
    throw new Error('/pwa-build.json must carry a precache array');
  }
  const entries: unknown[] = record.precache;
  const precache = entries.filter((entry): entry is string => typeof entry === 'string');
  if (precache.length !== entries.length) {
    throw new Error('/pwa-build.json precache entries must all be strings');
  }
  return { cacheName: record.cacheName, precache };
}

/** Fail when the shell painted a route error instead of the requested screen. */
async function expectNoRouteFailure(page: Page): Promise<void> {
  await expect(page.locator('.route-error')).toHaveCount(0);
  await expect(page.locator('#view [data-action="retry"]')).toHaveCount(0);
}

/**
 * Online warm-up: `/`, every game route and `#/daily` are visited once, the
 * worker is awaited, and an online reload proves the document is controlled.
 * Returns the cache name and manifest read from the online build metadata.
 */
async function warmUpControlledApp(page: Page): Promise<OfflineSession> {
  await installFixedClock(page);
  await page.goto('/');
  await waitForServiceWorkerReady(page);
  const buildInfo = await readPwaBuildInfo(page);

  // The install precaches the shell before activation, so this reload only
  // proves control; it does not create the cache.
  await page.reload({ timeout: SERVICE_WORKER_TIMEOUT_MS });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      message: 'a reload must leave the page controlled by the service worker',
      timeout: SERVICE_WORKER_TIMEOUT_MS,
    })
    .toBe(true);

  for (const game of GAMES) {
    await page.goto(`/#/games/${game.id}`);
    await expect(page.getByTestId(game.rootTestId)).toBeVisible({ timeout: GAME_TIMEOUT_MS });
    await expectNoRouteFailure(page);
  }

  await page.goto('/#/daily');
  await expect(page.getByTestId('daily-page')).toBeVisible({ timeout: GAME_TIMEOUT_MS });
  await expectNoRouteFailure(page);

  // Leave the warmed page on the hub; each case starts offline from here.
  await page.goto('/');
  await expect(page.getByTestId('enter-daily')).toBeVisible();

  return { cacheName: buildInfo.cacheName, precache: buildInfo.precache };
}

/**
 * Cold-start a route while the context is offline.
 *
 * `about:blank` forces the next `goto` to be a full document navigation, so
 * the shell's offline fallback is exercised instead of an in-page hash change.
 * The navigation response must come from the service worker, not the network.
 */
async function openOfflineRoute(page: Page, hash: string): Promise<void> {
  await installFixedClock(page);
  await page.goto('about:blank');
  const response = await page.goto(`/${hash}`, { timeout: SERVICE_WORKER_TIMEOUT_MS });
  if (response === null) {
    throw new Error(`offline navigation to ${hash} returned no response`);
  }
  expect(
    response.fromServiceWorker(),
    `the offline document at ${hash} must be served by the service worker`,
  ).toBe(true);
}

/**
 * Assert the shared offline contract every case records: the browser is
 * offline, a worker controls the document, exactly the build's cache exists,
 * the precache URL set is complete, and no `/ws` response was ever cached.
 */
async function expectOfflineCacheContract(page: Page, session: OfflineSession): Promise<void> {
  test.info().annotations.push({
    type: 'pwa-cache',
    description: session.cacheName,
  });

  await expect.poll(() => page.evaluate(() => navigator.onLine), {
    message: 'the browser must report itself offline',
  }).toBe(false);

  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      message: 'an offline document must stay controlled by the service worker',
      timeout: SERVICE_WORKER_TIMEOUT_MS,
    })
    .toBe(true);

  const cacheNames = await page.evaluate(() => caches.keys());
  expect(cacheNames, 'only the current build cache may exist').toEqual([session.cacheName]);

  const cacheUrls = await page.evaluate(async (cacheName) => {
    const cache = await caches.open(cacheName);
    const requests = await cache.keys();
    return requests.map((request) => new URL(request.url).pathname);
  }, session.cacheName);

  for (const precached of session.precache) {
    expect(cacheUrls, `the cache must contain precached ${precached}`).toContain(precached);
  }
  for (const fragment of ['/index.html', 'phaser', 'snake', 'zhen-sha']) {
    expect(
      cacheUrls.some((url) => url.includes(fragment)),
      `the cache must include a ${fragment} entry`,
    ).toBe(true);
  }
  expect(
    cacheUrls.filter((url) => url === '/ws' || url.startsWith('/ws?')),
    'the cache must not store a /ws entry',
  ).toEqual([]);
  expect(
    await page.evaluate(async () => (await caches.match('/ws')) === undefined),
    'caches.match("/ws") must not resolve to a cached response',
  ).toBe(true);
}

/**
 * Assert the game mounted its opening layer, not a loading or error screen.
 * The six games differ in how they expose READY, so this keeps one switch and
 * never re-implements game rules.
 */
async function expectGameOpening(page: Page, game: GameEntry): Promise<void> {
  const root = page.getByTestId(game.rootTestId);
  await expect(root).toBeVisible({ timeout: GAME_TIMEOUT_MS });
  await expectNoRouteFailure(page);
  await expect(root).not.toHaveAttribute('data-status', 'loading');

  switch (game.id) {
    case 'snake':
      await expect(page.locator('[data-testid="snake-board"] canvas')).toBeVisible({
        timeout: GAME_TIMEOUT_MS,
      });
      await expect(page.getByTestId('overlay-title')).toHaveText('吃掉果实，别撞墙');
      break;
    case 'tetris':
      await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible({
        timeout: GAME_TIMEOUT_MS,
      });
      await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
      break;
    case '2048':
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible({
        timeout: GAME_TIMEOUT_MS,
      });
      await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
      break;
    case 'breakout':
      await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible({
        timeout: GAME_TIMEOUT_MS,
      });
      await expect(page.getByTestId('overlay-title')).toHaveText('击碎整面砖墙');
      break;
    case 'minesweeper': {
      await expect(page.getByTestId('minesweeper-board')).toBeVisible({
        timeout: GAME_TIMEOUT_MS,
      });
      const cells = page.locator('[data-testid^="cell-"]');
      await expect(cells.first()).toBeVisible();
      expect(
        await cells.count(),
        `${game.title} must render its board cells`,
      ).toBeGreaterThan(0);
      break;
    }
    case 'zhen-sha':
      await expect(page.getByTestId('zhen-sha-canvas')).toBeVisible({ timeout: GAME_TIMEOUT_MS });
      await expect(page.getByTestId('tutorial-hint')).toBeVisible();
      await expect(page.getByTestId('overlay')).toBeHidden();
      break;
    default:
      throw new Error(`unknown offline game ${game.id}`);
  }

  if (game.engine === 'phaser') {
    await expect(
      page.getByTestId('overlay').getByRole('button', { name: '开始游戏' }),
    ).toBeVisible();
  }
}

export function definePwaOfflineCases(): void {
  // Local noon plus a pinned UTC zone keeps the `2026-12-08` date key stable
  // on every CI host, so `dailyPlanFor` keeps selecting Zhen Sha.
  test.use({ timezoneId: 'UTC' });

  test('offline shell renders the hub title and all six game cards', async ({
    page,
    context,
  }) => {
    test.setTimeout(TEST_TIMEOUT_MS);
    const session = await warmUpControlledApp(page);
    try {
      await context.setOffline(true);
      await openOfflineRoute(page, '');
      await expectOfflineCacheContract(page, session);
      await expectNoRouteFailure(page);

      await expect(page.getByRole('heading', { level: 1, name: /街机厅开场/ })).toBeVisible();
      await expect(page.getByRole('heading', { name: '游戏大厅' })).toBeVisible();
      // The hub also renders the blank-canvas sample and the placeholder
      // article, so pin the six playable cards by id instead of every card.
      for (const game of GAMES) {
        await expect(page.getByTestId(`game-card-${game.id}`)).toBeVisible();
      }
    } finally {
      await context.setOffline(false);
    }
  });

  test("offline #/daily shows the day's zhen-sha round and its CTA opens the daily game", async ({
    page,
    context,
  }) => {
    test.setTimeout(TEST_TIMEOUT_MS);
    const session = await warmUpControlledApp(page);
    try {
      await context.setOffline(true);
      await openOfflineRoute(page, '#/daily');
      await expectOfflineCacheContract(page, session);
      await expectNoRouteFailure(page);

      await expect(page.getByTestId('daily-page')).toBeVisible();
      await expect(page.getByTestId('daily-game')).toHaveText(DAILY_GAME_TITLE);
      await expect(page.getByTestId('daily-date')).toContainText(DAILY_DATE);
      await expect(page.getByTestId('daily-unplayed')).toBeVisible();

      const cta = page.getByTestId('daily-start');
      await expect(cta).toHaveAttribute('href', DAILY_START_HREF);
      await page.getByTestId('daily-start').click();
      await expect
        .poll(() => page.evaluate(() => window.location.hash), {
          message: 'the daily CTA must open the canonical daily game URL',
        })
        .toBe(DAILY_START_HREF);
      await expect(page.getByTestId('zhen-sha-game')).toBeVisible({ timeout: GAME_TIMEOUT_MS });
    } finally {
      await context.setOffline(false);
    }
  });

  test('offline Phaser game opens from the cached engine chunk', async ({ page, context }) => {
    test.setTimeout(TEST_TIMEOUT_MS);
    const session = await warmUpControlledApp(page);
    try {
      await context.setOffline(true);
      await openOfflineRoute(page, `#/games/${PHASER_GAME.id}`);
      await expectOfflineCacheContract(page, session);
      await expectGameOpening(page, PHASER_GAME);
    } finally {
      await context.setOffline(false);
    }
  });

  test('offline DOM game opens from the cached shell chunk', async ({ page, context }) => {
    test.setTimeout(TEST_TIMEOUT_MS);
    const session = await warmUpControlledApp(page);
    try {
      await context.setOffline(true);
      await openOfflineRoute(page, `#/games/${DOM_GAME.id}`);
      await expectOfflineCacheContract(page, session);
      await expectGameOpening(page, DOM_GAME);
    } finally {
      await context.setOffline(false);
    }
  });

  test('offline each of the six games opens its opening layer', async ({ page, context }) => {
    test.setTimeout(TEST_TIMEOUT_MS);
    const session = await warmUpControlledApp(page);
    try {
      await context.setOffline(true);
      for (const [index, game] of GAMES.entries()) {
        await openOfflineRoute(page, `#/games/${game.id}`);
        if (index === 0) {
          await expectOfflineCacheContract(page, session);
        }
        await expectGameOpening(page, game);
      }
    } finally {
      await context.setOffline(false);
    }
  });

  test('offline online room shows the offline notice instead of a cached room', async ({
    page,
    context,
  }) => {
    test.setTimeout(TEST_TIMEOUT_MS);
    const session = await warmUpControlledApp(page);
    try {
      await context.setOffline(true);
      await openOfflineRoute(page, '#/online/minesweeper?room=offline-check');
      await expectOfflineCacheContract(page, session);
      await expectNoRouteFailure(page);

      const room = page.getByTestId('online-room');
      await expect(room).toBeVisible({ timeout: GAME_TIMEOUT_MS });
      await expect(room).toHaveAttribute('data-phase', 'idle');
      await expect(room).toHaveAttribute('data-connection', 'idle');
      await expect(page.getByTestId('landing')).toBeVisible();
      await expect(page.getByTestId('join-room-id')).toHaveValue('offline-check');

      const offlineNotice = page.getByTestId('reconnect-banner');
      await expect(offlineNotice).toBeVisible();
      await expect(offlineNotice).toContainText('离线');
      await expect(offlineNotice).toContainText('无法连接联机房间');

      // The cached shell must not be mistaken for a live room: neither the
      // waiting nor the playing screen may render without a server response.
      await expect(page.getByTestId('waiting')).toBeHidden();
      await expect(page.getByTestId('playing')).toBeHidden();
    } finally {
      await context.setOffline(false);
    }
  });
}
