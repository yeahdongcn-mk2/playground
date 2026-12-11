/** One GitHub Pages deployment base path, always ending with `/`. */
export type PagesBasePath = string;

/** Result of one `checkPagesDist` run. */
export interface PagesDistCheckResult {
  /** Whether every check passed. */
  ok: boolean;
  /** Normalized deployment base the checks used. */
  basePath: string;
  /** Absolute path of the checked dist directory. */
  distPath: string;
  /** One human-readable message per failed check; empty when `ok`. */
  failures: string[];
}

export interface PagesDistCheckOptions {
  /** Deployment base path; defaults to `PAGES_BASE_PATH`. */
  basePath?: string;
}

/** Base path of the published GitHub Pages site. */
export const PAGES_BASE_PATH: '/playground/';

/** Public URL of the published GitHub Pages site. */
export const PAGES_SITE_URL: 'https://yeahdongcn-mk2.github.io/playground/';

/** Environment variable that overrides the deployment base path. */
export const PAGES_BASE_PATH_ENV: 'PAGES_BASE_PATH';

/** Thrown for an invalid deployment base or an unusable checker argument. */
export class PagesDeployError extends Error {
  constructor(message: string);
}

/**
 * Resolve the deployment base path from an environment object.
 *
 * A missing or blank `PAGES_BASE_PATH` resolves to `/`; a relative value gets
 * its leading and trailing slash added. Absolute URLs, protocol-relative
 * paths, query strings, fragments, backslashes, empty segments and `.` / `..`
 * segments are rejected with `PagesDeployError`.
 */
export function resolvePagesBasePath(
  env?: Record<string, string | undefined>,
): string;

/**
 * Validate one built `dist/` directory against the Pages deployment contract.
 *
 * Throws `PagesDeployError` for an empty `distDir` or an invalid `basePath`;
 * missing files and deployability problems are reported in `failures`.
 */
export function checkPagesDist(
  distDir: string,
  options?: PagesDistCheckOptions,
): PagesDistCheckResult;
