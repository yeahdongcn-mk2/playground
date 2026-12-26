#!/usr/bin/env node
/**
 * Closure evidence for Issue #1208: Before / After READY screenshots for the
 * four Canvas 2D games (2048, Snake, Breakout, Tetris) and the blank example.
 *
 * The contract lives in `scripts/lib/plan-1208-evidence.mjs`: two phases, five
 * scenarios, two viewports and one READY PNG per matrix cell (20 captures).
 *
 *   before: pinned baseline 5161223d12b1bd6397935e350d7e0e2e2285ef32, whose
 *           2D scenes still extend `Phaser.Scene` and whose views load
 *           `engine/phaser2d`;
 *   after:  the closing branch's final product tree, commit
 *           e40920fc0c9f4861fe4c9479eca0218ce712679c, whose scenes draw through
 *           the shared Canvas 2D runtime and no longer ship the Phaser adapter.
 *
 * Both fixed trees are expanded from `git archive` on the host into the
 * gitignored `.plan/` directory because a linked worktree's `.git` file points
 * outside the container mount:
 *
 *   mkdir -p .plan/plan-1208-before .plan/plan-1208-after
 *   git archive 5161223d12b1bd6397935e350d7e0e2e2285ef32 | tar -x -C .plan/plan-1208-before
 *   git archive e40920fc0c9f4861fe4c9479eca0218ce712679c | tar -x -C .plan/plan-1208-after
 *   npm run deps:worktree
 *
 * The Before lockfile still locks Phaser 4.2.1, which the closing branch no
 * longer depends on, so `.plan/plan-1208-before/node_modules` must provide the
 * dependency set of that tree's own lockfile (see README.md). The After tree
 * reuses this checkout's shared `node_modules` link.
 *
 * Run from the repository root inside the fixed capture container:
 *
 *   npm run screenshots:container -- evidence/plan-1208/capture.mjs
 *
 * Each phase is built with Vite plus PWA generation and served on its own
 * local preview port. The scenario is the game's READY state on its fixed
 * debug board/seed (or the blank stage's ready state), dark theme, reduced
 * motion, locale zh-CN, timezone UTC, viewport screenshots at 1440x1000 and
 * 320x640 (both desktop target, DPR 1, scrollY 0). Every capture verifies the
 * READY markers, phase-specific engine eyebrow, a visible painted canvas, no
 * console/page errors, no horizontal overflow and exact PNG dimensions, then
 * writes the atomic report last. The committed report is re-validated through
 * `parseCaptureReport` and `assertEvidenceSha256Manifest` before it is written.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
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
  parsePreviewPortPair,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  BEFORE_BASELINE_COMMIT,
  EVIDENCE_MATRIX,
  PLAN_1208_CAPTURE_SCRIPT,
  PLAN_1208_EVIDENCE_DIR,
  PLAN_1208_ISSUE,
  SCENARIO_CONTRACT,
  SCENARIO_ROUTES,
  SCENARIO_VIEWPORTS,
  assertEvidenceSha256Manifest,
  parseCaptureReport,
} from '../../scripts/lib/plan-1208-evidence.mjs';

const SCRIPT_NAME = PLAN_1208_CAPTURE_SCRIPT;
const EVIDENCE_DIR = PLAN_1208_EVIDENCE_DIR;
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4496;
const BEFORE_ROOT = process.env.BEFORE_ROOT ?? '.plan/plan-1208-before';
const AFTER_ROOT = process.env.AFTER_ROOT ?? '.plan/plan-1208-after';
const BEFORE_COMMIT = BEFORE_BASELINE_COMMIT;
const AFTER_COMMIT = 'e40920fc0c9f4861fe4c9479eca0218ce712679c';
const BEFORE_TREE_SHA256 =
  'c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e';
const AFTER_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 151;
const REPORT_TITLE =
  'Closure evidence for #1203-#1207 Canvas 2D migrations (four games and blank)';
const SCHEME = SCENARIO_CONTRACT.theme;
const REDUCED_MOTION = SCENARIO_CONTRACT.reducedMotion;
const LOCALE = SCENARIO_CONTRACT.locale;
const TIMEZONE = SCENARIO_CONTRACT.timezone;
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

const BOARD_2048 = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
const EMPTY_TETRIS_ROW = '.'.repeat(10);
const BOARD_TETRIS = [
  ...Array.from({ length: 17 }, () => EMPTY_TETRIS_ROW),
  '.LL....JJ.',
  '.LLSSZZJJ.',
  'IIIISSZZOO',
].join('/');

/**
 * Deterministic READY scenario for every contract scene. The debug query is
 * appended to the contract route and ignored by both phases' unknown keys; the
 * legacy `renderer=canvas` on 2048 / Breakout keeps the Before Phaser canvas
 * readable without changing the After Canvas 2D build.
 */
