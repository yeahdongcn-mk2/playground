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
} from '../../evidence/plan-1317/provenance.mjs';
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
  readonly disabled?: boolean;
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
  readonly expected?: string | null;
  readonly visible: boolean;
  readonly box: Box | null;
  readonly inFrame: boolean;
  readonly label: string;
  readonly labelMatches: boolean;
  readonly inHud: boolean;
}

interface ViewportSpec {
  readonly name: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly fullPage: boolean;
}

interface GameProbeState {
  readonly title: string;
  readonly hash: string;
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
  readonly seededValues: Readonly<Record<string, string | null>>;
  readonly seededStorage: Readonly<Record<string, string>>;
  readonly storage: Readonly<Record<string, string>>;
  readonly otherStorageKeys: readonly string[];
  readonly bodyText: string;
  readonly bothSelectorAndBestVisible: boolean;
}

interface RecordEntryState {
  readonly gameId: string | null;
  readonly href: string | null;
  readonly text: string;
}

interface ActionState {
  readonly testId: string;
  readonly found: boolean;
  readonly tag: string | null;
  readonly text: string;
  readonly box: Box | null;
}

interface BestValueState {
  readonly gameId: string;
  readonly difficulty: string;
  readonly testId: string;
  readonly found: boolean;
  readonly value: string;
  readonly expected: string;
  readonly gameTitle: string;
  readonly tierLabel: string;
  readonly visible: boolean;
  readonly box: Box | null;
}

interface RecordsProbeState {
  readonly title: string;
  readonly h1Count: number;
  readonly h1: string;
  readonly recordsPageCount: number;
  readonly recordsEntryCount: number;
  readonly recordsEntries: readonly RecordEntryState[];
  readonly recordsList: Box | null;
  readonly recordsEmptyCount: number;
  readonly actionsContainer: Box | null;
  readonly actions: readonly ActionState[];
  readonly bestSectionCount: number;
  readonly bestSection: Box | null;
  readonly bestTitle: string;
  readonly bestNote: string;
  readonly bestValues: readonly BestValueState[];
  readonly bodyText: string;
  readonly hash: string;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly prefersDark: boolean;
  readonly prefersReducedMotion: boolean;
  readonly locale: string;
  readonly timezone: string;
  readonly historyValue: string | null;
  readonly seededHistoryText: string;
  readonly bestStorage: Readonly<Record<string, string | null>>;
  readonly allStorage: Readonly<Record<string, string>>;
}

interface NewRecordDebugState {
  readonly status: string;
  readonly score: number;
  readonly lives: number;
  readonly level: number;
  readonly bricksLength: number;
  readonly seed: number;
}

interface NewRecordProbeState {
  readonly title: string;
  readonly hash: string;
  readonly h1: string;
  readonly rootCount: number;
  readonly canvasCount: number;
  readonly status: string;
  readonly overlayKicker: string;
  readonly overlayTitle: string;
  readonly overlayBody: string;
  readonly overlayScore: string;
  readonly score: string;
  readonly lives: string;
  readonly bricksLeft: string;
  readonly best: BestState;
  readonly difficulty: DifficultyState;
  readonly debug: NewRecordDebugState | null;
  readonly seededValues: Readonly<Record<string, string | null>>;
  readonly seededStorage: Readonly<Record<string, string>>;
  readonly storage: Readonly<Record<string, string>>;
  readonly otherStorageKeys: readonly string[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly documentWidth: number;
  readonly clientWidth: number;
  readonly documentHeight: number;
  readonly scrollY: number;
  readonly prefersDark: boolean;
  readonly prefersReducedMotion: boolean;
  readonly locale: string;
  readonly timezone: string;
  readonly bodyText: string;
}

type Phase = 'before' | 'after';
type Category = 'game-best' | 'records' | 'breakout-new-record';
type GameId = 'snake' | 'tetris' | '2048' | 'breakout';
type ShotGame = GameId | 'records';
type ViewportName = '1440x1000' | '320x640';

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly category: Category;
  readonly game: ShotGame;
  readonly viewport: ViewportName;
  readonly fullPage: boolean;
  readonly deviceScaleFactor: number;
  readonly engine: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly string[];
  readonly state: unknown;
}

interface SeededHistoryEntry {
  readonly at: number;
  readonly card: {
    readonly gameId: string;
    readonly gameTitle: string;
    readonly result: string;
    readonly primaryNumber: number;
    readonly secondaryNumbers: readonly number[];
    readonly timeLabel: string;
    readonly accent: string;
  };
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
    readonly games: {
      readonly routes: readonly { readonly game: string; readonly hash: string }[];
      readonly state: string;
      readonly difficulty: string;
      readonly seededDifficulty: Readonly<Record<string, string>>;
      readonly seededBestScores: Readonly<Record<string, string>>;
      readonly expectedBestScores: Readonly<
        Record<Phase, Readonly<Record<GameId, string | null>>>
      >;
    };
    readonly records: {
      readonly page: string;
      readonly seededHistoryKey: string;
      readonly seededRecords: readonly SeededHistoryEntry[];
      readonly seededBestScores: Readonly<Record<string, string>>;
      readonly expectedBestScores: Readonly<
        Record<GameId, Readonly<Record<string, string>>>
      >;
    };
    readonly breakoutNewRecord: {
      readonly hash: string;
      readonly initialLives: number;
      readonly initialBricks: number;
      readonly expectedScore: number;
      readonly difficulty: string;
      readonly seededBestScores: Readonly<Record<string, string>>;
      readonly expected: Readonly<
        Record<
          Phase,
          {
            readonly overlayTitle: string;
            readonly overlayBody: string;
            readonly best: string | null;
            readonly hardBest: string;
          }
        >
      >;
    };
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly viewports: readonly ViewportSpec[];
    readonly recordsViewports: readonly ViewportSpec[];
    readonly deviceScaleFactor: number;
    readonly screenshot: string;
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
  readonly category: Category;
  readonly game: ShotGame;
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
  readonly snake: string;
  readonly tetris: string;
  readonly game2048: string;
  readonly breakout: string;
  readonly recordsPage: string;
  readonly recordsCss: string;
  readonly bestScores: string | null;
}

function makePhaseFixture({
  snake,
  tetris,
  game2048,
  breakout,
  recordsPage,
  recordsCss,
  bestScores,
}: PhaseFixtureInput): string {
  const root = temporaryDirectory('plan-1317-phase-');
  mkdirSync(join(root, 'src/games/snake'), { recursive: true });
  mkdirSync(join(root, 'src/games/tetris'), { recursive: true });
  mkdirSync(join(root, 'src/games/2048'), { recursive: true });
  mkdirSync(join(root, 'src/games/breakout'), { recursive: true });
  mkdirSync(join(root, 'src/app'), { recursive: true });
  writeFileSync(join(root, 'src/games/snake/snake-view.ts'), snake);
  writeFileSync(join(root, 'src/games/tetris/tetris-view.ts'), tetris);
  writeFileSync(join(root, 'src/games/2048/view.ts'), game2048);
  writeFileSync(join(root, 'src/games/breakout/view.ts'), breakout);
  writeFileSync(join(root, 'src/app/records-page.ts'), recordsPage);
  writeFileSync(join(root, 'src/app/records-page.css'), recordsCss);
  if (bestScores !== null) {
    mkdirSync(join(root, 'src/share'), { recursive: true });
    writeFileSync(join(root, 'src/share/best-scores.ts'), bestScores);
  }
  return root;
}

const BEFORE_FIXTURE: PhaseFixtureInput = {
  snake:
    "const BEST_KEY = 'snake.highscore';\n" +
    "const html = '<div data-testid=\"difficulty-selector\"></div>';\n",
  tetris: "const html = '<div data-testid=\"difficulty-selector\"></div>';\n",
  game2048:
    "const BEST_SCORE_KEY = '2048.best';\n" +
    "const html = '<dd data-testid=\"best\">0</dd><div data-testid=\"difficulty-selector\"></div>';\n",
  breakout: "const html = '<div data-testid=\"difficulty-selector\"></div>';\n",
  recordsPage: "const html = '<section></section>';\n",
  recordsCss: '.records-page {}\n',
  bestScores: null,
};

const AFTER_VIEW =
  'readBestScore(); recordBestScore();\n' +
  "const html = '<dt>最高分</dt><dd data-testid=\"best\"></dd><div data-testid=\"difficulty-selector\"></div>';\n" +
  "const title = '新纪录';\n" +
  "const body = '这局刷新了你的最高分';\n";

