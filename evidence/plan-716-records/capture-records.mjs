#!/usr/bin/env node
/**
 * Capture the Before / After evidence for #716 t1: the hub's「战绩册」entry and
 * the read-only records page (`#/records`).
 *
 * Before is the build of `c0769bf2`, the commit immediately before PR #742
 * wires the records route and adds the hub entry: the hub has no records link
 * and `#/records` falls through to the generic Chinese "没有找到这个页面"
 * route error. After is the build of `b87f25e6`, which lazily loads the
 * records page and renders the same seeded history.
 *
 * Both trees are fixed `git archive` checkouts, not this evolving worktree:
 * `.plan/plan-716-before` and `.plan/plan-716-after` are prepared on the host
 * and their product tree digests are proven against the manifests pinned in
 * `provenance.mjs` before Vite builds either one.
 *
 * Both trees are built from production sources, served by `vite preview` and
 * captured in real Chromium with the same context for every screenshot:
 * dark colour scheme, `reducedMotion: reduce`, `locale: zh-CN`, DPR 1 and
 * identical wait conditions (`goto` with `networkidle`, `document.fonts.ready`,
 * the page's first `h1` visible, then a 300 ms paint settle).
 *
 * The `#/records` page is seeded with three valid report-history records taken
 * from real game cards (snake, tetris, minesweeper); the same seed is written
 * before the Before capture, so the only difference between the two phases is
 * the product build.
 *
 * Usage:
 *
 *   npm run screenshots:container -- evidence/plan-716-records/capture-records.mjs \
 *     --after-commit b87f25e61d65a6627910eb43d9b012ee14363184
 *
 * The caller prepares both fixed trees on the host first:
 *
 *   mkdir -p .plan/plan-716-before .plan/plan-716-after
 *   git archive c0769bf2 | tar -x -C .plan/plan-716-before
 *   git archive b87f25e6 | tar -x -C .plan/plan-716-after
 *
 * `--after-commit` must name the pinned product commit (`b87f25e6`). A
 * missing, malformed or different value fails before any tree is prepared or
 * built. `.plan/plan-716-after-commit` remains a container convenience, but
 * its value is validated against the same pin, so it cannot label another
 * commit as the product version.
 *
 * Before either tree is built, `assertProductTree` hashes the exact
 * `.plan/plan-716-before` / `.plan/plan-716-after` product inputs against the
 * committed manifests and fails with every added / removed / modified path when
 * one drifts, so a drifted archive is never captured. The script also expands a
 * missing archive with `git archive` when git can see this checkout (host
 * runs); inside the container the `.git` file points outside the mount, so the
 * caller's archive steps are required there.
 *
 * A failing assertion removes every temporary file and never renames anything
 * over the committed evidence; the PNGs and the report are published only
 * after all eight captures and their assertions passed.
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
import { pathToFileURL } from 'node:url';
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
  BEFORE_PRODUCT_TREE,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertProductTree,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-716-records/capture-records.mjs';
const EVIDENCE_DIR = 'evidence/plan-716-records';
const DEFAULT_PREVIEW_PORT = 4206;
const DEFAULT_BEFORE_ROOT = '.plan/plan-716-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-716-after';
const AFTER_COMMIT_FILE = '.plan/plan-716-after-commit';
const BASELINE_COMMIT = BEFORE_PRODUCT_COMMIT;
const BASELINE_SHORT = BASELINE_COMMIT.slice(0, 8);
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;

/** Namespaced storage key from `src/core/storage.ts` + `src/share/report-history.ts`. */
const HISTORY_KEY = 'playground:v1:report.history';
const HISTORY_VERSION = 1;

