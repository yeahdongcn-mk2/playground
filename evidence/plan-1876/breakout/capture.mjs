/**
 * Real Before / After evidence for Breakout gamepad input and the connection
 * hint (Issue #1876, subtask t4).
 *
 * - before: baseline `main` 66247d67. A standard gamepad is injected through
 *   `navigator.getGamepads`, but this Breakout view has no gamepad input yet,
 *   so pressing A / Start does nothing and no `gamepad-hint` element exists.
 * - after: main-reachable squash merge 8b03f8b0. Its product tree is
 *   byte-identical to the historical PR branch commit ea5d8849 (the rebased
 *   Breakout implementation with the merged-main budget sync), which stays
 *   only as provenance. The view consumes the shared `GamepadRuntime` through
 *   `GameServices.gamepad`, starts from READY with A, pauses with Start and
 *   renders exactly one `data-testid="gamepad-hint"` from
 *   `gamepadHintFor('breakout')` inside the existing operation panel.
 *
 * Both trees are prepared from git archives on the host, pinned by the sha256
 * of the Breakout view, scene, stylesheet, shared app stylesheet, shared
 * gamepad contract / runtime and app shell that decide input and the hint,
 * built with the real Vite production build, and served by `vite preview`
 * inside the fixed Playwright container. The same READY and paused scenes are
 * captured for desktop 1440x1000 and mobile 320x640 with Chromium, dark theme,
 * reduced motion, zh-CN, UTC and a fixed clock.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1876-breakout-before .plan/plan-1876-breakout-after
 *   git archive 66247d67693a92673e99701f32f1ce1f3ed90a95 | tar -x -C .plan/plan-1876-breakout-before
 *   git archive 8b03f8b052cdb38e944f19c94abe497be98a453b | tar -x -C .plan/plan-1876-breakout-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1876/breakout/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-1876/breakout/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1876/breakout';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4870;
const TEMP_DIR = '.plan/plan-1876-breakout-captures';
const BEFORE_ROOT = '.plan/plan-1876-breakout-before';
const AFTER_ROOT = '.plan/plan-1876-breakout-after';
const BEFORE_COMMIT = '66247d67693a92673e99701f32f1ce1f3ed90a95';
const AFTER_COMMIT = '8b03f8b052cdb38e944f19c94abe497be98a453b';
const BEFORE_VIEW_SHA256 =
  'f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339';
const AFTER_VIEW_SHA256 =
  'ce5a5b96292516e9292030c6e3ef67594128469221cd43159b4ec029c30ee9d0';
const BEFORE_SCENE_SHA256 =
  'aa8caf1cffb2728694848260ef5b4cb3fee507831d2b5e4943c35103e16b823a';
const AFTER_SCENE_SHA256 =
  '55f3d78878c19b42823dbbb818782cb14f7cfba2ac41cf3ca81a7166d49ecb69';
const GAME_CSS_SHA256 =
  '795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8'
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
const DEBUG_SEED = '99';
const GAMEPAD_HINT_TEXT =
  '方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始';
const GAMEPAD_CONNECTION =
  'standard gamepad index 0 connected through navigator.getGamepads override';

const SCENARIOS = [
  {
    id: 'ready',
    gamepadSteps: [],
    description:
      'open the Breakout debug court in READY with the standard gamepad connected',
    expected: {
      before: {
        status: '待开始',
        dataStatus: 'ready',
        score: '0',
        overlayHidden: false,
        overlayTitle: '击碎整面砖墙',
        announcer: '',
        gamepadHintCount: 0,
        gamepadHintText: '',
      },
      after: {
        status: '待开始',
        dataStatus: 'ready',
        score: '0',
        overlayHidden: false,
        overlayTitle: '击碎整面砖墙',
        announcer: '',
        gamepadHintCount: 1,
        gamepadHintText: GAMEPAD_HINT_TEXT,
      },
    },
  },
  {
    id: 'paused',
    gamepadSteps: [
      { action: 'primary', after: { status: '进行中' } },
      { action: 'pause', after: { status: '已暂停' } },
    ],
    description:
      'standard gamepad presses A to start from READY then Start to pause',
    expected: {
      before: {
        status: '待开始',
        dataStatus: 'ready',
        score: '0',
        overlayHidden: false,
        overlayTitle: '击碎整面砖墙',
        announcer: '',
        gamepadHintCount: 0,
        gamepadHintText: '',
      },
      after: {
        status: '已暂停',
        dataStatus: 'paused',
        score: '0',
        overlayHidden: false,
        overlayTitle: '已暂停',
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
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit.slice(0, 8)} | tar -x -C ${root}`,
    );
  }
  const specs = [
    {
      key: 'viewSha256',
      file: 'src/games/breakout/view.ts',
      expected: phase === 'before' ? BEFORE_VIEW_SHA256 : AFTER_VIEW_SHA256,
    },
    {
      key: 'sceneSha256',
      file: 'src/games/breakout/scene.ts',
      expected: phase === 'before' ? BEFORE_SCENE_SHA256 : AFTER_SCENE_SHA256,
    },
    {
      key: 'gameCssSha256',
      file: 'src/games/breakout/breakout.css',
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

function scenarioUrl() {
  const debugQuery = new URLSearchParams({
    debug: '1',
    seed: DEBUG_SEED,
  });
  return `#/games/breakout?${debugQuery.toString()}`;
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
    restart: 3,
    pause: 9,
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
      document.querySelector('[data-testid="breakout-game"]')?.dataset.status ??
      null,
    score: textOf('[data-testid="score"]'),
    overlayHidden: overlay?.hidden ?? null,
    overlayTitle: textOf('[data-testid="overlay-title"]'),
    announcer: textOf('[data-testid="announcer"]'),
    gamepadHintCount: document.querySelectorAll(
      '[data-testid="gamepad-hint"]',
    ).length,
    gamepadHintText: (hint?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    gamepadHintInPanel:
      hint instanceof HTMLElement && hint.closest('.breakout-panel') !== null,
    gamepadHintAfterExistingHint:
      hint instanceof HTMLElement &&
      hint.previousElementSibling?.classList.contains('breakout-hint') === true,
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
    'overlayTitle',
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
    probe.gamepadHintAfterExistingHint === (expected.gamepadHintCount === 1),
    `${phaseId}/${scenario.id}/${viewport.name}: gamepad hint must sit ` +
      'directly after the existing hint paragraph',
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
    .locator('[data-testid="breakout-board"] canvas')
    .waitFor({ timeout: 15_000 });
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: '击碎整面砖墙' })
    .waitFor({ timeout: 15_000 });
  await page
    .getByTestId('status')
    .filter({ hasText: '待开始' })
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

          const name = `${phaseId}-breakout-gamepad-${scenario.id}-${viewport.name}.png`;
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
    subtask: 't4',
    title: 'Breakout gamepad input and connection hint Before / After evidence (Issue #1876)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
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
    debugQuery: '?debug=1&seed=' + DEBUG_SEED,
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
