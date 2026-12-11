#!/usr/bin/env node
/**
 * Verify the generated offline PWA artifacts in a built `dist/` directory
 * (Issue #869) and the installable shell around them (Issue #871).
 *
 * The generator writes `dist/pwa-build.json` and `dist/sw.js` from the pure
 * helpers in `scripts/lib/pwa-build.mjs`. This checker re-scans the same
 * directory and fails when the two ever drift apart:
 *
 * - `pwa-build.json.precache` must be exactly the current scan, sorted and
 *   without duplicates;
 * - `pwa-build.json.fileCount` must be the number of precache entries;
 * - `pwa-build.json.cacheName` must equal `computeCacheName` of the current
 *   scan;
 * - `sw.js` must contain no unreplaced `__PWA_` template placeholder.
 *
 * The same pass pins the installable shell:
 *
 * - `dist/manifest.webmanifest` is legal JSON with the name fields, fixed
 *   zh-CN / standalone / `#070b14` values, `start_url` and `scope` resolving to
 *   the deployment base, and the 192, 512 and maskable 512 PNG icons resolving
 *   inside that base; absolute and protocol-relative URLs are reported as
 *   off-site instead of being trusted by their pathname;
 * - `dist/icons/icon-192.png`, `icon-512.png` and `icon-512-maskable.png` are
 *   PNGs whose signature and IHDR dimensions match their names;
 * - `dist/index.html` links the manifest and the apple touch icon and carries
 *   both apple-mobile-web-app meta tags;
 * - `src/app/pwa.ts`, read from the current working directory, registers a
 *   relative service worker path that resolves to `<base>sw.js` and carries no
 *   off-site origin.
 *
 * The deployment base defaults to `PAGES_BASE_PATH` (the GitHub Pages build
 * passes `/playground/`) and falls back to `/`. URL references are resolved
 * through the shared `resolvePagesUrl` contract in
 * `scripts/lib/pages-deploy.mjs`, which keeps whether a reference carried its
 * own origin. The checker only reads files: it never rewrites the build output.
 * It is wired into `npm run check:pwa`, and the options stay limited to
 * `--dist` and `--base` for fixture-driven tests.
 *
 * Usage: node scripts/check-pwa.mjs [--dist <dir>] [--base <path>]
 *
 * Exit codes: 0 artifacts agree, 1 drift / missing artifact, 2 usage error.
 */

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  resolvePagesBasePath,
  resolvePagesUrl,
  PagesDeployError,
} from './lib/pages-deploy.mjs';
import { collectPrecacheEntries, computeCacheName } from './lib/pwa-build.mjs';

const DEFAULT_DIST = 'dist';
const PLACEHOLDER_PATTERN = /__PWA_[A-Za-z0-9_]*/g;

/** Built shell files and the source file that owns the registration path. */
const SHELL_MANIFEST_FILE = 'manifest.webmanifest';
const SHELL_INDEX_FILE = 'index.html';
const SHELL_SOURCE_FILE = 'src/app/pwa.ts';

/** Non-empty strings every installable manifest must declare. */
const SHELL_MANIFEST_NAME_FIELDS = ['name', 'short_name', 'description'];

/** Fixed install fields of the manifest and the values the shell ships. */
const SHELL_MANIFEST_FIELDS = [
  ['lang', 'zh-CN'],
  ['display', 'standalone'],
  ['background_color', '#070b14'],
  ['theme_color', '#070b14'],
];

/** Manifest fields that must resolve to the deployment base itself. */
const SHELL_MANIFEST_BASE_FIELDS = ['start_url', 'scope'];

/** Icons the manifest must declare and `dist/icons/` must contain. */
const SHELL_ICONS = [
  { src: 'icons/icon-192.png', sizes: '192x192', purpose: 'any', size: 192 },
  { src: 'icons/icon-512.png', sizes: '512x512', purpose: 'any', size: 512 },
  { src: 'icons/icon-512-maskable.png', sizes: '512x512', purpose: 'maskable', size: 512 },
];

