#!/usr/bin/env node
/**
 * Before / After evidence for Issue #836 (the daily round): the hub entry and
 * the `#/daily` page in its unplayed and played states.
 *
 * The task baseline (`0f12a78f`, the `origin/main` before the daily page and
 * hub entry landed) has no「今日一局」entry and no `#/daily` route. The after
 * phase serves this working tree, where the hub links to the real daily page
 * and a fixed zhen-sha win records today's check-in.
 *
 * Prepare the baseline archive once, then run both phases through the fixed
 * capture container:
 *
 *   mkdir -p .plan/plan-836-before
 *   git archive 0f12a78f | tar -x -C .plan/plan-836-before
 *   npm run screenshots:container -- evidence/plan-836/capture.mjs --phase before
 *   npm run screenshots:container -- evidence/plan-836/capture.mjs --phase after
 *
 * Both phases use the same Vite dev server, Chromium build, 1280x800 DPR-1
 * viewport, dark theme, `reducedMotion: reduce`, UTC timezone and the fixed
 * clock 2026-12-08T12:00:00Z (local noon, so no timezone can move the date key
 * and 2026-12-08 rotates to zhen-sha in share/daily). Each screenshot waits for
 * its visible state, `document.fonts.ready` and 400 ms; pages opened with
 * `goto` also wait for `networkidle`.
 *
 * Every assertion runs before its screenshot, so a drifted tree fails without
 * writing a misleading PNG; the report is only written after a phase passes.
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
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-836/capture.mjs';
const DEFAULT_PREVIEW_PORT = 4198;
const EVIDENCE_DIR = 'evidence/plan-836';
const VIEWPORT = { width: 1280, height: 800 };
const BEFORE_COMMIT = '0f12a78f50cdd976f816a3c137cba158f136d045';
const BEFORE_SHORT = '0f12a78f';
/**
 * The product tree the after phase serves: `origin/main` when the evidence was
 * captured. Evidence-only commits (this directory, the docs index and the guard
 * test) do not change what the screenshots show.
 */
const AFTER_COMMIT = 'dd48120a68d47e82fb1711cf9b65a76ddf6df588';
const BEFORE_ROOT = '.plan/plan-836-before';
const DAILY_DATE = '2026-12-08';
const DAILY_GAME_ID = 'zhen-sha';
const DAILY_GAME_TITLE = '镇煞';
const DAILY_START_HREF = `#/games/${DAILY_GAME_ID}?daily=${DAILY_DATE}`;
const FIXED_CLOCK = '2026-12-08T12:00:00Z';
const SETTLE_MS = 400;
const PNG_SIGNATURE = '89504e470d0a1a0a';

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    DECLARED_CAPTURE_TARGETS,
    DEFAULT_PREVIEW_PORT,
  );
}

/** One source tree per phase; `source` labels the screenshot baseline. */
const PHASES = {
  before: {
    root: BEFORE_ROOT,
    source: `${BEFORE_SHORT} (baseline hub without 「今日一局」)`,
  },
  after: {
    root: CAPTURE_REPO_ROOT,
    source: `${AFTER_COMMIT.slice(0, 8)} (current worktree, daily page + hub entry)`,
  },
};

/** The four evidence files this script may write, in report order. */
const SHOT_FILES = {
  beforeHub: 'before-hub-1280x800.png',
  afterHub: 'after-hub-1280x800.png',
  afterDailyUnplayed: 'after-daily-unplayed-1280x800.png',
  afterDailyPlayed: 'after-daily-played-1280x800.png',
};

function parsePhase(args) {
  const flag = '--phase';
  const index = args.indexOf(flag);
  const phase = index === -1 ? undefined : args[index + 1];
  if (phase === undefined || !Object.hasOwn(PHASES, phase)) {
    throw new Error(
      `usage: node ${SCRIPT_NAME} --phase before|after (received ${JSON.stringify(phase)})`,
    );
  }
  return phase;
}

/**
 * Point the baseline source at this worktree's dependencies.
 *
 * The baseline archive carries no `node_modules`; a symlink to the repository's
 * installed tree lets its Vite dev server resolve the same pinned toolchain as
 * the after phase.
 */
