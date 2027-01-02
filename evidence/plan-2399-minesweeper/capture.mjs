#!/usr/bin/env node
/**
 * Before / After evidence capture for the Minesweeper and online Minesweeper
 * room large-text adaptation (Issue #2399 / subtask t3).
 *
 * Before is the archived baseline product tree `d11de418`: the page keeps its
 * normal 16px stylesheet and the script sets the root font size to 24px in the
 * page (20px for the `large` pairs), reproducing the clipping and overflow the
 * issue reports. After is the pinned product tree of this task with the real
 * `settings.textScale` setting seeded in `localStorage`, so the application
 * itself applies `html[data-text-scale="large" | "xlarge"]`.
 *
 * Both trees are archived on the host and validated against a fixed product
 * tree sha256, rebuilt in the fixed Playwright container and served by Vite
 * preview. The single-player scenes are the real `#/games/minesweeper` route;
 * the online room scenes are the real `#/online/minesweeper` route with the
 * documented WebSocket seam intercepted deterministically (`page.routeWebSocket`)
 * so the committed frames do not depend on a live room server, a random room
 * id or the wall clock. No image is mocked or edited by hand.
 *
 * Reproduce on the host, from the repository root:
 *
 *   mkdir -p .plan/plan-2399-minesweeper-before .plan/plan-2399-minesweeper-after
 *   git archive <BEFORE_COMMIT> | tar -x -C .plan/plan-2399-minesweeper-before
 *   git archive <AFTER_COMMIT> | tar -x -C .plan/plan-2399-minesweeper-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2399-minesweeper/capture.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_IMAGE_TAG_VAR,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_REPO_ROOT,
  PLAYWRIGHT_IMAGE_PIN,
} from '../../scripts/lib/capture-env.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureStableBytes,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-2399-minesweeper/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2399-minesweeper';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2399-minesweeper-before';
const AFTER_ROOT = '.plan/plan-2399-minesweeper-after';
const DEFAULT_PREVIEW_PORT = 4821;

const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const BEFORE_SHORT = 'd11de418';
const AFTER_PRODUCT_COMMIT = '378f6fb6b480194f461ea5390ecef284ce1ea2f6';
const AFTER_PRODUCT_SHORT = '378f6fb6';
const BEFORE_PRODUCT_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_PRODUCT_TREE_SHA256 =
  '3187d098feac35a10517e3ce640537a3d67d79ed886e764690aa22bc7ce06554';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 207;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
/** Fixed page clock; the online fixtures use the same instant for deadlines. */
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const NOW = FIXED_NOW_MS;
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const STORAGE_KEYS = Object.freeze({
  textScale: 'playground:v1:settings.textScale',
});

/**
 * Deterministic online room fixture. The room id, player ids, board and
 * deadlines are fixed so screenshots and their sha256 stay reproducible.
 */
const ONLINE_ROOM_ID = 'room_2399_minesweeper';
const ONLINE_HOST_ID = 'player_host';
const ONLINE_GUEST_ID = 'player_guest';
const ONLINE_SEAT_KEY = `minesweeper.online.seat:${ONLINE_ROOM_ID}`;
const ONLINE_CONFIG = Object.freeze({
  rows: 9,
  cols: 9,
  mines: 10,
  firstClickSafe: true,
});
const ONLINE_SEAT = JSON.stringify({
  roomId: ONLINE_ROOM_ID,
  playerToken: 'evidence-seat-token',
  displayName: '小明',
  role: 'host',
});

function hostPlayer(overrides = {}) {
  return {
    playerId: ONLINE_HOST_ID,
    displayName: '小明',
    ready: true,
    presence: 'online',
    isHost: true,
    ...overrides,
  };
}

function guestPlayer(overrides = {}) {
  return {
    playerId: ONLINE_GUEST_ID,
    displayName: '阿花',
    ready: true,
    presence: 'online',
    isHost: false,
    ...overrides,
  };
}

function seriesRound(round, matchId, winnerId, firstMoverId) {
  return {
    round,
    matchId,
    winnerId,
    loserId: winnerId === null ? null : winnerId === ONLINE_HOST_ID ? ONLINE_GUEST_ID : ONLINE_HOST_ID,
    reason: 'mine-hit',
    firstMoverId,
  };
}

function playingSeries() {
  return {
    bestOf: 3,
    winsRequired: 2,
    maxRounds: 3,
    round: 2,
    wins: { [ONLINE_HOST_ID]: 1, [ONLINE_GUEST_ID]: 0 },
    firstMoverId: ONLINE_GUEST_ID,
    decided: false,
    winnerId: null,
    history: [seriesRound(1, 'match_2399_1', ONLINE_HOST_ID, ONLINE_HOST_ID)],
  };
}

function finishedSeries() {
  return {
    bestOf: 3,
    winsRequired: 2,
    maxRounds: 3,
    round: 3,
    wins: { [ONLINE_HOST_ID]: 2, [ONLINE_GUEST_ID]: 1 },
    firstMoverId: ONLINE_HOST_ID,
    decided: true,
    winnerId: ONLINE_HOST_ID,
    history: [
      seriesRound(1, 'match_2399_1', ONLINE_HOST_ID, ONLINE_HOST_ID),
      seriesRound(2, 'match_2399_2', ONLINE_GUEST_ID, ONLINE_GUEST_ID),
      seriesRound(3, 'match_2399_3', ONLINE_HOST_ID, ONLINE_HOST_ID),
    ],
  };
}

function redactedBoard() {
  const rows = [];
  for (let row = 0; row < ONLINE_CONFIG.rows; row += 1) {
    const cells = [];
    for (let col = 0; col < ONLINE_CONFIG.cols; col += 1) {
      const revealed = (row <= 1 && col <= 2) || (row === 2 && col === 2);
      cells.push({
        row,
        col,
        revealed,
        flagged: row === 4 && col === 4,
        adjacentMines: revealed ? (row + col) % 3 : 0,
      });
    }
    rows.push(cells);
  }
  return rows;
}

