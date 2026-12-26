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
 * Read-only structural guard for `evidence/plan-2031/`, the Before / After
 * evidence for Issue #2031 task t2 (settings page default + adjusted states and
 * the top-bar settings entry).
 *
 * The evidence directory records real Chromium captures of the two fixed
 * product trees (Before `108eebe8`, After `934bba3e`, the origin/main product
 * commit whose product tree equals this evidence-only branch's final head) at
 * 1440x1000 and 320x640. Both reproduction pins are origin/main-reachable.
 * This suite never launches a browser, builds a tree in the repository or
 * writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2031';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');
const SCREENSHOTS_DOC = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCREENSHOTS_DOC_DIR = dirname(SCREENSHOTS_DOC);

const SCRIPT_NAME = 'evidence/plan-2031/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2031/capture.mjs';
const BEFORE_COMMIT = '108eebe897b36d823e141a878645865db4e58a70';
const BEFORE_SHORT = '108eebe8';
const AFTER_PRODUCT_COMMIT = '934bba3eb099e3ee61fd2b2b64793fb302490696';
const AFTER_PRODUCT_SHORT = '934bba3e';
const BEFORE_PRODUCT_TREE_SHA256 =
  '2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02';
const AFTER_PRODUCT_TREE_SHA256 =
  '874e9005d776c1adff7f0ef9606da05a08f233283558f142da5aa17eb0dfc3e1';
const BEFORE_PRODUCT_FILE_COUNT = 178;
const AFTER_PRODUCT_FILE_COUNT = 182;
const PREVIEW_PORT = 4796;
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const HUB_ROUTE = '#/';
const SETTINGS_ROUTE = '#/settings';
const BEFORE_ROOT = '.plan/plan-2031-before';
const AFTER_ROOT = '.plan/plan-2031-after';
const STORAGE_PREFIX = 'playground:v1:settings';

type Phase = 'before' | 'after';
type Scene = 'hub' | 'settings';
type ShotState = 'default' | 'adjusted';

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

interface SoundToggleState {
  readonly exists: boolean;
  readonly pressed: string | null;
  readonly ariaLabel: string | null;
  readonly title: string | null;
  readonly rect: Rect | null;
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

interface ControlsVisible {
  readonly sound: boolean;
  readonly volume: boolean;
  readonly motionReduce: boolean;
}

interface StorageState {
  readonly sound: string | null;
  readonly volume: string | null;
  readonly motion: string | null;
}

interface PageState {
  readonly title: string;
  readonly viewClass: string | null;
  readonly routeErrorTitle: string | null;
  readonly headerEntry: HeaderEntry;
  readonly soundToggle: SoundToggleState;
  readonly settingsPage: SettingsPageState;
  readonly controlsVisible: ControlsVisible | null;
  readonly rootDataMotion: string | null;
  readonly storage: StorageState;
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
  readonly scroll: { readonly y: number; readonly height: number };
  readonly viewport: { readonly width: number; readonly height: number };
}

interface TransitionSnapshot {
  readonly step: string;
  readonly storage: StorageState;
  readonly rootDataMotion: string | null;
  readonly soundTogglePressed: string | null;
  readonly soundChecked: boolean | null;
  readonly soundAriaChecked: string | null;
  readonly volumeValue: string | null;
  readonly volumeDisplay: string | null;
  readonly motionSystemChecked: boolean | null;
  readonly motionReduceChecked: boolean | null;
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: Scene;
  readonly stateId: ShotState;
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly dpr: number;
  readonly locale: string;
  readonly timezone: string;
  readonly state: PageState;
  readonly transitions: readonly TransitionSnapshot[] | null;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
}

interface Comparison {
  readonly kind: 'before-after' | 'state-change';
  readonly scenario: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesDiffer: boolean;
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
  readonly scenes: readonly {
    readonly id: Scene;
    readonly route: string;
    readonly states: readonly ShotState[];
  }[];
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
  readonly stateId: ShotState;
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
    stateId: 'default',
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
    stateId: 'default',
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
    stateId: 'default',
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
    stateId: 'default',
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
    stateId: 'default',
    route: HUB_ROUTE,
    viewportId: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 381100,
    sha256: 'ef9e7d73659976972a4b3cff877026fc0f31781f650f3e2d341ab68f9ec0d5b9',
  },
  {
    file: 'after-settings-default-1440x1000.png',
    phase: 'after',
    scene: 'settings',
    stateId: 'default',
    route: SETTINGS_ROUTE,
    viewportId: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 216593,
    sha256: 'dd0d6ac098fec3e593d01e3bea8d8e00392f7aeb943cb8a9f64ad49719426044',
  },
  {
    file: 'after-settings-adjusted-1440x1000.png',
    phase: 'after',
    scene: 'settings',
    stateId: 'adjusted',
    route: SETTINGS_ROUTE,
    viewportId: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 216595,
    sha256: '9b8ef827ba8f8bea5b1ce8ca31d2eeff08c045787b0fdd3817a487b6086a7401',
  },
  {
    file: 'after-hub-320x640.png',
    phase: 'after',
    scene: 'hub',
    stateId: 'default',
    route: HUB_ROUTE,
    viewportId: '320x640',
    width: 320,
    height: 640,
    bytes: 135874,
    sha256: 'db7d899cc0a4b7e9f50745c5e01b257d8eec43e278be8b3e91c6e132f3728934',
  },
  {
    file: 'after-settings-default-320x640.png',
    phase: 'after',
    scene: 'settings',
    stateId: 'default',
    route: SETTINGS_ROUTE,
    viewportId: '320x640',
    width: 320,
    height: 640,
    bytes: 47942,
    sha256: 'f859f18c6bb1d0fe41f8ea5d6fb86b0e08f7292e578933d87123ef4ffc55eeba',
  },
  {
    file: 'after-settings-adjusted-320x640.png',
    phase: 'after',
    scene: 'settings',
    stateId: 'adjusted',
    route: SETTINGS_ROUTE,
    viewportId: '320x640',
    width: 320,
    height: 640,
    bytes: 47451,
    sha256: 'f27f52dfd02dbee4d3d756ae925dbcff49b42cb76383b567927c4dd67467837f',
  },
];