const AFTER_FIXTURE: PhaseFixtureInput = {
  snake: AFTER_VIEW,
  tetris: AFTER_VIEW,
  game2048: AFTER_VIEW,
  breakout: AFTER_VIEW,
  recordsPage:
    "readBestScores();\n" +
    'const testId = `records-best-${gameId}-${difficulty}`;\n' +
    "const title = '本机最高分';\n" +
    "const html = '<section data-testid=\"records-best\"></section>';\n",
  recordsCss: '.records-page__best {}\n@media (max-width: 560px) { }\n',
  bestScores:
    'export function readBestScore() {}\n' +
    'export function recordBestScore() {}\n' +
    'export function readBestScores() {}\n',
};

function makeDriftedProductTree(): string {
  const root = temporaryDirectory('plan-1317-drift-');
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
const EVIDENCE_RELATIVE = 'evidence/plan-1317';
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
  '## 分档最高分收口 Before/After 来源（Issue #1317 / 收口子任务）';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_BROWSER_VERSION = '156.0.8078.80';
const DIFFICULTY = 'hard';
const HISTORY_KEY = 'playground:v1:report.history';
const GAME_IDS: readonly GameId[] = ['snake', 'tetris', '2048', 'breakout'];
const VIEWPORT_DIMENSIONS: Readonly<
  Record<ViewportName, { readonly width: number; readonly height: number }>
> = {
  '1440x1000': { width: 1440, height: 1000 },
  '320x640': { width: 320, height: 640 },
};
const DIFFICULTY_LABELS: Readonly<Record<string, string>> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
};
const GAME_READABLE: Readonly<Record<ShotGame, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  records: '战绩册',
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
  '2048': {
    title: '2048 · Playground Arcade',
    h1: '2048 Twenty Forty-Eight',
    hash: '#/games/2048?debug=1&seed=135',
    statusText: '准备开始',
    overlayTitle: '合并出 2048',
  },
  breakout: {
    title: '打砖块 · Playground Arcade',
    h1: '打砖块 Breakout',
    hash: '#/games/breakout?debug=1&seed=135',
    statusText: '待开始',
    overlayTitle: '击碎整面砖墙',
  },
};
const EXPECTED_DOCUMENT_HEIGHTS: Readonly<
  Record<
    Phase,
    Readonly<Record<GameId, Readonly<Record<ViewportName, number>>>>
  >
> = {
  before: {
    snake: { '1440x1000': 1246, '320x640': 1864 },
    tetris: { '1440x1000': 1445, '320x640': 2136 },
    '2048': { '1440x1000': 1084, '320x640': 1544 },
    breakout: { '1440x1000': 1220, '320x640': 1826 },
  },
  after: {
    snake: { '1440x1000': 1246, '320x640': 1864 },
    tetris: { '1440x1000': 1445, '320x640': 2134 },
    '2048': { '1440x1000': 1084, '320x640': 1544 },
    breakout: { '1440x1000': 1220, '320x640': 1826 },
  },
};
const SEEDED_DIFFICULTY: Readonly<Record<string, string>> = {
  'playground:v1:snake.difficulty': DIFFICULTY,
  'playground:v1:tetris.difficulty': DIFFICULTY,
  'playground:v1:2048.difficulty': DIFFICULTY,
  'playground:v1:breakout.difficulty': DIFFICULTY,
};
const SEEDED_BEST_SCORES: Readonly<Record<string, string>> = {
  'playground:v1:snake.best.easy': '12',
  'playground:v1:snake.best.normal': '120',
  'playground:v1:snake.best.hard': '2048',
  'playground:v1:snake.highscore': '90',
  'playground:v1:tetris.best.easy': '640',
  'playground:v1:tetris.best.normal': '1280',
  'playground:v1:tetris.best.hard': '2560',
  'playground:v1:2048.best.easy': '512',
  'playground:v1:2048.best.normal': '4096',
  'playground:v1:2048.best.hard': '8192',
  'playground:v1:2048.best': '65536',
  'playground:v1:breakout.best.easy': '100',
  'playground:v1:breakout.best.normal': '250',
  'playground:v1:breakout.best.hard': '500',
};
const GAME_SEEDED_STORAGE: Readonly<Record<string, string>> = {
  ...SEEDED_DIFFICULTY,
  ...SEEDED_BEST_SCORES,
};
const SEEDED_HISTORY_ENTRIES: readonly SeededHistoryEntry[] = [
  {
    at: 1_800_000_000_000,
    card: {
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'won',
      primaryNumber: 42,
      secondaryNumbers: [12.5, 3],
      timeLabel: '2026-12-05 21:30',
      accent: '#22d3ee',
    },
  },
  {
    at: 1_799_000_000_000,
    card: {
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'ended',
      primaryNumber: 1280,
      secondaryNumbers: [8],
      timeLabel: '2026-12-04 19:05',
      accent: '#f0abfc',
    },
  },
];
const SEEDED_HISTORY = { version: 1, entries: SEEDED_HISTORY_ENTRIES };
const RECORDS_SEEDED_STORAGE: Readonly<Record<string, string>> = {
  [HISTORY_KEY]: JSON.stringify(SEEDED_HISTORY),
  ...SEEDED_BEST_SCORES,
};
const EXPECTED_GAME_BEST_SCORES: Readonly<
  Record<Phase, Readonly<Record<GameId, string | null>>>
> = {
  before: { snake: '90', tetris: null, '2048': '65536', breakout: null },
  after: { snake: '2048', tetris: '2560', '2048': '8192', breakout: '500' },
};
const EXPECTED_RECORDS_BEST_SCORES: Readonly<
  Record<GameId, Readonly<Record<string, string>>>
> = {
  snake: { easy: '12', normal: '120', hard: '2048' },
  tetris: { easy: '640', normal: '1280', hard: '2560' },
  '2048': { easy: '512', normal: '65536', hard: '8192' },
  breakout: { easy: '100', normal: '250', hard: '500' },
};
const BREAKOUT_RECORD_HASH =
  '#/games/breakout?debug=1&seed=99&lives=1&bricks=0,0;0,1&ball=44,130,0,-600';
const BREAKOUT_RECORD_STORAGE: Readonly<Record<string, string>> = {
  'playground:v1:breakout.difficulty': DIFFICULTY,
  'playground:v1:breakout.best.easy': '120',
  'playground:v1:breakout.best.normal': '250',
  'playground:v1:breakout.best.hard': '5',
};
const BREAKOUT_RECORD_AFTER_STORAGE: Readonly<Record<string, string>> = {
  'playground:v1:breakout.difficulty': DIFFICULTY,
  'playground:v1:breakout.best.easy': '120',
  'playground:v1:breakout.best.normal': '250',
  'playground:v1:breakout.best.hard': '10',
};
const BREAKOUT_RECORD_EXPECTED: Readonly<
  Record<
    Phase,
    {
      readonly overlayTitle: string;
      readonly overlayBody: string;
      readonly best: string | null;
      readonly hardBest: string;
    }
  >
> = {
  before: {
    overlayTitle: '生命用完了',
    overlayBody: '按 R 或点击按钮，再来一局。',
    best: null,
    hardBest: '5',
  },
  after: {
    overlayTitle: '新纪录！',
    overlayBody: '这局刷新了你的最高分。',
    best: '10',
    hardBest: '10',
  },
};

const SUPPORT_FILES = [
  'README.md',
  'after-product-tree.json',
  'before-product-tree.json',
  'capture-report.json',
  'capture.mjs',
  'provenance.d.mts',
  'provenance.mjs',
];

