import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { PLAN_1570_CAPTURE_ENVIRONMENT } from '../../scripts/lib/plan-1570-shared.mjs';
import { digestProductTreeFiles } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the six-game keyboard-entry / operation-hint Before /
 * After evidence (Issue #1691 t2).
 *
 * The 24 PNGs are produced by `evidence/plan-1691/capture.mjs` inside the
 * fixed Playwright container from two git-archive product trees: Before is the
 * Issue baseline 9cd2abae (old per-game hint markup, no primary focus, no
 * keyboard legend for Minesweeper / Zhen Sha) and After is the final product
 * head 68926a49 (shared keyboard contract, READY focus and the completed hint
 * panels). This suite never runs the capture; it re-reads the committed bytes
 * and fails when the file list, PNG sizes, byte counts, sha256 values, report
 * provenance, README recapture recipe or the docs/screenshots source index
 * (immutable links) drifts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1691';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const BEFORE_MANIFEST_PATH = join(EVIDENCE_DIR, 'before-product-tree.json');
const AFTER_MANIFEST_PATH = join(EVIDENCE_DIR, 'after-product-tree.json');
const SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const ISSUE = 1691;
const SUBTASK = 't2';
const BEFORE_COMMIT = '9cd2abae4877eaff0b2b40a1585fc665993e63fc';
const BEFORE_SHORT = '9cd2abae';
const AFTER_COMMIT = '68926a49a4814ddd856f667cab54ca464493d34a';
const AFTER_SHORT = '68926a49';
const BEFORE_PRODUCT_TREE_SHA256 =
  'd927e82f1b83688af28e7995cf1b8c4085743e6512e022512c0e82934818492f';
const AFTER_PRODUCT_TREE_SHA256 =
  'd26fc7aa161737df546c03917cae33156cb53975b936a85fd58141ddce2e3258';
const BEFORE_FILE_COUNT = 165;
const AFTER_FILE_COUNT = 171;
const BEFORE_ROOT = '.plan/plan-1691-before';
const AFTER_ROOT = '.plan/plan-1691-after';
const PREVIEW_PORT = 4713;
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const SCREENSHOTS_INDEX_HEADING =
  '## 六款游戏键盘入口与操作提示 Before/After 来源（Issue #1691 / 子任务 t2）';
const EVIDENCE_README_LINK_PATH = 'evidence/plan-1691/README.md';
const GITHUB_BLOB_BASE = 'https://github.com/yeahdongcn-mk2/playground/blob/';

type Phase = 'before' | 'after';
type ViewportName = '1440x1000' | '320x640';
type GameId = '2048' | 'breakout' | 'minesweeper' | 'snake' | 'tetris' | 'zhen-sha';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  { file: 'after-2048-keyboard-1440x1000.png', phase: 'after', game: '2048', viewport: '1440x1000', width: 1440, height: 1000, bytes: 353809, sha256: 'f6e44a57c1291710d6f1f1ce7132612c59a916fe6a27fa01265cfe054afe2fcb' },
  { file: 'after-2048-keyboard-320x640.png', phase: 'after', game: '2048', viewport: '320x640', width: 320, height: 1663, bytes: 199940, sha256: '101140bd8ad54897de62813e7ecfb982edfe830d0b1e9a132c118043b680ad01' },
  { file: 'after-breakout-keyboard-1440x1000.png', phase: 'after', game: 'breakout', viewport: '1440x1000', width: 1440, height: 1000, bytes: 337602, sha256: '40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49' },
  { file: 'after-breakout-keyboard-320x640.png', phase: 'after', game: 'breakout', viewport: '320x640', width: 320, height: 1885, bytes: 217744, sha256: '6b243e78e976403b0543483bb9cec98feadfc148612f3533a285931d98a29f1a' },
  { file: 'after-minesweeper-keyboard-1440x1000.png', phase: 'after', game: 'minesweeper', viewport: '1440x1000', width: 1440, height: 1000, bytes: 270478, sha256: 'f83b9bb9745f16a0a40a127c0218f108e0788f7696a55db5a8e79f46a02854a3' },
  { file: 'after-minesweeper-keyboard-320x640.png', phase: 'after', game: 'minesweeper', viewport: '320x640', width: 320, height: 2528, bytes: 204335, sha256: '5a1613efc162dfc7a5a91378620124c627abe881ff0f4098177511f846de7182' },
  { file: 'after-snake-keyboard-1440x1000.png', phase: 'after', game: 'snake', viewport: '1440x1000', width: 1440, height: 1000, bytes: 374251, sha256: 'cf65804f378f79403c2f3fcca19143e3787d5f57966d52c125fa964a01b4cd3c' },
  { file: 'after-snake-keyboard-320x640.png', phase: 'after', game: 'snake', viewport: '320x640', width: 320, height: 1864, bytes: 189943, sha256: '3fc6b1a8b929b7862325be3c3085b70e94cce815f71d53ef158c6ce88a1451e6' },
  { file: 'after-tetris-keyboard-1440x1000.png', phase: 'after', game: 'tetris', viewport: '1440x1000', width: 1440, height: 1000, bytes: 319273, sha256: '6f1e5faff44b724b6ed8c0f15a215f322ac6fac0775765616759eb1312bcf318' },
  { file: 'after-tetris-keyboard-320x640.png', phase: 'after', game: 'tetris', viewport: '320x640', width: 320, height: 2134, bytes: 214364, sha256: 'f9dc3d10269f9520985df06b73fd588d61ffd58026376ffd56c40bba91508ce6' },
  { file: 'after-zhen-sha-keyboard-1440x1000.png', phase: 'after', game: 'zhen-sha', viewport: '1440x1000', width: 1440, height: 1000, bytes: 548522, sha256: 'ada74dcb2e0b82bf0c3dd2652eac2dbcd1ae41990736a38f8b5c7649d7d3ac47' },
  { file: 'after-zhen-sha-keyboard-320x640.png', phase: 'after', game: 'zhen-sha', viewport: '320x640', width: 320, height: 1844, bytes: 295876, sha256: 'b98ade997cad781952d2d37b84b37e88ce8cfa2299ddf9385fb0f04a6093220f' },
  { file: 'before-2048-keyboard-1440x1000.png', phase: 'before', game: '2048', viewport: '1440x1000', width: 1440, height: 1000, bytes: 381154, sha256: '7625863edc06c474d609c49cdd464b428ab74bdc099db408b2895b4529e54ada' },
  { file: 'before-2048-keyboard-320x640.png', phase: 'before', game: '2048', viewport: '320x640', width: 320, height: 1544, bytes: 194236, sha256: 'e1ec090248ee0196a0fa0d6996ff9f7d37bed9c2ac6dae517c8710cfdbf8330a' },
  { file: 'before-breakout-keyboard-1440x1000.png', phase: 'before', game: 'breakout', viewport: '1440x1000', width: 1440, height: 1000, bytes: 357622, sha256: '59d8d1bbf81a160cfdb2f56763eee8058c1284abfff31830fc9be730284ba5f1' },
  { file: 'before-breakout-keyboard-320x640.png', phase: 'before', game: 'breakout', viewport: '320x640', width: 320, height: 1826, bytes: 213598, sha256: 'b76452c023f3350254b3ec3aaf9b721583a6d7f92dd635402587e00d1edc26bc' },
  { file: 'before-minesweeper-keyboard-1440x1000.png', phase: 'before', game: 'minesweeper', viewport: '1440x1000', width: 1440, height: 1000, bytes: 263212, sha256: '052c91c5a0533587b33e5d94c6e78cdb42226af17e5f911244c3273f73027196' },
  { file: 'before-minesweeper-keyboard-320x640.png', phase: 'before', game: 'minesweeper', viewport: '320x640', width: 320, height: 1953, bytes: 175383, sha256: 'd6f5eb797f15bb00a86a5fb2ea270807daa54577c522eed5738af1bdad8a8dc3' },
  { file: 'before-snake-keyboard-1440x1000.png', phase: 'before', game: 'snake', viewport: '1440x1000', width: 1440, height: 1000, bytes: 372942, sha256: '0e4d83c5453a2636ba231a6019dfb34104c5e73f524b0ddd26e25748adf48f76' },
  { file: 'before-snake-keyboard-320x640.png', phase: 'before', game: 'snake', viewport: '320x640', width: 320, height: 1864, bytes: 188833, sha256: '01cf84faf5db0dddb2ca5bd8a651d31535220cdce31516eaf13f4f8b03672ad7' },
  { file: 'before-tetris-keyboard-1440x1000.png', phase: 'before', game: 'tetris', viewport: '1440x1000', width: 1440, height: 1000, bytes: 318315, sha256: 'c51b2525dd06ae9d596aafc206925c3464648adcff7494e7a2e2c49f6fad427e' },
  { file: 'before-tetris-keyboard-320x640.png', phase: 'before', game: 'tetris', viewport: '320x640', width: 320, height: 2134, bytes: 213055, sha256: '4c4bf171870858ddf1db24950108a9f6bf1604d0dd5e98dbe6dbe731dd356089' },
  { file: 'before-zhen-sha-keyboard-1440x1000.png', phase: 'before', game: 'zhen-sha', viewport: '1440x1000', width: 1440, height: 1000, bytes: 531927, sha256: 'c7c2b3ba75fa3e18e5b65fb51173959375008602cfa7ada425a8d7ef45c8e863' },
  { file: 'before-zhen-sha-keyboard-320x640.png', phase: 'before', game: 'zhen-sha', viewport: '320x640', width: 320, height: 1684, bytes: 273081, sha256: '49b7e832fc47904c236df433a7dc66184174cd7bbf7bb25dc4be8c0e2e779be6' },
];

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  'before-product-tree.json',
  'after-product-tree.json',
  ...SHOTS.map((shot) => shot.file),
].sort();

