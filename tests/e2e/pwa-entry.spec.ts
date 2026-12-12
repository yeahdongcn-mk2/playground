import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * PWA first-load and offline fallback contract (Issue #871 work0-1).
 *
 * The production shell registers `/sw.js` right after `app.start()` renders
 * the first screen, so the first document is uncontrolled. This spec proves
 * the whole offline entry in a real Chromium against the built preview site:
 *
 * 1. the first load finishes with an active service worker,
 * 2. a reload leaves the document under that worker's control,
 * 3. with the context offline, another reload still returns the cached app
 *    shell and the hub renders — today's daily entry, exactly one `<main>` and
 *    no Chromium network-error page.
 *
 * The spec seeds nothing: the worker is the only cache writer, and the test
 * asserts its install precache explicitly before going offline. The spec ends
 * by restoring the context online, so a failure cannot leak offline emulation
 * into later tests.
 * It never waits for `skipWaiting`, never accepts a refresh prompt and never
 * changes application code; those update semantics are owned by the generated
 * worker.
 */

/** Upper bound for the first registration and for both document reloads. */
const SERVICE_WORKER_TIMEOUT_MS = 20_000;

/**
 * Wait for the page's active service worker.
 *
 * `navigator.serviceWorker.ready` never rejects by itself: in a browser where
 * registration silently failed it would hang until the test timeout. Racing it
 * with a timer turns that hang into a readable failure at the exact step.
 */
async function waitForServiceWorkerReady(page: Page): Promise<void> {
  await page.evaluate(async (timeoutMs) => {
    if (!('serviceWorker' in navigator)) {
      throw new Error('navigator.serviceWorker is unavailable in the preview build');
    }
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        window.setTimeout(
          () => reject(new Error(`service worker was not ready within ${timeoutMs} ms`)),
          timeoutMs,
        );
      }),
    ]);
  }, SERVICE_WORKER_TIMEOUT_MS);
}

test.describe('PWA offline entry', () => {
  test('serves the hub after an offline reload once the worker controls the page', async ({
    page,
    context,
  }) => {
    // The in-page race and the controller poll can each take 20s on a slow
    // registration; keep the test budget above their sum.
    test.setTimeout(60_000);

    await page.goto('/');

    // The shell registers the worker after `app.start()`; the first document is
    // not controlled, but registration must still complete on the initial load.
    await waitForServiceWorkerReady(page);

    // The install step precaches the shell before activation, so this proves
    // the cache exists before any reload; the online reload below is not what
    // creates it.
    expect(
      await page.evaluate(async () => (await caches.match('/index.html')) !== undefined),
    ).toBe(true);

    // A reload is what proves the worker is actually controlling documents,
    // not just installed for a future navigation.
    await page.reload({ timeout: SERVICE_WORKER_TIMEOUT_MS });
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
        message: 'a reload must leave the page controlled by the service worker',
        timeout: SERVICE_WORKER_TIMEOUT_MS,
      })
      .toBe(true);

    const hubHeading = page.getByRole('heading', { level: 1, name: /街机厅开场/ });
    await expect(hubHeading).toBeVisible();

    try {
      await context.setOffline(true);

      // The navigation request reaches the service worker, whose network-first
      // handler falls back to the cached `/index.html`. The response must come
      // from that worker, so a future regression cannot quietly satisfy the
      // content assertions with a live network response.
      const offlineResponse = await page.reload({ timeout: SERVICE_WORKER_TIMEOUT_MS });
      expect(offlineResponse?.fromServiceWorker()).toBe(true);
      expect(await page.evaluate(() => navigator.onLine)).toBe(false);

      await expect(hubHeading).toBeVisible();
      await expect(page.getByTestId('enter-daily')).toBeVisible();

      // The cached shell renders one app document, never a second copy or a
      // separate fallback page, and the offline document is still controlled by
      // the worker rather than an uncontrolled network fallback.
      await expect(page.locator('main')).toHaveCount(1);
      expect(
        await page.evaluate(() => navigator.serviceWorker.controller !== null),
      ).toBe(true);

      // A Chromium network-error page would not carry the app document
      // attributes, and its body names the failed network request. Both checks
      // pin that this is the cached app shell, not an error page that happens
      // to contain matching text.
      await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
        'content',
        '#070b14',
      );
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toContain('ERR_INTERNET_DISCONNECTED');
    } finally {
      await context.setOffline(false);
    }
  });
});