const SHOTS: readonly ShotContract[] = [
  {
    file: 'before-snake-best-1440x1000.png',
    phase: 'before',
    category: 'game-best',
    game: 'snake',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 374036,
    sha256:
      '3699604d39f8d92f18f8d7d24e3c5a93894b8aaf61033e84a5ac039ed559ca4f',
  },
  {
    file: 'before-snake-best-320x640.png',
    phase: 'before',
    category: 'game-best',
    game: 'snake',
    viewport: '320x640',
    width: 320,
    height: 1864,
    bytes: 189119,
    sha256:
      '89fae8ed79b7c5033c6cb74d402d7fbb6843790f1d53be70adeed82d301e33fe',
  },
  {
    file: 'before-tetris-best-1440x1000.png',
    phase: 'before',
    category: 'game-best',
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
    category: 'game-best',
    game: 'tetris',
    viewport: '320x640',
    width: 320,
    height: 2136,
    bytes: 209188,
    sha256:
      '249cac33ffcbdbfa8f51cef3ad4c4a648eb672d81d8ae3daca365c128a816a97',
  },
  {
    file: 'before-2048-best-1440x1000.png',
    phase: 'before',
    category: 'game-best',
    game: '2048',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 372863,
    sha256:
      '9cd6f89f819a998460d08e81508593df8ae214762f1d9c693910c452faf5fd14',
  },
  {
    file: 'before-2048-best-320x640.png',
    phase: 'before',
    category: 'game-best',
    game: '2048',
    viewport: '320x640',
    width: 320,
    height: 1544,
    bytes: 190709,
    sha256:
      '845fe614bc0db8cfa9ec879b19862a70e8fd81575601405e899f326c0949311b',
  },
  {
    file: 'before-breakout-best-1440x1000.png',
    phase: 'before',
    category: 'game-best',
    game: 'breakout',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 357432,
    sha256:
      'b0136ccb1f576bcfd5288fa6909b5361080fa110f090cdf9080069ffe4763045',
  },
  {
    file: 'before-breakout-best-320x640.png',
    phase: 'before',
    category: 'game-best',
    game: 'breakout',
    viewport: '320x640',
    width: 320,
    height: 1826,
    bytes: 212047,
    sha256:
      '318b275694fd9c79cb7696da82b6780e0f3c5158157bce74b719d398e480014d',
  },
  {
    file: 'before-records-1440x1000.png',
    phase: 'before',
    category: 'records',
    game: 'records',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 301802,
    sha256:
      '671ed5e5c639d0f961c5a5bc0aa3b6651e27ca0f9ce814f3b2106c3c187f4098',
  },
  {
    file: 'before-records-320x640.png',
    phase: 'before',
    category: 'records',
    game: 'records',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 108091,
    sha256:
      '4f19405267ca4e56862df4fa622bf97dd1407da19349427515387282d2440835',
  },
  {
    file: 'before-breakout-new-record-1440x1000.png',
    phase: 'before',
    category: 'breakout-new-record',
    game: 'breakout',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 344204,
    sha256:
      '468a98a058ad0f730e98251e853f9a85fdace912a9b8441c6ae35441e6e1a1f0',
  },
  {
    file: 'before-breakout-new-record-320x640.png',
    phase: 'before',
    category: 'breakout-new-record',
    game: 'breakout',
    viewport: '320x640',
    width: 320,
    height: 1826,
    bytes: 206477,
    sha256:
      '0c47e254eaa464707a5b0ef1fa360cacc8b619045c6e088af43696a53dc60410',
  },
  {
    file: 'after-snake-best-1440x1000.png',
    phase: 'after',
    category: 'game-best',
    game: 'snake',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 374628,
    sha256:
      '0bae36144d61cb0cffe41aba28612770f5a8f9fd0f45a2b4fa58f4403a072ec1',
  },
  {
    file: 'after-snake-best-320x640.png',
    phase: 'after',
    category: 'game-best',
    game: 'snake',
    viewport: '320x640',
    width: 320,
    height: 1864,
    bytes: 189513,
    sha256:
      '6390dff28db070646333475aa59cdbae7739501c0d7e4b33f37ff0cec6173b3d',
  },
  {
    file: 'after-tetris-best-1440x1000.png',
    phase: 'after',
    category: 'game-best',
    game: 'tetris',
    viewport: '1440x1000',
    width: 1440,
    height: 1445,
    bytes: 408022,
    sha256:
      'edc04eed8219c610b2fb074afc35b5775ff8c40ac77cb14d5f9f6fe16701280d',
  },
  {
    file: 'after-tetris-best-320x640.png',
    phase: 'after',
    category: 'game-best',
    game: 'tetris',
    viewport: '320x640',
    width: 320,
    height: 2134,
    bytes: 213752,
    sha256:
      '502028b461eeeec9ca1a605ec024b80a0265a73b7ac7040551a236d262b6e361',
  },
  {
    file: 'after-2048-best-1440x1000.png',
    phase: 'after',
    category: 'game-best',
    game: '2048',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 372625,
    sha256:
      '36ab0e9e6901a54b15cc3a74b622b1109b01906c6740cab85190c903a667fc4c',
  },
  {
    file: 'after-2048-best-320x640.png',
    phase: 'after',
    category: 'game-best',
    game: '2048',
    viewport: '320x640',
    width: 320,
    height: 1544,
    bytes: 190232,
    sha256:
      '4d00e3149c3b61b85cc4a58d51dd6b13a67471354c1d532ff8daf21436f28726',
  },
  {
    file: 'after-breakout-best-1440x1000.png',
    phase: 'after',
    category: 'game-best',
    game: 'breakout',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 358514,
    sha256:
      'c6d96df8c51efcf80c88a30b7a885b6febbb999ead25314bcfff6f83f2de6d62',
  },
  {
    file: 'after-breakout-best-320x640.png',
    phase: 'after',
    category: 'game-best',
    game: 'breakout',
    viewport: '320x640',
    width: 320,
    height: 1826,
    bytes: 213780,
    sha256:
      'e042a207241a5168558ba42b541dbc04be90c718badb1e838207becddd4cd642',
  },
  {
    file: 'after-records-1440x1000.png',
    phase: 'after',
    category: 'records',
    game: 'records',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 245318,
    sha256:
      'dfa8268ca9c514ef23b2e52c086b463365acaff1e013c55eb10358434c58918f',
  },
  {
    file: 'after-records-320x640.png',
    phase: 'after',
    category: 'records',
    game: 'records',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 115405,
    sha256:
      'fc99fb908b5f7d5f3c15c59b69ea4cfb0a2e96acc3740ab2e5b3b97dc332d7e8',
  },
  {
    file: 'after-breakout-new-record-1440x1000.png',
    phase: 'after',
    category: 'breakout-new-record',
    game: 'breakout',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 344388,
    sha256:
      '7bc17ea659de0ca908ae161b8a4ddc322f49be0264b539cca636a1f0550f626b',
  },
  {
    file: 'after-breakout-new-record-320x640.png',
    phase: 'after',
    category: 'breakout-new-record',
    game: 'breakout',
    viewport: '320x640',
    width: 320,
    height: 1826,
    bytes: 207880,
    sha256:
      'db4ed15868a801bc41dafb98f0ef59da9290d1db5122dfe10427d6712142f671',
  },
];

const EXPECTED_FILES = [...SUPPORT_FILES, ...SHOTS.map((shot) => shot.file)].sort();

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

function insideImage(
  box: Box,
  image: { readonly width: number; readonly height: number },
): boolean {
  return (
    box.x >= -0.5 &&
    box.y >= -0.5 &&
    box.right <= image.width + 0.5 &&
    box.bottom <= image.height + 0.5
  );
}

function stateAs<T>(row: CaptureRow): T {
  return row.state as T;
}

function rowFor(report: CaptureReport, shot: ShotContract): CaptureRow {
  const row = report.rows.find(
    (candidate) =>
      candidate.phase === shot.phase &&
      candidate.category === shot.category &&
      candidate.game === shot.game &&
      candidate.viewport === shot.viewport,
  );
  if (row === undefined) {
    throw new Error(
      `capture-report.json 缺少 ${shot.phase} ${shot.category} ${shot.game} ${shot.viewport} 行`,
    );
  }
  return row;
}

