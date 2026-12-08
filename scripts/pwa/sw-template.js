/*
 * Playground Arcade service worker template (Issues #869 and #870).
 *
 * scripts/generate-pwa.mjs replaces the two placeholder values with the
 * computed cache name and the sorted precache URL list, then writes the result
 * to dist/sw.js. The install / activate / fetch runtime lives here next to the
 * generated build metadata so one artifact owns both the manifest and the
 * strategies that consume it.
 *
 * Runtime contract:
 *
 * - install precaches exactly the generated manifest with `cache.addAll`, so a
 *   single failed file rejects the install instead of leaving a partial cache.
 * - activate deletes every older `playground-arcade-` cache and claims the
 *   clients. The worker never takes over early: a new worker activates once
 *   the old pages are gone, and the cache name changing is the version signal.
 * - fetch handles same-origin GET requests only: navigations are network first
 *   with a cached `/index.html` fallback, manifest entries are cache first, and
 *   other same-origin statics are network first with a cache fallback. `/ws`,
 *   range requests and cross-origin traffic pass through untouched.
 *
 * The cache name and precache list come exclusively from the build; nothing
 * here reads the clock, random numbers or local storage.
 */

const CACHE_NAME = __PWA_CACHE_NAME__;
const PRECACHE = __PWA_PRECACHE__;

const CACHE_NAME_PREFIX = 'playground-arcade-';
const SHELL_URL = '/index.html';
const PRECACHE_URLS = new Set(PRECACHE);

self.pwaBuild = {
  cacheName: CACHE_NAME,
  precache: PRECACHE,
};

/** Same-origin GET responses are only stored when they are cacheable. */
function isCacheable(response) {
  return response.ok && response.type === 'basic';
}

/** Copy a cacheable network response into the current cache in the background. */
function storeResponse(event, key, response) {
  const copy = response.clone();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.put(key, copy);
    }),
  );
}

/**
 * Match a cache entry by URL, ignoring the stored response's `Vary` headers.
 *
 * The install step stores every manifest URL with `cache.addAll`, whose
 * requests carry no `Origin` header. Static hosts commonly answer those files
 * with `Vary: Origin`, and a later module-script fetch does carry `Origin`, so
 * a strict `caches.match` would reject the precached copy and go to the
 * network. Offline that turns an installed chunk into a load failure, even
 * though the manifest lists it. The manifest is keyed by content-hashed URL,
 * so ignoring `Vary` is correct here; `/ws`, range requests and cross-origin
 * traffic are already bypassed above.
 */
function matchCached(key) {
  return caches.match(key, { ignoreVary: true });
}

/** Manifest entries: serve the cached copy first, fetch and store on a miss. */
function cacheFirst(event) {
  const request = event.request;
  return matchCached(request).then(function (cached) {
    if (cached !== undefined) {
      return cached;
    }
    return fetch(request).then(function (response) {
      if (isCacheable(response)) {
        storeResponse(event, request, response);
      }
      return response;
    });
  });
}

/** Network first, falling back to the cache (and finally a network error). */
function networkFirst(event, key, fallbackKey) {
  const request = event.request;
  return fetch(request)
    .then(function (response) {
      if (isCacheable(response)) {
        storeResponse(event, key, response);
      }
      return response;
    })
    .catch(function () {
      return matchCached(fallbackKey).then(function (cached) {
        return cached !== undefined ? cached : Response.error();
      });
    });
}

self.oninstall = function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(PRECACHE);
    }),
  );
};

self.onactivate = function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        const stale = keys.filter(function (key) {
          return key.indexOf(CACHE_NAME_PREFIX) === 0 && key !== CACHE_NAME;
        });
        return Promise.all(
          stale.map(function (key) {
            return caches.delete(key);
          }),
        );
      })
      .then(function () {
        return self.clients.claim();
      }),
  );
};

self.onfetch = function (event) {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (url.pathname === '/ws') {
    return;
  }
  if (request.headers.get('range') !== null) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(event, SHELL_URL, SHELL_URL));
    return;
  }

  if (PRECACHE_URLS.has(url.pathname)) {
    event.respondWith(cacheFirst(event));
    return;
  }

  event.respondWith(networkFirst(event, request, request));
};
