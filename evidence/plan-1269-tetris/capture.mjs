#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1269 t1: Tetris difficulty
 * selector, local preference and challenge round config.
 *
 * The same READY scene is captured from two pinned product trees:
 *
 *   before: main 3b556a49ab49dde302585df575a463c64077b802, where the Tetris
 *           view ignores start.config difficulty and renders no selector;
 *   after:  the main squash merge commit bb046fb7 (#1281), whose product
 *           tree matches the rebased t1 revision eb5b4519: it wires
 *           difficulty.ts into the view, renders the three-tier selector and
 *           keeps the READY state unchanged for ordinary normal play.
 *
 * Both trees are extracted from git archive on the host into `.plan/` before
 * the fixed capture container runs, because a linked worktree's `.git` file
 * points at git data outside the container mount:
 *
 *   mkdir -p .plan/plan-1269-tetris-before .plan/plan-1269-tetris-after
 *   git archive 3b556a49ab49dde302585df575a463c64077b802 | tar -x -C .plan/plan-1269-tetris-before
 *   git archive bb046fb788c33acedd56050796539da06f171dfe | tar -x -C .plan/plan-1269-tetris-after
 *   npm run screenshots:container -- evidence/plan-1269-tetris/capture.mjs
 *
 * The scenario is `#/games/tetris?debug=1&seed=135&piece=T&board=<fixed>` in
 * the READY overlay state, dark theme, reduced motion, locale zh-CN, timezone
 * UTC, at 1440x1000 and 320x640 (DPR 1, viewport screenshots, scroll 0).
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

const SCRIPT_NAME = 'evidence/plan-1269-tetris/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1269-tetris';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4510;
const BEFORE_ROOT = '.plan/plan-1269-tetris-before';
const AFTER_ROOT = '.plan/plan-1269-tetris-after';
const BEFORE_COMMIT = '3b556a49ab49dde302585df575a463c64077b802';
const AFTER_COMMIT =
  'bb046fb788c33acedd56050796539da06f171dfe';
const BEFORE_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
const AFTER_TREE_SHA256 =
  '81eee012c61cdc9533de1d98babbb289fffdd894aa475fc91c50730dc0c69cce';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 156;
const EMPTY_ROW = '.'.repeat(10);
const BOARD_ROWS = [
  ...Array.from({ length: 17 }, () => EMPTY_ROW),
  '.LL....JJ.',
  '.LLSSZZJJ.',
  'IIIISSZZOO',
];
const BOARD = BOARD_ROWS.join('/');
const SEED = '135';
const PIECE = 'T';
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const EXPECTED_EYEBROW = '2D · 街机 · Canvas 2D';
const EXPECTED_TITLE = '堆出你的最高分';
const EXPECTED_STATUS = '待开始';
const EXPECTED_LABELS = ['简单', '普通', '困难'];
const VIEWPORTS = Object.freeze([
  { name: '1440x1000', width: 1440, height: 1000 },
  { name: '320x640', width: 320, height: 640 },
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
  const view = readSource(root, 'src/games/tetris/tetris-view.ts');
  const css = readSource(root, 'src/games/tetris/tetris.css');
  if (phase === 'before') {
    check(
      !view.includes('data-testid="difficulty-selector"') &&
        !view.includes('tetrisConfigForDifficulty') &&
        !view.includes('readDifficulty'),
      `${phase}: ${displayRoot(root)} tetris-view.ts already has difficulty wiring.`,
    );
    check(
      view.includes("const roundConfig: ChallengeStartConfig = { difficulty: 'normal' };"),
      `${phase}: ${displayRoot(root)} tetris-view.ts does not pin the old normal roundConfig.`,
    );
    return;
  }
  check(
    view.includes('data-testid="difficulty-selector"') &&
      view.includes('tetrisConfigForDifficulty') &&
      view.includes('readDifficulty') &&
      view.includes('writeDifficulty'),
    `${phase}: ${displayRoot(root)} tetris-view.ts is missing difficulty wiring.`,
  );
  check(
    css.includes('min-height: 44px') && css.includes('.tetris-difficulty-selector'),
    `${phase}: ${displayRoot(root)} tetris.css is missing the selector layout.`,
  );
}

/** Validate one prepared tree against its pinned product commit and markers. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree = phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  const expectedCount = phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  check(
    existsSync(join(root, 'package.json')),
    `${phase}: missing ${displayRoot(root)}. Prepare it on the host with:\n` +
      `  mkdir -p ${phase === 'before' ? BEFORE_ROOT : AFTER_ROOT}\n` +
      `  git archive ${commit} | tar -x -C ${phase === 'before' ? BEFORE_ROOT : AFTER_ROOT}`,
  );
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${actualCount} files) != expected ${expectedTree} (${expectedCount} files); ` +
      `remove the stale tree and re-extract "git archive ${commit} | tar -x -C ` +
      `${phase === 'before' ? BEFORE_ROOT : AFTER_ROOT}".`,
  );
  assertPhaseMarkers(root, phase);
  return { commit, sha256: tree.sha256, fileCount: actualCount };
}

function buildTree(root, label) {
  linkSharedDependencies(root);
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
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

async function captureViewport(browser, viewport, origin, phase) {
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

    const query = new URLSearchParams({
      debug: '1',
      seed: SEED,
      piece: PIECE,
      board: BOARD,
    });
    const url = `${origin}/#/games/tetris?${query.toString()}`;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="tetris-board"] canvas');
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: EXPECTED_TITLE })
      .waitFor();
    await page.getByTestId('status').filter({ hasText: EXPECTED_STATUS }).waitFor();
    await settleCapturePaint(page);

    const probe = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="tetris-board"] canvas');
      if (!(canvas instanceof HTMLCanvasElement)) {
        throw new Error('Tetris board canvas not found');
      }
      const rect = canvas.getBoundingClientRect();
      const overlay = document.querySelector('[data-testid="overlay"]');
      const text = (selector) =>
        (document.querySelector(selector)?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim();
      const selector = document.querySelector('[data-testid="difficulty-selector"]');
      const buttons = Array.from(
        document.querySelectorAll('[data-testid="difficulty-selector"] button[data-difficulty]'),
      ).map((button) => {
        const box = button.getBoundingClientRect();
        return {
          difficulty: button.getAttribute('data-difficulty') ?? '',
          label: (button.textContent ?? '').trim(),
          pressed: button.getAttribute('aria-pressed'),
          tag: button.tagName,
          type: button.getAttribute('type'),
          width: box.width,
          height: box.height,
          x: box.x,
          right: box.right,
        };
      });
      return {
        hash: window.location.hash,
        title: text('[data-testid="overlay-title"]'),
        status: text('[data-testid="status"]'),
        eyebrow: text('.eyebrow'),
        score: text('[data-testid="score"]'),
        level: text('[data-testid="level"]'),
        lines: text('[data-testid="lines"]'),
        scrollY: window.scrollY,
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        canvasRect: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        },
        overlayVisible:
          overlay !== null &&
          !overlay.hasAttribute('hidden') &&
          getComputedStyle(overlay).display !== 'none',
        canvas: { width: canvas.width, height: canvas.height },
        difficulty: {
          hasSelector: selector !== null,
          role: selector?.getAttribute('role') ?? null,
          buttons,
        },
      };
    });

    if (errors.length > 0) {
      throw new Error(
        `Tetris ${phase} ${viewport.name} produced console/page errors: ${errors.join('; ')}`,
      );
    }
    check(
      probe.title === EXPECTED_TITLE && probe.status === EXPECTED_STATUS,
      `Tetris ${phase} ${viewport.name} is not in the READY state: ` +
        `${probe.title} / ${probe.status}`,
    );
    check(
      probe.eyebrow === EXPECTED_EYEBROW,
      `Tetris ${phase} ${viewport.name} eyebrow "${probe.eyebrow}" != "${EXPECTED_EYEBROW}".`,
    );
    check(
      probe.score === '0' && probe.level === '1' && probe.lines === '0',
      `Tetris ${phase} ${viewport.name} READY HUD changed: ` +
        `${probe.score} / ${probe.level} / ${probe.lines}`,
    );
    check(
      probe.overlayVisible,
      `Tetris ${phase} ${viewport.name} READY overlay is not visible.`,
    );
    check(
      probe.overflow <= 1,
      `Tetris ${phase} ${viewport.name} overflows horizontally by ${probe.overflow}px.`,
    );
    check(
      probe.scrollY === 0,
      `Tetris ${phase} ${viewport.name} is not at the top of the page (scrollY ${probe.scrollY}).`,
    );
    check(
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
      `Tetris ${phase} ${viewport.name} viewport is ${probe.viewport.width}x${probe.viewport.height}.`,
    );
    check(
      probe.canvas.width > 0 && probe.canvas.height > 0,
      `Tetris ${phase} ${viewport.name} canvas has no backing store.`,
    );
    check(
      probe.canvasRect.width > 0 &&
        probe.canvasRect.height > 0 &&
        probe.canvasRect.y < viewport.height &&
        probe.canvasRect.y + probe.canvasRect.height > 0 &&
        probe.canvasRect.x >= 0 &&
        probe.canvasRect.x + probe.canvasRect.width <= viewport.width + 1,
      `Tetris ${phase} ${viewport.name} board canvas is outside the first screen: ` +
        JSON.stringify(probe.canvasRect),
    );

    if (phase === 'before') {
      check(
        !probe.difficulty.hasSelector && probe.difficulty.buttons.length === 0,
        `Tetris before ${viewport.name} unexpectedly renders a difficulty selector.`,
      );
    } else {
      const { buttons } = probe.difficulty;
      check(
        probe.difficulty.hasSelector && probe.difficulty.role === 'group',
        `Tetris after ${viewport.name} is missing the difficulty selector group.`,
      );
      check(
        JSON.stringify(buttons.map((button) => button.difficulty)) ===
          JSON.stringify(['easy', 'normal', 'hard']),
        `Tetris after ${viewport.name} difficulty buttons: ` +
          JSON.stringify(buttons.map((button) => button.difficulty)),
      );
      check(
        JSON.stringify(buttons.map((button) => button.label)) ===
          JSON.stringify(EXPECTED_LABELS),
        `Tetris after ${viewport.name} difficulty labels: ` +
          JSON.stringify(buttons.map((button) => button.label)),
      );
      check(
        buttons.every(
          (button) =>
            button.tag === 'BUTTON' &&
            button.type === 'button' &&
            button.pressed === (button.difficulty === 'normal' ? 'true' : 'false'),
        ),
        `Tetris after ${viewport.name} difficulty pressed state: ` +
          JSON.stringify(buttons.map((button) => button.pressed)),
      );
      check(
        buttons.every(
          (button) =>
            button.height >= 44 &&
            button.x >= 0 &&
            button.right <= viewport.width + 0.5,
        ),
        `Tetris after ${viewport.name} difficulty touch targets: ` +
          JSON.stringify(buttons),
      );
    }

    const file = `${phase}-tetris-ready-${viewport.name}.png`;
    await captureScreenshot(page, file, {
      engine: 'chromium',
      outputDir: EVIDENCE_DIR,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, EVIDENCE_DIR, file));
    const size = pngSize(bytes);
    check(
      size.width === viewport.width && size.height === viewport.height,
      `Tetris ${phase} ${viewport.name} PNG is ${size.width}x${size.height}, ` +
        `expected ${viewport.width}x${viewport.height}.`,
    );
    return {
      phase,
      viewport: viewport.name,
      target: CAPTURE_TARGET_IDS.DESKTOP,
      file: `${EVIDENCE_DIR}/${file}`,
      width: size.width,
      height: size.height,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      hash: probe.hash,
      title: probe.title,
      status: probe.status,
      eyebrow: probe.eyebrow,
      score: probe.score,
      level: probe.level,
      lines: probe.lines,
      overlayVisible: probe.overlayVisible,
      scrollY: probe.scrollY,
      overflow: probe.overflow,
      canvasRect: probe.canvasRect,
      canvas: probe.canvas,
      difficulty: probe.difficulty,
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
    for (const viewport of VIEWPORTS) {
      records.push(await captureViewport(browser, viewport, origin, phase));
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

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

buildTree(beforeRoot, 'before (main 3b556a49)');
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)} tetris difficulty)`);

mkdirSync(resolve(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  const after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const report = {
    script: SCRIPT_NAME,
    issue: 1269,
    subtask: 't1',
    title: 'Tetris difficulty selector, local preference and challenge round config',
    beforeCommit: beforeTree,
    afterCommit: afterTree,
    scenario: {
      route: '#/games/tetris',
      hash:
        `#/games/tetris?debug=1&seed=${SEED}&piece=${PIECE}&board=${BOARD}`,
      board: BOARD,
      seed: SEED,
      piece: PIECE,
      state: 'READY',
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      viewports: VIEWPORTS,
      deviceScaleFactor: 1,
      screenshot: 'viewport, scrollY 0, stable frames',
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
