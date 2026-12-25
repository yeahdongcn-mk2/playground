#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #814: the Snake settlement at
 * 320×640 is clipped by the square, `overflow: hidden` stage on the baseline
 * (`6b4bbe3e`) and becomes a fixed, vertically scrollable layer on the After
 * tree.
 *
 * Both phases build their own fixed tree inside the fixed Playwright container:
 *
 * - Before: `6b4bbe3e`, the defect version (main at the task start), extracted
 *   by the caller into `.plan/plan-814-before`.
 * - After: the main-reachable baseline `7d930b42` extracted into
 *   `.plan/plan-814-after`, plus the in-repo `after-product.patch` whose
 *   resulting product tree is identical to the historical PR branch commit
 *   `ca38c3aa`.
 *
 * Provenance is verified by pinned product-tree digests in `provenance.mjs`
 * rather than `git rev-parse HEAD`: a linked worktree's `.git` file points at a
 * common gitdir outside the container mount, so git is not available while the
 * screenshots are taken. A different checkout or a dirty product file (including
 * a root `.env*` Vite would read) changes the digest and aborts before anything
 * is built.
 *
 * Every screenshot is one real 320×640 viewport capture of the real game:
 * DPR 1, dark colour scheme, `reducedMotion: reduce`, `zh-CN`, seed 6. The
 * challenge link is built ahead of time with the product's own
 * `encodeChallengeLink`; its friend card is the shared `challenge.spec.ts`
 * fixture (lost, 0 points, `2026-12-06 12:00`). Both phases open that same
 * link, press「开始游戏」and wait for the seeded round to eat the fruit in
 * front of the snake and hit the wall. The ordinary settlement uses the same
 * seed and the same start / crash sequence through the `?debug=1&seed=6` seam.
 *
 * The report records the URL, scroll geometry, every settlement action and the
 * comparison block, each `elementFromPoint` result, page errors and horizontal
 * overflow. Before asserts that the comparison block is clipped by the stage
 * (its centre cannot be hit); After asserts that the block and the three
 * settlement actions are reachable by scrolling inside the fixed overlay.
 *
 * Usage (see README.md for the extraction steps):
 *
 *   npm run screenshots:container -- evidence/plan-814/capture.mjs \
 *     --after-commit 7d930b422a1cf1e25f3d06f3b31b5a3c3e59102f
 *
 * `--after-commit` must equal the pinned main-reachable baseline `7d930b42`; any
 * other value is rejected before the build. Both extracted trees must match
 * their pinned product-tree digests (After after applying `after-product.patch`);
 * the current checkout is never built as After.
 *
 * A failing assertion removes every temporary file and never renames anything
 * over committed evidence; the PNGs are published only after all four captures
 * and their assertions passed.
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
import { join, resolve } from 'node:path';
import {
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
} from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  closeCaptureBrowser,
  createDesktopContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPortPair,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE_SHA256,
  BASELINE_PRODUCT_COMMIT,
  BASELINE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertProductTree,
  assertRecordedAfterCommit,
} from './provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-814/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-814';
const DEFAULT_PREVIEW_PORT = 4210;
const DEFAULT_BEFORE_ROOT = '.plan/plan-814-before';
const DEFAULT_AFTER_ROOT = '.plan/plan-814-after';
const AFTER_PATCH = `${EVIDENCE_DIR}/after-product.patch`;

/** Task-start main. This is the defect version, not a mockup. */
const BASELINE_SHORT = BASELINE_PRODUCT_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_PRODUCT_COMMIT.slice(0, 8);

/** The shared `tests/e2e/challenge.spec.ts` fixture seed. */
const SEED = 6;
/** Seed 6 puts the first fruit directly in front of the starting snake. */
const REPLAY_SCORE = 10;
const FRIEND_SCORE = 0;

const VIEWPORT = Object.freeze({
  label: '320x640',
  width: 320,
  height: 640,
  deviceScaleFactor: 1,
});

