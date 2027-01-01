import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for `evidence/plan-2398-t2/`, the Before / After
 * evidence for Issue #2398 task t2 (PR #2414 about / settings large / xlarge
 * body text adaptation).
 *
 * Before is the main baseline `ecf083e1` (settings.textScale mirrors onto the
 * root but the about and settings pages have no adaptation rules). After is
 * PR #2414 synced branch merge commit `a5746d64`, whose product tree merges
 * current main `ecf083e1` with the PR product commit `c20b5e74`; relative to
 * Before its product tree adds only the scoped `#2398` rules in
 * `src/app/about-page.css` and `src/app/settings-page.css`. Both fixed
 * product trees were built and captured in the fixed Playwright container at
 * `1440x1000` and `320x640`
 * under large and xlarge body text with the same seeded local settings
 * (text scale, reduced motion, sound off, volume 65). Seven scenes cover the
 * adapted blocks: about-features, about-steps, about-next, settings-sound,
 * settings-volume, settings-motion and settings-reset (reset confirmation
 * opened before capture). This suite never launches a browser, builds a tree
 * or writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2398-t2';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-2398-t2/capture.mjs';
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const BEFORE_COMMIT = 'ecf083e16261bc93b09ae154633c3c3316e5386e';
const BEFORE_SHORT = 'ecf083e1';
// After is the synced branch commit whose product tree is captured; it merges
// the PR product commit c20b5e74 onto current main ecf083e1. The report field
// keeps the afterProductCommit name used by the plan-2416 evidence schema.
const AFTER_PRODUCT_COMMIT = 'a5746d6468a07558267b5e2e115e682f20e7ca37';
const AFTER_PRODUCT_SHORT = 'a5746d64';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1286a6411e80695456741ad0a14276126d010d52ca269b7dc4ee0f71a371b849';
const AFTER_PRODUCT_TREE_SHA256 =
  '473aa5f367a9670935201bdaa701c8ead12018503d6d74e0ff289a1580c45dac';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;
const ADAPTATION_MARKER = 'Large text scale (Issue #2398)';
const ABOUT_ADAPTATION_MARKER =
  'html[data-text-scale="large"] .about-page .feature-grid';
const SETTINGS_ADAPTATION_MARKER =
  'html[data-text-scale="large"] .settings-volume__row';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const SEEDED_VOLUME = '65';

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface Rect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface SelectedElement {
  readonly label: string;
  readonly text: string;
  readonly display: string;
  readonly rect: Rect | null;
  readonly clipped: boolean;
  readonly scroll: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollHeight: number;
    readonly clientHeight: number;
  };
  readonly withinContainer: boolean;
  readonly withinViewportHorizontally: boolean;
}

interface InteractiveTarget {
  readonly tagName: string;
  readonly testId: string | null;
  readonly className: string;
  readonly text: string;
  readonly rect: Rect | null;
  readonly meets44: boolean;
}

interface AboutState {
  readonly heading: string | null;
  readonly featureCount: number;
  readonly featureTitles: readonly string[];
  readonly stepCount: number;
  readonly stepTitles: readonly string[];
  readonly nextCardCount: number;
  readonly nextCardTitle: string | null;
  readonly noteLinkText: string;
  readonly homeText: string;
}

interface SettingsState {
  readonly heading: string | null;
  readonly switchLabel: string;
  readonly soundChecked: boolean | null;
  readonly volumeLabel: string | null;
  readonly volumeValue: string;
  readonly volumeUnit: string;
  readonly motionLabels: readonly string[];
  readonly motionSystemChecked: boolean | null;
  readonly motionReduceChecked: boolean | null;
  readonly resetOpen: boolean;
  readonly resetButtonExpanded: string | null;
  readonly resetConfirmText: string;
  readonly resetConfirmButtons: readonly string[];
}

interface AboutSignature {
  readonly pageFontSize: string | null;
  readonly pageWidth: number | null;
  readonly featureGridColumns: string | null;
  readonly featureGridTracks: number | null;
  readonly nextGameGridColumns: string | null;
  readonly nextGameGridTracks: number | null;
  readonly nextCardWidth: number | null;
  readonly noteLinkDisplay: string | null;
  readonly noteLinkMinHeight: string | null;
  readonly noteLinkHeight: number | null;
  readonly stepStrongMinWidth: string | null;
  readonly stepSpanMinWidth: string | null;
  readonly homeMinHeight: string | null;
  readonly homeMinWidth: string | null;
}

interface SettingsSignature {
  readonly pageFontSize: string | null;
  readonly switchLabelFontSize: string | null;
  readonly switchLabelMinWidth: string | null;
  readonly switchLabelOverflowWrap: string | null;
  readonly choiceTextFontSize: string | null;
  readonly choiceTextMinWidth: string | null;
  readonly volumeRowFlexWrap: string | null;
  readonly volumeInputFlexBasis: string | null;
  readonly volumeInputMinHeight: string | null;
  readonly volumeValueFlex: string | null;
  readonly volumeUnitFlex: string | null;
  readonly resetButtonMinWidth: string | null;
  readonly resetButtonMinHeight: string | null;
  readonly resetConfirmDisplay: string | null;
  readonly resetConfirmMaxWidth: string | null;
  readonly resetYesWhiteSpace: string | null;
  readonly resetYesMinWidth: string | null;
  readonly resetYesMinHeight: string | null;
  readonly resetCancelMinWidth: string | null;
  readonly resetCancelMinHeight: string | null;
  readonly resetButtonExpanded: string | null;
  readonly homeMinWidth: string | null;
  readonly homeMinHeight: string | null;
}

interface Signature {
  readonly rootTextScale: string | null;
  readonly rootFontSize: string;
  readonly about?: AboutSignature;
  readonly settings?: SettingsSignature;
}

interface ScrollState {
  readonly targetSelector: string | null;
  readonly y: number;
  readonly targetTop: number | null;
  readonly headerHeight: number;
}

