#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #818 / subtask 0: the default
 * 9x9 Minesweeper settlement with the shared challenge comparison block.
 *
 * Before is this branch's baseline (`a3817a69`, the commit before the terminal
 * overlay fix) built from `.plan/plan-818-t0-before`; After is the current
 * work tree. Both phases play the same pinned 9x9 round, press「发起挑战」to
 * produce a real challenge link, then open that link in a fresh page and
 * replay it to the settlement with the 你 / 朋友 comparison block. The only
 * difference between the two screenshots is the CSS under test.
 *
 * At 320x640 the Before card is taller than the square stage, spills over the
 * panel below and puts the comparison block below the first screen; the After
 * card and comparison block sit fully inside the fixed, scrollable viewport
 * layer. 1440x1000 records the same "beyond the stage" defect and the fixed
 * layer's desktop layout.
 *
 * Usage:
 *
 *   mkdir -p .plan/plan-818-t0-before
 *   git archive a3817a69 | tar -x -C .plan/plan-818-t0-before
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-818-t0/capture.mjs \
 *     --after-commit <40-char product commit>
 *
 * A failing assertion removes every temporary file and never renames anything
 * over the committed evidence; the PNGs are published only after all four
 * captures and their assertions passed.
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
  closeCaptureBrowser,
  createDesktopContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-818-t0/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-818-t0';
const DEFAULT_PREVIEW_PORT = 4210;
const DEFAULT_BEFORE_ROOT = '.plan/plan-818-t0-before';

/** The commit this fix builds on; the baseline tree must be extracted from it. */
const BASELINE_COMMIT = 'a3817a69a299217fa4471ecad0a128c9cf9565ef';
const BASELINE_SHORT = 'a3817a69';

/** Beginner-shaped 9x9 board with ten fixed mines for an instant debug win. */
const BOARD = Object.freeze({
  rows: 9,
  cols: 9,
  mines: 10,
  firstClickSafe: true,
});
const DEBUG_MINES = [
  '0,0',
  '0,1',
  '0,2',
  '1,0',
  '1,1',
  '1,2',
  '2,0',
  '2,1',
  '2,2',
  '0,3',
];
const SEED = 1;
/** Winning first click: far from the fixed mines, so the flood fill wins. */
const FIRST_CLICK = Object.freeze({ row: 8, col: 8 });
const DEBUG_HASH =
  `#/games/minesweeper?debug=1&rows=${BOARD.rows}&cols=${BOARD.cols}` +
  `&mineCount=${BOARD.mines}&safeFirst=1&seed=${SEED}` +
  `&mines=${DEBUG_MINES.join(';')}`;

const PHASES = ['before', 'after'];
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // DPR stays 1 so each committed PNG is exactly the CSS viewport.
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/** Optional explicit After product commit for container runs without git. */
function flagValue(name) {
  const index = ARGS.indexOf(name);
  return index === -1 ? null : (ARGS[index + 1] ?? null);
}

const AFTER_COMMIT_ARG = flagValue('--after-commit');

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
const SETTLE_MS = 300;

function pageUrl(origin, hash) {
  return `${origin}/${hash}`;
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
        `  git archive ${BASELINE_SHORT} | tar -x -C ${DEFAULT_BEFORE_ROOT}`,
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

function viewportContextOptions(viewport) {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  };
}

async function waitForGameReady(page) {
  await page.getByTestId('minesweeper-game').waitFor({
    state: 'visible',
    timeout: 20_000,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="minesweeper-game"]')
        ?.getAttribute('data-status') === 'ready',
    undefined,
    { timeout: 20_000 },
  );
}

async function waitForStatus(page, status, timeout = 15_000) {
  await page.waitForFunction(
    (expected) =>
      document
        .querySelector('[data-testid="minesweeper-game"]')
        ?.getAttribute('data-status') === expected,
    status,
    { timeout },
  );
}

