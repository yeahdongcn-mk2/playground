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
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_SHA256,
  SETTLEMENT_GAME_VIEWS,
  assertPhaseMarkers,
  digestProductTreeFiles,
} from '../../evidence/plan-1413/provenance.mjs';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Explicit timeout for the provenance and capture-script CLI guards.
 *
 * Both cases spawn the real Node CLI, whose module imports can exceed Vitest's
 * 5000ms default on a loaded host. Each case below passes this budget
 * explicitly and the file-level default shares it so no spawn case depends on
 * the default timeout.
 */
const CAPTURE_SPAWN_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: CAPTURE_SPAWN_TEST_TIMEOUT_MS });

type Phase = 'before' | 'after';
type GameId = 'minesweeper' | 'zhen-sha';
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

interface DebugState {
  readonly status: string | null;
  readonly perfects: number | null;
  readonly score: number | null;
  readonly hits: number | null;
  readonly step: number | null;
  readonly elapsedMs: number | null;
}

interface Probe {
  readonly phase: Phase;
  readonly game: GameId;
  readonly status: string;
  readonly debugStatus: string | null;
  readonly debugState: DebugState | null;
  readonly overlayTitle: string;
  readonly overlayBody: string;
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
    readonly scrollTop: number | null;
    readonly scrollHeight: number | null;
    readonly clientHeight: number | null;
  };
  readonly feedbackCount: number;
  readonly feedbackBox: Box | null;
  readonly feedbackInFrame: boolean;
  readonly feedbackVisible: boolean;
  readonly feedbackPlacement: boolean;
  readonly feedbackParentTestId: string | null;
  readonly feedbackParentClass: string;
  readonly feedbackCompact: boolean;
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
  readonly documentTitle: string;
  readonly expectedDocumentTitle: string;
  readonly state: string;
  readonly overlayTitle: string;
  readonly seededProgress: SeededProgress;
  readonly expectedUnlocks: readonly string[];
  readonly expectedUnlockTexts: readonly string[];
  readonly expectedNextText: string;
  readonly expectedProgressCount: number;
  readonly actionGroupSelector: string;
  readonly actionGroupLabel: string;
  readonly expectedActionsBefore: readonly string[];
  readonly expectedActionsAfter: readonly string[];
  readonly expectedActionButtonIds: readonly string[];
  readonly expectedCompact: boolean;
  readonly debug: Readonly<Record<string, string | number>>;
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
    readonly workingTree: {
      readonly productTreeSha256: string;
      readonly fileCount: number;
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
    readonly expectedNextText: string;
    readonly expectedProgressCount: number;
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
const EVIDENCE_RELATIVE = 'evidence/plan-1413';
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
  '## 扫雷与镇煞结算成就反馈 Before/After 来源（Issue #1413 / 子任务 t2）';
const PROGRESS_STORAGE_KEY = 'playground:v1:achievement.progress';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_IMAGE_TAG = 'v1.64.1-noble';
const FIXED_BROWSER_VERSION = '156.0.8078.80';
const PLATFORM = 'linux/amd64';
const GAME_ORDER = ['minesweeper', 'zhen-sha'] as const;
const VIEWPORT_ORDER = ['1440x1000', '320x640'] as const;
const WIN_MINES = [
  '0,0',
  '0,1',
  '0,2',
  '1,0',
  '1,1',
  '1,2',
  '2,0',
  '2,1',
  '2,2',
  '0,3',
].join(';');
const ZHEN_SHA_INPUTS =
  'block@180,block@360,block@540,charge@541,strike@542';
const EXPECTED_HASHES: Readonly<Record<GameId, string>> = {
  minesweeper: `#/games/minesweeper?${new URLSearchParams({
    debug: '1',
    mines: WIN_MINES,
  }).toString()}`,
  'zhen-sha': `#/games/zhen-sha?${new URLSearchParams({
    debug: '1',
    seed: '7',
    inputs: ZHEN_SHA_INPUTS,
  }).toString()}`,
};
const EXPECTED_ACTIONS: Readonly<
  Record<GameId, { readonly before: readonly string[]; readonly after: readonly string[] }>
> = {
  minesweeper: {
    before: ['overlay-primary', 'report-save-action', 'challenge-action'],
    after: [
      'overlay-primary',
      'report-save-action',
      'challenge-action',
      'achievement-feedback',
    ],
  },
  'zhen-sha': {
    before: [
      'overlay-restart',
      'overlay-save-seal',
      'overlay-lobby',
      'challenge-action',
      'ghost-action',
    ],
    after: [
      'overlay-restart',
      'overlay-save-seal',
      'overlay-lobby',
      'challenge-action',
      'ghost-action',
      'achievement-feedback',
    ],
  },
};
const GAME_SPECS: Readonly<
  Record<
    GameId,
    {
      readonly title: string;
      readonly route: string;
      readonly documentTitle: string;
      readonly overlayTitle: string;
      readonly expectedUnlocks: readonly string[];
      readonly expectedUnlockTexts: readonly string[];
      readonly expectedNextText: string;
      readonly actionGroupSelector: string;
      readonly actionGroupLabel: string;
      readonly expectedActionButtonIds: readonly string[];
      readonly expectedCompact: boolean;
      readonly debug: Readonly<Record<string, string | number>>;
    }
  >
> = {
  minesweeper: {
    title: '扫雷',
    route: '#/games/minesweeper',
    documentTitle: '扫雷 · Playground Arcade',
    overlayTitle: '扫雷成功',
    expectedUnlocks: ['minesweeper.ten', 'plays-10'],
    expectedUnlockTexts: ['新解锁：扫雷·十局', '新解锁：十局成就'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    actionGroupSelector: '[data-testid="overlay-actions"]',
    actionGroupLabel: 'overlay-actions',
    expectedActionButtonIds: [
      'overlay-primary',
      'report-save-button',
      'challenge-button',
    ],
    expectedCompact: false,
    debug: { debug: '1', mines: WIN_MINES, click: 'cell-8-8' },
  },
  'zhen-sha': {
    title: '镇煞',
    route: '#/games/zhen-sha',
    documentTitle: '镇煞 · Playground Arcade',
    overlayTitle: '一棍定魂',
    expectedUnlocks: ['zhen-sha.ten', 'plays-10'],
    expectedUnlockTexts: ['新解锁：镇煞·十局', '新解锁：十局成就'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    actionGroupSelector: '.zhen-sha-overlay-actions',
    actionGroupLabel: 'zhen-sha-overlay-actions',
    expectedActionButtonIds: [
      'overlay-restart',
      'overlay-save-seal',
      'overlay-lobby',
      'challenge-button',
      'ghost-replay',
      'ghost-button',
    ],
    expectedCompact: true,
    debug: {
      debug: '1',
      seed: '7',
      inputs: ZHEN_SHA_INPUTS,
      stepTicks: 543,
      expectedPerfects: 3,
      expectedScore: 1900,
      expectedStep: 543,
    },
  },
};

const SHOTS = [
  { file: 'before-minesweeper-settlement-1440x1000.png', phase: 'before', game: 'minesweeper', viewport: '1440x1000', width: 1440, height: 1000, bytes: 442726, sha256: '0bf7d757e173b47906e8cb6e1a3c776d5c93603bb48bd98d65d8e5c9c228995c' },
  { file: 'before-minesweeper-settlement-320x640.png', phase: 'before', game: 'minesweeper', viewport: '320x640', width: 320, height: 640, bytes: 118021, sha256: '3ac93040df1e52d850c93135d57c4e644188300f4f6f5ca5af122d15058414c5' },
  { file: 'before-zhen-sha-settlement-1440x1000.png', phase: 'before', game: 'zhen-sha', viewport: '1440x1000', width: 1440, height: 1000, bytes: 318196, sha256: 'e1884764199ca60b50a4872fd3fca7f81d79401e823ef73f74deda3ad0920660' },
  { file: 'before-zhen-sha-settlement-320x640.png', phase: 'before', game: 'zhen-sha', viewport: '320x640', width: 320, height: 640, bytes: 58882, sha256: 'd176782f5345b4b1e2cbcbcd2e87817b5fc4c15ac0f6b9d26e11c3c39cee79f1' },
  { file: 'after-minesweeper-settlement-1440x1000.png', phase: 'after', game: 'minesweeper', viewport: '1440x1000', width: 1440, height: 1000, bytes: 454101, sha256: '4a66e2fb3c36eac203a1c5c2fb271132455cc85e0f4ee24cd3c07c407e7fa518' },
  { file: 'after-minesweeper-settlement-320x640.png', phase: 'after', game: 'minesweeper', viewport: '320x640', width: 320, height: 640, bytes: 123715, sha256: 'c3a4d38b2d9c80f5cfbece8ab8d3d4df057a1ca4bc0f9df78d19d54644d3a7e4' },
  { file: 'after-zhen-sha-settlement-1440x1000.png', phase: 'after', game: 'zhen-sha', viewport: '1440x1000', width: 1440, height: 1000, bytes: 324089, sha256: 'b694701d79e54e1d2088753704b83121a0c25058f865be7749f72e26c8660d09' },
  { file: 'after-zhen-sha-settlement-320x640.png', phase: 'after', game: 'zhen-sha', viewport: '320x640', width: 320, height: 640, bytes: 63927, sha256: '549346de2634ddaf0b2db8c2eefa7a4f3db8bc43cb89c46de2db1c02f82b9b16' },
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
const REPORT = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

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

function expectBoxInVisibleOverlay(
  box: Box | null,
  overlayBox: Box | null,
  viewport: { readonly width: number; readonly height: number },
): Box {
  expect(box, 'box should exist').not.toBeNull();
  if (box === null) throw new Error('box should exist');
  expect(overlayBox, 'overlay box should exist').not.toBeNull();
  if (overlayBox === null) throw new Error('overlay box should exist');
  expect(box.width).toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);
  expect(box.x).toBeGreaterThanOrEqual(Math.max(0, overlayBox.x) - 0.5);
  expect(box.y).toBeGreaterThanOrEqual(Math.max(0, overlayBox.y) - 0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(
    Math.min(viewport.width, overlayBox.right) + 0.5,
  );
  expect(box.y + box.height).toBeLessThanOrEqual(
    Math.min(viewport.height, overlayBox.bottom) + 0.5,
  );
  return box;
}

function overlaps(left: Box, right: Box): boolean {
  return (
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x) > 0.5 &&
    Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y) > 0.5
  );
}

function expectedActions(phase: Phase, game: GameId): readonly string[] {
  return EXPECTED_ACTIONS[game][phase];
}

function expectedAssertionNames(phase: Phase, game: GameId): readonly string[] {
  const common = [
    'no-page-errors',
    'game-won',
    'overlay-visible',
    'overlay-title',
    'document-title',
    'route-hash',
    'no-horizontal-overflow',
    'overlay-no-horizontal-overflow',
    'overlay-action-structure',
    'action-button-ids',
    'action-buttons-in-frame',
  ];
  const zhenSha = game === 'zhen-sha' ? ['zhen-sha-fixed-debug-result'] : [];
  if (phase === 'before') {
    return [
      ...common,
      ...zhenSha,
      'no-achievement-feedback',
      'progress-saved',
      'png-matches-viewport',
    ];
  }
  return [
    ...common,
    ...zhenSha,
    'single-achievement-feedback',
    'feedback-placement',
    'feedback-visible',
    'feedback-compact',
    'unlocked-badges',
    'unlocked-texts',
    'next-badge-text',
    'feedback-in-frame',
    'next-in-frame',
    'feedback-no-overlap',
    'unlocked-badges-in-frame',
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

function fixture(phase: Phase, prefix: string): string {
  const root = tempDir(prefix);
  writeFixtureTree(root, phase);
  return root;
}

function viewPath(root: string, gameId: GameId): string {
  return join(root, SETTLEMENT_GAME_VIEWS[gameId]);
}

function writeFixtureTree(root: string, phase: Phase): void {
  for (const gameId of GAME_ORDER) {
    const relativePath = SETTLEMENT_GAME_VIEWS[gameId];
    mkdirSync(join(root, dirname(relativePath)), { recursive: true });
    const baseline =
      gameId === 'minesweeper'
        ? [
            'ensureSettlementActions',
            'createChallengeSettlement',
            'recordReportCard',
            'data-testid="overlay-actions"',
          ]
        : [
            'createChallengeSettlement',
            'recordReportCard',
            'zhen-sha-overlay-actions',
            'data-testid="overlay-restart"',
            'createGhostLinkAction',
          ];
    const achievement =
      phase === 'after'
        ? [
            'createAchievementSettlement',
            'readAchievementProgressSnapshot',
            'hasRecordedAchievementProgress',
            'achievementSettlement',
          ]
        : [];
    writeFileSync(
      join(root, relativePath),
      `export const view = 1;\n${[...baseline, ...achievement].join(' ')}\n`,
    );
  }
  mkdirSync(join(root, 'src', 'share'), { recursive: true });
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
    writeFileSync(
      join(root, 'src', 'share', 'achievement-feedback.ts'),
      [
        'export function nextAchievement() {}',
        'export function achievementUnit() {}',
        '',
      ].join('\n'),
    );
  }
}

describe('evidence/plan-1413 committed file set and PNG bytes', () => {
  it('contains exactly the eight PNGs, README, script, report, provenance and manifests', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(SHOTS).toHaveLength(8);
    expect(new Set(SHOTS.map((shot) => shot.file)).size).toBe(8);
    for (const phase of ['before', 'after'] as const) {
      for (const game of GAME_ORDER) {
        for (const viewport of VIEWPORT_ORDER) {
          const shot = SHOTS.find(
            (candidate) =>
              candidate.phase === phase &&
              candidate.game === game &&
              candidate.viewport === viewport,
          );
          expect(shot, `${phase} ${game} ${viewport}`).toBeDefined();
        }
      }
    }
    for (const game of GAME_ORDER) {
      for (const viewport of VIEWPORT_ORDER) {
        const before = SHOTS.find(
          (shot) => shot.phase === 'before' && shot.game === game && shot.viewport === viewport,
        );
        const after = SHOTS.find(
          (shot) => shot.phase === 'after' && shot.game === game && shot.viewport === viewport,
        );
        expect(before?.sha256, `${game} ${viewport} before`).not.toBe(after?.sha256);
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
      expect(shot.width === 1440 ? shot.height === 1000 : shot.height === 640, shot.file).toBe(true);
    }
  });
});

describe('evidence/plan-1413 provenance manifests', () => {
  it('pins both product-tree commits, aggregates and manifests', () => {
    expect(BEFORE_PRODUCT_COMMIT).toBe('9a4d61d5416d86e600fb17d0a9665491eb2cb27c');
    expect(AFTER_PRODUCT_COMMIT).toBe('1c837f49b62012c56ff1ab2b60bd44a00593ebff');
    expect(BEFORE_PRODUCT_SHORT).toBe('9a4d61d5');
    expect(AFTER_PRODUCT_SHORT).toBe('1c837f49');
    expect(SETTLEMENT_GAME_VIEWS).toEqual({
      minesweeper: 'src/games/minesweeper/view.ts',
      'zhen-sha': 'src/games/zhen-sha/zhen-sha-view.ts',
    });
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
        root: `.plan/plan-1413-${lane.phase}`,
        productTreeSha256: lane.sha256,
        fileCount: lane.fileCount,
        manifest: `evidence/plan-1413/${lane.file}`,
      });
      expect(
        Object.keys(manifest.files).some((path) => /\.(?:test|spec)\.ts$/.test(path)),
        `${lane.phase} manifest excludes test sources`,
      ).toBe(false);
    }
    // Evidence provenance is pinned to the two fixed archived trees, not to
    // whatever product files the current main/worktree happens to contain.
    expect(REPORT.provenance.workingTree).toEqual({
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    const beforeManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'before-product-tree.json'),
    );
    const afterManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'after-product-tree.json'),
    );
    expect(beforeManifest.files['src/games/achievement-settlement.ts']).toBeUndefined();
    expect(beforeManifest.files['src/share/achievement-feedback.ts']).toBeUndefined();
    expect(afterManifest.files['src/games/achievement-settlement.ts']).toBeDefined();
    expect(afterManifest.files['src/share/achievement-feedback.ts']).toBeDefined();
    for (const relativePath of Object.values(SETTLEMENT_GAME_VIEWS)) {
      expect(beforeManifest.files[relativePath], `before ${relativePath}`).toBeDefined();
      expect(afterManifest.files[relativePath], `after ${relativePath}`).toBeDefined();
    }
  });
});

