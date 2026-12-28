import type { Frame, Page } from '@playwright/test';
import {
  BALL_UNDER_FIRST_BRICK,
  readState as readBreakoutState,
} from './breakout-helpers';
import { expect, test } from './fixtures';
import {
  MERGE_BOARD,
  readState as read2048State,
  readStatus as read2048Status,
} from './2048-helpers';
import { cellLocator, readState as readMinesweeperState } from './minesweeper-helpers';
import {
  SECOND_VERSION_MARKER,
  startPwaVersionServer,
  type PwaVersionServer,
} from './pwa-update-server';
import {
  RESUME_DAILY_DATES,
  RESUME_GAME_IDS,
  RESUME_RUN_KEYS,
  expectNoResumeEntry,
  expectResumeGameMounted,
  resumeChallengePath,
  resumeGhostPath,
  snapshotPlaygroundStorage,
  startRoundWithSaveActivity,
  verifyResumeDailyDates,
  waitForPlaygroundStorageSnapshot,
  type ResumeGameId,
} from './resume-cross-mode';
import {
  readState as readSnakeState,
  readStatus as readSnakeStatus,
} from './snake-helpers';
import {
  boardWithBottomGap,
  readState as readTetrisState,
  readStatus as readTetrisStatus,
} from './tetris-helpers';
import { readState as readZhenShaState } from './zhen-sha-helpers';

/**
 * Real Service Worker update-prompt e2e shared by all three projects.
 *
 * Each entry only wires `definePwaUpdateCases()`. The single case serves the
 * real production build as version 1, then switches to a second copy of that
 * build whose generated worker has a new cache name and waits for activation,
 * and asserts the complete shell update contract in one flow.
 */

const NETWORK_PROBE_KEY = 'playground:pwa-update-e2e:network';
const APPLY_DISABLED_KEY = 'playground:pwa-update-e2e:apply-disabled';
const DESKTOP_VIEWPORT = { width: 1440, height: 1000 } as const;
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;
const SW_TIMEOUT_MS = 30_000;
const UPDATE_TIMEOUT_MS = 30_000;

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow {
  __pwaUpdateNetworkProbe?: NetworkProbeState;
}

interface LayoutRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface LayoutSnapshot {
  innerWidth: number;
  documentScrollWidth: number;
  bodyScrollWidth: number;
  prompt: LayoutRect | null;
  setting: LayoutRect | null;
  announcer: LayoutRect | null;
  primaryControl: LayoutRect | null;
  settingOverlap: boolean;
  announcerOverlap: boolean;
  primaryOverlap: boolean;
  settingHitTest: boolean;
  primaryHitTest: boolean;
  apply: LayoutRect | null;
  dismiss: LayoutRect | null;
  overflowing: string[];
}

async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript((storageKey) => {
    interface ProbeState {
      fetch: number;
      xhr: number;
      websocket: number;
      urls: string[];
    }
    interface ProbeWindow {
      __pwaUpdateNetworkProbe?: ProbeState;
    }
    const empty = (): ProbeState => ({ fetch: 0, xhr: 0, websocket: 0, urls: [] });
    const read = (): ProbeState => {
      try {
        const raw = sessionStorage.getItem(storageKey);
        if (raw !== null) return JSON.parse(raw) as ProbeState;
      } catch {
        // A context that denies sessionStorage still keeps the in-document probe.
      }
      return empty();
    };
    const probe = read();
    (window as unknown as ProbeWindow).__pwaUpdateNetworkProbe = probe;
    const persist = (): void => {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(probe));
      } catch {
        // Persistence is a bonus; the current document still counts calls.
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

async function readNetworkProbe(page: Page): Promise<NetworkProbeState> {
  return page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow).__pwaUpdateNetworkProbe;
    if (!probe) throw new Error('the pwa update network probe is not installed');
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

async function verifyNetworkProbe(page: Page): Promise<void> {
  const before = await readNetworkProbe(page);
  await page.evaluate(async () => {
    await fetch('data:text/plain,pwa-update-network-probe').catch(() => undefined);
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,pwa-update-network-probe');
    } catch {
      // Counting happens in `open`; a rejected data: URL still proves it ran.
    }
    try {
      // Invalid on purpose: the proxy counts construction before rejecting it.
      new WebSocket('not-a-url');
    } catch {
      // Expected: no socket ever connects.
    }
  });
  const after = await readNetworkProbe(page);
  expect(after.fetch, 'the fetch probe must count its self-test call').toBe(
    before.fetch + 1,
  );
  expect(after.xhr, 'the XHR probe must count its self-test open').toBe(before.xhr + 1);
  expect(
    after.websocket,
    'the WebSocket probe must count its self-test construction',
  ).toBe(before.websocket + 1);
}

/** Wait until the shipped v1 worker is active, controlling and not waiting. */
async function waitForControlledV1(page: Page): Promise<void> {
  await page.evaluate(async (timeoutMs) => {
    const withTimeout = <T>(promise: Promise<T>, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(label)), timeoutMs);
        promise.then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          (error: unknown) => {
            clearTimeout(timer);
            reject(error);
          },
        );
      });

    const registration = await withTimeout(
      navigator.serviceWorker.ready,
      'v1 service worker never became ready',
    );
    await withTimeout(
      new Promise<void>((resolve) => {
        const check = (): void => {
          if (registration.active?.state === 'activated') {
            registration.active.removeEventListener('statechange', check);
            resolve();
          }
        };
        registration.active?.addEventListener('statechange', check);
        check();
      }),
      'v1 service worker never became activated',
    );
    if (registration.waiting !== null) {
      throw new Error('the initial v1 registration must not have a waiting worker');
    }
    if (navigator.serviceWorker.controller === null) {
      await withTimeout(
        new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener(
            'controllerchange',
            () => resolve(),
            { once: true },
          );
        }),
        'v1 service worker never took control of the page',
      );
    }
  }, SW_TIMEOUT_MS);
}

async function triggerSecondVersion(page: Page, server: PwaVersionServer): Promise<void> {
  server.setVersion('v2');
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error('missing service worker registration');
    await registration.update();
  });
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return registration?.waiting?.state ?? null;
        }),
      { timeout: UPDATE_TIMEOUT_MS, message: 'the second worker should wait for activation' },
    )
    .toBe('installed');
}

