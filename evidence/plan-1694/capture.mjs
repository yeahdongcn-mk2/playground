#!/usr/bin/env node
/**
 * Real Before / After evidence for the Snake two-player (duel) same-screen
 * view (Issue #1694 / subtask t2).
 *
 * - before: this process's baseline `main` 572d08f6. The ready layer of the
 *   Snake page has no `snake-duel-start` two-player entry; the duel rules and
 *   contract modules already exist, but no DOM view is wired to them.
 * - after: the product head 250fd86f (the main tree that carries the #1801
 *   duel DOM view; the evidence commit itself does not change the product
 *   tree). The ready layer exposes the desktop-only `snake-duel-start` entry,
 *   a round in progress paints two snakes and both players' scores in the HUD,
 *   and the settlement layer reports「玩家 1 胜」with「再来一局」/「返回大厅」.
 *
 * Both trees are prepared from fixed `git archive` snapshots on the host and
 * pinned by the aggregate product-tree sha256 before any Vite build runs. The
 * same scenes are rendered by real Chromium in the fixed Playwright container,
 * with the same viewport, dark theme, reduced motion, locale, timezone, seed
 * and deterministic clock; screenshots are real production builds, not
 * mockups.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1694-before .plan/plan-1694-after
 *   git archive 572d08f6c5c9194e4a825217bebf8131b41338a3 | tar -x -C .plan/plan-1694-before
 *   git archive 250fd86ff6528297258b9a21bd181ce0c10431c1 | tar -x -C .plan/plan-1694-after
 *
 * Then run through the fixed container entry:
 *
 *   npm install --no-audit --no-fund # or `npm run deps:worktree` in a worktree
 *   npm run screenshots:container -- evidence/plan-1694/capture.mjs
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  MANIFEST_CAPTURE_ATTEMPTS,
  assertAllDeclaredCaptureTargets,
  captureManifestedScreenshot,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  attachPageErrorCollectors,
  buildTree,
  check,
  createAssertionRecorder,
  pauseCaptureClock,
  prepareTree,
  screenshotSize,
  startPreview,
  stopPreview,
  writeReportAtomically,
} from '../../scripts/lib/plan-1570-evidence.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../scripts/lib/plan-1570-shared.mjs';
import { buildCaptureEnvironment } from '../../scripts/lib/plan-1570-probe.mjs';
import {
  createProductTreeManifest,
  digestProductTreeFiles,
} from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1694/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1694';
const REPORT_NAME = 'capture-report.json';
const BEFORE_PRODUCT_TREE_NAME = 'before-product-tree.json';
const AFTER_PRODUCT_TREE_NAME = 'after-product-tree.json';
const TEMP_DIR = '.plan/plan-1694-captures';
const DEFAULT_PREVIEW_PORT = 4831;
const BEFORE_ROOT = '.plan/plan-1694-before';
const AFTER_ROOT = '.plan/plan-1694-after';
const BEFORE_COMMIT = '572d08f6c5c9194e4a825217bebf8131b41338a3';
const AFTER_COMMIT = '250fd86ff6528297258b9a21bd181ce0c10431c1';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const BEFORE_PRODUCT_TREE_SHA256 =
  '57e0967b3ee1b261ff9db725d6a8e385ba51b6171aed346a8f62d1f641e354b2';
const AFTER_PRODUCT_TREE_SHA256 =
  '958d06a4532e70162d8d5dbddd1eb31a31c808fbe1f265b76ba701aa3c9905cd';
const BEFORE_FILE_COUNT = 171;
const AFTER_FILE_COUNT = 171;
// Committed sha256 values of the two duel-state PNGs (Issue #1849). Chromium
// can rasterise their HUD / button border edges with a byte-stable 1-LSB
// variant, so each scene is replayed on fresh pages until a sample matches the
// committed bytes; a run that never matches fails before publishing evidence.
const DUEL_PROGRESS_SHA256 =
  '5f1215ab00b75f3dfad21cec238beb656173e902278568a288ff4e909031a78b';
const DUEL_RESULT_SHA256 =
  'c1d979652dfb968f435c229ab073a3d31326cdcbcb61e2b15a4de7e659d2e4db';
// Advice appended to the manifest-resample miss error. An intentional visual
// change means pinning the observed sha256 values, re-running so this script
// publishes the new PNG evidence and report, then syncing the README table and
// the guard test before re-running to confirm.
const DUEL_MISS_HINT =
  'Set DUEL_PROGRESS_SHA256 / DUEL_RESULT_SHA256 in ' +
  'evidence/plan-1694/capture.mjs to the observed sha256, re-run the capture ' +
  'to publish the new committed PNG evidence and capture-report.json, then ' +
  'update the bytes / sha256 table in evidence/plan-1694/README.md and ' +
  'tests/unit/evidence-plan-1694.test.ts, and re-run to confirm.';
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const SEED = 37;
const SNAKE_HASH = `#/games/snake?debug=1&seed=${String(SEED)}`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const PROGRESS_ADVANCE_MS = 480;
const RESULT_ADVANCE_MS = 2_000;
const SOURCE_FILES = Object.freeze([
  'src/games/snake/snake-view.ts',
  'src/games/snake/snake.css',
  'src/games/snake/duel.ts',
  'src/games/snake/duel-scene.ts',
  'src/games/snake/duel-view-contract.ts',
  'src/games/snake/duel-view-copy.ts',
  'src/games/snake/debug.ts',
]);
const VIEWPORTS = Object.freeze([
  Object.freeze({
    name: '1440x1000',
    width: 1440,
    height: 1000,
    dpr: 1,
    fullPage: false,
  }),
  Object.freeze({
    name: '320x640',
    width: 320,
    height: 640,
    dpr: 1,
    fullPage: false,
  }),
]);
const DESKTOP_VIEWPORT = VIEWPORTS[0];
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const EVIDENCE_PATH = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
const TEMP_PATH = resolve(CAPTURE_REPO_ROOT, TEMP_DIR);
const BEFORE_PATH = resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT);
const AFTER_PATH = resolve(CAPTURE_REPO_ROOT, AFTER_ROOT);

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function sourceHashes(manifest) {
  const hashes = {};
  for (const file of SOURCE_FILES) {
    hashes[file] = manifest.files[file] ?? null;
  }
  return hashes;
}

/**
 * Browser-side probe for the Snake ready / duel / settlement layers.
 *
 * Self-contained so it can be passed straight to `page.evaluate`. Everything
 * it reports is read-only: no clicks, key presses, storage writes or clock
 * changes happen here.
 */
