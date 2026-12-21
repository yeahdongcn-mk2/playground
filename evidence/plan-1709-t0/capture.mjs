#!/usr/bin/env node
/**
 * Before / After evidence for PR #1713 (#1709 / t1 review fix).
 *
 * The product change only moves the achievement unit labels (`局` / `天` /
 * `款`) out of the pure rule module into the shared copy table
 * `src/share/achievement-copy.ts`, and both renderers (the achievements wall
 * and the settlement feedback block) read the label from that table. The
 * visible copy, data-testids, aria-labels and layout must stay identical.
 *
 * Two fixed product trees are captured:
 *
 *   before: baseline main 6ec95e3e (the achievements wall and the settlement
 *           feedback render the unit straight from `achievementUnit`);
 *   after:  this branch's working tree (the pure rule returns `rounds` / `days`
 *           / `games` and both renderers map them through `achievementUnitLabel`;
 *           the review fix reverts out-of-scope edits and adds this evidence).
 *
 * The linked worktree's `.git` file points outside the capture container, so
 * the baseline tree is expanded on the host first:
 *
 *   mkdir -p .plan/plan-1709-t0-before
 *   git archive 6ec95e3e231752214530f7ccc0e63ebf62c05753 | tar -x -C .plan/plan-1709-t0-before
 *   npm run deps:worktree
 *
 * Then run both phases through the fixed capture container entry:
 *
 *   npm run screenshots:container -- evidence/plan-1709-t0/capture.mjs --phase before
 *   npm run screenshots:container -- evidence/plan-1709-t0/capture.mjs --phase after
 *
 * Every scene is served by the same Vite dev server, rendered by real Chromium
 * headless at 1280x800 DPR 1, dark theme, `reducedMotion: reduce`, `zh-CN`,
 * UTC and a fixed clock. The same assertions run in both phases before the
 * screenshot, so a drifted tree fails without writing a misleading PNG.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_REPO_ROOT,
} from '../../scripts/lib/capture-env.mjs';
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
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1709-t0/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1709-t0';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4679;
const BEFORE_ROOT = '.plan/plan-1709-t0-before';
const BASELINE_COMMIT = '6ec95e3e231752214530f7ccc0e63ebf62c05753';
const BASELINE_SHORT = '6ec95e3e';
const VIEWPORT = { width: 1280, height: 800 };
const VIEWPORT_LABEL = '1280x800';
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_CLOCK = '2026-12-21T12:00:00Z';
const SETTLE_MS = 400;
const READY_TIMEOUT_MS = 20_000;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const ACHIEVEMENT_KEY = 'playground:v1:achievement.progress';
const ACHIEVEMENT_BADGE_COUNT = 18;
const SNAKE_DEBUG_HASH = '#/games/snake?debug=1&food=0,0';
const ACHIEVEMENTS_HASH = '#/achievements';

/** Nine snake rounds, one tetris round and two check-ins: wall next is 局. */
const PARTIAL_PROGRESS = Object.freeze({
  version: 1,
  plays: Object.freeze({
    snake: 9,
    tetris: 1,
    '2048': 0,
    breakout: 0,
    minesweeper: 0,
    'zhen-sha': 0,
  }),
  dailyDays: 2,
});

/** Every first-round badge unlocked with two check-ins: wall next is 天. */
const DAILY_PROGRESS = Object.freeze({
  version: 1,
  plays: Object.freeze({
    snake: 1,
    tetris: 1,
    '2048': 1,
    breakout: 1,
    minesweeper: 1,
    'zhen-sha': 1,
  }),
  dailyDays: 2,
});

