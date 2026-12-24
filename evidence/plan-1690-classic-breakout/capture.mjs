#!/usr/bin/env node
/**
 * Real Before / After evidence for the Breakout keyboard panel and pause loop
 * (Issue #1690).
 *
 * - before: baseline `main` 9cd2abae. The operation panel only lists the
 *   direction keys, Space/Enter, R and touch; pressing P or Escape does nothing.
 * - after: main-reachable archive tree 46026c88 (origin/main squash merge whose
 *   product tree is identical to the historical PR branch commit 93c2af37,
 *   kept as provenance only). It adds the P / Esc pause row from the shared
 *   keyboard contract, pauses with P / Esc, shows the PAUSED overlay, announces
 *   the pause through the shared announcer, and keeps the READY primary action
 *   focused after the route mounts (follow-up #1767).
 *
 * Both trees are prepared from git archives on the host, pinned by the sha256
 * of the Breakout view/scene/CSS, the shared app CSS, the app shell source that
 * owns post-mount focus, and (after only) the shared keyboard contract source,
 * built with the real Vite production build,
 * and served by `vite preview` inside the fixed Playwright
 * container. The same ready and paused scenes are captured for desktop
 * 1440x1000 and mobile 320x640 with Chromium, dark theme, reduced motion,
 * zh-CN, UTC and a fixed clock.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1690-classic-breakout-before .plan/plan-1690-classic-breakout-after
 *   git archive 9cd2abae4877eaff0b2b40a1585fc665993e63fc | tar -x -C .plan/plan-1690-classic-breakout-before
 *   git archive 46026c88548e67a2fc80097c8543f713e45b6959 | tar -x -C .plan/plan-1690-classic-breakout-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1690-classic-breakout/capture.mjs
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

const SCRIPT_NAME = 'evidence/plan-1690-classic-breakout/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1690-classic-breakout';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4697;
const TEMP_DIR = '.plan/plan-1690-classic-breakout-captures';
const BEFORE_ROOT = '.plan/plan-1690-classic-breakout-before';
const AFTER_ROOT = '.plan/plan-1690-classic-breakout-after';
const BEFORE_COMMIT = '9cd2abae4877eaff0b2b40a1585fc665993e63fc';
const AFTER_COMMIT = '46026c88548e67a2fc80097c8543f713e45b6959';
const BEFORE_VIEW_SHA256 =
  '139b211b6dc775606238e1fde34155491c6c32ee817f547eadfe0fd8a96442e1';
const AFTER_VIEW_SHA256 =
  'f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339';
const BEFORE_SCENE_SHA256 =
  '0221a935a2d5aa45e970b638103bcc1074660e975e36f33d511d132f4cef1c7e';
const AFTER_SCENE_SHA256 =
  'aa8caf1cffb2728694848260ef5b4cb3fee507831d2b5e4943c35103e16b823a';
const BREAKOUT_CSS_SHA256 =
  '795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8';
const APP_CSS_SHA256 =
  '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa';
const KEYBOARD_CONTROLS_SHA256 =
  'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a';
const BEFORE_APP_TS_SHA256 =
  '632f8dacbf07eb77fdcab3a65d2fcd80c25c5c5c509ea2e639dd18cf0e3f4ad7';
const AFTER_APP_TS_SHA256 =
  'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de';
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const DEBUG_SEED = '99';
const DEBUG_STEPS = '0';

const DIRECTION_ROW = { keys: ['←', '→', 'A', 'D'], action: '移动挡板' };
const LAUNCH_ROW = { keys: ['空格', 'Enter'], action: '发球 / 继续' };
const PAUSE_ROW = { keys: ['P', 'Esc'], action: '暂停 / 继续' };
const RESTART_ROW = { keys: ['R'], action: '重新开始' };
const TOUCH_ROW = { keys: [], action: '在球场上拖动挡板' };
const EXPECTED_ROWS = {
  before: [DIRECTION_ROW, LAUNCH_ROW, RESTART_ROW, TOUCH_ROW],
  after: [DIRECTION_ROW, LAUNCH_ROW, PAUSE_ROW, RESTART_ROW, TOUCH_ROW],
};

const SCENARIOS = [
  {
    id: 'ready',
    steps: ['load the debug round in READY state'],
    expected: {
      before: {
        status: '待开始',
        dataStatus: 'ready',
        announcer: '',
        score: '0',
        lives: '3',
        level: '1',
        overlayHidden: false,
        overlayKicker: 'READY',
        overlayTitle: '击碎整面砖墙',
        primaryText: '开始游戏',
        primaryFocused: false,
      },
      after: {
        status: '待开始',
        dataStatus: 'ready',
        announcer: '',
        score: '0',
        lives: '3',
        level: '1',
        overlayHidden: false,
        overlayKicker: 'READY',
        overlayTitle: '击碎整面砖墙',
        primaryText: '开始游戏',
        primaryFocused: true,
      },
    },
  },
  {
    id: 'paused',
    steps: [
      'load the debug round in READY state',
      'press Space to start the round and wait for the fixed debug steps',
      'press KeyP',
    ],
    expected: {
      before: {
        status: '进行中',
        dataStatus: 'running',
        announcer: '游戏开始',
        score: '0',
        lives: '3',
        level: '1',
        overlayHidden: true,
        overlayKicker: 'READY',
        overlayTitle: '击碎整面砖墙',
        primaryText: '开始游戏',
        primaryFocused: false,
      },
      after: {
        status: '已暂停',
        dataStatus: 'paused',
        announcer: '游戏已暂停',
        score: '0',
        lives: '3',
        level: '1',
        overlayHidden: false,
        overlayKicker: 'PAUSED',
        overlayTitle: '已暂停',
        primaryText: '继续游戏',
        primaryFocused: true,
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

const PAUSED_BODY = '按 P、Esc、空格或点击按钮继续。';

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
      key: 'breakoutCssSha256',
      file: 'src/games/breakout/breakout.css',
      expected: BREAKOUT_CSS_SHA256,
    },
    {
      key: 'appCssSha256',
      file: 'src/styles/app.css',
      expected: APP_CSS_SHA256,
    },
    {
      key: 'keyboardControlsSha256',
      file: 'src/share/keyboard-controls.ts',
      expected: phase === 'after' ? KEYBOARD_CONTROLS_SHA256 : null,
    },
    {
      key: 'appTsSha256',
      file: 'src/app/app.ts',
      expected: phase === 'before' ? BEFORE_APP_TS_SHA256 : AFTER_APP_TS_SHA256,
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
    steps: DEBUG_STEPS,
  });
  return `#/games/breakout?${debugQuery.toString()}`;
}

function probePage() {
  const textOf = (selector) =>
    (document.querySelector(selector)?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const panel = document.querySelector('.breakout-panel .control-list');
  const rows = panel
    ? [...panel.children].map((row) => ({
        keys: [...row.querySelectorAll('kbd')].map((key) =>
          (key.textContent ?? '').trim(),
        ),
        action: (row.querySelector('dd')?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim(),
      }))
    : [];
  const overlay = document.querySelector('[data-testid="overlay"]');
  const primary = document.querySelector(
    '[data-testid="overlay-actions"] [data-action="primary"]',
  );
  const active = document.activeElement;
  return {
    status: textOf('[data-testid="status"]'),
    dataStatus:
      document.querySelector('[data-testid="breakout-game"]')?.dataset
        .status ?? null,
    score: textOf('[data-testid="score"]'),
    lives: textOf('[data-testid="lives"]'),
    level: textOf('[data-testid="level"]'),
    announcer: textOf('[data-testid="announcer"]'),
    overlayHidden: overlay?.hidden ?? null,
    overlayKicker: textOf('[data-testid="overlay-kicker"]'),
    overlayTitle: textOf('[data-testid="overlay-title"]'),
    overlayBody: textOf('[data-testid="overlay-body"]'),
    primaryText: (primary?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    primaryFocused:
      active instanceof HTMLButtonElement && active === primary,
    panelDataCodes: [...(panel?.querySelectorAll('kbd[data-code]') ?? [])].map(
      (key) => key.getAttribute('data-code') ?? '',
    ),
    rows,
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
    'announcer',
    'score',
    'lives',
    'level',
    'overlayHidden',
    'overlayKicker',
    'overlayTitle',
    'primaryText',
    'primaryFocused',
  ]) {
    check(
      probe[field] === expected[field],
      `${phaseId}/${scenario.id}/${viewport.name}: ${field} expected ` +
        `${JSON.stringify(expected[field])}, got ${JSON.stringify(probe[field])}`,
    );
  }
  if (phaseId === 'after' && scenario.id === 'paused') {
    check(
      probe.overlayBody === PAUSED_BODY,
      `${phaseId}/${scenario.id}/${viewport.name}: overlay body expected ` +
        `${JSON.stringify(PAUSED_BODY)}, got ${JSON.stringify(probe.overlayBody)}`,
    );
  }
  const expectedRows = EXPECTED_ROWS[phaseId];
  check(
    JSON.stringify(probe.rows) === JSON.stringify(expectedRows),
    `${phaseId}/${scenario.id}/${viewport.name}: panel rows expected ` +
      `${JSON.stringify(expectedRows)}, got ${JSON.stringify(probe.rows)}`,
  );
  const expectedCodes =
    phaseId === 'before'
      ? []
      : [
          'ArrowLeft',
          'ArrowRight',
          'KeyA',
          'KeyD',
          'Space',
          'Enter',
          'KeyP',
          'Escape',
          'KeyR',
        ];
  check(
    JSON.stringify(probe.panelDataCodes) === JSON.stringify(expectedCodes),
    `${phaseId}/${scenario.id}/${viewport.name}: panel data-code expected ` +
      `${JSON.stringify(expectedCodes)}, got ${JSON.stringify(probe.panelDataCodes)}`,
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

async function prepareScenario(page, origin, phaseId, scenario) {
  await page.goto(`${origin}/${scenarioUrl()}`, {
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

  if (scenario.id === 'paused') {
    await page.keyboard.press('Space');
    await page
      .locator(`[data-testid="breakout-game"][data-debug-steps="${DEBUG_STEPS}"]`)
      .waitFor({ timeout: 10_000 });
    await page
      .getByTestId('status')
      .filter({ hasText: '进行中' })
      .waitFor({ timeout: 10_000 });
    await page.keyboard.press('KeyP');
    await page
      .getByTestId('status')
      .filter({ hasText: scenario.expected[phaseId].status })
      .waitFor({ timeout: 10_000 });
    await settleCapturePaint(page);
  }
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
        page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
        page.on('console', (message) => {
          if (message.type() === 'error') {
            errors.push(`console: ${message.text()}`);
          }
        });
        try {
          await page.clock.setFixedTime(new Date(FIXED_CLOCK));
          await prepareScenario(page, origin, phaseId, scenario);
          const probe = await page.evaluate(probePage);
          checkPageState(phaseId, scenario, viewport, probe, errors);

          const name = `${phaseId}-breakout-${scenario.id}-${viewport.name}.png`;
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
          const sha256 = createHash('sha256').update(buffer).digest('hex');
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
            sha256,
            url: scenarioUrl(),
            probe,
            pageErrors: errors.length,
          });
          console.log(
            `${phaseId}/${scenario.id}/${viewport.name}: ${name} ` +
              `sha256=${sha256} ${png.width}x${png.height}`,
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
    issue: 1690,
    subtask: 't1',
    title: 'Breakout keyboard panel and pause loop Before / After evidence (Issue #1690)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        viewSha256: beforeTree.viewSha256,
        sceneSha256: beforeTree.sceneSha256,
        breakoutCssSha256: beforeTree.breakoutCssSha256,
        appCssSha256: beforeTree.appCssSha256,
        keyboardControlsSha256: beforeTree.keyboardControlsSha256,
        appTsSha256: beforeTree.appTsSha256,
      },
      after: {
        commit: AFTER_COMMIT,
        viewSha256: afterTree.viewSha256,
        sceneSha256: afterTree.sceneSha256,
        breakoutCssSha256: afterTree.breakoutCssSha256,
        appCssSha256: afterTree.appCssSha256,
        keyboardControlsSha256: afterTree.keyboardControlsSha256,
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
    debugSteps: DEBUG_STEPS,
    scenarioUrl: scenarioUrl(),
    steps: Object.fromEntries(
      SCENARIOS.map((scenario) => [scenario.id, scenario.steps]),
    ),
    expectedRows: EXPECTED_ROWS,
    expectedStates: Object.fromEntries(
      SCENARIOS.map((scenario) => [scenario.id, scenario.expected]),
    ),
    pausedOverlayBody: PAUSED_BODY,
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
