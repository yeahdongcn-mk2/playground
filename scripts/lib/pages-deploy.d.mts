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

/** Result of resolving one URL reference against a Pages deployment base. */
export interface PagesUrlResolution {
  /** Resolved pathname; relative and root-relative values start with `/`. */
  pathname: string;
  /**
   * Printable origin for the reference. Relative and root-relative references
   * (`external: false`) keep the deployment's internal resolution origin. An
   * external reference reports the real off-site origin it names; when it
   * names none, or when it resolves onto the internal synthetic origin (a
   * scheme-only value such as `https:evil.example/...`, an opaque `data:` URI,
   * or the synthetic host itself), it reports the empty string instead.
   */
  origin: string;
  /**
   * Whether the reference was written with its own scheme (`https:`, `data:`,
   * ...) or as a protocol-relative `//host/...` reference. Such a reference is
   * off-site even when it names no printable origin and even when its
   * pathname stays below the base.
   */
  external: boolean;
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
 * Resolve one URL reference against the deployment base while keeping whether
 * it was written as an off-site reference.
 *
 * Relative (`assets/app.js`) and root-relative (`/playground/app.js`) values
 * resolve below the base with `external: false`. Absolute URLs and
 * protocol-relative `//host/...` references set `external: true`; `origin`
 * then carries the real origin they name, or the empty string when they name
 * none (a scheme-only reference resolved on the internal origin, or an opaque
 * URI), even when their pathname happens to stay below the base.
 * Throws `PagesDeployError` for a non-string value or an invalid `basePath`.
 */
export function resolvePagesUrl(
  basePath: string,
  value: string,
): PagesUrlResolution;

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
