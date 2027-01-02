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
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for the Issue #2399 t1 Snake / Breakout
 * large-text Before / After evidence. It pins the two fixed product revisions,
 * their product-tree digests, every screenshot's bytes / dimensions / sha256,
 * the README table, and the report's contextual assertions. It never launches
 * a browser, builds or runs the container; it only reads committed bytes and
 * the current product tree.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2399-snake-breakout';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const AFTER_PRODUCT_COMMIT = '7d94bd1bce002911e14adafcc51f0ce16b380a77';
const BEFORE_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_TREE_SHA256 =
  '96d2f7a26124c3753244c2b281af2fbb87e80cef3ea6c9fa04e47246e475999a';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 208;
const AFTER_PRODUCT_FILES = [
  'src/games/snake/snake.css',
  'src/games/snake/large-text-css-helpers.ts',
  'src/games/breakout/breakout.css',
] as const;
const SHOT_COUNT = 12;
const COMPARISON_COUNT = 6;
const CAPTURE_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const SCENE_IDS = [
  'snake-ready',
  'snake-gameover',
  'breakout-ready',
  'breakout-gameover',
] as const;
const EXPECTED_CANVAS: Record<
  string,
  { readonly width: number; readonly height: number }
> = {
  'snake-ready@320x640': { width: 294, height: 294 },
  'snake-gameover@320x640': { width: 294, height: 294 },
  'snake-ready@1440x1000': { width: 678, height: 678 },
  'breakout-ready@320x640': { width: 292, height: 440 },
  'breakout-gameover@320x640': { width: 292, height: 440 },
  'breakout-ready@1440x1000': { width: 428, height: 643 },
};
function expectedCanvas(key: string) {
  expect(
    Object.prototype.hasOwnProperty.call(EXPECTED_CANVAS, key),
    `missing EXPECTED_CANVAS entry for ${key}`,
  ).toBe(true);
  return EXPECTED_CANVAS[key] ?? {};
}

interface BoxRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface BoxMetrics {
  readonly clientWidth: number;
  readonly scrollWidth: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
}

interface ButtonRect extends BoxRect {
  readonly text: string;
  readonly insideViewport: boolean;
  readonly insideHorizontally: boolean;
  readonly horizontalOverflow: boolean;
}

interface ReportOverflow {
  readonly selector: string;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly withinGame: boolean;
}

interface ReportShot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: string;
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly assertions: readonly {
    readonly name: string;
    readonly pass: boolean;
    readonly detail: string;
  }[];
  readonly state: {
    readonly title: string;
    readonly tier: string | null;
    readonly rootFontSize: string;
    readonly bodyFontSize: string;
    readonly rootScrollWidth: number;
    readonly rootClientWidth: number;
    readonly overflowWithinViewport: boolean;
    readonly overflowingElements: readonly ReportOverflow[];
    readonly storage: { readonly textScale: string | null };
    readonly common: {
      readonly headingColumns: string;
      readonly headingRect: BoxRect | null;
      readonly backLinkRect: BoxRect | null;
      readonly backLinkWhiteSpace: string | null;
      readonly panelCardOverflowX: string | null;
      readonly controlListDdOverflowWrap: string | null;
      readonly controlListKbdWhiteSpace: string | null;
      readonly minButtonHeight: number | null;
      readonly buttonsOutsideViewportHorizontally: number;
      readonly buttonsClippedHorizontally: number;
    };
    readonly commonGame: {
      readonly game: boolean;
      readonly snake: boolean;
      readonly breakout: boolean;
      readonly canvas: {
        readonly width: number;
        readonly height: number;
        readonly rect: BoxRect | null;
      } | null;
      readonly stageRect: BoxRect | null;
      readonly overlayVisible: boolean;
      readonly overlayTitle: string | null;
      readonly overlayPosition: string | null;
      readonly overlayDisplay: string | null;
      readonly overlayOverflowX: string | null;
      readonly overlayOverflowY: string | null;
      readonly overlayRect: BoxRect | null;
      readonly overlayCardRect: BoxRect | null;
      readonly overlayCardBox: BoxMetrics | null;
      readonly overlayActionsRect: BoxRect | null;
      readonly overlayActionsBox: BoxMetrics | null;
      readonly overlayActionsColumns: string | null;
      readonly overlayActionsColumnCount: number | null;
      readonly actionButtons: readonly ButtonRect[];
      readonly actionButtonsInsideViewport: number;
      readonly difficultyButtons: readonly ButtonRect[];
      readonly announcer: {
        readonly exists: boolean;
        readonly position: string | null;
        readonly width: string | null;
        readonly height: string | null;
        readonly overflow: string | null;
      };
      readonly hint: {
        readonly text: string | null;
        readonly overflowWrap: string | null;
        readonly whiteSpace: string | null;
        readonly fontSize: string | null;
      };
      readonly difficultyButton: {
        readonly height: number | null;
        readonly whitespace: string | null;
        readonly overflowWrap: string | null;
        readonly fontSize: string | null;
      };
    };
    readonly layout: {
      readonly mainRect: BoxRect | null;
      readonly panelRect: BoxRect | null;
      readonly stageRect: BoxRect | null;
      readonly auxRect: BoxRect | null;
      readonly auxDisplay: string | null;
      readonly hintRect: BoxRect | null;
    };
  };
}

