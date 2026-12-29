import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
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
  PRODUCT_TREE_ROOTS,
  assertProductTree,
  assertProductTreeSnapshot,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
  diffProductTree,
  digestProductTreeFiles,
} from '../../evidence/plan-905/provenance.mjs';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';

/**
 * Structure and provenance guards for the #905 work-item-0 Before / After
 * evidence: the `#/records` page before and after the import / export entries
 * landed, plus the product-tree digest that keeps the After label honest.
 *
 * The committed PNGs are produced by `evidence/plan-905/capture.mjs` inside the
 * fixed Playwright container. The structure suite does not run the capture; it
 * re-reads the committed bytes and fails when the file list, PNG sizes, sha256
 * values, observed entries, README table or report metadata drift away from the
 * recorded evidence.
 *
 * The `evidence/plan-905/provenance` suite below pins the `git archive 1607a6b7`
 * product tree and exercises the module's CLI self-check on temporary fixtures.
 */

const MISSING_HISTORICAL_BUILD_ROOTS = new Set(
  [
    'scripts/lib/pages-deploy.mjs',
    'scripts/generate-playbook.ts',
    'scripts/playbook',
  ],
);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-905');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PROVENANCE_SCRIPT_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');

/** Product commit before the #903 export and #904 import entries landed. */
const BASELINE_COMMIT = '430469a064c8e35e8da8d4774897531cb3bbeee8';
const BASELINE_SHORT = '430469a0';
/** Product commit the After screenshots serve. */
const AFTER_COMMIT = '1607a6b7359be575ca92d3f74ac52138bd096bbe';
const AFTER_SHORT = '1607a6b7';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-905/capture.mjs';
const AFTER_COMMIT_FLAG = `--after-commit ${AFTER_COMMIT}`;
const REPRO_COMMAND = `${CAPTURE_COMMAND} ${AFTER_COMMIT_FLAG}`;
const AFTER_COMMIT_MARKER = '.plan/plan-905-after-commit';
/** The fixed After product tree the container must build (`git archive 1607a6b7`). */
const AFTER_TREE_ROOT = '.plan/plan-905-after';
const AFTER_ARCHIVE_STEP = `git archive ${AFTER_SHORT} | tar -x -C ${AFTER_TREE_ROOT}`;
/** The stale README claim that the After build used the current checkout. */
const STALE_AFTER_CHECKOUT_CLAIM = 'After 构建会包含这个提交';
/** A command that would write the current HEAD into the After commit marker. */
const HEAD_MARKER_COMMAND =
  /git\s+rev-parse\s+HEAD\s*>\s*\S*plan-905-after-commit/;
const PNG_SIGNATURE = '89504e470d0a1a0a';

/**
 * Explicit timeout for every contract case that spawns the real capture script.
 *
 * Each spawn runs `capture.mjs` only as far as its guard and aborts before any
 * Vite build or browser launch, but on a busy host (1-minute load average above
 * 20) it takes several seconds: the non-pinned After commit case has been
 * observed at 6709ms, overrunning vitest's 5000ms default. Every capture
 * subprocess case below passes this budget explicitly, and the file-level
 * default shares it so the provenance CLI guards get the same headroom; no
 * spawn case relies on vitest's 5000ms default. The budget only relaxes how
 * long the test waits: every assertion still runs, so a genuinely hung spawn
 * still fails instead of being hidden.
 */
const CAPTURE_SPAWN_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: CAPTURE_SPAWN_TEST_TIMEOUT_MS });

const PHASES = ['before', 'after'] as const;
type Phase = (typeof PHASES)[number];

const SHOTS = [
  {
    key: 'beforeDesktop',
    file: 'before-records-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
  },
  {
    key: 'afterDesktop',
    file: 'after-records-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
  },
  {
    key: 'beforeNarrow',
    file: 'before-records-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
  },
  {
    key: 'afterNarrow',
    file: 'after-records-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
  },
] as const satisfies ReadonlyArray<{
  readonly key: string;
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
}>;

const EVIDENCE_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'after-product-tree.json',
  'capture-report.json',
  'capture.mjs',
  'provenance.d.mts',
  'provenance.mjs',
].sort();

interface CaptureBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface CaptureControl {
  readonly tag: string;
  readonly text: string;
  readonly disabled: boolean | null;
  readonly describedBy: string | null;
  readonly box: CaptureBox | null;
}

interface CaptureReportRow {
  readonly file: string;
  readonly phase: Phase;
  readonly url: string;
  readonly viewport: string;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly pageErrors: readonly string[];
  readonly state: {
    readonly title: string;
    readonly h1: string;
    readonly recordsEntryCount: number;
    readonly recordsEntries: ReadonlyArray<{
      readonly tag: string;
      readonly href: string | null;
      readonly gameId: string | null;
      readonly text: string;
    }>;
    readonly exportButtonCount: number;
    readonly exportButton: CaptureControl | null;
    readonly importButtonCount: number;
    readonly importButton: CaptureControl | null;
    readonly importInputCount: number;
    readonly importInput: {
      readonly tag: string;
      readonly type: string;
      readonly accept: string;
      readonly hidden: boolean;
      readonly adjacentToButton: boolean;
      readonly box: CaptureBox | null;
    } | null;
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
  readonly assertions: Record<string, string>;
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance?: {
    readonly before: { readonly commit: string };
    readonly after: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree?: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly engine: string;
  readonly browserVersion: string;
  readonly imageDigest: string;
  readonly captureCommand: string;
  readonly capturedAt: string;
  readonly page: string;
  readonly previewPort: number;
  readonly beforePort: number;
  readonly phases: readonly string[];
  readonly viewports: ReadonlyArray<{
    readonly label: string;
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  }>;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly seededHistoryKey: string;
  readonly seededHistory: {
    readonly version: number;
    readonly entries: readonly unknown[];
  };
  readonly seededRecords: ReadonlyArray<{
    readonly card: {
      readonly gameId: string;
      readonly gameTitle: string;
      readonly result: string;
      readonly primaryNumber: number;
    };
  }>;
  readonly rows: readonly CaptureReportRow[];
}

interface ReadmeRow {
  readonly file: string;
  readonly phase: Phase;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly exportCount: number;
  readonly importCount: number;
  readonly sha256: string;
}

const README_TABLE_HEADER =
  '| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | 导出存档按钮数 | 导入存档按钮数 | sha256 |';

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Read the PNG IHDR and return the actual image size. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 8).toString('hex'), `PNG ${path} 的签名`).toBe(
    PNG_SIGNATURE,
  );
  expect(bytes.readUInt32BE(8), `PNG ${path} 的 IHDR 长度`).toBe(13);
  expect(bytes.toString('ascii', 12, 16), `PNG ${path} 的 IHDR`).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Parse the evidence README's screenshot table into `file -> row`. */