const GAME_IDS: readonly GameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];
const GAME_NAMES: Readonly<Record<GameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};
const GAME_VIEW_FILES: Readonly<Record<GameId, string>> = {
  snake: 'src/games/snake/snake-view.ts',
  tetris: 'src/games/tetris/tetris-view.ts',
  '2048': 'src/games/2048/view.ts',
  breakout: 'src/games/breakout/view.ts',
  minesweeper: 'src/games/minesweeper/view.ts',
  'zhen-sha': 'src/games/zhen-sha/zhen-sha-view.ts',
};
const SOURCE_FILES = [
  ...GAME_IDS.map((game) => GAME_VIEW_FILES[game]),
  'src/share/keyboard-controls.ts',
  'src/app/app.ts',
];
const SCENARIO_URLS: Readonly<Record<GameId, string>> = {
  snake: '#/games/snake?debug=1&food=11,10&seed=7&ticks=3',
  tetris: '#/games/tetris?debug=1&seed=424242&piece=T',
  '2048':
    '#/games/2048?debug=1&board=2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.&seed=135',
  breakout: '#/games/breakout?debug=1&seed=99&steps=0',
  minesweeper:
    '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
    '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8',
  'zhen-sha': '#/games/zhen-sha?debug=1',
};

const SNAKE_ROWS = [
  { keys: ['↑', '←', '↓', '→', 'W', 'A', 'S', 'D'], action: '转向' },
  { keys: ['空格', 'Enter'], action: '开始 / 暂停' },
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
  { keys: ['R'], action: '重新开始' },
];
const TETRIS_ROWS = [
  { keys: ['←', '→', 'A', 'D'], action: '左右移动' },
  { keys: ['↑', 'W'], action: '旋转' },
  { keys: ['↓', 'S'], action: '加速下落' },
  { keys: ['空格'], action: '硬降到底' },
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
  { keys: ['R'], action: '重新开始' },
];
const GAME_2048_BEFORE_ROWS = [
  { keys: ['↑', '↓', '←', '→', 'W', 'A', 'S', 'D'], action: '滑动并合并' },
  { keys: ['R'], action: '开始 / 重新开始' },
];
const GAME_2048_AFTER_ROWS = [
  ...GAME_2048_BEFORE_ROWS,
  { keys: ['空格', 'Enter'], action: '开始 / 继续' },
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
];
const BREAKOUT_BEFORE_ROWS = [
  { keys: ['←', '→', 'A', 'D'], action: '移动挡板' },
  { keys: ['空格', 'Enter'], action: '发球 / 继续' },
  { keys: ['R'], action: '重新开始' },
];
const BREAKOUT_AFTER_ROWS = [
  ...BREAKOUT_BEFORE_ROWS,
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
];
const MINESWEEPER_ARROW_ACTIONS =
  '棋盘焦点上移 / 棋盘焦点下移 / 棋盘焦点左移 / 棋盘焦点右移';
