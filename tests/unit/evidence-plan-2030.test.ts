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
import {
  assertEvidenceReproPinsReachable,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Read-only structural guard for `evidence/plan-2030/`, the Before / After
 * evidence for Issue #2030 task t0 (settings page + top-bar settings entry).
 *
 * The evidence directory records real Chromium captures of the two fixed
 * product trees (Before `108eebe8`, After `3c535791`) at 1440x1000 and 320x640.
 * The historical PR branch head `adae1fca` is kept only as provenance; both
 * reproduction pins are origin/main-reachable. This suite never launches a
 * browser, builds a tree in the repository or writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2030';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');
const SCREENSHOTS_DOC = join(ROOT, 'docs', 'screenshots', 'README.md');

const SCRIPT_NAME = 'evidence/plan-2030/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2030/capture.mjs';
const BEFORE_COMMIT = '108eebe897b36d823e141a878645865db4e58a70';
const BEFORE_SHORT = '108eebe8';
// PR #2066 merged as the origin/main squash commit 3c535791; its product tree
// digest equals the historical PR branch head adae1fca. Both reproduction pins
// must stay reachable from origin/main.
const AFTER_PRODUCT_COMMIT = '3c5357916560433cdbe6e0fcf35879c2272c9fa4';
const AFTER_PRODUCT_SHORT = '3c535791';
const HISTORICAL_AFTER_PRODUCT_COMMIT =
  'adae1fca8f3c6e9ec927def99d2e17873900ea56';
const HISTORICAL_AFTER_PRODUCT_SHORT = 'adae1fca';
const BEFORE_PRODUCT_TREE_SHA256 =
  '2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02';
const AFTER_PRODUCT_TREE_SHA256 =
  '874e9005d776c1adff7f0ef9606da05a08f233283558f142da5aa17eb0dfc3e1';
const BEFORE_PRODUCT_FILE_COUNT = 178;
const AFTER_PRODUCT_FILE_COUNT = 182;
const PREVIEW_PORT = 4794;
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const HUB_ROUTE = '#/';
const SETTINGS_ROUTE = '#/settings';

type Phase = 'before' | 'after';
type Scene = 'hub' | 'settings';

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

