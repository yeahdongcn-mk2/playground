#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1800/t1: the Snake two-player
 * (duel) DOM entry, HUD and settlement layer.
 *
 * Before is `572d08f6`, whose ready layer has no `snake-duel-start` entry.
 * After is the `origin/main` squash merge of PR #1801 recorded in
 * `capture-report.json`, whose ready layer exposes the desktop-only entry and
 * whose duel shows the HUD and the settlement layer with「再来一局」「返回大厅」.
 * Its product tree is byte-identical to the historical PR branch commit; the
 * historical commit is provenance only and is not a reproduction pin.
 *
 * Both trees are prepared from git archives on the host and pinned by the
 * sha256 of `src/games/snake/snake-view.ts` and `src/games/snake/snake.css`
 * before any Vite build runs. The same scenes are rendered by real Chromium in
 * the fixed Playwright container, with the same viewport, dark theme, reduced
 * motion, locale, timezone and seed; screenshots are real production builds,
 * not mockups.
 *
 * Prepare the archive trees on the host (the container does not see git):
 *
 *   mkdir -p .plan/plan-1800-before .plan/plan-1800-after
 *   git archive <before> | tar -x -C .plan/plan-1800-before
 *   git archive <after> | tar -x -C .plan/plan-1800-after
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-1800/capture.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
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

const SCRIPT_NAME = 'evidence/plan-1800/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1800';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4820;
const TEMP_DIR = '.plan/plan-1800-captures';
const BEFORE_ROOT = '.plan/plan-1800-before';
const AFTER_ROOT = '.plan/plan-1800-after';
const BEFORE_COMMIT = '572d08f6c5c9194e4a825217bebf8131b41338a3';
const AFTER_COMMIT = 'c104da91a1fb663375e13304f5114549232b5882';
const BEFORE_PINS = Object.freeze({
  view: '05badd9794ffda644d0317a40b4a14da1b4a814853c37be9cddccfe61c2a5f0f',
  css: '5c2deb2a6464af0e4028544f9eb87f4ae3a193d8e0e5180c157169b3a169a08b',
});
const AFTER_PINS = Object.freeze({
  view: 'fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e',
  css: '1cc791957cf8ef68905c86637485728153b4d69f664d65cdebfce26b5c7d941c',
});
const ENGINE = 'chromium';
const COLOR_SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const SEED = 37;
const SNAKE_HASH = `#/games/snake?debug=1&seed=${SEED}`;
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

function prepareTree(root, phase, expectedCommit, expectedPins) {
  const absolute = absoluteRoot(root);
  if (!existsSync(join(absolute, 'package.json'))) {
    throw new Error(
      `${phase} archive tree ${root} is missing. Prepare it on the host first:\n` +
        `  mkdir -p ${root}\n` +
        `  git archive ${expectedCommit} | tar -x -C ${root}`,
    );
  }
  const viewPath = join(absolute, 'src', 'games', 'snake', 'snake-view.ts');
  const cssPath = join(absolute, 'src', 'games', 'snake', 'snake.css');
  check(existsSync(viewPath) && existsSync(cssPath), `${phase} tree is missing Snake sources`);
  const viewSha256 = sha256File(viewPath);
  const cssSha256 = sha256File(cssPath);
  check(
    viewSha256 === expectedPins.view && cssSha256 === expectedPins.css,
    `${phase} tree ${root} drifted from ${expectedCommit}: ` +
      `snake-view.ts=${viewSha256} css=${cssSha256}. Refusing to capture a drifted tree.`,
  );
  linkSharedDependencies(absolute);
  return { root, absolute, commit: expectedCommit, viewSha256, cssSha256 };
}

