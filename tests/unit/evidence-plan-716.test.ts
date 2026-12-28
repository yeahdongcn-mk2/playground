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
} from '../../evidence/plan-716-records/capture-records.mjs';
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
  assertProductTree,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
  diffProductTree,
  digestProductTreeFiles,
} from '../../evidence/plan-716-records/provenance.mjs';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseDocDimensions } from '../../scripts/lib/screenshot-doc-dims.mjs';

/**
 * Structure guard for the #716 t1 Before / After evidence: the hub's
 * 「战绩册」entry and the read-only `#/records` page.
 *
 * The committed PNGs are produced by
 * `evidence/plan-716-records/capture-records.mjs` inside the fixed Playwright
 * container. This suite does not run the capture; it re-reads the committed
 * bytes and fails when the file list, PNG sizes, sha256 values, README links or
 * the docs index section drift away from the recorded evidence.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-716-records');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture-records.mjs');
const CAPTURE_TYPES_PATH = join(EVIDENCE_DIR, 'capture-records.d.mts');
const PROVENANCE_SCRIPT_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const PROVENANCE_TYPES_PATH = join(EVIDENCE_DIR, 'provenance.d.mts');
const BEFORE_MANIFEST_PATH = join(EVIDENCE_DIR, 'before-product-tree.json');
const AFTER_MANIFEST_PATH = join(EVIDENCE_DIR, 'after-product-tree.json');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_README_PATH = join(DOCS_DIR, 'README.md');

/** Task-start builds the evidence compares: #742's parent and the branch HEAD. */
const BEFORE_COMMIT = 'c0769bf28b7e15b60dbf1fc58c90f00e3b9ce7a5';
const AFTER_COMMIT = 'b87f25e61d65a6627910eb43d9b012ee14363184';
const BEFORE_SHORT = 'c0769bf2';
const AFTER_SHORT = 'b87f25e6';

/** The committed PNG bytes this suite locks; a UI change updates them together. */
const EXPECTED_SHAS: Readonly<Record<string, string>> = {
  'before-hub-1440x1000.png':
    'b48eca116910821d9c62221cef54ba917373a3d89ac8a251f662cd656fc5e9b0',
  'after-hub-1440x1000.png':
    '9014780914290917a8e8dce11c44726458314c7dbfc5d85d296de0fbea1d2114',
  'before-hub-320x640.png':
    '45ba120c12821e3b998521a5df81ab9c92f721d4370cf46b8c58a3df5dd9481f',
  'after-hub-320x640.png':
    'b39c500327925a6f49ffffbd2dc0fe97922992dfddd765dcbb036d17c5997860',
  'before-records-1440x1000.png':
    'a42983c884d76efa76635e69bc2d44292bd4ee43de1fb077c94d453738ee19c6',
  'after-records-1440x1000.png':
    '6f4c1cdd53047e6dce59f94ea804474136cfd3f8983dc6cc4dc1d9a26e0437fb',
  'before-records-320x640.png':
    'e167e997b30a6971cffd447ac9a0fd3688d3f950b06424696cad71874ae43bb1',
  'after-records-320x640.png':
    '87559cfd461f5fdf7071290ae5c932db29438f5fc1e57265573c6b7568933d35',
};

const PHASES = ['before', 'after'] as const;
const PAGES = ['hub', 'records'] as const;
type Phase = (typeof PHASES)[number];
type PageName = (typeof PAGES)[number];

const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // The evidence keeps DPR 1 for both viewports so every PNG matches the CSS
  // viewport exactly.
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
] as const;

const DOCS_HEADING =
  '## 战绩册入口与 #/records Before/After 来源（Issue #716 / 子任务 1）';
const REPRODUCTION_COMMAND =
  'npm run screenshots:container -- evidence/plan-716-records/capture-records.mjs';
const RESULT_LABELS: Readonly<Record<string, string>> = {
  won: '胜利',
  lost: '失败',
  ended: '结束',
};

/**
 * Per-file timeout for the provenance guards that spawn the real capture script.
 *
 * Each case starts Node and imports the capture script's dependencies, so on a
 * busy host (1-minute load average above 20) a spawn can overrun vitest's
 * 5000ms default even though the guard aborts before any Vite build or browser
 * launch. The 20s budget only relaxes how long a test waits: every assertion
 * still runs, so a genuinely hung spawn still fails instead of being hidden.
 */
const PROVENANCE_SPAWN_TEST_TIMEOUT_MS = 20_000;
vi.setConfig({ testTimeout: PROVENANCE_SPAWN_TEST_TIMEOUT_MS });

interface CaptureBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface CaptureEntry {
  readonly tag: string;
  readonly href: string | null;
  readonly gameId: string | null;
  readonly text: string;
}

