#!/usr/bin/env node
/**
 * Before/After visual evidence for the Snake Canvas 2D migration (Issue #1204
 * work0-t3).
 *
 * The same fixed first-screen READY state, theme, locale and viewport are
 * captured from the `main` baseline (Phaser) and from this branch (Canvas 2D),
 * so the screenshots compare the game while keeping the rules, layout, colors
 * and overlay identical.
 *
 * Both trees are git archives of main-reachable baselines prepared on the host
 * because this container does not mount the linked worktree's git dir. The
 * After tree starts from the main squash commit 812dced8 and applies the
 * in-repo patch `after-product.patch`, which reconstructs the historical PR
 * branch product tree 7ee4c9bb:
 *
 *   mkdir -p .plan/plan-1204-snake-before .plan/plan-1204-snake-after
 *   git archive 56fc6fbc4a431f4598515e7ac54448d291200dde \
 *     | tar -x -C .plan/plan-1204-snake-before
 *   git archive 812dced86986193f8c273239f58b270cad813c0d \
 *     | tar -x -C .plan/plan-1204-snake-after
 *   git apply --directory=.plan/plan-1204-snake-after \
 *     evidence/plan-1204-snake/after-product.patch
 *
 * Then run through the container entry with the pinned After baseline commit:
 *
 *   npm run screenshots:container -- evidence/plan-1204-snake/capture.mjs \
 *     --after-commit 812dced86986193f8c273239f58b270cad813c0d
 *
 * Both trees are built with Vite inside this process and served sequentially.
 * The script writes the PNGs, capture-report.json and checks real canvas
 * pixels after the migration, so a wrong engine or a blank board cannot pass
 * unnoticed.
 */
import { execFileSync, spawn } from 'node:child_process';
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
import { join, resolve } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  createMobileContext,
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

const SCRIPT_NAME = 'evidence/plan-1204-snake/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1204-snake';
const DEFAULT_PREVIEW_PORT = 4488;
const BASELINE_COMMIT = '56fc6fbc4a431f4598515e7ac54448d291200dde';
const BEFORE_ROOT = '.plan/plan-1204-snake-before';
/** Main-reachable baseline the After tree starts from; the patch restores it. */
const AFTER_BASELINE_COMMIT = '812dced86986193f8c273239f58b270cad813c0d';
const AFTER_ROOT = '.plan/plan-1204-snake-after';
const AFTER_PATCH = `${EVIDENCE_DIR}/after-product.patch`;
/** Historical PR-branch commit whose product tree the patch reconstructs. */
const HISTORICAL_AFTER_COMMIT =
  '7ee4c9bb4c88c28ecbb2313ceb545e62a277594c';
const BASELINE_TREE_SHA256 =
  'b64757f33eb2b6b3265038c27299b22c12a76faa73292a13fa57c534da3bce9f';
const AFTER_TREE_SHA256 =
  'b189b1c19e3e1f8997a9db59c75fd70bf1d299035ef1b46d515da548ad7aff51';
const TREE_FILE_COUNT = 152;
const FOOD = '11,10';
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const VIEWPORTS = [
  {
    target: CAPTURE_TARGET_IDS.DESKTOP,
    name: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  },
  {
    target: CAPTURE_TARGET_IDS.MOBILE,
    name: '320x640',
    width: 320,
    height: 640,
    deviceScaleFactor: 2,
    mobile: true,
  },
];
const DECLARED_TARGETS = VIEWPORTS.map((viewport) => viewport.target);

// Opaque palette values painted by the Snake scene, as RGB byte triples.
const EXPECTED_COLORS = {
  canvas: [7, 11, 20],
  board: [11, 21, 38],
  head: [217, 249, 157],
  body: [163, 230, 53],
  fruit: [251, 113, 133],
  leaf: [74, 222, 128],
  eye: [10, 16, 29],
};

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const AFTER_COMMIT = parseCommitFlagValue(process.argv.slice(2));
if (AFTER_COMMIT === null) {
  throw new Error(
    'Pass --after-commit <40-hex sha> naming the pinned After baseline commit.',
  );
}
if (AFTER_COMMIT !== AFTER_BASELINE_COMMIT) {
  throw new Error(
    `--after-commit ${AFTER_COMMIT} does not match the pinned After baseline ` +
      `commit ${AFTER_BASELINE_COMMIT}.`,
  );
}

const NODE_MODULES = join(CAPTURE_REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');

// Resolve the Before/After port pair before any tree check, build, port probe,
// evidence directory write, or preview/browser launch. PREVIEW_PORT=65535 would
// otherwise yield an invalid paired port 65536 after those side effects.
const { port: beforePort, pairedPort: afterPort } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);

