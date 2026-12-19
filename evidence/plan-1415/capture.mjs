#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1415 t1: the six-game settlement
 * achievement feedback and the achievements wall's 「下一枚徽章」 callout.
 *
 * Two fixed product trees are built and captured:
 *
 *   before: baseline main 9a4d61d5 (before the shared achievement settlement
 *           existed: all six game settlements have only their existing actions
 *           with no achievement feedback, and the achievements wall has no
 *           `achievement-next` callout);
 *   after:  final closeout head 405b4cc6 (the shared feedback contract is wired
 *           into Snake, Tetris, 2048, Breakout, Minesweeper and Zhen Sha, and
 *           the achievements wall renders `data-testid="achievement-next"`
 *           between the summary and the groups).
 *
 * The closeout does not change product source, so the final head shares this
 * exact product tree. Only the two fixed archive trees are validated; the
 * current working tree is never hashed or compared, so re-capture works on any
 * current main working tree whose product tree may differ.
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1415-before .plan/plan-1415-after
 *   git archive 9a4d61d5 | tar -x -C .plan/plan-1415-before
 *   git archive 405b4cc6 | tar -x -C .plan/plan-1415-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1415/capture.mjs
 *
 * Both trees are served by `vite preview` and rendered by real Chromium. Each
 * game reaches a real settlement through its fixed debug scenario with seeded
 * achievement progress: the target game has 9 played rounds and 2 daily
 * check-ins, so one real settlement unlocks that game's ten-round badge plus
 * `十局成就` and shows the next badge with its remaining count. Before must have
 * no achievement feedback element; After must have exactly one feedback block,
 * in the settlement action group, fully inside the viewport, without covering
 * any action button or causing horizontal overflow. The achievements wall is
 * captured in a partial-progress state and an all-unlocked state: Before has no
 * next-badge element; After renders it between the summary and the groups,
 * fully inside the viewport, with the expected in-progress / complete text.
 * All assertions must pass before any PNG or the report is published.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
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
import {
  computeProductTreeDigest,
  createProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';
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
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1415/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1415';
const REPORT_NAME = 'capture-report.json';
const REPORT_TITLE =
  'Six-game settlement achievement feedback and achievements wall Before / After evidence (Issue #1415 / t1)';
const ISSUE = 1415;
const SUBTASK = 't1';
const TEMP_DIR = '.plan/plan-1415-captures';
const BEFORE_ROOT = '.plan/plan-1415-before';
const AFTER_ROOT = '.plan/plan-1415-after';
const DEFAULT_PREVIEW_PORT = 4615;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const ACHIEVEMENT_KEY = 'playground:v1:achievement.progress';
const ACHIEVEMENT_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];

const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000, fullPage: false }),
  Object.freeze({ name: '320x640', width: 320, height: 640, fullPage: false }),
]);

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
  process.exit(0);
}

function encodeQueryValue(value) {
  return encodeURIComponent(value);
}

const TETRIS_STACK_BOARD = [
  '..........',
  '..........',
  ...Array.from({ length: 18 }, () => '.IIIIIIIII'),
].join('/');
const BOARD_2048 = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';

// Same deterministic beginner layout as tests/e2e/minesweeper-helpers.ts: a
// mine block in the top-left corner plus (0, 3); revealing (8, 8) wins.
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
const MINESWEEPER_ROUTE = '#/games/minesweeper';
const MINESWEEPER_HASH =
  `${MINESWEEPER_ROUTE}?` +
  new URLSearchParams({ debug: '1', mines: WIN_MINES }).toString();
const MINESWEEPER_WIN_CLICK = 'cell-8-8';
const ZHEN_SHA_ROUTE = '#/games/zhen-sha';
const ZHEN_SHA_INPUTS = 'block@180,block@360,block@540,charge@541,strike@542';
const ZHEN_SHA_HASH =
  `${ZHEN_SHA_ROUTE}?` +
  new URLSearchParams({ debug: '1', seed: '7', inputs: ZHEN_SHA_INPUTS }).toString();
const ZHEN_SHA_STEP_TICKS = 543;

function seededProgress(gameId) {
  const plays = {};
  for (const id of ACHIEVEMENT_GAME_IDS) {
    plays[id] = id === gameId ? 9 : 0;
  }
  return { version: 1, plays, dailyDays: 2 };
}