interface ReportComparison {
  readonly scene: string;
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly bytesDiffer: boolean;
  readonly canvas: {
    readonly before: {
      readonly width: number;
      readonly height: number;
      readonly rect?: BoxRect | null;
    } | null;
    readonly after: {
      readonly width: number;
      readonly height: number;
      readonly rect?: BoxRect | null;
    } | null;
    readonly sizeUnchanged: boolean;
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
  readonly rootFontPx: number;
  readonly afterTextScale: string;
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
  readonly scenes: readonly { readonly id: string; readonly route: string }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly ReportShot[];
  readonly comparisons: readonly ReportComparison[];
  readonly assertions: readonly {
    readonly name: string;
    readonly pass: boolean;
    readonly detail: string;
  }[];
}

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
const script = readFileSync(SCRIPT_PATH, 'utf8');
const actualPngFiles = readdirSync(EVIDENCE_DIR)
  .filter((name) => name.endsWith('.png'))
  .sort();
const beforeShots = report.screenshots.filter((shot) => shot.phase === 'before');
const afterShots = report.screenshots.filter((shot) => shot.phase === 'after');

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function readmeRow(file: string): string {
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(`| [\`${file}\`](${file}) |`));
  expect(row, `README table row for ${file}`).toBeDefined();
  return row ?? '';
}

function shotNamed(file: string): ReportShot {
  const shot = report.screenshots.find((item) => item.file === file);
  expect(shot, `report screenshot ${file}`).toBeDefined();
  if (shot === undefined) {
    throw new Error(`missing screenshot ${file}`);
  }
  return shot;
}

function requireRect(rect: BoxRect | null, label: string): BoxRect {
  expect(rect, label).not.toBeNull();
  if (rect === null) {
    throw new Error(`missing ${label}`);
  }
  return rect;
}

function pinnedCommitAvailable(commit: string): boolean {
  return (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
    }).status === 0
  );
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

