import type { GzipEntry } from './budget.mjs';

/** One chunk's raw file name and contents to measure. */
export interface BundleChunkSource {
  file: string;
  contents: Buffer | string;
}

/** Measured entry and chunks plus the exact totals printed by `report:bundle`. */
export interface BundleLedger {
  entry: GzipEntry;
  chunks: GzipEntry[];
  entryGzipBytes: number;
  totalJsGzipBytes: number;
  eagerGzipBytes: number;
}

/** Input records already measured with `measureChunk()` or `measureBudget()`. */
export interface BundleLedgerInput {
  entry: GzipEntry;
  chunks: GzipEntry[];
  eagerGzipBytes: number;
}

/** Raised when bundle ledger input cannot be measured or summarized. */
export class ReportBundleError extends Error {
  constructor(message: string);
}

/**
 * Measure one chunk's raw and gzip sizes with the shared budget gzip level
 * (default zlib level 6).
 */
export function measureChunk(source: BundleChunkSource): GzipEntry;

/**
 * Build a deterministic ledger from already measured entry and chunk records.
 *
 * Chunks are sorted by file name, `totalJsGzipBytes` is the exact sum of every
 * chunk's `gzipBytes`, and `eagerGzipBytes` is the measured eager aggregate
 * (entry plus modulepreload chunks) passed by the caller.
 */
export function buildBundleLedger(input: BundleLedgerInput): BundleLedger;

/**
 * Render the ledger as stable plain text ending with the `BUDGET_METRICS`
 * contract line shared with `check:budget`.
 */
export function formatBundleReport(ledger: BundleLedger): string;
