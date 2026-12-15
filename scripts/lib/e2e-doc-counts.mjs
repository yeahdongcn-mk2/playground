/**
 * Shared parsing, verification and single-shot collection for the documented
 * whole-project e2e counts.
 *
 * Two sources of truth are handled here so the docs guard and the #1208
 * closure guard use the same rules instead of keeping separate regexes and
 * JSON traversal code:
 *
 * - the `npm run test:e2e` count line and its `桌面 N + 手机 N + WebKit N`
 *   breakdown in README.md / docs/framework.md;
 * - the JSON reporter output of `playwright test --list`, counted once per
 *   listed test and Playwright project (retry results are ignored).
 *
 * `playwright test --list --reporter=json` is collected at most once per unit
 * test run: `setup` is wired as Vitest's `globalSetup`, writes the manifest to
 * a temporary cache file and exposes its path through
 * `PLAYWRIGHT_LIST_CACHE_ENV`; the in-process collector reuses the file cache
 * and deduplicates repeated / concurrent calls.
 */

import { spawnSync as nodeSpawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

/** Arguments shared by every Playwright manifest collection. */
export const PLAYWRIGHT_LIST_ARGS = Object.freeze([
  'test',
  '--list',
  '--reporter=json',
]);

/** Report path label passed to `verifyE2eDocCounts` by the tests. */
export const PLAYWRIGHT_LIST_REPORT_PATH =
  'playwright test --list --reporter=json';

/** Environment variable pointing test workers at the global manifest cache. */
export const PLAYWRIGHT_LIST_CACHE_ENV =
  'E2E_DOC_COUNTS_PLAYWRIGHT_LIST_FILE';

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_BUFFER = 20 * 1024 * 1024;

const E2E_COMMAND_PATTERN = /npm run test:e2e(?![\w:])/;
// Anchor the count to the e2e command: docs/framework.md also records the
// unit-test count on the same line, before `npm run test:e2e`.
const TOTAL_PATTERN = /npm run test:e2e(?![\w:])[^\r\n]*?(\d+)\s+passed/;
const BREAKDOWN_PATTERN = /桌面\s*(\d+)\s*\+\s*手机\s*(\d+)\s*\+\s*WebKit\s*(\d+)/;

/** Raised when documented e2e counts or Playwright `--list` JSON are malformed. */
export class E2eDocCountsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'E2eDocCountsError';
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fieldLabel(field) {
  switch (field) {
    case 'total':
      return '总数';
    case 'chromium':
      return '桌面（chromium）分项';
    case 'mobile':
      return '手机（mobile）分项';
    case 'mobile-webkit':
      return 'WebKit（mobile-webkit）分项';
    default:
      return field;
  }
}

function projectCount(measurement, project) {
  return measurement.byProject[project] ?? 0;
}

function formatMeasured(measurement) {
  return `总数 ${measurement.total}（桌面 ${projectCount(measurement, 'chromium')} + 手机 ${projectCount(measurement, 'mobile')} + WebKit ${projectCount(measurement, 'mobile-webkit')}）`;
}

function formatExpected(expected) {
  return `总数 ${expected.total}（桌面 ${expected.chromium} + 手机 ${expected.mobile} + WebKit ${expected.mobileWebkit}）`;
}

/**
 * Find the documented e2e count on the same line as `npm run test:e2e`.
 *
 * Earlier mentions of the command without a count (for example a command table
 * row or a prose usage line) are skipped. A line that has `N passed` but lacks
 * the breakdown is an error, and a document that mentions the command without
 * any count line is also an error. The returned line number is 1-based.
 *
 * @param {string} text
 * @param {string} [file]
 * @returns {{
 *   line: number,
 *   total: number,
 *   chromium: number,
 *   mobile: number,
 *   mobileWebkit: number,
 * }}
 */
export function parseDocumentedE2eCount(text, file = 'document') {
  const lines = String(text).split(/\r?\n/);
  let sawCommand = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!E2E_COMMAND_PATTERN.test(line)) continue;
    sawCommand = true;

    const totalMatch = TOTAL_PATTERN.exec(line);
    // Command tables / usage blocks mention the command without a count.
    if (totalMatch?.[1] === undefined) continue;

    const breakdown = BREAKDOWN_PATTERN.exec(line);
    if (breakdown === null) {
      throw new E2eDocCountsError(
        `${file}:${index + 1}: \`npm run test:e2e\` 计数行缺少分项 "桌面 N + 手机 N + WebKit N"（文档行：${line.trim()}）`,
      );
    }

    return {
      line: index + 1,
      total: Number(totalMatch[1]),
      chromium: Number(breakdown[1]),
      mobile: Number(breakdown[2]),
      mobileWebkit: Number(breakdown[3]),
    };
  }

  if (sawCommand) {
    throw new E2eDocCountsError(
      `${file}: npm run test:e2e 同行缺少 "N passed" 计数`,
    );
  }
  throw new E2eDocCountsError(`${file}: 找不到 npm run test:e2e 的计数行`);
}