describe('evidence/plan-1413 capture report', () => {
  it('records the fixed environment, scenario and eight-row matrix', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe(1413);
    expect(REPORT.subtask).toBe('t2');
    expect(REPORT.title).toContain('Issue #1413 / t2');
    expect(REPORT.title).toContain('Minesweeper and Zhen Sha');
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
    expect(REPORT.scenario.state).toContain('won settlement');
    expect(REPORT.scenario.screenshot).toContain('1440x1000 and 320x640');
    expect(REPORT.scenario.progressStorageKey).toBe(PROGRESS_STORAGE_KEY);
    expect(REPORT.scenario.expectedNextText).toBe('下一枚：贪食蛇·首局，还差 1 局');
    expect(REPORT.scenario.expectedProgressCount).toBe(10);
    expect(REPORT.scenario.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000 },
      { name: '320x640', width: 320, height: 640 },
    ]);
    expect(REPORT.scenario.games.map((game) => game.id)).toEqual([...GAME_ORDER]);
    expect(REPORT.rows).toHaveLength(8);
    const expectedOrder = (['before', 'after'] as const).flatMap((phase) =>
      GAME_ORDER.flatMap((game) =>
        VIEWPORT_ORDER.map((viewport) =>
          `${phase}-${game}-settlement-${viewport}.png`,
        ),
      ),
    );
    expect(REPORT.rows.map((row) => row.file)).toEqual(expectedOrder);
    expect(REPORT.rows.map((row) => row.file).sort()).toEqual(
      SHOTS.map((shot) => shot.file).sort(),
    );
  });

  it('derives each game scenario expectation from the shared achievement contract', () => {
    for (const game of REPORT.scenario.games) {
      const spec = GAME_SPECS[game.id];
      expect(game.title).toBe(spec.title);
      expect(game.route).toBe(spec.route);
      expect(game.hash).toBe(EXPECTED_HASHES[game.id]);
      expect(game.documentTitle).toBe(spec.documentTitle);
      expect(game.expectedDocumentTitle).toBe(spec.documentTitle);
      expect(game.overlayTitle).toBe(spec.overlayTitle);
      expect(game.state.length).toBeGreaterThan(0);
      expect(game.seededProgress).toEqual(seeded(game.id));
      expect(game.actionGroupSelector).toBe(spec.actionGroupSelector);
      expect(game.actionGroupLabel).toBe(spec.actionGroupLabel);
      expect(game.expectedActionsBefore).toEqual([...expectedActions('before', game.id)]);
      expect(game.expectedActionsAfter).toEqual([...expectedActions('after', game.id)]);
      expect(game.expectedActionButtonIds).toEqual([...spec.expectedActionButtonIds]);
      expect(game.expectedCompact).toBe(spec.expectedCompact);
      expect(game.debug).toEqual(spec.debug);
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
      expect(game.expectedUnlockTexts).toEqual([...spec.expectedUnlockTexts]);
      expect(game.expectedNextText).toBe(spec.expectedNextText);
      expect(formatNextAchievement(nextAchievement(after))).toBe(game.expectedNextText);
      expect(nextAchievement(after)?.definition.title).toBe('贪食蛇·首局');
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
      expect(probe.status).toBe('won');
      expect(probe.debugStatus).toBe('won');
      expect(probe.debugState?.status).toBe('won');
      if (row.game === 'zhen-sha') {
        expect(probe.debugState?.perfects).toBe(3);
        expect(probe.debugState?.score).toBe(1900);
        expect(probe.debugState?.hits).toBe(0);
        expect(probe.debugState?.step).toBe(543);
      } else {
        expect(probe.debugState?.perfects).toBeNull();
        expect(probe.debugState?.score).toBeNull();
        expect(probe.debugState?.step).toBeNull();
      }
      expect(probe.overlayTitle).toBe(game.overlayTitle);
      expect(probe.route).toBe(game.route);
      expect(probe.hash).toBe(game.hash);
      expect(probe.documentTitle).toBe(game.documentTitle);
      expect(probe.viewport).toEqual({ width: shot.width, height: shot.height });
      expect(probe.scroll.scrollX).toBe(0);
      expect(probe.scroll.scrollY).toBe(0);
      expect(probe.scroll.overflowX).toBeLessThanOrEqual(1);
      expect(probe.overlay.hidden).toBe(false);
      expect(probe.overlay.overflowX).not.toBeNull();
      expect(probe.overlay.overflowX ?? 99).toBeLessThanOrEqual(1);
      expect(probe.overlay.box).not.toBeNull();
      expect(probe.overlay.scrollTop).not.toBeNull();
      expect(probe.overlay.scrollHeight).not.toBeNull();
      expect(probe.overlay.clientHeight).not.toBeNull();
      const overlayBox = probe.overlay.box;
      if (overlayBox === null) throw new Error(`missing overlay box ${row.file}`);
      const expectedScrollTop =
        row.game === 'zhen-sha' && row.viewport === '1440x1000'
          ? row.phase === 'before'
            ? 87
            : 135
          : 0;
      expect(probe.overlay.scrollTop, `${row.file} overlay scrollTop`).toBe(expectedScrollTop);
      if (row.game === 'zhen-sha' && row.viewport === '1440x1000') {
        expect(probe.overlay.scrollHeight ?? 0).toBeGreaterThan(
          probe.overlay.clientHeight ?? 0,
        );
      }
      expect(probe.overlayActionsChildren).toEqual([...expectedActions(row.phase, row.game)]);
      expect(probe.actionButtons.map((button) => button.testid)).toEqual([
        ...spec.expectedActionButtonIds,
      ]);
      expect(probe.actionButtons).toHaveLength(spec.expectedActionButtonIds.length);
      expect(probe.allActionsInFrame, `${row.file} allActionsInFrame`).toBe(true);
      for (const button of probe.actionButtons) {
        expect(button.inFrame, `${row.file} ${button.testid}`).toBe(true);
        expectBoxInVisibleOverlay(button.box, overlayBox, probe.viewport);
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
        expect(probe.feedbackParentTestId).toBeNull();
        expect(probe.feedbackParentClass).toBe('');
        expect(probe.feedbackCompact).toBe(false);
        expect(probe.unlocked).toEqual([]);
        expect(probe.unlockedIds).toEqual([]);
        expect(probe.unlockedTexts).toEqual([]);
        expect(probe.next.text).toBe('');
        expect(probe.next.state).toBeNull();
        expect(probe.next.box).toBeNull();
        expect(probe.next.inFrame).toBe(false);
        expect(probe.overlaps).toEqual([]);
      } else {
        expect(probe.feedbackCount).toBe(1);
        expect(probe.feedbackVisible).toBe(true);
        expect(probe.feedbackPlacement).toBe(true);
        expect(probe.feedbackParentTestId).toBe(
          row.game === 'minesweeper' ? 'overlay-actions' : null,
        );
        expect(probe.feedbackParentClass).toBe(
          row.game === 'minesweeper'
            ? 'minesweeper-overlay-actions'
            : 'zhen-sha-overlay-actions',
        );
        expect(probe.feedbackCompact).toBe(spec.expectedCompact);
        expect(probe.feedbackInFrame).toBe(true);
        expect(probe.overlaps).toEqual([]);
        expect(probe.unlockedIds).toEqual([...game.expectedUnlocks]);
        expect(probe.unlockedTexts).toEqual([...game.expectedUnlockTexts]);
        expect(probe.unlocked.map((item) => item.id)).toEqual([...game.expectedUnlocks]);
        expect(probe.unlocked.map((item) => item.text)).toEqual([...game.expectedUnlockTexts]);
        expect(probe.next.text).toBe(game.expectedNextText);
        expect(probe.next.state).toBeNull();
        expect(probe.next.inFrame).toBe(true);
        const feedbackBox = expectBoxInVisibleOverlay(
          probe.feedbackBox,
          overlayBox,
          probe.viewport,
        );
        expectBoxInVisibleOverlay(probe.next.box, overlayBox, probe.viewport);
        for (const item of probe.unlocked) {
          expectBoxInVisibleOverlay(item.box, overlayBox, probe.viewport);
        }
        for (const button of probe.actionButtons) {
          const buttonBox = expectBoxInVisibleOverlay(
            button.box,
            overlayBox,
            probe.viewport,
          );
          expect(overlaps(feedbackBox, buttonBox), `${row.file} overlaps ${button.testid}`).toBe(false);
        }
      }
    }
  });
});