/** First eight bytes of every PNG file. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** `<head>` markers the installable shell's index must carry. */
const SHELL_INDEX_MARKERS = [
  {
    pattern: /<link\b[^>]*\brel\s*=\s*["']manifest["']/i,
    message: 'missing <link rel="manifest">',
  },
  {
    pattern: /<link\b[^>]*\brel\s*=\s*["']apple-touch-icon["']/i,
    message: 'missing <link rel="apple-touch-icon">',
  },
  {
    pattern: /<meta\b[^>]*\bname\s*=\s*["']apple-mobile-web-app-capable["']/i,
    message: 'missing <meta name="apple-mobile-web-app-capable">',
  },
  {
    pattern: /<meta\b[^>]*\bname\s*=\s*["']apple-mobile-web-app-status-bar-style["']/i,
    message: 'missing <meta name="apple-mobile-web-app-status-bar-style">',
  },
];

/** A `serviceWorker.register(...)` call, matched without the argument. */
const SERVICE_WORKER_REGISTER_PATTERN = /serviceWorker\s*\.\s*register\s*\(/g;

/** The string literal that must immediately start the `register` argument. */
const SERVICE_WORKER_PATH_PATTERN = /^\s*(['"])([^'"]*)\1/;

const USAGE = `Usage: node scripts/check-pwa.mjs [--dist <dir>] [--base <path>]

Verify that <dir>/pwa-build.json matches a fresh scan of <dir>, that
<dir>/sw.js contains no unreplaced __PWA_ placeholders, and that the
installable shell (manifest, icons, index wiring and src/app/pwa.ts
registration) is complete.

Options:
  --dist <dir>   built output directory to check (default: ./dist)
  --base <path>  deployment base path (default: PAGES_BASE_PATH or /)
  -h, --help     show this help

Exit codes: 0 artifacts agree, 1 drift / missing artifact, 2 usage error.`;

/** Invalid command-line usage; reported with exit code 2. */
class UsageError extends Error {}

/** A check could not even be attempted, for example an unreadable directory. */
class CheckError extends Error {}

/**
 * Normalize one `--base` value through the Pages deployment contract, turning a
 * contract rejection into a usage error.
 *
 * @param {string} value
 * @returns {string}
 */
function parseBase(value) {
  try {
    return resolvePagesBasePath({ PAGES_BASE_PATH: value });
  } catch (error) {
    throw new UsageError(`--base ${describeError(error)}`);
  }
}

/**
 * Parse `--dist <dir>` / `--dist=<dir>`, `--base <path>` / `--base=<path>` and
 * `-h` / `--help`.
 *
 * `base` stays `null` when `--base` is absent so the checker can fall back to
 * `PAGES_BASE_PATH` in `main`.
 *
 * @param {string[]} argv
 * @returns {{ help: boolean, dist: string, base: string | null }}
 */
function parseArgs(argv) {
  const options = { help: false, dist: DEFAULT_DIST, base: null };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '-h' || argument === '--help') {
      options.help = true;
      continue;
    }
    if (argument === '--dist') {
      const value = argv[index + 1];
      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new UsageError('--dist needs a directory path');
      }
      options.dist = value;
      index += 1;
      continue;
    }
    if (argument.startsWith('--dist=')) {
      const value = argument.slice('--dist='.length);
      if (value === '' || value.startsWith('-')) {
        throw new UsageError('--dist needs a directory path');
      }
      options.dist = value;
      continue;
    }
    if (argument === '--base') {
      const value = argv[index + 1];
      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new UsageError('--base needs a deployment path');
      }
      options.base = parseBase(value);
      index += 1;
      continue;
    }
    if (argument.startsWith('--base=')) {
      const value = argument.slice('--base='.length);
      if (value === '' || value.startsWith('-')) {
        throw new UsageError('--base needs a deployment path');
      }
      options.base = parseBase(value);
      continue;
    }
    throw new UsageError(`unknown option: ${argument}`);
  }

  return options;
}

/**
 * Read a text file, turning a filesystem error into one reported difference.
 *
 * @param {string} path
 * @returns {string}
 */
function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      throw new CheckError(`${path} is missing`);
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new CheckError(`cannot read ${path}: ${detail}`);
  }
}

/**
 * Read a binary file, turning a filesystem error into one reported difference.
 *
 * @param {string} path
 * @returns {Buffer}
 */
function readBinary(path) {
  try {
    return readFileSync(path);
  } catch (error) {
    if (error instanceof Error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      throw new CheckError(`${path} is missing`);
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new CheckError(`cannot read ${path}: ${detail}`);
  }
}

/** One-line description of an unknown thrown value. */
function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether one resolved pathname stays inside the deployment base.
 *
 * The base itself, with or without its trailing slash, counts as inside.
 *
 * @param {string} basePath
 * @param {string} pathname
 * @returns {boolean}
 */
function isUnderBase(basePath, pathname) {
  if (pathname === basePath) {
    return true;
  }
  if (basePath !== '/' && pathname === basePath.slice(0, -1)) {
    return true;
  }
  return pathname.startsWith(basePath);
}

/**
 * Compare the manifest's precache list with the fresh scan.
 *
 * Both lists are URL-only. The scan is already sorted and deduplicated, so a
 * matching set that is not sorted is also reported: the manifest contract
 * fixes the order, not just the membership.
 *
 * @param {string[]} reported
 * @param {string[]} expected
 * @param {string} label
 * @returns {string[]} one message per difference
 */
function comparePrecache(reported, expected, label) {
  const failures = [];
  const reportedSet = new Set(reported);
  const expectedSet = new Set(expected);

  const duplicates = new Set();
  const seen = new Set();
  for (const url of reported) {
    if (seen.has(url)) {
      duplicates.add(url);
    } else {
      seen.add(url);
    }
  }
  for (const url of duplicates) {
    failures.push(`${label}: precache lists ${url} more than once`);
  }

  for (const url of expected) {
    if (!reportedSet.has(url)) {
      failures.push(`${label}: precache is missing ${url}`);
    }
  }
  for (const url of new Set(reported)) {
    if (!expectedSet.has(url)) {
      failures.push(`${label}: precache lists ${url}, which is not in the current dist scan`);
    }
  }

  if (duplicates.size === 0 && failures.length === 0) {
    for (let index = 1; index < reported.length; index += 1) {
      if (reported[index - 1] > reported[index]) {
        failures.push(
          `${label}: precache is not sorted (${reported[index - 1]} is listed before ${reported[index]})`,
        );
        break;
      }
    }
  }

  return failures;
}

/**
 * Validate a parsed `pwa-build.json` payload against the fresh scan.
 *
 * @param {unknown} payload
 * @param {{ precache: string[], cacheName: string }} expected
 * @param {string} label
 * @returns {string[]}
 */
function checkManifest(payload, expected, label) {
  const failures = [];

  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return [`${label}: expected a JSON object`];
  }

  const manifest = /** @type {Record<string, unknown>} */ (payload);

  if (!Array.isArray(manifest.precache)) {
    failures.push(`${label}: precache must be an array of URLs`);
  } else if (!manifest.precache.every((url) => typeof url === 'string')) {
    failures.push(`${label}: precache must only contain URL strings`);
  } else {
    const precache = /** @type {string[]} */ (manifest.precache);
    failures.push(...comparePrecache(precache, expected.precache, label));

    if (!Number.isInteger(manifest.fileCount)) {
      failures.push(`${label}: fileCount must be an integer, found ${JSON.stringify(manifest.fileCount)}`);
    } else if (manifest.fileCount !== precache.length) {
      failures.push(
        `${label}: fileCount is ${String(manifest.fileCount)}, but precache has ${precache.length} entries`,
      );
    }
  }

  if (typeof manifest.cacheName !== 'string') {
    failures.push(`${label}: cacheName must be a string`);
  } else if (manifest.cacheName !== expected.cacheName) {
    failures.push(
      `${label}: cacheName is "${manifest.cacheName}", but the current dist scan computes "${expected.cacheName}"`,
    );
  }

  return failures;
}

/**
 * Validate `sw.js`: generated code must not carry template placeholders.
 *
 * @param {string} source
 * @param {string} label
 * @returns {string[]}
 */
function checkServiceWorker(source, label) {
  const placeholders = [...new Set(source.match(PLACEHOLDER_PATTERN) ?? [])];
  if (placeholders.length === 0) {
    return [];
  }
  return [
    `${label}: contains unreplaced placeholder${placeholders.length === 1 ? '' : 's'} ${placeholders.join(', ')}`,
  ];
}

/**
 * Whether one manifest icon entry satisfies an expected shell icon.
 *
 * The icon `src` is resolved against the deployment base, so the shipped
 * relative `icons/icon-192.png` and an explicit `/playground/icons/icon-192.png`
 * both match the same shell icon while a root-absolute icon that escapes a
 * non-root base falls outside it. An off-site reference never satisfies the
 * shell contract, even when its pathname happens to match: the manifest must
 * serve the icon from the same deployment. `purpose` may be omitted because
 * the web app manifest defaults it to `any`; a maskable icon must name the
 * `maskable` token explicitly.
 *
 * @param {unknown} icon
 * @param {{ src: string, sizes: string, purpose: string }} spec
 * @param {string} basePath
 * @returns {boolean}
 */
function isShellIcon(icon, spec, basePath) {
  if (icon === null || typeof icon !== 'object' || Array.isArray(icon)) {
    return false;
  }
  const candidate = /** @type {Record<string, unknown>} */ (icon);
  if (
    typeof candidate.src !== 'string' ||
    candidate.sizes !== spec.sizes ||
    candidate.type !== 'image/png'
  ) {
    return false;
  }
  let resolved;
  try {
    resolved = resolvePagesUrl(basePath, candidate.src.trim());
  } catch {
    return false;
  }
  if (resolved.external || resolved.pathname !== `${basePath}${spec.src}`) {
    return false;
  }
  const purposes =
    typeof candidate.purpose === 'string' ? candidate.purpose.split(/\s+/).filter(Boolean) : [];
  if (spec.purpose === 'maskable') {
    return purposes.includes('maskable');
  }
  return purposes.length === 0 || purposes.includes('any');
}

/**
 * Format the origin clause of an off-site failure message.
 *
 * A scheme-only reference resolved on the synthetic origin and an opaque URI
 * have no origin to name; the clause is omitted so the internal resolution
 * origin never reaches the CLI output.
 *
 * @param {string} origin
 * @returns {string} parenthesized origin clause, or the empty string
 */
function describeOffSiteOrigin(origin) {
  return origin === '' ? '' : ` (origin "${origin}")`;
}

/**
 * Validate one base-relative manifest URL field.
 *
 * `start_url` and `scope` must resolve to the deployment base itself; an
 * absolute or protocol-relative value is reported as an off-site reference even
 * when its pathname stays below the base, and a URL that escapes the base or
 * points at a different directory is reported too.
 *
 * @param {Record<string, unknown>} manifest
 * @param {string} field
 * @param {string} basePath
 * @param {string} label
 * @param {string[]} failures
 */
function checkManifestBaseField(manifest, field, basePath, label, failures) {
  const value = manifest[field];
  if (typeof value !== 'string' || value.trim() === '') {
    failures.push(`${label}: ${field} must be a non-empty string`);
    return;
  }

  let resolved;
  try {
    resolved = resolvePagesUrl(basePath, value.trim());
  } catch {
    failures.push(`${label}: ${field} "${value}" is not a valid URL`);
    return;
  }
  if (resolved.external) {
    failures.push(
      `${label}: ${field} "${value}" is an off-site URL${describeOffSiteOrigin(resolved.origin)}; manifest URLs must be relative or root-relative within "${basePath}"`,
    );
    return;
  }
  const { pathname } = resolved;
  if (!isUnderBase(basePath, pathname)) {
    failures.push(
      `${label}: ${field} "${value}" resolves to "${pathname}", outside the Pages base "${basePath}"`,
    );
    return;
  }
  if (pathname !== basePath && `${pathname}/` !== basePath) {
    failures.push(
      `${label}: ${field} "${value}" resolves to "${pathname}", expected the Pages base "${basePath}"`,
    );
  }
}

/**
 * Validate the install fields and icon list of a parsed manifest.
 *
 * @param {unknown} payload
 * @param {string} label
 * @param {string} basePath
 * @returns {string[]}
 */
function checkWebManifest(payload, label, basePath) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return [`${label}: expected a JSON object`];
  }

  const manifest = /** @type {Record<string, unknown>} */ (payload);
  const failures = [];

  for (const field of SHELL_MANIFEST_NAME_FIELDS) {
    const value = manifest[field];
    if (typeof value !== 'string' || value.trim() === '') {
      failures.push(`${label}: ${field} must be a non-empty string`);
    }
  }

  for (const [field, expected] of SHELL_MANIFEST_FIELDS) {
    if (manifest[field] !== expected) {
      failures.push(
        `${label}: ${field} must be "${expected}", found ${JSON.stringify(manifest[field])}`,
      );
    }
  }

  for (const field of SHELL_MANIFEST_BASE_FIELDS) {
    checkManifestBaseField(manifest, field, basePath, label, failures);
  }

  if (!Array.isArray(manifest.icons)) {
    failures.push(`${label}: icons must be an array`);
    return failures;
  }

  // Resolve every declared icon `src` first so an off-site reference is
  // reported as such, instead of only surfacing as a missing shell icon.
  manifest.icons.forEach((icon, index) => {
    if (icon === null || typeof icon !== 'object' || Array.isArray(icon)) {
      return;
    }
    const src = /** @type {Record<string, unknown>} */ (icon).src;
    if (typeof src !== 'string' || src.trim() === '') {
      return;
    }

    let resolved;
    try {
      resolved = resolvePagesUrl(basePath, src.trim());
    } catch {
      failures.push(`${label}: icons[${index}].src "${src}" is not a valid URL`);
      return;
    }
    if (resolved.external) {
      failures.push(
        `${label}: icons[${index}].src "${src}" is an off-site URL${describeOffSiteOrigin(resolved.origin)}; manifest URLs must be relative or root-relative within "${basePath}"`,
      );
      return;
    }
    if (!isUnderBase(basePath, resolved.pathname)) {
      failures.push(
        `${label}: icons[${index}].src "${src}" resolves to "${resolved.pathname}", outside the Pages base "${basePath}"`,
      );
    }
  });

  for (const spec of SHELL_ICONS) {
    if (!manifest.icons.some((icon) => isShellIcon(icon, spec, basePath))) {
      failures.push(`${label}: missing the ${spec.sizes} "${spec.purpose}" icon ${spec.src}`);
    }
  }

  return failures;
}

