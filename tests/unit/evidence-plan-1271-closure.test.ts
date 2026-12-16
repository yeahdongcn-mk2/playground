import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import playwrightConfig from '../../playwright.config';
import {
  BudgetDocsError,
  compareBudgetDocs,
  readBudgetDocs,
} from '../../scripts/lib/budget-docs.mjs';
import {
  ENTRY_LIMIT,
  PER_GAME_LIMIT,
  TOTAL_JS_LIMIT,
  measureBudget,
} from '../../scripts/lib/budget.mjs';
import type { BudgetReport } from '../../scripts/lib/budget.mjs';
import {
  DOC_COUNT_PATHS,
  DocCountsError,
  parseDocumentedCount,
} from '../../scripts/lib/doc-counts.mjs';
import {
  E2eDocCountsError,
  PLAYWRIGHT_LIST_REPORT_PATH,
  collectPlaywrightListSync,
  parseDocumentedE2eCount,
  parsePlaywrightList,
  verifyE2eDocCounts,
} from '../../scripts/lib/e2e-doc-counts.mjs';
import type {
  E2eCounts,
  E2eDocument,
  PlaywrightListCounts,
} from '../../scripts/lib/e2e-doc-counts.mjs';
import {
  EVIDENCE_MATRIX,
  PLAN_1271_CAPTURE_REPORT,
  PLAN_1271_EVIDENCE_DIR,
  assertEvidenceSha256Manifest,
  parseCaptureReport,
  // @ts-expect-error the shared JS contract module has no sibling `.d.mts`
  // because that declaration path is outside this subtask's declared scope;
  // the guard types the subset of values it inspects locally below.
} from '../../scripts/lib/plan-1271-evidence.mjs';
import { CHECK_DEFINITIONS, parseBaseline } from '../../scripts/lib/score.mjs';
import type { ScoreBaseline } from '../../scripts/lib/score.mjs';
import {
  bytesFromBudgetReport,
  compareBaselineBytes,
} from '../../scripts/lib/score-baseline-freshness.mjs';

/**
 * Issue #1271 closure guard.
 *
 * The #1271 difficulty evidence, docs, e2e counts and score baseline are
 * guarded separately by their own suites. This suite ties the closure together
 * in the same way as `evidence-plan-1208-closure.test.ts`: the evidence entry
 * is reachable from the screenshot source index and matches the committed PNG
 * bytes; the README / docs/framework.md budget figures and
 * docs/score-baseline.json match a fresh production Vite build; the documented
 * e2e counts match `playwright test --list` and the configured projects; and the
 * generated unit-test counts agree across the docs and baseline without
 * committing a generated count. Validation logic stays in the shared
 * `plan-1271-evidence`, `budget-docs`, `score`, `score-baseline-freshness`,
 * `doc-counts` and `e2e-doc-counts` modules.
 *
 * The production build runs into a temporary outDir so the suite works on a
 * clean checkout before `npm run build` and does not touch `dist/`. Each guard
 * also exercises mutated copies of the committed inputs to prove that deleting
 * or editing the evidence index, budget figures, baseline bytes or counts makes
 * the guard fail.
 */