function ensureNodeModules(root) {
  const link = join(root, 'node_modules');
  try {
    const stat = lstatSync(link);
    if (!stat.isSymbolicLink()) {
      return;
    }
    if (readlinkSync(link) === NODE_MODULES) {
      return;
    }
    unlinkSync(link);
  } catch {
    // No entry yet: create the symlink below.
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function assertProductTree(root, phase, expectedSha256, commit) {
  const tree = computeProductTreeDigest(root);
  const fileCount = Object.keys(tree.files).length;
  if (tree.sha256 !== expectedSha256 || fileCount !== TREE_FILE_COUNT) {
    throw new Error(
      `${phase}: ${root} product tree digest ${tree.sha256} (${fileCount} files) ` +
        `!= expected ${expectedSha256} (${TREE_FILE_COUNT} files) for ${commit}; ` +
        `re-prepare the tree from the host recipe before capturing.`,
    );
  }
  return { commit, sha256: tree.sha256, fileCount };
}

function getBaselineTree() {
  const root = resolve(CAPTURE_REPO_ROOT, process.env.BEFORE_ROOT ?? BEFORE_ROOT);
  if (!existsSync(join(root, 'package.json'))) {
    throw new Error(
      `Missing baseline tree ${root}. Prepare it on the host with:\n` +
        `  mkdir -p ${BEFORE_ROOT}\n` +
        `  git archive ${BASELINE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
    );
  }
  const provenance = assertProductTree(
    root,
    'before',
    BASELINE_TREE_SHA256,
    BASELINE_COMMIT,
  );
  const scene = readFileSync(join(root, 'src/games/snake/scene.ts'), 'utf8');
  const view = readFileSync(join(root, 'src/games/snake/snake-view.ts'), 'utf8');
  if (!scene.includes("from 'phaser'") || !view.includes('phaser2d')) {
    throw new Error(
      `Baseline tree ${root} is not the Phaser Snake baseline (${BASELINE_COMMIT}).`,
    );
  }
  return { root, provenance };
}

function getAfterTree() {
  const root = resolve(CAPTURE_REPO_ROOT, process.env.AFTER_ROOT ?? AFTER_ROOT);
  if (!existsSync(join(root, 'package.json'))) {
    throw new Error(
      `Missing After tree ${root}. Prepare it on the host with:\n` +
        `  mkdir -p ${AFTER_ROOT}\n` +
        `  git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}\n` +
        `  git apply --directory=${AFTER_ROOT} ${AFTER_PATCH}`,
    );
  }
  const provenance = {
    ...assertProductTree(root, 'after', AFTER_TREE_SHA256, AFTER_COMMIT),
    patch: AFTER_PATCH,
  };
  assertAfterTree(root);
  return { root, provenance };
}

function assertAfterTree(root) {
  const scene = readFileSync(join(root, 'src/games/snake/scene.ts'), 'utf8');
  if (scene.includes("from 'phaser'") || scene.includes('phaser2d')) {
    throw new Error('After tree still imports Phaser in src/games/snake/scene.ts.');
  }
  const view = readFileSync(join(root, 'src/games/snake/snake-view.ts'), 'utf8');
  if (
    !view.includes("import('../../engine/canvas2d')") ||
    !view.includes("import('./scene')") ||
    view.includes('phaser2d')
  ) {
    throw new Error('After tree does not load the Canvas 2D runtime in snake-view.ts.');
  }
  if (scene.includes('POST_RENDER')) {
    throw new Error('After tree still waits for a Phaser post-render event.');
  }
}

function buildTree(root, label) {
  ensureNodeModules(root);
  console.log(`building ${label}: ${root}`);
  execFileSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
}

function startPreview(root, port) {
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
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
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

async function createContext(browser, viewport) {
  const options = {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    colorScheme: SCHEME,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  };
  if (viewport.mobile) {
    return createMobileContext(browser, {
      ...options,
      isMobile: true,
      hasTouch: true,
    });
  }
  return createDesktopContext(browser, options);
}

async function capturePhase(browser, viewport, origin, phase) {
  const context = await createContext(browser, viewport);
  try {
    const page = await context.newPage();
    const url = `${origin}/#/games/snake?debug=1&food=${FOOD}`;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="snake-board"] canvas');
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: '吃掉果实，别撞墙' })
      .waitFor();
    await page
      .locator('[data-testid="snake-game"][data-status="ready"]')
      .waitFor();
    await settleCapturePaint(page);

    const probe = await page.evaluate((colors) => {
      const canvas = document.querySelector(
        '[data-testid="snake-board"] canvas',
      );
      if (!(canvas instanceof HTMLCanvasElement)) {
        throw new Error('snake board canvas not found');
      }
      let canvasProbe = {
        width: canvas.width,
        height: canvas.height,
        context: '2d',
        total: 0,
        count: null,
      };
      const context2d = canvas.getContext('2d');
      if (context2d === null) {
        canvasProbe = {
          width: canvas.width,
          height: canvas.height,
          context: 'webgl-or-other',
          total: 0,
          count: null,
        };
      } else {
        const { data } = context2d.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        );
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
        canvasProbe = {
          width: canvas.width,
          height: canvas.height,
          context: '2d',
          total,
          count: counts,
        };
      }
      const eyebrow = document.querySelector('.eyebrow')?.textContent ?? '';
      return {
        canvas: canvasProbe,
        eyebrow: eyebrow.trim(),
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        title: document.querySelector('[data-testid="overlay-title"]')
          ?.textContent,
        kicker: document.querySelector('[data-testid="overlay-kicker"]')
          ?.textContent,
        status: document
          .querySelector('[data-testid="snake-game"]')
          ?.getAttribute('data-status'),
      };
    }, EXPECTED_COLORS);

    const shares = {};
    if (probe.canvas.count !== null && probe.canvas.total > 0) {
      for (const [name, count] of Object.entries(probe.canvas.count)) {
        shares[name] = count / probe.canvas.total;
      }
    }
    if (phase === 'after') {
      if (probe.canvas.context !== '2d' || probe.canvas.count === null) {
        throw new Error(
          `Snake after ${viewport.name} canvas has no readable 2D context.`,
        );
      }
      if (
        !(shares.canvas > 0.01) ||
        !(shares.board > 0.01) ||
        !(probe.canvas.count.body > 20) ||
        !(probe.canvas.count.head > 20) ||
        !(probe.canvas.count.fruit > 0) ||
        !(probe.canvas.count.leaf > 0) ||
        !(probe.canvas.count.eye > 0)
      ) {
        throw new Error(
          `Snake after ${viewport.name} canvas is missing palette fills: ` +
            JSON.stringify(probe.canvas.count),
        );
      }
    }
    if (probe.eyebrow.includes('Phaser') !== (phase === 'before')) {
      throw new Error(
        `Snake ${phase} ${viewport.name} eyebrow "${probe.eyebrow}" does not match its engine.`,
      );
    }
    if (
      probe.title !== '吃掉果实，别撞墙' ||
      probe.kicker !== 'READY' ||
      probe.status !== 'ready'
    ) {
      throw new Error(
        `Snake ${phase} ${viewport.name} is not in the READY state: ` +
          `${String(probe.title)} / ${String(probe.kicker)} / ${String(probe.status)}`,
      );
    }
    if (probe.overflow > 1) {
      throw new Error(
        `Snake ${phase} ${viewport.name} overflows horizontally by ${probe.overflow}px.`,
      );
    }

    const file = `${phase}-snake-ready-${viewport.name}.png`;
    await captureScreenshot(page, file, {
      engine: 'chromium',
      outputDir: EVIDENCE_DIR,
    });
    const bytes = readFileSync(resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR, file));
    return {
      phase,
      viewport: viewport.name,
      target: viewport.target,
      file: `${EVIDENCE_DIR}/${file}`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      eyebrow: probe.eyebrow,
      canvas: probe.canvas,
      shares,
      overflow: probe.overflow,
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
      records.push(await capturePhase(browser, viewport, origin, phase));
    }
    return records;
  } finally {
    await stopPreview(server);
  }
}

