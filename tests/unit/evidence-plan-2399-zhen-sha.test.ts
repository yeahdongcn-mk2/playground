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
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for the Issue #2399 / t3 Zhen-Sha large-text
 * Before / After evidence.
 *
 * It pins the fixed Before / After product commits, their product-tree digests
 * and file counts, every screenshot's bytes / dimensions / sha256, the README
 * table and relative links, the report's per-shot and summary assertions, and
 * the fixed container capture context. It never launches a browser, runs the
 * capture script, or writes to the evidence directory. The
 * docs/screenshots/README.md index entry is owned by the separate index task,
 * so this guard deliberately does not assert it.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-2399-zhen-sha');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const README_PATH = join(EVIDENCE_DIR, 'README.md');

const SCRIPT_NAME = 'evidence/plan-2399-zhen-sha/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2399-zhen-sha/capture.mjs';
const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const BEFORE_SHORT = 'd11de418';
const AFTER_PRODUCT_COMMIT = '62ddcc839ffd90dd210a540f6d35352a88231ac7';
const AFTER_PRODUCT_SHORT = '62ddcc83';
const BEFORE_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_TREE_SHA256 =
  '9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 207;
const CAPTURE_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const EXPECTED_NODE_VERSION = 'v26.13.0';
const EXPECTED_BROWSER_VERSION = '156.0.8078.80';
const EXPECTED_PLAYWRIGHT_VERSION = '1.64.1';
const GHOST_WIRE = {
  version: 1,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    [0, 180],
    [0, 360],
    [0, 540],
    [1, 560],
    [2, 570],
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 3 },
};
const GHOST_CODE = Buffer.from(JSON.stringify(GHOST_WIRE), 'utf8').toString(
  'base64url',
);

const SCENE_IDS = ['playing', 'tutorial', 'ghost', 'settlement', 'resume'];
const VIEWPORTS = [
  { id: '320x640', width: 320, height: 640 },
  { id: '1440x1000', width: 1440, height: 1000 },
];
const EXPECTED_FILES = ['before', 'after'].flatMap((phase) =>
  SCENE_IDS.flatMap((scene) =>
    VIEWPORTS.map((viewport) => `${phase}-${scene}-${viewport.id}.png`),
  ),
);
const SHOT_COUNT = EXPECTED_FILES.length;

