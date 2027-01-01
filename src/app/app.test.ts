// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../core/audio';
import type { GameModule, GameServices, GameStart } from '../core/game';
import {
  GamepadService,
  type GamepadEvent,
  type GamepadRuntime,
} from '../core/gamepad';
import { findGame } from '../games/registry';
import { encodeChallengeLink } from '../share/challenge-link';
import { dailyPlanFor, formatDailyDateKey, type DailyGameId } from '../share/daily';
import type { GhostRun } from '../share/ghost-contract';
import { encodeGhostLink, ghostHref, ghostReplayHref } from '../share/ghost-link';
import type { ReportCard } from '../share/report-card';
import { encodeReportLink } from '../share/report-link';
import { ACHIEVEMENT_PROGRESS_VERSION, ACHIEVEMENT_TOTAL } from '../share/achievements';
import { App, type AppOptions } from './app';
import type { AchievementsPageOptions } from './achievements-page';
import type { GhostsPageOptions } from './ghosts-page';
import type { RecordsPageOptions } from './records-page';
import { parseRoute } from './router';
import type { PwaUpdateController } from './pwa-update';
import type { PwaUpdatePromptEnvironment } from './pwa-update-prompt';

// The route cases in this file lazily import pages and mount the real online
// room and game modules, so give the whole file headroom above Vitest's default
// 5000ms when several container CI jobs share the host. Each case's assertions,
// `vi.waitFor` timeout and the case count stay unchanged.
vi.setConfig({ testTimeout: 30_000 });

// App imports the report page dynamically, so the lazy-import failure and
// pending-import race tests install a per-test `vi.doMock` and reset the module
// registry around it instead of changing the shared module graph.
const reportModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
  resolved: 0,
}));

// The records route uses the same lazy-import pattern, so its failure and
// pending-import race tests gate the dynamic module the same way.
const recordsModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
  resolved: 0,
}));

// The daily route is the third lazy page and reuses the same gated-import
// technique for its loading, failure and race cases.
const dailyModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
  resolved: 0,
}));

// The achievements wall is the fourth lazy page; its loading, failure and
// route-race cases gate the dynamic module the same way.
const achievementsModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
  resolved: 0,
}));

// The about page is the fifth lazy page; its loading, failure and route-race
// cases gate the dynamic module the same way.
const aboutModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
  resolved: 0,
}));

// The settings page is the sixth lazy page; its loading, failure and
// route-race cases gate the dynamic module the same way.
const settingsModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
  resolved: 0,
}));

// The ghost wall reuses the same gated lazy import for its loading, failure
// and route-race cases.
const ghostsModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
  resolved: 0,
}));

const TIME_LABEL = '2026-12-03 21:25';
const REPORT_CARD: ReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: TIME_LABEL,
  accent: '#a3e635',
};
const OLDER_REPORT_CARD: ReportCard = {
  ...REPORT_CARD,
  gameId: 'tetris',
  gameTitle: '俄罗斯方块',
  primaryNumber: 2048,
  secondaryNumbers: [8, 64],
  timeLabel: '2026-12-02 10:00',
};
const REPORT_HASH = `#/report/snake/${encodeReportLink(REPORT_CARD)}`;
const REPORT_HISTORY_KEY = 'playground:v1:report.history';
/** Unrelated stored state that clearing the records page must leave alone. */
const UNRELATED_STORAGE_KEY = 'playground:v1:snake.lastPlayed';

/** Local noon on the pinned daily date, so no timezone can move the date key. */
function dailyNoon(): Date {
  return new Date(2026, 11, 8, 12, 0, 0);
}
/** 2026-12-08 rotates to zhen-sha in share/daily. */
const DAILY_TODAY = '2026-12-08';
/** 2026-12-10 rotates to tetris, a different game from {@link DAILY_TODAY}. */
const HUB_CLOCK_TODAY = '2026-12-10';
const DAILY_RECORD_KEY = 'playground:v1:daily.history';
const DAILY_CARD: ReportCard = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞',
  result: 'won',
  primaryNumber: 36,
  secondaryNumbers: [3, 12],
  timeLabel: '2026-12-08 12:00',
  accent: '#f0abfc',
};

/** One valid recording a `?ghost=` route hands to the game mount. */
const GHOST_RUN: GhostRun = {
  version: 1,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 },
};

/** The title the hub's daily entry shows for one fixed local date key. */
function expectedDailyEntryTitle(dateKey: string): string {
  const plan = dailyPlanFor(dateKey);
  if (!plan.ok) {
    throw new Error(`expected a valid daily plan for ${dateKey}`);
  }
  const game = findGame(plan.gameId);
  if (game === undefined) {
    throw new Error(`the registry is missing the daily game ${plan.gameId}`);
  }
  return game.meta.title;
}

/** Seed one valid check-in for {@link DAILY_TODAY}. */
function seedDailyRecord(): void {
  window.localStorage.setItem(
    DAILY_RECORD_KEY,
    JSON.stringify({
      version: 1,
      entries: [{ date: DAILY_TODAY, game: 'zhen-sha', card: DAILY_CARD }],
    }),
  );
}

/** Seed two valid records; the page must sort the newer one first. */
function seedReportHistory(): void {
  window.localStorage.setItem(
    REPORT_HISTORY_KEY,
    JSON.stringify({
      version: 1,
      entries: [
        { at: 1_000, card: OLDER_REPORT_CARD },
        { at: 2_000, card: REPORT_CARD },
      ],
    }),
  );
}

/** Full storage key of the local ghost ledger (`src/share/ghost-ledger.ts`). */
const GHOST_LEDGER_KEY = 'playground:v1:ghost.history';

/** Older recorded duel used beside {@link GHOST_RUN}; the wall sorts it second. */
const OLDER_GHOST_RUN: GhostRun = {
  ...GHOST_RUN,
  seed: 8,
  result: { status: 'lost', elapsedMs: 3200, perfects: 0 },
};

/** Seed two valid ledger entries; the wall must show the newer save first. */
function seedGhostLedger(): void {
  window.localStorage.setItem(
    GHOST_LEDGER_KEY,
    JSON.stringify({
      version: 1,
      entries: [
        { game: 'zhen-sha', at: 1_000, run: OLDER_GHOST_RUN },
        { game: 'zhen-sha', at: 2_000, run: GHOST_RUN },
      ],
    }),
  );
}

/** Namespaced achievements key from `src/share/achievements.ts`. */
const ACHIEVEMENT_PROGRESS_KEY = 'playground:v1:achievement.progress';

/**
 * Seed a partly unlocked progress payload through the same versioned shape the
 * achievements module writes: snake 1, tetris 10, three daily check-ins.
 *
 * This unlocks exactly five of the eighteen badges (`snake.first`,
 * `tetris.first`, `tetris.ten`, `plays-10` and `daily-3`), so the summary and
 * every badge's `data-state` can be asserted against known values.
 */
function seedAchievementProgress(): void {
  window.localStorage.setItem(
    ACHIEVEMENT_PROGRESS_KEY,
    JSON.stringify({
      version: ACHIEVEMENT_PROGRESS_VERSION,
      plays: {
        snake: 1,
        tetris: 10,
        '2048': 0,
        breakout: 0,
        minesweeper: 0,
        'zhen-sha': 0,
      },
      dailyDays: 3,
    }),
  );
}

/**
 * Budget for a lazily imported page, or an async game mount, to finish its
 * first frame. Vitest's 1s `vi.waitFor` default is too tight: the dynamic
 * import plus the page's first render can exceed it while another full suite
 * runs on the same machine. The assertions themselves stay unchanged.
 */
const ASYNC_FIRST_FRAME_TIMEOUT_MS = 5_000;

const apps: App[] = [];

/**
 * The shell reads `window.location.hash` on start, so each case pins the hash
 * before constructing the App and lets the first render settle.
 *
 * `AppClass` is for cases that install a `vi.doMock` before importing a fresh
 * App: the default static App is used everywhere else.
 */
async function startWithApp(
  AppClass: typeof App,
  hash: string,
  options: AppOptions = {},
): Promise<{ root: HTMLElement; app: App }> {
  window.history.replaceState({}, '', hash);
  const root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  const app = new AppClass(root, options);
  apps.push(app);
  app.start();
  await vi.waitFor(() => {
    expect(root.querySelector('#view')).not.toBeNull();
  });
  return { root, app };
}

async function startAt(
  hash: string,
  options: AppOptions = {},
): Promise<{ root: HTMLElement; app: App }> {
  return startWithApp(App, hash, options);
}

const MOTION_SETTING_KEY = 'playground:v1:settings.motion';
const TEXT_SCALE_SETTING_KEY = 'playground:v1:settings.textScale';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

interface MotionMediaStub {
  /** Change the system preference and notify the shell's change listener. */
  setMatches(matches: boolean): void;
}

/**
 * Install a controllable reduced-motion media query for the shell. The same
 * MediaQueryList is returned on every call, so its `change` listeners behave
 * like a real browser when the system preference flips.
 */
function stubMotionMedia(initial: boolean): MotionMediaStub {
  let matches = initial;
  const changeListeners = new Set<() => void>();
  const media = {
    get matches() {
      return matches;
    },
    media: REDUCED_MOTION_QUERY,
    onchange: null,
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'change') {
        changeListeners.add(listener);
      }
    },
    removeEventListener: (type: string, listener: () => void) => {
      if (type === 'change') {
        changeListeners.delete(listener);
      }
    },
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  };
  vi.stubGlobal('matchMedia', vi.fn(() => media));
  return {
    setMatches(next) {
      matches = next;
      for (const listener of changeListeners) {
        listener();
      }
    },
  };
}

/** One recorded `GameModule.mount` call, its services and optional start. */
interface FakeMountCall {
  readonly services: GameServices;
  readonly start: GameStart | undefined;
}

/** Focus side effects a fake game mount can perform for route-focus tests. */
interface FakeGameMountOptions {
  /** Focus a READY primary action inside the game container during mount. */
  readonly focus?: 'ready-primary' | 'header-control';
}

/**
 * Mount a fake challenge-enabled game through a mocked registry.
 *
 * The shell reads the registry when its module loads, so the case installs the
 * mock first and then imports a fresh App. The fake game records the fourth
 * mount argument, which is the observation point for the challenge wiring; the
 * mocked registry is removed before this helper returns.
 *
 * `gameId` is the fake game's meta id; `extraGameIds` adds more fake games so
 * a case can switch between two game routes. A case can open a route other than
 * snake and prove the challenge is bound to the game the route found rather
 * than to a hard-coded id.
 */
async function startWithFakeGame(
  hash: string,
  gameId = 'snake',
  extraGameIds: readonly string[] = [],
  options: FakeGameMountOptions = {},
): Promise<{ root: HTMLElement; calls: FakeMountCall[]; app: App }> {
  const calls: FakeMountCall[] = [];
  const fakeGames: GameModule[] = [gameId, ...extraGameIds].map((id) => ({
    meta: {
      id,
      title: '挑战接线测试假游戏',
      englishTitle: 'Challenge Wiring Fixture',
      description: '挑战接线测试用假游戏',
      engine: 'dom',
      genre: 'arcade',
      accent: '#a3e635',
      controls: [],
    },
    async mount(root, services, _signal, start) {
      calls.push({ services, start });
      // Real games replace their container on mount. Clear the loading status
      // here too, so `role="status"` counts describe the mounted page instead
      // of the transient loading placeholder.
      root.replaceChildren();
      if (options.focus === 'ready-primary') {
        const ready = document.createElement('button');
        ready.type = 'button';
        ready.dataset.testid = 'fake-ready-primary';
        ready.textContent = '开始游戏';
        root.append(ready);
        ready.focus();
      } else if (options.focus === 'header-control') {
        root
          .closest('#app')
          ?.querySelector<HTMLElement>('[data-testid="sound-toggle"]')
          ?.focus();
      }
      return { destroy: () => undefined };
    },
  }));
  const registry = new Map(fakeGames.map((game) => [game.meta.id, game]));

  vi.resetModules();
  vi.doMock('../games/registry', () => ({
    games: fakeGames,
    findGame: (id: string) => registry.get(id),
  }));

  try {
    const { App: MockedApp } = await import('./app');
    const { root, app } = await startWithApp(MockedApp, hash);
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(1);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    return { root, calls, app };
  } finally {
    vi.doUnmock('../games/registry');
    vi.resetModules();
  }
}

/** Drive one hash change exactly the way the browser shell observes it. */
function navigate(hash: string): void {
  window.history.replaceState({}, '', hash);
  window.dispatchEvent(new Event('hashchange'));
}

function routeTitle(root: HTMLElement): string | null {
  return root.querySelector<HTMLElement>('#view h1')?.textContent ?? null;
}

/**
 * The visible challenge notice shown beside a game opened from a bad link.
 *
 * Query within the app root instead of `#view …`: some cases mount two app
 * roots, and jsdom's id map then resolves `#view` to the first root.
 */
function challengeNotice(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-testid="challenge-notice"]');
}

/**
 * The visible ghost notice shown beside a game opened from a bad ghost link.
 *
 * Query within the app root instead of `#view …`: some cases mount two app
 * roots, and jsdom's id map then resolves `#view` to the first root.
 */
function ghostNotice(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-testid="ghost-notice"]');
}

