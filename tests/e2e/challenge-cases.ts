import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  challengeHref,
  decodeChallengeLink,
  encodeChallengeLink,
} from '../../src/share/challenge-link';
import {
  DIFFICULTY_GAME_IDS,
  DIFFICULTY_TIERS,
  cleanContextOptions,
  difficultyKey,
  difficultySettleQuery,
  expectDifficultySelector,
  expectDifficultyTier,
  settleGameRound,
} from './difficulty-e2e';
import {
  createSeededRng,
  DEFAULT_SNAKE_CONFIG,
  SnakeEngine,
  type SnakeSnapshot,
} from '../../src/games/snake/engine';
import {
  SNAKE_REPORT_SUMMARY_ACCENT,
  SNAKE_REPORT_SUMMARY_TITLE,
} from '../../src/games/snake/report';

/*
 * Closed loop for a deterministic challenge link.
 *
 * Snake is the representative game: its start layout is fixed, its first fruit
 * comes from the round seed, and one wall crash settles the round. `FIXTURE_SEED`
 * is chosen so that the first fruit sits directly in front of the opening snake,
 * which means the challenge replay needs no steering at all — the fixed
 * "start and wait" action scores exactly one fruit before the snake hits the
 * wall. `challenge-start.spec.ts` owns the general same-seed determinism proof.
 *
 * The first round is opened with `?debug=1&seed=<FIXTURE_SEED>` only to pin the
 * seed; the generated challenge link itself must carry no `debug` query, and the
 * page it opens must never install `window.__playground`.
 *
 * The same cases are shared by the desktop, Chromium phone and WebKit phone
 * entries. Input differences (keyboard / D-pad) and clipboard capability
 * differences (Chromium grants, WebKit falls back) are selected from the
 * Playwright project here, so each spec entry only calls
 * `defineChallengeCases()` and the assertions cannot drift between engines.
 */

/** Seed whose first fruit is directly in front of the opening snake. */
const FIXTURE_SEED = 6;

/** The deterministic first fruit for {@link FIXTURE_SEED}. */
const FIRST_FRUIT = { x: 11, y: 10 } as const;

/** The opening snake head, used to prove the fruit sits one cell ahead. */
const OPENING_HEAD = { x: 10, y: 10 } as const;

/** Score of the fixed loss used as the friend's target (the first round). */
const TARGET_SCORE = 0;

/** Score one fruit is worth, which the fixed replay earns before the crash. */
const REPLAY_SCORE = DEFAULT_SNAKE_CONFIG.scorePerFood;

/** Minimum touch target, in CSS pixels, for the primary challenge actions. */
const MIN_TOUCH_TARGET = 44;

/** Time label used by the deterministic cross-game fixture card. */
const FIXTURE_TIME_LABEL = '2026-12-06 12:00';

/**
 * A valid challenge code for a *different* challenge-enabled game.
 *
 * Opening it on `#/games/snake` must report the cross-game reason instead of
 * silently starting a challenge or pretending the code is corrupt.
 */
const CROSS_GAME_CODE = encodeChallengeLink({
  gameId: 'tetris',
  seed: 0x0badf00d,
  config: { difficulty: 'hard' },
  card: {
    gameId: 'tetris',
    gameTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 2400,
    secondaryNumbers: [12, 2],
    timeLabel: FIXTURE_TIME_LABEL,
    accent: '#c084fc',
  },
});

const DIFFICULTY_CHALLENGE_SEED = 0x1234abcd;

/** Titles for the friend card attached to each deterministic difficulty link. */
const DIFFICULTY_GAME_TITLES = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
} as const;

/** Build a production challenge hash requesting one game at one tier. */
function difficultyChallengeHref(
  gameId: (typeof DIFFICULTY_GAME_IDS)[number],
  tier: (typeof DIFFICULTY_TIERS)[number],
): string {
  const code = encodeChallengeLink({
    gameId,
    seed: DIFFICULTY_CHALLENGE_SEED,
    config: { difficulty: tier },
    card: {
      gameId,
      gameTitle: DIFFICULTY_GAME_TITLES[gameId],
      result: 'lost',
      primaryNumber: 0,
      secondaryNumbers: [3, 150],
      timeLabel: FIXTURE_TIME_LABEL,
      accent: '#a3e635',
    },
  });
  return challengeHref(gameId, code);
}

