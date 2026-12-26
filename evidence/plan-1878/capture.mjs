#!/usr/bin/env node
/**
 * Six-game gamepad connection hint Before / After evidence (Issue #1878 / t2).
 *
 * - before: this task's baseline `main` 3c2316d8. The tree has no shared
 *   gamepad runtime or gamepad hint at all: connecting a standard controller
 *   still renders no `data-testid="gamepad-hint"` on any of the six games.
 * - after: the product commit 15546480 (all six games wired to the shared
 *   gamepad runtime; the later docs-only sync commits do not change `src/`).
 *   With a standard controller connected, every game renders exactly one
 *   `gamepad-hint`; Snake and Tetris map two controllers to player 1 and
 *   player 2 in their two-player duel modes.
 *
 * Both trees are prepared from fixed `git archive` snapshots on the host and
 * pinned by their aggregate product-tree sha256 (and the per-source hashes in
 * `provenance.sources`) before any Vite build runs. Real Chromium in the fixed
 * Playwright container then screenshots the same scenes on both trees:
 *
 * - desktop 1440x1000 READY / initial state of all six games with one standard
 *   gamepad connected (Before no hint / After one hint);
 * - desktop 1440x1000 Snake and Tetris duel entry and running duel with two
 *   standard gamepads connected (Before no hint / After hint plus the two
 *   player seats);
 * - mobile 320x640 Snake READY with no controller connected (no hint in either
 *   phase, no horizontal overflow).
 *
 * Every screenshot is a real production build served by `vite preview`, not a
 * mockup. Prepare the archive trees on the host (the container cannot see
 * `.git`):
 *
 *   mkdir -p .plan/plan-1878-before .plan/plan-1878-after
 *   git archive 3c2316d8 | tar -x -C .plan/plan-1878-before
 *   git archive 15546480 | tar -x -C .plan/plan-1878-after
 *
 * Then run through the fixed container entry:
 *
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1878/capture.mjs
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  MANIFEST_CAPTURE_ATTEMPTS,
  assertAllDeclaredCaptureTargets,
  captureManifestedScreenshot,
  captureScreenshot,
  captureStableBytes,
  closeCaptureBrowser,
  createDesktopContext,
  createMobileContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPortPair,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  attachPageErrorCollectors,
  buildTree,
  check,
  createAssertionRecorder,
  pauseCaptureClock,
  prepareTree,
  screenshotSize,
  startPreview,
  stopPreview,
  writeReportAtomically,
} from '../../scripts/lib/plan-1570-evidence.mjs';
import { PLAN_1570_CAPTURE_SETTINGS } from '../../scripts/lib/plan-1570-shared.mjs';
import {
  computeProductTreeDigest,
  digestProductTreeFiles,
} from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1878/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1878';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1878-captures';
const BEFORE_ROOT = '.plan/plan-1878-before';
const AFTER_ROOT = '.plan/plan-1878-after';
const DEFAULT_PREVIEW_PORT = 4880;

const BEFORE_COMMIT = '3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a';
const AFTER_COMMIT = '15546480dc67b4ac93cc57ed9211a50b7f0e6027';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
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

const SOURCE_HASHES = Object.freeze({
  'src/app/app.ts': {
    before:
      'f4c5fa5041b0fea667ec375e9e37add22833db1bc3043c694ba996c76e9c411b',
    after:
      'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de',
  },
  'src/core/gamepad.ts': { before: null, after: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c' },
  'src/share/gamepad-controls.ts': {
    before: null,
    after: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  },
  'src/games/snake/snake-view.ts': {
    before:
      'fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e',
    after:
      '19e54112f985127a52b641792b36fe3e40da261fa09d85c553a1ff2f0fc14772',
  },
  'src/games/tetris/tetris-view.ts': {
    before:
      '1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d',
    after:
      '2968a0ce5429d9a1f1dd1e3b79d16927caec5b734c86b8c88d675e9ea25f6772',
  },
  'src/games/2048/view.ts': {
    before:
      '157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5',
    after:
      '88a1ee591518443e5dc62941b402a171fbed1673f40467ebac5401518ecf20ae',
  },
  'src/games/breakout/view.ts': {
    before:
      'f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339',
    after:
      'ce5a5b96292516e9292030c6e3ef67594128469221cd43159b4ec029c30ee9d0',
  },
  'src/games/minesweeper/view.ts': {
    before:
      '998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add',
    after:
      'e5df9d867ee55495a55bb7bef3969e0d59519d3142c24add63381eb86699fb0f',
  },
  'src/games/zhen-sha/zhen-sha-view.ts': {
    before:
      '2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e',
    after:
      '48d1a4b2d9531d5fa5ac235d3f3401b3e52bbaa9ac84fce9cf2f9c98353273ed',
  },
});

const GAMEPAD_HINTS = Object.freeze({
  snake:
    '方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始',
  tetris:
    '方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始',
  '2048':
    '方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始',
  breakout:
    '方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始',
  minesweeper:
    '方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始',
  'zhen-sha': 'A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始',
});

const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const FIXED_CLOCK_DATE = new Date(FIXED_CLOCK);
const SETTINGS = PLAN_1570_CAPTURE_SETTINGS;
const ENGINE = 'chromium';
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const DESKTOP_READY_BOARD =
  '2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.';
const READY_2048_HASH = `#/games/2048?${new URLSearchParams({
  debug: '1',
  seed: '135',
  board: DESKTOP_READY_BOARD,
}).toString()}`;

const VIEWPORTS = Object.freeze({
  desktop: Object.freeze({
    kind: 'desktop',
    name: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    dpr: 1,
    fullPage: true,
  }),
  mobile: Object.freeze({
    kind: 'mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
    dpr: 2,
    fullPage: true,
  }),
});

const GAMES = Object.freeze({
  snake: Object.freeze({
    id: 'snake',
    rootTestId: 'snake-game',
    hash: '#/games/snake?debug=1&seed=37&food=11,10',
    initialDataStatus: 'ready',
    initialStatusText: null,
    readyOverlayVisible: true,
    duelStartTestId: 'snake-duel-start',
  }),
  tetris: Object.freeze({
    id: 'tetris',
    rootTestId: 'tetris-game',
    hash: '#/games/tetris?debug=1&seed=37',
    initialDataStatus: 'ready',
    initialStatusText: '待开始',
    readyOverlayVisible: true,
    duelStartTestId: 'tetris-duel-start',
  }),
  '2048': Object.freeze({
    id: '2048',
    rootTestId: '2048-game',
    hash: READY_2048_HASH,
    initialDataStatus: 'ready',
    initialStatusText: '准备开始',
    readyOverlayVisible: true,
    duelStartTestId: null,
  }),
  breakout: Object.freeze({
    id: 'breakout',
    rootTestId: 'breakout-game',
    hash: '#/games/breakout?debug=1&seed=99',
    initialDataStatus: 'ready',
    initialStatusText: '待开始',
    readyOverlayVisible: true,
    duelStartTestId: null,
  }),
  minesweeper: Object.freeze({
    id: 'minesweeper',
    rootTestId: 'minesweeper-game',
    hash: '#/games/minesweeper?debug=1&seed=37',
    initialDataStatus: 'ready',
    initialStatusText: '待开始',
    readyOverlayVisible: false,
    duelStartTestId: null,
  }),
  'zhen-sha': Object.freeze({
    id: 'zhen-sha',
    rootTestId: 'zhen-sha-game',
    hash: '#/games/zhen-sha?debug=1&seed=37',
    initialDataStatus: 'playing',
    initialStatusText: '进行中',
    initialJudgement: '杀招将至 · 看准再点',
    readyOverlayVisible: false,
    duelStartTestId: null,
  }),
});

const GAME_ORDER = Object.freeze([
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
]);

const SCENARIOS = Object.freeze([
  ...GAME_ORDER.map((gameId) =>
    Object.freeze({
      kind: 'ready',
      gameId,
      viewport: VIEWPORTS.desktop,
      gamepadCount: 1,
      fileName: `${gameId}-ready-desktop-1440x1000.png`,
    }),
  ),
  ...['snake', 'tetris'].flatMap((gameId) => [
    Object.freeze({
      kind: 'duel-entry',
      gameId,
      viewport: VIEWPORTS.desktop,
      gamepadCount: 2,
      fileName: `${gameId}-duel-entry-desktop-1440x1000.png`,
    }),
    Object.freeze({
      kind: 'duel-playing',
      gameId,
      viewport: VIEWPORTS.desktop,
      gamepadCount: 2,
      advanceMs: gameId === 'snake' ? 480 : 50,
      fileName: `${gameId}-duel-playing-desktop-1440x1000.png`,
    }),
  ]),
  Object.freeze({
    kind: 'mobile-ready',
    gameId: 'snake',
    viewport: VIEWPORTS.mobile,
    gamepadCount: 0,
    fileName: 'snake-ready-mobile-320x640.png',
  }),
]);

// Filled from the first deterministic capture; every later run must reproduce
// these exact bytes or fail before publishing any evidence.
const EXPECTED_SHA256 = Object.freeze({
  'before-snake-ready-desktop-1440x1000.png': 'fd88c9a955a1e24191036299cf1125a8498f1a49d588cdea570c79a5b16c587b',
  'before-tetris-ready-desktop-1440x1000.png': 'be32e3649451a95b63bf769fd35c74da97b54581ce8dba87f61c7b43fa26cbf1',
  'before-2048-ready-desktop-1440x1000.png': '4d32bd625d6918b6240a8441730f70172f07eca420ef58e0ce6b5a3dbc971f88',
  'before-breakout-ready-desktop-1440x1000.png': 'd97e629c308b4f4f823cd1281ff533fce9f88808807a50733d5ed363fbf379b9',
  'before-minesweeper-ready-desktop-1440x1000.png': '8dd4b2b2e4f0d1a11de1fcdcfffc74537193afd23778857beba1796ec73d9cb8',
  'before-zhen-sha-ready-desktop-1440x1000.png': '4508a27e4869f78fa0e46be91faa72bb74dfb36108c8d018fb2f92478762ed74',
  'before-snake-duel-entry-desktop-1440x1000.png': 'fd88c9a955a1e24191036299cf1125a8498f1a49d588cdea570c79a5b16c587b',
  'before-snake-duel-playing-desktop-1440x1000.png': '3dd7c68af1929b4b15b4e25685531c9f0de31374de62b0836ab357949d6ddfa6',
  'before-tetris-duel-entry-desktop-1440x1000.png': 'be32e3649451a95b63bf769fd35c74da97b54581ce8dba87f61c7b43fa26cbf1',
  'before-tetris-duel-playing-desktop-1440x1000.png': 'fe64ac027c136cf60afc786fb6363c35d7eb31a5956349c57ba5b3509f41d55d',
  'before-snake-ready-mobile-320x640.png': 'c8a3dc5a27db07dba8c14ccd1b1368e8c74d845a5297715c7634caadc6946a4c',
  'after-snake-ready-desktop-1440x1000.png': '63dd8d406f3a9238e9d2a9b0f7f97e40ecb92a59ade8dc8cd176aa174915bcb1',
  'after-tetris-ready-desktop-1440x1000.png': 'b047b3c5c299fcef57e0cdf27bb123d1f3aa84d67d40ed7ff39bcf5dbc131ed2',
  'after-2048-ready-desktop-1440x1000.png': 'f162f64885afbb0848c05f6854ac924fad749e48b7cfa02318209963659b6739',
  'after-breakout-ready-desktop-1440x1000.png': '12771e812ce10f7a969dd9193a71dd96149e0387c96ec3235c0faceb83246c1d',
  'after-minesweeper-ready-desktop-1440x1000.png': '7b564bce2b058abb6804841b6f1a5e1fb1f8001b5b786a4576edbf0915514925',
  'after-zhen-sha-ready-desktop-1440x1000.png': 'a9d5c62b2a9bc09700e9d842dbd3948dc02a63e5e49486d166c3457a0fbfe657',
  'after-snake-duel-entry-desktop-1440x1000.png': '63dd8d406f3a9238e9d2a9b0f7f97e40ecb92a59ade8dc8cd176aa174915bcb1',
  'after-snake-duel-playing-desktop-1440x1000.png': '3a529a0a1ed5a9195067a695a4d829d5af6870d09bd91641c4eb3c595bf4dcb4',
  'after-tetris-duel-entry-desktop-1440x1000.png': 'b047b3c5c299fcef57e0cdf27bb123d1f3aa84d67d40ed7ff39bcf5dbc131ed2',
  'after-tetris-duel-playing-desktop-1440x1000.png': '13a8eedc5cfb44c96c644f20e519e329ba8ceff1a3055b1762256d08ec9b8831',
  'after-snake-ready-mobile-320x640.png': 'c8a3dc5a27db07dba8c14ccd1b1368e8c74d845a5297715c7634caadc6946a4c',
});

const DECLARED_TARGETS = Object.freeze([
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
]);

const ARGS = process.argv.slice(2);
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

function fileNameFor(phase, scenario) {
  return `${phase}-${scenario.fileName}`;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function srcTreeSha256(root) {
  const digest = computeProductTreeDigest(resolve(CAPTURE_REPO_ROOT, root));
  const srcFiles = Object.fromEntries(
    Object.entries(digest.files).filter(([file]) => file.startsWith('src/')),
  );
  return digestProductTreeFiles(srcFiles);
}

function assertPinnedSources(root, phase) {
  const absolute = resolve(CAPTURE_REPO_ROOT, root);
  for (const [file, hashes] of Object.entries(SOURCE_HASHES)) {
    const expected = hashes[phase];
    const path = join(absolute, file);
    if (expected === null) {
      check(
        !existsSync(path),
        `${phase} tree ${root} unexpectedly contains ${file}; expected the ` +
          `${BEFORE_SHORT} baseline without the shared gamepad runtime.`,
      );
      continue;
    }
    check(existsSync(path), `${phase} tree ${root} is missing ${file}`);
    const actual = sha256File(path);
    check(
      actual === expected,
      `${phase} tree ${root} has ${file} sha256 ${actual}; expected ${expected}. ` +
        'Refusing to capture a drifted tree.',
    );
  }
}

/**
 * Installed before application scripts in every captured page. Returns a
 * standard-mapping controller per requested slot through
 * `navigator.getGamepads`, with all 17 buttons released and four zero axes, so
 * the shared runtime observes a real connection without pressing anything.
 */