/** Let the lazily imported report page finish its first render. */
async function waitForReportTitle(
  root: HTMLElement,
  title: string,
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(routeTitle(root)).toBe(title);
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/** Let the lazily imported records page finish its first render. */
async function waitForRecordsTitle(
  root: HTMLElement,
  title = '战绩册',
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(routeTitle(root)).toBe(title);
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/** Let the lazily imported ghost wall finish its first render. */
async function waitForGhostsTitle(
  root: HTMLElement,
  title = '幽灵墙',
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(routeTitle(root)).toBe(title);
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/** Let the lazily imported achievements wall finish its first render. */
async function waitForAchievementsTitle(
  root: HTMLElement,
  title = '成就墙',
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(routeTitle(root)).toBe(title);
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/** Let the lazily imported about page mount its content. */
async function waitForAboutPage(root: HTMLElement): Promise<void> {
  await vi.waitFor(
    () => {
      expect(
        root.querySelector('#view [data-testid="about-page"]'),
      ).not.toBeNull();
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/** Let the about route finish rendering its failure page. */
async function waitForAboutFailure(
  root: HTMLElement,
  title = '关于页加载失败',
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(routeTitle(root)).toBe(title);
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/** Let the lazily imported settings page mount its content. */
async function waitForSettingsPage(root: HTMLElement): Promise<void> {
  await vi.waitFor(
    () => {
      expect(
        root.querySelector('#view [data-testid="settings-page"]'),
      ).not.toBeNull();
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/** Let the settings route finish rendering its failure page. */
async function waitForSettingsFailure(root: HTMLElement): Promise<void> {
  await vi.waitFor(
    () => {
      expect(routeTitle(root)).toBe('设置页加载失败');
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

/**
 * Track AbortController instances created by the shell.
 *
 * The records teardown signal is created before the lazy chunk resolves, so a
 * chunk-load failure has no page render to observe it. Tracking creation and
 * each `abort()` call lets that case prove the controller was aborted on the
 * failure path and then dropped: a later route leave must not abort it again.
 */
function trackAbortControllers(): {
  readonly controllers: readonly AbortController[];
  readonly abortCounts: readonly number[];
  restore(): void;
} {
  const NativeAbortController = globalThis.AbortController;
  const controllers: AbortController[] = [];
  const abortCounts: number[] = [];
  class TrackingAbortController extends NativeAbortController {
    constructor() {
      super();
      controllers.push(this);
      abortCounts.push(0);
    }

    override abort(reason?: unknown): void {
      const index = controllers.indexOf(this);
      abortCounts[index] = (abortCounts[index] ?? 0) + 1;
      super.abort(reason);
    }
  }

  vi.stubGlobal('AbortController', TrackingAbortController);
  return {
    controllers,
    abortCounts,
    restore() {
      vi.stubGlobal('AbortController', NativeAbortController);
    },
  };
}

/**
 * Install a records-page mock that records every `renderRecordsPage` signal.
 *
 * The real page still renders; only the options are observed, so a case can
 * assert the shell passes the controller's signal through and reuses no
 * aborted signal on the next render.
 */
async function mockRecordsPageSignals(signals: AbortSignal[]): Promise<void> {
  vi.resetModules();
  vi.doMock('./records-page', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./records-page')>();
    return {
      ...actual,
      renderRecordsPage: (options?: RecordsPageOptions) => {
        if (options?.signal !== undefined) {
          signals.push(options.signal);
        }
        return actual.renderRecordsPage(options);
      },
    };
  });
}

/**
 * Install a ghosts-page mock that records every `renderGhostsPage` signal.
 *
 * The real page still renders; only the options are observed, so a case can
 * assert the shell passes the controller's signal through and reuses no
 * aborted signal on the next render.
 */
async function mockGhostsPageSignals(signals: AbortSignal[]): Promise<void> {
  vi.resetModules();
  vi.doMock('./ghosts-page', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./ghosts-page')>();
    return {
      ...actual,
      renderGhostsPage: (options?: GhostsPageOptions) => {
        if (options?.signal !== undefined) {
          signals.push(options.signal);
        }
        return actual.renderGhostsPage(options);
      },
    };
  });
}

/** Let the lazily imported daily page finish its first render. */
async function waitForDailyTitle(
  root: HTMLElement,
  title = '每日一局',
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(routeTitle(root)).toBe(title);
    },
    { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
  );
}

interface FakeCanvas {
  readonly calls: string[];
  restore(): void;
}

/**
 * jsdom has no Canvas implementation. Record the 2D primitives so the real
 * shared renderer can paint the report card without throwing.
 *
 * Keep in sync with the fake canvas in src/app/report-page.test.ts.
 */
function installFakeCanvas(): FakeCanvas {
  const calls: string[] = [];
  const original = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    'getContext',
  );
  const context: Record<string, unknown> = {
    fillRect: () => calls.push('fillRect'),
    fillText: (...args: unknown[]) => calls.push(`fillText:${String(args[0])}`),
    beginPath: () => calls.push('beginPath'),
    arc: () => calls.push('arc'),
    closePath: () => calls.push('closePath'),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    clearRect: () => calls.push('clearRect'),
    scale: () => calls.push('scale'),
    setTransform: () => calls.push('setTransform'),
    drawImage: () => calls.push('drawImage'),
    strokeRect: () => calls.push('strokeRect'),
    quadraticCurveTo: () => calls.push('quadraticCurveTo'),
    ellipse: () => calls.push('ellipse'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
  };

  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement, kind: string) {
      return kind === '2d'
        ? (context as unknown as CanvasRenderingContext2D)
        : null;
    },
  });

  return {
    calls,
    restore() {
      if (original === undefined) {
        return;
      }
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', original);
    },
  };
}

let canvas: FakeCanvas;

beforeEach(() => {
  document.body.replaceChildren();
  window.localStorage.clear();
  canvas = installFakeCanvas();
  // jsdom does not implement scrolling; the shell calls it on every route render.
  Object.defineProperty(window, 'scrollTo', { value: vi.fn(), configurable: true });
});

afterEach(() => {
  for (const app of apps.splice(0)) {
    app.stop();
  }
  canvas.restore();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-motion');
  document.documentElement.removeAttribute('data-text-scale');
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('App online route', () => {
  it('mounts the real online room lazily and destroys it on leave', async () => {
    const { root } = await startAt('#/online/minesweeper');

    await vi.waitFor(
      () => {
        expect(root.querySelector('#view [data-testid="online-room"]')).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    expect(root.dataset.route).toBe('online');
    expect(document.title).toBe('联机扫雷 · Playground Arcade');
    expect(root.querySelector('#view [data-testid="landing"]')).not.toBeNull();
    expect(root.querySelector('#view [data-testid="create-form"]')).not.toBeNull();

    navigate('#/');
    await vi.waitFor(() => {
      expect(root.querySelector('#view [data-testid="online-room"]')).toBeNull();
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });

    // Re-entering mounts one fresh room, never a leftover second copy.
    navigate('#/online/minesweeper?room=room_1');
    await vi.waitFor(
      () => {
        expect(root.querySelectorAll('#view [data-testid="online-room"]')).toHaveLength(1);
      },
      { timeout: 10_000 },
    );

    const roomInput = root.querySelector<HTMLInputElement>('#view [data-testid="join-room-id"]');
    expect(roomInput?.value).toBe('room_1');
    const share = root.querySelector<HTMLAnchorElement>('#view [data-testid="share-link"]');
    expect(share?.getAttribute('href')).toBe('#/online/minesweeper?room=room_1');
  });

  it('keeps focus the online room set inside the view after mount', async () => {
    const { root } = await startAt('#/online/minesweeper', {
      loadOnlineRoom: async () => ({
        mountOnlineRoom(roomRoot) {
          const action = document.createElement('button');
          action.type = 'button';
          action.dataset.testid = 'fake-online-action';
          action.textContent = '创建房间';
          roomRoot.replaceChildren(action);
          action.focus();
          return { destroy: () => undefined };
        },
      }),
    });
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="fake-online-action"]'),
      ).not.toBeNull();
    });
    const action = root.querySelector<HTMLButtonElement>(
      '#view [data-testid="fake-online-action"]',
    );
    // Let the shell's post-mount continuation run before checking focus.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(action);
  });

  it('focuses the route view when the online room left focus outside it', async () => {
    const { root } = await startAt('#/online/minesweeper', {
      loadOnlineRoom: async () => ({
        mountOnlineRoom(roomRoot) {
          roomRoot.replaceChildren();
          roomRoot
            .closest('#app')
            ?.querySelector<HTMLElement>('[data-testid="sound-toggle"]')
            ?.focus();
          return { destroy: () => undefined };
        },
      }),
    });
    expect(root.querySelector('[data-testid="sound-toggle"]')).not.toBeNull();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(root.querySelector('#view'));
  });

  it('destroys a mounted online room on beforeunload', async () => {
    const { root } = await startAt('#/online/minesweeper');
    await vi.waitFor(
      () => {
        expect(root.querySelector('#view [data-testid="online-room"]')).not.toBeNull();
      },
      { timeout: 10_000 },
    );

    window.dispatchEvent(new Event('beforeunload'));

    expect(root.querySelector('#view [data-testid="online-room"]')).toBeNull();
  });

  it('detaches its shell listeners on stop', async () => {
    const { root, app } = await startAt('#/');
    expect(root.dataset.route).toBe('home');

    app.stop();
    navigate('#/online/minesweeper');
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    // A hash change after stop must neither re-render nor start a room load:
    // the hub stays mounted and no room/loading state appears.
    expect(root.dataset.route).toBe('home');
    expect(root.querySelector('#view #hero-title')).not.toBeNull();
    expect(root.querySelector('#view [data-testid="online-room"]')).toBeNull();
    expect(root.querySelector('#view .route-loading')).toBeNull();
  });

  it('keeps other unknown routes on the not-found page', async () => {
    const { root } = await startAt('#/nope');

    expect(root.dataset.route).toBe('unknown');
    expect(routeTitle(root)).toBe('没有找到这个页面');
    expect(document.title).toBe('没有找到这个页面 · Playground Arcade');
  });
});

describe('App achievements route', () => {
  it('lazily dispatches #/achievements through the loading state into the wall', async () => {
    let release!: () => void;
    achievementsModuleGate.resolved = 0;
    achievementsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./achievements-page', async (importOriginal) => {
      await achievementsModuleGate.pending;
      const actual = await importOriginal();
      achievementsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/achievements');
      const loading = root.querySelector<HTMLElement>('#view .route-loading');

      // The shell paints the lazy page's static Chinese loading state before
      // awaiting the chunk, with the route's own view class and busy flag.
      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载成就墙');
      expect(root.dataset.route).toBe('achievements');
      expect(root.querySelector('#view')?.className).toBe('view view--achievements');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');
      expect(
        root.querySelector('#view [data-testid="achievements-page"]'),
      ).toBeNull();

      release();
      await waitForAchievementsTitle(root);

      expect(root.dataset.route).toBe('achievements');
      expect(document.title).toBe('成就墙 · Playground Arcade');
      expect(root.querySelector('#view')?.className).toBe('view view--achievements');
      expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
      expect(root.querySelector('#view .route-loading')).toBeNull();
      expect(root.querySelectorAll('#view h1')).toHaveLength(1);
      expect(routeTitle(root)).toBe('成就墙');
      expect(
        root.querySelector('#view [data-testid="achievements-page"]'),
      ).not.toBeNull();
      expect(
        root.querySelectorAll('#view li[data-testid^="achievement-"]'),
      ).toHaveLength(18);
      expect(
        root.querySelector('#view [data-testid="achievements-summary"]')?.textContent,
      ).toBe('已解锁 0 / 18');
      expect(
        root
          .querySelector('#view [data-testid="achievements-home"]')
          ?.getAttribute('href'),
      ).toBe('#/');
    } finally {
      achievementsModuleGate.pending = null;
      vi.doUnmock('./achievements-page');
      vi.resetModules();
    }
  });

  it('reads the stored progress once and passes it through to the page', async () => {
    seedAchievementProgress();
    const readItem = vi.spyOn(Storage.prototype, 'getItem');

    const { root } = await startAt('#/achievements');
    await waitForAchievementsTitle(root);

    // The shell reads the progress through readAchievementProgress (exactly
    // one namespaced getItem) instead of letting the page touch storage. The
    // per-key count also catches a regression that reads the value twice; the
    // spy sees the constructor's `settings.sound` read as well, so the
    // unfiltered total is not a useful assertion.
    const progressReads = readItem.mock.calls.filter(
      ([key]) => key === ACHIEVEMENT_PROGRESS_KEY,
    );
    expect(progressReads).toHaveLength(1);
    expect(
      root.querySelector('#view [data-testid="achievements-summary"]')?.textContent,
    ).toBe('已解锁 5 / 18');

    const badge = (id: string) =>
      root.querySelector<HTMLElement>(
        `#view [data-testid="achievement-${id}"]`,
      );
    expect(badge('snake.first')?.dataset.state).toBe('unlocked');
    expect(badge('snake.first')?.dataset.progress).toBe('1');
    expect(badge('snake.first')?.dataset.target).toBe('1');
    expect(badge('snake.ten')?.dataset.state).toBe('locked');
    expect(badge('snake.ten')?.dataset.progress).toBe('1');
    expect(badge('snake.ten')?.dataset.target).toBe('10');
    expect(badge('tetris.ten')?.dataset.state).toBe('unlocked');
    expect(badge('plays-10')?.dataset.state).toBe('unlocked');
    expect(badge('all-games')?.dataset.state).toBe('locked');
    expect(badge('all-games')?.dataset.progress).toBe('2');
    expect(badge('all-games')?.dataset.target).toBe('6');
    expect(badge('daily-3')?.dataset.state).toBe('unlocked');
    expect(badge('daily-10')?.dataset.state).toBe('locked');
  });

  it('opens the wall without writing any playground:v1: storage key', async () => {
    seedAchievementProgress();
    // Spy after seeding, so every observed call happens while the route renders
    // the read-only wall.
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    const { root } = await startAt('#/achievements');
    await waitForAchievementsTitle(root);

    const touchedKeys = [...setItem.mock.calls, ...removeItem.mock.calls].map(
      ([key]) => String(key),
    );
    expect(touchedKeys.filter((key) => key.startsWith('playground:v1:'))).toEqual(
      [],
    );
    // The read did happen, so the empty write list is not a no-op mount.
    expect(
      root.querySelector('#view [data-testid="achievements-summary"]')?.textContent,
    ).toBe('已解锁 5 / 18');

    // Positive control: the same spies must observe a real set/remove later,
    // otherwise the empty namespaced list above would pass with a dead wrapper.
    window.localStorage.setItem('playground:v1:write-probe', '1');
    window.localStorage.removeItem('playground:v1:write-probe');
    expect(setItem.mock.calls.map(([key]) => String(key))).toContain(
      'playground:v1:write-probe',
    );
    expect(removeItem.mock.calls.map(([key]) => String(key))).toContain(
      'playground:v1:write-probe',
    );
  });

  it('reloads the page on an achievements chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./achievements-page', () => {
      throw new Error('achievements page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/achievements', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForAchievementsTitle(root, '成就墙加载失败');

      expect(root.dataset.route).toBe('achievements');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the achievements page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A failed dynamic import stays cached, so retrying in place cannot
      // recover: the action must reload the document instead.
      expect(reloads).toBe(1);
      expect(routeTitle(root)).toBe('成就墙加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./achievements-page');
      vi.resetModules();
    }

    // Simulate the reloaded document: the same deep link now loads the chunk.
    seedAchievementProgress();
    const recovered = await startAt('#/achievements');
    await waitForAchievementsTitle(recovered.root);
    expect(recovered.root.dataset.route).toBe('achievements');
    expect(
      recovered.root.querySelector('#view [data-testid="achievements-page"]'),
    ).not.toBeNull();
  });

  it('keeps an in-place retry for an achievements render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./achievements-page', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./achievements-page')>();
      return {
        ...actual,
        renderAchievementsPage: (options: AchievementsPageOptions) => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('achievements render failed');
          }
          return actual.renderAchievementsPage(options);
        },
      };
    });

    try {
      const { root } = await startAt('#/achievements', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForAchievementsTitle(root, '成就墙加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the achievements page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A render bug is not a cached chunk failure: retry must re-render in
      // place, so a deterministic exception cannot turn into a reload loop.
      await waitForAchievementsTitle(root);
      expect(attempts).toBe(2);
      expect(reloads).toBe(0);
      expect(
        root.querySelector('#view [data-testid="achievements-page"]'),
      ).not.toBeNull();
    } finally {
      vi.doUnmock('./achievements-page');
      vi.resetModules();
    }
  });

  it('clears the mounted achievements page when switching routes', async () => {
    seedAchievementProgress();
    const { root } = await startAt('#/achievements');
    await waitForAchievementsTitle(root);
    expect(
      root.querySelector('#view [data-testid="achievements-page"]'),
    ).not.toBeNull();

    navigate('#/');

    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });
    expect(root.querySelector('#view [data-testid="achievements-page"]')).toBeNull();
    expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
    expect(document.title).toBe('Playground Arcade · 六款游戏，打开就玩');
  });

  it('does not let a late achievements import overwrite a newer route', async () => {
    let release!: () => void;
    achievementsModuleGate.resolved = 0;
    achievementsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./achievements-page', async (importOriginal) => {
      await achievementsModuleGate.pending;
      const actual = await importOriginal();
      achievementsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/achievements');

      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      // Wait for the gated module to actually load instead of a fixed delay:
      // the token guard is only exercised once the import has resolved. The
      // zero-delay macrotask then lets the aborted first render continue.
      await vi.waitFor(
        () => {
          expect(achievementsModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('街机厅开场');
      expect(root.querySelector('#view [data-testid="achievements-page"]')).toBeNull();
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      achievementsModuleGate.pending = null;
      vi.doUnmock('./achievements-page');
      vi.resetModules();
    }
  });

  it('does not paint a pending achievements page after the app stops', async () => {
    let release!: () => void;
    achievementsModuleGate.resolved = 0;
    achievementsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./achievements-page', async (importOriginal) => {
      await achievementsModuleGate.pending;
      const actual = await importOriginal();
      achievementsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root, app } = await startAt('#/achievements');
      app.stop();
      release();
      // Wait for the gated module to actually resolve: only then can the
      // stopped shell's renderToken guard be exercised.
      await vi.waitFor(
        () => {
          expect(achievementsModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.querySelector('#view [data-testid="achievements-page"]')).toBeNull();
      expect(root.querySelector('#view .route-loading')).not.toBeNull();
    } finally {
      achievementsModuleGate.pending = null;
      vi.doUnmock('./achievements-page');
      vi.resetModules();
    }
  });
});

describe('App about route', () => {
  it('lazily dispatches #/about through the loading state into the placeholder page', async () => {
    let release!: () => void;
    aboutModuleGate.resolved = 0;
    aboutModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./about-page', async (importOriginal) => {
      await aboutModuleGate.pending;
      const actual = await importOriginal();
      aboutModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/about');
      const loading = root.querySelector<HTMLElement>('#view .route-loading');

      // The shell paints the lazy page's static Chinese loading state before
      // awaiting the chunk, with the route's own view class and busy flag.
      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载关于页');
      expect(root.dataset.route).toBe('about');
      expect(root.querySelector('#view')?.className).toBe('view view--about');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');
      expect(
        root.querySelector('#view [data-testid="about-page"]'),
      ).toBeNull();

      release();
      await waitForAboutPage(root);

      expect(root.dataset.route).toBe('about');
      expect(document.title).toBe('这个街机厅是怎么造的 · Playground Arcade');
      expect(root.querySelector('#view')?.className).toBe('view view--about');
      expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
      expect(root.querySelector('#view .route-loading')).toBeNull();

      // The filled page mounts exactly one about section with the three
      // content blocks and the exit link, and reuses no other route markup.
      const page = root.querySelector<HTMLElement>(
        '#view [data-testid="about-page"]',
      );
      expect(page).not.toBeNull();
      expect(page?.tagName).toBe('SECTION');
      expect(page?.className).toBe('about-page');
      expect(routeTitle(root)).toBe('这个街机厅是怎么造的');

      const pageText = page?.textContent ?? '';
      expect(pageText).toContain('共享框架做了什么');
      expect(pageText).toContain('三步跑起来');
      expect(pageText).toContain('下一款');
      expect(pageText).toContain('你的游戏');

      expect(
        root.querySelectorAll('#view [data-testid="about-page"]'),
      ).toHaveLength(1);
      expect(page?.querySelectorAll('.feature-card')).toHaveLength(6);
      expect(page?.querySelector('.game-card--placeholder')).not.toBeNull();

      const home = page?.querySelector<HTMLAnchorElement>('a[href="#/"]');
      expect(home?.textContent).toBe('返回大厅');
      expect(home?.getAttribute('data-testid')).toBe('about-home');
    } finally {
      aboutModuleGate.pending = null;
      vi.doUnmock('./about-page');
      vi.resetModules();
    }
  });

  it('reloads the page on an about chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./about-page', () => {
      throw new Error('about page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/about', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForAboutFailure(root);

      expect(root.dataset.route).toBe('about');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the about page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A failed dynamic import stays cached, so retrying in place cannot
      // recover: the action must reload the document instead.
      expect(reloads).toBe(1);
      expect(routeTitle(root)).toBe('关于页加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./about-page');
      vi.resetModules();
    }

    // Simulate the reloaded document: the same deep link now loads the chunk.
    const recovered = await startAt('#/about');
    await waitForAboutPage(recovered.root);
    expect(recovered.root.dataset.route).toBe('about');
    expect(
      recovered.root.querySelector('#view [data-testid="about-page"]'),
    ).not.toBeNull();
  });

  it('keeps an in-place retry for an about render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./about-page', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./about-page')>();
      return {
        ...actual,
        renderAboutPage: () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('about render failed');
          }
          return actual.renderAboutPage();
        },
      };
    });

    try {
      const { root } = await startAt('#/about', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForAboutFailure(root);

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the about page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A render bug is not a cached chunk failure: retry must re-render in
      // place, so a deterministic exception cannot turn into a reload loop.
      await waitForAboutPage(root);
      expect(attempts).toBe(2);
      expect(reloads).toBe(0);
      expect(
        root.querySelector('#view [data-testid="about-page"]'),
      ).not.toBeNull();
    } finally {
      vi.doUnmock('./about-page');
      vi.resetModules();
    }
  });

  it('clears the mounted about page when switching routes', async () => {
    const { root } = await startAt('#/about');
    await waitForAboutPage(root);
    expect(
      root.querySelector('#view [data-testid="about-page"]'),
    ).not.toBeNull();

    navigate('#/');

    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });
    expect(root.querySelector('#view [data-testid="about-page"]')).toBeNull();
    expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
    expect(document.title).toBe('Playground Arcade · 六款游戏，打开就玩');
  });

  it('does not let a late about import overwrite a newer route', async () => {
    let release!: () => void;
    aboutModuleGate.resolved = 0;
    aboutModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./about-page', async (importOriginal) => {
      await aboutModuleGate.pending;
      const actual = await importOriginal();
      aboutModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/about');

      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      // Wait for the gated module to actually load instead of a fixed delay:
      // the token guard is only exercised once the import has resolved.
      await vi.waitFor(
        () => {
          expect(aboutModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('街机厅开场');
      expect(root.querySelector('#view [data-testid="about-page"]')).toBeNull();
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      aboutModuleGate.pending = null;
      vi.doUnmock('./about-page');
      vi.resetModules();
    }
  });
});

describe('App about page lazy loading contract', () => {
  const APP_SOURCE = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'app.ts'),
    'utf8',
  );

  it('reaches the about page only through a dynamic import', () => {
    // A static import would pull the page (and its later content/CSS) into the
    // entry chunk, so the shell must keep the one dynamic form.
    expect(APP_SOURCE).toMatch(/import\('\.\/about-page'\)/);
    expect(APP_SOURCE).not.toMatch(
      /(?:^|\n)\s*(?:import|export)\s[^;\n]*['"][^'"]*about-page/,
    );
  });
});