const MINESWEEPER_POINTER_ROWS = [
  { keys: [], action: '翻开格子' },
  { keys: [], action: '插旗 / 取消旗' },
  { keys: [], action: '轻点翻开 / 长按插旗' },
  { keys: [], action: '重开 / 返回大厅' },
];
const MINESWEEPER_KEYBOARD_ROWS = [
  { keys: ['↑', '↓', '←', '→'], action: MINESWEEPER_ARROW_ACTIONS },
  { keys: ['Enter', '空格'], action: '翻开当前格' },
  { keys: ['F'], action: '切换插旗' },
];
const MINESWEEPER_AFTER_ROWS = [
  ...MINESWEEPER_POINTER_ROWS,
  ...MINESWEEPER_KEYBOARD_ROWS,
];
const ZHEN_SHA_BEFORE_ROWS = [
  { keys: [], action: '格挡杀招' },
  { keys: [], action: '蓄起金棍' },
  { keys: [], action: '一棍击出' },
];
const ZHEN_SHA_AFTER_ROWS = [
  ...ZHEN_SHA_BEFORE_ROWS,
  { keys: ['空格', 'Enter'], action: '按下：格挡并开始蓄势' },
  { keys: ['空格', 'Enter'], action: '松开：蓄势后棍击，短按只格挡' },
];

const EXPECTED_ROWS: Readonly<
  Record<GameId, Readonly<Record<Phase, readonly { readonly keys: readonly string[]; readonly action: string }[]>>>
> = {
  snake: { before: SNAKE_ROWS, after: SNAKE_ROWS },
  tetris: { before: TETRIS_ROWS, after: TETRIS_ROWS },
  '2048': { before: GAME_2048_BEFORE_ROWS, after: GAME_2048_AFTER_ROWS },
  breakout: { before: BREAKOUT_BEFORE_ROWS, after: BREAKOUT_AFTER_ROWS },
  minesweeper: { before: MINESWEEPER_POINTER_ROWS, after: MINESWEEPER_AFTER_ROWS },
  'zhen-sha': { before: ZHEN_SHA_BEFORE_ROWS, after: ZHEN_SHA_AFTER_ROWS },
};

const EXPECTED_ABSENT_ACTIONS: Readonly<
  Record<GameId, Readonly<Record<Phase, readonly string[]>>>
> = {
  snake: { before: [], after: [] },
  tetris: { before: [], after: [] },
  '2048': {
    before: ['开始 / 继续', '暂停 / 继续'],
    after: [],
  },
  breakout: {
    before: ['暂停 / 继续'],
    after: [],
  },
  minesweeper: {
    before: [MINESWEEPER_ARROW_ACTIONS, '翻开当前格', '切换插旗'],
    after: [],
  },
  'zhen-sha': {
    before: ['按下：格挡并开始蓄势', '松开：蓄势后棍击，短按只格挡'],
    after: [],
  },
};