async function readLayout(page: Page): Promise<LayoutSnapshot> {
  return page.evaluate(() => {
    const prompt = document.querySelector<HTMLElement>('[data-testid="pwa-update"]');
    const setting = document.querySelector<HTMLElement>('[data-testid="enter-settings"]');
    const announcer = document.querySelector<HTMLElement>(
      '[data-testid="snake-game"] [data-testid="announcer"]',
    );
    const primaryControl = document.querySelector<HTMLElement>(
      '[data-testid="snake-game"] [data-action="primary"]',
    );
    const apply = document.querySelector<HTMLElement>('[data-testid="pwa-update-apply"]');
    const dismiss = document.querySelector<HTMLElement>('[data-testid="pwa-update-dismiss"]');

    const rectOf = (element: Element | null): LayoutRect | null => {
      if (element === null) return null;
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const overlaps = (left: LayoutRect | null, right: LayoutRect | null): boolean => {
      if (left === null || right === null) return false;
      return (
        left.left < right.right &&
        left.right > right.left &&
        left.top < right.bottom &&
        left.bottom > right.top
      );
    };
    const hitTest = (element: HTMLElement | null): boolean => {
      if (element === null) return false;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      return hit !== null && (hit === element || element.contains(hit));
    };

    const promptRect = rectOf(prompt);
    const overflowing = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(
        ({ rect }) =>
          rect.width > 0 &&
          (rect.right > window.innerWidth + 0.5 || rect.left < -0.5),
      )
      .slice(0, 8)
      .map(
        ({ element, rect }) =>
          `${element.tagName.toLowerCase()}[data-testid="${element.dataset.testid ?? ''}"]` +
          ` width=${rect.width.toFixed(1)} left=${rect.left.toFixed(1)} right=${rect.right.toFixed(1)}` +
          ` class="${element.getAttribute('class') ?? ''}"`,
      );
    return {
      innerWidth: window.innerWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      prompt: promptRect,
      setting: rectOf(setting),
      announcer: rectOf(announcer),
      primaryControl: rectOf(primaryControl),
      settingOverlap: overlaps(promptRect, rectOf(setting)),
      announcerOverlap: overlaps(promptRect, rectOf(announcer)),
      primaryOverlap: overlaps(promptRect, rectOf(primaryControl)),
      settingHitTest: hitTest(setting),
      primaryHitTest: hitTest(primaryControl),
      apply: rectOf(apply),
      dismiss: rectOf(dismiss),
      overflowing,
    };
  });
}

function expectRect(rect: LayoutRect | null, label: string): LayoutRect {
  expect(rect, `${label} should have a layout box`).not.toBeNull();
  if (rect === null) throw new Error(`${label} has no layout box`);
  return rect;
}

async function expectLayoutAt(
  page: Page,
  viewport: { readonly width: number; readonly height: number },
  label: string,
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  const layout = await readLayout(page);
  expect(layout.innerWidth, `${label}: viewport width`).toBe(viewport.width);
  expect(
    layout.documentScrollWidth,
    `${label}: the document must not scroll horizontally (overflowing: ${layout.overflowing.join('; ')})`,
  ).toBeLessThanOrEqual(layout.innerWidth);
  expect(
    layout.bodyScrollWidth,
    `${label}: the body must not scroll horizontally`,
  ).toBeLessThanOrEqual(layout.innerWidth);

  const prompt = expectRect(layout.prompt, `${label}: prompt`);
  expect(prompt.width, `${label}: prompt width`).toBeGreaterThan(0);
  expect(prompt.height, `${label}: prompt height`).toBeGreaterThan(0);
  const setting = expectRect(layout.setting, `${label}: settings entry`);
  expect(setting.width, `${label}: settings entry width`).toBeGreaterThan(0);
  const announcer = expectRect(layout.announcer, `${label}: game announcer`);
  expect(announcer.width, `${label}: game announcer width`).toBeGreaterThan(0);
  const primary = expectRect(layout.primaryControl, `${label}: primary game control`);
  expect(primary.width, `${label}: primary game control width`).toBeGreaterThan(0);
  expect(primary.height, `${label}: primary game control height`).toBeGreaterThan(0);

  expect(layout.settingOverlap, `${label}: prompt must not cover the settings entry`).toBe(
    false,
  );
  expect(layout.announcerOverlap, `${label}: prompt must not cover the announcer`).toBe(false);
  expect(layout.primaryOverlap, `${label}: prompt must not cover the primary game control`).toBe(
    false,
  );
  expect(layout.settingHitTest, `${label}: the settings entry stays hit-testable`).toBe(true);
  expect(layout.primaryHitTest, `${label}: the primary game control stays hit-testable`).toBe(
    true,
  );

  const apply = expectRect(layout.apply, `${label}: apply button`);
  const dismiss = expectRect(layout.dismiss, `${label}: dismiss button`);
  expect(apply.width, `${label}: apply width`).toBeGreaterThanOrEqual(44);
  expect(apply.height, `${label}: apply height`).toBeGreaterThanOrEqual(44);
  expect(dismiss.width, `${label}: dismiss width`).toBeGreaterThanOrEqual(44);
  expect(dismiss.height, `${label}: dismiss height`).toBeGreaterThanOrEqual(44);
}

async function expectControlledV1WithWaitingV2(
  page: Page,
  server: PwaVersionServer,
  label: string,
): Promise<void> {
  const state = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return {
      controlled: navigator.serviceWorker.controller !== null,
      waiting: registration.waiting !== null,
      activeState: registration.active?.state ?? null,
      caches: (await caches.keys()).sort(),
    };
  });
  expect(state.controlled, `${label}: page should stay controlled`).toBe(true);
  expect(state.waiting, `${label}: second version should still wait`).toBe(true);
  expect(state.activeState, `${label}: v1 worker should stay active`).toBe('activated');
  expect(state.caches, `${label}: the v1 active and v2 waiting caches should exist`).toEqual(
    [server.v1CacheName, server.v2CacheName].sort(),
  );
}

const UPGRADE_TEST_TIMEOUT_MS = 240_000;
const UPGRADE_GAME_TIMEOUT_MS = 30_000;
const RUN_AUDIT_SESSION_KEY = 'playground:pwa-upgrade-e2e:run-audit';
const RUN_SEED_SESSION_KEY = 'playground:pwa-upgrade-e2e:run-seeded';
const UPGRADE_SLOW_BALL = { ...BALL_UNDER_FIRST_BRICK, vy: -100 } as const;
const UPGRADE_BREAKOUT_BRICKS = '0,0;0,1';

const UPGRADE_GAME_ROOTS: Readonly<Record<ResumeGameId, string>> = {
  snake: 'snake-game',
  tetris: 'tetris-game',
  '2048': '2048-game',
  breakout: 'breakout-game',
  minesweeper: 'minesweeper-game',
  'zhen-sha': 'zhen-sha-game',
};