describe('App settings route', () => {
  const SETTINGS_SOUND_KEY = 'playground:v1:settings.sound';
  const SETTINGS_VOLUME_KEY = 'playground:v1:settings.volume';
  const SETTINGS_MOTION_KEY = 'playground:v1:settings.motion';
  const SETTINGS_TEXT_SCALE_KEY = 'playground:v1:settings.textScale';

  function settingsInput(
    root: ParentNode,
    testId: string,
  ): HTMLInputElement {
    const input = root.querySelector<HTMLInputElement>(
      `#view [data-testid="${testId}"]`,
    );
    expect(input, `missing settings input ${testId}`).not.toBeNull();
    return input as HTMLInputElement;
  }

  it('adds a top-bar settings entry with the expected href and accessible name', async () => {
    const { root } = await startAt('#/');
    const nav = root.querySelector('.site-nav');
    expect(nav).not.toBeNull();
    const entry = nav?.querySelector<HTMLAnchorElement>(
      '[data-testid="enter-settings"]',
    );
    expect(entry).not.toBeNull();
    expect(entry?.tagName).toBe('A');
    expect(entry?.getAttribute('href')).toBe('#/settings');
    expect(entry?.textContent?.trim()).toBe('设置');
    const accessibleName =
      entry?.getAttribute('aria-label') ?? entry?.textContent?.trim();
    expect(accessibleName).toBe('设置');

    // The existing nav entries and the sound toggle stay in the same nav.
    expect(
      nav?.querySelector<HTMLAnchorElement>('a[href="#/"]')?.textContent?.trim(),
    ).toBe('大厅');
    expect(
      nav?.querySelector(
        'a[href="https://github.com/yeahdongcn-mk2/playground/blob/main/docs/framework.md"]',
      ),
    ).not.toBeNull();
    expect(nav?.querySelector('[data-testid="sound-toggle"]')).not.toBeNull();
    expect(
      nav?.querySelector(
        'a[href="https://github.com/yeahdongcn-mk2/playground"]',
      ),
    ).not.toBeNull();
  });

  it('lazily dispatches #/settings through the loading state into the settings page', async () => {
    let release!: () => void;
    settingsModuleGate.resolved = 0;
    settingsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./settings-page', async (importOriginal) => {
      await settingsModuleGate.pending;
      const actual = await importOriginal();
      settingsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/settings');
      const loading = root.querySelector<HTMLElement>('#view .route-loading');
      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载设置页');
      expect(root.dataset.route).toBe('settings');
      expect(root.querySelector('#view')?.className).toBe('view view--settings');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');
      expect(
        root.querySelector('#view [data-testid="settings-page"]'),
      ).toBeNull();

      release();
      await waitForSettingsPage(root);

      expect(root.dataset.route).toBe('settings');
      expect(document.title).toBe('设置 · Playground Arcade');
      expect(root.querySelector('#view')?.className).toBe('view view--settings');
      expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
      expect(root.querySelector('#view .route-loading')).toBeNull();

      const page = root.querySelector<HTMLElement>(
        '#view [data-testid="settings-page"]',
      );
      expect(page).not.toBeNull();
      expect(page?.querySelector('h1')?.textContent).toBe('设置');
      const home = page?.querySelector<HTMLAnchorElement>(
        '[data-testid="settings-home"]',
      );
      expect(home?.getAttribute('href')).toBe('#/');
      expect(home?.textContent).toBe('返回大厅');

      expect(settingsInput(root, 'settings-sound').checked).toBe(true);
      expect(settingsInput(root, 'settings-volume').value).toBe('100');
      expect(
        page?.querySelector('[data-testid="settings-volume-value"]')?.textContent,
      ).toBe('100');
      expect(settingsInput(root, 'settings-motion-system').checked).toBe(true);
      expect(settingsInput(root, 'settings-motion-reduce').checked).toBe(false);
    } finally {
      settingsModuleGate.pending = null;
      vi.doUnmock('./settings-page');
      vi.resetModules();
    }
  });

  it('reloads the page on a settings chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./settings-page', () => {
      throw new Error('settings page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/settings', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForSettingsFailure(root);

      expect(root.dataset.route).toBe('settings');
      expect(root.querySelector('#view .route-error h1')?.textContent).toBe(
        '设置页加载失败',
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(
        root.querySelector('#view [data-testid="settings-page"]'),
      ).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the settings page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      expect(reloads).toBe(1);
      root.remove();
    } finally {
      vi.doUnmock('./settings-page');
      vi.resetModules();
    }

    const recovered = await startAt('#/settings');
    await waitForSettingsPage(recovered.root);
    expect(recovered.root.dataset.route).toBe('settings');
    expect(
      recovered.root.querySelector('#view [data-testid="settings-page"]'),
    ).not.toBeNull();
  });

  it('keeps an in-place retry for a settings render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./settings-page', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./settings-page')>();
      return {
        ...actual,
        renderSettingsPage: (options: Parameters<typeof actual.renderSettingsPage>[0]) => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('settings render failed');
          }
          return actual.renderSettingsPage(options);
        },
      };
    });

    try {
      const { root } = await startAt('#/settings', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForSettingsFailure(root);
      expect(attempts).toBe(1);
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the settings page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      await waitForSettingsPage(root);
      expect(attempts).toBe(2);
      expect(reloads).toBe(0);
      expect(
        root.querySelector('#view [data-testid="settings-page"]'),
      ).not.toBeNull();
    } finally {
      vi.doUnmock('./settings-page');
      vi.resetModules();
    }
  });

  it('clears the mounted settings page and its subscription when switching routes', async () => {
    window.localStorage.setItem(SETTINGS_SOUND_KEY, 'on');
    const { root, app } = await startAt('#/settings');
    await waitForSettingsPage(root);
    const sound = settingsInput(root, 'settings-sound');
    expect(sound.checked).toBe(true);

    navigate('#/');
    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });
    expect(root.querySelector('#view [data-testid="settings-page"]')).toBeNull();
    expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);

    // A later settings write must not touch the detached page's controls or
    // throw through the shell's own subscription.
    app.settings.setSound('off');
    expect(sound.checked).toBe(true);
    expect(
      root.querySelector('[data-testid="sound-toggle"]')?.getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('does not let a late settings import overwrite a newer route', async () => {
    let release!: () => void;
    settingsModuleGate.resolved = 0;
    settingsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./settings-page', async (importOriginal) => {
      await settingsModuleGate.pending;
      const actual = await importOriginal();
      settingsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/settings');

      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      await vi.waitFor(
        () => {
          expect(settingsModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('街机厅开场');
      expect(root.querySelector('#view [data-testid="settings-page"]')).toBeNull();
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      settingsModuleGate.pending = null;
      vi.doUnmock('./settings-page');
      vi.resetModules();
    }
  });

  it('shows the contract defaults when stored settings are invalid', async () => {
    window.localStorage.setItem(SETTINGS_SOUND_KEY, 'maybe');
    window.localStorage.setItem(SETTINGS_VOLUME_KEY, 'abc');
    window.localStorage.setItem(SETTINGS_MOTION_KEY, 'sideways');
    window.localStorage.setItem(SETTINGS_TEXT_SCALE_KEY, 'giant');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    const { root } = await startAt('#/settings');
    await waitForSettingsPage(root);

    expect(settingsInput(root, 'settings-sound').checked).toBe(true);
    expect(settingsInput(root, 'settings-volume').value).toBe('100');
    expect(
      root.querySelector('#view [data-testid="settings-volume-value"]')
        ?.textContent,
    ).toBe('100');
    expect(settingsInput(root, 'settings-motion-system').checked).toBe(true);
    expect(settingsInput(root, 'settings-motion-reduce').checked).toBe(false);
    expect(document.documentElement.dataset.motion).toBe('system');
    expect(document.documentElement.dataset.textScale).toBe('normal');

    // Rendering the page never writes or deletes the invalid keys.
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(SETTINGS_SOUND_KEY)).toBe('maybe');
    expect(window.localStorage.getItem(SETTINGS_VOLUME_KEY)).toBe('abc');
    expect(window.localStorage.getItem(SETTINGS_MOTION_KEY)).toBe('sideways');
    expect(window.localStorage.getItem(SETTINGS_TEXT_SCALE_KEY)).toBe('giant');
  });

  it('writes volume, motion and sound immediately and updates the root motion attribute', async () => {
    stubMotionMedia(false);
    const { root } = await startAt('#/settings');
    await waitForSettingsPage(root);

    // Volume: write settings.volume and update the visible current value.
    const volume = settingsInput(root, 'settings-volume');
    volume.value = '42';
    volume.dispatchEvent(new Event('input', { bubbles: true }));
    expect(window.localStorage.getItem(SETTINGS_VOLUME_KEY)).toBe('42');
    expect(volume.value).toBe('42');
    expect(
      root.querySelector('#view [data-testid="settings-volume-value"]')
        ?.textContent,
    ).toBe('42');

    // Motion: write settings.motion and mirror the effective value on <html>.
    const reduce = settingsInput(root, 'settings-motion-reduce');
    reduce.checked = true;
    reduce.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(SETTINGS_MOTION_KEY)).toBe('reduce');
    expect(document.documentElement.dataset.motion).toBe('reduce');
    expect(reduce.getAttribute('aria-checked')).toBe('true');
    const system = settingsInput(root, 'settings-motion-system');
    expect(system.checked).toBe(false);

    system.checked = true;
    system.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(SETTINGS_MOTION_KEY)).toBe('system');
    expect(document.documentElement.dataset.motion).toBe('system');

    // Sound: write settings.sound and immediately sync the header toggle.
    const sound = settingsInput(root, 'settings-sound');
    const headerToggle = root.querySelector<HTMLButtonElement>(
      '[data-testid="sound-toggle"]',
    );
    expect(headerToggle).not.toBeNull();
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('true');
    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(SETTINGS_SOUND_KEY)).toBe('off');
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(headerToggle?.getAttribute('aria-label')).toBe('开启音效');
  });

  it('keeps the header sound-toggle and the page settings-sound in sync both ways', async () => {
    const { root } = await startAt('#/settings');
    await waitForSettingsPage(root);
    const sound = settingsInput(root, 'settings-sound');
    const headerToggle = root.querySelector<HTMLButtonElement>(
      '[data-testid="sound-toggle"]',
    );
    expect(headerToggle).not.toBeNull();

    // Page -> header.
    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem(SETTINGS_SOUND_KEY)).toBe('off');

    // Header -> page.
    headerToggle?.click();
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('true');
    expect(headerToggle?.getAttribute('aria-label')).toBe('关闭音效');
    expect(sound.checked).toBe(true);
    expect(sound.getAttribute('aria-checked')).toBe('true');
    expect(window.localStorage.getItem(SETTINGS_SOUND_KEY)).toBe('on');

    // Page -> header again (disable), and header -> page when re-enabling.
    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(sound.checked).toBe(false);
    headerToggle?.click();
    expect(sound.checked).toBe(true);
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the header toggle and page switch at the stored value when writes fail', async () => {
    window.localStorage.setItem(SETTINGS_SOUND_KEY, 'off');
    const playSpy = vi.spyOn(AudioService.prototype, 'play');
    const { root } = await startAt('#/settings');
    await waitForSettingsPage(root);
    const headerToggle = root.querySelector<HTMLButtonElement>(
      '[data-testid="sound-toggle"]',
    );
    const sound = settingsInput(root, 'settings-sound');
    expect(headerToggle).not.toBeNull();
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(headerToggle?.getAttribute('aria-label')).toBe('开启音效');
    expect(sound.checked).toBe(false);

    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota exceeded');
      });

    // Header -> page: the write fails, so the effective preference stays off
    // and the header must not claim it enabled or play the enable blip.
    headerToggle?.click();
    expect(setItem).toHaveBeenCalled();
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(headerToggle?.getAttribute('aria-label')).toBe('开启音效');
    expect(sound.checked).toBe(false);
    expect(window.localStorage.getItem(SETTINGS_SOUND_KEY)).toBe('off');
    expect(playSpy).not.toHaveBeenCalled();

    // Page -> header: the page switch also reverts to the stored value.
    sound.checked = true;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    expect(sound.checked).toBe(false);
    expect(sound.getAttribute('aria-checked')).toBe('false');
    expect(headerToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem(SETTINGS_SOUND_KEY)).toBe('off');
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('makes no network requests on the settings route or while changing controls', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network')));
    const openSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const sendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const WebSocketSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('WebSocket', WebSocketSpy);

    const { root } = await startAt('#/settings');
    await waitForSettingsPage(root);

    const volume = settingsInput(root, 'settings-volume');
    volume.value = '55';
    volume.dispatchEvent(new Event('input', { bubbles: true }));
    const reduce = settingsInput(root, 'settings-motion-reduce');
    reduce.checked = true;
    reduce.dispatchEvent(new Event('change', { bubbles: true }));
    const sound = settingsInput(root, 'settings-sound');
    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(WebSocketSpy).not.toHaveBeenCalled();
  });
});

describe('App settings local-data reset wiring', () => {
  const SETTINGS_SOUND_KEY = 'playground:v1:settings.sound';
  const SETTINGS_VOLUME_KEY = 'playground:v1:settings.volume';
  const SETTINGS_MOTION_KEY = 'playground:v1:settings.motion';
  const SETTINGS_TEXT_SCALE_KEY = 'playground:v1:settings.textScale';
  const OTHER_NAMESPACE_KEYS = {
    'other-app:keep': 'keep',
    'playground:v10:keep': 'v10',
    'playground:v1': 'no-colon',
  } as const;
  const GAME_IDS = [
    'snake',
    'tetris',
    '2048',
    'breakout',
    'minesweeper',
    'zhen-sha',
  ] as const;

  function storageSnapshot(): Array<readonly [string, string | null]> {
    return Array.from({ length: window.localStorage.length }, (_, index) => {
      const key = window.localStorage.key(index) ?? '';
      return [key, window.localStorage.getItem(key)] as const;
    }).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  }

  function prefixKeys(): string[] {
    return Array.from({ length: window.localStorage.length }, (_, index) => {
      return window.localStorage.key(index) ?? '';
    })
      .filter((key) => key.startsWith('playground:v1:'))
      .sort();
  }

  function otherNamespaceSnapshot(): Array<readonly [string, string | null]> {
    return Object.entries(OTHER_NAMESPACE_KEYS).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
  }

  function settingsInput(root: ParentNode, testId: string): HTMLInputElement {
    const input = root.querySelector<HTMLInputElement>(
      `#view [data-testid="${testId}"]`,
    );
    expect(input, `missing settings input ${testId}`).not.toBeNull();
    return input as HTMLInputElement;
  }

  function soundToggle(root: HTMLElement): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      '[data-testid="sound-toggle"]',
    );
    if (button === null) {
      throw new Error('missing sound-toggle');
    }
    return button;
  }

  function audioOf(app: App): AudioService {
    return (app as unknown as { readonly audio: AudioService }).audio;
  }

  function confirmClear(root: HTMLElement): void {
    root
      .querySelector<HTMLButtonElement>('#view [data-testid="settings-reset"]')
      ?.click();
    root
      .querySelector<HTMLButtonElement>(
        '#view [data-testid="settings-reset-confirm-yes"]',
      )
      ?.click();
  }

  function seedPlaygroundData(): void {
    for (const gameId of GAME_IDS) {
      window.localStorage.setItem(`playground:v1:${gameId}.lastPlayed`, '2000');
      window.localStorage.setItem(`playground:v1:${gameId}.difficulty`, 'hard');
      window.localStorage.setItem(`playground:v1:${gameId}.best.normal`, '42');
      window.localStorage.setItem(`playground:v1:${gameId}.run`, '{}');
    }
    window.localStorage.setItem('playground:v1:minesweeper.scores', '{}');
  }

  it('clears every playground:v1: key, preserves other namespaces and syncs the shell to defaults in place', async () => {
    stubMotionMedia(false);
    window.localStorage.setItem(SETTINGS_SOUND_KEY, 'off');
    window.localStorage.setItem(SETTINGS_VOLUME_KEY, '25');
    window.localStorage.setItem(SETTINGS_MOTION_KEY, 'reduce');
    window.localStorage.setItem(SETTINGS_TEXT_SCALE_KEY, 'xlarge');
    seedDailyRecord();
    seedReportHistory();
    seedAchievementProgress();
    seedGhostLedger();
    seedPlaygroundData();
    for (const [key, value] of Object.entries(OTHER_NAMESPACE_KEYS)) {
      window.localStorage.setItem(key, value);
    }
    const prefixCount = prefixKeys().length;
    let reloads = 0;
    const { root, app } = await startAt('#/settings', {
      reload: () => {
        reloads += 1;
      },
    });
    await waitForSettingsPage(root);
    const audio = audioOf(app);
    const refresh = vi.spyOn(app.settings, 'refresh');
    const titleBefore = document.title;
    const hashBefore = window.location.hash;

    expect(prefixCount).toBeGreaterThan(0);
    expect(settingsInput(root, 'settings-sound').checked).toBe(false);
    expect(settingsInput(root, 'settings-volume').value).toBe('25');
    expect(settingsInput(root, 'settings-motion-reduce').checked).toBe(true);
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.dataset.motion).toBe('reduce');
    expect(document.documentElement.dataset.textScale).toBe('xlarge');
    expect(audio.enabled).toBe(false);
    expect(audio.volume).toBe(25);

    confirmClear(root);

    expect(
      root.querySelector('#view [data-testid="settings-reset-status"]')
        ?.textContent,
    ).toBe(`已清空 ${prefixCount} 条`);
    expect(prefixKeys()).toEqual([]);
    expect(storageSnapshot()).toEqual(otherNamespaceSnapshot());
    expect(settingsInput(root, 'settings-sound').checked).toBe(true);
    expect(
      settingsInput(root, 'settings-sound').getAttribute('aria-checked'),
    ).toBe('true');
    expect(settingsInput(root, 'settings-volume').value).toBe('100');
    expect(
      root.querySelector('#view [data-testid="settings-volume-value"]')
        ?.textContent,
    ).toBe('100');
    expect(settingsInput(root, 'settings-motion-system').checked).toBe(true);
    expect(settingsInput(root, 'settings-motion-reduce').checked).toBe(false);
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('true');
    expect(soundToggle(root).getAttribute('aria-label')).toBe('关闭音效');
    expect(soundToggle(root).title).toBe('关闭音效');
    expect(document.documentElement.dataset.motion).toBe('system');
    expect(document.documentElement.dataset.textScale).toBe('normal');
    expect(audio.enabled).toBe(true);
    expect(audio.volume).toBe(100);
    expect(refresh).toHaveBeenCalledTimes(1);

    // No reload, no navigation and no default settings keys written back.
    expect(reloads).toBe(0);
    expect(window.location.hash).toBe(hashBefore);
    expect(root.dataset.route).toBe('settings');
    expect(document.title).toBe(titleBefore);
    expect(window.localStorage.getItem(SETTINGS_SOUND_KEY)).toBeNull();
    expect(window.localStorage.getItem(SETTINGS_VOLUME_KEY)).toBeNull();
    expect(window.localStorage.getItem(SETTINGS_MOTION_KEY)).toBeNull();
    expect(window.localStorage.getItem(SETTINGS_TEXT_SCALE_KEY)).toBeNull();
  });

  it('reports a failed clear without refreshing settings, rewriting storage or navigating', async () => {
    stubMotionMedia(false);
    window.localStorage.setItem(SETTINGS_SOUND_KEY, 'off');
    window.localStorage.setItem(SETTINGS_VOLUME_KEY, '20');
    window.localStorage.setItem(SETTINGS_MOTION_KEY, 'reduce');
    window.localStorage.setItem(SETTINGS_TEXT_SCALE_KEY, 'large');
    seedPlaygroundData();
    window.localStorage.setItem('other-app:keep', 'keep');
    const before = storageSnapshot();
    let reloads = 0;
    const { root, app } = await startAt('#/settings', {
      reload: () => {
        reloads += 1;
      },
    });
    await waitForSettingsPage(root);
    const audio = audioOf(app);
    const refresh = vi.spyOn(app.settings, 'refresh');
    const titleBefore = document.title;
    const hashBefore = window.location.hash;
    const removeItem = vi
      .spyOn(Storage.prototype, 'removeItem')
      .mockImplementation(() => {
        throw new Error('storage remove denied');
      });

    confirmClear(root);

    expect(removeItem).toHaveBeenCalled();
    expect(
      root.querySelector('#view [data-testid="settings-reset-alert"]')
        ?.textContent,
    ).toBe('清空失败，请重试');
    expect(
      root.querySelector('#view [data-testid="settings-reset-status"]')
        ?.textContent,
    ).toBe('');
    expect(
      root.querySelector<HTMLButtonElement>(
        '#view [data-testid="settings-reset-confirm-yes"]',
      )?.disabled,
    ).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(storageSnapshot()).toEqual(before);
    expect(settingsInput(root, 'settings-sound').checked).toBe(false);
    expect(settingsInput(root, 'settings-volume').value).toBe('20');
    expect(settingsInput(root, 'settings-motion-reduce').checked).toBe(true);
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('false');
    expect(soundToggle(root).getAttribute('aria-label')).toBe('开启音效');
    expect(document.documentElement.dataset.motion).toBe('reduce');
    expect(document.documentElement.dataset.textScale).toBe('large');
    expect(audio.enabled).toBe(false);
    expect(audio.volume).toBe(20);
    expect(reloads).toBe(0);
    expect(window.location.hash).toBe(hashBefore);
    expect(root.dataset.route).toBe('settings');
    expect(document.title).toBe(titleBefore);
  });

  it('re-reads the empty-storage lobby summary after a successful clear', async () => {
    stubMotionMedia(false);
    window.localStorage.setItem(SETTINGS_SOUND_KEY, 'off');
    window.localStorage.setItem(SETTINGS_VOLUME_KEY, '30');
    window.localStorage.setItem(SETTINGS_MOTION_KEY, 'reduce');
    window.localStorage.setItem(SETTINGS_TEXT_SCALE_KEY, 'large');
    seedDailyRecord();
    seedReportHistory();
    seedAchievementProgress();
    seedGhostLedger();
    seedPlaygroundData();
    window.localStorage.setItem('other-app:keep', 'keep');
    window.localStorage.setItem('playground:v10:keep', 'v10');
    const prefixCount = prefixKeys().length;

    const { root } = await startAt('#/', { now: () => dailyNoon() });
    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });
    expect(
      root.querySelector('[data-testid="enter-daily"]')?.textContent,
    ).toContain('已打');
    expect(
      root.querySelector('[data-testid="enter-records"]')?.textContent,
    ).toContain('2 条');
    expect(
      root.querySelector('[data-testid="enter-achievements"]')?.textContent,
    ).toContain('5/18');
    expect(root.querySelector('[data-testid="hub-ghost"]')).not.toBeNull();
    for (const gameId of GAME_IDS) {
      expect(
        root.querySelector(`[data-testid="game-card-${gameId}"]`)?.textContent,
      ).not.toContain('还没玩过');
    }

    navigate('#/settings');
    await waitForSettingsPage(root);
    confirmClear(root);
    expect(
      root.querySelector('#view [data-testid="settings-reset-status"]')
        ?.textContent,
    ).toBe(`已清空 ${prefixCount} 条`);
    expect(prefixKeys()).toEqual([]);
    expect(storageSnapshot()).toEqual([
      ['other-app:keep', 'keep'],
      ['playground:v10:keep', 'v10'],
    ]);

    navigate('#/');
    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });
    expect(
      root.querySelector('[data-testid="enter-daily"]')?.textContent,
    ).toContain('未打');
    expect(
      root.querySelector('[data-testid="enter-records"]')?.textContent,
    ).toContain('0 条');
    expect(
      root.querySelector('[data-testid="enter-achievements"]')?.textContent,
    ).toContain('0/18');
    expect(root.querySelector('[data-testid="hub-ghost"]')).toBeNull();
    for (const gameId of GAME_IDS) {
      const card = root.querySelector(`[data-testid="game-card-${gameId}"]`);
      expect(card, `missing game card ${gameId}`).not.toBeNull();
      expect(card?.textContent).toContain('还没玩过');
    }
  });
});

describe('App settings page lazy loading contract', () => {
  const APP_SOURCE = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'app.ts'),
    'utf8',
  );

  it('reaches the settings page only through a dynamic import', () => {
    expect(APP_SOURCE).toMatch(/import\('\.\/settings-page'\)/);
    expect(APP_SOURCE).not.toMatch(
      /(?:^|\n)\s*(?:import|export)\s[^;\n]*['"][^'"]*settings-page/,
    );
  });

  it('links the shell entry to the canonical settings route', () => {
    expect(APP_SOURCE).toContain('data-testid="enter-settings"');
    expect(APP_SOURCE).toContain('href="${settingsHref()}"');
  });
});

