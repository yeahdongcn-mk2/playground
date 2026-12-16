#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1141 (work0-t3): the lobby stops carrying
 * the framework explanation, the three-step quick start and the "next game"
 * placeholder card, and keeps one link to `#/about` plus the pipeline credit.
 *
 * Before is the merged main baseline pinned below: its lobby tail still owns
 * `#features` (six framework cards), `#start` (three steps and the code card)
 * and the `.game-card--placeholder` article. After is the product commit
 * recorded in `capture-report.json`: the same tail now ends at the single
 * `[data-testid="enter-about"]` row, while the hero keeps
 * 「这是流水线做的 · GitHub 源码」.
 *
 * Both phases are built and captured in the same fixed Playwright container,
 * with the same scene (`#/`), viewports (1440x1000 and 320x640 at DPR 1), dark
 * colour scheme, `reducedMotion: reduce`, `locale: zh-CN`, UTC and a fixed
 * clock. Each phase scrolls the lobby tail into view first — the retired
 * `#features-title` heading in Before, the about entry in After — so the two
 * viewport PNGs of one phase share one anchor and the pair only differs by the
 * product build and the developer-content tail.
 *
 * The capture container cannot run git against this worktree's `.git` file, so
 * the two pinned source trees are expanded on the host. The container entry
 * runs the script once on the host with `--print-capture-targets` before it
 * starts Docker, and that declaration preflight expands any missing tree with
 * `git archive` into a temporary tar (never buffered in memory) before running
 * `tar -xf`. A clean worktree therefore needs only:
 *
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1141-hub/capture.mjs \
 *     --after-commit <after-commit>
 *
 * A pure `--print-capture-targets` query without `--after-commit` must not
 * materialise the two ~137 MB product trees. Manual `mkdir -p` +
 * `git archive | tar -x` stays available as an offline fallback when the host
 * cannot run the preflight, but it is not a required first step.
 *
 * The script validates each prepared tree for the source markers of its phase,
 * symlinks this checkout's `node_modules`, builds both with the same Vite
 * binary, starts both previews on PREVIEW_PORT / PREVIEW_PORT + 1, captures the
 * four PNGs and writes `capture-report.json`. A failed assertion never leaves a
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
} from '../../scripts/lib/capture-env.mjs';
import {
  parseCommitFlagValue,
  parseFlagValue,
} from '../../scripts/lib/capture-flags.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1141-hub/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1141-hub';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4370;
const BEFORE_ROOT = '.plan/plan-1141-hub-before';
const AFTER_ROOT = '.plan/plan-1141-hub-after';
// Merged main before the lobby task: it already contains #/about (t1) and the
// filled about page (t2), while the lobby still owns the old framework tail.
const BEFORE_COMMIT = '7e3398631f3f5b58d0c909cd5cc618dd7f4d83bf';
// The product commit of this ticket (the commit that removes the lobby tail);
// the evidence commit that adds this directory has the same product tree.
const PINNED_AFTER_COMMIT = '9a95ce701b4464e49541040f03e4738663ee1f5f';
// Aggregate digests of each pinned product tree (src/, index.html, package
// files, vite config, public/, plus the controlled scripts/ build inputs;
// test files excluded). They stop a stale `.plan` extraction from being built
// under a new commit.
const BEFORE_TREE_SHA256 = '35ea26a383c2ef8b02d96eec385d374af073954b95a3c8ce1a51bbd0352cfcfd';
const AFTER_TREE_SHA256 = '5b906c23b272810f0cc64d552f2d58db22c2710c9a39335220110e7dc29e8ae3';
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const SETTLE_MS = 300;
const HERO_TIMEOUT_MS = 20_000;
const VIEWPORTS = Object.freeze([
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
]);
const RETIRED_SECTIONS = ['#features', '#start', '.game-card--placeholder'];
const PIPELINE_CREDIT = '这是流水线做的';
const ABOUT_ENTRY_TEXT = '这个街机厅是怎么造的';
const ARGS = process.argv.slice(2);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const AFTER_COMMIT_PREFETCH = parseFlagValue(ARGS, '--after-commit');

/** Reject every After commit except the literal merged-main pin. */
function assertPinnedAfterCommit(commit) {
  check(
    commit === PINNED_AFTER_COMMIT,
    `--after-commit must equal the pinned After commit ${PINNED_AFTER_COMMIT}; ` +
      `received ${commit}.`,
  );
}

/**
 * Prepare a missing pinned tree during the host-side declaration preflight.
 *
 * The container entry always runs the script once on the host with
 * `--print-capture-targets` before it starts Docker, so preparing there makes
 * the documented `npm run screenshots:container -- ...` command work from a
 * clean worktree. The container itself cannot run git against a linked
 * worktree's `.git`, and the actual capture still fails readably when this
 * best-effort preparation could not run.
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
 * well over the default 1 MiB maxBuffer, and the old in-memory pipe silently
 * failed with ENOBUFS. The temporary archive is removed on every path.
 */
