#!/usr/bin/env node
/**
 * Before / After closure evidence for Issue #1317 t2.
 *
 * The same three scenarios are captured from two pinned product trees:
 *
 *   before: the closure starting main `c304abcd` (no `src/share/best-scores.ts`,
 *           no records page local best-scores section, no Breakout new-record
 *           settlement);
 *   after:  the current main product commit `1415818d` with per-difficulty best
 *           scores in all four games, the records page「本机最高分」section and
 *           the Breakout「新纪录！」settlement copy. This subtask does not edit
 *           product source, so later evidence / docs / test commits keep the
 *           same product tree.
 *
 * Both trees are extracted from git archive on the host into `.plan/` before
 * the fixed capture container runs, because a linked worktree's `.git` file
 * points at git data outside the container mount:
 *
 *   mkdir -p .plan/plan-1317-before .plan/plan-1317-after
 *   git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1317-before
 *   git archive 1415818d091656f88d57fb6f01f36e585aae7b3e | tar -x -C .plan/plan-1317-after
 *   npm run screenshots:container -- evidence/plan-1317/capture.mjs
 *
 * Both trees are checked against their committed product-tree manifests and
 * phase source markers before either Vite build starts. The script captures
 * 24 PNGs per run:
 *
 *   - four games (Snake, Tetris, 2048, Breakout) READY scenes with the hard
 *     difficulty selected and seeded per-difficulty best scores;
 *   - the `#/records` page's「本机最高分」section with two seeded report cards;
 *   - the Breakout「新纪录！」game-over settlement (one life, one brick broken,
 *     score 10, a lower hard-tier record 5 seeded before the run).
 *
 * All captures use dark theme, reduced motion, locale zh-CN, timezone UTC, DPR
 * 1, viewport 1440x1000 and 320x640. Every PNG and the report are published
 * only after all captures and their assertions passed.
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
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertPhaseMarkers,
  assertProductTrees,
  computeProductTreeDigest,
} from './provenance.mjs';
import { createProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1317/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1317';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1317-captures';
const DEFAULT_PREVIEW_PORT = 4600;
const BEFORE_ROOT = '.plan/plan-1317-before';
const AFTER_ROOT = '.plan/plan-1317-after';
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const DIFFICULTY = 'hard';
const MIN_TOUCH_TARGET = 44;
const HISTORY_KEY = 'playground:v1:report.history';
const GAME_IDS = Object.freeze(['snake', 'tetris', '2048', 'breakout']);
const DIFFICULTY_TIERS = Object.freeze(['easy', 'normal', 'hard']);
const DIFFICULTY_LABELS = Object.freeze({
  easy: '简单',
  normal: '普通',
  hard: '困难',
});
const GAME_TITLES = Object.freeze({
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
});
const ACTION_TEST_IDS = Object.freeze([
  'save-export',
  'save-import',
  'records-clear',
  'enter-achievements',
  'records-home',
]);

const VIEWPORTS = Object.freeze([
  {
    name: '1440x1000',
    width: 1440,
    height: 1000,
    fullPage: false,
  },
  {
    name: '320x640',
    width: 320,
    height: 640,
    fullPage: true,
  },
]);

const GAMES = Object.freeze([
  {
    id: 'snake',
    hash: '#/games/snake?debug=1&seed=135',
    expectedTitle: '贪食蛇 · Playground Arcade',
    readyTitle: '吃掉果实，别撞墙',
    readyStatus: null,
    expectedH1: '贪食蛇 Snake',
    rootTestId: 'snake-game',
    boardTestId: 'snake-board',
    hudSelector: '.snake-hud',
    statSelector: '.snake-stat',
    desktopFullPage: false,
  },
  {
    id: 'tetris',
    hash: '#/games/tetris?debug=1&seed=135',
    expectedTitle: '俄罗斯方块 · Playground Arcade',
    readyTitle: '堆出你的最高分',
    readyStatus: '待开始',
    expectedH1: '俄罗斯方块 Tetris',
    rootTestId: 'tetris-game',
    boardTestId: 'tetris-board',
    hudSelector: '.tetris-hud',
    statSelector: '.tetris-stat',
    desktopFullPage: true,
  },
  {
    id: '2048',
    hash: '#/games/2048?debug=1&seed=135',
    expectedTitle: '2048 · Playground Arcade',
    readyTitle: '合并出 2048',
    readyStatus: '准备开始',
    expectedH1: '2048 Twenty Forty-Eight',
    rootTestId: '2048-game',
    boardTestId: '2048-board',
    hudSelector: '.game-2048-hud',
    statSelector: '.game-2048-stat',
    desktopFullPage: false,
  },
  {
    id: 'breakout',
    hash: '#/games/breakout?debug=1&seed=135',
    expectedTitle: '打砖块 · Playground Arcade',
    readyTitle: '击碎整面砖墙',
    readyStatus: '待开始',
    expectedH1: '打砖块 Breakout',
    rootTestId: 'breakout-game',
    boardTestId: 'breakout-board',
    hudSelector: '.breakout-hud',
    statSelector: '.breakout-stat',
    desktopFullPage: false,
  },
]);

const SEEDED_DIFFICULTY = Object.freeze({
  'playground:v1:snake.difficulty': DIFFICULTY,
  'playground:v1:tetris.difficulty': DIFFICULTY,
  'playground:v1:2048.difficulty': DIFFICULTY,
  'playground:v1:breakout.difficulty': DIFFICULTY,
});

/**
 * Seeded best scores. The normal tier keeps both legacy keys in play: snake's
 * legacy 90 loses to its new 120, while 2048's legacy 65536 wins over its new
 * 4096, so the captures show the legacy fallback and `max(old, new)` max rule
 * in both directions. The hard keys differ from easy / normal so a wrong-tier
 * read cannot silently match the expected value.
 */