const SNAKE_KEYCAP_TEXTS = [
  '↑',
  '←',
  '↓',
  '→',
  'W',
  'A',
  'S',
  'D',
  '空格',
  'Enter',
  'P',
  'Esc',
  'R',
];
const SNAKE_KEYCAP_CODES = [
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
];
const TETRIS_KEYCAP_TEXTS = [
  '←',
  '→',
  'A',
  'D',
  '↑',
  'W',
  '↓',
  'S',
  '空格',
  'P',
  'Esc',
  'R',
];
const TETRIS_KEYCAP_CODES = [
  'ArrowLeft',
  'ArrowRight',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'KeyW',
  'ArrowDown',
  'KeyS',
  'Space',
  'KeyP',
  'Escape',
  'KeyR',
];
const GAME_2048_BEFORE_TEXTS = [
  '↑',
  '↓',
  '←',
  '→',
  'W',
  'A',
  'S',
  'D',
  'R',
];
const GAME_2048_AFTER_TEXTS = [
  '↑',
  '↓',
  '←',
  '→',
  'W',
  'A',
  'S',
  'D',
  '空格',
  'Enter',
  'P',
  'Esc',
  'R',
];
const GAME_2048_AFTER_CODES = [
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
];
const BREAKOUT_BEFORE_TEXTS = ['←', '→', 'A', 'D', '空格', 'Enter', 'R'];
const BREAKOUT_AFTER_TEXTS = ['←', '→', 'A', 'D', '空格', 'Enter', 'P', 'Esc', 'R'];
const BREAKOUT_AFTER_CODES = [
  'ArrowLeft',
  'ArrowRight',
  'KeyA',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
];
const MINESWEEPER_HELP_TEXTS = [
  '↑',
  '↓',
  '←',
  '→',
  'Enter',
  '空格',
  'F',
];
const MINESWEEPER_HELP_KEYCAP_TEXTS = [
  ...MINESWEEPER_HELP_TEXTS,
  ...MINESWEEPER_HELP_TEXTS,
  ...MINESWEEPER_HELP_TEXTS,
];
const ZHEN_SHA_AFTER_TEXTS = ['空格', 'Enter', '空格', 'Enter'];

const EXPECTED_KEYBOARD: Readonly<
  Record<GameId, Readonly<Record<Phase, { readonly texts: readonly string[]; readonly codes: readonly string[] }>>>
> = {
  snake: {
    before: { texts: SNAKE_KEYCAP_TEXTS, codes: [] },
    after: { texts: SNAKE_KEYCAP_TEXTS, codes: SNAKE_KEYCAP_CODES },
  },
  tetris: {
    before: { texts: TETRIS_KEYCAP_TEXTS, codes: [] },
    after: { texts: TETRIS_KEYCAP_TEXTS, codes: TETRIS_KEYCAP_CODES },
  },
  '2048': {
    before: { texts: GAME_2048_BEFORE_TEXTS, codes: [] },
    after: { texts: GAME_2048_AFTER_TEXTS, codes: GAME_2048_AFTER_CODES },
  },
  breakout: {
    before: { texts: BREAKOUT_BEFORE_TEXTS, codes: [] },
    after: { texts: BREAKOUT_AFTER_TEXTS, codes: BREAKOUT_AFTER_CODES },
  },
  minesweeper: {
    before: { texts: [], codes: [] },
    after: { texts: MINESWEEPER_HELP_KEYCAP_TEXTS, codes: [] },
  },
  'zhen-sha': {
    before: { texts: [], codes: [] },
    after: { texts: ZHEN_SHA_AFTER_TEXTS, codes: [] },
  },
};

const EXPECTED_PANEL_HEADINGS: Readonly<Record<GameId, Readonly<Record<Phase, string>>>> = {
  snake: { before: '操作', after: '操作' },
  tetris: { before: '操作', after: '操作' },
  '2048': { before: '操作', after: '操作' },
  breakout: { before: '操作', after: '操作' },
  minesweeper: { before: '操作', after: '操作' },
  'zhen-sha': { before: '三种手势', after: '手势与键位' },
};

const CLASSIC_GAMES: readonly GameId[] = ['snake', 'tetris', '2048', 'breakout'];

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface ProbeRow {
  readonly keys: readonly string[];
  readonly codes: readonly (string | null)[];
  readonly action: string;
}

interface Probe {
  readonly hash: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly document: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollHeight: number;
  };
  readonly environment: {
    readonly prefersDark: boolean;
    readonly prefersReducedMotion: boolean;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly status: string | null;
  readonly panelPresent: boolean;
  readonly panelHeading: string;
  readonly panelRect: Rect | null;
  readonly controlsCardRect: Rect | null;
  readonly panelRows: readonly ProbeRow[];
  readonly kbdTexts: readonly string[];
  readonly kbdCodes: readonly string[];
  readonly keyboardHelpIds: readonly string[];
  readonly gestureHintsLabel: string | null;
  readonly overlayTitle: string;
  readonly overlayHidden: boolean | null;
  readonly primary: { readonly text: string; readonly disabled: boolean } | null;
  readonly primaryFocused: boolean;
  readonly focused: {
    readonly tag: string;
    readonly testId: string | null;
    readonly className: string;
    readonly visible: boolean;
    readonly focusVisible: boolean;
    readonly hiddenAncestor: boolean;
  };
  readonly runSaveKeys: readonly string[];
  readonly storageKeys: readonly string[];
}