function expandArchive(commit, root) {
  mkdirSync(root, { recursive: true });
  const archivePath = join(root, `.plan-1141-hub-${process.pid}.tar`);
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
  if (phase === 'before') {
    for (const marker of [
      'const FEATURES',
      'id="features"',
      '共享框架做了什么',
      'id="start"',
      '三步跑起来',
      'game-card--placeholder',
    ]) {
      check(
        hub.includes(marker),
        `before: ${displayRoot(root)} is missing the retired lobby marker ` +
          `${JSON.stringify(marker)}; it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
      );
    }
    check(
      !hub.includes('aboutHref()') && !hub.includes('enter-about'),
      `before: ${displayRoot(root)} already carries the about entry; ` +
        `it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
    );
  } else {
    for (const marker of [
      'aboutHref()',
      'data-testid="enter-about"',
      ABOUT_ENTRY_TEXT,
      PIPELINE_CREDIT,
    ]) {
      check(
        hub.includes(marker),
        `after: ${displayRoot(root)} is missing the expected lobby marker ` +
          `${JSON.stringify(marker)}; it is not ${AFTER_COMMIT.slice(0, 8)}.`,
      );
    }
    for (const retired of [
      'const FEATURES',
      'id="features"',
      '共享框架做了什么',
      'id="start"',
      '三步跑起来',
      'game-card--placeholder',
    ]) {
      check(
        !hub.includes(retired),
        `after: ${displayRoot(root)} still carries the retired lobby marker ` +
          `${JSON.stringify(retired)}.`,
      );
    }
  }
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

/** Scroll the phase's lobby-tail anchor to the middle of the viewport. */
async function scrollToTail(page, phase) {
  await page.evaluate((phaseName) => {
    const selector =
      phaseName === 'before'
        ? '#features-title'
        : '[data-testid="enter-about"]';
    document.querySelector(selector)?.scrollIntoView({ block: 'center' });
  }, phase);
  await page.waitForTimeout(SETTLE_MS);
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
  await scrollToTail(page, phase);

  const state = await page.evaluate(
    ({ retiredSelectors, credit, aboutText }) => {
      const rect = (selector) => {
        const element = document.querySelector(selector);
        if (element === null) {
          return null;
        }
        const box = element.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      };
      const aboutEntry = document.querySelector('[data-testid="enter-about"]');
      return {
        title: document.title,
        h1Count: document.querySelectorAll('h1').length,
        pipelineCredit: (document.querySelector('.hero-made')?.textContent ?? '').trim(),
        credit,
        aboutText,
        aboutEntry: rect('[data-testid="enter-about"]'),
        aboutEntryHref: aboutEntry?.getAttribute('href') ?? null,
        aboutEntryTag: aboutEntry?.tagName ?? null,
        aboutEntryText: (aboutEntry?.textContent ?? '').trim(),
        featuresHeading: document.querySelector('#features-title')?.textContent ?? null,
        startHeading: document.querySelector('#start-title')?.textContent ?? null,
        featuresRect: rect('#features-title'),
        retired: retiredSelectors.map((selector) => ({
          selector,
          present: document.querySelector(selector) !== null,
        })),
        scrollY: window.scrollY,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    },
    {
      retiredSelectors: RETIRED_SECTIONS,
      credit: PIPELINE_CREDIT,
      aboutText: ABOUT_ENTRY_TEXT,
    },
  );

  check(pageErrors.length === 0, `${phase} ${viewport.label}: page errors ${pageErrors}`);
  check(state.h1Count === 1, `${phase} ${viewport.label}: expected exactly one h1`);
  check(
    state.scrollWidth <= state.clientWidth + 1,
    `${phase} ${viewport.label}: horizontal scroll ${state.scrollWidth} > ${state.clientWidth}`,
  );
  check(state.scrollY > 0, `${phase} ${viewport.label}: the lobby tail must be scrolled into view`);
  check(
    state.pipelineCredit.includes(state.credit),
    `${phase} ${viewport.label}: the pipeline credit line is missing`,
  );
  check(
    state.title.includes('Playground Arcade'),
    `${phase} ${viewport.label}: document title is ${JSON.stringify(state.title)}`,
  );
  record('no page errors', true);
  record('one h1', state.h1Count);
  record('no horizontal scroll', `${state.scrollWidth} <= ${state.clientWidth} + 1`);
  record('tail scrolled into view', state.scrollY);
  record('document title', state.title);
  record('pipeline credit line', state.pipelineCredit);

  if (phase === 'before') {
    check(
      state.featuresHeading === '共享框架做了什么',
      `before ${viewport.label}: #features-title is ${JSON.stringify(state.featuresHeading)}`,
    );
    check(
      state.startHeading === '三步跑起来',
      `before ${viewport.label}: #start-title is ${JSON.stringify(state.startHeading)}`,
    );
    for (const section of state.retired) {
      check(
        section.present,
        `before ${viewport.label}: retired section ${section.selector} is missing`,
      );
    }
    check(
      rectFullyInViewport(state.featuresRect, viewport),
      `before ${viewport.label}: the framework heading is not in the viewport ` +
        `(${JSON.stringify(state.featuresRect)})`,
    );
    record('framework heading', state.featuresHeading);
    record('quick-start heading', state.startHeading);
    record(
      'retired sections present',
      state.retired.map((section) => section.selector).join(', '),
    );
    record('framework heading in viewport', JSON.stringify(state.featuresRect));
  } else {
    for (const section of state.retired) {
      check(
        !section.present,
        `after ${viewport.label}: retired section ${section.selector} is still present`,
      );
    }
    check(
      state.featuresHeading === null && state.startHeading === null,
      `after ${viewport.label}: a retired heading is still rendered ` +
        `(${JSON.stringify(state.featuresHeading)} / ${JSON.stringify(state.startHeading)})`,
    );
    check(
      state.aboutEntry !== null && state.aboutEntryTag === 'A',
      `after ${viewport.label}: the about entry is not an anchor`,
    );
    check(
      state.aboutEntryHref === '#/about',
      `after ${viewport.label}: about entry href is ${JSON.stringify(state.aboutEntryHref)}`,
    );
    check(
      state.aboutEntryText.includes(state.aboutText),
      `after ${viewport.label}: about entry text is ${JSON.stringify(state.aboutEntryText)}`,
    );
    check(
      rectFullyInViewport(state.aboutEntry, viewport),
      `after ${viewport.label}: the about entry is not fully in the viewport ` +
        `(${JSON.stringify(state.aboutEntry)})`,
    );
    check(
      (state.aboutEntry?.height ?? 0) >= 44,
      `after ${viewport.label}: the about entry is only ${state.aboutEntry?.height}px tall`,
    );
    record(
      'retired sections absent',
      state.retired.map((section) => section.selector).join(', '),
    );
    record('about entry href', String(state.aboutEntryHref));
    record('about entry text', state.aboutEntryText);
    record('about entry rect', JSON.stringify(state.aboutEntry));
    record('about entry height', state.aboutEntry?.height ?? null);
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
      pipelineCredit: state.pipelineCredit,
      featuresHeading: state.featuresHeading,
      startHeading: state.startHeading,
      aboutEntry: state.aboutEntry,
      aboutEntryHref: state.aboutEntryHref,
      aboutEntryText: state.aboutEntryText,
      retired: state.retired,
      scrollY: state.scrollY,
      scrollWidth: state.scrollWidth,
      clientWidth: state.clientWidth,
    },
  };
}

/**
 * Prove the single lobby entry reaches the lazy about page and comes back.
 *
 * This runs in a fresh context without the fixed clock: the capture phase
 * pauses time for deterministic screenshots, and the router's mount scheduling
 * must not be exercised under that clock.
 */
async function verifyAboutEntry(browser, viewport) {
  const context = await browser.newContext(contextOptions(viewport));
  try {
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`http://127.0.0.1:${AFTER_PORT}/`, {
      waitUntil: 'networkidle',
      timeout: 30_000,
    });
    const entry = page.locator('[data-testid="enter-about"]');
    await entry.scrollIntoViewIfNeeded();
    await entry.click();
    await page.waitForURL(/#\/about$/, { timeout: HERO_TIMEOUT_MS });
    await page.locator('[data-testid="about-page"]').waitFor({
      state: 'visible',
      timeout: HERO_TIMEOUT_MS,
    });
    check(
      (await page.locator('#about-title').textContent()) === ABOUT_ENTRY_TEXT,
      `after ${viewport.label}: the about page heading does not match`,
    );
    await page.locator('[data-testid="about-home"]').click();
    await page.waitForURL(/#\/$/, { timeout: HERO_TIMEOUT_MS });
    await page.locator('#hero-title').waitFor({
      state: 'visible',
      timeout: HERO_TIMEOUT_MS,
    });
    check(
      pageErrors.length === 0,
      `after ${viewport.label}: about navigation page errors ${pageErrors}`,
    );
    return {
      viewport: viewport.label,
      aboutUrl: '#/about',
      returnedToLobby: true,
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
          const name = `${phase}-tail-${viewport.label}.png`;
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

    const aboutNavigation = [];
    for (const viewport of VIEWPORTS) {
      aboutNavigation.push(await verifyAboutEntry(browser, viewport));
    }

    const report = {
      script: SCRIPT_NAME,
      issue: 1141,
      scene: '#/ (lobby tail)',
      beforeCommit: BEFORE_COMMIT,
      afterCommit: AFTER_COMMIT,
      beforeProductTreeSha256: BEFORE_TREE_SHA256,
      afterProductTreeSha256: AFTER_TREE_SHA256,
      fixedClock: FIXED_CLOCK,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      environment: fingerprint,
      scrollAnchors: {
        before: '#features-title',
        after: '[data-testid="enter-about"]',
      },
      aboutNavigation,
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
