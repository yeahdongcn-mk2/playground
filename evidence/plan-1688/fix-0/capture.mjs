#!/usr/bin/env node
/**
 * Before / After visual evidence for the Zhen Sha keyboard hints and CONTROLS
 * panel (Issue #1688 / PR #1734 review fixes).
 *
 * Before: task start commit 9cd2abae (no Space / Enter keyboard help in the
 *         hints or CONTROLS panel; only the three gesture cards and three
 *         gesture rows).
 * After:  main-reachable baseline 3a3f4e71 plus the in-repo patch
 *         evidence/plan-1688/fix-0/after-product.patch reconstructs historical
 *         implementation commit bb1839f2 (shared keycap labels
 *         `空格 / Enter` from `src/share/keyboard-controls.ts`, shared action
 *         copy without the duplicated "按下 / 松开" prefix, and wrapping rules
 *         scoped to `.zhen-sha-panel .control-list dd` instead of shared
 *         app.css). Historical commits are provenance only.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of the zhen-sha view, zhen-sha stylesheet and shared app.css (plus the
 * shared keyboard contract for the After tree, where it exists) before any Vite
 * build runs. The same deterministic `?debug=1` scene is rendered by real
 * Chromium in the fixed Playwright container at desktop 1440x1000 (DPR 1) and
 * touch mobile 375x667 / 320x640 (DPR 2.625), dark theme, reduced motion,
 * zh-CN, UTC.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1688-fix-0-before .plan/plan-1688-fix-0-after
 *   git archive 9cd2abae | tar -x -C .plan/plan-1688-fix-0-before
 *   git archive 3a3f4e71 | tar -x -C .plan/plan-1688-fix-0-after
 *   git apply --unidiff-zero --directory=.plan/plan-1688-fix-0-after evidence/plan-1688/fix-0/after-product.patch
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1688/fix-0/capture.mjs
 */
import { spawn, execFileSync } from 'node:child_process';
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
import { CAPTURE_REPO_ROOT } from '../../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  createTouchMobileContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1688/fix-0/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1688/fix-0';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4688;
const TEMP_DIR = '.plan/plan-1688-fix-0-captures';
const BEFORE_ROOT = '.plan/plan-1688-fix-0-before';
const AFTER_ROOT = '.plan/plan-1688-fix-0-after';
const BEFORE_COMMIT = '9cd2abae4877eaff0b2b40a1585fc665993e63fc';
const AFTER_COMMIT = '3a3f4e7176f06a837404ced44a5667964bab6ec3';
const AFTER_PATCH = 'evidence/plan-1688/fix-0/after-product.patch';
const BEFORE_PINNED_FILES = Object.freeze({
  view: 'src/games/zhen-sha/zhen-sha-view.ts',
  css: 'src/games/zhen-sha/zhen-sha.css',
  appCss: 'src/styles/app.css',
});
const AFTER_PINNED_FILES = Object.freeze({
  view: 'src/games/zhen-sha/zhen-sha-view.ts',
  css: 'src/games/zhen-sha/zhen-sha.css',
  appCss: 'src/styles/app.css',
  keyboard: 'src/share/keyboard-controls.ts',
});
const BEFORE_HASHES = Object.freeze({
  view: 'd3a26a9ad344a465b03f53c13864abf5f81374f3a59b0318aeee760df9f2768e',
  css: 'b6bb0c2e38d01eaa742f7fc5177d4878e93aca8dadc0bb8cf38f4e14a24a3cc7',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
});
const AFTER_HASHES = Object.freeze({
  view: '2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e',
  css: '26c69028e6d5c2b2cecfe4879e6d5fde01c98052dd154f3d53e940c9fda75372',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
});
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const TUTORIAL_KEY = 'playground:v1:zhen-sha.tutorial';
const SCENARIO_HASH = '#/games/zhen-sha?debug=1';
const DECLARED_TARGETS = Object.freeze([
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE_TOUCH,
]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const NODE_MODULES = join(CAPTURE_REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const AFTER_PORT = parsePreviewPort(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const BEFORE_PORT = AFTER_PORT + 1;
if (BEFORE_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${AFTER_PORT} leaves no free port for the Before preview; ` +
      `use ${DEFAULT_PREVIEW_PORT} or below 65535.`,
  );
}
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(CAPTURE_REPO_ROOT, root).split(sep).join('/') || '.';
}

function absoluteRoot(root) {
  return resolve(CAPTURE_REPO_ROOT, root);
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  if (existsSync(link)) {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink()) {
      if (readlinkSync(link) === NODE_MODULES) {
        return;
      }
      unlinkSync(link);
    } else {
      check(
        false,
        `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
          'checkout dependency link; remove it and re-run (do not copy node_modules).',
      );
    }
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function prepareTree(root, phase, expectedCommit, pinnedFiles, expectedHashes, patch = null) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}` +
        (patch === null
          ? ''
          : `\n  git apply --unidiff-zero --directory=${root} ${patch}`),
    );
  }
  const hashes = {};
  for (const [key, file] of Object.entries(pinnedFiles)) {
    const path = join(absolute, file);
    check(existsSync(path), `${phase} tree is missing ${file}`);
    const actual = sha256File(path);
    check(
      actual === expectedHashes[key],
      `${phase} tree ${root} has ${file} sha256 ${actual}; ` +
        `expected ${expectedHashes[key]} for ${expectedCommit}. ` +
        'Refusing to capture a drifted tree.',
    );
    hashes[key] = actual;
  }
  linkSharedDependencies(absolute);
  return { root, absolute, commit: expectedCommit, hashes };
}

function buildTree(tree, phase) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree first.`);
  }
  console.log(`building ${phase} (${tree.commit.slice(0, 8)}): ${tree.root}`);
  execFileSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: tree.absolute,
    stdio: 'inherit',
  });
  execFileSync(
    process.execPath,
    [join(tree.absolute, 'scripts', 'generate-pwa.mjs')],
    { cwd: tree.absolute, stdio: 'inherit' },
  );
}

