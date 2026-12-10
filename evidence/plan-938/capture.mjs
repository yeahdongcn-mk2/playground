#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #938 (plan-938 t1): the
 * records-page import confirmation layer's focus trap, background `inert`,
 * cancel focus restoration, success live region + repaint focus, and route
 * teardown.
 *
 * Two different Before baselines are required, because the behaviours this
 * ticket demonstrates landed in different commits:
 *
 * - `before-route`: `d3324d11` — a commit after #948 and before #955 (#956 in
 *   between only touches tests/docs). It already has #942 (focus trap,
 *   `inert` background, cancel focus restoration) and #948 (success live
 *   region + repaint focus), but it still leaves the open confirmation layer,
 *   its `document` keydown listener, the background `inert` state and the
 *   pending import promise behind when the route changes.
 * - `before-focus`: `da847c97` — the last commit that changes the import flow
 *   before #948. It has #942, but its success path repaints the whole page
 *   body, so the import live region is
 *   recreated in the same task as the text write and the focused import button
 *   is removed, dropping focus to `<body>`.
 * - `after`: the fixed product archive `1607a6b7`, the commit that carries all
 *   three fixes (#942, #948 and #955).
 *
 * Each baseline is a real, buildable commit from this repository, extracted by
 * the caller with `git archive`; the capture never builds the current checkout
 * or edits product sources, because merged main has drifted past the After
 * product commit. Every phase builds its own production `dist` and is served by
 * `vite preview` in one real headless Chromium run with dark colour scheme,
 * `reducedMotion: reduce` and `zh-CN`, at 1440x1000 and 320x640 (DPR 1).
 *
 * Scenarios:
 *
 * - `focus-trap` — the layer is open; Tab / Shift+Tab stay inside the dialog
 *   and every other top-level body node is `inert`.
 * - `cancel-escape` — Escape closes the layer without writing, and focus
 *   returns to the「导入存档」button.
 * - `import-success` — confirming replaces the whole save and announces
 *   「已导入 N 个键」 from a live region that survives the repaint, then focus
 *   lands on the repainted「导入存档」button.
 * - `route-hash` — the route changes to the hall (`#/`) while the layer is
 *   open; the layer must not outlive the records route.
 * - `route-back` — the browser Back button leaves `#/records` while the layer
 *   is open; same teardown requirement.
 *
 * Usage (prepare all three archives on the host first, see README.md):
 *
 *   mkdir -p .plan/plan-938-before-route .plan/plan-938-before-focus \
 *     .plan/plan-938-after
 *   git archive d3324d11 | tar -x -C .plan/plan-938-before-route
 *   git archive da847c97 | tar -x -C .plan/plan-938-before-focus
 *   git archive 1607a6b7 | tar -x -C .plan/plan-938-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-938/capture.mjs \
 *     --after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe
 *
 * Before any `vite build`, `assertProductTrees` hashes the three archives
 * against the pinned manifests in `provenance.mjs` and refuses to capture on
 * drift, listing every added / removed / modified path. `--after-commit` (or
 * the optional `.plan/plan-938-after-commit` marker) must equal the pinned
 * After commit; the script never falls back to `git rev-parse HEAD`, because
 * that would only label the checkout without proving which product tree was
 * built. The report keeps `provenance` (the three pinned product commits) and
 * `afterBuildTree` (the archive that was actually built) as separate fields.
 *
 * Every PNG is first written as `<final name>.tmp`; nothing is published until
 * every assertion in every phase passed. Publication backs up the previous
 * files, moves the report last and rolls back on failure, so a failed run
 * removes its own temporary files and leaves the committed evidence intact.
 */
import { Buffer } from 'node:buffer';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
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
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE_SHA256,
  FOCUS_BEFORE_PRODUCT_COMMIT,
  FOCUS_BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  ROUTE_BEFORE_PRODUCT_COMMIT,
  ROUTE_BEFORE_PRODUCT_TREE_SHA256,
  assertProductTrees,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
} from './provenance.mjs';
import {
  publishEvidence,
  removeTempFiles,
  trackTempFile,
} from './temp-files.mjs';

const SCRIPT_NAME = 'evidence/plan-938/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-938';
const DEFAULT_PREVIEW_PORT = 4320;
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;
const OVERLAY_TIMEOUT_MS = 10_000;
const MIN_TOUCH_PX = 44;

/** The two required viewports; both use DPR 1 so PNG size equals the box. */
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
];

/** Real, buildable baselines from this repository (see README). */
const ROUTE_BASELINE = {
  phase: 'before-route',
  commit: ROUTE_BEFORE_PRODUCT_COMMIT,
  short: ROUTE_BEFORE_PRODUCT_COMMIT.slice(0, 8),
  root: '.plan/plan-938-before-route',
  rootEnv: 'ROUTE_BEFORE_ROOT',
  portOffset: 1,
  includes: ['#942', '#948'],
  missing: ['#955'],
};
const FOCUS_BASELINE = {
  phase: 'before-focus',
  commit: FOCUS_BEFORE_PRODUCT_COMMIT,
  short: FOCUS_BEFORE_PRODUCT_COMMIT.slice(0, 8),
  root: '.plan/plan-938-before-focus',
  rootEnv: 'FOCUS_BEFORE_ROOT',
  portOffset: 2,
  includes: ['#942'],
  missing: ['#948', '#955'],
};
const AFTER_PHASE = 'after';
const AFTER_BASELINE = {
  phase: AFTER_PHASE,
  commit: AFTER_PRODUCT_COMMIT,
  short: AFTER_PRODUCT_COMMIT.slice(0, 8),
  root: '.plan/plan-938-after',
  rootEnv: 'AFTER_ROOT',
};
const AFTER_COMMIT_FILE = '.plan/plan-938-after-commit';

