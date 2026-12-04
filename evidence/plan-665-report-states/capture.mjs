#!/usr/bin/env node
/**
 * Before / After evidence for #665 t0: the report deep-link page's loading
 * placeholder, in-app switch, chunk-failure retry and canvas fallback.
 *
 * The same report deep link (`#/report/snake/<code>`) is driven in real
 * Chromium against two production `dist` builds:
 *
 * - Before is the task baseline `.plan/plan-665-before`, prepared with
 *   `git archive f84a56ee` as the README describes.
 * - After is this working tree.
 *
 * Four state groups are captured at 1440x1000 (DPR 1) and 320x640 (DPR 2) in
 * the dark theme with reduced motion:
 *
 * 1. cold-loading: the lazy report chunk is held, so Before shows an empty
 *    `#view` while After shows the Chinese `role="status"` placeholder.
 * 2. game-switch: load `#/games/blank`, then switch to the report hash while
 *    the report chunk is held; Before keeps the old game DOM, After clears it
 *    and shows the loading placeholder.
 * 3. chunk-retry: the report chunk request is aborted, then the retry button is
 *    clicked. Before stays on the same Chinese error page (the failed dynamic
 *    import is cached); After reloads the document and recovers to the card.
 * 4. canvas-fallback: `HTMLCanvasElement.prototype.getContext('2d')` returns
 *    null before the app starts. Before shows the network error page; After
 *    keeps the title, result and both CTAs and shows the visible text summary.
 *
 * Every screenshot is written only after its state assertions pass; a failed
 * run removes every file it wrote so it cannot leave misleading evidence.
 *
 * Usage:
 *
 *   npm run screenshots:container -- evidence/plan-665-report-states/capture.mjs
 *
 * The committed PNGs were recorded through that container entry. Running this
 * file directly on the host still works for a quick local check, but only the
 * container bytes are the committed evidence.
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
} from '../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-665-report-states/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-665-report-states';
const DEFAULT_PREVIEW_PORT = 4204;
const DEFAULT_BEFORE_ROOT = '.plan/plan-665-before';
const BASELINE_COMMIT = 'f84a56eefb9ee9705648add87901f678df3fbeb5';
const BASELINE_SHORT = 'f84a56ee';
const GAME_ID = 'snake';
const GAME_TITLE = '贪食蛇';
const REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJzbmFrZSIsImdhbWVUaXRsZSI6Iui0qumjn-ibhyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMCwic2Vjb25kYXJ5TnVtYmVycyI6WzQsMTMyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNhM2U2MzUifQ';
const REPORT_HASH = `#/report/${GAME_ID}/${REPORT_CODE}`;
const REPORT_ERROR_TITLE = '战报页面加载失败';
const REPORT_SUMMARY = {
  primary: '主数字 120',
  secondary: '附加数字 4、132',
  time: '时间 2026-12-03 21:25',
};
const REPORT_RESULT = '结果：胜利';
const PLAY_AGAIN_HREF = '#/games/snake';
const HOME_HREF = '#/';
const CANVAS_WIDTH = 1080;
const CANVAS_HEIGHT = 1440;
const REPORT_CHUNK_PATTERN = '**/assets/report-page-*.js';
const STATES = ['cold-loading', 'game-switch', 'chunk-retry', 'canvas-fallback'];
const VIEWPORTS = [
  { kind: 'desktop', width: 1440, height: 1000, deviceScaleFactor: 1 },
  { kind: 'mobile', width: 320, height: 640, deviceScaleFactor: 2 },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
];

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
const AFTER_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const BEFORE_PORT = AFTER_PORT + 1;
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

function reportUrl(origin) {
  return `${origin}/${REPORT_HASH}`;
}

function gameUrl(origin) {
  return `${origin}/#/games/blank`;
}

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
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
        locale: 'zh-CN',
      })
    : createMobileContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        screen: { width: viewport.width, height: viewport.height },
        colorScheme: 'dark',
        deviceScaleFactor: viewport.deviceScaleFactor,
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
        locale: 'zh-CN',
      });
}

/**
 * Hold every report-page chunk response until `release()` is called.
 *
 * The held request lets the script screenshot the lazy-import window with the
 * page still showing either the empty shell (cold start) or the old game DOM.
 * Releasing aborts the request instead of continuing it, so closing the page
 * never races a pending navigation.
 */
