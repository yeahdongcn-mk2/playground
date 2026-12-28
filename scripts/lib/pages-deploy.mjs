/**
 * GitHub Pages deployment contract for the static `dist/` build (Issue #1049,
 * work0-t1).
 *
 * The site is published below `https://yeahdongcn-mk2.github.io/playground/`,
 * so every URL that the built shell, the offline precache and the web app
 * manifest emit must stay inside that one base path. This module owns the
 * contract and the read-only validation; its constants and helpers are
 * imported by `vite.config.ts` and `scripts/check-pages-build.mjs`, and
 * `pages-deploy.d.mts` types the public surface.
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
 *   Every generated HTML document under `dist/` is checked, from the required
 *   root `index.html` to nested documents such as `playbook/index.html`:
 *   each `src` / `href` attribute must resolve inside the deployment base, and
 *   a failure names both the dist-relative file path and the concrete URL.
 *   Relative references are resolved against the document's own directory so
 *   a nested page keeps the browser's URL semantics.
 * - The social preview contract (Issue #1060, work0-t1) keeps the Open Graph
 *   and Twitter Card image URL absolute. `index.html` carries
 *   `SITE_URL_PLACEHOLDER` and `SOCIAL_PREVIEW_URL_PLACEHOLDER` in its
 *   `og:url`, `og:image` and `twitter:image` tags, and `vite.config.ts`
 *   replaces both in its `transformIndexHtml` hook for `vite` and `vite build`
 *   with `PAGES_SITE_URL` and `resolveSocialPreviewUrl(siteUrl)`.
 *   `resolveSocialPreviewUrl(siteUrl)` resolves `<site>/social-preview.png`
 *   from an absolute http(s) site URL, and `checkSocialPreviewHtml(html)` /
 *   `checkSocialPreviewDist(distDir)` validate the meta tags and the built
 *   1200x630 PNG. `scripts/check-pages-build.mjs` runs `checkPagesDist` and
 *   then `checkSocialPreviewDist` in one invocation and reports the failures of
 *   both.
 *
 * The manifest and precache checks only accept relative or root-relative URLs
 * and report an off-site reference as its own failure. For every checked HTML
 * document, absolute URLs, protocol-relative URLs and `data:` URIs are
 * external resources that are not part of the deployed tree, so they are
 * ignored rather than resolved; the root `index.html` keeps that behavior.
 *
 * `.github/workflows/deploy-pages.yml` builds with
 * `PAGES_BASE_PATH=/playground/` and then runs the checker with the same
 * variable before uploading `dist/`. Vite also takes its `base` from
 * `resolvePagesBasePath`, so the variable controls both the emitted asset URLs
 * and the base the checker validates. The default `npm run build` only runs
 * the type check, the Vite build and the PWA generator; the deploy workflow
 * runs the checker as a separate step.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Base path of the published GitHub Pages site. */
export const PAGES_BASE_PATH = '/playground/';

/** Public URL of the published GitHub Pages site. */
export const PAGES_SITE_URL = 'https://yeahdongcn-mk2.github.io/playground/';

/** Environment variable that overrides the deployment base path. */
export const PAGES_BASE_PATH_ENV = 'PAGES_BASE_PATH';

/** Build-time placeholder replaced with the absolute deployment site URL. */
export const SITE_URL_PLACEHOLDER = '%SITE_URL%';

/** Build-time placeholder replaced with the absolute social preview image URL. */
export const SOCIAL_PREVIEW_URL_PLACEHOLDER = '%SOCIAL_PREVIEW_URL%';

/** Dist-relative path of the committed social preview image. */
export const SOCIAL_PREVIEW_IMAGE_PATH = 'social-preview.png';

/**
 * Vite placeholder that must never survive into a built document next to the
 * social preview tags: a crawler would read it literally.
 */
const BASE_URL_PLACEHOLDER = '%BASE_URL%';

/** Pixel width every published social preview image must have. */
const SOCIAL_PREVIEW_WIDTH = 1200;

/** Pixel height every published social preview image must have. */
const SOCIAL_PREVIEW_HEIGHT = 630;

/** Twitter Card type that renders a large preview image. */
const SOCIAL_PREVIEW_TWITTER_CARD = 'summary_large_image';

/** The 8-byte signature every PNG file starts with. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Byte length of the IHDR chunk data (width, height, bit depth, ...). */
const PNG_IHDR_CHUNK_LENGTH = 13;

