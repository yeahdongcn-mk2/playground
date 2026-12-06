import { expect, test } from './fixtures';
import { REPORT_HISTORY_VERSION } from '../../src/share/report-history';
import {
  installNetworkProbe,
  readHistory,
  readNetworkCalls,
  resetNetworkProbe,
} from './records-page';
import { openDebugGame, playFixedWin, readState } from './zhen-sha-helpers';

/**
 * One fixed, real terminal state must leave exactly one local report-history
 * record, without touching the network. This is the browser-level counterpart
 * of the unit matrix in `tests/unit/report-history-games.test.ts`: the unit
 * tests prove each view calls the shared writer, these cases prove the built
 * app persists `playground:v1:report.history` from a played-out game.
 *
 * Zhen Sha is the fixed terminal state: three perfect parries plus a strike
 * finish the duel deterministically, so the stored card can be asserted
 * exactly. `records-record.spec.ts`, `records-record.mobile.spec.ts` and
 * `records-record.mobile.webkit.spec.ts` only wire this function in, so the
 * three projects cannot drift apart.
 */
export function defineRecordsRecordCases(): void {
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
}
