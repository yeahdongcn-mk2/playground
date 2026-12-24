#!/usr/bin/env node
/**
 * Capture the Before / After evidence for #913 (records-page export failure
 * copy).
 *
 * Both phases open `#/records`, seed exactly `SAVE_FILE_MAX_KEYS + 1` (201)
 * `playground:v1:` keys, click the page's「导出存档」button and wait for the
 * `role="alert"` region. The real exporter then fails with `too-many-keys`:
 *
 * - Before (`27ad4245`, the `origin/main` this branch is rebased onto; it
 *   already carries the #930 narrow-layout fix but the English copy is still
 *   the product code) paints the save contract's English `reason`: "There are
 *   more than 200 saved keys to export."
 * - After (`8c99db6c`, the main-reachable commit whose product tree matches the
 *   historical copy-mapping commit `bf8c2804`) paints the mapped Chinese copy
 *   from `src/app/save-export-messages.ts`: "保存的键超过 200 个，无法导出存档。"
 *   The historical commit is provenance only and is not used by the recipe.
 *
 * The narrow-layout fix comes from `origin/main` (#930), so both phases share
 * the same readable layout on 320×640 and the comparison isolates the copy
 * change this ticket delivers.
 *
 * Both trees are built from production sources, served by `vite preview` and
 * captured in real Chromium with the same context for every screenshot: dark
 * colour scheme, `reducedMotion: reduce`, `locale: zh-CN`, DPR 1 and identical
 * wait conditions (`goto` with `networkidle`, `document.fonts.ready`, the
 * page's first `h1` visible, the alert populated, then a 300 ms paint settle).
 *
 * Usage:
 *
 *   mkdir -p .plan/plan-913-before .plan/plan-913-after
 *   git archive 27ad4245 | tar -x -C .plan/plan-913-before
 *   git archive 8c99db6c | tar -x -C .plan/plan-913-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-913/capture-records-export.mjs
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
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-913/capture-records-export.mjs';
const EVIDENCE_DIR = 'evidence/plan-913';
const DEFAULT_PREVIEW_PORT = 4210;
const DEFAULT_BEFORE_ROOT = '.plan/plan-913-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-913-after';
const BASELINE_COMMIT = '27ad4245e4ad6282836f74caaecc37af0676cb58';
const BASELINE_SHORT = '27ad4245';
const AFTER_COMMIT = '8c99db6c2dbf622f059d073176a6df4b193ffbd5';
const AFTER_SHORT = '8c99db6c';
const AFTER_PRODUCT_TREE_SHA256 =
  '24f0b5acc0115ddae7be60023ab90d0c110a906435ec86538ab004720eca17c5';
const AFTER_PRODUCT_TREE_FILE_COUNT = 133;
const SETTLE_MS = 300;
const H1_TIMEOUT_MS = 20_000;
const ALERT_TIMEOUT_MS = 10_000;

/** `SAVE_FILE_MAX_KEYS` in `src/share/save-file.ts`; one more key trips it. */
const SAVE_FILE_MAX_KEYS = 200;
const SEEDED_KEY_COUNT = SAVE_FILE_MAX_KEYS + 1;
const STORAGE_KEY_PREFIX = 'playground:v1:';

/** English save-contract reason painted by the baseline build. */
const BEFORE_ALERT = `There are more than ${SAVE_FILE_MAX_KEYS} saved keys to export.`;
/** Chinese mapped copy painted by this branch. */
const AFTER_ALERT = `保存的键超过 ${SAVE_FILE_MAX_KEYS} 个，无法导出存档。`;

const PHASES = ['before', 'after'];
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // DPR stays 1 so the committed PNG is exactly the CSS viewport, matching the
  // "PNG 尺寸等于视口" acceptance criterion for all four files.
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
];

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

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

/** Point a fixed archive tree at this checkout's node_modules (same lockfile). */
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

