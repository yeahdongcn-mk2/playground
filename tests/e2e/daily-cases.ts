import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { dailyPlanFor } from '../../src/share/daily';
import { readState as readSnakeState } from './snake-helpers';
import {
  playFixedLoss,
  playFixedWin,
  readState as readZhenShaState,
} from './zhen-sha-helpers';
import {
  difficultySettleQuery,
  expectDifficultySelector,
  expectDifficultyTier,
  readDifficultyPreference,
  settleGameRound,
  writeDifficultyPreference,
  type DifficultyGameId,
  type DifficultyTier,
} from './difficulty-e2e';

/**
 * Browser-level closed loop for the daily page (`#/daily`) and the hub's
 * "今日一局" entry, shared by every Playwright project that wires it in.
 *
 * The fixed clock is local noon on a date the shared rotation assigns to Zhen
 * Sha (2026-12-08), so the date key cannot drift across midnight. Both rounds
 * are driven only through the games' existing debug seams (`zhen-sha-helpers.ts`
 * for the fixed duel and Snake's `?debug=1&ticks=` path); this module never
 * re-implements game rules.
 *
 * The flow proves: the hub entry names today's game, `#/daily` resolves the
 * same game and date, the date's deterministic seed reaches the Zhen Sha debug
 * seam through `?daily=`, the unplayed CTA lands on the canonical daily game
 * URL, a fixed win is frozen as one check-in, the played page shows that result
 * and a one-day streak, and replaying the same day cannot overwrite the first
 * result. The clock then advances to the next day: `#/daily` rotates to Snake,
 * its CTA points at the next day, a fixed-tick Snake settlement makes it two
 * consecutive days and two records, and replaying that day cannot overwrite
 * the next day's first write. A second case pins the 320x640 layout, the 44px
 * primary action, the absence of page-level network calls and
 * `window.__playground`, and the corrupt-storage empty state that still opens
 * the round.
 *
 * `daily.spec.ts` (desktop Chromium), `daily.mobile.spec.ts` (Chromium phone)
 * and `daily.mobile.webkit.spec.ts` (WebKit phone) all only wire this function
 * in, so the three projects cannot drift into separately maintained copies.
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

/** One fresh rotation date per difficulty-enabled daily game. */
const DAILY_DIFFICULTY_GAMES: ReadonlyArray<{
  readonly gameId: DifficultyGameId;
  readonly date: string;
}> = [
  { gameId: 'snake', date: '2026-12-15' },
  { gameId: 'tetris', date: '2026-12-10' },
  { gameId: '2048', date: '2026-12-11' },
  { gameId: 'breakout', date: '2026-12-12' },
];

const PREFERRED_TIERS: readonly DifficultyTier[] = ['easy', 'hard'];

/** The next rotation day: 2026-12-09 rotates back to snake. */
const NEXT_DAILY_DATE = '2026-12-09';
/** Local noon on the next day; the UTC timezone pin keeps its date key stable. */
const NEXT_FIXED_TIME = new Date(`${NEXT_DAILY_DATE}T12:00:00Z`);
/** Five minutes later on the same day, so a replay's card time label differs. */
const NEXT_REPLAY_TIME = new Date(`${NEXT_DAILY_DATE}T12:05:00Z`);
const NEXT_DAILY_GAME_ID = 'snake';
const NEXT_DAILY_GAME_TITLE = '贪食蛇';
const NEXT_START_HREF = `#/games/${NEXT_DAILY_GAME_ID}?daily=${NEXT_DAILY_DATE}`;
/**
 * Snake opens at (10, 10) heading right on a 20x20 board. Ten fixed ticks
 * reach the right wall whatever fruit lies on the way, so twelve requested
 * ticks always settle the round; the fixed-tick loop stops at that death tick,
 * while `data-debug-ticks` still reports the requested count.
 */
const SNAKE_DAILY_TICKS = 12;
/** A fruit one cell in front of the opening head, so the replay eats it. */
const SNAKE_REPLAY_QUERY = 'food=11,10';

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

/** One day's expected unplayed state. */
interface ExpectedDailyDay {
  readonly date: string;
  readonly gameId: string;
  readonly gameTitle: string;
  readonly startHref: string;
}

/**
 * Assert the unplayed daily page for one expected date and game, including the
 * canonical CTA target. Both days share this contract, so rotation drift is
 * guarded in one place instead of two near-copies.
 */
