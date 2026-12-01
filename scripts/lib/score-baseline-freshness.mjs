/**
 * Exact-byte freshness comparison for `docs/score-baseline.json`.
 *
 * `npm run score` reads the two gzip sizes from the rounded KB figures printed
 * by `check:budget`, so a baseline that drifts by a few bytes can still look
 * unchanged (Issue #530). This module compares the exact byte counts measured
 * by `measureBudget` with the stored baseline values; the CLI owns all
 * filesystem access, so the comparison stays pure and testable with fixtures.
 */

/** Relative path of the baseline file, from the repository root. */
export const BASELINE_RELATIVE_PATH = 'docs/score-baseline.json';

/** Byte fields that must match the measured build exactly, in display order. */
export const BYTE_FIELDS = ['entryGzipBytes', 'totalJsGzipBytes'];

/** Raised when the measured or baseline byte counts cannot be compared. */
export class ScoreBaselineFreshnessError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ScoreBaselineFreshnessError';
  }
}

function describeValue(value) {
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function readByteCount(value, field, source) {
  if (value === null) {
    throw new ScoreBaselineFreshnessError(
      `${source}: ${field} 为 null，无法校验字节新鲜度；请先运行 npm run score -- --update 重新采集基线。`,
    );
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ScoreBaselineFreshnessError(
      `${source}: ${field} 必须是 >= 0 的整数（实际：${describeValue(value)}）`,
    );
  }
  return value;
}

/** Project `measureBudget`'s nested report onto the two baseline byte fields. */
export function bytesFromBudgetReport(report) {
  if (report === null || typeof report !== 'object') {
    throw new TypeError('budget report must be an object');
  }
  return {
    entryGzipBytes: readByteCount(report.entry?.gzipBytes, 'entryGzipBytes', '实测'),
    totalJsGzipBytes: readByteCount(report.allJs?.gzipBytes, 'totalJsGzipBytes', '实测'),
  };
}

/**
 * Compare the measured gzip byte counts with the baseline.
 *
 * Equal values are fresh. A one-byte difference in either direction is stale:
 * `npm run score` can round such a difference away, which is exactly the gap
 * this check closes.
 *
 * @param {{ entryGzipBytes?: unknown, totalJsGzipBytes?: unknown }} measured
 * @param {{ entryGzipBytes?: unknown, totalJsGzipBytes?: unknown }} baseline
 * @returns {{
 *   fresh: boolean,
 *   comparisons: Array<{
 *     field: string,
 *     measured: number,
 *     baseline: number,
 *     delta: number,
 *     fresh: boolean,
 *   }>,
 *   mismatches: Array<{
 *     field: string,
 *     measured: number,
 *     baseline: number,
 *     delta: number,
 *     fresh: boolean,
 *   }>,
 * }}
 */
export function compareBaselineBytes(measured, baseline) {
  if (measured === null || typeof measured !== 'object') {
    throw new TypeError('measured byte counts must be an object');
  }
  if (baseline === null || typeof baseline !== 'object') {
    throw new TypeError('baseline byte counts must be an object');
  }

  const comparisons = BYTE_FIELDS.map((field) => {
    const current = readByteCount(measured[field], field, '实测');
    const expected = readByteCount(baseline[field], field, BASELINE_RELATIVE_PATH);
    return {
      field,
      measured: current,
      baseline: expected,
      delta: current - expected,
      fresh: current === expected,
    };
  });

  return {
    fresh: comparisons.every((comparison) => comparison.fresh),
    comparisons,
    mismatches: comparisons.filter((comparison) => !comparison.fresh),
  };
}

function formatDelta(delta) {
  return delta > 0 ? `+${delta}` : String(delta);
}

/**
 * Render the CLI report: the exact values on success, or every stale field with
 * its measured value, baseline value and delta plus the `--update` command.
 */
export function formatBaselineFreshness(comparison) {
  if (comparison.fresh) {
    const values = comparison.comparisons
      .map((row) => `${row.field}=${row.measured}`)
      .join('，');
    return `基线字节新鲜：${values} 与 dist/ 实测一致。`;
  }

  const lines = ['基线字节与 dist/ 实测不一致（基线过期）：'];
  for (const row of comparison.mismatches) {
    lines.push(
      `  ${row.field}: 实测 ${row.measured} 字节，基线 ${row.baseline} 字节，差 ${formatDelta(row.delta)} 字节`,
    );
  }
  lines.push(`请运行 npm run score -- --update 更新 ${BASELINE_RELATIVE_PATH}。`);
  return lines.join('\n');
}
