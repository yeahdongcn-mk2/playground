#!/usr/bin/env node
/**
 * Before / After visual evidence for the 2048 terminal settlement overlay
 * (Issue #1446 t2).
 *
 *   before: baseline main c4b081cd — the gameover overlay is only promoted to a
 *           viewport-fixed scroller at <=860px wide or <=720px tall; at
 *           1024x768 and 861x800 the finished card overflows the clipped square
 *           stage with no way to scroll to the bottom actions.
 *   after:  PR product commit — the gameover overlay is always a vertical flex
 *           scroller (centred when it fits, top-aligned and scrollable when it
 *           does not), while the viewport-fixed promotion stays behind the
 *           narrow/short breakpoint so the desktop side panel stays uncovered.
 *
 * Prepare both fixed archive trees from git archives on the host (the Before
 * baseline c4b081cd and the pinned After commit ef01db10), then run through
 * the container entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1446-t2-before .plan/plan-1446-t2-after
 *   git archive c4b081cd | tar -x -C .plan/plan-1446-t2-before
 *   git archive ef01db10 | tar -x -C .plan/plan-1446-t2-after
 *   npm run screenshots:container -- evidence/plan-1446-t2/capture.mjs \
 *     --after-commit ef01db10c42287115844dfe3753440baaac58c34
 *
 * `--after-commit` must equal the pinned After archive commit and is validated
 * before any tree is built. Both archive trees have pinned product-tree
 * sha256 and file count and are validated in prepareRoot before building; the
 * current working tree is never hashed or compared, so re-capture works on any
 * current main working tree. Both trees are built with vite + PWA generation,
 * served by vite preview and
 * rendered by real Chromium at seven viewports (1440x1000, 1280x720, 1024x768,
 * 861x800, 768x640, 667x375, 320x640). The scene is the deterministic 2048
 * stuck board with seeded achievement progress: gameover with the shared
 * achievement feedback (two unlocks + next badge), save action, challenge
 * action and restart row — the tallest settlement card. The After capture also
 * scrolls the 1024x768 and 861x800 in-stage overlay to the bottom to prove the
 * lower actions are reachable.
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

const SCRIPT_NAME = 'evidence/plan-1446-t2/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1446-t2';
const REPORT_NAME = 'capture-report.json';
const TEMP_DIR = '.plan/plan-1446-t2-captures';
const BEFORE_ROOT = '.plan/plan-1446-t2-before';
const AFTER_ROOT = '.plan/plan-1446-t2-after';
const BASELINE_COMMIT = 'c4b081cd85b10b1905ab2ecf950f925f6f528328';
const AFTER_COMMIT = 'ef01db10c42287115844dfe3753440baaac58c34';
const BEFORE_PRODUCT_TREE_SHA256 =
  '3e3397c521221c969f2cbc05cdb806c2260b7d9ae730b97d9492f0794d274455';
const AFTER_PRODUCT_TREE_SHA256 =
  '04f1fbabb20dd0039661ad95fb3555a371463624ac29f218ad0e35598acdb0f2';
const BEFORE_PRODUCT_FILE_COUNT = 161;
const AFTER_PRODUCT_FILE_COUNT = 161;
const DEFAULT_PREVIEW_PORT = 4646;
const SCHEME = 'dark';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const ACHIEVEMENT_KEY = 'playground:v1:achievement.progress';
/**
 * A fixed friend card carried by `?challenge=` so the settlement also shows
 * the compare block. That makes the finished card taller than the square
 * stage at 1024x768 and 861x800, which is exactly the overflow the fix must
 * keep reachable by scrolling.
 */
const CHALLENGE_CARD = {
  gameId: '2048',
  gameTitle: '2048',
  result: 'ended',
  primaryNumber: 100,
  secondaryNumbers: [256, 16],
  timeLabel: '2026-12-18 10:00',
  accent: '#fbbf24',
};
const CHALLENGE_CODE = Buffer.from(
  JSON.stringify({
    version: 1,
    gameId: '2048',
    seed: 135,
    config: { difficulty: 'normal' },
    card: CHALLENGE_CARD,
  }),
  'utf8',
).toString('base64url');
const GAME_HASH =
  '#/games/2048?debug=1&seed=135&board=' +
  encodeURIComponent('2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8') +
  `&challenge=${CHALLENGE_CODE}`;