function snakeProbe() {
  const root = document.querySelector('[data-testid="snake-game"]');
  const entry = document.querySelector('[data-testid="snake-duel-start"]');
  const hud = document.querySelector('[data-testid="duel-hud"]');
  const overlay = document.querySelector('[data-testid="duel-overlay"]');
  const singleOverlay = document.querySelector('[data-testid="overlay"]');
  const player1Label = document.querySelector('[data-testid="duel-player1-label"]');
  const player2Label = document.querySelector('[data-testid="duel-player2-label"]');
  const player1Score = document.querySelector('[data-testid="duel-player1-score"]');
  const player2Score = document.querySelector('[data-testid="duel-player2-score"]');
  const resultTitle = document.querySelector('[data-testid="duel-result-title"]');
  const playAgain = document.querySelector('[data-testid="duel-play-again"]');
  const backToLobby = document.querySelector('[data-testid="duel-back-to-lobby"]');
  const pause = document.querySelector('[data-testid="duel-pause"]');
  const text = (element) =>
    element === null ? null : (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rect = (element) => {
    if (element === null) {
      return null;
    }
    const box = element.getBoundingClientRect();
    return {
      top: box.top,
      bottom: box.bottom,
      left: box.left,
      right: box.right,
      width: box.width,
      height: box.height,
    };
  };
  const display = (element) =>
    element === null ? null : getComputedStyle(element).display;
  const visible = (element) =>
    element !== null &&
    !element.hasAttribute('hidden') &&
    display(element) !== 'none' &&
    (element.getBoundingClientRect().width > 0 ||
      element.getBoundingClientRect().height > 0);
  const storageKeys = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key !== null) {
        storageKeys.push(key);
      }
    }
  } catch {
    // A storage-disabled context still reports the page state.
  }
  storageKeys.sort();
  const duelApi = window.__playground?.getDuelState?.() ?? null;
  const single = window.__playground?.getState?.() ?? null;
  const duelSnapshot =
    duelApi === null
      ? null
      : {
          width: duelApi.width,
          height: duelApi.height,
          status: duelApi.status,
          winner: duelApi.winner,
          stepMs: duelApi.stepMs,
          food: duelApi.food,
          player1: {
            snake: duelApi.player1.snake,
            direction: duelApi.player1.direction,
            score: duelApi.player1.score,
            alive: duelApi.player1.alive,
          },
          player2: {
            snake: duelApi.player2.snake,
            direction: duelApi.player2.direction,
            score: duelApi.player2.score,
            alive: duelApi.player2.alive,
          },
        };
  return {
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? '',
    hash: window.location.hash,
    gameStatus: root?.getAttribute('data-status') ?? null,
    readyOverlay: {
      hidden: singleOverlay?.hasAttribute('hidden') ?? null,
      visible: visible(singleOverlay),
      title: text(document.querySelector('[data-testid="overlay-title"]')),
    },
    entry:
      entry === null
        ? null
        : {
            text: text(entry),
            display: display(entry),
            visible: visible(entry),
            rect: rect(entry),
          },
    hud:
      hud === null
        ? null
        : {
            hidden: hud.hasAttribute('hidden'),
            display: display(hud),
            visible: visible(hud),
            rect: rect(hud),
            player1Label: text(player1Label),
            player2Label: text(player2Label),
            player1Score: text(player1Score),
            player2Score: text(player2Score),
            pauseText: text(pause),
          },
    result:
      overlay === null
        ? null
        : {
            hidden: overlay.hasAttribute('hidden'),
            visible: visible(overlay),
            title: text(resultTitle),
            playAgain:
              playAgain === null
                ? null
                : { text: text(playAgain), rect: rect(playAgain), visible: visible(playAgain) },
            backToLobby:
              backToLobby === null
                ? null
                : { text: text(backToLobby), rect: rect(backToLobby), visible: visible(backToLobby) },
          },
    duel: duelSnapshot,
    single:
      single === null
        ? null
        : {
            status: single.status,
            score: single.score,
            snakeLength: single.snake.length,
          },
    storageKeys,
    runSavePresent: storageKeys.includes('playground:v1:snake.run'),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    },
    environment: {
      dark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      locale: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  };
}

