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
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertPhaseMarkers,
  assertProductTrees,
  digestProductTreeFiles,
} from '../../evidence/plan-1314/provenance.mjs';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface ButtonState {
  readonly difficulty: string;
  readonly text: string;
  readonly pressed: boolean;
  readonly height: number;
  readonly box: Box | null;
}

interface DifficultyState {
  readonly found: boolean;
  readonly visible: boolean;
  readonly box: Box | null;
  readonly inFrame: boolean;
  readonly pressedDifficulty: string | null;
  readonly pressedCount: number;
  readonly expectedLabels: Readonly<Record<string, string>>;
  readonly buttons: readonly ButtonState[];
}

interface BestState {
  readonly found: boolean;
  readonly value: string;
  readonly expected: string | null;
  readonly visible: boolean;
  readonly box: Box | null;
  readonly inFrame: boolean;
  readonly label: string;
  readonly labelMatches: boolean;
  readonly inHud: boolean;
  readonly hudBestLabelCount: number;
}

interface ProbeState {
  readonly gameId: string;
  readonly hash: string;
  readonly title: string;
  readonly h1: string;
  readonly rootCount: number;
  readonly canvasCount: number;
  readonly status: string;
  readonly statusText: string;
  readonly overlayTitle: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly documentWidth: number;
  readonly clientWidth: number;
  readonly documentHeight: number;
  readonly scrollY: number;
  readonly prefersDark: boolean;
  readonly prefersReducedMotion: boolean;
  readonly locale: string;
  readonly timezone: string;
  readonly difficulty: DifficultyState;
  readonly best: BestState;
  readonly bestStorage: Readonly<Record<string, string | null>>;
  readonly allStorage: Readonly<Record<string, string>>;
  readonly untrackedStorageKeys: readonly string[];
  readonly tierBest: Readonly<Record<string, string | null>>;
  readonly bodyText: string;
  readonly bothSelectorAndBestVisible: boolean;
}

