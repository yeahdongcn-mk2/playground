#!/usr/bin/env node
/**
 * Before / After visual evidence for the Minesweeper gamepad connection hint
 * (Issue #1877 / t1, replayed onto latest main).
 *
 * Before: main baseline be7968ed — no gamepad subscription and no
 *         `data-testid="gamepad-hint"` even when a standard gamepad is present.
 * After:  main squash merge 4de690f6 — the re-landed minesweeper gamepad
 *         implementation (same product tree as the historical PR branch commit
 *         77ca00c1) — when a standard gamepad is connected (including at
 *         mount), exactly one `gamepad-hint` with `gamepadHintFor('minesweeper')`
 *         is appended to the existing CONTROLS card.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of the minesweeper view / stylesheet and the shared app, keyboard and
 * gamepad inputs before any Vite build runs. The same deterministic
 * `?debug=1` READY scene with an injected standard gamepad is rendered by real
 * Chromium in the fixed Playwright container at desktop 1440x1000 (DPR 1) and
 * touch mobile 320x640 (DPR 2.625), dark theme, reduced motion, zh-CN, UTC.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1877-t1-before .plan/plan-1877-t1-after
 *   git archive be7968ed | tar -x -C .plan/plan-1877-t1-before
 *   git archive 4de690f6 | tar -x -C .plan/plan-1877-t1-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1877/t1/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-1877/t1/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1877/t1';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4695;
const TEMP_DIR = '.plan/plan-1877-t1-captures';
const BEFORE_ROOT = '.plan/plan-1877-t1-before';
const AFTER_ROOT = '.plan/plan-1877-t1-after';
const BEFORE_COMMIT = 'be7968ed38d26f5715206852d44a01e0a231d50a';
const AFTER_COMMIT = '4de690f6cd49b7cbaa542968aefea1399dab3417';
const PINNED_FILES = Object.freeze({
  view: 'src/games/minesweeper/view.ts',
  css: 'src/games/minesweeper/minesweeper.css',
  appCss: 'src/styles/app.css',
  keyboard: 'src/share/keyboard-controls.ts',
  gamepadControls: 'src/share/gamepad-controls.ts',
  gamepad: 'src/core/gamepad.ts',
});
const BEFORE_HASHES = Object.freeze({
  view: '998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add',
  css: 'f7c800b343d0b51ad10920308d88a969f0d679dccd9da71bb7e56b3b4a0ef756',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
  gamepadControls: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepad: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
});
const AFTER_HASHES = Object.freeze({
  view: 'e5df9d867ee55495a55bb7bef3969e0d59519d3142c24add63381eb86699fb0f',
  css: 'f7c800b343d0b51ad10920308d88a969f0d679dccd9da71bb7e56b3b4a0ef756',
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
const SCENARIO_HASH = '#/games/minesweeper?debug=1';
const HINT_COPY =
  '方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始';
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

function prepareTree(root, phase, expectedCommit, pinnedFiles, expectedHashes) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}`,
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
  const panel = document.querySelector('.minesweeper-panel');
  const controlsCard = panel?.querySelector('.panel-card') ?? null;
  const controlsList = controlsCard?.querySelector('.control-list') ?? null;
  const keyboardHelp = document.querySelector(
    '[data-testid="keyboard-help-controls"]',
  );
  const hintElement = document.querySelector('[data-testid="gamepad-hint"]');
  const gamepadHints = [
    ...document.querySelectorAll('[data-testid="gamepad-hint"]'),
  ].map((item) => text(item));
  const overflow = {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  };
  return {
    status: text(document.querySelector('[data-testid="status"]')),
    h1: text(document.querySelector('h1')),
    controlsHeading: text(controlsCard?.querySelector('h2') ?? null),
    controlsText: text(controlsList),
    controlsRows: controlsList?.querySelectorAll(':scope > div').length ?? 0,
    keyboardHelpText: text(keyboardHelp),
    keyboardHelpBox: box(keyboardHelp),
    controlsBox: box(controlsCard),
    gamepadHints,
    gamepadHintInsideControls:
      hintElement !== null && controlsCard?.contains(hintElement) === true,
    gamepadHintBox: box(hintElement),
    boardCells: document.querySelectorAll('[data-cell]').length,
    boardBox: box(document.querySelector('[data-testid="minesweeper-board"]')),
    overflow,
  };
}

function checkGuideState(phase, state, errors) {
  check(
    state.status === '待开始',
    `${phase}: expected READY status, got ${JSON.stringify(state.status)}`,
  );
  check(state.h1.includes('扫雷'), `${phase}: expected Minesweeper heading`);
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${phase}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  check(
    errors.length === 0,
    `${phase}: page reported errors: ${errors.join('; ')}`,
  );
  check(
    state.controlsHeading === '操作',
    `${phase}: expected the controls card heading, got ${JSON.stringify(state.controlsHeading)}`,
  );
  check(
    state.controlsRows === 4 &&
      state.controlsText.includes('左键') &&
      state.controlsText.includes('右键') &&
      state.controlsText.includes('触屏') &&
      state.controlsText.includes('按钮'),
    `${phase}: expected the four existing pointer CONTROLS rows, got ${JSON.stringify(state.controlsText)}`,
  );
  check(
    state.keyboardHelpText.includes('棋盘焦点上移') &&
      state.keyboardHelpText.includes('翻开当前格') &&
      state.keyboardHelpText.includes('切换插旗'),
    `${phase}: expected the existing keyboard help to remain visible, got ${JSON.stringify(state.keyboardHelpText)}`,
  );
  check(
    state.keyboardHelpBox !== null &&
      state.keyboardHelpBox.width > 0 &&
      state.keyboardHelpBox.height > 0,
    `${phase}: keyboard help is not visible`,
  );
  check(
    state.controlsBox !== null &&
      state.controlsBox.width > 0 &&
      state.controlsBox.height > 0,
    `${phase}: controls card is not visible`,
  );
  check(
    state.boardBox !== null &&
      state.boardBox.width > 0 &&
      state.boardBox.height > 0 &&
      state.boardCells === 81,
    `${phase}: expected the 9x9 READY board, got ${state.boardCells} cells`,
  );

  if (phase === 'before') {
    check(
      state.gamepadHints.length === 0,
      `before: unexpected gamepad hint with a connected controller: ${JSON.stringify(state.gamepadHints)}`,
    );
    check(
      !state.gamepadHintInsideControls,
      'before: unexpected gamepad hint position',
    );
    return;
  }

  check(
    state.gamepadHints.length === 1,
    `after: expected exactly one gamepad hint, got ${JSON.stringify(state.gamepadHints)}`,
  );
  check(
    state.gamepadHints[0] === HINT_COPY,
    `after: unexpected gamepad hint copy ${JSON.stringify(state.gamepadHints[0])}`,
  );
  check(
    state.gamepadHintInsideControls,
    'after: expected the gamepad hint inside the controls card',
  );
  check(
    state.gamepadHintBox !== null &&
      state.gamepadHintBox.width > 0 &&
      state.gamepadHintBox.height > 0,
    'after: gamepad hint is not visible',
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
    await page.addInitScript(() => {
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
    });
    await page.goto(`${origin}/${SCENARIO_HASH}`, {
      waitUntil: 'networkidle',
    });
    await page.getByTestId('minesweeper-game').waitFor();
    await page.locator('[data-cell]').first().waitFor();
    await page.getByTestId('overlay').waitFor({ state: 'hidden' });
    await page.getByTestId('status').filter({ hasText: '待开始' }).waitFor();
    if (phase === 'after') {
      await page.getByTestId('gamepad-hint').waitFor();
    }
    await settleCapturePaint(page);
    const state = await page.evaluate(guideState);
    checkGuideState(phase, state, errors);
    const name = `${phase}-minesweeper-gamepad-hint-${viewport.name}.png`;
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
        statusReady: state.status === '待开始',
        noHorizontalOverflow:
          state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
        controlsCount: state.controlsRows,
        keyboardHelp: state.keyboardHelpText.includes('棋盘焦点上移'),
        gamepadHintsCount: state.gamepadHints.length,
        gamepadHintText: state.gamepadHints[0] ?? null,
        gamepadHintInsideControls: state.gamepadHintInsideControls,
        boardCells: state.boardCells,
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
      'Minesweeper gamepad connection hint Before / After evidence (Issue #1877 / t1)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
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
      'npm run screenshots:container -- evidence/plan-1877/t1/capture.mjs',
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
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