function onlineFrames(kind) {
  if (kind === 'waiting') {
    return [
      {
        type: 'room_state',
        roomId: ONLINE_ROOM_ID,
        seq: 4,
        state: 'waiting',
        hostId: ONLINE_HOST_ID,
        capacity: 2,
        players: [
          hostPlayer({ ready: false }),
          guestPlayer({ ready: true }),
        ],
        config: ONLINE_CONFIG,
        matchId: null,
        turnPlayerId: null,
        joinDeadlineAt: NOW + 90_000,
        deadlineAt: null,
        stateReason: null,
      },
    ];
  }
  if (kind === 'playing') {
    return [
      {
        type: 'room_state',
        roomId: ONLINE_ROOM_ID,
        seq: 9,
        state: 'playing',
        hostId: ONLINE_HOST_ID,
        capacity: 2,
        players: [hostPlayer(), guestPlayer()],
        config: ONLINE_CONFIG,
        matchId: 'match_2399_2',
        turnPlayerId: ONLINE_HOST_ID,
        joinDeadlineAt: NOW + 90_000,
        deadlineAt: NOW + 30_000,
        stateReason: null,
        series: playingSeries(),
      },
      {
        type: 'snapshot',
        roomId: ONLINE_ROOM_ID,
        matchId: 'match_2399_2',
        seq: 9,
        turnPlayerId: ONLINE_HOST_ID,
        turnId: 3,
        seedHash: 'evidence-seed-hash',
        deadlineAt: NOW + 30_000,
        matchDeadlineAt: NOW + 600_000,
        elapsedMs: 5_000,
        engineStatus: 'playing',
        mineCount: ONLINE_CONFIG.mines,
        remainingMines: 8,
        revealedSafeCount: 5,
        board: redactedBoard(),
      },
    ];
  }
  return [
    {
      type: 'room_state',
      roomId: ONLINE_ROOM_ID,
      seq: 20,
      state: 'finished',
      hostId: ONLINE_HOST_ID,
      capacity: 2,
      players: [hostPlayer(), guestPlayer()],
      config: ONLINE_CONFIG,
      matchId: 'match_2399_3',
      turnPlayerId: ONLINE_HOST_ID,
      joinDeadlineAt: NOW + 90_000,
      deadlineAt: NOW + 30_000,
      stateReason: null,
      series: finishedSeries(),
    },
    {
      type: 'end',
      roomId: ONLINE_ROOM_ID,
      seq: 20,
      matchId: 'match_2399_3',
      reason: 'mine-hit',
      winnerId: ONLINE_HOST_ID,
      loserId: ONLINE_GUEST_ID,
      finalSnapshot: [],
      seed: 42,
      stats: {
        turnCount: 8,
        revealedSafeCount: 5,
        flagsPlaced: 2,
        durationMs: 125_000,
      },
    },
  ];
}

/**
 * Real Minesweeper debug fixture: exactly ten mines so the first click on
 * (0, 0) explodes immediately (`safeFirst=0` disables first-click safety).
 */
const MINESWEEPER_DEBUG_MINES =
  '0,0;0,1;0,2;0,3;0,4;0,5;0,6;0,7;0,8;1,0';
const MINESWEEPER_ROUTE = `#/games/minesweeper?debug=1&seed=1&safeFirst=0&mines=${MINESWEEPER_DEBUG_MINES}`;

const SCENES = Object.freeze({
  'minesweeper-ready': {
    kind: 'minesweeper',
    route: MINESWEEPER_ROUTE,
    waitFor: '[data-testid="minesweeper-board"]',
    label:
      '扫雷 READY 页（HUD、棋盘、指针提示、难度预设/自定义表单、状态与记录面板）',
    scrollTo: null,
  },
  'minesweeper-difficulty': {
    kind: 'minesweeper',
    route: MINESWEEPER_ROUTE,
    waitFor: '[data-testid="minesweeper-board"]',
    label: '扫雷难度面板（三档预设按钮、自定义行/列/雷数输入与提交按钮）',
    scrollTo: '[data-testid="custom-difficulty-form"]',
    keyAction: '[data-testid="custom-difficulty-submit"]',
  },
  'minesweeper-result': {
    kind: 'minesweeper',
    route: MINESWEEPER_ROUTE,
    waitFor: '[data-testid="minesweeper-board"]',
    label: '扫雷结算覆盖层（结算标题、再来一局、保存战报与挑战动作）',
    prepare: 'explode',
    scrollTo: '.minesweeper-overlay-actions',
    keyActionGroup: '.minesweeper-overlay-actions .button',
  },
  'minesweeper-touch': {
    kind: 'minesweeper',
    route: MINESWEEPER_ROUTE,
    waitFor: '[data-testid="minesweeper-board"]',
    touch: true,
    label: '扫雷触屏提示与长按说明（touch hint 与触屏重开按钮）',
    scrollTo: '[data-testid="touch-hint"]',
    keyAction: '[data-testid="mobile-restart-button"]',
  },
  'minesweeper-resume': {
    kind: 'minesweeper',
    route: MINESWEEPER_ROUTE,
    waitFor: '[data-testid="minesweeper-board"]',
    prepare: 'resume',
    label: '扫雷续玩提示覆盖层（继续上一局/重新开始按钮）',
    scrollTo: '.minesweeper-overlay-actions',
    keyActionGroup: '.minesweeper-overlay-actions .button',
  },
  'online-landing': {
    kind: 'online',
    fixture: null,
    route: '#/online/minesweeper',
    waitFor: '[data-testid="create-form"]',
    label: '联机扫雷入口（创建房间/加入房间表单与难度预设选择）',
    scrollTo: '.online-room__forms',
    keyActionGroup: '.online-room__forms .button',
  },
  'online-waiting': {
    kind: 'online',
    fixture: 'waiting',
    route: `#/online/minesweeper?room=${ONLINE_ROOM_ID}`,
    waitFor: '[data-testid="online-room"][data-phase="waiting"]',
    label: '联机扫雷等待界面（房间号、邀请链接、玩家列表与准备/开始/离房）',
    scrollTo: '[data-testid="waiting"] .online-room__actions',
    keyActionGroup: '[data-testid="waiting"] .online-room__actions .button',
  },
  'online-playing': {
    kind: 'online',
    fixture: 'playing',
    route: `#/online/minesweeper?room=${ONLINE_ROOM_ID}`,
    waitFor: '[data-testid="online-room"][data-phase="playing"]',
    extraWaitFor: '[data-testid="playing"] .online-board__cell',
    label: '联机扫雷对局界面（回合提示、HUD、系列比分、棋盘、插旗模式）',
    scrollTo: '[data-testid="online-board-flag-mode"]',
    keyAction: '[data-testid="online-board-flag-mode"]',
  },
  'online-finished': {
    kind: 'online',
    fixture: 'finished',
    route: `#/online/minesweeper?room=${ONLINE_ROOM_ID}`,
    waitFor: '[data-testid="online-room"][data-phase="finished"]',
    extraWaitFor: '[data-testid="result-outcome"]',
    label: '联机扫雷结算界面（胜负、统计、系列比分与再来一轮系列赛/返回大厅）',
    scrollTo: '[data-testid="finished"] .online-room__actions',
    keyActionGroup: '[data-testid="finished"] .online-room__actions .button',
  },
});