function installFakeGamepads(count) {
  const pads = [];
  for (let index = 0; index < count; index += 1) {
    pads.push({
      index,
      id: `Fake Standard Gamepad ${index} (STANDARD GAMEPAD Vendor: 0000 Product: 0000)`,
      connected: true,
      mapping: 'standard',
      timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({
        pressed: false,
        touched: false,
        value: 0,
      })),
    });
  }
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => pads,
  });
}

/**
 * Read the state the assertions need, without clicks, key presses, storage
 * writes or clock reads. The caller only passes a debug page whose scene is
 * already paused.
 */
function probePage({ gameId, rootTestId, duelStartTestId }) {
  const text = (element) =>
    element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const box = (element) => {
    if (element === null) {
      return null;
    }
    const rect = element.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    };
  };
  const visible = (element) => {
    if (element === null || element.hidden) {
      return false;
    }
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const root = document.querySelector(`[data-testid="${rootTestId}"]`);
  const overlay = document.querySelector('[data-testid="overlay"]');
  const duelHud = document.querySelector('[data-testid="duel-hud"]');
  const duelStart =
    duelStartTestId === null
      ? null
      : document.querySelector(`[data-testid="${duelStartTestId}"]`);
  const gamepadHintNodes = [
    ...document.querySelectorAll('[data-testid="gamepad-hint"]'),
  ];
  const gamepadApiAvailable = typeof navigator.getGamepads === 'function';
  const rawPads = gamepadApiAvailable ? [...navigator.getGamepads()] : [];
  const connectedPads = rawPads.filter((pad) => pad?.connected === true);
  const debugApi = window.__playground;
  const duel =
    debugApi && debugApi.gameId === gameId && typeof debugApi.getDuelState === 'function'
      ? debugApi.getDuelState()
      : null;
  let duelState = null;
  if (duel !== null) {
    if (gameId === 'snake') {
      duelState = {
        status: duel.status,
        winner: duel.winner,
        player1: {
          alive: duel.player1.alive,
          score: duel.player1.score,
          snakeLength: duel.player1.snake?.length ?? 0,
          head: duel.player1.snake?.[0] ?? null,
        },
        player2: {
          alive: duel.player2.alive,
          score: duel.player2.score,
          snakeLength: duel.player2.snake?.length ?? 0,
          head: duel.player2.snake?.[0] ?? null,
        },
      };
    } else {
      duelState = {
        status: duel.status,
        winner: duel.winner,
        player1: {
          alive: duel.player1.alive,
          score: duel.player1.score,
          lines: duel.player1.lines,
          active: duel.player1.active !== null,
        },
        player2: {
          alive: duel.player2.alive,
          score: duel.player2.score,
          lines: duel.player2.lines,
          active: duel.player2.active !== null,
        },
      };
    }
  }
  return {
    gameId,
    gameRootPresent: root !== null,
    dataStatus: root?.dataset.status ?? null,
    statusText: text(document.querySelector('[data-testid="status"]')),
    judgement: text(document.querySelector('[data-testid="judgement"]')),
    overlay: {
      present: overlay !== null,
      hidden: overlay?.hidden ?? null,
      visible: overlay !== null && visible(overlay),
    },
    duelStart: {
      present: duelStart !== null,
      hidden: duelStart?.hidden ?? null,
      visible: duelStart !== null && visible(duelStart),
      text: text(duelStart),
    },
    duelHud: {
      present: duelHud !== null,
      hidden: duelHud?.hidden ?? null,
      visible: duelHud !== null && visible(duelHud),
      player1Label: text(
        document.querySelector('[data-testid="duel-player1-label"]'),
      ),
      player2Label: text(
        document.querySelector('[data-testid="duel-player2-label"]'),
      ),
      player1Score: text(
        document.querySelector('[data-testid="duel-player1-score"]'),
      ),
      player2Score: text(
        document.querySelector('[data-testid="duel-player2-score"]'),
      ),
    },
    duel: duelState,
    gamepadHints: gamepadHintNodes.map(text),
    gamepadHintBox: box(gamepadHintNodes[0] ?? null),
    gamepadHintVisible:
      gamepadHintNodes.length > 0 && visible(gamepadHintNodes[0]),
    gamepadProbe: {
      apiAvailable: gamepadApiAvailable,
      connectedPadCount: connectedPads.length,
      connectedIndices: connectedPads.map((pad) => pad.index),
      firstPadMapping: connectedPads[0]?.mapping ?? null,
    },
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    },
  };
}

