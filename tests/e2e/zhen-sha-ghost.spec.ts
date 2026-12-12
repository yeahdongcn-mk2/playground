import type { Browser, BrowserContext, Page } from '@playwright/test';
import { GHOST_RUN_VERSION, type GhostRun } from '../../src/share/ghost-contract';
import { encodeGhostLink } from '../../src/share/ghost-link';
import { expect, test } from './fixtures';
import {
  playFixedLoss,
  playFixedWin,
  type ZhenShaDebugApiWithSettlement,
  type ZhenShaDebugStateWithSettlement,
} from './zhen-sha-helpers';

/**
 * Desktop closed loop for the Zhen Sha ghost race ("幽灵同场", Issue #1053 t4/t6).
 *
 * One page records a fixed duel through the `?debug=1` seam and clicks the
 * settlement's "复制幽灵链接" action. A brand-new browser context (no shared
 * storage; the app may still install its service worker) opens the copied
 * `?ghost=` link, steps a fixed second duel and asserts the live lead copy,
 * the ghost drawing and the settlement difference. Empty / malformed / cross-game codes must only show
 * `ghost-notice` and leave the main game playable. Every page also carries the
 * same fetch / XHR / WebSocket counters as the zero-network cases and must emit
 * no console error.
 */

const RECORDING_URL = '/#/games/zhen-sha?debug=1&seed=7';
const DESKTOP_VIEWPORT = { width: 1440, height: 1000 } as const;

interface NetworkProbe {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface GhostDrawProbe {
  /** Every `quadraticCurveTo` call, so the ghost staff can be counted. */
  arcs: Array<{ cx: number; cy: number; x: number; y: number }>;
}

interface ProbeWindow extends Window {
  __ghostNetworkProbe?: NetworkProbe;
  __ghostDrawProbe?: GhostDrawProbe;
}

/** The view installs one `__playground` seam per debug mount. */
interface DebugSeamWindow {
  __playground?: ZhenShaDebugApiWithSettlement;
}

/**
 * Install the zero-network counters and the canvas draw observer before any
 * app script runs. Document / script / image loads are not counted; the
 * contract is that the app never reaches the network after load. The ghost
 * staff is the only arc whose control x is 178 and whose endpoint x is 306
 * (the player's arc ends at x 318), so the counter is specific to `drawGhost`.
 */
async function installProbes(context: BrowserContext | Page): Promise<void> {
  await context.addInitScript(() => {
    const network: NetworkProbe = { fetch: 0, xhr: 0, websocket: 0, urls: [] };
    (window as unknown as ProbeWindow).__ghostNetworkProbe = network;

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

    const draw: GhostDrawProbe = { arcs: [] };
    (window as unknown as ProbeWindow).__ghostDrawProbe = draw;
    const nativeQuadratic = CanvasRenderingContext2D.prototype.quadraticCurveTo;
    CanvasRenderingContext2D.prototype.quadraticCurveTo = function (
      this: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      x: number,
      y: number,
    ): void {
      draw.arcs.push({ cx, cy, x, y });
      nativeQuadratic.call(this, cx, cy, x, y);
    };
  });
}

/** Reset the canvas observer so one drawn frame can be attributed. */
async function resetGhostArcs(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__ghostDrawProbe;
    if (probe === undefined) {
      throw new Error('ghost draw probe is not installed');
    }
    probe.arcs.length = 0;
  });
}

/** Number of ghost staff arcs drawn since the last reset. */
async function ghostArcCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__ghostDrawProbe;
    if (probe === undefined) {
      throw new Error('ghost draw probe is not installed');
    }
    return probe.arcs.filter((arc) => arc.cx === 178 && arc.x === 306).length;
  });
}

/** Read the zero-network counters installed before the page loaded. */
async function readNetworkProbe(page: Page): Promise<NetworkProbe> {
  return page.evaluate(() => {
    const state = (window as unknown as ProbeWindow).__ghostNetworkProbe;
    if (state === undefined) {
      throw new Error('network probe is not installed');
    }
    return { ...state, urls: [...state.urls] };
  });
}