interface CaptureState {
  readonly title: string;
  readonly h1Count: number;
  readonly h1: string | null;
  readonly bodyText: string;
  readonly hubCount: number;
  readonly routeErrorCount: number;
  readonly recordsPageCount: number;
  readonly hubRecordsEntryCount: number;
  readonly recordsEntryCount: number;
  readonly recordsEntry: CaptureEntry | null;
  readonly recordsEntryBox: CaptureBox | null;
  readonly recordsEntries: readonly CaptureEntry[];
  readonly recordsClearCount: number;
  readonly recordsEmptyCount: number;
  readonly recordsLinkCount: number;
  readonly prefersReducedMotion: boolean;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

interface SeededRecord {
  readonly at: number;
  readonly card: {
    readonly gameId: string;
    readonly gameTitle: string;
    readonly result: string;
    readonly primaryNumber: number;
    readonly secondaryNumbers: readonly number[];
    readonly timeLabel: string;
    readonly accent: string;
  };
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly page: PageName;
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly url: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: CaptureState;
  readonly pageErrors: readonly string[];
}

interface ProductTreeReport {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface BuiltTreeReport {
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface CaptureReport {
  readonly engine: string;
  readonly browserVersion: string;
  readonly captureCommand: string;
  readonly imageDigest: string;
  readonly previewPort: number;
  readonly beforePort: number;
  readonly beforeCommit: string;
  readonly afterCommit: string;
  readonly provenance: {
    readonly before: ProductTreeReport;
    readonly after: ProductTreeReport;
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: BuiltTreeReport;
  readonly beforeBuildTree: BuiltTreeReport;
  readonly seededHistoryKey: string;
  readonly seededRecords: readonly SeededRecord[];
  readonly phases: readonly string[];
  readonly pages: readonly string[];
  readonly viewports: ReadonlyArray<{
    readonly label: string;
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  }>;
  readonly rows: readonly CaptureRow[];
}

interface ReadmeRow {
  readonly file: string;
  readonly page: string;
  readonly phase: Phase;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly sha256: string;
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function expectedFiles(): string[] {
  return PHASES.flatMap((phase) =>
    PAGES.flatMap((page) =>
      VIEWPORTS.map((viewport) => `${phase}-${page}-${viewport.label}.png`),
    ),
  ).sort();
}

function rowFor(
  report: CaptureReport,
  phase: Phase,
  page: PageName,
  viewport: string,
): CaptureRow {
  const matches = report.rows.filter(
    (candidate) =>
      candidate.phase === phase &&
      candidate.page === page &&
      candidate.viewport === viewport,
  );
  expect(
    matches,
    `capture-report.json 应有且仅有一行 ${phase}/${page}/${viewport}`,
  ).toHaveLength(1);
  const [row] = matches;
  if (row === undefined) {
    throw new Error(`capture-report.json 缺少 ${phase}/${page}/${viewport}`);
  }
  return row;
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
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[4] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[6] ?? '');
    const rawPhase = cells[3];
    const rawPage = (cells[2] ?? '').replace(/`/g, '');
    const pageName: PageName | null =
      rawPage === '大厅' ? 'hub' : rawPage === '#/records' ? 'records' : null;
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      shaMatch?.[1] === undefined ||
      pageName === null ||
      (rawPhase !== 'Before' && rawPhase !== 'After')
    ) {
      continue;
    }
    const phase: Phase = rawPhase === 'Before' ? 'before' : 'after';
    const file = fileMatch[1];
    if (rows.has(file)) {
      throw new Error(`README 截图表格重复登记了 ${file}`);
    }
    rows.set(file, {
      file,
      page: pageName,
      phase,
      cssWidth: Number(sizeMatch[1]),
      cssHeight: Number(sizeMatch[2]),
      width: Number(sizeMatch[3]),
      height: Number(sizeMatch[4]),
      deviceScaleFactor: Number(cells[5]),
      sha256: shaMatch[1],
    });
  }
  return rows;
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

/** Every repository-local Markdown link target in one README. */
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

const readme = readText(README_PATH);
const script = readText(SCRIPT_PATH);
const report = JSON.parse(readText(REPORT_PATH)) as CaptureReport;
const docsReadme = readText(DOCS_README_PATH);
const readmeRows = parseReadmeRows(readme);
const docs = docsSection(docsReadme, DOCS_HEADING);

describe('evidence/plan-716-records', () => {
  it('commits the capture script, test types, README, report, provenance and exactly eight PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture-records.mjs 不存在').toBe(true);
    expect(existsSync(CAPTURE_TYPES_PATH), 'capture-records.d.mts 不存在').toBe(
      true,
    );
    expect(existsSync(PROVENANCE_SCRIPT_PATH), 'provenance.mjs 不存在').toBe(
      true,
    );
    expect(
      existsSync(PROVENANCE_TYPES_PATH),
      'provenance.d.mts 不存在',
    ).toBe(true);
    expect(existsSync(BEFORE_MANIFEST_PATH), 'before-product-tree.json 不存在').toBe(
      true,
    );
    expect(existsSync(AFTER_MANIFEST_PATH), 'after-product-tree.json 不存在').toBe(
      true,
    );
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.png'))
        .sort(),
      'evidence/plan-716-records 的 PNG 文件清单',
    ).toEqual(expectedFiles());
  });

  it('declares a real container capture, not a mockup', () => {
    for (const text of [readme, docs]) {
      expect(text, 'README 必须声明真实 Chromium 采集').toContain('真实 Chromium');
      expect(text, 'README 必须声明不是 mockup').toContain('不是 mockup');
    }
    expect(readme, 'README 缺少 headless 说明').toContain('headless');
    expect(readme, 'README 缺少容器采集说明').toContain('容器');
    for (const marker of [
      'evidence/plan-716-records/capture-records.mjs',
      'printCaptureTargets',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'reducedMotion',
      'zh-CN',
      'colorScheme',
      'networkidle',
      'SEEDED_RECORDS',
      'assertBeforeHub',
      'assertAfterHub',
      'assertBeforeRecords',
      'assertAfterRecords',
      'renameSync',
      'assertProductTree',
      'assertRecordedAfterCommit',
      'BEFORE_PRODUCT_TREE',
      'afterBuildTree',
      '.plan/plan-716-after',
    ]) {
      expect(script, `capture-records.mjs 缺少 ${marker} 声明`).toContain(marker);
    }
  });

  it('records the two builds, the shared context and the seeded real cards', () => {
    expect(report.engine, 'capture-report.json engine').toBe('Chromium');
    expect(report.browserVersion, '浏览器版本').toMatch(/^\d+\.\d+\.\d+/);
    expect(report.captureCommand, 'capture-report.json 采集命令').toBe(
      REPRODUCTION_COMMAND,
    );
    expect(
      report.imageDigest,
      'capture-report.json 必须来自固定 Playwright 容器镜像',
    ).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(report.beforeCommit, 'Before 构建 commit').toBe(BEFORE_COMMIT);
    expect(report.afterCommit, 'After 构建 commit').toBe(AFTER_COMMIT);
    expect(report.previewPort, 'After preview 端口').toBe(4206);
    expect(report.phases, 'capture-report.json phases').toEqual([...PHASES]);
    expect(report.pages, 'capture-report.json pages').toEqual([...PAGES]);
    expect(report.viewports, 'capture-report.json viewports').toEqual(
      VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
        label,
        width,
        height,
        deviceScaleFactor,
      })),
    );
    expect(
      report.seededRecords.map((record) => record.card.gameId),
      '预置的真实战绩顺序（新在前）',
    ).toEqual(['snake', 'tetris', 'minesweeper']);
    expect(report.seededRecords.length).toBe(3);
    expect(report.seededHistoryKey).toBe(
      'playground:v1:report.history',
    );
  });

  it('records the pinned commits, product-tree digests and the actual built trees', () => {
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: Object.keys(BEFORE_PRODUCT_TREE_FILES).length,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: Object.keys(AFTER_PRODUCT_TREE_FILES).length,
    });
    expect(report.provenance.productTreeRoots).toEqual([...PRODUCT_TREE_ROOTS]);
    // The built trees are real archives and must hash to the pinned manifests.
    expect(report.afterBuildTree).toEqual({
      root: '.plan/plan-716-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: Object.keys(AFTER_PRODUCT_TREE_FILES).length,
    });
    expect(report.beforeBuildTree).toEqual({
      root: '.plan/plan-716-before',
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: Object.keys(BEFORE_PRODUCT_TREE_FILES).length,
    });
  });

  it('keeps every PNG at the audited IHDR size and sha256, in the report and README', () => {
    expect(
      report.rows.length,
      'capture-report.json rows 应为 2 个页面 × 2 个视口 × Before/After 共 8 行',
    ).toBe(8);
    expect(
      report.rows.map((row) => row.file).sort(),
      'capture-report.json 的 PNG 文件清单',
    ).toEqual(expectedFiles());
    expect(
      [...readmeRows.keys()].sort(),
      'README 截图表格的 PNG 文件清单',
    ).toEqual(expectedFiles());

    for (const phase of PHASES) {
      for (const page of PAGES) {
        for (const viewport of VIEWPORTS) {
          const row = rowFor(report, phase, page, viewport.label);
          const file = row.file;
          const path = join(EVIDENCE_DIR, file);
          expect(existsSync(path), `缺少 PNG 文件 ${file}`).toBe(true);
          if (!existsSync(path)) {
            continue;
          }

          const bytes = readFileSync(path);
          expect(
            bytes.subarray(0, 8).toString('hex'),
            `PNG ${file} 的文件头不是 PNG 签名`,
          ).toBe('89504e470d0a1a0a');
          expect(bytes.readUInt32BE(8), `PNG ${file} 的 IHDR 长度`).toBe(13);
          expect(bytes.toString('ascii', 12, 16), `PNG ${file} 的 IHDR`).toBe(
            'IHDR',
          );
          const header = {
            width: bytes.readUInt32BE(16),
            height: bytes.readUInt32BE(20),
          };
          const actualSha = sha256(path);

          expect(
            EXPECTED_SHAS[file],
            `测试缺少 ${file} 的锁定 sha256`,
          ).toBeDefined();
          expect(actualSha, `PNG ${file} 的锁定 sha256`).toBe(
            EXPECTED_SHAS[file],
          );
          expect(row.phase, `${file} 的版本`).toBe(phase);
          expect(row.page, `${file} 的页面`).toBe(page);
          expect(row.viewport, `${file} 的视口`).toBe(viewport.label);
          expect(
            row.deviceScaleFactor,
            `${file} 的 deviceScaleFactor`,
          ).toBe(viewport.deviceScaleFactor);
          expect(row.png, `${file} 记录的 PNG 尺寸`).toEqual({
            width: viewport.width,
            height: viewport.height,
          });
          expect(header, `PNG ${file} 的 IHDR 实际尺寸`).toEqual(row.png);
          expect(
            row.sha256,
            `${file} 记录的 sha256 与实际 PNG 不一致`,
          ).toBe(actualSha);

          const readmeRow = readmeRows.get(file);
          expect(readmeRow, `README 截图表格缺少 PNG ${file} 的行`).toBeDefined();
          if (readmeRow !== undefined) {
            expect(readmeRow.phase, `README ${file} 的版本`).toBe(phase);
            expect(readmeRow.page, `README ${file} 的页面`).toBe(page);
            expect(
              { width: readmeRow.cssWidth, height: readmeRow.cssHeight },
              `README ${file} 的 CSS 视口`,
            ).toEqual({ width: viewport.width, height: viewport.height });
            expect(
              { width: readmeRow.width, height: readmeRow.height },
              `README ${file} 的 PNG 尺寸`,
            ).toEqual(row.png);
            expect(
              readmeRow.deviceScaleFactor,
              `README ${file} 的 DPR`,
            ).toBe(viewport.deviceScaleFactor);
            expect(
              readmeRow.sha256,
              `README ${file} 的 sha256 与实际 PNG 不一致`,
            ).toBe(actualSha);
          }
          expect(
            readme,
            `README 缺少 PNG ${file} 的 Markdown 图片链接`,
          ).toContain(`](${file})`);
        }
      }
    }
  });

  it('uses one URL, theme, wait condition and viewport for each Before/After pair', () => {
    for (const page of PAGES) {
      for (const viewport of VIEWPORTS) {
        const before = rowFor(report, 'before', page, viewport.label);
        const after = rowFor(report, 'after', page, viewport.label);
        const hash = (url: string): string => new URL(url).hash;
        expect(hash(after.url), `${page} ${viewport.label} 的 URL`).toBe(
          hash(before.url),
        );
        if (page === 'records') {
          expect(hash(before.url)).toBe('#/records');
        }
        for (const row of [before, after]) {
          expect(
            row.state.prefersReducedMotion,
            `${row.file}: 必须使用 reduced-motion 上下文`,
          ).toBe(true);
          expect(row.state.scrollY, `${row.file}: 滚动位置`).toBe(0);
          expect(
            row.state.clientWidth,
            `${row.file}: 视口 CSS 宽度`,
          ).toBe(viewport.width);
          expect(
            row.state.scrollWidth,
            `${row.file}: 不应有横向溢出`,
          ).toBe(row.state.clientWidth);
          expect(row.pageErrors, `${row.file}: 不应有 pageerror`).toEqual([]);
          expect(row.state.h1Count, `${row.file}: 唯一 h1`).toBe(1);
        }
      }
    }
  });

  it('asserts the Before hub has no entry and #/records is not found', () => {
    for (const viewport of VIEWPORTS) {
      const hub = rowFor(report, 'before', 'hub', viewport.label);
      expect(hub.state.hubCount, `${hub.file}: 大厅已渲染`).toBe(1);
      expect(
        hub.state.hubRecordsEntryCount,
        `${hub.file}: Before 不能有战绩册入口`,
      ).toBe(0);
      expect(
        hub.state.recordsLinkCount,
        `${hub.file}: Before 不能有 #/records 链接`,
      ).toBe(0);
      expect(
        hub.state.bodyText,
        `${hub.file}: Before 大厅不能出现「战绩册」`,
      ).not.toContain('战绩册');

      const records = rowFor(report, 'before', 'records', viewport.label);
      expect(records.url.endsWith('/#/records')).toBe(true);
      expect(records.state.recordsPageCount, `${records.file}: 没有记录页`).toBe(
        0,
      );
      expect(records.state.recordsEntryCount, `${records.file}: 没有记录行`).toBe(
        0,
      );
      expect(records.state.h1, `${records.file}: 未找到页 h1`).toBe(
        '没有找到这个页面',
      );
      expect(
        records.state.bodyText,
        `${records.file}: 未找到页文案`,
      ).toContain('路由 #records 不存在');
    }
  });

