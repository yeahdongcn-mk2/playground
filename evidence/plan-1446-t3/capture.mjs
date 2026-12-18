#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1446 t3: the Tetris game-over
 * settlement overlay at the seven viewports named by the subtask.
 *
 *   before: baseline main df15daf3 (the overlay is only a fixed scrollable
 *           viewport layer under `@media (max-width: 860px), (max-height: 720px)`)
 *   after:  changed revision c664a5c8 (includes product commit 86943ac7; every
 *           gameover overlay is always a fixed scrollable viewport layer,
 *           regardless of viewport size)
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1446-t3-before .plan/plan-1446-t3-after
 *   git archive df15daf3 | tar -x -C .plan/plan-1446-t3-before
 *   git archive c664a5c8 | tar -x -C .plan/plan-1446-t3-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1446-t3/capture.mjs
 *
 * Both trees are built with Vite and served by `vite preview`; real Chromium
 * renders the same deterministic Tetris game-over scenario at every required
 * viewport with the same seeded achievement progress. After shots must pass
 * the fixed-layer, viewport-coverage, scroll reachability, 44px touch-target
 * and no-horizontal-overflow assertions before any PNG or report is written.
 * Before shots record the actual baseline overlay placement, including the two
 * roomy edge viewports (1024x768, 861x800) that the old media query missed.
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
  CAPTURE_REPO_ROOT,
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
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1446-t3/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1446-t3';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1446-t3-captures';
const BEFORE_ROOT = '.plan/plan-1446-t3-before';
const AFTER_ROOT = '.plan/plan-1446-t3-after';
const DEFAULT_PREVIEW_PORT = 4673;

const BEFORE_COMMIT = 'df15daf31bccac31b871c3d913b68b01f1eba09e';
const BEFORE_SHORT = 'df15daf3';
const AFTER_COMMIT = 'c664a5c8169ade842e543c287e88f95e93fdbdca';
const AFTER_SHORT = 'c664a5c8';
const BEFORE_CSS_SHA256 =
  '940adb6e8bde113b0d56fd6d39db23f70d951669c5f275b03e564ad392eecd99';
const AFTER_CSS_SHA256 =
  '1468fcf177c36afd4776eef0334aecf82bfb2cfb90f9d911e111e304067c4e61';
const BEFORE_PRODUCT_TREE_SHA256 =
  'f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e';
const AFTER_PRODUCT_TREE_SHA256 =
  '4551cbf54c6306c28e8db4f81d56c7cf0bd7273eb44038bd7b7e3ebbdaebdf16';
const BEFORE_MANIFEST = 'before-product-tree.json';
const AFTER_MANIFEST = 'after-product-tree.json';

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
const TETRIS_STACK_BOARD = [
  '..........',
  '..........',
  ...Array.from({ length: 18 }, () => '.IIIIIIIII'),
].join('/');
const SETTLEMENT_HASH =
  '#/games/tetris?debug=1&seed=135&piece=O&board=' +
  encodeURIComponent(TETRIS_STACK_BOARD);

const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
  Object.freeze({ name: '768x640', width: 768, height: 640 }),
  Object.freeze({ name: '667x375', width: 667, height: 375 }),
  Object.freeze({ name: '844x390', width: 844, height: 390 }),
  Object.freeze({ name: '1280x720', width: 1280, height: 720 }),
  Object.freeze({ name: '1024x768', width: 1024, height: 768 }),
  Object.freeze({ name: '861x800', width: 861, height: 800 }),
]);

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = CAPTURE_REPO_ROOT;
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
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