/** Scenario schedule: which baseline shows which behaviour. */
const SCENARIOS = ['focus-trap', 'cancel-escape', 'import-success', 'route-hash', 'route-back'];
const PHASES = [
  {
    phase: ROUTE_BASELINE.phase,
    scenarios: ['focus-trap', 'cancel-escape', 'route-hash', 'route-back'],
  },
  {
    phase: FOCUS_BASELINE.phase,
    scenarios: ['focus-trap', 'cancel-escape', 'import-success'],
  },
  {
    phase: AFTER_PHASE,
    scenarios: SCENARIOS,
  },
];

/** Namespaced keys the page seeds; the import file carries the same three. */
const HISTORY_KEY = 'playground:v1:report.history';
const DAILY_KEY = 'playground:v1:daily.history';
const SCORE_KEY = 'playground:v1:snake.highscore';
const DAILY_VALUE = JSON.stringify({ version: 1, entries: [] });

/** One real report card saved by a finished snake round. */
const SEEDED_RECORD = {
  at: 1_800_000_000_000,
  card: {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'won',
    primaryNumber: 42,
    secondaryNumbers: [12.5, 3],
    timeLabel: '2026-12-05 21:30',
    accent: '#22d3ee',
  },
};
const SEEDED_HISTORY = JSON.stringify({
  version: 1,
  entries: [SEEDED_RECORD],
});
const SEEDED_STORAGE = [
  [HISTORY_KEY, SEEDED_HISTORY],
  [DAILY_KEY, DAILY_VALUE],
  [SCORE_KEY, '42'],
];

/** A report card from another game, so the repaint is visible after import. */
const IMPORTED_RECORD = {
  at: 1_800_000_500_000,
  card: {
    gameId: 'tetris',
    gameTitle: '导入的俄罗斯方块',
    result: 'lost',
    primaryNumber: 99,
    secondaryNumbers: [7],
    timeLabel: '2026-12-06 09:00',
    accent: '#f0abfc',
  },
};
const IMPORTED_HISTORY = JSON.stringify({
  version: 1,
  entries: [IMPORTED_RECORD],
});
const IMPORTED_SCORE = '128';
const IMPORT_KEY_COUNT = 3;
/** The exact #902 save document the picker receives in the success scenario. */
const IMPORT_FILE_TEXT = JSON.stringify({
  format: 'playground-arcade-save',
  version: 1,
  app: 'playground-arcade',
  exportedAt: 1_800_000_600_000,
  keys: {
    [HISTORY_KEY]: IMPORTED_HISTORY,
    [DAILY_KEY]: DAILY_VALUE,
    [SCORE_KEY]: IMPORTED_SCORE,
  },
});
const IMPORT_MESSAGE = `将用存档里的 ${IMPORT_KEY_COUNT} 个键整份覆盖本机数据。`;
const IMPORT_STATUS = `已导入 ${IMPORT_KEY_COUNT} 个键`;
const CANCELLED_STATUS = '已取消导入，本机数据未改变。';
const HUB_H1 = '一块画布，无限种玩法。';

/** Expected Tab / Shift+Tab trail from the default「取消」focus. */
const EXPECTED_TAB_TRAIL = [
  'save-import-confirm',
  'save-import-cancel',
  'save-import-confirm',
  'save-import-cancel',
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/**
 * Temporary PNGs written by this run.
 *
 * A record is registered the moment its `<final>.png.tmp` exists, before any
 * assertion runs, so a failed assertion in a later phase still cleans up the
 * files earlier phases wrote. Only a fully published run empties this set.
 */
const TEMP_FILES = new Set();

/**
 * Optional explicit After product commit for container runs without git.
 *
 * The shared parser accepts both `--after-commit <sha>` and
 * `--after-commit=<sha>`, so an equals-form value reaches
 * {@link resolveAfterCommit} instead of being silently ignored, and a missing,
 * empty or malformed value throws a usage error before any archive preparation
 * or build.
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
/**
 * The product commit the report labels as After.
 *
 * It must equal the pinned After commit whether it comes from `--after-commit`
 * or the optional `.plan/plan-938-after-commit` marker. Falling back to
 * `git rev-parse HEAD` is deliberately gone: that only named the checkout and
 * could disagree with the archive tree actually built.
 */
const AFTER_COMMIT = resolveAfterCommit();
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const AFTER_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const PORTS = {
  [AFTER_PHASE]: AFTER_PORT,
  [ROUTE_BASELINE.phase]: AFTER_PORT + ROUTE_BASELINE.portOffset,
  [FOCUS_BASELINE.phase]: AFTER_PORT + FOCUS_BASELINE.portOffset,
};
const ORIGINS = {
  [AFTER_PHASE]: `http://127.0.0.1:${PORTS[AFTER_PHASE]}`,
  [ROUTE_BASELINE.phase]: `http://127.0.0.1:${PORTS[ROUTE_BASELINE.phase]}`,
  [FOCUS_BASELINE.phase]: `http://127.0.0.1:${PORTS[FOCUS_BASELINE.phase]}`,
};
const RECORDS_HASH = '#/records';
const HUB_HASH = '#/';

function pageUrl(origin, hash = RECORDS_HASH) {
  return `${origin}/${hash}`;
}

/** Point a baseline tree at this checkout's node_modules (same lockfile). */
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

/** Resolve one pinned baseline root, allowing an env override for tests. */
function rootFor(baseline) {
  return resolve(REPO_ROOT, process.env[baseline.rootEnv] ?? baseline.root);
}

/** Repository-relative POSIX path used in logs and the capture report. */
function displayRoot(root) {
  const path = relative(REPO_ROOT, root) || '.';
  return path.split(sep).join('/');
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

/**
 * Prepare one pinned product archive before any build.
 *
 * The caller prepares `git archive <commit>`; when the host can see this
 * checkout the helper expands a missing archive itself, but a missing tree in
 * the container still fails with the exact archive command to run on the host.
 */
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
  return root;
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
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  };
}

