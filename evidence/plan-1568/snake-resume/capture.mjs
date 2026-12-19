#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1568 task t1: Snake's resume-save
 * ready prompt after reloading an unfinished normal round.
 *
 *   before: main baseline 2cbf6dae, the old Snake view with no run-save
 *           support. After walking the same normal round and reloading, the
 *           ready overlay still shows only 「开始游戏」.
 *   after:  this ticket's Snake product commit, whose ready overlay offers
 *           「继续上一局」 (`run-resume`) and 「重新开始」 (`run-discard`). The
 *           saved round stays untouched in `snake.run` behind a fresh ready
 *           engine/HUD until the player chooses to continue.
 *
 * Extract both product trees on the host before running the container capture:
 *
 *   mkdir -p .plan/plan-1568-snake-resume-before .plan/plan-1568-snake-resume-after
 *   git archive 2cbf6dae | tar -x -C .plan/plan-1568-snake-resume-before
 *   git archive 80b9fd3a | tar -x -C .plan/plan-1568-snake-resume-after
 *   npm run screenshots:container -- evidence/plan-1568/snake-resume/capture.mjs
 *
 * Both trees are built with Vite and served by `vite preview`; real Chromium
 * headless captures the same deterministic normal round at 1440x1000 and
 * 320x640 in dark theme. The round is started with Space on
 * `?debug=1&food=11,10&seed=7&ticks=3`, advances exactly three fixed ticks
 * (score 10, length 4, best 10 persisted), then the page reloads to the
 * pre-start READY overlay. After assertions require the untouched saved round,
 * both resume actions, a fresh ready HUD (score 0, length 3), one primary
 * action, no horizontal scroll, no overlapping buttons and >=44px touch
 * targets at 320x640.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_IMAGE_TAG_VAR,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_REPO_ROOT,
  PLAYWRIGHT_IMAGE_PIN,
} from '../../../scripts/lib/capture-env.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../../scripts/lib/capture-runtime.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../../scripts/lib/capture-targets.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1568/snake-resume/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1568/snake-resume';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1568-snake-resume-captures';
const BEFORE_ROOT = '.plan/plan-1568-snake-resume-before';
const AFTER_ROOT = '.plan/plan-1568-snake-resume-after';
const DEFAULT_PREVIEW_PORT = 4692;

const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const BEFORE_SHORT = '2cbf6dae';
const AFTER_COMMIT = '80b9fd3acd3eecc2f1c0796c75e0eef5d92e1687';
const AFTER_SHORT = '80b9fd3a';

const BEFORE_VIEW_SHA256 =
  '45863f2004b5c22fbf4d3fa71b53e6237fb9761c97e593207d743fb33fb2b554';
const AFTER_VIEW_SHA256 =
  'fb53a263b7cd31744537a3c2026242199708b97856b9b982f8846ea208004b01';
const BEFORE_CSS_SHA256 =
  '631123bc19648f2d747bfa412d5b8d728c1758132989f7909e0313717cd0b4da';
const AFTER_CSS_SHA256 =
  'f7fe2bd0383b0b8ed043351993e658b84457f0c599f3c623ba35c7c24a9a67d4';
const BEFORE_ENGINE_SHA256 =
  '2039cd1296b07f94467fd2ab9e0fc2ebeb621073787ab8a198ae89febe40e6a4';
const AFTER_ENGINE_SHA256 =
  'ebcf2e8f4b8554b2a0ab87c21eb239cbbb29e92db3f0573689a248b8877f774d';

const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const SCENARIO_HASH = '#/games/snake?debug=1&food=11,10&seed=7&ticks=3';
const PLAY_TICKS = 3;
const EXPECTED_SCORE = 10;
const EXPECTED_LENGTH = 4;
const READY_TITLE = '吃掉果实，别撞墙';
const READY_KICKER = 'READY';
const BEST_SCORE_KEY = 'playground:v1:snake.best.normal';
const DIFFICULTY_KEY = 'playground:v1:snake.difficulty';
const RUN_SAVE_KEY = 'playground:v1:snake.run';

