#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #915: the `#/records` export
 * feedback overflowed a 320x640 viewport on the baseline because
 * `flex-basis: 100%` sized the cross axis under `flex-direction: column`.
 *
 * Both phases build their own tree with the same production sources:
 *
 * - Before: `a6fb51bc9de8a12258032fb37202f5ee3468e7c8` (origin/main when this
 *   task started), extracted by the caller into `.plan/plan-915-t1-before`.
 * - After: the current checkout, whose product commit is recorded in the
 *   capture report.
 *
 * The page is `#/records` seeded with the same real report-history card and
 * the same two extra `playground:v1:` keys in both phases. Every screenshot
 * is one real 320x640 viewport capture at DPR 1 with dark colour scheme,
 * `reducedMotion: reduce` and `zh-CN`. Two scenarios are captured per phase:
 *
 * - success: click「导出存档」and screenshot the `role="status"` outcome;
 * - failure: stub `URL.createObjectURL` to throw before boot, then click and
 *   screenshot the `role="alert"` outcome.
 *
 * Before asserts that the visible feedback is pushed into a second flex column
 * outside the viewport and that `scrollWidth` exceeds `clientWidth`. After
 * asserts that the same feedback is fully inside the viewport and that
 * `document.documentElement.scrollWidth === clientWidth`.
 *
 * Usage (see README.md for the baseline extraction step):
 *
 *   mkdir -p .plan/plan-915-t1-before
 *   git archive a6fb51bc9de8a12258032fb37202f5ee3468e7c8 \
 *     | tar -x -C .plan/plan-915-t1-before
 *   npm run deps:worktree
 *   git rev-parse HEAD > .plan/plan-915-t1-after-commit
 *   npm run screenshots:container -- evidence/plan-915-t1/capture.mjs
 *
 * A failing assertion removes every temporary file and never renames anything
 * over committed evidence; the PNGs are published only after all four captures
 * and their assertions passed.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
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
  publishTempFiles,
  removeTempFiles,
  trackAndAssert,
} from './temp-files.mjs';

const SCRIPT_NAME = 'evidence/plan-915-t1/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-915-t1';
const DEFAULT_PREVIEW_PORT = 4212;
const DEFAULT_BEFORE_ROOT = '.plan/plan-915-t1-before';
const AFTER_COMMIT_FILE = '.plan/plan-915-t1-after-commit';
const BASELINE_COMMIT = 'a6fb51bc9de8a12258032fb37202f5ee3468e7c8';
const BASELINE_SHORT = 'a6fb51bc';
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;
const FEEDBACK_TIMEOUT_MS = 10_000;

/** The only viewport this issue reproduces in. */
const VIEWPORT = {
  label: '320x640',
  width: 320,
  height: 640,
  deviceScaleFactor: 1,
};

/** Namespaced keys from `src/core/storage.ts`; three keys make the export count 3. */
const HISTORY_KEY = 'playground:v1:report.history';
const DAILY_KEY = 'playground:v1:daily.history';
const SCORE_KEY = 'playground:v1:snake.highscore';
const DAILY_VALUE = JSON.stringify({ version: 1, entries: [] });
const SCORE_VALUE = '42';

/**
 * One real report card, using the same field values the games save through
 * `src/share/report-history.ts`. One record keeps the whole action row and the
 * post-click feedback inside the 320x640 first screen, so the Before / After
 * pair can compare the same viewport without scrolling.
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
];

const SEEDED_HISTORY = {
  version: 1,
  entries: SEEDED_RECORDS,
};

const SEEDED_STORAGE = [
  [HISTORY_KEY, JSON.stringify(SEEDED_HISTORY)],
  [DAILY_KEY, DAILY_VALUE],
  [SCORE_KEY, SCORE_VALUE],
];

const SCENARIOS = ['success', 'failure'];
const EXPECTED_KEY_COUNT = SEEDED_STORAGE.length;
const SUCCESS_TEXT = `已导出 ${EXPECTED_KEY_COUNT} 个键`;
/** `exportCurrentSave` reports a throwing `URL.createObjectURL` this way. */
const FAILURE_TEXT = '无法开始下载存档文件，导出失败。';

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/**
 * Optional explicit After product commit, read from `--after-commit <sha>` or
 * `--after-commit=<sha>`.
 *
 * An absent option stays `null` so `afterCommit()` can fall back to git HEAD or
 * the prepared marker; an empty or malformed value throws here, before the
 * Before tree is prepared or anything is built.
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
const { port: AFTER_PORT, pairedPort: BEFORE_PORT } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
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

function viewportContextOptions() {
  return {
    viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
    deviceScaleFactor: VIEWPORT.deviceScaleFactor,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  };
}

async function seedStorage(context) {
  await context.addInitScript(
    (entries) => {
      for (const [key, value] of entries) {
        window.localStorage.setItem(key, value);
      }
    },
    SEEDED_STORAGE,
  );
}

/**
 * Force the failure scenario's export path to throw before the app boots.
 * The records page catches the thrown seam and paints the `role="alert"`.
 */
