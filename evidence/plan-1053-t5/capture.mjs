#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1053 work0-t5 ("幽灵链接路由").
 *
 * A `#/games/zhen-sha?ghost=<code>` link with a corrupt code must be explained
 * beside the game instead of silently ignored. Before is the product commit of
 * `origin/main` (`a8986d5e…`) that this work item starts from; After is the
 * same main-reachable baseline plus the in-repo patch
 * `evidence/plan-1053-t5/after-product.patch`, which reconstructs the
 * historical PR branch product commit d7fc7268. Both phases are built from
 * their own fixed source trees and previewed from `dist/` in the fixed
 * Playwright container.
 *
 * The captured route is `#/games/zhen-sha?debug=1&ghost=not-a-ghost-code`.
 * `?debug=1` pins the duel's frame loop so the canvas is identical in both
 * builds; it also proves the ghost route leaves `?debug=` alone. The Before
 * page shows the game with no notice, the After page shows the same game with
 * the polite ghost notice above it.
 *
 * Prepare the baseline tree on the host first (the container cannot run git
 * against this worktree's `.git` file):
 *
 *   mkdir -p .plan/plan-1053-t5-before .plan/plan-1053-t5-after
 *   git archive a8986d5e655649961e290e0fbe4beae8a82d4cf7 \
 *     | tar -x -C .plan/plan-1053-t5-before
 *   git archive a8986d5e655649961e290e0fbe4beae8a82d4cf7 \
 *     | tar -x -C .plan/plan-1053-t5-after
 *   git apply --unidiff-zero --directory=.plan/plan-1053-t5-after \
 *     evidence/plan-1053-t5/after-product.patch
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1053-t5/capture.mjs
 *
 * The script validates both trees for their expected source markers before
 * building, so a drifted archive fails instead of being labelled with the
 * wrong commit. It writes every PNG as `<name>.png.tmp` and renames only after
 * all assertions pass, so a failed run cannot replace committed evidence.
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
import { fileURLToPath } from 'node:url';
import {
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
} from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  CHROMIUM_ENGINE,
  assertAllDeclaredCaptureTargets,
  closeCaptureBrowser,
  createDesktopContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPortPair,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1053-t5/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1053-t5';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4362;
const BEFORE_ROOT = '.plan/plan-1053-t5-before';
const AFTER_ROOT = '.plan/plan-1053-t5-after';
/** Product commit on `origin/main` before this work item. */
const BASELINE_COMMIT = 'a8986d5e655649961e290e0fbe4beae8a82d4cf7';
const BASELINE_SHORT = 'a8986d5e';
/** Reconstructs the historical After product tree from the baseline. */
const AFTER_COMMIT = BASELINE_COMMIT;
const AFTER_PATCH = 'evidence/plan-1053-t5/after-product.patch';
const AFTER_PATCH_SHA256 =
  'a78008817cf14ae5cddb769c75348097dabec7c7fedb9c097d5ba32d4b0a5f7e';
const BEFORE_TREE_SHA256 =
  '1dc29025200546a1b402df939852f2c7ecb4737d4458185c3de5937322c0a809';
const AFTER_TREE_SHA256 =
  'c0eb021dc8bf8087fe621499796944ffeebb49b206081501da031ea72065d301';
/** A present but undecodable ghost code; the route reports malformed-code. */
const INVALID_GHOST_CODE = 'not-a-ghost-code';
const GHOST_HASH = `#/games/zhen-sha?debug=1&ghost=${INVALID_GHOST_CODE}`;
const GHOST_NOTICE_TEXT = '幽灵链接不可用幽灵记录已损坏，本局未加载幽灵。';
const GAME_MARKER = '[data-testid="zhen-sha-game"]';
const SETTLE_MS = 300;

const VIEWPORTS = Object.freeze([
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
]);

const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

/** Pin the baseline tree's source, so a drifted archive fails here. */
function assertBeforeTree(root) {
  const app = readFileSync(join(root, 'src', 'app', 'app.ts'), 'utf8');
  if (app.includes('ghost-start')) {
    throw new Error(
      `before tree ${root} already imports ghost-start; expected the ${BASELINE_SHORT} baseline`,
    );
  }
  if (existsSync(join(root, 'src', 'games', 'ghost-start.ts'))) {
    throw new Error(
      `before tree ${root} already contains src/games/ghost-start.ts; ` +
        `expected the ${BASELINE_SHORT} baseline`,
    );
  }
}

/** Pin the After tree's source, so the evidence describes the route change. */
function assertAfterTree(root) {
  const app = readFileSync(join(root, 'src', 'app', 'app.ts'), 'utf8');
  if (!app.includes('parseGhostRoute') || !app.includes('ghost-notice')) {
    throw new Error(
      `after tree ${root} does not contain the ghost route wiring; ` +
        'check out the After product commit before capturing',
    );
  }
  if (!existsSync(join(root, 'src', 'games', 'ghost-start.ts'))) {
    throw new Error(
      `after tree ${root} is missing src/games/ghost-start.ts`,
    );
  }
}

/** Point the baseline tree at this checkout's node_modules (same lockfile). */
function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  const target = join(REPO_ROOT, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (!stats.isSymbolicLink()) {
      return;
    }
    if (readlinkSync(link) === target) {
      return;
    }
    unlinkSync(link);
  } catch {
    // Missing link: create it below.
  }
  symlinkSync(target, link, 'dir');
}

