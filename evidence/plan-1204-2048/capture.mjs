#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1204 work0-t0: migrate 2048's
 * scene and view from Phaser to the shared Canvas 2D runtime.
 *
 * The same READY scene is captured from two pinned product trees:
 *
 *   before: main 56fc6fbc4a431f4598515e7ac54448d291200dde, where the 2048
 *           scene extends Phaser.Scene and the view uses createPhaser2DGame;
 *   after:  the same main-reachable baseline 56fc6fbc plus the in-repo patch
 *           evidence/plan-1204-2048/after-product.patch, which reconstructs
 *           the historical branch product tree 0cded120 and moves both files
 *           to createCanvas2D / Game2048Scene without touching the rules,
 *           layout, palette or the visible HUD.
 *
 * Both trees are extracted from git archive on the host into `.plan/` before
 * the fixed capture container runs, because a linked worktree's `.git` file
 * points at git data outside the container mount:
 *
 *   mkdir -p .plan/plan-1204-2048-before .plan/plan-1204-2048-after
 *   git archive 56fc6fbc4a431f4598515e7ac54448d291200dde | tar -x -C .plan/plan-1204-2048-before
 *   git archive 56fc6fbc4a431f4598515e7ac54448d291200dde | tar -x -C .plan/plan-1204-2048-after
 *   git apply --directory=.plan/plan-1204-2048-after evidence/plan-1204-2048/after-product.patch
 *   npm run screenshots:container -- evidence/plan-1204-2048/capture.mjs
 *
 * The scenario is `#/games/2048?debug=1&board=<fixed>&seed=135&renderer=canvas`
 * in the READY overlay state, dark theme, reduced motion, locale zh-CN,
 * timezone UTC, at 1440x1000 and 320x640 (DPR 1, viewport screenshots, scroll
 * 0). The legacy `renderer=canvas` parameter is required by the Before Phaser
 * build so its canvas exposes a readable 2D context; the After Canvas 2D build
 * ignores the unknown query parameter, so both phases share one URL.
 *
 * Each phase is built independently with Vite inside the container and served
 * on its own preview port. Before capture, each product tree is checked against
 * its pinned product-tree sha256 and phase-specific source markers. After
 * load, the script verifies the READY state, the unchanged HUD text, the canvas
 * palette fills and the absence of horizontal overflow, then captures a stable
 * viewport screenshot and records its PNG dimensions and sha256 in
 * `capture-report.json`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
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

const SCRIPT_NAME = 'evidence/plan-1204-2048/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1204-2048';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4484;
const BEFORE_ROOT = '.plan/plan-1204-2048-before';
const AFTER_ROOT = '.plan/plan-1204-2048-after';
const BEFORE_COMMIT = '56fc6fbc4a431f4598515e7ac54448d291200dde';
/** Main-reachable baseline the After tree starts from; the patch restores it. */
const AFTER_COMMIT = '56fc6fbc4a431f4598515e7ac54448d291200dde';
const AFTER_PATCH = `${EVIDENCE_DIR}/after-product.patch`;
const BEFORE_TREE_SHA256 =
  'b64757f33eb2b6b3265038c27299b22c12a76faa73292a13fa57c534da3bce9f';
const AFTER_TREE_SHA256 =
  'aae92271f0fe092da53f302434901b13078a1fc5915cc645f93e1b6f3c411ab6';
const TREE_FILE_COUNT = 152;
const BOARD = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
const SEED = '135';
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const EXPECTED_EYEBROW = '2D · 益智 · Phaser 4';
const EXPECTED_TITLE = '合并出 2048';
const EXPECTED_STATUS = '准备开始';
const VIEWPORTS = Object.freeze([
  { name: '1440x1000', width: 1440, height: 1000 },
  { name: '320x640', width: 320, height: 640 },
]);
const DECLARED_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

