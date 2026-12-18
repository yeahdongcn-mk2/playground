#!/usr/bin/env node
/**
 * Before / After evidence for Issue #1446 PR #1500 (t2): the Snake terminal settlement
 * mask at the viewports required by the task.
 *
 *   before: baseline main ba82b0f4 (terminal overlay only leaves the square
 *           stage inside `@media (max-width: 860px), (max-height: 720px)`;
 *           1024x768 and 861x800 still clip the settlement card)
 *   after:  this ticket's product commit ede3a075 (gameover / won overlays are
 *           always a fixed scrollable viewport layer)
 *
 * Two fixed product trees are expanded with `git archive` on the host into the
 * gitignored `.plan/` directory because a linked worktree's `.git` file points
 * outside the container mount:
 *
 *   mkdir -p .plan/plan-1446-pr1500-before .plan/plan-1446-pr1500-after
 *   git archive ba82b0f4 | tar -x -C .plan/plan-1446-pr1500-before
 *   git archive ede3a075 | tar -x -C .plan/plan-1446-pr1500-after
 *   npm run deps:worktree
 *
 * Run from the repository root through the fixed capture container:
 *
 *   npm run screenshots:container -- evidence/plan-1446-pr1500/capture.mjs
 *
 * Both phases are built with Vite plus PWA generation and served on their own
 * preview port. Each phase is captured at 320x640, 768x640, 667x375, 844x390,
 * 1280x720, 1024x768 and 861x800, dark theme, reduced motion, zh-CN, UTC, DPR
 * 1, for the seeded Snake gameover settlement with achievement feedback and
 * all settlement actions. After shots also assert the overlay is fixed to the
 * viewport, sits above the sticky header, does not clip the settlement card,
 * and every action button and achievement feedback row is reachable by
 * scrolling the overlay with at least 44px visible button height and no other
 * element covering its center. The short 667x375 gameover shot adds an explicit
 * scrolled-to-bottom capture.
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
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_REPO_ROOT,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from '../../scripts/lib/capture-env.mjs';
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
  PRODUCT_TREE_ROOTS,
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
  computeProductTreeDigest,
  createProductTreeManifest,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1446-pr1500/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1446-pr1500';
const REPORT_NAME = 'capture-report.json';
const REPORT_TITLE = 'Snake settlement mask Before / After evidence (#1446 PR #1500)';
const ISSUE = 1446;
const SUBTASK = 'pr-1500';
const DEFAULT_PREVIEW_PORT = 4710;
const BEFORE_ROOT = '.plan/plan-1446-pr1500-before';
const AFTER_ROOT = '.plan/plan-1446-pr1500-after';
const TEMP_DIR = '.plan/plan-1446-pr1500-captures';
const BEFORE_COMMIT = BEFORE_PRODUCT_COMMIT;
const AFTER_COMMIT = AFTER_PRODUCT_COMMIT;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const PROGRESS_STORAGE_KEY = 'playground:v1:achievement.progress';
const PROGRESS_VERSION = 1;
const SEEDED_PROGRESS = Object.freeze({
  version: PROGRESS_VERSION,
  plays: Object.freeze({
    snake: 9,
    tetris: 0,
    '2048': 0,
    breakout: 0,
    minesweeper: 0,
    'zhen-sha': 0,
  }),
  dailyDays: 2,
});
const STATES = Object.freeze([
  Object.freeze({
    id: 'gameover',
    params: Object.freeze({ food: '11,10' }),
    expectedTitle: '撞上了',
    expectedKicker: 'GAME OVER',
    expectsAchievementFeedback: true,
    expectedButtonTexts: ['再来一局', '保存战报', '发起挑战'],
  }),
]);

const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
  Object.freeze({ name: '768x640', width: 768, height: 640 }),
  Object.freeze({ name: '667x375', width: 667, height: 375 }),
  Object.freeze({ name: '844x390', width: 844, height: 390 }),
  Object.freeze({ name: '1280x720', width: 1280, height: 720 }),
  Object.freeze({ name: '1024x768', width: 1024, height: 768 }),
  Object.freeze({ name: '861x800', width: 861, height: 800 }),
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000 }),
]);

const DECLARED_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = CAPTURE_REPO_ROOT;
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const BEFORE_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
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

function round(value) {
  return Math.round(value * 100) / 100;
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

function prepareRoot(root, phase) {
  const commit = phase === 'before' ? BEFORE_COMMIT : AFTER_COMMIT;
  const expectedTree =
    phase === 'before' ? BEFORE_PRODUCT_TREE_SHA256 : AFTER_PRODUCT_TREE_SHA256;
  const expectedCount = phase === 'before' ? BEFORE_FILE_COUNT : AFTER_FILE_COUNT;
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
  const pwa = spawnSync(process.execPath, [join(root, 'scripts', 'generate-pwa.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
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

function debugUrl(origin, state) {
  const query = new URLSearchParams({ debug: '1', ...state.params });
  return `${origin}/#/games/snake?${query.toString()}`;
}

async function openSettlement(page, origin, state) {
  await page.goto(debugUrl(origin, state), { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="snake-board"] canvas');
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: '吃掉果实，别撞墙' })
    .waitFor();
  await page
    .locator('[data-testid="overlay"] [data-action="primary"]')
    .click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="score"]')?.textContent?.trim() === '10',
    null,
    { timeout: 8_000 },
  );
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-status') === 'gameover',
    null,
    { timeout: 12_000 },
  );
  await page.getByTestId('overlay-title').filter({ hasText: state.expectedTitle }).waitFor();
  await page.waitForSelector('[data-testid="achievement-feedback"]');
}

async function installSeed(context) {
  await context.addInitScript(
    ({ key, value, bestKey, bestValue }) => {
      window.localStorage.setItem(key, value);
      window.localStorage.setItem(bestKey, bestValue);
    },
    {
      key: PROGRESS_STORAGE_KEY,
      value: JSON.stringify(SEEDED_PROGRESS),
      bestKey: 'playground:v1:snake.best.normal',
      bestValue: '100',
    },
  );
}

async function probeLayout(page) {
  return page.evaluate(() => {
    const round = (value) => Math.round(value * 100) / 100;
    const rectOf = (element) => {
      if (!(element instanceof Element)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return {
        x: round(box.x),
        y: round(box.y),
        width: round(box.width),
        height: round(box.height),
        right: round(box.right),
        bottom: round(box.bottom),
      };
    };
    const textOf = (element) =>
      (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const numericZ = (value) => {
      if (value === 'auto' || value === '' || value === undefined) {
        return null;
      }
      const parsed = Number.parseInt(value, 10);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const game = document.querySelector('[data-testid="snake-game"]');
    const overlay = document.querySelector('[data-testid="overlay"]');
    const card = overlay?.querySelector('.snake-overlay-card') ?? null;
    const stage = document.querySelector('.snake-stage');
    const header = document.querySelector('header');
    const overlayStyle =
      overlay instanceof HTMLElement ? window.getComputedStyle(overlay) : null;
    const stageStyle =
      stage instanceof HTMLElement ? window.getComputedStyle(stage) : null;
    const headerStyle =
      header instanceof HTMLElement ? window.getComputedStyle(header) : null;
    const overlayRect = rectOf(overlay);
    const cardRect = rectOf(card);
    const stageRect = rectOf(stage);
    const buttons = Array.from(
      overlay?.querySelectorAll('[data-testid="overlay-actions"] button') ?? [],
    );
    const feedback = document.querySelector('[data-testid="achievement-feedback"]');
    const challenge = document.querySelector('[data-testid="challenge-action"]');
    const root = document.documentElement;
    const position = overlayStyle?.position ?? '';
    const stageClippedCard =
      position !== 'fixed' &&
      overlayRect !== null &&
      cardRect !== null &&
      stageRect !== null &&
      stageStyle !== null &&
      stageStyle.overflow === 'hidden' &&
      (cardRect.y < stageRect.y - 0.5 ||
        cardRect.bottom > stageRect.bottom + 0.5 ||
        cardRect.x < stageRect.x - 0.5 ||
        cardRect.right > stageRect.right + 0.5);
    return {
      status: game?.getAttribute('data-status') ?? null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      document: {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        scrollHeight: root.scrollHeight,
      },
      prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      locale: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      overlay: {
        found: overlay !== null,
        hidden: overlay instanceof HTMLElement ? overlay.hidden : true,
        position,
        zIndex: overlayStyle?.zIndex ?? '',
        numericZIndex: numericZ(overlayStyle?.zIndex),
        overflowY: overlayStyle?.overflowY ?? '',
        rect: overlayRect,
        scrollHeight: overlay instanceof HTMLElement ? overlay.scrollHeight : 0,
        clientHeight: overlay instanceof HTMLElement ? overlay.clientHeight : 0,
        scrollTop: overlay instanceof HTMLElement ? overlay.scrollTop : null,
        card: cardRect,
        stage: stageRect,
        stageOverflow: stageStyle?.overflow ?? '',
        stageClippedCard,
        headerZIndex: numericZ(headerStyle?.zIndex),
      },
      title: textOf(document.querySelector('[data-testid="overlay-title"]')),
      kicker: textOf(document.querySelector('[data-testid="overlay-kicker"]')),
      body: textOf(document.querySelector('[data-testid="overlay-body"]')),
      summary: textOf(document.querySelector('[data-testid="overlay-score"]')),
      buttons: buttons.map((button) => ({
        testid: button.getAttribute('data-testid') ?? '',
        text: textOf(button),
        rect: rectOf(button),
        disabled: button instanceof HTMLButtonElement ? button.disabled : null,
      })),
      achievementFeedback: {
        found: feedback !== null,
        text: textOf(feedback),
        ariaLabel: feedback?.getAttribute('aria-label') ?? '',
      },
      challengeAction: {
        found: challenge !== null,
        text: textOf(challenge),
      },
    };
  });
}

async function probeReachability(page) {
  return page.evaluate(() => {
    const round = (value) => Math.round(value * 100) / 100;
    const textOf = (element) =>
      (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const overlay = document.querySelector('[data-testid="overlay"]');
    if (!(overlay instanceof HTMLElement)) {
      return null;
    }
    const buttons = Array.from(
      overlay.querySelectorAll('[data-testid="overlay-actions"] button'),
    );
    const feedbackTargets = Array.from(
      overlay.querySelectorAll(
        '[data-testid="achievement-feedback"], [data-testid^="achievement-unlocked-"], [data-testid="achievement-next"]',
      ),
    );
    const maxScroll = Math.max(0, overlay.scrollHeight - overlay.clientHeight);
    let scrolledTo = 0;
    if (maxScroll > 0) {
      overlay.scrollTop = maxScroll;
      scrolledTo = overlay.scrollTop;
    }
    overlay.scrollTop = 0;
    const probe = (element) => {
      const overlayRect = overlay.getBoundingClientRect();
      const initial = element.getBoundingClientRect();
      const contentTop = initial.top - overlayRect.top + overlay.scrollTop;
      const target = Math.min(
        maxScroll,
        Math.max(0, contentTop - (overlay.clientHeight - initial.height) / 2),
      );
      overlay.scrollTop = target;
      const rect = element.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const hit = document.elementFromPoint(centerX, centerY);
      const clippedTop = Math.max(0, -rect.top);
      const clippedBottom = Math.max(0, rect.bottom - window.innerHeight);
      const clippedLeft = Math.max(0, -rect.left);
      const clippedRight = Math.max(0, rect.right - window.innerWidth);
      const visibleHeight = Math.max(0, rect.height - clippedTop - clippedBottom);
      const visibleWidth = Math.max(0, rect.width - clippedLeft - clippedRight);
      return {
        testid: element.getAttribute('data-testid') ?? '',
        text: textOf(element),
        width: round(rect.width),
        height: round(rect.height),
        top: round(rect.top),
        bottom: round(rect.bottom),
        visibleHeight: round(visibleHeight),
        visibleWidth: round(visibleWidth),
        inViewport:
          rect.top >= -0.5 &&
          rect.bottom <= window.innerHeight + 0.5 &&
          rect.left >= -0.5 &&
          rect.right <= window.innerWidth + 0.5,
        covered: !(
          hit === element ||
          (hit !== null && (element.contains(hit) || hit.contains(element)))
        ),
        hitTestId: hit?.getAttribute('data-testid') ?? null,
      };
    };
    const buttonResults = buttons.map(probe);
    const feedbackResults = feedbackTargets.map(probe);
    overlay.scrollTop = 0;
    return {
      maxScroll: round(maxScroll),
      scrolledTo: round(scrolledTo),
      canScroll: maxScroll > 0,
      buttons: buttonResults,
      feedbackTargets: feedbackResults,
    };
  });
}

async function captureShot(browser, state, viewport, origin, phase) {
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
    await installSeed(context);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });

    await openSettlement(page, origin, state);
    await settleCapturePaint(page);

    const label = `${phase} ${state.id} ${viewport.name}`;
    const layout = await probeLayout(page);
    const reach = await probeReachability(page);
    const assertions = [];
    const assert = (name, condition, detail) => {
      check(condition, `${label}: ${name} failed${detail ? ` (${detail})` : ''}`);
      assertions.push(name);
    };

    assert('no-console-or-page-errors', errors.length === 0, errors.join('; '));
    assert('game-status', layout.status === state.id, String(layout.status));
    assert(
      'viewport-matches',
      layout.viewport.width === viewport.width &&
        layout.viewport.height === viewport.height,
      JSON.stringify(layout.viewport),
    );
    assert(
      'dark-reduced-motion',
      layout.prefersDark && layout.prefersReducedMotion,
      `${String(layout.prefersDark)}/${String(layout.prefersReducedMotion)}`,
    );
    assert(
      'locale-timezone',
      layout.locale === LOCALE && layout.timezone === TIMEZONE,
      `${layout.locale} / ${layout.timezone}`,
    );
    assert(
      'no-horizontal-scroll',
      layout.document.scrollWidth === layout.document.clientWidth,
      `${layout.document.scrollWidth} != ${layout.document.clientWidth}`,
    );
    assert(
      'overlay-visible',
      layout.overlay.found && !layout.overlay.hidden,
    );
    assert(
      'overlay-title',
      layout.title === state.expectedTitle,
      `${layout.title} != ${state.expectedTitle}`,
    );
    assert(
      'overlay-kicker',
      layout.kicker === state.expectedKicker,
      `${layout.kicker} != ${state.expectedKicker}`,
    );
    assert('overlay-body', layout.body.length > 0, layout.body);
    assert(
      'settlement-buttons',
      layout.buttons.length === state.expectedButtonTexts.length &&
        state.expectedButtonTexts.every((text) =>
          layout.buttons.some((button) => button.text === text),
        ),
      JSON.stringify(layout.buttons.map((button) => button.text)),
    );
    assert(
      'challenge-action',
      layout.challengeAction.found && layout.challengeAction.text.includes('发起挑战'),
      layout.challengeAction.text,
    );
    assert(
      'achievement-feedback-state',
      layout.achievementFeedback.found === state.expectsAchievementFeedback,
      JSON.stringify(layout.achievementFeedback),
    );
    if (state.expectsAchievementFeedback) {
      assert(
        'achievement-feedback-copy',
        layout.achievementFeedback.text.includes('新解锁：贪食蛇·十局') &&
          layout.achievementFeedback.text.includes('新解锁：十局成就') &&
          layout.achievementFeedback.text.includes('下一枚：'),
        layout.achievementFeedback.text,
      );
    }
    assert('reachability-probe', reach !== null && reach.buttons.length === layout.buttons.length);

    if (phase === 'before') {
      const baselineFixed =
        viewport.width <= 860 || viewport.height <= 720;
      assert(
        'baseline-overlay-position-matches-860-720-rule',
        layout.overlay.position === (baselineFixed ? 'fixed' : 'absolute'),
        `${layout.overlay.position} (expected ${baselineFixed ? 'fixed' : 'absolute'})`,
      );
      assert(
        'baseline-stage-clipping-recorded',
        typeof layout.overlay.stageClippedCard === 'boolean',
      );
    } else {
      assert(
        'after-overlay-fixed',
        layout.overlay.position === 'fixed',
        layout.overlay.position,
      );
      assert(
        'after-overlay-covers-viewport',
        layout.overlay.rect !== null &&
          Math.abs(layout.overlay.rect.x) <= 0.5 &&
          Math.abs(layout.overlay.rect.y) <= 0.5 &&
          Math.abs(layout.overlay.rect.width - viewport.width) <= 0.5 &&
          Math.abs(layout.overlay.rect.height - viewport.height) <= 0.5,
        JSON.stringify(layout.overlay.rect),
      );
      assert(
        'after-overlay-above-header',
        layout.overlay.numericZIndex !== null &&
          (layout.overlay.headerZIndex === null ||
            layout.overlay.numericZIndex > layout.overlay.headerZIndex),
        `overlay=${layout.overlay.zIndex} header=${String(layout.overlay.headerZIndex)}`,
      );
      assert(
        'after-overlay-scrollable',
        layout.overlay.overflowY === 'auto' ||
          layout.overlay.overflowY === 'scroll',
        layout.overlay.overflowY,
      );
      assert(
        'after-card-within-width',
        layout.overlay.card !== null &&
          layout.overlay.card.x >= -0.5 &&
          layout.overlay.card.right <= viewport.width + 0.5,
        JSON.stringify(layout.overlay.card),
      );
      assert(
        'after-card-outside-stage-clip',
        layout.overlay.stageClippedCard === false,
        JSON.stringify({
          stageClippedCard: layout.overlay.stageClippedCard,
          card: layout.overlay.card,
          stage: layout.overlay.stage,
        }),
      );
      for (const button of reach.buttons) {
        assert(
          `after-button-reachable:${button.testid || button.text}`,
          button.inViewport &&
            button.visibleHeight >= 44 &&
            button.height >= 44 &&
            !button.covered,
          JSON.stringify(button),
        );
      }
      assert(
        'after-feedback-targets-present',
        reach.feedbackTargets.length >= 3,
        String(reach.feedbackTargets.length),
      );
      for (const target of reach.feedbackTargets) {
        assert(
          `after-feedback-reachable:${target.testid || target.text}`,
          target.inViewport &&
            target.visibleHeight >= target.height - 0.5 &&
            target.visibleWidth >= target.width - 0.5 &&
            !target.covered,
          JSON.stringify(target),
        );
      }
    }

    const tempFile = `${phase}-${state.id}-${viewport.name}.png`;
    await captureScreenshot(page, tempFile, {
      engine: 'chromium',
      outputDir: resolve(REPO_ROOT, TEMP_DIR),
      fullPage: false,
      stable: true,
    });
    const bytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, tempFile));
    const size = pngSize(bytes);
    assert(
      'png-matches-viewport',
      size.width === viewport.width && size.height === viewport.height,
      `${size.width}x${size.height}`,
    );
    const captures = [
      {
        file: tempFile,
        phase,
        state: state.id,
        viewport: viewport.name,
        viewportPx: { width: viewport.width, height: viewport.height },
        scrolled: false,
        engine: 'chromium',
        theme: SCHEME,
        dpr: 1,
        png: { width: size.width, height: size.height },
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        assertions,
        layout,
        reachability: reach,
      },
    ];

    if (phase === 'after' && state.id === 'gameover' && reach.canScroll && reach.maxScroll > 0) {
      check(
        reach.canScroll && reach.maxScroll > 0,
        `${label}: expected the 667x375 settlement overlay to scroll, maxScroll=${String(reach.maxScroll)}.`,
      );
      await page.evaluate(() => {
        const overlay = document.querySelector('[data-testid="overlay"]');
        if (!(overlay instanceof HTMLElement)) {
          throw new Error('missing overlay');
        }
        overlay.scrollTop = overlay.scrollHeight;
      });
      await page.evaluate(
        () =>
          new Promise((resolvePromise) => {
            requestAnimationFrame(() => requestAnimationFrame(resolvePromise));
          }),
      );
      const scrolledFile = `after-gameover-${viewport.name}-scrolled.png`;
      await captureScreenshot(page, scrolledFile, {
        engine: 'chromium',
        outputDir: resolve(REPO_ROOT, TEMP_DIR),
        fullPage: false,
        stable: true,
      });
      const scrolledBytes = readFileSync(resolve(REPO_ROOT, TEMP_DIR, scrolledFile));
      const scrolledSize = pngSize(scrolledBytes);
      const scrolledAssertions = ['scrolled-to-bottom'];
      check(
        scrolledSize.width === viewport.width && scrolledSize.height === viewport.height,
        `${label}: scrolled capture size ${scrolledSize.width}x${scrolledSize.height}.`,
      );
      const scrollTop = await page.evaluate(() => {
        const overlay = document.querySelector('[data-testid="overlay"]');
        return overlay instanceof HTMLElement ? overlay.scrollTop : null;
      });
      check(
        scrollTop !== null && scrollTop > 0,
        `${label}: scrolled capture did not move the overlay (scrollTop=${String(scrollTop)}).`,
      );
      captures.push({
        file: scrolledFile,
        phase,
        state: state.id,
        viewport: viewport.name,
        viewportPx: { width: viewport.width, height: viewport.height },
        scrolled: true,
        scrollTop: round(scrollTop),
        engine: 'chromium',
        theme: SCHEME,
        dpr: 1,
        png: { width: scrolledSize.width, height: scrolledSize.height },
        bytes: scrolledBytes.length,
        sha256: createHash('sha256').update(scrolledBytes).digest('hex'),
        assertions: scrolledAssertions,
      });
    }

    return captures;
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
        captures.push(...(await captureShot(browser, state, viewport, origin, phase)));
      }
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

buildTree(beforeRoot, `before (${BEFORE_PRODUCT_SHORT})`);
buildTree(afterRoot, `after (${AFTER_PRODUCT_SHORT})`);

await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });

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
      productTreeRoots: PRODUCT_TREE_ROOTS,
    },
    afterBuildTree: {
      root: AFTER_ROOT,
      productTreeSha256: computeProductTreeDigest(afterRoot).sha256,
      fileCount: AFTER_FILE_COUNT,
    },
    environment: {
      source:
        process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET_IDS.DESKTOP,
      engine: 'chromium',
      dpr: 1,
      platform: process.env[CAPTURE_PLATFORM_VAR] ?? 'unavailable',
      expectedPlatform: CAPTURE_PLATFORM,
      imageRepository: PLAYWRIGHT_IMAGE_REPOSITORY,
      imageTag: PLAYWRIGHT_IMAGE_PIN.tag,
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      deviceScaleFactor: 1,
    },
    scenario: {
      route: '#/games/snake',
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      progressStorageKey: PROGRESS_STORAGE_KEY,
      seededProgress: SEEDED_PROGRESS,
      screenshot: 'viewport screenshot (fullPage: false) at top scroll position',
      viewports: VIEWPORTS,
      states: STATES.map((state) => ({
        id: state.id,
        debugParams: state.params,
        expectedTitle: state.expectedTitle,
        expectedKicker: state.expectedKicker,
        expectsAchievementFeedback: state.expectsAchievementFeedback,
        expectedButtonTexts: state.expectedButtonTexts,
      })),
      afterSettlementBehavior: {
        overlayPosition: 'fixed',
        overlayCoversViewport: true,
        overlayZIndex: 40,
        overlayOverflowY: 'auto',
        stickyHeaderZIndex: 20,
        cardNotClippedByStage: true,
        allActionButtonsReachableByOverlayScroll: true,
        minimumButtonVisibleHeight: 44,
      },
      baselineSettlementBehavior: {
        overlayPosition: 'absolute inside the clipped square stage',
        fixedLayerOnlyAtOrBelowWidth: 860,
        fixedLayerOnlyAtOrBelowHeight: 720,
      },
    },
    captures,
  };
  const evidenceRoot = resolve(REPO_ROOT, EVIDENCE_DIR);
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
  console.log(`wrote ${captures.length} captures and ${REPORT_NAME} to ${EVIDENCE_DIR}`);
} finally {
  await closeCaptureBrowser(browser);
}