interface Provenance {
  readonly commit: string;
  readonly short: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface HeaderEntry {
  readonly exists: boolean;
  readonly tagName: string | null;
  readonly href: string | null;
  readonly accessibleName: string | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
  readonly inNav: boolean;
}

interface ControlState {
  readonly checked: boolean;
  readonly ariaChecked: string | null;
  readonly label: string | null;
  readonly rect: Rect | null;
}

interface VolumeState {
  readonly type: string;
  readonly value: string;
  readonly min: string;
  readonly max: string;
  readonly step: string;
  readonly display: string | null;
  readonly label: string | null;
  readonly rect: Rect | null;
}

interface SettingsPageState {
  readonly exists: boolean;
  readonly tagName: string | null;
  readonly h1: string | null;
  readonly homeHref: string | null;
  readonly homeText: string | null;
  readonly homeRect: Rect | null;
  readonly sound: ControlState | null;
  readonly volume: VolumeState | null;
  readonly motionSystem: ControlState | null;
  readonly motionReduce: ControlState | null;
}

interface PageState {
  readonly title: string;
  readonly viewClass: string | null;
  readonly routeErrorTitle: string | null;
  readonly headerEntry: HeaderEntry;
  readonly settingsPage: SettingsPageState;
  readonly rootDataMotion: string | null;
  readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
  readonly viewport: { readonly width: number; readonly height: number };
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: Scene;
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly dpr: number;
  readonly locale: string;
  readonly timezone: string;
  readonly state: PageState;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
}

interface Comparison {
  readonly scenario: Scene;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesIdentical: boolean;
  readonly visibleVisualDifference: boolean;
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
  readonly provenance: { readonly before: Provenance; readonly after: Provenance };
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
  readonly scenes: readonly { readonly id: Scene; readonly route: string }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly Shot[];
  readonly comparisons: readonly Comparison[];
  readonly assertions: readonly Assertion[];
}

interface ExpectedShot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: Scene;
  readonly route: string;
  readonly viewportId: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const SHOTS: readonly ExpectedShot[] = [
  {
    file: 'before-hub-1440x1000.png',
    phase: 'before',
    scene: 'hub',
    route: HUB_ROUTE,
    viewportId: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 387580,
    sha256: '1e713b616442e949a1ecbc760b29b1ec371781ce1600ffc3f4abff1e3b462175',
  },
  {
    file: 'before-settings-1440x1000.png',
    phase: 'before',
    scene: 'settings',
    route: SETTINGS_ROUTE,
    viewportId: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 286355,
    sha256: 'a242683bbb6bd3870659239cbaa922da326af48e890b7325e404a5de40e38e75',
  },
  {
    file: 'before-hub-320x640.png',
    phase: 'before',
    scene: 'hub',
    route: HUB_ROUTE,
    viewportId: '320x640',
    width: 320,
    height: 640,
    bytes: 134818,
    sha256: '4449c4ca32b25f2d764f3a667d4f4e0bc72f3746053833933df46cd230bb8265',
  },
  {
    file: 'before-settings-320x640.png',
    phase: 'before',
    scene: 'settings',
    route: SETTINGS_ROUTE,
    viewportId: '320x640',
    width: 320,
    height: 640,
    bytes: 136379,
    sha256: 'c7359138b7639698d76f50473c35e1381da4af5769a8c7d25b9ff2415756ceec',
  },
  {
    file: 'after-hub-1440x1000.png',
    phase: 'after',
    scene: 'hub',
    route: HUB_ROUTE,
    viewportId: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 381100,
    sha256: 'ef9e7d73659976972a4b3cff877026fc0f31781f650f3e2d341ab68f9ec0d5b9',
  },
  {
    file: 'after-settings-1440x1000.png',
    phase: 'after',
    scene: 'settings',
    route: SETTINGS_ROUTE,
    viewportId: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 216593,
    sha256: 'dd0d6ac098fec3e593d01e3bea8d8e00392f7aeb943cb8a9f64ad49719426044',
  },
  {
    file: 'after-hub-320x640.png',
    phase: 'after',
    scene: 'hub',
    route: HUB_ROUTE,
    viewportId: '320x640',
    width: 320,
    height: 640,
    bytes: 135874,
    sha256: 'db7d899cc0a4b7e9f50745c5e01b257d8eec43e278be8b3e91c6e132f3728934',
  },
  {
    file: 'after-settings-320x640.png',
    phase: 'after',
    scene: 'settings',
    route: SETTINGS_ROUTE,
    viewportId: '320x640',
    width: 320,
    height: 640,
    bytes: 94964,
    sha256: 'abc5faf3db0ece2c3d330fcf984d1bcc7d4f27adb7bb6da3f2d8cf722c01df84',
  },
];

const EXPECTED_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'capture-report.json',
  'capture.mjs',
].sort();

const readText = (path: string): string => readFileSync(path, 'utf8');
const sha256 = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