/** Replica of the engine's seeded mine placement for the challenge replay. */
function createSeededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Mine indexes the replay plants for `seed` after the first safe click. */
function replayMines({ rows, cols, mines, firstClickSafe }, seed, firstClick) {
  const rng = createSeededRng(seed);
  const safe = new Set();
  if (firstClickSafe) {
    for (let row = firstClick.row - 1; row <= firstClick.row + 1; row += 1) {
      for (let col = firstClick.col - 1; col <= firstClick.col + 1; col += 1) {
        if (row >= 0 && row < rows && col >= 0 && col < cols) {
          safe.add(row * cols + col);
        }
      }
    }
  }
  const candidates = [];
  for (let index = 0; index < rows * cols; index += 1) {
    if (!safe.has(index)) {
      candidates.push(index);
    }
  }
  const placed = new Set();
  for (let count = 0; count < mines; count += 1) {
    const roll = Math.min(
      1 - Number.EPSILON,
      Math.max(0, rng()),
    );
    const offset = Math.min(
      candidates.length - 1,
      Math.floor(roll * candidates.length),
    );
    const chosen = candidates[offset];
    placed.add(chosen);
    const tail = candidates.pop();
    if (offset < candidates.length) {
      candidates[offset] = tail;
    }
  }
  return placed;
}

/** Reveal every safe cell of the replayed round until it is won. */
async function clearSafeCells(page, mineIndexes, board) {
  const mineSet = new Set(mineIndexes);
  for (let row = 0; row < board.rows; row += 1) {
    for (let col = 0; col < board.cols; col += 1) {
      if (mineSet.has(row * board.cols + col)) {
        continue;
      }
      const cell = page.locator(`[data-testid="cell-${row}-${col}"]`);
      const cellState = await cell.getAttribute('data-state');
      if (
        cellState === 'revealed' ||
        cellState === 'mine' ||
        cellState === 'exploded'
      ) {
        continue;
      }
      await cell.click();
      if (
        (await page
          .getByTestId('minesweeper-game')
          .getAttribute('data-status')) !== 'playing'
      ) {
        return;
      }
    }
  }
}

/** Read the generated challenge link and verify its canonical shape. */
async function readChallengeLink(page, expectedOrigin) {
  const status = page.getByTestId('challenge-settlement-status');
  await status.waitFor({ state: 'visible', timeout: 5_000 });
  await page.waitForFunction(() => {
    const element = document.querySelector(
      '[data-testid="challenge-settlement-status"]',
    );
    return (element?.textContent ?? '').length > 0;
  });
  const link = await page.getByTestId('challenge-link-input').inputValue();
  const url = new URL(link);
  if (url.origin !== new URL(expectedOrigin).origin) {
    throw new Error(`the challenge link has a foreign origin: ${link}`);
  }
  if (url.pathname !== '/') {
    throw new Error(`the challenge link keeps the preview path: ${link}`);
  }
  if (url.search !== '') {
    throw new Error(`the challenge link keeps a top-level query: ${link}`);
  }
  if (!url.hash.startsWith('#/games/minesweeper?challenge=')) {
    throw new Error(`the challenge link is not a Minesweeper challenge: ${link}`);
  }
  const query = new URLSearchParams(url.hash.slice(url.hash.indexOf('?') + 1));
  const keys = [...query.keys()];
  if (keys.length !== 1 || keys[0] !== 'challenge') {
    throw new Error(`the challenge hash carries extra parameters: ${keys}`);
  }
  if ((query.get('challenge') ?? '').length === 0) {
    throw new Error('the challenge link has an empty code');
  }
  return link;
}

/** Play the pinned debug round and win it with the fixed mine layout. */
async function playDebugWin(page) {
  await waitForGameReady(page);
  await page
    .locator(`[data-testid="cell-${FIRST_CLICK.row}-${FIRST_CLICK.col}"]`)
    .click();
  await waitForStatus(page, 'won');
}

/** Open one real challenge link in a fresh page and win its replayed round. */
async function replayChallengeWin(context, link) {
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.goto(link, { waitUntil: 'networkidle' });
  if (await page.evaluate(() => Object.hasOwn(window, '__playground'))) {
    throw new Error('the challenge page must not expose window.__playground');
  }
  await waitForGameReady(page);
  await page
    .locator(`[data-testid="cell-${FIRST_CLICK.row}-${FIRST_CLICK.col}"]`)
    .click();
  await waitForStatus(page, 'playing');
  const mines = replayMines(BOARD, SEED, FIRST_CLICK);
  await clearSafeCells(page, mines, BOARD);
  await waitForStatus(page, 'won');
  await page.getByTestId('challenge-compare-view').waitFor({
    state: 'visible',
    timeout: 10_000,
  });
  if (pageErrors.length > 0) {
    throw new Error(`challenge replay page errors: ${pageErrors.join(' | ')}`);
  }
  return page;
}

