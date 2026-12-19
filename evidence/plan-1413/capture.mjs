#!/usr/bin/env node
/**
 * Before / After visual evidence for the Minesweeper and Zhen Sha settlement
 * achievement feedback (Issue #1413 / t2).
 *
 * Two fixed product trees are built and captured:
 *
 *   before: baseline main 9a4d61d5 (before the shared achievement settlement
 *           existed, so the Minesweeper and Zhen Sha settlements have only
 *           their existing actions and no achievement feedback);
 *   after:  product commit 1c837f49 (PR #1543, which contains both the #1493
 *           Minesweeper wiring and the #1543 Zhen Sha wiring; both settlement
 *           overlays append the shared achievement feedback block showing this
 *           round's unlocks and the next badge).
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1413-before .plan/plan-1413-after
 *   git archive 9a4d61d5 | tar -x -C .plan/plan-1413-before
 *   git archive 1c837f49 | tar -x -C .plan/plan-1413-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1413/capture.mjs
 *
 * Both trees are served by `vite preview` and rendered by real Chromium. Each
 * game reaches a real game-over settlement through its fixed debug scenario
 * with seeded achievement progress: the target game has 9 played rounds and 2
 * daily check-ins, so one real settlement unlocks that game's ten-round badge
 * plus `十局成就` and shows the next badge with its remaining count. Before
 * must have no achievement feedback element; After must have exactly one
 * feedback block, in the settlement action group, fully inside the viewport,
 * without covering any action button or causing horizontal overflow. All
 * assertions must pass before any PNG or the report is published.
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
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE,
  BEFORE_PRODUCT_TREE_SHA256,
  assertAfterProductTree,
  assertBeforeProductTree,
  assertPhaseMarkers,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1413/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1413';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1413-captures';
const BEFORE_ROOT = '.plan/plan-1413-before';
const AFTER_ROOT = '.plan/plan-1413-after';
const DEFAULT_PREVIEW_PORT = 4613;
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
const EXPECTED_NEXT_TEXT = '下一枚：贪食蛇·首局，还差 1 局';
const EXPECTED_PROGRESS_COUNT = 10;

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
  process.exit(0);
}

function seededProgress(gameId) {
  const plays = {};
  for (const id of ACHIEVEMENT_GAME_IDS) {
    plays[id] = id === gameId ? 9 : 0;
  }
  return { version: 1, plays, dailyDays: 2 };
}

const GAME_SPECS = Object.freeze({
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
    expectedNextText: EXPECTED_NEXT_TEXT,
    expectedProgressCount: EXPECTED_PROGRESS_COUNT,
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
    expectedNextText: EXPECTED_NEXT_TEXT,
    expectedProgressCount: EXPECTED_PROGRESS_COUNT,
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

const GAME_ORDER = Object.freeze(['minesweeper', 'zhen-sha']);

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

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_PRODUCT_COMMIT : AFTER_PRODUCT_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE : AFTER_PRODUCT_TREE;
  const expectedSha =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const prepare = `mkdir -p ${displayRoot(root)} && git archive ${commit.slice(0, 8)} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(root, 'package.json')),
    `Missing ${phase} product tree at ${displayRoot(root)}. Prepare it on the host with:\n  ${prepare}`,
  );
  assertPhaseMarkers(root, phase);
  const digest = computeProductTreeDigest(root);
  check(
    digest.sha256 === expectedSha,
    `${phase}: product tree at ${displayRoot(root)} has sha256 ${digest.sha256}, ` +
      `expected the pinned ${phase} tree ${expectedSha}. Re-extract git archive ` +
      `${commit.slice(0, 8)}.`,
  );
  if (phase === 'before') {
    assertBeforeProductTree(root, expectedTree, { actual: digest });
  } else {
    assertAfterProductTree(root, expectedTree, { actual: digest });
  }
  return {
    commit,
    root: displayRoot(root),
    productTreeSha256: digest.sha256,
    fileCount: Object.keys(digest.files).length,
    manifest: `evidence/plan-1413/${phase}-product-tree.json`,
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
  if (gameId === 'minesweeper') {
    await page.locator('[data-cell]').first().waitFor();
    await page.getByTestId('status').filter({ hasText: '待开始' }).waitFor();
    await page.getByTestId(MINESWEEPER_WIN_CLICK).click();
    await waitForStatus(page, 'won', 12_000);
    await page.getByTestId('overlay-title').filter({ hasText: game.overlayTitle }).waitFor();
    await page.waitForSelector('[data-testid="report-save-button"]');
    await page.waitForSelector('[data-testid="challenge-action"]');
  } else {
    await page.getByTestId('zhen-sha-game').waitFor();
    await page.waitForFunction(
      () => window.__playground?.gameId === 'zhen-sha',
    );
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
    await page.getByTestId('overlay-title').filter({ hasText: game.overlayTitle }).waitFor();
    await page.waitForSelector('[data-testid="challenge-action"]');
    await page.waitForSelector('[data-testid="ghost-action"]');
  }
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
    // On the 320x640 fixed overlay and the Minesweeper overlay this is a no-op.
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

    assert('no-page-errors', errors.length === 0, errors.join(' | '));
    assert(
      'game-won',
      probe.status === 'won' && probe.debugStatus === 'won',
      `dataset=${probe.status} debug=${String(probe.debugStatus)}`,
    );
    assert('overlay-visible', probe.overlay.hidden === false, String(probe.overlay.hidden));
    assert('overlay-title', probe.overlayTitle === game.overlayTitle, probe.overlayTitle);
    assert('document-title', probe.documentTitle === game.documentTitle, probe.documentTitle);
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
    assert(
      'action-buttons-in-frame',
      actionButtonsInFrame,
      JSON.stringify(
        probe.actionButtons
          .filter((button) => !button.inFrame)
          .map((button) => button.testid),
      ),
    );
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

const beforeRoot = resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(CAPTURE_REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');
const workingTree = computeProductTreeDigest(CAPTURE_REPO_ROOT);
check(
  afterTree.productTreeSha256 === workingTree.sha256,
  `After archive product tree ${afterTree.productTreeSha256} differs from the ` +
    `working tree ${workingTree.sha256}; archive ${AFTER_PRODUCT_COMMIT.slice(0, 8)} ` +
    'and re-run so the screenshots describe the pinned After product tree.',
);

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
    };
  });
  const report = {
    script: SCRIPT_NAME,
    issue: 1413,
    subtask: 't2',
    title:
      'Minesweeper and Zhen Sha settlement achievement feedback Before / After evidence (Issue #1413 / t2)',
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
      workingTree: {
        productTreeSha256: workingTree.sha256,
        fileCount: Object.keys(workingTree.files).length,
      },
    },
    scenario: {
      state:
        'won settlement after a real round in Minesweeper or Zhen Sha; both target games end at a real game-over overlay',
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
      engine: 'chromium',
      screenshot:
        'viewport screenshot (1440x1000 and 320x640), dark theme, seeded achievement progress',
      viewports: VIEWPORTS,
      progressStorageKey: ACHIEVEMENT_KEY,
      expectedNextText: EXPECTED_NEXT_TEXT,
      expectedProgressCount: EXPECTED_PROGRESS_COUNT,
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
