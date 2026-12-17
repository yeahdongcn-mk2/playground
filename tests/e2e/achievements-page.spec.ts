import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Desktop Chromium smoke for the shell-wired achievements wall (`#/achievements`).
 *
 * `tests/unit/achievements-page.test.ts` and `src/app/app.test.ts` already pin
 * the page module, the router contract and the lazy dispatch in isolation. This
 * case is the one browser-level proof that the shipped shell really reaches the
 * wall: an empty local profile opens `#/achievements` directly, the summary
 * reads `已解锁 0 / 18`, all eighteen badges are locked with a visible
 * condition, the page never writes a `playground:v1:` key, never calls
 * fetch / XMLHttpRequest / WebSocket, and stays inside 1440x1000 as well as
 * 320x640 without horizontal scroll (with the summary and the first group on
 * the first phone screen).
 *
 * The WebKit and Pixel 7 projects keep their existing suites; only the desktop
 * Chromium project runs this file, so its name carries no `.mobile` / `.webkit`
 * marker.
 */

/** Canonical achievements entry from `src/app/router.ts`. */
const ACHIEVEMENTS_HASH = '#/achievements';

/** Document title the shell appends to the page title. */
const ACHIEVEMENTS_TITLE = '成就墙 · Playground Arcade';

/** Empty-profile summary, exactly as the contract renders it. */
const EMPTY_SUMMARY = '已解锁 0 / 18';

/** Eighteen badges: two per tracked game plus the six global ones. */
const BADGE_COUNT = 18;

/** First group on the wall (`ACHIEVEMENT_GAME_IDS` starts with snake). */
const FIRST_GROUP_KEY = 'snake';
const FIRST_GROUP_BADGES = 2;

/** Desktop and narrow phone viewports the comparison must hold at. */
const DESKTOP_VIEWPORT = { width: 1440, height: 1000 } as const;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** Namespace every app write must live under. */
const STORAGE_NAMESPACE = 'playground:v1:';

/** Allowed sub-pixel slack for a scroll-width comparison. */
const SCROLL_SLACK_PX = 1;

interface NetworkCounters {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface StorageWrites {
  set: string[];
  remove: string[];
  clear: number;
}

interface ProbeWindow extends Window {
  __achievementsNetworkProbe?: NetworkCounters;
  __achievementsStorageProbe?: StorageWrites;
}

/**
 * Install fetch / XHR / WebSocket counters and a storage-write recorder before
 * the first navigation.
 *
 * The wrappers only count calls the page makes after its own scripts start;
 * the actual document / script / image loads go through the browser network
 * stack and are not counted. `tests/e2e/challenge-cases.ts` uses the same probe
 * shape for the challenge flow, so a zero here means the app really stayed
 * offline rather than the wrapper never running.
 */
async function installProbes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const network: NetworkCounters = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as ProbeWindow).__achievementsNetworkProbe = network;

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

    const storage: StorageWrites = { set: [], remove: [], clear: 0 };
    (window as unknown as ProbeWindow).__achievementsStorageProbe = storage;
    const originalSetItem = Storage.prototype.setItem;
    const originalRemoveItem = Storage.prototype.removeItem;
    const originalClear = Storage.prototype.clear;
    Storage.prototype.setItem = function setItem(
      key: string,
      value: string,
    ): void {
      storage.set.push(String(key));
      return originalSetItem.call(this, key, value);
    };
    Storage.prototype.removeItem = function removeItem(key: string): void {
      storage.remove.push(String(key));
      return originalRemoveItem.call(this, key);
    };
    Storage.prototype.clear = function clear(): void {
      storage.clear += 1;
      return originalClear.call(this);
    };
  });
}

function readNetwork(page: Page): Promise<NetworkCounters> {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__achievementsNetworkProbe;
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

function readStorageWrites(page: Page): Promise<StorageWrites> {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__achievementsStorageProbe;
    if (!probe) {
      throw new Error('the achievements storage probe is not installed');
    }
    return {
      set: [...probe.set],
      remove: [...probe.remove],
      clear: probe.clear,
    };
  });
}

/** Namespaced keys currently present in the page's local storage. */
function readNamespacedKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    (namespace) =>
      Array.from({ length: localStorage.length }, (_, index) =>
        localStorage.key(index),
      ).filter(
        (key): key is string =>
          key !== null && key.startsWith(namespace),
      ),
    STORAGE_NAMESPACE,
  );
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