type UpgradeMode = 'normal' | 'daily';

interface RunEnvelope {
  readonly version?: unknown;
  readonly gameId?: unknown;
  readonly mode?: unknown;
  readonly daily?: unknown;
  readonly savedAt?: unknown;
  readonly state?: unknown;
}

interface RunKeyAudit {
  readonly reads: readonly string[];
  readonly writes: readonly string[];
  readonly removes: readonly string[];
}

interface MinesweeperRestoredState {
  readonly rows: number;
  readonly cols: number;
  readonly mineCount: number;
  readonly flaggedCount: number;
  readonly remainingMines: number;
  readonly status: string;
  readonly elapsedMs: number;
  readonly explodedCell: unknown;
  readonly board: unknown;
}

function gameHashForUpgrade(gameId: ResumeGameId, mode: UpgradeMode): string {
  const params = new URLSearchParams({ debug: '1' });
  if (mode === 'daily') {
    verifyResumeDailyDates(gameId);
    params.set('daily', RESUME_DAILY_DATES[gameId].stored);
  }
  switch (gameId) {
    case 'snake':
      params.set('food', '14,10');
      params.set('seed', '7');
      break;
    case 'tetris':
      params.set('piece', 'O');
      params.set('board', boardWithBottomGap().join('/'));
      break;
    case '2048': {
      const board = MERGE_BOARD.map((row) =>
        row.map((value) => (value === null ? '.' : String(value))).join(','),
      ).join('/');
      params.set('board', board);
      params.set('seed', '135');
      break;
    }
    case 'breakout':
      params.set('bricks', UPGRADE_BREAKOUT_BRICKS);
      params.set(
        'ball',
        [
          UPGRADE_SLOW_BALL.x,
          UPGRADE_SLOW_BALL.y,
          UPGRADE_SLOW_BALL.vx,
          UPGRADE_SLOW_BALL.vy,
        ].join(','),
      );
      params.set('seed', '7');
      break;
    case 'minesweeper':
    case 'zhen-sha':
      break;
  }
  return `#/games/${gameId}?${params.toString()}`;
}

function absoluteRoute(server: PwaVersionServer, route: string): string {
  const base = server.baseUrl.replace(/\/+$/u, '');
  return route.startsWith('#') ? `${base}/${route}` : `${base}${route}`;
}

/** Open a controlled v1 hub first so the game route starts with the worker active. */
async function openControlledHub(page: Page, server: PwaVersionServer): Promise<void> {
  await page.goto(`${server.baseUrl}#/`, { waitUntil: 'load' });
  await waitForControlledV1(page);
  await expect(page.getByRole('heading', { name: '游戏大厅' })).toBeVisible({
    timeout: UPGRADE_GAME_TIMEOUT_MS,
  });
}

async function openUpgradeGame(
  page: Page,
  server: PwaVersionServer,
  gameId: ResumeGameId,
  mode: UpgradeMode,
): Promise<string> {
  await openControlledHub(page, server);
  const hash = gameHashForUpgrade(gameId, mode);
  await page.goto(absoluteRoute(server, hash), { waitUntil: 'load' });
  await expectResumeGameMounted(page, gameId);
  return hash;
}

async function prepareUpgradeRound(
  page: Page,
  gameId: ResumeGameId,
): Promise<unknown> {
  switch (gameId) {
    case 'snake': {
      const primary = page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]');
      await expect(primary).toBeEnabled({ timeout: UPGRADE_GAME_TIMEOUT_MS });
      await primary.click();
      await expect.poll(() => readSnakeStatus(page)).toBe('running');
      await expect
        .poll(async () => (await readSnakeState(page)).score, {
          timeout: UPGRADE_GAME_TIMEOUT_MS,
        })
        .toBeGreaterThan(0);
      await page.keyboard.press('ArrowUp');
      await expect
        .poll(async () => (await readSnakeState(page)).direction)
        .toBe('up');
      await page.keyboard.press('KeyP');
      await expect.poll(() => readSnakeStatus(page)).toBe('paused');
      return readSnakeState(page);
    }
    case 'tetris': {
      await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
      const primary = page
        .getByTestId('overlay-actions')
        .locator('[data-action="primary"]');
      await expect(primary).toBeEnabled({ timeout: UPGRADE_GAME_TIMEOUT_MS });
      await primary.click();
      await expect.poll(() => readTetrisStatus(page)).toBe('running');
      const spawned = await readTetrisState(page);
      const spawnX = spawned.active?.x;
      if (spawnX === undefined) {
        throw new Error('tetris active piece is missing after starting');
      }
      for (let index = 0; index < 4; index += 1) {
        await page.keyboard.press('ArrowRight');
      }
      await expect
        .poll(async () => (await readTetrisState(page)).active?.x)
        .toBe(spawnX + 4);
      await page.keyboard.press('Space');
      await expect
        .poll(async () => (await readTetrisState(page)).score, {
          timeout: UPGRADE_GAME_TIMEOUT_MS,
        })
        .toBeGreaterThan(0);
      await page.keyboard.press('KeyP');
      await expect.poll(() => readTetrisStatus(page)).toBe('paused');
      return readTetrisState(page);
    }
    case '2048': {
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
      const start = page.getByTestId('overlay').getByRole('button', { name: '开始游戏' });
      await start.click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect.poll(() => read2048Status(page)).toBe('playing');
      const initial = await read2048State(page);
      await page.keyboard.press('ArrowLeft');
      await expect
        .poll(async () => (await read2048State(page)).score, {
          timeout: UPGRADE_GAME_TIMEOUT_MS,
        })
        .toBeGreaterThan(0);
      await expect
        .poll(async () => JSON.stringify((await read2048State(page)).board))
        .not.toBe(JSON.stringify(initial.board));
      return read2048State(page);
    }
    case 'breakout': {
      await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('score')).toHaveText('10', {
        timeout: UPGRADE_GAME_TIMEOUT_MS,
      });
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
      });
      const state = await readBreakoutState(page);
      expect(state.score, 'breakout should score the first debug brick').toBe(10);
      expect(state.status, 'blur should pause the breakout runtime').toBe('running');
      return state;
    }
    case 'minesweeper': {
      await expect(page.locator('[data-testid^="cell-"]').first()).toBeVisible({
        timeout: UPGRADE_GAME_TIMEOUT_MS,
      });
      await cellLocator(page, 0, 0).click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('timer')).not.toHaveText('0:00', {
        timeout: 5_000,
      });
      return readMinesweeperState(page);
    }
    case 'zhen-sha': {
      await expect(page.getByTestId('zhen-sha-canvas')).toBeVisible({
        timeout: UPGRADE_GAME_TIMEOUT_MS,
      });
      await page.evaluate(() => {
        const api = (
          window as unknown as {
            __playground?: {
              gameId?: string;
              step?: (ticks: number) => void;
              input?: (action: 'block' | 'charge' | 'strike') => void;
            };
          }
        ).__playground;
        if (api?.gameId !== 'zhen-sha') {
          throw new Error('Playwright zhen-sha debug API is not available');
        }
        api.step?.(180);
        api.input?.('block');
        api.step?.(1);
      });
      const state = await readZhenShaState(page);
      expect(state.status).toBe('playing');
      expect(state.perfects).toBe(1);
      return state;
    }
  }
}