describe('evidence/plan-1413 README and docs source index', () => {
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
    expect(readme).toContain('不是当前工作树');
    expect(readme).toContain('不复制 PNG');
    expect(readme).toContain('不是冻结快照');
    expect(readme).toContain('#1493');
    expect(readme).toContain('#1543');
    expect(readme).toContain('ea4c326c');
    expect(readme).toContain(`git archive ${BEFORE_PRODUCT_SHORT} | tar -x -C .plan/plan-1413-before`);
    expect(readme).toContain(`git archive ${AFTER_PRODUCT_SHORT} | tar -x -C .plan/plan-1413-after`);
    expect(readme).toContain(
      'node evidence/plan-1413/provenance.mjs .plan/plan-1413-before --lane before --manifest',
    );
    expect(readme).toContain(
      'node evidence/plan-1413/provenance.mjs .plan/plan-1413-after --lane after --manifest',
    );
    expect(readme).toContain('tests/unit/evidence-plan-1413.test.ts');
    expect(readme).toContain('docs/screenshots/README.md');
    expect(readme).toContain('](./capture.mjs)');
    expect(readme).toContain('](./capture-report.json)');
    expect(readme).toContain('](./before-product-tree.json)');
    expect(readme).toContain('](./after-product-tree.json)');
    expect(readme).toContain('](./provenance.mjs)');
    expect(readme).toContain('](./provenance.d.mts)');
    const flatReadme = readme.replace(/\s+/g, ' ');
    expect(flatReadme, 'fixed archived trees provenance statement').toContain(
      '证据来自两棵固定归档树（Before `9a4d61d5`、After `1c837f49`），不是当前工作树：' +
        '当前 `main` 可能已有后续产品改动，复采与 provenance 校验一律以按固定 commit 展开的归档树为准',
    );
    expect(readme).toContain('PR 基线（main）`0530369b` 与原始证据提交 `4df213ed`');
    expect(readme, 'stale current-branch product-tree equality claim removed').not.toContain(
      '当前分支 `0530369b`',
    );

    const rows = readme.split('\n');
    for (const shot of SHOTS) {
      expect(readme, `${shot.file} image link`).toContain(`](./${shot.file})`);
      const row = rows.find((line) => line.includes(`\`${shot.file}\``) && line.includes(shot.sha256));
      expect(row, `${shot.file} PNG table row`).toBeDefined();
      expect(row, `${shot.file} bytes`).toContain(String(shot.bytes));
      expect(row, `${shot.file} dimensions`).toContain(`${shot.width}×${shot.height}`);
    }

    for (const target of localLinks(readme)) {
      expect(existsSync(resolve(EVIDENCE_DIR, target)), target).toBe(true);
    }
  });

  it('indexes evidence/plan-1413 from docs/screenshots/README.md without copying PNGs or adding rows', () => {
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    expect(docsReadme.split(SOURCE_INDEX_HEADING)).toHaveLength(2);
    const index = section(docsReadme, SOURCE_INDEX_HEADING);
    expect(index).toContain('evidence/plan-1413/');
    expect(index).toContain('8 张 PNG');
    expect(index).toContain(BEFORE_PRODUCT_COMMIT);
    expect(index).toContain(AFTER_PRODUCT_COMMIT);
    expect(index).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(index).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(index).toContain(CAPTURE_COMMAND);
    expect(index).toContain('tests/unit/evidence-plan-1413.test.ts');
    expect(index).toContain('不复制 PNG');
    expect(index).toContain('不是 mockup');
    expect(index).toContain('不是冻结快照');
    expect(index).toContain(`git archive ${BEFORE_PRODUCT_SHORT} | tar -x -C .plan/plan-1413-before`);
    expect(index).toContain(`git archive ${AFTER_PRODUCT_SHORT} | tar -x -C .plan/plan-1413-after`);
    expect(index).toContain(
      'node evidence/plan-1413/provenance.mjs <archive-root> --lane <before|after> --manifest',
    );
    expect(index).not.toContain('![');
    for (const line of index.split('\n')) {
      expect(line.trimStart().startsWith('|'), `docs index table row: ${line}`).toBe(false);
    }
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

describe('evidence/plan-1413 stage-marker and provenance guards', () => {
  it('accepts matching phase fixtures and rejects missing baseline, missing shared and wrong-phase markers', () => {
    const beforeRoot = fixture('before', 'plan-1413-before-');
    const afterRoot = fixture('after', 'plan-1413-after-');
    expect(() => assertPhaseMarkers(beforeRoot, 'before')).not.toThrow();
    expect(() => assertPhaseMarkers(afterRoot, 'after')).not.toThrow();

    const beforeMissingBaseline = fixture('before', 'plan-1413-before-baseline-');
    const zhenBeforePath = viewPath(beforeMissingBaseline, 'zhen-sha');
    writeFileSync(
      zhenBeforePath,
      readFileSync(zhenBeforePath, 'utf8').replace('createGhostLinkAction', ''),
    );
    expect(() => assertPhaseMarkers(beforeMissingBaseline, 'before')).toThrow(
      /zhen-sha view is missing the baseline settlement marker/,
    );

    const beforeWithAchievement = fixture('before', 'plan-1413-before-marker-');
    writeFileSync(
      viewPath(beforeWithAchievement, 'minesweeper'),
      `${readFileSync(viewPath(beforeWithAchievement, 'minesweeper'), 'utf8')}createAchievementSettlement\n`,
    );
    expect(() => assertPhaseMarkers(beforeWithAchievement, 'before')).toThrow(
      /already contains the achievement settlement marker/,
    );

    const beforeWithShared = fixture('before', 'plan-1413-before-shared-');
    writeFileSync(
      join(beforeWithShared, 'src', 'games', 'achievement-settlement.ts'),
      'export {};\n',
    );
    expect(() => assertPhaseMarkers(beforeWithShared, 'before')).toThrow(
      /should not exist/,
    );

    expect(() => assertPhaseMarkers(beforeRoot, 'after')).toThrow(
      /missing src\/games\/achievement-settlement\.ts/,
    );
    expect(() => assertPhaseMarkers(afterRoot, 'before')).toThrow(/should not exist/);

    const afterMissingShared = fixture('after', 'plan-1413-after-shared-');
    rmSync(join(afterMissingShared, 'src', 'games', 'achievement-settlement.ts'));
    expect(() => assertPhaseMarkers(afterMissingShared, 'after')).toThrow(
      /missing src\/games\/achievement-settlement\.ts/,
    );

    const afterMissingContract = fixture('after', 'plan-1413-after-contract-');
    rmSync(join(afterMissingContract, 'src', 'share', 'achievement-feedback.ts'));
    expect(() => assertPhaseMarkers(afterMissingContract, 'after')).toThrow(
      /missing src\/share\/achievement-feedback\.ts/,
    );

    const afterMissingViewMarker = fixture('after', 'plan-1413-after-view-');
    const zhenAfterPath = viewPath(afterMissingViewMarker, 'zhen-sha');
    writeFileSync(
      zhenAfterPath,
      readFileSync(zhenAfterPath, 'utf8').replace('readAchievementProgressSnapshot', ''),
    );
    expect(() => assertPhaseMarkers(afterMissingViewMarker, 'after')).toThrow(
      /missing the achievement settlement marker/,
    );

    const afterMissingSettlementMarker = fixture('after', 'plan-1413-after-settlement-');
    writeFileSync(
      join(afterMissingSettlementMarker, 'src', 'games', 'achievement-settlement.ts'),
      'export function createAchievementSettlement() {}\n',
    );
    expect(() => assertPhaseMarkers(afterMissingSettlementMarker, 'after')).toThrow(
      /is missing/,
    );

    const afterMissingContractMarker = fixture('after', 'plan-1413-after-contract-marker-');
    writeFileSync(
      join(afterMissingContractMarker, 'src', 'share', 'achievement-feedback.ts'),
      'export {};\n',
    );
    expect(() => assertPhaseMarkers(afterMissingContractMarker, 'after')).toThrow(
      /missing the shared next-achievement contract/,
    );

    expect(() => assertPhaseMarkers(beforeRoot, 'weird' as Phase)).toThrow(
      /unknown phase/,
    );
  });

  it('exits non-zero from the provenance CLI for a missing tree', () => {
    const missing = join(tempDir('plan-1413-missing-'), 'not-there');
    const result = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, missing, '--lane', 'before'],
      { encoding: 'utf8' },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('evidence/plan-1413/provenance.mjs');
    expect(result.stderr).toContain(BEFORE_PRODUCT_SHORT);
    expect(result.stderr).toContain('missing');
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);
});

describe('evidence/plan-1413 capture script guards', () => {
  it('declares only the desktop target and the fixed preview port', () => {
    const result = spawnSync(process.execPath, [SCRIPT_PATH, '--print-capture-targets'], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: 4613,
    });
  }, CAPTURE_SPAWN_TEST_TIMEOUT_MS);

  it('uses real fixed builds, both games and clipped-overlay geometry checks without mocking the page', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    expect(source).toContain('assertPhaseMarkers');
    expect(source).toContain('computeProductTreeDigest');
    expect(source).toContain('assertBeforeProductTree');
    expect(source).toContain('assertAfterProductTree');
    expect(source).toContain('playToSettlement');
    expect(source).toContain('scrollOverlayToBottom');
    expect(source).toContain('inOverlay(box)');
    expect(source).toContain('achievement-feedback');
    expect(source).toContain("waitUntil: 'networkidle'");
    expect(source).toContain('zhen-sha-fixed-debug-result');
    expect(source).toContain('MINESWEEPER_WIN_CLICK');
    expect(source).toContain('ZHEN_SHA_STEP_TICKS');
    expect(source).not.toContain('page.route(');
    expect(source).not.toContain('setContent(');
    expect(source).not.toContain('page.waitForTimeout');
    expect(source).toContain('VITE_ENTRY');
    expect(source).toContain("'build'");
    expect(source).toContain("'preview'");
  });
});
