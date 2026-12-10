#!/usr/bin/env node
/**
 * Before / After evidence for Issue #969: the `#/records` action area gains
 * the「成就墙」entry and the lobby game cards gain the「成就 n/2」progress line.
 *
 * Before is `636f1ae6`, the main commit before the records-entry work item and
 * the lobby achievement-line work item merged: neither page shows the new
 * element. After is the product commit recorded in `capture-report.json`,
 * which contains both merged UI changes.
 *
 * Two scenes are captured in the same fixed capture container with the same
 * context for every screenshot: 1440x1000 and 320x640 at DPR 1, dark colour
 * scheme, `reducedMotion: reduce`, `locale: zh-CN`, UTC and a fixed clock. Both
 * phases use the same wait sequence (`goto` with `networkidle`, the scene's
 * page marker visible — `[data-testid="records-page"]` or
 * `[data-testid="game-card-snake"]` — `document.fonts.ready`, then a 300 ms
 * paint settle). The post-capture assertions, not the wait, check the page's
 * single `h1`.
 *
 * - records: `#/records` with a fresh profile, framed on the action area. It
 *   captures the Before / After difference of the「成就墙」entry. The viewport
 *   screenshot is exactly the named viewport.
 * - lobby: `#/` with the same seeded `achievement.progress` (snake 1 play,
 *   tetris 10 plays). It captures the Before / After difference of the two
 *   game cards'「成就 n/2」line. The screenshot is clipped to the page band
 *   that holds the snake and tetris cards at the named viewport width, so a
 *   narrow viewport can still show both cards with their achievement lines.
 *
 * Prepare the two pinned source trees on the host first, because the capture
 * container cannot run git against this worktree's `.git` file:
 *
 *   mkdir -p .plan/plan-969-entry-before .plan/plan-969-entry-after
 *   git archive 636f1ae63869f66f332ce85c6efbb5583236be89 | tar -x -C .plan/plan-969-entry-before
 *   git archive <after-commit> | tar -x -C .plan/plan-969-entry-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-969-entry/capture.mjs \
 *     --after-commit <after-commit>
 *
 * `--after-commit` must name the product commit the After screenshots describe;
 * the script validates it and checks both prepared trees for their expected
 * source markers before building, so a drifted archive fails instead of being
 * labelled with the wrong commit. The exception is an explicit *new*
 * `--after-commit`: that re-derives the After manifest from the prepared tree
 * (the host must have extracted the new commit first), so the flag can record a
 * new head instead of failing on the old manifest label. Without the flag the
 * prepared `.plan/plan-969-entry-after-commit` marker or the committed report's
 * `afterCommit` supplies the same value, so the bare documented command can
 * be re-run from a clean checkout.
 *
 * No product source, screenshot or count document is modified by this task; the
 * evidence directory, the shared product-tree provenance helper it uses, and
 * their unit tests are the whole deliverable.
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
  ensureProductTreeManifest,
  readProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-969-entry/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-969-entry';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4352;
const BEFORE_ROOT = '.plan/plan-969-entry-before';
const AFTER_ROOT = '.plan/plan-969-entry-after';
const BEFORE_MANIFEST_NAME = 'before-product-tree.json';
const AFTER_MANIFEST_NAME = 'after-product-tree.json';
const AFTER_COMMIT_FILE = '.plan/plan-969-entry-after-commit';
const BASELINE_COMMIT = '636f1ae63869f66f332ce85c6efbb5583236be89';
const BASELINE_SHORT = '636f1ae6';
const FIXED_CLOCK = '2026-12-09T12:00:00Z';
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;
const PNG_SIGNATURE = '89504e470d0a1a0a';

/** The records page is recorded as the named viewport. */
const RECORDS_SCENE = Object.freeze({
  id: 'records',
  hash: '#/records',
  mode: 'viewport',
});
/**
 * The lobby capture is clipped to the two fixed game cards so both the snake
 * and tetris「成就 n/2」lines fit in one image at 320x640 too.
 */
const LOBBY_SCENE = Object.freeze({
  id: 'lobby',
  hash: '#/',
  mode: 'two-card-crop',
});
const SCENES = Object.freeze([RECORDS_SCENE, LOBBY_SCENE]);

