#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1134 t0: the lobby's secondary entry row
 * moves from below the featured card to above it, so the ghost-wall entry
 * enters the 320x640 first screen.
 *
 * This is the t0 companion to the t1 evidence that lives one directory up.
 * The t1 captures prove the ghost-wall link exists; these captures prove the
 * link is reachable without scrolling on the narrowest supported screen.
 *
 * Before is the merged main that already ships the ghost-wall entry but still
 * renders the shared `.hero-secondary-entries` row after the featured card: at
 * 320x640 the row starts far below the 640px fold. After is the product commit
 * recorded in `capture-report.json`: the same row now leads the visual column,
 * so all four entries, including `enter-ghosts`, are fully inside the first
 * screen at `scrollY = 0` while the hero copy and primary CTA keep the top of
 * the page.
 *
 * Both phases are built from pinned archives and captured in the same fixed
 * Playwright container, with the same scene (`#/`), viewports (1440x1000,
 * 375x667 and 320x640 at DPR 1), dark colour scheme, `reducedMotion: reduce`,
 * `locale: zh-CN`, UTC and a fixed clock. Nothing is scrolled: every shot is
 * the real first screen at `scrollY = 0`. Each capture asserts the row's DOM
 * order, the four entry hrefs, the 44px touch height, no horizontal scroll and
 * the phase/viewport first-screen expectation; only After may claim the
 * ghost-wall entry is visible without scrolling.
 *
 * The capture container cannot run git against this worktree's `.git` file, so
 * the two pinned source trees are expanded on the host. The container entry
 * runs the script once on the host with `--print-capture-targets` before it
 * starts Docker, and that declaration preflight expands any missing tree with
 * `git archive` into a temporary tar (never buffered in memory) before running
 * `tar -xf`. A clean worktree therefore needs only:
 *
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1134/t0-first-screen/capture.mjs \
 *     --after-commit 351efa8f558d12a6a37d71f473d964fc58551290
 *
 * A pure `--print-capture-targets` query without `--after-commit` must not
 * materialise the two ~137 MB product trees. Manual `mkdir -p` +
 * `git archive | tar -x` stays available as an offline fallback when the host
 * cannot run the preflight.
 *
 * The script validates each prepared tree for the source markers of its phase,
 * symlinks this checkout's `node_modules`, builds both trees with the same Vite
 * binary, starts both previews on PREVIEW_PORT / PREVIEW_PORT + 1, captures the
 * six PNGs and writes `capture-report.json`. A failed assertion never leaves a
 * half-written image or report: the outputs are written only after every phase
 * and viewport passed.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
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
import { join, relative, sep } from 'node:path';
import {
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
  captureEnvironmentFingerprint,
  formatCaptureEnvironmentFingerprint,
} from '../../../scripts/lib/capture-env.mjs';
import {
  parseCommitFlagValue,
  parseFlagValue,
} from '../../../scripts/lib/capture-flags.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../../scripts/lib/capture-targets.mjs';
import { computeProductTreeDigest } from '../../../scripts/lib/product-tree-provenance.mjs';
import { parsePreviewPort } from '../../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1134/t0-first-screen/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1134/t0-first-screen';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4376;
const BEFORE_ROOT = '.plan/plan-1134-t0-before';
const AFTER_ROOT = '.plan/plan-1134-t0-after';
// The merged main this ticket starts from: it already ships the ghost-wall
// entry, but the secondary row still follows the featured card.
const BEFORE_COMMIT = 'e1dc1625e6ac9bbfb493fe23c89fe74042aef9ea';
// The product commit of this ticket (the row order move); the evidence commit
// that adds this directory has the same product tree.
const PINNED_AFTER_COMMIT = '351efa8f558d12a6a37d71f473d964fc58551290';
// Aggregate digests of each pinned product tree (src/, index.html, package
// files, vite config, public/, plus the controlled scripts/ build inputs;
// test files excluded). They stop a stale `.plan` extraction from being built
// under a new commit.
const BEFORE_TREE_SHA256 =
  '085b7c0630cd1af64776b81a6d82894c1b9536ec9eafaa0ec684f77ee90f5c51';