function archiveProductTree(
  commit: string,
): { sha256: string; fileCount: number } | null {
  if (!pinnedCommitAvailable(commit)) {
    return null;
  }
  const root = mkdtempSync(join(tmpdir(), 'plan-2399-snake-breakout-evidence-'));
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

describe('evidence/plan-2399-snake-breakout inventory', () => {
  it('commits exactly the capture script, report, README and 12 screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      [
        'README.md',
        'capture-report.json',
        'capture.mjs',
        ...actualPngFiles,
      ].sort(),
    );
    expect(actualPngFiles).toHaveLength(SHOT_COUNT);
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    expect(existsSync(README_PATH)).toBe(true);
    expect(readme).toContain('Issue #2399');
    expect(readme).toContain('贪食蛇');
    expect(readme).toContain('打砖块');
    expect(readme).toContain('Before');
    expect(readme).toContain('After');
  });

  it('pins the Before baseline and After product commit with their tree digests', () => {
    expect(report.script).toBe(
      'evidence/plan-2399-snake-breakout/capture.mjs',
    );
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2399');
    expect(report.subtask).toBe('t1');
    expect(report.title).toContain('Snake and Breakout');
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-2399-snake-breakout/capture.mjs',
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe('d11de418');
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterProductShort).toBe('7d94bd1b');
    expect(report.rootFontPx).toBe(24);
    expect(report.afterTextScale).toBe('xlarge');
    expect(report.provenance.before).toMatchObject({
      commit: BEFORE_COMMIT,
      short: 'd11de418',
      root: '.plan/plan-2399-snake-breakout-before',
      productTreeSha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      commit: AFTER_PRODUCT_COMMIT,
      short: '7d94bd1b',
      root: '.plan/plan-2399-snake-breakout-after',
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: AFTER_PRODUCT_FILE_COUNT,
    });
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(
      'npm run screenshots:container -- evidence/plan-2399-snake-breakout/capture.mjs',
    );
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain('settings.textScale');
    expect(readme).toContain('docs/screenshots/README.md');
    expect(readme).toContain('由 t5 统一承接');
    expect(readme).not.toContain('budget:docs:write');
    expect(readme).not.toContain('本任务按触发指令不创建 PR');
    expect(readme).not.toContain('本任务本身不直接创建或合并 PR');
    expect(readme).not.toContain('由交付节点处理');
    expect(readme).not.toContain('PR #2440');
    expect(readme).not.toContain('agent/plan-2399-t0');
    expect(script).toContain(BEFORE_COMMIT);
    expect(script).toContain(AFTER_PRODUCT_COMMIT);
    expect(script).toContain(BEFORE_TREE_SHA256);
    expect(script).toContain(AFTER_TREE_SHA256);
    expect(script).toContain(
      `const BEFORE_PRODUCT_FILE_COUNT = ${BEFORE_PRODUCT_FILE_COUNT};`,
    );
    expect(script).toContain(
      `const AFTER_PRODUCT_FILE_COUNT = ${AFTER_PRODUCT_FILE_COUNT};`,
    );
    expect(extractEvidenceReproPins(readme)).toEqual([
      { commit: BEFORE_COMMIT, short: 'd11de418' },
      { commit: AFTER_PRODUCT_COMMIT, short: '7d94bd1b' },
    ]);
  });

  it('records the fixed container desktop capture context and matrix', () => {
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: CAPTURE_IMAGE_DIGEST,
      node: 'v26.13.0',
      playwright: '1.64.1',
      browser: '156.0.8078.80',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.scenes.map((scene) => scene.id)).toEqual([...SCENE_IDS]);
    expect(report.scenes.map((scene) => scene.route)).toEqual([
      '#/games/snake?debug=1&seed=1&food=0,0',
      '#/games/snake?debug=1&seed=1&food=0,0',
      '#/games/breakout?debug=1&seed=99',
      '#/games/breakout?debug=1&lives=1&ball=240,700,0,680',
    ]);
    expect(report.viewports).toEqual([
      { id: '320x640', width: 320, height: 640 },
      { id: '1440x1000', width: 1440, height: 1000 },
    ]);
    expect(report.screenshots.map((shot) => shot.scene)).toEqual([
      'snake-ready',
      'snake-gameover',
      'snake-ready',
      'breakout-ready',
      'breakout-gameover',
      'breakout-ready',
      'snake-ready',
      'snake-gameover',
      'snake-ready',
      'breakout-ready',
      'breakout-gameover',
      'breakout-ready',
    ]);
  });
});