const SEEDED_PROGRESS = {
  version: 1,
  plays: {
    snake: 0,
    tetris: 0,
    '2048': 9,
    breakout: 0,
    minesweeper: 0,
    'zhen-sha': 0,
  },
  dailyDays: 2,
};
const EXPECTED_UNLOCKS = ['2048.ten', 'plays-10'];
const EXPECTED_UNLOCK_TEXTS = ['新解锁：2048·十局', '新解锁：十局成就'];
const EXPECTED_NEXT_TEXT = '下一枚：贪食蛇·首局，还差 1 局';

const VIEWPORTS = Object.freeze([
  { name: '1440x1000', width: 1440, height: 1000, checkSidebar: true },
  { name: '1280x720', width: 1280, height: 720, checkSidebar: false },
  { name: '1024x768', width: 1024, height: 768, checkSidebar: true, inStageOverflow: true },
  { name: '861x800', width: 861, height: 800, checkSidebar: true, inStageOverflow: true },
  { name: '844x390', width: 844, height: 390, checkSidebar: false },
  { name: '768x640', width: 768, height: 640, checkSidebar: false },
  { name: '667x375', width: 667, height: 375, checkSidebar: false },
  { name: '320x640', width: 320, height: 640, checkSidebar: false },
]);

const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const afterCommitFlag = parseCommitFlagValue(process.argv.slice(2));
if (afterCommitFlag === null) {
  throw new Error(
    `Pass --after-commit ${AFTER_COMMIT} naming the pinned After archive commit (${AFTER_COMMIT.slice(0, 8)}).`,
  );
}
if (afterCommitFlag !== AFTER_COMMIT) {
  throw new Error(
    `--after-commit ${afterCommitFlag} does not match the pinned After archive commit ${AFTER_COMMIT}; ` +
      `the After tree is pinned to git archive ${AFTER_COMMIT.slice(0, 8)}. ` +
      `Pass ${AFTER_COMMIT} or update the pinned commit and digest together before re-capturing.`,
  );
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

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BASELINE_COMMIT : AFTER_COMMIT;
  const expectedSha256 =
    phase === 'before'
      ? BEFORE_PRODUCT_TREE_SHA256
      : AFTER_PRODUCT_TREE_SHA256;
  const expectedFileCount =
    phase === 'before'
      ? BEFORE_PRODUCT_FILE_COUNT
      : AFTER_PRODUCT_FILE_COUNT;
  const prepare =
    `mkdir -p ${displayRoot(root)} && git archive ${commit.slice(0, 8)} | ` +
    `tar -x -C ${displayRoot(root)}`;
  check(
    existsSync(join(root, 'package.json')),
    `Missing ${phase} product tree at ${displayRoot(root)}. Prepare it on the host with:\n  ${prepare}`,
  );
  const digest = computeProductTreeDigest(root, { prepareCommand: prepare });
  const fileCount = Object.keys(digest.files).length;
  check(
    digest.sha256 === expectedSha256 && fileCount === expectedFileCount,
    `${phase}: product tree at ${displayRoot(root)} has sha256 ${digest.sha256} ` +
      `(${String(fileCount)} files), expected the pinned ${commit.slice(0, 8)} ` +
      `tree ${expectedSha256} (${String(expectedFileCount)} files). ` +
      `Re-extract git archive ${commit.slice(0, 8)}.`,
  );
  return {
    commit,
    root: displayRoot(root),
    productTreeSha256: digest.sha256,
    fileCount,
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
  return `${phase}-2048-gameover-${viewportName}.png`;
}

function scrolledFileName(viewportName) {
  return `after-2048-gameover-${viewportName}-scrolled-bottom.png`;
}

async function seedProgress(context) {
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
    },
    { key: ACHIEVEMENT_KEY, value: JSON.stringify(SEEDED_PROGRESS) },
  );
}

