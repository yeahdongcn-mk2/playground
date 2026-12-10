#!/usr/bin/env node
/**
 * Before / After evidence for the #968 t1 review fix (PR #981).
 *
 * The fix only changes the temporary `#/achievements` placeholder text back to
 * the page the pre-contract unknown route rendered. Three phases keep the
 * before / after comparison honest:
 *
 * - `before`: `8a692167` (post-#981 main) prints `路由 #/achievements 不存在。`
 * - `pre-contract`: `e876509b` (main before #981) unknown route prints
 *   `路由 #achievements 不存在。` and is the page the fix must restore.
 * - `after`: this working tree prints `路由 #achievements 不存在。` again.
 *
 * Prepare the two baseline trees once, then run every phase through the fixed
 * capture container:
 *
 *   mkdir -p .plan/plan-968-fix-before .plan/plan-968-fix-pre-contract
 *   git archive 8a692167 | tar -x -C .plan/plan-968-fix-before
 *   git archive e876509b | tar -x -C .plan/plan-968-fix-pre-contract
 *   npm run screenshots:container -- evidence/plan-968-fix-0/capture-route-error.mjs --phase before
 *   npm run screenshots:container -- evidence/plan-968-fix-0/capture-route-error.mjs --phase pre-contract
 *   npm run screenshots:container -- evidence/plan-968-fix-0/capture-route-error.mjs --phase after
 *
 * Every phase serves its source tree with the same Vite dev server, Chromium
 * build, 1280x800 DPR-1 viewport, dark theme, `reducedMotion: reduce`, UTC
 * timezone and fixed clock. Each assertion runs before its screenshot, so a
 * drifted tree fails without writing a misleading PNG.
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

const SCRIPT_NAME = 'evidence/plan-968-fix-0/capture-route-error.mjs';
const DEFAULT_PREVIEW_PORT = 4197;
const EVIDENCE_DIR = 'evidence/plan-968-fix-0';
const VIEWPORT = { width: 1280, height: 800 };
const FIXED_CLOCK = '2026-12-08T12:00:00Z';
const SETTLE_MS = 400;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const ROUTE_HASH = '#/achievements';
const ROUTE_TITLE = '没有找到这个页面';
const PAGE_TITLE = `${ROUTE_TITLE} · Playground Arcade`;

/** One source tree per phase; `expected` records the observed page contract. */
const PHASES = {
  before: {
    root: '.plan/plan-968-fix-before',
    source: '8a692167 (post-#981 main)',
    expectedRoute: 'achievements',
    expectedMessage: '路由 #/achievements 不存在。',
    shot: 'before-achievements-1280x800.png',
  },
  'pre-contract': {
    root: '.plan/plan-968-fix-pre-contract',
    source: 'e876509b (pre-contract main)',
    expectedRoute: 'unknown',
    expectedMessage: '路由 #achievements 不存在。',
    shot: 'pre-contract-achievements-1280x800.png',
  },
  after: {
    root: CAPTURE_REPO_ROOT,
    source: 'working tree (#968 t1 review fix)',
    expectedRoute: 'achievements',
    expectedMessage: '路由 #achievements 不存在。',
    shot: 'after-achievements-1280x800.png',
  },
};

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    DECLARED_CAPTURE_TARGETS,
    DEFAULT_PREVIEW_PORT,
  );
}

function parsePhase(args) {
  const flag = '--phase';
  const index = args.indexOf(flag);
  const phase = index === -1 ? undefined : args[index + 1];
  if (phase === undefined || !Object.hasOwn(PHASES, phase)) {
    throw new Error(
      `usage: node ${SCRIPT_NAME} --phase before|pre-contract|after ` +
        `(received ${JSON.stringify(phase)})`,
    );
  }
  return phase;
}

/**
 * Point the baseline source at this worktree's dependencies.
 *
 * The archive carries no `node_modules`; a symlink to the repository's
 * installed tree lets its Vite dev server resolve the same toolchain as the
 * after phase.
 */