describe('evidence/plan-2399-snake-breakout screenshots', () => {
  it('pins every PNG byte count, dimension and sha256 in the report and README', () => {
    expect(report.screenshots).toHaveLength(SHOT_COUNT);
    expect(report.screenshots.map((shot) => shot.file).sort()).toEqual(
      actualPngFiles,
    );
    const readmeLinks = [
      ...readFileSync(join(EVIDENCE_DIR, 'README.md'), 'utf8').matchAll(
        /\[[^\]]*\]\(([^)]+)\)/g,
      ),
    ].map((match) => match[1] ?? '');
    expect(new Set(readmeLinks), 'README relative links').toEqual(
      new Set(actualPngFiles),
    );
    for (const link of readmeLinks) {
      expect(existsSync(join(EVIDENCE_DIR, link)), `README link ${link}`).toBe(
        true,
      );
    }
    for (const shot of report.screenshots) {
      const path = join(EVIDENCE_DIR, shot.file);
      expect(existsSync(path), shot.file).toBe(true);
      expect(readFileSync(path).length, shot.file).toBe(shot.bytes);
      expect(sha256File(path), shot.file).toBe(shot.sha256);
      const size = pngSize(path);
      expect(size, shot.file).toEqual(shot.png);
      expect(size, shot.file).toEqual(shot.viewport);
      expect(shot.assertions.every((item) => item.pass), shot.file).toBe(true);
      const assertionNames = shot.assertions.map((item) => item.name);
      for (const required of [
        'page emitted no pageerror',
        'page emitted no console.error',
        'page made no fetch, XHR or WebSocket requests',
      ]) {
        expect(assertionNames, `${shot.file} ${required}`).toContain(required);
      }
      const row = readmeRow(shot.file);
      expect(row, shot.file).toContain(`| ${shot.bytes} |`);
      expect(row, shot.file).toContain(`\`${shot.sha256}\``);
      expect(row, shot.file).toContain(
        `${String(shot.viewport.width)}×${String(shot.viewport.height)}`,
      );
      expect(row, shot.file).toContain(shot.scene);
    }
  });

  it('captures Before at a 24px root font and After with settings.textScale=xlarge', () => {
    expect(beforeShots).toHaveLength(SHOT_COUNT / 2);
    expect(afterShots).toHaveLength(SHOT_COUNT / 2);
    for (const shot of beforeShots) {
      expect(shot.state.rootFontSize, shot.file).toBe('24px');
      expect(shot.state.bodyFontSize, shot.file).toBe('16px');
      expect(shot.state.tier, shot.file).toBeNull();
      expect(shot.state.storage.textScale, shot.file).toBeNull();
    }
    for (const shot of afterShots) {
      expect(shot.state.rootFontSize, shot.file).toBe('24px');
      expect(shot.state.bodyFontSize, shot.file).toBe('24px');
      expect(shot.state.tier, shot.file).toBe('xlarge');
      expect(shot.state.storage.textScale, shot.file).toBe('xlarge');
    }
  });

  it('keeps canvas backing size identical across Before and After', () => {
    for (const shot of report.screenshots) {
      const game = shot.state.commonGame;
      expect(game.canvas, shot.file).not.toBeNull();
      const key = `${shot.scene}@${shot.viewportId}`;
      expect(game.canvas, shot.file).toMatchObject(expectedCanvas(key));
      expect(game.canvas?.rect, shot.file).not.toBeNull();
      expect(game.canvas?.rect?.width ?? 0, shot.file).toBeGreaterThan(0);
      expect(game.canvas?.rect?.height ?? 0, shot.file).toBeGreaterThan(0);
      expect(game.game, shot.file).toBe(true);
      expect(
        game.snake || game.breakout,
        shot.file,
      ).toBe(true);
      expect(game.stageRect, shot.file).not.toBeNull();
      expect(game.overlayVisible, shot.file).toBe(true);
      expect(game.actionButtons.length, shot.file).toBeGreaterThanOrEqual(
        shot.scene.endsWith('-ready') ? 1 : 3,
      );
    }
  });

  it('keeps After game views inside the viewport with 44px controls and stacked actions', () => {
    for (const shot of afterShots) {
      const game = shot.state.commonGame;
      expect(shot.state.overflowWithinViewport, shot.file).toBe(true);
      expect(
        shot.state.overflowingElements.filter((item) => item.withinGame),
        shot.file,
      ).toEqual([]);
      expect(shot.state.common.buttonsOutsideViewportHorizontally, shot.file).toBe(
        0,
      );
      expect(shot.state.common.buttonsClippedHorizontally, shot.file).toBe(0);
      expect(shot.state.common.minButtonHeight, shot.file).toBeGreaterThanOrEqual(
        44,
      );
      expect(game.overlayDisplay, shot.file).toBe('flex');
      expect(game.overlayOverflowX, shot.file).toBe('hidden');
      expect(game.overlayOverflowY, shot.file).toBe('auto');
      expect(
        game.overlayPosition,
        shot.file,
      ).toBe(
        shot.viewport.width <= 860 || shot.viewport.height <= 720
          ? 'fixed'
          : 'absolute',
      );
      expect(game.overlayActionsColumnCount, shot.file).toBe(1);
      expect(game.actionButtons.length, shot.file).toBeGreaterThanOrEqual(
        shot.scene.endsWith('-ready') ? 1 : 3,
      );
      expect(game.actionButtonsInsideViewport, shot.file).toBe(
        game.actionButtons.length,
      );
      for (const button of game.actionButtons) {
        expect(button.insideViewport, `${shot.file} ${button.text}`).toBe(true);
        expect(button.horizontalOverflow, `${shot.file} ${button.text}`).toBe(false);
        expect(button.height, `${shot.file} ${button.text}`).toBeGreaterThanOrEqual(
          44,
        );
      }
      expect(game.difficultyButtons, shot.file).toHaveLength(3);
      for (const button of game.difficultyButtons) {
        expect(button.insideHorizontally, `${shot.file} ${button.text}`).toBe(true);
        expect(button.horizontalOverflow, `${shot.file} ${button.text}`).toBe(false);
        expect(button.height, `${shot.file} ${button.text}`).toBeGreaterThanOrEqual(
          44,
        );
      }
      const card = requireRect(game.overlayCardRect, `${shot.file} card`);
      expect(card.left, shot.file).toBeGreaterThanOrEqual(-1);
      expect(card.top, shot.file).toBeGreaterThanOrEqual(-1);
      expect(card.right, shot.file).toBeLessThanOrEqual(shot.viewport.width + 1);
      expect(card.bottom, shot.file).toBeLessThanOrEqual(shot.viewport.height + 1);
      expect(game.overlayCardBox, shot.file).not.toBeNull();
      expect(game.overlayActionsBox, shot.file).not.toBeNull();
      expect(
        game.overlayCardBox?.scrollWidth ?? Infinity,
        shot.file,
      ).toBeLessThanOrEqual((game.overlayCardBox?.clientWidth ?? 0) + 1);
      expect(
        game.overlayActionsBox?.scrollWidth ?? Infinity,
        shot.file,
      ).toBeLessThanOrEqual((game.overlayActionsBox?.clientWidth ?? 0) + 1);
      expect(shot.state.common.controlListDdOverflowWrap, shot.file).toBe(
        'anywhere',
      );
      expect(shot.state.common.controlListKbdWhiteSpace, shot.file).toBe('normal');
      expect(game.hint.overflowWrap, shot.file).toBe('anywhere');
      expect(game.hint.whiteSpace, shot.file).toBe('normal');
      expect(
        Number.parseFloat(game.hint.fontSize ?? '0'),
        shot.file,
      ).toBeGreaterThan(16);
      expect(game.difficultyButton.overflowWrap, shot.file).toBe('anywhere');
      expect(game.difficultyButton.whitespace, shot.file).toBe('normal');
      expect(
        Number.parseFloat(game.difficultyButton.fontSize ?? '0'),
        shot.file,
      ).toBeGreaterThan(16);
      expect(game.announcer, shot.file).toMatchObject({
        exists: true,
        position: 'absolute',
        overflow: 'hidden',
      });
    }
  });

  it('reproduces the Before narrow-viewport overflow and clipped ready overlay actions', () => {
    for (const shot of beforeShots) {
      const game = shot.state.commonGame;
      if (shot.scene.endsWith('-ready')) {
        expect(game.overlayDisplay, shot.file).toBe('grid');
        expect(game.overlayOverflowY, shot.file).toBe('visible');
        expect(game.overlayPosition, shot.file).toBe('absolute');
      } else {
        expect(game.overlayDisplay, shot.file).toBe('flex');
        expect(game.overlayPosition, shot.file).toBe('fixed');
      }
      expect(game.difficultyButton.overflowWrap, shot.file).toBe('normal');
      expect(game.hint.overflowWrap, shot.file).toBe('normal');
      expect(shot.state.common.controlListDdOverflowWrap, shot.file).toBe('normal');
      expect(game.announcer, shot.file).toMatchObject({
        exists: true,
        position: 'absolute',
        overflow: 'hidden',
      });
      if (shot.scene === 'snake-gameover') {
        expect(game.overlayActionsColumnCount, shot.file).toBe(2);
      }
      if (shot.viewport.width === 320) {
        expect(shot.state.overflowWithinViewport, shot.file).toBe(false);
        expect(shot.state.rootScrollWidth, shot.file).toBeGreaterThan(
          shot.state.rootClientWidth,
        );
        if (shot.scene.endsWith('-ready')) {
          expect(
            game.actionButtons.some((button) => !button.insideViewport),
            shot.file,
          ).toBe(true);
        }
      } else {
        expect(shot.state.overflowWithinViewport, shot.file).toBe(true);
        if (shot.scene.endsWith('-ready')) {
          expect(
            game.actionButtons.every((button) => button.insideViewport),
            shot.file,
          ).toBe(true);
        }
      }
    }
  });

  it('keeps heading, stage, side panel and touch hint from overlapping in After', () => {
    for (const shot of afterShots) {
      const layout = shot.state.layout;
      const heading = requireRect(
        shot.state.common.headingRect,
        `${shot.file} heading`,
      );
      const main = requireRect(layout.mainRect, `${shot.file} main`);
      const panel = requireRect(layout.panelRect, `${shot.file} panel`);
      const stage = requireRect(layout.stageRect, `${shot.file} stage`);
      const hint = requireRect(layout.hintRect, `${shot.file} hint`);
      expect(heading.bottom, shot.file).toBeLessThanOrEqual(main.top + 1);
      if (shot.viewport.width <= 860) {
        expect(panel.top, shot.file).toBeGreaterThanOrEqual(main.bottom - 1);
        expect(layout.auxDisplay, shot.file).not.toBe('none');
        const aux = requireRect(layout.auxRect, `${shot.file} aux`);
        expect(aux.top, shot.file).toBeGreaterThanOrEqual(stage.bottom - 1);
        expect(hint.top, shot.file).toBeGreaterThanOrEqual(main.bottom - 1);
      } else {
        expect(panel.left, shot.file).toBeGreaterThanOrEqual(main.right - 1);
        expect(layout.auxDisplay, shot.file).toBe('none');
        expect(hint.left, shot.file).toBeGreaterThanOrEqual(stage.right - 1);
      }
    }
  });
});