/** Offset of the IHDR data: 8-byte signature + 4-byte length + 4-byte type. */
const PNG_IHDR_DATA_OFFSET = PNG_SIGNATURE.length + 8;

/** Shortest buffer that still contains the IHDR width and height. */
const PNG_IHDR_MIN_BYTES = PNG_IHDR_DATA_OFFSET + 8;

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

/**
 * One `<meta>` tag; the tag pattern only ends at a `>` outside a quoted
 * attribute value, so copy such as `A > B` stays inside `content`.
 */
const META_TAG_PATTERN = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

/**
 * One quoted or unquoted attribute of a `<meta>` tag, keyed case-insensitively
 * later.
 */
const META_ATTRIBUTE_PATTERN =
  /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

/**
 * The comment-free `<head>` fragment of a document. HTML allows the optional
 * `</head>` end tag to be omitted, so the fragment also ends at `<body>` (or
 * the end of the document).
 */
const HEAD_PATTERN = /<head\b[^>]*>([\s\S]*?)(?:<\/head\s*>|<\/?body\b|$)/i;

/** HTML comments; a commented-out `<meta>` never satisfies the contract. */
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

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
 * Collect every HTML document under one built directory.
 *
 * Paths are dist-relative with `/` separators and sorted so the reported
 * failures stay deterministic. Nested documents such as `playbook/index.html`
 * are included next to the root `index.html`; unreadable subdirectories are
 * reported without hiding documents found elsewhere.
 *
 * @param {string} dirPath absolute directory to scan
 * @param {string} relativeDir dist-relative directory being scanned
 * @param {string[]} failures
 * @returns {string[]} dist-relative HTML document paths
 */
function collectHtmlDocuments(dirPath, relativeDir, failures) {
  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const label = relativeDir === '' ? 'dist' : relativeDir;
    failures.push(`${label}: directory is unreadable (${detail})`);
    return [];
  }

  const documents = [];
  const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of sorted) {
    const relativePath =
      relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) {
      documents.push(
        ...collectHtmlDocuments(join(dirPath, entry.name), relativePath, failures),
      );
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
      documents.push(relativePath);
    }
  }
  return documents;
}

/**
 * Base URL path used to resolve references written inside one HTML document.
 *
 * The root `index.html` resolves against the deployment base itself; a nested
 * document resolves relative references against its own directory, matching
 * how a browser resolves them.
 *
 * @param {string} basePath normalized deployment base path
 * @param {string} relativePath dist-relative HTML document path
 * @returns {string}
 */
function htmlDocumentBasePath(basePath, relativePath) {
  const slash = relativePath.lastIndexOf('/');
  return slash === -1 ? basePath : `${basePath}${relativePath.slice(0, slash + 1)}`;
}

/**
 * Validate one built HTML document: every `src` / `href` URL must resolve
 * inside the deployment base.
 *
 * External references (absolute URLs, protocol-relative URLs and `data:` URIs)
 * are not part of the deployed tree and are ignored. A backslash-containing
 * value is reported because browsers disagree on its normalization.
 *
 * @param {string} distPath
 * @param {string} relativePath dist-relative HTML document path
 * @param {string} basePath
 * @param {string[]} failures
 */
