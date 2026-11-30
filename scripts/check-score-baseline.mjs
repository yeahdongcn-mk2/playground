#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BudgetError, measureBudget } from './lib/budget.mjs';
import {
  BASELINE_RELATIVE_PATH,
  ScoreBaselineFreshnessError,
  bytesFromBudgetReport,
  compareBaselineBytes,
  formatBaselineFreshness,
} from './lib/score-baseline-freshness.mjs';
import { parseBaseline } from './lib/score.mjs';

const USAGE = `Usage: node scripts/check-score-baseline.mjs

Compare the exact gzip byte counts of dist/ with ${BASELINE_RELATIVE_PATH}.
${BASELINE_RELATIVE_PATH} must match the build byte for byte; a stale baseline is
rejected even when the rounded KB figures printed by check:budget would hide the
difference.

Exit codes:
  0 the two byte fields match the build exactly
  1 the baseline is stale; run \`npm run score -- --update\`
  2 dist/ is missing (run \`npm run build\`), the baseline is missing or
    corrupt, a byte field is null, or an argument is invalid`;

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Read `docs/score-baseline.json` under `root` without throwing, so the CLI can
 * print one actionable message instead of a stack trace.
 *
 * @returns {{ baseline: object | null, error: string | null }}
 */
function loadBaseline(root) {
  const path = join(root, BASELINE_RELATIVE_PATH);
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && error.code === 'ENOENT') {
      return {
        baseline: null,
        error: `找不到基线文件 ${BASELINE_RELATIVE_PATH}；请先运行 npm run score -- --update 生成基线。`,
      };
    }
    return {
      baseline: null,
      error: `无法读取基线文件 ${BASELINE_RELATIVE_PATH}：${describeError(error)}`,
    };
  }

  try {
    return { baseline: parseBaseline(text, BASELINE_RELATIVE_PATH), error: null };
  } catch (error) {
    return { baseline: null, error: describeError(error) };
  }
}

/**
 * Compare the exact byte counts of `dist/` with the stored baseline.
 *
 * The filesystem root is injectable so unit tests can run the CLI against
 * temporary dist/docs fixtures; `process.cwd()` is the repository root in
 * normal use.
 *
 * @param {string[]} [argv]
 * @param {{ cwd?: string, logger?: Pick<Console, 'log' | 'error'> }} [options]
 * @returns {number} 0 fresh, 1 stale, 2 dist/baseline/usage error
 */
export function main(
  argv = process.argv.slice(2),
  { cwd = process.cwd(), logger = console } = {},
) {
  for (const arg of argv) {
    if (arg === '-h' || arg === '--help') {
      logger.log(USAGE);
      return 0;
    }
    logger.error(`error: unknown option: ${arg}\n\n${USAGE}`);
    return 2;
  }

  let report;
  try {
    report = measureBudget(join(cwd, 'dist'));
  } catch (error) {
    if (error instanceof BudgetError) {
      logger.error(`错误: ${error.message}`);
      return 2;
    }
    throw error;
  }

  const loaded = loadBaseline(cwd);
  if (loaded.baseline === null) {
    logger.error(`错误: ${loaded.error}`);
    return 2;
  }

  let comparison;
  try {
    comparison = compareBaselineBytes(bytesFromBudgetReport(report), loaded.baseline);
  } catch (error) {
    if (error instanceof ScoreBaselineFreshnessError) {
      logger.error(`错误: ${error.message}`);
      return 2;
    }
    throw error;
  }

  if (!comparison.fresh) {
    logger.error(formatBaselineFreshness(comparison));
    return 1;
  }

  logger.log(formatBaselineFreshness(comparison));
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  process.exitCode = main();
}