describe('evidence/plan-2399-snake-breakout comparisons', () => {
  it('pairs every Before / After screenshot with differing bytes and unchanged canvas', () => {
    expect(report.comparisons).toHaveLength(COMPARISON_COUNT);
    const files = new Set(report.screenshots.map((shot) => shot.file));
    for (const item of report.comparisons) {
      expect(item.bytesDiffer, `${item.scene}@${item.viewportId}`).toBe(true);
      expect(files.has(item.beforeFile), item.beforeFile).toBe(true);
      expect(files.has(item.afterFile), item.afterFile).toBe(true);
      expect(item.canvas.sizeUnchanged, `${item.scene}@${item.viewportId}`).toBe(
        true,
      );
      const key = `${item.scene}@${item.viewportId}`;
      expect(item.canvas.before, key).toMatchObject(expectedCanvas(key));
      expect(item.canvas.after, key).toMatchObject(expectedCanvas(key));
      expect(
        item.canvas.before?.rect,
        `${item.scene}@${item.viewportId}`,
      ).not.toBeNull();
      expect(
        item.canvas.after?.rect,
        `${item.scene}@${item.viewportId}`,
      ).not.toBeNull();
      expect(
        item.canvas.before?.rect?.width,
        `${item.scene}@${item.viewportId}`,
      ).toBe(item.canvas.after?.rect?.width);
      expect(
        item.canvas.before?.rect?.height,
        `${item.scene}@${item.viewportId}`,
      ).toBe(item.canvas.after?.rect?.height);
      expect(shotNamed(item.beforeFile).phase, item.beforeFile).toBe('before');
      expect(shotNamed(item.afterFile).phase, item.afterFile).toBe('after');
    }
    expect(report.assertions.map((item) => item.name)).toEqual([
      'all 12 screenshots pass their per-shot DOM, layout and state assertions',
      'every Before / After pair has different screenshot bytes',
      'canvas backing size is unchanged by the text scale in every pair',
    ]);
    expect(report.assertions.every((item) => item.pass)).toBe(true);
  });
});