async function seedStorage(context, entries) {
  if (entries.length === 0) {
    return;
  }
  await context.addInitScript(
    (pairs) => {
      for (const [key, value] of pairs) {
        window.localStorage.setItem(key, value);
      }
    },
    entries,
  );
}

/**
 * Wait for the one condition every records capture shares: the page mounted and
 * painted its first `h1` after fonts are ready.
 */
async function waitForPageReady(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({
    state: 'visible',
    timeout: H1_TIMEOUT_MS,
  });
  await page.waitForTimeout(SETTLE_MS);
}

/** Wait until the shell has painted the records route and its h1. */
async function waitForRecords(page) {
  await page.waitForFunction(
    () => {
      const app = document.getElementById('app');
      const h1 = document.querySelector('h1');
      return (
        app?.dataset.route === 'records' &&
        (h1?.textContent ?? '').replace(/\s+/g, ' ').trim() === '战绩册'
      );
    },
    null,
    { timeout: H1_TIMEOUT_MS },
  );
  await waitForPageReady(page);
}

/** Read the records state, the import controls and the viewport geometry. */
async function readState(page) {
  return page.evaluate(() => {
    const box = (element) => {
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
        display: style.display,
        visibility: style.visibility,
      };
    };
    const text = (element) =>
      element instanceof HTMLElement
        ? element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        : '';
    const control = (selector) => {
      const element = document.querySelector(selector);
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      return {
        tag: element.tagName,
        text: text(element),
        testId: element.getAttribute('data-testid'),
        disabled:
          element instanceof HTMLButtonElement ? element.disabled : null,
        box: box(element),
      };
    };
    const fileInput = document.querySelector(
      '[data-testid="save-import-input"]',
    );
    const dialog = document.querySelector('[role="alertdialog"]');
    const active = document.activeElement;
    const entries = [
      ...document.querySelectorAll('[data-testid="records-entry"]'),
    ];
    const app = document.getElementById('app');
    const stored = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null && key.startsWith('playground:v1:')) {
        stored[key] = localStorage.getItem(key);
      }
    }
    const topLevel = [...document.body.children].map((node) => ({
      tag: node.tagName,
      id: node.id,
      testId: node.getAttribute('data-testid'),
      className: node.className,
      inert: node.hasAttribute('inert'),
    }));
    const overlay = document.querySelector('[data-testid="save-import-overlay"]');

    return {
      title: document.title,
      hash: window.location.hash,
      route: app instanceof HTMLElement ? app.dataset.route ?? null : null,
      h1Count: document.querySelectorAll('h1').length,
      h1: text(document.querySelector('h1')),
      recordsPageCount: document.querySelectorAll('[data-testid="records-page"]')
        .length,
      recordsEntryCount: entries.length,
      recordsEntries: entries.map((entry) => ({
        text: text(entry),
        href: entry.getAttribute('href'),
        gameId: entry.getAttribute('data-game-id'),
      })),
      importButton: control('[data-testid="save-import"]'),
      importInput:
        fileInput instanceof HTMLInputElement
          ? {
              type: fileInput.type,
              accept: fileInput.accept,
              hidden:
                fileInput.hidden ||
                window.getComputedStyle(fileInput).display === 'none',
              box: box(fileInput),
            }
          : null,
      importStatus: {
        count: document.querySelectorAll(
          '[data-testid="save-import-status"][role="status"]',
        ).length,
        text: text(document.querySelector('[data-testid="save-import-status"]')),
        box: box(document.querySelector('[data-testid="save-import-status"]')),
        survivesRepaint:
          window.__plan938StatusNode === undefined
            ? null
            : document.querySelector('[data-testid="save-import-status"]') ===
              window.__plan938StatusNode,
      },
      importAlert: {
        count: document.querySelectorAll(
          '[data-testid="save-import-alert"][role="alert"]',
        ).length,
        text: text(document.querySelector('[data-testid="save-import-alert"]')),
      },
      dialog:
        dialog instanceof HTMLElement
          ? {
              role: dialog.getAttribute('role'),
              text: text(dialog),
              box: box(dialog),
            }
          : null,
      cancelButton: control('[data-testid="save-import-cancel"]'),
      confirmButton: control('[data-testid="save-import-confirm"]'),
      overlayCount: document.querySelectorAll('[data-testid="save-import-overlay"]')
        .length,
      overlayBox: box(overlay),
      active: {
        tag: active instanceof HTMLElement ? active.tagName : null,
        testId:
          active instanceof HTMLElement
            ? active.getAttribute('data-testid')
            : null,
        text: text(active),
        inert:
          active instanceof HTMLElement
            ? active.closest('[inert]') !== null
            : false,
        insideDialog:
          active instanceof HTMLElement &&
          dialog instanceof HTMLElement &&
          dialog.contains(active),
        // The rendered focus ring is what a screenshot can show, so record
        // whether the active element actually matches `:focus-visible`.
        focusVisible:
          active instanceof HTMLElement
            ? active.matches(':focus-visible')
            : false,
      },
      bodyTopLevel: topLevel,
      appInert: app instanceof HTMLElement ? app.hasAttribute('inert') : null,
      inertedBackgroundCount: topLevel.filter(
        (node) => node.inert && node.testId !== 'save-import-overlay',
      ).length,
      stored,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      locale: navigator.language,
      devicePixelRatio: window.devicePixelRatio,
    };
  });
}

