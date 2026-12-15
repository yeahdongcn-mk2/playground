import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import playwrightConfig from '../../playwright.config';
import { compareBudgetDocs, readBudgetDocs } from '../../scripts/lib/budget-docs.mjs';
import {
  ENTRY_LIMIT,
  PER_GAME_LIMIT,
  TOTAL_JS_LIMIT,
  measureBudget,
} from '../../scripts/lib/budget.mjs';
import type { BudgetReport } from '../../scripts/lib/budget.mjs';
import { DOC_COUNT_PATHS, parseDocumentedCount } from '../../scripts/lib/doc-counts.mjs';
import {
  EVIDENCE_MATRIX,
  PLAN_1208_CAPTURE_REPORT,
  PLAN_1208_EVIDENCE_DIR,
  assertEvidenceSha256Manifest,
  parseCaptureReport,
} from '../../scripts/lib/plan-1208-evidence.mjs';
import { CHECK_DEFINITIONS, parseBaseline } from '../../scripts/lib/score.mjs';
import {
  bytesFromBudgetReport,
  compareBaselineBytes,
} from '../../scripts/lib/score-baseline-freshness.mjs';

/**
 * Issue #1208 closure guard.
 *
 * The #1208 evidence, docs, e2e counts and score baseline are guarded
 * separately by their own suites. This suite ties the closure together: the
 * evidence entry is reachable from the screenshot source index and matches the
 * committed PNG bytes; the README / docs/framework.md budget figures and
 * docs/score-baseline.json match a fresh production Vite build; the documented
 * e2e counts match `playwright test --list` and the configured projects; and
 * the generated unit-test counts agree across the docs and baseline without
 * committing a generated count. Validation logic stays in the shared
 * `plan-1208-evidence`, `budget-docs`, `score` and `doc-counts` modules.
 *
 * The production build runs into a temporary outDir so the suite works on a
 * clean checkout before `npm run build` and does not touch `dist/`.
 */

vi.setConfig({ testTimeout: 180_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, PLAN_1208_EVIDENCE_DIR);
const EVIDENCE_README_PATH = join(EVIDENCE_DIR, 'README.md');
const DOCS_SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const BASELINE_PATH = join(ROOT, 'docs', 'score-baseline.json');
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const PLAYWRIGHT_BIN = join(
  ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'playwright.cmd' : 'playwright',
);

interface DocumentedE2eCount {
  readonly line: number;
  readonly total: number;
  readonly chromium: number;
  readonly mobile: number;
  readonly mobileWebkit: number;
}

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Extract `[label](target)` targets from Markdown without interpreting HTML. */
function markdownLinkTargets(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (target !== undefined) targets.push(target.replace(/^<|>$/g, ''));
  }
  return targets;
}