/** Snake 9 / others 0: one snake round unlocks two badges, next is 局. */
const SNAKE_ROUNDS_PROGRESS = Object.freeze({
  version: 1,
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

const SCENES = Object.freeze([
  Object.freeze({
    id: 'achievements-rounds',
    kind: 'wall',
    hash: ACHIEVEMENTS_HASH,
    seed: PARTIAL_PROGRESS,
    expected: Object.freeze({
      state: 'in-progress',
      ariaLabel:
        '下一枚徽章：贪食蛇·十局，在「贪食蛇」完成 10 局，还差 1 局',
      paragraphs: Object.freeze([
        '下一枚徽章',
        '贪食蛇·十局',
        '在「贪食蛇」完成 10 局',
        '还差 1 局',
      ]),
    }),
  }),
  Object.freeze({
    id: 'achievements-days',
    kind: 'wall',
    hash: ACHIEVEMENTS_HASH,
    seed: DAILY_PROGRESS,
    expected: Object.freeze({
      state: 'in-progress',
      ariaLabel:
        '下一枚徽章：三日打卡，每日一局累计打卡 3 天，还差 1 天',
      paragraphs: Object.freeze([
        '下一枚徽章',
        '三日打卡',
        '每日一局累计打卡 3 天',
        '还差 1 天',
      ]),
    }),
  }),
  Object.freeze({
    id: 'snake-settlement-rounds',
    kind: 'settlement',
    hash: SNAKE_DEBUG_HASH,
    seed: SNAKE_ROUNDS_PROGRESS,
    expected: Object.freeze({
      unlocked: Object.freeze(['新解锁：贪食蛇·十局', '新解锁：十局成就']),
      nextText: '下一枚：俄罗斯方块·首局，还差 1 局',
      nextState: null,
    }),
  }),
  Object.freeze({
    id: 'snake-settlement-days',
    kind: 'settlement',
    hash: SNAKE_DEBUG_HASH,
    seed: DAILY_PROGRESS,
    expected: Object.freeze({
      unlocked: Object.freeze([]),
      nextText: '下一枚：三日打卡，还差 1 天',
      nextState: null,
    }),
  }),
]);

const PHASES = Object.freeze({
  before: Object.freeze({
    root: BEFORE_ROOT,
    source: `main ${BASELINE_SHORT}`,
  }),
  after: Object.freeze({
    root: CAPTURE_REPO_ROOT,
    source: 'working tree (PR #1713 review fix)',
  }),
});

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
}

function parsePhase(args) {
  const flag = '--phase';
  const index = args.indexOf(flag);
  const phase = index === -1 ? undefined : args[index + 1];
  if (phase === undefined || !Object.hasOwn(PHASES, phase)) {
    throw new Error(
      `usage: node ${SCRIPT_NAME} --phase before|after ` +
        `(received ${JSON.stringify(phase)})`,
    );
  }
  return phase;
}

/**
 * Point the baseline source at this worktree's dependencies and verify it is
 * really the pre-change tree instead of a stale archive.
 */
function prepareRoot(root, phaseId) {
  const pagePath = join(root, 'src/app/achievements-page.ts');
  if (!existsSync(pagePath)) {
    throw new Error(
      `Source tree not found at ${root}. Prepare the baseline with: ` +
        `mkdir -p ${BEFORE_ROOT} && git archive ${BASELINE_SHORT} | tar -x -C ${BEFORE_ROOT}`,
    );
  }

  const page = readFileSync(pagePath, 'utf8');
  const copyPath = join(root, 'src/share/achievement-copy.ts');
  if (phaseId === 'before') {
    if (existsSync(copyPath)) {
      throw new Error(
        `before: ${root} already contains achievement-copy.ts; it is not ${BASELINE_SHORT}.`,
      );
    }
    if (page.includes('achievementUnitLabel')) {
      throw new Error(
        `before: ${root} already renders through achievementUnitLabel; it is not ${BASELINE_SHORT}.`,
      );
    }
    if (!page.includes('${next.remaining} ${next.unit}')) {
      throw new Error(
        `before: ${root} does not render the unit straight from next.unit.`,
      );
    }
  } else {
    if (!existsSync(copyPath)) {
      throw new Error(
        `after: ${root} is missing src/share/achievement-copy.ts.`,
      );
    }
    if (!page.includes('achievementUnitLabel')) {
      throw new Error(
        `after: ${root} does not render through achievementUnitLabel.`,
      );
    }
  }

  if (phaseId === 'after') {
    return;
  }

  const link = join(root, 'node_modules');
  const target = join(CAPTURE_REPO_ROOT, 'node_modules');
  let current = null;
  try {
    const stats = lstatSync(link);
    current = stats.isSymbolicLink() ? readlinkSync(link) : 'not-a-symlink';
  } catch {
    current = null;
  }
  if (current === target) {
    return;
  }
  if (current === 'not-a-symlink') {
    throw new Error(
      `Refusing to replace ${link}: it exists and is not the shared node_modules symlink.`,
    );
  }
  if (current !== null) {
    unlinkSync(link);
  }
  symlinkSync(target, link, 'dir');
}

function startDevServer(root, port) {
  const viteEntry = join(CAPTURE_REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(
    process.execPath,
    [viteEntry, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  process.on('exit', () => server.kill('SIGTERM'));
  return server;
}

async function stopServer(server) {
  if (server === null || server.exitCode !== null) {
    return;
  }
  server.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      server.kill('SIGKILL');
      resolvePromise();
    }, 5_000);
    server.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

function readPng(path) {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) {
    throw new Error(`${path} is not a PNG file`);
  }
  return {
    png: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) },
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

function normalizedText(value) {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

async function waitForSnakeStatus(page, status, timeout = 12_000) {
  await page.waitForFunction(
    (expected) => window.__playground?.getState?.()?.status === expected,
    status,
    { timeout },
  );
}

async function captureWallScene(page, origin) {
  await page.goto(`${origin}/${ACHIEVEMENTS_HASH}`, {
    waitUntil: 'networkidle',
  });
  await page.locator('[data-testid="achievements-page"]').waitFor({
    timeout: READY_TIMEOUT_MS,
  });
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll('li[data-testid^="achievement-"]').length ===
      count,
    ACHIEVEMENT_BADGE_COUNT,
    { timeout: READY_TIMEOUT_MS },
  );
  await page.locator('[data-testid="achievement-next"]').waitFor({
    timeout: READY_TIMEOUT_MS,
  });
}

async function captureSettlementScene(page, origin) {
  await page.goto(`${origin}/${SNAKE_DEBUG_HASH}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="snake-board"] canvas').waitFor({
    timeout: READY_TIMEOUT_MS,
  });
  await waitForSnakeStatus(page, 'ready');
  await page.keyboard.press('Space');
  await waitForSnakeStatus(page, 'running');
  await page.keyboard.press('ArrowUp');
  await waitForSnakeStatus(page, 'gameover');
  await page.locator('[data-testid="report-save-button"]').waitFor({
    timeout: READY_TIMEOUT_MS,
  });
  await page.locator('[data-testid="achievement-feedback"]').waitFor({
    timeout: READY_TIMEOUT_MS,
  });
  await page
    .locator(
      '[data-testid="achievement-feedback"] [data-testid="achievement-next"]',
    )
    .waitFor({ timeout: READY_TIMEOUT_MS });
  await page.evaluate(() => {
    for (const overlay of document.querySelectorAll('[data-testid="overlay"]')) {
      if (overlay instanceof HTMLElement && !overlay.hidden) {
        overlay.scrollTop = overlay.scrollHeight;
      }
    }
  });
}

async function readWallState(page) {
  return page.evaluate(() => {
    const next = document.querySelector('[data-testid="achievement-next"]');
    return {
      route: document.querySelector('#app')?.dataset.route ?? null,
      title: document.title,
      state: next?.getAttribute('data-state') ?? null,
      ariaLabel: next?.getAttribute('aria-label') ?? null,
      paragraphs: Array.from(next?.querySelectorAll('p') ?? []).map(
        (paragraph) => (paragraph.textContent ?? '').trim(),
      ),
      badgeCount: document.querySelectorAll(
        'li[data-testid^="achievement-"]',
      ).length,
    };
  });
}

async function readSettlementState(page) {
  return page.evaluate(() => {
    const feedback = document.querySelector(
      '[data-testid="achievement-feedback"]',
    );
    const next = feedback?.querySelector('[data-testid="achievement-next"]');
    return {
      route: document.querySelector('#app')?.dataset.route ?? null,
      title: document.title,
      feedbackAriaLabel: feedback?.getAttribute('aria-label') ?? null,
      unlocked: Array.from(
        feedback?.querySelectorAll('[data-testid^="achievement-unlocked-"]') ??
          [],
      ).map((item) => (item.textContent ?? '').trim()),
      nextText: (next?.textContent ?? '').trim(),
      nextState: next?.getAttribute('data-state') ?? null,
    };
  });
}

function assertState(scene, phaseId, observed) {
  if (scene.kind === 'wall') {
    if (observed.route !== 'achievements') {
      throw new Error(
        `${phaseId}/${scene.id}: expected route "achievements", found ${JSON.stringify(observed.route)}`,
      );
    }
    if (observed.badgeCount !== ACHIEVEMENT_BADGE_COUNT) {
      throw new Error(
        `${phaseId}/${scene.id}: expected ${ACHIEVEMENT_BADGE_COUNT} badges, found ${observed.badgeCount}`,
      );
    }
    if (observed.state !== scene.expected.state) {
      throw new Error(
        `${phaseId}/${scene.id}: expected data-state ${scene.expected.state}, found ${JSON.stringify(observed.state)}`,
      );
    }
    if (observed.ariaLabel !== scene.expected.ariaLabel) {
      throw new Error(
        `${phaseId}/${scene.id}: expected aria-label ${JSON.stringify(scene.expected.ariaLabel)}, found ${JSON.stringify(observed.ariaLabel)}`,
      );
    }
    const paragraphs = JSON.stringify(observed.paragraphs);
    const expected = JSON.stringify(scene.expected.paragraphs);
    if (paragraphs !== expected) {
      throw new Error(
        `${phaseId}/${scene.id}: expected paragraphs ${expected}, found ${paragraphs}`,
      );
    }
    return;
  }

  if (observed.route !== 'game') {
    throw new Error(
      `${phaseId}/${scene.id}: expected route "game", found ${JSON.stringify(observed.route)}`,
    );
  }
  if (observed.feedbackAriaLabel !== '成就反馈') {
    throw new Error(
      `${phaseId}/${scene.id}: expected feedback aria-label "成就反馈", found ${JSON.stringify(observed.feedbackAriaLabel)}`,
    );
  }
  const unlocked = JSON.stringify(observed.unlocked);
  const expectedUnlocked = JSON.stringify(scene.expected.unlocked);
  if (unlocked !== expectedUnlocked) {
    throw new Error(
      `${phaseId}/${scene.id}: expected unlocked ${expectedUnlocked}, found ${unlocked}`,
    );
  }
  if (normalizedText(observed.nextText) !== scene.expected.nextText) {
    throw new Error(
      `${phaseId}/${scene.id}: expected next text ${JSON.stringify(scene.expected.nextText)}, found ${JSON.stringify(observed.nextText)}`,
    );
  }
  if (observed.nextState !== scene.expected.nextState) {
    throw new Error(
      `${phaseId}/${scene.id}: expected next state ${JSON.stringify(scene.expected.nextState)}, found ${JSON.stringify(observed.nextState)}`,
    );
  }
}

async function captureScene(browser, engine, origin, phaseId, scene, source) {
  const errors = [];
  const context = await createDesktopContext(browser, {
    viewport: VIEWPORT,
    colorScheme: SCHEME,
    deviceScaleFactor: 1,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  try {
    await context.addInitScript(
      ({ key, value }) => {
        window.localStorage.setItem(key, value);
      },
      { key: ACHIEVEMENT_KEY, value: JSON.stringify(scene.seed) },
    );
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`pageerror: ${error.message}`);
    });
    await page.clock.setFixedTime(new Date(FIXED_CLOCK));

    if (scene.kind === 'wall') {
      await captureWallScene(page, origin);
    } else {
      await captureSettlementScene(page, origin);
    }
    await settle(page);

    const observed =
      scene.kind === 'wall'
        ? await readWallState(page)
        : await readSettlementState(page);
    assertState(scene, phaseId, observed);

    const file = `${phaseId}-${scene.id}-${VIEWPORT_LABEL}.png`;
    await captureScreenshot(page, file, {
      engine,
      fullPage: false,
      outputDir: EVIDENCE_DIR,
      colorScheme: SCHEME,
      reducedMotion: REDUCED_MOTION,
    });

    if (errors.length > 0) {
      throw new Error(
        `${phaseId}/${scene.id}: browser reported errors: ${errors.join('; ')}`,
      );
    }

    const png = readPng(join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, file));
    if (
      png.png.width !== VIEWPORT.width ||
      png.png.height !== VIEWPORT.height
    ) {
      throw new Error(
        `${file}: expected a ${VIEWPORT.width}x${VIEWPORT.height} PNG, ` +
          `found ${png.png.width}x${png.png.height}`,
      );
    }

    return {
      file,
      phase: phaseId,
      scene: scene.id,
      kind: scene.kind,
      source,
      engine: engineLabel(engine),
      browserVersion: browser.version(),
      viewport: VIEWPORT_LABEL,
      dpr: 1,
      theme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
      clock: FIXED_CLOCK,
      ...png,
      observed,
    };
  } finally {
    await context.close();
  }
}

async function capturePhase() {
  const phaseId = parsePhase(ARGS);
  const phase = { id: phaseId, ...PHASES[phaseId] };
  const engine = parseCaptureEngine(ARGS);
  const root = resolve(CAPTURE_REPO_ROOT, phase.root);
  prepareRoot(root, phaseId);

  const port = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
  const origin = `http://127.0.0.1:${port}`;
  let server = null;
  let browser = null;
  try {
    await assertPortAvailable(port, '127.0.0.1', { serverName: 'dev' });
    server = startDevServer(root, port);
    await waitForPreviewServer(server, {
      origin,
      port,
      serverName: 'dev',
      timeoutMs: 60_000,
    });

    browser = await launchCaptureBrowser(engine);
    const shots = {};
    for (const scene of SCENES) {
      const shot = await captureScene(
        browser,
        engine,
        origin,
        phaseId,
        scene,
        phase.source,
      );
      shots[`${phaseId}/${scene.id}`] = shot;
      console.log(
        `${phaseId}/${scene.id}: captured ${shot.file} sha256=${shot.sha256}`,
      );
    }

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS);

    const reportPath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, REPORT_NAME);
    let previous = {};
    try {
      previous = JSON.parse(readFileSync(reportPath, 'utf8'));
    } catch {
      previous = {};
    }
    const report = {
      meta: {
        baselineCommit: BASELINE_COMMIT,
        baselineShort: BASELINE_SHORT,
        afterSource: phaseId === 'after' ? phase.source : 'working tree (PR #1713 review fix)',
        engine: engineLabel(engine),
        browserVersion: browser.version(),
        viewport: VIEWPORT_LABEL,
        viewportPixels: VIEWPORT,
        dpr: 1,
        theme: SCHEME,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezone: TIMEZONE,
        clock: FIXED_CLOCK,
        captureCommand: `${SCRIPT_NAME} --phase ${phaseId}`,
        imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
        phases: ['before', 'after'],
      },
      phases: { ...previous.phases, [phaseId]: phase.source },
      shots: { ...previous.shots, ...shots },
    };
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(server);
  }
}

await capturePhase();
