#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #905 work item 0:
 * the `#/records` page before the import / export entries landed
 * (`430469a0`) vs. the product HEAD that renders both entries (After).
 *
 * Before is `430469a0`, the parent of the #903 export-entry commit
 * (`301de869`) and therefore also older than the #904 import-entry commit: the
 * records page renders its seeded list, clear and home actions, but has no
 * `[data-testid="save-export"]` and no `[data-testid="save-import"]`.
 * After is the pinned product commit `1607a6b7`, where the same action area
 * renders both entries plus the import button's hidden file input.
 *
 * Both trees are production builds served by `vite preview` and captured in
 * real headless Chromium inside the fixed Playwright container with the same
 * context for every screenshot: dark colour scheme, `reducedMotion: reduce`,
 * `locale: zh-CN`, DPR 1 and identical wait conditions (`goto` with
 * `networkidle`, `document.fonts.ready`, the page's only `h1` visible, then a
 * 300 ms paint settle).
 *
 * `#/records` is seeded with the two real report-history records (snake 42,
 * tetris 1280) through the same versioned `playground:v1:report.history`
 * structure the app writes. The same seed is written before the Before capture,
 * so the only difference between the two phases is the product build.
 *
 * Usage (prepare the baseline archive on the host first, see README.md):
 *
 *   mkdir -p .plan/plan-905-before
 *   git archive 430469a0 | tar -x -C .plan/plan-905-before
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-905/capture.mjs \
 *     --after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe
 *
 * `--after-commit` pins the After product commit. Without it the script falls
 * back to `git rev-parse HEAD` on the host or to `.plan/plan-905-after-commit`
 * in the container, which drifts to the evidence commit when the evidence is
 * captured from a later checkout.
 *
 * The script also expands the baseline with `git archive` itself when the
 * baseline root is missing and git can see this checkout (host runs); inside
 * the container the `.git` file points outside the mount, so the caller's
 * archive step is required there.
 *
 * A failing assertion removes every temporary file and never renames anything
 * over the committed evidence; the PNGs and the report are published only
 * after all four captures and their assertions passed.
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
import { join, resolve } from 'node:path';
import {
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
} from '../../scripts/lib/capture-env.mjs';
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

const SCRIPT_NAME = 'evidence/plan-905/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-905';
const DEFAULT_PREVIEW_PORT = 4330;
const DEFAULT_BEFORE_ROOT = '.plan/plan-905-before';
const AFTER_COMMIT_FILE = '.plan/plan-905-after-commit';
const BASELINE_COMMIT = '430469a064c8e35e8da8d4774897531cb3bbeee8';
const BASELINE_SHORT = '430469a0';
const SHA_40 = /^[0-9a-f]{40}$/;
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;
const MIN_TOUCH_PX = 44;
const PNG_SIGNATURE = '89504e470d0a1a0a';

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

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/** Optional explicit After product commit for container runs without git. */
function flagValue(name) {
  const index = ARGS.indexOf(name);
  return index === -1 ? null : (ARGS[index + 1] ?? null);
}

