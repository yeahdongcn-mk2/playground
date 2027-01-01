#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2399 task t1 (PR #2413): the shared game
 * shell and settlement / action layer large-text adaptation.
 *
 * Before: 944fe30e, the task baseline where the shared game shell has no
 *         large / xlarge reflow rules: the game heading stays a three-column
 *         grid, the 44px hit targets are not pinned, control-list copy cannot
 *         wrap with `overflow-wrap: anywhere`, the challenge notice stays
 *         baseline-aligned, and the settlement / action layers are not
 *         stretched or full-width.
 * After:  2358f369, the PR's product commit: the scoped
 *         `html[data-text-scale="large" | "xlarge"]` adaptation block in
 *         `src/styles/app.css` plus the five shared settlement / action CSS
 *         files (`achievement-settlement.css`, `challenge-settlement.css`,
 *         `report-save-action.css`, `report-link-action.css`,
 *         `ghost-link-action.css`). This evidence commit changes no product
 *         tree, so its product tree equals 2358f369 byte-for-byte.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures the same scenes in the same context (dark theme,
 * prefers-reduced-motion: reduce, zh-CN, UTC, DPR 1, fixed clock
 * 2026-12-28T12:00:00Z) at text scale large and xlarge:
 *
 *   - blank:        `#/games/blank?debug=1` (shared game heading, desktop
 *                   route-pill, panel card, control list, panel actions)
 *   - snake:        `#/games/snake?debug=1&food=11,10` (READY page shell)
 *   - snake-notice: `#/games/snake?challenge=!!!` (invalid challenge notice)
 *   - 2048-gameover: the deterministic stuck board from `?debug=1`, one
 *                   ArrowLeft move and the seeded achievement progress, which
 *                   settles with report-save-action, challenge-settlement and
 *                   achievement-settlement blocks in the overlay
 *   - zhen-sha:     `#/games/zhen-sha?debug=1` (long control list and panels)
 *
 * Every shot asserts its tier attribute, root font size (20 / 24px), scene
 * markers, clean page and console errors, zero fetch / XHR / WebSocket
 * requests, PNG dimensions equal to the named viewport and (After) the shared
 * large-text rules: >=44px back links / route pill, wrapped control-list copy,
 * flex-start challenge notice, flex / stretch settlement layers and a
 * non-scrolling panel card. Before shots pin the matching baseline values so
 * a later accidental partial revert would fail the capture.
 *
 * Prepare both trees on the host (the linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2399-before .plan/plan-2399-after
 *   git archive 944fe30e97a5d6d6ab53b0cc0382844b68326fa5 | tar -x -C .plan/plan-2399-before
 *   git archive 2358f369b19d1b58ad8c6065f1712e90d384b197 | tar -x -C .plan/plan-2399-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2399/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2399/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2399';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2399-before';
const AFTER_ROOT = '.plan/plan-2399-after';
const DEFAULT_PREVIEW_PORT = 4799;

const BEFORE_COMMIT = '944fe30e97a5d6d6ab53b0cc0382844b68326fa5';
const BEFORE_SHORT = '944fe30e';
const AFTER_PRODUCT_COMMIT = '2358f369b19d1b58ad8c6065f1712e90d384b197';
const AFTER_PRODUCT_SHORT = '2358f369';
const BEFORE_PRODUCT_TREE_SHA256 =
  '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810';
const AFTER_PRODUCT_TREE_SHA256 =
  '4bbcac802841bd9cf907ab54d03a1c654c78f0ca69cab4d6181fd56ed4d465cf';
const BEFORE_PRODUCT_FILE_COUNT = 205;
const AFTER_PRODUCT_FILE_COUNT = 205;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const STUCK_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';
const STORAGE_KEYS = Object.freeze({
  textScale: 'playground:v1:settings.textScale',
  achievementProgress: 'playground:v1:achievement.progress',
});
/** Empty-progress record; the stuck 2048 run raises `plays.2048` to 1 so the settlement unlocks the first badge. */
const ACHIEVEMENT_PROGRESS =
  '{"version":1,"plays":{"snake":0,"tetris":0,"2048":0,"breakout":0,"minesweeper":0,"zhen-sha":0},"dailyDays":0}';
const SCENES = Object.freeze({
  blank: {
    route: '#/games/blank?debug=1',
    waitFor: '[data-testid="blank-game"]',
    label:
      '空白游戏页（共享 game-heading / route-pill / panel-card / control-list / panel-actions / button）',
  },
  snake: {
    route: '#/games/snake?debug=1&food=11,10',
    waitFor: '[data-testid="snake-game"]',
    label:
      '贪食蛇 READY 页（共享 game-heading / panel-card / control-list / panel-actions）',
  },
  'snake-notice': {
    route: '#/games/snake?challenge=!!!',
    waitFor: '.challenge-notice',
    label: '无效挑战链接提示（共享 challenge-notice 的对齐方式）',
  },
  '2048-gameover': {
    route: `#/games/2048?debug=1&board=${STUCK_BOARD}&seed=135`,
    waitFor: '[data-testid="2048-game"]',
    label:
      '2048 结算覆盖层（共享 report-save-action / challenge-settlement / achievement-settlement / button）',
  },
  'zhen-sha': {
    route: '#/games/zhen-sha?debug=1',
    waitFor: '[data-testid="zhen-sha-game"]',
    label: '镇煞游戏页（共享 panel-card / control-list / panel-actions / button）',
  },
});
const SHOTS = Object.freeze([
  { scene: 'blank', tier: 'large', viewport: '1440x1000' },
  { scene: 'blank', tier: 'xlarge', viewport: '1440x1000' },
  { scene: 'blank', tier: 'large', viewport: '320x640' },
  { scene: 'blank', tier: 'xlarge', viewport: '320x640' },
  { scene: 'snake', tier: 'large', viewport: '320x640' },
  { scene: 'snake', tier: 'xlarge', viewport: '320x640' },
  { scene: 'snake-notice', tier: 'large', viewport: '320x640' },
  { scene: 'snake-notice', tier: 'xlarge', viewport: '320x640' },
  { scene: '2048-gameover', tier: 'large', viewport: '320x640' },
  { scene: '2048-gameover', tier: 'xlarge', viewport: '320x640' },
  { scene: 'zhen-sha', tier: 'large', viewport: '320x640' },
  { scene: 'zhen-sha', tier: 'xlarge', viewport: '320x640' },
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

function seedStorage(tier, scene) {
  const seed = { [STORAGE_KEYS.textScale]: tier };
  if (scene === '2048-gameover') {
    seed[STORAGE_KEYS.achievementProgress] = ACHIEVEMENT_PROGRESS;
  }
  return seed;
}

/**
 * Read the tier, computed font sizes, scene markers, shared-atom computed
 * styles, overflow and storage from the real page before the screenshot is
 * written.
 */
async function readPageState(page, spec) {
  return page.evaluate(
    ({ keys, scene }) => {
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
      const rectOf = (selector) => {
        const node = element(selector);
        if (node === null) {
          return null;
        }
        const box = node.getBoundingClientRect();
        return {
          width: Math.round(box.width * 10) / 10,
          height: Math.round(box.height * 10) / 10,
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
      const edgesOf = (selector) => {
        const node = element(selector);
        if (node === null) {
          return null;
        }
        const box = node.getBoundingClientRect();
        return {
          left: Math.round(box.left * 10) / 10,
          right: Math.round(box.right * 10) / 10,
          width: Math.round(box.width * 10) / 10,
          height: Math.round(box.height * 10) / 10,
        };
      };
      const maxRightOf = (selector) => {
        const nodes = [...document.querySelectorAll(selector)];
        if (nodes.length === 0) {
          return null;
        }
        return (
          Math.round(
            Math.max(
              ...nodes.map((node) => node.getBoundingClientRect().right),
            ) * 10,
          ) / 10
        );
      };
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
            left: Math.round(box.left * 10) / 10,
            right: Math.round(box.right * 10) / 10,
            width: Math.round(box.width * 10) / 10,
            withinGame: view !== null && view.contains(node),
          };
        })
        .filter((item) => item !== null)
        .slice(0, 20);
      const buttonRects = [...document.querySelectorAll('.view--game .button')]
        .map((node) => {
          const box = node.getBoundingClientRect();
          return {
            width: Math.round(box.width * 10) / 10,
            height: Math.round(box.height * 10) / 10,
          };
        });
      const minButtonHeight =
        buttonRects.length === 0
          ? null
          : Math.min(...buttonRects.map((rect) => rect.height));
      const common = {
        viewClass: view === null ? null : view.className,
        headingText: text('.view--game .game-heading-copy h1'),
        backLinkRect: rectOf('.view--game .back-link'),
        backLinkWhiteSpace: styleOf('.view--game .back-link', 'white-space'),
        headingColumns: styleOf('.view--game .game-heading', 'grid-template-columns'),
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
        buttonCount: buttonRects.length,
        minButtonHeight,
        gameShellEdges: edgesOf('#view > *'),
        gameHeadingEdges: edgesOf('.view--game .game-heading'),
        maxPanelCardRight: maxRightOf('.view--game .panel-card'),
        maxButtonRight: maxRightOf('.view--game .button'),
      };
      const sceneState = {
        blank: {
          game: exists('[data-testid="blank-game"]'),
          routePillRect: rectOf('.route-pill'),
          routePillDisplay: styleOf('.route-pill', 'display'),
          routePillWhiteSpace: styleOf('.route-pill', 'white-space'),
          routePillAlignItems: styleOf('.route-pill', 'align-items'),
          routePillJustifyContent: styleOf('.route-pill', 'justify-content'),
          panelCardCount: count('.view--game .panel-card'),
          controlListCount: count('.view--game .control-list'),
          panelActionCount: count('.view--game .panel-actions'),
        },
        snake: {
          game: exists('[data-testid="snake-game"]'),
          controlListRows: count('.view--game .control-list > div'),
          controlListDdOverflowWrap: styleOf(
            '.view--game .control-list dd',
            'overflow-wrap',
          ),
        },
        'snake-notice': {
          notice: exists('.challenge-notice'),
          noticeText: text('.challenge-notice'),
          noticeAlignItems: styleOf('.challenge-notice', 'align-items'),
          noticeEdges: edgesOf('.challenge-notice'),
          game: exists('[data-testid="snake-game"]'),
        },
        '2048-gameover': {
          game: exists('[data-testid="2048-game"]'),
          overlayTitle: text('[data-testid="overlay-title"]'),
          overlayActionChildren: count('[data-testid="overlay-actions"] > *'),
          reportSaveAction: count('.report-save-action'),
          reportSaveDisplay: styleOf('.report-save-action', 'display'),
          reportSaveFlexWrap: styleOf('.report-save-action', 'flex-wrap'),
          reportSaveAlignItems: styleOf('.report-save-action', 'align-items'),
          challengeSettlement: count('.challenge-settlement'),
          challengeActionsAlignItems: styleOf(
            '.challenge-settlement__actions',
            'align-items',
          ),
          achievementFeedback: count('.achievement-settlement'),
          achievementUnlockedItems: count(
            '.achievement-settlement__unlocked-item',
          ),
          saveButtonRect: rectOf('.report-save-action__button'),
          challengeButtonRect: rectOf('.challenge-settlement__button'),
          overlayCardBox: boxOf('.game-2048-overlay-card'),
          overlayActionsBox: boxOf('[data-testid="overlay-actions"]'),
          overlayCardEdges: edgesOf('.game-2048-overlay-card'),
          overlayActionsEdges: edgesOf('[data-testid="overlay-actions"]'),
        },
        'zhen-sha': {
          game: exists('[data-testid="zhen-sha-game"]'),
          controlListRows: count('.view--game .control-list > div'),
          controlListDdOverflowWrap: styleOf(
            '.view--game .control-list dd',
            'overflow-wrap',
          ),
          panelCardOverflowX: styleOf('.view--game .panel-card', 'overflow-x'),
        },
      }[scene];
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
        sceneState,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    },
    { keys: STORAGE_KEYS, scene: spec.scene },
  );
}

function scenePasses(scene, state) {
  if (scene === 'blank') {
    return (
      state.game === true &&
      typeof state.panelCardCount === 'number' &&
      state.panelCardCount >= 2 &&
      state.controlListCount >= 1 &&
      state.panelActionCount >= 1 &&
      typeof state.routePillRect === 'object' &&
      state.routePillRect !== null
    );
  }
  if (scene === 'snake') {
    return (
      state.game === true &&
      typeof state.controlListRows === 'number' &&
      state.controlListRows >= 1
    );
  }
  if (scene === 'snake-notice') {
    return (
      state.notice === true &&
      typeof state.noticeText === 'string' &&
      state.noticeText.includes('挑战链接不可用') &&
      state.game === true
    );
  }
  if (scene === '2048-gameover') {
    return (
      state.game === true &&
      state.overlayTitle === '新纪录！' &&
      state.overlayActionChildren >= 2 &&
      state.reportSaveAction === 1 &&
      state.challengeSettlement === 1 &&
      state.achievementFeedback === 1 &&
      state.achievementUnlockedItems >= 1
    );
  }
  if (scene === 'zhen-sha') {
    return (
      state.game === true &&
      typeof state.controlListRows === 'number' &&
      state.controlListRows >= 1
    );
  }
  return false;
}

function buildAssertions(phase, spec, viewport, state, pageErrors, consoleErrors, networkRequests) {
  const expectedRootPx = spec.tier === 'large' ? '20px' : '24px';
  const assertions = [
    {
      name: 'root data-text-scale matches the requested tier',
      pass: state.tier === spec.tier,
      detail: `expected ${spec.tier}, observed ${String(state.tier)}`,
    },
    {
      name: 'root font size keeps the 20 / 24px tier contract',
      pass: state.rootFontSize === expectedRootPx,
      detail: `expected ${expectedRootPx}, observed ${state.rootFontSize}`,
    },
    {
      name: 'seeded text scale is readable from localStorage',
      pass: state.storage.textScale === spec.tier,
      detail: `expected ${spec.tier}, observed ${String(state.storage.textScale)}`,
    },
    {
      name: 'page rendered the requested scene state',
      pass: scenePasses(spec.scene, state.sceneState),
      detail: JSON.stringify(state.sceneState),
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
  ];

  if (phase === 'after') {
    assertions.push({
      name: 'shared game back link reaches the 44px hit target',
      pass:
        state.common.backLinkRect !== null &&
        state.common.backLinkRect.height >= 44,
      detail: JSON.stringify(state.common.backLinkRect),
    });
    if (spec.scene !== 'zhen-sha') {
      assertions.push({
        name: 'shared control-list copy wraps with overflow-wrap:anywhere',
        pass: state.common.controlListDdOverflowWrap === 'anywhere',
        detail: `overflow-wrap=${String(state.common.controlListDdOverflowWrap)}`,
      });
    }
    assertions.push({
      name: 'shared panel card scrolls internally instead of widening the page',
      pass: state.common.panelCardOverflowX === 'auto',
      detail: `overflow-x=${String(state.common.panelCardOverflowX)}`,
    });
    if (viewport.width <= 720) {
      assertions.push({
        name: 'shared game heading reflows to one column',
        pass:
          state.common.headingColumns === `${String(viewport.width - 24)}px`,
        detail: `grid-template-columns=${String(state.common.headingColumns)}`,
      });
      assertions.push({
        name: 'back link fills the narrow single-column heading',
        pass:
          state.common.backLinkRect !== null &&
          state.common.backLinkRect.width >= viewport.width - 25,
        detail: JSON.stringify(state.common.backLinkRect),
      });
    }
    assertions.push({
      name: 'shared game shell and atoms stay inside the viewport',
      pass:
        state.common.gameShellEdges !== null &&
        state.common.gameShellEdges.left >= -1 &&
        state.common.gameShellEdges.right <= viewport.width + 1 &&
        state.common.gameHeadingEdges !== null &&
        state.common.gameHeadingEdges.right <= viewport.width + 1 &&
        state.common.maxPanelCardRight !== null &&
        state.common.maxPanelCardRight <= viewport.width + 1 &&
        state.common.maxButtonRight !== null &&
        state.common.maxButtonRight <= viewport.width + 1,
      detail: JSON.stringify({
        gameShell: state.common.gameShellEdges,
        heading: state.common.gameHeadingEdges,
        panelRight: state.common.maxPanelCardRight,
        buttonRight: state.common.maxButtonRight,
      }),
    });
    assertions.push({
      name: 'any remaining page overflow belongs to shell chrome outside the game view (tracked by #2398/t1)',
      pass: state.overflowingElements.every((item) => !item.withinGame),
      detail: JSON.stringify(state.overflowingElements.slice(0, 8)),
    });
    if (spec.scene === 'blank' && viewport.width >= 861) {
      assertions.push({
        name: 'desktop route pill centers its copy with a 44px hit target',
        pass:
          state.sceneState.routePillDisplay === 'flex' &&
          state.sceneState.routePillWhiteSpace === 'normal' &&
          state.sceneState.routePillAlignItems === 'center' &&
          state.sceneState.routePillJustifyContent === 'center' &&
          state.sceneState.routePillRect !== null &&
          state.sceneState.routePillRect.height >= 44,
        detail: JSON.stringify(state.sceneState),
      });
    }
    if (spec.scene === 'blank' && viewport.width <= 860) {
      assertions.push({
        name: 'narrow route pill stays hidden',
        pass: state.sceneState.routePillDisplay === 'none',
        detail: `display=${String(state.sceneState.routePillDisplay)}`,
      });
    }
    if (spec.scene === 'snake-notice') {
      assertions.push({
        name: 'challenge notice aligns its wrapped lines to the top',
        pass: state.sceneState.noticeAlignItems === 'flex-start',
        detail: `align-items=${String(state.sceneState.noticeAlignItems)}`,
      });
      assertions.push({
        name: 'challenge notice stays inside the viewport',
        pass:
          state.sceneState.noticeEdges !== null &&
          state.sceneState.noticeEdges.left >= -1 &&
          state.sceneState.noticeEdges.right <= viewport.width + 1,
        detail: JSON.stringify(state.sceneState.noticeEdges),
      });
    }
    if (spec.scene === '2048-gameover') {
      assertions.push({
        name: 'settlement layers wrap and stretch across the overlay action column',
        pass:
          state.sceneState.reportSaveFlexWrap === 'wrap' &&
          state.sceneState.reportSaveAlignItems === 'stretch' &&
          state.sceneState.challengeActionsAlignItems === 'stretch',
        detail: `report-save flex-wrap=${String(state.sceneState.reportSaveFlexWrap)}, align-items=${String(state.sceneState.reportSaveAlignItems)}, challenge-actions=${String(state.sceneState.challengeActionsAlignItems)}`,
      });
      assertions.push({
        name: 'settlement buttons keep a 44px hit target',
        pass:
          state.sceneState.saveButtonRect !== null &&
          state.sceneState.saveButtonRect.height >= 44 &&
          state.sceneState.challengeButtonRect !== null &&
          state.sceneState.challengeButtonRect.height >= 44,
        detail: `save=${JSON.stringify(state.sceneState.saveButtonRect)}, challenge=${JSON.stringify(state.sceneState.challengeButtonRect)}`,
      });
      assertions.push({
        name: 'settlement overlay stays inside the viewport without internal horizontal scroll',
        pass:
          state.sceneState.overlayCardEdges !== null &&
          state.sceneState.overlayCardEdges.right <= viewport.width + 1 &&
          state.sceneState.overlayActionsEdges !== null &&
          state.sceneState.overlayActionsEdges.right <= viewport.width + 1 &&
          state.sceneState.overlayCardBox.scrollWidth <=
            state.sceneState.overlayCardBox.clientWidth + 1 &&
          state.sceneState.overlayActionsBox.scrollWidth <=
            state.sceneState.overlayActionsBox.clientWidth + 1,
        detail: JSON.stringify({
          card: state.sceneState.overlayCardEdges,
          actions: state.sceneState.overlayActionsEdges,
          box: state.sceneState.overlayCardBox,
        }),
      });
    }
  } else {
    assertions.push({
      name: 'baseline shared game back link keeps the nowrap contract',
      pass: state.common.backLinkWhiteSpace === 'nowrap',
      detail: `white-space=${String(state.common.backLinkWhiteSpace)}`,
    });
    if (spec.tier === 'large' && viewport.width === 320) {
      assertions.push({
        name: 'baseline 320px large back link stays below the 44px hit target',
        pass:
          state.common.backLinkRect !== null &&
          state.common.backLinkRect.height < 44,
        detail: JSON.stringify(state.common.backLinkRect),
      });
    }
    if (viewport.width === 320) {
      assertions.push({
        name: 'baseline narrow game heading keeps two columns and a compact back link',
        pass:
          state.common.headingColumns.split(' ').length === 2 &&
          state.common.backLinkRect !== null &&
          state.common.backLinkRect.width <= viewport.width / 2,
        detail: `columns=${String(state.common.headingColumns)}, back=${JSON.stringify(state.common.backLinkRect)}`,
      });
    }
    if (spec.scene !== 'zhen-sha') {
      assertions.push({
        name: 'baseline control-list copy keeps the default wrapping',
        pass: state.common.controlListDdOverflowWrap === 'normal',
        detail: `overflow-wrap=${String(state.common.controlListDdOverflowWrap)}`,
      });
    }
    if (spec.scene === 'blank' && viewport.width >= 861) {
      assertions.push({
        name: 'baseline desktop route pill is below the 44px hit target',
        pass:
          state.sceneState.routePillDisplay === 'block' &&
          state.sceneState.routePillWhiteSpace === 'nowrap' &&
          state.sceneState.routePillRect !== null &&
          state.sceneState.routePillRect.height < 44,
        detail: JSON.stringify(state.sceneState),
      });
    }
    if (spec.scene === 'snake-notice') {
      assertions.push({
        name: 'baseline challenge notice is baseline-aligned',
        pass: state.sceneState.noticeAlignItems === 'baseline',
        detail: `align-items=${String(state.sceneState.noticeAlignItems)}`,
      });
    }
    if (spec.scene === '2048-gameover') {
      assertions.push({
        name: 'baseline settlement layers use their pre-adaptation alignment',
        pass:
          state.sceneState.reportSaveFlexWrap === 'nowrap' &&
          state.sceneState.reportSaveAlignItems === 'center' &&
          state.sceneState.challengeActionsAlignItems === 'center',
        detail: `report-save flex-wrap=${String(state.sceneState.reportSaveFlexWrap)}, align-items=${String(state.sceneState.reportSaveAlignItems)}, challenge-actions=${String(state.sceneState.challengeActionsAlignItems)}`,
      });
    }
    if (spec.scene === 'zhen-sha') {
      assertions.push({
        name: 'baseline panel card is not an internal scroll container',
        pass: state.sceneState.panelCardOverflowX === 'visible',
        detail: `overflow-x=${String(state.sceneState.panelCardOverflowX)}`,
      });
    }
  }
  return assertions;
}

async function prepareScene(page, spec) {
  if (spec.scene === 'snake-notice') {
    await page.waitForSelector('[data-testid="snake-game"]', {
      state: 'visible',
    });
  }
  if (spec.scene === '2048-gameover') {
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
    }, seedStorage(spec.tier, spec.scene));
    await page.clock.setFixedTime(FIXED_NOW_MS);
    await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(scene.waitFor, { state: 'visible' });
    await prepareScene(page, spec);
    await settleCapturePaint(page);

    const state = await readPageState(page, spec);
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
        tier: spec.tier,
        viewport: viewport.id,
        rootScrollWidth: state.rootScrollWidth,
        rootClientWidth: state.rootClientWidth,
        overflowWithinViewport: state.overflowWithinViewport,
        common: state.common,
        sceneState: state.sceneState,
        failedAssertions: assertions
          .filter((assertion) => !assertion.pass)
          .map((assertion) => `${assertion.name}: ${assertion.detail}`),
      }),
    );
    const bytes = await captureStableBytes(page, { animations: 'disabled' });
    const png = pngSize(bytes);
    const pngSizePass =
      png.width === viewport.width && png.height === viewport.height;
    assertions.push({
      name: 'PNG dimensions equal the named viewport',
      pass: pngSizePass,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${png.width}x${png.height}`,
    });
    return {
      file: `${phase}-${spec.scene}-${spec.tier}-${viewport.id}.png`,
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

function stripBytes(shot) {
  const rest = { ...shot };
  delete rest.data;
  return rest;
}

function comparison(scenario, tier, viewport, left, right) {
  const bytesDiffer = left.sha256 !== right.sha256;
  return {
    scenario,
    tier,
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
          `capturing ${phase} ${spec.scene} ${spec.tier} ${viewport.width}x${viewport.height}`,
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
    const before = byFile.get(`before-${spec.scene}-${spec.tier}-${viewport.id}.png`);
    const after = byFile.get(`after-${spec.scene}-${spec.tier}-${viewport.id}.png`);
    check(
      before !== undefined && after !== undefined,
      `missing screenshots for comparison ${spec.scene} ${spec.tier} ${viewport.id}.`,
    );
    comparisons.push(
      comparison(spec.scene, spec.tier, viewport, before, after),
    );
  }

  const assertions = [
    {
      name: `all ${String(screenshots.length)} screenshots pass their per-shot DOM, layout and state assertions`,
      pass: screenshots.every((shot) =>
        shot.assertions.every((item) => item.pass),
      ),
      detail: `${String(screenshots.length)} shots across 2 phases x ${String(SHOTS.length)} scene/tier/viewport combinations`,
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
  ];
  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2399',
    subtask: 't1',
    title:
      'Shared game shell and settlement / action layer large text adaptation Before / After evidence for #2399/t1',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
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