const beforeTree = getBaselineTree();
const afterTree = getAfterTree();
const beforeRoot = beforeTree.root;
const afterRoot = afterTree.root;

buildTree(beforeRoot, 'before (main baseline Phaser)');
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)} + patch Canvas 2D)`);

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
    issue: 1204,
    subtask: 'work0-t3',
    baselineCommit: BASELINE_COMMIT,
    afterCommit: AFTER_COMMIT,
    afterPatch: AFTER_PATCH,
    provenance: {
      before: beforeTree.provenance,
      after: afterTree.provenance,
      historicalAfterCommit: HISTORICAL_AFTER_COMMIT,
    },
    branchEngine: 'canvas2d',
    scenario: {
      route: '#/games/snake',
      food: FOOD,
      debug: true,
      state: 'READY',
      theme: SCHEME,
      locale: LOCALE,
      timezone: TIMEZONE,
      reducedMotion: 'reduce',
    },
    captures: [...before, ...after],
  };
  const reportPath = resolve(
    CAPTURE_REPO_ROOT,
    EVIDENCE_DIR,
    'capture-report.json',
  );
  const tempPath = `${reportPath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(tempPath, reportPath);
  console.log(`wrote ${EVIDENCE_DIR}/capture-report.json`);
} finally {
  await closeCaptureBrowser(browser);
}