function prepareRoot(root, phase) {
  if (!existsSync(join(root, 'package.json'))) {
    const rootName = phase === 'before' ? BEFORE_ROOT : AFTER_ROOT;
    const patchStep =
      phase === 'after'
        ? `\n  git apply --unidiff-zero --directory=${rootName} ${AFTER_PATCH}`
        : '';
    throw new Error(
      `${phase === 'before' ? 'Before' : 'After'} worktree ${root} is missing. ` +
        `Prepare the fixed task tree first:\n` +
        `  mkdir -p ${rootName}\n` +
        `  git archive ${BASELINE_COMMIT} | tar -x -C ${rootName}` +
        patchStep,
    );
  }
  linkSharedDependencies(root);
}

/** Verify one fixed product tree against its pinned digest and source markers. */
function assertFixedTree(root, phase) {
  const expected =
    phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  const actual = computeProductTreeDigest(root).sha256;
  if (actual !== expected) {
    throw new Error(
      `${phase} tree ${root} product tree digest ${actual} != expected ${expected}; ` +
        (phase === 'after'
          ? `apply ${AFTER_PATCH} to the ${BASELINE_SHORT} archive.`
          : `re-extract the ${BASELINE_SHORT} archive.`),
    );
  }
  if (phase === 'before') {
    assertBeforeTree(root);
  } else {
    assertAfterTree(root);
  }
}

