import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import type { SnakeDuelSnapshot } from '../../src/games/snake/duel';
import type { SnakeSnapshot } from '../../src/games/snake/engine';

export const HIGH_SCORE_KEY = 'playground:v1:snake.highscore';
export const BEST_SCORE_KEYS = {
  easy: 'playground:v1:snake.best.easy',
  normal: 'playground:v1:snake.best.normal',
  hard: 'playground:v1:snake.best.hard',
} as const;
export const DIFFICULTY_KEY = 'playground:v1:snake.difficulty';
export const SOUND_KEY = 'playground:v1:settings.sound';

export type BestScoreTier = 'easy' | 'normal' | 'hard';

const BEST_SCORE_SEED_MARKER = 'playground:e2e:snake-best-seeded';

/** Namespaced localStorage key for one tier's snake best score. */
export function bestScoreKey(tier: BestScoreTier): string {
  return BEST_SCORE_KEYS[tier];
}

/** Read one tier's raw best-score value from localStorage. */
export function readStoredBestScore(
  page: Page,
  tier: BestScoreTier,
): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), bestScoreKey(tier));
}

/** Read the legacy single-key high score, which tier writes must not touch. */
export function readStoredLegacyBestScore(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), HIGH_SCORE_KEY);
}

export interface SeedSnakeBestScoresOptions {
  readonly easy?: number;
  readonly normal?: number;
  readonly hard?: number;
  /** Legacy `snake.highscore`; normal-tier reads fall back to it, writes never touch it. */
  readonly legacy?: number;
}

/**
 * Seed tiered and legacy best scores once per browser context before the snake
 * view mounts. `addInitScript` also runs on later reloads, so the sessionStorage
 * marker stops a reload from restoring a seeded value over a score the test
 * just recorded.
 */
export async function seedSnakeBestScores(
  page: Page,
  scores: SeedSnakeBestScoresOptions,
): Promise<void> {
  const pairs: Array<[string, string]> = [];
  for (const tier of ['easy', 'normal', 'hard'] as const) {
    const score = scores[tier];
    if (score !== undefined) {
      pairs.push([bestScoreKey(tier), String(score)]);
    }
  }
  if (scores.legacy !== undefined) {
    pairs.push([HIGH_SCORE_KEY, String(scores.legacy)]);
  }
  if (pairs.length === 0) {
    return;
  }
  await page.addInitScript(
    ({ marker, entries }) => {
      if (sessionStorage.getItem(marker) !== null) {
        return;
      }
      for (const [key, value] of entries) {
        localStorage.setItem(key, value);
      }
      sessionStorage.setItem(marker, '1');
    },
    { marker: BEST_SCORE_SEED_MARKER, entries: pairs },
  );
}

/** One difficulty button inside the snake selector. */
export function difficultyButton(
  page: Page,
  tier: BestScoreTier,
): Locator {
  return page
    .getByTestId('difficulty-selector')
    .locator(`[data-difficulty="${tier}"]`);
}

export interface OpenSnakeOptions {
  /** Dev-only first fruit position, e.g. "11,10". */
  food?: string;
  /** Dev-only RNG seed pinning every fruit spawned after the first one. */
  seed?: number;
  /** Seed an existing best score once per browser context. */
  best?: number;
  /** Storage key seeded by `best`; defaults to the legacy `snake.highscore` key. */
  bestKey?: string;
}

export async function openSnake(page: Page, options: OpenSnakeOptions = {}): Promise<void> {
  if (options.best !== undefined) {
    await page.addInitScript(
      ({ key, value }) => {
        if (!sessionStorage.getItem('snake-best-seeded')) {
          localStorage.setItem(key, String(value));
          sessionStorage.setItem('snake-best-seeded', '1');
        }
      },
      { key: options.bestKey ?? HIGH_SCORE_KEY, value: options.best },
    );
  }

  const params = new URLSearchParams({ debug: '1' });
  if (options.food) {
    params.set('food', options.food);
  }
  if (options.seed !== undefined) {
    params.set('seed', String(options.seed));
  }
  await page.goto(`/#/games/snake?${params.toString()}`);
  await expect(page.locator('[data-testid="snake-board"] canvas')).toBeVisible();
  await expect.poll(() => readStatus(page)).toBe('ready');
}

