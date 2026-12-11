/**
 * GitHub Pages deployment contract for the static `dist/` build (Issue #1049,
 * work0-t1).
 *
 * The site is published below `https://yeahdongcn-mk2.github.io/playground/`,
 * so every URL that the built shell, the offline precache and the web app
 * manifest emit must stay inside that one base path. This module owns the
 * contract and the read-only validation; it does not change the Vite base, the
 * PWA generator or the Pages workflow. Later tasks reuse the constants and
 * helper through the sibling `pages-deploy.d.mts` declarations.
 *
 * Contract:
 *
 * - `PAGES_BASE_PATH` / `PAGES_SITE_URL` are the single source of truth for the
 *   deployment path and the public site URL.
 * - `resolvePagesBasePath(env)` reads `PAGES_BASE_PATH` from an environment
 *   object, falls back to `/` for a missing or blank value, adds the leading and
 *   trailing slash, and rejects absolute URLs, protocol-relative paths, query
 *   strings, fragments, backslashes, empty path segments and `.` / `..`
 *   segments (including their percent-encoded forms).
 * - `resolvePagesUrl(basePath, value)` resolves one build-output URL reference
 *   and keeps how it was written: `{ pathname, origin, external }`. A reference
 *   that carries its own scheme (`https:`, `data:`, ...) or starts with `//`
 *   has `external: true`, even when its pathname happens to stay below the
 *   base; relative and root-relative references stay on the deployment origin
 *   and have `external: false`. An external reference only reports a real
 *   off-site origin; when it names none (`https:evil.example/...` is resolved
 *   by WHATWG as a same-scheme relative reference, and an opaque `data:` URI
 *   has no origin at all) `origin` is the empty string, never the synthetic
 *   resolution origin.
 * - `checkPagesDist(distDir, { basePath })` validates a built directory and
 *   returns `{ ok, basePath, distPath, failures }`. It never writes files.
 *
 * The manifest and precache checks only accept relative or root-relative URLs
 * and report an off-site reference as its own failure. `index.html` keeps the
 * older contract: absolute URLs, protocol-relative URLs and `data:` URIs are
 * external resources that are not part of the deployed tree, so they are
 * ignored rather than resolved.
 *
 * The checker is deliberately not wired into the default build in this task:
 * the current Vite/PWA output still uses a `/` base, and changing it belongs to
 * the follow-up tasks that consume this contract.
 */

import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Base path of the published GitHub Pages site. */
export const PAGES_BASE_PATH = '/playground/';

/** Public URL of the published GitHub Pages site. */
export const PAGES_SITE_URL = 'https://yeahdongcn-mk2.github.io/playground/';

/** Environment variable that overrides the deployment base path. */
export const PAGES_BASE_PATH_ENV = 'PAGES_BASE_PATH';

/** Synthetic origin used only to resolve URLs; never fetched or printed. */
const RESOLUTION_ORIGIN = 'https://pages.invalid';

/** Generated service worker placeholders that must be replaced at build time. */
const PLACEHOLDER_PATTERN = /__PWA_[A-Za-z0-9_]*/g;

/**
 * One `src` / `href` attribute value of the built index document.
 *
 * Attributes always follow whitespace in an HTML tag, so anchoring on `\s`
 * keeps `data-src` / `srcset` out of the scan.
 */
const ATTRIBUTE_PATTERN = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

/** A URI scheme such as `https:`, `data:` or `mailto:`. */
const SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/** Thrown for an invalid deployment base or an unusable checker argument. */
export class PagesDeployError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PagesDeployError';
  }
}

/**
 * Normalize one base path candidate.
 *
 * The returned value always starts and ends with `/`; a blank candidate is the
 * site root. Everything that would escape the base or turn it into a URL is
 * rejected instead of being silently normalized.
 *
 * @param {string} raw
 * @param {string} label
 * @returns {string}
 */
