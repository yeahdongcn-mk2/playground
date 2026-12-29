import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  capturePhase,
  runCapture,
} from '../../evidence/plan-903/capture-records-export.mjs';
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
} from '../../evidence/plan-903/provenance.mjs';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';

/**
 * Structure and provenance guards for the #903 Before / After evidence: the
 * `#/records` page before and after the「导出存档」button landed, plus the fixed
 * product-tree archives that keep both lanes honest.
 *
 * The committed PNGs are produced by
 * `evidence/plan-903/capture-records-export.mjs` inside the fixed Playwright
 * container. The structure suite does not run the capture; it re-reads the
 * committed bytes and fails when the file list, PNG sizes, sha256 values,
 * README table or report metadata drift away from the recorded evidence.
 *
 * The capture-provenance suite runs the real capture script as a child process,
 * but every case aborts before a Vite build or a browser launch: a non-pinned
 * After commit, drifted Before / After archives, and a missing After archive.
 */

const MISSING_HISTORICAL_BUILD_ROOTS = new Set(
  [
    'scripts/lib/pages-deploy.mjs',
    'scripts/generate-playbook.ts',
    'scripts/playbook',
  ],
);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-903');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture-records-export.mjs');
const PROVENANCE_SCRIPT_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');

/** Product commit before the records-page export wiring. */
const BEFORE_COMMIT = 'da8ceedb74fde6efcf0b6468401b1b383ce2553b';
const BEFORE_SHORT = 'da8ceedb';
/** Product commit the After screenshots serve. */
const AFTER_COMMIT = '5e1221fca82763fb351b15874ffbf3294bd04a79';
const AFTER_SHORT = '5e1221fc';
const BEFORE_FILE_COUNT = 130;
const AFTER_FILE_COUNT = 131;
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs';
const AFTER_COMMIT_FLAG = `--after-commit ${AFTER_COMMIT}`;
const LEGACY_MARKER_COMMAND =
  /git\s+rev-parse\s+HEAD\s*>\s*\S*plan-903-after-commit/;
const PNG_SIGNATURE = '89504e470d0a1a0a';

/**
 * Per-file timeout for the provenance guards that spawn the real capture script.
 *
 * Each spawn runs `capture-records-export.mjs` only as far as its guard and
 * aborts before any Vite build or browser launch, but on a busy host
 * (1-minute load average above 20) the non-pinned After commit case can overrun
 * vitest's 5000ms default. Raise only this file's test timeout so the spawn cost
 * cannot surface as a spurious "Test timed out" failure.
 */
const PROVENANCE_SPAWN_TEST_TIMEOUT_MS = 20_000;
vi.setConfig({ testTimeout: PROVENANCE_SPAWN_TEST_TIMEOUT_MS });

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
    exportCount: 0,
    buttonBox: '—',
    sha256:
      'e24c3535c7665896101f55764ee3c5e6379977ebd26dae21cc7b24ce47de8497',
  },
  {
    key: 'afterDesktop',
    file: 'after-records-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    exportCount: 1,
    buttonBox: '340, 523.23, 96.88×45.55',
    sha256:
      'b31c001f5aca7adb9ebd588337e8d0d3f5a98be6896df5bf7c0294c4082c1ccf',
  },
  {
    key: 'beforeNarrow',
    file: 'before-records-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    exportCount: 0,
    buttonBox: '—',
    sha256:
      '8c234ef7d8067974cd2dc4573578e1ec659ad797c9dd70bcf3b533c32f05a248',
  },
  {
    key: 'afterNarrow',
    file: 'after-records-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    exportCount: 1,
    buttonBox: '12, 508.59, 296×45.55',
    sha256:
      'df29c1d47943169158521a25a4ba934de76e4a4bccc6238f002ef48696138725',
  },
] as const satisfies ReadonlyArray<{
  readonly key: string;
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly exportCount: number;
  readonly buttonBox: string;
  readonly sha256: string;
}>;