const AFTER_TREE_SHA256 =
  'c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e';
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const SETTLE_MS = 300;
const HERO_TIMEOUT_MS = 20_000;
const MIN_TOUCH_HEIGHT = 44;

/**
 * The same three first screens for both phases. `beforeGhostsFirstScreen`
 * records the measured expectation: Before only shows the whole row at the
 * desktop width; the 320 and 375 phone folds end before it. After must show it
 * at every width.
 */
const VIEWPORTS = Object.freeze([
  {
    label: '1440x1000',
    width: 1440,
    height: 1000,
    beforeGhostsFirstScreen: true,
    afterGhostsFirstScreen: true,
  },
  {
    label: '375x667',
    width: 375,
    height: 667,
    beforeGhostsFirstScreen: false,
    afterGhostsFirstScreen: true,
  },
  {
    label: '320x640',
    width: 320,
    height: 640,
    beforeGhostsFirstScreen: false,
    afterGhostsFirstScreen: true,
  },
]);

/** The four secondary entries in their fixed left-to-right order. */
const ENTRY_TARGETS = Object.freeze([
  { key: 'daily', testId: 'enter-daily', href: '#/daily' },
  { key: 'records', testId: 'enter-records', href: '#/records' },
  { key: 'achievements', testId: 'enter-achievements', href: '#/achievements' },
  { key: 'ghosts', testId: 'enter-ghosts', href: '#/ghosts' },
]);

const ARGS = process.argv.slice(2);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const AFTER_COMMIT_PREFETCH = parseFlagValue(ARGS, '--after-commit');
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const AFTER_PORT = BEFORE_PORT + 1;
if (AFTER_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${BEFORE_PORT} leaves no free port for the After preview; ` +
      `use ${DEFAULT_PREVIEW_PORT} or below 65535.`,
  );
}

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

/** Reject every After commit except the literal product pin. */
function assertPinnedAfterCommit(commit) {
  check(
    commit === PINNED_AFTER_COMMIT,
    `--after-commit must equal the pinned After commit ${PINNED_AFTER_COMMIT}; ` +
      `received ${commit}. A new product commit needs this evidence and pin updated.`,
  );
}

/**
 * Prepare a missing pinned tree during the host-side declaration preflight.
 *
 * The container entry always runs the script once on the host with
 * `--print-capture-targets` before it starts Docker, so preparing there makes
 * the documented command work from a clean worktree. The container itself
 * cannot run git against a linked worktree's `.git`, and the actual capture
 * still fails readably when this best-effort preparation could not run.
 */
function prepareTreeIfMissing(commit, root) {
  if (existsSync(join(root, 'package.json'))) {
    return;
  }
  console.error(`preparing ${displayRoot(root)} from git archive ${commit.slice(0, 8)}`);
  check(
    expandArchive(commit, root),
    `${displayRoot(root)} is missing and "git archive ${commit}" failed. ` +
      `Prepare it first with "git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );
}

if (isPrintCaptureTargetsRequested(ARGS)) {
  // The container entry passes the capture's own argv through this host-side
  // declaration preflight. Only a real capture (one that names the After
  // commit) needs the two ~137 MB product trees; a pure declaration query must
  // not materialise them.
  if (AFTER_COMMIT_PREFETCH !== null) {
    assertPinnedAfterCommit(AFTER_COMMIT_PREFETCH);
    prepareTreeIfMissing(BEFORE_COMMIT, join(REPO_ROOT, BEFORE_ROOT));
    prepareTreeIfMissing(PINNED_AFTER_COMMIT, join(REPO_ROOT, AFTER_ROOT));
  }
  printCaptureTargets(SCRIPT_NAME, [CAPTURE_TARGET_IDS.DESKTOP], DEFAULT_PREVIEW_PORT);
}

const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);

/** Resolve the After product commit from the flag or the committed report. */
function resolveAfterCommit() {
  let commit = AFTER_COMMIT_ARG;
  if (commit === null) {
    try {
      const previous = JSON.parse(
        readFileSync(join(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME), 'utf8'),
      );
      commit =
        previous !== null &&
        typeof previous === 'object' &&
        typeof previous.afterCommit === 'string'
          ? previous.afterCommit
          : null;
    } catch {
      commit = null;
    }
  }
  check(
    typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit),
    `Pass --after-commit <40-hex sha> or keep a committed ${EVIDENCE_DIR}/${REPORT_NAME}. ` +
      `Received ${JSON.stringify(commit)}.`,
  );
  return commit;
}

