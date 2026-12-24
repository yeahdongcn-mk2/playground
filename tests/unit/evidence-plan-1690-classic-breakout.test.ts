import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import {
  assertEvidenceReproPinsReachable,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Structural guard for the Breakout keyboard-panel and pause-loop
 * Before / After evidence (Issue #1690 t1).
 *
 * The eight PNGs are produced by
 * `evidence/plan-1690-classic-breakout/capture.mjs` inside the fixed
 * Playwright container from two git-archive product trees: Before is main
 * 9cd2abae (hand-written panel keycaps, P/Escape do nothing) and After is the
 * main-reachable squash merge 46026c88 whose product tree is identical to the
 * historical PR branch commit 93c2af37 (shared keyboard contract panel row,
 * P/Escape pause, PAUSED overlay and announcer). This suite never runs the
 * capture; it re-reads the committed bytes and fails when the file list, PNG
 * sizes/bytes/sha256, README links, report provenance or the asserted panel /
 * pause differences drift.
 *
 * The source hashes in the README table, report provenance and capture script
 * are historical provenance for the fixed 9cd2abae / 46026c88 archive trees;
 * the historical 93c2af37 commit is provenance only and every reproduction
 * pin must stay reachable from origin/main.
 * This guard intentionally does not hash or pin the current product source
 * tree (Issue #1892 t2; see the README source-pinning scope).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1690-classic-breakout';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const GUARD_PATH = 'tests/unit/evidence-plan-1690-classic-breakout.test.ts';

const BEFORE_COMMIT = '9cd2abae4877eaff0b2b40a1585fc665993e63fc';
const BEFORE_SHORT = '9cd2abae';
const AFTER_COMMIT = '46026c88548e67a2fc80097c8543f713e45b6959';
const AFTER_SHORT = '46026c88';
const HISTORICAL_AFTER_COMMIT =
  '93c2af37782671bde0459954bd8bf00675ddc3e3';
const BEFORE_VIEW_SHA256 =
  '139b211b6dc775606238e1fde34155491c6c32ee817f547eadfe0fd8a96442e1';
const AFTER_VIEW_SHA256 =
  'f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339';
const BEFORE_SCENE_SHA256 =
  '0221a935a2d5aa45e970b638103bcc1074660e975e36f33d511d132f4cef1c7e';
const AFTER_SCENE_SHA256 =
  'aa8caf1cffb2728694848260ef5b4cb3fee507831d2b5e4943c35103e16b823a';
const BREAKOUT_CSS_SHA256 =
  '795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8';
const APP_CSS_SHA256 =
  '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa';
const KEYBOARD_CONTROLS_SHA256 =
  'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a';
const BEFORE_APP_TS_SHA256 =
  '632f8dacbf07eb77fdcab3a65d2fcd80c25c5c5c509ea2e639dd18cf0e3f4ad7';
const AFTER_APP_TS_SHA256 =
  'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de';
const BEFORE_ROOT = '.plan/plan-1690-classic-breakout-before';
const AFTER_ROOT = '.plan/plan-1690-classic-breakout-after';
const SCENARIO_URL = '#/games/breakout?debug=1&seed=99&steps=0';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const PAUSED_BODY = '按 P、Esc、空格或点击按钮继续。';
const TITLE =
  'Breakout keyboard panel and pause loop Before / After evidence (Issue #1690)';
const AFTER_DATA_CODES = [
  'ArrowLeft',
  'ArrowRight',
  'KeyA',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
];

type Phase = 'before' | 'after';
type ScenarioId = 'ready' | 'paused';
type ViewportName = 'desktop-1440x1000' | 'mobile-320x640';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: ScenarioId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-breakout-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 357622,
    sha256: '59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1',
  },
  {
    file: 'before-breakout-paused-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 247026,
    sha256: '0682e13ca9836309881cba8ceea01f4909d859a93bcdc0dbb075efeb4324612e',
  },
  {
    file: 'before-breakout-ready-mobile-320x640.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3652,
    bytes: 584038,
    sha256: '4c320b3fc513e8601d1f18341cf86319687fea0d240af6499d3d40db934ff69c',
  },
  {
    file: 'before-breakout-paused-mobile-320x640.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3652,
    bytes: 400611,
    sha256: 'c58e83624e7d93010425304ff3b2bc726981087b2993fa642f11e2e2871e65c8',
  },
  {
    file: 'after-breakout-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 337602,
    sha256: '40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49',
  },
  {
    file: 'after-breakout-paused-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 330245,
    sha256: 'ee065ad96cd9125689d359ccd4a882b9412d777d23c2a1c28a35b47ae50662d1',
  },
  {
    file: 'after-breakout-ready-mobile-320x640.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3770,
    bytes: 595628,
    sha256: 'f888674ec8e399765097da2a65ad0caae9ea1201b66927875f37c8dcf869ba8b',
  },
  {
    file: 'after-breakout-paused-mobile-320x640.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3770,
    bytes: 580189,
    sha256: 'fde45bbf20b4507de242beb850adefc1f4fb9d32387d2eb3cc4cc120b961d280',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const DIRECTION_ROW = { keys: ['←', '→', 'A', 'D'], action: '移动挡板' };
const LAUNCH_ROW = { keys: ['空格', 'Enter'], action: '发球 / 继续' };
const PAUSE_ROW = { keys: ['P', 'Esc'], action: '暂停 / 继续' };
const RESTART_ROW = { keys: ['R'], action: '重新开始' };
const TOUCH_ROW = { keys: [], action: '在球场上拖动挡板' };
const BEFORE_ROWS = [DIRECTION_ROW, LAUNCH_ROW, RESTART_ROW, TOUCH_ROW];
const AFTER_ROWS = [
  DIRECTION_ROW,
  LAUNCH_ROW,
  PAUSE_ROW,
  RESTART_ROW,
  TOUCH_ROW,
];

interface PanelRow {
  readonly keys: readonly string[];
  readonly action: string;
}

interface Probe {
  readonly status: string;
  readonly dataStatus: string | null;
  readonly score: string;
  readonly lives: string;
  readonly level: string;
  readonly announcer: string;
  readonly overlayHidden: boolean | null;
  readonly overlayKicker: string;
  readonly overlayTitle: string;
  readonly overlayBody: string;
  readonly primaryText: string;
  readonly primaryFocused: boolean;
  readonly panelDataCodes: readonly string[];
  readonly rows: readonly PanelRow[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scrollY: number;
  readonly horizontalOverflow: number;
}

interface CaptureRow {
  readonly name: string;
  readonly phase: Phase;
  readonly scenario: ScenarioId;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly fullPage: boolean;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly url: string;
  readonly probe: Probe;
  readonly pageErrors: number;
}

interface ExpectedState {
  readonly status: string;
  readonly dataStatus: string;
  readonly announcer: string;
  readonly score: string;
  readonly lives: string;
  readonly level: string;
  readonly overlayHidden: boolean;
  readonly overlayKicker: string;
  readonly overlayTitle: string;
  readonly primaryText: string;
  readonly primaryFocused: boolean;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly viewSha256: string;
      readonly sceneSha256: string;
      readonly breakoutCssSha256: string;
      readonly appCssSha256: string;
      readonly keyboardControlsSha256: string | null;
      readonly appTsSha256: string;
    };
    readonly after: {
      readonly commit: string;
      readonly viewSha256: string;
      readonly sceneSha256: string;
      readonly breakoutCssSha256: string;
      readonly appCssSha256: string;
      readonly keyboardControlsSha256: string;
      readonly appTsSha256: string;
    };
  };
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly clock: string;
  readonly seed: string;
  readonly debugSteps: string;
  readonly scenarioUrl: string;
  readonly steps: Record<ScenarioId, readonly string[]>;
  readonly expectedRows: Record<Phase, readonly PanelRow[]>;
  readonly expectedStates: Record<ScenarioId, Record<Phase, ExpectedState>>;
  readonly pausedOverlayBody: string;
  readonly records: readonly CaptureRow[];
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  expect(bytes.toString('ascii', 12, 16), 'PNG IHDR chunk').toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function rowFor(phase: Phase, scenario: ScenarioId, viewport: ViewportName): CaptureRow {
  const row = report.records.find(
    (candidate) =>
      candidate.phase === phase &&
      candidate.scenario === scenario &&
      candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row: ${phase} ${scenario} ${viewport}`);
  }
  return row;
}

function readmeRowFor(file: string): string {
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(`|`) && line.includes(`[\`${file}\`]`));
  if (row === undefined) {
    throw new Error(`missing README table row for ${file}`);
  }
  return row;
}

function readmeProvenanceRowFor(phase: 'Before' | 'After'): string {
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(`| ${phase} |`));
  if (row === undefined) {
    throw new Error(`missing README provenance row for ${phase}`);
  }
  return row;
}

function readmeScenarioRowFor(scenario: ScenarioId): string {
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(`| \`${scenario}\` |`));
  if (row === undefined) {
    throw new Error(`missing README scenario row for ${scenario}`);
  }
  return row;
}

function readmeCells(row: string): string[] {
  const cells = row.split('|').slice(1, -1).map((cell) => cell.trim());
  if (cells.length < 2) {
    throw new Error(`malformed README table row: ${row}`);
  }
  return cells;
}

describe('evidence/plan-1690-classic-breakout evidence guard', () => {
  it('commits the capture script, report, README and exactly eight PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(
      readdirSync(EVIDENCE_DIR).sort(),
      'evidence directory file list',
    ).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('keeps every committed PNG at its recorded size, bytes and sha256', () => {
    expect(report.records, 'capture row count').toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} byte size`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);

      const row = rowFor(shot.phase, shot.scenario, shot.viewport);
      expect(row.name).toBe(shot.file);
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.pageErrors).toBe(0);
      expect(row.url).toBe(SCENARIO_URL);

      const readmeRow = readmeRowFor(shot.file);
      const readmeCellsForFile = readmeCells(readmeRow);
      expect(readme, `${shot.file} linked`).toContain(`./${shot.file}`);
      expect(readmeCellsForFile, `${shot.file} README scenario`).toEqual([
        shot.scenario,
        shot.viewport,
        `[\`${shot.file}\`](./${shot.file})`,
        `${shot.width}×${shot.height}`,
        String(shot.bytes),
        `\`${shot.sha256}\``,
      ]);
    }
  });

  it('pins the Before baseline and the After product tree provenance', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1690);
    expect(report.subtask).toBe('t1');
    expect(report.title).toBe(TITLE);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance).toEqual({
      before: {
        commit: BEFORE_COMMIT,
        viewSha256: BEFORE_VIEW_SHA256,
        sceneSha256: BEFORE_SCENE_SHA256,
        breakoutCssSha256: BREAKOUT_CSS_SHA256,
        appCssSha256: APP_CSS_SHA256,
        keyboardControlsSha256: null,
        appTsSha256: BEFORE_APP_TS_SHA256,
      },
      after: {
        commit: AFTER_COMMIT,
        viewSha256: AFTER_VIEW_SHA256,
        sceneSha256: AFTER_SCENE_SHA256,
        breakoutCssSha256: BREAKOUT_CSS_SHA256,
        appCssSha256: APP_CSS_SHA256,
        keyboardControlsSha256: KEYBOARD_CONTROLS_SHA256,
        appTsSha256: AFTER_APP_TS_SHA256,
      },
    });
    expect(report.engine).toBe('chromium');
    expect(report.browserVersion).toBe('156.0.8078.80');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.clock).toBe('2026-12-22T12:00:00Z');
    expect(report.seed).toBe('99');
    expect(report.debugSteps).toBe('0');
    expect(report.scenarioUrl).toBe(SCENARIO_URL);
    expect(report.pausedOverlayBody).toBe(PAUSED_BODY);

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      BEFORE_VIEW_SHA256,
      AFTER_VIEW_SHA256,
      BEFORE_SCENE_SHA256,
      AFTER_SCENE_SHA256,
      BREAKOUT_CSS_SHA256,
      APP_CSS_SHA256,
      KEYBOARD_CONTROLS_SHA256,
      BEFORE_APP_TS_SHA256,
      AFTER_APP_TS_SHA256,
      BEFORE_ROOT,
      AFTER_ROOT,
      SCENARIO_URL,
      CAPTURE_COMMAND,
      GUARD_PATH,
      '156.0.8078.80',
      'dark',
      'reduce',
      'zh-CN',
      'UTC',
      '1440×1000',
      '320×640',
      '待开始',
      '进行中',
      '已暂停',
      '游戏已暂停',
      '继续游戏',
      'data-code',
    ]) {
      expect(readme, `README contains ${expected}`).toContain(expected);
    }

    const afterChangeLine = readme
      .split('\n')
      .find((line) => line.startsWith('- **After 变更**'));
    expect(afterChangeLine, 'README documents the After change').toBeDefined();
    expect(
      afterChangeLine,
      'After change names the fixed historical archive tree',
    ).toContain('固定历史归档树');
    expect(
      afterChangeLine,
      'After change still names the fixed archive commit',
    ).toContain(AFTER_COMMIT);
    expect(
      readme,
      'README no longer uses the old current-runtime-tree wording',
    ).not.toContain(['当前', '运行时树'].join(''));
    expect(
      readme,
      'README no longer uses the old English current-runtime-tree wording',
    ).not.toMatch(new RegExp(['current', 'runtime', 'tree'].join(' '), 'i'));

    const commandIndex = readme.lastIndexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf('npm run deps:worktree', commandIndex),
    ).toBeGreaterThanOrEqual(0);

    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(BEFORE_COMMIT);
    expect(captureSource).toContain(AFTER_COMMIT);
    expect(captureSource).toContain(BEFORE_VIEW_SHA256);
    expect(captureSource).toContain(AFTER_VIEW_SHA256);
    expect(captureSource).toContain(BEFORE_SCENE_SHA256);
    expect(captureSource).toContain(AFTER_SCENE_SHA256);
    expect(captureSource).toContain(BREAKOUT_CSS_SHA256);
    expect(captureSource).toContain(APP_CSS_SHA256);
    expect(captureSource).toContain(KEYBOARD_CONTROLS_SHA256);
    expect(captureSource).toContain(BEFORE_APP_TS_SHA256);
    expect(captureSource).toContain(AFTER_APP_TS_SHA256);
    expect(readme).toContain(
      `mcr.microsoft.com/playwright:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`,
    );
  });

  it('keeps every README reproduction pin reachable from origin/main', { timeout: 60_000 }, () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_COMMIT, AFTER_COMMIT]);
    expect(
      readme,
      'README keeps the historical PR branch commit as provenance only',
    ).toContain(HISTORICAL_AFTER_COMMIT);
    expect(
      readme,
      'historical PR branch commit is not a git archive reproduction pin',
    ).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(
      captureSource,
      'capture script pins AFTER_COMMIT to the main-reachable squash commit',
    ).not.toContain(`AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`);
    // `unknown` (shallow / missing history) is skipped; an unreachable pin
    // throws inside the helper and fails this guard.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  });

  it('documents the Before/After scenario behaviour in the README table', () => {
    const readyCells = readmeCells(readmeScenarioRowFor('ready'));
    expect(readyCells[2]).toContain(
      '状态「待开始」，面板 4 行，`data-code` 为 0 个，主按钮为「开始游戏」但不持有焦点',
    );
    expect(readyCells[3]).toContain(
      '状态相同，面板 5 行，新增「P Esc 暂停 / 继续」，9 个键帽都有 `data-code`，主按钮为「开始游戏」并持有焦点',
    );

    const pausedCells = readmeCells(readmeScenarioRowFor('paused'));
    expect(pausedCells[2]).toContain('状态保持「进行中」（`data-status="running"`）');
    expect(pausedCells[2]).toContain('announcer 为「游戏开始」，遮罩隐藏');
    expect(pausedCells[3]).toContain(
      '状态变为「已暂停」（`data-status="paused"`）',
    );
    expect(pausedCells[3]).toContain(
      'announcer 为「游戏已暂停」，遮罩显示 `PAUSED` / 「已暂停」/「按 P、Esc、空格或点击按钮继续。」，主按钮为「继续游戏」并持有焦点',
    );
  });

  it('pairs the README provenance rows with the Before and After source hashes', () => {
    const beforeRow = readmeProvenanceRowFor('Before');
    expect(beforeRow).toContain(BEFORE_COMMIT);
    for (const hash of [
      BEFORE_VIEW_SHA256,
      BEFORE_SCENE_SHA256,
      BREAKOUT_CSS_SHA256,
      APP_CSS_SHA256,
      BEFORE_APP_TS_SHA256,
    ]) {
      expect(beforeRow, `Before provenance row contains ${hash}`).toContain(hash);
    }
    expect(beforeRow).not.toContain(AFTER_VIEW_SHA256);
    expect(beforeRow).not.toContain(AFTER_SCENE_SHA256);
    expect(beforeRow).not.toContain(KEYBOARD_CONTROLS_SHA256);
    expect(beforeRow).not.toContain(AFTER_APP_TS_SHA256);

    const afterRow = readmeProvenanceRowFor('After');
    expect(afterRow).toContain(AFTER_COMMIT);
    for (const hash of [
      AFTER_VIEW_SHA256,
      AFTER_SCENE_SHA256,
      BREAKOUT_CSS_SHA256,
      APP_CSS_SHA256,
      KEYBOARD_CONTROLS_SHA256,
      AFTER_APP_TS_SHA256,
    ]) {
      expect(afterRow, `After provenance row contains ${hash}`).toContain(hash);
    }
    expect(afterRow).not.toContain(BEFORE_VIEW_SHA256);
    expect(afterRow).not.toContain(BEFORE_SCENE_SHA256);
    expect(afterRow).not.toContain(BEFORE_APP_TS_SHA256);
  });

  it('keeps the source hashes as historical archive provenance instead of pinning current product source', () => {
    const pinnedScope = readme.split('### 源码钉住范围')[1] ?? '';
    expect(
      pinnedScope,
      'README documents the narrowed source-pinning scope',
    ).not.toBe('');
    expect(
      pinnedScope,
      'README states the current product source is no longer pinned',
    ).toContain('当前产品源码不再钉');

    const provenanceLine = pinnedScope
      .split('\n')
      .find((line) => line.includes('历史 provenance'));
    expect(
      provenanceLine,
      'README source-pinning section documents the historical provenance',
    ).toBeDefined();
    expect(provenanceLine).toContain(
      `固定 Before / After 归档树（\`${BEFORE_SHORT}\` 与 \`${AFTER_SHORT}\`）`,
    );
    expect(
      [...(provenanceLine ?? '').matchAll(/`([0-9a-f]{8})`/g)].map(
        (match) => match[1],
      ),
      'README provenance names the archived Before/After commits, not a stale tree',
    ).toEqual([BEFORE_SHORT, AFTER_SHORT]);

    for (const expected of [
      '`src/games/breakout/view.ts`',
      '`src/games/breakout/scene.ts`',
      '`src/games/breakout/breakout.css`',
      '`src/styles/app.css`',
      '`src/share/keyboard-controls.ts`',
      '`src/app/app.ts`',
      '历史 provenance',
      'GameServices',
      '无需重采本目录证据或同步守卫',
      '`src/games/breakout/view.test.ts`',
      '`src/games/breakout/scene.test.ts`',
      '`src/games/breakout/gamepad.test.ts`',
      '`src/app/app.test.ts`',
      '挂载后',
      '焦点',
      '固定到 commit SHA',
      'Before / After',
      '`evidence/**`',
      '#1892',
    ]) {
      expect(readme, `README documents ${expected}`).toContain(expected);
    }
  });

  it('does not read or hash the current product source from the guard', () => {
    const guardSource = readFileSync(join(ROOT, GUARD_PATH), 'utf8');
    for (const forbidden of [
      ['CURRENT', 'SOURCE', 'PATHS'].join('_'),
      ['EXPECTED', 'CURRENT', 'SOURCE', 'PATHS'].join('_'),
      ['sha256', 'Of', 'File'].join(''),
      ['product source changed', 'without recapturing the evidence'].join(' '),
    ]) {
      expect(
        guardSource,
        `guard no longer contains ${forbidden}`,
      ).not.toContain(forbidden);
    }
    expect(
      guardSource,
      'guard no longer resolves or reads paths under the current src/ product tree',
    ).not.toMatch(/ROOT,\s*['"]src\//);
  });

  it('records the keyboard panel rows, data-code, pause state and announcer', () => {
    expect(report.expectedRows).toEqual({
      before: BEFORE_ROWS,
      after: AFTER_ROWS,
    });
    expect(report.expectedStates).toEqual({
      ready: {
        before: {
          status: '待开始',
          dataStatus: 'ready',
          announcer: '',
          score: '0',
          lives: '3',
          level: '1',
          overlayHidden: false,
          overlayKicker: 'READY',
          overlayTitle: '击碎整面砖墙',
          primaryText: '开始游戏',
          primaryFocused: false,
        },
        after: {
          status: '待开始',
          dataStatus: 'ready',
          announcer: '',
          score: '0',
          lives: '3',
          level: '1',
          overlayHidden: false,
          overlayKicker: 'READY',
          overlayTitle: '击碎整面砖墙',
          primaryText: '开始游戏',
          primaryFocused: true,
        },
      },
      paused: {
        before: {
          status: '进行中',
          dataStatus: 'running',
          announcer: '游戏开始',
          score: '0',
          lives: '3',
          level: '1',
          overlayHidden: true,
          overlayKicker: 'READY',
          overlayTitle: '击碎整面砖墙',
          primaryText: '开始游戏',
          primaryFocused: false,
        },
        after: {
          status: '已暂停',
          dataStatus: 'paused',
          announcer: '游戏已暂停',
          score: '0',
          lives: '3',
          level: '1',
          overlayHidden: false,
          overlayKicker: 'PAUSED',
          overlayTitle: '已暂停',
          primaryText: '继续游戏',
          primaryFocused: true,
        },
      },
    });
    expect(report.steps).toEqual({
      ready: ['load the debug round in READY state'],
      paused: [
        'load the debug round in READY state',
        'press Space to start the round and wait for the fixed debug steps',
        'press KeyP',
      ],
    });

    for (const row of report.records) {
      const expected = report.expectedStates[row.scenario][row.phase];
      expect(row.probe.status, `${row.name} status`).toBe(expected.status);
      expect(row.probe.dataStatus, `${row.name} data-status`).toBe(
        expected.dataStatus,
      );
      expect(row.probe.announcer, `${row.name} announcer`).toBe(
        expected.announcer,
      );
      expect(row.probe.score, `${row.name} score`).toBe(expected.score);
      expect(row.probe.lives, `${row.name} lives`).toBe(expected.lives);
      expect(row.probe.level, `${row.name} level`).toBe(expected.level);
      expect(row.probe.overlayHidden, `${row.name} overlayHidden`).toBe(
        expected.overlayHidden,
      );
      expect(row.probe.overlayKicker, `${row.name} overlayKicker`).toBe(
        expected.overlayKicker,
      );
      expect(row.probe.overlayTitle, `${row.name} overlayTitle`).toBe(
        expected.overlayTitle,
      );
      expect(row.probe.primaryText, `${row.name} primaryText`).toBe(
        expected.primaryText,
      );
      expect(row.probe.primaryFocused, `${row.name} primaryFocused`).toBe(
        expected.primaryFocused,
      );
      expect(row.probe.rows, `${row.name} panel rows`).toEqual(
        report.expectedRows[row.phase],
      );
      expect(row.probe.panelDataCodes, `${row.name} data-code`).toEqual(
        row.phase === 'before' ? [] : AFTER_DATA_CODES,
      );
      expect(row.probe.overlayBody, `${row.name} overlay body`).toBe(
        row.scenario === 'paused' && row.phase === 'after'
          ? PAUSED_BODY
          : '← / → 或 A / D 移动挡板，按空格发球。接住小球，打光砖块即可过关。',
      );
      expect(row.probe.viewport, `${row.name} viewport`).toEqual(
        row.viewportPixels,
      );
      expect(row.probe.scrollY, `${row.name} scrollY`).toBe(0);
      expect(row.probe.horizontalOverflow, `${row.name} overflow`).toBe(0);
    }

    for (const viewport of ['desktop-1440x1000', 'mobile-320x640'] as const) {
      const beforeReady = rowFor('before', 'ready', viewport);
      const afterReady = rowFor('after', 'ready', viewport);
      const beforePaused = rowFor('before', 'paused', viewport);
      const afterPaused = rowFor('after', 'paused', viewport);
      expect(beforeReady.probe.primaryFocused, `${viewport} before ready focus`).toBe(
        false,
      );
      expect(afterReady.probe.primaryFocused, `${viewport} after ready focus`).toBe(
        true,
      );
      expect(beforePaused.probe.dataStatus).toBe('running');
      expect(beforePaused.probe.overlayHidden).toBe(true);
      expect(afterPaused.probe.dataStatus).toBe('paused');
      expect(afterPaused.probe.overlayHidden).toBe(false);
      expect(afterPaused.probe.primaryFocused, `${viewport} paused focus`).toBe(true);
      expect(beforePaused.probe.primaryFocused, `${viewport} before paused focus`).toBe(
        false,
      );
    }
  });
});
