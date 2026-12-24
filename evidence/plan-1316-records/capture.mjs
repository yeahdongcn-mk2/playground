#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1316 t1: the records page's
 * always-rendered「本机最高分」section.
 *
 * The same `#/records` scene is captured from two pinned product trees:
 *
 *   before: the Issue's starting main `c304abcd` (no best-scores section);
 *   after:  the main squash merge commit `ac1cc989` (#1323), whose product tree
 *           matches the historical PR branch commit c3e2b679, with the four games ×
 *           three tiers best-scores board and the narrow-screen layout.
 *
 * Both trees are extracted from git archive on the host into `.plan/` before
 * the fixed capture container runs, because a linked worktree's `.git` file
 * points at git data outside the container mount:
 *
 *   mkdir -p .plan/plan-1316-records-before .plan/plan-1316-records-after
 *   git archive c304abcd9914dae5b18b99178b43da2b229076b7 | tar -x -C .plan/plan-1316-records-before
 *   git archive ac1cc989767dbf79995e47720eb6e6388126989b | tar -x -C .plan/plan-1316-records-after
 *   npm run screenshots:container -- evidence/plan-1316-records/capture.mjs
 *
 * Both trees are checked against their committed product-tree manifests and
 * phase source markers before either Vite build starts. The scenario seeds the
 * same two valid report records and the same twelve per-difficulty best scores
 * (plus both legacy normal-tier keys, one lower and one higher than the new
 * key) before the app boots, in both phases. It is dark theme, reduced motion,
 * locale zh-CN, timezone UTC, DPR 1, at 1440x1000 and 320x640.
 *
 * After loading, the script verifies the records list, the action controls and
 * their >=44px touch height, the absence (Before) or presence and exact values
 * / Chinese labels (After) of the twelve best-score cells, no horizontal
 * overflow, and at 320x640 that all twelve values and the action controls stay
 * inside the viewport with the best-scores section not overlapping the action
 * controls or the records list. It also proves the loaded page did not rewrite
 * the seeded history or best-score keys. Every PNG and the report are published
 * only after all four captures and their assertions passed.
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

const SCRIPT_NAME = 'evidence/plan-1316-records/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1316-records';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1316-records-captures';
const DEFAULT_PREVIEW_PORT = 4560;
const BEFORE_ROOT = '.plan/plan-1316-records-before';
const AFTER_ROOT = '.plan/plan-1316-records-after';
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const MIN_TOUCH_TARGET = 44;
const HISTORY_KEY = 'playground:v1:report.history';
const GAME_IDS = Object.freeze(['snake', 'tetris', '2048', 'breakout']);
const DIFFICULTY_TIERS = Object.freeze(['easy', 'normal', 'hard']);
const GAME_TITLES = Object.freeze({
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
});
const DIFFICULTY_LABELS = Object.freeze({
  easy: '简单',
  normal: '普通',
  hard: '困难',
});
const VIEWPORTS = Object.freeze([
  { name: '1440x1000', width: 1440, height: 1000 },
  { name: '320x640', width: 320, height: 640 },
]);
const ACTION_TEST_IDS = Object.freeze([
  'save-export',
  'save-import',
  'records-clear',
  'enter-achievements',
  'records-home',
]);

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

/**
 * Seeded best scores. The normal tier keeps both legacy keys in play:
 * snake's legacy 90 loses to its new 120, while 2048's legacy 65536 wins over
 * its new 4096, so the After capture shows the max rule working both ways.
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

const EXPECTED_BEST_SCORES = Object.freeze({
  snake: Object.freeze({ easy: '12', normal: '120', hard: '2048' }),
  tetris: Object.freeze({ easy: '640', normal: '1280', hard: '2560' }),
  '2048': Object.freeze({ easy: '512', normal: '65536', hard: '8192' }),
  breakout: Object.freeze({ easy: '100', normal: '250', hard: '500' }),
});

const SEEDED_STORAGE = Object.freeze({
  [HISTORY_KEY]: JSON.stringify(SEEDED_HISTORY),
  ...SEEDED_BEST_SCORES,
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

async function captureShot(browser, viewport, origin, phase) {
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
        expectedBestScores: EXPECTED_BEST_SCORES,
        seededHistoryText: JSON.stringify(SEEDED_HISTORY),
      },
    );

    const label = `${phase} ${viewport.name}`;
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
    assert(
      'single-h1',
      probe.h1Count === 1 && probe.h1 === '战绩册',
    );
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
    const bestStorageEntries = (storage) =>
      Object.entries(storage).sort(([left], [right]) =>
        left.localeCompare(right),
      );
    assert(
      'storage-not-rewritten',
      probe.historyValue === probe.seededHistoryText &&
        JSON.stringify(bestStorageEntries(probe.bestStorage)) ===
          JSON.stringify(bestStorageEntries(SEEDED_BEST_SCORES)),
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
      JSON.stringify(
        probe.actions.map((action) => ({
          testId: action.testId,
          height: action.box?.height ?? null,
        })),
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
      assert(
        'best-copy-absent',
        !probe.bodyText.includes('本机最高分'),
      );
    } else {
      assert('best-section-present', probe.bestSectionCount === 1);
      assert(
        'best-section-title',
        probe.bestTitle === '本机最高分',
      );
      assert(
        'best-values-12',
        probe.bestValues.length === 12 &&
          probe.bestValues.every((value) => value.found),
      );
      assert(
        'best-values-exact',
        probe.bestValues.every((value) => value.value === value.expected),
        JSON.stringify(
          probe.bestValues.map((value) => [value.testId, value.value]),
        ),
      );
      assert(
        'best-labels-readable',
        probe.bestValues.every(
          (value) =>
            value.gameTitle === GAME_TITLES[value.gameId] &&
            value.tierLabel === DIFFICULTY_LABELS[value.difficulty],
        ),
        JSON.stringify(
          probe.bestValues.map((value) => [
            value.testId,
            value.gameTitle,
            value.tierLabel,
          ]),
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
        ) &&
          !rectsOverlap(probe.bestSection, probe.actionsContainer),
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

    const tempFile = `${phase}-${viewport.name}.png`;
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
        viewport: viewport.name,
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
    for (const viewport of VIEWPORTS) {
      captures.push(
        await captureShot(browser, viewport, origin, phase),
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
    issue: 1316,
    subtask: 't1',
    title: 'Records page local best-scores section Before / After',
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
      page: '#/records',
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      viewports: VIEWPORTS,
      deviceScaleFactor: 1,
      screenshot: 'viewport, stable frames',
      seededHistoryKey: HISTORY_KEY,
      seededRecords: SEEDED_HISTORY.entries,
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