function expectedAssertions(shot: ShotContract): string[] {
  const pngAssertion =
    shot.viewport === '320x640' &&
    shot.category !== 'records'
      ? 'png-full-page'
      : shot.category === 'game-best' &&
          shot.game === 'tetris' &&
          shot.viewport === '1440x1000'
        ? 'png-full-page'
        : 'png-matches-viewport';
  if (shot.category === 'game-best') {
    const assertions = [
      'no-console-or-page-errors',
      'game-route',
      'game-title',
      'game-h1',
      'game-root-mounted',
      'canvas-mounted',
      'ready-state',
      'viewport-matches',
      'dark-reduced-motion',
      'locale-timezone',
      'scroll-at-top',
      'no-horizontal-scroll',
      'difficulty-selector-present',
      'difficulty-selector-three-tiers',
      'difficulty-hard-selected',
      'difficulty-touch-targets-44',
      'difficulty-selector-in-frame',
      'seeded-storage-preserved',
    ];
    const expectedBest =
      EXPECTED_GAME_BEST_SCORES[shot.phase][shot.game as GameId];
    if (expectedBest === null) {
      assertions.push('best-hud-absent');
    } else {
      assertions.push(
        'best-hud-present',
        'best-hud-value',
        'best-hud-label',
        'best-hud-in-frame',
        'best-hud-in-stat-and-hud',
        'selector-and-best-in-frame',
        'selector-best-non-overlapping',
      );
    }
    assertions.push(pngAssertion);
    return assertions;
  }
  if (shot.category === 'records') {
    const assertions = [
      'no-console-or-page-errors',
      'records-page-route',
      'title',
      'single-h1',
      'records-page-mounted',
      'two-seeded-records',
      'seeded-record-order',
      'records-list-or-empty-state',
      'no-horizontal-scroll',
      'scroll-at-top',
      'viewport-matches',
      'dark-reduced-motion',
      'locale-timezone',
      'storage-not-rewritten',
      'action-controls-present',
      'cta-touch-targets-44',
    ];
    if (shot.phase === 'before') {
      assertions.push(
        'best-section-absent',
        'best-values-absent',
        'best-copy-absent',
      );
    } else {
      assertions.push(
        'best-section-present',
        'best-section-title',
        'best-values-12',
        'best-values-exact',
        'best-labels-readable',
        'best-values-visible',
        'best-values-inside-section',
        'best-values-non-overlapping',
        'best-section-not-overlapping-actions',
        'best-section-not-overlapping-list',
        'best-values-in-viewport',
        'best-section-in-viewport',
        'actions-in-viewport',
      );
    }
    assertions.push(pngAssertion);
    return assertions;
  }
  const assertions = [
    'no-console-or-page-errors',
    'game-route',
    'game-title',
    'game-h1',
    'game-root-mounted',
    'canvas-mounted',
    'gameover-state',
    'gameover-kicker',
    'gameover-title',
    'gameover-body',
    'overlay-score',
    'score-positive',
    'bricks-broken',
    'lives-exhausted',
    'debug-seed',
    'viewport-matches',
    'dark-reduced-motion',
    'locale-timezone',
    'scroll-at-top',
    'no-horizontal-scroll',
    'difficulty-selector-present',
    'difficulty-selector-three-tiers',
    'difficulty-hard-selected',
    'difficulty-touch-targets-44',
    'difficulty-selector-in-frame',
  ];
  if (shot.phase === 'before') {
    assertions.push(
      'best-hud-absent',
      'best-copy-absent',
      'storage-not-rewritten',
    );
  } else {
    assertions.push(
      'best-hud-present',
      'best-hud-value',
      'best-hud-label',
      'best-hud-in-frame',
      'best-hud-in-stat-and-hud',
      'selector-and-best-in-frame',
      'selector-best-non-overlapping',
      'storage-best-updated',
      'storage-preserves-difficulty',
    );
  }
  assertions.push(pngAssertion);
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

describe('evidence/plan-1317 committed file set', () => {
  it('contains exactly the 24 PNGs, README, capture script, report, provenance and product-tree manifests', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
    ).toEqual([]);
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `${file} 存在`).toBe(true);
    }
    expect(SHOTS).toHaveLength(24);
    expect(SHOTS.filter((shot) => shot.category === 'game-best')).toHaveLength(16);
    expect(SHOTS.filter((shot) => shot.category === 'records')).toHaveLength(4);
    expect(
      SHOTS.filter((shot) => shot.category === 'breakout-new-record'),
    ).toHaveLength(4);
  });
});

describe('evidence/plan-1317 PNG bytes and report rows', () => {
  it('matches every PNG signature, IHDR dimension, byte count, sha256 and report row', () => {
    const report = readReport();
    expect(report.rows.map((row) => row.file)).toEqual(
      SHOTS.map((shot) => shot.file),
    );
    expect(
      new Set(
        report.rows.map(
          (row) =>
            `${row.phase}:${row.category}:${row.game}:${row.viewport}`,
        ),
      ).size,
    ).toBe(24);
    expect(new Set(report.rows.map((row) => row.sha256)).size).toBe(24);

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

      const row = rowFor(report, shot);
      expect(row.file).toBe(shot.file);
      expect(row.phase).toBe(shot.phase);
      expect(row.category).toBe(shot.category);
      expect(row.game).toBe(shot.game);
      expect(row.viewport).toBe(shot.viewport);
      expect(row.fullPage).toBe(
        shot.viewport === '320x640' && shot.category !== 'records'
          ? true
          : shot.category === 'game-best' &&
              shot.game === 'tetris' &&
              shot.viewport === '1440x1000',
      );
      expect(row.deviceScaleFactor).toBe(1);
      expect(row.engine).toBe('chromium');
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      const state = stateAs<
        GameProbeState & RecordsProbeState & NewRecordProbeState
      >(row);
      expect(state.viewport).toEqual(VIEWPORT_DIMENSIONS[shot.viewport]);
    }
  });

  it('keeps every Before and After pair byte-distinct', () => {
    const byKey = new Map(
      SHOTS.map((shot) => [
        `${shot.category}:${shot.phase}:${shot.game}:${shot.viewport}`,
        shot.sha256,
      ]),
    );
    for (const shot of SHOTS.filter((candidate) => candidate.phase === 'before')) {
      const after = byKey.get(
        `${shot.category}:after:${shot.game}:${shot.viewport}`,
      );
      expect(after, `${shot.category} ${shot.game} ${shot.viewport} after sha256`).toBeDefined();
      expect(
        after,
        `${shot.category} ${shot.game} ${shot.viewport} Before/After 必须字节不同`,
      ).not.toBe(shot.sha256);
    }
  });
});