interface DebugSeam {
  readonly gameId?: string;
  readonly getState?: () => SnakeSnapshot;
}

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __challengeNetworkProbe?: NetworkProbeState;
}

interface DebugSeamWatchState {
  assignments: number;
}

interface DebugSeamWatchWindow extends Window {
  __challengeSeamWatch?: DebugSeamWatchState;
}

/** Whether the page exposed the debug seam under `window.__playground`. */
function debugGameId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const api = (window as unknown as { __playground?: DebugSeam })
      .__playground;
    return api?.gameId ?? null;
  });
}

/** Whether the property exists at all, regardless of the seam's shape. */
function hasDebugSeam(page: Page): Promise<boolean> {
  return page.evaluate(() => Object.hasOwn(window, '__playground'));
}

/** Read the opening snapshot through the section's debug-only seam. */
function readOpening(page: Page): Promise<SnakeSnapshot> {
  return page.evaluate(() => {
    const api = (window as unknown as { __playground?: DebugSeam })
      .__playground;
    if (!api?.getState) {
      throw new Error('the Snake debug seam is not available');
    }
    return api.getState();
  });
}

/**
 * Encode a valid challenge code for the fixture round, then damage it.
 *
 * Dropping the final base64url character leaves a string the codec cannot
 * decode, so the test proves the notice comes from a corrupt code rather than
 * from a missing or cross-game parameter.
 */
function damagedChallengeCode(): string {
  const valid = encodeChallengeLink({
    gameId: 'snake',
    seed: FIXTURE_SEED,
    config: { difficulty: 'normal' },
    card: {
      gameId: 'snake',
      gameTitle: SNAKE_REPORT_SUMMARY_TITLE,
      result: 'lost',
      primaryNumber: TARGET_SCORE,
      secondaryNumbers: [3, 150],
      timeLabel: FIXTURE_TIME_LABEL,
      accent: SNAKE_REPORT_SUMMARY_ACCENT,
    },
  });
  return valid.slice(0, -1);
}

/** Whether the current Playwright project runs a touch device. */
function usesTouchInput(): boolean {
  return test.info().project.use.hasTouch === true;
}

/**
 * Track every `window.__playground` appearance without defining the property.
 *
 * A one-shot assertion can miss a seam that was installed for a moment during
 * the round, so the challenge page polls its own global while the case runs.
 * The final assertion still checks the property is absent right now, and the
 * counter proves it was never installed at any earlier point either.
 */
async function installDebugSeamWatch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: DebugSeamWatchState = { assignments: 0 };
    const watched = window as unknown as DebugSeamWatchWindow;
    watched.__challengeSeamWatch = state;
    setInterval(() => {
      if (Object.hasOwn(window, '__playground')) {
        state.assignments += 1;
      }
    }, 10);
  });
}

/** Assert the challenge page never exposed its debug seam. */
async function assertNoDebugSeam(page: Page, label: string): Promise<void> {
  expect(await hasDebugSeam(page), `${label}: window.__playground must be absent`).toBe(
    false,
  );
  const assignments = await page.evaluate(
    () =>
      (window as unknown as DebugSeamWatchWindow).__challengeSeamWatch
        ?.assignments ?? -1,
  );
  expect(
    assignments,
    `${label}: window.__playground must never be installed during the round`,
  ).toBe(0);
}

/**
 * Install fetch / XHR / WebSocket counters before the first navigation.
 *
 * Document, script and image loads are not counted: the contract is that the
 * app itself never reaches the network after a page has loaded. The probe is
 * re-created on every navigation, so a fresh challenge page starts at zero.
 */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: NetworkProbeState = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as NetworkProbeWindow).__challengeNetworkProbe = probe;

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

