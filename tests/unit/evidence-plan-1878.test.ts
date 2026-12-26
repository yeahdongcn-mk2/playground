import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePreviewPortPair } from '../../scripts/lib/preview-port.mjs';
import { gamepadHintFor } from '../../src/share/gamepad-controls';

/**
 * Structural guard for the six-game gamepad connection hint Before / After
 * evidence (Issue #1878 / t2).
 *
 * The 22 PNGs are produced by `evidence/plan-1878/capture.mjs` inside the
 * fixed Playwright container from two `git archive` product trees: Before is
 * the task baseline main 3c2316d8, which has no shared gamepad runtime, and
 * After is the product commit 15546480, whose `src/` tree matches the final
 * PR head. Both phases share the same fake standard-gamepad injection, debug
 * URL, clock, viewport, theme and assertions. This suite never runs the
 * capture; it re-reads the committed bytes and fails when the file list, PNG
 * dimensions / sha256 values, commit identifiers, tree provenance, README
 * recipe, scenario state or docs source index drifts. It also cross-checks
 * the live shared `gamepadHintFor` contract against the captured hint copy;
 * historical provenance itself stays pinned in the evidence report, and this
 * guard does not hash the current checkout. A later product change to that
 * shared hint contract intentionally requires updating this guard.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1878';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCREENSHOT_INDEX_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const INDEX_HEADING =
  '## 六款游戏手柄连接提示 Before/After 来源（Issue #1878 / 子任务 t2）';
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const DEFAULT_PREVIEW_PORT = 4880;
const PORT_GUARD_SPAWN_TIMEOUT_MS = 60_000;
const PORT_GUARD_CASE_TIMEOUT_MS = 150_000;

const BEFORE_COMMIT = '3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a';
const BEFORE_SHORT = '3c2316d8';
const AFTER_COMMIT = '15546480dc67b4ac93cc57ed9211a50b7f0e6027';
const AFTER_SHORT = '15546480';
const BEFORE_PRODUCT_TREE_SHA256 =
  'df4937ed32c0ead965a0a84092677c0116c45685c81a68a2128dfb23960cd1b8';
const AFTER_PRODUCT_TREE_SHA256 =
  '65bfcf2edf3b815fbb149076a3d3000194b7d9ddb4ddd2bc1883a5efc7423047';
const BEFORE_FILE_COUNT = 176;
const AFTER_FILE_COUNT = 178;
const BEFORE_SRC_SHA256 =
  'dfb70de66daac9e28dcbb00d86f49c3e519ddca0f781b2c4aa8da087e93bf750';
const AFTER_SRC_SHA256 =
  '98fdbe5f9aa83c44cd831eb664742c447fb8941c2acd1d338b602d5aeada7e71';

const GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;
type GameId = (typeof GAME_IDS)[number];
type Phase = 'before' | 'after';
type Scenario = 'ready' | 'duel-entry' | 'duel-playing' | 'mobile-ready';
type ViewportName = 'desktop-1440x1000' | 'mobile-320x640';

const GAMEPAD_HINTS: Record<GameId, string> = {
  'snake': '方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始',
  'tetris': '方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始',
  '2048': '方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始',
  'breakout': '方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始',
  'minesweeper': '方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始',
  'zhen-sha': 'A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始',
};

const SOURCE_HASHES = {
  'src/app/app.ts': { before: 'f4c5fa5041b0fea667ec375e9e37add22833db1bc3043c694ba996c76e9c411b', after: 'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de' },
  'src/core/gamepad.ts': { before: null, after: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c' },
  'src/share/gamepad-controls.ts': { before: null, after: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119' },
  'src/games/snake/snake-view.ts': { before: 'fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e', after: '19e54112f985127a52b641792b36fe3e40da261fa09d85c553a1ff2f0fc14772' },
  'src/games/tetris/tetris-view.ts': { before: '1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d', after: '2968a0ce5429d9a1f1dd1e3b79d16927caec5b734c86b8c88d675e9ea25f6772' },
  'src/games/2048/view.ts': { before: '157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5', after: '88a1ee591518443e5dc62941b402a171fbed1673f40467ebac5401518ecf20ae' },
  'src/games/breakout/view.ts': { before: 'f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339', after: 'ce5a5b96292516e9292030c6e3ef67594128469221cd43159b4ec029c30ee9d0' },
  'src/games/minesweeper/view.ts': { before: '998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add', after: 'e5df9d867ee55495a55bb7bef3969e0d59519d3142c24add63381eb86699fb0f' },
  'src/games/zhen-sha/zhen-sha-view.ts': { before: '2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e', after: '48d1a4b2d9531d5fa5ac235d3f3401b3e52bbaa9ac84fce9cf2f9c98353273ed' },
} as const satisfies Record<string, { before: string | null; after: string | null }>;

const READY_STATUS_TEXT: Record<GameId, string | null> = {
  snake: null,
  tetris: '待开始',
  '2048': '准备开始',
  breakout: '待开始',
  minesweeper: '待开始',
  'zhen-sha': '进行中',
};
const READY_OVERLAY_VISIBLE: Record<GameId, boolean> = {
  snake: true,
  tetris: true,
  '2048': true,
  breakout: true,
  minesweeper: false,
  'zhen-sha': false,
};
const VIEWPORTS: Record<
  ViewportName,
  { readonly kind: string; readonly width: number; readonly height: number; readonly dpr: number }
> = {
  'desktop-1440x1000': { kind: 'desktop', width: 1440, height: 1000, dpr: 1 },
  'mobile-320x640': { kind: 'touch-mobile', width: 320, height: 640, dpr: 2 },
};

const EXPECTED_SCENARIOS = [
  {
    kind: 'ready',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    gamepadCount: 1,
    url: '#/games/snake?debug=1&seed=37&food=11,10',
  },
  {
    kind: 'ready',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    gamepadCount: 1,
    url: '#/games/tetris?debug=1&seed=37',
  },
  {
    kind: 'ready',
    game: '2048',
    viewport: 'desktop-1440x1000',
    gamepadCount: 1,
    url: '#/games/2048?debug=1&seed=135&board=2%2C4%2C8%2C16%2F32%2C64%2C128%2C256%2F512%2C1024%2C2048%2C.%2F.%2C.%2C.%2C.',
  },
  {
    kind: 'ready',
    game: 'breakout',
    viewport: 'desktop-1440x1000',
    gamepadCount: 1,
    url: '#/games/breakout?debug=1&seed=99',
  },
  {
    kind: 'ready',
    game: 'minesweeper',
    viewport: 'desktop-1440x1000',
    gamepadCount: 1,
    url: '#/games/minesweeper?debug=1&seed=37',
  },
  {
    kind: 'ready',
    game: 'zhen-sha',
    viewport: 'desktop-1440x1000',
    gamepadCount: 1,
    url: '#/games/zhen-sha?debug=1&seed=37',
  },
  {
    kind: 'duel-entry',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    gamepadCount: 2,
    url: '#/games/snake?debug=1&seed=37&food=11,10',
  },
  {
    kind: 'duel-playing',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    gamepadCount: 2,
    url: '#/games/snake?debug=1&seed=37&food=11,10',
  },
  {
    kind: 'duel-entry',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    gamepadCount: 2,
    url: '#/games/tetris?debug=1&seed=37',
  },
  {
    kind: 'duel-playing',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    gamepadCount: 2,
    url: '#/games/tetris?debug=1&seed=37',
  },
  {
    kind: 'mobile-ready',
    game: 'snake',
    viewport: 'mobile-320x640',
    gamepadCount: 0,
    url: '#/games/snake?debug=1&seed=37&food=11,10',
  },
] as const satisfies readonly {
  readonly kind: Scenario;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly gamepadCount: number;
  readonly url: string;
}[];

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-snake-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1246,
    sha256: 'fd88c9a955a1e24191036299cf1125a8498f1a49d588cdea570c79a5b16c587b',
  },
  {
    file: 'before-tetris-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1445,
    sha256: 'be32e3649451a95b63bf769fd35c74da97b54581ce8dba87f61c7b43fa26cbf1',
  },
  {
    file: 'before-2048-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    game: '2048',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1203,
    sha256: '4d32bd625d6918b6240a8441730f70172f07eca420ef58e0ce6b5a3dbc971f88',
  },
  {
    file: 'before-breakout-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    game: 'breakout',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1280,
    sha256: 'd97e629c308b4f4f823cd1281ff533fce9f88808807a50733d5ed363fbf379b9',
  },
  {
    file: 'before-minesweeper-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    game: 'minesweeper',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 2104,
    sha256: '8dd4b2b2e4f0d1a11de1fcdcfffc74537193afd23778857beba1796ec73d9cb8',
  },
  {
    file: 'before-zhen-sha-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    game: 'zhen-sha',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1175,
    sha256: '4508a27e4869f78fa0e46be91faa72bb74dfb36108c8d018fb2f92478762ed74',
  },
  {
    file: 'before-snake-duel-entry-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'duel-entry',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1246,
    sha256: 'fd88c9a955a1e24191036299cf1125a8498f1a49d588cdea570c79a5b16c587b',
  },
  {
    file: 'before-snake-duel-playing-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'duel-playing',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1246,
    sha256: '3dd7c68af1929b4b15b4e25685531c9f0de31374de62b0836ab357949d6ddfa6',
  },
  {
    file: 'before-tetris-duel-entry-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'duel-entry',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1445,
    sha256: 'be32e3649451a95b63bf769fd35c74da97b54581ce8dba87f61c7b43fa26cbf1',
  },
  {
    file: 'before-tetris-duel-playing-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'duel-playing',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1445,
    sha256: 'fe64ac027c136cf60afc786fb6363c35d7eb31a5956349c57ba5b3509f41d55d',
  },
  {
    file: 'before-snake-ready-mobile-320x640.png',
    phase: 'before',
    scenario: 'mobile-ready',
    game: 'snake',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3728,
    sha256: 'c8a3dc5a27db07dba8c14ccd1b1368e8c74d845a5297715c7634caadc6946a4c',
  },
  {
    file: 'after-snake-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1297,
    sha256: '63dd8d406f3a9238e9d2a9b0f7f97e40ecb92a59ade8dc8cd176aa174915bcb1',
  },
  {
    file: 'after-tetris-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1496,
    sha256: 'b047b3c5c299fcef57e0cdf27bb123d1f3aa84d67d40ed7ff39bcf5dbc131ed2',
  },
  {
    file: 'after-2048-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    game: '2048',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1254,
    sha256: 'f162f64885afbb0848c05f6854ac924fad749e48b7cfa02318209963659b6739',
  },
  {
    file: 'after-breakout-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    game: 'breakout',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1331,
    sha256: '12771e812ce10f7a969dd9193a71dd96149e0387c96ec3235c0faceb83246c1d',
  },
  {
    file: 'after-minesweeper-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    game: 'minesweeper',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 2157,
    sha256: '7b564bce2b058abb6804841b6f1a5e1fb1f8001b5b786a4576edbf0915514925',
  },
  {
    file: 'after-zhen-sha-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    game: 'zhen-sha',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1225,
    sha256: 'a9d5c62b2a9bc09700e9d842dbd3948dc02a63e5e49486d166c3457a0fbfe657',
  },
  {
    file: 'after-snake-duel-entry-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'duel-entry',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1297,
    sha256: '63dd8d406f3a9238e9d2a9b0f7f97e40ecb92a59ade8dc8cd176aa174915bcb1',
  },
  {
    file: 'after-snake-duel-playing-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'duel-playing',
    game: 'snake',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1297,
    sha256: '3a529a0a1ed5a9195067a695a4d829d5af6870d09bd91641c4eb3c595bf4dcb4',
  },
  {
    file: 'after-tetris-duel-entry-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'duel-entry',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1496,
    sha256: 'b047b3c5c299fcef57e0cdf27bb123d1f3aa84d67d40ed7ff39bcf5dbc131ed2',
  },
  {
    file: 'after-tetris-duel-playing-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'duel-playing',
    game: 'tetris',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1496,
    sha256: '13a8eedc5cfb44c96c644f20e519e329ba8ceff1a3055b1762256d08ec9b8831',
  },
  {
    file: 'after-snake-ready-mobile-320x640.png',
    phase: 'after',
    scenario: 'mobile-ready',
    game: 'snake',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3728,
    sha256: 'c8a3dc5a27db07dba8c14ccd1b1368e8c74d845a5297715c7634caadc6946a4c',
  },
];

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface DuelPlayerState {
  readonly alive: boolean;
  readonly score: number;
  readonly snakeLength?: number;
  readonly head?: { readonly x: number; readonly y: number } | null;
  readonly lines?: number;
  readonly active?: boolean;
}

interface DuelState {
  readonly status: string;
  readonly winner: string | null;
  readonly player1: DuelPlayerState;
  readonly player2: DuelPlayerState;
}

interface ProbeState {
  readonly gameId: GameId;
  readonly gameRootPresent: boolean;
  readonly dataStatus: string | null;
  readonly statusText: string;
  readonly judgement: string;
  readonly overlay: {
    readonly present: boolean;
    readonly hidden: boolean | null;
    readonly visible: boolean;
  };
  readonly duelStart: {
    readonly present: boolean;
    readonly hidden: boolean | null;
    readonly visible: boolean;
    readonly text: string;
  };
  readonly duelHud: {
    readonly present: boolean;
    readonly hidden: boolean | null;
    readonly visible: boolean;
    readonly player1Label: string;
    readonly player2Label: string;
    readonly player1Score: string;
    readonly player2Score: string;
  };
  readonly duel: DuelState | null;
  readonly gamepadHints: readonly string[];
  readonly gamepadHintBox: Box | null;
  readonly gamepadHintVisible: boolean;
  readonly gamepadProbe: {
    readonly apiAvailable: boolean;
    readonly connectedPadCount: number;
    readonly connectedIndices: readonly number[];
    readonly firstPadMapping: string | null;
  };
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly fullPage: boolean;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly state: ProbeState;
  readonly assertions: readonly string[];
}

interface CaptureReport {
  readonly title: string;
  readonly issue: string;
  readonly subtask: string;
  readonly script: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: {
      readonly root: string;
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
      readonly srcSha256: string;
    };
    readonly after: {
      readonly root: string;
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
      readonly srcSha256: string;
    };
    readonly sources: typeof SOURCE_HASHES;
  };
  readonly environment: {
    readonly engine: string;
    readonly browserVersion: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly desktopDpr: number;
    readonly mobileDpr: number;
  };
  readonly clock: string;
  readonly scenarios: readonly {
    readonly kind: Scenario;
    readonly game: GameId;
    readonly viewport: ViewportName;
    readonly gamepadCount: number;
    readonly url: string;
  }[];
  readonly records: readonly CaptureRecord[];
}

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotIndex = readFileSync(SCREENSHOT_INDEX_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function sourceHashValues(): string[] {
  const values: string[] = [];
  for (const hashes of Object.values(SOURCE_HASHES)) {
    if (hashes.before !== null) {
      values.push(hashes.before);
    }
    values.push(hashes.after);
  }
  return values;
}

function expectedAssertionsFor(
  shot: Shot,
  pads: number,
  hasHint: boolean,
): string[] {
  const expected = [
    'png-width',
    'png-height',
    'game-root-present',
    'no-page-errors',
    'no-horizontal-overflow',
    'gamepad-api-available',
    'connected-gamepads',
    'gamepad-hint-count',
    hasHint ? 'gamepad-hint-copy' : 'gamepad-hint-absent',
  ];
  if (hasHint) {
    expected.push('gamepad-hint-visible');
  }
  if (pads > 0) {
    expected.push('first-pad-mapping');
  }
  if (
    shot.scenario === 'ready' ||
    shot.scenario === 'duel-entry' ||
    shot.scenario === 'mobile-ready'
  ) {
    if (shot.game === 'zhen-sha') {
      expected.push('game-initial-state', 'initial-overlay-hidden');
    } else {
      expected.push('game-ready-status', 'ready-overlay-visible');
      if (READY_STATUS_TEXT[shot.game] !== null) {
        expected.push('game-status-text');
      }
    }
  }
  if (shot.scenario === 'duel-entry') {
    expected.push('duel-entry-visible', 'duel-hud-hidden');
  }
  if (shot.scenario === 'duel-playing') {
    expected.push(
      'duel-running',
      'duel-two-players-alive',
      'duel-hud-visible',
      shot.game === 'snake'
        ? 'duel-snake-opening-state'
        : 'duel-tetris-opening-state',
    );
  }
  if (shot.scenario === 'mobile-ready') {
    expected.push('duel-entry-hidden-on-mobile');
  }
  return expected;
}

describe('evidence/plan-1878 evidence guard', () => {
  it('commits the capture script, report, README and exactly 22 PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence directory file list').toEqual(
      EXPECTED_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('pins both fixed trees, the captured source hashes and the recapture recipe', () => {
    expect(report.title).toBe('六款游戏手柄连接提示 Before / After 证据 (Issue #1878 / t2)');
    expect(report.issue).toBe('yeahdongcn-mk2/playground#1878');
    expect(report.subtask).toBe('t2');
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.clock).toBe(FIXED_CLOCK);
    expect(report.environment).toEqual({
      engine: 'chromium',
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      desktopDpr: 1,
      mobileDpr: 2,
    });
    expect(report.provenance).toEqual({
      before: {
        root: '.plan/plan-1878-before',
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
        srcSha256: BEFORE_SRC_SHA256,
      },
      after: {
        root: '.plan/plan-1878-after',
        commit: AFTER_COMMIT,
        short: AFTER_SHORT,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
        srcSha256: AFTER_SRC_SHA256,
      },
      sources: SOURCE_HASHES,
    });
    expect(report.records, 'capture row count').toHaveLength(SHOTS.length);
    expect(report.scenarios, 'unique scenario count').toHaveLength(SHOTS.length / 2);
    expect(report.scenarios, 'scenario URLs, games, viewports and pad counts').toEqual(
      EXPECTED_SCENARIOS,
    );
    expect(
      report.records.map((record) => record.name).sort(),
      'one report row per committed PNG',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      BEFORE_SRC_SHA256,
      AFTER_SRC_SHA256,
      CAPTURE_COMMAND,
      '.plan/plan-1878-before',
      '.plan/plan-1878-after',
      '22 张 PNG',
      'gamepad-hint',
      'navigator.getGamepads',
      '杀招将至 · 看准再点',
      '玩家 1',
      '玩家 2',
      '双人对战',
      ...Object.values(GAMEPAD_HINTS),
      ...SHOTS.map((shot) => shot.file),
      ...sourceHashValues(),
    ]) {
      expect(readme, `README documents ${expected}`).toContain(expected);
    }
    for (const viewport of Object.keys(VIEWPORTS)) {
      expect(readme, `README documents ${viewport}`).toContain(viewport);
    }
    for (const shot of SHOTS) {
      expect(readme, `README dimensions for ${shot.file}`).toContain(
        `\`${shot.file}\`（${shot.width}×${shot.height}）`,
      );
    }
    for (const expected of [
      'mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f',
      '156.0.8078.80',
    ]) {
      expect(readme, `README captures environment ${expected}`).toContain(expected);
    }
    for (const [file, hashes] of Object.entries(SOURCE_HASHES)) {
      const beforeCell =
        hashes.before === null
          ? '—（Before 无该文件）'
          : `\`${hashes.before}\``;
      const row = `| \`${file}\` | ${beforeCell} | \`${hashes.after}\` |`;
      expect(readme, `README provenance row: ${row}`).toContain(row);
    }
    for (const recipe of [
      'npm run deps:worktree',
      'mkdir -p .plan/plan-1878-before .plan/plan-1878-after',
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1878-before`,
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1878-after`,
      CAPTURE_COMMAND,
    ]) {
      expect(readme, `README recipe: ${recipe}`).toContain(recipe);
    }

    expect(captureSource).toContain(`BEFORE_COMMIT = '${BEFORE_COMMIT}'`);
    expect(captureSource).toContain(`AFTER_COMMIT = '${AFTER_COMMIT}'`);
    for (const hash of [
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      BEFORE_SRC_SHA256,
      AFTER_SRC_SHA256,
      ...sourceHashValues(),
      ...SHOTS.map((shot) => shot.sha256),
    ]) {
      expect(captureSource, `capture script pins ${hash}`).toContain(hash);
    }
    for (const expected of [
      'navigator.getGamepads',
      'gamepad-hint',
      'gamepad-hint-count',
      'snake-duel-start',
      'tetris-duel-start',
      'pauseCaptureClock',
      'page.clock.runFor',
      'page.addInitScript',
      'createDesktopContext',
      'createMobileContext',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'CAPTURE_TARGET_IDS.MOBILE',
      'captureManifestedScreenshot',
      'EXPECTED_SHA256',
    ]) {
      expect(captureSource, `capture script uses ${expected}`).toContain(expected);
    }

    const validateBefore = captureSource.indexOf(
      "assertPinnedSources(BEFORE_ROOT, 'before')",
    );
    const validateAfter = captureSource.indexOf(
      "assertPinnedSources(AFTER_ROOT, 'after')",
    );
    const buildBefore = captureSource.indexOf(
      "buildTree(resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT), 'before')",
    );
    expect(validateBefore, 'before tree validation is present').toBeGreaterThan(-1);
    expect(validateAfter, 'after tree validation is present').toBeGreaterThan(-1);
    expect(buildBefore, 'before build is present').toBeGreaterThan(-1);
    expect(validateBefore, 'before tree validated before build').toBeLessThan(buildBefore);
    expect(validateAfter, 'after tree validated before build').toBeLessThan(buildBefore);

    for (const game of GAME_IDS) {
      expect(gamepadHintFor(game), `shared ${game} hint copy`).toBe(
        GAMEPAD_HINTS[game],
      );
    }
  });

  it('records the expected Before/After hint, ready and duel state for every capture', () => {
    for (const shot of SHOTS) {
      const record = report.records.find((row) => row.name === shot.file);
      expect(record, `missing record for ${shot.file}`).toBeDefined();
      if (record === undefined) {
        continue;
      }
      const viewport = VIEWPORTS[shot.viewport];
      const game = shot.game;
      const pads =
        shot.scenario === 'mobile-ready' ? 0 : shot.scenario === 'ready' ? 1 : 2;
      const hasHint = shot.phase === 'after' && pads > 0;
      expect(record.phase).toBe(shot.phase);
      expect(record.scenario).toBe(shot.scenario);
      expect(record.game).toBe(game);
      expect(record.viewport).toBe(shot.viewport);
      expect(record.viewportPixels).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(record.dpr).toBe(viewport.dpr);
      expect(record.fullPage).toBe(true);
      expect(record.png).toEqual({ width: shot.width, height: shot.height });
      expect(record.sha256).toBe(shot.sha256);
      expect(record.bytes).toBe(
        readFileSync(join(EVIDENCE_DIR, shot.file)).length,
      );
      expect(record.assertions.length, 'assertions recorded').toBeGreaterThan(0);
      expect(
        new Set(record.assertions).size,
        `unique assertions for ${shot.file}`,
      ).toBe(record.assertions.length);
      expect(
        [...record.assertions].sort(),
        `exact assertion set for ${shot.file}`,
      ).toEqual([...expectedAssertionsFor(shot, pads, hasHint)].sort());

      const state = record.state;
      expect(state.gameId).toBe(game);
      expect(state.gameRootPresent).toBe(true);
      expect(state.overflow.scrollWidth).toBeLessThanOrEqual(
        state.overflow.clientWidth + 1,
      );
      expect(state.gamepadProbe.apiAvailable).toBe(true);
      expect(state.gamepadProbe.connectedPadCount).toBe(pads);
      expect(state.gamepadProbe.connectedIndices).toEqual(
        Array.from({ length: pads }, (_, index) => index),
      );
      expect(state.gamepadProbe.firstPadMapping).toBe(
        pads > 0 ? 'standard' : null,
      );
      expect(state.gamepadHints).toEqual(hasHint ? [GAMEPAD_HINTS[game]] : []);
      expect(state.gamepadHintVisible).toBe(hasHint);
      if (hasHint) {
        expect(state.gamepadHintBox, `hint box for ${shot.file}`).not.toBeNull();
        if (state.gamepadHintBox !== null) {
          expect(state.gamepadHintBox.width).toBeGreaterThan(0);
          expect(state.gamepadHintBox.height).toBeGreaterThan(0);
        }
        expect(record.assertions).toContain('gamepad-hint-copy');
        expect(record.assertions).toContain('gamepad-hint-visible');
      } else {
        expect(state.gamepadHintBox).toBeNull();
        expect(record.assertions).toContain('gamepad-hint-absent');
      }
      for (const required of [
        'png-width',
        'png-height',
        'game-root-present',
        'no-page-errors',
        'no-horizontal-overflow',
        'gamepad-api-available',
        'connected-gamepads',
        'gamepad-hint-count',
      ]) {
        expect(record.assertions, `${shot.file} asserts ${required}`).toContain(
          required,
        );
      }

      if (
        shot.scenario === 'ready' ||
        shot.scenario === 'duel-entry' ||
        shot.scenario === 'mobile-ready'
      ) {
        if (game === 'zhen-sha') {
          expect(state.dataStatus).toBe('playing');
          expect(state.statusText).toBe('进行中');
          expect(state.judgement).toBe('杀招将至 · 看准再点');
          expect(state.overlay.visible).toBe(false);
          expect(state.duelStart.present).toBe(false);
        } else {
          expect(state.dataStatus).toBe('ready');
          if (READY_STATUS_TEXT[game] !== null) {
            expect(state.statusText).toBe(READY_STATUS_TEXT[game]);
          }
          expect(state.overlay.visible).toBe(READY_OVERLAY_VISIBLE[game]);
        }
      }

      if (shot.scenario === 'duel-entry') {
        expect(state.duelStart.present).toBe(true);
        expect(state.duelStart.visible).toBe(true);
        expect(state.duelStart.text).toBe('双人对战');
        expect(state.duelHud.visible).toBe(false);
        expect(state.duel).toBeNull();
        expect(record.assertions).toContain('duel-entry-visible');
        expect(record.assertions).toContain('duel-hud-hidden');
      }

      if (shot.scenario === 'mobile-ready') {
        expect(state.duelStart.present).toBe(true);
        expect(state.duelStart.visible).toBe(false);
        expect(record.assertions).toContain('duel-entry-hidden-on-mobile');
      }

      if (shot.scenario === 'duel-playing') {
        expect(state.duel).not.toBeNull();
        expect(state.duel?.status).toBe('running');
        expect(state.duel?.winner).toBeNull();
        expect(state.duel?.player1.alive).toBe(true);
        expect(state.duel?.player2.alive).toBe(true);
        expect(state.duelHud.visible).toBe(true);
        expect(state.duelHud.player1Label).toBe('玩家 1');
        expect(state.duelHud.player2Label).toBe('玩家 2');
        expect(record.assertions).toContain('duel-running');
        expect(record.assertions).toContain('duel-two-players-alive');
        expect(record.assertions).toContain('duel-hud-visible');
        if (game === 'snake') {
          expect(state.duel?.player1.score).toBe(10);
          expect(state.duel?.player2.score).toBe(0);
          expect(state.duel?.player1.snakeLength).toBeGreaterThanOrEqual(4);
          expect(state.duel?.player2.snakeLength).toBe(3);
          expect(state.duel?.player1.head).toEqual({ x: 8, y: 10 });
          expect(state.duel?.player2.head).toEqual({ x: 11, y: 10 });
          expect(record.assertions).toContain('duel-snake-opening-state');
        } else {
          expect(state.duel?.player1.active).toBe(true);
          expect(state.duel?.player2.active).toBe(true);
          expect(state.duel?.player1.score).toBe(0);
          expect(state.duel?.player2.score).toBe(0);
          expect(state.duel?.player1.lines).toBe(0);
          expect(state.duel?.player2.lines).toBe(0);
          expect(record.assertions).toContain('duel-tetris-opening-state');
        }
      }
    }
  });

  it('keeps every committed PNG at its recorded dimensions and sha256', () => {
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
    }
  });

  it('registers the source index and leaves historical screenshot manifests untouched', () => {
    const start = screenshotIndex.indexOf(INDEX_HEADING);
    expect(
      start,
      `docs/screenshots/README.md missing heading ${INDEX_HEADING}`,
    ).toBeGreaterThanOrEqual(0);
    const rest = screenshotIndex.slice(start);
    const end = rest.indexOf('\n## ', 1);
    const section = end === -1 ? rest : rest.slice(0, end);
    for (const expected of [
      'https://github.com/yeahdongcn-mk2/playground/blob/main/evidence/plan-1878/README.md',
      '../../evidence/plan-1878/README.md',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-1878.test.ts',
      BEFORE_COMMIT,
      AFTER_COMMIT,
      BEFORE_SHORT,
      AFTER_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      'https://github.com/yeahdongcn-mk2/playground/blob/3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a/src/app/app.ts',
      'https://github.com/yeahdongcn-mk2/playground/blob/15546480dc67b4ac93cc57ed9211a50b7f0e6027/src/share/gamepad-controls.ts',
      'https://github.com/yeahdongcn-mk2/playground/blob/15546480dc67b4ac93cc57ed9211a50b7f0e6027/src/core/gamepad.ts',
      '22 张 PNG',
      '#1878',
      'gamepad-hint',
      'snake-duel-start',
      'tetris-duel-start',
      '玩家 1',
      '玩家 2',
    ]) {
      expect(section, `index section documents ${expected}`).toContain(expected);
    }
    expect(section, 'index must not use verify-url').not.toContain('verify-url');
    for (const manifest of [
      'capture-sha256-manifest.json',
      'capture-sha256-manifest-desktop.json',
      'capture-sha256-manifest-mobile.json',
    ]) {
      const manifestText = readFileSync(
        join(ROOT, 'docs', 'screenshots', manifest),
        'utf8',
      );
      expect(
        manifestText,
        `${manifest} must not record plan-1878 evidence`,
      ).not.toContain('plan-1878');
    }
    expect(
      readdirSync(join(ROOT, 'docs', 'screenshots')).filter((name) =>
        name.includes('plan-1878'),
      ),
      'no PNG copies in docs/screenshots',
    ).toEqual([]);
  });
});

interface CaptureScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * The capture script derives `CAPTURE_REPO_ROOT` from the imported
 * `scripts/lib/capture-env.mjs` location and reads fixed relative
 * `.plan/plan-1878-*` roots underneath it. Running the real script in a
 * temporary copy of the repo layout keeps the port-guard tests away from any
 * `.plan` product trees a developer may have prepared, so a port-guard
 * regression stops at the missing-tree check instead of starting builds or
 * overwriting the committed evidence.
 */
