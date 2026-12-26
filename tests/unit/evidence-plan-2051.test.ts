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
 * Read-only structural guard for `evidence/plan-2051/`, the Before / After
 * evidence for Issue #2051 task t1 (PR #2050).
 *
 * PR #2050 changes `src/app/app.ts` to mirror the effective motion value on
 * `<html data-motion>` and to recompute `GameServices.reduceMotion` at every
 * game mount. The evidence directory records the real Chromium runtime values
 * for the 2x2 matrix (`settings.motion` = system/reduce x
 * `prefers-reduced-motion` = false/true) on the fixed PR base 0e006f40 and the
 * fixed main-reachable PR #2050 squash commit aee4b9e6 (product tree identical
 * to the historical PR branch head f346b3df, kept only as provenance), plus
 * same-scenario screenshots that are byte-identical because the change has no
 * visible visual difference. This suite never launches a browser, builds or
 * writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2051';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-2051/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2051/capture.mjs';
const BEFORE_COMMIT = '0e006f4002e3e7e6ec5835c93c51b0a6a646a45f';
const BEFORE_SHORT = '0e006f40';
// PR #2050 merged as the origin/main squash commit aee4b9e6; its product tree
// digest equals the historical PR branch head f346b3df. Both reproduction pins
// must stay reachable from origin/main, while the historical head is provenance
// only and must never appear in a git archive reproduction command.
const AFTER_PRODUCT_COMMIT = 'aee4b9e655d8bb531f1052573a5d05ef568d98dc';
const AFTER_PRODUCT_SHORT = 'aee4b9e6';
const HISTORICAL_AFTER_PRODUCT_COMMIT =
  'f346b3dfaa48941e2d448fc3ee8616fa365a2dfe';
const BEFORE_PRODUCT_TREE_SHA256 =
  'c2c0b93dd6a17b3533fe95856b95cbf54b8e29d645917ec2cbe3be957a3908a2';
const AFTER_PRODUCT_TREE_SHA256 =
  '9dc19d442a80f618f61ce5ffedde89566ae9d46c62592254e325fc31e0d992f1';
const PRODUCT_FILE_COUNT = 180;
const BEFORE_APP_TS_SHA256 =
  'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de';
const AFTER_APP_TS_SHA256 =
  '64e9a571af108e2a98ddb81d4a0e8415d33d81bedf740b51fe6e33b6e1306bf2';
const ZHEN_SHA_VIEW_SHA256 =
  '48d1a4b2d9531d5fa5ac235d3f3401b3e52bbaa9ac84fce9cf2f9c98353273ed';
const MOTION_SETTING_KEY = 'playground:v1:settings.motion';
const MATRIX_ROUTE = '#/games/zhen-sha?debug=1';
const HUB_ROUTE = '#/';
const PREVIEW_PORT = 4790;

type Phase = 'before' | 'after';
type MotionSetting = 'system' | 'reduce';
type Scenario = 'hub' | 'game';

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface Provenance {
  readonly commit: string;
  readonly short: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly appTsSha256: string;
  readonly zhenShaViewSha256: string;
}

interface MatrixExpected {
  readonly rootDataMotion: string | null;
  readonly tutorialHintDataMotion: string;
  readonly mountReduceMotion: boolean;
}

interface MatrixRow {
  readonly phase: Phase;
  readonly route: string;
  readonly settingsMotion: MotionSetting;
  readonly systemReduced: boolean;
  readonly rootDataMotion: string | null;
  readonly tutorialHintDataMotion: string | null;
  readonly matchMediaMatches: boolean;
  readonly storedMotion: string | null;
  readonly gameStatus: string | null;
  readonly mountReduceMotion: boolean | null;
  readonly expected: MatrixExpected;
  readonly assertions: readonly Assertion[];
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly route: string;
  readonly settingsMotion: MotionSetting;
  readonly systemReduced: boolean;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly theme: string;
  readonly reducedMotion: string;
  readonly rootDataMotion: string | null;
  readonly tutorialHintDataMotion: string | null;
  readonly matchMediaMatches: boolean;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
}