interface CaptureRow {
  readonly phase: Phase;
  readonly game: GameId;
  readonly viewport: ViewportName;
  readonly file: string;
  readonly fileName: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly fullPage: boolean;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly probe: Probe;
  readonly assertions: readonly string[];
}

interface Provenance {
  readonly root: string;
  readonly commit: string;
  readonly short: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
  readonly sources: Readonly<Record<string, string | null>>;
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
  readonly provenance: { readonly before: Provenance; readonly after: Provenance };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: string;
    readonly platform: string;
    readonly expectedPlatform: string;
    readonly imageRepository: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly clock: string;
  readonly viewports: readonly {
    readonly name: ViewportName;
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
    readonly fullPage: boolean;
  }[];
  readonly scenarios: readonly {
    readonly game: GameId;
    readonly name: string;
    readonly url: string;
    readonly steps: readonly string[];
    readonly viewports: readonly ViewportName[];
    readonly saveState: string;
  }[];
  readonly captures: readonly CaptureRow[];
  readonly assertions: {
    readonly before: Readonly<Record<string, readonly string[]>>;
    readonly after: Readonly<Record<string, readonly string[]>>;
  };
}

interface ProductTreeManifest {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly files: Readonly<Record<string, string>>;
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const beforeManifest = JSON.parse(
  readFileSync(BEFORE_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const afterManifest = JSON.parse(
  readFileSync(AFTER_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsReadme = readFileSync(SCREENSHOTS_README_PATH, 'utf8');

function pngSize(bytes: Buffer): { readonly width: number; readonly height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function rowFor(shot: Shot): CaptureRow {
  const row = report.captures.find(
    (candidate) =>
      candidate.game === shot.game &&
      candidate.phase === shot.phase &&
      candidate.viewport === shot.viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row: ${shot.phase} ${shot.game} ${shot.viewport}`);
  }
  return row;
}

function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

function hasPanelRow(
  row: ProbeRow,
  expected: { readonly keys: readonly string[]; readonly action: string },
): boolean {
  return (
    JSON.stringify(row.keys) === JSON.stringify(expected.keys) &&
    row.action === expected.action
  );
}

const screenshotSection = section(screenshotsReadme, SCREENSHOTS_INDEX_HEADING);

describe('evidence/plan-1691 six-game keyboard-entry evidence guard', () => {
  it('commits README, capture script, report, both manifests and exactly 24 PNGs', () => {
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
    expect(SHOTS).toHaveLength(24);
    expect(new Set(SHOTS.map((shot) => shot.file)).size).toBe(24);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.png')),
      'PNG count',
    ).toHaveLength(24);
    expect(readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.json')).sort()).toEqual(
      ['after-product-tree.json', 'before-product-tree.json', 'capture-report.json'].sort(),
    );
  });

  it('keeps every committed PNG at the recorded size with the recorded sha256', () => {
    expect(report.captures, 'capture row count').toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} byte size`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      const row = rowFor(shot);
      expect(row.file).toBe(`${EVIDENCE_RELATIVE}/${shot.file}`);
      expect(row.fileName).toBe(shot.file);
      expect(row.phase).toBe(shot.phase);
      expect(row.game).toBe(shot.game);
      expect(row.viewport).toBe(shot.viewport);
      expect(row.width).toBe(shot.width);
      expect(row.height).toBe(shot.height);
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.dpr).toBe(1);
      expect(row.viewportPixels.width).toBe(shot.viewport === '1440x1000' ? 1440 : 320);
      expect(row.viewportPixels.height).toBe(shot.viewport === '1440x1000' ? 1000 : 640);
      if (shot.viewport === '1440x1000') {
        expect(row.fullPage).toBe(false);
        expect(shot.width).toBe(1440);
        expect(shot.height).toBe(1000);
      } else {
        expect(row.fullPage).toBe(true);
        expect(shot.width).toBe(320);
        expect(shot.height).toBeGreaterThanOrEqual(640);
      }
    }
    expect(
      report.captures.map((row) => row.fileName).sort(),
      'capture rows match the committed PNG file set',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
  });

  it('pins the Before baseline and the current After product tree in the report', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(ISSUE);
    expect(report.subtask).toBe(SUBTASK);
    expect(report.title).toContain('键盘');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.clock).toBe(FIXED_CLOCK);
    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: '1',
      platform: 'linux/amd64',
      expectedPlatform: 'linux/amd64',
      imageRepository: 'mcr.microsoft.com/playwright',
      imageTag: 'v1.64.1-noble',
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(PLAN_1570_CAPTURE_ENVIRONMENT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000, dpr: 1, fullPage: false },
      { name: '320x640', width: 320, height: 640, dpr: 1, fullPage: true },
    ]);
    expect(report.scenarios.map((scenario) => scenario.game)).toEqual(GAME_IDS);
    for (const game of GAME_IDS) {
      const scenario = report.scenarios.find((candidate) => candidate.game === game);
      expect(scenario, `scenario ${game}`).toBeDefined();
      expect(scenario?.name).toBe(GAME_NAMES[game]);
      expect(scenario?.url).toBe(SCENARIO_URLS[game]);
      expect(scenario?.viewports).toEqual(['1440x1000', '320x640']);
      expect(scenario?.steps.length, `${game} steps`).toBeGreaterThanOrEqual(4);
      expect(scenario?.saveState).toContain('fresh');
    }

    const expectedProvenance = [
      [report.provenance.before, BEFORE_ROOT, BEFORE_COMMIT, BEFORE_SHORT],
      [report.provenance.after, AFTER_ROOT, AFTER_COMMIT, AFTER_SHORT],
    ] as const;
    for (const [provenance, root, commit, short] of expectedProvenance) {
      expect(provenance.root).toBe(root);
      expect(provenance.commit).toBe(commit);
      expect(provenance.short).toBe(short);
      expect(provenance.manifest).toBe(
        commit === BEFORE_COMMIT ? 'before-product-tree.json' : 'after-product-tree.json',
      );
      expect(Object.keys(provenance.sources)).toEqual(SOURCE_FILES);
    }
    expect(report.provenance.before).toMatchObject({
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });

    for (const [manifest, commit, digest, count] of [
      [beforeManifest, BEFORE_COMMIT, BEFORE_PRODUCT_TREE_SHA256, BEFORE_FILE_COUNT],
      [afterManifest, AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256, AFTER_FILE_COUNT],
    ] as const) {
      expect(manifest.commit).toBe(commit);
      expect(manifest.productTreeSha256).toBe(digest);
      expect(manifest.fileCount).toBe(count);
      expect(Object.keys(manifest.files)).toHaveLength(count);
      expect(digestProductTreeFiles(manifest.files)).toBe(digest);
    }
    for (const file of SOURCE_FILES) {
      const beforeHash = report.provenance.before.sources[file] ?? null;
      const afterHash = report.provenance.after.sources[file] ?? null;
      expect(beforeHash, `before source ${file}`).toBe(beforeManifest.files[file] ?? null);
      expect(afterHash, `after source ${file}`).toBe(afterManifest.files[file] ?? null);
    }
    expect(report.provenance.before.sources['src/share/keyboard-controls.ts']).toBeNull();
    expect(beforeManifest.files['src/share/keyboard-controls.ts']).toBeUndefined();
    expect(report.provenance.after.sources['src/share/keyboard-controls.ts']).toMatch(
      /^[0-9a-f]{64}$/,
    );
    expect(afterManifest.files['src/share/keyboard-controls.ts']).toMatch(/^[0-9a-f]{64}$/);
    for (const file of [...GAME_IDS.map((game) => GAME_VIEW_FILES[game]), 'src/app/app.ts']) {
      expect(
        report.provenance.before.sources[file],
        `${file} differs between Before and After`,
      ).not.toBe(report.provenance.after.sources[file]);
    }
  });