/** Resolve a repository-local Markdown target, or return null for URLs/anchors. */
function resolveLocalTarget(fromDir: string, target: string): string | null {
  const pathPart = target.split('#')[0] ?? '';
  if (pathPart === '' || /^[a-z][a-z0-9+.-]*:/i.test(pathPart)) return null;
  return resolve(fromDir, pathPart);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read the documented `npm run test:e2e` total and per-project breakdown. */
function parseDocumentedE2eCount(text: string, file: string): DocumentedE2eCount {
  for (const [index, line] of text.split('\n').entries()) {
    if (!/npm run test:e2e(?![\w:])/.test(line)) continue;
    const totalMatch = /npm run test:e2e(?![\w:])[^\n]*?(\d+)\s+passed/.exec(line);
    if (totalMatch?.[1] === undefined) continue;
    const breakdown = /桌面\s*(\d+)\s*\+\s*手机\s*(\d+)\s*\+\s*WebKit\s*(\d+)/.exec(line);
    if (breakdown === null) {
      throw new Error(
        `${file}:${index + 1}: npm run test:e2e 计数行缺少 "桌面 N + 手机 N + WebKit N" 分项：${line.trim()}`,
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
  throw new Error(`${file}: 找不到 npm run test:e2e 的计数行`);
}

/** Count Playwright `--list` tests per project from the JSON reporter output. */
function parsePlaywrightCounts(text: string): {
  total: number;
  byProject: Record<string, number>;
} {
  const report: unknown = JSON.parse(text);
  if (!isRecord(report) || !Array.isArray(report.suites)) {
    throw new Error('playwright test --list JSON is missing a suites array');
  }
  let total = 0;
  const byProject: Record<string, number> = {};
  const visit = (suites: unknown[]): void => {
    for (const suite of suites) {
      if (!isRecord(suite)) {
        throw new Error('playwright test --list JSON contains a non-object suite');
      }
      if (Array.isArray(suite.specs)) {
        for (const spec of suite.specs) {
          if (!isRecord(spec) || !Array.isArray(spec.tests)) {
            throw new Error('playwright test --list spec is missing tests');
          }
          for (const test of spec.tests) {
            if (!isRecord(test) || typeof test.projectName !== 'string') {
              throw new Error('playwright test --list test is missing its projectName');
            }
            total += 1;
            byProject[test.projectName] = (byProject[test.projectName] ?? 0) + 1;
          }
        }
      }
      if (Array.isArray(suite.suites)) visit(suite.suites);
    }
  };
  visit(report.suites);
  return { total, byProject };
}

describe('evidence/plan-1208 closure entry and index', () => {
  it('exists and is reachable from the docs/screenshots source index', () => {
    expect(existsSync(EVIDENCE_DIR), PLAN_1208_EVIDENCE_DIR).toBe(true);
    expect(existsSync(EVIDENCE_README_PATH), 'evidence/plan-1208/README.md').toBe(true);

    const targets = markdownLinkTargets(read(DOCS_SCREENSHOTS_README_PATH))
      .map((target) =>
        resolveLocalTarget(dirname(DOCS_SCREENSHOTS_README_PATH), target),
      )
      .filter((target): target is string => target !== null);
    const linksToEvidence = targets.filter((target) => target === EVIDENCE_README_PATH);

    expect(
      linksToEvidence.length,
      'docs/screenshots/README.md 应链接到 evidence/plan-1208/README.md',
    ).toBeGreaterThan(0);
    expect(existsSync(EVIDENCE_README_PATH)).toBe(true);
  });

  it('keeps every local evidence README link resolvable and all twenty captures linked', () => {
    const readmeDir = dirname(EVIDENCE_README_PATH);
    const localTargets = markdownLinkTargets(read(EVIDENCE_README_PATH))
      .map((target) => resolveLocalTarget(readmeDir, target))
      .filter((target): target is string => target !== null);

    expect(localTargets.length).toBeGreaterThanOrEqual(EVIDENCE_MATRIX.length);
    for (const target of localTargets) {
      expect(existsSync(target), `evidence README 链接目标不存在：${target}`).toBe(true);
    }

    const linked = new Set(localTargets);
    for (const entry of EVIDENCE_MATRIX) {
      const path = join(ROOT, entry.file);
      expect(existsSync(path), `${entry.file} 必须存在`).toBe(true);
      expect(linked.has(path), `evidence/plan-1208/README.md 缺少 ${entry.file} 的链接`).toBe(
        true,
      );
    }
  });

  it('parses the capture report through the shared contract and re-hashes every PNG', () => {
    const report = parseCaptureReport(JSON.parse(read(join(ROOT, PLAN_1208_CAPTURE_REPORT))), {
      source: PLAN_1208_CAPTURE_REPORT,
    });
    const actualHashes: Record<string, string> = {};
    for (const entry of EVIDENCE_MATRIX) {
      actualHashes[entry.file] = sha256File(join(ROOT, entry.file));
    }

    const manifest = assertEvidenceSha256Manifest(report, actualHashes, {
      source: PLAN_1208_CAPTURE_REPORT,
      label: 'evidence/plan-1208 sha256 manifest',
    });

    expect(manifest.map((entry) => entry.file)).toEqual(
      EVIDENCE_MATRIX.map((entry) => entry.file),
    );
    expect(manifest.map((entry) => entry.sha256)).toEqual(
      EVIDENCE_MATRIX.map((entry) => actualHashes[entry.file]),
    );
  });
});

describe('Issue #1208 closure docs, budget and baseline', () => {
  let buildRoot = '';
  let buildReport: BudgetReport | undefined;

  beforeAll(() => {
    buildRoot = mkdtempSync(join(tmpdir(), 'plan-1208-closure-build-'));
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' };
    delete env.PAGES_BASE_PATH;
    const result = spawnSync(
      process.execPath,
      [VITE_BIN, 'build', '--outDir', buildRoot, '--emptyOutDir'],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env,
        timeout: 120_000,
      },
    );
    expect(
      result.error,
      `vite build failed: ${String(result.error)}\n${result.stdout}\n${result.stderr}`,
    ).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    buildReport = measureBudget(buildRoot);
  }, 180_000);

  afterAll(() => {
    if (buildRoot !== '') {
      rmSync(buildRoot, { recursive: true, force: true });
    }
  });

  it('keeps the README and docs/framework.md budget figures in sync with the measured build', () => {
    const report = buildReport;
    if (report === undefined) throw new Error('production build was not measured');
    const docs = readBudgetDocs({
      readme: read(join(ROOT, 'README.md')),
      framework: read(join(ROOT, 'docs', 'framework.md')),
    });

    expect(compareBudgetDocs(docs, report)).toEqual([]);
  });

  it('keeps the measured build within the #1208 budget and free of Phaser chunks', () => {
    const report = buildReport;
    if (report === undefined) throw new Error('production build was not measured');

    expect(ENTRY_LIMIT).toBe(51_200);
    expect(TOTAL_JS_LIMIT).toBe(184_320);
    expect(PER_GAME_LIMIT).toBe(35 * 1024);
    expect(report.failures).toEqual([]);
    expect(report.entry.gzipBytes).toBeLessThanOrEqual(51_200);
    expect(report.allJs.gzipBytes).toBeLessThanOrEqual(184_320);
    expect(report.zhenSha.gzipBytes).toBeLessThanOrEqual(PER_GAME_LIMIT);
    expect(report.zhenSha.chunks).toHaveLength(1);
    expect(report.allJs.files.filter((file) => /phaser/i.test(file))).toEqual([]);
    expect(report.entry.file).not.toMatch(/phaser/i);
  });

  it('keeps docs/score-baseline.json byte readings and checks aligned with the measured build', () => {
    const report = buildReport;
    if (report === undefined) throw new Error('production build was not measured');
    const baseline = parseBaseline(read(BASELINE_PATH), 'docs/score-baseline.json');

    expect(baseline.entryGzipBytes).not.toBeNull();
    expect(baseline.totalJsGzipBytes).not.toBeNull();
    const comparison = compareBaselineBytes(bytesFromBudgetReport(report), baseline);
    expect(
      comparison.mismatches,
      'docs/score-baseline.json 的字节读数应与实测构建逐字节一致',
    ).toEqual([]);
    expect(comparison.fresh).toBe(true);
    expect(comparison.comparisons.map((row) => row.field)).toEqual([
      'entryGzipBytes',
      'totalJsGzipBytes',
    ]);

    for (const definition of CHECK_DEFINITIONS) {
      expect(baseline.checks[definition.name], `docs/score-baseline.json checks.${definition.name}`).toBe(
        'pass',
      );
    }
  });

  it('keeps the generated unit-test count consistent across docs and the baseline', () => {
    const baseline = parseBaseline(read(BASELINE_PATH), 'docs/score-baseline.json');
    expect(baseline.unitTests).not.toBeNull();
    expect(DOC_COUNT_PATHS).toEqual([
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
    ]);

    for (const path of DOC_COUNT_PATHS) {
      const documented = parseDocumentedCount(read(join(ROOT, path)), path);
      expect(
        documented.count,
        `${path}:${documented.line} 的单测计数应与 docs/score-baseline.json 的 unitTests 一致`,
      ).toBe(baseline.unitTests);
    }
  });

  it('keeps the documented e2e counts in sync with playwright.config.ts and the listed suite', () => {
    const projects = (
      (playwrightConfig as unknown as { projects?: { name?: string }[] }).projects ?? []
    ).map((project) => project.name);
    expect(projects).toEqual(['chromium', 'mobile', 'mobile-webkit']);

    const result = spawnSync(
      PLAYWRIGHT_BIN,
      ['test', '--list', '--reporter=json'],
      {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 60_000,
        maxBuffer: 20 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(
      result.status,
      `playwright test --list 退出码 ${String(result.status)}：${result.stderr}`,
    ).toBe(0);

    const measured = parsePlaywrightCounts(result.stdout);
    expect(Object.keys(measured.byProject).sort()).toEqual([...projects].sort());
    expect(
      (measured.byProject.chromium ?? 0) +
        (measured.byProject.mobile ?? 0) +
        (measured.byProject['mobile-webkit'] ?? 0),
    ).toBe(measured.total);

    for (const path of ['README.md', 'docs/framework.md']) {
      const documented = parseDocumentedE2eCount(read(join(ROOT, path)), path);
      expect(documented.total, `${path}:${documented.line} e2e 总数`).toBe(measured.total);
      expect(documented.chromium, `${path}:${documented.line} 桌面 chromium`).toBe(
        measured.byProject.chromium ?? 0,
      );
      expect(documented.mobile, `${path}:${documented.line} 手机 mobile`).toBe(
        measured.byProject.mobile ?? 0,
      );
      expect(documented.mobileWebkit, `${path}:${documented.line} 手机 mobile-webkit`).toBe(
        measured.byProject['mobile-webkit'] ?? 0,
      );
    }
  });
});
