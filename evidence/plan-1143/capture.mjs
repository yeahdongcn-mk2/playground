#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1143 (work0-t1): the merged new lobby and
 * the final close-out merge (documentation, docs-guard tests and generated
 * counts; no product change).
 *
 * The evidence covers two comparisons with one shared scene:
 *
 * - Lane A ("the new lobby"): Before is `59376313`, the pre-change `origin/main`
 *   with the old "一块画布，无限种玩法。" hero, the framework / quick-start tail
 *   sections, the placeholder card, two secondary entries and no `#/about`
 *   entry. After is `14b7a094`, the merged new lobby with the arcade-hall hero,
 *   four secondary entries, the `#/about` entry and no framework / quick-start
 *   tail.
 * - Lane B ("the close-out merge"): Before is the same `14b7a094` capture;
 *   After is `bbcd28b5`, which merged the t1/t2 documentation, two docs-guard
 *   test files and the generated test counts; none of them are in the product
 *   tree. Both commits have the same product tree, so the two PNGs are expected
 *   to be byte-identical.
 *
 * All three PNGs are captured once each in the same fixed Playwright container,
 * with the same route (`#/`), viewport (1440x1000 at DPR 1), dark colour scheme,
 * `reducedMotion: reduce`, `locale: zh-CN`, UTC and fixed clock, and the same
 * `networkidle -> #hero-title visible -> document.fonts.ready -> 300ms` settle.
 * Every capture is a viewport screenshot of the first screen (`scrollY = 0`),
 * so the pair differs only by the product build. The `14b7a094` image is
 * captured exactly once and used as both Lane A's After and Lane B's Before;
 * Lane B's After is a second real capture from the merged tree and is asserted
 * to be byte-identical to it, not copied by hand.
 *
 * Both fixed trees are expanded with `git archive` on the host and validated
 * with `computeProductTreeDigest` before `vite build`, so a stale `.plan`
 * extraction, a wrong commit or a drifted product input fails before any PNG is
 * written. A failed assertion never leaves a half-written image or report: the
 * PNGs are staged as `.tmp` files, published only after every capture passed,
 * and the report is written last.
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
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1143/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1143';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4376;
const OLD_LOBBY_ROOT = '.plan/plan-1143-old-lobby';
const AT_DOCS_MERGE_ROOT = '.plan/plan-1143-at-docs-merge';
const AFTER_DOCS_MERGE_ROOT = '.plan/plan-1143-after-docs-merge';
// The merged main right before the new-lobby work; its product tree is the
// old lobby baseline (145 files, digest 69c97cca…).
const OLD_LOBBY_COMMIT = '59376313063010e9e4821390f01bded171542ccb';
// The merged main that contains #1140 / #1141 / #1142 / #1134 and t1/t2's
// documentation. Captured once and shared by Lane A (After) and Lane B
// (Before).
const AT_DOCS_MERGE_COMMIT = '14b7a094b234a8dbe73a02384802642cd8ad92af';
// The final close-out merge (docs, docs-guard tests and generated test counts;
// none of them are in the product tree); its product tree is identical to
// AT_DOCS_MERGE_COMMIT.
const PINNED_AFTER_COMMIT = 'bbcd28b530122c02a23b81442f4a054bab55e487';

// Product-tree provenance. `src/`, `index.html`, package files, tsconfig, the
// Vite config, root `.env*` and `public/` are covered; test files are excluded.
const OLD_LOBBY_TREE_SHA256 =
  '69c97ccaff3cb54801c23b875358c4da63bcc756dd3580df2951d0f58f9555e0';
const NEW_LOBBY_TREE_SHA256 =
  '25ede3b484501004b534b6d50d2eeb653929fb93e5927f1df1f1a48eedc6ee54';
const OLD_LOBBY_FILE_COUNT = 145;
const NEW_LOBBY_FILE_COUNT = 147;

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
const VIEWPORT = Object.freeze({
  label: '1440x1000',
  width: 1440,
  height: 1000,
});
const OLD_TITLE = 'Playground Arcade · 共享游戏框架与六款游戏';
const NEW_TITLE = 'Playground Arcade · 六款游戏，打开就玩';
const SCROLL_ANCHOR = 'first screen (scrollY = 0)';
const WAIT_CONDITION =
  'networkidle -> #hero-title visible -> document.fonts.ready -> 300ms settle';

/** One secondary entry of the new lobby's shared row. */
const SECONDARY_ENTRIES = Object.freeze([
  {
    key: 'daily',
    testId: 'enter-daily',
    href: '#/daily',
    text: `今日一局 · 已打 ${DAILY_GAME_TITLE}`,
  },
  {
    key: 'records',
    testId: 'enter-records',
    href: '#/records',
    text: `战绩册 · ${REPORT_RECORD_COUNT} 条`,
  },
  {
    key: 'achievements',
    testId: 'enter-achievements',
    href: '#/achievements',
    text: `成就墙 · ${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}`,
  },
  {
    key: 'ghosts',
    testId: 'enter-ghosts',
    href: '#/ghosts',
    text: '幽灵墙 →',
  },
]);