/**
 * Read and validate `dist/manifest.webmanifest`.
 *
 * @param {string} distPath
 * @param {string} basePath
 * @returns {string[]}
 */
function checkShellManifest(distPath, basePath) {
  const label = SHELL_MANIFEST_FILE;
  let payload;
  try {
    payload = JSON.parse(readText(join(distPath, SHELL_MANIFEST_FILE)));
  } catch (error) {
    if (error instanceof CheckError) {
      return [error.message];
    }
    return [`${label}: invalid JSON (${describeError(error)})`];
  }
  return checkWebManifest(payload, label, basePath);
}

/**
 * Validate one shell icon file: existence, PNG signature and IHDR dimensions.
 *
 * `spec.src` is base-relative, so the file lives at the same dist path for
 * every deployment base.
 *
 * @param {string} distPath
 * @param {{ src: string, size: number }} spec
 * @returns {string[]}
 */
function checkShellIcon(distPath, spec) {
  const label = spec.src.replace(/^\/+/, '');
  const path = join(distPath, ...label.split('/'));

  let contents;
  try {
    contents = readBinary(path);
  } catch (error) {
    return [describeError(error)];
  }

  if (contents.length < 24) {
    return [`${label}: is not a PNG (${contents.length} bytes)`];
  }
  if (!contents.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return [`${label}: invalid PNG signature`];
  }
  if (contents.subarray(12, 16).toString('latin1') !== 'IHDR') {
    return [`${label}: missing IHDR chunk`];
  }

  const width = contents.readUInt32BE(16);
  const height = contents.readUInt32BE(20);
  if (width !== spec.size || height !== spec.size) {
    return [`${label}: IHDR is ${width}x${height}, expected ${spec.size}x${spec.size}`];
  }

  return [];
}

