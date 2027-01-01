/**
 * Machine-readable gzip metrics printed by `scripts/check-budget.mjs`.
 *
 * The human-readable KB lines are rounded to two decimals, so they cannot be
 * turned back into exact byte counts. `check:budget` therefore prints one extra
 * line whose payload is the exact byte contract:
 *
 *     BUDGET_METRICS {"entryGzipBytes":12558,"totalJsGzipBytes":442374,"eagerGzipBytes":30123}
 *
 * This module is intentionally pure: it does not read files or gzip anything,
 * so both the CLI and the score tooling can share the exact same contract.
 */

/** Token that starts the machine-readable line. */
export const BUDGET_METRICS_PREFIX = 'BUDGET_METRICS';

function isNonNegativeInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Render the exact byte metrics as the single machine-readable contract line.
 *
 * Invalid byte counts are rejected instead of being stringified, so the CLI can
 * never print a line that `parseBudgetMetrics` would refuse to read back (for
 * example JSON turns `NaN` into `null`).
 *
 * @param {{ entryGzipBytes: number, totalJsGzipBytes: number, eagerGzipBytes: number }} metrics
 * @returns {string}
 */
export function formatBudgetMetricsLine({
  entryGzipBytes,
  totalJsGzipBytes,
  eagerGzipBytes,
}) {
  if (
    !isNonNegativeInteger(entryGzipBytes) ||
    !isNonNegativeInteger(totalJsGzipBytes) ||
    !isNonNegativeInteger(eagerGzipBytes)
  ) {
    throw new TypeError('budget metrics must be non-negative safe integers');
  }

  // Explicit key order keeps the contract byte-for-byte stable across callers.
  return `${BUDGET_METRICS_PREFIX} ${JSON.stringify({
    entryGzipBytes,
    totalJsGzipBytes,
    eagerGzipBytes,
  })}`;
}

function parsePayload(payload) {
  let value;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;

  const { entryGzipBytes, totalJsGzipBytes, eagerGzipBytes } = value;
  if (!isNonNegativeInteger(entryGzipBytes) || !isNonNegativeInteger(totalJsGzipBytes)) {
    return null;
  }
  if (eagerGzipBytes !== undefined && !isNonNegativeInteger(eagerGzipBytes)) {
    return null;
  }

  // Older two-field lines are valid and simply omit the eager byte count.
  if (eagerGzipBytes === undefined) {
    return { entryGzipBytes, totalJsGzipBytes };
  }
  return { entryGzipBytes, totalJsGzipBytes, eagerGzipBytes };
}

/**
 * Read the exact byte metrics from captured `check:budget` output.
 *
 * Returns `null` when the contract line is missing, malformed, carries a
 * missing/negative/fractional/non-numeric field, or appears more than once
 * (ambiguous). A legacy two-field line without `eagerGzipBytes` is accepted
 * and returned without that property. Values are always finite safe integers,
 * never `NaN`.
 *
 * @param {string} output
 * @returns {{ entryGzipBytes: number, totalJsGzipBytes: number, eagerGzipBytes?: number } | null}
 */
export function parseBudgetMetrics(output) {
  if (typeof output !== 'string') return null;

  let metrics = null;
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith(`${BUDGET_METRICS_PREFIX} `)) continue;
    if (metrics !== null) return null;

    metrics = parsePayload(line.slice(BUDGET_METRICS_PREFIX.length + 1));
    if (metrics === null) return null;
  }

  return metrics;
}
