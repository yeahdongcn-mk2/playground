#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2399 task t1: Zhen-Sha large / xlarge
 * text-scale adaptation.
 *
 * Before: 5dba1f37, the latest main baseline where Zhen-Sha has no
 *         `html[data-text-scale]` rules (the shared setting contract already
 *         exists for other games). The page is opened normally and the root
 *         font size is set to 24px in the page (the xlarge root size) so the
 *         pre-adaptation clipping / overflow is reproduced without changing
 *         the stored text-scale setting.
 * After:  this task's product commit (see AFTER_PRODUCT_COMMIT below), built
 *         from the same frozen archive with `settings.textScale = "xlarge"`,
 *         which the shell mirrors to `html[data-text-scale="xlarge"]` and a
 *         24px root font size.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * built and served inside the fixed Playwright container. Real Chromium
 * captures the same scenes in the same context (dark theme,
 * prefers-reduced-motion: reduce, zh-CN, UTC, DPR 1, fixed clock
 * 2026-12-28T12:00:00Z) for both viewports 320x640 and 1440x1000:
 *
 *   - playing:  `#/games/zhen-sha?debug=1` (HUD, status card, gesture / key
 *               hints, control list, sidebar note and announcer)
 *   - tutorial: `#/games/zhen-sha` first visit (tutorial ring + hint on stage)
 *   - ghost:    `#/games/zhen-sha?debug=1&ghost=...` stepped to tick 181
 *               (visible ghost row in the status card)
 *   - settlement: deterministic debug win (result overlay, seal, stats and the
 *               fixed / challenge / ghost / achievement action group)
 *   - resume:   saved run after a reload (resume prompt and its two choices)
 *
 * Every shot asserts its root font size (24px both phases), the phase's
 * text-scale attribute / storage state, the scene markers, clean page and
 * console errors, zero fetch / XHR / WebSocket requests, PNG dimensions equal
 * to the viewport, canvas backing size 360x560 unchanged by the text scale,
 * and the Before / After layout contract (Before pins the pre-adaptation
 * overlay / seal / wrap values and the clipped settlement actions; After pins
 * a fixed phone overlay, wrapping copy, a compact settled card, >=44px targets
 * and a viewport-contained game view).
 *
 * Prepare both trees on the host (the linked worktree's git dir is not mounted
 * in the fixed container):
 *
 *   mkdir -p .plan/plan-2399-zhen-sha-before .plan/plan-2399-zhen-sha-after
 *   git archive 5dba1f3748054ff08e2c2bebb0c65608e2bd55c5 | tar -x -C .plan/plan-2399-zhen-sha-before
 *   git archive <AFTER_PRODUCT_COMMIT> | tar -x -C .plan/plan-2399-zhen-sha-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2399-zhen-sha/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-2399-zhen-sha/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2399-zhen-sha';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-2399-zhen-sha-before';
const AFTER_ROOT = '.plan/plan-2399-zhen-sha-after';
const DEFAULT_PREVIEW_PORT = 4809;

const BEFORE_COMMIT = '5dba1f3748054ff08e2c2bebb0c65608e2bd55c5';
const BEFORE_SHORT = '5dba1f37';
const AFTER_PRODUCT_COMMIT = '9b95cc3251436b8381a1244dd7572769d9fecd3f';
const AFTER_PRODUCT_SHORT = '9b95cc32';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1ff50d5cfea59cf6716c140aa1342cd4dba7df89e277727b1111588e5a19e6cb';
const AFTER_PRODUCT_TREE_SHA256 =
  '9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780';
const BEFORE_PRODUCT_FILE_COUNT = 206;
const AFTER_PRODUCT_FILE_COUNT = 207;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const TARGET_ROOT_PX = '24px';
const BEFORE_TIER = 'normal';
const AFTER_TIER = 'xlarge';
const VIEWPORTS = Object.freeze([
  { id: '320x640', width: 320, height: 640 },
  { id: '1440x1000', width: 1440, height: 1000 },
]);
const STORAGE_KEYS = Object.freeze({
  textScale: 'playground:v1:settings.textScale',
  tutorial: 'playground:v1:zhen-sha.tutorial',
  run: 'playground:v1:zhen-sha.run',
});
const GHOST_WIRE = Object.freeze({
  version: 1,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    [0, 180],
    [0, 360],
    [0, 540],
    [1, 560],
    [2, 570],
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 3 },
});
const GHOST_CODE = Buffer.from(
  JSON.stringify(GHOST_WIRE),
  'utf8',
).toString('base64url');
const SCENES = Object.freeze({
  playing: {
    route: '#/games/zhen-sha?debug=1',
    waitFor: '[data-testid="zhen-sha-game"]',
    label:
      '镇煞进行中（HUD、状态卡、手势与键位列表、操作表、侧栏说明与 announcer）',
  },
  tutorial: {
    route: '#/games/zhen-sha',
    waitFor: '[data-testid="zhen-sha-game"]',
    label: '镇煞首次进入（阶段内 tutorial-hint 提示环与文案）',
  },
  ghost: {
    route: `#/games/zhen-sha?debug=1&ghost=${GHOST_CODE}`,
    waitFor: '[data-testid="zhen-sha-game"]',
    label: '镇煞幽灵回放（状态卡内幽灵行与领先文案）',
  },
  settlement: {
    route: '#/games/zhen-sha?debug=1',
    waitFor: '[data-testid="zhen-sha-game"]',
    label:
      '镇煞结算覆盖层与动作组（再来一局、保存战绩符、返回大厅、挑战、幽灵、成就反馈）',
  },
  resume: {
    route: '#/games/zhen-sha?debug=1',
    waitFor: '[data-testid="zhen-sha-game"]',
    label: '镇煞继续上一局提示（覆盖层卡片与继续 / 重新开始按钮）',
  },
});
const SHOTS = Object.freeze(
  Object.keys(SCENES).flatMap((scene) =>
    VIEWPORTS.map((viewport) => ({ scene, viewport: viewport.id })),
  ),
);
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

function seedStorage(phase, spec) {
  if (phase === 'before') {
    return { set: {}, clear: [STORAGE_KEYS.tutorial] };
  }
  return {
    set: {
      [STORAGE_KEYS.textScale]: AFTER_TIER,
      ...(spec.scene === 'tutorial'
        ? {}
        : { [STORAGE_KEYS.tutorial]: 'done' }),
    },
    clear: spec.scene === 'tutorial' ? [STORAGE_KEYS.tutorial] : [],
  };
}