async function expectUnplayedDaily(
  page: Page,
  expected: ExpectedDailyDay,
): Promise<void> {
  await expect(page.getByTestId('daily-today')).toHaveAttribute(
    'data-game-id',
    expected.gameId,
  );
  await expect(page.getByTestId('daily-today')).toHaveAttribute(
    'data-date',
    expected.date,
  );
  await expect(page.getByTestId('daily-game')).toHaveText(expected.gameTitle);
  await expect(page.getByTestId('daily-unplayed')).toBeVisible();
  expect(
    await page.getByTestId('daily-start').getAttribute('href'),
    'the unplayed CTA must point at the expected daily game URL',
  ).toBe(expected.startHref);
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
  // The production mount before this debug entry can tick once and flush the
  // daily round to `playground:v1:zhen-sha.run`; the debug mount then blocks
  // every input and `step()` behind the resume prompt. Discard that prompt so
  // the fixed debug driver starts from tick 0 with the same daily seed.
  const resumePrompt = page.getByTestId('run-resume-prompt');
  if ((await resumePrompt.count()) > 0) {
    await expect(resumePrompt).toBeVisible();
    await page.getByTestId('run-discard').click();
    await expect(resumePrompt).toHaveCount(0);
  }
}

/**
 * Play the next day's Snake round through its existing `?debug=1&ticks=` seam.
 *
 * The round starts through the real overlay button, then the fixed tick count
 * drives the snake into the right wall. The first settlement must grow the
 * daily record list to `expectedEntries`; a replayed settlement must leave it
 * unchanged, so the helper always waits for that exact count.
 */
async function settleSnakeDailyRound(
  page: Page,
  expectedEntries: number,
  extraQuery = '',
): Promise<void> {
  await page.goto(
    `/${NEXT_START_HREF}&debug=1&ticks=${SNAKE_DAILY_TICKS}${extraQuery}`,
  );
  const game = page.getByTestId('snake-game');
  await expect(game).toBeVisible();
  // Wait for the new mount's own seam: the ready attribute is static markup,
  // while the seam is installed only after the runtime has wired the controls.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as unknown as { __playground?: DebugSeam }).__playground
              ?.gameId ?? null,
        ),
      { timeout: 20_000 },
    )
    .toBe(NEXT_DAILY_GAME_ID);
  await expect(game).toHaveAttribute('data-status', 'ready', {
    timeout: 20_000,
  });
  await page
    .getByTestId('overlay')
    .getByRole('button', { name: '开始游戏' })
    .click();
  await expect(game).toHaveAttribute('data-status', 'gameover', {
    timeout: 15_000,
  });
  await expect(game).toHaveAttribute(
    'data-debug-ticks',
    String(SNAKE_DAILY_TICKS),
  );
  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect
    .poll(async () => (await readDailyRecord(page))?.entries.length ?? 0)
    .toBe(expectedEntries);
}