function buildTree(tree, phase) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree first.`);
  }
  console.log(`building ${phase} (${tree.commit}): ${tree.root}`);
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

/** Serialisable snapshot of the duel view DOM and the debug seam. */
function snakeState() {
  const root = document.querySelector('[data-testid="snake-game"]');
  const entry = document.querySelector('[data-testid="snake-duel-start"]');
  const hud = document.querySelector('[data-testid="duel-hud"]');
  const overlay = document.querySelector('[data-testid="duel-overlay"]');
  const singleOverlay = document.querySelector('[data-testid="overlay"]');
  const player1Label = document.querySelector('[data-testid="duel-player1-label"]');
  const player2Label = document.querySelector('[data-testid="duel-player2-label"]');
  const player1Score = document.querySelector('[data-testid="duel-player1-score"]');
  const player2Score = document.querySelector('[data-testid="duel-player2-score"]');
  const resultTitle = document.querySelector('[data-testid="duel-result-title"]');
  const playAgain = document.querySelector('[data-testid="duel-play-again"]');
  const backToLobby = document.querySelector('[data-testid="duel-back-to-lobby"]');
  const pause = document.querySelector('[data-testid="duel-pause"]');
  const rect = (element) => {
    if (element === null) {
      return null;
    }
    const box = element.getBoundingClientRect();
    return {
      top: box.top,
      bottom: box.bottom,
      left: box.left,
      right: box.right,
      width: box.width,
      height: box.height,
    };
  };
  const display = (element) =>
    element === null ? null : getComputedStyle(element).display;
  const text = (element) =>
    element === null ? null : (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const visible = (element) =>
    element !== null &&
    !element.hasAttribute('hidden') &&
    display(element) !== 'none' &&
    (element.getBoundingClientRect().width > 0 ||
      element.getBoundingClientRect().height > 0);
  const duelApi = window.__playground?.getDuelState?.();
  const single = window.__playground?.getState?.();
  return {
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? '',
    gameStatus: root?.getAttribute('data-status') ?? null,
    readyOverlay: {
      hidden: singleOverlay?.hasAttribute('hidden') ?? null,
      title: text(document.querySelector('[data-testid="overlay-title"]')),
    },
    entry: entry === null
      ? null
      : {
          text: text(entry),
          display: display(entry),
          rect: rect(entry),
          visible: visible(entry),
        },
    hud: hud === null
      ? null
      : {
          hidden: hud.hasAttribute('hidden'),
          display: display(hud),
          rect: rect(hud),
          visible: visible(hud),
          player1Label: text(player1Label),
          player2Label: text(player2Label),
          player1Score: text(player1Score),
          player2Score: text(player2Score),
          pauseText: text(pause),
        },
    result: overlay === null
      ? null
      : {
          hidden: overlay.hasAttribute('hidden'),
          visible: visible(overlay),
          title: text(resultTitle),
          playAgain: playAgain === null
            ? null
            : { text: text(playAgain), rect: rect(playAgain), visible: visible(playAgain) },
          backToLobby: backToLobby === null
            ? null
            : { text: text(backToLobby), rect: rect(backToLobby), visible: visible(backToLobby) },
        },
    duel: duelApi ?? null,
    single: single
      ? { status: single.status, score: single.score, snakeLength: single.snake.length }
      : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    },
  };
}

function checkNoErrors(phase, scene, errors) {
  check(
    errors.length === 0,
    `${phase}/${scene}: page reported errors: ${errors.join('; ')}`,
  );
}

function checkNoOverflow(phase, scene, state) {
  check(
    state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
    `${phase}/${scene}: horizontal overflow ${state.overflow.scrollWidth} > ${state.overflow.clientWidth}`,
  );
}

function checkVisibleAtLeast44(name, box) {
  check(box !== null, `${name} is missing`);
  check(box.visible, `${name} is not visible`);
  check(box.rect !== null, `${name} has no box`);
  check(
    box.rect.height >= 44,
    `${name} height ${box.rect.height} is below 44px`,
  );
  check(box.rect.width > 0, `${name} width is zero`);
}

function checkInViewport(name, box, viewport) {
  check(
    box.rect !== null &&
      box.rect.top >= 0 &&
      box.rect.bottom <= viewport.height + 1 &&
      box.rect.left >= 0 &&
      box.rect.right <= viewport.width + 1,
    `${name} is clipped by the viewport (${JSON.stringify(box.rect)} in ${viewport.width}x${viewport.height})`,
  );
}

function recordPng(records, name, phase, scene, viewport, dpr, state, assertions) {
  const tempPath = join(CAPTURE_REPO_ROOT, TEMP_DIR, name);
  const buffer = readFileSync(tempPath);
  const png = pngHeader(buffer);
  check(
    png.width === viewport.width * dpr && png.height === viewport.height * dpr,
    `${phase}/${scene}/${name}: unexpected PNG size ${png.width}x${png.height}`,
  );
  records.push({
    name,
    phase,
    scene,
    viewport: `${viewport.width}x${viewport.height}`,
    viewportPixels: { width: viewport.width, height: viewport.height },
    dpr,
    png,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    state,
    assertions,
  });
}

/**
 * Capture the ready layer at one viewport. Before must have no duel entry;
 * After must show it on desktop and hide it at 320x640.
 */
async function captureReady(browser, origin, phase, viewport, records) {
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
          deviceScaleFactor: 1,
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
    await page.goto(`${origin}/${SNAKE_HASH}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="snake-game"]');
    await page.waitForSelector('[data-testid="overlay"]:not([hidden])');
    await settleCapturePaint(page);
    const state = await page.evaluate(snakeState);
    checkNoErrors(phase, 'ready', errors);
    checkNoOverflow(phase, 'ready', state);
    check(state.readyOverlay.hidden === false, `${phase}/ready: ready overlay is hidden`);
    if (phase === 'before') {
      check(state.entry === null, 'before/ready: baseline must not render a duel entry');
    } else if (viewport.kind === 'desktop') {
      check(state.entry !== null, 'after/ready: desktop is missing the duel entry');
      checkVisibleAtLeast44('after/ready snake-duel-start', state.entry);
      checkInViewport('after/ready snake-duel-start', state.entry, state.viewport);
      check(state.entry.text === '双人对战', `after/ready: unexpected entry text ${state.entry.text}`);
      check(state.hud !== null && state.hud.hidden, 'after/ready: duel HUD must start hidden');
    } else {
      check(state.entry !== null, 'after/ready: entry node must exist at 320px');
      check(
        state.entry.display === 'none' && !state.entry.visible,
        `after/ready: duel entry must be hidden at 320px (display ${state.entry.display})`,
      );
    }
    const name = `${phase}-ready-${viewport.width}x${viewport.height}.png`;
    await captureScreenshot(page, name, {
      engine: ENGINE,
      fullPage: false,
      outputDir: TEMP_DIR,
      colorScheme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    recordPng(records, name, phase, 'ready', viewport, 1, state, {
      entryPresent: state.entry !== null,
      entryVisible: state.entry?.visible ?? false,
      noHorizontalOverflow:
        state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
      pageErrors: errors.length,
    });
  } finally {
    await context.close();
  }
}