const AFTER_COMMIT_ARG = flagValue('--after-commit');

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
const AFTER_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const BEFORE_PORT = AFTER_PORT + 1;
if (BEFORE_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${AFTER_PORT} leaves no free port for the Before preview ` +
      `(Before uses PREVIEW_PORT + 1); use ${DEFAULT_PREVIEW_PORT} or below 65535.`,
  );
}
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;
const RECORDS_HASH = '#/records';

function pageUrl(origin) {
  return `${origin}/${RECORDS_HASH}`;
}

/** Point the baseline tree at this checkout's node_modules (same lockfile). */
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

/**
 * Expand the baseline archive with `git archive` when it is not prepared yet.
 *
 * This is a host convenience: inside the fixed capture container the worktree's
 * `.git` file points at a gitdir outside the mount, so the caller's `git
 * archive` step (documented in README.md) is the reliable path there. The
 * fallback never overwrites an existing baseline tree.
 */
function expandBaselineArchive(beforeRoot) {
  mkdirSync(beforeRoot, { recursive: true });
  let archive;
  try {
    archive = execFileSync(
      'git',
      ['archive', BASELINE_COMMIT],
      { cwd: REPO_ROOT, encoding: 'buffer', stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    return false;
  }
  const extracted = spawnSync('tar', ['-x', '-C', beforeRoot], {
    input: archive,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  return extracted.status === 0;
}

function prepareBeforeRoot(beforeRoot) {
  if (!existsSync(join(beforeRoot, 'package.json'))) {
    expandBaselineArchive(beforeRoot);
  }
  if (!existsSync(join(beforeRoot, 'package.json'))) {
    throw new Error(
      `Before worktree ${beforeRoot} is missing. Prepare the task baseline first:\n` +
        `  mkdir -p ${DEFAULT_BEFORE_ROOT}\n` +
        `  git archive ${BASELINE_COMMIT} | tar -x -C ${DEFAULT_BEFORE_ROOT}`,
    );
  }
  linkSharedDependencies(beforeRoot);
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
 * painted its only `h1` after fonts are ready. Both phases and both viewports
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

/** Read the records list, the two entries, the import file input and geometry. */
async function readState(page) {
  return page.evaluate(() => {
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
    const text = (element) =>
      element instanceof HTMLElement
        ? element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        : '';
    const describe = (element) =>
      element instanceof HTMLElement
        ? {
            tag: element.tagName,
            href: element.getAttribute('href'),
            gameId: element.getAttribute('data-game-id'),
            text: text(element),
          }
        : null;
    const control = (selector) => {
      const element = document.querySelector(selector);
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      return {
        tag: element.tagName,
        text: text(element),
        disabled:
          element instanceof HTMLButtonElement ? element.disabled : null,
        describedBy: element.getAttribute('aria-describedby'),
        box: box(element),
      };
    };

    const entries = [
      ...document.querySelectorAll('[data-testid="records-entry"]'),
    ];
    const fileInput = document.querySelector(
      '[data-testid="save-import-input"]',
    );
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
      h1: text(document.querySelector('h1')),
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
      bodyTextContent:
        document.body.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      recordsPageCount: document.querySelectorAll('[data-testid="records-page"]')
        .length,
      recordsEntryCount: entries.length,
      recordsEntries: entries.map(describe),
      recordsClearCount: document.querySelectorAll('[data-testid="records-clear"]')
        .length,
      recordsEmptyCount: document.querySelectorAll('[data-testid="records-empty"]')
        .length,
      exportButtonCount: document.querySelectorAll('[data-testid="save-export"]')
        .length,
      exportButton: control('[data-testid="save-export"]'),
      importButtonCount: document.querySelectorAll('[data-testid="save-import"]')
        .length,
      importButton: control('[data-testid="save-import"]'),
      importInputCount: document.querySelectorAll(
        '[data-testid="save-import-input"]',
      ).length,
      importInput:
        fileInput instanceof HTMLInputElement
          ? {
              tag: fileInput.tagName,
              type: fileInput.type,
              accept: fileInput.accept,
              hidden:
                fileInput.hidden ||
                window.getComputedStyle(fileInput).display === 'none',
              adjacentToButton:
                fileInput.previousElementSibling?.getAttribute('data-testid') ===
                  'save-import' ||
                fileInput.nextElementSibling?.getAttribute('data-testid') ===
                  'save-import',
              box: box(fileInput),
            }
          : null,
      exportStatusCount: document.querySelectorAll(
        '[data-testid="save-export-status"][role="status"]',
      ).length,
      exportAlertCount: document.querySelectorAll(
        '[data-testid="save-export-alert"][role="alert"]',
      ).length,
      importStatusCount: document.querySelectorAll(
        '[data-testid="save-import-status"][role="status"]',
      ).length,
      importAlertCount: document.querySelectorAll(
        '[data-testid="save-import-alert"][role="alert"]',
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
  const path = join(REPO_ROOT, EVIDENCE_DIR, name);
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
  const signature = readFileSync(record.tempPath).subarray(0, 8).toString('hex');
  if (signature !== PNG_SIGNATURE) {
    throw new Error(`${name}: the screenshot is not a PNG (${signature})`);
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
  if (state.exportButtonCount !== 0 || state.importButtonCount !== 0) {
    throw new Error(
      `${name}: Before #/records must not render the export / import entries ` +
        `(${state.exportButtonCount} export, ${state.importButtonCount} import)`,
    );
  }
  if (state.importInput !== null || state.importInputCount !== 0) {
    throw new Error(
      `${name}: Before #/records must not render the import file input ` +
        `(${state.importInputCount} inputs)`,
    );
  }
  for (const marker of ['导出存档', '导入存档']) {
    if (state.bodyText.includes(marker) || state.bodyTextContent.includes(marker)) {
      throw new Error(`${name}: Before #/records must not mention「${marker}」`);
    }
  }
}