function inViewport(rectangle, viewport) {
  return (
    rectangle !== null &&
    rectangle.top >= 0 &&
    rectangle.left >= 0 &&
    rectangle.right <= viewport.width + 0.5 &&
    rectangle.bottom <= viewport.height + 0.5
  );
}

function assertCommon(assert, { probe, errors, viewport }) {
  assert(
    'no-console-or-page-errors',
    errors.length === 0,
    errors.join('; '),
  );
  assert('scenario-hash', probe.hash === SNAKE_HASH, `${probe.hash} !== ${SNAKE_HASH}`);
  assert(
    'viewport-matches',
    probe.viewport.width === viewport.width &&
      probe.viewport.height === viewport.height,
    JSON.stringify(probe.viewport),
  );
  assert(
    'dark-reduced-motion',
    probe.environment.dark && probe.environment.reducedMotion,
    JSON.stringify(probe.environment),
  );
  assert(
    'locale-and-timezone',
    probe.environment.locale === PLAN_1570_CAPTURE_SETTINGS.locale &&
      probe.environment.timezone === PLAN_1570_CAPTURE_SETTINGS.timezoneId,
    JSON.stringify(probe.environment),
  );
  assert(
    'no-horizontal-scroll',
    probe.overflow.scrollWidth <= probe.overflow.clientWidth,
    JSON.stringify(probe.overflow),
  );
  assert('no-run-save-written', probe.runSavePresent === false, probe.storageKeys.join(', '));
}

