import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACHIEVEMENT_PROGRESS_VERSION,
  type AchievementGameId,
  type AchievementProgress,
} from '../../src/share/achievements';
import {
  newlyUnlockedAchievements,
  nextAchievement,
} from '../../src/share/achievement-feedback';
import { formatNextAchievement } from '../../src/games/achievement-settlement';
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE,
  BEFORE_PRODUCT_TREE_SHA256,
  SETTLEMENT_GAME_VIEWS,
  assertPhaseMarkers,
  digestProductTreeFiles,
} from '../../evidence/plan-1412/provenance.mjs';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

type Phase = 'before' | 'after';
type GameId = 'snake' | 'tetris' | '2048' | 'breakout';
type ViewportName = '1440x1000' | '320x640';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

interface UnlockedItem {
  readonly id: string;
  readonly text: string;
  readonly box: Box | null;
}

interface ActionButton {
  readonly testid: string;
  readonly text: string;
  readonly box: Box | null;
  readonly inFrame: boolean;
}

interface Probe {
  readonly phase: Phase;
  readonly game: GameId;
  readonly status: string;
  readonly debugStatus: string | null;
  readonly overlayTitle: string;
  readonly overlayBody: string;
  readonly overlayScore: string;
  readonly documentTitle: string;
  readonly hash: string;
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scroll: {
    readonly scrollX: number;
    readonly scrollY: number;
    readonly documentWidth: number;
    readonly clientWidth: number;
    readonly documentHeight: number;
    readonly clientHeight: number;
    readonly overflowX: number;
  };
  readonly overlay: {
    readonly box: Box | null;
    readonly hidden: boolean | null;
    readonly scrollWidth: number | null;
    readonly clientWidth: number | null;
    readonly overflowX: number | null;
  };
  readonly feedbackCount: number;
  readonly feedbackBox: Box | null;
  readonly feedbackInFrame: boolean;
  readonly feedbackVisible: boolean;
  readonly feedbackPlacement: boolean;
  readonly feedbackParentTestId: string | null;
  readonly unlocked: readonly UnlockedItem[];
  readonly unlockedIds: readonly string[];
  readonly unlockedTexts: readonly string[];
  readonly next: {
    readonly text: string;
    readonly state: string | null;
    readonly box: Box | null;
    readonly inFrame: boolean;
  };
  readonly overlayActionsChildren: readonly string[];
  readonly actionButtons: readonly ActionButton[];
  readonly allActionsInFrame: boolean;
  readonly overlaps: readonly string[];
  readonly storage: Readonly<Record<string, string>>;
}

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly fullPage: boolean;
  readonly deviceScaleFactor: number;
  readonly engine: string;
  readonly route: string;
  readonly hash: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
  readonly probe: Probe;
}

interface SeededProgress {
  readonly version: 1;
  readonly plays: Readonly<Record<AchievementGameId, number>>;
  readonly dailyDays: number;
}

interface ScenarioGame {
  readonly id: GameId;
  readonly title: string;
  readonly route: string;
  readonly hash: string;
  readonly state: string;
  readonly overlayTitle: string;
  readonly seededProgress: SeededProgress;
  readonly expectedUnlocks: readonly string[];
  readonly expectedUnlockTexts: readonly string[];
  readonly expectedNextText: string;
  readonly expectedProgressCount: number;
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
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
      readonly manifest: string;
    };
    readonly after: {
      readonly commit: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
      readonly manifest: string;
    };
  };
  readonly scenario: {
    readonly state: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly deviceScaleFactor: number;
    readonly engine: string;
    readonly screenshot: string;
    readonly viewports: readonly {
      readonly name: ViewportName;
      readonly width: number;
      readonly height: number;
    }[];
    readonly progressStorageKey: string;
    readonly games: readonly ScenarioGame[];
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly dpr: string;
    readonly platform: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly engine: string;
  };
  readonly rows: readonly CaptureRow[];
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1412';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PROVENANCE_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const DOCS_SCREENSHOTS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_SCREENSHOTS_README_PATH = join(DOCS_SCREENSHOTS_DIR, 'README.md');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const SOURCE_INDEX_HEADING =
  '## 四款游戏结算成就 Before/After 来源（Issue #1412 / 子任务 2）';
const FIXED_ARCHIVE_PROVENANCE =
  `证据来自两棵固定归档树（Before \`${BEFORE_PRODUCT_SHORT}\`、After \`${AFTER_PRODUCT_SHORT}\`），` +
  '不是当前工作树：当前 `main` 可能已有后续产品改动，复采与 provenance 校验一律以按固定 commit 展开的归档树为准。';
// Evidence provenance is pinned to the two fixed archived trees, not to
// whatever product files the current main/worktree happens to contain.
const STALE_WORKTREE_EQUALITY =
  /当前工作树[^。]{0,60}?与\s*After[^。]{0,20}?相同/;
const PROGRESS_STORAGE_KEY = 'playground:v1:achievement.progress';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_IMAGE_TAG = 'v1.64.1-noble';
const FIXED_BROWSER_VERSION = '156.0.8078.80';
const PLATFORM = 'linux/amd64';
const GAME_ORDER = ['snake', 'tetris', '2048', 'breakout'] as const;
const TETRIS_STACK_BOARD = [
  '..........',
  '..........',
  ...Array.from({ length: 18 }, () => '.IIIIIIIII'),
].join('/');
const BOARD_2048 = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';
const EXPECTED_HASHES: Readonly<Record<GameId, string>> = {
  snake: '#/games/snake?debug=1&food=0,0',
  tetris:
    '#/games/tetris?debug=1&seed=135&piece=O&board=' +
    encodeURIComponent(TETRIS_STACK_BOARD),
  '2048': `#/games/2048?debug=1&seed=135&board=${encodeURIComponent(BOARD_2048)}`,
  breakout:
    '#/games/breakout?debug=1&seed=7&lives=1&ball=' +
    encodeURIComponent('240,700,0,320'),
};
const GAME_SPECS: Readonly<
  Record<
    GameId,
    {
      readonly title: string;
      readonly route: string;
      readonly overlayTitle: string;
      readonly expectedUnlocks: readonly string[];
      readonly expectedNextText: string;
    }
  >