async function installForcedFailure(context) {
  await context.addInitScript(() => {
    URL.createObjectURL = () => {
      throw new Error('evidence: forced createObjectURL failure');
    };
  });
}

/**
 * Wait for the one condition every capture shares: the page mounted and
 * painted its first `h1` after fonts are ready. Both phases, scenarios and the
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

/** Read the feedback box, its visible text and the page's scroll geometry. */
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

    const recordsEntries = [
      ...document.querySelectorAll('[data-testid="records-entry"]'),
    ];
    const exportButton = document.querySelector('[data-testid="save-export"]');
    const actions = document.querySelector('.records-page__actions');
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
      status: {
        count: document.querySelectorAll(
          '[data-testid="save-export-status"][role="status"]',
        ).length,
        text:
          document
            .querySelector('[data-testid="save-export-status"]')
            ?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        box: box(document.querySelector('[data-testid="save-export-status"]')),
      },
      alert: {
        count: document.querySelectorAll(
          '[data-testid="save-export-alert"][role="alert"]',
        ).length,
        text:
          document
            .querySelector('[data-testid="save-export-alert"]')
            ?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        box: box(document.querySelector('[data-testid="save-export-alert"]')),
      },
      actionsBox: box(actions),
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

/** Click the export button and wait for the scenario's live region to fill. */
async function clickExport(page, scenario) {
  await page.locator('[data-testid="save-export"]').click();
  const feedback = page.locator(
    scenario === 'success'
      ? '[data-testid="save-export-status"]'
      : '[data-testid="save-export-alert"]',
  );
  await feedback.waitFor({ state: 'visible', timeout: FEEDBACK_TIMEOUT_MS });
  await page.waitForFunction(
    ({ selector, expected }) =>
      document.querySelector(selector)?.textContent?.trim() === expected,
    {
      selector:
        scenario === 'success'
          ? '[data-testid="save-export-status"]'
          : '[data-testid="save-export-alert"]',
      expected: scenario === 'success' ? SUCCESS_TEXT : FAILURE_TEXT,
    },
    { timeout: FEEDBACK_TIMEOUT_MS },
  );
  await page.waitForTimeout(SETTLE_MS);
}

async function capture(browser, origin, phase, scenario) {
  const context = await createDesktopContext(browser, viewportContextOptions());
  const pageErrors = [];
  const name = `${phase}-export-${scenario}-${VIEWPORT.label}.png`;
  const path = join(EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    await seedStorage(context);
    if (scenario === 'failure') {
      await installForcedFailure(context);
    }
    const browserPage = await context.newPage();
    browserPage.on('pageerror', (error) => pageErrors.push(String(error)));
    await browserPage.goto(pageUrl(origin), { waitUntil: 'networkidle' });
    await waitForPageReady(browserPage);
    await clickExport(browserPage, scenario);
    const state = await readState(browserPage);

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
      scenario,
      viewport: VIEWPORT,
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
    // The screenshot may not have been written yet; ENOENT is the only
    // cleanup failure this path may ignore.
    removeTempFiles([{ tempPath }]);
    throw error;
  } finally {
    await context.close().catch(() => {});
  }
}