const VIEWPORTS = Object.freeze([
  { label: '1440x1000', width: 1440, height: 1000 },
  // DPR stays 1 so every records PNG is exactly the CSS viewport.
  { label: '320x640', width: 320, height: 640 },
]);

/** Namespaced key the lobby reads; the seed is the same in both phases. */
const ACHIEVEMENT_PROGRESS_KEY = 'playground:v1:achievement.progress';
/**
 * Two tracked games with different counts so the After cards show a partial
 * `成就 1/2` (snake) and a complete `成就 2/2` (tetris) line. The other four
 * tracked games stay at `0/2`, and the blank canvas never has a line.
 */
const SEEDED_PROGRESS = Object.freeze({
  version: 1,
  plays: Object.freeze({
    snake: 1,
    tetris: 10,
    '2048': 0,
    breakout: 0,
    minesweeper: 0,
    'zhen-sha': 0,
  }),
  dailyDays: 0,
});
const SEEDED_PROGRESS_JSON = JSON.stringify(SEEDED_PROGRESS);
const ACHIEVEMENT_LINE_COUNT = 6;
const SNAKE_LINE = '成就 1/2';
const TETRIS_LINE = '成就 2/2';

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/**
 * Optional explicit After product commit, read from `--after-commit <sha>` or
 * `--after-commit=<sha>`.
 *
 * The shared parser accepts both forms, so the equals form is not silently
 * ignored and a malformed value throws before the capture-target declaration
 * or any build. An absent option stays `null` so {@link resolveAfterCommit}
 * keeps its prepared-marker fallback.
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
 * Precedence: explicit `--after-commit` (either form), then the prepared
 * marker for container runs, then the previously committed report's
 * `afterCommit`. The report fallback is what makes the documented bare
 * `npm run screenshots:container -- evidence/plan-969-entry/capture.mjs`
 * re-capture work without extra flags: the committed report already names the
 * product head and the committed manifest verifies it. To capture a different
 * head, pass the flag and the report is rewritten together with the evidence.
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
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/i.test(commit)) {
    throw new Error(
      `Pass --after-commit <40-hex sha>, write it to ${AFTER_COMMIT_FILE}, or ` +
        `keep a committed ${EVIDENCE_DIR}/${REPORT_NAME} with an afterCommit. ` +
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

  const records = readFileSync(join(root, 'src/app/records-page.ts'), 'utf8');
  const hub = readFileSync(join(root, 'src/app/hub.ts'), 'utf8');
  const app = readFileSync(join(root, 'src/app/app.ts'), 'utf8');
  if (phaseId === 'before') {
    if (records.includes('enter-achievements')) {
      throw new Error(
        `before: ${displayRoot(root)} already renders the records achievements ` +
          `entry; it is not ${BASELINE_SHORT}.`,
      );
    }
    if (hub.includes('game-card-achievements')) {
      throw new Error(
        `before: ${displayRoot(root)} already renders the lobby achievement ` +
          `line; it is not ${BASELINE_SHORT}.`,
      );
    }
    if (app.includes('read-only projection of the stored achievement progress')) {
      throw new Error(
        `before: ${displayRoot(root)} already passes progress to renderHub; it ` +
          `is not ${BASELINE_SHORT}.`,
      );
    }
  } else {
    for (const marker of [
      'data-testid="enter-achievements"',
    ]) {
      if (!records.includes(marker)) {
        throw new Error(
          `after: ${displayRoot(root)} is missing the expected records marker ` +
            `${JSON.stringify(marker)}.`,
        );
      }
    }
    for (const marker of ['game-card-achievements', '成就 ${summary.unlocked}/${summary.total}']) {
      if (!hub.includes(marker)) {
        throw new Error(
          `after: ${displayRoot(root)} is missing the expected lobby marker ` +
            `${JSON.stringify(marker)}.`,
        );
      }
    }
    if (!app.includes('read-only projection of the stored achievement progress')) {
      throw new Error(
        `after: ${displayRoot(root)} does not pass stored progress to renderHub; ` +
          `it is not ${AFTER_COMMIT.slice(0, 8)}.`,
      );
    }
  }
  linkSharedDependencies(root);
}

/**
 * Compute, or re-check, one phase's product-tree provenance.
 *
 * The capture container cannot run `git rev-parse`, so a commit flag alone is
 * just a label. Hashing the exact product inputs proves the tree that gets
 * built is the recorded commit, and a committed manifest lets a later re-run
 * fail with every added / removed / modified path when the archive drifts.
 *
 * An explicit `--after-commit` is a request to record a new After head, so the
 * committed After manifest is regenerated under that commit instead of failing
 * its old label. The host must have extracted the After archive for that commit
 * first; the regenerated manifest records the tree it actually hashed.
 */