function normalizeBasePath(raw, label) {
  if (typeof raw !== 'string') {
    throw new PagesDeployError(`${label} must be a string`);
  }

  const value = raw.trim();
  if (value === '') {
    return '/';
  }
  if (SCHEME_PATTERN.test(value)) {
    throw new PagesDeployError(`${label} must be a path, not an absolute URL: ${raw}`);
  }
  if (value.startsWith('//')) {
    throw new PagesDeployError(`${label} must not be a protocol-relative URL: ${raw}`);
  }
  if (value.includes('\\')) {
    throw new PagesDeployError(`${label} must not contain backslashes: ${raw}`);
  }
  if (/\s/.test(value)) {
    throw new PagesDeployError(`${label} must not contain whitespace: ${raw}`);
  }
  if (value.includes('?') || value.includes('#')) {
    throw new PagesDeployError(
      `${label} must not carry a query string or fragment: ${raw}`,
    );
  }

  let path = value;
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  if (!path.endsWith('/')) {
    path = `${path}/`;
  }
  if (path.includes('//')) {
    throw new PagesDeployError(`${label} must not contain empty path segments: ${raw}`);
  }

  for (const segment of path.split('/')) {
    if (segment === '') {
      continue;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new PagesDeployError(`${label} contains invalid percent-encoding: ${raw}`);
    }
    if (decoded === '.' || decoded === '..') {
      throw new PagesDeployError(
        `${label} must not contain "." or ".." path segments: ${raw}`,
      );
    }
  }

  return path;
}

/**
 * Resolve the deployment base path from an environment object.
 *
 * `PAGES_BASE_PATH` is read from `env` (default `process.env`). A missing or
 * blank value means the site is served from the domain root, `/`.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolvePagesBasePath(env = process.env) {
  const raw = env?.[PAGES_BASE_PATH_ENV] ?? '';
  return normalizeBasePath(raw, PAGES_BASE_PATH_ENV);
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
 * Resolve one URL reference against the deployment base.
 *
 * Relative references (`assets/app.js`), root-relative references
 * (`/playground/x.js`) and absolute URLs all go through WHATWG URL resolution,
 * so `..` cannot be mistaken for a path inside the base. Unlike a bare
 * pathname, the result preserves whether the reference carried its own origin:
 * relative and root-relative references stay on the synthetic resolution
 * origin and are not external, while anything with a scheme (`https:`,
 * `data:`, ...) or a protocol-relative `//host/...` prefix is marked external
 * even when its pathname happens to stay below the base. That is what lets the
 * manifest and precache checks reject off-site entries instead of trusting the
 * pathname alone; `index.html` still ignores external references before
 * resolving them.
 *
 * `origin` is the printable origin. Relative and root-relative references keep
 * the synthetic resolution origin. An external reference reports the real
 * off-site origin it names; when it names none, or when it resolves onto the
 * synthetic origin (a scheme-only reference such as `https:evil.example/...`,
 * an opaque `data:` URI, or the synthetic host itself), it reports `''`
 * instead so callers never print the internal origin.
 *
 * @param {string} basePath deployment base path (normalized or raw)
 * @param {string} value URL reference from the build output
 * @returns {{
 *   pathname: string,
 *   origin: string,
 *   external: boolean,
 * }} the resolved pathname, the named off-site origin (empty when there is
 *   none) and whether the reference is off-site
 */
export function resolvePagesUrl(basePath, value) {
  if (typeof value !== 'string') {
    throw new PagesDeployError('URL reference must be a string');
  }
  const normalizedBase = normalizeBasePath(basePath, 'basePath');
  const reference = value.trim();
  const resolved = new URL(reference, `${RESOLUTION_ORIGIN}${normalizedBase}`);
  // WHATWG URL parsing strips ASCII tabs/newlines and leading C0 controls
  // before resolving and treats backslashes as slashes for special schemes, so
  // classify the same normalized text: `ht\ttps:` or a NUL-prefixed `//host`
  // must not hide the off-site origin.
  let probeStart = 0;
  while (probeStart < reference.length && reference.charCodeAt(probeStart) <= 0x20) {
    probeStart += 1;
  }
  const probe = reference
    .slice(probeStart)
    .replaceAll('\t', '')
    .replaceAll('\n', '')
    .replaceAll('\r', '')
    .replaceAll('\\', '/');
  const external =
    SCHEME_PATTERN.test(probe) ||
    probe.startsWith('//') ||
    resolved.origin !== RESOLUTION_ORIGIN;
  // Whether a reference is off-site and which origin it names are separate
  // facts: a scheme-only same-scheme reference resolves on RESOLUTION_ORIGIN
  // and an opaque URI serializes its origin as 'null'. Neither names a real
  // origin, so report an empty one instead of leaking the synthetic origin.
  const namedOrigin =
    resolved.origin === RESOLUTION_ORIGIN || resolved.origin === 'null'
      ? ''
      : resolved.origin;
  return {
    pathname: resolved.pathname,
    origin: external ? namedOrigin : RESOLUTION_ORIGIN,
    external,
  };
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
 * Convert a pathname already known to be under the base into a dist-relative
 * path.
 *
 * @param {string} basePath
 * @param {string} pathname
 * @returns {string} dist-relative path using `/` separators, or `''` for the
 *   base directory itself
 */
function baseRelativePath(basePath, pathname) {
  if (pathname === basePath) {
    return '';
  }
  if (basePath !== '/' && pathname === basePath.slice(0, -1)) {
    return '';
  }
  return pathname.slice(basePath.length);
}

/**
 * Decode one dist-relative URL path and reject traversal segments.
 *
 * `%2e%2e` survives WHATWG pathname normalization, so the decoded form is what
 * decides whether the entry may name a file inside `dist/`.
 *
 * @param {string} relativePath
 * @returns {string | null} decoded path, or `null` for an unusable one
 */
function decodeDistRelativePath(relativePath) {
  let decoded;
  try {
    decoded = decodeURIComponent(relativePath);
  } catch {
    return null;
  }
  const segments = decoded.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return null;
  }
  return decoded;
}

