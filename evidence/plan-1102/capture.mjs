#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1102 (`#/ghosts` 幽灵墙).
 *
 * The lane proves the local ghost wall the way a player sees it, from two real
 * product builds:
 *
 * - `before`: `55ade083` — the main commit before #1112 landed. It has no
 *   `src/app/ghosts-page.ts` and its router does not know `#/ghosts`, so the
 *   same URL falls into the generic「没有找到这个页面」route-error page.
 * - `after`: `c6d7f7b8` — the fixed product commit that carries the page
 *   (#1112), the shell route (#1115) and the e2e suite (#1117).
 *
 * Both trees are expanded from `git archive` on the host (see README.md) and
 * built independently; the script never builds the current checkout as After
 * and never falls back to `git rev-parse HEAD`. `--after-commit` is mandatory
 * and must equal the pinned After commit, and both prepared product trees are
 * hashed against the committed manifests in `provenance.mjs` before any Vite
 * build starts. A drifted archive therefore fails with every added / removed /
 * modified path instead of being captured under a commit it does not contain;
 * the committed evidence is never overwritten by a failed guard.
 *
 * Scenarios (both phases use the exact same context options):
 *
 * - `list`: `localStorage['playground:v1:ghost.history']` is seeded with three
 *   valid versioned entries in a deliberately unsorted order (won / lost,
 *   different durations). The After page lists them newest first with date,
 *   result and duration; Before shows the route-error page.
 * - `empty`: the ledger key is absent. The After page paints the empty state
 *   with the「怎么留下第一道影子」explanation and the「去镇煞打一局」link;
 *   Before again shows the route-error page.
 *
 * Every capture uses dark colour scheme, `reducedMotion: reduce`, `locale:
 * zh-CN`, `timezoneId: UTC` and a fixed clock, at 1440×1000 (DPR 1) and
 * 320×640 (DPR 2) — the two capture targets declared through
 * `--print-capture-targets`.
 *
 * Usage (prepare both archives on the host first, see README.md):
 *
 *   mkdir -p .plan/plan-1102-before .plan/plan-1102-after
 *   git archive 55ade083 | tar -x -C .plan/plan-1102-before
 *   git archive c6d7f7b8 | tar -x -C .plan/plan-1102-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1102/capture.mjs \
 *     --after-commit c6d7f7b866e21728b248e671409e81269d4b9079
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
  createMobileContext,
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

const SCRIPT_NAME = 'evidence/plan-1102/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1102';
const DEFAULT_PREVIEW_PORT = 4212;
const DEFAULT_BEFORE_ROOT = '.plan/plan-1102-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-1102-after';
const BASELINE_COMMIT = BEFORE_PRODUCT_COMMIT;
const BASELINE_SHORT = BASELINE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_PRODUCT_COMMIT.slice(0, 8);

/** The one route under test. */
const GHOSTS_HASH = '#/ghosts';
/** Document title the shell builds from the ghost wall page title. */
const GHOSTS_TITLE = '幽灵墙 · Playground Arcade';
/** The Before shell renders the generic route error for an unknown hash. */
const BEFORE_H1 = '没有找到这个页面';
const BEFORE_TITLE = '没有找到这个页面 · Playground Arcade';
const BEFORE_ROUTE_TEXT = '路由 #ghosts 不存在';

/** Namespaced ledger key written by `src/share/ghost-ledger.ts`. */
const LEDGER_KEY = 'playground:v1:ghost.history';
const LEDGER_VERSION = 1;

/** Both phases and every PNG share this clock, timezone and locale. */
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const TIMEZONE = 'UTC';
const LOCALE = 'zh-CN';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';

const DAY = 86_400_000;
const BASE_AT = Date.UTC(2026, 11, 10, 12, 0, 0);

/**
 * Three valid, encodable ghost runs copied from the shared unit / e2e fixture.
 *
 * The tick schedule is fixed, so the page can encode each run into the
 * existing `#/games/zhen-sha?ghost=<code>` replay link without playing a duel.
 */
const SEEDED_ROWS = [
  {
    at: BASE_AT + 2 * DAY,
    time: '2026-12-12 12:00',
    result: '胜利',
    resultKind: 'won',
    duration: '用时 4.76 秒',
    elapsedMs: 4758.333333333333,
    run: {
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
    },
  },
  {
    at: BASE_AT + DAY,
    time: '2026-12-11 12:00',
    result: '失败',
    resultKind: 'lost',
    duration: '用时 12.5 秒',
    elapsedMs: 12_500,
    run: {
      version: 1,
      seed: 8,
      firstTelegraphTicks: 180,
      inputs: [
        { action: 'block', tick: 180 },
        { action: 'block', tick: 360 },
        { action: 'block', tick: 540 },
        { action: 'charge', tick: 560 },
        { action: 'strike', tick: 570 },
      ],
      result: { status: 'lost', elapsedMs: 12_500, perfects: 0 },
    },
  },
  {
    at: BASE_AT,
    time: '2026-12-10 12:00',
    result: '胜利',
    resultKind: 'won',
    duration: '用时 9 秒',
    elapsedMs: 9_000,
    run: {
      version: 1,
      seed: 9,
      firstTelegraphTicks: 180,
      inputs: [
        { action: 'block', tick: 180 },
        { action: 'block', tick: 360 },
        { action: 'block', tick: 540 },
        { action: 'charge', tick: 560 },
        { action: 'strike', tick: 570 },
      ],
      result: { status: 'won', elapsedMs: 9_000, perfects: 2 },
    },
  },
];

/**
 * Entries stored in a deliberately unsorted order: the wall must sort the same
 * fixture newest-first, and the report keeps both orders distinguishable.
 */
const SEEDED_ENTRIES = [SEEDED_ROWS[1], SEEDED_ROWS[2], SEEDED_ROWS[0]].map(
  (row) => ({ game: 'zhen-sha', at: row.at, run: row.run }),
);

const EXPECTED_SORTED_AT = SEEDED_ROWS.map((row) => row.at);

/** The two scenarios; both are captured in both phases and both viewports. */
const SCENARIOS = ['list', 'empty'];
const PHASES = ['before', 'after'];
const VIEWPORTS = [
  {
    kind: 'desktop',
    label: '1440x1000',
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
  },
  {
    kind: 'mobile',
    label: '320x640',
    width: 320,
    height: 640,
    deviceScaleFactor: 2,
  },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
];

/**
 * Mandatory explicit After product commit.
 *
 * The pinned archive supplies the built sources; the flag labels the report and
 * must equal the pinned commit. The shared parser accepts both
 * `--after-commit <sha>` and `--after-commit=<sha>` and rejects a missing,
 * empty or malformed value before any tree is prepared or built. There is no
 * `git rev-parse HEAD` fallback: that would only label the checkout without
 * proving which product tree was built.
 */
const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
}

