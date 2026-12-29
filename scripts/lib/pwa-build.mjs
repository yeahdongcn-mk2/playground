/**
 * Pure helpers for the offline PWA precache manifest (Issue #869).
 *
 * The build turns `dist/` into one deterministic manifest and one
 * content-addressed cache name. This module owns the contract and nothing
 * else: it does not write files, run the build, validate that `dist/index.html`
 * exists, or decide how a failure is reported. The generator introduced by the
 * follow-up task composes these three functions into `dist/pwa-build.json` and
 * `dist/sw.js`, so both the empty manifest and the missing-index cases stay
 * observable to the generator's own fixtures.
 *
 * Contract:
 *
 * - `collectPrecacheEntries(distDir, { basePath })` scans only `/index.html`,
 *   `/favicon.svg`, `/manifest.webmanifest`, `/assets/**`, `/games/**`,
 *   `/icons/**` and `/playbook/**`, skips generated `sw.js` / `pwa-build.json`,
 *   every `*.map` and every dotfile, and returns the surviving files sorted by
 *   URL with their content hash and byte size. Each URL is prefixed with the
 *   deployment base (`/` by default, `/playground/` for the GitHub Pages
 *   project site), so the manifest and the service worker agree with the
 *   published path. Duplicate URLs collapse to the first entry.
 * - `computeCacheName(entries)` hashes the canonical manifest built from each
 *   entry's URL and content sha256. Absolute filesystem paths and mtimes are
 *   never part of the input, so relocating the checkout or touching a file
 *   cannot rename the cache; the deployment base is part of the URL, so the
 *   same files published under a different base get their own cache.
 * - `renderPwaBuildInfo({ cacheName, precache })` returns the byte-stable
 *   `{ version: 1, cacheName, precache, fileCount }` JSON payload. The payload
 *   has no timestamp and a fixed key order.
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePagesBasePath } from './pages-deploy.mjs';

/** Cache name prefix fixed by the offline build contract. */
export const CACHE_NAME_PREFIX = 'playground-arcade-';

/** Schema version written into `dist/pwa-build.json`. */
export const PWA_BUILD_INFO_VERSION = 1;

/** Number of hex characters of the manifest hash used in the cache name. */
const CACHE_NAME_HASH_LENGTH = 12;

/** Dist-relative files that belong to the precache manifest at the root. */
const ROOT_FILES = new Set(['index.html', 'favicon.svg', 'manifest.webmanifest']);

/** Dist-relative directories whose files all belong to the precache manifest. */
const PRECACHE_DIRECTORIES = new Set(['assets', 'games', 'icons', 'playbook']);

/**
 * Generated artifacts that must never enter the precache manifest.
 *
 * They are matched by file name so a copy below `assets/` cannot leak in
 * either; the build only generates them at the dist root.
 */
const GENERATED_FILES = new Set(['sw.js', 'pwa-build.json']);

/** @param {Buffer | string} contents */
function sha256Hex(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

/** @param {string} relativePath dist-relative path using `/` separators */
function isExcludedRelativePath(relativePath) {
  const segments = relativePath.split('/');
  if (segments.some((segment) => segment.startsWith('.'))) {
    return true;
  }
  const fileName = segments[segments.length - 1];
  return fileName.endsWith('.map') || GENERATED_FILES.has(fileName);
}

/** Compare entries by URL without depending on the host locale. */
function compareEntries(left, right) {
  if (left.url < right.url) return -1;
  if (left.url > right.url) return 1;
  return 0;
}

/**
 * Walk one allowed directory, collecting dist-relative file paths.
 *
 * Excluded names stop the walk before they are read, so a dot-directory or a
 * nested source map can neither enter the manifest nor be hashed.
 *
 * @param {string} distDir
 * @param {string} prefix dist-relative directory path using `/` separators
 * @param {string[]} relativePaths
 */
function walkPrecacheDirectory(distDir, prefix, relativePaths) {
  const directory = join(distDir, ...prefix.split('/'));
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relativePath = `${prefix}/${entry.name}`;
    if (isExcludedRelativePath(relativePath)) {
      continue;
    }
    if (entry.isFile()) {
      relativePaths.push(relativePath);
    } else if (entry.isDirectory()) {
      walkPrecacheDirectory(distDir, relativePath, relativePaths);
    }
  }
}

/**
 * List the dist-relative paths that match the precache contract.
 *
 * Only the three root files and the contents of the allowed directories
 * (`assets/`, `games/`, `icons/`, `playbook/`) are visited; everything else is
 * ignored instead of being filtered later.
 *
 * @param {string} distDir
 * @returns {string[]}
 */