/** Reset the counters so one phase can be attributed. */
async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = (window as unknown as ProbeWindow).__ghostNetworkProbe;
    if (state === undefined) {
      throw new Error('network probe is not installed');
    }
    state.fetch = 0;
    state.xhr = 0;
    state.websocket = 0;
    state.urls.length = 0;
  });
}

/**
 * Positive control: one data: fetch and one data: XHR must increment the
 * wrappers before a zero reading is trusted. The counters are reset afterwards.
 */
async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  await page.evaluate(async () => {
    await fetch('data:text/plain,ghost-network-probe').catch(() => undefined);
    try {
      new XMLHttpRequest().open('GET', 'data:text/plain,ghost-network-probe');
    } catch {
      // Counting happens in `open`; a platform rejecting the data: URL still
      // proves the wrapper ran.
    }
  });
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, 'the fetch wrapper must count the self-test fetch').toBe(1);
  expect(probe.xhr, 'the XHR wrapper must count the self-test open').toBe(1);
  await resetNetworkProbe(page);
}

/** Assert no fetch / XHR / WebSocket has run since the last reset. */
async function expectNoNetwork(page: Page, label: string): Promise<void> {
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, `${label}: must not call fetch (${probe.urls.join(', ')})`).toBe(0);
  expect(probe.xhr, `${label}: must not open an XHR (${probe.urls.join(', ')})`).toBe(0);
  expect(
    probe.websocket,
    `${label}: must not open a WebSocket (${probe.urls.join(', ')})`,
  ).toBe(0);
}

/** Collect page-level console errors; Playwright's console API is page-scoped. */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

/** Wait until the Zhen Sha debug seam of an arbitrary URL is installed. */
async function waitForDebugSeam(page: Page): Promise<void> {
  await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as DebugSeamWindow).__playground?.gameId ?? null,
      ),
    )
    .toBe('zhen-sha');
}

/** Read the debug state through the view-owned seam. */
async function readDebugState(page: Page): Promise<ZhenShaDebugStateWithSettlement> {
  return page.evaluate(() => {
    const api = (window as unknown as DebugSeamWindow).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    return api.getState();
  });
}

/**
 * A winning schedule 59 fixed ticks slower than `playFixedWin`: the strike
 * resolves on tick 601 (engine step 602, 491.67 ms after the fast 543) and the
 * settlement rounds that to the displayed "0.5 秒".
 */
async function playSlowedWin(page: Page): Promise<ZhenShaDebugStateWithSettlement> {
  return page.evaluate(() => {
    const api = (window as unknown as DebugSeamWindow).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(180);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(59);
    api.input('charge');
    api.step(1);
    api.input('strike');
    api.step(1);
    return api.getState();
  });
}

/**
 * Open a fresh recording page, run one fixed duel and click the settlement
 * copy action. The copied link is read from the always-populated read-only
 * fallback field, which both the clipboard and fallback paths expose.
 */