async function waitDebug(page) {
  await page.waitForSelector('[data-testid="zhen-sha-game"]', {
    state: 'visible',
  });
  await page.waitForFunction(
    () => window.__playground?.gameId === 'zhen-sha',
  );
}

async function playWin(page) {
  await page.evaluate(() => {
    const api = window.__playground;
    api.step(180);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.input('charge');
    api.step(1);
    api.input('strike');
    api.step(1);
  });
}

async function prepareScene(page, phase, spec) {
  const scene = SCENES[spec.scene];
  await page.waitForSelector(scene.waitFor, { state: 'visible' });
  if (spec.scene === 'playing') {
    await waitDebug(page);
    await page.waitForSelector('[data-testid="overlay"]', {
      state: 'hidden',
    });
  } else if (spec.scene === 'tutorial') {
    await page.waitForSelector('[data-testid="tutorial-hint"]', {
      state: 'visible',
    });
  } else if (spec.scene === 'ghost') {
    await waitDebug(page);
    await page.evaluate(() => {
      window.__playground.step(181);
    });
    await page.waitForSelector('[data-testid="ghost-row"]', {
      state: 'visible',
    });
  } else if (spec.scene === 'settlement') {
    await waitDebug(page);
    await playWin(page);
    await page.waitForSelector('[data-testid="settlement"]', {
      state: 'visible',
    });
    await page.waitForSelector(
      '.zhen-sha-overlay-actions .challenge-settlement',
      { state: 'visible' },
    );
    await page.waitForSelector(
      '.zhen-sha-overlay-actions .ghost-link-action',
      { state: 'visible' },
    );
    await page.waitForSelector(
      '.zhen-sha-overlay-actions .achievement-settlement',
      { state: 'visible' },
    );
  } else if (spec.scene === 'resume') {
    await waitDebug(page);
    await page.evaluate(() => {
      const api = window.__playground;
      api.step(180);
      api.input('block');
      api.step(1);
      api.step(10);
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="run-resume-prompt"]', {
      state: 'visible',
    });
    await page.waitForSelector('[data-testid="run-resume"]', {
      state: 'visible',
    });
    await page.waitForSelector('[data-testid="run-discard"]', {
      state: 'visible',
    });
  }
  if (phase === 'before') {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '24px';
    });
  }
  await page.evaluate(
    () =>
      new Promise((resolvePromise) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolvePromise();
          });
        });
      }),
  );
}

/**
 * Read the root scale, canvas backing size, scene markers, layout geometry,
 * computed styles, overflow and storage from the real page before the
 * screenshot is written.
 */
