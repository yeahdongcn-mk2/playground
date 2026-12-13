import type { Locator, Page } from '@playwright/test';
import {
  GHOST_RUN_VERSION,
  validateGhostRun,
  type GhostRun,
} from '../../src/share/ghost-contract';
import {
  GHOST_LEDGER_VERSION,
  type GhostLedgerEntry,
} from '../../src/share/ghost-ledger';
import { ghostHref, tryEncodeGhostLink } from '../../src/share/ghost-link';
import { formatReportTimeLabel } from '../../src/share/report-time';
import { expect, test } from './fixtures';

/**
 * Browser-level acceptance for the local ghost wall (`#/ghosts`), shared by the
 * desktop Chromium, Pixel 7 and mobile-webkit (iPhone SE (3rd gen)) projects.
 *
 * `tests/unit/ghosts-page.test.ts` already pins the page module, the ledger
 * projection and the route teardown in isolation. These cases are the
 * browser-level proof that the shipped shell really shows the wall: the seeded
 * versioned ledger is listed newest first with its date, result and duration,
 * the empty state explains how to leave the first ghost, a row opens the
 * existing `#/games/zhen-sha?ghost=<code>` replay and mounts `ghost-row`, the
 * two-step clear removes exactly `playground:v1:ghost.history`, and 320 x 640
 * stays free of horizontal scroll with 44px replay / clear targets. Every case
 * also asserts the whole flow made no fetch / XHR / WebSocket call and logged
 * no console error.
 *
 * The lobby entry cases live in `defineHubGhostEntryCases()`: an empty ledger
 * renders no `hub-ghost` but still renders the unconditional `enter-ghosts`
 * anchor, a seeded ledger shows only the newest result / duration and opens
 * that run's `?ghost=` replay by both click and Enter, and the 320 x 640 lobby
 * keeps the four secondary entries in the first screen at scrollY = 0 with
 * 44px targets and no horizontal scroll. Both the empty-ledger case and the
 * seeded 320 x 640 case reach `#/ghosts` through `enter-ghosts`, and browser
 * Back returns to a fresh `data-route="home"` lobby with the ghost wall DOM
 * gone. Those cases install the same network probe and console listener, so the
 * documented zero-network claim covers them too.
 *
 * `ghosts.spec.ts` (desktop Chromium), `ghosts.mobile.spec.ts` (Pixel 7) and
 * `ghosts.mobile.webkit.spec.ts` (mobile-webkit / iPhone SE (3rd gen)) only
 * wire both functions in; every case and assertion stays in this shared module,
 * so the three projects cannot drift into separately maintained copies.
 */

/** Canonical ghost wall route. */
const GHOSTS_HASH = '#/ghosts';

/** Document title the shell builds from the page title. */
const GHOSTS_TITLE = '幽灵墙 · Playground Arcade';

/** Namespace every app write must live under. */
const STORAGE_NAMESPACE = 'playground:v1:';

/** The single key that holds the whole ghost ledger. */
const LEDGER_KEY = `${STORAGE_NAMESPACE}ghost.history`;

/** Two real app keys the ghost wall must never touch. */
const UNRELATED_SNAKE_KEY = `${STORAGE_NAMESPACE}snake.best`;
const UNRELATED_SNAKE_VALUE = '42';
const UNRELATED_SOUND_KEY = `${STORAGE_NAMESPACE}settings.sound`;
const UNRELATED_SOUND_VALUE = 'off';

/** Session marker that keeps a later reload from re-seeding a cleared ledger. */
const SEED_MARKER = 'ghost-wall-seeded';

/** The phone viewport the first-screen / touch-target contract uses. */
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** Allowed sub-pixel slack for a scroll-width comparison. */
const SCROLL_SLACK_PX = 1;

/** Shared minimum touch target. */
const MIN_TOUCH_TARGET_PX = 44;

const DAY = 86_400_000;
const BASE_AT = Date.UTC(2026, 11, 10, 12, 0, 0);

interface SeededRow {
  readonly at: number;
  readonly run: GhostRun;
  readonly result: string;
  readonly duration: string;
}

/**
 * One valid, encodable recording.
 *
 * The inputs are the fixed tick schedule the unit fixtures use, so the run is
 * reproduced by the shared replay without depending on frame pacing.
 */
