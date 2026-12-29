import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPLATE_PATH = join(ROOT, 'scripts', 'pwa', 'sw-template.js');
const TEMPLATE = readFileSync(TEMPLATE_PATH, 'utf8');

/**
 * The template's leading comment block with its line markers removed and
 * wrapping collapsed, so assertions do not depend on where the prose wraps.
 */
function headerComment(): string {
  const end = TEMPLATE.indexOf('*/');
  if (end === -1) {
    throw new Error('service worker template must start with a block comment');
  }
  return TEMPLATE.slice(2, end)
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ORIGIN = 'https://playground.test';
const CACHE_NAME = 'playground-arcade-0123456789ab';
const PRECACHE = [
  '/index.html',
  '/assets/app-abc123.js',
  '/games/snake/scene.js',
];

interface FakeResponse {
  ok: boolean;
  status: number;
  type: string;
  url: string;
  headers: { get: (name: string) => string | null };
  clone: () => FakeResponse;
}

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  headers: { get: (name: string) => string | null };
}

interface ExtendableEventLike {
  waitUntil: (promise: Promise<unknown>) => void;
}

interface FetchEventLike extends ExtendableEventLike {
  request: FakeRequest;
  respondWith: (promise: Promise<FakeResponse>) => void;
}

interface MessageEventLike {
  data: unknown;
}

/** The subset of ServiceWorkerGlobalScope the template touches. */
interface WorkerScope {
  pwaBuild: { cacheName: string; precache: string[] };
  location: { origin: string; href: string };
  clients: { claim: () => Promise<void> };
  skipWaiting: () => Promise<void>;
  oninstall?: (event: ExtendableEventLike) => void;
  onactivate?: (event: ExtendableEventLike) => void;
  onmessage?: (event: MessageEventLike) => void;
  onfetch?: (event: FetchEventLike) => void;
}

interface FakeCache {
  addAll: (urls: string[]) => Promise<void>;
  put: (key: string | FakeRequest, response: FakeResponse) => Promise<void>;
}

interface MatchOptions {
  ignoreVary?: boolean;
}

interface FakeCacheEntry {
  request: FakeRequest;
  response: FakeResponse;
}

/**
 * A cache that models the observable part of the Cache API: entries are keyed
 * by request URL, and a strict match also requires every `Vary` header field to
 * be equal between the stored request and the lookup request.
 */
interface FakeCacheStore {
  entries: FakeCacheEntry[];
  addAll: (urls: string[]) => Promise<void>;
  put: (key: string | FakeRequest, response: FakeResponse) => Promise<void>;
  match: (
    key: string | FakeRequest,
    options?: MatchOptions,
  ) => Promise<FakeResponse | undefined>;
}

type AddAllMock = Mock<(urls: string[]) => Promise<void>>;
type PutMock = Mock<(key: string | FakeRequest, response: FakeResponse) => Promise<void>>;
type OpenMock = Mock<(name: string) => Promise<FakeCache>>;
type KeysMock = Mock<() => Promise<string[]>>;
type DeleteMock = Mock<(name: string) => Promise<boolean>>;
type MatchMock = Mock<
  (key: string | FakeRequest, options?: MatchOptions) => Promise<FakeResponse | undefined>
>;
type FetchMock = Mock<(request: FakeRequest) => Promise<FakeResponse>>;
type ClaimMock = Mock<() => Promise<void>>;
type SkipWaitingMock = Mock<() => Promise<void>>;

interface WorkerHarness {
  scope: WorkerScope;
  addAll: AddAllMock;
  put: PutMock;
  open: OpenMock;
  keys: KeysMock;
  deleteCache: DeleteMock;
  match: MatchMock;
  fetchMock: FetchMock;
  claim: ClaimMock;
  skipWaiting: SkipWaitingMock;
  errorResponse: FakeResponse;
  store: FakeCacheStore;
}

function makeResponse(
  options: Partial<Pick<FakeResponse, 'ok' | 'status' | 'type' | 'url'>> & {
    vary?: string;
  } = {},
): FakeResponse {
  const vary = options.vary ?? null;
  const response: FakeResponse = {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    type: options.type ?? 'basic',
    url: options.url ?? `${ORIGIN}/`,
    headers: {
      get: (name) => (name.toLowerCase() === 'vary' ? vary : null),
    },
    // The runtime clones before storing, so a clone must be a distinct object.
    clone: () => ({ ...response }),
  };
  return response;
}