const SCENARIOS = Object.freeze(['settlement', 'challenge']);
const PHASES = Object.freeze(['before', 'after']);
const SETTLE_MS = 300;

const ORDINARY_HASH = `#/games/snake?debug=1&seed=${SEED}`;

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];

/**
 * Explicit After product commit, read from `--after-commit <sha>` or
 * `--after-commit=<sha>`.
 *
 * An absent option stays `null` so `assertRecordedAfterCommit` can report the
 * missing mandatory flag; an empty or malformed value throws here, before the
 * Before tree is prepared or anything is built.
 */
const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    DECLARED_CAPTURE_TARGETS,
    DEFAULT_PREVIEW_PORT,
  );
}

const ENGINE = parseCaptureEngine(ARGS);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const { port: AFTER_PORT, pairedPort: BEFORE_PORT } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

function pageUrl(origin, hash) {
  return `${origin}/${hash}`;
}

/**
 * Load the product's own challenge codec.
 *
 * `capture.mjs` runs through plain `node`, while the codec is TypeScript with
 * extensionless internal imports, so register the repository's `tsx` loader
 * just for this dynamic import. The link is therefore constructed by the same
 * `encodeChallengeLink` the game uses, not re-implemented here.
 */
async function loadProductCodec() {
  const { register } = await import('tsx/esm/api');
  register();
  const link = await import('../../src/share/challenge-link.ts');
  const report = await import('../../src/games/snake/report.ts');
  return {
    encodeChallengeLink: link.encodeChallengeLink,
    decodeChallengeLink: link.decodeChallengeLink,
    reportTitle: report.SNAKE_REPORT_SUMMARY_TITLE,
    reportAccent: report.SNAKE_REPORT_SUMMARY_ACCENT,
  };
}

/** Friend card from the shared e2e challenge fixture. */
function friendCard(codec) {
  return {
    gameId: 'snake',
    gameTitle: codec.reportTitle,
    result: 'lost',
    primaryNumber: FRIEND_SCORE,
    secondaryNumbers: [3, 150],
    timeLabel: '2026-12-06 12:00',
    accent: codec.reportAccent,
  };
}

function challengeHash(codec) {
  const code = codec.encodeChallengeLink({
    gameId: 'snake',
    seed: SEED,
    config: { difficulty: 'normal' },
    card: friendCard(codec),
  });
  const decoded = codec.decodeChallengeLink(code);
  if (!decoded.ok) {
    throw new Error(`the product codec rejected its own challenge fixture: ${decoded.message}`);
  }
  if (decoded.seed !== SEED || decoded.card.primaryNumber !== FRIEND_SCORE) {
    throw new Error('the encoded challenge fixture does not carry seed 6 / 0 points');
  }
  return `#/games/snake?challenge=${code}`;
}

/** Point an extracted tree at this checkout's node_modules (same lockfile). */
function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  const target = join(REPO_ROOT, 'node_modules');
  try {
    const stats = lstatSync(link);
    if (!stats.isSymbolicLink()) {
      return;
    }
    if (readlinkSync(link) === target) {
      return;
    }
    unlinkSync(link);
  } catch {
    // Missing link: create it below.
  }
  symlinkSync(target, link, 'dir');
}

function prepareBeforeRoot(beforeRoot) {
  if (!existsSync(join(beforeRoot, 'package.json'))) {
    throw new Error(
      `Before worktree ${beforeRoot} is missing. Prepare the task baseline first:\n` +
        `  mkdir -p ${DEFAULT_BEFORE_ROOT}\n` +
        `  git archive ${BASELINE_SHORT} | tar -x -C ${DEFAULT_BEFORE_ROOT}`,
    );
  }
  assertProductTree(beforeRoot, BASELINE_PRODUCT_TREE_SHA256, `Before (${BASELINE_SHORT})`);
  linkSharedDependencies(beforeRoot);
}