async function readPageState(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    const view = document.querySelector('#view');
    const round = (value) => Math.round(value * 10) / 10;
    const q = (selector, scope = document) => scope.querySelector(selector);
    const qa = (selector, scope = document) => [
      ...scope.querySelectorAll(selector),
    ];
    const text = (node) =>
      node === null || node === undefined
        ? null
        : (node.textContent ?? '').trim();
    const styleOf = (node, property) =>
      node === null || node === undefined
        ? null
        : getComputedStyle(node).getPropertyValue(property);
    const rectOf = (node) => {
      if (node === null || node === undefined) {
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
    const boxOf = (node) => {
      if (node === null || node === undefined) {
        return null;
      }
      return {
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
      };
    };
    const visible = (node) => {
      if (node === null || node === undefined || node.hidden) {
        return false;
      }
      const computed = getComputedStyle(node);
      if (computed.display === 'none' || computed.visibility === 'hidden') {
        return false;
      }
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    };
    const describe = (node) => {
      const className =
        typeof node.className === 'string' ? node.className.trim() : '';
      const testId = node.getAttribute?.('data-testid');
      return `${node.tagName.toLowerCase()}${
        className === '' ? '' : `.${className.split(/\s+/).join('.')}`
      }${testId === null ? '' : `[data-testid="${testId}"]`}`;
    };
    const buttonInfo = (node) => {
      const box = node.getBoundingClientRect();
      const computed = getComputedStyle(node);
      return {
        tag: node.tagName.toLowerCase(),
        text: (text(node) ?? '').slice(0, 24),
        testId: node.getAttribute('data-testid'),
        rect: rectOf(node),
        insideViewport:
          box.left >= -1 &&
          box.right <= window.innerWidth + 1 &&
          box.top >= -1 &&
          box.bottom <= window.innerHeight + 1,
        insideHorizontally:
          box.left >= -1 && box.right <= window.innerWidth + 1,
        horizontalOverflow: node.scrollWidth > node.clientWidth + 1,
        minHeight: computed.minHeight,
        minWidth: computed.minWidth,
        height: computed.height,
        whiteSpace: computed.whiteSpace,
        overflowWrap: computed.overflowWrap,
        fontSize: computed.fontSize,
      };
    };

    const overlayEl = q('[data-testid="overlay"]');
    const resumeEl = q('[data-testid="run-resume-prompt"]');
    const activeOverlay =
      [overlayEl, resumeEl].find((node) => visible(node)) ?? null;
    const overlayKind =
      activeOverlay === null
        ? null
        : activeOverlay === resumeEl
          ? 'resume'
          : 'settlement';
    const cardEl =
      activeOverlay === null
        ? null
        : q('.zhen-sha-overlay-card', activeOverlay);
    const actionNodes =
      activeOverlay === null
        ? []
        : qa(
            '.zhen-sha-overlay-actions button, .zhen-sha-overlay-actions a.button',
            activeOverlay,
          ).filter(visible);
    const actionItems = actionNodes.map(buttonInfo);
    const wrapperInfo = (selector) => {
      const node =
        activeOverlay === null ? null : q(selector, activeOverlay);
      return {
        exists: node !== null,
        visible: visible(node),
        rect: rectOf(node),
        box: boxOf(node),
        overflowWrap: styleOf(node, 'overflow-wrap'),
        minWidth: styleOf(node, 'min-width'),
        maxWidth: styleOf(node, 'max-width'),
      };
    };

    const gameRoot =
      q('[data-testid="zhen-sha-game"]') ?? view?.firstElementChild ?? null;
    const overflowingElements = [];
    const horizontalOverflowers = [];
    for (const node of qa('#view *')) {
      if (!visible(node)) {
        continue;
      }
      const box = node.getBoundingClientRect();
      if (box.left < -1 || box.right > window.innerWidth + 1) {
        overflowingElements.push({
          selector: describe(node),
          left: round(box.left),
          right: round(box.right),
          withinGame:
            gameRoot !== null && gameRoot.contains(node),
        });
      }
      if (
        gameRoot !== null &&
        gameRoot.contains(node) &&
        box.width > 1 &&
        !node.classList.contains('sr-only') &&
        node.closest('.sr-only') === null &&
        node.scrollWidth > node.clientWidth + 1
      ) {
        horizontalOverflowers.push({
          selector: describe(node),
          clientWidth: node.clientWidth,
          scrollWidth: node.scrollWidth,
          text: (text(node) ?? '').slice(0, 30),
        });
      }
    }

    const controlNodes = qa(
      '.view--game button, .view--game a.button, .view--game .back-link, .view--game .route-pill',
    ).filter(visible);
    const controls = controlNodes.map(buttonInfo);
    const controlHeights = controls.map((item) => item.rect.height);
    const panelCards = qa('.panel-card').map((node) => ({
      rect: rectOf(node),
      box: boxOf(node),
      overflowX: styleOf(node, 'overflow-x'),
      overflowWrap: styleOf(node, 'overflow-wrap'),
      minWidth: styleOf(node, 'min-width'),
      maxWidth: styleOf(node, 'max-width'),
    }));
    const controlList = q('.view--game .control-list');
    const controlDd = q('.view--game .control-list dd');
    const controlKbd = q('.view--game .control-list kbd');
    const panelActions = q('.panel-actions');

    const hud = q('.zhen-sha-hud');
    const hints = q('.zhen-sha-hints');
    const gestureNote = q('.zhen-sha-gesture-note');
    const layoutEl = q('.zhen-sha-layout');
    const mainEl = q('.zhen-sha-main');
    const panelEl = q('.zhen-sha-panel');
    const stageEl = q('[data-testid="zhen-sha-stage"]');
    const canvasEl = q('[data-testid="zhen-sha-canvas"]');
    const headingEl = q('.view--game .game-heading');
    const backLink = q('.view--game .back-link');
    const tutorialEl = q('[data-testid="tutorial-hint"]');
    const tutorialCopy = q('[data-testid="tutorial-copy"]');
    const ghostRow = q('[data-testid="ghost-row"]');
    const ghostStatus = q('[data-testid="ghost-status"]');
    const announcer = q('[data-testid="announcer"]');
    const settlementEl = q('[data-testid="settlement"]');
    const settlementCanvas = q('[data-testid="settlement-canvas"]');
    const statsEl = q('.zhen-sha-settlement-stats');
    const actionsEl = q('.zhen-sha-overlay-actions');
    const rows = qa('.zhen-sha-row')
      .filter(visible)
      .map((node) => {
        const strong = q('strong', node);
        return {
          rect: rectOf(node),
          flexWrap: styleOf(node, 'flex-wrap'),
          text: (text(node) ?? '').slice(0, 30),
          strong:
            strong === null
              ? null
              : {
                  text: (text(strong) ?? '').slice(0, 30),
                  whiteSpace: styleOf(strong, 'white-space'),
                  overflowWrap: styleOf(strong, 'overflow-wrap'),
                },
        };
      });
    const statCells = qa('.zhen-sha-settlement-stats div').map((node) => ({
      rect: rectOf(node),
      flexDirection: styleOf(node, 'flex-direction'),
      flexWrap: styleOf(node, 'flex-wrap'),
      padding: styleOf(node, 'padding'),
      dtWhiteSpace: styleOf(q('dt', node), 'white-space'),
      dtOverflowWrap: styleOf(q('dt', node), 'overflow-wrap'),
      ddWhiteSpace: styleOf(q('dd', node), 'white-space'),
      ddOverflowWrap: styleOf(q('dd', node), 'overflow-wrap'),
    }));
    const hintItems = qa('.zhen-sha-hints li').map((node) => ({
      rect: rectOf(node),
      padding: styleOf(node, 'padding'),
      fontSize: styleOf(node, 'font-size'),
      whiteSpace: styleOf(node, 'white-space'),
      overflowWrap: styleOf(node, 'overflow-wrap'),
    }));
    const hudStats = qa('.zhen-sha-stat').map((node) => ({
      rect: rectOf(node),
      minWidth: styleOf(node, 'min-width'),
      dtWhiteSpace: styleOf(q('dt', node), 'white-space'),
      dtOverflowWrap: styleOf(q('dt', node), 'overflow-wrap'),
      ddWhiteSpace: styleOf(q('dd', node), 'white-space'),
      ddOverflowWrap: styleOf(q('dd', node), 'overflow-wrap'),
    }));
    const stageRect = rectOf(stageEl);
    const canvasBox = rectOf(canvasEl);

    return {
      rootFontSize: getComputedStyle(root).fontSize,
      bodyFontSize: getComputedStyle(body).fontSize,
      tier: root.getAttribute('data-text-scale'),
      storage: {
        textScale: window.localStorage.getItem(
          'playground:v1:settings.textScale',
        ),
        tutorial: window.localStorage.getItem(
          'playground:v1:zhen-sha.tutorial',
        ),
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rootScrollWidth: root.scrollWidth,
      rootClientWidth: root.clientWidth,
      documentScrollHeight: root.scrollHeight,
      overflow: {
        overflowingElements: overflowingElements.slice(0, 20),
        horizontalOverflowers: horizontalOverflowers.slice(0, 20),
      },
      common: {
        viewClass: view === null ? null : view.className,
        gameShellRect: rectOf(gameRoot),
        heading: {
          rect: rectOf(headingEl),
          gridTemplateColumns: styleOf(headingEl, 'grid-template-columns'),
          minWidth: styleOf(headingEl, 'min-width'),
          maxWidth: styleOf(headingEl, 'max-width'),
        },
        backLink: {
          rect: rectOf(backLink),
          minHeight: styleOf(backLink, 'min-height'),
          minWidth: styleOf(backLink, 'min-width'),
          whiteSpace: styleOf(backLink, 'white-space'),
        },
        panelCards,
        controlList: {
          count: qa('.view--game .control-list').length,
          rect: rectOf(controlList),
          minWidth: styleOf(controlList, 'min-width'),
          maxWidth: styleOf(controlList, 'max-width'),
          ddOverflowWrap: styleOf(controlDd, 'overflow-wrap'),
          ddWhiteSpace: styleOf(controlDd, 'white-space'),
          ddLineHeight: styleOf(controlDd, 'line-height'),
          kbdWhiteSpace: styleOf(controlKbd, 'white-space'),
          kbdMaxWidth: styleOf(controlKbd, 'max-width'),
          kbdHeight: styleOf(controlKbd, 'height'),
        },
        panelActions: {
          rect: rectOf(panelActions),
          gridTemplateColumns: styleOf(panelActions, 'grid-template-columns'),
          minWidth: styleOf(panelActions, 'min-width'),
          maxWidth: styleOf(panelActions, 'max-width'),
        },
        controls: {
          count: controls.length,
          items: controls,
          minHeight:
            controlHeights.length === 0
              ? null
              : Math.min(...controlHeights),
          outsideHorizontally: controls.filter(
            (item) => !item.insideHorizontally,
          ).length,
          clippedHorizontally: controls.filter(
            (item) => item.horizontalOverflow,
          ).length,
        },
        announcer: {
          exists: announcer !== null,
          text: text(announcer),
          rect: rectOf(announcer),
          position: styleOf(announcer, 'position'),
          width: styleOf(announcer, 'width'),
          height: styleOf(announcer, 'height'),
          overflow: styleOf(announcer, 'overflow'),
          whiteSpace: styleOf(announcer, 'white-space'),
          clip: styleOf(announcer, 'clip'),
          clientWidth: announcer?.clientWidth ?? null,
          scrollWidth: announcer?.scrollWidth ?? null,
        },
      },
      game: {
        canvas: {
          backingWidth: canvasEl?.width ?? null,
          backingHeight: canvasEl?.height ?? null,
          rect: canvasBox,
          cssWidth: styleOf(canvasEl, 'width'),
          cssHeight: styleOf(canvasEl, 'height'),
        },
        stage: {
          rect: stageRect,
          box: boxOf(stageEl),
          width: styleOf(stageEl, 'width'),
          aspectRatio: styleOf(stageEl, 'aspect-ratio'),
          overflow: styleOf(stageEl, 'overflow'),
          position: styleOf(stageEl, 'position'),
          zIndex: styleOf(stageEl, 'z-index'),
          isolation: styleOf(stageEl, 'isolation'),
        },
        layout: {
          rect: rectOf(layoutEl),
          display: styleOf(layoutEl, 'display'),
          gridTemplateColumns: styleOf(layoutEl, 'grid-template-columns'),
          gap: styleOf(layoutEl, 'gap'),
          minWidth: styleOf(layoutEl, 'min-width'),
          maxWidth: styleOf(layoutEl, 'max-width'),
        },
        main: {
          rect: rectOf(mainEl),
          minWidth: styleOf(mainEl, 'min-width'),
          maxWidth: styleOf(mainEl, 'max-width'),
        },
        panel: {
          rect: rectOf(panelEl),
          minWidth: styleOf(panelEl, 'min-width'),
          maxWidth: styleOf(panelEl, 'max-width'),
        },
        hud: {
          rect: rectOf(hud),
          flexWrap: styleOf(hud, 'flex-wrap'),
          minWidth: styleOf(hud, 'min-width'),
          maxWidth: styleOf(hud, 'max-width'),
          stats: hudStats,
        },
        hints: {
          rect: rectOf(hints),
          box: boxOf(hints),
          order: styleOf(hints, 'order'),
          gridTemplateColumns: styleOf(hints, 'grid-template-columns'),
          gap: styleOf(hints, 'gap'),
          minWidth: styleOf(hints, 'min-width'),
          maxWidth: styleOf(hints, 'max-width'),
          items: hintItems,
        },
        gestureNote: {
          rect: rectOf(gestureNote),
          fontSize: styleOf(gestureNote, 'font-size'),
          whiteSpace: styleOf(gestureNote, 'white-space'),
          overflowWrap: styleOf(gestureNote, 'overflow-wrap'),
        },
        note: {
          rect: rectOf(q('[data-testid="sidebar-note"]')),
          whiteSpace: styleOf(q('[data-testid="sidebar-note"]'), 'white-space'),
          overflowWrap: styleOf(
            q('[data-testid="sidebar-note"]'),
            'overflow-wrap',
          ),
        },
        rows,
        tutorial: {
          exists: tutorialEl !== null,
          visible: visible(tutorialEl),
          rect: rectOf(tutorialEl),
          copy: {
            exists: tutorialCopy !== null,
            text: text(tutorialCopy),
            rect: rectOf(tutorialCopy),
            fontSize: styleOf(tutorialCopy, 'font-size'),
            whiteSpace: styleOf(tutorialCopy, 'white-space'),
            overflowWrap: styleOf(tutorialCopy, 'overflow-wrap'),
            maxWidth: styleOf(tutorialCopy, 'max-width'),
          },
        },
        ghost: {
          rowExists: ghostRow !== null,
          rowVisible: visible(ghostRow),
          rowText: text(ghostRow),
          rowFlexWrap: styleOf(ghostRow, 'flex-wrap'),
          rowRect: rectOf(ghostRow),
          statusText: text(ghostStatus),
        },
        overlay: {
          kind: overlayKind,
          visible: activeOverlay !== null,
          rect: rectOf(activeOverlay),
          position: styleOf(activeOverlay, 'position'),
          display: styleOf(activeOverlay, 'display'),
          overflowX: styleOf(activeOverlay, 'overflow-x'),
          overflowY: styleOf(activeOverlay, 'overflow-y'),
          overscrollBehavior: styleOf(
            activeOverlay,
            'overscroll-behavior',
          ),
          padding: styleOf(activeOverlay, 'padding'),
          zIndex: styleOf(activeOverlay, 'z-index'),
          box: boxOf(activeOverlay),
        },
        overlayCard: {
          exists: cardEl !== null,
          rect: rectOf(cardEl),
          box: boxOf(cardEl),
          width: styleOf(cardEl, 'width'),
          maxWidth: styleOf(cardEl, 'max-width'),
          gap: styleOf(cardEl, 'gap'),
          padding: styleOf(cardEl, 'padding'),
          overflowWrap: styleOf(cardEl, 'overflow-wrap'),
          display: styleOf(cardEl, 'display'),
        },
        settlement: {
          visible: visible(settlementEl),
          cardMaxWidth: styleOf(settlementEl, 'max-width'),
          cardPadding: styleOf(settlementEl, 'padding'),
          cardGap: styleOf(settlementEl, 'gap'),
          canvas: {
            maxWidth: styleOf(settlementCanvas, 'max-width'),
            cssHeight: styleOf(settlementCanvas, 'height'),
            rect: rectOf(settlementCanvas),
            backingWidth: settlementCanvas?.width ?? null,
            backingHeight: settlementCanvas?.height ?? null,
          },
          stats: {
            rect: rectOf(statsEl),
            box: boxOf(statsEl),
            gridTemplateColumns: styleOf(statsEl, 'grid-template-columns'),
            gap: styleOf(statsEl, 'gap'),
            cells: statCells,
          },
          actions: {
            rect: rectOf(actionsEl),
            box: boxOf(actionsEl),
            gap: styleOf(actionsEl, 'gap'),
            minWidth: styleOf(actionsEl, 'min-width'),
            maxWidth: styleOf(actionsEl, 'max-width'),
            overflowWrap: styleOf(actionsEl, 'overflow-wrap'),
          },
          wrappers: {
            challenge: wrapperInfo('.challenge-settlement'),
            ghostLink: wrapperInfo('.ghost-link-action'),
            achievement: wrapperInfo('.achievement-settlement'),
          },
          actionItems,
        },
        resume: {
          exists: resumeEl !== null,
          visible: visible(resumeEl),
          rect: rectOf(resumeEl),
          box: boxOf(resumeEl),
          card: {
            rect: rectOf(cardEl),
            box: boxOf(cardEl),
            maxWidth: styleOf(cardEl, 'max-width'),
          },
        },
      },
    };
  });
}

function scenePasses(spec, state) {
  const game = state.game;
  if (spec.scene === 'playing') {
    return (
      game.overlay.visible === false &&
      game.tutorial.visible === false &&
      game.rows.length >= 3 &&
      game.canvas.backingWidth === 360 &&
      game.canvas.backingHeight === 560
    );
  }
  if (spec.scene === 'tutorial') {
    return (
      game.tutorial.visible === true &&
      (game.tutorial.copy.text ?? '').includes('等它出手') &&
      game.overlay.visible === false
    );
  }
  if (spec.scene === 'ghost') {
    return (
      game.ghost.rowVisible === true &&
      (game.ghost.statusText ?? '') !== '' &&
      (game.ghost.statusText ?? '') !== '—'
    );
  }
  if (spec.scene === 'settlement') {
    return (
      game.overlay.visible === true &&
      game.overlay.kind === 'settlement' &&
      game.settlement.visible === true &&
      game.settlement.actionItems.length >= 6 &&
      game.settlement.wrappers.challenge.visible === true &&
      game.settlement.wrappers.ghostLink.visible === true &&
      game.settlement.wrappers.achievement.visible === true
    );
  }
  if (spec.scene === 'resume') {
    return (
      game.resume.visible === true &&
      game.settlement.actionItems.length === 2 &&
      game.overlay.kind === 'resume'
    );
  }
  return false;
}

function gridTrackCount(value) {
  if (typeof value !== 'string' || value.trim() === '' || value === 'none') {
    return 0;
  }
  const trimmed = value.trim();
  const repeat = /^repeat\((\d+),/.exec(trimmed);
  if (repeat !== null) {
    return Number(repeat[1]);
  }
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function isZeroLength(value) {
  return typeof value === 'string' && Number.parseFloat(value) === 0;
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
  const game = state.game;
  const common = state.common;
  const isPhone = viewport.width <= 560;
  const isSettlement = spec.scene === 'settlement';
  const isResume = spec.scene === 'resume';
  const overlayScene = isSettlement || isResume;
  const actionItems = game.settlement.actionItems;
  const wrappers = Object.values(game.settlement.wrappers);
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
          ? state.tier === BEFORE_TIER
          : state.tier === AFTER_TIER,
      detail: `expected ${phase === 'before' ? BEFORE_TIER : AFTER_TIER}, observed ${String(state.tier)}`,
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
      name: 'page rendered the requested Zhen-Sha scene state',
      pass: scenePasses(spec, state),
      detail: JSON.stringify({
        overlay: game.overlay.kind,
        overlayVisible: game.overlay.visible,
        tutorialVisible: game.tutorial.visible,
        ghostRowVisible: game.ghost.rowVisible,
        actions: actionItems.length,
        resumeVisible: game.resume.visible,
      }),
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
      name: 'canvas backing store stays the logical 360x560 stage',
      pass:
        game.canvas.backingWidth === 360 &&
        game.canvas.backingHeight === 560 &&
        game.canvas.rect !== null &&
        game.canvas.rect.width > 0 &&
        game.canvas.rect.height > 0 &&
        game.stage.rect !== null &&
        game.stage.aspectRatio === '9 / 14',
      detail: JSON.stringify({
        canvas: game.canvas,
        stage: game.stage.rect,
        width: game.stage.width,
        aspectRatio: game.stage.aspectRatio,
      }),
    },
    {
      name: 'announcer stays visually hidden',
      pass:
        common.announcer.exists === true &&
        common.announcer.position === 'absolute' &&
        common.announcer.width === '1px' &&
        common.announcer.height === '1px' &&
        common.announcer.overflow === 'hidden' &&
        common.announcer.whiteSpace === 'nowrap' &&
        common.announcer.rect !== null &&
        common.announcer.rect.width <= 1.1 &&
        common.announcer.rect.height <= 1.1,
      detail: JSON.stringify(common.announcer),
    },
  ];

  if (spec.scene === 'tutorial') {
    assertions.push({
      name: 'tutorial copy scales with the root font and wraps',
      pass:
        game.tutorial.copy.text !== null &&
        Number.parseFloat(game.tutorial.copy.fontSize) > 16 &&
        (phase === 'before' ||
          (game.tutorial.copy.overflowWrap === 'anywhere' &&
            game.tutorial.copy.whiteSpace === 'normal' &&
            game.tutorial.copy.maxWidth === '100%')),
      detail: JSON.stringify(game.tutorial.copy),
    });
  }

  if (spec.scene === 'ghost') {
    assertions.push({
      name: 'ghost row stays visible with wrapped status copy',
      pass:
        game.ghost.rowVisible === true &&
        (game.ghost.rowText ?? '').includes('幽灵') &&
        (phase === 'before' ||
          (game.ghost.rowFlexWrap === 'wrap' &&
            game.ghost.rowRect !== null &&
            game.ghost.rowRect.right <= viewport.width + 1)),
      detail: JSON.stringify(game.ghost),
    });
  }

  if (spec.scene === 'playing' || spec.scene === 'ghost') {
    assertions.push({
      name: 'HUD and status rows lay out without horizontal clipping',
      pass:
        phase === 'before'
          ? game.hud.flexWrap === 'nowrap' &&
            game.rows.every((row) => row.flexWrap === 'nowrap')
          : game.hud.flexWrap === 'wrap' &&
            isZeroLength(game.hud.minWidth) &&
            game.hud.maxWidth === '100%' &&
            game.hud.stats.every(
              (item) =>
                isZeroLength(item.minWidth) &&
                item.dtOverflowWrap === 'anywhere' &&
                item.ddOverflowWrap === 'anywhere' &&
                item.dtWhiteSpace === 'normal' &&
                item.ddWhiteSpace === 'normal',
            ) &&
            common.controlList.ddOverflowWrap === 'anywhere' &&
            common.controlList.kbdWhiteSpace === 'normal' &&
            game.rows.every(
              (row) =>
                row.flexWrap === 'wrap' &&
                row.strong !== null &&
                row.strong.overflowWrap === 'anywhere',
            ),
      detail: JSON.stringify({
        hud: game.hud,
        controlList: common.controlList,
        rows: game.rows,
      }),
    });
  }

  if (phase === 'after') {
    assertions.push(
      {
        name: 'page has no horizontal scroll',
        pass: state.rootScrollWidth <= state.rootClientWidth + 1,
        detail: `root scrollWidth=${String(state.rootScrollWidth)}, clientWidth=${String(state.rootClientWidth)}`,
      },
      {
        name: 'no element inside the game view overflows the viewport',
        pass: state.overflow.overflowingElements.every(
          (item) => !item.withinGame,
        ),
        detail: JSON.stringify(state.overflow.overflowingElements.slice(0, 8)),
      },
      {
        name: 'no element inside the game view has internal horizontal overflow',
        pass: state.overflow.horizontalOverflowers.length === 0,
        detail: JSON.stringify(state.overflow.horizontalOverflowers.slice(0, 8)),
      },
      {
        name: 'every game control stays inside the viewport horizontally with a 44px height',
        pass:
          common.controls.count >= 2 &&
          common.controls.outsideHorizontally === 0 &&
          common.controls.clippedHorizontally === 0 &&
          common.controls.minHeight !== null &&
          common.controls.minHeight >= 44 &&
          common.backLink.rect !== null &&
          common.backLink.rect.height >= 44 &&
          common.backLink.minWidth === '44px',
        detail: JSON.stringify({
          count: common.controls.count,
          outside: common.controls.outsideHorizontally,
          clipped: common.controls.clippedHorizontally,
          minHeight: common.controls.minHeight,
          backLink: common.backLink,
          failed: common.controls.items.filter(
            (item) =>
              !item.insideHorizontally ||
              item.horizontalOverflow ||
              item.rect.height < 44,
          ),
        }),
      },
      {
        name: 'game shell, heading and panel cards stay inside the viewport',
        pass:
          common.gameShellRect !== null &&
          common.gameShellRect.left >= -1 &&
          common.gameShellRect.right <= viewport.width + 1 &&
          common.heading.rect !== null &&
          common.heading.rect.right <= viewport.width + 1 &&
          common.panelCards.length === 2 &&
          common.panelCards.every(
            (card) =>
              card.rect.left >= -1 &&
              card.rect.right <= viewport.width + 1 &&
              card.box.scrollWidth <= card.box.clientWidth + 1 &&
              card.overflowX === 'auto' &&
              card.overflowWrap === 'anywhere',
          ),
        detail: JSON.stringify({
          shell: common.gameShellRect,
          heading: common.heading,
          panelCards: common.panelCards,
        }),
      },
      {
        name: 'heading, stage, hints, main and panel do not overlap',
        pass:
          common.heading.rect !== null &&
          game.layout.rect !== null &&
          game.stage.rect !== null &&
          game.hints.rect !== null &&
          game.main.rect !== null &&
          game.panel.rect !== null &&
          common.heading.rect.bottom <= game.layout.rect.top + 1 &&
          game.hints.rect.top >= game.stage.rect.bottom - 1 &&
          game.hints.rect.left >= 0 &&
          game.hints.rect.right <= viewport.width + 1 &&
          (isPhone
            ? game.panel.rect.top >= game.main.rect.bottom - 1
            : game.panel.rect.left >= game.main.rect.right - 1),
        detail: JSON.stringify({
          heading: common.heading.rect,
          layout: game.layout.rect,
          main: game.main.rect,
          panel: game.panel.rect,
          stage: game.stage.rect,
          hints: game.hints.rect,
        }),
      },
      {
        name: 'phone keeps the playfield visible and the hint list below it',
        pass:
          !isPhone ||
          (game.stage.rect !== null &&
            game.stage.rect.top < viewport.height &&
            Math.min(game.stage.rect.bottom, viewport.height) -
              Math.max(game.stage.rect.top, 0) >=
              200 &&
            game.hints.order === '0' &&
            gridTrackCount(game.hints.gridTemplateColumns) === 1 &&
            game.hints.items.length === 3 &&
            game.hints.items.every(
              (item) =>
                item.overflowWrap === 'anywhere' &&
                item.whiteSpace === 'normal' &&
                Number.parseFloat(item.fontSize) > 16,
            ) &&
            game.hints.rect.top >= game.stage.rect.bottom - 1),
        detail: JSON.stringify({
          stage: game.stage.rect,
          hints: game.hints,
        }),
      },
      {
        name: 'desktop shows the complete stage and a reflowed side panel',
        pass:
          isPhone ||
          (game.stage.rect !== null &&
            game.stage.rect.bottom <= viewport.height + 1 &&
            gridTrackCount(game.layout.gridTemplateColumns) === 2 &&
            game.panel.rect !== null &&
            game.panel.rect.width <= 480.5 &&
            gridTrackCount(common.panelActions.gridTemplateColumns) === 1),
        detail: JSON.stringify({
          stage: game.stage.rect,
          layout: game.layout,
          panel: game.panel.rect,
          panelActions: common.panelActions,
        }),
      },
      {
        name: 'gesture / control / tutorial / note copy wraps at the enlarged root',
        pass:
          common.controlList.ddOverflowWrap === 'anywhere' &&
          common.controlList.kbdWhiteSpace === 'normal' &&
          game.gestureNote.overflowWrap === 'anywhere' &&
          game.gestureNote.whiteSpace === 'normal' &&
          Number.parseFloat(game.gestureNote.fontSize) > 16 &&
          game.note.overflowWrap === 'anywhere' &&
          game.note.whiteSpace === 'normal' &&
          (spec.scene !== 'tutorial' ||
            (game.tutorial.copy.overflowWrap === 'anywhere' &&
              game.tutorial.copy.whiteSpace === 'normal' &&
              Number.parseFloat(game.tutorial.copy.fontSize) > 16)),
        detail: JSON.stringify({
          controlList: common.controlList,
          gestureNote: game.gestureNote,
          note: game.note,
          tutorial: game.tutorial.copy,
        }),
      },
    );

    if (overlayScene) {
      assertions.push(
        {
          name: 'overlay is a wrapping viewport scroller (fixed on phones, stage scroller on desktop)',
          pass:
            game.overlay.visible === true &&
            game.overlay.position === (isPhone ? 'fixed' : 'absolute') &&
            game.overlay.display === 'flex' &&
            game.overlay.overflowX === 'hidden' &&
            game.overlay.overflowY === 'auto' &&
            game.overlay.overscrollBehavior === 'contain' &&
            game.overlay.rect !== null &&
            game.overlay.rect.left >= -1 &&
            game.overlay.rect.right <= viewport.width + 1 &&
            game.overlay.rect.top >= -1 &&
            game.overlay.rect.bottom <= viewport.height + 1 &&
            (isPhone
              ? game.overlay.position === 'fixed' &&
                game.overlay.zIndex === '40' &&
                game.overlay.padding === '10px' &&
                game.stage.zIndex === '30'
              : game.overlay.position === 'absolute' &&
                game.overlay.zIndex === '4'),
          detail: JSON.stringify({
            overlay: game.overlay,
            stageZIndex: game.stage.zIndex,
          }),
        },
        {
          name: 'overlay card fits the viewport and its content wraps without scrolling',
          pass:
            game.overlayCard.exists === true &&
            game.overlayCard.rect !== null &&
            game.overlayCard.rect.left >= -1 &&
            game.overlayCard.rect.right <= viewport.width + 1 &&
            game.overlayCard.rect.top >= -1 &&
            game.overlayCard.rect.bottom <= viewport.height + 1 &&
            game.overlayCard.box !== null &&
            game.overlayCard.box.scrollWidth <=
              game.overlayCard.box.clientWidth + 1 &&
            game.overlay.box !== null &&
            game.overlay.box.scrollHeight <= game.overlay.box.clientHeight + 1 &&
            game.overlayCard.overflowWrap === 'anywhere' &&
            game.overlayCard.maxWidth !== null &&
            game.overlayCard.maxWidth.startsWith('min(100%, '),
          detail: JSON.stringify({
            overlay: game.overlay,
            card: game.overlayCard,
          }),
        },
        {
          name: 'key overlay actions stay fully visible with 44px hit targets and wrapped labels',
          pass:
            actionItems.length >= (isSettlement ? 6 : 2) &&
            actionItems.every(
              (item) =>
                item.insideViewport &&
                item.rect.height >= 44 &&
                item.rect.width >= 44 &&
                !item.horizontalOverflow &&
                item.whiteSpace === 'normal' &&
                item.overflowWrap === 'anywhere',
            ) &&
            wrappers.every(
              (wrapper) =>
                !wrapper.exists ||
                (wrapper.visible &&
                  wrapper.rect !== null &&
                  wrapper.rect.left >= -1 &&
                  wrapper.rect.right <= viewport.width + 1 &&
                  wrapper.rect.top >= -1 &&
                  wrapper.rect.bottom <= viewport.height + 1 &&
                  wrapper.box.scrollWidth <= wrapper.box.clientWidth + 1),
            ),
          detail: JSON.stringify({
            actions: actionItems,
            wrappers: game.settlement.wrappers,
          }),
        },
      );
    }

    if (isSettlement) {
      assertions.push({
        name: 'settlement card compacts its seal, row stats and action group',
        pass:
          game.settlement.visible === true &&
          Number.parseFloat(game.settlement.canvas.maxWidth) <=
            (isPhone ? 96 : 120) &&
          game.settlement.canvas.backingWidth === 1080 &&
          game.settlement.canvas.backingHeight === 1440 &&
          gridTrackCount(game.settlement.stats.gridTemplateColumns) === 2 &&
          game.settlement.stats.gap === '4px 6px' &&
          game.settlement.stats.cells.length === 4 &&
          game.settlement.stats.cells.every(
            (cell) =>
              cell.flexDirection === 'row' &&
              cell.flexWrap === 'wrap' &&
              cell.padding === '3px 6px' &&
              cell.dtOverflowWrap === 'anywhere' &&
              cell.ddOverflowWrap === 'anywhere' &&
              cell.dtWhiteSpace === 'normal' &&
              cell.ddWhiteSpace === 'normal',
          ) &&
          game.settlement.actions.gap === '5px' &&
          isZeroLength(game.settlement.actions.minWidth) &&
          game.settlement.actions.maxWidth === '100%' &&
          game.settlement.wrappers.challenge.exists === true &&
          game.settlement.wrappers.ghostLink.exists === true &&
          game.settlement.wrappers.achievement.exists === true,
        detail: JSON.stringify({
          settlement: game.settlement,
        }),
      });
    }

    if (isResume) {
      assertions.push({
        name: 'resume prompt keeps both choices inside its card with wrapped labels',
        pass:
          game.resume.visible === true &&
          game.resume.card.rect !== null &&
          game.resume.card.rect.left >= -1 &&
          game.resume.card.rect.right <= viewport.width + 1 &&
          game.resume.card.rect.top >= -1 &&
          game.resume.card.rect.bottom <= viewport.height + 1 &&
          game.resume.card.box.scrollWidth <=
            game.resume.card.box.clientWidth + 1,
        detail: JSON.stringify(game.resume),
      });
    }
  } else if (overlayScene) {
    assertions.push(
      {
        name: 'baseline overlay keeps the pre-adaptation position and padding',
        pass: isSettlement
          ? game.overlay.visible === true &&
            game.overlay.position === (isPhone ? 'fixed' : 'absolute') &&
            game.overlay.overflowY === 'auto' &&
            game.overlay.padding === (isPhone ? '10px' : '14px')
          : game.resume.visible === true &&
            game.overlay.position === (isPhone ? 'fixed' : 'absolute'),
        detail: JSON.stringify({
          kind: game.overlay.kind,
          overlay: game.overlay,
        }),
      },
      {
        name: 'baseline settlement keeps its pre-adaptation seal, wrapping and action layout',
        pass:
          !isSettlement ||
          (game.settlement.cardMaxWidth === '340px' &&
            game.settlement.cardPadding === (isPhone ? '10px' : '12px') &&
            game.settlement.cardGap === (isPhone ? '5px' : '7px') &&
            game.settlement.canvas.maxWidth === (isPhone ? '150px' : '260px') &&
            gridTrackCount(game.settlement.stats.gridTemplateColumns) === 2 &&
            game.settlement.stats.cells.length === 4 &&
            game.settlement.stats.cells.every(
              (cell) => cell.flexDirection === 'column',
            ) &&
            game.settlement.actions.gap === (isPhone ? '6px' : '8px') &&
            game.hud.flexWrap === 'nowrap' &&
            game.rows.every((row) => row.flexWrap === 'nowrap')),
        detail: JSON.stringify({
          settlement: game.settlement,
          hud: game.hud.flexWrap,
          rows: game.rows.map((row) => row.flexWrap),
        }),
      },
      {
        name: 'baseline settlement clips its actions outside the viewport',
        pass:
          !isSettlement ||
          (game.overlay.box.scrollHeight > game.overlay.box.clientHeight + 1 &&
            (actionItems.some((item) => !item.insideViewport) ||
              game.overlayCard.rect.bottom > viewport.height + 1)),
        detail: JSON.stringify({
          overlayBox: game.overlay.box,
          card: game.overlayCard.rect,
          actionsOutside: actionItems.filter((item) => !item.insideViewport),
        }),
      },
      {
        name: 'baseline phone page still has horizontal overflow',
        pass:
          !isPhone ||
          state.rootScrollWidth > state.rootClientWidth + 1,
        detail: `root scrollWidth=${String(state.rootScrollWidth)}, clientWidth=${String(state.rootClientWidth)}`,
      },
    );
  } else {
    assertions.push({
      name: 'baseline keeps the pre-adaptation HUD and status row layout',
      pass:
        game.hud.flexWrap === 'nowrap' &&
        game.rows.every((row) => row.flexWrap === 'nowrap'),
      detail: JSON.stringify({
        hud: game.hud.flexWrap,
        rows: game.rows.map((row) => row.flexWrap),
      }),
    });
  }

  return assertions;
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
      before: left.state.game.canvas,
      after: right.state.game.canvas,
      sizeUnchanged:
        left.state.game.canvas.backingWidth === 360 &&
        left.state.game.canvas.backingHeight === 560 &&
        left.state.game.canvas.backingWidth ===
          right.state.game.canvas.backingWidth &&
        left.state.game.canvas.backingHeight ===
          right.state.game.canvas.backingHeight,
    },
  };
}

