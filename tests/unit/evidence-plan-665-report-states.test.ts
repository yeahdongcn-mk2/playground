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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-665-report-states');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');

/** Two serial capture spawns for the PREVIEW_PORT boundary case. */
const PORT_GUARD_SPAWN_TIMEOUT_MS = 60_000;
const PORT_GUARD_CASE_TIMEOUT_MS = 150_000;

/** Run the real capture script with an explicit environment and bounded wait. */
function runCaptureScript(env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [SCRIPT_PATH], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: PORT_GUARD_SPAWN_TIMEOUT_MS,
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

/** Task-start baseline recorded by the capture script and the README. */
const BASELINE_COMMIT = 'f84a56eefb9ee9705648add87901f678df3fbeb5';
/**
 * The After product commit recorded in the README. The capture report's
 * `afterCommit` is whatever HEAD the documented recapture ran on, so the audit
 * only requires a 40-char lowercase SHA there and never pins it to this commit
 * (see Issue #691).
 */
const AFTER_PRODUCT_COMMIT = 'b9f33931fc5e49d463d47fb234bf19a8ce4eb9f7';

const STATES = [
  'cold-loading',
  'game-switch',
  'chunk-retry',
  'canvas-fallback',
] as const;
type State = (typeof STATES)[number];

const PHASES = ['before', 'after'] as const;
type Phase = (typeof PHASES)[number];

const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // The phone context keeps DPR 2, so the PNG is 640x1280 for a 320x640 view.
  { label: '320x640', width: 640, height: 1280, deviceScaleFactor: 2 },
] as const;

interface CaptureMetrics {
  readonly h1Count: number;
  readonly h1: string | null;
  readonly viewChildCount: number;
  readonly loadingCount: number;
  readonly loadingRole: string | null;
  readonly loadingText: string | null;
  readonly reportPageCount: number;
  readonly resultText: string | null;
  readonly playAgainHref: string | null;
  readonly homeHref: string | null;
  readonly canvasCount: number;
  readonly canvasWidth: number | null;
  readonly canvasHeight: number | null;
  readonly fallbackCount: number;
  readonly fallbackText: string | null;
  readonly routeErrorCount: number;
  readonly errorText: string | null;
  readonly retryCount: number;
  readonly blankGameCount: number;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly prefersReducedMotion: boolean;
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly state: State;
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly documentRequests: number | null;
  readonly metrics: CaptureMetrics;
  readonly pageErrors: readonly string[];
}

interface CaptureReport {
  readonly engine: string;
  readonly previewPort: number;
  readonly beforePort: number;
  readonly imageDigest: string;
  readonly baselineCommit: string;
  readonly afterCommit: string;
  readonly reportHash: string;
  readonly states: readonly string[];
  readonly viewports: ReadonlyArray<{
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  }>;
  readonly rows: readonly CaptureRow[];
}