vi.setConfig({ testTimeout: 180_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, PLAN_1271_EVIDENCE_DIR);
const EVIDENCE_README_PATH = join(EVIDENCE_DIR, 'README.md');
const DOCS_SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');
const BASELINE_PATH = join(ROOT, 'docs', 'score-baseline.json');
const CAPTURE_REPORT_PATH = join(ROOT, PLAN_1271_CAPTURE_REPORT);
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

interface EvidenceMatrixEntry {
  readonly file: string;
  readonly phase: string;
  readonly game: string;
  readonly viewport: string;
}

interface EvidenceCapture {
  readonly file: string;
  readonly phase: string;
  readonly game: string;
  readonly viewport: string;
  readonly sha256: string;
}

interface EvidenceCaptureReport {
  readonly captures: readonly EvidenceCapture[];
}

interface EvidenceManifestEntry {
  readonly file: string;
  readonly phase: string;
  readonly game: string;
  readonly viewport: string;
  readonly sha256: string;
}

interface DocText {
  readonly path: string;
  readonly text: string;
}

const MATRIX = EVIDENCE_MATRIX as readonly EvidenceMatrixEntry[];

const EXPORTED_E2E_PROJECTS = ['chromium', 'mobile', 'mobile-webkit'] as const;

const EXPECTED_CHECK_NAMES = [
  'lint',
  'check:budget',
  'verify:doc-counts',
  'verify:screenshots:doc-dims',
  'verify:screenshots:sha256',
  'verify:screenshots:webkit',
] as const;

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

function localLinkTargets(text: string, fromDir: string): string[] {
  return markdownLinkTargets(text)
    .map((target) => resolveLocalTarget(fromDir, target))
    .filter((target): target is string => target !== null);
}

/** Problems preventing the evidence entry from being reached via the index. */
function evidenceEntryProblems(
  indexText: string,
  indexDir: string,
  evidenceReadmePath: string,
): string[] {
  const problems: string[] = [];
  const targets = localLinkTargets(indexText, indexDir);
  if (!targets.includes(evidenceReadmePath)) {
    problems.push(
      'docs/screenshots/README.md 应链接到 evidence/plan-1271/README.md',
    );
  }
  return problems;
}

/** Problems in the evidence README index and its linked capture files. */
function evidenceReadmeProblems(
  readmeText: string,
  readmePath: string,
  matrix: readonly EvidenceMatrixEntry[],
): string[] {
  const problems: string[] = [];
  const targets = localLinkTargets(readmeText, dirname(readmePath));
  for (const target of targets) {
    if (!existsSync(target)) {
      problems.push(`evidence README 链接目标不存在：${target}`);
    }
  }
  const linked = new Set(targets);
  for (const entry of matrix) {
    const path = join(ROOT, entry.file);
    if (!existsSync(path)) {
      problems.push(`${entry.file} 必须存在`);
    }
    if (!linked.has(path)) {
      problems.push(`evidence/plan-1271/README.md 缺少 ${entry.file} 的链接`);
    }
  }
  if (targets.length < matrix.length) {
    problems.push(
      `evidence/plan-1271/README.md 本地链接数 ${targets.length} 少于矩阵 ${matrix.length}`,
    );
  }
  return problems;
}

function budgetDocsProblems(
  readmeText: string,
  frameworkText: string,
  report: BudgetReport,
): string[] {
  return compareBudgetDocs(
    readBudgetDocs({ readme: readmeText, framework: frameworkText }),
    report,
  );
}

function baselineGuardProblems(
  baseline: ScoreBaseline,
  report: BudgetReport,
): string[] {
  const problems: string[] = [];
  const comparison = compareBaselineBytes(bytesFromBudgetReport(report), baseline);
  for (const mismatch of comparison.mismatches) {
    problems.push(
      `${mismatch.field}: 实测 ${mismatch.measured} 字节，基线 ${mismatch.baseline} 字节`,
    );
  }
  for (const name of EXPECTED_CHECK_NAMES) {
    if (baseline.checks[name] !== 'pass') {
      problems.push(`checks.${name} 应为 pass，实际 ${String(baseline.checks[name])}`);
    }
  }
  return problems;
}

function unitCountProblems(
  documents: readonly DocText[],
  baselineUnitTests: number | null,
): string[] {
  if (baselineUnitTests === null) {
    return ['docs/score-baseline.json 缺少 unitTests'];
  }
  const problems: string[] = [];
  for (const document of documents) {
    const documented = parseDocumentedCount(document.text, document.path);
    if (documented.count !== baselineUnitTests) {
      problems.push(
        `${document.path}:${documented.line} 单测计数 ${documented.count} 与基线 ${baselineUnitTests} 不一致`,
      );
    }
  }
  return problems;
}

function expectedE2eCounts(measured: PlaywrightListCounts): E2eCounts {
  return {
    total: measured.total,
    chromium: measured.byProject.chromium ?? 0,
    mobile: measured.byProject.mobile ?? 0,
    mobileWebkit: measured.byProject['mobile-webkit'] ?? 0,
  };
}

function editDocumentedUnitCount(text: string, file: string): string {
  const parsed = parseDocumentedCount(text, file);
  const lines = text.split('\n');
  const line = lines[parsed.line - 1] ?? '';
  const edited = line.replace(
    /(\d+)(\s+(?:passed|个用例))/,
    (_match: string, count: string, suffix: string) =>
      `${Number(count) + 1}${suffix}`,
  );
  if (edited === line) {
    throw new Error(`${file}: unable to locate the documented unit count`);
  }
  lines[parsed.line - 1] = edited;
  return lines.join('\n');
}

function removeDocumentedUnitCount(text: string, file: string): string {
  const parsed = parseDocumentedCount(text, file);
  const lines = text.split('\n');
  const line = lines[parsed.line - 1] ?? '';
  const removed = line.replace(/\d+\s+(?:passed|个用例)/, '');
  if (removed === line) {
    throw new Error(`${file}: unable to remove the documented unit count`);
  }
  lines[parsed.line - 1] = removed;
  return lines.join('\n');
}

function editDocumentedE2eTotal(text: string, file: string): string {
  const parsed = parseDocumentedE2eCount(text, file);
  const lines = text.split('\n');
  const line = lines[parsed.line - 1] ?? '';
  const edited = line.replace(
    `${parsed.total} passed`,
    `${parsed.total - 1} passed`,
  );
  if (edited === line) {
    throw new Error(`${file}: unable to locate the documented e2e count`);
  }
  lines[parsed.line - 1] = edited;
  return lines.join('\n');
}

function removeDocumentedE2eTotal(text: string, file: string): string {
  const parsed = parseDocumentedE2eCount(text, file);
  const lines = text.split('\n');
  const line = lines[parsed.line - 1] ?? '';
  const removed = line.replace(`${parsed.total} passed`, '');
  if (removed === line) {
    throw new Error(`${file}: unable to remove the documented e2e count`);
  }
  lines[parsed.line - 1] = removed;
  return lines.join('\n');
}

function requireBuildReport(report: BudgetReport | undefined): BudgetReport {
  if (report === undefined) throw new Error('production build was not measured');
  return report;
}

describe('evidence/plan-1271 closure entry and index', () => {
  it('exists and is reachable from the docs/screenshots source index', () => {
    expect(existsSync(EVIDENCE_DIR), PLAN_1271_EVIDENCE_DIR).toBe(true);
    expect(existsSync(EVIDENCE_README_PATH), 'evidence/plan-1271/README.md').toBe(
      true,
    );
    expect(
      evidenceEntryProblems(
        read(DOCS_SCREENSHOTS_README_PATH),
        dirname(DOCS_SCREENSHOTS_README_PATH),
        EVIDENCE_README_PATH,
      ),
    ).toEqual([]);
  });

  it('keeps every local evidence README link resolvable and all sixteen captures linked', () => {
    expect(MATRIX).toHaveLength(16);
    expect(MATRIX.map((entry) => basename(entry.file))).toEqual([
      ...new Set(MATRIX.map((entry) => basename(entry.file))),
    ]);
    expect(
      evidenceReadmeProblems(
        read(EVIDENCE_README_PATH),
        EVIDENCE_README_PATH,
        MATRIX,
      ),
    ).toEqual([]);
    for (const entry of MATRIX) {
      expect(existsSync(join(ROOT, entry.file)), `${entry.file} 必须存在`).toBe(
        true,
      );
    }
  });

  it('parses the capture report through the shared contract and re-hashes all sixteen PNGs', () => {
    const report = parseCaptureReport(JSON.parse(read(CAPTURE_REPORT_PATH)), {
      source: PLAN_1271_CAPTURE_REPORT,
    }) as EvidenceCaptureReport;
    expect(report.captures).toHaveLength(16);
    expect(new Set(report.captures.map((capture) => capture.file)).size).toBe(16);

    const actualHashes: Record<string, string> = {};
    for (const entry of MATRIX) {
      actualHashes[entry.file] = sha256File(join(ROOT, entry.file));
    }
    expect(Object.keys(actualHashes)).toHaveLength(16);

    const manifest = assertEvidenceSha256Manifest(report, actualHashes, {
      source: PLAN_1271_CAPTURE_REPORT,
      label: 'evidence/plan-1271 sha256 manifest',
    }) as EvidenceManifestEntry[];

    expect(manifest.map((entry) => entry.file)).toEqual(
      MATRIX.map((entry) => entry.file),
    );
    expect(manifest.map((entry) => entry.sha256)).toEqual(
      MATRIX.map((entry) => actualHashes[entry.file]),
    );
  });

  it('fails the guard when the source index or capture links are removed or hashes drift', () => {
    const screenshotsReadme = read(DOCS_SCREENSHOTS_README_PATH);
    const trimmedIndex = screenshotsReadme.replace(
      /\]\(([^)\s]*evidence\/plan-1271\/README\.md)\)/g,
      ']($1.missing)',
    );
    expect(trimmedIndex).not.toBe(screenshotsReadme);
    expect(
      evidenceEntryProblems(
        trimmedIndex,
        dirname(DOCS_SCREENSHOTS_README_PATH),
        EVIDENCE_README_PATH,
      ).length,
    ).toBeGreaterThan(0);

    const first = MATRIX[0];
    if (first === undefined) throw new Error('empty evidence matrix');
    const name = basename(first.file);
    const evidenceReadme = read(EVIDENCE_README_PATH);
    const removedLink = evidenceReadme.replaceAll(`](${name})`, '](missing.png)');
    expect(removedLink).not.toBe(evidenceReadme);
    const problems = evidenceReadmeProblems(removedLink, EVIDENCE_README_PATH, MATRIX);
    expect(problems.join('\n')).toContain(first.file);

    const report = parseCaptureReport(JSON.parse(read(CAPTURE_REPORT_PATH)), {
      source: PLAN_1271_CAPTURE_REPORT,
    }) as EvidenceCaptureReport;
    const actualHashes: Record<string, string> = {};
    for (const entry of MATRIX) {
      actualHashes[entry.file] = sha256File(join(ROOT, entry.file));
    }
    const driftedHashes = { ...actualHashes, [first.file]: '0'.repeat(64) };
    expect(() =>
      assertEvidenceSha256Manifest(report, driftedHashes, {
        source: PLAN_1271_CAPTURE_REPORT,
        label: 'evidence/plan-1271 sha256 manifest',
      }),
    ).toThrow(/sha256/);

    const rawReport = JSON.parse(read(CAPTURE_REPORT_PATH)) as {
      captures: Array<{ sha256: string }>;
    };
    const firstCapture = rawReport.captures[0];
    if (firstCapture === undefined) throw new Error('capture report is empty');
    firstCapture.sha256 = '0'.repeat(64);
    expect(() =>
      assertEvidenceSha256Manifest(rawReport, actualHashes, {
        source: PLAN_1271_CAPTURE_REPORT,
        label: 'evidence/plan-1271 sha256 manifest',
      }),
    ).toThrow(/sha256/);
  });
});

