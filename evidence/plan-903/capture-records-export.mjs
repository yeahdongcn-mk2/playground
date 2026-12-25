#!/usr/bin/env node
/**
 * Capture the Before / After evidence for #903 (`#/records`「导出存档」button).
 *
 * Before is the fixed archive of `da8ceedb`, the commit that landed the
 * save-export module but not the records-page wiring: the records page renders
 * its seeded list, clear and home actions, but has no
 * `[data-testid="save-export"]` button. After is the fixed archive of
 * `5e1221fc`, which adds the button in both the empty and the non-empty action
 * area. Neither lane builds the current checkout: merged main has drifted past
 * both product commits, so building `REPO_ROOT` would serve different sources
 * while still writing the pinned commit into the report.
 *
 * Both trees are built from the prepared `.plan/plan-903-before` /
 * `.plan/plan-903-after` archives of their product commits. Before either Vite
 * build starts, `assertProductTrees` hashes both product trees against the
 * pinned manifests in `provenance.mjs` and fails with every added / removed /
 * modified path when an archive drifts. `afterCommit` (the product commit the
 * evidence describes) and `afterBuildTree` (the tree that was actually built)
 * stay separate report fields.
 *
 * The trees are production sources, served by `vite preview` and captured in
 * real Chromium with the same context for every screenshot: dark colour scheme,
 * `reducedMotion: reduce`, `locale: zh-CN`, DPR 1 and identical wait conditions
 * (`goto` with `networkidle`, `document.fonts.ready`, the page's first `h1`
 * visible, then a 300 ms paint settle).
 *
 * `#/records` is seeded with two valid report-history records (snake, tetris)
 * through the same versioned `playground:v1:report.history` structure the app
 * writes. The same seed is written before the Before capture, so the only
 * difference between the two phases is the product build.
 *
 * Usage (prepare both archives on the host first, see README.md):
 *
 *   mkdir -p .plan/plan-903-before .plan/plan-903-after
 *   git archive da8ceedb | tar -x -C .plan/plan-903-before
 *   git archive 5e1221fc | tar -x -C .plan/plan-903-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs \
 *     --after-commit 5e1221fca82763fb351b15874ffbf3294bd04a79
 *
 * `--after-commit` is optional, but when present it must equal the pinned
 * After product commit; any other value fails before a tree is prepared or
 * built. The script no longer reads `git rev-parse HEAD` or a commit marker,
 * because those only labelled the checkout instead of the built archive.
 *
 * A failing assertion removes every temporary file and never renames anything
 * over the committed evidence; the PNGs and report are published only after all
 * four captures and their assertions passed.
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
import { fileURLToPath } from 'node:url';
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
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertProductTrees,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-903/capture-records-export.mjs';
const EVIDENCE_DIR = 'evidence/plan-903';
const DEFAULT_PREVIEW_PORT = 4208;
const DEFAULT_BEFORE_ROOT = '.plan/plan-903-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-903-after';
const BASELINE_COMMIT = BEFORE_PRODUCT_COMMIT;
const BASELINE_SHORT = BASELINE_COMMIT.slice(0, 8);
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;

/** Namespaced storage key from `src/core/storage.ts` + `src/share/report-history.ts`. */
const HISTORY_KEY = 'playground:v1:report.history';
const HISTORY_VERSION = 1;

/**
 * Two real report cards, newest first, using the same field values the games
 * save through `src/share/report-history.ts`. Two records keep the action row
 * fully inside the 320×640 viewport while still exercising a non-empty list.
 */
const SEEDED_RECORDS = [
  {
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
  },
  {
    at: 1_799_000_000_000,
    card: {
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'ended',
      primaryNumber: 1280,
      secondaryNumbers: [8],
      timeLabel: '2026-12-04 19:05',
      accent: '#f0abfc',
    },
  },
];

const SEEDED_HISTORY = {
  version: HISTORY_VERSION,
  entries: SEEDED_RECORDS,
};

