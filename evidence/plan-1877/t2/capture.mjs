#!/usr/bin/env node
/**
 * Before / After visual evidence for the Zhen Sha gamepad connection hint
 * (Issue #1877 / t2, PR #1893).
 *
 * Before: main baseline 3d82e8f6 — no gamepad subscription and no
 *         `data-testid="gamepad-hint"` even when a standard gamepad is present.
 * After:  the same main-reachable baseline 3d82e8f6 plus the in-repo patch
 *         evidence/plan-1877/t2/after-product.patch — reconstructs the
 *         historical PR branch product tree (6bd508a4 / a4a8f037), whose
 *         connection event appends exactly one `gamepad-hint` with
 *         `gamepadHintFor('zhen-sha')`. origin/main has no product-tree-
 *         identical squash commit, so the patch is the reproduction pin.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of the zhen-sha view / stylesheet and the shared app, keyboard and
 * gamepad inputs before any Vite build runs. The same deterministic
 * `?debug=1` scene with an injected standard gamepad is rendered by real
 * Chromium in the fixed Playwright container at desktop 1440x1000 (DPR 1) and
 * touch mobile 320x640 (DPR 2.625), dark theme, reduced motion, zh-CN, UTC.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1877-t2-before .plan/plan-1877-t2-after
 *   git archive 3d82e8f6 | tar -x -C .plan/plan-1877-t2-before
 *   git archive 3d82e8f6 | tar -x -C .plan/plan-1877-t2-after
 *   git apply --unidiff-zero --directory=.plan/plan-1877-t2-after evidence/plan-1877/t2/after-product.patch
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1877/t2/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-1877/t2/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1877/t2';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4693;
const TEMP_DIR = '.plan/plan-1877-t2-captures';
const BEFORE_ROOT = '.plan/plan-1877-t2-before';
const AFTER_ROOT = '.plan/plan-1877-t2-after';
const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_PATCH = 'evidence/plan-1877/t2/after-product.patch';
const PINNED_FILES = Object.freeze({
  view: 'src/games/zhen-sha/zhen-sha-view.ts',
  css: 'src/games/zhen-sha/zhen-sha.css',
  appCss: 'src/styles/app.css',
  keyboard: 'src/share/keyboard-controls.ts',
  gamepadControls: 'src/share/gamepad-controls.ts',
  gamepad: 'src/core/gamepad.ts',
});
const BEFORE_HASHES = Object.freeze({
  view: '2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e',
  css: '26c69028e6d5c2b2cecfe4879e6d5fde01c98052dd154f3d53e940c9fda75372',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
  gamepadControls: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepad: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
});
const AFTER_HASHES = Object.freeze({
  view: '933b256ac5a930e493df683ddf9c4d59ca937fae2b806aecd617e7f03cc44515',
  css: 'b4fae518274a2c939c75bbacc6dcaab3bcbf04e9931183e0d10cd3b0596dd158',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
  gamepadControls: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepad: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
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

function prepareTree(
  root,
  phase,
  expectedCommit,
  pinnedFiles,
  expectedHashes,
  patch = null,
) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    const patchStep =
      patch === null ? '' : `\n  git apply --unidiff-zero --directory=${root} ${patch}`;
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}` +
        patchStep,
    );
  }
  const hashes = {};
  for (const [key, file] of Object.entries(pinnedFiles)) {
    const path = join(absolute, file);
    check(existsSync(path), `${phase} tree is missing ${file}`);
    const actual = sha256File(path);
    const label =
      patch === null ? expectedCommit : `${expectedCommit} + ${patch}`;
    check(
      actual === expectedHashes[key],
      `${phase} tree ${root} has ${file} sha256 ${actual}; ` +
        `expected ${expectedHashes[key]} for ${label}. ` +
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
  const gamepadHintNodes = [
    ...(hintsElement?.querySelectorAll('[data-testid="gamepad-hint"]') ?? []),
  ];
  const gamepadHints = gamepadHintNodes.map((item) => text(item));
  const getGamepadsAvailable = typeof navigator.getGamepads === 'function';
  const pads = getGamepadsAvailable ? [...navigator.getGamepads()] : [];
  const gamepadProbe = {
    apiAvailable: getGamepadsAvailable,
    connectedPadCount: pads.filter((pad) => pad?.connected === true).length,
    firstPadConnected: pads[0]?.connected === true,
    firstPadMapping: pads[0]?.mapping ?? null,
  };
  return {
    status: text(document.querySelector('[data-testid="status"]')),
    h1: text(document.querySelector('h1')),
    hints,
    hintsText: text(hintsElement),
    gamepadHints,
    gamepadHintBox: box(gamepadHintNodes[0] ?? null),
    gamepadProbe,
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
  check(
    state.controls.length === 5,
    `${phase}: expected five CONTROLS rows, got ${state.controls.length}`,
  );
  check(
    state.controlsHeading === '手势与键位',
    `${phase}: expected the gesture and keyboard CONTROLS heading, got ${JSON.stringify(state.controlsHeading)}`,
  );
  check(
    state.controlsText.includes('空格 / Enter'),
    `${phase}: expected the existing keyboard help to remain visible`,
  );
  check(
    state.gamepadProbe.apiAvailable &&
      state.gamepadProbe.connectedPadCount === 1 &&
      state.gamepadProbe.firstPadConnected &&
      state.gamepadProbe.firstPadMapping === 'standard',
    `${phase}: connected standard gamepad is not visible to navigator.getGamepads(): ${JSON.stringify(state.gamepadProbe)}`,
  );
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
      state.hints.length === 3,
      `before: expected three keyboard hint cards, got ${state.hints.length}`,
    );
    check(
      state.gamepadHints.length === 0,
      `before: unexpected gamepad hint with a connected controller: ${JSON.stringify(state.gamepadHints)}`,
    );
    check(
      state.gamepadHintBox === null,
      `before: unexpected gamepad hint box: ${JSON.stringify(state.gamepadHintBox)}`,
    );
    check(
      JSON.stringify(hintLabels) ===
        JSON.stringify(['轻点 / 长按 / 松手', '空格 / Enter', '空格 / Enter']),
      `before: unexpected gesture hint labels ${JSON.stringify(hintLabels)}`,
    );
    return;
  }

  check(
    state.hints.length === 4,
    `after: expected three keyboard hint cards plus one gamepad hint, got ${state.hints.length}`,
  );
  check(
    state.gamepadHints.length === 1,
    `after: expected exactly one gamepad hint, got ${JSON.stringify(state.gamepadHints)}`,
  );
  check(
    state.gamepadHints[0] === 'A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始',
    `after: unexpected gamepad hint copy ${JSON.stringify(state.gamepadHints[0])}`,
  );
  check(
    state.gamepadHintBox !== null &&
      state.gamepadHintBox.width > 0 &&
      state.gamepadHintBox.height > 0,
    `after: gamepad hint element is not visible: ${JSON.stringify(state.gamepadHintBox)}`,
  );
  check(
    JSON.stringify(hintLabels) ===
      JSON.stringify(['轻点 / 长按 / 松手', '空格 / Enter', '空格 / Enter', '']),
    `after: unexpected gesture hint labels ${JSON.stringify(hintLabels)}`,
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
    await page.addInitScript(
      (key) => {
        window.localStorage.setItem(key, 'done');
        const pad = {
          index: 0,
          id: 'Fake Standard Gamepad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)',
          connected: true,
          mapping: 'standard',
          timestamp: 0,
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 17 }, () => ({
            pressed: false,
            touched: false,
            value: 0,
          })),
        };
        Object.defineProperty(navigator, 'getGamepads', {
          configurable: true,
          value: () => [pad, null, null, null],
        });
      },
      TUTORIAL_KEY,
    );
    await page.goto(`${origin}/${SCENARIO_HASH}`, {
      waitUntil: 'networkidle',
    });
    await page.getByTestId('gesture-hints').waitFor();
    await page.locator('.zhen-sha-panel .control-list').waitFor();
    if (phase === 'after') {
      await page.getByTestId('gamepad-hint').waitFor();
    }
    await page.getByTestId('status').filter({ hasText: '进行中' }).waitFor();
    await settleCapturePaint(page);
    const state = await page.evaluate(guideState);
    checkGuideState(phase, state, errors);
    const name = `${phase}-zhen-sha-gamepad-hint-${viewport.name}.png`;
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
        gamepadHintsCount: state.gamepadHints.length,
        gamepadHintText: state.gamepadHints[0] ?? null,
        gamepadHintVisible:
          state.gamepadHintBox !== null &&
          state.gamepadHintBox.width > 0 &&
          state.gamepadHintBox.height > 0,
        gamepadApiAvailable: state.gamepadProbe.apiAvailable,
        connectedGamepads: state.gamepadProbe.connectedPadCount,
        firstPadMapping: state.gamepadProbe.firstPadMapping,
        keyboardHelp: state.controlsText.includes('空格 / Enter'),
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
  PINNED_FILES,
  BEFORE_HASHES,
);
const afterTree = prepareTree(
  AFTER_ROOT,
  'after',
  AFTER_COMMIT,
  PINNED_FILES,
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
      'Zhen Sha gamepad connection hint Before / After evidence (Issue #1877 / t2 / PR #1893)',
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
      'npm run screenshots:container -- evidence/plan-1877/t2/capture.mjs',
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