> = {
  snake: {
    title: '贪食蛇',
    route: '#/games/snake',
    overlayTitle: '撞上了',
    expectedUnlocks: ['snake.ten', 'plays-10'],
    expectedNextText: '下一枚：俄罗斯方块·首局，还差 1 局',
  },
  tetris: {
    title: '俄罗斯方块',
    route: '#/games/tetris',
    overlayTitle: '堆到顶了',
    expectedUnlocks: ['tetris.ten', 'plays-10'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
  },
  '2048': {
    title: '2048',
    route: '#/games/2048',
    overlayTitle: '新纪录！',
    expectedUnlocks: ['2048.ten', 'plays-10'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
  },
  breakout: {
    title: '打砖块',
    route: '#/games/breakout',
    overlayTitle: '生命用完了',
    expectedUnlocks: ['breakout.ten', 'plays-10'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
  },
};

const SHOTS = [
  { file: 'before-snake-settlement-1440x1000.png', phase: 'before', game: 'snake', viewport: '1440x1000', width: 1440, height: 1000, bytes: 376619, sha256: '24fb2593ef6110b3409ff12291ceb0a47d92c1fb9a9aae15b15c51cf276b00d9' },
  { file: 'before-snake-settlement-320x640.png', phase: 'before', game: 'snake', viewport: '320x640', width: 320, height: 640, bytes: 113364, sha256: '1ba7eef9268ed0d97bafb54c322e64a18b939b3b9b95bd615877d4c63ed16adb' },
  { file: 'before-tetris-settlement-1440x1000.png', phase: 'before', game: 'tetris', viewport: '1440x1000', width: 1440, height: 1000, bytes: 357218, sha256: 'b4196d554bf75e7286b7ee7f4153ef286b221114994a56ef54b06c0d73a1d745' },
  { file: 'before-tetris-settlement-320x640.png', phase: 'before', game: 'tetris', viewport: '320x640', width: 320, height: 640, bytes: 141184, sha256: '5c5eea99da49c37617278aaacd069180c0ecf54ed75777399494abf319cd5911' },
  { file: 'before-2048-settlement-1440x1000.png', phase: 'before', game: '2048', viewport: '1440x1000', width: 1440, height: 1000, bytes: 391507, sha256: '17aeefb779146b6f908a8a1a7a22d096329ddabf65f4cfec68c868d15f09c3ba' },
  { file: 'before-2048-settlement-320x640.png', phase: 'before', game: '2048', viewport: '320x640', width: 320, height: 640, bytes: 135714, sha256: '7db9a383678b685e651cbd4e1c528b3c85092001c14273b72f10fea2349419d4' },
  { file: 'before-breakout-settlement-1440x1000.png', phase: 'before', game: 'breakout', viewport: '1440x1000', width: 1440, height: 1000, bytes: 359461, sha256: '099bdf16da7e49d1c743adf27e25cd7475cbaacb5fa51fc9b361809a7918a363' },
  { file: 'before-breakout-settlement-320x640.png', phase: 'before', game: 'breakout', viewport: '320x640', width: 320, height: 640, bytes: 132701, sha256: '56e94dfe47db01d8f849023e843ec1157121b0b5d68d4dea31db604b9481e8c3' },
  { file: 'after-snake-settlement-1440x1000.png', phase: 'after', game: 'snake', viewport: '1440x1000', width: 1440, height: 1000, bytes: 385580, sha256: '7b5083e258a5e48c2ec36fd9e26c9a999de9fdde5e2d564842c0559c4bd03620' },
  { file: 'after-snake-settlement-320x640.png', phase: 'after', game: 'snake', viewport: '320x640', width: 320, height: 640, bytes: 116290, sha256: '6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881' },
  { file: 'after-tetris-settlement-1440x1000.png', phase: 'after', game: 'tetris', viewport: '1440x1000', width: 1440, height: 1000, bytes: 359338, sha256: '1d57dcb7f15fcdcd93be5e39db89863fd021a2e98d3d6b670f7d9ac042620e9b' },
  { file: 'after-tetris-settlement-320x640.png', phase: 'after', game: 'tetris', viewport: '320x640', width: 320, height: 640, bytes: 124122, sha256: 'f7ec5a1226679fe3f98bc212019c3f64d8900a9d48defe5f972e24362c0d7a70' },
  { file: 'after-2048-settlement-1440x1000.png', phase: 'after', game: '2048', viewport: '1440x1000', width: 1440, height: 1000, bytes: 393302, sha256: 'e344b131ce17b0b2d23d790d25662925b273ab0480ec81ba5d98b9ca0cf72480' },
  { file: 'after-2048-settlement-320x640.png', phase: 'after', game: '2048', viewport: '320x640', width: 320, height: 640, bytes: 133242, sha256: 'e2a1ea5cb09566606aad8b5307d48b8f92196cd78bb8cee11253435c4a19ca43' },
  { file: 'after-breakout-settlement-1440x1000.png', phase: 'after', game: 'breakout', viewport: '1440x1000', width: 1440, height: 1000, bytes: 366928, sha256: '1bb2440b1a66e995e3d7a69d09729a7c6b82424435c3ea5eaf9f34d9b5cececf' },
  { file: 'after-breakout-settlement-320x640.png', phase: 'after', game: 'breakout', viewport: '320x640', width: 320, height: 640, bytes: 115483, sha256: '6bf7cd41f834a301c9c3bda8d785248b963c97bf6467dd20aa5292ac6019696a' },
] as const;

const EXPECTED_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'capture.mjs',
  'capture-report.json',
  'before-product-tree.json',
  'after-product-tree.json',
  'provenance.mjs',
  'provenance.d.mts',
].sort();
const SHOT_MAP = new Map<string, (typeof SHOTS)[number]>(
  SHOTS.map((shot) => [shot.file, shot]),
);
const REPORT_TEXT = readFileSync(REPORT_PATH, 'utf8');
const REPORT = JSON.parse(REPORT_TEXT) as CaptureReport;

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function readPng(buffer: Buffer): { readonly width: number; readonly height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function section(text: string, heading: string): string {
  const marker = `\n${heading}\n`;
  const start = text.indexOf(marker);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const bodyStart = start + marker.length;
  const end = text.indexOf('\n## ', bodyStart);
  return text.slice(bodyStart, end === -1 ? undefined : end);
}

function localLinks(text: string): readonly string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const raw = match[1];
    if (raw === undefined) continue;
    if (/^(?:https?:|mailto:|#)/.test(raw)) continue;
    const clean = raw.replace(/^<|>$/g, '').split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') targets.push(clean);
  }
  return targets;
}

function expectBoxInViewport(box: Box | null, viewport: { width: number; height: number }): Box {
  expect(box, 'box should exist').not.toBeNull();
  if (box === null) throw new Error('box should exist');
  expect(box.width).toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);
  expect(box.x).toBeGreaterThanOrEqual(-0.5);
  expect(box.y).toBeGreaterThanOrEqual(-0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5);
  return box;
}

function overlaps(left: Box, right: Box): boolean {
  return (
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x) > 0.5 &&
    Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y) > 0.5
  );
}

