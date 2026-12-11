#!/usr/bin/env node
/**
 * Generate the offline PWA artifacts from a built `dist/` directory (Issue
 * #869). This is the write side of the precache contract implemented by
 * `scripts/lib/pwa-build.mjs`: the library scans and renders, this script
 * validates the build inputs, renders the service worker template and writes
 * the two deterministic artifacts.
 *
 * Usage:
 *
 *   node scripts/generate-pwa.mjs [--dist <dir>] [--template <path>] [--base <path>]
 *
 * `--dist` defaults to `dist` relative to the current working directory and
 * `--template` defaults to `scripts/pwa/sw-template.js` next to this script.
 * `--base` overrides `PAGES_BASE_PATH`; a missing or blank value keeps the site
 * at `/`, while the GitHub Pages build passes `/playground/`. The optional
 * flags exist so tests can drive temporary directories.
 *
 * Writes exactly two files:
 *
 *   <dist>/sw.js           service worker rendered from the template
 *   <dist>/pwa-build.json  { version, cacheName, precache, fileCount }
 *
 * Precache URLs and the shell fallback are prefixed with the deployment base,
 * so the generated artifacts stay inside the published `/playground/` path.
 * Every validation and both file bodies are completed before the first write,
 * so a rejected input never adds or overwrites either artifact. Success prints
 * one line to stdout:
 *
 *   PWA build OK: <cacheName> (<fileCount> files)
 */

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePagesBasePath } from './lib/pages-deploy.mjs';
import {
  collectPrecacheEntries,
  computeCacheName,
  renderPwaBuildInfo,
} from './lib/pwa-build.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

/** Default build output directory, relative to the caller's cwd. */
const DEFAULT_DIST_DIR = 'dist';

/** Default template shipped with this script. */
const DEFAULT_TEMPLATE_PATH = join(SCRIPT_DIR, 'pwa', 'sw-template.js');

/** Placeholder replaced with the JSON cache name string. */
const CACHE_NAME_PLACEHOLDER = '__PWA_CACHE_NAME__';

/** Placeholder replaced with the JSON array of precache URLs. */
const PRECACHE_PLACEHOLDER = '__PWA_PRECACHE__';

/** Placeholder replaced with the JSON shell URL, base included. */
const SHELL_URL_PLACEHOLDER = '__PWA_SHELL_URL__';

const USAGE = `Usage: node scripts/generate-pwa.mjs [options]

Generate the offline PWA artifacts from a built dist directory:

  <dist>/sw.js          service worker rendered from the template
  <dist>/pwa-build.json { version, cacheName, precache, fileCount }

Options:
  --dist <dir>       built output directory to scan (default: dist)
  --template <path>  service worker template (default: scripts/pwa/sw-template.js)
  --base <path>      deployment base path (default: PAGES_BASE_PATH or /)
  -h, --help         show this help

Exit codes: 0 artifacts written, 1 missing index / empty manifest / template
            placeholder / invalid base / I/O error, 2 usage error.`;

/** Thrown for an invalid command line or an unusable build input. */
class PwaBuildError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PwaBuildError';
  }
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Parse the optional --dist / --template / --base flags.
 *
 * `base` stays `null` when `--base` is absent so the generator can fall back to
 * `PAGES_BASE_PATH` at render time.
 *
 * @param {string[]} argv
 * @returns {{ dist: string, template: string, base: string | null, help: boolean }}
 */
function parseArgs(argv) {
  const options = {
    dist: resolve(DEFAULT_DIST_DIR),
    template: DEFAULT_TEMPLATE_PATH,
    base: null,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '-h' || arg === '--help') {
      return { ...options, help: true };
    }
    if (arg === '--base') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new PwaBuildError(`${arg} needs a value`);
      }
      options.base = resolvePagesBasePath({ PAGES_BASE_PATH: value });
      index += 1;
      continue;
    }
    if (arg !== '--dist' && arg !== '--template') {
      throw new PwaBuildError(`unknown option: ${arg}`);
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('-')) {
      throw new PwaBuildError(`${arg} needs a value`);
    }
    if (arg === '--dist') {
      options.dist = resolve(value);
    } else {
      options.template = resolve(value);
    }
    index += 1;
  }

  return options;
}

/**
 * Require a directory that the precache scan can read.
 *
 * @param {string} distDir
 */
