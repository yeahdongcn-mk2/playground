#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1480: the Snake game-over
 * settlement overlay at the viewports that the #1452 width/height breakpoint
 * touched, plus the boundary and control viewports named by the issue.
 *
 *   before: baseline main 3ff4bec1 (parent of 60ac6b45 / #1452); the terminal
 *           overlay is only a fixed scrollable viewport layer under
 *           `@media (max-width: 560px)` and stays absolute inside the clipped
 *           stage at every wider viewport.
 *   after:  product commit efcb38ec (#1469), squash-merged as main commit
 *           685d87ea with an identical product tree; every gameover / won
 *           overlay is always a fixed scrollable viewport layer, regardless of
 *           viewport. The archive pin is 685d87ea because it is reachable from
 *           main while the reviewed PR commit efcb38ec is not.
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1480-before .plan/plan-1480-after
 *   git archive 3ff4bec1 | tar -x -C .plan/plan-1480-before
 *   git archive 685d87ea | tar -x -C .plan/plan-1480-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1480/capture.mjs
 *
 * Both trees are built with Vite and served by `vite preview`; real Chromium
 * renders the same deterministic Snake game-over scenario at every viewport
 * with the same seeded achievement progress. After shots must pass the
 * fixed-layer, viewport-coverage, scroll reachability, 44px touch-target and
 * no-horizontal-overflow assertions before any PNG or report is written.
 * Before shots record the actual baseline overlay placement (in-stage at
 * width > 560px, fixed at width <= 560px).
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
  rmSync,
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

const SCRIPT_NAME = 'evidence/plan-1480/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1480';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1480-captures';
const BEFORE_ROOT = '.plan/plan-1480-before';
const AFTER_ROOT = '.plan/plan-1480-after';
const DEFAULT_PREVIEW_PORT = 4674;

const BEFORE_COMMIT = '3ff4bec16af328a32052906438fff843bbec6fc6';
const BEFORE_SHORT = '3ff4bec1';
const AFTER_COMMIT = '685d87ea1671b406b6b69afb3e72dd64cfd366b7';
const AFTER_SHORT = '685d87ea';
const AFTER_PRODUCT_COMMIT = 'efcb38ec4e56e1254e8b36a9017d9f30799812ce';
const AFTER_PRODUCT_SHORT = 'efcb38ec';
const BEFORE_PRODUCT_TREE_SHA256 =
  '0c065ab6bf85f8d237524a73fb2a8561043b0e0c07809260faa06bb551b1995f';
const AFTER_PRODUCT_TREE_SHA256 =
  'f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e';
const BEFORE_PRODUCT_FILE_COUNT = 161;
const AFTER_PRODUCT_FILE_COUNT = 161;
const BEFORE_CSS_SHA256 =
  'f014fd9dab7051d16c61a20b49eb51d4a38f8d10c3aa14d7092f4297bc28cb83';
const AFTER_CSS_SHA256 =
  '631123bc19648f2d747bfa412d5b8d728c1758132989f7909e0313717cd0b4da';
const BEFORE_VIEW_SHA256 =
  '658938fa0023c068d70a17260ed95f7baa420fc12507fa9e3cdfbe15bf901676';
const AFTER_VIEW_SHA256 =
  '45863f2004b5c22fbf4d3fa71b53e6237fb9761c97e593207d743fb33fb2b554';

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
const PLAYER_PLAYS = 9;
const DAILY_DAYS = 2;
const SETTLEMENT_HASH = '#/games/snake?debug=1&food=0,0';
const OVERLAY_TITLE = '撞上了';
const EXPECTED_UNLOCKED_IDS = [
  'achievement-unlocked-snake.ten',
  'achievement-unlocked-plays-10',
  'achievement-next',
];
const EXPECTED_ACTION_IDS = [
  'primary',
  'report-save-button',
  'challenge-button',
];

const REQUIRED_VIEWPORTS = Object.freeze([
  '768x640',
  '667x375',
  '1280x720',
  '860x900',
  '861x721',
]);
const CONTROL_VIEWPORTS = Object.freeze(['320x640', '1440x1000']);

const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '768x640', width: 768, height: 640 }),
  Object.freeze({ name: '667x375', width: 667, height: 375 }),
  Object.freeze({ name: '1280x720', width: 1280, height: 720 }),
  Object.freeze({ name: '860x900', width: 860, height: 900 }),
  Object.freeze({ name: '861x721', width: 861, height: 721 }),
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000 }),
]);

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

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