function expectedActions(phase: Phase, game: GameId): readonly string[] {
  if (phase === 'before') {
    return ['BUTTON', 'report-save-action', 'challenge-action'];
  }
  return game === '2048'
    ? ['BUTTON', 'report-save-action', 'achievement-feedback', 'challenge-action']
    : ['BUTTON', 'report-save-action', 'challenge-action', 'achievement-feedback'];
}

function expectedAssertionNames(phase: Phase, game: GameId): readonly string[] {
  const common = [
    'no-page-errors',
    `${game}-gameover`,
    'overlay-title',
    'route-hash',
    'no-horizontal-overflow',
    'overlay-no-horizontal-overflow',
    'save-and-challenge-actions',
    'overlay-action-structure',
  ];
  if (phase === 'before') {
    return [...common, 'no-achievement-feedback', 'progress-saved', 'png-matches-viewport'];
  }
  return [
    ...common,
    'single-achievement-feedback',
    'feedback-placement',
    'feedback-visible',
    'unlocked-badges',
    'unlocked-texts',
    'next-badge-text',
    'feedback-in-frame',
    'next-in-frame',
    'feedback-no-overlap',
    'action-buttons-in-frame',
    'progress-saved',
    'png-matches-viewport',
  ];
}

function seeded(gameId: GameId): SeededProgress {
  const plays: Record<AchievementGameId, number> = {
    snake: 0,
    tetris: 0,
    '2048': 0,
    breakout: 0,
    minesweeper: 0,
    'zhen-sha': 0,
  };
  plays[gameId] = 9;
  return { version: ACHIEVEMENT_PROGRESS_VERSION, plays, dailyDays: 2 };
}

function afterProgress(gameId: GameId): AchievementProgress {
  const progress = seeded(gameId);
  const plays: Record<AchievementGameId, number> = { ...progress.plays };
  plays[gameId] = 10;
  return { version: ACHIEVEMENT_PROGRESS_VERSION, plays, dailyDays: progress.dailyDays };
}

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFixtureTree(root: string, phase: Phase): void {
  mkdirSync(join(root, 'src', 'games', 'snake'), { recursive: true });
  mkdirSync(join(root, 'src', 'games', 'tetris'), { recursive: true });
  mkdirSync(join(root, 'src', 'games', '2048'), { recursive: true });
  mkdirSync(join(root, 'src', 'games', 'breakout'), { recursive: true });
  mkdirSync(join(root, 'src', 'share'), { recursive: true });
  const marker = phase === 'before' ? '' : 'createAchievementSettlement readAchievementProgress achievementSettlement\n';
  for (const relativePath of Object.values(SETTLEMENT_GAME_VIEWS)) {
    writeFileSync(join(root, relativePath), `export const view = 1;\n${marker}`);
  }
  if (phase === 'after') {
    writeFileSync(
      join(root, 'src', 'games', 'achievement-settlement.ts'),
      [
        'export function createAchievementSettlement() {',
        "  element.dataset.testid = 'achievement-feedback';",
        "  nextRow.dataset.testid = 'achievement-next';",
        '  const newlyUnlockedAchievements = [];',
        '  const nextAchievement = null;',
        '}',
        '',
      ].join('\n'),
    );
    writeFileSync(join(root, 'src', 'share', 'achievement-feedback.ts'), 'export {};\n');
  }
}

/**
 * A complete minimal product tree for `prepareRoot`: phase markers from
 * `writeFixtureTree` plus every required product root `computeProductTreeDigest`
 * hashes, so a drifted fixture fails on the digest guard rather than on a
 * missing root.
 */