/** Labels the records page paints for each stored result. */
const RESULT_LABELS = {
  won: '胜利',
  ended: '结束',
};

const PHASES = ['before', 'after'];
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // DPR stays 1 so the committed PNG is exactly the CSS viewport, matching the
  // "PNG 尺寸等于视口" acceptance criterion for all four files.
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
];

const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const RECORDS_HASH = '#/records';

function pageUrl(origin) {
  return `${origin}/${RECORDS_HASH}`;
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

/** Repository-relative POSIX path used in logs and the capture report. */
function displayRoot(root) {
  const path = relative(REPO_ROOT, root) || '.';
  return path.split(sep).join('/');
}

/**
 * Prepare one pinned product archive and prove it before any build.
 *
 * The caller prepares `git archive <commit>`; when the host can see this
 * checkout the helper expands a missing archive itself, but a missing tree in
 * the container still fails with the exact archive command to run on the host.
 */
export function prepareProductRoot(root, { commit, name }, options = {}) {
  const {
    exists = existsSync,
    expand = expandArchive,
    linkDependencies = linkSharedDependencies,
  } = options;
  if (!exists(join(root, 'package.json'))) {
    expand(commit, root);
  }
  if (!exists(join(root, 'package.json'))) {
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
  linkDependencies(root);
}

export function buildTree(root, label, options = {}) {
  const {
    exists = existsSync,
    execFile = execFileSync,
    viteEntry = VITE_ENTRY,
    log = console,
  } = options;
  if (!exists(viteEntry)) {
    throw new Error(
      `Missing ${viteEntry}; run npm ci or npm run deps:worktree.`,
    );
  }
  log.log(`building ${label}: ${root}`);
  execFile(process.execPath, [viteEntry, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
}

export function startPreview(root, port, options = {}) {
  const {
    spawnChild = spawn,
    viteEntry = VITE_ENTRY,
    execPath = process.execPath,
  } = options;
  return spawnChild(
    execPath,
    [
      viteEntry,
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

async function seedHistory(context) {
  await context.addInitScript(
    ({ key, history }) => {
      window.localStorage.setItem(key, JSON.stringify(history));
    },
    { key: HISTORY_KEY, history: SEEDED_HISTORY },
  );
}

/**
 * Wait for the one condition every capture shares: the page mounted and
 * painted its first `h1` after fonts are ready. Both phases and both viewports
 * use the same sequence, so the screenshots differ only by the product build.
 */
async function waitForPageReady(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({
    state: 'visible',
    timeout: H1_TIMEOUT_MS,
  });
  await page.waitForTimeout(SETTLE_MS);
}

async function readState(page) {
  return page.evaluate(() => {
    const describe = (element) =>
      element instanceof HTMLElement
        ? {
            tag: element.tagName,
            href: element.getAttribute('href'),
            gameId: element.getAttribute('data-game-id'),
            text: element.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          }
        : null;
    const box = (element) => {
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    };

    const recordsEntries = [
      ...document.querySelectorAll('[data-testid="records-entry"]'),
    ];
    const exportButton = document.querySelector('[data-testid="save-export"]');
    const stored = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null && key.startsWith('playground:v1:')) {
        stored[key] = localStorage.getItem(key);
      }
    }

    return {
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      h1:
        document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() ??
        null,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
      recordsPageCount: document.querySelectorAll('[data-testid="records-page"]')
        .length,
      recordsEntryCount: recordsEntries.length,
      recordsEntries: recordsEntries.map(describe),
      recordsClearCount: document.querySelectorAll('[data-testid="records-clear"]')
        .length,
      recordsEmptyCount: document.querySelectorAll('[data-testid="records-empty"]')
        .length,
      exportButtonCount: document.querySelectorAll('[data-testid="save-export"]')
        .length,
      exportButton:
        exportButton instanceof HTMLButtonElement
          ? {
              tag: exportButton.tagName,
              text:
                exportButton.textContent?.replace(/\s+/g, ' ').trim() ?? '',
              disabled: exportButton.disabled,
              describedBy: exportButton.getAttribute('aria-describedby'),
              box: box(exportButton),
            }
          : null,
      exportStatusCount: document.querySelectorAll(
        '[data-testid="save-export-status"][role="status"]',
      ).length,
      exportAlertCount: document.querySelectorAll(
        '[data-testid="save-export-alert"][role="alert"]',
      ).length,
      stored,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  });
}

async function capture(browser, origin, phase, viewport) {
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  const name = `${phase}-records-${viewport.label}.png`;
  const path = join(EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    await seedHistory(context);
    const browserPage = await context.newPage();
    browserPage.on('pageerror', (error) => pageErrors.push(String(error)));
    await browserPage.goto(pageUrl(origin), { waitUntil: 'networkidle' });
    await waitForPageReady(browserPage);
    const state = await readState(browserPage);

    await browserPage.screenshot({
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
      url: pageUrl(origin),
      state,
      pageErrors,
      png: {
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
      },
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

function assertCommon(record) {
  const { name, state, viewport } = record;
  if (record.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (state.scrollY !== 0) {
    throw new Error(`${name}: expected scrollY 0, got ${state.scrollY}`);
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
}

function assertRecordsList(state, name) {
  if (state.h1 !== '战绩册') {
    throw new Error(`${name}: expected the records h1「战绩册」, got ${String(state.h1)}`);
  }
  if (state.title !== '战绩册 · Playground Arcade') {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.recordsPageCount !== 1) {
    throw new Error(`${name}: expected one records page, got ${state.recordsPageCount}`);
  }
  if (state.recordsEntryCount !== SEEDED_RECORDS.length) {
    throw new Error(
      `${name}: expected ${SEEDED_RECORDS.length} seeded records, ` +
        `got ${state.recordsEntryCount}`,
    );
  }
  if (state.recordsClearCount !== 1 || state.recordsEmptyCount !== 0) {
    throw new Error(
      `${name}: expected the list state with one clear button ` +
        `(${state.recordsClearCount} buttons, ${state.recordsEmptyCount} empty states)`,
    );
  }

  for (let index = 0; index < SEEDED_RECORDS.length; index += 1) {
    const expected = SEEDED_RECORDS[index];
    const actual = state.recordsEntries[index];
    if (expected === undefined || actual === null || actual === undefined) {
      throw new Error(`${name}: missing rendered record at index ${index}`);
    }
    if (actual.gameId !== expected.card.gameId) {
      throw new Error(
        `${name}: record ${index} is ${actual.gameId}, expected ` +
          `${expected.card.gameId} (newest first)`,
      );
    }
    if (
      actual.tag !== 'A' ||
      actual.href === null ||
      !actual.href.startsWith('#/report/')
    ) {
      throw new Error(
        `${name}: record ${index} is not a report deep link: ${JSON.stringify(actual)}`,
      );
    }
    for (const marker of [
      expected.card.gameTitle,
      expected.card.timeLabel,
      '主数字',
      String(expected.card.primaryNumber),
      RESULT_LABELS[expected.card.result],
    ]) {
      if (!actual.text.includes(marker)) {
        throw new Error(
          `${name}: record ${index} text is missing「${marker}」: ${actual.text}`,
        );
      }
    }
  }
}

function assertBefore(state, name) {
  assertRecordsList(state, name);
  if (state.exportButtonCount !== 0) {
    throw new Error(
      `${name}: Before #/records must not render the export button ` +
        `(${state.exportButtonCount} buttons)`,
    );
  }
  if (state.bodyText.includes('导出存档')) {
    throw new Error(`${name}: Before #/records must not mention 导出存档`);
  }
}

function assertAfter(state, name, viewport, url) {
  assertRecordsList(state, name);
  if (state.exportButtonCount !== 1) {
    throw new Error(
      `${name}: expected exactly one 导出存档 button, got ${state.exportButtonCount} ` +
        `(url ${url}, body ${JSON.stringify(state.bodyText.slice(0, 240))})`,
    );
  }
  const button = state.exportButton;
  if (button === null || button.tag !== 'BUTTON' || button.text !== '导出存档') {
    throw new Error(`${name}: unexpected export button: ${JSON.stringify(button)}`);
  }
  if (button.disabled) {
    throw new Error(`${name}: the export button must be enabled with storage available`);
  }
  if (button.describedBy !== null) {
    throw new Error(
      `${name}: an enabled button must not keep a disabled reason (${button.describedBy})`,
    );
  }
  const box = button.box;
  if (box === null || box.width === 0 || box.height === 0) {
    throw new Error(`${name}: the export button has no visible box`);
  }
  if (box.height < 44) {
    throw new Error(
      `${name}: the export button touch target is ${box.height}px high, expected >= 44px`,
    );
  }
  if (box.x < 0 || box.right > viewport.width + 0.5) {
    throw new Error(
      `${name}: the export button overflows horizontally: ` +
        `x ${box.x}, right ${box.right}, viewport width ${viewport.width}`,
    );
  }
  if (box.y < 0 || box.bottom > viewport.height) {
    throw new Error(
      `${name}: the export button is not fully inside the viewport: ` +
        `y ${box.y}, bottom ${box.bottom}, viewport height ${viewport.height}`,
    );
  }
  if (state.exportStatusCount !== 1 || state.exportAlertCount !== 1) {
    throw new Error(
      `${name}: expected one status and one alert live region ` +
        `(${state.exportStatusCount} status, ${state.exportAlertCount} alert)`,
    );
  }
  // The seeded storage is untouched by rendering and by the read-only probe.
  if (state.stored[HISTORY_KEY] === undefined) {
    throw new Error(`${name}: the seeded history key disappeared`);
  }
}

function assertRecord(record) {
  assertCommon(record);
  if (record.phase === 'before') {
    assertBefore(record.state, record.name);
  } else {
    assertAfter(record.state, record.name, record.viewport, record.url);
  }
}

export async function capturePhase(browser, origin, phase, options = {}) {
  const {
    capture: captureOne = capture,
    assertRecord: assertOne = assertRecord,
    unlink = unlinkSync,
    log = console,
  } = options;
  const records = [];
  const tempPaths = [];
  try {
    for (const viewport of VIEWPORTS) {
      const record = await captureOne(browser, origin, phase, viewport);
      tempPaths.push(record.tempPath);
      assertOne(record);
      records.push(record);
      log.log(
        JSON.stringify({
          name: record.name,
          phase,
          viewport: viewport.label,
          url: record.url,
          png: record.png,
          sha256: record.sha256,
          h1: record.state.h1,
          exportButtonCount: record.state.exportButtonCount,
          exportButtonBox: record.state.exportButton?.box ?? null,
          recordsEntryCount: record.state.recordsEntryCount,
        }),
      );
    }
    return records;
  } catch (error) {
    // Nothing from this phase is handed back on failure, so remove every
    // `.png.tmp` it produced. The caller has no temp path for these records,
    // including one whose assertion failed before it joined `records`.
    for (const tempPath of tempPaths) {
      try {
        unlink(tempPath);
      } catch {
        // Best-effort: cleanup must never mask the capture or assertion error.
      }
    }
    throw error;
  }
}

const defaultPrepareProductRoot = prepareProductRoot;
const defaultBuildTree = buildTree;
const defaultStartPreview = startPreview;
const defaultStopServer = stopServer;
const defaultCapturePhase = capturePhase;
const defaultAssertProductTrees = assertProductTrees;

/**
 * Run both phases against the fixed archive roots and publish the evidence.
 *
 * Dependencies are injectable so the guard suite can exercise the failure
 * cleanup paths (failed assertions, partial publish, teardown errors) without
 * launching Vite or Chromium. The CLI arguments are unchanged: the entry point
 * validates an explicit `--after-commit` against the pinned product commit
 * before any tree is prepared or built, and keeps the declaration-only
 * `--print-capture-targets` branch.
 */
export async function runCapture(options = {}) {
  const {
    repoRoot = REPO_ROOT,
    env = process.env,
    engine = parseCaptureEngine([]),
    afterCommitArg = null,
    beforeRoot: beforeRootOption,
    afterRoot: afterRootOption,
    prepareProductRoot = defaultPrepareProductRoot,
    computeDigest = computeProductTreeDigest,
    assertProductTrees = defaultAssertProductTrees,
    buildTree = defaultBuildTree,
    startPreview = defaultStartPreview,
    stopServer = defaultStopServer,
    assertPort = assertPortAvailable,
    waitForPreview = waitForPreviewServer,
    launchBrowser = launchCaptureBrowser,
    closeBrowser = closeCaptureBrowser,
    capturePhase = defaultCapturePhase,
    assertTargets = assertAllDeclaredCaptureTargets,
    mkdir = mkdirSync,
    rename = renameSync,
    unlink = unlinkSync,
    writeFile = writeFileSync,
    log = console,
  } = options;

  const AFTER_COMMIT = assertRecordedAfterCommit(
    afterCommitArg ?? AFTER_PRODUCT_COMMIT,
  );
  const { port: AFTER_PORT, pairedPort: BEFORE_PORT } = parsePreviewPortPair(
    env.PREVIEW_PORT,
    DEFAULT_PREVIEW_PORT,
  );
  const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
  const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

  mkdir(join(repoRoot, EVIDENCE_DIR), { recursive: true });

  const beforeRoot =
    beforeRootOption ??
    resolve(repoRoot, env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT);
  const afterRoot =
    afterRootOption ??
    resolve(repoRoot, env.AFTER_ROOT ?? DEFAULT_AFTER_ROOT);

  prepareProductRoot(afterRoot, {
    commit: AFTER_PRODUCT_COMMIT,
    name: 'After',
  });
  prepareProductRoot(beforeRoot, {
    commit: BEFORE_PRODUCT_COMMIT,
    name: 'Before',
  });

  // Snapshot both actual trees for the report, then prove them against the
  // pinned manifests before any Vite build starts. A drifted archive must fail
  // here, listing every added / removed / modified path, instead of being
  // captured under a pinned commit it does not actually contain.
  const beforeTree = computeDigest(beforeRoot);
  const afterTree = computeDigest(afterRoot);
  assertProductTrees({
    beforeRoot,
    afterRoot,
    beforeActual: beforeTree,
    afterActual: afterTree,
  });
  const beforeTreeFileCount = Object.keys(beforeTree.files).length;
  const afterTreeFileCount = Object.keys(afterTree.files).length;
  const afterRootLabel = displayRoot(afterRoot);

  buildTree(beforeRoot, `before (${BASELINE_SHORT})`);
  buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

  let beforeServer = null;
  let afterServer = null;
  let browser = null;
  const records = [];
  const pendingTempPaths = new Set();
  let published = false;
  const remember = (captured) => {
    for (const record of captured) {
      records.push(record);
      pendingTempPaths.add(record.tempPath);
    }
  };
  const teardownErrors = [];
  let bodyFailed = false;
  let bodyError = null;
  try {
    await assertPort(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
    await assertPort(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });

    beforeServer = startPreview(beforeRoot, BEFORE_PORT);
    await waitForPreview(beforeServer, {
      origin: BEFORE_ORIGIN,
      port: BEFORE_PORT,
      timeoutMs: 60_000,
    });
    browser = await launchBrowser(engine);
    remember(await capturePhase(browser, BEFORE_ORIGIN, 'before'));
    await stopServer(beforeServer);
    beforeServer = null;

    afterServer = startPreview(afterRoot, AFTER_PORT);
    await waitForPreview(afterServer, {
      origin: AFTER_ORIGIN,
      port: AFTER_PORT,
      timeoutMs: 60_000,
    });
    remember(await capturePhase(browser, AFTER_ORIGIN, 'after'));

    assertTargets(DECLARED_CAPTURE_TARGETS, {
      source: SCRIPT_NAME,
    });

    // Publish only after every assertion passed, so a failed run cannot replace
    // the committed evidence.
    for (const record of records) {
      rename(record.tempPath, record.path);
      pendingTempPaths.delete(record.tempPath);
    }

    const report = {
      baselineCommit: BASELINE_COMMIT,
      baselineShort: BASELINE_SHORT,
      afterCommit: AFTER_COMMIT,
      afterShort: AFTER_COMMIT.slice(0, 8),
      // Two different facts: `provenance` names the product commits the
      // evidence describes (da8ceedb / 5e1221fc), while `afterBuildTree` names
      // the tree that was actually built and proven equal to that commit's
      // product tree.
      provenance: {
        before: {
          commit: BEFORE_PRODUCT_COMMIT,
          productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
          fileCount: beforeTreeFileCount,
        },
        after: {
          commit: AFTER_PRODUCT_COMMIT,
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
      engine: engineLabel(engine),
      browserVersion: browser.version(),
      imageDigest: env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      captureCommand:
        'npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs',
      capturedAt: new Date().toISOString(),
      previewPort: AFTER_PORT,
      beforePort: BEFORE_PORT,
      seededHistoryKey: HISTORY_KEY,
      seededRecords: SEEDED_RECORDS,
      phases: PHASES,
      page: RECORDS_HASH,
      viewports: VIEWPORTS.map(
        ({ label, width, height, deviceScaleFactor }) => ({
          label,
          width,
          height,
          deviceScaleFactor,
        }),
      ),
      rows: records.map((record) => ({
        file: record.name,
        phase: record.phase,
        viewport: record.viewport.label,
        deviceScaleFactor: record.viewport.deviceScaleFactor,
        url: record.url,
        png: record.png,
        sha256: record.sha256,
        state: record.state,
        pageErrors: record.pageErrors,
      })),
    };
    writeFile(
      join(repoRoot, EVIDENCE_DIR, 'capture-report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    published = true;
    log.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
  } catch (error) {
    bodyFailed = true;
    bodyError = error;
  } finally {
    if (!published) {
      // Only temp files that were never renamed are still ours to remove; a
      // partial publish must not unlink an already-published final path.
      for (const tempPath of pendingTempPaths) {
        try {
          unlink(tempPath);
        } catch {
          // Best-effort: a cleanup error must not mask the original failure.
        }
      }
    }
    // Teardown still runs after a cleanup error, and when !published the
    // original failure wins over any teardown error.
    const teardown = [
      () => closeBrowser(browser),
      () => stopServer(beforeServer),
      () => stopServer(afterServer),
    ];
    for (const step of teardown) {
      try {
        await step();
      } catch (error) {
        teardownErrors.push(error);
      }
    }
  }
  if (bodyFailed) {
    throw bodyError;
  }
  if (teardownErrors.length > 0) {
    throw teardownErrors[0];
  }
}

/**
 * Optional explicit After product commit.
 *
 * The pinned archive always supplies the built sources; this flag only labels
 * the report. When present it must equal the pinned commit, so a capture cannot
 * label one product tree with another commit. The shared parser accepts both
 * `--after-commit <sha>` and `--after-commit=<sha>`, returns `null` only when
 * the option is absent, and throws a usage error for a missing / empty /
 * malformed value before any tree is prepared or built. Only the absent case
 * may fall back to the pinned commit; an explicit value is never ignored.
 */
async function main(argv = process.argv.slice(2)) {
  const ARGS = argv;
  const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);
  if (isPrintCaptureTargetsRequested(ARGS)) {
    assertRecordedAfterCommit(AFTER_COMMIT_ARG ?? AFTER_PRODUCT_COMMIT);
    printCaptureTargets(
      SCRIPT_NAME,
      DECLARED_CAPTURE_TARGETS,
      DEFAULT_PREVIEW_PORT,
    );
    return;
  }
  await runCapture({
    engine: parseCaptureEngine(ARGS),
    afterCommitArg: AFTER_COMMIT_ARG,
  });
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  await main();
}