  it('asserts the After hub entry and the three seeded records', () => {
    for (const viewport of VIEWPORTS) {
      const hub = rowFor(report, 'after', 'hub', viewport.label);
      expect(
        hub.state.hubRecordsEntryCount,
        `${hub.file}: 战绩册入口数量`,
      ).toBe(1);
      const entry = hub.state.recordsEntry;
      expect(entry, `${hub.file}: 战绩册入口`).not.toBeNull();
      expect(entry?.tag, `${hub.file}: 入口是原生链接`).toBe('A');
      expect(entry?.href, `${hub.file}: 入口 href`).toBe('#/records');
      expect(entry?.text, `${hub.file}: 入口文案`).toContain('战绩册');
      const box = hub.state.recordsEntryBox;
      expect(box, `${hub.file}: 入口必须有可见盒`).not.toBeNull();
      expect(box?.y, `${hub.file}: 入口在首屏内`).toBeGreaterThanOrEqual(0);
      expect(box?.bottom, `${hub.file}: 入口在首屏内`).toBeLessThanOrEqual(
        viewport.height,
      );
      expect(box?.x, `${hub.file}: 入口不横向溢出`).toBeGreaterThanOrEqual(0);
      expect(box?.right, `${hub.file}: 入口不横向溢出`).toBeLessThanOrEqual(
        viewport.width + 0.5,
      );

      const records = rowFor(report, 'after', 'records', viewport.label);
      expect(records.url.endsWith('/#/records')).toBe(true);
      expect(records.state.h1, `${records.file}: 记录页 h1`).toBe('战绩册');
      expect(
        records.state.title,
        `${records.file}: 记录页 document.title`,
      ).toBe('战绩册 · Playground Arcade');
      expect(
        records.state.recordsPageCount,
        `${records.file}: 记录页数量`,
      ).toBe(1);
      expect(
        records.state.recordsEntryCount,
        `${records.file}: 预置战绩数量`,
      ).toBe(3);
      expect(records.state.recordsClearCount).toBe(1);
      expect(records.state.recordsEmptyCount).toBe(0);

      report.seededRecords.forEach((seeded, index) => {
        const entry = records.state.recordsEntries[index];
        expect(entry, `${records.file}: 第 ${index} 条战绩`).toBeDefined();
        if (entry === undefined || entry === null) {
          return;
        }
        expect(entry.gameId, `${records.file}: 第 ${index} 条顺序`).toBe(
          seeded.card.gameId,
        );
        expect(entry.tag, `${records.file}: 第 ${index} 条是链接`).toBe('A');
        expect(
          entry.href?.startsWith('#/report/'),
          `${records.file}: 第 ${index} 条战报深链`,
        ).toBe(true);
        for (const marker of [
          seeded.card.gameTitle,
          seeded.card.timeLabel,
          '主数字',
          String(seeded.card.primaryNumber),
          RESULT_LABELS[seeded.card.result],
        ]) {
          expect(
            entry.text,
            `${records.file}: 第 ${index} 条缺少「${String(marker)}」`,
          ).toContain(marker);
        }
      });
    }
  });

