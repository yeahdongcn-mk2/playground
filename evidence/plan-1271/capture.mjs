#!/usr/bin/env node
/**
 * Closure evidence for Issue #1271 t2: Before / After difficulty screenshots
 * for the four games (Snake, Tetris, 2048, Breakout).
 *
 * The contract lives in `scripts/lib/plan-1271-evidence.mjs`: two phases, four
 * games, two viewports and one READY PNG per matrix cell (16 captures).
 *
 *   before: pinned baseline 3b556a49ab49dde302585df575a463c64077b802, the
 *           pre-difficulty main with no difficulty selector in any game;
 *   after:  the journey's final product tree, commit
 *           08b1fe70a8399ce59eafe019579361977ea0195a, with the three-tier
 *           selector, local preference and challenge wiring in all four games.
 *
 * Both fixed trees are expanded from `git archive` on the host into the
 * gitignored `.plan/` directory because a linked worktree's `.git` file points
 * outside the container mount:
 *
 *   mkdir -p .plan/plan-1271-before .plan/plan-1271-after
 *   git archive 3b556a49ab49dde302585df575a463c64077b802 | tar -x -C .plan/plan-1271-before
 *   git archive 08b1fe70a8399ce59eafe019579361977ea0195a | tar -x -C .plan/plan-1271-after
 *   npm run deps:worktree
 *
 * Run from the repository root through the fixed capture container:
 *
 *   npm run screenshots:container -- evidence/plan-1271/capture.mjs
 *
 * Each phase is built with Vite plus PWA generation and served on its own
 * local preview port. The scenario is each game's READY state on its fixed
 * debug seed, dark theme, reduced motion, locale zh-CN, timezone UTC, viewport
 * screenshots at 1440x1000 and 320x640 using the desktop target at DPR 1.
 * Desktop captures stay at scroll 0 except Tetris, whose panel is taller than
 * the 1000px viewport and scrolls just enough to show its last panel card;
 * 320x640 captures scroll each game's side panel so the After difficulty
 * selector is inside the viewport while Before shows the same panel without a
 * selector. Every capture verifies the READY
 * markers, title/status/eyebrow, painted canvas, no console/page errors, no
 * horizontal overflow and exact PNG dimensions, plus the selector contract
 * (absent Before, three keys of 44px buttons with normal pressed After). The
 * atomic report is re-validated through `parseCaptureReport` and
 * `assertEvidenceSha256Manifest` before it is written.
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
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_TREE_SHA256,
  BEFORE_BASELINE_COMMIT,
  BEFORE_FILE_COUNT,
  BEFORE_TREE_SHA256,
  DIFFICULTY_SELECTOR_CONTRACT,
  EVIDENCE_MATRIX,
  EYEBROWS,
  GAMES,
  LIVES_TEXTS,
  MIN_TOUCH_TARGET,
  PLAN_1271_CAPTURE_SCRIPT,
  PLAN_1271_EVIDENCE_DIR,
  PLAN_1271_ISSUE,
  PLAN_1271_SUBTASK,
  READY_TITLES,
  SCENARIO_CONTRACT,
  SCENARIO_HASHES,
  SCENARIO_ROUTES,
  SCENARIO_VIEWPORTS,
  STATUS_TEXTS,
  assertEvidenceSha256Manifest,
  evidenceMatrixEntry,
  parseCaptureReport,
} from '../../scripts/lib/plan-1271-evidence.mjs';

const SCRIPT_NAME = PLAN_1271_CAPTURE_SCRIPT;
const EVIDENCE_DIR = PLAN_1271_EVIDENCE_DIR;
const REPORT_NAME = 'capture-report.json';
const REPORT_TITLE = 'Four-game difficulty Before / After evidence (#1271 t2)';
const DEFAULT_PREVIEW_PORT = 4520;
const BEFORE_ROOT = '.plan/plan-1271-before';
const AFTER_ROOT = '.plan/plan-1271-after';
const BEFORE_COMMIT = BEFORE_BASELINE_COMMIT;
const AFTER_COMMIT = AFTER_PRODUCT_COMMIT;
const SCHEME = SCENARIO_CONTRACT.theme;
const REDUCED_MOTION = SCENARIO_CONTRACT.reducedMotion;
const LOCALE = SCENARIO_CONTRACT.locale;
const TIMEZONE = SCENARIO_CONTRACT.timezone;
const MOBILE_MAX_WIDTH = 560;

const GAME_CONFIG = Object.freeze([
  Object.freeze({
    id: 'snake',
    rootTestId: 'snake-game',
    boardTestId: 'snake-board',
    panelSelector: '.snake-panel',
    mobileScrollSelector: '.snake-panel',
  }),
  Object.freeze({
    id: 'tetris',
    rootTestId: 'tetris-game',
    boardTestId: 'tetris-board',
    panelSelector: '.tetris-panel',
    mobileScrollSelector: '.tetris-panel > .panel-card:last-of-type',
  }),
  Object.freeze({
    id: '2048',
    rootTestId: '2048-game',
    boardTestId: '2048-board',
    panelSelector: '.game-2048-panel',
    mobileScrollSelector: '.game-2048-panel',
  }),
  Object.freeze({
    id: 'breakout',
    rootTestId: 'breakout-game',
    boardTestId: 'breakout-board',
    panelSelector: '.breakout-panel',
    mobileScrollSelector: '.breakout-panel',
  }),
]);

const DECLARED_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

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

function readSource(root, file) {
  return readFileSync(join(root, file), 'utf8');
}

/** Point one prepared source tree at this checkout's shared node_modules. */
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
    // Missing link or stale symlink: create the shared link below.
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

