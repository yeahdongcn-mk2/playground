#!/usr/bin/env node
/**
 * Write the measured gzip budget numbers from `dist/` into README.md,
 * docs/framework.md and docs/score-baseline.json.
 *
 * Measurement comes from the same `measureBudget()` call as
 * `npm run check:budget`; parsing and planning come from the shared
 * `budget-docs` / `budget-docs-writer` modules. Only files whose contents
 * change are written, so a second run with the same `dist/` produces no diff.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BudgetError, measureBudget } from './lib/budget.mjs';
import {
  BudgetDocsWriterError,
  planBudgetDocsWrites,
} from './lib/budget-docs-writer.mjs';

const README_PATH = 'README.md';
const FRAMEWORK_PATH = 'docs/framework.md';
const BASELINE_PATH = 'docs/score-baseline.json';

const USAGE = `Usage: node scripts/sync-budget-docs.mjs [options]

Read the gzip budget measurements from dist/ and write them into
${README_PATH}, ${FRAMEWORK_PATH} and ${BASELINE_PATH}: the budget
numbers, the current Zhen Sha view chunk file name and the exact baseline
bytes. Run \`npm run budget:docs:write\` (or this script) after a build.

Only files whose contents change are written, so running the command again
with the same dist/ produces no diff.

Options:
  -h, --help  show this help

Exit codes:
  0  written or already in sync
  1  the documents or measured report cannot be rewritten without guessing
     (unparseable budget lines, malformed baseline, or a Zhen Sha chunk count
     other than one)
  2  invalid arguments, missing dist/, unreadable or unwritable files`;

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Read one document relative to the repository root, turning a filesystem
 * error into one actionable message instead of a stack trace.
 *
 * @param {string} cwd
 * @param {string} path
 * @returns {string}
 */
function readDocument(cwd, path) {
  try {
    return readFileSync(resolve(cwd, path), 'utf8');
  } catch (error) {
    throw new Error(`无法读取 ${path}：${describeError(error)}`);
  }
}

/**
 * Write the measured budget numbers into the three generated documents.
 *
 * The filesystem root and logger are injectable so the unit tests can run
 * against temporary dist/ and document fixtures; `process.cwd()` is the
 * repository root in normal use.
 *
 * @param {string[]} [argv]
 * @param {{ cwd?: string, logger?: Pick<Console, 'log' | 'error'> }} [options]
 * @returns {number} 0 written or in sync, 1 rewrite error, 2 usage or I/O error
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
    report = measureBudget(resolve(cwd, 'dist'));
  } catch (error) {
    if (error instanceof BudgetError) {
      logger.error(`error: ${error.message}`);
      return 2;
    }
    throw error;
  }

  let readme;
  let framework;
  let baselineText;
  try {
    readme = readDocument(cwd, README_PATH);
    framework = readDocument(cwd, FRAMEWORK_PATH);
    baselineText = readDocument(cwd, BASELINE_PATH);
  } catch (error) {
    logger.error(`error: ${describeError(error)}`);
    return 2;
  }

  let plan;
  try {
    plan = planBudgetDocsWrites({ readme, framework, baselineText, report });
  } catch (error) {
    if (error instanceof BudgetDocsWriterError) {
      logger.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }

  try {
    for (const file of plan.files) {
      if (file.changed) writeFileSync(resolve(cwd, file.path), file.after, 'utf8');
    }
  } catch (error) {
    logger.error(`error: 无法写入预算文档：${describeError(error)}`);
    return 2;
  }

  if (plan.changedPaths.length === 0) {
    logger.log(`OK: ${plan.files.length} 个预算文档已与 dist/ 实测一致，无需修改。`);
    return 0;
  }

  for (const path of plan.changedPaths) logger.log(`updated ${path}`);
  logger.log(`OK: 已同步 ${plan.changedPaths.length} 个预算文档到 dist/ 实测值。`);
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  process.exitCode = main();
}