interface ReadmeTableRow {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function expectedFiles(): string[] {
  return PHASES.flatMap((phase) =>
    STATES.flatMap((state) =>
      VIEWPORTS.map((viewport) => `${phase}-${state}-${viewport.label}.png`),
    ),
  ).sort();
}

function pngHeader(
  path: string,
  file: string,
): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(
    bytes.subarray(0, 8).toString('hex'),
    `PNG ${file} 的文件头不是 PNG 签名`,
  ).toBe('89504e470d0a1a0a');
  expect(bytes.readUInt32BE(8), `PNG ${file} 的 IHDR 块长度不是 13`).toBe(13);
  expect(bytes.toString('ascii', 12, 16), `PNG ${file} 缺少 IHDR 块`).toBe(
    'IHDR',
  );
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Parse the two README screenshot tables into `file -> recorded PNG size/sha`
 * so a wrong table cell is reported as a README inconsistency for that exact
 * file instead of a generic substring check.
 */
function parseReadmeTable(text: string): Map<string, ReadmeTableRow> {
  const rows = new Map<string, ReadmeTableRow>();
  const pattern =
    /^\|\s*`([^`]+\.png)`\s*\|\s*(\d+)×(\d+)\s*\|\s*`([0-9a-f]{64})`\s*\|$/gm;
  for (const match of text.matchAll(pattern)) {
    const file = match[1];
    const width = Number(match[2]);
    const height = Number(match[3]);
    const digest = match[4];
    if (file === undefined || digest === undefined) {
      continue;
    }
    if (rows.has(file)) {
      throw new Error(`README 截图表格重复登记了 ${file}`);
    }
    rows.set(file, { file, width, height, sha256: digest });
  }
  return rows;
}

function rowFor(
  report: CaptureReport,
  phase: Phase,
  state: State,
  viewport: string,
): CaptureRow {
  const matches = report.rows.filter(
    (candidate) =>
      candidate.phase === phase &&
      candidate.state === state &&
      candidate.viewport === viewport,
  );
  expect(
    matches,
    `capture-report.json 应有且仅有一行 ${phase}/${state}/${viewport}，实际 ${matches.length} 行`,
  ).toHaveLength(1);
  const [row] = matches;
  if (row === undefined) {
    throw new Error(`capture-report.json 缺少 ${phase}/${state}/${viewport} 行`);
  }
  return row;
}

describe('evidence/plan-665-report-states', () => {
  const readme = readText(README_PATH);
  const script = readText(SCRIPT_PATH);
  const report = JSON.parse(readText(REPORT_PATH)) as CaptureReport;
  const readmeTable = parseReadmeTable(readme);

  it('commits the real container capture script, README and report', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture.mjs 不存在').toBe(true);
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    expect(readme, 'README 不能把证据描述成 mockup').not.toMatch(/mockup/i);
    expect(script, 'capture.mjs 不能是 mockup').not.toMatch(/mockup/i);
    expect(readme, 'README 缺少 Chromium 说明').toContain('Chromium');
    expect(readme, 'README 缺少 headless 说明').toContain('headless');
    expect(readme, 'README 缺少容器采集说明').toContain('容器');
  });

  it('declares the desktop and mobile capture targets on the script', () => {
    for (const marker of [
      'isPrintCaptureTargetsRequested',
      'printCaptureTargets',
      'assertAllDeclaredCaptureTargets',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'CAPTURE_TARGET_IDS.MOBILE',
      'REPORT_CHUNK_PATTERN',
      'documentRequests',
      'getContext',
    ]) {
      expect(script, `capture.mjs 缺少 ${marker} 声明`).toContain(marker);
    }
  });

  it('records exactly the four states at both viewports for Before and After', () => {
    expect(
      report.rows,
      'capture-report.json rows 应为 4 个 state × 2 个视口 × before/after 共 16 行',
    ).toHaveLength(16);
    expect(report.states, 'capture-report.json states').toEqual([...STATES]);
    expect(
      [...report.rows].map((row) => row.file).sort(),
      'capture-report.json 的 PNG 文件清单',
    ).toEqual(expectedFiles());

    for (const phase of PHASES) {
      for (const state of STATES) {
        for (const viewport of VIEWPORTS) {
          rowFor(report, phase, state, viewport.label);
        }
      }
    }
  });

  it('keeps every PNG at the audited IHDR size and sha256, in the report and README', () => {
    expect(
      [...readmeTable.keys()].sort(),
      'README 截图表格的 PNG 文件清单',
    ).toEqual(expectedFiles());
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.png'))
        .sort(),
      'evidence/plan-665-report-states 目录的 PNG 文件清单',
    ).toEqual(expectedFiles());

    for (const phase of PHASES) {
      for (const state of STATES) {
        for (const viewport of VIEWPORTS) {
          const row = rowFor(report, phase, state, viewport.label);
          const file = row.file;
          const path = join(EVIDENCE_DIR, file);
          expect(existsSync(path), `缺少 PNG 文件 ${file}`).toBe(true);
          if (!existsSync(path)) {
            continue;
          }

          const header = pngHeader(path, file);
          const actualSha = sha256(path);
          expect(
            row.deviceScaleFactor,
            `capture-report.json 行 ${file} 的 deviceScaleFactor`,
          ).toBe(viewport.deviceScaleFactor);
          expect(
            row.png,
            `capture-report.json 行 ${file} 记录的 PNG 尺寸`,
          ).toEqual({ width: viewport.width, height: viewport.height });
          expect(header, `PNG ${file} 的 IHDR 实际尺寸`).toEqual(row.png);
          expect(
            row.sha256,
            `capture-report.json 行 ${file} 记录的 sha256 与实际 PNG 不一致`,
          ).toBe(actualSha);

          const readmeRow = readmeTable.get(file);
          expect(readmeRow, `README 截图表格缺少 PNG ${file} 的行`).toBeDefined();
          if (readmeRow !== undefined) {
            expect(
              { width: readmeRow.width, height: readmeRow.height },
              `README 表格 ${file} 的 PNG 尺寸与 capture-report.json 不一致`,
            ).toEqual(row.png);
            expect(
              readmeRow.sha256,
              `README 表格 ${file} 的 sha256 与实际 PNG 不一致`,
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

  it('records the container, image pin, report deep link and commits', () => {
    expect(report.engine, 'capture-report.json engine').toBe('Chromium');
    expect(
      report.baselineCommit,
      'capture-report.json baselineCommit 必须是 #665 任务基线',
    ).toBe(BASELINE_COMMIT);
    expect(
      report.afterCommit,
      'capture-report.json afterCommit 必须是 40 位小写 SHA：README 允许在任意 HEAD 重采，不能固定为 b9f33931',
    ).toMatch(/^[0-9a-f]{40}$/);
    expect(
      report.imageDigest,
      `capture-report.json imageDigest 必须等于 capture-env.mjs 的 PLAYWRIGHT_IMAGE_PIN.digest（${PLAYWRIGHT_IMAGE_PIN.digest}）`,
    ).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(
      report.reportHash,
      'capture-report.json reportHash 必须以 #/report/snake/ 开头',
    ).toMatch(/^#\/report\/snake\//);
    expect(report.viewports, 'capture-report.json viewports').toEqual([
      { width: 1440, height: 1000, deviceScaleFactor: 1 },
      { width: 320, height: 640, deviceScaleFactor: 2 },
    ]);

    for (const marker of [
      BASELINE_COMMIT.slice(0, 8),
      AFTER_PRODUCT_COMMIT,
      '1440×1000',
      '320×640',
      'dark',
      'reducedMotion: reduce',
    ]) {
      expect(
        readme,
        `README 缺少基线/产品提交或采集口径 ${marker}`,
      ).toContain(marker);
    }
  });

  it('records the DOM metrics and document requests for every state and phase', () => {
    for (const viewport of VIEWPORTS) {
      const label = viewport.label;

      const beforeCold = rowFor(report, 'before', 'cold-loading', label);
      expect(
        beforeCold.metrics.viewChildCount,
        `${label} before/cold-loading: #view 子元素数`,
      ).toBe(0);
      expect(
        beforeCold.metrics.h1Count,
        `${label} before/cold-loading: h1 数量`,
      ).toBe(0);
      expect(
        beforeCold.metrics.loadingCount,
        `${label} before/cold-loading: loading 占位数量`,
      ).toBe(0);
      expect(
        beforeCold.metrics.reportPageCount,
        `${label} before/cold-loading: 战报卡数量`,
      ).toBe(0);
      expect(
        beforeCold.documentRequests,
        `${label} before/cold-loading: document 请求数未被采集`,
      ).toBeNull();

      for (const state of ['cold-loading', 'game-switch'] as const) {
        const after = rowFor(report, 'after', state, label);
        expect(
          after.metrics.loadingCount,
          `${label} after/${state}: loading 占位数量`,
        ).toBe(1);
        expect(
          after.metrics.loadingRole,
          `${label} after/${state}: loading role`,
        ).toBe('status');
        expect(
          after.metrics.loadingText,
          `${label} after/${state}: loading 文案`,
        ).toContain('正在加载战报');
        expect(
          after.metrics.viewChildCount,
          `${label} after/${state}: loading 占满 #view`,
        ).toBe(1);
        expect(
          after.metrics.reportPageCount,
          `${label} after/${state}: 战报卡尚未出现`,
        ).toBe(0);
        expect(
          after.metrics.blankGameCount,
          `${label} after/${state}: 旧游戏 DOM 已清空`,
        ).toBe(0);
        expect(
          after.documentRequests,
          `${label} after/${state}: document 请求数未被采集`,
        ).toBeNull();
      }

      const beforeSwitch = rowFor(report, 'before', 'game-switch', label);
      expect(
        beforeSwitch.metrics.blankGameCount,
        `${label} before/game-switch: 旧游戏 DOM 数量`,
      ).toBe(1);
      expect(
        beforeSwitch.metrics.h1,
        `${label} before/game-switch: 旧游戏标题`,
      ).toBe('空白画布 Blank Canvas');
      expect(
        beforeSwitch.metrics.loadingCount,
        `${label} before/game-switch: 没有 loading 占位`,
      ).toBe(0);
      expect(
        beforeSwitch.metrics.reportPageCount,
        `${label} before/game-switch: 战报卡数量`,
      ).toBe(0);
      expect(
        beforeSwitch.documentRequests,
        `${label} before/game-switch: document 请求数未被采集`,
      ).toBeNull();

      const beforeRetry = rowFor(report, 'before', 'chunk-retry', label);
      expect(
        beforeRetry.metrics.h1,
        `${label} before/chunk-retry: 错误页标题`,
      ).toBe('战报页面加载失败');
      expect(
        beforeRetry.metrics.routeErrorCount,
        `${label} before/chunk-retry: 路由错误页数量`,
      ).toBe(1);
      expect(
        beforeRetry.metrics.retryCount,
        `${label} before/chunk-retry: 重试按钮数量`,
      ).toBe(1);
      expect(
        beforeRetry.metrics.reportPageCount,
        `${label} before/chunk-retry: 重试后仍是错误页`,
      ).toBe(0);
      expect(
        beforeRetry.metrics.canvasCount,
        `${label} before/chunk-retry: 没有战报 canvas`,
      ).toBe(0);
      expect(
        beforeRetry.documentRequests,
        `${label} before/chunk-retry: 重试没有整页重载，document 请求数应保持 1`,
      ).toBe(1);

      const afterRetry = rowFor(report, 'after', 'chunk-retry', label);
      expect(
        afterRetry.metrics.h1,
        `${label} after/chunk-retry: 恢复后的战报标题`,
      ).toBe('贪食蛇');
      expect(
        afterRetry.metrics.reportPageCount,
        `${label} after/chunk-retry: 战报卡数量`,
      ).toBe(1);
      expect(
        afterRetry.metrics.canvasCount,
        `${label} after/chunk-retry: 战报 canvas 数量`,
      ).toBe(1);
      expect(
        afterRetry.metrics.canvasWidth,
        `${label} after/chunk-retry: 战报 canvas 宽度`,
      ).toBe(1080);
      expect(
        afterRetry.metrics.canvasHeight,
        `${label} after/chunk-retry: 战报 canvas 高度`,
      ).toBe(1440);
      expect(
        afterRetry.metrics.resultText,
        `${label} after/chunk-retry: 结果文案`,
      ).toContain('结果：胜利');
      expect(
        afterRetry.metrics.playAgainHref,
        `${label} after/chunk-retry: 再来一局链接`,
      ).toBe('#/games/snake');
      expect(
        afterRetry.metrics.homeHref,
        `${label} after/chunk-retry: 返回大厅链接`,
      ).toBe('#/');
      expect(
        afterRetry.metrics.routeErrorCount,
        `${label} after/chunk-retry: 不再显示错误页`,
      ).toBe(0);
      expect(
        afterRetry.metrics.retryCount,
        `${label} after/chunk-retry: 不再显示重试按钮`,
      ).toBe(0);
      expect(
        afterRetry.metrics.fallbackCount,
        `${label} after/chunk-retry: 不显示文字降级`,
      ).toBe(0);
      expect(
        afterRetry.documentRequests,
        `${label} after/chunk-retry: 重试触发整页重载，document 请求数应为 2`,
      ).toBe(2);

      const beforeFallback = rowFor(report, 'before', 'canvas-fallback', label);
      expect(
        beforeFallback.metrics.h1,
        `${label} before/canvas-fallback: 网络错误页标题`,
      ).toBe('战报页面加载失败');
      expect(
        beforeFallback.metrics.routeErrorCount,
        `${label} before/canvas-fallback: 路由错误页数量`,
      ).toBe(1);
      expect(
        beforeFallback.metrics.retryCount,
        `${label} before/canvas-fallback: 重试按钮数量`,
      ).toBe(1);
      expect(
        beforeFallback.metrics.fallbackCount,
        `${label} before/canvas-fallback: 没有文字摘要`,
      ).toBe(0);
      expect(
        beforeFallback.metrics.reportPageCount,
        `${label} before/canvas-fallback: 战报卡数量`,
      ).toBe(0);
      expect(
        beforeFallback.documentRequests,
        `${label} before/canvas-fallback: document 请求数未被采集`,
      ).toBeNull();

      const afterFallback = rowFor(report, 'after', 'canvas-fallback', label);
      expect(
        afterFallback.metrics.h1,
        `${label} after/canvas-fallback: 保留战报标题`,
      ).toBe('贪食蛇');
      expect(
        afterFallback.metrics.reportPageCount,
        `${label} after/canvas-fallback: 战报卡数量`,
      ).toBe(1);
      expect(
        afterFallback.metrics.canvasCount,
        `${label} after/canvas-fallback: canvas 不可用时没有 canvas`,
      ).toBe(0);
      expect(
        afterFallback.metrics.fallbackCount,
        `${label} after/canvas-fallback: 文字摘要数量`,
      ).toBe(1);
      expect(
        afterFallback.metrics.routeErrorCount,
        `${label} after/canvas-fallback: 不显示网络错误页`,
      ).toBe(0);
      expect(
        afterFallback.metrics.resultText,
        `${label} after/canvas-fallback: 结果文案`,
      ).toContain('结果：胜利');
      expect(
        afterFallback.metrics.playAgainHref,
        `${label} after/canvas-fallback: 再来一局链接`,
      ).toBe('#/games/snake');
      expect(
        afterFallback.metrics.homeHref,
        `${label} after/canvas-fallback: 返回大厅链接`,
      ).toBe('#/');
      expect(
        afterFallback.metrics.fallbackText,
        `${label} after/canvas-fallback: 文字摘要包含主数字`,
      ).toContain('主数字 120');
      expect(
        afterFallback.metrics.fallbackText,
        `${label} after/canvas-fallback: 文字摘要包含附加数字`,
      ).toContain('附加数字 4、132');
      expect(
        afterFallback.metrics.fallbackText,
        `${label} after/canvas-fallback: 文字摘要包含时间`,
      ).toContain('时间 2026-12-03 21:25');
      expect(
        afterFallback.metrics.fallbackText,
        `${label} after/canvas-fallback: 文字摘要不显示网络错误提示`,
      ).not.toContain('请检查网络后重试');
      expect(
        afterFallback.documentRequests,
        `${label} after/canvas-fallback: document 请求数未被采集`,
      ).toBeNull();

      for (const row of report.rows.filter(
        (candidate) => candidate.viewport === label,
      )) {
        expect(row.pageErrors, `${row.file}: 页面不应有 pageerror`).toEqual([]);
        expect(
          row.metrics.prefersReducedMotion,
          `${row.file}: 必须使用 reduced-motion 上下文`,
        ).toBe(true);
        expect(row.metrics.scrollY, `${row.file}: 滚动位置`).toBe(0);
        expect(
          row.metrics.clientWidth,
          `${row.file}: 视口 CSS 宽度`,
        ).toBe(viewport.label === '1440x1000' ? 1440 : 320);
        expect(
          row.metrics.scrollWidth,
          `${row.file}: 不应有横向溢出`,
        ).toBe(row.metrics.clientWidth);
      }
    }
  });

  it('documents the asserted loading, switch, retry and canvas-fallback behavior', () => {
    for (const state of STATES) {
      expect(
        readme,
        `README 的四组状态表缺少 ${state}`,
      ).toContain(`\`${state}\``);
    }

    for (const marker of [
      '正在加载战报',
      'role="status"',
      '战报页面加载失败',
      '请检查网络后重试',
      '主数字 120',
      '附加数字 4、132',
      '时间 2026-12-03 21:25',
      'document 请求数保持 1',
      'document 请求数 2',
      'blank-game',
      'report-text-summary',
    ]) {
      expect(readme, `README 缺少行为说明 ${marker}`).toContain(marker);
    }
  });

  it(
    'rejects an overflowing PREVIEW_PORT pair before any side effect and accepts 65534',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-665-port-guard-'));
      try {
        const missingBefore = join(temp, 'before');

        const overflow = runCaptureScript({
          PREVIEW_PORT: '65535',
          BEFORE_ROOT: missingBefore,
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('1..65535');
        expect(overflow.stderr).toContain('paired port 65536');
        expect(overflow.stderr, '端口校验必须先于产品树准备').not.toContain(
          'Before worktree',
        );
        expect(
          overflow.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
        expect(overflow.stdout).not.toContain('Captured');

        const highestAcceptable = runCaptureScript({
          PREVIEW_PORT: '65534',
          BEFORE_ROOT: missingBefore,
        });
        expect(highestAcceptable.status).toBe(1);
        expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
        // Reaching tree preparation proves the 65534/65535 pair passed the
        // port guard; the deliberately missing tree stops before any build.
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须通过端口校验',
        ).toContain('Before worktree');
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
        expect(highestAcceptable.stdout).not.toContain('Captured');
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }

      expect(script, '必须复用共享配对端口解析').toMatch(
        /const \{\s*port: AFTER_PORT,\s*pairedPort: BEFORE_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(script, '不能再用单端口解析后手动 +1').not.toContain(
        'parsePreviewPort(',
      );
      expect(script).not.toContain('AFTER_PORT + 1');
      expect(script).toContain('previewPort: AFTER_PORT,');
      expect(script).toContain('beforePort: BEFORE_PORT,');

      // The guard must run before preparing, building or previewing any tree.
      const parseAt = script.indexOf('parsePreviewPortPair(');
      const prepareAt = script.indexOf('prepareBeforeRoot(beforeRoot)');
      const beforeBuildAt = script.indexOf('buildTree(beforeRoot');
      const afterBuildAt = script.indexOf('buildTree(REPO_ROOT');
      const beforeStartAt = script.indexOf(
        'startPreview(beforeRoot, BEFORE_PORT)',
      );
      const afterStartAt = script.indexOf('startPreview(REPO_ROOT, AFTER_PORT)');
      expect(parseAt).toBeGreaterThanOrEqual(0);
      expect(prepareAt).toBeGreaterThan(parseAt);
      expect(beforeBuildAt).toBeGreaterThan(prepareAt);
      expect(afterBuildAt).toBeGreaterThan(beforeBuildAt);
      expect(beforeStartAt).toBeGreaterThan(afterBuildAt);
      expect(afterStartAt).toBeGreaterThan(beforeStartAt);
    },
    PORT_GUARD_CASE_TIMEOUT_MS,
  );
});