async function holdReportChunk(page) {
  let release;
  const gate = new Promise((resolvePromise) => {
    release = resolvePromise;
  });
  await page.route(REPORT_CHUNK_PATTERN, async (route) => {
    await gate;
    await route.abort().catch(() => {});
  });
  return () => release();
}

/**
 * Abort the report-page chunk. With `once`, only the first request fails, so a
 * later full reload can load the chunk and recover.
 */
async function failReportChunk(page, { once }) {
  let requests = 0;
  await page.route(REPORT_CHUNK_PATTERN, async (route) => {
    requests += 1;
    if (once && requests > 1) {
      await route.continue().catch(() => {});
      return;
    }
    await route.abort().catch(() => {});
  });
  return {
    requests: () => requests,
    remove: () => page.unroute(REPORT_CHUNK_PATTERN),
  };
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}

/** Read every page fact each state assertion needs. */
function readPageState(page) {
  return page.evaluate(() => {
    const text = (selector) =>
      document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ??
      null;
    const count = (selector) => document.querySelectorAll(selector).length;
    const loading = document.querySelector('#view .route-loading');
    const canvas = document.querySelector('.report-page__canvas');
    const href = (selector) =>
      document.querySelector(selector)?.getAttribute('href') ?? null;
    return {
      h1Count: count('#view h1'),
      h1: text('#view h1'),
      viewChildCount: document.querySelector('#view')?.childElementCount ?? -1,
      loadingCount: count('#view .route-loading'),
      loadingRole: loading?.getAttribute('role') ?? null,
      loadingText: loading?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      reportPageCount: count('.report-page'),
      resultText: text('.report-page__result'),
      playAgainHref: href('[data-testid="report-play-again"]'),
      homeHref: href('[data-testid="report-home"]'),
      canvasCount: count('.report-page__canvas'),
      canvasWidth: canvas instanceof HTMLCanvasElement ? canvas.width : null,
      canvasHeight: canvas instanceof HTMLCanvasElement ? canvas.height : null,
      fallbackCount: count('[data-testid="report-text-summary"]'),
      fallbackText: text('[data-testid="report-text-summary"]'),
      routeErrorCount: count('#view .route-error'),
      errorText: text('#view .route-error'),
      retryCount: count('#view [data-action="retry"]'),
      blankGameCount: count('[data-testid="blank-game"]'),
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)')
        .matches,
    };
  });
}

function assertCommon(state, phase, label) {
  const prefix = `${phase}/${label}`;
  if (!state.prefersReducedMotion) {
    throw new Error(`${prefix}: the reduced-motion context was not applied`);
  }
  if (state.scrollY !== 0) {
    throw new Error(`${prefix}: expected scrollY 0, got ${state.scrollY}`);
  }
  if (state.h1Count > 1) {
    throw new Error(`${prefix}: expected at most one h1, got ${state.h1Count}`);
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${prefix}: horizontal overflow (${state.scrollWidth} > ${state.clientWidth})`,
    );
  }
}

function assertLoading(state, phase) {
  if (phase === 'before') {
    if (state.loadingCount !== 0) {
      throw new Error(
        `before/cold-loading: baseline unexpectedly shows a loading placeholder`,
      );
    }
    if (state.viewChildCount !== 0) {
      throw new Error(
        `before/cold-loading: expected an empty #view while the chunk loads, ` +
          `got ${state.viewChildCount} child element(s)`,
      );
    }
    if (state.reportPageCount !== 0 || state.h1Count !== 0) {
      throw new Error('before/cold-loading: baseline unexpectedly rendered the page');
    }
    return;
  }

  if (
    state.loadingCount !== 1 ||
    state.loadingRole !== 'status' ||
    !(state.loadingText ?? '').includes('正在加载战报')
  ) {
    throw new Error(
      `after/cold-loading: expected one Chinese role=status placeholder, ` +
        `got ${JSON.stringify({
          loadingCount: state.loadingCount,
          loadingRole: state.loadingRole,
          loadingText: state.loadingText,
        })}`,
    );
  }
  if (state.h1Count !== 0 || state.reportPageCount !== 0) {
    throw new Error('after/cold-loading: the report page rendered before the chunk loaded');
  }
}