/** Geometry, computed styles and state every capture records. */
async function readSettlement(page) {
  return page.evaluate(() => {
    const query = (selector) => document.querySelector(selector);
    const overlay = query('[data-testid="overlay"]');
    const card = overlay?.querySelector('.minesweeper-overlay-card') ?? null;
    const compare = query('[data-testid="challenge-compare-view"]');
    const stage = query('[data-testid="minesweeper-stage"]');
    const panel = query('.minesweeper-panel');
    const header = query('.site-header');
    const describe = (element) => {
      if (element === null) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
      };
    };
    const style = (element) =>
      element === null ? null : getComputedStyle(element);
    const overlayStyle = style(overlay);
    const stageStyle = style(stage);
    const headerRect = header?.getBoundingClientRect() ?? null;
    const cardRect = card?.getBoundingClientRect() ?? null;
    const cardPointElement =
      cardRect === null
        ? null
        : document.elementFromPoint(
            Math.round(cardRect.x + cardRect.width / 2),
            Math.round(Math.max(cardRect.y, headerRect?.bottom ?? 0) + 2),
          );
    return {
      title: document.title,
      status: query('[data-testid="status"]')?.textContent ?? null,
      overlayTitle: query('[data-testid="overlay-title"]')?.textContent ?? null,
      card: describe(card),
      compare: describe(compare),
      stage: describe(stage),
      panel: describe(panel),
      header: describe(header),
      overlayPosition: overlayStyle?.position ?? null,
      overlayZIndex: overlayStyle?.zIndex ?? null,
      overlayOverflowY: overlayStyle?.overflowY ?? null,
      stageZIndex: stageStyle?.zIndex ?? null,
      cardPointInsideOverlay:
        cardPointElement !== null &&
        overlay !== null &&
        overlay.contains(cardPointElement),
      cardPointTag: cardPointElement?.tagName ?? null,
      compareViewCount: document.querySelectorAll(
        '[data-testid="challenge-compare-view"]',
      ).length,
      compareRole: compare?.getAttribute('role') ?? null,
      challengeActionCount: document.querySelectorAll(
        '[data-testid="challenge-action"]',
      ).length,
      pageScrollY: window.scrollY,
      overlayScrollTop: overlay?.scrollTop ?? null,
      overlayScrollHeight: overlay?.scrollHeight ?? null,
      overlayClientHeight: overlay?.clientHeight ?? null,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
    };
  });
}