const SHOTS = Object.freeze([
  { scene: 'minesweeper-ready', tier: 'large', viewport: '1440x1000' },
  { scene: 'minesweeper-ready', tier: 'xlarge', viewport: '1440x1000' },
  { scene: 'minesweeper-ready', tier: 'large', viewport: '320x640' },
  { scene: 'minesweeper-ready', tier: 'xlarge', viewport: '320x640' },
  { scene: 'minesweeper-difficulty', tier: 'xlarge', viewport: '320x640' },
  { scene: 'minesweeper-result', tier: 'xlarge', viewport: '320x640' },
  { scene: 'minesweeper-touch', tier: 'xlarge', viewport: '320x640' },
  { scene: 'minesweeper-resume', tier: 'xlarge', viewport: '1440x1000' },
  { scene: 'minesweeper-resume', tier: 'xlarge', viewport: '320x640' },
  { scene: 'online-landing', tier: 'large', viewport: '1440x1000' },
  { scene: 'online-landing', tier: 'xlarge', viewport: '1440x1000' },
  { scene: 'online-landing', tier: 'large', viewport: '320x640' },
  { scene: 'online-landing', tier: 'xlarge', viewport: '320x640' },
  { scene: 'online-waiting', tier: 'xlarge', viewport: '320x640' },
  { scene: 'online-playing', tier: 'xlarge', viewport: '320x640' },
  { scene: 'online-finished', tier: 'xlarge', viewport: '320x640' },
]);

