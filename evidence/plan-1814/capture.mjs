#!/usr/bin/env node
/**
 * Before / After browser evidence for the Minesweeper long-press scroll-offset
 * cancellation fix (Issue #1814 t1 / PR #1813).
 *
 *   before: main baseline a1bf5442 — the 500 ms long-press timer only checks
 *           the gesture token, so a page scroll that changed the offset before
 *           the timer without delivering its window scroll event still flags
 *           the held cell.
 *   after:  PR #1813 squash merge 0e818f38 on main (product tree equivalent
 *           to the historical PR head 7a44336a) — the timer compares
 *           window.scrollX / scrollY with the offset captured on pointerdown;
 *           the changed offset cancels the hold instead of flagging, and the
 *           following real tap on a safe cell still reveals it and starts the
 *           game.
 *
 * Both product trees are fixed `git archive` checkouts prepared on the host,
 * pinned by the sha256 of `src/games/minesweeper/view.ts`, built with Vite +
 * PWA generation and served by `vite preview`. One real Chromium Pixel 7
 * touch context runs the same scenario on both trees: the window scroll event
 * is intercepted in the capture phase (recorded but not delivered to the
 * view, modelling the delayed event under load), the board's pointerdown
 * listener changes the scroll offset after the view records its start offset,
 * the hold waits past the 500 ms timer, the finger releases with its click,
 * and a real touch tap then opens the safe cell.
 *
 * Prepare both fixed product trees from git archives on the host, then run
 * through the fixed container capture entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1814-before .plan/plan-1814-after
 *   git archive a1bf544222577a64829cd31b96c8f68772921a2f | tar -x -C .plan/plan-1814-before
 *   git archive 0e818f38bb1570370acfe3ba8193be7a04947c14 | tar -x -C .plan/plan-1814-after
 *   npm run screenshots:container -- evidence/plan-1814/capture.mjs
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createTouchMobileContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  attachPageErrorCollectors,
  buildTree,
  check,
  prepareTree,
  screenshotSize,
  startPreview,
  stopPreview,
  writeReportAtomically,
} from '../../scripts/lib/plan-1570-evidence.mjs';
import {
  dispatchTouchPointerEvent,
  releaseTouchClick,
  TOUCH_POINTER_ID,
} from '../../scripts/lib/touch-input.mjs';

const SCRIPT_NAME = 'evidence/plan-1814/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1814';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4840;
const BEFORE_ROOT = '.plan/plan-1814-before';
const AFTER_ROOT = '.plan/plan-1814-after';
const BEFORE_COMMIT = 'a1bf544222577a64829cd31b96c8f68772921a2f';
const AFTER_COMMIT = '0e818f38bb1570370acfe3ba8193be7a04947c14';
const VIEW_FILE = 'src/games/minesweeper/view.ts';
const BEFORE_VIEW_SHA256 =
  'b686a23f8ca8380fedd964630bfc080b0c9df3c21d06ef7e6fc9d334e00773de';
const AFTER_VIEW_SHA256 =
  '998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add';
const ENGINE = 'chromium';
const DEVICE_NAME = 'Pixel 7';
const VIEWPORT_WIDTH = 412;
const VIEWPORT_HEIGHT = 839;
const VIEWPORT_NAME = `mobile-touch-${VIEWPORT_WIDTH}x${VIEWPORT_HEIGHT}`;
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const SCENARIO_HASH =
  '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
  '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8';
const MINE_CELL = Object.freeze({ row: 0, col: 0 });
const SAFE_CELL = Object.freeze({ row: 7, col: 4 });
const SCROLL_DISTANCE = 160;
const HOLD_WAIT_MS = 650;
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.MOBILE_TOUCH]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = resolve(CAPTURE_REPO_ROOT);
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);

function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** Fixed Minesweeper archive trees and the two view.ts provenance guards. */
const TREE_OPTIONS = Object.freeze({
  commits: Object.freeze({ before: BEFORE_COMMIT, after: AFTER_COMMIT }),
  requiredFiles: Object.freeze([VIEW_FILE]),
  contentGuards: Object.freeze({
    before: ({ phase, shownRoot, readSource, check: assert }) => {
      const source = readSource(VIEW_FILE);
      assert(
        sha256Text(source) === BEFORE_VIEW_SHA256,
        `${phase}: ${shownRoot} view.ts sha256 drifted from the baseline commit.`,
      );
      assert(
        !source.includes('startScrollY'),
        `${phase}: ${shownRoot} already contains the scroll-offset hold check.`,
      );
    },
    after: ({ phase, shownRoot, readSource, check: assert }) => {
      const source = readSource(VIEW_FILE);
      assert(
        sha256Text(source) === AFTER_VIEW_SHA256,
        `${phase}: ${shownRoot} view.ts sha256 drifted from the main-reachable After commit.`,
      );
      assert(
        source.includes('window.scrollX !== gesture.startScrollX') &&
          source.includes('window.scrollY !== gesture.startScrollY'),
        `${phase}: ${shownRoot} is missing the timer-time scroll-offset check.`,
      );
    },
  }),
});

