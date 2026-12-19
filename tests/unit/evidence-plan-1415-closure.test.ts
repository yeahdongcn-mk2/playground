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
  AFTER_PRODUCT_TREE_FILES,
  AFTER_PRODUCT_TREE_MANIFEST_PATH,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_FILES,
  BEFORE_PRODUCT_TREE_MANIFEST_PATH,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  SETTLEMENT_GAME_VIEWS,
  digestProductTreeFiles,
} from '../../evidence/plan-1415/provenance.mjs';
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
 * Issue #1415 closure guard.
 *
 * The #1415 evidence, docs, e2e counts, count locks and score baseline are
 * each guarded by their own suites. This suite ties the closure together in the
 * same way as `evidence-plan-1317-closure.test.ts`: the evidence directory is
 * reachable from the screenshot source index and its 32 PNGs match
 * `capture-report.json`, the README byte/sha256 list and the pinned Before /
 * After product-tree provenance and phase-marker preflight; the README
 * achievement-wall behaviour section and the docs/framework.md shared feedback
 * contract stay documented; the README / docs/framework.md budget figures and
 * zhen-sha chunk name, and docs/score-baseline.json's exact bytes and six
 * checks match a fresh production Vite build; the documented unit and e2e
 * counts agree across README.md, docs/framework.md, docs/snake-design.md and
 * the baseline; the e2e count locks in `e2e-doc-counts.test.ts` and
 * `browser-coverage-docs.test.ts` match the measured Playwright manifest; and
 * Playwright still exports exactly the chromium / mobile / mobile-webkit
 * projects. Validation logic stays in the shared `provenance`,
 * `product-tree-provenance`, `budget-docs`, `budget`, `score`,
 * `score-baseline-freshness`, `doc-counts` and `e2e-doc-counts` modules.
 *
 * The production build runs into a temporary outDir so the suite works on a
 * clean checkout before `npm run build` and does not touch `dist/`. Each guard
 * also exercises mutated copies of the committed inputs to prove that deleting
 * or editing the evidence index, budget figures, baseline bytes, checks,
 * counts, locks, docs or project list makes the guard fail.
 */