async function recordGhost(
  page: Page,
  play: (page: Page) => Promise<ZhenShaDebugStateWithSettlement>,
): Promise<string> {
  await page.goto(RECORDING_URL);
  await waitForDebugSeam(page);
  await verifyNetworkProbe(page);
  const state = await play(page);
  expect(['won', 'lost']).toContain(state.status);
  await expect(page.getByTestId('ghost-action')).toBeVisible();
  await page.getByTestId('ghost-button').click();
  const status = page.getByTestId('ghost-link-status');
  const linkInput = page.getByTestId('ghost-link-input');
  await expect(status).toHaveText(/幽灵链接已复制|剪贴板不可用/u);
  const link = await linkInput.inputValue();
  expect(link).toMatch(/#\/games\/zhen-sha\?ghost=[A-Za-z0-9_-]+$/u);
  if ((await status.textContent())?.includes('已复制') === true) {
    // Chromium with clipboard permissions: the action must really put this
    // exact link on the clipboard, not merely populate the fallback field.
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  } else {
    // Fallback path: the manual-copy field has to be visible and selected.
    await expect(linkInput).toBeVisible();
    await expect(linkInput).toHaveValue(link);
  }
  return link;
}

/** Open one copied link in a brand-new browser context. */
async function openGhostInFreshContext(
  browser: Browser | null,
  link: string,
): Promise<{ context: BrowserContext; replay: Page; errors: string[] }> {
  if (browser === null) {
    throw new Error('the Playwright browser fixture is not available');
  }
  const context = await browser.newContext({
    viewport: DESKTOP_VIEWPORT,
    reducedMotion: 'reduce',
  });
  await installProbes(context);
  try {
    const replay = await context.newPage();
    const errors = watchConsole(replay);
    replay.on('pageerror', (error: Error) => errors.push(error.message));
    await replay.goto(`${link}&debug=1`);
    await waitForDebugSeam(replay);
    return { context, replay, errors };
  } catch (error) {
    await context.close();
    throw error;
  }
}

test('records a ghost, copies the link and replays it with the settlement difference', async ({
  page,
  browser,
}) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await installProbes(page);
  const recordingErrors = watchConsole(page);

  const ghostLink = await recordGhost(page, playSlowedWin);
  await expectNoNetwork(page, 'recording');
  expect(recordingErrors, 'recording console errors').toEqual([]);

  const { context, replay, errors } = await openGhostInFreshContext(browser, ghostLink);
  try {
    await verifyNetworkProbe(replay);
    // The replay starts level with the ghost and spells the race state out in
    // the HUD, not only with colour.
    await expect(replay.getByTestId('ghost-row')).toBeVisible();
    await expect(replay.getByTestId('ghost-status')).toHaveText('与幽灵并驾齐驱');

    // After 181 fixed ticks with no local input the ghost is 300 points ahead: the HUD says so and the ghost staff is actually painted.
    await resetGhostArcs(replay);
    const ahead = await replay.evaluate(() => {
      const api = (window as unknown as DebugSeamWindow).__playground;
      if (api?.gameId !== 'zhen-sha') {
        throw new Error('debug API missing');
      }
      api.step(181);
      return api.getState();
    });
    expect(ahead.ghost.mode).toBe('replay');
    expect(ahead.ghost.display).toMatchObject({ state: 'ghost-ahead', visible: true });
    await expect(replay.getByTestId('ghost-status')).toHaveText('幽灵领先，你在追');
    expect(await ghostArcCount(replay), 'the visible ghost must be painted').toBeGreaterThan(0);

    // Restart resets both engines, then play the fast fixed win: the ghost is
    // 0.5 s slower, so the settlement shows the concrete difference.
    await replay.evaluate(() => {
      const api = (window as unknown as DebugSeamWindow).__playground;
      if (api?.gameId !== 'zhen-sha') {
        throw new Error('debug API missing');
      }
      api.restart();
    });
    const win = await playFixedWin(replay);
    expect(win.status).toBe('won');
    await expect(replay.getByTestId('settlement')).toBeVisible();
    await expect(replay.getByTestId('ghost-compare')).toBeVisible();
    await expect(replay.getByTestId('ghost-compare')).toHaveText('你比他快 0.5 秒');
    // Replay mode compares but never offers the recording's copy action.
    await expect(replay.getByTestId('ghost-action')).toHaveCount(0);

    // Once the local duel ends the ghost body is no longer painted; the frame
    // still updates the HUD and canvas aria label.
    await resetGhostArcs(replay);
    await replay.evaluate(() => {
      const api = (window as unknown as DebugSeamWindow).__playground;
      if (api?.gameId !== 'zhen-sha') {
        throw new Error('debug API missing');
      }
      api.step(0);
    });
    expect(await ghostArcCount(replay), 'a finished local duel hides the ghost body').toBe(0);
    await expect(replay.getByTestId('ghost-status')).toHaveText('本局已结束');

    await expectNoNetwork(replay, 'replay');
    expect(errors, 'replay console / page errors').toEqual([]);
    expect(await readDebugState(replay)).toMatchObject({ status: 'won' });
  } finally {
    await context.close();
  }
});