const SEEDED_BEST_SCORES = Object.freeze({
  'playground:v1:snake.best.easy': '12',
  'playground:v1:snake.best.normal': '120',
  'playground:v1:snake.best.hard': '2048',
  'playground:v1:snake.highscore': '90',
  'playground:v1:tetris.best.easy': '640',
  'playground:v1:tetris.best.normal': '1280',
  'playground:v1:tetris.best.hard': '2560',
  'playground:v1:2048.best.easy': '512',
  'playground:v1:2048.best.normal': '4096',
  'playground:v1:2048.best.hard': '8192',
  'playground:v1:2048.best': '65536',
  'playground:v1:breakout.best.easy': '100',
  'playground:v1:breakout.best.normal': '250',
  'playground:v1:breakout.best.hard': '500',
});

const GAME_SEEDED_STORAGE = Object.freeze({
  ...SEEDED_DIFFICULTY,
  ...SEEDED_BEST_SCORES,
});

/** Two valid report cards, newest first, identical in Before and After. */
const SEEDED_HISTORY = Object.freeze({
  version: 1,
  entries: [
    {
      at: 1_800_000_000_000,
      card: {
        gameId: 'snake',
        gameTitle: '贪食蛇',
        result: 'won',
        primaryNumber: 42,
        secondaryNumbers: [12.5, 3],
        timeLabel: '2026-12-05 21:30',
        accent: '#22d3ee',
      },
    },
    {
      at: 1_799_000_000_000,
      card: {
        gameId: 'tetris',
        gameTitle: '俄罗斯方块',
        result: 'ended',
        primaryNumber: 1280,
        secondaryNumbers: [8],
        timeLabel: '2026-12-04 19:05',
        accent: '#f0abfc',
      },
    },
  ],
});

const RECORDS_SEEDED_STORAGE = Object.freeze({
  [HISTORY_KEY]: JSON.stringify(SEEDED_HISTORY),
  ...SEEDED_BEST_SCORES,
});

/**
 * Expected READY `[data-testid="best"]` value per phase and game. `null` means
 * the phase has no best-score HUD at all (Before Tetris and Before Breakout).
 */
const EXPECTED_GAME_BEST_SCORES = Object.freeze({
  before: Object.freeze({
    snake: '90',
    tetris: null,
    '2048': '65536',
    breakout: null,
  }),
  after: Object.freeze({
    snake: '2048',
    tetris: '2560',
    '2048': '8192',
    breakout: '500',
  }),
});

const EXPECTED_RECORDS_BEST_SCORES = Object.freeze({
  snake: Object.freeze({ easy: '12', normal: '120', hard: '2048' }),
  tetris: Object.freeze({ easy: '640', normal: '1280', hard: '2560' }),
  '2048': Object.freeze({ easy: '512', normal: '65536', hard: '8192' }),
  breakout: Object.freeze({ easy: '100', normal: '250', hard: '500' }),
});

const BREAKOUT_RECORD_HASH =
  '#/games/breakout?debug=1&seed=99&lives=1&bricks=0,0;0,1&ball=44,130,0,-600';
const BREAKOUT_RECORD_STORAGE = Object.freeze({
  'playground:v1:breakout.difficulty': DIFFICULTY,
  'playground:v1:breakout.best.easy': '120',
  'playground:v1:breakout.best.normal': '250',
  'playground:v1:breakout.best.hard': '5',
});
const BREAKOUT_RECORD_EXPECTED = Object.freeze({
  before: Object.freeze({
    overlayTitle: '生命用完了',
    overlayBody: '按 R 或点击按钮，再来一局。',
    best: null,
    hardBest: '5',
  }),
  after: Object.freeze({
    overlayTitle: '新纪录！',
    overlayBody: '这局刷新了你的最高分。',
    best: '10',
    hardBest: '10',
  }),
});
const BREAKOUT_RECORD_INITIAL_LIVES = 1;
const BREAKOUT_RECORD_INITIAL_BRICKS = 2;
const BREAKOUT_RECORD_EXPECTED_SCORE = 10;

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