function writeMinimalProductTree(root: string, phase: Phase): void {
  writeFixtureTree(root, phase);
  writeFileSync(join(root, 'index.html'), '<!doctype html>\n');
  writeFileSync(join(root, 'package.json'), '{"name":"plan-1412-fixture","private":true}\n');
  writeFileSync(
    join(root, 'package-lock.json'),
    '{"name":"plan-1412-fixture","lockfileVersion":3}\n',
  );
  writeFileSync(join(root, 'tsconfig.json'), '{}\n');
  writeFileSync(join(root, 'vite.config.ts'), 'export default {};\n');
  mkdirSync(join(root, 'public'), { recursive: true });
  writeFileSync(
    join(root, 'public', 'favicon.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n',
  );
}

describe('evidence/plan-1412 committed file set and PNG bytes', () => {
  it('contains exactly the sixteen PNGs, README, script, report, provenance and manifests', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(SHOTS).toHaveLength(16);
    expect(new Set(SHOTS.map((shot) => shot.file)).size).toBe(16);
    for (const game of GAME_ORDER) {
      for (const viewport of ['1440x1000', '320x640'] as const) {
        const before = SHOTS.find(
          (shot) => shot.game === game && shot.viewport === viewport && shot.phase === 'before',
        );
        const after = SHOTS.find(
          (shot) => shot.game === game && shot.viewport === viewport && shot.phase === 'after',
        );
        expect(before, `${game} ${viewport} before`).toBeDefined();
        expect(after, `${game} ${viewport} after`).toBeDefined();
        expect(before?.sha256).not.toBe(after?.sha256);
      }
    }
  });

  it('matches each PNG signature, IHDR dimensions, byte count and sha256', () => {
    for (const shot of SHOTS) {
      const buffer = readFileSync(join(EVIDENCE_DIR, shot.file));
      const size = readPng(buffer);
      expect(size, shot.file).toEqual({ width: shot.width, height: shot.height });
      expect(buffer.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(sha256(buffer), `${shot.file} sha256`).toBe(shot.sha256);
    }
  });
});

describe('evidence/plan-1412 provenance manifests', () => {
  it('pins both product-tree commits, aggregates and manifests', () => {
    expect(BEFORE_PRODUCT_COMMIT).toBe('9a4d61d5416d86e600fb17d0a9665491eb2cb27c');
    expect(AFTER_PRODUCT_COMMIT).toBe('d5503a2695762dac2131460d3d063ceae70516cf');
    expect(BEFORE_PRODUCT_SHORT).toBe('9a4d61d5');
    expect(AFTER_PRODUCT_SHORT).toBe('d5503a26');
    expect(Object.keys(SETTLEMENT_GAME_VIEWS).sort()).toEqual([...GAME_ORDER].sort());
    for (const lane of [
      {
        phase: 'before',
        file: 'before-product-tree.json',
        commit: BEFORE_PRODUCT_COMMIT,
        sha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
        report: REPORT.provenance.before,
      },
      {
        phase: 'after',
        file: 'after-product-tree.json',
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
        report: REPORT.provenance.after,
      },
    ] as const) {
      const manifest = readProductTreeManifest(join(EVIDENCE_DIR, lane.file));
      expect(manifest.commit, `${lane.phase} manifest commit`).toBe(lane.commit);
      expect(manifest.productTreeSha256, `${lane.phase} manifest digest`).toBe(lane.sha256);
      expect(manifest.fileCount, `${lane.phase} manifest files`).toBe(lane.fileCount);
      expect(Object.keys(manifest.files).length).toBe(lane.fileCount);
      expect(digestProductTreeFiles(manifest.files), `${lane.phase} aggregate digest`).toBe(lane.sha256);
      expect(lane.report, `${lane.phase} report provenance`).toEqual({
        commit: lane.commit,
        root: `.plan/plan-1412-${lane.phase}`,
        productTreeSha256: lane.sha256,
        fileCount: lane.fileCount,
        manifest: `evidence/plan-1412/${lane.file}`,
      });
    }
    expect(Object.keys(REPORT.provenance).sort()).toEqual(['after', 'before']);
    expect(REPORT.provenance).toEqual({
      before: {
        commit: BEFORE_PRODUCT_COMMIT,
        root: '.plan/plan-1412-before',
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
        manifest: 'evidence/plan-1412/before-product-tree.json',
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        root: '.plan/plan-1412-after',
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
        manifest: 'evidence/plan-1412/after-product-tree.json',
      },
    });
    expect(REPORT.provenance).not.toHaveProperty('workingTree');
    expect(REPORT_TEXT).not.toContain('workingTree');
  });
});

describe('evidence/plan-1412 capture report', () => {
  it('records the fixed environment, scenario and sixteen row matrix', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe(1412);
    expect(REPORT.subtask).toBe('t2');
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(REPORT.baselineCommit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(REPORT.baselineShort).toBe(BEFORE_PRODUCT_SHORT);
    expect(REPORT.afterCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(REPORT.afterShort).toBe(AFTER_PRODUCT_SHORT);
    expect(REPORT.environment).toEqual({
      source: 'container',
      target: 'desktop',
      dpr: '1',
      platform: PLATFORM,
      imageTag: FIXED_IMAGE_TAG,
      imageDigest: FIXED_IMAGE_DIGEST,
      browserVersion: FIXED_BROWSER_VERSION,
      engine: 'chromium',
    });
    expect(REPORT.scenario.theme).toBe('dark');
    expect(REPORT.scenario.reducedMotion).toBe('reduce');
    expect(REPORT.scenario.locale).toBe('zh-CN');
    expect(REPORT.scenario.timezone).toBe('UTC');
    expect(REPORT.scenario.deviceScaleFactor).toBe(1);
    expect(REPORT.scenario.engine).toBe('chromium');
    expect(REPORT.scenario.progressStorageKey).toBe(PROGRESS_STORAGE_KEY);
    expect(REPORT.scenario.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000 },
      { name: '320x640', width: 320, height: 640 },
    ]);
    expect(REPORT.scenario.games.map((game) => game.id)).toEqual([...GAME_ORDER]);
    expect(REPORT.rows).toHaveLength(16);
    expect(REPORT.rows.map((row) => row.file).sort()).toEqual(SHOTS.map((shot) => shot.file).sort());
  });

  it('derives each game scenario expectation from the shared achievement contract', () => {
    for (const game of REPORT.scenario.games) {
      const spec = GAME_SPECS[game.id];
      expect(game.title).toBe(spec.title);
      expect(game.route).toBe(spec.route);
      expect(game.hash).toBe(EXPECTED_HASHES[game.id]);
      expect(game.overlayTitle).toBe(spec.overlayTitle);
      expect(game.state.length).toBeGreaterThan(0);
      expect(game.seededProgress).toEqual(seeded(game.id));
      const before = game.seededProgress;
      const after = afterProgress(game.id);
      const highlights = newlyUnlockedAchievements(before, after);
      expect(highlights.map((highlight) => highlight.definition.id)).toEqual([
        ...spec.expectedUnlocks,
      ]);
      expect(highlights.map((highlight) => `新解锁：${highlight.definition.title}`)).toEqual([
        ...game.expectedUnlockTexts,
      ]);
      expect(game.expectedUnlocks).toEqual([...spec.expectedUnlocks]);
      expect(game.expectedNextText).toBe(spec.expectedNextText);
      expect(formatNextAchievement(nextAchievement(after))).toBe(game.expectedNextText);
      expect(nextAchievement(after)?.definition.title).toBe(
        game.id === 'snake' ? '俄罗斯方块·首局' : '贪食蛇·首局',
      );
      expect(game.expectedProgressCount).toBe(10);
    }
  });

  it('has complete passing assertions and matching geometry for every Before and After row', () => {
    for (const row of REPORT.rows) {
      const shot = SHOT_MAP.get(row.file);
      expect(shot, row.file).toBeDefined();
      if (shot === undefined) throw new Error(`missing shot ${row.file}`);
      const spec = GAME_SPECS[row.game];
      expect(row.phase).toBe(shot.phase);
      expect(row.game).toBe(shot.game);
      expect(row.viewport).toBe(shot.viewport);
      expect(row.fullPage).toBe(false);
      expect(row.deviceScaleFactor).toBe(1);
      expect(row.engine).toBe('chromium');
      expect(row.route).toBe(spec.route);
      expect(row.hash).toBe(EXPECTED_HASHES[row.game]);
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.assertions.map((assertion) => assertion.name)).toEqual([
        ...expectedAssertionNames(row.phase, row.game),
      ]);
      for (const assertion of row.assertions) {
        expect(assertion.pass, `${row.file} ${assertion.name}: ${assertion.detail}`).toBe(true);
      }

      const probe = row.probe;
      const game = REPORT.scenario.games.find((entry) => entry.id === row.game);
      expect(game, row.game).toBeDefined();
      if (game === undefined) throw new Error(`missing game ${row.game}`);
      expect(probe.phase).toBe(row.phase);
      expect(probe.game).toBe(row.game);
      expect(probe.status).toBe('gameover');
      expect(probe.debugStatus).toBe('gameover');
      expect(probe.overlayTitle).toBe(game.overlayTitle);
      expect(probe.route).toBe(game.route);
      expect(probe.hash).toBe(game.hash);
      expect(probe.documentTitle).toBe(`${game.title} · Playground Arcade`);
      expect(probe.viewport).toEqual({ width: shot.width, height: shot.height });
      expect(probe.scroll.overflowX).toBeLessThanOrEqual(1);
      expect(probe.overlay.hidden).toBe(false);
      expect(probe.overlay.overflowX).not.toBeNull();
      expect(probe.overlay.overflowX ?? 99).toBeLessThanOrEqual(1);
      expect(probe.overlayActionsChildren).toEqual([...expectedActions(row.phase, row.game)]);
      expect(probe.actionButtons.map((button) => button.testid)).toEqual([
        'primary',
        'report-save-button',
        'challenge-button',
      ]);
      expect(probe.actionButtons).toHaveLength(3);
      for (const button of probe.actionButtons) {
        expect(button.box, `${row.file} ${button.testid} box`).not.toBeNull();
        if (button.box !== null) {
          expect(button.box.width).toBeGreaterThan(0);
          expect(button.box.height).toBeGreaterThan(0);
        }
      }

      const stored = JSON.parse(probe.storage[PROGRESS_STORAGE_KEY] ?? 'null') as AchievementProgress | null;
      expect(stored).not.toBeNull();
      if (stored === null) throw new Error('stored progress missing');
      expect(stored).toEqual(afterProgress(row.game));

      if (row.phase === 'before') {
        expect(probe.feedbackCount).toBe(0);
        expect(probe.feedbackBox).toBeNull();
        expect(probe.feedbackInFrame).toBe(false);
        expect(probe.feedbackVisible).toBe(false);
        expect(probe.feedbackPlacement).toBe(false);
        expect(probe.unlocked).toEqual([]);
        expect(probe.unlockedIds).toEqual([]);
        expect(probe.unlockedTexts).toEqual([]);
        expect(probe.next.text).toBe('');
        expect(probe.next.box).toBeNull();
        expect(probe.next.inFrame).toBe(false);
        expect(probe.overlaps).toEqual([]);
      } else {
        expect(probe.feedbackCount).toBe(1);
        expect(probe.feedbackVisible).toBe(true);
        expect(probe.feedbackPlacement).toBe(true);
        expect(probe.feedbackParentTestId).toBe('overlay-actions');
        expect(probe.feedbackInFrame).toBe(true);
        expect(probe.allActionsInFrame).toBe(true);
        expect(probe.overlaps).toEqual([]);
        expect(probe.unlockedIds).toEqual([...game.expectedUnlocks]);
        expect(probe.unlockedTexts).toEqual([...game.expectedUnlockTexts]);
        expect(probe.unlocked.map((item) => item.id)).toEqual([...game.expectedUnlocks]);
        expect(probe.unlocked.map((item) => item.text)).toEqual([...game.expectedUnlockTexts]);
        expect(probe.next.text).toBe(game.expectedNextText);
        expect(probe.next.state).toBeNull();
        expect(probe.next.inFrame).toBe(true);
        const feedbackBox = expectBoxInViewport(probe.feedbackBox, probe.viewport);
        expectBoxInViewport(probe.next.box, probe.viewport);
        for (const item of probe.unlocked) {
          expectBoxInViewport(item.box, probe.viewport);
        }
        for (const button of probe.actionButtons) {
          expect(button.inFrame, `${row.file} ${button.testid}`).toBe(true);
          const buttonBox = expectBoxInViewport(button.box, probe.viewport);
          expect(overlaps(feedbackBox, buttonBox), `${row.file} overlaps ${button.testid}`).toBe(false);
        }
      }
    }
  });
});