function fileSha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree =
    phase === 'before'
      ? BEFORE_PRODUCT_TREE_SHA256
      : AFTER_PRODUCT_TREE_SHA256;
  const expectedCount =
    phase === 'before'
      ? BEFORE_PRODUCT_FILE_COUNT
      : AFTER_PRODUCT_FILE_COUNT;
  const expectedCss =
    phase === 'before' ? BEFORE_CSS_SHA256 : AFTER_CSS_SHA256;
  const expectedView =
    phase === 'before' ? BEFORE_VIEW_SHA256 : AFTER_VIEW_SHA256;
  const prepareCommand = `git archive ${commit.slice(0, 8)} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(root, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract it on the ` +
      `host first: ${prepareCommand}`,
  );

  const tree = computeProductTreeDigest(root, { prepareCommand });
  const fileCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && fileCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${String(fileCount)} files) != pinned ${expectedTree} ` +
      `(${String(expectedCount)} files); re-extract with "${prepareCommand}".`,
  );
  check(
    tree.files['src/games/snake/index.ts'] !== undefined ||
      tree.files['src/games/snake/snake-view.ts'] !== undefined,
    `${phase}: product tree is missing the Snake view.`,
  );

  const cssPath = join(root, 'src', 'games', 'snake', 'snake.css');
  check(existsSync(cssPath), `${displayRoot(root)} is missing snake.css.`);
  const cssSha256 = fileSha256(cssPath);
  check(
    cssSha256 === expectedCss,
    `${phase}: ${displayRoot(root)}/src/games/snake/snake.css sha256 ` +
      `${cssSha256} != expected ${expectedCss}; re-extract the pinned archive.`,
  );
  const viewPath = join(root, 'src', 'games', 'snake', 'snake-view.ts');
  check(existsSync(viewPath), `${displayRoot(root)} is missing snake-view.ts.`);
  const viewSha256 = fileSha256(viewPath);
  check(
    viewSha256 === expectedView,
    `${phase}: ${displayRoot(root)}/src/games/snake/snake-view.ts sha256 ` +
      `${viewSha256} != expected ${expectedView}; re-extract the pinned archive.`,
  );

  return {
    commit,
    short: phase === 'before' ? BEFORE_SHORT : AFTER_SHORT,
    root: displayRoot(root),
    productTreeSha256: tree.sha256,
    fileCount,
    snakeCssSha256: cssSha256,
    snakeViewSha256: viewSha256,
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

function seededProgress() {
  const plays = {};
  for (const id of ACHIEVEMENT_GAME_IDS) {
    plays[id] = id === 'snake' ? PLAYER_PLAYS : 0;
  }
  return { version: 1, plays, dailyDays: DAILY_DAYS };
}

async function installSeed(context) {
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: ACHIEVEMENT_KEY, value: JSON.stringify(seededProgress()) },
  );
}

async function playToSettlement(page, origin) {
  await page.goto(`${origin}/${SETTLEMENT_HASH}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('[data-testid="snake-board"] canvas');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'ready',
  );
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'running',
  );
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'gameover',
    undefined,
    { timeout: 12_000 },
  );
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: OVERLAY_TITLE })
    .waitFor();
  await page.waitForSelector('[data-testid="achievement-feedback"]');
  await page.waitForSelector('[data-testid="achievement-unlocked-snake.ten"]');
  await page.waitForSelector('[data-testid="achievement-unlocked-plays-10"]');
  await page.waitForSelector('[data-testid="achievement-next"]');
  await page.waitForSelector('[data-testid="report-save-button"]');
  await page.waitForSelector('[data-testid="challenge-button"]');
  await settleCapturePaint(page);
}