function ghostRun(
  seed: number,
  status: 'won' | 'lost',
  elapsedMs: number,
  perfects: number,
): GhostRun {
  const validation = validateGhostRun({
    version: GHOST_RUN_VERSION,
    seed,
    firstTelegraphTicks: 180,
    inputs: [
      { action: 'block', tick: 180 },
      { action: 'block', tick: 360 },
      { action: 'block', tick: 540 },
      { action: 'charge', tick: 560 },
      { action: 'strike', tick: 570 },
    ],
    result: { status, elapsedMs, perfects },
  });
  if (!validation.ok) {
    throw new Error(`ghost fixture was rejected: ${validation.code}`);
  }
  return validation.run;
}

/** Newest-first rows the wall must paint, with the labels it must render. */
const NEWEST_ROW: SeededRow = {
  at: BASE_AT + 2 * DAY,
  run: ghostRun(7, 'won', 4758.333333333333, 3),
  result: '胜利',
  duration: '用时 4.76 秒',
};

const SEEDED_ROWS: readonly SeededRow[] = [
  NEWEST_ROW,
  {
    at: BASE_AT + DAY,
    run: ghostRun(8, 'lost', 12_500, 0),
    result: '失败',
    duration: '用时 12.5 秒',
  },
  {
    at: BASE_AT,
    run: ghostRun(9, 'won', 9000, 2),
    result: '胜利',
    duration: '用时 9 秒',
  },
];

/** Entries stored in a deliberately unsorted order, so the wall sorts them. */
function seededEntries(): GhostLedgerEntry[] {
  return [SEEDED_ROWS[1], SEEDED_ROWS[2], SEEDED_ROWS[0]]
    .filter((row): row is SeededRow => row !== undefined)
    .map((row) => ({ game: 'zhen-sha', at: row.at, run: row.run }));
}

/**
 * Seed the versioned ledger plus two unrelated app keys before the app boots.
 *
 * The session marker keeps a reload after a clear from restoring the list, so
 * the clear case can verify that the empty state survives navigation.
 */
async function seedLedger(page: Page): Promise<void> {
  await page.addInitScript(
    ({ marker, ledgerKey, payload, unrelated }) => {
      if (sessionStorage.getItem(marker) === '1') {
        return;
      }
      for (const [key, value] of Object.entries(unrelated)) {
        localStorage.setItem(key, value);
      }
      localStorage.setItem(ledgerKey, JSON.stringify(payload));
      sessionStorage.setItem(marker, '1');
    },
    {
      marker: SEED_MARKER,
      ledgerKey: LEDGER_KEY,
      payload: { version: GHOST_LEDGER_VERSION, entries: seededEntries() },
      unrelated: {
        [UNRELATED_SNAKE_KEY]: UNRELATED_SNAKE_VALUE,
        [UNRELATED_SOUND_KEY]: UNRELATED_SOUND_VALUE,
      },
    },
  );
}

interface NetworkCounters {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface ProbeWindow extends Window {
  __ghostsNetworkProbe?: NetworkCounters;
}

/**
 * Install fetch / XHR / WebSocket counters before the first navigation.
 *
 * The wrappers only count calls the app makes after its own scripts start; the
 * document / chunk / image loads go through the browser network stack and are
 * not counted, so a zero here means the page stayed offline rather than the
 * wrapper never running.
 */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const network: NetworkCounters = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as ProbeWindow).__ghostsNetworkProbe = network;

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

function readNetwork(page: Page): Promise<NetworkCounters> {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__ghostsNetworkProbe;
    if (probe === undefined) {
      throw new Error('the ghost wall network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

/** Fail when the flow called any of the three network APIs. */
async function expectZeroNetwork(page: Page, label: string): Promise<void> {
  const network = await readNetwork(page);
  const detail = network.urls.length > 0 ? ` (${network.urls.join(', ')})` : '';
  expect(
    network.fetch,
    `${label} must not call fetch${detail}`,
  ).toBe(0);
  expect(
    network.xhr,
    `${label} must not open an XMLHttpRequest${detail}`,
  ).toBe(0);
  expect(
    network.websocket,
    `${label} must not open a WebSocket${detail}`,
  ).toBe(0);
}

/** Positive control: a real fetch must increment the probe exactly once. */
async function expectNetworkProbeAlive(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await fetch('data:text/plain,ghosts-network-probe').catch(() => undefined);
  });
  expect(
    (await readNetwork(page)).fetch,
    'the fetch probe must count its self-test request',
  ).toBe(1);
}

/** Collect console errors emitted by the app during one case. */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

async function openGhosts(page: Page): Promise<void> {
  await page.goto(`/${GHOSTS_HASH}`);
  await expect(page.getByTestId('ghosts-page')).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'ghosts');
  await expect(page).toHaveTitle(GHOSTS_TITLE);
}

