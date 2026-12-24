import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Structural guard for the PR #1740 review-fix Before / After evidence
 * (Issue #1690 / t3).
 *
 * The eight PNGs are produced by `evidence/plan-1690-fix-0-2048/capture.mjs`
 * inside the fixed Playwright container from two git-archive product trees:
 * Before is main 3a3f4e71 (three-row panel, P does nothing) and After is the
 * origin/main-reachable PR #1740 squash merge cd9f75c9, whose product tree is
 * identical to the historical PR branch commit 07384377 (five-row panel with
 * Space / Enter and P / Esc rows, P pauses). This suite never runs the capture;
 * it re-reads the committed bytes and fails when the file list, PNG
 * dimensions/bytes/sha256, README links, report provenance, panel rows or the
 * reproduction pins drift.
 *
 * The historical 07384377 commit is provenance only, and every reproduction
 * pin must stay reachable from origin/main.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1690-fix-0-2048';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND_BEFORE = `npm run screenshots:container -- ${SCRIPT_NAME} --phase before`;
const CAPTURE_COMMAND_AFTER = `npm run screenshots:container -- ${SCRIPT_NAME} --phase after`;
const CAPTURE_COMMAND = `${CAPTURE_COMMAND_BEFORE} && ${CAPTURE_COMMAND_AFTER}`;
const GUARD_PATH = 'tests/unit/evidence-plan-1690-fix-0-2048.test.ts';

const BEFORE_COMMIT = '3a3f4e7176f06a837404ced44a5667964bab6ec3';
const BEFORE_SHORT = '3a3f4e71';
const AFTER_COMMIT = 'cd9f75c942502e9019313b30e2c48d28ff0e3798';
const AFTER_SHORT = 'cd9f75c9';
const HISTORICAL_AFTER_COMMIT =
  '07384377dff20d61bc3f3d285abc16b23f8a58b1';
const HISTORICAL_AFTER_SHORT = '07384377';
const BEFORE_ROOT = '.plan/plan-1690-fix-0-2048-before';
const AFTER_ROOT = '.plan/plan-1690-fix-0-2048-after';
const READY_URL =
  '#/games/2048?debug=1&board=2%2C4%2C8%2C16%2F32%2C64%2C128%2C256%2F512%2C1024%2C2048%2C.%2F.%2C.%2C.%2C.&seed=135';
const PAUSED_URL =
  '#/games/2048?debug=1&board=2%2C2%2C4%2C4%2F8%2C8%2C16%2C16%2F.%2C.%2C.%2C.%2F.%2C.%2C.%2C.&seed=135';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const TITLE =
  '2048 keyboard panel and pause Before / After evidence (#1690/t3 PR #1740 review fix)';

type Phase = 'before' | 'after';
type ScenarioId = 'ready' | 'paused';
type ViewportName = '1440x1000' | '320x640';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: ScenarioId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly fullPage: boolean;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-2048-ready-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 391193,
    sha256: 'acd500bedf861bd4f621e1e8407eb594998042b3629091032b2ab41827dc0a52',
    fullPage: false,
  },
  {
    file: 'before-2048-ready-320x640.png',
    phase: 'before',
    scenario: 'ready',
    viewport: '320x640',
    width: 320,
    height: 1544,
    bytes: 196104,
    sha256: '8e52121daddc1486b982f820ce2fffa0774b8f34468ee5f1e4a0cf4627646122',
    fullPage: true,
  },
  {
    file: 'before-2048-paused-1440x1000.png',
    phase: 'before',
    scenario: 'paused',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 270585,
    sha256: 'e3e75630970d90c3916f6f348f9283dc16df9de1dff5a6308b0982ea3cc53a81',
    fullPage: false,
  },
  {
    file: 'before-2048-paused-320x640.png',
    phase: 'before',
    scenario: 'paused',
    viewport: '320x640',
    width: 320,
    height: 1544,
    bytes: 142576,
    sha256: 'ccff776248f36df07767ef7b2ef196537b79c06eb771113bd77fb322e8526bba',
    fullPage: true,
  },
  {
    file: 'after-2048-ready-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 363417,
    sha256: '7a91bb6cbd9ae6deea6c8022978583ca6df0ea798902ccbfde8fb01fe7cdbd7c',
    fullPage: false,
  },
  {
    file: 'after-2048-ready-320x640.png',
    phase: 'after',
    scenario: 'ready',
    viewport: '320x640',
    width: 320,
    height: 1663,
    bytes: 200734,
    sha256: '0075b2d20bb6591a2f9e8e525f7256ae4977c4614444afae448646a15126c87a',
    fullPage: true,
  },
  {
    file: 'after-2048-paused-1440x1000.png',
    phase: 'after',
    scenario: 'paused',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 241235,
    sha256: 'c23df55279eb7ba3e07ba36acc1bb4f8340f107bb098f9d156989ffb02d80f87',
    fullPage: false,
  },
  {
    file: 'after-2048-paused-320x640.png',
    phase: 'after',
    scenario: 'paused',
    viewport: '320x640',
    width: 320,
    height: 1663,
    bytes: 147434,
    sha256: 'a46506623cb9539a97be5c0d0daf40b457aba057b7ef421a103e9a80b28cf165',
    fullPage: true,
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
  readonly score: string;
  readonly announcer: string;
  readonly overlayHidden: boolean;
  readonly rows: readonly PanelRow[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scrollY: number;
  readonly horizontalOverflow: number;
}

interface ShotReport {
  readonly phase: Phase;
  readonly scenario: ScenarioId;
  readonly viewport: ViewportName;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly fullPage: boolean;
  readonly url: string;
  readonly probe: Probe;
}

interface ExpectedState {
  readonly status: string;
  readonly score: string;
  readonly announcer: string;
  readonly overlayHidden: boolean;
}

interface CaptureReport {
  readonly script: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly phases: Record<
    Phase,
    {
      readonly root: string;
      readonly commit: string;
      readonly short: string;
      readonly source: string;
    }
  >;
  readonly scenario: {
    readonly route: string;
    readonly seed: string;
    readonly boards: Record<ScenarioId, string>;
    readonly steps: Record<ScenarioId, readonly string[]>;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly clock: string;
    readonly expected: Record<
      Phase,
      {
        readonly ready: { readonly status: string; readonly panel: string };
        readonly paused: { readonly status: string; readonly announcer: string };
        readonly rows: readonly PanelRow[];
      }
    >;
  };
  readonly shots: Record<Phase, Record<string, ShotReport>>;
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

const EXPECTED_STATES: Record<
  ScenarioId,
  Record<Phase, ExpectedState>
> = {
  ready: {
    before: {
      status: '准备开始',
      score: '0',
      announcer: '',
      overlayHidden: false,
    },
    after: {
      status: '准备开始',
      score: '0',
      announcer: '',
      overlayHidden: false,
    },
  },
  paused: {
    before: {
      status: '进行中',
      score: '60',
      announcer: '游戏开始',
      overlayHidden: true,
    },
    after: {
      status: '已暂停',
      score: '60',
      announcer: '游戏已暂停',
      overlayHidden: true,
    },
  },
};

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  expect(bytes.toString('ascii', 12, 16), 'PNG IHDR chunk').toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function shotReportFor(shot: Shot): ShotReport {
  const shotReport = report.shots[shot.phase][`${shot.scenario}:${shot.viewport}`];
  if (shotReport === undefined) {
    throw new Error(
      `missing capture report: ${shot.phase} ${shot.scenario} ${shot.viewport}`,
    );
  }
  return shotReport;
}

function readmeRowFor(file: string): string {
  const row = readme
    .split('\n')
    .find(
      (line) =>
        line.startsWith('|') && line.includes(`[\`${file}\`](${file})`),
    );
  if (row === undefined) {
    throw new Error(`missing README table row for ${file}`);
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

describe('evidence/plan-1690-fix-0-2048 evidence guard', () => {
  it('commits the capture script, report, README and exactly eight PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('keeps every committed PNG at its recorded dimensions, bytes and sha256', () => {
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

      const shotReport = shotReportFor(shot);
      expect(shotReport.phase).toBe(shot.phase);
      expect(shotReport.scenario).toBe(shot.scenario);
      expect(shotReport.viewport).toBe(shot.viewport);
      expect(shotReport.file).toBe(`${EVIDENCE_RELATIVE}/${shot.file}`);
      expect(shotReport.width).toBe(shot.width);
      expect(shotReport.height).toBe(shot.height);
      expect(shotReport.bytes).toBe(shot.bytes);
      expect(shotReport.sha256).toBe(shot.sha256);
      expect(shotReport.fullPage).toBe(shot.fullPage);
      expect(shotReport.url).toBe(
        shot.scenario === 'ready' ? READY_URL : PAUSED_URL,
      );

      const expectedState = EXPECTED_STATES[shot.scenario][shot.phase];
      expect(shotReport.probe.status, `${shot.file} status`).toBe(
        expectedState.status,
      );
      expect(shotReport.probe.score, `${shot.file} score`).toBe(
        expectedState.score,
      );
      expect(shotReport.probe.announcer, `${shot.file} announcer`).toBe(
        expectedState.announcer,
      );
      expect(shotReport.probe.overlayHidden, `${shot.file} overlayHidden`).toBe(
        expectedState.overlayHidden,
      );
      expect(shotReport.probe.rows, `${shot.file} panel rows`).toEqual(
        shot.phase === 'before' ? BEFORE_ROWS : AFTER_ROWS,
      );
      expect(shotReport.probe.viewport, `${shot.file} viewport`).toEqual({
        width: shot.viewport === '1440x1000' ? 1440 : 320,
        height: shot.viewport === '1440x1000' ? 1000 : 640,
      });
      expect(shotReport.probe.scrollY, `${shot.file} scrollY`).toBe(0);
      expect(
        shotReport.probe.horizontalOverflow,
        `${shot.file} overflow`,
      ).toBe(0);

      const readmeRow = readmeRowFor(shot.file);
      expect(readme, `${shot.file} linked`).toContain(
        `[\`${shot.file}\`](${shot.file})`,
      );
      expect(readmeCells(readmeRow), `${shot.file} README row`).toEqual([
        shot.scenario,
        shot.viewport === '1440x1000' ? '1440×1000' : '320×640 整页',
        `[\`${shot.file}\`](${shot.file})`,
        `${shot.width}×${shot.height}`,
        String(shot.bytes),
        `\`${shot.sha256}\``,
      ]);
    }
  });

  it('pins the Before baseline, main-reachable After squash merge and report provenance', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.title).toBe(TITLE);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.phases).toEqual({
      before: {
        root: BEFORE_ROOT,
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        source: 'main before PR #1740',
      },
      after: {
        root: AFTER_ROOT,
        commit: AFTER_COMMIT,
        short: AFTER_SHORT,
        source: 'PR #1740 review fix',
      },
    });
    expect(report.scenario.route).toBe('#/games/2048');
    expect(report.scenario.seed).toBe('135');
    expect(report.scenario.theme).toBe('dark');
    expect(report.scenario.reducedMotion).toBe('reduce');
    expect(report.scenario.locale).toBe('zh-CN');
    expect(report.scenario.timezone).toBe('UTC');
    expect(report.scenario.clock).toBe('2026-12-22T12:00:00Z');
    expect(report.scenario.boards).toEqual({
      ready: '2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.',
      paused: '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.',
    });
    expect(report.scenario.expected.before.rows).toEqual(BEFORE_ROWS);
    expect(report.scenario.expected.after.rows).toEqual(AFTER_ROWS);

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
      BEFORE_ROOT,
      AFTER_ROOT,
      CAPTURE_COMMAND_BEFORE,
      CAPTURE_COMMAND_AFTER,
      GUARD_PATH,
      'origin/main',
      'squash',
      'provenance',
    ]) {
      expect(readme, `README contains ${expected}`).toContain(expected);
    }

    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(HISTORICAL_AFTER_SHORT);
    expect(captureSource).toContain(
      `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
    );
    expect(captureSource).toContain(
      `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
    );
    expect(captureSource).not.toContain(
      `git archive ${HISTORICAL_AFTER_COMMIT}`,
    );

    const beforeIndex = readme.lastIndexOf(CAPTURE_COMMAND_BEFORE);
    expect(beforeIndex).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
        beforeIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
        beforeIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(readme.lastIndexOf(CAPTURE_COMMAND_AFTER)).toBeGreaterThan(
      beforeIndex,
    );
  });

  it('keeps every README reproduction pin reachable from origin/main', { timeout: 60_000 }, () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_COMMIT, AFTER_COMMIT]);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(captureSource).not.toContain(
      `AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`,
    );
    // `unknown` (shallow / missing history) is skipped; an unreachable pin
    // throws inside the helper and fails this guard.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  });
});