describe('App hub route', () => {
  it('feeds the injected clock into the hub daily entry and renders the arcade opening', async () => {
    // Pin the whole Date global (not only Date.now) to a different rotation day
    // (2026-12-08 -> zhen-sha) so this case fails if the home route falls back
    // to either `Date.now()` or `new Date()`. The injected clock picks
    // 2026-12-10 -> tetris. Only Date is faked so `vi.waitFor` keeps real
    // timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const decoy = new Date(2026, 11, 8, 12, 0, 0);
      vi.setSystemTime(decoy);
      const injected = new Date(2026, 11, 10, 12, 0, 0);
      expect(formatDailyDateKey(injected)).toBe(HUB_CLOCK_TODAY);

      const injectedTitle = expectedDailyEntryTitle(HUB_CLOCK_TODAY);
      const decoyTitle = expectedDailyEntryTitle(DAILY_TODAY);
      expect(injectedTitle).not.toBe(decoyTitle);

      const { root } = await startAt('#/', { now: () => injected });

      expect(root.dataset.route).toBe('home');
      const entry = root.querySelector<HTMLElement>(
        '#view [data-testid="enter-daily"]',
      );
      expect(entry).not.toBeNull();
      // The decoy-title assertion pins that a fallback render from the global
      // clock does not leak through; both titles are distinct game names.
      const entryText = entry?.textContent ?? '';
      expect(entryText).toContain(injectedTitle);
      expect(entryText).not.toContain(decoyTitle);

      // The arcade opening sells the six games and today's round only, keeps
      // zhen-sha as the single primary CTA, and carries no framework jargon.
      expect(document.title).toBe('Playground Arcade · 六款游戏，打开就玩');
      expect(document.title).not.toContain('框架');
      const hero = root.querySelector<HTMLElement>('#view .hero');
      expect(hero).not.toBeNull();
      const heroText = hero?.textContent ?? '';
      for (const retired of [
        'Vite',
        'TypeScript',
        'Phaser',
        'Three.js',
        '共享游戏底座',
        '框架能力',
        '框架',
      ]) {
        expect(heroText, `hero copy should not mention ${retired}`).not.toContain(retired);
      }
      expect(heroText).toContain('六款游戏');
      expect(heroText).toContain(injectedTitle);

      const primary = hero?.querySelectorAll<HTMLElement>('.button--primary') ?? [];
      expect(primary).toHaveLength(1);
      expect(primary[0]?.tagName, 'the primary CTA stays a real anchor').toBe('A');
      expect(primary[0]?.getAttribute('data-testid')).toBe('enter-zhen-sha');
      expect(primary[0]?.getAttribute('href')).toBe('#/games/zhen-sha');
      expect(hero?.querySelector('[data-testid="enter-daily"]')).not.toBeNull();
      expect(hero?.querySelector('[data-testid="enter-blank"]')).not.toBeNull();
      expect(hero?.querySelector('[data-testid="enter-online-minesweeper"]')).not.toBeNull();
      const made = hero?.querySelector<HTMLAnchorElement>('.hero-made a');
      expect(made?.getAttribute('href')).toBe(
        'https://github.com/yeahdongcn-mk2/playground',
      );
      expect(made?.textContent).toContain('这是流水线做的');
      expect(hero?.querySelector('[data-action="scroll-features"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the unplayed state when only another day is checked in, plus zero counts', async () => {
    // Seed the 2026-12-08 check-in but inject 2026-12-10: a wrong date key or a
    // "the daily history is non-empty" shortcut would paint 已打 here.
    seedDailyRecord();
    const { root } = await startAt('#/', {
      now: () => new Date(2026, 11, 10, 12, 0, 0),
    });

    const daily = root.querySelector<HTMLAnchorElement>(
      '#view [data-testid="enter-daily"]',
    );
    const records = root.querySelector<HTMLAnchorElement>(
      '#view [data-testid="enter-records"]',
    );
    const achievements = root.querySelector<HTMLAnchorElement>(
      '#view [data-testid="enter-achievements"]',
    );

    expect(root.dataset.route).toBe('home');
    expect(daily?.getAttribute('href')).toBe('#/daily');
    expect(daily?.textContent).toContain('今日一局 · 未打');
    expect(daily?.textContent).not.toContain('今日一局 · 已打');
    expect(records?.getAttribute('href')).toBe('#/records');
    expect(records?.textContent).toBe('战绩册 · 0 条');
    expect(achievements?.tagName).toBe('A');
    expect(achievements?.getAttribute('href')).toBe('#/achievements');
    expect(achievements?.textContent).toBe(`成就墙 · 0/${ACHIEVEMENT_TOTAL}`);
    // The shared router resolves the new entry, not only the hub's spelling.
    expect(parseRoute(achievements?.getAttribute('href') ?? '')).toEqual({
      kind: 'achievements',
    });
  });

  it('projects today\'s check-in, the record list and the unlocked badges onto the hub', async () => {
    seedDailyRecord();
    seedReportHistory();
    seedAchievementProgress();
    // Spy after seeding so only the home render's calls are observed. The
    // constructor's `settings.sound` read is filtered out by key below.
    const getItem = vi.spyOn(Storage.prototype, 'getItem');

    const { root } = await startAt('#/', {
      now: () => new Date(2026, 11, 8, 12, 0, 0),
    });

    const text = (id: string) =>
      root.querySelector<HTMLElement>(`#view [data-testid="${id}"]`)?.textContent;

    expect(text('enter-daily')).toContain('今日一局 · 已打');
    expect(text('enter-daily')).not.toContain('今日一局 · 未打');
    expect(text('enter-records')).toBe('战绩册 · 2 条');
    // The seeded progress unlocks exactly five of the eighteen badges.
    expect(text('enter-achievements')).toBe(`成就墙 · 5/${ACHIEVEMENT_TOTAL}`);

    // One read per source: the shell reads each store once per home render
    // instead of letting the renderer query it per entry.
    const reads = (key: string) =>
      getItem.mock.calls.filter(([callKey]) => callKey === key).length;
    expect(reads(DAILY_RECORD_KEY)).toBe(1);
    expect(reads(REPORT_HISTORY_KEY)).toBe(1);
    expect(reads(ACHIEVEMENT_PROGRESS_KEY)).toBe(1);
  });

  it('reads the achievement progress once and renders it on the lobby cards', async () => {
    seedAchievementProgress();
    // Spy after seeding so only the home render's calls are observed. The
    // constructor's `settings.sound` read is filtered out by key below.
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    const { root } = await startAt('#/');

    expect(root.dataset.route).toBe('home');
    // One read of the namespaced key: the hub evaluates the whole catalogue
    // from this value, so a per-card read would show up as more calls here.
    const progressReads = getItem.mock.calls.filter(
      ([key]) => key === ACHIEVEMENT_PROGRESS_KEY,
    );
    expect(progressReads).toHaveLength(1);

    const line = (id: string) =>
      root.querySelector<HTMLElement>(
        `#view [data-testid="game-card-achievements-${id}"]`,
      );
    // Seed: snake 1, tetris 10, the other four games 0.
    expect(line('snake')?.textContent).toBe('成就 1/2');
    expect(line('tetris')?.textContent).toBe('成就 2/2');
    expect(line('2048')?.textContent).toBe('成就 0/2');
    expect(line('breakout')?.textContent).toBe('成就 0/2');
    expect(line('minesweeper')?.textContent).toBe('成就 0/2');
    expect(line('zhen-sha')?.textContent).toBe('成就 0/2');
    // The blank canvas is a placeholder entry with no achievement pair.
    expect(line('blank')).toBeNull();

    // For this valid in-budget ledger, rendering the hub writes no
    // playground:v1: key. Corrupt/oversized self-heal writes are pinned by the
    // hub-ghost entry tests.
    const touchedKeys = [...setItem.mock.calls, ...removeItem.mock.calls].map(
      ([key]) => String(key),
    );
    expect(
      touchedKeys.filter((key) => key.startsWith('playground:v1:')),
    ).toEqual([]);
  });

  it('projects the newest local ghost into the lobby replay entry', async () => {
    // Seed two valid runs: the older one is lost, the newer one is won. The
    // lobby must show only the newest, and rendering this in-budget ledger must
    // not write storage.
    seedGhostLedger();
    // Spy after seeding so only the home render's storage calls are observed.
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    const { root } = await startAt('#/');

    expect(root.dataset.route).toBe('home');
    const entry = root.querySelector<HTMLElement>(
      '#view [data-testid="hub-ghost"]',
    );
    expect(entry).not.toBeNull();
    expect(entry?.dataset.result).toBe('won');
    expect(
      entry?.querySelector('[data-testid="hub-ghost-result"]')?.textContent,
    ).toBe('胜利');
    expect(
      entry?.querySelector('[data-testid="hub-ghost-duration"]')?.textContent,
    ).toBe('用时 4.76 秒');
    // The older lost run must not leak into the block.
    expect(entry?.textContent).not.toContain('失败');

    const replay = entry?.querySelector<HTMLAnchorElement>(
      '[data-testid="hub-ghost-replay"]',
    );
    // The renderer-level anchor assertions live in the hub-ghost unit test;
    // this route test pins the storage → DOM wiring, including the href.
    expect(replay?.getAttribute('href')).toBe(ghostReplayHref(GHOST_RUN));

    const touchedKeys = [...setItem.mock.calls, ...removeItem.mock.calls].map(
      ([key]) => String(key),
    );
    expect(
      touchedKeys.filter((key) => key.startsWith('playground:v1:')),
    ).toEqual([]);
  });

  it('clears a corrupt local ghost ledger on the home render and hides the block', async () => {
    // The ledger repairs unusable data during the read the home route performs;
    // this route-level case pins that the repair happens there and that no dead
    // replay block is painted afterwards.
    window.localStorage.setItem(GHOST_LEDGER_KEY, '{not json');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    const { root } = await startAt('#/');

    expect(root.dataset.route).toBe('home');
    expect(root.querySelector('#view [data-testid="hub-ghost"]')).toBeNull();
    expect(removeItem).toHaveBeenCalledWith(GHOST_LEDGER_KEY);
    expect(window.localStorage.getItem(GHOST_LEDGER_KEY)).toBeNull();
  });
});

describe('App effective motion value', () => {
  it.each([
    ['system', false, false, 'system'],
    ['system', true, true, 'reduce'],
    ['reduce', false, true, 'reduce'],
    ['reduce', true, true, 'reduce'],
  ] as const)(
    'derives root data-motion and the mount value for motion=%s, matchMedia=%s',
    async (motion, systemReduced, expectedReduce, expectedAttribute) => {
      window.localStorage.setItem(MOTION_SETTING_KEY, motion);
      stubMotionMedia(systemReduced);

      const { calls } = await startWithFakeGame('#/games/snake');

      expect(document.documentElement.dataset.motion).toBe(expectedAttribute);
      expect(calls[0]?.services.reduceMotion).toBe(expectedReduce);
    },
  );

  it('defaults missing settings.motion to system without writing a key', async () => {
    expect(window.localStorage.getItem(MOTION_SETTING_KEY)).toBeNull();
    stubMotionMedia(false);

    const { calls } = await startWithFakeGame('#/games/snake');

    expect(calls[0]?.services.reduceMotion).toBe(false);
    expect(document.documentElement.dataset.motion).toBe('system');
    expect(window.localStorage.getItem(MOTION_SETTING_KEY)).toBeNull();
  });

  it('updates data-motion immediately on setting changes and recomputes at the next mount', async () => {
    stubMotionMedia(false);
    const { root, app, calls } = await startWithFakeGame('#/games/snake');
    expect(calls[0]?.services.reduceMotion).toBe(false);
    expect(document.documentElement.dataset.motion).toBe('system');

    app.settings.setMotion('reduce');
    expect(document.documentElement.dataset.motion).toBe('reduce');

    navigate('#/');
    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
    });
    navigate('#/games/snake');
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(2);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(calls[1]?.services.reduceMotion).toBe(true);
  });

  it('updates data-motion when the system preference changes', async () => {
    const media = stubMotionMedia(false);
    await startAt('#/');
    expect(document.documentElement.dataset.motion).toBe('system');

    media.setMatches(true);
    expect(document.documentElement.dataset.motion).toBe('reduce');
  });

  it('detaches motion subscriptions on stop', async () => {
    const media = stubMotionMedia(false);
    const { app } = await startAt('#/');
    expect(document.documentElement.dataset.motion).toBe('system');

    app.stop();

    // A system preference flip after stop must not reach the stopped shell.
    media.setMatches(true);
    expect(document.documentElement.dataset.motion).toBe('system');
    // A shared-settings change after stop must not reach it either.
    app.settings.setMotion('reduce');
    expect(document.documentElement.dataset.motion).toBe('system');
  });

  it('writes only settings.motion when the preference changes', async () => {
    stubMotionMedia(false);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { app } = await startAt('#/');
    expect(setItem).not.toHaveBeenCalled();

    app.settings.setMotion('reduce');

    expect(setItem.mock.calls.map(([key]) => String(key))).toEqual([
      MOTION_SETTING_KEY,
    ]);
    const keys = Array.from({ length: window.localStorage.length }, (_, index) =>
      window.localStorage.key(index),
    );
    expect(keys).toEqual([MOTION_SETTING_KEY]);
  });
});

describe('App effective text scale', () => {
  it('mirrors the default normal tier on startup without writing a key', async () => {
    expect(window.localStorage.getItem(TEXT_SCALE_SETTING_KEY)).toBeNull();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    await startAt('#/');

    expect(document.documentElement.dataset.textScale).toBe('normal');
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(TEXT_SCALE_SETTING_KEY)).toBeNull();
  });

  it('updates data-text-scale immediately for every tier and normalizes invalid input', async () => {
    const { app } = await startAt('#/');
    expect(document.documentElement.dataset.textScale).toBe('normal');

    expect(app.settings.setTextScale('large')).toBe('large');
    expect(document.documentElement.dataset.textScale).toBe('large');
    expect(window.localStorage.getItem(TEXT_SCALE_SETTING_KEY)).toBe('large');

    expect(app.settings.setTextScale('xlarge')).toBe('xlarge');
    expect(document.documentElement.dataset.textScale).toBe('xlarge');
    expect(window.localStorage.getItem(TEXT_SCALE_SETTING_KEY)).toBe('xlarge');

    expect(app.settings.setTextScale('giant')).toBe('normal');
    expect(document.documentElement.dataset.textScale).toBe('normal');
    expect(window.localStorage.getItem(TEXT_SCALE_SETTING_KEY)).toBe('normal');
  });

  it('re-reads data-text-scale on refresh and falls back without rewriting invalid storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const { app } = await startAt('#/');
    expect(setItem).not.toHaveBeenCalled();

    window.localStorage.setItem(TEXT_SCALE_SETTING_KEY, 'large');
    setItem.mockClear();
    expect(app.settings.refresh().textScale).toBe('large');
    expect(document.documentElement.dataset.textScale).toBe('large');
    expect(setItem).not.toHaveBeenCalled();

    window.localStorage.setItem(TEXT_SCALE_SETTING_KEY, 'giant');
    setItem.mockClear();
    expect(app.settings.refresh().textScale).toBe('normal');
    expect(document.documentElement.dataset.textScale).toBe('normal');
    expect(window.localStorage.getItem(TEXT_SCALE_SETTING_KEY)).toBe('giant');
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('detaches the text-scale mirror on stop and writes only settings.textScale', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { app } = await startAt('#/');
    expect(document.documentElement.dataset.textScale).toBe('normal');

    app.settings.setTextScale('large');
    expect(setItem.mock.calls.map(([key]) => String(key))).toEqual([
      TEXT_SCALE_SETTING_KEY,
    ]);
    expect(document.documentElement.dataset.textScale).toBe('large');

    app.stop();
    app.settings.setTextScale('xlarge');
    expect(document.documentElement.dataset.textScale).toBe('large');
  });
});

describe('App challenge game route', () => {
  it('passes the decoded seed, config and friend card to mount', async () => {
    const code = encodeChallengeLink({
      gameId: 'snake',
      seed: 7,
      config: { difficulty: 'hard' },
      card: REPORT_CARD,
    });

    const { root, calls } = await startWithFakeGame(
      `#/games/snake?challenge=${code}`,
    );

    expect(root.dataset.route).toBe('game');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: 7,
      config: { difficulty: 'hard' },
      challenge: { card: REPORT_CARD },
    });
    expect(challengeNotice(root)).toBeNull();
  });

  it('keeps the default random opening and shows no notice for a plain game hash', async () => {
    const { root, calls } = await startWithFakeGame('#/games/snake');

    expect(root.dataset.route).toBe('game');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    expect(challengeNotice(root)).toBeNull();
  });

  it('keeps the ready primary action focus the game set during mount', async () => {
    const { root } = await startWithFakeGame('#/games/snake', 'snake', [], {
      focus: 'ready-primary',
    });
    const ready = root.querySelector<HTMLButtonElement>(
      '[data-testid="fake-ready-primary"]',
    );
    expect(ready).not.toBeNull();
    // Let the shell's post-mount continuation run before checking focus.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(ready);
  });

  it('focuses the route view when the mount left focus outside it', async () => {
    const { root } = await startWithFakeGame('#/games/snake', 'snake', [], {
      focus: 'header-control',
    });
    expect(root.querySelector('[data-testid="sound-toggle"]')).not.toBeNull();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(root.querySelector('#view'));
  });

  it('shows a visible status notice for a challenge from another game', async () => {
    const code = encodeChallengeLink({
      gameId: 'tetris',
      seed: 11,
      config: { difficulty: 'hard' },
      card: OLDER_REPORT_CARD,
    });

    const { root, calls } = await startWithFakeGame(
      `#/games/snake?challenge=${code}`,
    );

    expect(root.dataset.route).toBe('game');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    const notice = challengeNotice(root);
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toContain('挑战链接不可用');
    expect(notice?.textContent).toContain('另一款游戏');
    // The notice sits beside the game container, not inside it: the game
    // replaces its own container on mount.
    expect(root.querySelector('#view .game-mount')?.contains(notice ?? null)).toBe(
      false,
    );
  });

  it('shows the unsupported-game notice on a non-challenge game route', async () => {
    const code = encodeChallengeLink({
      gameId: 'snake',
      seed: 7,
      config: { difficulty: 'hard' },
      card: REPORT_CARD,
    });

    const { root, calls } = await startWithFakeGame(
      `#/games/blank?challenge=${code}`,
      'blank',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    const notice = challengeNotice(root);
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toContain('挑战链接不可用');
    expect(notice?.textContent).toContain('这款游戏不支持挑战链接');
  });

  it('binds the challenge parse to the game the route resolved to', async () => {
    const code = encodeChallengeLink({
      gameId: 'tetris',
      seed: 11,
      config: { difficulty: 'hard' },
      card: OLDER_REPORT_CARD,
    });

    const { calls } = await startWithFakeGame(
      `#/games/tetris?challenge=${code}`,
      'tetris',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: 11,
      config: { difficulty: 'hard' },
      challenge: { card: OLDER_REPORT_CARD },
    });
  });

  it.each([
    ['empty', '', '链接里没有挑战码'],
    ['undecodable', 'not-a-code', '挑战码已损坏'],
  ])(
    'keeps the default random opening and explains an %s challenge code',
    async (_label, code, reason) => {
      const { root, calls } = await startWithFakeGame(
        `#/games/snake?challenge=${code}`,
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.start).toBeUndefined();
      const notice = challengeNotice(root);
      expect(notice?.getAttribute('role')).toBe('status');
      // A challenge-only link keeps the original single notice: the merged
      // daily sentence must only appear when a daily parameter is present.
      expect(notice?.textContent).toBe(
        `挑战链接不可用${reason}，已按普通随机开局。`,
      );
      expect(notice?.textContent).not.toContain('每日参数已忽略');
      expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
    },
  );

  it('clears the invalid notice when the route changes', async () => {
    const code = encodeChallengeLink({
      gameId: 'tetris',
      seed: 11,
      config: { difficulty: 'hard' },
      card: OLDER_REPORT_CARD,
    });
    const { root } = await startWithFakeGame(
      `#/games/snake?challenge=${code}`,
    );
    expect(challengeNotice(root)).not.toBeNull();

    navigate('#/');
    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });
    expect(challengeNotice(root)).toBeNull();
  });

  it('clears the invalid notice when switching between two games', async () => {
    const code = encodeChallengeLink({
      gameId: 'tetris',
      seed: 11,
      config: { difficulty: 'hard' },
      card: OLDER_REPORT_CARD,
    });
    const { root, calls } = await startWithFakeGame(
      `#/games/snake?challenge=${code}`,
      'snake',
      ['tetris'],
    );
    expect(challengeNotice(root)).not.toBeNull();

    navigate('#/games/tetris');
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(2);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(root.dataset.route).toBe('game');
    expect(challengeNotice(root)).toBeNull();
    expect(calls[1]?.start).toBeUndefined();
  });

  it('re-parses the hash on navigation instead of caching the first start', async () => {
    const code = encodeChallengeLink({
      gameId: 'snake',
      seed: 7,
      config: { difficulty: 'hard' },
      card: REPORT_CARD,
    });
    const { calls } = await startWithFakeGame(
      `#/games/snake?challenge=${code}`,
    );
    expect(calls[0]?.start).toEqual({
      seed: 7,
      config: { difficulty: 'hard' },
      challenge: { card: REPORT_CARD },
    });

    navigate('#/games/snake');
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(2);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(calls[1]?.start).toBeUndefined();
  });
});