const SCENE_CONFIG = Object.freeze({
  '2048': Object.freeze({
    query: `?debug=1&board=${BOARD_2048}&seed=135&renderer=canvas`,
    readySelector: '[data-testid="2048-game"][data-status="ready"]',
    canvasSelector: '[data-testid="2048-board"] canvas',
    overlayTitle: '合并出 2048',
    overlayKicker: 'READY',
    statusSelector: '[data-testid="status"]',
    statusText: '准备开始',
    eyebrow: Object.freeze({
      before: '2D · 益智 · Phaser 4',
      after: '2D · 益智 · Canvas 2D',
    }),
  }),
  snake: Object.freeze({
    query: '?debug=1&food=11,10',
    readySelector: '[data-testid="snake-game"][data-status="ready"]',
    canvasSelector: '[data-testid="snake-board"] canvas',
    overlayTitle: '吃掉果实，别撞墙',
    overlayKicker: 'READY',
    statusSelector: null,
    statusText: null,
    eyebrow: Object.freeze({
      before: '2D · 街机 · Phaser 4',
      after: '2D · 街机 · Canvas 2D',
    }),
  }),
  breakout: Object.freeze({
    query: '?debug=1&seed=7&renderer=canvas',
    readySelector: '[data-testid="breakout-game"][data-status="ready"]',
    canvasSelector: '[data-testid="breakout-board"] canvas',
    overlayTitle: '击碎整面砖墙',
    overlayKicker: 'READY',
    statusSelector: '[data-testid="status"]',
    statusText: '待开始',
    eyebrow: Object.freeze({
      before: '2D · 街机 · Phaser 4',
      after: '2D · 街机 · Canvas 2D',
    }),
  }),
  tetris: Object.freeze({
    query: `?debug=1&seed=135&piece=T&board=${BOARD_TETRIS}`,
    readySelector: '[data-testid="tetris-game"][data-status="ready"]',
    canvasSelector: '[data-testid="tetris-board"] canvas',
    overlayTitle: '堆出你的最高分',
    overlayKicker: 'READY',
    statusSelector: '[data-testid="status"]',
    statusText: '待开始',
    eyebrow: Object.freeze({
      before: '2D · 街机 · Phaser 4',
      after: '2D · 街机 · Canvas 2D',
    }),
  }),
  blank: Object.freeze({
    query: '',
    readySelector: '[data-testid="blank-stage"][data-state="ready"]',
    canvasSelector: '[data-testid="blank-stage"] canvas',
    overlayTitle: null,
    overlayKicker: null,
    statusSelector: '[data-testid="game-status"]',
    statusText: '资源就绪 · 画布可交互',
    loadingSelector: '[data-testid="blank-loading"]',
    eyebrow: Object.freeze({
      before: '2D · 框架演示',
      after: '2D · 框架演示',
    }),
  }),
});

const SCENE_SOURCES = Object.freeze({
  '2048': Object.freeze({
    view: 'src/games/2048/view.ts',
    scene: 'src/games/2048/scene.ts',
  }),
  snake: Object.freeze({
    view: 'src/games/snake/snake-view.ts',
    scene: 'src/games/snake/scene.ts',
  }),
  breakout: Object.freeze({
    view: 'src/games/breakout/view.ts',
    scene: 'src/games/breakout/scene.ts',
  }),
  tetris: Object.freeze({
    view: 'src/games/tetris/tetris-view.ts',
    scene: 'src/games/tetris/scene.ts',
  }),
  blank: Object.freeze({
    view: 'src/games/blank/view.ts',
    scene: 'src/games/blank/scene.ts',
  }),
});

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const NODE_MODULES = join(CAPTURE_REPO_ROOT, 'node_modules');

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  const relativePath = relative(CAPTURE_REPO_ROOT, root);
  return relativePath === '' ? '.' : relativePath.split(sep).join('/');
}

