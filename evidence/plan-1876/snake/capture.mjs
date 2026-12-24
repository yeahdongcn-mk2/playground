#!/usr/bin/env node
/**
 * Before / After browser evidence for the Snake gamepad integration
 * (Issue #1876 t1).
 *
 * Before: main 3d82e8f6 — the Snake view has no gamepad subscription, so a
 *         connected standard gamepad still renders no `gamepad-hint`.
 * After:  main-reachable baseline 3d82e8f6 plus the in-repo patch
 *         evidence/plan-1876/snake/after-product.patch reconstructs the
 *         historical PR branch product commit b980c13a — the Snake view
 *         subscribes through GameServices.gamepad and renders exactly one
 *         `gamepad-hint` in the existing hint / operation area with the copy
 *         from `gamepadHintFor('snake')`; disconnecting the controller removes
 *         it. The historical commit only explains provenance; it is no longer a
 *         reproduction pin because origin/main has no product-tree-identical
 *         squash merge for it.
 *
 * Both trees are fixed `git archive` checkouts prepared on the host, pinned by
 * the sha256 of `src/games/snake/snake-view.ts` (plus the unchanged shared
 * gamepad files), built with Vite + PWA generation and served by
 * `vite preview`. One real Chromium browser runs the same READY scenario on
 * both trees at desktop 1440x1000 (DPR 1, scrolled to the existing operation
 * hint so the adjacent gamepad hint is inside the viewport) and mobile 320x640
 * (DPR 2, full page), in the fixed dark / reduced-motion / zh-CN / UTC
 * environment, with a
 * standard gamepad injected through `navigator.getGamepads`. After each
 * screenshot the fake controller is disconnected and the hint must disappear;
 * on the After tree it must reappear after reconnect.
 *
 * Prepare both fixed product trees from git archives on the host, then run
 * through the fixed container capture entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1876-snake-before .plan/plan-1876-snake-after
 *   git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-snake-before
 *   git archive 3d82e8f6f0cf3b87a7cc9902443e321a53b9b503 | tar -x -C .plan/plan-1876-snake-after
 *   git apply --unidiff-zero --directory=.plan/plan-1876-snake-after evidence/plan-1876/snake/after-product.patch
 *   npm run screenshots:container -- evidence/plan-1876/snake/capture.mjs
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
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
import {
  check,
  prepareTree,
  buildTree,
  startPreview,
  stopPreview,
  screenshotSize,
  writeReportAtomically,
} from '../../../scripts/lib/plan-1570-evidence.mjs';
import {
  createAssertionRecorder,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../../scripts/lib/plan-1570-shared.mjs';

const SCRIPT_NAME = 'evidence/plan-1876/snake/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1876/snake';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1876-snake-captures';
const BEFORE_ROOT = '.plan/plan-1876-snake-before';
const AFTER_ROOT = '.plan/plan-1876-snake-after';
const DEFAULT_PREVIEW_PORT = 4786;
const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_PATCH = 'evidence/plan-1876/snake/after-product.patch';
const BEFORE_VIEW_SHA256 =
  'fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e';
const AFTER_VIEW_SHA256 =
  '19e54112f985127a52b641792b36fe3e40da261fa09d85c553a1ff2f0fc14772';
const GAMEPAD_CONTROLS_SHA256 =
  'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119';
const GAMEPAD_RUNTIME_SHA256 =
  '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c';
const EXPECTED_HINT =
  '方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始';
const EXISTING_HINT =
  '每吃到一个果实都会稍微加速。撞墙或撞到自己，本局结束。';
const SNAKE_HASH = '#/games/snake?debug=1&food=11,10';
const ENGINE = 'chromium';
const COLOR_SCHEME = PLAN_1570_CAPTURE_SETTINGS.colorScheme;
const REDUCED_MOTION = PLAN_1570_CAPTURE_SETTINGS.reducedMotion;
const LOCALE = PLAN_1570_CAPTURE_SETTINGS.locale;
const TIMEZONE = PLAN_1570_CAPTURE_SETTINGS.timezoneId;
const DECLARED_TARGETS = Object.freeze([
  CAPTURE_TARGET_IDS.DESKTOP,
  CAPTURE_TARGET_IDS.MOBILE,
]);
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

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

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

function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}

function productGuard(expectedView) {
  return ({ readSource, check: guardCheck }) => {
    const view = readSource('src/games/snake/snake-view.ts');
    guardCheck(
      sha256Text(view) === expectedView,
      `snake-view.ts sha256 ${sha256Text(view)} does not match ${expectedView}.`,
    );
    guardCheck(
      sha256Text(readSource('src/share/gamepad-controls.ts')) ===
        GAMEPAD_CONTROLS_SHA256,
      'src/share/gamepad-controls.ts drifted from the shared #1875 contract.',
    );
    guardCheck(
      sha256Text(readSource('src/core/gamepad.ts')) === GAMEPAD_RUNTIME_SHA256,
      'src/core/gamepad.ts drifted from the shared #1875 runtime.',
    );
    guardCheck(
      readSource('src/share/gamepad-controls.ts').includes(EXPECTED_HINT),
      'src/share/gamepad-controls.ts no longer carries the Snake hint copy.',
    );
  };
}

/** Install one connected standard gamepad, controllable from the page. */
function installFakeGamepad() {
  const state = { connected: true };
  Object.defineProperty(window, '__plan1876CaptureGamepad', {
    value: state,
    configurable: true,
  });
  const buttons = Array.from({ length: 17 }, () => ({
    pressed: false,
    touched: false,
    value: 0,
  }));
  const pad = {
    index: 0,
    id: 'Plan 1876 standard gamepad',
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons,
  };
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => (state.connected ? [pad] : []),
  });
}