function checkHtmlDocument(distPath, relativePath, basePath, failures) {
  const label = relativePath;
  const source = readCheckFile(
    join(distPath, ...relativePath.split('/')),
    label,
    failures,
  );
  if (source === null) {
    return;
  }

  const documentBasePath = htmlDocumentBasePath(basePath, relativePath);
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
      pathname = resolvePagesUrl(documentBasePath, value).pathname;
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
 * Validate the root `index.html` and every other generated HTML document in
 * `dist/` (for example `playbook/index.html`).
 *
 * The root document is required: a missing `index.html` is reported through
 * the same read check as before. Every other HTML document found in the tree
 * is validated in place.
 *
 * @param {string} distPath
 * @param {string} basePath
 * @param {string[]} failures
 */
function checkHtmlDocuments(distPath, basePath, failures) {
  const documents = collectHtmlDocuments(distPath, '', failures);
  if (!documents.includes('index.html')) {
    checkHtmlDocument(distPath, 'index.html', basePath, failures);
  }
  for (const relativePath of documents) {
    checkHtmlDocument(distPath, relativePath, basePath, failures);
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
 * Whether a string contains an ASCII control character.
 *
 * A code-point loop is used instead of a character-class regex because linting
 * rejects control characters written inside a regular expression.
 *
 * @param {string} value
 * @returns {boolean}
 */
function hasControlCharacter(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validate and normalize one public site URL.
 *
 * Only an absolute http(s) URL is accepted. A protocol-relative reference, a
 * relative path, credentials, a query string (even a bare `?`), a fragment
 * (even a bare `#`), embedded whitespace / control characters and backslashes
 * are rejected instead of being silently dropped or normalized away, and the
 * pathname is normalized to end with exactly one `/` so the preview image URL
 * is deterministic.
 *
 * @param {string} siteUrl
 * @returns {string} normalized absolute URL, always ending with `/`
 */
function normalizeSiteUrl(siteUrl) {
  if (typeof siteUrl !== 'string') {
    throw new PagesDeployError('siteUrl must be a string');
  }
  const value = siteUrl.trim();
  if (value === '') {
    throw new PagesDeployError('siteUrl must be a non-empty URL');
  }
  if (value.startsWith('//')) {
    throw new PagesDeployError(
      `siteUrl must be an absolute URL, not a protocol-relative one: ${siteUrl}`,
    );
  }
  if (!/^https?:\/\//i.test(value)) {
    throw new PagesDeployError(`siteUrl must be an absolute http(s) URL: ${siteUrl}`);
  }
  if (value.includes('\\') || /\s/.test(value) || hasControlCharacter(value)) {
    throw new PagesDeployError(
      `siteUrl must not contain whitespace, control characters or backslashes: ${siteUrl}`,
    );
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new PagesDeployError(`siteUrl must be an absolute http(s) URL: ${siteUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new PagesDeployError(`siteUrl must use http or https: ${siteUrl}`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new PagesDeployError(`siteUrl must not carry credentials: ${siteUrl}`);
  }
  // WHATWG parses a bare `?` / `#` into an empty `search` / `hash`, so the
  // href is what distinguishes "no query or fragment" from an empty one.
  if (url.href.includes('?') || url.href.includes('#')) {
    throw new PagesDeployError(
      `siteUrl must not carry a query string or fragment: ${siteUrl}`,
    );
  }

  url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
  return url.href;
}

/**
 * Resolve the absolute URL of the published social preview image.
 *
 * The image lives at `<site>/social-preview.png`; the site URL defaults to
 * `PAGES_SITE_URL`, and a missing trailing slash is added before the WHATWG
 * resolution. Throws `PagesDeployError` for anything that is not an absolute
 * http(s) site URL without credentials, query or fragment.
 *
 * @param {string} [siteUrl]
 * @returns {string} absolute URL of the social preview image
 */
export function resolveSocialPreviewUrl(siteUrl = PAGES_SITE_URL) {
  const normalizedSiteUrl = normalizeSiteUrl(siteUrl);
  return new URL(SOCIAL_PREVIEW_IMAGE_PATH, normalizedSiteUrl).href;
}

/**
 * Extract the attributes of every `<meta>` tag in one HTML fragment.
 *
 * Attribute names are lowercased; values are kept as written because callers
 * compare or trim them.
 *
 * @param {string} html
 * @returns {Array<Record<string, string>>}
 */
function extractMetaTags(html) {
  const tags = [];
  for (const match of html.matchAll(META_TAG_PATTERN)) {
    /** @type {Record<string, string>} */
    const attributes = {};
    for (const attribute of match[0].matchAll(META_ATTRIBUTE_PATTERN)) {
      const key = attribute[1]?.toLowerCase();
      if (key === undefined) {
        continue;
      }
      // HTML parsers keep the first of two duplicate attributes; matching that
      // behavior keeps a checker and a crawler reading the same content.
      if (!Object.hasOwn(attributes, key)) {
        attributes[key] = attribute[2] ?? attribute[3] ?? attribute[4] ?? '';
      }
    }
    tags.push(attributes);
  }
  return tags;
}

/** Trimmed content values of every meta tag addressed by `attribute`/`key`. */
function metaContents(tags, attribute, key) {
  return tags
    .filter((tag) => tag[attribute] === key)
    .map((tag) => (tag.content ?? '').trim());
}

/**
 * Normalize one `og:url` value, turning an unusable URL into `null`.
 *
 * A trailing slash is optional in the document: both
 * `https://host/playground` and `https://host/playground/` name the site root.
 */
function tryNormalizeSiteUrl(value) {
  try {
    return normalizeSiteUrl(value);
  } catch {
    return null;
  }
}

/**
 * Validate the Open Graph and Twitter Card tags of one HTML document.
 *
 * The contract requires exactly one `og:image` and one `twitter:image`, both
 * equal to `resolveSocialPreviewUrl(siteUrl)`; one `og:url` equal to the
 * normalized `siteUrl`; and `twitter:card=summary_large_image`. A leftover
 * `%SITE_URL%`, `%SOCIAL_PREVIEW_URL%` or `%BASE_URL%` placeholder is reported
 * because a crawler would read it literally. Only meta tags inside `<head>`
 * count, and commented-out tags are ignored.
 *
 * The function is pure and returns one human-readable message per failed
 * requirement for any string document, an empty array when the document
 * satisfies the contract. A non-string `html` or an invalid `siteUrl` is a
 * caller error and throws `PagesDeployError`.
 *
 * Canonical attribute placement is part of the contract: `og:*` tags are read
 * from `property` and `twitter:*` tags from `name`.
 *
 * @param {string} html built document to check
 * @param {string} [siteUrl] absolute public site URL
 * @returns {string[]} human-readable failures, empty when valid
 */
export function checkSocialPreviewHtml(html, siteUrl = PAGES_SITE_URL) {
  if (typeof html !== 'string') {
    throw new PagesDeployError('html must be a string');
  }
  const normalizedSiteUrl = normalizeSiteUrl(siteUrl);
  const imageUrl = resolveSocialPreviewUrl(normalizedSiteUrl);
  const failures = [];

  for (const placeholder of [
    SITE_URL_PLACEHOLDER,
    SOCIAL_PREVIEW_URL_PLACEHOLDER,
    BASE_URL_PLACEHOLDER,
  ]) {
    if (html.includes(placeholder)) {
      failures.push(`unreplaced placeholder ${placeholder} remains in the document`);
    }
  }

  const head = HEAD_PATTERN.exec(html.replace(HTML_COMMENT_PATTERN, ''))?.[1];
  if (head === undefined) {
    failures.push('missing <head> element');
    return failures;
  }

  const tags = extractMetaTags(head);
  /** @type {Array<{
   *   key: string,
   *   attribute: string,
   *   label: string,
   *   matches: (value: string) => boolean,
   * }>} */
  const requiredTags = [
    {
      key: 'og:image',
      attribute: 'property',
      label: `the absolute social preview URL "${imageUrl}"`,
      matches: (value) => value === imageUrl,
    },
    {
      key: 'twitter:image',
      attribute: 'name',
      label: `the absolute social preview URL "${imageUrl}"`,
      matches: (value) => value === imageUrl,
    },
    {
      key: 'og:url',
      attribute: 'property',
      label: `the normalized site URL "${normalizedSiteUrl}"`,
      matches: (value) => tryNormalizeSiteUrl(value) === normalizedSiteUrl,
    },
    {
      key: 'twitter:card',
      attribute: 'name',
      label: `"${SOCIAL_PREVIEW_TWITTER_CARD}"`,
      matches: (value) => value === SOCIAL_PREVIEW_TWITTER_CARD,
    },
  ];

  for (const required of requiredTags) {
    const tagLabel = `<meta ${required.attribute}="${required.key}">`;
    const contents = metaContents(tags, required.attribute, required.key);
    if (contents.length === 0) {
      failures.push(`missing ${tagLabel}`);
      continue;
    }
    if (contents.length > 1) {
      failures.push(`duplicate ${tagLabel} (${contents.length} occurrences)`);
      continue;
    }
    const actual = contents[0] ?? '';
    if (!required.matches(actual)) {
      failures.push(`${tagLabel} must be ${required.label} (got "${actual}")`);
    }
  }

  return failures;
}

/**
 * Read the pixel size from raw PNG bytes.
 *
 * Only the 8-byte signature and the first IHDR chunk are inspected, so the
 * check needs no image decoder. A file truncated before the IHDR width and
 * height are complete is rejected, while later chunks are never loaded.
 *
 * @param {Uint8Array | ArrayBuffer} bytes
 * @returns {{ width: number, height: number }}
 */
export function readPngDimensions(bytes) {
  let buffer;
  if (Buffer.isBuffer(bytes)) {
    buffer = bytes;
  } else if (bytes instanceof Uint8Array) {
    buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } else if (bytes instanceof ArrayBuffer) {
    buffer = Buffer.from(bytes);
  } else {
    throw new PagesDeployError('PNG bytes must be a Buffer, Uint8Array or ArrayBuffer');
  }

  if (
    buffer.length < PNG_SIGNATURE.length ||
    !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    throw new PagesDeployError('not a PNG file (missing the 8-byte PNG signature)');
  }
  if (buffer.length < PNG_IHDR_MIN_BYTES) {
    throw new PagesDeployError(
      `truncated PNG file (${buffer.length} bytes cannot hold the IHDR width and height)`,
    );
  }

  const chunkLength = buffer.readUInt32BE(PNG_SIGNATURE.length);
  const chunkType = buffer.toString(
    'ascii',
    PNG_SIGNATURE.length + 4,
    PNG_SIGNATURE.length + 8,
  );
  if (chunkLength !== PNG_IHDR_CHUNK_LENGTH || chunkType !== 'IHDR') {
    throw new PagesDeployError(
      'invalid PNG file (the first chunk is not a 13-byte IHDR)',
    );
  }

  return {
    width: buffer.readUInt32BE(PNG_IHDR_DATA_OFFSET),
    height: buffer.readUInt32BE(PNG_IHDR_DATA_OFFSET + 4),
  };
}

/**
 * Validate the social preview contract of one built `dist/` directory.
 *
 * `dist/index.html` must satisfy `checkSocialPreviewHtml`, and
 * `dist/social-preview.png` must exist as a 1200x630 PNG whose signature and
 * IHDR are readable. The check only reads files; `siteUrl` defaults to
 * `PAGES_SITE_URL`. A missing or non-directory `distDir` is reported as one
 * failure, matching `checkPagesDist`.
 *
 * @param {string} distDir
 * @param {string} [siteUrl]
 * @returns {{ ok: boolean, distPath: string, failures: string[] }}
 */
export function checkSocialPreviewDist(distDir, siteUrl = PAGES_SITE_URL) {
  if (typeof distDir !== 'string' || distDir.trim() === '') {
    throw new PagesDeployError('distDir must be a non-empty path');
  }
  const normalizedSiteUrl = normalizeSiteUrl(siteUrl);
  const distPath = resolve(distDir);
  const failures = [];

  let stats;
  try {
    stats = statSync(distPath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      distPath,
      failures: [`dist directory is missing or unreadable: ${distPath} (${detail})`],
    };
  }
  if (!stats.isDirectory()) {
    return {
      ok: false,
      distPath,
      failures: [`dist path is not a directory: ${distPath}`],
    };
  }

  let indexSource;
  try {
    indexSource = readFileSync(join(distPath, 'index.html'), 'utf8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`index.html: missing or unreadable (${detail})`);
  }
  if (indexSource !== undefined) {
    failures.push(...checkSocialPreviewHtml(indexSource, normalizedSiteUrl));
  }

  let imageBytes;
  try {
    imageBytes = readFileSync(join(distPath, SOCIAL_PREVIEW_IMAGE_PATH));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`${SOCIAL_PREVIEW_IMAGE_PATH}: missing or unreadable (${detail})`);
  }
  if (imageBytes !== undefined) {
    let dimensions;
    try {
      dimensions = readPngDimensions(imageBytes);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      failures.push(`${SOCIAL_PREVIEW_IMAGE_PATH}: ${detail}`);
    }
    if (
      dimensions !== undefined &&
      (dimensions.width !== SOCIAL_PREVIEW_WIDTH ||
        dimensions.height !== SOCIAL_PREVIEW_HEIGHT)
    ) {
      failures.push(
        `${SOCIAL_PREVIEW_IMAGE_PATH}: expected ${SOCIAL_PREVIEW_WIDTH}x${SOCIAL_PREVIEW_HEIGHT} pixels, found ${dimensions.width}x${dimensions.height}`,
      );
    }
  }

  return { ok: failures.length === 0, distPath, failures };
}

/**
 * Validate one built `dist/` directory against the Pages deployment contract.
 *
 * Every generated HTML document under `dist/` (the root `index.html` and
 * nested documents such as `playbook/index.html`) is checked next to the
 * precache, manifest and service worker contracts. The check only reads files.
 * `basePath` defaults to `PAGES_BASE_PATH`; pass a normalized or raw path, for
 * example `'playground'` or `'/playground/'`.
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

  checkHtmlDocuments(distPath, basePath, failures);
  checkPwaBuild(distPath, basePath, failures);
  checkWebManifest(distPath, basePath, failures);
  checkServiceWorker(distPath, failures);

  return { ok: failures.length === 0, basePath, distPath, failures };
}
