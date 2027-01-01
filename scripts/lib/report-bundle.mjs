/**
 * Pure ledger helpers behind `npm run report:bundle`.
 *
 * The ledger lists every JS chunk that `scripts/lib/budget.mjs` measures, uses
 * the shared `gzipBytes()` helper (default zlib level 6), sums the per-chunk
 * gzip sizes and renders the same `BUDGET_METRICS` contract line as
 * `npm run check:budget`. Nothing in this module reads or writes files; the CLI
 * reads `dist/` and passes the measured chunks here.
 */

import { formatBudgetMetricsLine } from './budget-metrics.mjs';
import { gzipBytes } from './budget.mjs';

/** Raised when bundle ledger input cannot be measured or summarized. */
export class ReportBundleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReportBundleError';
  }
}

function isNonNegativeInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function assertChunkFile(file) {
  if (typeof file !== 'string' || file.length === 0) {
    throw new ReportBundleError('chunk file name must be a non-empty string');
  }
  return file;
}

function assertChunkContents(contents, file) {
  if (typeof contents === 'string' || contents instanceof Uint8Array) {
    return contents;
  }
  throw new ReportBundleError(`${file}: chunk contents must be a Buffer or string`);
}

function validateMeasuredChunk(chunk) {
  if (chunk === null || typeof chunk !== 'object') {
    throw new ReportBundleError('measured chunk must be an object');
  }
  const { file, bytes, gzipBytes: gzipByteCount } = chunk;
  const name = assertChunkFile(file);
  if (!isNonNegativeInteger(bytes)) {
    throw new ReportBundleError(`${name}: raw byte count must be a non-negative integer`);
  }
  if (!isNonNegativeInteger(gzipByteCount)) {
    throw new ReportBundleError(`${name}: gzip byte count must be a non-negative integer`);
  }
  return { file: name, bytes, gzipBytes: gzipByteCount };
}

function compareChunkFiles(left, right) {
  if (left.file < right.file) return -1;
  if (left.file > right.file) return 1;
  return 0;
}

/**
 * Measure one chunk's raw and gzip sizes with the shared budget gzip level.
 *
 * @param {{ file: string, contents: Buffer | string }} source
 * @returns {{ file: string, bytes: number, gzipBytes: number }}
 */
export function measureChunk(source) {
  if (source === null || typeof source !== 'object') {
    throw new ReportBundleError('chunk source must be an object');
  }
  const file = assertChunkFile(source.file);
  const contents = assertChunkContents(source.contents, file);
  const bytes =
    typeof contents === 'string' ? Buffer.byteLength(contents) : contents.length;
  return { file, bytes, gzipBytes: gzipBytes(contents) };
}

/**
 * Build a deterministic ledger from already measured entry and chunk records.
 *
 * Chunks are sorted by file name so the same `dist/` always renders the same
 * bytes regardless of directory listing order. The total is the exact sum of
 * every chunk's gzip size, which is the `totalJsGzipBytes` value printed in
 * the `BUDGET_METRICS` line.
 *
 * @param {{ entry: { file: string, bytes: number, gzipBytes: number }, chunks: Array<{ file: string, bytes: number, gzipBytes: number }>, eagerGzipBytes: number }} input
 * @returns {{ entry: { file: string, bytes: number, gzipBytes: number }, chunks: Array<{ file: string, bytes: number, gzipBytes: number }>, entryGzipBytes: number, totalJsGzipBytes: number, eagerGzipBytes: number }}
 */
export function buildBundleLedger(input) {
  if (input === null || typeof input !== 'object') {
    throw new ReportBundleError('bundle ledger input must be an object');
  }
  const { entry, chunks, eagerGzipBytes } = input;
  if (!Array.isArray(chunks)) {
    throw new ReportBundleError('bundle chunks must be an array');
  }
  if (!isNonNegativeInteger(eagerGzipBytes)) {
    throw new ReportBundleError('eager gzip byte count must be a non-negative integer');
  }

  const measuredEntry = validateMeasuredChunk(entry);
  const seen = new Set();
  const measuredChunks = chunks.map((chunk) => {
    const measured = validateMeasuredChunk(chunk);
    if (seen.has(measured.file)) {
      throw new ReportBundleError(`duplicate chunk file: ${measured.file}`);
    }
    seen.add(measured.file);
    return measured;
  });
  measuredChunks.sort(compareChunkFiles);

  const totalJsGzipBytes = measuredChunks.reduce(
    (total, chunk) => total + chunk.gzipBytes,
    0,
  );

  return {
    entry: measuredEntry,
    chunks: measuredChunks,
    entryGzipBytes: measuredEntry.gzipBytes,
    totalJsGzipBytes,
    eagerGzipBytes,
  };
}

/**
 * Render the ledger as stable plain text, ending with the exact-byte
 * `BUDGET_METRICS` contract line shared with `check:budget`.
 *
 * @param {{ entry: { file: string, bytes: number, gzipBytes: number }, chunks: Array<{ file: string, bytes: number, gzipBytes: number }>, entryGzipBytes: number, totalJsGzipBytes: number, eagerGzipBytes: number }} ledger
 * @returns {string}
 */
export function formatBundleReport(ledger) {
  if (ledger === null || typeof ledger !== 'object') {
    throw new ReportBundleError('bundle ledger must be an object');
  }
  const { entry, chunks, entryGzipBytes, totalJsGzipBytes, eagerGzipBytes } = ledger;

  const lines = [
    `Entry JS: ${entry.file} ${entryGzipBytes} gzip bytes`,
    `Eager JS: ${eagerGzipBytes} gzip bytes`,
    'JS chunks (gzip bytes):',
  ];
  for (const chunk of chunks) {
    lines.push(`  ${chunk.file} ${chunk.gzipBytes}`);
  }
  lines.push(`Total JS chunks: ${totalJsGzipBytes} gzip bytes`);
  lines.push(
    formatBudgetMetricsLine({
      entryGzipBytes,
      totalJsGzipBytes,
      eagerGzipBytes,
    }),
  );
  return `${lines.join('\n')}\n`;
}
