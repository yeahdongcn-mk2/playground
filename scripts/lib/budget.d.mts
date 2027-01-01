export interface GzipEntry {
  file: string;
  bytes: number;
  gzipBytes: number;
}

export interface ZhenShaBudgetResult {
  totalGzipBytes: number;
  failures: string[];
}

/** The eager JS set: the entry script plus every preloaded JS chunk. */
export interface EagerJsBudget {
  files: string[];
  gzipBytes: number;
}

/** The original budget report shape, kept so legacy callers still typecheck. */
export interface BudgetReport {
  entry: GzipEntry;
  allJs: { files: string[]; gzipBytes: number };
  cssGzipBytes: number;
  zhenSha: { chunks: GzipEntry[]; gzipBytes: number };
  failures: string[];
}

/** The measured report, including the eager JS aggregate. */
export interface MeasuredBudgetReport extends BudgetReport {
  eager: EagerJsBudget;
}

export const ENTRY_LIMIT: number;
export const TOTAL_JS_LIMIT: number;
export const PER_GAME_LIMIT: number;
export const ZHEN_SHA_VIEW_CHUNK: RegExp;
export const ENGINE_MARKERS: readonly RegExp[];

export class BudgetError extends Error {}

export function gzipBytes(contents: Buffer | string): number;
export function formatGzipKb(bytes: number): string;
export function findZhenShaViewChunks(files: string[]): string[];
export function evaluateZhenShaViewChunks(
  chunks: ReadonlyArray<{ file: string; gzipBytes: number }>,
): ZhenShaBudgetResult;
/**
 * Measure a production build directory against every gzip budget.
 *
 * `dist/index.html` or the entry script it references missing is fatal (the
 * caller has not built yet). A stale or renamed zhen-sha chunk is reported
 * through `failures` so the CLI prints it in the usual "Budget check failed"
 * block and exits non-zero.
 */
export function measureBudget(distDir?: string): MeasuredBudgetReport;