const VIEW_FILES = Object.freeze({
  snake: 'src/games/snake/snake-view.ts',
  tetris: 'src/games/tetris/tetris-view.ts',
  '2048': 'src/games/2048/view.ts',
  breakout: 'src/games/breakout/view.ts',
});

/** Assert the fixed product trees really are the Before / After difficulty trees. */
function assertPhaseMarkers(root, phase) {
  const shareDifficulty = join(root, 'src', 'share', 'difficulty.ts');
  if (phase === 'before') {
    check(
      !existsSync(shareDifficulty),
      `${phase}: ${displayRoot(root)} src/share/difficulty.ts should not exist.`,
    );
    for (const game of GAMES) {
      const difficultyFile = join(
        root,
        'src',
        'games',
        game,
        'difficulty.ts',
      );
      const view = readSource(root, VIEW_FILES[game]);
      check(
        !existsSync(difficultyFile),
        `${phase}: ${displayRoot(root)} src/games/${game}/difficulty.ts should not exist.`,
      );
      check(
        !view.includes('difficulty-selector') &&
          !view.includes('readDifficulty') &&
          !view.includes('writeDifficulty'),
        `${phase}: ${displayRoot(root)} ${game} view already renders a difficulty selector or preference wiring.`,
      );
    }
    return;
  }

  check(
    existsSync(shareDifficulty),
    `${phase}: ${displayRoot(root)} is missing src/share/difficulty.ts.`,
  );
  const shared = readSource(root, 'src/share/difficulty.ts');
  check(
    shared.includes('DIFFICULTY_TIERS') &&
      shared.includes('readDifficulty') &&
      shared.includes('writeDifficulty'),
    `${phase}: ${displayRoot(root)} src/share/difficulty.ts is missing the shared difficulty contract.`,
  );
  for (const game of GAMES) {
    const difficultyFile = join(
      root,
      'src',
      'games',
      game,
      'difficulty.ts',
    );
    const view = readSource(root, VIEW_FILES[game]);
    check(
      existsSync(difficultyFile),
      `${phase}: ${displayRoot(root)} is missing src/games/${game}/difficulty.ts.`,
    );
    check(
      view.includes('difficulty-selector') &&
        view.includes('data-difficulty') &&
        view.includes('aria-pressed') &&
        view.includes('readDifficulty') &&
        view.includes('writeDifficulty'),
      `${phase}: ${displayRoot(root)} ${game} view is missing the difficulty selector contract.`,
    );
  }
}