async function probeLayout(page) {
  return page.evaluate(() => {
    const round = (value) => Math.round(value * 100) / 100;
    const boxOf = (element) => {
      if (!(element instanceof Element)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return {
        x: round(box.x),
        y: round(box.y),
        top: round(box.top),
        right: round(box.right),
        bottom: round(box.bottom),
        left: round(box.left),
        width: round(box.width),
        height: round(box.height),
      };
    };
    const textOf = (element) =>
      (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const overlay = document.querySelector('[data-testid="overlay"]');
    const stage = document.querySelector('.snake-game .snake-stage');
    const header = document.querySelector('.site-header');
    const card = overlay?.querySelector('.snake-overlay-card') ?? null;
    const overlayStyle =
      overlay instanceof Element ? window.getComputedStyle(overlay) : null;
    const stageStyle =
      stage instanceof Element ? window.getComputedStyle(stage) : null;
    const headerStyle =
      header instanceof Element ? window.getComputedStyle(header) : null;
    const cardStyle =
      card instanceof Element ? window.getComputedStyle(card) : null;
    const overlayBox = boxOf(overlay);
    const stageBox = boxOf(stage);
    const cardBox = boxOf(card);
    const coversViewport =
      overlayBox !== null &&
      Math.abs(overlayBox.x) <= 0.5 &&
      Math.abs(overlayBox.y) <= 0.5 &&
      Math.abs(overlayBox.width - window.innerWidth) <= 0.5 &&
      Math.abs(overlayBox.height - window.innerHeight) <= 0.5;
    const insideStage =
      stageBox !== null &&
      cardBox !== null &&
      cardBox.left >= stageBox.left - 0.5 &&
      cardBox.top >= stageBox.top - 0.5 &&
      cardBox.right <= stageBox.right + 0.5 &&
      cardBox.bottom <= stageBox.bottom + 0.5;
    const actionButtons = Array.from(
      overlay?.querySelectorAll(
        '[data-testid="overlay-actions"] button, [data-testid="overlay-actions"] a.button',
      ) ?? [],
    ).map((button) => ({
      testid: button.dataset.testid ?? button.dataset.action ?? '',
      text: textOf(button),
      box: boxOf(button),
    }));
    const feedbackRows = Array.from(
      overlay?.querySelectorAll(
        '[data-testid^="achievement-unlocked-"], [data-testid="achievement-next"]',
      ) ?? [],
    ).map((row) => ({
      testid: row.dataset.testid ?? '',
      text: textOf(row),
      box: boxOf(row),
    }));
    const root = document.documentElement;
    return {
      status:
        document
          .querySelector('[data-testid="snake-game"]')
          ?.getAttribute('data-status') ?? '',
      overlayTitle: textOf(
        document.querySelector('[data-testid="overlay-title"]'),
      ),
      hash: window.location.hash,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      overlay: {
        box: overlayBox,
        position: overlayStyle?.position ?? null,
        zIndex: overlayStyle?.zIndex ?? null,
        display: overlayStyle?.display ?? null,
        flexDirection: overlayStyle?.flexDirection ?? null,
        alignItems: overlayStyle?.alignItems ?? null,
        justifyContent: overlayStyle?.justifyContent ?? null,
        overflowX: overlayStyle?.overflowX ?? null,
        overflowY: overlayStyle?.overflowY ?? null,
        overscrollBehavior: overlayStyle?.overscrollBehavior ?? null,
        coversViewport,
        maxScroll:
          overlay instanceof HTMLElement
            ? overlay.scrollHeight - overlay.clientHeight
            : null,
        horizontalOverflow:
          overlay instanceof HTMLElement
            ? overlay.scrollWidth - overlay.clientWidth
            : null,
      },
      stage: {
        box: stageBox,
        position: stageStyle?.position ?? null,
        zIndex: stageStyle?.zIndex ?? null,
        overflow: stageStyle?.overflow ?? null,
      },
      header: { zIndex: headerStyle?.zIndex ?? null },
      card: {
        box: cardBox,
        marginBlock: cardStyle?.marginBlock ?? null,
        insideStage,
      },
      actionButtons,
      feedbackRows,
      document: {
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        horizontalOverflow: root.scrollWidth - root.clientWidth,
      },
    };
  });
}

async function probeReachability(page) {
  return page.evaluate(async () => {
    const round = (value) => Math.round(value * 100) / 100;
    const overlay = document.querySelector('[data-testid="overlay"]');
    if (!(overlay instanceof HTMLElement)) {
      throw new Error('settlement overlay is missing');
    }
    const waitFrames = () =>
      new Promise((resolvePromise) => {
        requestAnimationFrame(() => requestAnimationFrame(resolvePromise));
      });
    const targets = [];
    for (const row of overlay.querySelectorAll(
      '[data-testid^="achievement-unlocked-"], [data-testid="achievement-next"]',
    )) {
      targets.push({
        label: row.dataset.testid ?? 'feedback row',
        element: row,
        isButton: false,
      });
    }
    for (const button of overlay.querySelectorAll(
      '[data-testid="overlay-actions"] button, [data-testid="overlay-actions"] a.button',
    )) {
      targets.push({
        label: `button:${button.textContent?.replace(/\s+/g, ' ').trim() ?? ''}`,
        element: button,
        isButton: true,
      });
    }
    const measurements = [];
    for (const { label, element, isButton } of targets) {
      element.scrollIntoView({ block: 'center', inline: 'nearest' });
      await waitFrames();
      const overlayRect = overlay.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const top = Math.max(rect.top, overlayRect.top, 0);
      const bottom = Math.min(rect.bottom, overlayRect.bottom, window.innerHeight);
      const visibleHeight = Math.max(0, bottom - top);
      const centerY = (top + bottom) / 2;
      const centerX = rect.left + rect.width / 2;
      const hit =
        visibleHeight > 0 ? document.elementFromPoint(centerX, centerY) : null;
      measurements.push({
        label,
        isButton,
        height: round(rect.height),
        width: round(rect.width),
        visibleHeight: round(visibleHeight),
        inViewport:
          rect.left >= -0.5 &&
          rect.right <= window.innerWidth + 0.5 &&
          top >= -0.5 &&
          bottom <= window.innerHeight + 0.5,
        hitTarget: hit === element || element.contains(hit),
      });
    }
    overlay.scrollTop = 0;
    window.scrollTo(0, 0);
    await waitFrames();
    return {
      maxScroll: overlay.scrollHeight - overlay.clientHeight,
      measurements,
    };
  });
}

async function captureShot(browser, phase, viewport, origin) {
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
    await installSeed(context);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });
    await playToSettlement(page, origin);
    const layout = await probeLayout(page);
    const reachability =
      phase === 'after' ? await probeReachability(page) : null;
    await settleCapturePaint(page);

    const assertions = [];
    const assert = (name, condition, detail = '') => {
      assertions.push({ name, pass: Boolean(condition), detail });
      check(
        condition,
        `${phase} ${viewport.name} assertion "${name}" failed: ${detail}`,
      );
    };
    const actionIds = layout.actionButtons.map((button) => button.testid);
    const feedbackIds = layout.feedbackRows.map((row) => row.testid);

    assert(
      'no-page-errors',
      errors.length === 0,
      errors.join('; '),
    );
    assert(
      'snake-gameover',
      layout.status === 'gameover',
      `status=${layout.status}`,
    );
    assert(
      'overlay-title',
      layout.overlayTitle === OVERLAY_TITLE,
      JSON.stringify(layout.overlayTitle),
    );
    assert(
      'route-hash',
      layout.hash === SETTLEMENT_HASH,
      layout.hash,
    );
    assert(
      'settlement-actions',
      actionIds.length === EXPECTED_ACTION_IDS.length &&
        EXPECTED_ACTION_IDS.every((id) => actionIds.includes(id)),
      JSON.stringify(actionIds),
    );
    assert(
      'achievement-feedback-rows',
      feedbackIds.length === EXPECTED_UNLOCKED_IDS.length &&
        EXPECTED_UNLOCKED_IDS.every((id) => feedbackIds.includes(id)),
      JSON.stringify(feedbackIds),
    );

    if (phase === 'before') {
      assert(
        'before-no-horizontal-overflow',
        layout.document.horizontalOverflow <= 1,
        `document=${String(layout.document.horizontalOverflow)}`,
      );
      if (viewport.width <= 560) {
        assert(
          'baseline-fixed-layer',
          layout.overlay.position === 'fixed' &&
            layout.overlay.coversViewport &&
            layout.overlay.zIndex === '40' &&
            layout.overlay.overflowY === 'auto',
          JSON.stringify(layout.overlay),
        );
      } else {
        assert(
          'baseline-in-stage-overlay',
          layout.overlay.position === 'absolute' &&
            layout.overlay.coversViewport === false &&
            layout.overlay.zIndex === '3' &&
            layout.stage.overflow === 'hidden' &&
            layout.overlay.box !== null &&
            layout.stage.box !== null &&
            layout.overlay.box.left >= layout.stage.box.left - 0.5 &&
            layout.overlay.box.top >= layout.stage.box.top - 0.5 &&
            layout.overlay.box.right <= layout.stage.box.right + 0.5 &&
            layout.overlay.box.bottom <= layout.stage.box.bottom + 0.5,
          JSON.stringify({
            overlay: layout.overlay,
            stage: layout.stage,
          }),
        );
      }
    } else {
      assert(
        'after-fixed-layer',
        layout.overlay.position === 'fixed' &&
          layout.overlay.coversViewport &&
          layout.overlay.zIndex === '40' &&
          layout.overlay.display === 'flex' &&
          layout.overlay.flexDirection === 'column' &&
          layout.overlay.alignItems === 'center' &&
          layout.overlay.justifyContent === 'flex-start' &&
          layout.overlay.overflowX === 'hidden' &&
          layout.overlay.overflowY === 'auto' &&
          layout.overlay.overscrollBehavior === 'contain',
        JSON.stringify(layout.overlay),
      );
      assert(
        'after-overlay-z-index',
        layout.overlay.zIndex === '40',
        String(layout.overlay.zIndex),
      );
      assert(
        'after-stage-above-header',
        Number(layout.stage.zIndex) > Number(layout.header.zIndex) &&
          Number(layout.stage.zIndex) === 30 &&
          Number(layout.header.zIndex) === 20,
        `stage=${String(layout.stage.zIndex)} header=${String(layout.header.zIndex)}`,
      );
      assert(
        'after-no-horizontal-overflow',
        layout.document.horizontalOverflow <= 1 &&
          layout.overlay.horizontalOverflow <= 1,
        `document=${String(layout.document.horizontalOverflow)} overlay=${String(layout.overlay.horizontalOverflow)}`,
      );
      assert(
        'after-overlay-scroll-metrics',
        reachability.maxScroll === layout.overlay.maxScroll &&
          reachability.maxScroll >= 0 &&
          (viewport.name !== '667x375' || reachability.maxScroll > 0),
        `reachability=${String(reachability.maxScroll)} layout=${String(layout.overlay.maxScroll)}`,
      );
      for (const measurement of reachability.measurements) {
        assert(
          `after-reachable:${measurement.label}`,
          measurement.inViewport &&
            measurement.visibleHeight >= measurement.height - 1 &&
            (measurement.isButton
              ? measurement.height >= 44 &&
                measurement.visibleHeight >= 44
              : measurement.height > 0) &&
            measurement.hitTarget,
          JSON.stringify(measurement),
        );
      }
    }

    const file = `${phase}-snake-settlement-${viewport.name}.png`;
    await captureScreenshot(page, file, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage: false,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, file));
    const size = pngSize(bytes);
    check(
      size.width === viewport.width && size.height === viewport.height,
      `${phase} ${viewport.name}: PNG ${size.width}x${size.height} != viewport`,
    );
    return {
      file,
      phase,
      viewport: viewport.name,
      viewportPx: { width: viewport.width, height: viewport.height },
      engine: 'chromium',
      theme: SCHEME,
      dpr: 1,
      png: { width: size.width, height: size.height },
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      assertions,
      layout,
      reachability,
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
    for (const viewport of VIEWPORTS) {
      captures.push(await captureShot(browser, phase, viewport, origin));
    }
    return captures;
  } catch (error) {
    if (server.exitCode !== null) {
      throw new Error(
        `${phase} preview exited early: ${error instanceof Error ? error.message : String(error)}` +
          (server.stderrText().trim() === '' ? '' : `\n${server.stderrText()}`),
      );
    }
    throw error;
  } finally {
    await stopPreview(server);
  }
}