/** Read the counters of the probe installed by {@link installNetworkProbe}. */
function readNetworkProbe(page: Page): Promise<NetworkProbeState> {
  return page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__challengeNetworkProbe;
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

/** Clear the counters after a page has finished loading. */
async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__challengeNetworkProbe;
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
 * Prove the three counters are wired before the measured window starts.
 *
 * A fetch and an XHR `open` on a `data:` URL exercise the wrappers without
 * touching the network; the WebSocket constructor is only counted when the app
 * really creates a socket, so it needs no positive control here.
 */
async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  await page.evaluate(async () => {
    await fetch('data:text/plain,challenge-network-probe').catch(() => undefined);
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,challenge-network-probe');
    } catch {
      // Counting happens in `open`; a platform rejecting the data: URL still
      // proves the wrapper ran.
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

/** Assert a control keeps the 44px minimum on both axes. */
async function expectTouchTarget(
  target: Locator,
  label: string,
): Promise<void> {
  const box = await target.boundingBox();
  expect(box, `${label} must render a box`).not.toBeNull();
  if (box === null) {
    return;
  }
  expect(box.width, `${label} must be at least ${MIN_TOUCH_TARGET}px wide`).toBeGreaterThanOrEqual(
    MIN_TOUCH_TARGET,
  );
  expect(box.height, `${label} must be at least ${MIN_TOUCH_TARGET}px tall`).toBeGreaterThanOrEqual(
    MIN_TOUCH_TARGET,
  );
}

/**
 * Open Snake with the fixed debug seed and wait for real readiness.
 *
 * `data-status="ready"` is static markup and the canvas exists before the
 * Canvas 2D runtime binds its keyboard, so the wait also polls for the installed
 * debug seam and the enabled start button. Only then is pressing a direction
 * key guaranteed to start the run.
 */
async function openSeededSnake(page: Page): Promise<SnakeSnapshot> {
  await page.goto(`/#/games/snake?debug=1&seed=${FIXTURE_SEED}`);
  await expect(page.getByTestId('snake-game')).toHaveAttribute(
    'data-status',
    'ready',
    { timeout: 20_000 },
  );
  await expect
    .poll(() => debugGameId(page), { timeout: 20_000 })
    .toBe('snake');
  await expect(
    page.getByTestId('overlay').getByRole('button', { name: '开始游戏' }),
  ).toBeEnabled();
  await expect(
    page.locator('[data-testid="snake-board"] canvas'),
  ).toBeVisible();
  return readOpening(page);
}

/** Start the ready round and immediately turn into the top wall. */
async function startAndCrash(page: Page): Promise<void> {
  if (usesTouchInput()) {
    const up = page.getByTestId('dpad').locator('[data-direction="up"]');
    await expect(up).toBeVisible();
    await up.click();
  } else {
    await page.keyboard.press('ArrowUp');
  }
}

/** Start the ready round without steering, then turn up into the top wall. */
async function startNormallyAndTurnUp(page: Page): Promise<void> {
  await page
    .getByTestId('overlay')
    .getByRole('button', { name: '开始游戏' })
    .click();
  await expect(page.getByTestId('snake-game')).toHaveAttribute(
    'data-status',
    'running',
  );
  if (usesTouchInput()) {
    await page.getByTestId('dpad').locator('[data-direction="up"]').click();
  } else {
    await page.keyboard.press('ArrowUp');
  }
}

/**
 * Finish the pinned round as a zero-score loss.
 *
 * Pressing an allowed direction while the snake is still ready starts the run
 * facing that way. Turning up on the first tick drives straight into the top
 * wall before the snake can reach the fruit, so the settled card is always 0.
 */
async function playFixedLoss(page: Page): Promise<void> {
  await startAndCrash(page);
  await expect(page.getByTestId('snake-game')).toHaveAttribute(
    'data-status',
    'gameover',
    { timeout: 15_000 },
  );
  await expect(page.getByTestId('overlay-score')).toContainText(
    `本局 ${TARGET_SCORE} 分`,
  );
}

/** The browser engine behind the current Playwright project. */
function browserEngine(page: Page): string {
  return page.context().browser()?.browserType().name() ?? '';
}

/** Read the challenge link out of the settlement action. */
async function readChallengeLink(page: Page): Promise<string> {
  const status = page.getByTestId('challenge-settlement-status');
  await expect(status).toHaveText(
    /挑战链接已复制|剪贴板不可用，已为你选中挑战链接，请手动复制/,
  );

  const linkInput = page.getByTestId('challenge-link-input');
  const link = await linkInput.inputValue();

  // The clipboard path is the primary action. Chromium is the only engine the
  // suite can grant clipboard-read to, so only there is the clipboard polled;
  // WebKit keeps the same absolute link in the read-only field. When the
  // clipboard path announced success the fallback field is hidden, so a
  // non-Chromium success still verifies the field's value instead of its
  // visibility. Any other outcome must show the manual-copy field.
  if ((await status.textContent()) === '挑战链接已复制') {
    if (browserEngine(page) === 'chromium') {
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(link);
    } else {
      await expect(linkInput).toHaveValue(link);
    }
  } else {
    await expect(linkInput).toBeVisible();
  }

  return link;
}

/** Assert a clicked challenge link is exactly the canonical absolute link. */
function expectCanonicalChallengeLink(
  link: string,
  pageUrl: string,
): void {
  const pageUrlObject = new URL(pageUrl);
  const linkObject = new URL(link);

  expect(linkObject.origin, 'challenge links are absolute').toBe(
    pageUrlObject.origin,
  );
  expect(linkObject.pathname, 'the copied link keeps the page path').toBe(
    pageUrlObject.pathname,
  );
  expect(linkObject.search, 'the copied link drops the round debug query').toBe(
    '',
  );

  const hash = linkObject.hash;
  expect(hash).toMatch(/^#\/games\/snake\?/);
  const query = new URLSearchParams(hash.slice(hash.indexOf('?') + 1));
  expect([...query.keys()], 'the hash carries only the challenge').toEqual([
    'challenge',
  ]);
  const code = query.get('challenge') ?? '';
  expect(code).not.toBe('');
  expect(hash).toBe(challengeHref('snake', code));

  const decoded = decodeChallengeLink(code);
  if (!decoded.ok) {
    throw new Error(
      `the copied challenge code must decode: ${decoded.code} ${decoded.message}`,
    );
  }
  expect(decoded.gameId).toBe('snake');
  expect(decoded.seed).toBe(FIXTURE_SEED);
  expect(decoded.config).toEqual({ difficulty: 'normal' });
  expect(decoded.card.primaryNumber).toBe(TARGET_SCORE);
}

/**
 * Shared challenge cases.
 *
 * The desktop entry (`challenge.spec.ts`) and the two phone entries call this
 * exactly once. The tests stay at two per project so the documented Playwright
 * manifest counts do not move when the shared assertions are extended.
 */
export function defineChallengeCases(): void {
  test.describe('challenge closed loop', () => {
    // Chromium can grant clipboard access; WebKit cannot. Granting here keeps
    // the desktop success path on the clipboard and lets WebKit take the
    // visible read-only fallback without a separate spec-level option.
    test.beforeEach(async ({ context }) => {
      if (context.browser()?.browserType().name() === 'chromium') {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      }
    });

    test('a settled round hands over a link that replays the seed and wins the comparison', async ({
      browser,
      page,
    }) => {
      test.setTimeout(360_000);

      // Guard the fixture itself: if an engine change moves the first fruit, the
      // replay script below would no longer eat it without steering.
      const fixtureEngine = new SnakeEngine({
        rng: createSeededRng(FIXTURE_SEED),
      });
      expect(
        fixtureEngine.state.food,
        'FIXTURE_SEED must keep the first fruit directly in front of the snake',
      ).toEqual(FIRST_FRUIT);
      expect(REPLAY_SCORE, 'the replay must beat the target').toBeGreaterThan(
        TARGET_SCORE,
      );

      // Mirror both fixed scripts in Node so an engine change cannot silently
      // move the replay to a different score or leave the loss unsettled.
      const lossEngine = new SnakeEngine({ rng: createSeededRng(FIXTURE_SEED) });
      lossEngine.start();
      lossEngine.turn('up');
      for (let step = 0; step < 100 && lossEngine.currentStatus === 'running'; step += 1) {
        lossEngine.step();
      }
      expect(lossEngine.currentStatus).toBe('gameover');
      expect(lossEngine.state.score).toBe(TARGET_SCORE);

      const replayEngine = new SnakeEngine({ rng: createSeededRng(FIXTURE_SEED) });
      replayEngine.start();
      for (let step = 0; step < 100 && replayEngine.currentStatus === 'running'; step += 1) {
        replayEngine.step();
      }
      expect(replayEngine.currentStatus).toBe('gameover');
      expect(replayEngine.state.score).toBe(REPLAY_SCORE);

      // 1. Play a deterministic round to a fixed loss and open its settlement.
      //    The probe is installed before the first navigation; its self-test
      //    runs after the page is ready and clears the counters again.
      await installNetworkProbe(page);
      const opening = await openSeededSnake(page);
      expect(await readNetworkProbe(page)).toMatchObject({
        fetch: 0,
        xhr: 0,
        websocket: 0,
      });
      await verifyNetworkProbe(page);
      expect(opening.direction, 'the snake opens facing right').toBe('right');
      expect(opening.snake[0], 'the snake head opens at the fixed cell').toEqual(
        OPENING_HEAD,
      );
      expect(opening.food, 'the first fruit sits one cell ahead').toEqual({
        x: OPENING_HEAD.x + 1,
        y: OPENING_HEAD.y,
      });
      await playFixedLoss(page);

      const challengeRow = page
        .getByTestId('overlay-actions')
        .getByTestId('challenge-action');
      await expect(challengeRow).toBeVisible();
      const challengeButton = challengeRow.getByTestId('challenge-button');
      await expect(challengeButton).toBeVisible();
      await expect(challengeButton).toHaveText('发起挑战');
      await expectTouchTarget(challengeButton, 'the settlement challenge button');

      // 2. Click it and take the absolute link from the clipboard / fallback field.
      await challengeButton.click();
      const link = await readChallengeLink(page);
      expectCanonicalChallengeLink(link, page.url());
      await expectNoNetworkCalls(page, 'generating the first challenge link');

      // 3. Open the link in a fresh page. It must not expose the debug seam at
      //    any point, including while it loads.
      const friendPage = await page.context().newPage();
      const friendPageErrors: string[] = [];
      friendPage.on('pageerror', (error) => {
        friendPageErrors.push(error.message);
      });
      await installDebugSeamWatch(friendPage);
      await installNetworkProbe(friendPage);

      try {
        await friendPage.goto(link);
        await expect(friendPage.getByTestId('snake-game')).toHaveAttribute(
          'data-status',
          'ready',
          { timeout: 20_000 },
        );
        await assertNoDebugSeam(friendPage, 'opening the challenge link');
        await expectNoNetworkCalls(friendPage, 'opening the challenge link');

        const challengeCta = friendPage
          .getByTestId('overlay')
          .getByRole('button', { name: '开始游戏' });
        await expect(challengeCta).toBeVisible();
        await expectTouchTarget(challengeCta, 'the challenge page main CTA');

        // 4. Replay with a fixed action: start and wait. The seeded fruit is
        //    directly ahead, so the snake eats it, then crashes into the wall.
        await challengeCta.click();
        await expect(friendPage.getByTestId('score')).toHaveText(
          String(REPLAY_SCORE),
          { timeout: 10_000 },
        );
        await assertNoDebugSeam(friendPage, 'starting the challenge replay');
        await expect(friendPage.getByTestId('snake-game')).toHaveAttribute(
          'data-status',
          'gameover',
          { timeout: 15_000 },
        );
        await assertNoDebugSeam(friendPage, 'finishing the challenge replay');
        await expectNoNetworkCalls(friendPage, 'replaying the challenge round');

        // 5. The comparison block is the accessible "you / friend / win" result.
        const compare = friendPage.getByTestId('challenge-compare-view');
        await expect(compare).toBeVisible();
        await expect(compare).toHaveAttribute('role', 'status');
        await expect(compare).toHaveAttribute('data-outcome', 'win');
        await expect(compare).toContainText('你');
        await expect(compare).toContainText('朋友');
        await expect(
          friendPage.getByTestId('challenge-compare-outcome'),
        ).toHaveText('胜');
        await expect(
          friendPage.getByTestId('challenge-compare-yours-primary'),
        ).toHaveText(String(REPLAY_SCORE));
        await expect(
          friendPage.getByTestId('challenge-compare-target-primary'),
        ).toHaveText(String(TARGET_SCORE));
        const replayChallengeButton = friendPage
          .getByTestId('overlay-actions')
          .getByTestId('challenge-button');
        await expect(replayChallengeButton).toBeVisible();
        await expectTouchTarget(
          replayChallengeButton,
          'the challenge settlement button',
        );
        await assertNoDebugSeam(friendPage, 'showing the challenge comparison');
        await expectNoNetworkCalls(friendPage, 'showing the challenge comparison');

        // 6. Re-challenging from the comparison must encode the round that was
        //    just played, not the friend's card or the previous link.
        await replayChallengeButton.click();
        const rechallengeLink = await readChallengeLink(friendPage);
        expect(
          rechallengeLink,
          'the re-challenge link describes the replay round, not the original target',
        ).not.toBe(link);
        const rechallengeUrl = new URL(rechallengeLink);
        expect(rechallengeUrl.hash).toMatch(/^#\/games\/snake\?/);
        const rechallengeQuery = new URLSearchParams(
          rechallengeUrl.hash.slice(rechallengeUrl.hash.indexOf('?') + 1),
        );
        const rechallengeCode = rechallengeQuery.get('challenge') ?? '';
        expect(rechallengeCode).not.toBe('');
        const decoded = decodeChallengeLink(rechallengeCode);
        if (!decoded.ok) {
          throw new Error(
            `the re-challenge code must decode: ${decoded.code} ${decoded.message}`,
          );
        }
        expect(decoded.gameId).toBe('snake');
        expect(decoded.seed).toBe(FIXTURE_SEED);
        expect(decoded.config).toEqual({ difficulty: 'normal' });
        expect(decoded.card.primaryNumber).toBe(REPLAY_SCORE);
        expect(decoded.card.gameId).toBe('snake');
        await assertNoDebugSeam(friendPage, 'generating the re-challenge link');
        await expectNoNetworkCalls(friendPage, 'generating the re-challenge link');

        // 7. The minimum viewport must keep the *document* free of sideways
        //    scrolling. The settlement is still clipped by the square snake
        //    stage at this width; making the comparison readable there is a
        //    separate layout fix tracked by issue #814.
        await friendPage.setViewportSize({ width: 320, height: 640 });
        await assertNoDebugSeam(friendPage, 'resizing the challenge page');
        const overflow = await friendPage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        expect(overflow.innerWidth).toBe(320);
        // Compare against the viewport, not clientWidth: a vertical scrollbar
        // narrows clientWidth below the fixed 320px min-width even when nothing
        // scrolls sideways.
        expect(
          overflow.scrollWidth - overflow.innerWidth,
          'the 320×640 settlement must not scroll horizontally',
        ).toBeLessThanOrEqual(1);
        await expectNoNetworkCalls(friendPage, 'resizing the challenge page');

        expect(friendPageErrors, 'the challenge page must not throw').toEqual([]);
      } finally {
        await friendPage.close();
      }

      // Every difficulty-enabled game and every tier: a fresh context opens
      // the challenge link at the requested tier, and its settlement link
      // carries the tier that was actually in play.
      for (const gameId of DIFFICULTY_GAME_IDS) {
        for (const tier of DIFFICULTY_TIERS) {
          await test.step(`${gameId} challenge at ${tier}`, async () => {
            const href = difficultyChallengeHref(gameId, tier);
            const browserName = browser.browserType().name();
            const context = await browser.newContext(cleanContextOptions());
            if (browserName === 'chromium') {
              await context.grantPermissions([
                'clipboard-read',
                'clipboard-write',
              ]);
            }
            const freshPage = await context.newPage();
            try {
              // Observe the opening through the debug seam in a clean context;
              // no stored preference exists, so the tier can only come from
              // the challenge start configuration.
              await freshPage.goto(`/${href}&debug=1`);
              const root = freshPage.getByTestId(`${gameId}-game`);
              await expect(root).toBeVisible();
              await expect
                .poll(() =>
                  freshPage.evaluate(
                    () =>
                      (window as unknown as { __playground?: DebugSeam })
                        .__playground?.gameId ?? null,
                  ),
                )
                .toBe(gameId);
              await expectDifficultyTier(freshPage, gameId, tier);
              expect(
                await freshPage.evaluate(
                  (key) => localStorage.getItem(key),
                  difficultyKey(gameId),
                ),
                `${gameId} challenge open must not write a local preference`,
              ).toBeNull();

              // Settle the round at the same tier and replay the settlement
              // link: the current tier must be written back into it.
              await freshPage.goto(
                `/${href}&${difficultySettleQuery(gameId)}`,
              );
              // The URL only changes its hash, so reload to guarantee a fresh
              // mount at the deterministic settlement configuration.
              await freshPage.reload();
              await expect(root).toBeVisible();
              await expectDifficultySelector(freshPage, tier);
              await settleGameRound(freshPage, gameId);
              await expect(
                freshPage.getByTestId('challenge-compare-view'),
              ).toBeVisible();
              await freshPage
                .getByTestId('overlay-actions')
                .getByTestId('challenge-button')
                .click();
              const link = await readChallengeLink(freshPage);
              const linkUrl = new URL(link);
              expect(linkUrl.hash).toMatch(
                new RegExp(`^#/games/${gameId}\\?`),
              );
              const query = new URLSearchParams(
                linkUrl.hash.slice(linkUrl.hash.indexOf('?') + 1),
              );
              const decoded = decodeChallengeLink(query.get('challenge') ?? '');
              if (!decoded.ok) {
                throw new Error(
                  `the ${gameId}/${tier} challenge code must decode: ${decoded.code} ${decoded.message}`,
                );
              }
              expect(decoded.gameId).toBe(gameId);
              expect(decoded.seed).toBe(DIFFICULTY_CHALLENGE_SEED);
              expect(decoded.config).toEqual({ difficulty: tier });
              expect(decoded.card.gameId).toBe(gameId);
              expect(
                await freshPage.evaluate(
                  (key) => localStorage.getItem(key),
                  difficultyKey(gameId),
                ),
                `${gameId} challenge settlement must not write a local preference`,
              ).toBeNull();
            } finally {
              await context.close();
            }
          });
        }
      }
    });

    test('a corrupt code explains the fallback and still opens a normal round', async ({
      page,
    }) => {
      test.setTimeout(120_000);

      // The watch only records, it never defines `window.__playground`, so the
      // absence check below still reads the page's real global.
      await installDebugSeamWatch(page);

      await test.step('a corrupt code explains the damaged link', async () => {
        const corruptCode = damagedChallengeCode();
        expect(
          decodeChallengeLink(corruptCode).ok,
          'the damaged code must be unusable',
        ).toBe(false);

        await page.goto(`/#/games/snake?challenge=${corruptCode}`);

        const notice = page.getByTestId('challenge-notice');
        await expect(notice).toBeVisible();
        await expect(notice).toContainText('挑战链接不可用');
        await expect(notice).toContainText('挑战码已损坏');
        await expect(notice).toContainText('已按普通随机开局');

        // The game still mounts through its ordinary opening and reads no debug
        // seam, so a corrupted link cannot silently turn into a challenge round.
        const game = page.getByTestId('snake-game');
        await expect(game).toHaveAttribute(
          'data-status',
          'ready',
          { timeout: 20_000 },
        );
        await assertNoDebugSeam(page, 'opening a corrupt challenge link');

        await startNormallyAndTurnUp(page);
        await expect(game).toHaveAttribute('data-status', 'gameover', {
          timeout: 15_000,
        });

        // Finish the ordinary round to prove the corrupt link attaches no
        // friend card: the comparison block only exists for a replayed
        // challenge.
        await expect(page.getByTestId('challenge-compare')).toHaveCount(0);
        await expect(page.getByTestId('challenge-compare-view')).toHaveCount(0);
        await assertNoDebugSeam(page, 'finishing the corrupt-code round');
      });

      await test.step('a valid code for another game reports the cross-game reason', async () => {
        // The code itself is valid; only its target game differs from the route.
        const decoded = decodeChallengeLink(CROSS_GAME_CODE);
        if (!decoded.ok) {
          throw new Error(
            `the cross-game fixture must decode: ${decoded.code} ${decoded.message}`,
          );
        }
        expect(decoded.gameId).toBe('tetris');

        await page.goto(`/#/games/snake?challenge=${CROSS_GAME_CODE}`);

        const notice = page.getByTestId('challenge-notice');
        await expect(notice).toBeVisible();
        await expect(notice).toContainText('挑战链接不可用');
        await expect(notice).toContainText('链接属于另一款游戏');
        await expect(notice).toContainText('已按普通随机开局');

        // A cross-game code must open the ordinary random round: the game
        // mounts, no debug seam appears and no friend card is attached.
        const game = page.getByTestId('snake-game');
        await expect(game).toHaveAttribute(
          'data-status',
          'ready',
          { timeout: 20_000 },
        );
        await assertNoDebugSeam(page, 'opening a cross-game challenge link');

        await startNormallyAndTurnUp(page);
        await expect(game).toHaveAttribute('data-status', 'gameover', {
          timeout: 15_000,
        });
        await expect(page.getByTestId('challenge-compare')).toHaveCount(0);
        await expect(page.getByTestId('challenge-compare-view')).toHaveCount(0);
        await assertNoDebugSeam(page, 'finishing the cross-game fallback round');
      });
    });
  });
}
