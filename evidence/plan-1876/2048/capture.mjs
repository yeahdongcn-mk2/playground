#!/usr/bin/env node
/**
 * Real Before / After evidence for 2048 gamepad input and the connection hint
 * (Issue #1876, subtask t3).
 *
 * - before: baseline `main` 3d82e8f6. A standard gamepad is injected through
 *   `navigator.getGamepads`, but this 2048 view has no gamepad input yet, so
 *   pressing left / Start does nothing and no `gamepad-hint` element exists.
 * - after: main-reachable baseline 3d82e8f6 plus the in-repo patch
 *   evidence/plan-1876/2048/after-product.patch reconstructs the historical
 *   PR branch product tree 4fcaa682. The view consumes the shared
 *   `GamepadRuntime` through `GameServices.gamepad`, starts and merges with
 *   the standard gamepad's d-pad, pauses with Start and renders exactly one
 *   `data-testid="gamepad-hint"` from `gamepadHintFor('2048')` inside the
 *   existing operation panel. The historical commit only explains provenance;
 *   it is no longer a reproduction pin because origin/main has no product-tree-
 *   identical squash merge for it.
 *
 * Both trees are prepared from git archives on the host, pinned by the sha256
 * of the 2048 view, scene, 2048 stylesheet, shared app stylesheet, shared
 * gamepad contract / runtime and app shell that decide input and the hint,
 * built with the real Vite production build, and served by `vite preview`
 * inside the fixed Playwright container. The same READY and paused scenes are
 * captured for desktop 1440x1000 and mobile 320x640 with Chromium, dark theme,
 * reduced motion, zh-CN, UTC and a fixed clock.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1876-2048-before .plan/plan-1876-2048-after
 *   git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-2048-before
 *   git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-2048-after
 *   git apply --unidiff-zero --directory=.plan/plan-1876-2048-after evidence/plan-1876/2048/after-product.patch
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1876/2048/capture.mjs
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
  createMobileContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1876/2048/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1876/2048';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4748;
const TEMP_DIR = '.plan/plan-1876-2048-captures';
const BEFORE_ROOT = '.plan/plan-1876-2048-before';
const AFTER_ROOT = '.plan/plan-1876-2048-after';
const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_PATCH = 'evidence/plan-1876/2048/after-product.patch';
const BEFORE_VIEW_SHA256 =
  '157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5';
const AFTER_VIEW_SHA256 =
  '88a1ee591518443e5dc62941b402a171fbed1673f40467ebac5401518ecf20ae';
const SCENE_SHA256 =
  '668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27';
const GAME_CSS_SHA256 =
  '80c21bcf98ef85c2d9571cd1593ee148b69e4d40b43816b1567355bd5dac3130';
const APP_CSS_SHA256 =
  '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa';
const GAMEPAD_CONTROLS_SHA256 =
  'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119';
const GAMEPAD_RUNTIME_SHA256 =
  '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c';
const APP_TS_SHA256 =
  'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de';
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const DEBUG_SEED = '135';
const READY_BOARD = '2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.';
const MERGE_BOARD = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
const GAMEPAD_HINT_TEXT =
  '方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始';
const GAMEPAD_CONNECTION =
  'standard gamepad index 0 connected through navigator.getGamepads override';

const SCENARIOS = [
  {
    id: 'ready',
    board: READY_BOARD,
    gamepadSteps: [],
    description:
      'open the debug board in READY with the standard gamepad connected',
    expected: {
      before: {
        status: '准备开始',
        dataStatus: 'ready',
        score: '0',
        overlayHidden: false,
        announcer: '',
        gamepadHintCount: 0,
        gamepadHintText: '',
      },
      after: {
        status: '准备开始',
        dataStatus: 'ready',
        score: '0',
        overlayHidden: false,
        announcer: '',
        gamepadHintCount: 1,
        gamepadHintText: GAMEPAD_HINT_TEXT,
      },
    },
  },
  {
    id: 'paused',
    board: MERGE_BOARD,
    gamepadSteps: [
      { action: 'left', after: { status: '进行中', score: '60' } },
      { action: 'pause', after: { status: '已暂停' } },
    ],
    description:
      'standard gamepad presses Left (start + merge, score 60) then Start',
    expected: {
      before: {
        status: '准备开始',
        dataStatus: 'ready',
        score: '0',
        overlayHidden: false,
        announcer: '',
        gamepadHintCount: 0,
        gamepadHintText: '',
      },
      after: {
        status: '已暂停',
        dataStatus: 'paused',
        score: '60',
        overlayHidden: true,
        announcer: '游戏已暂停',
        gamepadHintCount: 1,
        gamepadHintText: GAMEPAD_HINT_TEXT,
      },
    },
  },
];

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
    const patchStep =
      phase === 'after'
        ? `\n  git apply --unidiff-zero --directory=${root} ${AFTER_PATCH}`
        : '';
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}` +
        patchStep,
    );
  }
  const specs = [
    {
      key: 'viewSha256',
      file: 'src/games/2048/view.ts',
      expected: phase === 'before' ? BEFORE_VIEW_SHA256 : AFTER_VIEW_SHA256,
    },
    {
      key: 'sceneSha256',
      file: 'src/games/2048/scene.ts',
      expected: SCENE_SHA256,
    },
    {
      key: 'gameCssSha256',
      file: 'src/games/2048/2048.css',
      expected: GAME_CSS_SHA256,
    },
    {
      key: 'appCssSha256',
      file: 'src/styles/app.css',
      expected: APP_CSS_SHA256,
    },
    {
      key: 'gamepadControlsSha256',
      file: 'src/share/gamepad-controls.ts',
      expected: GAMEPAD_CONTROLS_SHA256,
    },
    {
      key: 'gamepadRuntimeSha256',
      file: 'src/core/gamepad.ts',
      expected: GAMEPAD_RUNTIME_SHA256,
    },
    {
      key: 'appTsSha256',
      file: 'src/app/app.ts',
      expected: APP_TS_SHA256,
    },
  ];
  const hashes = {};
  for (const spec of specs) {
    const path = join(absolute, ...spec.file.split('/'));
    const actual = existsSync(path) ? sha256File(path) : null;
    check(
      actual === spec.expected,
      `${phase} tree ${root} has ${spec.file} sha256 ${actual ?? 'missing'}; ` +
        `expected ${spec.expected ?? 'missing'} for ${expectedCommit}. ` +
        'Refusing to capture a drifted tree.',
    );
    hashes[spec.key] = actual;
  }
  linkSharedDependencies(absolute);
  return { root, absolute, commit: expectedCommit, ...hashes };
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

function scenarioUrl(scenario) {
  const debugQuery = new URLSearchParams({
    debug: '1',
    board: scenario.board,
    seed: DEBUG_SEED,
  });
  return `#/games/2048?${debugQuery.toString()}`;
}

/**
 * Installed before application scripts in every captured page. It exposes a
 * standard-mapping gamepad through `navigator.getGamepads` and a tiny control
 * surface the script uses to set button / axis state; the shared runtime reads
 * it through its normal polling path.
 */
