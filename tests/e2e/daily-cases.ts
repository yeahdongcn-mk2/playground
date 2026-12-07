import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { dailyPlanFor } from '../../src/share/daily';
import { playFixedLoss, playFixedWin } from './zhen-sha-helpers';

/**
 * Browser-level closed loop for the daily page (`#/daily`) and the hub's
 * "今日一局" entry, shared by every Playwright project that wires it in.
 *
 * The fixed clock is local noon on a date the shared rotation assigns to Zhen
 * Sha (2026-12-08), so the date key cannot drift across midnight. The round
 * itself is driven only by the existing `zhen-sha-helpers.ts` debug seam; this
 * module never re-implements a game driver.
 *
 * The flow proves: the hub entry names today's game, `#/daily` resolves the
 * same game and date, the unplayed CTA lands on the canonical daily game URL,
 * a fixed win is frozen as one check-in, the played page shows that result and
 * a one-day streak, and replaying the same day cannot overwrite the first
 * result. A second case pins the 320x640 layout, the 44px primary action, the
 * absence of page-level network calls and `window.__playground`, and the
 * corrupt-storage empty state that still opens the round.
 *
 * `daily.spec.ts` only wires this function in today; the Chromium phone and
 * WebKit entries are #836's follow-up.
 */

/** The fixed rotation day: 2026-12-08 rotates to zhen-sha. */
const DAILY_DATE = '2026-12-08';
/** Local noon in UTC, so the fixed instant cannot fall on another date. */
const FIXED_TIME = new Date('2026-12-08T12:00:00Z');
const DAILY_GAME_ID = 'zhen-sha';
const DAILY_GAME_TITLE = '镇煞';
const DAILY_START_HREF = `#/games/${DAILY_GAME_ID}?daily=${DAILY_DATE}`;
const DAILY_RECORD_KEY = 'playground:v1:daily.history';
const MIN_TOUCH_TARGET = 44;

interface StoredDailyCard {
  readonly gameId: string;
  readonly gameTitle: string;
  readonly result: 'won' | 'lost' | 'ended';
  readonly primaryNumber: number;
  readonly secondaryNumbers: readonly number[];
  readonly timeLabel: string;
  readonly accent: string;
}

interface StoredDailyRecord {
  readonly version: number;
  readonly entries: ReadonlyArray<{
    readonly date: string;
    readonly game: string;
    readonly card: StoredDailyCard;
  }>;
}

interface DebugSeam {
  readonly gameId?: string;
}

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __dailyNetworkProbe?: NetworkProbeState;
}

/** Install the fixed clock before the first navigation. */
async function installFixedClock(page: Page): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
}

/** Install fetch / XHR / WebSocket counters before the first navigation. */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: NetworkProbeState = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as NetworkProbeWindow).__dailyNetworkProbe = probe;

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      probe.fetch += 1;
      probe.urls.push(String(input));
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
      Reflect.apply(originalOpen, this, [method, url, async, username, password]);
    } as typeof XMLHttpRequest.prototype.open;

    const NativeWebSocket = window.WebSocket;
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        probe.websocket += 1;
        probe.urls.push(String(args[0]));
        return Reflect.construct(target, args);
      },
    });
  });
}

function readNetworkProbe(page: Page): Promise<NetworkProbeState> {
  return page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow).__dailyNetworkProbe;
    if (!probe) {
      throw new Error('the network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

/** Clear the load-time counters so only the driven flow is measured. */
async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow).__dailyNetworkProbe;
    if (!probe) {
      throw new Error('the network probe is not installed');
    }
    probe.fetch = 0;
    probe.xhr = 0;
    probe.websocket = 0;
    probe.urls.length = 0;
  });
}

/**
 * Prove the counters are wired before the measured window starts: a `data:`
 * fetch and XHR open exercise both wrappers without touching the network.
 */
