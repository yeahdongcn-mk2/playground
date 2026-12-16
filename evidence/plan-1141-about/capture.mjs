#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1141: the `#/about` route gains its real
 * content. Before is the merged main just before the content task, when
 * `#/about` was only the shipped route plus an empty section skeleton; After is
 * the merged main baseline this ticket starts from, where the same route
 * renders「共享框架做了什么」「三步跑起来」and the `about-next-game` placeholder
 * card, and ends with the `about-home` return link.
 *
 * Both phases are built and captured in the same fixed Playwright container,
 * with the same scene (`#/about`), viewports (1440x1000 and 320x640 at DPR 1),
 * dark colour scheme, `reducedMotion: reduce`, `locale: zh-CN`, UTC and a fixed
 * clock. Each phase captures the top of the page, the only scroll state both
 * phases share, so the pair differs only by the product build. The three
 * content blocks, the `#/` return link, the 44px touch targets, the absence of
 * horizontal scroll, the console errors and the zero fetch / XHR / WebSocket
 * counts are asserted in `capture-report.json`; the frame includes a positive
 * probe self-check so a probe that never fires cannot pass as zero.
 *
 * The capture container cannot run git against this worktree's `.git` file, so
 * prepare the two pinned source trees on the host first:
 *
 *   mkdir -p .plan/plan-1141-about-before .plan/plan-1141-about-after
 *   git archive 95110869 | tar -x -C .plan/plan-1141-about-before
 *   git archive <after-commit> | tar -x -C .plan/plan-1141-about-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1141-about/capture.mjs \
 *     --after-commit <after-commit>
 *
 * The script validates each prepared tree for the source markers of its phase
 * and for the pinned product-tree digest before `vite build`, symlinks this
 * checkout's `node_modules`, builds both trees with the same Vite binary,
 * starts both previews on PREVIEW_PORT / PREVIEW_PORT + 1, captures the four
 * PNGs and writes `capture-report.json`. A failed assertion never leaves a
 * half-written image or mixed evidence: the four PNGs are staged as `.tmp`
 * files and published only after every phase, viewport and the lobby round
 * trip passed; the report is written last.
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

const SCRIPT_NAME = 'evidence/plan-1141-about/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1141-about';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4372;
const BEFORE_ROOT = '.plan/plan-1141-about-before';
const AFTER_ROOT = '.plan/plan-1141-about-after';
// Merged main just before the about-page content task (#1172): the route and
// the lazy dispatch were settled by #1167, while renderAboutPage still returned
// one empty section and the page carried no content or local stylesheet.
const BEFORE_COMMIT = '95110869ddb63266dfbc99bae658b16263716492';
// The merged main commit this ticket starts from: the content task is merged
// and the page renders all three blocks. The evidence commit that adds this
// directory has the same product tree, so the digest stays stable.
const PINNED_AFTER_COMMIT = '629239ab4062fc5520e90ea5c5190c605e0d5e9f';
// Aggregate digests of each pinned product tree (src/, index.html, package
// files, vite config, public/, plus the controlled scripts/ build inputs;
// test files excluded). They stop a stale `.plan` extraction from being built
// under a new commit.
const BEFORE_TREE_SHA256 =
  '0e2113b831438595c01a48aeda2dbdc41912f42195e6dfd514e3feeebc8da49f';
const AFTER_TREE_SHA256 =
  '5b906c23b272810f0cc64d552f2d58db22c2710c9a39335220110e7dc29e8ae3';