async function captureScreenshot(page, name, viewport) {
  const path = join(REPO_ROOT, EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  tempFiles.add(tempPath);
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({
    path: tempPath,
    type: 'png',
    fullPage: false,
    animations: 'disabled',
  });
  const bytes = readFileSync(tempPath);
  return {
    name,
    path,
    tempPath,
    viewport,
    png: {
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    },
    sha256: createHash('sha256').update(bytes).digest('hex'),
    state: await readSettlement(page),
  };
}

function assertCommon(record) {
  const { name, viewport, state, png } = record;
  if (state.prefersReducedMotion !== true) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (state.status !== '胜利') {
    throw new Error(`${name}: expected the won status, got ${String(state.status)}`);
  }
  if (state.overlayTitle !== '扫雷成功') {
    throw new Error(`${name}: unexpected overlay title ${String(state.overlayTitle)}`);
  }
  if (state.compareViewCount !== 1 || state.challengeActionCount !== 1) {
    throw new Error(
      `${name}: expected one comparison block and one challenge action ` +
        `(${state.compareViewCount} compares, ${state.challengeActionCount} actions)`,
    );
  }
  if (state.compareRole !== 'status') {
    throw new Error(`${name}: the comparison block is not role=status`);
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${name}: the page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  if (png.width !== viewport.width || png.height !== viewport.height) {
    throw new Error(
      `${name}: PNG ${png.width}x${png.height} does not match viewport ` +
        `${viewport.label}`,
    );
  }
  if (state.pageScrollY !== 0) {
    throw new Error(
      `${name}: the capture must show the unscrolled first screen ` +
        `(scrollY ${state.pageScrollY})`,
    );
  }
}

/** Before: the absolute overlay overflows its square stage. */
function assertBefore(record) {
  const { name, state } = record;
  if (state.overlayPosition !== 'absolute') {
    throw new Error(
      `${name}: baseline overlay must be position absolute, got ` +
        `${String(state.overlayPosition)}`,
    );
  }
  if (state.card === null || state.stage === null) {
    throw new Error(`${name}: missing settlement card or stage geometry`);
  }
  const spillsBelowStage = state.card.bottom > state.stage.bottom;
  const spillsBelowViewport = state.card.bottom > record.viewport.height;
  if (!spillsBelowStage && !spillsBelowViewport) {
    throw new Error(
      `${name}: the baseline defect did not reproduce ` +
        `(card bottom ${state.card.bottom}, stage bottom ${state.stage.bottom}, ` +
        `viewport height ${record.viewport.height})`,
    );
  }
  if (record.viewport.label === '320x640') {
    if (state.compare === null || state.compare.bottom <= record.viewport.height) {
      throw new Error(
        `${name}: the comparison block must sit below the 640px first screen ` +
          `in the baseline (compare bottom ${String(state.compare?.bottom)})`,
      );
    }
  }
}

/** After: a fixed viewport layer that fits the whole settlement without scroll. */
function assertAfter(record) {
  const { name, state, viewport } = record;
  if (state.overlayPosition !== 'fixed') {
    throw new Error(
      `${name}: terminal overlay must be position fixed, got ` +
        `${String(state.overlayPosition)}`,
    );
  }
  if (state.overlayZIndex !== '40') {
    throw new Error(
      `${name}: terminal overlay z-index must be 40, got ` +
        `${String(state.overlayZIndex)}`,
    );
  }
  if (state.overlayOverflowY !== 'auto') {
    throw new Error(
      `${name}: terminal overlay must be vertically scrollable, got ` +
        `${String(state.overlayOverflowY)}`,
    );
  }
  if (state.stageZIndex !== '30') {
    throw new Error(
      `${name}: terminal stage z-index must be 30, got ` +
        `${String(state.stageZIndex)}`,
    );
  }
  if (state.card === null || state.compare === null) {
    throw new Error(`${name}: missing settlement card or comparison geometry`);
  }
  if (
    state.card.y < 0 ||
    state.card.bottom > viewport.height + 0.5 ||
    state.compare.y < 0 ||
    state.compare.bottom > viewport.height + 0.5
  ) {
    throw new Error(
      `${name}: the settlement does not fit the first screen: ` +
        `card ${state.card.y}..${state.card.bottom}, ` +
        `compare ${state.compare.y}..${state.compare.bottom}, ` +
        `viewport height ${viewport.height}`,
    );
  }
  if (
    state.overlayScrollHeight === null ||
    state.overlayClientHeight === null ||
    state.overlayScrollHeight > state.overlayClientHeight + 1
  ) {
    throw new Error(
      `${name}: the terminal layer still needs inner scrolling ` +
        `(scrollHeight ${String(state.overlayScrollHeight)}, ` +
        `clientHeight ${String(state.overlayClientHeight)})`,
    );
  }
  if (state.overlayScrollTop !== 0) {
    throw new Error(
      `${name}: the terminal layer must start at its top ` +
        `(scrollTop ${String(state.overlayScrollTop)})`,
    );
  }
  // The sticky header must not paint over the card. Probe a point inside the
  // card below the header's bottom edge and require it to land in the overlay.
  if (state.cardPointInsideOverlay !== true) {
    throw new Error(
      `${name}: the sticky header (or another layer) covers the card; ` +
        `elementFromPoint returned ${String(state.cardPointTag)} ` +
        `(header ${JSON.stringify(state.header)})`,
    );
  }
}

function assertRecord(record, phase) {
  assertCommon(record);
  if (phase === 'before') {
    assertBefore(record);
    return;
  }
  assertAfter(record);
}

function afterCommit() {
  if (AFTER_COMMIT_ARG !== null) {
    if (!/^[0-9a-f]{40}$/.test(AFTER_COMMIT_ARG)) {
      throw new Error(
        `--after-commit must be a full 40-character lowercase sha, got ` +
          JSON.stringify(AFTER_COMMIT_ARG),
      );
    }
    return AFTER_COMMIT_ARG;
  }
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    throw new Error(
      'Cannot resolve the After commit in this container; pass ' +
        '--after-commit <40-char sha>.',
    );
  }
}

/**
 * Build the settlement used by both phases: win the pinned debug round, press
 * 发起挑战 and replay the copied link in a fresh context.
 */
async function settlementSession(browser, origin, viewport) {
  const targetContext = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  let link;
  try {
    const target = await targetContext.newPage();
    const targetErrors = [];
    target.on('pageerror', (error) => targetErrors.push(String(error)));
    const targetUrl = pageUrl(origin, DEBUG_HASH);
    await target.goto(targetUrl, { waitUntil: 'networkidle' });
    await playDebugWin(target);
    await target.getByTestId('overlay').waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    const challengeButton = target
      .getByTestId('overlay-actions')
      .getByTestId('challenge-button');
    await challengeButton.waitFor({ state: 'visible', timeout: 5_000 });
    await challengeButton.click();
    link = await readChallengeLink(target, origin);
    if (targetErrors.length > 0) {
      throw new Error(
        `target round page errors: ${targetErrors.join(' | ')}`,
      );
    }
  } finally {
    await targetContext.close().catch(() => {});
  }

  const replayContext = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  try {
    const page = await replayChallengeWin(replayContext, link);
    return { page, link, replayContext };
  } catch (error) {
    await replayContext.close().catch(() => {});
    throw error;
  }
}

async function capture(session, phase, viewport) {
  const name = `${phase}-${viewport.label}.png`;
  const record = await captureScreenshot(session.page, name, viewport);
  record.url = session.link;
  assertRecord(record, phase);
  console.log(
    JSON.stringify({
      name: record.name,
      phase,
      viewport: viewport.label,
      url: session.link,
      png: record.png,
      sha256: record.sha256,
      overlayPosition: record.state.overlayPosition,
      card: record.state.card,
      compare: record.state.compare,
      stage: record.state.stage,
      scrollY: record.state.pageScrollY,
      overlayScrollHeight: record.state.overlayScrollHeight,
      overlayClientHeight: record.state.overlayClientHeight,
      scrollWidth: record.state.scrollWidth,
      clientWidth: record.state.clientWidth,
    }),
  );
  return record;
}

const afterCommitValue = afterCommit();
const beforeRoot = resolve(REPO_ROOT, process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT);

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
prepareBeforeRoot(beforeRoot);
buildTree(beforeRoot, `before (${BASELINE_SHORT})`);
buildTree(REPO_ROOT, `after (${afterCommitValue.slice(0, 8)})`);

let beforeServer = null;
let afterServer = null;
let browser = null;
const rows = [];
/** Every `<name>.png.tmp` this run attempted to write, published or not. */
const tempFiles = new Set();
const openContexts = new Set();
let published = false;
try {
  if (ENGINE !== 'chromium') {
    throw new Error('evidence/plan-818-t0 captures only the Chromium engine');
  }
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });

  beforeServer = startPreview(beforeRoot, BEFORE_PORT);
  await waitForPreviewServer(beforeServer, {
    origin: BEFORE_ORIGIN,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);

  for (const viewport of VIEWPORTS) {
    const session = await settlementSession(browser, BEFORE_ORIGIN, viewport);
    openContexts.add(session.replayContext);
    try {
      rows.push(await capture(session, 'before', viewport));
    } finally {
      await session.replayContext.close().catch(() => {});
      openContexts.delete(session.replayContext);
    }
  }

  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(REPO_ROOT, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });

  for (const viewport of VIEWPORTS) {
    const session = await settlementSession(browser, AFTER_ORIGIN, viewport);
    openContexts.add(session.replayContext);
    try {
      rows.push(await capture(session, 'after', viewport));
    } finally {
      await session.replayContext.close().catch(() => {});
      openContexts.delete(session.replayContext);
    }
  }

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  // Publish only after every assertion passed, so a failed run cannot replace
  // the committed evidence.
  for (const record of rows) {
    renameSync(record.tempPath, record.path);
  }

  const report = {
    engine: engineLabel(ENGINE),
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    previewPort: AFTER_PORT,
    beforePort: BEFORE_PORT,
    baselineCommit: BASELINE_COMMIT,
    afterCommit: afterCommitValue,
    gameId: 'minesweeper',
    board: BOARD,
    debugMines: DEBUG_MINES,
    seed: SEED,
    firstClick: FIRST_CLICK,
    debugHash: DEBUG_HASH,
    phases: PHASES,
    viewports: VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
      label,
      width,
      height,
      deviceScaleFactor,
    })),
    rows: rows.map((record) => ({
      file: record.name,
      phase: record.name.startsWith('before') ? 'before' : 'after',
      viewport: record.viewport.label,
      deviceScaleFactor: record.viewport.deviceScaleFactor,
      url: record.url,
      png: record.png,
      sha256: record.sha256,
      state: record.state,
    })),
  };
  writeFileSync(
    join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  published = true;
  console.log(`Captured ${rows.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const tempPath of tempFiles) {
      if (existsSync(tempPath)) {
        unlinkSync(tempPath);
      }
    }
  }
  for (const context of openContexts) {
    await context.close().catch(() => {});
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