/**
 * Recursively count `playwright test --list --reporter=json` specs and their
 * tests per Playwright project.
 *
 * Every listed test is counted once even when `results` contains retries. The
 * report is validated up front (JSON, top-level `suites`, nested `suites` /
 * `specs` / `tests` arrays, and non-empty `projectName` strings), but any
 * project name is kept in `byProject` so callers can detect projects outside
 * their fixed desktop / mobile / WebKit counts.
 *
 * @param {string} text
 * @param {string} [source]
 * @returns {{ total: number, byProject: Record<string, number> }}
 */
export function parsePlaywrightList(text, source = 'Playwright --list JSON') {
  let report;
  try {
    report = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new E2eDocCountsError(`${source}: 不是合法的 JSON（${detail}）`);
  }

  if (!isRecord(report) || !Array.isArray(report.suites)) {
    throw new E2eDocCountsError(`${source}: 顶层缺少 suites 数组`);
  }

  const byProject = {};
  let total = 0;

  const visitSuites = (suites, parent) => {
    for (const suite of suites) {
      if (!isRecord(suite)) {
        throw new E2eDocCountsError(`${source}: suites 中的条目不是对象`);
      }
      const suiteTitle = typeof suite.title === 'string' ? suite.title : parent;

      if (suite.specs !== undefined) {
        if (!Array.isArray(suite.specs)) {
          throw new E2eDocCountsError(`${source}: ${suiteTitle} 的 specs 不是数组`);
        }
        for (const spec of suite.specs) {
          if (!isRecord(spec) || !Array.isArray(spec.tests)) {
            throw new E2eDocCountsError(`${source}: ${suiteTitle} 的 spec 缺少 tests 数组`);
          }
          for (const test of spec.tests) {
            if (!isRecord(test) || typeof test.projectName !== 'string') {
              throw new E2eDocCountsError(
                `${source}: ${suiteTitle} 中的 test 缺少 projectName`,
              );
            }
            const projectName = test.projectName;
            if (projectName === '') {
              throw new E2eDocCountsError(
                `${source}: ${suiteTitle} 中的 test 的 projectName 为空`,
              );
            }
            // `results` may contain retries; only the listed test is counted.
            total += 1;
            byProject[projectName] = (byProject[projectName] ?? 0) + 1;
          }
        }
      }

      if (suite.suites !== undefined) {
        if (!Array.isArray(suite.suites)) {
          throw new E2eDocCountsError(`${source}: ${suiteTitle} 的 suites 不是数组`);
        }
        visitSuites(suite.suites, suiteTitle);
      }
    }
  };

  visitSuites(report.suites, 'root');
  return { total, byProject };
}

/**
 * Compare every documented e2e count, the locked expected counts and the
 * Playwright manifest. Throws for malformed inputs; mismatches are returned as
 * problems so callers can report every issue at once.
 *
 * @param {{
 *   documents: Array<{ path: string, text: string }>,
 *   reportText: string,
 *   reportPath?: string,
 *   expected: {
 *     total: number,
 *     chromium: number,
 *     mobile: number,
 *     mobileWebkit: number,
 *   },
 * }} options
 * @returns {{
 *   measured: { total: number, byProject: Record<string, number> },
 *   documented: Array<{
 *     file: string,
 *     line: number,
 *     total: number,
 *     chromium: number,
 *     mobile: number,
 *     mobileWebkit: number,
 *   }>,
 *   problems: Array<{
 *     kind: 'measured-mismatch' | 'documented-mismatch' | 'missing-count',
 *     file: string,
 *     line: number | null,
 *     field: 'total' | 'chromium' | 'mobile' | 'mobile-webkit' | null,
 *     documented: number | null,
 *     measured: number | null,
 *     reason: string,
 *   }>,
 * }}
 */