/** Capture the After duel HUD and settlement layer at 1440x1000. */
async function captureDuelStates(browser, origin, records) {
  const viewport = { kind: 'desktop', width: 1440, height: 1000 };
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    // HUD: start the duel and pause synchronously so the captured snapshot is
    // the deterministic opening (two snakes, both scores 0).
    const hudPage = await context.newPage();
    hudPage.on('pageerror', (error) => errors.push(error.message));
    hudPage.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    await hudPage.goto(`${origin}/${SNAKE_HASH}`, { waitUntil: 'networkidle' });
    await hudPage.waitForSelector('[data-testid="snake-duel-start"]');
    await hudPage.evaluate(() => {
      const start = document.querySelector('[data-testid="snake-duel-start"]');
      if (start === null) {
        throw new Error('duel entry is missing');
      }
      if (!(start instanceof HTMLElement)) {
        throw new Error('duel entry is not an element');
      }
      start.click();
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await hudPage.waitForFunction(
      () =>
        document.querySelector('[data-testid="snake-game"]')?.getAttribute('data-status') ===
        'paused',
    );
    await settleCapturePaint(hudPage);
    const hudState = await hudPage.evaluate(snakeState);
    checkNoErrors('after', 'duel-hud', errors);
    checkNoOverflow('after', 'duel-hud', hudState);
    check(hudState.hud !== null && hudState.hud.visible, 'after/duel-hud: HUD is not visible');
    checkInViewport('after/duel-hud HUD', hudState.hud, hudState.viewport);
    check(hudState.hud.player1Label === '玩家 1', 'after/duel-hud: player 1 label');
    check(hudState.hud.player2Label === '玩家 2', 'after/duel-hud: player 2 label');
    check(hudState.hud.player1Score === '0', 'after/duel-hud: player 1 score');
    check(hudState.hud.player2Score === '0', 'after/duel-hud: player 2 score');
    check(hudState.hud.pauseText === '继续', 'after/duel-hud: pause button copy');
    check(hudState.duel !== null, 'after/duel-hud: getDuelState() returned null');
    check(hudState.duel.status === 'running', 'after/duel-hud: duel snapshot status');
    const hudName = 'after-duel-hud-1440x1000.png';
    await captureScreenshot(hudPage, hudName, {
      engine: ENGINE,
      fullPage: false,
      outputDir: TEMP_DIR,
      colorScheme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    recordPng(records, hudName, 'after', 'duel-hud', viewport, 1, hudState, {
      hudVisible: hudState.hud.visible,
      twoPlayers: hudState.hud.player1Label === '玩家 1' && hudState.hud.player2Label === '玩家 2',
      pausedAtOpening: hudState.gameStatus === 'paused' && hudState.duel.status === 'running',
      noHorizontalOverflow:
        hudState.overflow.scrollWidth <= hudState.overflow.clientWidth + 1,
      pageErrors: errors.length,
    });
    await hudPage.close();

    // Settlement: player 2 steers up into the top wall, leaving player 1 the
    // winner. Seed 37 places the opening fruit on player 1's path, so the HUD
    // shows player 1's 10 points beside the 玩家 1 胜 result.
    const resultErrors = [];
    const resultPage = await context.newPage();
    resultPage.on('pageerror', (error) => resultErrors.push(error.message));
    resultPage.on('console', (message) => {
      if (message.type() === 'error') {
        resultErrors.push(message.text());
      }
    });
    await resultPage.goto(`${origin}/${SNAKE_HASH}`, { waitUntil: 'networkidle' });
    await resultPage.waitForSelector('[data-testid="snake-duel-start"]');
    await resultPage.evaluate(() => {
      const start = document.querySelector('[data-testid="snake-duel-start"]');
      if (!(start instanceof HTMLElement)) {
        throw new Error('duel entry is missing');
      }
      start.click();
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyW',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await resultPage.waitForFunction(
      () => window.__playground?.getDuelState?.()?.status === 'over',
      undefined,
      { timeout: 10_000 },
    );
    await resultPage.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="duel-result-title"]')
          ?.textContent?.trim() === '玩家 1 胜',
      undefined,
      { timeout: 5_000 },
    );
    await settleCapturePaint(resultPage);
    const resultState = await resultPage.evaluate(snakeState);
    checkNoErrors('after', 'duel-result', resultErrors);
    checkNoOverflow('after', 'duel-result', resultState);
    check(resultState.result !== null && resultState.result.visible, 'after/duel-result: result layer is not visible');
    check(resultState.result.title === '玩家 1 胜', `after/duel-result: title ${resultState.result.title}`);
    check(resultState.result.playAgain !== null, 'after/duel-result: missing play-again button');
    check(resultState.result.backToLobby !== null, 'after/duel-result: missing back-to-lobby button');
    checkVisibleAtLeast44('after/duel-result duel-play-again', resultState.result.playAgain);
    checkVisibleAtLeast44('after/duel-result duel-back-to-lobby', resultState.result.backToLobby);
    checkInViewport('after/duel-result duel-play-again', resultState.result.playAgain, resultState.viewport);
    checkInViewport('after/duel-result duel-back-to-lobby', resultState.result.backToLobby, resultState.viewport);
    check(resultState.result.playAgain.text === '再来一局', 'after/duel-result: play-again copy');
    check(resultState.result.backToLobby.text === '返回大厅', 'after/duel-result: back-to-lobby copy');
    check(resultState.hud !== null && resultState.hud.visible, 'after/duel-result: HUD is not visible');
    check(resultState.hud.player1Score === '10', `after/duel-result: player 1 score ${resultState.hud.player1Score}`);
    check(resultState.hud.player2Score === '0', `after/duel-result: player 2 score ${resultState.hud.player2Score}`);
    const resultName = 'after-duel-result-1440x1000.png';
    await captureScreenshot(resultPage, resultName, {
      engine: ENGINE,
      fullPage: false,
      outputDir: TEMP_DIR,
      colorScheme: COLOR_SCHEME,
      reducedMotion: REDUCED_MOTION,
    });
    recordPng(records, resultName, 'after', 'duel-result', viewport, 1, resultState, {
      resultVisible: resultState.result.visible,
      resultTitle: resultState.result.title,
      playAgainAtLeast44: resultState.result.playAgain.rect.height >= 44,
      backToLobbyAtLeast44: resultState.result.backToLobby.rect.height >= 44,
      noHorizontalOverflow:
        resultState.overflow.scrollWidth <= resultState.overflow.clientWidth + 1,
      pageErrors: resultErrors.length,
    });
    await resultPage.close();
  } finally {
    await context.close();
  }
}

const VIEWPORTS = Object.freeze([
  Object.freeze({ kind: 'desktop', width: 1440, height: 1000 }),
  Object.freeze({ kind: 'mobile', width: 320, height: 640 }),
]);
const beforeTree = prepareTree(BEFORE_ROOT, 'before', BEFORE_COMMIT, BEFORE_PINS);
const afterTree = prepareTree(AFTER_ROOT, 'after', AFTER_COMMIT, AFTER_PINS);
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
    await captureReady(browser, BEFORE_ORIGIN, 'before', viewport, records);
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
    await captureReady(browser, AFTER_ORIGIN, 'after', viewport, records);
  }
  await captureDuelStates(browser, AFTER_ORIGIN, records);

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, {
    source: SCRIPT_NAME,
  });

  const report = {
    title: 'Snake duel DOM view Before / After evidence (Issue #1800/t1)',
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT,
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT,
    provenance: {
      before: {
        commit: BEFORE_COMMIT,
        snakeViewSha256: beforeTree.viewSha256,
        snakeCssSha256: beforeTree.cssSha256,
      },
      after: {
        commit: AFTER_COMMIT,
        snakeViewSha256: afterTree.viewSha256,
        snakeCssSha256: afterTree.cssSha256,
      },
    },
    captureCommand: 'npm run screenshots:container -- evidence/plan-1800/capture.mjs',
    engine: ENGINE,
    browserVersion: browser.version(),
    theme: COLOR_SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezone: TIMEZONE,
    seed: SEED,
    page: SNAKE_HASH,
    beforePort: BEFORE_PORT,
    afterPort: AFTER_PORT,
    viewports: VIEWPORTS.map((viewport) => `${viewport.width}x${viewport.height}`),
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