/** Remember the mounted import live region so a repaint can be detected. */
async function markLiveRegion(page) {
  await page.evaluate(() => {
    window.__plan938StatusNode = document.querySelector(
      '[data-testid="save-import-status"]',
    );
  });
}

/** Open the confirmation layer with one real save file. */
async function openConfirmation(page) {
  // A real player activates the「导入存档」button, so it owns focus when the
  // layer opens and is the correct element to restore focus to on close.
  await page.locator('[data-testid="save-import"]').focus();
  await page
    .locator('[data-testid="save-import-input"]')
    .setInputFiles({
      name: 'playground-arcade-save-20261206-090000.json',
      mimeType: 'application/json',
      buffer: Buffer.from(IMPORT_FILE_TEXT),
    });
  await page.locator('[role="alertdialog"]').waitFor({
    state: 'visible',
    timeout: OVERLAY_TIMEOUT_MS,
  });
  await page.waitForTimeout(SETTLE_MS);
}

/** Press Tab / Shift+Tab once each way and record where focus lands. */
async function recordTabTrail(page) {
  const trail = [];
  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    trail.push(
      await page.evaluate(() => {
        const active = document.activeElement;
        const dialog = document.querySelector('[role="alertdialog"]');
        return {
          testId:
            active instanceof HTMLElement
              ? active.getAttribute('data-testid')
              : null,
          insideDialog:
            active instanceof HTMLElement &&
            dialog instanceof HTMLElement &&
            dialog.contains(active),
        };
      }),
    );
  }
  return trail;
}

/** Confirm the open layer from the keyboard and wait for the repainted status. */
async function confirmFromKeyboard(page) {
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.locator('[role="alertdialog"]').waitFor({
    state: 'detached',
    timeout: OVERLAY_TIMEOUT_MS,
  });
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="save-import-status"]')
        ?.textContent?.trim() === expected,
    IMPORT_STATUS,
    { timeout: OVERLAY_TIMEOUT_MS },
  );
  await page.waitForTimeout(SETTLE_MS);
}

/** Wait until the shell has painted the hall route. */
async function waitForHub(page) {
  await page.waitForFunction(
    (expected) => {
      const app = document.getElementById('app');
      const h1 = document.querySelector('h1');
      return (
        app?.dataset.route === 'home' &&
        (h1?.textContent ?? '').replace(/\s+/g, ' ').trim() === expected
      );
    },
    HUB_H1,
    { timeout: H1_TIMEOUT_MS },
  );
  await page.waitForTimeout(SETTLE_MS);
}

async function runScenario(page, origin, scenario) {
  if (scenario === 'focus-trap') {
    await openConfirmation(page);
    const initialFocus = await page.evaluate(() => {
      const active = document.activeElement;
      return active instanceof HTMLElement
        ? active.getAttribute('data-testid')
        : null;
    });
    const trail = await recordTabTrail(page);
    return { initialFocus, tabTrail: trail };
  }
  if (scenario === 'cancel-escape') {
    await openConfirmation(page);
    await page.keyboard.press('Escape');
    await page.locator('[role="alertdialog"]').waitFor({
      state: 'detached',
      timeout: OVERLAY_TIMEOUT_MS,
    });
    await page.waitForTimeout(SETTLE_MS);
    return {};
  }
  if (scenario === 'import-success') {
    await markLiveRegion(page);
    await openConfirmation(page);
    await confirmFromKeyboard(page);
    return {};
  }
  if (scenario === 'route-hash') {
    await openConfirmation(page);
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, HUB_HASH);
    await waitForHub(page);
    return {};
  }
  if (scenario === 'route-back') {
    await page.goto(pageUrl(origin, HUB_HASH), { waitUntil: 'networkidle' });
    await waitForHub(page);
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, RECORDS_HASH);
    await waitForRecords(page);
    await openConfirmation(page);
    await page.goBack();
    await waitForHub(page);
    return {};
  }
  throw new Error(`unknown scenario ${scenario}`);
}