function prepareRoot(root, phaseId) {
  const appPath = join(root, 'src/app/app.ts');
  if (!existsSync(appPath)) {
    throw new Error(
      `Baseline source not found at ${root}. Prepare it with: ` +
        `mkdir -p .plan/plan-968-fix-${phaseId} && git archive <commit> | ` +
        `tar -x -C .plan/plan-968-fix-${phaseId}`,
    );
  }

  // The archives carry no git metadata, so pin the expected source instead of
  // trusting the directory name: a stale tree must not be labelled as a phase.
  const app = readFileSync(appPath, 'utf8');
  if (phaseId === 'before') {
    if (!app.includes("route.kind === 'achievements'")) {
      throw new Error(
        `before: ${root} is not post-#981 main (the achievements branch is missing).`,
      );
    }
    if (!app.includes("'路由 #/achievements 不存在。'")) {
      throw new Error(
        `before: ${root} does not print the post-#981 placeholder text.`,
      );
    }
  } else if (phaseId === 'pre-contract') {
    if (app.includes("route.kind === 'achievements'")) {
      throw new Error(
        `pre-contract: ${root} already routes #/achievements; it is not e876509b.`,
      );
    }
    if (!app.includes('路由 #${route.path} 不存在。')) {
      throw new Error(
        `pre-contract: ${root} does not use the unknown-route message template.`,
      );
    }
  }

  // The working tree already has its installed dependencies; only the
  // baseline archives need the shared node_modules symlink.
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

/** Let fonts and transitions settle before the screenshot. */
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

/** Read the visible page contract the assertions and the report care about. */
function readRouteError(page) {
  return page.evaluate(() => {
    const view = document.querySelector('#view');
    const error = view?.querySelector('.route-error');
    const paragraphs = error?.querySelectorAll('p') ?? [];
    return {
      route: document.querySelector('#app')?.dataset.route ?? null,
      heading: error?.querySelector('h1')?.textContent ?? null,
      message: paragraphs[1]?.textContent ?? null,
      gameMountCount: view?.querySelectorAll('.game-mount').length ?? 0,
      title: document.title,
      innerHTML: error?.innerHTML ?? null,
    };
  });
}

function assertRouteError(state, phase, phaseId) {
  const expected = {
    route: phase.expectedRoute,
    heading: ROUTE_TITLE,
    message: phase.expectedMessage,
    title: PAGE_TITLE,
    gameMountCount: 0,
  };
  const drifted = Object.entries(expected).filter(
    ([key, value]) => state[key] !== value,
  );
  if (drifted.length > 0) {
    throw new Error(
      `${phaseId}: unexpected route-error page, drifted keys ` +
        `${drifted.map(([key]) => key).join(', ')}: ${JSON.stringify(state)}`,
    );
  }
  if (typeof state.innerHTML !== 'string' || state.innerHTML === '') {
    throw new Error(`${phaseId}: route-error page rendered no markup`);
  }
}

async function capturePhase() {
  const phaseId = parsePhase(ARGS);
  const phase = { id: phaseId, ...PHASES[phaseId] };
  const engine = parseCaptureEngine(ARGS);
  const root = resolve(CAPTURE_REPO_ROOT, PHASES[phaseId].root);
  prepareRoot(root, phaseId);

  const port = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
  const origin = `http://127.0.0.1:${port}`;
  let server = null;
  let browser = null;
  const report = { shots: {} };
  const shotPath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, phase.shot);
  let state = null;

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
      await page.goto(`${origin}/${ROUTE_HASH}`, { waitUntil: 'networkidle' });
      await page.locator('#view .route-error').waitFor({ timeout: 10_000 });
      await settle(page);

      state = await readRouteError(page);
      assertRouteError(state, phase, phaseId);

      await captureScreenshot(page, phase.shot, {
        engine,
        fullPage: false,
        outputDir: EVIDENCE_DIR,
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });
    } finally {
      await context.close();
    }

    const png = readPngSize(shotPath);
    if (png.width !== VIEWPORT.width || png.height !== VIEWPORT.height) {
      throw new Error(
        `${phase.shot}: expected a ${VIEWPORT.width}x${VIEWPORT.height} PNG, ` +
          `found ${png.width}x${png.height}`,
      );
    }
    const pngSha256 = createHash('sha256').update(readFileSync(shotPath)).digest('hex');

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS);
    const reportPath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, 'capture-report.json');
    let previous = {};
    try {
      previous = JSON.parse(readFileSync(reportPath, 'utf8'));
    } catch {
      previous = {};
    }
    const meta = {
      baselineCommit: '8a692167',
      preContractCommit: 'e876509b',
      afterSource: 'working tree (#968 t1 review fix)',
      engine: engineLabel(engine),
      browserVersion: browser.version(),
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      viewportPixels: VIEWPORT,
      dpr: 1,
      theme: 'dark',
      reducedMotion: 'reduce',
      timezone: 'UTC',
      clock: FIXED_CLOCK,
      url: ROUTE_HASH,
      captureCommand: `${SCRIPT_NAME} --phase ${phaseId}`,
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      phases: ['before', 'pre-contract', 'after'],
    };
    report.shots[phaseId] = {
      file: phase.shot,
      phase: phaseId,
      pngSha256,
      png,
      engine: engineLabel(engine),
      browserVersion: browser.version(),
      source: phase.source,
      observed: state,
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
    console.log(
      `${phaseId}: captured ${phase.shot} sha256=${pngSha256} ` +
        `route=${state.route} message=${JSON.stringify(state.message)}`,
    );
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(server);
  }
}

await capturePhase();
