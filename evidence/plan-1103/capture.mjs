#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1103 (大厅本机幽灵与镇煞结算双动作).
 *
 * The lane proves two #1103 surfaces the way a player sees them, from two real
 * product builds:
 *
 * - `before`: `b206908e` — the main commit before the two child changes
 *   landed. The lobby has no「本机幽灵」block, and the Zhen Sha recording
 *   settlement only offers「复制幽灵链接」.
 * - `after`: `5e3d38d3` — the fixed product commit with the lobby block
 *   (#1122) and the settlement「再打这个影子」link (#1121) merged.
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
 * - `hub`: `localStorage['playground:v1:ghost.history']` holds two valid
 *   versioned entries (an older lost run and a newer won run, deliberately
 *   stored oldest first). The After lobby paints the newest one as the
 *   「本机幽灵」strip right above the「游戏大厅」section, with its result,
 *   duration and「再打一局」replay link; Before paints no strip at all. Both
 *   phases scroll the same anchor: the `#games` heading sits 400 CSS px below
 *   the viewport top on desktop and 420 CSS px on mobile, so the strip (or the
 *   empty space where it is missing) is in frame.
 * - `settlement`: the recording (never replay) Zhen Sha duel is played through
 *   the `?debug=1&seed=7` seam with the fixed block schedule used by the e2e
 *   helpers. The After settlement offers「再打这个影子」beside「复制幽灵链接」;
 *   Before offers only the copy button.
 *
 * Every capture uses dark colour scheme, `reducedMotion: reduce`, `locale:
 * zh-CN`, `timezoneId: UTC` and a fixed clock, at 1440×1000 (DPR 1) and
 * 320×640 (DPR 2) — the two capture targets declared through
 * `--print-capture-targets`.
 *
 * Usage (prepare both archives on the host first, see README.md):
 *
 *   mkdir -p .plan/plan-1103-before .plan/plan-1103-after
 *   git archive b206908e | tar -x -C .plan/plan-1103-before
 *   git archive 5e3d38d3 | tar -x -C .plan/plan-1103-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1103/capture.mjs \
 *     --after-commit 5e3d38d3b6af667f572501649d95783c9e74e230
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
  settleCapturePaint,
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

const SCRIPT_NAME = 'evidence/plan-1103/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1103';
const DEFAULT_PREVIEW_PORT = 4218;
const DEFAULT_BEFORE_ROOT = '.plan/plan-1103-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-1103-after';
const BASELINE_COMMIT = BEFORE_PRODUCT_COMMIT;
const BASELINE_SHORT = BASELINE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_PRODUCT_COMMIT.slice(0, 8);

/** The two routes under test. */
const HUB_HASH = '#/';
const SETTLEMENT_HASH = '#/games/zhen-sha?debug=1&seed=7';
const HUB_TITLE = 'Playground Arcade · 共享游戏框架与六款游戏';

/** Deterministic local ghost ledger fixture (the same shape the app writes). */
const LEDGER_KEY = 'playground:v1:ghost.history';
const LEDGER_VERSION = 1;
const DAY = 86_400_000;
const BASE_AT = Date.UTC(2026, 11, 10, 12, 0, 0);
const NEWER_AT = BASE_AT + 2 * DAY;
const OLDER_AT = BASE_AT;

/** Both phases and every PNG share this clock, timezone and locale. */
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const TIMEZONE = 'UTC';
const LOCALE = 'zh-CN';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';

/**
 * The fixed winning schedule used by `tests/e2e/zhen-sha-helpers.ts`:
 * three perfect parries at ticks 180 / 360 / 540, then charge + strike inside
 * the break. The debug seam owns time, so the duel never depends on frame
 * pacing.
 */
const SETTLEMENT_SEED = 7;
const SETTLEMENT_OPENING_TICKS = 180;
const SETTLEMENT_INPUTS = [
  'step:180',
  'block',
  'step:1',
  'step:179',
  'block',
  'step:1',
  'step:179',
  'block',
  'step:1',
  'charge',
  'step:1',
  'strike',
  'step:1',
];

/** Two valid, encodable runs; the lobby must project only the newer one. */
const NEWER_RUN = {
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
const OLDER_RUN = {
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
  result: { status: 'lost', elapsedMs: 3200, perfects: 0 },
};
const SEEDED_ENTRIES = [
  { game: 'zhen-sha', at: OLDER_AT, run: OLDER_RUN },
  { game: 'zhen-sha', at: NEWER_AT, run: NEWER_RUN },
];
const EXPECTED_LATEST = {
  result: 'won',
  resultText: '胜利',
  durationText: '用时 4.76 秒',
  elapsedMs: '4758.333333333333',
};

/** The scroll anchor, in CSS px from the viewport top, for each viewport. */
const HUB_ANCHOR = {
  desktop: 400,
  mobile: 420,
};

const SCENARIOS = ['hub', 'settlement'];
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
  return `${phase}-${scenario === 'hub' ? 'hub-ghost' : 'zhen-sha-settlement'}-${viewport.label}.png`;
}

function pageUrl(origin, scenario) {
  return `${origin}${scenario === 'hub' ? HUB_HASH : SETTLEMENT_HASH}`;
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

/** Seed the two deterministic lobby ledger entries before the app runs. */
async function seedLedger(context) {
  await context.addInitScript(
    ({ key, version, entries }) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({ version, entries }),
      );
    },
    {
      key: LEDGER_KEY,
      version: LEDGER_VERSION,
      entries: SEEDED_ENTRIES,
    },
  );
}