const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000 }),
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
]);

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = CAPTURE_REPO_ROOT;
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_PORT = BEFORE_PORT + 1;
if (AFTER_PORT > 65_535) {
  throw new Error(
    `PREVIEW_PORT ${BEFORE_PORT} leaves no free port for the After preview; ` +
      'use the default port or a value below 65535.',
  );
}

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (stats.isSymbolicLink() && readlinkSync(link) === NODE_MODULES) {
      return;
    }
    check(
      !stats.isDirectory() || stats.isSymbolicLink(),
      `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
        'checkout dependency link; remove it and re-run (do not copy node_modules).',
    );
    unlinkSync(link);
  } catch (error) {
    if (error instanceof Error && error.message.includes('is a real directory')) {
      throw error;
    }
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function fileSha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const short = phase === 'before' ? BEFORE_SHORT : AFTER_SHORT;
  const expected = {
    view: phase === 'before' ? BEFORE_VIEW_SHA256 : AFTER_VIEW_SHA256,
    css: phase === 'before' ? BEFORE_CSS_SHA256 : AFTER_CSS_SHA256,
    engine: phase === 'before' ? BEFORE_ENGINE_SHA256 : AFTER_ENGINE_SHA256,
  };
  const prepareCommand = `git archive ${short} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(root, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract it on the ` +
      `host first: ${prepareCommand}`,
  );

  const viewPath = join(root, 'src', 'games', 'snake', 'snake-view.ts');
  const cssPath = join(root, 'src', 'games', 'snake', 'snake.css');
  const enginePath = join(root, 'src', 'games', 'snake', 'engine.ts');
  for (const [label, path] of [
    ['snake-view.ts', viewPath],
    ['snake.css', cssPath],
    ['engine.ts', enginePath],
  ]) {
    check(existsSync(path), `${phase}: ${displayRoot(root)} is missing ${label}.`);
  }
  const viewSha256 = fileSha256(viewPath);
  const cssSha256 = fileSha256(cssPath);
  const engineSha256 = fileSha256(enginePath);
  check(
    viewSha256 === expected.view &&
      cssSha256 === expected.css &&
      engineSha256 === expected.engine,
    `${phase}: ${displayRoot(root)} Snake file hashes drifted from commit ` +
      `${commit}; re-extract with "${prepareCommand}".`,
  );

  const viewText = readFileSync(viewPath, 'utf8');
  const engineText = readFileSync(enginePath, 'utf8');
  const hasSharedRunSave = existsSync(
    join(root, 'src', 'share', 'run-save.ts'),
  );
  if (phase === 'before') {
    check(
      !hasSharedRunSave &&
        !viewText.includes('readRunSave') &&
        !viewText.includes('run-resume') &&
        !engineText.includes('fromSnapshot'),
      `before: ${displayRoot(root)} is not the pre-run-save baseline ${BEFORE_COMMIT}.`,
    );
  } else {
    check(
      hasSharedRunSave &&
        existsSync(join(root, 'src', 'games', 'snake', 'run-state.ts')) &&
        viewText.includes('readRunSave') &&
        viewText.includes('parseSnakeRunState') &&
        viewText.includes('run-resume') &&
        viewText.includes('run-discard') &&
        engineText.includes('fromSnapshot'),
      `after: ${displayRoot(root)} is not the Snake run-save commit ${AFTER_COMMIT}.`,
    );
  }

  return {
    commit,
    short,
    root: displayRoot(root),
    prepareCommand,
    snakeViewSha256: viewSha256,
    snakeCssSha256: cssSha256,
    snakeEngineSha256: engineSha256,
    hasSharedRunSave,
  };
}

function buildTree(root, label) {
  linkSharedDependencies(root);
  console.log(`building ${label}: ${displayRoot(root)}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
  check(
    built.status === 0,
    `${label} vite build failed with status ${String(built.status)}.`,
  );
  const pwa = spawnSync(
    process.execPath,
    [join(root, 'scripts', 'generate-pwa.mjs')],
    { cwd: root, stdio: 'inherit' },
  );
  check(
    pwa.status === 0,
    `${label} PWA generation failed with status ${String(pwa.status)}.`,
  );
}

function startPreview(root, port) {
  let stderr = '';
  const child = spawn(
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
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });
  child.stderrText = () => stderr;
  return child;
}

