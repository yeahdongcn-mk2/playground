#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1414 t3: the achievements wall's
 * 「下一枚徽章」 callout.
 *
 * Two fixed product trees are built and captured:
 *
 *   before: baseline main 9a4d61d5 (the achievements wall has summary, groups
 *           and badges, but no shared achievement-feedback helper and no
 *           next-badge block);
 *   after:  product commit 5e8c8b6b (includes the shared helper and renders
 *           data-testid="achievement-next" between the summary and the groups,
 *           in-progress and complete states).
 *
 * The two trees are expanded with `git archive` on the host into the gitignored
 * `.plan/` directory because a linked worktree's `.git` file points outside the
 * container mount:
 *
 *   mkdir -p .plan/plan-1414-before .plan/plan-1414-after
 *   git archive 9a4d61d5 | tar -x -C .plan/plan-1414-before
 *   git archive 5e8c8b6b | tar -x -C .plan/plan-1414-after
 *   npm run deps:worktree
 *
 * Run from the repository root through the fixed capture container:
 *
 *   npm run screenshots:container -- evidence/plan-1414/capture.mjs
 *
 * Each phase is built with Vite plus PWA generation and served on its own
 * local preview port. The walls are captured at 1440x1000 and 320x640, DPR 1,
 * dark theme, reduced motion, locale zh-CN, timezone UTC, on a top-of-page
 * viewport screenshot. Two progress states are captured per phase: partial
 * (snake 9, tetris 1, other games 0, dailyDays 2 -> 已解锁 3 / 18, next badge
 * 贪食蛇·十局 还差 1 局) and complete (every game 10, dailyDays 30 -> 已解锁
 * 18 / 18, 「18 枚徽章已全部解锁」). Before must have no `achievement-next`
 * element; After must render it between the summary and the groups, fully
 * inside the viewport, with the expected in-progress or complete text and
 * accessible name. Every capture also verifies the page shell, all 18 badges,
 * the seeded progress, read-only storage / network probes, no console or page
 * errors, no horizontal overflow and exact PNG dimensions. The atomic report is
 * written only after every capture and assertion passed.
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
  computeProductTreeDigest,
  createProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';