test('opens the empty achievements wall without network calls, read-only and without horizontal scroll', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await installProbes(page);

  // A fresh Playwright context starts with empty storage, so opening the wall
  // directly is the real first-open state: no seeded progress.
  await page.goto(`/${ACHIEVEMENTS_HASH}`);
  await expect(page.getByTestId('achievements-page')).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute(
    'data-route',
    'achievements',
  );
  await expect(page).toHaveTitle(ACHIEVEMENTS_TITLE);
  await expect(page.getByTestId('achievements-summary')).toHaveText(
    EMPTY_SUMMARY,
  );

  const badges = page.locator('li[data-testid^="achievement-"]');
  await expect(badges).toHaveCount(BADGE_COUNT);
  for (let index = 0; index < BADGE_COUNT; index += 1) {
    const badge = badges.nth(index);
    await expect(badge).toHaveAttribute('data-state', 'locked');
    await expect(badge).toHaveAttribute('data-progress', '0');
    // The condition must stay readable in the locked state instead of being
    // hidden behind the badge title or a tooltip.
    const condition = badge.locator('.achievements-page__badge-condition');
    await expect(condition).toBeVisible();
    expect((await condition.innerText()).trim().length).toBeGreaterThan(0);
  }

  // 1440x1000: no horizontal scroll.
  await expectNoHorizontalScroll(page, 'the 1440x1000 achievements wall');

  // 320x640: still no horizontal scroll, and the summary plus the first group
  // of badges stay inside the first screen.
  await page.setViewportSize(NARROW_VIEWPORT);
  await waitForViewportWidth(page, NARROW_VIEWPORT.width);
  await expectNoHorizontalScroll(page, 'the 320x640 achievements wall');

  const firstFold = await page.evaluate(
    ({ groupKey, viewportHeight }) => {
      const toBox = (element: Element | null): { top: number; bottom: number } | null => {
        if (element === null) {
          return null;
        }
        const rect = element.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      };
      const group = document.querySelector(
        `[data-testid="achievements-group-${groupKey}"]`,
      );
      return {
        viewportHeight,
        summary: toBox(document.querySelector('[data-testid="achievements-summary"]')),
        badges: Array.from(
          group?.querySelectorAll('li[data-testid^="achievement-"]') ?? [],
        ).map(toBox),
      };
    },
    { groupKey: FIRST_GROUP_KEY, viewportHeight: NARROW_VIEWPORT.height },
  );

  expect(firstFold.summary, 'the narrow summary must render').not.toBeNull();
  expect(
    firstFold.summary?.top ?? -1,
    'the narrow summary must not start above the first screen',
  ).toBeGreaterThanOrEqual(0);
  expect(
    firstFold.summary?.bottom ?? Number.POSITIVE_INFINITY,
    'the narrow summary must fit the first screen',
  ).toBeLessThanOrEqual(NARROW_VIEWPORT.height);
  expect(firstFold.badges).toHaveLength(FIRST_GROUP_BADGES);
  for (const badge of firstFold.badges) {
    expect(badge, 'every first-group badge must render').not.toBeNull();
    expect(
      badge?.top ?? -1,
      'every first-group badge must not start above the first screen',
    ).toBeGreaterThanOrEqual(0);
    expect(
      badge?.bottom ?? Number.POSITIVE_INFINITY,
      'every first-group badge must fit the first screen',
    ).toBeLessThanOrEqual(NARROW_VIEWPORT.height);
  }

  // Read-only contract across the whole desktop-and-narrow flow: opening and
  // resizing the wall set no namespaced key and removed none. A corrupt
  // achievement payload is the one documented exception, where the shared
  // `readAchievementProgress` self-heals it by removing that single key; this
  // fresh profile has no such payload, and the empty profile leaves no key.
  const writes = await readStorageWrites(page);
  expect(
    writes.set.filter((key) => key.startsWith(STORAGE_NAMESPACE)),
    'opening #/achievements must not set a playground:v1: key',
  ).toEqual([]);
  expect(
    writes.remove.filter((key) => key.startsWith(STORAGE_NAMESPACE)),
    'opening #/achievements must not remove a playground:v1: key',
  ).toEqual([]);
  expect(writes.clear, 'opening #/achievements must not clear storage').toBe(0);
  expect(await readNamespacedKeys(page)).toEqual([]);

  // The whole desktop-and-narrow flow stayed away from the network. The
  // fetch / XHR / storage probes are then exercised once so a later zero
  // cannot be a silently dead wrapper; the WebSocket constructor has no
  // side-effect-free positive control (same as challenge-cases.ts) and is
  // covered only by the zero assertion above.
  const network = await readNetwork(page);
  expect(
    network.fetch,
    `opening and resizing #/achievements must not call fetch (${network.urls.join(', ')})`,
  ).toBe(0);
  expect(
    network.xhr,
    `opening and resizing #/achievements must not open an XHR (${network.urls.join(', ')})`,
  ).toBe(0);
  expect(
    network.websocket,
    `opening and resizing #/achievements must not open a WebSocket (${network.urls.join(', ')})`,
  ).toBe(0);

  await page.evaluate(async () => {
    await fetch('data:text/plain,achievements-network-probe').catch(() => undefined);
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,achievements-network-probe');
    } catch {
      // Counting happens in `open`; a platform rejecting the data: URL still
      // proves the wrapper ran.
    }
    localStorage.setItem('__achievements_probe__', '1');
    localStorage.removeItem('__achievements_probe__');
  });
  const control = await readNetwork(page);
  expect(control.fetch, 'the fetch probe must count the self-test fetch').toBe(1);
  expect(control.xhr, 'the XHR probe must count the self-test open').toBe(1);
  const controlWrites = await readStorageWrites(page);
  expect(
    controlWrites.set,
    'the storage probe must record the self-test write',
  ).toContain('__achievements_probe__');
  expect(
    controlWrites.remove,
    'the storage probe must record the self-test remove',
  ).toContain('__achievements_probe__');

  // The zero `clear` assertion above is only meaningful if the same wrapper
  // observes an actual clear; run the control last because it wipes storage.
  await page.evaluate(() => localStorage.clear());
  const cleared = await readStorageWrites(page);
  expect(cleared.clear, 'the storage probe must count the self-test clear').toBe(
    1,
  );
});