  it('records the asserted keyboard hints, primary focus and fresh save state', () => {
    expect(Object.keys(report.assertions.before)).toHaveLength(12);
    expect(Object.keys(report.assertions.after)).toHaveLength(12);
    for (const row of report.captures) {
      const key = `${row.game} ${row.viewport}`;
      const expectedAssertions = report.assertions[row.phase][key];
      expect(expectedAssertions, `report assertion list ${row.phase} ${key}`).toBeDefined();
      expect(row.assertions, `${row.phase} ${key} assertions`).toEqual(expectedAssertions);
      for (const assertion of [
        'no-console-or-page-errors',
        'viewport-matches',
        'scenario-hash',
        'dark-reduced-motion',
        'locale-timezone',
        'no-horizontal-scroll',
        'game-status',
        'panel-present',
        'panel-heading',
        'kbd-texts',
        'kbd-codes',
        'keyboard-help-ids',
        'no-run-save',
        'focused-visible',
        'primary-focus',
        'png-width',
        'controls-panel-in-capture',
      ]) {
        expect(row.assertions, `${row.phase} ${key} ${assertion}`).toContain(assertion);
      }

      const probe = row.probe;
      expect(probe.hash).toBe(SCENARIO_URLS[row.game]);
      expect(probe.viewport).toEqual(row.viewportPixels);
      expect(probe.document.scrollWidth).toBeLessThanOrEqual(probe.document.clientWidth);
      expect(probe.environment).toEqual({
        prefersDark: true,
        prefersReducedMotion: true,
        locale: 'zh-CN',
        timezone: 'UTC',
      });
      expect(probe.status).toBe(row.game === 'zhen-sha' ? 'playing' : 'ready');
      expect(probe.panelPresent).toBe(true);
      expect(probe.panelHeading).toBe(EXPECTED_PANEL_HEADINGS[row.game][row.phase]);
      expect(probe.panelRect).not.toBeNull();
      expect(probe.controlsCardRect).not.toBeNull();
      expect(probe.controlsCardRect?.width ?? 0).toBeGreaterThan(0);
      expect(probe.controlsCardRect?.height ?? 0).toBeGreaterThan(0);
      expect(probe.controlsCardRect?.x ?? -1).toBeGreaterThanOrEqual(-0.5);
      expect(probe.controlsCardRect?.right ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
        row.width + 0.5,
      );
      expect(probe.controlsCardRect?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
        row.height + 0.5,
      );

      expect(probe.kbdTexts).toEqual(EXPECTED_KEYBOARD[row.game][row.phase].texts);
      expect(probe.kbdCodes).toEqual(EXPECTED_KEYBOARD[row.game][row.phase].codes);
      for (const required of EXPECTED_ROWS[row.game][row.phase]) {
        expect(
          probe.panelRows.some((row) => hasPanelRow(row, required)),
          `${row.phase} ${row.game} ${row.viewport} row ${required.action}`,
        ).toBe(true);
      }
      for (const action of EXPECTED_ABSENT_ACTIONS[row.game][row.phase]) {
        expect(
          probe.panelRows.some((candidate) => candidate.action === action),
          `${row.phase} ${row.game} ${row.viewport} absent ${action}`,
        ).toBe(false);
      }

      expect(probe.runSaveKeys).toEqual([]);
      expect(probe.storageKeys).toEqual([`playground:v1:${row.game}.lastPlayed`]);
      expect(probe.focused.visible).toBe(true);
      expect(probe.focused.hiddenAncestor).toBe(false);
      expect(probe.primaryFocused).toBe(
        row.phase === 'after' && CLASSIC_GAMES.includes(row.game),
      );
      if (CLASSIC_GAMES.includes(row.game)) {
        expect(probe.primary).toEqual({ text: '开始游戏', disabled: false });
        expect(probe.overlayHidden).toBe(false);
        expect(probe.overlayTitle.length).toBeGreaterThan(0);
        if (row.phase === 'before') {
          expect(probe.focused.tag).toBe('main');
        } else {
          expect(probe.focused.tag).toBe('button');
          expect(probe.focused.focusVisible).toBe(true);
          expect(row.assertions).toContain('primary-focus-visible');
        }
      } else {
        expect(probe.primary).toBeNull();
        expect(probe.overlayHidden).toBe(true);
        expect(probe.focused.tag).toBe('main');
        expect(row.assertions).not.toContain('primary-focus-visible');
      }

      if (row.game === 'minesweeper') {
        expect(probe.keyboardHelpIds).toEqual(
          row.phase === 'after'
            ? ['keyboard-help-controls', 'keyboard-help-difficulty', 'keyboard-help-scores']
            : [],
        );
      } else {
        expect(probe.keyboardHelpIds).toEqual([]);
      }
      if (row.game === 'zhen-sha') {
        expect(probe.gestureHintsLabel).toBe(
          row.phase === 'after' ? '手势与键盘键位' : '三种手势',
        );
      }
      if (row.viewport === '1440x1000') {
        expect(row.assertions).toContain('png-height');
      } else {
        expect(row.assertions).toContain('full-page-height-covers-viewport');
        expect(row.assertions).toContain('full-page-height-covers-document');
      }
    }
  });