async function readUpgradeRunEnvelope(
  page: Page,
  gameId: ResumeGameId,
  mode: UpgradeMode,
): Promise<RunEnvelope> {
  const key = RESUME_RUN_KEYS[gameId];
  await expect
    .poll(() => page.evaluate((storageKey) => localStorage.getItem(storageKey), key), {
      timeout: UPGRADE_GAME_TIMEOUT_MS,
      message: `${gameId} ${mode} should persist its run save`,
    })
    .not.toBeNull();
  const raw = await page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
  if (raw === null) {
    throw new Error(`${gameId} ${mode} run save disappeared`);
  }
  const envelope = JSON.parse(raw) as RunEnvelope;
  expect(envelope.version, `${gameId} ${mode} run version`).toBe(1);
  expect(envelope.gameId, `${gameId} ${mode} run gameId`).toBe(gameId);
  expect(envelope.mode, `${gameId} ${mode} run mode`).toBe(mode);
  if (mode === 'daily') {
    expect(envelope.daily, `${gameId} daily run date`).toBe(
      RESUME_DAILY_DATES[gameId].stored,
    );
  } else {
    expect(envelope.daily, `${gameId} normal run has no daily date`).toBeUndefined();
  }
  return envelope;
}

async function expectUpgradeResumePrompt(
  page: Page,
  gameId: ResumeGameId,
): Promise<void> {
  const prompt =
    gameId === 'minesweeper' || gameId === 'zhen-sha'
      ? page.getByTestId('run-resume-prompt')
      : page.getByTestId('overlay');
  await expect(prompt).toBeVisible({ timeout: UPGRADE_GAME_TIMEOUT_MS });
  const resume = page.getByTestId('run-resume');
  await expect(resume).toBeVisible();
  await expect(resume).toHaveText('继续上一局');
  await expect(page.getByTestId('run-discard')).toHaveText('重新开始');
  if (
    gameId === 'snake' ||
    gameId === 'tetris' ||
    gameId === '2048' ||
    gameId === 'breakout'
  ) {
    await expect(
      page.getByTestId('overlay-actions').locator('[data-action="primary"]'),
    ).toHaveCount(1);
    await expect(resume).toHaveAttribute('data-action', 'primary');
  }
}

async function resumeUpgradeRound(
  page: Page,
  gameId: ResumeGameId,
): Promise<unknown> {
  switch (gameId) {
    case 'snake': {
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect.poll(() => readSnakeStatus(page)).toBe('paused');
      return readSnakeState(page);
    }
    case 'tetris': {
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect.poll(() => readTetrisStatus(page)).toBe('paused');
      return readTetrisState(page);
    }
    case '2048': {
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect.poll(() => read2048Status(page)).toBe('playing');
      return read2048State(page);
    }
    case 'breakout': {
      await page.evaluate(() => {
        const button = document.querySelector<HTMLButtonElement>(
          '[data-testid="run-resume"]',
        );
        if (button === null) {
          throw new Error('missing breakout run-resume button');
        }
        button.click();
        window.dispatchEvent(new Event('blur'));
      });
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      return readBreakoutState(page);
    }
    case 'minesweeper': {
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect(page.getByTestId('status')).toHaveText('进行中');
      return readMinesweeperState(page);
    }
    case 'zhen-sha': {
      await page.getByTestId('run-resume').click();
      await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
      await expect(page.getByTestId('status')).toHaveText('进行中');
      return readZhenShaState(page);
    }
  }
}

function expectRestoredUpgradeState(
  gameId: ResumeGameId,
  before: unknown,
  after: unknown,
): void {
  if (gameId === 'minesweeper') {
    const expected = before as MinesweeperRestoredState;
    const actual = after as MinesweeperRestoredState;
    expect(actual.rows, 'restored minesweeper rows').toBe(expected.rows);
    expect(actual.cols, 'restored minesweeper cols').toBe(expected.cols);
    expect(actual.mineCount, 'restored mine count').toBe(expected.mineCount);
    expect(actual.flaggedCount, 'restored flag count').toBe(expected.flaggedCount);
    expect(actual.remainingMines, 'restored remaining mines').toBe(
      expected.remainingMines,
    );
    expect(actual.status, 'restored minesweeper status').toBe(expected.status);
    expect(actual.explodedCell, 'restored exploded cell').toEqual(expected.explodedCell);
    expect(actual.board, 'restored minesweeper board').toEqual(expected.board);
    expect(
      actual.elapsedMs,
      'restored minesweeper clock should continue instead of resetting',
    ).toBeGreaterThanOrEqual(expected.elapsedMs);
    return;
  }
  if (gameId === 'zhen-sha') {
    const expected = before as Record<string, unknown>;
    const actual = after as Record<string, unknown>;
    for (const field of [
      'step',
      'elapsedMs',
      'status',
      'boss',
      'attack',
      'charging',
      'momentum',
      'perfects',
      'hits',
      'score',
      'breakTicksLeft',
      'lastJudgement',
    ]) {
      expect(actual[field], `restored zhen-sha ${field}`).toEqual(expected[field]);
    }
    return;
  }
  expect(after, `restored ${gameId} exact round state`).toEqual(before);
}

async function expectSecondVersionActive(
  page: Page,
  server: PwaVersionServer,
  label: string,
): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready;
          return {
            controlled: navigator.serviceWorker.controller !== null,
            waiting: registration.waiting !== null,
            caches: (await caches.keys()).sort(),
          };
        }),
      { timeout: UPDATE_TIMEOUT_MS, message: `${label}: v2 should become active` },
    )
    .toEqual({
      controlled: true,
      waiting: false,
      caches: [server.v2CacheName],
    });
}