function writeFileAtomically(path, bytes) {
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeRoot, `before (${BEFORE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_SHORT})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', {
  serverName: 'preview',
});
await assertPortAvailable(AFTER_PORT, '127.0.0.1', {
  serverName: 'preview',
});

rmSync(resolve(REPO_ROOT, TEMP_DIR), { recursive: true, force: true });
mkdirSync(resolve(REPO_ROOT, TEMP_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
let before;
let after;
try {
  before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const browserVersion = browser.version();
  const captures = [...before, ...after].sort((left, right) =>
    left.file.localeCompare(right.file),
  );
  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#1480',
    subtask: 't1',
    title:
      'Snake terminal settlement overlay Before/After visual evidence for #1480 (#1452 baseline -> #1469)',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_SHORT,
    afterProductCommit: AFTER_PRODUCT_COMMIT,
    afterProductShort: AFTER_PRODUCT_SHORT,
    provenance: {
      before: beforeTree,
      after: {
        ...afterTree,
        productCommit: AFTER_PRODUCT_COMMIT,
        productShort: AFTER_PRODUCT_SHORT,
        squashMergeCommit: AFTER_COMMIT,
        squashMergeShort: AFTER_SHORT,
        productTreeMatchesMerge: true,
      },
    },
    environment: {
      source:
        process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET_IDS.DESKTOP,
      engine: 'chromium',
      dpr: 1,
      platform:
        process.env[CAPTURE_PLATFORM_VAR] ??
        (process.env[CAPTURE_CONTAINER_FLAG] === '1'
          ? CAPTURE_PLATFORM
          : 'unavailable'),
      imageTag: process.env[CAPTURE_IMAGE_TAG_VAR] ?? PLAYWRIGHT_IMAGE_PIN.tag,
      imageDigest:
        process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
    },
    scenario: {
      route: '#/games/snake',
      hash: SETTLEMENT_HASH,
      state: 'gameover settlement after Snake hits the top wall',
      overlayTitle: OVERLAY_TITLE,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      progressStorageKey: ACHIEVEMENT_KEY,
      seededProgress: seededProgress(),
      expectedUnlockedBadges: ['snake.ten', 'plays-10'],
      expectedUnlockedTexts: ['新解锁：贪食蛇·十局', '新解锁：十局成就'],
      expectedNextText: '下一枚：俄罗斯方块·首局，还差 1 局',
      screenshot:
        'viewport screenshot (fullPage: false) at the top overlay scroll position',
      requiredViewports: REQUIRED_VIEWPORTS,
      controlViewports: CONTROL_VIEWPORTS,
      viewports: VIEWPORTS,
      afterSettlementBehavior: {
        overlayPosition: 'fixed',
        overlayCoversViewport: true,
        overlayZIndex: 40,
        overlayOverflowY: 'auto',
        overlayOverflowX: 'hidden',
        stickyHeaderZIndex: 20,
        stageZIndex: 30,
        cardMarginBlock: 'auto',
        allFeedbackRowsAndActionButtonsReachableByOverlayScroll: true,
        minimumButtonVisibleHeight: 44,
        noHorizontalOverflow: true,
      },
      baselineSettlementBehavior: {
        overlayPosition:
          'fixed at width <= 560px; absolute inside the overflow-hidden stage at width > 560px',
        fixedLayerOnlyWhen: 'width <= 560px',
        mediaQuery: '@media (max-width: 560px)',
      },
    },
    captures,
  };
  const evidenceRoot = resolve(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceRoot, { recursive: true });
  for (const capture of captures) {
    writeFileAtomically(
      join(evidenceRoot, capture.file),
      readFileSync(resolve(REPO_ROOT, TEMP_DIR, capture.file)),
    );
  }
  writeFileAtomically(
    join(evidenceRoot, REPORT_NAME),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `wrote ${captures.length} captures and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
  );
} finally {
  await closeCaptureBrowser(browser);
}
