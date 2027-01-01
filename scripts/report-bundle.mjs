/**
 * Read-only gzip ledger for every JS chunk in `dist/assets`.
 *
 * Reads `dist/` through the same `measureBudget()` scope and `gzipBytes()`
 * level as `npm run check:budget`, prints one line per chunk plus the exact
 * total, and prints the same `BUDGET_METRICS` contract line. It never writes
 * files or touches `dist/`; a missing build output exits with code 2.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BudgetError, measureBudget } from './lib/budget.mjs';
import {
  ReportBundleError,
  buildBundleLedger,
  formatBundleReport,
  measureChunk,
} from './lib/report-bundle.mjs';

function readChunk(file) {
  try {
    return readFileSync(join('dist', 'assets', file));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ReportBundleError(`Cannot read dist/assets/${file}: ${detail}`);
  }
}

function main() {
  let report;
  try {
    report = measureBudget('dist');
  } catch (error) {
    if (error instanceof BudgetError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }

  try {
    const chunks = report.allJs.files.map((file) =>
      measureChunk({ file, contents: readChunk(file) }),
    );
    const ledger = buildBundleLedger({
      entry: report.entry,
      chunks,
      eagerGzipBytes: report.eager.gzipBytes,
    });
    if (ledger.totalJsGzipBytes !== report.allJs.gzipBytes) {
      throw new ReportBundleError(
        `chunk gzip total ${ledger.totalJsGzipBytes} does not match budget total ${report.allJs.gzipBytes}`,
      );
    }
    process.stdout.write(formatBundleReport(ledger));
    return 0;
  } catch (error) {
    if (error instanceof ReportBundleError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }
}

process.exitCode = main();
