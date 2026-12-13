#!/usr/bin/env node
/**
 * Before / After evidence for PR #1172 (#/about page content, Issue #1141 t2).
 *
 * The lane compares two real product builds of the same route, so the only
 * difference between a Before and an After PNG is the product code:
 *
 * - `before`: 95110869 — the `main` commit the PR is based on. `#/about` is the
 *   t1 empty shell: one empty `data-testid="about-page"` section, no h1 and no
 *   page content.
 * - `after`: 56c31f91 — the PR's product commit. `#/about` renders the full
 *   page: the framework feature grid, the three-step quick start, the
 *   next-game placeholder card and the「返回大厅」footer link.
 *
 * Both trees are expanded with `git archive` on the host (see README.md) and
 * built independently; the script never builds the current checkout as After
 * and never falls back to `git rev-parse HEAD`. `--after-commit` is mandatory
 * and must equal the pinned After commit.
 *
 * Each phase and viewport produces two PNGs: the viewport shot (1440x1000 /
 * 320x640) and a full-page shot at the same width. The full-page shot is what
 * shows the whole page, including the footer and the placeholder card, in one
 * image.
 *
 * The run proves the acceptance condition the review asked for:
 * `document.documentElement.scrollWidth === clientWidth` at both viewports, so
 * 320x640 has no horizontal scroll.
 *
 * Usage (prepare both archives on the host first, see README.md):
 *
 *   mkdir -p .plan/plan-1141-fix-0-before .plan/plan-1141-fix-0-after
 *   git archive 95110869 | tar -x -C .plan/plan-1141-fix-0-before
 *   git archive 56c31f91 | tar -x -C .plan/plan-1141-fix-0-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1141-fix-0/capture.mjs \
 *     --after-commit 56c31f91797e239dfb93ef374a52f8174712b001
 *
 * Screenshots are first written as `<final name>.tmp`; nothing is published
 * until every phase and every assertion passed, so a failed run removes its own
 * temporary files and leaves the committed PNGs and report intact.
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
import { join, relative, resolve, sep } from 'node:path';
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
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1141-fix-0/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1141-fix-0';
const DEFAULT_PREVIEW_PORT = 4313;
const DEFAULT_BEFORE_ROOT = '.plan/plan-1141-fix-0-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-1141-fix-0-after';

const BEFORE_PRODUCT_COMMIT = '95110869ddb63266dfbc99bae658b16263716492';
const AFTER_PRODUCT_COMMIT = '4e82f5969e9b3a3fcf887ae5d46d2eecb11f9bde';

/** The one route under test, the title and h1 the page asks the shell for. */
const ABOUT_HASH = '#/about';
const ABOUT_TITLE = '这个街机厅是怎么造的 · Playground Arcade';
const ABOUT_H1 = '这个街机厅是怎么造的';
const ABOUT_HOME_TEXT = '返回大厅';

/** Both phases and every PNG share these context options. */
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const FIXED_CLOCK = '2026-12-13T12:00:00Z';
const SETTLE_MS = 300;

/** Expected content of the rendered page; Before has none of it. */
const AFTER_FEATURE_CARDS = 6;
const AFTER_STEPS = 3;
const AFTER_CHILD_SECTIONS = 5;

const VIEWPORTS = [
  {
    kind: 'desktop',
    label: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
  },
  {
    kind: 'narrow',
    label: '320x640',
    width: 320,
    height: 640,
    deviceScaleFactor: 1,
  },
];

const ARGS = process.argv.slice(2);
/**
 * Only the desktop DPR-1 target is recorded: the 320x640 shot uses the same
 * Chromium desktop context at 320 CSS pixels wide, so 320x640 is the real
 * viewport rather than a DPR-2 phone image.
 */
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
}

/**
 * Mandatory explicit After product commit.
 *
 * The archive supplies the built sources; the flag labels the report and must
 * equal the pinned commit. This script never reads `git rev-parse HEAD`, which
 * could label a checkout that is not the tree actually built.
 */