describe('App daily game route', () => {
  /** A pinned date whose daily rotation is snake. */
  const DAILY_DATE = '2026-12-09';

  /** The visible daily notice shown beside a game opened from a daily link. */
  function dailyNotice(root: HTMLElement): HTMLElement | null {
    // Query within the app root instead of `#view …`: this suite can keep two
    // app roots mounted in one case, and jsdom's id map then resolves `#view`
    // to the first root.
    return root.querySelector<HTMLElement>('[data-testid="daily-notice"]');
  }

  /** The daily seed `share/daily` resolves for one pinned date and game. */
  function dailySeedFor(date: string, gameId: DailyGameId): number {
    const plan = dailyPlanFor(date, gameId);
    if (!plan.ok) {
      throw new Error(`expected a valid daily plan for ${date} ${gameId}`);
    }
    return plan.seed;
  }

  it('passes the daily seed, config and date to mount', async () => {
    const { root, calls } = await startWithFakeGame(
      `#/games/snake?daily=${DAILY_DATE}`,
    );

    expect(root.dataset.route).toBe('game');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: dailySeedFor(DAILY_DATE, 'snake'),
      config: { difficulty: 'normal' },
      daily: DAILY_DATE,
    });
    expect(dailyNotice(root)).toBeNull();
  });

  it('keeps the default random opening and shows no daily notice for a plain game hash', async () => {
    const { root, calls } = await startWithFakeGame('#/games/snake');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    expect(dailyNotice(root)).toBeNull();
  });

  it('keeps the default random opening and explains an empty daily date', async () => {
    const { root, calls } = await startWithFakeGame('#/games/snake?daily=');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    const notice = dailyNotice(root);
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute('role')).toBe('status');
    // It reuses the challenge notice styling but only its own test id.
    expect(notice?.className).toContain('challenge-notice');
    expect(notice?.textContent).toContain('每日一局不可用');
    expect(notice?.textContent).toContain('链接里没有日期');
    expect(notice?.textContent).toContain('已按普通随机开局');
    // The notice sits beside the game container, not inside it: the game
    // replaces its own container on mount.
    expect(root.querySelector('#view .game-mount')?.contains(notice ?? null)).toBe(
      false,
    );
  });

  it('explains an invalid daily date and an unsupported game', async () => {
    const invalid = await startWithFakeGame(
      '#/games/snake?daily=2026-02-30',
    );
    expect(invalid.calls[0]?.start).toBeUndefined();
    expect(dailyNotice(invalid.root)?.textContent).toContain(
      '日期不是合法的 YYYY-MM-DD 自然日',
    );

    const unsupported = await startWithFakeGame(
      `#/games/blank?daily=${DAILY_DATE}`,
      'blank',
    );
    expect(unsupported.calls[0]?.start).toBeUndefined();
    expect(dailyNotice(unsupported.root)?.textContent).toContain(
      '这款游戏没有每日一局',
    );
  });

  it('explains a date that belongs to another game', async () => {
    // 2026-12-10 rotates to tetris, so the snake route cannot open it.
    const { root, calls } = await startWithFakeGame(
      '#/games/snake?daily=2026-12-10',
    );

    expect(calls[0]?.start).toBeUndefined();
    expect(dailyNotice(root)?.textContent).toContain(
      '这个日期属于另一款游戏',
    );
  });

  it('gives the challenge parameter priority over a present daily date', async () => {
    const code = encodeChallengeLink({
      gameId: 'snake',
      seed: 7,
      config: { difficulty: 'hard' },
      card: REPORT_CARD,
    });
    const { root, calls } = await startWithFakeGame(
      `#/games/snake?daily=${DAILY_DATE}&challenge=${code}`,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: 7,
      config: { difficulty: 'hard' },
      challenge: { card: REPORT_CARD },
    });
    expect(challengeNotice(root)).toBeNull();
    const notice = dailyNotice(root);
    expect(notice?.getAttribute('role')).toBe('status');
    // Pin the whole sentence: the notice must state that the challenge round
    // actually opened, since that is the point of the priority rule.
    expect(notice?.textContent).toBe(
      '挑战链接优先同时带有每日参数与挑战参数，已按挑战链接开局。',
    );
  });

  it('keeps challenge priority even when the challenge is unusable', async () => {
    const { root, calls } = await startWithFakeGame(
      `#/games/snake?daily=${DAILY_DATE}&challenge=not-a-code`,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    // The daily parameter is ignored because the challenge parameter wins, so
    // one live region states both consequences instead of two adjacent ones.
    expect(dailyNotice(root)).toBeNull();
    const statuses = [...root.querySelectorAll('[role="status"]')];
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toBe(challengeNotice(root));
    expect(challengeNotice(root)?.textContent).toBe(
      '挑战链接不可用挑战码已损坏，每日参数已忽略，已按普通随机开局。',
    );
  });

  it('suppresses the daily-specific reason when both parameters are unusable', async () => {
    const { root, calls } = await startWithFakeGame(
      '#/games/snake?daily=2026-02-30&challenge=not-a-code',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    // Precedence pins this combination too: an unusable challenge still wins,
    // so the daily-specific reason is suppressed rather than explained. The
    // daily parameter is still named once, in the single challenge notice.
    expect(dailyNotice(root)).toBeNull();
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(challengeNotice(root)?.textContent).toBe(
      '挑战链接不可用挑战码已损坏，每日参数已忽略，已按普通随机开局。',
    );
    expect(challengeNotice(root)?.textContent).not.toContain(
      '日期不是合法的 YYYY-MM-DD 自然日',
    );
  });

  it('shows no daily notice for a challenge-only link', async () => {
    const code = encodeChallengeLink({
      gameId: 'snake',
      seed: 7,
      config: { difficulty: 'hard' },
      card: REPORT_CARD,
    });
    const { root, calls } = await startWithFakeGame(
      `#/games/snake?challenge=${code}`,
    );

    expect(calls[0]?.start).toEqual({
      seed: 7,
      config: { difficulty: 'hard' },
      challenge: { card: REPORT_CARD },
    });
    expect(dailyNotice(root)).toBeNull();
  });

  it('clears the daily notice on navigation and re-parses the next hash', async () => {
    const { root, calls } = await startWithFakeGame('#/games/snake?daily=');
    expect(dailyNotice(root)).not.toBeNull();

    navigate('#/games/snake');
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(2);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(root.dataset.route).toBe('game');
    expect(dailyNotice(root)).toBeNull();
    expect(calls[1]?.start).toBeUndefined();

    navigate('#/games/snake?daily=');
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(3);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(dailyNotice(root)).not.toBeNull();
  });
});

describe('App ghost game route', () => {
  /** One valid ghost code; only Zhen Sha may replay it. */
  const GHOST_CODE = encodeGhostLink(GHOST_RUN);

  /** The valid ghost-only route the shell must hand to Zhen Sha's mount. */
  const GHOST_HASH = `#/games/zhen-sha?ghost=${GHOST_CODE}`;

  it('passes the decoded recording to mount beside the default opening', async () => {
    const { root, calls } = await startWithFakeGame(GHOST_HASH, 'zhen-sha');

    expect(root.dataset.route).toBe('game');
    expect(calls).toHaveLength(1);
    // A ghost-only link still needs a `GameStart`: the local opening keeps the
    // game's ordinary defaults while the recording rides along.
    expect(calls[0]?.start).toEqual({
      seed: 1,
      config: { difficulty: 'normal' },
      ghost: GHOST_RUN,
    });
    expect(ghostNotice(root)).toBeNull();
  });

  it('keeps the ordinary opening and shows no ghost notice without the parameter', async () => {
    const { root, calls } = await startWithFakeGame('#/games/zhen-sha', 'zhen-sha');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    expect(ghostNotice(root)).toBeNull();
  });

  it.each([
    ['empty', '', '链接里没有幽灵记录'],
    ['undecodable', 'not-a-ghost-code', '幽灵记录已损坏'],
  ])(
    'explains an %s ghost code and still mounts the game',
    async (_label, code, reason) => {
      const { root, calls } = await startWithFakeGame(
        `#/games/zhen-sha?ghost=${code}`,
        'zhen-sha',
      );

      // An unusable ghost never changes the local opening: the game still
      // mounts with its ordinary random opening.
      expect(calls).toHaveLength(1);
      expect(calls[0]?.start).toBeUndefined();
      const notice = ghostNotice(root);
      expect(notice).not.toBeNull();
      expect(notice?.getAttribute('role')).toBe('status');
      expect(notice?.textContent).toBe(
        `幽灵链接不可用${reason}，本局未加载幽灵。`,
      );
      // The notice must not repeat the opening outcome a challenge/daily
      // notice already owns; it only explains the ghost itself.
      expect(notice?.textContent).not.toContain('已按普通随机开局');
      expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
      // The notice sits beside the game container, not inside it: the game
      // replaces its own container on mount.
      expect(
        root.querySelector('#view .game-mount')?.contains(notice ?? null),
      ).toBe(false);
    },
  );

  it('explains a non-standard opening and still mounts the ordinary round', async () => {
    const code = encodeGhostLink({
      ...GHOST_RUN,
      firstTelegraphTicks: 240,
    });
    const { root, calls } = await startWithFakeGame(
      `#/games/zhen-sha?ghost=${code}`,
      'zhen-sha',
    );

    expect(root.dataset.route).toBe('game');
    // The code decodes, but the route's standard-opening rule rejects it, so
    // the recording never reaches mount and no `ghost` rides on the start.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    const notice = ghostNotice(root);
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toBe(
      '幽灵链接不可用这局幽灵的开局节奏不是镇煞标准开局，本局未加载幽灵。',
    );
    expect(notice?.textContent).not.toContain('已按普通随机开局');
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it('reports unsupported-game on a non-zhen-sha route', async () => {
    const { root, calls } = await startWithFakeGame(
      `#/games/snake?ghost=${GHOST_CODE}`,
      'snake',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    const notice = ghostNotice(root);
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toContain('幽灵链接不可用');
    expect(notice?.textContent).toContain('这款游戏不支持幽灵同场');
  });

  it('appends the ghost to a daily opening without replacing it', async () => {
    const plan = dailyPlanFor(DAILY_TODAY);
    if (!plan.ok) {
      throw new Error(`expected a valid daily plan for ${DAILY_TODAY}`);
    }

    const { root, calls } = await startWithFakeGame(
      `#/games/zhen-sha?daily=${DAILY_TODAY}&ghost=${GHOST_CODE}`,
      'zhen-sha',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: plan.seed,
      config: plan.config,
      daily: DAILY_TODAY,
      ghost: GHOST_RUN,
    });
    expect(ghostNotice(root)).toBeNull();
  });

  it('appends the ghost to a challenge opening without replacing it', async () => {
    const challengeCode = encodeChallengeLink({
      gameId: 'zhen-sha',
      seed: 11,
      config: { difficulty: 'normal' },
      card: DAILY_CARD,
    });

    const { root, calls } = await startWithFakeGame(
      `#/games/zhen-sha?challenge=${challengeCode}&ghost=${GHOST_CODE}`,
      'zhen-sha',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: 11,
      config: { difficulty: 'normal' },
      challenge: { card: DAILY_CARD },
      ghost: GHOST_RUN,
    });
    expect(challengeNotice(root)).toBeNull();
    expect(ghostNotice(root)).toBeNull();
  });

  it('keeps a valid daily opening when only the ghost is unusable', async () => {
    const plan = dailyPlanFor(DAILY_TODAY);
    if (!plan.ok) {
      throw new Error(`expected a valid daily plan for ${DAILY_TODAY}`);
    }

    const { root, calls } = await startWithFakeGame(
      `#/games/zhen-sha?daily=${DAILY_TODAY}&ghost=not-a-ghost-code`,
      'zhen-sha',
    );

    // The unusable ghost must not take the daily round down with it: the daily
    // start is handed to mount unchanged, with no daily notice to explain.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: plan.seed,
      config: plan.config,
      daily: DAILY_TODAY,
    });
    expect(root.querySelector('[data-testid="daily-notice"]')).toBeNull();
    expect(ghostNotice(root)).not.toBeNull();
  });

  it('keeps a valid challenge opening when only the ghost is unusable', async () => {
    const challengeCode = encodeChallengeLink({
      gameId: 'zhen-sha',
      seed: 11,
      config: { difficulty: 'normal' },
      card: DAILY_CARD,
    });

    const { root, calls } = await startWithFakeGame(
      `#/games/zhen-sha?challenge=${challengeCode}&ghost=not-a-ghost-code`,
      'zhen-sha',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toEqual({
      seed: 11,
      config: { difficulty: 'normal' },
      challenge: { card: DAILY_CARD },
    });
    expect(challengeNotice(root)).toBeNull();
    expect(ghostNotice(root)).not.toBeNull();
  });

  it('adds the ghost notice beside the daily notice without repeating it', async () => {
    const { root, calls } = await startWithFakeGame(
      '#/games/zhen-sha?daily=&ghost=not-a-ghost-code',
      'zhen-sha',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.start).toBeUndefined();
    const daily = root.querySelector<HTMLElement>('[data-testid="daily-notice"]');
    const ghost = ghostNotice(root);
    expect(daily).not.toBeNull();
    expect(ghost).not.toBeNull();
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(2);
    // Each notice explains only its own parameter.
    expect(daily?.textContent).toContain('每日一局不可用');
    expect(daily?.textContent).not.toContain('幽灵');
    expect(ghost?.textContent).toContain('幽灵链接不可用');
    expect(ghost?.textContent).not.toContain('每日');
  });

  it('clears the ghost notice on navigation and re-parses the next hash', async () => {
    const { root, calls } = await startWithFakeGame(
      '#/games/zhen-sha?ghost=',
      'zhen-sha',
    );
    expect(ghostNotice(root)).not.toBeNull();

    navigate('#/games/zhen-sha');
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(2);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(root.dataset.route).toBe('game');
    expect(ghostNotice(root)).toBeNull();
    expect(calls[1]?.start).toBeUndefined();

    navigate(`#/games/zhen-sha?ghost=${GHOST_CODE}`);
    await vi.waitFor(
      () => {
        expect(calls).toHaveLength(3);
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(ghostNotice(root)).toBeNull();
    expect(calls[2]?.start?.ghost).toEqual(GHOST_RUN);
  });
});

describe('App daily page route', () => {
  // The shell must read the injected clock on this route too. Today's real
  // local date can coincide with the pinned daily date (both are 2026-12-08
  // when this case was written), so pin the whole Date global to a different
  // rotation day (2026-12-10 -> tetris) while the injected clock stays
  // dailyNoon (2026-12-08 -> zhen-sha). Dropping `this.now()` from the route
  // then falls back to the global Date and fails the date assertions.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the Chinese loading state while the daily chunk loads', async () => {
    let release!: () => void;
    dailyModuleGate.resolved = 0;
    dailyModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./daily-page', async (importOriginal) => {
      await dailyModuleGate.pending;
      const actual = await importOriginal();
      dailyModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/daily', { now: dailyNoon });
      const view = root.querySelector<HTMLElement>('#view');
      const loading = root.querySelector<HTMLElement>('#view .route-loading');

      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载每日一局');
      expect(root.dataset.route).toBe('daily');
      expect(view?.className).toBe('view view--daily');
      expect(view?.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('#view [data-testid="daily-page"]')).toBeNull();

      release();
      await waitForDailyTitle(root);
      expect(root.querySelector('#view .route-loading')).toBeNull();
      expect(view?.hasAttribute('aria-busy')).toBe(false);
      expect(root.querySelector('#view [data-testid="daily-page"]')).not.toBeNull();
    } finally {
      dailyModuleGate.pending = null;
      vi.doUnmock('./daily-page');
      vi.resetModules();
    }
  });

  it('lazily dispatches #/daily and renders the unplayed state for the injected clock', async () => {
    const { root } = await startAt('#/daily', { now: dailyNoon });
    await waitForDailyTitle(root);

    expect(root.dataset.route).toBe('daily');
    expect(document.title).toBe('每日一局 · Playground Arcade');
    expect(root.querySelector('#view')?.className).toBe('view view--daily');
    expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
    expect(root.querySelector('#view .route-loading')).toBeNull();
    expect(root.querySelector('#view .game-mount')).toBeNull();

    // The page owns exactly one h1 and resolves the game from share/daily.
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(root.querySelector('#view h1')?.textContent).toBe('每日一局');
    const today = root.querySelector<HTMLElement>('#view [data-testid="daily-today"]');
    expect(today?.getAttribute('data-game-id')).toBe('zhen-sha');
    expect(today?.getAttribute('data-date')).toBe(DAILY_TODAY);
    expect(root.querySelector('#view [data-testid="daily-unplayed"]')).not.toBeNull();

    // The primary call to action lands on the canonical daily game URL.
    const start = root.querySelector<HTMLAnchorElement>(
      '#view [data-testid="daily-start"]',
    );
    expect(start?.getAttribute('href')).toBe(
      `#/games/zhen-sha?daily=${DAILY_TODAY}`,
    );
    expect(
      root.querySelector('#view [data-testid="daily-home"]')?.getAttribute('href'),
    ).toBe('#/');
  });

  it('renders the played state with the saved result and streak', async () => {
    seedDailyRecord();
    const { root } = await startAt('#/daily', { now: dailyNoon });
    await waitForDailyTitle(root);

    expect(root.dataset.route).toBe('daily');
    expect(document.title).toBe('每日一局 · Playground Arcade');
    expect(root.querySelector('#view [data-testid="daily-played"]')).not.toBeNull();
    expect(root.querySelector('#view [data-testid="daily-unplayed"]')).toBeNull();
    expect(
      root.querySelector('#view [data-testid="daily-result"]')?.textContent,
    ).toBe('胜利');
    expect(
      root.querySelector('#view [data-testid="daily-streak"]')?.textContent,
    ).toBe('连续 1 天');
    expect(
      root.querySelector('#view [data-testid="daily-today"]')?.getAttribute('data-game-id'),
    ).toBe('zhen-sha');
    // A re-challenge link is built from the same saved daily round.
    expect(
      root.querySelector('#view [data-testid="daily-challenge"]')?.getAttribute('href'),
    ).toMatch(/^#\/games\/zhen-sha\?challenge=/);
  });

  it('reloads the page on a daily chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./daily-page', () => {
      throw new Error('daily page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/daily', {
        now: dailyNoon,
        reload: () => {
          reloads += 1;
        },
      });
      await waitForDailyTitle(root, '每日一局加载失败');

      expect(root.dataset.route).toBe('daily');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the daily page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A failed dynamic import stays cached, so retrying in place cannot
      // recover: the action must reload the document instead.
      expect(reloads).toBe(1);
      expect(routeTitle(root)).toBe('每日一局加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./daily-page');
      vi.resetModules();
    }

    // Simulate the reloaded document: the same deep link now loads the chunk.
    const recovered = await startAt('#/daily', { now: dailyNoon });
    await waitForDailyTitle(recovered.root);
    expect(recovered.root.dataset.route).toBe('daily');
    expect(
      recovered.root.querySelector('#view [data-testid="daily-page"]'),
    ).not.toBeNull();
  });

  it('keeps an in-place retry for a daily render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./daily-page', () => ({
      renderDailyPage: () => {
        attempts += 1;
        throw new Error('daily render failed');
      },
    }));

    try {
      const { root } = await startAt('#/daily', {
        now: dailyNoon,
        reload: () => {
          reloads += 1;
        },
      });
      await waitForDailyTitle(root, '每日一局加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the daily page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A render bug is not a cached chunk failure: retry must re-render in
      // place, so a deterministic exception cannot turn into a reload loop.
      await vi.waitFor(() => {
        expect(attempts).toBe(2);
      });
      expect(reloads).toBe(0);
      expect(routeTitle(root)).toBe('每日一局加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./daily-page');
      vi.resetModules();
    }
  });

  it('does not let a late daily import overwrite a newer route', async () => {
    let release!: () => void;
    dailyModuleGate.resolved = 0;
    dailyModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./daily-page', async (importOriginal) => {
      await dailyModuleGate.pending;
      const actual = await importOriginal();
      dailyModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/daily', { now: dailyNoon });

      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      await vi.waitFor(
        () => {
          expect(dailyModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('街机厅开场');
      expect(root.querySelector('#view [data-testid="daily-page"]')).toBeNull();
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      dailyModuleGate.pending = null;
      vi.doUnmock('./daily-page');
      vi.resetModules();
    }
  });
});