interface ShellOverflowElement {
  readonly label: string;
  readonly rect: Rect | null;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: SceneName;
  readonly textScale: 'large' | 'xlarge';
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly marker: string | null;
  readonly rootTextScale: string | null;
  readonly rootFontSize: string;
  readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
  readonly pageOverflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  } | null;
  readonly shellOverflow: readonly ShellOverflowElement[];
  readonly scroll: ScrollState;
  readonly signature: Signature;
  readonly storage: {
    readonly textScale: string | null;
    readonly motion: string | null;
    readonly sound: string | null;
    readonly volume: string | null;
  };
  readonly about: AboutState | null;
  readonly settings: SettingsState | null;
  readonly interactiveTargets: readonly InteractiveTarget[];
  readonly selectedElements: readonly SelectedElement[];
  readonly assertions: readonly Assertion[];
  readonly afterChecks: readonly Assertion[];
}

interface PixelDifference {
  readonly threshold: number;
  readonly totalPixels: number;
  readonly changedPixels: number;
  readonly pixelsOverThreshold: number;
  readonly maxChannelDelta: number;
}

interface Comparison {
  readonly scenario: SceneName;
  readonly sceneKind: 'about' | 'settings';
  readonly textScale: 'large' | 'xlarge';
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesIdentical: boolean;
  readonly signatureDiffers: boolean;
  readonly pixelDifference: PixelDifference;
  readonly visibleVisualDifference: boolean;
  readonly documentOverflowIdentical: boolean;
}

interface Report {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterProductCommit: string;
  readonly afterProductShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly short: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly short: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly adaptationMarker: {
      readonly marker: string;
      readonly aboutSelector: string;
      readonly settingsSelector: string;
      readonly before: { readonly about: boolean; readonly settings: boolean };
      readonly after: { readonly about: boolean; readonly settings: boolean };
    };
  };
  readonly fixedNow: { readonly ms: number; readonly iso: string };
  readonly scenario: string;
  readonly seed: {
    readonly settings: {
      readonly textScale: readonly string[];
      readonly motion: string;
      readonly sound: string;
      readonly volume: string;
    };
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: number;
    readonly platform: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly node: string;
    readonly playwright: string;
    readonly browser: string;
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenes: readonly {
    readonly id: SceneName;
    readonly kind: 'about' | 'settings';
    readonly route: string;
    readonly scrollTo: string | null;
    readonly action: string | null;
  }[];
  readonly textScales: readonly { readonly id: string; readonly rootPx: number }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly Shot[];
  readonly comparisons: readonly Comparison[];
  readonly assertions: readonly Assertion[];
}

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
const captureScript = readFileSync(SCRIPT_PATH, 'utf8');
const docsPins = extractEvidenceReproPins(readme);

const PHASES = ['before', 'after'] as const;
const SCENES = [
  {
    id: 'about-features',
    kind: 'about',
    route: '#/about',
    scrollTo: '#about-features',
    action: null,
  },
  {
    id: 'about-steps',
    kind: 'about',
    route: '#/about',
    scrollTo: '#about-start',
    action: null,
  },
  {
    id: 'about-next',
    kind: 'about',
    route: '#/about',
    scrollTo: '#about-next',
    action: null,
  },
  {
    id: 'settings-sound',
    kind: 'settings',
    route: '#/settings',
    scrollTo: '.settings-card[aria-labelledby="settings-sound-title"]',
    action: null,
  },
  {
    id: 'settings-volume',
    kind: 'settings',
    route: '#/settings',
    scrollTo: '.settings-card[aria-labelledby="settings-volume-title"]',
    action: null,
  },
  {
    id: 'settings-motion',
    kind: 'settings',
    route: '#/settings',
    scrollTo: '.settings-motion',
    action: null,
  },
  {
    id: 'settings-reset',
    kind: 'settings',
    route: '#/settings',
    scrollTo: '[data-testid="settings-reset-confirm"]',
    action: 'open-reset-confirm',
  },
] as const;
type SceneName = (typeof SCENES)[number]['id'];
const SCENE_MAP = new Map(SCENES.map((scene) => [scene.id, scene]));
const TEXT_SCALES = [
  { id: 'large', rootPx: 20 },
  { id: 'xlarge', rootPx: 24 },
] as const;
const VIEWPORTS = [
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
] as const;
const EXPECTED_FILES: string[] = [];
for (const phase of PHASES) {
  for (const textScale of TEXT_SCALES) {
    for (const viewport of VIEWPORTS) {
      for (const scene of SCENES) {
        EXPECTED_FILES.push(
          `${phase}-${scene.id}-${textScale.id}-${viewport.id}.png`,
        );
      }
    }
  }
}
const COMMON_ASSERTION_NAMES = [
  'captured PNG, window and requested viewport have the same dimensions',
  'scene is captured at the requested scrolled content',
  'root mirrors the selected text scale with the expected font size',
  'about page renders the six framework features, three steps and next-game card',
  'page emitted no pageerror',
  'page emitted no console.error',
  'page itself issued no fetch, XHR or WebSocket',
  'seeded settings survive the capture',
];
const SETTINGS_COMMON_ASSERTION_NAMES = [
  ...COMMON_ASSERTION_NAMES.slice(0, 3),
  'settings page renders the seeded settings and the requested reset-confirmation state',
  ...COMMON_ASSERTION_NAMES.slice(4),
];
const ABOUT_AFTER_CHECK_NAMES = [
  'page section has no horizontal overflow',
  'selected text stays inside its card and horizontal viewport bounds without clipping',
  'every visible interactive target in the page area stays at least 44x44 CSS px',
  'about page inherits the scaled root font and reflows its feature cards',
  'about quick-start steps keep shrinkable copy and the guide link keeps a 44px target',
  'about next-game card reflows to the 26rem column without exceeding the page',
];
const SETTINGS_AFTER_CHECK_NAMES = [
  'page section has no horizontal overflow',
  'selected text stays inside its card and horizontal viewport bounds without clipping',
  'every visible interactive target in the page area stays at least 44x44 CSS px',
  'settings labels inherit the scaled root font with shrinkable copy',
  'settings volume row allows wrapping and keeps a 44px input with an intact readout',
  'settings reset confirmation stays inside its card and keeps 44px wrapping buttons',
  'settings home link keeps a 44px minimum on both axes',
];
const COMPARISON_KEYWORDS: Readonly<Record<SceneName, string>> = {
  'about-features': '特性卡',
  'about-steps': '步骤',
  'about-next': '下一款',
  'settings-sound': '标签',
  'settings-volume': '音量',
  'settings-motion': '标签',
  'settings-reset': '重置确认',
};