vi.setConfig({ testTimeout: 180_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1415';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const EVIDENCE_README_PATH = join(EVIDENCE_DIR, 'README.md');
const CAPTURE_REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const CAPTURE_SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PROVENANCE_SCRIPT_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const DOCS_SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');
const SNAKE_DESIGN_PATH = join(ROOT, 'docs', 'snake-design.md');
const BASELINE_PATH = join(ROOT, 'docs', 'score-baseline.json');
const E2E_COUNT_LOCK_TEST_PATH = join(ROOT, 'tests', 'unit', 'e2e-doc-counts.test.ts');
const BROWSER_COVERAGE_DOCS_TEST_PATH = join(
  ROOT,
  'tests',
  'unit',
  'browser-coverage-docs.test.ts',
);
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

const EVIDENCE_CAPTURE_COMMAND = `npm run screenshots:container -- ${EVIDENCE_RELATIVE}/capture.mjs`;
const EVIDENCE_SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const SOURCE_INDEX_HEADING =
  '## 六款游戏结算成就与成就墙「下一枚徽章」收口 Before/After 来源（Issue #1415 / 子任务 t1）';
const EXPECTED_E2E_PROJECTS = ['chromium', 'mobile', 'mobile-webkit'] as const;
const EXPECTED_E2E_DOCS = ['README.md', 'docs/framework.md', 'docs/snake-design.md'];
const EXPECTED_CHECK_NAMES = [
  'lint',
  'check:budget',
  'verify:doc-counts',
  'verify:screenshots:doc-dims',
  'verify:screenshots:sha256',
  'verify:screenshots:webkit',
] as const;
const EXPECTED_SHOT_COUNT = 32;

type Phase = 'before' | 'after';
type GameId =
  | 'snake'
  | 'tetris'
  | '2048'
  | 'breakout'
  | 'minesweeper'
  | 'zhen-sha';
type ProgressStateId = 'partial' | 'complete';
type ViewportName = '1440x1000' | '320x640';

interface EvidenceMatrixEntry {
  readonly kind: 'settlement' | 'achievements';
  readonly file: string;
  readonly phase: Phase;
  readonly game?: GameId;
  readonly progressState?: ProgressStateId;
  readonly viewport: ViewportName;
}

interface EvidenceFileFacts {
  readonly bytes: number;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
}

interface CaptureProvenancePin {
  readonly commit: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
}

interface CaptureRow {
  readonly kind: 'settlement' | 'achievements';
  readonly file: string;
  readonly phase: Phase;
  readonly game?: GameId;
  readonly progressState?: ProgressStateId;
  readonly viewport: ViewportName;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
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

interface E2eCountLock {
  readonly total: number;
  readonly chromium: number;
  readonly mobile: number;
  readonly mobileWebkit: number;
}

const PHASES: readonly Phase[] = ['before', 'after'];
const GAME_IDS: readonly GameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];
const VIEWPORTS: readonly ViewportName[] = ['1440x1000', '320x640'];
const WALL_STATES: readonly ProgressStateId[] = ['partial', 'complete'];
const VIEWPORT_SIZES: Readonly<
  Record<ViewportName, { readonly width: number; readonly height: number }>
> = {
  '1440x1000': { width: 1440, height: 1000 },
  '320x640': { width: 320, height: 640 },
};

function buildEvidenceMatrix(): EvidenceMatrixEntry[] {
  const matrix: EvidenceMatrixEntry[] = [];
  for (const phase of PHASES) {
    for (const game of GAME_IDS) {
      for (const viewport of VIEWPORTS) {
        matrix.push({
          kind: 'settlement',
          file: `${phase}-${game}-settlement-${viewport}.png`,
          phase,
          game,
          viewport,
        });
      }
    }
    for (const state of WALL_STATES) {
      for (const viewport of VIEWPORTS) {
        matrix.push({
          kind: 'achievements',
          file: `${phase}-achievements-${state}-${viewport}.png`,
          phase,
          progressState: state,
          viewport,
        });
      }
    }
  }
  return matrix;
}

const MATRIX = buildEvidenceMatrix();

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

/** Body of the first heading whose line starts with `headingPrefix`, minus nested headings. */
function headingSection(text: string, headingPrefix: string): string | null {
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.startsWith(headingPrefix));
  if (index === -1) return null;
  const headingLine = lines[index] ?? '';
  const level = /^#+/.exec(headingLine)?.[0].length ?? 0;
  let end = lines.length;
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const match = /^(#+)\s/.exec(lines[cursor] ?? '');
    if (match !== null && (match[1]?.length ?? 0) <= level) {
      end = cursor;
      break;
    }
  }
  return lines.slice(index + 1, end).join('\n');
}

/** Problems preventing the evidence entry from being reached via the index. */
function evidenceEntryProblems(
  indexText: string,
  indexDir: string,
  evidenceReadmePath: string,
): string[] {
  const targets = localLinkTargets(indexText, indexDir);
  return targets.includes(evidenceReadmePath)
    ? []
    : ['docs/screenshots/README.md 应链接到 evidence/plan-1415/README.md'];
}

/** Problems in the docs/screenshots Issue #1415 source index section. */
function evidenceIndexProblems(
  indexText: string,
  indexDir: string,
  matrix: readonly EvidenceMatrixEntry[],
  facts: Readonly<Record<string, EvidenceFileFacts>>,
): string[] {
  const problems: string[] = [];
  const body = headingSection(indexText, SOURCE_INDEX_HEADING);
  if (body === null) {
    return [
      `docs/screenshots/README.md 缺少「${SOURCE_INDEX_HEADING}」索引小节`,
    ];
  }
  const targets = localLinkTargets(body, indexDir);
  const requiredTargets = [
    EVIDENCE_README_PATH,
    CAPTURE_REPORT_PATH,
    BEFORE_PRODUCT_TREE_MANIFEST_PATH,
    AFTER_PRODUCT_TREE_MANIFEST_PATH,
  ];
  for (const target of requiredTargets) {
    if (!targets.includes(target)) {
      problems.push(
        `docs/screenshots/README.md 的 #1415 索引缺少链接 ${target}`,
      );
    }
  }
  for (const target of targets) {
    if (!existsSync(target)) {
      problems.push(`docs/screenshots/README.md 的 #1415 索引链接不存在：${target}`);
    }
  }
  const requiredMarkers = [
    BEFORE_PRODUCT_COMMIT,
    BEFORE_PRODUCT_SHORT,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_SHORT,
    BEFORE_PRODUCT_TREE_SHA256,
    AFTER_PRODUCT_TREE_SHA256,
    EVIDENCE_CAPTURE_COMMAND,
    'npm run deps:worktree',
    'before-product-tree.json',
    'after-product-tree.json',
    '1440×1000',
    '320×640',
    '不是 mockup',
    '仍可从两棵固定归档重采，不是冻结',
    'data-testid="achievement-next"',
    '贪食蛇·十局',
    '还差 1 局',
    '18 枚徽章已全部解锁',
    'tests/unit/evidence-plan-1415.test.ts',
    'node evidence/plan-1415/provenance.mjs',
  ];
  for (const marker of requiredMarkers) {
    if (!body.includes(marker)) {
      problems.push(`docs/screenshots/README.md 的 #1415 索引缺少「${marker}」`);
    }
  }
  for (const entry of matrix) {
    if (!body.includes(entry.file)) {
      problems.push(`docs/screenshots/README.md 的 #1415 索引缺少 ${entry.file}`);
    }
    const sha = facts[entry.file]?.sha256;
    if (sha !== undefined && !body.includes(sha)) {
      problems.push(
        `docs/screenshots/README.md 的 #1415 索引缺少 ${entry.file} 的 sha256`,
      );
    }
  }
  if (body.split('\n').some((line) => line.startsWith('|'))) {
    problems.push('docs/screenshots/README.md 的 #1415 索引不应新增截图表格行');
  }
  if (body.includes('![')) {
    problems.push('docs/screenshots/README.md 的 #1415 索引不应嵌入 PNG');
  }
  return problems;
}

/** Problems in the evidence README index and its linked capture files. */
function evidenceReadmeProblems(
  readmeText: string,
  readmePath: string,
  matrix: readonly EvidenceMatrixEntry[],
  facts: Readonly<Record<string, EvidenceFileFacts>>,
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
      problems.push(`evidence/plan-1415/README.md 缺少 ${entry.file} 的链接`);
    }
    const sha = facts[entry.file]?.sha256;
    if (sha !== undefined && !readmeText.includes(sha)) {
      problems.push(`evidence/plan-1415/README.md 缺少 ${entry.file} 的 sha256`);
    }
  }
  const linkedPngs = new Set(
    targets.filter(
      (target) => target.startsWith(`${EVIDENCE_DIR}/`) && target.endsWith('.png'),
    ),
  );
  if (linkedPngs.size !== matrix.length) {
    problems.push(
      `evidence/plan-1415/README.md 链接的 PNG 数 ${linkedPngs.size} 与矩阵 ${matrix.length} 不一致`,
    );
  }
  for (const marker of [
    BEFORE_PRODUCT_COMMIT,
    BEFORE_PRODUCT_SHORT,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_SHORT,
    BEFORE_PRODUCT_TREE_SHA256,
    AFTER_PRODUCT_TREE_SHA256,
    '不是 mockup',
    '32 张',
    EVIDENCE_CAPTURE_COMMAND,
  ]) {
    if (!readmeText.includes(marker)) {
      problems.push(`evidence/plan-1415/README.md 缺少「${marker}」`);
    }
  }
  return problems;
}

