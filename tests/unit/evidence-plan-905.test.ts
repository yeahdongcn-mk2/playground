import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';

/**
 * Structure guard for the #905 work-item-0 Before / After evidence:
 * the `#/records` page before and after the import / export entries landed.
 *
 * The committed PNGs are produced by `evidence/plan-905/capture.mjs` inside the
 * fixed Playwright container. This suite does not run the capture; it re-reads
 * the committed bytes and fails when the file list, PNG sizes, sha256 values,
 * observed entries, README table or report metadata drift away from the
 * recorded evidence.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-905');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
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
/** A command that would write the current HEAD into the After commit marker. */
const HEAD_MARKER_COMMAND =
  /git\s+rev-parse\s+HEAD\s*>\s*\S*plan-905-after-commit/;
const PNG_SIGNATURE = '89504e470d0a1a0a';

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

function readmeRows(): Map<string, ReadmeRow> {
  cachedReadmeRows ??= parseReadmeRows(readme());
  return cachedReadmeRows;
}

function readmeGeometry(): Map<string, { exportBox: string; importBox: string }> {
  cachedReadmeGeometry ??= parseReadmeGeometry(readme());
  return cachedReadmeGeometry;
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
    expect(
      script(),
      'capture.mjs 使用说明必须显式固定 After 产品提交',
    ).toContain(AFTER_COMMIT_FLAG);
    expect(
      script(),
      'capture.mjs 不能把 git HEAD 写进 After 产品提交文件',
    ).not.toMatch(HEAD_MARKER_COMMAND);
    expect(script(), 'capture.mjs 缺少非法 --after-commit 的专用错误').toContain(
      '--after-commit must be a 40-character lowercase git sha',
    );
  });

  it('records the pinned build, viewport, theme and seed in the report', () => {
    expect(report().baselineCommit, 'Before 基线 commit').toBe(BASELINE_COMMIT);
    expect(report().baselineShort).toBe(BASELINE_SHORT);
    expect(report().afterCommit, 'After 产品 commit').toBe(AFTER_COMMIT);
    expect(report().afterShort).toBe(AFTER_SHORT);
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