const EVIDENCE_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'after-product-tree.json',
  'before-product-tree.json',
  'capture-records-export.d.mts',
  'capture-records-export.mjs',
  'capture-report.json',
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
  readonly viewport: string;
  readonly deviceScaleFactor: number;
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
  readonly phases: readonly string[];
  readonly page: string;
  readonly viewports: ReadonlyArray<{
    readonly label: string;
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  }>;
  readonly seededHistoryKey: string;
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
  readonly buttonBox: string;
  readonly sha256: string;
}

const README_TABLE_HEADER =
  '| 文件 | 版本 | CSS 视口 / PNG 尺寸 | DPR | 导出按钮数量 | 按钮盒（x, y, 宽×高） | sha256 |';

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
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[3] ?? '');
    const dprMatch = /^(\d+)$/.exec(cells[4] ?? '');
    const exportMatch = /^(\d+)$/.exec(cells[5] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[7] ?? '');
    const rawPhase = cells[2];
    const phase: Phase | null =
      rawPhase === 'Before' ? 'before' : rawPhase === 'After' ? 'after' : null;
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      dprMatch?.[1] === undefined ||
      exportMatch?.[1] === undefined ||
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
      buttonBox: cells[6] ?? '',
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

/** Extract the fenced shell block that contains the reproduction command. */
function reproductionBlock(text: string): string {
  for (const match of text.matchAll(/```sh\n([\s\S]*?)```/g)) {
    const block = match[1] ?? '';
    if (block.includes('capture-records-export.mjs')) {
      return block;
    }
  }
  return '';
}

let cachedReadme: string | null = null;
let cachedScript: string | null = null;
let cachedReport: CaptureReport | null = null;
let cachedReadmeRows: Map<string, ReadmeRow> | null = null;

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
const DRIFT_ADDED_BEFORE_FILE = 'src/app/plan-903-before-extra.ts';
const DRIFT_ADDED_AFTER_FILE = 'src/app/plan-903-after-extra.ts';