export function verifyE2eDocCounts({
  documents,
  reportText,
  reportPath = 'Playwright --list JSON',
  expected,
} = {}) {
  if (!Array.isArray(documents)) {
    throw new E2eDocCountsError('documents 必须是文档数组');
  }

  const measured = parsePlaywrightList(reportText, reportPath);
  const measuredLabel = formatMeasured(measured);
  const expectedLabel = formatExpected(expected);
  const problems = [];

  const compareMeasured = (field, actual, wanted) => {
    if (actual === wanted) return;
    problems.push({
      kind: 'measured-mismatch',
      file: reportPath,
      line: null,
      field,
      documented: null,
      measured: actual,
      reason: `${reportPath}: Playwright 清单${fieldLabel(field)}实测 ${actual} 条，与锁定的 ${wanted} 条不一致（实测：${measuredLabel}；锁定：${expectedLabel}）`,
    });
  };

  compareMeasured('total', measured.total, expected.total);
  compareMeasured('chromium', projectCount(measured, 'chromium'), expected.chromium);
  compareMeasured('mobile', projectCount(measured, 'mobile'), expected.mobile);
  compareMeasured(
    'mobile-webkit',
    projectCount(measured, 'mobile-webkit'),
    expected.mobileWebkit,
  );

  for (const [projectName, count] of Object.entries(measured.byProject)) {
    if (count === 0) continue;
    if (
      projectName === 'chromium' ||
      projectName === 'mobile' ||
      projectName === 'mobile-webkit'
    ) {
      continue;
    }
    problems.push({
      kind: 'measured-mismatch',
      file: reportPath,
      line: null,
      field: null,
      documented: null,
      measured: count,
      reason: `${reportPath}: Playwright 清单新增了未纳入计数的项目 ${projectName}（${count} 条），请同步 README/docs 与锁定值（实测：${measuredLabel}；锁定：${expectedLabel}）`,
    });
  }

  const documented = [];

  for (const document of documents) {
    let parsed;
    try {
      parsed = parseDocumentedE2eCount(document.text, document.path);
    } catch (error) {
      if (!(error instanceof E2eDocCountsError)) throw error;
      problems.push({
        kind: 'missing-count',
        file: document.path,
        line: null,
        field: null,
        documented: null,
        measured: measured.total,
        reason: error.message,
      });
      continue;
    }

    documented.push({ file: document.path, ...parsed });

    const comparisons = [
      ['total', parsed.total, measured.total],
      ['chromium', parsed.chromium, projectCount(measured, 'chromium')],
      ['mobile', parsed.mobile, projectCount(measured, 'mobile')],
      ['mobile-webkit', parsed.mobileWebkit, projectCount(measured, 'mobile-webkit')],
    ];

    for (const [field, documentedCount, measuredCount] of comparisons) {
      if (documentedCount === measuredCount) continue;
      problems.push({
        kind: 'documented-mismatch',
        file: document.path,
        line: parsed.line,
        field,
        documented: documentedCount,
        measured: measuredCount,
        reason: `${document.path}:${parsed.line}: 文档${fieldLabel(field)}写 ${documentedCount} 条，Playwright 清单实测 ${measuredCount} 条（文档：${parsed.total} passed（桌面 ${parsed.chromium} + 手机 ${parsed.mobile} + WebKit ${parsed.mobileWebkit}）；实测：${measuredLabel}）`,
      });
    }
  }

  return { measured, documented, problems };
}

function defaultPlaywrightBin(root) {
  return join(
    root,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'playwright.cmd' : 'playwright',
  );
}

function defaultSpawnSync(command, args, options) {
  const result = nodeSpawnSync(command, args, options);
  return {
    status: result.status,
    stdout:
      typeof result.stdout === 'string'
        ? result.stdout
        : String(result.stdout ?? ''),
    stderr:
      typeof result.stderr === 'string'
        ? result.stderr
        : String(result.stderr ?? ''),
    ...(result.error === undefined ? {} : { error: result.error }),
  };
}

function resolveCacheFile(options) {
  if (options.cacheFile === null) return null;
  if (typeof options.cacheFile === 'string' && options.cacheFile !== '') {
    return options.cacheFile;
  }
  if (options.useGlobalCache === false) return null;
  const env = options.env ?? process.env;
  const value = env[PLAYWRIGHT_LIST_CACHE_ENV];
  return typeof value === 'string' && value !== '' ? value : null;
}

function resolveCollectionContext(options) {
  const root = options.root ?? REPOSITORY_ROOT;
  const playwrightBin = options.playwrightBin ?? defaultPlaywrightBin(root);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const cacheFile = resolveCacheFile(options);
  const cacheKey = [root, playwrightBin, cacheFile ?? '<no-file-cache>'].join('\0');
  return { root, playwrightBin, timeoutMs, maxBuffer, cacheFile, cacheKey };
}

const memoryCache = new Map();
const inFlightByKey = new Map();

function readCacheFile(cacheFile) {
  if (cacheFile === null) return null;
  let text;
  try {
    text = readFileSync(cacheFile, 'utf8');
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      return null;
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new E2eDocCountsError(
      `无法读取 Playwright 清单缓存 ${cacheFile}：${detail}`,
    );
  }
  return text.length === 0 ? null : text;
}

function readCachedCollection(options, context) {
  const cached = memoryCache.get(context.cacheKey);
  if (cached !== undefined) return { ...cached, fromCache: true };
  const reportText = readCacheFile(context.cacheFile);
  if (reportText === null) return null;
  const collection = {
    reportText,
    reportPath: PLAYWRIGHT_LIST_REPORT_PATH,
    fromCache: true,
  };
  memoryCache.set(context.cacheKey, collection);
  return collection;
}