const AFTER_COMMIT = resolveAfterCommit();
assertPinnedAfterCommit(AFTER_COMMIT);

/** Point one prepared source tree at this checkout's node_modules. */
function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  const target = join(REPO_ROOT, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink() && readlinkSync(link) === target) {
      return;
    }
    unlinkSync(link);
  } catch {
    // Missing link: create it below.
  }
  symlinkSync(target, link, 'dir');
}

/**
 * Expand one pinned archive when the tree is not prepared yet (host only).
 *
 * `git archive` is written to a temporary tar inside the target root and then
 * extracted, instead of being buffered in `execFileSync`: the product tree is
 * well over the default 1 MiB maxBuffer. The temporary archive is removed on
 * every path.
 */
function expandArchive(commit, root) {
  mkdirSync(root, { recursive: true });
  const archivePath = join(root, `.plan-1134-t0-${process.pid}.tar`);
  try {
    const archived = spawnSync(
      'git',
      ['archive', '--format=tar', `--output=${archivePath}`, commit],
      { cwd: REPO_ROOT, stdio: 'ignore' },
    );
    if (archived.status !== 0) {
      return false;
    }
    const extracted = spawnSync('tar', ['-xf', archivePath, '-C', root], {
      stdio: 'ignore',
    });
    return extracted.status === 0;
  } finally {
    try {
      unlinkSync(archivePath);
    } catch {
      // Never written or already removed.
    }
  }
}