// Opaque palette values painted by the 2048 scene, as RGB byte triples.
const EXPECTED_COLORS = {
  canvas: [4, 7, 14],
  board: [10, 19, 34],
  empty: [17, 29, 48],
  tile2: [226, 232, 240],
  tile4: [203, 213, 225],
  tile8: [251, 191, 36],
  tile16: [245, 158, 11],
};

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

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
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
  const dir = join(root, 'src', 'games', '2048');
  const scene = stripComments(readSource(root, 'src/games/2048/scene.ts'));
  const view = stripComments(readSource(root, 'src/games/2048/view.ts'));

  if (phase === 'before') {
    check(
      scene.includes("from 'phaser'") && scene.includes('extends Phaser.Scene'),
      `${phase}: ${displayRoot(root)} scene.ts is not the Phaser 2048 scene.`,
    );
    check(
      view.includes("import('../../engine/phaser2d')") &&
        view.includes('createPhaser2DGame'),
      `${phase}: ${displayRoot(root)} view.ts is not the phaser2d 2048 view.`,
    );
    return;
  }

  const files = readdirSync(dir).filter((name) => name.endsWith('.ts'));
  const legacyAdapter = new RegExp(['phaser', '2d|create', 'Phaser', '2DGame'].join(''));
  for (const file of files) {
    const source = stripComments(readFileSync(join(dir, file), 'utf8'));
    check(
      !/(?:from|import|require\()\s*\(?\s*['"]phaser['"]/.test(source),
      `${phase}: ${displayRoot(root)} src/games/2048/${file} still imports Phaser.`,
    );
    check(
      !legacyAdapter.test(source),
      `${phase}: ${displayRoot(root)} src/games/2048/${file} still references the Phaser adapter.`,
    );
  }
  check(
    scene.includes('Canvas2DRuntime'),
    `${phase}: ${displayRoot(root)} scene.ts does not use the Canvas2D runtime.`,
  );
  check(
    view.includes("import('../../engine/canvas2d')") &&
      view.includes("import('./scene')"),
    `${phase}: ${displayRoot(root)} view.ts does not dynamically load Canvas 2D and the scene.`,
  );
}

/** Host commands that materialise one pinned product tree. */
function prepareCommand(phase) {
  const root = phase === 'before' ? BEFORE_ROOT : AFTER_ROOT;
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const base = `  mkdir -p ${root}\n  git archive ${commit} | tar -x -C ${root}`;
  return phase === 'after'
    ? `${base}\n  git apply --directory=${root} ${AFTER_PATCH}`
    : base;
}

/** Validate one prepared tree against its pinned product commit and markers. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree = phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  check(
    existsSync(join(root, 'package.json')),
    `${phase}: missing ${displayRoot(root)}. Prepare it on the host with:\n` +
      prepareCommand(phase),
  );
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === TREE_FILE_COUNT,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${actualCount} files) != expected ${expectedTree} (${TREE_FILE_COUNT} files); ` +
      `remove the stale tree and re-prepare on the host with:\n` +
      prepareCommand(phase),
  );
  assertPhaseMarkers(root, phase);
  return phase === 'after'
    ? { commit, sha256: tree.sha256, fileCount: actualCount, patch: AFTER_PATCH }
    : { commit, sha256: tree.sha256, fileCount: actualCount };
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

    const url =
      `${origin}/#/games/2048?debug=1&board=${BOARD}&seed=${SEED}` +
      '&renderer=canvas';
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="2048-board"] canvas');
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: EXPECTED_TITLE })
      .waitFor();
    await page.getByTestId('status').filter({ hasText: EXPECTED_STATUS }).waitFor();
    await settleCapturePaint(page);

    const probe = await page.evaluate((colors) => {
      const canvas = document.querySelector('[data-testid="2048-board"] canvas');
      if (!(canvas instanceof HTMLCanvasElement)) {
        throw new Error('2048 board canvas not found');
      }
      const context2d = canvas.getContext('2d');
      if (context2d === null) {
        throw new Error('2048 board canvas has no 2D context');
      }
      const { data } = context2d.getImageData(0, 0, canvas.width, canvas.height);
      const counts = Object.fromEntries(
        Object.keys(colors).map((name) => [name, 0]),
      );
      const total = canvas.width * canvas.height;
      for (let index = 0; index < data.length; index += 4) {
        const pixel = [data[index], data[index + 1], data[index + 2]];
        for (const [name, expected] of Object.entries(colors)) {
          if (
            pixel[0] === expected[0] &&
            pixel[1] === expected[1] &&
            pixel[2] === expected[2]
          ) {
            counts[name] += 1;
          }
        }
      }
      const rect = canvas.getBoundingClientRect();
      const overlay = document.querySelector('[data-testid="overlay"]');
      const text = (selector) =>
        (document.querySelector(selector)?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim();
      return {
        hash: window.location.hash,
        title: text('[data-testid="overlay-title"]'),
        status: text('[data-testid="status"]'),
        eyebrow: text('.eyebrow'),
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
        canvas: { width: canvas.width, height: canvas.height, total, count: counts },
      };
    }, EXPECTED_COLORS);

    if (errors.length > 0) {
      throw new Error(
        `2048 ${phase} ${viewport.name} produced console/page errors: ${errors.join('; ')}`,
      );
    }
    const shares = {};
    for (const [name, count] of Object.entries(probe.canvas.count)) {
      shares[name] = count / probe.canvas.total;
    }
    check(
      shares.canvas > 0.01 && shares.board > 0.01 && shares.empty > 0.005,
      `2048 ${phase} ${viewport.name} canvas is missing palette fills: ` +
        JSON.stringify(shares),
    );
    for (const tile of ['tile2', 'tile4', 'tile8', 'tile16']) {
      check(
        probe.canvas.count[tile] >= 500,
        `2048 ${phase} ${viewport.name} is missing ${tile} pixels: ` +
          JSON.stringify(probe.canvas.count[tile]),
      );
    }
    check(
      probe.title === EXPECTED_TITLE && probe.status === EXPECTED_STATUS,
      `2048 ${phase} ${viewport.name} is not in the READY state: ` +
        `${probe.title} / ${probe.status}`,
    );
    check(
      probe.eyebrow === EXPECTED_EYEBROW,
      `2048 ${phase} ${viewport.name} eyebrow "${probe.eyebrow}" != "${EXPECTED_EYEBROW}".`,
    );
    check(
      probe.overlayVisible,
      `2048 ${phase} ${viewport.name} READY overlay is not visible.`,
    );
    check(
      probe.overflow <= 1,
      `2048 ${phase} ${viewport.name} overflows horizontally by ${probe.overflow}px.`,
    );
    check(
      probe.scrollY === 0,
      `2048 ${phase} ${viewport.name} is not at the top of the page (scrollY ${probe.scrollY}).`,
    );
    check(
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
      `2048 ${phase} ${viewport.name} viewport is ${probe.viewport.width}x${probe.viewport.height}.`,
    );
    check(
      probe.canvasRect.width > 0 &&
        probe.canvasRect.height > 0 &&
        probe.canvasRect.y < viewport.height &&
        probe.canvasRect.y + probe.canvasRect.height > 0 &&
        probe.canvasRect.x >= 0 &&
        probe.canvasRect.x + probe.canvasRect.width <= viewport.width + 1,
      `2048 ${phase} ${viewport.name} board canvas is outside the first screen: ` +
        JSON.stringify(probe.canvasRect),
    );

    const file = `${phase}-2048-ready-${viewport.name}.png`;
    await captureScreenshot(page, file, {
      engine: 'chromium',
      outputDir: EVIDENCE_DIR,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, EVIDENCE_DIR, file));
    const size = pngSize(bytes);
    check(
      size.width === viewport.width && size.height === viewport.height,
      `2048 ${phase} ${viewport.name} PNG is ${size.width}x${size.height}, ` +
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
      overlayVisible: probe.overlayVisible,
      scrollY: probe.scrollY,
      overflow: probe.overflow,
      canvasRect: probe.canvasRect,
      canvas: probe.canvas,
      shares,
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

buildTree(beforeRoot, 'before (main 56fc6fbc Phaser)');
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)} + patch Canvas 2D)`);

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
    issue: 1204,
    subtask: 'work0-t0',
    title: '2048 scene and view migrated to the Canvas 2D runtime',
    beforeCommit: beforeTree,
    afterCommit: afterTree,
    scenario: {
      route: '#/games/2048',
      hash:
        `#/games/2048?debug=1&board=${BOARD}&seed=${SEED}&renderer=canvas`,
      board: BOARD,
      seed: SEED,
      state: 'READY',
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      rendererQuery:
        'renderer=canvas is required by the Before Phaser build and ignored by the After Canvas 2D build',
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