/** Wait for the first shared paint: fonts, the page h1, then a settle. */
async function waitForPageReady(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({ state: 'visible', timeout: 20_000 });
  await settleCapturePaint(page);
}

/**
 * Scroll the lobby so the same anchor is in frame in both phases.
 *
 * `#games` exists in both builds; keeping its heading at a fixed viewport top
 * makes the After「本机幽灵」strip (which sits immediately above the section)
 * visible, and shows the identical region without it in Before.
 */
async function scrollHubToAnchor(page, anchor) {
  const result = await page.evaluate((targetTop) => {
    const games = document.querySelector('#games');
    if (!(games instanceof HTMLElement)) {
      throw new Error('the lobby #games section is missing');
    }
    const pageTop = games.getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, Math.max(0, pageTop - targetTop));
    return {
      pageTop,
      scrollY: window.scrollY,
      gamesTop: games.getBoundingClientRect().top,
    };
  }, anchor);
  await settleCapturePaint(page);
  return result;
}

/** Play the fixed winning recording duel through the production debug seam. */
async function playFixedWin(page) {
  const state = await page.evaluate(() => {
    const api = window.__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(180);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.input('charge');
    api.step(1);
    api.input('strike');
    api.step(1);
    return api.getState();
  });
  await page.locator('[data-testid="settlement"]').waitFor({
    state: 'visible',
    timeout: 20_000,
  });
  await page.locator('[data-testid="ghost-action"]').waitFor({
    state: 'visible',
    timeout: 20_000,
  });
  await settleCapturePaint(page);
  return state;
}

/**
 * Scroll the settlement overlay until its ghost action row is fully in frame.
 *
 * On desktop 1440x1000 the settlement card is taller than the 9:14 game stage
 * and the overlay clips its bottom, so without this the「复制幽灵链接」row
 * (and, in After, the「再打这个影子」link beside it) never reaches the PNG.
 * Both phases have exactly one 44px ghost row, so the same scroll offset is
 * applied to both and the comparison stays identical apart from the actions.
 * The mobile overlay is fixed to the viewport and needs no scroll.
 */
