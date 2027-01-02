#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2399 task t1: Snake and Breakout
 * large / xlarge text-scale adaptation.
 *
 * Before: d11de418, the task baseline where neither game has any
 *         `html[data-text-scale]` rules. The page is opened normally and the
 *         root font size is set to 24px in the page (the xlarge root size) so
 *         the current clipping / overflow is reproduced without depending on
 *         the later settings contract.
 * After:  this task's product commit (see AFTER_PRODUCT_COMMIT below), built
 *         from the same frozen archive with `settings.textScale = "xlarge"`,
 *         which the shell mirrors to `html[data-text-scale="xlarge"]` and a
 *         24px root font size.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures the same scenes in the same context (dark theme,
 * prefers-reduced-motion: reduce, zh-CN, UTC, DPR 1, fixed clock
 * 2026-12-28T12:00:00Z) for both games:
 *
 *   - snake-ready:    `#/games/snake?debug=1&seed=1&food=0,0` (HUD, side
 *                     panel, control list, hint, difficulty selector, ready
 *                     overlay and announcer)
 *   - snake-gameover: the same deterministic round started and turned up into
 *                     the wall, settling with report-save, challenge and
 *                     achievement actions
 *   - breakout-ready: `#/games/breakout?debug=1&seed=99` (same single-player
 *                     shell / panel / difficulty / ready overlay)
 *   - breakout-gameover: one life with the ball below the paddle, settling
 *                     automatically with the shared actions
 *
 * Each game gets a 320x640 scene and a 1440x1000 representative scene. Every
 * shot asserts its root font size (24px both phases), the phase's text-scale
 * attribute / storage state, the scene markers, clean page and console errors,
 * zero fetch / XHR / WebSocket requests, PNG dimensions equal to the viewport,
 * canvas backing size unchanged by the text scale, and the Before / After
 * layout contract (Before pins the pre-adaptation overlay / action values;
 * After pins fixed viewport overlays, wrapping copy, one-column actions,
 * >=44px targets and a viewport-contained game view).
 *
 * Prepare both trees on the host (the linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2399-snake-breakout-before .plan/plan-2399-snake-breakout-after
 *   git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2399-snake-breakout-before
 *   git archive <AFTER_PRODUCT_COMMIT> | tar -x -C .plan/plan-2399-snake-breakout-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2399-snake-breakout/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2399-snake-breakout/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2399-snake-breakout';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2399-snake-breakout-before';
const AFTER_ROOT = '.plan/plan-2399-snake-breakout-after';
const DEFAULT_PREVIEW_PORT = 4799;

const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const BEFORE_SHORT = 'd11de418';
const AFTER_PRODUCT_COMMIT = '7d94bd1bce002911e14adafcc51f0ce16b380a77';
const AFTER_PRODUCT_SHORT = '7d94bd1b';
const BEFORE_PRODUCT_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_PRODUCT_TREE_SHA256 =
  '96d2f7a26124c3753244c2b281af2fbb87e80cef3ea6c9fa04e47246e475999a';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 208;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const TARGET_ROOT_PX = '24px';
const AFTER_TIER = 'xlarge';
const VIEWPORTS = Object.freeze([
  { id: '320x640', width: 320, height: 640 },
  { id: '1440x1000', width: 1440, height: 1000 },
]);
const STORAGE_KEYS = Object.freeze({
  textScale: 'playground:v1:settings.textScale',
});
const SCENES = Object.freeze({
  'snake-ready': {
    route: '#/games/snake?debug=1&seed=1&food=0,0',
    waitFor: '[data-testid="snake-game"]',
    label:
      '贪食蛇开始层（HUD、侧栏、操作表、提示、难度选择器、开始覆盖层与 announcer）',
  },
  'snake-gameover': {
    route: '#/games/snake?debug=1&seed=1&food=0,0',
    waitFor: '[data-testid="snake-game"]',
    label: '贪食蛇结算覆盖层与动作组（再来一局、保存战报、挑战、成就反馈）',
  },
  'breakout-ready': {
    route: '#/games/breakout?debug=1&seed=99',
    waitFor: '[data-testid="breakout-game"]',
    label:
      '打砖块开始层（HUD、侧栏、操作表、提示、难度选择器、开始覆盖层与 announcer）',
  },
  'breakout-gameover': {
    route: '#/games/breakout?debug=1&lives=1&ball=240,700,0,680',
    waitFor: '[data-testid="breakout-game"]',
    label: '打砖块结算覆盖层与动作组（再来一局、保存战报、挑战、成就反馈）',
  },
});
const SHOTS = Object.freeze([
  { scene: 'snake-ready', viewport: '320x640' },
  { scene: 'snake-gameover', viewport: '320x640' },
  { scene: 'snake-ready', viewport: '1440x1000' },
  { scene: 'breakout-ready', viewport: '320x640' },
  { scene: 'breakout-gameover', viewport: '320x640' },
  { scene: 'breakout-ready', viewport: '1440x1000' },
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

function seedStorage(phase) {
  if (phase === 'before') {
    return {};
  }
  return { [STORAGE_KEYS.textScale]: AFTER_TIER };
}

/**
 * Read the root scale, canvas backing size, scene markers, layout geometry,
 * computed styles, overflow and storage from the real page before the
 * screenshot is written.
 */
async function readPageState(page) {
  return page.evaluate(
    ({ keys }) => {
      const root = document.documentElement;
      const body = document.body;
      const view = document.querySelector('#view');
      const rootStyle = getComputedStyle(root);
      const bodyStyle = getComputedStyle(body);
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
      const round = (value) => Math.round(value * 10) / 10;
      const rectOf = (selector) => {
        const node = element(selector);
        if (node === null) {
          return null;
        }
        const box = node.getBoundingClientRect();
        return {
          left: round(box.left),
          top: round(box.top),
          right: round(box.right),
          bottom: round(box.bottom),
          width: round(box.width),
          height: round(box.height),
        };
      };
      const boxOf = (selector) => {
        const node = element(selector);
        if (node === null) {
          return null;
        }
        return {
          clientWidth: node.clientWidth,
          scrollWidth: node.scrollWidth,
          clientHeight: node.clientHeight,
          scrollHeight: node.scrollHeight,
        };
      };
      const buttonRects = (selector) =>
        [...document.querySelectorAll(selector)]
          .filter((node) => {
            const box = node.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          })
          .map((node) => {
            const box = node.getBoundingClientRect();
            return {
              text: (node.textContent ?? '').trim().slice(0, 24),
              left: round(box.left),
              top: round(box.top),
              right: round(box.right),
              bottom: round(box.bottom),
              width: round(box.width),
              height: round(box.height),
              insideViewport:
                box.left >= -1 &&
                box.right <= window.innerWidth + 1 &&
                box.top >= -1 &&
                box.bottom <= window.innerHeight + 1,
              insideHorizontally:
                box.left >= -1 && box.right <= window.innerWidth + 1,
              horizontalOverflow: node.scrollWidth > node.clientWidth + 1,
            };
          });
      const overflowingElements = [...document.querySelectorAll('body *')]
        .map((node) => {
          const box = node.getBoundingClientRect();
          if (box.width <= 0 && box.height <= 0) {
            return null;
          }
          if (box.right <= window.innerWidth + 1 && box.left >= -1) {
            return null;
          }
          const className =
            typeof node.className === 'string' ? node.className.trim() : '';
          return {
            selector: `${node.tagName.toLowerCase()}${
              className === ''
                ? ''
                : `.${className.split(/\s+/).join('.')}`
            }`,
            left: round(box.left),
            right: round(box.right),
            width: round(box.width),
            withinGame: view !== null && view.contains(node),
          };
        })
        .filter((item) => item !== null)
        .slice(0, 20);
      const canvas = element('#view canvas');
      const overlay = element('[data-testid="overlay"]');
      const overlayTitle = text('[data-testid="overlay-title"]');
      const isSnake = exists('[data-testid="snake-game"]');
      const isBreakout = exists('[data-testid="breakout-game"]');
      const stageSelector = isSnake ? '.snake-stage' : '.breakout-stage';
      const mainSelector = isSnake ? '.snake-main' : '.breakout-main';
      const panelSelector = isSnake ? '.snake-panel' : '.breakout-panel';
      const auxSelector = isSnake ? '.snake-touch' : '.breakout-touch-hint';
      const hintSelector = isSnake ? '.snake-hint' : '.breakout-hint';
      const overlayVisible =
        overlay !== null && !overlay.hidden && overlay.getBoundingClientRect().height > 0;
      const overlayActionsSelector = '[data-testid="overlay-actions"]';
      const overlayCardSelector = isSnake
        ? '.snake-overlay-card'
        : '.breakout-overlay-card';
      const overlayActionsColumns = styleOf(
        overlayActionsSelector,
        'grid-template-columns',
      );
      const actionButtons = buttonRects(`${overlayActionsSelector} button`);
      const difficultyButtons = buttonRects(
        '[data-testid="difficulty-selector"] button',
      );
      const panelButtons = buttonRects('.panel-actions button');
      const touchButtons = isSnake
        ? buttonRects('.snake-key')
        : buttonRects('.breakout-touch-hint');
      const allGameButtons = buttonRects('.view--game button');
      const layout = {
        mainRect: rectOf(mainSelector),
        panelRect: rectOf(panelSelector),
        stageRect: rectOf(stageSelector),
        auxRect: rectOf(auxSelector),
        auxDisplay: styleOf(auxSelector, 'display'),
        auxBox: boxOf(auxSelector),
        hintRect: rectOf(hintSelector),
        hintBox: boxOf(hintSelector),
      };
      const common = {
        viewClass: view === null ? null : view.className,
        headingText: text('.view--game .game-heading-copy h1'),
        backLinkRect: rectOf('.view--game .back-link'),
        backLinkWhiteSpace: styleOf('.view--game .back-link', 'white-space'),
        headingRect: rectOf('.view--game .game-heading'),
        headingColumns: styleOf(
          '.view--game .game-heading',
          'grid-template-columns',
        ),
        panelCardCount: count('.view--game .panel-card'),
        panelCardOverflowX: styleOf('.view--game .panel-card', 'overflow-x'),
        controlListCount: count('.view--game .control-list'),
        controlListDdOverflowWrap: styleOf(
          '.view--game .control-list dd',
          'overflow-wrap',
        ),
        controlListKbdWhiteSpace: styleOf(
          '.view--game .control-list kbd',
          'white-space',
        ),
        panelActionCount: count('.view--game .panel-actions'),
        buttonCount: allGameButtons.length,
        minButtonHeight:
          allGameButtons.length === 0
            ? null
            : Math.min(...allGameButtons.map((rect) => rect.height)),
        buttonsOutsideViewportHorizontally: allGameButtons.filter(
          (rect) => !rect.insideHorizontally,
        ).length,
        buttonsClippedHorizontally: allGameButtons.filter(
          (rect) => rect.horizontalOverflow,
        ).length,
        gameShellRect: rectOf('#view > *'),
        gameHeadingRect: rectOf('.view--game .game-heading'),
        maxPanelCardRight:
          count('.view--game .panel-card') === 0
            ? null
            : Math.max(
                ...[...document.querySelectorAll('.view--game .panel-card')].map(
                  (node) => round(node.getBoundingClientRect().right),
                ),
              ),
        maxButtonRight:
          allGameButtons.length === 0
            ? null
            : Math.max(...allGameButtons.map((rect) => rect.right)),
      };
      const commonGame = {
        game: isSnake || isBreakout,
        snake: isSnake,
        breakout: isBreakout,
        canvas: canvas === null
          ? null
          : {
              width: canvas.width,
              height: canvas.height,
              rect: rectOf('#view canvas'),
            },
        stageRect: rectOf(stageSelector),
        overlayVisible,
        overlayTitle,
        overlayPosition: overlay === null ? null : getComputedStyle(overlay).position,
        overlayDisplay: overlay === null ? null : getComputedStyle(overlay).display,
        overlayOverflowX:
          overlay === null ? null : getComputedStyle(overlay).overflowX,
        overlayOverflowY:
          overlay === null ? null : getComputedStyle(overlay).overflowY,
        overlayRect: rectOf('[data-testid="overlay"]'),
        overlayBox: boxOf('[data-testid="overlay"]'),
        overlayCardRect: rectOf(overlayCardSelector),
        overlayCardBox: boxOf(overlayCardSelector),
        overlayActionsRect: rectOf(overlayActionsSelector),
        overlayActionsBox: boxOf(overlayActionsSelector),
        overlayActionsColumns,
        overlayActionsColumnCount:
          overlayActionsColumns === null ||
          overlayActionsColumns === '' ||
          overlayActionsColumns === 'none'
            ? null
            : overlayActionsColumns.split(/\s+/).length,
        actionButtons,
        actionButtonsInsideViewport: actionButtons.filter(
          (rect) => rect.insideViewport,
        ).length,
        difficultyButtons,
        panelButtons,
        touchButtons,
        announcer: {
          exists: exists('[data-testid="announcer"]'),
          position: styleOf('[data-testid="announcer"]', 'position'),
          width: styleOf('[data-testid="announcer"]', 'width'),
          height: styleOf('[data-testid="announcer"]', 'height'),
          overflow: styleOf('[data-testid="announcer"]', 'overflow'),
        },
        hint: {
          text: text(hintSelector),
          overflowWrap: styleOf(hintSelector, 'overflow-wrap'),
          whiteSpace: styleOf(hintSelector, 'white-space'),
          fontSize: styleOf(hintSelector, 'font-size'),
        },
        panelGridColumns: styleOf('.view--game aside', 'grid-template-columns'),
        rowOverflowWrap: styleOf('.view--game .snake-row, .view--game .breakout-row', 'overflow-wrap'),
        difficultyButton: {
          height: difficultyButtons[0]?.height ?? null,
          whitespace: styleOf(
            '[data-testid="difficulty-selector"] button',
            'white-space',
          ),
          overflowWrap: styleOf(
            '[data-testid="difficulty-selector"] button',
            'overflow-wrap',
          ),
          fontSize: styleOf(
            '[data-testid="difficulty-selector"] button',
            'font-size',
          ),
        },
      };
      return {
        title: document.title,
        tier: root.getAttribute('data-text-scale'),
        rootFontSize: rootStyle.fontSize,
        bodyFontSize: bodyStyle.fontSize,
        bodyScrollWidth: body.scrollWidth,
        bodyClientWidth: body.clientWidth,
        rootScrollWidth: root.scrollWidth,
        rootClientWidth: root.clientWidth,
        overflowWithinViewport: root.scrollWidth <= root.clientWidth + 1,
        overflowingElements,
        storage: {
          textScale: window.localStorage.getItem(keys.textScale),
        },
        common,
        commonGame,
        layout,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    },
    { keys: STORAGE_KEYS },
  );
}

function scenePasses(spec, state) {
  const game = state.commonGame;
  if (!game.game || game.canvas === null) {
    return false;
  }
  if (spec.scene === 'snake-ready') {
    return (
      game.snake === true &&
      game.overlayVisible === true &&
      game.overlayTitle === '吃掉果实，别撞墙' &&
      game.actionButtons.length >= 1
    );
  }
  if (spec.scene === 'snake-gameover' || spec.scene === 'breakout-gameover') {
    return (
      game.overlayVisible === true &&
      game.overlayTitle ===
        (spec.scene === 'snake-gameover' ? '撞上了' : '生命用完了') &&
      game.actionButtons.length >= 2
    );
  }
  return (
    spec.scene === 'breakout-ready' &&
    game.breakout === true &&
    game.overlayVisible === true &&
    game.overlayTitle === '击碎整面砖墙'
  );
}

function buildAssertions(
  phase,
  spec,
  viewport,
  state,
  pageErrors,
  consoleErrors,
  networkRequests,
) {
  const game = state.commonGame;
  const assertions = [
    {
      name: 'root font size is pinned to the 24px xlarge baseline',
      pass: state.rootFontSize === TARGET_ROOT_PX,
      detail: `expected ${TARGET_ROOT_PX}, observed ${state.rootFontSize}`,
    },
    {
      name: 'phase text-scale attribute matches the capture contract',
      pass:
        phase === 'before'
          ? state.tier === null
          : state.tier === AFTER_TIER,
      detail: `expected ${phase === 'before' ? 'null' : AFTER_TIER}, observed ${String(state.tier)}`,
    },
    {
      name: 'phase text-scale storage matches the capture contract',
      pass:
        phase === 'before'
          ? state.storage.textScale === null
          : state.storage.textScale === AFTER_TIER,
      detail: `expected ${phase === 'before' ? 'null' : AFTER_TIER}, observed ${String(state.storage.textScale)}`,
    },
    {
      name: 'page rendered the requested scene state',
      pass: scenePasses(spec, state),
      detail: JSON.stringify({ game: game.game, overlayTitle: game.overlayTitle, overlayVisible: game.overlayVisible, actionButtons: game.actionButtons.length }),
    },
    {
      name: 'page emitted no pageerror',
      pass: pageErrors.length === 0,
      detail: pageErrors.join(' | ') || 'none',
    },
    {
      name: 'page emitted no console.error',
      pass: consoleErrors.length === 0,
      detail: consoleErrors.join(' | ') || 'none',
    },
    {
      name: 'page made no fetch, XHR or WebSocket requests',
      pass: networkRequests.length === 0,
      detail: networkRequests.join(' | ') || 'none',
    },
    {
      name: 'viewport matches the named capture size',
      pass:
        state.viewport.width === viewport.width &&
        state.viewport.height === viewport.height,
      detail: `${String(state.viewport.width)}x${String(state.viewport.height)}`,
    },
    {
      name: 'canvas backing store is sized from the unchanged stage',
      pass:
        game.canvas !== null &&
        game.canvas.width > 0 &&
        game.canvas.height > 0 &&
        game.stageRect !== null,
      detail: JSON.stringify({ canvas: game.canvas, stage: game.stageRect }),
    },
    {
      name: 'long copy controls wrap instead of widening the game view',
      pass:
        typeof state.common.controlListDdOverflowWrap === 'string' &&
        typeof state.common.controlListKbdWhiteSpace === 'string' &&
        typeof game.hint.overflowWrap === 'string',
      detail: JSON.stringify({
        dd: state.common.controlListDdOverflowWrap,
        kbd: state.common.controlListKbdWhiteSpace,
        hint: game.hint.overflowWrap,
      }),
    },
    {
      name: 'announcer stays visually hidden',
      pass:
        game.announcer.exists === true &&
        game.announcer.position === 'absolute' &&
        game.announcer.overflow === 'hidden',
      detail: JSON.stringify(game.announcer),
    },
  ];

  if (phase === 'after') {
    assertions.push(
      {
        name: 'page has no horizontal scroll',
        pass: state.overflowWithinViewport === true,
        detail: `root scrollWidth=${String(state.rootScrollWidth)}, clientWidth=${String(state.rootClientWidth)}`,
      },
      {
        name: 'no element inside the game view overflows the viewport',
        pass: state.overflowingElements.every((item) => !item.withinGame),
        detail: JSON.stringify(state.overflowingElements.slice(0, 8)),
      },
      {
        name: 'every game button stays inside the viewport horizontally',
        pass:
          state.common.buttonsOutsideViewportHorizontally === 0 &&
          state.common.buttonsClippedHorizontally === 0,
        detail: `outside=${String(state.common.buttonsOutsideViewportHorizontally)}, clipped=${String(state.common.buttonsClippedHorizontally)}`,
      },
      {
        name: 'every game button keeps a 44px hit target',
        pass:
          state.common.minButtonHeight !== null &&
          state.common.minButtonHeight >= 44,
        detail: `min height=${String(state.common.minButtonHeight)}`,
      },
      {
        name: 'game shell and panel cards stay inside the viewport',
        pass:
          state.common.gameShellRect !== null &&
          state.common.gameShellRect.left >= -1 &&
          state.common.gameShellRect.right <= viewport.width + 1 &&
          state.common.maxPanelCardRight !== null &&
          state.common.maxPanelCardRight <= viewport.width + 1 &&
          state.common.maxButtonRight !== null &&
          state.common.maxButtonRight <= viewport.width + 1,
        detail: JSON.stringify({
          shell: state.common.gameShellRect,
          panelRight: state.common.maxPanelCardRight,
          buttonRight: state.common.maxButtonRight,
        }),
      },
      {
        name: 'overlay is a wrapping column scroller with wrapped cards',
        pass:
          game.overlayDisplay === 'flex' &&
          game.overlayOverflowX === 'hidden' &&
          game.overlayOverflowY === 'auto' &&
          game.overlayCardRect !== null &&
          game.overlayCardRect.left >= -1 &&
          game.overlayCardRect.right <= viewport.width + 1 &&
          game.overlayCardBox !== null &&
          game.overlayCardBox.scrollWidth <= game.overlayCardBox.clientWidth + 1 &&
          game.overlayActionsRect !== null &&
          game.overlayActionsRect.left >= -1 &&
          game.overlayActionsRect.right <= viewport.width + 1 &&
          game.overlayActionsBox !== null &&
          game.overlayActionsBox.scrollWidth <=
            game.overlayActionsBox.clientWidth + 1,
        detail: JSON.stringify({
          display: game.overlayDisplay,
          overflow: `${String(game.overlayOverflowX)}/${String(game.overlayOverflowY)}`,
          card: game.overlayCardRect,
          cardBox: game.overlayCardBox,
          actions: game.overlayActionsRect,
          actionsBox: game.overlayActionsBox,
        }),
      },
      {
        name: 'overlay action groups stack into one column',
        pass: game.overlayActionsColumnCount === 1,
        detail: `columns=${String(game.overlayActionsColumns)}`,
      },
      {
        name: 'overlay action buttons keep 44px targets and stay fully visible',
        pass:
          game.actionButtons.length >= 1 &&
          game.actionButtons.every(
            (button) =>
              button.insideViewport &&
              button.height >= 44 &&
              !button.horizontalOverflow,
          ) &&
          game.overlayCardRect !== null &&
          game.overlayCardRect.top >= -1 &&
          game.overlayCardRect.bottom <= viewport.height + 1 &&
          game.actionButtonsInsideViewport === game.actionButtons.length &&
          game.difficultyButtons.length === 3 &&
          game.difficultyButtons.every(
            (button) =>
              button.insideHorizontally &&
              button.height >= 44 &&
              !button.horizontalOverflow,
          ),
        detail: JSON.stringify({
          actions: game.actionButtons,
          difficulty: game.difficultyButtons,
          card: game.overlayCardRect,
        }),
      },
      {
        name: 'wrapping copy uses overflow-wrap:anywhere and scales with the root',
        pass:
          state.common.controlListDdOverflowWrap === 'anywhere' &&
          state.common.controlListKbdWhiteSpace === 'normal' &&
          game.hint.overflowWrap === 'anywhere' &&
          game.hint.whiteSpace === 'normal' &&
          Number.parseFloat(game.hint.fontSize) > 16 &&
          game.difficultyButton.overflowWrap === 'anywhere' &&
          game.difficultyButton.whitespace === 'normal' &&
          Number.parseFloat(game.difficultyButton.fontSize) > 16,
        detail: JSON.stringify({
          dd: state.common.controlListDdOverflowWrap,
          kbd: state.common.controlListKbdWhiteSpace,
          hint: game.hint,
          difficulty: game.difficultyButton,
        }),
      },
      {
        name: 'narrow and short viewports promote the overlay to a fixed scroller',
        pass:
          viewport.width > 860 && viewport.height > 720
            ? game.overlayPosition === 'absolute'
            : game.overlayPosition === 'fixed',
        detail: `position=${String(game.overlayPosition)}`,
      },
      {
        name: 'heading, main stage, side panel and touch hint do not overlap',
        pass:
          state.common.gameHeadingRect !== null &&
          state.layout.mainRect !== null &&
          state.layout.panelRect !== null &&
          state.layout.stageRect !== null &&
          state.layout.hintRect !== null &&
          state.common.gameHeadingRect.bottom <=
            state.layout.mainRect.top + 1 &&
          (viewport.width <= 860
            ? state.layout.panelRect.top >= state.layout.mainRect.bottom - 1
            : state.layout.panelRect.left >= state.layout.mainRect.right - 1) &&
          (state.layout.auxDisplay === 'none' ||
            (state.layout.auxRect !== null &&
              state.layout.auxRect.top >= state.layout.stageRect.bottom - 1)) &&
          (viewport.width <= 860
            ? state.layout.hintRect.top >= state.layout.mainRect.bottom - 1
            : state.layout.hintRect.left >= state.layout.stageRect.right - 1),
        detail: JSON.stringify({
          heading: state.common.gameHeadingRect,
          main: state.layout.mainRect,
          panel: state.layout.panelRect,
          stage: state.layout.stageRect,
          aux: state.layout.auxRect,
          auxDisplay: state.layout.auxDisplay,
          hint: state.layout.hintRect,
        }),
      },
    );
  } else {
    assertions.push(
      {
        name: 'baseline overlay keeps the pre-adaptation layout',
        pass: spec.scene.endsWith('-ready')
          ? game.overlayDisplay === 'grid' &&
            game.overlayOverflowY === 'visible' &&
            game.overlayPosition === 'absolute'
          : game.overlayDisplay === 'flex' &&
            game.overlayPosition === 'fixed',
        detail: JSON.stringify({
          display: game.overlayDisplay,
          overflowY: game.overlayOverflowY,
          position: game.overlayPosition,
        }),
      },
      {
        name: 'baseline settlement action row keeps its pre-adaptation columns',
        pass:
          spec.scene !== 'snake-gameover' ||
          game.overlayActionsColumnCount !== 1,
        detail: `columns=${String(game.overlayActionsColumns)}`,
      },
      {
        name: 'baseline game buttons keep the compact pre-adaptation wrapping',
        pass:
          game.difficultyButton.overflowWrap === 'normal' &&
          game.hint.overflowWrap === 'normal' &&
          state.common.controlListDdOverflowWrap === 'normal',
        detail: JSON.stringify({
          difficulty: game.difficultyButton,
          hint: game.hint.overflowWrap,
          dd: state.common.controlListDdOverflowWrap,
        }),
      },
      {
        name: 'baseline reproduces the narrow-viewport overflow / clipping',
        pass:
          viewport.width !== 320 ||
          (state.overflowWithinViewport === false &&
            (spec.scene.endsWith('-ready')
              ? game.actionButtons.some((button) => !button.insideViewport)
              : true)),
        detail: JSON.stringify({
          rootScrollWidth: state.rootScrollWidth,
          rootClientWidth: state.rootClientWidth,
          actions: game.actionButtons,
        }),
      },
    );
  }
  return assertions;
}

async function prepareScene(page, phase, spec) {
  if (phase === 'before') {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '24px';
    });
  }
  await page.waitForSelector('#view canvas', { state: 'visible' });
  if (spec.scene === 'snake-ready') {
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: '吃掉果实，别撞墙' })
      .waitFor();
    await page.getByTestId('overlay-actions').locator('button').first().waitFor();
  } else if (spec.scene === 'snake-gameover') {
    await page
      .getByTestId('overlay')
      .getByRole('button', { name: '开始游戏' })
      .click();
    await page.keyboard.press('ArrowUp');
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: '撞上了' })
      .waitFor({ timeout: 20_000 });
    await page.getByTestId('overlay-actions').locator('.report-save-action').waitFor();
    await page
      .getByTestId('overlay-actions')
      .locator('.challenge-settlement')
      .waitFor();
    await page
      .getByTestId('overlay-actions')
      .locator('.achievement-settlement')
      .waitFor();
  } else if (spec.scene === 'breakout-ready') {
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: '击碎整面砖墙' })
      .waitFor();
    await page.getByTestId('overlay-actions').locator('button').first().waitFor();
  } else if (spec.scene === 'breakout-gameover') {
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: '生命用完了' })
      .waitFor({ timeout: 20_000 });
    await page.getByTestId('overlay-actions').locator('.report-save-action').waitFor();
    await page
      .getByTestId('overlay-actions')
      .locator('.challenge-settlement')
      .waitFor();
    await page
      .getByTestId('overlay-actions')
      .locator('.achievement-settlement')
      .waitFor();
  }
}

