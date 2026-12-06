import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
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
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_README_PATH = join(DOCS_DIR, 'README.md');

/** Task-start builds the evidence compares: #742's parent and the branch HEAD. */
const BEFORE_COMMIT = 'c0769bf28b7e15b60dbf1fc58c90f00e3b9ce7a5';
const AFTER_COMMIT = 'b87f25e61d65a6627910eb43d9b012ee14363184';
const BEFORE_SHORT = 'c0769bf2';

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

interface CaptureReport {
  readonly engine: string;
  readonly imageDigest: string;
  readonly previewPort: number;
  readonly beforePort: number;
  readonly beforeCommit: string;
  readonly afterCommit: string;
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
  it('commits the capture script, README, report and exactly eight PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture-records.mjs 不存在').toBe(true);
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
    ]) {
      expect(script, `capture-records.mjs 缺少 ${marker} 声明`).toContain(marker);
    }
  });

  it('records the two builds, the shared context and the seeded real cards', () => {
    expect(report.engine, 'capture-report.json engine').toBe('Chromium');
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
      'mkdir -p .plan/plan-716-before',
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