/** Validate one prepared tree against its pinned manifest and markers. */
function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_PRODUCT_COMMIT : AFTER_PRODUCT_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const expectedCount = phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  check(
    existsSync(join(root, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract ` +
      `"git archive ${commit} | tar -x -C ${displayRoot(root)}" on the host first.`,
  );
  const actual = computeProductTreeDigest(root);
  assertProductTrees({
    beforeRoot: phase === 'before' ? root : resolve(REPO_ROOT, BEFORE_ROOT),
    afterRoot: phase === 'after' ? root : resolve(REPO_ROOT, AFTER_ROOT),
    beforeActual: phase === 'before' ? actual : undefined,
    afterActual: phase === 'after' ? actual : undefined,
  });
  check(
    actual.sha256 === expectedTree,
    `${phase}: ${displayRoot(root)} product tree digest ${actual.sha256} != expected ${expectedTree}.`,
  );
  check(
    Object.keys(actual.files).length === expectedCount,
    `${phase}: ${displayRoot(root)} has ${Object.keys(actual.files).length} product files, expected ${expectedCount}.`,
  );
  assertPhaseMarkers(root, phase);
  const manifest = createProductTreeManifest(root, commit, { actual });
  return {
    commit,
    sha256: manifest.productTreeSha256,
    fileCount: manifest.fileCount,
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

function rectsOverlap(left, right) {
  if (left === null || right === null) {
    return false;
  }
  const overlapX =
    Math.min(left.x + left.width, right.x + right.width) -
    Math.max(left.x, right.x);
  const overlapY =
    Math.min(left.y + left.height, right.y + right.height) -
    Math.max(left.y, right.y);
  return overlapX > 0.5 && overlapY > 0.5;
}

function insideViewport(box, viewport) {
  return (
    box !== null &&
    box.x >= -0.5 &&
    box.y >= -0.5 &&
    box.x + box.width <= viewport.width + 0.5 &&
    box.y + box.height <= viewport.height + 0.5
  );
}

function insideRect(inner, outer) {
  return (
    inner !== null &&
    outer !== null &&
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  );
}

function sortedEntries(record) {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

async function seedStorage(context, storage) {
  await context.addInitScript(
    ({ entries }) => {
      for (const [key, value] of entries) {
        window.localStorage.setItem(key, value);
      }
    },
    { entries: sortedEntries(storage) },
  );
}

function sameEntries(left, right) {
  return (
    JSON.stringify(sortedEntries(left)) === JSON.stringify(sortedEntries(right))
  );
}

async function captureGameShot(browser, game, viewport, origin, phase) {
  const expectedBest = EXPECTED_GAME_BEST_SCORES[phase][game.id];
  const fullPage = viewport.name === '320x640' || game.desktopFullPage;
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    await seedStorage(context, GAME_SEEDED_STORAGE);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}/${game.hash}`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`[data-testid="${game.rootTestId}"]`);
    await page.waitForSelector(`[data-testid="${game.boardTestId}"] canvas`);
    await page.waitForFunction(
      ({ rootTestId, readyStatus, readyTitle }) => {
        const root = document.querySelector(`[data-testid="${rootTestId}"]`);
        if (root?.getAttribute('data-status') !== 'ready') {
          return false;
        }
        if (readyStatus !== null) {
          const status = document
            .querySelector('[data-testid="status"]')
            ?.textContent?.replace(/\s+/g, ' ')
            .trim();
          if (status !== readyStatus) {
            return false;
          }
        }
        return (
          document
            .querySelector('[data-testid="overlay-title"]')
            ?.textContent?.replace(/\s+/g, ' ')
            .trim() === readyTitle
        );
      },
      {
        rootTestId: game.rootTestId,
        readyStatus: game.readyStatus,
        readyTitle: game.readyTitle,
      },
    );
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({
        rootTestId,
        boardTestId,
        hudSelector,
        statSelector,
        fullPage,
        expectedBestValue,
        difficultyLabels,
        seededStorage,
      }) => {
        const text = (element) =>
          (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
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
            right: box.right,
            bottom: box.bottom,
          };
        };
        const isVisible = (element) => {
          if (!(element instanceof HTMLElement)) {
            return false;
          }
          const style = window.getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return (
            element.getClientRects().length > 0 &&
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            box.width > 0 &&
            box.height > 0
          );
        };
        const root = document.documentElement;
        const imageWidth = root.clientWidth;
        const imageHeight = fullPage ? root.scrollHeight : window.innerHeight;
        const inFrame = (box) =>
          box !== null &&
          box.x >= -0.5 &&
          box.y >= -0.5 &&
          box.x + box.width <= imageWidth + 0.5 &&
          box.y + box.height <= imageHeight + 0.5;
        const gameElement = document.querySelector(
          `[data-testid="${rootTestId}"]`,
        );
        const selector = document.querySelector(
          '[data-testid="difficulty-selector"]',
        );
        const selectorBox = rect(selector);
        const buttons = selector
          ? Array.from(selector.querySelectorAll('button[data-difficulty]')).map(
              (button) => ({
                difficulty: button.dataset.difficulty ?? '',
                text: text(button),
                pressed: button.getAttribute('aria-pressed') === 'true',
                disabled: button.hasAttribute('disabled'),
                height: rect(button)?.height ?? 0,
                box: rect(button),
              }),
            )
          : [];
        const pressed = buttons.filter((button) => button.pressed);
        const bestElement = document.querySelector('[data-testid="best"]');
        const bestStat = bestElement?.closest(statSelector) ?? null;
        const bestHud = bestElement?.closest(hudSelector) ?? null;
        const bestBox = rect(bestElement);
        const bestLabel = text(bestStat?.querySelector('dt') ?? null);
        const best = {
          found: bestElement !== null,
          value: text(bestElement),
          expected: expectedBestValue,
          visible: isVisible(bestElement),
          box: bestBox,
          inFrame: isVisible(bestElement) && inFrame(bestBox),
          label: bestLabel,
          labelMatches: bestLabel === '最高分',
          inHud: bestElement !== null && bestHud !== null && bestHud.contains(bestElement),
        };
        const storage = {};
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && key.startsWith('playground:v1:')) {
            storage[key] = localStorage.getItem(key) ?? '';
          }
        }
        const seededKeys = Object.keys(seededStorage).sort();
        const seededValues = Object.fromEntries(
          seededKeys.map((key) => [key, storage[key] ?? null]),
        );
        const difficulty = {
          found: selector !== null,
          visible: isVisible(selector),
          box: selectorBox,
          inFrame: isVisible(selector) && inFrame(selectorBox),
          pressedDifficulty: pressed[0]?.difficulty ?? null,
          pressedCount: pressed.length,
          expectedLabels: difficultyLabels,
          buttons,
        };
        const bothSelectorAndBestVisible =
          best.found &&
          difficulty.visible &&
          difficulty.inFrame &&
          best.visible &&
          best.inFrame &&
          !(
            best.box !== null &&
            selectorBox !== null &&
            (Math.min(best.box.x + best.box.width, selectorBox.x + selectorBox.width) -
              Math.max(best.box.x, selectorBox.x) > 0.5 &&
              Math.min(best.box.y + best.box.height, selectorBox.y + selectorBox.height) -
                Math.max(best.box.y, selectorBox.y) > 0.5)
          );
        return {
          title: document.title,
          hash: window.location.hash,
          h1: text(document.querySelector('h1')),
          rootCount: document.querySelectorAll(
            `[data-testid="${rootTestId}"]`,
          ).length,
          canvasCount: document.querySelectorAll(
            `[data-testid="${boardTestId}"] canvas`,
          ).length,
          status: gameElement?.getAttribute('data-status') ?? '',
          statusText: text(document.querySelector('[data-testid="status"]')),
          overlayTitle: text(
            document.querySelector('[data-testid="overlay-title"]'),
          ),
          viewport: { width: window.innerWidth, height: window.innerHeight },
          documentWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
          documentHeight: root.scrollHeight,
          scrollY: window.scrollY,
          prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
          prefersReducedMotion: window.matchMedia(
            '(prefers-reduced-motion: reduce)',
          ).matches,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          difficulty,
          best,
          seededValues,
          seededStorage: { ...seededStorage },
          storage,
          otherStorageKeys: Object.keys(storage)
            .filter((key) => !seededKeys.includes(key))
            .sort(),
          bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
          bothSelectorAndBestVisible,
        };
      },
      {
        rootTestId: game.rootTestId,
        boardTestId: game.boardTestId,
        hudSelector: game.hudSelector,
        statSelector: game.statSelector,
        fullPage,
        expectedBestValue: expectedBest,
        difficultyLabels: DIFFICULTY_LABELS,
        seededStorage: GAME_SEEDED_STORAGE,
      },
    );

    const label = `${phase} ${game.id} ${viewport.name}`;
    const assertions = [];
    const assert = (name, condition, detail) => {
      check(condition, `${label}: ${name} failed${detail ? ` (${detail})` : ''}`);
      assertions.push(name);
    };

    assert(
      'no-console-or-page-errors',
      errors.length === 0,
      errors.join('; '),
    );
    assert('game-route', probe.hash === game.hash);
    assert('game-title', probe.title === game.expectedTitle, probe.title);
    assert('game-h1', probe.h1 === game.expectedH1, probe.h1);
    assert('game-root-mounted', probe.rootCount === 1);
    assert('canvas-mounted', probe.canvasCount === 1);
    assert(
      'ready-state',
      probe.status === 'ready' &&
        (game.readyStatus === null || probe.statusText === game.readyStatus) &&
        probe.overlayTitle === game.readyTitle,
      `${probe.status} / ${probe.statusText} / ${probe.overlayTitle}`,
    );
    assert(
      'viewport-matches',
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
    );
    assert(
      'dark-reduced-motion',
      probe.prefersDark && probe.prefersReducedMotion,
    );
    assert('locale-timezone', probe.locale === LOCALE && probe.timezone === TIMEZONE);
    assert('scroll-at-top', probe.scrollY === 0);
    assert(
      'no-horizontal-scroll',
      probe.documentWidth === probe.clientWidth,
      `${probe.documentWidth} != ${probe.clientWidth}`,
    );
    assert('difficulty-selector-present', probe.difficulty.found && probe.difficulty.visible);
    assert(
      'difficulty-selector-three-tiers',
      probe.difficulty.buttons.length === 3 &&
        probe.difficulty.buttons.every(
          (button) =>
            button.text === DIFFICULTY_LABELS[button.difficulty] &&
            button.disabled === false,
        ),
      JSON.stringify(probe.difficulty.buttons),
    );
    assert(
      'difficulty-hard-selected',
      probe.difficulty.pressedDifficulty === DIFFICULTY &&
        probe.difficulty.pressedCount === 1,
    );
    assert(
      'difficulty-touch-targets-44',
      probe.difficulty.buttons.every(
        (button) => button.height >= MIN_TOUCH_TARGET,
      ),
    );
    assert(
      'difficulty-selector-in-frame',
      probe.difficulty.inFrame,
    );
    assert(
      'seeded-storage-preserved',
      sameEntries(probe.seededValues, probe.seededStorage),
      JSON.stringify(probe.seededValues),
    );
    if (expectedBest === null) {
      assert('best-hud-absent', !probe.best.found);
    } else {
      assert('best-hud-present', probe.best.found);
      assert(
        'best-hud-value',
        probe.best.value === expectedBest,
        `${probe.best.value} != ${expectedBest}`,
      );
      assert(
        'best-hud-label',
        probe.best.labelMatches && probe.best.label === '最高分',
      );
      assert('best-hud-in-frame', probe.best.visible && probe.best.inFrame);
      assert('best-hud-in-stat-and-hud', probe.best.inHud);
      assert('selector-and-best-in-frame', probe.bothSelectorAndBestVisible);
      assert(
        'selector-best-non-overlapping',
        !rectsOverlap(probe.best.box, probe.difficulty.box),
      );
    }

    const tempFile = `game-${phase}-${game.id}-${viewport.name}.png`;
    await captureScreenshot(page, tempFile, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, tempFile));
    const size = pngSize(bytes);
    if (fullPage) {
      assert(
        'png-full-page',
        size.width === viewport.width &&
          size.height >= viewport.height &&
          size.height === probe.documentHeight,
        `${size.width}x${size.height} vs document ${probe.documentWidth}x${probe.documentHeight}`,
      );
    } else {
      assert(
        'png-matches-viewport',
        size.width === viewport.width && size.height === viewport.height,
        `${size.width}x${size.height}`,
      );
    }

    return {
      record: {
        file: `${phase}-${game.id}-best-${viewport.name}.png`,
        phase,
        category: 'game-best',
        game: game.id,
        viewport: viewport.name,
        fullPage,
        deviceScaleFactor: 1,
        engine: 'chromium',
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        state: probe,
      },
      bytes,
    };
  } finally {
    await context.close();
  }
}