const CAPTURE_TARGET = CAPTURE_TARGET_IDS.DESKTOP;
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = CAPTURE_REPO_ROOT;
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_PORT = BEFORE_PORT + 1;
if (AFTER_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${BEFORE_PORT} leaves no free port for the After preview; ` +
      `use ${DEFAULT_PREVIEW_PORT} or below 65534.`,
  );
}

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

function absoluteRoot(root) {
  return resolve(REPO_ROOT, root);
}

function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  if (existsSync(link)) {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink()) {
      if (readlinkSync(link) === NODE_MODULES) {
        return;
      }
      unlinkSync(link);
    } else {
      check(
        false,
        `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
          'checkout dependency link; remove it and re-run (do not copy node_modules).',
      );
    }
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function prepareRoot(root, phase) {
  const absolute = absoluteRoot(root);
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_PRODUCT_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const expectedCount =
    phase === 'before' ? BEFORE_PRODUCT_FILE_COUNT : AFTER_PRODUCT_FILE_COUNT;
  const prepareCommand = `git archive ${commit} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(absolute, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract it on the ` +
      `host first: ${prepareCommand}`,
  );
  const tree = computeProductTreeDigest(absolute, { prepareCommand });
  const fileCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && fileCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${String(fileCount)} files) != pinned ${expectedTree} ` +
      `(${String(expectedCount)} files); re-extract with "${prepareCommand}".`,
  );
  return {
    commit,
    short: phase === 'before' ? BEFORE_SHORT : AFTER_PRODUCT_SHORT,
    root: displayRoot(absolute),
    productTreeSha256: tree.sha256,
    fileCount,
  };
}

function buildTree(tree, phase) {
  const absolute = absoluteRoot(tree.root);
  linkSharedDependencies(absolute);
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree first.`);
  }
  console.log(`building ${phase} (${tree.short}): ${tree.root}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: absolute,
    stdio: 'inherit',
  });
  check(
    built.status === 0,
    `${phase} vite build failed with status ${String(built.status)}.`,
  );
  const pwa = spawnSync(
    process.execPath,
    [join(absolute, 'scripts', 'generate-pwa.mjs')],
    { cwd: absolute, stdio: 'inherit' },
  );
  check(
    pwa.status === 0,
    `${phase} PWA generation failed with status ${String(pwa.status)}.`,
  );
}

function startPreview(tree, port) {
  return spawn(
    process.execPath,
    [
      VITE_ENTRY,
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: absoluteRoot(tree.root), stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

async function stopPreview(child) {
  if (child === null || child.exitCode !== null) {
    return;
  }
  child.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolvePromise();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
}

function pngSize(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'capture did not produce a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function expectedRootFontPx(tier) {
  return tier === 'xlarge' ? 24 : 20;
}

async function prepareScene(page, scene, beforeFontPx = null) {
  if (scene.prepare === 'explode') {
    await page.getByTestId('cell-0-0').click();
    await page.locator('.minesweeper-overlay:not([hidden])').waitFor({
      state: 'visible',
    });
    await page
      .locator('.minesweeper-overlay-actions [data-testid="overlay-primary"]')
      .waitFor({ state: 'visible' });
  }
  if (scene.prepare === 'resume') {
    await page.getByTestId('cell-1-1').click();
    await page.waitForFunction(
      () => window.localStorage.getItem('playground:v1:minesweeper.run') !== null,
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="run-resume-prompt"]', {
      state: 'visible',
    });
    if (beforeFontPx !== null) {
      await page.evaluate((px) => {
        document.documentElement.style.fontSize = `${String(px)}px`;
      }, beforeFontPx);
    }
  }
  if (scene.kind === 'online' && scene.fixture !== null) {
    await page.getByTestId('join-room').click();
    await page.waitForSelector(scene.waitFor, { state: 'visible' });
  }
  if (scene.extraWaitFor !== undefined) {
    await page.waitForSelector(scene.extraWaitFor, { state: 'visible' });
  }
  await page.waitForSelector(scene.waitFor, { state: 'visible' });
  if (scene.scrollTo !== null) {
    await page.evaluate((selector) => {
      const node = document.querySelector(selector);
      if (node === null) {
        throw new Error(`scroll target ${selector} is missing`);
      }
      node.scrollIntoView({ block: 'center', inline: 'center' });
    }, scene.scrollTo);
  }
  await settleCapturePaint(page);
}

/**
 * Read the tier, computed font sizes, key control boxes, overflow, clipping and
 * board geometry from the real page before the screenshot is written.
 */
async function readPageState(page, spec, scene) {
  return page.evaluate(
    ({ viewport, sceneSpec }) => {
      const root = document.documentElement;
      const body = document.body;
      const view = document.querySelector('#view');
      const rootStyle = getComputedStyle(root);
      const element = (selector) => document.querySelector(selector);
      const exists = (selector) => element(selector) !== null;
      const count = (selector) => document.querySelectorAll(selector).length;
      const text = (selector) => {
        const node = element(selector);
        return node === null ? null : (node.textContent ?? '').trim();
      };
      const styleOf = (selector, property) => {
        const node = element(selector);
        return node === null
          ? null
          : getComputedStyle(node).getPropertyValue(property);
      };
      const selectorFor = (node) => {
        if (!(node instanceof HTMLElement)) {
          return node.tagName.toLowerCase();
        }
        const testid = node.getAttribute('data-testid');
        if (testid !== null && testid !== '') {
          return `[data-testid="${testid}"]`;
        }
        const tag = node.tagName.toLowerCase();
        const id = node.id === '' ? '' : `#${node.id}`;
        const className =
          typeof node.className === 'string' ? node.className.trim() : '';
        const classes =
          className === ''
            ? ''
            : `.${className.split(/\s+/).slice(0, 2).join('.')}`;
        return `${tag}${id}${classes}`;
      };
      const rectOf = (selector) => {
        const node = element(selector);
        if (node === null) {
          return null;
        }
        const box = node.getBoundingClientRect();
        return {
          left: Math.round(box.left * 10) / 10,
          top: Math.round(box.top * 10) / 10,
          right: Math.round(box.right * 10) / 10,
          bottom: Math.round(box.bottom * 10) / 10,
          width: Math.round(box.width * 10) / 10,
          height: Math.round(box.height * 10) / 10,
        };
      };
      const firstVisible = (selector) => {
        for (const node of document.querySelectorAll(selector)) {
          if (!(node instanceof HTMLElement)) {
            continue;
          }
          const style = getComputedStyle(node);
          const box = node.getBoundingClientRect();
          if (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            box.width > 0 &&
            box.height > 0
          ) {
            return node;
          }
        }
        return null;
      };
      const fontOf = (selector) => {
        const node = firstVisible(selector);
        return node === null ? null : getComputedStyle(node).fontSize;
      };
      const isWithinViewportX = (box) =>
        box.left >= -1 && box.right <= viewport.width + 1;
      const isWithinViewportY = (box) =>
        box.top >= -1 && box.bottom <= viewport.height + 1;
      const isHitTestable = (node, box) => {
        const centerX = box.left + box.width / 2;
        const centerY = box.top + box.height / 2;
        if (
          centerX < 0 ||
          centerX > viewport.width ||
          centerY < 0 ||
          centerY > viewport.height
        ) {
          return false;
        }
        const hit = document.elementFromPoint(centerX, centerY);
        return hit !== null && (hit === node || node.contains(hit));
      };

      const controls = [];
      for (const node of document.querySelectorAll(
        '#view button, #view input, #view select, #view textarea, #view .back-link',
      )) {
        if (!(node instanceof HTMLElement)) {
          continue;
        }
        if (
          node.classList.contains('minesweeper-cell') ||
          node.classList.contains('online-board__cell')
        ) {
          continue;
        }
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          box.width <= 0 ||
          box.height <= 0
        ) {
          continue;
        }
        const hiddenAncestor = node.closest('[hidden]');
        if (
          hiddenAncestor !== null &&
          getComputedStyle(hiddenAncestor).display === 'none'
        ) {
          continue;
        }
        let clippedX = false;
        let clippedY = false;
        let clippedBy = null;
        for (
          let ancestor = node.parentElement;
          ancestor !== null && ancestor !== body;
          ancestor = ancestor.parentElement
        ) {
          const ancestorStyle = getComputedStyle(ancestor);
          const ancestorBox = ancestor.getBoundingClientRect();
          if (
            ancestorStyle.overflowX !== 'visible' &&
            (box.right > ancestorBox.right + 1 ||
              box.left < ancestorBox.left - 1)
          ) {
            clippedX = true;
            clippedBy = selectorFor(ancestor);
            break;
          }
          if (
            (ancestorStyle.overflowY === 'hidden' ||
              ancestorStyle.overflowY === 'clip') &&
            (box.bottom > ancestorBox.bottom + 1 ||
              box.top < ancestorBox.top - 1)
          ) {
            clippedY = true;
            clippedBy = selectorFor(ancestor);
            break;
          }
        }
        controls.push({
          selector: selectorFor(node),
          tag: node.tagName.toLowerCase(),
          text: (node.textContent ?? '').trim().slice(0, 40),
          left: Math.round(box.left * 10) / 10,
          top: Math.round(box.top * 10) / 10,
          right: Math.round(box.right * 10) / 10,
          bottom: Math.round(box.bottom * 10) / 10,
          width: Math.round(box.width * 10) / 10,
          height: Math.round(box.height * 10) / 10,
          withinViewportX: isWithinViewportX(box),
          withinViewportY: isWithinViewportY(box),
          hitTarget44: box.width >= 44 && box.height >= 44,
          hitTestable: isHitTestable(node, box),
          clippedX,
          clippedY,
          clippedBy,
        });
      }

      const hitTestableControls = controls.filter(
        (control) => control.hitTestable,
      );
      const overlaps = [];
      for (let i = 0; i < hitTestableControls.length; i += 1) {
        for (let j = i + 1; j < hitTestableControls.length; j += 1) {
          const left = hitTestableControls[i];
          const right = hitTestableControls[j];
          const overlapX =
            Math.min(left.right, right.right) -
            Math.max(left.left, right.left);
          const overlapY =
            Math.min(left.bottom, right.bottom) -
            Math.max(left.top, right.top);
          if (overlapX > 1 && overlapY > 1) {
            overlaps.push({
              a: left.selector,
              b: right.selector,
              overlapX: Math.round(overlapX),
              overlapY: Math.round(overlapY),
            });
          }
        }
      }

      const groupRects = (selector) => {
        if (selector === null) {
          return [];
        }
        return [...document.querySelectorAll(selector)]
          .filter((node) => node instanceof HTMLElement)
          .map((node) => {
            const style = getComputedStyle(node);
            const box = node.getBoundingClientRect();
            if (
              style.display === 'none' ||
              style.visibility === 'hidden' ||
              box.width <= 0 ||
              box.height <= 0
            ) {
              return null;
            }
            return {
              selector: selectorFor(node),
              text: (node.textContent ?? '').trim().slice(0, 40),
              left: Math.round(box.left * 10) / 10,
              top: Math.round(box.top * 10) / 10,
              right: Math.round(box.right * 10) / 10,
              bottom: Math.round(box.bottom * 10) / 10,
              width: Math.round(box.width * 10) / 10,
              height: Math.round(box.height * 10) / 10,
              fullyVisible:
                box.left >= -1 &&
                box.right <= viewport.width + 1 &&
                box.top >= -1 &&
                box.bottom <= viewport.height + 1,
              hitTarget44: box.width >= 44 && box.height >= 44,
              hitTestable: isHitTestable(node, box),
            };
          })
          .filter((item) => item !== null);
      };

      const keyAction = groupRects(
        sceneSpec.keyAction === undefined ? null : sceneSpec.keyAction,
      );
      const keyActionGroup = groupRects(
        sceneSpec.keyActionGroup === undefined
          ? null
          : sceneSpec.keyActionGroup,
      );

      const viewOverflow = [];
      if (view !== null) {
        for (const node of view.querySelectorAll('*')) {
          if (!(node instanceof HTMLElement)) {
            continue;
          }
          const box = node.getBoundingClientRect();
          if (box.width <= 0 || box.height <= 0) {
            continue;
          }
          if (box.right > viewport.width + 1 || box.left < -1) {
            viewOverflow.push({
              selector: selectorFor(node),
              left: Math.round(box.left * 10) / 10,
              right: Math.round(box.right * 10) / 10,
              width: Math.round(box.width * 10) / 10,
            });
          }
        }
      }

      const horizontalScrollContainers = [];
      const clippedText = [];
      if (view !== null) {
        for (const node of view.querySelectorAll('*')) {
          if (!(node instanceof HTMLElement)) {
            continue;
          }
          const style = getComputedStyle(node);
          const screenReaderOnly =
            node.classList.contains('sr-only') ||
            node.closest('.sr-only') !== null ||
            node.getAttribute('data-testid') === 'announcer';
          if (
            !screenReaderOnly &&
            style.overflowX !== 'visible' &&
            node.scrollWidth > node.clientWidth + 1
          ) {
            horizontalScrollContainers.push({
              selector: selectorFor(node),
              clientWidth: node.clientWidth,
              scrollWidth: node.scrollWidth,
            });
          }
          if (
            !screenReaderOnly &&
            (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
            node.clientWidth > 1 &&
            node.scrollWidth > node.clientWidth + 2
          ) {
            clippedText.push({
              selector: selectorFor(node),
              axis: 'x',
              clientWidth: node.clientWidth,
              scrollWidth: node.scrollWidth,
            });
          }
          if (
            !screenReaderOnly &&
            (style.overflowY === 'hidden' || style.overflowY === 'clip') &&
            node.clientHeight > 1 &&
            node.scrollHeight > node.clientHeight + 2
          ) {
            clippedText.push({
              selector: selectorFor(node),
              axis: 'y',
              clientHeight: node.clientHeight,
              scrollHeight: node.scrollHeight,
            });
          }
        }
      }

      const boardGeometry =
        sceneSpec.kind === 'minesweeper'
          ? {
              kind: 'minesweeper',
              stage: rectOf('[data-testid="minesweeper-stage"]'),
              board: rectOf('[data-testid="minesweeper-board"]'),
              cell: rectOf('[data-testid="cell-0-0"]'),
              cells: count('.minesweeper-cell'),
            }
          : {
              kind: 'online',
              board: rectOf('.online-board'),
              cell: rectOf('.online-board__cell'),
              cells: count('.online-board__cell'),
              flagMode: rectOf('[data-testid="online-board-flag-mode"]'),
            };

      const touchHint = firstVisible('[data-testid="touch-hint"]');
      const pointerHint = firstVisible('.minesweeper-pointer-hint');

      return {
        tier: root.dataset.textScale ?? null,
        rootFontSize: rootStyle.fontSize,
        rootInlineFontSize: root.style.fontSize,
        bodyFontSize: getComputedStyle(body).fontSize,
        rootScrollWidth: root.scrollWidth,
        rootClientWidth: root.clientWidth,
        bodyScrollWidth: body.scrollWidth,
        bodyClientWidth: body.clientWidth,
        rootOverflowX: root.scrollWidth > root.clientWidth + 1,
        viewOverflow,
        horizontalScrollContainers,
        clippedText,
        controls,
        hitTestableControls: hitTestableControls.map(
          (control) => control.selector,
        ),
        overlaps,
        keyAction,
        keyActionGroup,
        boardGeometry,
        sampleFonts: {
          statLabel: fontOf('.minesweeper-stat dt'),
          statValue: fontOf('.minesweeper-stat dd'),
          hint: fontOf('.minesweeper-hint'),
          preset: fontOf('.minesweeper-preset'),
          overlayTitle: fontOf('.minesweeper-overlay-card h2'),
          roomTitle: fontOf('.online-room__card h2'),
          seriesScore: fontOf('.online-room__series-score'),
          roomHint: fontOf('.online-room__hint'),
          boardHint: fontOf('.online-board__hint'),
          flagMode: fontOf('[data-testid="online-board-flag-mode"]'),
        },
        scroll: {
          x: Math.round(window.scrollX * 10) / 10,
          y: Math.round(window.scrollY * 10) / 10,
        },
        sceneState: {
          viewClass: view === null ? null : view.className,
          gameStatus: exists('.minesweeper-game')
            ? element('.minesweeper-game')?.getAttribute('data-status') ?? null
            : null,
          overlayVisible: exists(
            '.minesweeper-overlay:not([hidden])',
          ),
          overlayTitle: text('[data-testid="overlay-title"]'),
          overlayActions: count('.minesweeper-overlay-actions .button'),
          overlayCard: rectOf('.minesweeper-overlay-card'),
          overlayActionsRect: rectOf('.minesweeper-overlay-actions'),
          difficultyPresets: count('.minesweeper-preset'),
          customFields: count('.minesweeper-field input'),
          touchHintVisible: touchHint !== null,
          pointerHintVisible: pointerHint !== null,
          touchActionsDisplay: styleOf('.minesweeper-touch-actions', 'display'),
          onlinePhase: exists('[data-testid="online-room"]')
            ? element('[data-testid="online-room"]')?.getAttribute('data-phase') ??
              null
            : null,
          onlineRoomId: text('[data-testid="room-id"]'),
          onlineTitle: text('[data-testid="online-room"] .online-room__card:not([hidden]) h2'),
          onlineTurnOwner: text('[data-testid="turn-owner"]'),
          onlineResult: text('[data-testid="result-outcome"]'),
          onlineSeriesScore: text('[data-testid="series-score"]'),
          onlineStats: count('[data-testid="result-stats"] > div'),
          onlineJoinCountdown: text('[data-testid="join-countdown"]'),
          onlineTurnCountdown: text('[data-testid="turn-countdown"]'),
          onlineFlagMode: text('[data-testid="online-board-flag-mode"]'),
          onlineCellCount: count('.online-board__cell'),
          onlinePlayers: count('[data-testid="players"] > *'),
          onlineActions: count('.online-room__card:not([hidden]) .online-room__actions .button'),
        },
      };
    },
    {
      viewport: { width: spec.viewportWidth, height: spec.viewportHeight },
      sceneSpec: {
        kind: scene.kind,
        keyAction: scene.keyAction ?? null,
        keyActionGroup: scene.keyActionGroup ?? null,
      },
    },
  );
}

