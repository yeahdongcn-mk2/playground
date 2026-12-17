import { mkdir } from 'node:fs/promises';
import {
  WEBKIT_ENGINE,
  assertAllDeclaredCaptureTargets,
  captureManifestedScreenshot,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  createMobileContext,
  createPhoneContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
  repaintWebkitReadyOverlay,
  settleCapturePaint,
  settleWebkitReadyPaint,
  startPreviewServer,
  stopPreviewServer,
} from './lib/capture-runtime.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from './lib/capture-targets.mjs';
import { assertPortAvailable, parsePreviewPort } from './lib/preview-port.mjs';
import { waitForPreviewServer } from './lib/preview-server.mjs';
import {
  HISTORICAL_OVERWRITE_FLAG,
  guardHistoricalAfterEvidence,
} from './lib/screenshot-evidence.mjs';
import {
  settleBackdropLayersCompositing,
  settleSharedHeaderCompositing,
} from './lib/webkit-compositing-settle.mjs';

/**
 * Capture the Before / After evidence for the 2048 integration PR.
 *
 *   npm run screenshots:2048
 *   BASE_URL=http://127.0.0.1:4184 node scripts/capture-2048-screenshots.mjs --before
 *   npm run screenshots:2048:webkit
 *
 * The after mode builds first (the npm script does) and serves the production
 * preview. The before mode must point BASE_URL at a main baseline preview;
 * main has no 2048 route, so no debug seam is needed there.
 *
 * The preview port is 4183 by default; on a shared host set `PREVIEW_PORT` to a
 * free port instead of editing this file. When that port is already taken, the
 * script fails with an explicit bind error instead of quietly talking to the
 * other server. A preview that exits right after the pre-spawn port probe
 * reports its exit code and stderr instead of being mistaken for the ready
 * server.
 *
 * `--webkit` captures the three stable phone states (ready / playing /
 * gameover) on the iPhone SE WebKit device as `after-2048-<state>-webkit.png`.
 * It is an After-only mode; the desktop and hub evidence stay Chromium.
 *
 * Playing and gameover pin `seed=135` in addition to the board, so the tile
 * spawned after ArrowLeft is deterministic. The WebKit path first loads one
 * throwaway page of the same READY scene: WebKit's first page in a fresh
 * browser can rasterise the sticky header, canvas and overlay backdrops in a
 * subtly different 1-LSB variant.
 *
 * The WebKit ready scene still runs two repaint seams: a scroll round-trip
 * repaints the sticky site header, and hiding the READY overlay for two frames
 * repaints the card and its blurred backdrop. Either can otherwise rasterise in
 * two subtly different ways. The ready sample then reads two byte-identical
 * consecutive screenshots through `captureStableBytes`, so a blurred overlay
 * frame still mid-raster under concurrent host load is not written.
 *
 * Ready is intentionally NOT in the sha256 manifest (Issue #374). Under
 * concurrent host load its header / card raster commits byte-stable 1-LSB
 * variants (`672285de…`, `d8a808b0…`, `1f45d828…`) that fresh pages, fresh
 * browser processes and longer waits do not reliably turn back into the
 * recorded `0ea38c8d…` bytes; a fresh-page resampler only spends its budget and
 * then fails. The one-page stable capture therefore stays the visual evidence,
 * while its fixed environment is still validated against the manifested
 * `after-2048-playing-webkit.png` entry before any byte is written. This keeps
 * a host run from overwriting it while leaving `verify:screenshots:sha256` and
 * `verify:screenshots:repro` to gate the states that are reproducible.
 *
 * playing / gameover already pin the board and key press, but share the sticky
 * header, whose blurred backdrop can still commit a byte-stable 1-LSB variant
 * under concurrent host load. Playing calls `settleSharedHeaderCompositing` as
 * the last paint step; gameover rebuilds the shared header and its own
 * translucent overlay backdrop together with `settleBackdropLayersCompositing`,
 * because sequential single-layer toggles resample the other layer into a
 * different 1-LSB variant. Both are then sampled from a fresh page until their
 * whole-image bytes equal the manifest sha256 (up to
 * `MANIFEST_CAPTURE_ATTEMPTS` pages); a run that never matches fails before
 * writing instead of replacing the evidence. Pass `--allow-new-bytes` for an
 * intentional visual change and the usual manifest update.
 * See docs/screenshots/README.md for the reproducible sha256 procedure and its
 * conditions.
 *
 * The After mode skips the frozen `after-2048-ready-desktop.png` and
 * `after-2048-ready-mobile.png` historical evidence and prints a warning unless
 * `--allow-historical-overwrite` is passed; the playing / gameover captures
 * still refresh. The shared hub screenshots belong to
 * `scripts/capture-screenshots.mjs`, so this game script never writes them.
 */