function ensureProvenance(root, phaseId) {
  const manifestName =
    phaseId === 'before' ? BEFORE_MANIFEST_NAME : AFTER_MANIFEST_NAME;
  const commit = phaseId === 'before' ? BASELINE_COMMIT : AFTER_COMMIT;
  const manifestPath = join(REPO_ROOT, EVIDENCE_DIR, manifestName);
  const refreshOnCommitChange =
    phaseId === 'after' && AFTER_COMMIT_ARG !== null;
  // The container cannot prove which commit the prepared tree came from, so
  // make an explicit relabel visible in the capture log instead of silent.
  if (refreshOnCommitChange && existsSync(manifestPath)) {
    const recordedCommit = readProductTreeManifest(manifestPath).commit;
    if (recordedCommit !== commit) {
      console.warn(
        `${manifestName}: refreshing ${recordedCommit.slice(0, 8)} -> ` +
          `${commit.slice(0, 8)} from the prepared After tree; re-extract ` +
          'that tree for the new head if it has not been replaced.',
      );
    }
  }
  return ensureProductTreeManifest(root, manifestPath, {
    commit,
    refreshOnCommitChange,
    label: `the committed product tree ${commit.slice(0, 8)}`,
    recovery:
      `Re-extract ${commit} into ${displayRoot(root)} or update ` +
      `${EVIDENCE_DIR}/${manifestName} together with the commit:`,
  });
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
 * Seed the achievement progress, then record the app's storage mutations.
 *
 * The seed proves both phases render the same stored state. The write probe is
 * installed after the seed so the report can prove the lobby render itself is
 * read-only: no `playground:v1:` key is written after the initial seed.
 */
async function seedAchievementProgress(context) {
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
      const writes = [];
      Object.defineProperty(window, '__playgroundWrites', {
        configurable: true,
        value: writes,
      });
      const originalSetItem = Storage.prototype.setItem;
      const originalRemoveItem = Storage.prototype.removeItem;
      Storage.prototype.setItem = function setItem(writeKey, writeValue) {
        writes.push({ op: 'set', key: String(writeKey) });
        return originalSetItem.call(this, writeKey, writeValue);
      };
      Storage.prototype.removeItem = function removeItem(writeKey) {
        writes.push({ op: 'remove', key: String(writeKey) });
        return originalRemoveItem.call(this, writeKey);
      };
    },
    { key: ACHIEVEMENT_PROGRESS_KEY, value: SEEDED_PROGRESS_JSON },
  );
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

/** The records scene is framed on its action area, which is the changed region. */
async function frameRecordsActionArea(page) {
  const actions = page.locator('.records-page__actions');
  await actions.first().waitFor({ state: 'visible', timeout: H1_TIMEOUT_MS });
  await actions.first().scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, -24));
  await page.waitForTimeout(SETTLE_MS / 3);
}

/**
 * The clip rectangle that holds the snake and tetris cards, in page
 * coordinates, with the viewport width preserved.
 *
 * The two cards are the evidence subject; clipping their band keeps both
 * achievement lines in one capture at 320x640, where the cards stack instead
 * of sharing a row.
 */
async function lobbyClip(page, viewport) {
  return page.evaluate(({ width }) => {
    const cardBox = (testId) => {
      const element = document.querySelector(`[data-testid="${testId}"]`);
      if (!(element instanceof HTMLElement)) {
        throw new Error(`missing lobby card ${testId}`);
      }
      return element.getBoundingClientRect();
    };
    const snake = cardBox('game-card-snake');
    const tetris = cardBox('game-card-tetris');
    const margin = 24;
    const top = Math.max(0, Math.min(snake.top, tetris.top) - margin);
    const bottom = Math.min(
      document.documentElement.scrollHeight,
      Math.max(snake.bottom, tetris.bottom) + margin,
    );
    return {
      x: 0,
      y: Math.round(top + window.scrollY),
      width: Math.min(width, document.documentElement.clientWidth),
      height: Math.max(1, Math.round(bottom - top)),
    };
  }, { width: viewport.width });
}