function buildShotAssertions(phase, spec, scene, viewport, state, errors) {
  const rootPx = expectedRootFontPx(spec.tier);
  const assertions = [];
  const add = (name, pass, detail) => {
    assertions.push({ name, pass: Boolean(pass), detail: String(detail) });
  };

  add(
    'zero page errors',
    errors.pageErrors.length === 0,
    errors.pageErrors.join(' | ') || 'none',
  );
  add(
    'zero console errors',
    errors.consoleErrors.length === 0,
    errors.consoleErrors.join(' | ') || 'none',
  );
  add(
    'root font size matches the requested tier',
    state.rootFontSize === `${String(rootPx)}px`,
    `expected ${String(rootPx)}px, observed ${state.rootFontSize}`,
  );
  if (phase === 'after') {
    add(
      'html[data-text-scale] matches the seeded setting',
      state.tier === spec.tier,
      `expected ${spec.tier}, observed ${String(state.tier)}`,
    );
  } else {
    add(
      'baseline page sets the root font size inline',
      state.rootInlineFontSize === `${String(rootPx)}px`,
      `expected inline ${String(rootPx)}px, observed ${state.rootInlineFontSize || 'none'}`,
    );
  }

  if (scene.kind === 'minesweeper') {
    add(
      'minesweeper board and difficulty UI render',
      state.boardGeometry.cells === 81 &&
        state.sceneState.difficultyPresets === 3 &&
        state.sceneState.customFields === 3,
      `cells=${String(state.boardGeometry.cells)}, presets=${String(state.sceneState.difficultyPresets)}, customFields=${String(state.sceneState.customFields)}`,
    );
    if (scene.prepare === 'explode') {
      add(
        'terminal overlay is visible with its action buttons',
        state.sceneState.overlayVisible &&
          state.sceneState.overlayActions >= 1 &&
          state.sceneState.overlayTitle !== null,
        `visible=${String(state.sceneState.overlayVisible)}, actions=${String(state.sceneState.overlayActions)}, title=${String(state.sceneState.overlayTitle)}`,
      );
    }
    if (scene.touch === true) {
      add(
        'touch hint and touch restart action are visible',
        state.sceneState.touchHintVisible &&
          state.sceneState.touchActionsDisplay === 'flex',
        `touchHint=${String(state.sceneState.touchHintVisible)}, touchActions=${String(state.sceneState.touchActionsDisplay)}`,
      );
    }
    if (scene.prepare === 'resume') {
      add(
        'resume overlay is visible with both action buttons',
        state.sceneState.overlayVisible &&
          state.sceneState.overlayActions >= 2 &&
          state.keyActionGroup.length === 2,
        `visible=${String(state.sceneState.overlayVisible)}, actions=${String(state.sceneState.overlayActions)}, keyActionGroup=${String(state.keyActionGroup.length)}`,
      );
    }
  } else {
    const expectedPhase =
      scene.fixture === null ? 'idle' : scene.fixture;
    add(
      'online room renders the expected phase',
      state.sceneState.onlinePhase === expectedPhase,
      `expected ${expectedPhase}, observed ${String(state.sceneState.onlinePhase)}`,
    );
    if (scene.fixture === 'waiting') {
      add(
        'waiting room shows the deterministic room id, two players and its actions',
        state.sceneState.onlineRoomId === ONLINE_ROOM_ID &&
          state.sceneState.onlinePlayers === 2 &&
          state.sceneState.onlineActions === 3,
        `room=${String(state.sceneState.onlineRoomId)}, players=${String(state.sceneState.onlinePlayers)}, actions=${String(state.sceneState.onlineActions)}`,
      );
    }
    if (scene.fixture === 'playing') {
      add(
        'playing room shows the board, series score and countdown',
        state.sceneState.onlineCellCount === 81 &&
          state.sceneState.onlineSeriesScore === '1 : 0' &&
          state.sceneState.onlineTurnCountdown === '0:30',
        `cells=${String(state.sceneState.onlineCellCount)}, series=${String(state.sceneState.onlineSeriesScore)}, turn=${String(state.sceneState.onlineTurnCountdown)}`,
      );
    }
    if (scene.fixture === 'finished') {
      add(
        'finished room shows the result, stats and series score',
        state.sceneState.onlineResult !== null &&
          state.sceneState.onlineStats === 4 &&
          state.sceneState.onlineSeriesScore === '2 : 1',
        `result=${String(state.sceneState.onlineResult)}, stats=${String(state.sceneState.onlineStats)}, series=${String(state.sceneState.onlineSeriesScore)}`,
      );
    }
  }

  if (phase === 'after') {
    add(
      'document has no horizontal overflow',
      !state.rootOverflowX,
      `scrollWidth=${String(state.rootScrollWidth)}, clientWidth=${String(state.rootClientWidth)}`,
    );
    add(
      'no element inside the game view overflows horizontally',
      state.viewOverflow.length === 0,
      state.viewOverflow
        .slice(0, 5)
        .map((item) => `${item.selector}@${String(item.left)}..${String(item.right)}`)
        .join(', ') || 'none',
    );
    add(
      'no horizontal scroll container inside the game view',
      state.horizontalScrollContainers.length === 0,
      state.horizontalScrollContainers
        .slice(0, 5)
        .map(
          (item) =>
            `${item.selector}:${String(item.clientWidth)}/${String(item.scrollWidth)}`,
        )
        .join(', ') || 'none',
    );
    add(
      'no text is clipped by an overflow-hidden ancestor',
      state.clippedText.length === 0,
      state.clippedText
        .slice(0, 5)
        .map((item) => `${item.selector}(${item.axis})`)
        .join(', ') || 'none',
    );
    const badTargets = state.controls.filter(
      (control) => !control.hitTarget44,
    );
    add(
      'every visible control keeps a 44px hit target',
      badTargets.length === 0,
      badTargets
        .slice(0, 5)
        .map(
          (control) =>
            `${control.selector} ${String(control.width)}x${String(control.height)}`,
        )
        .join(', ') || `${String(state.controls.length)} controls checked`,
    );
    add(
      'hit-testable visible controls do not overlap',
      state.overlaps.length === 0,
      state.overlaps
        .slice(0, 5)
        .map(
          (item) =>
            `${item.a} x ${item.b} (${String(item.overlapX)}x${String(item.overlapY)})`,
        )
        .join(', ') || `${String(state.hitTestableControls.length)} controls checked`,
    );
    const coveredInView = state.controls.filter(
      (control) =>
        control.withinViewportX &&
        control.withinViewportY &&
        !control.hitTestable,
    );
    add(
      'outside overlays every in-viewport control is hit-testable',
      state.sceneState.overlayVisible || coveredInView.length === 0,
      coveredInView
        .slice(0, 5)
        .map((control) => `${control.selector} ${control.text}`)
        .join(', ') || `${String(state.controls.length)} controls checked`,
    );
    const outOfXV = state.controls.filter(
      (control) => !control.withinViewportX,
    );
    add(
      'every visible control stays inside the viewport horizontally',
      outOfXV.length === 0,
      outOfXV
        .slice(0, 5)
        .map(
          (control) =>
            `${control.selector}@${String(control.left)}..${String(control.right)}`,
        )
        .join(', ') || `${String(state.controls.length)} controls checked`,
    );
    const clippedControls = state.controls.filter(
      (control) => control.clippedX || control.clippedY,
    );
    add(
      'no visible control is clipped by an ancestor',
      clippedControls.length === 0,
      clippedControls
        .slice(0, 5)
        .map(
          (control) =>
            `${control.selector}${control.clippedX ? 'X' : ''}${control.clippedY ? 'Y' : ''} by ${String(control.clippedBy)}`,
        )
        .join(', ') || `${String(state.controls.length)} controls checked`,
    );
    for (const item of state.keyAction) {
      add(
        `key action ${item.selector} is fully visible with a 44px hit target`,
        item.fullyVisible && item.hitTarget44 && item.hitTestable,
        `text=${item.text}, box=${String(item.left)},${String(item.top)}..${String(item.right)},${String(item.bottom)} ${String(item.width)}x${String(item.height)}`,
      );
    }
    for (const item of state.keyActionGroup) {
      add(
        `key action group item ${item.selector} is fully visible with a 44px hit target`,
        item.fullyVisible && item.hitTarget44 && item.hitTestable,
        `text=${item.text}, box=${String(item.left)},${String(item.top)}..${String(item.right)},${String(item.bottom)} ${String(item.width)}x${String(item.height)}`,
      );
    }
  }

  return assertions;
}