function buildTree(root, label) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree.`);
  }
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

async function stopServer(child) {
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

/** Read the page state every capture asserts, from inside the page. */
function readState(page) {
  return page.evaluate(() => {
    const notice = document.querySelector('[data-testid="ghost-notice"]');
    const box = notice?.getBoundingClientRect() ?? null;
    return {
      title: document.title,
      h1: document.querySelector('#view h1')?.textContent ?? null,
      h1Count: document.querySelectorAll('#view h1').length,
      ghostNoticeCount: document.querySelectorAll(
        '[data-testid="ghost-notice"]',
      ).length,
      ghostNotice:
        notice === null
          ? null
          : {
              tag: notice.tagName,
              role: notice.getAttribute('role'),
              text: notice.textContent,
              insideGameMount:
                notice.closest('.game-mount') !== null,
              box:
                box === null
                  ? null
                  : {
                      x: box.x,
                      y: box.y,
                      width: box.width,
                      height: box.height,
                      right: box.right,
                      bottom: box.bottom,
                    },
            },
      debugSeam:
        typeof window.__playground?.gameId === 'string'
          ? window.__playground.gameId
          : null,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      colorSchemeDark: window.matchMedia('(prefers-color-scheme: dark)')
        .matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  });
}

async function capture(browser, origin, phase, viewport) {
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    screen: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  });
  const pageErrors = [];
  const name = `${phase}-invalid-ghost-${viewport.label}.png`;
  const path = join(EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.goto(`${origin}/${GHOST_HASH}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(GAME_MARKER, { timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(SETTLE_MS);
    const state = await readState(page);

    const bytes = await page.screenshot({
      path: tempPath,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    return {
      name,
      path,
      tempPath,
      phase,
      viewport,
      url: `${origin}/${GHOST_HASH}`,
      state,
      pageErrors,
      png: {
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
      },
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // The screenshot may not have been written yet.
    }
    throw error;
  } finally {
    await context.close().catch(() => {});
  }
}

/** Assert the state every screenshot shares in both phases. */
function assertCommon(record) {
  const { name, state, viewport } = record;
  if (record.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (!state.colorSchemeDark) {
    throw new Error(`${name}: the dark colour scheme was not applied`);
  }
  if (state.scrollY !== 0) {
    throw new Error(`${name}: expected scrollY 0, got ${state.scrollY}`);
  }
  if (state.h1Count !== 1 || !state.h1?.includes('镇煞')) {
    throw new Error(
      `${name}: expected the one Zhen Sha h1, got ${JSON.stringify(state.h1)}`,
    );
  }
  if (state.title !== '镇煞 · Playground Arcade') {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.debugSeam !== 'zhen-sha') {
    throw new Error(
      `${name}: ?debug=1 no longer installs the Zhen Sha seam ` +
        `(got ${JSON.stringify(state.debugSeam)})`,
    );
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${name}: the page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  if (record.png.width !== viewport.width || record.png.height !== viewport.height) {
    throw new Error(
      `${name}: PNG ${record.png.width}x${record.png.height} does not match ` +
        `viewport ${viewport.label}`,
    );
  }
}

/** Assert the phase-specific ghost notice presence and copy. */
function assertGhostNotice(record) {
  const { name, phase, state, viewport } = record;
  if (phase === 'before') {
    if (state.ghostNoticeCount !== 0) {
      throw new Error(
        `${name}: the baseline must ignore ?ghost=, ` +
          `got ${state.ghostNoticeCount} ghost notices`,
      );
    }
    return;
  }

  if (state.ghostNoticeCount !== 1) {
    throw new Error(
      `${name}: expected exactly one ghost notice, got ${state.ghostNoticeCount}`,
    );
  }
  const notice = state.ghostNotice;
  if (notice === null || notice.tag !== 'P' || notice.role !== 'status') {
    throw new Error(
      `${name}: expected a polite <p role="status"> notice, got ` +
        `${JSON.stringify(notice)}`,
    );
  }
  if (notice.text !== GHOST_NOTICE_TEXT) {
    throw new Error(
      `${name}: unexpected notice copy ${JSON.stringify(notice.text)}`,
    );
  }
  if (notice.insideGameMount) {
    throw new Error(`${name}: the notice must sit outside the game mount`);
  }
  const box = notice.box;
  if (box === null || box.width <= 0 || box.height <= 0) {
    throw new Error(`${name}: the notice has an empty box ${JSON.stringify(box)}`);
  }
  if (box.x < -0.5 || box.y < -0.5) {
    throw new Error(`${name}: the notice starts outside the viewport ${JSON.stringify(box)}`);
  }
  if (box.right > viewport.width + 0.5 || box.bottom > viewport.height + 0.5) {
    throw new Error(
      `${name}: the notice is clipped by the ${viewport.label} viewport ` +
        `${JSON.stringify(box)}`,
    );
  }
}

function assertRecord(record) {
  assertCommon(record);
  assertGhostNotice(record);
}

export async function capturePhase(browser, origin, phase, options = {}) {
  const {
    capture: captureOne = capture,
    assertRecord: assertOne = assertRecord,
    unlink = unlinkSync,
    log = console,
  } = options;
  const records = [];
  const tempPaths = [];
  try {
    for (const viewport of VIEWPORTS) {
      const record = await captureOne(browser, origin, phase, viewport);
      tempPaths.push(record.tempPath);
      assertOne(record);
      records.push(record);
      log.log(
        JSON.stringify({
          name: record.name,
          phase,
          viewport: viewport.label,
          png: record.png,
          sha256: record.sha256,
          ghostNotice: record.state.ghostNotice,
        }),
      );
    }
    return records;
  } catch (error) {
    // Nothing from this phase is handed back on failure, so remove every
    // `.png.tmp` it produced. The caller has no temp path for these records,
    // including one whose assertion failed before it joined `records`.
    for (const tempPath of tempPaths) {
      try {
        unlink(tempPath);
      } catch {
        // Best-effort: cleanup must never mask the capture or assertion error.
      }
    }
    throw error;
  }
}

/**
 * Run both phases against the fixed archive roots and publish the evidence.
 *
 * Dependencies are injectable so the guard suite can assert the failure-path
 * cleanup and teardown contract without launching Vite or Chromium.
 */
export async function runCapture(options = {}) {
  const {
    repoRoot = REPO_ROOT,
    env = process.env,
    engine = CHROMIUM_ENGINE,
    beforeRoot: beforeRootOption,
    afterRoot: afterRootOption,
    prepareRoot: prepareTree = prepareRoot,
    assertFixedTree: assertTree = assertFixedTree,
    buildTree: build = buildTree,
    startPreview: start = startPreview,
    stopServer: stop = stopServer,
    assertPort = assertPortAvailable,
    waitForPreview = waitForPreviewServer,
    launchBrowser = launchCaptureBrowser,
    closeBrowser = closeCaptureBrowser,
    capture: captureRuns = capturePhase,
    assertTargets = assertAllDeclaredCaptureTargets,
    mkdir = mkdirSync,
    rename = renameSync,
    unlink = unlinkSync,
    writeFile = writeFileSync,
    log = console,
  } = options;

  if (engine !== CHROMIUM_ENGINE) {
    throw new Error(
      `${SCRIPT_NAME} is a Chromium-only evidence capture; its committed PNGs ` +
        'and desktop target fingerprint must stay a Chromium capture.',
    );
  }

  const { port: afterPort, pairedPort: beforePort } = parsePreviewPortPair(
    env.PREVIEW_PORT,
    DEFAULT_PREVIEW_PORT,
  );
  const afterOrigin = `http://127.0.0.1:${afterPort}`;
  const beforeOrigin = `http://127.0.0.1:${beforePort}`;

  mkdir(join(repoRoot, EVIDENCE_DIR), { recursive: true });

  const beforeRoot =
    beforeRootOption ?? resolve(repoRoot, env.BEFORE_ROOT ?? BEFORE_ROOT);
  const afterRoot =
    afterRootOption ?? resolve(repoRoot, env.AFTER_ROOT ?? AFTER_ROOT);
  prepareTree(beforeRoot, 'before');
  prepareTree(afterRoot, 'after');
  assertTree(beforeRoot, 'before');
  assertTree(afterRoot, 'after');
  build(beforeRoot, `before (${BASELINE_SHORT})`);
  build(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)} + patch)`);

  let beforeServer = null;
  let afterServer = null;
  let browser = null;
  const records = [];
  const pendingTempPaths = new Set();
  let published = false;
  const remember = (captured) => {
    for (const record of captured) {
      records.push(record);
      pendingTempPaths.add(record.tempPath);
    }
  };
  const teardownErrors = [];
  let bodyFailed = false;
  let bodyError = null;
  try {
    await assertPort(afterPort, '127.0.0.1', { serverName: 'preview' });
    await assertPort(beforePort, '127.0.0.1', { serverName: 'preview' });

    beforeServer = start(beforeRoot, beforePort);
    await waitForPreview(beforeServer, {
      origin: beforeOrigin,
      port: beforePort,
      timeoutMs: 60_000,
    });
    browser = await launchBrowser(engine);
    remember(await captureRuns(browser, beforeOrigin, 'before'));
    await stop(beforeServer);
    beforeServer = null;

    afterServer = start(afterRoot, afterPort);
    await waitForPreview(afterServer, {
      origin: afterOrigin,
      port: afterPort,
      timeoutMs: 60_000,
    });
    remember(await captureRuns(browser, afterOrigin, 'after'));

    assertTargets(DECLARED_CAPTURE_TARGETS, {
      source: SCRIPT_NAME,
    });

    // Publish only after every assertion passed, so a failed run cannot replace
    // the committed evidence.
    for (const record of records) {
      rename(record.tempPath, record.path);
      pendingTempPaths.delete(record.tempPath);
    }

    const report = {
      engine: engineLabel(engine),
      imageDigest: env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      previewPort: afterPort,
      beforePort,
      beforeCommit: BASELINE_COMMIT,
      afterCommit: AFTER_COMMIT,
      afterPatch: AFTER_PATCH,
      afterPatchSha256: AFTER_PATCH_SHA256,
      beforeProductTreeSha256: BEFORE_TREE_SHA256,
      afterProductTreeSha256: AFTER_TREE_SHA256,
      page: GHOST_HASH,
      invalidGhostCode: INVALID_GHOST_CODE,
      noticeText: GHOST_NOTICE_TEXT,
      viewports: VIEWPORTS,
      rows: records.map((record) => ({
        file: record.name,
        phase: record.phase,
        viewport: record.viewport,
        url: record.url,
        png: record.png,
        sha256: record.sha256,
        pageErrors: record.pageErrors,
        state: record.state,
      })),
    };
    writeFile(
      join(repoRoot, EVIDENCE_DIR, REPORT_NAME),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    published = true;
    log.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
  } catch (error) {
    bodyFailed = true;
    bodyError = error;
  } finally {
    if (!published) {
      // Only temp files that were never renamed are still ours to remove; a
      // partial publish must not unlink an already-published final path.
      for (const tempPath of pendingTempPaths) {
        try {
          unlink(tempPath);
        } catch {
          // Best-effort: a cleanup error must not mask the original failure.
        }
      }
    }
    // Teardown still runs after a cleanup error, and when !published the
    // original failure wins over any teardown error.
    const teardown = [
      () => closeBrowser(browser),
      () => stop(beforeServer),
      () => stop(afterServer),
    ];
    for (const step of teardown) {
      try {
        await step();
      } catch (error) {
        teardownErrors.push(error);
      }
    }
  }
  if (bodyFailed) {
    throw bodyError;
  }
  if (teardownErrors.length > 0) {
    throw teardownErrors[0];
  }
}

/** Entry point: handle the declaration-only branch, then run the capture. */
async function main(argv = process.argv.slice(2)) {
  if (isPrintCaptureTargetsRequested(argv)) {
    printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
    return;
  }
  await runCapture({ engine: parseCaptureEngine(argv) });
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  await main();
}