async function capture(browser, origin, phase, viewport, scenario) {
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  const name = `${phase}-${scenario}-${viewport.label}.png`;
  const path = join(EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    await seedStorage(context, SEEDED_STORAGE);
    const browserPage = await context.newPage();
    browserPage.on('pageerror', (error) => pageErrors.push(String(error)));
    await browserPage.goto(pageUrl(origin), { waitUntil: 'networkidle' });
    await waitForRecords(browserPage);
    const extra = await runScenario(browserPage, origin, scenario);
    const state = await readState(browserPage);

    const bytes = await browserPage.screenshot({
      path: tempPath,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    trackTempFile(TEMP_FILES, tempPath);
    return {
      name,
      path,
      tempPath,
      phase,
      scenario,
      viewport,
      url: pageUrl(origin, scenario.startsWith('route-') ? HUB_HASH : RECORDS_HASH),
      state,
      extra,
      pageErrors,
      png: {
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
      },
      sha256: createHash('sha256').update(bytes).digest('hex'),
      checks: {},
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

/** Assert the state every capture shares. */
function assertCommon(record) {
  const { name, state } = record;
  if (record.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (!state.prefersDark) {
    throw new Error(`${name}: the dark colour scheme was not applied`);
  }
  if (state.scrollY !== 0) {
    throw new Error(`${name}: expected scrollY 0, got ${state.scrollY}`);
  }
  if (state.locale !== 'zh-CN') {
    throw new Error(`${name}: expected the zh-CN locale, got ${state.locale}`);
  }
  if (state.devicePixelRatio !== 1) {
    throw new Error(
      `${name}: expected DPR 1, got ${state.devicePixelRatio}`,
    );
  }
  if (
    record.png.width !== record.viewport.width ||
    record.png.height !== record.viewport.height
  ) {
    throw new Error(
      `${name}: PNG ${record.png.width}x${record.png.height} does not match ` +
        `viewport ${record.viewport.label}`,
    );
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${name}: the page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  record.checks = {
    pngMatchesViewport: true,
    noPageErrors: true,
    reducedMotion: true,
    darkScheme: true,
    noHorizontalScroll: true,
    locale: true,
    devicePixelRatio: true,
  };
}

/** The records page is the only route under test outside `route-*`. */
function assertRecordsPage(record) {
  const { name, state } = record;
  if (state.title !== '战绩册 · Playground Arcade') {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.h1Count !== 1 || state.h1 !== '战绩册') {
    throw new Error(
      `${name}: expected the one records h1「战绩册」, got ${JSON.stringify(state.h1)}`,
    );
  }
  if (state.recordsPageCount !== 1) {
    throw new Error(
      `${name}: expected one records page, got ${state.recordsPageCount}`,
    );
  }
  if (state.hash !== RECORDS_HASH) {
    throw new Error(`${name}: expected hash ${RECORDS_HASH}, got ${state.hash}`);
  }
}

function assertImportButton(record) {
  const { name, state, viewport } = record;
  const { importButton, importInput } = state;
  if (importButton === null) {
    throw new Error(`${name}: no save-import button`);
  }
  if (importButton.tag !== 'BUTTON' || importButton.text !== '导入存档') {
    throw new Error(
      `${name}: expected a「导入存档」button, got ${JSON.stringify(importButton)}`,
    );
  }
  if (importButton.disabled) {
    throw new Error(`${name}: the import button is disabled with storage seeded`);
  }
  const buttonBox = importButton.box;
  if (buttonBox === null || buttonBox.height < MIN_TOUCH_PX) {
    throw new Error(
      `${name}: import button height ${buttonBox?.height} is below ${MIN_TOUCH_PX}px`,
    );
  }
  if (buttonBox.right > viewport.width + 0.5) {
    throw new Error(
      `${name}: import button right ${buttonBox.right} exceeds ` +
        `viewport width ${viewport.width}`,
    );
  }
  if (buttonBox.bottom > viewport.height + 0.5) {
    throw new Error(
      `${name}: import button bottom ${buttonBox.bottom} is below the ` +
        `${viewport.height}px viewport`,
    );
  }
  if (importInput === null) {
    throw new Error(`${name}: no save-import-input`);
  }
  if (importInput.type !== 'file') {
    throw new Error(`${name}: expected a file input, got ${importInput.type}`);
  }
  if (importInput.accept !== '.json,application/json') {
    throw new Error(`${name}: unexpected accept ${importInput.accept}`);
  }
  if (!importInput.hidden) {
    throw new Error(`${name}: the file input must stay hidden`);
  }
}

function assertFocusTrap(record) {
  const { name, state, extra, viewport } = record;
  if (state.dialog === null || state.dialog.role !== 'alertdialog') {
    throw new Error(`${name}: the confirmation alertdialog is not open`);
  }
  if (!state.dialog.text.includes(IMPORT_MESSAGE)) {
    throw new Error(`${name}: the dialog does not state「${IMPORT_MESSAGE}」`);
  }
  if (extra.initialFocus !== 'save-import-cancel') {
    throw new Error(
      `${name}: expected the default focus on cancel, got ` +
        `${String(extra.initialFocus)}`,
    );
  }
  const trailIds = extra.tabTrail.map((step) => step.testId);
  if (trailIds.join('>') !== EXPECTED_TAB_TRAIL.join('>')) {
    throw new Error(
      `${name}: unexpected Tab trail ${JSON.stringify(trailIds)}, ` +
        `expected ${JSON.stringify(EXPECTED_TAB_TRAIL)}`,
    );
  }
  if (extra.tabTrail.some((step) => !step.insideDialog)) {
    throw new Error(`${name}: Tab left the dialog at ${JSON.stringify(extra.tabTrail)}`);
  }
  if (state.active.focusVisible !== true) {
    throw new Error(`${name}: the dialog control has no visible focus ring`);
  }
  if (state.appInert !== true) {
    throw new Error(`${name}: the app background is not inert`);
  }
  const backgroundCount = state.bodyTopLevel.filter(
    (node) => node.testId !== 'save-import-overlay',
  ).length;
  if (state.inertedBackgroundCount !== backgroundCount) {
    throw new Error(
      `${name}: expected every ${backgroundCount} background top-level node to be ` +
        `inert, got ${state.inertedBackgroundCount}`,
    );
  }
  for (const [label, control] of [
    ['cancel', state.cancelButton],
    ['confirm', state.confirmButton],
  ]) {
    if (control === null || control.box === null) {
      throw new Error(`${name}: the ${label} action is missing`);
    }
    if (control.box.height < MIN_TOUCH_PX) {
      throw new Error(
        `${name}: ${label} height ${control.box.height} is below ${MIN_TOUCH_PX}px`,
      );
    }
    if (control.box.x < -0.5 || control.box.right > viewport.width + 0.5) {
      throw new Error(`${name}: ${label} overflows horizontally`);
    }
    if (control.box.y < -0.5 || control.box.bottom > viewport.height + 0.5) {
      throw new Error(`${name}: ${label} is not fully inside the viewport`);
    }
  }
  record.checks = {
    ...record.checks,
    alertDialogOpen: true,
    focusTrap: true,
    backgroundInert: true,
    minTouchTarget: true,
  };
}

function assertCancelled(record) {
  const { name, state } = record;
  assertImportButton(record);
  if (state.dialog !== null || state.overlayCount !== 0) {
    throw new Error(`${name}: the confirmation layer outlived the cancel`);
  }
  if (state.active.testId !== 'save-import' || state.active.tag !== 'BUTTON') {
    throw new Error(
      `${name}: focus did not return to the import button, active is ` +
        `${JSON.stringify(state.active)}`,
    );
  }
  if (state.importStatus.text !== CANCELLED_STATUS) {
    throw new Error(
      `${name}: expected「${CANCELLED_STATUS}」, got「${state.importStatus.text}」`,
    );
  }
  if (state.importAlert.text !== '') {
    throw new Error(`${name}: the import alert should stay empty on cancel`);
  }
  const storedKeys = Object.keys(state.stored).sort();
  const seedKeys = SEEDED_STORAGE.map(([key]) => key).sort();
  if (storedKeys.join(',') !== seedKeys.join(',')) {
    throw new Error(`${name}: cancel changed the stored keys: ${storedKeys}`);
  }
  for (const [key, value] of SEEDED_STORAGE) {
    if (state.stored[key] !== value) {
      throw new Error(`${name}: cancel changed ${key}`);
    }
  }
  record.checks = {
    ...record.checks,
    layerClosed: true,
    cancelFocusRestored: true,
    storageUnchanged: true,
    cancelledStatus: true,
  };
}

function assertSuccess(record) {
  const { name, state, phase } = record;
  assertImportButton(record);
  if (state.dialog !== null || state.overlayCount !== 0) {
    throw new Error(`${name}: the confirmation layer outlived the confirm`);
  }
  if (state.recordsEntryCount !== 1) {
    throw new Error(
      `${name}: expected 1 records entry after import, got ${state.recordsEntryCount}`,
    );
  }
  const entry = state.recordsEntries[0];
  if (entry === undefined || !entry.text.includes('导入的俄罗斯方块')) {
    throw new Error(`${name}: the imported record is not in the list`);
  }
  if (state.importStatus.text !== IMPORT_STATUS) {
    throw new Error(
      `${name}: expected「${IMPORT_STATUS}」, got「${state.importStatus.text}」`,
    );
  }
  if (state.importStatus.count !== 1 || state.importAlert.count !== 1) {
    throw new Error(`${name}: expected one import status and one alert region`);
  }
  if (state.importAlert.text !== '') {
    throw new Error(`${name}: the import alert should stay empty on success`);
  }
  if (state.stored[HISTORY_KEY] !== IMPORTED_HISTORY) {
    throw new Error(`${name}: report.history was not replaced by the file`);
  }
  if (state.stored[SCORE_KEY] !== IMPORTED_SCORE) {
    throw new Error(`${name}: snake.highscore was not replaced by the file`);
  }
  if (state.stored[DAILY_KEY] !== DAILY_VALUE) {
    throw new Error(`${name}: daily.history was not replaced by the file`);
  }
  const storedKeys = Object.keys(state.stored).sort();
  if (storedKeys.length !== IMPORT_KEY_COUNT) {
    throw new Error(
      `${name}: expected ${IMPORT_KEY_COUNT} playground:v1 keys, got ` +
        `${storedKeys.join(',')}`,
    );
  }
  if (phase === AFTER_PHASE) {
    if (state.importStatus.survivesRepaint !== true) {
      throw new Error(
        `${name}: the After live region must survive the repaint (found a new node)`,
      );
    }
    if (state.active.testId !== 'save-import') {
      throw new Error(
        `${name}: After focus must land on the repainted import button, got ` +
          `${JSON.stringify(state.active)}`,
      );
    }
    if (state.active.focusVisible !== true) {
      throw new Error(`${name}: the After import button has no visible focus ring`);
    }
  } else {
    if (state.importStatus.survivesRepaint !== false) {
      throw new Error(
        `${name}: the Before live region is expected to be recreated by the repaint`,
      );
    }
    if (state.active.testId !== null) {
      throw new Error(
        `${name}: the Before build is expected to drop focus to <body>, got ` +
          `${JSON.stringify(state.active)}`,
      );
    }
    if (state.active.focusVisible !== false) {
      throw new Error(
        `${name}: the Before build is expected to render no focus ring`,
      );
    }
  }
  record.checks = {
    ...record.checks,
    layerClosed: true,
    liveRegionText: true,
    storageReplaced: true,
    statusRegionSurvivesRepaint: phase === AFTER_PHASE,
    successFocusRestored: phase === AFTER_PHASE,
  };
}

function assertRoute(record) {
  const { name, state, phase } = record;
  if (state.route !== 'home') {
    throw new Error(`${name}: the shell did not reach the hub route (${state.route})`);
  }
  if (state.hash !== HUB_HASH) {
    throw new Error(`${name}: expected hash ${HUB_HASH}, got ${state.hash}`);
  }
  if (state.h1Count !== 1 || state.h1 !== HUB_H1) {
    throw new Error(
      `${name}: expected the hall h1, got ${JSON.stringify(state.h1)}`,
    );
  }
  if (phase === AFTER_PHASE) {
    if (state.dialog !== null || state.overlayCount !== 0) {
      throw new Error(`${name}: the confirmation layer outlived the route change`);
    }
    if (state.appInert !== false || state.inertedBackgroundCount !== 0) {
      throw new Error(`${name}: the background inert state was not restored`);
    }
  } else {
    if (state.dialog === null || state.overlayCount !== 1) {
      throw new Error(
        `${name}: the Before baseline is expected to leave the layer mounted`,
      );
    }
    if (state.appInert !== true) {
      throw new Error(
        `${name}: the Before baseline is expected to leave the app inert`,
      );
    }
  }
  record.checks = {
    ...record.checks,
    routeIsHome: true,
    layerCleared: phase === AFTER_PHASE,
    backgroundRestored: phase === AFTER_PHASE,
  };
}

function assertRecord(record) {
  assertCommon(record);
  if (record.scenario === 'focus-trap') {
    assertRecordsPage(record);
    assertImportButton(record);
    assertFocusTrap(record);
    return;
  }
  if (record.scenario === 'cancel-escape') {
    assertRecordsPage(record);
    assertCancelled(record);
    return;
  }
  if (record.scenario === 'import-success') {
    assertRecordsPage(record);
    assertSuccess(record);
    return;
  }
  assertRoute(record);
}

/**
 * Resolve the After product commit from the flag, the optional marker, or the
 * pin.
 *
 * Every source must pass `assertRecordedAfterCommit`, so neither a stale
 * marker nor a mistyped flag can label the report with a commit other than the
 * one whose product tree was built and verified.
 */
function resolveAfterCommit() {
  if (AFTER_COMMIT_ARG !== null) {
    return assertRecordedAfterCommit(AFTER_COMMIT_ARG);
  }
  const markerPath = join(REPO_ROOT, AFTER_COMMIT_FILE);
  if (existsSync(markerPath)) {
    return assertRecordedAfterCommit(readFileSync(markerPath, 'utf8').trim());
  }
  return assertRecordedAfterCommit(AFTER_PRODUCT_COMMIT);
}

async function capturePhase(browser, phase, originsByPhase) {
  const records = [];
  const schedule = PHASES.find((entry) => entry.phase === phase);
  if (schedule === undefined) {
    throw new Error(`unknown phase ${phase}`);
  }
  const origin = originsByPhase[phase];
  for (const viewport of VIEWPORTS) {
    for (const scenario of schedule.scenarios) {
      const record = await capture(browser, origin, phase, viewport, scenario);
      assertRecord(record);
      records.push(record);
      console.log(
        JSON.stringify({
          name: record.name,
          phase,
          scenario,
          viewport: viewport.label,
          png: record.png,
          sha256: record.sha256,
          checks: record.checks,
        }),
      );
    }
  }
  return records;
}

mkdirSync(join(EVIDENCE_DIR), { recursive: true });
// A crashed earlier run may have left `.tmp` siblings behind; they are never
// committed evidence, so remove them before writing anything new.
for (const entry of readdirSync(join(EVIDENCE_DIR))) {
  if (entry.endsWith('.tmp')) {
    try {
      unlinkSync(join(EVIDENCE_DIR, entry));
    } catch {
      // A leftover we cannot remove is reported by the publish step instead.
    }
  }
}

const routeBeforeRoot = rootFor(ROUTE_BASELINE);
const focusBeforeRoot = rootFor(FOCUS_BASELINE);
const afterRoot = rootFor(AFTER_BASELINE);

prepareProductRoot(routeBeforeRoot, {
  commit: ROUTE_BASELINE.commit,
  name: 'Before-route',
});
prepareProductRoot(focusBeforeRoot, {
  commit: FOCUS_BASELINE.commit,
  name: 'Before-focus',
});
prepareProductRoot(afterRoot, {
  commit: AFTER_BASELINE.commit,
  name: 'After',
});

// Snapshot the actual trees for the report, then prove all three against the
// pinned manifests before any Vite build starts. A drifted archive must fail
// here, listing every added / removed / modified path, instead of being
// captured under a pinned commit it does not actually contain.
const routeBeforeTree = computeProductTreeDigest(routeBeforeRoot);
const focusBeforeTree = computeProductTreeDigest(focusBeforeRoot);
const afterTree = computeProductTreeDigest(afterRoot);
assertProductTrees({
  routeBeforeRoot,
  focusBeforeRoot,
  afterRoot,
  routeBeforeActual: routeBeforeTree,
  focusBeforeActual: focusBeforeTree,
  afterActual: afterTree,
});
const routeBeforeTreeFileCount = Object.keys(routeBeforeTree.files).length;
const focusBeforeTreeFileCount = Object.keys(focusBeforeTree.files).length;
const afterTreeFileCount = Object.keys(afterTree.files).length;
const afterRootLabel = displayRoot(afterRoot);

buildTree(routeBeforeRoot, `before-route (${ROUTE_BASELINE.short})`);
buildTree(focusBeforeRoot, `before-focus (${FOCUS_BASELINE.short})`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

let routeServer = null;
let focusServer = null;
let afterServer = null;
let browser = null;
const records = [];
let published = false;
try {
  for (const phase of [ROUTE_BASELINE.phase, FOCUS_BASELINE.phase, AFTER_PHASE]) {
    await assertPortAvailable(PORTS[phase], '127.0.0.1', {
      serverName: 'preview',
    });
  }

  routeServer = startPreview(routeBeforeRoot, PORTS[ROUTE_BASELINE.phase]);
  await waitForPreviewServer(routeServer, {
    origin: ORIGINS[ROUTE_BASELINE.phase],
    port: PORTS[ROUTE_BASELINE.phase],
    timeoutMs: 60_000,
  });
  focusServer = startPreview(focusBeforeRoot, PORTS[FOCUS_BASELINE.phase]);
  await waitForPreviewServer(focusServer, {
    origin: ORIGINS[FOCUS_BASELINE.phase],
    port: PORTS[FOCUS_BASELINE.phase],
    timeoutMs: 60_000,
  });
  afterServer = startPreview(afterRoot, PORTS[AFTER_PHASE]);
  await waitForPreviewServer(afterServer, {
    origin: ORIGINS[AFTER_PHASE],
    port: PORTS[AFTER_PHASE],
    timeoutMs: 60_000,
  });

  browser = await launchCaptureBrowser(ENGINE);
  for (const phase of [ROUTE_BASELINE.phase, FOCUS_BASELINE.phase, AFTER_PHASE]) {
    records.push(...(await capturePhase(browser, phase, ORIGINS)));
  }

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  // Publish only after every assertion passed, so a failed run cannot replace
  // the committed evidence.
  const report = {
    issue: 938,
    script: SCRIPT_NAME,
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    engine: engineLabel(ENGINE),
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    previewPort: AFTER_PORT,
    page: RECORDS_HASH,
    viewports: VIEWPORTS,
    scenarios: SCENARIOS,
    phases: PHASES.map((entry) => ({
      phase: entry.phase,
      scenarios: entry.scenarios,
    })),
    // Two different facts: `provenance` names the product commits the evidence
    // describes (d3324d11 / da847c97 / 1607a6b7), while `afterBuildTree` names
    // the archive that was actually built and proven equal to that commit's
    // product tree.
    provenance: {
      'before-route': {
        commit: ROUTE_BASELINE.commit,
        productTreeSha256: ROUTE_BEFORE_PRODUCT_TREE_SHA256,
        fileCount: routeBeforeTreeFileCount,
      },
      'before-focus': {
        commit: FOCUS_BASELINE.commit,
        productTreeSha256: FOCUS_BEFORE_PRODUCT_TREE_SHA256,
        fileCount: focusBeforeTreeFileCount,
      },
      after: {
        commit: AFTER_BASELINE.commit,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: afterTreeFileCount,
      },
      productTreeRoots: [...PRODUCT_TREE_ROOTS],
    },
    afterBuildTree: {
      root: afterRootLabel,
      productTreeSha256: afterTree.sha256,
      fileCount: afterTreeFileCount,
    },
    baselines: {
      beforeRoute: {
        phase: ROUTE_BASELINE.phase,
        commit: ROUTE_BASELINE.commit,
        short: ROUTE_BASELINE.short,
        root: ROUTE_BASELINE.root,
        includes: ROUTE_BASELINE.includes,
        missing: ROUTE_BASELINE.missing,
      },
      beforeFocus: {
        phase: FOCUS_BASELINE.phase,
        commit: FOCUS_BASELINE.commit,
        short: FOCUS_BASELINE.short,
        root: FOCUS_BASELINE.root,
        includes: FOCUS_BASELINE.includes,
        missing: FOCUS_BASELINE.missing,
      },
      after: {
        phase: AFTER_PHASE,
        commit: AFTER_COMMIT,
        short: AFTER_BASELINE.short,
        root: AFTER_BASELINE.root,
      },
    },
    seededStorage: SEEDED_STORAGE.map(([key, value]) => ({ key, value })),
    seededRecord: SEEDED_RECORD,
    importedRecord: IMPORTED_RECORD,
    importFile: JSON.parse(IMPORT_FILE_TEXT),
    importMessage: IMPORT_MESSAGE,
    importStatus: IMPORT_STATUS,
    cancelledStatus: CANCELLED_STATUS,
    expectedTabTrail: EXPECTED_TAB_TRAIL,
    rows: records.map((record) => ({
      file: record.name,
      phase: record.phase,
      scenario: record.scenario,
      viewport: record.viewport,
      url: record.url,
      png: record.png,
      sha256: record.sha256,
      pageErrors: record.pageErrors,
      checks: record.checks,
      extra: record.extra,
      state: record.state,
    })),
  };
  const reportPath = join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json');
  const reportTempPath = `${reportPath}.tmp`;
  writeFileSync(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
  publishEvidence({
    records,
    reportTempPath,
    reportPath,
    rollbackDir: join(EVIDENCE_DIR, '.rollback'),
    tempFiles: TEMP_FILES,
  });
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    // Best-effort cleanup: a cleanup failure must not mask the assertion or
    // publish error, and the browser / preview servers still need stopping.
    try {
      removeTempFiles(TEMP_FILES);
    } catch {
      // A leftover `.tmp` is swept by the next run before it writes anything.
    }
    try {
      unlinkSync(join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json.tmp'));
    } catch {
      // No temporary report was written.
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(routeServer);
  await stopServer(focusServer);
  await stopServer(afterServer);
}