const ARGS = process.argv.slice(2);

/** Repository-relative name of this script, used in its target declaration. */
const SCRIPT_NAME = 'scripts/capture-2048-screenshots.mjs';

/** Default preview port for this script; `PREVIEW_PORT` overrides it at runtime. */
const DEFAULT_PREVIEW_PORT = 4183;

/**
 * Capture targets this script records for one argv (Issue #293).
 *
 * WebKit records the three phone states as the `webkit` target. Chromium
 * records the desktop and 390x844 phone contexts in both modes; `--before` and
 * `--allow-historical-overwrite` change which PNGs are written, never which
 * contexts are created.
 */
function captureTargets(args) {
  return parseCaptureEngine(args) === WEBKIT_ENGINE
    ? [CAPTURE_TARGET_IDS.WEBKIT]
    : [CAPTURE_TARGET_IDS.DESKTOP, CAPTURE_TARGET_IDS.MOBILE];
}

const DECLARED_CAPTURE_TARGETS = captureTargets(ARGS);
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    DECLARED_CAPTURE_TARGETS,
    DEFAULT_PREVIEW_PORT,
  );
}

const HOST = '127.0.0.1';
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://${HOST}:${PORT}`;
const OUTPUT = 'docs/screenshots';
const MODE = ARGS.includes('--before') ? 'before' : 'after';
const ALLOW_HISTORICAL_OVERWRITE = ARGS.includes(HISTORICAL_OVERWRITE_FLAG);
// Intentional visual change: write the first sample after one capture instead
// of resampling until the recorded sha256 is reproduced.
const ALLOW_NEW_BYTES = ARGS.includes('--allow-new-bytes');
const ENGINE = parseCaptureEngine(ARGS);
const IS_WEBKIT = ENGINE === WEBKIT_ENGINE;
const BASE_URL = process.env.BASE_URL ?? ORIGIN;
const COLOR_BOARD = '2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.';
const MERGE_BOARD = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
const STUCK_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';
/** Fixed debug RNG seed; the engine test pins the same value and boards. */
const DEBUG_SEED = '135';
/**
 * Normal-tier 2048 best-score keys (matching `src/share/best-scores.ts`). The
 * stuck board settles at 4 points, so clearing both keys makes the run a new
 * record while a higher seeded value makes the same run end without moves.
 */
const BEST_SCORE_STORAGE_KEY = 'playground:v1:2048.best.normal';
const LEGACY_BEST_SCORE_STORAGE_KEY = 'playground:v1:2048.best';
/** Higher-than-4 standing record used to exercise the non-record settlement. */
const HIGHER_BEST_SCORE = '100';

let server = null;

/** URL after the hash route, e.g. `#/games/2048?debug=1&board=...&seed=135`. */
function gameUrl(board) {
  return `${BASE_URL}/#/games/2048?debug=1&board=${board}&seed=${DEBUG_SEED}`;
}

async function settle(page) {
  // Shared settle contract: fonts, two animation frames and a short fallback.
  await settleCapturePaint(page);
}

async function capture(page, name, fullPage, options) {
  const write = guardHistoricalAfterEvidence({
    file: name,
    mode: MODE,
    allowHistoricalOverwrite: ALLOW_HISTORICAL_OVERWRITE,
  });
  if (!write) return;
  await captureScreenshot(page, name, { engine: ENGINE, fullPage, ...options });
}