describe('evidence/plan-1317 report API assertions and geometry', () => {
  it('records fixed seeded storage, READY state, hard tier and read-only best scores', () => {
    const report = readReport();
    expect(report.scenario.games.seededDifficulty).toEqual(SEEDED_DIFFICULTY);
    expect(report.scenario.games.seededBestScores).toEqual(SEEDED_BEST_SCORES);
    expect(report.scenario.games.expectedBestScores).toEqual(
      EXPECTED_GAME_BEST_SCORES,
    );

    for (const shot of SHOTS.filter(
      (candidate) => candidate.category === 'game-best',
    )) {
      const row = rowFor(report, shot);
      const state = stateAs<GameProbeState>(row);
      const game = shot.game as GameId;
      const meta = GAME_META[game];
      const dimensions = VIEWPORT_DIMENSIONS[shot.viewport];
      const image = { width: shot.width, height: shot.height };

      expect(state.hash).toBe(meta.hash);
      expect(state.title).toBe(meta.title);
      expect(state.h1).toBe(meta.h1);
      expect(state.rootCount).toBe(1);
      expect(state.canvasCount).toBe(1);
      expect(state.status).toBe('ready');
      expect(state.statusText).toBe(meta.statusText);
      expect(state.overlayTitle).toBe(meta.overlayTitle);
      expect(state.scrollY).toBe(0);
      expect(state.documentWidth, `${row.file} 无横向滚动`).toBe(
        state.clientWidth,
      );
      expect(state.clientWidth).toBe(dimensions.width);
      expect(state.documentHeight).toBe(
        EXPECTED_DOCUMENT_HEIGHTS[shot.phase][game][shot.viewport],
      );
      expect(state.prefersDark).toBe(true);
      expect(state.prefersReducedMotion).toBe(true);
      expect(state.locale).toBe('zh-CN');
      expect(state.timezone).toBe('UTC');

      expect(sortedEntries(state.seededValues)).toEqual(
        sortedEntries(GAME_SEEDED_STORAGE),
      );
      expect(state.seededStorage).toEqual(GAME_SEEDED_STORAGE);
      expect(state.otherStorageKeys).toEqual([
        `playground:v1:${game}.lastPlayed`,
      ]);
      expect(state.storage[`playground:v1:${game}.lastPlayed`]).toBeDefined();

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
        expect(
          button.height,
          `${row.file} ${button.difficulty} ≥44px`,
        ).toBeGreaterThanOrEqual(44);
        const box = requireBox(
          button.box,
          `${row.file} 难度按钮 ${button.difficulty}`,
        );
        expect(insideImage(box, image)).toBe(true);
      }

      const expectedBest = EXPECTED_GAME_BEST_SCORES[shot.phase][game];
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
        expect(state.bothSelectorAndBestVisible).toBe(false);
      } else {
        expect(state.best.found).toBe(true);
        expect(state.best.visible).toBe(true);
        expect(state.best.value).toBe(expectedBest);
        expect(state.best.label).toBe('最高分');
        expect(state.best.labelMatches).toBe(true);
        expect(state.best.inHud).toBe(true);
        expect(state.best.inFrame).toBe(true);
        expect(state.bothSelectorAndBestVisible).toBe(true);
        const bestBox = requireBox(state.best.box, `${row.file} 最高分`);
        expect(insideImage(bestBox, image)).toBe(true);
        expect(rectsOverlap(selectorBox, bestBox)).toBe(false);
        expect(bestBox.y).toBeLessThan(selectorBox.y);
      }
      if (shot.phase === 'before' && game === 'snake') {
        expect(state.best.value).toBe(
          GAME_SEEDED_STORAGE['playground:v1:snake.highscore'],
        );
      }
      if (shot.phase === 'before' && game === '2048') {
        expect(state.best.value).toBe(
          GAME_SEEDED_STORAGE['playground:v1:2048.best'],
        );
      }
      if (shot.phase === 'after') {
        expect(state.best.value).toBe(
          GAME_SEEDED_STORAGE[`playground:v1:${game}.best.${DIFFICULTY}`],
        );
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

  it('pins game viewport and full-page geometry in one frame contract', () => {
    const report = readReport();
    for (const shot of SHOTS.filter(
      (candidate) => candidate.category === 'game-best',
    )) {
      const row = rowFor(report, shot);
      const state = stateAs<GameProbeState>(row);
      const image = { width: shot.width, height: shot.height };
      if (shot.viewport === '320x640') {
        expect(shot.width).toBe(320);
        expect(shot.height).toBe(state.documentHeight);
        expect(shot.height).toBeGreaterThan(640);
        expect(row.fullPage).toBe(true);
        expect(state.viewport).toEqual({ width: 320, height: 640 });
      } else {
        expect(shot.width).toBe(1440);
        expect(state.viewport).toEqual({ width: 1440, height: 1000 });
        if (shot.game === 'tetris') {
          expect(shot.height).toBe(state.documentHeight);
          expect(row.fullPage).toBe(true);
        } else {
          expect(shot.height).toBe(1000);
          expect(row.fullPage).toBe(false);
        }
      }
      const selectorBox = requireBox(state.difficulty.box, `${row.file} 选择器`);
      expect(insideImage(selectorBox, image)).toBe(true);
      if (state.best.found) {
        const bestBox = requireBox(state.best.box, `${row.file} 最高分`);
        expect(insideImage(bestBox, image)).toBe(true);
        expect(rectsOverlap(selectorBox, bestBox)).toBe(false);
        expect(bestBox.y).toBeLessThan(selectorBox.y);
      }
    }
  });

  it('captures the records local best-scores section in both phases', () => {
    const report = readReport();
    expect(report.scenario.records.page).toBe('#/records');
    expect(report.scenario.records.seededHistoryKey).toBe(HISTORY_KEY);
    expect(report.scenario.records.seededRecords).toEqual(
      SEEDED_HISTORY_ENTRIES,
    );
    expect(report.scenario.records.seededBestScores).toEqual(
      SEEDED_BEST_SCORES,
    );
    expect(report.scenario.records.expectedBestScores).toEqual(
      EXPECTED_RECORDS_BEST_SCORES,
    );

    for (const shot of SHOTS.filter(
      (candidate) => candidate.category === 'records',
    )) {
      const row = rowFor(report, shot);
      const state = stateAs<RecordsProbeState>(row);
      const image = { width: shot.width, height: shot.height };

      expect(state.hash).toBe('#/records');
      expect(state.title).toBe('战绩册 · Playground Arcade');
      expect(state.h1Count).toBe(1);
      expect(state.h1).toBe('战绩册');
      expect(state.recordsPageCount).toBe(1);
      expect(state.recordsEntryCount).toBe(2);
      expect(state.recordsEntries[0]?.gameId).toBe('snake');
      expect(state.recordsEntries[1]?.gameId).toBe('tetris');
      expect(
        state.recordsEntries.every((entry) =>
          String(entry.href).startsWith('#/report/'),
        ),
      ).toBe(true);
      expect(state.recordsList).not.toBeNull();
      expect(state.recordsEmptyCount).toBe(0);
      expect(state.actionsContainer).not.toBeNull();
      expect(state.actions.map((action) => action.testId)).toEqual([
        'save-export',
        'save-import',
        'records-clear',
        'enter-achievements',
        'records-home',
      ]);
      for (const action of state.actions) {
        expect(action.found, `${row.file} ${action.testId}`).toBe(true);
        expect(action.text.length).toBeGreaterThan(0);
        const box = requireBox(action.box, `${row.file} ${action.testId}`);
        expect(box.height, `${row.file} ${action.testId} ≥44px`).toBeGreaterThanOrEqual(
          44,
        );
      }
      expect(state.scrollY).toBe(0);
      expect(state.scrollWidth).toBe(state.clientWidth);
      expect(state.clientWidth).toBe(VIEWPORT_DIMENSIONS[shot.viewport].width);
      expect(state.viewport).toEqual(VIEWPORT_DIMENSIONS[shot.viewport]);
      expect(state.prefersDark).toBe(true);
      expect(state.prefersReducedMotion).toBe(true);
      expect(state.locale).toBe('zh-CN');
      expect(state.timezone).toBe('UTC');
      expect(state.historyValue).toBe(state.seededHistoryText);
      expect(state.seededHistoryText).toBe(JSON.stringify(SEEDED_HISTORY));
      expect(state.bestStorage).toEqual(SEEDED_BEST_SCORES);
      expect(sortedEntries(state.allStorage)).toEqual(
        sortedEntries(RECORDS_SEEDED_STORAGE),
      );

      if (shot.phase === 'before') {
        expect(state.bestSectionCount).toBe(0);
        expect(state.bestSection).toBeNull();
        expect(state.bestTitle).toBe('');
        expect(state.bestNote).toBe('');
        expect(state.bestValues).toHaveLength(12);
        expect(state.bestValues.every((value) => !value.found)).toBe(true);
        expect(state.bestValues.every((value) => !value.visible)).toBe(true);
        expect(state.bestValues.every((value) => value.box === null)).toBe(true);
        expect(state.bodyText).not.toContain('本机最高分');
      } else {
        expect(state.bestSectionCount).toBe(1);
        const sectionBox = requireBox(
          state.bestSection,
          `${row.file} 本机最高分`,
        );
        expect(state.bestTitle).toBe('本机最高分');
        expect(state.bestValues).toHaveLength(12);
        for (const game of GAME_IDS) {
          const values = state.bestValues.filter(
            (value) => value.gameId === game,
          );
          expect(values.map((value) => value.difficulty)).toEqual([
            'easy',
            'normal',
            'hard',
          ]);
          for (const value of values) {
            expect(
              value.testId,
              `${row.file} ${value.testId}`,
            ).toBe(`records-best-${value.gameId}-${value.difficulty}`);
            expect(value.found).toBe(true);
            expect(value.value).toBe(
              EXPECTED_RECORDS_BEST_SCORES[game][value.difficulty],
            );
            expect(value.expected).toBe(value.value);
            expect(value.gameTitle).toBe(GAME_READABLE[game]);
            expect(value.tierLabel).toBe(
              DIFFICULTY_LABELS[value.difficulty],
            );
            expect(value.visible).toBe(true);
            const box = requireBox(value.box, `${row.file} ${value.testId}`);
            expect(insideImage(box, image)).toBe(true);
            expect(box.x).toBeGreaterThanOrEqual(sectionBox.x - 0.5);
            expect(box.right).toBeLessThanOrEqual(sectionBox.right + 0.5);
            expect(box.y).toBeGreaterThanOrEqual(sectionBox.y - 0.5);
            expect(box.bottom).toBeLessThanOrEqual(sectionBox.bottom + 0.5);
          }
        }
        for (const [index, left] of state.bestValues.entries()) {
          const leftBox = requireBox(left.box, `${row.file} ${left.testId}`);
          for (const right of state.bestValues.slice(index + 1)) {
            const rightBox = requireBox(
              right.box,
              `${row.file} ${right.testId}`,
            );
            expect(
              rectsOverlap(leftBox, rightBox),
              `${row.file} ${left.testId} 与 ${right.testId} 不重叠`,
            ).toBe(false);
          }
        }
        expect(insideImage(sectionBox, image)).toBe(true);
        for (const action of state.actions) {
          const box = requireBox(action.box, `${row.file} ${action.testId}`);
          expect(insideImage(box, image)).toBe(true);
          expect(rectsOverlap(sectionBox, box)).toBe(false);
        }
        expect(
          rectsOverlap(
            sectionBox,
            requireBox(state.actionsContainer, `${row.file} 动作区`),
          ),
        ).toBe(false);
        expect(
          rectsOverlap(
            sectionBox,
            requireBox(state.recordsList, `${row.file} 战绩列表`),
          ),
        ).toBe(false);
        if (shot.viewport === '320x640') {
          expect(sectionBox.x).toBeCloseTo(12, 2);
          expect(sectionBox.y).toBeCloseTo(494.23, 2);
          expect(sectionBox.width).toBeCloseTo(296, 2);
          expect(sectionBox.height).toBeCloseTo(133.09, 2);
        } else {
          expect(sectionBox.x).toBeCloseTo(340, 2);
          expect(sectionBox.y).toBeCloseTo(317.47, 2);
          expect(sectionBox.width).toBeCloseTo(760, 2);
          expect(sectionBox.height).toBeCloseTo(541.7, 2);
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

  it('captures the Breakout new-record settlement with a real one-life run', () => {
    const report = readReport();
    expect(report.scenario.breakoutNewRecord.hash).toBe(BREAKOUT_RECORD_HASH);
    expect(report.scenario.breakoutNewRecord.initialLives).toBe(1);
    expect(report.scenario.breakoutNewRecord.initialBricks).toBe(2);
    expect(report.scenario.breakoutNewRecord.expectedScore).toBe(10);
    expect(report.scenario.breakoutNewRecord.difficulty).toBe(DIFFICULTY);
    expect(report.scenario.breakoutNewRecord.seededBestScores).toEqual(
      BREAKOUT_RECORD_STORAGE,
    );
    expect(report.scenario.breakoutNewRecord.expected).toEqual(
      BREAKOUT_RECORD_EXPECTED,
    );

    for (const shot of SHOTS.filter(
      (candidate) => candidate.category === 'breakout-new-record',
    )) {
      const row = rowFor(report, shot);
      const state = stateAs<NewRecordProbeState>(row);
      const image = { width: shot.width, height: shot.height };
      const expected = BREAKOUT_RECORD_EXPECTED[shot.phase];

      expect(state.hash).toBe(BREAKOUT_RECORD_HASH);
      expect(state.title).toBe('打砖块 · Playground Arcade');
      expect(state.h1).toBe('打砖块 Breakout');
      expect(state.rootCount).toBe(1);
      expect(state.canvasCount).toBe(1);
      expect(state.status).toBe('gameover');
      expect(state.overlayKicker).toBe('GAME OVER');
      expect(state.overlayTitle).toBe(expected.overlayTitle);
      expect(state.overlayBody).toBe(expected.overlayBody);
      expect(state.overlayScore).toBe('本局 10 分 · 到达第 1 关');
      expect(state.score).toBe('10');
      expect(state.lives).toBe('0');
      expect(state.bricksLeft).toBe('1');
      expect(state.debug).toEqual({
        status: 'gameover',
        score: 10,
        lives: 0,
        level: 1,
        bricksLength: 1,
        seed: 99,
      });
      expect(state.scrollY).toBe(0);
      expect(state.documentWidth).toBe(state.clientWidth);
      expect(state.clientWidth).toBe(VIEWPORT_DIMENSIONS[shot.viewport].width);
      expect(state.documentHeight).toBe(
        shot.viewport === '320x640' ? 1826 : 1220,
      );
      expect(state.viewport).toEqual(VIEWPORT_DIMENSIONS[shot.viewport]);
      expect(state.prefersDark).toBe(true);
      expect(state.prefersReducedMotion).toBe(true);
      expect(state.locale).toBe('zh-CN');
      expect(state.timezone).toBe('UTC');

      expect(state.difficulty.found).toBe(true);
      expect(state.difficulty.visible).toBe(true);
      expect(state.difficulty.inFrame).toBe(true);
      expect(state.difficulty.pressedDifficulty).toBe(DIFFICULTY);
      expect(state.difficulty.pressedCount).toBe(1);
      expect(state.difficulty.buttons.map((button) => button.text)).toEqual([
        '简单',
        '普通',
        '困难',
      ]);
      for (const button of state.difficulty.buttons) {
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(
          insideImage(
            requireBox(button.box, `${row.file} 难度按钮`),
            image,
          ),
        ).toBe(true);
      }
      const selectorBox = requireBox(
        state.difficulty.box,
        `${row.file} 难度选择器`,
      );
      expect(insideImage(selectorBox, image)).toBe(true);

      expect(state.seededStorage).toEqual(BREAKOUT_RECORD_STORAGE);
      expect(sortedEntries(state.seededValues)).toEqual(
        sortedEntries(
          shot.phase === 'before'
            ? BREAKOUT_RECORD_STORAGE
            : BREAKOUT_RECORD_AFTER_STORAGE,
        ),
      );
      expect([...state.otherStorageKeys].sort()).toEqual(
        [
          'playground:v1:achievement.progress',
          'playground:v1:breakout.lastPlayed',
          'playground:v1:report.history',
        ].sort(),
      );

      if (shot.phase === 'before') {
        expect(state.best.found).toBe(false);
        expect(state.best.value).toBe('');
        expect(state.best.box).toBeNull();
        expect(state.bodyText).toContain('生命用完了');
        expect(state.bodyText).not.toContain('新纪录');
        expect(state.bodyText).not.toContain('最高分');
      } else {
        expect(state.best.found).toBe(true);
        expect(state.best.visible).toBe(true);
        expect(state.best.value).toBe('10');
        expect(state.best.label).toBe('最高分');
        expect(state.best.labelMatches).toBe(true);
        expect(state.best.inHud).toBe(true);
        expect(state.best.inFrame).toBe(true);
        const bestBox = requireBox(state.best.box, `${row.file} 最高分`);
        expect(insideImage(bestBox, image)).toBe(true);
        expect(rectsOverlap(selectorBox, bestBox)).toBe(false);
        expect(bestBox.y).toBeLessThan(selectorBox.y);
        expect(bestBox.x).toBeCloseTo(
          shot.viewport === '320x640' ? 249.5 : 1352,
          1,
        );
        expect(state.bodyText).toContain('新纪录！');
        expect(state.bodyText).toContain('这局刷新了你的最高分。');
        expect(state.bodyText).toContain('最高分');
      }

      const expectedAssertionsList = expectedAssertions(shot);
      for (const assertionName of expectedAssertionsList) {
        expect(
          row.assertions,
          `${row.file} 缺少断言 ${assertionName}`,
        ).toContain(assertionName);
      }
      expect(new Set(row.assertions).size).toBe(row.assertions.length);
      expect(row.assertions).toEqual(expectedAssertionsList);
    }
  });
});

describe('evidence/plan-1317 provenance and environment', () => {
  it('pins both product commits, manifests, digests and file counts', () => {
    expect(BEFORE_PRODUCT_COMMIT).toBe(
      'c304abcd9914dae5b18b99178b43da2b229076b7',
    );
    expect(AFTER_PRODUCT_COMMIT).toBe(
      '1415818d091656f88d57fb6f01f36e585aae7b3e',
    );
    expect(BEFORE_PRODUCT_SHORT).toBe('c304abcd');
    expect(AFTER_PRODUCT_SHORT).toBe('1415818d');
    expect(BEFORE_FILE_COUNT).toBe(156);
    expect(AFTER_FILE_COUNT).toBe(157);
    expect(BEFORE_PRODUCT_TREE_SHA256).toBe(
      '4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df',
    );
    expect(AFTER_PRODUCT_TREE_SHA256).toBe(
      '301503aa2b1a83ceb0ce25f4a2eef5c519c02a85fbd7a702a3871120f97e1ca8',
    );
    expect(AFTER_PRODUCT_TREE_SHA256).not.toBe(BEFORE_PRODUCT_TREE_SHA256);

    const beforeManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'before-product-tree.json'),
      {
        expectedCommit: BEFORE_PRODUCT_COMMIT,
        expectedSha256: BEFORE_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1317/before-product-tree.json',
      },
    );
    const afterManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'after-product-tree.json'),
      {
        expectedCommit: AFTER_PRODUCT_COMMIT,
        expectedSha256: AFTER_PRODUCT_TREE_SHA256,
        label: 'evidence/plan-1317/after-product-tree.json',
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
    for (const path of [
      'src/games/snake/snake-view.ts',
      'src/games/tetris/tetris-view.ts',
      'src/games/2048/view.ts',
      'src/games/breakout/view.ts',
      'src/app/records-page.ts',
      'src/app/records-page.css',
    ]) {
      expect(
        beforeManifest.files[path],
        `Before/After 应修改 ${path}`,
      ).not.toBe(afterManifest.files[path]);
    }
    expect(afterManifest.files['src/share/best-scores.ts']).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it('records the exact provenance, scenario and fixed container environment in the report', () => {
    const report = readReport();
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1317);
    expect(report.subtask).toBe('t2');
    expect(report.title).toBe('Issue #1317 closure Before / After evidence');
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
      root: '.plan/plan-1317-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report.scenario.games).toEqual({
      routes: [
        { game: 'snake', hash: GAME_META.snake.hash },
        { game: 'tetris', hash: GAME_META.tetris.hash },
        { game: '2048', hash: GAME_META['2048'].hash },
        { game: 'breakout', hash: GAME_META.breakout.hash },
      ],
      state: 'READY',
      difficulty: DIFFICULTY,
      seededDifficulty: SEEDED_DIFFICULTY,
      seededBestScores: SEEDED_BEST_SCORES,
      expectedBestScores: EXPECTED_GAME_BEST_SCORES,
    });
    expect(report.scenario.records).toEqual({
      page: '#/records',
      seededHistoryKey: HISTORY_KEY,
      seededRecords: SEEDED_HISTORY_ENTRIES,
      seededBestScores: SEEDED_BEST_SCORES,
      expectedBestScores: EXPECTED_RECORDS_BEST_SCORES,
    });
    expect(report.scenario.breakoutNewRecord).toEqual({
      hash: BREAKOUT_RECORD_HASH,
      initialLives: 1,
      initialBricks: 2,
      expectedScore: 10,
      difficulty: DIFFICULTY,
      seededBestScores: BREAKOUT_RECORD_STORAGE,
      expected: BREAKOUT_RECORD_EXPECTED,
    });
    expect(report.scenario.theme).toBe('dark');
    expect(report.scenario.reducedMotion).toBe('reduce');
    expect(report.scenario.locale).toBe('zh-CN');
    expect(report.scenario.timezone).toBe('UTC');
    expect(report.scenario.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000, fullPage: false },
      { name: '320x640', width: 320, height: 640, fullPage: true },
    ]);
    expect(report.scenario.recordsViewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000, fullPage: false },
      { name: '320x640', width: 320, height: 640, fullPage: false },
    ]);
    expect(report.scenario.deviceScaleFactor).toBe(1);
    expect(report.scenario.screenshot).toBe(
      'viewports 1440x1000 and 320x640; game/record mobile full page, records viewport, desktop Tetris full page',
    );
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

describe('evidence/plan-1317 README and docs source index', () => {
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
      '320×1544',
      '320×1826',
      '1440×1445',
      '44px',
      '24 张 PNG + 7 个支持文件',
      'tests/unit/evidence-plan-1317.test.ts',
      '生命用完了',
      '新纪录！',
      '这局刷新了你的最高分。',
      '本机最高分',
      'playground:v1:snake.highscore',
      'playground:v1:2048.best',
      'playground:v1:breakout.best.hard',
      `git archive ${BEFORE_PRODUCT_COMMIT} | tar -x -C .plan/plan-1317-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-1317-after`,
    ]) {
      expect(readme, `README 缺少「${marker}」`).toContain(marker);
    }
    for (const shot of SHOTS) {
      expect(readme, `README 缺少 ${shot.file}`).toContain(shot.file);
      expect(readme, `README 缺少 ${shot.file} 的链接`).toContain(
        `](./${shot.file})`,
      );
      const row = readmeRow(readme, shot.file);
      expect(row, `README ${shot.file} 阶段`).toContain(
        shot.phase === 'before' ? 'Before' : 'After',
      );
      expect(row, `README ${shot.file} 游戏`).toContain(
        GAME_READABLE[shot.game],
      );
      expect(row, `README ${shot.file} 场景`).toContain(
        shot.category === 'game-best'
          ? '游戏'
          : shot.category === 'records'
            ? '战绩册'
            : '新纪录结算',
      );
      expect(row, `README ${shot.file} 视口`).toContain(shot.viewport);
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
  });

  it('indexes the evidence lane from docs/screenshots/README.md without adding PNG rows', () => {
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    const indexSection = section(docsReadme, SOURCE_INDEX_HEADING);
    expect(indexSection).toContain(
      '[`evidence/plan-1317/`](../../evidence/plan-1317/README.md)',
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
      '320×1544',
      '320×1864',
      '320×1826',
      '1440×1445',
      '44px',
      '不是 mockup',
      '生命用完了',
      '新纪录！',
      '这局刷新了你的最高分。',
      '本机最高分',
      'tests/unit/evidence-plan-1317.test.ts',
      '既有打砖块「生命用完了」证据与 `evidence/plan-1315` 守卫不受影响',
    ]) {
      expect(indexSection, `docs 索引缺少「${marker}」`).toContain(marker);
    }
    expect(
      indexSection,
      'docs 索引应分别写明贪食蛇手机图为 320×1864',
    ).toContain('贪食蛇为 320×1864');
    expect(
      indexSection,
      'docs 索引应分别写明打砖块手机图为 320×1826',
    ).toContain('打砖块为 320×1826');
    expect(
      indexSection,
      'docs 索引不得再把贪食蛇手机图误写为 320×1826（旧表述）',
    ).not.toContain('贪食蛇 / 打砖块为 320×1826');
    expect(
      indexSection,
      'docs 索引不得把贪食蛇手机图高度写成 320×1826',
    ).not.toContain('贪食蛇为 320×1826');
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
        file.includes('plan-1317'),
      ),
      'docs/screenshots 不能新增 plan-1317 文件',
    ).toEqual([]);
    const manifests = readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) =>
      /^capture-sha256-manifest.*\.json$/.test(file),
    );
    expect(manifests.length, 'sha256 清单文件').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_SCREENSHOTS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能登记 plan-1317 证据`).not.toContain(
        'plan-1317',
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
      resolve(DOCS_SCREENSHOTS_DIR, '../../evidence/plan-1317/README.md'),
      'utf8',
    );
    expect(evidenceReadme).toContain(BEFORE_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(AFTER_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(CAPTURE_COMMAND);
  });

  it('keeps the existing Breakout game-over and plan-1315 evidence untouched', () => {
    const existingBreakoutHashes: Readonly<Record<string, string>> = {
      'evidence/plan-632-breakout/before-breakout-gameover-1440x1000.png':
        'faa0baf3d736522d180ec5c13ff6158563a3256c8c8342c1e5433e28fdde9279',
      'evidence/plan-632-breakout/before-breakout-gameover-320x640.png':
        '685875b261ccdd28c88aefa80cfc69359de9e1e5d83579322e502440d30f24f9',
      'evidence/plan-632-breakout/after-breakout-gameover-1440x1000.png':
        '06625495ec73f446ff7155714d61d2a99952260890e260f3afb688f4268e6f72',
      'evidence/plan-632-breakout/after-breakout-gameover-320x640.png':
        '540c0e5f8dee996cc5fe77a161952509c3b954e128060d399f7a650788f673a1',
      'evidence/plan-632-breakout/after-breakout-save-report-1080x1440.png':
        '7ed672f1fea92e996a4403e7e415a013865656ac4ad83f2589a72599a39ddc73',
      'docs/screenshots/after-breakout-gameover-desktop.png':
        '0427f66185079209a81c278d5dd8d5cce5ef22494c8c2088a5ab5e84e64b91e4',
      'docs/screenshots/after-breakout-gameover-mobile.png':
        '82fd02ba2eb9c5ec9d20b5b96df06c22bd2c9d808ac254d5a82e81198e9c0951',
      'docs/screenshots/after-breakout-gameover-webkit.png':
        '7ea0a97a63d22859fb6c5c27b7af26425516330bbb7768fe9ec9659b5ae9c761',
    };
    for (const [relativePath, expectedHash] of Object.entries(
      existingBreakoutHashes,
    )) {
      expect(
        sha256(join(ROOT, relativePath)),
        `${relativePath} 保持既有 sha256`,
      ).toBe(expectedHash);
    }
    expect(
      readdirSync(join(ROOT, 'evidence/plan-1315')).sort(),
    ).toEqual(
      [
        'README.md',
        'after-2048-best-1440x1000.png',
        'after-2048-best-320x640.png',
        'after-breakout-best-1440x1000.png',
        'after-breakout-best-320x640.png',
        'after-product-tree.json',
        'before-2048-best-1440x1000.png',
        'before-2048-best-320x640.png',
        'before-breakout-best-1440x1000.png',
        'before-breakout-best-320x640.png',
        'before-product-tree.json',
        'capture-report.json',
        'capture.mjs',
        'provenance.d.mts',
        'provenance.mjs',
      ].sort(),
    );
    const plan1315Readme = readFileSync(
      join(ROOT, 'evidence/plan-1315/README.md'),
      'utf8',
    );
    expect(plan1315Readme).toContain(
      '4d3d90a5edbef3262ea876a11396220efab4a056',
    );
    expect(
      existsSync(join(ROOT, 'tests/unit/evidence-plan-1315.test.ts')),
    ).toBe(true);
  });
});

describe('evidence/plan-1317 capture script guards', () => {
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
      previewPort: 4600,
    });
  });

  it('keeps provenance, phase-marker guards and atomic publishing ahead of the builds', () => {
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
    expect(prepareAfter).toBeLessThan(buildAfter);
    expect(buildBefore).toBeLessThan(buildAfter);
    for (const marker of [
      'assertProductTrees(',
      'assertPhaseMarkers(root, phase)',
      'computeProductTreeDigest(root)',
      "launchCaptureBrowser('chromium')",
      "createHash('sha256')",
      'renameSync(temp, target)',
      'seeded-storage-preserved',
      'best-hud-value',
      'best-hud-absent',
      'difficulty-hard-selected',
      'selector-best-non-overlapping',
      'storage-not-rewritten',
      'storage-best-updated',
      'gameover-title',
      '本机最高分',
      '新纪录！',
      '生命用完了',
      'records-best',
      'captureScreenshot(page',
      'fullPage',
      'settleCapturePaint(page)',
    ]) {
      expect(source, `capture.mjs 缺少「${marker}」`).toContain(marker);
    }
    expect(source).not.toContain('page.setContent');
    expect(source).not.toContain('data:image/png');
  });
});

describe('evidence/plan-1317 provenance and phase-marker behavior', () => {
  it('accepts matching trees and reports both lanes when both product trees drift', () => {
    const beforeManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'before-product-tree.json'),
    );
    const afterManifest = readProductTreeManifest(
      join(EVIDENCE_DIR, 'after-product-tree.json'),
    );
    expect(() =>
      assertProductTrees({
        beforeRoot: '/fixture-before',
        afterRoot: '/fixture-after',
        beforeActual: {
          sha256: BEFORE_PRODUCT_TREE_SHA256,
          files: beforeManifest.files,
        },
        afterActual: {
          sha256: AFTER_PRODUCT_TREE_SHA256,
          files: afterManifest.files,
        },
      }),
    ).not.toThrow();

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
    expect(message).toContain('the pinned #1317 Before product tree');
    expect(message).toContain('the pinned #1317 After product tree');
  });

  it('accepts matching phase fixtures and rejects missing or wrong-phase markers', () => {
    const before = makePhaseFixture(BEFORE_FIXTURE);
    expect(() => assertPhaseMarkers(before, 'before')).not.toThrow();
    expect(() => assertPhaseMarkers(before, 'after')).toThrow(
      /is missing src\/share\/best-scores\.ts/,
    );

    const beforeWithBest = makePhaseFixture({
      ...BEFORE_FIXTURE,
      bestScores: 'export {};\n',
    });
    expect(() => assertPhaseMarkers(beforeWithBest, 'before')).toThrow(
      /best-scores\.ts should not exist/,
    );

    const beforeBadSnake = makePhaseFixture({
      ...BEFORE_FIXTURE,
      snake: "const html = '<div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(beforeBadSnake, 'before')).toThrow(
      /snake view is not the legacy single best-score version/,
    );

    const beforeBadTetris = makePhaseFixture({
      ...BEFORE_FIXTURE,
      tetris:
        "const html = '<dd data-testid=\"best\"></dd><div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(beforeBadTetris, 'before')).toThrow(
      /tetris view already renders the best-score HUD/,
    );

    const beforeBad2048 = makePhaseFixture({
      ...BEFORE_FIXTURE,
      game2048:
        "const html = '<div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(beforeBad2048, 'before')).toThrow(
      /2048 view is not the legacy single best-score version/,
    );

    const beforeBadBreakout = makePhaseFixture({
      ...BEFORE_FIXTURE,
      breakout:
        "const html = '<div data-testid=\"difficulty-selector\"></div>';\n" +
        "const title = '新纪录';\n",
    });
    expect(() => assertPhaseMarkers(beforeBadBreakout, 'before')).toThrow(
      /breakout view already renders the best-score HUD or new-record settlement/,
    );

    const beforeBadRecords = makePhaseFixture({
      ...BEFORE_FIXTURE,
      recordsPage:
        "const html = '<section data-testid=\"records-best\"></section>';\n",
    });
    expect(() => assertPhaseMarkers(beforeBadRecords, 'before')).toThrow(
      /records page already renders the local best-scores section/,
    );

    const after = makePhaseFixture(AFTER_FIXTURE);
    expect(() => assertPhaseMarkers(after, 'after')).not.toThrow();
    expect(() => assertPhaseMarkers(after, 'before')).toThrow(
      /best-scores\.ts should not exist/,
    );

    const afterMissingShared = makePhaseFixture({
      ...AFTER_FIXTURE,
      bestScores: 'export {};\n',
    });
    expect(() => assertPhaseMarkers(afterMissingShared, 'after')).toThrow(
      /missing the shared best-score contract/,
    );

    const afterBadSnake = makePhaseFixture({
      ...AFTER_FIXTURE,
      snake:
        'readBestScore(); recordBestScore();\n' +
        "const html = '<dt>最高分</dt><div data-testid=\"difficulty-selector\"></div>';\n" +
        "const title = '新纪录';\nconst body = '这局刷新了你的最高分';\n",
    });
    expect(() => assertPhaseMarkers(afterBadSnake, 'after')).toThrow(
      /snake view is missing best-score markers: data-testid="best"/,
    );

    const afterBadBreakout = makePhaseFixture({
      ...AFTER_FIXTURE,
      breakout:
        'readBestScore(); recordBestScore();\n' +
        "const html = '<dt>最高分</dt><dd data-testid=\"best\"></dd><div data-testid=\"difficulty-selector\"></div>';\n",
    });
    expect(() => assertPhaseMarkers(afterBadBreakout, 'after')).toThrow(
      /breakout view is missing best-score markers: 新纪录/,
    );

    const afterBadRecords = makePhaseFixture({
      ...AFTER_FIXTURE,
      recordsPage:
        "readBestScores();\nconst title = '本机最高分';\n",
    });
    expect(() => assertPhaseMarkers(afterBadRecords, 'after')).toThrow(
      /records page is missing the local best-scores section markers/,
    );

    expect(() => assertPhaseMarkers(after, 'unknown' as Phase)).toThrow(
      /unknown phase/,
    );
  });

  it('exits non-zero with drift details and preserve-archive guidance from the CLI', () => {
    const drifted = makeDriftedProductTree();
    const drift = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, drifted, '--lane', 'before'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(drift.error, 'drift CLI must exit promptly').toBeUndefined();
    expect(drift.status, 'drift status').toBe(1);
    const driftOutput = JSON.parse(drift.stdout) as Record<string, unknown>;
    expect(driftOutput.commit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(driftOutput.productTreeSha256).not.toBe(
      BEFORE_PRODUCT_TREE_SHA256,
    );
    expect(drift.stderr).toContain('the pinned #1317 Before product tree');
    expect(drift.stderr).toContain('drifted files:');
    expect(drift.stderr).toContain('added: public/placeholder.txt');
    expect(drift.stderr).toContain('removed: public/favicon.svg');
    expect(drift.stderr).toContain(
      `Check out \`git archive ${BEFORE_PRODUCT_SHORT}\` or update the pinned commit, manifest and digest together before re-capturing.`,
    );

    const manifestOnly = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, drifted, '--lane', 'after', '--manifest'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(manifestOnly.error).toBeUndefined();
    const manifestOnlyOutput = JSON.parse(manifestOnly.stdout) as Record<
      string,
      unknown
    >;
    expect(manifestOnlyOutput).not.toHaveProperty('root');
    expect(manifestOnlyOutput.commit).toBe(AFTER_PRODUCT_COMMIT);
    expect(manifestOnlyOutput.productTreeSha256).not.toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );

    const missingRoot = join(temporaryDirectory('plan-1317-missing-'), 'absent');
    const missing = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, missingRoot, '--lane', 'after'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(missing.error, 'missing provenance CLI must exit promptly').toBeUndefined();
    expect(missing.status, 'missing tree status').toBe(1);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toContain('is missing "index.html"');
    expect(missing.stderr).toContain(
      `git archive ${AFTER_PRODUCT_SHORT} | tar -x -C`,
    );
  });
});
