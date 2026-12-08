import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPLATE_PATH = join(ROOT, 'scripts', 'pwa', 'sw-template.js');
const TEMPLATE = readFileSync(TEMPLATE_PATH, 'utf8');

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

/** The subset of ServiceWorkerGlobalScope the template touches. */
interface WorkerScope {
  pwaBuild: { cacheName: string; precache: string[] };
  location: { origin: string; href: string };
  clients: { claim: () => Promise<void> };
  oninstall?: (event: ExtendableEventLike) => void;
  onactivate?: (event: ExtendableEventLike) => void;
  onfetch?: (event: FetchEventLike) => void;
}

interface FakeCache {
  addAll: (urls: string[]) => Promise<void>;
  put: (key: string | FakeRequest, response: FakeResponse) => Promise<void>;
}

type AddAllMock = Mock<(urls: string[]) => Promise<void>>;
type PutMock = Mock<(key: string | FakeRequest, response: FakeResponse) => Promise<void>>;
type OpenMock = Mock<(name: string) => Promise<FakeCache>>;
type KeysMock = Mock<() => Promise<string[]>>;
type DeleteMock = Mock<(name: string) => Promise<boolean>>;
type MatchMock = Mock<
  (key: string | FakeRequest, options?: { ignoreVary: boolean }) => Promise<FakeResponse | undefined>
>;
type FetchMock = Mock<(request: FakeRequest) => Promise<FakeResponse>>;
type ClaimMock = Mock<() => Promise<void>>;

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
  errorResponse: FakeResponse;
}