describe('evidence/plan-1412 README and docs source index', () => {
  it('documents every PNG hash, byte count, commit, digest and the non-mockup capture provenance', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    expect(readme).toContain(BEFORE_PRODUCT_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(readme).toContain(BEFORE_PRODUCT_SHORT);
    expect(readme).toContain(AFTER_PRODUCT_SHORT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain(`git archive ${BEFORE_PRODUCT_SHORT} | tar -x -C .plan/plan-1412-before`);
    expect(readme).toContain(`git archive ${AFTER_PRODUCT_SHORT} | tar -x -C .plan/plan-1412-after`);
    expect(readme).toContain(
      'node evidence/plan-1412/provenance.mjs .plan/plan-1412-before --lane before --manifest',
    );
    expect(readme).toContain(
      'node evidence/plan-1412/provenance.mjs .plan/plan-1412-after --lane after --manifest',
    );
    expect(readme).toContain('tests/unit/evidence-plan-1412.test.ts');

    const flatReadme = readme.replace(/\s+/g, ' ');
    expect(flatReadme, 'fixed archived trees provenance statement').toContain(
      FIXED_ARCHIVE_PROVENANCE,
    );
    // Negative guards match whitespace-normalised text so a stale claim folded
    // across lines (as in the original README) is still caught.
    expect(flatReadme, 'stale plan-1412 current-worktree equality claim removed').not.toContain(
      '当前工作树的产品树 digest 与 After 产品树相同',
    );
    expect(flatReadme, 'no plan-1412 current-worktree equality claim').not.toMatch(
      STALE_WORKTREE_EQUALITY,
    );
    expect(flatReadme, 'README says script validates only fixed archives').toContain(
      '脚本只校验两棵固定归档树',
    );
    expect(flatReadme, 'README says script never hashes or compares current worktree').toContain(
      '不计算也不比较当前工作树',
    );
    expect(flatReadme, 'README says recapture works on any current main tree').toContain(
      '可在产品树不同于 `d5503a26` 的任意当前 main 工作树上复采',
    );
    expect(flatReadme, 'README says prepareRoot checks commit, sha256 and file count').toContain(
      '对 Before / After 固定归档校验固定 commit、共享产品树 sha256、文件数',
    );

    for (const shot of SHOTS) {
      const imageLink = `](./${shot.file})`;
      expect(readme, `${shot.file} image link`).toContain(imageLink);
      const row = readme
        .split('\n')
        .find((line) => line.includes(`\`${shot.file}\``) && line.includes(shot.sha256));
      expect(row, `${shot.file} PNG table row`).toBeDefined();
      expect(row, `${shot.file} bytes`).toContain(String(shot.bytes));
      expect(row, `${shot.file} dimensions`).toContain(`${shot.width}×${shot.height}`);
    }

    for (const target of localLinks(readme)) {
      expect(existsSync(resolve(EVIDENCE_DIR, target)), target).toBe(true);
    }
  });

  it('indexes evidence/plan-1412 from docs/screenshots/README.md without copying PNGs or adding rows', () => {
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    const index = section(docsReadme, SOURCE_INDEX_HEADING);
    expect(index).toContain('evidence/plan-1412/');
    expect(index).toContain('16 张 PNG');
    expect(index).toContain(BEFORE_PRODUCT_COMMIT);
    expect(index).toContain(AFTER_PRODUCT_COMMIT);
    expect(index).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(index).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(index).toContain(CAPTURE_COMMAND);
    expect(index).toContain('tests/unit/evidence-plan-1412.test.ts');
    expect(index).toContain('不复制 PNG');
    expect(index).toContain(`git archive ${BEFORE_PRODUCT_SHORT} | tar -x -C .plan/plan-1412-before`);
    expect(index).toContain(`git archive ${AFTER_PRODUCT_SHORT} | tar -x -C .plan/plan-1412-after`);
    const flatIndex = index.replace(/\s+/g, ' ');
    expect(flatIndex, 'fixed archived trees provenance statement in docs index').toContain(
      FIXED_ARCHIVE_PROVENANCE,
    );
    // Negative guards match whitespace-normalised text so a stale claim folded
    // across lines (as in the original screenshots index) is still caught.
    expect(flatIndex, 'stale docs current-worktree equality claim removed').not.toContain(
      '当前工作树产品树 digest 与 After 相同',
    );
    expect(flatIndex, 'no docs current-worktree equality claim').not.toMatch(
      STALE_WORKTREE_EQUALITY,
    );
    for (const shot of SHOTS) {
      expect(index, `${shot.file} in docs index`).toContain(shot.file);
      expect(index, `${shot.file} sha in docs index`).toContain(shot.sha256);
      expect(existsSync(join(DOCS_SCREENSHOTS_DIR, shot.file)), `${shot.file} copied`).toBe(false);
    }
    for (const target of localLinks(index)) {
      expect(existsSync(resolve(DOCS_SCREENSHOTS_DIR, target)), target).toBe(true);
    }
    for (const file of readdirSync(DOCS_SCREENSHOTS_DIR)) {
      if (!file.startsWith('capture-sha256-manifest') || !file.endsWith('.json')) continue;
      const manifest = readFileSync(join(DOCS_SCREENSHOTS_DIR, file), 'utf8');
      for (const shot of SHOTS) {
        expect(manifest, `${file} should not register ${shot.file}`).not.toContain(shot.file);
      }
    }
  });
});

describe('evidence/plan-1412 stage-marker and provenance guards', () => {
  it('accepts matching phase fixtures and rejects missing or wrong-phase markers', () => {
    const beforeRoot = tempDir('plan-1412-before-');
    const afterRoot = tempDir('plan-1412-after-');
    writeFixtureTree(beforeRoot, 'before');
    writeFixtureTree(afterRoot, 'after');
    expect(() => assertPhaseMarkers(beforeRoot, 'before')).not.toThrow();
    expect(() => assertPhaseMarkers(afterRoot, 'after')).not.toThrow();
    expect(() => assertPhaseMarkers(beforeRoot, 'after')).toThrow(/missing src\/games\/achievement-settlement\.ts/);
    writeFileSync(
      join(beforeRoot, 'src', 'games', 'achievement-settlement.ts'),
      'export {};\n',
    );
    expect(() => assertPhaseMarkers(beforeRoot, 'before')).toThrow(
      /should not exist/,
    );
    rmSync(afterRoot, { recursive: true, force: true });
    writeFixtureTree(afterRoot, 'after');
    rmSync(afterRoot, { recursive: true, force: true });
    writeFixtureTree(afterRoot, 'after');
    rmSync(join(afterRoot, 'src', 'games', 'achievement-settlement.ts'));
    expect(() => assertPhaseMarkers(afterRoot, 'after')).toThrow(
      /missing src\/games\/achievement-settlement\.ts/,
    );
    writeFixtureTree(beforeRoot, 'after');
    expect(() => assertPhaseMarkers(beforeRoot, 'before')).toThrow();
    expect(() => assertPhaseMarkers(beforeRoot, 'weird')).toThrow(
      /unknown phase/,
    );
  });

  it('exits non-zero from the provenance CLI for a missing tree', () => {
    const missing = join(tempDir('plan-1412-missing-'), 'not-there');
    const result = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, missing, '--lane', 'before'],
      { encoding: 'utf8' },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('evidence/plan-1412/provenance.mjs');
    expect(result.stderr).toContain(BEFORE_PRODUCT_SHORT);
    expect(result.stderr).toContain('missing');
  });
});