  it('keeps every README link inside the repository and resolves it', () => {
    const links = localLinks(readme);
    expect(links.length, 'README 应至少有一张 PNG 和来源链接').toBeGreaterThan(
      8,
    );
    for (const target of links) {
      const path = resolve(EVIDENCE_DIR, target);
      expect(existsSync(path), `README 相对链接指向不存在的文件：${target}`).toBe(
        true,
      );
    }
  });

  it('indexes the evidence in docs/screenshots/README.md without adding PNG rows', () => {
    for (const marker of [
      DOCS_HEADING,
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      REPRODUCTION_COMMAND,
      'git archive c0769bf2',
      'git archive b87f25e6',
      'mkdir -p .plan/plan-716-before .plan/plan-716-after',
      'before-product-tree.json',
      'after-product-tree.json',
      BEFORE_PRODUCT_TREE_SHA256.slice(0, 8),
      AFTER_PRODUCT_TREE_SHA256.slice(0, 8),
      '1440×1000',
      '320×640',
      'DPR 1',
      '真实 Chromium',
      '不是 mockup',
    ]) {
      expect(docs, `docs 索引章节缺少 ${marker}`).toContain(marker);
    }
    for (const file of expectedFiles()) {
      expect(docs, `docs 索引章节缺少 ${file}`).toContain(file);
      expect(
        docs,
        `docs 索引章节缺少 ${file} 的 sha256`,
      ).toContain(readmeRows.get(file)?.sha256 ?? '<missing>');
    }
    expect(
      docs,
      'docs 索引章节必须链接到证据 README',
    ).toContain('../../evidence/plan-716-records/README.md');
    expect(
      existsSync(join(DOCS_DIR, '..', '..', 'evidence', 'plan-716-records', 'README.md')),
    ).toBe(true);

    // Index-only: the docs table parser must still see no extra screenshot row,
    // and no PNG may be copied into docs/screenshots.
    expect(
      parseDocDimensions(docs),
      'docs 索引章节不能新增尺寸表格行',
    ).toEqual([]);
    expect(
      readdirSync(DOCS_DIR).filter((file) => file.includes('plan-716')),
      'docs/screenshots 不能复制本目录的 PNG',
    ).toEqual([]);
    const manifests = readdirSync(DOCS_DIR).filter((file) =>
      /^capture-sha256-manifest.*\.json$/.test(file),
    );
    expect(manifests.length, 'sha256 清单文件').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readText(join(DOCS_DIR, manifest));
      expect(text, `${manifest} 不能登记 plan-716 证据`).not.toContain(
        'plan-716-records',
      );
      for (const file of expectedFiles()) {
        expect(text, `${manifest} 不能登记 ${file}`).not.toContain(file);
      }
    }
  });
});

