import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_FILES,
  AFTER_PRODUCT_TREE_MANIFEST_PATH,
  AFTER_PRODUCT_TREE_SHA256,
  FOCUS_BEFORE_PRODUCT_COMMIT,
  FOCUS_BEFORE_PRODUCT_TREE,
  FOCUS_BEFORE_PRODUCT_TREE_FILES,
  FOCUS_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
  FOCUS_BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  ROUTE_BEFORE_PRODUCT_COMMIT,
  ROUTE_BEFORE_PRODUCT_TREE,
  ROUTE_BEFORE_PRODUCT_TREE_FILES,
  ROUTE_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
  ROUTE_BEFORE_PRODUCT_TREE_SHA256,
  assertAfterProductTree,
  assertFocusBeforeProductTree,
  assertProductTrees,
  assertRecordedAfterCommit,
  assertRouteBeforeProductTree,
  computeProductTreeDigest,
  diffProductTree,
  digestProductTreeFiles,
} from '../../evidence/plan-938/provenance.mjs';

/**
 * Drift guard for the #938 t1 evidence: the records-page import confirmation
 * layer's focus trap, background `inert`, cancel focus restoration, success
 * live region + repaint focus, and route teardown, plus the three pinned
 * product-tree archives that keep the Before / After lanes honest.
 *
 * This suite never starts a browser or the capture container. It re-reads the
 * committed `evidence/plan-938/` tree and fails when the file set, the README's
 * issue / baseline / After commits / capture command / provenance section, a
 * PNG's sha256 or IHDR size, the recorded viewports or report provenance, or
 * the per-scenario assertions drift. Deleting a PNG, dropping it from
 * `capture-report.json`, or changing one byte of it therefore fails here.
 *
 * The provenance guards spawn the real capture script only as far as the
 * pre-build checks: a wrong `--after-commit` or a drifted archive tree exits
 * non-zero before any Vite build starts.
 */

const MISSING_HISTORICAL_BUILD_ROOTS = new Set(
  [
    'scripts/lib/pages-deploy.mjs',
    'scripts/generate-playbook.ts',
    'scripts/playbook',
  ],
);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-938');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const ISSUE = 938;
/** Commit after #948 and before #955; the in-between #956 only touches tests/docs. */
const ROUTE_BEFORE_COMMIT = 'd3324d11d16d1c6fe3a9baf7b1b00b9c7e6c836c';
const ROUTE_BEFORE_SHORT = 'd3324d11';
/** Last commit touching the import flow before #948 (already contains #942). */
const FOCUS_BEFORE_COMMIT = 'da847c977a4ba390db14747b201fb7b0edc0f4f3';
const FOCUS_BEFORE_SHORT = 'da847c97';
/** Product commit captured as After; evidence commits do not change the page. */
const AFTER_COMMIT = '1607a6b7359be575ca92d3f74ac52138bd096bbe';
const AFTER_COMMIT_SHORT = '1607a6b7';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-938/capture.mjs';
/** The flag the reproduction command must add to keep `after.commit` pinned. */
const AFTER_COMMIT_FLAG = `--after-commit ${AFTER_COMMIT}`;
const REPRO_COMMAND = `${CAPTURE_COMMAND} ${AFTER_COMMIT_FLAG}`;
/** Pinned Playwright capture image digest recorded by the container run. */
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';

/** Pinned aggregate digests and file count for the three product trees. */
const ROUTE_BEFORE_TREE_SHA256 =
  '0ae1954b216a1c09ce8010f3d8ddfd3b24fd9e77fde7ca31575fe603d5ea959c';
const FOCUS_BEFORE_TREE_SHA256 =
  '87c3cb646745aca572a40d3f00f3aecf726123c784864d0750a62f2d9c2707b9';
const AFTER_TREE_SHA256 =
  '0851977909be02e2ebaeab8bb2321e90ea40d6a9bbc2da294d55e52ef0752704';
const PINNED_FILE_COUNT = 133;
const PROVENANCE_SCRIPT_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const PROVENANCE_TYPES_PATH = join(EVIDENCE_DIR, 'provenance.d.mts');

/** Hard-coded copy and focus cycle the committed report must match exactly. */
const IMPORT_MESSAGE = '将用存档里的 3 个键整份覆盖本机数据。';
const IMPORT_STATUS = '已导入 3 个键';
const CANCELLED_STATUS = '已取消导入，本机数据未改变。';
const HUB_H1 = '一块画布，无限种玩法。';
const EXPECTED_TAB_TRAIL = [
  'save-import-confirm',
  'save-import-cancel',
  'save-import-confirm',
  'save-import-cancel',
] as const;

const RECORDS_TITLE = '战绩册 · Playground Arcade';
const RECORDS_H1 = '战绩册';
const SEEDED_STORAGE = {
  'playground:v1:report.history':
    '{"version":1,"entries":[{"at":1800000000000,"card":{"gameId":"snake","gameTitle":"贪食蛇","result":"won","primaryNumber":42,"secondaryNumbers":[12.5,3],"timeLabel":"2026-12-05 21:30","accent":"#22d3ee"}}]}',
  'playground:v1:daily.history': '{"version":1,"entries":[]}',
  'playground:v1:snake.highscore': '42',
} as const;
const IMPORTED_STORAGE = {
  'playground:v1:report.history':
    '{"version":1,"entries":[{"at":1800000500000,"card":{"gameId":"tetris","gameTitle":"导入的俄罗斯方块","result":"lost","primaryNumber":99,"secondaryNumbers":[7],"timeLabel":"2026-12-06 09:00","accent":"#f0abfc"}}]}',
  'playground:v1:daily.history': '{"version":1,"entries":[]}',
  'playground:v1:snake.highscore': '128',
} as const;

const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
] as const;

/** The behaviour schedule each baseline is expected to demonstrate. */
const PHASE_SCENARIOS: Readonly<Record<string, readonly string[]>> = {
  'before-route': ['focus-trap', 'cancel-escape', 'route-hash', 'route-back'],
  'before-focus': ['focus-trap', 'cancel-escape', 'import-success'],
  after: [
    'focus-trap',
    'cancel-escape',
    'import-success',
    'route-hash',
    'route-back',
  ],
};
const PHASES = ['before-route', 'before-focus', 'after'] as const;

/**
 * Explicit timeout for every contract case that spawns the real capture script.
 *
 * Each spawn runs `capture.mjs` only as far as its pre-build checks and aborts
 * before any Vite build or browser launch, but on a busy host the process
 * startup and module imports can overrun vitest's 5000ms default. Every
 * capture subprocess case below passes this budget explicitly, and the
 * file-level default shares it so the provenance CLI guards get the same
 * headroom; no spawn case relies on vitest's 5000ms default, matching the other
 * evidence suites.
 */
const CAPTURE_SPAWN_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: CAPTURE_SPAWN_TEST_TIMEOUT_MS });

interface RowViewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
}