function assertReady(assert, { probe, errors, viewport, phase }) {
  assertCommon(assert, { probe, errors, viewport });
  assert('game-status-ready', probe.gameStatus === 'ready', String(probe.gameStatus));
  assert(
    'ready-overlay-visible',
    probe.readyOverlay.hidden === false &&
      probe.readyOverlay.visible &&
      probe.readyOverlay.title === '吃掉果实，别撞墙',
    JSON.stringify(probe.readyOverlay),
  );
  assert(
    'single-snake-ready',
    probe.single !== null &&
      probe.single.status === 'ready' &&
      probe.single.score === 0 &&
      probe.single.snakeLength === 3,
    JSON.stringify(probe.single),
  );
  assert(
    'duel-state-null-before-entry',
    probe.duel === null,
    JSON.stringify(probe.duel),
  );
  if (phase === 'before') {
    assert('duel-entry-absent', probe.entry === null, JSON.stringify(probe.entry));
  } else if (viewport.name === DESKTOP_VIEWPORT.name) {
    assert('duel-entry-present', probe.entry !== null, 'entry is missing');
    assert(
      'duel-entry-visible',
      probe.entry.visible === true,
      JSON.stringify(probe.entry),
    );
    assert(
      'duel-entry-copy',
      probe.entry.text === '双人对战',
      String(probe.entry.text),
    );
    assert(
      'duel-entry-at-least-44px',
      probe.entry.rect.height >= 44,
      String(probe.entry.rect.height),
    );
    assert(
      'duel-entry-in-viewport',
      inViewport(probe.entry.rect, probe.viewport),
      JSON.stringify(probe.entry.rect),
    );
    assert(
      'duel-hud-starts-hidden',
      probe.hud !== null && probe.hud.hidden === true && probe.hud.visible === false,
      JSON.stringify(probe.hud),
    );
  } else {
    assert('duel-entry-present', probe.entry !== null, 'entry node is missing');
    assert(
      'duel-entry-hidden-narrow',
      probe.entry.display === 'none' && probe.entry.visible === false,
      JSON.stringify(probe.entry),
    );
  }
}

async function captureReady(
  browser,
  origin,
  phase,
  viewport,
  records,
  assertionsByLabel,
) {
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.dpr,
    colorScheme: PLAN_1570_CAPTURE_SETTINGS.colorScheme,
    reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
    locale: PLAN_1570_CAPTURE_SETTINGS.locale,
    timezoneId: PLAN_1570_CAPTURE_SETTINGS.timezoneId,
  });
  try {
    const page = await context.newPage();
    const errors = attachPageErrorCollectors(page);
    const label = `${phase} ready ${viewport.name}`;
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));
    await page.goto(`${origin}/${SNAKE_HASH}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="snake-game"]', { timeout: 20_000 });
    await page.waitForSelector('[data-testid="overlay"]:not([hidden])', { timeout: 20_000 });
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="snake-game"]')?.dataset.status === 'ready',
      undefined,
      { timeout: 20_000 },
    );
    await settleCapturePaint(page);
    const probe = await page.evaluate(snakeProbe);
    const fileName = `${phase}-ready-${viewport.name}.png`;
    await captureScreenshot(page, fileName, {
      engine: 'chromium',
      fullPage: viewport.fullPage,
      outputDir: TEMP_PATH,
      colorScheme: PLAN_1570_CAPTURE_SETTINGS.colorScheme,
      reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
      stable: true,
    });
    const bytes = readFileSync(join(TEMP_PATH, fileName));
    const size = screenshotSize(bytes);
    const { assertions, assert } = createAssertionRecorder(label);
    assertReady(assert, { probe, errors, viewport, phase });
    assert(
      'png-dimensions',
      size.width === viewport.width && size.height === viewport.height,
      `${String(size.width)}x${String(size.height)}`,
    );
    assertionsByLabel[label] = assertions;
    records.push({
      fileName,
      file: `${EVIDENCE_DIR}/${fileName}`,
      phase,
      scene: 'ready',
      viewport: viewport.name,
      viewportPixels: { width: viewport.width, height: viewport.height },
      dpr: viewport.dpr,
      fullPage: viewport.fullPage,
      width: size.width,
      height: size.height,
      bytes: bytes.length,
      sha256: sha256(bytes),
      probe,
      assertions,
    });
  } finally {
    await context.close();
  }
}

async function openFreshDuelPage(browser) {
  const viewport = DESKTOP_VIEWPORT;
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.dpr,
    colorScheme: PLAN_1570_CAPTURE_SETTINGS.colorScheme,
    reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
    locale: PLAN_1570_CAPTURE_SETTINGS.locale,
    timezoneId: PLAN_1570_CAPTURE_SETTINGS.timezoneId,
  });
  try {
    return await context.newPage();
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function prepareClockDuelPage(page, origin) {
  await page.clock.install({ time: new Date(FIXED_CLOCK) });
  await page.goto(`${origin}/${SNAKE_HASH}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="snake-duel-start"]', { timeout: 20_000 });
  await page.waitForSelector('[data-testid="overlay"]:not([hidden])', { timeout: 20_000 });
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="snake-game"]')?.dataset.status === 'ready',
    undefined,
    { timeout: 20_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  // Pause at a fixed target derived from FIXED_CLOCK; reading Date.now() from
  // the running fake clock and passing it back to pauseAt races the clock's
  // own advance (`Cannot fast-forward to the past`).
  await pauseCaptureClock(page, FIXED_CLOCK);
}

