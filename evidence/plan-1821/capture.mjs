#!/usr/bin/env node
/**
 * Real Before / After evidence for the Tetris two-player (duel) DOM view
 * (Issue #1821 / subtask t2).
 *
 * - before: the fixed baseline b1883c98, before #1836 wired the duel DOM view.
 *   It has no duel modules at all: the Tetris ready layer has no
 *   `tetris-duel-start` two-player entry and no duel HUD or settlement layer;
 *   only single-player Tetris is visible.
 * - after: the current product tree 9c65177b (the main tree that carries the
 *   #1836 duel DOM view plus the #1834 responsive CSS and the #1842 shared CSS
 *   contract test helper; the evidence commit itself does not change the
 *   product tree). The ready layer exposes the desktop-only
 *   `tetris-duel-start` entry, a round in progress paints both boards and both
 *   players' labels, scores, line counts and the garbage row sent to player 2,
 *   and a finished round paints the `tetris-duel-result` settlement layer with
 *   「玩家 1 胜」and「再来一局」/「返回大厅」.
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
 *   mkdir -p .plan/plan-1821-before .plan/plan-1821-after
 *   git archive b1883c982ffe52b93d087fa48c1b5eb57a013f84 | tar -x -C .plan/plan-1821-before
 *   git archive 9c65177b6a26c4c1b54fccd2e3e6f16c955c4263 | tar -x -C .plan/plan-1821-after
 *
 * Then run through the fixed container entry:
 *
 *   npm run deps:worktree # in a generated worktree
 *   npm run screenshots:container -- evidence/plan-1821/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-1821/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1821';
const REPORT_NAME = 'capture-report.json';
const BEFORE_PRODUCT_TREE_NAME = 'before-product-tree.json';
const AFTER_PRODUCT_TREE_NAME = 'after-product-tree.json';
const TEMP_DIR = '.plan/plan-1821-captures';
const DEFAULT_PREVIEW_PORT = 4842;
const BEFORE_ROOT = '.plan/plan-1821-before';
const AFTER_ROOT = '.plan/plan-1821-after';
const BEFORE_COMMIT = 'b1883c982ffe52b93d087fa48c1b5eb57a013f84';
const AFTER_COMMIT = '9c65177b6a26c4c1b54fccd2e3e6f16c955c4263';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const BEFORE_PRODUCT_TREE_SHA256 =
  'f2a41757785c6f6bd9196ee63d3fad1ab0123f58e766cc232327dc6d117023aa';
const AFTER_PRODUCT_TREE_SHA256 =
  '033f2bed926989160e0ce9ce86ee7ef3909d08530a96a4960b2704f00f030d92';
const BEFORE_FILE_COUNT = 171;
const AFTER_FILE_COUNT = 176;
// Committed sha256 values of the two duel-state PNGs (Issue #1848). Chromium
// can rasterise their HUD / button border edges with byte-stable anti-aliasing
// variants that depend on host load: the progress image has a second stable
// variant (`9bc760fc...`, 14 differing pixels in one rounded-corner region,
// maximum channel difference 10) that can persist for every fresh page of a run. Both the canonical committed bytes and
// the documented equivalent are accepted as a valid sample; only the canonical
// bytes are ever written, so a run that observes the equivalent still leaves the
// committed evidence, report and manifests byte-identical. An unlisted variant
// or a scene change fails after the fresh-page budget without writing that
// evidence file.
const DUEL_PROGRESS_SHA256 =
  '2498d6a2da08695aa3e9799092607a7b4d88cf43ec2f6db0bf358a97a36f3179';
const DUEL_PROGRESS_EQUIVALENT_SHA256S = Object.freeze([
  '9bc760fc20935c61c03c6fee25d6e7c3e441f159f4b29f8fde1f82fb13a97453',
]);
const DUEL_RESULT_SHA256 =
  '4b3a3122864d25ce730c2a4b4df524737de67ee137ba630166b88fcaa6979738';
const DUEL_RESULT_EQUIVALENT_SHA256S = Object.freeze([]);
const FIXED_CLOCK = '2026-12-24T12:00:00Z';
const SEED = 37;
const TETRIS_HASH = `#/games/tetris?debug=1&seed=${String(SEED)}`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const PROGRESS_ADVANCE_MS = 50;
const RESULT_ADVANCE_MS = 50;
const BOARD_WIDTH = 10;
const BOARD_HEIGHT = 20;
const emptyRow = '.'.repeat(BOARD_WIDTH);
const emptyBoardParam = Array.from({ length: BOARD_HEIGHT }, () => emptyRow).join('/');
const bottomGapBoardParam = [
  ...Array.from({ length: BOARD_HEIGHT - 2 }, () => emptyRow),
  `${'I'.repeat(BOARD_WIDTH - 2)}..`,
  `${'I'.repeat(BOARD_WIDTH - 2)}..`,
].join('/');
const fullBoardParam = Array.from(
  { length: BOARD_HEIGHT },
  () => 'T'.repeat(BOARD_WIDTH),
).join('/');
const PROGRESS_HASH =
  `${TETRIS_HASH}&p1Board=${bottomGapBoardParam}&p2Board=${emptyBoardParam}` +
  '&p1Piece=O&p2Piece=T&p1Next=T,O&p2Next=Z,J';
const RESULT_HASH = `${TETRIS_HASH}&p2Board=${fullBoardParam}`;
const PROGRESS_KEYS = Object.freeze([
  'ArrowRight',
  'ArrowRight',
  'ArrowRight',
  'ArrowRight',
  'Space',
]);
const SOURCE_FILES = Object.freeze([
  'src/games/tetris/tetris-view.ts',
  'src/games/tetris/tetris.css',
  'src/games/tetris/duel.ts',
  'src/games/tetris/duel-scene.ts',
  'src/games/tetris/duel-view-contract.ts',
  'src/games/tetris/duel-view-copy.ts',
]);
const BEFORE_REQUIRED_FILES = Object.freeze([
  'src/games/tetris/tetris-view.ts',
  'src/games/tetris/tetris.css',
]);
const AFTER_REQUIRED_FILES = SOURCE_FILES;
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
 * Browser-side probe for the Tetris ready / duel / settlement layers.
 *
 * Self-contained so it can be passed straight to `page.evaluate`. Everything
 * it reports is read-only: no clicks, key presses, storage writes or clock
 * changes happen here.
 */