/**
 * Validate the install `<head>` markers of `dist/index.html`.
 *
 * @param {string} distPath
 * @returns {string[]}
 */
function checkShellIndexHtml(distPath) {
  let source;
  try {
    source = readText(join(distPath, SHELL_INDEX_FILE));
  } catch (error) {
    return [describeError(error)];
  }

  const failures = [];
  for (const marker of SHELL_INDEX_MARKERS) {
    if (!marker.pattern.test(source)) {
      failures.push(`${SHELL_INDEX_FILE}: ${marker.message}`);
    }
  }
  return failures;
}

/**
 * Validate that `src/app/pwa.ts` registers the service worker inside the base.
 *
 * The registration must pass a string literal; a relative literal such as
 * `./sw.js` resolves against the page URL, which is the base directory under
 * hash routing, so the shipped source works for `/` and `/playground/` alike.
 * An absolute or protocol-relative literal is reported as an off-site
 * reference even when its pathname matches, because a cross-origin worker
 * registration would escape the deployment. The registration path is the only
 * thing this checker knows about the module; the source is read from the
 * current working directory, so a fixture can exercise it with a temporary
 * checkout.
 *
 * @param {string} shellSourcePath absolute path to `src/app/pwa.ts`
 * @param {string} basePath
 * @returns {string[]}
 */