/** Prepare one source tree and prove it is the phase it claims to be. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  if (!existsSync(join(root, 'package.json'))) {
    expandArchive(commit, root);
  }
  check(
    existsSync(join(root, 'package.json')),
    `${displayRoot(root)} is missing. Prepare it first with ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );

  const expectedTree = phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  const tree = computeProductTreeDigest(root);
  check(
    tree.sha256 === expectedTree,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} != ` +
      `expected ${expectedTree}; remove the stale tree and re-extract ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );

  const hub = readFileSync(join(root, 'src/app/hub.ts'), 'utf8');
  check(
    hub.includes('data-testid="enter-ghosts"'),
    `${phase}: ${displayRoot(root)} has no ghost-wall entry; it is not ${commit.slice(0, 8)}.`,
  );
  // Compare the two call sites inside the hero template, not the function
  // declarations above it. Before puts the featured card first; After puts the
  // secondary row first.
  const rowAt = hub.indexOf('${renderSecondaryEntries(games, now, today)}');
  const visualAt = hub.indexOf('<div class="hero-visual">');
  const cardAt = hub.indexOf(
    'renderFeaturedCard(featureGame, playHistory, now, achievements)',
    visualAt,
  );
  check(
    visualAt >= 0 && rowAt >= 0 && cardAt >= 0,
    `${phase}: ${displayRoot(root)} is missing the hero row/card markers.`,
  );
  check(
    phase === 'before' ? visualAt < cardAt && cardAt < rowAt : visualAt < rowAt && rowAt < cardAt,
    `${phase}: ${displayRoot(root)} renders the secondary row on the wrong side ` +
      `of the featured card; it is not ${commit.slice(0, 8)}.`,
  );
  linkSharedDependencies(root);
}

function buildTree(root, label) {
  check(
    existsSync(VITE_ENTRY),
    `Missing ${VITE_ENTRY}; run npm ci or npm run deps:worktree first.`,
  );
  console.log(`building ${label}: ${displayRoot(root)}`);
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

function contextOptions(viewport) {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'UTC',
  };
}

/** The single readiness sequence every screenshot shares. */
async function waitForLobby(page) {
  await page.locator('#hero-title').waitFor({
    state: 'visible',
    timeout: HERO_TIMEOUT_MS,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

function rectFullyInViewport(rect, viewport) {
  return (
    rect !== null &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= viewport.width &&
    rect.y + rect.height <= viewport.height
  );
}

/** Read the pixel dimensions from a PNG's IHDR chunk. */
function pngSize(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'capture is not a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Read the hero DOM snapshot and every secondary entry's measured box. */
async function readFirstScreen(page) {
  return page.evaluate((targets) => {
    const rect = (element) => {
      if (element === null) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const visual = document.querySelector('.hero-visual');
    const children = visual === null ? [] : [...visual.children];
    const visualOrder = children.map((element, index) => ({
      index,
      className: element.className,
      testId: element.getAttribute('data-testid'),
    }));
    const row = document.querySelector('.hero-secondary-entries');
    const entries = {};
    for (const target of targets) {
      const element = document.querySelector(`[data-testid="${target.testId}"]`);
      const box = rect(element);
      let unobstructed = null;
      if (box !== null && box.width > 0 && box.height > 0) {
        const top = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        unobstructed = top !== null && (top === element || element.contains(top));
      }
      entries[target.key] = {
        testId: target.testId,
        tag: element?.tagName ?? null,
        href: element?.getAttribute('href') ?? null,
        text: (element?.textContent ?? '').trim(),
        rect: box,
        height: box?.height ?? null,
        unobstructed,
      };
    }
    return {
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      h1Text: (document.querySelector('h1')?.textContent ?? '').trim(),
      visualOrder,
      rowRect: rect(row),
      rowChildCount: row?.children.length ?? 0,
      entries,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  }, ENTRY_TARGETS);
}

async function capturePhase(page, phase, viewport, screenshotPath) {
  const assertions = [];
  const record = (name, value) => {
    assertions.push({ name, value });
  };
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const port = phase === 'before' ? BEFORE_PORT : AFTER_PORT;
  const origin = `http://127.0.0.1:${port}`;
  await page.clock.install({ time: new Date(FIXED_CLOCK) });
  await page.goto(`${origin}/`, {
    waitUntil: 'networkidle',
    timeout: 30_000,
  });
  await waitForLobby(page);

  const state = await readFirstScreen(page);
  const expectGhostsFirstScreen =
    phase === 'before'
      ? viewport.beforeGhostsFirstScreen
      : viewport.afterGhostsFirstScreen;
  const cardIndex = state.visualOrder.findIndex((child) =>
    child.testId === 'game-card-zhen-sha',
  );
  const rowIndex = state.visualOrder.findIndex((child) =>
    child.className.includes('hero-secondary-entries'),
  );

  check(pageErrors.length === 0, `${phase} ${viewport.label}: page errors ${pageErrors}`);
  check(state.h1Count === 1, `${phase} ${viewport.label}: expected exactly one h1`);
  check(
    state.scrollY === 0,
    `${phase} ${viewport.label}: the first-screen capture must start unscrolled, got ${state.scrollY}`,
  );
  check(
    state.scrollWidth <= state.clientWidth + 1,
    `${phase} ${viewport.label}: horizontal scroll ${state.scrollWidth} > ${state.clientWidth}`,
  );
  check(
    state.rowChildCount === ENTRY_TARGETS.length,
    `${phase} ${viewport.label}: secondary row has ${state.rowChildCount} children`,
  );
  check(
    rowIndex >= 0 && cardIndex >= 0 && state.visualOrder.length === 2,
    `${phase} ${viewport.label}: hero visual is ${JSON.stringify(state.visualOrder)}`,
  );
  check(
    phase === 'before' ? cardIndex === 0 && rowIndex === 1 : rowIndex === 0 && cardIndex === 1,
    `${phase} ${viewport.label}: row/card order is ${JSON.stringify(state.visualOrder)}`,
  );

  record('no page errors', true);
  record('one h1', state.h1Count);
  record('unscrolled first screen', state.scrollY);
  record('no horizontal scroll', `${state.scrollWidth} <= ${state.clientWidth} + 1`);
  record('hero visual order', JSON.stringify(state.visualOrder));
  record('secondary row rect', JSON.stringify(state.rowRect));

  for (const target of ENTRY_TARGETS) {
    const entry = state.entries[target.key];
    check(entry !== null && entry !== undefined, `${phase} ${viewport.label}: ${target.testId} missing`);
    check(entry.tag === 'A', `${phase} ${viewport.label}: ${target.testId} is not an anchor`);
    check(
      entry.href === target.href,
      `${phase} ${viewport.label}: ${target.testId} href is ${JSON.stringify(entry.href)}`,
    );
    check(
      (entry.height ?? 0) >= MIN_TOUCH_HEIGHT,
      `${phase} ${viewport.label}: ${target.testId} is only ${entry.height}px tall`,
    );
    record(`${target.key} href`, String(entry.href));
    record(`${target.key} text`, entry.text);
    record(`${target.key} rect`, JSON.stringify(entry.rect));
    record(`${target.key} touch height`, `${entry.height} >= ${MIN_TOUCH_HEIGHT}`);
  }

  const ghosts = state.entries.ghosts;
  const ghostsFullyInViewport = rectFullyInViewport(ghosts.rect, viewport);
  check(
    ghostsFullyInViewport === expectGhostsFirstScreen,
    `${phase} ${viewport.label}: ghosts entry fully-in-viewport is ` +
      `${ghostsFullyInViewport}, expected ${expectGhostsFirstScreen} ` +
      `(${JSON.stringify(ghosts.rect)})`,
  );
  record(
    'ghosts entry fully in first screen',
    `${ghostsFullyInViewport} (expected ${expectGhostsFirstScreen})`,
  );
  if (expectGhostsFirstScreen) {
    check(
      ghosts.unobstructed === true,
      `${phase} ${viewport.label}: ghosts entry is covered by another element`,
    );
    record('ghosts entry unobstructed', true);
  }

  const buffer = await page.screenshot({ path: screenshotPath, type: 'png' });
  const png = pngSize(buffer);
  check(
    png.width === viewport.width && png.height === viewport.height,
    `${phase} ${viewport.label}: PNG is ${png.width}x${png.height}`,
  );
  record('PNG dimensions', `${png.width}x${png.height}`);

  const fileName = screenshotPath.split(/[\\/]/).pop()?.replace(/\.tmp$/, '') ?? '';
  return {
    file: `${EVIDENCE_DIR}/${fileName}`,
    phase,
    viewport: viewport.label,
    sha256: sha256(buffer),
    png,
    assertions,
    state: {
      title: state.title,
      h1Text: state.h1Text,
      visualOrder: state.visualOrder,
      rowRect: state.rowRect,
      rowChildCount: state.rowChildCount,
      entries: state.entries,
      ghostsFullyInViewport,
      expectedGhostsFirstScreen: expectGhostsFirstScreen,
      scrollY: state.scrollY,
      scrollWidth: state.scrollWidth,
      clientWidth: state.clientWidth,
    },
  };
}

/**
 * Prove the ghost-wall entry reaches `#/ghosts` and renders the wall.
 *
 * This runs in a fresh context without the fixed clock: the capture phases
 * pause time for deterministic screenshots, and the router's mount scheduling
 * must not be exercised under that clock.
 */
async function verifyGhostsNavigation(browser, viewport) {
  const context = await browser.newContext(contextOptions(viewport));
  try {
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`http://127.0.0.1:${AFTER_PORT}/`, {
      waitUntil: 'networkidle',
      timeout: 30_000,
    });
    const entry = page.locator('[data-testid="enter-ghosts"]');
    await entry.scrollIntoViewIfNeeded();
    await entry.click();
    await page.waitForURL(/#\/ghosts$/, { timeout: HERO_TIMEOUT_MS });
    await page.locator('[data-testid="ghosts-page"]').waitFor({
      state: 'visible',
      timeout: HERO_TIMEOUT_MS,
    });
    check(
      pageErrors.length === 0,
      `after ${viewport.label}: ghosts navigation page errors ${pageErrors}`,
    );
    return {
      viewport: viewport.label,
      ghostsUrl: '#/ghosts',
      ghostsPageVisible: true,
      pageErrors,
    };
  } finally {
    await context.close();
  }
}

async function run() {
  // Load Playwright only for the actual capture. The host-side
  // `--print-capture-targets` preflight and the pin/argument guards must work
  // before `node_modules` exists, so a clean worktree can reach Docker and let
  // the container install dependencies.
  const { chromium } = await import('@playwright/test');
  const evidenceDir = join(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });

  const beforeRoot = join(REPO_ROOT, BEFORE_ROOT);
  const afterRoot = join(REPO_ROOT, AFTER_ROOT);
  prepareRoot(beforeRoot, 'before');
  prepareRoot(afterRoot, 'after');
  buildTree(beforeRoot, `Before ${BEFORE_COMMIT.slice(0, 8)}`);
  buildTree(afterRoot, `After ${AFTER_COMMIT.slice(0, 8)}`);

  const beforeServer = startPreview(beforeRoot, BEFORE_PORT);
  const afterServer = startPreview(afterRoot, AFTER_PORT);
  let browser = null;
  const captures = [];
  const temporary = [];

  try {
    await waitForPreviewServer(beforeServer, {
      origin: `http://127.0.0.1:${BEFORE_PORT}/`,
      port: BEFORE_PORT,
    });
    await waitForPreviewServer(afterServer, {
      origin: `http://127.0.0.1:${AFTER_PORT}/`,
      port: AFTER_PORT,
    });
    browser = await chromium.launch();

    const fingerprint = captureEnvironmentFingerprint({
      target: CAPTURE_TARGET_IDS.DESKTOP,
      run: { browserVersion: browser.version() },
    });
    console.log(formatCaptureEnvironmentFingerprint(fingerprint));

    for (const phase of ['before', 'after']) {
      for (const viewport of VIEWPORTS) {
        const context = await browser.newContext(contextOptions(viewport));
        try {
          const page = await context.newPage();
          const name = `${phase}-hero-${viewport.label}.png`;
          const screenshotPath = join(evidenceDir, name);
          const partialPath = `${screenshotPath}.tmp`;
          temporary.push(partialPath);
          const capture = await capturePhase(page, phase, viewport, partialPath);
          renameSync(partialPath, screenshotPath);
          temporary.pop();
          captures.push(capture);
          console.log(`captured ${name} (${capture.sha256.slice(0, 12)})`);
        } finally {
          await context.close();
        }
      }
    }

    for (const capture of captures) {
      check(
        existsSync(join(REPO_ROOT, capture.file)),
        `missing screenshot ${capture.file}`,
      );
    }

    const ghostsNavigation = [];
    for (const viewport of VIEWPORTS) {
      ghostsNavigation.push(await verifyGhostsNavigation(browser, viewport));
    }

    const report = {
      script: SCRIPT_NAME,
      issue: 1134,
      task: 't0 (secondary entry row above the featured card)',
      scene: '#/ (lobby hero first screen, scrollY = 0)',
      change: 'the .hero-secondary-entries row moves from below the featured card to above it',
      beforeCommit: BEFORE_COMMIT,
      afterCommit: AFTER_COMMIT,
      beforeProductTreeSha256: BEFORE_TREE_SHA256,
      afterProductTreeSha256: AFTER_TREE_SHA256,
      fixedClock: FIXED_CLOCK,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      captureTarget: 'desktop',
      deviceScaleFactor: 1,
      previewPorts: { before: BEFORE_PORT, after: AFTER_PORT },
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      environment: fingerprint,
      scrollAnchor: 'none (window.scrollY = 0)',
      waitCondition:
        'networkidle -> #hero-title visible -> document.fonts.ready -> 300ms settle',
      ghostsNavigation,
      captures,
    };
    const reportPath = join(evidenceDir, REPORT_NAME);
    const reportPartial = `${reportPath}.tmp`;
    temporary.push(reportPartial);
    writeFileSync(reportPartial, `${JSON.stringify(report, null, 2)}\n`);
    renameSync(reportPartial, reportPath);
    temporary.pop();
    console.log(`capture report: ${EVIDENCE_DIR}/${REPORT_NAME}`);
  } finally {
    for (const path of temporary) {
      try {
        unlinkSync(path);
      } catch {
        // Already renamed or never written.
      }
    }
    if (browser !== null) {
      await browser.close();
    }
    await stopServer(beforeServer);
    await stopServer(afterServer);
  }
}

await run();