/** Read the rendered hint, game state, viewport and overflow from the page. */
function probeSnake(page) {
  return page.evaluate(() => {
    const game = document.querySelector('[data-testid="snake-game"]');
    const hints = Array.from(
      document.querySelectorAll('[data-testid="gamepad-hint"]'),
    );
    const hint = hints[0] ?? null;
    const existingHint = Array.from(document.querySelectorAll('.snake-hint')).find(
      (element) => element.getAttribute('data-testid') !== 'gamepad-hint',
    );
    const hintRect = hint?.getBoundingClientRect();
    const panel = hint?.closest('.snake-panel');
    const gamepads = navigator.getGamepads
      ? Array.from(navigator.getGamepads()).filter((pad) => pad !== null)
      : [];
    return {
      href: window.location.href,
      title: document.title,
      gameRoot: game !== null,
      status: game?.getAttribute('data-status') ?? null,
      hintCount: hints.length,
      hintText: hint?.textContent ?? null,
      hintInPanel: panel !== null && panel !== undefined,
      hintBeforeExistingHint:
        hint !== null &&
        existingHint !== null &&
        hint.nextElementSibling === existingHint,
      hintVisible:
        hintRect !== undefined &&
        hintRect.width > 0 &&
        hintRect.height > 0,
      hintInViewport:
        hintRect !== undefined &&
        hintRect.width > 0 &&
        hintRect.height > 0 &&
        hintRect.top < window.innerHeight &&
        hintRect.bottom > 0 &&
        hintRect.left < window.innerWidth &&
        hintRect.right > 0,
      existingHintCount: existingHint ? 1 : 0,
      existingHintText: existingHint?.textContent ?? null,
      gamepads: gamepads.length,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scroll: {
        scrollY: window.scrollY,
        scrollHeight: document.documentElement.scrollHeight,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      },
    };
  });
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
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    await page.addInitScript(installFakeGamepad);
    await page.goto(`${origin}/${SNAKE_HASH}`, { waitUntil: 'load' });
    await page.waitForSelector('[data-testid="snake-game"]', {
      state: 'visible',
      timeout: 20_000,
    });
    await page.waitForFunction(
      (expectedPhase) => {
        const game = document.querySelector('[data-testid="snake-game"]');
        if (game === null) {
          return false;
        }
        const count = document.querySelectorAll(
          '[data-testid="gamepad-hint"]',
        ).length;
        return expectedPhase === 'before' ? count === 0 : count === 1;
      },
      phase,
      { timeout: 10_000 },
    );
    if (viewport.kind === 'desktop') {
      // Both trees render the same existing operation hint; centring it brings
      // the adjacent gamepad hint into the 1440x1000 viewport on After.
      await page.evaluate(() => {
        const existingHint = Array.from(
          document.querySelectorAll('.snake-hint'),
        ).find(
          (element) => element.getAttribute('data-testid') !== 'gamepad-hint',
        );
        existingHint?.scrollIntoView({ block: 'center' });
      });
    }
    await settleCapturePaint(page);
    const state = await probeSnake(page);
    const label = `${phase}/${viewport.name}`;
    const { assertions, assert } = createAssertionRecorder(label);

    assert(
      'game root ready',
      state.gameRoot && state.status === 'ready',
      JSON.stringify({ gameRoot: state.gameRoot, status: state.status }),
    );
    assert(
      'standard gamepad injected',
      state.gamepads === 1,
      `gamepads=${String(state.gamepads)}`,
    );
    assert(
      'existing hint stays untouched',
      state.existingHintCount === 1 && state.existingHintText === EXISTING_HINT,
      JSON.stringify({
        count: state.existingHintCount,
        text: state.existingHintText,
      }),
    );
    assert(
      'no horizontal overflow',
      state.scroll.scrollWidth <= state.scroll.clientWidth + 1,
      JSON.stringify(state.scroll),
    );
    assert(
      'hint count matches the phase',
      phase === 'before' ? state.hintCount === 0 : state.hintCount === 1,
      `hintCount=${String(state.hintCount)}`,
    );
    if (phase === 'after') {
      assert(
        'hint copy comes from gamepadHintFor(snake)',
        state.hintText === EXPECTED_HINT,
        JSON.stringify(state.hintText),
      );
      assert(
        'hint sits in the operation panel before the existing hint',
        state.hintInPanel &&
          state.hintBeforeExistingHint &&
          state.hintVisible &&
          (viewport.kind === 'mobile' || state.hintInViewport),
        JSON.stringify({
          inPanel: state.hintInPanel,
          beforeExisting: state.hintBeforeExistingHint,
          visible: state.hintVisible,
          inViewport: state.hintInViewport,
        }),
      );
    }
    assert('no page errors', errors.length === 0, errors.join('; '));

    const fileName = `${phase}-connected-${viewport.name}.png`;
    const fullPage = viewport.kind === 'mobile';
    await captureScreenshot(page, fileName, {
      engine: ENGINE,
      outputDir: TEMP_DIR,
      fullPage,
      colorScheme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
      animations: 'disabled',
      stableFrames: 2,
      stableIntervalMs: 150,
      stableAttempts: 6,
    });
    const bytes = readFileSync(join(CAPTURE_REPO_ROOT, TEMP_DIR, fileName));
    const png = screenshotSize(bytes);
    const dpr = viewport.kind === 'desktop' ? 1 : 2;
    assert(
      'PNG width matches the viewport',
      png.width === viewport.width * dpr,
      `${png.width}x${png.height} for ${viewport.width}x${viewport.height} @${dpr}x`,
    );
    assert(
      'PNG height covers the viewport',
      fullPage
        ? png.height >= viewport.height * dpr
        : png.height === viewport.height * dpr,
      `${png.width}x${png.height} for ${viewport.width}x${viewport.height} @${dpr}x`,
    );

    await page.evaluate(() => {
      window.__plan1876CaptureGamepad.connected = false;
    });
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-testid="gamepad-hint"]').length === 0,
      undefined,
      { timeout: 5_000 },
    );
    const afterDisconnectHintCount = await page.evaluate(
      () => document.querySelectorAll('[data-testid="gamepad-hint"]').length,
    );
    assert(
      'disconnect removes the hint',
      afterDisconnectHintCount === 0,
      `hintCount=${String(afterDisconnectHintCount)}`,
    );
    await page.evaluate(() => {
      window.__plan1876CaptureGamepad.connected = true;
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    await page.waitForFunction(
      (expectedPhase) => {
        const count = document.querySelectorAll(
          '[data-testid="gamepad-hint"]',
        ).length;
        return expectedPhase === 'before' ? count === 0 : count === 1;
      },
      phase,
      { timeout: 5_000 },
    );
    const reconnectHintCount = await page.evaluate(
      () => document.querySelectorAll('[data-testid="gamepad-hint"]').length,
    );
    const reconnectProbe = await probeSnake(page);
    assert(
      'reconnect matches the phase',
      phase === 'before'
        ? reconnectHintCount === 0
        : reconnectHintCount === 1 &&
            reconnectProbe.hintText === EXPECTED_HINT,
      `hintCount=${String(reconnectHintCount)}`,
    );
    assert('no page errors after reconnect', errors.length === 0, errors.join('; '));

    records.push({
      file: `${EVIDENCE_DIR}/${fileName}`,
      phase,
      viewport: viewport.name,
      viewportPixels: { width: viewport.width, height: viewport.height },
      dpr,
      fullPage,
      width: png.width,
      height: png.height,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      state,
      afterDisconnectHintCount,
      reconnectHintCount,
      errors,
      assertions,
    });
  } finally {
    await context.close();
  }
}

