import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  REPORT_HISTORY_STORAGE_KEY,
  REPORT_HISTORY_VERSION,
} from '../../src/share/report-history';
import {
  openDebugGame,
  playFixedWin,
  readState,
} from './zhen-sha-helpers';

/**
 * One fixed, real terminal state must leave exactly one local report-history
 * record, without touching the network. This is the browser-level counterpart
 * of the unit matrix in `tests/unit/report-history-games.test.ts`: the unit
 * tests prove each view calls the shared writer, this spec proves the built app
 * persists `playground:v1:report.history` from a played-out game.
 *
 * Zhen Sha is the fixed terminal state: three perfect parries plus a strike
 * finish the duel deterministically, so the stored card can be asserted
 * exactly. The file name has neither `mobile` nor `webkit`, so only the
 * desktop Chromium project runs it.
 */

const HISTORY_KEY = `playground:v1:${REPORT_HISTORY_STORAGE_KEY}`;

interface StoredReportCard {
  readonly gameId: string;
  readonly result: string;
  readonly primaryNumber: number;
  readonly timeLabel: string;
}

interface StoredHistory {
  readonly version: number;
  readonly entries: ReadonlyArray<{
    readonly at: number;
    readonly card: StoredReportCard;
  }>;
}

interface NetworkProbe {
  __networkCalls?: number;
}

/**
 * Count the two network APIs the app can call, installed before navigation.
 *
 * The probe is the same shape the zhen-sha settlement spec uses: an event
 * listener alone can miss a request that starts and finishes during the fixed
 * `step()` loop, so settlement resets this counter once the game is ready and
 * then asserts the win left it at zero.
 */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = window as unknown as NetworkProbe;
    probe.__networkCalls = 0;

    const target = window as unknown as {
      fetch?: (...args: unknown[]) => Promise<unknown>;
    };
    const fetchImpl = target.fetch;
    if (typeof fetchImpl === 'function') {
      target.fetch = (...args: unknown[]) => {
        probe.__networkCalls = (probe.__networkCalls ?? 0) + 1;
        return fetchImpl(...args);
      };
    }

    const xhr = XMLHttpRequest.prototype as unknown as {
      open: (...args: unknown[]) => void;
    };
    const originalOpen = xhr.open;
    xhr.open = function (this: XMLHttpRequest, ...args: unknown[]): void {
      probe.__networkCalls = (probe.__networkCalls ?? 0) + 1;
      originalOpen.apply(this, args);
    };
  });
}

/** Drop the load-time requests so only settlement is counted. */
async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as NetworkProbe).__networkCalls = 0;
  });
}

async function readNetworkCalls(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as NetworkProbe).__networkCalls ?? -1,
  );
}

/** Read the namespaced report-history table as the app wrote it. */
async function readHistory(page: Page): Promise<StoredHistory | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as StoredHistory);
  }, HISTORY_KEY);
}

test('a fixed win writes exactly one local record and settlement stays offline', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-04T08:05:30') });
  await installNetworkProbe(page);
  await openDebugGame(page);

  // Positive control: a real request increments the probe, so a later zero is
  // meaningful rather than a probe that never ran.
  await page.evaluate(() => fetch('/'));
  expect(await readNetworkCalls(page)).toBeGreaterThan(0);
  await resetNetworkProbe(page);

  // Nothing is written before the game settles.
  expect(await readHistory(page)).toBeNull();

  // A broad request listener catches sub-resources as well; the only
  // browser-initiated request to ignore is the site's favicon.
  const settlementRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/favicon.svg') {
      return;
    }
    settlementRequests.push(request.url());
  });

  const state = await playFixedWin(page);
  expect(state.status).toBe('won');
  expect(state.perfects).toBe(3);

  await expect(page.getByTestId('settlement')).toBeVisible();
  await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');

  const history = await readHistory(page);
  expect(history).not.toBeNull();
  expect(history?.version).toBe(REPORT_HISTORY_VERSION);
  expect(history?.entries).toHaveLength(1);
  expect(history?.entries[0]?.card).toMatchObject({
    gameId: 'zhen-sha',
    result: 'won',
    primaryNumber: 3,
  });
  const firstAt = history?.entries[0]?.at;
  expect(Number.isFinite(firstAt)).toBe(true);

  // Move past the minute-granular time label before re-rendering and
  // restarting: if either wrote again, the changed label would defeat the
  // content dedupe and a second record would appear.
  await page.clock.fastForward(120_000);
  await page.evaluate(() => {
    const api = (
      window as unknown as {
        __playground?: {
          gameId: string;
          step: (ticks: number) => void;
        };
      }
    ).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(20);
  });
  await page.getByTestId('overlay-restart').click();
  await expect.poll(async () => (await readState(page)).status).toBe('playing');

  const afterRestart = await readHistory(page);
  expect(afterRestart?.entries).toHaveLength(1);
  expect(afterRestart?.entries[0]?.at).toBe(firstAt);

  expect(
    await readNetworkCalls(page),
    'fetch / XMLHttpRequest calls during settlement and restart',
  ).toBe(0);
  expect(
    settlementRequests,
    'settling and restarting must not issue new network requests',
  ).toEqual([]);
});
