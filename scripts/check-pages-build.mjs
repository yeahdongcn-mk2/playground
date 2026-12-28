#!/usr/bin/env node
/**
 * Check that a built `dist/` directory can be published below the GitHub Pages
 * base path (Issue #1049, work0-t1) and that a crawler sees an absolute social
 * preview image (Issue #1060, work1-t3).
 *
 * The command is the CLI half of `scripts/lib/pages-deploy.mjs`: it resolves
 * `--base` (or `PAGES_BASE_PATH`) with the same rules as the library, runs
 * `checkPagesDist` over the root `index.html` and every other generated HTML
 * document under `dist/` (for example `playbook/index.html`), then runs
 * `checkSocialPreviewDist` to require that the Open Graph and Twitter Card
 * image is an absolute URL a crawler can fetch, and reports every failure of
 * both checks at once. It only reads files and never rewrites the build
 * output.
 *
 * The default base comes from the `PAGES_BASE_PATH` environment variable and
 * falls back to `/`, matching `resolvePagesBasePath`. The Pages workflow that
 * ships later sets the variable to `/playground/`. The social preview site URL
 * defaults to `PAGES_SITE_URL` and can be overridden with `--site-url`.
 *
 * Usage: node scripts/check-pages-build.mjs [--dist <dir>] [--base <path>]
 *        [--site-url <url>]
 *
 * Exit codes: 0 deployable, 1 validation failed or dist missing, 2 usage error.
 */

import { resolve } from 'node:path';
import {
  PAGES_SITE_URL,
  PagesDeployError,
  checkPagesDist,
  checkSocialPreviewDist,
  resolvePagesBasePath,
  resolveSocialPreviewUrl,
} from './lib/pages-deploy.mjs';

/** Build output directory checked when `--dist` is absent. */
const DEFAULT_DIST = 'dist';

const USAGE = `Usage: node scripts/check-pages-build.mjs [--dist <dir>] [--base <path>]
       [--site-url <url>]

Verify that a built dist directory is ready to publish on GitHub Pages:

  - index.html exists, and every src/href URL in every generated HTML document
    under dist (including nested documents such as playbook/index.html)
    resolves inside the base;
  - pwa-build.json has a non-empty precache whose URLs are inside the base and
    name real files;
  - manifest.webmanifest start_url, scope and icon URLs resolve inside the base;
  - sw.js has no unreplaced __PWA_ placeholder;
  - index.html carries the absolute Open Graph / Twitter Card preview image,
    og:url and twitter:card=summary_large_image with no build placeholder left,
    and social-preview.png is a 1200x630 PNG.

Options:
  --dist <dir>      built output directory to check (default: dist)
  --base <path>     deployment base path (default: $PAGES_BASE_PATH or /)
  --site-url <url>  absolute public site URL for the social preview contract
                    (default: ${PAGES_SITE_URL})
  -h, --help        show this help

Exit codes: 0 deployable, 1 validation failed or dist missing, 2 usage error.`;

/** Value requirement printed when an option is missing its argument. */
const OPTION_VALUE_REQUIREMENTS = {
  '--dist': '--dist needs a directory path',
  '--base': '--base needs a path',
  '--site-url': '--site-url needs an absolute site URL',
};

/** Invalid command-line usage; reported with exit code 2. */
class UsageError extends Error {}

/**
 * Report one `PagesDeployError` in the CLI's format and return its exit code.
 *
 * `usage` appends the usage block for configuration errors; `label` names the
 * option whose value failed. A non-contract error is rethrown so a programming
 * bug is never mistaken for a validation result.
 *
 * @param {unknown} error
 * @param {number} exitCode
 * @param {{ usage?: boolean, label?: string }} [options]
 * @returns {number}
 */
function reportDeployError(error, exitCode, options = {}) {
  if (!(error instanceof PagesDeployError)) {
    throw error;
  }
  const label = options.label === undefined ? '' : `${options.label}: `;
  console.error(`Pages build check failed: ${label}${error.message}`);
  if (options.usage === true) {
    console.error(USAGE);
  }
  return exitCode;
}

/**
 * Parse `--dist <dir>`, `--base <path>` and `--site-url <url>` and their
 * `--flag=value` forms.
 *
 * @param {string[]} argv
 * @returns {{
 *   help: boolean,
 *   dist: string,
 *   base: string | null,
 *   siteUrl: string | null,
 * }}
 */
function parseArgs(argv) {
  const options = { help: false, dist: DEFAULT_DIST, base: null, siteUrl: null };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '-h' || argument === '--help') {
      options.help = true;
      continue;
    }
    if (
      argument === '--dist' ||
      argument === '--base' ||
      argument === '--site-url'
    ) {
      const value = argv[index + 1];
      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new UsageError(OPTION_VALUE_REQUIREMENTS[argument]);
      }
      if (argument === '--dist') {
        options.dist = value;
      } else if (argument === '--base') {
        options.base = value;
      } else {
        options.siteUrl = value;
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
    if (argument.startsWith('--site-url=')) {
      const value = argument.slice('--site-url='.length);
      if (value === '' || value.startsWith('-')) {
        throw new UsageError('--site-url needs an absolute site URL');
      }
      options.siteUrl = value;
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
    return reportDeployError(error, 2, { usage: true });
  }

  let socialSiteUrl;
  let socialPreviewUrl;
  try {
    socialSiteUrl = options.siteUrl ?? PAGES_SITE_URL;
    // Validate the site URL up front so a typo is a usage error (exit 2)
    // instead of being mixed into the build's validation failures.
    socialPreviewUrl = resolveSocialPreviewUrl(socialSiteUrl);
  } catch (error) {
    return reportDeployError(error, 2, {
      usage: true,
      label: options.siteUrl === null ? 'PAGES_SITE_URL' : '--site-url',
    });
  }

  const distPath = resolve(options.dist);
  let result;
  try {
    result = checkPagesDist(distPath, { basePath });
  } catch (error) {
    return reportDeployError(error, 1);
  }

  let socialResult;
  try {
    socialResult = checkSocialPreviewDist(distPath, socialSiteUrl);
  } catch (error) {
    return reportDeployError(error, 1);
  }

  // Both checks read the same directory, so a missing dist directory or
  // index.html is reported byte-identically by each. Keep the base check's
  // copy and drop only that cross-check overlap; duplicates inside one check
  // (for example two identical precache entries) stay separate lines.
  const socialFailures = socialResult.failures.filter(
    (failure) => !result.failures.includes(failure),
  );
  const failures = [...result.failures, ...socialFailures];
  if (failures.length > 0) {
    console.error('Pages build check failed:');
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    return 1;
  }

  console.log(
    `Pages build check OK: base ${result.basePath} at ${result.distPath} ` +
      `(social preview ${socialPreviewUrl})`,
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