const ENGINE = parseCaptureEngine(ARGS);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const { port: AFTER_PORT, pairedPort: BEFORE_PORT } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

/** Stable scenario / viewport order used by the report and the README table. */
function shotName(phase, scenario, viewport) {
  return `${phase}-ghosts-${scenario}-${viewport.label}.png`;
}

function pageUrl(origin) {
  return `${origin}/${GHOSTS_HASH}`;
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
 * Prepare one pinned product archive and prove it exists before any build.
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

/**
 * The same context options for both phases and every scenario, so the only
 * difference between a Before and an After PNG is the product build.
 */
function viewportContextOptions(viewport) {
  const common = {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    colorScheme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  };
  if (viewport.kind === 'desktop') {
    return common;
  }
  return {
    ...common,
    screen: { width: viewport.width, height: viewport.height },
    isMobile: true,
    hasTouch: true,
  };
}

function createViewportContext(browser, viewport) {
  const options = viewportContextOptions(viewport);
  return viewport.kind === 'desktop'
    ? createDesktopContext(browser, options)
    : createMobileContext(browser, options);
}

/** Seed the deterministic list fixture, or remove the key for the empty state. */
async function seedLedger(context, scenario) {
  await context.addInitScript(
    ({ key, version, entries, scenarioName }) => {
      if (scenarioName === 'empty') {
        window.localStorage.removeItem(key);
        return;
      }
      window.localStorage.setItem(
        key,
        JSON.stringify({ version, entries }),
      );
    },
    {
      key: LEDGER_KEY,
      version: LEDGER_VERSION,
      entries: SEEDED_ENTRIES,
      scenarioName: scenario,
    },
  );
}

/**
 * Wait for the one condition every capture shares: fonts ready, the page's
 * first `h1` painted, then a short paint settle. Both phases and both scenarios
 * use the same sequence.
 */
async function waitForPageReady(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(300);
}

function readState(page, scenario) {
  return page.evaluate(
    ({ ledgerKey, scenarioName }) => {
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
      const control = (element) => {
        if (!(element instanceof HTMLElement)) {
          return null;
        }
        return {
          tag: element.tagName,
          text: textOf(element),
          href: element.getAttribute('href'),
          box: rectOf(element),
        };
      };
      const rows = [...document.querySelectorAll('[data-testid="ghosts-row"]')].map(
        (row) => {
          const entry = row.querySelector('[data-testid="ghosts-entry"]');
          const replay = row.querySelector('[data-testid="ghosts-replay"]');
          const duration = row.querySelector('[data-testid="ghosts-entry-duration"]');
          return {
            tag: entry?.tagName ?? null,
            href: entry?.getAttribute('href') ?? null,
            at: entry?.getAttribute('data-at') ?? null,
            dataResult: entry?.getAttribute('data-result') ?? null,
            time: textOf(row.querySelector('[data-testid="ghosts-entry-time"]')),
            result: textOf(row.querySelector('[data-testid="ghosts-entry-result"]')),
            duration: textOf(duration),
            elapsedMs: duration?.getAttribute('data-elapsed-ms') ?? null,
            replay: control(replay),
            entryBox: rectOf(entry),
            box: rectOf(row),
          };
        },
      );
      const empty = document.querySelector('[data-testid="ghosts-empty"]');
      const clear = document.querySelector('[data-testid="ghosts-clear"]');
      const start = document.querySelector('[data-testid="ghosts-start"]');
      const home = empty?.querySelector('[data-testid="ghosts-home"]') ?? null;
      let storedLedger = null;
      try {
        storedLedger = window.localStorage.getItem(ledgerKey);
      } catch {
        storedLedger = null;
      }

      return {
        scenario: scenarioName,
        title: document.title,
        h1: textOf(document.querySelector('h1')),
        h1Count: document.querySelectorAll('h1').length,
        bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
        ghostsPageCount: document.querySelectorAll('[data-testid="ghosts-page"]')
          .length,
        ghostsListCount: document.querySelectorAll('[data-testid="ghosts-list"]')
          .length,
        ghostsEmptyCount: document.querySelectorAll('[data-testid="ghosts-empty"]')
          .length,
        ghostsClearCount: document.querySelectorAll('[data-testid="ghosts-clear"]')
          .length,
        rowCount: rows.length,
        rows,
        empty: empty === null
          ? null
          : {
              title: textOf(empty.querySelector('.ghosts-page__empty-title')),
              text: textOf(empty.querySelector('.ghosts-page__empty-text')),
              start: control(start),
              home: control(home),
            },
        clear: control(clear),
        storedLedger,
        prefersReducedMotion: window.matchMedia(
          '(prefers-reduced-motion: reduce)',
        ).matches,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    },
    { ledgerKey: LEDGER_KEY, scenarioName: scenario },
  );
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

function assertCommon(record) {
  const { state, phase, scenario, viewport, png } = record;
  const name = record.file;
  if (record.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (state.h1Count !== 1) {
    throw new Error(`${name}: expected exactly one h1, got ${state.h1Count}`);
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${name}: the page scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  const expectedWidth = viewport.width * viewport.deviceScaleFactor;
  const expectedHeight = viewport.height * viewport.deviceScaleFactor;
  if (png.width !== expectedWidth || png.height !== expectedHeight) {
    throw new Error(
      `${name}: PNG ${png.width}x${png.height} does not match ` +
        `${viewport.label} at DPR ${viewport.deviceScaleFactor} ` +
        `(${expectedWidth}x${expectedHeight})`,
    );
  }
  if (phase === 'before') {
    return;
  }
  if (state.ghostsPageCount !== 1) {
    throw new Error(
      `${name}: After ${scenario} must render exactly one ghost wall, ` +
        `got ${state.ghostsPageCount}`,
    );
  }
}

function assertBefore(state, name) {
  if (state.h1 !== BEFORE_H1) {
    throw new Error(`${name}: expected the Before route-error h1, got ${String(state.h1)}`);
  }
  if (state.title !== BEFORE_TITLE) {
    throw new Error(`${name}: unexpected Before document.title ${state.title}`);
  }
  if (!state.bodyText.includes(BEFORE_ROUTE_TEXT)) {
    throw new Error(
      `${name}: Before must explain that ${GHOSTS_HASH} does not exist: ` +
        JSON.stringify(state.bodyText.slice(0, 240)),
    );
  }
  if (state.ghostsPageCount !== 0 || state.rowCount !== 0 || state.ghostsEmptyCount !== 0) {
    throw new Error(
      `${name}: Before must not render the ghost wall ` +
        `(${state.ghostsPageCount} pages, ${state.rowCount} rows, ` +
        `${state.ghostsEmptyCount} empty states)`,
    );
  }
}

function assertAfterList(state, name, viewport) {
  if (state.h1 !== '幽灵墙') {
    throw new Error(`${name}: expected the ghost wall h1「幽灵墙」, got ${String(state.h1)}`);
  }
  if (state.title !== GHOSTS_TITLE) {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.ghostsListCount !== 1) {
    throw new Error(`${name}: expected one ghost list, got ${state.ghostsListCount}`);
  }
  if (state.ghostsEmptyCount !== 0) {
    throw new Error(`${name}: the seeded list must not paint the empty state`);
  }
  if (state.rowCount !== SEEDED_ROWS.length) {
    throw new Error(
      `${name}: expected ${SEEDED_ROWS.length} ghost rows, got ${state.rowCount}`,
    );
  }

  for (let index = 0; index < SEEDED_ROWS.length; index += 1) {
    const expected = SEEDED_ROWS[index];
    const actual = state.rows[index];
    if (expected === undefined || actual === undefined) {
      throw new Error(`${name}: missing rendered ghost at index ${index}`);
    }
    if (actual.at !== String(expected.at)) {
      throw new Error(
        `${name}: ghost ${index} is at ${String(actual.at)}, expected ` +
          `${expected.at} (newest first)`,
      );
    }
    if (actual.dataResult !== expected.resultKind) {
      throw new Error(
        `${name}: ghost ${index} result is ${String(actual.dataResult)}, ` +
          `expected ${expected.resultKind}`,
      );
    }
    if (actual.time !== expected.time) {
      throw new Error(
        `${name}: ghost ${index} time is ${String(actual.time)}, ` +
          `expected ${expected.time} (UTC fixed clock)`,
      );
    }
    if (actual.result !== expected.result) {
      throw new Error(
        `${name}: ghost ${index} label is ${String(actual.result)}, ` +
          `expected ${expected.result}`,
      );
    }
    if (actual.duration !== expected.duration) {
      throw new Error(
        `${name}: ghost ${index} duration is ${String(actual.duration)}, ` +
          `expected ${expected.duration}`,
      );
    }
    if (actual.elapsedMs !== String(expected.elapsedMs)) {
      throw new Error(
        `${name}: ghost ${index} elapsed is ${String(actual.elapsedMs)}, ` +
          `expected ${expected.elapsedMs}`,
      );
    }
    if (
      actual.tag !== 'A' ||
      actual.href === null ||
      !actual.href.startsWith('#/games/zhen-sha?ghost=')
    ) {
      throw new Error(
        `${name}: ghost ${index} is not a replay deep link: ` +
          JSON.stringify({ tag: actual.tag, href: actual.href }),
      );
    }
    if (actual.replay?.text === null || !actual.replay.text.includes('再打一局')) {
      throw new Error(
        `${name}: ghost ${index} is missing the「再打一局」action: ` +
          String(actual.replay?.text),
      );
    }
    if (actual.box === null || actual.box.width === 0 || actual.box.height === 0) {
      throw new Error(`${name}: ghost ${index} has no visible box`);
    }
    if (viewport.kind === 'mobile') {
      const entryBox = actual.entryBox;
      if (entryBox === null || entryBox === undefined || entryBox.height < 44) {
        throw new Error(
          `${name}: ghost ${index} replay target is ` +
            `${entryBox?.height ?? 'missing'}px high, expected >= 44px`,
        );
      }
      if (actual.box.right > viewport.width + 0.5) {
        throw new Error(
          `${name}: ghost ${index} overflows horizontally ` +
            `(right ${actual.box.right}, viewport ${viewport.width})`,
        );
      }
    }
  }

  if (state.ghostsClearCount !== 1) {
    throw new Error(`${name}: expected one clear button, got ${state.ghostsClearCount}`);
  }
  if (state.clear === null || state.clear.text !== '清空幽灵墙') {
    throw new Error(`${name}: unexpected clear button: ${JSON.stringify(state.clear)}`);
  }
  if (viewport.kind === 'mobile') {
    const box = state.clear.box;
    if (box === null || box === undefined || box.height < 44) {
      throw new Error(
        `${name}: clear target is ${box?.height ?? 'missing'}px high, expected >= 44px`,
      );
    }
  }
  if (state.storedLedger === null) {
    throw new Error(`${name}: the seeded ghost ledger disappeared`);
  }
  const stored = JSON.parse(state.storedLedger);
  if (stored.version !== LEDGER_VERSION || stored.entries.length !== SEEDED_ROWS.length) {
    throw new Error(
      `${name}: the page mutated the seeded ledger (${state.storedLedger.slice(0, 120)})`,
    );
  }
  const sortedAt = state.rows.map((row) => Number(row.at));
  if (JSON.stringify(sortedAt) !== JSON.stringify(EXPECTED_SORTED_AT)) {
    throw new Error(
      `${name}: ghost order ${JSON.stringify(sortedAt)} is not ` +
        `newest first ${JSON.stringify(EXPECTED_SORTED_AT)}`,
    );
  }
}

function assertAfterEmpty(state, name, viewport) {
  if (state.h1 !== '幽灵墙') {
    throw new Error(`${name}: expected the ghost wall h1「幽灵墙」, got ${String(state.h1)}`);
  }
  if (state.title !== GHOSTS_TITLE) {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.rowCount !== 0 || state.ghostsListCount !== 0) {
    throw new Error(
      `${name}: the empty ledger must not render rows ` +
        `(${state.rowCount} rows, ${state.ghostsListCount} lists)`,
    );
  }
  if (state.ghostsEmptyCount !== 1 || state.empty === null) {
    throw new Error(
      `${name}: expected exactly one empty state, got ${state.ghostsEmptyCount}`,
    );
  }
  if (state.empty.title !== '还没有幽灵') {
    throw new Error(`${name}: unexpected empty title ${String(state.empty.title)}`);
  }
  for (const marker of ['打完一局', '冻结成本机幽灵', '再打一局']) {
    if (!(state.empty.text ?? '').includes(marker)) {
      throw new Error(
        `${name}: the empty state does not explain how to leave the first ` +
          `ghost (missing「${marker}」): ${String(state.empty.text)}`,
      );
    }
  }
  if (state.empty.start === null || state.empty.start.href !== '#/games/zhen-sha') {
    throw new Error(
      `${name}: unexpected「去镇煞打一局」link: ${JSON.stringify(state.empty.start)}`,
    );
  }
  if (state.empty.home === null || state.empty.home.href !== '#/') {
    throw new Error(
      `${name}: unexpected empty-state home link: ${JSON.stringify(state.empty.home)}`,
    );
  }
  if (viewport.kind === 'mobile') {
    const box = state.empty.start.box;
    if (box === null || box === undefined || box.height < 44) {
      throw new Error(
        `${name}:「去镇煞打一局」target is ${box?.height ?? 'missing'}px high, ` +
          'expected >= 44px',
      );
    }
  }
  if (state.storedLedger !== null) {
    throw new Error(`${name}: the empty scenario must not leave a ghost ledger`);
  }
}

function assertRecord(record) {
  assertCommon(record);
  if (record.phase === 'before') {
    assertBefore(record.state, record.file);
    return;
  }
  if (record.scenario === 'list') {
    assertAfterList(record.state, record.file, record.viewport);
  } else {
    assertAfterEmpty(record.state, record.file, record.viewport);
  }
}

async function capture(browser, origin, phase, scenario, viewport) {
  const file = shotName(phase, scenario, viewport);
  const path = join(EVIDENCE_DIR, file);
  const tempPath = `${path}.tmp`;
  const context = await createViewportContext(browser, viewport);
  const pageErrors = [];
  try {
    await seedLedger(context, scenario);
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));
    await page.goto(pageUrl(origin), { waitUntil: 'networkidle' });
    await waitForPageReady(page);
    const state = await readState(page, scenario);
    await page.screenshot({
      path: tempPath,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    const record = {
      file,
      path,
      tempPath,
      phase,
      scenario,
      viewport,
      url: pageUrl(origin),
      state,
      pageErrors,
      png: pngSize(tempPath),
      sha256: sha256(tempPath),
    };
    assertRecord(record);
    console.log(
      JSON.stringify({
        file,
        phase,
        scenario,
        viewport: viewport.label,
        dpr: viewport.deviceScaleFactor,
        png: record.png,
        sha256: record.sha256,
        h1: state.h1,
        rowCount: state.rowCount,
        emptyCount: state.ghostsEmptyCount,
      }),
    );
    return record;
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

async function capturePhase(browser, origin, phase) {
  const records = [];
  for (const scenario of SCENARIOS) {
    for (const viewport of VIEWPORTS) {
      records.push(await capture(browser, origin, phase, scenario, viewport));
    }
  }
  return records;
}

async function captureBeforeAndAfter() {
  // The explicit flag is mandatory and must name the pinned product commit;
  // this check runs before any archive is prepared or built.
  const afterCommit = assertRecordedAfterCommit(AFTER_COMMIT_ARG);

  const beforeRoot = resolve(
    REPO_ROOT,
    process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
  );
  const afterRoot = resolve(
    REPO_ROOT,
    process.env.AFTER_ROOT ?? DEFAULT_AFTER_ROOT,
  );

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
  const beforeTree = computeProductTreeDigest(beforeRoot);
  const afterTree = computeProductTreeDigest(afterRoot);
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
  buildTree(afterRoot, `after (${AFTER_SHORT})`);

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
      renameSync(record.tempPath, record.path);
    }

    const report = {
      baselineCommit: BASELINE_COMMIT,
      baselineShort: BASELINE_SHORT,
      afterCommit,
      afterShort: AFTER_SHORT,
      // Two different facts: `provenance` names the product commits the
      // evidence describes, while `afterBuildTree` names the tree that was
      // actually built and proven equal to that commit's product tree.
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
      engine: engineLabel(ENGINE),
      browserVersion: browser.version(),
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      // Record the exact command including the mandatory --after-commit flag,
      // so copying `captureCommand` reproduces the flag-valid invocation
      // instead of failing the guard.
      captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${afterCommit}`,
      capturedAt: new Date().toISOString(),
      previewPort: AFTER_PORT,
      beforePort: BEFORE_PORT,
      page: GHOSTS_HASH,
      phases: [...PHASES],
      scenarios: [...SCENARIOS],
      context: {
        colorScheme: COLOR_SCHEME,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezoneId: TIMEZONE,
        fixedClock: FIXED_CLOCK,
        desktop: {
          viewport: '1440x1000',
          deviceScaleFactor: 1,
        },
        mobile: {
          viewport: '320x640',
          deviceScaleFactor: 2,
          isMobile: true,
          hasTouch: true,
        },
      },
      viewports: VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
        label,
        width,
        height,
        deviceScaleFactor,
      })),
      seededLedgerKey: LEDGER_KEY,
      seededLedgerVersion: LEDGER_VERSION,
      // Storage order is deliberately unsorted; the rows below prove the page
      // paints the same fixture newest-first.
      seededEntries: SEEDED_ENTRIES,
      expectedSortedAt: EXPECTED_SORTED_AT,
      rows: records.map((record) => ({
        file: record.file,
        phase: record.phase,
        scenario: record.scenario,
        viewport: record.viewport.label,
        deviceScaleFactor: record.viewport.deviceScaleFactor,
        url: record.url,
        png: record.png,
        sha256: record.sha256,
        state: record.state,
        pageErrors: record.pageErrors,
      })),
    };
    writeFileSync(
      join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    published = true;
    console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
  } finally {
    if (!published) {
      for (const record of records) {
        try {
          unlinkSync(record.tempPath);
        } catch {
          // Already renamed or never written.
        }
      }
    }
    await closeCaptureBrowser(browser);
    await stopServer(beforeServer);
    await stopServer(afterServer);
  }
}

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
await captureBeforeAndAfter();
