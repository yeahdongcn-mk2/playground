#!/usr/bin/env node
/**
 * Check that a built `dist/` directory can be published below the GitHub Pages
 * base path (Issue #1049, work0-t1).
 *
 * The command is the CLI half of `scripts/lib/pages-deploy.mjs`: it resolves
 * `--base` (or `PAGES_BASE_PATH`) with the same rules as the library, runs
 * `checkPagesDist` and reports every failure at once. It only reads files and
 * never rewrites the build output.
 *
 * The default base comes from the `PAGES_BASE_PATH` environment variable and
 * falls back to `/`, matching `resolvePagesBasePath`. The Pages workflow that
 * ships later sets the variable to `/playground/`.
 *
 * Usage: node scripts/check-pages-build.mjs [--dist <dir>] [--base <path>]
 *
 * Exit codes: 0 deployable, 1 validation failed or dist missing, 2 usage error.
 */

import { resolve } from 'node:path';
import {
  PagesDeployError,
  checkPagesDist,
  resolvePagesBasePath,
} from './lib/pages-deploy.mjs';

/** Build output directory checked when `--dist` is absent. */
const DEFAULT_DIST = 'dist';

const USAGE = `Usage: node scripts/check-pages-build.mjs [--dist <dir>] [--base <path>]

Verify that a built dist directory can be published below the GitHub Pages
base path:

  - index.html exists and every module script / public asset URL resolves
    inside the base;
  - pwa-build.json has a non-empty precache whose URLs are inside the base and
    name real files;
  - manifest.webmanifest start_url, scope and icon URLs resolve inside the base;
  - sw.js has no unreplaced __PWA_ placeholder.

Options:
  --dist <dir>   built output directory to check (default: dist)
  --base <path>  deployment base path (default: $PAGES_BASE_PATH or /)
  -h, --help     show this help

Exit codes: 0 deployable, 1 validation failed or dist missing, 2 usage error.`;

/** Invalid command-line usage; reported with exit code 2. */
class UsageError extends Error {}

/**
 * Parse `--dist <dir>` / `--base <path>` and their `--flag=value` forms.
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
    if (argument === '--dist' || argument === '--base') {
      const value = argv[index + 1];
      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new UsageError(
          argument === '--dist' ? '--dist needs a directory path' : '--base needs a path',
        );
      }
      if (argument === '--dist') {
        options.dist = value;
      } else {
        options.base = value;
      }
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
    if (argument.startsWith('--base=')) {
      const value = argument.slice('--base='.length);
      if (value === '' || value.startsWith('-')) {
        throw new UsageError('--base needs a path');
      }
      options.base = value;
      continue;
    }
    throw new UsageError(`unknown option: ${argument}`);
  }

  return options;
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
    if (error instanceof UsageError) {
      console.error(`Pages build check failed: ${error.message}`);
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
    basePath =
      options.base === null
        ? resolvePagesBasePath(process.env)
        : resolvePagesBasePath({ PAGES_BASE_PATH: options.base });
  } catch (error) {
    if (error instanceof PagesDeployError) {
      console.error(`Pages build check failed: ${error.message}`);
      console.error(USAGE);
      return 2;
    }
    throw error;
  }

  let result;
  try {
    result = checkPagesDist(resolve(options.dist), { basePath });
  } catch (error) {
    if (error instanceof PagesDeployError) {
      console.error(`Pages build check failed: ${error.message}`);
      return 1;
    }
    throw error;
  }

  if (!result.ok) {
    console.error('Pages build check failed:');
    for (const failure of result.failures) {
      console.error(`  - ${failure}`);
    }
    return 1;
  }

  console.log(`Pages build check OK: base ${result.basePath} at ${result.distPath}`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