interface CaptureModuleCall {
  readonly functionName: string;
  readonly args: readonly unknown[];
}

interface CaptureModuleResult {
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: string;
}

/**
 * Per-test timeout for the guards that spawn the real capture script. Each
 * child only loads `capture.mjs` and fails before any Vite build or browser
 * launch, but on a busy host a single spawn can take several seconds (see
 * `evidence-plan-905.test.ts`); 20s relaxes how long the test waits without
 * hiding a genuinely hung spawn.
 */
const CAPTURE_SPAWN_TEST_TIMEOUT_MS = 20_000;

/**
 * Run a batch of exported capture-module calls in one child process so the
 * module (and its runtime imports) is loaded once per batch instead of once
 * per assertion.
 */
function callCaptureModuleBatch(
  calls: readonly CaptureModuleCall[],
): readonly CaptureModuleResult[] {
  const script = [
    "const { pathToFileURL } = await import('node:url');",
    'const mod = await import(pathToFileURL(process.env.PLAN_1412_CAPTURE_PATH).href);',
    'const calls = JSON.parse(process.env.PLAN_1412_CALLS);',
    'const results = calls.map(({ functionName, args }) => {',
    '  try {',
    '    return { ok: true, result: mod[functionName](...args) };',
    '  } catch (error) {',
    "    return { ok: false, error: error instanceof Error ? error.message : String(error) };",
    '  }',
    '});',
    'process.stdout.write(JSON.stringify(results));',
  ].join('\n');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PLAN_1412_CAPTURE_PATH: SCRIPT_PATH,
      PLAN_1412_CALLS: JSON.stringify(calls),
    },
  });
  expect(result.stderr, 'capture module stderr').toBe('');
  expect(result.stdout, 'capture module stdout').not.toBe('');
  const parsed: unknown = JSON.parse(result.stdout);
  if (!Array.isArray(parsed)) {
    throw new Error('expected capture module results array');
  }
  return parsed as CaptureModuleResult[];
}

