#!/usr/bin/env node
/**
 * Before / After evidence for #1876 t2 (Tetris gamepad input).
 *
 * Two fixed product trees are captured through the fixed Playwright container:
 *
 *   before: baseline main 3d82e8f6 (the page ignores GameServices.gamepad and
 *           renders no connection hint even when a standard controller is
 *           connected);
 *   after:  main 789053b3, the squash merge of PR #1899 (the first connected
 *           controller feeds the player-1 input path, and one connection hint
 *           appears in the existing operations panel). Its product tree is
 *           byte-identical to the historical PR branch commit, which is
 *           provenance only and is never a reproduction pin.
 *
 * The linked worktree's `.git` file points outside the capture container, so
 * both archives are expanded on the host first:
 *
 *   rm -rf .plan/plan-1876-tetris-before .plan/plan-1876-tetris-after
 *   mkdir -p .plan/plan-1876-tetris-before .plan/plan-1876-tetris-after
 *   git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-tetris-before
 *   git archive 789053b3e11ef51fe2b3719616ce6b2990d1c08a | tar -x -C .plan/plan-1876-tetris-after
 *   npm run deps:worktree
 *
 * Then run both phases through the fixed capture container entry. The
 * `--after-commit` flag is optional, but when present it must equal the pinned
 * After commit; both archives are checked against their pinned product-tree
 * digests before any server starts, so an unpinned or drifted build is refused.
 *
 *   npm run screenshots:container -- evidence/plan-1876/tetris/capture.mjs --after-commit 789053b3e11ef51fe2b3719616ce6b2990d1c08a
 *
 * Each phase is served by the same Vite dev server definition, rendered by
 * real Chromium headless at 1440x1000 and 320x640, DPR 1, dark theme,
 * reducedMotion reduce, zh-CN and UTC. A standard gamepad is injected through
 * `navigator.getGamepads` before the application loads in both phases. The
 * Before phase asserts that the controller is visible to the page while no
 * gamepad hint exists; the After phase asserts exactly one hint whose copy
 * comes from gamepadHintFor('tetris'), placed in the existing tetris-panel
 * hint area beside the unchanged original hint, without horizontal overflow.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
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
} from '../../../scripts/lib/capture-env.mjs';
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
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
} from '../../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../../scripts/lib/preview-server.mjs';
import { parseCommitFlagValue } from '../../../scripts/lib/capture-flags.mjs';
import { computeProductTreeDigest } from '../../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1876/tetris/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1876/tetris';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4862;
const BEFORE_ROOT = '.plan/plan-1876-tetris-before';
const AFTER_ROOT = '.plan/plan-1876-tetris-after';
const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const BEFORE_SHORT = '3d82e8f6';
const AFTER_COMMIT = '789053b3e11ef51fe2b3719616ce6b2990d1c08a';
const AFTER_SHORT = '789053b3';
const BEFORE_PRODUCT_TREE_SHA256 =
  '098cd677f0d3fefa4d5470671bfe3ab6200842c44e60d287455490244492f063';
const AFTER_PRODUCT_TREE_SHA256 =
  'd10da78e1cf2e442bdf9b80c84ef79e0f0acb1875cacf874f38678d4600cdef2';
const PRODUCT_FILE_COUNT = 178;
const BEFORE_VIEW_SHA256 =
  '1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d';
const AFTER_VIEW_SHA256 =
  '2968a0ce5429d9a1f1dd1e3b79d16927caec5b734c86b8c88d675e9ea25f6772';
const GAMEPAD_CONTROLS_SHA256 =
  'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119';
const GAMEPAD_RUNTIME_SHA256 =
  '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c';
// `seed=2` pins the debug 7-bag draw so the "next" preview (I) stays stable
// across recaptures, keeping the READY screenshots byte-reproducible.
const TETRIS_HASH = '#/games/tetris?debug=1&piece=T&seed=2';
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const SETTLE_MS = 400;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const EXPECTED_STATUS = '待开始';
const EXPECTED_HINT =
  '方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始';
const ORIGINAL_HINT =
  '消行得分并提升等级，堆到顶端就结束。移动端可以用棋盘下方的按钮操作。';
const VIEWPORTS = Object.freeze([
  Object.freeze({ label: '1440x1000', width: 1440, height: 1000 }),
  Object.freeze({ label: '320x640', width: 320, height: 640 }),
]);
const PINNED_TREES = Object.freeze({
  before: Object.freeze({
    commit: BEFORE_COMMIT,
    short: BEFORE_SHORT,
    root: BEFORE_ROOT,
    productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
    tetrisViewSha256: BEFORE_VIEW_SHA256,
  }),
  after: Object.freeze({
    commit: AFTER_COMMIT,
    short: AFTER_SHORT,
    root: AFTER_ROOT,
    productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
    tetrisViewSha256: AFTER_VIEW_SHA256,
  }),
});
const ARGS = process.argv.slice(2);
const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);
if (AFTER_COMMIT_ARG !== null && AFTER_COMMIT_ARG !== AFTER_COMMIT) {
  throw new Error(
    `--after-commit ${AFTER_COMMIT_ARG} does not match the pinned After commit ` +
      `${AFTER_COMMIT} (${AFTER_SHORT}); refusing to capture an unpinned After build.`,
  );
}
const RECORDED_AFTER_COMMIT = AFTER_COMMIT_ARG ?? AFTER_COMMIT;
const PHASES = Object.freeze({
  before: Object.freeze({
    root: BEFORE_ROOT,
    source: `main ${BEFORE_SHORT}`,
    expectHint: false,
  }),
  after: Object.freeze({
    root: AFTER_ROOT,
    source: `main ${AFTER_SHORT}`,
    expectHint: true,
  }),
});

const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function prepareTreeHint(pinned) {
  return (
    `mkdir -p ${pinned.root}\n` +
    `git archive ${pinned.commit} | tar -x -C ${pinned.root}`
  );
}

function prepareRoot(root, phaseId) {
  const pinned = PINNED_TREES[phaseId];
  const cleanup = `rm -rf ${pinned.root}\n`;
  if (!existsSync(join(root, 'package.json'))) {
    throw new Error(
      `${phaseId} archive tree not found at ${root}. Prepare it on the host:\n` +
        cleanup +
        prepareTreeHint(pinned),
    );
  }
  const tree = computeProductTreeDigest(root);
  const fileCount = Object.keys(tree.files).length;
  if (
    tree.sha256 !== pinned.productTreeSha256 ||
    fileCount !== PRODUCT_FILE_COUNT
  ) {
    throw new Error(
      `${phaseId}: ${root} is not the pinned product tree for ${pinned.commit} ` +
        `(${pinned.short}). Expected product tree sha256 ` +
        `${pinned.productTreeSha256} with ${PRODUCT_FILE_COUNT} files, found ` +
        `${tree.sha256} with ${fileCount} files. ` +
        `Refusing to capture an unpinned build. Rebuild it with:\n${cleanup}${prepareTreeHint(pinned)}`,
    );
  }

  const viewPath = join(root, 'src', 'games', 'tetris', 'tetris-view.ts');
  if (!existsSync(viewPath)) {
    throw new Error(`Source tree not found at ${viewPath}.`);
  }
  const viewSource = readFileSync(viewPath, 'utf8');
  if (sha256File(viewPath) !== pinned.tetrisViewSha256) {
    throw new Error(
      `${phaseId}: ${viewPath} sha256 drifted from the pinned ${pinned.short} tree.`,
    );
  }
  for (const [relativePath, expectedSha256] of [
    ['src/share/gamepad-controls.ts', GAMEPAD_CONTROLS_SHA256],
    ['src/core/gamepad.ts', GAMEPAD_RUNTIME_SHA256],
  ]) {
    const path = join(root, ...relativePath.split('/'));
    if (!existsSync(path) || sha256File(path) !== expectedSha256) {
      throw new Error(
        `${phaseId}: ${relativePath} sha256 drifted from the shared gamepad contract.`,
      );
    }
  }
  if (phaseId === 'before') {
    if (
      viewSource.includes('gamepad-hint') ||
      viewSource.includes("gamepadHintFor('tetris')")
    ) {
      throw new Error(
        `before: ${root} already contains the tetris gamepad hint; it is not ${BEFORE_SHORT}.`,
      );
    }
  } else if (
    !viewSource.includes('gamepad-hint') ||
    !viewSource.includes("gamepadHintFor('tetris')")
  ) {
    throw new Error(
      `after: ${root} is missing the tetris gamepad hint implementation.`,
    );
  }

  const link = join(root, 'node_modules');
  const target = join(CAPTURE_REPO_ROOT, 'node_modules');
  let current = null;
  try {
    const stats = lstatSync(link);
    current = stats.isSymbolicLink() ? readlinkSync(link) : 'not-a-symlink';
  } catch {
    current = null;
  }
  if (current === target) {
    return;
  }
  if (current === 'not-a-symlink') {
    throw new Error(
      `Refusing to replace ${link}: it exists and is not the shared node_modules symlink.`,
    );
  }
  if (current !== null) {
    unlinkSync(link);
  }
  symlinkSync(target, link, 'dir');
}

function startDevServer(root, port) {
  const viteEntry = join(CAPTURE_REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(
    process.execPath,
    [viteEntry, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  process.on('exit', () => server.kill('SIGTERM'));
  return server;
}

async function stopServer(server) {
  if (server === null || server.exitCode !== null) {
    return;
  }
  server.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      server.kill('SIGKILL');
      resolvePromise();
    }, 5_000);
    server.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

function readPng(path) {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) {
    throw new Error(`${path} is not a PNG file`);
  }
  return {
    png: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) },
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

function assertObserved(phaseId, viewport, observed, expectHint) {
  const fails = (message) => {
    throw new Error(`${phaseId}/${viewport.label}: ${message}`);
  };
  if (observed.gamepadConnected !== true) {
    fails('the injected standard gamepad was not visible to navigator.getGamepads');
  }
  if (
    observed.statusText !== EXPECTED_STATUS ||
    observed.gameStatus !== 'ready'
  ) {
    fails(
      `expected ready tetris stage, found status=${JSON.stringify(observed.statusText)} data-status=${JSON.stringify(observed.gameStatus)}`,
    );
  }
  if (observed.originalHintText !== ORIGINAL_HINT) {
    fails(
      `the original tetris hint changed: ${JSON.stringify(observed.originalHintText)}`,
    );
  }
  if (observed.horizontalOverflow) {
    fails('the page has horizontal overflow');
  }
  if (
    observed.viewport.width !== viewport.width ||
    observed.viewport.height !== viewport.height
  ) {
    fails(
      `expected viewport ${viewport.width}x${viewport.height}, found ${observed.viewport.width}x${observed.viewport.height}`,
    );
  }
  if (expectHint) {
    if (observed.hintCount !== 1) {
      fails(`expected exactly one gamepad-hint, found ${observed.hintCount}`);
    }
    if (observed.hintText !== EXPECTED_HINT) {
      fails(`unexpected gamepad-hint copy: ${JSON.stringify(observed.hintText)}`);
    }
    if (observed.hintInsidePanel !== true) {
      fails('gamepad-hint is not inside the existing operations panel');
    }
    if (observed.hintAfterOriginal !== true) {
      fails('gamepad-hint is not placed beside the existing hint paragraph');
    }
    if (observed.hintWithinViewport !== true) {
      fails('gamepad-hint overflows the viewport horizontally');
    }
  } else {
    if (observed.hintCount !== 0) {
      fails(`expected no gamepad-hint before the change, found ${observed.hintCount}`);
    }
    if (observed.hintText !== null || observed.hintInsidePanel !== null) {
      fails('before: an unexpected gamepad hint element exists');
    }
  }
}

async function captureViewport(
  browser,
  engine,
  origin,
  phaseId,
  phase,
  viewport,
) {
  const errors = [];
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: SCHEME,
    deviceScaleFactor: 1,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  try {
    await context.addInitScript(() => {
      const pad = {
        id: 'standard-gamepad-1',
        index: 0,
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
        value: () => [pad],
      });
    });
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}/${TETRIS_HASH}`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForSelector(
      '[data-testid="tetris-game"][data-status="ready"]',
      { timeout: 20_000 },
    );
    if (phase.expectHint) {
      await page.waitForSelector('[data-testid="gamepad-hint"]', {
        timeout: 5_000,
      });
    }
    await settle(page);

    const observed = await page.evaluate(() => {
      const hints = [
        ...document.querySelectorAll('[data-testid="gamepad-hint"]'),
      ];
      const hint = hints[0] ?? null;
      const original =
        document.querySelector(
          '.tetris-hint:not([data-testid="gamepad-hint"])',
        ) ?? null;
      const rect = hint?.getBoundingClientRect() ?? null;
      const gameRoot = document.querySelector(
        '[data-testid="tetris-game"]',
      );
      const status = document.querySelector('[data-testid="status"]');
      return {
        gamepadConnected: navigator.getGamepads?.()[0]?.connected === true,
        hintCount: hints.length,
        hintText: hint === null ? null : (hint.textContent ?? '').trim(),
        originalHintText: (original?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        hintInsidePanel:
          hint === null ? null : hint.closest('.tetris-panel') !== null,
        hintAfterOriginal:
          hint !== null && original !== null && hint.previousElementSibling === original,
        hintWithinViewport:
          rect === null
            ? null
            : rect.left >= -0.5 && rect.right <= window.innerWidth + 0.5,
        statusText: (status?.textContent ?? '').trim(),
        gameStatus: gameRoot?.getAttribute('data-status') ?? null,
        horizontalOverflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        documentHeight: document.documentElement.scrollHeight,
      };
    });
    assertObserved(phaseId, viewport, observed, phase.expectHint);

    if (errors.length > 0) {
      throw new Error(
        `${phaseId}/${viewport.label}: browser reported errors: ${errors.join('; ')}`,
      );
    }

    const file = `${phaseId}-ready-${viewport.label}.png`;
    await captureScreenshot(page, file, {
      engine,
      fullPage: false,
      outputDir: EVIDENCE_DIR,
      colorScheme: SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    const png = readPng(join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, file));
    if (png.png.width !== viewport.width || png.png.height !== viewport.height) {
      throw new Error(
        `${file}: expected a ${viewport.width}x${viewport.height} PNG, ` +
          `found ${png.png.width}x${png.png.height}`,
      );
    }
    console.log(
      `${phaseId}/${viewport.label}: captured ${file} sha256=${png.sha256}`,
    );
    return {
      file,
      phase: phaseId,
      source: phase.source,
      engine: engineLabel(engine),
      browserVersion: browser.version(),
      viewport: viewport.label,
      viewportPixels: { width: viewport.width, height: viewport.height },
      dpr: 1,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      ...png,
      observed,
    };
  } finally {
    await context.close();
  }
}

async function capturePhase() {
  const engine = parseCaptureEngine(ARGS);
  const reportPath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, REPORT_NAME);
  let previous = {};
  try {
    previous = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch {
    previous = {};
  }
  const shots = { ...previous.shots };
  const phases = { ...previous.phases };
  let browserVersion = previous.meta?.browserVersion ?? null;

  try {
    const roots = {
      before: resolve(CAPTURE_REPO_ROOT, PHASES.before.root),
      after: resolve(CAPTURE_REPO_ROOT, PHASES.after.root),
    };
    // Validate both fixed archive trees before the first preview server starts,
    // so a missing or drifted After tree cannot overwrite the Before evidence.
    for (const phaseId of ['before', 'after']) {
      prepareRoot(roots[phaseId], phaseId);
    }
    for (const [phaseIndex, phaseId] of ['before', 'after'].entries()) {
      const phase = PHASES[phaseId];
      const root = roots[phaseId];
      const port = parsePreviewPort(
        process.env.PREVIEW_PORT,
        DEFAULT_PREVIEW_PORT + phaseIndex,
      );
      const origin = `http://127.0.0.1:${port}`;
      let server = null;
      let browser = null;
      try {
        await assertPortAvailable(port, '127.0.0.1', { serverName: 'dev' });
        server = startDevServer(root, port);
        await waitForPreviewServer(server, {
          origin,
          port,
          serverName: 'dev',
          timeoutMs: 60_000,
        });
        browser = await launchCaptureBrowser(engine);
        browserVersion = browser.version();
        phases[phaseId] = phase.source;
        for (const viewport of VIEWPORTS) {
          const shot = await captureViewport(
            browser,
            engine,
            origin,
            phaseId,
            phase,
            viewport,
          );
          shots[`${phaseId}/${viewport.label}`] = shot;
        }
      } finally {
        await closeCaptureBrowser(browser);
        await stopServer(server);
      }
    }
  } finally {
    // Written even when a later assertion fails so partial captures stay traceable.
  }

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS);
  const report = {
    meta: {
      baselineCommit: BEFORE_COMMIT,
      baselineShort: BEFORE_SHORT,
      afterCommit: AFTER_COMMIT,
      afterShort: AFTER_SHORT,
      afterSource: PHASES.after.source,
      engine: engineLabel(engine),
      browserVersion,
      viewports: VIEWPORTS.map((viewport) => viewport.label),
      viewportPixels: VIEWPORTS.map((viewport) => ({
        label: viewport.label,
        width: viewport.width,
        height: viewport.height,
      })),
      dpr: 1,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      scenario: TETRIS_HASH,
      injectedGamepad: 'standard-gamepad-1 (index 0, no buttons pressed)',
      expectedHint: EXPECTED_HINT,
      captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${RECORDED_AFTER_COMMIT}`,
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      phases: ['before', 'after'],
    },
    provenance: {
      before: {
        root: BEFORE_ROOT,
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: PRODUCT_FILE_COUNT,
        tetrisViewSha256: BEFORE_VIEW_SHA256,
      },
      after: {
        root: AFTER_ROOT,
        commit: AFTER_COMMIT,
        short: AFTER_SHORT,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: PRODUCT_FILE_COUNT,
        tetrisViewSha256: AFTER_VIEW_SHA256,
      },
      gamepadControlsSha256: GAMEPAD_CONTROLS_SHA256,
      gamepadRuntimeSha256: GAMEPAD_RUNTIME_SHA256,
    },
    phases,
    shots,
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}

await capturePhase();