export function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`);
    }
  });
  return errors;
}

export function readState(page: Page): Promise<SnakeSnapshot> {
  return page.evaluate(() => {
    const api = window.__playground;
    if (!api) {
      throw new Error('Playwright debug API is not available');
    }
    return api.getState();
  });
}

export async function readStatus(page: Page): Promise<SnakeSnapshot['status'] | 'missing'> {
  return page.evaluate(() => window.__playground?.getState().status ?? 'missing');
}

export async function startGame(page: Page): Promise<void> {
  await page.keyboard.press('Space');
  await expect.poll(() => readStatus(page)).toBe('running');
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}

/** Read the read-only two-player snapshot; `null` outside a duel. */
export function readDuelState(
  page: Page,
): Promise<SnakeDuelSnapshot | null> {
  return page.evaluate(() => {
    const api = window.__playground;
    if (!api) {
      throw new Error('Playwright debug API is not available');
    }
    return api.getDuelState?.() ?? null;
  });
}

/** Read every localStorage entry exactly as the browser stores it. */
export function snapshotLocalStorage(
  page: Page,
): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const entries: Record<string, string> = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key === null) {
        continue;
      }
      const value = localStorage.getItem(key);
      if (value !== null) {
        entries[key] = value;
      }
    }
    return entries;
  });
}

/** Replace localStorage with one deterministic seed set. */
export async function writeLocalStorage(
  page: Page,
  entries: Record<string, string>,
): Promise<void> {
  await page.evaluate((nextEntries) => {
    localStorage.clear();
    for (const [key, value] of Object.entries(nextEntries)) {
      localStorage.setItem(key, value);
    }
  }, entries);
}

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __snakeNetworkProbe?: NetworkProbeState;
}

/** Install fetch / XHR / WebSocket counters before the first navigation. */
export async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: NetworkProbeState = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as NetworkProbeWindow).__snakeNetworkProbe = probe;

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
    const probe = (window as unknown as NetworkProbeWindow)
      .__snakeNetworkProbe;
    if (!probe) {
      throw new Error('the snake network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__snakeNetworkProbe;
    if (!probe) {
      throw new Error('the snake network probe is not installed');
    }
    probe.fetch = 0;
    probe.xhr = 0;
    probe.websocket = 0;
    probe.urls.length = 0;
  });
}

/**
 * Prove all three counters are wired before measuring the flow. The `data:`
 * fetch and XHR `open` stay local; constructing WebSocket without arguments is
 * rejected synchronously by WebIDL after the proxy has counted it, so no
 * socket or console error is created.
 */
export async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  const websocketRejected = await page.evaluate(async () => {
    await fetch('data:text/plain,snake-duel-probe').catch(() => undefined);
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,snake-duel-probe');
    } catch {
      // Counting happens in `open`; a platform rejecting the data: URL still
      // proves the wrapper ran.
    }
    try {
      Reflect.construct(window.WebSocket as unknown as Function, []);
      return false;
    } catch {
      return true;
    }
  });
  expect(
    websocketRejected,
    'the WebSocket self-test must fail before it can connect',
  ).toBe(true);
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, 'the fetch probe must count the self-test fetch').toBe(1);
  expect(probe.xhr, 'the XHR probe must count the self-test open').toBe(1);
  expect(
    probe.websocket,
    'the WebSocket probe must count the self-test construction',
  ).toBe(1);
  await resetNetworkProbe(page);
}

/** Assert no page-level fetch, XHR or WebSocket happened since the last reset. */
export async function expectNoNetworkCalls(
  page: Page,
  label: string,
): Promise<void> {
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
