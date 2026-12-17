import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import playwrightConfig from '../../playwright.config';
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE_MANIFEST_PATH,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_MANIFEST_PATH,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  digestProductTreeFiles,
} from '../../evidence/plan-1317/provenance.mjs';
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
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';
import { CHECK_DEFINITIONS, parseBaseline } from '../../scripts/lib/score.mjs';
import type { ScoreBaseline } from '../../scripts/lib/score.mjs';
import {
  bytesFromBudgetReport,
  compareBaselineBytes,
} from '../../scripts/lib/score-baseline-freshness.mjs';

/**
 * Issue #1317 closure guard.
 *
 * The #1317 evidence, docs, e2e counts and score baseline are guarded
 * separately by their own suites. This suite ties the closure together in the
 * same way as `evidence-plan-1208-closure.test.ts` and
 * `evidence-plan-1271-closure.test.ts`: the evidence entry is reachable from
 * the screenshot source index and all 24 PNGs match `capture-report.json` and
 * the pinned product-tree provenance; the README / docs/framework.md budget
 * figures and chunk name, and docs/score-baseline.json's exact bytes and six
 * checks match a fresh production Vite build; the documented e2e counts match
 * `playwright test --list` and the configured projects; and the generated
 * unit-test counts agree across the docs and baseline without committing a
 * generated count. Validation logic stays in the shared `budget-docs`,
 * `score`, `score-baseline-freshness`, `doc-counts` and `e2e-doc-counts`
 * modules.
 *
 * The production build runs into a temporary outDir so the suite works on a
 * clean checkout before `npm run build` and does not touch `dist/`. Each guard
 * also exercises mutated copies of the committed inputs to prove that deleting
 * or editing the evidence index, budget figures, baseline bytes, checks or
 * counts makes the guard fail.
 */