test('offers replay and copy together on a recording settlement, and neither in replay mode', async ({
  page,
  browser,
}) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await installProbes(page);
  const recordingErrors = watchConsole(page);

  const ghostLink = await recordGhost(page, playFixedWin);
  const action = page.getByTestId('ghost-action');
  await expect(action).toBeVisible();
  const replayLink = page.getByTestId('ghost-replay');
  const copyButton = page.getByTestId('ghost-button');
  await expect(replayLink, 'the recording settlement must show the replay link').toBeVisible();
  await expect(copyButton, 'the recording settlement must keep the copy action').toBeVisible();
  await expect(replayLink).toHaveText('再打这个影子');
  await expect(copyButton).toHaveText('复制幽灵链接');

  // Both actions share one wrapper and point at this exact recording: the
  // replay link is the hash part of the canonical absolute copy URL.
  await expect(action.getByTestId('ghost-replay')).toHaveCount(1);
  await expect(action.getByTestId('ghost-button')).toHaveCount(1);
  const copiedHash = new URL(ghostLink).hash;
  expect(copiedHash).toMatch(/^#\/games\/zhen-sha\?ghost=[A-Za-z0-9_-]+$/u);
  await expect(replayLink).toHaveAttribute('href', copiedHash);
  await expect(page.getByTestId('ghost-link-input')).toHaveValue(ghostLink);

  const recordingState = await readDebugState(page);
  expect(recordingState.ghost.mode).toBe('recording');
  await expectNoNetwork(page, 'recording settlement');
  expect(recordingErrors, 'recording settlement console errors').toEqual([]);

  // Replay mode compares only: its settlement must not offer either action.
  const { context, replay, errors } = await openGhostInFreshContext(browser, ghostLink);
  try {
    await verifyNetworkProbe(replay);
    const win = await playFixedWin(replay);
    expect(win.status).toBe('won');
    await expect(replay.getByTestId('settlement')).toBeVisible();
    await expect(replay.getByTestId('ghost-compare')).toBeVisible();
    await expect(replay.getByTestId('ghost-action')).toHaveCount(0);
    await expect(replay.getByTestId('ghost-replay')).toHaveCount(0);
    await expect(replay.getByTestId('ghost-button')).toHaveCount(0);
    await expectNoNetwork(replay, 'replay settlement');
    expect(errors, 'replay settlement console / page errors').toEqual([]);
  } finally {
    await context.close();
  }
});