async function captureRecordsShot(browser, viewport, origin, phase) {
  const fullPage = false;
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    await seedStorage(context, RECORDS_SEEDED_STORAGE);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}/#/records`, { waitUntil: 'networkidle' });
    await page.getByTestId('records-page').waitFor({ state: 'visible' });
    await page.locator('h1').first().waitFor({ state: 'visible' });
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({
        historyKey,
        gameIds,
        difficulties,
        actionTestIds,
        expectedBestScores,
        seededHistoryText,
      }) => {
        const text = (element) =>
          (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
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
            right: box.right,
            bottom: box.bottom,
          };
        };
        const root = document.documentElement;
        const section = document.querySelector('[data-testid="records-best"]');
        const sectionBox = rect(section);
        const actionsContainer = document.querySelector('.records-page__actions');
        const recordsList = document.querySelector('[data-testid="records-list"]');
        const recordsEmpty = document.querySelector('[data-testid="records-empty"]');
        const recordsEntries = [
          ...document.querySelectorAll('[data-testid="records-entry"]'),
        ].map((entry) => ({
          gameId: entry.getAttribute('data-game-id'),
          href: entry.getAttribute('href'),
          text: text(entry),
        }));
        const actions = actionTestIds.map((testId) => {
          const element = document.querySelector(
            `[data-testid="${testId}"]`,
          );
          return {
            testId,
            found: element !== null,
            tag: element?.tagName ?? null,
            text: text(element),
            box: rect(element),
          };
        });
        const bestValues = [];
        for (const gameId of gameIds) {
          for (const difficulty of difficulties) {
            const testId = `records-best-${gameId}-${difficulty}`;
            const element = document.querySelector(
              `[data-testid="${testId}"]`,
            );
            const box = rect(element);
            const row = element?.closest('.records-page__best-row') ?? null;
            const game = element?.closest('.records-page__best-game') ?? null;
            const style =
              element instanceof HTMLElement
                ? window.getComputedStyle(element)
                : null;
            bestValues.push({
              gameId,
              difficulty,
              testId,
              found: element !== null,
              value: text(element),
              expected: expectedBestScores[gameId][difficulty],
              gameTitle: text(
                game?.querySelector('.records-page__best-game-title') ?? null,
              ),
              tierLabel: text(
                row?.querySelector('.records-page__best-tier') ?? null,
              ),
              visible:
                element instanceof HTMLElement &&
                element.getClientRects().length > 0 &&
                style !== null &&
                style.display !== 'none' &&
                style.visibility !== 'hidden' &&
                box !== null &&
                box.width > 0 &&
                box.height > 0,
              box,
            });
          }
        }
        const storage = {};
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && key.startsWith('playground:v1:')) {
            storage[key] = localStorage.getItem(key);
          }
        }
        const seededBestKeys = Object.keys(storage).filter(
          (key) =>
            key === 'playground:v1:snake.highscore' ||
            key === 'playground:v1:2048.best' ||
            /\.best\.(easy|normal|hard)$/.test(key),
        );
        return {
          title: document.title,
          h1Count: document.querySelectorAll('h1').length,
          h1: text(document.querySelector('h1')),
          recordsPageCount: document.querySelectorAll(
            '[data-testid="records-page"]',
          ).length,
          recordsEntryCount: recordsEntries.length,
          recordsEntries,
          recordsList: rect(recordsList),
          recordsEmptyCount: recordsEmpty === null ? 0 : 1,
          actionsContainer: rect(actionsContainer),
          actions,
          bestSectionCount: section === null ? 0 : 1,
          bestSection: sectionBox,
          bestTitle: text(
            section?.querySelector('.records-page__best-title') ?? null,
          ),
          bestNote: text(
            section?.querySelector('.records-page__best-note') ?? null,
          ),
          bestValues,
          bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
          hash: window.location.hash,
          scrollY: window.scrollY,
          scrollWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
          prefersReducedMotion: window.matchMedia(
            '(prefers-reduced-motion: reduce)',
          ).matches,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          historyValue: localStorage.getItem(historyKey),
          seededHistoryText,
          bestStorage: Object.fromEntries(
            seededBestKeys.map((key) => [key, storage[key] ?? null]),
          ),
          allStorage: storage,
        };
      },
      {
        historyKey: HISTORY_KEY,
        gameIds: GAME_IDS,
        difficulties: DIFFICULTY_TIERS,
        actionTestIds: ACTION_TEST_IDS,
        expectedBestScores: EXPECTED_RECORDS_BEST_SCORES,
        seededHistoryText: JSON.stringify(SEEDED_HISTORY),
      },
    );

    const label = `${phase} records ${viewport.name}`;
    const assertions = [];
    const assert = (name, condition, detail) => {
      check(condition, `${label}: ${name} failed${detail ? ` (${detail})` : ''}`);
      assertions.push(name);
    };

    assert(
      'no-console-or-page-errors',
      errors.length === 0,
      errors.join('; '),
    );
    assert('records-page-route', probe.hash === '#/records');
    assert('title', probe.title === '战绩册 · Playground Arcade');
    assert('single-h1', probe.h1Count === 1 && probe.h1 === '战绩册');
    assert('records-page-mounted', probe.recordsPageCount === 1);
    assert('two-seeded-records', probe.recordsEntryCount === 2);
    assert(
      'seeded-record-order',
      probe.recordsEntries[0]?.gameId === 'snake' &&
        probe.recordsEntries[1]?.gameId === 'tetris' &&
        probe.recordsEntries.every((entry) =>
          String(entry.href).startsWith('#/report/'),
        ),
    );
    assert(
      'records-list-or-empty-state',
      probe.recordsList !== null && probe.recordsEmptyCount === 0,
    );
    assert(
      'no-horizontal-scroll',
      probe.scrollWidth === probe.clientWidth,
      `${probe.scrollWidth} != ${probe.clientWidth}`,
    );
    assert('scroll-at-top', probe.scrollY === 0);
    assert(
      'viewport-matches',
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
    );
    assert(
      'dark-reduced-motion',
      probe.prefersDark && probe.prefersReducedMotion,
    );
    assert('locale-timezone', probe.locale === LOCALE && probe.timezone === TIMEZONE);
    assert(
      'storage-not-rewritten',
      probe.historyValue === probe.seededHistoryText &&
        sameEntries(probe.bestStorage, SEEDED_BEST_SCORES),
      JSON.stringify(probe.bestStorage),
    );
    assert(
      'action-controls-present',
      probe.actions.every(
        (action) =>
          action.found &&
          action.box !== null &&
          action.box.width > 0 &&
          action.box.height > 0 &&
          action.text.length > 0,
      ),
    );
    assert(
      'cta-touch-targets-44',
      probe.actions.every(
        (action) =>
          action.box !== null && action.box.height >= MIN_TOUCH_TARGET,
      ),
    );

    if (phase === 'before') {
      assert('best-section-absent', probe.bestSectionCount === 0);
      assert(
        'best-values-absent',
        probe.bestValues.every((value) => !value.found),
      );
      assert('best-copy-absent', !probe.bodyText.includes('本机最高分'));
    } else {
      assert('best-section-present', probe.bestSectionCount === 1);
      assert('best-section-title', probe.bestTitle === '本机最高分');
      assert(
        'best-values-12',
        probe.bestValues.length === 12 &&
          probe.bestValues.every((value) => value.found),
      );
      assert(
        'best-values-exact',
        probe.bestValues.every((value) => value.value === value.expected),
      );
      assert(
        'best-labels-readable',
        probe.bestValues.every(
          (value) =>
            value.gameTitle === GAME_TITLES[value.gameId] &&
            value.tierLabel === DIFFICULTY_LABELS[value.difficulty],
        ),
      );
      assert(
        'best-values-visible',
        probe.bestValues.every((value) => value.visible),
      );
      assert(
        'best-values-inside-section',
        probe.bestValues.every((value) =>
          insideRect(value.box, probe.bestSection),
        ),
      );
      assert(
        'best-values-non-overlapping',
        probe.bestValues.every((left, leftIndex) =>
          probe.bestValues
            .slice(leftIndex + 1)
            .every((right) => !rectsOverlap(left.box, right.box)),
        ),
      );
      assert(
        'best-section-not-overlapping-actions',
        probe.actions.every(
          (action) => !rectsOverlap(probe.bestSection, action.box),
        ) && !rectsOverlap(probe.bestSection, probe.actionsContainer),
      );
      assert(
        'best-section-not-overlapping-list',
        !rectsOverlap(probe.bestSection, probe.recordsList),
      );
      assert(
        'best-values-in-viewport',
        probe.bestValues.every((value) =>
          insideViewport(value.box, probe.viewport),
        ),
      );
      assert(
        'best-section-in-viewport',
        insideViewport(probe.bestSection, probe.viewport),
      );
      assert(
        'actions-in-viewport',
        probe.actions.every((action) =>
          insideViewport(action.box, probe.viewport),
        ),
      );
    }

    const tempFile = `records-${phase}-${viewport.name}.png`;
    await captureScreenshot(page, tempFile, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, tempFile));
    const size = pngSize(bytes);
    assert(
      'png-matches-viewport',
      size.width === viewport.width && size.height === viewport.height,
      `${size.width}x${size.height}`,
    );

    return {
      record: {
        file: `${phase}-records-${viewport.name}.png`,
        phase,
        category: 'records',
        game: 'records',
        viewport: viewport.name,
        fullPage,
        deviceScaleFactor: 1,
        engine: 'chromium',
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        state: probe,
      },
      bytes,
    };
  } finally {
    await context.close();
  }
}