async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  await page.evaluate(async () => {
    await fetch('data:text/plain,daily-network-probe').catch(() => undefined);
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,daily-network-probe');
    } catch {
      // Counting happens in `open`; a rejected data: URL still proves it ran.
    }
  });
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, 'the fetch probe must count the self-test fetch').toBe(1);
  expect(probe.xhr, 'the XHR probe must count the self-test open').toBe(1);
  await resetNetworkProbe(page);
}

/** Assert no page-level fetch, XHR or WebSocket happened since the last reset. */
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

/** True when the page installed the game debug seam, whatever its shape. */
function hasDebugSeam(page: Page): Promise<boolean> {
  return page.evaluate(() => Object.hasOwn(window, '__playground'));
}

async function expectNoDebugSeam(page: Page, label: string): Promise<void> {
  expect(
    await hasDebugSeam(page),
    `${label}: window.__playground must not be installed`,
  ).toBe(false);
}

/** Wait until the daily page (from any entry) owns the screen. */
async function expectDailyPage(page: Page): Promise<void> {
  await expect(page.getByTestId('daily-page')).toBeVisible();
  await expect(page).toHaveTitle('每日一局 · Playground Arcade');
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'daily');
  await expect(page.locator('#view')).toHaveClass(/view--daily/);
  await expect(page.locator('#view h1')).toHaveCount(1);
}

/** Read the versioned daily record list as the app wrote it. */
function readDailyRecord(page: Page): Promise<StoredDailyRecord | null> {
  return page.evaluate(
    (key) => {
      const raw = localStorage.getItem(key);
      return raw === null ? null : (JSON.parse(raw) as StoredDailyRecord);
    },
    DAILY_RECORD_KEY,
  );
}

/**
 * Open the canonical daily game URL with the debug seam appended.
 *
 * The CTA itself must stay debug-free; this is only the observation entry the
 * fixed driver needs.
 */
async function openDailyDebugGame(page: Page): Promise<void> {
  await page.goto(`/${DAILY_START_HREF}&debug=1`);
  await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __playground?: DebugSeam }).__playground
            ?.gameId ?? null,
      ),
    )
    .toBe(DAILY_GAME_ID);
}