function installFakeGamepad() {
  const buttons = Array.from({ length: 17 }, () => ({
    pressed: false,
    value: 0,
  }));
  const axes = [0, 0, 0, 0];
  const pad = {
    id: 'Standard Gamepad (evidence)',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    buttons,
    axes,
  };
  const actionButtons = {
    primary: 0,
    flag: 2,
    restart: 3,
    pause: 9,
    up: 12,
    down: 13,
    left: 14,
    right: 15,
  };
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => [pad],
  });
  window.__gamepadEvidence = {
    setAction(action, pressed) {
      const index = actionButtons[action];
      if (index === undefined) {
        throw new Error(`Unknown gamepad action: ${action}`);
      }
      buttons[index] = { pressed, value: pressed ? 1 : 0 };
      pad.timestamp += 1;
    },
  };
}

function probePage() {
  const textOf = (selector) =>
    (document.querySelector(selector)?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const hint = document.querySelector('[data-testid="gamepad-hint"]');
  const overlay = document.querySelector('[data-testid="overlay"]');
  return {
    status: textOf('[data-testid="status"]'),
    dataStatus:
      document.querySelector('[data-testid="2048-game"]')?.dataset.status ??
      null,
    score: textOf('[data-testid="score"]'),
    overlayHidden: overlay?.hidden ?? null,
    announcer: textOf('[data-testid="announcer"]'),
    gamepadHintCount: document.querySelectorAll(
      '[data-testid="gamepad-hint"]',
    ).length,
    gamepadHintText: (hint?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    gamepadHintInPanel:
      hint instanceof HTMLElement &&
      hint.closest('.game-2048-panel') !== null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    scrollY: window.scrollY,
    horizontalOverflow: Math.max(
      0,
      document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  };
}

function checkPageState(phaseId, scenario, viewport, probe, errors) {
  const expected = scenario.expected[phaseId];
  for (const field of [
    'status',
    'dataStatus',
    'score',
    'overlayHidden',
    'announcer',
    'gamepadHintCount',
    'gamepadHintText',
  ]) {
    check(
      probe[field] === expected[field],
      `${phaseId}/${scenario.id}/${viewport.name}: ${field} expected ` +
        `${JSON.stringify(expected[field])}, got ${JSON.stringify(probe[field])}`,
    );
  }
  check(
    probe.gamepadHintInPanel === (expected.gamepadHintCount === 1),
    `${phaseId}/${scenario.id}/${viewport.name}: gamepad hint must live in ` +
      'the existing operation panel',
  );
  check(
    probe.viewport.width === viewport.width &&
      probe.viewport.height === viewport.height,
    `${phaseId}/${scenario.id}/${viewport.name}: viewport expected ` +
      `${viewport.width}x${viewport.height}, got ` +
      `${probe.viewport.width}x${probe.viewport.height}`,
  );
  check(
    probe.horizontalOverflow === 0,
    `${phaseId}/${scenario.id}/${viewport.name}: horizontal overflow ` +
      `${probe.horizontalOverflow}px`,
  );
  check(
    errors.length === 0,
    `${phaseId}/${scenario.id}/${viewport.name}: page errors: ${errors.join('; ')}`,
  );
}

async function waitForFrames(page, count) {
  await page.evaluate(
    (frames) =>
      new Promise((resolvePromise) => {
        let remaining = frames;
        const step = () => {
          remaining -= 1;
          if (remaining <= 0) {
            resolvePromise();
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

async function pressGamepadAction(page, action) {
  await page.evaluate((name) => {
    window.__gamepadEvidence.setAction(name, true);
  }, action);
  await waitForFrames(page, 3);
  await page.evaluate((name) => {
    window.__gamepadEvidence.setAction(name, false);
  }, action);
  await waitForFrames(page, 2);
}

async function prepareScenario(page, origin, phaseId, scenario) {
  await page.goto(`${origin}/${scenarioUrl(scenario)}`, {
    waitUntil: 'networkidle',
  });
  await page
    .locator('[data-testid="2048-board"] canvas')
    .waitFor({ timeout: 15_000 });
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: '合并出 2048' })
    .waitFor({ timeout: 15_000 });
  await page
    .getByTestId('status')
    .filter({ hasText: '准备开始' })
    .waitFor({ timeout: 15_000 });
  await settleCapturePaint(page);
  await waitForFrames(page, 4);

  if (phaseId === 'after') {
    await page
      .getByTestId('gamepad-hint')
      .waitFor({ state: 'visible', timeout: 10_000 });
  }

  for (const step of scenario.gamepadSteps) {
    await pressGamepadAction(page, step.action);
    if (phaseId === 'after' && step.after !== undefined) {
      await page
        .getByTestId('status')
        .filter({ hasText: step.after.status })
        .waitFor({ timeout: 10_000 });
      if (step.after.score !== undefined) {
        await page
          .getByTestId('score')
          .filter({ hasText: step.after.score })
          .waitFor({ timeout: 10_000 });
      }
    } else {
      await settleCapturePaint(page);
    }
  }
  await settleCapturePaint(page);
}

async function capturePhase(browser, origin, phaseId, records) {
  for (const viewport of VIEWPORTS) {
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
    try {
      for (const scenario of SCENARIOS) {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) =>
          errors.push(`pageerror: ${error.message}`),
        );
        page.on('console', (message) => {
          if (message.type() === 'error') {
            errors.push(`console: ${message.text()}`);
          }
        });
        try {
          await page.clock.setFixedTime(new Date(FIXED_CLOCK));
          await page.addInitScript(installFakeGamepad);
          await prepareScenario(page, origin, phaseId, scenario);
          const probe = await page.evaluate(probePage);
          checkPageState(phaseId, scenario, viewport, probe, errors);

          const name = `${phaseId}-2048-gamepad-${scenario.id}-${viewport.name}.png`;
          await captureScreenshot(page, name, {
            engine: ENGINE,
            fullPage: viewport.fullPage,
            outputDir: TEMP_DIR,
            colorScheme: COLOR_SCHEME,
            reducedMotion: REDUCED_MOTION,
            stable: true,
          });
          const tempPath = join(CAPTURE_REPO_ROOT, TEMP_DIR, name);
          const buffer = readFileSync(tempPath);
          const png = pngHeader(buffer);
          check(
            png.width === viewport.width * viewport.dpr,
            `${name}: expected PNG width ${viewport.width * viewport.dpr}, found ${png.width}`,
          );
          if (viewport.fullPage) {
            check(
              png.height >= viewport.height * viewport.dpr,
              `${name}: full-page PNG height ${png.height} is smaller than viewport ${viewport.height * viewport.dpr}`,
            );
          } else {
            check(
              png.height === viewport.height * viewport.dpr,
              `${name}: expected PNG height ${viewport.height * viewport.dpr}, found ${png.height}`,
            );
          }
          records.push({
            name,
            phase: phaseId,
            scenario: scenario.id,
            viewport: viewport.name,
            viewportPixels: {
              width: viewport.width,
              height: viewport.height,
            },
            dpr: viewport.dpr,
            fullPage: viewport.fullPage,
            png,
            bytes: buffer.length,
            sha256: createHash('sha256').update(buffer).digest('hex'),
            url: scenarioUrl(scenario),
            gamepadActions: scenario.gamepadSteps.map((step) => step.action),
            probe,
            pageErrors: errors.length,
          });
          console.log(
            `${phaseId}/${scenario.id}/${viewport.name}: ${name} ` +
              `sha256=${createHash('sha256').update(buffer).digest('hex')} ` +
              `${png.width}x${png.height}`,
          );
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
  }
}

const VIEWPORTS = Object.freeze([
  Object.freeze({
    kind: 'desktop',
    name: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    dpr: 1,
    fullPage: false,
  }),
  Object.freeze({
    kind: 'mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
    dpr: 2,
    fullPage: true,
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
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', {
    serverName: 'preview',
  });
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', {
    serverName: 'preview',
  });

  beforeServer = startPreview(beforeTree, BEFORE_PORT);
  await waitForPreviewServer(beforeServer, {
    origin: BEFORE_ORIGIN,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);
  await capturePhase(browser, BEFORE_ORIGIN, 'before', records);
  await stopServer(beforeServer);
  beforeServer = null;

  afterServer = startPreview(afterTree, AFTER_PORT);
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  await capturePhase(browser, AFTER_ORIGIN, 'after', records);

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    script: SCRIPT_NAME,
    issue: 1876,
    subtask: 't3',
    title: '2048 gamepad input and connection hint Before / After evidence (Issue #1876)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    afterPatch: AFTER_PATCH,
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        viewSha256: beforeTree.viewSha256,
        sceneSha256: beforeTree.sceneSha256,
        gameCssSha256: beforeTree.gameCssSha256,
        appCssSha256: beforeTree.appCssSha256,
        gamepadControlsSha256: beforeTree.gamepadControlsSha256,
        gamepadRuntimeSha256: beforeTree.gamepadRuntimeSha256,
        appTsSha256: beforeTree.appTsSha256,
      },
      after: {
        commit: AFTER_COMMIT,
        viewSha256: afterTree.viewSha256,
        sceneSha256: afterTree.sceneSha256,
        gameCssSha256: afterTree.gameCssSha256,
        appCssSha256: afterTree.appCssSha256,
        gamepadControlsSha256: afterTree.gamepadControlsSha256,
        gamepadRuntimeSha256: afterTree.gamepadRuntimeSha256,
        appTsSha256: afterTree.appTsSha256,
      },
    },
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    clock: FIXED_CLOCK,
    seed: DEBUG_SEED,
    boards: { ready: READY_BOARD, paused: MERGE_BOARD },
    gamepadInjection: GAMEPAD_CONNECTION,
    gamepadHintText: GAMEPAD_HINT_TEXT,
    steps: Object.fromEntries(
      SCENARIOS.map((scenario) => [
        scenario.id,
        {
          description: scenario.description,
          actions: scenario.gamepadSteps.map((step) => step.action),
        },
      ]),
    ),
    expectedStates: Object.fromEntries(
      SCENARIOS.map((scenario) => [scenario.id, scenario.expected]),
    ),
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
  await stopServer(afterServer);
  await stopServer(beforeServer);
}