  it('documents the same scene, theme, save state and recapture recipe', () => {
    expect(readme).toContain('不是');
    expect(readme).toContain('mockup');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(BEFORE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(String(BEFORE_FILE_COUNT));
    expect(readme).toContain(String(AFTER_FILE_COUNT));
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain(`git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`);
    expect(readme).toContain(`git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`);
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain('dark');
    expect(readme).toContain('reducedMotion');
    expect(readme).toContain('reduce');
    expect(readme).toContain('zh-CN');
    expect(readme).toContain('UTC');
    expect(readme).toContain(FIXED_CLOCK);
    expect(readme).toContain('真实 Chromium');
    expect(readme).toContain('## 文件清单与 sha256');
    expect(readme).toContain('### Before（`9cd2abae`）');
    expect(readme).toContain('### After（`68926a49`）');
    expect(readme).not.toContain('git rev-parse HEAD');
    expect(readme).not.toContain('blob/agent/');
    expect(readme).not.toContain('verify-url');
    for (const game of GAME_IDS) {
      expect(readme, `README scenario ${game}`).toContain(SCENARIO_URLS[game]);
    }
    for (const shot of SHOTS) {
      expect(readme, `README lists ${shot.file}`).toContain(shot.file);
      expect(readme, `README sha256 for ${shot.file}`).toContain(shot.sha256);
      expect(readme, `README bytes for ${shot.file}`).toContain(String(shot.bytes));
    }
    const commandIndex = readme.indexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    expect(readme.lastIndexOf('npm run deps:worktree', commandIndex)).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    for (const match of readme.matchAll(/\]\((\.\/[^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      const path = target.split('#')[0] ?? '';
      expect(existsSync(resolve(EVIDENCE_DIR, path)), `README link ${target}`).toBe(true);
    }
    for (const match of readme.matchAll(
      /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/\s)]+)/g,
    )) {
      const ref = match[1];
      expect(
        ref === 'main' || /^[0-9a-f]{40}$/.test(ref ?? ''),
        `README github ref must be main or a commit SHA, got ${ref}`,
      ).toBe(true);
    }
  });

  it('keeps the capture script pinned to both fixed trees and the container entry', () => {
    expect(captureSource).toContain(`const SCRIPT_NAME = '${SCRIPT_NAME}';`);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(`const BEFORE_ROOT = '${BEFORE_ROOT}';`);
    expect(captureSource).toContain(`const AFTER_ROOT = '${AFTER_ROOT}';`);
    expect(captureSource).toContain(`const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`);
    expect(captureSource).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(captureSource).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(captureSource).toContain(SCENARIO_URLS.snake);
    expect(captureSource).toContain(SCENARIO_URLS.tetris);
    expect(captureSource).toContain(SCENARIO_URLS['2048']);
    expect(captureSource).toContain(SCENARIO_URLS.breakout);
    expect(captureSource).toContain(
      '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1',
    );
    expect(captureSource).toContain(
      '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8',
    );
    expect(captureSource).toContain(SCENARIO_URLS['zhen-sha']);
    expect(captureSource).toContain('scripts/lib/plan-1570-evidence.mjs');
    expect(captureSource).toContain('scripts/lib/plan-1570-probe.mjs');
    expect(captureSource).toContain('scripts/lib/plan-1570-shared.mjs');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_SETTINGS');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_ENVIRONMENT');
    expect(captureSource).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(captureSource).toContain('assertAllDeclaredCaptureTargets');
    expect(captureSource).toContain('isPrintCaptureTargetsRequested');
    expect(captureSource).toContain('printCaptureTargets');
    expect(captureSource).not.toContain('verify-url');
    for (const localName of [
      'SCHEME',
      'LOCALE',
      'TIMEZONE',
      'REDUCED_MOTION',
      'CAPTURE_SETTINGS',
    ]) {
      expect(captureSource, `local ${localName} declaration`).not.toMatch(
        new RegExp(`\\b(?:const|let|var)\\s+${localName}\\b`),
      );
    }
    expect(captureSource).not.toMatch(/['"](?:dark|reduce|zh-CN|UTC)['"]/);
  });

  it('declares one desktop container target and its fixed preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  }, 60_000);

  it('indexes the evidence from docs/screenshots with immutable links', () => {
    expect(screenshotSection).toContain(ISSUE.toString());
    expect(screenshotSection).toContain(CAPTURE_COMMAND);
    expect(screenshotSection).toContain(BEFORE_COMMIT);
    expect(screenshotSection).toContain(AFTER_COMMIT);
    expect(screenshotSection).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain(`${BEFORE_FILE_COUNT} 个文件`);
    expect(screenshotSection).toContain(`${AFTER_FILE_COUNT} 个文件`);
    expect(screenshotSection).toContain('evidence/plan-1691');
    expect(screenshotSection).toContain('tests/unit/evidence-plan-1691.test.ts');
    expect(screenshotSection).toContain('24 张 PNG');
    expect(screenshotSection).not.toContain('.png');
    expect(screenshotSection).not.toMatch(/^\|/m);
    const relativeEvidenceLink = '](../../evidence/plan-1691/README.md)';
    expect(screenshotSection).toContain(relativeEvidenceLink);
    expect(
      existsSync(resolve(dirname(SCREENSHOTS_README_PATH), '../../evidence/plan-1691/README.md')),
      'relative evidence link resolves',
    ).toBe(true);
    const githubLinks = [
      ...screenshotSection.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/\s)]+)\/([^\s)]+)/g,
      ),
    ];
    expect(githubLinks.length, 'pinned GitHub links in index section').toBeGreaterThan(0);
    for (const match of githubLinks) {
      const ref = match[1] ?? '';
      const path = match[2] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{40}$/.test(ref),
        `index link ref must be main or a commit SHA, got ${ref}`,
      ).toBe(true);
      expect(path.length, `index link path ${match[0]}`).toBeGreaterThan(0);
    }
    expect(screenshotSection).not.toContain('blob/agent/');
    expect(
      githubLinks.some(
        (match) =>
          match[2] === EVIDENCE_README_LINK_PATH &&
          (match[1] === 'main' || /^[0-9a-f]{40}$/.test(match[1] ?? '')),
      ),
      'index section pins the evidence README link to an immutable revision',
    ).toBe(true);
    for (const path of [
      'src/games/snake/snake-view.ts',
      'src/games/2048/view.ts',
      'src/games/minesweeper/view.ts',
      'src/games/zhen-sha/zhen-sha-view.ts',
    ]) {
      expect(
        screenshotSection,
        `index section pins Before ${path}`,
      ).toContain(`${GITHUB_BLOB_BASE}${BEFORE_COMMIT}/${path}`);
      expect(
        screenshotSection,
        `index section pins After ${path}`,
      ).toContain(`${GITHUB_BLOB_BASE}${AFTER_COMMIT}/${path}`);
    }
    expect(screenshotSection).toContain(
      `${GITHUB_BLOB_BASE}${AFTER_COMMIT}/src/share/keyboard-controls.ts`,
    );
    expect(screenshotSection).not.toContain(
      `${GITHUB_BLOB_BASE}${BEFORE_COMMIT}/src/share/keyboard-controls.ts`,
    );
  });
});
