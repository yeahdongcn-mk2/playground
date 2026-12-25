import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { findPrEvidenceLinkIssues } from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Structural guard for the Breakout resume entry Before / After evidence
 * (Issue #1569, third round re-land replacing #1655).
 *
 * The four PNGs are produced by `evidence/plan-1569/breakout/capture.mjs`
 * inside the fixed Playwright container from two git-archive product trees:
 * Before is the task's starting main 2cbf6dae (no resume entry) and After is
 * d96bed0a, the current main commit this evidence-only task is based on (its
 * product tree is byte-identical to 7db3de53 where the Breakout resume work
 * landed in merged #1585 / #1636 / #1650; this task only adds evidence and
 * this guard, never product source). This suite never runs the capture; it
 * re-reads the committed bytes and fails when the file list, PNG sizes, sha256
 * values, README recipe, report provenance, pinned product-tree digests or
 * the asserted resume-entry / 44px / no-horizontal-scroll evidence drifts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1569/breakout';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;

const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const BEFORE_SHORT = '2cbf6dae';
const AFTER_COMMIT = 'd96bed0a6860c2c581b462905cdbc0ef80c06b72';
const AFTER_SHORT = 'd96bed0a';
const EVIDENCE_COMMIT = '4d48e1ea015cadbfc0678f9faeeeedf436313520';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480';
const AFTER_PRODUCT_TREE_SHA256 =
  '9d1b7370d31d341120c08ce3759fac52bf883b900584c41d52f843750c5223d3';
const BEFORE_FILE_COUNT = 161;
const AFTER_FILE_COUNT = 165;
const BEFORE_ROOT = '.plan/plan-1569-breakout-before';
const AFTER_ROOT = '.plan/plan-1569-breakout-after';
const RUN_KEY = 'playground:v1:breakout.run';
const SCENARIO_URL = '#/games/breakout?debug=1&seed=99';
const PREVIEW_PORT = 4684;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const TITLE = '补齐打砖块续玩开始前入口的 Before/After 真实视觉证据并加守卫';

type Phase = 'before' | 'after';
type ViewportName = '1440x1000' | '320x640';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-breakout-resume-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 357622,
    sha256: '59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1',
  },
  {
    file: 'before-breakout-resume-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 136297,
    sha256: 'bdffbcb8421c533e79b2b70b7ae9462e5c1555b7c1fed30da7f25a8c1ba846f2',
  },
  {
    file: 'after-breakout-resume-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 360553,
    sha256: 'ac1411707322c972842a2f2f5d2a3a82d093a3864516affc2ae5f68ff3fd86ee',
  },
  {
    file: 'after-breakout-resume-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 136729,
    sha256: '193212d2d4833534451e9c12db7b156b9429e08a354a14c5b1ad6100c19f53d2',
  },
];

const BASE_ASSERTIONS = [
  'no-console-or-page-errors',
  'viewport-matches',
  'png-matches-viewport',
  'ready-status',
  'ready-overlay-visible',
  'ready-status-label',
  'dark-reduced-motion',
  'locale-timezone',
  'no-horizontal-scroll',
  'overlay-actions-structure',
] as const;

const BEFORE_ASSERTIONS = [
  ...BASE_ASSERTIONS,
  'before-primary-label',
  'no-resume-entry',
  'no-discard-visible',
  'no-run-save-state',
  'no-run-save',
  'no-saved-round-before-reload',
] as const;

const AFTER_ASSERTIONS = [
  ...BASE_ASSERTIONS,
  'run-save-state',
  'resume-entry-present',
  'resume-primary-label',
  'discard-present',
  'resume-before-discard',
  'resume-label',
  'discard-label',
  'resume-action',
  'discard-action',
  'exists-run-resume',
  'touch-run-resume',
  'visible-run-resume',
  'in-viewport-run-resume',
  'exists-run-discard',
  'touch-run-discard',
  'visible-run-discard',
  'in-viewport-run-discard',
  'no-overlap-run-resume-run-discard',
  'run-save-written',
  'saved-round-survives-reload',
] as const;