function prepareArchiveRoot(root, commit, phase, fallbackRoot) {
  if (!existsSync(join(root, 'package.json'))) {
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${fallbackRoot}\n` +
        `  git archive ${commit} | tar -x -C ${fallbackRoot}`,
    );
  }
  linkSharedDependencies(root);
}

function prepareBeforeRoot(beforeRoot) {
  prepareArchiveRoot(
    beforeRoot,
    BASELINE_COMMIT,
    'Before',
    DEFAULT_BEFORE_ROOT,
  );
}

function prepareAfterRoot(afterRoot) {
  prepareArchiveRoot(afterRoot, AFTER_COMMIT, 'After', DEFAULT_AFTER_ROOT);
  const digest = computeProductTreeDigest(afterRoot);
  const files = Object.keys(digest.files);
  if (
    digest.sha256 !== AFTER_PRODUCT_TREE_SHA256 ||
    files.length !== AFTER_PRODUCT_TREE_FILE_COUNT
  ) {
    throw new Error(
      `After archive tree ${afterRoot} has product tree ${digest.sha256} ` +
        `(${files.length} files); expected ${AFTER_PRODUCT_TREE_SHA256} ` +
        `(${AFTER_PRODUCT_TREE_FILE_COUNT} files) for ${AFTER_COMMIT}. ` +
        'Refusing to capture a drifted tree.',
    );
  }
  return { sha256: digest.sha256, fileCount: files.length };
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

/**
 * Seed one key over the save contract's ceiling before every page load.
 *
 * The values are real `localStorage` strings under the exported namespace; the
 * only thing that makes them a failure fixture is their count. No report
 * history is seeded, so the page paints its empty state with the action row
 * high enough for the alert to stay inside the 320×640 viewport.
 */
async function seedTooManyKeys(context) {
  await context.addInitScript(
    ({ count, prefix }) => {
      for (let index = 0; index < count; index += 1) {
        window.localStorage.setItem(
          `${prefix}fixture-${String(index).padStart(3, '0')}`,
          '0',
        );
      }
    },
    { count: SEEDED_KEY_COUNT, prefix: STORAGE_KEY_PREFIX },
  );
}

/**
 * Wait for the one condition every capture shares: the page mounted, painted
 * its first `h1` after fonts are ready and the click populated the alert.
 * Both phases and both viewports use the same sequence, so the screenshots
 * differ only by the product build.
 */
async function waitForPageReady(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('h1').first().waitFor({
    state: 'visible',
    timeout: H1_TIMEOUT_MS,
  });
}

async function clickExport(page) {
  const button = page.locator('[data-testid="save-export"]');
  await button.waitFor({ state: 'visible', timeout: H1_TIMEOUT_MS });
  await button.click();
  await page.waitForFunction(
    () => {
      const alert = document.querySelector('[data-testid="save-export-alert"]');
      return alert !== null && (alert.textContent ?? '').trim() !== '';
    },
    undefined,
    { timeout: ALERT_TIMEOUT_MS },
  );
  await page.waitForTimeout(SETTLE_MS);
}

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
        ? (element.textContent ?? '').replace(/\s+/g, ' ').trim()
        : null;

    const storedKeys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) {
        storedKeys.push(key);
      }
    }
    const exportButton = document.querySelector('[data-testid="save-export"]');
    const alert = document.querySelector('[data-testid="save-export-alert"]');
    const status = document.querySelector('[data-testid="save-export-status"]');
    const clientWidth = document.documentElement.clientWidth;
    const offenders = [];
    for (const element of document.querySelectorAll('*')) {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.right > clientWidth + 0.5) {
        offenders.push({
          tag: element.tagName,
          cls: element.className,
          testid: element.getAttribute('data-testid'),
          right: rect.right,
        });
      }
    }

    return {
      title: document.title,
      h1Count: document.querySelectorAll('h1').length,
      h1: text(document.querySelector('h1')),
      recordsPageCount: document.querySelectorAll('[data-testid="records-page"]')
        .length,
      recordsEmptyCount: document.querySelectorAll('[data-testid="records-empty"]')
        .length,
      recordsListCount: document.querySelectorAll('[data-testid="records-list"]')
        .length,
      exportButtonCount: document.querySelectorAll('[data-testid="save-export"]')
        .length,
      exportButton:
        exportButton instanceof HTMLButtonElement
          ? {
              tag: exportButton.tagName,
              text: text(exportButton),
              disabled: exportButton.disabled,
              box: box(exportButton),
            }
          : null,
      status: text(status),
      statusRole:
        status instanceof HTMLElement ? status.getAttribute('role') : null,
      alert: text(alert),
      alertRole: alert instanceof HTMLElement ? alert.getAttribute('role') : null,
      alertBox: box(alert),
      alertVisible:
        alert instanceof HTMLElement &&
        alert.getBoundingClientRect().width > 0 &&
        alert.getBoundingClientRect().height > 0,
      storedPlaygroundKeyCount: storedKeys.filter((key) =>
        key.startsWith('playground:v1:'),
      ).length,
      storedKeyCount: storedKeys.length,
      prefersReducedMotion: window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches,
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth,
      offenders,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
    };
  });
}

async function capture(browser, origin, phase, viewport) {
  const context = await createDesktopContext(
    browser,
    viewportContextOptions(viewport),
  );
  const pageErrors = [];
  const name = `${phase}-records-export-failure-${viewport.label}.png`;
  const path = join(EVIDENCE_DIR, name);
  const tempPath = `${path}.tmp`;
  try {
    await seedTooManyKeys(context);
    const browserPage = await context.newPage();
    browserPage.on('pageerror', (error) => pageErrors.push(String(error)));
    await browserPage.goto(pageUrl(origin), { waitUntil: 'networkidle' });
    await waitForPageReady(browserPage);
    await clickExport(browserPage);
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
  if (state.h1Count !== 1 || state.h1 !== '战绩册') {
    throw new Error(
      `${name}: expected the records h1「战绩册」, got ${String(state.h1)} ` +
        `(count ${state.h1Count})`,
    );
  }
  if (state.title !== '战绩册 · Playground Arcade') {
    throw new Error(`${name}: unexpected document.title ${state.title}`);
  }
  if (state.recordsPageCount !== 1 || state.recordsEmptyCount !== 1) {
    throw new Error(
      `${name}: expected one records page in the empty state ` +
        `(${state.recordsPageCount} pages, ${state.recordsEmptyCount} empty states)`,
    );
  }
  if (state.recordsListCount !== 0) {
    throw new Error(`${name}: the empty state must not render a records list`);
  }
  if (state.exportButtonCount !== 1) {
    throw new Error(
      `${name}: expected exactly one 导出存档 button, got ${state.exportButtonCount}`,
    );
  }
  const button = state.exportButton;
  if (button === null || button.tag !== 'BUTTON' || button.text !== '导出存档') {
    throw new Error(`${name}: unexpected export button: ${JSON.stringify(button)}`);
  }
  if (button.disabled) {
    throw new Error(`${name}: the export button must be enabled with 201 keys`);
  }
  if (state.statusRole !== 'status' || state.alertRole !== 'alert') {
    throw new Error(
      `${name}: expected status/alert live regions, got ` +
        `${state.statusRole}/${state.alertRole}`,
    );
  }
  if (state.status !== '') {
    throw new Error(`${name}: a failed export leaves the status empty, got ${state.status}`);
  }
  if (state.alert === '') {
    throw new Error(`${name}: the export failure did not populate the alert`);
  }
  if (!state.alertVisible) {
    throw new Error(`${name}: the alert region is not visible`);
  }
  if (state.storedPlaygroundKeyCount !== SEEDED_KEY_COUNT) {
    throw new Error(
      `${name}: expected ${SEEDED_KEY_COUNT} kept playground:v1: keys, got ` +
        `${state.storedPlaygroundKeyCount}`,
    );
  }
  if (record.png.width !== viewport.width || record.png.height !== viewport.height) {
    throw new Error(
      `${name}: PNG ${record.png.width}x${record.png.height} does not match ` +
        `viewport ${viewport.label}`,
    );
  }
}

function assertBefore(state, name, viewport) {
  if (state.alert !== BEFORE_ALERT) {
    throw new Error(
      `${name}: Before must paint the English save-contract reason ` +
        `(${JSON.stringify(BEFORE_ALERT)}), got ${JSON.stringify(state.alert)}`,
    );
  }
  // The defect being fixed: an English sentence in the Chinese UI.
  if (!/[A-Za-z]/.test(state.alert)) {
    throw new Error(`${name}: Before alert unexpectedly has no English text`);
  }

  // Before is the origin/main baseline, which already carries the #930
  // narrow-layout fix, so the alert is legible at both viewports and the pair
  // differs only by the copy mapping.
  if (state.scrollWidth !== state.clientWidth || state.offenders.length > 0) {
    throw new Error(
      `${name}: the Before layout must not overflow: ` +
        `scrollWidth ${state.scrollWidth}, clientWidth ${state.clientWidth}, ` +
        `offenders ${JSON.stringify(state.offenders)}`,
    );
  }
  const alertBox = state.alertBox;
  if (
    alertBox === null ||
    alertBox.x < 0 ||
    alertBox.y < 0 ||
    alertBox.right > viewport.width + 0.5 ||
    alertBox.bottom > viewport.height
  ) {
    throw new Error(
      `${name}: the alert is not fully inside the viewport: ` +
        `${JSON.stringify(alertBox)}, viewport ${viewport.label}`,
    );
  }
}

function assertAfter(state, name, viewport) {
  if (state.alert !== AFTER_ALERT) {
    throw new Error(
      `${name}: After must paint the mapped Chinese copy ` +
        `(${JSON.stringify(AFTER_ALERT)}), got ${JSON.stringify(state.alert)}`,
    );
  }
  if (/[A-Za-z]/.test(state.alert)) {
    throw new Error(
      `${name}: After alert must not contain English text: ${JSON.stringify(
        state.alert,
      )}`,
    );
  }
  if (state.alert.includes('There are more than')) {
    throw new Error(`${name}: After alert still contains the raw reason`);
  }

  if (state.scrollWidth !== state.clientWidth || state.offenders.length > 0) {
    throw new Error(
      `${name}: the fixed narrow layout must not overflow: ` +
        `scrollWidth ${state.scrollWidth}, clientWidth ${state.clientWidth}, ` +
        `offenders ${JSON.stringify(state.offenders)}`,
    );
  }
  const alertBox = state.alertBox;
  if (
    alertBox === null ||
    alertBox.x < 0 ||
    alertBox.y < 0 ||
    alertBox.right > viewport.width + 0.5 ||
    alertBox.bottom > viewport.height
  ) {
    throw new Error(
      `${name}: the alert is not fully inside the viewport: ` +
        `${JSON.stringify(alertBox)}, viewport ${viewport.label}`,
    );
  }
}

function assertRecord(record) {
  assertCommon(record);
  if (record.phase === 'before') {
    assertBefore(record.state, record.name, record.viewport);
  } else {
    assertAfter(record.state, record.name, record.viewport);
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
        alert: record.state.alert,
        alertBox: record.state.alertBox,
        storedPlaygroundKeyCount: record.state.storedPlaygroundKeyCount,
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
const afterRoot = resolve(
  REPO_ROOT,
  process.env.AFTER_ROOT ?? DEFAULT_AFTER_ROOT,
);
prepareBeforeRoot(beforeRoot);
const afterProductTree = prepareAfterRoot(afterRoot);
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
    afterCommit: AFTER_COMMIT,
    afterProductTreeSha256: afterProductTree.sha256,
    afterProductTreeFileCount: afterProductTree.fileCount,
    seededKeyPrefix: STORAGE_KEY_PREFIX,
    seededKeyCount: SEEDED_KEY_COUNT,
    beforeAlert: BEFORE_ALERT,
    afterAlert: AFTER_ALERT,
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