async function open2048(page, board) {
  await page.goto(gameUrl(board), {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('[data-testid="2048-board"] canvas');
  await page.getByTestId('overlay-title').filter({ hasText: '合并出 2048' }).waitFor();
  await page.getByTestId('status').filter({ hasText: '准备开始' }).waitFor();
  await settle(page);
}

/**
 * Pin the current difficulty tier's best score before a gameover page loads.
 * `null` clears the stored record (and the normal-tier legacy key) so the
 * deterministic 4-point run is a new record; `HIGHER_BEST_SCORE` seeds a
 * standing record above 4 so the same run settles as 「无路可走」 instead.
 */
async function seed2048BestScore(page, storedBest) {
  await page.addInitScript(
    ({ bestKey, legacyKey, value }) => {
      localStorage.removeItem(legacyKey);
      if (value === null) {
        localStorage.removeItem(bestKey);
        return;
      }
      localStorage.setItem(bestKey, value);
    },
    {
      bestKey: BEST_SCORE_STORAGE_KEY,
      legacyKey: LEGACY_BEST_SCORE_STORAGE_KEY,
      value: storedBest,
    },
  );
}

/** Start the deterministic stuck board and make its single left move. */
async function openStuckGameOver(page, storedBest) {
  await seed2048BestScore(page, storedBest);
  await open2048(page, STUCK_BOARD);
  await page.keyboard.press('ArrowLeft');
}

/** Wait for an empty-storage 4-point run to settle as a new record. */
async function waitForNewRecordSettlement(page) {
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: '新纪录！' })
    .waitFor();
  await page
    .getByTestId('overlay-body')
    .filter({ hasText: '这局刷新了你的最高分。' })
    .waitFor();
  // Wait for the complete score line, not just the new-record copy: it proves
  // the final score, stored best and deterministic seeded spawn all rendered.
  await page
    .getByTestId('overlay-score')
    .filter({ hasText: '本局 4 分 · 最高 4 分 · 最大方块 16' })
    .waitFor();
}

/** Wait for the same run against a higher stored record to end without moves. */
async function waitForNoMovesSettlement(page) {
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: '无路可走' })
    .waitFor();
  await page
    .getByTestId('overlay-score')
    .filter({ hasText: '本局 4 分 · 最高 100 分 · 最大方块 16' })
    .waitFor();
}

async function captureDesktop(browser) {
  const context = await createDesktopContext(browser, {
    viewport: { width: 1440, height: 1000 },
    colorScheme: 'dark',
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  });

  if (MODE === 'before') {
    const hub = await context.newPage();
    await hub.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await settle(hub);
    await capture(hub, 'before-2048-hub-desktop.png', true);
    await hub.close();

    const route = await context.newPage();
    await route.goto(`${BASE_URL}/#/games/2048`, { waitUntil: 'networkidle' });
    await route.getByText('没有找到这个游戏').waitFor();
    await settle(route);
    await capture(route, 'before-2048-route-desktop.png', true);
    await route.close();
  } else {
    // A fresh page per state avoids a hash-remount race between screenshots.
    const ready = await context.newPage();
    await open2048(ready, COLOR_BOARD);
    await capture(ready, 'after-2048-ready-desktop.png', true);
    await ready.close();

    const playing = await context.newPage();
    await open2048(playing, MERGE_BOARD);
    await playing.keyboard.press('ArrowLeft');
    await playing.getByTestId('status').filter({ hasText: '进行中' }).waitFor();
    await playing.getByTestId('score').filter({ hasText: '60' }).waitFor();
    await settle(playing);
    await capture(playing, 'after-2048-playing-desktop.png', true);
    await playing.close();

    const over = await context.newPage();
    await openStuckGameOver(over, null);
    await waitForNewRecordSettlement(over);
    await settle(over);
    await capture(over, 'after-2048-gameover-desktop.png', true);
    await over.close();

    // Exercise the other settlement state (a higher current-tier record) on a
    // fresh page so the capture above stays the deterministic new-record run.
    const noMoves = await context.newPage();
    await openStuckGameOver(noMoves, HIGHER_BEST_SCORE);
    await waitForNoMovesSettlement(noMoves);
    await noMoves.close();
  }

  await context.close();
}