describe('evidence/plan-2399-snake-breakout commit reachability', () => {
  it('records commits that are reachable where this branch can prove it', () => {
    const before = commitPresence(ROOT, BEFORE_COMMIT);
    expect(
      before,
      `git failed while checking ${BEFORE_COMMIT.slice(0, 8)} presence`,
    ).not.toBe('git-error');
    if (
      before === 'present' &&
      gitAt(ROOT, ['rev-parse', '--verify', '--quiet', 'origin/main'])
        .status === 0
    ) {
      expectAncestorOrShallow(
        BEFORE_COMMIT,
        'origin/main',
        `${BEFORE_COMMIT.slice(0, 8)} must be reachable from origin/main`,
      );
    }

    const after = commitPresence(ROOT, AFTER_PRODUCT_COMMIT);
    expect(
      after,
      `git failed while checking ${AFTER_PRODUCT_COMMIT.slice(0, 8)} presence`,
    ).not.toBe('git-error');
    if (after === 'missing') {
      return;
    }
    if (before === 'present') {
      expectAncestorOrShallow(
        BEFORE_COMMIT,
        AFTER_PRODUCT_COMMIT,
        `${BEFORE_COMMIT.slice(0, 8)} must be an ancestor of ${AFTER_PRODUCT_COMMIT.slice(0, 8)}`,
      );
    }
    // The After product commit is a PR branch commit until the PR merges, so
    // it is provably reachable while origin still references the branch and
    // HEAD contains it. A stale local object with no origin ref carries no
    // proof; a commit still referenced by origin must stay reachable (#2425).
    const state = commitReachability(ROOT, AFTER_PRODUCT_COMMIT);
    expect(
      state,
      `${AFTER_PRODUCT_COMMIT.slice(0, 8)} is still referenced by origin but is not reachable from HEAD or origin/main`,
    ).not.toBe('unreachable');
    expect(
      state,
      `git failed while proving ${AFTER_PRODUCT_COMMIT.slice(0, 8)} reachability`,
    ).not.toBe('git-error');
  });

  it('classifies commit proof by remote-tracking refs so a stale local object cannot weaken the guard', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-2399-reachability-'));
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
      // it (the PR branch was never pushed or has been deleted): no proof.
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
      // A commit reachable from HEAD or origin/main passes.
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/main', after]);
      expect(commitReachability(sandbox, after)).toBe('reachable');
      expect(commitReachability(sandbox, '0'.repeat(40))).toBe(
        'object-missing',
      );
      // A git failure must be surfaced instead of looking like a missing
      // object or an unreachable commit.
      writeFileSync(join(sandbox, '.git', 'HEAD'), 'not-a-valid-head\n');
      expect(commitReachability(sandbox, after)).toBe('git-error');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, 30_000);

  it('treats a shallow clone as unprovable rather than unreachable', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-2399-shallow-'));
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
});

describe('evidence/plan-2399-snake-breakout provenance', () => {
  it.skipIf(!beforeObjectAvailable)(
    'rebuilds the pinned Before product tree from its archive',
    () => {
      expect(archiveProductTree(BEFORE_COMMIT)).toEqual({
        sha256: BEFORE_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );

  it.skipIf(!afterObjectAvailable)(
    'rebuilds the pinned After product tree from its archive',
    () => {
      expect(archiveProductTree(AFTER_PRODUCT_COMMIT)).toEqual({
        sha256: AFTER_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
      });
    },
    60_000,
  );

  it.skipIf(!afterObjectAvailable)(
    'keeps the working-tree Snake and Breakout product files identical to the pinned After commit',
    () => {
      for (const path of AFTER_PRODUCT_FILES) {
        const archived = gitAt(ROOT, [
          'show',
          `${AFTER_PRODUCT_COMMIT}:${path}`,
        ]);
        expect(archived.status, path).toBe(0);
        expect(readFileSync(join(ROOT, path), 'utf8'), path).toBe(
          archived.stdout,
        );
      }
    },
  );
});
