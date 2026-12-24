#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1269: Breakout three-tier
 * difficulty selector.
 *
 * The same READY scene is captured from two pinned product trees:
 *
 *   before: main 3b556a49ab49dde302585df575a463c64077b802, before Breakout
 *           had difficulty tiers (no selector, fixed normal pacing);
 *   after:  the main squash merge commit 0a16bbd5 (#1283) that adds Breakout's
 *           selector, local preference, challenge tier and engine reconfiguration.
 *
 * Both trees are extracted from git archive on the host into `.plan/` before
 * the fixed capture container runs, because a linked worktree's `.git` file
 * points at git data outside the container mount:
 *
 *   mkdir -p .plan/plan-1269-breakout-before .plan/plan-1269-breakout-after
 *   git archive 3b556a49ab49dde302585df575a463c64077b802 | tar -x -C .plan/plan-1269-breakout-before
 *   git archive 0a16bbd500952b7f8d4ae7c7cca8f2716a0dd41f | tar -x -C .plan/plan-1269-breakout-after
 *   npm run screenshots:container -- evidence/plan-1269-breakout/capture.mjs
 *
 * The scenario is `#/games/breakout?debug=1&seed=135` in the READY overlay
 * state, dark theme, reduced motion, locale zh-CN, timezone UTC, at 1440x1000
 * and 320x640 (DPR 1, viewport screenshots). Desktop captures stay at scroll
 * 0; the 320px captures scroll the game's side panel to the top so the
 * difficulty selector sits inside the viewport in the After build (the Before
 * build has the same panel without a selector).
 *
 * Each phase is built independently with Vite inside the container and served
 * on its own preview port. Before capture, each product tree is checked against
 * its pinned product-tree sha256 and phase-specific source markers. After
 * load, the script verifies the READY state, the selector contract (After) or
 * its absence (Before), the 44px touch targets, the absence of horizontal
 * overflow, then captures a stable viewport screenshot and records its PNG
 * dimensions and sha256 in `capture-report.json`.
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

const SCRIPT_NAME = 'evidence/plan-1269-breakout/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1269-breakout';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4492;
const BEFORE_ROOT = '.plan/plan-1269-breakout-before';
const AFTER_ROOT = '.plan/plan-1269-breakout-after';
const BEFORE_COMMIT = '3b556a49ab49dde302585df575a463c64077b802';
const AFTER_COMMIT = '0a16bbd500952b7f8d4ae7c7cca8f2716a0dd41f';
const BEFORE_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
const AFTER_TREE_SHA256 =
  'd7ebc62a3b4f0a4a34abb8f5a734313f31fc2d872b019f13d819051e182eca99';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 156;
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const MIN_TOUCH_TARGET = 44;
const VIEWPORTS = Object.freeze([
  { name: '1440x1000', width: 1440, height: 1000 },
  { name: '320x640', width: 320, height: 640 },
]);
const GAMES = Object.freeze([
  {
    id: 'breakout',
    hash: '#/games/breakout?debug=1&seed=135',
    readyTitle: '击碎整面砖墙',
    rootTestId: 'breakout-game',
    boardTestId: 'breakout-board',
    panelSelector: '.breakout-panel',
  },
]);
const DECLARED_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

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

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

function readSource(root, file) {
  return readFileSync(join(root, file), 'utf8');
}

/** Point one prepared source tree at this checkout's shared node_modules. */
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
    // Missing link or stale symlink: create the shared link below.
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function assertPhaseMarkers(root, phase) {
  const difficultyFile = join(root, 'src', 'games', 'breakout', 'difficulty.ts');
  const view = readSource(root, 'src/games/breakout/view.ts');
  if (phase === 'before') {
    check(
      !existsSync(difficultyFile),
      `${phase}: ${displayRoot(root)} src/games/breakout/difficulty.ts should not exist.`,
    );
    check(
      !view.includes('difficulty-selector'),
      `${phase}: ${displayRoot(root)} breakout view already renders a difficulty selector.`,
    );
    return;
  }
  check(
    existsSync(difficultyFile),
    `${phase}: ${displayRoot(root)} is missing src/games/breakout/difficulty.ts.`,
  );
  check(
    view.includes('difficulty-selector') &&
      view.includes('data-difficulty') &&
      view.includes('aria-pressed') &&
      view.includes('readDifficulty') &&
      view.includes('writeDifficulty') &&
      view.includes('applyBreakoutDifficulty'),
    `${phase}: ${displayRoot(root)} breakout view is missing the difficulty selector or preference wiring.`,
  );
  const engine = readSource(root, 'src/games/breakout/engine.ts');
  check(
    engine.includes('setConfig('),
    `${phase}: ${displayRoot(root)} breakout engine is missing setConfig().`,
  );
  const difficulty = readSource(root, 'src/games/breakout/difficulty.ts');
  check(
    difficulty.includes('lives: 5') &&
      difficulty.includes('paddleWidth: 128') &&
      difficulty.includes('ballSpeed: 280') &&
      difficulty.includes('lives: 3') &&
      difficulty.includes('paddleWidth: 96') &&
      difficulty.includes('ballSpeed: 320') &&
      difficulty.includes('lives: 2') &&
      difficulty.includes('paddleWidth: 72') &&
      difficulty.includes('ballSpeed: 380'),
    `${phase}: ${displayRoot(root)} breakout difficulty table does not match the three tiers.`,
  );
}

/** Validate one prepared tree against its pinned product commit and markers. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree = phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  const expectedCount = phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  const archiveRoot = phase === 'before' ? BEFORE_ROOT : AFTER_ROOT;
  check(
    existsSync(join(root, 'package.json')),
    `${phase}: missing ${displayRoot(root)}. Prepare it on the host with:\n` +
      `  mkdir -p ${archiveRoot}\n` +
      `  git archive ${commit} | tar -x -C ${archiveRoot}`,
  );
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${actualCount} files) != expected ${expectedTree} (${expectedCount} files); ` +
      `remove the stale tree and re-extract "git archive ${commit} | tar -x -C ` +
      `${archiveRoot}".`,
  );
  assertPhaseMarkers(root, phase);
  return { commit, sha256: tree.sha256, fileCount: actualCount };
}

function buildTree(root, label) {
  linkSharedDependencies(root);
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(
    process.execPath,
    [VITE_ENTRY, 'build'],
    { cwd: root, stdio: 'inherit' },
  );
  check(built.status === 0, `${label} vite build failed with status ${String(built.status)}.`);
  const pwa = spawnSync(
    process.execPath,
    [join(root, 'scripts', 'generate-pwa.mjs')],
    { cwd: root, stdio: 'inherit' },
  );
  check(pwa.status === 0, `${label} PWA generation failed with status ${String(pwa.status)}.`);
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

function createContextOptions(viewport) {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  };
}

async function captureGame(browser, viewport, origin, phase, game) {
  const context = await createDesktopContext(browser, createContextOptions(viewport));
  const errors = [];
  try {
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}/${game.hash}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`[data-testid="${game.rootTestId}"]`);
    await page.waitForSelector(`[data-testid="${game.boardTestId}"] canvas`);
    await page.getByTestId('overlay-title').filter({ hasText: game.readyTitle }).waitFor();
    if (viewport.width <= 560) {
      await page.locator(game.panelSelector).evaluate((panel) => {
        window.scrollTo(
          0,
          Math.max(0, panel.getBoundingClientRect().top + window.scrollY),
        );
      });
    }
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({ minTouchTarget }) => {
        const root = document.documentElement;
        const selector = document.querySelector('[data-testid="difficulty-selector"]');
        const buttons = selector
          ? Array.from(selector.querySelectorAll('button[data-difficulty]'))
          : [];
        const pressed = buttons.filter(
          (button) => button.getAttribute('aria-pressed') === 'true',
        );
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
            top: box.top,
            bottom: box.bottom,
          };
        };
        return {
          hash: window.location.hash,
          title: text(document.querySelector('[data-testid="overlay-title"]')),
          lives: text(document.querySelector('[data-testid="lives"]')),
          gameStatus: text(document.querySelector('[data-testid="status"]')),
          scrollY: window.scrollY,
          overflow: root.scrollWidth - root.clientWidth,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          selectorCount: selector ? 1 : 0,
          selectorRect: rect(selector),
          selectorVisible:
            selector !== null &&
            rect(selector) !== null &&
            rect(selector).top >= 0 &&
            rect(selector).bottom <= window.innerHeight,
          labels: buttons.map((button) => ({
            difficulty: button.dataset.difficulty,
            text: text(button),
            pressed: button.getAttribute('aria-pressed'),
            height: rect(button)?.height ?? 0,
          })),
          pressedCount: pressed.length,
          pressedDifficulty: pressed[0]?.dataset.difficulty ?? null,
          minTouchTarget,
        };
      },
      { minTouchTarget: MIN_TOUCH_TARGET },
    );

    if (errors.length > 0) {
      throw new Error(
        `${game.id} ${phase} ${viewport.name} produced console/page errors: ${errors.join('; ')}`,
      );
    }
    check(
      probe.title === game.readyTitle,
      `${game.id} ${phase} ${viewport.name} is not in READY: "${probe.title}".`,
    );
    check(
      probe.lives === '3' && probe.gameStatus === '待开始',
      `${game.id} ${phase} ${viewport.name} opening is lives="${probe.lives}" ` +
        `status="${probe.gameStatus}".`,
    );
    check(
      probe.overflow <= 1,
      `${game.id} ${phase} ${viewport.name} overflows horizontally by ${probe.overflow}px.`,
    );
    check(
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
      `${game.id} ${phase} ${viewport.name} viewport is ${probe.viewport.width}x${probe.viewport.height}.`,
    );

    if (phase === 'before') {
      check(
        probe.selectorCount === 0,
        `before ${game.id} ${viewport.name} unexpectedly renders a difficulty selector.`,
      );
    } else {
      check(
        probe.selectorCount === 1,
        `after ${game.id} ${viewport.name} is missing the difficulty selector.`,
      );
      check(
        probe.labels.length === 3 &&
          probe.labels.map((item) => item.difficulty).join(',') === 'easy,normal,hard' &&
          probe.labels.map((item) => item.text).join(',') === '简单,普通,困难',
        `after ${game.id} ${viewport.name} selector buttons are ${JSON.stringify(probe.labels)}.`,
      );
      check(
        probe.pressedCount === 1 && probe.pressedDifficulty === 'normal',
        `after ${game.id} ${viewport.name} default pressed tier is ` +
          `${probe.pressedDifficulty} (count ${probe.pressedCount}).`,
      );
      for (const item of probe.labels) {
        check(
          item.height >= MIN_TOUCH_TARGET,
          `after ${game.id} ${viewport.name} ${item.difficulty} button is ` +
            `${item.height}px tall, expected >= ${MIN_TOUCH_TARGET}px.`,
        );
      }
      check(
        probe.selectorVisible,
        `after ${game.id} ${viewport.name} difficulty selector is outside the ` +
          `viewport: ${JSON.stringify(probe.selectorRect)}.`,
      );
    }

    const file = `${phase}-${game.id}-difficulty-${viewport.name}.png`;
    await captureScreenshot(page, file, {
      engine: 'chromium',
      outputDir: EVIDENCE_DIR,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, EVIDENCE_DIR, file));
    const size = pngSize(bytes);
    check(
      size.width === viewport.width && size.height === viewport.height,
      `${game.id} ${phase} ${viewport.name} PNG is ${size.width}x${size.height}, ` +
        `expected ${viewport.width}x${viewport.height}.`,
    );
    return {
      phase,
      game: game.id,
      viewport: viewport.name,
      target: CAPTURE_TARGET_IDS.DESKTOP,
      file: `${EVIDENCE_DIR}/${file}`,
      width: size.width,
      height: size.height,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      hash: probe.hash,
      title: probe.title,
      lives: probe.lives,
      gameStatus: probe.gameStatus,
      scrollY: probe.scrollY,
      overflow: probe.overflow,
      selectorCount: probe.selectorCount,
      selectorRect: probe.selectorRect,
      selectorVisible: probe.selectorVisible,
      labels: probe.labels,
      pressedCount: probe.pressedCount,
      pressedDifficulty: probe.pressedDifficulty,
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
    const records = [];
    for (const game of GAMES) {
      for (const viewport of VIEWPORTS) {
        records.push(await captureGame(browser, viewport, origin, phase, game));
      }
    }
    return records;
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

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeRoot, `before (main 3b556a49)`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

mkdirSync(resolve(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  const after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const report = {
    script: SCRIPT_NAME,
    issue: 1269,
    title: 'Breakout three-tier difficulty selector',
    beforeCommit: beforeTree,
    afterCommit: afterTree,
    scenario: {
      routes: GAMES.map((game) => ({ game: game.id, hash: game.hash })),
      state: 'READY',
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      viewports: VIEWPORTS,
      deviceScaleFactor: 1,
      screenshot: 'viewport, stable frames',
      mobileScroll:
        '320x640 captures scroll the breakout side panel to the top so the selector is visible',
    },
    environment: {
      source: process.env.CAPTURE_CONTAINER === '1' ? 'container' : 'host',
      target: process.env.CAPTURE_TARGET ?? 'desktop',
      dpr: process.env.CAPTURE_TARGET_DPR ?? '1',
      platform: process.env.CAPTURE_PLATFORM ?? 'unavailable',
      imageTag: process.env.CAPTURE_IMAGE_TAG ?? 'unavailable',
      imageDigest: process.env.CAPTURE_IMAGE_DIGEST ?? 'unavailable',
    },
    captures: [...before, ...after],
  };
  const reportPath = resolve(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME);
  const tempPath = `${reportPath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(tempPath, reportPath);
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