async function captureMobile(browser) {
  const context = await createMobileContext(browser, {
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  });

  if (MODE === 'before') {
    // Full-page so the single-column card grid (where 2048 will appear) is visible;
    // a 390x844 viewport only reaches the hero.
    const hub = await context.newPage();
    await hub.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await settle(hub);
    await capture(hub, 'before-2048-hub-mobile.png', true);
    await hub.close();

    const route = await context.newPage();
    await route.goto(`${BASE_URL}/#/games/2048`, { waitUntil: 'networkidle' });
    await route.getByText('没有找到这个游戏').waitFor();
    await settle(route);
    await capture(route, 'before-2048-route-mobile.png', false);
    await route.close();
  } else {
    const ready = await context.newPage();
    await open2048(ready, COLOR_BOARD);
    await capture(ready, 'after-2048-ready-mobile.png', false);
    await ready.close();

    const playing = await context.newPage();
    await open2048(playing, MERGE_BOARD);
    await playing.keyboard.press('ArrowLeft');
    await playing.getByTestId('status').filter({ hasText: '进行中' }).waitFor();
    await playing.getByTestId('score').filter({ hasText: '60' }).waitFor();
    await settle(playing);
    await capture(playing, 'after-2048-playing-mobile.png', false);
    await playing.close();

    const over = await context.newPage();
    await openStuckGameOver(over, null);
    await waitForNewRecordSettlement(over);
    await settle(over);
    await capture(over, 'after-2048-gameover-mobile.png', false);
    await over.close();

    // Same two-state coverage as desktop: a higher stored record still shows
    // the non-record 「无路可走」 settlement.
    const noMoves = await context.newPage();
    await openStuckGameOver(noMoves, HIGHER_BEST_SCORE);
    await waitForNoMovesSettlement(noMoves);
    await noMoves.close();
  }

  await context.close();
}

/**
 * Capture one WebKit state, resampling a fresh page until its bytes equal the
 * manifest sha256. The page is created from the shared phone context after the
 * throwaway warm-up page already ran, so every sample is a later page; each
 * retry is still a fresh compositor state and is compared with the manifest
 * bytes rather than trusted as settled.
 *
 * `checkEnvironment` runs on the first sample only: a host run fails with the
 * write guard's own message before spending the sample budget.
 */
async function sampleWebkitState(context, { name, prepare, captureBytes }) {
  await captureManifestedScreenshot({
    name,
    engine: ENGINE,
    openPage: () => context.newPage(),
    prepare,
    captureBytes,
    checkEnvironment: (page) => capture(page, name, false, { checkOnly: true }),
    write: (page, bytes) =>
      capture(page, name, false, { capturedBytes: bytes }),
    allowNewBytes: ALLOW_NEW_BYTES,
  });
}

/**
 * Validate the fixed capture environment for the unrecorded READY image.
 *
 * `after-2048-ready-webkit.png` is not in the sha256 manifest (Issue #374), so
 * `captureScreenshot` has no manifest entry to compare for it. The target's
 * environment is shared by all three WebKit states, so validating the page
 * against the manifested playing entry gives the same host / wrong-image
 * refusal before the READY PNG is written. The check only reads the manifest
 * fingerprint; it does not capture or write.
 */
async function checkReadyCaptureEnvironment(page) {
  await capture(page, 'after-2048-playing-webkit.png', false, {
    checkOnly: true,
    requireRecorded: true,
  });
}