/**
 * Whether `path` is a regular file.
 *
 * @param {string} path
 * @returns {boolean}
 */
function isRegularFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Read a text file for a check, turning a missing file into one failure.
 *
 * @param {string} path
 * @param {string} label
 * @param {string[]} failures
 * @returns {string | null}
 */
function readCheckFile(path, label, failures) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`${label}: missing or unreadable (${detail})`);
    return null;
  }
}

/**
 * Validate the built `index.html`: every module script and public asset URL
 * must resolve inside the deployment base.
 *
 * External references (absolute URLs, protocol-relative URLs and `data:` URIs)
 * are not part of the deployed tree and are ignored. A backslash-containing
 * value is reported because browsers disagree on its normalization.
 *
 * @param {string} distPath
 * @param {string} basePath
 * @param {string[]} failures
 */
function checkIndexHtml(distPath, basePath, failures) {
  const label = 'index.html';
  const source = readCheckFile(join(distPath, label), label, failures);
  if (source === null) {
    return;
  }

  for (const match of source.matchAll(ATTRIBUTE_PATTERN)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (value === '' || value.startsWith('//') || SCHEME_PATTERN.test(value)) {
      continue;
    }
    if (value.includes('\\')) {
      failures.push(`${label}: URL "${value}" contains a backslash`);
      continue;
    }

    let pathname;
    try {
      pathname = resolvePagesUrl(basePath, value).pathname;
    } catch {
      failures.push(`${label}: URL "${value}" is not a valid URL`);
      continue;
    }
    if (!isUnderBase(basePath, pathname)) {
      failures.push(
        `${label}: URL "${value}" resolves to "${pathname}", outside the Pages base "${basePath}"`,
      );
    }
  }
}

/**
 * Validate `pwa-build.json`: the precache list must be non-empty, and every
 * entry must be inside the base and backed by a real file in `dist/`.
 *
 * @param {string} distPath
 * @param {string} basePath
 * @param {string[]} failures
 */
function checkPwaBuild(distPath, basePath, failures) {
  const label = 'pwa-build.json';
  const source = readCheckFile(join(distPath, label), label, failures);
  if (source === null) {
    return;
  }

  let payload;
  try {
    payload = JSON.parse(source);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`${label}: invalid JSON (${detail})`);
    return;
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    failures.push(`${label}: expected a JSON object`);
    return;
  }

  const precache = payload.precache;
  if (!Array.isArray(precache)) {
    failures.push(`${label}: precache must be an array of URLs`);
    return;
  }
  if (precache.length === 0) {
    failures.push(`${label}: precache must not be empty`);
    return;
  }

  precache.forEach((url, index) => {
    if (typeof url !== 'string') {
      failures.push(`${label}: precache[${index}] must be a URL string`);
      return;
    }

    let resolved;
    try {
      resolved = resolvePagesUrl(basePath, url);
    } catch {
      failures.push(`${label}: precache entry "${url}" is not a valid URL`);
      return;
    }
    if (resolved.external) {
      failures.push(
        `${label}: precache entry "${url}" is an off-site URL${describeOffSiteOrigin(resolved.origin)}; precache entries must be relative or root-relative within "${basePath}"`,
      );
      return;
    }
    if (!isUnderBase(basePath, resolved.pathname)) {
      failures.push(
        `${label}: precache entry "${url}" is outside the Pages base "${basePath}"`,
      );
      return;
    }

    const decoded = decodeDistRelativePath(baseRelativePath(basePath, resolved.pathname));
    if (decoded === null || decoded === '') {
      failures.push(`${label}: precache entry "${url}" does not name a file`);
      return;
    }
    if (!isRegularFile(join(distPath, ...decoded.split('/')))) {
      failures.push(`${label}: precache entry "${url}" has no file at "${decoded}"`);
    }
  });
}

