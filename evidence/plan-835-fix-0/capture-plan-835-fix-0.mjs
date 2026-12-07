#!/usr/bin/env node
/**
 * Before / After evidence for #835 t0 review fix: the `#/daily` shell route.
 *
 * The task baseline (`87cc4f39`, `origin/main` when PR #861 started) still
 * renders the temporary "路由 #/daily 不存在。" 404 on `#/daily`. The after
 * phase serves this working tree, where the shell lazily dispatches the real
 * daily page, and captures the hub entry plus the unplayed and played states.
 *
 * Prepare the baseline archive once, then run both phases through the fixed
 * capture container:
 *
 *   mkdir -p .plan/plan-835-before
 *   git archive 87cc4f39 | tar -x -C .plan/plan-835-before
 *   npm run screenshots:container -- evidence/plan-835-fix-0/capture-plan-835-fix-0.mjs --phase before
 *   npm run screenshots:container -- evidence/plan-835-fix-0/capture-plan-835-fix-0.mjs --phase after
 *
 * Both phases use the same Vite dev server, Chromium build, 1280x800 DPR-1
 * viewport, dark theme, `reducedMotion: reduce`, UTC timezone and the fixed
 * clock 2026-12-08T12:00:00Z (local noon, so no timezone can move the date key
 * and 2026-12-08 rotates to zhen-sha in share/daily). Each screenshot waits for
 * `networkidle`, its visible state, `document.fonts.ready` and 400 ms.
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
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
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

const SCRIPT_NAME = 'evidence/plan-835-fix-0/capture-plan-835-fix-0.mjs';
const DEFAULT_PREVIEW_PORT = 4197;
const EVIDENCE_DIR = 'evidence/plan-835-fix-0';
const VIEWPORT = { width: 1280, height: 800 };
const BEFORE_COMMIT = '87cc4f39';
const BEFORE_ROOT = '.plan/plan-835-before';
const DAILY_DATE = '2026-12-08';
const DAILY_GAME_ID = 'zhen-sha';
const DAILY_GAME_TITLE = '镇煞';
const DAILY_START_HREF = `#/games/${DAILY_GAME_ID}?daily=${DAILY_DATE}`;
const FIXED_CLOCK = '2026-12-08T12:00:00Z';
const SETTLE_MS = 400;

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
    source: `${BEFORE_COMMIT} (origin/main before PR #861)`,
  },
  after: {
    root: CAPTURE_REPO_ROOT,
    source: 'working tree (PR #861 branch)',
  },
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
 * Point a non-working-tree source at this worktree's dependencies.
 *
 * The baseline archive carries no `node_modules`; a symlink to the repository's
 * installed tree lets its Vite dev server resolve the same pinned toolchain as
 * the after phase.
 */
