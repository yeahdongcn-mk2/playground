#!/usr/bin/env node
/**
 * Before / After visual evidence for the four-game settlement achievement
 * feedback (Issue #1412 / t2).
 *
 * Two fixed product trees are built and captured:
 *
 *   before: baseline main 9a4d61d5 (all four game settlements have only the
 *           save and challenge actions, with no achievement feedback block);
 *   after:  the pinned product commit d5503a26 (Snake, Tetris, 2048 and
 *           Breakout all append the shared achievement feedback block showing
 *           this round's unlocks and the next badge).
 *
 * Only these two fixed archive trees are validated; the current working tree
 * is never hashed or compared, so re-capture works on any current main working
 * tree whose product tree may differ from the pinned After commit d5503a26.
 * Both fixed archives are checked in prepareRoot (fixed commit, product-tree
 * sha256, file count, manifest and phase markers) before either tree is built.
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1412-before .plan/plan-1412-after
 *   git archive 9a4d61d5 | tar -x -C .plan/plan-1412-before
 *   git archive d5503a26 | tar -x -C .plan/plan-1412-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1412/capture.mjs
 *
 * Both trees are served by `vite preview` and rendered by real Chromium. Each
 * game reaches a real game-over settlement through its fixed debug scenario
 * with seeded achievement progress: the game has 9 played rounds and 2 daily
 * check-ins, so one real settlement unlocks that game's ten-round badge plus
 * `十局成就` and shows the next badge with its remaining count. Before must
 * have no achievement feedback element; After must have exactly one feedback
 * block, in the settlement action group, fully inside the viewport, without
 * covering any action button or causing horizontal overflow. All assertions
 * must pass before any PNG or the report is published.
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
import { pathToFileURL } from 'node:url';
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
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE,
  BEFORE_PRODUCT_TREE_SHA256,
  assertAfterProductTree,
  assertBeforeProductTree,
  assertPhaseMarkers,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1412/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1412';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1412-captures';
const DEFAULT_BEFORE_ROOT = '.plan/plan-1412-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-1412-after';
const DEFAULT_PREVIEW_PORT = 4612;
const SCHEME = 'dark';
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
  Object.freeze({
    name: '1440x1000',
    width: 1440,
    height: 1000,
  }),
  Object.freeze({
    name: '320x640',
    width: 320,
    height: 640,
  }),
]);

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const TETRIS_STACK_BOARD = [
  '..........',
  '..........',
  ...Array.from({ length: 18 }, () => '.IIIIIIIII'),
].join('/');
const BOARD_2048 = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';

function encodeQueryValue(value) {
  return encodeURIComponent(value);
}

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
    state: 'gameover settlement after Snake hits the top wall',
    overlayTitle: '撞上了',
    expectedUnlocks: ['snake.ten', 'plays-10'],
    expectedUnlockTexts: ['新解锁：贪食蛇·十局', '新解锁：十局成就'],
    expectedNextText: '下一枚：俄罗斯方块·首局，还差 1 局',
    expectedProgressCount: 10,
  }),
  tetris: Object.freeze({
    id: 'tetris',
    title: '俄罗斯方块',
    route: '#/games/tetris',
    hash:
      '#/games/tetris?debug=1&seed=135&piece=O&board=' +
      encodeQueryValue(TETRIS_STACK_BOARD),
    state: 'gameover settlement after a Tetris piece locks at the stack top',
    overlayTitle: '堆到顶了',
    expectedUnlocks: ['tetris.ten', 'plays-10'],
    expectedUnlockTexts: ['新解锁：俄罗斯方块·十局', '新解锁：十局成就'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
  }),
  '2048': Object.freeze({
    id: '2048',
    title: '2048',
    route: '#/games/2048',
    hash: `#/games/2048?debug=1&seed=135&board=${encodeQueryValue(BOARD_2048)}`,
    state: 'gameover settlement after the last 2048 move fills the board',
    overlayTitle: '新纪录！',
    expectedUnlocks: ['2048.ten', 'plays-10'],
    expectedUnlockTexts: ['新解锁：2048·十局', '新解锁：十局成就'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
  }),
  breakout: Object.freeze({
    id: 'breakout',
    title: '打砖块',
    route: '#/games/breakout',
    hash:
      '#/games/breakout?debug=1&seed=7&lives=1&ball=' +
      encodeQueryValue('240,700,0,320'),
    state: 'gameover settlement after Breakout loses its only life',
    overlayTitle: '生命用完了',
    expectedUnlocks: ['breakout.ten', 'plays-10'],
    expectedUnlockTexts: ['新解锁：打砖块·十局', '新解锁：十局成就'],
    expectedNextText: '下一枚：贪食蛇·首局，还差 1 局',
    expectedProgressCount: 10,
  }),
});

const GAME_ORDER = Object.freeze(['snake', 'tetris', '2048', 'breakout']);

const NODE_MODULES = join(CAPTURE_REPO_ROOT, 'node_modules');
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
  return relative(CAPTURE_REPO_ROOT, root).split(sep).join('/') || '.';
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

const PINNED_ARCHIVES = Object.freeze({
  before: Object.freeze({
    commit: BEFORE_PRODUCT_COMMIT,
    tree: BEFORE_PRODUCT_TREE,
    sha256: BEFORE_PRODUCT_TREE_SHA256,
    fileCount: BEFORE_FILE_COUNT,
    assertTree: assertBeforeProductTree,
  }),
  after: Object.freeze({
    commit: AFTER_PRODUCT_COMMIT,
    tree: AFTER_PRODUCT_TREE,
    sha256: AFTER_PRODUCT_TREE_SHA256,
    fileCount: AFTER_FILE_COUNT,
    assertTree: assertAfterProductTree,
  }),
});

export function assertPinnedArchiveTree(root, phase, digest) {
  const pin = PINNED_ARCHIVES[phase];
  check(
    pin !== undefined,
    `Unknown product-tree provenance phase ${JSON.stringify(phase)}; expected "before" or "after".`,
  );
  const fileCount = Object.keys(digest.files).length;
  check(
    digest.sha256 === pin.sha256,
    `${phase}: product tree at ${root} has sha256 ${digest.sha256}, ` +
      `expected the pinned ${pin.commit} tree ${pin.sha256}. Re-extract git ` +
      `archive ${pin.commit.slice(0, 8)}.`,
  );
  check(
    fileCount === pin.fileCount,
    `${phase}: product tree at ${root} has ${String(fileCount)} product files, ` +
      `expected the pinned ${pin.commit} tree ${String(pin.fileCount)} files. ` +
      `Re-extract git archive ${pin.commit.slice(0, 8)}.`,
  );
  pin.assertTree(root, pin.tree, { actual: digest });
  return {
    commit: pin.commit,
    productTreeSha256: digest.sha256,
    fileCount,
  };
}

export function prepareRoot(root, phase) {
  const pin = PINNED_ARCHIVES[phase];
  check(
    pin !== undefined,
    `Unknown product-tree provenance phase ${JSON.stringify(phase)}; expected "before" or "after".`,
  );
  const prepare = `mkdir -p ${displayRoot(root)} && git archive ${pin.commit.slice(0, 8)} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(root, 'package.json')),
    `Missing ${phase} product tree at ${displayRoot(root)}. Prepare it on the host with:\n  ${prepare}`,
  );
  assertPhaseMarkers(root, phase);
  const digest = computeProductTreeDigest(root);
  const verified = assertPinnedArchiveTree(root, phase, digest);
  return {
    commit: verified.commit,
    root: displayRoot(root),
    productTreeSha256: verified.productTreeSha256,
    fileCount: verified.fileCount,
    manifest: `evidence/plan-1412/${phase}-product-tree.json`,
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

function captureFileName(phase, gameId, viewportName) {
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

async function captureShot(browser, viewport, origin, phase, gameId) {
  const game = GAME_SPECS[gameId];
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    await seedProgress(context, gameId);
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
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({ phase, gameId }) => {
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
        const overlay = document.querySelector('[data-testid="overlay"]');
        const overlayActionsElement = document.querySelector(
          '[data-testid="overlay-actions"]',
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
        const inViewport = (box) =>
          box !== null &&
          box.width > 0 &&
          box.height > 0 &&
          box.x >= -0.5 &&
          box.y >= -0.5 &&
          box.x + box.width <= window.innerWidth + 0.5 &&
          box.y + box.height <= window.innerHeight + 0.5;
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
        const actionButtons = Array.from(
          document.querySelectorAll(
            '[data-testid="overlay-actions"] button, [data-testid="overlay-actions"] a.button',
          ),
        ).map((button) => {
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
        const gameRoot = document.querySelector(
          `[data-testid="${gameId}-game"]`,
        );
        const api = window.__playground;
        let debugStatus = null;
        try {
          debugStatus = api?.getState?.()?.status ?? null;
        } catch {
          debugStatus = null;
        }
        const overlayBox = rect(overlay);
        return {
          phase,
          game: gameId,
          status: gameRoot?.getAttribute('data-status') ?? '',
          debugStatus,
          overlayTitle: text(
            document.querySelector('[data-testid="overlay-title"]'),
          ),
          overlayBody: text(
            document.querySelector('[data-testid="overlay-body"]'),
          ),
          overlayScore: text(
            document.querySelector('[data-testid="overlay-score"]'),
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
          },
          feedbackCount: feedbacks.length,
          feedbackBox,
          feedbackInFrame,
          feedbackVisible,
          feedbackPlacement,
          feedbackParentTestId:
            feedbackParent?.getAttribute('data-testid') ?? null,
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
      { phase, gameId },
    );

    // `allActionsInFrame` is computed above only after the button list exists.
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
        ? ['BUTTON', 'report-save-action', 'challenge-action']
        : gameId === '2048'
          ? [
              'BUTTON',
              'report-save-action',
              'achievement-feedback',
              'challenge-action',
            ]
          : [
              'BUTTON',
              'report-save-action',
              'challenge-action',
              'achievement-feedback',
            ];

    assert('no-page-errors', errors.length === 0, errors.join(' | '));
    assert(
      `${gameId}-gameover`,
      probe.status === 'gameover' && probe.debugStatus === 'gameover',
      `dataset=${probe.status} debug=${String(probe.debugStatus)}`,
    );
    assert(
      'overlay-title',
      probe.overlayTitle === game.overlayTitle,
      probe.overlayTitle,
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
      'save-and-challenge-actions',
      probe.actionButtons.length >= 3,
      JSON.stringify(probe.actionButtons.map((button) => button.testid)),
    );
    assert(
      'overlay-action-structure',
      JSON.stringify(probe.overlayActionsChildren) ===
        JSON.stringify(expectedActions),
      JSON.stringify(probe.overlayActionsChildren),
    );

    if (phase === 'before') {
      assert(
        'no-achievement-feedback',
        probe.feedbackCount === 0 &&
          probe.unlockedIds.length === 0 &&
          probe.next.text === '',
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
        JSON.stringify({ parent: probe.feedbackParentTestId }),
      );
      assert(
        'feedback-visible',
        probe.feedbackVisible,
        JSON.stringify(probe.feedbackBox),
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
        'action-buttons-in-frame',
        actionButtonsInFrame,
        JSON.stringify(
          probe.actionButtons
            .filter((button) => !button.inFrame)
            .map((button) => button.testid),
        ),
      );
    }

    const saved = JSON.parse(probe.storage[ACHIEVEMENT_KEY] ?? 'null');
    assert(
      'progress-saved',
      saved?.plays?.[gameId] === game.expectedProgressCount,
      probe.storage[ACHIEVEMENT_KEY] ?? 'absent',
    );

    const fileName = captureFileName(phase, gameId, viewport.name);
    await captureScreenshot(page, fileName, {
      engine: 'chromium',
      outputDir: resolve(CAPTURE_REPO_ROOT, TEMP_DIR),
      fullPage: false,
      stable: true,
    });
    const bytes = readFileSync(resolve(CAPTURE_REPO_ROOT, TEMP_DIR, fileName));
    const size = pngSize(bytes);
    assert(
      'png-matches-viewport',
      size.width === viewport.width && size.height === viewport.height,
      `${size.width}x${size.height}`,
    );

    return {
      record: {
        file: fileName,
        phase,
        game: gameId,
        viewport: viewport.name,
        fullPage: false,
        deviceScaleFactor: 1,
        engine: 'chromium',
        route: game.route,
        hash: game.hash,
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

async function captureTree(browser, root, port, phase) {
  const server = startPreview(root, port);
  const origin = `http://127.0.0.1:${String(port)}`;
  try {
    await waitForPreviewServer(server, { origin, port });
    const captures = [];
    for (const gameId of GAME_ORDER) {
      for (const viewport of VIEWPORTS) {
        captures.push(
          await captureShot(browser, viewport, origin, phase, gameId),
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

async function main() {
  // `BEFORE_ROOT` / `AFTER_ROOT` let the guard tests point the direct entry at
  // controlled temporary archives without touching the checkout's `.plan/`.
  const beforeRoot = resolve(
    CAPTURE_REPO_ROOT,
    process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
  );
  const afterRoot = resolve(
    CAPTURE_REPO_ROOT,
    process.env.AFTER_ROOT ?? DEFAULT_AFTER_ROOT,
  );
  const beforeTree = prepareRoot(beforeRoot, 'before');
  const afterTree = prepareRoot(afterRoot, 'after');

  buildTree(beforeRoot, `before (${BEFORE_PRODUCT_SHORT})`);
  buildTree(afterRoot, `after (${AFTER_PRODUCT_SHORT})`);

  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

  mkdirSync(resolve(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true });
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
        state: game.state,
        overlayTitle: game.overlayTitle,
        seededProgress: seededProgress(gameId),
        expectedUnlocks: game.expectedUnlocks,
        expectedUnlockTexts: game.expectedUnlockTexts,
        expectedNextText: game.expectedNextText,
        expectedProgressCount: game.expectedProgressCount,
      };
    });
    const report = {
      script: SCRIPT_NAME,
      issue: 1412,
      subtask: 't2',
      title:
        'Four-game settlement achievement feedback Before / After evidence (Issue #1412 / t2)',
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
      },
      scenario: {
        state: 'gameover settlement after a real round in each of the four games',
        theme: SCHEME,
        reducedMotion: 'reduce',
        locale: LOCALE,
        timezone: TIMEZONE,
        deviceScaleFactor: 1,
        engine: 'chromium',
        screenshot: 'viewport screenshot (1440x1000 and 320x640)',
        viewports: VIEWPORTS,
        progressStorageKey: ACHIEVEMENT_KEY,
        games,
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

    const evidenceDir = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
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
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  await main();
}