describe('App records route', () => {
  it('lazily dispatches #/records, paints two records newest first and clears in place', async () => {
    seedReportHistory();
    // Unrelated state seeded next to the records key proves clearing does not
    // wipe the rest of local storage.
    window.localStorage.setItem(UNRELATED_STORAGE_KEY, '1700000000000');
    const { root } = await startAt('#/records');
    await waitForRecordsTitle(root);

    expect(root.dataset.route).toBe('records');
    expect(document.title).toBe('战绩册 · Playground Arcade');
    expect(root.querySelector('#view')?.className).toBe('view view--records');
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(root.querySelector('#view h1')?.textContent).toBe('战绩册');
    expect(root.querySelector('#view .route-loading')).toBeNull();
    expect(root.querySelector('#view .game-mount')).toBeNull();
    expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);

    const rows = [
      ...root.querySelectorAll<HTMLAnchorElement>('#view [data-testid="records-entry"]'),
    ];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('贪食蛇');
    expect(rows[1]?.textContent).toContain('俄罗斯方块');
    expect(rows[0]?.getAttribute('href')).toBe(
      `#/report/snake/${encodeReportLink(REPORT_CARD)}`,
    );

    const clear = root.querySelector<HTMLButtonElement>(
      '#view [data-testid="records-clear"]',
    );
    expect(clear).not.toBeNull();
    clear?.click();

    await vi.waitFor(() => {
      expect(root.querySelector('#view [data-testid="records-empty"]')).not.toBeNull();
    });
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(
      root.querySelector('#view [data-testid="records-home"]')?.getAttribute('href'),
    ).toBe('#/');
    // Clearing touches only the records key, never the rest of local storage.
    expect(window.localStorage.getItem(REPORT_HISTORY_KEY)).toBeNull();
    expect(window.localStorage.getItem(UNRELATED_STORAGE_KEY)).toBe('1700000000000');
    expect(document.title).toBe('战绩册 · Playground Arcade');
  });

  it('clears the mounted records page when switching routes', async () => {
    seedReportHistory();
    const { root } = await startAt('#/records');
    await waitForRecordsTitle(root);
    expect(root.querySelector('#view [data-testid="records-page"]')).not.toBeNull();

    navigate('#/');

    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });
    expect(root.querySelector('#view [data-testid="records-page"]')).toBeNull();
    expect(document.title).toBe('Playground Arcade · 六款游戏，打开就玩');
  });

  it('passes a fresh abort signal to the records page and aborts it on every route leave', async () => {
    seedReportHistory();
    const signals: AbortSignal[] = [];
    await mockRecordsPageSignals(signals);

    try {
      const { root } = await startAt('#/records');
      await waitForRecordsTitle(root);
      expect(signals).toHaveLength(1);
      const first = signals[0];
      expect(first).toBeDefined();
      if (first === undefined) return;
      expect(first.aborted).toBe(false);
      const firstAborts = vi.fn();
      first.addEventListener('abort', firstAborts);

      // A hashchange away tears the page down: one abort, not one per leave.
      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });
      expect(first.aborted).toBe(true);
      expect(firstAborts).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('beforeunload'));
      expect(firstAborts).toHaveBeenCalledTimes(1);

      // Re-entering creates a fresh controller instead of reusing the dead one.
      navigate('#/records');
      await vi.waitFor(
        () => {
          expect(signals).toHaveLength(2);
        },
        { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
      );
      const second = signals[1];
      expect(second).toBeDefined();
      if (second === undefined) return;
      expect(second).not.toBe(first);
      expect(second.aborted).toBe(false);

      // Rendering the same route again aborts the current signal too.
      navigate('#/records');
      await vi.waitFor(
        () => {
          expect(signals).toHaveLength(3);
        },
        { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
      );
      expect(second.aborted).toBe(true);
      expect(signals[2]?.aborted).toBe(false);
    } finally {
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('aborts the records signal on beforeunload', async () => {
    seedReportHistory();
    const signals: AbortSignal[] = [];
    await mockRecordsPageSignals(signals);

    try {
      const { root } = await startAt('#/records');
      await waitForRecordsTitle(root);
      const signal = signals[0];
      expect(signal).toBeDefined();
      if (signal === undefined) return;
      const aborts = vi.fn();
      signal.addEventListener('abort', aborts);

      window.dispatchEvent(new Event('beforeunload'));
      expect(signal.aborted).toBe(true);
      expect(aborts).toHaveBeenCalledTimes(1);

      // The reference is cleared, so a later route change cannot abort twice.
      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });
      expect(aborts).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('aborts the records signal on stop', async () => {
    seedReportHistory();
    const signals: AbortSignal[] = [];
    await mockRecordsPageSignals(signals);

    try {
      const { root, app } = await startAt('#/records');
      await waitForRecordsTitle(root);
      const signal = signals[0];
      expect(signal).toBeDefined();
      if (signal === undefined) return;
      const aborts = vi.fn();
      signal.addEventListener('abort', aborts);

      app.stop();
      expect(signal.aborted).toBe(true);
      expect(aborts).toHaveBeenCalledTimes(1);

      // stop() detached the shell listeners and cleared the controller, so a
      // late unload event must not abort the dead signal again.
      window.dispatchEvent(new Event('beforeunload'));
      expect(aborts).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('aborts and clears the records controller on a chunk-load failure', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tracker = trackAbortControllers();
    vi.resetModules();
    vi.doMock('./records-page', () => {
      throw new Error('records page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/records', { reload: () => {} });
      await waitForRecordsTitle(root, '战绩册加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the records page',
        expect.any(Error),
      );
      expect(tracker.controllers).toHaveLength(1);
      expect(tracker.controllers[0]?.signal.aborted).toBe(true);
      expect(tracker.abortCounts).toEqual([1]);

      // A failed load must not leave a stale controller behind: leaving the
      // route has nothing left to abort.
      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });
      expect(tracker.abortCounts).toEqual([1]);
    } finally {
      tracker.restore();
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('aborts and replaces the records controller on a render failure', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tracker = trackAbortControllers();
    const signals: AbortSignal[] = [];
    let attempts = 0;
    vi.resetModules();
    vi.doMock('./records-page', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./records-page')>();
      return {
        ...actual,
        renderRecordsPage: (options?: RecordsPageOptions) => {
          attempts += 1;
          if (options?.signal !== undefined) {
            signals.push(options.signal);
          }
          if (attempts === 1) {
            throw new Error('records render failed');
          }
          return actual.renderRecordsPage(options);
        },
      };
    });

    try {
      const { root } = await startAt('#/records');
      await waitForRecordsTitle(root, '战绩册加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the records page',
        expect.any(Error),
      );
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
      expect(tracker.controllers).toHaveLength(1);
      expect(tracker.abortCounts).toEqual([1]);

      // The in-place retry must use a fresh signal, never the aborted one.
      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      await waitForRecordsTitle(root);
      expect(attempts).toBe(2);
      expect(signals).toHaveLength(2);
      expect(signals[1]).not.toBe(signals[0]);
      expect(signals[1]?.aborted).toBe(false);
      expect(tracker.controllers).toHaveLength(2);
      expect(tracker.abortCounts).toEqual([1, 0]);

      // The live second controller is the one torn down when the route leaves.
      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });
      expect(signals[1]?.aborted).toBe(true);
      expect(tracker.abortCounts).toEqual([1, 1]);
    } finally {
      tracker.restore();
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('shows a Chinese status placeholder while the records chunk loads', async () => {
    let release!: () => void;
    recordsModuleGate.resolved = 0;
    recordsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./records-page', async (importOriginal) => {
      await recordsModuleGate.pending;
      const actual = await importOriginal();
      recordsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/records');
      const loading = root.querySelector<HTMLElement>('#view .route-loading');

      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载战绩册');
      expect(root.dataset.route).toBe('records');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('#view [data-testid="records-page"]')).toBeNull();

      release();
      await waitForRecordsTitle(root);
      expect(root.querySelector('#view .route-loading')).toBeNull();
      expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
    } finally {
      recordsModuleGate.pending = null;
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('reloads the page on a records chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./records-page', () => {
      throw new Error('records page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/records', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForRecordsTitle(root, '战绩册加载失败');

      expect(root.dataset.route).toBe('records');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the records page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A failed dynamic import stays cached, so retrying in place cannot
      // recover: the action must reload the document instead.
      expect(reloads).toBe(1);
      expect(routeTitle(root)).toBe('战绩册加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./records-page');
      vi.resetModules();
    }

    // Simulate the reloaded document: the same deep link now loads the chunk.
    seedReportHistory();
    const recovered = await startAt('#/records');
    await waitForRecordsTitle(recovered.root);
    expect(recovered.root.dataset.route).toBe('records');
    expect(
      recovered.root.querySelector('#view [data-testid="records-page"]'),
    ).not.toBeNull();
  });

  it('keeps an in-place retry for a records render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./records-page', () => ({
      renderRecordsPage: () => {
        attempts += 1;
        throw new Error('records render failed');
      },
    }));

    try {
      const { root } = await startAt('#/records', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForRecordsTitle(root, '战绩册加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the records page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A render bug is not a cached chunk failure: retry must re-render in
      // place, so a deterministic exception cannot turn into a reload loop.
      await vi.waitFor(() => {
        expect(attempts).toBe(2);
      });
      expect(reloads).toBe(0);
      expect(routeTitle(root)).toBe('战绩册加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('does not let a late records import overwrite a newer route', async () => {
    let release!: () => void;
    recordsModuleGate.resolved = 0;
    recordsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./records-page', async (importOriginal) => {
      await recordsModuleGate.pending;
      const actual = await importOriginal();
      recordsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/records');

      window.history.replaceState({}, '', '#/');
      window.dispatchEvent(new Event('hashchange'));
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      // Wait for the gated module to actually load instead of a fixed delay:
      // the token guard is only exercised once the import has resolved. The
      // zero-delay macrotask then lets the aborted first render continue.
      await vi.waitFor(
        () => {
          expect(recordsModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('街机厅开场');
      expect(root.querySelector('#view [data-testid="records-page"]')).toBeNull();
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      recordsModuleGate.pending = null;
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });

  it('does not paint a pending records page after the app stops', async () => {
    let release!: () => void;
    recordsModuleGate.resolved = 0;
    recordsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./records-page', async (importOriginal) => {
      await recordsModuleGate.pending;
      const actual = await importOriginal();
      recordsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root, app } = await startAt('#/records');
      app.stop();
      release();
      await vi.waitFor(
        () => {
          expect(recordsModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.querySelector('#view [data-testid="records-page"]')).toBeNull();
      expect(root.querySelector('#view .route-loading')).not.toBeNull();
    } finally {
      recordsModuleGate.pending = null;
      vi.doUnmock('./records-page');
      vi.resetModules();
    }
  });
});

describe('App records import settings sync', () => {
  const SOUND_KEY = 'playground:v1:settings.sound';
  const VOLUME_KEY = 'playground:v1:settings.volume';
  const TEXT_SCALE_KEY = 'playground:v1:settings.textScale';
  const IMPORT_FORMAT = 'playground-arcade-save';

  function saveFileText(keys: Readonly<Record<string, string>>): string {
    return JSON.stringify({
      format: IMPORT_FORMAT,
      version: 1,
      app: 'playground-arcade',
      exportedAt: 1_700_000_000_000,
      keys,
    });
  }

  function storageSnapshot(): Array<readonly [string, string | null]> {
    return Array.from({ length: window.localStorage.length }, (_, index) => {
      const key = window.localStorage.key(index) ?? '';
      return [key, window.localStorage.getItem(key)] as const;
    }).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  }

  function selectImportFile(root: HTMLElement, text: string): void {
    const input = root.querySelector<HTMLInputElement>(
      '#view [data-testid="save-import-input"]',
    );
    if (input === null) {
      throw new Error('missing save-import-input');
    }
    const file = {
      size: new TextEncoder().encode(text).length,
      text: () => Promise.resolve(text),
    };
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function waitForImportDialog(): Promise<HTMLElement> {
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="save-import-overlay"]'),
      ).not.toBeNull();
    });
    const overlay = document.querySelector<HTMLElement>(
      '[data-testid="save-import-overlay"]',
    );
    if (overlay === null) {
      throw new Error('missing save-import-overlay');
    }
    return overlay;
  }

  async function confirmImport(
    root: HTMLElement,
    keyCount: number,
  ): Promise<void> {
    const overlay = await waitForImportDialog();
    overlay
      .querySelector<HTMLButtonElement>('[data-testid="save-import-confirm"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="save-import-status"]')
          ?.textContent,
      ).toBe(`已导入 ${keyCount} 个键`);
    });
  }

  function soundToggle(root: HTMLElement): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      '[data-testid="sound-toggle"]',
    );
    if (button === null) {
      throw new Error('missing sound-toggle');
    }
    return button;
  }

  it('syncs root data-motion, header sound state and audio bus immediately after a successful import', async () => {
    stubMotionMedia(false);
    window.localStorage.setItem(SOUND_KEY, 'on');
    window.localStorage.setItem(VOLUME_KEY, '80');
    window.localStorage.setItem(MOTION_SETTING_KEY, 'system');
    window.localStorage.setItem(TEXT_SCALE_KEY, 'large');
    const { root, calls, app } = await startWithFakeGame('#/games/snake');
    const audio = calls[0]?.services.audio;
    expect(audio).toBeDefined();
    navigate('#/records');
    await waitForRecordsTitle(root);
    const refresh = vi.spyOn(app.settings, 'refresh');

    expect(document.documentElement.dataset.motion).toBe('system');
    expect(document.documentElement.dataset.textScale).toBe('large');
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('true');
    expect(soundToggle(root).getAttribute('aria-label')).toBe('关闭音效');
    expect(soundToggle(root).title).toBe('关闭音效');
    expect(audio?.enabled).toBe(true);
    expect(audio?.volume).toBe(80);

    selectImportFile(
      root,
      saveFileText({
        [SOUND_KEY]: 'off',
        [VOLUME_KEY]: '37',
        [MOTION_SETTING_KEY]: 'reduce',
        [TEXT_SCALE_KEY]: 'xlarge',
      }),
    );
    await confirmImport(root, 4);

    // No reload or route change: the shell re-read the effective settings.
    expect(document.documentElement.dataset.motion).toBe('reduce');
    expect(document.documentElement.dataset.textScale).toBe('xlarge');
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('false');
    expect(soundToggle(root).getAttribute('aria-label')).toBe('开启音效');
    expect(soundToggle(root).title).toBe('开启音效');
    expect(audio?.enabled).toBe(false);
    expect(audio?.volume).toBe(37);
    // The import's exact namespace survives the sync: no extra settings key is
    // written back by the shell.
    expect(storageSnapshot()).toEqual([
      [MOTION_SETTING_KEY, 'reduce'],
      [SOUND_KEY, 'off'],
      [TEXT_SCALE_KEY, 'xlarge'],
      [VOLUME_KEY, '37'],
    ]);

    // A second import omitting the settings keys resolves to shared defaults,
    // and syncing those defaults must not add keys the file did not contain.
    selectImportFile(root, saveFileText({ [VOLUME_KEY]: '55' }));
    await confirmImport(root, 1);

    expect(document.documentElement.dataset.motion).toBe('system');
    expect(document.documentElement.dataset.textScale).toBe('normal');
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('true');
    expect(soundToggle(root).getAttribute('aria-label')).toBe('关闭音效');
    expect(audio?.enabled).toBe(true);
    expect(audio?.volume).toBe(55);
    expect(storageSnapshot()).toEqual([[VOLUME_KEY, '55']]);

    // Turning sound off again and then importing an invalid stored sound value
    // applies the effective default (on) while preserving the raw imported
    // bytes instead of normalizing them in storage.
    selectImportFile(root, saveFileText({ [SOUND_KEY]: 'off' }));
    await confirmImport(root, 1);
    expect(audio?.enabled).toBe(false);
    selectImportFile(
      root,
      saveFileText({
        [SOUND_KEY]: 'maybe',
        [VOLUME_KEY]: '40',
        [TEXT_SCALE_KEY]: 'huge',
      }),
    );
    await confirmImport(root, 3);

    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('true');
    expect(audio?.enabled).toBe(true);
    expect(audio?.volume).toBe(40);
    expect(document.documentElement.dataset.textScale).toBe('normal');
    expect(storageSnapshot()).toEqual([
      [SOUND_KEY, 'maybe'],
      [TEXT_SCALE_KEY, 'huge'],
      [VOLUME_KEY, '40'],
    ]);
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('keeps imported keys byte-for-byte when sound reads fail before refresh for omitted or invalid sound', async () => {
    stubMotionMedia(false);
    window.localStorage.setItem(SOUND_KEY, 'off');
    window.localStorage.setItem(VOLUME_KEY, '20');
    window.localStorage.setItem(MOTION_SETTING_KEY, 'reduce');
    const { root, calls, app } = await startWithFakeGame('#/games/snake');
    const audio = calls[0]?.services.audio;
    expect(audio).toBeDefined();
    navigate('#/records');
    await waitForRecordsTitle(root);
    const refresh = vi.spyOn(app.settings, 'refresh');

    const originalSetItem = Storage.prototype.setItem;
    const originalGetItem = Storage.prototype.getItem;
    let armSoundReadFailure = false;
    let failedSoundReads = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      originalSetItem.call(this, key, value);
      // The import writes settings keys in dictionary order, so volume is
      // written last and arms the first sound read during the refresh.
      if (key === VOLUME_KEY) {
        armSoundReadFailure = true;
      }
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (armSoundReadFailure && key === SOUND_KEY) {
        armSoundReadFailure = false;
        failedSoundReads += 1;
        throw new Error('transient read failure');
      }
      return originalGetItem.call(this, key);
    });

    expect(audio?.enabled).toBe(false);
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('false');

    // Omitted settings.sound: the refresh read fails before observing the key,
    // so the effective default (on) updates the shell without a storage write.
    selectImportFile(root, saveFileText({ [VOLUME_KEY]: '55' }));
    await confirmImport(root, 1);

    expect(failedSoundReads).toBe(1);
    expect(document.documentElement.dataset.motion).toBe('system');
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('true');
    expect(soundToggle(root).getAttribute('aria-label')).toBe('关闭音效');
    expect(audio?.enabled).toBe(true);
    expect(audio?.volume).toBe(55);
    expect(storageSnapshot()).toEqual([[VOLUME_KEY, '55']]);

    // The real header toggle still persists the canonical value before the
    // next import writes an invalid raw value and the refresh read fails.
    soundToggle(root).click();
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem(SOUND_KEY)).toBe('off');
    expect(audio?.enabled).toBe(false);

    selectImportFile(
      root,
      saveFileText({ [SOUND_KEY]: 'maybe', [VOLUME_KEY]: '45' }),
    );
    await confirmImport(root, 2);

    expect(failedSoundReads).toBe(2);
    expect(document.documentElement.dataset.motion).toBe('system');
    expect(soundToggle(root).getAttribute('aria-pressed')).toBe('true');
    expect(soundToggle(root).getAttribute('aria-label')).toBe('关闭音效');
    expect(audio?.enabled).toBe(true);
    expect(audio?.volume).toBe(45);
    expect(storageSnapshot()).toEqual([
      [SOUND_KEY, 'maybe'],
      [VOLUME_KEY, '45'],
    ]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('keeps storage, header toggle, data-motion and audio state unchanged when an import cancels, rejects or fails to write', async () => {
    stubMotionMedia(false);
    window.localStorage.setItem(SOUND_KEY, 'off');
    window.localStorage.setItem(VOLUME_KEY, '20');
    window.localStorage.setItem(MOTION_SETTING_KEY, 'reduce');
    const { root, calls, app } = await startWithFakeGame('#/games/snake');
    const audio = calls[0]?.services.audio;
    expect(audio).toBeDefined();
    navigate('#/records');
    await waitForRecordsTitle(root);
    const refresh = vi.spyOn(app.settings, 'refresh');

    const before = storageSnapshot();
    const expectUnchanged = (): void => {
      expect(refresh).not.toHaveBeenCalled();
      expect(storageSnapshot()).toEqual(before);
      expect(document.documentElement.dataset.motion).toBe('reduce');
      expect(soundToggle(root).getAttribute('aria-pressed')).toBe('false');
      expect(soundToggle(root).getAttribute('aria-label')).toBe('开启音效');
      expect(soundToggle(root).title).toBe('开启音效');
      expect(audio?.enabled).toBe(false);
      expect(audio?.volume).toBe(20);
    };

    // Cancel: no refresh and no storage write.
    selectImportFile(
      root,
      saveFileText({
        [SOUND_KEY]: 'on',
        [VOLUME_KEY]: '99',
        [MOTION_SETTING_KEY]: 'system',
      }),
    );
    const dialog = await waitForImportDialog();
    dialog
      .querySelector<HTMLButtonElement>('[data-testid="save-import-cancel"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="save-import-status"]')
          ?.textContent,
      ).toBe('已取消导入，本机数据未改变。');
    });
    expectUnchanged();

    // Corrupt JSON.
    selectImportFile(root, '{"format":');
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="save-import-alert"]')
          ?.textContent,
      ).toContain('不是有效的 JSON');
    });
    expectUnchanged();

    // Structurally valid but an out-of-namespace key rejects the whole file.
    selectImportFile(
      root,
      saveFileText({ [SOUND_KEY]: 'on', 'other:key': 'value' }),
    );
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="save-import-alert"]')
          ?.textContent,
      ).toContain('本应用之外的键');
    });
    expectUnchanged();

    // Write failure: fail the imported sound write once, then let the shared
    // save-file rollback restore the previous namespace.
    const originalSetItem = Storage.prototype.setItem;
    let failedOnce = false;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (!failedOnce && key === SOUND_KEY && value === 'on') {
        failedOnce = true;
        throw new Error('quota exceeded');
      }
      originalSetItem.call(this, key, value);
    });
    selectImportFile(root, saveFileText({ [SOUND_KEY]: 'on' }));
    const failedDialog = await waitForImportDialog();
    failedDialog
      .querySelector<HTMLButtonElement>('[data-testid="save-import-confirm"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="save-import-alert"]')
          ?.textContent,
      ).toBe('浏览器本地存储不可用，无法导入存档。');
    });
    expect(failedOnce).toBe(true);
    expectUnchanged();
  });
});

