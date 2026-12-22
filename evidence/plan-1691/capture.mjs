#!/usr/bin/env node
/**
 * Real Before / After evidence for the six-game keyboard entry and operation
 * hints (Issue #1691 / subtask t2).
 *
 * - before: this process's baseline `main` 9cd2abae. Snake, Tetris, 2048 and
 *   Breakout list their previous keyboard rows without shared `data-code`
 *   keycaps and none of them focuses the READY primary action; 2048 and
 *   Breakout omit the P / Esc pause row; Minesweeper and Zhen Sha have no
 *   keyboard hint block at all (Zhen Sha only lists three pointer gestures).
 * - after: the final product head 68926a49. All six operation panels render
 *   their keycaps from the shared `src/share/keyboard-controls.ts` contract;
 *   2048 adds Space / Enter start and P / Esc pause rows, Breakout adds P / Esc
 *   pause, Minesweeper shows the keyboard legend in its controls / difficulty
 *   / scores cards, Zhen Sha lists both pointer and keyboard gestures, and the
 *   four classic games keep keyboard focus on the READY primary action.
 *
 * Both trees are prepared from fixed `git archive` snapshots on the host,
 * pinned by the aggregate product-tree sha256, built with the real Vite
 * production build inside the fixed Playwright container, and served through
 * `vite preview`. Each game is captured fresh (no saved round, no clicks or
 * key presses) at desktop 1440x1000 (viewport) and mobile 320x640 (full page,
 * so the operation hints below the stage stay visible) with dark theme,
 * reduced motion, zh-CN, UTC and a fixed clock.
 *
 * Prepare the two archive trees on the host first (the container cannot see
 * git metadata):
 *
 *   mkdir -p .plan/plan-1691-before .plan/plan-1691-after
 *   git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1691-before
 *   git archive 68926a49a4814ddd856f667cab54ca464493d34a | tar -x -C .plan/plan-1691-after
 *
 * Then run through the fixed container entry:
 *
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1691/capture.mjs
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  attachPageErrorCollectors,
  buildTree,
  check,
  createAssertionRecorder,
  prepareTree,
  screenshotSize,
  startPreview,
  stopPreview,
  writeReportAtomically,
} from '../../scripts/lib/plan-1570-evidence.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../scripts/lib/plan-1570-shared.mjs';
import { buildCaptureEnvironment } from '../../scripts/lib/plan-1570-probe.mjs';
import {
  createProductTreeManifest,
  digestProductTreeFiles,
} from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1691/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1691';
const REPORT_NAME = 'capture-report.json';
const BEFORE_PRODUCT_TREE_NAME = 'before-product-tree.json';
const AFTER_PRODUCT_TREE_NAME = 'after-product-tree.json';
const TEMP_DIR = '.plan/plan-1691-captures';
const DEFAULT_PREVIEW_PORT = 4713;
const BEFORE_ROOT = '.plan/plan-1691-before';
const AFTER_ROOT = '.plan/plan-1691-after';
const BEFORE_COMMIT = '9cd2abae4877eaff0b2b40a1585fc665993e63fc';
const AFTER_COMMIT = '68926a49a4814ddd856f667cab54ca464493d34a';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const BEFORE_PRODUCT_TREE_SHA256 =
  'd927e82f1b83688af28e7995cf1b8c4085743e6512e022512c0e82934818492f';
const AFTER_PRODUCT_TREE_SHA256 =
  'd26fc7aa161737df546c03917cae33156cb53975b936a85fd58141ddce2e3258';
const BEFORE_FILE_COUNT = 165;
const AFTER_FILE_COUNT = 171;
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const SOURCE_FILES = Object.freeze([
  'src/games/snake/snake-view.ts',
  'src/games/tetris/tetris-view.ts',
  'src/games/2048/view.ts',
  'src/games/breakout/view.ts',
  'src/games/minesweeper/view.ts',
  'src/games/zhen-sha/zhen-sha-view.ts',
  'src/share/keyboard-controls.ts',
  'src/app/app.ts',
]);

const VIEWPORTS = Object.freeze([
  Object.freeze({
    name: '1440x1000',
    width: 1440,
    height: 1000,
    dpr: 1,
    fullPage: false,
  }),
  Object.freeze({
    name: '320x640',
    width: 320,
    height: 640,
    dpr: 1,
    fullPage: true,
  }),
]);

const SNAKE_KEYCAP_TEXTS = Object.freeze([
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
]);
const SNAKE_KEYCAP_CODES = Object.freeze([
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
]);
const TETRIS_KEYCAP_TEXTS = Object.freeze([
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
]);
const TETRIS_KEYCAP_CODES = Object.freeze([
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
]);
const GAME_2048_BEFORE_KEYCAP_TEXTS = Object.freeze([
  '↑',
  '↓',
  '←',
  '→',
  'W',
  'A',
  'S',
  'D',
  'R',
]);
const GAME_2048_AFTER_KEYCAP_TEXTS = Object.freeze([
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
]);
const GAME_2048_AFTER_KEYCAP_CODES = Object.freeze([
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
]);
const BREAKOUT_BEFORE_KEYCAP_TEXTS = Object.freeze([
  '←',
  '→',
  'A',
  'D',
  '空格',
  'Enter',
  'R',
]);
const BREAKOUT_AFTER_KEYCAP_TEXTS = Object.freeze([
  '←',
  '→',
  'A',
  'D',
  '空格',
  'Enter',
  'P',
  'Esc',
  'R',
]);
const BREAKOUT_AFTER_KEYCAP_CODES = Object.freeze([
  'ArrowLeft',
  'ArrowRight',
  'KeyA',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
]);
const MINESWEEPER_HELP_BLOCK_TEXTS = Object.freeze([
  '↑',
  '↓',
  '←',
  '→',
  'Enter',
  '空格',
  'F',
]);
const MINESWEEPER_HELP_KEYCAP_TEXTS = Object.freeze(
  Array.from({ length: 3 }, () => MINESWEEPER_HELP_BLOCK_TEXTS).flat(),
);
const MINESWEEPER_HELP_TEST_IDS = Object.freeze([
  'keyboard-help-controls',
  'keyboard-help-difficulty',
  'keyboard-help-scores',
]);
const MINESWEEPER_ARROW_ACTIONS =
  '棋盘焦点上移 / 棋盘焦点下移 / 棋盘焦点左移 / 棋盘焦点右移';
const ZHEN_SHA_AFTER_KEYCAP_TEXTS = Object.freeze(['空格', 'Enter', '空格', 'Enter']);

const SNAKE_ROWS = Object.freeze([
  { keys: ['↑', '←', '↓', '→', 'W', 'A', 'S', 'D'], action: '转向' },
  { keys: ['空格', 'Enter'], action: '开始 / 暂停' },
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
  { keys: ['R'], action: '重新开始' },
]);
const TETRIS_ROWS = Object.freeze([
  { keys: ['←', '→', 'A', 'D'], action: '左右移动' },
  { keys: ['↑', 'W'], action: '旋转' },
  { keys: ['↓', 'S'], action: '加速下落' },
  { keys: ['空格'], action: '硬降到底' },
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
  { keys: ['R'], action: '重新开始' },
]);
const GAME_2048_BEFORE_ROWS = Object.freeze([
  { keys: ['↑', '↓', '←', '→', 'W', 'A', 'S', 'D'], action: '滑动并合并' },
  { keys: ['R'], action: '开始 / 重新开始' },
]);
const GAME_2048_AFTER_ROWS = Object.freeze([
  ...GAME_2048_BEFORE_ROWS,
  { keys: ['空格', 'Enter'], action: '开始 / 继续' },
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
]);
const BREAKOUT_BEFORE_ROWS = Object.freeze([
  { keys: ['←', '→', 'A', 'D'], action: '移动挡板' },
  { keys: ['空格', 'Enter'], action: '发球 / 继续' },
  { keys: ['R'], action: '重新开始' },
]);
const BREAKOUT_AFTER_ROWS = Object.freeze([
  ...BREAKOUT_BEFORE_ROWS,
  { keys: ['P', 'Esc'], action: '暂停 / 继续' },
]);
const MINESWEEPER_POINTER_ROWS = Object.freeze([
  { keys: [], action: '翻开格子' },
  { keys: [], action: '插旗 / 取消旗' },
  { keys: [], action: '轻点翻开 / 长按插旗' },
  { keys: [], action: '重开 / 返回大厅' },
]);
const MINESWEEPER_KEYBOARD_ROWS = Object.freeze([
  { keys: ['↑', '↓', '←', '→'], action: MINESWEEPER_ARROW_ACTIONS },
  { keys: ['Enter', '空格'], action: '翻开当前格' },
  { keys: ['F'], action: '切换插旗' },
]);
const MINESWEEPER_AFTER_ROWS = Object.freeze([
  ...MINESWEEPER_POINTER_ROWS,
  ...MINESWEEPER_KEYBOARD_ROWS,
]);
const ZHEN_SHA_BEFORE_ROWS = Object.freeze([
  { keys: [], action: '格挡杀招' },
  { keys: [], action: '蓄起金棍' },
  { keys: [], action: '一棍击出' },
]);
const ZHEN_SHA_AFTER_ROWS = Object.freeze([
  ...ZHEN_SHA_BEFORE_ROWS,
  { keys: ['空格', 'Enter'], action: '按下：格挡并开始蓄势' },
  { keys: ['空格', 'Enter'], action: '松开：蓄势后棍击，短按只格挡' },
]);

const VIEWPORT_NAMES = VIEWPORTS.map((viewport) => viewport.name);

const GAMES = [
  {
    id: 'snake',
    name: '贪食蛇',
    url: '#/games/snake?debug=1&food=11,10&seed=7&ticks=3',
    rootSelector: '[data-testid="snake-game"]',
    panelSelector: '.snake-panel',
    readySelector: '[data-testid="snake-board"] canvas',
    readyTitle: '吃掉果实，别撞墙',
    expected: {
      before: {
        status: 'ready',
        overlayTitle: '吃掉果实，别撞墙',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: false,
        panelHeading: '操作',
        kbdTexts: SNAKE_KEYCAP_TEXTS,
        kbdCodes: [],
        keyboardHelpIds: [],
        requiredRows: SNAKE_ROWS,
        absentActions: [],
      },
      after: {
        status: 'ready',
        overlayTitle: '吃掉果实，别撞墙',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: true,
        focusVisible: true,
        panelHeading: '操作',
        kbdTexts: SNAKE_KEYCAP_TEXTS,
        kbdCodes: SNAKE_KEYCAP_CODES,
        keyboardHelpIds: [],
        requiredRows: SNAKE_ROWS,
        absentActions: [],
      },
    },
  },
  {
    id: 'tetris',
    name: '俄罗斯方块',
    url: '#/games/tetris?debug=1&seed=424242&piece=T',
    rootSelector: '[data-testid="tetris-game"]',
    panelSelector: '.tetris-panel',
    readySelector: '[data-testid="tetris-board"] canvas',
    readyTitle: '堆出你的最高分',
    expected: {
      before: {
        status: 'ready',
        overlayTitle: '堆出你的最高分',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: false,
        panelHeading: '操作',
        kbdTexts: TETRIS_KEYCAP_TEXTS,
        kbdCodes: [],
        keyboardHelpIds: [],
        requiredRows: TETRIS_ROWS,
        absentActions: [],
      },
      after: {
        status: 'ready',
        overlayTitle: '堆出你的最高分',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: true,
        focusVisible: true,
        panelHeading: '操作',
        kbdTexts: TETRIS_KEYCAP_TEXTS,
        kbdCodes: TETRIS_KEYCAP_CODES,
        keyboardHelpIds: [],
        requiredRows: TETRIS_ROWS,
        absentActions: [],
      },
    },
  },
  {
    id: '2048',
    name: '2048',
    url: '#/games/2048?debug=1&board=2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.&seed=135',
    rootSelector: '[data-testid="2048-game"]',
    panelSelector: '.game-2048-panel',
    readySelector: '[data-testid="2048-board"] canvas',
    readyTitle: '合并出 2048',
    expected: {
      before: {
        status: 'ready',
        overlayTitle: '合并出 2048',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: false,
        panelHeading: '操作',
        kbdTexts: GAME_2048_BEFORE_KEYCAP_TEXTS,
        kbdCodes: [],
        keyboardHelpIds: [],
        requiredRows: GAME_2048_BEFORE_ROWS,
        absentActions: ['开始 / 继续', '暂停 / 继续'],
      },
      after: {
        status: 'ready',
        overlayTitle: '合并出 2048',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: true,
        focusVisible: true,
        panelHeading: '操作',
        kbdTexts: GAME_2048_AFTER_KEYCAP_TEXTS,
        kbdCodes: GAME_2048_AFTER_KEYCAP_CODES,
        keyboardHelpIds: [],
        requiredRows: GAME_2048_AFTER_ROWS,
        absentActions: [],
      },
    },
  },
  {
    id: 'breakout',
    name: '打砖块',
    url: '#/games/breakout?debug=1&seed=99&steps=0',
    rootSelector: '[data-testid="breakout-game"]',
    panelSelector: '.breakout-panel',
    readySelector: '[data-testid="breakout-board"] canvas',
    readyTitle: '击碎整面砖墙',
    expected: {
      before: {
        status: 'ready',
        overlayTitle: '击碎整面砖墙',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: false,
        panelHeading: '操作',
        kbdTexts: BREAKOUT_BEFORE_KEYCAP_TEXTS,
        kbdCodes: [],
        keyboardHelpIds: [],
        requiredRows: BREAKOUT_BEFORE_ROWS,
        absentActions: ['暂停 / 继续'],
      },
      after: {
        status: 'ready',
        overlayTitle: '击碎整面砖墙',
        overlayHidden: false,
        primary: '开始游戏',
        primaryFocused: true,
        focusVisible: true,
        panelHeading: '操作',
        kbdTexts: BREAKOUT_AFTER_KEYCAP_TEXTS,
        kbdCodes: BREAKOUT_AFTER_KEYCAP_CODES,
        keyboardHelpIds: [],
        requiredRows: BREAKOUT_AFTER_ROWS,
        absentActions: [],
      },
    },
  },
  {
    id: 'minesweeper',
    name: '扫雷',
    url:
      '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
      '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8',
    rootSelector: '[data-testid="minesweeper-game"]',
    panelSelector: '.minesweeper-panel',
    readySelector: '[data-testid="cell-0-0"]',
    readyTitle: null,
    expected: {
      before: {
        status: 'ready',
        overlayHidden: true,
        primary: null,
        primaryFocused: false,
        panelHeading: '操作',
        kbdTexts: [],
        kbdCodes: [],
        keyboardHelpIds: [],
        requiredRows: MINESWEEPER_POINTER_ROWS,
        absentActions: [
          MINESWEEPER_ARROW_ACTIONS,
          '翻开当前格',
          '切换插旗',
        ],
      },
      after: {
        status: 'ready',
        overlayHidden: true,
        primary: null,
        primaryFocused: false,
        panelHeading: '操作',
        kbdTexts: MINESWEEPER_HELP_KEYCAP_TEXTS,
        kbdCodes: [],
        keyboardHelpIds: MINESWEEPER_HELP_TEST_IDS,
        requiredRows: MINESWEEPER_AFTER_ROWS,
        absentActions: [],
      },
    },
  },
  {
    id: 'zhen-sha',
    name: '镇煞',
    url: '#/games/zhen-sha?debug=1',
    rootSelector: '[data-testid="zhen-sha-game"]',
    panelSelector: '.zhen-sha-panel',
    readySelector: '[data-testid="zhen-sha-canvas"]',
    readyTitle: null,
    expected: {
      before: {
        status: 'playing',
        overlayHidden: true,
        primary: null,
        primaryFocused: false,
        panelHeading: '三种手势',
        gestureHintsLabel: '三种手势',
        kbdTexts: [],
        kbdCodes: [],
        keyboardHelpIds: [],
        requiredRows: ZHEN_SHA_BEFORE_ROWS,
        absentActions: ['按下：格挡并开始蓄势', '松开：蓄势后棍击，短按只格挡'],
      },
      after: {
        status: 'playing',
        overlayHidden: true,
        primary: null,
        primaryFocused: false,
        panelHeading: '手势与键位',
        gestureHintsLabel: '手势与键盘键位',
        kbdTexts: ZHEN_SHA_AFTER_KEYCAP_TEXTS,
        kbdCodes: [],
        keyboardHelpIds: [],
        requiredRows: ZHEN_SHA_AFTER_ROWS,
        absentActions: [],
      },
    },
  },
];

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const EVIDENCE_PATH = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
const TEMP_PATH = resolve(CAPTURE_REPO_ROOT, TEMP_DIR);
const BEFORE_PATH = resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT);
const AFTER_PATH = resolve(CAPTURE_REPO_ROOT, AFTER_ROOT);

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function sourceHashes(manifest) {
  const hashes = {};
  for (const file of SOURCE_FILES) {
    hashes[file] = manifest.files[file] ?? null;
  }
  return hashes;
}

async function waitForGameReady(page, game) {
  await page.locator(game.rootSelector).waitFor({ timeout: 20_000 });
  await page.locator(game.readySelector).first().waitFor({ timeout: 20_000 });
  if (game.id === 'minesweeper') {
    await page.waitForFunction(
      () => {
        const root = document.querySelector('[data-testid="minesweeper-game"]');
        return (
          root?.dataset.status === 'ready' &&
          document.querySelectorAll('[data-cell]').length === 81
        );
      },
      undefined,
      { timeout: 20_000 },
    );
    return;
  }
  if (game.id === 'zhen-sha') {
    await page.waitForFunction(
      () => {
        const root = document.querySelector('[data-testid="zhen-sha-game"]');
        return (
          root?.dataset.status === 'playing' &&
          document.querySelector('[data-testid="zhen-sha-canvas"]') !== null
        );
      },
      undefined,
      { timeout: 20_000 },
    );
    return;
  }
  await page.waitForFunction(
    ({ rootSelector, title }) => {
      const root = document.querySelector(rootSelector);
      const overlayTitle = document.querySelector('[data-testid="overlay-title"]');
      return (
        root?.dataset.status === 'ready' &&
        (overlayTitle?.textContent ?? '').trim() === title
      );
    },
    { rootSelector: game.rootSelector, title: game.readyTitle },
    { timeout: 20_000 },
  );
}

function probePage({ rootSelector, panelSelector }) {
  const textOf = (element) =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const root = document.querySelector(rootSelector);
  const panel = document.querySelector(panelSelector);
  const rows = [];
  if (panel !== null) {
    for (const list of panel.querySelectorAll('dl.control-list')) {
      for (const row of list.children) {
        const keys = Array.from(row.querySelectorAll('kbd')).map((key) =>
          (key.textContent ?? '').trim(),
        );
        const codes = Array.from(row.querySelectorAll('kbd')).map(
          (key) => key.dataset.code ?? null,
        );
        rows.push({
          keys,
          codes,
          action: textOf(row.querySelector('dd')),
        });
      }
    }
  }
  const rectOf = (element) => {
    if (element === null) {
      return null;
    }
    const rect = element.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      right: rect.right,
      bottom: rect.bottom,
    };
  };
  const panelRect = rectOf(panel);
  const controlsCard =
    panel === null
      ? null
      : Array.from(panel.querySelectorAll('.panel-card')).find(
          (card) => card.querySelector('dl.control-list') !== null,
        ) ?? null;
  const controlsCardRect = rectOf(controlsCard);
  const overlay = document.querySelector('[data-testid="overlay"]');
  const primary = document.querySelector(
    '[data-testid="overlay"] [data-action="primary"]',
  );
  const active = document.activeElement;
  const isVisible = (element) =>
    element instanceof HTMLElement &&
    element !== document.body &&
    element !== document.documentElement &&
    element.getClientRects().length > 0 &&
    element.closest('[hidden]') === null;
  const storageKeys = Object.keys(localStorage).sort();
  return {
    hash: window.location.hash,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    document: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
    },
    environment: {
      prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
      prefersReducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      locale: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    status: root?.dataset.status ?? null,
    panelPresent: panel !== null,
    panelHeading: textOf(controlsCard?.querySelector('h2') ?? null),
    panelRect,
    controlsCardRect,
    panelRows: rows,
    kbdTexts: Array.from(document.querySelectorAll(`${panelSelector} kbd`)).map(
      (key) => (key.textContent ?? '').trim(),
    ),
    kbdCodes: Array.from(
      document.querySelectorAll(`${panelSelector} kbd[data-code]`),
    ).map((key) => key.dataset.code ?? null),
    keyboardHelpIds: Array.from(
      document.querySelectorAll(`${panelSelector} [data-testid^="keyboard-help-"]`),
    ).map((element) => element.dataset.testid ?? null),
    gestureHintsLabel:
      document
        .querySelector('[data-testid="gesture-hints"]')
        ?.getAttribute('aria-label') ?? null,
    overlayTitle: textOf(
      document.querySelector('[data-testid="overlay-title"]'),
    ),
    overlayHidden: overlay === null ? null : overlay.hidden,
    primary:
      primary === null
        ? null
        : {
            text: textOf(primary),
            disabled: primary.disabled,
          },
    primaryFocused: primary !== null && active === primary,
    focused: {
      tag:
        active instanceof HTMLElement ? active.tagName.toLowerCase() : 'none',
      testId:
        active instanceof HTMLElement ? (active.dataset.testid ?? null) : null,
      className:
        active instanceof HTMLElement && typeof active.className === 'string'
          ? active.className
          : '',
      visible: isVisible(active),
      focusVisible:
        active instanceof HTMLElement && active.matches(':focus-visible'),
      hiddenAncestor:
        active instanceof HTMLElement && active.closest('[hidden]') !== null,
    },
    runSaveKeys: storageKeys.filter(
      (key) => key.endsWith('.run') || key.includes('.run'),
    ),
    storageKeys,
  };
}

function assertRow(probe, required) {
  return probe.panelRows.some(
    (row) =>
      (required.keys === undefined ||
        JSON.stringify(row.keys) === JSON.stringify(required.keys)) &&
      (required.action === undefined || row.action === required.action),
  );
}

function assertCapture({
  assert,
  game,
  phase,
  viewport,
  probe,
  errors,
  size,
}) {
  const expected = game.expected[phase];
  assert(
    'no-console-or-page-errors',
    errors.length === 0,
    errors.join('; '),
  );
  assert(
    'viewport-matches',
    probe.viewport.width === viewport.width &&
      probe.viewport.height === viewport.height,
    JSON.stringify(probe.viewport),
  );
  assert('scenario-hash', probe.hash === game.url, `${probe.hash} !== ${game.url}`);
  assert(
    'dark-reduced-motion',
    probe.environment.prefersDark && probe.environment.prefersReducedMotion,
    `${String(probe.environment.prefersDark)}/${String(probe.environment.prefersReducedMotion)}`,
  );
  assert(
    'locale-timezone',
    probe.environment.locale === PLAN_1570_CAPTURE_ENVIRONMENT.locale &&
      probe.environment.timezone === PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
    `${probe.environment.locale} / ${probe.environment.timezone}`,
  );
  assert(
    'no-horizontal-scroll',
    probe.document.scrollWidth <= probe.document.clientWidth + 1,
    `${probe.document.scrollWidth} > ${probe.document.clientWidth}`,
  );
  assert('game-status', probe.status === expected.status, String(probe.status));
  assert(
    'panel-present',
    probe.panelPresent &&
      probe.panelRect !== null &&
      probe.panelRect.width > 0 &&
      probe.panelRect.height > 0,
    JSON.stringify(probe.panelRect),
  );
  assert(
    'panel-heading',
    probe.panelHeading === expected.panelHeading,
    probe.panelHeading,
  );
  if (expected.overlayTitle !== undefined) {
    assert(
      'overlay-title',
      probe.overlayTitle === expected.overlayTitle,
      probe.overlayTitle,
    );
  }
  if (expected.overlayHidden !== undefined) {
    assert(
      'overlay-hidden',
      probe.overlayHidden === expected.overlayHidden,
      String(probe.overlayHidden),
    );
  }
  if (expected.primary === null) {
    assert('primary-absent', probe.primary === null, JSON.stringify(probe.primary));
  } else {
    assert(
      'primary-label',
      probe.primary !== null &&
        probe.primary.text === expected.primary &&
        probe.primary.disabled === false,
      JSON.stringify(probe.primary),
    );
  }
  assert(
    'kbd-texts',
    JSON.stringify(probe.kbdTexts) === JSON.stringify(expected.kbdTexts),
    JSON.stringify(probe.kbdTexts),
  );
  assert(
    'kbd-codes',
    JSON.stringify(probe.kbdCodes) === JSON.stringify(expected.kbdCodes),
    JSON.stringify(probe.kbdCodes),
  );
  assert(
    'keyboard-help-ids',
    JSON.stringify(probe.keyboardHelpIds) ===
      JSON.stringify(expected.keyboardHelpIds),
    JSON.stringify(probe.keyboardHelpIds),
  );
  if (expected.gestureHintsLabel !== undefined) {
    assert(
      'gesture-hints-label',
      probe.gestureHintsLabel === expected.gestureHintsLabel,
      String(probe.gestureHintsLabel),
    );
  }
  for (const required of expected.requiredRows) {
    const name = required.action ?? required.keys.join('-');
    assert(`panel-row-${name}`, assertRow(probe, required), JSON.stringify(probe.panelRows));
  }
  for (const action of expected.absentActions) {
    assert(
      `panel-row-absent-${action}`,
      !probe.panelRows.some((row) => row.action === action),
      JSON.stringify(probe.panelRows),
    );
  }
  assert(
    'no-run-save',
    probe.runSaveKeys.length === 0,
    JSON.stringify(probe.runSaveKeys),
  );
  assert(
    'focused-visible',
    probe.focused.visible && !probe.focused.hiddenAncestor,
    JSON.stringify(probe.focused),
  );
  assert(
    'primary-focus',
    probe.primaryFocused === expected.primaryFocused,
    String(probe.primaryFocused),
  );
  if (expected.focusVisible !== undefined) {
    assert(
      'primary-focus-visible',
      probe.focused.focusVisible === expected.focusVisible,
      JSON.stringify(probe.focused),
    );
  }
  assert(
    'png-width',
    size.width === viewport.width,
    `${String(size.width)} !== ${String(viewport.width)}`,
  );
  if (viewport.fullPage) {
    assert(
      'full-page-height-covers-viewport',
      size.height >= viewport.height,
      `${String(size.height)} < ${String(viewport.height)}`,
    );
    assert(
      'full-page-height-covers-document',
      size.height >= probe.document.scrollHeight - 1,
      `${String(size.height)} < ${String(probe.document.scrollHeight)}`,
    );
  } else {
    assert(
      'png-height',
      size.height === viewport.height,
      `${String(size.height)} !== ${String(viewport.height)}`,
    );
  }
  assert(
    'controls-panel-in-capture',
    probe.controlsCardRect !== null &&
      probe.controlsCardRect.width > 0 &&
      probe.controlsCardRect.height > 0 &&
      probe.controlsCardRect.x >= -0.5 &&
      probe.controlsCardRect.right <= size.width + 0.5 &&
      probe.controlsCardRect.bottom <= size.height + 0.5,
    JSON.stringify(probe.controlsCardRect),
  );
}

async function capturePhase(browser, phase, origin, records) {
  for (const game of GAMES) {
    for (const viewport of VIEWPORTS) {
      const context = await createDesktopContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.dpr,
        colorScheme: PLAN_1570_CAPTURE_SETTINGS.colorScheme,
        reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
        locale: PLAN_1570_CAPTURE_SETTINGS.locale,
        timezoneId: PLAN_1570_CAPTURE_SETTINGS.timezoneId,
      });
      try {
        const page = await context.newPage();
        const errors = attachPageErrorCollectors(page);
        const label = `${phase} ${game.id} ${viewport.name}`;
        await page.clock.setFixedTime(new Date(FIXED_CLOCK));
        await page.goto(`${origin}/${game.url}`, { waitUntil: 'networkidle' });
        await waitForGameReady(page, game);
        await settleCapturePaint(page);
        const probe = await page.evaluate(probePage, {
          rootSelector: game.rootSelector,
          panelSelector: game.panelSelector,
        });
        const { assertions, assert } = createAssertionRecorder(label);
        const fileName = `${phase}-${game.id}-keyboard-${viewport.name}.png`;
        await captureScreenshot(page, fileName, {
          engine: 'chromium',
          fullPage: viewport.fullPage,
          outputDir: TEMP_DIR,
          colorScheme: PLAN_1570_CAPTURE_SETTINGS.colorScheme,
          reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
          stable: true,
        });
        const bytes = readFileSync(join(TEMP_PATH, fileName));
        const size = screenshotSize(bytes);
        assertCapture({
          assert,
          game,
          phase,
          viewport,
          probe,
          errors,
          size,
        });
        records.push({
          phase,
          game: game.id,
          viewport: viewport.name,
          file: `${EVIDENCE_DIR}/${fileName}`,
          fileName,
          width: size.width,
          height: size.height,
          bytes: bytes.length,
          sha256: sha256(bytes),
          fullPage: viewport.fullPage,
          viewportPixels: { width: viewport.width, height: viewport.height },
          dpr: viewport.dpr,
          probe,
          assertions,
        });
      } finally {
        await context.close();
      }
    }
  }
}

function scenarioReport(game) {
  return {
    game: game.id,
    name: game.name,
    url: game.url,
    steps: [
      'open a fresh browser context with no saved round',
      'load the fixed debug route for this game',
      'wait for the real READY screen (or the static Zhen Sha debug frame) and fonts',
      'capture the viewport without clicking or pressing any key',
    ],
    viewports: VIEWPORT_NAMES,
    saveState: 'fresh: localStorage has no playground:* run save in either phase',
  };
}

const beforeManifest = createProductTreeManifest(BEFORE_PATH, BEFORE_COMMIT);
const afterManifest = createProductTreeManifest(AFTER_PATH, AFTER_COMMIT);
const beforeTree = prepareTree(BEFORE_PATH, 'before', {
  commits: { before: BEFORE_COMMIT, after: AFTER_COMMIT },
});
const afterTree = prepareTree(AFTER_PATH, 'after', {
  commits: { before: BEFORE_COMMIT, after: AFTER_COMMIT },
});
check(
  beforeTree.productTreeSha256 === BEFORE_PRODUCT_TREE_SHA256 &&
    beforeTree.fileCount === BEFORE_FILE_COUNT &&
    beforeManifest.productTreeSha256 === BEFORE_PRODUCT_TREE_SHA256 &&
    beforeManifest.fileCount === BEFORE_FILE_COUNT &&
    digestProductTreeFiles(beforeManifest.files) === BEFORE_PRODUCT_TREE_SHA256,
  `before product tree drifted: ${beforeTree.productTreeSha256} (${String(beforeTree.fileCount)} files)`,
);
check(
  afterTree.productTreeSha256 === AFTER_PRODUCT_TREE_SHA256 &&
    afterTree.fileCount === AFTER_FILE_COUNT &&
    afterManifest.productTreeSha256 === AFTER_PRODUCT_TREE_SHA256 &&
    afterManifest.fileCount === AFTER_FILE_COUNT &&
    digestProductTreeFiles(afterManifest.files) === AFTER_PRODUCT_TREE_SHA256,
  `after product tree drifted: ${afterTree.productTreeSha256} (${String(afterTree.fileCount)} files)`,
);
buildTree(BEFORE_PATH, `before (${BEFORE_SHORT})`);
buildTree(AFTER_PATH, `after (${AFTER_SHORT})`);

rmSync(TEMP_PATH, { recursive: true, force: true });
mkdirSync(TEMP_PATH, { recursive: true });

let browser = null;
let server = null;
const records = [];
let published = false;
try {
  browser = await launchCaptureBrowser('chromium');
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  server = startPreview(BEFORE_PATH, { port: PORT });
  await waitForPreviewServer(server, {
    origin: ORIGIN,
    port: PORT,
    timeoutMs: 60_000,
  });
  await capturePhase(browser, 'before', ORIGIN, records);
  await stopPreview(server);
  server = null;

  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  server = startPreview(AFTER_PATH, { port: PORT });
  await waitForPreviewServer(server, {
    origin: ORIGIN,
    port: PORT,
    timeoutMs: 60_000,
  });
  await capturePhase(browser, 'after', ORIGIN, records);
  await stopPreview(server);
  server = null;

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const captures = records.sort((left, right) =>
    left.file.localeCompare(right.file),
  );
  const assertions = {
    before: Object.fromEntries(
      captures
        .filter((row) => row.phase === 'before')
        .map((row) => [`${row.game} ${row.viewport}`, row.assertions]),
    ),
    after: Object.fromEntries(
      captures
        .filter((row) => row.phase === 'after')
        .map((row) => [`${row.game} ${row.viewport}`, row.assertions]),
    ),
  };
  const report = {
    script: SCRIPT_NAME,
    issue: 1691,
    subtask: 't2',
    title:
      '六款游戏键盘入口/操作提示 Before / After 真实视觉证据（Issue #1691 / 子任务 t2）',
    captureCommand: CAPTURE_COMMAND,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_SHORT,
    provenance: {
      before: {
        root: BEFORE_ROOT,
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_FILE_COUNT,
        manifest: BEFORE_PRODUCT_TREE_NAME,
        sources: sourceHashes(beforeManifest),
      },
      after: {
        root: AFTER_ROOT,
        commit: AFTER_COMMIT,
        short: AFTER_SHORT,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_FILE_COUNT,
        manifest: AFTER_PRODUCT_TREE_NAME,
        sources: sourceHashes(afterManifest),
      },
    },
    environment: buildCaptureEnvironment({
      browserVersion: browser.version(),
      theme: PLAN_1570_CAPTURE_ENVIRONMENT.theme,
      reducedMotion: PLAN_1570_CAPTURE_ENVIRONMENT.reducedMotion,
      locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
      timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
    }),
    clock: FIXED_CLOCK,
    viewports: VIEWPORTS.map((viewport) => ({
      name: viewport.name,
      width: viewport.width,
      height: viewport.height,
      dpr: viewport.dpr,
      fullPage: viewport.fullPage,
    })),
    scenarios: GAMES.map(scenarioReport),
    captures,
    assertions,
  };

  mkdirSync(EVIDENCE_PATH, { recursive: true });
  for (const row of captures) {
    renameSync(
      join(TEMP_PATH, row.fileName),
      join(EVIDENCE_PATH, row.fileName),
    );
  }
  writeReportAtomically(join(EVIDENCE_PATH, REPORT_NAME), report);
  writeReportAtomically(join(EVIDENCE_PATH, BEFORE_PRODUCT_TREE_NAME), beforeManifest);
  writeReportAtomically(join(EVIDENCE_PATH, AFTER_PRODUCT_TREE_NAME), afterManifest);
  published = true;
  rmSync(TEMP_PATH, { recursive: true, force: true });
  console.log(
    `wrote ${String(captures.length)} captures, ${REPORT_NAME} and both product-tree manifests to ${EVIDENCE_DIR}`,
  );
} finally {
  if (!published) {
    rmSync(TEMP_PATH, { recursive: true, force: true });
  }
  await closeCaptureBrowser(browser);
  await stopPreview(server);
}

check(
  existsSync(join(EVIDENCE_PATH, REPORT_NAME)),
  `missing ${EVIDENCE_DIR}/${REPORT_NAME} after capture`,
);
