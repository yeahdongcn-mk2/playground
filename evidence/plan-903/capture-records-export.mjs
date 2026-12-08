#!/usr/bin/env node
/**
 * Capture the Before / After evidence for #903 (`#/records`「导出存档」button).
 *
 * Before is the build of `da8ceedb`, the commit that landed the save-export
 * module but not the records-page wiring: the records page renders its seeded
 * list, clear and home actions, but has no `[data-testid="save-export"]`
 * button. After is the build of this branch, which adds the button in both the
 * empty and the non-empty action area.
 *
 * Both trees are built from production sources, served by `vite preview` and
 * captured in real Chromium with the same context for every screenshot: dark
 * colour scheme, `reducedMotion: reduce`, `locale: zh-CN`, DPR 1 and identical
 * wait conditions (`goto` with `networkidle`, `document.fonts.ready`, the
 * page's first `h1` visible, then a 300 ms paint settle).
 *
 * `#/records` is seeded with two valid report-history records (snake, tetris)
 * through the same versioned `playground:v1:report.history` structure the app
 * writes. The same seed is written before the Before capture, so the only
 * difference between the two phases is the product build.
 *
 * Usage:
 *
 *   mkdir -p .plan/plan-903-before
 *   git archive da8ceedb | tar -x -C .plan/plan-903-before
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs
 *
 * A failing assertion removes every temporary file and never renames anything
 * over the committed evidence; the PNGs are published only after all four
 * captures and their assertions passed.
 */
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

const SCRIPT_NAME = 'evidence/plan-903/capture-records-export.mjs';
const EVIDENCE_DIR = 'evidence/plan-903';
const DEFAULT_PREVIEW_PORT = 4208;
const DEFAULT_BEFORE_ROOT = '.plan/plan-903-before';
const AFTER_COMMIT_FILE = '.plan/plan-903-after-commit';
const BASELINE_COMMIT = 'da8ceedb74fde6efcf0b6468401b1b383ce2553b';
const BASELINE_SHORT = 'da8ceedb';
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

function afterCommit() {
  if (AFTER_COMMIT_ARG !== null && /^[0-9a-f]{40}$/.test(AFTER_COMMIT_ARG)) {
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

async function capturePhase(browser, origin, phase) {
  const records = [];
  for (const viewport of VIEWPORTS) {
    const record = await capture(browser, origin, phase, viewport);
    assertRecord(record);
    records.push(record);
    console.log(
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
  records.push(...(await capturePhase(browser, BEFORE_ORIGIN, 'before')));
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(REPO_ROOT, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  records.push(...(await capturePhase(browser, AFTER_ORIGIN, 'after')));

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  // Publish only after every assertion passed, so a failed run cannot replace
  // the committed evidence.
  for (const record of records) {
    renameSync(record.tempPath, record.path);
  }

  const report = {
    engine: engineLabel(ENGINE),
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    previewPort: AFTER_PORT,
    beforePort: BEFORE_PORT,
    beforeCommit: BASELINE_COMMIT,
    afterCommit: afterCommit(),
    seededHistoryKey: HISTORY_KEY,
    seededRecords: SEEDED_RECORDS,
    phases: PHASES,
    page: RECORDS_HASH,
    viewports: VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
      label,
      width,
      height,
      deviceScaleFactor,
    })),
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
  writeFileSync(
    join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const record of records) {
      unlinkSync(record.tempPath);
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