/** Validate one prepared tree against its pinned product commit and markers. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_TREE_SHA256 : AFTER_TREE_SHA256;
  const expectedCount =
    phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  const archiveRoot = phase === 'before' ? BEFORE_ROOT : AFTER_ROOT;
  check(
    existsSync(join(root, 'package.json')),
    `${phase}: missing ${displayRoot(root)}. Prepare it on the host with:\n` +
      `  mkdir -p ${archiveRoot}\n` +
      `  git archive ${commit} | tar -x -C ${archiveRoot}`,
  );
  const tree = computeProductTreeDigest(root);
  const actualCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === expectedTree && actualCount === expectedCount,
    `${phase}: ${displayRoot(root)} product tree digest ${tree.sha256} ` +
      `(${actualCount} files) != expected ${expectedTree} (${expectedCount} files); ` +
      `remove the stale tree and re-extract "git archive ${commit} | tar -x -C ` +
      `${archiveRoot}".`,
  );
  assertPhaseMarkers(root, phase);
  return { commit, sha256: tree.sha256, fileCount: actualCount };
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

function createContextOptions(viewport) {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  };
}

async function captureGame(browser, viewport, origin, phase, game) {
  const entry = evidenceMatrixEntry(phase, game.id, viewport.name);
  check(
    entry.hash === SCENARIO_HASHES[game.id] &&
      entry.route === SCENARIO_ROUTES[game.id],
    `${game.id} ${phase}: matrix entry does not match the scenario hashes.`,
  );
  const context = await createDesktopContext(
    browser,
    createContextOptions(viewport),
  );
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

    await page.goto(`${origin}/${entry.hash}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`[data-testid="${game.rootTestId}"]`);
    await page.waitForSelector(`[data-testid="${game.boardTestId}"] canvas`);
    await page
      .getByTestId('overlay-title')
      .filter({ hasText: READY_TITLES[game.id] })
      .waitFor({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);

    if (viewport.width <= MOBILE_MAX_WIDTH) {
      await page.locator(game.mobileScrollSelector).evaluate((element) => {
        window.scrollTo(
          0,
          Math.max(0, element.getBoundingClientRect().top + window.scrollY),
        );
      });
    } else if (game.id === 'tetris') {
      // Tetris' panel is taller than the 1000px desktop viewport, so its
      // difficulty card sits below the fold; scroll just enough to show the
      // last panel card (Before: status card, After: difficulty card).
      await page.locator(game.mobileScrollSelector).evaluate((element) => {
        const box = element.getBoundingClientRect();
        window.scrollTo(
          0,
          Math.max(0, box.bottom + window.scrollY - window.innerHeight + 24),
        );
      });
    } else {
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({ rootTestId, boardTestId, panelSelector }) => {
        const text = (element) =>
          (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const optionalText = (selector) => {
          const element = document.querySelector(selector);
          return element === null ? null : text(element);
        };
        const rect = (element) => {
          if (!(element instanceof Element)) {
            return null;
          }
          const box = element.getBoundingClientRect();
          return {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
            top: box.top,
            bottom: box.bottom,
          };
        };
        const selector = document.querySelector(
          '[data-testid="difficulty-selector"]',
        );
        const buttons = selector
          ? Array.from(selector.querySelectorAll('button[data-difficulty]'))
          : [];
        const pressed = buttons.filter(
          (button) => button.getAttribute('aria-pressed') === 'true',
        );
        const selectorRect = rect(selector);
        const canvas = document.querySelector(
          `[data-testid="${boardTestId}"] canvas`,
        );
        const overlay = document.querySelector('[data-testid="overlay"]');
        const root = document.documentElement;
        return {
          hash: window.location.hash,
          documentTitle: document.title,
          title: text(document.querySelector('[data-testid="overlay-title"]')),
          overlayTitle: text(
            document.querySelector('[data-testid="overlay-title"]'),
          ),
          overlayKicker: text(
            document.querySelector('[data-testid="overlay-kicker"]'),
          ),
          statusText: optionalText('[data-testid="status"]'),
          lives: optionalText('[data-testid="lives"]'),
          eyebrow: text(document.querySelector('.eyebrow')),
          hashRoute: window.location.hash.split('?')[0],
          scrollY: window.scrollY,
          overflow: root.scrollWidth - root.clientWidth,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          overlayVisible:
            overlay !== null &&
            !overlay.hasAttribute('hidden') &&
            getComputedStyle(overlay).display !== 'none',
          canvas: {
            width: canvas?.width ?? 0,
            height: canvas?.height ?? 0,
            clientWidth: canvas?.clientWidth ?? 0,
            clientHeight: canvas?.clientHeight ?? 0,
            rect: rect(canvas),
          },
          selectorCount: selector ? 1 : 0,
          selectorRole: selector?.getAttribute('role') ?? null,
          selectorRect,
          selectorVisible:
            selectorRect !== null &&
            selectorRect.top >= 0 &&
            selectorRect.bottom <= window.innerHeight + 0.5 &&
            selectorRect.x >= 0 &&
            selectorRect.x + selectorRect.width <= window.innerWidth + 0.5,
          labels: buttons.map((button) => ({
            difficulty: button.dataset.difficulty ?? null,
            text: text(button),
            pressed: button.getAttribute('aria-pressed'),
            height: rect(button)?.height ?? 0,
            disabled: button.disabled,
          })),
          pressedCount: pressed.length,
          pressedDifficulty: pressed[0]?.dataset.difficulty ?? null,
          rootPresent: document.querySelector(`[data-testid="${rootTestId}"]`) !== null,
          panelPresent:
            panelSelector === null ||
            document.querySelector(panelSelector) !== null,
        };
      },
      {
        rootTestId: game.rootTestId,
        boardTestId: game.boardTestId,
        panelSelector: game.panelSelector,
      },
    );

    const where = `${game.id} ${phase} ${viewport.name}`;
    if (errors.length > 0) {
      throw new Error(`${where} produced console/page errors: ${errors.join('; ')}`);
    }
    check(probe.rootPresent, `${where}: game root is missing.`);
    check(probe.panelPresent, `${where}: side panel is missing.`);
    check(
      probe.hash === entry.hash && probe.hashRoute === entry.route,
      `${where}: hash ${probe.hash} / route ${probe.hashRoute} does not match ` +
        `${entry.hash} / ${entry.route}.`,
    );
    check(
      probe.title === READY_TITLES[game.id] &&
        probe.overlayTitle === READY_TITLES[game.id],
      `${where}: overlay title is "${probe.title}", expected "${READY_TITLES[game.id]}".`,
    );
    check(
      probe.overlayKicker === 'READY',
      `${where}: overlay kicker is "${probe.overlayKicker}", expected "READY".`,
    );
    check(
      probe.eyebrow === EYEBROWS[game.id],
      `${where}: eyebrow "${probe.eyebrow}" != "${EYEBROWS[game.id]}".`,
    );
    check(
      probe.statusText === STATUS_TEXTS[game.id],
      `${where}: status ${JSON.stringify(probe.statusText)} != ` +
        `${JSON.stringify(STATUS_TEXTS[game.id])}.`,
    );
    check(
      probe.lives === LIVES_TEXTS[game.id],
      `${where}: lives ${JSON.stringify(probe.lives)} != ` +
        `${JSON.stringify(LIVES_TEXTS[game.id])}.`,
    );
    check(probe.overlayVisible, `${where}: READY overlay is not visible.`);
    check(
      probe.overflow <= 1,
      `${where}: overflows horizontally by ${probe.overflow}px.`,
    );
    check(
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
      `${where}: viewport is ${probe.viewport.width}x${probe.viewport.height}.`,
    );
    check(
      probe.canvas.width > 0 &&
        probe.canvas.height > 0 &&
        probe.canvas.clientWidth > 0 &&
        probe.canvas.clientHeight > 0,
      `${where}: board canvas has no visible backing store.`,
    );
    if (viewport.width === 1440 && game.id !== 'tetris') {
      check(
        probe.scrollY === 0,
        `${where}: desktop capture is not at scrollY 0 (${probe.scrollY}).`,
      );
    }

    if (phase === 'before') {
      check(
        probe.selectorCount === 0 &&
          probe.selectorRole === null &&
          probe.selectorRect === null &&
          probe.selectorVisible === false &&
          probe.labels.length === 0 &&
          probe.pressedCount === 0 &&
          probe.pressedDifficulty === null,
        `${where}: Before baseline unexpectedly renders a difficulty selector: ` +
          `${JSON.stringify({ selectorCount: probe.selectorCount, labels: probe.labels })}.`,
      );
    } else {
      check(
        probe.selectorCount === 1 && probe.selectorRole === 'group',
        `${where}: missing difficulty selector group.`,
      );
      check(
        JSON.stringify(
          probe.labels.map(({ difficulty, text, pressed }) => ({
            difficulty,
            text,
            pressed,
          })),
        ) === JSON.stringify(DIFFICULTY_SELECTOR_CONTRACT),
        `${where}: difficulty selector labels do not match the contract: ` +
          `${JSON.stringify(probe.labels)}.`,
      );
      check(
        probe.labels.every(
          (label) =>
            label.disabled === false && label.height >= MIN_TOUCH_TARGET,
        ),
        `${where}: difficulty buttons must be enabled and at least ` +
          `${MIN_TOUCH_TARGET}px high: ${JSON.stringify(probe.labels)}.`,
      );
      check(
        probe.pressedCount === 1 && probe.pressedDifficulty === 'normal',
        `${where}: expected only normal pressed, got ${probe.pressedCount} ` +
          `(${probe.pressedDifficulty}).`,
      );
      check(
        probe.selectorVisible,
        `${where}: difficulty selector is outside the viewport: ` +
          `${JSON.stringify(probe.selectorRect)}.`,
      );
    }

    await captureScreenshot(page, entry.file.split('/').pop(), {
      engine: 'chromium',
      outputDir: EVIDENCE_DIR,
      fullPage: false,
      colorScheme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, entry.file));
    const size = pngSize(bytes);
    check(
      size.width === entry.width && size.height === entry.height,
      `${where}: PNG is ${String(size.width)}x${String(size.height)}, ` +
        `expected ${String(entry.width)}x${String(entry.height)}.`,
    );
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    console.log(
      `captured ${entry.file} (${String(bytes.length)} B, ${sha256})`,
    );
    return {
      phase,
      game: game.id,
      viewport: viewport.name,
      target: entry.target,
      file: entry.file,
      width: size.width,
      height: size.height,
      sha256,
      bytes: bytes.length,
      route: probe.hashRoute,
      hash: probe.hash,
      state: SCENARIO_CONTRACT.state,
      title: probe.title,
      overlayTitle: probe.overlayTitle,
      overlayKicker: probe.overlayKicker,
      statusText: probe.statusText,
      lives: probe.lives,
      eyebrow: probe.eyebrow,
      scrollY: probe.scrollY,
      overflow: probe.overflow,
      selectorCount: probe.selectorCount,
      selectorRole: probe.selectorRole,
      selectorRect: probe.selectorRect,
      selectorVisible: probe.selectorVisible,
      labels: probe.labels,
      pressedCount: probe.pressedCount,
      pressedDifficulty: probe.pressedDifficulty,
      canvas: probe.canvas,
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
    const records = [];
    for (const game of GAME_CONFIG) {
      for (const viewport of SCENARIO_VIEWPORTS) {
        records.push(
          await captureGame(browser, viewport, origin, phase, game),
        );
      }
    }
    return records;
  } catch (error) {
    if (server.exitCode !== null) {
      throw new Error(
        `${phase} preview exited early: ${error instanceof Error ? error.message : String(error)}` +
          (server.stderrText().trim() === ''
            ? ''
            : `\n${server.stderrText()}`),
      );
    }
    throw error;
  } finally {
    await stopPreview(server);
  }
}

function reportEnvironment() {
  return {
    source: process.env.CAPTURE_CONTAINER === '1' ? 'container' : 'host',
    target: process.env.CAPTURE_TARGET ?? 'desktop',
    dpr: process.env.CAPTURE_TARGET_DPR ?? '1',
    platform: process.env.CAPTURE_PLATFORM ?? 'unavailable',
    imageTag: process.env.CAPTURE_IMAGE_TAG ?? 'unavailable',
    imageDigest: process.env.CAPTURE_IMAGE_DIGEST ?? 'unavailable',
  };
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforePin = prepareRoot(beforeRoot, 'before');
const afterPin = prepareRoot(afterRoot, 'after');

buildTree(beforeRoot, `before (${BEFORE_COMMIT.slice(0, 8)} baseline)`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)} final product tree)`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

mkdirSync(resolve(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  const after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  check(
    before.length + after.length === EVIDENCE_MATRIX.length,
    `captured ${before.length + after.length} entries, expected ${EVIDENCE_MATRIX.length}.`,
  );

  const report = {
    script: SCRIPT_NAME,
    issue: PLAN_1271_ISSUE,
    subtask: PLAN_1271_SUBTASK,
    title: REPORT_TITLE,
    beforeCommit: beforePin,
    afterCommit: afterPin,
    scenario: {
      ...SCENARIO_CONTRACT,
      viewports: SCENARIO_VIEWPORTS,
      routes: SCENARIO_ROUTES,
      hashes: SCENARIO_HASHES,
    },
    environment: reportEnvironment(),
    captures: [...before, ...after],
  };
  const parsed = parseCaptureReport(report, {
    source: `${EVIDENCE_DIR}/${REPORT_NAME}`,
  });
  const actualHashes = Object.fromEntries(
    report.captures.map((capture) => [capture.file, capture.sha256]),
  );
  assertEvidenceSha256Manifest(parsed, actualHashes, {
    source: `${EVIDENCE_DIR}/${REPORT_NAME}`,
  });
  const reportPath = resolve(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME);
  const tempPath = `${reportPath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(tempPath, reportPath);
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
