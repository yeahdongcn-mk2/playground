#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2399 task t2: the Tetris and 2048 games
 * under the xlarge body text scale.
 *
 * Before: d11de418, the task baseline that predates the `settings.textScale`
 *         contract and the game-level large-text adaptation rules. The page
 *         has no `data-text-scale` attribute, so the capture sets the root
 *         font size to 24px on the real d11de418 build to reproduce the
 *         current cropping / overflow at the xlarge text size.
 * After:  the task branch merge commit (current main + the t2 large-text CSS
 *         and contract tests). `settings.textScale = 'xlarge'` is seeded in
 *         localStorage before boot, which mirrors `<html data-text-scale=
 *         "xlarge">` and a 24px root font size through the real setting
 *         contract. The evidence commit changes no product tree, so its
 *         product tree equals the pinned After product commit byte-for-byte.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * validated by product-tree digest / file count, built and served inside the
 * fixed Playwright container. Real Chromium captures the same scenes in the
 * same context (dark theme, prefers-reduced-motion: reduce, zh-CN, UTC, DPR 1,
 * fixed clock 2026-12-28T12:00:00Z) at 1440x1000 and 320x640:
 *
 *   - 2048-ready:    `#/games/2048?debug=1` READY page
 *   - 2048-panel:    started from READY and scrolled to the difficulty card /
 *                    hint at the bottom of its side panel; the overlay is
 *                    hidden only in the real playing state
 *   - 2048-gameover: the deterministic stuck board from `?debug=1`, one
 *                    ArrowLeft move and seeded achievement progress, which
 *                    renders the settlement overlay and action group
 *   - tetris-ready:  `#/games/tetris?debug=1` READY page
 *   - tetris-panel:  started from READY and scrolled to the difficulty card /
 *                    hint at the bottom of its side panel
 *   - tetris-gameover: `#/games/tetris?debug=1&board=<full>` settles on the
 *                    first spawn and renders the settlement overlay
 *
 * Every shot asserts the root font size is 24px, body stays 16px on the
 * baseline while it follows the 1rem root scale (24px) After, the scene
 * marker / status is present, no page or console error occurs and no fetch /
 * XHR / WebSocket request is made. After shots additionally assert no
 * horizontal scrolling or clipping, key controls inside the viewport with a
 * >=44px hit target, and no overlapping hit-testable controls; Before shots
 * pin the matching baseline defects so a later partial fix cannot pass
 * silently. Canvas logical sizes are compared Before / After for every scene.
 *
 * Prepare both trees on the host (a linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2399-tetris-2048-before .plan/plan-2399-tetris-2048-after
 *   git archive d11de418ed4fbd340b3dc2888e278b8d7804f26d | tar -x -C .plan/plan-2399-tetris-2048-before
 *   git archive 9df26acc9f6828d408795e557506bad7f0da8d76 | tar -x -C .plan/plan-2399-tetris-2048-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2399-tetris-2048/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2399-tetris-2048/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2399-tetris-2048';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2399-tetris-2048-before';
const AFTER_ROOT = '.plan/plan-2399-tetris-2048-after';
const DEFAULT_PREVIEW_PORT = 4801;

const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const BEFORE_SHORT = 'd11de418';
const AFTER_PRODUCT_COMMIT = '9df26acc9f6828d408795e557506bad7f0da8d76';
const AFTER_PRODUCT_SHORT = '9df26acc';
const BEFORE_PRODUCT_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_PRODUCT_TREE_SHA256 =
  'b0051f3699943d72c6fd86d3ed3d07ce60ba756f713ddb52c6c56be58a9ff01a';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 206;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const TEXT_SCALE = 'xlarge';
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const STUCK_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';
const TETRIS_FULL_BOARD = Array.from({ length: 20 }, () => 'I'.repeat(10)).join(
  '/',
);
const STORAGE_KEYS = Object.freeze({
  textScale: 'playground:v1:settings.textScale',
  achievementProgress: 'playground:v1:achievement.progress',
  tetrisDifficulty: 'playground:v1:tetris.difficulty',
});
/** Empty-progress record; one finished run raises `plays.<game>` to 1 so the settlement unlocks the first badge. */
const ACHIEVEMENT_PROGRESS =
  '{"version":1,"plays":{"snake":0,"tetris":0,"2048":0,"breakout":0,"minesweeper":0,"zhen-sha":0},"dailyDays":0}';
const SCENES = Object.freeze({
  '2048-ready': {
    route: '#/games/2048?debug=1',
    waitFor: '[data-testid="2048-game"][data-status="ready"]',
    status: 'ready',
    label: '2048 待开始页（HUD / 棋盘 / 开始覆盖层 / 侧栏 / 难度选择器 / 提示）',
    panel: null,
  },
  '2048-panel': {
    route: '#/games/2048?debug=1',
    initialWaitFor: '[data-testid="2048-game"][data-status="ready"]',
    waitFor: '[data-testid="2048-game"][data-status="playing"]',
    status: 'playing',
    label: '2048 进行中页侧栏（状态动作 / 难度选择器 / 提示）',
    panel: '.game-2048-difficulty',
    prepare: 'start',
  },
  '2048-gameover': {
    route: `#/games/2048?debug=1&board=${STUCK_BOARD}&seed=135`,
    initialWaitFor: '[data-testid="2048-game"][data-status="ready"]',
    waitFor: '[data-testid="2048-game"][data-status="gameover"]',
    status: 'gameover',
    label: '2048 结算覆盖层与动作组（开始 / 重开 / 保存战报 / 发起挑战 / 成就）',
    panel: null,
    prepare: '2048-gameover',
  },
  'tetris-ready': {
    route: '#/games/tetris?debug=1',
    waitFor: '[data-testid="tetris-game"][data-status="ready"]',
    status: 'ready',
    label: '俄罗斯方块待开始页（HUD / 棋盘 / 开始覆盖层 / 侧栏 / 难度选择器 / 提示）',
    panel: null,
  },
  'tetris-panel': {
    route: '#/games/tetris?debug=1',
    initialWaitFor: '[data-testid="tetris-game"][data-status="ready"]',
    waitFor: '[data-testid="tetris-game"][data-status="running"]',
    status: 'running',
    label: '俄罗斯方块进行中页侧栏（状态动作 / 难度选择器 / 提示）',
    panel: '.tetris-difficulty',
    prepare: 'start',
  },
  'tetris-gameover': {
    route: `#/games/tetris?debug=1&board=${TETRIS_FULL_BOARD}`,
    initialWaitFor: '[data-testid="tetris-game"]',
    waitFor: '[data-testid="tetris-game"][data-status="gameover"]',
    status: 'gameover',
    label: '俄罗斯方块结算覆盖层与动作组（再来一局 / 保存战报 / 发起挑战 / 成就）',
    panel: null,
    prepare: 'tetris-gameover',
  },
});
const SHOTS = Object.freeze([
  { scene: '2048-ready', viewport: '1440x1000' },
  { scene: '2048-ready', viewport: '320x640' },
  { scene: '2048-panel', viewport: '320x640' },
  { scene: '2048-gameover', viewport: '1440x1000' },
  { scene: '2048-gameover', viewport: '320x640' },
  { scene: 'tetris-ready', viewport: '1440x1000' },
  { scene: 'tetris-ready', viewport: '320x640' },
  { scene: 'tetris-panel', viewport: '320x640' },
  { scene: 'tetris-gameover', viewport: '1440x1000' },
  { scene: 'tetris-gameover', viewport: '320x640' },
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

function seedStorage(scene) {
  const seed = { [STORAGE_KEYS.textScale]: TEXT_SCALE };
  if (scene.endsWith('-gameover')) {
    seed[STORAGE_KEYS.achievementProgress] = ACHIEVEMENT_PROGRESS;
  }
  if (scene === 'tetris-panel') {
    // The easy tier's 1100ms gravity keeps the running panel deterministic
    // for the short capture window before the first automatic drop.
    seed[STORAGE_KEYS.tetrisDifficulty] = 'easy';
  }
  return seed;
}

/**
 * Read the root / body text sizes, scene marker, sample font sizes, overflow,
 * clipping, hit targets, overlay geometry and canvas logical size from the real
 * page before the screenshot is written.
 */
async function readPageState(page, spec, viewport) {
  return page.evaluate(
    ({ scene, viewport }) => {
      const root = document.documentElement;
      const body = document.body;
      const rootStyle = getComputedStyle(root);
      const bodyStyle = getComputedStyle(body);
      const game = document.querySelector(
        scene.startsWith('2048')
          ? '[data-testid="2048-game"]'
          : '[data-testid="tetris-game"]',
      );
      const all = game ? [...game.querySelectorAll('*')] : [];
      const isHidden = (element) => {
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden') {
          return true;
        }
        if (element.closest('[hidden]') !== null) {
          return true;
        }
        if (element.closest('.sr-only') !== null) {
          return true;
        }
        const rect = element.getBoundingClientRect();
        return rect.width === 0 || rect.height === 0;
      };
      const overflowXOf = (element) => getComputedStyle(element).overflowX;
      const overflowYOf = (element) => getComputedStyle(element).overflowY;
      const isScroller = (element, axis) => {
        const value = axis === 'x' ? overflowXOf(element) : overflowYOf(element);
        return value === 'auto' || value === 'scroll';
      };
      const insideScroller = (element, axis) => {
        let parent = element.parentElement;
        while (parent !== null && parent !== document.body) {
          if (isScroller(parent, axis)) {
            return true;
          }
          parent = parent.parentElement;
        }
        return false;
      };
      const describe = (element) => ({
        tag: element.tagName.toLowerCase(),
        className:
          typeof element.className === 'string' ? element.className.slice(0, 90) : '',
        testId: element.getAttribute('data-testid'),
        text: (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40),
      });

      const overflowingElements = [];
      const clippedText = [];
      for (const element of all) {
        if (isHidden(element)) {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (
          (rect.right > viewport.width + 1 || rect.left < -1) &&
          !insideScroller(element, 'x') &&
          !isScroller(element, 'x')
        ) {
          overflowingElements.push({
            ...describe(element),
            left: Math.round(rect.left * 10) / 10,
            right: Math.round(rect.right * 10) / 10,
            width: Math.round(rect.width * 10) / 10,
          });
        }
        const hasDirectText = [...element.childNodes].some(
          (node) =>
            node.nodeType === Node.TEXT_NODE &&
            (node.textContent ?? '').trim().length > 0,
        );
        if (!hasDirectText) {
          continue;
        }
        const style = getComputedStyle(element);
        const clippedX =
          (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
          element.scrollWidth > element.clientWidth + 1 &&
          element.clientWidth > 0;
        const clippedY =
          (style.overflowY === 'hidden' || style.overflowY === 'clip') &&
          element.scrollHeight > element.clientHeight + 1 &&
          element.clientHeight > 0;
        if (clippedX || clippedY) {
          clippedText.push({
            ...describe(element),
            axis: clippedX ? (clippedY ? 'xy' : 'x') : 'y',
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            scrollHeight: element.scrollHeight,
            clientHeight: element.clientHeight,
          });
        }
      }

      const controlNodes = game
        ? [...game.querySelectorAll('button, a[href], [role="button"]')]
        : [];
      const controls = [];
      for (const element of controlNodes) {
        if (isHidden(element)) {
          continue;
        }
        const rect = element.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const hit =
          centerX >= 0 &&
          centerX <= viewport.width &&
          centerY >= 0 &&
          centerY <= viewport.height
            ? document.elementFromPoint(centerX, centerY)
            : null;
        const hitTestable =
          hit !== null &&
          (hit === element || element.contains(hit) || hit.contains(element));
        controls.push({
          ...describe(element),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          right: Math.round(rect.right),
          bottom: Math.round(rect.bottom),
          horizontalInViewport: rect.left >= -1 && rect.right <= viewport.width + 1,
          verticalInViewport: rect.top >= -1 && rect.bottom <= viewport.height + 1,
          hitTestable,
        });
      }
      const smallControls = controls.filter(
        (control) => control.width < 43.5 || control.height < 43.5,
      );
      const visibleControls = controls.filter(
        (control) => control.hitTestable,
      );
      const overlaps = [];
      for (let i = 0; i < visibleControls.length; i += 1) {
        for (let j = i + 1; j < visibleControls.length; j += 1) {
          const left = visibleControls[i];
          const right = visibleControls[j];
          const overlapX = Math.min(left.right, right.right) - Math.max(left.left, right.left);
          const overlapY = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
          if (overlapX > 1 && overlapY > 1) {
            overlaps.push({
              a: left.text || left.testId || left.className,
              b: right.text || right.testId || right.className,
              overlapX: Math.round(overlapX),
              overlapY: Math.round(overlapY),
            });
          }
        }
      }

      const overlay = game?.querySelector('[data-testid="overlay"]') ?? null;
      const overlayVisible = overlay !== null && !isHidden(overlay);
      const overlayState = overlayVisible
        ? {
            position: getComputedStyle(overlay).position,
            overflowX: overflowXOf(overlay),
            overflowY: overflowYOf(overlay),
            rect: {
              left: Math.round(overlay.getBoundingClientRect().left),
              top: Math.round(overlay.getBoundingClientRect().top),
              right: Math.round(overlay.getBoundingClientRect().right),
              bottom: Math.round(overlay.getBoundingClientRect().bottom),
            },
            scrollWidth: overlay.scrollWidth,
            clientWidth: overlay.clientWidth,
            scrollHeight: overlay.scrollHeight,
            clientHeight: overlay.clientHeight,
            scrollable: overlay.scrollHeight > overlay.clientHeight + 1,
            card: (() => {
              const card = overlay.querySelector('.tetris-overlay-card, .game-2048-overlay-card');
              if (card === null) {
                return null;
              }
              const rect = card.getBoundingClientRect();
              return {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                right: Math.round(rect.right),
                bottom: Math.round(rect.bottom),
                width: Math.round(rect.width * 10) / 10,
                height: Math.round(rect.height * 10) / 10,
              };
            })(),
            actions: (() => {
              const actions = overlay.querySelector('[data-testid="overlay-actions"]');
              if (actions === null) {
                return null;
              }
              const rect = actions.getBoundingClientRect();
              return {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                right: Math.round(rect.right),
                bottom: Math.round(rect.bottom),
                width: Math.round(rect.width * 10) / 10,
                height: Math.round(rect.height * 10) / 10,
                scrollWidth: actions.scrollWidth,
                clientWidth: actions.clientWidth,
              };
            })(),
          }
        : null;

      const canvas = game?.querySelector('canvas') ?? null;
      const canvasRect = canvas?.getBoundingClientRect() ?? null;
      const fontSize = (selector) => {
        const element = game?.querySelector(selector) ?? null;
        return element === null ? null : getComputedStyle(element).fontSize;
      };
      const isTetris = scene.startsWith('tetris');
      const prefix = isTetris ? '.tetris' : '.game-2048';
      const difficultyButtons = game
        ? [...game.querySelectorAll('button[data-difficulty]')].filter(
            (button) => !isHidden(button),
          )
        : [];
      const sceneState = {
        gameStatus: game?.getAttribute('data-status') ?? null,
        panelCardCount: game ? game.querySelectorAll('.panel-card').length : 0,
        h2FontSize: fontSize(`${prefix}-panel .panel-card h2`),
        statDdFontSize: fontSize(`${prefix}-stat dd`),
        rowStrongFontSize: fontSize(`${prefix}-row strong`),
        hintFontSize: fontSize(`${prefix}-hint`),
        controlListDdFontSize: fontSize('.control-list dd'),
        difficultyButtonCount: difficultyButtons.length,
        difficultyButtonFontSizes: difficultyButtons.map(
          (button) => getComputedStyle(button).fontSize,
        ),
        difficultyButtonHeights: difficultyButtons.map(
          (button) => Math.round(button.getBoundingClientRect().height * 10) / 10,
        ),
        difficultyButtonWidths: difficultyButtons.map(
          (button) => Math.round(button.getBoundingClientRect().width * 10) / 10,
        ),
        panelOverflowX: (() => {
          const panel = game?.querySelector(
            isTetris ? '.tetris-panel' : '.game-2048-panel',
          );
          return panel === null ? null : getComputedStyle(panel).overflowX;
        })(),
        overlay: overlayState,
        canvas:
          canvas === null
            ? null
            : {
                width: canvas.width,
                height: canvas.height,
                cssWidth: canvasRect === null ? null : Math.round(canvasRect.width * 10) / 10,
                cssHeight: canvasRect === null ? null : Math.round(canvasRect.height * 10) / 10,
              },
        keyControls: controls.filter((control) =>
          control.testId === 'overlay-primary' ||
          control.testId === 'restart-button' ||
          control.testId === 'pause-button' ||
          control.className.includes('difficulty-button') ||
          control.className.includes('report-save-action__button') ||
          control.className.includes('challenge-settlement__button') ||
          (control.testId === null && control.text === '开始游戏') ||
          control.text === '再来一局' ||
          control.text === '重新开始',
        ),
      };

      return {
        scene,
        rootFontSize: rootStyle.fontSize,
        bodyFontSize: bodyStyle.fontSize,
        rootTextScale: root.dataset.textScale ?? null,
        storageTextScale: localStorage.getItem('playground:v1:settings.textScale'),
        rootScrollWidth: root.scrollWidth,
        rootClientWidth: root.clientWidth,
        bodyScrollWidth: body.scrollWidth,
        rootScrollHeight: root.scrollHeight,
        scrollY: Math.round(window.scrollY),
        viewport: { width: viewport.width, height: viewport.height },
        overflowWithinViewport: root.scrollWidth <= root.clientWidth + 1,
        overflowingElements,
        clippedText,
        controls,
        smallControls,
        overlaps,
        sceneState,
      };
    },
    { scene: spec.scene, viewport },
  );
}

function buildAssertions(phase, spec, viewport, state, pageErrors, consoleErrors, networkRequests) {
  const assertions = [];
  const push = (name, pass, detail) => {
    assertions.push({ name, pass, detail });
  };
  const scene = SCENES[spec.scene];
  const prefix = spec.scene.startsWith('tetris') ? 'tetris' : '2048';
  push(
    'root font size is 24px (xlarge)',
    state.rootFontSize === '24px',
    `rootFontSize=${state.rootFontSize}`,
  );
  push(
    'body follows the 1rem root scale After (24px) while baseline body stays fixed 16px',
    phase === 'after'
      ? state.bodyFontSize === '24px'
      : state.bodyFontSize === '16px',
    `bodyFontSize=${state.bodyFontSize}`,
  );
  if (phase === 'after') {
    push(
      'settings.textScale=xlarge mirrors html[data-text-scale="xlarge"]',
      state.rootTextScale === 'xlarge',
      `data-text-scale=${String(state.rootTextScale)}`,
    );
  } else {
    push(
      'baseline d11de418 has no data-text-scale attribute (root size injected)',
      state.rootTextScale === null,
      `data-text-scale=${String(state.rootTextScale)}`,
    );
  }
  push(
    'localStorage text scale survives the capture',
    state.storageTextScale === TEXT_SCALE,
    `storage=${String(state.storageTextScale)}`,
  );
  push(
    `${prefix} scene reaches data-status=${scene.status}`,
    state.sceneState.gameStatus === scene.status,
    `status=${String(state.sceneState.gameStatus)}`,
  );
  push(
    'canvas logical size is unchanged from the product',
    state.sceneState.canvas !== null &&
      state.sceneState.canvas.width > 0 &&
      state.sceneState.canvas.height > 0,
    JSON.stringify(state.sceneState.canvas),
  );
  push(
    'no page errors',
    pageErrors.length === 0,
    pageErrors.join(' | '),
  );
  push(
    'no console errors',
    consoleErrors.length === 0,
    consoleErrors.join(' | '),
  );
  push(
    'zero fetch / XHR / WebSocket requests',
    networkRequests.length === 0,
    networkRequests.join(' | '),
  );

  if (phase === 'after') {
    push(
      'no horizontal scrolling at the viewport width',
      state.rootScrollWidth <= state.rootClientWidth + 1,
      `scrollWidth=${String(state.rootScrollWidth)} clientWidth=${String(state.rootClientWidth)}`,
    );
    push(
      'no element overflows the viewport horizontally',
      state.overflowingElements.length === 0,
      JSON.stringify(state.overflowingElements),
    );
    push(
      'no visible text is clipped',
      state.clippedText.length === 0,
      JSON.stringify(state.clippedText),
    );
    push(
      'all visible game controls keep a >=44px hit target',
      state.smallControls.length === 0,
      JSON.stringify(state.smallControls),
    );
    push(
      'hit-testable game controls do not overlap',
      state.overlaps.length === 0,
      JSON.stringify(state.overlaps),
    );

    if (scene.panel !== null) {
      const panelControls = state.controls.filter(
        (control) =>
          control.horizontalInViewport && control.verticalInViewport,
      );
      push(
        'panel scene keeps its key controls in the 320x640 viewport',
        state.controls.some(
          (control) =>
            control.className.includes('difficulty-button') &&
            control.horizontalInViewport &&
            control.verticalInViewport,
        ) &&
          state.controls.some(
            (control) =>
              control.testId === 'restart-button' &&
              control.horizontalInViewport &&
              control.verticalInViewport,
          ) &&
          panelControls.length > 0,
        JSON.stringify(
          state.controls
            .filter((control) =>
              control.className.includes('difficulty-button') ||
              control.testId === 'restart-button',
            )
            .map((control) => ({
              text: control.text,
              testId: control.testId,
              left: control.left,
              top: control.top,
              right: control.right,
              bottom: control.bottom,
              verticalInViewport: control.verticalInViewport,
              horizontalInViewport: control.horizontalInViewport,
            })),
        ),
      );
    } else {
      const primary = state.controls.find(
        (control) =>
          control.text === '开始游戏' ||
          control.text === '再来一局' ||
          control.testId === 'overlay-primary',
      );
      push(
        'overlay primary action is fully inside the viewport',
        primary !== undefined &&
          primary.horizontalInViewport &&
          primary.verticalInViewport &&
          primary.hitTestable,
        JSON.stringify(primary),
      );
      push(
        'overlay actions do not scroll horizontally',
        state.sceneState.overlay === null ||
          state.sceneState.overlay.actions === null ||
          state.sceneState.overlay.actions.scrollWidth <=
            state.sceneState.overlay.actions.clientWidth + 1,
        JSON.stringify(state.sceneState.overlay?.actions ?? null),
      );
      if (scene.status === 'gameover') {
        const settlementButtons = state.controls.filter(
          (control) =>
            control.className.includes('report-save-action__button') ||
            control.className.includes('challenge-settlement__button'),
        );
        push(
          'settlement actions stay inside the viewport vertically or in the overlay scroller',
          settlementButtons.length > 0 &&
            settlementButtons.every(
              (control) =>
                control.horizontalInViewport &&
                (control.verticalInViewport ||
                  (state.sceneState.overlay?.scrollable ?? false)),
            ),
          JSON.stringify(settlementButtons),
        );
      }
    }
  } else if (viewport.width <= 320) {
    const primary = state.controls.find(
      (control) =>
        control.text === '开始游戏' ||
        control.text === '再来一局' ||
        control.testId === 'overlay-primary',
    );
    const primaryOutOfViewport =
      primary !== undefined &&
      !(primary.horizontalInViewport && primary.verticalInViewport);
    push(
      'baseline reproduces horizontal page overflow or an off-screen primary action at 320x640',
      state.rootScrollWidth > state.rootClientWidth + 1 ||
        state.overflowingElements.length > 0 ||
        state.clippedText.length > 0 ||
        primaryOutOfViewport,
      `scrollWidth=${String(state.rootScrollWidth)} clientWidth=${String(state.rootClientWidth)} overflowing=${String(state.overflowingElements.length)} clipped=${String(state.clippedText.length)} primary=${JSON.stringify(primary ?? null)}`,
    );
  }
  return assertions;
}

async function prepareScene(page, spec, phase) {
  if (spec.prepare === '2048-gameover') {
    // The debug seam is installed after the runtime and input listeners are
    // attached. Start the round with the real primary button, then use one
    // ArrowLeft move on the stuck debug board to reach the settlement overlay.
    await page.waitForFunction(() => window.__playground?.gameId === '2048');
    await page.locator('[data-testid="overlay"] [data-action="primary"]').click();
    await page.waitForSelector(
      '[data-testid="2048-game"][data-status="playing"]',
      { state: 'visible' },
    );
    await page.keyboard.press('ArrowLeft');
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: '新纪录！' })
      .waitFor();
    await page
      .getByTestId('overlay-actions')
      .locator('.report-save-action')
      .waitFor();
    await page
      .getByTestId('overlay-actions')
      .locator('.challenge-settlement')
      .waitFor();
  }
  if (spec.prepare === 'start') {
    const gameId = spec.scene.startsWith('tetris') ? 'tetris' : '2048';
    await page.waitForFunction(
      (id) => window.__playground?.gameId === id,
      gameId,
    );
    await page.locator('[data-testid="overlay"] [data-action="primary"]').click();
  }
  if (spec.prepare === 'tetris-gameover') {
    await page.waitForFunction(() => window.__playground?.gameId === 'tetris');
    await page.waitForFunction(() => {
      const root = document.querySelector('[data-testid="tetris-game"]');
      return (
        root !== null &&
        ['ready', 'gameover'].includes(root.getAttribute('data-status') ?? '')
      );
    });
    const status = await page
      .locator('[data-testid="tetris-game"]')
      .getAttribute('data-status');
    if (status === 'ready') {
      await page.locator('[data-testid="overlay"] [data-action="primary"]').click();
      await page.waitForSelector(
        '[data-testid="tetris-game"][data-status="gameover"]',
        { state: 'visible', timeout: 30_000 },
      );
    }
    await page
      .getByTestId('overlay-actions')
      .locator('.report-save-action')
      .waitFor();
    await page
      .getByTestId('overlay-actions')
      .locator('.challenge-settlement')
      .waitFor();
  }
  if (phase === 'before') {
    // d11de418 predates settings.textScale: reproduce the xlarge root size
    // (24px) directly on the real baseline build.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '24px';
    });
  }
  await page.waitForSelector(sceneWaitFor(spec), { state: 'visible' });
  if (spec.panel !== null) {
    await page.evaluate((selector) => {
      const panel = document.querySelector(selector);
      panel?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }, spec.panel);
  }
}