const failures = (list) => list.filter((assertion) => !assertion.pass);

async function captureShot(browser, phase, origin, spec, viewport, scene) {
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: DPR,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
    hasTouch: scene.touch === true,
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });

  if (scene.kind === 'online' && scene.fixture !== null) {
    const frames = onlineFrames(scene.fixture);
    await page.routeWebSocket('**/ws', (socket) => {
      let responded = false;
      socket.onMessage((raw) => {
        if (responded) {
          return;
        }
        let type = '';
        try {
          type = JSON.parse(String(raw)).type ?? '';
        } catch {
          return;
        }
        if (type !== 'join' && type !== 'create') {
          return;
        }
        responded = true;
        for (const frame of frames) {
          socket.send(JSON.stringify(frame));
        }
      });
    });
  }

  try {
    await page.addInitScript(
      ({ seed, seatKey, seatValue }) => {
        for (const [key, value] of Object.entries(seed)) {
          window.localStorage.setItem(key, value);
        }
        if (seatKey !== null) {
          window.sessionStorage.setItem(seatKey, seatValue);
        }
      },
      {
        seed:
          phase === 'after'
            ? { [STORAGE_KEYS.textScale]: spec.tier }
            : {},
        seatKey:
          scene.kind === 'online' && scene.fixture !== null
            ? ONLINE_SEAT_KEY
            : null,
        seatValue: ONLINE_SEAT,
      },
    );
    await page.clock.setFixedTime(FIXED_NOW_MS);
    await page.goto(`${origin}/${scene.route}`, {
      waitUntil: 'domcontentloaded',
    });
    if (phase === 'before') {
      await page.evaluate((px) => {
        document.documentElement.style.fontSize = `${String(px)}px`;
      }, expectedRootFontPx(spec.tier));
    }
    await page.waitForSelector(
      scene.kind === 'online' && scene.fixture !== null
        ? '[data-testid="join-room"]'
        : scene.waitFor,
      { state: 'visible' },
    );
    await prepareScene(
      page,
      scene,
      phase === 'before' ? expectedRootFontPx(spec.tier) : null,
    );
    await settleCapturePaint(page);

    const state = await readPageState(
      page,
      { ...spec, viewportWidth: viewport.width, viewportHeight: viewport.height },
      scene,
    );
    const assertions = buildShotAssertions(
      phase,
      spec,
      scene,
      viewport,
      state,
      { pageErrors, consoleErrors },
    );
    console.log(
      JSON.stringify({
        phase,
        scene: spec.scene,
        tier: spec.tier,
        viewport: viewport.id,
        rootFontSize: state.rootFontSize,
        rootOverflowX: state.rootOverflowX,
        viewOverflow: state.viewOverflow.length,
        horizontalScrollContainers: state.horizontalScrollContainers.length,
        clippedText: state.clippedText.length,
        overlaps: state.overlaps.length,
        controls: state.controls.length,
        minControl: state.controls.reduce(
          (min, control) =>
            Math.min(min, control.width, control.height),
          Number.POSITIVE_INFINITY,
        ),
        failedAssertions: failures(assertions).map(
          (assertion) => `${assertion.name}: ${assertion.detail}`,
        ),
      }),
    );
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const png = pngSize(bytes);
    const pngSizePass =
      png.width === viewport.width && png.height === viewport.height;
    assertions.push({
      name: 'PNG dimensions equal the named viewport',
      pass: pngSizePass,
      detail: `expected ${String(viewport.width)}x${String(viewport.height)}, observed ${String(png.width)}x${String(png.height)}`,
    });
    return {
      file: `${phase}-${sceneId(spec.scene)}-${spec.tier}-${viewport.id}.png`,
      phase,
      scene: spec.scene,
      tier: spec.tier,
      route: scene.route,
      viewport: { width: viewport.width, height: viewport.height },
      viewportId: viewport.id,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      dpr: DPR,
      locale: LOCALE,
      timezone: TIMEZONE,
      state,
      png,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      assertions,
      data: bytes,
    };
  } finally {
    await context.close();
  }
}

