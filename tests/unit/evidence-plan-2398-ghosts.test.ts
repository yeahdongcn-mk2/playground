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
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Read-only structural guard for `evidence/plan-2398-ghosts/`, the Before /
 * After evidence for the ghost wall page (`#/ghosts`) large / xlarge
 * adaptation in Issue #2398 task t1.
 *
 * Before is the origin/main baseline e7f653e2 (settings.textScale mirrors to
 * the root and the separate daily page is already adapted, but the ghost wall
 * CSS has no adaptation rules). After is the task product commit 3fad32f0,
 * whose product tree adds only the scoped `#2398` rules in
 * `src/app/ghosts-page.css`. Both fixed product trees were built and captured
 * in the fixed Playwright container at 1440x1000 and 320x640 under large and
 * xlarge body text with the same seeded local settings and ghost ledger. Three
 * scenes cover the empty, list and clear-confirmation states. This suite never
 * launches a browser, builds a tree or writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2398-ghosts';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-2398-ghosts/capture.mjs';
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const BEFORE_COMMIT = 'e7f653e2f344b14f4597c33c95f661f14a65bac2';
const BEFORE_SHORT = 'e7f653e2';
const AFTER_PRODUCT_COMMIT = '3fad32f01c62c642f9336230b18e4a1f1a69eb7f';
const AFTER_PRODUCT_SHORT = '3fad32f0';
const BEFORE_PRODUCT_TREE_SHA256 =
  'eaa32fe52c77718ebfd46408714934de2694fac934dba7e084a743d56b4650b2';
const AFTER_PRODUCT_TREE_SHA256 =
  '8c8b3cfed99e99aec337dc18a35372b5cc3fc8e0ee5f042c9e4e6ed788705d42';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;
const ADAPTATION_MARKER =
  '/* ---------- large / xlarge text-scale adaptation (#2398) ---------- */';
const GHOSTS_ADAPTATION_MARKER =
  'html[data-text-scale="large"] .ghosts-page__entry';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const FIXED_NOW_ISO = '2026-12-28T12:00:00.000Z';
const SEEDED_VOLUME = '65';
const GHOST_HISTORY_KEY = 'playground:v1:ghost.history';

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface Overflow {
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: string;
  readonly sceneState: string;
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
  readonly overflow: Overflow;
  readonly pageOverflow: Overflow | null;
  readonly shellOverflow: readonly Assertion[];
  readonly storage: Readonly<Record<string, string | null>>;
  readonly assertions: readonly Assertion[];
  readonly afterChecks: readonly Assertion[];
}