type Phase = 'before' | 'after';
type GameId = 'snake' | 'tetris';
type ViewportName = '1440x1000' | '320x640';

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly fullPage: boolean;
  readonly deviceScaleFactor: number;
  readonly engine: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly string[];
  readonly state: ProbeState;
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
      readonly sha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly sha256: string;
      readonly fileCount: number;
    };
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly scenario: {
    readonly routes: readonly { readonly game: string; readonly hash: string }[];
    readonly state: string;
    readonly difficulty: string;
    readonly tierProbeOrder: readonly string[];
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly viewports: readonly {
      readonly name: string;
      readonly width: number;
      readonly height: number;
      readonly fullPage: boolean;
    }[];
    readonly deviceScaleFactor: number;
    readonly screenshot: string;
    readonly seededDifficulty: Readonly<Record<string, string>>;
    readonly seededBestScores: Readonly<Record<string, string>>;
    readonly expectedBestScores: Readonly<
      Record<string, Readonly<Record<string, string | null>>>
    >;
    readonly expectedTierBest: Readonly<
      Record<
        string,
        Readonly<Record<string, Readonly<Record<string, string | null>>>>
      >
    >;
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

interface ShotContract {
  readonly file: string;
  readonly phase: Phase;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

vi.setConfig({ testTimeout: 30_000 });

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

interface PhaseFixtureInput {
  readonly viewSnake: string;
  readonly viewTetris: string;
  readonly bestScores: string | null;
}

function makePhaseFixture({
  viewSnake,
  viewTetris,
  bestScores,
}: PhaseFixtureInput): string {
  const root = temporaryDirectory('plan-1314-phase-');
  mkdirSync(join(root, 'src/games/snake'), { recursive: true });
  mkdirSync(join(root, 'src/games/tetris'), { recursive: true });
  writeFileSync(join(root, 'src/games/snake/snake-view.ts'), viewSnake);
  writeFileSync(join(root, 'src/games/tetris/tetris-view.ts'), viewTetris);
  if (bestScores !== null) {
    mkdirSync(join(root, 'src/share'), { recursive: true });
    writeFileSync(join(root, 'src/share/best-scores.ts'), bestScores);
  }
  return root;
}

function makeDriftedProductTree(): string {
  const root = temporaryDirectory('plan-1314-drift-');
  mkdirSync(join(root, 'public'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  for (const file of [
    'index.html',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
  ]) {
    writeFileSync(join(root, file), `${file}\n`);
  }
  writeFileSync(join(root, 'public/placeholder.txt'), 'placeholder\n');
  writeFileSync(join(root, 'src/placeholder.ts'), 'export {};\n');
  return root;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1314';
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
  '## 贪食蛇与俄罗斯方块分档最高分 Before/After 来源（Issue #1314 / 收尾子任务）';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_BROWSER_VERSION = '156.0.8078.80';
const DIFFICULTY = 'hard';
const GAMES: readonly GameId[] = ['snake', 'tetris'];
const VIEWPORT_DIMENSIONS: Readonly<
  Record<ViewportName, { readonly width: number; readonly height: number }>
> = {
  '1440x1000': { width: 1440, height: 1000 },
  '320x640': { width: 320, height: 640 },
};
const GAME_META: Readonly<
  Record<
    GameId,
    {
      readonly title: string;
      readonly h1: string;
      readonly hash: string;
      readonly statusText: string;
      readonly overlayTitle: string;
    }
  >
> = {
  snake: {
    title: '贪食蛇 · Playground Arcade',
    h1: '贪食蛇 Snake',
    hash: '#/games/snake?debug=1&seed=135',
    statusText: '',
    overlayTitle: '吃掉果实，别撞墙',
  },
  tetris: {
    title: '俄罗斯方块 · Playground Arcade',
    h1: '俄罗斯方块 Tetris',
    hash: '#/games/tetris?debug=1&seed=135',
    statusText: '待开始',
    overlayTitle: '堆出你的最高分',
  },
};
const EXPECTED_DOCUMENT_HEIGHT: Readonly<
  Record<
    Phase,
    Readonly<Record<GameId, Readonly<Record<ViewportName, number>>>>
  >
> = {
  before: {
    snake: { '1440x1000': 1246, '320x640': 1864 },
    tetris: { '1440x1000': 1445, '320x640': 2136 },
  },
  after: {
    snake: { '1440x1000': 1246, '320x640': 1864 },
    tetris: { '1440x1000': 1445, '320x640': 2134 },
  },
};
const SEEDED_DIFFICULTY: Readonly<Record<string, string>> = {
  'playground:v1:snake.difficulty': DIFFICULTY,
  'playground:v1:tetris.difficulty': DIFFICULTY,
};
const SEEDED_BEST_SCORES: Readonly<Record<string, string>> = {
  'playground:v1:snake.highscore': '777',
};
const SEEDED_STORAGE: Readonly<Record<string, string>> = {
  ...SEEDED_DIFFICULTY,
  ...SEEDED_BEST_SCORES,
};
const EXPECTED_BEST_SCORES: Readonly<
  Record<Phase, Readonly<Record<GameId, string | null>>>
> = {
  before: { snake: '777', tetris: null },
  after: { snake: '0', tetris: '0' },
};
const EXPECTED_TIER_BEST: Readonly<
  Record<
    Phase,
    Readonly<Record<GameId, Readonly<Record<string, string | null>>>>
  >
> = {
  before: {
    snake: { easy: '777', normal: '777', hard: '777' },
    tetris: { easy: null, normal: null, hard: null },
  },
  after: {
    snake: { easy: '0', normal: '777', hard: '0' },
    tetris: { easy: '0', normal: '0', hard: '0' },
  },
};
const DIFFICULTY_LABELS: Readonly<Record<string, string>> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
};
const EXPECTED_FILES = [
  'README.md',
  'after-snake-best-1440x1000.png',
  'after-snake-best-320x640.png',
  'after-tetris-best-1440x1000.png',
  'after-tetris-best-320x640.png',
  'after-product-tree.json',
  'before-snake-best-1440x1000.png',
  'before-snake-best-320x640.png',
  'before-tetris-best-1440x1000.png',
  'before-tetris-best-320x640.png',
  'before-product-tree.json',
  'capture-report.json',
  'capture.mjs',
  'provenance.d.mts',
  'provenance.mjs',
].sort();
const SHOTS: readonly ShotContract[] = [
  {
    file: 'before-snake-best-1440x1000.png',
    phase: 'before',
    game: 'snake',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 373361,
    sha256:
      '18328089018fbfb54bb93c9dbd8d2a094d4a96c9e3ac3bc9c03669117bd25433',
  },
  {
    file: 'before-snake-best-320x640.png',
    phase: 'before',
    game: 'snake',
    viewport: '320x640',
    width: 320,
    height: 1864,
    bytes: 188901,
    sha256:
      '106f6fbf67d55612376a24dc2dd6a3d2a50d64f51d1459eb5fd8c94f726a8bcc',
  },
  {
    file: 'before-tetris-best-1440x1000.png',
    phase: 'before',
    game: 'tetris',
    viewport: '1440x1000',
    width: 1440,
    height: 1445,
    bytes: 406047,
    sha256:
      '203c04b9d343863ff4fca66ace5e642f9bacba825a55f922e4e68183a2a8d7d9',
  },
  {
    file: 'before-tetris-best-320x640.png',
    phase: 'before',
    game: 'tetris',
    viewport: '320x640',
    width: 320,
    height: 2136,
    bytes: 209322,
    sha256:
      'e9114aa9eef8018225bff8b8bfae52187d787157894017a4eee0c0ed3c43a5b5',
  },
  {
    file: 'after-snake-best-1440x1000.png',
    phase: 'after',
    game: 'snake',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 373410,
    sha256:
      '7cdf31e3f3ed9d761e1c3bef098d5f3bebabe4ace7fd3f81995d140c8e44e6a3',
  },
  {
    file: 'after-snake-best-320x640.png',
    phase: 'after',
    game: 'snake',
    viewport: '320x640',
    width: 320,
    height: 1864,
    bytes: 188647,
    sha256:
      '0eabc7c8a1d60ae363f049ad230783e463414d877f9893865833b306ab89488a',
  },
  {
    file: 'after-tetris-best-1440x1000.png',
    phase: 'after',
    game: 'tetris',
    viewport: '1440x1000',
    width: 1440,
    height: 1445,
    bytes: 406406,
    sha256:
      'b107edfc3048a95fb3cd20fd1c4f3c811c0de8df4c89153ddab46a00888a2c49',
  },
  {
    file: 'after-tetris-best-320x640.png',
    phase: 'after',
    game: 'tetris',
    viewport: '320x640',
    width: 320,
    height: 2134,
    bytes: 212445,
    sha256:
      '6651ee2a5648f4d02d7d6ea7ecf1bf6b30794fbce32f736f974fcbed0b72290e',
  },
];
const BASE_ASSERTIONS = [
  'no-console-or-page-errors',
  'game-route',
  'game-title',
  'game-title-h1',
  'game-root-mounted',
  'ready-state',
  'viewport-matches',
  'dark-reduced-motion',
  'locale-timezone',
  'scroll-at-top',
  'no-horizontal-scroll',
  'tracked-storage-preserved',
  'difficulty-selector-present',
  'difficulty-selector-three-tiers',
  'difficulty-hard-selected',
  'difficulty-touch-targets-44',
  'difficulty-selector-in-frame',
  'tier-best-values',
];

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex'), 'PNG signature').toBe(
    PNG_SIGNATURE,
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function readReport(): CaptureReport {
  const parsed: unknown = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));
  expect(parsed, 'capture-report.json parses to an object').toBeTypeOf('object');
  expect(parsed).not.toBeNull();
  return parsed as CaptureReport;
}

function sortedEntries(
  record: Readonly<Record<string, string | null>>,
): [string, string | null][] {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

function requireBox(box: Box | null, label: string): Box {
  if (box === null) {
    throw new Error(`${label}: expected a rendered box`);
  }
  return box;
}

function rectsOverlap(left: Box, right: Box): boolean {
  const overlapX =
    Math.min(left.x + left.width, right.x + right.width) -
    Math.max(left.x, right.x);
  const overlapY =
    Math.min(left.y + left.height, right.y + right.height) -
    Math.max(left.y, right.y);
  return overlapX > 0.5 && overlapY > 0.5;
}

function insideImage(box: Box, image: { readonly width: number; readonly height: number }): boolean {
  return (
    box.x >= -0.5 &&
    box.y >= -0.5 &&
    box.right <= image.width + 0.5 &&
    box.bottom <= image.height + 0.5
  );
}

function rowFor(
  report: CaptureReport,
  phase: Phase,
  game: GameId,
  viewport: ViewportName,
): CaptureRow {
  const row = report.rows.find(
    (candidate) =>
      candidate.phase === phase &&
      candidate.game === game &&
      candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`capture-report.json 缺少 ${phase} ${game} ${viewport} 行`);
  }
  return row;
}

function shotFullPage(shot: ShotContract): boolean {
  return (
    shot.viewport === '320x640' ||
    (shot.game === 'tetris' && shot.viewport === '1440x1000')
  );
}

function expectedAssertions(shot: ShotContract): string[] {
  const assertions = [...BASE_ASSERTIONS];
  const expectedBest = EXPECTED_BEST_SCORES[shot.phase][shot.game];
  if (expectedBest === null) {
    assertions.push('best-hud-absent', 'best-hud-label-absent');
  } else {
    assertions.push(
      'best-hud-present',
      'best-hud-label',
      'best-hud-value',
      'best-hud-in-frame',
      'selector-and-best-in-frame',
      'selector-best-non-overlapping',
    );
    if (shot.phase === 'after') {
      assertions.push('best-hud-tier-key');
    }
    if (shot.phase === 'before' && shot.game === 'snake') {
      assertions.push('legacy-single-best');
    }
    if (shot.phase === 'after' && shot.game === 'snake') {
      assertions.push('legacy-normal-fallback');
    }
    if (shot.phase === 'after' && shot.game === 'tetris') {
      assertions.push('tetris-three-tiers-zero');
    }
  }
  assertions.push('both-selector-and-best-visible');
  assertions.push(shotFullPage(shot) ? 'png-full-page' : 'png-matches-viewport');
  return assertions;
}

/** The text of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const bodyStart = start + 1 + heading.length;
  const end = text.indexOf('\n## ', bodyStart);
  return text.slice(bodyStart, end === -1 ? undefined : end);
}

function localLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/.test(target)) {
      continue;
    }
    const clean = target.split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') {
      targets.push(clean);
    }
  }
  return targets;
}

function readmeRow(text: string, file: string): string {
  const row = text
    .split('\n')
    .find(
      (line) =>
        line.startsWith('|') && line.includes(`[\`${file}\`](./${file})`),
    );
  if (row === undefined) {
    throw new Error(`README 缺少 ${file} 的表格行`);
  }
  return row;
}

describe('evidence/plan-1314 committed file set', () => {
  it('contains exactly the eight PNGs, README, capture script, report, provenance and product-tree manifests', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
    ).toEqual([]);
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `${file} 存在`).toBe(true);
    }
    expect(SHOTS).toHaveLength(8);
  });
});

describe('evidence/plan-1314 PNG bytes and report rows', () => {
  it('matches every PNG signature, IHDR dimension, byte count, sha256 and report row', () => {
    const report = readReport();
    expect(report.rows.map((row) => row.file)).toEqual(
      SHOTS.map((shot) => shot.file),
    );
    expect(
      new Set(
        report.rows.map(
          (row) => `${row.phase}:${row.game}:${row.viewport}`,
        ),
      ).size,
    ).toBe(8);
    expect(new Set(report.rows.map((row) => row.sha256)).size).toBe(8);

    for (const shot of SHOTS) {
      const path = join(EVIDENCE_DIR, shot.file);
      const bytes = readFileSync(path);
      const size = pngSize(bytes);
      expect(size, `${shot.file} 的 IHDR`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} 的字节数`).toBe(shot.bytes);
      expect(sha256(path), `${shot.file} 的实际 sha256`).toBe(shot.sha256);

      const row = rowFor(report, shot.phase, shot.game, shot.viewport);
      expect(row.file).toBe(shot.file);
      expect(row.fullPage).toBe(shotFullPage(shot));
      expect(row.deviceScaleFactor).toBe(1);
      expect(row.engine).toBe('chromium');
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.state.viewport).toEqual(VIEWPORT_DIMENSIONS[shot.viewport]);
    }
  });

  it('keeps every Before and After pair byte-distinct', () => {
    const byKey = new Map(
      SHOTS.map((shot) => [
        `${shot.phase}:${shot.game}:${shot.viewport}`,
        shot.sha256,
      ]),
    );
    for (const game of GAMES) {
      for (const viewport of ['1440x1000', '320x640'] as const) {
        const before = byKey.get(`before:${game}:${viewport}`);
        const after = byKey.get(`after:${game}:${viewport}`);
        expect(before, `before ${game} ${viewport} sha256`).toBeDefined();
        expect(after, `after ${game} ${viewport} sha256`).toBeDefined();
        expect(after, `${game} ${viewport} Before/After 必须字节不同`).not.toBe(
          before,
        );
      }
    }
  });
});

describe('evidence/plan-1314 report API assertions and geometry', () => {
  it('records fixed seeded storage, READY state, hard tier and read-only best scores', () => {
    const report = readReport();
    expect(report.scenario.seededDifficulty).toEqual(SEEDED_DIFFICULTY);
    expect(report.scenario.seededBestScores).toEqual(SEEDED_BEST_SCORES);
    expect(report.scenario.expectedBestScores).toEqual(EXPECTED_BEST_SCORES);
    expect(report.scenario.tierProbeOrder).toEqual(['easy', 'normal', 'hard']);
    expect(report.scenario.expectedTierBest).toEqual(EXPECTED_TIER_BEST);

    for (const shot of SHOTS) {
      const row = rowFor(report, shot.phase, shot.game, shot.viewport);
      const state = row.state;
      const meta = GAME_META[shot.game];
      const dimensions = VIEWPORT_DIMENSIONS[shot.viewport];
      const image = { width: shot.width, height: shot.height };

      expect(state.gameId).toBe(shot.game);
      expect(state.hash).toBe(meta.hash);
      expect(state.title).toBe(meta.title);
      expect(state.h1).toBe(meta.h1);
      expect(state.rootCount).toBe(1);
      expect(state.canvasCount).toBeGreaterThanOrEqual(1);
      expect(state.status).toBe('ready');
      expect(state.statusText).toBe(meta.statusText);
      expect(state.overlayTitle).toBe(meta.overlayTitle);
      expect(state.scrollY).toBe(0);
      expect(state.documentWidth, `${row.file} 无横向滚动`).toBe(
        state.clientWidth,
      );
      expect(state.clientWidth).toBe(dimensions.width);
      expect(state.documentHeight).toBe(
        EXPECTED_DOCUMENT_HEIGHT[shot.phase][shot.game][shot.viewport],
      );
      expect(state.prefersDark).toBe(true);
      expect(state.prefersReducedMotion).toBe(true);
      expect(state.locale).toBe('zh-CN');
      expect(state.timezone).toBe('UTC');

      expect(sortedEntries(state.allStorage)).toEqual(
        sortedEntries(SEEDED_STORAGE),
      );
      expect(sortedEntries(state.bestStorage)).toEqual(
        sortedEntries(SEEDED_BEST_SCORES),
      );
      expect(sortedEntries(state.tierBest)).toEqual(
        sortedEntries(EXPECTED_TIER_BEST[shot.phase][shot.game]),
      );
      expect(state.untrackedStorageKeys).toEqual([
        `playground:v1:${shot.game}.lastPlayed`,
      ]);

      expect(state.difficulty.found).toBe(true);
      expect(state.difficulty.visible).toBe(true);
      expect(state.difficulty.inFrame).toBe(true);
      expect(state.difficulty.pressedDifficulty).toBe(DIFFICULTY);
      expect(state.difficulty.pressedCount).toBe(1);
      expect(state.difficulty.expectedLabels).toEqual(DIFFICULTY_LABELS);
      expect(state.difficulty.buttons.map((button) => button.difficulty)).toEqual(
        ['easy', 'normal', 'hard'],
      );
      expect(state.difficulty.buttons.map((button) => button.text)).toEqual([
        '简单',
        '普通',
        '困难',
      ]);
      expect(
        state.difficulty.buttons.filter((button) => button.pressed),
      ).toHaveLength(1);
      expect(
        state.difficulty.buttons.find((button) => button.pressed)?.difficulty,
      ).toBe(DIFFICULTY);
      const selectorBox = requireBox(
        state.difficulty.box,
        `${row.file} 难度选择器`,
      );
      expect(insideImage(selectorBox, image)).toBe(true);

      for (const button of state.difficulty.buttons) {
        expect(button.height, `${row.file} ${button.difficulty} ≥44px`).toBeGreaterThanOrEqual(
          44,
        );
        const box = requireBox(
          button.box,
          `${row.file} 难度按钮 ${button.difficulty}`,
        );
        expect(insideImage(box, image)).toBe(true);
      }

      const expectedBest = EXPECTED_BEST_SCORES[shot.phase][shot.game];
      expect(state.best.expected).toBe(expectedBest);
      if (expectedBest === null) {
        expect(state.best.found).toBe(false);
        expect(state.best.value).toBe('');
        expect(state.best.visible).toBe(false);
        expect(state.best.box).toBeNull();
        expect(state.best.inFrame).toBe(false);
        expect(state.best.label).toBe('');
        expect(state.best.labelMatches).toBe(false);
        expect(state.best.inHud).toBe(false);
        expect(state.best.hudBestLabelCount).toBe(0);
        expect(state.bodyText).toContain('堆出你的最高分');
        expect(state.bothSelectorAndBestVisible).toBe(false);
      } else {
        expect(state.best.found).toBe(true);
        expect(state.best.visible).toBe(true);
        expect(state.best.value).toBe(expectedBest);
        expect(state.best.label).toBe('最高分');
        expect(state.best.labelMatches).toBe(true);
        expect(state.best.inHud).toBe(true);
        expect(state.best.hudBestLabelCount).toBe(1);
        expect(state.best.inFrame).toBe(true);
        expect(state.bothSelectorAndBestVisible).toBe(true);
        const bestBox = requireBox(state.best.box, `${row.file} 最高分`);
        expect(insideImage(bestBox, image)).toBe(true);
        expect(rectsOverlap(selectorBox, bestBox)).toBe(false);
        if (shot.phase === 'before' && shot.game === 'snake') {
          expect(state.best.value).toBe(
            SEEDED_BEST_SCORES['playground:v1:snake.highscore'],
          );
        }
        if (shot.phase === 'after' && shot.game === 'snake') {
          expect(state.best.value).toBe(
            EXPECTED_TIER_BEST.after.snake[DIFFICULTY],
          );
          expect(state.tierBest).toEqual({
            easy: '0',
            normal: '777',
            hard: '0',
          });
        }
        if (shot.phase === 'after' && shot.game === 'tetris') {
          expect(state.best.value).toBe('0');
          expect(state.tierBest).toEqual({
            easy: '0',
            normal: '0',
            hard: '0',
          });
        }
      }

      const expected = expectedAssertions(shot);
      for (const assertionName of expected) {
        expect(
          row.assertions,
          `${row.file} 缺少断言 ${assertionName}`,
        ).toContain(assertionName);
      }
      expect(new Set(row.assertions).size).toBe(row.assertions.length);
      expect(row.assertions).toEqual(expected);
    }
  });

  it('keeps the 1440x1000 viewport and 320x640 full-page geometry in one frame contract', () => {
    const report = readReport();
    for (const shot of SHOTS) {
      const row = rowFor(report, shot.phase, shot.game, shot.viewport);
      const state = row.state;
      const image = { width: shot.width, height: shot.height };
      if (shot.viewport === '1440x1000') {
        expect(shot.width).toBe(1440);
        expect(row.fullPage).toBe(shotFullPage(shot));
        if (shot.game === 'tetris') {
          expect(shot.height).toBe(state.documentHeight);
          expect(shot.height).toBeGreaterThan(1000);
        } else {
          expect(shot.height).toBe(1000);
          expect(state.documentHeight).toBeGreaterThanOrEqual(shot.height);
        }
      } else {
        expect(shot.width).toBe(320);
        expect(shot.height).toBe(state.documentHeight);
        expect(shot.height).toBeGreaterThan(640);
        expect(row.fullPage).toBe(true);
        expect(state.viewport).toEqual({ width: 320, height: 640 });
      }
      const selectorBox = requireBox(state.difficulty.box, `${row.file} 选择器`);
      expect(insideImage(selectorBox, image)).toBe(true);
      if (state.best.box !== null) {
        const bestBox = requireBox(state.best.box, `${row.file} 最高分`);
        expect(insideImage(bestBox, image)).toBe(true);
        expect(rectsOverlap(selectorBox, bestBox)).toBe(false);
        expect(bestBox.y).toBeLessThan(selectorBox.y);
      }
    }
  });
});

describe('evidence/plan-1314 provenance and environment', () => {
  it('pins both product commits, manifests, digests and file counts', () => {
    expect(BEFORE_PRODUCT_COMMIT).toBe(
      'c304abcd9914dae5b18b99178b43da2b229076b7',
    );
    expect(AFTER_PRODUCT_COMMIT).toBe(
      '34bc274505cd8a2423053661e43cc04b4f97c7aa',
    );
    expect(BEFORE_PRODUCT_SHORT).toBe('c304abcd');
    expect(AFTER_PRODUCT_SHORT).toBe('34bc2745');
    expect(BEFORE_FILE_COUNT).toBe(156);
    expect(AFTER_FILE_COUNT).toBe(157);
    expect(BEFORE_PRODUCT_TREE_SHA256).toBe(
      '4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df',
    );
    expect(AFTER_PRODUCT_TREE_SHA256).toBe(
      '5cbcb87985274662b7a49697a881c1d7179d550b10176a353b12f5cc29032881',
    );
    expect(AFTER_PRODUCT_TREE_SHA256).not.toBe(BEFORE_PRODUCT_TREE_SHA256);

    const beforeManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'before-product-tree.json'),
      {
        expectedCommit: BEFORE_PRODUCT_COMMIT,
        expectedSha256: BEFORE_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1314/before-product-tree.json',
      },
    );
    const afterManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'after-product-tree.json'),
      {
        expectedCommit: AFTER_PRODUCT_COMMIT,
        expectedSha256: AFTER_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1314/after-product-tree.json',
      },
    );
    expect(beforeManifest.fileCount).toBe(BEFORE_FILE_COUNT);
    expect(afterManifest.fileCount).toBe(AFTER_FILE_COUNT);
    expect(Object.keys(beforeManifest.files)).toHaveLength(BEFORE_FILE_COUNT);
    expect(Object.keys(afterManifest.files)).toHaveLength(AFTER_FILE_COUNT);
    expect(digestProductTreeFiles(beforeManifest.files)).toBe(
      BEFORE_PRODUCT_TREE_SHA256,
    );
    expect(digestProductTreeFiles(afterManifest.files)).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(PRODUCT_TREE_ROOTS).toEqual([
      'index.html',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vite.config.ts',
      'public',
      'src',
      'scripts/lib/pages-deploy.mjs',
      'scripts/generate-pwa.mjs',
      'scripts/lib/pwa-build.mjs',
      'scripts/pwa',
      'scripts/generate-playbook.ts',
      'scripts/playbook',
    ]);

    const isProductPath = (path: string): boolean =>
      PRODUCT_TREE_ROOTS.some(
        (root) => path === root || path.startsWith(`${root}/`),
      );
    const beforePaths = Object.keys(beforeManifest.files);
    const afterPaths = Object.keys(afterManifest.files);
    expect(beforePaths.every(isProductPath)).toBe(true);
    expect(afterPaths.every(isProductPath)).toBe(true);
    expect(beforePaths.some((path) => path.includes('.test.'))).toBe(false);
    expect(afterPaths.some((path) => path.includes('.test.'))).toBe(false);
    expect(beforeManifest.files['src/share/best-scores.ts']).toBeUndefined();
    expect(afterManifest.files['src/share/best-scores.ts']).toMatch(
      /^[0-9a-f]{64}$/,
    );
    expect(beforeManifest.files['src/games/snake/snake-view.ts']).not.toBe(
      afterManifest.files['src/games/snake/snake-view.ts'],
    );
    expect(beforeManifest.files['src/games/tetris/tetris-view.ts']).not.toBe(
      afterManifest.files['src/games/tetris/tetris-view.ts'],
    );
  });

  it('records the exact provenance, scenario and fixed container environment in the report', () => {
    const report = readReport();
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1314);
    expect(report.subtask).toBe('t1');
    expect(report.title).toBe(
      'Snake and Tetris per-difficulty best scores Before / After',
    );
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_PRODUCT_SHORT);
    expect(report.afterCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.provenance).toEqual({
      before: {
        commit: BEFORE_PRODUCT_COMMIT,
        sha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
      },
      productTreeRoots: PRODUCT_TREE_ROOTS,
    });
    expect(report.afterBuildTree).toEqual({
      root: '.plan/plan-1314-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report.scenario).toEqual({
      routes: [
        { game: 'snake', hash: GAME_META.snake.hash },
        { game: 'tetris', hash: GAME_META.tetris.hash },
      ],
      state: 'READY',
      difficulty: DIFFICULTY,
      tierProbeOrder: ['easy', 'normal', 'hard'],
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      viewports: [
        { name: '1440x1000', width: 1440, height: 1000, fullPage: false },
        { name: '320x640', width: 320, height: 640, fullPage: true },
      ],
      deviceScaleFactor: 1,
      screenshot:
        'desktop 1440x1000 viewport screenshot for Snake and full-page capture at a 1440x1000 viewport for Tetris; mobile full page at a 320x640 viewport',
      seededDifficulty: SEEDED_DIFFICULTY,
      seededBestScores: SEEDED_BEST_SCORES,
      expectedBestScores: EXPECTED_BEST_SCORES,
      expectedTierBest: EXPECTED_TIER_BEST,
    });
    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      dpr: '1',
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: FIXED_IMAGE_DIGEST,
      browserVersion: FIXED_BROWSER_VERSION,
      engine: 'chromium',
    });
  });
});

describe('evidence/plan-1314 README and docs source index', () => {
  it('documents every PNG hash and the non-mockup capture provenance', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    for (const marker of [
      BEFORE_PRODUCT_COMMIT,
      BEFORE_PRODUCT_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      FIXED_IMAGE_DIGEST,
      CAPTURE_COMMAND,
      'npm run deps:worktree',
      '不是 mockup',
      '真实 Chromium',
      '1440×1000',
      '320×640',
      '320×1864',
      '320×2134',
      '320×2136',
      '1440×1445',
      '44px',
      'tests/unit/evidence-plan-1314.test.ts',
      '没有最高分 HUD',
      'playground:v1:snake.highscore',
      'snake.highscore',
      `git archive ${BEFORE_PRODUCT_COMMIT} | tar -x -C .plan/plan-1314-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-1314-after`,
    ]) {
      expect(readme, `README 缺少「${marker}」`).toContain(marker);
    }
    for (const shot of SHOTS) {
      expect(readme, `README 缺少 ${shot.file}`).toContain(shot.file);
      expect(readme, `README 缺少 ${shot.file} 的图片链接`).toContain(
        `](./${shot.file})`,
      );
      const row = readmeRow(readme, shot.file);
      expect(row, `README ${shot.file} 阶段`).toContain(
        shot.phase === 'before' ? 'Before' : 'After',
      );
      expect(row, `README ${shot.file} 游戏`).toContain(
        shot.game === 'snake' ? '贪食蛇' : '俄罗斯方块',
      );
      expect(row, `README ${shot.file} 尺寸`).toContain(
        `${shot.width}×${shot.height}`,
      );
      expect(row, `README ${shot.file} 字节数`).toContain(String(shot.bytes));
      expect(row, `README ${shot.file} sha256`).toContain(shot.sha256);
    }
    for (const target of localLinks(readme)) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
    for (const shot of SHOTS) {
      expect(
        readme
          .split('\n')
          .some(
            (line) =>
              line.includes('![') && line.includes(`](./${shot.file})`),
          ),
        `README 缺少 ${shot.file} 的图片嵌入`,
      ).toBe(true);
    }
  });

  it('indexes the evidence lane from docs/screenshots/README.md without adding PNG rows', () => {
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    const indexSection = section(docsReadme, SOURCE_INDEX_HEADING);
    expect(indexSection).toContain(
      '[`evidence/plan-1314/`](../../evidence/plan-1314/README.md)',
    );
    for (const marker of [
      BEFORE_PRODUCT_COMMIT,
      BEFORE_PRODUCT_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      CAPTURE_COMMAND,
      'before-product-tree.json',
      'after-product-tree.json',
      '1440×1000',
      '320×640',
      '320×1864',
      '320×2134',
      '320×2136',
      '1440×1445',
      '不是 mockup',
      '固定产品提交',
      '仍可从两棵固定归档重采，不是冻结',
      '没有 `[data-testid="best"]`',
      'playground:v1:snake.highscore',
      'snake.highscore',
      '44px',
      'tests/unit/evidence-plan-1314.test.ts',
    ]) {
      expect(indexSection, `docs 索引缺少「${marker}」`).toContain(marker);
    }
    for (const shot of SHOTS) {
      expect(indexSection, `docs 索引缺少 ${shot.file}`).toContain(shot.file);
      expect(indexSection, `docs 索引缺少 ${shot.file} sha256`).toContain(
        shot.sha256,
      );
      expect(
        existsSync(join(DOCS_SCREENSHOTS_DIR, shot.file)),
        `${shot.file} 不得复制进 docs/screenshots`,
      ).toBe(false);
    }
    expect(
      readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) =>
        file.includes('plan-1314'),
      ),
      'docs/screenshots 不能新增 plan-1314 文件',
    ).toEqual([]);
    const manifests = readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) =>
      /^capture-sha256-manifest.*\.json$/.test(file),
    );
    expect(manifests.length, 'sha256 清单文件').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_SCREENSHOTS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能登记 plan-1314 证据`).not.toContain(
        'plan-1314',
      );
      for (const shot of SHOTS) {
        expect(text, `${manifest} 不能登记 ${shot.file}`).not.toContain(
          shot.file,
        );
      }
    }
    expect(
      indexSection.split('\n').filter((line) => line.startsWith('|')),
    ).toEqual([]);
    expect(indexSection).not.toContain('![');
    for (const target of localLinks(indexSection)) {
      expect(
        existsSync(resolve(DOCS_SCREENSHOTS_DIR, target)),
        `docs 索引相对链接不存在：${target}`,
      ).toBe(true);
    }
    const evidenceReadme = readFileSync(
      resolve(DOCS_SCREENSHOTS_DIR, '../../evidence/plan-1314/README.md'),
      'utf8',
    );
    expect(evidenceReadme).toContain(BEFORE_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(AFTER_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(CAPTURE_COMMAND);
  });
});

describe('evidence/plan-1314 capture script guards', () => {
  it('declares the desktop capture target before any tree preparation or build', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 20_000,
      },
    );
    expect(result.error, 'capture preflight must exit promptly').toBeUndefined();
    expect(result.status, 'capture preflight status').toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: 4590,
    });
  });

  it('keeps provenance and phase-marker guards ahead of the builds', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    const declaration = source.indexOf(
      'isPrintCaptureTargetsRequested(process.argv.slice(2))',
    );
    const prepareBefore = source.indexOf("prepareRoot(beforeRoot, 'before')");
    const prepareAfter = source.indexOf("prepareRoot(afterRoot, 'after')");
    const buildBefore = source.indexOf('buildTree(beforeRoot');
    const buildAfter = source.indexOf('buildTree(afterRoot');

    expect(declaration).toBeGreaterThanOrEqual(0);
    expect(prepareBefore).toBeGreaterThanOrEqual(0);
    expect(prepareAfter).toBeGreaterThanOrEqual(0);
    expect(buildBefore).toBeGreaterThanOrEqual(0);
    expect(buildAfter).toBeGreaterThanOrEqual(0);
    expect(declaration).toBeLessThan(prepareBefore);
    expect(prepareBefore).toBeLessThan(buildBefore);
    expect(prepareAfter).toBeLessThan(buildBefore);
    expect(prepareAfter).toBeLessThan(buildAfter);
    expect(buildBefore).toBeLessThan(buildAfter);
    expect(source.indexOf('assertProductTrees(')).toBeGreaterThanOrEqual(0);
    expect(
      source.indexOf('assertPhaseMarkers(root, phase)'),
    ).toBeGreaterThanOrEqual(0);
    expect(source).toContain('computeProductTreeDigest(root)');
    expect(source).toContain("launchCaptureBrowser('chromium')");
    expect(source).toContain("createHash('sha256')");
    expect(source).toContain('renameSync(temp, target)');
    expect(source).toContain('tracked-storage-preserved');
    expect(source).toContain('best-hud-value');
    expect(source).toContain('difficulty-hard-selected');
    expect(source).toContain('both-selector-and-best-visible');
    expect(source).toContain('selector-best-non-overlapping');
    expect(source).toContain('tier-best-values');
    expect(source).toContain('legacy-normal-fallback');
    expect(source).toContain('tetris-three-tiers-zero');
    expect(source).toContain('desktopFullPage: true');
    expect(source).toContain('desktopFullPage: false');
    expect(source).not.toContain('page.setContent');
    expect(source).not.toContain('data:image/png');
  });
});

describe('evidence/plan-1314 provenance and phase-marker behavior', () => {
  it('reports both lanes when both product trees drift', () => {
    let message = '';
    try {
      assertProductTrees({
        beforeRoot: '/fixture-before',
        afterRoot: '/fixture-after',
        beforeActual: {
          sha256: '0'.repeat(64),
          files: { 'index.html': '1'.repeat(64) },
        },
        afterActual: {
          sha256: '2'.repeat(64),
          files: { 'index.html': '3'.repeat(64) },
        },
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('Product tree provenance failed for 2 lane(s)');
    expect(message).toContain('the pinned #1314 Before product tree');
    expect(message).toContain('the pinned #1314 After product tree');
  });

  it('accepts matching phase fixtures and rejects missing or wrong-phase markers', () => {
    const beforeFixture = {
      viewSnake:
        "const HIGH_SCORE_KEY = 'snake.highscore';\n" +
        "const html = '<dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
      viewTetris:
        "const html = '<div data-testid=\"difficulty-selector\"></div>';\n",
      bestScores: null,
    };
    const before = makePhaseFixture(beforeFixture);
    expect(() => assertPhaseMarkers(before, 'before')).not.toThrow();
    expect(() => assertPhaseMarkers(before, 'after')).toThrow(
      /is missing src\/share\/best-scores\.ts/,
    );

    const beforeWithBest = makePhaseFixture({
      ...beforeFixture,
      bestScores: 'export {};\n',
    });
    expect(() => assertPhaseMarkers(beforeWithBest, 'before')).toThrow(
      /best-scores\.ts should not exist/,
    );

    const beforeWithSnakeContract = makePhaseFixture({
      ...beforeFixture,
      viewSnake:
        "const x = readBestScore;\nconst HIGH_SCORE_KEY = 'snake.highscore';\n" +
        "const html = '<dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(beforeWithSnakeContract, 'before')).toThrow(
      /snake view already uses the shared tiered best-score contract/,
    );

    const beforeWithTetrisMarker = makePhaseFixture({
      ...beforeFixture,
      viewTetris:
        "const html = '<dt>最高分</dt><dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(beforeWithTetrisMarker, 'before')).toThrow(
      /tetris view already renders the best-score HUD/,
    );

    const beforeWithoutLegacy = makePhaseFixture({
      ...beforeFixture,
      viewSnake:
        "const html = '<dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(beforeWithoutLegacy, 'before')).toThrow(
      /snake view is missing the legacy single best-score marker/,
    );

    const afterFixture = {
      viewSnake:
        "readBestScore(); recordBestScore();\n" +
        "const html = '<dt>最高分</dt><dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
      viewTetris:
        "readBestScore(); recordBestScore();\n" +
        "const html = '<dt>最高分</dt><dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
      bestScores:
        'export function readBestScore() {}\nexport function recordBestScore() {}\n',
    };
    const after = makePhaseFixture(afterFixture);
    expect(() => assertPhaseMarkers(after, 'after')).not.toThrow();

    const afterMissingBestScores = makePhaseFixture({
      ...afterFixture,
      bestScores: null,
    });
    expect(() => assertPhaseMarkers(afterMissingBestScores, 'after')).toThrow(
      /is missing src\/share\/best-scores\.ts/,
    );

    const afterMissingContract = makePhaseFixture({
      ...afterFixture,
      bestScores: 'export {};\n',
    });
    expect(() => assertPhaseMarkers(afterMissingContract, 'after')).toThrow(
      /is missing the shared best-score contract/,
    );

    const afterMissingSnakeMarker = makePhaseFixture({
      ...afterFixture,
      viewSnake:
        "const html = '<dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(afterMissingSnakeMarker, 'after')).toThrow(
      /snake view is missing the tiered best-score contract/,
    );

    const afterMissingTetrisMarker = makePhaseFixture({
      ...afterFixture,
      viewTetris:
        "readBestScore(); recordBestScore();\n" +
        "const html = '<dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(afterMissingTetrisMarker, 'after')).toThrow(
      /tetris view is missing the best-score HUD or difficulty selector contract/,
    );
    expect(() => assertPhaseMarkers(after, 'sideways')).toThrow(
      /unknown phase/,
    );
  });

  it('exits non-zero from the provenance CLI for drifted and missing trees', () => {
    const driftedRoot = makeDriftedProductTree();
    for (const lane of [
      {
        name: 'before',
        label: 'Before',
        commit: BEFORE_PRODUCT_COMMIT,
        sha256: BEFORE_PRODUCT_TREE_SHA256,
        archive: 'git archive c304abcd',
      },
      {
        name: 'after',
        label: 'After',
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        archive: 'git archive 34bc2745',
      },
    ] as const) {
      const result = spawnSync(
        process.execPath,
        [PROVENANCE_PATH, driftedRoot, '--lane', lane.name],
        { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
      );
      expect(
        result.error,
        `${lane.name} provenance CLI must exit promptly`,
      ).toBeUndefined();
      expect(result.status, `${lane.name} drifted tree status`).toBe(1);
      expect(result.stderr).toContain(
        `the pinned #1314 ${lane.label} product tree`,
      );
      expect(result.stderr).toContain(lane.archive);
      const output = JSON.parse(result.stdout) as {
        readonly root: string;
        readonly commit: string;
        readonly productTreeSha256: string;
        readonly files: Record<string, string>;
      };
      expect(output.root).toBe(driftedRoot);
      expect(output.commit).toBe(lane.commit);
      expect(output.productTreeSha256).not.toBe(lane.sha256);
      expect(output.files).toHaveProperty('index.html');
    }

    const manifestOnly = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, driftedRoot, '--lane', 'after', '--manifest'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(manifestOnly.status).toBe(1);
    const manifestOutput = JSON.parse(manifestOnly.stdout) as Record<
      string,
      unknown
    >;
    expect(manifestOutput).not.toHaveProperty('root');
    expect(manifestOutput.commit).toBe(AFTER_PRODUCT_COMMIT);
    expect(manifestOutput.productTreeSha256).not.toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );

    const missingRoot = join(
      temporaryDirectory('plan-1314-missing-'),
      'absent',
    );
    const missing = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, missingRoot, '--lane', 'after'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(
      missing.error,
      'missing provenance CLI must exit promptly',
    ).toBeUndefined();
    expect(missing.status, 'missing tree status').toBe(1);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toContain('is missing "index.html"');
    expect(missing.stderr).toContain('git archive 34bc2745 | tar -x -C');
  });
});