interface RowState {
  readonly title: string;
  readonly scrollY: number;
  readonly locale: string;
  readonly devicePixelRatio: number;
  readonly hash: string;
  readonly route: string | null;
  readonly h1: string;
  readonly h1Count: number;
  readonly recordsEntryCount: number;
  readonly importStatus: {
    readonly count: number;
    readonly text: string;
    readonly survivesRepaint: boolean | null;
  };
  readonly importAlert: { readonly count: number; readonly text: string };
  readonly dialog: { readonly role: string | null; readonly text: string } | null;
  readonly active: {
    readonly tag: string | null;
    readonly testId: string | null;
    readonly insideDialog: boolean;
    readonly focusVisible: boolean;
  };
  readonly appInert: boolean | null;
  readonly inertedBackgroundCount: number;
  readonly bodyTopLevel: readonly {
    readonly tag: string;
    readonly inert: boolean;
    readonly testId: string | null;
  }[];
  readonly overlayCount: number;
  readonly stored: Readonly<Record<string, string>>;
}

interface RowChecks {
  readonly [key: string]: boolean | undefined;
}

interface TabStep {
  readonly testId: string | null;
  readonly insideDialog: boolean;
}

interface EvidenceRow {
  readonly file: string;
  readonly phase: string;
  readonly scenario: string;
  readonly viewport: RowViewport;
  readonly url: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly pageErrors: readonly string[];
  readonly checks: RowChecks;
  readonly extra: {
    readonly initialFocus?: string;
    readonly tabTrail?: readonly TabStep[];
  };
  readonly state: RowState;
}