function makeRequest(
  options: Partial<Pick<FakeRequest, 'url' | 'method' | 'mode'>> & {
    headers?: Record<string, string>;
  } = {},
): FakeRequest {
  const headers = new Map(
    Object.entries(options.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return {
    url: options.url ?? `${ORIGIN}/assets/app-abc123.js`,
    method: options.method ?? 'GET',
    mode: options.mode ?? 'cors',
    headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
  };
}

/** Resolve a cache key, which may be a URL string or a request, to its URL. */
function cacheKeyUrl(key: string | FakeRequest): string {
  return typeof key === 'string' ? new URL(key, `${ORIGIN}/`).href : key.url;
}

/** Represent a string key as a request with no headers, like `caches.match`. */
function cacheKeyRequest(key: string | FakeRequest): FakeRequest {
  return typeof key === 'string' ? makeRequest({ url: cacheKeyUrl(key) }) : key;
}

/** Every listed `Vary` field must match; an absent `Vary` matches anything. */
function requestMatchesVary(
  stored: FakeRequest,
  candidate: FakeRequest,
  response: FakeResponse,
): boolean {
  const vary = response.headers.get('vary');
  if (vary === null) {
    return true;
  }
  return vary
    .split(',')
    .map((field) => field.trim().toLowerCase())
    .filter((field) => field !== '')
    .every(
      (field) =>
        field !== '*' && stored.headers.get(field) === candidate.headers.get(field),
    );
}

/** The fake cache starts empty; install and store flows fill it. */
function createFakeCacheStore(): FakeCacheStore {
  const entries: FakeCacheEntry[] = [];
  return {
    entries,
    async addAll(urls) {
      for (const url of urls) {
        // `cache.addAll` fetches the manifest URLs without an `Origin` header,
        // while hosts such as vite preview answer them with Vary: Origin.
        entries.push({
          request: makeRequest({ url: cacheKeyUrl(url) }),
          response: makeResponse({ url: cacheKeyUrl(url), vary: 'Origin' }),
        });
      }
    },
    async put(key, response) {
      const request = cacheKeyRequest(key);
      const existing = entries.findIndex((entry) => entry.request.url === request.url);
      if (existing === -1) {
        entries.push({ request, response });
      } else {
        entries[existing] = { request, response };
      }
    },
    async match(key, options) {
      const candidate = cacheKeyRequest(key);
      const url = cacheKeyUrl(key);
      // Search newest first, like a single cache with one entry per URL.
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        if (entry === undefined || entry.request.url !== url) {
          continue;
        }
        if (
          options?.ignoreVary === true ||
          requestMatchesVary(entry.request, candidate, entry.response)
        ) {
          return entry.response;
        }
      }
      return undefined;
    },
  };
}

/** Build-time values used to render the shipped template in this test file. */
interface RenderOptions {
  /** Precache URLs injected into the template. */
  readonly precache?: readonly string[];
  /** Shell URL injected into the template. */
  readonly shellUrl?: string;
}

/** Render the shipped template with this test's fixed build-time values. */
function renderTemplate(options: RenderOptions = {}): string {
  return TEMPLATE.replaceAll('__PWA_CACHE_NAME__', JSON.stringify(CACHE_NAME))
    .replaceAll('__PWA_PRECACHE__', JSON.stringify(options.precache ?? PRECACHE))
    .replaceAll('__PWA_SHELL_URL__', JSON.stringify(options.shellUrl ?? '/index.html'));
}

/**
 * Execute the template in a `node:vm` sandbox with fake worker globals, the
 * same way `tests/unit/generate-pwa.test.ts` executes the generated worker.
 */
function loadWorker(options: RenderOptions = {}): WorkerHarness {
  const errorResponse = makeResponse({ ok: false, status: 0, type: 'error' });
  const store = createFakeCacheStore();
  const addAll: AddAllMock = vi.fn(async (urls: string[]) => store.addAll(urls));
  const put: PutMock = vi.fn(async (key: string | FakeRequest, response: FakeResponse) =>
    store.put(key, response),
  );
  const cache: FakeCache = { addAll, put };
  const open: OpenMock = vi.fn(async () => cache);
  const keys: KeysMock = vi.fn(async () => [] as string[]);
  const deleteCache: DeleteMock = vi.fn(async () => true);
  const match: MatchMock = vi.fn(
    async (key: string | FakeRequest, options?: MatchOptions) => store.match(key, options),
  );
  const fetchMock: FetchMock = vi.fn(async () => makeResponse());
  const claim: ClaimMock = vi.fn(async () => undefined);
  const skipWaiting: SkipWaitingMock = vi.fn(async () => undefined);

  const scope: WorkerScope = {
    // The template replaces this placeholder during evaluation.
    pwaBuild: { cacheName: '', precache: [] },
    location: { origin: ORIGIN, href: `${ORIGIN}/` },
    clients: { claim },
    skipWaiting,
  };

  runInNewContext(renderTemplate(options), {
    self: scope,
    caches: { open, keys, delete: deleteCache, match },
    fetch: fetchMock,
    URL,
    Response: { error: () => errorResponse },
  });

  return {
    scope,
    addAll,
    put,
    open,
    keys,
    deleteCache,
    match,
    fetchMock,
    claim,
    skipWaiting,
    errorResponse,
    store,
  };
}

interface ExtendableEventHarness {
  event: ExtendableEventLike;
  waitUntil: Mock<(promise: Promise<unknown>) => void>;
  settle: () => Promise<void>;
}

function createExtendableEvent(): ExtendableEventHarness {
  const promises: Promise<unknown>[] = [];
  const waitUntil = vi.fn<(promise: Promise<unknown>) => void>((promise) => {
    promises.push(promise);
  });
  return {
    event: { waitUntil },
    waitUntil,
    settle: () => Promise.all(promises).then(() => undefined),
  };
}

/** Run the install handler so the fake cache holds the real precache entries. */
async function installPrecache(harness: WorkerHarness): Promise<void> {
  const install = createExtendableEvent();
  harness.scope.oninstall?.(install.event);
  await install.settle();
}

interface FetchEventHarness {
  event: FetchEventLike;
  respondWith: Mock<(promise: Promise<FakeResponse>) => void>;
  response: () => Promise<FakeResponse>;
  settle: () => Promise<void>;
}

function createFetchEvent(request: FakeRequest): FetchEventHarness {
  const waitUntilPromises: Promise<unknown>[] = [];
  const respondWith = vi.fn<(promise: Promise<FakeResponse>) => void>();
  const event: FetchEventLike = {
    request,
    waitUntil: (promise) => waitUntilPromises.push(promise),
    respondWith,
  };

  return {
    event,
    respondWith,
    response: async () => {
      const call = respondWith.mock.calls[0];
      if (call === undefined) {
        throw new Error('expected event.respondWith to be called');
      }
      const [responsePromise] = call;
      return await responsePromise;
    },
    settle: async () => {
      const call = respondWith.mock.calls[0];
      if (call !== undefined) {
        await call[0];
      }
      await Promise.all(waitUntilPromises);
    },
  };
}

/** Responses that must never be written back to the cache. */
const UNCACHEABLE_RESPONSES: Array<[string, FakeResponse]> = [
  ['a non-200 response', makeResponse({ ok: false, status: 500 })],
  ['an opaque response', makeResponse({ type: 'opaque' })],
  ['a cors response', makeResponse({ type: 'cors' })],
];

/** Message payloads the worker must ignore without activating. */
const IGNORED_MESSAGES: Array<[string, unknown]> = [
  ['an unknown message type', { type: 'PWA_UNKNOWN' }],
  ['a lowercase message type', { type: 'pwa_skip_waiting' }],
  ['a message type with surrounding spaces', { type: ' PWA_SKIP_WAITING ' }],
  ['a non-string message type', { type: 1 }],
  ['an empty object', {}],
  ['a null payload', null],
  ['an undefined payload', undefined],
  ['a string payload', 'PWA_SKIP_WAITING'],
  ['a number payload', 1],
  ['an array payload', ['PWA_SKIP_WAITING']],
];

/** Requests the worker must pass through without responding or caching. */
const BYPASSED_REQUESTS: Array<[string, FakeRequest]> = [
  ['/ws', makeRequest({ url: `${ORIGIN}/ws` })],
  ['a /ws navigation', makeRequest({ url: `${ORIGIN}/ws`, mode: 'navigate' })],
  ['a POST request', makeRequest({ method: 'POST' })],
  ['a cross-origin request', makeRequest({ url: 'https://cdn.example/app.js' })],
  ['a range request', makeRequest({ headers: { Range: 'bytes=0-1' } })],
];

describe('service worker template', () => {
  it('exposes the injected build metadata and loads with only self defined', () => {
    const sandbox: { self: Partial<WorkerScope> } = { self: {} };
    expect(() => runInNewContext(renderTemplate(), sandbox)).not.toThrow();

    const scope = sandbox.self as WorkerScope;
    expect(scope.pwaBuild).toEqual({ cacheName: CACHE_NAME, precache: PRECACHE });
    expect(scope.pwaBuild.precache).toHaveLength(PRECACHE.length);
    expect(scope.oninstall).toBeTypeOf('function');
    expect(scope.onactivate).toBeTypeOf('function');
    expect(scope.onmessage).toBeTypeOf('function');
    expect(scope.onfetch).toBeTypeOf('function');
  });

  it('installs the complete precache manifest with one addAll call', async () => {
    const harness = loadWorker();
    const install = createExtendableEvent();
    harness.scope.oninstall?.(install.event);
    await install.settle();

    expect(install.waitUntil).toHaveBeenCalledTimes(1);
    expect(harness.open).toHaveBeenCalledTimes(1);
    expect(harness.open).toHaveBeenCalledWith(CACHE_NAME);
    expect(harness.addAll).toHaveBeenCalledTimes(1);

    const [urls] = harness.addAll.mock.calls[0] ?? [];
    expect(urls).toEqual(PRECACHE);
    expect(urls).toHaveLength(PRECACHE.length);
    PRECACHE.forEach((url, index) => expect(urls?.[index]).toBe(url));
  });

  it('fails the install when addAll rejects instead of finishing it', async () => {
    const harness = loadWorker();
    harness.addAll.mockRejectedValueOnce(new Error('missing /games/snake/scene.js'));

    const install = createExtendableEvent();
    harness.scope.oninstall?.(install.event);

    await expect(install.settle()).rejects.toThrow('missing /games/snake/scene.js');
    expect(install.waitUntil).toHaveBeenCalledTimes(1);
    expect(harness.open).toHaveBeenCalledWith(CACHE_NAME);
    expect(harness.addAll).toHaveBeenCalledWith(PRECACHE);
    // The worker only delegates to addAll; it does not write entries itself.
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('deletes stale playground-arcade caches and claims clients on activate', async () => {
    const harness = loadWorker();
    harness.keys.mockResolvedValue([
      CACHE_NAME,
      'playground-arcade-000000000000',
      'another-app-cache',
      'playground-arcade-ffffffffffff',
    ]);

    const activate = createExtendableEvent();
    harness.scope.onactivate?.(activate.event);
    await activate.settle();

    expect(activate.waitUntil).toHaveBeenCalledTimes(1);
    expect(harness.deleteCache.mock.calls.map(([name]) => name)).toEqual([
      'playground-arcade-000000000000',
      'playground-arcade-ffffffffffff',
    ]);
    expect(harness.deleteCache).not.toHaveBeenCalledWith(CACHE_NAME);
    expect(harness.deleteCache).not.toHaveBeenCalledWith('another-app-cache');
    expect(harness.claim).toHaveBeenCalledTimes(1);
  });

  it('calls skipWaiting once when a page sends the agreed message', () => {
    const harness = loadWorker();

    harness.scope.onmessage?.({ data: { type: 'PWA_SKIP_WAITING' } });

    expect(harness.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it.each(IGNORED_MESSAGES)('ignores %s without activating', (label, data) => {
    const harness = loadWorker();

    harness.scope.onmessage?.({ data });

    expect(harness.skipWaiting, label).not.toHaveBeenCalled();
  });

  it('does not call skipWaiting during install or activate without a message', async () => {
    const harness = loadWorker();
    await installPrecache(harness);

    const activate = createExtendableEvent();
    harness.scope.onactivate?.(activate.event);
    await activate.settle();

    expect(harness.addAll).toHaveBeenCalledTimes(1);
    expect(harness.claim).toHaveBeenCalledTimes(1);
    expect(harness.skipWaiting).not.toHaveBeenCalled();
  });

  it('returns the network response and caches the shell for an online navigation', async () => {
    const harness = loadWorker();
    const network = makeResponse({ url: `${ORIGIN}/hub` });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest({ url: `${ORIGIN}/hub`, mode: 'navigate' });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    expect(harness.fetchMock).toHaveBeenCalledWith(request);
    await expect(fetchEvent.response()).resolves.toBe(network);
    expect(harness.put).toHaveBeenCalledTimes(1);

    const [key, stored] = harness.put.mock.calls[0] ?? [];
    expect(key).toBe('/index.html');
    expect(stored).not.toBe(network);
    expect(stored).toEqual(network);
  });

  it('does not overwrite the cached shell with a failed navigation response', async () => {
    const harness = loadWorker();
    const failure = makeResponse({ ok: false, status: 503, url: `${ORIGIN}/hub` });
    harness.fetchMock.mockResolvedValue(failure);

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/hub`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(failure);
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('serves a navigation to a precached page from the cache before the network', async () => {
    const harness = loadWorker();
    await installPrecache(harness);
    harness.fetchMock.mockResolvedValue(
      makeResponse({ url: `${ORIGIN}/index.html` }),
    );

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/index.html`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    const response = await fetchEvent.response();
    expect(response.url).toBe(`${ORIGIN}/index.html`);
    expect(harness.match).toHaveBeenCalledWith('/index.html', { ignoreVary: true });
    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('serves the precached /playbook/index.html page offline without the shell', async () => {
    const precache = ['/index.html', '/playbook/index.html'];
    const harness = loadWorker({ precache });
    await installPrecache(harness);
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/playbook/index.html`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    const response = await fetchEvent.response();
    expect(response.url).toBe(`${ORIGIN}/playbook/index.html`);
    expect(harness.match).toHaveBeenCalledTimes(1);
    expect(harness.match).toHaveBeenCalledWith('/playbook/index.html', {
      ignoreVary: true,
    });
    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('serves a precached page under the /playground/ base with cache priority', async () => {
    const precache = [
      '/playground/index.html',
      '/playground/playbook/index.html',
      '/playground/assets/app-abc123.js',
    ];
    const harness = loadWorker({
      precache,
      shellUrl: '/playground/index.html',
    });
    await installPrecache(harness);
    harness.fetchMock.mockResolvedValue(
      makeResponse({ url: `${ORIGIN}/playground/playbook/index.html` }),
    );

    const fetchEvent = createFetchEvent(
      makeRequest({
        url: `${ORIGIN}/playground/playbook/index.html`,
        mode: 'navigate',
      }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    const response = await fetchEvent.response();
    expect(response.url).toBe(`${ORIGIN}/playground/playbook/index.html`);
    expect(harness.match).toHaveBeenCalledWith('/playground/playbook/index.html', {
      ignoreVary: true,
    });
    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.put).not.toHaveBeenCalled();
  });

  const DIRECTORY_NAVIGATIONS = [
    {
      label: 'the root base with a trailing slash',
      url: `${ORIGIN}/playbook/`,
      precache: ['/index.html', '/playbook/index.html'],
      shellUrl: '/index.html',
      expected: '/playbook/index.html',
    },
    {
      label: 'the root base without a trailing slash',
      url: `${ORIGIN}/playbook`,
      precache: ['/index.html', '/playbook/index.html'],
      shellUrl: '/index.html',
      expected: '/playbook/index.html',
    },
    {
      label: 'the /playground/ base with a trailing slash',
      url: `${ORIGIN}/playground/playbook/`,
      precache: ['/playground/index.html', '/playground/playbook/index.html'],
      shellUrl: '/playground/index.html',
      expected: '/playground/playbook/index.html',
    },
    {
      label: 'the /playground/ base without a trailing slash',
      url: `${ORIGIN}/playground/playbook`,
      precache: ['/playground/index.html', '/playground/playbook/index.html'],
      shellUrl: '/playground/index.html',
      expected: '/playground/playbook/index.html',
    },
  ];

  it.each(DIRECTORY_NAVIGATIONS)(
    'serves a precached directory navigation offline under $label',
    async ({ url, precache, shellUrl, expected }) => {
      const harness = loadWorker({ precache, shellUrl });
      await installPrecache(harness);
      harness.fetchMock.mockRejectedValue(new Error('offline'));

      const fetchEvent = createFetchEvent(
        makeRequest({ url, mode: 'navigate' }),
      );
      harness.scope.onfetch?.(fetchEvent.event);
      await fetchEvent.settle();

      const response = await fetchEvent.response();
      expect(response.url).toBe(`${ORIGIN}${expected}`);
      expect(harness.match).toHaveBeenCalledTimes(1);
      expect(harness.match).toHaveBeenCalledWith(expected, { ignoreVary: true });
      expect(harness.fetchMock).not.toHaveBeenCalled();
      expect(harness.put).not.toHaveBeenCalled();
    },
  );

  it('fetches a directory navigation on a cache miss and caches the resolved index page', async () => {
    const precache = ['/index.html', '/playbook/index.html'];
    const harness = loadWorker({ precache });
    const network = makeResponse({ url: `${ORIGIN}/playbook/index.html` });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest({
      url: `${ORIGIN}/playbook/`,
      mode: 'navigate',
    });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(network);
    expect(harness.match).toHaveBeenCalledWith('/playbook/index.html', {
      ignoreVary: true,
    });
    expect(harness.fetchMock).toHaveBeenCalledWith(request);
    expect(harness.put).toHaveBeenCalledTimes(1);
    const [key, stored] = harness.put.mock.calls[0] ?? [];
    expect(key).toBe('/playbook/index.html');
    expect(stored).not.toBe(network);
    expect(stored).toEqual(network);
    expect(harness.put).not.toHaveBeenCalledWith('/index.html', expect.anything());
  });

  const UNKNOWN_DIRECTORY_NAVIGATIONS = [
    {
      label: 'the root base with a trailing slash',
      url: `${ORIGIN}/unknown/`,
      precache: ['/index.html', '/playbook/index.html'],
      shellUrl: '/index.html',
      shell: '/index.html',
    },
    {
      label: 'the root base without a trailing slash',
      url: `${ORIGIN}/unknown`,
      precache: ['/index.html', '/playbook/index.html'],
      shellUrl: '/index.html',
      shell: '/index.html',
    },
    {
      label: 'the /playground/ base',
      url: `${ORIGIN}/playground/unknown/`,
      precache: ['/playground/index.html', '/playground/playbook/index.html'],
      shellUrl: '/playground/index.html',
      shell: '/playground/index.html',
    },
  ];

  it.each(UNKNOWN_DIRECTORY_NAVIGATIONS)(
    'falls back to the shell for an unknown directory under $label',
    async ({ url, precache, shellUrl, shell }) => {
      const harness = loadWorker({ precache, shellUrl });
      await installPrecache(harness);
      harness.fetchMock.mockRejectedValue(new Error('offline'));

      const fetchEvent = createFetchEvent(
        makeRequest({ url, mode: 'navigate' }),
      );
      harness.scope.onfetch?.(fetchEvent.event);
      await fetchEvent.settle();

      const response = await fetchEvent.response();
      expect(response.url).toBe(`${ORIGIN}${shell}`);
      expect(harness.match.mock.calls).toEqual([[shell]]);
      expect(harness.fetchMock).toHaveBeenCalledTimes(1);
      expect(harness.put).not.toHaveBeenCalled();
    },
  );

  const ROOT_DIRECTORY_NAVIGATIONS = [
    {
      label: 'the root base',
      url: `${ORIGIN}/`,
      precache: ['/index.html', '/playbook/index.html'],
      shellUrl: '/index.html',
    },
    {
      label: 'the /playground/ base',
      url: `${ORIGIN}/playground/#/snake`,
      precache: ['/playground/index.html', '/playground/playbook/index.html'],
      shellUrl: '/playground/index.html',
    },
    {
      label: 'the /playground/ base without a trailing slash',
      url: `${ORIGIN}/playground`,
      precache: ['/playground/index.html', '/playground/playbook/index.html'],
      shellUrl: '/playground/index.html',
    },
  ];

  it.each(ROOT_DIRECTORY_NAVIGATIONS)(
    'keeps a root directory navigation network first under $label',
    async ({ url, precache, shellUrl }) => {
      const harness = loadWorker({ precache, shellUrl });
      await installPrecache(harness);
      const network = makeResponse({ url: `${ORIGIN}${shellUrl}` });
      harness.fetchMock.mockResolvedValue(network);

      const request = makeRequest({ url, mode: 'navigate' });
      const fetchEvent = createFetchEvent(request);
      harness.scope.onfetch?.(fetchEvent.event);
      await fetchEvent.settle();

      await expect(fetchEvent.response()).resolves.toBe(network);
      expect(harness.match).not.toHaveBeenCalled();
      expect(harness.fetchMock).toHaveBeenCalledWith(request);
      expect(harness.put).toHaveBeenCalledWith(shellUrl, expect.anything());
    },
  );

  it('falls back to network-first shell handling when a precached page misses the cache', async () => {
    const precache = ['/index.html', '/playbook/index.html'];
    const harness = loadWorker({ precache });
    await installPrecache(harness);
    const pageIndex = harness.store.entries.findIndex(
      (entry) => entry.request.url === `${ORIGIN}/playbook/index.html`,
    );
    expect(pageIndex).toBeGreaterThanOrEqual(0);
    harness.store.entries.splice(pageIndex, 1);
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/playbook/index.html`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    const response = await fetchEvent.response();
    expect(response.url).toBe(`${ORIGIN}/index.html`);
    expect(harness.match.mock.calls).toEqual([
      ['/playbook/index.html', { ignoreVary: true }],
      ['/index.html'],
    ]);
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('fetches a precached navigation on a cache miss and caches the page under its own path', async () => {
    const precache = ['/index.html', '/playbook/index.html'];
    const harness = loadWorker({ precache });
    const network = makeResponse({ url: `${ORIGIN}/playbook/index.html` });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest({
      url: `${ORIGIN}/playbook/index.html`,
      mode: 'navigate',
    });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(network);
    expect(harness.match).toHaveBeenCalledWith('/playbook/index.html', {
      ignoreVary: true,
    });
    expect(harness.fetchMock).toHaveBeenCalledWith(request);
    expect(harness.put).toHaveBeenCalledTimes(1);
    const [key, stored] = harness.put.mock.calls[0] ?? [];
    expect(key).toBe('/playbook/index.html');
    expect(stored).not.toBe(network);
    expect(stored).toEqual(network);
    expect(harness.put).not.toHaveBeenCalledWith('/index.html', expect.anything());
  });

  it('keeps the installed shell when a precached page misses online and serves it offline', async () => {
    const precache = ['/index.html', '/playbook/index.html'];
    const harness = loadWorker({ precache });
    await installPrecache(harness);

    const shellEntryBefore = harness.store.entries.find(
      (entry) => entry.request.url === `${ORIGIN}/index.html`,
    );
    const pageIndex = harness.store.entries.findIndex(
      (entry) => entry.request.url === `${ORIGIN}/playbook/index.html`,
    );
    const installedShell = shellEntryBefore?.response;
    expect(installedShell).toBeDefined();
    expect(installedShell?.url).toBe(`${ORIGIN}/index.html`);
    expect(pageIndex).toBeGreaterThanOrEqual(0);

    // Drop only the precached page to model a page cache miss while the
    // installed shell is still present.
    harness.store.entries.splice(pageIndex, 1);

    const pageNetwork = makeResponse({ url: `${ORIGIN}/playbook/index.html` });
    harness.fetchMock.mockResolvedValue(pageNetwork);
    const online = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/playbook/index.html`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(online.event);
    await online.settle();

    await expect(online.response()).resolves.toBe(pageNetwork);
    expect(harness.put).toHaveBeenCalledWith('/playbook/index.html', expect.anything());
    expect(harness.put).not.toHaveBeenCalledWith('/index.html', expect.anything());

    const shellEntryAfter = harness.store.entries.find(
      (entry) => entry.request.url === `${ORIGIN}/index.html`,
    );
    expect(shellEntryAfter?.response).toBe(installedShell);
    expect(shellEntryAfter?.response.url).toBe(`${ORIGIN}/index.html`);

    harness.fetchMock.mockRejectedValue(new Error('offline'));
    for (const path of ['/', '/hub']) {
      const offline = createFetchEvent(
        makeRequest({ url: `${ORIGIN}${path}`, mode: 'navigate' }),
      );
      harness.scope.onfetch?.(offline.event);
      await offline.settle();

      const response = await offline.response();
      expect(response, path).toBe(installedShell);
      expect(response.url, path).toBe(`${ORIGIN}/index.html`);
    }
  });

  it('keeps an unknown non-precached navigation network first', async () => {
    const precache = ['/index.html', '/playbook/index.html'];
    const harness = loadWorker({ precache });
    await installPrecache(harness);
    const network = makeResponse({ url: `${ORIGIN}/playbook/other.html` });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest({
      url: `${ORIGIN}/playbook/other.html`,
      mode: 'navigate',
    });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(network);
    expect(harness.match).not.toHaveBeenCalled();
    expect(harness.fetchMock).toHaveBeenCalledWith(request);
    expect(harness.put).toHaveBeenCalledWith('/index.html', expect.anything());
  });

  it('falls back to the cached shell with a strict /index.html lookup', async () => {
    const harness = loadWorker();
    // Install stored /index.html through cache.addAll, whose request has no
    // Origin and whose response advertises Vary: Origin.
    await installPrecache(harness);
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/hub`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    const response = await fetchEvent.response();
    expect(response.url).toBe(`${ORIGIN}/index.html`);
    expect(response.headers.get('vary')).toBe('Origin');
    expect(harness.match).toHaveBeenCalledTimes(1);

    // The URL-string fallback has no Origin, so it compares Vary strictly
    // instead of ignoring it.
    const [key, options] = harness.match.mock.calls[0] ?? [];
    expect(key).toBe('/index.html');
    expect(options).toBeUndefined();
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('returns a network error for an offline navigation without a cached shell', async () => {
    const harness = loadWorker();
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/hub`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(harness.errorResponse);
    expect(harness.match).toHaveBeenCalledWith('/index.html');
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('falls back to the injected /playground/ shell URL under a subpath base', async () => {
    const precache = ['/playground/index.html', '/playground/assets/app-abc123.js'];
    const harness = loadWorker({
      precache,
      shellUrl: '/playground/index.html',
    });
    expect(harness.scope.pwaBuild).toEqual({ cacheName: CACHE_NAME, precache });

    await installPrecache(harness);
    expect(harness.addAll).toHaveBeenCalledWith(precache);
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/playground/#/snake`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    const response = await fetchEvent.response();
    expect(response.url).toBe(`${ORIGIN}/playground/index.html`);
    expect(harness.match).toHaveBeenCalledTimes(1);
    expect(harness.match).toHaveBeenCalledWith('/playground/index.html');
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('serves a manifest chunk installed without an Origin to a module fetch with Origin', async () => {
    const harness = loadWorker();
    await installPrecache(harness);
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    // A module-script fetch carries `Origin`, while `cache.addAll` stored the
    // manifest entry without it. The response also says Vary: Origin, so only
    // the precache-first lookup ignoring Vary can serve the installed copy.
    const request = makeRequest({ headers: { Origin: ORIGIN } });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    const response = await fetchEvent.response();
    expect(response.url).toBe(`${ORIGIN}/assets/app-abc123.js`);
    expect(response.headers.get('vary')).toBe('Origin');
    expect(harness.match).toHaveBeenCalledWith(request, { ignoreVary: true });
    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('models Vary: Origin in the fake cache instead of only recording options', async () => {
    const harness = loadWorker();
    await installPrecache(harness);

    // Guard the test double itself: strict matching must miss where ignoreVary
    // succeeds, otherwise the behavioral cases above could pass vacuously.
    const moduleRequest = makeRequest({ headers: { Origin: ORIGIN } });
    await expect(harness.store.match(moduleRequest)).resolves.toBeUndefined();
    await expect(
      harness.store.match(moduleRequest, { ignoreVary: true }),
    ).resolves.toBeDefined();
  });

  it('fetches and stores a precache miss', async () => {
    const harness = loadWorker();
    const network = makeResponse({ url: `${ORIGIN}/assets/app-abc123.js` });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest({ headers: { Origin: ORIGIN } });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(network);
    expect(harness.fetchMock).toHaveBeenCalledWith(request);
    expect(harness.put).toHaveBeenCalledTimes(1);

    const [key, stored] = harness.put.mock.calls[0] ?? [];
    expect(key).toBe(request);
    expect(stored).not.toBe(network);
    expect(stored).toEqual(network);
  });

  it.each(UNCACHEABLE_RESPONSES)('does not store %s', async (label, response) => {
    const harness = loadWorker();
    harness.fetchMock.mockResolvedValue(response);

    const fetchEvent = createFetchEvent(makeRequest());
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response(), label).resolves.toBe(response);
    expect(harness.put, label).not.toHaveBeenCalled();
  });

  it('does not fetch or rewrite a precached URL twice', async () => {
    const harness = loadWorker();
    const network = makeResponse({ url: `${ORIGIN}/assets/app-abc123.js`, vary: 'Origin' });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest({ headers: { Origin: ORIGIN } });
    const first = createFetchEvent(request);
    harness.scope.onfetch?.(first.event);
    await first.settle();
    expect(harness.put).toHaveBeenCalledTimes(1);
    const stored = harness.store.entries[0]?.response;

    const second = createFetchEvent(request);
    harness.scope.onfetch?.(second.event);
    await second.settle();

    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.put).toHaveBeenCalledTimes(1);
    await expect(second.response()).resolves.toBe(stored);
  });

  it('serves a non-precached static from the network first and caches it', async () => {
    const harness = loadWorker();
    const network = makeResponse({ url: `${ORIGIN}/robots.txt` });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest({ url: `${ORIGIN}/robots.txt` });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(network);
    expect(harness.match).not.toHaveBeenCalled();
    expect(harness.put).toHaveBeenCalledWith(request, expect.anything());
  });

  it('does not cache an uncacheable non-precached static response', async () => {
    const harness = loadWorker();
    harness.fetchMock.mockResolvedValue(
      makeResponse({ ok: false, status: 500, url: `${ORIGIN}/robots.txt` }),
    );

    const fetchEvent = createFetchEvent(makeRequest({ url: `${ORIGIN}/robots.txt` }));
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBeDefined();
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('falls back to a non-precached static when the Origin header matches strictly', async () => {
    const harness = loadWorker();
    const request = makeRequest({
      url: `${ORIGIN}/robots.txt`,
      headers: { Origin: ORIGIN },
    });
    const cached = makeResponse({ url: request.url, vary: 'Origin' });
    await harness.put(request, cached);
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(cached);
    expect(harness.match).toHaveBeenCalledWith(request);
  });

  it('returns a network error when a non-precached fallback misses the strict Vary match', async () => {
    const harness = loadWorker();
    const storedRequest = makeRequest({ url: `${ORIGIN}/robots.txt` });
    await harness.put(
      storedRequest,
      makeResponse({ url: storedRequest.url, vary: 'Origin' }),
    );
    harness.fetchMock.mockRejectedValue(new Error('offline'));

    // The cache entry was stored without Origin; this request carries one, so
    // strict matching must reject it rather than silently serving it.
    const request = makeRequest({
      url: `${ORIGIN}/robots.txt`,
      headers: { Origin: ORIGIN },
    });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(harness.errorResponse);
    expect(harness.match).toHaveBeenCalledWith(request);
  });

  it.each(BYPASSED_REQUESTS)('leaves %s untouched', async (label, request) => {
    const harness = loadWorker();
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    expect(fetchEvent.respondWith, label).not.toHaveBeenCalled();
    expect(harness.fetchMock, label).not.toHaveBeenCalled();
    expect(harness.match, label).not.toHaveBeenCalled();
    expect(harness.put, label).not.toHaveBeenCalled();
  });

  it('documents controlled activation via PWA_SKIP_WAITING instead of closing old pages', () => {
    const header = headerComment();

    // Regression guard: the old close-all-pages takeover wording must not come
    // back, and the controlled handoff must keep naming the message, the user
    // confirmation and the cacheName version signal.
    expect(header).not.toContain('a new worker activates once the old pages are gone');
    expect(header).not.toMatch(/old pages are gone/i);
    expect(header).not.toMatch(/never takes over automatically/i);
    expect(header).toContain("`{ type: 'PWA_SKIP_WAITING' }`");
    expect(header).toContain('user confirms the refresh upgrade');
    expect(header).toContain('self.skipWaiting()');
    expect(header).toContain('`cacheName`');
    expect(header).toMatch(/`cacheName`[^.]*version signal/);
  });

  it('documents precached-page navigation cache priority in the header contract', () => {
    const header = headerComment();

    expect(header).toContain(
      'a navigation whose pathname is in the precache manifest is cache first',
    );
    expect(header).toContain(
      'A directory navigation (`/playbook/`) or its slashless form (`/playbook`) is normalized to `<path>index.html` only when that index is in the manifest',
    );
    expect(header).toContain(
      'the deployment root directory (`/` or `/playground/`) and unknown directories keep the network-first shell behaviour',
    );
    expect(header).toContain(
      'other navigations are network first with a cached shell fallback',
    );
  });

  it('keeps the runtime deterministic and exposes skipWaiting only via the message', () => {
    expect(TEMPLATE).toContain("message.type !== 'PWA_SKIP_WAITING'");
    expect(TEMPLATE).toContain('self.skipWaiting();');
    expect(TEMPLATE).not.toContain('Date.now');
    expect(TEMPLATE).not.toContain('Math.random');
    expect(TEMPLATE).not.toContain('localStorage');
    // The generator replaces exactly these two placeholders.
    expect(TEMPLATE).toContain('__PWA_CACHE_NAME__');
    expect(TEMPLATE).toContain('__PWA_PRECACHE__');
  });
});
