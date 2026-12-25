#!/usr/bin/env node
/**
 * Before / After evidence for Issue #968 work item 0: wire the `#/achievements`
 * lazy page into the shell and sync the bundle numbers.
 *
 * Before is `e876509b`, the main commit before the #968 t1 router contract and
 * the t2 achievements page module merged: `#/achievements` falls through to the
 * generic unknown route and prints `路由 #achievements 不存在。`.
 * After is `origin/main` squash merge `3e744abc` (PR #1011), whose product tree
 * is byte-identical to the historical PR branch commit: it dispatches the route
 * through the same lazy loading pattern as `#/records` and `#/daily`, then
 * mounts the read-only achievements wall with the stored progress
 * (`已解锁 0 / 18` on a fresh profile). The historical commit is provenance only
 * and is no longer a reproduction pin.
 *
 * Both phases are served by a production Vite build and captured in real
 * headless Chromium inside the fixed capture container with the same context
 * for every screenshot: 1440×1000 and 320×640 at DPR 1, dark colour scheme,
 * `reducedMotion: reduce`, `locale: zh-CN`, UTC and a fixed clock. The same
 * wait sequence (`goto` with `networkidle`, `document.fonts.ready`, the page's
 * only `h1` visible, then a 300 ms paint settle) keeps the comparison honest.
 *
 * Prepare the two pinned source trees on the host first, because the capture
 * container cannot run git against this worktree's `.git` file:
 *
 *   mkdir -p .plan/plan-968-wire-before .plan/plan-968-wire-after
 *   git archive e876509bee11f32f018b1905e4f96d491442e4eb | tar -x -C .plan/plan-968-wire-before
 *   git archive 3e744abce1ae6fc32ae646eec4501aa8454a74e1 | tar -x -C .plan/plan-968-wire-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-968-wire-0/capture.mjs \
 *     --after-commit 3e744abce1ae6fc32ae646eec4501aa8454a74e1
 *
 * `--after-commit` must name the product commit the After screenshots describe;
 * the script validates it and checks both prepared trees for their expected
 * source markers before building, so a drifted archive fails instead of being
 * labelled with the wrong commit. A `.plan/plan-968-wire-after-commit` marker is
 * accepted as a convenience, but the flag remains the documented path.
 *
 * No storage is seeded: the After wall is the real first-open state with empty
 * progress. An init script records every `Storage.prototype.setItem` /
 * `removeItem` call, so the report proves the wall opened without writing any
 * `playground:v1:` key.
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
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  assertProductTree,
  createProductTreeManifest,
  readProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-968-wire-0/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-968-wire-0';
const DEFAULT_PREVIEW_PORT = 4340;
const BEFORE_ROOT = '.plan/plan-968-wire-before';
const AFTER_ROOT = '.plan/plan-968-wire-after';
const AFTER_MANIFEST_NAME = 'after-product-tree.json';
const AFTER_COMMIT_FILE = '.plan/plan-968-wire-after-commit';
const BASELINE_COMMIT = 'e876509bee11f32f018b1905e4f96d491442e4eb';
const BASELINE_SHORT = 'e876509b';
const FIXED_CLOCK = '2026-12-08T12:00:00Z';
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const ROUTE_HASH = '#/achievements';
const BEFORE_TITLE = '没有找到这个页面 · Playground Arcade';
const BEFORE_MESSAGE = '路由 #achievements 不存在。';
const AFTER_TITLE = '成就墙 · Playground Arcade';
const AFTER_SUMMARY = '已解锁 0 / 18';
const AFTER_BADGE_COUNT = 18;

const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000 },
  // DPR stays 1 so every committed PNG is exactly the CSS viewport.
  { label: '320x640', width: 320, height: 640 },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/**
 * Optional explicit After product commit, read from `--after-commit <sha>` or
 * `--after-commit=<sha>`.
 *
 * The shared parser accepts both forms, so an equals-form value is no longer
 * silently ignored, and a missing, empty or malformed value throws a usage
 * error before the capture-target declaration or any build. An absent option
 * stays `null` so {@link resolveAfterCommit} keeps its prepared-marker fallback.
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
const BEFORE_PORT = parsePreviewPort(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_PORT = BEFORE_PORT + 1;
if (AFTER_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${BEFORE_PORT} leaves no free port for the After preview ` +
      `(After uses PREVIEW_PORT + 1); use ${DEFAULT_PREVIEW_PORT} or below 65535.`,
  );
}

/**
 * Resolve the After product commit the report describes.
 *
 * An explicit `--after-commit` value (either form) wins; when the option is
 * absent the prepared marker is the fallback for container runs without the
 * flag. Every path requires a full 40-hex commit, so the evidence can never be
 * labelled with a branch name or a stale short hash.
 */