/**
 * Three real report cards, newest first, using the same field values the games
 * save through `src/share/report-history.ts`. The records page must render all
 * three in this order and include their titles, results and numbers.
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
  {
    at: 1_798_000_000_000,
    card: {
      gameId: 'minesweeper',
      gameTitle: '扫雷',
      result: 'lost',
      primaryNumber: 45,
      secondaryNumbers: [12, 8],
      timeLabel: '2026-12-03 18:20',
      accent: '#f59e0b',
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
  lost: '失败',
  ended: '结束',
};

const PAGES = [
  { name: 'hub', hash: '', label: '大厅' },
  { name: 'records', hash: '#/records', label: '#/records' },
];
const PHASES = ['before', 'after'];
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // DPR stays 1 so the committed PNG is exactly the CSS viewport, matching the
  // 'PNG 尺寸等于视口' acceptance criterion for all eight files.
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

function pageUrl(origin, page) {
  return `${origin}/${page.hash}`;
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
 * Prepare one fixed product tree the capture actually builds.
 *
 * The worktree has drifted far beyond both evidence commits, so building it
 * would record a different tree under a pinned commit. The caller prepares
 * `git archive <commit>`; `assertProductTree` later proves the prepared tree is
 * exactly the pinned manifest before Vite runs.
 */