const GAME_SPECS = Object.freeze({
  snake: Object.freeze({
    id: 'snake',
    title: '贪食蛇',
    route: '#/games/snake',
    hash: '#/games/snake?debug=1&food=0,0',
    documentTitle: '贪食蛇 · Playground Arcade',
    state: 'gameover settlement after Snake hits the top wall',
    overlayTitle: '撞上了',
    expectedUnlocks: Object.freeze(['snake.ten', 'plays-10']),
    expectedUnlockTexts: Object.freeze([
      '新解锁：贪食蛇·十局',
      '新解锁：十局成就',
    ]),
    expectedNextText: '下一枚：俄罗斯方块·首局，还差 1 局',
    expectedProgressCount: 10,
    actionGroupSelector: '[data-testid="overlay-actions"]',
    actionGroupLabel: 'overlay-actions',
    expectedActionsBefore: Object.freeze([
      'BUTTON',
      'report-save-action',
      'challenge-action',
    ]),
    expectedActionsAfter: Object.freeze([
      'BUTTON',
      'report-save-action',
      'challenge-action',
      'achievement-feedback',
    ]),
    expectedActionButtonIds: Object.freeze([
      'primary',
      'report-save-button',
      'challenge-button',
    ]),
    expectedCompact: false,
    debug: null,
  }),
  tetris: Object.freeze({
    id: 'tetris',
    title: '俄罗斯方块',
    route: '#/games/tetris',
    hash:
      '#/games/tetris?debug=1&seed=135&piece=O&board=' +
      encodeQueryValue(TETRIS_STACK_BOARD),
    documentTitle: '俄罗斯方块 · Playground Arcade',
    state: 'gameover settlement after a Tetris piece locks at the stack top',
    overlayTitle: '堆到顶了',
    expectedUnlocks: Object.freeze(['tetris.ten', 'plays-10']),
    expectedUnlockTexts: Object.freeze([
      '新解锁：俄罗斯方块·十局',
      '新解锁：十局成就',
    ]),
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
    actionGroupSelector: '[data-testid="overlay-actions"]',
    actionGroupLabel: 'overlay-actions',
    expectedActionsBefore: Object.freeze([
      'BUTTON',
      'report-save-action',
      'challenge-action',
    ]),
    expectedActionsAfter: Object.freeze([
      'BUTTON',
      'report-save-action',
      'challenge-action',
      'achievement-feedback',
    ]),
    expectedActionButtonIds: Object.freeze([
      'primary',
      'report-save-button',
      'challenge-button',
    ]),
    expectedCompact: false,
    debug: null,
  }),
  '2048': Object.freeze({
    id: '2048',
    title: '2048',
    route: '#/games/2048',
    hash: `#/games/2048?debug=1&seed=135&board=${encodeQueryValue(BOARD_2048)}`,
    documentTitle: '2048 · Playground Arcade',
    state: 'gameover settlement after the last 2048 move fills the board',
    overlayTitle: '新纪录！',
    expectedUnlocks: Object.freeze(['2048.ten', 'plays-10']),
    expectedUnlockTexts: Object.freeze([
      '新解锁：2048·十局',
      '新解锁：十局成就',
    ]),
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
    actionGroupSelector: '[data-testid="overlay-actions"]',
    actionGroupLabel: 'overlay-actions',
    expectedActionsBefore: Object.freeze([
      'BUTTON',
      'report-save-action',
      'challenge-action',
    ]),
    expectedActionsAfter: Object.freeze([
      'BUTTON',
      'report-save-action',
      'achievement-feedback',
      'challenge-action',
    ]),
    expectedActionButtonIds: Object.freeze([
      'primary',
      'report-save-button',
      'challenge-button',
    ]),
    expectedCompact: false,
    debug: null,
  }),
  breakout: Object.freeze({
    id: 'breakout',
    title: '打砖块',
    route: '#/games/breakout',
    hash:
      '#/games/breakout?debug=1&seed=7&lives=1&ball=' +
      encodeQueryValue('240,700,0,320'),
    documentTitle: '打砖块 · Playground Arcade',
    state: 'gameover settlement after Breakout loses its only life',
    overlayTitle: '生命用完了',
    expectedUnlocks: Object.freeze(['breakout.ten', 'plays-10']),
    expectedUnlockTexts: Object.freeze([
      '新解锁：打砖块·十局',
      '新解锁：十局成就',
    ]),
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
    actionGroupSelector: '[data-testid="overlay-actions"]',
    actionGroupLabel: 'overlay-actions',
    expectedActionsBefore: Object.freeze([
      'BUTTON',
      'report-save-action',
      'challenge-action',
    ]),
    expectedActionsAfter: Object.freeze([
      'BUTTON',
      'report-save-action',
      'challenge-action',
      'achievement-feedback',
    ]),
    expectedActionButtonIds: Object.freeze([
      'primary',
      'report-save-button',
      'challenge-button',
    ]),
    expectedCompact: false,
    debug: null,
  }),
  minesweeper: Object.freeze({
    id: 'minesweeper',
    title: '扫雷',
    route: MINESWEEPER_ROUTE,
    hash: MINESWEEPER_HASH,
    documentTitle: '扫雷 · Playground Arcade',
    state:
      'won settlement after clicking the fixed winning cell on the planted debug board',
    overlayTitle: '扫雷成功',
    expectedUnlocks: Object.freeze(['minesweeper.ten', 'plays-10']),
    expectedUnlockTexts: Object.freeze([
      '新解锁：扫雷·十局',
      '新解锁：十局成就',
    ]),
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
    actionGroupSelector: '[data-testid="overlay-actions"]',
    actionGroupLabel: 'overlay-actions',
    expectedActionsBefore: Object.freeze([
      'overlay-primary',
      'report-save-action',
      'challenge-action',
    ]),
    expectedActionsAfter: Object.freeze([
      'overlay-primary',
      'report-save-action',
      'challenge-action',
      'achievement-feedback',
    ]),
    expectedActionButtonIds: Object.freeze([
      'overlay-primary',
      'report-save-button',
      'challenge-button',
    ]),
    expectedCompact: false,
    debug: Object.freeze({
      debug: '1',
      mines: WIN_MINES,
      click: MINESWEEPER_WIN_CLICK,
    }),
  }),
  'zhen-sha': Object.freeze({
    id: 'zhen-sha',
    title: '镇煞',
    route: ZHEN_SHA_ROUTE,
    hash: ZHEN_SHA_HASH,
    documentTitle: '镇煞 · Playground Arcade',
    state:
      'won settlement after a deterministic Zhen Sha duel driven by the fixed debug input schedule',
    overlayTitle: '一棍定魂',
    expectedUnlocks: Object.freeze(['zhen-sha.ten', 'plays-10']),
    expectedUnlockTexts: Object.freeze([
      '新解锁：镇煞·十局',
      '新解锁：十局成就',
    ]),
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
    actionGroupSelector: '.zhen-sha-overlay-actions',
    actionGroupLabel: 'zhen-sha-overlay-actions',
    expectedActionsBefore: Object.freeze([
      'overlay-restart',
      'overlay-save-seal',
      'overlay-lobby',
      'challenge-action',
      'ghost-action',
    ]),
    expectedActionsAfter: Object.freeze([
      'overlay-restart',
      'overlay-save-seal',
      'overlay-lobby',
      'challenge-action',
      'ghost-action',
      'achievement-feedback',
    ]),
    expectedActionButtonIds: Object.freeze([
      'overlay-restart',
      'overlay-save-seal',
      'overlay-lobby',
      'challenge-button',
      'ghost-replay',
      'ghost-button',
    ]),
    expectedCompact: true,
    debug: Object.freeze({
      debug: '1',
      seed: '7',
      inputs: ZHEN_SHA_INPUTS,
      stepTicks: ZHEN_SHA_STEP_TICKS,
      expectedPerfects: 3,
      expectedScore: 1900,
      expectedStep: ZHEN_SHA_STEP_TICKS,
    }),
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

const ACHIEVEMENTS_HASH = '#/achievements';
const ACHIEVEMENTS_PAGE_TITLE = '成就墙';
const ACHIEVEMENTS_DOCUMENT_TITLE = '成就墙 · Playground Arcade';
const PROGRESS_VERSION = 1;
const BADGE_COUNT = 18;
const NEXT_BADGE_KICKER = '下一枚徽章';
const NEXT_BADGE_COMPLETE_TEXT = '18 枚徽章已全部解锁';

function playsWith(overrides = {}) {
  const plays = {};
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    plays[gameId] = overrides[gameId] ?? 0;
  }
  return plays;
}

const PARTIAL_PLAYS = playsWith({ snake: 9, tetris: 1 });
const COMPLETE_PLAYS = playsWith({
  snake: 10,
  tetris: 10,
  '2048': 10,
  breakout: 10,
  minesweeper: 10,
  'zhen-sha': 10,
});

const WALL_STATES = Object.freeze([
  Object.freeze({
    id: 'partial',
    progress: Object.freeze({
      version: PROGRESS_VERSION,
      plays: PARTIAL_PLAYS,
      dailyDays: 2,
    }),
    expectedSummary: '已解锁 3 / 18',
    expectedUnlockedIds: Object.freeze(['snake.first', 'tetris.first', 'plays-10']),
    expectedNextState: 'in-progress',
    expectedNext: Object.freeze({
      kicker: NEXT_BADGE_KICKER,
      title: '贪食蛇·十局',
      condition: '在「贪食蛇」完成 10 局',
      remaining: '还差 1 局',
      completeText: '',
      ariaLabel:
        '下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局',
    }),
  }),
  Object.freeze({
    id: 'complete',
    progress: Object.freeze({
      version: PROGRESS_VERSION,
      plays: COMPLETE_PLAYS,
      dailyDays: 30,
    }),
    expectedSummary: '已解锁 18 / 18',
    expectedUnlockedIds: null,
    expectedNextState: 'complete',
    expectedNext: Object.freeze({
      kicker: NEXT_BADGE_KICKER,
      title: '',
      condition: '',
      remaining: '',
      completeText: NEXT_BADGE_COMPLETE_TEXT,
      ariaLabel: NEXT_BADGE_COMPLETE_TEXT,
    }),
  }),
]);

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
      'use the default port or a value below 65535.',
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

function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink() && readlinkSync(link) === NODE_MODULES) {
      return;
    }
    check(
      !stats.isDirectory() || stats.isSymbolicLink(),
      `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
        'checkout dependency link; remove it and re-run (do not copy node_modules).',
    );
    unlinkSync(link);
  } catch (error) {
    if (error instanceof Error && error.message.includes('is a real directory')) {
      throw error;
    }
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_PRODUCT_COMMIT : AFTER_PRODUCT_COMMIT;
  const expectedSha =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const expectedCount = phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  check(
    existsSync(join(root, 'package.json')),
    `Missing ${phase} product tree at ${displayRoot(root)}. Prepare it on the host with:\n` +
      `  mkdir -p ${displayRoot(root)} && git archive ${commit.slice(0, 8)} | tar -x -C ${displayRoot(root)}`,
  );
  assertPhaseMarkers(root, phase);
  const actual = computeProductTreeDigest(root);
  assertProductTrees({
    beforeRoot: phase === 'before' ? root : resolve(REPO_ROOT, BEFORE_ROOT),
    afterRoot: phase === 'after' ? root : resolve(REPO_ROOT, AFTER_ROOT),
    beforeActual: phase === 'before' ? actual : undefined,
    afterActual: phase === 'after' ? actual : undefined,
  });
  check(
    actual.sha256 === expectedSha,
    `${phase}: product tree at ${displayRoot(root)} has sha256 ${actual.sha256}, ` +
      `expected the pinned ${phase} tree ${expectedSha}. Re-extract git archive ${commit.slice(0, 8)}.`,
  );
  check(
    Object.keys(actual.files).length === expectedCount,
    `${phase}: product tree at ${displayRoot(root)} has ${Object.keys(actual.files).length} product files, ` +
      `expected the pinned ${phase} tree ${expectedCount} files.`,
  );
  const manifest = createProductTreeManifest(root, commit, { actual });
  return {
    commit,
    root: displayRoot(root),
    productTreeSha256: manifest.productTreeSha256,
    fileCount: manifest.fileCount,
    manifest: `evidence/plan-1415/${phase}-product-tree.json`,
  };
}

function buildTree(root, label) {
  linkSharedDependencies(root);
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
  check(
    built.status === 0,
    `${label} vite build failed with status ${String(built.status)}.`,
  );
  const pwa = spawnSync(
    process.execPath,
    [join(root, 'scripts', 'generate-pwa.mjs')],
    { cwd: root, stdio: 'inherit' },
  );
  check(
    pwa.status === 0,
    `${label} PWA generation failed with status ${String(pwa.status)}.`,
  );
}

function startPreview(root, port) {
  let stderr = '';
  const child = spawn(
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
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });
  child.stderrText = () => stderr;
  return child;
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
    'capture is not a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sortedEntries(record) {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

// ---------------------------------------------------------------------------
// Six-game settlement feedback capture
// ---------------------------------------------------------------------------

function settlementFileName(phase, gameId, viewportName) {
  return `${phase}-${gameId}-settlement-${viewportName}.png`;
}

async function seedProgress(context, gameId) {
  const progress = seededProgress(gameId);
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: ACHIEVEMENT_KEY, value: JSON.stringify(progress) },
  );
  return progress;
}

async function waitForStatus(page, status, timeout = 10_000) {
  await page.waitForFunction(
    (expected) => window.__playground?.getState?.()?.status === expected,
    status,
    { timeout },
  );
}

async function playToSettlement(page, origin, gameId) {
  const game = GAME_SPECS[gameId];
  await page.goto(`${origin}/${game.hash}`, { waitUntil: 'networkidle' });
  if (gameId === 'minesweeper') {
    await page.locator('[data-cell]').first().waitFor();
    await page.getByTestId('status').filter({ hasText: '待开始' }).waitFor();
    await page.getByTestId(MINESWEEPER_WIN_CLICK).click();
    await waitForStatus(page, 'won', 12_000);
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: game.overlayTitle })
      .waitFor();
    await page.waitForSelector('[data-testid="report-save-button"]');
    await page.waitForSelector('[data-testid="challenge-action"]');
    return;
  }
  if (gameId === 'zhen-sha') {
    await page.getByTestId('zhen-sha-game').waitFor();
    await page.waitForFunction(() => window.__playground?.gameId === 'zhen-sha');
    await page.evaluate(
      ({ ticks }) => {
        const api = window.__playground;
        if (api?.gameId !== 'zhen-sha') {
          throw new Error('Zhen Sha debug API is not available');
        }
        api.step(ticks);
      },
      { ticks: game.debug.stepTicks },
    );
    await waitForStatus(page, 'won', 12_000);
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: game.overlayTitle })
      .waitFor();
    await page.waitForSelector('[data-testid="challenge-action"]');
    await page.waitForSelector('[data-testid="ghost-action"]');
    return;
  }
  await page.waitForSelector(`[data-testid="${gameId}-board"] canvas`);
  if (gameId === 'snake') {
    await waitForStatus(page, 'ready');
    await page.keyboard.press('Space');
    await waitForStatus(page, 'running');
    await page.keyboard.press('ArrowUp');
  } else if (gameId === 'tetris') {
    await waitForStatus(page, 'ready');
    await page.keyboard.press('Space');
    await waitForStatus(page, 'running');
    await page.keyboard.press('Space');
  } else if (gameId === '2048') {
    await waitForStatus(page, 'playing');
    await page.locator('[data-testid="overlay"] [data-action="primary"]').click();
    await page.keyboard.press('ArrowLeft');
  } else if (gameId === 'breakout') {
    // The debug ball starts below the paddle with one life, so the real
    // simulation loses its only life and ends the round without input.
  } else {
    throw new Error(`Unknown game ${JSON.stringify(gameId)}.`);
  }
  await waitForStatus(page, 'gameover', 12_000);
  await page.waitForSelector('[data-testid="report-save-button"]');
  await page.waitForSelector('[data-testid="challenge-action"]');
}

async function scrollOverlayToBottom(page) {
  await page.evaluate(() => {
    const overlays = Array.from(
      document.querySelectorAll('[data-testid="overlay"]'),
    );
    for (const overlay of overlays) {
      if (overlay instanceof HTMLElement && !overlay.hidden) {
        overlay.scrollTop = overlay.scrollHeight;
      }
    }
  });
}

async function captureSettlementShot(browser, viewport, origin, phase, gameId) {
  const game = GAME_SPECS[gameId];
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    const seeded = await seedProgress(context, gameId);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await playToSettlement(page, origin, gameId);
    if (phase === 'after') {
      await page.waitForSelector('[data-testid="achievement-feedback"]');
      await page.waitForSelector('[data-testid="achievement-next"]');
    }
    // The Zhen Sha desktop overlay is an internal scroll container; reveal the
    // bottom of the settlement card so the achievement feedback is actually
    // painted inside the 1440x1000 viewport instead of clipped below the fold.
    // On the 320x640 fixed overlay and the other overlays this is a no-op.
    await scrollOverlayToBottom(page);
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({ phase: shotPhase, game: gameSpec }) => {
        const text = (element) =>
          (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const rect = (element) => {
          if (!(element instanceof Element)) {
            return null;
          }
          const box = element.getBoundingClientRect();
          return {
            x: Math.round(box.x * 100) / 100,
            y: Math.round(box.y * 100) / 100,
            width: Math.round(box.width * 100) / 100,
            height: Math.round(box.height * 100) / 100,
            top: Math.round(box.top * 100) / 100,
            right: Math.round(box.right * 100) / 100,
            bottom: Math.round(box.bottom * 100) / 100,
            left: Math.round(box.left * 100) / 100,
          };
        };
        const root = document.documentElement;
        const gameRoot = document.querySelector(
          `[data-testid="${gameSpec.id}-game"]`,
        );
        const overlay = document.querySelector('[data-testid="overlay"]');
        const overlayActionsElement = document.querySelector(
          gameSpec.actionGroupSelector,
        );
        const feedbacks = Array.from(
          document.querySelectorAll('[data-testid="achievement-feedback"]'),
        );
        const feedback = feedbacks[0] ?? null;
        const feedbackBox = rect(feedback);
        const feedbackParent = feedback?.parentElement ?? null;
        const feedbackStyle =
          feedback === null ? null : window.getComputedStyle(feedback);
        const feedbackVisible =
          feedbackBox !== null &&
          feedbackBox.width > 0 &&
          feedbackBox.height > 0 &&
          feedbackStyle !== null &&
          feedbackStyle.display !== 'none' &&
          feedbackStyle.visibility !== 'hidden' &&
          Number(feedbackStyle.opacity) > 0;
        const feedbackPlacement =
          feedback !== null && feedbackParent === overlayActionsElement;
        const overlayBox = rect(overlay);
        const inOverlay = (box) =>
          box !== null &&
          overlayBox !== null &&
          box.x >= overlayBox.x - 0.5 &&
          box.y >= overlayBox.y - 0.5 &&
          box.x + box.width <= overlayBox.x + overlayBox.width + 0.5 &&
          box.y + box.height <= overlayBox.y + overlayBox.height + 0.5;
        const inViewport = (box) =>
          box !== null &&
          box.width > 0 &&
          box.height > 0 &&
          box.x >= -0.5 &&
          box.y >= -0.5 &&
          box.x + box.width <= window.innerWidth + 0.5 &&
          box.y + box.height <= window.innerHeight + 0.5 &&
          inOverlay(box);
        const feedbackInFrame = inViewport(feedbackBox);
        const unlockedItems = Array.from(
          document.querySelectorAll(
            '[data-testid^="achievement-unlocked-"]',
          ),
        );
        const unlocked = unlockedItems.map((item) => ({
          id: item.dataset.testid?.slice('achievement-unlocked-'.length) ?? '',
          text: text(item),
          box: rect(item),
        }));
        const next = document.querySelector(
          '[data-testid="achievement-next"]',
        );
        const nextBox = rect(next);
        const actionGroupButtons = overlayActionsElement === null
          ? []
          : Array.from(
              overlayActionsElement.querySelectorAll('button, a.button'),
            );
        const actionButtons = actionGroupButtons.map((button) => {
          const box = rect(button);
          return {
            testid: button.dataset.testid ?? button.dataset.action ?? '',
            text: text(button),
            box,
            inFrame: inViewport(box),
          };
        });
        const overlaps = feedbackBox
          ? actionButtons
              .filter((button) => button.box !== null)
              .filter(
                (button) =>
                  button.box &&
                  Math.min(
                    feedbackBox.x + feedbackBox.width,
                    button.box.x + button.box.width,
                  ) -
                    Math.max(feedbackBox.x, button.box.x) >
                    0.5 &&
                  Math.min(
                    feedbackBox.y + feedbackBox.height,
                    button.box.y + button.box.height,
                  ) -
                    Math.max(feedbackBox.y, button.box.y) >
                    0.5,
              )
              .map((button) => button.testid)
          : [];
        const storage = {};
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && key.startsWith('playground:v1:')) {
            storage[key] = localStorage.getItem(key) ?? '';
          }
        }
        const api = window.__playground;
        let debugState = null;
        try {
          const state = api?.getState?.();
          if (state !== null && state !== undefined) {
            debugState = {
              status: state.status ?? null,
              perfects: typeof state.perfects === 'number' ? state.perfects : null,
              score: typeof state.score === 'number' ? state.score : null,
              hits: typeof state.hits === 'number' ? state.hits : null,
              step: typeof state.step === 'number' ? state.step : null,
              elapsedMs:
                typeof state.elapsedMs === 'number' ? state.elapsedMs : null,
            };
          }
        } catch {
          debugState = null;
        }
        return {
          phase: shotPhase,
          game: gameSpec.id,
          status: gameRoot?.getAttribute('data-status') ?? '',
          debugStatus: debugState?.status ?? null,
          debugState,
          overlayTitle: text(
            document.querySelector('[data-testid="overlay-title"]'),
          ),
          overlayBody: text(
            document.querySelector('[data-testid="overlay-body"]'),
          ),
          documentTitle: document.title,
          hash: window.location.hash,
          route: window.location.hash.split('?')[0],
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
          },
          scroll: {
            scrollX: window.scrollX,
            scrollY: window.scrollY,
            documentWidth: root.scrollWidth,
            clientWidth: root.clientWidth,
            documentHeight: root.scrollHeight,
            clientHeight: root.clientHeight,
            overflowX: root.scrollWidth - root.clientWidth,
          },
          overlay: {
            box: overlayBox,
            hidden: overlay instanceof HTMLElement ? overlay.hidden : null,
            scrollWidth: overlay?.scrollWidth ?? null,
            clientWidth: overlay?.clientWidth ?? null,
            overflowX:
              overlay === null ? null : overlay.scrollWidth - overlay.clientWidth,
            scrollTop:
              overlay instanceof HTMLElement ? overlay.scrollTop : null,
            scrollHeight: overlay?.scrollHeight ?? null,
            clientHeight: overlay?.clientHeight ?? null,
          },
          feedbackCount: feedbacks.length,
          feedbackBox,
          feedbackInFrame,
          feedbackVisible,
          feedbackPlacement,
          feedbackParentTestId:
            feedbackParent?.getAttribute('data-testid') ?? null,
          feedbackParentClass:
            typeof feedbackParent?.className === 'string'
              ? feedbackParent.className
              : '',
          feedbackCompact: feedback?.dataset.compact === 'true',
          unlocked,
          unlockedIds: unlocked.map((item) => item.id),
          unlockedTexts: unlocked.map((item) => item.text),
          next: {
            text: text(next),
            state: next?.getAttribute('data-state') ?? null,
            box: nextBox,
            inFrame: inViewport(nextBox),
          },
          overlayActionsChildren: Array.from(
            overlayActionsElement?.children ?? [],
          ).map((child) => child.getAttribute('data-testid') ?? child.tagName),
          actionButtons,
          overlaps,
          storage,
        };
      },
      { phase, game },
    );

    const actionButtonsInFrame = probe.actionButtons.every(
      (button) => button.inFrame,
    );
    const assertions = [];
    const assert = (name, condition, detail = '') => {
      assertions.push({ name, pass: Boolean(condition), detail });
      check(
        condition,
        `${phase} ${gameId} ${viewport.name} assertion "${name}" failed: ${detail}`,
      );
    };
    const expectedActions =
      phase === 'before'
        ? game.expectedActionsBefore
        : game.expectedActionsAfter;
    const expectedStatus = gameId === 'minesweeper' || gameId === 'zhen-sha'
      ? 'won'
      : 'gameover';

    assert('no-page-errors', errors.length === 0, errors.join(' | '));
    assert(
      'game-settled',
      probe.status === expectedStatus &&
        probe.debugStatus === expectedStatus,
      `dataset=${probe.status} debug=${String(probe.debugStatus)} expected=${expectedStatus}`,
    );
    assert(
      'overlay-visible',
      probe.overlay.hidden === false,
      String(probe.overlay.hidden),
    );
    assert(
      'overlay-title',
      probe.overlayTitle === game.overlayTitle,
      probe.overlayTitle,
    );
    assert(
      'document-title',
      probe.documentTitle === game.documentTitle,
      probe.documentTitle,
    );
    assert('route-hash', probe.hash === game.hash, probe.hash);
    assert(
      'no-horizontal-overflow',
      probe.scroll.overflowX <= 1,
      String(probe.scroll.overflowX),
    );
    assert(
      'overlay-no-horizontal-overflow',
      typeof probe.overlay.overflowX === 'number' &&
        probe.overlay.overflowX <= 1,
      String(probe.overlay.overflowX),
    );
    assert(
      'overlay-action-structure',
      JSON.stringify(probe.overlayActionsChildren) ===
        JSON.stringify(expectedActions),
      JSON.stringify(probe.overlayActionsChildren),
    );
    assert(
      'action-button-ids',
      JSON.stringify(probe.actionButtons.map((button) => button.testid)) ===
        JSON.stringify(game.expectedActionButtonIds),
      JSON.stringify(probe.actionButtons.map((button) => button.testid)),
    );
    if (
      phase === 'after' ||
      gameId === 'minesweeper' ||
      gameId === 'zhen-sha'
    ) {
      assert(
        'action-buttons-in-frame',
        actionButtonsInFrame,
        JSON.stringify(
          probe.actionButtons
            .filter((button) => !button.inFrame)
            .map((button) => button.testid),
        ),
      );
    }
    if (gameId === 'zhen-sha') {
      assert(
        'zhen-sha-fixed-debug-result',
        probe.debugState !== null &&
          probe.debugState.perfects === game.debug.expectedPerfects &&
          probe.debugState.score === game.debug.expectedScore &&
          probe.debugState.step === game.debug.expectedStep,
        JSON.stringify(probe.debugState),
      );
    }

    if (phase === 'before') {
      assert(
        'no-achievement-feedback',
        probe.feedbackCount === 0 &&
          probe.unlockedIds.length === 0 &&
          probe.next.text === '' &&
          probe.next.state === null,
        JSON.stringify({
          feedbackCount: probe.feedbackCount,
          unlocked: probe.unlockedIds,
          next: probe.next.text,
        }),
      );
    } else {
      assert(
        'single-achievement-feedback',
        probe.feedbackCount === 1,
        String(probe.feedbackCount),
      );
      assert(
        'feedback-placement',
        probe.feedbackPlacement,
        JSON.stringify({
          parentTestId: probe.feedbackParentTestId,
          parentClass: probe.feedbackParentClass,
        }),
      );
      assert(
        'feedback-visible',
        probe.feedbackVisible,
        JSON.stringify(probe.feedbackBox),
      );
      assert(
        'feedback-compact',
        probe.feedbackCompact === game.expectedCompact,
        String(probe.feedbackCompact),
      );
      assert(
        'unlocked-badges',
        JSON.stringify(probe.unlockedIds) ===
          JSON.stringify(game.expectedUnlocks),
        JSON.stringify(probe.unlockedIds),
      );
      assert(
        'unlocked-texts',
        JSON.stringify(probe.unlockedTexts) ===
          JSON.stringify(game.expectedUnlockTexts),
        JSON.stringify(probe.unlockedTexts),
      );
      assert(
        'next-badge-text',
        probe.next.text === game.expectedNextText,
        probe.next.text,
      );
      assert(
        'feedback-in-frame',
        probe.feedbackInFrame,
        JSON.stringify(probe.feedbackBox),
      );
      assert('next-in-frame', probe.next.inFrame, JSON.stringify(probe.next.box));
      assert(
        'feedback-no-overlap',
        probe.overlaps.length === 0,
        JSON.stringify(probe.overlaps),
      );
      assert(
        'unlocked-badges-in-frame',
        probe.unlocked.every((item) => {
          const box = item.box;
          const overlayBox = probe.overlay.box;
          return (
            box !== null &&
            overlayBox !== null &&
            box.width > 0 &&
            box.height > 0 &&
            box.x >= Math.max(0, overlayBox.x) - 0.5 &&
            box.y >= Math.max(0, overlayBox.y) - 0.5 &&
            box.x + box.width <= Math.min(viewport.width, overlayBox.right) + 0.5 &&
            box.y + box.height <= Math.min(viewport.height, overlayBox.bottom) + 0.5
          );
        }),
        JSON.stringify(probe.unlocked.map((item) => item.box)),
      );
    }

    const saved = JSON.parse(probe.storage[ACHIEVEMENT_KEY] ?? 'null');
    assert(
      'progress-saved',
      saved !== null &&
        saved.version === 1 &&
        saved.dailyDays === seeded.dailyDays &&
        saved.plays?.[gameId] === game.expectedProgressCount &&
        ACHIEVEMENT_GAME_IDS.every(
          (id) =>
            id === gameId
              ? saved.plays?.[id] === game.expectedProgressCount
              : saved.plays?.[id] === 0,
        ),
      probe.storage[ACHIEVEMENT_KEY] ?? 'absent',
    );

    const fileName = settlementFileName(phase, gameId, viewport.name);
    await captureScreenshot(page, fileName, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage: false,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, fileName));
    const size = pngSize(bytes);
    assert(
      'png-matches-viewport',
      size.width === viewport.width && size.height === viewport.height,
      `${size.width}x${size.height}`,
    );

    return {
      record: {
        kind: 'settlement',
        file: fileName,
        phase,
        game: gameId,
        viewport: viewport.name,
        fullPage: false,
        deviceScaleFactor: 1,
        engine: 'chromium',
        route: game.route,
        hash: game.hash,
        documentTitle: game.documentTitle,
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        probe: { ...probe, allActionsInFrame: actionButtonsInFrame },
      },
      bytes,
    };
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------------------
// Achievements wall next-badge capture
// ---------------------------------------------------------------------------

function achievementsFileName(phase, stateId, viewportName) {
  return `${phase}-achievements-${stateId}-${viewportName}.png`;
}

/**
 * Seed the achievement progress and install read-only probes before the app
 * boots. Seeding happens before the Storage.prototype wrapper, so only the
 * page's own writes are counted.
 */
async function installWallProbes(context, state) {
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
      const probe = {
        storage: { set: [], remove: [], clear: 0 },
        network: { fetch: 0, xhr: 0, websocket: 0 },
      };
      window.__plan1415Probe = probe;

      const originalSetItem = Storage.prototype.setItem;
      const originalRemoveItem = Storage.prototype.removeItem;
      const originalClear = Storage.prototype.clear;
      Storage.prototype.setItem = function setItem(itemKey, itemValue) {
        probe.storage.set.push(String(itemKey));
        return originalSetItem.call(this, itemKey, itemValue);
      };
      Storage.prototype.removeItem = function removeItem(itemKey) {
        probe.storage.remove.push(String(itemKey));
        return originalRemoveItem.call(this, itemKey);
      };
      Storage.prototype.clear = function clear() {
        probe.storage.clear += 1;
        return originalClear.call(this);
      };

      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        probe.network.fetch += 1;
        return originalFetch(input, init);
      };
      const originalOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function open(...args) {
        probe.network.xhr += 1;
        return originalOpen.apply(this, args);
      };
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = new Proxy(NativeWebSocket, {
        construct(target, args) {
          probe.network.websocket += 1;
          return Reflect.construct(target, args);
        },
      });
    },
    { key: ACHIEVEMENT_KEY, value: JSON.stringify(state.progress) },
  );
}

async function captureAchievementShot(browser, state, viewport, origin, phase) {
  const shotFullPage = viewport.fullPage;
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    await installWallProbes(context, state);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}/${ACHIEVEMENTS_HASH}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('[data-testid="achievements-page"]');
    await page.waitForFunction(
      (title) => document.title === title,
      ACHIEVEMENTS_DOCUMENT_TITLE,
    );
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll('li[data-testid^="achievement-"]').length ===
        count,
      BADGE_COUNT,
    );
    await settleCapturePaint(page);

    const label = `${phase} ${state.id} ${viewport.name}`;
    const probe = await page.evaluate(
      ({ fullPage, progressKey, seededProgress }) => {
        const text = (element) =>
          (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const rect = (element) => {
          if (!(element instanceof Element)) {
            return null;
          }
          const box = element.getBoundingClientRect();
          return {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
            right: box.right,
            bottom: box.bottom,
          };
        };
        const isVisible = (element) => {
          if (!(element instanceof HTMLElement)) {
            return false;
          }
          const style = window.getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return (
            element.getClientRects().length > 0 &&
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            box.width > 0 &&
            box.height > 0
          );
        };
        const root = document.documentElement;
        const imageWidth = root.clientWidth;
        const imageHeight = fullPage ? root.scrollHeight : window.innerHeight;
        const inFrame = (box) =>
          box !== null &&
          box.x >= -0.5 &&
          box.y >= -0.5 &&
          box.x + box.width <= imageWidth + 0.5 &&
          box.y + box.height <= imageHeight + 0.5;

        const pageRoot = document.querySelector(
          '[data-testid="achievements-page"]',
        );
        const summary = document.querySelector(
          '[data-testid="achievements-summary"]',
        );
        const groups = document.querySelector('.achievements-page__groups');
        const nextElement = document.querySelector(
          '[data-testid="achievement-next"]',
        );
        const nextBox = rect(nextElement);
        const nextVisible = isVisible(nextElement);
        const nextBadge = {
          found: nextElement !== null,
          visible: nextVisible,
          box: nextBox,
          inFrame: nextVisible && inFrame(nextBox),
          state: nextElement?.getAttribute('data-state') ?? null,
          ariaLabel: nextElement?.getAttribute('aria-label') ?? '',
          kicker: text(
            nextElement?.querySelector('.achievements-page__next-kicker'),
          ),
          title: text(
            nextElement?.querySelector('.achievements-page__next-title'),
          ),
          condition: text(
            nextElement?.querySelector('.achievements-page__next-condition'),
          ),
          remaining: text(
            nextElement?.querySelector('.achievements-page__next-remaining'),
          ),
          completeText: text(
            nextElement?.querySelector('.achievements-page__next-complete'),
          ),
          text: text(nextElement),
          afterSummary:
            summary !== null &&
            nextElement !== null &&
            Boolean(
              summary.compareDocumentPosition(nextElement) &
                Node.DOCUMENT_POSITION_FOLLOWING,
            ),
          beforeGroups:
            nextElement !== null &&
            groups !== null &&
            Boolean(
              nextElement.compareDocumentPosition(groups) &
                Node.DOCUMENT_POSITION_FOLLOWING,
            ),
        };

        const badgeElements = Array.from(
          document.querySelectorAll('li[data-testid^="achievement-"]'),
        );
        const badges = badgeElements.map((element) => ({
          id: (element.getAttribute('data-testid') ?? '').replace(
            /^achievement-/,
            '',
          ),
          state: element.getAttribute('data-state'),
          progress: element.getAttribute('data-progress'),
          target: element.getAttribute('data-target'),
        }));

        const allStorage = {};
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && key.startsWith('playground:v1:')) {
            allStorage[key] = localStorage.getItem(key) ?? '';
          }
        }
        const untrackedStorageKeys = [];
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && !key.startsWith('playground:v1:')) {
            untrackedStorageKeys.push(key);
          }
        }
        const probeData = window.__plan1415Probe ?? {
          storage: { set: [], remove: [], clear: 0 },
          network: { fetch: 0, xhr: 0, websocket: 0 },
        };

        return {
          hash: window.location.hash,
          title: document.title,
          h1: text(document.querySelector('h1')),
          pageRootCount: pageRoot === null ? 0 : 1,
          summaryText: text(summary),
          badgeCount: badgeElements.length,
          badges,
          nextBadge,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          documentWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
          documentHeight: root.scrollHeight,
          scrollY: window.scrollY,
          prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
          prefersReducedMotion: window.matchMedia(
            '(prefers-reduced-motion: reduce)',
          ).matches,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          allStorage,
          untrackedStorageKeys: untrackedStorageKeys.sort(),
          seededProgressText: JSON.stringify(seededProgress),
          storedProgressText: allStorage[progressKey] ?? null,
          storageWrites: probeData.storage,
          networkCalls: probeData.network,
        };
      },
      {
        fullPage: shotFullPage,
        progressKey: ACHIEVEMENT_KEY,
        seededProgress: state.progress,
      },
    );

    const assertions = [];
    const assert = (name, condition, detail) => {
      check(
        condition,
        `${label}: ${name} failed${detail ? ` (${detail})` : ''}`,
      );
      assertions.push(name);
    };
    const expectedStorage = {
      [ACHIEVEMENT_KEY]: JSON.stringify(state.progress),
    };

    assert(
      'no-console-or-page-errors',
      errors.length === 0,
      errors.join('; '),
    );
    assert('achievements-route', probe.hash === ACHIEVEMENTS_HASH, probe.hash);
    assert(
      'page-document-title',
      probe.title === ACHIEVEMENTS_DOCUMENT_TITLE,
      probe.title,
    );
    assert(
      'page-heading-h1',
      probe.h1 === ACHIEVEMENTS_PAGE_TITLE,
      probe.h1,
    );
    assert('page-root-mounted', probe.pageRootCount === 1);
    assert(
      'achievements-summary',
      probe.summaryText === state.expectedSummary,
      `${probe.summaryText} != ${state.expectedSummary}`,
    );
    assert(
      'badges-eighteen',
      probe.badgeCount === BADGE_COUNT &&
        new Set(probe.badges.map((badge) => badge.id)).size === BADGE_COUNT,
      `${probe.badgeCount} badges`,
    );
    assert(
      'badges-well-formed',
      probe.badges.every(
        (badge) =>
          (badge.state === 'unlocked' || badge.state === 'locked') &&
          Number.isInteger(Number(badge.progress)) &&
          Number.isInteger(Number(badge.target)) &&
          Number(badge.progress) <= Number(badge.target),
      ),
      JSON.stringify(probe.badges),
    );
    const unlockedIds = probe.badges
      .filter((badge) => badge.state === 'unlocked')
      .map((badge) => badge.id);
    if (state.expectedUnlockedIds === null) {
      assert(
        'badges-all-unlocked',
        unlockedIds.length === BADGE_COUNT,
        String(unlockedIds.length),
      );
    } else {
      assert(
        'badges-expected-unlocked',
        JSON.stringify(unlockedIds) ===
          JSON.stringify(state.expectedUnlockedIds),
        JSON.stringify(unlockedIds),
      );
    }
    assert(
      'viewport-matches',
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
      JSON.stringify(probe.viewport),
    );
    assert(
      'dark-reduced-motion',
      probe.prefersDark && probe.prefersReducedMotion,
    );
    assert(
      'locale-timezone',
      probe.locale === LOCALE && probe.timezone === TIMEZONE,
      `${probe.locale} / ${probe.timezone}`,
    );
    assert('scroll-at-top', probe.scrollY === 0, String(probe.scrollY));
    assert(
      'no-horizontal-scroll',
      probe.documentWidth === probe.clientWidth,
      `${probe.documentWidth} != ${probe.clientWidth}`,
    );
    assert(
      'read-only-storage',
      probe.storageWrites.set.length === 0 &&
        probe.storageWrites.remove.length === 0 &&
        probe.storageWrites.clear === 0 &&
        JSON.stringify(sortedEntries(probe.allStorage)) ===
          JSON.stringify(sortedEntries(expectedStorage)) &&
        probe.untrackedStorageKeys.length === 0,
      JSON.stringify({
        writes: probe.storageWrites,
        storage: probe.allStorage,
        untracked: probe.untrackedStorageKeys,
      }),
    );
    assert(
      'no-network-calls',
      probe.networkCalls.fetch === 0 &&
        probe.networkCalls.xhr === 0 &&
        probe.networkCalls.websocket === 0,
      JSON.stringify(probe.networkCalls),
    );

    if (phase === 'before') {
      assert(
        'next-badge-absent',
        !probe.nextBadge.found &&
          !probe.nextBadge.visible &&
          probe.nextBadge.box === null &&
          !probe.nextBadge.inFrame &&
          probe.nextBadge.state === null &&
          probe.nextBadge.ariaLabel === '' &&
          probe.nextBadge.text === '',
        JSON.stringify(probe.nextBadge),
      );
    } else {
      const expectedNext = state.expectedNext;
      assert(
        'next-badge-present',
        probe.nextBadge.found &&
          probe.nextBadge.visible &&
          probe.nextBadge.box !== null,
        JSON.stringify(probe.nextBadge),
      );
      assert(
        'next-badge-position',
        probe.nextBadge.afterSummary && probe.nextBadge.beforeGroups,
        `afterSummary=${String(probe.nextBadge.afterSummary)} beforeGroups=${String(probe.nextBadge.beforeGroups)}`,
      );
      assert(
        'next-badge-in-frame',
        probe.nextBadge.inFrame,
        JSON.stringify(probe.nextBadge.box),
      );
      assert(
        'next-badge-state',
        probe.nextBadge.state === state.expectedNextState,
        String(probe.nextBadge.state),
      );
      assert(
        'next-badge-text',
        probe.nextBadge.kicker === expectedNext.kicker &&
          probe.nextBadge.title === expectedNext.title &&
          probe.nextBadge.condition === expectedNext.condition &&
          probe.nextBadge.remaining === expectedNext.remaining &&
          probe.nextBadge.completeText === expectedNext.completeText,
        JSON.stringify({
          kicker: probe.nextBadge.kicker,
          title: probe.nextBadge.title,
          condition: probe.nextBadge.condition,
          remaining: probe.nextBadge.remaining,
          completeText: probe.nextBadge.completeText,
        }),
      );
      assert(
        'next-badge-accessible-name',
        probe.nextBadge.ariaLabel === expectedNext.ariaLabel,
        probe.nextBadge.ariaLabel,
      );
      if (state.expectedNextState === 'complete') {
        assert(
          'next-badge-complete-text',
          probe.nextBadge.text.includes(NEXT_BADGE_COMPLETE_TEXT) &&
            !probe.nextBadge.text.includes('还差'),
          probe.nextBadge.text,
        );
      }
    }

    const fileName = achievementsFileName(phase, state.id, viewport.name);
    await captureScreenshot(page, fileName, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage: shotFullPage,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, fileName));
    const size = pngSize(bytes);
    assert(
      'png-matches-viewport',
      size.width === viewport.width && size.height === viewport.height,
      `${size.width}x${size.height}`,
    );

    return {
      record: {
        kind: 'achievements',
        file: fileName,
        phase,
        progressState: state.id,
        viewport: viewport.name,
        fullPage: shotFullPage,
        deviceScaleFactor: 1,
        engine: 'chromium',
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        state: probe,
      },
      bytes,
    };
  } finally {
    await context.close();
  }
}

async function captureTree(browser, root, port, phase) {
  const server = startPreview(root, port);
  const origin = `http://127.0.0.1:${String(port)}`;
  try {
    await waitForPreviewServer(server, { origin, port });
    const captures = [];
    for (const gameId of GAME_ORDER) {
      for (const viewport of VIEWPORTS) {
        captures.push(
          await captureSettlementShot(browser, viewport, origin, phase, gameId),
        );
      }
    }
    for (const state of WALL_STATES) {
      for (const viewport of VIEWPORTS) {
        captures.push(
          await captureAchievementShot(browser, state, viewport, origin, phase),
        );
      }
    }
    return captures;
  } catch (error) {
    if (server.exitCode !== null) {
      throw new Error(
        `${phase} preview exited early: ${error instanceof Error ? error.message : String(error)}` +
          (server.stderrText().trim() === ''
            ? ''
            : `\n${server.stderrText()}`),
      );
    }
    throw error;
  } finally {
    await stopPreview(server);
  }
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeRoot, `before (${BEFORE_PRODUCT_SHORT})`);
buildTree(afterRoot, `after (${AFTER_PRODUCT_SHORT})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

mkdirSync(resolve(REPO_ROOT, TEMP_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  const after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const captures = [...before, ...after];
  const games = GAME_ORDER.map((gameId) => {
    const game = GAME_SPECS[gameId];
    return {
      id: game.id,
      title: game.title,
      route: game.route,
      hash: game.hash,
      documentTitle: game.documentTitle,
      state: game.state,
      overlayTitle: game.overlayTitle,
      seededProgress: seededProgress(gameId),
      expectedUnlocks: game.expectedUnlocks,
      expectedUnlockTexts: game.expectedUnlockTexts,
      expectedNextText: game.expectedNextText,
      expectedProgressCount: game.expectedProgressCount,
      actionGroupSelector: game.actionGroupSelector,
      actionGroupLabel: game.actionGroupLabel,
      expectedActionsBefore: game.expectedActionsBefore,
      expectedActionsAfter: game.expectedActionsAfter,
      expectedActionButtonIds: game.expectedActionButtonIds,
      expectedCompact: game.expectedCompact,
      debug: game.debug,
      expectedDocumentTitle: game.documentTitle,
      expectedStatus:
        gameId === 'minesweeper' || gameId === 'zhen-sha' ? 'won' : 'gameover',
    };
  });
  const report = {
    script: SCRIPT_NAME,
    issue: ISSUE,
    subtask: SUBTASK,
    title: REPORT_TITLE,
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_PRODUCT_COMMIT,
    baselineShort: BEFORE_PRODUCT_SHORT,
    afterCommit: AFTER_PRODUCT_COMMIT,
    afterShort: AFTER_PRODUCT_SHORT,
    provenance: {
      before: {
        commit: BEFORE_PRODUCT_COMMIT,
        root: beforeTree.root,
        productTreeSha256: beforeTree.productTreeSha256,
        fileCount: beforeTree.fileCount,
        manifest: beforeTree.manifest,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        root: afterTree.root,
        productTreeSha256: afterTree.productTreeSha256,
        fileCount: afterTree.fileCount,
        manifest: afterTree.manifest,
      },
      productTreeRoots: [...PRODUCT_TREE_ROOTS],
    },
    afterBuildTree: {
      root: AFTER_ROOT,
      productTreeSha256: afterTree.productTreeSha256,
      fileCount: afterTree.fileCount,
    },
    scenario: {
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
      engine: 'chromium',
      screenshot:
        'viewport screenshots at 1440x1000 and 320x640, dark theme, reduced motion, zh-CN, UTC',
      viewports: VIEWPORTS,
      progressStorageKey: ACHIEVEMENT_KEY,
      settlement: {
        state:
          'real game-over / win settlement after a deterministic debug round in each of the six games',
        expectedProgressCount: 10,
        games,
      },
      achievements: {
        route: ACHIEVEMENTS_HASH,
        hash: ACHIEVEMENTS_HASH,
        documentTitle: ACHIEVEMENTS_DOCUMENT_TITLE,
        pageTitle: ACHIEVEMENTS_PAGE_TITLE,
        nextBadge: {
          testId: 'achievement-next',
          kicker: NEXT_BADGE_KICKER,
          completeText: NEXT_BADGE_COMPLETE_TEXT,
          position: 'between achievements-summary and achievements-page__groups',
        },
        states: WALL_STATES.map((state) => ({
          id: state.id,
          progress: state.progress,
          expectedSummary: state.expectedSummary,
          expectedUnlockedIds: state.expectedUnlockedIds,
          expectedNextState: state.expectedNextState,
          expectedNext: state.expectedNext,
        })),
      },
    },
    environment: {
      source: process.env.CAPTURE_CONTAINER === '1' ? 'container' : 'host',
      target: process.env.CAPTURE_TARGET ?? 'desktop',
      dpr: process.env.CAPTURE_TARGET_DPR ?? '1',
      platform: process.env.CAPTURE_PLATFORM ?? 'unavailable',
      imageTag: process.env.CAPTURE_IMAGE_TAG ?? 'unavailable',
      imageDigest: process.env.CAPTURE_IMAGE_DIGEST ?? 'unavailable',
      browserVersion: browser.version(),
      engine: 'chromium',
    },
    rows: captures.map((capture) => capture.record),
  };

  // Publish PNGs, then report, only after every capture and assertion passed.
  const evidenceDir = resolve(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
  for (const capture of captures) {
    const target = join(evidenceDir, capture.record.file);
    const temp = `${target}.tmp`;
    writeFileSync(temp, capture.bytes);
    renameSync(temp, target);
  }
  const reportPath = join(evidenceDir, REPORT_NAME);
  const reportTemp = `${reportPath}.tmp`;
  writeFileSync(reportTemp, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(reportTemp, reportPath);
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