function resolveAfterCommit() {
  let commit = AFTER_COMMIT_ARG;
  if (commit === null) {
    try {
      commit = readFileSync(join(REPO_ROOT, AFTER_COMMIT_FILE), 'utf8').trim();
    } catch {
      commit = null;
    }
  }
  if (commit === null || !/^[0-9a-f]{40}$/i.test(commit)) {
    throw new Error(
      `Pass --after-commit <40-hex sha> or write it to ${AFTER_COMMIT_FILE}. ` +
        `Received ${JSON.stringify(commit)}.`,
    );
  }
  return commit.toLowerCase();
}

const AFTER_COMMIT = resolveAfterCommit();

/** Repository-relative POSIX path used in logs and the capture report. */
function displayRoot(root) {
  const path = relative(REPO_ROOT, root) || '.';
  return path.split(sep).join('/');
}

/** Point one prepared source tree at this checkout's node_modules. */
function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  const target = join(REPO_ROOT, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (!stats.isSymbolicLink() || readlinkSync(link) === target) {
      return;
    }
    unlinkSync(link);
  } catch {
    // Missing link: create it below.
  }
  symlinkSync(target, link, 'dir');
}

/**
 * Expand one pinned archive with `git archive` when it is not prepared.
 *
 * A host convenience only: inside the fixed capture container git cannot see
 * this worktree's gitdir, so the caller's archive steps (documented in
 * README.md) remain the reliable path there. The fallback never overwrites an
 * existing tree.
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

/**
 * Prepare one source tree and prove it is the phase it claims to be.
 *
 * The archives carry no git metadata, so pin the expected source markers
 * instead of trusting the directory name: a stale tree must not be labelled as
 * the Before baseline or as the After head.
 */
function prepareRoot(root, phaseId) {
  const commit = phaseId === 'before' ? BASELINE_COMMIT : AFTER_COMMIT;
  const label = phaseId === 'before' ? BASELINE_SHORT : AFTER_COMMIT.slice(0, 8);
  if (!existsSync(join(root, 'package.json'))) {
    expandArchive(commit, root);
  }
  if (!existsSync(join(root, 'package.json'))) {
    throw new Error(
      `${displayRoot(root)} is missing. Prepare the pinned ${label} tree first:\n` +
        `  mkdir -p ${phaseId === 'before' ? BEFORE_ROOT : AFTER_ROOT}\n` +
        `  git archive ${commit} | tar -x -C ` +
        `${phaseId === 'before' ? BEFORE_ROOT : AFTER_ROOT}`,
    );
  }

  const app = readFileSync(join(root, 'src/app/app.ts'), 'utf8');
  if (phaseId === 'before') {
    if (app.includes("route.kind === 'achievements'")) {
      throw new Error(
        `before: ${displayRoot(root)} already routes #/achievements; it is not ${BASELINE_SHORT}.`,
      );
    }
    if (!app.includes('路由 #${route.path} 不存在。')) {
      throw new Error(
        `before: ${displayRoot(root)} does not render the generic unknown route.`,
      );
    }
  } else {
    if (!app.includes("route.kind === 'achievements'")) {
      throw new Error(
        `after: ${displayRoot(root)} has no achievements dispatch; it is not ${AFTER_COMMIT.slice(0, 8)}.`,
      );
    }
    for (const marker of [
      "await import('./achievements-page')",
      'readAchievementProgress(this.storage)',
      'renderAchievementsPage({ progress })',
    ]) {
      if (!app.includes(marker)) {
        throw new Error(
          `after: ${displayRoot(root)} is missing the expected wiring marker ` +
            `${JSON.stringify(marker)}.`,
        );
      }
    }
  }
  linkSharedDependencies(root);
}

/**
 * Compute, or re-check, the After product-tree provenance.
 *
 * The capture container cannot run `git rev-parse`, so a commit flag alone is
 * just a label. Hashing the exact product inputs proves the tree that gets
 * built is the recorded commit, and a committed manifest lets a later re-run
 * fail with every added / removed / modified path when the archive drifts.
 *
 * `readProductTreeManifest` returns the committed record
 * (`commit` / `productTreeSha256` / `fileCount` / `files`), while
 * `assertProductTree` only understands `{ sha256, files }`. Map the record
 * explicitly: forwarding it unchanged leaves `expected.sha256` undefined and
 * fails every re-run before the build with an inconsistent-manifest error.
 */
