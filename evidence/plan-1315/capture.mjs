#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1315 t1: per-difficulty best
 * scores in 2048 and Breakout.
 *
 * The same READY scenes are captured from two pinned product trees:
 *
 *   before: the Issue's starting main `c304abcd` (no `src/share/best-scores.ts`;
 *           2048 only has the legacy single `2048.best`, Breakout has no
 *           best-score HUD at all);
 *   after:  the product commit `4d3d90a5` with 2048 and Breakout per-difficulty
 *           best scores (`2048.best.<difficulty>` / `breakout.best.<difficulty>`)
 *           and the three-browser e2e assertions. Later evidence / docs / test
 *           commits keep the same product tree.
 *
 * Both trees are extracted from git archive on the host into `.plan/` before
 * the fixed capture container runs, because a linked worktree's `.git` file
 * points at git data outside the container mount:
 *
 *   mkdir -p .plan/plan-1315-before .plan/plan-1315-after
 *   git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1315-before
 *   git archive 4d3d90a5edbef3262ea876a11396220efab4a056 | tar -x -C .plan/plan-1315-after
 *   npm run screenshots:container -- evidence/plan-1315/capture.mjs
 *
 * Both trees are checked against their committed product-tree manifests and
 * phase source markers before either Vite build starts. The scenario selects
 * the hard tier by seeding each game's difficulty preference, presets all three
 * best-score keys for both games plus 2048's legacy single key, and opens the
 * READY overlay at `#/games/2048?debug=1&seed=135` and
 * `#/games/breakout?debug=1&seed=135`. It is dark theme, reduced motion, locale
 * zh-CN, timezone UTC, DPR 1, at 1440x1000 and 320x640.
 *
 * Desktop captures are 1440x1000 viewport screenshots; a 320x640 viewport uses
 * a full-page capture so the top HUD (with `[data-testid="best"]`) and the side
 * panel's difficulty selector are both inside the same real 320px-wide image.
 * After loading, the script verifies the READY state, the selected hard tier
 * and its >=44px buttons, the expected best-score value (Before 2048's legacy
 * 777, Before Breakout's absent HUD, After 2048's hard 4096 and After
 * Breakout's hard 500), visibility of both the selector and the best HUD where
 * present, no horizontal overflow, and that the page did not rewrite any seeded
 * storage key. Every PNG and the report are published only after all eight
 * captures and their assertions passed.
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

const SCRIPT_NAME = 'evidence/plan-1315/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1315';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1315-captures';
const DEFAULT_PREVIEW_PORT = 4580;
const BEFORE_ROOT = '.plan/plan-1315-before';
const AFTER_ROOT = '.plan/plan-1315-after';
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const DIFFICULTY = 'hard';
const DIFFICULTY_LABELS = Object.freeze({
  easy: '简单',
  normal: '普通',
  hard: '困难',
});
const MIN_TOUCH_TARGET = 44;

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
    id: '2048',
    hash: '#/games/2048?debug=1&seed=135',
    readyTitle: '合并出 2048',
    readyStatus: '准备开始',
    expectedH1: '2048 Twenty Forty-Eight',
    rootTestId: '2048-game',
    boardTestId: '2048-board',
    panelSelector: '.game-2048-panel',
  },
  {
    id: 'breakout',
    hash: '#/games/breakout?debug=1&seed=135',
    readyTitle: '击碎整面砖墙',
    readyStatus: '待开始',
    expectedH1: '打砖块 Breakout',
    rootTestId: 'breakout-game',
    boardTestId: 'breakout-board',
    panelSelector: '.breakout-panel',
  },
]);

const SEEDED_DIFFICULTY = Object.freeze({
  'playground:v1:2048.difficulty': DIFFICULTY,
  'playground:v1:breakout.difficulty': DIFFICULTY,
});

/**
 * Seeded best scores. The hard key of each game differs from easy / normal so
 * a wrong-tier read cannot silently match the expected value; 2048 also keeps
 * its legacy single key `2048.best` (777), which Before reads for every tier
 * while After reads only the hard key `2048.best.hard` (4096) on hard.
 */
const SEEDED_BEST_SCORES = Object.freeze({
  'playground:v1:2048.best': '777',
  'playground:v1:2048.best.easy': '512',
  'playground:v1:2048.best.normal': '1024',
  'playground:v1:2048.best.hard': '4096',
  'playground:v1:breakout.best.easy': '100',
  'playground:v1:breakout.best.normal': '250',
  'playground:v1:breakout.best.hard': '500',
});

const SEEDED_STORAGE = Object.freeze({
  ...SEEDED_DIFFICULTY,
  ...SEEDED_BEST_SCORES,
});

/**
 * Expected `[data-testid="best"]` value per phase and game. `null` means the
 * phase has no best-score HUD at all (Before Breakout).
 */