function parseReadmeRows(text: string): Map<string, ReadmeRow> {
  const rows = new Map<string, ReadmeRow>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    const fileMatch = /^`([^`]+\.png)`$/.exec(cells[1] ?? '');
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[3] ?? '');
    const dprMatch = /^(\d+)$/.exec(cells[4] ?? '');
    const exportMatch = /^(\d+)$/.exec(cells[5] ?? '');
    const importMatch = /^(\d+)$/.exec(cells[6] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[7] ?? '');
    const rawPhase = cells[2];
    const phase: Phase | null =
      rawPhase === 'Before' ? 'before' : rawPhase === 'After' ? 'after' : null;
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      dprMatch?.[1] === undefined ||
      exportMatch?.[1] === undefined ||
      importMatch?.[1] === undefined ||
      shaMatch?.[1] === undefined ||
      phase === null
    ) {
      continue;
    }
    const file = fileMatch[1];
    if (rows.has(file)) {
      throw new Error(`README 截图表格重复登记了 ${file}`);
    }
    rows.set(file, {
      file,
      phase,
      width: Number(sizeMatch[1]),
      height: Number(sizeMatch[2]),
      dpr: Number(dprMatch[1]),
      exportCount: Number(exportMatch[1]),
      importCount: Number(importMatch[1]),
      sha256: shaMatch[1],
    });
  }
  return rows;
}

/** Format one After button box the way the README geometry table does. */
function formatBox(box: CaptureBox): string {
  return (
    `${box.x.toFixed(2)}, ${box.y.toFixed(2)}, ` +
    `${box.width.toFixed(2)}×${box.height.toFixed(2)}`
  );
}

/** Format a control's box, or `undefined` when the control is missing. */
function formatControlBox(
  control: CaptureControl | null | undefined,
): string | undefined {
  return control?.box === null || control?.box === undefined
    ? undefined
    : formatBox(control.box);
}

/** Parse the README's After button-geometry table into `file -> boxes`. */
function parseReadmeGeometry(
  text: string,
): Map<string, { exportBox: string; importBox: string }> {
  const rows = new Map<string, { exportBox: string; importBox: string }>();
  const marker = 'After 两个入口的实测按钮盒';
  const start = text.indexOf(marker);
  for (const line of (start === -1 ? text : text.slice(start)).split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    const fileMatch = /^`([^`]+\.png)`$/.exec(cells[1] ?? '');
    const exportMatch =
      /^(\d+\.\d{2}), (\d+\.\d{2}), (\d+\.\d{2})×(\d+\.\d{2})$/.exec(
        cells[2] ?? '',
      );
    const importMatch =
      /^(\d+\.\d{2}), (\d+\.\d{2}), (\d+\.\d{2})×(\d+\.\d{2})$/.exec(
        cells[3] ?? '',
      );
    if (
      fileMatch?.[1] === undefined ||
      exportMatch === null ||
      importMatch === null
    ) {
      continue;
    }
    if (rows.has(fileMatch[1])) {
      throw new Error(`README 几何表格重复登记了 ${fileMatch[1]}`);
    }
    rows.set(fileMatch[1], {
      exportBox: cells[2] ?? '',
      importBox: cells[3] ?? '',
    });
  }
  return rows;
}
function localLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/.test(target)) {
      continue;
    }
    const clean = target.split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') {
      targets.push(clean);
    }
  }
  return targets;
}

/** Extract the fenced shell block that contains the reproduction command. */
function reproductionBlock(text: string): string {
  for (const match of text.matchAll(/```sh\n([\s\S]*?)```/g)) {
    const block = match[1] ?? '';
    if (block.includes('capture.mjs')) {
      return block;
    }
  }
  return '';
}

let cachedReadme: string | null = null;
let cachedScript: string | null = null;
let cachedReport: CaptureReport | null = null;
let cachedReadmeRows: Map<string, ReadmeRow> | null = null;
let cachedReadmeGeometry: Map<
  string,
  { exportBox: string; importBox: string }
> | null = null;

function readme(): string {
  cachedReadme ??= readText(README_PATH);
  return cachedReadme;
}

function script(): string {
  cachedScript ??= readText(SCRIPT_PATH);
  return cachedScript;
}

function report(): CaptureReport {
  cachedReport ??= JSON.parse(readText(REPORT_PATH)) as CaptureReport;
  return cachedReport;
}

/**
 * Top-level keys `capture.mjs` writes into the report object.
 *
 * The keys sit at four-space indentation directly inside `const report = {`;
 * nested objects indent further. Deriving the list from the script makes a new
 * report field fail the committed-report guard until the report is re-captured,
 * which is exactly the #976 staleness mode.
 */
function scriptReportKeys(): string[] {
  const source = script();
  const start = source.indexOf('  const report = {');
  const end = source.indexOf('\n  };', start);
  if (start === -1 || end === -1) {
    throw new Error('capture.mjs 缺少 const report 对象');
  }
  return [
    ...source.slice(start, end).matchAll(/^ {4}([A-Za-z][A-Za-z0-9]*):/gm),
  ]
    .map((match) => match[1])
    .filter((key): key is string => key !== undefined)
    .sort();
}

function readmeRows(): Map<string, ReadmeRow> {
  cachedReadmeRows ??= parseReadmeRows(readme());
  return cachedReadmeRows;
}

function readmeGeometry(): Map<string, { exportBox: string; importBox: string }> {
  cachedReadmeGeometry ??= parseReadmeGeometry(readme());
  return cachedReadmeGeometry;
}

/**
 * Run the capture script only as far as the guard under test.
 *
 * A failing After commit / drifted product tree aborts before any Vite build or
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
const DRIFT_ADDED_FILE = 'src/app/provenance-extra.ts';
const DRIFT_REMOVED_FILE = 'public/favicon.svg';

/**
 * A complete product tree whose every file is drifted, plus one explicit
 * added file and one removed pinned file.
 *
 * Writing every pinned path keeps the failure in the added / removed /
 * modified diff instead of the earlier "missing" check, so the test can assert
 * all three categories. Dummy bytes are fine: the guard only compares hashes.
 */
function createDriftedAfterRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'plan-905-after-drift-'));
  for (const file of Object.keys(AFTER_PRODUCT_TREE_FILES)) {
    if (file === DRIFT_REMOVED_FILE) {
      continue;
    }
    const absolute = join(root, file);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, `drifted ${file}\n`);
  }
  writeFileSync(join(root, DRIFT_MODIFIED_FILE), 'export const drifted = true;\n');
  writeFileSync(join(root, DRIFT_ADDED_FILE), 'export const extra = true;\n');
  return root;
}