interface Comparison {
  readonly scenario: string;
  readonly sceneState: string;
  readonly textScale: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesIdentical: boolean;
  readonly signatureDiffers: boolean;
  readonly visibleVisualDifference: boolean;
  readonly documentOverflowIdentical: boolean;
  readonly pixelDifference: {
    readonly threshold: number;
    readonly totalPixels: number;
    readonly changedPixels: number;
    readonly pixelsOverThreshold: number;
    readonly maxChannelDelta: number;
  };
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
      readonly root: string;
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly root: string;
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly adaptationMarker: {
      readonly marker: string;
      readonly selector: string;
      readonly before: { readonly ghosts: boolean };
      readonly after: { readonly ghosts: boolean };
    };
  };
  readonly fixedNow: {
    readonly ms: number;
    readonly iso: string;
  };
  readonly seed: {
    readonly settings: {
      readonly textScale: readonly string[];
      readonly motion: string;
      readonly sound: string;
      readonly volume: string;
    };
    readonly ghostLedger: {
      readonly key: string;
      readonly empty: null;
      readonly list: string;
      readonly confirm: string;
    };
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: number;
    readonly platform: string;
    readonly imageTag: string | null;
    readonly imageDigest: string | null;
    readonly node: string;
    readonly playwright: string;
    readonly browser: string;
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenes: readonly {
    readonly id: string;
    readonly state: string;
    readonly route: string;
    readonly scrollTo: string;
    readonly action: string | null;
    readonly ghostHistory: string | null;
  }[];
  readonly textScales: readonly {
    readonly id: string;
    readonly rootPx: number;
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

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
const captureScript = readFileSync(SCRIPT_PATH, 'utf8');
const docsPins = extractEvidenceReproPins(readme);

const PHASES = ['before', 'after'] as const;
const SCENES = [
  {
    id: 'empty',
    state: 'empty',
    scrollTo: '.ghosts-page__empty',
    action: null,
    ghostHistory: null,
  },
  {
    id: 'list',
    state: 'list',
    scrollTo: '.ghosts-page__list',
    action: null,
    ghostHistory: 'seeded',
  },
  {
    id: 'confirm',
    state: 'confirm',
    scrollTo: '[data-testid="ghosts-clear-confirm"]',
    action: 'open-clear-confirm',
    ghostHistory: 'seeded',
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
interface ExpectedShot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: SceneName;
  readonly state: string;
  readonly textScale: 'large' | 'xlarge';
  readonly viewportId: string;
  readonly viewport: { readonly width: number; readonly height: number };
}

const EXPECTED_FILES: string[] = [];
const EXPECTED_METADATA = new Map<string, ExpectedShot>();
for (const phase of PHASES) {
  for (const textScale of TEXT_SCALES) {
    for (const viewport of VIEWPORTS) {
      for (const scene of SCENES) {
        const file = `${phase}-${scene.id}-${textScale.id}-${viewport.id}.png`;
        EXPECTED_FILES.push(file);
        EXPECTED_METADATA.set(file, {
          file,
          phase,
          scene: scene.id,
          state: scene.state,
          textScale: textScale.id,
          viewportId: viewport.id,
          viewport: { width: viewport.width, height: viewport.height },
        });
      }
    }
  }
}

/**
 * The pairs where the adapted layout visibly changes pixels. The empty state
 * at 320x640 keeps the same pixels because the base CSS already wraps its
 * short copy there; every pair still has a different computed-style signature.
 */
const EXPECTED_VISIBLE_PAIRS = new Set([
  'empty/large/1440x1000',
  'list/large/1440x1000',
  'confirm/large/1440x1000',
  'list/large/320x640',
  'confirm/large/320x640',
  'empty/xlarge/1440x1000',
  'list/xlarge/1440x1000',
  'confirm/xlarge/1440x1000',
  'list/xlarge/320x640',
  'confirm/xlarge/320x640',
]);

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function gitAt(
  root: string,
  args: readonly string[],
): { readonly status: number | null; readonly stdout: string } {
  const result = spawnSync('git', args, {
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
 * deleted branch (no `refs/remotes/origin/*` ref contains it) carries no
 * reachability proof, so the guard skips the ancestry assertion. Once a
 * remote-tracking origin ref contains the commit, it must be an ancestor of
 * `HEAD` or `origin/main`; a still-referenced commit that is not reachable
 * must keep failing the guard. A shallow clone or a missing `origin/main`
 * cannot prove the negative answer, so those cases are reported separately
 * and skipped instead of failing.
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
    result.error,
    `git ${args.join(' ')} failed to launch: ${String(result.error)}`,
  ).toBeUndefined();
  expect(
    result.status,
    `git ${args.join(' ')} failed: ${result.stderr}`,
  ).toBe(0);
  return (result.stdout ?? '').trim();
}

function pinnedCommitAvailable(commit: string): boolean {
  return (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
    }).status === 0
  );
}

function archiveProductTree(
  commit: string,
): { sha256: string; fileCount: number } | null {
  if (!pinnedCommitAvailable(commit)) {
    return null;
  }
  const root = mkdtempSync(join(tmpdir(), 'plan-2398-ghosts-archive-'));
  try {
    const extracted = spawnSync(
      'sh',
      ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
      { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
    );
    expect(extracted.status, extracted.stderr).toBe(0);
    const tree = computeProductTreeDigest(root);
    return { sha256: tree.sha256, fileCount: Object.keys(tree.files).length };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const beforeObjectAvailable = pinnedCommitAvailable(BEFORE_COMMIT);
const afterObjectAvailable = pinnedCommitAvailable(AFTER_PRODUCT_COMMIT);

function screenshotRows(): string[][] {
  return readme
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('| [`') && line.endsWith('|'))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

function comparisonRows(): string[][] {
  return readme
    .split('\n')
    .map((line) => line.trim())
    .filter((line) =>
      /^\|\s*`(?:empty|list|confirm)`\s*\|/.test(line),
    )
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

describe('evidence/plan-2398-ghosts', () => {
  it('pins the fixed product commits, product-tree digests and capture recipe', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2398');
    expect(report.subtask).toBe('t1');
    expect(report.title).toBe(
      '幽灵墙页 large / xlarge 字号适配 Before / After 证据（#2398/t1）',
    );
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      short: BEFORE_SHORT,
      root: '.plan/plan-2398-ghosts-before',
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_PRODUCT_COMMIT,
      short: AFTER_PRODUCT_SHORT,
      root: '.plan/plan-2398-ghosts-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_PRODUCT_FILE_COUNT,
    });
    expect(report.fixedNow).toEqual({
      ms: FIXED_NOW_MS,
      iso: FIXED_NOW_ISO,
    });
    expect(report.seed.settings).toEqual({
      textScale: ['large', 'xlarge'],
      motion: 'reduce',
      sound: 'off',
      volume: SEEDED_VOLUME,
    });
    expect(report.seed.ghostLedger.key).toBe(GHOST_HISTORY_KEY);
    expect(report.seed.ghostLedger.empty).toBeNull();
    expect(report.seed.ghostLedger.list).toContain('two seeded');
    expect(report.seed.ghostLedger.confirm).toContain('same two');
    expect(report.scenes.map(({ id }) => id)).toEqual(
      SCENES.map(({ id }) => id),
    );
    for (const scene of report.scenes) {
      const expected = SCENE_MAP.get(scene.id as SceneName);
      expect(expected, `unknown scene ${scene.id}`).toBeDefined();
      if (expected === undefined) continue;
      expect(scene.state).toBe(expected.state);
      expect(scene.route).toBe('#/ghosts');
      expect(scene.scrollTo).toBe(expected.scrollTo);
      expect(scene.action).toBe(expected.action);
      if (expected.ghostHistory === null) {
        expect(scene.ghostHistory).toBeNull();
      } else {
        expect(scene.ghostHistory).not.toBeNull();
        const parsed = JSON.parse(scene.ghostHistory ?? 'null') as {
          version: number;
          entries: readonly { game: string; at: number }[];
        } | null;
        expect(parsed?.version).toBe(1);
        expect(parsed?.entries.map((entry) => entry.game)).toEqual([
          'zhen-sha',
          'zhen-sha',
        ]);
        expect(parsed?.entries.map((entry) => entry.at)).toEqual([
          1798453800000, 1798451400000,
        ]);
      }
    }
    expect(report.textScales).toEqual(
      TEXT_SCALES.map(({ id, rootPx }) => ({ id, rootPx })),
    );
    expect(report.viewports).toEqual(
      VIEWPORTS.map(({ id, width, height }) => ({ id, width, height })),
    );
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
    });
    expect(report.environment.playwright).toBe('1.64.1');
    expect(report.environment.browser).toBe('156.0.8078.80');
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
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2398-ghosts-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2398-ghosts-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2398-ghosts.test.ts',
      '不是 mockup',
      '1440×1000',
      '320×640',
      '#/ghosts',
      'large',
      'xlarge',
      '空态',
      '列表',
      '清空确认',
      '归档提交可达性限制',
      'refs/remotes/origin/*',
    ]) {
      expect(readme, `README is missing ${marker}`).toContain(marker);
    }
  });

  it('records commits that are reachable where this branch can prove it', () => {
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
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-2398-ghosts-reachability-'));
    try {
      runTempGit(sandbox, ['init', '-q', '-b', 'main']);
      runTempGit(sandbox, ['commit', '--allow-empty', '-m', 'before']);
      const before = runTempGit(sandbox, ['rev-parse', 'HEAD']);
      runTempGit(sandbox, ['checkout', '-q', '-b', 'after']);
      runTempGit(sandbox, ['commit', '--allow-empty', '-m', 'after']);
      const after = runTempGit(sandbox, ['rev-parse', 'HEAD']);
      runTempGit(sandbox, ['checkout', '-q', 'main']);
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/main', before]);

      expect(commitReachability(sandbox, after)).toBe(
        'not-referenced-by-origin',
      );
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/after', after]);
      expect(commitReachability(sandbox, after)).toBe('unreachable');
      runTempGit(sandbox, ['update-ref', '-d', 'refs/remotes/origin/main']);
      expect(commitReachability(sandbox, after)).toBe(
        'unknown-missing-origin-main',
      );
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/main', after]);
      expect(commitReachability(sandbox, after)).toBe('reachable');
      expect(commitReachability(sandbox, '0'.repeat(40))).toBe('object-missing');
      writeFileSync(join(sandbox, '.git', 'HEAD'), 'not-a-valid-head\n');
      expect(commitReachability(sandbox, after)).toBe('git-error');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, 30_000);

  it('treats a shallow clone as unprovable rather than unreachable', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-2398-ghosts-shallow-'));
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
      expect(commitReachability(clone, after)).toBe('unknown-shallow');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('contains exactly the pinned PNGs, README, capture script and report', () => {
    expect(
      readdirSync(EVIDENCE_ROOT)
        .filter((name) => name !== '.gitkeep')
        .sort(),
    ).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...EXPECTED_FILES].sort(),
    );
  });

  it('matches every PNG byte, dimension and sha256 to the report and README table', () => {
    expect(report.screenshots).toHaveLength(EXPECTED_FILES.length);
    const shotsByFile = new Map(
      report.screenshots.map((shot) => [shot.file, shot]),
    );
    expect([...shotsByFile.keys()].sort()).toEqual([...EXPECTED_FILES].sort());
    for (const file of EXPECTED_FILES) {
      const shot = shotsByFile.get(file);
      expect(shot, `report is missing ${file}`).toBeDefined();
      if (shot === undefined) continue;
      const expected = EXPECTED_METADATA.get(file);
      expect(expected, `missing expected metadata for ${file}`).toBeDefined();
      if (expected !== undefined) {
        expect(shot.phase).toBe(expected.phase);
        expect(shot.scene).toBe(expected.scene);
        expect(shot.sceneState).toBe(expected.state);
        expect(shot.textScale).toBe(expected.textScale);
        expect(shot.viewportId).toBe(expected.viewportId);
        expect(shot.viewport).toEqual(expected.viewport);
      }
      const bytes = readFileSync(join(EVIDENCE_ROOT, file));
      expect(bytes.length).toBe(shot.bytes);
      expect(sha256(bytes)).toBe(shot.sha256);
      expect(pngSize(bytes)).toEqual({ width: shot.width, height: shot.height });
      expect(shot.width).toBe(shot.viewport.width);
      expect(shot.height).toBe(shot.viewport.height);
      const expectedScale = TEXT_SCALES.find(
        (scale) => scale.id === shot.textScale,
      );
      expect(expectedScale, `unknown scale ${shot.textScale}`).toBeDefined();
      expect(shot.rootTextScale).toBe(shot.textScale);
      expect(shot.rootFontSize).toBe(`${String(expectedScale?.rootPx)}px`);
      expect(shot.marker).toBe('alive');
      expect(shot.storage.textScale).toBe(shot.textScale);
      expect(shot.storage.motion).toBe('reduce');
      expect(shot.storage.sound).toBe('off');
      expect(shot.storage.volume).toBe(SEEDED_VOLUME);
      const history = shot.storage.ghostHistory ?? null;
      if (shot.sceneState === 'empty') {
        expect(history).toBeNull();
      } else {
        const stored = JSON.parse(history ?? 'null') as {
          version: number;
          entries: readonly { game: string }[];
        } | null;
        expect(stored?.version).toBe(1);
        expect(stored?.entries).toHaveLength(2);
        expect(
          stored?.entries.every((entry) => entry.game === 'zhen-sha'),
        ).toBe(true);
      }
    }

    const rows = screenshotRows();
    expect(rows).toHaveLength(EXPECTED_FILES.length);
    const covered = new Set<string>();
    for (const cells of rows) {
      expect(cells).toHaveLength(8);
      const linkMatch = /^\[`([^`]+)`\]\(\.\/([^)]+)\)$/.exec(cells[0] ?? '');
      expect(linkMatch, `bad README inventory file cell ${String(cells[0])}`).not.toBeNull();
      if (linkMatch === null) continue;
      const file = linkMatch[1] ?? '';
      expect(linkMatch[2]).toBe(file);
      expect(EXPECTED_FILES).toContain(file);
      const shot = shotsByFile.get(file);
      expect(shot, `README table references unknown file ${file}`).toBeDefined();
      if (shot === undefined) continue;
      covered.add(file);
      expect(cells[1]).toBe(`\`${shot.phase}\``);
      expect(cells[2]).toBe(`\`${shot.scene}\``);
      expect(cells[3]).toBe(`\`${shot.sceneState}\``);
      expect(cells[4]).toBe(`\`${shot.textScale}\``);
      expect(cells[5]).toBe(`\`${shot.viewportId}\``);
      expect(cells[6]).toBe(String(shot.bytes));
      expect(cells[7]).toBe(`\`${shot.sha256}\``);
    }
    expect([...covered].sort()).toEqual([...EXPECTED_FILES].sort());
    expect(readme).toContain(SCRIPT_NAME);
  });

  it('keeps every phase, state, scale and viewport represented with green assertions', () => {
    for (const phase of PHASES) {
      const shots = report.screenshots.filter((shot) => shot.phase === phase);
      expect(shots).toHaveLength(
        SCENES.length * TEXT_SCALES.length * VIEWPORTS.length,
      );
      for (const shot of shots) {
        expect(shot.assertions.length).toBeGreaterThanOrEqual(7);
        for (const assertion of shot.assertions) {
          expect(
            assertion.pass,
            `${shot.file}: ${assertion.name}: ${assertion.detail}`,
          ).toBe(true);
        }
        if (phase === 'after') {
          expect(shot.afterChecks.length).toBeGreaterThanOrEqual(6);
          for (const assertion of shot.afterChecks) {
            expect(
              assertion.pass,
              `${shot.file}: ${assertion.name}: ${assertion.detail}`,
            ).toBe(true);
          }
          expect(shot.pageOverflow).not.toBeNull();
          expect(shot.pageOverflow?.scrollWidth).toBeLessThanOrEqual(
            (shot.pageOverflow?.clientWidth ?? 0) + 1,
          );
          expect(shot.overflow.scrollWidth).toBeLessThanOrEqual(
            shot.overflow.clientWidth + 1,
          );
          expect(shot.shellOverflow).toHaveLength(0);
        } else {
          expect(shot.afterChecks).toHaveLength(0);
        }
      }
    }
    for (const scene of SCENES) {
      for (const textScale of TEXT_SCALES) {
        for (const viewport of VIEWPORTS) {
          const before = report.screenshots.find(
            (shot) =>
              shot.phase === 'before' &&
              shot.scene === scene.id &&
              shot.textScale === textScale.id &&
              shot.viewportId === viewport.id,
          );
          const after = report.screenshots.find(
            (shot) =>
              shot.phase === 'after' &&
              shot.scene === scene.id &&
              shot.textScale === textScale.id &&
              shot.viewportId === viewport.id,
          );
          expect(before, `missing before ${scene.id}`).toBeDefined();
          expect(after, `missing after ${scene.id}`).toBeDefined();
        }
      }
    }
    expect(report.assertions.length).toBeGreaterThanOrEqual(6);
    for (const assertion of report.assertions) {
      expect(assertion.pass, `${assertion.name}: ${assertion.detail}`).toBe(
        true,
      );
    }
  });

  it('proves the ghost adaptation is absent Before and present After', () => {
    expect(report.provenance.adaptationMarker).toEqual({
      marker: ADAPTATION_MARKER,
      selector: GHOSTS_ADAPTATION_MARKER,
      before: { ghosts: false },
      after: { ghosts: true },
    });
    expect(captureScript).toContain(BEFORE_COMMIT);
    expect(captureScript).toContain(AFTER_PRODUCT_COMMIT);
    expect(captureScript).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(captureScript).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(captureScript).toContain(ADAPTATION_MARKER);
    expect(captureScript).toContain(GHOSTS_ADAPTATION_MARKER);
    expect(captureScript).toContain('page.clock.setFixedTime(FIXED_NOW_MS)');
    expect(captureScript).toContain('page.click(\'[data-testid="ghosts-clear"]\')');
    for (const marker of [
      'CAPTURE_TARGET_IDS.DESKTOP',
      'DECLARED_TARGETS',
      'computeProductTreeDigest',
      'captureStableBytes',
      'assertAllDeclaredCaptureTargets',
      'comparePngPixels',
      'inflateSync',
      'shellOverflow',
      'pixelDifference',
    ]) {
      expect(captureScript, `capture script is missing ${marker}`).toContain(
        marker,
      );
    }
  });

  it('pairs every Before / After shot and records computed-style and pixel differences', () => {
    expect(report.comparisons).toHaveLength(
      SCENES.length * TEXT_SCALES.length * VIEWPORTS.length,
    );
    const shotsByFile = new Map(
      report.screenshots.map((shot) => [shot.file, shot]),
    );
    const seen = new Set<string>();
    for (const comparison of report.comparisons) {
      const scene = SCENE_MAP.get(comparison.scenario as SceneName);
      expect(scene, `unknown comparison scene ${comparison.scenario}`).toBeDefined();
      if (scene === undefined) continue;
      expect(comparison.sceneState).toBe(scene.state);
      const key = `${comparison.scenario}/${comparison.textScale}/${comparison.viewportId}`;
      expect(seen.has(key), `duplicate comparison ${key}`).toBe(false);
      seen.add(key);
      const textScale = TEXT_SCALES.find(
        (candidate) => candidate.id === comparison.textScale,
      );
      const viewport = VIEWPORTS.find(
        (candidate) => candidate.id === comparison.viewportId,
      );
      expect(textScale, `unknown scale ${comparison.textScale}`).toBeDefined();
      expect(viewport, `unknown viewport ${comparison.viewportId}`).toBeDefined();
      if (textScale === undefined || viewport === undefined) continue;
      expect(comparison.beforeFile).toBe(
        `before-${scene.id}-${textScale.id}-${viewport.id}.png`,
      );
      expect(comparison.afterFile).toBe(
        `after-${scene.id}-${textScale.id}-${viewport.id}.png`,
      );
      const before = shotsByFile.get(comparison.beforeFile);
      const after = shotsByFile.get(comparison.afterFile);
      expect(before?.phase).toBe('before');
      expect(after?.phase).toBe('after');
      expect(before?.scene).toBe(scene.id);
      expect(after?.scene).toBe(scene.id);
      expect(before?.sceneState).toBe(scene.state);
      expect(after?.sceneState).toBe(scene.state);
      expect(before?.textScale).toBe(textScale.id);
      expect(after?.textScale).toBe(textScale.id);
      expect(before?.viewportId).toBe(viewport.id);
      expect(after?.viewportId).toBe(viewport.id);
      expect(before?.viewport).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(after?.viewport).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(comparison.viewport).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(comparison.beforeSha256).toBe(before?.sha256);
      expect(comparison.afterSha256).toBe(after?.sha256);
      expect(comparison.signatureDiffers).toBe(true);
      expect(comparison.bytesIdentical).toBe(
        comparison.beforeSha256 === comparison.afterSha256,
      );
      expect(comparison.pixelDifference.totalPixels).toBe(
        comparison.viewport.width * comparison.viewport.height,
      );
      expect(comparison.pixelDifference.threshold).toBe(8);
      expect(comparison.visibleVisualDifference).toBe(
        comparison.pixelDifference.pixelsOverThreshold > 0,
      );
      expect(
        comparison.visibleVisualDifference,
        `unexpected visible pixel difference for ${key}`,
      ).toBe(EXPECTED_VISIBLE_PAIRS.has(key));
      expect(comparison.documentOverflowIdentical).toBe(true);
    }
    expect(seen.size).toBe(report.comparisons.length);
    for (const scene of SCENES) {
      const pairs = report.comparisons.filter(
        (comparison) => comparison.scenario === scene.id,
      );
      expect(pairs).toHaveLength(TEXT_SCALES.length * VIEWPORTS.length);
    }
    expect(
      report.comparisons.filter(
        (comparison) => comparison.visibleVisualDifference,
      ),
    ).toHaveLength(EXPECTED_VISIBLE_PAIRS.size);
    const rows = comparisonRows();
    expect(rows).toHaveLength(report.comparisons.length);
    const covered = new Set<string>();
    for (const cells of rows) {
      expect(cells).toHaveLength(10);
      const scenario = cells[0]?.replace(/^`|`$/g, '') ?? '';
      const comparison = report.comparisons.find(
        (candidate) =>
          `\`${candidate.scenario}\`` === cells[0] &&
          `\`${candidate.textScale}\`` === cells[2] &&
          `\`${candidate.viewportId}\`` === cells[3],
      );
      expect(
        comparison,
        `README comparison row references unknown pair ${scenario}`,
      ).toBeDefined();
      if (comparison === undefined) continue;
      covered.add(
        `${comparison.scenario}/${comparison.textScale}/${comparison.viewportId}`,
      );
      expect(cells[1]).toBe(`\`${comparison.sceneState}\``);
      expect(cells[4]).toBe(
        `\`${comparison.bytesIdentical ? 'identical' : 'different'}\``,
      );
      expect(cells[5]).toBe(
        `\`${comparison.signatureDiffers ? 'different' : 'identical'}\``,
      );
      expect(cells[6]).toBe(String(comparison.pixelDifference.pixelsOverThreshold));
      expect(cells[7]).toBe(String(comparison.pixelDifference.maxChannelDelta));
      expect(cells[8]).toBe(
        `\`${comparison.documentOverflowIdentical ? 'same' : 'different'}\``,
      );
      expect(cells[9]).toBe(
        `\`${comparison.visibleVisualDifference ? 'yes' : 'no'}\``,
      );
    }
    expect(covered.size).toBe(report.comparisons.length);
  });

  it.skipIf(!beforeObjectAvailable)(
    'rebuilds the pinned Before product tree from its archive',
    () => {
      expect(archiveProductTree(BEFORE_COMMIT)).toEqual({
        sha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );

  it.skipIf(!afterObjectAvailable)(
    'rebuilds the pinned After product tree from its archive',
    () => {
      expect(archiveProductTree(AFTER_PRODUCT_COMMIT)).toEqual({
        sha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );

  it('keeps every relative README link inside the evidence directory and resolves it', () => {
    const allowedLinks = new Set([
      'capture-report.json',
      'README.md',
      'capture.mjs',
      '../../tests/unit/evidence-plan-2398-ghosts.test.ts',
      ...EXPECTED_FILES,
    ]);
    const links = new Set<string>();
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
    expect(
      links.has('../../tests/unit/evidence-plan-2398-ghosts.test.ts'),
    ).toBe(true);
    for (const file of EXPECTED_FILES) {
      expect(links.has(file), `README does not link ${file}`).toBe(true);
    }
  });
});
