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
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_TREE,
  BEFORE_PRODUCT_TREE_FILES,
  BEFORE_PRODUCT_TREE_MANIFEST_PATH,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertAfterProductTree,
  assertBeforeProductTree,
  assertProductTrees,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
  diffProductTree,
  digestProductTreeFiles,
} from '../../evidence/plan-1102/provenance.mjs';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseDocDimensions } from '../../scripts/lib/screenshot-doc-dims.mjs';

/**
 * Structure and provenance guards for the #1102 Before / After evidence: the
 * `#/ghosts` ghost wall before and after the page / route landed, plus the two
 * fixed product-tree archives that keep the lanes honest.
 *
 * The committed PNGs are produced by `evidence/plan-1102/capture.mjs` inside
 * the fixed Playwright container. This suite does not run the capture; it
 * re-reads the committed bytes and fails when the file list, PNG sizes, sha256
 * values, README table, report metadata or docs index drift away from the
 * recorded evidence.
 *
 * The capture-provenance cases run the real capture script as a child process,
 * but every case aborts before a Vite build or a browser launch: a missing /
 * non-pinned After commit, drifted Before / After archives, and a missing After
 * archive. No Docker and no screenshots.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-1102');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PROVENANCE_SCRIPT_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const PROVENANCE_TYPES_PATH = join(EVIDENCE_DIR, 'provenance.d.mts');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_README_PATH = join(DOCS_DIR, 'README.md');
const DOCS_HEADING = '## #/ghosts 幽灵墙 Before/After 来源（Issue #1102）';

/** Product commit before #1112; the router does not know `#/ghosts`. */
const BEFORE_COMMIT = '55ade0831744afcdbf97c94ab7ff87fb48eca8e9';
const BEFORE_SHORT = '55ade083';
/** Product commit the After screenshots serve (page + route + e2e). */
const AFTER_COMMIT = 'c6d7f7b866e21728b248e671409e81269d4b9079';
const AFTER_SHORT = 'c6d7f7b8';
const BEFORE_FILE_COUNT = 147;
const AFTER_FILE_COUNT = 149;
const AFTER_COMMIT_FLAG = `--after-commit ${AFTER_COMMIT}`;
const CAPTURE_COMMAND =
  `npm run screenshots:container -- evidence/plan-1102/capture.mjs ${AFTER_COMMIT_FLAG}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const BASE_AT = Date.UTC(2026, 11, 10, 12, 0, 0);
const DAY = 86_400_000;

const PROVENANCE_SPAWN_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: PROVENANCE_SPAWN_TEST_TIMEOUT_MS });

const PHASES = ['before', 'after'] as const;
const SCENARIOS = ['list', 'empty'] as const;
type Phase = (typeof PHASES)[number];
type Scenario = (typeof SCENARIOS)[number];

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly viewport: '1440x1000' | '320x640';
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly rowCount: number;
  readonly emptyCount: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-ghosts-list-1440x1000.png',
    phase: 'before',
    scenario: 'list',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    rowCount: 0,
    emptyCount: 0,
    sha256:
      '8a0c71e3e97671cb703d4d2ad3c2a144ef37a23870069096f5c6a00b43e9cdc8',
  },
  {
    file: 'after-ghosts-list-1440x1000.png',
    phase: 'after',
    scenario: 'list',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    rowCount: 3,
    emptyCount: 0,
    sha256:
      '7595e6d4400da80e465c7b7a07147df215c92e1c37ffd55a8fdba5808a92beb6',
  },
  {
    file: 'before-ghosts-empty-1440x1000.png',
    phase: 'before',
    scenario: 'empty',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    rowCount: 0,
    emptyCount: 0,
    sha256:
      '8a0c71e3e97671cb703d4d2ad3c2a144ef37a23870069096f5c6a00b43e9cdc8',
  },
  {
    file: 'after-ghosts-empty-1440x1000.png',
    phase: 'after',
    scenario: 'empty',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    rowCount: 0,
    emptyCount: 1,
    sha256:
      '30c83b187faf5c8ac0c9480baadfff2097f08e46e3a52e0d3f4510b5b43224f9',
  },
  {
    file: 'before-ghosts-list-320x640.png',
    phase: 'before',
    scenario: 'list',
    viewport: '320x640',
    width: 640,
    height: 1280,
    deviceScaleFactor: 2,
    rowCount: 0,
    emptyCount: 0,
    sha256:
      'd5bc21ec9ea37adff9c0aac6f2c6b4ad6b6dbf0ce019fe65fcbbf1f11adf9dcd',
  },
  {
    file: 'after-ghosts-list-320x640.png',
    phase: 'after',
    scenario: 'list',
    viewport: '320x640',
    width: 640,
    height: 1280,
    deviceScaleFactor: 2,
    rowCount: 3,
    emptyCount: 0,
    sha256:
      '48df2d2dde0490e1498b34dfa1c6c10fd561b5cac3aab635157390c0be8ac173',
  },
  {
    file: 'before-ghosts-empty-320x640.png',
    phase: 'before',
    scenario: 'empty',
    viewport: '320x640',
    width: 640,
    height: 1280,
    deviceScaleFactor: 2,
    rowCount: 0,
    emptyCount: 0,
    sha256:
      'd5bc21ec9ea37adff9c0aac6f2c6b4ad6b6dbf0ce019fe65fcbbf1f11adf9dcd',
  },
  {
    file: 'after-ghosts-empty-320x640.png',
    phase: 'after',
    scenario: 'empty',
    viewport: '320x640',
    width: 640,
    height: 1280,
    deviceScaleFactor: 2,
    rowCount: 0,
    emptyCount: 1,
    sha256:
      '7099870affdbeff957e9dc04aa2faff384ffaab1f0b83666d2dc18dc37f7f6ab',
  },
];

const EVIDENCE_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'after-product-tree.json',
  'before-product-tree.json',
  'capture-report.json',
  'capture.mjs',
  'provenance.d.mts',
  'provenance.mjs',
].sort();

const EXPECTED_ROW_AT = [BASE_AT + 2 * DAY, BASE_AT + DAY, BASE_AT];
const SEEDED_ROW_AT = [BASE_AT + DAY, BASE_AT, BASE_AT + 2 * DAY];
const EXPECTED_ROWS = [
  {
    at: BASE_AT + 2 * DAY,
    time: '2026-12-12 12:00',
    result: '胜利',
    dataResult: 'won',
    duration: '用时 4.76 秒',
    elapsedMs: '4758.333333333333',
  },
  {
    at: BASE_AT + DAY,
    time: '2026-12-11 12:00',
    result: '失败',
    dataResult: 'lost',
    duration: '用时 12.5 秒',
    elapsedMs: '12500',
  },
  {
    at: BASE_AT,
    time: '2026-12-10 12:00',
    result: '胜利',
    dataResult: 'won',
    duration: '用时 9 秒',
    elapsedMs: '9000',
  },
] as const;

const README_TABLE_HEADER =
  '| 文件 | 版本 | 场景 | CSS 视口 / PNG 尺寸 | DPR | 幽灵条数 | sha256 |';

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
  readonly href: string | null;
  readonly box: CaptureBox | null;
}

interface CaptureRow {
  readonly tag: string | null;
  readonly href: string | null;
  readonly at: string | null;
  readonly dataResult: string | null;
  readonly time: string | null;
  readonly result: string | null;
  readonly duration: string | null;
  readonly elapsedMs: string | null;
  readonly replay: CaptureControl | null;
  readonly entryBox: CaptureBox | null;
  readonly box: CaptureBox | null;
}

interface CaptureReportRow {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly url: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly pageErrors: readonly string[];
  readonly state: {
    readonly scenario: Scenario;
    readonly title: string;
    readonly h1: string | null;
    readonly h1Count: number;
    readonly bodyText: string;
    readonly ghostsPageCount: number;
    readonly ghostsListCount: number;
    readonly ghostsEmptyCount: number;
    readonly ghostsClearCount: number;
    readonly rowCount: number;
    readonly rows: readonly CaptureRow[];
    readonly empty: {
      readonly title: string | null;
      readonly text: string | null;
      readonly start: CaptureControl | null;
      readonly home: CaptureControl | null;
    } | null;
    readonly clear: CaptureControl | null;
    readonly storedLedger: string | null;
    readonly prefersReducedMotion: boolean;
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly engine: string;
  readonly browserVersion: string;
  readonly imageDigest: string;
  readonly captureCommand: string;
  readonly capturedAt: string;
  readonly previewPort: number;
  readonly beforePort: number;
  readonly page: string;
  readonly phases: readonly string[];
  readonly scenarios: readonly string[];
  readonly context: {
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezoneId: string;
    readonly fixedClock: string;
    readonly desktop: {
      readonly viewport: string;
      readonly deviceScaleFactor: number;
    };
    readonly mobile: {
      readonly viewport: string;
      readonly deviceScaleFactor: number;
      readonly isMobile: boolean;
      readonly hasTouch: boolean;
    };
  };
  readonly viewports: ReadonlyArray<{
    readonly label: string;
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  }>;
  readonly seededLedgerKey: string;
  readonly seededLedgerVersion: number;
  readonly seededEntries: ReadonlyArray<{
    readonly game: string;
    readonly at: number;
    readonly run: { readonly result: { readonly status: string } };
  }>;
  readonly expectedSortedAt: readonly number[];
  readonly rows: readonly CaptureReportRow[];
}

interface ReadmeRow {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly rowCount: number;
  readonly sha256: string;
}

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
    if (cells[1] === '文件') {
      continue;
    }
    const fileMatch = /^`([^`]+\.png)`$/.exec(cells[1] ?? '');
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[4] ?? '');
    const dprMatch = /^(\d+)$/.exec(cells[5] ?? '');
    const rowMatch = /^(\d+)$/.exec(cells[6] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[7] ?? '');
    const rawPhase = cells[2];
    const rawScenario = cells[3];
    const phase: Phase | null =
      rawPhase === 'Before' ? 'before' : rawPhase === 'After' ? 'after' : null;
    const scenario: Scenario | null =
      rawScenario === 'list' ? 'list' : rawScenario === 'empty' ? 'empty' : null;
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      dprMatch?.[1] === undefined ||
      rowMatch?.[1] === undefined ||
      shaMatch?.[1] === undefined ||
      phase === null ||
      scenario === null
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
      scenario,
      cssWidth: Number(sizeMatch[1]),
      cssHeight: Number(sizeMatch[2]),
      width: Number(sizeMatch[3]),
      height: Number(sizeMatch[4]),
      dpr: Number(dprMatch[1]),
      rowCount: Number(rowMatch[1]),
      sha256: shaMatch[1],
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

/** The text of one level-2 docs section, up to the next level-2 heading. */
function docsSection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/screenshots/README.md 缺少章节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** Extract the fenced shell block that contains the capture command. */
function reproductionBlock(text: string): string {
  for (const match of text.matchAll(/```sh\n([\s\S]*?)```/g)) {
    const block = match[1] ?? '';
    if (block.includes('evidence/plan-1102/capture.mjs')) {
      return block;
    }
  }
  return '';
}

let cachedReadme: string | null = null;
let cachedScript: string | null = null;
let cachedReport: CaptureReport | null = null;
let cachedReadmeRows: Map<string, ReadmeRow> | null = null;
let cachedDocsReadme: string | null = null;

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

function readmeRows(): Map<string, ReadmeRow> {
  cachedReadmeRows ??= parseReadmeRows(readme());
  return cachedReadmeRows;
}

function docsReadme(): string {
  cachedDocsReadme ??= readText(DOCS_README_PATH);
  return cachedDocsReadme;
}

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

const DRIFT_MODIFIED_FILE = 'src/app/ghosts-page.ts';
const DRIFT_REMOVED_FILE = 'public/favicon.svg';
const DRIFT_ADDED_BEFORE_FILE = 'src/app/plan-1102-before-extra.ts';
const DRIFT_ADDED_AFTER_FILE = 'src/app/plan-1102-after-extra.ts';

describe('evidence/plan-1102', () => {
  it('commits the capture script, provenance, README, report and exactly eight PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture 脚本不存在').toBe(true);
    expect(existsSync(PROVENANCE_SCRIPT_PATH), 'provenance.mjs 不存在').toBe(true);
    expect(existsSync(PROVENANCE_TYPES_PATH), 'provenance.d.mts 不存在').toBe(
      true,
    );
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    for (const manifest of [
      BEFORE_PRODUCT_TREE_MANIFEST_PATH,
      AFTER_PRODUCT_TREE_MANIFEST_PATH,
    ]) {
      expect(existsSync(manifest), `产品树清单不存在：${manifest}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence/plan-1102 的文件清单').toEqual(
      EVIDENCE_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      '采集失败时不能留下 .tmp',
    ).toEqual([]);
  });

  it('declares a real container capture with the pinned Before / After commits', () => {
    expect(readme(), 'README 必须声明真实 Chromium 采集').toContain('真实 Chromium');
    expect(readme(), 'README 必须声明不是 mockup').toContain('不是 mockup');
    expect(readme(), 'README 缺少 headless 说明').toContain('headless');
    expect(readme(), 'README 缺少容器采集说明').toContain('容器');
    expect(readme(), 'README 缺少 Before commit').toContain(BEFORE_COMMIT);
    expect(readme(), 'README 缺少 After commit').toContain(AFTER_COMMIT);
    expect(readme(), 'README 缺少采集命令').toContain(CAPTURE_COMMAND);
    expect(readme(), 'README 缺少 Before 归档展开步骤').toContain(
      `git archive ${BEFORE_SHORT}`,
    );
    expect(readme(), 'README 缺少 After 归档展开步骤').toContain(
      `git archive ${AFTER_SHORT}`,
    );
    expect(readme(), 'README 缺少依赖复用步骤').toContain('npm run deps:worktree');
    expect(readme(), 'README 缺少固定时钟').toContain('2026-12-12T12:00:00Z');
    for (const marker of [
      'printCaptureTargets',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'CAPTURE_TARGET_IDS.MOBILE',
      'networkidle',
      'fonts.ready',
      'reducedMotion',
      'locale',
      'zh-CN',
      'timezoneId',
      'setFixedTime',
      'createDesktopContext',
      'createMobileContext',
      'settle',
      'renameSync',
      'unlinkSync',
      'assertBefore',
      'assertAfterList',
      'assertAfterEmpty',
      'seedLedger',
      'playground:v1:ghost.history',
    ]) {
      expect(script(), `采集脚本缺少 ${marker} 声明`).toContain(marker);
    }
    expect(script(), '采集脚本缺少 Before 预览源').toContain('BEFORE_ORIGIN');
    expect(script(), '采集脚本缺少 After 预览源').toContain('AFTER_ORIGIN');
  });

  it('documents a reproducible capture from both fixed archive trees', () => {
    const block = reproductionBlock(readme());
    expect(block, 'README 缺少带采集命令的 sh 代码块').not.toBe('');
    expect(block, 'README 复现块缺少 Before 归档').toContain(
      `git archive ${BEFORE_SHORT}`,
    );
    expect(block, 'README 复现块缺少 After 归档').toContain(
      `git archive ${AFTER_SHORT}`,
    );
    expect(block, 'README 复现块缺少依赖复用').toContain('npm run deps:worktree');
    expect(block, 'README 复现块缺少 After commit 参数').toContain(
      AFTER_COMMIT_FLAG,
    );
    const beforeArchive = block.indexOf(`git archive ${BEFORE_SHORT}`);
    const afterArchive = block.indexOf(`git archive ${AFTER_SHORT}`);
    const capture = block.indexOf(CAPTURE_COMMAND);
    expect(beforeArchive, 'Before 归档必须早于采集命令').toBeGreaterThanOrEqual(0);
    expect(afterArchive, 'After 归档必须早于采集命令').toBeGreaterThanOrEqual(0);
    expect(beforeArchive).toBeLessThan(capture);
    expect(afterArchive).toBeLessThan(capture);
    expect(block, '复现块不能使用 git HEAD 冒充 After').not.toContain(
      'git rev-parse HEAD',
    );
    for (const marker of [
      'provenance',
      'afterBuildTree',
      'after-product-tree.json',
      'before-product-tree.json',
      '--lane before',
      '--lane after',
      'assertProductTrees',
      'added',
      'removed',
      'modified',
      '不是冻结',
    ]) {
      expect(readme(), `README 缺少 provenance 说明：${marker}`).toContain(marker);
    }
  });

  it('records provenance and the actual After build tree in the report', () => {
    expect(report().baselineCommit, 'Before 产品 commit').toBe(BEFORE_COMMIT);
    expect(report().baselineShort).toBe(BEFORE_SHORT);
    expect(report().afterCommit, 'After 产品 commit').toBe(AFTER_COMMIT);
    expect(report().afterShort).toBe(AFTER_SHORT);
    expect(report().provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report().provenance.after).toEqual({
      commit: AFTER_COMMIT,
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report().provenance.productTreeRoots).toEqual([...PRODUCT_TREE_ROOTS]);
    expect(report().afterBuildTree.root).toBe('.plan/plan-1102-after');
    expect(report().afterBuildTree.productTreeSha256).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(report().afterBuildTree.fileCount).toBe(AFTER_FILE_COUNT);
    expect(report().engine, '引擎').toBe('Chromium');
    expect(report().browserVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(
      report().imageDigest,
      'capture-report.json 必须来自固定 Playwright 容器镜像',
    ).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(report().captureCommand).toBe(CAPTURE_COMMAND);
    expect(report().page).toBe('#/ghosts');
    expect(report().previewPort, 'After 预览端口').toBe(4212);
    expect(report().beforePort, 'Before 预览端口').toBe(4213);
    expect(report().phases).toEqual([...PHASES]);
    expect(report().scenarios).toEqual([...SCENARIOS]);
    expect(report().context).toEqual({
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezoneId: 'UTC',
      fixedClock: '2026-12-12T12:00:00Z',
      desktop: { viewport: '1440x1000', deviceScaleFactor: 1 },
      mobile: {
        viewport: '320x640',
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    });
    expect(report().viewports).toEqual([
      { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
      { label: '320x640', width: 320, height: 640, deviceScaleFactor: 2 },
    ]);
    expect(report().seededLedgerKey).toBe('playground:v1:ghost.history');
    expect(report().seededLedgerVersion).toBe(1);
    expect(report().rows, 'capture-report.json 的行数').toHaveLength(SHOTS.length);
    expect(report().seededEntries.map((entry) => entry.at)).toEqual(SEEDED_ROW_AT);
    expect(report().seededEntries.map((entry) => entry.run.result.status)).toEqual([
      'lost',
      'won',
      'won',
    ]);
    expect(report().expectedSortedAt).toEqual(EXPECTED_ROW_AT);
    expect(Date.parse(report().capturedAt), '采集时间').not.toBeNaN();
  });

  it('records the asserted Before / After ghost-wall state, not just file names', () => {
    const byFile = new Map(report().rows.map((row) => [row.file, row]));
    for (const shot of SHOTS) {
      const row = byFile.get(shot.file);
      expect(row, `capture-report.json 缺少 ${shot.file}`).toBeDefined();
      if (row === undefined) {
        continue;
      }
      expect(row.phase, `${shot.file} 的版本`).toBe(shot.phase);
      expect(row.scenario, `${shot.file} 的场景`).toBe(shot.scenario);
      expect(row.viewport, `${shot.file} 的视口`).toBe(shot.viewport);
      expect(row.deviceScaleFactor, `${shot.file} 的 DPR`).toBe(
        shot.deviceScaleFactor,
      );
      expect(row.png, `${shot.file} 的 PNG 尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(row.pageErrors, `${shot.file} 不能有 pageerror`).toEqual([]);
      expect(row.state.prefersReducedMotion, `${shot.file} 的 reducedMotion`).toBe(
        true,
      );
      expect(row.state.scrollWidth, `${shot.file} 的 scrollWidth`).toBe(
        row.state.clientWidth,
      );
      expect(row.state.h1Count, `${shot.file} 的 h1 数量`).toBe(1);
      expect(row.state.rowCount, `${shot.file} 的幽灵条数`).toBe(shot.rowCount);
      expect(
        row.state.ghostsEmptyCount,
        `${shot.file} 的空态数量`,
      ).toBe(shot.emptyCount);

      if (shot.phase === 'before') {
        expect(row.state.h1, `${shot.file} 的 Before 标题`).toBe(
          '没有找到这个页面',
        );
        expect(row.state.title, `${shot.file} 的 Before document.title`).toBe(
          '没有找到这个页面 · Playground Arcade',
        );
        expect(row.state.bodyText, `${shot.file} 的未知路由说明`).toContain(
          '路由 #ghosts 不存在',
        );
        expect(row.state.ghostsPageCount, `${shot.file} 不能有幽灵墙`).toBe(0);
        expect(row.state.ghostsListCount).toBe(0);
        continue;
      }

      expect(row.state.h1, `${shot.file} 的 After 标题`).toBe('幽灵墙');
      expect(row.state.title).toBe('幽灵墙 · Playground Arcade');
      expect(row.state.ghostsPageCount).toBe(1);

      if (shot.scenario === 'list') {
        expect(row.state.ghostsListCount).toBe(1);
        expect(row.state.ghostsEmptyCount).toBe(0);
        expect(row.state.ghostsClearCount).toBe(1);
        expect(row.state.clear?.text).toBe('清空幽灵墙');
        expect(row.state.rows.map((entry) => entry.at)).toEqual(
          EXPECTED_ROW_AT.map(String),
        );
        EXPECTED_ROWS.forEach((expected, index) => {
          const actual = row.state.rows[index];
          expect(actual, `${shot.file} 缺少第 ${index} 条幽灵`).toBeDefined();
          if (actual === undefined) {
            return;
          }
          expect(actual.time, `${shot.file} 第 ${index} 条时间`).toBe(
            expected.time,
          );
          expect(actual.result, `${shot.file} 第 ${index} 条结果`).toBe(
            expected.result,
          );
          expect(actual.dataResult).toBe(expected.dataResult);
          expect(actual.duration, `${shot.file} 第 ${index} 条用时`).toBe(
            expected.duration,
          );
          expect(actual.elapsedMs).toBe(expected.elapsedMs);
          expect(actual.tag, `${shot.file} 第 ${index} 条必须是链接`).toBe('A');
          expect(
            actual.href,
            `${shot.file} 第 ${index} 条必须是镇煞回放链接`,
          ).toMatch(/^#\/games\/zhen-sha\?ghost=/);
          expect(actual.replay?.text).toContain('再打一局');
          if (shot.deviceScaleFactor === 2) {
            expect(
              actual.entryBox?.height,
              `${shot.file} 第 ${index} 条触控高度`,
            ).toBeGreaterThanOrEqual(44);
            expect(actual.box?.right).toBeLessThanOrEqual(320.5);
            expect(row.state.clear?.box?.height).toBeGreaterThanOrEqual(44);
          }
        });
        expect(row.state.storedLedger, `${shot.file} 的预置账本`).not.toBeNull();
        const stored = JSON.parse(String(row.state.storedLedger));
        expect(stored.version).toBe(1);
        expect(stored.entries).toHaveLength(3);
      } else {
        expect(row.state.ghostsListCount).toBe(0);
        expect(row.state.ghostsEmptyCount).toBe(1);
        expect(row.state.ghostsClearCount).toBe(0);
        expect(row.state.empty?.title).toBe('还没有幽灵');
        for (const marker of ['打完一局', '冻结成本机幽灵', '再打一局']) {
          expect(
            row.state.empty?.text ?? '',
            `${shot.file} 的空态缺少「${marker}」`,
          ).toContain(marker);
        }
        expect(row.state.empty?.start?.href).toBe('#/games/zhen-sha');
        expect(row.state.empty?.start?.text).toBe('去镇煞打一局');
        expect(row.state.empty?.home?.href).toBe('#/');
        if (shot.deviceScaleFactor === 2) {
          expect(
            row.state.empty?.start?.box?.height,
            `${shot.file} 的「去镇煞打一局」触控高度`,
          ).toBeGreaterThanOrEqual(44);
        }
        expect(row.state.storedLedger, `${shot.file} 不能留下账本`).toBeNull();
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
    expect(readme(), 'README 缺少 After 预览端口').toContain('4212');
    expect(readme(), 'README 缺少 Before 预览端口').toContain('4213');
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
      expect(pngSize(path), `PNG ${shot.file} 的实际 IHDR 尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(row?.sha256, `${shot.file} 记录的 sha256 与实际 PNG 不一致`).toBe(
        shot.sha256,
      );
      expect(sha256(path), `PNG ${shot.file} 的实际 sha256`).toBe(shot.sha256);

      const readmeRow = readmeRows().get(shot.file);
      expect(readmeRow, `README 截图表格缺少 ${shot.file} 的行`).toBeDefined();
      if (readmeRow !== undefined) {
        expect(readmeRow.phase, `README ${shot.file} 的版本`).toBe(shot.phase);
        expect(readmeRow.scenario, `README ${shot.file} 的场景`).toBe(
          shot.scenario,
        );
        expect(
          {
            cssWidth: readmeRow.cssWidth,
            cssHeight: readmeRow.cssHeight,
            width: readmeRow.width,
            height: readmeRow.height,
          },
          `README ${shot.file} 的视口 / PNG 尺寸`,
        ).toEqual({
          cssWidth: shot.deviceScaleFactor === 2 ? 320 : shot.width,
          cssHeight: shot.deviceScaleFactor === 2 ? 640 : shot.height,
          width: shot.width,
          height: shot.height,
        });
        expect(readmeRow.dpr, `README ${shot.file} 的 DPR`).toBe(
          shot.deviceScaleFactor,
        );
        expect(readmeRow.rowCount, `README ${shot.file} 的幽灵条数`).toBe(
          shot.rowCount,
        );
        expect(
          readmeRow.sha256,
          `README ${shot.file} 的 sha256 与实际 PNG 不一致`,
        ).toBe(shot.sha256);
      }
      expect(readme(), `README 缺少 ${shot.file} 的 Markdown 图片链接`).toContain(
        `](${shot.file})`,
      );
    }
  });

  it('resolves every local link in the evidence README', () => {
    for (const target of localLinks(readme())) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
  });

  it('indexes the evidence in docs/screenshots/README.md without adding PNG rows', () => {
    const docs = docsSection(docsReadme(), DOCS_HEADING);
    for (const marker of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      CAPTURE_COMMAND,
      `git archive ${BEFORE_SHORT}`,
      `git archive ${AFTER_SHORT}`,
      'mkdir -p .plan/plan-1102-before .plan/plan-1102-after',
      'before-product-tree.json',
      'after-product-tree.json',
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      '1440×1000',
      '320×640',
      'DPR 1',
      'DPR 2',
      '真实 Chromium',
      '不是 mockup',
      '不是冻结',
      'playground:v1:ghost.history',
    ]) {
      expect(docs, `docs 索引章节缺少 ${marker}`).toContain(marker);
    }
    expect(docs, 'docs 索引章节必须链接到证据 README').toContain(
      '../../evidence/plan-1102/README.md',
    );
    expect(docs, 'docs 索引章节必须链接 Before 清单').toContain(
      '../../evidence/plan-1102/before-product-tree.json',
    );
    expect(docs, 'docs 索引章节必须链接 After 清单').toContain(
      '../../evidence/plan-1102/after-product-tree.json',
    );
    for (const target of localLinks(docs)) {
      expect(
        existsSync(resolve(DOCS_DIR, target)),
        `docs 索引章节的相对链接不存在：${target}`,
      ).toBe(true);
    }
    for (const shot of SHOTS) {
      expect(docs, `docs 索引章节缺少 ${shot.file}`).toContain(shot.file);
      expect(docs, `docs 索引章节缺少 ${shot.file} 的 sha256`).toContain(
        shot.sha256,
      );
    }

    // Index-only: no size table row may appear in the docs section, no PNG may
    // be copied into docs/screenshots, and no sha256 manifest may register the
    // evidence files.
    expect(
      parseDocDimensions(docs),
      'docs 索引章节不能新增截图尺寸表格行',
    ).toEqual([]);
    expect(
      readdirSync(DOCS_DIR).filter((file) => file.includes('plan-1102')),
      'docs/screenshots 不能复制本目录的 PNG',
    ).toEqual([]);
    const manifests = readdirSync(DOCS_DIR).filter((file) =>
      /^capture-sha256-manifest.*\.json$/.test(file),
    );
    expect(manifests.length, 'sha256 清单文件').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readText(join(DOCS_DIR, manifest));
      expect(text, `${manifest} 不能登记 plan-1102 证据`).not.toContain(
        'plan-1102',
      );
      for (const shot of SHOTS) {
        expect(text, `${manifest} 不能登记 ${shot.file}`).not.toContain(
          shot.file,
        );
      }
    }
  });
});

describe('evidence/plan-1102/capture provenance', () => {
  it('rejects a missing, non-pinned or malformed After commit before any build', () => {
    const missing = runCaptureScript([]);
    expect(missing.status, '缺少 --after-commit 必须非零退出').toBe(1);
    expect(missing.stderr).toContain('Pass --after-commit');
    expect(missing.stdout, '失败必须发生在构建开始前').not.toContain('building');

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
  });

  it('treats --after-commit=<sha> like the space form', () => {
    const space = runCaptureScript([
      '--after-commit',
      AFTER_COMMIT,
      '--print-capture-targets',
    ]);
    const equals = runCaptureScript([
      `--after-commit=${AFTER_COMMIT}`,
      '--print-capture-targets',
    ]);
    expect(space.status, '空格形式应被接受').toBe(0);
    expect(equals.status, '等号形式应被接受').toBe(0);
    expect(equals.stdout, '两种取值形式必须等价').toBe(space.stdout);
    expect(space.stdout).toContain('evidence/plan-1102/capture.mjs');
    expect(JSON.parse(space.stdout), '声明的捕获目标').toEqual({
      script: 'evidence/plan-1102/capture.mjs',
      targets: ['desktop', 'mobile'],
      previewPort: 4212,
    });
    for (const result of [space, equals]) {
      expect(result.stdout, '合法提交不应触发构建').not.toContain('building');
    }

    const emptyEquals = runCaptureScript(['--after-commit=']);
    expect(emptyEquals.status, '等号空值必须非零退出').toBe(1);
    expect(emptyEquals.stderr).toContain('must not be empty');
  });

  it('fails on drifted Before and After trees before Vite builds and lists every drift', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-1102-drift-pair-'));
    const beforeRoot = join(root, 'before');
    const afterRoot = join(root, 'after');
    try {
      mkdirSync(beforeRoot);
      mkdirSync(afterRoot);
      for (const file of Object.keys(BEFORE_PRODUCT_TREE_FILES)) {
        if (file === DRIFT_REMOVED_FILE) {
          continue;
        }
        const absolute = join(beforeRoot, file);
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, `drifted ${file}\n`);
      }
      writeFileSync(
        join(beforeRoot, DRIFT_MODIFIED_FILE),
        'export const drifted = true;\n',
      );
      writeFileSync(
        join(beforeRoot, DRIFT_ADDED_BEFORE_FILE),
        'export const extra = true;\n',
      );
      for (const file of Object.keys(AFTER_PRODUCT_TREE_FILES)) {
        if (file === DRIFT_REMOVED_FILE) {
          continue;
        }
        const absolute = join(afterRoot, file);
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, `drifted ${file}\n`);
      }
      writeFileSync(
        join(afterRoot, DRIFT_MODIFIED_FILE),
        'export const drifted = true;\n',
      );
      writeFileSync(
        join(afterRoot, DRIFT_ADDED_AFTER_FILE),
        'export const extra = true;\n',
      );

      const result = runCaptureScript(['--after-commit', AFTER_COMMIT], {
        AFTER_ROOT: afterRoot,
        BEFORE_ROOT: beforeRoot,
      });
      expect(result.status, '漂移树必须非零退出').toBe(1);
      expect(result.stdout, '漂移树必须在 vite build 前失败').not.toContain(
        'building',
      );
      expect(result.stderr).toContain('failed for 2 lane(s)');
      expect(result.stderr).toContain(
        'does not match the pinned #1102 Before product tree',
      );
      expect(result.stderr).toContain(
        'does not match the pinned #1102 After product tree',
      );
      expect(result.stderr).toContain(`modified: ${DRIFT_MODIFIED_FILE}`);
      expect(result.stderr).toContain(`removed: ${DRIFT_REMOVED_FILE}`);
      expect(result.stderr).toContain(`added: ${DRIFT_ADDED_BEFORE_FILE}`);
      expect(result.stderr).toContain(`added: ${DRIFT_ADDED_AFTER_FILE}`);
      expect(result.stderr).toContain(BEFORE_PRODUCT_TREE_SHA256);
      expect(result.stderr).toContain(AFTER_PRODUCT_TREE_SHA256);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prints the archive preparation command when the After tree is missing', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-1102-after-missing-'));
    const emptyPath = join(sandbox, 'empty-path');
    mkdirSync(emptyPath);
    try {
      const result = runCaptureScript(
        ['--after-commit', AFTER_COMMIT],
        {
          AFTER_ROOT: join(sandbox, 'missing-after'),
          PATH: emptyPath,
        },
      );
      expect(result.status, '缺少 After 树必须非零退出').not.toBe(0);
      expect(result.stdout, '缺少 After 树必须发生在构建前').not.toContain(
        'building',
      );
      expect(result.stderr).toContain('After product tree');
      expect(result.stderr).toContain(`git archive ${AFTER_SHORT}`);
      expect(result.stderr).toContain('tar -x -C');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('rejects an overflowing PREVIEW_PORT pair before any build and accepts 65534', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-1102-port-guard-'));
    const emptyPath = join(sandbox, 'empty-path');
    const missingBefore = join(sandbox, 'missing-before');
    const missingAfter = join(sandbox, 'missing-after');
    mkdirSync(emptyPath);
    try {
      const overflow = runCaptureScript(['--after-commit', AFTER_COMMIT], {
        PREVIEW_PORT: '65535',
        AFTER_ROOT: missingAfter,
        BEFORE_ROOT: missingBefore,
        PATH: emptyPath,
      });
      expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
      expect(overflow.stderr).toContain('PREVIEW_PORT');
      expect(overflow.stderr).toContain('paired port 65536');
      expect(overflow.stderr).toContain('1..65535');
      expect(overflow.stderr, '端口校验必须先于产品树准备').not.toContain(
        'product tree',
      );
      expect(overflow.stdout, '失败必须发生在构建开始前').not.toContain('building');

      const highestAcceptable = runCaptureScript(
        ['--after-commit', AFTER_COMMIT],
        {
          PREVIEW_PORT: '65534',
          AFTER_ROOT: missingAfter,
          BEFORE_ROOT: missingBefore,
          PATH: emptyPath,
        },
      );
      expect(highestAcceptable.status).toBe(1);
      expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
      // Reaching product-tree preparation proves the 65534/65535 pair passed
      // the port guard; the deliberately missing tree stops before any build.
      expect(
        highestAcceptable.stderr,
        '65534/65535 必须通过端口校验',
      ).toContain('After product tree');
      expect(
        highestAcceptable.stdout,
        '失败必须发生在构建开始前',
      ).not.toContain('building');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }

    const source = script();
    expect(source, '必须复用共享配对端口解析').toContain('parsePreviewPortPair');
    expect(source, '必须把 AFTER_PORT 作为 base、BEFORE_PORT 作为 pairedPort').toMatch(
      /const \{\s*port: AFTER_PORT,\s*pairedPort: BEFORE_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
    );
    expect(source, '不能再用单端口解析后手动 +1').not.toContain('parsePreviewPort(');
    expect(source).not.toContain('AFTER_PORT + 1');
    expect(source).toContain('startPreview(beforeRoot, BEFORE_PORT)');
    expect(source).toContain('startPreview(afterRoot, AFTER_PORT)');
    expect(source).toContain('previewPort: AFTER_PORT,');
    expect(source).toContain('beforePort: BEFORE_PORT,');
  });

  it('keeps both guards ahead of the builds and records the built tree', () => {
    const source = script();
    const commitGuard = source.indexOf('assertRecordedAfterCommit(');
    const treeGuard = source.indexOf('assertProductTrees(');
    const beforeBuild = source.indexOf('buildTree(beforeRoot');
    const afterBuild = source.indexOf('buildTree(afterRoot');

    expect(commitGuard, '缺少 --after-commit 守卫调用').toBeGreaterThanOrEqual(0);
    expect(treeGuard, '缺少产品树守卫调用').toBeGreaterThanOrEqual(0);
    expect(beforeBuild, '缺少 Before 构建调用').toBeGreaterThanOrEqual(0);
    expect(afterBuild, '缺少 After 构建调用').toBeGreaterThanOrEqual(0);
    expect(commitGuard, 'After 提交必须先于产品树校验').toBeLessThan(treeGuard);
    expect(treeGuard, '产品树校验必须早于任何构建').toBeLessThan(beforeBuild);
    expect(treeGuard, '产品树校验必须早于 After 构建').toBeLessThan(afterBuild);

    expect(source, '不能再用 git HEAD 作为 After 标签').not.toMatch(
      /execFileSync\(\s*'git',\s*\['rev-parse'/,
    );
    expect(source, '必须 import 公共 flag 解析器').toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(source, '必须从 ARGS 解析 --after-commit').toContain(
      'parseCommitFlagValue(ARGS)',
    );
    expect(source, 'After 必须从固定归档树构建').toContain(
      "DEFAULT_AFTER_ROOT = '.plan/plan-1102-after'",
    );
    expect(source, 'Before 必须从固定归档树构建').toContain(
      "DEFAULT_BEFORE_ROOT = '.plan/plan-1102-before'",
    );
    expect(source, '不能构建当前 checkout 作为 After').not.toContain(
      'buildTree(REPO_ROOT',
    );
    expect(source, 'After 预览必须来自实际构建的归档树').toContain(
      'startPreview(afterRoot',
    );

    // The report must keep the product commit and the actually built tree
    // distinguishable.
    expect(source).toContain('afterBuildTree: {');
    expect(source).toContain('root: afterRootLabel');
    expect(source).toContain('productTreeSha256: afterTree.sha256');
    expect(source).toContain('fileCount: afterTreeFileCount');
    expect(source).toContain('afterCommit,');
    // The recorded command must stay the flag-valid invocation even before a
    // recapture rewrites capture-report.json; pinning only the report would let
    // the script drift back to the base command until the next capture.
    expect(source, 'captureCommand 必须记录必需的 --after-commit').toContain(
      'captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${afterCommit}`',
    );
    expect(source).toContain('provenance: {');
    expect(source).toContain('productTreeSha256: BEFORE_PRODUCT_TREE_SHA256');
    expect(source).toContain('productTreeSha256: AFTER_PRODUCT_TREE_SHA256');
  });
});

/**
 * Contract guards for `evidence/plan-1102/provenance.mjs`: the module pins the
 * `git archive 55ade083` / `git archive c6d7f7b8` product trees so the #1102
 * screenshots cannot be labelled with one commit while building another tree.
 *
 * The tests never shell out to git. The pinned manifests are fixture data; the
 * drift scenarios run against small temporary product fixtures.
 */

const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const MISSING_HISTORICAL_BUILD_ROOTS = new Set([
  'scripts/generate-playbook.ts',
  'scripts/playbook',
]);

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
  const root = mkdtempSync(join(tmpdir(), 'plan-1102-provenance-'));
  try {
    writeFixture(root, FIXTURE_FILES);
    run(root, expectedTreeOf(FIXTURE_FILES));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('evidence/plan-1102/provenance', () => {
  it('pins both fixed product commits and their aggregate digests', () => {
    expect(BEFORE_PRODUCT_COMMIT, 'Before 产品提交').toBe(BEFORE_COMMIT);
    expect(AFTER_PRODUCT_COMMIT, 'After 产品提交').toBe(AFTER_COMMIT);
    expect(BEFORE_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(AFTER_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(BEFORE_PRODUCT_TREE.sha256).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(BEFORE_PRODUCT_TREE.files).toBe(BEFORE_PRODUCT_TREE_FILES);
    expect(AFTER_PRODUCT_TREE.files).toBe(AFTER_PRODUCT_TREE_FILES);
    expect(Object.isFrozen(BEFORE_PRODUCT_TREE_FILES)).toBe(true);
    expect(Object.isFrozen(AFTER_PRODUCT_TREE_FILES)).toBe(true);

    expect(
      digestProductTreeFiles(BEFORE_PRODUCT_TREE_FILES),
      'Before 固定清单的聚合 sha256',
    ).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(
      digestProductTreeFiles(AFTER_PRODUCT_TREE_FILES),
      'After 固定清单的聚合 sha256',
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

    for (const [files, expectedCount, label] of [
      [BEFORE_PRODUCT_TREE_FILES, BEFORE_FILE_COUNT, 'Before'],
      [AFTER_PRODUCT_TREE_FILES, AFTER_FILE_COUNT, 'After'],
    ] as const) {
      const paths = Object.keys(files).sort();
      expect(paths, `${label} 固定清单的文件数`).toHaveLength(expectedCount);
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
        BEFORE_PRODUCT_TREE_MANIFEST_PATH,
        {
          commit: BEFORE_COMMIT,
          productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
          fileCount: BEFORE_FILE_COUNT,
          files: BEFORE_PRODUCT_TREE_FILES,
          label: 'before',
        },
      ],
      [
        AFTER_PRODUCT_TREE_MANIFEST_PATH,
        {
          commit: AFTER_COMMIT,
          productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
          fileCount: AFTER_FILE_COUNT,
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
    }
  });

  it('recomputes an identical fixture digest for both lanes', () => {
    withFixture((root, expected) => {
      const actual = computeProductTreeDigest(root);
      expect(actual.files, 'fixture 的逐文件清单').toEqual(expected.files);
      expect(actual.sha256).toBe(expected.sha256);
      expect(diffProductTree(expected.files, actual.files)).toEqual({
        added: [],
        removed: [],
        modified: [],
      });
      expect(assertBeforeProductTree(root, expected)).toBe(expected.sha256);
      expect(assertAfterProductTree(root, expected)).toBe(expected.sha256);

      writeFileSync(
        join(root, 'src', 'app', 'extra.ts'),
        'export const extra = 1;\n',
      );
      expect(driftMessage(() => assertBeforeProductTree(root, expected))).toContain(
        'added: src/app/extra.ts',
      );
      expect(driftMessage(() => assertAfterProductTree(root, expected))).toContain(
        'added: src/app/extra.ts',
      );
    });
  });

  it('reports both lanes when both pinned trees drift', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-1102-provenance-pair-'));
    const beforeRoot = join(sandbox, 'before');
    const afterRoot = join(sandbox, 'after');
    try {
      mkdirSync(beforeRoot);
      mkdirSync(afterRoot);
      writeFixture(beforeRoot, FIXTURE_FILES);
      writeFixture(afterRoot, FIXTURE_FILES);
      const message = driftMessage(() =>
        assertProductTrees({ beforeRoot, afterRoot }),
      );
      expect(message).toContain('failed for 2 lane(s)');
      expect(message).toContain('pinned #1102 Before product tree');
      expect(message).toContain('pinned #1102 After product tree');
      expect(message).toContain(`removed: ${DRIFT_REMOVED_FILE}`);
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

  it('exposes a working provenance CLI for both lanes', () => {
    const result = spawnSync(
      process.execPath,
      [PROVENANCE_SCRIPT_PATH, '--lane', 'nope'],
      { cwd: EVIDENCE_DIR, encoding: 'utf8', timeout: 30_000 },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--lane must be "before" or "after"');
  });
});