async function applyWaitingUpgradeOnce(
  page: Page,
  server: PwaVersionServer,
  label: string,
): Promise<void> {
  const navigatedUrls: string[] = [];
  const onFrameNavigated = (frame: Frame): void => {
    if (frame === page.mainFrame()) navigatedUrls.push(frame.url());
  };
  page.on('framenavigated', onFrameNavigated);
  try {
    await page.getByTestId('pwa-update-apply').click();
    await expect
      .poll(() => navigatedUrls.length, {
        timeout: UPDATE_TIMEOUT_MS,
        message: `${label}: apply should reload the page once`,
      })
      .toBe(1);
    await page.waitForLoadState('load');
    await page.waitForTimeout(300);
    expect(navigatedUrls, `${label}: apply must reload exactly once`).toHaveLength(1);
  } finally {
    page.off('framenavigated', onFrameNavigated);
  }
  await expectSecondVersionActive(page, server, label);
}

async function expectZeroPageNetwork(
  page: Page,
  consoleErrors: readonly string[],
  label: string,
): Promise<void> {
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, `${label}: page fetch must remain zero`).toBe(0);
  expect(probe.xhr, `${label}: page XHR must remain zero`).toBe(0);
  expect(probe.websocket, `${label}: page WebSocket must remain zero`).toBe(0);
  expect(probe.urls, `${label}: page network should stay idle`).toEqual([]);
  expect(consoleErrors, `${label}: console errors`).toEqual([]);
}

async function expectUpgradeResumedRound(
  page: Page,
  server: PwaVersionServer,
  gameId: ResumeGameId,
  mode: UpgradeMode,
  hash: string,
  before: unknown,
): Promise<void> {
  await triggerSecondVersion(page, server);
  await expect(page.getByTestId('pwa-update')).toBeVisible({
    timeout: UPDATE_TIMEOUT_MS,
  });
  await expectControlledV1WithWaitingV2(page, server, `${gameId} ${mode}`);
  await applyWaitingUpgradeOnce(page, server, `${gameId} ${mode} upgrade`);
  expect(new URL(page.url()).hash, `${gameId} ${mode} route survives reload`).toBe(
    hash,
  );
  await expectResumeGameMounted(page, gameId);
  await expect(page.getByTestId('pwa-update')).toBeHidden();
  await expectUpgradeResumePrompt(page, gameId);

  await readUpgradeRunEnvelope(page, gameId, mode);

  const after = await resumeUpgradeRound(page, gameId);
  expectRestoredUpgradeState(gameId, before, after);
  await expect(page.getByTestId('run-resume')).toHaveCount(0);
  await expect(page.getByTestId('run-resume-prompt')).toHaveCount(0);
  await expect(page.getByTestId('pwa-update')).toBeHidden();
}

async function seedRunStorageAndInstallAudit(
  page: Page,
  sentinel: string,
): Promise<void> {
  const runKeys = RESUME_GAME_IDS.map((gameId) => RESUME_RUN_KEYS[gameId]);
  await page.addInitScript(
    ({ runKeys, sentinel, seedKey, auditKey }) => {
      if (sessionStorage.getItem(seedKey) === null) {
        for (const key of runKeys) {
          localStorage.setItem(key, sentinel);
        }
        sessionStorage.setItem(seedKey, '1');
        sessionStorage.setItem(
          auditKey,
          JSON.stringify({ reads: [], writes: [], removes: [] }),
        );
      }

      const audit = (): { reads: string[]; writes: string[]; removes: string[] } => {
        const raw = sessionStorage.getItem(auditKey);
        return raw === null
          ? { reads: [], writes: [], removes: [] }
          : (JSON.parse(raw) as { reads: string[]; writes: string[]; removes: string[] });
      };
      const persist = (entry: { reads: string[]; writes: string[]; removes: string[] }): void => {
        sessionStorage.setItem(auditKey, JSON.stringify(entry));
      };
      const tracked = new Set(runKeys);
      const originalGet = Storage.prototype.getItem;
      const originalSet = Storage.prototype.setItem;
      const originalRemove = Storage.prototype.removeItem;
      (
        window as unknown as { __pwaUpgradeOriginalGetItem?: typeof originalGet }
      ).__pwaUpgradeOriginalGetItem = originalGet;
      Storage.prototype.getItem = function (this: Storage, key: string): string | null {
        if (this === window.localStorage && tracked.has(key)) {
          const entry = audit();
          entry.reads.push(key);
          persist(entry);
        }
        return Reflect.apply(originalGet, this, [key]);
      } as typeof Storage.prototype.getItem;
      Storage.prototype.setItem = function (this: Storage, key: string, value: string): void {
        if (this === window.localStorage && tracked.has(key)) {
          const entry = audit();
          entry.writes.push(key);
          persist(entry);
        }
        Reflect.apply(originalSet, this, [key, value]);
      } as typeof Storage.prototype.setItem;
      Storage.prototype.removeItem = function (this: Storage, key: string): void {
        if (this === window.localStorage && tracked.has(key)) {
          const entry = audit();
          entry.removes.push(key);
          persist(entry);
        }
        Reflect.apply(originalRemove, this, [key]);
      } as typeof Storage.prototype.removeItem;
    },
    {
      runKeys,
      sentinel,
      seedKey: RUN_SEED_SESSION_KEY,
      auditKey: RUN_AUDIT_SESSION_KEY,
    },
  );
}

async function readRunKeyAudit(page: Page): Promise<RunKeyAudit> {
  return page.evaluate((auditKey) => {
    const raw = sessionStorage.getItem(auditKey);
    return raw === null
      ? { reads: [], writes: [], removes: [] }
      : (JSON.parse(raw) as RunKeyAudit);
  }, RUN_AUDIT_SESSION_KEY);
}

async function snapshotRunKeys(page: Page): Promise<Record<string, string | null>> {
  const keys = RESUME_GAME_IDS.map((gameId) => RESUME_RUN_KEYS[gameId]);
  return page.evaluate((runKeys) => {
    const originalGetItem = (
      window as unknown as { __pwaUpgradeOriginalGetItem?: typeof Storage.prototype.getItem }
    ).__pwaUpgradeOriginalGetItem;
    const entries: Record<string, string | null> = {};
    for (const key of runKeys) {
      entries[key] =
        originalGetItem === undefined
          ? null
          : Reflect.apply(originalGetItem, localStorage, [key]);
    }
    return entries;
  }, keys);
}

async function coldStartOfflineRoute(
  page: Page,
  url: string,
): Promise<void> {
  await page.goto('about:blank');
  const response = await page.goto(url, {
    waitUntil: 'load',
    timeout: SW_TIMEOUT_MS,
  });
  expect(
    response?.fromServiceWorker(),
    `offline cold start ${url} should be served by the service worker`,
  ).toBe(true);
  await expect(page.locator('.route-error')).toHaveCount(0);
}