function readSource(root, relativePath) {
  return readFileSync(join(root, relativePath), 'utf8');
}

function assertPhaseMarkers(root, phase) {
  const phaserAdapter = join(root, 'src/engine/phaser2d.ts');
  const canvasRuntime = join(root, 'src/engine/canvas2d.ts');
  if (phase === 'before') {
    check(
      existsSync(phaserAdapter),
      `before: ${displayRoot(root)} is missing the Phaser 2D adapter.`,
    );
    check(
      !existsSync(canvasRuntime),
      `before: ${displayRoot(root)} already contains the Canvas 2D runtime.`,
    );
  } else {
    check(
      !existsSync(phaserAdapter),
      `after: ${displayRoot(root)} still contains the legacy Phaser adapter.`,
    );
    check(
      existsSync(canvasRuntime),
      `after: ${displayRoot(root)} is missing the Canvas 2D runtime.`,
    );
  }
  for (const scene of EVIDENCE_MATRIX.map((entry) => entry.scene)) {
    const sources = SCENE_SOURCES[scene];
    const view = readSource(root, sources.view);
    const sceneSource = readSource(root, sources.scene);
    if (phase === 'before') {
      check(
        view.includes("import('../../engine/phaser2d')") &&
          !view.includes("import('../../engine/canvas2d')"),
        `before: ${displayRoot(root)} ${sources.view} is not the Phaser view.`,
      );
      check(
        /extends Phaser\.Scene/.test(sceneSource),
        `before: ${displayRoot(root)} ${sources.scene} is not a Phaser scene.`,
      );
    } else {
      check(
        view.includes("import('../../engine/canvas2d')") &&
          !view.includes("import('../../engine/phaser2d')"),
        `after: ${displayRoot(root)} ${sources.view} is not the Canvas 2D view.`,
      );
      check(
        sceneSource.includes('Canvas2DRuntime') &&
          !/extends Phaser\.Scene/.test(sceneSource),
        `after: ${displayRoot(root)} ${sources.scene} is not a Canvas 2D scene.`,
      );
    }
  }
}

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  const expectedCount =
    phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  check(
    existsSync(join(root, 'package.json')),
    `${phase}: missing ${displayRoot(root)}. Prepare it on the host with:\n` +
      `  mkdir -p ${displayRoot(root)}\n` +
      `  git archive ${commit} | tar -x -C ${displayRoot(root)}`,
  );
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree is ` +
      `${tree.sha256} (${String(actualCount)} files), expected ` +
      `${expectedTree} (${String(expectedCount)} files). Remove the stale ` +
      `tree and re-extract "git archive ${commit} | tar -x -C ` +
      `${displayRoot(root)}".`,
  );
  assertPhaseMarkers(root, phase);
  return { commit, sha256: tree.sha256, fileCount: actualCount };
}

/**
 * Give one prepared product tree a working `node_modules`.
 *
 * The After tree has the same lockfile as this checkout, so it links the shared
 * worktree dependencies. The Before tree still locks Phaser 4.2.1, which the
 * closing branch removed, so it must already carry the dependency set of its
 * own lockfile (see README.md); silently linking the After dependencies would
 * fail later inside Vite with a misleading missing-module error.
 */