function makeResponse(
  options: Partial<Pick<FakeResponse, 'ok' | 'status' | 'type' | 'url'>> = {},
): FakeResponse {
  const response: FakeResponse = {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    type: options.type ?? 'basic',
    url: options.url ?? `${ORIGIN}/`,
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

/** Render the shipped template with this test's fixed build-time values. */
function renderTemplate(): string {
  return TEMPLATE.replaceAll('__PWA_CACHE_NAME__', JSON.stringify(CACHE_NAME)).replaceAll(
    '__PWA_PRECACHE__',
    JSON.stringify(PRECACHE),
  );
}

/**
 * Execute the template in a `node:vm` sandbox with fake worker globals, the
 * same way `tests/unit/generate-pwa.test.ts` executes the generated worker.
 */
function loadWorker(): WorkerHarness {
  const errorResponse = makeResponse({ ok: false, status: 0, type: 'error' });
  const addAll: AddAllMock = vi
    .fn<(urls: string[]) => Promise<void>>()
    .mockResolvedValue(undefined);
  const put: PutMock = vi
    .fn<(key: string | FakeRequest, response: FakeResponse) => Promise<void>>()
    .mockResolvedValue(undefined);
  const cache: FakeCache = { addAll, put };
  const open: OpenMock = vi
    .fn<(name: string) => Promise<FakeCache>>()
    .mockResolvedValue(cache);
  const keys: KeysMock = vi.fn<() => Promise<string[]>>().mockResolvedValue([]);
  const deleteCache: DeleteMock = vi
    .fn<(name: string) => Promise<boolean>>()
    .mockResolvedValue(true);
  const match: MatchMock = vi
    .fn<(key: string | FakeRequest) => Promise<FakeResponse | undefined>>()
    .mockResolvedValue(undefined);
  const fetchMock: FetchMock = vi
    .fn<(request: FakeRequest) => Promise<FakeResponse>>()
    .mockResolvedValue(makeResponse());
  const claim: ClaimMock = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

  const scope: WorkerScope = {
    // The template replaces this placeholder during evaluation.
    pwaBuild: { cacheName: '', precache: [] },
    location: { origin: ORIGIN, href: `${ORIGIN}/` },
    clients: { claim },
  };

  runInNewContext(renderTemplate(), {
    self: scope,
    caches: { open, keys, delete: deleteCache, match },
    fetch: fetchMock,
    URL,
    Response: { error: () => errorResponse },
  });

  return { scope, addAll, put, open, keys, deleteCache, match, fetchMock, claim, errorResponse };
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

/** Requests the worker must pass through without responding or caching. */
const BYPASSED_REQUESTS: Array<[string, FakeRequest]> = [
  ['/ws', makeRequest({ url: `${ORIGIN}/ws` })],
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

  it('treats a navigation to a precached path as network first', async () => {
    const harness = loadWorker();
    const network = makeResponse({ url: `${ORIGIN}/index.html` });
    harness.fetchMock.mockResolvedValue(network);

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/index.html`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(network);
    expect(harness.match).not.toHaveBeenCalled();
    expect(harness.put).toHaveBeenCalledWith('/index.html', expect.anything());
  });

  it('falls back to the cached shell for an offline navigation', async () => {
    const harness = loadWorker();
    const cachedShell = makeResponse({ url: `${ORIGIN}/index.html` });
    harness.fetchMock.mockRejectedValue(new Error('offline'));
    harness.match.mockResolvedValue(cachedShell);

    const fetchEvent = createFetchEvent(
      makeRequest({ url: `${ORIGIN}/hub`, mode: 'navigate' }),
    );
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(cachedShell);
    expect(harness.match).toHaveBeenCalledWith('/index.html', { ignoreVary: true });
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
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('serves a precached asset from the cache without fetching', async () => {
    const harness = loadWorker();
    const cachedAsset = makeResponse({ url: `${ORIGIN}/assets/app-abc123.js` });
    harness.match.mockResolvedValue(cachedAsset);

    const request = makeRequest();
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(cachedAsset);
    // A module-script fetch carries `Origin`, while `cache.addAll` stored the
    // manifest entry without it; the lookup must ignore the stored `Vary`
    // header or an installed chunk would miss its own precached copy offline.
    expect(harness.match).toHaveBeenCalledWith(request, { ignoreVary: true });
    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('fetches and stores a precache miss', async () => {
    const harness = loadWorker();
    const network = makeResponse({ url: `${ORIGIN}/assets/app-abc123.js` });
    harness.fetchMock.mockResolvedValue(network);

    const request = makeRequest();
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
    const network = makeResponse({ url: `${ORIGIN}/assets/app-abc123.js` });
    const stored = new Map<string, FakeResponse>();
    harness.fetchMock.mockResolvedValue(network);
    harness.match.mockImplementation(async (key) =>
      stored.get(typeof key === 'string' ? key : key.url),
    );
    harness.put.mockImplementation(async (key, value) => {
      stored.set(typeof key === 'string' ? key : key.url, value);
    });

    const first = createFetchEvent(makeRequest());
    harness.scope.onfetch?.(first.event);
    await first.settle();
    expect(harness.put).toHaveBeenCalledTimes(1);

    const second = createFetchEvent(makeRequest());
    harness.scope.onfetch?.(second.event);
    await second.settle();

    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.put).toHaveBeenCalledTimes(1);
    await expect(second.response()).resolves.toBe(stored.get(`${ORIGIN}/assets/app-abc123.js`));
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

  it('falls back to the cache for a non-precached static when offline', async () => {
    const harness = loadWorker();
    const cached = makeResponse({ url: `${ORIGIN}/robots.txt` });
    harness.fetchMock.mockRejectedValue(new Error('offline'));
    harness.match.mockResolvedValue(cached);

    const request = makeRequest({ url: `${ORIGIN}/robots.txt` });
    const fetchEvent = createFetchEvent(request);
    harness.scope.onfetch?.(fetchEvent.event);
    await fetchEvent.settle();

    await expect(fetchEvent.response()).resolves.toBe(cached);
    expect(harness.match).toHaveBeenCalledWith(request, { ignoreVary: true });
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

  it('keeps the runtime deterministic and free of skipWaiting', () => {
    expect(TEMPLATE).not.toContain('skipWaiting');
    expect(TEMPLATE).not.toContain('Date.now');
    expect(TEMPLATE).not.toContain('Math.random');
    expect(TEMPLATE).not.toContain('localStorage');
    // The generator replaces exactly these two placeholders.
    expect(TEMPLATE).toContain('__PWA_CACHE_NAME__');
    expect(TEMPLATE).toContain('__PWA_PRECACHE__');
  });
});