async function stopPreview(child) {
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

function pngSize(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'capture is not a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function playRoundAndReload(page, origin, phase) {
  await page.goto(`${origin}/${SCENARIO_HASH}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('[data-testid="snake-board"] canvas');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'ready',
  );
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'running',
  );
  await page.waitForFunction(
    (ticks) =>
      document
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-debug-ticks') === String(ticks),
    PLAY_TICKS,
  );
  await page.waitForFunction(
    ({ score, length }) => {
      const state = window.__playground?.getState?.();
      return (
        state?.status === 'running' &&
        state?.score === score &&
        Array.isArray(state?.snake) &&
        state.snake.length === length
      );
    },
    { score: EXPECTED_SCORE, length: EXPECTED_LENGTH },
  );
  await page.waitForFunction(
    (key) => localStorage.getItem(key) === '10',
    BEST_SCORE_KEY,
  );
  await settleCapturePaint(page);
  const played = await page.evaluate(
    ({ runSaveKey, bestKey }) => {
      const state = window.__playground?.getState?.();
      return {
        status: state?.status ?? '',
        score: state?.score ?? 0,
        length: Array.isArray(state?.snake) ? state.snake.length : 0,
        direction: state?.direction ?? '',
        stepMs: state?.stepMs ?? 0,
        bestStored: localStorage.getItem(bestKey),
        runSavePresent: localStorage.getItem(runSaveKey) !== null,
      };
    },
    { runSaveKey: RUN_SAVE_KEY, bestKey: BEST_SCORE_KEY },
  );

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="snake-board"] canvas');
  if (phase === 'after') {
    await page
      .getByTestId('run-resume')
      .filter({ hasText: '继续上一局' })
      .waitFor();
  } else {
    await page
      .getByTestId('overlay')
      .getByRole('button', { name: '开始游戏', exact: true })
      .waitFor();
  }
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  await settleCapturePaint(page);
  return played;
}

async function probeLayout(page) {
  return page.evaluate(
    ({ runSaveKey, difficultyKey, bestKey }) => {
      const round = (value) => Math.round(value * 100) / 100;
      const boxOf = (element) => {
        if (!(element instanceof Element)) {
          return null;
        }
        const box = element.getBoundingClientRect();
        return {
          x: round(box.x),
          y: round(box.y),
          top: round(box.top),
          right: round(box.right),
          bottom: round(box.bottom),
          left: round(box.left),
          width: round(box.width),
          height: round(box.height),
        };
      };
      const textOf = (element) =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const overlay = document.querySelector('[data-testid="overlay"]');
      const game = document.querySelector('[data-testid="snake-game"]');
      const overlayActions = document.querySelector(
        '[data-testid="overlay-actions"]',
      );
      const primary = document.querySelector(
        '[data-testid="overlay"] [data-action="primary"]',
      );
      const resume = document.querySelector('[data-testid="run-resume"]');
      const discard = document.querySelector('[data-testid="run-discard"]');
      const card = overlay?.querySelector('.snake-overlay-card') ?? null;
      const actions = Array.from(
        overlayActions?.querySelectorAll('button') ?? [],
      ).map((element) => ({
        testid: element.dataset.testid ?? '',
        action: element.dataset.action ?? '',
        text: textOf(element),
        box: boxOf(element),
      }));
      const rawRunSave = localStorage.getItem(runSaveKey);
      let runSave = null;
      if (rawRunSave !== null) {
        try {
          const parsed = JSON.parse(rawRunSave);
          runSave = {
            version: parsed?.version ?? null,
            gameId: parsed?.gameId ?? null,
            mode: parsed?.mode ?? null,
            daily: parsed?.daily ?? null,
            savedAtType: typeof parsed?.savedAt,
            state: {
              difficulty: parsed?.state?.difficulty ?? null,
              roundSeed: parsed?.state?.roundSeed ?? null,
              timing: parsed?.state?.timing ?? null,
              engine: {
                status: parsed?.state?.engine?.status ?? null,
                score: parsed?.state?.engine?.score ?? null,
                snakeLength: Array.isArray(parsed?.state?.engine?.snake)
                  ? parsed.state.engine.snake.length
                  : null,
                stepMs: parsed?.state?.engine?.stepMs ?? null,
              },
            },
          };
        } catch {
          runSave = { invalid: true };
        }
      }
      const pressedDifficulty = Array.from(
        document.querySelectorAll(
          '[data-testid="difficulty-selector"] button[aria-pressed="true"]',
        ),
      ).map((element) => element.dataset.difficulty ?? '');
      const root = document.documentElement;
      const debugState = window.__playground?.getState?.() ?? null;
      return {
        hash: window.location.hash,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        debugStatus: debugState?.status ?? null,
        debugScore: debugState?.score ?? null,
        theme: window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light',
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)')
          .matches,
        statusAttr: game?.getAttribute('data-status') ?? '',
        debugTicksAttr: game?.getAttribute('data-debug-ticks') ?? null,
        overlay: {
          hidden: overlay?.hasAttribute('hidden') ?? null,
          box: boxOf(overlay),
          kicker: textOf(
            document.querySelector('[data-testid="overlay-kicker"]'),
          ),
          title: textOf(
            document.querySelector('[data-testid="overlay-title"]'),
          ),
          body: textOf(document.querySelector('[data-testid="overlay-body"]')),
          actionsClass: overlayActions?.className ?? '',
        },
        primary: {
          testid: primary?.getAttribute('data-testid') ?? null,
          action: primary?.getAttribute('data-action') ?? null,
          text: textOf(primary),
          box: boxOf(primary),
        },
        resume: resume
          ? {
              testid: resume.getAttribute('data-testid'),
              action: resume.getAttribute('data-action'),
              text: textOf(resume),
              box: boxOf(resume),
            }
          : null,
        discard: discard
          ? {
              testid: discard.getAttribute('data-testid'),
              action: discard.getAttribute('data-action'),
              text: textOf(discard),
              box: boxOf(discard),
            }
          : null,
        singlePrimaryCount:
          overlay?.querySelectorAll('[data-action="primary"]').length ?? 0,
        actionCount: actions.length,
        actions,
        card: { box: boxOf(card), insideOverlay: true },
        hud: {
          score: textOf(document.querySelector('[data-testid="score"]')),
          length: textOf(document.querySelector('[data-testid="length"]')),
          best: textOf(document.querySelector('[data-testid="best"]')),
          speed: textOf(document.querySelector('[data-testid="speed"]')),
          difficulty: pressedDifficulty,
        },
        storage: {
          runSaveKey,
          runSavePresent: rawRunSave !== null,
          runSave,
          bestNormal: localStorage.getItem(bestKey),
          difficulty: localStorage.getItem(difficultyKey),
          keys: Object.keys(localStorage).sort(),
        },
        document: {
          scrollX: window.scrollX,
          scrollY: window.scrollY,
          clientWidth: root.clientWidth,
          scrollWidth: root.scrollWidth,
          horizontalOverflow: root.scrollWidth - root.clientWidth,
        },
      };
    },
    {
      runSaveKey: RUN_SAVE_KEY,
      difficultyKey: DIFFICULTY_KEY,
      bestKey: BEST_SCORE_KEY,
    },
  );
}

function boxesOverlap(left, right) {
  if (left === null || right === null) {
    return false;
  }
  return (
    left.left < right.right - 0.5 &&
    left.right > right.left + 0.5 &&
    left.top < right.bottom - 0.5 &&
    left.bottom > right.top + 0.5
  );
}

function boxInside(inner, outer) {
  if (inner === null || outer === null) {
    return false;
  }
  return (
    inner.left >= outer.left - 0.5 &&
    inner.right <= outer.right + 0.5 &&
    inner.top >= outer.top - 0.5 &&
    inner.bottom <= outer.bottom + 0.5
  );
}

async function captureShot(browser, phase, viewport, origin) {
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });
    const played = await playRoundAndReload(page, origin, phase);
    const layout = await probeLayout(page);
    await settleCapturePaint(page);

    const assertions = [];
    const assert = (name, condition, detail = '') => {
      assertions.push({ name, pass: Boolean(condition), detail });
      check(
        condition,
        `${phase} ${viewport.name} assertion "${name}" failed: ${detail}`,
      );
    };

    assert('no-page-errors', errors.length === 0, errors.join('; '));
    assert('same-scenario-hash', layout.hash === SCENARIO_HASH, layout.hash);
    assert('dark-theme', layout.theme === 'dark', JSON.stringify(layout.theme));
    assert(
      'reduced-motion',
      layout.reducedMotion === true,
      String(layout.reducedMotion),
    );
    assert(
      'same-round-walked-before-reload',
      played.status === 'running' &&
        played.score === EXPECTED_SCORE &&
        played.length === EXPECTED_LENGTH &&
        played.direction === 'right' &&
        played.bestStored === '10' &&
        played.runSavePresent === (phase === 'after'),
      JSON.stringify(played),
    );
    assert(
      'pre-start-ready-status',
      layout.statusAttr === 'ready',
      layout.statusAttr,
    );
    assert(
      'pre-start-ready-overlay',
      layout.overlay.hidden === false &&
        layout.overlay.kicker === READY_KICKER &&
        layout.overlay.title === READY_TITLE,
      JSON.stringify(layout.overlay),
    );
    assert(
      'single-primary-action',
      layout.singlePrimaryCount === 1 &&
        layout.primary.action === 'primary',
      `primary=${String(layout.primary.action)} count=${String(layout.singlePrimaryCount)}`,
    );
    assert(
      'no-horizontal-scroll',
      layout.document.horizontalOverflow <= 0 &&
        layout.document.scrollWidth <= layout.document.clientWidth,
      JSON.stringify(layout.document),
    );

    if (phase === 'before') {
      assert(
        'before-old-ready-primary',
        layout.primary.testid === null &&
          layout.primary.text === '开始游戏' &&
          layout.resume === null &&
          layout.discard === null &&
          layout.actionCount === 1 &&
          layout.actions[0]?.testid === '' &&
          layout.actions[0]?.text === '开始游戏' &&
          !layout.overlay.actionsClass
            .split(/\s+/)
            .includes('snake-overlay-actions--resume'),
        JSON.stringify({
          primary: layout.primary,
          resume: layout.resume,
          discard: layout.discard,
          actions: layout.actions,
          actionsClass: layout.overlay.actionsClass,
        }),
      );
      assert(
        'before-no-run-save',
        layout.storage.runSavePresent === false &&
          layout.storage.runSave === null,
        JSON.stringify(layout.storage),
      );
      assert(
        'before-fresh-ready-hud',
        layout.hud.score === '0' &&
          layout.hud.length === '3' &&
          layout.hud.best === '10' &&
          layout.hud.difficulty.join(',') === 'normal',
        JSON.stringify(layout.hud),
      );
      assert(
        'before-ready-button-44px',
        layout.primary.box !== null &&
          layout.primary.box.height >= 44 &&
          layout.primary.box.width > 0,
        JSON.stringify(layout.primary.box),
      );
    } else {
      assert(
        'after-resume-prompt',
        layout.primary.testid === 'run-resume' &&
          layout.primary.action === 'primary' &&
          layout.primary.text === '继续上一局' &&
          layout.resume !== null &&
          layout.resume.testid === 'run-resume' &&
          layout.resume.action === 'primary' &&
          layout.resume.text === '继续上一局' &&
          layout.discard !== null &&
          layout.discard.testid === 'run-discard' &&
          layout.discard.action === null &&
          layout.discard.text === '重新开始' &&
          layout.actionCount === 2 &&
          layout.actions[0]?.testid === 'run-resume' &&
          layout.actions[1]?.testid === 'run-discard' &&
          layout.overlay.actionsClass
            .split(/\s+/)
            .includes('snake-overlay-actions--resume'),
        JSON.stringify({
          primary: layout.primary,
          resume: layout.resume,
          discard: layout.discard,
          actions: layout.actions,
          actionsClass: layout.overlay.actionsClass,
        }),
      );
      assert(
        'after-run-save-restored-ready-state',
        layout.storage.runSavePresent === true &&
          layout.storage.runSave?.version === 1 &&
          layout.storage.runSave?.gameId === 'snake' &&
          layout.storage.runSave?.mode === 'normal' &&
          layout.storage.runSave?.daily === null &&
          layout.storage.runSave?.savedAtType === 'number' &&
          layout.storage.runSave?.state?.difficulty === 'normal' &&
          typeof layout.storage.runSave?.state?.roundSeed === 'number' &&
          layout.storage.runSave?.state?.timing?.accumulator >= 0 &&
          layout.storage.runSave?.state?.engine?.status === 'running' &&
          layout.storage.runSave?.state?.engine?.score === EXPECTED_SCORE &&
          layout.storage.runSave?.state?.engine?.snakeLength ===
            EXPECTED_LENGTH,
        JSON.stringify(layout.storage.runSave),
      );
      assert(
        'after-fresh-ready-debug-seam',
        layout.debugStatus === 'ready' && layout.debugScore === 0,
        JSON.stringify({
          status: layout.debugStatus,
          score: layout.debugScore,
        }),
      );
      assert(
        'after-fresh-ready-hud',
        layout.hud.score === '0' &&
          layout.hud.length === '3' &&
          layout.hud.best === '10' &&
          layout.hud.difficulty.join(',') === 'normal',
        JSON.stringify(layout.hud),
      );
      assert(
        'after-both-buttons-visible-44px',
        layout.resume !== null &&
          layout.discard !== null &&
          layout.resume.box !== null &&
          layout.discard.box !== null &&
          layout.resume.box.height >= 44 &&
          layout.discard.box.height >= 44 &&
          layout.resume.box.width > 0 &&
          layout.discard.box.width > 0 &&
          boxInside(layout.resume.box, layout.card.box) &&
          boxInside(layout.discard.box, layout.card.box) &&
          layout.resume.box.left >= -0.5 &&
          layout.resume.box.right <= viewport.width + 0.5 &&
          layout.discard.box.left >= -0.5 &&
          layout.discard.box.right <= viewport.width + 0.5,
        JSON.stringify({
          resume: layout.resume.box,
          discard: layout.discard.box,
          card: layout.card.box,
        }),
      );
      assert(
        'after-buttons-do-not-overlap',
        layout.resume !== null &&
          layout.discard !== null &&
          !boxesOverlap(layout.resume.box, layout.discard.box),
        JSON.stringify({
          resume: layout.resume.box,
          discard: layout.discard.box,
        }),
      );
    }

    const file = `${phase}-snake-resume-${viewport.name}.png`;
    await captureScreenshot(page, file, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage: false,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, file));
    const size = pngSize(bytes);
    check(
      size.width === viewport.width && size.height === viewport.height,
      `${phase} ${viewport.name}: PNG ${size.width}x${size.height} != viewport`,
    );
    return {
      file,
      phase,
      viewport: viewport.name,
      viewportPx: { width: viewport.width, height: viewport.height },
      engine: 'chromium',
      theme: SCHEME,
      dpr: 1,
      png: { width: size.width, height: size.height },
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      assertions,
      played,
      layout,
    };
  } finally {
    await context.close();
  }
}

async function captureTree(browser, root, port, phase) {
  const server = startPreview(root, port);
  const origin = `http://127.0.0.1:${String(port)}`;
  try {
    await waitForPreviewServer(server, { origin, port });
    const captures = [];
    for (const viewport of VIEWPORTS) {
      captures.push(await captureShot(browser, phase, viewport, origin));
    }
    return captures;
  } catch (error) {
    if (server.exitCode !== null) {
      throw new Error(
        `${phase} preview exited early: ${error instanceof Error ? error.message : String(error)}` +
          (server.stderrText().trim() === '' ? '' : `\n${server.stderrText()}`),
      );
    }
    throw error;
  } finally {
    await stopPreview(server);
  }
}

function writeFileAtomically(path, bytes) {
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeRoot, `before (${BEFORE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_SHORT})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', {
  serverName: 'preview',
});
await assertPortAvailable(AFTER_PORT, '127.0.0.1', {
  serverName: 'preview',
});

rmSync(resolve(REPO_ROOT, TEMP_DIR), { recursive: true, force: true });
mkdirSync(resolve(REPO_ROOT, TEMP_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
let before;
let after;
try {
  before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const browserVersion = browser.version();
  const captures = [...before, ...after].sort((left, right) =>
    left.file.localeCompare(right.file),
  );
  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#1568',
    subtask: 't1',
    title:
      'Snake unfinished-round resume prompt Before/After visual evidence for #1568/t1',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_SHORT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    environment: {
      source:
        process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET_IDS.DESKTOP,
      engine: 'chromium',
      dpr: 1,
      platform:
        process.env[CAPTURE_PLATFORM_VAR] ??
        (process.env[CAPTURE_CONTAINER_FLAG] === '1'
          ? CAPTURE_PLATFORM
          : 'unavailable'),
      imageTag: process.env[CAPTURE_IMAGE_TAG_VAR] ?? PLAYWRIGHT_IMAGE_PIN.tag,
      imageDigest:
        process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
    },
    scenario: {
      route: '#/games/snake',
      hash: SCENARIO_HASH,
      state:
        'normal round with fixed first fruit and three fixed ticks, then reload to the pre-start READY overlay',
      normalRound: {
        seed: 7,
        initialFood: '11,10',
        fixedTicks: PLAY_TICKS,
        expectedScore: EXPECTED_SCORE,
        expectedLength: EXPECTED_LENGTH,
        persistedBest: 10,
      },
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      storageKeys: {
        runSave: RUN_SAVE_KEY,
        bestNormal: BEST_SCORE_KEY,
        difficulty: DIFFICULTY_KEY,
      },
      screenshot:
        'viewport screenshot (fullPage: false) after the reloaded pre-start READY overlay settles',
      viewports: VIEWPORTS,
      baselineBehavior: {
        roundSave: 'absent; baseline has no shared run-save or Snake snapshot support',
        preStartOverlay: 'only the legacy 「开始游戏」 primary button; HUD score 0 and length 3',
      },
      afterBehavior: {
        roundSave:
          'snake.run envelope left untouched while the ready prompt waits (version 1, mode normal, engine status running, score 10, length 4)',
        preStartOverlay:
          'READY overlay with 「继续上一局」 (run-resume, data-action primary) and 「重新开始」 (run-discard); fresh ready engine/HUD stays at score 0, length 3 until continuing',
        singlePrimaryAction: true,
        noHorizontalScroll: true,
        noOverlappingButtons: true,
        minimumButtonHeight: 44,
      },
    },
    captures,
  };
  const evidenceRoot = resolve(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceRoot, { recursive: true });
  for (const capture of captures) {
    writeFileAtomically(
      join(evidenceRoot, capture.file),
      readFileSync(resolve(REPO_ROOT, TEMP_DIR, capture.file)),
    );
  }
  writeFileAtomically(
    join(evidenceRoot, REPORT_NAME),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `wrote ${captures.length} captures and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
  );
} finally {
  await closeCaptureBrowser(browser);
}