function createSandboxRepo(): { readonly sandbox: string; readonly script: string } {
  const sandbox = mkdtempSync(join(tmpdir(), 'plan-1878-port-guard-'));
  const script = join(sandbox, EVIDENCE_RELATIVE, 'capture.mjs');
  mkdirSync(dirname(script), { recursive: true });
  cpSync(SCRIPT_PATH, script);
  cpSync(join(ROOT, 'scripts', 'lib'), join(sandbox, 'scripts', 'lib'), {
    recursive: true,
  });
  symlinkSync(join(ROOT, 'node_modules'), join(sandbox, 'node_modules'), 'dir');
  return { sandbox, script };
}

function runCaptureScript(
  scriptPath: string,
  cwd: string,
  envOverrides: NodeJS.ProcessEnv = {},
): CaptureScriptResult {
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd,
    encoding: 'utf8',
    timeout: PORT_GUARD_SPAWN_TIMEOUT_MS,
    env: {
      ...process.env,
      PREVIEW_PORT: '',
      ...envOverrides,
    },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('evidence/plan-1878 preview port pair guard', () => {
  it(
    'rejects an overflowing PREVIEW_PORT pair before side effects and accepts 65534',
    () => {
      const { sandbox, script } = createSandboxRepo();
      try {
        const overflow = runCaptureScript(script, sandbox, {
          PREVIEW_PORT: '65535',
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('1..65535');
        expect(overflow.stderr).toContain('paired port 65536');
        expect(
          overflow.stderr,
          '端口校验必须先于 Before 树准备',
        ).not.toContain('missing before product tree');
        expect(
          overflow.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
        expect(overflow.stdout).not.toContain('Captured');
        expect(
          existsSync(join(sandbox, '.plan')),
          '端口校验失败时不能准备产品树',
        ).toBe(false);

        const highestAcceptable = runCaptureScript(script, sandbox, {
          PREVIEW_PORT: '65534',
        });
        expect(highestAcceptable.status).toBe(1);
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须通过端口校验',
        ).not.toContain('Invalid PREVIEW_PORT');
        // Reaching tree preparation proves the 65534/65535 pair passed the
        // port guard; the sandbox has no prepared tree, so the run stops
        // before any build or preview side effect.
        expect(highestAcceptable.stderr).toContain(
          'missing before product tree',
        );
        expect(highestAcceptable.stderr).toContain('.plan/plan-1878-before');
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
        expect(highestAcceptable.stdout).not.toContain('Captured');
        expect(
          existsSync(join(sandbox, '.plan')),
          '65534 路径在树准备失败后仍不能产生构建目录',
        ).toBe(false);
      } finally {
        rmSync(sandbox, { recursive: true, force: true });
      }

      expect(
        parsePreviewPortPair('65534', DEFAULT_PREVIEW_PORT),
        '共享配对解析必须把 65534 配对为 65535',
      ).toEqual({ port: 65534, pairedPort: 65535 });

      expect(captureSource, '必须复用共享配对端口解析').toMatch(
        /const \{\s*port: BEFORE_PORT,\s*pairedPort: AFTER_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(captureSource, '不能再用单端口解析后手动 +1').not.toContain(
        'parsePreviewPort(',
      );
      expect(captureSource).not.toContain('PORT + 1');
      expect(captureSource).not.toMatch(/\bPORT\b/);
      expect(captureSource).toContain('port: BEFORE_PORT,');
      expect(captureSource).toContain('port: AFTER_PORT,');

      // The pair guard must run before preparing, building or previewing
      // either tree.
      const parseAt = captureSource.indexOf('parsePreviewPortPair(');
      const prepareBeforeAt = captureSource.indexOf(
        "prepareTree(BEFORE_ROOT, 'before'",
      );
      const prepareAfterAt = captureSource.indexOf(
        "prepareTree(AFTER_ROOT, 'after'",
      );
      const buildBeforeAt = captureSource.indexOf(
        "buildTree(resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT), 'before')",
      );
      const buildAfterAt = captureSource.indexOf(
        "buildTree(resolve(CAPTURE_REPO_ROOT, AFTER_ROOT), 'after')",
      );
      const startBeforeAt = captureSource.indexOf(
        'startPreview(resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT)',
      );
      const startAfterAt = captureSource.indexOf(
        'startPreview(resolve(CAPTURE_REPO_ROOT, AFTER_ROOT)',
      );
      expect(parseAt, '必须调用配对端口解析器').toBeGreaterThanOrEqual(0);
      expect(prepareBeforeAt, '必须准备 Before 树').toBeGreaterThan(parseAt);
      expect(prepareAfterAt, '必须准备 After 树').toBeGreaterThan(
        prepareBeforeAt,
      );
      expect(buildBeforeAt, '必须构建 Before 树').toBeGreaterThan(
        prepareAfterAt,
      );
      expect(buildAfterAt, '必须构建 After 树').toBeGreaterThan(
        buildBeforeAt,
      );
      expect(startBeforeAt, '必须在端口校验后启动 Before 预览').toBeGreaterThan(
        buildAfterAt,
      );
      expect(startAfterAt, '必须在端口校验后启动 After 预览').toBeGreaterThan(
        startBeforeAt,
      );
    },
    PORT_GUARD_CASE_TIMEOUT_MS,
  );
});