/** Open the lobby and wait until its hub projection has painted. */
async function openHub(page: Page): Promise<void> {
  await page.goto('/#/');
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
  await expect(page.getByTestId('enter-zhen-sha')).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: /街机厅开场/ }),
  ).toBeVisible();
}

/** The canonical replay href the newest seeded run must open. */
function newestGhostHref(): string {
  const encoded = tryEncodeGhostLink(NEWEST_ROW.run);
  if (!encoded.ok) {
    throw new Error(`seeded run could not be encoded: ${encoded.code}`);
  }
  return ghostHref(encoded.code);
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

/** Namespaced keys currently present in the page's local storage. */
function readNamespacedStorage(page: Page): Promise<Record<string, string>> {
  return page.evaluate((namespace) => {
    const values: Record<string, string> = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null && key.startsWith(namespace)) {
        values[key] = localStorage.getItem(key) ?? '';
      }
    }
    return values;
  }, STORAGE_NAMESPACE);
}

/** Assert one measured box keeps the shared 44px touch target. */
function expectTouchTarget(
  box: { readonly height: number } | null,
  label: string,
): void {
  if (box === null) {
    throw new Error(`${label} has no bounding box`);
  }
  expect(
    box.height,
    `${label} must stay at least ${MIN_TOUCH_TARGET_PX}px tall`,
  ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
}

/** Every anchor the lobby's shared secondary row must render exactly once. */
const SECONDARY_ENTRY_IDS = [
  'enter-daily',
  'enter-records',
  'enter-achievements',
  'enter-ghosts',
] as const;

/** Assert the document is still at the top of the page. */
async function expectScrollAtTop(page: Page, label: string): Promise<void> {
  expect(
    await page.evaluate(() => window.scrollY),
    `${label} must be measured at scrollY = 0`,
  ).toBe(0);
}

/** Assert a locator's box is entirely inside the current viewport. */
async function expectFullyInFirstScreen(
  page: Page,
  target: Locator,
  label: string,
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error('the viewport size is unavailable');
  }
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error(`${label} has no bounding box`);
  }
  expect(box.width, `${label} must have a non-zero width`).toBeGreaterThan(0);
  expect(box.height, `${label} must have a non-zero height`).toBeGreaterThan(0);
  expect(
    box.x,
    `${label} must start at or after the left edge`,
  ).toBeGreaterThanOrEqual(-0.5);
  expect(
    box.y,
    `${label} must start at or after the top edge`,
  ).toBeGreaterThanOrEqual(-0.5);
  expect(
    box.x + box.width,
    `${label} must end inside the viewport width`,
  ).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(
    box.y + box.height,
    `${label} must end inside the first screen`,
  ).toBeLessThanOrEqual(viewport.height + 0.5);
}

/**
 * Assert the element hit at the locator's centre is the locator or one of its
 * descendants, i.e. no overlay covers the control.
 */
async function expectNotObstructed(
  target: Locator,
  label: string,
): Promise<void> {
  const obstructed = await target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return top === null || !(top === element || element.contains(top));
  });
  expect(
    obstructed,
    `${label} must not be covered by another element`,
  ).toBe(false);
}

/** Assert the lobby's shared secondary row and all four anchors render once. */
async function expectSecondaryEntriesOnce(page: Page): Promise<void> {
  await expect(
    page.locator('.hero-secondary-entries'),
    'the lobby secondary entry row must render exactly once',
  ).toHaveCount(1);
  for (const id of SECONDARY_ENTRY_IDS) {
    await expect(
      page.getByTestId(id),
      `${id} must render exactly once`,
    ).toHaveCount(1);
  }
}

