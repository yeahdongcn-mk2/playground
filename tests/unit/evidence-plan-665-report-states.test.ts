import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-665-report-states');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');

const BASELINE_COMMIT = 'f84a56eefb9ee9705648add87901f678df3fbeb5';
const AFTER_COMMIT = 'b9f33931fc5e49d463d47fb234bf19a8ce4eb9f7';
const STATES = [
  'cold-loading',
  'game-switch',
  'chunk-retry',
  'canvas-fallback',
] as const;
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000 },
  // The phone context keeps DPR 2, so the PNG is 640x1280 for a 320x640 view.
  { label: '320x640', width: 640, height: 1280 },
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
  readonly phase: 'before' | 'after';
  readonly state: (typeof STATES)[number];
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

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`不是 PNG：${path}`);
  }
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(`PNG 缺少 IHDR：${path}`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function rowFor(
  report: CaptureReport,
  phase: 'before' | 'after',
  state: (typeof STATES)[number],
  viewport: string,
): CaptureRow {
  const row = report.rows.find(
    (candidate) =>
      candidate.phase === phase &&
      candidate.state === state &&
      candidate.viewport === viewport,
  );
  expect(row, `缺少 ${phase}/${state}/${viewport} 记录`).toBeDefined();
  return row as CaptureRow;
}

function expectedPngNames(): string[] {
  return STATES.flatMap((state) =>
    VIEWPORTS.flatMap((viewport) =>
      ['before', 'after'].map(
        (phase) => `${phase}-${state}-${viewport.label}.png`,
      ),
    ),
  ).sort();
}

describe('evidence/plan-665-report-states', () => {
  const readme = readText(README_PATH);
  const script = readText(SCRIPT_PATH);
  const report = JSON.parse(readText(REPORT_PATH)) as CaptureReport;

  it('commits the real container capture script, README and report', () => {
    expect(existsSync(README_PATH)).toBe(true);
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    expect(existsSync(REPORT_PATH)).toBe(true);
    expect(readme).not.toMatch(/mockup/i);
    expect(script).not.toMatch(/mockup/i);
    expect(readme).toContain('Chromium');
    expect(readme).toContain('headless');
    expect(readme).toContain('容器');
  });

  it('declares the desktop and mobile capture targets on the script', () => {
    expect(script).toContain('isPrintCaptureTargetsRequested');
    expect(script).toContain('printCaptureTargets');
    expect(script).toContain('assertAllDeclaredCaptureTargets');
    expect(script).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(script).toContain('CAPTURE_TARGET_IDS.MOBILE');
    expect(script).toContain('REPORT_CHUNK_PATTERN');
    expect(script).toContain('documentRequests');
    expect(script).toContain('getContext');
  });

  it('captures exactly the four states at both viewports for Before and After', () => {
    expect(report.states).toEqual([...STATES]);
    expect(report.rows).toHaveLength(STATES.length * VIEWPORTS.length * 2);
    expect([...report.rows].map((row) => row.file).sort()).toEqual(
      expectedPngNames(),
    );
    for (const row of report.rows) {
      expect(STATES).toContain(row.state);
      expect(VIEWPORTS.map(({ label }) => label)).toContain(row.viewport);
    }
  });

  it('keeps every PNG at the audited pixel size and sha256', () => {
    for (const row of report.rows) {
      const path = join(EVIDENCE_DIR, row.file);
      expect(existsSync(path), `缺少 ${row.file}`).toBe(true);
      const viewport = VIEWPORTS.find(({ label }) => label === row.viewport);
      expect(viewport, `${row.file} 视口未知`).toBeDefined();
      if (viewport === undefined) {
        continue;
      }
      expect(row.png, `${row.file} 记录的 PNG 尺寸不对`).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(pngSize(path), `${row.file} 的实际 PNG 尺寸不对`).toEqual(
        row.png,
      );
      expect(row.sha256, `${row.file} 记录的 sha256 与实际不一致`).toBe(
        sha256(path),
      );
      // The README table must record the same hash as the file on disk.
      expect(readme, `${row.file} 的 sha256 未写入 README`).toContain(
        row.sha256,
      );
      expect(readme, `${row.file} 未在 README 中链接`).toContain(
        `](${row.file})`,
      );
    }
  });

  it('records the baseline, after commit, viewports, theme and container recipe', () => {
    expect(report.engine).toBe('Chromium');
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.imageDigest).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(report.reportHash).toContain('#/report/snake/');
    expect(report.viewports).toEqual([
      { width: 1440, height: 1000, deviceScaleFactor: 1 },
      { width: 320, height: 640, deviceScaleFactor: 2 },
    ]);

    for (const marker of [
      'f84a56ee',
      AFTER_COMMIT,
      '1440×1000',
      '320×640',
      'dark',
      'reducedMotion: reduce',
      'git archive f84a56ee',
      'npm run screenshots:container -- evidence/plan-665-report-states/capture.mjs',
      `git rev-parse ${AFTER_COMMIT} > .plan/plan-665-after-commit`,
    ]) {
      expect(readme, `README 缺少 ${marker}`).toContain(marker);
    }
  });

  it('records the behavioral metrics for every state and phase', () => {
    for (const viewport of VIEWPORTS) {
      const label = viewport.label;

      const beforeCold = rowFor(report, 'before', 'cold-loading', label);
      expect(beforeCold.metrics.viewChildCount).toBe(0);
      expect(beforeCold.metrics.h1Count).toBe(0);
      expect(beforeCold.metrics.loadingCount).toBe(0);
      expect(beforeCold.metrics.reportPageCount).toBe(0);

      for (const state of ['cold-loading', 'game-switch'] as const) {
        const after = rowFor(report, 'after', state, label);
        expect(after.metrics.loadingCount, `${state}: loading`).toBe(1);
        expect(after.metrics.loadingRole, `${state}: status role`).toBe('status');
        expect(after.metrics.loadingText, `${state}: copy`).toContain(
          '正在加载战报',
        );
        expect(after.metrics.viewChildCount, `${state}: one status`).toBe(1);
        expect(after.metrics.reportPageCount, `${state}: no page`).toBe(0);
        expect(after.metrics.blankGameCount, `${state}: old game gone`).toBe(0);
      }

      const beforeSwitch = rowFor(report, 'before', 'game-switch', label);
      expect(beforeSwitch.metrics.blankGameCount).toBe(1);
      expect(beforeSwitch.metrics.h1).toBe('空白画布 Blank Canvas');
      expect(beforeSwitch.metrics.loadingCount).toBe(0);

      const beforeRetry = rowFor(report, 'before', 'chunk-retry', label);
      expect(beforeRetry.metrics.h1).toBe('战报页面加载失败');
      expect(beforeRetry.metrics.routeErrorCount).toBe(1);
      expect(beforeRetry.metrics.retryCount).toBe(1);
      expect(beforeRetry.metrics.reportPageCount).toBe(0);
      expect(beforeRetry.documentRequests).toBe(1);

      const afterRetry = rowFor(report, 'after', 'chunk-retry', label);
      expect(afterRetry.metrics.h1).toBe('贪食蛇');
      expect(afterRetry.metrics.reportPageCount).toBe(1);
      expect(afterRetry.metrics.canvasCount).toBe(1);
      expect(afterRetry.metrics.canvasWidth).toBe(1080);
      expect(afterRetry.metrics.canvasHeight).toBe(1440);
      expect(afterRetry.metrics.resultText).toContain('结果：胜利');
      expect(afterRetry.metrics.playAgainHref).toBe('#/games/snake');
      expect(afterRetry.metrics.homeHref).toBe('#/');
      expect(afterRetry.metrics.routeErrorCount).toBe(0);
      expect(afterRetry.documentRequests).toBe(2);

      const beforeFallback = rowFor(report, 'before', 'canvas-fallback', label);
      expect(beforeFallback.metrics.h1).toBe('战报页面加载失败');
      expect(beforeFallback.metrics.routeErrorCount).toBe(1);
      expect(beforeFallback.metrics.fallbackCount).toBe(0);

      const afterFallback = rowFor(report, 'after', 'canvas-fallback', label);
      expect(afterFallback.metrics.h1).toBe('贪食蛇');
      expect(afterFallback.metrics.reportPageCount).toBe(1);
      expect(afterFallback.metrics.canvasCount).toBe(0);
      expect(afterFallback.metrics.fallbackCount).toBe(1);
      expect(afterFallback.metrics.routeErrorCount).toBe(0);
      expect(afterFallback.metrics.resultText).toContain('结果：胜利');
      expect(afterFallback.metrics.playAgainHref).toBe('#/games/snake');
      expect(afterFallback.metrics.homeHref).toBe('#/');
      expect(afterFallback.metrics.fallbackText).toContain('主数字 120');
      expect(afterFallback.metrics.fallbackText).toContain('附加数字 4、132');
      expect(afterFallback.metrics.fallbackText).toContain(
        '时间 2026-12-03 21:25',
      );

      for (const row of report.rows.filter(
        (candidate) => candidate.viewport === label,
      )) {
        expect(row.pageErrors, `${row.file}: page errors`).toEqual([]);
        expect(row.metrics.prefersReducedMotion, `${row.file}: motion`).toBe(
          true,
        );
        expect(row.metrics.scrollY, `${row.file}: scrollY`).toBe(0);
        expect(row.metrics.scrollWidth, `${row.file}: no overflow`).toBe(
          row.metrics.clientWidth,
        );
      }
    }
  });

  it('documents the asserted loading, switch, retry and canvas-fallback behavior', () => {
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
      expect(readme, `README 缺少状态断言 ${marker}`).toContain(marker);
    }

    // The four groups are paired for each viewport: a before/after screenshot
    // for the same state and viewport always exists together.
    for (const state of STATES) {
      for (const viewport of VIEWPORTS) {
        const before = join(
          EVIDENCE_DIR,
          `before-${state}-${viewport.label}.png`,
        );
        const after = join(
          EVIDENCE_DIR,
          `after-${state}-${viewport.label}.png`,
        );
        expect(existsSync(before), `缺少 ${before}`).toBe(true);
        expect(existsSync(after), `缺少 ${after}`).toBe(true);
      }
    }
  });
});