function listPrecachePaths(distDir) {
  const relativePaths = [];
  for (const entry of readdirSync(distDir, { withFileTypes: true })) {
    if (isExcludedRelativePath(entry.name)) {
      continue;
    }
    if (entry.isFile()) {
      if (ROOT_FILES.has(entry.name)) {
        relativePaths.push(entry.name);
      }
    } else if (entry.isDirectory() && PRECACHE_DIRECTORIES.has(entry.name)) {
      walkPrecacheDirectory(distDir, entry.name, relativePaths);
    }
  }
  return relativePaths;
}

/**
 * Sort entries by URL and keep only the first entry per URL.
 *
 * `collectPrecacheEntries` applies this normalizer to every scan, and
 * `computeCacheName` applies it again so a hand-built entry list hashes the
 * same way as a scan. The returned entries are fresh objects with only the
 * three contract fields.
 *
 * @param {ReadonlyArray<{ url: string, sha256: string, bytes: number }>} entries
 * @returns {Array<{ url: string, sha256: string, bytes: number }>}
 */
export function normalizePrecacheEntries(entries) {
  const byUrl = new Map();
  for (const entry of entries) {
    if (!byUrl.has(entry.url)) {
      byUrl.set(entry.url, {
        url: entry.url,
        sha256: entry.sha256,
        bytes: entry.bytes,
      });
    }
  }
  return [...byUrl.values()].sort(compareEntries);
}

/**
 * Scan a built `dist/` directory and return its precache manifest.
 *
 * The function deliberately does not require `index.html`: a dist that only
 * contains excluded files yields `[]`, and the caller (the generator) owns the
 * "empty manifest" / "missing index" failure decisions. A missing `distDir`
 * still surfaces the filesystem error because no build output means there is
 * nothing to inspect.
 *
 * `basePath` is normalized by the Pages deployment contract, so `/playground`
 * and `/playground/` produce the same URLs and an absolute URL or a `..`
 * segment is rejected before any file is read. Every returned URL stays inside
 * the base and is prefixed with it, matching the location the published site
 * serves the file from.
 *
 * @param {string} distDir absolute or relative path to the built dist directory
 * @param {{ basePath?: string }} [options]
 * @returns {Array<{ url: string, sha256: string, bytes: number }>}
 */
export function collectPrecacheEntries(distDir, options = {}) {
  const basePath = resolvePagesBasePath({ PAGES_BASE_PATH: options.basePath ?? '/' });
  const entries = listPrecachePaths(distDir).map((relativePath) => {
    const contents = readFileSync(join(distDir, ...relativePath.split('/')));
    return {
      url: `${basePath}${relativePath}`,
      sha256: sha256Hex(contents),
      bytes: contents.byteLength,
    };
  });
  return normalizePrecacheEntries(entries);
}

/**
 * Build the canonical text hashed into the cache name.
 *
 * One line per entry: the dist-relative URL, a tab, the content sha256 and a
 * newline. Sorting makes the result independent of the caller's entry order;
 * absolute paths and mtimes are not part of an entry, so neither can leak in.
 *
 * @param {ReadonlyArray<{ url: string, sha256: string, bytes: number }>} entries
 * @returns {string}
 */
function canonicalManifest(entries) {
  return normalizePrecacheEntries(entries)
    .map(({ url, sha256 }) => `${url}\t${sha256}\n`)
    .join('');
}

/**
 * Derive the content-addressed cache name from a precache manifest.
 *
 * @param {ReadonlyArray<{ url: string, sha256: string, bytes: number }>} entries
 * @returns {string} `playground-arcade-` plus 12 lower-case hex characters
 */
export function computeCacheName(entries) {
  const hash = sha256Hex(canonicalManifest(entries)).slice(0, CACHE_NAME_HASH_LENGTH);
  return `${CACHE_NAME_PREFIX}${hash}`;
}

/**
 * Render the byte-stable `dist/pwa-build.json` payload.
 *
 * `precache` accepts either the URLs themselves or the entries produced by
 * `collectPrecacheEntries`, so the generator does not need a second mapping
 * step. The payload keeps the documented key order and ends with a newline;
 * rendering the same input twice produces identical bytes.
 *
 * @param {{ cacheName: string, precache: ReadonlyArray<string | { url: string }> }} options
 * @returns {string}
 */
export function renderPwaBuildInfo({ cacheName, precache }) {
  const urls = precache.map((entry) => (typeof entry === 'string' ? entry : entry.url));
  const payload = {
    version: PWA_BUILD_INFO_VERSION,
    cacheName,
    precache: urls,
    fileCount: urls.length,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}