vi.setConfig({ testTimeout: 180_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1317';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const EVIDENCE_README_PATH = join(EVIDENCE_DIR, 'README.md');
const CAPTURE_REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');
const BASELINE_PATH = join(ROOT, 'docs', 'score-baseline.json');
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

type Phase = 'before' | 'after';
type Category = 'game-best' | 'records' | 'breakout-new-record';
type ViewportName = '1440x1000' | '320x640';

interface EvidenceMatrixEntry {
  readonly file: string;
  readonly phase: Phase;
  readonly category: Category;
  readonly game: string;
  readonly viewport: ViewportName;
}

interface EvidenceFileFacts {
  readonly bytes: number;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly category: Category;
  readonly game: string;
  readonly viewport: ViewportName;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureProvenancePin {
  readonly commit: string;
  readonly sha256: string;
  readonly fileCount: number;
}

interface CaptureReport {
  readonly issue: number;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: CaptureProvenancePin;
    readonly after: CaptureProvenancePin;
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly rows: readonly CaptureRow[];
}

interface DocText {
  readonly path: string;
  readonly text: string;
}

const PHASES: readonly Phase[] = ['before', 'after'];
const GAMES = ['snake', 'tetris', '2048', 'breakout'] as const;
const VIEWPORTS: readonly ViewportName[] = ['1440x1000', '320x640'];

function buildEvidenceMatrix(): EvidenceMatrixEntry[] {
  const matrix: EvidenceMatrixEntry[] = [];
  for (const phase of PHASES) {
    for (const game of GAMES) {
      for (const viewport of VIEWPORTS) {
        matrix.push({
          file: `${phase}-${game}-best-${viewport}.png`,
          phase,
          category: 'game-best',
          game,
          viewport,
        });
      }
    }
    for (const viewport of VIEWPORTS) {
      matrix.push({
        file: `${phase}-records-${viewport}.png`,
        phase,
        category: 'records',
        game: 'records',
        viewport,
      });
    }
    for (const viewport of VIEWPORTS) {
      matrix.push({
        file: `${phase}-breakout-new-record-${viewport}.png`,
        phase,
        category: 'breakout-new-record',
        game: 'breakout',
        viewport,
      });
    }
  }
  return matrix;
}

const MATRIX = buildEvidenceMatrix();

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

function pngFacts(path: string): EvidenceFileFacts {
  const buffer = readFileSync(path);
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`${path}: invalid PNG signature`);
  }
  return {
    bytes: buffer.length,
    sha256: sha256File(path),
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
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
      'docs/screenshots/README.md 应链接到 evidence/plan-1317/README.md',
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
    const path = join(EVIDENCE_DIR, entry.file);
    if (!existsSync(path)) {
      problems.push(`${EVIDENCE_RELATIVE}/${entry.file} 必须存在`);
    }
    if (!linked.has(path)) {
      problems.push(`evidence/plan-1317/README.md 缺少 ${entry.file} 的链接`);
    }
  }
  const linkedPngs = new Set(
    targets.filter(
      (target) => target.startsWith(`${EVIDENCE_DIR}/`) && target.endsWith('.png'),
    ),
  );
  if (linkedPngs.size !== matrix.length) {
    problems.push(
      `evidence/plan-1317/README.md 链接的 PNG 数 ${linkedPngs.size} 与矩阵 ${matrix.length} 不一致`,
    );
  }
  return problems;
}

function evidenceCaptureProblems(
  report: CaptureReport,
  matrix: readonly EvidenceMatrixEntry[],
  facts: Readonly<Record<string, EvidenceFileFacts>>,
): string[] {
  const problems: string[] = [];
  if (report.issue !== 1317) {
    problems.push(`capture-report.json issue 应为 1317，实际 ${report.issue}`);
  }
  const expectedFiles = new Set(matrix.map((entry) => entry.file));
  if (report.rows.length !== matrix.length) {
    problems.push(
      `capture-report.json 行数 ${report.rows.length} 与 ${matrix.length} 张 PNG 不一致`,
    );
  }
  const seen = new Set<string>();
  for (const row of report.rows) {
    if (seen.has(row.file)) {
      problems.push(`capture-report.json 重复行 ${row.file}`);
    }
    seen.add(row.file);
    if (!expectedFiles.has(row.file)) {
      problems.push(`capture-report.json 出现未预期行 ${row.file}`);
    }
  }
  for (const entry of matrix) {
    const row = report.rows.find((candidate) => candidate.file === entry.file);
    if (row === undefined) {
      problems.push(`capture-report.json 缺少 ${entry.file} 行`);
      continue;
    }
    for (const field of ['phase', 'category', 'game', 'viewport'] as const) {
      if (row[field] !== entry[field]) {
        problems.push(
          `${entry.file} 的 ${field} 应为 ${entry[field]}，实际 ${row[field]}`,
        );
      }
    }
    const fact = facts[entry.file];
    if (fact === undefined) {
      problems.push(`${EVIDENCE_RELATIVE}/${entry.file} 缺失，无法核对 PNG`);
      continue;
    }
    if (row.bytes !== fact.bytes) {
      problems.push(
        `${entry.file} 报告字节数 ${row.bytes} 与磁盘 ${fact.bytes} 不一致`,
      );
    }
    if (row.sha256 !== fact.sha256) {
      problems.push(`${entry.file} 报告 sha256 与磁盘不一致`);
    }
    if (row.png.width !== fact.width || row.png.height !== fact.height) {
      problems.push(
        `${entry.file} 报告尺寸 ${row.png.width}x${row.png.height} 与磁盘 ${fact.width}x${fact.height} 不一致`,
      );
    }
  }
  return problems;
}

function budgetDocsProblems(
  readmeText: string,
  frameworkText: string,
  report: BudgetReport,
): string[] {
  const problems = compareBudgetDocs(
    readBudgetDocs({ readme: readmeText, framework: frameworkText }),
    report,
  );
  const frameworkFile =
    /当前文件名 `(zhen-sha-view-[^`]+\.js)`/.exec(frameworkText)?.[1];
  if (frameworkFile === undefined) {
    problems.push('docs/framework.md 第 14 节缺少当前 Zhen Sha view chunk 文件名');
  } else if (report.zhenSha.chunks.length === 1) {
    const measuredFile = report.zhenSha.chunks[0]?.file;
    if (measuredFile !== undefined && frameworkFile !== measuredFile) {
      problems.push(
        `docs/framework.md 第 14 节 Zhen Sha view JS chunk 文件名: 文档写 ${frameworkFile}，实测 ${measuredFile}`,
      );
    }
  }
  return problems;
}

function baselineGuardProblems(
  baseline: ScoreBaseline,
  report: BudgetReport,
): string[] {
  const problems: string[] = [];
  if (baseline.entryGzipBytes === null || baseline.totalJsGzipBytes === null) {
    problems.push('docs/score-baseline.json 缺少精确字节字段');
  } else {
    const comparison = compareBaselineBytes(bytesFromBudgetReport(report), baseline);
    for (const mismatch of comparison.mismatches) {
      problems.push(
        `${mismatch.field}: 实测 ${mismatch.measured} 字节，基线 ${mismatch.baseline} 字节`,
      );
    }
  }
  for (const name of EXPECTED_CHECK_NAMES) {
    if (baseline.checks[name] !== 'pass') {
      problems.push(
        `checks.${name} 应为 pass，实际 ${String(baseline.checks[name])}`,
      );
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

function readCaptureReport(): CaptureReport {
  const parsed: unknown = JSON.parse(read(CAPTURE_REPORT_PATH));
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('capture-report.json 顶层必须是对象');
  }
  return parsed as CaptureReport;
}

describe('evidence/plan-1317 closure entry, index and capture manifest', () => {
  it('exists and is reachable from the docs/screenshots source index', () => {
    expect(existsSync(EVIDENCE_DIR), EVIDENCE_RELATIVE).toBe(true);
    expect(existsSync(EVIDENCE_README_PATH), 'evidence/plan-1317/README.md').toBe(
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

  it('keeps every local evidence README link resolvable and all 24 captures linked', () => {
    expect(MATRIX).toHaveLength(24);
    expect(new Set(MATRIX.map((entry) => entry.file)).size).toBe(24);
    expect(MATRIX.filter((entry) => entry.category === 'game-best')).toHaveLength(16);
    expect(MATRIX.filter((entry) => entry.category === 'records')).toHaveLength(4);
    expect(
      MATRIX.filter((entry) => entry.category === 'breakout-new-record'),
    ).toHaveLength(4);
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.png'))
        .sort(),
    ).toEqual(MATRIX.map((entry) => entry.file).sort());
    expect(
      evidenceReadmeProblems(
        read(EVIDENCE_README_PATH),
        EVIDENCE_README_PATH,
        MATRIX,
      ),
    ).toEqual([]);
  });

  it('keeps the 24 PNGs consistent with capture-report.json and the provenance manifests', () => {
    const report = readCaptureReport();
    const facts: Record<string, EvidenceFileFacts> = {};
    for (const entry of MATRIX) {
      facts[entry.file] = pngFacts(join(EVIDENCE_DIR, entry.file));
    }
    expect(evidenceCaptureProblems(report, MATRIX, facts)).toEqual([]);

    const beforeManifest = readProductTreeManifest(
      BEFORE_PRODUCT_TREE_MANIFEST_PATH,
      {
        expectedCommit: BEFORE_PRODUCT_COMMIT,
        expectedSha256: BEFORE_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1317/before-product-tree.json',
      },
    );
    const afterManifest = readProductTreeManifest(
      AFTER_PRODUCT_TREE_MANIFEST_PATH,
      {
        expectedCommit: AFTER_PRODUCT_COMMIT,
        expectedSha256: AFTER_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1317/after-product-tree.json',
      },
    );
    expect(beforeManifest.fileCount).toBe(BEFORE_FILE_COUNT);
    expect(afterManifest.fileCount).toBe(AFTER_FILE_COUNT);
    expect(beforeManifest.productTreeSha256).toBe(
      digestProductTreeFiles(beforeManifest.files),
    );
    expect(afterManifest.productTreeSha256).toBe(
      digestProductTreeFiles(afterManifest.files),
    );
    expect(beforeManifest.productTreeSha256).not.toBe(
      afterManifest.productTreeSha256,
    );

    expect(report.baselineCommit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_PRODUCT_SHORT);
    expect(report.afterCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.provenance).toEqual({
      before: {
        commit: beforeManifest.commit,
        sha256: beforeManifest.productTreeSha256,
        fileCount: beforeManifest.fileCount,
      },
      after: {
        commit: afterManifest.commit,
        sha256: afterManifest.productTreeSha256,
        fileCount: afterManifest.fileCount,
      },
      productTreeRoots: PRODUCT_TREE_ROOTS,
    });
    expect(report.afterBuildTree).toEqual({
      root: '.plan/plan-1317-after',
      productTreeSha256: afterManifest.productTreeSha256,
      fileCount: afterManifest.fileCount,
    });
  });

  it('fails the guard when the source index, capture links or report rows are tampered with', () => {
    const screenshotsReadme = read(DOCS_SCREENSHOTS_README_PATH);
    const trimmedIndex = screenshotsReadme.replace(
      /\]\(([^)\s]*evidence\/plan-1317\/README\.md)\)/g,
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
    const evidenceReadme = read(EVIDENCE_README_PATH);
    const removedLink = evidenceReadme.replaceAll(
      `](./${basename(first.file)})`,
      '](./missing.png)',
    );
    expect(removedLink).not.toBe(evidenceReadme);
    expect(
      evidenceReadmeProblems(removedLink, EVIDENCE_README_PATH, MATRIX).join('\n'),
    ).toContain(first.file);

    const report = readCaptureReport();
    const facts: Record<string, EvidenceFileFacts> = {};
    for (const entry of MATRIX) {
      facts[entry.file] = pngFacts(join(EVIDENCE_DIR, entry.file));
    }
    const tamperedRows = {
      ...report,
      rows: report.rows.slice(1),
    };
    expect(
      evidenceCaptureProblems(tamperedRows, MATRIX, facts).join('\n'),
    ).toContain(first.file);
    const driftedRows = {
      ...report,
      rows: report.rows.map((row, index) =>
        index === 0 ? { ...row, sha256: '0'.repeat(64) } : row,
      ),
    };
    expect(
      evidenceCaptureProblems(driftedRows, MATRIX, facts).join('\n'),
    ).toContain('sha256');
  });
});

describe('Issue #1317 closure docs, budget and baseline', () => {
  let buildRoot = '';
  let buildReport: BudgetReport | undefined;

  beforeAll(() => {
    buildRoot = mkdtempSync(join(tmpdir(), 'plan-1317-closure-build-'));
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

  it('keeps the README and docs/framework.md budget figures and chunk name in sync with the measured build', () => {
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
    expect(Object.keys(measured.byProject).sort()).toEqual([...projects].sort());
    const expected = expectedE2eCounts(measured);
    expect(expected.chromium + expected.mobile + expected.mobileWebkit).toBe(
      expected.total,
    );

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

  it('fails the guard when budget figures, chunk names, baseline bytes, checks or counts are edited or deleted', () => {
    const report = requireBuildReport(buildReport);
    const readme = read(README_PATH);
    const framework = read(FRAMEWORK_PATH);

    const editedEntryReadme = readme.replace(
      /(Entry JS: [0-9.]+ KB \()([0-9.]+)( KB gzip\))/,
      (_match: string, prefix: string, gzip: string, suffix: string) =>
        `${prefix}${(Number(gzip) + 1).toFixed(2)}${suffix}`,
    );
    expect(editedEntryReadme).not.toBe(readme);
    const editedEntryProblems = budgetDocsProblems(
      editedEntryReadme,
      framework,
      report,
    );
    expect(editedEntryProblems.length).toBeGreaterThan(0);
    expect(editedEntryProblems.join('\n')).toContain('Entry JS gzip 体积');

    const editedAllJsReadme = readme.replace(
      /(All JS chunks: )([0-9.]+)( KB gzip)/,
      (_match: string, prefix: string, gzip: string, suffix: string) =>
        `${prefix}${(Number(gzip) + 1).toFixed(2)}${suffix}`,
    );
    expect(editedAllJsReadme).not.toBe(readme);
    expect(
      budgetDocsProblems(editedAllJsReadme, framework, report).join('\n'),
    ).toContain('All JS chunks gzip 体积');

    const editedChunkReadme = readme.replace(
      /(Zhen Sha view JS: )\S+\.js/,
      '$1zhen-sha-view-WRONG.js',
    );
    expect(editedChunkReadme).not.toBe(readme);
    expect(
      budgetDocsProblems(editedChunkReadme, framework, report).join('\n'),
    ).toContain('Zhen Sha view JS chunk 文件名');

    const editedFramework = framework.replace(
      /(入口 JS 约 )([0-9.]+)( KB gzip)/,
      (_match: string, prefix: string, gzip: string, suffix: string) =>
        `${prefix}${(Number(gzip) + 1).toFixed(2)}${suffix}`,
    );
    expect(editedFramework).not.toBe(framework);
    expect(
      budgetDocsProblems(readme, editedFramework, report).length,
    ).toBeGreaterThan(0);

    const editedAllJsFramework = framework.replace(
      /(全部 JS chunk 合计 ≤\d+ KB gzip（当前约 )([0-9.]+)( KB gzip)/,
      (_match: string, prefix: string, gzip: string, suffix: string) =>
        `${prefix}${(Number(gzip) + 1).toFixed(2)}${suffix}`,
    );
    expect(editedAllJsFramework).not.toBe(framework);
    expect(
      budgetDocsProblems(readme, editedAllJsFramework, report).length,
    ).toBeGreaterThan(0);

    const editedChunkFramework = framework.replace(
      /(当前文件名 `)zhen-sha-view-[^`]+\.js(`)/,
      '$1zhen-sha-view-WRONG.js$2',
    );
    expect(editedChunkFramework).not.toBe(framework);
    expect(
      budgetDocsProblems(readme, editedChunkFramework, report).join('\n'),
    ).toContain('docs/framework.md 第 14 节 Zhen Sha view JS chunk 文件名');

    const removedBudgetLine = readme
      .split('\n')
      .filter((line) => !line.includes('Entry JS:'))
      .join('\n');
    expect(() => readBudgetDocs({ readme: removedBudgetLine, framework })).toThrow(
      BudgetDocsError,
    );

    const baseline = parseBaseline(read(BASELINE_PATH), 'docs/score-baseline.json');
    expect(baseline.entryGzipBytes).not.toBeNull();
    expect(baseline.totalJsGzipBytes).not.toBeNull();

    const driftedEntry: ScoreBaseline = {
      ...baseline,
      entryGzipBytes: (baseline.entryGzipBytes ?? 0) + 1,
    };
    const entryComparison = compareBaselineBytes(
      bytesFromBudgetReport(report),
      driftedEntry,
    );
    expect(entryComparison.fresh).toBe(false);
    expect(entryComparison.mismatches.map((row) => row.field)).toEqual([
      'entryGzipBytes',
    ]);
    expect(baselineGuardProblems(driftedEntry, report).join('\n')).toContain(
      'entryGzipBytes',
    );

    const driftedTotal: ScoreBaseline = {
      ...baseline,
      totalJsGzipBytes: (baseline.totalJsGzipBytes ?? 0) + 1,
    };
    expect(baselineGuardProblems(driftedTotal, report).join('\n')).toContain(
      'totalJsGzipBytes',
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

    const removedE2eReadme = removeDocumentedE2eTotal(read(README_PATH), 'README.md');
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