/** One enabled, visible, ≥44px action whose box stays inside the viewport. */
function assertAction(control, label, viewport, name) {
  if (control === null || control.tag !== 'BUTTON') {
    throw new Error(`${name}: missing the ${label} button`);
  }
  if (control.disabled) {
    throw new Error(`${name}: the ${label} button must be enabled`);
  }
  const box = control.box;
  if (box === null || box.width === 0 || box.height === 0) {
    throw new Error(`${name}: the ${label} button has no visible box`);
  }
  if (box.height < MIN_TOUCH_PX || box.width < MIN_TOUCH_PX) {
    throw new Error(
      `${name}: the ${label} touch target is ${box.width}x${box.height}px, ` +
        `expected both sides >= ${MIN_TOUCH_PX}px`,
    );
  }
  if (box.x < 0 || box.right > viewport.width + 0.5) {
    throw new Error(
      `${name}: the ${label} button overflows horizontally: ` +
        `x ${box.x}, right ${box.right}, viewport width ${viewport.width}`,
    );
  }
  if (box.y < 0 || box.bottom > viewport.height) {
    throw new Error(
      `${name}: the ${label} button is not fully inside the viewport: ` +
        `y ${box.y}, bottom ${box.bottom}, viewport height ${viewport.height}`,
    );
  }
}

function assertAfter(state, name, viewport) {
  assertRecordsList(state, name);
  if (state.exportButtonCount !== 1) {
    throw new Error(
      `${name}: expected exactly one 导出存档 button, got ${state.exportButtonCount}`,
    );
  }
  if (state.importButtonCount !== 1) {
    throw new Error(
      `${name}: expected exactly one 导入存档 button, got ${state.importButtonCount}`,
    );
  }
  if (state.exportButton?.text !== '导出存档') {
    throw new Error(`${name}: unexpected export button: ${JSON.stringify(state.exportButton)}`);
  }
  if (state.importButton?.text !== '导入存档') {
    throw new Error(`${name}: unexpected import button: ${JSON.stringify(state.importButton)}`);
  }
  assertAction(state.exportButton, 'export', viewport, name);
  assertAction(state.importButton, 'import', viewport, name);

  const input = state.importInput;
  if (state.importInputCount !== 1) {
    throw new Error(
      `${name}: expected exactly one import file input, got ${state.importInputCount}`,
    );
  }
  if (input === null) {
    throw new Error(`${name}: the import button has no hidden file input`);
  }
  if (input.tag !== 'INPUT' || input.type !== 'file') {
    throw new Error(`${name}: unexpected import input: ${JSON.stringify(input)}`);
  }
  if (input.accept !== '.json,application/json') {
    throw new Error(
      `${name}: the import input accept is ${JSON.stringify(input.accept)}`,
    );
  }
  if (!input.hidden) {
    throw new Error(`${name}: the import input must stay hidden`);
  }
  if (!input.adjacentToButton) {
    throw new Error(`${name}: the import input must sit next to the import button`);
  }
  if (state.exportStatusCount !== 1 || state.exportAlertCount !== 1) {
    throw new Error(
      `${name}: expected one export status and one export alert live region ` +
        `(${state.exportStatusCount} status, ${state.exportAlertCount} alert)`,
    );
  }
  if (state.importStatusCount !== 1 || state.importAlertCount !== 1) {
    throw new Error(
      `${name}: expected one import status and one import alert live region ` +
        `(${state.importStatusCount} status, ${state.importAlertCount} alert)`,
    );
  }
  // The seeded storage is untouched by rendering and by the read-only probe.
  if (state.stored[HISTORY_KEY] === undefined) {
    throw new Error(`${name}: the seeded history key disappeared`);
  }
}

/** Assert the observed state and return the per-shot assertion ledger. */
function assertRecord(record) {
  assertCommon(record);
  if (record.phase === 'before') {
    assertBefore(record.state, record.name);
    return {
      common: 'passed',
      recordsList: 'passed',
      noExportOrImportEntry: 'passed',
    };
  }
  assertAfter(record.state, record.name, record.viewport);
  return {
    common: 'passed',
    recordsList: 'passed',
    exactlyOneExportAndOneImport: 'passed',
    importFileInputHidden: 'passed',
  };
}

/**
 * Resolve the product commit the After build serves.
 *
 * The report may only be published with a real 40-hex commit: `unavailable`
 * would mislabel the evidence, so a missing marker / git failure aborts before
 * the builds and captures start instead of publishing a report without one.
 */