function ensureAfterProvenance(root) {
  const manifestPath = join(REPO_ROOT, EVIDENCE_DIR, AFTER_MANIFEST_NAME);
  if (existsSync(manifestPath)) {
    const committed = readProductTreeManifest(manifestPath, {
      expectedCommit: AFTER_COMMIT,
    });
    assertProductTree(
      root,
      { sha256: committed.productTreeSha256, files: committed.files },
      {
        commit: AFTER_COMMIT,
        label: `the committed product tree ${AFTER_COMMIT.slice(0, 8)}`,
        recovery:
          `Re-extract ${AFTER_COMMIT} into ${displayRoot(root)} or update ` +
          `${EVIDENCE_DIR}/${AFTER_MANIFEST_NAME} together with the commit:`,
      },
    );
    return committed;
  }
  return createProductTreeManifest(root, AFTER_COMMIT);
}

function buildTree(root, label) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm ci or npm run deps:worktree.`);
  }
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

function viewportContextOptions(viewport) {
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
 * Record every storage mutation the page performs before any app script runs.
 *
 * The achievements wall is read-only, so the report can prove the route opened
 * without writing a `playground:v1:` key instead of trusting the source.
 */
async function injectStorageProbe(context) {
  await context.addInitScript(() => {
    const writes = [];
    Object.defineProperty(window, '__playgroundWrites', {
      configurable: true,
      value: writes,
    });
    const originalSetItem = Storage.prototype.setItem;
    const originalRemoveItem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function setItem(key, value) {
      writes.push({ op: 'set', key: String(key) });
      return originalSetItem.call(this, key, value);
    };
    Storage.prototype.removeItem = function removeItem(key) {
      writes.push({ op: 'remove', key: String(key) });
      return originalRemoveItem.call(this, key);
    };
  });
}

/** The one readiness sequence every screenshot shares. */
async function waitForPageReady(page, selector) {
  await page.locator(selector).first().waitFor({
    state: 'visible',
    timeout: H1_TIMEOUT_MS,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

/** Read the visible page contract the assertions and the report care about. */
async function readState(page) {
  return page.evaluate(() => {
    const text = (element) =>
      element instanceof HTMLElement
        ? (element.textContent?.replace(/\s+/g, ' ').trim() ?? '')
        : '';
    const view = document.querySelector('#view');
    const stored = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) {
        stored[key] = localStorage.getItem(key);
      }
    }
    return {
      route: document.querySelector('#app')?.dataset.route ?? null,
      className: view?.className ?? null,
      ariaBusy: view?.getAttribute('aria-busy') ?? null,
      title: document.title,
      h1Count: document.querySelectorAll('#view h1').length,
      h1: text(document.querySelector('#view h1')),
      loadingCount: document.querySelectorAll('#view .route-loading').length,
      routeErrorCount: document.querySelectorAll('#view .route-error').length,
      routeErrorText: text(document.querySelector('#view .route-error')),
      achievementsPageCount: document.querySelectorAll(
        '[data-testid="achievements-page"]',
      ).length,
      badgeCount: document.querySelectorAll(
        '#view [data-testid^="achievement-"]',
      ).length,
      unlockedCount: document.querySelectorAll(
        '#view [data-testid^="achievement-"][data-state="unlocked"]',
      ).length,
      summary: text(
        document.querySelector('[data-testid="achievements-summary"]'),
      ),
      homeHref:
        document
          .querySelector('[data-testid="achievements-home"]')
          ?.getAttribute('href') ?? null,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      storageWrites: window.__playgroundWrites ?? [],
      stored,
    };
  });
}

function assertCommon(record) {
  const { name, state, viewport } = record;
  if (record.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${name}: the page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  if (state.h1Count !== 1) {
    throw new Error(`${name}: expected exactly one h1, got ${state.h1Count}`);
  }
  if (
    record.png.width !== viewport.width ||
    record.png.height !== viewport.height
  ) {
    throw new Error(
      `${name}: PNG ${record.png.width}x${record.png.height} does not match ` +
        `viewport ${viewport.label}`,
    );
  }
  const signature = readFileSync(record.tempPath).subarray(0, 8).toString('hex');
  if (signature !== PNG_SIGNATURE) {
    throw new Error(`${name}: the screenshot is not a PNG (${signature})`);
  }
  const writes = state.storageWrites.map((write) => write.key);
  if (writes.some((key) => key.startsWith('playground:v1:'))) {
    throw new Error(
      `${name}: the route wrote a playground:v1: key: ${writes.join(', ')}`,
    );
  }
}

function assertBefore(state, name) {
  if (state.route !== 'unknown') {
    throw new Error(`${name}: Before #/achievements must stay unknown, got ${String(state.route)}`);
  }
  if (state.title !== BEFORE_TITLE) {
    throw new Error(`${name}: unexpected Before document.title ${state.title}`);
  }
  if (state.h1 !== '没有找到这个页面') {
    throw new Error(`${name}: unexpected Before h1 ${String(state.h1)}`);
  }
  if (!state.routeErrorText.includes(BEFORE_MESSAGE)) {
    throw new Error(
      `${name}: Before body is missing「${BEFORE_MESSAGE}」: ${state.routeErrorText}`,
    );
  }
  if (state.achievementsPageCount !== 0 || state.badgeCount !== 0) {
    throw new Error(
      `${name}: Before must not render the achievements wall ` +
        `(${state.achievementsPageCount} pages, ${state.badgeCount} badges)`,
    );
  }
}