/** Extract the fenced shell block that contains the capture command. */
function reproductionBlock(text: string): string {
  for (const match of text.matchAll(/```sh\n([\s\S]*?)```/g)) {
    const block = match[1] ?? '';
    if (block.includes('capture-records.mjs')) {
      return block;
    }
  }
  return '';
}

/**
 * Run the real capture script only as far as the guard under test.
 *
 * A failing After commit / drifted product tree / missing archive aborts before
 * any Vite build or browser launch, so these runs need neither Docker nor
 * screenshots. Each child gets a bounded timeout so an accidental launch names
 * the stuck process instead of hanging the unit suite.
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

const DRIFT_MODIFIED_FILE = 'src/app/app.ts';
const DRIFT_ADDED_FILE = 'src/app/provenance-extra.ts';
const DRIFT_REMOVED_FILE = 'public/favicon.svg';

/**
 * A complete product root whose every file is drifted, plus one explicit added
 * file and one removed pinned file.
 *
 * Writing every pinned path keeps the failure in the added / removed /
 * modified diff instead of the earlier "missing" check, so the test can assert
 * all three categories. Dummy bytes are fine: the guard only compares hashes.
 */
function createDriftedAfterRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'plan-716-after-drift-'));
  for (const file of Object.keys(AFTER_PRODUCT_TREE_FILES)) {
    if (file === DRIFT_REMOVED_FILE) {
      continue;
    }
    const absolute = join(root, file);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, `drifted ${file}\n`);
  }
  writeFileSync(
    join(root, DRIFT_MODIFIED_FILE),
    'export const drifted = true;\n',
  );
  writeFileSync(join(root, DRIFT_ADDED_FILE), 'export const extra = true;\n');
  return root;
}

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

