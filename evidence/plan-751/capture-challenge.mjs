#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #751's challenge result: the
 * ordinary settlement on the pre-feature baseline (`24f89c1d`) versus the
 * replayed challenge settlement with the shared 你 / 朋友 / 胜负 block.
 *
 * Before is the build of `24f89c1d`, the milestone baseline before the
 * challenge link, the「发起挑战」action and the comparison block existed.
 * After is the build of the pinned product commit `ac968989`: the same pinned
 * Minesweeper round is won through the real UI, its settlement copies a
 * `#/games/minesweeper?challenge=<code>` link, and that link is opened in a
 * fresh page and replayed to its own settlement.
 *
 * The lane is frozen: the settlement overlay renders the wall-clock
 * `timeLabel` and the live round duration, so re-running cannot reproduce the
 * committed PNG bytes. `.plan/plan-751-before` and this checkout are checked
 * against the pinned product trees before any Vite build; on drift the script
 * fails and lists every difference instead of capturing a newer tree under the
 * old commit label. Do not overwrite the committed PNGs.
 *
 * Why a custom 5 × 12 board instead of the 9 × 9 beginner preset: the
 * settlement overlay lives inside `.minesweeper-stage`, whose aspect ratio is
 * `cols / rows`. A square 9 × 9 stage is shorter than the settlement card with
 * the comparison block at 320 × 640, so that card would be clipped (the same
 * class of defect as Issue #814). The product already offers custom boards;
 * this capture uses the in-product 5 × 12 / 5-mine board, which makes the
 * stage tall enough for the whole card. No PNG is cropped, stitched or mocked
 * up: every image is one real viewport screenshot of the real settlement.
 *
 * Both phases share one context recipe: dark colour scheme, `reducedMotion:
 * reduce`, `locale: zh-CN`, DPR 1, the same two viewports (1440 × 1000 and
 * 320 × 640), `goto` with `networkidle`, `document.fonts.ready`, the same
 * in-game win path and the same 300 ms paint settle before the screenshot.
 *
 * Usage:
 *
 *   mkdir -p .plan/plan-751-before
 *   git archive 24f89c1d | tar -x -C .plan/plan-751-before
 *   npm run screenshots:container -- evidence/plan-751/capture-challenge.mjs \
 *     --after-commit ac96898934494a9e62acb03e1db9bff2db954fd8
 *
 * `--after-commit` is mandatory and must equal the pinned After product
 * commit; there is no `git rev-parse HEAD` fallback. Capturing is only possible
 * from a checkout whose product sources are exactly `ac968989`, which is why
 * this frozen lane refuses to run on later main.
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
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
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
  parsePreviewPortPair,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertBeforeProductTree,
  assertProductTree,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-751/capture-challenge.mjs';
const EVIDENCE_DIR = 'evidence/plan-751';
const DEFAULT_PREVIEW_PORT = 4208;
const DEFAULT_BEFORE_ROOT = '.plan/plan-751-before';

const BASELINE_SHORT = BEFORE_PRODUCT_COMMIT.slice(0, 8);

/** In-product custom board the capture opens in both phases. */
const BOARD = Object.freeze({ rows: 12, cols: 5, mines: 5, firstClickSafe: true });
/** Deterministic Minesweeper seed carried by the challenge link. */
const SEED = 7;
/** First reveal of every round, inside the first-click-safe zone. */
const FIRST_CLICK = Object.freeze({ row: 0, col: 0 });
/** Extra play time the challenger's own round records before its last reveal. */
const TARGET_WAIT_MS = 6_000;

const PHASES = ['before', 'after'];
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // DPR stays 1 so each committed PNG is exactly the CSS viewport.
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
];