function checkPwaRegistration(shellSourcePath, basePath) {
  const label = SHELL_SOURCE_FILE;
  const expected = `${basePath}sw.js`;
  let source;
  try {
    source = readText(shellSourcePath);
  } catch (error) {
    return [describeError(error)];
  }

  const matches = [...source.matchAll(SERVICE_WORKER_REGISTER_PATTERN)];
  if (matches.length === 0) {
    return [`${label}: does not call navigator.serviceWorker.register() for the service worker`];
  }

  const failures = [];
  for (const match of matches) {
    const argument = SERVICE_WORKER_PATH_PATTERN.exec(
      source.slice((match.index ?? 0) + match[0].length),
    );
    if (argument === null) {
      failures.push(`${label}: service worker registration must pass a string literal path`);
      continue;
    }

    const literal = argument[2];
    let resolved;
    try {
      resolved = resolvePagesUrl(basePath, literal);
    } catch {
      failures.push(`${label}: registration path "${literal}" is not a valid URL`);
      continue;
    }
    if (resolved.external) {
      failures.push(
        `${label}: registration path "${literal}" is an off-site URL${describeOffSiteOrigin(resolved.origin)}; the service worker must be registered within "${basePath}"`,
      );
      continue;
    }
    if (resolved.pathname !== expected) {
      failures.push(
        `${label}: registers "${literal}" (resolves to "${resolved.pathname}"), expected "${expected}"`,
      );
    }
  }
  return failures;
}