function sceneId(id) {
  return id;
}

function stripBytes(shot) {
  const rest = { ...shot };
  delete rest.data;
  return rest;
}

function comparison(spec, viewport, left, right) {
  const bytesDiffer = left.sha256 !== right.sha256;
  return {
    scenario: spec.scene,
    tier: spec.tier,
    viewport: { width: viewport.width, height: viewport.height },
    viewportId: viewport.id,
    beforeFile: left.file,
    afterFile: right.file,
    beforeSha256: left.sha256,
    afterSha256: right.sha256,
    bytesDiffer,
  };
}

function geometryClose(left, right) {
  if (left === null || right === null) {
    return left === right;
  }
  const keys = ['width', 'height'];
  return keys.every(
    (key) => Math.abs(Number(left[key]) - Number(right[key])) <= 0.2,
  );
}

function boardGeometryEqual(before, after) {
  return (
    before.kind === after.kind &&
    before.cells === after.cells &&
    geometryClose(before.board, after.board) &&
    geometryClose(before.cell, after.cell) &&
    (before.kind !== 'minesweeper' ||
      geometryClose(before.stage, after.stage))
  );
}

function beforeDefects(shot) {
  const controls = shot.state.controls;
  return {
    rootOverflowX: shot.state.rootOverflowX,
    viewOverflow: shot.state.viewOverflow.length,
    horizontalScrollContainers:
      shot.state.horizontalScrollContainers.length,
    clippedText: shot.state.clippedText.length,
    below44: controls.filter((control) => !control.hitTarget44).length,
    clippedControls: controls.filter(
      (control) => control.clippedX || control.clippedY,
    ).length,
    controlsOffViewportX: controls.filter(
      (control) => !control.withinViewportX,
    ).length,
  };
}

function hasBeforeDefect(shot) {
  const defects = beforeDefects(shot);
  return (
    defects.rootOverflowX ||
    defects.viewOverflow > 0 ||
    defects.horizontalScrollContainers > 0 ||
    defects.clippedText > 0 ||
    defects.below44 > 0 ||
    defects.clippedControls > 0 ||
    defects.controlsOffViewportX > 0
  );
}