function round(value) {
  return Math.round(value * 100) / 100;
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
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedCss =
    phase === 'before' ? BEFORE_CSS_SHA256 : AFTER_CSS_SHA256;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const manifest = phase === 'before' ? BEFORE_MANIFEST : AFTER_MANIFEST;
  check(
    existsSync(join(root, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract ` +
      `"git archive ${commit.slice(0, 8)} | tar -x -C ${displayRoot(root)}" on the host first.`,
  );
  const cssPath = join(root, 'src', 'games', 'tetris', 'tetris.css');
  check(existsSync(cssPath), `${displayRoot(root)} is missing tetris.css.`);
  const cssSha256 = createHash('sha256')
    .update(readFileSync(cssPath))
    .digest('hex');
  check(
    cssSha256 === expectedCss,
    `${phase}: ${displayRoot(root)}/src/games/tetris/tetris.css sha256 ` +
      `${cssSha256} != expected ${expectedCss}; re-extract the pinned archive.`,
  );
  const digest = computeProductTreeDigest(root);
  check(
    digest.sha256 === expectedTree,
    `${phase}: product tree at ${displayRoot(root)} has sha256 ` +
      `${digest.sha256} != pinned ${expectedTree}; re-extract git archive ` +
      `${commit.slice(0, 8)}.`,
  );
  return {
    commit,
    short: phase === 'before' ? BEFORE_SHORT : AFTER_SHORT,
    tetrisCssSha256: cssSha256,
    productTreeSha256: digest.sha256,
    fileCount: Object.keys(digest.files).length,
    manifest: `evidence/plan-1446-t3/${manifest}`,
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
    plays[id] = id === 'tetris' ? PLAYER_PLAYS : 0;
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
  await page.waitForSelector('[data-testid="tetris-board"] canvas');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'ready',
  );
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'running',
  );
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'gameover',
    undefined,
    { timeout: 12_000 },
  );
  await page.getByTestId('overlay-title').filter({ hasText: '堆到顶了' }).waitFor();
  await page.waitForSelector('[data-testid="achievement-feedback"]');
  await page.waitForSelector('[data-testid="achievement-unlocked-tetris.ten"]');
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
    const stage = document.querySelector('[data-testid="tetris-stage"]');
    const header = document.querySelector('.site-header');
    const card = overlay?.querySelector('.tetris-overlay-card') ?? null;
    const overlayStyle =
      overlay instanceof Element ? window.getComputedStyle(overlay) : null;
    const stageStyle =
      stage instanceof Element ? window.getComputedStyle(stage) : null;
    const headerStyle =
      header instanceof Element ? window.getComputedStyle(header) : null;
    const overlayBox = boxOf(overlay);
    const stageBox = boxOf(stage);
    const cardBox = boxOf(card);
    const coversViewport =
      overlayBox !== null &&
      Math.abs(overlayBox.x) <= 0.5 &&
      Math.abs(overlayBox.y) <= 0.5 &&
      Math.abs(overlayBox.width - window.innerWidth) <= 0.5 &&
      Math.abs(overlayBox.height - window.innerHeight) <= 0.5;
    const stageClippedCard =
      overlayStyle?.position === 'fixed'
        ? false
        : cardBox !== null &&
          stageBox !== null &&
          (cardBox.top < stageBox.top - 0.5 ||
            cardBox.bottom > stageBox.bottom + 0.5 ||
            cardBox.left < stageBox.left - 0.5 ||
            cardBox.right > stageBox.right + 0.5);
    const cardWithinOverlayWidth =
      cardBox !== null &&
      overlayBox !== null &&
      cardBox.left >= overlayBox.left - 0.5 &&
      cardBox.right <= overlayBox.right + 0.5;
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
          .querySelector('[data-testid="tetris-game"]')
          ?.getAttribute('data-status') ?? '',
      overlayTitle: textOf(
        document.querySelector('[data-testid="overlay-title"]'),
      ),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      overlay: {
        box: overlayBox,
        position: overlayStyle?.position ?? null,
        zIndex: overlayStyle?.zIndex ?? null,
        display: overlayStyle?.display ?? null,
        flexDirection: overlayStyle?.flexDirection ?? null,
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
        zIndex: stageStyle?.zIndex ?? null,
        overflow: stageStyle?.overflow ?? null,
        stageClippedCard,
      },
      header: { zIndex: headerStyle?.zIndex ?? null },
      card: { box: cardBox, withinOverlayWidth: cardWithinOverlayWidth },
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
    // Only the fixed after-layer scrolls; skipping the probe for the baseline
    // keeps scrollIntoView from mutating a clipped in-stage overlay before
    // its screenshot is taken.
    const reachability =
      phase === 'after'
        ? await probeReachability(page)
        : { maxScroll: 0, measurements: [] };
    await settleCapturePaint(page);
    check(
      errors.length === 0,
      `${phase} ${viewport.name}: page errors: ${errors.join('; ')}`,
    );
    check(
      layout.status === 'gameover',
      `${phase} ${viewport.name}: status ${layout.status} != gameover`,
    );
    check(
      layout.overlayTitle === '堆到顶了',
      `${phase} ${viewport.name}: overlay title ${JSON.stringify(layout.overlayTitle)}`,
    );
    check(
      layout.actionButtons.length === 3,
      `${phase} ${viewport.name}: expected 3 settlement action buttons, got ${String(layout.actionButtons.length)}`,
    );
    check(
      layout.feedbackRows.length === 3,
      `${phase} ${viewport.name}: expected 3 feedback rows, got ${String(layout.feedbackRows.length)}`,
    );

    const assertions = [];
    const assert = (name, condition, detail = '') => {
      assertions.push({ name, pass: Boolean(condition), detail });
      check(
        condition,
        `${phase} ${viewport.name} assertion "${name}" failed: ${detail}`,
      );
    };
    const narrowOrShort = viewport.width <= 860 || viewport.height <= 720;

    if (phase === 'before') {
      if (narrowOrShort) {
        assert(
          'baseline-fixed-layer',
          layout.overlay.position === 'fixed' &&
            layout.overlay.coversViewport &&
            layout.stage.stageClippedCard === false,
          JSON.stringify({
            position: layout.overlay.position,
            coversViewport: layout.overlay.coversViewport,
            stageClippedCard: layout.stage.stageClippedCard,
          }),
        );
      } else {
        assert(
          'baseline-in-stage-overlay',
          layout.overlay.position === 'absolute' &&
            layout.overlay.coversViewport === false,
          JSON.stringify({
            position: layout.overlay.position,
            coversViewport: layout.overlay.coversViewport,
          }),
        );
      }
    } else {
      assert(
        'after-fixed-layer',
        layout.overlay.position === 'fixed' &&
          layout.overlay.coversViewport &&
          layout.overlay.display === 'flex' &&
          layout.overlay.flexDirection === 'column' &&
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
        'after-card-within-overlay-width',
        layout.card.withinOverlayWidth === true,
        JSON.stringify({
          withinOverlayWidth: layout.card.withinOverlayWidth,
          card: layout.card.box,
          overlay: layout.overlay.box,
        }),
      );
      assert(
        'after-no-horizontal-overflow',
        layout.document.horizontalOverflow <= 1 &&
          layout.overlay.horizontalOverflow <= 1,
        `document=${String(layout.document.horizontalOverflow)} overlay=${String(layout.overlay.horizontalOverflow)}`,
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

    const file = `${phase}-${viewport.name}.png`;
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
    const captures = [
      {
        file,
        phase,
        viewport: viewport.name,
        viewportPx: { width: viewport.width, height: viewport.height },
        scrolled: false,
        engine: 'chromium',
        theme: SCHEME,
        dpr: 1,
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        layout,
        reachability,
      },
    ];

    if (phase === 'after' && viewport.name === '667x375') {
      check(
        reachability.maxScroll > 0,
        `after 667x375: expected the settlement overlay to scroll, maxScroll=${String(reachability.maxScroll)}`,
      );
      await page.evaluate(() => {
        const overlay = document.querySelector('[data-testid="overlay"]');
        if (!(overlay instanceof HTMLElement)) {
          throw new Error('settlement overlay is missing');
        }
        overlay.scrollTop = overlay.scrollHeight;
      });
      await page.evaluate(
        () =>
          new Promise((resolvePromise) => {
            requestAnimationFrame(() => requestAnimationFrame(resolvePromise));
          }),
      );
      const scrolledFile = 'after-667x375-scrolled.png';
      await captureScreenshot(page, scrolledFile, {
        engine: 'chromium',
        outputDir: resolve(REPO_ROOT, TEMP_DIR),
        fullPage: false,
        stable: true,
      });
      const scrolledBytes = readFileSync(
        resolve(REPO_ROOT, TEMP_DIR, scrolledFile),
      );
      const scrolledSize = pngSize(scrolledBytes);
      check(
        scrolledSize.width === viewport.width &&
          scrolledSize.height === viewport.height,
        `after 667x375 scrolled: PNG ${scrolledSize.width}x${scrolledSize.height} != viewport`,
      );
      const scrollTop = await page.evaluate(() => {
        const overlay = document.querySelector('[data-testid="overlay"]');
        return overlay instanceof HTMLElement ? overlay.scrollTop : null;
      });
      check(
        scrollTop !== null && scrollTop > 0,
        `after 667x375 scrolled: scrollTop=${String(scrollTop)}`,
      );
      captures.push({
        file: scrolledFile,
        phase,
        viewport: viewport.name,
        viewportPx: { width: viewport.width, height: viewport.height },
        scrolled: true,
        scrollTop: round(scrollTop),
        maxScroll: reachability.maxScroll,
        engine: 'chromium',
        theme: SCHEME,
        dpr: 1,
        png: { width: scrolledSize.width, height: scrolledSize.height },
        bytes: scrolledBytes.length,
        sha256: createHash('sha256')
          .update(scrolledBytes)
          .digest('hex'),
        assertions: [{ name: 'after-overlay-scrolled-to-bottom', pass: true, detail: String(scrollTop) }],
      });
    }

    return captures;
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
      captures.push(...(await captureShot(browser, phase, viewport, origin)));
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
    issue: 'yeahdongcn-mk2/playground#1446',
    subtask: 't3',
    title: 'Tetris game-over overlay is a fixed scrollable viewport layer at every viewport',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    environment: {
      source:
        process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET_IDS.DESKTOP,
      engine: 'chromium',
      dpr: 1,
      browserVersion,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
    },
    scenario: {
      route: '#/games/tetris',
      hash: SETTLEMENT_HASH,
      state: 'gameover settlement after a Tetris piece locks at the stack top',
      overlayTitle: '堆到顶了',
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      progressStorageKey: ACHIEVEMENT_KEY,
      seededProgress: seededProgress(),
      expectedUnlockedBadges: ['tetris.ten', 'plays-10'],
      screenshot:
        'viewport screenshot (fullPage: false) at the top overlay scroll position',
      viewports: VIEWPORTS,
      afterSettlementBehavior: {
        overlayPosition: 'fixed',
        overlayCoversViewport: true,
        overlayZIndex: 40,
        overlayOverflowY: 'auto',
        stickyHeaderZIndex: 20,
        stageZIndex: 30,
        cardMarginBlock: 'auto',
        allFeedbackRowsAndActionButtonsReachableByOverlayScroll: true,
        minimumButtonVisibleHeight: 44,
        noHorizontalOverflow: true,
      },
      baselineSettlementBehavior: {
        overlayPosition:
          'fixed at width <= 860px or height <= 720px; absolute inside the clipped stage otherwise',
        fixedLayerOnlyWhen: 'width <= 860px or height <= 720px',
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