const DYNAMIC_ASSERTION_PREFIXES = [
  'exists-',
  'touch-',
  'visible-',
  'in-viewport-',
  'no-overlap-',
] as const;

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface ButtonProbe {
  readonly testid: string;
  readonly text: string;
  readonly action: string;
  readonly type: string;
  readonly className: string;
  readonly hidden: boolean;
  readonly disabled: boolean | null;
  readonly rect: Rect | null;
  readonly minHeight: string;
  readonly display: string;
  readonly visibility: string;
}

interface PairProbe {
  readonly left: string;
  readonly right: string;
  readonly overlapArea: number;
}

interface SavedEngineConfig {
  readonly width: number;
  readonly height: number;
  readonly lives: number;
  readonly ballSpeed: number;
  readonly paddleWidth: number;
  readonly ballSpeedGain: number;
  readonly maxBallSpeed: number;
}

interface SavedProbe {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string | null;
  readonly daily: string | null;
  readonly savedAt: number | null;
  readonly state: {
    readonly version: number | null;
    readonly difficulty: string | null;
    readonly seed: number | null;
    readonly status: string | null;
    readonly score: number | null;
    readonly lives: number | null;
    readonly level: number | null;
    readonly paddleX: number | null;
    readonly ball: { readonly attached: boolean } | null;
    readonly paddleDirection: number | null;
    readonly ballSpeed: number | null;
    readonly accumulatorMs: number | null;
    readonly rngState: number | null;
    readonly bricksRemaining: number | null;
    readonly config: SavedEngineConfig | null;
  };
}

interface SavedBeforeReload {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string | null;
  readonly daily: string | null;
  readonly stateVersion: number | null;
  readonly difficulty: string | null;
  readonly seed: number | null;
  readonly status: string | null;
  readonly ball: { readonly attached: boolean } | null;
  readonly paddleX: number | null;
  readonly accumulatorMs: number | null;
  readonly rngState: number | null;
}

interface Probe {
  readonly status: string | null;
  readonly runSave: string | null;
  readonly overlayHidden: boolean | null;
  readonly statusText: string;
  readonly score: string;
  readonly lives: string;
  readonly level: string;
  readonly overlayActionsPresent: boolean;
  readonly primaryText: string;
  readonly primaryTestid: string | null;
  readonly primaryAction: string | null;
  readonly resumePresent: boolean;
  readonly discardPresent: boolean;
  readonly discardHidden: boolean | null;
  readonly resumeBeforeDiscard: boolean | null;
  readonly buttons: ButtonProbe[];
  readonly pairs: PairProbe[];
  readonly saved: SavedProbe | null;
  readonly savedRawPresent: boolean;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly document: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollHeight: number;
    readonly clientHeight: number;
  };
  readonly environment: {
    readonly prefersDark: boolean;
    readonly prefersReducedMotion: boolean;
    readonly locale: string;
    readonly timezone: string;
  };
}

interface CaptureRow {
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly savedBeforeReload: SavedBeforeReload | null;
  readonly probe: Probe;
  readonly assertions: string[];
}