function startPreview(tree, port) {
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
    { cwd: tree.absolute, stdio: ['ignore', 'ignore', 'pipe'] },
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

function pngHeader(buffer) {
  const signature = buffer.subarray(0, 8).toString('hex');
  check(signature === '89504e470d0a1a0a', 'capture did not produce a PNG');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function guideState() {
  const text = (element) =>
    element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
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
  const hintsElement = document.querySelector('[data-testid="gesture-hints"]');
  const controlsElement = document.querySelector('.zhen-sha-panel .control-list');
  const hints = [...(hintsElement?.querySelectorAll('li') ?? [])].map((item) => ({
    label: text(item.querySelector('span')),
    text: text(item),
  }));
  const controls = [...(controlsElement?.querySelectorAll(':scope > div') ?? [])].map(
    (row) => ({
      label: text(row.querySelector('dt')),
      description: text(row.querySelector('dd')),
      keycaps: [...row.querySelectorAll('dt kbd')].map((keycap) => text(keycap)),
    }),
  );
  const description = controlsElement?.querySelector('dd');
  const descriptionStyle = description ? getComputedStyle(description) : null;
  const overflow = {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  };
  return {
    status: text(document.querySelector('[data-testid="status"]')),
    h1: text(document.querySelector('h1')),
    hints,
    hintsText: text(hintsElement),
    hintsBox: box(hintsElement),
    controls,
    controlsText: text(controlsElement),
    controlsBox: box(controlsElement),
    controlsHeading: text(
      document.querySelector('.zhen-sha-panel .panel-card h2'),
    ),
    controlsStyle: descriptionStyle
      ? {
          lineHeight: descriptionStyle.lineHeight,
          overflowWrap: descriptionStyle.overflowWrap,
        }
      : null,
    overflow,
  };
}

function checkGuideState(phase, state, errors) {
  const hintLabels = state.hints.map((hint) => hint.label);
  const hintTexts = state.hints.map((hint) => hint.text);
  const controlLabels = state.controls.map((row) => row.label);
  const controlDescriptions = state.controls.map((row) => row.description);
  check(
    state.status.includes('进行中'),
    `${phase}: expected playing status, got ${JSON.stringify(state.status)}`,
  );
  check(state.h1.includes('镇煞'), `${phase}: expected Zhen Sha heading`);
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${phase}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  check(
    errors.length === 0,
    `${phase}: page reported errors: ${errors.join('; ')}`,
  );
  check(state.hints.length === 3, `${phase}: expected three hint cards`);
  check(state.controls.length >= 3, `${phase}: expected CONTROLS rows`);
  check(
    state.hintsBox !== null &&
      state.hintsBox.width > 0 &&
      state.hintsBox.height > 0,
    `${phase}: gesture hints are not visible`,
  );
  check(
    state.controlsBox !== null &&
      state.controlsBox.width > 0 &&
      state.controlsBox.height > 0,
    `${phase}: CONTROLS list is not visible`,
  );

  if (phase === 'before') {
    check(
      JSON.stringify(hintLabels) === JSON.stringify(['轻点', '长按', '松手']),
      `before: unexpected gesture hint labels ${JSON.stringify(hintLabels)}`,
    );
    check(
      JSON.stringify(hintTexts) ===
        JSON.stringify(['轻点格挡', '长按蓄势', '松手棍击']),
      `before: unexpected gesture hint copy ${JSON.stringify(hintTexts)}`,
    );
    check(
      state.controlsHeading === '三种手势',
      `before: expected the gesture-only CONTROLS heading, got ${JSON.stringify(state.controlsHeading)}`,
    );
    check(
      JSON.stringify(controlLabels) ===
        JSON.stringify(['轻点', '长按', '松手']),
      `before: unexpected CONTROLS labels ${JSON.stringify(controlLabels)}`,
    );
    check(
      JSON.stringify(controlDescriptions) ===
        JSON.stringify(['格挡杀招', '蓄起金棍', '一棍击出']),
      `before: unexpected CONTROLS copy ${JSON.stringify(controlDescriptions)}`,
    );
    check(
      state.controls.every((row) => row.keycaps.length === 0),
      'before: expected no keyboard keycaps in CONTROLS',
    );
    check(
      !/空格|Space|Enter|按下|松开/.test(state.hintsText) &&
        !/空格|Space|Enter|按下|松开/.test(state.controlsText),
      'before: unexpected keyboard help copy',
    );
    check(
      state.controlsStyle?.overflowWrap !== 'anywhere',
      'before: unexpected scoped CONTROLS wrapping style',
    );
    return;
  }

  check(
    JSON.stringify(hintLabels) ===
      JSON.stringify(['轻点 / 长按 / 松手', '空格 / Enter', '空格 / Enter']),
    `after: unexpected gesture hint labels ${JSON.stringify(hintLabels)}`,
  );
  check(
    JSON.stringify(hintTexts) ===
      JSON.stringify([
        '轻点 / 长按 / 松手格挡 / 蓄势 / 棍击',
        '空格 / Enter按下：格挡并开始蓄势',
        '空格 / Enter松开：蓄势后棍击，短按只格挡',
      ]),
    `after: unexpected gesture hint copy ${JSON.stringify(hintTexts)}`,
  );
  check(
    state.controlsHeading === '手势与键位',
    `after: expected the gesture and keyboard CONTROLS heading, got ${JSON.stringify(state.controlsHeading)}`,
  );
  check(
    JSON.stringify(controlLabels) ===
      JSON.stringify(['轻点', '长按', '松手', '空格 / Enter', '空格 / Enter']),
    `after: unexpected CONTROLS labels ${JSON.stringify(controlLabels)}`,
  );
  check(
    JSON.stringify(controlDescriptions) ===
      JSON.stringify([
        '格挡杀招',
        '蓄起金棍',
        '一棍击出',
        '按下：格挡并开始蓄势',
        '松开：蓄势后棍击，短按只格挡',
      ]),
    `after: unexpected CONTROLS copy ${JSON.stringify(controlDescriptions)}`,
  );
  const keycaps = state.controls.map((row) => row.keycaps.join(' / '));
  check(
    JSON.stringify(keycaps) ===
      JSON.stringify(['', '', '', '空格 / Enter', '空格 / Enter']),
    `after: unexpected CONTROLS keycaps ${JSON.stringify(keycaps)}`,
  );
  check(
    !state.hintsText.includes('Space') && !state.controlsText.includes('Space'),
    'after: expected shared keycap labels instead of raw Space code',
  );
  check(
    !state.hintsText.includes('按下按下') &&
      !state.hintsText.includes('松开松开') &&
      !state.controlsText.includes('按下按下') &&
      !state.controlsText.includes('松开松开'),
    'after: duplicated action prefix remains in the keyboard help copy',
  );
  check(
    state.controlsStyle?.overflowWrap === 'anywhere' &&
      state.controlsStyle.lineHeight !== 'normal',
    `after: expected the scoped CONTROLS wrapping style, got ${JSON.stringify(state.controlsStyle)}`,
  );
}

async function captureViewport(browser, origin, phase, viewport, records) {
  const context =
    viewport.kind === 'desktop'
      ? await createDesktopContext(browser, {
          viewport: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: 1,
          colorScheme: COLOR_SCHEME,
          reducedMotion: REDUCED_MOTION,
          locale: LOCALE,
          timezoneId: TIMEZONE,
        })
      : await createTouchMobileContext(browser, {
          viewport: { width: viewport.width, height: viewport.height },
          screen: { width: viewport.width, height: viewport.height },
          colorScheme: COLOR_SCHEME,
          reducedMotion: REDUCED_MOTION,
          locale: LOCALE,
          timezoneId: TIMEZONE,
        });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  try {
    await page.addInitScript((key) => {
      window.localStorage.setItem(key, 'done');
    }, TUTORIAL_KEY);
    await page.goto(`${origin}/${SCENARIO_HASH}`, {
      waitUntil: 'networkidle',
    });
    await page.getByTestId('gesture-hints').waitFor();
    await page.locator('.zhen-sha-panel .control-list').waitFor();
    await page.getByTestId('status').filter({ hasText: '进行中' }).waitFor();
    await settleCapturePaint(page);
    const state = await page.evaluate(guideState);
    checkGuideState(phase, state, errors);
    const name = `${phase}-zhen-sha-keyboard-help-${viewport.name}.png`;
    await captureScreenshot(page, name, {
      engine: ENGINE,
      fullPage: true,
      outputDir: TEMP_DIR,
      colorScheme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    const tempPath = join(CAPTURE_REPO_ROOT, TEMP_DIR, name);
    const buffer = readFileSync(tempPath);
    const png = pngHeader(buffer);
    records.push({
      name,
      phase,
      viewport: viewport.name,
      viewportPixels: { width: viewport.width, height: viewport.height },
      dpr: viewport.dpr,
      png,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      state,
      assertions: {
        statusPlaying: state.status.includes('进行中'),
        noHorizontalOverflow:
          state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
        hintsCount: state.hints.length,
        controlsCount: state.controls.length,
        keyboardHelp: state.controls.some((row) =>
          row.label.includes('空格'),
        ),
        noDuplicatedActionPrefix:
          !state.hintsText.includes('按下按下') &&
          !state.hintsText.includes('松开松开') &&
          !state.controlsText.includes('按下按下') &&
          !state.controlsText.includes('松开松开'),
        pageErrors: errors.length,
      },
    });
  } finally {
    await context.close();
  }
}

const VIEWPORTS = Object.freeze([
  Object.freeze({
    kind: 'desktop',
    name: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    dpr: 1,
  }),
  Object.freeze({
    kind: 'touch-mobile',
    name: 'mobile-375x667',
    width: 375,
    height: 667,
    dpr: 2.625,
  }),
  Object.freeze({
    kind: 'touch-mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
    dpr: 2.625,
  }),
]);
const beforeTree = prepareTree(
  BEFORE_ROOT,
  'before',
  BEFORE_COMMIT,
  BEFORE_PINNED_FILES,
  BEFORE_HASHES,
);
const afterTree = prepareTree(
  AFTER_ROOT,
  'after',
  AFTER_COMMIT,
  AFTER_PINNED_FILES,
  AFTER_HASHES,
  AFTER_PATCH,
);
buildTree(beforeTree, 'before');
buildTree(afterTree, 'after');

mkdirSync(join(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true });
let beforeServer = null;
let afterServer = null;
let browser = null;
const records = [];
let published = false;
try {
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });

  beforeServer = startPreview(beforeTree, BEFORE_PORT);
  await waitForPreviewServer(beforeServer, {
    origin: BEFORE_ORIGIN,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);
  for (const viewport of VIEWPORTS) {
    await captureViewport(browser, BEFORE_ORIGIN, 'before', viewport, records);
  }
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(afterTree, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  for (const viewport of VIEWPORTS) {
    await captureViewport(browser, AFTER_ORIGIN, 'after', viewport, records);
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    title:
      'Zhen Sha keyboard hints and CONTROLS panel Before / After evidence (Issue #1688 / PR #1734)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    afterPatch: AFTER_PATCH,
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        hashes: beforeTree.hashes,
      },
      after: {
        commit: AFTER_COMMIT,
        hashes: afterTree.hashes,
      },
    },
    captureCommand:
      'npm run screenshots:container -- evidence/plan-1688/fix-0/capture.mjs',
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    tutorialStorage: { key: TUTORIAL_KEY, value: 'done' },
    page: SCENARIO_HASH,
    beforePort: BEFORE_PORT,
    afterPort: AFTER_PORT,
    viewports: VIEWPORTS,
    records,
  };

  const evidenceDir = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
  const reportPath = join(evidenceDir, REPORT_NAME);
  const reportTempPath = `${reportPath}.tmp`;
  writeFileSync(reportTempPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const record of records) {
    renameSync(
      join(CAPTURE_REPO_ROOT, TEMP_DIR, record.name),
      join(evidenceDir, record.name),
    );
  }
  renameSync(reportTempPath, reportPath);
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const record of records) {
      try {
        unlinkSync(join(CAPTURE_REPO_ROOT, TEMP_DIR, record.name));
      } catch {
        // The temporary screenshot may already be gone.
      }
    }
    try {
      unlinkSync(join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, `${REPORT_NAME}.tmp`));
    } catch {
      // The report temp was never written or was already published.
    }
  }
  await closeCaptureBrowser(browser);
  await stopServer(beforeServer);
  await stopServer(afterServer);
}