/** Problems in capture-report.json compared with the matrix and committed PNGs. */
function evidenceCaptureProblems(
  report: CaptureReport,
  matrix: readonly EvidenceMatrixEntry[],
  facts: Readonly<Record<string, EvidenceFileFacts>>,
): string[] {
  const problems: string[] = [];
  if (report.issue !== 1415) {
    problems.push(`capture-report.json issue 应为 1415，实际 ${report.issue}`);
  }
  if (report.subtask !== 't1') {
    problems.push(`capture-report.json subtask 应为 t1，实际 ${report.subtask}`);
  }
  if (report.script !== EVIDENCE_SCRIPT_NAME) {
    problems.push(`capture-report.json script 应为 ${EVIDENCE_SCRIPT_NAME}`);
  }
  if (report.captureCommand !== EVIDENCE_CAPTURE_COMMAND) {
    problems.push(
      `capture-report.json captureCommand 应为 ${EVIDENCE_CAPTURE_COMMAND}`,
    );
  }
  if (report.baselineCommit !== BEFORE_PRODUCT_COMMIT) {
    problems.push('capture-report.json baselineCommit 与 Before 产品提交不一致');
  }
  if (report.baselineShort !== BEFORE_PRODUCT_SHORT) {
    problems.push('capture-report.json baselineShort 与 Before 短提交不一致');
  }
  if (report.afterCommit !== AFTER_PRODUCT_COMMIT) {
    problems.push('capture-report.json afterCommit 与 After 产品提交不一致');
  }
  if (report.afterShort !== AFTER_PRODUCT_SHORT) {
    problems.push('capture-report.json afterShort 与 After 短提交不一致');
  }
  const expectedPins: Readonly<Record<Phase, CaptureProvenancePin>> = {
    before: {
      commit: BEFORE_PRODUCT_COMMIT,
      root: '.plan/plan-1415-before',
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
      manifest: 'evidence/plan-1415/before-product-tree.json',
    },
    after: {
      commit: AFTER_PRODUCT_COMMIT,
      root: '.plan/plan-1415-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
      manifest: 'evidence/plan-1415/after-product-tree.json',
    },
  };
  for (const phase of PHASES) {
    const actual = report.provenance[phase];
    const expected = expectedPins[phase];
    for (const field of [
      'commit',
      'root',
      'productTreeSha256',
      'fileCount',
      'manifest',
    ] as const) {
      if (actual?.[field] !== expected[field]) {
        problems.push(
          `capture-report.json provenance.${phase}.${field} 应为 ${String(expected[field])}，实际 ${String(actual?.[field])}`,
        );
      }
    }
  }
  if (
    JSON.stringify(report.provenance.productTreeRoots) !==
    JSON.stringify(PRODUCT_TREE_ROOTS)
  ) {
    problems.push('capture-report.json provenance.productTreeRoots 与 provenance 模块不一致');
  }
  const expectedBuildTree = {
    root: '.plan/plan-1415-after',
    productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
    fileCount: AFTER_FILE_COUNT,
  };
  if (JSON.stringify(report.afterBuildTree) !== JSON.stringify(expectedBuildTree)) {
    problems.push('capture-report.json afterBuildTree 与 After 产品树固定值不一致');
  }

  if (report.rows.length !== matrix.length) {
    problems.push(
      `capture-report.json 行数 ${report.rows.length} 与 ${matrix.length} 张 PNG 不一致`,
    );
  }
  const expectedFiles = new Set(matrix.map((entry) => entry.file));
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
    if (row.kind !== entry.kind) {
      problems.push(
        `${entry.file} 的 kind 应为 ${entry.kind}，实际 ${String(row.kind)}`,
      );
    }
    if (row.phase !== entry.phase) {
      problems.push(
        `${entry.file} 的 phase 应为 ${entry.phase}，实际 ${row.phase}`,
      );
    }
    if (row.viewport !== entry.viewport) {
      problems.push(
        `${entry.file} 的 viewport 应为 ${entry.viewport}，实际 ${row.viewport}`,
      );
    }
    if (entry.kind === 'settlement' && row.game !== entry.game) {
      problems.push(
        `${entry.file} 的 game 应为 ${String(entry.game)}，实际 ${String(row.game)}`,
      );
    }
    if (
      entry.kind === 'achievements' &&
      row.progressState !== entry.progressState
    ) {
      problems.push(
        `${entry.file} 的 progressState 应为 ${String(entry.progressState)}，实际 ${String(row.progressState)}`,
      );
    }
    const fact = facts[entry.file];
    if (fact === undefined) {
      problems.push(`${EVIDENCE_RELATIVE}/${entry.file} 缺失，无法核对 PNG`);
      continue;
    }
    const expectedSize = VIEWPORT_SIZES[entry.viewport];
    if (
      fact.width !== expectedSize.width ||
      fact.height !== expectedSize.height
    ) {
      problems.push(
        `${entry.file} 磁盘尺寸 ${fact.width}x${fact.height} 与视口 ${entry.viewport} 不一致`,
      );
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

/** Verify the capture preflight wires product-tree and phase-marker guards before building. */
function phaseMarkerWiringProblems(
  captureSource: string,
  provenanceSource: string,
): string[] {
  const problems: string[] = [];
  for (const token of [
    "from './provenance.mjs'",
    'assertPhaseMarkers(root, phase);',
    'assertProductTrees({',
    "const beforeTree = prepareRoot(beforeRoot, 'before');",
    "const afterTree = prepareRoot(afterRoot, 'after');",
  ]) {
    if (!captureSource.includes(token)) {
      problems.push(`evidence/plan-1415/capture.mjs 缺少「${token}」`);
    }
  }
  const prepareAfter = captureSource.indexOf(
    "const afterTree = prepareRoot(afterRoot, 'after');",
  );
  const buildBefore = captureSource.indexOf('buildTree(beforeRoot');
  if (prepareAfter === -1 || buildBefore === -1 || buildBefore < prepareAfter) {
    problems.push(
      'evidence/plan-1415/capture.mjs 必须在 vite build 之前校验两面产品树与阶段源码标记',
    );
  }
  for (const token of [
    'export function assertPhaseMarkers',
    'createAchievementSettlement',
    'readAchievementProgressSnapshot',
    'nextBadgeMarkers',
    'achievement-next',
    'nextAchievement',
    'achievements-page__next',
    '18 枚徽章已全部解锁',
    'src/games/achievement-settlement.ts',
    'src/share/achievement-feedback.ts',
    ...Object.values(SETTLEMENT_GAME_VIEWS),
  ]) {
    if (!provenanceSource.includes(token)) {
      problems.push(`evidence/plan-1415/provenance.mjs 缺少阶段标记「${token}」`);
    }
  }
  return problems;
}

/** Problems in the README behaviour section and docs/framework.md shared feedback contract. */
function docBehaviorProblems(
  readmeText: string,
  frameworkText: string,
): string[] {
  const problems: string[] = [];
  const readmeSection = headingSection(readmeText, '## 成就墙');
  if (readmeSection === null) {
    problems.push('README.md 缺少「## 成就墙」小节');
  } else {
    for (const token of [
      '结算页当场显示本局新解锁徽章与下一枚还差多少',
      '新解锁：<徽章名>',
      '下一枚：<徽章名>，还差 N 局 / 天 / 款',
      '18 枚徽章已全部解锁',
      '成就墙顶部显示下一枚徽章',
      'tests/e2e/settlement-achievement-cases.ts',
    ]) {
      if (!readmeSection.includes(token)) {
        problems.push(`README.md 成就墙小节缺少「${token}」`);
      }
    }
  }
  const frameworkSection = headingSection(frameworkText, '### 成就进度');
  if (frameworkSection === null) {
    problems.push('docs/framework.md 缺少「### 成就进度」小节');
  } else {
    for (const token of [
      '共享反馈契约',
      'src/share/achievement-feedback.ts',
      'newlyUnlockedAchievements(before, after)',
      'nextAchievement(progress)',
      'achievementUnit(definition)',
      'src/games/achievement-settlement.ts',
      '共用同一答案',
      '剩余数量并列时保留目录顺序',
      '每款游戏在结算写入前读取一次 `before` 快照',
      '唯一一个 `achievement-feedback` 块',
      '18 枚徽章已全部解锁',
    ]) {
      if (!frameworkSection.includes(token)) {
        problems.push(`docs/framework.md 成就进度小节缺少共享反馈契约「${token}」`);
      }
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
    const comparison = compareBaselineBytes(
      bytesFromBudgetReport(report),
      baseline,
    );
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

function readE2eCountLock(source: string): E2eCountLock | null {
  const block =
    /const EXPECTED_E2E_COUNTS\s*=\s*\{([\s\S]*?)\}\s*as const;/.exec(source)?.[1];
  if (block === undefined) return null;
  const field = (name: string): number | null => {
    const match = new RegExp(`${name}\\s*:\\s*(\\d+)`).exec(block);
    return match?.[1] === undefined ? null : Number(match[1]);
  };
  const total = field('total');
  const chromium = field('chromium');
  const mobile = field('mobile');
  const mobileWebkit = field('mobileWebkit');
  if (
    total === null ||
    chromium === null ||
    mobile === null ||
    mobileWebkit === null
  ) {
    return null;
  }
  return { total, chromium, mobile, mobileWebkit };
}

function readBrowserCoverageWebkitLock(source: string): number | null {
  const match = /expect\(webkit\)\.toBe\((\d+)\)/.exec(source);
  return match?.[1] === undefined ? null : Number(match[1]);
}

function countLockProblems(
  e2eLockSource: string,
  browserCoverageSource: string,
  measured: PlaywrightListCounts,
): string[] {
  const problems: string[] = [];
  const expected: E2eCounts = {
    total: measured.total,
    chromium: measured.byProject.chromium ?? 0,
    mobile: measured.byProject.mobile ?? 0,
    mobileWebkit: measured.byProject['mobile-webkit'] ?? 0,
  };
  const lock = readE2eCountLock(e2eLockSource);
  if (lock === null) {
    problems.push(
      'tests/unit/e2e-doc-counts.test.ts 缺少可解析的 EXPECTED_E2E_COUNTS 计数锁',
    );
  } else {
    for (const field of [
      'total',
      'chromium',
      'mobile',
      'mobileWebkit',
    ] as const) {
      if (lock[field] !== expected[field]) {
        problems.push(
          `tests/unit/e2e-doc-counts.test.ts 的 ${field} 锁为 ${lock[field]}，实测 ${expected[field]}`,
        );
      }
    }
  }
  for (const token of [
    'matches the actual Playwright --list manifest and the locked counts',
    'verifyE2eDocCounts({',
    'expected: EXPECTED_E2E_COUNTS',
  ]) {
    if (!e2eLockSource.includes(token)) {
      problems.push(
        `tests/unit/e2e-doc-counts.test.ts 缺少计数锁闭环「${token}」`,
      );
    }
  }
  const webkitLock = readBrowserCoverageWebkitLock(browserCoverageSource);
  if (webkitLock === null) {
    problems.push(
      'tests/unit/browser-coverage-docs.test.ts 缺少 expect(webkit).toBe(...) 计数锁',
    );
  } else if (webkitLock !== expected.mobileWebkit) {
    problems.push(
      `tests/unit/browser-coverage-docs.test.ts 的 WebKit 锁为 ${webkitLock}，实测 ${expected.mobileWebkit}`,
    );
  }
  for (const token of [
    'keeps the verification counts and e2e breakdown in sync across the docs',
    'expect(counts.frameworkE2e).toBe(counts.readmeE2e);',
    'expect(counts.snakeDesignE2e).toBe(counts.readmeE2e);',
    'expect(desktop + mobile + webkit).toBe(counts.readmeE2e);',
  ]) {
    if (!browserCoverageSource.includes(token)) {
      problems.push(
        `tests/unit/browser-coverage-docs.test.ts 缺少计数同步闭环「${token}」`,
      );
    }
  }
  return problems;
}

function projectListProblems(
  projects: readonly { readonly name?: string }[],
  measured: PlaywrightListCounts,
): string[] {
  const problems: string[] = [];
  const names = projects
    .map((project) => project.name)
    .filter((name): name is string => typeof name === 'string');
  if (JSON.stringify(names) !== JSON.stringify(EXPECTED_E2E_PROJECTS)) {
    problems.push(
      `playwright.config.ts 项目清单应为 ${EXPECTED_E2E_PROJECTS.join(' / ')}，实际 ${names.join(' / ')}`,
    );
  }
  const projectKeys = Object.keys(measured.byProject).sort();
  if (
    JSON.stringify(projectKeys) !==
    JSON.stringify([...EXPECTED_E2E_PROJECTS].sort())
  ) {
    problems.push(
      `Playwright --list 项目清单应为 ${EXPECTED_E2E_PROJECTS.join(' / ')}，实际 ${projectKeys.join(' / ')}`,
    );
  }
  const chromium = measured.byProject.chromium ?? 0;
  const mobile = measured.byProject.mobile ?? 0;
  const mobileWebkit = measured.byProject['mobile-webkit'] ?? 0;
  if (
    chromium <= 0 ||
    mobile <= 0 ||
    mobileWebkit <= 0 ||
    chromium + mobile + mobileWebkit !== measured.total
  ) {
    problems.push(
      `Playwright --list 三项目计数不完整：桌面 ${chromium} + 手机 ${mobile} + WebKit ${mobileWebkit}，总数 ${measured.total}`,
    );
  }
  return problems;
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

function readEvidenceFacts(
  matrix: readonly EvidenceMatrixEntry[],
): Record<string, EvidenceFileFacts> {
  const facts: Record<string, EvidenceFileFacts> = {};
  for (const entry of matrix) {
    facts[entry.file] = pngFacts(join(EVIDENCE_DIR, entry.file));
  }
  return facts;
}

describe('evidence/plan-1415 closure entry, index and capture manifest', () => {
  it('exists and is reachable from the docs/screenshots source index', () => {
    expect(existsSync(EVIDENCE_DIR), EVIDENCE_RELATIVE).toBe(true);
    expect(existsSync(EVIDENCE_README_PATH), 'evidence/plan-1415/README.md').toBe(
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

  it('keeps every local evidence README link resolvable and all 32 captures linked and hashed', () => {
    expect(MATRIX).toHaveLength(EXPECTED_SHOT_COUNT);
    expect(new Set(MATRIX.map((entry) => entry.file)).size).toBe(
      EXPECTED_SHOT_COUNT,
    );
    expect(MATRIX.filter((entry) => entry.kind === 'settlement')).toHaveLength(24);
    expect(MATRIX.filter((entry) => entry.kind === 'achievements')).toHaveLength(
      8,
    );
    const facts = readEvidenceFacts(MATRIX);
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
        facts,
      ),
    ).toEqual([]);
  });

  it('keeps the Issue #1415 source index in sync with the 32 captures and provenance', () => {
    const facts = readEvidenceFacts(MATRIX);
    expect(
      evidenceIndexProblems(
        read(DOCS_SCREENSHOTS_README_PATH),
        dirname(DOCS_SCREENSHOTS_README_PATH),
        MATRIX,
        facts,
      ),
    ).toEqual([]);
  });

  it('keeps the 32 PNGs consistent with capture-report.json and the provenance manifests', () => {
    const facts = readEvidenceFacts(MATRIX);
    const report = readCaptureReport();
    expect(evidenceCaptureProblems(report, MATRIX, facts)).toEqual([]);

    const beforeManifest = readProductTreeManifest(
      BEFORE_PRODUCT_TREE_MANIFEST_PATH,
      {
        expectedCommit: BEFORE_PRODUCT_COMMIT,
        expectedSha256: BEFORE_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1415/before-product-tree.json',
      },
    );
    const afterManifest = readProductTreeManifest(
      AFTER_PRODUCT_TREE_MANIFEST_PATH,
      {
        expectedCommit: AFTER_PRODUCT_COMMIT,
        expectedSha256: AFTER_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1415/after-product-tree.json',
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
    expect(BEFORE_PRODUCT_TREE_FILES).toEqual(beforeManifest.files);
    expect(AFTER_PRODUCT_TREE_FILES).toEqual(afterManifest.files);
    expect(report.provenance.before).toEqual({
      commit: beforeManifest.commit,
      root: '.plan/plan-1415-before',
      productTreeSha256: beforeManifest.productTreeSha256,
      fileCount: beforeManifest.fileCount,
      manifest: 'evidence/plan-1415/before-product-tree.json',
    });
    expect(report.provenance.after).toEqual({
      commit: afterManifest.commit,
      root: '.plan/plan-1415-after',
      productTreeSha256: afterManifest.productTreeSha256,
      fileCount: afterManifest.fileCount,
      manifest: 'evidence/plan-1415/after-product-tree.json',
    });
    expect(report.provenance.productTreeRoots).toEqual(PRODUCT_TREE_ROOTS);
    expect(report.afterBuildTree).toEqual({
      root: '.plan/plan-1415-after',
      productTreeSha256: afterManifest.productTreeSha256,
      fileCount: afterManifest.fileCount,
    });

    for (const relativePath of Object.values(SETTLEMENT_GAME_VIEWS)) {
      expect(beforeManifest.files[relativePath]).toBeDefined();
      expect(afterManifest.files[relativePath]).toBeDefined();
    }
    expect(beforeManifest.files['src/games/achievement-settlement.ts']).toBeUndefined();
    expect(beforeManifest.files['src/share/achievement-feedback.ts']).toBeUndefined();
    expect(afterManifest.files['src/games/achievement-settlement.ts']).toBeDefined();
    expect(afterManifest.files['src/share/achievement-feedback.ts']).toBeDefined();
  });

  it('keeps the capture preflight wiring product-tree and phase-marker guards before building', () => {
    expect(
      phaseMarkerWiringProblems(
        read(CAPTURE_SCRIPT_PATH),
        read(PROVENANCE_SCRIPT_PATH),
      ),
    ).toEqual([]);
  });

  it('fails the guard when the source index, evidence links, report rows or manifests are tampered with', () => {
    const facts = readEvidenceFacts(MATRIX);
    const screenshotsReadme = read(DOCS_SCREENSHOTS_README_PATH);
    const indexDir = dirname(DOCS_SCREENSHOTS_README_PATH);
    const missingEvidenceLink = screenshotsReadme.replace(
      /\]\(([^)\s]*evidence\/plan-1415\/README\.md)\)/g,
      '](missing-evidence.md)',
    );
    expect(missingEvidenceLink).not.toBe(screenshotsReadme);
    expect(
      evidenceEntryProblems(missingEvidenceLink, indexDir, EVIDENCE_README_PATH),
    ).not.toEqual([]);
    expect(
      evidenceIndexProblems(missingEvidenceLink, indexDir, MATRIX, facts),
    ).not.toEqual([]);
    const trimmedIndex = screenshotsReadme.replace(
      SOURCE_INDEX_HEADING,
      '## Removed #1415 index',
    );
    expect(trimmedIndex).not.toBe(screenshotsReadme);
    expect(
      evidenceIndexProblems(trimmedIndex, indexDir, MATRIX, facts).join('\n'),
    ).toContain('缺少');

    const first = MATRIX[0];
    if (first === undefined) throw new Error('empty evidence matrix');
    const evidenceReadme = read(EVIDENCE_README_PATH);
    const removedLink = evidenceReadme.replaceAll(
      `](./${basename(first.file)})`,
      '](./missing.png)',
    );
    expect(removedLink).not.toBe(evidenceReadme);
    expect(
      evidenceReadmeProblems(
        removedLink,
        EVIDENCE_README_PATH,
        MATRIX,
        facts,
      ).join('\n'),
    ).toContain(first.file);

    const report = readCaptureReport();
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
    const wrongIssue = { ...report, issue: 1416 };
    expect(
      evidenceCaptureProblems(wrongIssue, MATRIX, facts).join('\n'),
    ).toContain('issue');

    expect(() =>
      readProductTreeManifest(BEFORE_PRODUCT_TREE_MANIFEST_PATH, {
        expectedCommit: AFTER_PRODUCT_COMMIT,
        expectedSha256: BEFORE_PRODUCT_TREE_SHA256,
        label: 'tampered manifest',
      }),
    ).toThrow();
    expect(() =>
      readProductTreeManifest(AFTER_PRODUCT_TREE_MANIFEST_PATH, {
        expectedCommit: AFTER_PRODUCT_COMMIT,
        expectedSha256: BEFORE_PRODUCT_TREE_SHA256,
        label: 'tampered manifest',
      }),
    ).toThrow();

    const captureSource = read(CAPTURE_SCRIPT_PATH);
    const provenanceSource = read(PROVENANCE_SCRIPT_PATH);
    expect(
      phaseMarkerWiringProblems(
        captureSource.replace('assertPhaseMarkers(root, phase);', ''),
        provenanceSource,
      ),
    ).not.toEqual([]);
    expect(
      phaseMarkerWiringProblems(
        captureSource,
        provenanceSource.replace('export function assertPhaseMarkers', 'function removed'),
      ),
    ).not.toEqual([]);
  });
});

describe('Issue #1415 closure docs, feedback contract, budget and baseline', () => {
  let buildRoot = '';
  let buildReport: BudgetReport | undefined;

  beforeAll(() => {
    buildRoot = mkdtempSync(join(tmpdir(), 'plan-1415-closure-build-'));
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

  it('keeps the README achievement behaviour and docs/framework.md shared feedback contract', () => {
    expect(
      docBehaviorProblems(read(README_PATH), read(FRAMEWORK_PATH)),
    ).toEqual([]);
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

    const comparison = compareBaselineBytes(
      bytesFromBudgetReport(report),
      baseline,
    );
    expect(comparison.fresh).toBe(true);
    expect(comparison.mismatches).toEqual([]);
    expect(comparison.comparisons.map((row) => row.field)).toEqual([
      'entryGzipBytes',
      'totalJsGzipBytes',
    ]);
  });

  it('keeps the generated unit-test count consistent across the three docs and the baseline', () => {
    expect(DOC_COUNT_PATHS).toEqual(EXPECTED_E2E_DOCS);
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

    const measured = parsePlaywrightList(
      collection.reportText,
      collection.reportPath,
    );
    expect(measured.total).toBeGreaterThan(0);
    expect(Object.keys(measured.byProject).sort()).toEqual(
      [...EXPECTED_E2E_PROJECTS].sort(),
    );
  });

  it('keeps the documented e2e counts, count locks and three Playwright projects aligned', () => {
    const projects = projectsFromConfig();
    expect(projects.map((project) => project.name)).toEqual([
      ...EXPECTED_E2E_PROJECTS,
    ]);

    const collection = collectPlaywrightListSync();
    expect(collection.reportPath).toBe(PLAYWRIGHT_LIST_REPORT_PATH);
    const measured = parsePlaywrightList(
      collection.reportText,
      collection.reportPath,
    );
    expect(projectListProblems(projects, measured)).toEqual([]);
    const expected: E2eCounts = {
      total: measured.total,
      chromium: measured.byProject.chromium ?? 0,
      mobile: measured.byProject.mobile ?? 0,
      mobileWebkit: measured.byProject['mobile-webkit'] ?? 0,
    };
    expect(expected.chromium + expected.mobile + expected.mobileWebkit).toBe(
      expected.total,
    );

    expect(
      countLockProblems(
        read(E2E_COUNT_LOCK_TEST_PATH),
        read(BROWSER_COVERAGE_DOCS_TEST_PATH),
        measured,
      ),
    ).toEqual([]);

    const documents: E2eDocument[] = EXPECTED_E2E_DOCS.map((path) => ({
      path,
      text: read(join(ROOT, path)),
    }));
    const verification = verifyE2eDocCounts({
      documents,
      reportText: collection.reportText,
      reportPath: collection.reportPath,
      expected,
    });
    expect(verification.problems).toEqual([]);
    expect(verification.documented.map((document) => document.file)).toEqual(
      EXPECTED_E2E_DOCS,
    );
    for (const document of documents) {
      const documented = parseDocumentedE2eCount(document.text, document.path);
      expect(documented.total, `${document.path} e2e 总数`).toBe(expected.total);
      expect(documented.chromium, `${document.path} 桌面 chromium`).toBe(
        expected.chromium,
      );
      expect(documented.mobile, `${document.path} 手机 mobile`).toBe(
        expected.mobile,
      );
      expect(
        documented.mobileWebkit,
        `${document.path} 手机 mobile-webkit`,
      ).toBe(expected.mobileWebkit);
    }
  });

  it('fails the guard when docs, budget figures, chunk names, baseline bytes, checks or counts are edited or deleted', () => {
    const report = requireBuildReport(buildReport);
    const readme = read(README_PATH);
    const framework = read(FRAMEWORK_PATH);
    const baseline = parseBaseline(read(BASELINE_PATH), 'docs/score-baseline.json');

    expect(
      docBehaviorProblems(
        readme.replace('新解锁：<徽章名>', '新解锁：已移除'),
        framework,
      ).join('\n'),
    ).toContain('README.md 成就墙小节');
    expect(
      docBehaviorProblems(
        readme,
        framework.replace('newlyUnlockedAchievements(before, after)', 'removed'),
      ).join('\n'),
    ).toContain('docs/framework.md 成就进度小节');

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
    expect(
      unitCountProblems(editedDocuments, baseline.unitTests).join('\n'),
    ).toContain('README.md');
    expect(
      unitCountProblems(documents, (baseline.unitTests ?? 0) + 1).length,
    ).toBeGreaterThan(0);
    const removedReadme = removeDocumentedUnitCount(read(README_PATH), 'README.md');
    expect(() => parseDocumentedCount(removedReadme, 'README.md')).toThrow(
      DocCountsError,
    );

    const collection = collectPlaywrightListSync();
    const measured = parsePlaywrightList(
      collection.reportText,
      collection.reportPath,
    );
    const expected: E2eCounts = {
      total: measured.total,
      chromium: measured.byProject.chromium ?? 0,
      mobile: measured.byProject.mobile ?? 0,
      mobileWebkit: measured.byProject['mobile-webkit'] ?? 0,
    };
    const editedE2eReadme = editDocumentedE2eTotal(read(README_PATH), 'README.md');
    const e2eVerification = verifyE2eDocCounts({
      documents: [{ path: 'README.md', text: editedE2eReadme }],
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
    ).toHaveLength(1);
    const removedE2eReadme = removeDocumentedE2eTotal(read(README_PATH), 'README.md');
    expect(() =>
      parseDocumentedE2eCount(removedE2eReadme, 'README.md'),
    ).toThrow(E2eDocCountsError);
    const removedE2eSnake = removeDocumentedE2eTotal(
      read(SNAKE_DESIGN_PATH),
      'docs/snake-design.md',
    );
    expect(() =>
      parseDocumentedE2eCount(removedE2eSnake, 'docs/snake-design.md'),
    ).toThrow(E2eDocCountsError);

    const e2eLockSource = read(E2E_COUNT_LOCK_TEST_PATH);
    const browserCoverageSource = read(BROWSER_COVERAGE_DOCS_TEST_PATH);
    expect(
      countLockProblems(
        e2eLockSource.replace(
          new RegExp(`total:\\s*${expected.total}`),
          `total: ${expected.total + 1}`,
        ),
        browserCoverageSource,
        measured,
      ),
    ).not.toEqual([]);
    expect(
      countLockProblems(
        e2eLockSource,
        browserCoverageSource.replace(
          `expect(webkit).toBe(${expected.mobileWebkit});`,
          `expect(webkit).toBe(${expected.mobileWebkit + 1});`,
        ),
        measured,
      ),
    ).not.toEqual([]);
    expect(
      countLockProblems('', browserCoverageSource, measured).join('\n'),
    ).toContain('EXPECTED_E2E_COUNTS');
    expect(
      countLockProblems(e2eLockSource, '', measured).join('\n'),
    ).toContain('expect(webkit)');

    expect(
      projectListProblems(
        projectsFromConfig().filter((project) => project.name !== 'mobile-webkit'),
        measured,
      ).join('\n'),
    ).toContain('playwright.config.ts 项目清单');
    expect(
      projectListProblems(projectsFromConfig(), {
        ...measured,
        byProject: { ...measured.byProject, firefox: 1 },
      }).join('\n'),
    ).toContain('Playwright --list 项目清单');
    expect(
      projectListProblems(projectsFromConfig(), {
        ...measured,
        byProject: { ...measured.byProject, chromium: 0 },
      }).join('\n'),
    ).toContain('三项目计数不完整');
  });
});

function projectsFromConfig(): { name?: string }[] {
  return (
    (playwrightConfig as unknown as { projects?: { name?: string }[] }).projects ??
    []
  ).map((project) => project);
}