function spawnPlaywrightList(options, context) {
  const spawn = options.spawnSync ?? defaultSpawnSync;
  const result = spawn(context.playwrightBin, [...PLAYWRIGHT_LIST_ARGS], {
    cwd: context.root,
    encoding: 'utf8',
    timeout: context.timeoutMs,
    maxBuffer: context.maxBuffer,
  });
  if (result.error !== undefined) {
    throw new E2eDocCountsError(
      `playwright test --list 启动失败：${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new E2eDocCountsError(
      `playwright test --list 退出码 ${String(result.status)}：${result.stderr}`,
    );
  }
  const collection = {
    reportText: result.stdout,
    reportPath: PLAYWRIGHT_LIST_REPORT_PATH,
    fromCache: false,
  };
  memoryCache.set(context.cacheKey, collection);
  return collection;
}

/**
 * Collect the Playwright `--list` JSON report synchronously, reusing the
 * in-process cache and the global cache file written by Vitest's `globalSetup`
 * before spawning anything.
 *
 * @param {{
 *   root?: string,
 *   playwrightBin?: string,
 *   timeoutMs?: number,
 *   maxBuffer?: number,
 *   env?: Record<string, string | undefined>,
 *   cacheFile?: string | null,
 *   useGlobalCache?: boolean,
 *   spawnSync?: (
 *     command: string,
 *     args: readonly string[],
 *     options: {
 *       cwd: string,
 *       encoding: 'utf8',
 *       timeout: number,
 *       maxBuffer: number,
 *     },
 *   ) => {
 *     status: number | null,
 *     stdout: string,
 *     stderr: string,
 *     error?: Error,
 *   },
 * }} [options]
 * @returns {{ reportText: string, reportPath: string, fromCache: boolean }}
 */
export function collectPlaywrightListSync(options = {}) {
  const context = resolveCollectionContext(options);
  const cached = readCachedCollection(options, context);
  if (cached !== null) return cached;
  return spawnPlaywrightList(options, context);
}

/**
 * Async variant used by tests that can await the shared manifest. Concurrent
 * calls for the same cache scope share one in-flight collection, so
 * `playwright test --list --reporter=json` is spawned only once.
 *
 * @param {Parameters<typeof collectPlaywrightListSync>[0]} [options]
 * @returns {Promise<{ reportText: string, reportPath: string, fromCache: boolean }>}
 */
export async function collectPlaywrightList(options = {}) {
  const context = resolveCollectionContext(options);
  const cached = readCachedCollection(options, context);
  if (cached !== null) return cached;

  const inFlight = inFlightByKey.get(context.cacheKey);
  if (inFlight !== undefined) return inFlight;

  const promise = Promise.resolve()
    .then(() => {
      const late = readCachedCollection(options, context);
      if (late !== null) return late;
      return spawnPlaywrightList(options, context);
    })
    .finally(() => {
      if (inFlightByKey.get(context.cacheKey) === promise) {
        inFlightByKey.delete(context.cacheKey);
      }
    });
  inFlightByKey.set(context.cacheKey, promise);
  return promise;
}

/**
 * Clear the in-process collection cache. Intended for tests that inject their
 * own spawn seam; the global cache file and in-flight collection are untouched.
 */
export function resetPlaywrightListCache() {
  memoryCache.clear();
}

/**
 * Vitest `globalSetup`: collect the manifest once for the whole run, write it
 * to a temporary file and point worker processes at it through
 * `PLAYWRIGHT_LIST_CACHE_ENV`. Returns the teardown that removes the file.
 *
 * A failed collection is not cached; the test that actually reads the manifest
 * will attempt the spawn itself and report the concrete error.
 *
 * @returns {() => void}
 */
export function setup() {
  const cacheDir = mkdtempSync(join(tmpdir(), 'e2e-doc-counts-'));
  const cacheFile = join(cacheDir, 'playwright-list.json');
  let exposed = false;

  try {
    const collection = collectPlaywrightListSync({
      cacheFile: null,
      useGlobalCache: false,
    });
    writeFileSync(cacheFile, collection.reportText, 'utf8');
    process.env[PLAYWRIGHT_LIST_CACHE_ENV] = cacheFile;
    exposed = true;
  } catch {
    // Leave the worker to collect and surface the real spawn/exit error.
  }

  return () => {
    if (
      exposed &&
      process.env[PLAYWRIGHT_LIST_CACHE_ENV] === cacheFile
    ) {
      delete process.env[PLAYWRIGHT_LIST_CACHE_ENV];
    }
    rmSync(cacheDir, { recursive: true, force: true });
  };
}