const DEBUG_HASH = `#/games/minesweeper?debug=1&rows=${BOARD.rows}&cols=${BOARD.cols}` +
  `&mineCount=${BOARD.mines}&safeFirst=1&seed=${SEED}`;

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/**
 * Mandatory After product commit, read from `--after-commit <sha>` or
 * `--after-commit=<sha>`.
 *
 * An absent option stays `null` so `assertRecordedAfterCommit` can report the
 * missing mandatory flag; an empty or malformed value throws here, before the
 * Before tree is prepared or anything is built.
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

function assertVisibleInside(box, viewport, label) {
  if (box === null) {
    throw new Error(`${label}: missing visible box`);
  }
  if (box.x < 0 || box.right > viewport.width + 0.5) {
    throw new Error(
      `${label}: horizontally clipped: x ${box.x}, right ${box.right}, ` +
        `viewport width ${viewport.width}`,
    );
  }
  if (box.y < 0 || box.bottom > viewport.height + 0.5) {
    throw new Error(
      `${label}: vertically clipped: y ${box.y}, bottom ${box.bottom}, ` +
        `viewport height ${viewport.height}`,
    );
  }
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

async function clickCell(page, row, col) {
  await page.locator(`[data-testid="cell-${row}-${col}"]`).click();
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

/** Read the seeded mine layout through the debug seam. */
async function readMines(page) {
  return page.evaluate(() => {
    const api = window.__playground;
    if (api?.gameId !== 'minesweeper') {
      throw new Error('the Minesweeper debug seam is not available');
    }
    const board = api.getState().board;
    const mines = [];
    for (let row = 0; row < board.length; row += 1) {
      for (let col = 0; col < board[row].length; col += 1) {
        if (board[row][col].mine) {
          mines.push(`${row},${col}`);
        }
      }
    }
    return {
      rows: board.length,
      cols: board[0]?.length ?? 0,
      mines,
    };
  });
}