function expectedHints(phase, scenario) {
  return phase === 'after' && scenario.gamepadCount > 0 ? 1 : 0;
}

function assertScenario({ phase, scenario, state, errors, png, assert }) {
  const game = GAMES[scenario.gameId];
  const viewport = scenario.viewport;
  const hints = expectedHints(phase, scenario);
  const initial =
    scenario.kind === 'ready' ||
    scenario.kind === 'duel-entry' ||
    scenario.kind === 'mobile-ready';

  assert(
    'png-width',
    png.width === viewport.width * viewport.dpr,
    `${png.width} for ${viewport.width}@${viewport.dpr}x`,
  );
  assert(
    'png-height',
    png.height >= viewport.height * viewport.dpr,
    `${png.height} for ${viewport.height}@${viewport.dpr}x`,
  );
  assert('game-root-present', state.gameRootPresent, game.rootTestId);
  assert(
    'no-page-errors',
    errors.length === 0,
    errors.join('; '),
  );
  assert(
    'no-horizontal-overflow',
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  assert(
    'gamepad-api-available',
    state.gamepadProbe.apiAvailable === true,
  );
  assert(
    'connected-gamepads',
    state.gamepadProbe.connectedPadCount === scenario.gamepadCount,
    `${state.gamepadProbe.connectedPadCount} for ${scenario.gamepadCount}`,
  );
  if (scenario.gamepadCount > 0) {
    assert(
      'first-pad-mapping',
      state.gamepadProbe.firstPadMapping === 'standard',
      String(state.gamepadProbe.firstPadMapping),
    );
  }

  if (initial) {
    if (game.id === 'zhen-sha') {
      assert(
        'game-initial-state',
        state.dataStatus === 'playing' &&
          state.statusText === '进行中' &&
          state.judgement === game.initialJudgement,
        JSON.stringify({
          dataStatus: state.dataStatus,
          statusText: state.statusText,
          judgement: state.judgement,
        }),
      );
      assert(
        'initial-overlay-hidden',
        state.overlay.visible === false,
        JSON.stringify(state.overlay),
      );
    } else {
      assert(
        'game-ready-status',
        state.dataStatus === 'ready',
        String(state.dataStatus),
      );
      if (game.initialStatusText !== null) {
        assert(
          'game-status-text',
          state.statusText === game.initialStatusText,
          `${state.statusText} for ${game.initialStatusText}`,
        );
      }
      assert(
        'ready-overlay-visible',
        state.overlay.visible === game.readyOverlayVisible,
        JSON.stringify(state.overlay),
      );
    }
  }

  if (scenario.kind === 'mobile-ready' && game.duelStartTestId !== null) {
    assert(
      'duel-entry-hidden-on-mobile',
      state.duelStart.visible === false,
      JSON.stringify(state.duelStart),
    );
  }

  if (scenario.kind === 'duel-entry') {
    assert(
      'duel-entry-visible',
      state.duelStart.visible === true && state.duelStart.text === '双人对战',
      JSON.stringify(state.duelStart),
    );
    assert(
      'duel-hud-hidden',
      state.duelHud.visible === false,
      JSON.stringify(state.duelHud),
    );
  }

  if (scenario.kind === 'duel-playing') {
    assert(
      'duel-running',
      state.duel !== null &&
        state.duel.status === 'running' &&
        state.duel.winner === null,
      JSON.stringify(state.duel),
    );
    assert(
      'duel-two-players-alive',
      state.duel !== null &&
        state.duel.player1.alive === true &&
        state.duel.player2.alive === true,
      JSON.stringify(state.duel),
    );
    assert(
      'duel-hud-visible',
      state.duelHud.visible === true &&
        state.duelHud.player1Label === '玩家 1' &&
        state.duelHud.player2Label === '玩家 2',
      JSON.stringify(state.duelHud),
    );
    if (game.id === 'snake') {
      assert(
        'duel-snake-opening-state',
        state.duel !== null &&
          state.duel.player1.score === 10 &&
          state.duel.player2.score === 0 &&
          state.duel.player1.snakeLength >= 4 &&
          state.duel.player2.snakeLength === 3 &&
          state.duel.player1.head?.x === 8 &&
          state.duel.player1.head?.y === 10 &&
          state.duel.player2.head?.x === 11 &&
          state.duel.player2.head?.y === 10,
        JSON.stringify(state.duel),
      );
    } else {
      assert(
        'duel-tetris-opening-state',
        state.duel !== null &&
          state.duel.player1.active === true &&
          state.duel.player2.active === true &&
          state.duel.player1.score === 0 &&
          state.duel.player2.score === 0 &&
          state.duel.player1.lines === 0 &&
          state.duel.player2.lines === 0,
        JSON.stringify(state.duel),
      );
    }
  }

  assert(
    'gamepad-hint-count',
    state.gamepadHints.length === hints,
    `${state.gamepadHints.length} for ${hints}`,
  );
  if (hints === 0) {
    assert(
      'gamepad-hint-absent',
      state.gamepadHintVisible === false &&
        state.gamepadHintBox === null,
      JSON.stringify({
        visible: state.gamepadHintVisible,
        box: state.gamepadHintBox,
      }),
    );
  } else {
    const expectedCopy = GAMEPAD_HINTS[game.id];
    assert(
      'gamepad-hint-copy',
      state.gamepadHints[0] === expectedCopy,
      `${String(state.gamepadHints[0])} for ${String(expectedCopy)}`,
    );
    assert(
      'gamepad-hint-visible',
      state.gamepadHintVisible === true &&
        state.gamepadHintBox !== null &&
        state.gamepadHintBox.width > 0 &&
        state.gamepadHintBox.height > 0,
      JSON.stringify(state.gamepadHintBox),
    );
  }
}

async function openScenarioPage(browser, scenario) {
  const viewport = scenario.viewport;
  const context =
    viewport.kind === 'mobile'
      ? await createMobileContext(browser, {
          viewport: { width: viewport.width, height: viewport.height },
          screen: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: viewport.dpr,
          isMobile: true,
          hasTouch: true,
          colorScheme: SETTINGS.colorScheme,
          reducedMotion: SETTINGS.reducedMotion,
          locale: SETTINGS.locale,
          timezoneId: SETTINGS.timezoneId,
        })
      : await createDesktopContext(browser, {
          viewport: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: viewport.dpr,
          colorScheme: SETTINGS.colorScheme,
          reducedMotion: SETTINGS.reducedMotion,
          locale: SETTINGS.locale,
          timezoneId: SETTINGS.timezoneId,
        });
  try {
    const page = await context.newPage();
    if (scenario.gamepadCount > 0) {
      await page.addInitScript(installFakeGamepads, scenario.gamepadCount);
    }
    return page;
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function prepareScenario(page, origin, phase, scenario) {
  const game = GAMES[scenario.gameId];
  const errors = attachPageErrorCollectors(page);
  const url = `${origin}/${game.hash}`;

  if (scenario.kind === 'duel-playing') {
    await page.clock.install({ time: FIXED_CLOCK_DATE });
  } else {
    await page.clock.setFixedTime(FIXED_CLOCK_DATE);
  }
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector(`[data-testid="${game.rootTestId}"]`, {
    timeout: 20_000,
  });
  await page.waitForFunction(
    ({ rootTestId, expected }) =>
      document.querySelector(`[data-testid="${rootTestId}"]`)?.dataset.status ===
      expected,
    { rootTestId: game.rootTestId, expected: game.initialDataStatus },
    { timeout: 20_000 },
  );
  if (game.duelStartTestId !== null && scenario.kind !== 'mobile-ready') {
    await page.waitForSelector(
      `[data-testid="${game.duelStartTestId}"]`,
      { state: 'visible', timeout: 20_000 },
    );
  }
  await page.evaluate(() => document.fonts.ready);

  if (scenario.kind === 'duel-playing') {
    await pauseCaptureClock(page, FIXED_CLOCK);
    await page.evaluate((startTestId) => {
      const start = document.querySelector(`[data-testid="${startTestId}"]`);
      if (!(start instanceof HTMLElement)) {
        throw new Error(`duel entry ${startTestId} is missing`);
      }
      start.click();
    }, game.duelStartTestId);
    await page.clock.runFor(scenario.advanceMs);
  } else {
    await settleCapturePaint(page);
    if (phase === 'after' && scenario.gamepadCount > 0) {
      await page.waitForSelector('[data-testid="gamepad-hint"]', {
        timeout: 10_000,
      });
      await settleCapturePaint(page);
    }
  }

  const state = await page.evaluate(probePage, {
    gameId: game.id,
    rootTestId: game.rootTestId,
    duelStartTestId: game.duelStartTestId,
  });
  return { state, errors };
}

async function captureScenario(browser, origin, phase, scenario, records) {
  const fileName = fileNameFor(phase, scenario);
  const expected = EXPECTED_SHA256[fileName];
  const sample = await captureManifestedScreenshot({
    name: fileName,
    engine: ENGINE,
    fullPage: scenario.viewport.fullPage,
    attempts: MANIFEST_CAPTURE_ATTEMPTS,
    expectedSha256: expected,
    allowNewBytes: expected === undefined,
    missHint:
      `Update EXPECTED_SHA256 in ${SCRIPT_NAME} only after an intentional ` +
      'visual change, then re-run and sync the README table and the guard test.',
    openPage: () => openScenarioPage(browser, scenario),
    prepare: (page) => prepareScenario(page, origin, phase, scenario),
    captureBytes: async (page) => {
      if (scenario.kind === 'duel-playing') {
        return page.screenshot({
          fullPage: scenario.viewport.fullPage,
          animations: 'disabled',
        });
      }
      return captureStableBytes(page, {
        fullPage: scenario.viewport.fullPage,
        animations: 'disabled',
        attempts: 4,
      });
    },
    write: async (page, bytes) =>
      captureScreenshot(page, fileName, {
        engine: ENGINE,
        fullPage: scenario.viewport.fullPage,
        outputDir: TEMP_DIR,
        colorScheme: SETTINGS.colorScheme,
        reducedMotion: SETTINGS.reducedMotion,
        capturedBytes: bytes,
      }),
    closePage: (page) => page.context().close(),
  });
  const buffer = readFileSync(join(CAPTURE_REPO_ROOT, TEMP_DIR, fileName));
  const png = screenshotSize(buffer);
  check(
    sample !== null &&
      typeof sample === 'object' &&
      sample.state !== null &&
      typeof sample.state === 'object' &&
      Array.isArray(sample.errors),
    `${fileName}: resampler returned no probe sample`,
  );
  const { assertions, assert } = createAssertionRecorder(
    `${phase} ${scenario.kind} ${scenario.gameId} ${scenario.viewport.name}`,
  );
  assertScenario({
    phase,
    scenario,
    state: sample.state,
    errors: sample.errors,
    png,
    assert,
  });
  records.push({
    name: fileName,
    phase,
    scenario: scenario.kind,
    game: scenario.gameId,
    viewport: scenario.viewport.name,
    viewportPixels: {
      width: scenario.viewport.width,
      height: scenario.viewport.height,
    },
    dpr: scenario.viewport.dpr,
    fullPage: scenario.viewport.fullPage,
    png,
    bytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    state: sample.state,
    assertions,
  });
}

async function capturePhase(browser, origin, phase, records) {
  for (const scenario of SCENARIOS) {
    await captureScenario(browser, origin, phase, scenario, records);
  }
}

function publishEvidence(records, report) {
  const evidenceDir = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
  const keep = new Set(records.map((record) => record.name));
  for (const name of readdirSync(evidenceDir)) {
    if (name.endsWith('.png') && !keep.has(name)) {
      unlinkSync(join(evidenceDir, name));
    }
  }
  for (const record of records) {
    renameSync(
      join(CAPTURE_REPO_ROOT, TEMP_DIR, record.name),
      join(evidenceDir, record.name),
    );
  }
  writeReportAtomically(join(evidenceDir, REPORT_NAME), report);
}

const { port: BEFORE_PORT, pairedPort: AFTER_PORT } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const BEFORE_ORIGIN = `http://127.0.0.1:${String(BEFORE_PORT)}`;
const AFTER_ORIGIN = `http://127.0.0.1:${String(AFTER_PORT)}`;

const beforeTree = prepareTree(BEFORE_ROOT, 'before', {
  commits: { before: BEFORE_COMMIT },
  requiredFiles: ['index.html'],
});
const afterTree = prepareTree(AFTER_ROOT, 'after', {
  commits: { after: AFTER_COMMIT },
  requiredFiles: ['index.html', 'src/share/gamepad-controls.ts'],
});
check(
  beforeTree.productTreeSha256 === BEFORE_PRODUCT_TREE_SHA256 &&
    beforeTree.fileCount === BEFORE_FILE_COUNT,
  `before tree ${beforeTree.root} product digest ${beforeTree.productTreeSha256} / ` +
    `${beforeTree.fileCount} files does not match the pinned ${BEFORE_SHORT} tree.`,
);
check(
  afterTree.productTreeSha256 === AFTER_PRODUCT_TREE_SHA256 &&
    afterTree.fileCount === AFTER_FILE_COUNT,
  `after tree ${afterTree.root} product digest ${afterTree.productTreeSha256} / ` +
    `${afterTree.fileCount} files does not match the pinned ${AFTER_SHORT} tree.`,
);
const beforeSrcSha256 = srcTreeSha256(BEFORE_ROOT);
const afterSrcSha256 = srcTreeSha256(AFTER_ROOT);
check(
  beforeSrcSha256 === BEFORE_SRC_SHA256,
  `before tree ${BEFORE_ROOT} src digest ${beforeSrcSha256} does not match ${BEFORE_SHORT}.`,
);
check(
  afterSrcSha256 === AFTER_SRC_SHA256,
  `after tree ${AFTER_ROOT} src digest ${afterSrcSha256} does not match ${AFTER_SHORT}.`,
);
assertPinnedSources(BEFORE_ROOT, 'before');
assertPinnedSources(AFTER_ROOT, 'after');

buildTree(resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT), 'before');
buildTree(resolve(CAPTURE_REPO_ROOT, AFTER_ROOT), 'after');

rmSync(join(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true, force: true });
mkdirSync(join(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true });

let beforeServer = null;
let afterServer = null;
let browser = null;
let published = false;
const records = [];
try {
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', {
    serverName: 'preview',
  });
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', {
    serverName: 'preview',
  });

  beforeServer = startPreview(resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT), {
    port: BEFORE_PORT,
  });
  await waitForPreviewServer(beforeServer, {
    origin: BEFORE_ORIGIN,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);
  await capturePhase(browser, BEFORE_ORIGIN, 'before', records);
  await stopPreview(beforeServer);
  beforeServer = null;

  afterServer = startPreview(resolve(CAPTURE_REPO_ROOT, AFTER_ROOT), {
    port: AFTER_PORT,
  });
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  await capturePhase(browser, AFTER_ORIGIN, 'after', records);

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const report = {
    title:
      '六款游戏手柄连接提示 Before / After 证据 (Issue #1878 / t2)',
    issue: 'yeahdongcn-mk2/playground#1878',
    subtask: 't2',
    script: SCRIPT_NAME,
    captureCommand: CAPTURE_COMMAND,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_SHORT,
    provenance: {
      before: { ...beforeTree, srcSha256: beforeSrcSha256 },
      after: { ...afterTree, srcSha256: afterSrcSha256 },
      sources: SOURCE_HASHES,
    },
    environment: {
      engine: ENGINE,
      browserVersion: browser.version(),
      theme: SETTINGS.colorScheme,
      reducedMotion: SETTINGS.reducedMotion,
      locale: SETTINGS.locale,
      timezone: SETTINGS.timezoneId,
      desktopDpr: VIEWPORTS.desktop.dpr,
      mobileDpr: VIEWPORTS.mobile.dpr,
    },
    clock: FIXED_CLOCK,
    scenarios: SCENARIOS.map((scenario) => ({
      kind: scenario.kind,
      game: scenario.gameId,
      viewport: scenario.viewport.name,
      gamepadCount: scenario.gamepadCount,
      url: GAMES[scenario.gameId].hash,
    })),
    records,
  };
  publishEvidence(records, report);
  published = true;
  console.log(`Captured ${String(records.length)} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    rmSync(join(CAPTURE_REPO_ROOT, TEMP_DIR), {
      recursive: true,
      force: true,
    });
  }
  await closeCaptureBrowser(browser);
  await stopPreview(beforeServer);
  await stopPreview(afterServer);
}
