#!/usr/bin/env node
/**
 * Before / After evidence for #632 t1: the Minesweeper result overlay gains
 * the shared「保存战报」action.
 *
 * The lane is frozen (Issue #972): the settlement overlay renders the live
 * round duration and the exported report card keeps that wall-clock label, so
 * a re-run cannot reproduce the committed PNG bytes. The five PNGs are
 * historical evidence for product commit `b67b488a` (the PR #672 squash merge
 * on `main`); do not overwrite them. A new evidence lane needs a new directory
 * instead.
 *
 * Both trees play the same deterministic debug scenario:
 *
 *   #/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0&mines=0,0
 *
 * One click on the single mine at (0,0) loses the board immediately, so the
 * result overlay appears without any timing-dependent input. The script builds
 * the task baseline and this working tree, serves both production `dist`
 * directories, and captures the overlay at 1440x1000 (DPR 1) and 320x640
 * (DPR 2) in the dark theme with reduced motion.
 *
 * Before (`d8a0e6c4`, task baseline main) has no save button. After (`b67b488a`)
 * adds the shared 保存战报 action below the restart button; the script also clicks it in
 * Chromium, verifies the downloaded PNG is 1080x1440 and keeps the file in this
 * directory as extra proof that the shared action is wired, not mocked.
 *
 * Usage (the flag is mandatory and must name the pinned After product commit):
 *
 *   node evidence/plan-632-minesweeper/capture.mjs \
 *     --after-commit b67b488a2584a2b71c41b7406a39c88adccf3bc5
 *
 * The script owns both preview servers and writes the PNGs, the downloaded
 * report card and `capture-report.json` into this directory. It expects the
 * baseline tree prepared as the README describes:
 *
 *   mkdir -p .plan/plan-632-minesweeper-before
 *   git archive d8a0e6c4 | tar -x -C .plan/plan-632-minesweeper-before
 *
 * Before any `vite build` it proves the baseline archive equals
 * `git archive d8a0e6c4` and the checkout equals the pinned `b67b488a` product
 * tree; a drifted tree is refused with every added / removed / modified path.
 * There is no `git rev-parse HEAD` fallback, so a newer checkout cannot be
 * labelled with the recorded After commit.
 *
 * The committed PNGs were recorded through
 * `npm run screenshots:container -- evidence/plan-632-minesweeper/capture.mjs`,
 * which runs this repository-relative script directly.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
} from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  createMobileContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPortPair } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  AFTER_PRODUCT_COMMIT,
  BEFORE_PRODUCT_COMMIT,
  PRODUCT_TREE_ROOTS,
  assertProductTrees,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-632-minesweeper/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-632-minesweeper';
const DEFAULT_PREVIEW_PORT = 4202;
const DEFAULT_BEFORE_ROOT = '.plan/plan-632-minesweeper-before';
const BASELINE_COMMIT = BEFORE_PRODUCT_COMMIT;
const GAME_OVER_TITLE = '踩到地雷';
const VIEWPORTS = [
  { kind: 'desktop', width: 1440, height: 1000, deviceScaleFactor: 1 },
  { kind: 'mobile', width: 320, height: 640, deviceScaleFactor: 2 },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
];

/**
 * Optional explicit After product commit for container runs without git.
 * The shared parser accepts both `--after-commit <sha>` and
 * `--after-commit=<sha>` and rejects empty or malformed values here, before
 * the baseline tree is prepared or any build starts.
 */
const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    DECLARED_CAPTURE_TARGETS,
    DEFAULT_PREVIEW_PORT,
  );
}

const ENGINE = parseCaptureEngine(ARGS);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const { port: AFTER_PORT, pairedPort: BEFORE_PORT } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

function gameUrl(origin) {
  return `${origin}/#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0&mines=0,0`;
}