function prepareDependencies(root, phase) {
  const link = join(root, 'node_modules');
  const treeVite = join(link, 'vite', 'bin', 'vite.js');
  const hasTreeDependencies = existsSync(treeVite);
  if (!hasTreeDependencies) {
    let stat = null;
    try {
      stat = lstatSync(link);
    } catch {
      // No node_modules entry yet; link the shared tree below.
    }
    if (stat !== null) {
      check(
        stat.isSymbolicLink(),
        `${displayRoot(root)}/node_modules is a real directory without Vite; ` +
          'remove it and let the capture link the matching dependency set.',
      );
      unlinkSync(link);
    }
    check(
      existsSync(join(NODE_MODULES, 'vite', 'bin', 'vite.js')),
      `Missing ${displayRoot(NODE_MODULES)}; run npm run deps:worktree first.`,
    );
    symlinkSync(NODE_MODULES, link, 'dir');
  }
  if (phase === 'before') {
    check(
      existsSync(join(link, 'phaser', 'package.json')),
      `before: ${displayRoot(root)}/node_modules lacks Phaser 4.2.1 from its ` +
        'lockfile. Point it at the dependency set for ' +
        `${displayRoot(root)}/package-lock.json (see README.md); the After ` +
        "worktree's node_modules no longer installs Phaser.",
    );
  }
}

