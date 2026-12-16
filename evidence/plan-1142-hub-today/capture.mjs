#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1142 (work0-t1): the lobby's "today" row.
 *
 * Before is the merged main just before the t1 product change (#1182, #1183):
 * the row under the featured card still renders「今日一局 <game>」,
 * 「战绩册 →」and「幽灵墙 →」, and the lobby has no achievements-wall entry.
 * After is the merged main that contains t1: the same row renders
 * 「今日一局 · 未打/已打 <game>」、「战绩册 · N 条」、「成就墙 · X/18」and
 * 「幽灵墙 →」, while the rest of the shell is unchanged.
 *
 * Both phases build their own product tree from a pinned archive. Each phase is
 * captured in both states — today unplayed and today played — by presetting the
 * same local storage: three saved report records and 3/18 unlocked achievements,
 * plus (played only) today's `daily.history` check-in. The unplayed preset has
 * no `daily.history`; everything else is identical. The old implementation never
 * reads today's check-in, so `before-unplayed` and `before-played` render the
 * same text and may be byte-identical; that is recorded, not duplicated by hand.
 *
 * Both phases are built and captured in the same fixed Playwright container,
 * with the same route (`#/`), viewports (1440x1000 and 320x640 at DPR 1), dark
 * colour scheme, `reducedMotion: reduce`, `locale: zh-CN`, UTC and a fixed
 * clock. Each capture brings the shared `.hero-secondary-entries` row fully
 * into view (the first screen already shows it at 1440x1000; on a 320x640
 * phone the row follows the hero copy and CTA), and asserts every entry's DOM,
 * href, 44px touch height, horizontal scroll, console errors and zero
 * fetch / XHR / WebSocket counts; the report records the positive probe
 * self-check so a probe that never fires cannot pass as zero.
 *
 * The capture container cannot run git against this worktree's `.git` file, so
 * prepare the two pinned source trees on the host first:
 *
 *   mkdir -p .plan/plan-1142-hub-today-before .plan/plan-1142-hub-today-after
 *   git archive 81b6b8de | tar -x -C .plan/plan-1142-hub-today-before
 *   git archive 99705e5d | tar -x -C .plan/plan-1142-hub-today-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1142-hub-today/capture.mjs \
 *     --after-commit 99705e5d572d5a84dc06e49f9b91478043a805b0
 *
 * The script validates each prepared tree for the source markers of its phase
 * and for the pinned product-tree digest before `vite build`, symlinks this
 * checkout's `node_modules`, builds both trees with the same Vite binary,
 * starts both previews on PREVIEW_PORT / PREVIEW_PORT + 1, captures the eight
 * PNGs and writes `capture-report.json`. A failed assertion never leaves a
 * half-written image or mixed evidence: the PNGs are staged as `.tmp` files and
 * published only after all eight passed; the report is written last.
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

const SCRIPT_NAME = 'evidence/plan-1142-hub-today/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1142-hub-today';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4374;
const BEFORE_ROOT = '.plan/plan-1142-hub-today-before';
const AFTER_ROOT = '.plan/plan-1142-hub-today-after';
// Merged main just before t1: the lobby still shows「今日一局 <game>」,
// 「战绩册 →」and no achievements-wall entry. Commit 81b6b8de is the last main
// commit before #1182/#1183, so its product tree is the pre-t1 baseline.
const BEFORE_COMMIT = '81b6b8de0ff30fb805a50f885780825585093b62';
// The t1 merged main (#1182 plus the #1183 test fix). Evidence is added on top;
// the evidence commit has the same product tree, so the digest stays stable.
const PINNED_AFTER_COMMIT = '99705e5d572d5a84dc06e49f9b91478043a805b0';
// Aggregate digests of each pinned product tree (src/, index.html, package
// files, vite config, public/, plus the controlled scripts/ build inputs;
// test files excluded). They stop a stale `.plan` extraction from being built
// under a new commit.
const BEFORE_TREE_SHA256 =
  '5b906c23b272810f0cc64d552f2d58db22c2710c9a39335220110e7dc29e8ae3';
const AFTER_TREE_SHA256 =
  '085b7c0630cd1af64776b81a6d82894c1b9536ec9eafaa0ec684f77ee90f5c51';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 151;
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const DAILY_DATE_KEY = '2026-12-12';
const DAILY_GAME_ID = 'breakout';
const DAILY_GAME_TITLE = '打砖块';
const SETTLE_MS = 300;
const HERO_TIMEOUT_MS = 20_000;
const MIN_TOUCH_HEIGHT = 44;
const STORAGE_NAMESPACE = 'playground:v1';
const REPORT_RECORD_COUNT = 3;
const ACHIEVEMENT_UNLOCKED = 3;
const ACHIEVEMENT_TOTAL = 18;
const VIEWPORTS = Object.freeze([
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
]);
const PHASES = Object.freeze(['before', 'after']);
const STATES = Object.freeze([
  { id: 'unplayed', label: '今日未打', dailyPlayed: false },
  { id: 'played', label: '今日已打', dailyPlayed: true },
]);

/** One saved report card, matching the shared `ReportCard` contract. */
function reportCard(gameId, gameTitle, primaryNumber, secondaryNumbers, timeLabel, accent) {
  return { gameId, gameTitle, primaryNumber, secondaryNumbers, timeLabel, accent, result: 'won' };
}

// Fixed storage presets shared by both phases. The only per-state difference is
// today's `daily.history`: the "played" state writes one valid check-in for the
// fixed clock's date; the "unplayed" state omits the key. The report history and
// achievement progress stay byte-identical in both states, so the state pair
// differs only by today's status.
const REPORT_HISTORY_PRESET = JSON.stringify({
  version: 1,
  entries: [
    {
      at: Date.parse('2026-12-12T11:30:00Z'),
      card: reportCard('2048', '2048', 2048, [16, 8], '2026-12-12 11:30', '#fbbf24'),
    },
    {
      at: Date.parse('2026-12-12T10:10:00Z'),
      card: reportCard('snake', '贪食蛇', 12, [3], '2026-12-12 10:10', '#a3e635'),
    },
    {
      at: Date.parse('2026-12-11T21:00:00Z'),
      card: reportCard('tetris', '俄罗斯方块', 9, [4], '2026-12-11 21:00', '#c084fc'),
    },
  ],
});
const ACHIEVEMENT_PRESET = JSON.stringify({
  version: 1,
  plays: {
    snake: 1,
    tetris: 1,
    '2048': 1,
    breakout: 0,
    minesweeper: 0,
    'zhen-sha': 0,
  },
  dailyDays: 1,
});
const DAILY_PRESET = JSON.stringify({
  version: 1,
  entries: [
    {
      date: DAILY_DATE_KEY,
      game: DAILY_GAME_ID,
      card: reportCard('breakout', '打砖块', 320, [5], '2026-12-12 12:00', '#22d3ee'),
    },
  ],
});
const STORAGE_KEYS = Object.freeze({
  daily: `${STORAGE_NAMESPACE}:daily.history`,
  report: `${STORAGE_NAMESPACE}:report.history`,
  achievement: `${STORAGE_NAMESPACE}:achievement.progress`,
});

// The four anchors share one secondary row under the featured card. The
// achievements entry is the t1 addition; the others keep their pre-t1 hrefs.
const ENTRY_TARGETS = Object.freeze([
  {
    key: 'daily',
    testId: 'enter-daily',
    href: '#/daily',
    beforeText: `今日一局 ${DAILY_GAME_TITLE}`,
    afterText: {
      unplayed: `今日一局 · 未打 ${DAILY_GAME_TITLE}`,
      played: `今日一局 · 已打 ${DAILY_GAME_TITLE}`,
    },
  },
  {
    key: 'records',
    testId: 'enter-records',
    href: '#/records',
    beforeText: '战绩册 →',
    afterText: { unplayed: `战绩册 · ${REPORT_RECORD_COUNT} 条` },
  },
  {
    key: 'achievements',
    testId: 'enter-achievements',
    href: '#/achievements',
    beforeText: null,
    afterText: { unplayed: `成就墙 · ${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}` },
  },
  {
    key: 'ghosts',
    testId: 'enter-ghosts',
    href: '#/ghosts',
    beforeText: '幽灵墙 →',
    afterText: { unplayed: '幽灵墙 →' },
  },
]);
const ARGS = process.argv.slice(2);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const AFTER_COMMIT_PREFETCH = parseFlagValue(ARGS, '--after-commit');

/** Reject every After commit except the literal t1 merged-main pin. */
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
  // commit) needs the product trees; a pure declaration query must not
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
 * well over the default 1 MiB maxBuffer, and an in-memory pipe can silently
 * fail with ENOBUFS. The temporary archive is removed on every path.
 */
function expandArchive(commit, root) {
  mkdirSync(root, { recursive: true });
  const archivePath = join(root, `.plan-1142-hub-today-${process.pid}.tar`);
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

  const hub = readSource(root, 'src/app/hub.ts');
  const app = readSource(root, 'src/app/app.ts');
  check(
    hub.includes('renderSecondaryEntries'),
    `${phase}: ${displayRoot(root)} is missing the shared secondary-entries row.`,
  );

  if (phase === 'before') {
    for (const marker of [
      '今日一局 <small>',
      '战绩册 <span aria-hidden="true">',
      'data-testid="enter-daily"',
      'data-testid="enter-records"',
      'data-testid="enter-ghosts"',
    ]) {
      check(
        hub.includes(marker),
        `before: ${displayRoot(root)} is missing the pre-t1 lobby marker ` +
          `${JSON.stringify(marker)}; it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
      );
    }
    for (const retired of [
      '成就墙',
      'enter-achievements',
      'HubTodaySummary',
      '今日一局 ·',
      '战绩册 ·',
    ]) {
      check(
        !hub.includes(retired),
        `before: ${displayRoot(root)} already carries the t1 marker ` +
          `${JSON.stringify(retired)}; it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
      );
    }
    check(
      !app.includes('new DailyRecords(this.storage).find(todayKey)'),
      `before: ${displayRoot(root)} already reads today's check-in; ` +
        `it is not ${BEFORE_COMMIT.slice(0, 8)}.`,
    );
  } else {
    for (const marker of [
      "const status = played ? '已打' : '未打';",
      '今日一局 · ${status}',
      '战绩册 · ${formatCount(recordCount)} 条',
      '成就墙 · ${formatCount(',
      'data-testid="enter-achievements"',
      'achievementsHref()',
    ]) {
      check(
        hub.includes(marker),
        `after: ${displayRoot(root)} is missing the t1 lobby marker ` +
          `${JSON.stringify(marker)}; it is not ${AFTER_COMMIT.slice(0, 8)}.`,
      );
    }
    for (const marker of [
      'new DailyRecords(this.storage).find(todayKey)',
      'new ReportHistory(this.storage).list().length',
    ]) {
      check(
        app.includes(marker),
        `after: ${displayRoot(root)} is missing the shell storage read ` +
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
 * Seed the fixed local-storage preset before the app's modules run.
 *
 * A fresh browser context starts empty, but the script clears every namespaced
 * key first so a retry cannot inherit a previous state. The played preset adds
 * today's `daily.history`; the unplayed preset omits it. The report history and
 * achievement progress are byte-identical in both states.
 */
async function installStoragePreset(context, state) {
  const daily = state.dailyPlayed ? DAILY_PRESET : null;
  await context.addInitScript(
    ({ namespace, report, achievement, daily: dailyRaw }) => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(`${namespace}:`)) {
          localStorage.removeItem(key);
        }
      }
      localStorage.setItem(`${namespace}:report.history`, report);
      localStorage.setItem(`${namespace}:achievement.progress`, achievement);
      if (dailyRaw !== null) {
        localStorage.setItem(`${namespace}:daily.history`, dailyRaw);
      }
    },
    {
      namespace: STORAGE_NAMESPACE,
      report: REPORT_HISTORY_PRESET,
      achievement: ACHIEVEMENT_PRESET,
      daily,
    },
  );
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

/** True when one measured rectangle is fully inside the viewport. */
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

/** The single readiness sequence every screenshot shares. */
async function waitForLobby(page) {
  await page.locator('#hero-title').waitFor({
    state: 'visible',
    timeout: HERO_TIMEOUT_MS,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

/**
 * Bring the changed secondary-entries row fully into view.
 *
 * Both viewports and both phases use the same anchor: the row under the
 * featured card. On 1440x1000 the row is already inside the first screen, so
 * the capture stays at scroll 0; on 320x640 the hero copy and primary CTA come
 * first, so the row is scrolled into view before the screenshot. The row, not
 * a deep tail section, is the scene under test.
 */
async function scrollRowIntoView(page) {
  await page.locator('.hero-secondary-entries').scrollIntoViewIfNeeded();
  await page.waitForTimeout(SETTLE_MS);
}

/**
 * Read the lobby state once the route has settled.
 *
 * All measurements are taken after the secondary row was centred. Every entry
 * reports its tag, href, whitespace-collapsed text, box and height, so the
 * capture assertions and the committed report agree on the DOM they saw.
 */
function readLobbyState(page) {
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
    const text = (element) =>
      element === null ? '' : (element.textContent ?? '').replace(/\s+/g, ' ').trim();
    const entry = (selector) => {
      const element = document.querySelector(selector);
      if (element === null) {
        return null;
      }
      return {
        testId: element.getAttribute('data-testid'),
        tag: element.tagName,
        href: element.getAttribute('href'),
        text: text(element),
        rect: box(element),
        height: box(element)?.height ?? 0,
      };
    };
    const row = document.querySelector('.hero-secondary-entries');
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
      h1Count: document.querySelectorAll('h1').length,
      h1Text: text(document.querySelector('h1')),
      row: row === null ? null : { rect: box(row), childCount: row.children.length },
      entries: {
        daily: entry('[data-testid="enter-daily"]'),
        records: entry('[data-testid="enter-records"]'),
        achievements: entry('[data-testid="enter-achievements"]'),
        ghosts: entry('[data-testid="enter-ghosts"]'),
      },
      dailyGameTitle: text(
        document.querySelector('[data-testid="enter-daily"] small'),
      ),
      scrollY: window.scrollY,
      scrollWidth: pageWidth,
      clientWidth: viewWidth,
      network: { ...window.__captureNetwork },
    };
  });
}

function expectedEntryText(target, phase, stateId) {
  if (phase === 'before') {
    return target.beforeText;
  }
  return target.afterText[stateId] ?? target.afterText.unplayed ?? target.beforeText;
}

function captureOrigin(phase) {
  return `http://127.0.0.1:${phase === 'before' ? BEFORE_PORT : AFTER_PORT}`;
}

async function capturePhase(page, phase, state, viewport, screenshotPath) {
  const assertions = [];
  const record = (name, value) => {
    assertions.push({ name, value });
  };
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const location = message.location();
      consoleErrors.push(
        `${message.text()} @ ${location.url ?? 'unknown'}:${location.lineNumber ?? 0}`,
      );
    }
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.clock.install({ time: new Date(FIXED_CLOCK) });
  await page.goto(`${captureOrigin(phase)}/#/`, {
    waitUntil: 'networkidle',
    timeout: 30_000,
  });
  await waitForLobby(page);
  // `install` seeds fake timers before the app runs; `setFixedTime` pins Date
  // for the screenshot while timers (and the settle wait) keep running.
  await page.clock.setFixedTime(new Date(FIXED_CLOCK));
  await scrollRowIntoView(page);
  const snapshot = await readLobbyState(page);

  check(
    snapshot.hash === '#/',
    `${phase} ${state.id} ${viewport.label}: hash is ${JSON.stringify(snapshot.hash)}, not #/`,
  );
  check(
    snapshot.title === 'Playground Arcade · 六款游戏，打开就玩',
    `${phase} ${state.id} ${viewport.label}: document title is ` +
      `${JSON.stringify(snapshot.title)}`,
  );
  check(
    snapshot.h1Count === 1,
    `${phase} ${state.id} ${viewport.label}: expected exactly one h1, got ` +
      `${snapshot.h1Count}`,
  );
  check(
    pageErrors.length === 0,
    `${phase} ${state.id} ${viewport.label}: page errors ${pageErrors.join(' | ')}`,
  );
  check(
    consoleErrors.length === 0,
    `${phase} ${state.id} ${viewport.label}: console errors ` +
      `${consoleErrors.join(' | ')}`,
  );
  check(
    snapshot.network.fetch === 0 &&
      snapshot.network.xhr === 0 &&
      snapshot.network.websocket === 0,
    `${phase} ${state.id} ${viewport.label}: unexpected network calls ` +
      `fetch=${snapshot.network.fetch} xhr=${snapshot.network.xhr} ` +
      `websocket=${snapshot.network.websocket}`,
  );
  check(
    snapshot.scrollWidth <= snapshot.clientWidth + 1,
    `${phase} ${state.id} ${viewport.label}: horizontal scroll ` +
      `${snapshot.scrollWidth} > ${snapshot.clientWidth}`,
  );
  check(
    snapshot.row !== null,
    `${phase} ${state.id} ${viewport.label}: the secondary-entries row is missing`,
  );
  check(
    snapshot.row?.childCount === (phase === 'before' ? 3 : 4),
    `${phase} ${state.id} ${viewport.label}: the secondary row has ` +
      `${snapshot.row?.childCount} children`,
  );
  check(
    rectFullyInViewport(snapshot.row?.rect ?? null, viewport),
    `${phase} ${state.id} ${viewport.label}: the secondary row is not fully in ` +
      `the viewport (${JSON.stringify(snapshot.row?.rect)})`,
  );
  record('no console errors', true);
  record('no page errors', true);
  record(
    'zero fetch/XHR/WebSocket',
    `fetch=${snapshot.network.fetch}, xhr=${snapshot.network.xhr}, ` +
      `websocket=${snapshot.network.websocket}`,
  );
  record('no horizontal scroll', `${snapshot.scrollWidth} <= ${snapshot.clientWidth} + 1`);
  record('one h1', snapshot.h1Count);
  record('document title', snapshot.title);
  record(
    'secondary row',
    `${snapshot.row?.childCount ?? 0} entries at ` +
      `${JSON.stringify(snapshot.row?.rect)}`,
  );

  for (const target of ENTRY_TARGETS) {
    const expected = expectedEntryText(target, phase, state.id);
    const actual = snapshot.entries[target.key];
    if (expected === null) {
      check(
        actual === null,
        `${phase} ${state.id} ${viewport.label}: ${target.key} entry exists ` +
          `before t1 (${JSON.stringify(actual)})`,
      );
      record(`${target.key} entry absent`, true);
      continue;
    }
    check(
      actual !== null,
      `${phase} ${state.id} ${viewport.label}: the ${target.key} entry is missing`,
    );
    check(
      actual?.tag === 'A',
      `${phase} ${state.id} ${viewport.label}: the ${target.key} entry is not an anchor`,
    );
    check(
      actual?.href === target.href,
      `${phase} ${state.id} ${viewport.label}: ${target.key} href is ` +
        `${JSON.stringify(actual?.href)}, not ${JSON.stringify(target.href)}`,
    );
    check(
      actual?.text === expected,
      `${phase} ${state.id} ${viewport.label}: ${target.key} text is ` +
        `${JSON.stringify(actual?.text)}, not ${JSON.stringify(expected)}`,
    );
    check(
      (actual?.height ?? 0) >= MIN_TOUCH_HEIGHT,
      `${phase} ${state.id} ${viewport.label}: ${target.key} is only ` +
        `${actual?.height}px tall`,
    );
    check(
      rectFullyInViewport(actual?.rect ?? null, viewport),
      `${phase} ${state.id} ${viewport.label}: ${target.key} is not fully in ` +
        `the viewport (${JSON.stringify(actual?.rect)})`,
    );
    record(`${target.key} href`, String(actual?.href));
    record(`${target.key} text`, String(actual?.text));
    record(`${target.key} touch height`, `${actual?.height} >= ${MIN_TOUCH_HEIGHT}`);
    record(`${target.key} rect`, JSON.stringify(actual?.rect));
  }

  check(
    snapshot.dailyGameTitle === DAILY_GAME_TITLE,
    `${phase} ${state.id} ${viewport.label}: daily game is ` +
      `${JSON.stringify(snapshot.dailyGameTitle)}, not ${JSON.stringify(DAILY_GAME_TITLE)}`,
  );
  record('daily game title', snapshot.dailyGameTitle);

  const buffer = await page.screenshot({
    path: screenshotPath,
    type: 'png',
    animations: 'disabled',
    caret: 'hide',
  });
  const png = pngSize(buffer);
  check(
    png.width === viewport.width && png.height === viewport.height,
    `${phase} ${state.id} ${viewport.label}: PNG is ${png.width}x${png.height}`,
  );
  record('PNG dimensions', `${png.width}x${png.height}`);

  check(
    pageErrors.length === 0,
    `${phase} ${state.id} ${viewport.label}: page errors after screenshot ` +
      `${pageErrors.join(' | ')}`,
  );
  check(
    consoleErrors.length === 0,
    `${phase} ${state.id} ${viewport.label}: console errors after screenshot ` +
      `${consoleErrors.join(' | ')}`,
  );
  const consoleErrorsAtLoad = [...consoleErrors];
  const pageErrorsAtLoad = [...pageErrors];

  const probe = await runProbeSelfCheck(page);
  check(
    probe.delta.fetch >= 1 && probe.delta.xhr >= 1 && probe.delta.websocket >= 1,
    `${phase} ${state.id} ${viewport.label}: the network probe never fired ` +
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
    state: state.id,
    stateLabel: state.label,
    viewport: viewport.label,
    sha256: sha256(buffer),
    png,
    scrollAnchor: '.hero-secondary-entries (fully in view)',
    assertions,
    dom: {
      hash: snapshot.hash,
      title: snapshot.title,
      h1Count: snapshot.h1Count,
      h1Text: snapshot.h1Text,
      row: snapshot.row,
      entries: snapshot.entries,
      dailyGameTitle: snapshot.dailyGameTitle,
      scrollY: snapshot.scrollY,
      scrollWidth: snapshot.scrollWidth,
      clientWidth: snapshot.clientWidth,
      consoleErrors: consoleErrorsAtLoad,
      pageErrors: pageErrorsAtLoad,
      network: snapshot.network,
      probeSelfCheck: probe.delta,
    },
  };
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

    for (const phase of PHASES) {
      for (const state of STATES) {
        for (const viewport of VIEWPORTS) {
          const context = await browser.newContext(contextOptions(viewport));
          try {
            await installStoragePreset(context, state);
            await installNetworkProbe(context);
            const page = await context.newPage();
            const name = `${phase}-${state.id}-${viewport.label}.png`;
            const screenshotPath = join(evidenceDir, name);
            const partialPath = `${screenshotPath}.tmp`;
            temporary.push(partialPath);
            const capture = await capturePhase(
              page,
              phase,
              state,
              viewport,
              partialPath,
            );
            pendingScreenshots.push({ partialPath, finalPath: screenshotPath });
            captures.push(capture);
          } finally {
            await context.close();
          }
        }
      }
    }

    // Publish the screenshots only after every phase, state and viewport
    // passed. A failed assertion therefore leaves the previously committed PNGs
    // and report untouched instead of mixing old and new evidence.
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
      issue: 1142,
      scene: '#/ (lobby hero secondary-entries row)',
      beforeCommit: BEFORE_COMMIT,
      afterCommit: AFTER_COMMIT,
      beforeProductTreeSha256: BEFORE_TREE_SHA256,
      afterProductTreeSha256: AFTER_TREE_SHA256,
      beforeProductFileCount: BEFORE_FILE_COUNT,
      afterProductFileCount: AFTER_FILE_COUNT,
      fixedClock: FIXED_CLOCK,
      dailyDateKey: DAILY_DATE_KEY,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      captureTarget: CAPTURE_TARGET_IDS.DESKTOP,
      deviceScaleFactor: 1,
      previewPorts: { before: BEFORE_PORT, after: AFTER_PORT },
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      environment: fingerprint,
      scrollAnchor: '.hero-secondary-entries (fully in view)',
      waitCondition:
        'networkidle -> #hero-title visible -> document.fonts.ready -> ' +
        '.hero-secondary-entries fully in view -> 300ms settle',
      storagePreset: {
        namespace: STORAGE_NAMESPACE,
        reportHistory: REPORT_HISTORY_PRESET,
        achievementProgress: ACHIEVEMENT_PRESET,
        dailyPlayed: DAILY_PRESET,
        reportRecordCount: REPORT_RECORD_COUNT,
        achievementUnlocked: ACHIEVEMENT_UNLOCKED,
        achievementTotal: ACHIEVEMENT_TOTAL,
        unplayedKeys: [STORAGE_KEYS.report, STORAGE_KEYS.achievement],
        playedKeys: [STORAGE_KEYS.report, STORAGE_KEYS.achievement, STORAGE_KEYS.daily],
        dailyDateKey: DAILY_DATE_KEY,
        dailyGameId: DAILY_GAME_ID,
      },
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