/**
 * Run every check against one dist directory and collect the differences.
 *
 * @param {string} distDir
 * @param {string} shellSourcePath absolute path to `src/app/pwa.ts`
 * @param {string} basePath normalized deployment base
 * @returns {string[]} failures; an empty list means the artifacts agree
 */
function verifyDist(distDir, shellSourcePath, basePath) {
  const distPath = resolve(distDir);
  let entries;
  try {
    entries = collectPrecacheEntries(distPath, { basePath });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CheckError(`cannot scan ${distPath}: ${detail}`);
  }

  const expected = {
    precache: entries.map((entry) => entry.url),
    cacheName: computeCacheName(entries),
  };

  const failures = [];

  const manifestPath = join(distPath, 'pwa-build.json');
  try {
    const manifest = JSON.parse(readText(manifestPath));
    failures.push(...checkManifest(manifest, expected, 'pwa-build.json'));
  } catch (error) {
    if (error instanceof CheckError) {
      failures.push(error.message);
    } else {
      const detail = error instanceof Error ? error.message : String(error);
      failures.push(`pwa-build.json: invalid JSON (${detail})`);
    }
  }

  const serviceWorkerPath = join(distPath, 'sw.js');
  try {
    failures.push(...checkServiceWorker(readText(serviceWorkerPath), 'sw.js'));
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }

  failures.push(...checkShellManifest(distPath, basePath));
  for (const spec of SHELL_ICONS) {
    failures.push(...checkShellIcon(distPath, spec));
  }
  failures.push(...checkShellIndexHtml(distPath));
  failures.push(...checkPwaRegistration(shellSourcePath, basePath));

  return failures;
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`PWA check failed: ${error.message}`);
      console.error(USAGE);
      return 2;
    }
    throw error;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  let basePath;
  try {
    basePath = options.base ?? resolvePagesBasePath();
  } catch (error) {
    if (error instanceof PagesDeployError) {
      console.error(`PWA check failed: ${error.message}`);
      return 1;
    }
    throw error;
  }

  let failures;
  try {
    failures = verifyDist(options.dist, resolve(SHELL_SOURCE_FILE), basePath);
  } catch (error) {
    if (error instanceof CheckError) {
      console.error('PWA check failed:');
      console.error(`  - ${error.message}`);
      return 1;
    }
    throw error;
  }

  if (failures.length > 0) {
    console.error('PWA check failed:');
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    return 1;
  }

  console.log('PWA check OK');
  return 0;
}

process.exitCode = main(process.argv.slice(2));