const EXPECTED_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'capture-report.json',
  'capture.mjs',
].sort();

const EXPECTED_COMPARISONS: readonly {
  readonly kind: Comparison['kind'];
  readonly scenario: string;
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
}[] = [
  {
    kind: 'before-after',
    scenario: 'hub',
    viewportId: '1440x1000',
    beforeFile: 'before-hub-1440x1000.png',
    afterFile: 'after-hub-1440x1000.png',
  },
  {
    kind: 'before-after',
    scenario: 'settings-default',
    viewportId: '1440x1000',
    beforeFile: 'before-settings-1440x1000.png',
    afterFile: 'after-settings-default-1440x1000.png',
  },
  {
    kind: 'state-change',
    scenario: 'settings-adjustment',
    viewportId: '1440x1000',
    beforeFile: 'after-settings-default-1440x1000.png',
    afterFile: 'after-settings-adjusted-1440x1000.png',
  },
  {
    kind: 'before-after',
    scenario: 'hub',
    viewportId: '320x640',
    beforeFile: 'before-hub-320x640.png',
    afterFile: 'after-hub-320x640.png',
  },
  {
    kind: 'before-after',
    scenario: 'settings-default',
    viewportId: '320x640',
    beforeFile: 'before-settings-320x640.png',
    afterFile: 'after-settings-default-320x640.png',
  },
  {
    kind: 'state-change',
    scenario: 'settings-adjustment',
    viewportId: '320x640',
    beforeFile: 'after-settings-default-320x640.png',
    afterFile: 'after-settings-adjusted-320x640.png',
  },
];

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

function expectStorageUntouched(storage: StorageState): void {
  expect(storage).toEqual({ sound: null, volume: null, motion: null });
}

