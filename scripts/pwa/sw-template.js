/*
 * Playground Arcade service worker template (Issue #869).
 *
 * scripts/generate-pwa.mjs replaces the two placeholder values with the
 * computed cache name and the sorted precache URL list, then writes the result
 * to dist/sw.js. The install / activate / fetch runtime strategies belong to
 * Issue #870; this template deliberately only exposes the generated build
 * metadata so that task can build on a stable, already-validated artifact.
 */
self.pwaBuild = {
  cacheName: __PWA_CACHE_NAME__,
  precache: __PWA_PRECACHE__,
};