/** Point the baseline tree at this checkout's node_modules (same lockfile). */
function linkSharedDependencies(beforeRoot) {
  const link = join(beforeRoot, 'node_modules');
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

function prepareBeforeRoot(beforeRoot) {
  if (!existsSync(join(beforeRoot, 'package.json'))) {
    throw new Error(
      `Before worktree ${beforeRoot} is missing. Prepare the task baseline first:\n` +
        `  mkdir -p ${DEFAULT_BEFORE_ROOT}\n` +
        `  git archive ${BASELINE_COMMIT} | tar -x -C ${DEFAULT_BEFORE_ROOT}`,
    );
  }
  linkSharedDependencies(beforeRoot);
}

function buildTree(root, label) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm ci or npm run deps:worktree.`);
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

function viewportContext(browser, viewport) {
  return viewport.kind === 'desktop'
    ? createDesktopContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: 'dark',
        deviceScaleFactor: viewport.deviceScaleFactor,
        reducedMotion: 'reduce',
      })
    : createMobileContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        screen: { width: viewport.width, height: viewport.height },
        colorScheme: 'dark',
        deviceScaleFactor: viewport.deviceScaleFactor,
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
      });
}

/** Load the deterministic game-over scenario and wait for the settled overlay. */
async function openGameOver(page, origin) {
  await page.goto(gameUrl(origin), { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="cell-0-0"]');
  await page.getByTestId('cell-0-0').click();
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: GAME_OVER_TITLE })
    .waitFor({ timeout: 20_000 });
  await settleCapturePaint(page);
}

/** Read geometry from the live page, including the save button's box. */
function readMetrics(page, phase) {
  return page.evaluate((currentPhase) => {
    const rectOf = (element) => {
      if (!(element instanceof Element)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return {
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        left: box.left,
        width: box.width,
        height: box.height,
      };
    };
    const stage = document.querySelector('[data-testid="minesweeper-stage"]');
    const overlay = document.querySelector('[data-testid="overlay"]');
    const saveButton = document.querySelector(
      '[data-testid="report-save-button"]',
    );
    const primary = document.querySelector('[data-testid="overlay-primary"]');
    const stageRect = rectOf(stage);
    const saveRect = rectOf(saveButton);
    const primaryRect = rectOf(primary);
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const inside = (rect, outer) =>
      rect !== null &&
      outer !== null &&
      rect.top >= outer.top &&
      rect.bottom <= outer.bottom &&
      rect.left >= outer.left &&
      rect.right <= outer.right;
    let focusable = false;
    if (saveButton instanceof HTMLElement) {
      saveButton.focus({ preventScroll: true });
      focusable = document.activeElement === saveButton;
      // The screenshot is captured after this measurement. Restore the focus
      // the game itself sets on the primary button at game over, so the After
      // capture keeps the same focused control as the Before capture instead
      // of showing a save-button focus ring that Before cannot have.
      if (primary instanceof HTMLElement) {
        primary.focus({ preventScroll: true });
      }
    }
    const primaryFocused =
      primary instanceof HTMLElement && document.activeElement === primary;

    return {
      phase: currentPhase,
      viewport,
      documentScrollWidth: document.documentElement.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollHeight: document.documentElement.scrollHeight,
      overlayHidden: overlay instanceof HTMLElement ? overlay.hidden : null,
      primaryFocused,
      saveButtonCount: document.querySelectorAll(
        '[data-testid="report-save-button"]',
      ).length,
      saveButton: saveRect,
      saveButtonLabel:
        saveButton instanceof HTMLElement
          ? saveButton.getAttribute('aria-label')
          : null,
      saveButtonTabIndex:
        saveButton instanceof HTMLElement ? saveButton.tabIndex : null,
      saveButtonFocusable: focusable,
      primary: primaryRect,
      primaryText: primary?.textContent?.trim() ?? null,
      stage: stageRect,
      saveInsideStage: inside(saveRect, stageRect),
      saveInsideViewport:
        saveRect !== null &&
        saveRect.top >= 0 &&
        saveRect.bottom <= viewport.height &&
        saveRect.left >= 0 &&
        saveRect.right <= viewport.width,
      primaryInsideViewport:
        primaryRect !== null &&
        primaryRect.top >= 0 &&
        primaryRect.bottom <= viewport.height,
    };
  }, phase);
}

function pngSize(path) {
  const bytes = readFileSync(path);
  if (bytes.length < 24 || bytes.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`${path} is not a PNG file`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function assertCaptureContract(metrics, phase) {
  if (metrics.documentScrollWidth !== metrics.documentClientWidth) {
    throw new Error(
      `${phase}: horizontal overflow (${metrics.documentScrollWidth} > ${metrics.documentClientWidth})`,
    );
  }
  if (metrics.overlayHidden !== false) {
    throw new Error(`${phase}: the game-over overlay is not visible`);
  }
  if (metrics.primaryFocused !== true) {
    throw new Error(
      `${phase}: the primary button is not focused for the screenshot`,
    );
  }
  if (phase === 'before') {
    if (metrics.saveButtonCount !== 0) {
      throw new Error('before: baseline unexpectedly shows a save button');
    }
    return;
  }
  if (metrics.saveButtonCount !== 1) {
    throw new Error(
      `after: expected exactly one save button, got ${metrics.saveButtonCount}`,
    );
  }
  if (metrics.saveButton === null) {
    throw new Error('after: the save button has no box');
  }
  if (metrics.saveButton.width < 44 || metrics.saveButton.height < 44) {
    throw new Error(
      `after: save button box is ${metrics.saveButton.width}x${metrics.saveButton.height}, expected at least 44x44`,
    );
  }
  if (!metrics.saveInsideStage) {
    throw new Error('after: the save button is clipped by its stage');
  }
  if (!metrics.saveInsideViewport) {
    throw new Error('after: the save button is outside the first screen');
  }
  if (!metrics.primaryInsideViewport) {
    throw new Error('after: the primary button is outside the first screen');
  }
  if (!metrics.saveButtonFocusable || metrics.saveButtonTabIndex !== 0) {
    throw new Error('after: the save button is not keyboard focusable');
  }
  if (!(metrics.saveButtonLabel ?? '').includes('1080×1440')) {
    throw new Error(
      `after: the save button aria-label does not describe the PNG size (${String(metrics.saveButtonLabel)})`,
    );
  }
}

async function capturePhase(browser, origin, phase) {
  const rows = [];
  for (const viewport of VIEWPORTS) {
    const context = await viewportContext(browser, viewport);
    try {
      const page = await context.newPage();
      await openGameOver(page, origin);
      const metrics = await readMetrics(page, phase);
      assertCaptureContract(metrics, phase);

      const name = `${phase}-minesweeper-lost-${viewport.width}x${viewport.height}.png`;
      await captureScreenshot(page, name, {
        engine: ENGINE,
        outputDir: join(REPO_ROOT, EVIDENCE_DIR),
        fullPage: false,
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });
      const file = join(REPO_ROOT, EVIDENCE_DIR, name);
      const size = pngSize(file);
      rows.push({
        file: name,
        phase,
        viewport: `${viewport.width}x${viewport.height}`,
        deviceScaleFactor: viewport.deviceScaleFactor,
        png: size,
        sha256: sha256(file),
        metrics,
        origin,
      });
      console.log(
        `captured ${name} (${viewport.width}x${viewport.height}, png ${size.width}x${size.height}, save=${String(metrics.saveButtonCount)}x)`,
      );

      if (phase === 'after' && viewport.kind === 'desktop') {
        const downloadPromise = page.waitForEvent('download');
        await page.getByTestId('report-save-button').click();
        const download = await downloadPromise;
        const downloadName = 'after-minesweeper-save-report-1080x1440.png';
        const downloadPath = join(REPO_ROOT, EVIDENCE_DIR, downloadName);
        await download.saveAs(downloadPath);
        const downloaded = pngSize(downloadPath);
        if (downloaded.width !== 1080 || downloaded.height !== 1440) {
          throw new Error(
            `downloaded report card is ${downloaded.width}x${downloaded.height}, expected 1080x1440`,
          );
        }
        await page
          .getByTestId('announcer')
          .filter({ hasText: '战报已保存' })
          .waitFor();
        rows.push({
          file: downloadName,
          phase,
          viewport: `${viewport.width}x${viewport.height}`,
          deviceScaleFactor: viewport.deviceScaleFactor,
          png: downloaded,
          sha256: sha256(downloadPath),
          suggestedFilename: download.suggestedFilename(),
          announcer: '战报已保存',
        });
        console.log(
          `captured ${downloadName} (suggested name ${download.suggestedFilename()})`,
        );
      }
      await page.close();
    } finally {
      await context.close();
    }
  }
  return rows;
}

async function captureBaselineAndAfter() {
  // The flag is mandatory and must name the pinned product commit; there is no
  // `git rev-parse HEAD` fallback, so a newer checkout cannot be labelled with
  // the recorded After commit. This check runs before the baseline tree is
  // prepared, so an unpinned invocation fails without touching the archive.
  const afterCommitValue = assertRecordedAfterCommit(AFTER_COMMIT_ARG);
  const beforeRoot = resolve(
    REPO_ROOT,
    process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
  );
  prepareBeforeRoot(beforeRoot);

  // Prove the trees that will actually be built are the pinned product trees
  // before any Vite build starts. A drifted baseline archive or checkout must
  // fail here, listing every added / removed / modified path, instead of being
  // captured under b67b488a. The committed PNGs are frozen bytes.
  const beforeActual = computeProductTreeDigest(beforeRoot, {
    commit: BEFORE_PRODUCT_COMMIT,
  });
  const afterActual = computeProductTreeDigest(REPO_ROOT, {
    commit: AFTER_PRODUCT_COMMIT,
  });
  const { before: beforeTreeSha256, after: afterTreeSha256 } =
    assertProductTrees({
      beforeRoot,
      afterRoot: REPO_ROOT,
      beforeActual,
      afterActual,
    });
  const beforeTreeFileCount = Object.keys(beforeActual.files).length;
  const afterTreeFileCount = Object.keys(afterActual.files).length;

  buildTree(beforeRoot, `before (${BASELINE_COMMIT.slice(0, 8)})`);
  buildTree(
    REPO_ROOT,
    `after (${afterCommitValue.slice(0, 8)})`,
  );

  const rows = [];
  let beforeServer = null;
  let afterServer = null;
  let browser = null;
  try {
    await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
    await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });

    beforeServer = startPreview(beforeRoot, BEFORE_PORT);
    await waitForPreviewServer(beforeServer, {
      origin: BEFORE_ORIGIN,
      port: BEFORE_PORT,
      timeoutMs: 60_000,
    });
    browser = await launchCaptureBrowser(ENGINE);
    rows.push(...(await capturePhase(browser, BEFORE_ORIGIN, 'before')));
    await stopServer(beforeServer);
    beforeServer = null;

    afterServer = startPreview(REPO_ROOT, AFTER_PORT);
    await waitForPreviewServer(afterServer, {
      origin: AFTER_ORIGIN,
      port: AFTER_PORT,
      timeoutMs: 60_000,
    });
    rows.push(...(await capturePhase(browser, AFTER_ORIGIN, 'after')));

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
      source: SCRIPT_NAME,
    });
    return {
      rows,
      beforeTreeSha256,
      beforeTreeFileCount,
      afterTreeSha256,
      afterTreeFileCount,
    };
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(beforeServer);
    await stopServer(afterServer);
  }
}

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });

const {
  rows,
  beforeTreeSha256,
  beforeTreeFileCount,
  afterTreeSha256,
  afterTreeFileCount,
} = await captureBaselineAndAfter();
const report = {
  engine: engineLabel(ENGINE),
  previewPort: AFTER_PORT,
  beforePort: BEFORE_PORT,
  imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
  baselineCommit: BEFORE_PRODUCT_COMMIT,
  afterCommit: AFTER_PRODUCT_COMMIT,
  // Two different facts: `provenance.after` names the product commit the
  // frozen evidence describes (b67b488a), while `afterBuildTree` names the
  // tree the guards proved and that was actually built. A drifted tree can
  // never reach this report because both guards run before any build.
  provenance: {
    before: {
      commit: BEFORE_PRODUCT_COMMIT,
      productTreeSha256: beforeTreeSha256,
      fileCount: beforeTreeFileCount,
    },
    after: {
      commit: AFTER_PRODUCT_COMMIT,
      productTreeSha256: afterTreeSha256,
      fileCount: afterTreeFileCount,
    },
    productTreeRoots: [...PRODUCT_TREE_ROOTS],
  },
  afterBuildTree: {
    root: '.',
    productTreeSha256: afterTreeSha256,
    fileCount: afterTreeFileCount,
  },
  scenario: {
    url: gameUrl('<origin>'),
    gameOverTitle: GAME_OVER_TITLE,
  },
  rows,
};
writeFileSync(
  join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json'),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log(`Captured ${rows.length} files into ${EVIDENCE_DIR}`);
