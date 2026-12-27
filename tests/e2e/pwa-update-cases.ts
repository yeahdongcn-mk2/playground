import type { Frame, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  SECOND_VERSION_MARKER,
  startPwaVersionServer,
  type PwaVersionServer,
} from './pwa-update-server';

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
  });
}