function prepareTree(commit, root, laneLabel) {
  if (!existsSync(join(root, 'package.json'))) {
    expandArchive(commit, root);
  }
  if (!existsSync(join(root, 'package.json'))) {
    const label = displayRoot(root);
    throw new Error(
      `${laneLabel} product tree ${root} is missing. Prepare the pinned ` +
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
 * painted its first `h1` after fonts are ready. Both phases and both pages use
 * the same sequence, so the screenshots differ only by the product build.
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

    const recordsEntry = document.querySelector(
      '[data-testid="enter-records"]',
    );
    const recordsEntries = [
      ...document.querySelectorAll('[data-testid="records-entry"]'),
    ];
    const recordsEntryBox =
      recordsEntry instanceof HTMLElement
        ? (() => {
            const rect = recordsEntry.getBoundingClientRect();
            return {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
              right: rect.right,
              bottom: rect.bottom,
            };
          })()
        : null;

    return {
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
      hubCount: document.querySelectorAll('.hub').length,
      routeErrorCount: document.querySelectorAll('.route-error').length,
      recordsPageCount: document.querySelectorAll('[data-testid="records-page"]').length,
      hubRecordsEntryCount: document.querySelectorAll('[data-testid="enter-records"]').length,
      recordsEntryCount: recordsEntries.length,
      recordsEntry: describe(recordsEntry),
      recordsEntryBox,
      recordsEntries: recordsEntries.map(describe),
      recordsClearCount: document.querySelectorAll('[data-testid="records-clear"]').length,
      recordsEmptyCount: document.querySelectorAll('[data-testid="records-empty"]').length,
      recordsLinkCount: [...document.querySelectorAll('a')].filter(
        (anchor) => anchor.getAttribute('href') === '#/records',
      ).length,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  });
}

async function capture(browser, origin, phase, page, viewport) {
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  const name = `${phase}-${page.name}-${viewport.label}.png`;
  const path = join(EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    if (page.name === 'records') {
      await seedHistory(context);
    }
    const browserPage = await context.newPage();
    browserPage.on('pageerror', (error) => pageErrors.push(String(error)));
    await browserPage.goto(pageUrl(origin, page), {
      waitUntil: 'networkidle',
    });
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
      page: page.name,
      viewport,
      url: pageUrl(origin, page),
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

function assertBeforeHub(state, name) {
  if (state.hubCount !== 1) {
    throw new Error(`${name}: expected the hub to render`);
  }
  if (state.hubRecordsEntryCount !== 0 || state.recordsLinkCount !== 0) {
    throw new Error(
      `${name}: Before hub must not have a 战绩册 entry or link ` +
        `(${state.hubRecordsEntryCount} entries, ${state.recordsLinkCount} links)`,
    );
  }
  if (state.bodyText.includes('战绩册')) {
    throw new Error(`${name}: Before hub must not mention 战绩册`);
  }
  if (state.h1 === null || !state.h1.includes('一块画布')) {
    throw new Error(`${name}: unexpected hub h1 ${String(state.h1)}`);
  }
}

function assertAfterHub(state, name, viewport, url) {
  if (state.hubCount !== 1) {
    throw new Error(`${name}: expected the hub to render`);
  }
  if (state.hubRecordsEntryCount !== 1) {
    throw new Error(
      `${name}: expected exactly one 战绩册 entry, got ${state.hubRecordsEntryCount} ` +
        `(url ${url}, hub ${state.hubCount}, links ${state.recordsLinkCount}, ` +
        `body ${JSON.stringify(state.bodyText.slice(0, 240))})`,
    );
  }
  const entry = state.recordsEntry;
  if (entry === null || entry.tag !== 'A' || entry.href !== '#/records') {
    throw new Error(
      `${name}: the 战绩册 entry is not an anchor to #/records: ${JSON.stringify(entry)}`,
    );
  }
  if (!entry.text.includes('战绩册')) {
    throw new Error(`${name}: the 战绩册 entry has no visible label`);
  }
  const box = state.recordsEntryBox;
  if (box === null || box.width === 0 || box.height === 0) {
    throw new Error(`${name}: the 战绩册 entry has no visible box`);
  }
  if (box.y < 0 || box.bottom > viewport.height) {
    throw new Error(
      `${name}: the 战绩册 entry is not fully inside the first screen: ` +
        `y ${box.y}, bottom ${box.bottom}, viewport height ${viewport.height}`,
    );
  }
  if (box.x < 0 || box.right > viewport.width + 0.5) {
    throw new Error(
      `${name}: the 战绩册 entry overflows horizontally: ` +
        `x ${box.x}, right ${box.right}, viewport width ${viewport.width}`,
    );
  }
}

function assertBeforeRecords(state, name) {
  if (state.h1 !== '没有找到这个页面') {
    throw new Error(
      `${name}: expected the Before #/records not-found h1, got ${String(state.h1)}`,
    );
  }
  if (state.recordsPageCount !== 0 || state.recordsEntryCount !== 0) {
    throw new Error(
      `${name}: Before #/records must not render the records page ` +
        `(${state.recordsPageCount} pages, ${state.recordsEntryCount} entries)`,
    );
  }
  if (!state.bodyText.includes('路由 #records 不存在')) {
    throw new Error(`${name}: Before #/records is missing the not-found copy`);
  }
}

function assertAfterRecords(state, name) {
  if (state.h1 !== '战绩册') {
    throw new Error(
      `${name}: expected the records h1「战绩册」, got ${String(state.h1)}`,
    );
  }
  if (state.title !== '战绩册 · Playground Arcade') {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.recordsPageCount !== 1) {
    throw new Error(
      `${name}: expected one records page, got ${state.recordsPageCount}`,
    );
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
    if (actual.tag !== 'A' || actual.href === null || !actual.href.startsWith('#/report/')) {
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

function assertRecord(record) {
  const { name, phase, page, viewport, state } = record;
  assertCommon(record);
  if (phase === 'before' && page === 'hub') {
    assertBeforeHub(state, name);
  } else if (phase === 'after' && page === 'hub') {
    assertAfterHub(state, name, viewport, record.url);
  } else if (phase === 'before' && page === 'records') {
    assertBeforeRecords(state, name);
  } else {
    assertAfterRecords(state, name);
  }
}

/**
 * Resolve and validate the After product commit the report describes.
 *
 * Every path goes through `assertRecordedAfterCommit`, so a missing, malformed
 * or non-pinned value aborts before any tree is prepared or built. The old
 * `git rev-parse HEAD` fallback is gone because the current checkout is not the
 * evidence tree; the marker remains only as a pre-validated container
 * convenience, never as an unchecked label.
 */
function afterCommit(AFTER_COMMIT_ARG, repoRoot = REPO_ROOT) {
  if (AFTER_COMMIT_ARG !== null) {
    return assertRecordedAfterCommit(AFTER_COMMIT_ARG);
  }
  let marker = '';
  try {
    marker = readFileSync(join(repoRoot, AFTER_COMMIT_FILE), 'utf8').trim();
  } catch {
    marker = '';
  }
  if (marker !== '') {
    return assertRecordedAfterCommit(marker);
  }
  // No flag and no marker: throw the explicit "Pass --after-commit" error.
  return assertRecordedAfterCommit(null);
}

/** Prepare and prove the pinned After product tree before any Vite build. */
function prepareAfterTree(afterRoot) {
  prepareTree(AFTER_PRODUCT_COMMIT, afterRoot, 'After');
  const afterTree = computeProductTreeDigest(afterRoot);
  const afterTreeSha256 = assertProductTree(afterRoot, AFTER_PRODUCT_TREE, 'after');
  const afterTreeFileCount = Object.keys(afterTree.files).length;
  const afterRootLabel = displayRoot(afterRoot);
  return {
    sha256: afterTreeSha256,
    fileCount: afterTreeFileCount,
    rootLabel: afterRootLabel,
  };
}

/** Prepare and prove the pinned Before product tree before any Vite build. */
function prepareBeforeTree(beforeRoot) {
  prepareTree(BEFORE_PRODUCT_COMMIT, beforeRoot, 'Before');
  const beforeTree = computeProductTreeDigest(beforeRoot);
  const beforeTreeSha256 = assertProductTree(beforeRoot, BEFORE_PRODUCT_TREE, 'before');
  const beforeTreeFileCount = Object.keys(beforeTree.files).length;
  const beforeRootLabel = displayRoot(beforeRoot);
  return {
    sha256: beforeTreeSha256,
    fileCount: beforeTreeFileCount,
    rootLabel: beforeRootLabel,
  };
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
    for (const page of PAGES) {
      for (const viewport of VIEWPORTS) {
        const record = await captureOne(browser, origin, phase, page, viewport);
        // Remember the temp path before assertion so a record that fails
        // `assertRecord` is still cleaned up even though it never joins
        // `records`.
        tempPaths.push(record.tempPath);
        assertOne(record);
        records.push(record);
        log.log(
          JSON.stringify({
            name: record.name,
            phase,
            page: page.name,
            viewport: viewport.label,
            url: record.url,
            png: record.png,
            sha256: record.sha256,
            h1: record.state.h1,
            hubRecordsEntryCount: record.state.hubRecordsEntryCount,
            recordsEntryCount: record.state.recordsEntryCount,
          }),
        );
      }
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

/**
 * Run both phases against the fixed archive roots and publish the evidence.
 *
 * Dependencies are injectable so the guard suite can exercise failure-path
 * cleanup and teardown without launching Vite or Chromium.
 */
export async function runCapture(options = {}) {
  const {
    repoRoot = REPO_ROOT,
    env = process.env,
    engine = parseCaptureEngine([]),
    afterCommitArg = null,
    beforeRoot: beforeRootOption,
    afterRoot: afterRootOption,
    prepareBefore = prepareBeforeTree,
    prepareAfter = prepareAfterTree,
    build = buildTree,
    startPreview: start = startPreview,
    stopServer: stop = stopServer,
    assertPort = assertPortAvailable,
    waitForPreview = waitForPreviewServer,
    launchBrowser = launchCaptureBrowser,
    closeBrowser = closeCaptureBrowser,
    capture: captureRuns = capturePhase,
    assertTargets = assertAllDeclaredCaptureTargets,
    mkdir = mkdirSync,
    rename = renameSync,
    unlink = unlinkSync,
    writeFile = writeFileSync,
    log = console,
  } = options;

  const AFTER_COMMIT_ARG = afterCommitArg ?? null;
  const { port: afterPort, pairedPort: beforePort } = parsePreviewPortPair(
    env.PREVIEW_PORT,
    DEFAULT_PREVIEW_PORT,
  );
  const afterOrigin = `http://127.0.0.1:${afterPort}`;
  const beforeOrigin = `http://127.0.0.1:${beforePort}`;
  const AFTER_COMMIT = afterCommit(AFTER_COMMIT_ARG, repoRoot);

  mkdir(join(repoRoot, EVIDENCE_DIR), { recursive: true });

  const beforeRoot =
    beforeRootOption ??
    resolve(repoRoot, env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT);
  const afterRoot =
    afterRootOption ??
    resolve(repoRoot, env.AFTER_ROOT ?? DEFAULT_AFTER_ROOT);

  // Prove the trees that will actually be built are the pinned product trees
  // before any Vite build starts. A drifted archive must fail here, listing every
  // added / removed / modified path, instead of being captured under the pinned
  // commit. The After tree is proven first so a mislabelled or drifted After
  // archive fails without requiring the Before archive.
  const {
    sha256: afterTreeSha256,
    fileCount: afterTreeFileCount,
    rootLabel: afterRootLabel,
  } = prepareAfter(afterRoot);
  const {
    sha256: beforeTreeSha256,
    fileCount: beforeTreeFileCount,
    rootLabel: beforeRootLabel,
  } = prepareBefore(beforeRoot);

  build(beforeRoot, `before (${BASELINE_SHORT})`);
  build(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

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
    await assertPort(afterPort, '127.0.0.1', { serverName: 'preview' });
    await assertPort(beforePort, '127.0.0.1', { serverName: 'preview' });

    beforeServer = start(beforeRoot, beforePort);
    await waitForPreview(beforeServer, {
      origin: beforeOrigin,
      port: beforePort,
      timeoutMs: 60_000,
    });
    browser = await launchBrowser(engine);
    remember(await captureRuns(browser, beforeOrigin, 'before'));
    await stop(beforeServer);
    beforeServer = null;

    afterServer = start(afterRoot, afterPort);
    await waitForPreview(afterServer, {
      origin: afterOrigin,
      port: afterPort,
      timeoutMs: 60_000,
    });
    remember(await captureRuns(browser, afterOrigin, 'after'));

    assertTargets(DECLARED_CAPTURE_TARGETS, { source: SCRIPT_NAME });

    const report = {
      engine: engineLabel(engine),
      browserVersion: browser.version(),
      imageDigest: env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      captureCommand:
        'npm run screenshots:container -- evidence/plan-716-records/capture-records.mjs',
      previewPort: afterPort,
      beforePort,
      beforeCommit: BASELINE_COMMIT,
      afterCommit: AFTER_COMMIT,
      // Two different facts: `provenance` names the product commits the evidence
      // describes, while `afterBuildTree` names the tree that was actually built
      // and proven equal to the pinned After manifest.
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
        productTreeSha256: afterTreeSha256,
        fileCount: afterTreeFileCount,
      },
      beforeBuildTree: {
        root: beforeRootLabel,
        productTreeSha256: beforeTreeSha256,
        fileCount: beforeTreeFileCount,
      },
      seededHistoryKey: HISTORY_KEY,
      seededRecords: SEEDED_RECORDS,
      phases: PHASES,
      pages: PAGES.map((page) => page.name),
      viewports: VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
        label,
        width,
        height,
        deviceScaleFactor,
      })),
      rows: records.map((record) => ({
        file: record.name,
        phase: record.phase,
        page: record.page,
        viewport: record.viewport.label,
        deviceScaleFactor: record.viewport.deviceScaleFactor,
        url: record.url,
        png: record.png,
        sha256: record.sha256,
        state: record.state,
        pageErrors: record.pageErrors,
      })),
    };
    // Stage the report before touching the committed PNGs, and publish it last:
    // a write failure cannot leave new PNGs next to a stale/missing report.
    const reportPath = join(repoRoot, EVIDENCE_DIR, 'capture-report.json');
    const reportTempPath = `${reportPath}.tmp`;
    pendingTempPaths.add(reportTempPath);
    writeFile(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
    // Publish only after every assertion passed, so a failed run cannot replace
    // the committed evidence.
    for (const record of records) {
      rename(record.tempPath, record.path);
      // The final path is published; never treat its old temp as ours to remove.
      pendingTempPaths.delete(record.tempPath);
    }
    rename(reportTempPath, reportPath);
    pendingTempPaths.delete(reportTempPath);
    published = true;
    log.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
  } catch (error) {
    bodyFailed = true;
    bodyError = error;
  } finally {
    if (!published) {
      // Only temp files that were never renamed are still ours to remove; a
      // partial publish must not unlink an already-published final file.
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
      () => stop(beforeServer),
      () => stop(afterServer),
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
 * Optional explicit After product commit for container runs without git.
 *
 * The shared parser accepts `--after-commit <sha>` and `--after-commit=<sha>`,
 * returns `null` only when the option is absent, and throws a usage error for a
 * missing / empty / malformed value before any tree is prepared or built. An
 * explicit value is therefore never silently dropped, and `null` is the only
 * state that may fall back to the `.plan` marker below.
 */
async function main() {
  const afterCommitArg = parseCommitFlagValue(ARGS);
  if (isPrintCaptureTargetsRequested(ARGS)) {
    printCaptureTargets(
      SCRIPT_NAME,
      DECLARED_CAPTURE_TARGETS,
      DEFAULT_PREVIEW_PORT,
    );
  }
  const ENGINE = parseCaptureEngine(ARGS);
  await runCapture({ afterCommitArg, engine: ENGINE });
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  await main();
}