/**
 * Replay one duel scene on a fresh page per sample until its PNG bytes match
 * the committed evidence sha256 (Issue #1849).
 *
 * Chromium can rasterise the HUD / button border edges with a byte-stable
 * 1-LSB variant, so a stable-frame gate on one page cannot recover the
 * committed variant. `captureManifestedScreenshot` opens a fresh page for each
 * sample and only hands a matching sample to `write`; the write goes to
 * TEMP_PATH, so a run that never matches throws before main() publishes any
 * PNG, report or product-tree manifest to the evidence directory.
 *
 * The page-opening, scene-preparation and write hooks are injectable so the
 * unit test can run this exact resampler against fake pages and prove that a
 * miss never writes while a match only reaches the temporary capture path.
 */
export async function resampleDuelScreenshot(
  browser,
  origin,
  { fileName, expectedSha256, replay },
  {
    openPage = () => openFreshDuelPage(browser),
    preparePage = async (page) => {
      const errors = attachPageErrorCollectors(page);
      await prepareClockDuelPage(page, origin);
      await replay(page);
      return { probe: await page.evaluate(snakeProbe), errors };
    },
    writeScreenshot = (page, bytes) =>
      captureScreenshot(page, fileName, {
        engine: 'chromium',
        fullPage: DESKTOP_VIEWPORT.fullPage,
        outputDir: TEMP_PATH,
        colorScheme: PLAN_1570_CAPTURE_SETTINGS.colorScheme,
        reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
        stable: false,
        capturedBytes: bytes,
      }),
  } = {},
) {
  const viewport = DESKTOP_VIEWPORT;
  let sample = null;
  await captureManifestedScreenshot({
    name: fileName,
    engine: 'chromium',
    fullPage: viewport.fullPage,
    expectedSha256,
    attempts: MANIFEST_CAPTURE_ATTEMPTS,
    missHint: DUEL_MISS_HINT,
    openPage,
    prepare: async (page) => {
      sample = await preparePage(page);
    },
    closePage: (page) => page.context().close(),
    write: writeScreenshot,
  });
  check(sample !== null, `${fileName}: the resampler returned without a sample`);
  return sample;
}

async function captureProgress(browser, origin, records, assertionsByLabel) {
  const viewport = DESKTOP_VIEWPORT;
  const label = `after duel-progress ${viewport.name}`;
  const fileName = `after-duel-progress-${viewport.name}.png`;
  const { probe, errors } = await resampleDuelScreenshot(browser, origin, {
    fileName,
    expectedSha256: DUEL_PROGRESS_SHA256,
    replay: async (page) => {
      await page.evaluate(() => {
        const start = document.querySelector('[data-testid="snake-duel-start"]');
        if (!(start instanceof HTMLElement)) {
          throw new Error('duel entry is missing');
        }
        start.click();
      });
      await page.clock.runFor(PROGRESS_ADVANCE_MS);
    },
  });
  const bytes = readFileSync(join(TEMP_PATH, fileName));
  const size = screenshotSize(bytes);
  const { assertions, assert } = createAssertionRecorder(label);
  assertCommon(assert, { probe, errors, viewport, phase: 'after' });
  assert('game-status-running', probe.gameStatus === 'running', String(probe.gameStatus));
  assert(
    'duel-snapshot-running',
    probe.duel !== null &&
      probe.duel.status === 'running' &&
      probe.duel.winner === null,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-two-snakes-alive',
    probe.duel !== null &&
      probe.duel.player1.alive === true &&
      probe.duel.player2.alive === true &&
      probe.duel.player1.snake.length >= 4 &&
      probe.duel.player2.snake.length === 3,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-two-snakes-moved',
    probe.duel !== null &&
      probe.duel.player1.snake[0].x === 8 &&
      probe.duel.player1.snake[0].y === 10 &&
      probe.duel.player2.snake[0].x === 11 &&
      probe.duel.player2.snake[0].y === 10,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-scores',
    probe.duel !== null &&
      probe.duel.player1.score === 10 &&
      probe.duel.player2.score === 0,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-hud-visible',
    probe.hud !== null &&
      probe.hud.hidden === false &&
      probe.hud.visible === true &&
      probe.hud.player1Label === '玩家 1' &&
      probe.hud.player2Label === '玩家 2' &&
      probe.hud.player1Score === '10' &&
      probe.hud.player2Score === '0' &&
      probe.hud.pauseText === '暂停',
    JSON.stringify(probe.hud),
  );
  assert(
    'duel-result-hidden',
    probe.result !== null && probe.result.hidden === true && probe.result.visible === false,
    JSON.stringify(probe.result),
  );
  assert(
    'png-dimensions',
    size.width === viewport.width && size.height === viewport.height,
    `${String(size.width)}x${String(size.height)}`,
  );
  assertionsByLabel[label] = assertions;
  records.push({
    fileName,
    file: `${EVIDENCE_DIR}/${fileName}`,
    phase: 'after',
    scene: 'duel-progress',
    viewport: viewport.name,
    viewportPixels: { width: viewport.width, height: viewport.height },
    dpr: viewport.dpr,
    fullPage: viewport.fullPage,
    advanceMs: PROGRESS_ADVANCE_MS,
    width: size.width,
    height: size.height,
    bytes: bytes.length,
    sha256: sha256(bytes),
    probe,
    assertions,
  });
}