interface ProvenanceTree {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface CaptureReport {
  readonly issue: number;
  readonly script: string;
  readonly captureCommand: string;
  readonly engine: string;
  readonly imageDigest: string;
  readonly page: string;
  readonly viewports: readonly RowViewport[];
  readonly scenarios: readonly string[];
  readonly phases: readonly {
    readonly phase: string;
    readonly scenarios: readonly string[];
  }[];
  readonly provenance: {
    readonly 'before-route': ProvenanceTree;
    readonly 'before-focus': ProvenanceTree;
    readonly after: ProvenanceTree;
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly baselines: {
    readonly beforeRoute: {
      readonly phase: string;
      readonly commit: string;
      readonly short: string;
      readonly includes: readonly string[];
      readonly missing: readonly string[];
    };
    readonly beforeFocus: {
      readonly phase: string;
      readonly commit: string;
      readonly short: string;
      readonly includes: readonly string[];
      readonly missing: readonly string[];
    };
    readonly after: {
      readonly phase: string;
      readonly commit: string;
      readonly short: string;
      readonly root: string;
    };
  };
  readonly importMessage: string;
  readonly importStatus: string;
  readonly cancelledStatus: string;
  readonly expectedTabTrail: readonly string[];
  readonly rows: readonly EvidenceRow[];
}

function readText(path: string): string {
  if (!existsSync(path)) {
    return '';
  }
  return readFileSync(path, 'utf8');
}

function readReport(): CaptureReport {
  if (!existsSync(REPORT_PATH)) {
    throw new Error('evidence/plan-938/capture-report.json 不存在');
  }
  return JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
}

const report = readReport();
const readme = readText(README_PATH);

/** Every evidence file the committed directory must contain, sorted. */
function expectedFiles(): string[] {
  const files = [
    'README.md',
    'after-product-tree.json',
    'before-focus-product-tree.json',
    'before-route-product-tree.json',
    'capture-report.json',
    'capture.mjs',
    'provenance.d.mts',
    'provenance.mjs',
    'temp-files.d.mts',
    'temp-files.mjs',
  ];
  for (const phase of PHASES) {
    for (const scenario of PHASE_SCENARIOS[phase] ?? []) {
      for (const viewport of VIEWPORTS) {
        files.push(`${phase}-${scenario}-${viewport.label}.png`);
      }
    }
  }
  return files.sort();
}

function rowsFor(phase: string, scenario: string): EvidenceRow[] {
  return report.rows.filter(
    (row) => row.phase === phase && row.scenario === scenario,
  );
}

function rowFor(phase: string, scenario: string, label: string): EvidenceRow {
  const row = report.rows.find(
    (candidate) =>
      candidate.phase === phase &&
      candidate.scenario === scenario &&
      candidate.viewport.label === label,
  );
  if (row === undefined) {
    throw new Error(`capture-report.json 缺少 ${phase}/${scenario}/${label}`);
  }
  return row;
}

/** Read one PNG's IHDR width/height without decoding the image. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('evidence/plan-938 file set', () => {
  it('contains exactly the committed evidence files and no temporary files', () => {
    expect(existsSync(README_PATH), 'README.md 不存在').toBe(true);
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture.mjs 不存在').toBe(true);
    expect(existsSync(PROVENANCE_SCRIPT_PATH), 'provenance.mjs 不存在').toBe(
      true,
    );
    expect(existsSync(PROVENANCE_TYPES_PATH), 'provenance.d.mts 不存在').toBe(
      true,
    );
    for (const manifest of [
      ROUTE_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
      FOCUS_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
      AFTER_PRODUCT_TREE_MANIFEST_PATH,
    ]) {
      expect(existsSync(manifest), `产品树清单不存在：${manifest}`).toBe(true);
    }
    expect(
      readdirSync(EVIDENCE_DIR).sort(),
      '证据目录必须恰好包含 README、采集脚本、provenance、产品树清单、报告与每张 PNG',
    ).toEqual(expectedFiles());
    for (const file of readdirSync(EVIDENCE_DIR)) {
      expect(file.endsWith('.tmp'), `${file} 是临时文件`).toBe(false);
    }
  });

  it('keeps the capture command and the captured matrix in the script', () => {
    const script = readText(SCRIPT_PATH);
    expect(script).toContain(CAPTURE_COMMAND);
    expect(script).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(script).toContain('isPrintCaptureTargetsRequested(ARGS)');
    for (const scenario of PHASE_SCENARIOS.after ?? []) {
      expect(script, `采集脚本缺少 ${scenario} 场景`).toContain(`'${scenario}'`);
    }
    for (const viewport of VIEWPORTS) {
      expect(script, `采集脚本缺少 ${viewport.label} 视口`).toContain(
        `'${viewport.label}'`,
      );
    }
    expect(script).toContain('ROUTE_BEFORE_PRODUCT_COMMIT');
    expect(script).toContain('FOCUS_BEFORE_PRODUCT_COMMIT');
    expect(script).toContain('AFTER_PRODUCT_COMMIT');
  });

  it('parses --after-commit through the shared capture flag helper', () => {
    const script = readText(SCRIPT_PATH);
    expect(script, '必须复用公共 flag 解析器').toContain(
      "from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(script).toContain('parseCommitFlagValue(ARGS)');
    expect(
      script,
      '不能再保留只认空格形式的本地 flagValue',
    ).not.toMatch(/\bflagValue\s*\(/);
  });

  it('wires the capture to the shared temporary-file and publish contract', () => {
    const script = readText(SCRIPT_PATH);
    expect(script).toContain("from './temp-files.mjs'");
    expect(script).toContain('trackTempFile(TEMP_FILES, tempPath)');
    expect(script).toContain('removeTempFiles(TEMP_FILES)');
    expect(script).toContain('publishEvidence({');
    // The cleanup and rollback runtime behaviour is driven by
    // tests/unit/evidence-plan-938-temp-files.test.ts, not by these strings.
  });

  it('keeps the provenance guards ahead of all three builds', () => {
    const script = readText(SCRIPT_PATH);
    const commitGuard = script.indexOf('assertRecordedAfterCommit(');
    const treeGuard = script.indexOf('assertProductTrees(');
    const routeBuild = script.indexOf('buildTree(\n  routeBeforeRoot');
    const focusBuild = script.indexOf('buildTree(\n  focusBeforeRoot');
    const afterBuild = script.indexOf('buildTree(\n  afterRoot');
    const routeBuildFallback = script.indexOf('buildTree(routeBeforeRoot');
    const focusBuildFallback = script.indexOf('buildTree(focusBeforeRoot');
    const afterBuildFallback = script.indexOf('buildTree(afterRoot');

    expect(commitGuard, '缺少 --after-commit / marker 守卫调用').toBeGreaterThanOrEqual(0);
    expect(treeGuard, '缺少产品树守卫调用').toBeGreaterThanOrEqual(0);
    for (const [label, index] of [
      ['before-route', Math.max(routeBuild, routeBuildFallback)],
      ['before-focus', Math.max(focusBuild, focusBuildFallback)],
      ['after', Math.max(afterBuild, afterBuildFallback)],
    ] as const) {
      expect(index, `缺少 ${label} 构建调用`).toBeGreaterThanOrEqual(0);
      expect(treeGuard, `产品树校验必须早于 ${label} 构建`).toBeLessThan(index);
    }
    expect(commitGuard, 'After 提交守卫必须先于产品树校验').toBeLessThan(treeGuard);
    expect(script, 'After 必须从固定归档树构建').toContain(
      "'.plan/plan-938-after'",
    );
    expect(script, 'Before-route 必须从固定归档树构建').toContain(
      "'.plan/plan-938-before-route'",
    );
    expect(script, 'Before-focus 必须从固定归档树构建').toContain(
      "'.plan/plan-938-before-focus'",
    );
    expect(script, '不能构建当前 checkout 作为 After').not.toContain(
      'buildTree(REPO_ROOT',
    );
    expect(script, 'After 预览必须来自实际构建的归档树').toContain(
      'startPreview(afterRoot',
    );
    expect(script, '不能再用 git HEAD 作为 After 标签').not.toMatch(
      /execFileSync\(\s*'git',\s*\['rev-parse'/,
    );
    expect(script, 'After 标签必须经 pinned commit 校验').toContain(
      'assertRecordedAfterCommit(',
    );
    expect(script, 'marker 也必须经 pinned commit 校验').toContain(
      'AFTER_COMMIT_FILE',
    );
    expect(
      script,
      '缺省 --after-commit / marker 时必须回落到固定 After 提交',
    ).toContain('return assertRecordedAfterCommit(AFTER_PRODUCT_COMMIT)');
    // 报告必须同时保留产品提交与真正构建的树，二者可区分。
    expect(script).toContain('provenance: {');
    expect(script).toContain("'before-route': {");
    expect(script).toContain("'before-focus': {");
    expect(script).toContain('afterBuildTree: {');
    expect(script).toContain('root: afterRootLabel');
    expect(script).toContain('productTreeSha256: afterTree.sha256');
    expect(script).toContain('productTreeSha256: ROUTE_BEFORE_PRODUCT_TREE_SHA256');
    expect(script).toContain('productTreeSha256: FOCUS_BEFORE_PRODUCT_TREE_SHA256');
    expect(script).toContain('productTreeSha256: AFTER_PRODUCT_TREE_SHA256');
  });
});

describe('evidence/plan-938 README', () => {
  it('names the issue, both Before baselines and the After product commit', () => {
    expect(readme, 'README 缺少 Issue #938').toContain('#938');
    expect(readme, 'README 缺少路由基线完整哈希').toContain(ROUTE_BEFORE_COMMIT);
    expect(readme, 'README 缺少路由基线短号').toContain(ROUTE_BEFORE_SHORT);
    expect(readme, 'README 缺少焦点基线完整哈希').toContain(FOCUS_BEFORE_COMMIT);
    expect(readme, 'README 缺少焦点基线短号').toContain(FOCUS_BEFORE_SHORT);
    expect(readme, 'README 缺少 After 产品提交').toContain(AFTER_COMMIT);
    expect(readme, 'README 缺少 After 产品提交短号').toContain(AFTER_COMMIT_SHORT);
  });

  it('states which early fixes each Before baseline contains', () => {
    expect(readme, 'README 必须说明路由基线已含 #942 / #948').toMatch(
      /d3324d11[\s\S]{0,240}#942[\s\S]{0,40}#948/,
    );
    expect(readme, 'README 必须说明路由基线不含 #955').toMatch(
      /d3324d11[\s\S]{0,320}(不含|缺少|早于)[\s\S]{0,20}#955/,
    );
    expect(readme, 'README 必须说明焦点基线已含 #942').toMatch(
      /da847c97[\s\S]{0,240}#942/,
    );
    expect(readme, 'README 必须说明焦点基线不含 #948').toMatch(
      /da847c97[\s\S]{0,320}(不含|缺少|早于)[\s\S]{0,20}#948/,
    );
  });

  it('records the shared comparison settings and the real-browser provenance', () => {
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain('dark');
    expect(readme).toContain('reducedMotion');
    expect(readme).toContain('zh-CN');
    expect(readme).toContain('headless Chromium');
    expect(readme).toContain('dist');
    expect(readme).toContain('mockup');
    expect(readme, 'README 必须写明没有修改产品代码').toContain('不修改产品代码');
  });

  it('marks the behaviour that only the After build can claim', () => {
    expect(readme).toContain('After-only');
    expect(readme, '成功后的读屏 / 焦点差异只能作为 After-only 断言').toMatch(
      /After-only[^\n]*读屏|读屏[^\n]*After-only/,
    );
    expect(readme, '路由 teardown 差异只能在 After 上断言').toMatch(
      /After-only[^\n]*路由|路由[^\n]*After-only/,
    );
  });

  it('documents the repro flow with all three archives before the command', () => {
    // The base command also appears in the comparison table; the repro block is
    // the last occurrence of the flag-bearing command, so order the archives
    // against that one.
    const commandIndex = readme.lastIndexOf(REPRO_COMMAND);
    expect(
      commandIndex,
      'README 复现命令必须显式带上 --after-commit 固定 After 产品提交',
    ).toBeGreaterThanOrEqual(0);
    for (const baseline of [
      { root: '.plan/plan-938-before-route', commit: ROUTE_BEFORE_COMMIT },
      { root: '.plan/plan-938-before-focus', commit: FOCUS_BEFORE_COMMIT },
      { root: '.plan/plan-938-after', commit: AFTER_COMMIT },
    ]) {
      const archive = readme.indexOf(
        `git archive ${baseline.commit} | tar -x -C ${baseline.root}`,
      );
      expect(
        archive,
        `README 缺少 ${baseline.root} 的 git archive 步骤`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        archive,
        `${baseline.root} 的提取步骤必须早于采集命令`,
      ).toBeLessThan(commandIndex);
    }
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain('.plan/plan-938-after-commit');
    expect(
      readme,
      'README 必须说明报告里的 captureCommand 只是基础入口',
    ).toContain('captureCommand');
    expect(
      readme,
      'README 不能把 git HEAD 写进 After 产品提交文件',
    ).not.toContain('git rev-parse HEAD > .plan/plan-938-after-commit');
  });

  it('documents the three pinned product trees and their verification commands', () => {
    expect(readme, 'README 缺少 provenance 小节').toContain('产品树 provenance');
    expect(readme, 'README 缺少 provenance 报告字段').toContain('provenance');
    expect(readme, 'README 缺少 afterBuildTree 报告字段').toContain(
      'afterBuildTree',
    );
    expect(readme, 'README 缺少 productTreeSha256').toContain(
      'productTreeSha256',
    );
    for (const digest of [
      ROUTE_BEFORE_TREE_SHA256,
      FOCUS_BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
    ]) {
      expect(readme, `README 缺少产品树 digest ${digest}`).toContain(digest);
    }
    for (const manifest of [
      'before-route-product-tree.json',
      'before-focus-product-tree.json',
      'after-product-tree.json',
    ]) {
      expect(readme, `README 缺少产品树清单 ${manifest}`).toContain(manifest);
    }
    for (const [lane, root] of [
      ['before-route', '.plan/plan-938-before-route'],
      ['before-focus', '.plan/plan-938-before-focus'],
      ['after', '.plan/plan-938-after'],
    ] as const) {
      expect(readme, `README 缺少 ${lane} 的复核命令`).toContain(
        `node evidence/plan-938/provenance.mjs ${root} --lane ${lane}`,
      );
    }
    expect(readme, 'README 缺少漂移拒绝说明').toContain('assertProductTrees');
    expect(readme, 'README 缺少固定 After 标签说明').toContain(
      'assertRecordedAfterCommit',
    );
    expect(readme, 'README 缺少逐字节清单说明').toContain('--manifest');
  });
});

describe('evidence/plan-938 capture report', () => {
  it('records the issue, engine, image, capture command and viewports', () => {
    expect(report.issue).toBe(ISSUE);
    expect(report.script).toBe('evidence/plan-938/capture.mjs');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.engine).toBe('Chromium');
    expect(report.imageDigest).toBe(IMAGE_DIGEST);
    expect(
      report.viewports.map(({ label, width, height, deviceScaleFactor }) => ({
        label,
        width,
        height,
        deviceScaleFactor,
      })),
    ).toEqual(
      VIEWPORTS.map((viewport) => ({ ...viewport, deviceScaleFactor: 1 })),
    );
  });

  it('pins both Before baselines and the After product commit', () => {
    expect(report.baselines.beforeRoute.commit).toBe(ROUTE_BEFORE_COMMIT);
    expect(report.baselines.beforeRoute.short).toBe(ROUTE_BEFORE_SHORT);
    expect(report.baselines.beforeRoute.includes).toEqual(['#942', '#948']);
    expect(report.baselines.beforeRoute.missing).toEqual(['#955']);
    expect(report.baselines.beforeFocus.commit).toBe(FOCUS_BEFORE_COMMIT);
    expect(report.baselines.beforeFocus.short).toBe(FOCUS_BEFORE_SHORT);
    expect(report.baselines.beforeFocus.includes).toEqual(['#942']);
    expect(report.baselines.beforeFocus.missing).toEqual(['#948', '#955']);
    expect(report.baselines.after.commit).toBe(AFTER_COMMIT);
    expect(report.baselines.after.short).toBe(AFTER_COMMIT_SHORT);
    expect(report.baselines.after.root).toBe('.plan/plan-938-after');
    expect(report.page).toBe('#/records');
    expect(report.importMessage).toBe(IMPORT_MESSAGE);
    expect(report.importStatus).toBe(IMPORT_STATUS);
    expect(report.cancelledStatus).toBe(CANCELLED_STATUS);
    expect(report.expectedTabTrail).toEqual([...EXPECTED_TAB_TRAIL]);
  });

  it('records provenance and the actual After build tree as separate facts', () => {
    expect(report.provenance.productTreeRoots).toEqual([
      ...PRODUCT_TREE_ROOTS,
    ]);
    expect(report.provenance['before-route']).toEqual({
      commit: ROUTE_BEFORE_COMMIT,
      productTreeSha256: ROUTE_BEFORE_TREE_SHA256,
      fileCount: PINNED_FILE_COUNT,
    });
    expect(report.provenance['before-focus']).toEqual({
      commit: FOCUS_BEFORE_COMMIT,
      productTreeSha256: FOCUS_BEFORE_TREE_SHA256,
      fileCount: PINNED_FILE_COUNT,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: PINNED_FILE_COUNT,
    });
    expect(report.afterBuildTree).toEqual({
      root: '.plan/plan-938-after',
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: PINNED_FILE_COUNT,
    });
    expect(
      report.afterBuildTree.productTreeSha256,
      '实际构建的 After 树必须等于 provenance.after',
    ).toBe(report.provenance.after.productTreeSha256);
  });

  it('covers every phase, scenario and viewport exactly once', () => {
    expect(report.rows).toHaveLength(
      Object.values(PHASE_SCENARIOS).reduce(
        (total, scenarios) => total + scenarios.length,
        0,
      ) * VIEWPORTS.length,
    );
    for (const phase of PHASES) {
      const schedule = PHASE_SCENARIOS[phase] ?? [];
      for (const scenario of schedule) {
        const rows = rowsFor(phase, scenario);
        expect(rows.map((row) => row.viewport.label).sort()).toEqual(
          VIEWPORTS.map((viewport) => viewport.label).sort(),
        );
      }
    }
    for (const phase of report.phases) {
      expect(phase.scenarios).toEqual(PHASE_SCENARIOS[phase.phase]);
    }
    expect(report.scenarios).toEqual(PHASE_SCENARIOS.after);
  });
});

describe('evidence/plan-938 PNG integrity', () => {
  it('matches every recorded sha256, IHDR size and viewport', () => {
    expect(report.rows.length).toBeGreaterThan(0);
    for (const row of report.rows) {
      const path = join(EVIDENCE_DIR, row.file);
      expect(existsSync(path), `${row.file} 缺失`).toBe(true);
      expect(sha256(path), `${row.file} 的 sha256 与报告不一致`).toBe(
        row.sha256,
      );
      expect(readme, `${row.file} 的 sha256 必须写进 README 清单`).toContain(
        row.sha256,
      );
      expect(readme, `${row.file} 必须在 README 清单里`).toContain(row.file);
      expect(pngSize(path), `${row.file} 的 PNG 尺寸与报告不一致`).toEqual(
        row.png,
      );
      expect(row.png).toEqual({
        width: row.viewport.width,
        height: row.viewport.height,
      });
      expect(row.file.endsWith(`-${row.viewport.label}.png`)).toBe(true);
      expect(row.pageErrors, `${row.file} 记录了页面错误`).toEqual([]);
    }
  });

  it('keeps the recorded viewport in the report and the file name in sync', () => {
    for (const row of report.rows) {
      expect(row.viewport.label).toBe(`${row.png.width}x${row.png.height}`);
    }
  });
});

describe('evidence/plan-938 recorded assertions', () => {
  const commonKeys = [
    'pngMatchesViewport',
    'noPageErrors',
    'reducedMotion',
    'darkScheme',
    'noHorizontalScroll',
    'locale',
    'devicePixelRatio',
  ] as const;

  it('passes every common assertion in every capture', () => {
    for (const row of report.rows) {
      for (const key of commonKeys) {
        expect(row.checks[key], `${row.file}: ${key}`).toBe(true);
      }
      expect(row.state.scrollY, `${row.file}: scrollY`).toBe(0);
      expect(row.state.locale, `${row.file}: locale`).toBe('zh-CN');
      expect(row.state.devicePixelRatio, `${row.file}: DPR`).toBe(1);
    }
  });

  it('renders the records page in every non-route capture', () => {
    for (const row of report.rows) {
      if (row.scenario.startsWith('route-')) {
        continue;
      }
      expect(row.state.route, row.file).toBe('records');
      expect(row.state.hash, row.file).toBe('#/records');
      expect(row.state.title, row.file).toBe(RECORDS_TITLE);
      expect(row.state.h1Count, row.file).toBe(1);
      expect(row.state.h1, row.file).toBe(RECORDS_H1);
    }
  });

  it('traps Tab / Shift+Tab inside the dialog and inerts the background', () => {
    for (const phase of PHASES) {
      for (const viewport of VIEWPORTS) {
        const row = rowFor(phase, 'focus-trap', viewport.label);
        expect(row.checks.alertDialogOpen).toBe(true);
        expect(row.checks.focusTrap).toBe(true);
        expect(row.checks.backgroundInert).toBe(true);
        expect(row.checks.minTouchTarget).toBe(true);
        expect(row.state.dialog?.role).toBe('alertdialog');
        expect(row.state.dialog?.text).toContain(IMPORT_MESSAGE);
        expect(row.extra.initialFocus).toBe('save-import-cancel');
        expect(row.extra.tabTrail?.map((step) => step.testId)).toEqual([
          ...EXPECTED_TAB_TRAIL,
        ]);
        expect(row.extra.tabTrail?.every((step) => step.insideDialog)).toBe(
          true,
        );
        expect(row.state.appInert).toBe(true);
        expect(row.state.active.focusVisible).toBe(true);
        const background = row.state.bodyTopLevel.filter(
          (node) => node.testId !== 'save-import-overlay',
        ).length;
        expect(row.state.inertedBackgroundCount).toBe(background);
      }
    }
  });

  it('returns focus to the import button after Escape without writing', () => {
    for (const phase of PHASES) {
      for (const viewport of VIEWPORTS) {
        const row = rowFor(phase, 'cancel-escape', viewport.label);
        expect(row.checks.layerClosed).toBe(true);
        expect(row.checks.cancelFocusRestored).toBe(true);
        expect(row.checks.storageUnchanged).toBe(true);
        expect(row.checks.cancelledStatus).toBe(true);
        expect(row.state.dialog).toBeNull();
        expect(row.state.overlayCount).toBe(0);
        expect(row.state.active.testId).toBe('save-import');
        expect(row.state.active.tag).toBe('BUTTON');
        expect(row.state.importStatus.text).toBe(CANCELLED_STATUS);
        expect(row.state.importAlert.text).toBe('');
        expect(row.state.stored).toEqual(SEEDED_STORAGE);
      }
    }
  });

  it('keeps the success live region across the repaint and focuses the new import button only in After', () => {
    for (const viewport of VIEWPORTS) {
      const before = rowFor('before-focus', 'import-success', viewport.label);
      expect(before.checks.liveRegionText).toBe(true);
      expect(before.checks.storageReplaced).toBe(true);
      expect(before.checks.statusRegionSurvivesRepaint).toBe(false);
      expect(before.checks.successFocusRestored).toBe(false);
      expect(before.state.importStatus.text).toBe(IMPORT_STATUS);
      expect(before.state.importStatus.survivesRepaint).toBe(false);
      expect(before.state.dialog).toBeNull();
      expect(before.state.overlayCount).toBe(0);
      expect(before.state.importAlert.text).toBe('');
      expect(before.state.stored).toEqual(IMPORTED_STORAGE);
      expect(before.state.recordsEntryCount).toBe(1);
      expect(before.state.active.testId).toBeNull();
      expect(before.state.active.focusVisible).toBe(false);

      const after = rowFor('after', 'import-success', viewport.label);
      expect(after.checks.liveRegionText).toBe(true);
      expect(after.checks.storageReplaced).toBe(true);
      expect(after.checks.statusRegionSurvivesRepaint).toBe(true);
      expect(after.checks.successFocusRestored).toBe(true);
      expect(after.state.importStatus.text).toBe(IMPORT_STATUS);
      expect(after.state.importStatus.survivesRepaint).toBe(true);
      expect(after.state.active.testId).toBe('save-import');
      expect(after.state.active.focusVisible).toBe(true);
      expect(after.state.dialog).toBeNull();
      expect(after.state.overlayCount).toBe(0);
      expect(after.state.importAlert.text).toBe('');
      expect(after.state.stored).toEqual(IMPORTED_STORAGE);
      expect(after.state.recordsEntryCount).toBe(1);
    }
  });

  it('leaves the confirmation layer behind on route changes only before #955', () => {
    for (const scenario of ['route-hash', 'route-back']) {
      for (const viewport of VIEWPORTS) {
        const before = rowFor('before-route', scenario, viewport.label);
        expect(before.checks.routeIsHome).toBe(true);
        expect(before.checks.layerCleared).toBe(false);
        expect(before.checks.backgroundRestored).toBe(false);
        expect(before.state.route).toBe('home');
        expect(before.state.h1).toBe(HUB_H1);
        expect(before.state.dialog).not.toBeNull();
        expect(before.state.overlayCount).toBe(1);
        expect(before.state.appInert).toBe(true);

        const after = rowFor('after', scenario, viewport.label);
        expect(after.checks.routeIsHome).toBe(true);
        expect(after.checks.layerCleared).toBe(true);
        expect(after.checks.backgroundRestored).toBe(true);
        expect(after.state.route).toBe('home');
        expect(after.state.h1).toBe(HUB_H1);
        expect(after.state.dialog).toBeNull();
        expect(after.state.overlayCount).toBe(0);
        expect(after.state.appInert).toBe(false);
      }
    }
  });
});

/**
 * Run the capture script only as far as the provenance guards.
 *
 * A failing After commit or a drifted archive aborts before any Vite build or
 * browser launch, so these runs need neither Docker nor screenshots. Each child
 * gets a bounded timeout so an accidental launch names the stuck process
 * instead of hanging the unit suite.
 */
function runCaptureScript(
  args: readonly string[],
  env: NodeJS.ProcessEnv = {},
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, PREVIEW_PORT: '', ...env },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

const DRIFT_MODIFIED_FILE = 'src/app/records-page.ts';
const DRIFT_REMOVED_FILE = 'public/favicon.svg';
const DRIFT_ADDED_ROUTE_FILE = 'src/app/plan-938-route-extra.ts';
const DRIFT_ADDED_FOCUS_FILE = 'src/app/plan-938-focus-extra.ts';
const DRIFT_ADDED_AFTER_FILE = 'src/app/plan-938-after-extra.ts';

/** Write one drifted product tree: modified, added and one missing file. */
function writeDriftedTree(
  root: string,
  files: Readonly<Record<string, string>>,
  addedFile: string,
): void {
  mkdirSync(root, { recursive: true });
  for (const file of Object.keys(files)) {
    if (file === DRIFT_REMOVED_FILE) {
      continue;
    }
    const absolute = join(root, file);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, `drifted ${file}\n`);
  }
  writeFileSync(join(root, DRIFT_MODIFIED_FILE), 'export const drifted = true;\n');
  writeFileSync(join(root, addedFile), 'export const extra = true;\n');
}

describe('evidence/plan-938/capture provenance', () => {
  it('rejects a non-pinned or malformed After commit before any build', () => {
    const nonPinned = runCaptureScript(['--after-commit', 'f'.repeat(40)]);
    expect(nonPinned.status, '非固定 After 提交必须非零退出').toBe(1);
    expect(nonPinned.stderr).toContain(
      'does not match the recorded product commit',
    );
    expect(nonPinned.stderr).toContain(AFTER_COMMIT);
    expect(nonPinned.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    const malformed = runCaptureScript(['--after-commit', 'not-a-sha']);
    expect(malformed.status, '非法 After 提交必须非零退出').toBe(1);
    expect(malformed.stderr).toContain('40-character lowercase sha');
    expect(malformed.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('fails on all three drifted trees before Vite builds and lists every drift', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-938-drift-trio-'));
    const routeBeforeRoot = join(sandbox, 'before-route');
    const focusBeforeRoot = join(sandbox, 'before-focus');
    const afterRoot = join(sandbox, 'after');
    try {
      writeDriftedTree(
        routeBeforeRoot,
        ROUTE_BEFORE_PRODUCT_TREE_FILES,
        DRIFT_ADDED_ROUTE_FILE,
      );
      writeDriftedTree(
        focusBeforeRoot,
        FOCUS_BEFORE_PRODUCT_TREE_FILES,
        DRIFT_ADDED_FOCUS_FILE,
      );
      writeDriftedTree(
        afterRoot,
        AFTER_PRODUCT_TREE_FILES,
        DRIFT_ADDED_AFTER_FILE,
      );

      const result = runCaptureScript(['--after-commit', AFTER_COMMIT], {
        ROUTE_BEFORE_ROOT: routeBeforeRoot,
        FOCUS_BEFORE_ROOT: focusBeforeRoot,
        AFTER_ROOT: afterRoot,
      });
      expect(result.status, '漂移树必须非零退出').toBe(1);
      expect(result.stdout, '漂移树必须在 vite build 前失败').not.toContain(
        'building',
      );
      expect(result.stderr).toContain('failed for 3 lane(s)');
      expect(result.stderr).toContain(
        'does not match the pinned #938 Before-route product tree',
      );
      expect(result.stderr).toContain(
        'does not match the pinned #938 Before-focus product tree',
      );
      expect(result.stderr).toContain(
        'does not match the pinned #938 After product tree',
      );
      expect(result.stderr).toContain(`modified: ${DRIFT_MODIFIED_FILE}`);
      expect(result.stderr).toContain(`removed: ${DRIFT_REMOVED_FILE}`);
      expect(result.stderr).toContain(`added: ${DRIFT_ADDED_ROUTE_FILE}`);
      expect(result.stderr).toContain(`added: ${DRIFT_ADDED_FOCUS_FILE}`);
      expect(result.stderr).toContain(`added: ${DRIFT_ADDED_AFTER_FILE}`);
      expect(result.stderr).toContain(ROUTE_BEFORE_TREE_SHA256);
      expect(result.stderr).toContain(FOCUS_BEFORE_TREE_SHA256);
      expect(result.stderr).toContain(AFTER_TREE_SHA256);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('prints the archive preparation command when a pinned tree is missing', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-938-after-missing-'));
    const emptyPath = join(sandbox, 'empty-path');
    const routeBeforeRoot = join(sandbox, 'before-route');
    const focusBeforeRoot = join(sandbox, 'before-focus');
    mkdirSync(emptyPath);
    try {
      writeDriftedTree(
        routeBeforeRoot,
        ROUTE_BEFORE_PRODUCT_TREE_FILES,
        DRIFT_ADDED_ROUTE_FILE,
      );
      writeDriftedTree(
        focusBeforeRoot,
        FOCUS_BEFORE_PRODUCT_TREE_FILES,
        DRIFT_ADDED_FOCUS_FILE,
      );
      const result = runCaptureScript(['--after-commit', AFTER_COMMIT], {
        ROUTE_BEFORE_ROOT: routeBeforeRoot,
        FOCUS_BEFORE_ROOT: focusBeforeRoot,
        AFTER_ROOT: join(sandbox, 'missing-after'),
        PATH: emptyPath,
      });
      expect(result.status, '缺少 After 树必须非零退出').not.toBe(0);
      expect(result.stdout, '缺少 After 树必须发生在构建前').not.toContain(
        'building',
      );
      expect(result.stderr).toContain('After product tree');
      expect(result.stderr).toContain('git archive 1607a6b7');
      expect(result.stderr).toContain('tar -x -C');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);
});

/**
 * Flag-contract guards for the capture script: `--after-commit` is parsed by
 * the shared helper, so the equals form and the space form behave identically
 * and invalid invocations fail before any archive preparation or Vite build.
 * `--print-capture-targets` exits before a build, which keeps the valid-input
 * cases fast and Docker-free; the invalid cases fail even earlier, while the
 * command line is parsed.
 */
describe('evidence/plan-938/capture --after-commit parsing', () => {
  it('accepts the equals and space forms of the pinned After commit identically', () => {
    const space = runCaptureScript([
      '--print-capture-targets',
      '--after-commit',
      AFTER_COMMIT,
    ]);
    const equals = runCaptureScript([
      '--print-capture-targets',
      `--after-commit=${AFTER_COMMIT}`,
    ]);
    expect(space.status, space.stderr).toBe(0);
    expect(equals.status, equals.stderr).toBe(0);
    expect(equals.stdout).toBe(space.stdout);
    expect(space.stdout).toContain('evidence/plan-938/capture.mjs');
    expect(space.stdout).toContain('desktop');
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('routes an equals-form non-pinned commit through the pinned guard before any build', () => {
    const result = runCaptureScript([`--after-commit=${'f'.repeat(40)}`]);
    expect(result.status, '非固定 After 提交必须非零退出').toBe(1);
    expect(result.stderr).toContain(
      'does not match the recorded product commit',
    );
    expect(result.stderr).toContain(AFTER_COMMIT);
    expect(result.stdout, '失败必须发生在构建开始前').not.toContain('building');
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('rejects a malformed equals-form value before any build', () => {
    for (const argv of [
      ['--print-capture-targets', '--after-commit=not-a-sha'],
      ['--print-capture-targets', `--after-commit=${AFTER_COMMIT.slice(0, 39)}`],
    ]) {
      const result = runCaptureScript(argv);
      expect(result.status, argv.join(' ')).toBe(1);
      expect(result.stderr).toContain('40-character lowercase sha');
      expect(result.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );
    }
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('rejects an empty equals-form value before any build', () => {
    const result = runCaptureScript([
      '--print-capture-targets',
      '--after-commit=',
    ]);
    expect(result.status, '空值必须非零退出').toBe(1);
    expect(result.stderr).toContain('--after-commit must not be empty');
    expect(result.stderr).toContain('Usage: --after-commit <value>');
    expect(result.stdout, '失败必须发生在构建开始前').not.toContain('building');
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('reports a usage error when --after-commit has no value', () => {
    for (const argv of [
      ['--after-commit'],
      ['--after-commit', '--print-capture-targets'],
    ]) {
      const result = runCaptureScript(argv);
      expect(result.status, argv.join(' ')).toBe(1);
      expect(result.stderr).toContain('--after-commit needs a value');
      expect(result.stderr).toContain('Usage: --after-commit <value>');
      expect(result.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );
    }
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);
});

/**
 * Contract guards for `evidence/plan-938/provenance.mjs`: the module pins the
 * `git archive d3324d11`, `git archive da847c97` and `git archive 1607a6b7`
 * product trees so the #938 screenshots cannot be labelled with one commit
 * while building another tree.
 *
 * The tests never shell out to git. The pinned manifests are fixture data; the
 * drift scenarios run against small temporary product fixtures.
 */

const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const FIXTURE_FILES: Readonly<Record<string, string>> = {
  'index.html': '<!doctype html><title>fixture</title>\n',
  'package.json': '{"name":"fixture","private":true}\n',
  'package-lock.json': '{"lockfileVersion":3}\n',
  'tsconfig.json': '{}\n',
  'vite.config.ts': 'export default {};\n',
  'public/favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n',
  'src/app/main.ts': 'export const main = 1;\n',
  'scripts/lib/pages-deploy.mjs': 'export const fixture = "pages-deploy";\n',
  'scripts/generate-pwa.mjs': 'export const fixture = "generate-pwa";\n',
  'scripts/lib/pwa-build.mjs': 'export const fixture = "pwa-build";\n',
  'scripts/pwa/sw-template.js': 'export const fixture = "sw-template";\n',
  'scripts/generate-playbook.ts': 'export const fixture = "generate-playbook";\n',
  'scripts/playbook/render.ts': 'export const fixture = "playbook-render";\n',
};

interface ExpectedTree {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function manifestOf(
  files: Readonly<Record<string, string>>,
): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const [file, content] of Object.entries(files)) {
    manifest[file] = sha256Text(content);
  }
  return manifest;
}

function expectedTreeOf(
  files: Readonly<Record<string, string>>,
): ExpectedTree {
  const manifest = manifestOf(files);
  return { sha256: digestProductTreeFiles(manifest), files: manifest };
}

function writeFixture(
  root: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [file, content] of Object.entries(files)) {
    const absolute = join(root, file);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
}

function driftMessage(assert: () => void): string {
  try {
    assert();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the product tree check to fail, but it passed');
}

function withFixture(
  run: (root: string, expected: ExpectedTree) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), 'plan-938-provenance-'));
  try {
    writeFixture(root, FIXTURE_FILES);
    run(root, expectedTreeOf(FIXTURE_FILES));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runProvenanceCli(
  args: readonly string[],
  cwd: string,
): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const result = spawnSync(process.execPath, [PROVENANCE_SCRIPT_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('evidence/plan-938/provenance', () => {
  it('pins all three fixed product commits and their aggregate digests', () => {
    expect(ROUTE_BEFORE_PRODUCT_COMMIT, 'Before-route 产品提交').toBe(
      ROUTE_BEFORE_COMMIT,
    );
    expect(FOCUS_BEFORE_PRODUCT_COMMIT, 'Before-focus 产品提交').toBe(
      FOCUS_BEFORE_COMMIT,
    );
    expect(AFTER_PRODUCT_COMMIT, 'After 产品提交').toBe(AFTER_COMMIT);
    expect(ROUTE_BEFORE_PRODUCT_TREE_SHA256).toBe(ROUTE_BEFORE_TREE_SHA256);
    expect(FOCUS_BEFORE_PRODUCT_TREE_SHA256).toBe(FOCUS_BEFORE_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE_SHA256).toBe(AFTER_TREE_SHA256);
    expect(ROUTE_BEFORE_PRODUCT_TREE.sha256).toBe(ROUTE_BEFORE_TREE_SHA256);
    expect(FOCUS_BEFORE_PRODUCT_TREE.sha256).toBe(FOCUS_BEFORE_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE.sha256).toBe(AFTER_TREE_SHA256);
    expect(ROUTE_BEFORE_PRODUCT_TREE.files).toBe(
      ROUTE_BEFORE_PRODUCT_TREE_FILES,
    );
    expect(FOCUS_BEFORE_PRODUCT_TREE.files).toBe(
      FOCUS_BEFORE_PRODUCT_TREE_FILES,
    );
    expect(AFTER_PRODUCT_TREE.files).toBe(AFTER_PRODUCT_TREE_FILES);
    expect(Object.isFrozen(ROUTE_BEFORE_PRODUCT_TREE_FILES)).toBe(true);
    expect(Object.isFrozen(FOCUS_BEFORE_PRODUCT_TREE_FILES)).toBe(true);
    expect(Object.isFrozen(AFTER_PRODUCT_TREE_FILES)).toBe(true);

    expect(
      digestProductTreeFiles(ROUTE_BEFORE_PRODUCT_TREE_FILES),
      'Before-route 固定清单的聚合 sha256',
    ).toBe(ROUTE_BEFORE_TREE_SHA256);
    expect(
      digestProductTreeFiles(FOCUS_BEFORE_PRODUCT_TREE_FILES),
      'Before-focus 固定清单的聚合 sha256',
    ).toBe(FOCUS_BEFORE_TREE_SHA256);
    expect(
      digestProductTreeFiles(AFTER_PRODUCT_TREE_FILES),
      'After 固定清单的聚合 sha256',
    ).toBe(AFTER_TREE_SHA256);

    expect([...PRODUCT_TREE_ROOTS]).toEqual([
      'index.html',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vite.config.ts',
      'public',
      'src',
      'scripts/lib/pages-deploy.mjs',
      'scripts/generate-pwa.mjs',
      'scripts/lib/pwa-build.mjs',
      'scripts/pwa',
      'scripts/generate-playbook.ts',
      'scripts/playbook',
    ]);

    for (const [files, label] of [
      [ROUTE_BEFORE_PRODUCT_TREE_FILES, 'Before-route'],
      [FOCUS_BEFORE_PRODUCT_TREE_FILES, 'Before-focus'],
      [AFTER_PRODUCT_TREE_FILES, 'After'],
    ] as const) {
      const paths = Object.keys(files).sort();
      expect(paths, `${label} 固定清单的文件数`).toHaveLength(
        PINNED_FILE_COUNT,
      );
      expect(paths.filter((file) => EXCLUDED_FILE.test(file))).toEqual([]);
      for (const root of PRODUCT_TREE_ROOTS) {
        const present = paths.some(
          (file) => file === root || file.startsWith(`${root}/`),
        );
        if (MISSING_HISTORICAL_BUILD_ROOTS.has(root)) {
          expect(present, `${label} 历史归档不应包含 ${root}`).toBe(false);
          continue;
        }
        expect(present, `${label} 固定清单缺少构建输入 ${root}`).toBe(true);
      }
      for (const [file, fileSha256] of Object.entries(files)) {
        expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
        expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('commits each pinned manifest exactly as the module reads it', () => {
    for (const [path, expected] of [
      [
        ROUTE_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
        {
          commit: ROUTE_BEFORE_COMMIT,
          productTreeSha256: ROUTE_BEFORE_TREE_SHA256,
          fileCount: PINNED_FILE_COUNT,
          files: ROUTE_BEFORE_PRODUCT_TREE_FILES,
          label: 'before-route',
        },
      ],
      [
        FOCUS_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
        {
          commit: FOCUS_BEFORE_COMMIT,
          productTreeSha256: FOCUS_BEFORE_TREE_SHA256,
          fileCount: PINNED_FILE_COUNT,
          files: FOCUS_BEFORE_PRODUCT_TREE_FILES,
          label: 'before-focus',
        },
      ],
      [
        AFTER_PRODUCT_TREE_MANIFEST_PATH,
        {
          commit: AFTER_COMMIT,
          productTreeSha256: AFTER_TREE_SHA256,
          fileCount: PINNED_FILE_COUNT,
          files: AFTER_PRODUCT_TREE_FILES,
          label: 'after',
        },
      ],
    ] as const) {
      const manifest = JSON.parse(readText(path)) as {
        commit: string;
        productTreeSha256: string;
        fileCount: number;
        files: Record<string, string>;
      };
      expect(manifest.commit, `${expected.label} 清单的产品提交`).toBe(
        expected.commit,
      );
      expect(manifest.productTreeSha256).toBe(expected.productTreeSha256);
      expect(manifest.fileCount).toBe(expected.fileCount);
      expect(manifest.files, `${expected.label} 清单逐文件 sha256`).toEqual(
        expected.files,
      );
      expect(digestProductTreeFiles(manifest.files)).toBe(
        expected.productTreeSha256,
      );
      const files = Object.keys(manifest.files);
      expect(files, `${expected.label} 清单路径必须排序且唯一`).toEqual(
        [...files].sort(),
      );
      expect(new Set(files).size).toBe(files.length);

      // 自检入口在匹配树上会按这个形状输出；确认它能逐字节复现提交的清单。
      const sortedFiles = Object.fromEntries(
        Object.keys(expected.files)
          .sort()
          .map((file) => [file, expected.files[file]]),
      );
      const cliManifest = `${JSON.stringify(
        {
          commit: expected.commit,
          productTreeSha256: expected.productTreeSha256,
          fileCount: expected.fileCount,
          files: sortedFiles,
        },
        null,
        2,
      )}\n`;
      expect(
        cliManifest,
        `${expected.label} CLI --manifest 输出必须逐字节复现清单`,
      ).toBe(readText(path));
    }
  });

  it('recomputes an identical fixture digest for all three lanes', () => {
    withFixture((root, expected) => {
      const actual = computeProductTreeDigest(root);
      expect(actual.files, 'fixture 的逐文件清单').toEqual(expected.files);
      expect(actual.sha256).toBe(expected.sha256);
      expect(diffProductTree(expected.files, actual.files)).toEqual({
        added: [],
        removed: [],
        modified: [],
      });
      expect(assertRouteBeforeProductTree(root, expected)).toBe(expected.sha256);
      expect(assertFocusBeforeProductTree(root, expected)).toBe(expected.sha256);
      expect(assertAfterProductTree(root, expected)).toBe(expected.sha256);

      writeFileSync(
        join(root, 'src', 'app', 'extra.ts'),
        'export const extra = 1;\n',
      );
      for (const assert of [
        assertRouteBeforeProductTree,
        assertFocusBeforeProductTree,
        assertAfterProductTree,
      ]) {
        expect(
          driftMessage(() => assert(root, expected)),
        ).toContain('added: src/app/extra.ts');
      }
    });
  });

  it('reports all three lanes when the pinned trees drift', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-938-provenance-trio-'));
    const routeBeforeRoot = join(sandbox, 'before-route');
    const focusBeforeRoot = join(sandbox, 'before-focus');
    const afterRoot = join(sandbox, 'after');
    try {
      writeFixture(routeBeforeRoot, FIXTURE_FILES);
      writeFixture(focusBeforeRoot, FIXTURE_FILES);
      writeFixture(afterRoot, FIXTURE_FILES);
      const message = driftMessage(() =>
        assertProductTrees({ routeBeforeRoot, focusBeforeRoot, afterRoot }),
      );
      expect(message).toContain('failed for 3 lane(s)');
      expect(message).toContain('pinned #938 Before-route product tree');
      expect(message).toContain('pinned #938 Before-focus product tree');
      expect(message).toContain('pinned #938 After product tree');
      expect(message).toContain('removed: src/app/app.ts');
      expect(message).toContain('modified: index.html');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('rejects unexpected or malformed explicit After commits', () => {
    expect(assertRecordedAfterCommit(AFTER_COMMIT)).toBe(AFTER_COMMIT);
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      /does not match the recorded product commit/,
    );
    expect(() => assertRecordedAfterCommit('0'.repeat(40))).toThrow(
      new RegExp(AFTER_COMMIT),
    );
    for (const invalid of [
      AFTER_COMMIT.slice(0, 8),
      AFTER_COMMIT.slice(0, 39),
      `${AFTER_COMMIT}0`,
      AFTER_COMMIT.toUpperCase(),
      'z'.repeat(40),
      '',
    ]) {
      expect(
        () => assertRecordedAfterCommit(invalid),
        `非法 After 提交 ${JSON.stringify(invalid)}`,
      ).toThrow(/40-character lowercase sha/);
    }
    expect(() => assertRecordedAfterCommit(null)).toThrow(/Pass --after-commit/);
    expect(() => assertRecordedAfterCommit(undefined)).toThrow(
      /Pass --after-commit/,
    );
  });

  it('prints the actual manifest and exits non-zero on drift', () => {
    withFixture((root, expected) => {
      const files = Object.fromEntries(
        Object.keys(expected.files)
          .sort()
          .map((file) => [file, expected.files[file]]),
      );
      for (const [lane, commit, digest, label] of [
        ['before-route', ROUTE_BEFORE_COMMIT, ROUTE_BEFORE_TREE_SHA256, 'Before-route'],
        ['before-focus', FOCUS_BEFORE_COMMIT, FOCUS_BEFORE_TREE_SHA256, 'Before-focus'],
        ['after', AFTER_COMMIT, AFTER_TREE_SHA256, 'After'],
      ] as const) {
        const result = runProvenanceCli(
          [root, '--lane', lane, '--manifest'],
          tmpdir(),
        );
        expect(result.status, `${label} 漂移时自检入口必须非零退出`).toBe(1);
        // `--manifest` 必须按提交清单的格式逐字节输出（2 空格缩进、排序后的
        // 文件路径键、末尾换行），并去掉 `root` 字段；否则展开归档无法逐字节
        // 复核提交清单。
        const payload = {
          commit,
          productTreeSha256: expected.sha256,
          fileCount: Object.keys(files).length,
          files,
        };
        expect(result.stdout, `${label} --manifest 逐字节输出`).toBe(
          `${JSON.stringify(payload, null, 2)}\n`,
        );
        expect(
          JSON.parse(result.stdout),
          `${label} --manifest 输出不得带 root 键`,
        ).not.toHaveProperty('root');
        // 不带 `--manifest` 时仍输出 root，供人工核对具体归档路径。
        const defaultRun = runProvenanceCli([root, '--lane', lane], tmpdir());
        expect(
          defaultRun.status,
          `${label} 默认输出漂移也必须非零退出`,
        ).toBe(1);
        expect(
          JSON.parse(defaultRun.stdout),
          `${label} 默认输出必须带 root 字段`,
        ).toEqual({ root, ...payload });
        expect(result.stderr).toContain(
          `does not match the pinned #938 ${label} product tree`,
        );
        expect(result.stderr).toContain(digest);
      }

      const bogus = runProvenanceCli(['--lane', 'nope'], tmpdir());
      expect(bogus.status).toBe(1);
      expect(bogus.stderr).toContain(
        '--lane must be "before-route", "before-focus" or "after"',
      );
    });
  });
});
