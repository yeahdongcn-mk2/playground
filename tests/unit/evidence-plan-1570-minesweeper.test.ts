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
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../scripts/lib/plan-1570-shared.mjs';

/**
 * Structural guard for the Minesweeper resume prompt Before / After evidence
 * (Issue #1570 t1) after its migration to the shared #1570 capture scaffold.
 *
 * The four PNGs are produced by `evidence/plan-1570/t1-minesweeper/capture.mjs`
 * inside the fixed Playwright container from two git-archive product trees:
 * Before is baseline 2cbf6dae (no resume entry) and After is main-reachable
 * baseline cb253008 plus the committed after-product.patch, which reconstructs
 * the historical product commit 7574ebdb (the resume prompt and run-save landed
 * in this task). The script now
 * builds, previews, probes, asserts and writes its report through
 * `scripts/lib/plan-1570-evidence.mjs` and `scripts/lib/plan-1570-probe.mjs`.
 * This suite never runs the capture; it re-reads the committed bytes and fails
 * when shared reuse, fixed constants, the target / port declaration, PNG
 * sha256 values, report provenance, schema or asserted evidence drifts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1570/t1-minesweeper';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const EVIDENCE_SHARED_MODULE = 'scripts/lib/plan-1570-evidence.mjs';
const PROBE_SHARED_MODULE = 'scripts/lib/plan-1570-probe.mjs';

const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const BEFORE_SHORT = '2cbf6dae';
const AFTER_COMMIT = 'cb25300881df7e468f3745a9c59cb4a58e0f2ed3';
const AFTER_SHORT = 'cb253008';
const HISTORICAL_AFTER_COMMIT = '7574ebdbb905ab6147eb35c4d2641fb50612bb0f';
const AFTER_PATCH = 'evidence/plan-1570/t1-minesweeper/after-product.patch';
const AFTER_PATCH_SHA256 =
  '9b3c3f4f065cad8e97d9d416a7821977635a0de69ab379c313e19c2b90665f64';
const EVIDENCE_COMMIT = '723e3c6cbded1390d6470d550cd834857941de40';
const SOURCE_AFTER_COMMIT = 'c8cb7e0f5f79a7a8a06cfdc79e9052a516b9f910';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480';
const AFTER_PRODUCT_TREE_SHA256 =
  'a42034573c17738e240c450b1261a6916ee751e89cb705e5bb55ba3ac16b1bf1';
const BEFORE_FILE_COUNT = 161;
const AFTER_FILE_COUNT = 163;
const BEFORE_ROOT = '.plan/plan-1570-t1-before';
const AFTER_ROOT = '.plan/plan-1570-t1-after';
const RUN_KEY = 'playground:v1:minesweeper.run';
const SCENARIO_URL =
  '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
  '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8';
const PREVIEW_PORT = 4683;
const REPORT_TITLE = '重落并修复扫雷续玩：快照往返、配置恢复与提示守卫';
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
    file: 'after-minesweeper-resume-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 370934,
    sha256: '578192a1001dc02e1e24c3095993ff850c843f8db76dbbd6295ab72dad354629',
  },
  {
    file: 'after-minesweeper-resume-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 132887,
    sha256: '34255accd63f90c388f3b0a2e70fde52a6a4845c7a0be6df18600fa034c6d296',
  },
  {
    file: 'before-minesweeper-resume-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 263212,
    sha256: '052c91c5a0533587b33e5d94c6e78cdb42226af17e5f911244c3273f73027196',
  },
  {
    file: 'before-minesweeper-resume-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 94761,
    sha256: '93ca4129dc4251e5d7ee9ec04a726d61ed2b2fae55362471148b242688bf23e0',
  },
];

const COMMON_ASSERTIONS = [
  'no-console-or-page-errors',
  'viewport-matches',
  'png-matches-viewport',
  'dark-reduced-motion',
  'locale-timezone',
  'no-horizontal-scroll',
] as const;

const READY_ASSERTIONS = [
  'ready-status',
  'ready-timer',
  'ready-status-label',
  'ready-board-summary',
] as const;

// Assertions kept in the Minesweeper script because they check its own probe.
const CAPTURE_SPECIFIC_ASSERTIONS = [
  ...READY_ASSERTIONS,
  'run-save-written',
] as const;

const BEFORE_ASSERTIONS = [
  ...COMMON_ASSERTIONS,
  ...READY_ASSERTIONS,
  'no-resume-prompt',
  'no-resume-entry',
  'no-run-save',
];

const PROMPT_ASSERTIONS = [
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
] as const;

const AFTER_ASSERTIONS = [
  ...COMMON_ASSERTIONS,
  ...READY_ASSERTIONS,
  ...PROMPT_ASSERTIONS,
  'run-save-written',
];

// Literal assertions declared by the shared probe module; the expanded
// button / overlap names are produced by its dynamic loops below.
const SHARED_ASSERTION_NAMES = [
  ...COMMON_ASSERTIONS,
  'no-resume-prompt',
  'no-resume-entry',
  'no-run-save',
  'resume-prompt-visible',
  'resume-prompt-title',
  'resume-prompt-body',
  'resume-and-discard-present',
  'resume-label',
  'discard-label',
];

const DYNAMIC_ASSERTION_PREFIXES = [
  'touch-',
  'visible-',
  'in-viewport-',
  'no-overlap-',
];

const EXPECTED_FILES = [
  'README.md',
  'after-product.patch',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const EXPECTED_PROBE_KEYS = [
  'status',
  'timer',
  'statusText',
  'boardSummary',
  'resumePromptPresent',
  'resumePromptHidden',
  'promptTitle',
  'promptBody',
  'runResumePresent',
  'runDiscardPresent',
  'buttons',
  'pairs',
  'saved',
  'savedRawPresent',
  'viewport',
  'document',
  'environment',
];

const EXPECTED_VIEWPORT = {
  '1440x1000': { width: 1440, height: 1000 },
  '320x640': { width: 320, height: 640 },
} as const;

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

interface SavedStateProbe {
  readonly seed: number | null;
  readonly status: string | null;
  readonly elapsedMs: number | null;
  readonly config: {
    readonly rows: number;
    readonly cols: number;
    readonly mines: number;
    readonly firstClickSafe: boolean;
  } | null;
  readonly revealedCells: number | null;
  readonly flaggedCells: number | null;
  readonly safeClickRevealed: boolean | null;
}

interface SavedProbe {
  readonly version: number;
  readonly gameId: string;
  readonly mode: string | null;
  readonly daily: string | null;
  readonly savedAt: number | null;
  readonly state: SavedStateProbe;
}

interface Probe {
  readonly status: string | null;
  readonly timer: string;
  readonly statusText: string;
  readonly boardSummary: string;
  readonly resumePromptPresent: boolean;
  readonly resumePromptHidden: boolean | null;
  readonly promptTitle: string;
  readonly promptBody: string;
  readonly runResumePresent: boolean;
  readonly runDiscardPresent: boolean;
  readonly buttons: ButtonProbe[];
  readonly pairs: PairProbe[];
  readonly saved: SavedProbe | { readonly corrupt: true } | null;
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
  readonly afterPatch: string;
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

function importNamesFrom(source: string, modulePath: string): string[] {
  const escaped = modulePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `import\\s*\\{([^}]*)\\}\\s*from\\s*'${escaped}';`,
  ).exec(source);
  if (match === null) {
    return [];
  }
  return (match[1] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

describe('evidence/plan-1570/t1-minesweeper evidence guard', () => {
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

  it('reuses the shared evidence and probe scaffolds instead of local copies', () => {
    const evidenceImports = importNamesFrom(
      captureSource,
      `../../../${EVIDENCE_SHARED_MODULE}`,
    );
    const probeImports = importNamesFrom(
      captureSource,
      `../../../${PROBE_SHARED_MODULE}`,
    );

    for (const name of ['prepareTree', 'buildTree', 'capturePhase', 'writeReportAtomically']) {
      expect(
        evidenceSharedSource,
        `shared evidence exports ${name}`,
      ).toMatch(new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`));
      expect(evidenceImports, `shared evidence import ${name}`).toContain(name);
    }
    for (const name of [
      'probeResumeOpening',
      'assertCommonCapture',
      'assertNoResumePrompt',
      'assertResumePrompt',
      'buildCaptureEnvironment',
      'buildCaptureReport',
    ]) {
      expect(
        probeSharedSource,
        `shared probe exports ${name}`,
      ).toMatch(new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`));
      expect(probeImports, `shared probe import ${name}`).toContain(name);
    }

    // None of the shared build / preview / probe / assertion / report helpers
    // may be re-declared locally in the Minesweeper capture script.
    for (const name of [
      'linkSharedDependencies',
      'prepareTree',
      'buildTree',
      'startPreview',
      'stopPreview',
      'screenshotSize',
      'capturePhase',
      'displayRoot',
      'check',
      'createAssertionRecorder',
      'attachPageErrorCollectors',
      'probeReady',
      'probeOpening',
      'probeResumeOpening',
      'assertCommonCapture',
      'assertNoResumePrompt',
      'assertResumePrompt',
      'buildCaptureEnvironment',
      'buildCaptureReport',
      'writeReportAtomically',
    ]) {
      expect(
        captureSource,
        `${name} must come from the shared module, not a local definition`,
      ).not.toMatch(
        new RegExp(
          `(?:^|\\n)\\s*(?:async\\s+)?function\\s+${name}\\b|(?:^|\\n)\\s*const\\s+${name}\\s*=`,
        ),
      );
    }

    expect(captureSource).not.toContain("from 'node:child_process'");
    expect(captureSource).not.toContain("from 'node:fs'");
    expect(captureSource).not.toContain("from 'node:crypto'");
    expect(captureSource).not.toContain('writeFileSync');
    expect(captureSource).not.toContain('spawnSync');
    expect(captureSource).not.toContain('createHash');
    expect(captureSource).not.toContain('preview-server.mjs');
    expect(captureSource).not.toContain('product-tree-provenance.mjs');
    expect(captureSource).not.toContain('captureScreenshot');
    expect(captureSource).not.toContain('createDesktopContext');

    // Shared assertion names and the dynamic button / overlap loops live in
    // the shared probe module, not in the capture script.
    for (const name of SHARED_ASSERTION_NAMES) {
      expect(probeSharedSource, `shared probe declares ${name}`).toContain(
        `'${name}'`,
      );
      expect(captureSource, `shared assertion ${name} stays out of capture.mjs`).not.toContain(
        `'${name}'`,
      );
    }
    for (const prefix of DYNAMIC_ASSERTION_PREFIXES) {
      expect(probeSharedSource, `shared probe declares ${prefix}*`).toContain(
        `\`${prefix}\${`,
      );
      expect(captureSource, `shared ${prefix}* loop stays out of capture.mjs`).not.toContain(
        `\`${prefix}\${`,
      );
    }

    expect(captureSource).toContain('requiredFiles:');
    expect(captureSource).toContain('contentGuards:');
    expect(captureSource).toMatch(
      /prepareTree\(\s*beforeRoot,\s*'before',\s*TREE_OPTIONS\s*\)/,
    );
    expect(captureSource).toMatch(
      /prepareTree\(\s*afterRoot,\s*'after',\s*TREE_OPTIONS\s*\)/,
    );
    expect(captureSource).toMatch(/buildTree\(\s*beforeRoot\s*,/);
    expect(captureSource).toMatch(/buildTree\(\s*afterRoot\s*,/);
    expect(captureSource).toMatch(/capturePhase\(\s*browser,\s*'before',/);
    expect(captureSource).toMatch(/capturePhase\(\s*browser,\s*'after',/);
    expect(captureSource).toContain('probeResumeOpening(page,');
    expect(captureSource).toContain('assertCommonCapture(assert,');
    expect(captureSource).toContain('assertNoResumePrompt(assert, probe)');
    expect(captureSource).toContain('assertResumePrompt(assert, probe,');
    expect(captureSource).toContain('buildCaptureEnvironment(');
    expect(captureSource).toContain('buildCaptureReport(');
    expect(captureSource).toContain('writeReportAtomically(');
    expect(captureSource).toContain('REPORT_NAME');
    expect(captureSource).toMatch(/\bscenario\s*,/);
    expect(captureSource).toMatch(/\bassertPhase\s*,/);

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
        new RegExp(`(?:${field}:\\s*PLAN_1570_CAPTURE_ENVIRONMENT\\.${field})`),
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

  it('keeps the Minesweeper constants, tree guards and scenario pinned', () => {
    expect(captureSource).toContain(`const SCRIPT_NAME = '${SCRIPT_NAME}';`);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_PATCH = '${AFTER_PATCH}';`);
    expect(captureSource).toContain('patches: Object.freeze({ after: AFTER_PATCH })');
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(captureSource).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(captureSource).toContain(`const BEFORE_ROOT = '${BEFORE_ROOT}';`);
    expect(captureSource).toContain(`const AFTER_ROOT = '${AFTER_ROOT}';`);
    expect(captureSource).toContain(`const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`);
    expect(captureSource).toContain(`const RUN_KEY = '${RUN_KEY}';`);
    expect(captureSource).toMatch(/\bSCENARIO_HASH\s*=/);
    expect(captureSource).toContain(
      "'#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1'",
    );
    expect(captureSource).toContain(
      "'&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8'",
    );
    expect(captureSource).toMatch(
      /\bSAFE_CLICK\s*=\s*Object\.freeze\(\{\s*row:\s*7,\s*col:\s*4\s*\}\)/,
    );
    expect(captureSource).toMatch(/\bTITLE_SELECTOR\s*=/);
    expect(captureSource).toContain("'#minesweeper-resume-title'");
    expect(captureSource).toMatch(/\bBODY_SELECTOR\s*=/);
    expect(captureSource).toContain("'.minesweeper-overlay-body'");
    expect(captureSource).toContain("'src/games/minesweeper/view.ts'");
    expect(captureSource).toContain("!source.includes('run-resume')");
    expect(captureSource).toContain(
      "source.includes('run-resume') && source.includes('run-discard')",
    );
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).not.toContain('git rev-parse');
  });

  it('declares one desktop container target and the fixed preview port', () => {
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
    expect(captureSource).not.toContain('CAPTURE_TARGET_IDS.MOBILE');
    expect(captureSource).not.toContain('CAPTURE_TARGET_IDS.WEBKIT');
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

  it('preserves the report schema, provenance, environment and scenario', () => {
    expect(Object.keys(report).sort()).toEqual(
      [
        'script',
        'issue',
        'subtask',
        'title',
        'captureCommand',
        'baselineCommit',
        'baselineShort',
        'afterCommit',
        'afterShort',
        'afterPatch',
        'provenance',
        'environment',
        'scenario',
        'captures',
        'assertions',
      ].sort(),
    );
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1570);
    expect(report.subtask).toBe('t1');
    expect(report.title).toBe(REPORT_TITLE);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.afterPatch).toBe(AFTER_PATCH);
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
        'click the safe cell (7, 4) and wait 1.2s for the clock to run',
        'reload the page',
        'wait for the opening screen and capture it before resuming',
      ],
      saveKey: RUN_KEY,
      viewports: ['1440x1000', '320x640'],
    });
  });

  it('records the shared plus Minesweeper assertion names and ordering', () => {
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
    for (const name of CAPTURE_SPECIFIC_ASSERTIONS) {
      expect(captureSource, `capture script declares ${name}`).toContain(
        `'${name}'`,
      );
    }
  });

  it('pins the key Minesweeper assertion conditions, steps and saved-state projection', () => {
    for (const condition of [
      "probe.status === 'ready'",
      "probe.timer === '0:00'",
      "probe.statusText === '待开始'",
      "probe.boardSummary === '9 × 9 · 10 雷'",
      "title: '继续上一局？'",
      'body: /^上一局 9 × 9 · 10 雷，已用时 0:\\d{2}。$/',
      "saved.state?.status === 'playing'",
      "saved.state?.config?.rows === 9",
      "saved.state?.config?.cols === 9",
      "saved.state?.config?.mines === 10",
      "typeof saved.state?.elapsedMs === 'number'",
      'saved.state.elapsedMs >= 1_000',
      'saved.state?.safeClickRevealed === true',
      'saved.state?.revealedCells > 0',
    ]) {
      expect(captureSource, `capture script pins condition: ${condition}`).toContain(
        condition,
      );
    }
    for (const pattern of [
      /SAFE_CELL_INDEX\s*=\s*7\s*\*\s*9\s*\+\s*4\b/,
      /engine\s*=\s*state\?\.engine/,
      /cell\?\.revealed\s*===\s*true/,
      /cell\?\.flagged\s*===\s*true/,
      /boardCells\[SAFE_CELL_INDEX\]\?\.revealed/,
    ]) {
      expect(
        captureSource,
        `capture script pins saved-state projection: ${pattern}`,
      ).toMatch(pattern);
    }
    for (const step of [
      /firstCell\.click\(\)/,
      /page\.waitForTimeout\(\s*1_200\s*\)/,
      /page\.reload\(\s*\{\s*waitUntil:\s*'networkidle'\s*\}/,
      /settleCapturePaint\(page\)/,
    ]) {
      expect(captureSource, `capture script pins step: ${step}`).toMatch(step);
    }
  });

  it('records the Minesweeper probe shape and ready-board fields', () => {
    expect(beforeRows).toHaveLength(2);
    expect(afterRows).toHaveLength(2);
    for (const row of report.captures) {
      const probe = row.probe;
      expect(
        Object.keys(probe).sort(),
        `${row.phase} ${row.viewport} probe keys`,
      ).toEqual([...EXPECTED_PROBE_KEYS].sort());
      expect(probe.status).toBe('ready');
      expect(probe.timer).toBe('0:00');
      expect(probe.statusText).toBe('待开始');
      expect(probe.boardSummary).toBe('9 × 9 · 10 雷');
      expect(probe.viewport).toEqual(EXPECTED_VIEWPORT[row.viewport]);
      expect(probe.environment).toEqual({
        prefersDark: true,
        prefersReducedMotion: true,
        locale: 'zh-CN',
        timezone: 'UTC',
      });
      expect(probe.document.scrollWidth).toBeLessThanOrEqual(
        probe.document.clientWidth + 1,
      );
      expect(Object.keys(probe.document).sort()).toEqual([
        'clientHeight',
        'clientWidth',
        'scrollHeight',
        'scrollWidth',
      ]);
    }
  });

  it('records the Before baseline as a fresh board with no resume entry or save', () => {
    for (const row of beforeRows) {
      const probe = row.probe;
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
    }
  });

  it('records the After prompt over the ready board with the saved ordinary round', () => {
    for (const row of afterRows) {
      const probe = row.probe;
      expect(probe.resumePromptPresent).toBe(true);
      expect(probe.resumePromptHidden).toBe(false);
      expect(probe.promptTitle).toBe('继续上一局？');
      expect(probe.promptBody).toMatch(/^上一局 9 × 9 · 10 雷，已用时 0:\d{2}。$/);
      expect(probe.runResumePresent).toBe(true);
      expect(probe.runDiscardPresent).toBe(true);
      expect(probe.savedRawPresent).toBe(true);
      expect(probe.buttons.map((button) => button.testid)).toEqual([
        'run-resume',
        'run-discard',
      ]);
      const labels: Record<string, string> = {
        'run-resume': '继续上一局',
        'run-discard': '重新开始',
      };
      const viewport = EXPECTED_VIEWPORT[row.viewport];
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
        expect(button.rect.x).toBeGreaterThanOrEqual(-0.5);
        expect(button.rect.y).toBeGreaterThanOrEqual(-0.5);
        expect(button.rect.right).toBeLessThanOrEqual(viewport.width + 0.5);
        expect(button.rect.bottom).toBeLessThanOrEqual(viewport.height + 0.5);
      }
      expect(probe.pairs).toEqual([
        { left: 'run-resume', right: 'run-discard', overlapArea: 0 },
      ]);
      const saved = probe.saved;
      expect(saved).not.toBeNull();
      expect(saved).not.toEqual({ corrupt: true });
      if (saved === null || 'corrupt' in saved) {
        continue;
      }
      expect(saved.version).toBe(1);
      expect(saved.gameId).toBe('minesweeper');
      expect(saved.mode).toBe('normal');
      expect(saved.daily).toBeNull();
      expect(typeof saved.savedAt).toBe('number');
      expect(saved.state).toEqual({
        seed: 1,
        status: 'playing',
        elapsedMs: expect.any(Number),
        config: { rows: 9, cols: 9, mines: 10, firstClickSafe: true },
        revealedCells: expect.any(Number),
        flaggedCells: 0,
        safeClickRevealed: true,
      });
      expect(saved.state.elapsedMs).toBeGreaterThanOrEqual(1_000);
      expect(saved.state.revealedCells).toBeGreaterThan(0);
    }
    const mobile = rowFor('after', '320x640');
    expect(mobile.probe.document).toEqual({
      scrollWidth: 320,
      clientWidth: 320,
      scrollHeight: 1953,
      clientHeight: 640,
    });
  });

  it('pins the After patch to the main-reachable baseline and origin/main history', () => {
    expect(
      createHash('sha256').update(readFileSync(join(EVIDENCE_DIR, 'after-product.patch'))).digest('hex'),
      'after-product.patch sha256',
    ).toBe(AFTER_PATCH_SHA256);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain(EVIDENCE_COMMIT);
    expect(readme).toContain(SOURCE_AFTER_COMMIT);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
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
    const linkRefs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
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

  it.skipIf(
    process.platform === 'win32' ||
      checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status !== 'reachable' ||
      spawnSync('git', ['cat-file', '-e', `${AFTER_COMMIT}^{commit}`], {
        cwd: ROOT,
        stdio: 'ignore',
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      }).status !== 0,
  )('applies the README patch to the baseline and reproduces the pinned After tree', () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1570-t1-'));
    try {
      const extracted = spawnSync(
        'sh',
        [
          '-c',
          `git archive ${AFTER_COMMIT} | tar -x -C ${JSON.stringify(temp)}`,
        ],
        { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
      );
      expect(extracted.status, extracted.stderr).toBe(0);
      const applied = spawnSync(
        'git',
        ['apply', '--unidiff-zero', join(EVIDENCE_DIR, 'after-product.patch')],
        { cwd: temp, encoding: 'utf8', timeout: 120_000 },
      );
      expect(applied.status, applied.stderr).toBe(0);
      const digest = computeProductTreeDigest(temp);
      expect(digest.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
      expect(Object.keys(digest.files)).toHaveLength(AFTER_FILE_COUNT);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('documents the container recapture from both pinned archive trees', () => {
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(
      `git apply --unidiff-zero --directory=${AFTER_ROOT} ${AFTER_PATCH}`,
    );
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain(RUN_KEY);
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
});