/**
 * Validate one manifest URL field against the deployment base.
 *
 * @param {string} label
 * @param {string} field
 * @param {string} value
 * @param {string} basePath
 * @param {string[]} failures
 */
function checkManifestUrl(label, field, value, basePath, failures) {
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
  if (!isUnderBase(basePath, resolved.pathname)) {
    failures.push(
      `${label}: ${field} "${value}" resolves to "${resolved.pathname}", outside the Pages base "${basePath}"`,
    );
  }
}

/**
 * Validate `manifest.webmanifest`: `start_url`, `scope` and every icon `src`
 * must resolve inside the deployment base.
 *
 * @param {string} distPath
 * @param {string} basePath
 * @param {string[]} failures
 */
function checkWebManifest(distPath, basePath, failures) {
  const label = 'manifest.webmanifest';
  const source = readCheckFile(join(distPath, label), label, failures);
  if (source === null) {
    return;
  }

  let payload;
  try {
    payload = JSON.parse(source);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`${label}: invalid JSON (${detail})`);
    return;
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    failures.push(`${label}: expected a JSON object`);
    return;
  }

  checkManifestUrl(label, 'start_url', payload.start_url, basePath, failures);
  checkManifestUrl(label, 'scope', payload.scope, basePath, failures);

  const icons = payload.icons;
  if (!Array.isArray(icons)) {
    failures.push(`${label}: icons must be an array`);
    return;
  }
  icons.forEach((icon, index) => {
    if (icon === null || typeof icon !== 'object' || Array.isArray(icon)) {
      failures.push(`${label}: icons[${index}] must be an object`);
      return;
    }
    checkManifestUrl(label, `icons[${index}].src`, icon.src, basePath, failures);
  });
}

/**
 * Validate that the generated service worker has no unreplaced template
 * placeholder.
 *
 * @param {string} distPath
 * @param {string[]} failures
 */
function checkServiceWorker(distPath, failures) {
  const label = 'sw.js';
  const source = readCheckFile(join(distPath, label), label, failures);
  if (source === null) {
    return;
  }

  const placeholders = [...new Set(source.match(PLACEHOLDER_PATTERN) ?? [])];
  if (placeholders.length > 0) {
    failures.push(
      `${label}: contains unreplaced placeholder${placeholders.length === 1 ? '' : 's'} ${placeholders.join(', ')}`,
    );
  }
}

/**
 * Validate one built `dist/` directory against the Pages deployment contract.
 *
 * The check only reads files. `basePath` defaults to `PAGES_BASE_PATH`; pass a
 * normalized or raw path, for example `'playground'` or `'/playground/'`.
 *
 * @param {string} distDir
 * @param {{ basePath?: string }} [options]
 * @returns {{
 *   ok: boolean,
 *   basePath: string,
 *   distPath: string,
 *   failures: string[],
 * }}
 */
export function checkPagesDist(distDir, options = {}) {
  if (typeof distDir !== 'string' || distDir.trim() === '') {
    throw new PagesDeployError('distDir must be a non-empty path');
  }

  const basePath = normalizeBasePath(options.basePath ?? PAGES_BASE_PATH, 'basePath');
  const distPath = resolve(distDir);
  const failures = [];

  let stats;
  try {
    stats = statSync(distPath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`dist directory is missing or unreadable: ${distPath} (${detail})`);
    return { ok: false, basePath, distPath, failures };
  }
  if (!stats.isDirectory()) {
    failures.push(`dist path is not a directory: ${distPath}`);
    return { ok: false, basePath, distPath, failures };
  }

  checkIndexHtml(distPath, basePath, failures);
  checkPwaBuild(distPath, basePath, failures);
  checkWebManifest(distPath, basePath, failures);
  checkServiceWorker(distPath, failures);

  return { ok: failures.length === 0, basePath, distPath, failures };
}
