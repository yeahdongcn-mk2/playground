import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../scripts/lib/plan-1570-shared.mjs';

/**
 * Structural guard for the Zhen Sha resume prompt Before / After evidence
 * (Issue #1570 t2).
 *
 * The four PNGs are produced by `evidence/plan-1570/t2-zhen-sha/capture.mjs`
 * inside the fixed Playwright container from two git-archive product trees:
 * Before is the task's starting main 2cbf6dae (no resume entry) and After is
 * bcd7b903, the product tree this task's final head builds (the Zhen Sha
 * resume feature landed in merged commit 15069218; this task only adds
 * evidence and this guard, never product source). This suite never runs the
 * capture; it re-reads the committed bytes and fails when the file list, PNG
 * sizes, sha256 values, README recipe, report provenance or the asserted
 * resume-prompt / 44px / no-horizontal-scroll evidence drifts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_SHARED_MODULE = 'scripts/lib/plan-1570-evidence.mjs';
const PROBE_SHARED_MODULE = 'scripts/lib/plan-1570-probe.mjs';
const EVIDENCE_RELATIVE = 'evidence/plan-1570/t2-zhen-sha';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;

const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const BEFORE_SHORT = '2cbf6dae';
const AFTER_COMMIT = 'bcd7b903f6bd6410578ae674ddbe3f7e601eca49';
const AFTER_SHORT = 'bcd7b903';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480';
const AFTER_PRODUCT_TREE_SHA256 =
  'acc0e52b83a85ed52c51b1d4330b5eb265ebfcdc51e9dedda5b8dc48044b5012';
const BEFORE_FILE_COUNT = 161;
const AFTER_FILE_COUNT = 165;
const RESUME_FEATURE_COMMIT = '15069218f65d38f9d2b51ff8e1082633a321b5ee';
const BEFORE_ROOT = '.plan/plan-1570-t2-before';
const AFTER_ROOT = '.plan/plan-1570-t2-after';
const RUN_KEY = 'playground:v1:zhen-sha.run';
const SCENARIO_URL = '#/games/zhen-sha?debug=1';
const PREVIEW_PORT = 4684;
const PNG_SIGNATURE = '89504e470d0a1a0a';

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
    file: 'before-zhen-sha-resume-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 531927,
    sha256: 'c7c2b3ba75fa3e18e5b65fb51173959375008602cfa7ada425a8d7ef45c8e863',
  },
  {
    file: 'before-zhen-sha-resume-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 169408,
    sha256: '6e58b537f739877fea97cc5e607bcd1c344893fe7dbd18b68cf4e2e5d637fcb7',
  },
  {
    file: 'after-zhen-sha-resume-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 316927,
    sha256: '8a8d684d5abf86a07ce981a611293a1dfee1f43a95fb996fdc3f2ecb905ff48e',
  },
  {
    file: 'after-zhen-sha-resume-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 70464,
    sha256: '232dc8361000bc41dce62b42ebb11684a99efba176a981fc30ef8bbb406d73e1',
  },
];

const BASE_ASSERTIONS = [
  'no-console-or-page-errors',
  'viewport-matches',
  'png-matches-viewport',
  'dark-reduced-motion',
  'locale-timezone',
  'no-horizontal-scroll',
  'played-before-reload',
  'reload-prompt-frozen',
] as const;

const BEFORE_ASSERTIONS = [
  ...BASE_ASSERTIONS,
  'no-resume-prompt',
  'no-resume-entry',
  'no-run-save',
];

const AFTER_ASSERTIONS = [
  ...BASE_ASSERTIONS,
  'resume-prompt-visible',
  'resume-prompt-title',
  'resume-prompt-body',
  'resume-and-discard-present',
  'resume-label',
  'discard-label',
  'touch-run-resume',
  'visible-run-resume',
  'in-viewport-run-resume',
  'touch-run-discard',
  'visible-run-discard',
  'in-viewport-run-discard',
  'no-overlap-run-resume-run-discard',
  'run-save-written',
  'saved-unchanged-while-waiting',
];

const DYNAMIC_ASSERTION_PREFIXES = [
  'touch-',
  'visible-',
  'in-viewport-',
  'no-overlap-',
] as const;

// Assertions declared by the shared probe module, not repeated in capture.mjs.
const SHARED_ASSERTIONS = [
  'no-console-or-page-errors',
  'viewport-matches',
  'png-matches-viewport',
  'dark-reduced-motion',
  'locale-timezone',
  'no-horizontal-scroll',
  'no-resume-prompt',
  'no-resume-entry',
  'no-run-save',
  'resume-prompt-visible',
  'resume-prompt-title',
  'resume-prompt-body',
  'resume-and-discard-present',
  'resume-label',
  'discard-label',
] as const;

// Assertions kept in the Zhen Sha script because they check its own probe.
const CAPTURE_SPECIFIC_ASSERTIONS = [
  'played-before-reload',
  'reload-prompt-frozen',
  'run-save-written',
  'saved-unchanged-while-waiting',
] as const;

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const EXPECTED_PLAYED = {
  step: 561,
  elapsedMs: 4675,
  status: 'playing',
  momentum: 3,
  perfects: 3,
  hits: 0,
  score: 900,
  boss: { name: '黑煞', phase: 1, guard: 'broken' },
  breakTicksLeft: 219,
  attack: null,
} as const;

const EXPECTED_FRESH_DEBUG = {
  step: 0,
  elapsedMs: 0,
  status: 'playing',
  momentum: 0,
  perfects: 0,
  hits: 0,
  score: 0,
  boss: { name: '黑煞', phase: 1, guard: 'up' },
  breakTicksLeft: 0,
  seed: 1,
} as const;

const EXPECTED_SAVED = {
  version: 1,
  gameId: 'zhen-sha',
  mode: 'normal',
  daily: null,
  savedAt: expect.any(Number),
  state: {
    engine: {
      status: 'playing',
      stepIndex: 561,
      elapsedMs: 4675,
      bossIndex: 0,
      phaseIndex: 0,
      moveIndex: 0,
      attack: null,
      nextAttackAtStep: 432,
      charging: false,
      momentum: 3,
      perfects: 3,
      hits: 0,
      score: 900,
      breakUntilStep: 780,
      lastJudgement: 'perfect',
      chartBosses: 1,
      pendingInputs: 0,
    },
    events: 4,
    eventTypes: ['perfect', 'break'],
    lastEvent: { type: 'break', step: 540 },
  },
};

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

interface SavedProbe {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string | null;
  readonly daily: string | null;
  readonly savedAt: number | null;
  readonly state: {
    readonly engine: {
      readonly status: string;
      readonly stepIndex: number;
      readonly elapsedMs: number;
      readonly bossIndex: number;
      readonly phaseIndex: number;
      readonly moveIndex: number;
      readonly attack: unknown;
      readonly nextAttackAtStep: number;
      readonly charging: boolean;
      readonly momentum: number;
      readonly perfects: number;
      readonly hits: number;
      readonly score: number;
      readonly breakUntilStep: number;
      readonly lastJudgement: string;
      readonly chartBosses: number;
      readonly pendingInputs: number;
    };
    readonly events: number;
    readonly eventTypes: string[];
    readonly lastEvent: { readonly type: string; readonly step: number } | null;
  };
}

interface DebugProbe {
  readonly step: number;
  readonly elapsedMs: number;
  readonly status: string;
  readonly momentum: number;
  readonly perfects: number;
  readonly hits: number;
  readonly score: number;
  readonly boss: { readonly name: string; readonly phase: number; readonly guard: string };
  readonly breakTicksLeft: number;
  readonly seed: number;
}

interface PlayedProbe {
  readonly step: number;
  readonly elapsedMs: number;
  readonly status: string;
  readonly momentum: number;
  readonly perfects: number;
  readonly hits: number;
  readonly score: number;
  readonly boss: { readonly name: string; readonly phase: number; readonly guard: string };
  readonly breakTicksLeft: number;
  readonly attack: unknown;
  readonly savedRawPresent: boolean;
}

interface Probe {
  readonly status: string | null;
  readonly momentumFilled: string | null;
  readonly momentumLabel: string | null;
  readonly perfects: string;
  readonly hits: string;
  readonly score: string;
  readonly statusText: string;
  readonly judgement: string;
  readonly resumePromptPresent: boolean;
  readonly resumePromptHidden: boolean | null;
  readonly promptTitle: string;
  readonly promptBody: string;
  readonly runResumePresent: boolean;
  readonly runDiscardPresent: boolean;
  readonly buttons: ButtonProbe[];
  readonly pairs: PairProbe[];
  readonly saved: SavedProbe | null;
  readonly savedRawPresent: boolean;
  readonly debug: DebugProbe | null;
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
  readonly playedBeforeReload: PlayedProbe;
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
const evidenceSharedSource = readFileSync(join(ROOT, EVIDENCE_SHARED_MODULE), 'utf8');
const probeSharedSource = readFileSync(join(ROOT, PROBE_SHARED_MODULE), 'utf8');
const beforeRows = report.captures.filter((row) => row.phase === 'before');
const afterRows = report.captures.filter((row) => row.phase === 'after');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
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

describe('evidence/plan-1570/t2-zhen-sha evidence guard', () => {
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
    }
  });

  it('pins the Before baseline and the After product tree with fixed provenance', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1570);
    expect(report.subtask).toBe('t2');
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
        'load the ordinary debug duel (#/games/zhen-sha?debug=1)',
        'perfect parries at ticks 180, 360 and 540, then advance to tick 561 (4 seconds, 势 3 / 3, guard broken)',
        'reload the page',
        'wait for the opening screen and capture it before choosing resume or discard',
      ],
      saveKey: RUN_KEY,
      viewports: ['1440x1000', '320x640'],
    });
  });

  it('records the asserted resume-prompt, 44px touch-target and overflow evidence', () => {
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
    }
    // The shared probe module declares the common assertions and the dynamic
    // button / pair loops; the script keeps only its Zhen Sha-specific checks.
    for (const name of CAPTURE_SPECIFIC_ASSERTIONS) {
      expect(captureSource, `capture script declares ${name}`).toContain(
        `'${name}'`,
      );
    }
    for (const name of SHARED_ASSERTIONS) {
      expect(probeSharedSource, `shared probe declares ${name}`).toContain(
        `'${name}'`,
      );
      expect(
        captureSource,
        `capture script does not redeclare shared assertion ${name}`,
      ).not.toContain(`'${name}'`);
    }
    for (const prefix of DYNAMIC_ASSERTION_PREFIXES) {
      expect(probeSharedSource, `shared probe declares ${prefix}*`).toContain(
        `\`${prefix}\${`,
      );
      expect(
        captureSource,
        `capture script does not redeclare shared ${prefix}* loop`,
      ).not.toContain(`\`${prefix}\${`);
    }
  });

  it('reuses the shared capture scaffold and probe instead of local copies', () => {
    expect(captureSource).toContain(`from '../../../${EVIDENCE_SHARED_MODULE}'`);
    expect(captureSource).toContain(`from '../../../${PROBE_SHARED_MODULE}'`);
    for (const name of [
      'prepareTree',
      'buildTree',
      'capturePhase',
      'writeReportAtomically',
    ]) {
      expect(evidenceSharedSource, `shared evidence exports ${name}`).toMatch(
        new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`),
      );
      expect(captureSource, `capture script uses shared ${name}`).toContain(name);
    }
    for (const name of [
      'probeResumeOpening',
      'assertCommonCapture',
      'assertNoResumePrompt',
      'assertResumePrompt',
      'buildCaptureEnvironment',
      'buildCaptureReport',
    ]) {
      expect(probeSharedSource, `shared probe exports ${name}`).toMatch(
        new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`),
      );
      expect(captureSource, `capture script uses shared ${name}`).toContain(name);
    }
    for (const helper of [
      'linkSharedDependencies',
      'prepareTree',
      'buildTree',
      'startPreview',
      'stopPreview',
      'screenshotSize',
      'probeOpening',
      'capturePhase',
      'assertCommonCapture',
      'assertNoResumePrompt',
      'assertResumePrompt',
      'buildCaptureEnvironment',
      'buildCaptureReport',
      'writeReportAtomically',
    ]) {
      expect(
        captureSource,
        `capture script does not define local ${helper}`,
      ).not.toMatch(new RegExp(`function\\s+${helper}\\b`));
    }
    for (const duplicate of [
      'node:child_process',
      'writeFileSync',
      'spawnSync',
      'computeProductTreeDigest',
      'waitForPreviewServer',
      'linkSharedDependencies',
      'screenshotSize',
      'startPreview',
      'stopPreview',
      'probeOpening',
    ]) {
      expect(
        captureSource,
        `capture script drops local ${duplicate} usage`,
      ).not.toMatch(new RegExp(`\\b${duplicate}\\b`));
    }
    expect(captureSource).toContain('prepareTree(beforeRoot,');
    expect(captureSource).toContain('prepareTree(afterRoot,');
    expect(captureSource).toContain('requiredFiles');
    expect(captureSource).toContain('contentGuards');
    expect(captureSource).toContain('capturePhase(browser, \'before\'');
    expect(captureSource).toContain('capturePhase(browser, \'after\'');
    expect(captureSource).toContain('playedBeforeReload');
    expect(captureSource).toContain('probeResumeOpening(page,');
    expect(captureSource).toContain('assertPhase');
  });

  it('sources the fixed capture environment from the shared plan-1570 contract', () => {
    expect(PLAN_1570_CAPTURE_SETTINGS).toEqual({
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezoneId: 'UTC',
    });
    expect(PLAN_1570_CAPTURE_ENVIRONMENT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(captureSource).toContain('scripts/lib/plan-1570-shared.mjs');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_SETTINGS');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_ENVIRONMENT');
    expect(captureSource).toContain('settings: PLAN_1570_CAPTURE_SETTINGS');
    expect(captureSource).toMatch(
      /reducedMotion:\s*PLAN_1570_CAPTURE_SETTINGS\.reducedMotion/,
    );
    for (const field of ['theme', 'reducedMotion', 'locale', 'timezone']) {
      expect(captureSource).toMatch(
        new RegExp(
          `(?:${field}:\\s*PLAN_1570_CAPTURE_ENVIRONMENT\\.${field})`,
        ),
      );
    }
    for (const localName of [
      'SCHEME',
      'LOCALE',
      'TIMEZONE',
      'REDUCED_MOTION',
      'CAPTURE_SETTINGS',
    ]) {
      expect(captureSource, `local ${localName} declaration`).not.toMatch(
        new RegExp(`\\b(?:const|let|var)\\s+${localName}\\b`),
      );
    }
    expect(captureSource).not.toMatch(/\bcolorScheme\s*:/);
    expect(captureSource).not.toMatch(/\btimezoneId\s*:/);
    expect(captureSource).not.toMatch(/['"](?:dark|reduce|zh-CN|UTC)['"]/);
  });

  it('records the Before baseline as a fresh duel with no resume entry or save', () => {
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
      expect(probe.status).toBe('playing');
      expect(probe.momentumFilled).toBe('0');
      expect(probe.momentumLabel).toBe('势 0 / 3');
      expect(probe.perfects).toBe('0');
      expect(probe.hits).toBe('0 / 3');
      expect(probe.score).toBe('0');
      expect(probe.statusText).toBe('进行中');
      expect(probe.resumePromptPresent).toBe(false);
      expect(probe.resumePromptHidden).toBeNull();
      expect(probe.promptTitle).toBe('');
      expect(probe.promptBody).toBe('');
      expect(probe.runResumePresent).toBe(false);
      expect(probe.runDiscardPresent).toBe(false);
      expect(probe.buttons).toEqual([]);
      expect(probe.pairs).toEqual([]);
      expect(probe.saved).toBeNull();
      expect(probe.savedRawPresent).toBe(false);
      expect(probe.debug).toEqual(EXPECTED_FRESH_DEBUG);
      expect(row.playedBeforeReload).toEqual({
        ...EXPECTED_PLAYED,
        savedRawPresent: false,
      });
    }
  });

  it('records the After prompt over a frozen fresh scene with the saved ordinary round', () => {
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
      expect(row.playedBeforeReload).toEqual({
        ...EXPECTED_PLAYED,
        savedRawPresent: true,
      });
      expect(probe.debug).toEqual(EXPECTED_FRESH_DEBUG);
      expect(probe.status).toBe('playing');
      expect(probe.momentumFilled).toBe('0');
      expect(probe.momentumLabel).toBe('势 0 / 3');
      expect(probe.perfects).toBe('0');
      expect(probe.hits).toBe('0 / 3');
      expect(probe.score).toBe('0');
      expect(probe.statusText).toBe('进行中');
      expect(probe.resumePromptPresent).toBe(true);
      expect(probe.resumePromptHidden).toBe(false);
      expect(probe.promptTitle).toBe('继续上一局？');
      expect(probe.promptBody).toBe('上一局已进行 4 秒，势 3 / 3。');
      expect(probe.runResumePresent).toBe(true);
      expect(probe.runDiscardPresent).toBe(true);
      expect(probe.savedRawPresent).toBe(true);
      expect(probe.saved).toEqual(EXPECTED_SAVED);
      expect(probe.buttons.map((button) => button.testid)).toEqual([
        'run-resume',
        'run-discard',
      ]);
      const labels: Record<string, string> = {
        'run-resume': '继续上一局',
        'run-discard': '重新开始',
      };
      for (const button of probe.buttons) {
        expect(button.text).toBe(labels[button.testid]);
        expect(button.hidden).toBe(false);
        expect(button.disabled).toBe(false);
        expect(button.display).toBe('flex');
        expect(button.visibility).toBe('visible');
        expect(button.minHeight).toBe('44px');
        expect(button.rect).not.toBeNull();
        if (button.rect === null) {
          continue;
        }
        expect(button.rect.height).toBeGreaterThanOrEqual(44);
        expect(button.rect.width).toBeGreaterThanOrEqual(44);
        expect(button.rect.x).toBeGreaterThanOrEqual(0);
        expect(button.rect.y).toBeGreaterThanOrEqual(0);
        expect(button.rect.right).toBeLessThanOrEqual(expectedViewport.width + 0.5);
        expect(button.rect.bottom).toBeLessThanOrEqual(expectedViewport.height + 0.5);
      }
      expect(probe.pairs).toEqual([
        { left: 'run-resume', right: 'run-discard', overlapArea: 0 },
      ]);
    }
    const mobile = rowFor('after', '320x640');
    expect(mobile.probe.document).toEqual({
      scrollWidth: 320,
      clientWidth: 320,
      scrollHeight: 1684,
      clientHeight: 640,
    });
    const mobileResume = mobile.probe.buttons.find(
      (button) => button.testid === 'run-resume',
    );
    const mobileDiscard = mobile.probe.buttons.find(
      (button) => button.testid === 'run-discard',
    );
    expect(mobileResume?.rect).toEqual({
      x: 49.45,
      y: 347.58,
      width: 107.53,
      height: 44,
      right: 156.98,
      bottom: 391.58,
    });
    expect(mobileDiscard?.rect).toEqual({
      x: 162.98,
      y: 347.58,
      width: 107.55,
      height: 44,
      right: 270.53,
      bottom: 391.58,
    });
  });

  it('documents the container recapture from both pinned archive trees', () => {
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(RESUME_FEATURE_COMMIT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain(RUN_KEY);
    expect(readme).toContain('evidence/plan-1570/t1-minesweeper');
    expect(readme).toContain('真实 Chromium');
    expect(readme).not.toContain('git rev-parse HEAD');
    const commandIndex = readme.indexOf(CAPTURE_COMMAND);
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
    for (const match of readme.matchAll(/\]\((\.\/[^)]+)\)/g)) {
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
    expect(captureSource).toContain('ZHEN_SHA_VIEW_FILE');
    expect(captureSource).toContain("!source.includes('run-resume')");
    expect(captureSource).toContain("source.includes('run-resume-prompt')");
    expect(captureSource).toContain("api.input('block')");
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
  });
});
