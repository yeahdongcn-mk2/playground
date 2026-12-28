import type { Page } from '@playwright/test';
import { expect } from './fixtures';

/**
 * Shared zero-network probe for e2e flows.
 *
 * Counts page-level fetch / XMLHttpRequest / WebSocket calls in `sessionStorage`
 * so a reload or a game route switch cannot hide a request made by another
 * document. Document, script and asset loads are not counted: the contract is
 * that the app's own code never reaches the network. The probe must never break
 * the app, so unavailable or malformed storage falls back to a clean entry.
 */

export interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

/** sessionStorage key holding the probe counters across documents. */
export const NETWORK_PROBE_STORAGE_KEY = '__e2e_network_probe__';

/**
 * Install fetch / XHR / WebSocket counters before the first navigation.
 *
 * `page.addInitScript` re-runs in every new document, so each document installs
 * fresh wrappers over the current window globals while the counters themselves
 * live in `sessionStorage` and keep accumulating across reloads and route
 * switches.
 */
export async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript((probeKey) => {
    const zero = (): NetworkProbeState => ({
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    });
    const load = (): NetworkProbeState => {
      try {
        const raw = sessionStorage.getItem(probeKey);
        if (raw === null) {
          return zero();
        }
        const parsed = JSON.parse(raw) as Partial<NetworkProbeState>;
        if (
          typeof parsed.fetch === 'number' &&
          typeof parsed.xhr === 'number' &&
          typeof parsed.websocket === 'number' &&
          Array.isArray(parsed.urls) &&
          parsed.urls.every((url) => typeof url === 'string')
        ) {
          return {
            fetch: parsed.fetch,
            xhr: parsed.xhr,
            websocket: parsed.websocket,
            urls: [...parsed.urls],
          };
        }
      } catch {
        // A broken probe entry starts clean instead of breaking the page.
      }
      return zero();
    };
    const save = (probe: NetworkProbeState): void => {
      try {
        sessionStorage.setItem(probeKey, JSON.stringify(probe));
      } catch {
        // Storage can be unavailable; the probe must never break the app.
      }
    };
    const record = (
      field: 'fetch' | 'xhr' | 'websocket',
      url: string,
    ): void => {
      const probe = load();
      probe[field] += 1;
      probe.urls.push(url);
      save(probe);
    };

    try {
      if (sessionStorage.getItem(probeKey) === null) {
        save(zero());
      }
    } catch {
      // Storage can be unavailable; the initial entry is optional.
    }

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      record('fetch', String(input));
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
      record('xhr', String(url));
      Reflect.apply(originalOpen, this, [method, url, async, username, password]);
    } as typeof XMLHttpRequest.prototype.open;

    const NativeWebSocket = window.WebSocket;
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        record('websocket', String(args[0]));
        return Reflect.construct(target, args);
      },
    });
  }, NETWORK_PROBE_STORAGE_KEY);
}

/** Read the persisted counters installed by {@link installNetworkProbe}. */
export function readNetworkProbe(page: Page): Promise<NetworkProbeState> {
  return page.evaluate((probeKey) => {
    const raw = sessionStorage.getItem(probeKey);
    if (raw === null) {
      throw new Error('the network probe is not installed');
    }
    let parsed: Partial<NetworkProbeState>;
    try {
      parsed = JSON.parse(raw) as Partial<NetworkProbeState>;
    } catch {
      return { fetch: -1, xhr: -1, websocket: -1, urls: ['<invalid probe>'] };
    }
    return {
      fetch: typeof parsed.fetch === 'number' ? parsed.fetch : -1,
      xhr: typeof parsed.xhr === 'number' ? parsed.xhr : -1,
      websocket: typeof parsed.websocket === 'number' ? parsed.websocket : -1,
      urls:
        Array.isArray(parsed.urls) &&
        parsed.urls.every((url) => typeof url === 'string')
          ? [...parsed.urls]
          : ['<invalid probe>'],
    };
  }, NETWORK_PROBE_STORAGE_KEY);
}

/** Clear the persisted counters after the self-test or after a load phase. */
export async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate((probeKey) => {
    sessionStorage.setItem(
      probeKey,
      JSON.stringify({ fetch: 0, xhr: 0, websocket: 0, urls: [] }),
    );
  }, NETWORK_PROBE_STORAGE_KEY);
}

/**
 * Prove the counters are wired before the measured window starts.
 *
 * A `data:` fetch and XHR `open` exercise both wrappers without touching the
 * network. The WebSocket wrapper is proven by invoking it with no arguments:
 * WebIDL rejects the missing URL synchronously, so the proxy counts the
 * construction before the native constructor throws, with no socket, URL
 * parsing, or console / page error. Counters are reset afterwards so the
 * measured flow starts from zero on the current document.
 */
export async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  const websocketRejected = await page.evaluate(async () => {
    await fetch('data:text/plain,e2e-network-probe').catch(() => undefined);
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,e2e-network-probe');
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