/**
 * Assert the always-on lobby「幽灵墙」entry is one native anchor to the wall.
 *
 * The entry is unconditional, so it must render even when the ledger is empty
 * and `hub-ghost` is absent; it is not the same element as the conditional
 * `hub-ghost` replay block.
 */
async function expectGhostsLobbyEntry(page: Page): Promise<void> {
  const entry = page.getByTestId('enter-ghosts');
  await expect(
    entry,
    'the lobby must render exactly one ghost-wall entry',
  ).toHaveCount(1);
  await expect(entry).toBeVisible();
  await expect(
    entry,
    'the ghost-wall entry must be a link to the wall',
  ).toHaveAttribute('href', GHOSTS_HASH);
  expect(
    await entry.evaluate((element) => element.tagName),
    'the ghost-wall entry must be a native anchor',
  ).toBe('A');
}

/** Click the lobby ghost-wall entry and assert the wall replaced the lobby. */
async function enterGhostsFromLobby(page: Page): Promise<void> {
  await page.getByTestId('enter-ghosts').click();
  await expect
    .poll(() => page.evaluate(() => window.location.hash), {
      message: 'the lobby ghost-wall entry must open #/ghosts',
    })
    .toBe(GHOSTS_HASH);
  await expect(
    page.getByTestId('ghosts-page'),
    'the ghost wall must mount',
  ).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'ghosts');
  // The shell replaces #view, so no lobby DOM may survive under the wall.
  await expect(
    page.locator('.hub'),
    'the lobby root must not stay mounted under the wall',
  ).toHaveCount(0);
  await expect(
    page.getByTestId('enter-ghosts'),
    'the lobby entry must not stay mounted',
  ).toHaveCount(0);
  await expect(
    page.locator('.hero-secondary-entries'),
    'the lobby row must not stay mounted',
  ).toHaveCount(0);
}

/** Go back in browser history and assert a clean lobby, not a stale route. */
async function expectBrowserBackToLobby(page: Page): Promise<void> {
  await page.goBack();
  await expect
    .poll(() => page.evaluate(() => window.location.hash), {
      message: 'browser Back must return to the #/ lobby',
    })
    .toBe('#/');
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
  await expect(
    page.locator('.hub'),
    'the lobby must remount exactly one root',
  ).toHaveCount(1);
  await expect(
    page.getByTestId('ghosts-page'),
    'the ghost wall must unmount',
  ).toHaveCount(0);
  await expect(
    page.getByTestId('ghosts-empty'),
    'the ghost wall state must not leak into the lobby',
  ).toHaveCount(0);
  await expectSecondaryEntriesOnce(page);
}