/** Assert every state all four captures share. */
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
  if (state.recordsPageCount !== 1 || state.recordsEntryCount !== 1) {
    throw new Error(
      `${name}: expected one records page with 1 entry, got ` +
        `${state.recordsPageCount} pages / ${state.recordsEntryCount} entries`,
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
  if (state.status.count !== 1 || state.alert.count !== 1) {
    throw new Error(
      `${name}: expected one status and one alert live region ` +
        `(${state.status.count} status, ${state.alert.count} alert)`,
    );
  }
}

function feedbackFor(record) {
  const feedback = record.scenario === 'success'
    ? record.state.status
    : record.state.alert;
  if (feedback.box === null) {
    throw new Error(`${record.name}: the ${record.scenario} feedback has no box`);
  }
  return feedback;
}

/** The baseline defect: feedback outside the viewport and horizontal scroll. */
function assertBefore(record) {
  const { name, state } = record;
  const feedback = feedbackFor(record);
  const expected = record.scenario === 'success' ? SUCCESS_TEXT : FAILURE_TEXT;
  if (feedback.text !== expected) {
    throw new Error(
      `${name}: expected「${expected}」, got「${feedback.text}」`,
    );
  }
  if (state.scrollWidth <= state.clientWidth) {
    throw new Error(
      `${name}: the baseline should scroll horizontally, but ` +
        `scrollWidth ${state.scrollWidth} == clientWidth ${state.clientWidth}`,
    );
  }
  if (feedback.box.right <= state.clientWidth + 0.5) {
    throw new Error(
      `${name}: the baseline feedback should be outside the viewport, ` +
        `but its right edge ${feedback.box.right} fits ${state.clientWidth}`,
    );
  }
  if (feedback.box.x < state.clientWidth - 2) {
    throw new Error(
      `${name}: the baseline feedback should sit in the second flex column, ` +
        `but its x is ${feedback.box.x}`,
    );
  }
}

/** The fix: feedback fully inside the viewport and no horizontal scroll. */
function assertAfter(record) {
  const { name, state } = record;
  const feedback = feedbackFor(record);
  const expected = record.scenario === 'success' ? SUCCESS_TEXT : FAILURE_TEXT;
  if (feedback.text !== expected) {
    throw new Error(
      `${name}: expected「${expected}」, got「${feedback.text}」`,
    );
  }
  if (state.scrollWidth !== state.clientWidth) {
    throw new Error(
      `${name}: the page still scrolls horizontally: ` +
        `scrollWidth ${state.scrollWidth} != clientWidth ${state.clientWidth}`,
    );
  }
  const box = feedback.box;
  if (box.width === 0 || box.height === 0) {
    throw new Error(`${name}: the feedback has no visible box`);
  }
  if (box.x < -0.5 || box.right > state.clientWidth + 0.5) {
    throw new Error(
      `${name}: the feedback overflows horizontally: ` +
        `x ${box.x}, right ${box.right}, viewport ${state.clientWidth}`,
    );
  }
  if (box.y < -0.5 || box.bottom > record.viewport.height + 0.5) {
    throw new Error(
      `${name}: the feedback is not fully inside the viewport: ` +
        `y ${box.y}, bottom ${box.bottom}, viewport height ${record.viewport.height}`,
    );
  }
  if (record.scenario === 'success' && state.alert.text !== '') {
    throw new Error(`${name}: the alert must stay empty on success`);
  }
  if (record.scenario === 'failure' && state.status.text !== '') {
    throw new Error(`${name}: the status must stay empty on failure`);
  }
  if (state.stored[HISTORY_KEY] !== SEEDED_STORAGE[0][1]) {
    throw new Error(`${name}: the export changed the seeded report history`);
  }
}

function assertRecord(record) {
  assertCommon(record);
  if (record.phase === 'before') {
    assertBefore(record);
  } else {
    assertAfter(record);
  }
}

function afterCommit() {
  if (AFTER_COMMIT_ARG !== null) {
    return AFTER_COMMIT_ARG;
  }
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // Fall through to the prepared marker (container runs without git).
  }
  try {
    return readFileSync(join(REPO_ROOT, AFTER_COMMIT_FILE), 'utf8').trim();
  } catch {
    return 'unavailable';
  }
}

/**
 * Capture both scenarios of one phase into the run's shared `records` list.
 *
 * `trackAndAssert` registers each record before asserting it, so a failed
 * assertion still leaves the record for the run-level cleanup below.
 */
async function capturePhase(browser, origin, phase, records) {
  for (const scenario of SCENARIOS) {
    const record = await capture(browser, origin, phase, scenario);
    trackAndAssert(records, record, assertRecord);
    const feedback = feedbackFor(record);
    console.log(
      JSON.stringify({
        name: record.name,
        phase,
        scenario,
        url: record.url,
        png: record.png,
        sha256: record.sha256,
        scrollWidth: record.state.scrollWidth,
        clientWidth: record.state.clientWidth,
        feedbackText: feedback.text,
        feedbackBox: feedback.box,
      }),
    );
  }
}

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });

const beforeRoot = resolve(
  REPO_ROOT,
  process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
);
prepareBeforeRoot(beforeRoot);
buildTree(beforeRoot, `before (${BASELINE_SHORT})`);
buildTree(REPO_ROOT, `after (${afterCommit().slice(0, 8)})`);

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

  // Publish only after every assertion passed, so a failed run cannot replace
  // the committed evidence.
  publishTempFiles(records);

  const report = {
    engine: engineLabel(ENGINE),
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    previewPort: AFTER_PORT,
    beforePort: BEFORE_PORT,
    beforeCommit: BASELINE_COMMIT,
    afterCommit: afterCommit(),
    page: RECORDS_HASH,
    viewport: VIEWPORT,
    scenarios: SCENARIOS,
    seededStorageKeys: SEEDED_STORAGE.map(([key]) => key),
    seededRecords: SEEDED_RECORDS,
    rows: records.map((record) => ({
      file: record.name,
      phase: record.phase,
      scenario: record.scenario,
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
    // Records for a failed assertion are registered too; a partial publish
    // leaves already renamed paths missing and those ENOENTs are ignored.
    removeTempFiles(records);
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