/** Read the visible state the assertions and the report care about. */
async function readState(page, scene) {
  return page.evaluate((sceneId) => {
    const text = (element) =>
      element instanceof HTMLElement
        ? (element.textContent?.replace(/\s+/g, ' ').trim() ?? '')
        : '';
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
    const control = (selector) => {
      const element = document.querySelector(selector);
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      return {
        tag: element.tagName,
        text: text(element),
        href: element.getAttribute('href'),
        disabled:
          element instanceof HTMLButtonElement ? element.disabled : null,
        box: box(element),
      };
    };
    const view = document.querySelector('#view');
    const stored = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) {
        stored[key] = localStorage.getItem(key);
      }
    }
    const achievementLines = [
      ...document.querySelectorAll('[data-testid^="game-card-achievements-"]'),
    ].map((element) => ({
      testId: element.getAttribute('data-testid'),
      text: text(element),
      box: box(element),
    }));
    return {
      scene: sceneId,
      route: document.querySelector('#app')?.dataset.route ?? null,
      className: view?.className ?? null,
      title: document.title,
      h1Count: document.querySelectorAll('#view h1').length,
      h1: text(document.querySelector('#view h1')),
      documentHeight: document.documentElement.scrollHeight,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: window.innerHeight,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      storageWrites: window.__playgroundWrites ?? [],
      stored,
      recordsEntryCount: document.querySelectorAll(
        '[data-testid="enter-achievements"]',
      ).length,
      recordsActionBox: box(document.querySelector('.records-page__actions')),
      recordsEmptyCount: document.querySelectorAll(
        '[data-testid="records-empty"]',
      ).length,
      recordsListCount: document.querySelectorAll(
        '[data-testid="records-list"]',
      ).length,
      exportControl: control('[data-testid="save-export"]'),
      importControl: control('[data-testid="save-import"]'),
      homeControl: control('[data-testid="records-home"]'),
      achievementsEntry: control('[data-testid="enter-achievements"]'),
      snakeCard: control('[data-testid="game-card-snake"]'),
      tetrisCard: control('[data-testid="game-card-tetris"]'),
      blankCard: control('[data-testid="game-card-blank"]'),
      achievementLines,
    };
  }, scene.id);
}

function assertCommon(record) {
  const { name, state, viewport, scene } = record;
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
  if (record.png.width !== viewport.width) {
    throw new Error(
      `${name}: PNG width ${record.png.width} does not match viewport ` +
        `${viewport.label}`,
    );
  }
  if (scene.mode === 'viewport') {
    if (record.png.height !== viewport.height) {
      throw new Error(
        `${name}: PNG height ${record.png.height} does not match viewport ` +
          `${viewport.label}`,
      );
    }
  } else {
    if (record.clip === null) {
      throw new Error(`${name}: the two-card crop rectangle is missing`);
    }
    if (record.clip.width !== viewport.width) {
      throw new Error(
        `${name}: crop width ${record.clip.width} does not preserve the ` +
          `${viewport.label} viewport width`,
      );
    }
    if (record.png.height !== record.clip.height) {
      throw new Error(
        `${name}: PNG height ${record.png.height} does not match the crop ` +
          `height ${record.clip.height}`,
      );
    }
  }
  const signature = readFileSync(record.tempPath).subarray(0, 8).toString('hex');
  if (signature !== PNG_SIGNATURE) {
    throw new Error(`${name}: the screenshot is not a PNG (${signature})`);
  }
}

function assertBoxWithinViewport(box, viewport, name) {
  if (box === null) {
    throw new Error(`${name}: the target box is missing`);
  }
  if (
    box.x < 0 ||
    box.y < 0 ||
    box.right > viewport.width + 0.5 ||
    box.bottom > viewport.height + 0.5
  ) {
    throw new Error(
      `${name}: the target box ${JSON.stringify(box)} is not fully inside ` +
        `${viewport.width}x${viewport.height}`,
    );
  }
}

