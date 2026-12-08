#!/usr/bin/env node
/**
 * Verify the generated offline PWA artifacts in a built `dist/` directory
 * (Issue #869).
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
 * The checker only reads files: it never rewrites the build output. It is
 * wired into `npm run check:pwa` by the follow-up task, so the options stay
 * limited to `--dist` for fixture-driven tests.
 *
 * Usage: node scripts/check-pwa.mjs [--dist <dir>]
 *
 * Exit codes: 0 artifacts agree, 1 drift / missing artifact, 2 usage error.
 */

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { collectPrecacheEntries, computeCacheName } from './lib/pwa-build.mjs';

const DEFAULT_DIST = 'dist';
const PLACEHOLDER_PATTERN = /__PWA_[A-Za-z0-9_]*/g;

const USAGE = `Usage: node scripts/check-pwa.mjs [--dist <dir>]

Verify that <dir>/pwa-build.json matches a fresh scan of <dir> and that
<dir>/sw.js contains no unreplaced __PWA_ placeholders.

Options:
  --dist <dir>  built output directory to check (default: ./dist)
  -h, --help    show this help

Exit codes: 0 artifacts agree, 1 drift / missing artifact, 2 usage error.`;

/** Invalid command-line usage; reported with exit code 2. */
class UsageError extends Error {}

/** A check could not even be attempted, for example an unreadable directory. */
class CheckError extends Error {}

/**
 * Parse `--dist <dir>` / `--dist=<dir>` and `-h` / `--help`.
 *
 * @param {string[]} argv
 * @returns {{ help: boolean, dist: string }}
 */
function parseArgs(argv) {
  const options = { help: false, dist: DEFAULT_DIST };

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
 * Run every check against one dist directory and collect the differences.
 *
 * @param {string} distDir
 * @returns {string[]} failures; an empty list means the artifacts agree
 */
function verifyDist(distDir) {
  const distPath = resolve(distDir);
  let entries;
  try {
    entries = collectPrecacheEntries(distPath);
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

  let failures;
  try {
    failures = verifyDist(options.dist);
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