function writeFileAtomically(path, bytes) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
}

async function captureShot(browser, phase, origin, spec, viewport) {
  const scene = SCENES[spec.scene];
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    screen: { width: viewport.width, height: viewport.height },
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
    const seed = seedStorage(phase, spec);
    await page.addInitScript((seeded) => {
      for (const [key, value] of Object.entries(seeded.set)) {
        window.localStorage.setItem(key, value);
      }
      for (const key of seeded.clear) {
        window.localStorage.removeItem(key);
      }
    }, seed);
    await page.clock.setFixedTime(FIXED_NOW_MS);
    await page.goto(`${origin}/${scene.route}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector(scene.waitFor, { state: 'visible' });
    await prepareScene(page, phase, spec);
    let settle = settleCapturePaint;
    if (spec.scene === 'tutorial') {
      // The first-visit tutorial page has no debug seam, so its wall-clock
      // frame loop keeps advancing the duel. Let it paint, then stop the
      // schedule callback so the captured frame is deterministic; the settle
      // passed to captureStableBytes therefore waits with timers, not rAF.
      await settleCapturePaint(page);
      await page.evaluate(() => {
        window.requestAnimationFrame = () => 0;
      });
      await page.waitForTimeout(200);
      settle = async (targetPage) => {
        await targetPage.waitForTimeout(100);
      };
    } else {
      await settleCapturePaint(page);
    }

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
        tier: state.tier,
        rootScroll: `${String(state.rootScrollWidth)}/${String(state.rootClientWidth)}`,
        overlay: state.game.overlay,
        actionCount: state.game.settlement.actionItems.length,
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
      label: scene.label,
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
        const viewport = VIEWPORTS.find(
          (item) => item.id === spec.viewport,
        );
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

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, {
    source: SCRIPT_NAME,
  });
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
      'Zhen-Sha large / xlarge text adaptation Before / After evidence for #2399/t1',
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
    viewports: VIEWPORTS.map(({ id, width, height }) => ({
      id,
      width,
      height,
    })),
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
  const failedShots = screenshots.flatMap((shot) =>
    shot.assertions
      .filter((item) => !item.pass)
      .map((item) => `${shot.file}: ${item.name} (${item.detail})`),
  );
  if (failedShots.length > 0) {
    throw new Error(`per-shot assertions failed:\n${failedShots.join('\n')}`);
  }
} finally {
  await closeCaptureBrowser(browser);
}