test('hides an overtaken ghost and reports the fallen comparison', async ({ page, browser }) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await installProbes(page);
  const recordingErrors = watchConsole(page);

  // A ghost that never taps falls on the third hit (tick 594, applied on engine
  // step 595); the local fast parry on 180 overtakes it before it scores.
  const ghostLink = await recordGhost(page, playFixedLoss);
  await expectNoNetwork(page, 'recording');
  expect(recordingErrors, 'recording console errors').toEqual([]);

  const { context, replay, errors } = await openGhostInFreshContext(browser, ghostLink);
  try {
    await verifyNetworkProbe(replay);
    // Advance to the impact tick while the race is still level, then reset the
    // draw observer so only the overtaking frame is attributed.
    await replay.evaluate(() => {
      const api = (window as unknown as DebugSeamWindow).__playground;
      if (api?.gameId !== 'zhen-sha') {
        throw new Error('debug API missing');
      }
      api.step(180);
    });
    // Self-contained drawing check for this scenario: the level frame paints
    // the ghost before the overtaking frame is expected to hide it.
    expect(await ghostArcCount(replay), 'the level ghost must be painted').toBeGreaterThan(0);
    await resetGhostArcs(replay);
    const overtaken = await replay.evaluate(() => {
      const api = (window as unknown as DebugSeamWindow).__playground;
      if (api?.gameId !== 'zhen-sha') {
        throw new Error('debug API missing');
      }
      api.input('block');
      api.step(1);
      return api.getState();
    });
    expect(overtaken.score).toBe(300);
    expect(overtaken.ghost.snapshot?.score).toBe(0);
    expect(overtaken.ghost.display).toMatchObject({
      state: 'ghost-overtaken',
      visible: false,
      opacity: 0,
    });
    await expect(replay.getByTestId('ghost-status')).toHaveText('你已反超幽灵');
    expect(await ghostArcCount(replay), 'the overtaken ghost body must disappear').toBe(0);

    // Finish the three parries, then step past the ghost's fall on 594: its
    // finished body reappears and the HUD says so. The local strike lands on
    // 601, after the ghost, inside the broken-guard window.
    await replay.evaluate(() => {
      const api = (window as unknown as DebugSeamWindow).__playground;
      if (api?.gameId !== 'zhen-sha') {
        throw new Error('debug API missing');
      }
      api.step(179);
      api.input('block');
      api.step(1);
      api.step(179);
      api.input('block');
      api.step(1);
      api.step(59);
    });
    await expect(replay.getByTestId('ghost-status')).toHaveText('幽灵已完赛');
    expect(await ghostArcCount(replay), 'the finished ghost body is painted').toBeGreaterThan(0);
    const win = await replay.evaluate(() => {
      const api = (window as unknown as DebugSeamWindow).__playground;
      if (api?.gameId !== 'zhen-sha') {
        throw new Error('debug API missing');
      }
      api.input('charge');
      api.step(1);
      api.input('strike');
      api.step(1);
      return api.getState();
    });
    expect(win.status).toBe('won');
    await expect(replay.getByTestId('settlement')).toBeVisible();
    await expect(replay.getByTestId('ghost-compare')).toHaveText('他先倒下');
    await expectNoNetwork(replay, 'overtaken replay');
    expect(errors, 'overtaken replay console / page errors').toEqual([]);
  } finally {
    await context.close();
  }
});

test('keeps the main game playable for empty, malformed and cross-game ghost codes', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await installProbes(page);
  const errors = watchConsole(page);

  // Empty code: the notice explains the ghost, the local round still runs to
  // its normal settlement.
  await page.goto('/#/games/zhen-sha?debug=1&ghost=');
  await expect(page.getByTestId('ghost-notice')).toContainText('链接里没有幽灵记录');
  await waitForDebugSeam(page);
  const empty = await playFixedWin(page);
  expect(empty.status).toBe('won');
  await expect(page.getByTestId('settlement')).toBeVisible();

  // Malformed code: same fallback, the ordinary recording round is untouched.
  await page.goto('/#/games/zhen-sha?debug=1&ghost=not-a-ghost-code');
  await expect(page.getByTestId('ghost-notice')).toContainText('幽灵记录已损坏');
  await waitForDebugSeam(page);
  const malformed = await readDebugState(page);
  expect(malformed.ghost.mode).toBe('recording');
  const malformedWin = await playFixedWin(page);
  expect(malformedWin.status).toBe('won');
  await expect(page.getByTestId('settlement')).toBeVisible();

  // A valid Zhen Sha recording on another game's route reports the cross-game
  // reason before decoding and leaves that game playable.
  const crossGame: GhostRun = {
    version: GHOST_RUN_VERSION,
    seed: 7,
    firstTelegraphTicks: 180,
    inputs: [
      { action: 'block', tick: 180 },
      { action: 'block', tick: 360 },
      { action: 'block', tick: 540 },
      { action: 'charge', tick: 541 },
      { action: 'strike', tick: 542 },
    ],
    result: { status: 'won', elapsedMs: 4525, perfects: 3 },
  };
  await page.goto(`/#/games/2048?ghost=${encodeGhostLink(crossGame)}`);
  await expect(page.getByTestId('ghost-notice')).toContainText('这款游戏不支持幽灵同场');
  await expect(page.getByTestId('2048-game')).toBeVisible();
  await expect(page.getByTestId('2048-game')).toHaveAttribute('data-status', 'ready');

  await expectNoNetwork(page, 'invalid ghost codes');
  expect(errors, 'invalid ghost console errors').toEqual([]);
});