export function defineDailyCases(): void {
  // The fixed instant is local noon in UTC; pinning the browser zone keeps the
  // date key identical on every CI host.
  test.use({ timezoneId: 'UTC' });

  test('hub entry → #/daily → seed → fixed win → next-day rotation and streak, and replays cannot overwrite it', async ({
    page,
  }) => {
    test.setTimeout(420_000);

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
    await expectUnplayedDaily(page, {
      date: DAILY_DATE,
      gameId: DAILY_GAME_ID,
      gameTitle: DAILY_GAME_TITLE,
      startHref: DAILY_START_HREF,
    });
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
    // The date's deterministic seed must reach the game through `?daily=`, not
    // through a debug `?seed=` value.
    expect(
      (await readZhenShaState(page)).seed,
      'the daily seed must reach the Zhen Sha debug seam through ?daily=',
    ).toBe(plan.seed);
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

    // The day-1 leg ends before the reload, so these cover the debug round's
    // traffic and teardown on the document where they actually happened.
    await expectNoNetworkCalls(page, 'the first day daily flow');
    await expectNoDebugSeam(page, 'the first day #/daily view');

    // ---- The next calendar day rotates to Snake ----
    // Moving the frozen clock forward keeps local noon, so the date key is
    // stable and #/daily must derive the next game from the new date.
    await page.clock.setFixedTime(NEXT_FIXED_TIME);
    await page.reload();
    await expectDailyPage(page);
    // The fresh document mounts no game; this pins that #/daily itself never
    // installs a seam. The day-1 debug round's teardown ran before the reload.
    await expectNoDebugSeam(page, 'reloading #/daily on the next day');
    await expectUnplayedDaily(page, {
      date: NEXT_DAILY_DATE,
      gameId: NEXT_DAILY_GAME_ID,
      gameTitle: NEXT_DAILY_GAME_TITLE,
      startHref: NEXT_START_HREF,
    });
    await expectNoNetworkCalls(page, 'reloading #/daily on the next day');

    // The real CTA still lands on the canonical next-day round.
    await page.getByTestId('daily-start').click();
    await expect
      .poll(() => page.evaluate(() => window.location.hash))
      .toBe(NEXT_START_HREF);
    await expect(page.getByTestId('snake-game')).toBeVisible();
    await expect(page.locator('#app')).toHaveAttribute('data-route', 'game');

    // Settle the next day with Snake's existing fixed-tick seam. Two records
    // now exist, newest first, and the first day's record is untouched.
    await settleSnakeDailyRound(page, 2);
    const secondDayRecord = await readDailyRecord(page);
    expect(secondDayRecord?.entries).toHaveLength(2);
    expect(secondDayRecord?.entries[0]?.date).toBe(NEXT_DAILY_DATE);
    expect(secondDayRecord?.entries[0]?.game).toBe(NEXT_DAILY_GAME_ID);
    expect(secondDayRecord?.entries[0]?.card.result).toBe('lost');
    expect(secondDayRecord?.entries[1]).toEqual(firstRecord?.entries[0]);
    const secondDayFirstWrite = secondDayRecord?.entries[0];

    // Back on #/daily the two consecutive days show a two-day streak.
    await page.evaluate(() => {
      window.location.hash = '#/daily';
    });
    await expectDailyPage(page);
    await expect(page.getByTestId('daily-played')).toBeVisible();
    await expect(page.getByTestId('daily-result')).toHaveText('失败');
    await expect(page.getByTestId('daily-streak')).toHaveText('连续 2 天');
    const secondDayNumbers = await page.getByTestId('daily-numbers').innerText();

    // The saved card scored nothing from the daily seed's opening fruit, which
    // sits off the snake's opening row, and it was written at local noon.
    expect(secondDayFirstWrite?.card.primaryNumber).toBe(0);
    expect(secondDayFirstWrite?.card.timeLabel).toBe(
      `${NEXT_DAILY_DATE} 12:00`,
    );
    // Replay five minutes later with a forced fruit: the replay settles a
    // later, non-zero card, so keeping the first record unchanged proves the
    // day's first write won.
    await page.clock.setFixedTime(NEXT_REPLAY_TIME);
    await settleSnakeDailyRound(page, 2, `&${SNAKE_REPLAY_QUERY}`);
    const replayScore = (await readSnakeState(page)).score;
    expect(
      replayScore,
      'the replayed round must settle a card with a score',
    ).toBeGreaterThan(0);
    expect(
      replayScore,
      'the replayed round must settle a different card than the saved one',
    ).not.toBe(secondDayFirstWrite?.card.primaryNumber);
    await page.evaluate(() => {
      window.location.hash = '#/daily';
    });
    await expectDailyPage(page);
    await expect(page.getByTestId('daily-streak')).toHaveText('连续 2 天');
    expect(await page.getByTestId('daily-numbers').innerText()).toBe(
      secondDayNumbers,
    );
    const replayedNextDayRecord = await readDailyRecord(page);
    expect(replayedNextDayRecord?.entries).toHaveLength(2);
    expect(replayedNextDayRecord?.entries[0]).toEqual(secondDayFirstWrite);

    await expectNoNetworkCalls(page, 'the replayed next-day leg');
    await expectNoDebugSeam(page, 'the final next-day #/daily view');

    // A daily round is always normal, whatever local preference each of the
    // four difficulty games holds, and settling it never rewrites that
    // preference. Each game gets a fresh rotation date and both non-normal
    // local preferences.
    for (const { gameId, date } of DAILY_DIFFICULTY_GAMES) {
      const plan = dailyPlanFor(date);
      if (!plan.ok) {
        throw new Error(`the fixed daily date ${date} must resolve: ${plan.code}`);
      }
      expect(plan.gameId, `${date} must rotate to ${gameId}`).toBe(gameId);

      for (const preferred of PREFERRED_TIERS) {
        await test.step(`${gameId} daily is normal with ${preferred} preference`, async () => {
          await page.clock.setFixedTime(new Date(`${date}T12:00:00Z`));
          await writeDifficultyPreference(page, gameId, preferred);

          // Open the daily round normally through its debug seam and prove
          // the tier is normal — not the stored preference.
          await page.goto(`/#/games/${gameId}?daily=${date}&debug=1`);
          // Hash-only navigations keep the previous route mounted until the
          // shell handles hashchange; reload so this is a fresh daily mount.
          await page.reload();
          const root = page.getByTestId(`${gameId}-game`);
          await expect(root).toBeVisible();
          await expect
            .poll(
              () =>
                page.evaluate(
                  () =>
                    (window as unknown as { __playground?: DebugSeam })
                      .__playground?.gameId ?? null,
                ),
              { timeout: 20_000 },
            )
            .toBe(gameId);
          await expectDifficultyTier(page, gameId, 'normal');
          expect(
            await readDifficultyPreference(page, gameId),
            `${gameId} daily open must keep the local ${preferred} preference`,
          ).toBe(preferred);

          // Settle the daily round at normal; the local preference must still
          // be untouched and the day's record must name this game.
          await page.goto(
            `/#/games/${gameId}?daily=${date}&${difficultySettleQuery(gameId)}`,
          );
          await page.reload();
          await expect(root).toBeVisible();
          await expectDifficultySelector(page, 'normal');
          await settleGameRound(page, gameId);
          expect(
            await readDifficultyPreference(page, gameId),
            `${gameId} daily settlement must keep the local ${preferred} preference`,
          ).toBe(preferred);
          const record = await readDailyRecord(page);
          expect(
            record?.entries.some(
              (entry) => entry.date === date && entry.game === gameId,
            ),
            `${gameId} daily settlement must record ${date}`,
          ).toBe(true);
        });
      }
    }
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
