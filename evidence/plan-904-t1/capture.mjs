#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #904 t1: the `#/records` page
 * gains an「导入存档」entry plus the `role="alertdialog"` confirmation layer.
 *
 * Both phases build their own tree from the same production sources:
 *
 * - Before: `e11c90f2` (origin/main when this task started), extracted by the
 *   caller into `.plan/plan-904-t1-before`.
 * - After: the current checkout, whose product commit is recorded in the
 *   capture report.
 *
 * Four scenarios are captured at 1440x1000 and 320x640, each in one real
 * headless Chromium viewport at DPR 1 with dark colour scheme,
 * `reducedMotion: reduce` and `zh-CN`:
 *
 * - empty state: no saved records at all;
 * - list state: one saved report card (plus a daily history and a high score);
 * - confirm (After only): the same list state after choosing a valid save file,
 *   with the alertdialog layer open;
 * - imported (After only): the same flow after confirming, with the imported
 *   report history repainted into the list.
 *
 * Usage (see README.md for the baseline extraction step):
 *
 *   mkdir -p .plan/plan-904-t1-before
 *   git archive e11c90f2 | tar -x -C .plan/plan-904-t1-before
 *   npm run deps:worktree
 *   git rev-parse HEAD > .plan/plan-904-t1-after-commit
 *   npm run screenshots:container -- evidence/plan-904-t1/capture.mjs
 *
 * A failing assertion removes every temporary file and never renames anything
 * over committed evidence; the PNGs are published only after all captures and
 * their assertions passed.
 */
import { Buffer } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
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

const SCRIPT_NAME = 'evidence/plan-904-t1/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-904-t1';
const DEFAULT_PREVIEW_PORT = 4312;
const DEFAULT_BEFORE_ROOT = '.plan/plan-904-t1-before';
const AFTER_COMMIT_FILE = '.plan/plan-904-t1-after-commit';
const BASELINE_COMMIT = 'e11c90f2f68028064e33ef0dea24e10ed5d7ea11';
const BASELINE_SHORT = 'e11c90f2';
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;
const OVERLAY_TIMEOUT_MS = 10_000;
const MIN_TOUCH_PX = 44;

/** The two required viewports; both use DPR 1 so PNG size equals the box. */
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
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
/** The exact #902 save document the picker receives in both After scenarios. */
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

const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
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

function prepareBeforeRoot(beforeRoot) {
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
 * Wait for the one condition every capture shares: the page mounted and
 * painted its first `h1` after fonts are ready. Both phases, states and the
 * same sequence, so the screenshots differ only by the product build.
 */
async function waitForPageReady(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({
    state: 'visible',
    timeout: H1_TIMEOUT_MS,
  });
  await page.waitForTimeout(SETTLE_MS);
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
        describedBy: element.getAttribute('aria-describedby'),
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
      recordsPageCount: document.querySelectorAll('[data-testid="records-page"]')
        .length,
      recordsEntryCount: entries.length,
      recordsEntries: entries.map((entry) => ({
        text: text(entry),
        href: entry.getAttribute('href'),
        gameId: entry.getAttribute('data-game-id'),
      })),
      importButton: control('[data-testid="save-import"]'),
      exportButton: control('[data-testid="save-export"]'),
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
      },
      importAlert: {
        count: document.querySelectorAll(
          '[data-testid="save-import-alert"][role="alert"]',
        ).length,
        text: text(document.querySelector('[data-testid="save-import-alert"]')),
        box: box(document.querySelector('[data-testid="save-import-alert"]')),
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
      activeTestId:
        active instanceof HTMLElement ? active.getAttribute('data-testid') : null,
      stored,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
    };
  });
}