function expectAfterHeaderContract(
  shot: Shot,
  state: ShotState,
): void {
  const entry = shot.state.headerEntry;
  expect(entry.exists).toBe(true);
  expect(entry.tagName).toBe('A');
  expect(entry.href).toBe(SETTINGS_ROUTE);
  expect(entry.accessibleName).toBe('设置');
  expect(entry.inNav).toBe(true);
  expect(entry.visible).toBe(true);
  expectRectAtLeast44(entry.rect, 'top-bar settings entry');
  expect(entry.rect?.left ?? -1).toBeGreaterThanOrEqual(-0.5);
  expect(entry.rect?.right ?? 9999).toBeLessThanOrEqual(shot.viewport.width + 0.5);
  const toggle = shot.state.soundToggle;
  expect(toggle.exists).toBe(true);
  if (state === 'default') {
    expect(toggle.pressed).toBe('true');
    expect(toggle.ariaLabel).toBe('关闭音效');
    expect(toggle.title).toBe('关闭音效');
  } else {
    expect(toggle.pressed).toBe('false');
    expect(toggle.ariaLabel).toBe('开启音效');
    expect(toggle.title).toBe('开启音效');
  }
}

describe('evidence/plan-2031 files and README contract', () => {
  it('contains only the README, capture script, report and ten PNGs', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(EXPECTED_FILES);
  });

  it('documents both fixed commits, provenance, capture environment and recapture commands', () => {
    for (const expected of [
      'yeahdongcn-mk2/playground#2031',
      'agent/plan-2031-t1',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_PRODUCT_FILE_COUNT),
      String(AFTER_PRODUCT_FILE_COUNT),
      CAPTURE_COMMAND,
      `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C ${AFTER_ROOT}`,
      `mkdir -p ${BEFORE_ROOT} ${AFTER_ROOT}`,
      'npm run deps:worktree',
      'capture.mjs',
      'capture-report.json',
      HUB_ROUTE,
      SETTINGS_ROUTE,
      '1440×1000',
      '320×640',
      IMAGE_DIGEST,
      'no-preference',
      'zh-CN',
      'UTC',
      '不是 mockup',
      '真实 Chromium',
      'data-testid="enter-settings"',
      'data-testid="settings-page"',
      'html[data-motion]',
      '音量',
      '动画',
      '音效',
      'playground:v1:settings.volume',
      'scrollY=317',
      'ArrowRight',
    ]) {
      expect(README, `README missing ${expected}`).toContain(expected);
    }
    expect(README).toContain(`npm run screenshots:container -- ${SCRIPT_NAME}`);
    expect(README).not.toContain('verify-url');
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
    const tableRows = README.split(/\r?\n/)
      .filter((line) => line.trimStart().startsWith('|'))
      .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
      .filter(
        (cells) =>
          cells.length === 6 &&
          cells[0]?.startsWith('`') === true &&
          cells[0].endsWith('.png`'),
      );
    expect(tableRows.map((cells) => cells[0]).sort()).toEqual(
      SHOTS.map((shot) => `\`${shot.file}\``).sort(),
    );
    for (const shot of SHOTS) {
      const rows = tableRows.filter((cells) => cells[0] === `\`${shot.file}\``);
      expect(rows, `${shot.file} README table row`).toHaveLength(1);
      const cells = rows[0] ?? [];
      expect(cells, `${shot.file} README table columns`).toHaveLength(6);
      expect(cells[0]).toBe(`\`${shot.file}\``);
      expect(cells[1]).toBe(shot.phase === 'before' ? 'Before' : 'After');
      expect(cells[2], `${shot.file} scene in README row`).toBe(
        shot.scene === 'hub'
          ? '大厅'
          : shot.phase === 'before'
            ? '设置路由（未找到页）'
            : shot.stateId === 'default'
              ? '设置页默认态'
              : '设置页调整后状态',
      );
      expect(cells[3]).toBe(`${String(shot.width)}×${String(shot.height)}`);
      expect(cells[4], `${shot.file} bytes in README row`).toBe(
        String(shot.bytes),
      );
      expect(cells[5], `${shot.file} sha256 in README row`).toBe(
        `\`${shot.sha256}\``,
      );
    }
  });

  it('pins Before and After to origin/main-reachable commits', () => {
    const pins = extractEvidenceReproPins(README);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
    ]);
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
      const temp = mkdtempSync(join(tmpdir(), 'plan-2031-'));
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
      '## 设置页默认态与调整后状态 Before/After 来源（Issue #2031 / 子任务 t2）';
    expect(SCREENSHOTS_DOC_TEXT).toContain(heading);
    const sectionStart = SCREENSHOTS_DOC_TEXT.indexOf(heading);
    const nextHeading = SCREENSHOTS_DOC_TEXT.indexOf('\n## ', sectionStart + 1);
    const section = SCREENSHOTS_DOC_TEXT.slice(
      sectionStart,
      nextHeading === -1 ? undefined : nextHeading,
    );
    for (const expected of [
      '本节只索引',
      '[`evidence/plan-2031/`](../../evidence/plan-2031/README.md)',
      '../../evidence/plan-2031/capture-report.json',
      'tests/unit/evidence-plan-2031.test.ts',
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      `git archive ${BEFORE_SHORT} | tar -x -C ${BEFORE_ROOT}`,
      `git archive ${AFTER_PRODUCT_SHORT} | tar -x -C ${AFTER_ROOT}`,
      `mkdir -p ${BEFORE_ROOT} ${AFTER_ROOT}`,
      CAPTURE_COMMAND,
      '1440×1000',
      '320×640',
      '不是 mockup',
      '默认态',
      '调整后',
      '音量 50',
      '始终减弱',
      '音效关闭',
    ]) {
      expect(section, `screenshot docs section missing ${expected}`).toContain(
        expected,
      );
    }
    for (const match of section.matchAll(/\]\(([^)]+)\)/g)) {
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
        existsSync(resolve(SCREENSHOTS_DOC_DIR, clean)),
        `screenshot docs link is missing: ${target}`,
      ).toBe(true);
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