/** Intercept the window scroll event before the view's listener sees it. */
async function installScrollEventBlocker(page) {
  await page.addInitScript(() => {
    const state = { scrollEvents: 0, blocked: 0 };
    Object.defineProperty(window, '__plan1814Capture', {
      value: state,
      configurable: true,
    });
    window.addEventListener(
      'scroll',
      (event) => {
        state.scrollEvents += 1;
        state.blocked += 1;
        event.stopImmediatePropagation();
      },
      { capture: true },
    );
  });
}

/** Read the board, HUD, scroll and capture-blocker state from the page. */
function probeScene(page) {
  return page.evaluate(
    ({ mine, safe }) => {
      const api = window.__playground;
      const snapshot =
        api !== undefined && api.gameId === 'minesweeper'
          ? api.getState()
          : null;
      const textOf = (selector) => {
        const text = document.querySelector(selector)?.textContent ?? '';
        return text.replace(/\s+/g, ' ').trim();
      };
      const describeCell = (row, col) => {
        const element = document.querySelector(
          `[data-testid="cell-${row}-${col}"]`,
        );
        const rect = element?.getBoundingClientRect() ?? null;
        const inViewport =
          rect !== null &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.left >= -1 &&
          rect.top >= -1 &&
          rect.right <= window.innerWidth + 1 &&
          rect.bottom <= window.innerHeight + 1;
        return {
          state: element?.getAttribute('data-state') ?? null,
          revealed:
            element?.getAttribute('data-revealed') === 'true' ? true : false,
          text: (element?.textContent ?? '').trim(),
          rect: rect
            ? {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                width: rect.width,
                height: rect.height,
              }
            : null,
          inViewport,
        };
      };
      const capture = window.__plan1814Capture ?? {
        scrollEvents: 0,
        blocked: 0,
      };
      return {
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        scrollEvents: capture.scrollEvents,
        blockedScrollEvents: capture.blocked,
        status: snapshot?.status ?? null,
        statusText: textOf('[data-testid="status"]'),
        flaggedCount: snapshot?.flaggedCount ?? null,
        remainingMines: snapshot?.remainingMines ?? null,
        flagCountText: textOf('[data-testid="flag-count"]'),
        remainingMinesText: textOf('[data-testid="remaining-mines"]'),
        timerText: textOf('[data-testid="timer"]'),
        mineCell: describeCell(mine.row, mine.col),
        safeCell: describeCell(safe.row, safe.col),
        mineFlagged:
          snapshot?.board?.[mine.row]?.[mine.col]?.flagged ?? null,
        mineRevealed:
          snapshot?.board?.[mine.row]?.[mine.col]?.revealed ?? null,
        safeRevealed:
          snapshot?.board?.[safe.row]?.[safe.col]?.revealed ?? null,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        overflow: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        },
        devicePixelRatio: window.devicePixelRatio,
      };
    },
    { mine: MINE_CELL, safe: SAFE_CELL },
  );
}