async function captureBreakoutNewRecordShot(browser, viewport, origin, phase) {
  const expected = BREAKOUT_RECORD_EXPECTED[phase];
  const fullPage = viewport.name === '320x640';
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: SCHEME,
    reducedMotion: 'reduce',
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const errors = [];
  try {
    await seedStorage(context, BREAKOUT_RECORD_STORAGE);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}/${BREAKOUT_RECORD_HASH}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('[data-testid="breakout-board"] canvas');
    await page.waitForFunction(
      ({ title }) =>
        document
          .querySelector('[data-testid="breakout-game"]')
          ?.getAttribute('data-status') === 'gameover' &&
        document
          .querySelector('[data-testid="overlay-title"]')
          ?.textContent?.replace(/\s+/g, ' ')
          .trim() === title,
      { title: expected.overlayTitle },
      { timeout: 20_000 },
    );
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({
        fullPage,
        difficultyLabels,
        seededStorage,
      }) => {
        const text = (element) =>
          (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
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
            right: box.right,
            bottom: box.bottom,
          };
        };
        const isVisible = (element) => {
          if (!(element instanceof HTMLElement)) {
            return false;
          }
          const style = window.getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return (
            element.getClientRects().length > 0 &&
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            box.width > 0 &&
            box.height > 0
          );
        };
        const root = document.documentElement;
        const imageWidth = root.clientWidth;
        const imageHeight = fullPage ? root.scrollHeight : window.innerHeight;
        const inFrame = (box) =>
          box !== null &&
          box.x >= -0.5 &&
          box.y >= -0.5 &&
          box.x + box.width <= imageWidth + 0.5 &&
          box.y + box.height <= imageHeight + 0.5;
        const gameRoot = document.querySelector(
          '[data-testid="breakout-game"]',
        );
        const selector = document.querySelector(
          '[data-testid="difficulty-selector"]',
        );
        const selectorBox = rect(selector);
        const buttons = selector
          ? Array.from(selector.querySelectorAll('button[data-difficulty]')).map(
              (button) => ({
                difficulty: button.dataset.difficulty ?? '',
                text: text(button),
                pressed: button.getAttribute('aria-pressed') === 'true',
                height: rect(button)?.height ?? 0,
                box: rect(button),
              }),
            )
          : [];
        const pressed = buttons.filter((button) => button.pressed);
        const bestElement = document.querySelector('[data-testid="best"]');
        const bestStat = bestElement?.closest('.breakout-stat') ?? null;
        const bestHud = bestElement?.closest('.breakout-hud') ?? null;
        const bestBox = rect(bestElement);
        const bestLabel = text(bestStat?.querySelector('dt') ?? null);
        const best = {
          found: bestElement !== null,
          value: text(bestElement),
          visible: isVisible(bestElement),
          box: bestBox,
          inFrame: isVisible(bestElement) && inFrame(bestBox),
          label: bestLabel,
          labelMatches: bestLabel === '最高分',
          inHud: bestElement !== null && bestHud !== null && bestHud.contains(bestElement),
        };
        const storage = {};
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && key.startsWith('playground:v1:')) {
            storage[key] = localStorage.getItem(key) ?? '';
          }
        }
        const seededKeys = Object.keys(seededStorage).sort();
        const seededValues = Object.fromEntries(
          seededKeys.map((key) => [key, storage[key] ?? null]),
        );
        const difficulty = {
          found: selector !== null,
          visible: isVisible(selector),
          box: selectorBox,
          inFrame: isVisible(selector) && inFrame(selectorBox),
          pressedDifficulty: pressed[0]?.difficulty ?? null,
          pressedCount: pressed.length,
          expectedLabels: difficultyLabels,
          buttons,
        };
        const debugApi = window.__playground;
        const debugState =
          debugApi?.gameId === 'breakout' && debugApi.getState
            ? debugApi.getState()
            : null;
        return {
          title: document.title,
          hash: window.location.hash,
          h1: text(document.querySelector('h1')),
          rootCount: document.querySelectorAll(
            '[data-testid="breakout-game"]',
          ).length,
          canvasCount: document.querySelectorAll(
            '[data-testid="breakout-board"] canvas',
          ).length,
          status: gameRoot?.getAttribute('data-status') ?? '',
          overlayKicker: text(
            document.querySelector('[data-testid="overlay-kicker"]'),
          ),
          overlayTitle: text(
            document.querySelector('[data-testid="overlay-title"]'),
          ),
          overlayBody: text(
            document.querySelector('[data-testid="overlay-body"]'),
          ),
          overlayScore: text(
            document.querySelector('[data-testid="overlay-score"]'),
          ),
          score: text(document.querySelector('[data-testid="score"]')),
          lives: text(document.querySelector('[data-testid="lives"]')),
          bricksLeft: text(document.querySelector('[data-testid="bricks-left"]')),
          best,
          difficulty,
          debug:
            debugState === null
              ? null
              : {
                  status: debugState.status,
                  score: debugState.score,
                  lives: debugState.lives,
                  level: debugState.level,
                  bricksLength: debugState.bricks.length,
                  seed: debugState.seed,
                },
          seededValues,
          seededStorage: { ...seededStorage },
          storage,
          otherStorageKeys: Object.keys(storage)
            .filter((key) => !seededKeys.includes(key))
            .sort(),
          viewport: { width: window.innerWidth, height: window.innerHeight },
          documentWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
          documentHeight: root.scrollHeight,
          scrollY: window.scrollY,
          prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
          prefersReducedMotion: window.matchMedia(
            '(prefers-reduced-motion: reduce)',
          ).matches,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
        };
      },
      {
        fullPage,
        difficultyLabels: DIFFICULTY_LABELS,
        seededStorage: BREAKOUT_RECORD_STORAGE,
      },
    );

    const label = `${phase} breakout new-record ${viewport.name}`;
    const assertions = [];
    const assert = (name, condition, detail) => {
      check(condition, `${label}: ${name} failed${detail ? ` (${detail})` : ''}`);
      assertions.push(name);
    };

    assert(
      'no-console-or-page-errors',
      errors.length === 0,
      errors.join('; '),
    );
    assert('game-route', probe.hash === BREAKOUT_RECORD_HASH);
    assert('game-title', probe.title === '打砖块 · Playground Arcade');
    assert('game-h1', probe.h1 === '打砖块 Breakout');
    assert('game-root-mounted', probe.rootCount === 1);
    assert('canvas-mounted', probe.canvasCount === 1);
    assert(
      'gameover-state',
      probe.status === 'gameover' && probe.debug?.status === 'gameover',
    );
    assert('gameover-kicker', probe.overlayKicker === 'GAME OVER');
    assert(
      'gameover-title',
      probe.overlayTitle === expected.overlayTitle,
      `${probe.overlayTitle} != ${expected.overlayTitle}`,
    );
    assert(
      'gameover-body',
      probe.overlayBody === expected.overlayBody,
      `${probe.overlayBody} != ${expected.overlayBody}`,
    );
    assert(
      'overlay-score',
      probe.overlayScore === '本局 10 分 · 到达第 1 关',
      probe.overlayScore,
    );
    assert(
      'score-positive',
      probe.score === String(BREAKOUT_RECORD_EXPECTED_SCORE) &&
        probe.debug?.score === BREAKOUT_RECORD_EXPECTED_SCORE,
    );
    assert(
      'bricks-broken',
      probe.bricksLeft === String(BREAKOUT_RECORD_INITIAL_BRICKS - 1) &&
        probe.debug?.bricksLength ===
          BREAKOUT_RECORD_INITIAL_BRICKS - 1,
    );
    assert(
      'lives-exhausted',
      probe.lives === '0' && probe.debug?.lives === 0,
    );
    assert('debug-seed', probe.debug?.seed === 99);
    assert(
      'viewport-matches',
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
    );
    assert(
      'dark-reduced-motion',
      probe.prefersDark && probe.prefersReducedMotion,
    );
    assert('locale-timezone', probe.locale === LOCALE && probe.timezone === TIMEZONE);
    assert('scroll-at-top', probe.scrollY === 0);
    assert(
      'no-horizontal-scroll',
      probe.documentWidth === probe.clientWidth,
      `${probe.documentWidth} != ${probe.clientWidth}`,
    );
    assert('difficulty-selector-present', probe.difficulty.found && probe.difficulty.visible);
    assert(
      'difficulty-selector-three-tiers',
      probe.difficulty.buttons.length === 3 &&
        probe.difficulty.buttons.every(
          (button) => button.text === DIFFICULTY_LABELS[button.difficulty],
        ),
    );
    assert(
      'difficulty-hard-selected',
      probe.difficulty.pressedDifficulty === DIFFICULTY &&
        probe.difficulty.pressedCount === 1,
    );
    assert(
      'difficulty-touch-targets-44',
      probe.difficulty.buttons.every(
        (button) => button.height >= MIN_TOUCH_TARGET,
      ),
    );
    assert('difficulty-selector-in-frame', probe.difficulty.inFrame);

    if (expected.best === null) {
      assert('best-hud-absent', !probe.best.found);
      assert(
        'best-copy-absent',
        !probe.bodyText.includes('最高分') && !probe.bodyText.includes('新纪录'),
      );
      assert(
        'storage-not-rewritten',
        sameEntries(probe.seededValues, BREAKOUT_RECORD_STORAGE),
        JSON.stringify(probe.seededValues),
      );
    } else {
      assert('best-hud-present', probe.best.found);
      assert(
        'best-hud-value',
        probe.best.value === expected.best,
        `${probe.best.value} != ${expected.best}`,
      );
      assert(
        'best-hud-label',
        probe.best.labelMatches && probe.best.label === '最高分',
      );
      assert('best-hud-in-frame', probe.best.visible && probe.best.inFrame);
      assert('best-hud-in-stat-and-hud', probe.best.inHud);
      assert(
        'selector-and-best-in-frame',
        probe.best.inFrame && probe.difficulty.inFrame,
      );
      assert(
        'selector-best-non-overlapping',
        !rectsOverlap(probe.best.box, probe.difficulty.box),
      );
      assert(
        'storage-best-updated',
        probe.seededValues['playground:v1:breakout.best.hard'] ===
          expected.hardBest &&
          probe.seededValues['playground:v1:breakout.best.easy'] === '120' &&
          probe.seededValues['playground:v1:breakout.best.normal'] === '250',
        JSON.stringify(probe.seededValues),
      );
      assert(
        'storage-preserves-difficulty',
        probe.seededValues['playground:v1:breakout.difficulty'] === DIFFICULTY,
      );
    }

    const tempFile = `record-${phase}-${viewport.name}.png`;
    await captureScreenshot(page, tempFile, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, tempFile));
    const size = pngSize(bytes);
    if (fullPage) {
      assert(
        'png-full-page',
        size.width === viewport.width &&
          size.height >= viewport.height &&
          size.height === probe.documentHeight,
        `${size.width}x${size.height} vs document ${probe.documentWidth}x${probe.documentHeight}`,
      );
    } else {
      assert(
        'png-matches-viewport',
        size.width === viewport.width && size.height === viewport.height,
        `${size.width}x${size.height}`,
      );
    }

    return {
      record: {
        file: `${phase}-breakout-new-record-${viewport.name}.png`,
        phase,
        category: 'breakout-new-record',
        game: 'breakout',
        viewport: viewport.name,
        fullPage,
        deviceScaleFactor: 1,
        engine: 'chromium',
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        state: probe,
      },
      bytes,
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
    for (const game of GAMES) {
      for (const viewport of VIEWPORTS) {
        captures.push(
          await captureGameShot(browser, game, viewport, origin, phase),
        );
      }
    }
    for (const viewport of VIEWPORTS) {
      captures.push(
        await captureRecordsShot(browser, viewport, origin, phase),
      );
    }
    for (const viewport of VIEWPORTS) {
      captures.push(
        await captureBreakoutNewRecordShot(browser, viewport, origin, phase),
      );
    }
    return captures;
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

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');

buildTree(beforeRoot, `before (${BEFORE_PRODUCT_SHORT})`);
buildTree(afterRoot, `after (${AFTER_PRODUCT_SHORT})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

mkdirSync(resolve(REPO_ROOT, TEMP_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  const after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const captures = [...before, ...after];
  const report = {
    script: SCRIPT_NAME,
    issue: 1317,
    subtask: 't2',
    title: 'Issue #1317 closure Before / After evidence',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_PRODUCT_COMMIT,
    baselineShort: BEFORE_PRODUCT_SHORT,
    afterCommit: AFTER_PRODUCT_COMMIT,
    afterShort: AFTER_PRODUCT_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
      productTreeRoots: PRODUCT_TREE_ROOTS,
    },
    afterBuildTree: {
      root: AFTER_ROOT,
      productTreeSha256: computeProductTreeDigest(afterRoot).sha256,
      fileCount: AFTER_FILE_COUNT,
    },
    scenario: {
      games: {
        routes: GAMES.map((game) => ({ game: game.id, hash: game.hash })),
        state: 'READY',
        difficulty: DIFFICULTY,
        seededDifficulty: SEEDED_DIFFICULTY,
        seededBestScores: SEEDED_BEST_SCORES,
        expectedBestScores: EXPECTED_GAME_BEST_SCORES,
      },
      records: {
        page: '#/records',
        seededHistoryKey: HISTORY_KEY,
        seededRecords: SEEDED_HISTORY.entries,
        seededBestScores: SEEDED_BEST_SCORES,
        expectedBestScores: EXPECTED_RECORDS_BEST_SCORES,
      },
      breakoutNewRecord: {
        hash: BREAKOUT_RECORD_HASH,
        initialLives: BREAKOUT_RECORD_INITIAL_LIVES,
        initialBricks: BREAKOUT_RECORD_INITIAL_BRICKS,
        expectedScore: BREAKOUT_RECORD_EXPECTED_SCORE,
        difficulty: DIFFICULTY,
        seededBestScores: BREAKOUT_RECORD_STORAGE,
        expected: BREAKOUT_RECORD_EXPECTED,
      },
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      viewports: VIEWPORTS,
      recordsViewports: VIEWPORTS.map((viewport) => ({
        name: viewport.name,
        width: viewport.width,
        height: viewport.height,
        fullPage: false,
      })),
      deviceScaleFactor: 1,
      screenshot:
        'viewports 1440x1000 and 320x640; game/record mobile full page, records viewport, desktop Tetris full page',
    },
    environment: {
      source: process.env.CAPTURE_CONTAINER === '1' ? 'container' : 'host',
      target: process.env.CAPTURE_TARGET ?? 'desktop',
      dpr: process.env.CAPTURE_TARGET_DPR ?? '1',
      platform: process.env.CAPTURE_PLATFORM ?? 'unavailable',
      imageTag: process.env.CAPTURE_IMAGE_TAG ?? 'unavailable',
      imageDigest: process.env.CAPTURE_IMAGE_DIGEST ?? 'unavailable',
      browserVersion: browser.version(),
      engine: 'chromium',
    },
    rows: captures.map((capture) => capture.record),
  };

  // Publish PNGs, then report, only after every capture and assertion passed.
  const evidenceDir = resolve(REPO_ROOT, EVIDENCE_DIR);
  for (const capture of captures) {
    const target = join(evidenceDir, capture.record.file);
    const temp = `${target}.tmp`;
    writeFileSync(temp, capture.bytes);
    renameSync(temp, target);
  }
  const reportPath = join(evidenceDir, REPORT_NAME);
  const reportTemp = `${reportPath}.tmp`;
  writeFileSync(reportTemp, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(reportTemp, reportPath);
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