describe('evidence/plan-2031 capture report contract', () => {
  it('pins the issue, subtask, fixed commits, product-tree provenance and environment', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe('yeahdongcn-mk2/playground#2031');
    expect(REPORT.subtask).toBe('t2');
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(REPORT.baselineCommit).toBe(BEFORE_COMMIT);
    expect(REPORT.baselineShort).toBe(BEFORE_SHORT);
    expect(REPORT.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(REPORT.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(REPORT).not.toHaveProperty('pullRequest');
    expect(REPORT.provenance).toEqual({
      before: {
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        root: BEFORE_ROOT,
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        short: AFTER_PRODUCT_SHORT,
        root: AFTER_ROOT,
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
      reducedMotion: 'no-preference',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(REPORT.scenes).toEqual([
      { id: 'hub', route: HUB_ROUTE, states: ['default'] },
      {
        id: 'settings',
        route: SETTINGS_ROUTE,
        states: ['default', 'adjusted'],
      },
    ]);
    expect(REPORT.viewports).toEqual([
      { id: '1440x1000', width: 1440, height: 1000 },
      { id: '320x640', width: 320, height: 640 },
    ]);
  });

  it('verifies every PNG artifact against report bytes, dimensions, sha256 and page state', () => {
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
      expect(shot.stateId).toBe(expected.stateId);
      expect(shot.route).toBe(expected.route);
      expect(shot.viewport).toEqual({
        width: expected.width,
        height: expected.height,
      });
      expect(shot.viewportId).toBe(expected.viewportId);
      expect(shot.theme).toBe('dark');
      expect(shot.reducedMotion).toBe('no-preference');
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
      const names = shot.assertions.map((assertion) => assertion.name);
      for (const required of [
        'PNG dimensions equal the named viewport',
        'document has no horizontal scroll',
        'page emitted no pageerror',
        'page emitted no console.error',
        'page made no fetch, XHR or WebSocket requests',
      ]) {
        expect(names, `${expected.file} assertion ${required}`).toContain(
          required,
        );
      }
      expect(shot.state.viewport).toEqual({
        width: expected.width,
        height: expected.height,
      });
      expectNoHorizontalOverflow(shot.state);
      expect(shot.state.title).toContain('Playground Arcade');
    }
  });

  it('asserts the baseline has no settings entry or page, shows the not-found route and keeps defaults untouched', () => {
    const beforeShots = REPORT.screenshots.filter(
      (candidate) => candidate.phase === 'before',
    );
    expect(beforeShots).toHaveLength(4);
    for (const shot of beforeShots) {
      const state = shot.state;
      expect(state.headerEntry.exists).toBe(false);
      expect(state.headerEntry.rect).toBeNull();
      expect(state.headerEntry.visible).toBe(false);
      expect(state.settingsPage.exists).toBe(false);
      expect(state.rootDataMotion).toBeNull();
      expect(state.controlsVisible).toBeNull();
      expect(shot.transitions).toBeNull();
      expectStorageUntouched(state.storage);
      expect(state.soundToggle.exists).toBe(true);
      expect(state.soundToggle.pressed).toBe('true');
      expect(state.soundToggle.ariaLabel).toBe('关闭音效');
      if (shot.scene === 'hub') {
        expect(state.viewClass).toBe('view');
        expect(state.routeErrorTitle).toBeNull();
      } else {
        expect(state.routeErrorTitle).toBe('没有找到这个页面');
        expect(state.viewClass).toBe('view view--game');
        expect(state.title).toContain('没有找到这个页面');
      }
    }
  });

  it('asserts the After top-bar settings entry, 44px target and visible name at both viewports', () => {
    const afterShots = REPORT.screenshots.filter(
      (candidate) => candidate.phase === 'after',
    );
    expect(afterShots).toHaveLength(6);
    for (const shot of afterShots) {
      expectAfterHeaderContract(shot, shot.stateId);
      expect(shot.state.rootDataMotion).toBe(
        shot.stateId === 'adjusted' ? 'reduce' : 'system',
      );
      if (shot.scene === 'hub') {
        expect(shot.state.settingsPage.exists).toBe(false);
        expect(shot.state.routeErrorTitle).toBeNull();
        expect(shot.state.viewClass).toBe('view');
        expect(shot.state.controlsVisible).toBeNull();
        expect(shot.transitions).toBeNull();
        expectStorageUntouched(shot.state.storage);
      }
    }
  });

  it('asserts the After settings default state renders contract defaults, labels, 44px targets and untouched storage', () => {
    const shots = REPORT.screenshots.filter(
      (candidate) =>
        candidate.phase === 'after' &&
        candidate.scene === 'settings' &&
        candidate.stateId === 'default',
    );
    expect(shots).toHaveLength(2);
    for (const shot of shots) {
      const page = shot.state.settingsPage;
      expect(page.exists).toBe(true);
      expect(page.tagName).toBe('SECTION');
      expect(page.h1).toBe('设置');
      expect(page.homeHref).toBe('#/');
      expect(page.homeText).toBe('返回大厅');
      expect(shot.state.routeErrorTitle).toBeNull();
      expect(shot.state.viewClass).toBe('view view--settings');
      expectRectAtLeast44(page.homeRect, '返回大厅 link');
      expectRectAtLeast44(page.sound?.rect ?? null, 'sound control');
      expectRectAtLeast44(page.volume?.rect ?? null, 'volume control');
      expectRectAtLeast44(page.motionSystem?.rect ?? null, 'motion system control');
      expectRectAtLeast44(page.motionReduce?.rect ?? null, 'motion reduce control');
      expect(page.sound).toMatchObject({
        checked: true,
        ariaChecked: 'true',
        label: '音效',
      });
      expect(page.volume).toMatchObject({
        type: 'range',
        value: '100',
        min: '0',
        max: '100',
        step: '1',
        display: '100',
        label: '音量',
      });
      expect(page.motionSystem).toMatchObject({
        checked: true,
        ariaChecked: 'true',
        label: '跟随系统',
      });
      expect(page.motionReduce).toMatchObject({
        checked: false,
        ariaChecked: 'false',
        label: '始终减弱',
      });
      expect(shot.state.controlsVisible).toEqual({
        sound: true,
        volume: true,
        motionReduce: true,
      });
      expect(shot.state.rootDataMotion).toBe('system');
      expectStorageUntouched(shot.state.storage);
      expect(shot.transitions).toBeNull();
      if (shot.viewport.width === 320) {
        expect(shot.state.scroll.y).toBeGreaterThan(0);
      } else {
        expect(shot.state.scroll.y).toBe(0);
      }
    }
  });

  it('asserts the After settings adjusted state shows volume 50 / motion reduce / sound off, persisted storage and the root data-motion transition', () => {
    const shots = REPORT.screenshots.filter(
      (candidate) =>
        candidate.phase === 'after' &&
        candidate.scene === 'settings' &&
        candidate.stateId === 'adjusted',
    );
    expect(shots).toHaveLength(2);
    const expectedSnapshots = [
      {
        step: 'default',
        storage: { sound: null, volume: null, motion: null },
        rootDataMotion: 'system',
        soundTogglePressed: 'true',
        soundChecked: true,
        soundAriaChecked: 'true',
        volumeValue: '100',
        volumeDisplay: '100',
        motionSystemChecked: true,
        motionReduceChecked: false,
      },
      {
        step: 'volume-50',
        storage: { sound: null, volume: '50', motion: null },
        rootDataMotion: 'system',
        soundTogglePressed: 'true',
        soundChecked: true,
        soundAriaChecked: 'true',
        volumeValue: '50',
        volumeDisplay: '50',
        motionSystemChecked: true,
        motionReduceChecked: false,
      },
      {
        step: 'motion-reduce',
        storage: { sound: null, volume: '50', motion: 'reduce' },
        rootDataMotion: 'reduce',
        soundTogglePressed: 'true',
        soundChecked: true,
        soundAriaChecked: 'true',
        volumeValue: '50',
        volumeDisplay: '50',
        motionSystemChecked: false,
        motionReduceChecked: true,
      },
      {
        step: 'sound-off',
        storage: { sound: 'off', volume: '50', motion: 'reduce' },
        rootDataMotion: 'reduce',
        soundTogglePressed: 'false',
        soundChecked: false,
        soundAriaChecked: 'false',
        volumeValue: '50',
        volumeDisplay: '50',
        motionSystemChecked: false,
        motionReduceChecked: true,
      },
    ];
    for (const shot of shots) {
      const page = shot.state.settingsPage;
      expect(page.exists).toBe(true);
      expect(page.tagName).toBe('SECTION');
      expect(page.h1).toBe('设置');
      expect(page.homeHref).toBe('#/');
      expect(page.homeText).toBe('返回大厅');
      expect(shot.state.routeErrorTitle).toBeNull();
      expect(shot.state.viewClass).toBe('view view--settings');
      expectRectAtLeast44(page.homeRect, '返回大厅 link');
      expectRectAtLeast44(page.sound?.rect ?? null, 'sound control');
      expectRectAtLeast44(page.volume?.rect ?? null, 'volume control');
      expectRectAtLeast44(page.motionSystem?.rect ?? null, 'motion system control');
      expectRectAtLeast44(page.motionReduce?.rect ?? null, 'motion reduce control');
      expect(page.sound).toMatchObject({
        checked: false,
        ariaChecked: 'false',
        label: '音效',
      });
      expect(page.volume).toMatchObject({
        type: 'range',
        value: '50',
        min: '0',
        max: '100',
        step: '1',
        display: '50',
        label: '音量',
      });
      expect(page.motionSystem).toMatchObject({
        checked: false,
        ariaChecked: 'false',
        label: '跟随系统',
      });
      expect(page.motionReduce).toMatchObject({
        checked: true,
        ariaChecked: 'true',
        label: '始终减弱',
      });
      expect(shot.state.controlsVisible).toEqual({
        sound: true,
        volume: true,
        motionReduce: true,
      });
      expect(shot.state.storage).toEqual({
        sound: 'off',
        volume: '50',
        motion: 'reduce',
      });
      expect(shot.state.rootDataMotion).toBe('reduce');
      expect(shot.state.soundToggle.pressed).toBe('false');
      expect(shot.state.soundToggle.ariaLabel).toBe('开启音效');
      expect(shot.state.soundToggle.title).toBe('开启音效');
      expect(shot.transitions).toEqual(expectedSnapshots);
      if (shot.viewport.width === 320) {
        expect(shot.state.scroll.y).toBeGreaterThan(0);
      } else {
        expect(shot.state.scroll.y).toBe(0);
      }
    }
  });

  it('proves every same-scenario Before/After pair and default-to-adjusted pair has different screenshot bytes', () => {
    expect(REPORT.comparisons).toHaveLength(EXPECTED_COMPARISONS.length);
    const byFile = new Map(SHOTS.map((shot) => [shot.file, shot]));
    for (const [index, expected] of EXPECTED_COMPARISONS.entries()) {
      const item = REPORT.comparisons[index];
      expect(item, `comparison ${String(index)}`).toBeDefined();
      if (item === undefined) {
        continue;
      }
      expect(item.kind).toBe(expected.kind);
      expect(item.scenario).toBe(expected.scenario);
      expect(item.viewportId).toBe(expected.viewportId);
      expect(item.beforeFile).toBe(expected.beforeFile);
      expect(item.afterFile).toBe(expected.afterFile);
      const beforeShot = byFile.get(expected.beforeFile);
      const afterShot = byFile.get(expected.afterFile);
      expect(beforeShot, `comparison before ${expected.beforeFile}`).toBeDefined();
      expect(afterShot, `comparison after ${expected.afterFile}`).toBeDefined();
      expect(item.beforeSha256).toBe(beforeShot?.sha256);
      expect(item.afterSha256).toBe(afterShot?.sha256);
      expect(item.viewport).toEqual({
        width: beforeShot?.width,
        height: beforeShot?.height,
      });
      expect(Object.keys(item).sort()).toEqual([
        'afterFile',
        'afterSha256',
        'beforeFile',
        'beforeSha256',
        'bytesDiffer',
        'kind',
        'scenario',
        'viewport',
        'viewportId',
      ]);
      expect(item.bytesDiffer).toBe(true);
      expect(item.beforeSha256).not.toBe(item.afterSha256);
      expect(item.beforeFile).not.toBe(item.afterFile);
    }
  });

  it('requires every report-level assertion to pass', () => {
    expect(REPORT.assertions.map((assertion) => assertion.name)).toEqual([
      'all ten screenshots pass their per-shot DOM, layout, state and touch-target assertions',
      'every Before / After pair has different screenshot bytes',
      'the adjusted settings state has different screenshot bytes from the default state at both viewports',
    ]);
    expect(REPORT.assertions.every((assertion) => assertion.pass)).toBe(true);
  });
});

describe('evidence/plan-2031 capture script guards', () => {
  it(
    'declares only the fixed desktop target and its preview port',
    () => {
      const result = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--print-capture-targets'],
        {
          cwd: ROOT,
          encoding: 'utf8',
          timeout: 60_000,
          env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
        },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        script: SCRIPT_NAME,
        targets: ['desktop'],
        previewPort: PREVIEW_PORT,
      });
    },
    90_000,
  );

  it('pins both product trees, reads real DOM, drives real controls and never mocks', () => {
    for (const expected of [
      SCRIPT_NAME,
      EVIDENCE_DIR,
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_PRODUCT_FILE_COUNT),
      String(AFTER_PRODUCT_FILE_COUNT),
      BEFORE_ROOT,
      AFTER_ROOT,
      '4796',
      HUB_ROUTE,
      SETTINGS_ROUTE,
      '1440',
      '1000',
      '320',
      '640',
      'data-testid="enter-settings"',
      'data-testid="sound-toggle"',
      'data-testid="settings-page"',
      'settings-motion-system',
      'settings-motion-reduce',
      'settings-sound',
      'settings-sound-input',
      'settings-volume',
      'settings-volume-value',
      'settings-home',
      'data-motion',
      'no-preference',
      'ArrowRight',
      'scrollControlsIntoView',
      STORAGE_PREFIX,
      'settings.sound',
      'settings.volume',
      'settings.motion',
      'computeProductTreeDigest',
      'createDesktopContext',
      'settleCapturePaint',
      'captureStableBytes',
      'writeFileAtomically',
      'launchCaptureBrowser',
      'VITE_ENTRY',
      'afterProductCommit',
      'reducedMotion',
      'fetch',
      'websocket',
      'transitions',
    ]) {
      expect(CAPTURE_SOURCE, expected).toContain(expected);
    }
    expect(CAPTURE_SOURCE).not.toContain('PLACEHOLDER');
    expect(CAPTURE_SOURCE).not.toContain('verify-url');
    expect(CAPTURE_SOURCE).not.toContain('page.route(');
    expect(CAPTURE_SOURCE).not.toContain('setContent(');
  });
});