const EXPECTED_BEST_SCORES = Object.freeze({
  before: Object.freeze({
    '2048': '777',
    breakout: null,
  }),
  after: Object.freeze({
    '2048': '4096',
    breakout: '500',
  }),
});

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

function sortedEntries(record) {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

async function seedStorage(context) {
  await context.addInitScript(
    ({ entries }) => {
      for (const [key, value] of entries) {
        window.localStorage.setItem(key, value);
      }
    },
    { entries: Object.entries(SEEDED_STORAGE) },
  );
}

function captureFileName(phase, gameId, viewportName) {
  return `${phase}-${gameId}-best-${viewportName}.png`;
}

async function captureShot(browser, game, viewport, origin, phase) {
  const expectedBest = EXPECTED_BEST_SCORES[phase][game.id];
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
    await seedStorage(context);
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
      ({ rootTestId, readyStatus, readyTitle }) =>
        document
          .querySelector(`[data-testid="${rootTestId}"]`)
          ?.getAttribute('data-status') === 'ready' &&
        document.querySelector('[data-testid="status"]')?.textContent?.trim() ===
          readyStatus &&
        document
          .querySelector('[data-testid="overlay-title"]')
          ?.textContent?.trim() === readyTitle,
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
        fullPage,
        expectedBestValue,
        difficultyLabels,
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
          `[data-testid="${rootTestId}"]`,
        );
        const selector = document.querySelector(
          '[data-testid="difficulty-selector"]',
        );
        const selectorBox = rect(selector);
        const buttons = selector
          ? Array.from(
              selector.querySelectorAll('button[data-difficulty]'),
            ).map((button) => ({
              difficulty: button.dataset.difficulty ?? '',
              text: text(button),
              pressed: button.getAttribute('aria-pressed') === 'true',
              height: rect(button)?.height ?? 0,
              box: rect(button),
            }))
          : [];
        const pressed = buttons.filter((button) => button.pressed);

        const bestElement = document.querySelector('[data-testid="best"]');
        const bestStat =
          bestElement?.closest('.game-2048-stat, .breakout-stat') ?? null;
        const bestHud =
          bestElement?.closest('.game-2048-hud, .breakout-hud') ?? null;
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
        const isBestKey = (key) =>
          key === 'playground:v1:2048.best' ||
          key === 'playground:v1:breakout.best' ||
          /\.best\.(easy|normal|hard)$/.test(key);
        const isDifficultyKey = (key) => key.endsWith('.difficulty');
        const trackedKeys = Object.keys(storage)
          .filter((key) => isBestKey(key) || isDifficultyKey(key))
          .sort();
        const bestKeys = trackedKeys.filter(isBestKey);
        const untrackedStorageKeys = Object.keys(storage)
          .filter((key) => !trackedKeys.includes(key))
          .sort();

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
          expectedBestValue !== null &&
          difficulty.visible &&
          difficulty.inFrame &&
          best.found &&
          best.visible &&
          best.inFrame &&
          best.value === expectedBestValue;

        return {
          gameId: null,
          hash: window.location.hash,
          title: document.title,
          h1: text(document.querySelector('h1')),
          rootCount: document.querySelectorAll(
            `[data-testid="${rootTestId}"]`,
          ).length,
          canvasCount: document.querySelectorAll(
            `[data-testid="${boardTestId}"] canvas`,
          ).length,
          status: gameRoot?.getAttribute('data-status') ?? '',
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
          bestStorage: Object.fromEntries(
            bestKeys.map((key) => [key, storage[key] ?? null]),
          ),
          allStorage: Object.fromEntries(
            trackedKeys.map((key) => [key, storage[key] ?? '']),
          ),
          untrackedStorageKeys,
          bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
          bothSelectorAndBestVisible,
        };
      },
      {
        rootTestId: game.rootTestId,
        boardTestId: game.boardTestId,
        fullPage: viewport.fullPage,
        expectedBestValue: expectedBest,
        difficultyLabels: DIFFICULTY_LABELS,
      },
    );
    probe.gameId = game.id;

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
    assert('game-title', probe.h1 === game.expectedH1, probe.h1);
    assert('game-root-mounted', probe.rootCount === 1);
    assert(
      'ready-state',
      probe.status === 'ready' &&
        probe.statusText === game.readyStatus &&
        probe.overlayTitle === game.readyTitle &&
        probe.canvasCount >= 1,
      JSON.stringify({
        status: probe.status,
        statusText: probe.statusText,
        overlayTitle: probe.overlayTitle,
        canvasCount: probe.canvasCount,
      }),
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
    assert(
      'locale-timezone',
      probe.locale === LOCALE && probe.timezone === TIMEZONE,
      `${probe.locale} / ${probe.timezone}`,
    );
    assert('scroll-at-top', probe.scrollY === 0);
    assert(
      'no-horizontal-scroll',
      probe.documentWidth === probe.clientWidth,
      `${probe.documentWidth} != ${probe.clientWidth}`,
    );
    assert(
      'storage-not-rewritten',
      JSON.stringify(sortedEntries(probe.allStorage)) ===
        JSON.stringify(sortedEntries(SEEDED_STORAGE)) &&
        probe.untrackedStorageKeys.every((key) =>
          key.endsWith('.lastPlayed'),
        ),
      JSON.stringify({
        tracked: sortedEntries(probe.allStorage),
        untracked: probe.untrackedStorageKeys,
      }),
    );
    assert(
      'difficulty-selector-present',
      probe.difficulty.found && probe.difficulty.visible,
    );
    assert(
      'difficulty-selector-three-tiers',
      probe.difficulty.buttons.length === 3 &&
        probe.difficulty.buttons.map((button) => button.difficulty).join(',') ===
          'easy,normal,hard' &&
        probe.difficulty.buttons
          .map((button) => button.text)
          .join(',') === '简单,普通,困难',
      JSON.stringify(
        probe.difficulty.buttons.map((button) => [
          button.difficulty,
          button.text,
        ]),
      ),
    );
    assert(
      'difficulty-hard-selected',
      probe.difficulty.pressedCount === 1 &&
        probe.difficulty.pressedDifficulty === DIFFICULTY,
      `${probe.difficulty.pressedCount} / ${probe.difficulty.pressedDifficulty}`,
    );
    assert(
      'difficulty-touch-targets-44',
      probe.difficulty.buttons.every(
        (button) => button.height >= MIN_TOUCH_TARGET,
      ),
      JSON.stringify(
        probe.difficulty.buttons.map((button) => button.height),
      ),
    );
    assert(
      'difficulty-selector-in-frame',
      probe.difficulty.inFrame,
      JSON.stringify(probe.difficulty.box),
    );

    if (expectedBest === null) {
      assert(
        'best-hud-absent',
        !probe.best.found &&
          probe.best.value === '' &&
          probe.best.label === '' &&
          probe.best.box === null &&
          !probe.best.visible &&
          !probe.best.inFrame,
      );
      assert(
        'best-copy-absent',
        !probe.bodyText.includes('最高分'),
      );
    } else {
      assert(
        'best-hud-present',
        probe.best.found && probe.best.visible && probe.best.box !== null,
      );
      assert(
        'best-hud-label',
        probe.best.label === '最高分' && probe.best.labelMatches && probe.best.inHud,
        `${probe.best.label} / inHud=${String(probe.best.inHud)}`,
      );
      assert(
        'best-hud-value',
        probe.best.value === expectedBest &&
          probe.best.expected === expectedBest,
        `${probe.best.value} != ${expectedBest}`,
      );
      assert('best-hud-in-frame', probe.best.inFrame);
      assert(
        'selector-and-best-in-frame',
        probe.difficulty.inFrame && probe.best.inFrame,
      );
      assert(
        'selector-best-non-overlapping',
        !rectsOverlap(probe.difficulty.box, probe.best.box),
      );
      if (phase === 'after') {
        assert(
          'best-hud-tier-key',
          probe.best.value ===
            SEEDED_BEST_SCORES[
              `playground:v1:${game.id}.best.${DIFFICULTY}`
            ],
        );
      }
      if (phase === 'before' && game.id === '2048') {
        assert(
          'legacy-single-best',
          probe.best.value === SEEDED_BEST_SCORES['playground:v1:2048.best'],
        );
      }
      if (phase === 'after' && game.id === '2048') {
        assert(
          'hard-tier-ignores-legacy-key',
          probe.best.value !== SEEDED_BEST_SCORES['playground:v1:2048.best'],
        );
      }
    }

    assert(
      'both-selector-and-best-visible',
      probe.bothSelectorAndBestVisible === (expectedBest !== null),
      String(probe.bothSelectorAndBestVisible),
    );

    const tempFile = captureFileName(phase, game.id, viewport.name);
    await captureScreenshot(page, tempFile, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage: viewport.fullPage,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, tempFile));
    const size = pngSize(bytes);
    if (viewport.fullPage) {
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
        file: tempFile,
        phase,
        game: game.id,
        viewport: viewport.name,
        fullPage: viewport.fullPage,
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
          await captureShot(browser, game, viewport, origin, phase),
        );
      }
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
    issue: 1315,
    subtask: 't1',
    title: '2048 and Breakout per-difficulty best scores Before / After',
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
      routes: GAMES.map((game) => ({ game: game.id, hash: game.hash })),
      state: 'READY',
      difficulty: DIFFICULTY,
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      viewports: VIEWPORTS,
      deviceScaleFactor: 1,
      screenshot:
        'desktop viewport 1440x1000; mobile full page at a 320x640 viewport',
      seededDifficulty: SEEDED_DIFFICULTY,
      seededBestScores: SEEDED_BEST_SCORES,
      expectedBestScores: EXPECTED_BEST_SCORES,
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