function assertGameSwitch(state, phase) {
  if (phase === 'before') {
    if (state.blankGameCount !== 1) {
      throw new Error(
        `before/game-switch: expected the old game DOM to remain during the lazy import, ` +
          `got ${state.blankGameCount}`,
      );
    }
    if (state.loadingCount !== 0 || state.reportPageCount !== 0) {
      throw new Error('before/game-switch: baseline unexpectedly cleared the old route');
    }
    return;
  }

  if (
    state.loadingCount !== 1 ||
    state.loadingRole !== 'status' ||
    !(state.loadingText ?? '').includes('正在加载战报')
  ) {
    throw new Error(
      `after/game-switch: expected the loading placeholder during the lazy import, ` +
        `got ${JSON.stringify({
          loadingCount: state.loadingCount,
          loadingText: state.loadingText,
        })}`,
    );
  }
  if (state.blankGameCount !== 0) {
    throw new Error(
      `after/game-switch: the old game DOM is still visible (${state.blankGameCount})`,
    );
  }
  if (state.h1Count !== 0 || state.reportPageCount !== 0) {
    throw new Error('after/game-switch: the report page rendered before the chunk loaded');
  }
}

function assertChunkRetry(state, phase, documentRequests) {
  if (phase === 'before') {
    if (state.routeErrorCount !== 1 || state.h1 !== REPORT_ERROR_TITLE) {
      throw new Error(
        `before/chunk-retry: expected the Chinese error page after retry, ` +
          `got ${JSON.stringify({ h1: state.h1, routeErrorCount: state.routeErrorCount })}`,
      );
    }
    if (state.retryCount !== 1) {
      throw new Error('before/chunk-retry: the retry action is missing');
    }
    if (state.reportPageCount !== 0 || state.canvasCount !== 0) {
      throw new Error('before/chunk-retry: the report card unexpectedly appeared');
    }
    if (documentRequests !== 1) {
      throw new Error(
        `before/chunk-retry: retry must not reload the document (got ${documentRequests} document requests)`,
      );
    }
    return;
  }

  if (state.routeErrorCount !== 0) {
    throw new Error('after/chunk-retry: the error page is still visible after reload');
  }
  if (
    state.reportPageCount !== 1 ||
    state.h1 !== GAME_TITLE ||
    state.canvasCount !== 1
  ) {
    throw new Error(
      `after/chunk-retry: expected the recovered report card, got ${JSON.stringify({
        h1: state.h1,
        reportPageCount: state.reportPageCount,
        canvasCount: state.canvasCount,
      })}`,
    );
  }
  if (state.canvasWidth !== CANVAS_WIDTH || state.canvasHeight !== CANVAS_HEIGHT) {
    throw new Error(
      `after/chunk-retry: expected a ${CANVAS_WIDTH}x${CANVAS_HEIGHT} card canvas, got ` +
        JSON.stringify({ width: state.canvasWidth, height: state.canvasHeight }),
    );
  }
  if (state.playAgainHref !== PLAY_AGAIN_HREF || state.homeHref !== HOME_HREF) {
    throw new Error(
      'after/chunk-retry: the two report CTAs are missing or point at the wrong routes: ' +
        JSON.stringify({ playAgain: state.playAgainHref, home: state.homeHref }),
    );
  }
  if (documentRequests < 2) {
    throw new Error(
      `after/chunk-retry: retry must reload the document (got ${documentRequests} document requests)`,
    );
  }
}

function assertCanvasFallback(state, phase) {
  if (phase === 'before') {
    if (state.routeErrorCount !== 1 || state.h1 !== REPORT_ERROR_TITLE) {
      throw new Error(
        `before/canvas-fallback: expected the Chinese error page when the canvas fails, ` +
          `got ${JSON.stringify({ h1: state.h1, routeErrorCount: state.routeErrorCount })}`,
      );
    }
    if (state.fallbackCount !== 0) {
      throw new Error('before/canvas-fallback: baseline unexpectedly shows a text summary');
    }
    return;
  }

  if (state.routeErrorCount !== 0 || state.errorText !== null) {
    throw new Error(
      'after/canvas-fallback: a broken canvas must not become a network error page',
    );
  }
  if (state.reportPageCount !== 1 || state.h1 !== GAME_TITLE) {
    throw new Error(
      `after/canvas-fallback: expected the report page title「${GAME_TITLE}」, ` +
        `got ${JSON.stringify({ h1: state.h1, reportPageCount: state.reportPageCount })}`,
    );
  }
  if (state.canvasCount !== 0 || state.fallbackCount !== 1) {
    throw new Error(
      `after/canvas-fallback: expected only the visible text summary, got ${JSON.stringify({
        canvasCount: state.canvasCount,
        fallbackCount: state.fallbackCount,
      })}`,
    );
  }
  if (!(state.resultText ?? '').includes(REPORT_RESULT)) {
    throw new Error(
      `after/canvas-fallback: the fallback lost the result line「${REPORT_RESULT}」: ` +
        String(state.resultText),
    );
  }
  if (state.playAgainHref !== PLAY_AGAIN_HREF || state.homeHref !== HOME_HREF) {
    throw new Error(
      'after/canvas-fallback: the fallback lost a CTA or changed its route: ' +
        JSON.stringify({ playAgain: state.playAgainHref, home: state.homeHref }),
    );
  }
  for (const expected of [REPORT_SUMMARY.primary, REPORT_SUMMARY.secondary, REPORT_SUMMARY.time]) {
    if (!(state.fallbackText ?? '').includes(expected)) {
      throw new Error(
        `after/canvas-fallback: the text summary is missing「${expected}」: ` +
          String(state.fallbackText),
      );
    }
  }
  if ((state.fallbackText ?? '').includes('请检查网络后重试')) {
    throw new Error('after/canvas-fallback: the text summary still carries the network error copy');
  }
}