function tetrisProbe() {
  const root = document.querySelector('[data-testid="tetris-game"]');
  const overlay = document.querySelector('[data-testid="overlay"]');
  const overlayKicker = document.querySelector('[data-testid="overlay-kicker"]');
  const overlayTitle = document.querySelector('[data-testid="overlay-title"]');
  const entry = document.querySelector('[data-testid="tetris-duel-start"]');
  const hud = document.querySelector('[data-testid="duel-hud"]');
  const duelOverlay = document.querySelector('[data-testid="duel-overlay"]');
  const player1Label = document.querySelector('[data-testid="duel-player1-label"]');
  const player2Label = document.querySelector('[data-testid="duel-player2-label"]');
  const player1Score = document.querySelector('[data-testid="duel-player1-score"]');
  const player2Score = document.querySelector('[data-testid="duel-player2-score"]');
  const player1Lines = document.querySelector('[data-testid="duel-player1-lines"]');
  const player2Lines = document.querySelector('[data-testid="duel-player2-lines"]');
  const player1Next = document.querySelector('[data-testid="duel-player1-next"]');
  const player2Next = document.querySelector('[data-testid="duel-player2-next"]');
  const pause = document.querySelector('[data-testid="duel-pause"]');
  const restart = document.querySelector('[data-testid="duel-restart"]');
  const resultTitle = document.querySelector('[data-testid="tetris-duel-result-title"]');
  const playAgain = document.querySelector('[data-testid="duel-play-again"]');
  const backToLobby = document.querySelector('[data-testid="duel-back-to-lobby"]');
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
  const boardRow = (row) =>
    row
      .map((cell) => (cell === null ? '.' : cell === 'garbage' ? 'g' : cell))
      .join('');
  const playerSummary = (player) => ({
    score: player.score,
    lines: player.lines,
    level: player.level,
    alive: player.alive,
    next: player.next,
    activeType: player.active?.type ?? null,
    pendingGarbage: player.pendingGarbage,
    garbageRows: player.board.filter((row) => row.includes('garbage')).length,
    garbageCells: player.board.reduce(
      (total, row) => total + row.filter((cell) => cell === 'garbage').length,
      0,
    ),
    board: player.board.map(boardRow),
  });
  const duelSnapshot =
    duelApi === null
      ? null
      : {
          width: duelApi.width,
          height: duelApi.height,
          status: duelApi.status,
          winner: duelApi.winner,
          player1: playerSummary(duelApi.player1),
          player2: playerSummary(duelApi.player2),
        };
  const action = (element) =>
    element === null
      ? null
      : { text: text(element), rect: rect(element), visible: visible(element) };
  return {
    title: document.title,
    hash: window.location.hash,
    gameStatus: root?.getAttribute('data-status') ?? null,
    readyOverlay: {
      hidden: overlay?.hasAttribute('hidden') ?? null,
      visible: visible(overlay),
      kicker: text(overlayKicker),
      title: text(overlayTitle),
    },
    entry:
      entry === null
        ? null
        : {
            hidden: entry.hasAttribute('hidden'),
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
            player1Lines: text(player1Lines),
            player2Lines: text(player2Lines),
            player1Next: text(player1Next),
            player2Next: text(player2Next),
            pauseText: text(pause),
            restartText: text(restart),
            pause: action(pause),
            restart: action(restart),
          },
    result:
      duelOverlay === null
        ? null
        : {
            hidden: duelOverlay.hasAttribute('hidden'),
            visible: visible(duelOverlay),
            title: text(resultTitle),
            playAgain: action(playAgain),
            backToLobby: action(backToLobby),
          },
    duel: duelSnapshot,
    single:
      single === null
        ? null
        : {
            status: single.status,
            score: single.score,
            lines: single.lines,
            level: single.level,
          },
    storageKeys,
    runSavePresent: storageKeys.includes('playground:v1:tetris.run'),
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

function assertCommon(assert, { probe, errors, viewport, expectedHash }) {
  assert(
    'no-console-or-page-errors',
    errors.length === 0,
    errors.join('; '),
  );
  assert(
    'scenario-hash',
    probe.hash === expectedHash,
    `${probe.hash} !== ${expectedHash}`,
  );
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
  assert(
    'no-run-save-written',
    probe.runSavePresent === false,
    probe.storageKeys.join(', '),
  );
  const unexpectedKeys = probe.storageKeys.filter(
    (key) => key !== 'playground:v1:tetris.lastPlayed',
  );
  assert(
    'no-duel-storage-write',
    unexpectedKeys.length === 0,
    unexpectedKeys.join(', '),
  );
}

function assertReady(assert, { probe, errors, viewport, phase }) {
  assertCommon(assert, {
    probe,
    errors,
    viewport,
    expectedHash: TETRIS_HASH,
  });
  assert('game-status-ready', probe.gameStatus === 'ready', String(probe.gameStatus));
  assert(
    'ready-overlay-visible',
    probe.readyOverlay.hidden === false &&
      probe.readyOverlay.visible &&
      probe.readyOverlay.kicker === 'READY' &&
      probe.readyOverlay.title === '堆出你的最高分',
    JSON.stringify(probe.readyOverlay),
  );
  assert(
    'single-tetris-ready',
    probe.single !== null &&
      probe.single.status === 'ready' &&
      probe.single.score === 0 &&
      probe.single.lines === 0 &&
      probe.single.level === 1,
    JSON.stringify(probe.single),
  );
  assert(
    'duel-state-null-before-entry',
    probe.duel === null,
    JSON.stringify(probe.duel),
  );
  if (phase === 'before') {
    assert('duel-entry-absent', probe.entry === null, JSON.stringify(probe.entry));
    assert('duel-hud-absent', probe.hud === null, JSON.stringify(probe.hud));
    assert('duel-result-absent', probe.result === null, JSON.stringify(probe.result));
  } else if (viewport.name === DESKTOP_VIEWPORT.name) {
    assert('duel-entry-present', probe.entry !== null, 'entry is missing');
    assert(
      'duel-entry-visible',
      probe.entry.visible === true && probe.entry.hidden === false,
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
      probe.hud !== null &&
        probe.hud.hidden === true &&
        probe.hud.visible === false &&
        probe.hud.player1Label === '玩家 1' &&
        probe.hud.player2Label === '玩家 2',
      JSON.stringify(probe.hud),
    );
    assert(
      'duel-result-starts-hidden',
      probe.result !== null &&
        probe.result.hidden === true &&
        probe.result.visible === false,
      JSON.stringify(probe.result),
    );
  } else {
    assert('duel-entry-present', probe.entry !== null, 'entry node is missing');
    assert(
      'duel-entry-hidden-narrow',
      probe.entry.display === 'none' && probe.entry.visible === false,
      JSON.stringify(probe.entry),
    );
    assert(
      'duel-hud-starts-hidden',
      probe.hud !== null &&
        probe.hud.hidden === true &&
        probe.hud.visible === false,
      JSON.stringify(probe.hud),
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
    await page.goto(`${origin}/${TETRIS_HASH}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="tetris-game"]', { timeout: 20_000 });
    await page.waitForSelector('[data-testid="overlay"]:not([hidden])', {
      timeout: 20_000,
    });
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="tetris-game"]')?.dataset.status ===
        'ready',
      undefined,
      { timeout: 20_000 },
    );
    await settleCapturePaint(page);
    const probe = await page.evaluate(tetrisProbe);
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

/**
 * Open a brand-new desktop context and page for one resample attempt.
 *
 * Every call creates its own context via `createDesktopContext`, never reusing
 * a cached context or page: a new context is what lets Chromium redraw the HUD
 * and button borders on a fresh compositor state (Issue #1848). The resampler
 * calls this fresh for every sample, and the unit test exercises it through
 * the default `openPage` hook with a fake browser to assert one new context +
 * one new page per call.
 */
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

async function prepareClockDuelPage(page, origin, hash) {
  await page.clock.install({ time: new Date(FIXED_CLOCK) });
  await page.goto(`${origin}/${hash}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="tetris-duel-start"]', {
    timeout: 20_000,
  });
  await page.waitForSelector('[data-testid="overlay"]:not([hidden])', {
    timeout: 20_000,
  });
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="tetris-game"]')?.dataset.status ===
      'ready',
    undefined,
    { timeout: 20_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  // Pause at a fixed target derived from FIXED_CLOCK; reading Date.now() from
  // the running fake clock and passing it back to pauseAt races the clock's
  // own advance (`Cannot fast-forward to the past`).
  await pauseCaptureClock(page, FIXED_CLOCK);
}

async function clickDuelStart(page) {
  await page.evaluate(() => {
    const start = document.querySelector('[data-testid="tetris-duel-start"]');
    if (!(start instanceof HTMLElement)) {
      throw new Error('duel entry is missing');
    }
    start.click();
  });
}

/**
 * Replay the fixed duel-progress scene: enter the duel, hard-drop the two
 * bottom rows with the fixed keys and advance one frame on the fake clock.
 * Exported so the unit test can drive the real default replay path.
 */
export async function replayProgressDuelScene(page) {
  await clickDuelStart(page);
  for (const key of PROGRESS_KEYS) {
    await page.keyboard.press(key);
  }
  await page.clock.runFor(PROGRESS_ADVANCE_MS);
}

/**
 * Replay the fixed duel-result scene: enter the duel with the full `p2Board`
 * and advance one frame so player 2 tops out. Exported for the default-path
 * unit test.
 */
export async function replayResultDuelScene(page) {
  await clickDuelStart(page);
  await page.clock.runFor(RESULT_ADVANCE_MS);
}

/**
 * Replay one duel scene on a fresh page per sample until its PNG bytes match
 * the committed evidence sha256 or one of the documented byte-stable
 * equivalent raster variants (Issue #1848).
 *
 * Chromium can rasterise the HUD / button border edges with byte-stable
 * anti-aliasing variants under different host load, so a stable-frame gate on one page cannot
 * recover the committed variant, and a single variant can dominate every fresh
 * page of a run. Each attempt opens a fresh page; a canonical match is written
 * to TEMP_PATH, while an accepted equivalent is not written at all so the
 * committed canonical PNG, report and manifests stay byte-identical. A run
 * that produces only unlisted bytes fails before main() publishes anything.
 *
 * The page-opening, scene-preparation and write hooks are injectable so the
 * unit test can run this exact resampler, and the default hooks are exercised
 * with a fake browser/page to cover the real opener, clock preparation, replay
 * and probe paths.
 */
export async function resampleDuelScreenshot(
  browser,
  origin,
  { fileName, expectedSha256, hash, replay, equivalentSha256s = [] },
  {
    openPage = () => openFreshDuelPage(browser),
    preparePage = async (page) => {
      const errors = attachPageErrorCollectors(page);
      await prepareClockDuelPage(page, origin, hash);
      await replay(page);
      return { probe: await page.evaluate(tetrisProbe), errors };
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
  const equivalents = new Set(equivalentSha256s);
  const observed = [];
  for (let attempt = 1; attempt <= MANIFEST_CAPTURE_ATTEMPTS; attempt += 1) {
    const page = await openPage();
    try {
      const sample = await preparePage(page);
      let bytes;
      try {
        bytes = Buffer.from(
          await page.screenshot({
            fullPage: viewport.fullPage,
            animations: 'disabled',
          }),
        );
      } catch (error) {
        // A page that never settles inside the frame gate is also a transient
        // load symptom; spend another sample instead of aborting the run.
        if (attempt === MANIFEST_CAPTURE_ATTEMPTS) throw error;
        observed.push('unstable');
        console.warn(
          `${fileName} sample ${attempt}/${String(MANIFEST_CAPTURE_ATTEMPTS)} did not produce a stable frame ` +
            `(${error instanceof Error ? error.message : String(error)}); sampling a fresh page.`,
        );
        continue;
      }
      const actualSha256 = sha256(bytes);
      if (actualSha256 === expectedSha256) {
        await writeScreenshot(page, bytes);
        return sample;
      }
      if (equivalents.has(actualSha256)) {
        console.log(
          `${fileName}: accepted byte-stable equivalent raster ${actualSha256}; ` +
            `keeping committed evidence ${expectedSha256}`,
        );
        return sample;
      }
      observed.push(actualSha256);
      console.warn(
        `${fileName} sample ${attempt}/${String(MANIFEST_CAPTURE_ATTEMPTS)} produced ${actualSha256}, ` +
          `not the recorded ${expectedSha256}; sampling a fresh page.`,
      );
    } finally {
      // A close failure must not mask the sample's real error or fail a run
      // whose matched PNG was already written; the next sample opens a fresh
      // page anyway.
      try {
        await page.context().close();
      } catch (error) {
        console.warn(
          `${fileName} could not close the sampled page: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  const acceptedNote =
    equivalentSha256s.length === 0
      ? ''
      : ` or accepted equivalent ${equivalentSha256s.join(', ')}`;
  throw new Error(
    `The capture did not reproduce the recorded ${fileName} sha256 ${expectedSha256}${acceptedNote} in ` +
      `${String(MANIFEST_CAPTURE_ATTEMPTS)} fresh pages ` +
      `(observed: ${observed.join(', ') || 'none'}). No evidence file was written. ` +
      'Re-run when the host load drops; if the page or committed evidence ' +
      'changed intentionally, update the recorded sha256, allowed variants and ' +
      'manifest in the same change.',
  );
}

/**
 * Write a report / manifest only when its serialized bytes differ from the
 * committed file. Duplicate resamples can leave every generated file
 * byte-identical to `evidence/plan-1821/`; skipping the atomic rename then
 * keeps both bytes and mtimes untouched (Issue #1848).
 */
export function writeReportIfChanged(filePath, report) {
  const contents = `${JSON.stringify(report, null, 2)}\n`;
  if (existsSync(filePath) && readFileSync(filePath, 'utf8') === contents) {
    return false;
  }
  writeReportAtomically(filePath, report);
  return true;
}

/**
 * Read the bytes for a duel capture. A canonical sample writes to TEMP_PATH;
 * an accepted equivalent variant writes nothing, so the committed canonical
 * bytes are re-read and re-checked instead of being replaced.
 */
export function readDuelCaptureBytes(fileName, expectedSha256) {
  const sampled = join(TEMP_PATH, fileName);
  if (existsSync(sampled)) {
    const bytes = readFileSync(sampled);
    check(
      sha256(bytes) === expectedSha256,
      `${fileName}: fresh-page sample did not match the committed sha256`,
    );
    return bytes;
  }
  const committedPath = join(EVIDENCE_PATH, fileName);
  check(
    existsSync(committedPath),
    `${fileName}: no fresh sample was written and the committed evidence file is missing`,
  );
  const bytes = readFileSync(committedPath);
  check(
    sha256(bytes) === expectedSha256,
    `${fileName}: committed evidence no longer matches the recorded sha256 ${expectedSha256}`,
  );
  return bytes;
}

async function captureProgress(browser, origin, records, assertionsByLabel) {
  const viewport = DESKTOP_VIEWPORT;
  const label = `after duel-progress ${viewport.name}`;
  const fileName = `after-duel-progress-${viewport.name}.png`;
  const { probe, errors } = await resampleDuelScreenshot(browser, origin, {
    fileName,
    expectedSha256: DUEL_PROGRESS_SHA256,
    equivalentSha256s: DUEL_PROGRESS_EQUIVALENT_SHA256S,
    hash: PROGRESS_HASH,
    replay: replayProgressDuelScene,
  });
  const bytes = readDuelCaptureBytes(fileName, DUEL_PROGRESS_SHA256);
  const size = screenshotSize(bytes);
  const { assertions, assert } = createAssertionRecorder(label);
  assertCommon(assert, {
    probe,
    errors,
    viewport,
    expectedHash: PROGRESS_HASH,
  });
  assert('game-status-running', probe.gameStatus === 'running', String(probe.gameStatus));
  assert(
    'duel-snapshot-running',
    probe.duel !== null &&
      probe.duel.status === 'running' &&
      probe.duel.winner === null &&
      probe.duel.player1.alive === true &&
      probe.duel.player2.alive === true,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-score-and-lines',
    probe.duel !== null &&
      probe.duel.player1.score === 300 &&
      probe.duel.player1.lines === 2 &&
      probe.duel.player2.score === 0 &&
      probe.duel.player2.lines === 0,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-garbage-sent-to-player2',
    probe.duel !== null &&
      probe.duel.player1.pendingGarbage === 0 &&
      probe.duel.player1.garbageRows === 0 &&
      probe.duel.player2.pendingGarbage === 0 &&
      probe.duel.player2.garbageRows === 1 &&
      probe.duel.player2.garbageCells === 9 &&
      probe.duel.player1.board.length === BOARD_HEIGHT &&
      probe.duel.player2.board.length === BOARD_HEIGHT &&
      probe.duel.player2.board[BOARD_HEIGHT - 1].split('').filter((cell) => cell === 'g').length === 9 &&
      probe.duel.player2.board[BOARD_HEIGHT - 1].split('').filter((cell) => cell === '.').length === 1 &&
      probe.duel.player1.board[BOARD_HEIGHT - 1] === emptyRow,
    JSON.stringify(probe.duel),
  );
  assert(
    'duel-hud-visible',
    probe.hud !== null &&
      probe.hud.hidden === false &&
      probe.hud.visible === true &&
      probe.hud.player1Label === '玩家 1' &&
      probe.hud.player2Label === '玩家 2' &&
      probe.hud.player1Score === '300' &&
      probe.hud.player2Score === '0' &&
      probe.hud.player1Lines === '2' &&
      probe.hud.player2Lines === '0' &&
      probe.hud.player1Next === probe.duel?.player1.next &&
      probe.hud.player2Next === probe.duel?.player2.next &&
      probe.hud.pauseText === '暂停' &&
      probe.hud.restartText === '重开',
    JSON.stringify(probe.hud),
  );
  assert(
    'duel-entry-hidden-during-duel',
    probe.entry !== null &&
      probe.entry.hidden === true &&
      probe.entry.visible === false,
    JSON.stringify(probe.entry),
  );
  assert(
    'duel-result-hidden',
    probe.result !== null &&
      probe.result.hidden === true &&
      probe.result.visible === false,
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
    keys: [...PROGRESS_KEYS],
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
    equivalentSha256s: DUEL_RESULT_EQUIVALENT_SHA256S,
    hash: RESULT_HASH,
    replay: replayResultDuelScene,
  });
  const bytes = readDuelCaptureBytes(fileName, DUEL_RESULT_SHA256);
  const size = screenshotSize(bytes);
  const { assertions, assert } = createAssertionRecorder(label);
  assertCommon(assert, {
    probe,
    errors,
    viewport,
    expectedHash: RESULT_HASH,
  });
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
    'duel-hud-visible',
    probe.hud !== null &&
      probe.hud.hidden === false &&
      probe.hud.visible === true &&
      probe.hud.player1Label === '玩家 1' &&
      probe.hud.player2Label === '玩家 2' &&
      probe.hud.player1Score === '0' &&
      probe.hud.player2Score === '0' &&
      probe.hud.pauseText === '暂停' &&
      probe.hud.restartText === '重开',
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

async function capturePhase(
  browser,
  phase,
  root,
  productTree,
  records,
  assertionsByLabel,
) {
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  const server = startPreview(root, { port: PORT });
  try {
    await waitForPreviewServer(server, {
      origin: ORIGIN,
      port: PORT,
      serverName: 'preview',
    });
    for (const viewport of VIEWPORTS) {
      await captureReady(
        browser,
        ORIGIN,
        phase,
        viewport,
        records,
        assertionsByLabel,
      );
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
    requiredFiles: BEFORE_REQUIRED_FILES,
  });
  const afterTree = prepareTree(AFTER_PATH, 'after', {
    commits: { before: BEFORE_COMMIT, after: AFTER_COMMIT },
    requiredFiles: AFTER_REQUIRED_FILES,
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

    await capturePhase(
      browser,
      'before',
      BEFORE_PATH,
      beforeTree,
      captures,
      assertions,
    );
    await capturePhase(
      browser,
      'after',
      AFTER_PATH,
      afterTree,
      captures,
      assertions,
    );
    assertAllDeclaredCaptureTargets(DECLARED_TARGETS);

    const report = {
      script: SCRIPT_NAME,
      issue: 1821,
      subtask: 't2',
      title: '俄罗斯方块双人视图真实 Before / After 证据（Issue #1821 / 子任务 t2）',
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
      page: TETRIS_HASH,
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
          url: TETRIS_HASH,
          phases: ['before', 'after'],
          viewports: VIEWPORTS.map((viewport) => viewport.name),
          steps: [
            '打开固定 debug URL，等待 tetris-game 进入 ready 且 READY 覆盖层可见',
            'dark / prefers-reduced-motion: reduce / zh-CN / UTC / 固定时钟',
            'Before：桌面与窄屏都没有 tetris-duel-start 入口、duel-hud 或 duel-overlay；After：桌面入口可见且高 ≥44px，窄屏被样式隐藏',
          ],
        },
        {
          scene: 'duel-progress',
          name: '双人对局进行中',
          url: PROGRESS_HASH,
          phases: ['after'],
          viewports: [DESKTOP_VIEWPORT.name],
          advanceMs: PROGRESS_ADVANCE_MS,
          keys: [...PROGRESS_KEYS],
          steps: [
            '固定 debug URL 钉住双方开局棋盘、棋子与下一块队列，点击 tetris-duel-start 进入双人局',
            '向玩家 1 发送 ArrowRight ×4 与 Space 硬降，填满并同时消除底部两行；Playwright clock.runFor(50) 推进一帧',
            '玩家 1 得分 300、消行 2 并向玩家 2 发送 1 行垃圾行（底行 9 个实心垃圾格 + 1 个空洞）；HUD 显示「玩家 1」「玩家 2」、双方分数/消行/下一块与「暂停」「重开」',
          ],
        },
        {
          scene: 'duel-result',
          name: '双人结算层（玩家 1 胜）',
          url: RESULT_HASH,
          phases: ['after'],
          viewports: [DESKTOP_VIEWPORT.name],
          advanceMs: RESULT_ADVANCE_MS,
          steps: [
            '固定 debug URL 用满盘 p2Board 让玩家 2 开局即顶出，点击 tetris-duel-start 进入双人局',
            'Playwright clock.runFor(50) 推进一帧',
            '标题「玩家 1 胜」，「再来一局」「返回大厅」可见、高 ≥44px 且在视口内，HUD 分数为 0 / 0',
          ],
        },
      ],
      captures,
      assertions,
      rasterVariants: {
        'after-duel-progress-1440x1000.png': [
          DUEL_PROGRESS_SHA256,
          ...DUEL_PROGRESS_EQUIVALENT_SHA256S,
        ],
        'after-duel-result-1440x1000.png': [
          DUEL_RESULT_SHA256,
          ...DUEL_RESULT_EQUIVALENT_SHA256S,
        ],
      },
    };

    mkdirSync(EVIDENCE_PATH, { recursive: true });
    for (const row of captures) {
      const sampled = join(TEMP_PATH, row.fileName);
      if (existsSync(sampled)) {
        renameSync(sampled, join(EVIDENCE_PATH, row.fileName));
      }
    }
    writeReportIfChanged(join(EVIDENCE_PATH, REPORT_NAME), report);
    writeReportIfChanged(
      join(EVIDENCE_PATH, BEFORE_PRODUCT_TREE_NAME),
      beforeManifest,
    );
    writeReportIfChanged(
      join(EVIDENCE_PATH, AFTER_PRODUCT_TREE_NAME),
      afterManifest,
    );
    rmSync(TEMP_PATH, { recursive: true, force: true });
    console.log(
      `finished ${String(captures.length)} captures; updated or kept ${REPORT_NAME} and both product-tree manifests in ${EVIDENCE_DIR}`,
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