/** Reveal every safe cell in row-major order until the round is won. */
async function clearSafeCells(page, mines) {
  const [rows, cols] = [BOARD.rows, BOARD.cols];
  if (mines.rows !== rows || mines.cols !== cols) {
    throw new Error(
      `the debug board is ${mines.rows}x${mines.cols}, expected ${rows}x${cols}`,
    );
  }
  const mineSet = new Set(mines.mines);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (mineSet.has(`${row},${col}`)) {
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

/**
 * Play the pinned round and win it. `slow` keeps the first reveal on screen
 * for {@link TARGET_WAIT_MS} before clearing, so the challenger's recorded
 * time is comfortably larger than the friend's replay time.
 */
async function playPinnedWin(page, { slow }) {
  await waitForGameReady(page);
  await clickCell(page, FIRST_CLICK.row, FIRST_CLICK.col);
  await waitForStatus(page, 'playing');
  if (slow) {
    await page.waitForTimeout(TARGET_WAIT_MS);
  }
  const mines = await readMines(page);
  await clearSafeCells(page, mines);
  await waitForStatus(page, 'won');
  return mines;
}

/** Read the settlement facts every capture records and asserts. */
async function readSettlement(page) {
  return page.evaluate(() => {
    const query = (selector) => document.querySelector(selector);
    const overlay = query('[data-testid="overlay"]');
    const card = overlay?.querySelector('.minesweeper-overlay-card') ?? null;
    const compare = query('[data-testid="challenge-compare-view"]');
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
    return {
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      status: query('[data-testid="status"]')?.textContent ?? null,
      overlayTitle: query('[data-testid="overlay-title"]')?.textContent ?? null,
      overlayBody: query('[data-testid="overlay-body"]')?.textContent ?? null,
      card: describe(card),
      compare: describe(compare),
      compareRole: compare?.getAttribute('role') ?? null,
      compareOutcome: compare?.getAttribute('data-outcome') ?? null,
      outcomeLabel:
        query('[data-testid="challenge-compare-outcome"]')?.textContent ?? null,
      yoursLabel:
        query('[data-testid="challenge-compare-yours-label"]')?.textContent ??
        null,
      targetLabel:
        query('[data-testid="challenge-compare-target-label"]')?.textContent ??
        null,
      yoursPrimary:
        query('[data-testid="challenge-compare-yours-primary"]')?.textContent ??
        null,
      targetPrimary:
        query('[data-testid="challenge-compare-target-primary"]')?.textContent ??
        null,
      challengeActionCount: document.querySelectorAll(
        '[data-testid="challenge-action"]',
      ).length,
      challengeButtonCount: document.querySelectorAll(
        '[data-testid="challenge-button"]',
      ).length,
      compareViewCount: document.querySelectorAll(
        '[data-testid="challenge-compare-view"]',
      ).length,
      debugSeamPresent: Object.hasOwn(window, '__playground'),
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  });
}

/** Center the settlement card in the viewport; the stage can be taller. */
async function scrollCardIntoView(page) {
  return page.evaluate(() => {
    const card = document.querySelector(
      '[data-testid="overlay"] .minesweeper-overlay-card',
    );
    if (card === null) {
      throw new Error('the settlement card is missing');
    }
    const rect = card.getBoundingClientRect();
    const margin = Math.max(4, (window.innerHeight - rect.height) / 2);
    window.scrollTo(0, Math.max(0, window.scrollY + rect.top - margin));
    const after = card.getBoundingClientRect();
    return {
      x: Math.round(after.x),
      y: Math.round(after.y),
      width: Math.round(after.width),
      height: Math.round(after.height),
      right: Math.round(after.right),
      bottom: Math.round(after.bottom),
    };
  });
}

/** Decode a challenge hash without importing the TypeScript source. */
function challengeHash(link) {
  const url = new URL(link);
  const hash = url.hash;
  const query = new URLSearchParams(hash.slice(hash.indexOf('?') + 1));
  return { url, hash, query };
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
  const { url, hash, query } = challengeHash(link);
  if (url.origin !== new URL(expectedOrigin).origin) {
    throw new Error(`the challenge link has a foreign origin: ${link}`);
  }
  if (url.pathname !== '/') {
    throw new Error(`the challenge link keeps the preview path: ${link}`);
  }
  if (url.search !== '') {
    throw new Error(`the challenge link keeps a top-level query: ${link}`);
  }
  if (!hash.startsWith('#/games/minesweeper?challenge=')) {
    throw new Error(`the challenge link is not a Minesweeper challenge: ${hash}`);
  }
  const keys = [...query.keys()];
  if (keys.length !== 1 || keys[0] !== 'challenge') {
    throw new Error(`the challenge hash carries extra parameters: ${keys}`);
  }
  if ((query.get('challenge') ?? '').length === 0) {
    throw new Error('the challenge link has an empty code');
  }
  return link;
}

async function captureScreenshot(page, name, viewport) {
  const path = join(REPO_ROOT, EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  // Register the temporary file before writing it so the top-level `finally`
  // can remove it even when the screenshot or a later assertion throws before
  // the record is pushed to `rows`.
  tempFiles.add(tempPath);
  const layout = await scrollCardIntoView(page);
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({
    path: tempPath,
    type: 'png',
    fullPage: false,
    animations: 'disabled',
  });
  const bytes = readFileSync(tempPath);
  const state = await readSettlement(page);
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
    layout,
    state,
  };
}

function assertCommon(record) {
  const { name, viewport, state, layout, png } = record;
  if (state.prefersReducedMotion !== true) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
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
  assertVisibleInside(state.card, viewport, `${name}: settlement card`);
  assertVisibleInside(layout, viewport, `${name}: settlement card after scroll`);
}

function assertBefore(record) {
  const { name, state } = record;
  if (state.status !== '胜利') {
    throw new Error(`${name}: expected the won status, got ${String(state.status)}`);
  }
  if (state.overlayTitle !== '扫雷成功') {
    throw new Error(`${name}: unexpected overlay title ${String(state.overlayTitle)}`);
  }
  if (state.compareViewCount !== 0 || state.challengeActionCount !== 0) {
    throw new Error(
      `${name}: the baseline must not render challenge UI ` +
        `(${state.challengeActionCount} actions, ${state.compareViewCount} compares)`,
    );
  }
}

function assertAfter(record) {
  const { name, state } = record;
  if (state.status !== '胜利') {
    throw new Error(`${name}: expected the won status, got ${String(state.status)}`);
  }
  if (state.overlayTitle !== '扫雷成功') {
    throw new Error(`${name}: unexpected overlay title ${String(state.overlayTitle)}`);
  }
  if (state.debugSeamPresent) {
    throw new Error(`${name}: a challenge page must not expose the debug seam`);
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
  if (state.compareOutcome !== 'win') {
    throw new Error(
      `${name}: expected a win comparison, got ${String(state.compareOutcome)}`,
    );
  }
  for (const expected of ['你', '朋友', '胜']) {
    const actual = {
      你: state.yoursLabel,
      朋友: state.targetLabel,
      胜: state.outcomeLabel,
    }[expected];
    if (actual !== expected) {
      throw new Error(
        `${name}: the comparison block shows ${String(actual)} instead of「${expected}」`,
      );
    }
  }
  if (state.challengeButtonCount !== 1) {
    throw new Error(`${name}: the「发起挑战」button was not re-rendered`);
  }
  const yours = Number(state.yoursPrimary);
  const target = Number(state.targetPrimary);
  if (!(Number.isFinite(yours) && Number.isFinite(target) && yours < target)) {
    throw new Error(
      `${name}: the winning replay must be faster than the challenger ` +
        `(${String(state.yoursPrimary)} vs ${String(state.targetPrimary)})`,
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
  assertVisibleInside(record.state.compare, record.viewport, `${record.name}: compare`);
}

async function capture(session, phase, viewport) {
  const name = `${phase}-${viewport.label}.png`;
  const record = await captureScreenshot(session.page, name, viewport);
  record.url = session.url;
  assertRecord(record, phase);
  console.log(
    JSON.stringify({
      name: record.name,
      phase,
      viewport: viewport.label,
      url: session.url,
      png: record.png,
      sha256: record.sha256,
      scrollY: record.state.scrollY,
      card: record.state.card,
      compare: record.state.compare,
      outcome: record.state.compareOutcome,
      scrollWidth: record.state.scrollWidth,
      clientWidth: record.state.clientWidth,
    }),
  );
  return record;
}

// The flag is mandatory and must name the pinned product commit; there is no
// `git rev-parse HEAD` fallback, so a newer checkout cannot be labelled with
// the recorded After commit.
const afterCommitValue = assertRecordedAfterCommit(AFTER_COMMIT_ARG);
const beforeRoot = resolve(REPO_ROOT, process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT);

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
prepareBeforeRoot(beforeRoot);

// Prove the trees that will actually be built are the pinned product trees
// before any Vite build starts. A drifted checkout must fail here, listing
// every added / removed / modified path, instead of being captured under
// ac968989. The committed PNGs are frozen bytes; do not overwrite them.
assertBeforeProductTree(beforeRoot);
// Snapshot the actual tree for the report, then let the pinned guard prove the
// snapshot is exactly ac968989's product tree. Computing first means the
// reported digest/count describe real files even though a passing guard makes
// them equal the pinned manifest.
const afterTree = computeProductTreeDigest(REPO_ROOT);
const afterTreeSha256 = assertProductTree(REPO_ROOT, AFTER_PRODUCT_TREE, {
  actual: afterTree,
});
const afterTreeFileCount = Object.keys(afterTree.files).length;

buildTree(beforeRoot, `before (${BASELINE_SHORT})`);
buildTree(REPO_ROOT, `after (${afterCommitValue.slice(0, 8)})`);

let beforeServer = null;
let afterServer = null;
let browser = null;
const rows = [];
/** Every `<name>.png.tmp` this run attempted to write, published or not. */
const tempFiles = new Set();
let published = false;
try {
  if (ENGINE !== 'chromium') {
    throw new Error('evidence/plan-751 captures only the Chromium engine');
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

  // --- Before: baseline build, ordinary settlement of the pinned round. ---
  for (const viewport of VIEWPORTS) {
    const context = await createDesktopContext(
      browser,
      viewportContextOptions(viewport),
    );
    try {
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      const url = pageUrl(BEFORE_ORIGIN, DEBUG_HASH);
      await page.goto(url, { waitUntil: 'networkidle' });
      await playPinnedWin(page, { slow: true });
      await page.getByTestId('overlay').waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(SETTLE_MS);
      const record = await capture({ page, url }, 'before', viewport);
      record.pageErrors = pageErrors;
      if (pageErrors.length > 0) {
        throw new Error(`${record.name}: page errors: ${pageErrors.join(' | ')}`);
      }
      rows.push(record);
    } finally {
      await context.close().catch(() => {});
    }
  }

  await stopServer(beforeServer);
  beforeServer = null;

  // --- After: challenge round, settlement link and replayed comparison. ---
  afterServer = startPreview(REPO_ROOT, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });

  for (const viewport of VIEWPORTS) {
    const context = await createDesktopContext(
      browser,
      viewportContextOptions(viewport),
    );
    try {
      const target = await context.newPage();
      const targetErrors = [];
      target.on('pageerror', (error) => targetErrors.push(String(error)));
      const targetUrl = pageUrl(AFTER_ORIGIN, DEBUG_HASH);
      await target.goto(targetUrl, { waitUntil: 'networkidle' });
      const mines = await playPinnedWin(target, { slow: true });
      await target.getByTestId('overlay').waitFor({ state: 'visible', timeout: 10_000 });
      const challengeButton = target
        .getByTestId('overlay-actions')
        .getByTestId('challenge-button');
      await challengeButton.waitFor({ state: 'visible', timeout: 5_000 });
      await challengeButton.click();
      const link = await readChallengeLink(target, AFTER_ORIGIN);
      if (targetErrors.length > 0) {
        throw new Error(
          `after target ${viewport.label}: page errors: ${targetErrors.join(' | ')}`,
        );
      }

      const friendContext = await createDesktopContext(
        browser,
        viewportContextOptions(viewport),
      );
      try {
        const friend = await friendContext.newPage();
        const friendErrors = [];
        friend.on('pageerror', (error) => friendErrors.push(String(error)));
        await friend.goto(link, { waitUntil: 'networkidle' });
        if (await friend.evaluate(() => Object.hasOwn(window, '__playground'))) {
          throw new Error(
            `${viewport.label}: the challenge page must not expose window.__playground`,
          );
        }
        await clickCell(friend, FIRST_CLICK.row, FIRST_CLICK.col);
        await waitForStatus(friend, 'playing');
        await clearSafeCells(friend, mines);
        await waitForStatus(friend, 'won');
        const compare = friend.getByTestId('challenge-compare-view');
        await compare.waitFor({ state: 'visible', timeout: 10_000 });
        await friend.waitForTimeout(SETTLE_MS);
        const record = await capture({ page: friend, url: link }, 'after', viewport);
        record.pageErrors = friendErrors;
        if (friendErrors.length > 0) {
          throw new Error(
            `${record.name}: page errors: ${friendErrors.join(' | ')}`,
          );
        }
        rows.push(record);
      } finally {
        await friendContext.close().catch(() => {});
      }
    } finally {
      await context.close().catch(() => {});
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
    baselineCommit: BEFORE_PRODUCT_COMMIT,
    afterCommit: AFTER_PRODUCT_COMMIT,
    // Two different facts: `provenance.after` names the product commit the
    // evidence describes (the pinned ac968989), while `afterBuildTree` names
    // the tree the guards proved and that was actually built. A drifted tree
    // can never reach this report because both guards run before any build.
    provenance: {
      before: {
        commit: BEFORE_PRODUCT_COMMIT,
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      },
      after: {
        commit: AFTER_PRODUCT_COMMIT,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: afterTreeFileCount,
      },
      productTreeRoots: [...PRODUCT_TREE_ROOTS],
    },
    afterBuildTree: {
      root: '.',
      productTreeSha256: afterTreeSha256,
      fileCount: afterTreeFileCount,
    },
    gameId: 'minesweeper',
    board: BOARD,
    seed: SEED,
    firstClick: FIRST_CLICK,
    targetWaitMs: TARGET_WAIT_MS,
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
      pageErrors: record.pageErrors,
      layout: record.layout,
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
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
