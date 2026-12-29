/** One file in the precache manifest (Issue #869). */
export interface PrecacheEntry {
  /** URL below the deployment base, for example `/playground/assets/app.js`. */
  url: string;
  /** Lower-case hex sha256 of the file contents. */
  sha256: string;
  /** File size in bytes. */
  bytes: number;
}

/** The `dist/pwa-build.json` payload written by the generator. */
export interface PwaBuildInfo {
  version: 1;
  cacheName: string;
  precache: string[];
  fileCount: number;
}

/** Anything `renderPwaBuildInfo` accepts as one precache item. */
export type PrecacheSource = string | Pick<PrecacheEntry, 'url'>;

export interface RenderPwaBuildInfoOptions {
  cacheName: string;
  precache: readonly PrecacheSource[];
}

export const CACHE_NAME_PREFIX: string;
export const PWA_BUILD_INFO_VERSION: number;

export interface CollectPrecacheEntriesOptions {
  /** Deployment base path; `/` when omitted. Normalized by the contract. */
  basePath?: string;
}

export function normalizePrecacheEntries(
  entries: readonly PrecacheEntry[],
): PrecacheEntry[];
/**
 * Scan a built `dist/` directory and return its sorted, deduplicated precache
 * manifest. Only `/index.html`, `/favicon.svg`, `/manifest.webmanifest` and the
 * `assets/`, `games/`, `icons/`, `playbook/` directories are scanned;
 * generated `sw.js` / `pwa-build.json`, `*.map` and dotfiles are skipped.
 * Every URL is prefixed with the deployment base (`/` by default).
 */
export function collectPrecacheEntries(
  distDir: string,
  options?: CollectPrecacheEntriesOptions,
): PrecacheEntry[];
export function computeCacheName(entries: readonly PrecacheEntry[]): string;
export function renderPwaBuildInfo(options: RenderPwaBuildInfoOptions): string;