async function waitForStatus(page, status, timeout = 10_000) {
  await page.waitForFunction(
    (expected) => window.__playground?.getState?.()?.status === expected,
    status,
    { timeout },
  );
}

async function playToSettlement(page, origin) {
  await page.goto(`${origin}/${GAME_HASH}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="2048-board"] canvas');
  await waitForStatus(page, 'playing');
  await page.locator('[data-testid="overlay"] [data-action="primary"]').click();
  await page.keyboard.press('ArrowLeft');
  await waitForStatus(page, 'gameover', 12_000);
  await page.waitForSelector('[data-testid="report-save-button"]');
  await page.waitForSelector('[data-testid="challenge-action"]');
  await page.waitForSelector('[data-testid="achievement-feedback"]');
  await page.waitForSelector('[data-testid="achievement-next"]');
  await page.waitForSelector('[data-testid="challenge-compare"]');
}

async function readProbe(page, { phase, viewport, scrolled }) {
  return page.evaluate(
    ({ phase, viewport, scrolled }) => {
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
          top: Math.round(box.top * 100) / 100,
          right: Math.round(box.right * 100) / 100,
          bottom: Math.round(box.bottom * 100) / 100,
          left: Math.round(box.left * 100) / 100,
        };
      };
      const root = document.documentElement;
      const gameRoot = document.querySelector('[data-testid="2048-game"]');
      const overlay = document.querySelector('[data-testid="overlay"]');
      const stage = document.querySelector('[data-testid="2048-stage"]');
      const card = overlay?.querySelector('.game-2048-overlay-card') ?? null;
      const overlayStyle =
        overlay === null ? null : window.getComputedStyle(overlay);
      const stageBox = rect(stage);
      const overlayBox = rect(overlay);
      const restartButton = document.querySelector(
        '[data-testid="restart-button"]',
      );
      const restartBox = rect(restartButton);
      let hitAtRestartCenter = null;
      if (restartButton !== null && restartBox !== null) {
        const hit = document.elementFromPoint(
          restartBox.x + restartBox.width / 2,
          restartBox.y + restartBox.height / 2,
        );
        hitAtRestartCenter = {
          testid: hit?.closest('[data-testid]')?.getAttribute('data-testid') ?? null,
          tag: hit?.tagName ?? null,
          insideRestart:
            hit === restartButton || (hit !== null && restartButton.contains(hit)),
        };
      }
      const feedback = document.querySelector(
        '[data-testid="achievement-feedback"]',
      );
      const next = document.querySelector('[data-testid="achievement-next"]');
      const unlockedItems = Array.from(
        document.querySelectorAll('[data-testid^="achievement-unlocked-"]'),
      );
      const actionButtons = Array.from(
        document.querySelectorAll(
          '[data-testid="overlay-actions"] button, [data-testid="overlay-actions"] a.button',
        ),
      ).map((button) => {
        const box = rect(button);
        return {
          testid: button.dataset.testid ?? button.dataset.action ?? '',
          text: text(button),
          box,
          height: box?.height ?? 0,
        };
      });
      const aria = restartButton?.getAttribute('aria-label') ?? '';
      return {
        phase,
        scrolled,
        viewport,
        viewportSize: { width: window.innerWidth, height: window.innerHeight },
        status: gameRoot?.getAttribute('data-status') ?? '',
        debugStatus: window.__playground?.getState?.()?.status ?? null,
        hash: window.location.hash,
        overlayTitle: text(
          document.querySelector('[data-testid="overlay-title"]'),
        ),
        overlayBody: text(document.querySelector('[data-testid="overlay-body"]')),
        overlayScore: text(
          document.querySelector('[data-testid="overlay-score"]'),
        ),
        overlayStyle: {
          position: overlayStyle?.position ?? null,
          overflowY: overlayStyle?.overflowY ?? null,
          display: overlayStyle?.display ?? null,
          padding: overlayStyle?.padding ?? null,
          touchAction: overlayStyle?.touchAction ?? null,
        },
        stageBox,
        overlayBox,
        cardBox: rect(card),
        stageZIndex:
          stage === null ? null : window.getComputedStyle(stage).zIndex,
        pageScroll: {
          width: root.scrollWidth,
          clientWidth: root.clientWidth,
          overflowX: root.scrollWidth - root.clientWidth,
          height: root.scrollHeight,
          clientHeight: root.clientHeight,
        },
        overlayScroll: {
          scrollTop: overlay?.scrollTop ?? null,
          scrollHeight: overlay?.scrollHeight ?? null,
          clientHeight: overlay?.clientHeight ?? null,
          scrollWidth: overlay?.scrollWidth ?? null,
          clientWidth: overlay?.clientWidth ?? null,
          overflowX:
            overlay === null ? null : overlay.scrollWidth - overlay.clientWidth,
        },
        challengeCompare: {
          box: rect(document.querySelector('[data-testid="challenge-compare"]')),
          text: text(document.querySelector('[data-testid="challenge-compare"]')),
        },
        feedback: {
          count: document.querySelectorAll('[data-testid="achievement-feedback"]').length,
          visible:
            feedback !== null &&
            rect(feedback) !== null &&
            rect(feedback).width > 0 &&
            rect(feedback).height > 0,
          box: rect(feedback),
          nextText: text(next),
          unlockedIds: unlockedItems.map(
            (item) => item.dataset.testid?.slice('achievement-unlocked-'.length) ?? '',
          ),
          unlockedTexts: unlockedItems.map((item) => text(item)),
        },
        restartButton: {
          box: restartBox,
          disabled: restartButton?.disabled ?? null,
          ariaLabel: aria,
          hitAtCenter: hitAtRestartCenter,
        },
        actionButtons,
      };
    },
    { phase, viewport, scrolled },
  );
}

async function scrollOverlay(page, overflowMode) {
  await page.evaluate((mode) => {
    const overlay = document.querySelector('[data-testid="overlay"]');
    if (!(overlay instanceof HTMLElement)) {
      throw new Error('overlay missing');
    }
    overlay.scrollTop = mode === 'bottom' ? overlay.scrollHeight : 0;
  }, overflowMode);
  await settleCapturePaint(page);
}

/**
 * Which side of the visible clip owns an in-stage fixed layer:
 * the stage box for the in-stage overlay, the viewport for a fixed overlay.
 */
function clipBoxFor(probe) {
  if (probe.overlayStyle.position === 'fixed') {
    return {
      top: 0,
      left: 0,
      right: probe.viewportSize.width,
      bottom: probe.viewportSize.height,
    };
  }
  return probe.stageBox;
}

function actionInsideClip(button, clip) {
  if (button.box === null || clip === null) {
    return false;
  }
  return (
    button.box.top >= clip.top - 0.5 &&
    button.box.left >= clip.left - 0.5 &&
    button.box.right <= clip.right + 0.5 &&
    button.box.bottom <= clip.bottom + 0.5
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
    await settleCapturePaint(page);

    const topProbe = await readProbe(page, {
      phase,
      viewport: viewport.name,
      scrolled: false,
    });
    const fileName = captureFileName(phase, viewport.name);
    await captureScreenshot(page, fileName, {
      engine: 'chromium',
      outputDir: resolve(CAPTURE_REPO_ROOT, TEMP_DIR),
      fullPage: false,
      stable: true,
    });
    const bytes = readFileSync(resolve(CAPTURE_REPO_ROOT, TEMP_DIR, fileName));
    const size = pngSize(bytes);
    const records = [
      {
        file: fileName,
        phase,
        viewport: viewport.name,
        viewportSize: { width: viewport.width, height: viewport.height },
        state: 'gameover top (scrollTop 0)',
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        probe: topProbe,
      },
    ];

    await scrollOverlay(page, 'bottom');
    const bottomProbe = await readProbe(page, {
      phase,
      viewport: viewport.name,
      scrolled: true,
    });

    if (viewport.inStageOverflow && phase === 'after') {
      const scrolledFile = scrolledFileName(viewport.name);
      await captureScreenshot(page, scrolledFile, {
        engine: 'chromium',
        outputDir: resolve(CAPTURE_REPO_ROOT, TEMP_DIR),
        fullPage: false,
        stable: true,
      });
      const scrolledBytes = readFileSync(
        resolve(CAPTURE_REPO_ROOT, TEMP_DIR, scrolledFile),
      );
      const scrolledSize = pngSize(scrolledBytes);
      records.push({
        file: scrolledFile,
        phase,
        viewport: viewport.name,
        viewportSize: { width: viewport.width, height: viewport.height },
        state: 'gameover scrolled to overlay bottom',
        png: { width: scrolledSize.width, height: scrolledSize.height },
        bytes: scrolledBytes.length,
        sha256: createHash('sha256').update(scrolledBytes).digest('hex'),
        probe: bottomProbe,
      });
    }

    const assertions = [];
    const assert = (name, condition, detail = '') => {
      assertions.push({ name, pass: Boolean(condition), detail });
      check(
        condition,
        `${phase} ${viewport.name} assertion "${name}" failed: ${detail}`,
      );
    };
    const fixedExpected = viewport.width <= 860 || viewport.height <= 720;
    assert('no-page-errors', errors.length === 0, errors.join(' | '));
    assert(
      'gameover',
      topProbe.status === 'gameover' &&
        topProbe.debugStatus === 'gameover',
      `dataset=${topProbe.status} debug=${String(topProbe.debugStatus)}`,
    );
    assert('route-hash', topProbe.hash === GAME_HASH, topProbe.hash);
    assert(
      'overlay-title',
      topProbe.overlayTitle === '新纪录！',
      topProbe.overlayTitle,
    );
    assert(
      'achievement-feedback',
      topProbe.feedback.count === 1 &&
        topProbe.feedback.visible &&
        JSON.stringify(topProbe.feedback.unlockedIds) ===
          JSON.stringify(EXPECTED_UNLOCKS) &&
        JSON.stringify(topProbe.feedback.unlockedTexts) ===
          JSON.stringify(EXPECTED_UNLOCK_TEXTS) &&
        topProbe.feedback.nextText === EXPECTED_NEXT_TEXT,
      JSON.stringify({
        count: topProbe.feedback.count,
        unlockedIds: topProbe.feedback.unlockedIds,
        unlockedTexts: topProbe.feedback.unlockedTexts,
        next: topProbe.feedback.nextText,
      }),
    );
    assert(
      'challenge-compare-visible',
      topProbe.challengeCompare.box !== null &&
        topProbe.challengeCompare.box.height > 0 &&
        topProbe.challengeCompare.text.includes('朋友'),
      JSON.stringify(topProbe.challengeCompare),
    );
    assert(
      'no-horizontal-overflow',
      topProbe.pageScroll.overflowX <= 1 &&
        typeof topProbe.overlayScroll.overflowX === 'number' &&
        topProbe.overlayScroll.overflowX <= 1,
      JSON.stringify({
        page: topProbe.pageScroll.overflowX,
        overlay: topProbe.overlayScroll.overflowX,
      }),
    );
    if (fixedExpected) {
      assert(
        'fixed-at-narrow-short',
        topProbe.overlayStyle.position === 'fixed' &&
          topProbe.stageZIndex === '30' &&
          topProbe.overlayStyle.overflowY === 'auto' &&
          topProbe.overlayStyle.padding === '12px',
        JSON.stringify({
          position: topProbe.overlayStyle.position,
          zIndex: topProbe.stageZIndex,
          overflowY: topProbe.overlayStyle.overflowY,
          padding: topProbe.overlayStyle.padding,
        }),
      );
    } else {
      // Before keeps the grid overlay clipped by the stage; After turns that
      // same in-stage overlay into a scrollable flex column.
      const expectedOverflowY = phase === 'before' ? 'visible' : 'auto';
      assert(
        'in-stage-at-wide-tall',
        topProbe.overlayStyle.position === 'absolute' &&
          topProbe.stageZIndex === 'auto' &&
          topProbe.overlayStyle.overflowY === expectedOverflowY,
        JSON.stringify({
          position: topProbe.overlayStyle.position,
          zIndex: topProbe.stageZIndex,
          overflowY: topProbe.overlayStyle.overflowY,
          expectedOverflowY,
        }),
      );
    }
    if (viewport.checkSidebar) {
      assert(
        'sidebar-restart-not-covered',
        topProbe.restartButton.box !== null &&
          topProbe.restartButton.disabled === false &&
          topProbe.restartButton.hitAtCenter !== null &&
          topProbe.restartButton.hitAtCenter.insideRestart === true,
        JSON.stringify(topProbe.restartButton),
      );
    }
    assert(
      'action-buttons-44px',
      topProbe.actionButtons.length >= 3 &&
        topProbe.actionButtons.every((button) => button.height >= 43.5),
      JSON.stringify(
        topProbe.actionButtons.map((button) => ({
          testid: button.testid,
          height: button.height,
        })),
      ),
    );

    const topClip = clipBoxFor(topProbe);
    const bottomClip = clipBoxFor(bottomProbe);
    const allActionsInTopFrame = topProbe.actionButtons.every((button) =>
      actionInsideClip(button, topClip),
    );
    const cardTopVisible = (probe, clip) =>
      probe.cardBox !== null && probe.cardBox.top >= clip.top - 0.5;
    const cardBottomVisible = (probe, clip) =>
      probe.cardBox !== null && probe.cardBox.bottom <= clip.bottom + 0.5;
    const clipHeight = (clip) => clip.bottom - clip.top;
    const cardNeedsScroll =
      topProbe.cardBox !== null && topProbe.cardBox.height > clipHeight(topClip) + 0.5;

    if (phase === 'before' && !fixedExpected) {
      // Baseline regression proof: the wide/tall in-stage overlay has no
      // scroll container (overflow: visible) and its finished card, taller
      // than the clipped square stage because of the compare block, cannot be
      // scrolled to its bottom: the bottom sits outside the stage clip.
      assert(
        'baseline-clips-without-scroll',
        topProbe.overlayStyle.position === 'absolute' &&
          topProbe.overlayStyle.overflowY === 'visible' &&
          cardNeedsScroll === true &&
          cardBottomVisible(bottomProbe, bottomClip) === false &&
          (bottomProbe.overlayScroll.scrollTop ?? 0) === 0,
        JSON.stringify({
          position: topProbe.overlayStyle.position,
          overflowY: topProbe.overlayStyle.overflowY,
          scrollTop: bottomProbe.overlayScroll.scrollTop,
          cardNeedsScroll,
          cardBox: topProbe.cardBox,
          stageBox: topProbe.stageBox,
          overlayBox: topProbe.overlayBox,
          compareBox: topProbe.challengeCompare.box,
        }),
      );
    }
    if (phase === 'after') {
      // The top of the card is visible at scrollTop 0; when the card is taller
      // than its clip, scrolling to the bottom brings the card bottom (compare
      // block included) inside the stage/viewport. That makes every action and
      // block reachable at every viewport.
      assert(
        'card-top-visible-at-top',
        cardTopVisible(topProbe, topClip),
        JSON.stringify({ cardBox: topProbe.cardBox, clip: topClip }),
      );
      if (cardNeedsScroll) {
        assert(
          'card-scroll-reveals-bottom',
          cardBottomVisible(bottomProbe, bottomClip) &&
            (bottomProbe.overlayScroll.scrollTop ?? 0) > 0,
          JSON.stringify({
            cardBottom: bottomProbe.cardBox?.bottom ?? null,
            clip: bottomClip,
            scrollTop: bottomProbe.overlayScroll.scrollTop,
            scrollHeight: bottomProbe.overlayScroll.scrollHeight,
            clientHeight: bottomProbe.overlayScroll.clientHeight,
          }),
        );
      } else {
        assert(
          'card-fits-in-frame',
          cardBottomVisible(topProbe, topClip),
          JSON.stringify({ cardBox: topProbe.cardBox, clip: topClip }),
        );
      }
      if (viewport.inStageOverflow) {
        assert(
          'in-stage-overlay-scrolls',
          bottomProbe.overlayStyle.position === 'absolute' &&
            cardNeedsScroll === true &&
            (bottomProbe.overlayScroll.scrollTop ?? 0) > 0,
          JSON.stringify({
            position: bottomProbe.overlayStyle.position,
            scrollTop: bottomProbe.overlayScroll.scrollTop,
            scrollHeight: bottomProbe.overlayScroll.scrollHeight,
            clientHeight: bottomProbe.overlayScroll.clientHeight,
            cardNeedsScroll,
          }),
        );
      }
    }

    const saved = JSON.parse(
      await page.evaluate(
        (key) => window.localStorage.getItem(key),
        ACHIEVEMENT_KEY,
      ),
    );
    assert(
      'progress-saved',
      saved?.plays?.['2048'] === 10,
      JSON.stringify(saved?.plays ?? null),
    );

    return {
      records,
      summary: {
        phase,
        viewport: viewport.name,
        fixedExpected,
        assertions,
        top: {
          overlayStyle: topProbe.overlayStyle,
          overlayScroll: topProbe.overlayScroll,
          cardBox: topProbe.cardBox,
          stageBox: topProbe.stageBox,
          allActionsInTopFrame,
          sidebarRestartHit: topProbe.restartButton.hitAtCenter,
        },
        bottom: {
          overlayScroll: bottomProbe.overlayScroll,
          cardBox: bottomProbe.cardBox,
          compareBox: bottomProbe.challengeCompare.box,
        },
      },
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
    const summaries = [];
    for (const viewport of VIEWPORTS) {
      const shot = await captureShot(browser, viewport, origin, phase);
      records.push(...shot.records);
      summaries.push(shot.summary);
    }
    return { records, summaries };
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

  const captures = [...before.records, ...after.records];
  const report = {
    script: SCRIPT_NAME,
    issue: 1446,
    subtask: 't2',
    title: '2048 terminal settlement overlay Before / After evidence (Issue #1446 t2)',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${AFTER_COMMIT}`,
    baselineCommit: BASELINE_COMMIT,
    baselineShort: BASELINE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    scenario: {
      route: '#/games/2048',
      hash: GAME_HASH,
      state: 'gameover settlement with achievement feedback, save, challenge and restart actions',
      theme: SCHEME,
      reducedMotion: 'reduce',
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
      engine: 'chromium',
      screenshot: 'viewport screenshot at every viewport',
      viewports: VIEWPORTS.map((viewport) => viewport.name),
      seededProgress: SEEDED_PROGRESS,
      progressStorageKey: ACHIEVEMENT_KEY,
      expectedUnlocks: EXPECTED_UNLOCKS,
      expectedUnlockTexts: EXPECTED_UNLOCK_TEXTS,
      expectedNextText: EXPECTED_NEXT_TEXT,
      scrolledEvidenceViewports: ['1024x768', '861x800'],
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
    viewports: [...before.summaries, ...after.summaries],
    rows: captures,
  };

  const evidenceDir = resolve(CAPTURE_REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceDir, { recursive: true });
  for (const capture of captures) {
    const target = join(evidenceDir, capture.file);
    const temp = `${target}.tmp`;
    writeFileSync(temp, readFileSync(resolve(CAPTURE_REPO_ROOT, TEMP_DIR, capture.file)));
    renameSync(temp, target);
  }
  const reportPath = join(evidenceDir, REPORT_NAME);
  writeFileSync(`${reportPath}.tmp`, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(`${reportPath}.tmp`, reportPath);
  console.log(
    `wrote ${captures.length} PNG captures and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
  );
} finally {
  await closeCaptureBrowser(browser);
}