import {
  AFTER_FILE_COUNT,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_SHA256,
  assertPhaseMarkers,
  assertProductTrees,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1414/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1414';
const REPORT_NAME = 'capture-report.json';
const REPORT_TITLE = 'Achievements wall next-badge Before / After evidence (#1414 t3)';
const ISSUE = 1414;
const SUBTASK = 't3';
const DEFAULT_PREVIEW_PORT = 4600;
const BEFORE_ROOT = '.plan/plan-1414-before';
const AFTER_ROOT = '.plan/plan-1414-after';
const TEMP_DIR = '.plan/plan-1414-captures';
const BEFORE_COMMIT = BEFORE_PRODUCT_COMMIT;
const AFTER_COMMIT = AFTER_PRODUCT_COMMIT;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const ACHIEVEMENTS_HASH = '#/achievements';
const ACHIEVEMENTS_PAGE_TITLE = '成就墙';
const ACHIEVEMENTS_DOCUMENT_TITLE = '成就墙 · Playground Arcade';
const PROGRESS_STORAGE_KEY = 'playground:v1:achievement.progress';
const PROGRESS_VERSION = 1;
const BADGE_COUNT = 18;
const NEXT_BADGE_KICKER = '下一枚徽章';
const NEXT_BADGE_COMPLETE_TEXT = '18 枚徽章已全部解锁';
const GAME_IDS = ['snake', 'tetris', '2048', 'breakout', 'minesweeper', 'zhen-sha'];

function playsWith(overrides = {}) {
  const plays = {};
  for (const gameId of GAME_IDS) {
    plays[gameId] = overrides[gameId] ?? 0;
  }
  return plays;
}

const PARTIAL_PLAYS = playsWith({ snake: 9, tetris: 1 });
const COMPLETE_PLAYS = playsWith({
  snake: 10,
  tetris: 10,
  '2048': 10,
  breakout: 10,
  minesweeper: 10,
  'zhen-sha': 10,
});

/**
 * The two progress states captured for both phases and viewports.
 *
 * `expectedNext` is the exact visible text contract of the After callout; the
 * Before page must have no callout at all.
 */
const STATES = Object.freeze([
  Object.freeze({
    id: 'partial',
    progress: Object.freeze({
      version: PROGRESS_VERSION,
      plays: PARTIAL_PLAYS,
      dailyDays: 2,
    }),
    expectedSummary: '已解锁 3 / 18',
    expectedUnlockedIds: Object.freeze(['snake.first', 'tetris.first', 'plays-10']),
    expectedNextState: 'in-progress',
    expectedNext: Object.freeze({
      kicker: NEXT_BADGE_KICKER,
      title: '贪食蛇·十局',
      condition: '在「贪食蛇」完成 10 局',
      remaining: '还差 1 局',
      completeText: '',
      ariaLabel:
        '下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局',
    }),
  }),
  Object.freeze({
    id: 'complete',
    progress: Object.freeze({
      version: PROGRESS_VERSION,
      plays: COMPLETE_PLAYS,
      dailyDays: 30,
    }),
    expectedSummary: '已解锁 18 / 18',
    expectedUnlockedIds: null,
    expectedNextState: 'complete',
    expectedNext: Object.freeze({
      kicker: NEXT_BADGE_KICKER,
      title: '',
      condition: '',
      remaining: '',
      completeText: NEXT_BADGE_COMPLETE_TEXT,
      ariaLabel: NEXT_BADGE_COMPLETE_TEXT,
    }),
  }),
]);

const VIEWPORTS = Object.freeze([
  Object.freeze({
    name: '1440x1000',
    width: 1440,
    height: 1000,
    fullPage: false,
  }),
  Object.freeze({
    name: '320x640',
    width: 320,
    height: 640,
    fullPage: false,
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
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const expectedCount =
    phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
  check(
    existsSync(join(root, 'package.json')),
    `missing ${phase} product tree at ${displayRoot(root)}; extract ` +
      `"git archive ${commit.slice(0, 8)} | tar -x -C ${displayRoot(root)}" on the host first.`,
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

function sortedEntries(record) {
  return Object.entries(record).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

function captureFileName(phase, stateId, viewportName) {
  return `${phase}-achievements-${stateId}-${viewportName}.png`;
}

/**
 * Seed the achievement progress and install read-only probes before the app
 * boots. Seeding happens before the Storage.prototype wrapper, so only the
 * page's own writes are counted.
 */
async function installProbes(context, state) {
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
      const probe = {
        storage: { set: [], remove: [], clear: 0 },
        network: { fetch: 0, xhr: 0, websocket: 0 },
      };
      window.__plan1414Probe = probe;

      const originalSetItem = Storage.prototype.setItem;
      const originalRemoveItem = Storage.prototype.removeItem;
      const originalClear = Storage.prototype.clear;
      Storage.prototype.setItem = function setItem(itemKey, itemValue) {
        probe.storage.set.push(String(itemKey));
        return originalSetItem.call(this, itemKey, itemValue);
      };
      Storage.prototype.removeItem = function removeItem(itemKey) {
        probe.storage.remove.push(String(itemKey));
        return originalRemoveItem.call(this, itemKey);
      };
      Storage.prototype.clear = function clear() {
        probe.storage.clear += 1;
        return originalClear.call(this);
      };

      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        probe.network.fetch += 1;
        return originalFetch(input, init);
      };
      const originalOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function open(...args) {
        probe.network.xhr += 1;
        return originalOpen.apply(this, args);
      };
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = new Proxy(NativeWebSocket, {
        construct(target, args) {
          probe.network.websocket += 1;
          return Reflect.construct(target, args);
        },
      });
    },
    { key: PROGRESS_STORAGE_KEY, value: JSON.stringify(state.progress) },
  );
}

async function captureShot(browser, state, viewport, origin, phase) {
  const shotFullPage = viewport.fullPage;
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
    await installProbes(context, state);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${origin}/${ACHIEVEMENTS_HASH}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('[data-testid="achievements-page"]');
    await page.waitForFunction((title) => document.title === title, ACHIEVEMENTS_DOCUMENT_TITLE);
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll('li[data-testid^="achievement-"]').length ===
        count,
      BADGE_COUNT,
    );
    await settleCapturePaint(page);

    const label = `${phase} ${state.id} ${viewport.name}`;
    const probe = await page.evaluate(
      ({ fullPage, progressKey, seededProgress }) => {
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

        const pageRoot = document.querySelector(
          '[data-testid="achievements-page"]',
        );
        const summary = document.querySelector(
          '[data-testid="achievements-summary"]',
        );
        const groups = document.querySelector('.achievements-page__groups');
        const nextElement = document.querySelector(
          '[data-testid="achievement-next"]',
        );
        const nextBox = rect(nextElement);
        const nextVisible = isVisible(nextElement);
        const nextBadge = {
          found: nextElement !== null,
          visible: nextVisible,
          box: nextBox,
          inFrame: nextVisible && inFrame(nextBox),
          state: nextElement?.getAttribute('data-state') ?? null,
          ariaLabel: nextElement?.getAttribute('aria-label') ?? '',
          kicker: text(
            nextElement?.querySelector('.achievements-page__next-kicker'),
          ),
          title: text(
            nextElement?.querySelector('.achievements-page__next-title'),
          ),
          condition: text(
            nextElement?.querySelector('.achievements-page__next-condition'),
          ),
          remaining: text(
            nextElement?.querySelector('.achievements-page__next-remaining'),
          ),
          completeText: text(
            nextElement?.querySelector('.achievements-page__next-complete'),
          ),
          text: text(nextElement),
          afterSummary:
            summary !== null &&
            nextElement !== null &&
            Boolean(
              summary.compareDocumentPosition(nextElement) &
                Node.DOCUMENT_POSITION_FOLLOWING,
            ),
          beforeGroups:
            nextElement !== null &&
            groups !== null &&
            Boolean(
              nextElement.compareDocumentPosition(groups) &
                Node.DOCUMENT_POSITION_FOLLOWING,
            ),
        };

        const badgeElements = Array.from(
          document.querySelectorAll('li[data-testid^="achievement-"]'),
        );
        const badges = badgeElements.map((element) => ({
          id: (element.getAttribute('data-testid') ?? '').replace(
            /^achievement-/,
            '',
          ),
          state: element.getAttribute('data-state'),
          progress: element.getAttribute('data-progress'),
          target: element.getAttribute('data-target'),
        }));

        const allStorage = {};
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && key.startsWith('playground:v1:')) {
            allStorage[key] = localStorage.getItem(key) ?? '';
          }
        }
        const untrackedStorageKeys = [];
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && !key.startsWith('playground:v1:')) {
            untrackedStorageKeys.push(key);
          }
        }
        const probeData = window.__plan1414Probe ?? {
          storage: { set: [], remove: [], clear: 0 },
          network: { fetch: 0, xhr: 0, websocket: 0 },
        };

        return {
          hash: window.location.hash,
          title: document.title,
          h1: text(document.querySelector('h1')),
          pageRootCount: pageRoot === null ? 0 : 1,
          summaryText: text(summary),
          badgeCount: badgeElements.length,
          badges,
          nextBadge,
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
          allStorage,
          untrackedStorageKeys: untrackedStorageKeys.sort(),
          seededProgressText: JSON.stringify(seededProgress),
          storedProgressText: allStorage[progressKey] ?? null,
          storageWrites: probeData.storage,
          networkCalls: probeData.network,
        };
      },
      {
        fullPage: shotFullPage,
        progressKey: PROGRESS_STORAGE_KEY,
        seededProgress: state.progress,
      },
    );

    const assertions = [];
    const assert = (name, condition, detail) => {
      check(
        condition,
        `${label}: ${name} failed${detail ? ` (${detail})` : ''}`,
      );
      assertions.push(name);
    };
    const expectedStorage = {
      [PROGRESS_STORAGE_KEY]: JSON.stringify(state.progress),
    };

    assert(
      'no-console-or-page-errors',
      errors.length === 0,
      errors.join('; '),
    );
    assert('achievements-route', probe.hash === ACHIEVEMENTS_HASH, probe.hash);
    assert(
      'page-document-title',
      probe.title === ACHIEVEMENTS_DOCUMENT_TITLE,
      probe.title,
    );
    assert(
      'page-heading-h1',
      probe.h1 === ACHIEVEMENTS_PAGE_TITLE,
      probe.h1,
    );
    assert('page-root-mounted', probe.pageRootCount === 1);
    assert(
      'achievements-summary',
      probe.summaryText === state.expectedSummary,
      `${probe.summaryText} != ${state.expectedSummary}`,
    );
    assert(
      'badges-eighteen',
      probe.badgeCount === BADGE_COUNT &&
        new Set(probe.badges.map((badge) => badge.id)).size === BADGE_COUNT,
      `${probe.badgeCount} badges`,
    );
    assert(
      'badges-well-formed',
      probe.badges.every(
        (badge) =>
          (badge.state === 'unlocked' || badge.state === 'locked') &&
          Number.isInteger(Number(badge.progress)) &&
          Number.isInteger(Number(badge.target)) &&
          Number(badge.progress) <= Number(badge.target),
      ),
      JSON.stringify(probe.badges),
    );
    const unlockedIds = probe.badges
      .filter((badge) => badge.state === 'unlocked')
      .map((badge) => badge.id);
    if (state.expectedUnlockedIds === null) {
      assert(
        'badges-all-unlocked',
        unlockedIds.length === BADGE_COUNT,
        String(unlockedIds.length),
      );
    } else {
      assert(
        'badges-expected-unlocked',
        JSON.stringify(unlockedIds) ===
          JSON.stringify(state.expectedUnlockedIds),
        JSON.stringify(unlockedIds),
      );
    }
    assert(
      'viewport-matches',
      probe.viewport.width === viewport.width &&
        probe.viewport.height === viewport.height,
      JSON.stringify(probe.viewport),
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
    assert('scroll-at-top', probe.scrollY === 0, String(probe.scrollY));
    assert(
      'no-horizontal-scroll',
      probe.documentWidth === probe.clientWidth,
      `${probe.documentWidth} != ${probe.clientWidth}`,
    );
    assert(
      'read-only-storage',
      probe.storageWrites.set.length === 0 &&
        probe.storageWrites.remove.length === 0 &&
        probe.storageWrites.clear === 0 &&
        JSON.stringify(sortedEntries(probe.allStorage)) ===
          JSON.stringify(sortedEntries(expectedStorage)) &&
        probe.untrackedStorageKeys.length === 0,
      JSON.stringify({
        writes: probe.storageWrites,
        storage: probe.allStorage,
        untracked: probe.untrackedStorageKeys,
      }),
    );
    assert(
      'no-network-calls',
      probe.networkCalls.fetch === 0 &&
        probe.networkCalls.xhr === 0 &&
        probe.networkCalls.websocket === 0,
      JSON.stringify(probe.networkCalls),
    );

    if (phase === 'before') {
      assert(
        'next-badge-absent',
        !probe.nextBadge.found &&
          !probe.nextBadge.visible &&
          probe.nextBadge.box === null &&
          !probe.nextBadge.inFrame &&
          probe.nextBadge.state === null &&
          probe.nextBadge.ariaLabel === '' &&
          probe.nextBadge.text === '',
        JSON.stringify(probe.nextBadge),
      );
    } else {
      const expectedNext = state.expectedNext;
      assert(
        'next-badge-present',
        probe.nextBadge.found &&
          probe.nextBadge.visible &&
          probe.nextBadge.box !== null,
        JSON.stringify(probe.nextBadge),
      );
      assert(
        'next-badge-position',
        probe.nextBadge.afterSummary && probe.nextBadge.beforeGroups,
        `afterSummary=${String(probe.nextBadge.afterSummary)} beforeGroups=${String(probe.nextBadge.beforeGroups)}`,
      );
      assert(
        'next-badge-in-frame',
        probe.nextBadge.inFrame,
        JSON.stringify(probe.nextBadge.box),
      );
      assert(
        'next-badge-state',
        probe.nextBadge.state === state.expectedNextState,
        String(probe.nextBadge.state),
      );
      assert(
        'next-badge-text',
        probe.nextBadge.kicker === expectedNext.kicker &&
          probe.nextBadge.title === expectedNext.title &&
          probe.nextBadge.condition === expectedNext.condition &&
          probe.nextBadge.remaining === expectedNext.remaining &&
          probe.nextBadge.completeText === expectedNext.completeText,
        JSON.stringify({
          kicker: probe.nextBadge.kicker,
          title: probe.nextBadge.title,
          condition: probe.nextBadge.condition,
          remaining: probe.nextBadge.remaining,
          completeText: probe.nextBadge.completeText,
        }),
      );
      assert(
        'next-badge-accessible-name',
        probe.nextBadge.ariaLabel === expectedNext.ariaLabel,
        probe.nextBadge.ariaLabel,
      );
      if (state.expectedNextState === 'complete') {
        assert(
          'next-badge-complete-text',
          probe.nextBadge.text.includes(NEXT_BADGE_COMPLETE_TEXT) &&
            !probe.nextBadge.text.includes('还差'),
          probe.nextBadge.text,
        );
      }
    }

    const tempFile = captureFileName(phase, state.id, viewport.name);
    await captureScreenshot(page, tempFile, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage: shotFullPage,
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
        file: tempFile,
        phase,
        progressState: state.id,
        viewport: viewport.name,
        fullPage: shotFullPage,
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
    for (const state of STATES) {
      for (const viewport of VIEWPORTS) {
        captures.push(
          await captureShot(browser, state, viewport, origin, phase),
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
    issue: ISSUE,
    subtask: SUBTASK,
    title: REPORT_TITLE,
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_PRODUCT_COMMIT,
    baselineShort: BEFORE_PRODUCT_SHORT,
    afterCommit: AFTER_PRODUCT_COMMIT,
    afterShort: AFTER_PRODUCT_SHORT,
    provenance: {
      before: beforeTree,
      after: afterTree,
      productTreeRoots: [
        'index.html',
        'package.json',
        'package-lock.json',
        'tsconfig.json',
        'vite.config.ts',
        'public',
        'src',
        'scripts/lib/pages-deploy.mjs',
        'scripts/generate-pwa.mjs',
        'scripts/lib/pwa-build.mjs',
        'scripts/pwa',
      ],
    },
    afterBuildTree: {
      root: AFTER_ROOT,
      productTreeSha256: computeProductTreeDigest(afterRoot).sha256,
      fileCount: AFTER_FILE_COUNT,
    },
    scenario: {
      route: '#/achievements',
      hash: ACHIEVEMENTS_HASH,
      documentTitle: ACHIEVEMENTS_DOCUMENT_TITLE,
      pageTitle: ACHIEVEMENTS_PAGE_TITLE,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
      engine: 'chromium',
      screenshot: 'top-of-page viewport screenshot for every state and viewport',
      viewports: VIEWPORTS,
      progressStorageKey: PROGRESS_STORAGE_KEY,
      nextBadge: {
        testId: 'achievement-next',
        kicker: NEXT_BADGE_KICKER,
        completeText: NEXT_BADGE_COMPLETE_TEXT,
        position: 'between achievements-summary and achievements-page__groups',
      },
      states: STATES.map((state) => ({
        id: state.id,
        progress: state.progress,
        expectedSummary: state.expectedSummary,
        expectedUnlockedIds: state.expectedUnlockedIds,
        expectedNextState: state.expectedNextState,
        expectedNext: state.expectedNext,
      })),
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
