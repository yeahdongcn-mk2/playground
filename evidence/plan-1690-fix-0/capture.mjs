#!/usr/bin/env node
/**
 * Before / After visual evidence for the Snake control-panel keycaps
 * (Issue #1690 / PR #1738 review fixes).
 *
 * Before: baseline main, whose panel hard-codes the `<kbd>` copy.
 * After:  the origin/main-reachable PR #1738 squash merge commit, whose panel
 *         renders the same copy from the shared
 *         `src/share/keyboard-controls.ts` contract and tags each `<kbd>` with
 *         `data-code`. Its product tree is identical to the historical PR
 *         branch commit 0bb00fd2, which is provenance only.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of `src/games/snake/snake-view.ts` before any Vite build runs. The
 * same deterministic ready scene (`?debug=1&food=11,10`) is rendered by real
 * Chromium in the fixed Playwright container at desktop 1440x1000 (DPR 1) and
 * phone 320x640 (DPR 2), dark theme, reduced motion, zh-CN.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1690-fix-0-before .plan/plan-1690-fix-0-after
 *   git archive 87c21ecdcbfb31d7c574c82c9138398b9c26ad7f | tar -x -C .plan/plan-1690-fix-0-before
 *   git archive 65ede0cda997507f9a016092fdb60b3103b8594c | tar -x -C .plan/plan-1690-fix-0-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1690-fix-0/capture.mjs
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
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  createMobileContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1690-fix-0/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1690-fix-0';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4691;
const TEMP_DIR = '.plan/plan-1690-fix-0-captures';
const BEFORE_ROOT = '.plan/plan-1690-fix-0-before';
const AFTER_ROOT = '.plan/plan-1690-fix-0-after';
const BEFORE_COMMIT = '87c21ecdcbfb31d7c574c82c9138398b9c26ad7f';
const AFTER_COMMIT = '65ede0cda997507f9a016092fdb60b3103b8594c';
const BEFORE_VIEW_SHA256 =
  'fb53a263b7cd31744537a3c2026242199708b97856b9b982f8846ea208004b01';
const AFTER_VIEW_SHA256 =
  '05badd9794ffda644d0317a40b4a14da1b4a814853c37be9cddccfe61c2a5f0f';
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const SNAKE_HASH = '#/games/snake?debug=1&food=11,10';
const EXPECTED_KEYCAP_CODES = Object.freeze([
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
]);
const EXPECTED_KEYCAP_LABELS = Object.freeze([
  '↑',
  '←',
  '↓',
  '→',
  'W',
  'A',
  'S',
  'D',
  '空格',
  'Enter',
  'P',
  'Esc',
  'R',
]);
const DECLARED_TARGETS = Object.freeze([
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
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

function prepareTree(root, phase, expectedCommit) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}`,
    );
  }
  const viewPath = join(absolute, 'src', 'games', 'snake', 'snake-view.ts');
  check(existsSync(viewPath), `${phase} tree is missing ${viewPath}`);
  const viewSha256 = sha256File(viewPath);
  const expectedSha256 =
    phase === 'before' ? BEFORE_VIEW_SHA256 : AFTER_VIEW_SHA256;
  check(
    viewSha256 === expectedSha256,
    `${phase} tree ${root} has snake-view.ts sha256 ${viewSha256}; ` +
      `expected ${expectedSha256} for ${expectedCommit}. Refusing to capture a drifted tree.`,
  );
  linkSharedDependencies(absolute);
  return { root, absolute, commit: expectedCommit, viewSha256 };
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
    {
      cwd: tree.absolute,
      stdio: 'inherit',
    },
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

function snakeState() {
  const root = document.querySelector('[data-testid="snake-game"]');
  const panel =
    document.querySelector('[data-testid="snake-controls"]') ??
    document.querySelector('.control-list');
  const keys = panel
    ? [...panel.querySelectorAll('kbd')].map((key) => ({
        code: key.getAttribute('data-code'),
        keycap: (key.textContent ?? '').trim(),
      }))
    : [];
  const rect = panel?.getBoundingClientRect();
  const overflow = {
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  };
  return {
    status: root?.getAttribute('data-status') ?? '',
    overlayHidden:
      document.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden') ??
      null,
    panelVisible: rect !== undefined && rect.width > 0 && rect.height > 0,
    keys,
    overflow,
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? '',
  };
}

function checkSnakeState(phase, state, errors) {
  check(
    state.status === 'ready',
    `${phase}: expected ready status, got ${JSON.stringify(state.status)}`,
  );
  check(
    state.overlayHidden === false,
    `${phase}: expected the ready overlay to be visible`,
  );
  check(state.panelVisible, `${phase}: control panel is not visible`);
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${phase}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
  check(
    errors.length === 0,
    `${phase}: page reported errors: ${errors.join('; ')}`,
  );
  const labels = state.keys.map((key) => key.keycap);
  check(
    JSON.stringify(labels) === JSON.stringify([...EXPECTED_KEYCAP_LABELS]),
    `${phase}: unexpected keycap labels ${JSON.stringify(labels)}`,
  );
  if (phase === 'before') {
    check(
      state.keys.every((key) => key.code === null),
      'before: baseline panel should not carry shared data-code attributes yet',
    );
    return;
  }
  check(
    JSON.stringify(state.keys.map((key) => key.code)) ===
      JSON.stringify([...EXPECTED_KEYCAP_CODES]),
    `after: unexpected keycap codes ${JSON.stringify(state.keys.map((key) => key.code))}`,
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
      : await createMobileContext(browser, {
          viewport: { width: viewport.width, height: viewport.height },
          screen: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: 2,
          isMobile: true,
          hasTouch: true,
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
    await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
    await page.goto(`${origin}/${SNAKE_HASH}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="snake-game"][data-status="ready"]');
    await page.waitForSelector('[data-testid="snake-board"] canvas');
    await page.waitForFunction(
      () => window.__playground?.getState().status === 'ready',
    );
    await settleCapturePaint(page);
    const state = await page.evaluate(snakeState);
    checkSnakeState(phase, state, errors);
    const name = `${phase}-snake-controls-${viewport.name}.png`;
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
      dpr: viewport.kind === 'desktop' ? 1 : 2,
      png,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      state,
      assertions: {
        statusReady: state.status === 'ready',
        noHorizontalOverflow:
          state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
        keycapCount: state.keys.length,
        sharedDataCodeCount: state.keys.filter((key) => key.code !== null)
          .length,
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
  }),
  Object.freeze({
    kind: 'mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
  }),
]);
const beforeTree = prepareTree(BEFORE_ROOT, 'before', BEFORE_COMMIT);
const afterTree = prepareTree(AFTER_ROOT, 'after', AFTER_COMMIT);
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
      'Snake control-panel keycaps Before / After evidence (Issue #1690 / PR #1738 review fixes)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        viewSha256: beforeTree.viewSha256,
      },
      after: {
        commit: AFTER_COMMIT,
        viewSha256: afterTree.viewSha256,
      },
    },
    captureCommand:
      'npm run screenshots:container -- evidence/plan-1690-fix-0/capture.mjs',
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    page: SNAKE_HASH,
    beforePort: BEFORE_PORT,
    afterPort: AFTER_PORT,
    viewports: VIEWPORTS,
    expectedKeycaps: EXPECTED_KEYCAP_CODES.map((code, index) => ({
      code,
      keycap: EXPECTED_KEYCAP_LABELS[index],
    })),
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