function assertAfter(state, name) {
  if (state.route !== 'achievements') {
    throw new Error(`${name}: After data-route must be achievements, got ${String(state.route)}`);
  }
  if (state.title !== AFTER_TITLE) {
    throw new Error(`${name}: unexpected After document.title ${state.title}`);
  }
  if (state.className !== 'view view--achievements') {
    throw new Error(`${name}: unexpected After view class ${String(state.className)}`);
  }
  if (state.ariaBusy !== null) {
    throw new Error(`${name}: the mounted wall must clear aria-busy, got ${String(state.ariaBusy)}`);
  }
  if (state.loadingCount !== 0) {
    throw new Error(`${name}: the loading placeholder stayed mounted (${state.loadingCount})`);
  }
  if (state.h1 !== '成就墙') {
    throw new Error(`${name}: unexpected After h1 ${String(state.h1)}`);
  }
  if (state.achievementsPageCount !== 1) {
    throw new Error(
      `${name}: expected one achievements page, got ${state.achievementsPageCount}`,
    );
  }
  if (state.badgeCount !== AFTER_BADGE_COUNT) {
    throw new Error(
      `${name}: expected ${AFTER_BADGE_COUNT} badges, got ${state.badgeCount}`,
    );
  }
  if (state.unlockedCount !== 0) {
    throw new Error(
      `${name}: a fresh profile must unlock no badge, got ${state.unlockedCount}`,
    );
  }
  if (state.summary !== AFTER_SUMMARY) {
    throw new Error(
      `${name}: expected summary「${AFTER_SUMMARY}」, got ${JSON.stringify(state.summary)}`,
    );
  }
  if (state.homeHref !== '#/') {
    throw new Error(`${name}: unexpected home link ${String(state.homeHref)}`);
  }
  if (state.routeErrorCount !== 0) {
    throw new Error(`${name}: the After route rendered a route error`);
  }
}

/** Capture one phase / viewport pair; temp paths keep publication atomic. */
async function capture(browser, origin, phase, viewport) {
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  const name = `${phase}-achievements-${viewport.label}.png`;
  const path = join(REPO_ROOT, EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    await injectStorageProbe(context);
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));
    await page.goto(`${origin}/${ROUTE_HASH}`, { waitUntil: 'networkidle' });
    await waitForPageReady(
      page,
      phase === 'before'
        ? '#view .route-error'
        : '[data-testid="achievements-page"]',
    );
    const state = await readState(page);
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
      phase,
      viewport,
      state,
      pageErrors,
      png: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) },
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // The screenshot may not have been written yet.
    }
    throw error;
  } finally {
    await context.close().catch(() => {});
  }
}

function assertRecord(record) {
  assertCommon(record);
  if (record.phase === 'before') {
    assertBefore(record.state, record.name);
    return {
      common: 'passed',
      unknownRouteBaseline: 'passed',
      noAchievementsWall: 'passed',
    };
  }
  assertAfter(record.state, record.name);
  return {
    common: 'passed',
    mountedLazyWall: 'passed',
    emptyProgressSummary: 'passed',
    noStorageWrites: 'passed',
  };
}

async function capturePhase(browser, origin, phase, sink) {
  for (const viewport of VIEWPORTS) {
    const record = await capture(browser, origin, phase, viewport);
    sink.push(record);
    record.assertions = assertRecord(record);
    console.log(
      JSON.stringify({
        name: record.name,
        phase,
        viewport: viewport.label,
        png: record.png,
        sha256: record.sha256,
        route: record.state.route,
        h1: record.state.h1,
        badgeCount: record.state.badgeCount,
      }),
    );
  }
}

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });

const beforeRoot = resolve(REPO_ROOT, process.env.BEFORE_ROOT ?? BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, process.env.AFTER_ROOT ?? AFTER_ROOT);
prepareRoot(beforeRoot, 'before');
prepareRoot(afterRoot, 'after');
const afterManifest = ensureAfterProvenance(afterRoot);
buildTree(beforeRoot, `before (${BASELINE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

let beforeServer = null;
let afterServer = null;
let browser = null;
const records = [];
let published = false;
try {
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

  beforeServer = startPreview(beforeRoot, BEFORE_PORT);
  await waitForPreviewServer(beforeServer, {
    origin: `http://127.0.0.1:${BEFORE_PORT}`,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);
  await capturePhase(
    browser,
    `http://127.0.0.1:${BEFORE_PORT}`,
    'before',
    records,
  );
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(afterRoot, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: `http://127.0.0.1:${AFTER_PORT}`,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  await capturePhase(
    browser,
    `http://127.0.0.1:${AFTER_PORT}`,
    'after',
    records,
  );

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    baselineCommit: BASELINE_COMMIT,
    baselineShort: BASELINE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    afterBuildTree: displayRoot(afterRoot),
    provenance: {
      after: {
        commit: afterManifest.commit,
        productTreeSha256: afterManifest.productTreeSha256,
        fileCount: afterManifest.fileCount,
        manifest: AFTER_MANIFEST_NAME,
      },
    },
    captureCommand:
      `npm run screenshots:container -- ${SCRIPT_NAME} ` +
      `--after-commit ${AFTER_COMMIT}`,
    capturedAt: new Date().toISOString(),
    engine: engineLabel(ENGINE),
    browserVersion: browser.version(),
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    url: ROUTE_HASH,
    theme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezone: 'UTC',
    clock: FIXED_CLOCK,
    dpr: 1,
    previewPorts: { before: BEFORE_PORT, after: AFTER_PORT },
    viewports: VIEWPORTS,
    rows: records.map((record) => ({
      file: record.name,
      phase: record.phase,
      source:
        record.phase === 'before'
          ? `${BASELINE_SHORT} (${BASELINE_COMMIT})`
          : `${AFTER_COMMIT.slice(0, 8)} (${AFTER_COMMIT})`,
      url: `${ROUTE_HASH}`,
      viewport: record.viewport.label,
      viewportPixels: {
        width: record.viewport.width,
        height: record.viewport.height,
      },
      dpr: 1,
      theme: 'dark',
      reducedMotion: 'reduce',
      png: record.png,
      sha256: record.sha256,
      pageErrors: record.pageErrors,
      state: {
        route: record.state.route,
        className: record.state.className,
        ariaBusy: record.state.ariaBusy,
        title: record.state.title,
        h1: record.state.h1,
        loadingCount: record.state.loadingCount,
        routeErrorCount: record.state.routeErrorCount,
        routeErrorText: record.state.routeErrorText,
        achievementsPageCount: record.state.achievementsPageCount,
        badgeCount: record.state.badgeCount,
        unlockedCount: record.state.unlockedCount,
        summary: record.state.summary,
        homeHref: record.state.homeHref,
        scrollWidth: record.state.scrollWidth,
        clientWidth: record.state.clientWidth,
        storageWrites: record.state.storageWrites,
        stored: record.state.stored,
      },
      assertions: record.assertions,
    })),
  };
  const reportPath = join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json');
  const reportTempPath = `${reportPath}.tmp`;
  const manifestPath = join(REPO_ROOT, EVIDENCE_DIR, AFTER_MANIFEST_NAME);
  const manifestTempPath = `${manifestPath}.tmp`;
  // Stage the report and manifest before touching the committed PNGs, and
  // publish the report last: a write failure cannot leave new PNGs next to a
  // stale/missing report.
  writeFileSync(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(manifestTempPath, `${JSON.stringify(afterManifest, null, 2)}\n`);
  for (const record of records) {
    renameSync(record.tempPath, record.path);
  }
  renameSync(manifestTempPath, manifestPath);
  renameSync(reportTempPath, reportPath);
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const record of records) {
      try {
        unlinkSync(record.tempPath);
      } catch {
        // The temporary screenshot may already be gone.
      }
    }
    for (const tempName of [
      'capture-report.json.tmp',
      `${AFTER_MANIFEST_NAME}.tmp`,
    ]) {
      try {
        unlinkSync(join(REPO_ROOT, EVIDENCE_DIR, tempName));
      } catch {
        // The temp file was never written or was already published.
      }
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