function prepareBeforeRoot(root) {
  const entry = join(root, 'src/app/app.ts');
  if (!existsSync(entry)) {
    throw new Error(
      `Baseline source not found at ${root}. Prepare it with: ` +
        `mkdir -p ${BEFORE_ROOT} && git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
    );
  }

  // The archive carries no git metadata, so pin the expected pre-fix source
  // instead of trusting the directory name: a stale or post-fix tree must not
  // be labelled as the baseline commit.
  const source = readFileSync(entry, 'utf8');
  const temporary404 =
    "this.renderRouteError('没有找到这个页面', '路由 #/daily 不存在。', false);";
  if (!source.includes(temporary404) || source.includes("import('./daily-page')")) {
    throw new Error(
      `Baseline source at ${root} is not the pre-fix tree for ${BEFORE_COMMIT}: ` +
        'expected the temporary #/daily 404 and no lazy daily-page import.',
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

/** Screenshot one file and append its observed state to the report object. */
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
  const pngSha256 = createHash('sha256').update(readFileSync(filePath)).digest('hex');
  report[key] = {
    file,
    pngSha256,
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

/** Read the shell state the `#/daily` assertion is about. */
function readDailyShell(page) {
  return page.evaluate(() => ({
    route: document.querySelector('#app')?.dataset.route ?? null,
    heading: document.querySelector('#view h1')?.textContent ?? null,
    body: document.querySelector('#view')?.textContent ?? '',
    dailyPage: document.querySelector('[data-testid="daily-page"]') !== null,
    viewClass: document.querySelector('#view')?.className ?? null,
  }));
}

function assertBefore404(state) {
  if (
    state.route !== 'daily' ||
    state.heading !== '没有找到这个页面' ||
    !state.body.includes('路由 #/daily 不存在。') ||
    state.dailyPage ||
    (state.viewClass ?? '').includes('view--daily')
  ) {
    throw new Error(
      `before: expected the temporary #/daily 404, found ${JSON.stringify(state)}`,
    );
  }
}

async function captureBefore(origin, page, browser, engine, report, phase) {
  await page.goto(`${origin}/#/daily`, { waitUntil: 'networkidle' });
  await page.getByText('路由 #/daily 不存在。').waitFor({ state: 'visible' });
  const state = await readDailyShell(page);
  assertBefore404(state);
  await recordShot(page, browser, engine, report, phase, 'beforeDaily404', 'before-daily-404-1280x800.png', {
    url: '#/daily',
    waitCondition: 'goto networkidle, 404 text visible, fonts.ready, 400ms',
    observed: state,
  });
}

/** Read the hub's daily entry used by the after assertions. */
function readHubDailyEntry(page) {
  return page.evaluate(() => {
    const entry = document.querySelector('[data-testid="enter-daily"]');
    return {
      text: entry?.textContent ?? null,
      href: entry?.getAttribute('href') ?? null,
    };
  });
}

async function runAfter(origin, page, browser, engine, report, phase) {
  await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await page.getByTestId('enter-daily').waitFor({ state: 'visible' });
  const hub = await readHubDailyEntry(page);
  if (hub.href !== '#/daily' || !hub.text?.includes(DAILY_GAME_TITLE)) {
    throw new Error(`after: unexpected hub daily entry ${JSON.stringify(hub)}`);
  }
  await recordShot(page, browser, engine, report, phase, 'afterHub', 'after-hub-1280x800.png', {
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
      gameId: today?.getAttribute('data-game-id') ?? null,
      date: today?.getAttribute('data-date') ?? null,
      startHref: document.querySelector('[data-testid="daily-start"]')?.getAttribute('href') ?? null,
      heading: document.querySelector('#view h1')?.textContent ?? null,
    };
  });
  if (
    unplayed.gameId !== DAILY_GAME_ID ||
    unplayed.date !== DAILY_DATE ||
    unplayed.startHref !== DAILY_START_HREF ||
    unplayed.heading !== '每日一局'
  ) {
    throw new Error(`after: unexpected unplayed daily page ${JSON.stringify(unplayed)}`);
  }
  await recordShot(page, browser, engine, report, phase, 'afterDailyUnplayed', 'after-daily-unplayed-1280x800.png', {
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
    api.step(180);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.input('charge');
    api.step(1);
    api.input('strike');
    api.step(1);
    return api.getState();
  });
  if (win.status !== 'won') {
    throw new Error(`after: the fixed win ended with ${win.status}`);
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
    numbers: document.querySelector('[data-testid="daily-numbers"]')?.textContent ?? null,
  }));
  if (
    played.route !== 'daily' ||
    played.result !== '胜利' ||
    played.streak !== '连续 1 天'
  ) {
    throw new Error(`after: unexpected played daily page ${JSON.stringify(played)}`);
  }
  await recordShot(page, browser, engine, report, phase, 'afterDailyPlayed', 'after-daily-played-1280x800.png', {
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
  const report = {};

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
        await captureBefore(origin, page, browser, engine, report, phase);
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
    writeFileSync(
      reportPath,
      `${JSON.stringify({ ...previous, ...report }, null, 2)}\n`,
    );
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(server);
  }
}

await capturePhase();