/** The six grid game cards in registry order (zhen-sha is the featured card). */
const GRID_CARDS = Object.freeze([
  { id: 'snake', href: '#/games/snake' },
  { id: 'tetris', href: '#/games/tetris' },
  { id: '2048', href: '#/games/2048' },
  { id: 'breakout', href: '#/games/breakout' },
  { id: 'minesweeper', href: '#/games/minesweeper' },
  { id: 'blank', href: '#/games/blank' },
]);

/** One saved report card, matching the shared `ReportCard` contract. */
function reportCard(gameId, gameTitle, primaryNumber, secondaryNumbers, timeLabel, accent) {
  return { gameId, gameTitle, primaryNumber, secondaryNumbers, timeLabel, accent, result: 'won' };
}

// Fixed storage presets. The lobby scene is captured in the "today played",
// "3 saved records" and "3/18 achievements" state, and seeds one valid ghost
// ledger entry so the conditional local-ghost block is present. The old lobby
// ignores the today status but still reads the record history and ghost ledger.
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
const GHOST_RUN = {
  version: 1,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'block', tick: 360 },
    { action: 'block', tick: 540 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 3 },
};
const GHOST_PRESET = JSON.stringify({
  version: 1,
  entries: [{ game: 'zhen-sha', at: Date.parse('2026-12-12T11:40:00Z'), run: GHOST_RUN }],
});
const GHOST_EXPECTED = Object.freeze({
  result: 'won',
  resultText: '胜利',
  durationText: '用时 4.76 秒',
});
const STORAGE_KEYS = Object.freeze({
  daily: `${STORAGE_NAMESPACE}:daily.history`,
  report: `${STORAGE_NAMESPACE}:report.history`,
  achievement: `${STORAGE_NAMESPACE}:achievement.progress`,
  ghost: `${STORAGE_NAMESPACE}:ghost.history`,
});

const ARGS = process.argv.slice(2);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const AFTER_COMMIT_PREFETCH = parseFlagValue(ARGS, '--after-commit');

/** Reject every After commit except the literal merged close-out pin. */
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
 * The container entry runs the script once on the host with
 * `--print-capture-targets` before it starts Docker; preparing there makes the
 * documented `npm run screenshots:container -- ...` command work from a clean
 * worktree. The container cannot run git against a linked worktree's `.git`,
 * and the real capture still fails readably when this best-effort preparation
 * could not run.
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
  // preflight. Only a real capture (one that names the After commit) needs the
  // product trees; a pure declaration query must not materialise them.
  if (AFTER_COMMIT_PREFETCH !== null) {
    assertPinnedAfterCommit(AFTER_COMMIT_PREFETCH);
    prepareTreeIfMissing(OLD_LOBBY_COMMIT, join(REPO_ROOT, OLD_LOBBY_ROOT));
    prepareTreeIfMissing(AT_DOCS_MERGE_COMMIT, join(REPO_ROOT, AT_DOCS_MERGE_ROOT));
    prepareTreeIfMissing(PINNED_AFTER_COMMIT, join(REPO_ROOT, AFTER_DOCS_MERGE_ROOT));
  }
  printCaptureTargets(SCRIPT_NAME, [CAPTURE_TARGET_IDS.DESKTOP], DEFAULT_PREVIEW_PORT);
}