function prepareBeforeRoot(root) {
  for (const relative of ['src/app/hub.ts', 'src/app/app.ts']) {
    if (!existsSync(join(root, relative))) {
      throw new Error(
        `Baseline source not found at ${root}. Prepare it with: ` +
          `mkdir -p ${BEFORE_ROOT} && git archive ${BEFORE_SHORT} | tar -x -C ${BEFORE_ROOT}`,
      );
    }
  }

  // The archive carries no git metadata, so pin the expected pre-feature source
  // instead of trusting the directory name: a stale or post-feature tree must
  // not be labelled as the baseline commit.
  const hub = readFileSync(join(root, 'src/app/hub.ts'), 'utf8');
  for (const marker of ['enter-daily', '今日一局', 'dailyHref']) {
    if (hub.includes(marker)) {
      throw new Error(
        `Baseline hub at ${root} is not the pre-feature tree for ${BEFORE_SHORT}: ` +
          `it already contains ${JSON.stringify(marker)}.`,
      );
    }
  }
  const app = readFileSync(join(root, 'src/app/app.ts'), 'utf8');
  if (app.includes('daily-page') || app.includes("route.kind === 'daily'")) {
    throw new Error(
      `Baseline shell at ${root} is not the pre-feature tree for ${BEFORE_SHORT}: ` +
        'it already routes #/daily.',
    );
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

/** Let fonts and transitions settle, then screenshot and record the hash. */
async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
}

/** Read the PNG IHDR so the report records the actual committed dimensions. */
function readPngSize(path) {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) {
    throw new Error(`${path} is not a PNG file`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Screenshot one file and append its observed state to the report shots. */
async function recordShot(page, browser, engine, report, phase, key, file, meta) {
  await settle(page);
  await captureScreenshot(page, file, {
    engine,
    fullPage: false,
    outputDir: EVIDENCE_DIR,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const filePath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, file);
  const png = readPngSize(filePath);
  if (png.width !== VIEWPORT.width || png.height !== VIEWPORT.height) {
    throw new Error(
      `${file}: expected a ${VIEWPORT.width}x${VIEWPORT.height} PNG, found ` +
        `${png.width}x${png.height}`,
    );
  }
  const pngSha256 = createHash('sha256').update(readFileSync(filePath)).digest('hex');
  report.shots[key] = {
    file,
    phase: phase.id,
    pngSha256,
    png,
    engine: engineLabel(engine),
    browserVersion: browser.version(),
    url: meta.url,
    viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
    dpr: 1,
    theme: 'dark',
    reducedMotion: 'reduce',
    timezone: 'UTC',
    clock: FIXED_CLOCK,
    source: phase.source,
    waitCondition: meta.waitCondition,
    observed: meta.observed,
  };
  console.log(`${key}: captured ${file} sha256=${pngSha256}`);
}

/** Read the baseline hub state the "no entry" assertion is about. */
function readBeforeHub(page) {
  return page.evaluate(() => ({
    route: document.querySelector('#app')?.dataset.route ?? null,
    heading: document.querySelector('#view h1')?.textContent ?? null,
    dailyEntry: document.querySelector('[data-testid="enter-daily"]') !== null,
    dailyText: (document.body.textContent ?? '').includes('今日一局'),
  }));
}

function assertBeforeHub(state) {
  if (
    state.route !== 'home' ||
    state.heading === null ||
    state.dailyEntry ||
    state.dailyText
  ) {
    throw new Error(
      `before: expected a baseline hub without 「今日一局」, found ${JSON.stringify(state)}`,
    );
  }
}

/** Read the hub's daily entry used by the after assertions. */
function readAfterHub(page) {
  return page.evaluate(() => {
    const entry = document.querySelector('[data-testid="enter-daily"]');
    return {
      route: document.querySelector('#app')?.dataset.route ?? null,
      text: (entry?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      href: entry?.getAttribute('href') ?? null,
    };
  });
}

async function runBefore(origin, page, browser, engine, report, phase) {
  await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await page.getByTestId('enter-zhen-sha').waitFor({ state: 'visible' });
  const hub = await readBeforeHub(page);
  assertBeforeHub(hub);
  await recordShot(page, browser, engine, report, phase, 'beforeHub', SHOT_FILES.beforeHub, {
    url: '#/',
    waitCondition: 'goto networkidle, enter-zhen-sha visible, fonts.ready, 400ms',
    observed: hub,
  });
}

async function runAfter(origin, page, browser, engine, report, phase) {
  await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await page.getByTestId('enter-daily').waitFor({ state: 'visible' });
  const hub = await readAfterHub(page);
  if (
    hub.route !== 'home' ||
    hub.href !== '#/daily' ||
    !hub.text.includes('今日一局') ||
    !hub.text.includes(DAILY_GAME_TITLE)
  ) {
    throw new Error(`after: unexpected hub daily entry ${JSON.stringify(hub)}`);
  }
  await recordShot(page, browser, engine, report, phase, 'afterHub', SHOT_FILES.afterHub, {
    url: '#/',
    waitCondition: 'goto networkidle, enter-daily visible, fonts.ready, 400ms',
    observed: hub,
  });

  await page.getByTestId('enter-daily').click();
  await page.getByTestId('daily-page').waitFor({ state: 'visible' });
  await page.getByTestId('daily-unplayed').waitFor({ state: 'visible' });
  const unplayed = await page.evaluate(() => {
    const today = document.querySelector('[data-testid="daily-today"]');
    return {
      route: document.querySelector('#app')?.dataset.route ?? null,
      gameId: today?.getAttribute('data-game-id') ?? null,
      date: today?.getAttribute('data-date') ?? null,
      startHref: document.querySelector('[data-testid="daily-start"]')?.getAttribute('href') ?? null,
      heading: document.querySelector('#view h1')?.textContent ?? null,
    };
  });
  if (
    unplayed.route !== 'daily' ||
    unplayed.gameId !== DAILY_GAME_ID ||
    unplayed.date !== DAILY_DATE ||
    unplayed.startHref !== DAILY_START_HREF ||
    unplayed.heading !== '每日一局'
  ) {
    throw new Error(`after: unexpected unplayed daily page ${JSON.stringify(unplayed)}`);
  }
  await recordShot(page, browser, engine, report, phase, 'afterDailyUnplayed', SHOT_FILES.afterDailyUnplayed, {
    url: '#/daily',
    waitCondition: 'click enter-daily, daily-page + daily-unplayed visible, fonts.ready, 400ms',
    observed: unplayed,
  });

  // Drive the fixed win through the game's existing debug seam instead of
  // re-implementing a game driver in this evidence script.
  await page.goto(`${origin}/#/games/${DAILY_GAME_ID}?daily=${DAILY_DATE}&debug=1`, {
    waitUntil: 'networkidle',
  });
  await page.getByTestId('zhen-sha-game').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => window.__playground?.gameId === 'zhen-sha',
    undefined,
    { timeout: 20_000 },
  );
  const win = await page.evaluate(() => {
    const api = window.__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('the zhen-sha debug seam is missing');
    }
    const trace = [];
    const snapshot = (label) => {
      const state = api.getState();
      trace.push({
        label,
        status: state.status,
        step: state.step,
        perfects: state.perfects,
        score: state.score,
        breakTicksLeft: state.breakTicksLeft,
      });
    };
    snapshot('initial');
    api.step(180);
    snapshot('after-180');
    api.input('block');
    api.step(1);
    api.step(179);
    snapshot('after-block-1');
    api.input('block');
    api.step(1);
    api.step(179);
    snapshot('after-block-2');
    api.input('block');
    api.step(1);
    snapshot('after-block-3');
    api.input('charge');
    api.step(1);
    snapshot('after-charge');
    api.input('strike');
    api.step(1);
    snapshot('after-strike');
    return { state: api.getState(), trace };
  });
  if (win.state.status !== 'won') {
    throw new Error(
      `after: the fixed win ended with ${win.state.status}: ` +
        JSON.stringify(win.trace),
    );
  }
  await page.getByTestId('settlement').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => localStorage.getItem('playground:v1:daily.history') !== null,
  );

  // Back on the daily page the saved check-in must render the played state.
  await page.evaluate(() => {
    window.location.hash = '#/daily';
  });
  await page.getByTestId('daily-played').waitFor({ state: 'visible' });
  const played = await page.evaluate(() => ({
    route: document.querySelector('#app')?.dataset.route ?? null,
    result: document.querySelector('[data-testid="daily-result"]')?.textContent ?? null,
    streak: document.querySelector('[data-testid="daily-streak"]')?.textContent ?? null,
  }));
  if (
    played.route !== 'daily' ||
    played.result !== '胜利' ||
    played.streak !== '连续 1 天'
  ) {
    throw new Error(`after: unexpected played daily page ${JSON.stringify(played)}`);
  }
  await recordShot(page, browser, engine, report, phase, 'afterDailyPlayed', SHOT_FILES.afterDailyPlayed, {
    url: '#/daily',
    waitCondition: 'hash change to #/daily, daily-played visible, fonts.ready, 400ms',
    observed: played,
  });
}

async function capturePhase() {
  const phaseId = parsePhase(ARGS);
  const phase = { id: phaseId, ...PHASES[phaseId] };
  const engine = parseCaptureEngine(ARGS);
  const root = resolve(CAPTURE_REPO_ROOT, PHASES[phaseId].root);
  if (phaseId === 'before') {
    prepareBeforeRoot(root);
  }

  const port = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
  const origin = `http://127.0.0.1:${port}`;
  let server = null;
  let browser = null;
  const report = { shots: {} };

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
    const context = await createDesktopContext(browser, {
      viewport: VIEWPORT,
      colorScheme: 'dark',
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      timezoneId: 'UTC',
    });
    try {
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(FIXED_CLOCK));
      if (phaseId === 'before') {
        await runBefore(origin, page, browser, engine, report, phase);
      } else {
        await runAfter(origin, page, browser, engine, report, phase);
      }
    } finally {
      await context.close();
    }

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS);
    const reportPath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, 'capture-report.json');
    let previous = {};
    try {
      previous = JSON.parse(readFileSync(reportPath, 'utf8'));
    } catch {
      previous = {};
    }
    const meta = {
      baselineCommit: BEFORE_COMMIT,
      baselineShort: BEFORE_SHORT,
      afterCommit: AFTER_COMMIT,
      afterShort: AFTER_COMMIT.slice(0, 8),
      engine: engineLabel(engine),
      browserVersion: browser.version(),
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      viewportPixels: VIEWPORT,
      dpr: 1,
      theme: 'dark',
      reducedMotion: 'reduce',
      timezone: 'UTC',
      clock: FIXED_CLOCK,
      captureCommand: `${SCRIPT_NAME} --phase ${phaseId}`,
      phases: ['before', 'after'],
    };
    writeFileSync(
      reportPath,
      `${JSON.stringify(
        {
          meta,
          phases: { ...previous.phases, [phaseId]: phase.source },
          shots: { ...previous.shots, ...report.shots },
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(server);
  }
}

await capturePhase();
