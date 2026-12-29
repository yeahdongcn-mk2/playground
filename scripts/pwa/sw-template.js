/*
 * Playground Arcade service worker template (Issues #869 and #870).
 *
 * scripts/generate-pwa.mjs replaces the placeholder values with the computed
 * cache name, the sorted precache URL list and the deployment-aware shell URL,
 * then writes the result to dist/sw.js. The install / activate / fetch runtime
 * lives here next to the generated build metadata so one artifact owns both the
 * manifest and the strategies that consume it.
 *
 * Runtime contract:
 *
 * - install precaches exactly the generated manifest with `cache.addAll`, so a
 *   single failed file rejects the install instead of leaving a partial cache.
 * - activate deletes every older `playground-arcade-` cache and claims the
 *   clients. The worker does not activate on its own: it waits until the page
 *   sends the exact `{ type: 'PWA_SKIP_WAITING' }` message below after the user
 *   confirms the refresh upgrade, and then calls `self.skipWaiting()` to
 *   activate the new version. The `cacheName` changing is the version signal.
 * - message accepts only the exact page message `{ type: 'PWA_SKIP_WAITING' }`
 *   and then calls `self.skipWaiting()`. Unknown types, empty messages and null
 *   or non-object payloads are ignored. The worker never calls `skipWaiting` on
 *   its own.
 * - fetch handles same-origin GET requests only: a navigation whose pathname
 *   is in the precache manifest is cache first and returns the precached page
 *   directly, falling back to the network on a cache miss. A directory
 *   navigation (`/playbook/`) or its slashless form (`/playbook`) is
 *   normalized to `<path>index.html` only when that index is in the manifest;
 *   the deployment root directory (`/` or `/playground/`) and unknown
 *   directories keep the network-first shell behaviour. On a cache miss the
 *   fetched page is stored under the resolved manifest pathname instead of the
 *   shell key, so a miss never replaces the installed shell, and an offline
 *   miss still falls back to the cached shell; other navigations are network
 *   first with a cached shell fallback. Manifest entries are cache first, and
 *   other same-origin statics are network first with a cache fallback. `/ws`,
 *   range requests and cross-origin traffic pass through untouched.
 * - only manifest lookups ignore `Vary`. The install step stores every
 *   manifest URL with `cache.addAll`, whose requests carry no `Origin`, while a
 *   module-script fetch does. Hosts commonly answer those files with
 *   `Vary: Origin`, and a strict match would hide the installed copy from the
 *   very code it was installed for. The manifest is keyed by content-hashed
 *   URL and versioned by cache name, so its entries are origin-independent.
 *   The precached page navigation lookup is a manifest lookup and ignores
 *   `Vary` for the same reason. The non-precache static fallback keeps strict
 *   matching so a stored entry still has to honour the response's `Vary`
 *   contract. The shell navigation fallback also stays strict: it looks up the
 *   URL string, whose request has no `Origin`, exactly like the install entry
 *   it is compared against.
 *
 * The cache name, precache list and shell URL come exclusively from the build;
 * nothing here reads the clock, random numbers or local storage. The shell URL
 * is injected instead of hard-coded so the same template serves `/` and the
 * `/playground/` GitHub Pages base.
 */

const CACHE_NAME = __PWA_CACHE_NAME__;
const PRECACHE = __PWA_PRECACHE__;

const CACHE_NAME_PREFIX = 'playground-arcade-';
const SHELL_URL = __PWA_SHELL_URL__;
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
 * Manifest entries: serve the cached copy first, fetch and store on a miss.
 *
 * Manifest lookups ignore `Vary`: install stored each manifest URL with a
 * request carrying no `Origin`, while a module-script fetch carries `Origin`,
 * so a `Vary: Origin` response would otherwise miss its own precached copy
 * offline. The manifest is keyed by content-hashed URL and versioned by cache
 * name, so entries do not depend on the requesting origin.
 */
function cacheFirst(event) {
  const request = event.request;
  return caches.match(request, { ignoreVary: true }).then(function (cached) {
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

/**
 * Resolve a navigation pathname to the precache entry it addresses.
 *
 * A directory URL (`/playbook/`) or its slashless form (`/playbook`) resolves
 * to `<path>index.html`, but only when that index file is in the precache
 * manifest. The deployment root directory (the directory holding `SHELL_URL`)
 * keeps the network-first shell strategy instead, and an unknown directory
 * also returns `null` so it falls back to the shell. The resolved key is used
 * by both the cache lookup and cache-miss store, so a directory navigation
 * can never overwrite the installed shell entry.
 */
function resolvePrecacheNavigation(pathname) {
  if (PRECACHE_URLS.has(pathname)) {
    return pathname;
  }
  const shellDirectory = SHELL_URL.slice(0, SHELL_URL.lastIndexOf('/') + 1);
  if (pathname === shellDirectory || `${pathname}/` === shellDirectory) {
    return null;
  }
  const directory = pathname.endsWith('/') ? pathname : `${pathname}/`;
  const index = `${directory}index.html`;
  return PRECACHE_URLS.has(index) ? index : null;
}

/**
 * Precached page navigation: serve the installed page first, and fetch it on
 * a cache miss.
 *
 * `key` is the resolved manifest pathname: a direct precache entry or the
 * normalized `<path>index.html` for a directory navigation. The precache
 * lookup is a manifest lookup, so it ignores `Vary` like the other manifest
 * entries. On a miss the fetched page is stored under `key` rather than the
 * shell key, so a different precached page can never replace the installed
 * shell. Among precached page navigations, only a navigation to the shell path
 * itself can refresh that entry; non-precached navigations use the shell
 * strategy directly. The offline shell fallback stays strict.
 */
function precachedNavigation(event, key) {
  return caches.match(key, { ignoreVary: true }).then(function (cached) {
    if (cached !== undefined) {
      return cached;
    }
    return networkFirst(event, key, SHELL_URL);
  });
}

/**
 * Network first, falling back to the cache (and finally a network error).
 *
 * Both fallbacks use strict `caches.match` (no `ignoreVary`). A non-precache
 * static entry was stored from a normal request and must keep the response's
 * `Vary` contract with the fallback request. The `/index.html` shell fallback
 * passes a URL string, whose headers match the install entry (also without
 * `Origin`), so strict matching is correct there as well.
 */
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
      return caches.match(fallbackKey).then(function (cached) {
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

self.onmessage = function (event) {
  const message =
    event === null || typeof event !== 'object' ? null : event.data;
  if (
    message === null ||
    typeof message !== 'object' ||
    message.type !== 'PWA_SKIP_WAITING'
  ) {
    return;
  }
  self.skipWaiting();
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
    const precacheKey = resolvePrecacheNavigation(url.pathname);
    if (precacheKey !== null) {
      event.respondWith(precachedNavigation(event, precacheKey));
    } else {
      event.respondWith(networkFirst(event, SHELL_URL, SHELL_URL));
    }
    return;
  }

  if (PRECACHE_URLS.has(url.pathname)) {
    event.respondWith(cacheFirst(event));
    return;
  }

  event.respondWith(networkFirst(event, request, request));
};