/** Capture the three stable 2048 phone states on the WebKit engine. */
async function captureWebkitMobile(browser) {
  const context = await createPhoneContext(browser, ENGINE);
  try {
    // WebKit's first page in a fresh browser can rasterise the sticky header,
    // canvas and overlay backdrops in a subtly different 1-LSB variant (Issue
    // #318 / #341). Load a throwaway copy of the same READY scene first, so the
    // committed READY page is not the browser's first page.
    const warmUp = await context.newPage();
    try {
      await open2048(warmUp, COLOR_BOARD);
    } finally {
      await warmUp.close();
    }

    // READY is a one-page stable capture, not a manifest resample: its
    // load-dependent 1-LSB header / card variants are byte-stable, so no
    // frame gate or fresh-page budget reliably recovers the recorded bytes
    // (Issue #374). Keep both paint seams and the two-frame stability gate,
    // validate the fixed environment first, then write the settled bytes.
    const ready = await context.newPage();
    try {
      await open2048(ready, COLOR_BOARD);
      await settleWebkitReadyPaint(ready);
      await repaintWebkitReadyOverlay(ready);
      await checkReadyCaptureEnvironment(ready);
      await capture(ready, 'after-2048-ready-webkit.png', false, { stable: true });
    } finally {
      await ready.close();
    }

    await sampleWebkitState(context, {
      name: 'after-2048-playing-webkit.png',
      prepare: async (playing) => {
        await open2048(playing, MERGE_BOARD);
        await playing.keyboard.press('ArrowLeft');
        await playing.getByTestId('status').filter({ hasText: '进行中' }).waitFor();
        await playing.getByTestId('score').filter({ hasText: '60' }).waitFor();
        await settle(playing);
        // The fixed seed / step path pins the board, but the shared sticky
        // header's blurred backdrop snapshot can still land one 8-bit step
        // away under load (4173dce8…). Rebuild it from the settled page
        // before writing.
        await settleSharedHeaderCompositing(playing);
      },
    });

    await sampleWebkitState(context, {
      name: 'after-2048-gameover-webkit.png',
      prepare: async (over) => {
        await openStuckGameOver(over, null);
        await waitForNewRecordSettlement(over);
        await settle(over);
        // Same shared-header snapshot risk as playing, on the committed
        // gameover bytes. The game-over card's translucent backdrop has its
        // own 1-LSB variants, so rebuild the header and that backdrop in one
        // committed frame; a separate header-only seam would resample the
        // overlay to another variant.
        await settleBackdropLayersCompositing(over);
      },
    });

    // The committed WebKit gameover image is the empty-storage new-record
    // settlement; a seeded higher record must still reach 「无路可走」.
    const noMoves = await context.newPage();
    try {
      await openStuckGameOver(noMoves, HIGHER_BEST_SCORE);
      await waitForNoMovesSettlement(noMoves);
    } finally {
      await noMoves.close();
    }
  } finally {
    await context.close();
  }
}

if (MODE === 'before' && IS_WEBKIT) {
  throw new Error('The --webkit mode captures After screenshots only.');
}

if (MODE === 'before' && !process.env.BASE_URL) {
  throw new Error(
    'The before mode needs BASE_URL pointing at a preview of the main baseline (see docs/screenshots/README.md).',
  );
}

await mkdir(OUTPUT, { recursive: true });

try {
  if (!process.env.BASE_URL) {
    // Fail with the real cause when the port is taken; otherwise the readiness
    // probe would connect to the other server and an unrelated locator timeout
    // would be reported much later.
    await assertPortAvailable(PORT, HOST);

    // Test seam: point this at a stand-in that exits non-zero so the unit test
    // can exercise the post-probe startup failure without a second server.
    server = startPreviewServer({
      host: HOST,
      port: PORT,
      entry: process.env.PREVIEW_ENTRY || undefined,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForPreviewServer(server, { origin: ORIGIN, port: PORT });
  }

  const browser = await launchCaptureBrowser(ENGINE);
  try {
    if (IS_WEBKIT) {
      await captureWebkitMobile(browser);
    } else {
      await captureDesktop(browser);
      await captureMobile(browser);
    }
    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
      source: SCRIPT_NAME,
    });
    console.log(
      `Captured ${MODE} 2048 screenshots on ${engineLabel(ENGINE)} in ${OUTPUT}`,
    );
  } finally {
    await closeCaptureBrowser(browser);
  }
} finally {
  stopPreviewServer(server);
  server = null;
}