const beforeTree = prepareTree(BEFORE_ROOT, 'before', {
  commits: { before: BEFORE_COMMIT },
  requiredFiles: [
    'src/games/snake/snake-view.ts',
    'src/share/gamepad-controls.ts',
    'src/core/gamepad.ts',
  ],
  contentGuards: { before: productGuard(BEFORE_VIEW_SHA256) },
});
if (!existsSync(join(resolve(CAPTURE_REPO_ROOT, AFTER_ROOT), 'package.json'))) {
  throw new Error(
    `after archive tree ${AFTER_ROOT} is missing. Prepare it on the host first:\n` +
      `  mkdir -p ${AFTER_ROOT}\n` +
      `  git archive ${AFTER_COMMIT.slice(0, 8)} | tar -x -C ${AFTER_ROOT}\n` +
      `  git apply --unidiff-zero --directory=${AFTER_ROOT} ${AFTER_PATCH}`,
  );
}
const afterTree = prepareTree(AFTER_ROOT, 'after', {
  commits: { after: AFTER_COMMIT },
  requiredFiles: [
    'src/games/snake/snake-view.ts',
    'src/share/gamepad-controls.ts',
    'src/core/gamepad.ts',
  ],
  contentGuards: { after: productGuard(AFTER_VIEW_SHA256) },
});
check(
  sha256Text(readFileSync(join(resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT), 'src/games/snake/snake-view.ts'), 'utf8')) ===
    BEFORE_VIEW_SHA256 &&
    sha256Text(readFileSync(join(resolve(CAPTURE_REPO_ROOT, AFTER_ROOT), 'src/games/snake/snake-view.ts'), 'utf8')) ===
    AFTER_VIEW_SHA256,
  'prepareTree guards did not pin the expected Snake view revisions.',
);
buildTree(resolve(CAPTURE_REPO_ROOT, beforeTree.root), 'before');
buildTree(resolve(CAPTURE_REPO_ROOT, afterTree.root), 'after');

