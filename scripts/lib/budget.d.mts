export interface GzipEntry {
  file: string;
  bytes: number;
  gzipBytes: number;
}

export interface ZhenShaBudgetResult {
  totalGzipBytes: number;
  failures: string[];
}

export interface BudgetReport {
  entry: GzipEntry;
  allJs: { files: string[]; gzipBytes: number };
  cssGzipBytes: number;
  zhenSha: { chunks: GzipEntry[]; gzipBytes: number };
  /** Sorted Phaser arcade-physics chunks plus their raw and gzip totals. */
  phaser: { chunks: GzipEntry[]; bytes: number; gzipBytes: number };
  failures: string[];
}

export const ENTRY_LIMIT: number;
export const TOTAL_JS_LIMIT: number;
export const PER_GAME_LIMIT: number;
export const ZHEN_SHA_VIEW_CHUNK: RegExp;
export const PHASER_ARCADE_PHYSICS_CHUNK: RegExp;
export const ENGINE_MARKERS: readonly RegExp[];

export class BudgetError extends Error {}

export function gzipBytes(contents: Buffer | string): number;
export function formatGzipKb(bytes: number): string;
export function findZhenShaViewChunks(files: string[]): string[];
export function findPhaserArcadePhysicsChunks(files: string[]): string[];
export function evaluateZhenShaViewChunks(
  chunks: ReadonlyArray<{ file: string; gzipBytes: number }>,
): ZhenShaBudgetResult;
/**
 * Measure a production build directory against every gzip budget.
 *
 * `dist/index.html` missing is fatal (the caller has not built yet). A stale or
 * renamed zhen-sha chunk is reported through `failures` so the CLI prints it in
 * the usual "Budget check failed" block and exits non-zero.
 *
 * `phaser` always lists every `dist/assets/phaser-arcade-physics-*.js` chunk in
 * sorted file-name order with its raw bytes and `gzipSync` default-level gzip
 * bytes, plus the summed totals. Zero matches are a normal report state (empty
 * list and zero totals), not a failure.
 */
export function measureBudget(distDir?: string): BudgetReport;