interface PinnedTree {
  readonly root: string;
  readonly commit: string;
  readonly short: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: { readonly before: PinnedTree; readonly after: PinnedTree };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: string;
    readonly platform: string;
    readonly expectedPlatform: string;
    readonly imageRepository: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenario: {
    readonly url: string;
    readonly steps: string[];
    readonly saveKey: string;
    readonly viewports: string[];
  };
  readonly captures: CaptureRow[];
  readonly assertions: {
    readonly before: Record<string, string[]>;
    readonly after: Record<string, string[]>;
  };
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const beforeRows = report.captures.filter((row) => row.phase === 'before');
const afterRows = report.captures.filter((row) => row.phase === 'after');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  expect(bytes.toString('ascii', 12, 16), 'PNG IHDR chunk').toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function rowFor(phase: Phase, viewport: ViewportName): CaptureRow {
  const row = report.captures.find(
    (candidate) => candidate.phase === phase && candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row: ${phase} ${viewport}`);
  }
  return row;
}

function buttonFor(row: CaptureRow, testid: string): ButtonProbe {
  const button = row.probe.buttons.find((candidate) => candidate.testid === testid);
  if (button === undefined) {
    throw new Error(`missing button ${testid} in ${row.phase} ${row.viewport}`);
  }
  return button;
}

function expectRect(button: ButtonProbe, row: CaptureRow): Rect {
  expect(button.rect, `${row.phase} ${row.viewport} ${button.testid} rect`).not.toBeNull();
  if (button.rect === null) {
    throw new Error(`missing rect for ${button.testid}`);
  }
  return button.rect;
}

function expectReadmeListedValues(shot: Shot): void {
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(`| \`${shot.file}\``));
  expect(row, `${shot.file} README table row`).toBeDefined();
  if (row === undefined) {
    return;
  }
  expect(row, `${shot.file} README bytes`).toContain(String(shot.bytes));
  expect(row, `${shot.file} README sha256`).toContain(shot.sha256);
  expect(row, `${shot.file} README viewport`).toContain(
    shot.viewport === '1440x1000' ? '1440×1000' : '320×640',
  );
}