function hasBeforeInViewDefect(shot) {
  const defects = beforeDefects(shot);
  return (
    defects.viewOverflow > 0 ||
    defects.horizontalScrollContainers > 0 ||
    defects.clippedText > 0 ||
    defects.below44 > 0 ||
    defects.clippedControls > 0 ||
    defects.controlsOffViewportX > 0
  );
}

function writeFileAtomically(path, bytes) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeTree, 'before');
buildTree(afterTree, 'after');

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

const browser = await launchCaptureBrowser('chromium');
try {
  const screenshots = [];
  for (const [phase, tree, port] of [
    ['before', beforeTree, BEFORE_PORT],
    ['after', afterTree, AFTER_PORT],
  ]) {
    const origin = `http://127.0.0.1:${port}`;
    const server = startPreview(tree, port);
    try {
      await waitForPreviewServer(server, { origin, port });
      for (const spec of SHOTS) {
        const viewport = VIEWPORTS.find((item) => item.id === spec.viewport);
        check(viewport !== undefined, `unknown viewport ${spec.viewport}`);
        const scene = SCENES[spec.scene];
        check(scene !== undefined, `unknown scene ${spec.scene}`);
        console.log(
          `capturing ${phase} ${spec.scene} ${spec.tier} ${viewport.width}x${viewport.height}`,
        );
        screenshots.push(
          await captureShot(
            browser,
            phase,
            origin,
            { ...spec, phase },
            viewport,
            scene,
          ),
        );
      }
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = [];
  const geometryComparisons = [];
  for (const spec of SHOTS) {
    const viewport = VIEWPORTS.find((item) => item.id === spec.viewport);
    check(viewport !== undefined, `unknown viewport ${spec.viewport}`);
    const before = byFile.get(
      `before-${sceneId(spec.scene)}-${spec.tier}-${viewport.id}.png`,
    );
    const after = byFile.get(
      `after-${sceneId(spec.scene)}-${spec.tier}-${viewport.id}.png`,
    );
    check(
      before !== undefined && after !== undefined,
      `missing screenshots for comparison ${spec.scene} ${spec.tier} ${viewport.id}.`,
    );
    comparisons.push(comparison(spec, viewport, before, after));
    geometryComparisons.push({
      scenario: spec.scene,
      tier: spec.tier,
      viewportId: viewport.id,
      before: before.state.boardGeometry,
      after: after.state.boardGeometry,
      equal: boardGeometryEqual(
        before.state.boardGeometry,
        after.state.boardGeometry,
      ),
    });
  }

  const beforeShots = screenshots.filter((shot) => shot.phase === 'before');
  const narrowBefore = beforeShots.filter(
    (shot) => shot.viewport.width === 320,
  );
  const defectiveBefore = narrowBefore.filter((shot) => hasBeforeDefect(shot));
  const inViewDefectiveBefore = narrowBefore.filter((shot) =>
    hasBeforeInViewDefect(shot),
  );
  const failedShotAssertions = screenshots.flatMap((shot) =>
    failures(shot.assertions).map(
      (item) => `${shot.file}: ${item.name} (${item.detail})`,
    ),
  );

  const assertions = [
    {
      name: `all ${String(screenshots.length)} screenshots pass their per-shot DOM, layout and state assertions`,
      pass: failedShotAssertions.length === 0,
      detail:
        failedShotAssertions.slice(0, 20).join('; ') ||
        `${String(screenshots.length)} shots across 2 phases x ${String(SHOTS.length)} scene/tier/viewport combinations`,
    },
    {
      name: 'every Before / After pair has different screenshot bytes',
      pass: comparisons.every((item) => item.bytesDiffer),
      detail: comparisons
        .map(
          (item) =>
            `${item.scenario}@${item.tier}/${item.viewportId}: ${item.bytesDiffer ? 'bytes differ' : 'bytes identical'}`,
        )
        .join(', '),
    },
    {
      name: 'the baseline reproduces clipping or overflow in the 320px scenes',
      pass: defectiveBefore.length > 0,
      detail: narrowBefore
        .map(
          (shot) =>
            `${shot.file}: ${JSON.stringify(beforeDefects(shot))}`,
        )
        .join('; '),
    },
    {
      name: 'the baseline reproduces a reported in-view hit target, overflow or clipping defect in the 320px scenes',
      pass: inViewDefectiveBefore.length > 0,
      detail: narrowBefore
        .filter((shot) => hasBeforeInViewDefect(shot))
        .map(
          (shot) =>
            `${shot.file}: ${JSON.stringify(beforeDefects(shot))}`,
        )
        .join('; '),
    },
    {
      name: 'board geometry is unchanged between Before and After',
      pass: geometryComparisons.every((item) => item.equal),
      detail: geometryComparisons
        .filter((item) => !item.equal)
        .map((item) => `${item.scenario}@${item.tier}/${item.viewportId}`)
        .join(', ') || `${String(geometryComparisons.length)} pairs identical`,
    },
  ];

  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2399',
    subtask: 't3',
    title:
      'Minesweeper and online Minesweeper room large text adaptation Before / After evidence for #2399/t3',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
    beforeMode:
      'baseline product tree d11de418 with the root font size set inline in the page (large 20px / xlarge 24px)',
    afterMode:
      'this task product tree with localStorage settings.textScale seeded to the tier and html[data-text-scale] applied by the app',
    onlineMode:
      'real #/online/minesweeper route with deterministic protocol frames through page.routeWebSocket; no room server, random room id or wall clock',
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    environment: {
      source:
        process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET,
      engine: 'chromium',
      dpr: DPR,
      platform:
        process.env[CAPTURE_PLATFORM_VAR] ??
        (process.env[CAPTURE_CONTAINER_FLAG] === '1'
          ? CAPTURE_PLATFORM
          : 'unavailable'),
      imageTag: process.env[CAPTURE_IMAGE_TAG_VAR] ?? null,
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      node: process.version,
      playwright: PLAYWRIGHT_IMAGE_PIN.version,
      browser: browser.version(),
      colorScheme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
    },
    scenes: Object.entries(SCENES).map(([id, scene]) => ({
      id,
      kind: scene.kind,
      route: scene.route,
      label: scene.label,
    })),
    viewports: VIEWPORTS.map(({ id, width, height }) => ({ id, width, height })),
    screenshots: screenshots.map(stripBytes),
    comparisons,
    geometryComparisons,
    assertions,
  };

  const evidenceRoot = resolve(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceRoot, { recursive: true });
  for (const shot of screenshots) {
    writeFileAtomically(join(evidenceRoot, shot.file), shot.data);
  }
  writeFileAtomically(
    join(evidenceRoot, REPORT_NAME),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `wrote ${String(screenshots.length)} screenshots and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
  );
  for (const assertion of assertions) {
    check(
      assertion.pass,
      `report assertion failed: ${assertion.name} (${assertion.detail})`,
    );
  }
} finally {
  await closeCaptureBrowser(browser);
}