function pngHeader(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gitAt(
  root: string,
  args: readonly string[],
): { readonly status: number | null; readonly stdout: string } {
  const result = spawnSync('git', [...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    timeout: 5_000,
  });
  return { status: result.status, stdout: result.stdout ?? '' };
}

type CommitPresence = 'present' | 'missing' | 'git-error';

function commitPresence(root: string, commit: string): CommitPresence {
  const result = gitAt(root, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${commit}^{commit}`,
  ]);
  if (result.status === 0) {
    return 'present';
  }
  if (result.status === 1) {
    return 'missing';
  }
  return 'git-error';
}

function isAncestor(ancestor: string, descendant: string): boolean {
  return (
    gitAt(ROOT, ['merge-base', '--is-ancestor', ancestor, descendant]).status ===
    0
  );
}

type CommitReachability =
  | 'object-missing'
  | 'not-referenced-by-origin'
  | 'reachable'
  | 'unreachable'
  | 'unknown-shallow'
  | 'unknown-missing-origin-main'
  | 'git-error';

/**
 * Classify whether a fixed commit can be proven reachable from this clone.
 *
 * A commit object that only survives in a stale local object store or a
 * deleted PR branch (no `refs/remotes/origin/*` ref contains it) carries no
 * reachability proof, so the guard skips the ancestry assertion. Once a
 * remote-tracking origin ref contains the commit, it must be an ancestor of
 * `HEAD` or `origin/main`; a still-referenced commit that is not reachable must
 * keep failing the guard (#2425). A shallow clone or a missing `origin/main`
 * cannot prove the negative answer, so those cases are reported separately and
 * skipped instead of failing.
 */
function commitReachability(
  root: string,
  commit: string,
): CommitReachability {
  const presence = commitPresence(root, commit);
  if (presence === 'git-error') {
    return 'git-error';
  }
  if (presence === 'missing') {
    return 'object-missing';
  }
  const remoteRefs = gitAt(root, [
    'for-each-ref',
    '--contains',
    commit,
    '--format=%(refname)',
    'refs/remotes/origin/',
  ]);
  if (remoteRefs.status !== 0) {
    return 'git-error';
  }
  if (remoteRefs.stdout.trim() === '') {
    return 'not-referenced-by-origin';
  }
  const head = gitAt(root, ['merge-base', '--is-ancestor', commit, 'HEAD']);
  if (head.status === 0) {
    return 'reachable';
  }
  if (head.status !== 1) {
    return 'git-error';
  }
  const originMain = gitAt(root, [
    'rev-parse',
    '--verify',
    '--quiet',
    'origin/main',
  ]);
  if (originMain.status === 1) {
    return 'unknown-missing-origin-main';
  }
  if (originMain.status !== 0) {
    return 'git-error';
  }
  const main = gitAt(root, [
    'merge-base',
    '--is-ancestor',
    commit,
    'origin/main',
  ]);
  if (main.status === 0) {
    return 'reachable';
  }
  if (main.status !== 1) {
    return 'git-error';
  }
  const shallow = gitAt(root, ['rev-parse', '--is-shallow-repository']);
  if (shallow.status !== 0) {
    return 'git-error';
  }
  return shallow.stdout.trim() === 'true' ? 'unknown-shallow' : 'unreachable';
}

/**
 * Assert an ancestry edge only where the clone has enough history to prove it.
 * A shallow repository cannot prove a missing edge, matching the shared
 * evidence pin contract in `scripts/lib/evidence-provenance-pin.mjs`.
 */
function expectAncestorOrShallow(
  ancestor: string,
  descendant: string,
  label: string,
): void {
  if (isAncestor(ancestor, descendant)) {
    return;
  }
  const shallow = gitAt(ROOT, ['rev-parse', '--is-shallow-repository']);
  expect(
    shallow.status === 0 && shallow.stdout.trim() === 'true',
    `${label}: ${ancestor} must be an ancestor of ${descendant}`,
  ).toBe(true);
}

/**
 * Run git inside a temporary fixture with host git config and every inherited
 * GIT_* environment variable removed so the fixture cannot depend on or leak
 * into the caller's repository state.
 */
function runTempGit(cwd: string, args: readonly string[]): string {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value !== undefined &&
      !key.startsWith('GIT_') &&
      key !== 'XDG_CONFIG_HOME'
    ) {
      env[key] = value;
    }
  }
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Plan Test',
      GIT_AUTHOR_EMAIL: 'plan-test@example.com',
      GIT_COMMITTER_NAME: 'Plan Test',
      GIT_COMMITTER_EMAIL: 'plan-test@example.com',
      GIT_TERMINAL_PROMPT: '0',
    },
    timeout: 15_000,
  });
  expect(
    result.status,
    `git ${args.join(' ')} failed: ${result.stderr ?? ''}`,
  ).toBe(0);
  return (result.stdout ?? '').trim();
}

function findShot(
  phase: 'before' | 'after',
  scene: SceneName,
  textScale: 'large' | 'xlarge',
  viewportId: string,
): Shot {
  const shot = report.screenshots.find(
    (candidate) =>
      candidate.phase === phase &&
      candidate.scene === scene &&
      candidate.textScale === textScale &&
      candidate.viewportId === viewportId,
  );
  expect(shot, `missing ${phase} ${scene} ${textScale} ${viewportId}`).toBeDefined();
  if (shot === undefined) {
    throw new Error(`missing ${phase} ${scene} ${textScale} ${viewportId}`);
  }
  return shot;
}