describe('App ghosts route', () => {
  it('lazily dispatches #/ghosts and paints the saved ghosts newest first', async () => {
    seedGhostLedger();
    const { root } = await startAt('#/ghosts');
    await waitForGhostsTitle(root);

    expect(root.dataset.route).toBe('ghosts');
    expect(document.title).toBe('幽灵墙 · Playground Arcade');
    expect(root.querySelector('#view')?.className).toBe('view view--ghosts');
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(root.querySelector('#view h1')?.textContent).toBe('幽灵墙');
    expect(root.querySelector('#view .route-loading')).toBeNull();
    expect(root.querySelector('#view .game-mount')).toBeNull();
    expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);

    const rows = [
      ...root.querySelectorAll<HTMLElement>(
        '#view [data-testid="ghosts-entry"]',
      ),
    ];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute('data-at')).toBe('2000');
    expect(rows[0]?.getAttribute('data-result')).toBe('won');
    expect(rows[0]?.getAttribute('href')).toBe(
      ghostHref(encodeGhostLink(GHOST_RUN)),
    );
    expect(rows[1]?.getAttribute('data-at')).toBe('1000');
    expect(rows[1]?.getAttribute('data-result')).toBe('lost');
    expect(rows[1]?.getAttribute('href')).toBe(
      ghostHref(encodeGhostLink(OLDER_GHOST_RUN)),
    );

    // The in-page two-step clear is wired through the shell and touches only
    // the ledger key while the page keeps its title and h1.
    root
      .querySelector<HTMLButtonElement>('#view [data-testid="ghosts-clear"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="ghosts-clear-confirm"]'),
      ).not.toBeNull();
    });
    root
      .querySelector<HTMLButtonElement>(
        '#view [data-testid="ghosts-clear-confirm-yes"]',
      )
      ?.click();
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="ghosts-empty"]'),
      ).not.toBeNull();
    });
    expect(window.localStorage.getItem(GHOST_LEDGER_KEY)).toBeNull();
    expect(
      root.querySelector('#view [data-testid="ghosts-status"]')?.textContent,
    ).toContain('已清空 2 条幽灵');
    expect(document.title).toBe('幽灵墙 · Playground Arcade');
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
  });

  it('renders the empty state and links back to the game and the hub', async () => {
    const { root } = await startAt('#/ghosts');
    await waitForGhostsTitle(root);

    expect(root.dataset.route).toBe('ghosts');
    expect(document.title).toBe('幽灵墙 · Playground Arcade');
    expect(
      root.querySelector('#view [data-testid="ghosts-empty"]'),
    ).not.toBeNull();
    expect(
      root.querySelector('#view [data-testid="ghosts-start"]')?.getAttribute('href'),
    ).toBe('#/games/zhen-sha');
    expect(
      root.querySelector('#view [data-testid="ghosts-home"]')?.getAttribute('href'),
    ).toBe('#/');
    expect(root.querySelector('#view [data-testid="ghosts-clear"]')).toBeNull();
  });

  it('keeps ghosts lookalikes on the not-found page', async () => {
    const { root } = await startAt('#/ghost');

    expect(root.dataset.route).toBe('unknown');
    expect(routeTitle(root)).toBe('没有找到这个页面');
    expect(document.title).toBe('没有找到这个页面 · Playground Arcade');
    expect(root.querySelector('#view [data-testid="ghosts-page"]')).toBeNull();
  });

  it('passes a fresh abort signal to the ghost wall and aborts it on every route leave', async () => {
    seedGhostLedger();
    const signals: AbortSignal[] = [];
    await mockGhostsPageSignals(signals);

    try {
      const { root } = await startAt('#/ghosts');
      await waitForGhostsTitle(root);
      expect(signals).toHaveLength(1);
      const first = signals[0];
      expect(first).toBeDefined();
      if (first === undefined) return;
      expect(first.aborted).toBe(false);
      const firstAborts = vi.fn();
      first.addEventListener('abort', firstAborts);

      // A hashchange away tears the page down: one abort, not one per leave.
      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });
      expect(first.aborted).toBe(true);
      expect(firstAborts).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('beforeunload'));
      expect(firstAborts).toHaveBeenCalledTimes(1);

      // Re-entering creates a fresh controller instead of reusing the dead one.
      navigate('#/ghosts');
      await vi.waitFor(
        () => {
          expect(signals).toHaveLength(2);
        },
        { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
      );
      const second = signals[1];
      expect(second).toBeDefined();
      if (second === undefined) return;
      expect(second).not.toBe(first);
      expect(second.aborted).toBe(false);

      // Rendering the same route again aborts the current signal too.
      navigate('#/ghosts');
      await vi.waitFor(
        () => {
          expect(signals).toHaveLength(3);
        },
        { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
      );
      expect(second.aborted).toBe(true);
      expect(signals[2]?.aborted).toBe(false);
    } finally {
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });

  it('aborts the ghost wall signal on stop', async () => {
    seedGhostLedger();
    const signals: AbortSignal[] = [];
    await mockGhostsPageSignals(signals);

    try {
      const { root, app } = await startAt('#/ghosts');
      await waitForGhostsTitle(root);
      const signal = signals[0];
      expect(signal).toBeDefined();
      if (signal === undefined) return;
      const aborts = vi.fn();
      signal.addEventListener('abort', aborts);

      app.stop();
      expect(signal.aborted).toBe(true);
      expect(aborts).toHaveBeenCalledTimes(1);

      // stop() cleared the controller, so a late unload must not abort twice.
      window.dispatchEvent(new Event('beforeunload'));
      expect(aborts).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });

  it('removes the ghost wall document keydown listener and aria-live on route leave', async () => {
    seedGhostLedger();
    const addListener = vi.spyOn(document, 'addEventListener');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const { root } = await startAt('#/ghosts');
    await waitForGhostsTitle(root);

    const keydownCall = addListener.mock.calls.find(
      ([type]) => type === 'keydown',
    );
    expect(keydownCall).toBeDefined();
    const keydownHandler = keydownCall?.[1];
    expect(keydownHandler).toBeTypeOf('function');

    const status = root.querySelector<HTMLElement>(
      '#view [data-testid="ghosts-status"]',
    );
    expect(status?.getAttribute('aria-live')).toBe('polite');

    // Escape closes the in-page clear confirmation while the route is mounted.
    root
      .querySelector<HTMLButtonElement>('#view [data-testid="ghosts-clear"]')
      ?.click();
    expect(
      root.querySelector('#view [data-testid="ghosts-clear-confirm"]'),
    ).not.toBeNull();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(
      root.querySelector('#view [data-testid="ghosts-clear-confirm"]'),
    ).toBeNull();

    // Leaving the route aborts the page signal and runs its cleanup.
    navigate('#/');
    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('home');
    });
    expect(removeListener).toHaveBeenCalledWith('keydown', keydownHandler);
    expect(status?.hasAttribute('aria-live')).toBe(false);
    expect(status?.hasAttribute('role')).toBe(false);
    expect(status?.isConnected).toBe(false);
  });

  it('shows a Chinese status placeholder while the ghosts chunk loads', async () => {
    let release!: () => void;
    ghostsModuleGate.resolved = 0;
    ghostsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./ghosts-page', async (importOriginal) => {
      await ghostsModuleGate.pending;
      const actual = await importOriginal();
      ghostsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/ghosts');
      const view = root.querySelector<HTMLElement>('#view');
      const loading = root.querySelector<HTMLElement>('#view .route-loading');

      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载幽灵墙');
      expect(root.dataset.route).toBe('ghosts');
      expect(view?.className).toBe('view view--ghosts');
      expect(view?.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('#view [data-testid="ghosts-page"]')).toBeNull();

      release();
      await waitForGhostsTitle(root);
      expect(root.querySelector('#view .route-loading')).toBeNull();
      expect(view?.hasAttribute('aria-busy')).toBe(false);
      expect(
        root.querySelector('#view [data-testid="ghosts-page"]'),
      ).not.toBeNull();
    } finally {
      ghostsModuleGate.pending = null;
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });

  it('aborts and clears the ghosts controller on a chunk-load failure', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tracker = trackAbortControllers();
    vi.resetModules();
    vi.doMock('./ghosts-page', () => {
      throw new Error('ghosts page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/ghosts', { reload: () => {} });
      await waitForGhostsTitle(root, '幽灵墙加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the ghosts page',
        expect.any(Error),
      );
      expect(tracker.controllers).toHaveLength(1);
      expect(tracker.controllers[0]?.signal.aborted).toBe(true);
      expect(tracker.abortCounts).toEqual([1]);

      // A failed load must not leave a stale controller behind: leaving the
      // route has nothing left to abort.
      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });
      expect(tracker.abortCounts).toEqual([1]);
    } finally {
      tracker.restore();
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });

  it('aborts and replaces the ghosts controller on a render failure', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tracker = trackAbortControllers();
    const signals: AbortSignal[] = [];
    let attempts = 0;
    vi.resetModules();
    vi.doMock('./ghosts-page', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./ghosts-page')>();
      return {
        ...actual,
        renderGhostsPage: (options?: GhostsPageOptions) => {
          attempts += 1;
          if (options?.signal !== undefined) {
            signals.push(options.signal);
          }
          if (attempts === 1) {
            throw new Error('ghosts render failed');
          }
          return actual.renderGhostsPage(options);
        },
      };
    });

    try {
      const { root } = await startAt('#/ghosts');
      await waitForGhostsTitle(root, '幽灵墙加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the ghosts page',
        expect.any(Error),
      );
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
      expect(tracker.controllers).toHaveLength(1);
      expect(tracker.abortCounts).toEqual([1]);

      // The in-place retry must use a fresh signal, never the aborted one.
      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      await waitForGhostsTitle(root);
      expect(attempts).toBe(2);
      expect(signals).toHaveLength(2);
      expect(signals[1]).not.toBe(signals[0]);
      expect(signals[1]?.aborted).toBe(false);
      expect(tracker.controllers).toHaveLength(2);
      expect(tracker.abortCounts).toEqual([1, 0]);

      // The live second controller is the one torn down when the route leaves.
      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });
      expect(signals[1]?.aborted).toBe(true);
      expect(tracker.abortCounts).toEqual([1, 1]);
    } finally {
      tracker.restore();
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });

  it('reloads the page on a ghosts chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./ghosts-page', () => {
      throw new Error('ghosts page chunk failed to load');
    });

    try {
      const { root } = await startAt('#/ghosts', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForGhostsTitle(root, '幽灵墙加载失败');

      expect(root.dataset.route).toBe('ghosts');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the ghosts page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A failed dynamic import stays cached, so retrying in place cannot
      // recover: the action must reload the document instead.
      expect(reloads).toBe(1);
      expect(routeTitle(root)).toBe('幽灵墙加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }

    // Simulate the reloaded document: the same deep link now loads the chunk.
    const recovered = await startAt('#/ghosts');
    await waitForGhostsTitle(recovered.root);
    expect(recovered.root.dataset.route).toBe('ghosts');
    expect(
      recovered.root.querySelector('#view [data-testid="ghosts-page"]'),
    ).not.toBeNull();
  });

  it('keeps an in-place retry for a ghosts render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./ghosts-page', () => ({
      renderGhostsPage: () => {
        attempts += 1;
        throw new Error('ghosts render failed');
      },
    }));

    try {
      const { root } = await startAt('#/ghosts', {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForGhostsTitle(root, '幽灵墙加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the ghosts page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A render bug is not a cached chunk failure: retry must re-render in
      // place, so a deterministic exception cannot turn into a reload loop.
      await vi.waitFor(() => {
        expect(attempts).toBe(2);
      });
      expect(reloads).toBe(0);
      expect(routeTitle(root)).toBe('幽灵墙加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });

  it('does not let a late ghosts import overwrite a newer route', async () => {
    let release!: () => void;
    ghostsModuleGate.resolved = 0;
    ghostsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./ghosts-page', async (importOriginal) => {
      await ghostsModuleGate.pending;
      const actual = await importOriginal();
      ghostsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt('#/ghosts');

      navigate('#/');
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      // Wait for the gated module to actually load instead of a fixed delay:
      // the token guard is only exercised once the import has resolved. The
      // zero-delay macrotask then lets the aborted first render continue.
      await vi.waitFor(
        () => {
          expect(ghostsModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('街机厅开场');
      expect(
        root.querySelector('#view [data-testid="ghosts-page"]'),
      ).toBeNull();
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      ghostsModuleGate.pending = null;
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });

  it('does not paint a pending ghosts page after the app stops', async () => {
    let release!: () => void;
    ghostsModuleGate.resolved = 0;
    ghostsModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./ghosts-page', async (importOriginal) => {
      await ghostsModuleGate.pending;
      const actual = await importOriginal();
      ghostsModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root, app } = await startAt('#/ghosts');
      app.stop();
      release();
      await vi.waitFor(
        () => {
          expect(ghostsModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(
        root.querySelector('#view [data-testid="ghosts-page"]'),
      ).toBeNull();
      expect(root.querySelector('#view .route-loading')).not.toBeNull();
    } finally {
      ghostsModuleGate.pending = null;
      vi.doUnmock('./ghosts-page');
      vi.resetModules();
    }
  });
});

describe('App report route', () => {
  it('dispatches a valid report deep link without mounting a game', async () => {
    // jsdom implements Storage through a Proxy, so a spy on the instance never
    // sees `window.localStorage.getItem(...)`; spy on the shared prototype
    // instead or the read-only probe below is vacuously true.
    const readItem = vi.spyOn(Storage.prototype, 'getItem');
    const writeItem = vi.spyOn(Storage.prototype, 'setItem');

    const { root } = await startAt(REPORT_HASH);
    await waitForReportTitle(root, '贪食蛇');

    expect(root.dataset.route).toBe('report');
    expect(document.title).toBe('贪食蛇 战报 · Playground Arcade');
    // A report link must render the report page, not a game mount.
    expect(root.querySelector('#view .game-mount')).toBeNull();
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(root.querySelectorAll('#view canvas')).toHaveLength(1);

    expect(
      root
        .querySelector('[data-testid="report-play-again"]')
        ?.getAttribute('href'),
    ).toBe('#/games/snake');
    expect(
      root.querySelector('[data-testid="report-home"]')?.getAttribute('href'),
    ).toBe('#/');

    // The page reads only the URL: no high-score or last-played key is read
    // and nothing is written (the shell itself only reads settings.sound).
    const readKeys = readItem.mock.calls.map(([key]) => String(key));
    // The shell always reads its sound setting while mounting, which proves
    // this spy observes the App's real storage reads instead of a no-op.
    expect(readKeys).toContain('playground:v1:settings.sound');
    expect(readKeys.some((key) => /lastPlayed|score/i.test(key))).toBe(false);
    const writtenKeys = writeItem.mock.calls.map(([key]) => String(key));
    expect(writtenKeys.some((key) => /lastPlayed|score/i.test(key))).toBe(false);
  });

  it('proves the storage probe observes a real read', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');

    window.localStorage.getItem('playground:v1:snake.highscore');

    expect(getItem).toHaveBeenCalledWith('playground:v1:snake.highscore');
  });

  it('dispatches the bare #/report path to the report error state', async () => {
    const { root } = await startAt('#/report');
    await waitForReportTitle(root, '战报链接不可用');

    expect(root.dataset.route).toBe('report');
    expect(root.querySelector('#view canvas')).toBeNull();
  });

  it('leaves a lookalike path to the generic not-found page', async () => {
    const { root } = await startAt('#/reports/snake/abc');

    expect(root.dataset.route).toBe('unknown');
    expect(routeTitle(root)).toBe('没有找到这个页面');
  });

  it.each([
    [
      'without the leading slash',
      `#report/snake/${encodeReportLink(REPORT_CARD)}`,
      '贪食蛇',
    ],
    ['with a query-only bare path', '#/report?from=share', '战报链接不可用'],
    [
      'with a trailing slash before the query',
      '#/report/?from=share',
      '战报链接不可用',
    ],
    [
      'with a duplicated leading slash',
      `#//report/snake/${encodeReportLink(REPORT_CARD)}`,
      '贪食蛇',
    ],
    [
      'with a trailing slash after the code',
      `#/report/snake/${encodeReportLink(REPORT_CARD)}/`,
      '贪食蛇',
    ],
    ['for a reporting lookalike', '#/reporting', '没有找到这个页面'],
  ])('dispatches a report hash %s', async (_name, hash, title) => {
    const { root } = await startAt(hash);
    await waitForReportTitle(root, title);

    expect(root.dataset.route).toBe(
      title === '没有找到这个页面' ? 'unknown' : 'report',
    );
  });

  it('shows a Chinese status placeholder while the report chunk loads', async () => {
    let release!: () => void;
    reportModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./report-page', async (importOriginal) => {
      await reportModuleGate.pending;
      return importOriginal();
    });

    try {
      const { root } = await startAt(REPORT_HASH);
      const loading = root.querySelector<HTMLElement>('#view .route-loading');

      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载战报');
      expect(root.dataset.route).toBe('report');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('#view canvas')).toBeNull();

      release();
      await waitForReportTitle(root, '贪食蛇');
      expect(root.querySelector('#view .route-loading')).toBeNull();
      expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
    } finally {
      reportModuleGate.pending = null;
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('clears the previous game DOM and handle before the report chunk arrives', async () => {
    const { root } = await startAt('#/games/minesweeper');
    const debugWindow = window as unknown as {
      __playground?: { gameId?: string };
    };
    await vi.waitFor(
      () => {
        expect(root.querySelector('[data-testid="minesweeper-game"]')).not.toBeNull();
        expect(debugWindow.__playground?.gameId).toBe('minesweeper');
      },
      { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
    );
    expect(root.dataset.route).toBe('game');

    let release!: () => void;
    reportModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./report-page', async (importOriginal) => {
      await reportModuleGate.pending;
      return importOriginal();
    });

    try {
      window.history.replaceState({}, '', REPORT_HASH);
      window.dispatchEvent(new Event('hashchange'));

      await vi.waitFor(() => {
        expect(root.querySelector('#view .route-loading')).not.toBeNull();
      });
      // Switching from a mounted game must clear the old game DOM while the
      // lazy report chunk is still pending.
      expect(
        root.querySelectorAll('[data-testid="minesweeper-game"]'),
      ).toHaveLength(0);
      // destroyCurrentGame() must also tear down the mounted game, not only
      // clear the view: destroying the handle removes the debug seam.
      expect(debugWindow.__playground).toBeUndefined();
      expect(routeTitle(root)).toBeNull();
      expect(root.dataset.route).toBe('report');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');

      release();
      await waitForReportTitle(root, '贪食蛇');
      expect(root.querySelector('[data-testid="minesweeper-game"]')).toBeNull();
      expect(root.dataset.route).toBe('report');
    } finally {
      reportModuleGate.pending = null;
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('shows the text summary instead of a network error when the canvas cannot paint', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => null,
    });

    const { root } = await startAt(REPORT_HASH);
    await waitForReportTitle(root, '贪食蛇');
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="report-text-summary"]'),
      ).not.toBeNull();
    });

    const summary = root.querySelector('#view [data-testid="report-text-summary"]');
    expect(summary?.textContent).toContain('主数字 120');
    expect(summary?.textContent).toContain('附加数字 4、132');
    expect(summary?.textContent).toContain('时间 2026-12-03 21:25');
    expect(root.dataset.route).toBe('report');
    expect(root.querySelector('#view .route-error')).toBeNull();
    expect(root.querySelector('#view')?.textContent).not.toContain(
      '请检查网络后重试',
    );
    expect(consoleWarn).toHaveBeenCalled();
  });

  it('reloads the page on chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./report-page', () => {
      throw new Error('report page chunk failed to load');
    });

    try {
      const { root } = await startAt(REPORT_HASH, {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForReportTitle(root, '战报页面加载失败');

      expect(root.dataset.route).toBe('report');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the report page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A failed dynamic import stays cached, so retrying in place cannot
      // recover: the action must reload the document instead.
      expect(reloads).toBe(1);
      expect(routeTitle(root)).toBe('战报页面加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./report-page');
      vi.resetModules();
    }

    // Simulate the reloaded document: the same deep link now loads the chunk.
    const recovered = await startAt(REPORT_HASH);
    await waitForReportTitle(recovered.root, '贪食蛇');
    expect(recovered.root.dataset.route).toBe('report');
    expect(recovered.root.querySelector('#view canvas')).not.toBeNull();
  });

  it('keeps an in-place retry for a render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./report-page', () => ({
      renderReportPage: () => {
        attempts += 1;
        throw new Error('report render failed');
      },
    }));

    try {
      const { root } = await startAt(REPORT_HASH, {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForReportTitle(root, '战报页面加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the report page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A render bug is not a cached chunk failure: retry must re-render in
      // place, so a deterministic exception cannot turn into a reload loop.
      await vi.waitFor(() => {
        expect(attempts).toBe(2);
      });
      expect(reloads).toBe(0);
      expect(routeTitle(root)).toBe('战报页面加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('does not let a late report import overwrite a newer route', async () => {
    let release!: () => void;
    reportModuleGate.resolved = 0;
    reportModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./report-page', async (importOriginal) => {
      await reportModuleGate.pending;
      const actual = await importOriginal();
      reportModuleGate.resolved += 1;
      return actual;
    });

    try {
      const { root } = await startAt(REPORT_HASH);

      window.history.replaceState({}, '', '#/');
      window.dispatchEvent(new Event('hashchange'));
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      // Wait for the gated module to actually load instead of a fixed delay:
      // the token guard is only exercised once the import has resolved. The
      // zero-delay macrotask then lets the aborted first render continue.
      await vi.waitFor(
        () => {
          expect(reportModuleGate.resolved).toBe(1);
        },
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('街机厅开场');
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      reportModuleGate.pending = null;
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('routes malformed #/report/ paths to the Chinese report error state', async () => {
    const { root } = await startAt('#/report/');
    await waitForReportTitle(root, '战报链接不可用');

    expect(root.dataset.route).toBe('report');
    expect(document.title).toBe('战报链接不可用 · Playground Arcade');
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(root.querySelector('#view canvas')).toBeNull();
    expect(root.querySelector('#view .game-mount')).toBeNull();
    expect(root.querySelector('#view .route-error')).toBeNull();
    expect(canvas.calls).toEqual([]);
  });

  it('keeps a decoded-but-mismatched game off the page', async () => {
    const tetris = encodeReportLink({ ...REPORT_CARD, gameId: 'tetris' });
    const { root } = await startAt(`#/report/snake/${tetris}`);
    await waitForReportTitle(root, '战报链接不可用');

    expect(root.dataset.route).toBe('report');
    expect(root.querySelector('#view canvas')).toBeNull();
    expect(root.querySelector('#view')?.textContent).toContain(
      '战报链接与页面中的游戏不一致',
    );
  });
});

describe('App shared gamepad service', () => {
  it('creates one GamepadService and passes the same instance to every game mount', async () => {
    const constructions: GamepadRuntime[] = [];
    vi.doMock('../core/gamepad', () => {
      class CountingGamepadService {
        constructor() {
          constructions.push(this);
        }

        subscribe(): () => void {
          return () => undefined;
        }

        isPressed(): boolean {
          return false;
        }

        pressedActions(): readonly never[] {
          return Object.freeze([]);
        }

        connectedIndices(): readonly number[] {
          return Object.freeze([]);
        }

        destroy(): void {}
      }

      return { GamepadService: CountingGamepadService };
    });

    try {
      const { calls, app } = await startWithFakeGame(
        '#/games/snake',
        'snake',
        ['tetris'],
      );

      // Constructing the app creates the shared runtime exactly once, and the
      // first mounted game receives it through GameServices.
      expect(constructions).toHaveLength(1);
      const shared = calls[0]?.services.gamepad;
      expect(shared).toBeDefined();
      expect(shared).toBe(constructions[0]);

      // A later route change hands out that same instance, not a fresh one.
      navigate('#/games/tetris');
      await vi.waitFor(
        () => {
          expect(calls).toHaveLength(2);
        },
        { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
      );

      expect(calls[1]?.services.gamepad).toBe(shared);
      expect(constructions).toHaveLength(1);

      // Stopping the app destroys the instance it owns.
      const destroy = vi.spyOn(constructions[0]!, 'destroy');
      app.stop();
      expect(destroy).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock('../core/gamepad');
      vi.resetModules();
    }
  });

  it('destroys the shared service on App.stop and stops polling, events and listeners', async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 1;
    const requestFrame = vi.fn((callback: FrameRequestCallback): number => {
      const handle = nextFrame;
      nextFrame += 1;
      frames.set(handle, callback);
      return handle;
    });
    const cancelFrame = vi.fn((handle: number): void => {
      frames.delete(handle);
    });
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);

    const pad = {
      index: 0,
      connected: true,
      buttons: Array.from({ length: 16 }, (_, index) => ({
        pressed: index === 0,
      })),
      axes: [0, 0],
    };
    const getGamepads = vi.fn(() => [pad]);
    const originalGetGamepads = Object.getOwnPropertyDescriptor(
      navigator,
      'getGamepads',
    );
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: getGamepads,
    });

    try {
      const { calls, app } = await startWithFakeGame('#/games/snake');
      const gamepad = calls[0]?.services.gamepad;
      expect(gamepad).toBeDefined();

      const events: GamepadEvent[] = [];
      const unsubscribe = gamepad!.subscribe((event) => events.push(event), {
        gameId: 'snake',
      });
      const eventsBeforeStop = events.length;
      expect(eventsBeforeStop).toBeGreaterThan(0);
      expect(requestFrame).toHaveBeenCalled();
      const readsBeforeStop = getGamepads.mock.calls.length;

      const destroy = vi.spyOn(gamepad!, 'destroy');
      const removeListener = vi.spyOn(window, 'removeEventListener');
      app.stop();

      expect(destroy).toHaveBeenCalledTimes(1);
      // destroy() cancelled the pending poll frame and removed the controller
      // event listeners it attached.
      expect(frames.size).toBe(0);
      expect(removeListener).toHaveBeenCalledWith(
        'gamepadconnected',
        expect.any(Function),
      );
      expect(removeListener).toHaveBeenCalledWith(
        'gamepaddisconnected',
        expect.any(Function),
      );

      // A late connection event and any stale frame must neither poll again
      // nor reach the subscriber that was registered before stop().
      const connected = new Event('gamepadconnected');
      Object.defineProperty(connected, 'gamepad', { value: pad });
      window.dispatchEvent(connected);
      for (const callback of frames.values()) {
        callback(0);
      }
      expect(getGamepads).toHaveBeenCalledTimes(readsBeforeStop);
      expect(events).toHaveLength(eventsBeforeStop);
      expect(gamepad!.connectedIndices()).toEqual([]);
      expect(gamepad!.pressedActions(0)).toEqual([]);

      unsubscribe();
      expect(events).toHaveLength(eventsBeforeStop);
    } finally {
      if (originalGetGamepads === undefined) {
        Reflect.deleteProperty(navigator, 'getGamepads');
      } else {
        Object.defineProperty(navigator, 'getGamepads', originalGetGamepads);
      }
      vi.unstubAllGlobals();
    }
  });

  it('does not read or subscribe to the gamepad service on the blank route', async () => {
    const subscribe = vi.spyOn(GamepadService.prototype, 'subscribe');
    const isPressed = vi.spyOn(GamepadService.prototype, 'isPressed');
    const pressedActions = vi.spyOn(GamepadService.prototype, 'pressedActions');
    const connectedIndices = vi.spyOn(
      GamepadService.prototype,
      'connectedIndices',
    );
    const getGamepads = vi.fn(() => []);
    const originalGetGamepads = Object.getOwnPropertyDescriptor(
      navigator,
      'getGamepads',
    );
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: getGamepads,
    });

    try {
      const { root, app } = await startAt('#/games/blank');
      await vi.waitFor(
        () => {
          expect(
            root.querySelector('[data-testid="blank-game"]'),
          ).not.toBeNull();
        },
        { timeout: ASYNC_FIRST_FRAME_TIMEOUT_MS },
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      expect(subscribe).not.toHaveBeenCalled();
      expect(isPressed).not.toHaveBeenCalled();
      expect(pressedActions).not.toHaveBeenCalled();
      expect(connectedIndices).not.toHaveBeenCalled();
      expect(getGamepads).not.toHaveBeenCalled();

      app.stop();
      expect(subscribe).not.toHaveBeenCalled();
      expect(getGamepads).not.toHaveBeenCalled();
    } finally {
      if (originalGetGamepads === undefined) {
        Reflect.deleteProperty(navigator, 'getGamepads');
      } else {
        Object.defineProperty(navigator, 'getGamepads', originalGetGamepads);
      }
    }
  });
});

/**
 * Static guard for the visible "challenge link unusable" notice.
 *
 * The notice renders a reason next to the game container, so a long unbroken
 * reason must shrink the paragraph's min-content width instead of widening the
 * 320px shell. Only values that shrink min-content count as a fix:
 * `overflow-wrap: anywhere` and `word-break: break-all`. `break-word` wraps the
 * visible text but leaves min-content intact, so it is rejected too.
 *
 * This guard lives in the app's own test file so the notice markup, the page
 * shell and its stylesheet are covered together; it checks the declarations
 * that actually win when the same property is declared twice.
 */
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const APP_CSS = readFileSync(
  join(TEST_DIR, '..', 'styles', 'app.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** Values that shrink an unbroken token's min-content width. */
const WRAPPING_DECLARATIONS: Readonly<Record<string, readonly string[]>> = {
  'overflow-wrap': ['anywhere'],
  'word-wrap': ['anywhere'],
  'word-break': ['break-all'],
};

/** The declaration bodies of every rule whose selector is exactly `selector`. */
function ruleBodies(selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g');
  return [...APP_CSS.matchAll(pattern)].map((match) => match[1] ?? '');
}

/** `{ property, value, important }` pairs of a rule body, in source order. */
function declarations(
  body: string,
): Array<{ property: string; value: string; important: boolean }> {
  return body
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const colon = entry.indexOf(':');
      if (colon === -1) {
        return { property: entry, value: '', important: false };
      }
      const rawValue = entry.slice(colon + 1).trim();
      return {
        property: entry.slice(0, colon).trim().toLowerCase(),
        value: rawValue
          .replace(/!\s*important\s*$/i, '')
          .trim()
          .toLowerCase(),
        important: /!\s*important\s*$/i.test(rawValue),
      };
    });
}

describe('App PWA update prompt wiring', () => {
  const PROD: PwaUpdatePromptEnvironment = { isProd: true, isSecureContext: true };

  interface PromptController {
    readonly controller: PwaUpdateController;
    readonly apply: ReturnType<typeof vi.fn>;
    readonly dismiss: ReturnType<typeof vi.fn>;
    readonly subscribe: ReturnType<typeof vi.fn>;
    setReady(ready: boolean): void;
    subscriberCount(): number;
  }

  function createPromptController(initialReady = false): PromptController {
    let ready = initialReady;
    const listeners = new Set<() => void>();
    const notify = (): void => {
      for (const listener of Array.from(listeners)) listener();
    };
    const apply = vi.fn(() => undefined);
    const subscribe = vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    });
    const dismiss = vi.fn(() => {
      ready = false;
      notify();
    });
    const controller: PwaUpdateController = {
      get updateReady() {
        return ready;
      },
      apply,
      dismiss,
      subscribe,
    };
    return {
      controller,
      apply,
      dismiss,
      subscribe,
      setReady(next) {
        ready = next;
        notify();
      },
      subscriberCount: () => listeners.size,
    };
  }

  function promptOf(root: HTMLElement): HTMLElement | null {
    return root.querySelector<HTMLElement>('[data-testid="pwa-update"]');
  }

  it('mounts between the header and the route view without stealing focus', async () => {
    const { root, app } = await startAt('#/');
    const settings = root.querySelector<HTMLElement>('.site-nav [data-testid="enter-settings"]');
    settings?.focus();
    const focused = document.activeElement;
    const fake = createPromptController(false);

    expect(app.attachPwaUpdatePrompt(fake.controller, PROD)).toBe(true);
    const prompt = promptOf(root);
    expect(prompt).not.toBeNull();
    expect(prompt?.previousElementSibling?.classList.contains('site-header')).toBe(true);
    expect(prompt?.nextElementSibling?.id).toBe('view');
    expect(prompt?.getAttribute('role')).toBe('region');
    expect(prompt?.hidden).toBe(true);
    expect(document.activeElement).toBe(focused);

    fake.setReady(true);
    expect(prompt?.hidden).toBe(false);
    expect(prompt?.textContent).toContain('新版本已就绪');
    expect(document.activeElement).toBe(focused);

    const applyButton = prompt?.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-apply"]',
    );
    const dismissButton = prompt?.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-dismiss"]',
    );
    expect(applyButton?.disabled).toBe(false);
    expect(dismissButton?.disabled).toBe(false);
    expect(applyButton?.tabIndex).toBe(0);
    expect(dismissButton?.tabIndex).toBe(0);

    applyButton?.click();
    expect(applyButton?.disabled).toBe(true);
    expect(fake.apply).toHaveBeenCalledTimes(1);

    dismissButton?.click();
    expect(fake.dismiss).toHaveBeenCalledTimes(1);
    expect(prompt?.hidden).toBe(true);
    expect(fake.subscriberCount()).toBe(1);

    fake.setReady(true);
    expect(prompt?.hidden).toBe(false);
  });

  it('shows immediately for a controller that already has a waiting version', async () => {
    const { root, app } = await startAt('#/');
    const fake = createPromptController(true);

    expect(app.attachPwaUpdatePrompt(fake.controller, PROD)).toBe(true);

    expect(promptOf(root)?.hidden).toBe(false);
    expect(promptOf(root)?.textContent).toContain('新版本已就绪');
  });

  it('ignores development and insecure environments and duplicate attaches', async () => {
    const { root, app } = await startAt('#/');
    const fake = createPromptController(true);

    expect(app.attachPwaUpdatePrompt(fake.controller, { isProd: false, isSecureContext: true })).toBe(
      false,
    );
    expect(
      app.attachPwaUpdatePrompt(fake.controller, { isProd: true, isSecureContext: false }),
    ).toBe(false);
    expect(promptOf(root)).toBeNull();
    expect(fake.subscribe).not.toHaveBeenCalled();

    expect(app.attachPwaUpdatePrompt(fake.controller, PROD)).toBe(true);
    expect(app.attachPwaUpdatePrompt(fake.controller, PROD)).toBe(true);
    expect(root.querySelectorAll('[data-testid="pwa-update"]')).toHaveLength(1);
    expect(fake.subscriberCount()).toBe(1);
  });

  it('removes and unsubscribes the prompt when the shell stops', async () => {
    const { root, app } = await startAt('#/');
    const fake = createPromptController(false);
    app.attachPwaUpdatePrompt(fake.controller, PROD);
    expect(fake.subscriberCount()).toBe(1);

    app.stop();
    expect(promptOf(root)).toBeNull();
    expect(fake.subscriberCount()).toBe(0);
  });

  it('declares the hidden flow banner and 44px targets in app.css', () => {
    expect(APP_CSS).toContain('.pwa-update[hidden]');
    expect(ruleBodies('.pwa-update[hidden]').join(' ')).toContain('display: none;');
    const button = ruleBodies('.pwa-update .button').join(' ');
    expect(button).toContain('min-width: 44px');
  });
});