async function cellCenter(page, cell) {
  const box = await page
    .getByTestId(`cell-${cell.row}-${cell.col}`)
    .boundingBox();
  check(box !== null, `cell-${cell.row}-${cell.col} has no bounding box`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function cellLocator(page, cell) {
  return page.getByTestId(`cell-${cell.row}-${cell.col}`);
}

function checkSceneBasics(label, state, errors) {
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${label}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  check(
    errors.length === 0,
    `${label}: page reported errors: ${errors.join('; ')}`,
  );
}

function captureRecord({
  name,
  phase,
  scene,
  state,
  png,
  bytes,
  sha256,
  errors,
}) {
  return {
    name,
    phase,
    scene,
    viewport: VIEWPORT_NAME,
    viewportCss: state.viewport,
    dpr: state.devicePixelRatio,
    png,
    bytes,
    sha256,
    state,
    assertions: {
      scrollOffsetChanged: state.scrollY > 0,
      scrollEventObservedAtWindow: state.scrollEvents > 0,
      scrollEventBlockedFromView: state.blockedScrollEvents > 0,
      status: state.status,
      mineFlagged: state.mineFlagged === true,
      mineHidden: state.mineCell.state === 'hidden',
      mineCellInViewport: state.mineCell.inViewport === true,
      safeCellInViewport: state.safeCell.inViewport === true,
      safeRevealed: state.safeRevealed === true,
      noHorizontalOverflow:
        state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
      pageErrors: errors.length,
    },
  };
}

async function saveCapture(page, phase, scene, state, errors, records) {
  const name = `${phase}-${scene}-${VIEWPORT_WIDTH}x${VIEWPORT_HEIGHT}.png`;
  await captureScreenshot(page, name, {
    engine: ENGINE,
    fullPage: false,
    outputDir: EVIDENCE_DIR,
    colorScheme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    animations: 'disabled',
  });
  const buffer = readFileSync(join(REPO_ROOT, EVIDENCE_DIR, name));
  const png = screenshotSize(buffer);
  records.push(
    captureRecord({
      name,
      phase,
      scene,
      state,
      png,
      bytes: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      errors,
    }),
  );
  return name;
}

/** Run the same hold / scroll / release / next-tap scene on one fixed tree. */
async function capturePhase(browser, phase, origin, records) {
  const label = `${phase} mobile-touch`;
  const context = await createTouchMobileContext(browser, {
    colorScheme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  try {
    const page = await context.newPage();
    const errors = attachPageErrorCollectors(page);
    await installScrollEventBlocker(page);
    await page.goto(`${origin}/${SCENARIO_HASH}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="minesweeper-game"]');
    await page.waitForFunction(
      () => document.querySelectorAll('[data-cell]').length === 81,
    );
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="minesweeper-game"]')
          ?.getAttribute('data-status') === 'ready',
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await settleCapturePaint(page);
    const initial = await probeScene(page);
    check(
      initial.scrollY === 0,
      `${label}: initial scrollY must be 0, got ${initial.scrollY}`,
    );
    check(
      initial.status === 'ready' && initial.statusText === '待开始',
      `${label}: expected a ready board, got ${initial.status}/${initial.statusText}`,
    );
    check(
      initial.flaggedCount === 0 && initial.mineCell.state === 'hidden',
      `${label}: expected an unmarked board, got ${JSON.stringify(initial.mineCell)}`,
    );
    checkSceneBasics(`${label} initial`, initial, errors);

    // The view registers its board pointerdown listener during mount; this
    // one-time listener runs after it and changes the offset in the same task,
    // so the timer fires after the offset moved while the scroll event is
    // intercepted by installScrollEventBlocker.
    await page.evaluate((distance) => {
      const board = document.querySelector(
        '[data-testid="minesweeper-board"]',
      );
      if (board === null) {
        throw new Error('minesweeper board is missing');
      }
      board.addEventListener(
        'pointerdown',
        () => window.scrollBy(0, distance),
        { once: true },
      );
    }, SCROLL_DISTANCE);

    const minePoint = await cellCenter(page, MINE_CELL);
    await dispatchTouchPointerEvent(
      page,
      'pointerdown',
      minePoint,
      TOUCH_POINTER_ID,
      { target: cellLocator(page, MINE_CELL) },
    );
    await page.waitForTimeout(HOLD_WAIT_MS);
    await settleCapturePaint(page);
    const held = await probeScene(page);
    check(
      held.scrollY > initial.scrollY,
      `${label}: the hold did not change the scroll offset (${initial.scrollY} -> ${held.scrollY})`,
    );
    check(
      held.scrollEvents > initial.scrollEvents,
      `${label}: the capture blocker did not observe a window scroll event`,
    );
    check(
      held.status === 'ready',
      `${label}: a cancelled hold must keep the board ready, got ${held.status}`,
    );
    if (phase === 'before') {
      check(
        held.flaggedCount === 1 &&
          held.mineFlagged === true &&
          held.mineCell.state === 'flagged',
        `${label}: baseline must flag the held mine even though the offset moved, got ${JSON.stringify(held.mineCell)}`,
      );
    } else {
      check(
        held.flaggedCount === 0 &&
          held.mineFlagged === false &&
          held.mineCell.state === 'hidden',
        `${label}: the fix must cancel the hold when the offset moved, got ${JSON.stringify(held.mineCell)}`,
      );
    }
    check(
      held.mineCell.inViewport === true,
      `${label}: the held mine cell is clipped by the viewport`,
    );
    checkSceneBasics(`${label} held`, held, errors);
    await saveCapture(page, phase, 'held', held, errors, records);

    // Release the finger with the mouse-mediated click a touch produces (the
    // view must swallow that click instead of revealing the held cell).
    await dispatchTouchPointerEvent(
      page,
      'pointerup',
      minePoint,
      TOUCH_POINTER_ID,
      { target: cellLocator(page, MINE_CELL), buttons: 0 },
    );
    await releaseTouchClick(page, minePoint, {
      target: cellLocator(page, MINE_CELL),
    });
    await page.waitForTimeout(150);
    const released = await probeScene(page);
    check(
      released.mineRevealed === false && released.safeRevealed === false,
      `${label}: releasing the cancelled/long press must not reveal a cell`,
    );
    check(
      released.status === 'ready',
      `${label}: releasing must keep the board ready, got ${released.status}`,
    );
    check(
      released.mineCell.state === held.mineCell.state,
      `${label}: the release click changed the held mine from ${held.mineCell.state} to ${released.mineCell.state}`,
    );
    checkSceneBasics(`${label} released`, released, errors);

    // A real touch tap on a safe cell: the cancellation must not swallow it.
    const safePoint = await cellCenter(page, SAFE_CELL);
    await page.touchscreen.tap(safePoint.x, safePoint.y);
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="minesweeper-game"]')
          ?.getAttribute('data-status') === 'playing',
    );
    await settleCapturePaint(page);
    const nextTap = await probeScene(page);
    check(
      nextTap.safeRevealed === true &&
        nextTap.safeCell.revealed === true &&
        nextTap.safeCell.state === 'revealed',
      `${label}: the next tap was swallowed, safe cell is ${JSON.stringify(nextTap.safeCell)}`,
    );
    check(
      nextTap.status === 'playing' && nextTap.statusText === '进行中',
      `${label}: the next tap did not start the game, got ${nextTap.status}/${nextTap.statusText}`,
    );
    check(
      nextTap.mineFlagged === held.mineFlagged &&
        nextTap.mineCell.state === held.mineCell.state,
      `${label}: the next tap changed the held mine from ${held.mineCell.state} to ${nextTap.mineCell.state}`,
    );
    check(
      nextTap.mineCell.inViewport === true &&
        nextTap.safeCell.inViewport === true,
      `${label}: the held mine and the next-tap safe cell must stay visible`,
    );
    checkSceneBasics(`${label} next tap`, nextTap, errors);
    await saveCapture(page, phase, 'next-tap', nextTap, errors, records);

    return {
      initial,
      held,
      released,
      nextTap,
      files: records
        .filter((record) => record.phase === phase)
        .map((record) => record.name),
    };
  } finally {
    await context.close();
  }
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareTree(beforeRoot, 'before', TREE_OPTIONS);
const afterTree = prepareTree(afterRoot, 'after', TREE_OPTIONS);
buildTree(beforeRoot, `before (${BEFORE_COMMIT.slice(0, 8)})`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
let browser = null;
const records = [];
const phases = {};
try {
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  browser = await launchCaptureBrowser(ENGINE);
  const browserVersion = browser.version();

  for (const [phase, root, tree] of [
    ['before', beforeRoot, beforeTree],
    ['after', afterRoot, afterTree],
  ]) {
    await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
    const server = startPreview(root, { port: PORT });
    const origin = `http://127.0.0.1:${String(PORT)}`;
    try {
      await waitForPreviewServer(server, {
        origin,
        port: PORT,
        timeoutMs: 60_000,
      });
      phases[phase] = await capturePhase(browser, phase, origin, records);
      phases[phase].productTree = tree;
    } finally {
      await stopPreview(server);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const report = {
    title:
      'Minesweeper long-press scroll-offset cancellation Before / After evidence (Issue #1814 t1 / PR #1813)',
    issue: 1814,
    subtask: 't1',
    pullRequest: 1813,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    provenance: {
      before: { ...beforeTree, viewSha256: BEFORE_VIEW_SHA256 },
      after: { ...afterTree, viewSha256: AFTER_VIEW_SHA256 },
    },
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    engine: ENGINE,
    browserVersion,
    device: DEVICE_NAME,
    target: CAPTURE_TARGET_IDS.MOBILE_TOUCH,
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    page: SCENARIO_HASH,
    scenario: {
      mineCell: MINE_CELL,
      safeCell: SAFE_CELL,
      scrollDistance: SCROLL_DISTANCE,
      holdWaitMs: HOLD_WAIT_MS,
      longPressMs: 500,
      scrollEventBlocker: 'capture-phase window listener with stopImmediatePropagation',
    },
    records,
    phases,
  };
  writeReportAtomically(join(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME), report);
  console.log(`Captured ${records.length} screenshots into ${EVIDENCE_DIR}`);
} finally {
  await closeCaptureBrowser(browser);
}