function prepareAfterRoot(afterRoot) {
  if (!existsSync(join(afterRoot, 'package.json'))) {
    throw new Error(
      `After worktree ${afterRoot} is missing. Prepare the pinned product tree first:\n` +
        `  mkdir -p ${DEFAULT_AFTER_ROOT}\n` +
        `  git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C ${DEFAULT_AFTER_ROOT}\n` +
        `  git apply --directory=${DEFAULT_AFTER_ROOT} ${AFTER_PATCH}`,
    );
  }
  assertProductTree(afterRoot, AFTER_PRODUCT_TREE_SHA256, `After (${AFTER_SHORT})`);
  linkSharedDependencies(afterRoot);
}

function buildTree(root, label) {
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm ci or npm run deps:worktree.`);
  }
  console.log(`building ${label}: ${root}`);
  execFileSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
}

function startPreview(root, port) {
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
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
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

function viewportContextOptions() {
  return {
    viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
    deviceScaleFactor: VIEWPORT.deviceScaleFactor,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  };
}

async function nextPaint(page) {
  await page.evaluate(
    () =>
      new Promise((resolvePaint) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolvePaint(null)));
      }),
  );
}

async function waitForSnakeReady(page) {
  await page.getByTestId('snake-game').waitFor({ state: 'visible', timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-status') === 'ready',
    undefined,
    { timeout: 20_000 },
  );
  await page.waitForFunction(
    () => {
      const button = document.querySelector(
        '[data-testid="overlay"] [data-action="primary"]',
      );
      return button instanceof HTMLButtonElement && !button.disabled;
    },
    undefined,
    { timeout: 20_000 },
  );
}

/**
 * Start the seeded round and wait for the fixed crash.
 *
 * The opening snake faces right and seed 6 places the first fruit one cell to
 * the right, so simply starting the round eats exactly one fruit and then hits
 * the right wall. That is the same start / crash sequence as the challenge
 * fixture in `tests/e2e/challenge.spec.ts`.
 */
async function playFixedRound(page) {
  await waitForSnakeReady(page);
  await page
    .getByTestId('overlay')
    .getByRole('button', { name: '开始游戏' })
    .click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-status') === 'gameover',
    undefined,
    { timeout: 20_000 },
  );
  await page.getByTestId('report-save-button').waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByTestId('challenge-button').waitFor({ state: 'visible', timeout: 10_000 });
}

async function waitForChallengeCompare(page) {
  const compare = page.getByTestId('challenge-compare-view');
  await compare.waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForFunction(
    () => {
      const block = document.querySelector('[data-testid="challenge-compare-view"]');
      return block !== null && (block.textContent ?? '').includes('朋友');
    },
    undefined,
    { timeout: 10_000 },
  );
}

/**
 * Snapshot the settlement geometry, styles and visible text.
 *
 * `boxes` are taken at the screenshot scroll position; `styles` describes the
 * overlay / stage stacking and scrolling so the report can distinguish the
 * clipped absolute baseline from the fixed, scrollable fix.
 */
async function readScene(page) {
  return page.evaluate(() => {
    const query = (selector) => document.querySelector(selector);
    const text = (element) => element?.textContent?.trim() ?? null;
    const box = (element) => {
      if (element === null) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      const roundValue = (value) => Math.round(value * 100) / 100;
      return {
        x: roundValue(rect.x),
        y: roundValue(rect.y),
        width: roundValue(rect.width),
        height: roundValue(rect.height),
        right: roundValue(rect.right),
        bottom: roundValue(rect.bottom),
      };
    };
    const style = (element, property) =>
      element === null ? null : getComputedStyle(element)[property];

    const overlay = query('[data-testid="overlay"]');
    const stage = query('.snake-stage');
    const card = query('.snake-overlay-card');
    const compare = query('[data-testid="challenge-compare-view"]');
    const replay = query('[data-testid="overlay"] [data-action="primary"]');
    const save = query('[data-testid="report-save-button"]');
    const challenge = query('[data-testid="challenge-button"]');

    return {
      status: query('[data-testid="snake-game"]')?.getAttribute('data-status') ?? null,
      overlayKicker: text(query('[data-testid="overlay-kicker"]')),
      overlayTitle: text(query('[data-testid="overlay-title"]')),
      overlayBody: text(query('[data-testid="overlay-body"]')),
      overlayScore: text(query('[data-testid="overlay-score"]')),
      boxes: {
        stage: box(stage),
        overlay: box(overlay),
        card: box(card),
        compare: box(compare),
        replay: box(replay),
        save: box(save),
        challenge: box(challenge),
      },
      styles: {
        overlayPosition: style(overlay, 'position'),
        overlayDisplay: style(overlay, 'display'),
        overlayOverflowX: style(overlay, 'overflowX'),
        overlayOverflowY: style(overlay, 'overflowY'),
        overlayZIndex: style(overlay, 'zIndex'),
        stageZIndex: style(stage, 'zIndex'),
      },
      scroll: {
        windowX: window.scrollX,
        windowY: window.scrollY,
        overlayScrollTop: overlay === null ? null : overlay.scrollTop,
        overlayScrollHeight: overlay === null ? null : overlay.scrollHeight,
        overlayClientHeight: overlay === null ? null : overlay.clientHeight,
        documentScrollWidth: document.documentElement.scrollWidth,
        documentClientWidth: document.documentElement.clientWidth,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      },
      compare: {
        count: document.querySelectorAll('[data-testid="challenge-compare-view"]').length,
        role: compare?.getAttribute('role') ?? null,
        outcome: compare?.getAttribute('data-outcome') ?? null,
        outcomeLabel: text(query('[data-testid="challenge-compare-outcome"]')),
        yoursLabel: text(query('[data-testid="challenge-compare-yours-label"]')),
        targetLabel: text(query('[data-testid="challenge-compare-target-label"]')),
        yoursPrimary: text(query('[data-testid="challenge-compare-yours-primary"]')),
        targetPrimary: text(query('[data-testid="challenge-compare-target-primary"]')),
      },
      actions: {
        replay: text(replay),
        save: text(save),
        challenge: text(challenge),
      },
      debugSeamPresent: Object.hasOwn(window, '__playground'),
      prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
}

/** Hit-test one selector's centre against the painted point below it. */
async function hitTest(page, selector) {
  return page.evaluate((targetSelector) => {
    const target = document.querySelector(targetSelector);
    if (target === null) {
      return { found: false, x: null, y: null, inViewport: false, hit: null, inside: false };
    }
    const rect = target.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const inViewport =
      x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight;
    const hit = inViewport ? document.elementFromPoint(x, y) : null;
    return {
      found: true,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      inViewport,
      hit:
        hit === null
          ? null
          : {
              tag: hit.tagName,
              testId: hit.getAttribute('data-testid'),
              className: typeof hit.className === 'string' ? hit.className : '',
            },
      inside: hit !== null && target.contains(hit),
    };
  }, selector);
}

/** Scroll one action into view inside the overlay, then hit-test it. */
async function scrollAndHit(page, selector) {
  await page.evaluate((targetSelector) => {
    const target = document.querySelector(targetSelector);
    target?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, selector);
  await nextPaint(page);
  return hitTest(page, selector);
}

/** Reset the scroll position to the exact state the screenshot should show. */
async function setScreenshotScroll(page, position) {
  await page.evaluate(({ mode }) => {
    window.scrollTo(0, 0);
    const overlay = document.querySelector('[data-testid="overlay"]');
    if (overlay === null) {
      return;
    }
    overlay.scrollTop = mode === 'bottom' ? overlay.scrollHeight : 0;
  }, { mode: position });
  await nextPaint(page);
}

function assertNoHorizontalOverflow(scene, label) {
  const overflow = scene.scroll.documentScrollWidth - scene.scroll.innerWidth;
  if (overflow > 1) {
    throw new Error(
      `${label}: the document scrolls horizontally by ${overflow}px ` +
        `(${scene.scroll.documentScrollWidth} > ${scene.scroll.innerWidth})`,
    );
  }
}

function assertBoxInsideViewport(box, scene, label) {
  if (box === null) {
    throw new Error(`${label}: missing visible box`);
  }
  if (box.x < -0.5 || box.y < -0.5) {
    throw new Error(`${label}: clipped at the top/left (${JSON.stringify(box)})`);
  }
  if (
    box.right > scene.scroll.innerWidth + 0.5 ||
    box.bottom > scene.scroll.innerHeight + 0.5
  ) {
    throw new Error(
      `${label}: clipped at the right/bottom (${JSON.stringify(box)}, ` +
        `viewport ${scene.scroll.innerWidth}×${scene.scroll.innerHeight})`,
    );
  }
}

function assertAfterScrollableOverlay(scene, label) {
  if (scene.styles.overlayPosition !== 'fixed') {
    throw new Error(
      `${label}: the terminal overlay must be fixed, got ${String(scene.styles.overlayPosition)}`,
    );
  }
  if (scene.styles.overlayOverflowY !== 'auto') {
    throw new Error(
      `${label}: the terminal overlay must scroll vertically, got overflow-y ` +
        `${String(scene.styles.overlayOverflowY)}`,
    );
  }
  if (scene.styles.overlayZIndex !== '40') {
    throw new Error(
      `${label}: the terminal overlay z-index must be 40, got ${String(scene.styles.overlayZIndex)}`,
    );
  }
  if (scene.styles.stageZIndex !== '30') {
    throw new Error(
      `${label}: the terminal stage z-index must be 30, got ${String(scene.styles.stageZIndex)}`,
    );
  }
}

function assertActionReachable(result, expectedLabel, label) {
  if (!result.found || !result.inViewport) {
    throw new Error(`${label}:「${expectedLabel}」is not inside the viewport`);
  }
  if (!result.inside) {
    throw new Error(
      `${label}:「${expectedLabel}」cannot be hit (hit ${JSON.stringify(result.hit)})`,
    );
  }
}

function assertRecord(record) {
  const { file, phase, scenario, scene, url, pageErrors, reachability, png, hitTests } =
    record;
  if (pageErrors.length > 0) {
    throw new Error(`${file}: page errors: ${pageErrors.join(' | ')}`);
  }
  if (scene.prefersReducedMotion !== true) {
    throw new Error(`${file}: the reduced-motion context was not applied`);
  }
  if (scene.status !== 'gameover') {
    throw new Error(`${file}: expected the gameover state, got ${String(scene.status)}`);
  }
  if (png.width !== VIEWPORT.width || png.height !== VIEWPORT.height) {
    throw new Error(
      `${file}: PNG ${png.width}×${png.height} does not match ${VIEWPORT.label}`,
    );
  }
  assertNoHorizontalOverflow(scene, file);

  const expectedHash = scenario === 'challenge' ? CHALLENGE_HASH : ORDINARY_HASH;
  if (new URL(url).hash !== expectedHash) {
    throw new Error(`${file}: unexpected URL hash ${new URL(url).hash}`);
  }

  if (phase === 'before') {
    if (scene.styles.overlayPosition !== 'absolute') {
      throw new Error(
        `${file}: the baseline overlay must stay absolute, got ${String(scene.styles.overlayPosition)}`,
      );
    }
    if (scenario === 'settlement') {
      if (scene.boxes.card === null || scene.boxes.stage === null) {
        throw new Error(`${file}: the baseline settlement card / stage is missing`);
      }
      if (scene.boxes.card.bottom <= scene.boxes.stage.bottom + 0.5) {
        throw new Error(
          `${file}: the baseline card must be clipped by the stage ` +
            `(card bottom ${scene.boxes.card.bottom}, stage bottom ${scene.boxes.stage.bottom})`,
        );
      }
      if (scene.actions.replay !== '再来一局' || scene.actions.save !== '保存战报') {
        throw new Error(
          `${file}: unexpected baseline action labels ${JSON.stringify(scene.actions)}`,
        );
      }
      return;
    }

    const compare = scene.boxes.compare;
    if (compare === null || scene.boxes.stage === null) {
      throw new Error(`${file}: the baseline challenge comparison block is missing`);
    }
    if (compare.y < scene.boxes.stage.bottom - 0.5) {
      throw new Error(
        `${file}: the baseline comparison block is not fully below the stage ` +
          `(compare top ${compare.y}, stage bottom ${scene.boxes.stage.bottom})`,
      );
    }
    if (hitTests.compareCenter.inside) {
      throw new Error(
        `${file}: the clipped baseline comparison block must not be hit-testable`,
      );
    }
    if (!comparisonIsFullyVisible(compare, scene)) {
      // The centre is definitively outside the viewport / stage, which is the
      // defect this Before lane proves.
      console.log(`${file}: comparison clipped as expected (${JSON.stringify(compare)})`);
    }
    return;
  }

  assertAfterScrollableOverlay(scene, file);
  if (scenario === 'settlement') {
    assertBoxInsideViewport(scene.boxes.card, scene, `${file}: settlement card`);
    if (scene.compare.count !== 0) {
      throw new Error(`${file}: an ordinary settlement must not show a comparison block`);
    }
    if (
      scene.actions.replay !== '再来一局' ||
      scene.actions.save !== '保存战报' ||
      scene.actions.challenge !== '发起挑战'
    ) {
      throw new Error(`${file}: unexpected settlement action labels ${JSON.stringify(scene.actions)}`);
    }
    assertBoxInsideViewport(scene.boxes.challenge, scene, `${file}: settlement challenge button`);
    assertActionReachable(reachability.replay, '再来一局', file);
    assertActionReachable(reachability.save, '保存战报', file);
    assertActionReachable(reachability.challenge, '发起挑战', file);
    return;
  }

  if (scene.compare.count !== 1) {
    throw new Error(`${file}: expected one comparison block, got ${scene.compare.count}`);
  }
  if (scene.compare.role !== 'status') {
    throw new Error(`${file}: the comparison block is not role=status`);
  }
  if (scene.compare.outcome !== 'win') {
    throw new Error(`${file}: expected a win comparison, got ${String(scene.compare.outcome)}`);
  }
  for (const [actual, expected] of [
    [scene.compare.outcomeLabel, '胜'],
    [scene.compare.yoursLabel, '你'],
    [scene.compare.targetLabel, '朋友'],
    [scene.compare.yoursPrimary, String(REPLAY_SCORE)],
    [scene.compare.targetPrimary, String(FRIEND_SCORE)],
  ]) {
    if (actual !== expected) {
      throw new Error(`${file}: comparison shows ${String(actual)} instead of ${expected}`);
    }
  }
  assertBoxInsideViewport(scene.boxes.compare, scene, `${file}: comparison block`);
  if (!hitTests.compareCenter.inside) {
    throw new Error(
      `${file}: the comparison block centre is not hit-testable ` +
        `(${JSON.stringify(hitTests.compareCenter)})`,
    );
  }
  assertActionReachable(reachability.replay, '再来一局', file);
  assertActionReachable(reachability.save, '保存战报', file);
  assertActionReachable(reachability.challenge, '发起挑战', file);
}

function comparisonIsFullyVisible(box, scene) {
  return box.y >= 0 && box.bottom <= scene.scroll.innerHeight + 0.5;
}

async function captureScenario(session, phase, scenario) {
  const file = `${phase}-${VIEWPORT.label}-${scenario}.png`;
  const { page, url } = session;
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await page.goto(url, { waitUntil: 'networkidle' });
  await playFixedRound(page);
  let scrollPosition = 'top';
  if (scenario === 'challenge') {
    await waitForChallengeCompare(page);
    if (phase === 'after') {
      scrollPosition = 'bottom';
    }
  }

  const actionSelectors = {
    replay: '[data-testid="overlay"] [data-action="primary"]',
    save: '[data-testid="report-save-button"]',
    challenge: '[data-testid="challenge-button"]',
  };

  const reachability = {};
  if (phase === 'after') {
    for (const [name, selector] of Object.entries(actionSelectors)) {
      reachability[name] = await scrollAndHit(page, selector);
    }
  }

  await setScreenshotScroll(page, scrollPosition);
  await page.waitForTimeout(SETTLE_MS);
  const scene = await readScene(page);
  const hitTests = {
    compareCenter:
      scenario === 'challenge'
        ? await hitTest(page, '[data-testid="challenge-compare-view"]')
        : null,
    actions: {},
  };
  for (const [name, selector] of Object.entries(actionSelectors)) {
    hitTests.actions[name] = await hitTest(page, selector);
  }

  const tempPath = join(REPO_ROOT, EVIDENCE_DIR, `${file}.tmp`);
  tempFiles.add(tempPath);
  await page.screenshot({
    path: tempPath,
    type: 'png',
    fullPage: false,
    animations: 'disabled',
  });
  const bytes = readFileSync(tempPath);
  const record = {
    file,
    phase,
    scenario,
    viewport: VIEWPORT.label,
    deviceScaleFactor: VIEWPORT.deviceScaleFactor,
    url,
    tempPath,
    png: {
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    },
    sha256: createHash('sha256').update(bytes).digest('hex'),
    pageErrors,
    scene,
    hitTests,
    reachability,
  };
  assertRecord(record);
  console.log(
    JSON.stringify({
      file,
      phase,
      scenario,
      url,
      png: record.png,
      sha256: record.sha256,
      overlay: scene.styles.overlayPosition,
      card: scene.boxes.card,
      compare: scene.boxes.compare,
      scroll: scene.scroll,
      hits: hitTests,
    }),
  );
  return record;
}

async function runPhase(phase, port, origin, hash) {
  const server = startPreview(
    phase === 'before' ? BEFORE_ROOT : AFTER_ROOT,
    port,
  );
  const records = [];
  try {
    await waitForPreviewServer(server, {
      origin,
      port,
      timeoutMs: 60_000,
    });
    browser = await launchCaptureBrowser(ENGINE);
    for (const scenario of SCENARIOS) {
      const context = await createDesktopContext(browser, viewportContextOptions());
      try {
        const page = await context.newPage();
        const url = pageUrl(
          origin,
          scenario === 'challenge' ? CHALLENGE_HASH : hash,
        );
        records.push(await captureScenario({ page, url }, phase, scenario));
      } finally {
        await context.close().catch(() => {});
      }
    }
  } finally {
    await stopServer(server);
  }
  return records;
}

/**
 * Publish only after every assertion passed, so a failed run cannot replace
 * committed evidence. The report is written last and is also the signal that
 * the four PNGs are the current run's bytes.
 */
function publish(records, afterCommitValue) {
  for (const record of records) {
    renameSync(record.tempPath, join(REPO_ROOT, EVIDENCE_DIR, record.file));
  }
  const report = {
    engine: engineLabel(ENGINE),
    imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
    previewPort: AFTER_PORT,
    beforePort: BEFORE_PORT,
    baselineCommit: BASELINE_PRODUCT_COMMIT,
    afterCommit: afterCommitValue,
    provenance: {
      before: {
        commit: BASELINE_PRODUCT_COMMIT,
        productTreeSha256: BASELINE_PRODUCT_TREE_SHA256,
      },
      after: {
        commit: afterCommitValue,
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      },
      productTreeRoots: [...PRODUCT_TREE_ROOTS],
    },
    gameId: 'snake',
    seed: SEED,
    replayScore: REPLAY_SCORE,
    friendScore: FRIEND_SCORE,
    ordinaryHash: ORDINARY_HASH,
    challengeHash: CHALLENGE_HASH,
    challengeCode: CHALLENGE_HASH.slice(CHALLENGE_HASH.indexOf('=') + 1),
    phases: [...PHASES],
    scenarios: [...SCENARIOS],
    viewports: [
      {
        label: VIEWPORT.label,
        width: VIEWPORT.width,
        height: VIEWPORT.height,
        deviceScaleFactor: VIEWPORT.deviceScaleFactor,
      },
    ],
    rows: records.map((record) => ({
      file: record.file,
      phase: record.phase,
      scenario: record.scenario,
      viewport: record.viewport,
      deviceScaleFactor: record.deviceScaleFactor,
      url: record.url,
      png: record.png,
      sha256: record.sha256,
      pageErrors: record.pageErrors,
      styles: record.scene.styles,
      scroll: record.scene.scroll,
      boxes: record.scene.boxes,
      compare: { ...record.scene.compare, hit: record.hitTests.compareCenter },
      actions: record.scene.actions,
      hits: record.hitTests.actions,
      reachability: record.reachability,
      state: {
        status: record.scene.status,
        overlayKicker: record.scene.overlayKicker,
        overlayTitle: record.scene.overlayTitle,
        overlayScore: record.scene.overlayScore,
        debugSeamPresent: record.scene.debugSeamPresent,
        prefersReducedMotion: record.scene.prefersReducedMotion,
      },
    })),
  };
  writeFileSync(
    join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
}

/**
 * Mandatory After product commit.
 *
 * The flag must name the pinned product commit: the tree digest proves which
 * sources were built, and this equality proves the recorded label names that
 * same commit. Silently falling back to `git HEAD` would label evidence-only
 * commits as the product version.
 */
const AFTER_COMMIT_VALUE = assertRecordedAfterCommit(AFTER_COMMIT_ARG);
const BEFORE_ROOT = resolve(REPO_ROOT, process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT);
const AFTER_ROOT = resolve(REPO_ROOT, process.env.AFTER_ROOT ?? DEFAULT_AFTER_ROOT);
const codec = await loadProductCodec();
const CHALLENGE_HASH = challengeHash(codec);
const tempFiles = new Set();
let browser = null;
let published = false;

mkdirSync(join(REPO_ROOT, EVIDENCE_DIR), { recursive: true });
prepareBeforeRoot(BEFORE_ROOT);
prepareAfterRoot(AFTER_ROOT);
buildTree(BEFORE_ROOT, `before (${BASELINE_SHORT})`);
buildTree(AFTER_ROOT, `after (${AFTER_COMMIT_VALUE.slice(0, 8)})`);

let records = [];
try {
  if (ENGINE !== 'chromium') {
    throw new Error('evidence/plan-814 captures only the Chromium engine');
  }
  await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'preview' });
  records = await runPhase('before', BEFORE_PORT, BEFORE_ORIGIN, ORDINARY_HASH);
  await closeCaptureBrowser(browser);
  browser = null;
  await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'preview' });
  records = records.concat(
    await runPhase('after', AFTER_PORT, AFTER_ORIGIN, ORDINARY_HASH),
  );

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });

  publish(records, AFTER_COMMIT_VALUE);
  published = true;
  console.log(`Captured ${records.length} files into ${EVIDENCE_DIR}`);
} finally {
  if (!published) {
    for (const tempPath of tempFiles) {
      if (existsSync(tempPath)) {
        unlinkSync(tempPath);
      }
    }
  }
  await closeCaptureBrowser(browser);
}