describe('evidence/plan-903', () => {
  it('commits the capture script, provenance, README, report and exactly four PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture 脚本不存在').toBe(true);
    expect(existsSync(PROVENANCE_SCRIPT_PATH), 'provenance.mjs 不存在').toBe(
      true,
    );
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    for (const manifest of [
      BEFORE_PRODUCT_TREE_MANIFEST_PATH,
      AFTER_PRODUCT_TREE_MANIFEST_PATH,
    ]) {
      expect(existsSync(manifest), `产品树清单不存在：${manifest}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence/plan-903 的文件清单').toEqual(
      EVIDENCE_FILES,
    );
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
    for (const marker of [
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
    expect(
      block,
      '复现块不能把 git HEAD 写进 After 产品提交文件',
    ).not.toMatch(LEGACY_MARKER_COMMAND);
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
    expect(report().provenance.productTreeRoots).toEqual([
      ...PRODUCT_TREE_ROOTS,
    ]);
    expect(report().afterBuildTree.root).toBe('.plan/plan-903-after');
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
    expect(report().page).toBe('#/records');
    expect(report().previewPort, 'After 预览端口').toBe(4208);
    expect(report().beforePort, 'Before 预览端口').toBe(4209);
    expect(report().phases).toEqual([...PHASES]);
    expect(report().viewports).toEqual([
      { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
      { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
    ]);
    expect(report().rows).toHaveLength(SHOTS.length);
    expect(report().seededHistoryKey).toBe('playground:v1:report.history');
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

  it('records the asserted Before / After export state, not just file names', () => {
    const byFile = new Map(report().rows.map((row) => [row.file, row]));
    for (const shot of SHOTS) {
      const row = byFile.get(shot.file);
      expect(row, `capture-report.json 缺少 ${shot.file}`).toBeDefined();
      if (row === undefined) {
        continue;
      }
      expect(row.phase, `${shot.file} 的版本`).toBe(shot.phase);
      expect(row.viewport, `${shot.file} 的视口`).toBe(shot.viewport);
      expect(row.deviceScaleFactor, `${shot.file} 的 DPR`).toBe(1);
      expect(row.png, `${shot.file} 的 PNG 尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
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
      expect(
        row.state.exportButtonCount,
        `${shot.file} 的导出按钮数`,
      ).toBe(shot.exportCount);
      if (shot.phase === 'before') {
        expect(row.state.exportButton, `${shot.file} 导出按钮`).toBeNull();
      } else {
        const button = row.state.exportButton;
        expect(button?.tag).toBe('BUTTON');
        expect(button?.text).toBe('导出存档');
        expect(button?.disabled).toBe(false);
        expect(button?.describedBy).toBeNull();
        expect(button?.box).not.toBeNull();
        if (button?.box !== null && button?.box !== undefined) {
          expect(
            button.box.height,
            `${shot.file} 的导出按钮触控高度`,
          ).toBeGreaterThanOrEqual(44);
          expect(button.box.x).toBeGreaterThanOrEqual(0);
          expect(button.box.right).toBeLessThanOrEqual(shot.width + 0.5);
          expect(button.box.y).toBeGreaterThanOrEqual(0);
          expect(button.box.bottom).toBeLessThanOrEqual(shot.height);
        }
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
    expect(readme(), 'README 缺少 After 预览端口').toContain('4208');
    expect(readme(), 'README 缺少 Before 预览端口').toContain('4209');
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
        expect(
          { width: readmeRow.width, height: readmeRow.height },
          `README ${shot.file} 的 PNG 尺寸`,
        ).toEqual({ width: shot.width, height: shot.height });
        expect(readmeRow.dpr, `README ${shot.file} 的 DPR`).toBe(1);
        expect(readmeRow.exportCount, `README ${shot.file} 的导出按钮数`).toBe(
          shot.exportCount,
        );
        expect(readmeRow.buttonBox, `README ${shot.file} 的按钮盒`).toBe(
          shot.buttonBox,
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
 * These run the real capture script as a child process, but every case aborts
 * before a Vite build or a browser launch: a non-pinned After commit, drifted
 * Before / After archives, and a missing After archive. No Docker and no
 * screenshots.
 */
describe('evidence/plan-903/capture provenance', () => {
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
  });

  it('treats --after-commit=<sha> like the space form and rejects bad values before any build', () => {
    // `--print-capture-targets` exits before any tree is prepared or built, so
    // both accepted value forms can be compared without Docker or archives.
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
    expect(space.stdout).toContain(SCRIPT_PATH.slice(ROOT.length + 1));
    for (const result of [space, equals]) {
      expect(result.stdout, '合法提交不应触发构建').not.toContain('building');
    }

    // An explicit non-pinned value in equals form must reach the pin guard
    // instead of being dropped and falling back to the pinned commit.
    const nonPinnedEquals = runCaptureScript([
      `--after-commit=${'f'.repeat(40)}`,
    ]);
    expect(nonPinnedEquals.status, '等号形式的非固定提交必须非零退出').toBe(1);
    expect(nonPinnedEquals.stderr).toContain(
      'does not match the recorded product commit',
    );
    expect(nonPinnedEquals.stderr).toContain(AFTER_COMMIT);
    expect(nonPinnedEquals.stdout, '失败必须在构建前').not.toContain('building');

    const malformedEquals = runCaptureScript([
      '--after-commit=not-a-sha',
    ]);
    expect(malformedEquals.status, '等号形式的非法提交必须非零退出').toBe(1);
    expect(malformedEquals.stderr).toContain('40-character lowercase sha');
    expect(malformedEquals.stdout, '失败必须在构建前').not.toContain('building');

    const emptyEquals = runCaptureScript(['--after-commit=']);
    expect(emptyEquals.status, '等号空值必须非零退出').toBe(1);
    expect(emptyEquals.stderr).toContain('must not be empty');
    expect(emptyEquals.stdout, '失败必须在构建前').not.toContain('building');

    const missingValue = runCaptureScript(['--after-commit']);
    expect(missingValue.status, '只给 --after-commit 必须非零退出').toBe(1);
    expect(missingValue.stderr).toContain('needs a value');
    expect(missingValue.stderr).toContain('--after-commit=<value>');
    expect(missingValue.stdout, '失败必须在构建前').not.toContain('building');

    const missingValueBeforeOption = runCaptureScript([
      '--after-commit',
      '--print-capture-targets',
    ]);
    expect(
      missingValueBeforeOption.status,
      '缺值时不能把下一个选项当成值',
    ).toBe(1);
    expect(missingValueBeforeOption.stderr).toContain('needs a value');
    expect(missingValueBeforeOption.stderr).toContain(
      '--print-capture-targets',
    );
    expect(
      missingValueBeforeOption.stdout,
      '失败必须在构建前',
    ).not.toContain('building');
  }, 60_000);

  it('fails on drifted Before and After trees before Vite builds and lists every drift', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-903-drift-pair-'));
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

      const result = runCaptureScript([], {
        BEFORE_ROOT: beforeRoot,
        AFTER_ROOT: afterRoot,
      });
      expect(result.status, '漂移树必须非零退出').toBe(1);
      expect(result.stdout, '漂移树必须在 vite build 前失败').not.toContain(
        'building',
      );
      expect(result.stderr).toContain('failed for 2 lane(s)');
      expect(result.stderr).toContain(
        'does not match the pinned #903 Before product tree',
      );
      expect(result.stderr).toContain(
        'does not match the pinned #903 After product tree',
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
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-903-after-missing-'));
    const emptyPath = join(sandbox, 'empty-path');
    mkdirSync(emptyPath);
    try {
      const result = runCaptureScript([], {
        AFTER_ROOT: join(sandbox, 'missing-after'),
        PATH: emptyPath,
      });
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
    // 本地 flagValue 只认空格形式，等号形式会被静默忽略（Issue #997）；脚本
    // 必须改用公共解析器，并且只有在显式参数缺失（null）时才允许回退。
    expect(source, '不能定义本地 flagValue').not.toMatch(
      /function\s+flagValue\b/,
    );
    expect(source, '必须 import 公共 flag 解析器').toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(source, '必须从 ARGS 解析 --after-commit').toContain(
      'parseCommitFlagValue(ARGS)',
    );
    expect(source, '无 flag 时才回退到固定提交').toContain(
      'AFTER_COMMIT_ARG ?? AFTER_PRODUCT_COMMIT',
    );
    expect(source, 'After 必须从固定归档树构建').toContain(
      "DEFAULT_AFTER_ROOT = '.plan/plan-903-after'",
    );
    expect(source, 'Before 必须从固定归档树构建').toContain(
      "DEFAULT_BEFORE_ROOT = '.plan/plan-903-before'",
    );
    expect(source, '不能构建当前 checkout 作为 After').not.toContain(
      'buildTree(REPO_ROOT',
    );
    expect(source, 'After 预览必须来自实际构建的归档树').toContain(
      'startPreview(afterRoot',
    );

    // 报告必须同时保留产品提交与真正构建的树，二者可区分。
    expect(source).toContain('afterBuildTree: {');
    expect(source).toContain('root: afterRootLabel');
    expect(source).toContain('productTreeSha256: afterTree.sha256');
    expect(source).toContain('fileCount: afterTreeFileCount');
    expect(source).toContain('afterCommit: AFTER_COMMIT');
    expect(source).toContain('provenance: {');
    expect(source).toContain('productTreeSha256: BEFORE_PRODUCT_TREE_SHA256');
    expect(source).toContain('productTreeSha256: AFTER_PRODUCT_TREE_SHA256');
  });
});

/**
 * Failure-path guards for the #903 capture pipeline.
 *
 * Every case drives the exported `capturePhase` / `runCapture` seams with
 * injected dependencies, so a regression in temp-file cleanup, partial publish
 * or teardown error precedence fails here without Docker or Chromium.
 */

interface PhaseViewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
}

function captureRecordFor(
  tempPath: string,
  phase: string,
  viewport: PhaseViewport,
): {
  readonly name: string;
  readonly path: string;
  readonly tempPath: string;
  readonly phase: string;
  readonly viewport: PhaseViewport;
  readonly url: string;
  readonly state: {
    readonly h1: string;
    readonly exportButtonCount: number;
    readonly exportButton: null;
    readonly recordsEntryCount: number;
  };
  readonly pageErrors: readonly string[];
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
} {
  return {
    name: `${phase}-${viewport.label}.png`,
    path: tempPath.replace(/\.tmp$/, ''),
    tempPath,
    phase,
    viewport,
    url: 'http://127.0.0.1:1/#/records',
    state: {
      h1: '战绩册',
      exportButtonCount: phase === 'after' ? 1 : 0,
      exportButton: null,
      recordsEntryCount: 2,
    },
    pageErrors: [],
    png: { width: viewport.width, height: viewport.height },
    sha256: '0'.repeat(64),
  };
}

describe('evidence/plan-903/capture failure cleanup', () => {
  it('removes every .png.tmp from a capturePhase that fails in assertRecord', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-903-phase-cleanup-'));
    try {
      let captures = 0;
      const temps: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport) => {
            captures += 1;
            const tempPath = join(temp, `${viewport.label}.png.tmp`);
            writeFileSync(tempPath, 'png');
            temps.push(tempPath);
            return captureRecordFor(tempPath, phase, viewport);
          },
          assertRecord: () => {
            if (captures === 2) {
              throw assertionFailure;
            }
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(
        captures,
        'both viewports captured before the assertion failure',
      ).toBe(2);
      expect(temps).toHaveLength(2);
      expect(
        readdirSync(temp),
        'a failed capturePhase must not leave .png.tmp behind',
      ).toEqual([]);
      for (const tempPath of temps) {
        expect(existsSync(tempPath), `leftover temp ${tempPath}`).toBe(false);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('keeps the original assertion failure when capturePhase cleanup throws', async () => {
    const temp = mkdtempSync(
      join(tmpdir(), 'plan-903-phase-cleanup-error-'),
    );
    const firstTemp = join(temp, '1440x1000.png.tmp');
    const secondTemp = join(temp, '320x640.png.tmp');
    try {
      let captures = 0;
      const cleanupAttempts: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      const cleanupFailure = new Error('fixture cleanup unlink failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport) => {
            captures += 1;
            const tempPath = join(temp, `${viewport.label}.png.tmp`);
            writeFileSync(tempPath, 'png');
            return captureRecordFor(tempPath, phase, viewport);
          },
          assertRecord: () => {
            if (captures === 2) {
              throw assertionFailure;
            }
          },
          unlink: (path: string) => {
            cleanupAttempts.push(path);
            if (path === firstTemp) {
              throw cleanupFailure;
            }
            unlinkSync(path);
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(
        captures,
        'both viewports captured before the assertion failure',
      ).toBe(2);
      expect(
        cleanupAttempts,
        'every recorded temp path is attempted even after an unlink error',
      ).toEqual([firstTemp, secondTemp]);
      expect(
        existsSync(firstTemp),
        'the failed unlink leaves its temp',
      ).toBe(true);
      expect(
        existsSync(secondTemp),
        'later temps are still removed',
      ).toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('cleans only unpublished temps and still tears down when a partial publish fails', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-903-publish-failure-'));
    const beforeTemp = join(temp, 'before.png.tmp');
    const beforePath = join(temp, 'before.png');
    const afterTempA = join(temp, 'after-a.png.tmp');
    const afterPathA = join(temp, 'after-a.png');
    const afterTempB = join(temp, 'after-b.png.tmp');
    const afterPathB = join(temp, 'after-b.png');
    try {
      writeFileSync(beforeTemp, 'before');
      writeFileSync(afterTempA, 'after-a');
      writeFileSync(afterTempB, 'after-b');
      const renameFailure = new Error('fixture rename failure');
      const cleanupFailure = new Error('fixture cleanup failure');
      const closeFailure = new Error('fixture closeBrowser failure');
      const stopFailure = new Error('fixture stopServer failure');
      const renameCalls: Array<{ readonly from: string; readonly to: string }> =
        [];
      const unlinked: string[] = [];
      const servers: Array<{ readonly name: string }> = [];
      const stopped: unknown[] = [];
      let browserClosed = false;

      await expect(
        runCapture({
          repoRoot: temp,
          beforeRoot: join(temp, 'before-root'),
          afterRoot: join(temp, 'after-root'),
          env: { PREVIEW_PORT: '4310' },
          prepareProductRoot: () => {},
          computeDigest: () => ({
            sha256: '0'.repeat(64),
            files: {},
          }),
          assertProductTrees: () => {},
          buildTree: () => {},
          startPreview: (root: string) => {
            const server = { name: root };
            servers.push(server);
            return server;
          },
          stopServer: async (server: unknown) => {
            stopped.push(server);
            if (server === null) {
              throw stopFailure;
            }
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ fake: true }),
          closeBrowser: async () => {
            browserClosed = true;
            throw closeFailure;
          },
          capturePhase: async (_browser, _origin, phase) => {
            if (phase === 'before') {
              return [
                { name: 'before.png', tempPath: beforeTemp, path: beforePath },
              ];
            }
            return [
              { name: 'after-a.png', tempPath: afterTempA, path: afterPathA },
              { name: 'after-b.png', tempPath: afterTempB, path: afterPathB },
            ];
          },
          assertTargets: () => {},
          mkdir: () => {},
          rename: (from: string, to: string) => {
            renameCalls.push({ from, to });
            if (from === afterTempA) {
              throw renameFailure;
            }
            renameSync(from, to);
          },
          unlink: (path: string) => {
            unlinked.push(path);
            unlinkSync(path);
            throw cleanupFailure;
          },
          writeFile: () => {
            throw new Error(
              'the report must not be written after a failed publish',
            );
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(renameFailure);

      expect(renameCalls).toEqual([
        { from: beforeTemp, to: beforePath },
        { from: afterTempA, to: afterPathA },
      ]);
      expect(
        unlinked,
        'only the unpublished temp files are cleaned up',
      ).toEqual([afterTempA, afterTempB]);
      expect(existsSync(beforePath), 'published evidence stays').toBe(true);
      expect(existsSync(afterTempA), 'unpublished temp A is removed').toBe(
        false,
      );
      expect(existsSync(afterTempB), 'unpublished temp B is removed').toBe(
        false,
      );
      expect(
        existsSync(afterPathA),
        'failed rename creates no final file',
      ).toBe(false);
      expect(
        browserClosed,
        'browser closes even though cleanup and later teardown throw',
      ).toBe(true);
      expect(
        stopped,
        'every preview stop still runs after cleanup and teardown errors',
      ).toEqual([servers[0], null, servers[1]]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('propagates the first teardown failure after a successful publish and still stops later servers', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-903-teardown-failure-'));
    const beforeRoot = join(temp, 'before-root');
    const afterRoot = join(temp, 'after-root');
    const beforeTemp = join(temp, 'before.png.tmp');
    const beforePath = join(temp, 'before.png');
    const afterTemp = join(temp, 'after.png.tmp');
    const afterPath = join(temp, 'after.png');
    try {
      writeFileSync(beforeTemp, 'before');
      writeFileSync(afterTemp, 'after');
      const teardownFailure = new Error('fixture stopServer failure');
      const stopped: unknown[] = [];
      let browserCloseCalls = 0;
      let reportPath = '';
      const recordsFor = (phase: string) => [
        {
          name: `${phase}.png`,
          path: phase === 'before' ? beforePath : afterPath,
          tempPath: phase === 'before' ? beforeTemp : afterTemp,
          phase,
          viewport: {
            label: '1440x1000',
            width: 1440,
            height: 1000,
            deviceScaleFactor: 1,
          },
          url: 'http://127.0.0.1:1/#/records',
          state: {
            h1: '战绩册',
            exportButtonCount: 1,
            exportButton: null,
            recordsEntryCount: 2,
          },
          pageErrors: [],
          png: { width: 1440, height: 1000 },
          sha256: '0'.repeat(64),
        },
      ];
      await expect(
        runCapture({
          repoRoot: temp,
          beforeRoot,
          afterRoot,
          env: { PREVIEW_PORT: '4310' },
          prepareProductRoot: () => {},
          computeDigest: () => ({
            sha256: '0'.repeat(64),
            files: {},
          }),
          assertProductTrees: () => {},
          buildTree: () => {},
          startPreview: (root: string) => ({ name: root }),
          stopServer: async (server: unknown) => {
            stopped.push(server);
            if (server === null) {
              throw teardownFailure;
            }
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ version: () => '1.0.0' }),
          closeBrowser: async () => {
            browserCloseCalls += 1;
          },
          capturePhase: async (_browser, _origin, phase) => recordsFor(phase),
          assertTargets: () => {},
          mkdir: () => {},
          rename: (from: string, to: string) => {
            renameSync(from, to);
          },
          unlink: () => {},
          writeFile: (path: string) => {
            reportPath = path;
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(teardownFailure);

      expect(
        browserCloseCalls,
        'the browser closes before the failing stop',
      ).toBe(1);
      expect(stopped, 'later preview stops still run after a stop error').toEqual([
        { name: beforeRoot },
        null,
        { name: afterRoot },
      ]);
      expect(reportPath, 'the successful run still wrote its report').toBe(
        join(temp, 'evidence', 'plan-903', 'capture-report.json'),
      );
      expect(existsSync(beforePath), 'published before evidence stays').toBe(
        true,
      );
      expect(existsSync(afterPath), 'published after evidence stays').toBe(
        true,
      );
      expect(existsSync(beforeTemp), 'published before temp is gone').toBe(
        false,
      );
      expect(existsSync(afterTemp), 'published after temp is gone').toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});

describe('evidence/plan-903 preview port guard', () => {
  it('rejects an overflowing pair before side effects and accepts 65534', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-903-port-guard-'));
    try {
      const beforeRoot = join(temp, 'before');
      const afterRoot = join(temp, 'after');
      const mkdirCalls: string[] = [];
      const prepared: string[] = [];
      const built: string[] = [];
      const started: Array<{ root: string; port: number }> = [];
      const assertPorts: number[] = [];
      const origins: Array<{ phase: string; origin: string }> = [];

      let overflowError: unknown = null;
      try {
        await runCapture({
          repoRoot: temp,
          env: { PREVIEW_PORT: '65535' },
          afterCommitArg: AFTER_PRODUCT_COMMIT,
          beforeRoot,
          afterRoot,
          prepareProductRoot: (root: string) => {
            prepared.push(root);
          },
          computeDigest: () => ({ sha256: '0'.repeat(64), files: {} }),
          assertProductTrees: () => {},
          buildTree: () => {
            built.push('build');
          },
          startPreview: (root: string, port: number) => {
            started.push({ root, port });
            return { root };
          },
          stopServer: async () => {},
          assertPort: async (port: number) => {
            assertPorts.push(port);
          },
          waitForPreview: async () => {},
          launchBrowser: async () => ({ version: () => '1.0.0' }),
          closeBrowser: async () => {},
          capturePhase: async (_browser, origin: string, phase: string) => {
            origins.push({ phase, origin });
            return [];
          },
          assertTargets: () => {},
          mkdir: (path: string) => {
            mkdirCalls.push(path);
          },
          rename: () => {},
          unlink: () => {},
          writeFile: () => {},
          log: { log: () => {} },
        });
      } catch (error) {
        overflowError = error;
      }

      expect(
        overflowError,
        'PREVIEW_PORT=65535 必须在任何副作用前抛出',
      ).toBeInstanceOf(Error);
      const message = (overflowError as Error).message;
      expect(message).toContain('PREVIEW_PORT');
      expect(message).toContain('1..65535');
      expect(mkdirCalls, '端口校验必须先于 mkdir').toEqual([]);
      expect(prepared, '端口校验必须先于产品树准备').toEqual([]);
      expect(built, '端口校验必须先于构建').toEqual([]);
      expect(started, '端口校验必须先于预览').toEqual([]);

      await runCapture({
        repoRoot: temp,
        env: { PREVIEW_PORT: '65534' },
        afterCommitArg: AFTER_PRODUCT_COMMIT,
        beforeRoot,
        afterRoot,
        prepareProductRoot: () => {},
        computeDigest: () => ({ sha256: '0'.repeat(64), files: {} }),
        assertProductTrees: () => {},
        buildTree: () => {},
        startPreview: (root: string, port: number) => {
          started.push({ root, port });
          return { root };
        },
        stopServer: async () => {},
        assertPort: async (port: number) => {
          assertPorts.push(port);
        },
        waitForPreview: async () => {},
        launchBrowser: async () => ({ version: () => '1.0.0' }),
        closeBrowser: async () => {},
        capturePhase: async (_browser, origin: string, phase: string) => {
          origins.push({ phase, origin });
          return [];
        },
        assertTargets: () => {},
        mkdir: () => {},
        rename: () => {},
        unlink: () => {},
        writeFile: () => {},
        log: { log: () => {} },
      });

      expect(
        assertPorts,
        '65534 必须解析为 65534/65535 配对端口',
      ).toEqual([65534, 65535]);
      expect(started).toEqual([
        { root: beforeRoot, port: 65535 },
        { root: afterRoot, port: 65534 },
      ]);
      expect(origins).toEqual([
        { phase: 'before', origin: 'http://127.0.0.1:65535' },
        { phase: 'after', origin: 'http://127.0.0.1:65534' },
      ]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});

/**
 * Contract guards for `evidence/plan-903/provenance.mjs`: the module pins the
 * `git archive da8ceedb` / `git archive 5e1221fc` product trees so the #903
 * screenshots cannot be labelled with one commit while building another tree.
 *
 * The tests never shell out to git. The pinned manifests are fixture data; the
 * drift scenarios run against small temporary product fixtures.
 */

const PINNED_BEFORE_FILE_COUNT = BEFORE_FILE_COUNT;
const PINNED_AFTER_FILE_COUNT = AFTER_FILE_COUNT;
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
  const root = mkdtempSync(join(tmpdir(), 'plan-903-provenance-'));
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

describe('evidence/plan-903/provenance', () => {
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
      [BEFORE_PRODUCT_TREE_FILES, PINNED_BEFORE_FILE_COUNT, 'Before'],
      [AFTER_PRODUCT_TREE_FILES, PINNED_AFTER_FILE_COUNT, 'After'],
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
          fileCount: PINNED_BEFORE_FILE_COUNT,
          files: BEFORE_PRODUCT_TREE_FILES,
          label: 'before',
        },
      ],
      [
        AFTER_PRODUCT_TREE_MANIFEST_PATH,
        {
          commit: AFTER_COMMIT,
          productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
          fileCount: PINNED_AFTER_FILE_COUNT,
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
      expect(cliManifest, `${expected.label} CLI --manifest 输出必须逐字节复现清单`).toBe(
        readText(path),
      );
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

      writeFileSync(join(root, 'src', 'app', 'extra.ts'), 'export const extra = 1;\n');
      expect(driftMessage(() => assertBeforeProductTree(root, expected))).toContain(
        'added: src/app/extra.ts',
      );
      expect(driftMessage(() => assertAfterProductTree(root, expected))).toContain(
        'added: src/app/extra.ts',
      );
    });
  });

  it('reports both lanes when both pinned trees drift', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-903-provenance-pair-'));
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
      expect(message).toContain('pinned #903 Before product tree');
      expect(message).toContain('pinned #903 After product tree');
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

  it('prints the computed manifest with --manifest and exits non-zero on drift', () => {
    withFixture((root, expected) => {
      const files = Object.fromEntries(
        Object.keys(expected.files)
          .sort()
          .map((file) => [file, expected.files[file]]),
      );
      for (const [lane, commit, digest, label] of [
        ['before', BEFORE_COMMIT, BEFORE_PRODUCT_TREE_SHA256, 'Before'],
        ['after', AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256, 'After'],
      ] as const) {
        const payload = {
          commit,
          productTreeSha256: expected.sha256,
          fileCount: Object.keys(files).length,
          files,
        };
        const result = runProvenanceCli(
          [root, '--lane', lane, '--manifest'],
          tmpdir(),
        );
        expect(result.status, `${label} 漂移时自检入口必须非零退出`).toBe(1);
        expect(result.stdout).toBe(`${JSON.stringify(payload, null, 2)}\n`);
        expect(result.stderr).toContain(
          `does not match the pinned #903 ${label} product tree`,
        );
        expect(result.stderr).toContain(digest);
      }

      const bogus = runProvenanceCli(['--lane', 'nope'], tmpdir());
      expect(bogus.status).toBe(1);
      expect(bogus.stderr).toContain('--lane must be "before" or "after"');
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