describe('Issue #1271 closure docs, budget and baseline', () => {
  let buildRoot = '';
  let buildReport: BudgetReport | undefined;

  beforeAll(() => {
    buildRoot = mkdtempSync(join(tmpdir(), 'plan-1271-closure-build-'));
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
    const report = requireBuildReport(buildReport);
    expect(
      budgetDocsProblems(read(README_PATH), read(FRAMEWORK_PATH), report),
    ).toEqual([]);
  });

  it('keeps the measured build within the shared budget', () => {
    const report = requireBuildReport(buildReport);
    expect(report.failures).toEqual([]);
    expect(report.entry.gzipBytes).toBeLessThanOrEqual(ENTRY_LIMIT);
    expect(report.allJs.gzipBytes).toBeLessThanOrEqual(TOTAL_JS_LIMIT);
    expect(report.zhenSha.gzipBytes).toBeLessThanOrEqual(PER_GAME_LIMIT);
  });

  it('keeps docs/score-baseline.json byte readings and six checks aligned with the measured build', () => {
    const report = requireBuildReport(buildReport);
    const baseline = parseBaseline(read(BASELINE_PATH), 'docs/score-baseline.json');

    expect(CHECK_DEFINITIONS.map((definition) => definition.name)).toEqual([
      ...EXPECTED_CHECK_NAMES,
    ]);
    expect(baseline.entryGzipBytes).not.toBeNull();
    expect(baseline.totalJsGzipBytes).not.toBeNull();
    expect(baselineGuardProblems(baseline, report)).toEqual([]);

    const comparison = compareBaselineBytes(bytesFromBudgetReport(report), baseline);
    expect(comparison.fresh).toBe(true);
    expect(comparison.mismatches).toEqual([]);
    expect(comparison.comparisons.map((row) => row.field)).toEqual([
      'entryGzipBytes',
      'totalJsGzipBytes',
    ]);
  });

  it('keeps the generated unit-test count consistent across docs and the baseline', () => {
    expect(DOC_COUNT_PATHS).toEqual([
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
    ]);
    const baseline = parseBaseline(read(BASELINE_PATH), 'docs/score-baseline.json');
    expect(baseline.unitTests).not.toBeNull();
    const documents = DOC_COUNT_PATHS.map((path) => ({
      path,
      text: read(join(ROOT, path)),
    }));
    expect(unitCountProblems(documents, baseline.unitTests)).toEqual([]);
  });

  it('reuses the shared cached Playwright manifest instead of spawning again', () => {
    const collection = collectPlaywrightListSync();

    expect(collection.fromCache).toBe(true);
    expect(collection.reportPath).toBe(PLAYWRIGHT_LIST_REPORT_PATH);
    expect(collection.reportText).toContain('"suites"');

    const measured = parsePlaywrightList(collection.reportText, collection.reportPath);
    expect(measured.total).toBeGreaterThan(0);
    expect(Object.keys(measured.byProject).sort()).toEqual([
      ...EXPORTED_E2E_PROJECTS,
    ]);
  });

  it('keeps the documented e2e counts in sync with playwright.config.ts and the listed suite', () => {
    const projects = (
      (playwrightConfig as unknown as { projects?: { name?: string }[] }).projects ?? []
    ).map((project) => project.name);
    expect(projects).toEqual([...EXPORTED_E2E_PROJECTS]);

    const collection = collectPlaywrightListSync();
    expect(collection.reportPath).toBe(PLAYWRIGHT_LIST_REPORT_PATH);
    const measured = parsePlaywrightList(collection.reportText, collection.reportPath);
    expect(Object.keys(measured.byProject).sort()).toEqual(
      [...projects].sort(),
    );
    const expected = expectedE2eCounts(measured);
    expect(
      expected.chromium + expected.mobile + expected.mobileWebkit,
    ).toBe(expected.total);

    const documents: E2eDocument[] = ['README.md', 'docs/framework.md'].map(
      (path) => ({ path, text: read(join(ROOT, path)) }),
    );
    const verification = verifyE2eDocCounts({
      documents,
      reportText: collection.reportText,
      reportPath: collection.reportPath,
      expected,
    });
    expect(verification.problems).toEqual([]);
    expect(verification.documented.map((document) => document.file)).toEqual([
      'README.md',
      'docs/framework.md',
    ]);
    for (const document of documents) {
      const documented = parseDocumentedE2eCount(document.text, document.path);
      expect(documented.total, `${document.path} e2e 总数`).toBe(expected.total);
      expect(documented.chromium, `${document.path} 桌面 chromium`).toBe(
        expected.chromium,
      );
      expect(documented.mobile, `${document.path} 手机 mobile`).toBe(expected.mobile);
      expect(
        documented.mobileWebkit,
        `${document.path} 手机 mobile-webkit`,
      ).toBe(expected.mobileWebkit);
    }
  });

  it('fails the guard when budget figures, baseline bytes or counts are edited or deleted', () => {
    const report = requireBuildReport(buildReport);
    const readme = read(README_PATH);
    const framework = read(FRAMEWORK_PATH);

    const editedBudgetReadme = readme.replace(
      /(Entry JS: [0-9.]+ KB \()([0-9.]+)( KB gzip\))/,
      (_match: string, prefix: string, gzip: string, suffix: string) =>
        `${prefix}${(Number(gzip) + 1).toFixed(2)}${suffix}`,
    );
    expect(editedBudgetReadme).not.toBe(readme);
    const editedBudgetProblems = budgetDocsProblems(
      editedBudgetReadme,
      framework,
      report,
    );
    expect(editedBudgetProblems.length).toBeGreaterThan(0);
    expect(editedBudgetProblems.join('\n')).toContain('Entry JS gzip 体积');

    const editedFramework = framework.replace(
      /(入口 JS 约 )([0-9.]+)( KB gzip)/,
      (_match: string, prefix: string, gzip: string, suffix: string) =>
        `${prefix}${(Number(gzip) + 1).toFixed(2)}${suffix}`,
    );
    expect(editedFramework).not.toBe(framework);
    expect(
      budgetDocsProblems(readme, editedFramework, report).length,
    ).toBeGreaterThan(0);

    const removedBudgetLine = readme
      .split('\n')
      .filter((line) => !line.includes('Entry JS:'))
      .join('\n');
    expect(() =>
      readBudgetDocs({ readme: removedBudgetLine, framework }),
    ).toThrow(BudgetDocsError);

    const baseline = parseBaseline(read(BASELINE_PATH), 'docs/score-baseline.json');
    expect(baseline.entryGzipBytes).not.toBeNull();
    const driftedBytes: ScoreBaseline = {
      ...baseline,
      entryGzipBytes: (baseline.entryGzipBytes ?? 0) + 1,
    };
    const byteComparison = compareBaselineBytes(
      bytesFromBudgetReport(report),
      driftedBytes,
    );
    expect(byteComparison.fresh).toBe(false);
    expect(byteComparison.mismatches.map((row) => row.field)).toEqual([
      'entryGzipBytes',
    ]);
    expect(baselineGuardProblems(driftedBytes, report).join('\n')).toContain(
      'entryGzipBytes',
    );

    const tamperedChecks: ScoreBaseline = {
      ...baseline,
      checks: { ...baseline.checks, lint: 'fail' },
    };
    expect(baselineGuardProblems(tamperedChecks, report).join('\n')).toContain(
      'checks.lint',
    );

    const documents = DOC_COUNT_PATHS.map((path) => ({
      path,
      text: read(join(ROOT, path)),
    }));
    const editedReadme = editDocumentedUnitCount(read(README_PATH), 'README.md');
    const editedDocuments = documents.map((document) =>
      document.path === 'README.md'
        ? { ...document, text: editedReadme }
        : document,
    );
    expect(unitCountProblems(editedDocuments, baseline.unitTests).join('\n')).toContain(
      'README.md',
    );
    expect(
      unitCountProblems(documents, (baseline.unitTests ?? 0) + 1).length,
    ).toBeGreaterThan(0);

    const removedReadme = removeDocumentedUnitCount(read(README_PATH), 'README.md');
    expect(() => parseDocumentedCount(removedReadme, 'README.md')).toThrow(
      DocCountsError,
    );

    const collection = collectPlaywrightListSync();
    const measured = parsePlaywrightList(collection.reportText, collection.reportPath);
    const expected = expectedE2eCounts(measured);
    const editedE2eReadme = editDocumentedE2eTotal(read(README_PATH), 'README.md');
    const editedE2eFramework = editDocumentedE2eTotal(
      read(FRAMEWORK_PATH),
      'docs/framework.md',
    );
    const e2eVerification = verifyE2eDocCounts({
      documents: [
        { path: 'README.md', text: editedE2eReadme },
        { path: 'docs/framework.md', text: editedE2eFramework },
      ],
      reportText: collection.reportText,
      reportPath: collection.reportPath,
      expected,
    });
    expect(
      e2eVerification.problems.filter(
        (problem) =>
          problem.kind === 'documented-mismatch' &&
          problem.field === 'total' &&
          problem.documented === expected.total - 1,
      ),
    ).toHaveLength(2);

    const removedE2eReadme = removeDocumentedE2eTotal(
      read(README_PATH),
      'README.md',
    );
    expect(() =>
      parseDocumentedE2eCount(removedE2eReadme, 'README.md'),
    ).toThrow(E2eDocCountsError);
    expect(() =>
      parseDocumentedE2eCount('npm run test:e2e # 387 passed\n', 'README.md'),
    ).toThrow(/缺少分项/);
    expect(() => parsePlaywrightList('{}', 'fixture.json')).toThrow(
      E2eDocCountsError,
    );
  });
});