export function defineGhostsCases(): void {
  test('lists seeded ghosts newest first with date, result and duration, then replays one', async ({
    page,
  }) => {
    await seedLedger(page);
    await installNetworkProbe(page);
    const errors = watchConsole(page);

    await openGhosts(page);

    const rows = page.getByTestId('ghosts-entry');
    await expect(rows, 'every seeded ghost must be listed').toHaveCount(
      SEEDED_ROWS.length,
    );

    const atValues = await rows.evaluateAll((elements) =>
      elements.map((element) => Number(element.getAttribute('data-at'))),
    );
    expect(atValues, 'the wall must sort the ledger by at descending').toEqual(
      SEEDED_ROWS.map((row) => row.at),
    );

    for (let index = 0; index < SEEDED_ROWS.length; index += 1) {
      const expected = SEEDED_ROWS[index];
      const row = rows.nth(index);
      if (expected === undefined) {
        throw new Error(`missing expected row ${index}`);
      }
      await expect(
        row.getByTestId('ghosts-entry-time'),
        `row ${index} must show its save date`,
      ).toHaveText(formatReportTimeLabel(new Date(expected.at)));
      await expect(
        row.getByTestId('ghosts-entry-result'),
        `row ${index} must show its result`,
      ).toHaveText(expected.result);
      await expect(
        row.getByTestId('ghosts-entry-duration'),
        `row ${index} must show its duration`,
      ).toHaveText(expected.duration);
      await expect(
        row.getByTestId('ghosts-replay'),
        `row ${index} must offer「再打一局」`,
      ).toBeVisible();
    }

    // The row link is built from the same run through the shared codec.
    const encoded = tryEncodeGhostLink(NEWEST_ROW.run);
    if (!encoded.ok) {
      throw new Error(`seeded run could not be encoded: ${encoded.code}`);
    }
    const expectedHref = ghostHref(encoded.code);
    await expect(rows.first(), 'the newest row links to its replay').toHaveAttribute(
      'href',
      expectedHref,
    );

    await rows.first().click();
    await expect
      .poll(() => page.evaluate(() => window.location.hash), {
        message: '「再打一局」must open the existing ghost replay route',
      })
      .toBe(expectedHref);
    await expect(page.getByTestId('zhen-sha-game')).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByTestId('ghost-row'),
      'the replay route must mount the ghost race row',
    ).toBeVisible({ timeout: 20_000 });

    await expectZeroNetwork(page, 'ghosts list → replay');
    expect(errors, 'ghosts list → replay console errors').toEqual([]);
    await expectNetworkProbeAlive(page);
  });

  test('shows the empty state and explains how to leave a first ghost', async ({
    page,
  }) => {
    await installNetworkProbe(page);
    const errors = watchConsole(page);

    // A fresh Playwright context starts with empty storage, so this is the
    // real first-open state with no seeded ledger.
    await openGhosts(page);

    await expect(page.getByTestId('ghosts-row')).toHaveCount(0);
    const empty = page.getByTestId('ghosts-empty');
    await expect(empty).toBeVisible();
    await expect(empty).toContainText('还没有幽灵');
    await expect(empty).toContainText('镇煞');
    await expect(empty).toContainText('结算');
    await expect(empty).toContainText('本机幽灵');
    await expect(page.getByTestId('ghosts-start')).toHaveAttribute(
      'href',
      '#/games/zhen-sha',
    );
    await expect(page.getByTestId('ghosts-clear')).toHaveCount(0);

    await expectZeroNetwork(page, 'the empty ghost wall');
    expect(errors, 'empty ghost wall console errors').toEqual([]);
  });

  test('clears only playground:v1:ghost.history after the two-step confirmation', async ({
    page,
  }) => {
    await seedLedger(page);
    await installNetworkProbe(page);
    const errors = watchConsole(page);

    await openGhosts(page);
    const before = await readNamespacedStorage(page);
    expect(before[LEDGER_KEY], 'the seeded ledger must be stored').toBeDefined();
    expect(before[UNRELATED_SNAKE_KEY]).toBe(UNRELATED_SNAKE_VALUE);
    expect(before[UNRELATED_SOUND_KEY]).toBe(UNRELATED_SOUND_VALUE);

    // The first click only opens the in-page confirmation: nothing is removed.
    await page.getByTestId('ghosts-clear').click();
    await expect(page.getByTestId('ghosts-clear-confirm')).toBeVisible();
    await expect(page.getByTestId('ghosts-row')).toHaveCount(
      SEEDED_ROWS.length,
    );
    expect(
      await page.evaluate((key) => localStorage.getItem(key), LEDGER_KEY),
      'the ledger must survive the first click',
    ).not.toBeNull();

    await page.getByTestId('ghosts-clear-confirm-yes').click();
    await expect(page.getByTestId('ghosts-empty')).toBeVisible();
    await expect(page.getByTestId('ghosts-row')).toHaveCount(0);
    await expect(page.getByTestId('ghosts-status')).toHaveText(
      `已清空 ${SEEDED_ROWS.length} 条幽灵`,
    );

    // Exactly one key disappeared; every other playground:v1: value is byte-for-byte
    // unchanged.
    const expectedAfter = { ...before };
    delete expectedAfter[LEDGER_KEY];
    expect(await readNamespacedStorage(page)).toEqual(expectedAfter);
    expect(
      await page.evaluate((key) => localStorage.getItem(key), LEDGER_KEY),
    ).toBeNull();

    // A reload must stay empty instead of restoring the seeded list.
    await page.reload();
    await expect(page.getByTestId('ghosts-empty')).toBeVisible();
    await expect(page.getByTestId('ghosts-row')).toHaveCount(0);
    expect(await readNamespacedStorage(page)).toEqual(expectedAfter);

    await expectZeroNetwork(page, 'ghost wall clear');
    expect(errors, 'ghost wall clear console errors').toEqual([]);
  });

  test('fits 320x640 without horizontal scroll and keeps replay and clear at 44px', async ({
    page,
  }) => {
    await page.setViewportSize(NARROW_VIEWPORT);
    await seedLedger(page);
    await installNetworkProbe(page);
    const errors = watchConsole(page);

    await openGhosts(page);
    await expect
      .poll(() => page.evaluate(() => window.innerWidth))
      .toBe(NARROW_VIEWPORT.width);
    await expectNoHorizontalScroll(page, 'the 320x640 ghost wall');

    const replayBox = await page.getByTestId('ghosts-entry').first().boundingBox();
    expectTouchTarget(replayBox, 'the「再打一局」row');

    const clearBox = await page.getByTestId('ghosts-clear').boundingBox();
    expectTouchTarget(clearBox, 'the「清空幽灵墙」button');

    await expect(page.getByTestId('ghosts-replay').first()).toBeVisible();
    await expectNoHorizontalScroll(
      page,
      'the 320x640 ghost wall after measuring its targets',
    );

    await expectZeroNetwork(page, 'the 320x640 ghost wall');
    expect(errors, '320x640 ghost wall console errors').toEqual([]);
  });
}