const BEFORE_FILE_COUNT = 150;
const AFTER_FILE_COUNT = 151;
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const SETTLE_MS = 300;
const ABOUT_TIMEOUT_MS = 20_000;
const VIEWPORTS = Object.freeze([
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
]);
const ABOUT_TITLE = '这个街机厅是怎么造的';
const FEATURES_HEADING = '共享框架做了什么';
const QUICK_START_HEADING = '三步跑起来';
const NEXT_HEADING = '下一款 你的游戏';
const ABOUT_HOME_TEXT = '返回大厅';
const MIN_TOUCH_HEIGHT = 44;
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
  // commit) needs the 137 MB product trees; a pure declaration query must not
  // materialise them.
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
    check(
      !stats.isDirectory() || stats.isSymbolicLink(),
      `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
        `checkout dependency link; remove it and re-run (do not copy node_modules).`,
    );
    unlinkSync(link);
  } catch (error) {
    if (error instanceof Error && error.message.includes('is a real directory')) {
      throw error;
    }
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
  const archivePath = join(root, `.plan-1141-about-${process.pid}.tar`);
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

function readSource(root, file) {
  return readFileSync(join(root, file), 'utf8');
}

/**
 * Prepare one source tree and prove it is the phase it claims to be.
 *
 * The product-tree digest check runs before the Vite build, so a stale or
 * drifted extraction fails without writing a screenshot, and the source
 * markers prove the phase even if a future commit happens to keep the digest
 * constant by coincidence.
 */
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
  const expectedCount = phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${actualCount} files) != expected ${expectedTree} (${expectedCount} files); ` +
      `remove the stale tree and re-extract ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );

  const about = readSource(root, 'src/app/about-page.ts');
  const app = readSource(root, 'src/app/app.ts');
  check(
    app.includes("route.kind === 'about'") && app.includes("import('./about-page')"),
    `${phase}: ${displayRoot(root)} is missing the about route dispatch.`,
  );

  if (phase === 'before') {
    for (const marker of [
      'renderAboutPage',
      "section.setAttribute('data-testid', 'about-page')",
    ]) {
      check(
        about.includes(marker),
        `before: ${displayRoot(root)} is missing the empty about skeleton marker ` +
          `${JSON.stringify(marker)}; it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
      );
    }
    for (const retired of [
      FEATURES_HEADING,
      QUICK_START_HEADING,
      'about-next-game',
      'about-home',
      'FRAMEWORK_FEATURES',
      'QUICK_START_STEPS',
    ]) {
      check(
        !about.includes(retired),
        `before: ${displayRoot(root)} already carries the filled-page marker ` +
          `${JSON.stringify(retired)}; it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
      );
    }
    check(
      !existsSync(join(root, 'src/app/about-page.css')),
      `before: ${displayRoot(root)} already carries src/app/about-page.css; ` +
        `it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
    );
  } else {
    for (const marker of [
      FEATURES_HEADING,
      QUICK_START_HEADING,
      NEXT_HEADING,
      'about-next-game',
      'about-home',
      'data-testid="about-features"',
      'data-testid="about-quick-start"',
      'data-testid="about-next"',
    ]) {
      check(
        about.includes(marker),
        `after: ${displayRoot(root)} is missing the filled-page marker ` +
          `${JSON.stringify(marker)}; it is not ${AFTER_COMMIT.slice(0, 8)}.`,
      );
    }
    check(
      existsSync(join(root, 'src/app/about-page.css')),
      `after: ${displayRoot(root)} is missing src/app/about-page.css.`,
    );
    const hub = readSource(root, 'src/app/hub.ts');
    for (const marker of ['aboutHref()', 'data-testid="enter-about"']) {
      check(
        hub.includes(marker),
        `after: ${displayRoot(root)} is missing the lobby about entry marker ` +
          `${JSON.stringify(marker)}.`,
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
  // A plain Vite build omits the generated service worker; the shell then
  // requests ./sw.js, the preview's SPA fallback returns index.html and the
  // browser logs a console error. Generate the same PWA artifacts `npm run
  // build` writes so the captured app is the real production build.
  execFileSync(process.execPath, [join(root, 'scripts', 'generate-pwa.mjs')], {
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

/**
 * Count every fetch, XHR open and WebSocket construction before the app runs.
 *
 * The probe is installed as an init script so it wraps the browser globals
 * before any module evaluates. The positive control below exercises all three
 * counters after the capture, so a probe that never fires cannot pass as zero.
 */
function installNetworkProbe(context) {
  return context.addInitScript(() => {
    const counts = { fetch: 0, xhr: 0, websocket: 0 };
    Object.defineProperty(window, '__captureNetwork', {
      value: counts,
      configurable: true,
    });

    const originalFetch = window.fetch;
    window.fetch = function (...args) {
      counts.fetch += 1;
      return originalFetch.apply(this, args);
    };

    const xhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (...args) {
      counts.xhr += 1;
      return xhrOpen.apply(this, args);
    };

    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args, newTarget) {
        counts.websocket += 1;
        return Reflect.construct(target, args, newTarget);
      },
    });
  });
}

function readNetwork(page) {
  return page.evaluate(() => ({ ...window.__captureNetwork }));
}

/**
 * Prove the three network counters observe real calls on this page.
 *
 * Runs after the screenshot and the zero-count assertion: its own fetch, XHR
 * and WebSocket calls intentionally increment the counters, so the probe is
 * not a dead wrapper. The later console output of the deliberately failed
 * WebSocket is not part of the page-load assertion.
 */
async function runProbeSelfCheck(page) {
  const before = await readNetwork(page);
  await page.evaluate(() => {
    window.fetch('/favicon.svg').catch(() => {});
    const xhr = new XMLHttpRequest();
    xhr.open('GET', '/favicon.svg');
    xhr.send();
    try {
      new WebSocket('ws://127.0.0.1:1');
    } catch {
      // The constructor is still counted even when the URL is rejected.
    }
  });
  await page.waitForTimeout(200);
  const after = await readNetwork(page);
  return {
    before,
    after,
    delta: {
      fetch: after.fetch - before.fetch,
      xhr: after.xhr - before.xhr,
      websocket: after.websocket - before.websocket,
    },
  };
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

/**
 * Read the about page state once the route has settled.
 *
 * All measurements are taken at scroll 0, the page top shared by both phases.
 * The return link is measured even though it is below the fold; its bounding
 * box still carries the touch height the CSS sets.
 */
function readAboutState(page) {
  return page.evaluate(() => {
    const box = (element) => {
      if (element === null) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    };
    const text = (selector) =>
      (document.querySelector(selector)?.textContent ?? '').trim();
    const about = document.querySelector('[data-testid="about-page"]');
    const features = document.querySelector('[data-testid="about-features"]');
    const quickStart = document.querySelector('[data-testid="about-quick-start"]');
    const next = document.querySelector('[data-testid="about-next"]');
    const placeholder = document.querySelector('[data-testid="about-next-game"]');
    const aboutHome = document.querySelector('[data-testid="about-home"]');
    const guide = quickStart?.querySelector('.section-note a') ?? null;
    const pageWidth = Math.max(
      document.documentElement.scrollWidth,
      document.body.scrollWidth,
    );
    const viewWidth = Math.max(
      document.documentElement.clientWidth,
      document.body.clientWidth,
    );
    return {
      hash: window.location.hash,
      title: document.title,
      aboutPagePresent: about !== null,
      aboutPageChildCount: about?.childElementCount ?? 0,
      aboutPageRect: box(about),
      h1Count: document.querySelectorAll('h1').length,
      h1Text: text('h1'),
      blocks: {
        features: {
          present: features !== null,
          heading: text('#about-features-title'),
          cards:
            features?.querySelectorAll('.feature-card').length ?? 0,
        },
        quickStart: {
          present: quickStart !== null,
          heading: text('#about-start-title'),
          steps: quickStart?.querySelectorAll('ol.steps > li').length ?? 0,
          codeCard:
            quickStart !== null && quickStart.querySelector('.code-card') !== null,
          guideHref: guide?.getAttribute('href') ?? null,
        },
        next: {
          present: next !== null,
          heading: text('#about-next-title'),
          placeholder: placeholder !== null,
          placeholderText: (placeholder?.textContent ?? '').trim(),
        },
      },
      aboutHome:
        aboutHome === null
          ? null
          : {
              href: aboutHome.getAttribute('href'),
              text: (aboutHome.textContent ?? '').trim(),
              rect: box(aboutHome),
              height: box(aboutHome)?.height ?? 0,
            },
      guide: {
        href: guide?.getAttribute('href') ?? null,
        rect: box(guide),
      },
      scrollY: window.scrollY,
      scrollWidth: pageWidth,
      clientWidth: viewWidth,
      network: { ...window.__captureNetwork },
    };
  });
}

async function waitForAbout(page, phase) {
  await page.locator('[data-testid="about-page"]').waitFor({
    state: phase === 'before' ? 'attached' : 'visible',
    timeout: ABOUT_TIMEOUT_MS,
  });
  if (phase === 'after') {
    await page.locator('#about-title').waitFor({
      state: 'visible',
      timeout: ABOUT_TIMEOUT_MS,
    });
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

async function capturePhase(context, phase, viewport, screenshotPath) {
  const assertions = [];
  const record = (name, value) => {
    assertions.push({ name, value });
  };
  const consoleErrors = [];
  const pageErrors = [];
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const location = message.location();
      consoleErrors.push(
        `${message.text()} @ ${location.url ?? 'unknown'}:${location.lineNumber ?? 0}`,
      );
    }
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const port = phase === 'before' ? BEFORE_PORT : AFTER_PORT;
  const origin = `http://127.0.0.1:${port}`;
  await page.clock.install({ time: new Date(FIXED_CLOCK) });
  await page.goto(`${origin}/#/about`, {
    waitUntil: 'networkidle',
    timeout: 30_000,
  });
  await waitForAbout(page, phase);
  // `install` seeds fake timers before the app runs; `setFixedTime` pins Date
  // for the screenshot while timers (and the settle wait) keep running.
  await page.clock.setFixedTime(new Date(FIXED_CLOCK));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(SETTLE_MS);

  const state = await readAboutState(page);

  check(
    state.hash === '#/about',
    `${phase} ${viewport.label}: hash is ${JSON.stringify(state.hash)}, not #/about`,
  );
  check(
    state.title.includes(ABOUT_TITLE) && state.title.includes('Playground Arcade'),
    `${phase} ${viewport.label}: document title is ${JSON.stringify(state.title)}`,
  );
  check(
    state.aboutPagePresent,
    `${phase} ${viewport.label}: the about page section is missing`,
  );
  check(
    pageErrors.length === 0,
    `${phase} ${viewport.label}: page errors ${pageErrors.join(' | ')}`,
  );
  check(
    consoleErrors.length === 0,
    `${phase} ${viewport.label}: console errors ${consoleErrors.join(' | ')}`,
  );
  check(
    state.network.fetch === 0 &&
      state.network.xhr === 0 &&
      state.network.websocket === 0,
    `${phase} ${viewport.label}: unexpected network calls ` +
      `fetch=${state.network.fetch} xhr=${state.network.xhr} ` +
      `websocket=${state.network.websocket}`,
  );
  check(
    state.scrollWidth <= state.clientWidth + 1,
    `${phase} ${viewport.label}: horizontal scroll ` +
      `${state.scrollWidth} > ${state.clientWidth}`,
  );
  check(
    state.scrollY === 0,
    `${phase} ${viewport.label}: expected the page top, scrollY=${state.scrollY}`,
  );
  record('no console errors', true);
  record('no page errors', true);
  record(
    'zero fetch/XHR/WebSocket',
    `fetch=${state.network.fetch}, xhr=${state.network.xhr}, ` +
      `websocket=${state.network.websocket}`,
  );
  record('no horizontal scroll', `${state.scrollWidth} <= ${state.clientWidth} + 1`);
  record('about page rendered', true);
  record('document title', state.title);

  if (phase === 'before') {
    check(
      state.aboutPageChildCount === 0 && state.h1Count === 0,
      `before ${viewport.label}: the skeleton is not empty ` +
        `(children=${state.aboutPageChildCount}, h1=${state.h1Count})`,
    );
    for (const [name, block] of Object.entries(state.blocks)) {
      check(
        !block.present,
        `before ${viewport.label}: ${name} block is already present`,
      );
    }
    check(
      state.aboutHome === null,
      `before ${viewport.label}: the about-home return link is already present`,
    );
    record('empty about skeleton', `children=${state.aboutPageChildCount}, h1=${state.h1Count}`);
    record('three content blocks absent', 'features, quickStart, next');
  } else {
    check(
      state.h1Count === 1 && state.h1Text === ABOUT_TITLE,
      `after ${viewport.label}: h1 is ${JSON.stringify(state.h1Text)} ` +
        `(count ${state.h1Count})`,
    );
    check(
      state.blocks.features.present &&
        state.blocks.features.heading === FEATURES_HEADING &&
        state.blocks.features.cards === 6,
      `after ${viewport.label}: the shared-framework block is ` +
        `${JSON.stringify(state.blocks.features)}`,
    );
    check(
      state.blocks.quickStart.present &&
        state.blocks.quickStart.heading === QUICK_START_HEADING &&
        state.blocks.quickStart.steps === 3 &&
        state.blocks.quickStart.codeCard,
      `after ${viewport.label}: the quick-start block is ` +
        `${JSON.stringify(state.blocks.quickStart)}`,
    );
    check(
      state.blocks.next.present &&
        state.blocks.next.heading === NEXT_HEADING &&
        state.blocks.next.placeholder &&
        state.blocks.next.placeholderText.includes('等待接入'),
      `after ${viewport.label}: the next-game block is ` +
        `${JSON.stringify(state.blocks.next)}`,
    );
    check(
      state.aboutHome !== null &&
        state.aboutHome.href === '#/' &&
        state.aboutHome.text === ABOUT_HOME_TEXT,
      `after ${viewport.label}: about-home is ${JSON.stringify(state.aboutHome)}`,
    );
    check(
      state.aboutHome !== null && state.aboutHome.height >= MIN_TOUCH_HEIGHT,
      `after ${viewport.label}: about-home is only ` +
        `${state.aboutHome?.height}px tall`,
    );
    record(
      'three content blocks',
      `${FEATURES_HEADING} (6 cards), ${QUICK_START_HEADING} (3 steps), ` +
        `${NEXT_HEADING} (placeholder)`,
    );
    record('about-home href', String(state.aboutHome?.href));
    record(
      'about-home touch height',
      `${state.aboutHome?.height} >= ${MIN_TOUCH_HEIGHT}`,
    );
  }

  const buffer = await page.screenshot({
    path: screenshotPath,
    type: 'png',
    animations: 'disabled',
    caret: 'hide',
  });
  const png = pngSize(buffer);
  check(
    png.width === viewport.width && png.height === viewport.height,
    `${phase} ${viewport.label}: PNG is ${png.width}x${png.height}`,
  );
  record('PNG dimensions', `${png.width}x${png.height}`);

  check(
    pageErrors.length === 0,
    `${phase} ${viewport.label}: page errors after screenshot ` +
      `${pageErrors.join(' | ')}`,
  );
  check(
    consoleErrors.length === 0,
    `${phase} ${viewport.label}: console errors after screenshot ` +
      `${consoleErrors.join(' | ')}`,
  );
  const consoleErrorsAtLoad = [...consoleErrors];
  const pageErrorsAtLoad = [...pageErrors];

  const probe = await runProbeSelfCheck(page);
  check(
    probe.delta.fetch >= 1 && probe.delta.xhr >= 1 && probe.delta.websocket >= 1,
    `${phase} ${viewport.label}: the network probe never fired ` +
      `(${JSON.stringify(probe)})`,
  );
  record(
    'network probe self-check',
    `fetch+${probe.delta.fetch}, xhr+${probe.delta.xhr}, ` +
      `websocket+${probe.delta.websocket}`,
  );

  const fileName = screenshotPath.split(/[\\/]/).pop()?.replace(/\.tmp$/, '') ?? '';
  return {
    file: `${EVIDENCE_DIR}/${fileName}`,
    phase,
    viewport: viewport.label,
    sha256: sha256(buffer),
    png,
    scrollAnchor: 'page top',
    assertions,
    state: {
      hash: state.hash,
      title: state.title,
      aboutPagePresent: state.aboutPagePresent,
      aboutPageChildCount: state.aboutPageChildCount,
      h1Count: state.h1Count,
      h1Text: state.h1Text,
      blocks: state.blocks,
      aboutHome: state.aboutHome,
      guideHref: state.guide.href,
      scrollY: state.scrollY,
      scrollWidth: state.scrollWidth,
      clientWidth: state.clientWidth,
      consoleErrors: consoleErrorsAtLoad,
      pageErrors: pageErrorsAtLoad,
      network: state.network,
      probeSelfCheck: probe.delta,
    },
  };
}

/**
 * Prove the lobby entry and the return link are both at least 44px tall.
 *
 * This runs in a fresh context after the captures: the screenshot phases pin
 * Date to the fixed clock, while the router's mount scheduling is exercised
 * here under the normal clock. The whole round trip is covered so the entry
 * and the return link are measured on the pages that actually render them.
 */
async function verifyEntryAndReturn(browser, viewport) {
  const context = await browser.newContext(contextOptions(viewport));
  const consoleErrors = [];
  const pageErrors = [];
  try {
    await installNetworkProbe(context);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto(`http://127.0.0.1:${AFTER_PORT}/`, {
      waitUntil: 'networkidle',
      timeout: 30_000,
    });
    const entry = page.locator('[data-testid="enter-about"]');
    await entry.scrollIntoViewIfNeeded();
    const entryBox = await entry.boundingBox();
    const entryHref = await entry.getAttribute('href');
    check(
      entryBox !== null && entryBox.height >= MIN_TOUCH_HEIGHT,
      `after ${viewport.label}: the lobby about entry is only ` +
        `${entryBox?.height}px tall`,
    );
    check(
      entryHref === '#/about',
      `after ${viewport.label}: the lobby about entry href is ` +
        `${JSON.stringify(entryHref)}`,
    );

    await entry.click();
    await page.waitForURL(/#\/about$/, { timeout: ABOUT_TIMEOUT_MS });
    await page.locator('#about-title').waitFor({
      state: 'visible',
      timeout: ABOUT_TIMEOUT_MS,
    });
    const home = page.locator('[data-testid="about-home"]');
    await home.scrollIntoViewIfNeeded();
    const homeBox = await home.boundingBox();
    const homeHref = await home.getAttribute('href');
    check(
      homeBox !== null && homeBox.height >= MIN_TOUCH_HEIGHT,
      `after ${viewport.label}: the about-home link is only ` +
        `${homeBox?.height}px tall`,
    );
    check(
      homeHref === '#/',
      `after ${viewport.label}: about-home href is ${JSON.stringify(homeHref)}`,
    );

    await home.click();
    await page.waitForURL(/#\/$/, { timeout: ABOUT_TIMEOUT_MS });
    await page.locator('#hero-title').waitFor({
      state: 'visible',
      timeout: ABOUT_TIMEOUT_MS,
    });
    const network = await readNetwork(page);
    check(
      pageErrors.length === 0,
      `after ${viewport.label}: round-trip page errors ${pageErrors.join(' | ')}`,
    );
    check(
      consoleErrors.length === 0,
      `after ${viewport.label}: round-trip console errors ${consoleErrors.join(' | ')}`,
    );
    check(
      network.fetch === 0 && network.xhr === 0 && network.websocket === 0,
      `after ${viewport.label}: round-trip network calls ` +
        `fetch=${network.fetch} xhr=${network.xhr} websocket=${network.websocket}`,
    );
    return {
      viewport: viewport.label,
      entry: { href: entryHref, height: entryBox?.height ?? 0 },
      aboutHome: { href: homeHref, height: homeBox?.height ?? 0 },
      returnedToLobby: true,
      consoleErrors,
      pageErrors,
      network,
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
  const pendingScreenshots = [];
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
          await installNetworkProbe(context);
          const name = `${phase}-about-${viewport.label}.png`;
          const screenshotPath = join(evidenceDir, name);
          const partialPath = `${screenshotPath}.tmp`;
          temporary.push(partialPath);
          const capture = await capturePhase(context, phase, viewport, partialPath);
          pendingScreenshots.push({ partialPath, finalPath: screenshotPath });
          captures.push(capture);
        } finally {
          await context.close();
        }
      }
    }

    const navigation = [];
    for (const viewport of VIEWPORTS) {
      navigation.push(await verifyEntryAndReturn(browser, viewport));
    }

    // Publish the screenshots only after every capture and the lobby round
    // trip passed. A failed assertion therefore leaves the previously
    // committed PNGs and report untouched instead of mixing old and new
    // evidence.
    for (const { partialPath, finalPath } of pendingScreenshots) {
      renameSync(partialPath, finalPath);
    }
    pendingScreenshots.length = 0;
    for (const capture of captures) {
      check(
        existsSync(join(REPO_ROOT, capture.file)),
        `missing screenshot ${capture.file}`,
      );
      console.log(`captured ${capture.file.split('/').pop()} (${capture.sha256.slice(0, 12)})`);
    }

    const report = {
      script: SCRIPT_NAME,
      issue: 1141,
      scene: '#/about (direct hash entry)',
      beforeCommit: BEFORE_COMMIT,
      afterCommit: AFTER_COMMIT,
      beforeProductTreeSha256: BEFORE_TREE_SHA256,
      afterProductTreeSha256: AFTER_TREE_SHA256,
      beforeProductFileCount: BEFORE_FILE_COUNT,
      afterProductFileCount: AFTER_FILE_COUNT,
      fixedClock: FIXED_CLOCK,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      captureTarget: CAPTURE_TARGET_IDS.DESKTOP,
      deviceScaleFactor: 1,
      previewPorts: { before: BEFORE_PORT, after: AFTER_PORT },
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      environment: fingerprint,
      navigation,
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