mkdirSync(join(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true });
let beforeServer = null;
let afterServer = null;
let browser = null;
const records = [];
let published = false;
try {
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });

  beforeServer = startPreview(resolve(CAPTURE_REPO_ROOT, beforeTree.root), { port: BEFORE_PORT });
  await waitForPreviewServer(beforeServer, {
    origin: BEFORE_ORIGIN,
    port: BEFORE_PORT,
    timeoutMs: 60_000,
  });
  browser = await launchCaptureBrowser(ENGINE);
  for (const viewport of VIEWPORTS) {
    await captureViewport(browser, BEFORE_ORIGIN, 'before', viewport, records);
  }
  await stopPreview(beforeServer);
  beforeServer = null;

  afterServer = startPreview(resolve(CAPTURE_REPO_ROOT, afterTree.root), { port: AFTER_PORT });
  await waitForPreviewServer(afterServer, {
    origin: AFTER_ORIGIN,
    port: AFTER_PORT,
    timeoutMs: 60_000,
  });
  for (const viewport of VIEWPORTS) {
    await captureViewport(browser, AFTER_ORIGIN, 'after', viewport, records);
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const report = {
    title: 'Snake gamepad hint Before / After evidence (Issue #1876 t1)',
    issue: 'yeahdongcn-mk2/playground#1876',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    afterPatch: AFTER_PATCH,
    provenance: {
      before: beforeTree,
      after: afterTree,
      snakeViewSha256: {
        before: BEFORE_VIEW_SHA256,
        after: AFTER_VIEW_SHA256,
      },
      gamepadControlsSha256: GAMEPAD_CONTROLS_SHA256,
      gamepadRuntimeSha256: GAMEPAD_RUNTIME_SHA256,
    },
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    engine: ENGINE,
    browserVersion: browser.version(),
    environment: {
      theme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
    },
    scenario: {
      hash: SNAKE_HASH,
      input: 'standard gamepad with no pressed buttons, injected through navigator.getGamepads',
      expectedHint: EXPECTED_HINT,
    },
    records,
  };

  const evidenceDir = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
  const reportPath = join(evidenceDir, REPORT_NAME);
  for (const record of records) {
    renameSync(
      join(CAPTURE_REPO_ROOT, TEMP_DIR, record.file.slice(EVIDENCE_DIR.length + 1)),
      join(CAPTURE_REPO_ROOT, record.file),
    );
  }
  writeReportAtomically(reportPath, report);
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const record of records) {
      try {
        unlinkSync(join(CAPTURE_REPO_ROOT, record.file));
      } catch {
        // The screenshot may not have been published yet.
      }
    }
    try {
      unlinkSync(join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, `${REPORT_NAME}.tmp`));
    } catch {
      // The report temp was never written or was already published.
    }
  }
  await closeCaptureBrowser(browser);
  await stopPreview(beforeServer);
  await stopPreview(afterServer);
}
