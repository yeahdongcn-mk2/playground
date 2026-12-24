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
 * Structural guard for the 2048 keyboard-panel, pause-loop and ready-focus
 * Before / After evidence (Issue #1690).
 *
 * The eight PNGs are produced by
 * `evidence/plan-1690-classic-2048/capture.mjs` inside the fixed Playwright
 * container from two git-archive product trees: Before is main 9cd2abae
 * (hand-written panel keycaps, P/Escape do nothing, READY primary button is
 * not focused) and After is the main-reachable squash merge 46026c88 whose
 * product tree is identical to the historical PR branch commit 93c2af37 (shared
 * keyboard contract panel rows, P/Escape pause, READY primary button keeps
 * focus after the route view mounts). This suite never runs the capture; it
 * re-reads the committed bytes and fails when the file list, PNG
 * sizes/bytes/sha256, README links, report provenance, panel rows or the
 * focus records drift.
 *
 * The source hashes in the README table, report provenance and capture script
 * are historical provenance for the fixed 9cd2abae / 46026c88 archive trees;
 * the historical 93c2af37 commit is provenance only and every reproduction
 * pin must stay reachable from origin/main.
 * This guard intentionally does not hash or pin the current product source
 * tree (Issue #1892; see the README source-pinning scope).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1690-classic-2048';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const GUARD_PATH = 'tests/unit/evidence-plan-1690-classic-2048.test.ts';

const BEFORE_COMMIT = '9cd2abae4877eaff0b2b40a1585fc665993e63fc';
const BEFORE_SHORT = '9cd2abae';
const AFTER_COMMIT = '46026c88548e67a2fc80097c8543f713e45b6959';
const AFTER_SHORT = '46026c88';
const HISTORICAL_AFTER_COMMIT =
  '93c2af37782671bde0459954bd8bf00675ddc3e3';
const HISTORICAL_AFTER_SHORT = '93c2af37';
const FOCUS_FIX_COMMIT = '5c4502f0fd8818915c03f57e0996ea3a44c00110';
const FOCUS_FIX_MERGE_COMMIT = 'eb7e5795ceae20ba2f775fbfa9d56de639a0e833';
const BEFORE_VIEW_SHA256 =
  '3d1b1348b7974773dafdf18b629f8a77186ef8c871e5ab0612202eee8c41bf40';
const AFTER_VIEW_SHA256 =
  '157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5';
const BEFORE_SCENE_SHA256 =
  '668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27';
const AFTER_SCENE_SHA256 =
  '668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27';
const GAME_CSS_SHA256 =
  '80c21bcf98ef85c2d9571cd1593ee148b69e4d40b43816b1567355bd5dac3130';
const APP_CSS_SHA256 =
  '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa';
const KEYBOARD_CONTROLS_SHA256 =
  'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a';
const BEFORE_APP_TS_SHA256 =
  '632f8dacbf07eb77fdcab3a65d2fcd80c25c5c5c509ea2e639dd18cf0e3f4ad7';
const AFTER_APP_TS_SHA256 =
  'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de';
const SOURCE_FILES = [
  'src/games/2048/view.ts',
  'src/games/2048/scene.ts',
  'src/games/2048/2048.css',
  'src/styles/app.css',
  'src/share/keyboard-controls.ts',
  'src/app/app.ts',
] as const;
const BEFORE_ROOT = '.plan/plan-1690-classic-2048-before';
const AFTER_ROOT = '.plan/plan-1690-classic-2048-after';
const READY_BOARD = '2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.';
const PAUSED_BOARD = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
const READY_URL =
  '#/games/2048?debug=1&board=2%2C4%2C8%2C16%2F32%2C64%2C128%2C256%2F512%2C1024%2C2048%2C.%2F.%2C.%2C.%2C.&seed=135';
const PAUSED_URL =
  '#/games/2048?debug=1&board=2%2C2%2C4%2C4%2F8%2C8%2C16%2C16%2F.%2C.%2C.%2C.%2F.%2C.%2C.%2C.&seed=135';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const TITLE =
  '2048 keyboard panel and pause loop Before / After evidence (Issue #1690)';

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
    file: 'before-2048-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 381154,
    sha256: '7625863edc06c474d609c49cdd464b428ab74bdc099db408b2895b4529e54ada',
  },
  {
    file: 'before-2048-paused-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 270585,
    sha256: 'e3e75630970d90c3916f6f348f9283dc16df9de1dff5a6308b0982ea3cc53a81',
  },
  {
    file: 'before-2048-ready-mobile-320x640.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3088,
    bytes: 536868,
    sha256: '4b6ec1bc9045dff865d0e0920f2024232c147e08cfa2d71de93468d89458462c',
  },
  {
    file: 'before-2048-paused-mobile-320x640.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3088,
    bytes: 378135,
    sha256: 'adfda928b9826025495fbb2ec66dd23490e4a373d79ff1df7cacc2631de0e957',
  },
  {
    file: 'after-2048-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 353809,
    sha256: 'f6e44a57c1291710d6f1f1ce7132612c59a916fe6a27fa01265cfe054afe2fcb',
  },
  {
    file: 'after-2048-paused-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 241243,
    sha256: 'e01f50487a18a38e1a80cd67b5dbdb5cf0cdaff25d2fb98cc114c37ddc3da4b0',
  },
  {
    file: 'after-2048-ready-mobile-320x640.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3326,
    bytes: 547493,
    sha256: 'b099a92025e6d065fb756c4ccd2f386ac53751bf1368c83a40cc616676164f51',
  },
  {
    file: 'after-2048-paused-mobile-320x640.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3326,
    bytes: 387225,
    sha256: '0eb046a425c1d372af7e9e831aa6e1f0998dc5b80ff0d68c865c86094f3e0b1c',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const DIRECTION_ROW = {
  keys: ['↑', '↓', '←', '→', 'W', 'A', 'S', 'D'],
  action: '滑动并合并',
};
const TOUCH_ROW = { keys: [], action: '在棋盘上滑动' };
const START_ROW = { keys: ['空格', 'Enter'], action: '开始 / 继续' };
const PAUSE_ROW = { keys: ['P', 'Esc'], action: '暂停 / 继续' };
const RESTART_ROW = { keys: ['R'], action: '开始 / 重新开始' };
const BEFORE_ROWS = [DIRECTION_ROW, TOUCH_ROW, RESTART_ROW];
const AFTER_ROWS = [
  DIRECTION_ROW,
  TOUCH_ROW,
  START_ROW,
  PAUSE_ROW,
  RESTART_ROW,
];

interface PanelRow {
  readonly keys: readonly string[];
  readonly action: string;
}

interface Probe {
  readonly status: string;
  readonly dataStatus: string | null;
  readonly score: string;
  readonly announcer: string;
  readonly overlayHidden: boolean | null;
  readonly primaryFocused: boolean;
  readonly focusedHidden: boolean;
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
  readonly overlayHidden: boolean;
  readonly primaryFocused: boolean;
  readonly focusedHidden: boolean;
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
      readonly gameCssSha256: string;
      readonly appCssSha256: string;
      readonly keyboardControlsSha256: string | null;
      readonly appTsSha256: string;
    };
    readonly after: {
      readonly commit: string;
      readonly viewSha256: string;
      readonly sceneSha256: string;
      readonly gameCssSha256: string;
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
  readonly boards: Record<ScenarioId, string>;
  readonly steps: Record<ScenarioId, readonly string[]>;
  readonly expectedRows: Record<Phase, readonly PanelRow[]>;
  readonly expectedStates: Record<ScenarioId, Record<Phase, ExpectedState>>;
  readonly beforePort: number;
  readonly afterPort: number;
  readonly viewports: readonly {
    readonly kind: string;
    readonly name: ViewportName;
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
    readonly fullPage: boolean;
  }[];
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

function rowFor(
  phase: Phase,
  scenario: ScenarioId,
  viewport: ViewportName,
): CaptureRow {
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

function readmeSourceRowFor(file: string): string {
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(`| \`${file}\` |`));
  if (row === undefined) {
    throw new Error(`missing README source provenance row for ${file}`);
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

describe('evidence/plan-1690-classic-2048 evidence guard', () => {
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
      expect(row.url).toBe(
        shot.scenario === 'ready' ? READY_URL : PAUSED_URL,
      );
      expect(row.dpr).toBe(shot.viewport === 'desktop-1440x1000' ? 1 : 2);
      expect(row.fullPage).toBe(shot.viewport === 'mobile-320x640');
      expect(row.viewportPixels).toEqual({
        width: shot.viewport === 'desktop-1440x1000' ? 1440 : 320,
        height: shot.viewport === 'desktop-1440x1000' ? 1000 : 640,
      });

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

  it('pins the Before baseline and the fixed archived After tree provenance', () => {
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
        gameCssSha256: GAME_CSS_SHA256,
        appCssSha256: APP_CSS_SHA256,
        keyboardControlsSha256: null,
        appTsSha256: BEFORE_APP_TS_SHA256,
      },
      after: {
        commit: AFTER_COMMIT,
        viewSha256: AFTER_VIEW_SHA256,
        sceneSha256: AFTER_SCENE_SHA256,
        gameCssSha256: GAME_CSS_SHA256,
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
    expect(report.seed).toBe('135');
    expect(report.boards).toEqual({
      ready: READY_BOARD,
      paused: PAUSED_BOARD,
    });
    expect(report.beforePort).toBe(4696);
    expect(report.afterPort).toBe(4695);
    expect(report.viewports).toEqual([
      {
        kind: 'desktop',
        name: 'desktop-1440x1000',
        width: 1440,
        height: 1000,
        dpr: 1,
        fullPage: false,
      },
      {
        kind: 'mobile',
        name: 'mobile-320x640',
        width: 320,
        height: 640,
        dpr: 2,
        fullPage: true,
      },
    ]);

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      FOCUS_FIX_COMMIT,
      FOCUS_FIX_MERGE_COMMIT,
      BEFORE_VIEW_SHA256,
      AFTER_VIEW_SHA256,
      BEFORE_SCENE_SHA256,
      AFTER_SCENE_SHA256,
      GAME_CSS_SHA256,
      APP_CSS_SHA256,
      KEYBOARD_CONTROLS_SHA256,
      BEFORE_APP_TS_SHA256,
      AFTER_APP_TS_SHA256,
      BEFORE_ROOT,
      AFTER_ROOT,
      CAPTURE_COMMAND,
      GUARD_PATH,
      '156.0.8078.80',
      'dark',
      'reduce',
      'zh-CN',
      'UTC',
      '1440×1000',
      '320×640',
      '准备开始',
      '进行中',
      '已暂停',
      '游戏已暂停',
      '开始游戏',
      'primaryFocused',
      'focusedHidden',
    ]) {
      expect(readme, `README contains ${expected}`).toContain(expected);
    }
    expect(
      readme,
      'README explains the focus fix merge commit equivalence',
    ).toContain(
      `\`${FOCUS_FIX_COMMIT}\` 的等价合并提交 \`${FOCUS_FIX_MERGE_COMMIT}\``,
    );
    expect(
      readme,
      '2048 keeps its established READY copy',
    ).not.toContain('待开始');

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
    expect(captureSource).toContain(GAME_CSS_SHA256);
    expect(captureSource).toContain(APP_CSS_SHA256);
    expect(captureSource).toContain(KEYBOARD_CONTROLS_SHA256);
    expect(captureSource).toContain(BEFORE_APP_TS_SHA256);
    expect(captureSource).toContain(AFTER_APP_TS_SHA256);
    expect(captureSource).toContain('primaryFocused');
    expect(captureSource).toContain('focusedHidden');
    const captureHeader = captureSource.slice(
      0,
      captureSource.indexOf('*/') + 2,
    );
    expect(
      captureHeader,
      'capture header names After as the main-reachable archive tree',
    ).toContain(`main-reachable archive tree ${AFTER_SHORT}`);
    expect(
      captureHeader,
      'capture header records the historical PR branch commit as provenance only',
    ).toContain(`historical PR branch commit ${HISTORICAL_AFTER_SHORT}`);
    expect(
      captureSource,
      'capture script no longer uses the old current-runtime-tree wording',
    ).not.toMatch(
      new RegExp(['current', 'runtime', 'tree'].join(' '), 'i'),
    );
    expect(
      captureSource,
      'capture script no longer uses the old Chinese current-runtime-tree wording',
    ).not.toContain(['当前', '运行时树'].join(''));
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
    expect(readyCells[2]).toContain('状态「准备开始」，面板 3 行');
    expect(readyCells[2]).toContain('主按钮「开始游戏」不持有焦点');
    expect(readyCells[3]).toContain(
      '状态相同，面板 5 行，新增「空格 Enter 开始 / 继续」与「P Esc 暂停 / 继续」',
    );
    expect(readyCells[3]).toContain('主按钮「开始游戏」持有焦点');

    const pausedCells = readmeCells(readmeScenarioRowFor('paused'));
    expect(pausedCells[2]).toContain(
      '状态保持「进行中」（`data-status="playing"`）',
    );
    expect(pausedCells[2]).toContain('announcer 为「游戏开始」，得分 60，overlay 隐藏');
    expect(pausedCells[3]).toContain(
      '状态变为「已暂停」（`data-status="paused"`）',
    );
    expect(pausedCells[3]).toContain(
      'announcer 为「游戏已暂停」，得分 60，overlay 隐藏',
    );
    expect(pausedCells[3]).toContain('焦点不在隐藏元素上');
  });

  it('pairs the README source rows with the Before and After hashes', () => {
    const viewRow = readmeSourceRowFor('src/games/2048/view.ts');
    expect(viewRow).toContain(BEFORE_VIEW_SHA256);
    expect(viewRow).toContain(AFTER_VIEW_SHA256);

    const sceneRow = readmeSourceRowFor('src/games/2048/scene.ts');
    expect(sceneRow).toContain(BEFORE_SCENE_SHA256);
    expect(sceneRow).toContain(AFTER_SCENE_SHA256);

    const gameCssRow = readmeSourceRowFor('src/games/2048/2048.css');
    expect(gameCssRow).toContain(GAME_CSS_SHA256);

    const appCssRow = readmeSourceRowFor('src/styles/app.css');
    expect(appCssRow).toContain(APP_CSS_SHA256);

    const keyboardRow = readmeSourceRowFor('src/share/keyboard-controls.ts');
    expect(keyboardRow).toContain('不存在');
    expect(keyboardRow).toContain(KEYBOARD_CONTROLS_SHA256);

    const appRow = readmeSourceRowFor('src/app/app.ts');
    expect(appRow).toContain(BEFORE_APP_TS_SHA256);
    expect(appRow).toContain(AFTER_APP_TS_SHA256);
  });

  it('no longer reads or hashes current product source when validating the evidence', () => {
    const guardSource = readFileSync(join(ROOT, GUARD_PATH), 'utf8');
    const normalizedGuardSource = guardSource.replace(/\s+/g, ' ');
    const currentRuntimeTreeZh = ['当前', '运行时树'].join('');
    const currentRuntimeTreeEn = ['current', 'runtime', 'tree'].join(' ');
    for (const token of [
      ['CURRENT', 'SOURCE', 'PATHS'].join('_'),
      ['sha256', 'Of', 'File'].join(''),
      ['product source changed', 'without recapturing the evidence'].join(' '),
    ]) {
      expect(
        guardSource,
        `guard no longer references ${token}`,
      ).not.toContain(token);
    }
    expect(
      guardSource,
      'guard no longer uses the old current-runtime-tree wording',
    ).not.toContain(currentRuntimeTreeZh);
    expect(
      guardSource,
      'guard no longer describes After with the old wording',
    ).not.toMatch(new RegExp(currentRuntimeTreeEn, 'i'));
    expect(
      normalizedGuardSource,
      'guard no longer builds a path under current src/',
    ).not.toMatch(/(?:join|resolve)\([^)]*['"`][^'"`]*src\//);
    expect(
      normalizedGuardSource,
      'guard no longer reads files from current src/',
    ).not.toMatch(
      /(?:readFileSync|existsSync|readdirSync|statSync)\([^)]*['"`][^'"`]*src\//,
    );
  });

  it('keeps every recorded source hash as historical archive provenance instead of current source pins', () => {
    const pinnedScope =
      readme.split('### 源码钉住范围')[1]?.split('\n## ')[0] ?? '';
    expect(
      pinnedScope,
      'README documents the narrowed source-pinning scope',
    ).not.toBe('');
    for (const expected of [
      '上表全部源码',
      '历史 provenance',
      '固定 Before / After 归档树',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      '当前产品源码不再钉',
      '共享键位契约',
      '无需重采本目录证据',
      '无需同步本目录守卫',
      '#1892',
      'plan-1688',
      'plan-1690-classic-breakout',
      ...SOURCE_FILES.map((file) => `\`${file}\``),
    ]) {
      expect(
        pinnedScope,
        `README 源码钉住范围 documents ${expected}`,
      ).toContain(expected);
    }
    expect(
      readme,
      'README no longer uses the old current-runtime-tree wording',
    ).not.toContain(['当前', '运行时树'].join(''));

    for (const marker of [
      '固定历史归档树',
      '`GameServices`',
      '`src/games/2048/view.test.ts`',
      '`src/games/2048/scene.test.ts`',
      '`src/app/app.test.ts`',
      '`evidence/**`',
      '固定到 commit SHA',
    ]) {
      expect(readme, `README documents ${marker}`).toContain(marker);
    }

    const provenanceParagraph = readme
      .split(/\n\s*\n/)
      .find((paragraph) => paragraph.includes('历史 provenance'));
    expect(
      provenanceParagraph,
      'README has a historical provenance paragraph',
    ).toBeDefined();
    expect(
      provenanceParagraph,
      `provenance paragraph archives Before ${BEFORE_COMMIT}`,
    ).toContain(`git archive ${BEFORE_COMMIT}`);
    expect(
      provenanceParagraph,
      `provenance paragraph archives After ${AFTER_COMMIT}`,
    ).toContain(`git archive ${AFTER_COMMIT}`);
    for (const file of SOURCE_FILES) {
      expect(
        provenanceParagraph,
        `provenance paragraph covers ${file}`,
      ).toContain(file);
    }
  });

  it('records the keyboard panel rows, pause state and ready focus', () => {
    expect(report.expectedRows).toEqual({
      before: BEFORE_ROWS,
      after: AFTER_ROWS,
    });
    expect(report.expectedStates).toEqual({
      ready: {
        before: {
          status: '准备开始',
          dataStatus: 'ready',
          announcer: '',
          score: '0',
          overlayHidden: false,
          primaryFocused: false,
          focusedHidden: false,
        },
        after: {
          status: '准备开始',
          dataStatus: 'ready',
          announcer: '',
          score: '0',
          overlayHidden: false,
          primaryFocused: true,
          focusedHidden: false,
        },
      },
      paused: {
        before: {
          status: '进行中',
          dataStatus: 'playing',
          announcer: '游戏开始',
          score: '60',
          overlayHidden: true,
          primaryFocused: false,
          focusedHidden: false,
        },
        after: {
          status: '已暂停',
          dataStatus: 'paused',
          announcer: '游戏已暂停',
          score: '60',
          overlayHidden: true,
          primaryFocused: false,
          focusedHidden: false,
        },
      },
    });
    expect(report.steps).toEqual({
      ready: ['load the debug board in READY state'],
      paused: [
        'load the debug board in READY state',
        'press ArrowLeft to start and merge (score 60)',
        'press KeyP',
      ],
    });

    expect(report.records, 'every capture row carries focus fields').toHaveLength(
      8,
    );
    for (const row of report.records) {
      const expected = report.expectedStates[row.scenario][row.phase];
      expect(typeof row.probe.primaryFocused, `${row.name} primaryFocused`).toBe(
        'boolean',
      );
      expect(typeof row.probe.focusedHidden, `${row.name} focusedHidden`).toBe(
        'boolean',
      );
      expect(row.probe.status, `${row.name} status`).toBe(expected.status);
      expect(row.probe.dataStatus, `${row.name} data-status`).toBe(
        expected.dataStatus,
      );
      expect(row.probe.announcer, `${row.name} announcer`).toBe(
        expected.announcer,
      );
      expect(row.probe.score, `${row.name} score`).toBe(expected.score);
      expect(row.probe.overlayHidden, `${row.name} overlayHidden`).toBe(
        expected.overlayHidden,
      );
      expect(row.probe.primaryFocused, `${row.name} primaryFocused`).toBe(
        expected.primaryFocused,
      );
      expect(row.probe.focusedHidden, `${row.name} focusedHidden`).toBe(
        expected.focusedHidden,
      );
      expect(row.probe.focusedHidden, `${row.name} focus hidden`).toBe(false);
      expect(row.probe.rows, `${row.name} panel rows`).toEqual(
        report.expectedRows[row.phase],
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
      expect(
        beforeReady.probe.primaryFocused,
        `${viewport} before ready focus stays unfocused like the baseline`,
      ).toBe(false);
      expect(
        afterReady.probe.primaryFocused,
        `${viewport} after ready primary button owns focus`,
      ).toBe(true);
      expect(afterReady.probe.focusedHidden, `${viewport} after ready hidden`).toBe(
        false,
      );
      expect(beforePaused.probe.dataStatus, `${viewport} before paused status`).toBe(
        'playing',
      );
      expect(beforePaused.probe.overlayHidden).toBe(true);
      expect(afterPaused.probe.dataStatus, `${viewport} after paused status`).toBe(
        'paused',
      );
      expect(afterPaused.probe.overlayHidden).toBe(true);
      expect(afterPaused.probe.primaryFocused).toBe(false);
      expect(afterPaused.probe.focusedHidden).toBe(false);
      expect(beforePaused.probe.focusedHidden).toBe(false);
    }
  });
});