export function defineDailyCases(): void {
  // The fixed instant is local noon in UTC; pinning the browser zone keeps the
  // date key identical on every CI host.
  test.use({ timezoneId: 'UTC' });

  test('hub entry → #/daily → fixed win → played state, and a replay cannot overwrite it', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    // Guard the fixture against rotation drift before driving the browser.
    const plan = dailyPlanFor(DAILY_DATE);
    if (!plan.ok) {
      throw new Error(`the fixed daily date must resolve: ${plan.code}`);
    }
    expect(plan.gameId).toBe(DAILY_GAME_ID);

    await installFixedClock(page);
    await installNetworkProbe(page);

    await page.goto('/');
    const hubEntry = page.getByTestId('enter-daily');
    await expect(hubEntry).toBeVisible();
    await expect(hubEntry).toContainText('今日一局');
    await expect(hubEntry).toContainText(DAILY_GAME_TITLE);
    await expect(hubEntry).toHaveAttribute('href', '#/daily');
    await expectNoDebugSeam(page, 'the hub before opening #/daily');

    await hubEntry.click();
    await expectDailyPage(page);
    await expectNoDebugSeam(page, 'opening #/daily');
    await expect(page.getByTestId('daily-today')).toHaveAttribute(
      'data-game-id',
      DAILY_GAME_ID,
    );
    await expect(page.getByTestId('daily-today')).toHaveAttribute(
      'data-date',
      DAILY_DATE,
    );
    await expect(page.getByTestId('daily-unplayed')).toBeVisible();
    const startHref = await page
      .getByTestId('daily-start')
      .getAttribute('href');
    expect(
      startHref,
      'the unplayed CTA must point at the canonical daily game URL',
    ).toBe(DAILY_START_HREF);
    await expectNoNetworkCalls(page, 'loading #/daily from the hub');

    // The production CTA opens the daily round without the debug seam.
    await page.getByTestId('daily-start').click();
    await expect
      .poll(() => page.evaluate(() => window.location.hash))
      .toBe(DAILY_START_HREF);
    await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
    await expect(page.locator('#app')).toHaveAttribute('data-route', 'game');

    // Re-open the same daily link with the debug seam and play the fixed win.
    await openDailyDebugGame(page);
    await verifyNetworkProbe(page);
    const win = await playFixedWin(page);
    expect(win.status).toBe('won');
    await expect(page.getByTestId('settlement')).toBeVisible();
    await expect
      .poll(() => readDailyRecord(page))
      .not.toBeNull();
    const firstRecord = await readDailyRecord(page);
    expect(firstRecord?.entries).toHaveLength(1);
    expect(firstRecord?.entries[0]?.date).toBe(DAILY_DATE);
    expect(firstRecord?.entries[0]?.game).toBe(DAILY_GAME_ID);
    expect(firstRecord?.entries[0]?.card.result).toBe('won');

    // Back on #/daily the played state shows the saved result and streak.
    await page.evaluate(() => {
      window.location.hash = '#/daily';
    });
    await expectDailyPage(page);
    await expectNoDebugSeam(page, 'returning to the played #/daily');
    await expect(page.getByTestId('daily-played')).toBeVisible();
    await expect(page.getByTestId('daily-result')).toHaveText('胜利');
    await expect(page.getByTestId('daily-streak')).toHaveText('连续 1 天');
    const firstNumbers = await page.getByTestId('daily-numbers').innerText();

    // Replay the same day to a fixed loss. The first write wins, so the page
    // and the stored record must stay exactly as they were.
    await openDailyDebugGame(page);
    const loss = await playFixedLoss(page);
    expect(loss.status).toBe('lost');
    await expect(page.getByTestId('settlement')).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = '#/daily';
    });
    await expectDailyPage(page);
    await expect(page.getByTestId('daily-result')).toHaveText('胜利');
    await expect(page.getByTestId('daily-streak')).toHaveText('连续 1 天');
    expect(await page.getByTestId('daily-numbers').innerText()).toBe(
      firstNumbers,
    );
    expect(await readDailyRecord(page)).toEqual(firstRecord);

    await expectNoNetworkCalls(page, 'the whole daily flow');
    await expectNoDebugSeam(page, 'the final #/daily view');
  });

  test('fits 320x640, keeps a 44px CTA, and stays playable with corrupt storage', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    await installFixedClock(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await installNetworkProbe(page);

    await page.goto('/#/daily');
    await expectDailyPage(page);
    await expect(page.getByTestId('daily-unplayed')).toBeVisible();
    await expectNoDebugSeam(page, 'the 320x640 #/daily page');

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.innerWidth).toBe(320);
    expect(
      overflow.scrollWidth - overflow.innerWidth,
      'the 320x640 daily page must not scroll horizontally',
    ).toBeLessThanOrEqual(1);

    const cta = page.getByTestId('daily-start');
    const box = await cta.boundingBox();
    expect(box, 'the daily CTA must render a box').not.toBeNull();
    if (box !== null) {
      expect(
        box.width,
        `the daily CTA must be at least ${MIN_TOUCH_TARGET}px wide`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      expect(
        box.height,
        `the daily CTA must be at least ${MIN_TOUCH_TARGET}px tall`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }
    await expectNoNetworkCalls(page, 'the 320x640 #/daily page');

    // Corrupt storage must fall back to the empty state, clear the bad value
    // and still open today's round.
    await page.evaluate(
      (key) => localStorage.setItem(key, '{not-json'),
      DAILY_RECORD_KEY,
    );
    await page.reload();
    await expectDailyPage(page);
    await expect(page.getByTestId('daily-unplayed')).toBeVisible();
    await expect(page.getByTestId('daily-start')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate((key) => localStorage.getItem(key), DAILY_RECORD_KEY),
      )
      .toBeNull();

    await resetNetworkProbe(page);
    await page.getByTestId('daily-start').click();
    await expect
      .poll(() => page.evaluate(() => window.location.hash))
      .toBe(DAILY_START_HREF);
    await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
    await expectNoNetworkCalls(
      page,
      'opening the daily round from corrupt storage',
    );
  });
}