function assertBoxWithinDocument(box, state, name) {
  if (box === null) {
    throw new Error(`${name}: the target box is missing`);
  }
  if (
    box.x < 0 ||
    box.right > state.clientWidth + 0.5 ||
    box.bottom > state.documentHeight + 0.5
  ) {
    throw new Error(
      `${name}: the target box ${JSON.stringify(box)} lies outside the ` +
        `${state.clientWidth}x${state.documentHeight} document`,
    );
  }
}

function assertRecords(record) {
  const { name, phase, state, viewport } = record;
  if (state.route !== 'records') {
    throw new Error(`${name}: expected the records route, got ${String(state.route)}`);
  }
  if (state.title !== '战绩册 · Playground Arcade') {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.h1 !== '战绩册') {
    throw new Error(`${name}: unexpected h1 ${String(state.h1)}`);
  }
  if (state.recordsEmptyCount !== 1 || state.recordsListCount !== 0) {
    throw new Error(
      `${name}: a fresh profile must render the empty records state ` +
        `(${state.recordsEmptyCount} empty, ${state.recordsListCount} lists)`,
    );
  }
  for (const [label, control] of [
    ['export', state.exportControl],
    ['import', state.importControl],
    ['home', state.homeControl],
  ]) {
    if (control === null || control.box === null) {
      throw new Error(`${name}: the ${label} control is missing`);
    }
  }
  assertBoxWithinViewport(state.recordsActionBox, viewport, `${name} action area`);

  if (phase === 'before') {
    if (state.recordsEntryCount !== 0 || state.achievementsEntry !== null) {
      throw new Error(
        `${name}: Before #/records must not render the「成就墙」entry ` +
          `(${state.recordsEntryCount} found)`,
      );
    }
  } else {
    const entry = state.achievementsEntry;
    if (state.recordsEntryCount !== 1 || entry === null) {
      throw new Error(
        `${name}: After #/records must render exactly one「成就墙」entry, got ` +
          `${state.recordsEntryCount}`,
      );
    }
    if (entry.href !== '#/achievements') {
      throw new Error(`${name}: unexpected achievements href ${String(entry.href)}`);
    }
    if (entry.text !== '成就墙') {
      throw new Error(`${name}: unexpected achievements text ${String(entry.text)}`);
    }
    assertBoxWithinViewport(entry.box, viewport, `${name} 成就墙 entry`);
  }
  if (state.storageWrites.length > 0) {
    throw new Error(
      `${name}: the records page wrote storage: ` +
        state.storageWrites.map((write) => write.key).join(', '),
    );
  }
}