/** Open the confirmation layer with one real save file. */
async function openConfirmation(page) {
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

/** Confirm the already-open layer and wait for the repainted import status. */
async function confirmImport(page) {
  await page.locator('[data-testid="save-import-confirm"]').click();
  await page.locator('[data-testid="save-import-status"]').waitFor({
    state: 'visible',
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

async function capture(browser, origin, phase, viewport, state) {
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  const name = `${phase}-records-${state}-${viewport.label}.png`;
  const path = join(EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    await seedStorage(context, state === 'empty' ? [] : SEEDED_STORAGE);
    const browserPage = await context.newPage();
    browserPage.on('pageerror', (error) => pageErrors.push(String(error)));
    await browserPage.goto(pageUrl(origin), { waitUntil: 'networkidle' });
    await waitForPageReady(browserPage);
    if (state === 'confirm' || state === 'imported') {
      await openConfirmation(browserPage);
    }
    if (state === 'imported') {
      await confirmImport(browserPage);
    }
    const pageState = await readState(browserPage);

    const bytes = await browserPage.screenshot({
      path: tempPath,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });
    return {
      name,
      path,
      tempPath,
      phase,
      scenario: state,
      viewport,
      url: pageUrl(origin),
      state: pageState,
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

/** Assert the state every one of the twelve captures shares. */
function assertCommon(record) {
  const { name, state } = record;
  if (record.pageErrors.length > 0) {
    throw new Error(`${name}: page errors: ${record.pageErrors.join(' | ')}`);
  }
  if (!state.prefersReducedMotion) {
    throw new Error(`${name}: the reduced-motion context was not applied`);
  }
  if (state.scrollY !== 0) {
    throw new Error(`${name}: expected scrollY 0, got ${state.scrollY}`);
  }
  if (state.h1Count !== 1 || state.h1 !== '战绩册') {
    throw new Error(
      `${name}: expected the one records h1「战绩册」, got ${JSON.stringify(state.h1)}`,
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
}

/** Assert the import controls the After build adds to both action areas. */
function assertImportControl(record) {
  const { name, state, viewport } = record;
  const { importButton, importInput } = state;
  if (importButton === null) {
    throw new Error(`${name}: the After build has no save-import button`);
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
  if (buttonBox.width === 0 || buttonBox.x < -0.5) {
    throw new Error(`${name}: import button is not horizontally visible`);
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
    throw new Error(`${name}: the After build has no save-import-input`);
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

/** The Before build has no import entry; it must not grow one accidentally. */
function assertNoImportControl(record) {
  if (record.state.importButton !== null) {
    throw new Error(
      `${record.name}: the Before build unexpectedly has a save-import button`,
    );
  }
}

function assertAfterState(record) {
  const { name, state } = record;
  if (state.recordsEntryCount !== (record.scenario === 'empty' ? 0 : 1)) {
    throw new Error(
      `${name}: expected ${record.scenario === 'empty' ? 0 : 1} records entries, ` +
        `got ${state.recordsEntryCount}`,
    );
  }
  if (state.importStatus.count !== 1 || state.importAlert.count !== 1) {
    throw new Error(
      `${name}: expected one import status and one import alert region`,
    );
  }
  if (state.dialog !== null) {
    throw new Error(`${name}: no alertdialog should be open after the state`);
  }
  if (record.scenario === 'imported') {
    if (state.importStatus.text !== IMPORT_STATUS) {
      throw new Error(
        `${name}: expected「${IMPORT_STATUS}」, got「${state.importStatus.text}」`,
      );
    }
    const entry = state.recordsEntries[0];
    if (entry === undefined || !entry.text.includes('导入的俄罗斯方块')) {
      throw new Error(`${name}: the imported record is not in the list`);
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
    const prefixedKeys = Object.keys(state.stored).sort();
    if (prefixedKeys.length !== IMPORT_KEY_COUNT) {
      throw new Error(
        `${name}: expected ${IMPORT_KEY_COUNT} playground:v1 keys, got ` +
          `${prefixedKeys.join(',')}`,
      );
    }
  } else if (state.importStatus.text !== '' || state.importAlert.text !== '') {
    throw new Error(`${name}: idle live regions should stay empty`);
  }
}

function assertConfirmLayer(record) {
  const { name, state, viewport } = record;
  if (state.dialog === null || state.dialog.role !== 'alertdialog') {
    throw new Error(`${name}: the confirmation alertdialog is not open`);
  }
  if (!state.dialog.text.includes(IMPORT_MESSAGE)) {
    throw new Error(
      `${name}: the dialog does not state「${IMPORT_MESSAGE}」`,
    );
  }
  if (state.activeTestId !== 'save-import-cancel') {
    throw new Error(
      `${name}: expected the default focus on cancel, got ` +
        `${String(state.activeTestId)}`,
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
      throw new Error(
        `${name}: ${label} overflows horizontally ` +
          `(x ${control.box.x}, right ${control.box.right})`,
      );
    }
    if (
      control.box.y < -0.5 ||
      control.box.bottom > viewport.height + 0.5
    ) {
      throw new Error(
        `${name}: ${label} is not fully inside the viewport ` +
          `(y ${control.box.y}, bottom ${control.box.bottom})`,
      );
    }
  }
  const dialogBox = state.dialog.box;
  if (dialogBox === null) {
    throw new Error(`${name}: the dialog has no box`);
  }
  if (dialogBox.x < -0.5 || dialogBox.right > viewport.width + 0.5) {
    throw new Error(
      `${name}: the dialog overflows horizontally ` +
        `(x ${dialogBox.x}, right ${dialogBox.right})`,
    );
  }
  if (dialogBox.y < -0.5 || dialogBox.bottom > viewport.height + 0.5) {
    throw new Error(
      `${name}: the dialog is not fully inside the viewport ` +
        `(y ${dialogBox.y}, bottom ${dialogBox.bottom})`,
    );
  }
}

function assertRecord(record) {
  assertCommon(record);
  if (record.phase === 'before') {
    assertNoImportControl(record);
    return;
  }
  if (record.scenario === 'empty' || record.scenario === 'list') {
    assertImportControl(record);
    assertAfterState(record);
    return;
  }
  if (record.scenario === 'confirm') {
    assertImportControl(record);
    assertConfirmLayer(record);
    return;
  }
  assertImportControl(record);
  assertAfterState(record);
}

function afterCommit(afterCommitArg = null, repoRoot = REPO_ROOT) {
  if (afterCommitArg !== null && /^[0-9a-f]{40}$/.test(afterCommitArg)) {
    return afterCommitArg;
  }
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // Fall through to the prepared marker (container runs without git).
  }
  try {
    return readFileSync(join(repoRoot, AFTER_COMMIT_FILE), 'utf8').trim();
  } catch {
    return 'unavailable';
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
      for (const state of ['empty', 'list']) {
        const record = await captureOne(browser, origin, phase, viewport, state);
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
            state,
            viewport: viewport.label,
            png: record.png,
            sha256: record.sha256,
            scrollWidth: record.state.scrollWidth,
            clientWidth: record.state.clientWidth,
            importButton: record.state.importButton?.box ?? null,
          }),
        );
      }
    }
    return records;
  } catch (error) {
    // Nothing from this round is handed back on failure, so remove every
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

/** After-only confirmation and imported states, one per viewport. */
export async function captureAfterImportStates(browser, origin, options = {}) {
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
      for (const state of ['confirm', 'imported']) {
        const record = await captureOne(
          browser,
          origin,
          'after',
          viewport,
          state,
        );
        tempPaths.push(record.tempPath);
        assertOne(record);
        records.push(record);
        log.log(
          JSON.stringify({
            name: record.name,
            phase: 'after',
            state,
            viewport: viewport.label,
            png: record.png,
            sha256: record.sha256,
            dialog: record.state.dialog?.box ?? null,
            status: record.state.importStatus.text,
          }),
        );
      }
    }
    return records;
  } catch (error) {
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
 * Run both phases against the baseline and current trees and publish the evidence.
 *
 * Dependencies are injectable so the guard suite can exercise the failure-path
 * cleanup and teardown contract without launching Vite or Chromium. The CLI
 * arguments are unchanged: the entry point validates an explicit
 * `--after-commit` before any build starts and keeps the declaration-only
 * `--print-capture-targets` branch.
 */
export async function runCapture(options = {}) {
  const {
    repoRoot = REPO_ROOT,
    env = process.env,
    engine = parseCaptureEngine([]),
    afterCommitArg = null,
    beforeRoot: beforeRootOption,
    prepareBeforeRoot: prepareBefore = prepareBeforeRoot,
    afterCommit: resolveAfterCommit = afterCommit,
    buildTree: build = buildTree,
    startPreview: start = startPreview,
    stopServer: stop = stopServer,
    assertPort = assertPortAvailable,
    waitForPreview = waitForPreviewServer,
    launchBrowser = launchCaptureBrowser,
    closeBrowser = closeCaptureBrowser,
    capturePhase: capturePhaseRuns = capturePhase,
    captureAfterImportStates: captureAfterImportRuns = captureAfterImportStates,
    assertTargets = assertAllDeclaredCaptureTargets,
    mkdir = mkdirSync,
    rename = renameSync,
    unlink = unlinkSync,
    writeFile = writeFileSync,
    log = console,
  } = options;

  const { port: afterPort, pairedPort: beforePort } = parsePreviewPortPair(
    env.PREVIEW_PORT,
    DEFAULT_PREVIEW_PORT,
  );
  const afterOrigin = `http://127.0.0.1:${afterPort}`;
  const beforeOrigin = `http://127.0.0.1:${beforePort}`;

  mkdir(join(repoRoot, EVIDENCE_DIR), { recursive: true });

  const beforeRoot =
    beforeRootOption ?? resolve(repoRoot, env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT);
  prepareBefore(beforeRoot);
  build(beforeRoot, `before (${BASELINE_SHORT})`);
  const resolvedAfterCommit = resolveAfterCommit(afterCommitArg, repoRoot);
  build(repoRoot, `after (${resolvedAfterCommit.slice(0, 8)})`);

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
    remember(await capturePhaseRuns(browser, beforeOrigin, 'before'));
    await stop(beforeServer);
    beforeServer = null;

    afterServer = start(repoRoot, afterPort);
    await waitForPreview(afterServer, {
      origin: afterOrigin,
      port: afterPort,
      timeoutMs: 60_000,
    });
    remember(await capturePhaseRuns(browser, afterOrigin, 'after'));
    remember(await captureAfterImportRuns(browser, afterOrigin));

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
      engine: engineLabel(engine),
      imageDigest: env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      previewPort: afterPort,
      beforePort,
      beforeCommit: BASELINE_COMMIT,
      afterCommit: resolvedAfterCommit,
      page: RECORDS_HASH,
      viewports: VIEWPORTS,
      scenarios: ['empty', 'list', 'confirm', 'imported'],
      seededStorage: SEEDED_STORAGE.map(([key, value]) => ({ key, value })),
      seededRecord: SEEDED_RECORD,
      importedRecord: IMPORTED_RECORD,
      importFile: JSON.parse(IMPORT_FILE_TEXT),
      importMessage: IMPORT_MESSAGE,
      importStatus: IMPORT_STATUS,
      rows: records.map((record) => ({
        file: record.name,
        phase: record.phase,
        scenario: record.scenario,
        viewport: record.viewport,
        url: record.url,
        png: record.png,
        sha256: record.sha256,
        pageErrors: record.pageErrors,
        state: record.state,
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
 * The shared parser accepts both `--after-commit <sha>` and
 * `--after-commit=<sha>`, so an equals-form value is no longer silently
 * ignored, and a missing, empty or malformed value throws a usage error before
 * any build starts. A null result keeps the existing `git rev-parse HEAD` /
 * prepared-marker fallback in {@link afterCommit}.
 */
async function main(argv = process.argv.slice(2)) {
  const ARGS = argv;
  const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);

  if (isPrintCaptureTargetsRequested(ARGS)) {
    printCaptureTargets(
      SCRIPT_NAME,
      DECLARED_CAPTURE_TARGETS,
      DEFAULT_PREVIEW_PORT,
    );
    return;
  }

  const ENGINE = parseCaptureEngine(ARGS);
  await runCapture({ engine: ENGINE, afterCommitArg: AFTER_COMMIT_ARG });
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  await main();
}