const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);

const ENGINE = parseCaptureEngine(ARGS);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const AFTER_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const BEFORE_PORT = AFTER_PORT + 1;
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

/** Stable file name: `<phase>-about-<viewport>.png` plus the full-page twin. */
function shotNames(phase, viewport) {
  const base = `${phase}-about-${viewport.label}`;
  return { viewport: `${base}.png`, full: `${base}-full.png` };
}

function pageUrl(origin) {
  return `${origin}/${ABOUT_HASH}`;
}

function displayRoot(root) {
  const path = relative(REPO_ROOT, root) || '.';
  return path.split(sep).join('/');
}

/** Point one prepared product tree at this checkout's node_modules (same lockfile). */
function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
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

/**
 * Expand one pinned product archive with `git archive` when it is not prepared.
 *
 * This is a host convenience: inside the fixed capture container the worktree's
 * `.git` file points at a gitdir outside the mount, so the caller's
 * `git archive` steps (documented in README.md) are the reliable path there.
 * The fallback never overwrites an existing product tree.
 */
function expandArchive(commit, root) {
  mkdirSync(root, { recursive: true });
  let archive;
  try {
    archive = execFileSync('git', ['archive', commit], {
      cwd: REPO_ROOT,
      encoding: 'buffer',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return false;
  }
  const extracted = spawnSync('tar', ['-x', '-C', root], {
    input: archive,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  return extracted.status === 0;
}

/** Prepare one pinned product archive and prove it exists before any build. */
function prepareProductRoot(root, { commit, name }) {
  if (!existsSync(join(root, 'package.json'))) {
    expandArchive(commit, root);
  }
  if (!existsSync(join(root, 'package.json'))) {
    const label = displayRoot(root);
    throw new Error(
      `${name} product tree ${root} is missing. Prepare the pinned ` +
        `${commit.slice(0, 8)} tree first:\n` +
        `  mkdir -p ${label}\n` +
        `  git archive ${commit.slice(0, 8)} | tar -x -C ${label}\n` +
        'Inside the capture container git is not available, so run the ' +
        'archive step on the host before the container command.',
    );
  }
  linkSharedDependencies(root);
}

function buildTree(root, label) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree.`);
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
    colorScheme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  };
}

/**
 * Wait until the shell has painted the about route: `#app[data-route=about]`
 * is set, the lazily imported `about-page` section is mounted and the loading
 * `aria-busy` marker is gone. Before and After use the same wait.
 */
async function waitForAboutPage(page) {
  await page.waitForFunction(
    () => {
      const app = document.getElementById('app');
      const view = document.getElementById('view');
      return (
        app?.dataset.route === 'about' &&
        view?.getAttribute('aria-busy') !== 'true' &&
        view?.querySelector('[data-testid="about-page"]') !== null
      );
    },
    null,
    { timeout: 30_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

/** Read the page content, geometry and context facts the assertions need. */
function readState(page) {
  return page.evaluate(() => {
    const rectOf = (element) => {
      if (!(element instanceof Element)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        right: box.right,
        bottom: box.bottom,
      };
    };
    const textOf = (element) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const aboutPage = document.querySelector('[data-testid="about-page"]');
    const nextGrid = document.querySelector(
      '.about-page__next .game-grid',
    );
    const placeholder = document.querySelector(
      '[data-testid="about-next-game"]',
    );
    const home = document.querySelector('[data-testid="about-home"]');
    const footer = document.querySelector('.about-page__footer');
    return {
      hash: window.location.hash,
      route: document.getElementById('app')?.dataset.route ?? null,
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      h1: textOf(document.querySelector('h1')),
      aboutPageCount: document.querySelectorAll(
        '[data-testid="about-page"]',
      ).length,
      aboutChildCount: aboutPage?.children.length ?? null,
      sectionCount: document.querySelectorAll('.about-page > .section').length,
      featureCardCount: document.querySelectorAll(
        '.about-page .feature-card',
      ).length,
      stepCount: document.querySelectorAll('.about-page .steps > li').length,
      codeCardCount: document.querySelectorAll('.about-page .code-card').length,
      placeholderCount: document.querySelectorAll(
        '[data-testid="about-next-game"]',
      ).length,
      placeholderBox: rectOf(placeholder),
      nextGridColumns: nextGrid
        ? window.getComputedStyle(nextGrid).gridTemplateColumns
        : null,
      nextGridBox: rectOf(nextGrid),
      footerBox: rectOf(footer),
      footerDirection: footer
        ? window.getComputedStyle(footer).flexDirection
        : null,
      home: home
        ? {
            tag: home.tagName,
            text: textOf(home),
            href: home.getAttribute('href'),
            box: rectOf(home),
          }
        : null,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      locale: navigator.language,
      devicePixelRatio: window.devicePixelRatio,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
    };
  });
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

/** Assertions every phase and viewport share. */
function assertCommon(record) {
  const { state, viewport, file, fullFile, png, fullPng } = record;
  if (record.pageErrors.length > 0) {
    throw new Error(`${file}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (state.route !== 'about' || state.hash !== ABOUT_HASH) {
    throw new Error(
      `${file}: expected route about at ${ABOUT_HASH}, got ` +
        `${String(state.route)} at ${state.hash}`,
    );
  }
  if (state.title !== ABOUT_TITLE) {
    throw new Error(`${file}: unexpected document.title ${state.title}`);
  }
  if (state.aboutPageCount !== 1) {
    throw new Error(
      `${file}: expected exactly one about page, got ${state.aboutPageCount}`,
    );
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${file}: the reduced-motion context was not applied`);
  }
  if (!state.prefersDark) {
    throw new Error(`${file}: the dark colour scheme was not applied`);
  }
  if (state.locale !== LOCALE) {
    throw new Error(`${file}: expected the ${LOCALE} locale, got ${state.locale}`);
  }
  if (state.devicePixelRatio !== viewport.deviceScaleFactor) {
    throw new Error(
      `${file}: expected DPR ${viewport.deviceScaleFactor}, got ${state.devicePixelRatio}`,
    );
  }
  if (state.scrollY !== 0) {
    throw new Error(`${file}: expected scrollY 0, got ${state.scrollY}`);
  }
  // The acceptance condition the review asked for: no horizontal scroll at
  // either viewport, including 320x640.
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${file}: the page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  if (
    png.width !== viewport.width * viewport.deviceScaleFactor ||
    png.height !== viewport.height * viewport.deviceScaleFactor
  ) {
    throw new Error(
      `${file}: PNG ${png.width}x${png.height} does not match ` +
        `${viewport.label} at DPR ${viewport.deviceScaleFactor}`,
    );
  }
  if (fullPng.width !== viewport.width * viewport.deviceScaleFactor) {
    throw new Error(
      `${fullFile}: full-page PNG width ${fullPng.width} does not match ` +
        `${viewport.width} at DPR ${viewport.deviceScaleFactor}`,
    );
  }
  if (fullPng.height < viewport.height * viewport.deviceScaleFactor) {
    throw new Error(
      `${fullFile}: full-page PNG ${fullPng.width}x${fullPng.height} is ` +
        `shorter than the ${viewport.label} viewport`,
    );
  }
}

/** Before: the t1 empty shell renders no content, h1, cards or footer link. */
function assertBefore(record) {
  const { state, file } = record;
  if (state.aboutChildCount !== 0) {
    throw new Error(
      `${file}: the Before shell must stay empty, got ` +
        `${state.aboutChildCount} child nodes`,
    );
  }
  if (state.h1Count !== 0) {
    throw new Error(`${file}: the Before shell must render no h1`);
  }
  for (const [label, count] of [
    ['feature cards', state.featureCardCount],
    ['steps', state.stepCount],
    ['code cards', state.codeCardCount],
    ['placeholder cards', state.placeholderCount],
  ]) {
    if (count !== 0) {
      throw new Error(`${file}: the Before shell must render no ${label}, got ${count}`);
    }
  }
  if (state.home !== null) {
    throw new Error(`${file}: the Before shell must not render the home link`);
  }
}

/** Split a computed `grid-template-columns` value into its track list. */
function gridTracks(value) {
  return value === null || value.trim() === '' ? [] : value.trim().split(/\s+/);
}

/** After: the complete page, the single-column placeholder and the footer. */
function assertAfter(record) {
  const { state, file, phase, viewport } = record;
  if (state.h1Count !== 1 || state.h1 !== ABOUT_H1) {
    throw new Error(
      `${file}: expected the one about h1「${ABOUT_H1}」, got ` +
        `${String(state.h1)} (${state.h1Count} h1)`,
    );
  }
  if (state.aboutChildCount !== AFTER_CHILD_SECTIONS) {
    throw new Error(
      `${file}: expected ${AFTER_CHILD_SECTIONS} page children, got ` +
        `${state.aboutChildCount}`,
    );
  }
  if (state.sectionCount !== 3) {
    throw new Error(
      `${file}: expected three page sections, got ${state.sectionCount}`,
    );
  }
  if (state.featureCardCount !== AFTER_FEATURE_CARDS) {
    throw new Error(
      `${file}: expected ${AFTER_FEATURE_CARDS} feature cards, got ` +
        `${state.featureCardCount}`,
    );
  }
  if (state.stepCount !== AFTER_STEPS) {
    throw new Error(
      `${file}: expected ${AFTER_STEPS} quick-start steps, got ${state.stepCount}`,
    );
  }
  if (state.codeCardCount !== 1) {
    throw new Error(
      `${file}: expected one code card, got ${state.codeCardCount}`,
    );
  }
  if (state.placeholderCount !== 1) {
    throw new Error(
      `${file}: expected one placeholder card, got ${state.placeholderCount}`,
    );
  }
  // The placeholder reuses the shared game grid with one fixed 360px track.
  const tracks = gridTracks(state.nextGridColumns);
  if (tracks.length !== 1) {
    throw new Error(
      `${file}: the placeholder grid must have one column, got ` +
        `${String(state.nextGridColumns)}`,
    );
  }
  const placeholder = state.placeholderBox;
  if (placeholder === null || placeholder.width === 0) {
    throw new Error(`${file}: the placeholder card has no visible box`);
  }
  if (placeholder.right > viewport.width + 0.5) {
    throw new Error(
      `${file}: the placeholder card overflows horizontally ` +
        `(right ${placeholder.right}, viewport ${viewport.width})`,
    );
  }
  if (viewport.kind === 'desktop' && placeholder.width > 360.5) {
    throw new Error(
      `${file}: the desktop placeholder card must stay card-sized, got ` +
        `${placeholder.width}px wide`,
    );
  }
  if (viewport.kind === 'narrow') {
    if (placeholder.width > viewport.width + 0.5) {
      throw new Error(
        `${file}: the placeholder card is ${placeholder.width}px wide at ` +
          `${viewport.width}px`,
      );
    }
    if (state.footerDirection !== 'column') {
      throw new Error(
        `${file}: the footer must stack at ${viewport.width}px, got ` +
          `flex-direction ${String(state.footerDirection)}`,
      );
    }
  } else if (state.footerDirection !== 'row') {
    throw new Error(
      `${file}: the desktop footer must stay in one row, got ` +
        `flex-direction ${String(state.footerDirection)}`,
    );
  }
  if (state.home === null) {
    throw new Error(`${file}: the page has no「${ABOUT_HOME_TEXT}」link`);
  }
  if (state.home.tag !== 'A' || state.home.href !== '#/') {
    throw new Error(
      `${file}: the「${ABOUT_HOME_TEXT}」link must point at #/, got ` +
        JSON.stringify({ tag: state.home.tag, href: state.home.href }),
    );
  }
  if (state.home.text !== ABOUT_HOME_TEXT) {
    throw new Error(
      `${file}: unexpected home link text ${String(state.home.text)}`,
    );
  }
  if (state.home.box === null || state.home.box.height < 44) {
    throw new Error(
      `${file}: the home link is ${state.home.box?.height ?? 'missing'}px high, ` +
        'expected >= 44px',
    );
  }
  if (phase !== 'after') {
    throw new Error(`${file}: the rendered content belongs to the After phase`);
  }
}

/**
 * Capture one phase and viewport: the viewport shot and the full-page twin.
 * The two screenshots are written as `.tmp` and only asserted, never published
 * from here; the caller publishes after all phases passed.
 */
async function capture(browser, origin, phase, viewport) {
  const names = shotNames(phase, viewport);
  const viewportPath = join(EVIDENCE_DIR, names.viewport);
  const fullPath = join(EVIDENCE_DIR, names.full);
  const viewportTemp = `${viewportPath}.tmp`;
  const fullTemp = `${fullPath}.tmp`;
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));
    await page.goto(pageUrl(origin), { waitUntil: 'networkidle' });
    await waitForAboutPage(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: viewportTemp,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    await page.screenshot({
      path: fullTemp,
      type: 'png',
      fullPage: true,
      animations: 'disabled',
    });
    const state = await readState(page);

    const record = {
      phase,
      viewport,
      file: names.viewport,
      fullFile: names.full,
      path: viewportPath,
      fullPath,
      temps: [viewportTemp, fullTemp],
      url: pageUrl(origin),
      state,
      pageErrors,
      png: pngSize(viewportTemp),
      fullPng: pngSize(fullTemp),
      sha256: sha256(viewportTemp),
      fullSha256: sha256(fullTemp),
    };
    assertCommon(record);
    if (phase === 'before') {
      assertBefore(record);
    } else {
      assertAfter(record);
    }
    console.log(
      JSON.stringify({
        file: record.file,
        fullFile: record.fullFile,
        phase,
        viewport: viewport.label,
        dpr: viewport.deviceScaleFactor,
        png: record.png,
        fullPng: record.fullPng,
        sha256: record.sha256,
        fullSha256: record.fullSha256,
        h1: state.h1,
        aboutChildCount: state.aboutChildCount,
        scrollWidth: state.scrollWidth,
        clientWidth: state.clientWidth,
      }),
    );
    return record;
  } catch (error) {
    for (const temp of [viewportTemp, fullTemp]) {
      try {
        unlinkSync(temp);
      } catch {
        // The screenshot may not have been written yet.
      }
    }
    throw error;
  } finally {
    await context.close().catch(() => {});
  }
}

async function capturePhase(browser, origin, phase) {
  const records = [];
  for (const viewport of VIEWPORTS) {
    records.push(await capture(browser, origin, phase, viewport));
  }
  return records;
}

async function captureBeforeAndAfter() {
  // The explicit flag is mandatory and must name the pinned product commit;
  // this check runs before any archive is prepared or built.
  if (AFTER_COMMIT_ARG === null) {
    throw new Error(
      'This capture needs --after-commit <sha>; the pinned After product ' +
        `commit is ${AFTER_PRODUCT_COMMIT}.`,
    );
  }
  if (AFTER_COMMIT_ARG !== AFTER_PRODUCT_COMMIT) {
    throw new Error(
      `--after-commit ${AFTER_COMMIT_ARG} does not match the pinned After ` +
        `product commit ${AFTER_PRODUCT_COMMIT}.`,
    );
  }

  const beforeRoot = resolve(
    REPO_ROOT,
    process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
  );
  const afterRoot = resolve(
    REPO_ROOT,
    process.env.AFTER_ROOT ?? DEFAULT_AFTER_ROOT,
  );

  prepareProductRoot(beforeRoot, { commit: BEFORE_PRODUCT_COMMIT, name: 'Before' });
  prepareProductRoot(afterRoot, { commit: AFTER_PRODUCT_COMMIT, name: 'After' });

  buildTree(beforeRoot, `before (${BEFORE_PRODUCT_COMMIT.slice(0, 8)})`);
  buildTree(afterRoot, `after (${AFTER_PRODUCT_COMMIT.slice(0, 8)})`);

  let beforeServer = null;
  let afterServer = null;
  let browser = null;
  const records = [];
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
    records.push(...(await capturePhase(browser, BEFORE_ORIGIN, 'before')));
    await stopServer(beforeServer);
    beforeServer = null;

    afterServer = startPreview(afterRoot, AFTER_PORT);
    await waitForPreviewServer(afterServer, {
      origin: AFTER_ORIGIN,
      port: AFTER_PORT,
      timeoutMs: 60_000,
    });
    records.push(...(await capturePhase(browser, AFTER_ORIGIN, 'after')));

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
      source: SCRIPT_NAME,
    });

    // Publish only after every assertion passed, so a failed run cannot
    // replace the committed evidence.
    for (const record of records) {
      renameSync(record.temps[0], record.path);
      renameSync(record.temps[1], record.fullPath);
    }

    const report = {
      pr: 1172,
      issue: 1141,
      page: ABOUT_HASH,
      baselineCommit: BEFORE_PRODUCT_COMMIT,
      afterCommit: AFTER_PRODUCT_COMMIT,
      engine: engineLabel(ENGINE),
      browserVersion: browser.version(),
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      captureCommand:
        `npm run screenshots:container -- ${SCRIPT_NAME} ` +
        `--after-commit ${AFTER_PRODUCT_COMMIT}`,
      capturedAt: new Date().toISOString(),
      previewPort: AFTER_PORT,
      beforePort: BEFORE_PORT,
      viewports: VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
        label,
        width,
        height,
        deviceScaleFactor,
      })),
      context: {
        colorScheme: COLOR_SCHEME,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezoneId: TIMEZONE,
        fixedClock: FIXED_CLOCK,
      },
      expected: {
        title: ABOUT_TITLE,
        h1: ABOUT_H1,
        featureCards: AFTER_FEATURE_CARDS,
        steps: AFTER_STEPS,
        homeLink: { href: '#/', text: ABOUT_HOME_TEXT },
      },
      shots: records.map((record) => ({
        file: record.file,
        fullFile: record.fullFile,
        phase: record.phase,
        viewport: record.viewport.label,
        deviceScaleFactor: record.viewport.deviceScaleFactor,
        url: record.url,
        png: record.png,
        fullPng: record.fullPng,
        sha256: record.sha256,
        fullSha256: record.fullSha256,
        state: record.state,
      })),
    };
    const reportPath = join(EVIDENCE_DIR, 'capture-report.json');
    writeFileSync(`${reportPath}.tmp`, `${JSON.stringify(report, null, 2)}\n`);
    renameSync(`${reportPath}.tmp`, reportPath);

    published = true;
    console.log(`Captured ${records.length * 2} PNGs into ${EVIDENCE_DIR}`);
  } finally {
    if (!published) {
      for (const record of records) {
        for (const temp of record.temps) {
          try {
            unlinkSync(temp);
          } catch {
            // Already moved or never written.
          }
        }
      }
      try {
        unlinkSync(join(EVIDENCE_DIR, 'capture-report.json.tmp'));
      } catch {
        // No temporary report was written.
      }
    }
    await closeCaptureBrowser(browser);
    await stopServer(beforeServer);
    await stopServer(afterServer);
  }
}

mkdirSync(EVIDENCE_DIR, { recursive: true });
await captureBeforeAndAfter();