/** Two animation frames then fonts; keeps a running panel before its first drop. */
async function settleFast(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
}

function sceneWaitFor(spec) {
  return SCENES[spec.scene].waitFor;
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
    }, seedStorage(spec.scene));
    await page.clock.setFixedTime(FIXED_NOW_MS);
    await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(scene.initialWaitFor ?? scene.waitFor, {
      state: 'visible',
    });
    await prepareScene(page, { ...scene, scene: spec.scene }, phase);
    const settle = scene.panel !== null ? settleFast : settleCapturePaint;
    await settle(page);

    const state = await readPageState(page, spec, viewport);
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
        rootScrollWidth: state.rootScrollWidth,
        rootClientWidth: state.rootClientWidth,
        overflowingElements: state.overflowingElements,
        clippedText: state.clippedText,
        smallControls: state.smallControls,
        overlaps: state.overlaps,
        sceneState: state.sceneState,
        failedAssertions: assertions
          .filter((assertion) => !assertion.pass)
          .map((assertion) => `${assertion.name}: ${assertion.detail}`),
      }),
    );
    const bytes = await captureStableBytes(page, {
      animations: 'disabled',
      settle,
    });
    const png = pngSize(bytes);
    const pngSizePass =
      png.width === viewport.width && png.height === viewport.height;
    assertions.push({
      name: 'PNG dimensions equal the named viewport',
      pass: pngSizePass,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${png.width}x${png.height}`,
    });
    return {
      file: `${phase}-${spec.scene}-${viewport.id}.png`,
      phase,
      scene: spec.scene,
      tier: TEXT_SCALE,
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

function comparison(scenario, viewport, left, right) {
  const bytesDiffer = left.sha256 !== right.sha256;
  return {
    scenario,
    tier: TEXT_SCALE,
    viewport: { width: viewport.width, height: viewport.height },
    viewportId: viewport.id,
    beforeFile: left.file,
    afterFile: right.file,
    beforeSha256: left.sha256,
    afterSha256: right.sha256,
    bytesDiffer,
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
    comparisons.push(
      comparison(spec.scene, viewport, before, after),
    );
  }

  const canvasPreserved = SHOTS.map((spec) => {
    const viewport = VIEWPORTS.find((item) => item.id === spec.viewport);
    const before = shotNamed(`before-${spec.scene}-${viewport.id}.png`);
    const after = shotNamed(`after-${spec.scene}-${viewport.id}.png`);
    return {
      scene: spec.scene,
      viewportId: viewport.id,
      before: before.state.sceneState.canvas,
      after: after.state.sceneState.canvas,
      widthEqual:
        before.state.sceneState.canvas?.width ===
        after.state.sceneState.canvas?.width,
      heightEqual:
        before.state.sceneState.canvas?.height ===
        after.state.sceneState.canvas?.height,
    };
  });

  function shotNamed(file) {
    const shot = byFile.get(file);
    check(shot !== undefined, `missing screenshot ${file}`);
    return shot;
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
            `${item.scenario}@${item.viewportId}: ${item.bytesDiffer ? 'bytes differ' : 'bytes identical'}`,
        )
        .join(', '),
    },
    {
      name: 'canvas logical width and height are identical Before / After for every scene',
      pass: canvasPreserved.every((item) => item.widthEqual && item.heightEqual),
      detail: canvasPreserved
        .map(
          (item) =>
            `${item.scene}@${item.viewportId}: ${JSON.stringify(item.before)} vs ${JSON.stringify(item.after)}`,
        )
        .join(', '),
    },
  ];
  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2399',
    subtask: 't2',
    title:
      'Tetris and 2048 large/xlarge text-scale layout Before / After evidence for #2399/t2',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
    textScale: TEXT_SCALE,
    rootFontPx: 24,
    beforeRootFontInjection: true,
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
      status: scene.status,
    })),
    viewports: VIEWPORTS.map(({ id, width, height }) => ({ id, width, height })),
    screenshots: screenshots.map(stripBytes),
    comparisons,
    canvasPreserved,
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
