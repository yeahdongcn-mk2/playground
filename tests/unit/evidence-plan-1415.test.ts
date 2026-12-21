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
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_PROGRESS_VERSION,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  unlockedAchievementCount,
  type AchievementProgress,
} from '../../src/share/achievements';
import { nextAchievement } from '../../src/share/achievement-feedback';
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
  SETTLEMENT_GAME_VIEWS,
  assertPhaseMarkers,
  assertProductTrees,
  digestProductTreeFiles,
} from '../../evidence/plan-1415/provenance.mjs';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

type Phase = 'before' | 'after';
type GameId =
  | 'snake'
  | 'tetris'
  | '2048'
  | 'breakout'
  | 'minesweeper'
  | 'zhen-sha';
type ProgressStateId = 'partial' | 'complete';
type ViewportName = '1440x1000' | '320x640';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface AssertionRecord {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface UnlockedBadge {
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

interface SettlementProbe {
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
  readonly unlocked: readonly UnlockedBadge[];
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
  readonly overlaps: readonly string[];
  readonly storage: Readonly<Record<string, string>>;
  readonly allActionsInFrame: boolean;
}

interface SettlementRow {
  readonly kind: 'settlement';
  readonly file: string;
  readonly phase: Phase;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly fullPage: boolean;
  readonly deviceScaleFactor: number;
  readonly engine: string;
  readonly route: string;
  readonly hash: string;
  readonly documentTitle: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly AssertionRecord[];
  readonly probe: SettlementProbe;
}

interface BadgeState {
  readonly id: string;
  readonly state: string | null;
  readonly progress: string | null;
  readonly target: string | null;
}

interface NextBadgeState {
  readonly found: boolean;
  readonly visible: boolean;
  readonly box: Box | null;
  readonly inFrame: boolean;
  readonly state: string | null;
  readonly ariaLabel: string;
  readonly kicker: string;
  readonly title: string;
  readonly condition: string;
  readonly remaining: string;
  readonly completeText: string;
  readonly text: string;
  readonly afterSummary: boolean;
  readonly beforeGroups: boolean;
}

interface WallProbe {
  readonly hash: string;
  readonly title: string;
  readonly h1: string;
  readonly pageRootCount: number;
  readonly summaryText: string;
  readonly badgeCount: number;
  readonly badges: readonly BadgeState[];
  readonly nextBadge: NextBadgeState;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly documentWidth: number;
  readonly clientWidth: number;
  readonly documentHeight: number;
  readonly scrollY: number;
  readonly prefersDark: boolean;
  readonly prefersReducedMotion: boolean;
  readonly locale: string;
  readonly timezone: string;
  readonly allStorage: Readonly<Record<string, string>>;
  readonly untrackedStorageKeys: readonly string[];
  readonly seededProgressText: string;
  readonly storedProgressText: string | null;
  readonly storageWrites: {
    readonly set: readonly string[];
    readonly remove: readonly string[];
    readonly clear: number;
  };
  readonly networkCalls: {
    readonly fetch: number;
    readonly xhr: number;
    readonly websocket: number;
  };
}

interface WallRow {
  readonly kind: 'achievements';
  readonly file: string;
  readonly phase: Phase;
  readonly progressState: ProgressStateId;
  readonly viewport: ViewportName;
  readonly fullPage: boolean;
  readonly deviceScaleFactor: number;
  readonly engine: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly string[];
  readonly state: WallProbe;
}

type CaptureRow = SettlementRow | WallRow;

interface ExpectedNext {
  readonly kicker: string;
  readonly title: string;
  readonly condition: string;
  readonly remaining: string;
  readonly completeText: string;
  readonly ariaLabel: string;
}

interface ScenarioState {
  readonly id: ProgressStateId;
  readonly progress: AchievementProgress;
  readonly expectedSummary: string;
  readonly expectedUnlockedIds: readonly string[] | null;
  readonly expectedNextState: 'in-progress' | 'complete';
  readonly expectedNext: ExpectedNext;
}

interface ScenarioGame {
  readonly id: GameId;
  readonly title: string;
  readonly route: string;
  readonly hash: string;
  readonly documentTitle: string;
  readonly state: string;
  readonly overlayTitle: string;
  readonly seededProgress: AchievementProgress;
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
  readonly debug: Readonly<Record<string, unknown>> | null;
  readonly expectedDocumentTitle: string;
  readonly expectedStatus: string;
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
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly scenario: {
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly deviceScaleFactor: number;
    readonly engine: string;
    readonly screenshot: string;
    readonly viewports: readonly {
      readonly name: string;
      readonly width: number;
      readonly height: number;
      readonly fullPage: boolean;
    }[];
    readonly progressStorageKey: string;
    readonly settlement: {
      readonly state: string;
      readonly expectedProgressCount: number;
      readonly games: readonly ScenarioGame[];
    };
    readonly achievements: {
      readonly route: string;
      readonly hash: string;
      readonly documentTitle: string;
      readonly pageTitle: string;
      readonly nextBadge: {
        readonly testId: string;
        readonly kicker: string;
        readonly completeText: string;
        readonly position: string;
      };
      readonly states: readonly ScenarioState[];
    };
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

interface ExpectedShot {
  readonly kind: 'settlement' | 'achievements';
  readonly file: string;
  readonly phase: Phase;
  readonly game?: GameId;
  readonly progressState?: ProgressStateId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1415';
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
  '## 六款游戏结算成就与成就墙「下一枚徽章」收口 Before/After 来源（Issue #1415 / 子任务 t1）';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const FIXED_IMAGE_TAG = 'v1.64.1-noble';
const FIXED_BROWSER_VERSION = '156.0.8078.80';
const PLATFORM = 'linux/amd64';
const PROGRESS_STORAGE_KEY = 'playground:v1:achievement.progress';
const NEXT_BADGE_KICKER = '下一枚徽章';
const NEXT_BADGE_COMPLETE_TEXT = '18 枚徽章已全部解锁';
const GAME_ORDER: readonly GameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];
const WALL_STATE_ORDER: readonly ProgressStateId[] = ['partial', 'complete'];
const VIEWPORT_ORDER: readonly ViewportName[] = ['1440x1000', '320x640'];
const VIEWPORT_SIZES: Readonly<
  Record<ViewportName, { readonly width: number; readonly height: number }>
> = {
  '1440x1000': { width: 1440, height: 1000 },
  '320x640': { width: 320, height: 640 },
};

const GAME_META = {
  "2048": {
    "route": "#/games/2048",
    "hash": "#/games/2048?debug=1&seed=135&board=2%2C2%2C16%2C8%2F8%2C4%2C2%2C16%2F4%2C8%2C16%2C2%2F16%2C2%2C4%2C8",
    "title": "2048",
    "documentTitle": "2048 · Playground Arcade",
    "overlayTitle": "新纪录！",
    "expectedUnlocks": [
      "2048.ten",
      "plays-10"
    ],
    "expectedUnlockTexts": [
      "新解锁：2048·十局",
      "新解锁：十局成就"
    ],
    "expectedNextText": "下一枚：贪食蛇·首局，还差 1 局",
    "expectedProgressCount": 10,
    "actionGroupSelector": "[data-testid=\"overlay-actions\"]",
    "actionGroupLabel": "overlay-actions",
    "expectedActionsBefore": [
      "BUTTON",
      "report-save-action",
      "challenge-action"
    ],
    "expectedActionsAfter": [
      "BUTTON",
      "report-save-action",
      "achievement-feedback",
      "challenge-action"
    ],
    "expectedActionButtonIds": [
      "primary",
      "report-save-button",
      "challenge-button"
    ],
    "expectedCompact": false,
    "expectedStatus": "gameover",
    "debug": null
  },
  "snake": {
    "route": "#/games/snake",
    "hash": "#/games/snake?debug=1&food=0,0",
    "title": "贪食蛇",
    "documentTitle": "贪食蛇 · Playground Arcade",
    "overlayTitle": "撞上了",
    "expectedUnlocks": [
      "snake.ten",
      "plays-10"
    ],
    "expectedUnlockTexts": [
      "新解锁：贪食蛇·十局",
      "新解锁：十局成就"
    ],
    "expectedNextText": "下一枚：俄罗斯方块·首局，还差 1 局",
    "expectedProgressCount": 10,
    "actionGroupSelector": "[data-testid=\"overlay-actions\"]",
    "actionGroupLabel": "overlay-actions",
    "expectedActionsBefore": [
      "BUTTON",
      "report-save-action",
      "challenge-action"
    ],
    "expectedActionsAfter": [
      "BUTTON",
      "report-save-action",
      "challenge-action",
      "achievement-feedback"
    ],
    "expectedActionButtonIds": [
      "primary",
      "report-save-button",
      "challenge-button"
    ],
    "expectedCompact": false,
    "expectedStatus": "gameover",
    "debug": null
  },
  "tetris": {
    "route": "#/games/tetris",
    "hash": "#/games/tetris?debug=1&seed=135&piece=O&board=..........%2F..........%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII%2F.IIIIIIIII",
    "title": "俄罗斯方块",
    "documentTitle": "俄罗斯方块 · Playground Arcade",
    "overlayTitle": "堆到顶了",
    "expectedUnlocks": [
      "tetris.ten",
      "plays-10"
    ],
    "expectedUnlockTexts": [
      "新解锁：俄罗斯方块·十局",
      "新解锁：十局成就"
    ],
    "expectedNextText": "下一枚：贪食蛇·首局，还差 1 局",
    "expectedProgressCount": 10,
    "actionGroupSelector": "[data-testid=\"overlay-actions\"]",
    "actionGroupLabel": "overlay-actions",
    "expectedActionsBefore": [
      "BUTTON",
      "report-save-action",
      "challenge-action"
    ],
    "expectedActionsAfter": [
      "BUTTON",
      "report-save-action",
      "challenge-action",
      "achievement-feedback"
    ],
    "expectedActionButtonIds": [
      "primary",
      "report-save-button",
      "challenge-button"
    ],
    "expectedCompact": false,
    "expectedStatus": "gameover",
    "debug": null
  },
  "breakout": {
    "route": "#/games/breakout",
    "hash": "#/games/breakout?debug=1&seed=7&lives=1&ball=240%2C700%2C0%2C320",
    "title": "打砖块",
    "documentTitle": "打砖块 · Playground Arcade",
    "overlayTitle": "生命用完了",
    "expectedUnlocks": [
      "breakout.ten",
      "plays-10"
    ],
    "expectedUnlockTexts": [
      "新解锁：打砖块·十局",
      "新解锁：十局成就"
    ],
    "expectedNextText": "下一枚：贪食蛇·首局，还差 1 局",
    "expectedProgressCount": 10,
    "actionGroupSelector": "[data-testid=\"overlay-actions\"]",
    "actionGroupLabel": "overlay-actions",
    "expectedActionsBefore": [
      "BUTTON",
      "report-save-action",
      "challenge-action"
    ],
    "expectedActionsAfter": [
      "BUTTON",
      "report-save-action",
      "challenge-action",
      "achievement-feedback"
    ],
    "expectedActionButtonIds": [
      "primary",
      "report-save-button",
      "challenge-button"
    ],
    "expectedCompact": false,
    "expectedStatus": "gameover",
    "debug": null
  },
  "minesweeper": {
    "route": "#/games/minesweeper",
    "hash": "#/games/minesweeper?debug=1&mines=0%2C0%3B0%2C1%3B0%2C2%3B1%2C0%3B1%2C1%3B1%2C2%3B2%2C0%3B2%2C1%3B2%2C2%3B0%2C3",
    "title": "扫雷",
    "documentTitle": "扫雷 · Playground Arcade",
    "overlayTitle": "扫雷成功",
    "expectedUnlocks": [
      "minesweeper.ten",
      "plays-10"
    ],
    "expectedUnlockTexts": [
      "新解锁：扫雷·十局",
      "新解锁：十局成就"
    ],
    "expectedNextText": "下一枚：贪食蛇·首局，还差 1 局",
    "expectedProgressCount": 10,
    "actionGroupSelector": "[data-testid=\"overlay-actions\"]",
    "actionGroupLabel": "overlay-actions",
    "expectedActionsBefore": [
      "overlay-primary",
      "report-save-action",
      "challenge-action"
    ],
    "expectedActionsAfter": [
      "overlay-primary",
      "report-save-action",
      "challenge-action",
      "achievement-feedback"
    ],
    "expectedActionButtonIds": [
      "overlay-primary",
      "report-save-button",
      "challenge-button"
    ],
    "expectedCompact": false,
    "expectedStatus": "won",
    "debug": {
      "debug": "1",
      "mines": "0,0;0,1;0,2;1,0;1,1;1,2;2,0;2,1;2,2;0,3",
      "click": "cell-8-8"
    }
  },
  "zhen-sha": {
    "route": "#/games/zhen-sha",
    "hash": "#/games/zhen-sha?debug=1&seed=7&inputs=block%40180%2Cblock%40360%2Cblock%40540%2Ccharge%40541%2Cstrike%40542",
    "title": "镇煞",
    "documentTitle": "镇煞 · Playground Arcade",
    "overlayTitle": "一棍定魂",
    "expectedUnlocks": [
      "zhen-sha.ten",
      "plays-10"
    ],
    "expectedUnlockTexts": [
      "新解锁：镇煞·十局",
      "新解锁：十局成就"
    ],
    "expectedNextText": "下一枚：贪食蛇·首局，还差 1 局",
    "expectedProgressCount": 10,
    "actionGroupSelector": ".zhen-sha-overlay-actions",
    "actionGroupLabel": "zhen-sha-overlay-actions",
    "expectedActionsBefore": [
      "overlay-restart",
      "overlay-save-seal",
      "overlay-lobby",
      "challenge-action",
      "ghost-action"
    ],
    "expectedActionsAfter": [
      "overlay-restart",
      "overlay-save-seal",
      "overlay-lobby",
      "challenge-action",
      "ghost-action",
      "achievement-feedback"
    ],
    "expectedActionButtonIds": [
      "overlay-restart",
      "overlay-save-seal",
      "overlay-lobby",
      "challenge-button",
      "ghost-replay",
      "ghost-button"
    ],
    "expectedCompact": true,
    "expectedStatus": "won",
    "debug": {
      "debug": "1",
      "seed": "7",
      "inputs": "block@180,block@360,block@540,charge@541,strike@542",
      "stepTicks": 543,
      "expectedPerfects": 3,
      "expectedScore": 1900,
      "expectedStep": 543
    }
  }
} as const;

const SHOTS: readonly ExpectedShot[] = [
{
    kind: 'settlement',
    file: 'before-snake-settlement-1440x1000.png',
    phase: 'before',
    game: 'snake',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 376619,
    sha256: '24fb2593ef6110b3409ff12291ceb0a47d92c1fb9a9aae15b15c51cf276b00d9',
  },
  {
    kind: 'settlement',
    file: 'before-snake-settlement-320x640.png',
    phase: 'before',
    game: 'snake',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 113364,
    sha256: '1ba7eef9268ed0d97bafb54c322e64a18b939b3b9b95bd615877d4c63ed16adb',
  },
  {
    kind: 'settlement',
    file: 'before-tetris-settlement-1440x1000.png',
    phase: 'before',
    game: 'tetris',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 357218,
    sha256: 'b4196d554bf75e7286b7ee7f4153ef286b221114994a56ef54b06c0d73a1d745',
  },
  {
    kind: 'settlement',
    file: 'before-tetris-settlement-320x640.png',
    phase: 'before',
    game: 'tetris',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 141184,
    sha256: '5c5eea99da49c37617278aaacd069180c0ecf54ed75777399494abf319cd5911',
  },
  {
    kind: 'settlement',
    file: 'before-2048-settlement-1440x1000.png',
    phase: 'before',
    game: '2048',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 391507,
    sha256: '17aeefb779146b6f908a8a1a7a22d096329ddabf65f4cfec68c868d15f09c3ba',
  },
  {
    kind: 'settlement',
    file: 'before-2048-settlement-320x640.png',
    phase: 'before',
    game: '2048',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 135714,
    sha256: '7db9a383678b685e651cbd4e1c528b3c85092001c14273b72f10fea2349419d4',
  },
  {
    kind: 'settlement',
    file: 'before-breakout-settlement-1440x1000.png',
    phase: 'before',
    game: 'breakout',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 359461,
    sha256: '099bdf16da7e49d1c743adf27e25cd7475cbaacb5fa51fc9b361809a7918a363',
  },
  {
    kind: 'settlement',
    file: 'before-breakout-settlement-320x640.png',
    phase: 'before',
    game: 'breakout',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 132701,
    sha256: '56e94dfe47db01d8f849023e843ec1157121b0b5d68d4dea31db604b9481e8c3',
  },
  {
    kind: 'settlement',
    file: 'before-minesweeper-settlement-1440x1000.png',
    phase: 'before',
    game: 'minesweeper',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 442726,
    sha256: '0bf7d757e173b47906e8cb6e1a3c776d5c93603bb48bd98d65d8e5c9c228995c',
  },
  {
    kind: 'settlement',
    file: 'before-minesweeper-settlement-320x640.png',
    phase: 'before',
    game: 'minesweeper',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 118021,
    sha256: '3ac93040df1e52d850c93135d57c4e644188300f4f6f5ca5af122d15058414c5',
  },
  {
    kind: 'settlement',
    file: 'before-zhen-sha-settlement-1440x1000.png',
    phase: 'before',
    game: 'zhen-sha',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 318196,
    sha256: 'e1884764199ca60b50a4872fd3fca7f81d79401e823ef73f74deda3ad0920660',
  },
  {
    kind: 'settlement',
    file: 'before-zhen-sha-settlement-320x640.png',
    phase: 'before',
    game: 'zhen-sha',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 58882,
    sha256: 'd176782f5345b4b1e2cbcbcd2e87817b5fc4c15ac0f6b9d26e11c3c39cee79f1',
  },
  {
    kind: 'achievements',
    file: 'before-achievements-partial-1440x1000.png',
    phase: 'before',
    progressState: 'partial',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 258433,
    sha256: '12925f5d4bbb4762243f3407787d225b9efd410e14834330df1b44e9ed3b740f',
  },
  {
    kind: 'achievements',
    file: 'before-achievements-partial-320x640.png',
    phase: 'before',
    progressState: 'partial',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 129082,
    sha256: '9a6f3d2417437309178a92193730f31066e1603e33bb4d7d98dd6c48e1f1c9da',
  },
  {
    kind: 'achievements',
    file: 'before-achievements-complete-1440x1000.png',
    phase: 'before',
    progressState: 'complete',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 250792,
    sha256: '5832f77838f605271e394d8179ccb54171a8e36ddeec686a4eaba3a3f0870540',
  },
  {
    kind: 'achievements',
    file: 'before-achievements-complete-320x640.png',
    phase: 'before',
    progressState: 'complete',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 133125,
    sha256: '608472ed92e7b28485758c81df107f1c7782ca65176f037998bd0d45e051dc83',
  },
  {
    kind: 'settlement',
    file: 'after-snake-settlement-1440x1000.png',
    phase: 'after',
    game: 'snake',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 447998,
    sha256: '63bbce9777f5324b5e75bceeba783e29f87cec40eb0b47325e3a88d88bbe9fd5',
  },
  {
    kind: 'settlement',
    file: 'after-snake-settlement-320x640.png',
    phase: 'after',
    game: 'snake',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 116290,
    sha256: '6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881',
  },
  {
    kind: 'settlement',
    file: 'after-tetris-settlement-1440x1000.png',
    phase: 'after',
    game: 'tetris',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 472615,
    sha256: '1a4fd01fe9f56cabe35ccb62fabad066a5591b7d51f6c00b0ffab99fdd9dc7b7',
  },
  {
    kind: 'settlement',
    file: 'after-tetris-settlement-320x640.png',
    phase: 'after',
    game: 'tetris',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 124122,
    sha256: 'f7ec5a1226679fe3f98bc212019c3f64d8900a9d48defe5f972e24362c0d7a70',
  },
  {
    kind: 'settlement',
    file: 'after-2048-settlement-1440x1000.png',
    phase: 'after',
    game: '2048',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 393302,
    sha256: 'e344b131ce17b0b2d23d790d25662925b273ab0480ec81ba5d98b9ca0cf72480',
  },
  {
    kind: 'settlement',
    file: 'after-2048-settlement-320x640.png',
    phase: 'after',
    game: '2048',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 133242,
    sha256: 'e2a1ea5cb09566606aad8b5307d48b8f92196cd78bb8cee11253435c4a19ca43',
  },
  {
    kind: 'settlement',
    file: 'after-breakout-settlement-1440x1000.png',
    phase: 'after',
    game: 'breakout',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 442462,
    sha256: 'e6eebff97f7c95e79d268a9b1188350d0d122ab4b8dc7d16694d97311b693e66',
  },
  {
    kind: 'settlement',
    file: 'after-breakout-settlement-320x640.png',
    phase: 'after',
    game: 'breakout',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 115483,
    sha256: '6bf7cd41f834a301c9c3bda8d785248b963c97bf6467dd20aa5292ac6019696a',
  },
  {
    kind: 'settlement',
    file: 'after-minesweeper-settlement-1440x1000.png',
    phase: 'after',
    game: 'minesweeper',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 454101,
    sha256: '4a66e2fb3c36eac203a1c5c2fb271132455cc85e0f4ee24cd3c07c407e7fa518',
  },
  {
    kind: 'settlement',
    file: 'after-minesweeper-settlement-320x640.png',
    phase: 'after',
    game: 'minesweeper',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 123715,
    sha256: 'c3a4d38b2d9c80f5cfbece8ab8d3d4df057a1ca4bc0f9df78d19d54644d3a7e4',
  },
  {
    kind: 'settlement',
    file: 'after-zhen-sha-settlement-1440x1000.png',
    phase: 'after',
    game: 'zhen-sha',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 324089,
    sha256: 'b694701d79e54e1d2088753704b83121a0c25058f865be7749f72e26c8660d09',
  },
  {
    kind: 'settlement',
    file: 'after-zhen-sha-settlement-320x640.png',
    phase: 'after',
    game: 'zhen-sha',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 63927,
    sha256: '549346de2634ddaf0b2db8c2eefa7a4f3db8bc43cb89c46de2db1c02f82b9b16',
  },
  {
    kind: 'achievements',
    file: 'after-achievements-partial-1440x1000.png',
    phase: 'after',
    progressState: 'partial',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 239789,
    sha256: '0fcefd03f37a57e80a0033f185c855d27e3a3d08362512356b2bbbdb1ddc79e2',
  },
  {
    kind: 'achievements',
    file: 'after-achievements-partial-320x640.png',
    phase: 'after',
    progressState: 'partial',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 113972,
    sha256: 'c44d38d40d3e85326c1470deabee70b66394ebaf53becbaade5fa719837dd3a8',
  },
  {
    kind: 'achievements',
    file: 'after-achievements-complete-1440x1000.png',
    phase: 'after',
    progressState: 'complete',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 234776,
    sha256: 'e12821efc3857a29d19fc35b4cc38d65ecc9fe47272713917b0c9aac7dd47164',
  },
  {
    kind: 'achievements',
    file: 'after-achievements-complete-320x640.png',
    phase: 'after',
    progressState: 'complete',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 130490,
    sha256: '3b4cade2157a4ca5fe7d1152c800f5987f6777e7651361be3b6e539f376197dd',
  },
];

const EXPECTED_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'after-product-tree.json',
  'before-product-tree.json',
  'capture-report.json',
  'capture.mjs',
  'provenance.d.mts',
  'provenance.mjs',
].sort();

const REPORT = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const README_TEXT = readFileSync(README_PATH, 'utf8');
const SCRIPT_SOURCE = readFileSync(SCRIPT_PATH, 'utf8');

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function sortedEntries(
  record: Readonly<Record<string, string>>,
): readonly (readonly [string, string])[] {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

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

function scenarioGame(gameId: GameId): ScenarioGame {
  const game = REPORT.scenario.settlement.games.find(
    (candidate) => candidate.id === gameId,
  );
  if (game === undefined) {
    throw new Error(`missing scenario game: ${gameId}`);
  }
  return game;
}

function scenarioState(stateId: ProgressStateId): ScenarioState {
  const state = REPORT.scenario.achievements.states.find(
    (candidate) => candidate.id === stateId,
  );
  if (state === undefined) {
    throw new Error(`missing scenario state: ${stateId}`);
  }
  return state;
}

function settlementRow(
  phase: Phase,
  gameId: GameId,
  viewport: ViewportName,
): SettlementRow {
  const row = REPORT.rows.find(
    (candidate): candidate is SettlementRow =>
      candidate.kind === 'settlement' &&
      candidate.phase === phase &&
      candidate.game === gameId &&
      candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`missing settlement row: ${phase} ${gameId} ${viewport}`);
  }
  return row;
}

function wallRow(
  phase: Phase,
  stateId: ProgressStateId,
  viewport: ViewportName,
): WallRow {
  const row = REPORT.rows.find(
    (candidate): candidate is WallRow =>
      candidate.kind === 'achievements' &&
      candidate.phase === phase &&
      candidate.progressState === stateId &&
      candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`missing wall row: ${phase} ${stateId} ${viewport}`);
  }
  return row;
}

function seededProgress(gameId: GameId): {
  version: number;
  plays: Record<GameId, number>;
  dailyDays: number;
} {
  const plays = {} as Record<GameId, number>;
  for (const id of GAME_ORDER) {
    plays[id] = id === gameId ? 9 : 0;
  }
  return { version: 1, plays, dailyDays: 2 };
}

function settledProgress(gameId: GameId): {
  version: number;
  plays: Record<GameId, number>;
  dailyDays: number;
} {
  const plays = {} as Record<GameId, number>;
  for (const id of GAME_ORDER) {
    plays[id] = id === gameId ? 10 : 0;
  }
  return { version: 1, plays, dailyDays: 2 };
}

function viewPathFor(gameId: GameId): string {
  const path = SETTLEMENT_GAME_VIEWS[gameId];
  if (path === undefined) {
    throw new Error(`missing view path for ${gameId}`);
  }
  return path;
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

const BEFORE_PAGE =
  "section.setAttribute('data-testid', 'achievements-page');\n" +
  'const summary = \'<p data-testid="achievements-summary">已解锁</p>\';\n' +
  'const catalogue = ACHIEVEMENT_CATALOG;\n';
const AFTER_PAGE =
  BEFORE_PAGE +
  'export const next = nextAchievement;\n' +
  'const nextHtml = \'<section data-testid="achievement-next" data-state="in-progress" class="achievements-page__next"></section>\';\n' +
  'const completeHtml = \'<section data-testid="achievement-next" data-state="complete">18 枚徽章已全部解锁</section>\';\n' +
  'const remaining = "还差";\n';
const AFTER_FEEDBACK =
  'export function nextAchievement() {}\nexport function achievementUnit() {}\n';
const AFTER_SETTLEMENT =
  'export function createAchievementSettlement() {\n' +
  "  element.dataset.testid = 'achievement-feedback';\n" +
  "  nextRow.dataset.testid = 'achievement-next';\n" +
  '  newlyUnlockedAchievements();\n' +
  '  nextAchievement();\n' +
  '}\n';

function baselineView(gameId: GameId): string {
  const base =
    "const baseline = 'createChallengeSettlement recordReportCard overlay-actions';\n";
  if (gameId === 'minesweeper') {
    return (
      base +
      'ensureSettlementActions();\n' +
      'const marker = \'data-testid="overlay-actions"\';\n'
    );
  }
  if (gameId === 'zhen-sha') {
    return (
      base +
      'zhen-sha-overlay-actions;\n' +
      'data-testid="overlay-restart";\n' +
      'createGhostLinkAction;\n'
    );
  }
  return base;
}

function afterView(gameId: GameId): string {
  return (
    baselineView(gameId) +
    "createAchievementSettlement();\nreadAchievementProgressSnapshot();\nhasRecordedAchievementProgress();\nachievementSettlement;\n"
  );
}

function makePhaseFixture({
  phase = 'before',
  page,
  feedback,
  settlement,
  viewOverrides = {},
}: {
  phase?: Phase;
  page?: string;
  feedback?: string | null;
  settlement?: string | null;
  viewOverrides?: Partial<Record<GameId, string>>;
} = {}): string {
  const root = temporaryDirectory(`plan-1415-${phase}-`);
  const write = (relativePath: string, content: string): void => {
    const target = join(root, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  write('src/app/achievements-page.ts', page ?? (phase === 'before' ? BEFORE_PAGE : AFTER_PAGE));
  for (const gameId of GAME_ORDER) {
    write(
      viewPathFor(gameId),
      viewOverrides[gameId] ??
        (phase === 'before' ? baselineView(gameId) : afterView(gameId)),
    );
  }
  const effectiveFeedback =
    feedback === undefined
      ? phase === 'before'
        ? null
        : AFTER_FEEDBACK
      : feedback;
  if (effectiveFeedback !== null) {
    write('src/share/achievement-feedback.ts', effectiveFeedback);
  }
  const effectiveSettlement =
    settlement === undefined
      ? phase === 'before'
        ? null
        : AFTER_SETTLEMENT
      : settlement;
  if (effectiveSettlement !== null) {
    write('src/games/achievement-settlement.ts', effectiveSettlement);
  }
  return root;
}

function makeDriftedProductTree(): string {
  const root = temporaryDirectory('plan-1415-drift-');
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

describe('evidence/plan-1415 committed file set and PNG bytes', () => {
  it('contains the 32 screenshots, capture script, report, provenance and both manifests', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.png')).sort(),
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
  });

  it('PNG signatures, IHDR dimensions, byte counts and sha256 match the pinned matrix', () => {
    const seen = new Set<string>();
    for (const shot of SHOTS) {
      const path = join(EVIDENCE_DIR, shot.file);
      const bytes = readFileSync(path);
      const size = pngSize(bytes);
      expect(size, `${shot.file} dimensions`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(size.width, `${shot.file} width`).toBe(
        VIEWPORT_SIZES[shot.viewport].width,
      );
      expect(size.height, `${shot.file} height`).toBe(
        VIEWPORT_SIZES[shot.viewport].height,
      );
      expect(bytes.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(sha256(bytes), `${shot.file} sha256`).toBe(shot.sha256);
      seen.add(shot.sha256);
    }
    expect(seen.size, 'all 32 captures must be byte-distinct').toBe(
      SHOTS.length,
    );
  });
});

describe('evidence/plan-1415 provenance manifests', () => {
  it('pins both product-tree commits, aggregates and manifests', () => {
    expect(BEFORE_PRODUCT_COMMIT).toBe(
      '9a4d61d5416d86e600fb17d0a9665491eb2cb27c',
    );
    expect(AFTER_PRODUCT_COMMIT).toBe(
      '405b4cc647cc8df331622864ad167699a5181589',
    );
    expect(BEFORE_PRODUCT_SHORT).toBe('9a4d61d5');
    expect(AFTER_PRODUCT_SHORT).toBe('405b4cc6');
    expect(BEFORE_PRODUCT_TREE_SHA256).toBe(
      'b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57',
    );
    expect(AFTER_PRODUCT_TREE_SHA256).toBe(
      '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480',
    );
    expect(BEFORE_FILE_COUNT).toBe(158);
    expect(AFTER_FILE_COUNT).toBe(161);
    expect(Object.keys(SETTLEMENT_GAME_VIEWS).sort()).toEqual(
      [...GAME_ORDER].sort(),
    );
    expect(SETTLEMENT_GAME_VIEWS).toEqual({
      snake: 'src/games/snake/snake-view.ts',
      tetris: 'src/games/tetris/tetris-view.ts',
      '2048': 'src/games/2048/view.ts',
      breakout: 'src/games/breakout/view.ts',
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
      const manifest = readProductTreeManifest(
        join(EVIDENCE_DIR, lane.file),
      );
      expect(manifest.commit, `${lane.phase} manifest commit`).toBe(lane.commit);
      expect(manifest.productTreeSha256, `${lane.phase} manifest digest`).toBe(
        lane.sha256,
      );
      expect(manifest.fileCount, `${lane.phase} manifest files`).toBe(
        lane.fileCount,
      );
      expect(Object.keys(manifest.files).length).toBe(lane.fileCount);
      expect(
        digestProductTreeFiles(manifest.files),
        `${lane.phase} aggregate digest`,
      ).toBe(lane.sha256);
      expect(lane.report, `${lane.phase} report provenance`).toEqual({
        commit: lane.commit,
        root: `.plan/plan-1415-${lane.phase}`,
        productTreeSha256: lane.sha256,
        fileCount: lane.fileCount,
        manifest: `evidence/plan-1415/${lane.file}`,
      });
    }
    expect(REPORT.provenance.productTreeRoots).toEqual([...PRODUCT_TREE_ROOTS]);
    expect(REPORT.afterBuildTree).toEqual({
      root: '.plan/plan-1415-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
  });
});

describe('evidence/plan-1415 capture report', () => {
  it('records the fixed scenario, environment, six games and both wall states', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe(1415);
    expect(REPORT.subtask).toBe('t1');
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(REPORT.baselineCommit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(REPORT.baselineShort).toBe(BEFORE_PRODUCT_SHORT);
    expect(REPORT.afterCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(REPORT.afterShort).toBe(AFTER_PRODUCT_SHORT);
    expect(REPORT.title).toContain('Before / After');
    expect(REPORT.afterBuildTree.root).toBe('.plan/plan-1415-after');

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

    const scenario = REPORT.scenario;
    expect(scenario.theme).toBe('dark');
    expect(scenario.reducedMotion).toBe('reduce');
    expect(scenario.locale).toBe('zh-CN');
    expect(scenario.timezone).toBe('UTC');
    expect(scenario.deviceScaleFactor).toBe(1);
    expect(scenario.engine).toBe('chromium');
    expect(scenario.screenshot).toContain('1440x1000');
    expect(scenario.progressStorageKey).toBe(PROGRESS_STORAGE_KEY);
    expect(scenario.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000, fullPage: false },
      { name: '320x640', width: 320, height: 640, fullPage: false },
    ]);
    expect(scenario.settlement.expectedProgressCount).toBe(10);
    expect(scenario.settlement.games.map((game) => game.id)).toEqual([
      ...GAME_ORDER,
    ]);
    for (const gameId of GAME_ORDER) {
      const game = scenarioGame(gameId);
      const meta = GAME_META[gameId];
      expect(game.title, `${gameId} title`).toBe(meta.title);
      expect(game.route, `${gameId} route`).toBe(meta.route);
      expect(game.hash, `${gameId} debug hash`).toBe(meta.hash);
      expect(game.documentTitle, `${gameId} document title`).toBe(
        meta.documentTitle,
      );
      expect(game.overlayTitle, `${gameId} overlay title`).toBe(
        meta.overlayTitle,
      );
      expect(game.seededProgress, `${gameId} seeded progress`).toEqual(
        seededProgress(gameId),
      );
      expect(game.expectedUnlocks, `${gameId} unlocks`).toEqual(
        meta.expectedUnlocks,
      );
      expect(game.expectedUnlockTexts, `${gameId} unlock texts`).toEqual(
        meta.expectedUnlockTexts,
      );
      expect(game.expectedNextText, `${gameId} next text`).toBe(
        meta.expectedNextText,
      );
      expect(game.expectedProgressCount, `${gameId} progress count`).toBe(
        meta.expectedProgressCount,
      );
      expect(game.actionGroupSelector, `${gameId} action group`).toBe(
        meta.actionGroupSelector,
      );
      expect(game.actionGroupLabel, `${gameId} action group label`).toBe(
        meta.actionGroupLabel,
      );
      expect(game.expectedActionsBefore, `${gameId} before actions`).toEqual(
        meta.expectedActionsBefore,
      );
      expect(game.expectedActionsAfter, `${gameId} after actions`).toEqual(
        meta.expectedActionsAfter,
      );
      expect(game.expectedActionButtonIds, `${gameId} button ids`).toEqual(
        meta.expectedActionButtonIds,
      );
      expect(game.expectedCompact, `${gameId} compact`).toBe(
        meta.expectedCompact,
      );
      expect(game.debug, `${gameId} debug`).toEqual(meta.debug);
      expect(game.expectedDocumentTitle, `${gameId} expected doc title`).toBe(
        meta.documentTitle,
      );
      expect(game.expectedStatus, `${gameId} expected status`).toBe(
        meta.expectedStatus,
      );
    }

    const achievements = scenario.achievements;
    expect(achievements.route).toBe('#/achievements');
    expect(achievements.hash).toBe('#/achievements');
    expect(achievements.documentTitle).toBe('成就墙 · Playground Arcade');
    expect(achievements.pageTitle).toBe('成就墙');
    expect(achievements.nextBadge).toEqual({
      testId: 'achievement-next',
      kicker: NEXT_BADGE_KICKER,
      completeText: NEXT_BADGE_COMPLETE_TEXT,
      position: 'between achievements-summary and achievements-page__groups',
    });
    expect(achievements.states.map((state) => state.id)).toEqual([
      'partial',
      'complete',
    ]);
    expect(ACHIEVEMENT_TOTAL).toBe(18);
  });

  it('derives both wall state expectations from the shared achievements contract', () => {
    const partial = scenarioState('partial');
    const complete = scenarioState('complete');

    expect(partial.progress).toEqual({
      version: ACHIEVEMENT_PROGRESS_VERSION,
      plays: {
        snake: 9,
        tetris: 1,
        '2048': 0,
        breakout: 0,
        minesweeper: 0,
        'zhen-sha': 0,
      },
      dailyDays: 2,
    });
    expect(complete.progress).toEqual({
      version: ACHIEVEMENT_PROGRESS_VERSION,
      plays: {
        snake: 10,
        tetris: 10,
        '2048': 10,
        breakout: 10,
        minesweeper: 10,
        'zhen-sha': 10,
      },
      dailyDays: 30,
    });

    for (const state of [partial, complete]) {
      const evaluations = evaluateAchievements(state.progress);
      const unlocked = evaluations
        .filter((evaluation) => evaluation.unlocked)
        .map((evaluation) => evaluation.id);
      const count = unlockedAchievementCount(state.progress);
      expect(evaluations, `${state.id} catalogue coverage`).toHaveLength(
        ACHIEVEMENT_CATALOG.length,
      );
      expect(state.expectedSummary).toBe(`已解锁 ${count} / 18`);
      if (state.expectedUnlockedIds === null) {
        expect(unlocked).toHaveLength(ACHIEVEMENT_TOTAL);
      } else {
        expect(state.expectedUnlockedIds).toEqual(unlocked);
      }
    }

    const partialNext = nextAchievement(partial.progress);
    expect(partial.expectedNextState).toBe('in-progress');
    expect(partialNext).not.toBeNull();
    expect(partialNext?.definition.id).toBe('snake.ten');
    expect(partialNext?.definition.title).toBe(partial.expectedNext.title);
    expect(partialNext?.definition.condition).toBe(
      partial.expectedNext.condition,
    );
    expect(partialNext?.remaining).toBe(1);
    expect(partialNext?.unit).toBe('rounds');
    expect(partial.expectedNext).toEqual({
      kicker: '下一枚徽章',
      title: '贪食蛇·十局',
      condition: '在「贪食蛇」完成 10 局',
      remaining: '还差 1 局',
      completeText: '',
      ariaLabel: '下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局',
    });

    expect(nextAchievement(complete.progress)).toBeNull();
    expect(complete.expectedNextState).toBe('complete');
    expect(complete.expectedNext).toEqual({
      kicker: '下一枚徽章',
      title: '',
      condition: '',
      remaining: '',
      completeText: '18 枚徽章已全部解锁',
      ariaLabel: '18 枚徽章已全部解锁',
    });
  });

  it('has exactly 32 rows covering every game, wall state, phase and viewport', () => {
    expect(REPORT.rows).toHaveLength(SHOTS.length);
    expect(REPORT.rows.map((row) => row.file).sort()).toEqual(
      SHOTS.map((shot) => shot.file).sort(),
    );
    for (const shot of SHOTS) {
      const row =
        shot.kind === 'settlement'
          ? settlementRow(shot.phase, shot.game ?? 'snake', shot.viewport)
          : wallRow(shot.phase, shot.progressState ?? 'partial', shot.viewport);
      expect(row.kind).toBe(shot.kind);
      expect(row.file).toBe(shot.file);
      expect(row.fullPage).toBe(false);
      expect(row.deviceScaleFactor).toBe(1);
      expect(row.engine).toBe('chromium');
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
    }
    expect(
      REPORT.rows.filter((row) => row.kind === 'settlement'),
    ).toHaveLength(24);
    expect(
      REPORT.rows.filter((row) => row.kind === 'achievements'),
    ).toHaveLength(8);
  });

  it('records Before settlement states without feedback and After with unlocks, next badge and geometry', () => {
    const requiredBefore = [
      'no-page-errors',
      'game-settled',
      'overlay-visible',
      'overlay-title',
      'document-title',
      'route-hash',
      'no-horizontal-overflow',
      'overlay-no-horizontal-overflow',
      'overlay-action-structure',
      'action-button-ids',
      'no-achievement-feedback',
      'progress-saved',
      'png-matches-viewport',
    ];
    const requiredAfter = [
      ...requiredBefore.filter((name) => name !== 'no-achievement-feedback'),
      'action-buttons-in-frame',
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
    ];
    for (const gameId of GAME_ORDER) {
      const meta = GAME_META[gameId];
      for (const viewport of VIEWPORT_ORDER) {
        const size = VIEWPORT_SIZES[viewport];
        for (const phase of ['before', 'after'] as const) {
          const row = settlementRow(phase, gameId, viewport);
          const probe = row.probe;
          expect(row.route, `${row.file} route`).toBe(meta.route);
          expect(row.hash, `${row.file} hash`).toBe(meta.hash);
          expect(row.documentTitle, `${row.file} doc title`).toBe(
            meta.documentTitle,
          );
          for (const assertion of row.assertions) {
            expect(assertion.pass, `${row.file} ${assertion.name}`).toBe(true);
            expect(typeof assertion.detail).toBe('string');
          }
          const names = row.assertions.map((assertion) => assertion.name);
          for (const name of phase === 'before' ? requiredBefore : requiredAfter) {
            expect(names, `${row.file} ${name}`).toContain(name);
          }
          if (gameId === 'zhen-sha') {
            expect(names, `${row.file} zhen-sha debug`).toContain(
              'zhen-sha-fixed-debug-result',
            );
            expect(probe.debugState).toEqual({
              status: meta.expectedStatus,
              perfects: 3,
              score: 1900,
              hits: 0,
              step: 543,
              elapsedMs: probe.debugState?.elapsedMs ?? null,
            });
          }
          if (phase === 'before' && (gameId === 'minesweeper' || gameId === 'zhen-sha')) {
            expect(names, `${row.file} before actions in frame`).toContain(
              'action-buttons-in-frame',
            );
          }

          expect(probe.status, `${row.file} status`).toBe(meta.expectedStatus);
          expect(probe.debugStatus, `${row.file} debug status`).toBe(
            meta.expectedStatus,
          );
          expect(probe.overlayTitle, `${row.file} overlay title`).toBe(
            meta.overlayTitle,
          );
          expect(probe.documentTitle, `${row.file} probe doc title`).toBe(
            meta.documentTitle,
          );
          expect(probe.hash, `${row.file} probe hash`).toBe(meta.hash);
          expect(probe.route, `${row.file} probe route`).toBe(meta.route);
          expect(probe.viewport, `${row.file} probe viewport`).toEqual(size);
          expect(probe.scroll.overflowX, `${row.file} page overflow`).toBeLessThanOrEqual(1);
          expect(
            probe.overlay.overflowX,
            `${row.file} overlay overflow`,
          ).not.toBeNull();
          expect(
            Number(probe.overlay.overflowX),
            `${row.file} overlay overflow <= 1`,
          ).toBeLessThanOrEqual(1);
          expect(probe.overlay.hidden, `${row.file} overlay hidden`).toBe(false);
          expect(probe.overlayActionsChildren, `${row.file} actions structure`).toEqual(
            phase === 'before'
              ? [...meta.expectedActionsBefore]
              : [...meta.expectedActionsAfter],
          );
          expect(
            probe.actionButtons.map((button) => button.testid),
            `${row.file} action button ids`,
          ).toEqual([...meta.expectedActionButtonIds]);
          const saved = JSON.parse(
            probe.storage[PROGRESS_STORAGE_KEY] ?? 'null',
          ) as ReturnType<typeof settledProgress> | null;
          expect(saved, `${row.file} saved progress`).toEqual(
            settledProgress(gameId),
          );

          if (phase === 'before') {
            expect(probe.feedbackCount, `${row.file} no feedback`).toBe(0);
            expect(probe.feedbackBox, `${row.file} no feedback box`).toBeNull();
            expect(probe.feedbackVisible, `${row.file} no feedback visible`).toBe(
              false,
            );
            expect(probe.unlockedIds, `${row.file} no unlocks`).toEqual([]);
            expect(probe.unlocked, `${row.file} no unlock nodes`).toEqual([]);
            expect(probe.next.text, `${row.file} no next text`).toBe('');
            expect(probe.next.state, `${row.file} no next state`).toBeNull();
            expect(probe.next.box, `${row.file} no next box`).toBeNull();
            expect(probe.next.inFrame, `${row.file} no next in frame`).toBe(false);
            if (gameId === 'minesweeper' || gameId === 'zhen-sha') {
              expect(probe.allActionsInFrame, `${row.file} actions in frame`).toBe(
                true,
              );
            }
          } else {
            expect(probe.feedbackCount, `${row.file} single feedback`).toBe(1);
            expect(probe.feedbackPlacement, `${row.file} placement`).toBe(true);
            expect(probe.feedbackVisible, `${row.file} visible`).toBe(true);
            expect(probe.feedbackCompact, `${row.file} compact`).toBe(
              meta.expectedCompact,
            );
            expect(probe.unlockedIds, `${row.file} unlocked ids`).toEqual([
              ...meta.expectedUnlocks,
            ]);
            expect(probe.unlockedTexts, `${row.file} unlocked texts`).toEqual([
              ...meta.expectedUnlockTexts,
            ]);
            expect(probe.next.text, `${row.file} next text`).toBe(
              meta.expectedNextText,
            );
            expect(probe.feedbackInFrame, `${row.file} feedback in frame`).toBe(
              true,
            );
            expect(probe.next.inFrame, `${row.file} next in frame`).toBe(true);
            expect(probe.overlaps, `${row.file} no overlap`).toEqual([]);
            expect(probe.allActionsInFrame, `${row.file} actions in frame`).toBe(
              true,
            );
            const feedback = probe.feedbackBox;
            expect(feedback, `${row.file} feedback box`).not.toBeNull();
            if (feedback !== null) {
              expect(feedback.width).toBeGreaterThan(0);
              expect(feedback.height).toBeGreaterThan(0);
              expect(feedback.x).toBeGreaterThanOrEqual(-0.5);
              expect(feedback.y).toBeGreaterThanOrEqual(-0.5);
              expect(feedback.right).toBeLessThanOrEqual(size.width + 0.5);
              expect(feedback.bottom).toBeLessThanOrEqual(size.height + 0.5);
              const overlay = probe.overlay.box;
              expect(overlay).not.toBeNull();
              if (overlay !== null) {
                expect(feedback.x).toBeGreaterThanOrEqual(overlay.x - 0.5);
                expect(feedback.y).toBeGreaterThanOrEqual(overlay.y - 0.5);
                expect(feedback.right).toBeLessThanOrEqual(overlay.right + 0.5);
                expect(feedback.bottom).toBeLessThanOrEqual(overlay.bottom + 0.5);
              }
            }
            expect(probe.next.box, `${row.file} next box`).not.toBeNull();
          }
        }
      }
    }
  });

  it('records Before wall without next badge and After wall with next badge in both states', () => {
    const wallRequired = [
      'no-console-or-page-errors',
      'achievements-route',
      'page-document-title',
      'page-heading-h1',
      'page-root-mounted',
      'achievements-summary',
      'badges-eighteen',
      'badges-well-formed',
      'viewport-matches',
      'dark-reduced-motion',
      'locale-timezone',
      'scroll-at-top',
      'no-horizontal-scroll',
      'read-only-storage',
      'no-network-calls',
      'png-matches-viewport',
    ];
    const afterNextRequired = [
      'next-badge-present',
      'next-badge-position',
      'next-badge-in-frame',
      'next-badge-state',
      'next-badge-text',
      'next-badge-accessible-name',
    ];
    for (const stateId of WALL_STATE_ORDER) {
      const scenario = scenarioState(stateId);
      for (const viewport of VIEWPORT_ORDER) {
        const size = VIEWPORT_SIZES[viewport];
        for (const phase of ['before', 'after'] as const) {
          const row = wallRow(phase, stateId, viewport);
          const probe = row.state;
          for (const name of row.assertions) {
            expect(row.assertions, `${row.file} ${name}`).toContain(name);
          }
          for (const name of wallRequired) {
            expect(row.assertions, `${row.file} ${name}`).toContain(name);
          }
          if (scenario.expectedUnlockedIds === null) {
            expect(row.assertions).toContain('badges-all-unlocked');
          } else {
            expect(row.assertions).toContain('badges-expected-unlocked');
          }
          expect(probe.hash, `${row.file} hash`).toBe('#/achievements');
          expect(probe.title, `${row.file} title`).toBe(
            '成就墙 · Playground Arcade',
          );
          expect(probe.h1, `${row.file} h1`).toBe('成就墙');
          expect(probe.pageRootCount, `${row.file} root`).toBe(1);
          expect(probe.summaryText, `${row.file} summary`).toBe(
            scenario.expectedSummary,
          );
          expect(probe.badgeCount, `${row.file} badge count`).toBe(18);
          expect(new Set(probe.badges.map((badge) => badge.id)).size).toBe(18);
          expect(
            probe.badges.every(
              (badge) =>
                (badge.state === 'unlocked' || badge.state === 'locked') &&
                Number.isInteger(Number(badge.progress)) &&
                Number.isInteger(Number(badge.target)) &&
                Number(badge.progress) <= Number(badge.target),
            ),
            `${row.file} badges well-formed`,
          ).toBe(true);
          const unlockedIds = probe.badges
            .filter((badge) => badge.state === 'unlocked')
            .map((badge) => badge.id);
          if (scenario.expectedUnlockedIds === null) {
            expect(unlockedIds, `${row.file} all unlocked`).toHaveLength(18);
          } else {
            expect(unlockedIds, `${row.file} unlocked ids`).toEqual([
              ...scenario.expectedUnlockedIds,
            ]);
          }
          const evaluation = evaluateAchievements(scenario.progress);
          expect(
            evaluation
              .filter((item) => item.unlocked)
              .map((item) => item.id)
              .sort(),
            `${row.file} shared evaluation`,
          ).toEqual([...unlockedIds].sort());
          expect(probe.viewport, `${row.file} viewport`).toEqual(size);
          expect(probe.prefersDark, `${row.file} prefers dark`).toBe(true);
          expect(
            probe.prefersReducedMotion,
            `${row.file} prefers reduced motion`,
          ).toBe(true);
          expect(probe.locale, `${row.file} locale`).toBe('zh-CN');
          expect(probe.timezone, `${row.file} timezone`).toBe('UTC');
          expect(probe.scrollY, `${row.file} scrollY`).toBe(0);
          expect(probe.documentWidth, `${row.file} document width`).toBe(
            probe.clientWidth,
          );
          expect(probe.storageWrites, `${row.file} no writes`).toEqual({
            set: [],
            remove: [],
            clear: 0,
          });
          expect(probe.untrackedStorageKeys, `${row.file} untracked`).toEqual(
            [],
          );
          expect(
            sortedEntries(probe.allStorage),
            `${row.file} storage`,
          ).toEqual([[PROGRESS_STORAGE_KEY, JSON.stringify(scenario.progress)]]);
          expect(probe.storedProgressText, `${row.file} stored progress`).toBe(
            JSON.stringify(scenario.progress),
          );
          expect(probe.seededProgressText, `${row.file} seeded progress`).toBe(
            JSON.stringify(scenario.progress),
          );
          expect(probe.networkCalls, `${row.file} network`).toEqual({
            fetch: 0,
            xhr: 0,
            websocket: 0,
          });
          if (phase === 'before') {
            expect(row.assertions, `${row.file} next absent`).toContain(
              'next-badge-absent',
            );
            expect(probe.nextBadge, `${row.file} next badge`).toEqual({
              found: false,
              visible: false,
              box: null,
              inFrame: false,
              state: null,
              ariaLabel: '',
              kicker: '',
              title: '',
              condition: '',
              remaining: '',
              completeText: '',
              text: '',
              afterSummary: false,
              beforeGroups: false,
            });
          } else {
            for (const name of afterNextRequired) {
              expect(row.assertions, `${row.file} ${name}`).toContain(name);
            }
            if (stateId === 'complete') {
              expect(row.assertions, `${row.file} complete text`).toContain(
                'next-badge-complete-text',
              );
            }
            const next = probe.nextBadge;
            expect(next.found, `${row.file} next found`).toBe(true);
            expect(next.visible, `${row.file} next visible`).toBe(true);
            expect(next.inFrame, `${row.file} next in frame`).toBe(true);
            expect(next.afterSummary, `${row.file} after summary`).toBe(true);
            expect(next.beforeGroups, `${row.file} before groups`).toBe(true);
            expect(next.state, `${row.file} next state`).toBe(
              scenario.expectedNextState,
            );
            expect(next.kicker, `${row.file} kicker`).toBe(
              scenario.expectedNext.kicker,
            );
            expect(next.title, `${row.file} title`).toBe(
              scenario.expectedNext.title,
            );
            expect(next.condition, `${row.file} condition`).toBe(
              scenario.expectedNext.condition,
            );
            expect(next.remaining, `${row.file} remaining`).toBe(
              scenario.expectedNext.remaining,
            );
            expect(next.completeText, `${row.file} complete text`).toBe(
              scenario.expectedNext.completeText,
            );
            expect(next.ariaLabel, `${row.file} aria label`).toBe(
              scenario.expectedNext.ariaLabel,
            );
            expect(next.box, `${row.file} next box`).not.toBeNull();
            if (next.box !== null) {
              expect(next.box.width).toBeGreaterThan(0);
              expect(next.box.height).toBeGreaterThan(0);
              expect(next.box.x).toBeGreaterThanOrEqual(-0.5);
              expect(next.box.y).toBeGreaterThanOrEqual(-0.5);
              expect(next.box.right).toBeLessThanOrEqual(size.width + 0.5);
              expect(next.box.bottom).toBeLessThanOrEqual(size.height + 0.5);
            }
            if (stateId === 'complete') {
              expect(next.text, `${row.file} complete wall text`).toContain(
                NEXT_BADGE_COMPLETE_TEXT,
              );
              expect(next.text, `${row.file} complete wall no remaining`).not.toContain(
                '还差',
              );
            }
          }
        }
      }
    }
  });
});

describe('evidence/plan-1415 README and docs source index', () => {
  it('documents every PNG hash, commit and the non-mockup capture provenance', () => {
    for (const marker of [
      BEFORE_PRODUCT_COMMIT,
      BEFORE_PRODUCT_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      FIXED_IMAGE_DIGEST,
      FIXED_IMAGE_TAG,
      FIXED_BROWSER_VERSION,
      CAPTURE_COMMAND,
      'npm run deps:worktree',
      '不是 mockup',
      '真实 Chromium',
      '1440×1000',
      '320×640',
      'data-testid="achievement-next"',
      'achievement-feedback',
      PROGRESS_STORAGE_KEY,
      '贪食蛇·十局',
      '还差 1 局',
      '18 枚徽章已全部解锁',
      'tests/unit/evidence-plan-1415.test.ts',
      `git archive ${BEFORE_PRODUCT_COMMIT} | tar -x -C .plan/plan-1415-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-1415-after`,
      '仍可从两棵固定归档重采，不是冻结',
      'node evidence/plan-1415/provenance.mjs .plan/plan-1415-before --lane before --manifest',
      'node evidence/plan-1415/provenance.mjs .plan/plan-1415-after --lane after --manifest',
    ]) {
      expect(README_TEXT, `README 缺少「${marker}」`).toContain(marker);
    }
    for (const gameId of GAME_ORDER) {
      const meta = GAME_META[gameId];
      expect(README_TEXT, `README 缺少游戏 ${meta.title}`).toContain(meta.title);
      expect(README_TEXT, `README 缺少遮罩 ${meta.overlayTitle}`).toContain(
        meta.overlayTitle,
      );
      expect(README_TEXT, `README 缺少 ${meta.expectedNextText}`).toContain(
        meta.expectedNextText,
      );
      for (const unlock of meta.expectedUnlockTexts) {
        expect(README_TEXT, `README 缺少 ${unlock}`).toContain(unlock);
      }
    }
    for (const shot of SHOTS) {
      expect(README_TEXT, `README 缺少 ${shot.file}`).toContain(shot.file);
      expect(README_TEXT, `README 缺少 ${shot.file} 的图片链接`).toContain(
        `](./${shot.file})`,
      );
      const row = readmeRow(README_TEXT, shot.file);
      expect(row, `README ${shot.file} 阶段`).toContain(
        shot.phase === 'before' ? 'Before' : 'After',
      );
      const label =
        shot.kind === 'settlement'
          ? `${GAME_META[shot.game ?? 'snake'].title}（${GAME_META[shot.game ?? 'snake'].overlayTitle}）`
          : shot.progressState === 'partial'
            ? '部分进度'
            : '全解锁';
      expect(row, `README ${shot.file} 场景`).toContain(label);
      expect(row, `README ${shot.file} 尺寸`).toContain(
        `${shot.width}×${shot.height}`,
      );
      expect(row, `README ${shot.file} 视口`).toContain(shot.viewport);
      expect(row, `README ${shot.file} 字节数`).toContain(String(shot.bytes));
      expect(row, `README ${shot.file} sha256`).toContain(shot.sha256);
      expect(
        README_TEXT
          .split('\n')
          .some(
            (line) =>
              line.includes('![') && line.includes(`](./${shot.file})`),
          ),
        `README 缺少 ${shot.file} 的图片嵌入`,
      ).toBe(true);
    }
    for (const target of localLinks(README_TEXT)) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
  });

  it('indexes evidence/plan-1415 from docs/screenshots/README.md without copying PNGs or adding rows', () => {
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    const indexSection = section(docsReadme, SOURCE_INDEX_HEADING);
    expect(indexSection).toContain(
      '[`evidence/plan-1415/`](../../evidence/plan-1415/README.md)',
    );
    for (const marker of [
      BEFORE_PRODUCT_COMMIT,
      BEFORE_PRODUCT_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      CAPTURE_COMMAND,
      'npm run deps:worktree',
      'before-product-tree.json',
      'after-product-tree.json',
      '1440×1000',
      '320×640',
      '不是 mockup',
      '仍可从两棵固定归档重采，不是冻结',
      'data-testid="achievement-next"',
      '贪食蛇·十局',
      '还差 1 局',
      '18 枚徽章已全部解锁',
      'tests/unit/evidence-plan-1415.test.ts',
      'node evidence/plan-1415/provenance.mjs',
      `git archive ${BEFORE_PRODUCT_COMMIT} | tar -x -C .plan/plan-1415-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-1415-after`,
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
      readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) => file.includes('plan-1415')),
      'docs/screenshots 不能新增 plan-1415 文件',
    ).toEqual([]);
    const manifests = readdirSync(DOCS_SCREENSHOTS_DIR).filter((file) =>
      /^capture-sha256-manifest.*\.json$/.test(file),
    );
    expect(manifests.length, 'sha256 清单文件').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_SCREENSHOTS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能登记 plan-1415 证据`).not.toContain(
        'plan-1415',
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
      resolve(DOCS_SCREENSHOTS_DIR, '../../evidence/plan-1415/README.md'),
      'utf8',
    );
    expect(evidenceReadme).toContain(BEFORE_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain(AFTER_PRODUCT_COMMIT);
    expect(evidenceReadme).toContain('不是 mockup');
    expect(docsReadme).toContain(SOURCE_INDEX_HEADING);
  });
});

describe('evidence/plan-1415 stage-marker and provenance guards', () => {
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
    expect(message).toContain('the pinned #1415 Before product tree');
    expect(message).toContain('the pinned #1415 After product tree');
  });

  it('accepts matching phase fixtures and rejects missing or wrong-phase markers', () => {
    const before = makePhaseFixture({ phase: 'before' });
    expect(() => assertPhaseMarkers(before, 'before')).not.toThrow();
    expect(() => assertPhaseMarkers(before, 'after')).toThrow(
      /is missing src\/games\/achievement-settlement\.ts/,
    );

    const beforeWithFeedback = makePhaseFixture({
      phase: 'before',
      feedback: 'export function nextAchievement() {}\n',
    });
    expect(() => assertPhaseMarkers(beforeWithFeedback, 'before')).toThrow(
      /achievement-feedback\.ts should not exist/,
    );

    const beforeWithSettlement = makePhaseFixture({
      phase: 'before',
      settlement: AFTER_SETTLEMENT,
    });
    expect(() => assertPhaseMarkers(beforeWithSettlement, 'before')).toThrow(
      /achievement-settlement\.ts should not exist/,
    );

    for (const marker of [
      'createAchievementSettlement',
      'readAchievementProgressSnapshot',
      'hasRecordedAchievementProgress',
      'achievementSettlement',
    ]) {
      const beforeWithViewMarker = makePhaseFixture({
        phase: 'before',
        viewOverrides: { snake: baselineView('snake') + `const marker = '${marker}';\n` },
      });
      expect(() => assertPhaseMarkers(beforeWithViewMarker, 'before')).toThrow(
        /already contains the achievement settlement marker/,
      );
    }

    for (const marker of [
      'achievement-next',
      'nextAchievement',
      'achievements-page__next',
      '18 枚徽章已全部解锁',
      '还差',
    ]) {
      const beforeWithNext = makePhaseFixture({
        phase: 'before',
        page: `${BEFORE_PAGE}\n// ${marker}\n`,
      });
      expect(() => assertPhaseMarkers(beforeWithNext, 'before')).toThrow(
        /already contains the next-badge marker/,
      );
    }

    const beforeMissingSummary = makePhaseFixture({
      phase: 'before',
      page: "section.setAttribute('data-testid', 'achievements-page');\n",
    });
    expect(() => assertPhaseMarkers(beforeMissingSummary, 'before')).toThrow(
      /missing the baseline wall markers/,
    );

    const after = makePhaseFixture({ phase: 'after' });
    expect(() => assertPhaseMarkers(after, 'after')).not.toThrow();

    const afterMissingSettlement = makePhaseFixture({
      phase: 'after',
      settlement: null,
    });
    expect(() => assertPhaseMarkers(afterMissingSettlement, 'after')).toThrow(
      /is missing src\/games\/achievement-settlement\.ts/,
    );

    const afterMissingFeedback = makePhaseFixture({
      phase: 'after',
      feedback: null,
    });
    expect(() => assertPhaseMarkers(afterMissingFeedback, 'after')).toThrow(
      /is missing src\/share\/achievement-feedback\.ts/,
    );

    const afterMissingContract = makePhaseFixture({
      phase: 'after',
      feedback: 'export {};\n',
    });
    expect(() => assertPhaseMarkers(afterMissingContract, 'after')).toThrow(
      /is missing the shared next-achievement contract/,
    );

    for (const marker of [
      'export function createAchievementSettlement',
      "element.dataset.testid = 'achievement-feedback'",
      "nextRow.dataset.testid = 'achievement-next'",
      'newlyUnlockedAchievements',
      'nextAchievement',
    ]) {
      const afterMissingSettlementMarker = makePhaseFixture({
        phase: 'after',
        settlement: AFTER_SETTLEMENT.replaceAll(marker, 'MISSING'),
      });
      expect(() =>
        assertPhaseMarkers(afterMissingSettlementMarker, 'after'),
      ).toThrow(/achievement-settlement\.ts is missing/);
    }

    for (const marker of [
      'createAchievementSettlement',
      'readAchievementProgressSnapshot',
      'hasRecordedAchievementProgress',
      'achievementSettlement',
    ]) {
      const afterMissingViewMarker = makePhaseFixture({
        phase: 'after',
        viewOverrides: {
          snake: afterView('snake').replaceAll(marker, 'MISSING'),
        },
      });
      expect(() => assertPhaseMarkers(afterMissingViewMarker, 'after')).toThrow(
        /is missing the achievement settlement marker/,
      );
    }

    const afterMissingView = makePhaseFixture({ phase: 'after' });
    rmSync(join(afterMissingView, viewPathFor('snake')));
    expect(() => assertPhaseMarkers(afterMissingView, 'after')).toThrow(
      /is missing src\/games\/snake\/snake-view\.ts/,
    );

    for (const marker of [
      'data-testid="achievement-next"',
      'data-state="in-progress"',
      'data-state="complete"',
      'achievements-page__next',
      '18 枚徽章已全部解锁',
      '还差',
    ]) {
      const afterMissingMarker = makePhaseFixture({
        phase: 'after',
        page: AFTER_PAGE.replaceAll(marker, 'MISSING'),
      });
      expect(() => assertPhaseMarkers(afterMissingMarker, 'after')).toThrow(
        /missing the next-badge marker/,
      );
    }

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
        archive: 'git archive 9a4d61d5',
      },
      {
        name: 'after',
        label: 'After',
        commit: AFTER_PRODUCT_COMMIT,
        sha256: AFTER_PRODUCT_TREE_SHA256,
        archive: 'git archive 405b4cc6',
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
        `the pinned #1415 ${lane.label} product tree`,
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
      temporaryDirectory('plan-1415-missing-'),
      'absent',
    );
    const missing = spawnSync(
      process.execPath,
      [PROVENANCE_PATH, missingRoot, '--lane', 'after'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(missing.error, 'missing provenance CLI must exit promptly').toBeUndefined();
    expect(missing.status, 'missing tree status').toBe(1);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toContain('is missing "index.html"');
    expect(missing.stderr).toContain('git archive 405b4cc6 | tar -x -C');
  });
});

describe('evidence/plan-1415 capture script guards', () => {
  it('declares only the desktop target and the fixed preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 20_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    const declaration = JSON.parse(result.stdout) as {
      readonly script: string;
      readonly targets: readonly string[];
      readonly previewPort: number;
    };
    expect(declaration.script).toBe(SCRIPT_NAME);
    expect(declaration.targets).toEqual(['desktop']);
    expect(declaration.previewPort).toBe(4615);
  });

  it('builds fixed archives through the container entry and never mocks the page', () => {
    for (const marker of [
      "const BEFORE_ROOT = '.plan/plan-1415-before';",
      "const AFTER_ROOT = '.plan/plan-1415-after';",
      "const ACHIEVEMENT_KEY = 'playground:v1:achievement.progress';",
      'data-testid="achievement-next"',
      'achievement-feedback',
      'assertPhaseMarkers',
      'assertProductTrees',
      'vite',
      'preview',
      'fullPage: false',
      'createHash',
    ]) {
      expect(SCRIPT_SOURCE, `capture.mjs 缺少「${marker}」`).toContain(marker);
    }
    expect(SCRIPT_SOURCE).not.toContain('page.setContent');
    expect(SCRIPT_SOURCE).not.toContain('data:image/png');
    expect(SCRIPT_SOURCE).not.toContain('mockup');
    expect(SCRIPT_SOURCE).toContain('captureScreenshot');
  });
});