/**
 * Browser-level acceptance for the lobby's two ghost affordances: the
 * conditional「本机幽灵」replay block and the unconditional「幽灵墙」link.
 *
 * These cases share the seeding and measurement helpers with the ghost wall,
 * but they are exported separately so the three Playwright entries (desktop
 * Chromium, Pixel 7 and mobile-webkit) can wire the lobby assertions in
 * explicitly. Each case installs the network probe before its first
 * navigation and asserts the whole flow stayed offline, matching the ghost wall
 * cases and the zero-network claim in README / docs/framework.md.
 */
export function defineHubGhostEntryCases(): void {
  test('keeps the lobby ghost-wall entry while the replay block is empty', async ({
    page,
  }) => {
    await installNetworkProbe(page);
    const errors = watchConsole(page);

    // A fresh Playwright context starts with empty storage, so this is the
    // real first-open lobby with no saved ghost.
    await openHub(page);

    // The conditional「本机幽灵」replay block is absent, but the ghost-wall entry
    // is unconditional and must still be one native anchor to the wall.
    await expect(page.getByTestId('hub-ghost')).toHaveCount(0);
    await expect(page.getByTestId('hub-ghost-replay')).toHaveCount(0);
    await expectGhostsLobbyEntry(page);
    await expect(page.getByTestId('game-card-zhen-sha')).toBeVisible();

    // The entry opens the empty wall in place: the lobby DOM is gone and the
    // empty state explains how to leave the first ghost.
    await enterGhostsFromLobby(page);
    await expect(page.getByTestId('ghosts-entry')).toHaveCount(0);
    const empty = page.getByTestId('ghosts-empty');
    await expect(empty).toBeVisible();
    await expect(empty).toContainText('还没有幽灵');

    // Browser Back must rebuild a clean lobby, not reuse the wall or a stale
    // projection, and the secondary row must still render exactly once.
    await expectBrowserBackToLobby(page);
    await expect(page.getByTestId('hub-ghost')).toHaveCount(0);
    await expect(page.getByTestId('game-card-zhen-sha')).toBeVisible();

    await expectZeroNetwork(page, 'the empty lobby ghost entry');
    expect(errors, 'empty lobby console errors').toEqual([]);
  });

  test('shows only the newest local ghost and replays it by click and Enter', async ({
    page,
  }) => {
    await seedLedger(page);
    await installNetworkProbe(page);
    const errors = watchConsole(page);

    await openHub(page);

    const blocks = page.getByTestId('hub-ghost');
    await expect(blocks, 'the lobby must render exactly one ghost block').toHaveCount(
      1,
    );
    const block = blocks.first();
    await expect(block).toContainText('本机幽灵');
    await expect(block.getByTestId('hub-ghost-result')).toHaveText(
      NEWEST_ROW.result,
    );
    await expect(block.getByTestId('hub-ghost-duration')).toHaveText(
      NEWEST_ROW.duration,
    );
    // Only the newest entry is projected: the older lost run must not paint a
    // second result line in the same block.
    await expect(block).not.toContainText('失败');

    const expectedHref = newestGhostHref();
    const replay = page.getByTestId('hub-ghost-replay');
    await expect(replay, 'the block must offer exactly one replay link').toHaveCount(
      1,
    );
    await expect(replay).toHaveAttribute('href', expectedHref);

    // Pointer path: the native anchor follows the canonical replay href.
    await replay.click();
    await expect
      .poll(() => page.evaluate(() => window.location.hash), {
        message: 'clicking the lobby replay must open the newest ghost route',
      })
      .toBe(expectedHref);
    await expect(page.getByTestId('zhen-sha-game')).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByTestId('ghost-row'),
      'the lobby replay must mount the ghost race row',
    ).toBeVisible({ timeout: 20_000 });

    // Keyboard path: the same native anchor must follow Enter on focus.
    await openHub(page);
    const keyboardReplay = page.getByTestId('hub-ghost-replay');
    await keyboardReplay.focus();
    await expect(keyboardReplay).toBeFocused();
    await keyboardReplay.press('Enter');
    await expect
      .poll(() => page.evaluate(() => window.location.hash), {
        message: 'Enter on the lobby replay must open the newest ghost route',
      })
      .toBe(expectedHref);
    await expect(page.getByTestId('zhen-sha-game')).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByTestId('ghost-row'),
      'the keyboard lobby replay must mount the ghost race row',
    ).toBeVisible({ timeout: 20_000 });

    await expectZeroNetwork(page, 'lobby ghost entry click and Enter replay');
    expect(errors, 'lobby ghost entry console errors').toEqual([]);
    await expectNetworkProbeAlive(page);
  });

  test('fits the 320x640 lobby first screen with the secondary entries and replay usable', async ({
    page,
  }) => {
    await page.setViewportSize(NARROW_VIEWPORT);
    await seedLedger(page);
    await installNetworkProbe(page);
    const errors = watchConsole(page);

    await openHub(page);
    await expect
      .poll(() => page.evaluate(() => window.innerWidth))
      .toBe(NARROW_VIEWPORT.width);
    await expect(page.getByTestId('hub-ghost')).toHaveCount(1);
    await expectSecondaryEntriesOnce(page);
    await expectScrollAtTop(page, 'the 320x640 lobby');
    await expectNoHorizontalScroll(page, 'the 320x640 lobby ghost entry');

    // All four secondary entries must sit in the first screen at scrollY = 0.
    // The row wraps instead of scrolling, every anchor keeps the shared 44px
    // touch target and no overlay may cover it.
    await expectGhostsLobbyEntry(page);
    for (const id of SECONDARY_ENTRY_IDS) {
      const entry = page.getByTestId(id);
      await expectFullyInFirstScreen(page, entry, `the ${id} lobby entry`);
      await expectNotObstructed(entry, `the ${id} lobby entry`);
      expectTouchTarget(await entry.boundingBox(), `the ${id} lobby entry`);
    }
    await expectScrollAtTop(
      page,
      'the 320x640 lobby after measuring the secondary entries',
    );

    const replay = page.getByTestId('hub-ghost-replay');
    await expect(replay).toBeVisible();
    expectTouchTarget(
      await replay.boundingBox(),
      'the「再打一局」lobby replay link',
    );
    await expectNoHorizontalScroll(
      page,
      'the 320x640 lobby ghost entry after measuring its target',
    );

    // The seeded lobby opens the wall through `enter-ghosts`, and browser Back
    // restores the same clean lobby: no wall DOM, no stale scroll position.
    await enterGhostsFromLobby(page);
    await expect(page.getByTestId('ghosts-entry')).toHaveCount(
      SEEDED_ROWS.length,
    );
    await expectBrowserBackToLobby(page);
    await expect(page.getByTestId('hub-ghost')).toHaveCount(1);
    await expectScrollAtTop(page, 'the 320x640 lobby after browser Back');
    await expectNoHorizontalScroll(
      page,
      'the 320x640 lobby after browser Back',
    );

    await expectZeroNetwork(page, 'the 320x640 lobby ghost entry');
    expect(errors, '320x640 lobby ghost entry console errors').toEqual([]);
  });
}
