import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Drift guard for the #938 t1 evidence: the records-page import confirmation
 * layer's focus trap, background `inert`, cancel focus restoration, success
 * live region + repaint focus, and route teardown.
 *
 * This suite never starts a browser or the capture container. It re-reads the
 * committed `evidence/plan-938/` tree and fails when the file set, the README's
 * issue / baseline / After commits / capture command, a PNG's sha256 or IHDR
 * size, the recorded viewports, or the per-scenario assertions drift. Deleting
 * a PNG, dropping it from `capture-report.json`, or changing one byte of it
 * therefore fails here.
 */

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
    readonly after: { readonly phase: string; readonly commit: string };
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
    'capture-report.json',
    'capture.mjs',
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
    expect(
      readdirSync(EVIDENCE_DIR).sort(),
      '证据目录必须恰好包含 README、采集脚本、报告与每张 PNG',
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
    expect(script).toContain(ROUTE_BEFORE_COMMIT);
    expect(script).toContain(FOCUS_BEFORE_COMMIT);
  });

  it('wires the capture to the shared temporary-file and publish contract', () => {
    const script = readText(SCRIPT_PATH);
    expect(script).toContain("from './temp-files.mjs'");
    expect(script).toContain("flagValue('--after-commit')");
    expect(script).toContain('trackTempFile(TEMP_FILES, tempPath)');
    expect(script).toContain('removeTempFiles(TEMP_FILES)');
    expect(script).toContain('publishEvidence({');
    // The cleanup and rollback runtime behaviour is driven by
    // tests/unit/evidence-plan-938-temp-files.test.ts, not by these strings.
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

  it('documents the repro flow with both baseline archives before the command', () => {
    // The base command also appears in the comparison table; the repro block is
    // the last occurrence of the flag-bearing command, so order the baseline
    // archives against that one.
    const commandIndex = readme.lastIndexOf(REPRO_COMMAND);
    expect(
      commandIndex,
      'README 复现命令必须显式带上 --after-commit 固定 After 产品提交',
    ).toBeGreaterThanOrEqual(0);
    for (const baseline of [
      { root: '.plan/plan-938-before-route', commit: ROUTE_BEFORE_COMMIT },
      { root: '.plan/plan-938-before-focus', commit: FOCUS_BEFORE_COMMIT },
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
    expect(report.page).toBe('#/records');
    expect(report.importMessage).toBe(IMPORT_MESSAGE);
    expect(report.importStatus).toBe(IMPORT_STATUS);
    expect(report.cancelledStatus).toBe(CANCELLED_STATUS);
    expect(report.expectedTabTrail).toEqual([...EXPECTED_TAB_TRAIL]);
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