describe('evidence/plan-1569/breakout evidence guard', () => {
  it('commits the capture script, report, README and exactly four PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence directory file list').toEqual(
      EXPECTED_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('keeps every committed PNG at its viewport size with the recorded sha256', () => {
    expect(report.captures, 'capture row count').toHaveLength(SHOTS.length);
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
      const row = rowFor(shot.phase, shot.viewport);
      expect(row.file).toBe(`${EVIDENCE_RELATIVE}/${shot.file}`);
      expect(row.width).toBe(shot.width);
      expect(row.height).toBe(shot.height);
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(readme, `${shot.file} linked`).toContain(`./${shot.file}`);
      expect(readme, `${shot.file} sha256 in README`).toContain(shot.sha256);
      expectReadmeListedValues(shot);
    }
  });

  it('pins the Before baseline and the After product tree with fixed provenance', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1569);
    expect(report.subtask).toBe('t1');
    expect(report.title).toBe(TITLE);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance).toEqual({
      before: {
        root: BEFORE_ROOT,
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
      },
      after: {
        root: AFTER_ROOT,
        commit: AFTER_COMMIT,
        short: AFTER_SHORT,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
      },
    });
    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: '1',
      platform: 'linux/amd64',
      expectedPlatform: 'linux/amd64',
      imageRepository: 'mcr.microsoft.com/playwright',
      imageTag: 'v1.64.1-noble',
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.scenario).toEqual({
      url: SCENARIO_URL,
      steps: [
        'load the debug ordinary round in ready status',
        'click the primary button to serve the ball and wait 700ms',
        'reload the page',
        'wait for the opening screen and capture it before resuming',
      ],
      saveKey: RUN_KEY,
      viewports: ['1440x1000', '320x640'],
    });
    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_FILE_COUNT),
      String(AFTER_FILE_COUNT),
      BEFORE_ROOT,
      AFTER_ROOT,
      RUN_KEY,
      SCENARIO_URL,
      CAPTURE_COMMAND,
      TITLE,
      '真实 Chromium',
      '156.0.8078.80',
      'mcr.microsoft.com/playwright:v1.64.1-noble',
      PLAYWRIGHT_IMAGE_PIN.digest,
      'dark',
      'reduce',
      'zh-CN',
      'UTC',
      '1440×1000',
      '320×640',
      '继续上一局',
      '重新开始',
      'data-testid="run-resume"',
      'data-testid="run-discard"',
      'data-testid="overlay-actions"',
      'data-action="primary"',
      'tests/unit/evidence-plan-1569-breakout.test.ts',
    ]) {
      expect(readme, `README contains ${expected}`).toContain(expected);
    }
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
    expect(readme.lastIndexOf('npm run deps:worktree', commandIndex)).toBeGreaterThanOrEqual(0);
  });

  it('records the asserted resume-entry, mobile overflow, non-overlap and 44px evidence', () => {
    expect(report.assertions).toEqual({
      before: {
        'before 1440x1000': [...BEFORE_ASSERTIONS],
        'before 320x640': [...BEFORE_ASSERTIONS],
      },
      after: {
        'after 1440x1000': [...AFTER_ASSERTIONS],
        'after 320x640': [...AFTER_ASSERTIONS],
      },
    });
    for (const row of report.captures) {
      const expected =
        row.phase === 'before' ? [...BEFORE_ASSERTIONS] : [...AFTER_ASSERTIONS];
      expect(row.assertions, `${row.phase} ${row.viewport} assertions`).toEqual(
        expected,
      );
      expect(
        report.assertions[row.phase][`${row.phase} ${row.viewport}`],
        `${row.phase} ${row.viewport} report assertion map`,
      ).toEqual(expected);
    }
    for (const name of [...BEFORE_ASSERTIONS, ...AFTER_ASSERTIONS]) {
      if (DYNAMIC_ASSERTION_PREFIXES.some((prefix) => name.startsWith(prefix))) {
        continue;
      }
      expect(captureSource, `capture script declares ${name}`).toContain(
        `'${name}'`,
      );
    }
    for (const prefix of DYNAMIC_ASSERTION_PREFIXES) {
      expect(captureSource, `capture script declares ${prefix}*`).toContain(
        `\`${prefix}\${`,
      );
    }
  });

  it('records the Before baseline as a fresh ready screen with no resume entry or save', () => {
    expect(beforeRows).toHaveLength(2);
    for (const row of beforeRows) {
      const probe = row.probe;
      const expectedViewport =
        row.viewport === '1440x1000'
          ? { width: 1440, height: 1000 }
          : { width: 320, height: 640 };
      expect(probe.viewport).toEqual(expectedViewport);
      expect(probe.environment).toEqual({
        prefersDark: true,
        prefersReducedMotion: true,
        locale: 'zh-CN',
        timezone: 'UTC',
      });
      expect(probe.document.scrollWidth).toBeLessThanOrEqual(
        probe.document.clientWidth,
      );
      expect(probe.status).toBe('ready');
      expect(probe.overlayHidden).toBe(false);
      expect(probe.statusText).toBe('待开始');
      expect(probe.overlayActionsPresent).toBe(true);
      expect(probe.primaryText).toBe('开始游戏');
      expect(probe.primaryTestid).toBeNull();
      expect(probe.primaryAction).toBe('primary');
      expect(probe.resumePresent).toBe(false);
      expect(probe.discardPresent).toBe(false);
      expect(probe.discardHidden).toBeNull();
      expect(probe.runSave).toBeNull();
      expect(probe.saved).toBeNull();
      expect(probe.savedRawPresent).toBe(false);
      expect(row.savedBeforeReload).toBeNull();
      expect(probe.buttons.map((button) => button.text)).toEqual(['开始游戏']);
      expect(probe.pairs).toEqual([]);
    }
  });

  it('records the After resume entry, both clickable buttons and the saved ordinary round', () => {
    expect(afterRows).toHaveLength(2);
    for (const row of afterRows) {
      const probe = row.probe;
      const expectedViewport =
        row.viewport === '1440x1000'
          ? { width: 1440, height: 1000 }
          : { width: 320, height: 640 };
      expect(probe.viewport).toEqual(expectedViewport);
      expect(probe.environment).toEqual({
        prefersDark: true,
        prefersReducedMotion: true,
        locale: 'zh-CN',
        timezone: 'UTC',
      });
      expect(probe.document.scrollWidth).toBeLessThanOrEqual(
        probe.document.clientWidth,
      );
      expect(probe.status).toBe('ready');
      expect(probe.overlayHidden).toBe(false);
      expect(probe.statusText).toBe('待开始');
      expect(probe.overlayActionsPresent).toBe(true);
      expect(probe.runSave).toBe('resume');
      expect(probe.resumePresent).toBe(true);
      expect(probe.discardPresent).toBe(true);
      expect(probe.discardHidden).toBe(false);
      expect(probe.resumeBeforeDiscard).toBe(true);
      expect(probe.primaryText).toBe('继续上一局');
      expect(probe.primaryTestid).toBe('run-resume');
      expect(probe.primaryAction).toBe('primary');
      expect(probe.buttons.map((button) => button.testid)).toEqual([
        'run-resume',
        'run-discard',
      ]);
      expect(probe.pairs).toEqual([
        { left: 'run-resume', right: 'run-discard', overlapArea: 0 },
      ]);
      for (const button of probe.buttons) {
        const label = button.testid === 'run-resume' ? '继续上一局' : '重新开始';
        const action = button.testid === 'run-resume' ? 'primary' : 'run-discard';
        expect(button.text, `${button.testid} text`).toBe(label);
        expect(button.action, `${button.testid} action`).toBe(action);
        expect(button.type, `${button.testid} type`).toBe('button');
        expect(button.hidden, `${button.testid} hidden`).toBe(false);
        expect(button.disabled, `${button.testid} disabled`).toBe(false);
        expect(button.display, `${button.testid} display`).toBe('flex');
        expect(button.visibility, `${button.testid} visibility`).toBe('visible');
        expect(button.minHeight, `${button.testid} min-height`).toBe('44px');
        const rect = expectRect(button, row);
        expect(rect.height, `${button.testid} height`).toBeGreaterThanOrEqual(44);
        expect(rect.width, `${button.testid} width`).toBeGreaterThanOrEqual(44);
        expect(rect.x, `${button.testid} x`).toBeGreaterThanOrEqual(-0.5);
        expect(rect.y, `${button.testid} y`).toBeGreaterThanOrEqual(-0.5);
        expect(rect.right, `${button.testid} right`).toBeLessThanOrEqual(
          expectedViewport.width + 0.5,
        );
        expect(rect.bottom, `${button.testid} bottom`).toBeLessThanOrEqual(
          expectedViewport.height + 0.5,
        );
      }
      expect(row.savedBeforeReload).not.toBeNull();
      if (row.savedBeforeReload === null) {
        continue;
      }
      expect(row.savedBeforeReload.version).toBe(1);
      expect(row.savedBeforeReload.gameId).toBe('breakout');
      expect(row.savedBeforeReload.mode).toBe('normal');
      expect(row.savedBeforeReload.daily).toBeNull();
      expect(row.savedBeforeReload.stateVersion).toBe(1);
      expect(row.savedBeforeReload.difficulty).toBe('normal');
      expect(row.savedBeforeReload.seed).toBe(99);
      expect(row.savedBeforeReload.status).toBe('running');
      expect(row.savedBeforeReload.ball?.attached).toBe(false);
      expect(row.savedBeforeReload.paddleX).toBe(240);
      expect(typeof row.savedBeforeReload.accumulatorMs).toBe('number');
      expect(row.savedBeforeReload.rngState).toBe(1831565912);
      expect(probe.saved).not.toBeNull();
      if (probe.saved === null) {
        continue;
      }
      expect(probe.saved.version).toBe(1);
      expect(probe.saved.gameId).toBe('breakout');
      expect(probe.saved.mode).toBe('normal');
      expect(probe.saved.daily).toBeNull();
      expect(typeof probe.saved.savedAt).toBe('number');
      expect(probe.saved.state.version).toBe(1);
      expect(probe.saved.state.difficulty).toBe('normal');
      expect(probe.saved.state.seed).toBe(99);
      expect(probe.saved.state.status).toBe('running');
      expect(probe.saved.state.score).toBe(0);
      expect(probe.saved.state.lives).toBe(3);
      expect(probe.saved.state.level).toBe(1);
      expect(probe.saved.state.paddleX).toBe(240);
      expect(probe.saved.state.ball?.attached).toBe(false);
      expect(probe.saved.state.paddleDirection).toBe(0);
      expect(probe.saved.state.ballSpeed).toBe(320);
      expect(typeof probe.saved.state.accumulatorMs).toBe('number');
      expect(probe.saved.state.rngState).toBe(1831565912);
      expect(probe.saved.state.bricksRemaining).toBe(40);
      expect(probe.saved.state.config).toEqual({
        width: 480,
        height: 720,
        paddleWidth: 96,
        paddleHeight: 14,
        paddleSpeed: 620,
        paddleBottomMargin: 36,
        ballRadius: 8,
        ballSpeed: 320,
        ballSpeedGain: 40,
        maxBallSpeed: 680,
        lives: 3,
        brickColumns: 10,
        brickRows: 4,
        brickMaxRows: 8,
        brickRowsPerLevel: 1,
        brickTop: 72,
        brickSideMargin: 24,
        brickGap: 4,
        brickHeight: 24,
        scorePerBrick: 10,
        serveAngleDegrees: 30,
        maxBounceAngleDegrees: 60,
      });
      expect(probe.saved.state.status).toBe(row.savedBeforeReload.status);
      expect(probe.saved.state.rngState).toBe(row.savedBeforeReload.rngState);
      expect(probe.saved.state.seed).toBe(row.savedBeforeReload.seed);
      expect(probe.saved.state.difficulty).toBe(row.savedBeforeReload.difficulty);
    }
  });

  it('matches the recorded mobile and desktop geometry in the README', () => {
    const mobile = rowFor('after', '320x640');
    const mobileResume = buttonFor(mobile, 'run-resume');
    const mobileDiscard = buttonFor(mobile, 'run-discard');
    const mobileResumeRect = expectRect(mobileResume, mobile);
    const mobileDiscardRect = expectRect(mobileDiscard, mobile);
    expect(mobile.probe.document.scrollWidth).toBe(320);
    expect(mobile.probe.document.clientWidth).toBe(320);
    for (const expected of [
      `${mobileResumeRect.width}×${mobileResumeRect.height}px`,
      `x=${mobileResumeRect.x}..${mobileResumeRect.right}`,
      `y=${mobileResumeRect.y}..${mobileResumeRect.bottom}`,
      `y=${mobileDiscardRect.y}..${mobileDiscardRect.bottom}`,
      'scrollWidth=320',
      'clientWidth=320',
    ]) {
      expect(readme, `README mobile geometry ${expected}`).toContain(expected);
    }
    const desktop = rowFor('after', '1440x1000');
    const desktopResume = buttonFor(desktop, 'run-resume');
    const desktopDiscard = buttonFor(desktop, 'run-discard');
    const desktopResumeRect = expectRect(desktopResume, desktop);
    const desktopDiscardRect = expectRect(desktopDiscard, desktop);
    expect(desktop.probe.document.scrollWidth).toBe(1440);
    expect(desktop.probe.document.clientWidth).toBe(1440);
    for (const expected of [
      `${desktopResumeRect.width}×${desktopResumeRect.height}px`,
      `x=${desktopResumeRect.x}..${desktopResumeRect.right}`,
      `y=${desktopResumeRect.y}..${desktopResumeRect.bottom}`,
      `y=${desktopDiscardRect.y}..${desktopDiscardRect.bottom}`,
    ]) {
      expect(readme, `README desktop geometry ${expected}`).toContain(expected);
    }
  });

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_COMMIT,
    ]);
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    expect(readme).toContain(EVIDENCE_COMMIT);
    expect(
      checkEvidenceReproPin(EVIDENCE_COMMIT, { root: ROOT }).status,
      `README evidence commit ${EVIDENCE_COMMIT}`,
    ).not.toBe('unreachable');
    const linkRefs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
    expect(linkRefs.length).toBeGreaterThan(0);
    for (const ref of new Set(linkRefs)) {
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `README link ref ${ref}`,
      ).toBe(true);
      if (ref === 'main') {
        continue;
      }
      expect(
        checkEvidenceReproPin(ref, { root: ROOT }).status,
        `README link commit ${ref}`,
      ).not.toBe('unreachable');
    }
  }, 20_000);

  it('keeps every README evidence link pinned to commit SHA or main', () => {
    expect(readme).not.toContain('blob/agent/');
    expect(readme).not.toContain('/agent/');
    expect(findPrEvidenceLinkIssues(readme)).toEqual([]);
    const links = [...readme.matchAll(/https?:\/\/[^\s<>"'`)]+/g)]
      .map((match) => match[0].replace(/[.,;:!?。，；：！？]+$/, ''))
      .filter((url) =>
        /^https:\/\/(?:github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)|raw\.githubusercontent\.com\/yeahdongcn-mk2\/playground)\//.test(
          url,
        ),
      );
    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const url of links) {
      const match = /(?:github\.com\/[^/]+\/[^/]+\/(?:blob|raw)|raw\.githubusercontent\.com\/[^/]+\/[^/]+)\/([^/]+)\//.exec(
        url,
      );
      expect(match, `README URL ref: ${url}`).not.toBeNull();
      const ref = match?.[1] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `README URL is pinned to main or a commit SHA: ${url}`,
      ).toBe(true);
    }
    for (const shot of SHOTS) {
      expect(
        links.some((url) =>
          url.endsWith(`/evidence/${EVIDENCE_RELATIVE.split('/').slice(1).join('/')}/${shot.file}`),
        ),
        `${shot.file} pinned link`,
      ).toBe(true);
    }
    for (const match of readme.matchAll(/\]\((\.\.?\/[^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      const path = target.split('#')[0] ?? '';
      expect(existsSync(resolve(EVIDENCE_DIR, path)), `README link ${target}`).toBe(
        true,
      );
    }
  });

  it('keeps the capture script pinned to both fixed trees and the container entry', () => {
    expect(captureSource).toContain(`const SCRIPT_NAME = '${SCRIPT_NAME}';`);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(`const BEFORE_ROOT = '${BEFORE_ROOT}';`);
    expect(captureSource).toContain(`const AFTER_ROOT = '${AFTER_ROOT}';`);
    expect(captureSource).toContain(`const RUN_KEY = '${RUN_KEY}';`);
    expect(captureSource).toContain(`const SCENARIO_HASH = '${SCENARIO_URL}';`);
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(
      'captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`',
    );
    expect(captureSource).toContain('computeProductTreeDigest');
    expect(captureSource).toContain('prepareTree(beforeRoot');
    expect(captureSource).toContain('prepareTree(afterRoot');
    expect(captureSource).toContain("!source.includes('run-resume')");
    expect(captureSource).toContain(
      "source.includes('run-resume') && source.includes('run-discard')",
    );
    expect(captureSource).toContain(
      `const BEFORE_PRODUCT_TREE_SHA256 =\n  '${BEFORE_PRODUCT_TREE_SHA256}';`,
    );
    expect(captureSource).toContain(
      `const AFTER_PRODUCT_TREE_SHA256 =\n  '${AFTER_PRODUCT_TREE_SHA256}';`,
    );
    const prepareTreeMatch =
      /function prepareTree\(root, phase\) \{([\s\S]*?)\n\}/.exec(captureSource);
    expect(prepareTreeMatch, 'prepareTree function').not.toBeNull();
    const prepareTreeSource = prepareTreeMatch?.[1] ?? '';
    expect(prepareTreeSource).toContain(
      "const expectedSha256 =\n    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;",
    );
    expect(prepareTreeSource).toContain(
      'assertProductTree(root, expectedSha256, {',
    );
    expect(captureSource).toContain('waitForTimeout(700)');
    expect(captureSource).toContain("waitUntil: 'networkidle'");
    expect(captureSource).toContain('captureScreenshot');
    expect(captureSource).toContain('touch-${button.testid}');
    expect(captureSource).toContain('in-viewport-${button.testid}');
    expect(captureSource).toContain('no-overlap-${pair.left}-${pair.right}');
    expect(captureSource).toContain('printCaptureTargets');
    expect(captureSource).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(captureSource).not.toContain('page.route(');
    expect(captureSource).not.toContain('setContent(');
    expect(captureSource).not.toContain('git rev-parse');
    expect(captureSource).not.toContain('buildTree(REPO_ROOT');
  });

  it('declares one desktop container target and its fixed preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  }, 60_000);
});