const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const OLD_LOBBY_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const AT_DOCS_MERGE_PORT = OLD_LOBBY_PORT + 1;
const AFTER_DOCS_MERGE_PORT = OLD_LOBBY_PORT + 2;
if (AFTER_DOCS_MERGE_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${OLD_LOBBY_PORT} leaves no free port for the three previews; ` +
      `use ${DEFAULT_PREVIEW_PORT} or a base port at most 65533.`,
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
 * `git archive` writes a temporary tar inside the target root and extracts it,
 * instead of buffering the archive in `execFileSync`: the product tree is well
 * over the default 1 MiB maxBuffer, and an in-memory pipe can silently fail
 * with ENOBUFS. The temporary archive is removed on every path.
 */
function expandArchive(commit, root) {
  mkdirSync(root, { recursive: true });
  const archivePath = join(root, `.plan-1143-${process.pid}.tar`);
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
function prepareRoot(root, laneId) {
  const isOldLobby = laneId === 'old-lobby';
  const commit = isOldLobby
    ? OLD_LOBBY_COMMIT
    : laneId === 'at-docs-merge'
      ? AT_DOCS_MERGE_COMMIT
      : AFTER_COMMIT;
  if (!existsSync(join(root, 'package.json'))) {
    expandArchive(commit, root);
  }
  check(
    existsSync(join(root, 'package.json')),
    `${displayRoot(root)} is missing. Prepare it first with ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );

  const expectedTree = isOldLobby ? OLD_LOBBY_TREE_SHA256 : NEW_LOBBY_TREE_SHA256;
  const expectedCount = isOldLobby ? OLD_LOBBY_FILE_COUNT : NEW_LOBBY_FILE_COUNT;
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === expectedCount,
    `${laneId}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${actualCount} files) != expected ${expectedTree} (${expectedCount} files); ` +
      `remove the stale tree and re-extract ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}".`,
  );

  const hub = readSource(root, 'src/app/hub.ts');
  const app = readSource(root, 'src/app/app.ts');

  if (isOldLobby) {
    for (const marker of [
      '一块画布，',
      '看看框架能力',
      'SHARED GAME SHELL',
      '共享框架做了什么',
      '三步跑起来',
      'game-card--placeholder',
      'renderSecondaryEntries(games, now)',
    ]) {
      check(
        hub.includes(marker),
        `old-lobby: ${displayRoot(root)} is missing the pre-change lobby marker ` +
          `${JSON.stringify(marker)}; it is not ${OLD_LOBBY_COMMIT.slice(0, 8)}.`,
      );
    }
    for (const retired of [
      'hero-secondary-entries',
      'enter-about',
      'enter-achievements',
      'enter-ghosts',
      'ARCADE OPEN',
      '街机厅开场，',
    ]) {
      check(
        !hub.includes(retired),
        `old-lobby: ${displayRoot(root)} already carries the new-lobby marker ` +
          `${JSON.stringify(retired)}; it is not ${OLD_LOBBY_COMMIT.slice(0, 8)}.`,
      );
    }
    check(
      app.includes(`'${OLD_TITLE}'`),
      `old-lobby: ${displayRoot(root)} does not carry the old document title ` +
        `${JSON.stringify(OLD_TITLE)}.`,
    );
  } else {
    for (const marker of [
      '街机厅开场，',
      'ARCADE OPEN',
      'hero-secondary-entries',
      'enter-about',
      'enter-achievements',
      'hub-ghost',
      'HubTodaySummary',
    ]) {
      check(
        hub.includes(marker),
        `${laneId}: ${displayRoot(root)} is missing the merged new-lobby marker ` +
          `${JSON.stringify(marker)}; it is not ${commit.slice(0, 8)}.`,
      );
    }
    for (const retired of [
      '一块画布，',
      '看看框架能力',
      '共享框架做了什么',
      '三步跑起来',
      'game-card--placeholder',
    ]) {
      check(
        !hub.includes(retired),
        `${laneId}: ${displayRoot(root)} still carries the old-lobby marker ` +
          `${JSON.stringify(retired)}; it is not ${commit.slice(0, 8)}.`,
      );
    }
    check(
      app.includes(`'${NEW_TITLE}'`),
      `${laneId}: ${displayRoot(root)} does not carry the new document title ` +
        `${JSON.stringify(NEW_TITLE)}.`,
    );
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
  if (child === null || child.exitCode !== null || child.signalCode !== null) {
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

function contextOptions() {
  return {
    viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezoneId: 'UTC',
  };
}

/**
 * Seed the fixed local-storage presets before the app's modules run.
 *
 * A fresh browser context starts empty, but the script clears every namespaced
 * key first so a retry cannot inherit a previous state. All three captures use
 * the same preset: today played, three saved reports, 3/18 achievements and one
 * valid local ghost ledger entry.
 */
async function installStoragePreset(context) {
  await context.addInitScript(
    ({ namespace, report, achievement, daily, ghost }) => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(`${namespace}:`)) {
          localStorage.removeItem(key);
        }
      }
      localStorage.setItem(`${namespace}:report.history`, report);
      localStorage.setItem(`${namespace}:achievement.progress`, achievement);
      localStorage.setItem(`${namespace}:daily.history`, daily);
      localStorage.setItem(`${namespace}:ghost.history`, ghost);
    },
    {
      namespace: STORAGE_NAMESPACE,
      report: REPORT_HISTORY_PRESET,
      achievement: ACHIEVEMENT_PRESET,
      daily: DAILY_PRESET,
      ghost: GHOST_PRESET,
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
function rectFullyInViewport(rect) {
  return (
    rect !== null &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= VIEWPORT.width + 1 &&
    rect.y + rect.height <= VIEWPORT.height + 1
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
 * Read the settled lobby DOM once the route has rendered.
 *
 * Every credential the report records is measured here: the document title,
 * the unique primary CTA, the secondary entries (count, href, text, height and
 * rectangle), the `#/about` entry, the featured card, the six grid cards, the
 * conditional local-ghost block, the retired old-lobby sections and the
 * first-screen layout state. Assertions below and the committed report
 * therefore agree on the DOM they saw.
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
      const rect = box(element);
      return {
        testId: element.getAttribute('data-testid'),
        tag: element.tagName,
        href: element.getAttribute('href'),
        text: text(element),
        rect,
        height: rect?.height ?? 0,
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
    const heroActions = Array.from(document.querySelectorAll('.hero-actions > *')).map(
      (element) => ({
        testId: element.getAttribute('data-testid'),
        tag: element.tagName,
        href: element.getAttribute('href'),
        action: element.getAttribute('data-action'),
        text: text(element),
      }),
    );
    const gridCards = Array.from(
      document.querySelectorAll('#games .game-grid .game-card:not(.game-card--placeholder)'),
    ).map((element) => ({
      testId: element.getAttribute('data-testid'),
      href: element.getAttribute('href'),
      text: text(element),
    }));
    const featured = document.querySelector('.game-card--feature');
    const about = entry('[data-testid="enter-about"]');
    const hubGhost = document.querySelector('[data-testid="hub-ghost"]');
    return {
      hash: window.location.hash,
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      h1Text: text(document.querySelector('h1')),
      eyebrow: text(document.querySelector('.eyebrow')),
      heroActions,
      primaryCtaCount: document.querySelectorAll('.hero-actions .button--primary').length,
      primaryCta: entry('[data-testid="enter-zhen-sha"]'),
      heroMadeHref: document.querySelector('.hero-made a')?.getAttribute('href') ?? null,
      heroStats: document.querySelector('.hero-stats') !== null,
      secondaryRow: row === null ? null : { childCount: row.children.length },
      entries: {
        daily: entry('[data-testid="enter-daily"]'),
        records: entry('[data-testid="enter-records"]'),
        achievements: entry('[data-testid="enter-achievements"]'),
        ghosts: entry('[data-testid="enter-ghosts"]'),
      },
      about,
      featured: featured === null
        ? null
        : {
            testId: featured.getAttribute('data-testid'),
            href: featured.getAttribute('href'),
          },
      gridCards,
      placeholderCard: document.querySelector('.game-card--placeholder') !== null,
      featuresSection: document.querySelector('#features') !== null,
      startSection: document.querySelector('#start') !== null,
      hubGhost: hubGhost === null
        ? null
        : {
            result: hubGhost.getAttribute('data-result'),
            resultText: text(
              hubGhost.querySelector('[data-testid="hub-ghost-result"]'),
            ),
            durationText: text(
              hubGhost.querySelector('[data-testid="hub-ghost-duration"]'),
            ),
            replayHref:
              hubGhost
                .querySelector('[data-testid="hub-ghost-replay"]')
                ?.getAttribute('href') ?? null,
            rect: box(hubGhost),
          },
      scrollY: window.scrollY,
      scrollWidth: pageWidth,
      clientWidth: viewWidth,
      network: { ...window.__captureNetwork },
    };
  });
}

/** The expected lane markers for one capture. */
function laneConfig(laneId) {
  if (laneId === 'old-lobby') {
    return {
      laneId,
      fileName: 'before-old-lobby-1440x1000.png',
      label: 'A before · 旧大厅',
      commit: OLD_LOBBY_COMMIT,
      treeSha256: OLD_LOBBY_TREE_SHA256,
      fileCount: OLD_LOBBY_FILE_COUNT,
      title: OLD_TITLE,
      laneRoles: ['A.before'],
      port: OLD_LOBBY_PORT,
      root: OLD_LOBBY_ROOT,
    };
  }
  if (laneId === 'at-docs-merge') {
    return {
      laneId,
      fileName: 'at-docs-merge-1440x1000.png',
      label: 'A after / B before · 新大厅（14b7a094）',
      commit: AT_DOCS_MERGE_COMMIT,
      treeSha256: NEW_LOBBY_TREE_SHA256,
      fileCount: NEW_LOBBY_FILE_COUNT,
      title: NEW_TITLE,
      laneRoles: ['A.after', 'B.before'],
      port: AT_DOCS_MERGE_PORT,
      root: AT_DOCS_MERGE_ROOT,
    };
  }
  return {
    laneId,
    fileName: 'after-docs-merge-1440x1000.png',
    label: 'B after · 收口合并（bbcd28b5）',
    commit: AFTER_COMMIT,
    treeSha256: NEW_LOBBY_TREE_SHA256,
    fileCount: NEW_LOBBY_FILE_COUNT,
    title: NEW_TITLE,
    laneRoles: ['B.after'],
    port: AFTER_DOCS_MERGE_PORT,
    root: AFTER_DOCS_MERGE_ROOT,
  };
}

function captureOrigin(config) {
  return `http://127.0.0.1:${config.port}`;
}

async function captureLane(page, config, screenshotPath) {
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
  await page.goto(`${captureOrigin(config)}/#/`, {
    waitUntil: 'networkidle',
    timeout: 30_000,
  });
  await waitForLobby(page);
  // `install` seeds fake timers before the app runs; `setFixedTime` pins Date
  // for the screenshot while timers (and the settle wait) keep running.
  await page.clock.setFixedTime(new Date(FIXED_CLOCK));
  const snapshot = await readLobbyState(page);
  const isOld = config.laneId === 'old-lobby';

  check(
    snapshot.hash === '#/',
    `${config.laneId}: hash is ${JSON.stringify(snapshot.hash)}, not #/`,
  );
  check(
    snapshot.title === config.title,
    `${config.laneId}: document title is ${JSON.stringify(snapshot.title)}, ` +
      `expected ${JSON.stringify(config.title)}`,
  );
  check(
    snapshot.h1Count === 1,
    `${config.laneId}: expected exactly one h1, got ${snapshot.h1Count}`,
  );
  check(
    pageErrors.length === 0,
    `${config.laneId}: page errors ${pageErrors.join(' | ')}`,
  );
  check(
    consoleErrors.length === 0,
    `${config.laneId}: console errors ${consoleErrors.join(' | ')}`,
  );
  check(
    snapshot.network.fetch === 0 &&
      snapshot.network.xhr === 0 &&
      snapshot.network.websocket === 0,
    `${config.laneId}: unexpected network calls ` +
      `fetch=${snapshot.network.fetch} xhr=${snapshot.network.xhr} ` +
      `websocket=${snapshot.network.websocket}`,
  );
  check(
    snapshot.scrollWidth <= snapshot.clientWidth + 1,
    `${config.laneId}: horizontal scroll ${snapshot.scrollWidth} > ${snapshot.clientWidth}`,
  );
  check(
    snapshot.scrollY === 0,
    `${config.laneId}: expected scrollY = 0, got ${snapshot.scrollY}`,
  );
  check(
    snapshot.primaryCtaCount === 1,
    `${config.laneId}: expected exactly one primary CTA, got ${snapshot.primaryCtaCount}`,
  );
  check(
    snapshot.primaryCta?.testId === 'enter-zhen-sha' &&
      snapshot.primaryCta?.tag === 'A' &&
      snapshot.primaryCta?.href === '#/games/zhen-sha',
    `${config.laneId}: the unique primary CTA is not ` +
      `enter-zhen-sha -> #/games/zhen-sha (${JSON.stringify(snapshot.primaryCta)})`,
  );
  record('document title', snapshot.title);
  record('one h1', snapshot.h1Count);
  record('unique primary CTA', 'enter-zhen-sha -> #/games/zhen-sha');
  record('no console errors', true);
  record('no page errors', true);
  record(
    'zero fetch/XHR/WebSocket',
    `fetch=${snapshot.network.fetch}, xhr=${snapshot.network.xhr}, ` +
      `websocket=${snapshot.network.websocket}`,
  );
  record('no horizontal scroll', `${snapshot.scrollWidth} <= ${snapshot.clientWidth} + 1`);
  record('first screen', `scrollY = ${snapshot.scrollY}`);

  if (isOld) {
    check(
      snapshot.h1Text === '一块画布，无限种玩法。',
      `${config.laneId}: old lobby h1 text is ${JSON.stringify(snapshot.h1Text)}`,
    );
    check(
      snapshot.eyebrow.includes('SHARED GAME SHELL') &&
        snapshot.eyebrow.includes('六款可玩游戏已上线'),
      `${config.laneId}: old lobby eyebrow is ${JSON.stringify(snapshot.eyebrow)}`,
    );
    check(
      snapshot.secondaryRow === null,
      `${config.laneId}: the old lobby must not have the new secondary row wrapper`,
    );
    check(
      snapshot.heroStats && snapshot.featuresSection && snapshot.startSection &&
        snapshot.placeholderCard && snapshot.heroActions.length === 4,
      `${config.laneId}: the old lobby is missing the hero stats, framework / ` +
        `quick-start tail, placeholder card or the fourth hero action ` +
        `(${JSON.stringify({
          heroStats: snapshot.heroStats,
          featuresSection: snapshot.featuresSection,
          startSection: snapshot.startSection,
          placeholderCard: snapshot.placeholderCard,
          heroActions: snapshot.heroActions.length,
        })})`,
    );
    check(
      snapshot.about === null,
      `${config.laneId}: the old lobby must not have the #/about entry`,
    );
    check(
      snapshot.entries.achievements === null && snapshot.entries.ghosts === null,
      `${config.laneId}: the old lobby must only render the two secondary entries`,
    );
    record('old lobby hero title', snapshot.h1Text);
    record(
      'old lobby tail sections',
      'hero-stats + #features + #start + placeholder card + 4 hero actions present',
    );
    record('about entry absent', true);
    record('secondary entries', '2 (daily, records)');
  } else {
    check(
      snapshot.h1Text === '街机厅开场，今天这一局。',
      `${config.laneId}: new lobby h1 text is ${JSON.stringify(snapshot.h1Text)}`,
    );
    check(
      snapshot.eyebrow.includes('ARCADE OPEN') &&
        snapshot.eyebrow.includes('今天这一局'),
      `${config.laneId}: new lobby eyebrow is ${JSON.stringify(snapshot.eyebrow)}`,
    );
    check(
      snapshot.heroActions.length === 3,
      `${config.laneId}: expected three hero actions, got ${snapshot.heroActions.length}`,
    );
    check(
      snapshot.heroMadeHref === 'https://github.com/yeahdongcn-mk2/playground',
      `${config.laneId}: the GitHub source link is ${JSON.stringify(snapshot.heroMadeHref)}`,
    );
    check(
      snapshot.secondaryRow?.childCount === SECONDARY_ENTRIES.length,
      `${config.laneId}: the secondary row has ${snapshot.secondaryRow?.childCount} ` +
        `children, expected ${SECONDARY_ENTRIES.length}`,
    );
    for (const target of SECONDARY_ENTRIES) {
      const actual = snapshot.entries[target.key];
      check(
        actual !== null,
        `${config.laneId}: the ${target.key} secondary entry is missing`,
      );
      check(
        actual?.tag === 'A' && actual?.testId === target.testId && actual?.href === target.href,
        `${config.laneId}: ${target.key} entry is ` +
          `${JSON.stringify(actual)}`,
      );
      check(
        actual?.text === target.text,
        `${config.laneId}: ${target.key} text is ${JSON.stringify(actual?.text)}, ` +
          `expected ${JSON.stringify(target.text)}`,
      );
      check(
        (actual?.height ?? 0) >= MIN_TOUCH_HEIGHT,
        `${config.laneId}: ${target.key} is only ${actual?.height}px tall`,
      );
      check(
        rectFullyInViewport(actual?.rect ?? null),
        `${config.laneId}: ${target.key} is not fully in the first screen ` +
          `(${JSON.stringify(actual?.rect)})`,
      );
      record(`${target.key} href`, String(actual?.href));
      record(`${target.key} text`, String(actual?.text));
      record(`${target.key} touch height`, `${actual?.height} >= ${MIN_TOUCH_HEIGHT}`);
      record(`${target.key} rect`, JSON.stringify(actual?.rect));
    }
    check(
      snapshot.about !== null &&
        snapshot.about.tag === 'A' &&
        snapshot.about.href === '#/about' &&
        snapshot.about.text === '这个街机厅是怎么造的 →',
      `${config.laneId}: the #/about entry is ${JSON.stringify(snapshot.about)}`,
    );
    check(
      (snapshot.about?.height ?? 0) >= MIN_TOUCH_HEIGHT,
      `${config.laneId}: the #/about entry is only ${snapshot.about?.height}px tall`,
    );
    check(
      !snapshot.featuresSection && !snapshot.startSection &&
        !snapshot.placeholderCard && !snapshot.heroStats,
      `${config.laneId}: the new lobby still renders retired sections ` +
        `(${JSON.stringify({
          featuresSection: snapshot.featuresSection,
          startSection: snapshot.startSection,
          placeholderCard: snapshot.placeholderCard,
          heroStats: snapshot.heroStats,
        })})`,
    );
    record('new lobby hero title', snapshot.h1Text);
    record('secondary entries', `4 (${SECONDARY_ENTRIES.map((entry) => entry.key).join(', ')})`);
    record('today progress', `已打 ${DAILY_GAME_TITLE}`);
    record('records count', `${REPORT_RECORD_COUNT} 条`);
    record('achievements count', `${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}`);
    record('about entry', 'enter-about -> #/about');
    record('retired tail sections absent', true);
  }

  check(
    snapshot.featured !== null &&
      snapshot.featured.testId === 'game-card-zhen-sha' &&
      snapshot.featured.href === '#/games/zhen-sha',
    `${config.laneId}: the featured Zhen Sha card is ${JSON.stringify(snapshot.featured)}`,
  );
  check(
    snapshot.gridCards.length === GRID_CARDS.length,
    `${config.laneId}: the lobby grid has ${snapshot.gridCards.length} cards, ` +
      `expected ${GRID_CARDS.length}`,
  );
  for (const [index, card] of GRID_CARDS.entries()) {
    const actual = snapshot.gridCards[index];
    check(
      actual?.testId === `game-card-${card.id}` && actual?.href === card.href,
      `${config.laneId}: grid card ${index} is ${JSON.stringify(actual)}, ` +
        `expected game-card-${card.id} -> ${card.href}`,
    );
  }
  check(
    snapshot.hubGhost !== null &&
      snapshot.hubGhost.result === GHOST_EXPECTED.result &&
      snapshot.hubGhost.resultText === GHOST_EXPECTED.resultText &&
      snapshot.hubGhost.durationText === GHOST_EXPECTED.durationText &&
      typeof snapshot.hubGhost.replayHref === 'string' &&
      snapshot.hubGhost.replayHref.startsWith('#/games/zhen-sha?ghost='),
    `${config.laneId}: the conditional local-ghost block is ` +
      `${JSON.stringify(snapshot.hubGhost)}`,
  );
  record('featured card', 'game-card-zhen-sha -> #/games/zhen-sha');
  record(
    'grid game cards',
    GRID_CARDS.map((card) => `game-card-${card.id}`).join(', '),
  );
  record(
    'local ghost block',
    `hub-ghost present (${GHOST_EXPECTED.resultText}, ${GHOST_EXPECTED.durationText})`,
  );

  const buffer = await page.screenshot({
    path: screenshotPath,
    type: 'png',
    animations: 'disabled',
    caret: 'hide',
  });
  const png = pngSize(buffer);
  check(
    png.width === VIEWPORT.width && png.height === VIEWPORT.height,
    `${config.laneId}: PNG is ${png.width}x${png.height}`,
  );
  record('PNG dimensions', `${png.width}x${png.height}`);

  check(
    pageErrors.length === 0,
    `${config.laneId}: page errors after screenshot ${pageErrors.join(' | ')}`,
  );
  check(
    consoleErrors.length === 0,
    `${config.laneId}: console errors after screenshot ${consoleErrors.join(' | ')}`,
  );
  const consoleErrorsAtLoad = [...consoleErrors];
  const pageErrorsAtLoad = [...pageErrors];

  const probe = await runProbeSelfCheck(page);
  check(
    probe.delta.fetch >= 1 && probe.delta.xhr >= 1 && probe.delta.websocket >= 1,
    `${config.laneId}: the network probe never fired (${JSON.stringify(probe)})`,
  );
  record(
    'network probe self-check',
    `fetch+${probe.delta.fetch}, xhr+${probe.delta.xhr}, ` +
      `websocket+${probe.delta.websocket}`,
  );

  const fileName = screenshotPath.split(/[\\/]/).pop()?.replace(/\.tmp$/, '') ?? '';
  return {
    buffer,
    capture: {
      file: `${EVIDENCE_DIR}/${fileName}`,
      lane: config.laneRoles.join(' + '),
      laneRoles: config.laneRoles,
      label: config.label,
      commit: config.commit,
      productTreeSha256: config.treeSha256,
      productFileCount: config.fileCount,
      viewport: VIEWPORT.label,
      deviceScaleFactor: 1,
      fixedClock: FIXED_CLOCK,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      sha256: sha256(buffer),
      png,
      scrollAnchor: SCROLL_ANCHOR,
      assertions,
      dom: {
        hash: snapshot.hash,
        title: snapshot.title,
        h1Count: snapshot.h1Count,
        h1Text: snapshot.h1Text,
        eyebrow: snapshot.eyebrow,
        heroActions: snapshot.heroActions,
        primaryCtaCount: snapshot.primaryCtaCount,
        primaryCta: snapshot.primaryCta,
        heroMadeHref: snapshot.heroMadeHref,
        heroStats: snapshot.heroStats,
        secondaryRow: snapshot.secondaryRow,
        entries: snapshot.entries,
        about: snapshot.about,
        featured: snapshot.featured,
        gridCards: snapshot.gridCards,
        placeholderCard: snapshot.placeholderCard,
        featuresSection: snapshot.featuresSection,
        startSection: snapshot.startSection,
        hubGhost: snapshot.hubGhost,
        scrollY: snapshot.scrollY,
        scrollWidth: snapshot.scrollWidth,
        clientWidth: snapshot.clientWidth,
        consoleErrors: consoleErrorsAtLoad,
        pageErrors: pageErrorsAtLoad,
        network: snapshot.network,
        probeSelfCheck: probe.delta,
      },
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

  const configs = [
    laneConfig('old-lobby'),
    laneConfig('at-docs-merge'),
    laneConfig('after-docs-merge'),
  ];
  for (const config of configs) {
    prepareRoot(join(REPO_ROOT, config.root), config.laneId);
  }
  buildTree(join(REPO_ROOT, OLD_LOBBY_ROOT), `A before ${OLD_LOBBY_COMMIT.slice(0, 8)}`);
  buildTree(
    join(REPO_ROOT, AT_DOCS_MERGE_ROOT),
    `A after / B before ${AT_DOCS_MERGE_COMMIT.slice(0, 8)}`,
  );
  buildTree(
    join(REPO_ROOT, AFTER_DOCS_MERGE_ROOT),
    `B after ${AFTER_COMMIT.slice(0, 8)}`,
  );

  for (const config of configs) {
    await assertPortAvailable(config.port);
  }
  const servers = configs.map((config) =>
    startPreview(join(REPO_ROOT, config.root), config.port),
  );
  let browser = null;
  const results = [];
  const pendingScreenshots = [];
  const temporary = [];

  try {
    for (const config of configs) {
      await waitForPreviewServer(servers[configs.indexOf(config)], {
        origin: `${captureOrigin(config)}/`,
        port: config.port,
      });
    }
    browser = await chromium.launch();

    const fingerprint = captureEnvironmentFingerprint({
      target: CAPTURE_TARGET_IDS.DESKTOP,
      run: { browserVersion: browser.version() },
    });
    console.log(formatCaptureEnvironmentFingerprint(fingerprint));

    for (const config of configs) {
      const context = await browser.newContext(contextOptions());
      try {
        await installStoragePreset(context);
        await installNetworkProbe(context);
        const page = await context.newPage();
        const name = config.fileName;
        const screenshotPath = join(evidenceDir, name);
        const partialPath = `${screenshotPath}.tmp`;
        temporary.push(partialPath);
        const { buffer, capture } = await captureLane(page, config, partialPath);
        pendingScreenshots.push({ partialPath, finalPath: screenshotPath });
        results.push({ capture, buffer });
      } finally {
        await context.close();
      }
    }

    // Lane B asserts the docs/test-counts close-out did not change the rendered
    // lobby: the same product tree must produce byte-identical PNGs, not a
    // copied file.
    const atDocsMerge = results.find(
      (result) => result.capture.laneRoles.includes('A.after'),
    );
    const afterDocsMerge = results.find(
      (result) => result.capture.laneRoles.includes('B.after'),
    );
    const oldLobbyCapture = results.find((result) =>
      result.capture.laneRoles.includes('A.before'),
    );
    check(
      atDocsMerge !== undefined &&
        afterDocsMerge !== undefined &&
        oldLobbyCapture !== undefined,
      'missing the old-lobby, at-docs-merge or after-docs-merge capture',
    );
    check(
      oldLobbyCapture.capture.sha256 !== atDocsMerge.capture.sha256,
      `Lane A expected a visible change, but ${oldLobbyCapture.capture.file} and ` +
        `${atDocsMerge.capture.file} are both ${oldLobbyCapture.capture.sha256}; ` +
        `investigate the extracted trees instead of accepting identical images.`,
    );
    check(
      atDocsMerge.capture.sha256 === afterDocsMerge.capture.sha256 &&
        atDocsMerge.buffer.equals(afterDocsMerge.buffer),
      `Lane B expected byte-identical PNGs, but ` +
        `${atDocsMerge.capture.file} is ${atDocsMerge.capture.sha256} and ` +
        `${afterDocsMerge.capture.file} is ${afterDocsMerge.capture.sha256}; ` +
        `both product trees are ${NEW_LOBBY_TREE_SHA256}, so investigate the ` +
        `build/rendering nondeterminism instead of editing or copying the images.`,
    );

    // Publish the screenshots only after every lane passed. A failed assertion
    // therefore leaves the previously committed PNGs and report untouched
    // instead of mixing old and new evidence.
    for (const { partialPath, finalPath } of pendingScreenshots) {
      renameSync(partialPath, finalPath);
    }
    pendingScreenshots.length = 0;
    for (const { capture } of results) {
      check(
        existsSync(join(REPO_ROOT, capture.file)),
        `missing screenshot ${capture.file}`,
      );
      console.log(`captured ${capture.file.split('/').pop()} (${capture.sha256.slice(0, 12)})`);
    }

    const captures = results.map((result) => result.capture);
    const lanes = {
      A: {
        label: '新大厅改版（Issue #1143 验收）',
        before: {
          commit: OLD_LOBBY_COMMIT,
          productTreeSha256: OLD_LOBBY_TREE_SHA256,
          productFileCount: OLD_LOBBY_FILE_COUNT,
        },
        after: {
          commit: AT_DOCS_MERGE_COMMIT,
          productTreeSha256: NEW_LOBBY_TREE_SHA256,
          productFileCount: NEW_LOBBY_FILE_COUNT,
        },
      },
      B: {
        label: '本次收口合并（文档、文档守卫测试与生成计数，均不属于产品树）',
        before: {
          commit: AT_DOCS_MERGE_COMMIT,
          productTreeSha256: NEW_LOBBY_TREE_SHA256,
          productFileCount: NEW_LOBBY_FILE_COUNT,
        },
        after: {
          commit: AFTER_COMMIT,
          productTreeSha256: NEW_LOBBY_TREE_SHA256,
          productFileCount: NEW_LOBBY_FILE_COUNT,
        },
      },
    };
    const report = {
      script: SCRIPT_NAME,
      issue: 1143,
      scene: '#/ (lobby first screen)',
      lanes,
      afterCommit: AFTER_COMMIT,
      oldLobbyTreeSha256: OLD_LOBBY_TREE_SHA256,
      newLobbyTreeSha256: NEW_LOBBY_TREE_SHA256,
      oldLobbyFileCount: OLD_LOBBY_FILE_COUNT,
      newLobbyFileCount: NEW_LOBBY_FILE_COUNT,
      fixedClock: FIXED_CLOCK,
      dailyDateKey: DAILY_DATE_KEY,
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      captureTarget: CAPTURE_TARGET_IDS.DESKTOP,
      deviceScaleFactor: 1,
      viewport: VIEWPORT.label,
      previewPorts: {
        oldLobby: OLD_LOBBY_PORT,
        atDocsMerge: AT_DOCS_MERGE_PORT,
        afterDocsMerge: AFTER_DOCS_MERGE_PORT,
      },
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      environment: fingerprint,
      scrollAnchor: SCROLL_ANCHOR,
      waitCondition: WAIT_CONDITION,
      storagePreset: {
        namespace: STORAGE_NAMESPACE,
        reportHistory: REPORT_HISTORY_PRESET,
        achievementProgress: ACHIEVEMENT_PRESET,
        dailyPlayed: DAILY_PRESET,
        ghostLedger: GHOST_PRESET,
        reportRecordCount: REPORT_RECORD_COUNT,
        achievementUnlocked: ACHIEVEMENT_UNLOCKED,
        achievementTotal: ACHIEVEMENT_TOTAL,
        dailyDateKey: DAILY_DATE_KEY,
        dailyGameId: DAILY_GAME_ID,
        keys: [
          STORAGE_KEYS.report,
          STORAGE_KEYS.achievement,
          STORAGE_KEYS.daily,
          STORAGE_KEYS.ghost,
        ],
      },
      captures,
      relations: {
        A: {
          beforeFile: `${EVIDENCE_DIR}/before-old-lobby-1440x1000.png`,
          afterFile: `${EVIDENCE_DIR}/at-docs-merge-1440x1000.png`,
          productTreesDiffer:
            oldLobbyCapture.capture.productTreeSha256 !==
            atDocsMerge.capture.productTreeSha256,
          sha256Differ:
            oldLobbyCapture.capture.sha256 !== atDocsMerge.capture.sha256,
        },
        B: {
          beforeFile: `${EVIDENCE_DIR}/at-docs-merge-1440x1000.png`,
          afterFile: `${EVIDENCE_DIR}/after-docs-merge-1440x1000.png`,
          productTreesIdentical:
            atDocsMerge.capture.productTreeSha256 ===
            afterDocsMerge.capture.productTreeSha256,
          byteIdentical:
            atDocsMerge.capture.sha256 === afterDocsMerge.capture.sha256,
        },
      },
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
    try {
      if (browser !== null) {
        await browser.close();
      }
    } finally {
      for (const server of servers) {
        await stopServer(server);
      }
    }
  }
}

await run();