describe('evidence/plan-905', () => {
  it('commits the capture script, README, report and exactly four PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture.mjs 不存在').toBe(true);
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence/plan-905 的文件清单').toEqual(
      EVIDENCE_FILES,
    );
  });

  it('declares a real container capture with the pinned baseline and head', () => {
    expect(readme(), 'README 必须声明真实 Chromium 采集').toContain('真实 Chromium');
    expect(readme(), 'README 必须声明不是 mockup').toContain('不是 mockup');
    expect(readme(), 'README 缺少 headless 说明').toContain('headless');
    expect(readme(), 'README 缺少容器采集说明').toContain('容器');
    expect(readme(), 'README 缺少 baseline commit').toContain(BASELINE_COMMIT);
    expect(readme(), 'README 缺少 head commit').toContain(AFTER_COMMIT);
    expect(readme(), 'README 缺少采集命令').toContain(CAPTURE_COMMAND);
    expect(readme(), 'README 缺少 baseline 展开步骤').toContain(
      'git archive 430469a0',
    );
    expect(readme(), 'README 缺少依赖复用步骤').toContain('npm run deps:worktree');
    for (const marker of [
      BASELINE_COMMIT,
      BASELINE_SHORT,
      'git archive',
      'isPrintCaptureTargetsRequested',
      'networkidle',
      'fonts.ready',
      'reducedMotion',
      'locale',
      'createDesktopContext',
      'renameSync',
      'unlinkSync',
      'assertBefore',
      'assertAfter',
      'save-export',
      'save-import',
    ]) {
      expect(script(), `capture.mjs 缺少 ${marker} 声明`).toContain(marker);
    }
    // Two phase captures, each served from its own build/preview port.
    expect(script(), 'capture.mjs 缺少 before 预览源').toContain('BEFORE_ORIGIN');
    expect(script(), 'capture.mjs 缺少 after 预览源').toContain('AFTER_ORIGIN');
  });

  it('documents a reproducible capture with the pinned After commit', () => {
    const block = reproductionBlock(readme());
    expect(block, 'README 缺少带采集命令的 sh 代码块').not.toBe('');
    expect(block, 'README 复现命令必须显式带上 --after-commit').toContain(
      REPRO_COMMAND,
    );
    const archiveIndex = block.indexOf('git archive 430469a0');
    expect(
      archiveIndex,
      'README 复现块缺少 baseline 展开步骤',
    ).toBeGreaterThanOrEqual(0);
    expect(archiveIndex, 'baseline 展开必须早于采集命令').toBeLessThan(
      block.indexOf(CAPTURE_COMMAND),
    );
    const afterArchiveIndex = block.indexOf(AFTER_ARCHIVE_STEP);
    expect(
      afterArchiveIndex,
      'README 复现块缺少 After 固定目录展开步骤',
    ).toBeGreaterThanOrEqual(0);
    expect(
      afterArchiveIndex,
      'After 固定目录展开必须早于采集命令',
    ).toBeLessThan(block.indexOf(REPRO_COMMAND));
    expect(
      archiveIndex,
      'baseline 展开必须早于 After 固定目录展开',
    ).toBeLessThan(afterArchiveIndex);
    expect(
      block,
      '复现块必须先建出固定的 After 目录',
    ).toContain(`mkdir -p .plan/plan-905-before ${AFTER_TREE_ROOT}`);
    const depsIndex = block.indexOf('npm run deps:worktree');
    expect(
      depsIndex,
      'After 固定目录展开必须早于依赖复用',
    ).toBeGreaterThan(afterArchiveIndex);
    expect(
      depsIndex,
      '依赖复用必须早于采集命令',
    ).toBeLessThan(block.indexOf(REPRO_COMMAND));
    expect(
      readme(),
      'README 不能再说 After 构建会包含当前 checkout 的提交',
    ).not.toContain(STALE_AFTER_CHECKOUT_CLAIM);
    expect(
      readme(),
      'README 必须说明 After 只构建固定目录、不回退到当前 checkout',
    ).toContain('不会回退到当前 checkout');
    expect(block).toContain('npm run deps:worktree');
    expect(
      block,
      '复现块不能把 git HEAD 写进 After 产品提交文件',
    ).not.toMatch(HEAD_MARKER_COMMAND);
    expect(readme(), 'README 必须说明 captureCommand 只是基础入口').toContain(
      'captureCommand',
    );
    expect(readme(), 'README 必须说明复现时要追加 --after-commit').toContain(
      '追加 `--after-commit',
    );
    expect(readme(), 'README 必须说明 marker 的固定提交回退方式').toContain(
      AFTER_COMMIT_MARKER,
    );
    expect(readme(), 'README 必须记录固定的 After 产品树摘要').toContain(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(
      script(),
      'capture.mjs 使用说明必须显式固定 After 产品提交',
    ).toContain(AFTER_COMMIT_FLAG);
    expect(
      script(),
      'capture.mjs 不能把 git HEAD 写进 After 产品提交文件',
    ).not.toMatch(HEAD_MARKER_COMMAND);
    expect(
      script(),
      'capture.mjs 必须经 assertRecordedAfterCommit 校验 After 提交',
    ).toContain('assertRecordedAfterCommit');
  });

  it('records the pinned build, viewport, theme and seed in the report', () => {
    expect(report().baselineCommit, 'Before 基线 commit').toBe(BASELINE_COMMIT);
    expect(report().baselineShort).toBe(BASELINE_SHORT);
    expect(report().afterCommit, 'After 产品 commit').toBe(AFTER_COMMIT);
    expect(report().afterShort).toBe(AFTER_SHORT);
    expect(report().provenance?.before.commit, 'provenance.before.commit').toBe(
      BASELINE_COMMIT,
    );
    expect(report().provenance?.after.commit, 'provenance.after.commit').toBe(
      AFTER_COMMIT,
    );
    expect(report().provenance?.productTreeRoots).toEqual([
      ...PRODUCT_TREE_ROOTS,
    ]);
    expect(
      report().afterBuildTree?.root,
      'capture-report.json 必须记录实际构建的固定 After 树',
    ).toBe(AFTER_TREE_ROOT);
    expect(
      report().provenance?.after.productTreeSha256,
      'After provenance 产品树摘要',
    ).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(
      report().afterBuildTree?.productTreeSha256,
      'After 实际构建树摘要',
    ).toBe(AFTER_PRODUCT_TREE_SHA256);
    const afterTreeFileCount = Object.keys(AFTER_PRODUCT_TREE_FILES).length;
    expect(report().provenance?.after.fileCount).toBe(afterTreeFileCount);
    expect(report().afterBuildTree?.fileCount).toBe(afterTreeFileCount);
    expect(
      Object.keys(report()).sort(),
      'capture-report.json 顶层字段必须与 capture.mjs 同步',
    ).toEqual(scriptReportKeys());
    expect(report().engine, '引擎').toBe('Chromium');
    expect(report().browserVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(
      report().imageDigest,
      'capture-report.json 必须来自固定 Playwright 容器镜像',
    ).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(report().captureCommand).toBe(CAPTURE_COMMAND);
    expect(report().page).toBe('#/records');
    expect(report().previewPort, 'After 预览端口').toBe(4330);
    expect(report().beforePort, 'Before 预览端口').toBe(4331);
    expect(report().theme).toBe('dark');
    expect(report().reducedMotion).toBe('reduce');
    expect(report().locale).toBe('zh-CN');
    expect(report().seededHistoryKey).toBe('playground:v1:report.history');
    expect(report().phases).toEqual([...PHASES]);
    expect(report().viewports).toEqual([
      { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
      { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
    ]);
    expect(report().rows).toHaveLength(SHOTS.length);
    expect(report().seededHistory).toMatchObject({ version: 1 });
    expect(report().seededHistory.entries).toHaveLength(2);
    expect(report().seededRecords).toHaveLength(2);
    expect(report().seededRecords[0]?.card).toMatchObject({
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'won',
      primaryNumber: 42,
    });
    expect(report().seededRecords[1]?.card).toMatchObject({
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'ended',
      primaryNumber: 1280,
    });
    expect(Date.parse(report().capturedAt), '采集时间').not.toBeNaN();
  });

  it('records the asserted Before / After entries, not just file names', () => {
    const byFile = new Map(report().rows.map((row) => [row.file, row]));
    for (const shot of SHOTS) {
      const row = byFile.get(shot.file);
      expect(row, `capture-report.json 缺少 ${shot.file}`).toBeDefined();
      if (row === undefined) {
        continue;
      }
      expect(row.phase, `${shot.file} 的版本`).toBe(shot.phase);
      expect(row.viewport, `${shot.file} 的视口`).toBe(shot.viewport);
      expect(row.viewportPixels).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(row.dpr, `${shot.file} 的 DPR`).toBe(1);
      expect(row.pageErrors, `${shot.file} 不能有 pageerror`).toEqual([]);
      expect(row.state.h1, `${shot.file} 的战绩册标题`).toBe('战绩册');
      expect(row.state.recordsEntryCount, `${shot.file} 的战绩条数`).toBe(2);
      expect(
        row.state.recordsEntries.map((entry) => entry.gameId),
        `${shot.file} 的战绩顺序`,
      ).toEqual(['snake', 'tetris']);
      expect(row.state.scrollWidth, `${shot.file} 的 scrollWidth`).toBe(
        row.state.clientWidth,
      );

      if (shot.phase === 'before') {
        expect(row.state.exportButtonCount, `${shot.file} 不能有导出入口`).toBe(0);
        expect(row.state.importButtonCount, `${shot.file} 不能有导入入口`).toBe(0);
        expect(row.state.exportButton, `${shot.file} 导出按钮`).toBeNull();
        expect(row.state.importButton, `${shot.file} 导入按钮`).toBeNull();
        expect(row.state.importInputCount, `${shot.file} 的导入 input 数`).toBe(0);
        expect(row.state.importInput, `${shot.file} 不能有导入 input`).toBeNull();
        expect(row.assertions.noExportOrImportEntry).toBe('passed');
      } else {
        expect(row.state.exportButtonCount, `${shot.file} 的导出入口`).toBe(1);
        expect(row.state.importButtonCount, `${shot.file} 的导入入口`).toBe(1);
        expect(row.state.importInputCount, `${shot.file} 的导入 input 数`).toBe(1);
        const exportButton = row.state.exportButton;
        const importButton = row.state.importButton;
        expect(exportButton?.tag).toBe('BUTTON');
        expect(exportButton?.text).toBe('导出存档');
        expect(importButton?.tag).toBe('BUTTON');
        expect(importButton?.text).toBe('导入存档');
        for (const [label, button] of [
          ['导出', exportButton],
          ['导入', importButton],
        ] as const) {
          expect(button?.disabled, `${shot.file} 的${label}按钮必须可用`).toBe(false);
          expect(button?.box, `${shot.file} 的${label}按钮盒`).not.toBeNull();
          if (button?.box !== null && button?.box !== undefined) {
            expect(
              button.box.height,
              `${shot.file} 的${label}按钮触控高度`,
            ).toBeGreaterThanOrEqual(44);
            expect(
              button.box.width,
              `${shot.file} 的${label}按钮触控宽度`,
            ).toBeGreaterThanOrEqual(44);
            expect(button.box.x).toBeGreaterThanOrEqual(0);
            expect(button.box.right).toBeLessThanOrEqual(shot.width + 0.5);
            expect(button.box.y).toBeGreaterThanOrEqual(0);
            expect(button.box.bottom).toBeLessThanOrEqual(shot.height);
          }
        }
        expect(row.state.importInput, `${shot.file} 的导入 file input`).toMatchObject({
          tag: 'INPUT',
          type: 'file',
          accept: '.json,application/json',
          hidden: true,
          adjacentToButton: true,
        });
        expect(row.assertions.exactlyOneExportAndOneImport).toBe('passed');
        expect(row.assertions.importFileInputHidden).toBe('passed');
      }
    }
  });

  it('keeps every PNG at its viewport size with the recorded sha256, in report and README', () => {
    expect(readme(), 'README 缺少截图表格表头').toContain(README_TABLE_HEADER);
    expect(readme(), 'README 缺少容器镜像 digest').toContain(
      report().imageDigest,
    );
    expect(readme(), 'README 缺少浏览器版本').toContain(
      report().browserVersion,
    );
    expect(readme(), 'README 缺少采集时间').toContain(report().capturedAt);
    expect(readme(), 'README 缺少 After 预览端口').toContain('4330');
    expect(readme(), 'README 缺少 Before 预览端口').toContain('4331');
    expect(
      report().rows.map((row) => row.file).sort(),
      'capture-report.json 的 PNG 文件清单',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
    expect(
      [...readmeRows().keys()].sort(),
      'README 截图表格的 PNG 文件清单',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());

    for (const shot of SHOTS) {
      const row = report().rows.find((candidate) => candidate.file === shot.file);
      expect(row, `capture-report.json 缺少 ${shot.file}`).toBeDefined();
      expect(row?.png, `${shot.file} 记录的 PNG 尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });

      const path = join(EVIDENCE_DIR, shot.file);
      expect(existsSync(path), `缺少 PNG 文件 ${shot.file}`).toBe(true);
      if (!existsSync(path)) {
        continue;
      }
      const actualSize = pngSize(path);
      const actualSha = sha256(path);
      expect(actualSize, `PNG ${shot.file} 的实际 IHDR 尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(row?.sha256, `${shot.file} 记录的 sha256 与实际 PNG 不一致`).toBe(
        actualSha,
      );

      const readmeRow = readmeRows().get(shot.file);
      expect(readmeRow, `README 截图表格缺少 ${shot.file} 的行`).toBeDefined();
      if (readmeRow !== undefined) {
        expect(readmeRow.phase, `README ${shot.file} 的版本`).toBe(shot.phase);
        expect(
          { width: readmeRow.width, height: readmeRow.height },
          `README ${shot.file} 的 PNG 尺寸`,
        ).toEqual({ width: shot.width, height: shot.height });
        expect(readmeRow.dpr, `README ${shot.file} 的 DPR`).toBe(1);
        expect(
          readmeRow.exportCount,
          `README ${shot.file} 的导出按钮数`,
        ).toBe(row?.state.exportButtonCount);
        expect(
          readmeRow.importCount,
          `README ${shot.file} 的导入按钮数`,
        ).toBe(row?.state.importButtonCount);
        expect(
          readmeRow.sha256,
          `README ${shot.file} 的 sha256 与实际 PNG 不一致`,
        ).toBe(actualSha);
      }
      if (shot.phase === 'after') {
        const geometry = readmeGeometry().get(shot.file);
        expect(geometry, `README 几何表格缺少 ${shot.file}`).toBeDefined();
        expect(
          geometry?.exportBox,
          `README ${shot.file} 的导出按钮盒`,
        ).toBe(formatControlBox(row?.state.exportButton));
        expect(
          geometry?.importBox,
          `README ${shot.file} 的导入按钮盒`,
        ).toBe(formatControlBox(row?.state.importButton));
      }
      expect(readme(), `README 缺少 ${shot.file} 的 Markdown 图片链接`).toContain(
        `](${shot.file})`,
      );
    }
  });

  // 验收日志里的计数是历史快照，不是会随 main 漂移的基线。旧版 README 用
  // 「当前 main / 本分支」对照，PR #1001 之后这些数字既过期又对不上真实 CI
  // 输出；这里把两段验收表都钉在产生它们的分支 / 提交 / run 上，并把当前计数
  // 的唯一来源留给 CI 生成的四份计数文件。
  it('pins the acceptance tables to their historical snapshots', () => {
    const text = readme();
    for (const [stale, label] of [
      ['243 个测试文件', '过期的 #965 文件数'],
      ['4760', '过期的 #976 对照计数'],
      ['当前 main', '会漂移的当前 main 对照'],
    ] as const) {
      expect(text, `README 不能再出现${label}：${stale}`).not.toContain(stale);
    }

    const pr1001Start = text.indexOf('PR #1001 修正复跑');
    const landingStart = text.indexOf('以下是证据在');
    expect(pr1001Start, 'README 缺少 PR #1001 复跑段').toBeGreaterThanOrEqual(0);
    expect(
      landingStart,
      'README 缺少 670c5af7 落地验收段',
    ).toBeGreaterThan(pr1001Start);

    const pr1001 = text.slice(pr1001Start, landingStart);
    for (const marker of [
      '历史快照',
      '#1001',
      'd8c25ae7',
      '48472514253',
      '248 个测试文件',
      '4950 条测试',
      '4947 passed + 3 skipped',
    ]) {
      expect(pr1001, `PR #1001 复跑段缺少 ${marker}`).toContain(marker);
    }

    const landing = text.slice(landingStart);
    for (const marker of ['历史快照', '670c5af7']) {
      expect(landing, `670c5af7 落地验收段缺少 ${marker}`).toContain(marker);
    }
  });

  it('leaves no temporary screenshot behind', () => {
    const leftovers = readdirSync(EVIDENCE_DIR).filter((file) =>
      file.endsWith('.tmp'),
    );
    expect(leftovers, '采集失败时不能留下 .tmp').toEqual([]);
  });

  it('resolves every local link in the evidence README', () => {
    for (const target of localLinks(readme())) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
  });
});

/**
 * Behavioural guards for the capture script's provenance wiring.
 *
 * These run the real `capture.mjs` as a child process, but every case aborts
 * before a Vite build or a browser launch: a non-pinned After commit, a drifted
 * After product tree, a missing After tree, and a missing tree that the host
 * `git archive` expansion step prepares before the guard rejects it. No Docker
 * and no screenshots.
 */
describe('evidence/plan-905/capture provenance', () => {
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
    expect(malformed.stderr).toContain(
      '40-character lowercase sha',
    );
    expect(malformed.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('fails on a drifted After tree before Vite builds and lists every drift', () => {
    const root = createDriftedAfterRoot();
    try {
      const result = runCaptureScript(
        ['--after-commit', AFTER_PRODUCT_COMMIT],
        { AFTER_ROOT: root },
      );
      expect(result.status, '漂移树必须非零退出').toBe(1);
      expect(result.stdout, '漂移树必须在 vite build 前失败').not.toContain(
        'building',
      );
      expect(result.stderr).toContain(
        'does not match the pinned #905 After product tree',
      );
      expect(result.stderr).toContain(`modified: ${DRIFT_MODIFIED_FILE}`);
      expect(result.stderr).toContain(`added: ${DRIFT_ADDED_FILE}`);
      expect(result.stderr).toContain(`removed: ${DRIFT_REMOVED_FILE}`);
      expect(result.stderr).toContain(AFTER_PRODUCT_TREE_SHA256);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('prints the archive preparation command when the After tree is missing', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-905-after-missing-'));
    const emptyPath = join(sandbox, 'empty-path');
    mkdirSync(emptyPath);
    try {
      const result = runCaptureScript(
        ['--after-commit', AFTER_PRODUCT_COMMIT],
        { AFTER_ROOT: join(sandbox, 'missing-after'), PATH: emptyPath },
      );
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

  it('expands a missing After tree from a git archive before guarding it', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-905-after-expand-'));
    try {
      const binDir = join(sandbox, 'bin');
      const archiveDir = join(sandbox, 'archive');
      const archivePath = join(sandbox, 'after.tar');
      const afterRoot = join(sandbox, 'after');
      mkdirSync(binDir);
      mkdirSync(archiveDir);
      // The archive deliberately omits index.html: prepareAfterRoot accepts the
      // expanded tree (package.json is enough), so the product-tree guard must
      // then name the missing index.html. Both archived files must land in
      // afterRoot for this message to prove the `git archive` success branch
      // ran through the real tar extraction.
      writeFileSync(join(archiveDir, 'package.json'), '{"name":"expanded"}\n');
      mkdirSync(join(archiveDir, 'src'));
      writeFileSync(join(archiveDir, 'src', 'keep.txt'), 'expanded once\n');
      const tarred = spawnSync(
        'tar',
        ['-cf', archivePath, '-C', archiveDir, '.'],
        { encoding: 'utf8' },
      );
      expect(
        tarred.status,
        `无法生成 git archive fixture：${tarred.stderr}`,
      ).toBe(0);
      // The host and the CI container may both carry a real git; a same-named
      // script pins the archive bytes this case expands instead of the checkout.
      writeFileSync(
        join(binDir, 'git'),
        `#!/bin/sh\nexec cat '${archivePath}'\n`,
      );
      chmodSync(join(binDir, 'git'), 0o755);

      const result = runCaptureScript(
        ['--after-commit', AFTER_PRODUCT_COMMIT],
        { AFTER_ROOT: afterRoot, PATH: `${binDir}:${process.env.PATH ?? ''}` },
      );
      expect(result.status, '展开成功仍须因产品树不完整失败').toBe(1);
      expect(result.stdout, '展开必须在构建前完成').not.toContain('building');
      expect(
        result.stderr,
        '展开后的树必须交给产品树守卫（缺少 index.html）',
      ).toContain('missing "index.html"');
      expect(
        result.stderr,
        '展开后不能仍报缺少整棵 After 树',
      ).not.toContain('After product tree');
      for (const file of ['package.json', 'src/keep.txt']) {
        expect(
          existsSync(join(afterRoot, file)),
          `缺少的 After 树必须由 git archive 展开：${file}`,
        ).toBe(true);
      }
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('keeps both guards ahead of the builds and records the built tree', () => {
    const source = script();
    const commitGuard = source.indexOf(
      'assertRecordedAfterCommit(AFTER_COMMIT_ARG)',
    );
    const snapshot = source.indexOf('computeProductTreeDigest(afterRoot)');
    const treeGuard = source.indexOf(
      'assertProductTreeSnapshot(afterRoot, afterTree)',
    );
    const beforeBuild = source.indexOf('buildTree(beforeRoot');
    const afterBuild = source.indexOf('buildTree(afterRoot');
    const beforePreview = source.indexOf('startPreview(beforeRoot, BEFORE_PORT)');
    const afterPreview = source.indexOf('startPreview(afterRoot, AFTER_PORT)');

    expect(commitGuard, '缺少 --after-commit 守卫调用').toBeGreaterThanOrEqual(0);
    expect(snapshot, '缺少 After 产品树快照').toBeGreaterThanOrEqual(0);
    expect(treeGuard, '缺少 After 产品树守卫调用').toBeGreaterThanOrEqual(0);
    expect(beforeBuild, '缺少 Before 构建调用').toBeGreaterThanOrEqual(0);
    expect(afterBuild, '缺少 After 构建调用').toBeGreaterThanOrEqual(0);
    expect(beforePreview, '缺少 Before 预览调用').toBeGreaterThanOrEqual(0);
    expect(afterPreview, '缺少 After 预览调用').toBeGreaterThanOrEqual(0);
    expect(commitGuard, 'After 提交必须先于产品树校验').toBeLessThan(treeGuard);
    expect(snapshot, '产品树快照必须先于守卫').toBeLessThan(treeGuard);
    expect(
      source.indexOf('computeProductTreeDigest(afterRoot)', snapshot + 1),
      'After 产品树只能读取一次，报告与守卫共用同一份快照',
    ).toBe(-1);
    expect(treeGuard, '产品树校验必须早于任何构建').toBeLessThan(beforeBuild);
    expect(treeGuard, '产品树校验必须早于 After 构建').toBeLessThan(afterBuild);
    expect(beforePreview, 'Before 预览必须在 Before 构建之后').toBeGreaterThan(
      beforeBuild,
    );
    expect(afterPreview, 'After 预览必须在 After 构建之后').toBeGreaterThan(
      afterBuild,
    );

    // 验收要求 After 预览服务固定产品树；服务当前 checkout 会让宿主旧 dist
    // 被采到而报告仍写 1607a6b7。
    expect(source, 'After 预览必须使用固定产品树与 After 端口').toContain(
      'startPreview(afterRoot, AFTER_PORT)',
    );
    expect(source, 'Before 预览必须使用 Before 产品树与 Before 端口').toContain(
      'startPreview(beforeRoot, BEFORE_PORT)',
    );
    expect(source, 'After 预览不能使用当前 checkout').not.toContain(
      'startPreview(REPO_ROOT',
    );

    // 旧的 git HEAD 标签回退已删除；marker 也必须经同一个固定提交校验。
    expect(source, '不能再用 git HEAD 作为 After 标签').not.toMatch(
      /execFileSync\(\s*'git',\s*\['rev-parse'/,
    );
    expect(source, 'marker 也必须经 assertRecordedAfterCommit 校验').toContain(
      'assertRecordedAfterCommit(marker)',
    );

    // 本地 flagValue 只认空格形式，等号形式会被静默忽略（Issue #997）；脚本
    // 必须改用公共解析器，并且只在参数缺失（null）时才回退到 marker。
    expect(source, '不能定义本地 flagValue').not.toMatch(
      /function\s+flagValue\b/,
    );
    expect(source, '不能再用 ARGS.indexOf 读 flag').not.toContain(
      'ARGS.indexOf',
    );
    expect(source, '必须 import 公共 flag 解析器').toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(source, '必须从 ARGS 解析 --after-commit').toContain(
      'parseCommitFlagValue(ARGS)',
    );

    // 报告必须同时保留产品提交与真正构建的树，二者可区分。
    expect(source).toContain('afterBuildTree: {');
    expect(source).toContain('root: afterRootLabel');
    expect(source).toContain('productTreeSha256: afterTreeSha256');
    expect(source).toContain('fileCount: afterTreeFileCount');
    expect(source).toContain('afterCommit: AFTER_COMMIT');
  });
});

/**
 * Flag-contract guards for the capture script: `--after-commit` is parsed by
 * the shared helper, so the equals form and the space form behave identically
 * and invalid invocations fail before any archive preparation or Vite build.
 * `--print-capture-targets` exits before a build, which keeps the valid-input
 * cases fast and Docker-free; the invalid cases fail even earlier, while the
 * command line is parsed.
 */
describe('evidence/plan-905/capture --after-commit parsing', () => {
  it('accepts the equals and space forms of the pinned After commit identically', () => {
    expect(parseCommitFlagValue(['--after-commit', AFTER_COMMIT])).toBe(
      AFTER_COMMIT,
    );
    expect(parseCommitFlagValue([`--after-commit=${AFTER_COMMIT}`])).toBe(
      AFTER_COMMIT,
    );
    expect(
      assertRecordedAfterCommit(
        parseCommitFlagValue([`--after-commit=${AFTER_COMMIT}`]),
      ),
    ).toBe(AFTER_COMMIT);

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
    expect(equals.stdout, '等号形式与空格形式必须解析一致').toBe(space.stdout);
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('routes an equals-form non-pinned commit through the pinned guard', () => {
    const result = runCaptureScript([`--after-commit=${'f'.repeat(40)}`]);
    expect(result.status, '非固定 After 提交必须非零退出').toBe(1);
    expect(result.stderr).toContain(
      'does not match the recorded product commit',
    );
    expect(result.stderr).toContain(AFTER_COMMIT);
    // 旧 flagValue 会忽略等号形式并落到 "Pass --after-commit" 回退。
    expect(result.stderr).not.toContain('Pass --after-commit');
    expect(result.stdout, '失败必须发生在构建开始前').not.toContain('building');
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('rejects malformed, empty and valueless --after-commit before any build', () => {
    for (const { argv, stderr } of [
      { argv: ['--after-commit=not-a-sha'], stderr: '40-character lowercase sha' },
      { argv: ['--after-commit='], stderr: 'must not be empty' },
      { argv: ['--after-commit'], stderr: 'needs a value' },
    ] as const) {
      const result = runCaptureScript(argv);
      expect(result.status, argv.join(' ')).toBe(1);
      expect(result.stderr, argv.join(' ')).toContain(stderr);
      expect(result.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );
    }
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('still prints the capture-target declaration', () => {
    const result = runCaptureScript(['--print-capture-targets']);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: 'evidence/plan-905/capture.mjs',
      targets: ['desktop'],
      previewPort: 4330,
    });
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);
});

/**
 * Contract guard for `evidence/plan-905/provenance.mjs`: the module pins the
 * `git archive 1607a6b7` product tree so the #905 After screenshots cannot be
 * labelled with one commit while building another tree.
 *
 * The provenance suite never runs a real `git`: the pinned manifest is fixture
 * data, the four drift scenarios (identical / modified / added / removed) run
 * against a temporary product fixture, and the capture archive-expansion case
 * substitutes a same-named script for git.
 */

/** The provenance pin and the After evidence capture use the same product commit. */
const PINNED_COMMIT = AFTER_COMMIT;
const PINNED_FILE_COUNT = 133;
const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** Small product fixture that still covers every `PRODUCT_TREE_ROOTS` entry. */
const FIXTURE_FILES = {
  'index.html': '<!doctype html><title>provenance fixture</title>\n',
  'package.json': '{"name":"provenance-fixture","private":true}\n',
  'package-lock.json': '{"name":"provenance-fixture","lockfileVersion":3}\n',
  'tsconfig.json': '{"compilerOptions":{"strict":true}}\n',
  'vite.config.ts': 'export default {};\n',
  'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
  'src/app/main.ts': 'export const answer = 42;\n',
  'scripts/lib/pages-deploy.mjs': 'export const fixture = "pages-deploy";\n',
  'scripts/generate-pwa.mjs': 'export const fixture = "generate-pwa";\n',
  'scripts/lib/pwa-build.mjs': 'export const fixture = "pwa-build";\n',
  'scripts/pwa/sw-template.js': 'export const fixture = "sw-template";\n',
  'scripts/generate-playbook.ts': 'export const fixture = "generate-playbook";\n',
  'scripts/playbook/render.ts': 'export const fixture = "playbook-render";\n',
} as const;

interface ExpectedTree {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

function sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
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
  const root = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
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
): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(
    process.execPath,
    [PROVENANCE_SCRIPT_PATH, ...args],
    { cwd, encoding: 'utf8', timeout: 30_000 },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('evidence/plan-905/provenance', () => {
  it(`pins the git archive ${AFTER_SHORT} manifest and its aggregate digest`, () => {
    expect(AFTER_PRODUCT_COMMIT, 'After 产品提交').toBe(PINNED_COMMIT);
    expect(AFTER_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(AFTER_PRODUCT_TREE.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE.files).toBe(AFTER_PRODUCT_TREE_FILES);
    expect(Object.isFrozen(AFTER_PRODUCT_TREE_FILES)).toBe(true);

    // 清单自身的聚合值必须等于固定的 AFTER_PRODUCT_TREE_SHA256。
    expect(
      digestProductTreeFiles(AFTER_PRODUCT_TREE_FILES),
      '固定清单的聚合 sha256',
    ).toBe(AFTER_PRODUCT_TREE_SHA256);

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

    const files = Object.keys(AFTER_PRODUCT_TREE_FILES).sort();
    expect(files, '固定清单的文件数').toHaveLength(PINNED_FILE_COUNT);
    expect(files.filter((file) => EXCLUDED_FILE.test(file))).toEqual([]);
    for (const root of PRODUCT_TREE_ROOTS) {
      const present = files.some(
        (file) => file === root || file.startsWith(`${root}/`),
      );
      if (MISSING_HISTORICAL_BUILD_ROOTS.has(root)) {
        expect(present, `历史归档不应包含 ${root}`).toBe(false);
        continue;
      }
      expect(present, `固定清单缺少构建输入 ${root}`).toBe(true);
    }
    for (const [file, fileSha256] of Object.entries(AFTER_PRODUCT_TREE_FILES)) {
      expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
      expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('rejects non-hex per-file sha256 values', () => {
    // 非法 / 非十六进制的逐文件 sha 不能被 Buffer.from 静默截断。
    expect(() =>
      digestProductTreeFiles({ 'src/app/main.ts': 'not-a-sha' }),
    ).toThrow(/invalid sha256/);
  });

  it('commits the same pinned manifest as after-product-tree.json', () => {
    const manifest = JSON.parse(
      readFileSync(AFTER_PRODUCT_TREE_MANIFEST_PATH, 'utf8'),
    ) as {
      commit: string;
      productTreeSha256: string;
      fileCount: number;
      files: Record<string, string>;
    };
    expect(manifest.commit, '清单对应的产品提交').toBe(PINNED_COMMIT);
    expect(manifest.productTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(manifest.fileCount).toBe(PINNED_FILE_COUNT);
    expect(manifest.files, '清单逐文件 sha256').toEqual(
      AFTER_PRODUCT_TREE_FILES,
    );
    expect(digestProductTreeFiles(manifest.files)).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    const files = Object.keys(manifest.files);
    expect(files, '清单路径必须排序且唯一').toEqual([...files].sort());
    expect(new Set(files).size, '清单不能有重复路径').toBe(files.length);
    for (const [file, fileSha256] of Object.entries(manifest.files)) {
      expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
      expect(file.includes('\\'), `${file} 必须是 POSIX 路径`).toBe(false);
      expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(
      AFTER_PRODUCT_TREE_MANIFEST_PATH.endsWith('after-product-tree.json'),
      '清单路径',
    ).toBe(true);

    // 自检入口在匹配树上会按这个形状输出；确认它能逐字节复现提交的清单。
    const sortedFiles = Object.fromEntries(
      Object.keys(AFTER_PRODUCT_TREE_FILES)
        .sort()
        .map((file) => [file, AFTER_PRODUCT_TREE_FILES[file]]),
    );
    const cliManifest = `${JSON.stringify(
      {
        commit: AFTER_PRODUCT_COMMIT,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: PINNED_FILE_COUNT,
        files: sortedFiles,
      },
      null,
      2,
    )}\n`;
    expect(cliManifest, 'CLI --manifest 输出必须逐字节复现清单').toBe(
      readFileSync(AFTER_PRODUCT_TREE_MANIFEST_PATH, 'utf8'),
    );
  });

  it('recomputes an identical fixture digest, ignores test-only inputs, and counts root .env* as drift', () => {
    withFixture((root, expected) => {
      const actual = computeProductTreeDigest(root);
      expect(actual.files, 'fixture 的逐文件清单').toEqual(expected.files);
      expect(actual.sha256, 'fixture 的聚合 sha256').toBe(expected.sha256);
      expect(actual.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(diffProductTree(expected.files, actual.files)).toEqual({
        added: [],
        removed: [],
        modified: [],
      });
      expect(assertProductTree(root, expected)).toBe(expected.sha256);
      expect(computeProductTreeDigest(root).sha256).toBe(actual.sha256);

      // Vite 不会打包测试源；编辑器垃圾文件也不进入构建输入。
      writeFileSync(join(root, 'src', 'app', 'main.test.ts'), 'test only');
      writeFileSync(join(root, 'src', 'app', 'main.spec.js'), 'spec only');
      writeFileSync(join(root, 'src', 'app', '.DS_Store'), 'junk');
      expect(computeProductTreeDigest(root).sha256).toBe(expected.sha256);

      // 根目录 `.env*` 是 Vite 构建输入，出现即漂移。
      writeFileSync(join(root, '.env.local'), 'VITE_PROVENANCE_FIXTURE=1\n');
      expect(computeProductTreeDigest(root).sha256).not.toBe(expected.sha256);
      expect(driftMessage(() => assertProductTree(root, expected))).toContain(
        'added: .env.local',
      );
      unlinkSync(join(root, '.env.local'));
      expect(assertProductTree(root, expected)).toBe(expected.sha256);
    });
  });

  it('pins the default AFTER_PRODUCT_TREE when no expected manifest is passed', () => {
    withFixture((root) => {
      // 默认固定清单：fixture 必然与 1607a6b7 不同，因此报错必须来自固定
      // 默认值，而不是调用方传入的清单。
      expect(() => assertProductTree(root), '默认固定清单').toThrow(
        AFTER_PRODUCT_TREE_SHA256,
      );
      expect(() => assertProductTree(root)).toThrow(
        new RegExp(`${PINNED_FILE_COUNT} product files`),
      );
      // 采集脚本直接调用两参数 `assertProductTreeSnapshot(afterRoot, afterTree)`，
      // 同样依赖默认固定清单；单独固定它，避免默认值丢失后只在运行时崩。
      expect(
        driftMessage(() =>
          assertProductTreeSnapshot(root, computeProductTreeDigest(root)),
        ),
        '快照守卫的默认固定清单',
      ).toContain(AFTER_PRODUCT_TREE_SHA256);
    });
  });

  it('validates a pre-computed snapshot without reading the tree again', () => {
    withFixture((root, expected) => {
      const snapshot = computeProductTreeDigest(root);
      // 报告与守卫共用一次快照：校验时不能再读树，否则两次读取之间的变化
      // 仍会让 fileCount 与 sha256 描述不同的树。删除整棵树即可证明这一点。
      rmSync(root, { recursive: true, force: true });
      expect(assertProductTreeSnapshot(root, snapshot, expected)).toBe(
        expected.sha256,
      );
      expect(() =>
        assertProductTreeSnapshot(
          root,
          { ...snapshot, sha256: '0'.repeat(64) },
          expected,
        ),
      ).toThrow(/snapshot is inconsistent: recorded sha256/);
    });
  });

  it('lists modified, added and removed files when the tree drifts', () => {
    withFixture((root, expected) => {
      // 修改：已有产品文件内容变化。
      writeFileSync(join(root, 'src', 'app', 'main.ts'), 'export const answer = 43;\n');
      const modifiedMessage = driftMessage(() =>
        assertProductTree(root, expected),
      );
      expect(modifiedMessage).toContain('modified: src/app/main.ts');
      expect(modifiedMessage).not.toContain('added:');
      expect(modifiedMessage).not.toContain('removed:');
      expect(
        diffProductTree(expected.files, computeProductTreeDigest(root).files),
      ).toEqual({ added: [], removed: [], modified: ['src/app/main.ts'] });
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        FIXTURE_FILES['src/app/main.ts'],
      );
      expect(assertProductTree(root, expected)).toBe(expected.sha256);

      // 新增：多出一个产品文件。
      writeFileSync(join(root, 'src', 'app', 'extra.ts'), 'export const extra = 1;\n');
      const addedMessage = driftMessage(() => assertProductTree(root, expected));
      expect(addedMessage).toContain('added: src/app/extra.ts');
      expect(addedMessage).not.toContain('modified:');
      expect(addedMessage).not.toContain('removed:');
      expect(
        diffProductTree(expected.files, computeProductTreeDigest(root).files),
      ).toEqual({ added: ['src/app/extra.ts'], removed: [], modified: [] });
      unlinkSync(join(root, 'src', 'app', 'extra.ts'));
      expect(assertProductTree(root, expected)).toBe(expected.sha256);

      // 删除：缺少固定的产品文件。
      unlinkSync(join(root, 'public', 'icon.svg'));
      const removedMessage = driftMessage(() =>
        assertProductTree(root, expected),
      );
      expect(removedMessage).toContain('removed: public/icon.svg');
      expect(removedMessage).not.toContain('added:');
      expect(removedMessage).not.toContain('modified:');
      expect(
        diffProductTree(expected.files, computeProductTreeDigest(root).files),
      ).toEqual({ added: [], removed: ['public/icon.svg'], modified: [] });
      writeFixture(root, { 'public/icon.svg': FIXTURE_FILES['public/icon.svg'] });
      expect(assertProductTree(root, expected)).toBe(expected.sha256);
    });
  });

  it('categorises and sorts manifest drift for diffProductTree', () => {
    // Key insertion order is deliberately unsorted in both manifests so a
    // missing `.sort()` in `diffProductTree` makes every list observable.
    const expected = {
      'c.ts': sha256Text('c'),
      'z.ts': sha256Text('z'),
      'y.ts': sha256Text('y'),
      'a.ts': sha256Text('a'),
      'b.ts': sha256Text('b'),
    };
    const actual = {
      'e.ts': sha256Text('e'),
      'd.ts': sha256Text('d'),
      'y.ts': sha256Text('y changed'),
      'b.ts': sha256Text('b changed'),
      'c.ts': sha256Text('c'),
    };
    expect(diffProductTree(expected, actual)).toEqual({
      added: ['d.ts', 'e.ts'],
      removed: ['a.ts', 'z.ts'],
      modified: ['b.ts', 'y.ts'],
    });
  });

  it('rejects unexpected or malformed explicit After commits', () => {
    expect(assertRecordedAfterCommit(AFTER_PRODUCT_COMMIT)).toBe(
      AFTER_PRODUCT_COMMIT,
    );
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      /does not match the recorded product commit/,
    );
    expect(() => assertRecordedAfterCommit('0'.repeat(40))).toThrow(
      new RegExp(AFTER_PRODUCT_COMMIT),
    );
    for (const invalid of [
      AFTER_PRODUCT_COMMIT.slice(0, 8),
      AFTER_PRODUCT_COMMIT.slice(0, 39),
      `${AFTER_PRODUCT_COMMIT}0`,
      AFTER_PRODUCT_COMMIT.toUpperCase(),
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

  it('reports an expected manifest whose digest contradicts its file map', () => {
    withFixture((root, expected) => {
      const inconsistent = { sha256: '0'.repeat(64), files: expected.files };
      expect(() => assertProductTree(root, inconsistent)).toThrow(
        /expected manifest digest is inconsistent with its file map/,
      );
    });
  });

  it('rejects incomplete or symlinked product trees before hashing', () => {
    const incomplete = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
    try {
      writeFixture(incomplete, FIXTURE_FILES);
      rmSync(join(incomplete, 'src'), { recursive: true });
      expect(() => computeProductTreeDigest(incomplete)).toThrow(/missing "src"/);
    } finally {
      rmSync(incomplete, { recursive: true, force: true });
    }

    const linked = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
    try {
      writeFixture(linked, FIXTURE_FILES);
      symlinkSync('main.ts', join(linked, 'src', 'app', 'main-link.ts'));
      expect(() => computeProductTreeDigest(linked)).toThrow(/contains a symlink/);
    } finally {
      rmSync(linked, { recursive: true, force: true });
    }

    const envLinked = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
    try {
      writeFixture(envLinked, FIXTURE_FILES);
      writeFileSync(
        join(envLinked, 'env-target.txt'),
        'VITE_PROVENANCE_FIXTURE=1\n',
      );
      symlinkSync('env-target.txt', join(envLinked, '.env.local'));
      // 符号链接的根级 `.env*` 仍会被 Vite 读取，必须显式拒绝而不是静默跳过。
      expect(() => computeProductTreeDigest(envLinked)).toThrow(
        /contains a symlink at "\.env\.local"/,
      );
    } finally {
      rmSync(envLinked, { recursive: true, force: true });
    }
  });

  it('prints the computed manifest with --manifest and exits non-zero on drift', () => {
    withFixture((root, expected) => {
      const files = Object.fromEntries(
        Object.keys(expected.files)
          .sort()
          .map((file) => [file, expected.files[file]]),
      );
      const payload = {
        commit: PINNED_COMMIT,
        productTreeSha256: expected.sha256,
        fileCount: Object.keys(files).length,
        files,
      };
      // 位置参数指定 root；cwd 刻意不指向 fixture。
      const result = runProvenanceCli([root, '--manifest'], tmpdir());
      expect(result.status, '漂移时自检入口必须非零退出').toBe(1);
      // `--manifest` 去掉 root 字段，并按 after-product-tree.json 的格式输出。
      expect(result.stdout).toBe(`${JSON.stringify(payload, null, 2)}\n`);
      expect(result.stderr).toContain(
        'does not match the pinned #905 After product tree',
      );
      expect(result.stderr).toContain(AFTER_PRODUCT_TREE_SHA256);
    });
  });

  it('defaults the CLI root to the working directory and prints it', () => {
    withFixture((root, expected) => {
      const result = runProvenanceCli([], root);
      expect(result.status).toBe(1);
      expect(result.stdout).not.toBe('');
      const payload = JSON.parse(result.stdout) as {
        root: string;
        productTreeSha256: string;
        fileCount: number;
        files: Record<string, string>;
      };
      expect(payload.root).toBe(resolve(root));
      expect(payload.productTreeSha256).toBe(expected.sha256);
      expect(payload.fileCount).toBe(Object.keys(expected.files).length);
      expect(payload.files).toEqual(expected.files);
    });
  });
});