function readPng(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex'), 'PNG signature').toBe(
    '89504e470d0a1a0a',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function gitCommitObjectAvailable(commit: string): boolean {
  const result = spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
  return result.status === 0;
}

/**
 * Whether the checkout has the complete origin/main history needed to prove a
 * reproduction pin reachable instead of reporting it as an `unknown` skip.
 */
function hasCompleteOriginMainHistory(): boolean {
  const shallow = spawnSync('git', ['rev-parse', '--is-shallow-repository'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
  if (shallow.status !== 0 || shallow.stdout.trim() !== 'false') {
    return false;
  }
  const main = spawnSync(
    'git',
    ['rev-parse', '--verify', '--quiet', 'origin/main^{commit}'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    },
  );
  return main.status === 0;
}

/**
 * With complete history the helper must actually verify every pin (no
 * `unknown` skips); shallow/partial clones may skip history they cannot see.
 */
function expectPinsVerifiedWhenHistoryIsComplete(
  summary: ReturnType<typeof assertEvidenceReproPinsReachable>,
  pins: ReturnType<typeof extractEvidenceReproPins>,
): void {
  if (!hasCompleteOriginMainHistory()) {
    return;
  }
  expect(summary.skipped).toEqual([]);
  expect(summary.checked.map((verdict) => verdict.commit)).toEqual(
    pins.map((pin) => pin.commit),
  );
}

const README = readText(README_PATH);
const REPORT = JSON.parse(readText(REPORT_PATH)) as Report;
const CAPTURE_SOURCE = readText(SCRIPT_PATH);
const SCREENSHOTS_DOC_TEXT = readText(SCREENSHOTS_DOC);

function expectRectAtLeast44(rect: Rect | null, label: string): void {
  expect(rect, `${label} rect`).not.toBeNull();
  if (rect === null) {
    return;
  }
  expect(rect.width, `${label} width`).toBeGreaterThanOrEqual(44);
  expect(rect.height, `${label} height`).toBeGreaterThanOrEqual(44);
}

function expectNoHorizontalOverflow(state: PageState): void {
  expect(state.overflow.scrollWidth).toBeLessThanOrEqual(
    state.overflow.clientWidth + 1,
  );
}

describe('evidence/plan-2030 files and README contract', () => {
  it('contains only the README, capture script, report and eight PNGs', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(EXPECTED_FILES);
  });

  it('documents both fixed commits, provenance, capture environment and recapture commands', () => {
    for (const expected of [
      'yeahdongcn-mk2/playground#2030',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_PRODUCT_FILE_COUNT),
      String(AFTER_PRODUCT_FILE_COUNT),
      CAPTURE_COMMAND,
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2030-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2030-after`,
      'mkdir -p .plan/plan-2030-before .plan/plan-2030-after',
      'npm run deps:worktree',
      'capture.mjs',
      'capture-report.json',
      HUB_ROUTE,
      SETTINGS_ROUTE,
      '1440×1000',
      '320×640',
      IMAGE_DIGEST,
      'reducedMotion=reduce',
      '不是 mockup',
      '真实 Chromium',
      'PR #2066',
      'data-testid="enter-settings"',
      'data-testid="settings-page"',
      'html[data-motion]',
    ]) {
      expect(README, `README missing ${expected}`).toContain(expected);
    }
    expect(
      README,
      'README keeps the historical PR branch head as provenance only',
    ).toContain(HISTORICAL_AFTER_PRODUCT_COMMIT);
    expect(README).toContain(HISTORICAL_AFTER_PRODUCT_SHORT);
    for (const historical of [
      HISTORICAL_AFTER_PRODUCT_COMMIT,
      HISTORICAL_AFTER_PRODUCT_SHORT,
    ]) {
      expect(
        README,
        `historical PR branch head ${historical} is provenance only, not a git archive pin`,
      ).not.toContain(`git archive ${historical}`);
      expect(README).not.toContain(`--after-commit ${historical}`);
      expect(README).not.toContain(`--after-commit=${historical}`);
    }
    expect(
      CAPTURE_SOURCE,
      'capture script pins AFTER_PRODUCT_COMMIT to the main-reachable squash commit',
    ).toContain(`const AFTER_PRODUCT_COMMIT = '${AFTER_PRODUCT_COMMIT}';`);
    expect(CAPTURE_SOURCE).toContain(
      `const AFTER_PRODUCT_SHORT = '${AFTER_PRODUCT_SHORT}';`,
    );
    expect(CAPTURE_SOURCE).not.toContain(HISTORICAL_AFTER_PRODUCT_COMMIT);
    expect(CAPTURE_SOURCE).not.toContain(HISTORICAL_AFTER_PRODUCT_SHORT);
  });

  it('links only existing relative paths and every committed PNG sha256 and byte count', () => {
    for (const match of README.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      if (/^(?:https?:|mailto:|#)/.test(target)) {
        continue;
      }
      const clean = target.split('#')[0]?.split('?')[0] ?? '';
      if (clean === '') {
        continue;
      }
      expect(
        existsSync(resolve(EVIDENCE_ROOT, clean)),
        `README relative link is missing: ${target}`,
      ).toBe(true);
    }
    for (const shot of SHOTS) {
      expect(README, `${shot.file} in README`).toContain(shot.file);
      expect(README, `${shot.file} sha256 in README`).toContain(shot.sha256);
      expect(README, `${shot.file} bytes in README`).toContain(String(shot.bytes));
    }
  });

  it('pins Before and After to origin/main-reachable commits and keeps the historical branch head out of reproduction commands', () => {
    const pins = extractEvidenceReproPins(README);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
    ]);
    expect(pins.map((pin) => pin.commit)).not.toContain(
      HISTORICAL_AFTER_PRODUCT_COMMIT,
    );
    for (const historical of [
      HISTORICAL_AFTER_PRODUCT_COMMIT,
      HISTORICAL_AFTER_PRODUCT_SHORT,
    ]) {
      expect(
        README,
        `README reproduction commands must not use historical head ${historical}`,
      ).not.toContain(`git archive ${historical}`);
    }
    // Both the Before baseline and the main-reachable #2066 squash commit are
    // ancestors of origin/main, so a clean clone can expand either tree with
    // the documented git archive recipe. `unknown` (shallow / missing history)
    // is skipped; an unreachable pin throws inside the helper.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expectPinsVerifiedWhenHistoryIsComplete(summary, pins);
  }, 30_000);

  it('reproduces both pinned product trees from their fixed commits when history is available', () => {
    const cases = [
      {
        commit: BEFORE_COMMIT,
        digest: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
        hasSettingsPage: false,
      },
      {
        commit: AFTER_PRODUCT_COMMIT,
        digest: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
        hasSettingsPage: true,
      },
    ];
    for (const item of cases) {
      if (!gitCommitObjectAvailable(item.commit)) {
        // Shallow / partial clones may not contain one of the pinned commit
        // objects; the structural pins above still guard the recorded values.
        continue;
      }
      const temp = mkdtempSync(join(tmpdir(), 'plan-2030-'));
      try {
        const extracted = spawnSync(
          'sh',
          [
            '-c',
            `git archive ${item.commit} | tar -x -C ${JSON.stringify(temp)}`,
          ],
          { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
        );
        expect(extracted.status, extracted.stderr).toBe(0);
        const tree = computeProductTreeDigest(temp);
        expect(tree.sha256).toBe(item.digest);
        expect(Object.keys(tree.files)).toHaveLength(item.fileCount);
        expect(
          existsSync(join(temp, 'src', 'app', 'settings-page.ts')),
          `${item.commit} settings-page.ts presence`,
        ).toBe(item.hasSettingsPage);
        expect(
          existsSync(join(temp, 'src', 'app', 'settings-page.css')),
          `${item.commit} settings-page.css presence`,
        ).toBe(item.hasSettingsPage);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }
  }, 120_000);

  it('registers the evidence in docs/screenshots/README.md without touching existing tables', () => {
    const heading =
      '## 设置页与顶栏设置入口 Before/After 来源（Issue #2030 / 子任务 t0）';
    expect(SCREENSHOTS_DOC_TEXT).toContain(heading);
    const sectionStart = SCREENSHOTS_DOC_TEXT.indexOf(heading);
    const nextHeading = SCREENSHOTS_DOC_TEXT.indexOf('\n## ', sectionStart + 1);
    const section = SCREENSHOTS_DOC_TEXT.slice(
      sectionStart,
      nextHeading === -1 ? undefined : nextHeading,
    );
    for (const expected of [
      '本节只索引',
      '[`evidence/plan-2030/`](../../evidence/plan-2030/README.md)',
      '../../evidence/plan-2030/capture-report.json',
      'tests/unit/evidence-plan-2030.test.ts',
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      HISTORICAL_AFTER_PRODUCT_COMMIT,
      HISTORICAL_AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      `git archive ${BEFORE_SHORT} | tar -x -C .plan/plan-2030-before`,
      `git archive ${AFTER_PRODUCT_SHORT} | tar -x -C .plan/plan-2030-after`,
      CAPTURE_COMMAND,
      'PR #2066',
    ]) {
      expect(section, `screenshot docs section missing ${expected}`).toContain(
        expected,
      );
    }
    for (const historical of [
      HISTORICAL_AFTER_PRODUCT_COMMIT,
      HISTORICAL_AFTER_PRODUCT_SHORT,
    ]) {
      expect(
        section,
        `screenshot docs section must not use historical head ${historical} as a reproduction pin`,
      ).not.toContain(`git archive ${historical}`);
      expect(section).not.toContain(`--after-commit ${historical}`);
      expect(section).not.toContain(`--after-commit=${historical}`);
    }
    const docsPins = extractEvidenceReproPins(section);
    expect(docsPins.map((pin) => pin.commit)).toEqual([
      BEFORE_SHORT,
      AFTER_PRODUCT_SHORT,
    ]);
    const docsSummary = assertEvidenceReproPinsReachable(docsPins, {
      root: ROOT,
    });
    expectPinsVerifiedWhenHistoryIsComplete(docsSummary, docsPins);
  });
});

describe('evidence/plan-2030 capture report contract', () => {
  it('pins the issue, subtask, fixed commits, product-tree provenance and environment', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe('yeahdongcn-mk2/playground#2030');
    expect(REPORT.subtask).toBe('t0');
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(REPORT.baselineCommit).toBe(BEFORE_COMMIT);
    expect(REPORT.baselineShort).toBe(BEFORE_SHORT);
    expect(REPORT.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(REPORT.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(JSON.stringify(REPORT)).not.toContain(
      HISTORICAL_AFTER_PRODUCT_COMMIT,
    );
    expect(JSON.stringify(REPORT)).not.toContain(
      HISTORICAL_AFTER_PRODUCT_SHORT,
    );
    expect(REPORT).not.toHaveProperty('pullRequest');
    expect(REPORT.provenance).toEqual({
      before: {
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        root: '.plan/plan-2030-before',
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        short: AFTER_PRODUCT_SHORT,
        root: '.plan/plan-2030-after',
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
      },
    });
    expect(REPORT.environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: IMAGE_DIGEST,
      node: 'v26.13.0',
      playwright: '1.64.1',
      browser: '156.0.8078.80',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(REPORT.scenes).toEqual([
      { id: 'hub', route: HUB_ROUTE },
      { id: 'settings', route: SETTINGS_ROUTE },
    ]);
    expect(REPORT.viewports).toEqual([
      { id: '1440x1000', width: 1440, height: 1000 },
      { id: '320x640', width: 320, height: 640 },
    ]);
  });

  it('verifies every PNG artifact against report bytes, dimensions, sha256 and phase DOM state', () => {
    expect(REPORT.screenshots.map((shot) => shot.file)).toEqual(
      SHOTS.map((shot) => shot.file),
    );
    for (const expected of SHOTS) {
      const shot = REPORT.screenshots.find(
        (candidate) => candidate.file === expected.file,
      );
      expect(shot, `${expected.file} in report`).toBeDefined();
      if (shot === undefined) {
        continue;
      }
      const buffer = readFileSync(join(EVIDENCE_ROOT, expected.file));
      expect(shot.phase).toBe(expected.phase);
      expect(shot.scene).toBe(expected.scene);
      expect(shot.route).toBe(expected.route);
      expect(shot.viewport).toEqual({
        width: expected.width,
        height: expected.height,
      });
      expect(shot.viewportId).toBe(expected.viewportId);
      expect(shot.theme).toBe('dark');
      expect(shot.reducedMotion).toBe('reduce');
      expect(shot.dpr).toBe(1);
      expect(shot.locale).toBe('zh-CN');
      expect(shot.timezone).toBe('UTC');
      expect(shot.png).toEqual({
        width: expected.width,
        height: expected.height,
      });
      expect(readPng(buffer)).toEqual({
        width: expected.width,
        height: expected.height,
      });
      expect(buffer.length, `${expected.file} bytes`).toBe(expected.bytes);
      expect(shot.bytes).toBe(expected.bytes);
      expect(sha256(buffer), `${expected.file} sha256`).toBe(expected.sha256);
      expect(shot.sha256).toBe(expected.sha256);
      expect(shot.assertions.length).toBeGreaterThan(0);
      expect(
        shot.assertions.every((assertion) => assertion.pass),
        `${expected.file} assertions`,
      ).toBe(true);
      expect(shot.assertions.map((assertion) => assertion.name)).toContain(
        'PNG dimensions equal the named viewport',
      );
      expect(shot.assertions.map((assertion) => assertion.name)).toContain(
        'document has no horizontal scroll',
      );
      expect(shot.assertions.map((assertion) => assertion.name)).toContain(
        'page emitted no pageerror',
      );
      expect(shot.assertions.map((assertion) => assertion.name)).toContain(
        'page emitted no console.error',
      );
      expect(shot.state.viewport).toEqual({
        width: expected.width,
        height: expected.height,
      });
      expectNoHorizontalOverflow(shot.state);
      expect(shot.state.title).toContain('Playground Arcade');
    }
  });

  it('asserts the baseline has no settings entry or page and shows the not-found route', () => {
    for (const shot of REPORT.screenshots.filter(
      (candidate) => candidate.phase === 'before',
    )) {
      expect(shot.state.headerEntry.exists).toBe(false);
      expect(shot.state.headerEntry.rect).toBeNull();
      expect(shot.state.headerEntry.visible).toBe(false);
      expect(shot.state.settingsPage.exists).toBe(false);
      expect(shot.state.rootDataMotion).toBeNull();
      if (shot.scene === 'hub') {
        expect(shot.state.viewClass).toBe('view');
        expect(shot.state.routeErrorTitle).toBeNull();
      } else {
        expect(shot.state.routeErrorTitle).toBe('没有找到这个页面');
      }
    }
  });

  it('asserts the After top-bar settings entry, 44px targets and visible name at both viewports', () => {
    for (const shot of REPORT.screenshots.filter(
      (candidate) => candidate.phase === 'after',
    )) {
      const entry = shot.state.headerEntry;
      expect(entry.exists).toBe(true);
      expect(entry.tagName).toBe('A');
      expect(entry.href).toBe(SETTINGS_ROUTE);
      expect(entry.accessibleName).toBe('设置');
      expect(entry.inNav).toBe(true);
      expect(entry.visible).toBe(true);
      expectRectAtLeast44(entry.rect, 'top-bar settings entry');
      expect(entry.rect?.left ?? -1).toBeGreaterThanOrEqual(-0.5);
      expect(entry.rect?.right ?? 9999).toBeLessThanOrEqual(
        shot.viewport.width + 0.5,
      );
      expect(shot.state.rootDataMotion).toBe('reduce');
    }
  });

  it('asserts the After settings page renders the contract defaults with 44px targets and labels', () => {
    const settingsShots = REPORT.screenshots.filter(
      (candidate) => candidate.phase === 'after' && candidate.scene === 'settings',
    );
    expect(settingsShots).toHaveLength(2);
    for (const shot of settingsShots) {
      const page = shot.state.settingsPage;
      expect(page.exists).toBe(true);
      expect(page.tagName).toBe('SECTION');
      expect(page.h1).toBe('设置');
      expect(page.homeHref).toBe('#/');
      expect(page.homeText).toBe('返回大厅');
      expect(shot.state.routeErrorTitle).toBeNull();
      expect(shot.state.viewClass).toBe('view view--settings');
      expectRectAtLeast44(page.homeRect, '返回大厅 link');

      expect(page.sound).toEqual({
        checked: true,
        ariaChecked: 'true',
        label: '音效',
        rect: expect.any(Object),
      });
      expectRectAtLeast44(page.sound?.rect ?? null, 'sound control');

      expect(page.volume).toEqual({
        type: 'range',
        value: '100',
        min: '0',
        max: '100',
        step: '1',
        display: '100',
        label: '音量',
        rect: expect.any(Object),
      });
      expectRectAtLeast44(page.volume?.rect ?? null, 'volume control');

      expect(page.motionSystem).toEqual({
        checked: true,
        ariaChecked: 'true',
        label: '跟随系统',
        rect: expect.any(Object),
      });
      expectRectAtLeast44(page.motionSystem?.rect ?? null, 'motion system control');
      expect(page.motionReduce).toEqual({
        checked: false,
        ariaChecked: 'false',
        label: '始终减弱',
        rect: expect.any(Object),
      });
      expectRectAtLeast44(page.motionReduce?.rect ?? null, 'motion reduce control');
    }
  });

  it('asserts the Before hub still renders the lobby and no settings page', () => {
    const hubShots = REPORT.screenshots.filter((shot) => shot.scene === 'hub');
    expect(hubShots).toHaveLength(4);
    for (const shot of hubShots) {
      expect(shot.state.settingsPage.exists).toBe(false);
      expect(shot.state.routeErrorTitle).toBeNull();
      expect(shot.state.viewClass).toBe('view');
      expect(shot.state.rootDataMotion).toBe(
        shot.phase === 'before' ? null : 'reduce',
      );
    }
  });

  it('proves every Before / After same-scenario pair differs visibly', () => {
    expect(REPORT.comparisons).toHaveLength(4);
    expect(
      REPORT.comparisons.map((item) => `${item.scenario}@${item.viewportId}`),
    ).toEqual([
      'hub@1440x1000',
      'hub@320x640',
      'settings@1440x1000',
      'settings@320x640',
    ]);
    for (const comparison of REPORT.comparisons) {
      const before = SHOTS.find(
        (shot) =>
          shot.phase === 'before' &&
          shot.scene === comparison.scenario &&
          shot.viewportId === comparison.viewportId,
      );
      const after = SHOTS.find(
        (shot) =>
          shot.phase === 'after' &&
          shot.scene === comparison.scenario &&
          shot.viewportId === comparison.viewportId,
      );
      expect(before).toBeDefined();
      expect(after).toBeDefined();
      expect(comparison.beforeFile).toBe(before?.file);
      expect(comparison.afterFile).toBe(after?.file);
      expect(comparison.beforeSha256).toBe(before?.sha256);
      expect(comparison.afterSha256).toBe(after?.sha256);
      expect(comparison.beforeSha256).not.toBe(comparison.afterSha256);
      expect(comparison.bytesIdentical).toBe(false);
      expect(comparison.visibleVisualDifference).toBe(true);
      expect(
        readFileSync(join(EVIDENCE_ROOT, comparison.beforeFile)).equals(
          readFileSync(join(EVIDENCE_ROOT, comparison.afterFile)),
        ),
      ).toBe(false);
    }
  });

  it('requires every report-level assertion to pass', () => {
    expect(REPORT.assertions).toHaveLength(2);
    expect(REPORT.assertions.map((assertion) => assertion.name)).toEqual([
      'all eight screenshots pass their per-shot DOM, layout and touch-target assertions',
      'every Before / After pair shows the new entry / settings page',
    ]);
    expect(REPORT.assertions.every((assertion) => assertion.pass)).toBe(true);
  });
});

describe('evidence/plan-2030 capture script guards', () => {
  it('declares only the fixed desktop target and preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  }, 90_000);

  it('pins both product trees, reads the real DOM and never mocks the page', () => {
    for (const expected of [
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_PRODUCT_FILE_COUNT),
      String(AFTER_PRODUCT_FILE_COUNT),
      HUB_ROUTE,
      SETTINGS_ROUTE,
      '1440',
      '1000',
      '320',
      '640',
      'data-testid="enter-settings"',
      'data-testid="settings-page"',
      'settings-motion-system',
      'settings-motion-reduce',
      'settings-sound',
      'settings-volume',
      'settings-volume-value',
      'settings-home',
      'data-motion',
      'computeProductTreeDigest',
      'createDesktopContext',
      'settleCapturePaint',
      'captureStableBytes',
      'writeFileAtomically',
      'launchCaptureBrowser',
      'VITE_ENTRY',
      'afterProductCommit',
      'settings-page',
      'reducedMotion',
    ]) {
      expect(CAPTURE_SOURCE, expected).toContain(expected);
    }
    expect(CAPTURE_SOURCE).not.toContain('PLACEHOLDER');
    expect(CAPTURE_SOURCE).not.toContain('page.route(');
    expect(CAPTURE_SOURCE).not.toContain('setContent(');
  });
});