describe('evidence/plan-2398-t2 structure', () => {
  it('contains exactly the 56 pinned PNGs, README, capture script and report', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...EXPECTED_FILES].sort(),
    );
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2398');
    expect(report.subtask).toBe('t2');
    expect(report.title).toContain('关于页与设置页');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.fixedNow).toEqual({
      ms: Date.parse('2026-12-28T12:00:00.000Z'),
      iso: '2026-12-28T12:00:00.000Z',
    });
    expect(report.provenance).toEqual({
      before: {
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        root: '.plan/plan-2398-t2-before',
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        short: AFTER_PRODUCT_SHORT,
        root: '.plan/plan-2398-t2-after',
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
      },
      adaptationMarker: {
        marker: ADAPTATION_MARKER,
        aboutSelector: ABOUT_ADAPTATION_MARKER,
        settingsSelector: SETTINGS_ADAPTATION_MARKER,
        before: { about: false, settings: false },
        after: { about: true, settings: true },
      },
    });
    expect(report.seed.settings).toEqual({
      textScale: ['large', 'xlarge'],
      motion: 'reduce',
      sound: 'off',
      volume: SEEDED_VOLUME,
    });
    expect(docsPins).toEqual([
      { commit: BEFORE_COMMIT, short: BEFORE_SHORT },
      { commit: AFTER_PRODUCT_COMMIT, short: AFTER_PRODUCT_SHORT },
    ]);
    for (const marker of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_PRODUCT_FILE_COUNT),
      String(AFTER_PRODUCT_FILE_COUNT),
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2398-t2-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2398-t2-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2398-t2.test.ts',
      '不是 mockup',
      '1440×1000',
      '320×640',
      '#/about',
      '#/settings',
      'large',
      'xlarge',
      '44×44',
      '26rem',
      '重置确认',
      '音量行',
      'documentOverflowIdentical',
      'visibleVisualDifference',
      'about-features',
      'about-steps',
      'about-next',
      'settings-sound',
      'settings-volume',
      'settings-motion',
      'settings-reset',
      'shellOverflow',
      'pixelDifference',
      'capture-report.json',
      'c20b5e74',
      '归档提交可达性限制',
      'refs/remotes/origin/*',
    ]) {
      expect(readme).toContain(marker);
    }
    for (const marker of [
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      'BEFORE_PRODUCT_FILE_COUNT = 205',
      'AFTER_PRODUCT_FILE_COUNT = 205',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'DECLARED_TARGETS',
      'computeProductTreeDigest',
      'captureStableBytes',
      'assertAllDeclaredCaptureTargets',
      'ADAPTATION_MARKER',
      ADAPTATION_MARKER,
      ABOUT_ADAPTATION_MARKER,
      SETTINGS_ADAPTATION_MARKER,
      "'playground:v1:settings.textScale'",
      "'playground:v1:settings.motion'",
      "'playground:v1:settings.sound'",
      "'playground:v1:settings.volume'",
      'settings-switch__label',
      'settings-choice__text',
      'settings-volume__row',
      'about-page.css',
      'settings-page.css',
      'page.clock.setFixedTime',
      'installProbeAndSeed',
      'about-features',
      'settings-reset',
      'open-reset-confirm',
      'c20b5e74',
      'comparePngPixels',
      'inflateSync',
      'shellOverflow',
    ]) {
      expect(captureScript).toContain(marker);
    }
  });

  it('keeps every relative README link inside the evidence directory and resolves it', () => {
    const links = new Set<string>();
    const allowedLinks = new Set([
      'capture-report.json',
      'README.md',
      'capture.mjs',
      '../../tests/unit/evidence-plan-2398-t2.test.ts',
      ...EXPECTED_FILES,
    ]);
    for (const match of readme.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1] ?? '';
      if (/^(?:https?:|mailto:|#)/.test(target)) {
        continue;
      }
      const clean = target.split('#')[0] ?? '';
      const normalized = clean.replace(/^\.\//, '');
      expect(
        allowedLinks.has(normalized),
        `unexpected relative link ${target}`,
      ).toBe(true);
      expect(
        existsSync(resolve(EVIDENCE_ROOT, normalized)),
        `broken link ${target}`,
      ).toBe(true);
      links.add(normalized);
    }
    expect(links.has('capture-report.json')).toBe(true);
    expect(links.has('capture.mjs')).toBe(true);
    expect(links.has('../../tests/unit/evidence-plan-2398-t2.test.ts')).toBe(true);
    for (const file of EXPECTED_FILES) {
      expect(links.has(file), `README does not link ${file}`).toBe(true);
    }
  });

  it('records commits that are reachable where this branch can prove it', () => {
    // Shallow clones may lack either fixed object; check each commit that is
    // actually present so a squash / rebase merge cannot hide the Before pin.
    const before = commitPresence(ROOT, BEFORE_COMMIT);
    expect(
      before,
      `git failed while checking ${BEFORE_SHORT} presence`,
    ).not.toBe('git-error');
    const beforeExists = before === 'present';
    if (
      beforeExists &&
      gitAt(ROOT, ['rev-parse', '--verify', '--quiet', 'origin/main'])
        .status === 0
    ) {
      expectAncestorOrShallow(
        BEFORE_COMMIT,
        'origin/main',
        `${BEFORE_SHORT} must be reachable from origin/main`,
      );
    }
    const after = commitPresence(ROOT, AFTER_PRODUCT_COMMIT);
    expect(
      after,
      `git failed while checking ${AFTER_PRODUCT_SHORT} presence`,
    ).not.toBe('git-error');
    if (after === 'missing') {
      return;
    }
    if (beforeExists) {
      expectAncestorOrShallow(
        BEFORE_COMMIT,
        AFTER_PRODUCT_COMMIT,
        `${BEFORE_SHORT} must be an ancestor of ${AFTER_PRODUCT_SHORT}`,
      );
    }
    // PR #2414 was squash-merged, so `a5746d64` may survive only as a stale
    // local object with no remote-tracking origin ref containing it. Only a
    // commit still referenced by origin must be reachable from HEAD / main;
    // a referenced-but-unreachable commit keeps failing the guard (#2425).
    const state = commitReachability(ROOT, AFTER_PRODUCT_COMMIT);
    expect(
      state,
      `${AFTER_PRODUCT_SHORT} is still referenced by origin but is not reachable from HEAD or origin/main`,
    ).not.toBe('unreachable');
    expect(
      state,
      `git failed while proving ${AFTER_PRODUCT_SHORT} reachability`,
    ).not.toBe('git-error');
  });

  it('classifies commit proof by remote-tracking refs so a stale local object cannot weaken the guard', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-2398-t2-reachability-'));
    try {
      runTempGit(sandbox, ['init', '-q', '-b', 'main']);
      runTempGit(sandbox, ['commit', '--allow-empty', '-m', 'before']);
      const before = runTempGit(sandbox, ['rev-parse', 'HEAD']);
      runTempGit(sandbox, ['checkout', '-q', '-b', 'after']);
      runTempGit(sandbox, ['commit', '--allow-empty', '-m', 'after']);
      const after = runTempGit(sandbox, ['rev-parse', 'HEAD']);
      runTempGit(sandbox, ['checkout', '-q', 'main']);
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/main', before]);

      // The object exists locally, but no remote-tracking origin ref contains
      // it (the squash-merged PR branch is deleted): no proof, so it is skipped.
      expect(commitReachability(sandbox, after)).toBe('not-referenced-by-origin');
      // Once an origin ref contains the commit, it must be reachable from
      // HEAD or origin/main; an unreachable referenced commit still fails.
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/after', after]);
      expect(commitReachability(sandbox, after)).toBe('unreachable');
      // Without origin/main there is no base to prove reachability against.
      runTempGit(sandbox, ['update-ref', '-d', 'refs/remotes/origin/main']);
      expect(commitReachability(sandbox, after)).toBe(
        'unknown-missing-origin-main',
      );
      // A reachable commit (its own HEAD or origin/main ancestry) passes.
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/main', after]);
      expect(commitReachability(sandbox, after)).toBe('reachable');
      expect(commitReachability(sandbox, '0'.repeat(40))).toBe('object-missing');
      // A git failure must be surfaced instead of looking like a missing
      // object or an unreachable commit.
      writeFileSync(join(sandbox, '.git', 'HEAD'), 'not-a-valid-head\n');
      expect(commitReachability(sandbox, after)).toBe('git-error');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, 30_000);

  it('treats a shallow clone as unprovable rather than unreachable', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-2398-t2-shallow-'));
    const source = join(root, 'source');
    const clone = join(root, 'clone');
    try {
      runTempGit(root, ['init', '-q', '-b', 'main', source]);
      runTempGit(source, ['commit', '--allow-empty', '-m', 'base']);
      runTempGit(source, ['checkout', '-q', '-b', 'after']);
      runTempGit(source, ['commit', '--allow-empty', '-m', 'after']);
      const after = runTempGit(source, ['rev-parse', 'HEAD']);
      runTempGit(source, ['checkout', '-q', 'main']);
      runTempGit(root, [
        'clone',
        '-q',
        '--depth',
        '1',
        '--no-single-branch',
        `file://${source}`,
        clone,
      ]);
      expect(runTempGit(clone, ['rev-parse', '--is-shallow-repository'])).toBe(
        'true',
      );
      // HEAD is main's base commit and After is only a shallow origin/after
      // tip, so the missing ancestry edge cannot be proven either way.
      expect(commitReachability(clone, after)).toBe('unknown-shallow');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('captures both phases, all seven scenes, both text scales and both viewports in the fixed container', () => {
    expect(report.scenes).toEqual(SCENES);
    expect(report.textScales).toEqual(TEXT_SCALES);
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: IMAGE_DIGEST,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      playwright: '1.64.1',
    });
    expect(report.screenshots.map((shot) => shot.file)).toEqual(EXPECTED_FILES);
    expect(report.assertions.map((assertion) => assertion.name)).toEqual([
      'all screenshots pass their common render, scale, storage and network checks',
      'every After layout, clipping, wrapping and 44px target check passes',
      'every Before / After pair differs in computed layout signature and keeps the same viewport and document overflow',
      'every layout-changing scene pair shows a visible pixel difference',
      'the Before tree lacks and the After tree contains the #2398 about/settings adaptation marker',
      'exactly the 56 expected PNGs were captured',
    ]);
    expect(
      report.assertions.every(
        (assertion) => assertion.pass && assertion.detail.length > 0,
      ),
    ).toBe(true);
    expect(report.comparisons).toHaveLength(28);
  });

  it('matches every PNG byte, dimension and sha256 to the report and README table', () => {
    for (const shot of report.screenshots) {
      expect(EXPECTED_FILES).toContain(shot.file);
      const path = join(EVIDENCE_ROOT, shot.file);
      expect(existsSync(path), `${shot.file} 不存在`).toBe(true);
      const bytes = readFileSync(path);
      expect(bytes.length, `${shot.file} 字节数`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      const header = pngHeader(bytes);
      expect(header).toEqual({ width: shot.width, height: shot.height });
      expect(header).toEqual(shot.viewport);
      expect(shot.viewportId).toBe(`${String(shot.width)}x${String(shot.height)}`);
      expect(shot.marker).toBe('alive');
      expect(shot.assertions).toHaveLength(8);
      expect(shot.assertions.map((assertion) => assertion.name)).toEqual(
        SCENE_MAP.get(shot.scene)?.kind === 'about'
          ? COMMON_ASSERTION_NAMES
          : SETTINGS_COMMON_ASSERTION_NAMES,
      );
      expect(shot.assertions.every((assertion) => assertion.pass)).toBe(true);
      if (shot.phase === 'after') {
        expect(shot.afterChecks.map((assertion) => assertion.name)).toEqual(
          SCENE_MAP.get(shot.scene)?.kind === 'about'
            ? ABOUT_AFTER_CHECK_NAMES
            : SETTINGS_AFTER_CHECK_NAMES,
        );
        expect(shot.afterChecks.every((assertion) => assertion.pass)).toBe(true);
      } else {
        expect(shot.afterChecks).toEqual([]);
      }
    }
    const inventoryRows = readme
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('| [`') && line.endsWith('|'))
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    expect(inventoryRows).toHaveLength(EXPECTED_FILES.length);
    const shotsByFile = new Map(
      report.screenshots.map((shot) => [shot.file, shot]),
    );
    const covered = new Set<string>();
    for (const cells of inventoryRows) {
      expect(cells).toHaveLength(7);
      const linkMatch = /^\[`([^`]+)`\]\(\.\/([^)]+)\)$/.exec(cells[0] ?? '');
      expect(linkMatch, `bad README inventory file cell ${String(cells[0])}`).not.toBeNull();
      if (linkMatch === null) {
        continue;
      }
      const file = linkMatch[1] ?? '';
      expect(linkMatch[2]).toBe(file);
      expect(EXPECTED_FILES).toContain(file);
      const shot = shotsByFile.get(file);
      expect(shot, `README table references unknown file ${file}`).toBeDefined();
      if (shot === undefined) {
        continue;
      }
      covered.add(file);
      expect(cells[1]).toBe(`\`${shot.phase}\``);
      expect(cells[2]).toBe(`\`${shot.scene}\``);
      expect(cells[3]).toBe(`\`${shot.textScale}\``);
      expect(cells[4]).toBe(`\`${shot.viewportId}\``);
      expect(cells[5]).toBe(String(shot.bytes));
      expect(cells[6]).toBe(`\`${shot.sha256}\``);
    }
    expect([...covered].sort()).toEqual([...EXPECTED_FILES].sort());
    expect(readme).toContain(SCRIPT_NAME);
  });

  it('validates the README Before / After comparison table row pairing', () => {
    const rows = readme
      .split('\n')
      .map((line) => line.trim())
      .filter((line) =>
        /^\|\s*`(?:about|settings)-[^`]+`\s*\|/.test(line),
      )
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    expect(rows).toHaveLength(28);
    const seen = new Set<string>();
    for (const cells of rows) {
      expect(cells).toHaveLength(7);
      const scene = SCENES.find((candidate) => cells[0] === `\`${candidate.id}\``);
      expect(scene, `unknown comparison scene ${String(cells[0])}`).toBeDefined();
      if (scene === undefined) {
        continue;
      }
      expect(cells[1]).toContain(scene.route);
      expect(cells[1]).toContain(scene.kind === 'about' ? '关于页' : '设置页');
      const scaleMatch = /^`(large|xlarge)`（根字号 (\d+)px）$/.exec(
        cells[2] ?? '',
      );
      expect(scaleMatch, `bad scale cell ${String(cells[2])}`).not.toBeNull();
      if (scaleMatch === null) {
        continue;
      }
      const textScale = TEXT_SCALES.find(
        (candidate) => candidate.id === scaleMatch[1],
      );
      expect(textScale?.rootPx).toBe(Number(scaleMatch[2]));
      const viewport = VIEWPORTS.find(
        (candidate) => cells[3] === `\`${candidate.id}\``,
      );
      expect(viewport, `unknown viewport ${String(cells[3])}`).toBeDefined();
      if (textScale === undefined || viewport === undefined) {
        continue;
      }
      const beforeFile = `before-${scene.id}-${textScale.id}-${viewport.id}.png`;
      const afterFile = `after-${scene.id}-${textScale.id}-${viewport.id}.png`;
      expect(cells[4]).toBe(`[\`${beforeFile}\`](./${beforeFile})`);
      expect(cells[5]).toBe(`[\`${afterFile}\`](./${afterFile})`);
      expect(cells[6]).toContain(COMPARISON_KEYWORDS[scene.id]);
      seen.add(`${scene.id}:${textScale.id}:${viewport.id}`);
    }
    expect(seen.size).toBe(28);
  });

  it('asserts seeded content, text scale, storage and zero network on every shot', () => {
    for (const shot of report.screenshots) {
      const scene = SCENE_MAP.get(shot.scene);
      expect(scene, `unknown scene ${shot.scene}`).toBeDefined();
      if (scene === undefined) {
        continue;
      }
      const textScale = TEXT_SCALES.find(
        (candidate) => candidate.id === shot.textScale,
      );
      expect(textScale).toBeDefined();
      if (textScale === undefined) {
        continue;
      }
      const viewport = VIEWPORTS.find(
        (candidate) => candidate.id === shot.viewportId,
      );
      expect(viewport).toBeDefined();
      if (viewport === undefined) {
        continue;
      }
      expect(shot.viewport).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(shot.rootTextScale).toBe(shot.textScale);
      expect(shot.rootFontSize).toBe(`${String(textScale.rootPx)}px`);
      expect(shot.storage).toEqual({
        textScale: shot.textScale,
        motion: 'reduce',
        sound: 'off',
        volume: SEEDED_VOLUME,
      });
      expect(shot.pageOverflow).not.toBeNull();
      if (shot.pageOverflow !== null) {
        expect(shot.pageOverflow.scrollWidth).toBeLessThanOrEqual(
          shot.pageOverflow.clientWidth + 1,
        );
      }
      if (viewport.width <= 320) {
        expect(shot.shellOverflow.map((element) => element.label)).toEqual([
          'nav.site-nav',
          'enter-settings',
        ]);
        expect(shot.overflow.scrollWidth).toBeGreaterThan(shot.overflow.clientWidth);
        for (const element of shot.shellOverflow) {
          expect(element.rect, `${shot.file}: ${element.label} rect`).not.toBeNull();
          expect(element.rect?.right ?? 0).toBeGreaterThan(viewport.width);
        }
      } else {
        expect(shot.shellOverflow).toEqual([]);
      }
      expect(shot.scroll.targetSelector).toBe(scene.scrollTo);
      expect(shot.scroll.y).toBeGreaterThan(0);
      expect(shot.scroll.targetTop).not.toBeNull();
      if (shot.scroll.targetTop !== null) {
        expect(shot.scroll.targetTop).toBeGreaterThanOrEqual(0);
        expect(shot.scroll.targetTop).toBeLessThan(viewport.height);
      }
      expect(shot.selectedElements.length).toBeGreaterThan(0);
      for (const element of shot.selectedElements) {
        expect(
          element.withinContainer,
          `${shot.file}: ${element.label} outside its card`,
        ).toBe(true);
        expect(
          element.withinViewportHorizontally,
          `${shot.file}: ${element.label} outside the viewport horizontally`,
        ).toBe(true);
        expect(element.clipped, `${shot.file}: ${element.label} clipped`).toBe(false);
      }
      expect(shot.interactiveTargets.length).toBeGreaterThan(0);
      for (const target of shot.interactiveTargets) {
        expect(target.rect).not.toBeNull();
        if (shot.phase === 'after') {
          expect(
            target.meets44,
            `${shot.file}: ${target.testId ?? target.text} smaller than 44x44`,
          ).toBe(true);
        }
      }
      if (scene.kind === 'settings' && scene.action === 'open-reset-confirm') {
        const targetIds = shot.interactiveTargets.map((target) => target.testId);
        expect(targetIds, `${shot.file}: reset confirmation buttons`).toContain(
          'settings-reset-confirm-yes',
        );
        expect(targetIds, `${shot.file}: reset confirmation buttons`).toContain(
          'settings-reset-cancel',
        );
      }
      if (scene.kind === 'about') {
        expect(shot.settings).toBeNull();
        expect(shot.about).toMatchObject({
          heading: '这个街机厅是怎么造的',
          featureCount: 6,
          featureTitles: [
            '主循环与场景',
            '资源加载',
            '输入统一',
            '渲染适配',
            '页面壳',
            '2D / 3D 扩展',
          ],
          stepCount: 3,
          stepTitles: ['安装', '启动', '构建'],
          nextCardCount: 1,
          noteLinkText: '框架使用说明',
          homeText: '返回大厅',
        });
        expect(shot.about?.nextCardTitle).toContain('你的游戏');
      } else {
        expect(shot.about).toBeNull();
        const resetOpen = scene.action === 'open-reset-confirm';
        const settings = shot.settings;
        expect(settings).toMatchObject({
          heading: '设置',
          switchLabel: '音效',
          soundChecked: false,
          volumeLabel: '音量',
          volumeValue: SEEDED_VOLUME,
          volumeUnit: '%',
          motionLabels: ['跟随系统', '始终减弱'],
          motionSystemChecked: false,
          motionReduceChecked: true,
          resetOpen,
          resetButtonExpanded: String(resetOpen),
          resetConfirmButtons: ['确认清空', '取消'],
        });
        expect(settings?.resetConfirmText).toContain('会删除本机');
      }
    }
  });

  it('verifies every After layout rule signature and every Before baseline gap', () => {
    for (const textScale of TEXT_SCALES) {
      for (const viewport of VIEWPORTS) {
        const wide = viewport.width > 560;
        for (const scene of SCENES) {
          const before = findShot(
            'before',
            scene.id,
            textScale.id,
            viewport.id,
          );
          const after = findShot(
            'after',
            scene.id,
            textScale.id,
            viewport.id,
          );
          const beforeSig = before.signature;
          const afterSig = after.signature;
          expect(beforeSig.rootTextScale).toBe(textScale.id);
          expect(afterSig.rootTextScale).toBe(textScale.id);
          expect(beforeSig.rootFontSize).toBe(`${String(textScale.rootPx)}px`);
          expect(afterSig.rootFontSize).toBe(`${String(textScale.rootPx)}px`);
          expect(before.shellOverflow).toEqual(after.shellOverflow);
          if (scene.kind === 'about') {
            const beforeAbout = beforeSig.about;
            const afterAbout = afterSig.about;
            expect(beforeAbout).toBeDefined();
            expect(afterAbout).toBeDefined();
            if (beforeAbout === undefined || afterAbout === undefined) continue;
            expect(beforeAbout.pageFontSize).toBe('16px');
            expect(afterAbout.pageFontSize).toBe(`${String(textScale.rootPx)}px`);
            expect(beforeAbout.pageWidth).toBe(wide ? 1120 : 296);
            expect(afterAbout.pageWidth).toBe(wide ? 1120 : 296);
            expect(beforeAbout.featureGridTracks).toBe(wide ? 4 : 1);
            expect(afterAbout.featureGridTracks).toBe(
              wide ? (textScale.id === 'large' ? 3 : 2) : 1,
            );
            expect(beforeAbout.nextGameGridTracks).toBe(1);
            expect(afterAbout.nextGameGridTracks).toBe(1);
            expect(beforeAbout.nextCardWidth).toBe(wide ? 360 : 296);
            expect(afterAbout.nextCardWidth).toBe(
              Math.min(wide ? 1120 : 296, 26 * textScale.rootPx),
            );
            expect(beforeAbout.noteLinkDisplay).toBe('inline');
            expect(beforeAbout.noteLinkHeight).toBe(
              textScale.id === 'large' ? 21 : wide ? 58.640625 : 26,
            );
            expect(beforeAbout.noteLinkMinHeight).toBe('0px');
            expect(afterAbout.noteLinkDisplay).toBe('inline-flex');
            expect(afterAbout.noteLinkMinHeight).toBe('44px');
            expect(afterAbout.noteLinkHeight).toBeGreaterThanOrEqual(44);
            expect(beforeAbout.stepStrongMinWidth).toBe('auto');
            expect(beforeAbout.stepSpanMinWidth).toBe('auto');
            expect(afterAbout.stepStrongMinWidth).toBe('0px');
            expect(afterAbout.stepSpanMinWidth).toBe('0px');
            expect(beforeAbout.homeMinHeight).toBe('44px');
            expect(beforeAbout.homeMinWidth).toBe('auto');
            expect(afterAbout.homeMinHeight).toBe('44px');
            expect(afterAbout.homeMinWidth).toBe('44px');
          } else {
            const beforeSettings = beforeSig.settings;
            const afterSettings = afterSig.settings;
            expect(beforeSettings).toBeDefined();
            expect(afterSettings).toBeDefined();
            if (beforeSettings === undefined || afterSettings === undefined) {
              continue;
            }
            const resetOpen = scene.action === 'open-reset-confirm';
            expect(beforeSettings.pageFontSize).toBe('16px');
            expect(afterSettings.pageFontSize).toBe(
              `${String(textScale.rootPx)}px`,
            );
            expect(beforeSettings.switchLabelFontSize).toBe('16px');
            expect(beforeSettings.choiceTextFontSize).toBe('16px');
            expect(afterSettings.switchLabelFontSize).toBe(
              `${String(textScale.rootPx)}px`,
            );
            expect(afterSettings.choiceTextFontSize).toBe(
              `${String(textScale.rootPx)}px`,
            );
            expect(beforeSettings.switchLabelMinWidth).toBe('auto');
            expect(beforeSettings.choiceTextMinWidth).toBe('auto');
            expect(afterSettings.switchLabelMinWidth).toBe('0px');
            expect(afterSettings.choiceTextMinWidth).toBe('0px');
            expect(beforeSettings.switchLabelOverflowWrap).toBe('normal');
            expect(afterSettings.switchLabelOverflowWrap).toBe('anywhere');
            expect(beforeSettings.volumeRowFlexWrap).toBe('nowrap');
            expect(afterSettings.volumeRowFlexWrap).toBe('wrap');
            expect(beforeSettings.volumeInputFlexBasis).toBe('auto');
            expect(afterSettings.volumeInputFlexBasis).toBe(
              textScale.id === 'large' ? '120px' : '144px',
            );
            expect(beforeSettings.volumeInputMinHeight).toBe('44px');
            expect(afterSettings.volumeInputMinHeight).toBe('44px');
            expect(beforeSettings.volumeValueFlex).toBe('0 1 auto');
            expect(beforeSettings.volumeUnitFlex).toBe('0 1 auto');
            expect(afterSettings.volumeValueFlex).toBe('0 0 auto');
            expect(afterSettings.volumeUnitFlex).toBe('0 0 auto');
            expect(beforeSettings.resetConfirmMaxWidth).toBe('none');
            expect(afterSettings.resetConfirmMaxWidth).toBe('100%');
            expect(beforeSettings.resetConfirmDisplay).toBe(
              resetOpen ? 'grid' : 'none',
            );
            expect(afterSettings.resetConfirmDisplay).toBe(
              resetOpen ? 'grid' : 'none',
            );
            expect(beforeSettings.resetYesWhiteSpace).toBe('normal');
            expect(afterSettings.resetYesWhiteSpace).toBe('normal');
            for (const signature of [beforeSettings, afterSettings]) {
              expect(signature.resetButtonMinWidth).toBe('44px');
              expect(signature.resetButtonMinHeight).toBe('44px');
              expect(signature.resetYesMinWidth).toBe('44px');
              expect(signature.resetYesMinHeight).toBe('44px');
              expect(signature.resetCancelMinWidth).toBe('44px');
              expect(signature.resetCancelMinHeight).toBe('44px');
              expect(signature.resetButtonExpanded).toBe(String(resetOpen));
              expect(signature.homeMinHeight).toBe('44px');
            }
            expect(beforeSettings.homeMinWidth).toBe('auto');
            expect(afterSettings.homeMinWidth).toBe('44px');
          }
        }
      }
    }
  });

  it('validates every Before / After comparison and the single honestly invisible pair', () => {
    const layoutChanging = (comparison: Comparison): boolean =>
      comparison.scenario === 'about-steps' ||
      comparison.scenario === 'settings-sound' ||
      comparison.scenario === 'settings-motion' ||
      (comparison.viewport.width > 560 &&
        (comparison.scenario === 'about-features' ||
          comparison.scenario === 'about-next'));
    const seenComparisons = new Set<string>();
    for (const comparison of report.comparisons) {
      const scene = SCENE_MAP.get(comparison.scenario);
      expect(scene, `unknown comparison scene ${comparison.scenario}`).toBeDefined();
      if (scene === undefined) {
        continue;
      }
      const textScale = TEXT_SCALES.find(
        (candidate) => candidate.id === comparison.textScale,
      );
      const viewport = VIEWPORTS.find(
        (candidate) => candidate.id === comparison.viewportId,
      );
      expect(textScale).toBeDefined();
      expect(viewport).toBeDefined();
      if (textScale === undefined || viewport === undefined) {
        continue;
      }
      const key = `${scene.id}:${textScale.id}:${viewport.id}`;
      expect(seenComparisons.has(key), `duplicate comparison ${key}`).toBe(false);
      seenComparisons.add(key);
      expect(comparison.beforeFile).toBe(
        `before-${scene.id}-${textScale.id}-${viewport.id}.png`,
      );
      expect(comparison.afterFile).toBe(
        `after-${scene.id}-${textScale.id}-${viewport.id}.png`,
      );
      const before = report.screenshots.find(
        (shot) => shot.file === comparison.beforeFile,
      );
      const after = report.screenshots.find(
        (shot) => shot.file === comparison.afterFile,
      );
      expect(before, `missing ${comparison.beforeFile}`).toBeDefined();
      expect(after, `missing ${comparison.afterFile}`).toBeDefined();
      if (before === undefined || after === undefined) {
        continue;
      }
      expect(before.phase).toBe('before');
      expect(after.phase).toBe('after');
      expect(before.scene).toBe(scene.id);
      expect(after.scene).toBe(scene.id);
      expect(before.textScale).toBe(textScale.id);
      expect(after.textScale).toBe(textScale.id);
      expect(before.viewportId).toBe(viewport.id);
      expect(after.viewportId).toBe(viewport.id);
      expect(comparison.beforeSha256).toBe(before.sha256);
      expect(comparison.afterSha256).toBe(after.sha256);
      expect(comparison.sceneKind).toBe(scene.kind);
      expect(comparison.viewport).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(comparison.pixelDifference.totalPixels).toBe(
        comparison.viewport.width * comparison.viewport.height,
      );
      expect(comparison.pixelDifference.threshold).toBe(8);
      expect(comparison.pixelDifference.changedPixels).toBeGreaterThanOrEqual(
        comparison.pixelDifference.pixelsOverThreshold,
      );
      expect(
        comparison.pixelDifference.pixelsOverThreshold,
      ).toBeLessThanOrEqual(comparison.pixelDifference.totalPixels);
      expect(comparison.visibleVisualDifference).toBe(
        comparison.pixelDifference.pixelsOverThreshold > 0,
      );
      if (layoutChanging(comparison)) {
        expect(comparison.visibleVisualDifference).toBe(true);
        expect(
          comparison.pixelDifference.pixelsOverThreshold,
        ).toBeGreaterThan(0);
      }
      expect(comparison.bytesIdentical).toBe(false);
      expect(comparison.signatureDiffers).toBe(true);
      expect(comparison.documentOverflowIdentical).toBe(true);
      expect(before.sha256).not.toBe(after.sha256);
      expect(JSON.stringify(before.signature)).not.toBe(
        JSON.stringify(after.signature),
      );
      expect(before.overflow).toEqual(after.overflow);
      const invisible =
        comparison.scenario === 'settings-reset' &&
        comparison.textScale === 'large' &&
        comparison.viewportId === '320x640';
      expect(comparison.visibleVisualDifference).toBe(!invisible);
      if (invisible) {
        expect(comparison.pixelDifference.pixelsOverThreshold).toBe(0);
        expect(comparison.pixelDifference.maxChannelDelta).toBe(8);
      } else {
        expect(
          comparison.pixelDifference.pixelsOverThreshold,
        ).toBeGreaterThan(0);
      }
    }
    expect(seenComparisons.size).toBe(28);
    expect(
      report.comparisons.filter((comparison) => comparison.visibleVisualDifference),
    ).toHaveLength(27);
  });
});