describe('evidence/plan-1412 fixed-archive provenance guards', () => {
  it(
    'validates both pinned archive lanes with sha256, file count and manifest assertions',
    () => {
      const lanes = [
        {
          phase: 'before',
          tree: BEFORE_PRODUCT_TREE,
          commit: BEFORE_PRODUCT_COMMIT,
          fileCount: BEFORE_FILE_COUNT,
        },
        {
          phase: 'after',
          tree: AFTER_PRODUCT_TREE,
          commit: AFTER_PRODUCT_COMMIT,
          fileCount: AFTER_FILE_COUNT,
        },
      ] as const;
      const calls: CaptureModuleCall[] = [];
      for (const lane of lanes) {
        const matching = { sha256: lane.tree.sha256, files: { ...lane.tree.files } };
        const wrongSha = '0'.repeat(64);
        const extraFiles = { ...matching.files, 'src/__extra-product-file.ts': '0'.repeat(64) };

        // Same aggregate sha256 and file count, different per-file manifest:
        // only the lane's provenance tree assertion can reject this drift.
        const keys = Object.keys(matching.files);
        const firstKey = keys[0];
        expect(firstKey).toBeDefined();
        if (firstKey === undefined) throw new Error('expected a manifest file');
        let driftKey = 'src/__manifest-drift__.ts';
        while (Object.hasOwn(matching.files, driftKey)) driftKey += '_';
        const driftedFiles: Record<string, string> = { ...matching.files };
        const firstHash = driftedFiles[firstKey] ?? '0'.repeat(64);
        delete driftedFiles[firstKey];
        driftedFiles[driftKey] = firstHash;

        calls.push(
          {
            functionName: 'assertPinnedArchiveTree',
            args: ['/tmp/plan-1412-unused', lane.phase, matching],
          },
          {
            functionName: 'assertPinnedArchiveTree',
            args: [
              '/tmp/plan-1412-unused',
              lane.phase,
              { sha256: wrongSha, files: matching.files },
            ],
          },
          {
            functionName: 'assertPinnedArchiveTree',
            args: [
              '/tmp/plan-1412-unused',
              lane.phase,
              { sha256: lane.tree.sha256, files: extraFiles },
            ],
          },
          {
            functionName: 'assertPinnedArchiveTree',
            args: [
              '/tmp/plan-1412-unused',
              lane.phase,
              { sha256: lane.tree.sha256, files: driftedFiles },
            ],
          },
        );
      }

      const results = callCaptureModuleBatch(calls);
      expect(results).toHaveLength(lanes.length * 4);
      lanes.forEach((lane, index) => {
        const [accepted, shaMismatch, countMismatch, manifestDrift] = results.slice(
          index * 4,
          index * 4 + 4,
        );
        if (
          accepted === undefined ||
          shaMismatch === undefined ||
          countMismatch === undefined ||
          manifestDrift === undefined
        ) {
          throw new Error(`expected four assertion results for ${lane.phase}`);
        }
        expect(accepted.ok, accepted.error ?? '').toBe(true);
        expect(accepted.result).toEqual({
          commit: lane.commit,
          productTreeSha256: lane.tree.sha256,
          fileCount: lane.fileCount,
        });

        expect(shaMismatch.ok).toBe(false);
        expect(shaMismatch.error).toContain(
          `has sha256 ${'0'.repeat(64)}, expected the pinned ${lane.commit} tree ${lane.tree.sha256}`,
        );

        expect(countMismatch.ok).toBe(false);
        expect(countMismatch.error).toContain(
          `has ${String(lane.fileCount + 1)} product files, expected the pinned ${lane.commit} tree ${String(lane.fileCount)} files`,
        );

        expect(manifestDrift.ok).toBe(false);
        expect(manifestDrift.error).toContain('does not match');
      });
    },
    CAPTURE_SPAWN_TEST_TIMEOUT_MS,
  );

  it(
    'fails prepareRoot for a missing fixed archive of either phase before building',
    () => {
      const missingRoot = join(tempDir('plan-1412-missing-archive-'), 'archive');
      const lanes = [
        { phase: 'before', short: BEFORE_PRODUCT_SHORT },
        { phase: 'after', short: AFTER_PRODUCT_SHORT },
      ] as const;
      const results = callCaptureModuleBatch(
        lanes.map((lane) => ({
          functionName: 'prepareRoot',
          args: [missingRoot, lane.phase],
        })),
      );
      expect(results).toHaveLength(lanes.length);
      lanes.forEach((lane, index) => {
        const result = results[index];
        if (result === undefined) throw new Error(`missing result for ${lane.phase}`);
        expect(result.ok).toBe(false);
        expect(result.error).toContain(`Missing ${lane.phase} product tree`);
        expect(result.error).toContain(`git archive ${lane.short} | tar -x -C`);
      });
    },
    CAPTURE_SPAWN_TEST_TIMEOUT_MS,
  );

  it(
    'rejects present but drifted fixed archives for both phases in prepareRoot',
    () => {
      const lanes = [
        {
          phase: 'before',
          commit: BEFORE_PRODUCT_COMMIT,
          sha256: BEFORE_PRODUCT_TREE_SHA256,
        },
        {
          phase: 'after',
          commit: AFTER_PRODUCT_COMMIT,
          sha256: AFTER_PRODUCT_TREE_SHA256,
        },
      ] as const;
      const roots = lanes.map((lane) => {
        const root = tempDir(`plan-1412-drifted-${lane.phase}-`);
        writeMinimalProductTree(root, lane.phase);
        return root;
      });
      const results = callCaptureModuleBatch(
        lanes.map((lane, index) => ({
          functionName: 'prepareRoot',
          args: [roots[index], lane.phase],
        })),
      );
      expect(results).toHaveLength(lanes.length);
      lanes.forEach((lane, index) => {
        const result = results[index];
        if (result === undefined) throw new Error(`missing result for ${lane.phase}`);
        const root = roots[index];
        if (root === undefined) throw new Error(`missing fixture root for ${lane.phase}`);
        expect(result.ok, `${lane.phase} drifted archive must not pass prepareRoot`).toBe(false);
        const error = result.error ?? '';
        expect(error).toContain('has sha256');
        expect(error).toContain(`expected the pinned ${lane.commit} tree ${lane.sha256}`);
        expect(error).toContain(String(root));
      });
    },
    CAPTURE_SPAWN_TEST_TIMEOUT_MS,
  );

  it('validates both fixed archive lanes only and never hashes or compares the current worktree', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    expect(code).not.toContain('workingTree');
    expect(code).not.toMatch(
      /computeProductTreeDigest\(\s*(?:CAPTURE_REPO_ROOT|REPO_ROOT|process\.cwd\(\))/,
    );
    expect(code).not.toMatch(/afterTree\.productTreeSha256\s*===/);
    const digestArguments = [
      ...code.matchAll(/computeProductTreeDigest\(([^)]*)\)/g),
    ].map((match) => (match[1] ?? '').trim());
    expect(digestArguments).toEqual(['root']);

    const pinBlock =
      /const PINNED_ARCHIVES = Object\.freeze\(\{([\s\S]*?)\n\}\);/.exec(code)?.[1] ?? '';
    expect(pinBlock, 'PINNED_ARCHIVES block').not.toBe('');
    expect(pinBlock).toMatch(
      /before:\s*Object\.freeze\(\{[\s\S]*?commit:\s*BEFORE_PRODUCT_COMMIT[\s\S]*?tree:\s*BEFORE_PRODUCT_TREE[\s\S]*?sha256:\s*BEFORE_PRODUCT_TREE_SHA256[\s\S]*?fileCount:\s*BEFORE_FILE_COUNT[\s\S]*?assertTree:\s*assertBeforeProductTree[\s\S]*?\}\)/,
    );
    expect(pinBlock).toMatch(
      /after:\s*Object\.freeze\(\{[\s\S]*?commit:\s*AFTER_PRODUCT_COMMIT[\s\S]*?tree:\s*AFTER_PRODUCT_TREE[\s\S]*?sha256:\s*AFTER_PRODUCT_TREE_SHA256[\s\S]*?fileCount:\s*AFTER_FILE_COUNT[\s\S]*?assertTree:\s*assertAfterProductTree[\s\S]*?\}\)/,
    );

    const assertBody =
      /export function assertPinnedArchiveTree\(root, phase, digest\) \{([\s\S]*?)\n\}/.exec(
        code,
      )?.[1] ?? '';
    expect(assertBody, 'assertPinnedArchiveTree body').not.toBe('');
    expect(assertBody).toContain('digest.sha256 === pin.sha256');
    expect(assertBody).toContain('fileCount === pin.fileCount');
    expect(assertBody).toMatch(/pin\.assertTree\(root, pin\.tree, \{ actual: digest \}\)/);
    expect(assertBody).not.toMatch(/if\s*\(\s*phase\s*===/);

    const prepareBody =
      /export function prepareRoot\(root, phase\) \{([\s\S]*?)\n\}/.exec(code)?.[1] ?? '';
    expect(prepareBody, 'prepareRoot body').not.toBe('');
    expect(prepareBody).toMatch(/existsSync\(join\(root, 'package\.json'\)\)/);
    expect(prepareBody).toContain('assertPhaseMarkers(root, phase)');
    expect(prepareBody).toContain('const digest = computeProductTreeDigest(root)');
    expect(prepareBody).toContain('assertPinnedArchiveTree(root, phase, digest)');

    const beforePrepareIndex = source.indexOf("prepareRoot(beforeRoot, 'before')");
    const afterPrepareIndex = source.indexOf("prepareRoot(afterRoot, 'after')");
    const firstBuildIndex = source.indexOf('buildTree(beforeRoot');
    expect(beforePrepareIndex).toBeGreaterThan(-1);
    expect(afterPrepareIndex).toBeGreaterThan(beforePrepareIndex);
    expect(firstBuildIndex).toBeGreaterThan(afterPrepareIndex);
  });
});

