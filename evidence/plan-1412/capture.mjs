#!/usr/bin/env node
/**
 * Before / After visual evidence for the Snake settlement achievement feedback
 * (Issue #1412 t1, PR #1432).
 *
 * Two fixed product trees are built and captured:
 *
 *   before: baseline main 9a4d61d5 (snake settlement has the save and challenge
 *           actions but no achievement feedback block);
 *   after:  the PR product tree archived from the After commit (snake settlement
 *           reads achievement progress before/after its existing writes and
 *           appends the shared feedback block with this round's unlocks and the
 *           next badge).
 *
 * Prepare both trees on the host from git archives (the linked worktree's git
 * dir is not mounted in the capture container):
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1412-before .plan/plan-1412-after
 *   git archive 9a4d61d5 | tar -x -C .plan/plan-1412-before
 *   git archive <after-commit> | tar -x -C .plan/plan-1412-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1412/capture.mjs \
 *     --after-commit <40-hex after commit>
 *
 * Both trees are served by `vite preview` and rendered by real Chromium. The
 * scenario starts a Snake round on the debug URL, drives the snake into the
 * top wall, and captures the settlement overlay with seeded achievement
 * progress (snake 9 rounds, 2 daily check-ins). The After settlement unlocks
 * 贪食蛇·十局 and 十局成就 and shows 下一枚：俄罗斯方块·首局，还差 1 局.
 * Before must have no achievement feedback element; After must have exactly one
 * and show both unlocks and the next-badge line. All geometry assertions
 * (buttons / feedback non-overlap, no horizontal overflow, feedback visible in
 * the screenshot frame) must pass before any PNG or the report is published.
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
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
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

const SCRIPT_NAME = 'evidence/plan-1412/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1412';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1412-captures';
const BEFORE_ROOT = '.plan/plan-1412-before';
const AFTER_ROOT = '.plan/plan-1412-after';
const BASELINE_COMMIT = '9a4d61d5416d86e600fb17d0a9665491eb2cb27c';
const BEFORE_PRODUCT_TREE_SHA256 =
  'b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57';
const DEFAULT_PREVIEW_PORT = 4612;
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const ACHIEVEMENT_KEY = 'playground:v1:achievement.progress';
const SNAKE_DEBUG_URL = '/#/games/snake?debug=1&food=0,0';
const SEEDED_PROGRESS = {
  version: 1,
  plays: {
    snake: 9,
    tetris: 0,
    '2048': 0,
    breakout: 0,
    minesweeper: 0,
    'zhen-sha': 0,
  },
  dailyDays: 2,
};
const EXPECTED_UNLOCKS = ['snake.ten', 'plays-10'];
const EXPECTED_UNLOCK_TEXTS = ['新解锁：贪食蛇·十局', '新解锁：十局成就'];
const EXPECTED_NEXT_TEXT = '下一枚：俄罗斯方块·首局，还差 1 局';

const VIEWPORTS = Object.freeze([
  Object.freeze({
    name: '1440x1000',
    width: 1440,
    height: 1000,
  }),
  Object.freeze({
    name: '320x640',
    width: 320,
    height: 640,
  }),
]);

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const AFTER_COMMIT = parseCommitFlagValue(process.argv.slice(2));
if (AFTER_COMMIT === null) {
  throw new Error(
    'Pass --after-commit <40-hex sha> naming the product commit built as After.',
  );
}
if (AFTER_COMMIT === BASELINE_COMMIT) {
  throw new Error('The After commit must differ from the Before baseline commit.');
}

const NODE_MODULES = join(CAPTURE_REPO_ROOT, 'node_modules');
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
  return relative(CAPTURE_REPO_ROOT, root).split(sep).join('/') || '.';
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

function assertSourceMarker(file, needle, present, label) {
  const text = readFileSync(file, 'utf8');
  check(
    text.includes(needle) === present,
    `${label}: ${displayRoot(file)} ${present ? 'must contain' : 'must not contain'} ${JSON.stringify(needle)}.`,
  );
}

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BASELINE_COMMIT : AFTER_COMMIT;
  const prepare = `mkdir -p ${displayRoot(root)} && git archive ${commit.slice(0, 8)} | tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(root, 'package.json')),
    `Missing ${phase} product tree at ${displayRoot(root)}. Prepare it on the host with:\n  ${prepare}`,
  );
  const snakeView = join(root, 'src', 'games', 'snake', 'snake-view.ts');
  const settlement = join(root, 'src', 'games', 'achievement-settlement.ts');
  if (phase === 'before') {
    assertSourceMarker(snakeView, 'createAchievementSettlement', false, phase);
    check(
      !existsSync(settlement),
      `before: ${displayRoot(root)} unexpectedly contains src/games/achievement-settlement.ts.`,
    );
  } else {
    assertSourceMarker(snakeView, 'createAchievementSettlement', true, phase);
    assertSourceMarker(snakeView, 'readAchievementProgress', true, phase);
    check(
      existsSync(settlement),
      `after: ${displayRoot(root)} is missing src/games/achievement-settlement.ts.`,
    );
  }
  const digest = computeProductTreeDigest(root);
  if (phase === 'before') {
    check(
      digest.sha256 === BEFORE_PRODUCT_TREE_SHA256,
      `before: product tree at ${displayRoot(root)} has sha256 ${digest.sha256}, ` +
        `expected the pinned baseline ${BASELINE_COMMIT} tree ` +
        `${BEFORE_PRODUCT_TREE_SHA256}. Re-extract git archive ${BASELINE_COMMIT.slice(0, 8)}.`,
    );
  }
  return {
    commit,
    root: displayRoot(root),
    productTreeSha256: digest.sha256,
    fileCount: Object.keys(digest.files).length,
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

function captureFileName(phase, viewportName) {
  return `${phase}-snake-settlement-${viewportName}.png`;
}

async function seedProgress(context) {
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: ACHIEVEMENT_KEY, value: JSON.stringify(SEEDED_PROGRESS) },
  );
}

async function playToSettlement(page, origin) {
  await page.goto(`${origin}${SNAKE_DEBUG_URL}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('[data-testid="snake-board"] canvas');
  await page.waitForFunction(
    () => window.__playground?.getState().status === 'ready',
  );
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => window.__playground?.getState().status === 'running',
  );
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(
    () => window.__playground?.getState().status === 'gameover',
    undefined,
    { timeout: 10_000 },
  );
  await page.waitForSelector('[data-testid="report-save-button"]');
  await page.waitForSelector('[data-testid="challenge-action"]');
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
    await seedProgress(context);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await playToSettlement(page, origin);
    if (phase === 'after') {
      await page.waitForSelector('[data-testid="achievement-feedback"]');
    }
    await settleCapturePaint(page);

    const probe = await page.evaluate(
      ({ expectedUnlocks, expectedNextText, phase }) => {
        const text = (element) =>
          (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const rect = (element) => {
          if (!(element instanceof Element)) {
            return null;
          }
          const box = element.getBoundingClientRect();
          return {
            x: Math.round(box.x * 100) / 100,
            y: Math.round(box.y * 100) / 100,
            width: Math.round(box.width * 100) / 100,
            height: Math.round(box.height * 100) / 100,
          };
        };
        const root = document.documentElement;
        const feedbacks = Array.from(
          document.querySelectorAll('[data-testid="achievement-feedback"]'),
        );
        const feedback = feedbacks[0] ?? null;
        const unlockedItems = Array.from(
          document.querySelectorAll(
            '[data-testid^="achievement-unlocked-"]',
          ),
        );
        const unlockedIds = unlockedItems.map(
          (item) =>
            item.dataset.testid?.slice('achievement-unlocked-'.length) ?? '',
        );
        const unlockedTexts = unlockedItems.map((item) => text(item));
        const next = document.querySelector(
          '[data-testid="achievement-next"]',
        );
        const actionButtons = Array.from(
          document.querySelectorAll(
            '[data-testid="overlay-actions"] button, [data-testid="overlay-actions"] a.button',
          ),
        ).map((button) => ({
          testid: button.dataset.testid ?? button.dataset.action ?? '',
          text: text(button),
          box: rect(button),
        }));
        const feedbackBox = rect(feedback);
        const overlayActionsElement = document.querySelector(
          '[data-testid="overlay-actions"]',
        );
        const feedbackParent = feedback?.parentElement ?? null;
        const feedbackStyle =
          feedback === null ? null : window.getComputedStyle(feedback);
        const feedbackVisible =
          feedbackBox !== null &&
          feedbackBox.width > 0 &&
          feedbackBox.height > 0 &&
          feedbackStyle !== null &&
          feedbackStyle.display !== 'none' &&
          feedbackStyle.visibility !== 'hidden' &&
          Number(feedbackStyle.opacity) > 0;
        const feedbackPlacement =
          feedback !== null &&
          feedbackParent === overlayActionsElement &&
          overlayActionsElement?.lastElementChild === feedback;
        const overlaps = feedbackBox
          ? actionButtons
              .filter((button) => button.box !== null)
              .filter(
                (button) =>
                  button.box &&
                  Math.min(
                    feedbackBox.x + feedbackBox.width,
                    button.box.x + button.box.width,
                  ) -
                    Math.max(feedbackBox.x, button.box.x) >
                    0.5 &&
                  Math.min(
                    feedbackBox.y + feedbackBox.height,
                    button.box.y + button.box.height,
                  ) -
                    Math.max(feedbackBox.y, button.box.y) >
                    0.5,
              )
              .map((button) => button.testid)
          : [];
        const storage = {};
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (key !== null && key.startsWith('playground:v1:')) {
            storage[key] = localStorage.getItem(key) ?? '';
          }
        }
        const inFrame =
          feedbackBox !== null &&
          feedbackBox.width > 0 &&
          feedbackBox.height > 0 &&
          feedbackBox.x >= -0.5 &&
          feedbackBox.y >= -0.5 &&
          feedbackBox.x + feedbackBox.width <= window.innerWidth + 0.5 &&
          feedbackBox.y + feedbackBox.height <= window.innerHeight + 0.5;
        return {
          phase,
          status:
            document
              .querySelector('[data-testid="snake-game"]')
              ?.getAttribute('data-status') ?? '',
          overlayTitle: text(
            document.querySelector('[data-testid="overlay-title"]'),
          ),
          documentTitle: document.title,
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
          },
          scroll: {
            scrollX: window.scrollX,
            scrollY: window.scrollY,
            documentWidth: root.scrollWidth,
            clientWidth: root.clientWidth,
            documentHeight: root.scrollHeight,
            clientHeight: root.clientHeight,
            overflowX: root.scrollWidth - root.clientWidth,
          },
          feedbackCount: feedbacks.length,
          feedbackBox,
          feedbackInFrame: inFrame,
          feedbackVisible,
          feedbackPlacement,
          feedbackParentTestId:
            feedbackParent?.getAttribute('data-testid') ?? null,
          unlockedIds,
          unlockedTexts,
          expectedUnlocks,
          nextText: text(next),
          expectedNextText,
          nextState: next?.getAttribute('data-state') ?? null,
          overlayActionsChildren: Array.from(
            document.querySelector('[data-testid="overlay-actions"]')
              ?.children ?? [],
          ).map((child) => child.getAttribute('data-testid') ?? child.tagName),
          actionButtons,
          overlaps,
          storage,
        };
      },
      {
        expectedUnlocks: EXPECTED_UNLOCKS,
        expectedNextText: EXPECTED_NEXT_TEXT,
        phase,
      },
    );

    const assertions = [];
    const assert = (name, condition, detail = '') => {
      assertions.push({ name, pass: Boolean(condition), detail });
      check(condition, `${phase} ${viewport.name} assertion "${name}" failed: ${detail}`);
    };
    assert('no-page-errors', errors.length === 0, errors.join(' | '));
    assert('snake-gameover', probe.status === 'gameover', probe.status);
    assert('overlay-title', probe.overlayTitle === '撞上了', probe.overlayTitle);
    assert('no-horizontal-overflow', probe.scroll.overflowX <= 1, String(probe.scroll.overflowX));
    assert('save-and-challenge-actions', probe.actionButtons.length >= 3, JSON.stringify(probe.actionButtons.map((button) => button.testid)));

    const expectedActions =
      phase === 'before'
        ? ['BUTTON', 'report-save-action', 'challenge-action']
        : ['BUTTON', 'report-save-action', 'challenge-action', 'achievement-feedback'];
    assert(
      'overlay-action-structure',
      JSON.stringify(probe.overlayActionsChildren) === JSON.stringify(expectedActions),
      JSON.stringify(probe.overlayActionsChildren),
    );

    if (phase === 'before') {
      assert('no-achievement-feedback', probe.feedbackCount === 0, String(probe.feedbackCount));
    } else {
      assert('single-achievement-feedback', probe.feedbackCount === 1, String(probe.feedbackCount));
      assert('feedback-placement', probe.feedbackPlacement, JSON.stringify({ parent: probe.feedbackParentTestId }));
      assert('feedback-visible', probe.feedbackVisible, JSON.stringify(probe.feedbackBox));
      assert(
        'unlocked-badges',
        JSON.stringify(probe.unlockedIds) === JSON.stringify(EXPECTED_UNLOCKS),
        JSON.stringify(probe.unlockedIds),
      );
      assert(
        'unlocked-texts',
        JSON.stringify(probe.unlockedTexts) === JSON.stringify(EXPECTED_UNLOCK_TEXTS),
        JSON.stringify(probe.unlockedTexts),
      );
      assert('next-badge-text', probe.nextText === EXPECTED_NEXT_TEXT, probe.nextText);
      assert('feedback-in-frame', probe.feedbackInFrame, JSON.stringify(probe.feedbackBox));
      assert(
        'feedback-no-overlap',
        probe.overlaps.length === 0,
        JSON.stringify(probe.overlaps),
      );
      const saved = JSON.parse(probe.storage[ACHIEVEMENT_KEY] ?? 'null');
      assert('progress-saved', saved?.plays?.snake === 10, probe.storage[ACHIEVEMENT_KEY] ?? 'absent');
    }

    const fileName = captureFileName(phase, viewport.name);
    await captureScreenshot(page, fileName, {
      engine: 'chromium',
      outputDir: resolve(CAPTURE_REPO_ROOT, TEMP_DIR),
      fullPage: false,
      stable: true,
    });
    const bytes = readFileSync(resolve(CAPTURE_REPO_ROOT, TEMP_DIR, fileName));
    const size = pngSize(bytes);
    assert(
      'png-matches-viewport',
      size.width === viewport.width && size.height === viewport.height,
      `${size.width}x${size.height}`,
    );

    return {
      record: {
        file: fileName,
        phase,
        viewport: viewport.name,
        fullPage: false,
        deviceScaleFactor: 1,
        engine: 'chromium',
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        probe,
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
      captures.push(await captureShot(browser, viewport, origin, phase));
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

const beforeRoot = resolve(CAPTURE_REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(CAPTURE_REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareRoot(beforeRoot, 'before');
const afterTree = prepareRoot(afterRoot, 'after');
const workingTree = computeProductTreeDigest(CAPTURE_REPO_ROOT);
check(
  afterTree.productTreeSha256 === workingTree.sha256,
  `After archive product tree ${afterTree.productTreeSha256} differs from the ` +
    `working tree ${workingTree.sha256}; archive ${AFTER_COMMIT} from the final head ` +
    'and re-run so the screenshots describe the PR head product tree.',
);

buildTree(beforeRoot, `before (${BASELINE_COMMIT.slice(0, 8)})`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

mkdirSync(resolve(CAPTURE_REPO_ROOT, TEMP_DIR), { recursive: true });
const browser = await launchCaptureBrowser('chromium');
try {
  const before = await captureTree(browser, beforeRoot, BEFORE_PORT, 'before');
  const after = await captureTree(browser, afterRoot, AFTER_PORT, 'after');
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });

  const captures = [...before, ...after];
  const report = {
    script: SCRIPT_NAME,
    issue: 1412,
    subtask: 't1',
    title: 'Snake settlement achievement feedback Before / After evidence (Issue #1412 t1)',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${AFTER_COMMIT}`,
    baselineCommit: BASELINE_COMMIT,
    baselineShort: BASELINE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    provenance: {
      before: beforeTree,
      after: afterTree,
      workingTree: {
        productTreeSha256: workingTree.sha256,
        fileCount: Object.keys(workingTree.files).length,
      },
    },
    scenario: {
      route: '#/games/snake',
      hash: SNAKE_DEBUG_URL,
      state: 'gameover settlement after a real Snake round',
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
      engine: 'chromium',
      screenshot: 'viewport screenshot (1440x1000 and 320x640)',
      viewports: VIEWPORTS,
      seededProgress: SEEDED_PROGRESS,
      progressStorageKey: ACHIEVEMENT_KEY,
      expectedUnlocks: EXPECTED_UNLOCKS,
      expectedUnlockTexts: EXPECTED_UNLOCK_TEXTS,
      expectedNextText: EXPECTED_NEXT_TEXT,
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

  const evidenceDir = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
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