async function loadReport(page, origin) {
  await page.goto(reportUrl(origin), { waitUntil: 'domcontentloaded' });
  await page.locator('#view').waitFor({ state: 'attached' });
}

async function openColdLoading(page, origin, phase) {
  const release = await holdReportChunk(page);
  await loadReport(page, origin);
  if (phase === 'after') {
    await page.locator('#view .route-loading').waitFor({ timeout: 20_000 });
  } else {
    // The baseline has no placeholder; wait for the shell to settle instead of
    // timing out waiting for an element it cannot render.
    await page.waitForTimeout(300);
  }
  return release;
}

async function openGameSwitch(page, origin, phase) {
  await page.goto(gameUrl(origin), { waitUntil: 'networkidle' });
  await page.locator('[data-testid="blank-game"]').waitFor({ timeout: 20_000 });
  await settle(page);
  const release = await holdReportChunk(page);
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, REPORT_HASH);
  if (phase === 'after') {
    await page.locator('#view .route-loading').waitFor({ timeout: 20_000 });
  } else {
    // The baseline keeps the old game DOM while the lazy import is pending.
    await page.waitForTimeout(300);
  }
  return release;
}

async function openChunkRetry(page, origin, phase) {
  let documentRequests = 0;
  page.on('request', (request) => {
    if (request.resourceType() === 'document') {
      documentRequests += 1;
    }
  });
  const failed = await failReportChunk(page, { once: phase === 'after' });
  await loadReport(page, origin);
  await page
    .getByRole('heading', { name: REPORT_ERROR_TITLE })
    .waitFor({ timeout: 20_000 });
  if (failed.requests() < 1) {
    throw new Error(`${phase}/chunk-retry: the report chunk was never requested`);
  }

  const retry = page.locator('#view [data-action="retry"]');
  if (phase === 'after') {
    // Let the reload fetch the now available chunk.
    await failed.remove();
    const loaded = page.waitForEvent('load', { timeout: 20_000 });
    await retry.click();
    await loaded;
    await page.locator('.report-page__canvas').waitFor({ timeout: 20_000 });
    await settle(page);
  } else {
    await retry.click();
    await page.waitForTimeout(800);
  }
  return { documentRequests: () => documentRequests };
}