function assertLobby(record) {
  const { name, phase, state } = record;
  if (state.route !== 'home') {
    throw new Error(`${name}: expected the home route, got ${String(state.route)}`);
  }
  if (state.h1 !== '一块画布，无限种玩法。') {
    throw new Error(`${name}: unexpected h1 ${String(state.h1)}`);
  }
  if (state.snakeCard === null || state.tetrisCard === null) {
    throw new Error(`${name}: the snake / tetris cards are missing`);
  }
  if (state.blankCard === null) {
    throw new Error(`${name}: the blank canvas placeholder card is missing`);
  }
  if (state.stored[ACHIEVEMENT_PROGRESS_KEY] !== SEEDED_PROGRESS_JSON) {
    throw new Error(
      `${name}: the seeded achievement progress was not preserved verbatim`,
    );
  }
  const seededWrites = state.storageWrites.filter(
    (write) => write.key === ACHIEVEMENT_PROGRESS_KEY,
  );
  if (seededWrites.length > 0) {
    throw new Error(
      `${name}: the lobby render wrote the achievement progress key`,
    );
  }

  const lines = new Map(
    state.achievementLines.map((line) => [line.testId, line]),
  );
  if (phase === 'before') {
    if (state.achievementLines.length !== 0) {
      throw new Error(
        `${name}: Before lobby cards must not render「成就 n/2」lines, got ` +
          `${state.achievementLines.length}`,
      );
    }
    return;
  }
  if (state.achievementLines.length !== ACHIEVEMENT_LINE_COUNT) {
    throw new Error(
      `${name}: expected ${ACHIEVEMENT_LINE_COUNT} achievement lines, got ` +
        `${state.achievementLines.length}`,
    );
  }
  const snake = lines.get('game-card-achievements-snake');
  const tetris = lines.get('game-card-achievements-tetris');
  if (snake === undefined || snake.text !== SNAKE_LINE) {
    throw new Error(
      `${name}: expected snake「${SNAKE_LINE}」, got ${JSON.stringify(snake?.text)}`,
    );
  }
  if (tetris === undefined || tetris.text !== TETRIS_LINE) {
    throw new Error(
      `${name}: expected tetris「${TETRIS_LINE}」, got ${JSON.stringify(tetris?.text)}`,
    );
  }
  if (lines.has('game-card-achievements-blank')) {
    throw new Error(`${name}: the blank canvas card must not show a line`);
  }
  // Both compared cards sit inside the captured two-card band at every
  // viewport; the band keeps the viewport width but its own height.
  assertBoxWithinDocument(state.snakeCard.box, state, `${name} snake card`);
  assertBoxWithinDocument(state.tetrisCard.box, state, `${name} tetris card`);
  assertBoxWithinDocument(
    lines.get('game-card-achievements-snake')?.box ?? null,
    state,
    `${name} snake achievement line`,
  );
  assertBoxWithinDocument(
    lines.get('game-card-achievements-tetris')?.box ?? null,
    state,
    `${name} tetris achievement line`,
  );
}

/** Capture one scene / phase / viewport; temp paths keep publication atomic. */
async function capture(browser, origin, scene, phase, viewport) {
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  const name = `${phase}-${scene.id}-${viewport.label}.png`;
  const path = join(REPO_ROOT, EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    if (scene.id === 'lobby') {
      await seedAchievementProgress(context);
    }
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));
    await page.goto(`${origin}/${scene.hash}`, {
      waitUntil: 'networkidle',
    });
    await waitForPageReady(
      page,
      scene.id === 'records'
        ? '[data-testid="records-page"]'
        : '[data-testid="game-card-snake"]',
    );
    if (scene.id === 'records') {
      await frameRecordsActionArea(page);
    }
    const state = await readState(page, scene);
    const clip =
      scene.mode === 'two-card-crop' ? await lobbyClip(page, viewport) : null;
    await page.screenshot({
      path: tempPath,
      type: 'png',
      // Playwright trims a `clip` to the *viewport* unless `fullPage` is on,
      // so the two-card band must take the full-page path even though the
      // resulting image is exactly the clip rectangle.
      ...(clip === null ? { fullPage: false } : { fullPage: true, clip }),
      animations: 'disabled',
    });
    const bytes = readFileSync(tempPath);
    return {
      name,
      path,
      tempPath,
      phase,
      scene,
      viewport,
      state,
      clip,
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
  if (record.scene.id === 'records') {
    assertRecords(record);
    return record.phase === 'before'
      ? { common: 'passed', noAchievementsEntry: 'passed' }
      : {
          common: 'passed',
          achievementsEntryVisible: 'passed',
          achievementsHref: 'passed',
        };
  }
  assertLobby(record);
  return record.phase === 'before'
    ? { common: 'passed', noAchievementLines: 'passed' }
    : {
        common: 'passed',
        snakePartialLine: 'passed',
        tetrisCompleteLine: 'passed',
        readOnlyProgress: 'passed',
      };
}

async function capturePhase(browser, origin, scene, phase, sink) {
  for (const viewport of VIEWPORTS) {
    const record = await capture(browser, origin, scene, phase, viewport);
    sink.push(record);
    record.assertions = assertRecord(record);
    console.log(
      JSON.stringify({
        name: record.name,
        scene: scene.id,
        phase,
        viewport: viewport.label,
        png: record.png,
        sha256: record.sha256,
        clip: record.clip,
        h1: record.state.h1,
        recordsEntryCount: record.state.recordsEntryCount,
        achievementLines: record.state.achievementLines.map((line) => line.text),
      }),
    );
  }
}

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });

const beforeRoot = resolve(REPO_ROOT, process.env.BEFORE_ROOT ?? BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, process.env.AFTER_ROOT ?? AFTER_ROOT);
prepareRoot(beforeRoot, 'before');
prepareRoot(afterRoot, 'after');
const beforeManifest = ensureProvenance(beforeRoot, 'before');
const afterManifest = ensureProvenance(afterRoot, 'after');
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
  for (const scene of SCENES) {
    await capturePhase(
      browser,
      `http://127.0.0.1:${BEFORE_PORT}`,
      scene,
      'before',
      records,
    );
  }
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(afterRoot, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: `http://127.0.0.1:${AFTER_PORT}`,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  for (const scene of SCENES) {
    await capturePhase(
      browser,
      `http://127.0.0.1:${AFTER_PORT}`,
      scene,
      'after',
      records,
    );
  }

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    issue: 'yeahdongcn-mk2/playground#969',
    baselineCommit: BASELINE_COMMIT,
    baselineShort: BASELINE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    afterBuildTree: displayRoot(afterRoot),
    provenance: {
      before: {
        commit: beforeManifest.commit,
        productTreeSha256: beforeManifest.productTreeSha256,
        fileCount: beforeManifest.fileCount,
        manifest: BEFORE_MANIFEST_NAME,
      },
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
    theme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    timezone: 'UTC',
    clock: FIXED_CLOCK,
    dpr: 1,
    previewPorts: { before: BEFORE_PORT, after: AFTER_PORT },
    viewports: VIEWPORTS.map((viewport) => ({ ...viewport })),
    scenes: SCENES.map((scene) => ({
      id: scene.id,
      url: scene.hash,
      mode: scene.mode,
    })),
    seededStorage: [
      { key: ACHIEVEMENT_PROGRESS_KEY, value: SEEDED_PROGRESS_JSON },
    ],
    rows: records.map((record) => ({
      file: record.name,
      scene: record.scene.id,
      phase: record.phase,
      source:
        record.phase === 'before'
          ? `${BASELINE_SHORT} (${BASELINE_COMMIT})`
          : `${AFTER_COMMIT.slice(0, 8)} (${AFTER_COMMIT})`,
      url: record.scene.hash,
      mode: record.scene.mode,
      clip: record.clip,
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
        title: record.state.title,
        h1: record.state.h1,
        documentHeight: record.state.documentHeight,
        scrollWidth: record.state.scrollWidth,
        clientWidth: record.state.clientWidth,
        recordsEntryCount: record.state.recordsEntryCount,
        recordsEmptyCount: record.state.recordsEmptyCount,
        recordsListCount: record.state.recordsListCount,
        recordsActionBox: record.state.recordsActionBox,
        achievementsEntry: record.state.achievementsEntry,
        achievementLines: record.state.achievementLines,
        storageWrites: record.state.storageWrites,
        stored: record.state.stored,
      },
      assertions: record.assertions,
    })),
  };
  const reportPath = join(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME);
  const reportTempPath = `${reportPath}.tmp`;
  const manifestPaths = [
    [BEFORE_MANIFEST_NAME, beforeManifest],
    [AFTER_MANIFEST_NAME, afterManifest],
  ];
  const manifestTempPaths = manifestPaths.map(([name]) => ({
    final: join(REPO_ROOT, EVIDENCE_DIR, name),
    temp: join(REPO_ROOT, EVIDENCE_DIR, `${name}.tmp`),
  }));
  // Stage the report and manifests before touching the committed PNGs, and
  // publish the report last: a write failure cannot leave new PNGs next to a
  // stale/missing report.
  writeFileSync(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const [index, [, manifest]] of manifestPaths.entries()) {
    writeFileSync(
      manifestTempPaths[index].temp,
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  }
  for (const record of records) {
    renameSync(record.tempPath, record.path);
  }
  for (const { final, temp } of manifestTempPaths) {
    renameSync(temp, final);
  }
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
    for (const name of [
      REPORT_NAME,
      BEFORE_MANIFEST_NAME,
      AFTER_MANIFEST_NAME,
    ]) {
      try {
        unlinkSync(join(REPO_ROOT, EVIDENCE_DIR, `${name}.tmp`));
      } catch {
        // The temp file was never written or was already published.
      }
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