async function captureShot(browser, phase, origin, spec, viewport) {
  const scene = SCENES[spec.scene];
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: DPR,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const networkRequests = [];
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('request', (request) => {
    const type = request.resourceType();
    if (type === 'fetch' || type === 'xhr' || type === 'websocket') {
      networkRequests.push(`${request.method()} ${request.url()}`);
    }
  });
  try {
    await page.addInitScript((seed) => {
      for (const [key, value] of Object.entries(seed)) {
        window.localStorage.setItem(key, value);
      }
    }, seedStorage(phase));
    await page.clock.setFixedTime(FIXED_NOW_MS);
    await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(scene.waitFor, { state: 'visible' });
    await prepareScene(page, phase, spec);
    await settleCapturePaint(page);

    const state = await readPageState(page);
    const assertions = buildAssertions(
      phase,
      spec,
      viewport,
      state,
      pageErrors,
      consoleErrors,
      networkRequests,
    );
    console.log(
      JSON.stringify({
        phase,
        scene: spec.scene,
        viewport: viewport.id,
        rootFontSize: state.rootFontSize,
        rootScrollWidth: state.rootScrollWidth,
        rootClientWidth: state.rootClientWidth,
        common: state.common,
        commonGame: {
          overlayPosition: state.commonGame.overlayPosition,
          overlayDisplay: state.commonGame.overlayDisplay,
          overlayOverflowY: state.commonGame.overlayOverflowY,
          overlayActionsColumns: state.commonGame.overlayActionsColumns,
          actionButtons: state.commonGame.actionButtons,
          difficultyButtons: state.commonGame.difficultyButtons.length,
          canvas: state.commonGame.canvas,
          stageRect: state.commonGame.stageRect,
        },
        failedAssertions: assertions
          .filter((assertion) => !assertion.pass)
          .map((assertion) => `${assertion.name}: ${assertion.detail}`),
      }),
    );
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const png = pngSize(bytes);
    assertions.push({
      name: 'PNG dimensions equal the named viewport',
      pass: png.width === viewport.width && png.height === viewport.height,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${png.width}x${png.height}`,
    });
    return {
      file: `${phase}-${spec.scene}-${viewport.id}.png`,
      phase,
      scene: spec.scene,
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

function stripBytes(shot) {
  const rest = { ...shot };
  delete rest.data;
  return rest;
}

function comparison(scene, viewport, left, right) {
  return {
    scene,
    viewport: { width: viewport.width, height: viewport.height },
    viewportId: viewport.id,
    beforeFile: left.file,
    afterFile: right.file,
    beforeSha256: left.sha256,
    afterSha256: right.sha256,
    bytesDiffer: left.sha256 !== right.sha256,
    canvas: {
      before: left.state.commonGame.canvas,
      after: right.state.commonGame.canvas,
      sizeUnchanged:
        left.state.commonGame.canvas !== null &&
        right.state.commonGame.canvas !== null &&
        left.state.commonGame.canvas.width ===
          right.state.commonGame.canvas.width &&
        left.state.commonGame.canvas.height ===
          right.state.commonGame.canvas.height,
    },
  };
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
        console.log(
          `capturing ${phase} ${spec.scene} ${viewport.width}x${viewport.height}`,
        );
        screenshots.push(
          await captureShot(browser, phase, origin, spec, viewport),
        );
      }
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = [];
  for (const spec of SHOTS) {
    const viewport = VIEWPORTS.find((item) => item.id === spec.viewport);
    check(viewport !== undefined, `unknown viewport ${spec.viewport}`);
    const before = byFile.get(`before-${spec.scene}-${viewport.id}.png`);
    const after = byFile.get(`after-${spec.scene}-${viewport.id}.png`);
    check(
      before !== undefined && after !== undefined,
      `missing screenshots for comparison ${spec.scene} ${viewport.id}.`,
    );
    comparisons.push(comparison(spec.scene, viewport, before, after));
  }

  const assertions = [
    {
      name: `all ${String(screenshots.length)} screenshots pass their per-shot DOM, layout and state assertions`,
      pass: screenshots.every((shot) =>
        shot.assertions.every((item) => item.pass),
      ),
      detail: `${String(screenshots.length)} shots across 2 phases x ${String(SHOTS.length)} scene/viewport combinations`,
    },
    {
      name: 'every Before / After pair has different screenshot bytes',
      pass: comparisons.every((item) => item.bytesDiffer),
      detail: comparisons
        .map(
          (item) =>
            `${item.scene}@${item.viewportId}: ${item.bytesDiffer ? 'bytes differ' : 'bytes identical'}`,
        )
        .join(', '),
    },
    {
      name: 'canvas backing size is unchanged by the text scale in every pair',
      pass: comparisons.every((item) => item.canvas.sizeUnchanged),
      detail: comparisons
        .map(
          (item) =>
            `${item.scene}@${item.viewportId}: ${item.canvas.sizeUnchanged ? 'unchanged' : 'changed'}`,
        )
        .join(', '),
    },
  ];
  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2399',
    subtask: 't1',
    title:
      'Snake and Breakout large / xlarge text adaptation Before / After evidence for #2399/t1',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
    rootFontPx: 24,
    afterTextScale: AFTER_TIER,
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
      route: scene.route,
      label: scene.label,
    })),
    viewports: VIEWPORTS.map(({ id, width, height }) => ({ id, width, height })),
    screenshots: screenshots.map(stripBytes),
    comparisons,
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