describe('App challenge notice wrapping contract', () => {
  it('fits the invalid-challenge notice inside the narrow shell', () => {
    const bodies = ruleBodies('.challenge-notice');

    expect(
      bodies.length,
      'app.css must keep the `.challenge-notice` rule',
    ).toBeGreaterThan(0);

    // Resolve the value CSS would actually apply: a later `!important` wins,
    // and a later normal declaration cannot override an earlier `!important`.
    const finalValues = new Map<
      string,
      { value: string; important: boolean }
    >();
    for (const body of bodies) {
      for (const { property, value, important } of declarations(body)) {
        if (finalValues.get(property)?.important === true && !important) {
          continue;
        }
        finalValues.set(property, { value, important });
      }
    }
    const wrapping = [...finalValues].filter(([property, { value }]) =>
      (WRAPPING_DECLARATIONS[property] ?? []).includes(value),
    );
    expect(
      wrapping,
      '`.challenge-notice` must end up with overflow-wrap: anywhere (or word-break: break-all)',
    ).not.toHaveLength(0);

    for (const body of bodies) {
      for (const { property, value } of declarations(body)) {
        expect(
          `${property}: ${value}`,
          'a nowrap/pre line would let the reason widen the page again',
        ).not.toMatch(/^white-space:\s*(?:nowrap|pre)$/);
        // A fixed numeric width or min-width would overflow the 320px shell;
        // `min-width: 0` stays allowed as the flex-item escape hatch.
        if (property === 'width' || property === 'min-width') {
          expect(value, 'a fixed width would overflow narrow screens').not.toMatch(
            /^-?(?:\d*\.)?\d+(?:px|rem|em)$/,
          );
        }
      }
    }
  });
});

describe('App shared page helpers', () => {
  const APP_SOURCE = readFileSync(join(TEST_DIR, 'app.ts'), 'utf8');

  it('imports and calls the shared links, notice, loading, card and action helpers', () => {
    const importClause = /import\s*\{([^}]*)\}\s*from\s*'\.\/page-shared'/.exec(
      APP_SOURCE,
    );
    expect(importClause, 'app.ts must import from ./page-shared').not.toBeNull();
    const helpers = (importClause?.[1] ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

    for (const [helper, callSite] of [
      ['actionsMarkup', /\bactionsMarkup\s*\(/],
      ['buttonMarkup', /\bbuttonMarkup\s*\(/],
      ['cardMarkup', /\bcardMarkup\s*\(/],
      ['elementFromMarkup', /\belementFromMarkup\s*\(/],
      ['FRAMEWORK_DOC_URL', /\$\{FRAMEWORK_DOC_URL\}/],
      ['loadingStatusMarkup', /\bloadingStatusMarkup\s*\(/],
      ['noticeMarkup', /\bnoticeMarkup\s*\(/],
      ['REPO_URL', /\$\{REPO_URL\}/],
    ] as const) {
      expect(helpers, `app.ts must import ${helper}`).toContain(helper);
      expect(
        APP_SOURCE,
        `${helper} must be used at a call site, not only imported`,
      ).toMatch(callSite);
    }

    // Keep the generic template/format runtime out of the entry bundle; the
    // shell builds its strings with named helpers and escapeHtml instead.
    for (const helper of ['html', 'rawHtml', 'formatIsoDateTime', 'announceAlert']) {
      expect(helpers, `app.ts must not import ${helper}`).not.toContain(helper);
    }

    // The duplicated local route markup, notices and loading placeholders are
    // gone; restoring any of them would bypass the shared helpers above.
    expect(APP_SOURCE).not.toContain('https://github.com/yeahdongcn-mk2/playground');
    expect(APP_SOURCE).not.toMatch(/\bconst\s+(?:REPO_URL|FRAMEWORK_DOC_URL)\b/);
    expect(APP_SOURCE).not.toContain("notice.className = 'challenge-notice'");
    expect(APP_SOURCE).not.toContain("notice.setAttribute('role', 'status')");
    expect(APP_SOURCE).not.toContain("document.createElement('template')");
    expect(APP_SOURCE).not.toContain('function renderLoadingStatus');
    expect(APP_SOURCE).not.toContain(
      '<a class="button button--primary" href="#/">返回大厅</a>',
    );
    expect(APP_SOURCE).not.toContain(
      '<button class="button button--ghost" type="button" data-action="retry">',
    );
    expect(APP_SOURCE).not.toMatch(/function render\w*Loading\(\)/);
  });

  it('renders the unknown-route hall action as a shared primary button without retry', async () => {
    const { root } = await startAt('#/no-such-page');

    await vi.waitFor(() => {
      expect(root.querySelector('#view .route-error')).not.toBeNull();
    });
    const error = root.querySelector<HTMLElement>('#view .route-error');
    const actions = error?.querySelector<HTMLElement>('.route-error-actions');
    const hallLink = actions?.querySelector<HTMLAnchorElement>(
      'a.button.button--primary',
    );
    expect(hallLink?.getAttribute('href')).toBe('#/');
    expect(hallLink?.textContent).toBe('返回大厅');
    expect(actions?.querySelector('[data-action="retry"]')).toBeNull();
  });
});

describe('App shared lazy-page lifecycle', () => {
  const APP_SOURCE = readFileSync(join(TEST_DIR, 'app.ts'), 'utf8');
  const LAZY_PAGES = [
    'report-page',
    'daily-page',
    'achievements-page',
    'about-page',
    'settings-page',
    'records-page',
    'ghosts-page',
  ] as const;

  it('keeps every lazy page on the shared loading/import/render lifecycle', () => {
    for (const page of LAZY_PAGES) {
      expect(APP_SOURCE, `${page} must stay a dynamic import`).toContain(
        `import('./${page}')`,
      );
    }
    expect(APP_SOURCE.match(/await this\.loadPageRoute\(/g)).toHaveLength(
      LAZY_PAGES.length,
    );
    expect(APP_SOURCE).toMatch(/private async loadPageRoute</);
    // All seven pages share one error-title template and one call each for
    // the load and render failures; re-inlining a route block would duplicate
    // those titles instead of going through the shared template.
    expect(APP_SOURCE.match(/\$\{route\.label\}加载失败/g)).toHaveLength(2);
    expect(APP_SOURCE.match(/\$\{route\.id\} page/g)).toHaveLength(2);
  });
});