function buildTree(root, label) {
  const viteEntry = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(process.execPath, [viteEntry, 'build'], {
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
      join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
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

function expectedHash(scene) {
  return `${SCENARIO_ROUTES[scene]}${SCENE_CONFIG[scene].query}`;
}

function readPageState(page, config) {
  return page.evaluate(
    ({
      canvasSelector,
      hasOverlay,
      hasLoading,
      loadingSelector,
      statusSelector,
    }) => {
      const text = (selector) => {
        if (selector === null) {
          return null;
        }
        const element = document.querySelector(selector);
        return element === null
          ? null
          : (element.textContent ?? '').replace(/\s+/g, ' ').trim();
      };
      const canvas = document.querySelector(canvasSelector);
      let canvasState = null;
      if (canvas instanceof HTMLCanvasElement) {
        const rect = canvas.getBoundingClientRect();
        canvasState = {
          width: canvas.width,
          height: canvas.height,
          clientWidth: canvas.clientWidth,
          clientHeight: canvas.clientHeight,
          rect: {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          },
        };
      }
      const overlay = hasOverlay
        ? document.querySelector('[data-testid="overlay"]')
        : null;
      const loading = hasLoading
        ? document.querySelector(loadingSelector)
        : null;
      const root = document.documentElement;
      return {
        hash: window.location.hash,
        documentTitle: document.title,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scrollY: window.scrollY,
        scrollWidth: Math.max(
          root.scrollWidth,
          document.body?.scrollWidth ?? 0,
        ),
        clientWidth: Math.max(
          root.clientWidth,
          document.body?.clientWidth ?? 0,
        ),
        overlayTitle: text('[data-testid="overlay-title"]'),
        overlayKicker: text('[data-testid="overlay-kicker"]'),
        overlayVisible: hasOverlay
          ? overlay !== null &&
            !overlay.hasAttribute('hidden') &&
            getComputedStyle(overlay).display !== 'none'
          : null,
        loadingHidden: hasLoading
          ? loading !== null &&
            (loading.hasAttribute('hidden') ||
              getComputedStyle(loading).display === 'none')
          : null,
        statusText: text(statusSelector),
        eyebrow: text('.eyebrow'),
        canvas: canvasState,
      };
    },
    {
      canvasSelector: config.canvasSelector,
      hasOverlay: config.overlayTitle !== null,
      hasLoading: config.loadingSelector !== undefined,
      loadingSelector: config.loadingSelector ?? null,
      statusSelector: config.statusSelector,
    },
  );
}

function assertPageState(entry, config, state, errors) {
  const where = `${entry.phase} ${entry.scene} ${entry.viewport}`;
  check(errors.length === 0, `${where}: page errors ${errors.join(' | ')}`);
  check(
    state.hash === expectedHash(entry.scene),
    `${where}: hash is ${JSON.stringify(state.hash)}, expected ` +
      `${JSON.stringify(expectedHash(entry.scene))}.`,
  );
  check(
    state.documentTitle.includes('Playground Arcade'),
    `${where}: document title is ${JSON.stringify(state.documentTitle)}.`,
  );
  check(
    state.viewport.width === entry.width &&
      state.viewport.height === entry.height,
    `${where}: viewport is ${String(state.viewport.width)}x` +
      `${String(state.viewport.height)}.`,
  );
  check(
    state.scrollY === 0,
    `${where}: expected the page top, scrollY=${String(state.scrollY)}.`,
  );
  check(
    state.scrollWidth <= state.clientWidth + 1,
    `${where}: horizontal scroll ${String(state.scrollWidth)} > ` +
      `${String(state.clientWidth)}.`,
  );
  check(
    state.eyebrow === config.eyebrow[entry.phase],
    `${where}: eyebrow is ${JSON.stringify(state.eyebrow)}, expected ` +
      `${JSON.stringify(config.eyebrow[entry.phase])}.`,
  );
  check(
    state.canvas !== null,
    `${where}: missing the game canvas (${config.canvasSelector}).`,
  );
  check(
    state.canvas.width > 0 &&
      state.canvas.height > 0 &&
      state.canvas.clientWidth > 0 &&
      state.canvas.clientHeight > 0,
    `${where}: canvas has no painted size ` +
      `${String(state.canvas.width)}x${String(state.canvas.height)} / ` +
      `${String(state.canvas.clientWidth)}x${String(state.canvas.clientHeight)}.`,
  );
  const rect = state.canvas.rect;
  check(
    rect.width > 0 &&
      rect.height > 0 &&
      rect.x < entry.width &&
      rect.x + rect.width > 0 &&
      rect.y < entry.height &&
      rect.y + rect.height > 0,
    `${where}: canvas is outside the viewport: ${JSON.stringify(rect)}.`,
  );
  if (config.overlayTitle !== null) {
    check(
      state.overlayTitle === config.overlayTitle,
      `${where}: overlay title is ${JSON.stringify(state.overlayTitle)}, ` +
        `expected ${JSON.stringify(config.overlayTitle)}.`,
    );
    check(
      state.overlayKicker === config.overlayKicker,
      `${where}: overlay kicker is ${JSON.stringify(state.overlayKicker)}, ` +
        `expected ${JSON.stringify(config.overlayKicker)}.`,
    );
    check(
      state.overlayVisible === true,
      `${where}: READY overlay is not visible.`,
    );
  }
  if (config.loadingSelector !== undefined) {
    check(
      state.loadingHidden === true,
      `${where}: loading overlay is still visible.`,
    );
  }
  if (config.statusText !== null) {
    check(
      state.statusText === config.statusText,
      `${where}: status is ${JSON.stringify(state.statusText)}, expected ` +
        `${JSON.stringify(config.statusText)}.`,
    );
  }
}

async function captureEntry(browser, entry, origin) {
  const config = SCENE_CONFIG[entry.scene];
  const context = await createDesktopContext(browser, {
    viewport: { width: entry.width, height: entry.height },
    deviceScaleFactor: entry.deviceScaleFactor,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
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

    const url = `${origin}/${expectedHash(entry.scene)}`;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector(config.readySelector, { timeout: 20_000 });
    await page.waitForSelector(config.canvasSelector, { timeout: 20_000 });
    if (config.overlayTitle !== null) {
      await page
        .getByTestId('overlay-title')
        .filter({ hasText: config.overlayTitle })
        .waitFor({ timeout: 20_000 });
    }
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts.ready;
    });
    await settleCapturePaint(page);

    const state = await readPageState(page, config);
    assertPageState(entry, config, state, errors);

    const basename = `${entry.phase}-${entry.scene}-ready-${entry.viewport}.png`;
    check(
      entry.file === `${EVIDENCE_DIR}/${basename}`,
      `${entry.phase} ${entry.scene} ${entry.viewport}: file ${entry.file} ` +
        `does not match the contract name ${basename}.`,
    );
    await captureScreenshot(page, basename, {
      engine: 'chromium',
      outputDir: EVIDENCE_DIR,
      fullPage: false,
      colorScheme: SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    const bytes = readFileSync(resolve(CAPTURE_REPO_ROOT, entry.file));
    const size = pngSize(bytes);
    check(
      size.width === entry.width && size.height === entry.height,
      `${entry.file}: PNG is ${String(size.width)}x${String(size.height)}, ` +
        `expected ${String(entry.width)}x${String(entry.height)}.`,
    );
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return {
      phase: entry.phase,
      scene: entry.scene,
      viewport: entry.viewport,
      target: entry.target,
      file: entry.file,
      width: size.width,
      height: size.height,
      sha256,
      bytes: bytes.length,
      route: entry.route,
      hash: state.hash,
      state: SCENARIO_CONTRACT.state,
      documentTitle: state.documentTitle,
      overlayTitle: state.overlayTitle,
      overlayKicker: state.overlayKicker,
      statusText: state.statusText,
      eyebrow: state.eyebrow,
      scrollY: state.scrollY,
      scrollWidth: state.scrollWidth,
      clientWidth: state.clientWidth,
      canvas: {
        width: state.canvas.width,
        height: state.canvas.height,
        clientWidth: state.canvas.clientWidth,
        clientHeight: state.canvas.clientHeight,
        rect: state.canvas.rect,
      },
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
    for (const entry of EVIDENCE_MATRIX.filter(
      (item) => item.phase === phase,
    )) {
      const capture = await captureEntry(browser, entry, origin);
      console.log(
        `captured ${capture.file} (${String(capture.bytes)} B, ` +
          `${capture.sha256})`,
      );
      records.push(capture);
    }
    return records;
  } finally {
    await stopPreview(server);
  }
}

function reportEnvironment() {
  return {
    source: process.env.CAPTURE_CONTAINER === '1' ? 'container' : 'host',
    target: process.env.CAPTURE_TARGET ?? 'desktop',
    dpr: process.env.CAPTURE_TARGET_DPR ?? '1',
    platform: process.env.CAPTURE_PLATFORM ?? 'unavailable',
    imageTag: process.env.CAPTURE_IMAGE_TAG ?? 'unavailable',
    imageDigest: process.env.CAPTURE_IMAGE_DIGEST ?? 'unavailable',
  };
}

// Resolve and validate the paired preview ports before any tree preparation,
// dependency linking, build or preview side effect: an overflowing pair
// (PREVIEW_PORT=65535 -> 65536) must fail before touching `.plan` trees.
const { port: beforePort, pairedPort: afterPort } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);

const beforeRoot = resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(CAPTURE_REPO_ROOT, AFTER_ROOT);
const beforePin = prepareRoot(beforeRoot, 'before');
const afterPin = prepareRoot(afterRoot, 'after');
prepareDependencies(beforeRoot, 'before');
prepareDependencies(afterRoot, 'after');

buildTree(beforeRoot, `before (${BEFORE_COMMIT.slice(0, 8)} Phaser)`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)} Canvas 2D)`);

await assertPortAvailable(beforePort, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(afterPort, '127.0.0.1', { serverName: 'preview' });

mkdirSync(resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, beforePort, 'before');
  const after = await captureTree(browser, afterRoot, afterPort, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const report = {
    script: SCRIPT_NAME,
    issue: PLAN_1208_ISSUE,
    subtask: 't0',
    title: REPORT_TITLE,
    beforeCommit: beforePin,
    afterCommit: afterPin,
    scenario: {
      state: SCENARIO_CONTRACT.state,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: SCENARIO_CONTRACT.deviceScaleFactor,
      viewports: SCENARIO_VIEWPORTS,
      routes: SCENARIO_ROUTES,
      hashes: Object.fromEntries(
        Object.keys(SCENE_CONFIG).map((scene) => [scene, expectedHash(scene)]),
      ),
      engine: 'chromium',
      screenshot: 'viewport, scrollY 0, DPR 1',
    },
    environment: reportEnvironment(),
    captures: [...before, ...after],
  };
  const parsed = parseCaptureReport(report, {
    source: `${EVIDENCE_DIR}/${REPORT_NAME}`,
    expectedAfterCommit: AFTER_COMMIT,
  });
  const actualHashes = Object.fromEntries(
    report.captures.map((capture) => [capture.file, capture.sha256]),
  );
  assertEvidenceSha256Manifest(parsed, actualHashes, {
    source: `${EVIDENCE_DIR}/${REPORT_NAME}`,
    expectedAfterCommit: AFTER_COMMIT,
  });
  const reportPath = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR, REPORT_NAME);
  const tempPath = `${reportPath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(tempPath, reportPath);
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