async function scrollSettlementToActions(page) {
  const metrics = await page.evaluate(() => {
    const overlay = document.querySelector('[data-testid="overlay"]');
    const action = document.querySelector('[data-testid="ghost-action"]');
    if (!(overlay instanceof HTMLElement) || !(action instanceof HTMLElement)) {
      throw new Error('the settlement overlay or its ghost action row is missing');
    }
    const overlayBox = overlay.getBoundingClientRect();
    const actionBox = action.getBoundingClientRect();
    const padding = 14;
    const overflow = actionBox.bottom - (overlayBox.bottom - padding);
    const before = overlay.scrollTop;
    if (overflow > 0) {
      overlay.scrollTop = before + overflow;
    }
    return {
      overlayBeforeScrollTop: before,
      overlayScrollTop: overlay.scrollTop,
      overlayScrollHeight: overlay.scrollHeight,
      overlayClientHeight: overlay.clientHeight,
    };
  });
  await settleCapturePaint(page);
  return metrics;
}

function readHubState(page, anchor) {
  return page.evaluate(
    ({ ledgerKey, expectedAnchor }) => {
      const textOf = (element) =>
        element?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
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
      const control = (element) => {
        if (!(element instanceof HTMLElement)) {
          return null;
        }
        const style = window.getComputedStyle(element);
        return {
          tag: element.tagName,
          text: textOf(element),
          href: element.getAttribute('href'),
          hidden: element.hidden,
          display: style.display,
          box: rectOf(element),
        };
      };
      const block = document.querySelector('[data-testid="hub-ghost"]');
      const duration = block?.querySelector(
        '[data-testid="hub-ghost-duration"]',
      );
      const games = document.querySelector('#games');
      let storedLedger = null;
      try {
        storedLedger = window.localStorage.getItem(ledgerKey);
      } catch {
        storedLedger = null;
      }
      return {
        scenario: 'hub',
        route: document.querySelector('#app')?.dataset.route ?? null,
        title: document.title,
        h1: textOf(document.querySelector('h1')),
        h1Count: document.querySelectorAll('h1').length,
        bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
        blockCount: document.querySelectorAll('[data-testid="hub-ghost"]')
          .length,
        replayCount: document.querySelectorAll(
          '[data-testid="hub-ghost-replay"]',
        ).length,
        block:
          block === null
            ? null
            : {
                result: block.dataset.result ?? null,
                text: textOf(block),
                resultText: textOf(
                  block.querySelector('[data-testid="hub-ghost-result"]'),
                ),
                durationText: textOf(duration),
                elapsedMs: duration?.getAttribute('data-elapsed-ms') ?? null,
                replay: control(
                  block.querySelector('[data-testid="hub-ghost-replay"]'),
                ),
                box: rectOf(block),
              },
        gamesTop: games === null ? null : games.getBoundingClientRect().top,
        expectedGamesTop: expectedAnchor,
        storedLedger,
        prefersReducedMotion: window.matchMedia(
          '(prefers-reduced-motion: reduce)',
        ).matches,
        scrollY: window.scrollY,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    },
    { ledgerKey: LEDGER_KEY, expectedAnchor: anchor },
  );
}

function readSettlementState(page) {
  return page.evaluate(() => {
    const textOf = (element) =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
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
    const control = (element) => {
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      const style = window.getComputedStyle(element);
      return {
        tag: element.tagName,
        text: textOf(element),
        href: element.getAttribute('href'),
        hidden: element.hidden,
        display: style.display,
        box: rectOf(element),
      };
    };
    const game = document.querySelector('.zhen-sha-game');
    const overlay = document.querySelector('[data-testid="overlay"]');
    const stage = document.querySelector('[data-testid="zhen-sha-stage"]');
    const settlement = document.querySelector('[data-testid="settlement"]');
    const actionGroup = document.querySelector('[data-testid="ghost-action"]');
    const replay = document.querySelector('[data-testid="ghost-replay"]');
    const button = document.querySelector('[data-testid="ghost-button"]');
    const hitAt = (element) => {
      if (!(element instanceof Element)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return Boolean(hit?.closest('[data-testid="ghost-action"]'));
    };
    const api = window.__playground;
    const debug =
      api?.gameId === 'zhen-sha'
        ? {
            status: api.getState().status,
            perfects: api.getState().perfects,
            elapsedMs: api.getState().elapsedMs,
            seed: api.getState().seed,
            ghostMode: api.getState().ghost?.mode ?? null,
            settlementOpen: api.getState().settlement !== null,
          }
        : null;
    let storedLedger = null;
    try {
      storedLedger = window.localStorage.getItem(
        'playground:v1:ghost.history',
      );
    } catch {
      storedLedger = null;
    }
    return {
      scenario: 'settlement',
      title: document.title,
      h1: textOf(document.querySelector('h1')),
      h1Count: document.querySelectorAll('h1').length,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
      gameStatus: game?.dataset.status ?? null,
      overlayHidden: overlay?.hidden ?? null,
      settlementCount: document.querySelectorAll('[data-testid="settlement"]')
        .length,
      settlement:
        settlement === null
          ? null
          : {
              group: control(settlement),
              title: textOf(
                settlement.querySelector('[data-testid="overlay-title"]'),
              ),
              perfects: textOf(
                settlement.querySelector('[data-testid="settlement-perfects"]'),
              ),
              elapsed: textOf(
                settlement.querySelector('[data-testid="settlement-elapsed"]'),
              ),
              box: rectOf(settlement),
            },
      overlayBox: rectOf(overlay),
      stageBox: rectOf(stage),
      overlayScrollTop: overlay?.scrollTop ?? null,
      overlayScrollHeight: overlay?.scrollHeight ?? null,
      overlayClientHeight: overlay?.clientHeight ?? null,
      ghostActionBox: rectOf(actionGroup),
      hitTest: {
        replay: hitAt(replay),
        button: hitAt(button),
      },
      ghostActionCount: document.querySelectorAll(
        '[data-testid="ghost-action"]',
      ).length,
      ghostReplayCount: document.querySelectorAll(
        '[data-testid="ghost-replay"]',
      ).length,
      ghostButtonCount: document.querySelectorAll(
        '[data-testid="ghost-button"]',
      ).length,
      replay: control(replay),
      button: control(button),
      debug,
      storedLedger,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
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

function assertCommon(record) {
  const { state, viewport, png } = record;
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
}

function assertBoxInViewport(box, viewport, name, label) {
  if (box === null) {
    throw new Error(`${name}: ${label} has no box`);
  }
  if (box.width === 0 || box.height === 0) {
    throw new Error(`${name}: ${label} is not painted`);
  }
  if (
    box.x < -0.5 ||
    box.y < -0.5 ||
    box.right > viewport.width + 0.5 ||
    box.bottom > viewport.height + 0.5
  ) {
    throw new Error(
      `${name}: ${label} is outside the ${viewport.width}x${viewport.height} ` +
        `viewport: ${JSON.stringify(box)}`,
    );
  }
}

function assertLedgerIntact(state, name) {
  if (state.storedLedger === null) {
    throw new Error(`${name}: the seeded ghost ledger disappeared`);
  }
  const stored = JSON.parse(state.storedLedger);
  if (
    stored.version !== LEDGER_VERSION ||
    stored.entries.length !== SEEDED_ENTRIES.length
  ) {
    throw new Error(
      `${name}: the page mutated the seeded ledger ` +
        `(${state.storedLedger.slice(0, 160)})`,
    );
  }
}

function assertHub(record) {
  const { state, phase, viewport } = record;
  const name = record.file;
  if (state.route !== 'home') {
    throw new Error(`${name}: expected the home route, got ${String(state.route)}`);
  }
  if (state.h1 === null || !state.h1.includes('一块画布')) {
    throw new Error(`${name}: unexpected lobby h1 ${String(state.h1)}`);
  }
  if (state.title !== HUB_TITLE) {
    throw new Error(`${name}: unexpected lobby document.title ${state.title}`);
  }
  if (state.gamesTop === null) {
    throw new Error(`${name}: the lobby #games section is missing`);
  }
  const anchor = HUB_ANCHOR[viewport.kind];
  if (Math.abs(state.gamesTop - anchor) > 2) {
    throw new Error(
      `${name}: the #games anchor is at ${state.gamesTop}px, expected ${anchor}px`,
    );
  }
  assertLedgerIntact(state, name);

  if (phase === 'before') {
    if (state.blockCount !== 0 || state.replayCount !== 0) {
      throw new Error(
        `${name}: Before must not paint the lobby ghost block ` +
          `(${state.blockCount} blocks, ${state.replayCount} replay links)`,
      );
    }
    if (state.bodyText.includes('本机幽灵')) {
      throw new Error(`${name}: Before must not mention 本机幽灵`);
    }
    return;
  }

  if (state.blockCount !== 1 || state.block === null) {
    throw new Error(
      `${name}: After must paint exactly one lobby ghost block, ` +
        `got ${state.blockCount}`,
    );
  }
  const block = state.block;
  if (block.result !== EXPECTED_LATEST.result) {
    throw new Error(
      `${name}: the lobby ghost result is ${String(block.result)}, ` +
        `expected ${EXPECTED_LATEST.result}`,
    );
  }
  if (block.resultText !== EXPECTED_LATEST.resultText) {
    throw new Error(
      `${name}: the lobby ghost result label is ${String(block.resultText)}, ` +
        `expected ${EXPECTED_LATEST.resultText}`,
    );
  }
  if (block.durationText !== EXPECTED_LATEST.durationText) {
    throw new Error(
      `${name}: the lobby ghost duration is ${String(block.durationText)}, ` +
        `expected ${EXPECTED_LATEST.durationText}`,
    );
  }
  if (block.elapsedMs !== EXPECTED_LATEST.elapsedMs) {
    throw new Error(
      `${name}: the lobby ghost elapsed is ${String(block.elapsedMs)}, ` +
        `expected ${EXPECTED_LATEST.elapsedMs}`,
    );
  }
  if (block.text === null || !block.text.includes('本机幽灵')) {
    throw new Error(`${name}: the lobby block is missing「本机幽灵」`);
  }
  if (!block.text.includes('最近一局')) {
    throw new Error(`${name}: the lobby block is missing「最近一局」`);
  }
  if (block.text.includes('失败')) {
    throw new Error(`${name}: the older lost run leaked into the lobby block`);
  }
  const replay = block.replay;
  if (
    replay === null ||
    replay.tag !== 'A' ||
    replay.href === null ||
    !replay.href.startsWith('#/games/zhen-sha?ghost=') ||
    !(replay.text ?? '').includes('再打一局')
  ) {
    throw new Error(
      `${name}: unexpected lobby replay link ${JSON.stringify(replay)}`,
    );
  }
  assertBoxInViewport(block.box, viewport, name, 'the lobby ghost block');
  assertBoxInViewport(replay.box, viewport, name, 'the lobby replay link');
  if (viewport.kind === 'mobile' && replay.box.height < 44) {
    throw new Error(
      `${name}: the lobby replay target is ${replay.box.height}px high, ` +
        'expected >= 44px',
    );
  }
}

function assertSettlement(record) {
  const { state, phase, viewport } = record;
  const name = record.file;
  if (state.h1 === null || !state.h1.includes('镇煞')) {
    throw new Error(`${name}: unexpected game h1 ${String(state.h1)}`);
  }
  if (!state.title.includes('Playground Arcade')) {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.gameStatus !== 'won') {
    throw new Error(`${name}: expected a won duel, got ${String(state.gameStatus)}`);
  }
  if (state.overlayHidden !== false) {
    throw new Error(`${name}: the settlement overlay is not open`);
  }
  if (state.settlementCount !== 1 || state.settlement === null) {
    throw new Error(
      `${name}: expected exactly one settlement, got ${state.settlementCount}`,
    );
  }
  if (state.settlement.title !== '一棍定魂') {
    throw new Error(
      `${name}: unexpected settlement title ${String(state.settlement.title)}`,
    );
  }
  if (state.debug === null) {
    throw new Error(`${name}: the zhen-sha debug seam is not available`);
  }
  if (state.debug.status !== 'won' || state.debug.settlementOpen !== true) {
    throw new Error(
      `${name}: unexpected debug settlement state ${JSON.stringify(state.debug)}`,
    );
  }
  if (state.debug.ghostMode !== 'recording') {
    throw new Error(
      `${name}: expected a recording duel, got ghost mode ` +
        `${String(state.debug.ghostMode)}`,
    );
  }
  if (state.debug.seed !== SETTLEMENT_SEED) {
    throw new Error(
      `${name}: unexpected duel seed ${String(state.debug.seed)}`,
    );
  }
  if (state.debug.perfects !== 3) {
    throw new Error(
      `${name}: expected 3 perfect parries, got ${String(state.debug.perfects)}`,
    );
  }
  if (state.storedLedger === null) {
    throw new Error(`${name}: the recorded duel did not reach the ghost ledger`);
  }
  const stored = JSON.parse(state.storedLedger);
  if (
    stored.version !== LEDGER_VERSION ||
    stored.entries.length !== 1 ||
    stored.entries[0].run.result.status !== 'won'
  ) {
    throw new Error(
      `${name}: unexpected recorded ghost ledger ` +
        `(${state.storedLedger.slice(0, 160)})`,
    );
  }
  if (state.ghostActionCount !== 1) {
    throw new Error(
      `${name}: expected one ghost action group, got ${state.ghostActionCount}`,
    );
  }
  if (state.ghostButtonCount !== 1 || state.button === null) {
    throw new Error(
      `${name}: expected the 复制幽灵链接 button, got ${state.ghostButtonCount}`,
    );
  }
  if (state.button.text !== '复制幽灵链接') {
    throw new Error(
      `${name}: unexpected copy action text ${String(state.button.text)}`,
    );
  }
  if (state.button.hidden || state.button.display === 'none') {
    throw new Error(`${name}: the copy action is hidden`);
  }
  assertBoxInViewport(state.button.box, viewport, name, 'the copy button');
  if (state.overlayBox === null || state.ghostActionBox === null) {
    throw new Error(`${name}: the settlement overlay or ghost action row is missing`);
  }
  if (
    state.ghostActionBox.y < state.overlayBox.y - 0.5 ||
    state.ghostActionBox.bottom > state.overlayBox.bottom + 0.5
  ) {
    throw new Error(
      `${name}: the ghost action row is clipped by the settlement overlay ` +
        `(row ${JSON.stringify(state.ghostActionBox)}, ` +
        `overlay ${JSON.stringify(state.overlayBox)})`,
    );
  }
  if (state.hitTest.button !== true) {
    throw new Error(`${name}: the copy button is not hit-testable at its centre`);
  }
  if (phase === 'after' && state.hitTest.replay !== true) {
    throw new Error(
      `${name}: the 再打这个影子 link is not hit-testable at its centre`,
    );
  }

  if (phase === 'before') {
    if (state.ghostReplayCount !== 0) {
      throw new Error(
        `${name}: Before must not paint 再打这个影子 ` +
          `(${state.ghostReplayCount} replay links)`,
      );
    }
    if (state.bodyText.includes('再打这个影子')) {
      throw new Error(`${name}: Before must not mention 再打这个影子`);
    }
    return;
  }

  if (state.ghostReplayCount !== 1 || state.replay === null) {
    throw new Error(
      `${name}: After must paint exactly one 再打这个影子 link, ` +
        `got ${state.ghostReplayCount}`,
    );
  }
  const replay = state.replay;
  if (
    replay.tag !== 'A' ||
    replay.text !== '再打这个影子' ||
    replay.href === null ||
    !replay.href.startsWith('#/games/zhen-sha?ghost=')
  ) {
    throw new Error(
      `${name}: unexpected settlement replay link ${JSON.stringify(replay)}`,
    );
  }
  if (replay.hidden || replay.display === 'none') {
    throw new Error(`${name}: the 再打这个影子 link is hidden`);
  }
  assertBoxInViewport(replay.box, viewport, name, 'the 再打这个影子 link');
  if (viewport.kind === 'mobile') {
    if (replay.box.height < 44) {
      throw new Error(
        `${name}: the 再打这个影子 target is ${replay.box.height}px high, ` +
          'expected >= 44px',
      );
    }
    if (state.button.box.height < 44) {
      throw new Error(
        `${name}: the 复制幽灵链接 target is ${state.button.box.height}px high, ` +
          'expected >= 44px',
      );
    }
  }
}

function assertRecord(record) {
  assertCommon(record);
  if (record.scenario === 'hub') {
    assertHub(record);
  } else {
    assertSettlement(record);
  }
}

async function capture(browser, origin, phase, scenario, viewport) {
  const file = shotName(phase, scenario, viewport);
  const path = join(EVIDENCE_DIR, file);
  const tempPath = `${path}.tmp`;
  const context = await createViewportContext(browser, viewport);
  const pageErrors = [];
  try {
    if (scenario === 'hub') {
      await seedLedger(context);
    }
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));
    await page.goto(pageUrl(origin, scenario), { waitUntil: 'networkidle' });
    await waitForPageReady(page);
    let scroll = null;
    if (scenario === 'hub') {
      scroll = await scrollHubToAnchor(page, HUB_ANCHOR[viewport.kind]);
      const state = await readHubState(page, HUB_ANCHOR[viewport.kind]);
      await page.screenshot({
        path: tempPath,
        type: 'png',
        fullPage: false,
        animations: 'disabled',
      });
      return await finishRecord({
        file,
        path,
        tempPath,
        phase,
        scenario,
        viewport,
        url: pageUrl(origin, scenario),
        state: { ...scroll, ...state },
        pageErrors,
      });
    }
    await playFixedWin(page);
    const overlayScroll = await scrollSettlementToActions(page);
    const state = { ...overlayScroll, ...(await readSettlementState(page)) };
    await page.screenshot({
      path: tempPath,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    return await finishRecord({
      file,
      path,
      tempPath,
      phase,
      scenario,
      viewport,
      url: pageUrl(origin, scenario),
      state,
      pageErrors,
    });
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

async function finishRecord(record) {
  const png = pngSize(record.tempPath);
  const digest = sha256(record.tempPath);
  const completed = { ...record, png, sha256: digest };
  assertRecord(completed);
  console.log(
    JSON.stringify({
      file: completed.file,
      phase: completed.phase,
      scenario: completed.scenario,
      viewport: completed.viewport.label,
      dpr: completed.viewport.deviceScaleFactor,
      png: completed.png,
      sha256: completed.sha256,
      h1: completed.state.h1,
      hubGhost: completed.state.blockCount ?? null,
      ghostActions:
        completed.state.ghostActionCount === undefined
          ? null
          : {
              group: completed.state.ghostActionCount,
              replay: completed.state.ghostReplayCount,
              copy: completed.state.ghostButtonCount,
            },
    }),
  );
  return completed;
}

async function capturePhase(browser, origin, phase, records) {
  for (const scenario of SCENARIOS) {
    for (const viewport of VIEWPORTS) {
      records.push(await capture(browser, origin, phase, scenario, viewport));
    }
  }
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
    await capturePhase(browser, BEFORE_ORIGIN, 'before', records);
    await stopServer(beforeServer);
    beforeServer = null;

    afterServer = startPreview(afterRoot, AFTER_PORT);
    await waitForPreviewServer(afterServer, {
      origin: AFTER_ORIGIN,
      port: AFTER_PORT,
      timeoutMs: 60_000,
    });
    await capturePhase(browser, AFTER_ORIGIN, 'after', records);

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
      pages: {
        hub: HUB_HASH,
        settlement: SETTLEMENT_HASH,
      },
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
      hubAnchor: { ...HUB_ANCHOR },
      fixtures: {
        ledger: {
          key: LEDGER_KEY,
          version: LEDGER_VERSION,
          entries: SEEDED_ENTRIES,
          expectedLatest: EXPECTED_LATEST,
        },
        settlement: {
          url: SETTLEMENT_HASH,
          seed: SETTLEMENT_SEED,
          openingTicks: SETTLEMENT_OPENING_TICKS,
          inputs: [...SETTLEMENT_INPUTS],
          expectedStatus: 'won',
          expectedPerfects: 3,
        },
      },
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