interface ScenarioComparison {
  readonly scenario: Scenario;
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
  readonly pullRequest: number;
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
    readonly browserVersion: string;
    readonly theme: string;
    readonly locale: string;
    readonly timezone: string;
    readonly deviceScaleFactor: number;
  };
  readonly scenario: {
    readonly matrixRoute: string;
    readonly hubRoute: string;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly theme: string;
    readonly locale: string;
    readonly timezone: string;
    readonly deviceScaleFactor: number;
    readonly motionSettingKey: string;
    readonly motionSettings: readonly string[];
    readonly systemReducedValues: readonly boolean[];
    readonly mountReduceMotionObservation: string;
    readonly visibleVisualDifference: boolean;
    readonly visibleVisualDifferenceNote: string;
  };
  readonly matrix: readonly MatrixRow[];
  readonly screenshots: readonly Shot[];
  readonly comparison: {
    readonly scenarios: readonly ScenarioComparison[];
    readonly bytesIdentical: boolean;
    readonly visibleVisualDifference: boolean;
    readonly note: string;
  };
  readonly assertions: readonly Assertion[];
}

interface ExpectedShot {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly route: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly rootDataMotion: string | null;
  readonly tutorialHintDataMotion: string | null;
}

const SHOTS: readonly ExpectedShot[] = [
  {
    file: 'before-hub-1440x1000.png',
    phase: 'before',
    scenario: 'hub',
    route: HUB_ROUTE,
    bytes: 387580,
    sha256: '1e713b616442e949a1ecbc760b29b1ec371781ce1600ffc3f4abff1e3b462175',
    rootDataMotion: null,
    tutorialHintDataMotion: null,
  },
  {
    file: 'before-game-1440x1000.png',
    phase: 'before',
    scenario: 'game',
    route: MATRIX_ROUTE,
    bytes: 548522,
    sha256: 'ada74dcb2e0b82bf0c3dd2652eac2dbcd1ae41990736a38f8b5c7649d7d3ac47',
    rootDataMotion: null,
    tutorialHintDataMotion: 'static',
  },
  {
    file: 'after-hub-1440x1000.png',
    phase: 'after',
    scenario: 'hub',
    route: HUB_ROUTE,
    bytes: 387580,
    sha256: '1e713b616442e949a1ecbc760b29b1ec371781ce1600ffc3f4abff1e3b462175',
    rootDataMotion: 'reduce',
    tutorialHintDataMotion: null,
  },
  {
    file: 'after-game-1440x1000.png',
    phase: 'after',
    scenario: 'game',
    route: MATRIX_ROUTE,
    bytes: 548522,
    sha256: 'ada74dcb2e0b82bf0c3dd2652eac2dbcd1ae41990736a38f8b5c7649d7d3ac47',
    rootDataMotion: 'reduce',
    tutorialHintDataMotion: 'static',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'before-game-1440x1000.png',
  'before-hub-1440x1000.png',
  'after-game-1440x1000.png',
  'after-hub-1440x1000.png',
  'capture-report.json',
  'capture.mjs',
].sort();

const PHASES: readonly Phase[] = ['before', 'after'];
const SETTINGS_MOTIONS: readonly MotionSetting[] = ['system', 'reduce'];
const SYSTEM_REDUCED_VALUES: readonly boolean[] = [false, true];

const readText = (path: string): string => readFileSync(path, 'utf8');
const sha256 = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

function readPng(buffer: Buffer): { width: number; height: number } {
  expect(
    buffer.subarray(0, 8).toString('hex'),
    'PNG signature',
  ).toBe('89504e470d0a1a0a');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function expectedRow(
  phase: Phase,
  settingsMotion: MotionSetting,
  systemReduced: boolean,
): MatrixExpected {
  const effective = settingsMotion === 'reduce' || systemReduced;
  if (phase === 'before') {
    return {
      rootDataMotion: null,
      tutorialHintDataMotion: systemReduced ? 'static' : 'animated',
      mountReduceMotion: systemReduced,
    };
  }
  return {
    rootDataMotion: effective ? 'reduce' : 'system',
    tutorialHintDataMotion: effective ? 'static' : 'animated',
    mountReduceMotion: effective,
  };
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

const README = readText(README_PATH);
const REPORT = JSON.parse(readText(REPORT_PATH)) as Report;
const CAPTURE_SOURCE = readText(SCRIPT_PATH);

describe('evidence/plan-2051 files and README contract', () => {
  it('contains only the README, capture script, report and four PNGs', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(EXPECTED_FILES);
  });

  it('documents both fixed commits, product-tree provenance, matrix, no visible difference and recapture commands', () => {
    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      HISTORICAL_AFTER_PRODUCT_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(PRODUCT_FILE_COUNT),
      BEFORE_APP_TS_SHA256,
      AFTER_APP_TS_SHA256,
      ZHEN_SHA_VIEW_SHA256,
      CAPTURE_COMMAND,
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2051-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2051-after`,
      'npm run deps:worktree',
      'mkdir -p .plan/plan-2051-before .plan/plan-2051-after',
      'capture.mjs',
      'capture-report.json',
      MATRIX_ROUTE,
      HUB_ROUTE,
      MOTION_SETTING_KEY,
      'GameServices.reduceMotion',
      'document.documentElement.dataset.motion',
      '无（缺失）',
      '没有可见的视觉差异',
      '逐字节一致',
      'mockup',
      '不是视觉设计改动',
    ]) {
      expect(README, `README missing ${expected}`).toContain(expected);
    }

    for (const settingsMotion of SETTINGS_MOTIONS) {
      for (const systemReduced of SYSTEM_REDUCED_VALUES) {
        const before = expectedRow('before', settingsMotion, systemReduced);
        const after = expectedRow('after', settingsMotion, systemReduced);
        const row =
          `| \`${settingsMotion}\` | \`${String(systemReduced)}\` | ` +
          `无（缺失） | \`${String(before.mountReduceMotion)}\` | ` +
          `\`${after.rootDataMotion ?? 'none'}\` | ` +
          `\`${String(after.mountReduceMotion)}\` |`;
        expect(
          README,
          `README matrix row for ${settingsMotion}/${String(systemReduced)}`,
        ).toContain(row);
      }
    }
  });

  it('links only existing relative paths and every committed PNG', () => {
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

  it('pins both Before and After to main-reachable commits and keeps the historical head out of git archive', () => {
    const archivePins = extractEvidenceReproPins(README);
    expect(archivePins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
    ]);
    // The historical PR branch head is documented as provenance only; every
    // reproduction recipe must expand the main-reachable commits instead.
    expect(
      README,
      'README keeps the historical PR branch head as provenance',
    ).toContain(HISTORICAL_AFTER_PRODUCT_COMMIT);
    expect(
      README,
      'historical PR branch head is not a git archive reproduction pin',
    ).not.toContain(`git archive ${HISTORICAL_AFTER_PRODUCT_COMMIT}`);
    const archiveCommands = [
      ...README.matchAll(/git[ \t]+archive[ \t]+(["']?)([0-9a-fA-F]{7,40})\1/g),
    ].map((match) => match[2]?.toLowerCase());
    expect(archiveCommands).not.toContain(HISTORICAL_AFTER_PRODUCT_COMMIT);
    // Both the Before baseline and the main-reachable #2050 squash commit are
    // ancestors of origin/main, so a clean clone can expand either tree with
    // the documented git archive recipe. `unknown` (shallow / missing history)
    // is skipped; an unreachable pin throws inside the helper.
    const summary = assertEvidenceReproPinsReachable(archivePins, {
      root: ROOT,
    });
    expect(summary.checked.length + summary.skipped.length).toBe(
      archivePins.length,
    );
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  }, 30_000);

  it('reproduces both pinned product trees from their fixed commits when history is available', () => {
    const cases = [
      {
        commit: BEFORE_COMMIT,
        digest: BEFORE_PRODUCT_TREE_SHA256,
        appTsSha256: BEFORE_APP_TS_SHA256,
      },
      {
        commit: AFTER_PRODUCT_COMMIT,
        digest: AFTER_PRODUCT_TREE_SHA256,
        appTsSha256: AFTER_APP_TS_SHA256,
      },
    ];
    for (const item of cases) {
      if (!gitCommitObjectAvailable(item.commit)) {
        // Shallow / partial clones may not contain the commit object; the
        // structural pins above still guard the recorded constants.
        continue;
      }
      const temp = mkdtempSync(join(tmpdir(), 'plan-2051-'));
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
        expect(Object.keys(tree.files)).toHaveLength(PRODUCT_FILE_COUNT);
        expect(
          sha256(readFileSync(join(temp, 'src', 'app', 'app.ts'))),
          `${item.commit} src/app/app.ts sha256`,
        ).toBe(item.appTsSha256);
        expect(
          sha256(
            readFileSync(
              join(temp, 'src', 'games', 'zhen-sha', 'zhen-sha-view.ts'),
            ),
          ),
          `${item.commit} zhen-sha-view.ts sha256`,
        ).toBe(ZHEN_SHA_VIEW_SHA256);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }
  }, 120_000);
});

describe('evidence/plan-2051 capture report contract', () => {
  it('pins the issue, PR, fixed commits, product-tree provenance and capture command', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe('yeahdongcn-mk2/playground#2051');
    expect(REPORT.subtask).toBe('t1');
    expect(REPORT.pullRequest).toBe(2050);
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(REPORT.baselineCommit).toBe(BEFORE_COMMIT);
    expect(REPORT.baselineShort).toBe(BEFORE_SHORT);
    expect(REPORT.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(REPORT.afterProductShort).toBe(AFTER_PRODUCT_SHORT);

    for (const [phase, commit, short, digest, appTsSha256] of [
      [
        'before',
        BEFORE_COMMIT,
        BEFORE_SHORT,
        BEFORE_PRODUCT_TREE_SHA256,
        BEFORE_APP_TS_SHA256,
      ],
      [
        'after',
        AFTER_PRODUCT_COMMIT,
        AFTER_PRODUCT_SHORT,
        AFTER_PRODUCT_TREE_SHA256,
        AFTER_APP_TS_SHA256,
      ],
    ] as const) {
      const provenance =
        phase === 'before' ? REPORT.provenance.before : REPORT.provenance.after;
      expect(provenance.commit, `${phase} provenance commit`).toBe(commit);
      expect(provenance.short, `${phase} provenance short`).toBe(short);
      expect(provenance.root, `${phase} provenance root`).toBe(
        `.plan/plan-2051-${phase}`,
      );
      expect(provenance.productTreeSha256).toBe(digest);
      expect(provenance.fileCount).toBe(PRODUCT_FILE_COUNT);
      expect(provenance.appTsSha256).toBe(appTsSha256);
      expect(provenance.zhenShaViewSha256).toBe(ZHEN_SHA_VIEW_SHA256);
    }
  });

  it('records the fixed container capture environment and scenario contract', () => {
    expect(REPORT.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest:
        'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f',
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      locale: 'zh-CN',
      timezone: 'UTC',
      deviceScaleFactor: 1,
    });
    expect(REPORT.scenario).toMatchObject({
      matrixRoute: MATRIX_ROUTE,
      hubRoute: HUB_ROUTE,
      viewport: { width: 1440, height: 1000 },
      theme: 'dark',
      locale: 'zh-CN',
      timezone: 'UTC',
      deviceScaleFactor: 1,
      motionSettingKey: MOTION_SETTING_KEY,
      motionSettings: ['system', 'reduce'],
      systemReducedValues: [false, true],
      visibleVisualDifference: false,
    });
    expect(REPORT.scenario.mountReduceMotionObservation).toContain(
      'tutorial-hint',
    );
    expect(REPORT.scenario.mountReduceMotionObservation).toContain(
      'services.reduceMotion',
    );
    expect(REPORT.scenario.visibleVisualDifferenceNote).toContain(
      'byte-identical',
    );
    expect(REPORT.comparison.bytesIdentical).toBe(true);
    expect(REPORT.comparison.visibleVisualDifference).toBe(false);
  });

  it('records the full 2x2 Before / After motion matrix with observed values and passing assertions', () => {
    expect(REPORT.matrix).toHaveLength(8);
    for (const phase of PHASES) {
      for (const settingsMotion of SETTINGS_MOTIONS) {
        for (const systemReduced of SYSTEM_REDUCED_VALUES) {
          const row = REPORT.matrix.find(
            (candidate) =>
              candidate.phase === phase &&
              candidate.settingsMotion === settingsMotion &&
              candidate.systemReduced === systemReduced,
          );
          expect(
            row,
            `${phase} ${settingsMotion} ${String(systemReduced)} row`,
          ).toBeDefined();
          if (row === undefined) {
            continue;
          }
          const expected = expectedRow(phase, settingsMotion, systemReduced);
          expect(row.route).toBe(MATRIX_ROUTE);
          expect(row.rootDataMotion).toBe(expected.rootDataMotion);
          expect(row.tutorialHintDataMotion).toBe(
            expected.tutorialHintDataMotion,
          );
          expect(row.mountReduceMotion).toBe(expected.mountReduceMotion);
          expect(row.matchMediaMatches).toBe(systemReduced);
          expect(row.storedMotion).toBe(settingsMotion);
          expect(row.expected).toEqual(expected);
          expect(row.assertions.length).toBeGreaterThan(0);
          expect(
            row.assertions.every((assertion) => assertion.pass),
            `${phase} ${settingsMotion} ${String(systemReduced)} assertions`,
          ).toBe(true);
        }
      }
    }
  });

  it('verifies every PNG artifact against report bytes, dimensions and sha256', () => {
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
      expect(shot.scenario).toBe(expected.scenario);
      expect(shot.route).toBe(expected.route);
      expect(shot.settingsMotion).toBe('system');
      expect(shot.systemReduced).toBe(true);
      expect(shot.viewport).toEqual({ width: 1440, height: 1000 });
      expect(shot.theme).toBe('dark');
      expect(shot.reducedMotion).toBe('reduce');
      expect(shot.rootDataMotion).toBe(expected.rootDataMotion);
      expect(shot.tutorialHintDataMotion).toBe(
        expected.tutorialHintDataMotion,
      );
      expect(shot.matchMediaMatches).toBe(true);
      expect(shot.png).toEqual({ width: 1440, height: 1000 });
      expect(readPng(buffer)).toEqual({ width: 1440, height: 1000 });
      expect(buffer.length, `${expected.file} bytes`).toBe(expected.bytes);
      expect(shot.bytes).toBe(expected.bytes);
      expect(sha256(buffer), `${expected.file} sha256`).toBe(expected.sha256);
      expect(shot.sha256).toBe(expected.sha256);
      expect(shot.assertions.every((assertion) => assertion.pass)).toBe(true);
    }
  });

  it('proves the same-scenario Before / After screenshots are byte-identical with no visible visual difference', () => {
    expect(REPORT.comparison.scenarios.map((item) => item.scenario)).toEqual([
      'hub',
      'game',
    ]);
    for (const scenario of ['hub', 'game'] as const) {
      const comparison = REPORT.comparison.scenarios.find(
        (item) => item.scenario === scenario,
      );
      expect(comparison, `${scenario} comparison`).toBeDefined();
      if (comparison === undefined) {
        continue;
      }
      const before = SHOTS.find(
        (shot) => shot.phase === 'before' && shot.scenario === scenario,
      );
      const after = SHOTS.find(
        (shot) => shot.phase === 'after' && shot.scenario === scenario,
      );
      expect(before).toBeDefined();
      expect(after).toBeDefined();
      expect(comparison.beforeFile).toBe(before?.file);
      expect(comparison.afterFile).toBe(after?.file);
      expect(comparison.beforeSha256).toBe(before?.sha256);
      expect(comparison.afterSha256).toBe(after?.sha256);
      expect(comparison.beforeSha256).toBe(comparison.afterSha256);
      expect(comparison.bytesIdentical).toBe(true);
      expect(comparison.visibleVisualDifference).toBe(false);
      if (before !== undefined && after !== undefined) {
        expect(
          readFileSync(join(EVIDENCE_ROOT, before.file)).equals(
            readFileSync(join(EVIDENCE_ROOT, after.file)),
          ),
          `${scenario} Before / After bytes`,
        ).toBe(true);
      }
    }
    expect(REPORT.comparison.note).toContain('byte-for-byte');
  });

  it('requires every report-level assertion to pass', () => {
    expect(REPORT.assertions).toHaveLength(3);
    expect(REPORT.assertions.map((assertion) => assertion.name)).toEqual([
      'all eight Before / After motion matrix rows match the contract',
      'both same-scenario Before / After screenshot pairs are byte-identical',
      'no visible visual difference is reported',
    ]);
    expect(REPORT.assertions.every((assertion) => assertion.pass)).toBe(true);
  });
});

describe('evidence/plan-2051 capture script guards', () => {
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

  it('pins both product trees, reads real app values and never mocks the page', () => {
    expect(
      CAPTURE_SOURCE,
      'capture script pins AFTER_PRODUCT_COMMIT to the main-reachable squash commit',
    ).toContain(`const AFTER_PRODUCT_COMMIT = '${AFTER_PRODUCT_COMMIT}';`);
    expect(CAPTURE_SOURCE).not.toContain(
      `const AFTER_PRODUCT_COMMIT = '${HISTORICAL_AFTER_PRODUCT_COMMIT}';`,
    );
    for (const expected of [
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(PRODUCT_FILE_COUNT),
      BEFORE_APP_TS_SHA256,
      AFTER_APP_TS_SHA256,
      ZHEN_SHA_VIEW_SHA256,
      MOTION_SETTING_KEY,
      '(prefers-reduced-motion: reduce)',
      MATRIX_ROUTE,
      HUB_ROUTE,
      'computeProductTreeDigest',
      'createDesktopContext',
      'launchCaptureBrowser',
      'settleCapturePaint',
      'captureStableBytes',
      'openPage',
      'probeMatrixRow',
      'captureScreenshotScenario',
      'tutorial-hint',
      'services.reduceMotion',
      'VITE_ENTRY',
      "'build'",
      "'preview'",
      'writeFileAtomically',
      'afterProductCommit',
      'prefers-reduced-motion',
    ]) {
      expect(CAPTURE_SOURCE, expected).toContain(expected);
    }
    expect(CAPTURE_SOURCE).not.toContain('page.route(');
    expect(CAPTURE_SOURCE).not.toContain('setContent(');
    expect(CAPTURE_SOURCE).not.toContain(
      `git archive ${HISTORICAL_AFTER_PRODUCT_COMMIT}`,
    );
    expect(README).toContain('mockup');
  });
});