async function openCanvasFallback(page, origin) {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(kind, ...rest) {
      if (kind === '2d') {
        return null;
      }
      return original.call(this, kind, ...rest);
    };
  });
  await page.goto(reportUrl(origin), { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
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

async function captureState(browser, origin, phase, stateName, viewport) {
  const context = await viewportContext(browser, viewport);
  const pageErrors = [];
  const writtenFiles = [];
  let release = null;
  let retryState = null;
  let page = null;
  try {
    page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));

    if (stateName === 'cold-loading') {
      release = await openColdLoading(page, origin, phase);
    } else if (stateName === 'game-switch') {
      release = await openGameSwitch(page, origin, phase);
    } else if (stateName === 'chunk-retry') {
      retryState = await openChunkRetry(page, origin, phase);
    } else if (stateName === 'canvas-fallback') {
      await openCanvasFallback(page, origin);
    } else {
      throw new Error(`Unknown state: ${stateName}`);
    }

    const state = await readPageState(page);
    const label = `${stateName}-${viewport.width}x${viewport.height}`;
    assertCommon(state, phase, `${stateName}-${viewport.width}x${viewport.height}`);

    if (pageErrors.length > 0) {
      throw new Error(`${phase}/${label}: page errors: ${pageErrors.join(' | ')}`);
    }

    if (stateName === 'cold-loading') {
      assertLoading(state, phase);
    } else if (stateName === 'game-switch') {
      assertGameSwitch(state, phase);
    } else if (stateName === 'chunk-retry') {
      assertChunkRetry(state, phase, retryState.documentRequests());
    } else if (stateName === 'canvas-fallback') {
      assertCanvasFallback(state, phase);
    }

    const name = `${phase}-${stateName}-${viewport.width}x${viewport.height}.png`;
    const file = join(REPO_ROOT, EVIDENCE_DIR, name);
    writtenFiles.push(file);
    await captureScreenshot(page, name, {
      engine: ENGINE,
      outputDir: join(REPO_ROOT, EVIDENCE_DIR),
      fullPage: false,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    const size = pngSize(file);
    const expectedWidth = viewport.width * viewport.deviceScaleFactor;
    const expectedHeight = viewport.height * viewport.deviceScaleFactor;
    if (size.width !== expectedWidth || size.height !== expectedHeight) {
      throw new Error(
        `${name}: PNG ${size.width}x${size.height} does not match viewport ` +
          `${viewport.width}x${viewport.height} at DPR ${viewport.deviceScaleFactor} ` +
          `(expected ${expectedWidth}x${expectedHeight})`,
      );
    }
    const row = {
      file: name,
      phase,
      state: stateName,
      viewport: `${viewport.width}x${viewport.height}`,
      deviceScaleFactor: viewport.deviceScaleFactor,
      png: size,
      sha256: sha256(file),
      metrics: state,
      documentRequests: retryState === null ? null : retryState.documentRequests(),
      pageErrors,
      origin,
    };
    console.log(
      `captured ${name} (${size.width}x${size.height}, sha256 ${row.sha256.slice(0, 12)}…)`,
    );
    return { row, writtenFiles };
  } catch (error) {
    for (const file of writtenFiles) {
      unlinkSync(file);
    }
    throw error;
  } finally {
    // Release and abort a held chunk before closing so the page does not keep
    // a pending navigation, then discard the closure itself.
    await release?.();
    await page?.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

async function capturePhase(browser, origin, phase) {
  const rows = [];
  const files = [];
  for (const stateName of STATES) {
    for (const viewport of VIEWPORTS) {
      const result = await captureState(
        browser,
        origin,
        phase,
        stateName,
        viewport,
      );
      rows.push(result.row);
      files.push(...result.writtenFiles);
    }
  }
  return { rows, files };
}

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // Fall through to the prepared marker (container runs).
  }
  try {
    return readFileSync(
      join(REPO_ROOT, '.plan', 'plan-665-after-commit'),
      'utf8',
    ).trim();
  } catch {
    return 'unavailable';
  }
}

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });

const beforeRoot = resolve(
  REPO_ROOT,
  process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
);
prepareBeforeRoot(beforeRoot);
buildTree(beforeRoot, `before (${BASELINE_SHORT})`);
buildTree(REPO_ROOT, `after (${gitHead().slice(0, 8)})`);

let beforeServer = null;
let afterServer = null;
let browser = null;
let rows = [];
let writtenFiles = [];
let published = false;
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

  const before = await capturePhase(browser, BEFORE_ORIGIN, 'before');
  rows.push(...before.rows);
  writtenFiles.push(...before.files);
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(REPO_ROOT, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  const after = await capturePhase(browser, AFTER_ORIGIN, 'after');
  rows.push(...after.rows);
  writtenFiles.push(...after.files);

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    engine: engineLabel(ENGINE),
    previewPort: AFTER_PORT,
    beforePort: BEFORE_PORT,
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    baselineCommit: BASELINE_COMMIT,
    afterCommit: gitHead(),
    reportHash: REPORT_HASH,
    states: STATES,
    viewports: VIEWPORTS.map(({ width, height, deviceScaleFactor }) => ({
      width,
      height,
      deviceScaleFactor,
    })),
    rows,
  };
  writeFileSync(
    join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  published = true;
  console.log(`Captured ${rows.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const file of writtenFiles) {
      unlinkSync(file);
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