function assertDistDirectory(distDir) {
  let stats;
  try {
    stats = statSync(distDir);
  } catch {
    throw new PwaBuildError(`dist directory not found: ${distDir}`);
  }
  if (!stats.isDirectory()) {
    throw new PwaBuildError(`dist path is not a directory: ${distDir}`);
  }
}

/**
 * Require the built entry document. `collectPrecacheEntries` deliberately does
 * not enforce it, so the generator owns this failure.
 *
 * @param {string} distDir
 */
function assertBuiltIndex(distDir) {
  const indexPath = join(distDir, 'index.html');
  let stats;
  try {
    stats = statSync(indexPath);
  } catch {
    throw new PwaBuildError(`missing built index.html: ${indexPath}`);
  }
  if (!stats.isFile()) {
    throw new PwaBuildError(`missing built index.html: ${indexPath} is not a file`);
  }
}

/**
 * Read the template and verify that every placeholder this generator renders
 * is present. Missing placeholders are a hard build error: writing an artifact
 * that silently keeps a placeholder would ship a broken service worker.
 *
 * @param {string} templatePath
 * @returns {string}
 */
function readTemplate(templatePath) {
  let template;
  try {
    template = readFileSync(templatePath, 'utf8');
  } catch (error) {
    throw new PwaBuildError(
      `cannot read service worker template ${templatePath}: ${describeError(error)}`,
    );
  }

  const missing = [];
  if (!template.includes(CACHE_NAME_PLACEHOLDER)) {
    missing.push(CACHE_NAME_PLACEHOLDER);
  }
  if (!template.includes(PRECACHE_PLACEHOLDER)) {
    missing.push(PRECACHE_PLACEHOLDER);
  }
  if (!template.includes(SHELL_URL_PLACEHOLDER)) {
    missing.push(SHELL_URL_PLACEHOLDER);
  }
  if (missing.length > 0) {
    throw new PwaBuildError(
      `service worker template ${templatePath} is missing placeholder(s): ${missing.join(', ')}`,
    );
  }

  return template;
}

/**
 * Build both artifact bodies without touching the filesystem.
 *
 * @param {{ distDir: string, templatePath: string, basePath: string }} options
 * @returns {{
 *   swPath: string,
 *   buildInfoPath: string,
 *   sw: string,
 *   buildInfo: string,
 *   cacheName: string,
 *   fileCount: number,
 * }}
 */
function renderArtifacts({ distDir, templatePath, basePath }) {
  assertDistDirectory(distDir);

  const entries = collectPrecacheEntries(distDir, { basePath });
  if (entries.length === 0) {
    throw new PwaBuildError(
      `empty precache manifest: no precache files found under ${distDir}`,
    );
  }

  assertBuiltIndex(distDir);

  const template = readTemplate(templatePath);
  const cacheName = computeCacheName(entries);
  const precacheUrls = entries.map((entry) => entry.url);
  const shellUrl = `${basePath}index.html`;

  const sw = template
    .replaceAll(CACHE_NAME_PLACEHOLDER, JSON.stringify(cacheName))
    .replaceAll(PRECACHE_PLACEHOLDER, JSON.stringify(precacheUrls))
    .replaceAll(SHELL_URL_PLACEHOLDER, JSON.stringify(shellUrl));

  return {
    swPath: join(distDir, 'sw.js'),
    buildInfoPath: join(distDir, 'pwa-build.json'),
    sw,
    buildInfo: renderPwaBuildInfo({ cacheName, precache: entries }),
    cacheName,
    fileCount: precacheUrls.length,
  };
}

/**
 * Write the rendered artifacts. Callers must render (and validate) everything
 * first, so an invalid build reaches this function with no side effects.
 *
 * @param {ReturnType<typeof renderArtifacts>} artifacts
 */
function writeArtifacts(artifacts) {
  writeFileSync(artifacts.swPath, artifacts.sw);
  writeFileSync(artifacts.buildInfoPath, artifacts.buildInfo);
}

/**
 * @param {string[]} argv
 * @returns {number} process exit code
 */
function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`error: ${describeError(error)}\n\n${USAGE}`);
    return 2;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  try {
    const artifacts = renderArtifacts({
      distDir: options.dist,
      templatePath: options.template,
      basePath: options.base ?? resolvePagesBasePath(),
    });
    writeArtifacts(artifacts);
    console.log(`PWA build OK: ${artifacts.cacheName} (${artifacts.fileCount} files)`);
    return 0;
  } catch (error) {
    console.error(`error: ${describeError(error)}`);
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