describe('evidence/plan-1412 capture script guards', () => {
  it(
    'enforces the fixed archive guards when invoked directly as a script',
    () => {
      const sandbox = tempDir('plan-1412-direct-invocation-');
      const result = spawnSync(process.execPath, [SCRIPT_PATH], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 120_000,
        env: {
          ...process.env,
          PREVIEW_PORT: '',
          BEFORE_ROOT: join(sandbox, 'missing-before'),
          AFTER_ROOT: join(sandbox, 'missing-after'),
        },
      });
      expect(result.status, '直接执行必须因归档缺失非零退出').not.toBe(0);
      expect(result.stdout, '直接执行必须在 vite build 前中止').not.toContain('building');
      expect(result.stderr).toContain('Missing before product tree');
      expect(result.stderr).toContain(BEFORE_PRODUCT_SHORT);
    },
    CAPTURE_SPAWN_TEST_TIMEOUT_MS,
  );

  it('declares only the desktop target and the fixed preview port', () => {
    const result = spawnSync(process.execPath, [SCRIPT_PATH, '--print-capture-targets'], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: 4612,
    });
  });

  it('uses real fixed builds and provenance preflight without mocking the page', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    expect(source).toContain('assertPhaseMarkers');
    expect(source).toContain('computeProductTreeDigest');
    expect(source).toContain('assertBeforeProductTree');
    expect(source).toContain('assertAfterProductTree');
    expect(source).toContain('playToSettlement');
    expect(source).toContain('achievement-feedback');
    expect(source).toContain("waitUntil: 'networkidle'");
    expect(source).not.toContain('page.route(');
    expect(source).not.toContain('setContent(');
    expect(source).toContain('VITE_ENTRY');
    expect(source).toContain("'build'");
    expect(source).toContain("'preview'");
  });
});