interface BoxRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface ScrollBox {
  readonly clientWidth: number;
  readonly scrollWidth: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
}

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface ReportShot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: string;
  readonly route: string;
  readonly label: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly dpr: number;
  readonly locale: string;
  readonly timezone: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
  readonly state: {
    readonly rootFontSize: string;
    readonly bodyFontSize: string;
    readonly tier: string | null;
    readonly storage: {
      readonly textScale: string | null;
      readonly tutorial: string | null;
    };
    readonly viewport: { readonly width: number; readonly height: number };
    readonly rootScrollWidth: number;
    readonly rootClientWidth: number;
    readonly overflow: {
      readonly overflowingElements: readonly { readonly withinGame: boolean }[];
      readonly horizontalOverflowers: readonly unknown[];
    };
    readonly common: {
      readonly gameShellRect: BoxRect | null;
      readonly heading: { readonly rect: BoxRect | null };
      readonly backLink: {
        readonly rect: BoxRect | null;
        readonly minWidth: string | null;
      };
      readonly panelCards: readonly {
        readonly rect: BoxRect | null;
        readonly box: ScrollBox | null;
        readonly overflowX: string | null;
        readonly overflowWrap: string | null;
      }[];
      readonly controlList: {
        readonly ddOverflowWrap: string | null;
        readonly kbdWhiteSpace: string | null;
      };
      readonly panelActions: { readonly gridTemplateColumns: string | null };
      readonly controls: {
        readonly count: number;
        readonly minHeight: number | null;
        readonly outsideHorizontally: number;
        readonly clippedHorizontally: number;
      };
      readonly announcer: {
        readonly exists: boolean;
        readonly position: string | null;
        readonly width: string | null;
        readonly height: string | null;
        readonly overflow: string | null;
        readonly whiteSpace: string | null;
        readonly rect: BoxRect | null;
      };
    };
    readonly game: {
      readonly canvas: {
        readonly backingWidth: number | null;
        readonly backingHeight: number | null;
        readonly rect: BoxRect | null;
      };
      readonly stage: {
        readonly rect: BoxRect | null;
        readonly width: string | null;
        readonly aspectRatio: string | null;
        readonly zIndex: string | null;
      };
      readonly layout: {
        readonly rect: BoxRect | null;
        readonly gridTemplateColumns: string | null;
      };
      readonly main: { readonly rect: BoxRect | null };
      readonly panel: { readonly rect: BoxRect | null };
      readonly hud: {
        readonly flexWrap: string | null;
        readonly minWidth: string | null;
        readonly maxWidth: string | null;
        readonly stats: readonly {
          readonly minWidth: string | null;
          readonly dtOverflowWrap: string | null;
          readonly ddOverflowWrap: string | null;
          readonly dtWhiteSpace: string | null;
          readonly ddWhiteSpace: string | null;
        }[];
      };
      readonly hints: {
        readonly rect: BoxRect | null;
        readonly order: string | null;
        readonly gridTemplateColumns: string | null;
        readonly items: readonly {
          readonly overflowWrap: string | null;
          readonly whiteSpace: string | null;
          readonly fontSize: string | null;
        }[];
      };
      readonly gestureNote: {
        readonly overflowWrap: string | null;
        readonly whiteSpace: string | null;
        readonly fontSize: string | null;
      };
      readonly note: {
        readonly overflowWrap: string | null;
        readonly whiteSpace: string | null;
      };
      readonly rows: readonly {
        readonly flexWrap: string | null;
        readonly strong: { readonly overflowWrap: string | null } | null;
      }[];
      readonly tutorial: {
        readonly visible: boolean;
        readonly copy: {
          readonly text: string | null;
          readonly fontSize: string | null;
          readonly whiteSpace: string | null;
          readonly overflowWrap: string | null;
          readonly maxWidth: string | null;
        };
      };
      readonly ghost: {
        readonly rowVisible: boolean;
        readonly rowText: string | null;
        readonly rowFlexWrap: string | null;
        readonly rowRect: BoxRect | null;
        readonly statusText: string | null;
      };
      readonly overlay: {
        readonly kind: string | null;
        readonly visible: boolean;
        readonly rect: BoxRect | null;
        readonly position: string | null;
        readonly display: string | null;
        readonly overflowX: string | null;
        readonly overflowY: string | null;
        readonly overscrollBehavior: string | null;
        readonly padding: string | null;
        readonly zIndex: string | null;
        readonly box: ScrollBox | null;
      };
      readonly overlayCard: {
        readonly exists: boolean;
        readonly rect: BoxRect | null;
        readonly box: ScrollBox | null;
        readonly maxWidth: string | null;
        readonly overflowWrap: string | null;
      };
      readonly settlement: {
        readonly visible: boolean;
        readonly cardMaxWidth: string | null;
        readonly cardPadding: string | null;
        readonly cardGap: string | null;
        readonly canvas: {
          readonly maxWidth: string | null;
          readonly backingWidth: number | null;
          readonly backingHeight: number | null;
          readonly rect: BoxRect | null;
        };
        readonly stats: {
          readonly gridTemplateColumns: string | null;
          readonly gap: string | null;
          readonly cells: readonly {
            readonly flexDirection: string | null;
            readonly flexWrap: string | null;
            readonly padding: string | null;
            readonly dtWhiteSpace: string | null;
            readonly ddWhiteSpace: string | null;
            readonly dtOverflowWrap: string | null;
            readonly ddOverflowWrap: string | null;
          }[];
        };
        readonly actions: {
          readonly rect: BoxRect | null;
          readonly box: ScrollBox | null;
          readonly gap: string | null;
          readonly minWidth: string | null;
          readonly maxWidth: string | null;
        };
        readonly wrappers: {
          readonly challenge: {
            readonly exists: boolean;
            readonly visible: boolean;
            readonly rect: BoxRect | null;
            readonly box: ScrollBox | null;
          };
          readonly ghostLink: {
            readonly exists: boolean;
            readonly visible: boolean;
            readonly rect: BoxRect | null;
            readonly box: ScrollBox | null;
          };
          readonly achievement: {
            readonly exists: boolean;
            readonly visible: boolean;
            readonly rect: BoxRect | null;
            readonly box: ScrollBox | null;
          };
        };
        readonly actionItems: readonly {
          readonly rect: BoxRect;
          readonly insideViewport: boolean;
          readonly whiteSpace: string | null;
          readonly overflowWrap: string | null;
        }[];
      };
      readonly resume: {
        readonly visible: boolean;
        readonly card: {
          readonly rect: BoxRect | null;
          readonly box: ScrollBox | null;
        };
      };
    };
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
  readonly scenes: readonly {
    readonly id: string;
    readonly route: string;
    readonly label: string;
  }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly ReportShot[];
  readonly comparisons: readonly {
    readonly scene: string;
    readonly viewportId: string;
    readonly beforeFile: string;
    readonly afterFile: string;
    readonly beforeSha256: string;
    readonly afterSha256: string;
    readonly bytesDiffer: boolean;
    readonly canvas: {
      readonly before: { readonly backingWidth: number | null; readonly backingHeight: number | null } | null;
      readonly after: { readonly backingWidth: number | null; readonly backingHeight: number | null } | null;
      readonly sizeUnchanged: boolean;
    };
  }[];
  readonly assertions: readonly Assertion[];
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

function requireRect(rect: BoxRect | null, label: string): BoxRect {
  expect(rect, label).not.toBeNull();
  if (rect === null) {
    throw new Error(`missing ${label}`);
  }
  return rect;
}

function trackCount(value: string | null): number {
  if (value === null) {
    return 0;
  }
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === 'none') {
    return 0;
  }
  const repeat = /^repeat\((\d+),/.exec(trimmed);
  if (repeat !== null) {
    return Number(repeat[1]);
  }
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function requireBox<T>(value: T | null, label: string): T {
  expect(value, label).not.toBeNull();
  if (value === null) {
    throw new Error(`missing ${label}`);
  }
  return value;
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

function pinnedCommitAvailable(commit: string): boolean {
  return (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
    }).status === 0
  );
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

type CommitReachability =
  | 'object-missing'
  | 'not-referenced-by-origin'
  | 'reachable'
  | 'unreachable'
  | 'unknown-shallow'
  | 'unknown-missing-origin-main'
  | 'git-error';

/**
 * Classify whether the pinned After commit can be proven reachable.
 *
 * The After commit may be a main commit (as with 62ddcc83) or a squash-merged
 * branch commit that no longer exists in a fresh clone. A commit object that
 * only survives in a stale local store or a deleted branch (no
 * `refs/remotes/origin/*` ref contains it) carries no reachability proof, so
 * the guard skips the ancestry assertion. Once an origin ref still contains
 * the commit, it must be an ancestor of `HEAD` or `origin/main`; a still
 * referenced commit that is not reachable keeps failing. A shallow clone or a
 * missing `origin/main` cannot prove the negative answer.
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

function runTempGit(cwd: string, args: readonly string[]): string {
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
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
    `git ${args.join(' ')} failed: ${result.stderr}`,
  ).toBe(0);
  return (result.stdout ?? '').trim();
}

function archiveProductTree(
  commit: string,
): { sha256: string; fileCount: number } | null {
  if (!pinnedCommitAvailable(commit)) {
    return null;
  }
  const root = mkdtempSync(join(tmpdir(), 'plan-2399-zhen-sha-evidence-'));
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

describe('evidence/plan-2399-zhen-sha inventory', () => {
  it('commits exactly the capture script, report, README and 20 screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...EXPECTED_FILES].sort(),
    );
    expect(actualPngFiles).toHaveLength(SHOT_COUNT);
    expect(existsSync(SCRIPT_PATH)).toBe(true);
    expect(existsSync(REPORT_PATH)).toBe(true);
    expect(readme).toContain('Issue #2399');
    expect(readme).toContain('镇煞');
    expect(readme).toContain('Before');
    expect(readme).toContain('After');
  });

  it('pins the Before baseline and After product commit with their tree digests', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2399');
    expect(report.subtask).toBe('t3');
    expect(report.title).toContain('Zhen-Sha');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.rootFontPx).toBe(24);
    expect(report.afterTextScale).toBe('xlarge');
    expect(report.provenance.before).toMatchObject({
      commit: BEFORE_COMMIT,
      short: BEFORE_SHORT,
      root: '.plan/plan-2399-zhen-sha-before',
      productTreeSha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      commit: AFTER_PRODUCT_COMMIT,
      short: AFTER_PRODUCT_SHORT,
      root: '.plan/plan-2399-zhen-sha-after',
      productTreeSha256: AFTER_TREE_SHA256,
      fileCount: AFTER_PRODUCT_FILE_COUNT,
    });
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain('settings.textScale');
    expect(readme).toContain('tests/unit/evidence-plan-2399-zhen-sha.test.ts');
    expect(script).toContain(BEFORE_COMMIT);
    expect(script).toContain(AFTER_PRODUCT_COMMIT);
    expect(script).toContain(BEFORE_TREE_SHA256);
    expect(script).toContain(AFTER_TREE_SHA256);
    expect(extractEvidenceReproPins(readme)).toEqual([
      { commit: BEFORE_COMMIT, short: BEFORE_SHORT },
      { commit: AFTER_PRODUCT_COMMIT, short: AFTER_PRODUCT_SHORT },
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
      node: EXPECTED_NODE_VERSION,
      playwright: EXPECTED_PLAYWRIGHT_VERSION,
      browser: EXPECTED_BROWSER_VERSION,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.scenes.map((scene) => scene.id)).toEqual(SCENE_IDS);
    expect(report.scenes.map((scene) => scene.route.slice(0, 22))).toEqual([
      '#/games/zhen-sha?debug',
      '#/games/zhen-sha',
      '#/games/zhen-sha?debug',
      '#/games/zhen-sha?debug',
      '#/games/zhen-sha?debug',
    ]);
    expect(report.scenes[0]?.route).toBe('#/games/zhen-sha?debug=1');
    expect(report.scenes[1]?.route).toBe('#/games/zhen-sha');
    expect(report.scenes[2]?.route).toBe(
      `#/games/zhen-sha?debug=1&ghost=${GHOST_CODE}`,
    );
    expect(report.scenes[3]?.route).toBe('#/games/zhen-sha?debug=1');
    expect(report.scenes[4]?.route).toBe('#/games/zhen-sha?debug=1');
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.screenshots.map((shot) => shot.file)).toEqual(
      EXPECTED_FILES,
    );
  });

  it('documents that the separate index task owns the docs/screenshots index entry', () => {
    expect(readme).toContain('docs/screenshots/README.md');
    expect(readme).toContain('汇总索引任务');
  });
});

describe('evidence/plan-2399-zhen-sha screenshots', () => {
  it('pins every PNG byte count, dimension and sha256 in the report and README', () => {
    expect(report.screenshots).toHaveLength(SHOT_COUNT);
    expect(report.screenshots.map((shot) => shot.file).sort()).toEqual(
      actualPngFiles,
    );
    const readmeLinks = [
      ...readme.matchAll(/\[[^\]]*\]\(([^)]+)\)/g),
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
      expect(shot.viewportId).toBe(`${String(shot.viewport.width)}x${String(shot.viewport.height)}`);
      expect(shot.theme).toBe('dark');
      expect(shot.reducedMotion).toBe('reduce');
      expect(shot.dpr).toBe(1);
      expect(shot.locale).toBe('zh-CN');
      expect(shot.timezone).toBe('UTC');
      expect(shot.assertions.every((item) => item.pass), shot.file).toBe(true);
      const names = shot.assertions.map((item) => item.name);
      for (const required of [
        'root font size is pinned to the 24px xlarge baseline',
        'phase text-scale attribute matches the capture contract',
        'phase text-scale storage matches the capture contract',
        'page rendered the requested Zhen-Sha scene state',
        'page emitted no pageerror',
        'page emitted no console.error',
        'page made no fetch, XHR or WebSocket requests',
        'canvas backing store stays the logical 360x560 stage',
        'announcer stays visually hidden',
        'PNG dimensions equal the named viewport',
      ]) {
        expect(names, `${shot.file} ${required}`).toContain(required);
      }
      if (shot.phase === 'after') {
        for (const required of [
          'heading, stage, hints, main and panel do not overlap',
          'gesture / control / tutorial / note copy wraps at the enlarged root',
          'page has no horizontal scroll',
        ]) {
          expect(names, `${shot.file} ${required}`).toContain(required);
        }
        if (shot.scene === 'settlement' || shot.scene === 'resume') {
          expect(
            names,
            `${shot.file} overlay card fits the viewport and its content wraps without scrolling`,
          ).toContain(
            'overlay card fits the viewport and its content wraps without scrolling',
          );
        }
      }
      const row = readmeRow(shot.file);
      expect(row, shot.file).toContain(`| ${String(shot.bytes)} |`);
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
      if (shot.viewport.width <= 560) {
        expect(shot.state.rootScrollWidth, shot.file).toBeGreaterThan(
          shot.state.rootClientWidth + 1,
        );
      } else {
        expect(shot.state.rootScrollWidth, shot.file).toBeLessThanOrEqual(
          shot.state.rootClientWidth + 1,
        );
      }
      expect(shot.state.tier, shot.file).toBeNull();
      expect(shot.state.storage.textScale, shot.file).toBeNull();
      expect(shot.state.storage.tutorial, shot.file).toBeNull();
      expect(shot.state.game.overlay.visible, shot.file).toBe(
        shot.scene === 'settlement' || shot.scene === 'resume',
      );
    }
    for (const shot of afterShots) {
      expect(shot.state.rootFontSize, shot.file).toBe('24px');
      expect(shot.state.tier, shot.file).toBe('xlarge');
      expect(shot.state.storage.textScale, shot.file).toBe('xlarge');
      expect(shot.state.storage.tutorial, shot.file).toBe(
        shot.scene === 'tutorial' ? null : 'done',
      );
    }
  });

  it('keeps the canvas backing size and stage aspect identical across Before and After', () => {
    expect(report.comparisons).toHaveLength(SHOT_COUNT / 2);
    for (const shot of report.screenshots) {
      const game = shot.state.game;
      expect(game.canvas.backingWidth, shot.file).toBe(360);
      expect(game.canvas.backingHeight, shot.file).toBe(560);
      expect(game.canvas.rect, shot.file).not.toBeNull();
      expect(requireRect(game.canvas.rect, `${shot.file} canvas`).width, shot.file).toBeGreaterThan(0);
      expect(game.stage.aspectRatio, shot.file).toBe('9 / 14');
      expect(trackCount(game.layout.gridTemplateColumns), shot.file).toBe(
        shot.viewport.width <= 560 ? 1 : 2,
      );
    }
    for (const item of report.comparisons) {
      expect(item.bytesDiffer, `${item.scene}@${item.viewportId}`).toBe(true);
      expect(item.canvas.sizeUnchanged, `${item.scene}@${item.viewportId}`).toBe(true);
      expect(item.canvas.before, `${item.scene}@${item.viewportId}`).toMatchObject({
        backingWidth: 360,
        backingHeight: 560,
      });
      expect(item.canvas.after, `${item.scene}@${item.viewportId}`).toMatchObject({
        backingWidth: 360,
        backingHeight: 560,
      });
      expect(item.beforeFile, `${item.scene}@${item.viewportId}`).toBe(
        `before-${item.scene}-${item.viewportId}.png`,
      );
      expect(item.afterFile, `${item.scene}@${item.viewportId}`).toBe(
        `after-${item.scene}-${item.viewportId}.png`,
      );
    }
    expect(report.assertions.every((item) => item.pass)).toBe(true);
    expect(report.assertions.map((item) => item.name)).toEqual(
      expect.arrayContaining([
        `all ${String(SHOT_COUNT)} screenshots pass their per-shot DOM, layout and state assertions`,
        'every Before / After pair has different screenshot bytes',
        'canvas backing size is unchanged by the text scale in every pair',
      ]),
    );
  });

  it('reproduces the Before clipping and keeps After inside the viewport with 44px actions', () => {
    for (const shot of beforeShots) {
      expect(shot.state.game.hud.flexWrap, shot.file).toBe('nowrap');
      for (const row of shot.state.game.rows) {
        expect(row.flexWrap, shot.file).toBe('nowrap');
      }
      if (shot.scene === 'settlement') {
        const phone = shot.viewport.width <= 560;
        const settlement = shot.state.game.settlement;
        expect(settlement.cardMaxWidth, shot.file).toBe('340px');
        expect(settlement.cardPadding, shot.file).toBe(
          phone ? '10px' : '12px',
        );
        expect(settlement.cardGap, shot.file).toBe(phone ? '5px' : '7px');
        expect(settlement.canvas.maxWidth, shot.file).toBe(
          phone ? '150px' : '260px',
        );
        expect(settlement.stats.cells, shot.file).toHaveLength(4);
        expect(
          settlement.stats.cells.every(
            (cell) => cell.flexDirection === 'column',
          ),
          shot.file,
        ).toBe(true);
        expect(settlement.actions.gap, shot.file).toBe(
          phone ? '6px' : '8px',
        );
        expect(settlement.actionItems, shot.file).toHaveLength(6);
        const overlayBox = requireBox(
          shot.state.game.overlay.box,
          `${shot.file} overlay box`,
        );
        expect(overlayBox.scrollHeight, shot.file).toBeGreaterThan(
          overlayBox.clientHeight + 1,
        );
        const cardRect = requireRect(
          shot.state.game.overlayCard.rect,
          `${shot.file} overlay card`,
        );
        expect(
          settlement.actionItems.some((item) => !item.insideViewport) ||
            cardRect.bottom > shot.viewport.height + 1,
          shot.file,
        ).toBe(true);
      }
    }
    for (const shot of afterShots) {
      const phone = shot.viewport.width <= 560;
      expect(shot.state.rootScrollWidth, shot.file).toBeLessThanOrEqual(
        shot.state.rootClientWidth + 1,
      );
      expect(
        shot.state.overflow.overflowingElements.every(
          (item) => !item.withinGame,
        ),
        shot.file,
      ).toBe(true);
      expect(shot.state.overflow.horizontalOverflowers, shot.file).toEqual([]);
      expect(shot.state.common.controls.minHeight, shot.file).toBeGreaterThanOrEqual(44);
      expect(shot.state.common.controls.outsideHorizontally, shot.file).toBe(0);
      expect(shot.state.common.controls.clippedHorizontally, shot.file).toBe(0);
      expect(shot.state.game.hud.flexWrap, shot.file).toBe('wrap');
      expect(Number.parseFloat(shot.state.game.hud.minWidth ?? 'NaN'), shot.file).toBe(0);
      expect(shot.state.game.hud.maxWidth, shot.file).toBe('100%');
      for (const item of shot.state.game.hud.stats) {
        expect(Number.parseFloat(item.minWidth ?? 'NaN'), shot.file).toBe(0);
      }
      expect(shot.state.common.controlList.ddOverflowWrap, shot.file).toBe(
        'anywhere',
      );
      expect(shot.state.common.controlList.kbdWhiteSpace, shot.file).toBe(
        'normal',
      );
      for (const row of shot.state.game.rows) {
        expect(row.flexWrap, shot.file).toBe('wrap');
        expect(row.strong?.overflowWrap, shot.file).toBe('anywhere');
      }
      expect(shot.state.game.gestureNote.overflowWrap, shot.file).toBe(
        'anywhere',
      );
      expect(shot.state.game.gestureNote.whiteSpace, shot.file).toBe('normal');
      expect(
        Number.parseFloat(shot.state.game.gestureNote.fontSize ?? '0'),
        shot.file,
      ).toBeGreaterThan(16);
      expect(shot.state.game.note.overflowWrap, shot.file).toBe('anywhere');
      expect(shot.state.game.note.whiteSpace, shot.file).toBe('normal');
      expect(shot.state.common.panelCards, shot.file).toHaveLength(2);
      for (const card of shot.state.common.panelCards) {
        expect(card.overflowX, shot.file).toBe('auto');
        expect(card.overflowWrap, shot.file).toBe('anywhere');
        const rect = requireRect(card.rect, `${shot.file} panel card`);
        expect(rect.left, shot.file).toBeGreaterThanOrEqual(-1);
        expect(rect.right, shot.file).toBeLessThanOrEqual(shot.viewport.width + 1);
        expect(requireBox(card.box, `${shot.file} panel card box`).scrollWidth, shot.file).toBeLessThanOrEqual(
          requireBox(card.box, `${shot.file} panel card box`).clientWidth + 1,
        );
      }
      if (phone) {
        expect(shot.state.game.hints.order, shot.file).toBe('0');
        expect(trackCount(shot.state.game.hints.gridTemplateColumns), shot.file).toBe(1);
        expect(shot.state.game.hints.items.length, shot.file).toBe(3);
        for (const item of shot.state.game.hints.items) {
          expect(item.overflowWrap, shot.file).toBe('anywhere');
          expect(item.whiteSpace, shot.file).toBe('normal');
          expect(Number.parseFloat(item.fontSize ?? '0'), shot.file).toBeGreaterThan(16);
        }
        const stage = requireRect(shot.state.game.stage.rect, `${shot.file} stage`);
        const hints = requireRect(shot.state.game.hints.rect, `${shot.file} hints`);
        expect(stage.top, shot.file).toBeLessThan(shot.viewport.height);
        expect(
          Math.min(stage.bottom, shot.viewport.height) - Math.max(stage.top, 0),
          shot.file,
        ).toBeGreaterThanOrEqual(200);
        expect(hints.top, shot.file).toBeGreaterThanOrEqual(stage.bottom - 1);
      } else {
        expect(
          requireRect(shot.state.game.stage.rect, `${shot.file} stage`).bottom,
          shot.file,
        ).toBeLessThanOrEqual(shot.viewport.height + 1);
        expect(trackCount(shot.state.game.layout.gridTemplateColumns), shot.file).toBe(2);
        expect(trackCount(shot.state.common.panelActions.gridTemplateColumns), shot.file).toBe(1);
        expect(requireRect(shot.state.game.panel.rect, `${shot.file} panel`).width, shot.file).toBeLessThanOrEqual(480.5);
      }
      if (shot.scene === 'settlement' || shot.scene === 'resume') {
        const overlay = shot.state.game.overlay;
        expect(overlay.visible, shot.file).toBe(true);
        expect(overlay.position, shot.file).toBe(phone ? 'fixed' : 'absolute');
        expect(overlay.display, shot.file).toBe('flex');
        expect(overlay.overflowX, shot.file).toBe('hidden');
        expect(overlay.overflowY, shot.file).toBe('auto');
        expect(overlay.overscrollBehavior, shot.file).toBe('contain');
        if (phone) {
          expect(overlay.zIndex, shot.file).toBe('40');
          expect(overlay.padding, shot.file).toBe('10px');
          expect(shot.state.game.stage.zIndex, shot.file).toBe('30');
        }
        const overlayBox = requireBox(overlay.box, `${shot.file} overlay box`);
        expect(overlayBox.scrollHeight, shot.file).toBeLessThanOrEqual(
          overlayBox.clientHeight + 1,
        );
        const card = shot.state.game.overlayCard;
        expect(card.exists, shot.file).toBe(true);
        expect(card.overflowWrap, shot.file).toBe('anywhere');
        expect(card.maxWidth, shot.file).toMatch(/^min\(100%, [\d.]+px\)$/);
        const cardBox = requireBox(card.box, `${shot.file} overlay card box`);
        expect(cardBox.scrollHeight, shot.file).toBeLessThanOrEqual(
          cardBox.clientHeight + 1,
        );
        const cardRect = requireRect(card.rect, `${shot.file} overlay card`);
        expect(cardRect.top, shot.file).toBeGreaterThanOrEqual(-1);
        expect(cardRect.bottom, shot.file).toBeLessThanOrEqual(shot.viewport.height + 1);
        expect(cardRect.left, shot.file).toBeGreaterThanOrEqual(-1);
        expect(cardRect.right, shot.file).toBeLessThanOrEqual(shot.viewport.width + 1);
        const expectedActions = shot.scene === 'settlement' ? 6 : 2;
        expect(shot.state.game.settlement.actionItems.length, shot.file).toBe(
          expectedActions,
        );
        for (const item of shot.state.game.settlement.actionItems) {
          expect(item.insideViewport, shot.file).toBe(true);
          expect(item.rect.height, shot.file).toBeGreaterThanOrEqual(44);
          expect(item.rect.width, shot.file).toBeGreaterThanOrEqual(44);
          expect(item.whiteSpace, shot.file).toBe('normal');
          expect(item.overflowWrap, shot.file).toBe('anywhere');
        }
      }
      if (shot.scene === 'settlement') {
        const settlement = shot.state.game.settlement;
        expect(settlement.visible, shot.file).toBe(true);
        expect(settlement.canvas.backingWidth, shot.file).toBe(1080);
        expect(settlement.canvas.backingHeight, shot.file).toBe(1440);
        expect(
          Number.parseFloat(settlement.canvas.maxWidth ?? 'Infinity'),
          shot.file,
        ).toBeLessThanOrEqual(phone ? 96 : 120);
        expect(trackCount(settlement.stats.gridTemplateColumns), shot.file).toBe(2);
        expect(settlement.stats.gap, shot.file).toBe('4px 6px');
        expect(settlement.stats.cells, shot.file).toHaveLength(4);
        for (const cell of settlement.stats.cells) {
          expect(cell.flexDirection, shot.file).toBe('row');
          expect(cell.flexWrap, shot.file).toBe('wrap');
          expect(cell.padding, shot.file).toBe('3px 6px');
          expect(cell.dtOverflowWrap, shot.file).toBe('anywhere');
          expect(cell.ddOverflowWrap, shot.file).toBe('anywhere');
          expect(cell.dtWhiteSpace, shot.file).toBe('normal');
          expect(cell.ddWhiteSpace, shot.file).toBe('normal');
        }
        expect(settlement.actions.gap, shot.file).toBe('5px');
        expect(Number.parseFloat(settlement.actions.minWidth ?? 'NaN'), shot.file).toBe(0);
        expect(settlement.actions.maxWidth, shot.file).toBe('100%');
        for (const wrapper of Object.values(settlement.wrappers)) {
          expect(wrapper.exists, shot.file).toBe(true);
          expect(wrapper.visible, shot.file).toBe(true);
          const rect = requireRect(wrapper.rect, `${shot.file} wrapper`);
          expect(rect.left, shot.file).toBeGreaterThanOrEqual(-1);
          expect(rect.right, shot.file).toBeLessThanOrEqual(shot.viewport.width + 1);
          expect(rect.top, shot.file).toBeGreaterThanOrEqual(-1);
          expect(rect.bottom, shot.file).toBeLessThanOrEqual(shot.viewport.height + 1);
          const box = requireBox(wrapper.box, `${shot.file} wrapper box`);
          expect(box.scrollWidth, shot.file).toBeLessThanOrEqual(box.clientWidth + 1);
        }
      }
      if (shot.scene === 'resume') {
        expect(shot.state.game.resume.visible, shot.file).toBe(true);
        const card = requireRect(shot.state.game.resume.card.rect, `${shot.file} resume card`);
        expect(card.bottom, shot.file).toBeLessThanOrEqual(shot.viewport.height + 1);
      }
      if (shot.scene === 'tutorial') {
        const copy = shot.state.game.tutorial.copy;
        expect(copy.text, shot.file).toContain('等它出手');
        expect(copy.overflowWrap, shot.file).toBe('anywhere');
        expect(copy.whiteSpace, shot.file).toBe('normal');
        expect(Number.parseFloat(copy.fontSize ?? '0'), shot.file).toBeGreaterThan(16);
      }
      if (shot.scene === 'ghost') {
        expect(shot.state.game.ghost.rowVisible, shot.file).toBe(true);
        expect(shot.state.game.ghost.rowFlexWrap, shot.file).toBe('wrap');
        expect(shot.state.game.ghost.rowText, shot.file).toContain('幽灵');
      }
    }
    const beforeSettlement = beforeShots.filter(
      (shot) => shot.scene === 'settlement',
    );
    expect(beforeSettlement).toHaveLength(2);
    for (const shot of beforeSettlement) {
      const phone = shot.viewport.width <= 560;
      expect(shot.state.game.overlay.position, shot.file).toBe(
        phone ? 'fixed' : 'absolute',
      );
      expect(shot.state.game.settlement.cardMaxWidth, shot.file).toBe('340px');
      expect(shot.state.game.settlement.cardPadding, shot.file).toBe(
        phone ? '10px' : '12px',
      );
      expect(shot.state.game.settlement.cardGap, shot.file).toBe(
        phone ? '5px' : '7px',
      );
      expect(shot.state.game.settlement.canvas.maxWidth, shot.file).toBe(
        phone ? '150px' : '260px',
      );
      expect(shot.state.game.settlement.actions.gap, shot.file).toBe(
        phone ? '6px' : '8px',
      );
      const overlayBox = requireBox(
        shot.state.game.overlay.box,
        `${shot.file} overlay box`,
      );
      expect(overlayBox.scrollHeight, shot.file).toBeGreaterThan(
        overlayBox.clientHeight + 1,
      );
      const someActionOutside = shot.state.game.settlement.actionItems.some(
        (item) => !item.insideViewport,
      );
      const cardRect = requireRect(
        shot.state.game.overlayCard.rect,
        `${shot.file} overlay card`,
      );
      expect(
        someActionOutside || cardRect.bottom > shot.viewport.height + 1,
        shot.file,
      ).toBe(true);
    }
  });
});

describe('evidence/plan-2399-zhen-sha provenance', () => {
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

  it('keeps the After product commit reachable while origin still references it', () => {
    const shallow = gitAt(ROOT, ['rev-parse', '--is-shallow-repository']);
    expect(shallow.status).toBe(0);
    if (!afterObjectAvailable || shallow.stdout.trim() === 'true') {
      return;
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
    const sandbox = mkdtempSync(
      join(tmpdir(), 'plan-2399-zhen-sha-reachability-'),
    );
    try {
      runTempGit(sandbox, ['init', '-q', '-b', 'main']);
      runTempGit(sandbox, ['commit', '--allow-empty', '-m', 'before']);
      const before = runTempGit(sandbox, ['rev-parse', 'HEAD']);
      runTempGit(sandbox, ['checkout', '-q', '-b', 'after']);
      runTempGit(sandbox, ['commit', '--allow-empty', '-m', 'after']);
      const after = runTempGit(sandbox, ['rev-parse', 'HEAD']);
      runTempGit(sandbox, ['checkout', '-q', 'main']);
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/main', before]);

      // A squash-merged PR leaves the commit object only in a stale local
      // store with no origin ref; that carries no proof either way and passes.
      expect(commitReachability(sandbox, after)).toBe(
        'not-referenced-by-origin',
      );
      expect(commitReachability(sandbox, '0'.repeat(40))).toBe('object-missing');
      // While an origin branch still references the commit, it must be an
      // ancestor of HEAD or origin/main; otherwise the guard keeps failing.
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/after', after]);
      expect(commitReachability(sandbox, after)).toBe('unreachable');
      runTempGit(sandbox, ['update-ref', 'refs/remotes/origin/main', after]);
      expect(commitReachability(sandbox, after)).toBe('reachable');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, 30_000);
});