async function captureResult(browser, origin, records, assertionsByLabel) {
  const viewport = DESKTOP_VIEWPORT;
  const label = `after duel-result ${viewport.name}`;
  const fileName = `after-duel-result-${viewport.name}.png`;
  const { probe, errors } = await resampleDuelScreenshot(browser, origin, {
    fileName,
    expectedSha256: DUEL_RESULT_SHA256,
    replay: async (page) => {
      await page.evaluate(() => {
        const start = document.querySelector('[data-testid="snake-duel-start"]');
        if (!(start instanceof HTMLElement)) {
          throw new Error('duel entry is missing');
        }
        start.click();
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            code: 'KeyW',
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await page.clock.runFor(RESULT_ADVANCE_MS);
    },
  });
  const bytes = readFileSync(join(TEMP_PATH, fileName));
  const size = screenshotSize(bytes);
  const { assertions, assert } = createAssertionRecorder(label);
  assertCommon(assert, { probe, errors, viewport, phase: 'after' });
  assert('game-status-gameover', probe.gameStatus === 'gameover', String(probe.gameStatus));
  assert(
    'duel-snapshot-over-player1-wins',
    probe.duel !== null &&
      probe.duel.status === 'over' &&
      probe.duel.winner === 'player1' &&
      probe.duel.player1.alive === true &&
      probe.duel.player2.alive === false,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-result-title',
    probe.result !== null &&
      probe.result.hidden === false &&
      probe.result.visible === true &&
      probe.result.title === '玩家 1 胜',
    JSON.stringify(probe.result),
  );
  assert(
    'duel-result-actions',
    probe.result !== null &&
      probe.result.playAgain !== null &&
      probe.result.playAgain.visible === true &&
      probe.result.playAgain.text === '再来一局' &&
      probe.result.playAgain.rect.height >= 44 &&
      inViewport(probe.result.playAgain.rect, probe.viewport) &&
      probe.result.backToLobby !== null &&
      probe.result.backToLobby.visible === true &&
      probe.result.backToLobby.text === '返回大厅' &&
      probe.result.backToLobby.rect.height >= 44 &&
      inViewport(probe.result.backToLobby.rect, probe.viewport),
    JSON.stringify(probe.result),
  );
  assert(
    'duel-hud-scores',
    probe.hud !== null &&
      probe.hud.visible === true &&
      probe.hud.player1Label === '玩家 1' &&
      probe.hud.player2Label === '玩家 2' &&
      probe.hud.player1Score === '10' &&
      probe.hud.player2Score === '0',
    JSON.stringify(probe.hud),
  );
  assert(
    'png-dimensions',
    size.width === viewport.width && size.height === viewport.height,
    `${String(size.width)}x${String(size.height)}`,
  );
  assertionsByLabel[label] = assertions;
  records.push({
    fileName,
    file: `${EVIDENCE_DIR}/${fileName}`,
    phase: 'after',
    scene: 'duel-result',
    viewport: viewport.name,
    viewportPixels: { width: viewport.width, height: viewport.height },
    dpr: viewport.dpr,
    fullPage: viewport.fullPage,
    advanceMs: RESULT_ADVANCE_MS,
    width: size.width,
    height: size.height,
    bytes: bytes.length,
    sha256: sha256(bytes),
    probe,
    assertions,
  });
}

async function capturePhase(browser, phase, root, productTree, records, assertionsByLabel) {
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  const server = startPreview(root, { port: PORT });
  try {
    await waitForPreviewServer(server, {
      origin: ORIGIN,
      port: PORT,
      serverName: 'preview',
    });
    for (const viewport of VIEWPORTS) {
      await captureReady(browser, ORIGIN, phase, viewport, records, assertionsByLabel);
    }
    if (phase === 'after') {
      await captureProgress(browser, ORIGIN, records, assertionsByLabel);
      await captureResult(browser, ORIGIN, records, assertionsByLabel);
    }
    console.log(
      `captured ${phase} (${productTree.commit.slice(0, 8)}) at ${String(records.length)} total captures`,
    );
  } finally {
    await stopPreview(server);
  }
}

async function main() {
  check(
    existsSync(join(BEFORE_PATH, 'package.json')),
    `missing before product tree at ${BEFORE_ROOT}; prepare it with git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
  );
  check(
    existsSync(join(AFTER_PATH, 'package.json')),
    `missing after product tree at ${AFTER_ROOT}; prepare it with git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
  );

  const beforeTree = prepareTree(BEFORE_PATH, 'before', {
    commits: { before: BEFORE_COMMIT, after: AFTER_COMMIT },
    requiredFiles: SOURCE_FILES,
  });
  const afterTree = prepareTree(AFTER_PATH, 'after', {
    commits: { before: BEFORE_COMMIT, after: AFTER_COMMIT },
    requiredFiles: SOURCE_FILES,
  });
  check(
    beforeTree.productTreeSha256 === BEFORE_PRODUCT_TREE_SHA256 &&
      beforeTree.fileCount === BEFORE_FILE_COUNT,
    `before product tree drifted: ${beforeTree.productTreeSha256} / ${String(beforeTree.fileCount)} files`,
  );
  check(
    afterTree.productTreeSha256 === AFTER_PRODUCT_TREE_SHA256 &&
      afterTree.fileCount === AFTER_FILE_COUNT,
    `after product tree drifted: ${afterTree.productTreeSha256} / ${String(afterTree.fileCount)} files`,
  );
  const beforeManifest = createProductTreeManifest(BEFORE_PATH, BEFORE_COMMIT);
  const afterManifest = createProductTreeManifest(AFTER_PATH, AFTER_COMMIT);
  check(
    digestProductTreeFiles(beforeManifest.files) === BEFORE_PRODUCT_TREE_SHA256,
    'before product tree manifest digest mismatch',
  );
  check(
    digestProductTreeFiles(afterManifest.files) === AFTER_PRODUCT_TREE_SHA256,
    'after product tree manifest digest mismatch',
  );
  check(
    beforeManifest.fileCount === BEFORE_FILE_COUNT &&
      afterManifest.fileCount === AFTER_FILE_COUNT,
    'product tree manifest file count mismatch',
  );

  check(
    beforeTree.productTreeSha256 !== afterTree.productTreeSha256,
    'before and after product trees must differ',
  );

  buildTree(BEFORE_PATH, `before ${BEFORE_SHORT}`);
  buildTree(AFTER_PATH, `after ${AFTER_SHORT}`);

  rmSync(TEMP_PATH, { recursive: true, force: true });
  mkdirSync(TEMP_PATH, { recursive: true });

  const captures = [];
  const assertions = {};
  let browser;
  try {
    browser = await launchCaptureBrowser('chromium');
    const environment = buildCaptureEnvironment({
      browserVersion: browser.version(),
      theme: PLAN_1570_CAPTURE_ENVIRONMENT.theme,
      reducedMotion: PLAN_1570_CAPTURE_ENVIRONMENT.reducedMotion,
      locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
      timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
    });
    check(
      environment.source === 'container',
      'evidence must be captured inside the fixed Playwright container (npm run screenshots:container)',
    );

    await capturePhase(browser, 'before', BEFORE_PATH, beforeTree, captures, assertions);
    await capturePhase(browser, 'after', AFTER_PATH, afterTree, captures, assertions);
    assertAllDeclaredCaptureTargets(DECLARED_TARGETS);

    const report = {
      script: SCRIPT_NAME,
      issue: 1694,
      subtask: 't2',
      title: '贪食蛇双人同屏真实 Before / After 证据（Issue #1694 / 子任务 t2）',
      captureCommand: CAPTURE_COMMAND,
      baselineCommit: BEFORE_COMMIT,
      baselineShort: BEFORE_SHORT,
      afterCommit: AFTER_COMMIT,
      afterShort: AFTER_SHORT,
      provenance: {
        before: {
          root: BEFORE_ROOT,
          commit: BEFORE_COMMIT,
          short: BEFORE_SHORT,
          productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
          fileCount: BEFORE_FILE_COUNT,
          manifest: BEFORE_PRODUCT_TREE_NAME,
          sources: sourceHashes(beforeManifest),
        },
        after: {
          root: AFTER_ROOT,
          commit: AFTER_COMMIT,
          short: AFTER_SHORT,
          productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
          fileCount: AFTER_FILE_COUNT,
          manifest: AFTER_PRODUCT_TREE_NAME,
          sources: sourceHashes(afterManifest),
        },
      },
      environment,
      clock: FIXED_CLOCK,
      seed: SEED,
      page: SNAKE_HASH,
      viewports: VIEWPORTS.map((viewport) => ({
        name: viewport.name,
        width: viewport.width,
        height: viewport.height,
        dpr: viewport.dpr,
        fullPage: viewport.fullPage,
      })),
      scenarios: [
        {
          scene: 'ready',
          name: '开始层（READY）',
          url: SNAKE_HASH,
          phases: ['before', 'after'],
          viewports: VIEWPORTS.map((viewport) => viewport.name),
          steps: [
            '打开固定 debug URL，等待 snake-game 进入 ready 且 READY 覆盖层可见',
            'dark / prefers-reduced-motion: reduce / zh-CN / UTC / 固定时钟',
            'Before：桌面与窄屏都没有 snake-duel-start；After：桌面入口可见且高 ≥44px，窄屏被样式隐藏',
          ],
        },
        {
          scene: 'duel-progress',
          name: '双人对局进行中',
          url: SNAKE_HASH,
          phases: ['after'],
          viewports: [DESKTOP_VIEWPORT.name],
          advanceMs: PROGRESS_ADVANCE_MS,
          steps: [
            '在固定时钟里点击 snake-duel-start 进入双人局，不按任何方向键',
            'Playwright clock.runFor(480) 确定性推进到玩家 1 吃到开局果实后的运行态',
            '两条蛇都存活，玩家 1 得分 10、玩家 2 得分 0，HUD 显示「玩家 1」「玩家 2」与暂停按钮「暂停」',
          ],
        },
        {
          scene: 'duel-result',
          name: '双人结算层（玩家 1 胜）',
          url: SNAKE_HASH,
          phases: ['after'],
          viewports: [DESKTOP_VIEWPORT.name],
          advanceMs: RESULT_ADVANCE_MS,
          steps: [
            '同一固定时钟里点击入口后立刻向玩家 2 发送 W，让其向上撞墙',
            'Playwright clock.runFor(2000) 确定性推进到结算态',
            '标题「玩家 1 胜」，「再来一局」「返回大厅」可见、高 ≥44px 且在视口内，HUD 分数为 10 / 0',
          ],
        },
      ],
      captures,
      assertions,
    };

    mkdirSync(EVIDENCE_PATH, { recursive: true });
    for (const row of captures) {
      renameSync(join(TEMP_PATH, row.fileName), join(EVIDENCE_PATH, row.fileName));
    }
    writeReportAtomically(join(EVIDENCE_PATH, REPORT_NAME), report);
    writeReportAtomically(
      join(EVIDENCE_PATH, BEFORE_PRODUCT_TREE_NAME),
      beforeManifest,
    );
    writeReportAtomically(
      join(EVIDENCE_PATH, AFTER_PRODUCT_TREE_NAME),
      afterManifest,
    );
    rmSync(TEMP_PATH, { recursive: true, force: true });
    console.log(
      `wrote ${String(captures.length)} captures, ${REPORT_NAME} and both product-tree manifests to ${EVIDENCE_DIR}`,
    );
  } finally {
    rmSync(TEMP_PATH, { recursive: true, force: true });
    await closeCaptureBrowser(browser);
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  await main();
}