function expectedTreeOf(
  files: Readonly<Record<string, string>>,
): ExpectedTree {
  const manifest: Record<string, string> = {};
  for (const [file, content] of Object.entries(files)) {
    manifest[file] = sha256Text(content);
  }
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

describe('evidence/plan-716-records/provenance', () => {
  it('pins both git archive trees and their committed manifests', () => {
    expect(BEFORE_PRODUCT_COMMIT, 'Before 产品提交').toBe(BEFORE_COMMIT);
    expect(AFTER_PRODUCT_COMMIT, 'After 产品提交').toBe(AFTER_COMMIT);
    expect(PRODUCT_TREE_ROOTS).toEqual([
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

    expect(
      digestProductTreeFiles(BEFORE_PRODUCT_TREE_FILES),
      'Before 固定清单的聚合 sha256',
    ).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(
      digestProductTreeFiles(AFTER_PRODUCT_TREE_FILES),
      'After 固定清单的聚合 sha256',
    ).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(BEFORE_PRODUCT_TREE.sha256).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(BEFORE_PRODUCT_TREE.files).toBe(BEFORE_PRODUCT_TREE_FILES);
    expect(AFTER_PRODUCT_TREE.files).toBe(AFTER_PRODUCT_TREE_FILES);
    expect(Object.isFrozen(BEFORE_PRODUCT_TREE_FILES)).toBe(true);
    expect(Object.isFrozen(AFTER_PRODUCT_TREE_FILES)).toBe(true);
    expect(
      diffProductTree(AFTER_PRODUCT_TREE_FILES, AFTER_PRODUCT_TREE_FILES),
      '自比较不应有差异',
    ).toEqual({ added: [], removed: [], modified: [] });

    expect(
      BEFORE_PRODUCT_TREE_MANIFEST_PATH.endsWith('before-product-tree.json'),
    ).toBe(true);
    expect(
      AFTER_PRODUCT_TREE_MANIFEST_PATH.endsWith('after-product-tree.json'),
    ).toBe(true);
    for (const [manifestPath, commit, sha256, files] of [
      [
        BEFORE_PRODUCT_TREE_MANIFEST_PATH,
        BEFORE_PRODUCT_COMMIT,
        BEFORE_PRODUCT_TREE_SHA256,
        BEFORE_PRODUCT_TREE_FILES,
      ],
      [
        AFTER_PRODUCT_TREE_MANIFEST_PATH,
        AFTER_PRODUCT_COMMIT,
        AFTER_PRODUCT_TREE_SHA256,
        AFTER_PRODUCT_TREE_FILES,
      ],
    ] as const) {
      const manifest = JSON.parse(readText(manifestPath)) as {
        commit: string;
        productTreeSha256: string;
        fileCount: number;
        files: Record<string, string>;
      };
      expect(manifest.commit).toBe(commit);
      expect(manifest.productTreeSha256).toBe(sha256);
      expect(manifest.fileCount).toBe(Object.keys(files).length);
      expect(manifest.files).toEqual({ ...files });
    }
  });

  it('rejects unexpected or malformed explicit After commits', () => {
    expect(assertRecordedAfterCommit(AFTER_COMMIT)).toBe(AFTER_COMMIT);
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      new RegExp(AFTER_COMMIT),
    );
    for (const invalid of [
      AFTER_SHORT,
      AFTER_COMMIT.slice(0, 39),
      `${AFTER_COMMIT}0`,
      AFTER_COMMIT.toUpperCase(),
      '',
      'unavailable',
    ]) {
      expect(
        () => assertRecordedAfterCommit(invalid),
        `非法 After 提交必须拒绝：${invalid}`,
      ).toThrow();
    }
    expect(() => assertRecordedAfterCommit(null)).toThrow(/Pass --after-commit/);
    expect(() => assertRecordedAfterCommit(undefined)).toThrow(
      /Pass --after-commit/,
    );
  });

  it('lists added / removed / modified files when a pinned tree drifts', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-716-provenance-'));
    try {
      writeFixture(root, FIXTURE_FILES);
      const expected = expectedTreeOf(FIXTURE_FILES);
      expect(assertProductTree(root, expected, 'after')).toBe(expected.sha256);
      expect(assertProductTree(root, expected, 'before')).toBe(expected.sha256);

      writeFileSync(
        join(root, 'src/app/main.ts'),
        'export const answer = 43;\n',
      );
      writeFileSync(
        join(root, 'src/app/provenance-extra.ts'),
        'export const extra = true;\n',
      );
      unlinkSync(join(root, 'public/icon.svg'));

      const message = driftMessage(() =>
        assertProductTree(root, expected, 'after'),
      );
      expect(message).toContain(`modified: ${'src/app/main.ts'}`);
      expect(message).toContain('added: src/app/provenance-extra.ts');
      expect(message).toContain('removed: public/icon.svg');
      expect(message).toContain(expected.sha256);

      const actual = computeProductTreeDigest(root);
      expect(diffProductTree(expected.files, actual.files)).toEqual({
        added: ['src/app/provenance-extra.ts'],
        removed: ['public/icon.svg'],
        modified: ['src/app/main.ts'],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps both guards ahead of the builds and records the built trees', () => {
    const source = readText(SCRIPT_PATH);
    const afterGuard = source.indexOf(
      "assertProductTree(afterRoot, AFTER_PRODUCT_TREE, 'after')",
    );
    const beforeGuard = source.indexOf(
      "assertProductTree(beforeRoot, BEFORE_PRODUCT_TREE, 'before')",
    );
    const beforeBuild = source.indexOf('build(beforeRoot');
    const afterBuild = source.indexOf('build(afterRoot');

    expect(afterGuard, '缺少 After 产品树守卫调用').toBeGreaterThanOrEqual(0);
    expect(beforeGuard, '缺少 Before 产品树守卫调用').toBeGreaterThanOrEqual(0);
    expect(beforeBuild, '缺少 Before 构建调用').toBeGreaterThanOrEqual(0);
    expect(afterBuild, '缺少 After 构建调用').toBeGreaterThanOrEqual(0);
    expect(afterGuard, 'After 产品树校验必须早于 Before 构建').toBeLessThan(
      beforeBuild,
    );
    expect(beforeGuard, 'Before 产品树校验必须早于 Before 构建').toBeLessThan(
      beforeBuild,
    );
    expect(afterGuard, 'After 产品树校验必须早于 After 构建').toBeLessThan(
      afterBuild,
    );
    // 旧的 git HEAD 标签回退已删除；marker 也必须经同一个固定提交校验。
    expect(source, '不能再用 git HEAD 作为 After 标签').not.toMatch(
      /execFileSync\(\s*'git',\s*\['rev-parse'/,
    );
    expect(source, 'marker 必须经 assertRecordedAfterCommit 校验').toContain(
      'assertRecordedAfterCommit(marker)',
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
    expect(source, 'marker 回退只能在显式参数缺失时触发').toContain(
      'AFTER_COMMIT_ARG !== null',
    );
    expect(source, 'After 预览必须服务固定归档树').toContain(
      'start(afterRoot',
    );

    // 报告必须同时保留产品提交与真正构建的树，二者可区分。
    expect(source).toContain('provenance: {');
    expect(source).toContain('afterBuildTree: {');
    expect(source).toContain('beforeBuildTree: {');
    expect(source).toContain('root: afterRootLabel');
    expect(source).toContain('productTreeSha256: afterTreeSha256');
    expect(source).toContain('fileCount: afterTreeFileCount');
    expect(source).toContain('afterCommit: AFTER_COMMIT');
  });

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
    // instead of being dropped and falling back to the marker / default.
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

  it('fails on a drifted After tree before Vite builds and lists every drift', () => {
    const root = createDriftedAfterRoot();
    try {
      const result = runCaptureScript(['--after-commit', AFTER_COMMIT], {
        AFTER_ROOT: root,
      });
      expect(result.status, '漂移树必须非零退出').toBe(1);
      expect(result.stdout, '漂移树必须在 vite build 前失败').not.toContain(
        'building',
      );
      expect(result.stderr).toContain(
        'does not match the pinned #716 After product tree',
      );
      expect(result.stderr).toContain(`modified: ${DRIFT_MODIFIED_FILE}`);
      expect(result.stderr).toContain(`added: ${DRIFT_ADDED_FILE}`);
      expect(result.stderr).toContain(`removed: ${DRIFT_REMOVED_FILE}`);
      expect(result.stderr).toContain(AFTER_PRODUCT_TREE_SHA256);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prints the archive preparation command when the After tree is missing', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-716-after-missing-'));
    const emptyPath = join(sandbox, 'empty-path');
    mkdirSync(emptyPath);
    try {
      const result = runCaptureScript(['--after-commit', AFTER_COMMIT], {
        AFTER_ROOT: join(sandbox, 'missing-after'),
        PATH: emptyPath,
      });
      expect(result.status, '缺少 After 树必须非零退出').not.toBe(0);
      expect(result.stdout, '缺少 After 树必须发生在构建前').not.toContain(
        'building',
      );
      expect(result.stderr).toContain('After product tree');
      expect(result.stderr).toContain('git archive b87f25e6');
      expect(result.stderr).toContain('tar -x -C');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('documents the fixed archives, provenance pins and built-tree fields', () => {
    const block = reproductionBlock(readme);
    expect(block, 'README 缺少带采集命令的 sh 代码块').not.toBe('');
    expect(block, '复现块必须展开 Before 归档').toContain(
      'git archive c0769bf2 | tar -x -C .plan/plan-716-before',
    );
    expect(block, '复现块必须展开 After 归档').toContain(
      'git archive b87f25e6 | tar -x -C .plan/plan-716-after',
    );
    expect(block).toContain(
      'mkdir -p .plan/plan-716-before .plan/plan-716-after',
    );
    expect(block).toContain(REPRODUCTION_COMMAND);
    expect(block, '复现命令必须显式带上 --after-commit').toContain(
      `--after-commit ${AFTER_COMMIT}`,
    );
    expect(
      block.indexOf('git archive b87f25e6'),
      'After 归档展开必须早于采集命令',
    ).toBeLessThan(block.indexOf(REPRODUCTION_COMMAND));
    expect(
      readme,
      'README 不能把 git HEAD 写进 After 产品提交文件',
    ).not.toMatch(/git\s+rev-parse\s+HEAD/);
    for (const marker of [
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      'before-product-tree.json',
      'after-product-tree.json',
      'assertProductTree',
      'afterBuildTree',
      'provenance.mjs',
    ]) {
      expect(readme, `README 缺少 provenance 说明：${marker}`).toContain(marker);
    }
    expect(docs, 'docs 索引缺少 After 归档步骤').toContain(
      'git archive b87f25e6 | tar -x -C .plan/plan-716-after',
    );
    expect(docs, 'docs 索引缺少 provenance 说明').toContain(
      'after-product-tree.json',
    );
  });
});

interface FixtureViewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
}

function fixtureRecord(
  dir: string,
  phase: string,
  page: string,
  viewport: FixtureViewport,
) {
  const name = `${phase}-${page}-${viewport.label}.png`;
  const path = join(dir, name);
  const tempPath = `${path}.tmp`;
  return {
    name,
    path,
    tempPath,
    phase,
    page,
    viewport,
    url: `http://127.0.0.1:1/${page === 'records' ? '#/records' : ''}`,
    state: {
      title: '',
      h1Count: 1,
      h1: '',
      bodyText: '',
      hubCount: 1,
      routeErrorCount: 0,
      recordsPageCount: 0,
      hubRecordsEntryCount: 0,
      recordsEntryCount: 0,
      recordsEntry: null,
      recordsEntryBox: null,
      recordsEntries: [],
      recordsClearCount: 0,
      recordsEmptyCount: 0,
      recordsLinkCount: 0,
      prefersReducedMotion: true,
      scrollY: 0,
      scrollWidth: viewport.width,
      clientWidth: viewport.width,
    },
    pageErrors: [],
    png: { width: viewport.width, height: viewport.height },
    sha256: '0'.repeat(64),
  };
}

function preparedTree(rootLabel: string, sha256: string) {
  return { sha256, fileCount: 1, rootLabel };
}

describe('evidence/plan-716-records failure cleanup', () => {
  it('removes every .png.tmp generated by a capturePhase that fails in assertRecord', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-716-phase-cleanup-'));
    try {
      let captures = 0;
      const temps: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, page, viewport) => {
            captures += 1;
            const record = fixtureRecord(temp, phase, page.name, viewport);
            writeFileSync(record.tempPath, 'png');
            temps.push(record.tempPath);
            return record;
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
        'both records were captured before the assertion failure',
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
    const temp = mkdtempSync(join(tmpdir(), 'plan-716-phase-cleanup-error-'));
    const firstTemp = join(temp, 'before-hub-1440x1000.png.tmp');
    const secondTemp = join(temp, 'before-hub-320x640.png.tmp');
    try {
      let captures = 0;
      const cleanupAttempts: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      const cleanupFailure = new Error('fixture cleanup unlink failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, page, viewport) => {
            captures += 1;
            const record = fixtureRecord(temp, phase, page.name, viewport);
            writeFileSync(record.tempPath, 'png');
            return record;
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
        'both records were captured before the assertion failure',
      ).toBe(2);
      expect(
        cleanupAttempts,
        'every recorded temp path is attempted even after an unlink error',
      ).toEqual([firstTemp, secondTemp]);
      expect(existsSync(firstTemp), 'the failed unlink leaves its temp').toBe(
        true,
      );
      expect(existsSync(secondTemp), 'later temps are still removed').toBe(
        false,
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('cleans only unpublished temps and still tears down when a partial publish fails', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-716-publish-failure-'));
    const beforeRoot = join(temp, 'before-root');
    const afterRoot = join(temp, 'after-root');
    const beforeRecord = fixtureRecord(temp, 'before', 'hub', VIEWPORTS[0]);
    const afterA = fixtureRecord(temp, 'after', 'hub', VIEWPORTS[0]);
    const afterB = fixtureRecord(temp, 'after', 'records', VIEWPORTS[0]);
    const reportDir = join(temp, 'evidence', 'plan-716-records');
    const reportTempPath = join(reportDir, 'capture-report.json.tmp');
    const reportPath = join(reportDir, 'capture-report.json');
    try {
      writeFileSync(beforeRecord.tempPath, 'before');
      writeFileSync(afterA.tempPath, 'after-a');
      writeFileSync(afterB.tempPath, 'after-b');
      const renameFailure = new Error('fixture rename failure');
      const cleanupFailure = new Error('fixture cleanup failure');
      const closeFailure = new Error('fixture closeBrowser failure');
      const stopFailure = new Error('fixture stopServer failure');
      const renameCalls: Array<{
        readonly from: string;
        readonly to: string;
      }> = [];
      const unlinked: string[] = [];
      const servers: unknown[] = [];
      const stopped: unknown[] = [];
      let browserClosed = false;
      let reportWrites = 0;

      await expect(
        runCapture({
          repoRoot: temp,
          env: { PREVIEW_PORT: '4310' },
          afterCommitArg: AFTER_PRODUCT_COMMIT,
          beforeRoot,
          afterRoot,
          prepareBefore: () =>
            preparedTree('before-fixture', BEFORE_PRODUCT_TREE_SHA256),
          prepareAfter: () =>
            preparedTree('after-fixture', AFTER_PRODUCT_TREE_SHA256),
          build: () => {},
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
          launchBrowser: async () => ({ version: () => '1.0.0' }),
          closeBrowser: async () => {
            browserClosed = true;
            throw closeFailure;
          },
          capture: async (_browser, _origin, phase: string) =>
            phase === 'before' ? [beforeRecord] : [afterA, afterB],
          assertTargets: () => {},
          rename: (from: string, to: string) => {
            renameCalls.push({ from, to });
            if (from === afterA.tempPath) {
              throw renameFailure;
            }
            renameSync(from, to);
          },
          unlink: (path: string) => {
            unlinked.push(path);
            unlinkSync(path);
            throw cleanupFailure;
          },
          writeFile: (path: string, content: string) => {
            reportWrites += 1;
            writeFileSync(path, content);
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(renameFailure);

      expect(renameCalls).toEqual([
        { from: beforeRecord.tempPath, to: beforeRecord.path },
        { from: afterA.tempPath, to: afterA.path },
      ]);
      expect(
        unlinked,
        'only the unpublished temp files are cleaned up',
      ).toEqual([afterA.tempPath, afterB.tempPath, reportTempPath]);
      expect(reportWrites, 'the report was staged before the failed publish').toBe(
        1,
      );
      expect(existsSync(beforeRecord.path), 'published evidence stays').toBe(
        true,
      );
      expect(existsSync(afterA.tempPath), 'unpublished temp A is removed').toBe(
        false,
      );
      expect(existsSync(afterB.tempPath), 'unpublished temp B is removed').toBe(
        false,
      );
      expect(existsSync(reportTempPath), 'staged report temp is removed').toBe(
        false,
      );
      expect(
        existsSync(afterA.path),
        'failed rename creates no final file',
      ).toBe(false);
      expect(
        existsSync(reportPath),
        'failed publish creates no final report',
      ).toBe(false);
      expect(
        browserClosed,
        'browser closes even though cleanup and teardown throw',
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
    const temp = mkdtempSync(join(tmpdir(), 'plan-716-teardown-failure-'));
    const beforeRoot = join(temp, 'before-root');
    const afterRoot = join(temp, 'after-root');
    const beforeRecord = fixtureRecord(temp, 'before', 'hub', VIEWPORTS[0]);
    const afterRecord = fixtureRecord(temp, 'after', 'records', VIEWPORTS[0]);
    const reportPath = join(
      temp,
      'evidence',
      'plan-716-records',
      'capture-report.json',
    );
    try {
      writeFileSync(beforeRecord.tempPath, 'before');
      writeFileSync(afterRecord.tempPath, 'after');
      const teardownFailure = new Error('fixture closeBrowser failure');
      const servers: unknown[] = [];
      const stopped: unknown[] = [];
      let browserClosed = false;

      await expect(
        runCapture({
          repoRoot: temp,
          env: { PREVIEW_PORT: '4310' },
          afterCommitArg: AFTER_PRODUCT_COMMIT,
          beforeRoot,
          afterRoot,
          prepareBefore: () =>
            preparedTree('before-fixture', BEFORE_PRODUCT_TREE_SHA256),
          prepareAfter: () =>
            preparedTree('after-fixture', AFTER_PRODUCT_TREE_SHA256),
          build: () => {},
          startPreview: (root: string) => {
            const server = { name: root };
            servers.push(server);
            return server;
          },
          stopServer: async (server: unknown) => {
            stopped.push(server);
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ version: () => '1.0.0' }),
          closeBrowser: async () => {
            browserClosed = true;
            throw teardownFailure;
          },
          capture: async (_browser, _origin, phase: string) =>
            phase === 'before' ? [beforeRecord] : [afterRecord],
          assertTargets: () => {},
          log: { log: () => {} },
        }),
      ).rejects.toBe(teardownFailure);

      expect(browserClosed).toBe(true);
      expect(stopped, 'later preview stops still run after a teardown error').toEqual([
        servers[0],
        null,
        servers[1],
      ]);
      expect(existsSync(beforeRecord.path), 'published before evidence stays').toBe(
        true,
      );
      expect(existsSync(afterRecord.path), 'published after evidence stays').toBe(
        true,
      );
      expect(existsSync(beforeRecord.tempPath), 'published before temp is gone').toBe(
        false,
      );
      expect(existsSync(afterRecord.tempPath), 'published after temp is gone').toBe(
        false,
      );
      expect(existsSync(reportPath), 'published report stays').toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});

describe('evidence/plan-716-records preview port guard', () => {
  it('rejects an overflowing pair before side effects and accepts 65534', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-716-port-guard-'));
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
          prepareBefore: () => {
            prepared.push('before');
            return preparedTree('before-fixture', BEFORE_PRODUCT_TREE_SHA256);
          },
          prepareAfter: () => {
            prepared.push('after');
            return preparedTree('after-fixture', AFTER_PRODUCT_TREE_SHA256);
          },
          build: (_root: string, label: string) => {
            built.push(label);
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
          capture: async (_browser, origin: string, phase: string) => {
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
        prepareBefore: () =>
          preparedTree('before-fixture', BEFORE_PRODUCT_TREE_SHA256),
        prepareAfter: () =>
          preparedTree('after-fixture', AFTER_PRODUCT_TREE_SHA256),
        build: () => {},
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
        capture: async (_browser, origin: string, phase: string) => {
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

  it(
    'rejects an overflowing PREVIEW_PORT pair before touching an existing After tree and accepts 65534',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-716-port-guard-'));
      const afterRoot = createDriftedAfterRoot();
      try {
        const overflow = runCaptureScript(['--after-commit', AFTER_COMMIT], {
          PREVIEW_PORT: '65535',
          AFTER_ROOT: afterRoot,
          BEFORE_ROOT: join(temp, 'missing-before'),
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('1..65535');
        expect(overflow.stderr, '端口校验必须先于树准备').not.toContain(
          'After product tree',
        );
        expect(overflow.stdout, '失败必须发生在构建开始前').not.toContain(
          'building',
        );
        expect(
          existsSync(join(afterRoot, 'node_modules')),
          '端口校验失败时不能改动已存在的 After 树',
        ).toBe(false);

        const highestAcceptable = runCaptureScript(
          ['--after-commit', AFTER_COMMIT],
          {
            PREVIEW_PORT: '65534',
            AFTER_ROOT: afterRoot,
            BEFORE_ROOT: join(temp, 'missing-before'),
          },
        );
        expect(highestAcceptable.status).toBe(1);
        expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
        // Reaching tree preparation proves the 65534/65535 pair passed the
        // port guard; the drifted fixture stops before any Vite build.
        expect(highestAcceptable.stderr).toContain(
          'does not match the pinned #716 After product tree',
        );
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
      } finally {
        rmSync(temp, { recursive: true, force: true });
        rmSync(afterRoot, { recursive: true, force: true });
      }

      expect(script).toMatch(
        /const \{\s*port: afterPort,\s*pairedPort: beforePort\s*\} =\s*parsePreviewPortPair\(\s*env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(script).not.toContain('parsePreviewPort(');
      expect(script).not.toContain('afterPort + 1');
      expect(script).toContain('start(beforeRoot, beforePort)');
      expect(script).toContain('start(afterRoot, afterPort)');
    },
    60_000,
  );
});