async function expectOfflineGameOpening(
  page: Page,
  gameId: ResumeGameId,
): Promise<void> {
  const root = page.getByTestId(UPGRADE_GAME_ROOTS[gameId]);
  await expect(root).toBeVisible({ timeout: UPGRADE_GAME_TIMEOUT_MS });
  await expect(root).not.toHaveAttribute('data-status', 'loading');
  if (gameId === 'minesweeper') {
    await expect(page.locator('[data-testid^="cell-"]').first()).toBeVisible();
  } else if (gameId === 'zhen-sha') {
    await expect(page.getByTestId('zhen-sha-canvas')).toBeVisible();
  } else {
    await expect(
      page.locator(`[data-testid="${UPGRADE_GAME_ROOTS[gameId]}"] canvas`),
    ).toBeVisible();
  }
}

/** Register the single shared update case on the current Playwright project. */
export function definePwaUpdateCases(): void {
  test.describe('real service worker update prompt', () => {
    test('shows, lays out, dismisses, refreshes and applies a real waiting version', async ({
      page,
    }) => {
      test.setTimeout(180_000);
      const server = await startPwaVersionServer();
      const consoleErrors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      await installNetworkProbe(page);

      try {
        await page.goto(`${server.baseUrl}#/games/snake`, { waitUntil: 'load' });
        await waitForControlledV1(page);
        await expect(page.getByTestId('snake-game')).toBeVisible();
        const primaryControl = page.locator(
          '[data-testid="snake-game"] [data-action="primary"]',
        );
        await expect(primaryControl).toBeEnabled({ timeout: 30_000 });
        await expect(page.getByTestId('pwa-update')).toBeHidden();

        const setting = page.getByTestId('enter-settings');
        await setting.focus();
        await page.evaluate(() => {
          (window as unknown as { __pwaUpdateDocumentMarker?: string }).__pwaUpdateDocumentMarker =
            'same-document';
        });

        await triggerSecondVersion(page, server);
        const prompt = page.getByTestId('pwa-update');
        await expect(prompt).toBeVisible({ timeout: UPDATE_TIMEOUT_MS });
        await expect(page.getByTestId('pwa-update-message')).toContainText('新版本已就绪');
        const focusedAfterAppear = await page.evaluate(() => ({
          testId: document.activeElement?.getAttribute('data-testid') ?? null,
          marker: (window as unknown as { __pwaUpdateDocumentMarker?: string })
            .__pwaUpdateDocumentMarker,
        }));
        expect(focusedAfterAppear.testId, 'the prompt must not steal focus').toBe(
          'enter-settings',
        );
        expect(focusedAfterAppear.marker, 'showing the prompt must not reload').toBe(
          'same-document',
        );

        await expect(prompt).toHaveAttribute('role', 'region');
        const apply = page.getByTestId('pwa-update-apply');
        const dismiss = page.getByTestId('pwa-update-dismiss');
        await expect(prompt).toContainText('刷新升级');
        await expect(prompt).toContainText('稍后');
        await expect(page.getByRole('button', { name: '刷新升级' })).toBeVisible();
        await expect(page.getByRole('button', { name: '稍后' })).toBeVisible();
        await expect(apply).toBeEnabled();
        await expect(dismiss).toBeEnabled();

        const initialViewport = page.viewportSize();
        await expectLayoutAt(page, DESKTOP_VIEWPORT, '1440x1000');
        await expectLayoutAt(page, NARROW_VIEWPORT, '320x640');
        if (initialViewport !== null) await page.setViewportSize(initialViewport);

        await setting.focus();
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(
            () => document.activeElement?.getAttribute('data-testid') ?? null,
          ),
          'Tab should reach 刷新升级',
        ).toBe('pwa-update-apply');
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(
            () => document.activeElement?.getAttribute('data-testid') ?? null,
          ),
          'Tab should reach 稍后',
        ).toBe('pwa-update-dismiss');
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(() => {
            const promptElement = document.querySelector('[data-testid="pwa-update"]');
            return promptElement !== null && document.activeElement !== null
              ? promptElement.contains(document.activeElement)
              : false;
          }),
          'focus must be able to leave the prompt',
        ).toBe(false);

        await page.evaluate(() => {
          (window as unknown as { __pwaUpdateDocumentMarker?: string }).__pwaUpdateDocumentMarker =
            'dismissed';
        });
        await dismiss.click();
        await expect(prompt).toBeHidden();
        await page.waitForTimeout(750);
        const dismissed = await page.evaluate(
          () => (window as unknown as { __pwaUpdateDocumentMarker?: string })
            .__pwaUpdateDocumentMarker,
        );
        expect(dismissed, 'dismissing must not reload or replace the document').toBe(
          'dismissed',
        );
        await expectControlledV1WithWaitingV2(page, server, 'after dismiss');

        await page.reload({ waitUntil: 'load' });
        await expect(prompt).toBeVisible({ timeout: UPDATE_TIMEOUT_MS });
        await expect(page.getByTestId('pwa-update-message')).toContainText('新版本已就绪');
        await expectControlledV1WithWaitingV2(page, server, 'after the waiting-page reload');

        const navigatedUrls: string[] = [];
        const onFrameNavigated = (frame: Frame): void => {
          if (frame === page.mainFrame()) navigatedUrls.push(frame.url());
        };
        page.on('framenavigated', onFrameNavigated);
        try {
          const disabledAtClick = await page.evaluate((storageKey) => {
            const button = document.querySelector<HTMLButtonElement>(
              '[data-testid="pwa-update-apply"]',
            );
            if (button === null) throw new Error('missing apply button');
            let disabled = false;
            button.addEventListener(
              'click',
              () => {
                disabled = button.disabled;
                try {
                  sessionStorage.setItem(storageKey, String(disabled));
                } catch {
                  // The synchronous return value still proves the state.
                }
              },
              { once: true },
            );
            button.click();
            return disabled;
          }, APPLY_DISABLED_KEY);
          expect(disabledAtClick, '刷新升级 must disable immediately on click').toBe(true);
          await expect
            .poll(() => navigatedUrls.length, {
              timeout: UPDATE_TIMEOUT_MS,
              message: 'apply should reload the page once',
            })
            .toBe(1);
          await page.waitForLoadState('load');
          await page.waitForTimeout(750);
          expect(navigatedUrls, 'apply must reload exactly once').toHaveLength(1);
        } finally {
          page.off('framenavigated', onFrameNavigated);
        }

        expect(
          await page.evaluate((storageKey) => sessionStorage.getItem(storageKey), APPLY_DISABLED_KEY),
          'the apply button was disabled during its click handler',
        ).toBe('true');

        await expect
          .poll(
            async () =>
              page.evaluate(async () => {
                const registration = await navigator.serviceWorker.ready;
                return {
                  controlled: navigator.serviceWorker.controller !== null,
                  waiting: registration.waiting !== null,
                  caches: (await caches.keys()).sort(),
                };
              }),
            { timeout: UPDATE_TIMEOUT_MS, message: 'the second version should activate' },
          )
          .toEqual({
            controlled: true,
            waiting: false,
            caches: [server.v2CacheName],
          });

        const markerCached = await page.evaluate(
          async ({ cacheName, markerUrl }) => {
            const cache = await caches.open(cacheName);
            const response = await cache.match(markerUrl);
            if (response === undefined) return false;
            return (await response.text()).includes('pwa-update-e2e-second-version');
          },
          {
            cacheName: server.v2CacheName,
            markerUrl: `/${SECOND_VERSION_MARKER}`,
          },
        );
        expect(markerCached, 'the new version cache should hold its marker asset').toBe(true);
        await expect(page.getByTestId('pwa-update')).toBeHidden();

        const probe = await readNetworkProbe(page);
        expect(
          probe.fetch,
          `the page must not call fetch (${probe.urls.join(', ')})`,
        ).toBe(0);
        expect(probe.xhr, `the page must not open an XHR (${probe.urls.join(', ')})`).toBe(0);
        expect(
          probe.websocket,
          `the page must not open a WebSocket (${probe.urls.join(', ')})`,
        ).toBe(0);
        expect(consoleErrors, 'no console errors are allowed').toEqual([]);
        await verifyNetworkProbe(page);
      } finally {
        await server.close();
      }
    });

    for (const gameId of RESUME_GAME_IDS) {
      test(`restores normal and daily ${gameId} rounds after a real upgrade reload`, async ({
        page,
      }) => {
        test.setTimeout(UPGRADE_TEST_TIMEOUT_MS);
        const consoleErrors: string[] = [];
        page.on('console', (message) => {
          if (message.type() === 'error') consoleErrors.push(message.text());
        });
        await installNetworkProbe(page);

        for (const mode of ['normal', 'daily'] as const satisfies readonly UpgradeMode[]) {
          consoleErrors.length = 0;
          const server = await startPwaVersionServer();
          try {
            const hash = await openUpgradeGame(page, server, gameId, mode);
            const before = await prepareUpgradeRound(page, gameId);
            await readUpgradeRunEnvelope(page, gameId, mode);
            await expectUpgradeResumedRound(page, server, gameId, mode, hash, before);
            await expectZeroPageNetwork(page, consoleErrors, `${gameId} ${mode}`);
          } finally {
            await server.close();
          }
        }
      });
    }

    test('keeps every run key untouched for challenge and ghost rounds across an upgrade', async ({
      page,
    }) => {
      test.setTimeout(UPGRADE_TEST_TIMEOUT_MS);
      const consoleErrors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      await installNetworkProbe(page);
      const sentinel = '{"stale":"pwa-upgrade-does-not-touch"}';
      await seedRunStorageAndInstallAudit(page, sentinel);
      const scenarios: Array<{ gameId: ResumeGameId; path: string; label: string }> = [
        ...RESUME_GAME_IDS.map((gameId) => ({
          gameId,
          path: resumeChallengePath(gameId),
          label: `${gameId} challenge`,
        })),
        {
          gameId: 'zhen-sha',
          path: resumeGhostPath(),
          label: 'zhen-sha ghost',
        },
      ];

      for (const scenario of scenarios) {
        consoleErrors.length = 0;
        const server = await startPwaVersionServer();
        try {
          await openControlledHub(page, server);
          await page.goto(absoluteRoute(server, scenario.path), {
            waitUntil: 'load',
          });
          await expectResumeGameMounted(page, scenario.gameId);
          await expectNoResumeEntry(page, scenario.gameId);
          const seeded = await snapshotRunKeys(page);
          expect(Object.values(seeded)).toEqual(
            Array.from({ length: RESUME_GAME_IDS.length }, () => sentinel),
          );
          await startRoundWithSaveActivity(page, scenario.gameId);
          await expect
            .poll(() => readRunKeyAudit(page))
            .toEqual({ reads: [], writes: [], removes: [] });

          await triggerSecondVersion(page, server);
          await expect(page.getByTestId('pwa-update')).toBeVisible({
            timeout: UPDATE_TIMEOUT_MS,
          });
          await applyWaitingUpgradeOnce(page, server, scenario.label);
          await expectResumeGameMounted(page, scenario.gameId);
          await expectNoResumeEntry(page, scenario.gameId);
          expect(
            await readRunKeyAudit(page),
            `${scenario.label}: challenge/ghost must not touch .run keys`,
          ).toEqual({ reads: [], writes: [], removes: [] });
          expect(
            await snapshotRunKeys(page),
            `${scenario.label}: seeded run saves must stay byte-identical`,
          ).toEqual(seeded);
          await expectZeroPageNetwork(page, consoleErrors, scenario.label);
        } finally {
          await server.close();
        }
      }
    });

    test('two tabs hand off an upgrade without reloading the idle tab or touching storage', async ({
      page,
      context,
    }) => {
      test.setTimeout(UPGRADE_TEST_TIMEOUT_MS);
      const server = await startPwaVersionServer();
      const consoleErrors: string[] = [];
      const otherConsoleErrors: string[] = [];
      const otherPageErrors: string[] = [];
      await installNetworkProbe(page);
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      try {
        await openControlledHub(page, server);
        const other = await context.newPage();
        try {
          await installNetworkProbe(other);
          other.on('console', (message) => {
            if (message.type() === 'error') otherConsoleErrors.push(message.text());
          });
          other.on('pageerror', (error) => otherPageErrors.push(error.message));
          await other.goto(`${server.baseUrl}#/`, { waitUntil: 'load' });
          await waitForControlledV1(other);
          await expect(other.getByRole('heading', { name: '游戏大厅' })).toBeVisible({
            timeout: UPGRADE_GAME_TIMEOUT_MS,
          });

          await page.evaluate(() => {
            localStorage.setItem(
              'playground:v1:snake.run',
              '{"stale":"two-tab-sentinel"}',
            );
            localStorage.setItem('playground:v1:settings.volume', '0.37');
            localStorage.setItem('playground:v1:unrelated.marker', 'keep-me');
          });
          const expectedStorage = await snapshotPlaygroundStorage(page);
          expect(
            expectedStorage,
            'the clicked tab must store the complete sentinel set',
          ).toMatchObject({
            'playground:v1:snake.run': '{"stale":"two-tab-sentinel"}',
            'playground:v1:settings.volume': '0.37',
            'playground:v1:unrelated.marker': 'keep-me',
          });
          // The idle tab shares localStorage with the clicked tab but can see
          // a multi-key write partially until its renderer catches up. Wait
          // for its complete snapshot before capturing the baseline it must
          // still match after the upgrade.
          await waitForPlaygroundStorageSnapshot(other, expectedStorage);
          const storageBefore = await snapshotPlaygroundStorage(other);
          expect(
            storageBefore,
            'the idle tab must capture the complete shared storage baseline',
          ).toEqual(expectedStorage);

          const otherNavigations: string[] = [];
          other.on('framenavigated', (frame) => {
            if (frame === other.mainFrame()) otherNavigations.push(frame.url());
          });
          page.on('pageerror', (error) => consoleErrors.push(error.message));

          await triggerSecondVersion(page, server);
          await expect(page.getByTestId('pwa-update')).toBeVisible({
            timeout: UPDATE_TIMEOUT_MS,
          });
          await expect(other.getByTestId('pwa-update')).toBeVisible({
            timeout: UPDATE_TIMEOUT_MS,
          });
          await expectControlledV1WithWaitingV2(page, server, 'first tab');
          await expectControlledV1WithWaitingV2(other, server, 'second tab');

          await applyWaitingUpgradeOnce(page, server, 'two-tab clicked tab');
          expect(new URL(page.url()).hash, 'clicked tab stays on its route').toBe('#/');
          await expect(page.getByTestId('pwa-update')).toBeHidden();
          await expect(page.getByRole('heading', { name: '游戏大厅' })).toBeVisible();

          await expect(other.getByTestId('pwa-update')).toBeHidden({
            timeout: UPDATE_TIMEOUT_MS,
          });
          await expect
            .poll(
              () =>
                other.evaluate(async () => {
                  const registration = await navigator.serviceWorker.ready;
                  return {
                    controlled: navigator.serviceWorker.controller !== null,
                    waiting: registration.waiting !== null,
                    caches: (await caches.keys()).sort(),
                  };
                }),
              {
                timeout: UPDATE_TIMEOUT_MS,
                message: 'the idle tab should leave the waiting state',
              },
            )
            .toEqual({
              controlled: true,
              waiting: false,
              caches: [server.v2CacheName],
            });
          await other.waitForTimeout(500);
          expect(
            otherNavigations,
            'the idle tab must not reload or navigate after an upgrade elsewhere',
          ).toEqual([]);
          expect(
            await snapshotPlaygroundStorage(other),
            'the idle tab must not rewrite unrelated playground:v1: storage',
          ).toEqual(storageBefore);
          expect(
            await other.evaluate(() =>
              ['playground:v1:snake.run', 'playground:v1:settings.volume', 'playground:v1:unrelated.marker'].map(
                (key) => localStorage.getItem(key),
              ),
            ),
          ).toEqual(['{"stale":"two-tab-sentinel"}', '0.37', 'keep-me']);

          await other.reload({ waitUntil: 'load' });
          await expectSecondVersionActive(other, server, 'idle tab manual reload');
          await expect(other.getByTestId('pwa-update')).toBeHidden();
          await expect(other.getByRole('heading', { name: '游戏大厅' })).toBeVisible();
          expect(await snapshotPlaygroundStorage(other)).toEqual(storageBefore);
          await expectZeroPageNetwork(page, consoleErrors, 'clicked tab');
          await expectZeroPageNetwork(other, [...otherConsoleErrors, ...otherPageErrors], 'idle tab');
        } finally {
          await other.close();
        }
      } finally {
        await server.close();
      }
    });

    test('cold starts offline without a waiting update and after upgrading the cache', async ({
      page,
      context,
    }) => {
      test.setTimeout(UPGRADE_TEST_TIMEOUT_MS);
      const server = await startPwaVersionServer();
      const consoleErrors: string[] = [];
      await installNetworkProbe(page);
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      try {
        await openControlledHub(page, server);
        await expect(page.getByTestId('pwa-update')).toBeHidden();
        await context.setOffline(true);
        await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
        await coldStartOfflineRoute(page, `${server.baseUrl}#/`);
        await expect(page.getByTestId('pwa-update')).toBeHidden();
        await expect(page.getByRole('heading', { name: '游戏大厅' })).toBeVisible({
          timeout: UPGRADE_GAME_TIMEOUT_MS,
        });
        const offlineState = await page.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready;
          return {
            controlled: navigator.serviceWorker.controller !== null,
            waiting: registration.waiting !== null,
            caches: (await caches.keys()).sort(),
          };
        });
        expect(offlineState).toEqual({
          controlled: true,
          waiting: false,
          caches: [server.v1CacheName],
        });

        await context.setOffline(false);
        await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
        await triggerSecondVersion(page, server);
        await expect(page.getByTestId('pwa-update')).toBeVisible({
          timeout: UPDATE_TIMEOUT_MS,
        });
        await expectControlledV1WithWaitingV2(page, server, 'after online v2');
        await applyWaitingUpgradeOnce(page, server, 'offline upgrade');
        await expect(page.getByTestId('pwa-update')).toBeHidden();

        await context.setOffline(true);
        await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
        for (const gameId of RESUME_GAME_IDS) {
          await coldStartOfflineRoute(page, `${server.baseUrl}#/games/${gameId}`);
          await expectOfflineGameOpening(page, gameId);
        }
        await coldStartOfflineRoute(page, `${server.baseUrl}#/daily`);
        await expect(page.getByTestId('daily-page')).toBeVisible({
          timeout: UPGRADE_GAME_TIMEOUT_MS,
        });
        await expect(page.getByTestId('pwa-update')).toBeHidden();
        const upgradedOfflineState = await page.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready;
          return {
            controlled: navigator.serviceWorker.controller !== null,
            waiting: registration.waiting !== null,
            caches: (await caches.keys()).sort(),
          };
        });
        expect(upgradedOfflineState).toEqual({
          controlled: true,
          waiting: false,
          caches: [server.v2CacheName],
        });
        await expectZeroPageNetwork(page, consoleErrors, 'offline shell');
      } finally {
        await server.close();
      }
    });
  });
}