function afterCommit() {
  if (AFTER_COMMIT_ARG !== null) {
    if (!SHA_40.test(AFTER_COMMIT_ARG)) {
      throw new Error(
        `--after-commit must be a 40-character lowercase git sha, got ` +
          `${JSON.stringify(AFTER_COMMIT_ARG)}.`,
      );
    }
    return AFTER_COMMIT_ARG;
  }
  let commit = '';
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // Fall through to the prepared marker (container runs without git).
  }
  if (!SHA_40.test(commit)) {
    try {
      commit = readFileSync(join(REPO_ROOT, AFTER_COMMIT_FILE), 'utf8').trim();
    } catch {
      commit = '';
    }
    if (!SHA_40.test(commit)) {
      throw new Error(
        `Cannot resolve a 40-hex After commit for the evidence report from ` +
          `${AFTER_COMMIT_FILE}. Run from the product checkout or pass ` +
          `--after-commit <sha>.`,
      );
    }
  }
  return commit;
}

/** Capture both viewports of one phase, registering each temp before asserting. */
async function capturePhase(browser, origin, phase, sink) {
  for (const viewport of VIEWPORTS) {
    const record = await capture(browser, origin, phase, viewport);
    // Register before asserting so a failed assertion still reaches the
    // outer cleanup and removes this phase's `.tmp` files.
    sink.push(record);
    record.assertions = assertRecord(record);
    console.log(
      JSON.stringify({
        name: record.name,
        phase,
        viewport: viewport.label,
        url: record.url,
        png: record.png,
        sha256: record.sha256,
        exportButtonCount: record.state.exportButtonCount,
        importButtonCount: record.state.importButtonCount,
        exportButtonBox: record.state.exportButton?.box ?? null,
        importButtonBox: record.state.importButton?.box ?? null,
        recordsEntryCount: record.state.recordsEntryCount,
      }),
    );
  }
}

const AFTER_COMMIT = afterCommit();

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });

const beforeRoot = resolve(
  REPO_ROOT,
  process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
);
prepareBeforeRoot(beforeRoot);
buildTree(beforeRoot, `before (${BASELINE_SHORT})`);
buildTree(REPO_ROOT, `after (${AFTER_COMMIT.slice(0, 8)})`);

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

  afterServer = startPreview(REPO_ROOT, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  await capturePhase(browser, AFTER_ORIGIN, 'after', records);

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    baselineCommit: BASELINE_COMMIT,
    baselineShort: BASELINE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    engine: engineLabel(ENGINE),
    browserVersion: browser.version(),
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    captureCommand: 'npm run screenshots:container -- evidence/plan-905/capture.mjs',
    capturedAt: new Date().toISOString(),
    page: RECORDS_HASH,
    previewPort: AFTER_PORT,
    beforePort: BEFORE_PORT,
    phases: PHASES,
    viewports: VIEWPORTS,
    theme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    seededHistoryKey: HISTORY_KEY,
    seededHistory: SEEDED_HISTORY,
    seededRecords: SEEDED_RECORDS,
    rows: records.map((record) => ({
      file: record.name,
      phase: record.phase,
      url: record.url,
      viewport: record.viewport.label,
      viewportPixels: {
        width: record.viewport.width,
        height: record.viewport.height,
      },
      dpr: record.viewport.deviceScaleFactor,
      png: record.png,
      sha256: record.sha256,
      pageErrors: record.pageErrors,
      state: {
        title: record.state.title,
        h1: record.state.h1,
        recordsEntryCount: record.state.recordsEntryCount,
        recordsEntries: record.state.recordsEntries,
        exportButtonCount: record.state.exportButtonCount,
        exportButton: record.state.exportButton,
        importButtonCount: record.state.importButtonCount,
        importButton: record.state.importButton,
        importInputCount: record.state.importInputCount,
        importInput: record.state.importInput,
        scrollWidth: record.state.scrollWidth,
        clientWidth: record.state.clientWidth,
      },
      assertions: record.assertions,
    })),
  };
  const reportPath = join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json');
  const reportTempPath = `${reportPath}.tmp`;
  // Stage the report before touching the committed PNGs, and publish it last:
  // a write failure cannot leave new PNGs next to a stale/missing report.
  writeFileSync(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const record of records) {
    renameSync(record.tempPath, record.path);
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
    try {
      unlinkSync(join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json.tmp'));
    } catch {
      // The report temp was never written or was already published.
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
