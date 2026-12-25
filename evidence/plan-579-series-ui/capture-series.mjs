#!/usr/bin/env node
/**
 * Before / After evidence capture for the online Minesweeper series score block
 * (#579 t1).
 *
 * The real `#/online/minesweeper` route is still on the open entry PR (#607),
 * not on main, so the built site cannot reach the room view. This script
 * renders the shared evidence harness instead: it mounts the real `App` shell
 * and the production `mountOnlineRoom` composition root. The only fake seam is
 * the documented WebSocket factory, which feeds deterministic room states.
 *
 * Before is an archived copy of the task baseline (origin/main at ticket start)
 * under `.plan/plan-579-before`, prepared with `git archive` as the README
 * explains. After is the working tree. Both are served by Vite dev and captured
 * with the same Playwright contexts, viewport, dark theme and scenarios.
 *
 * The script owns the two dev servers, so one invocation records every state:
 *
 *   npm run screenshots:container -- evidence/plan-579-series-ui/capture-series.mjs
 *
 * The container entry accepts this repository-relative `.mjs` path directly
 * (Issue #647) and runs it inside the pinned Playwright image, so no
 * `screenshots:*` package target is needed; the script's own
 * `--print-capture-targets` declaration supplies the desktop/mobile targets and
 * default preview port. Running the file with node is still useful for that
 * declaration and for host previews, but only the container bytes are the
 * committed evidence.
 */
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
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
  createMobileContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  assertPortAvailable,
  parsePreviewPortPair,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-579-series-ui/capture-series.mjs';
const DEFAULT_PREVIEW_PORT = 4195;
const ARGS = process.argv.slice(2);

/** Always records one desktop DPR-1 and one mobile DPR-2 context. */
function captureTargets(args) {
  // This evidence target always records one desktop and one mobile pass; it
  // takes no target-changing flags, so the declaration is argv-independent.
  void args;
  return [CAPTURE_TARGET_IDS.DESKTOP, CAPTURE_TARGET_IDS.MOBILE];
}

const DECLARED_CAPTURE_TARGETS = captureTargets(ARGS);
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_CAPTURE_TARGETS, DEFAULT_PREVIEW_PORT);
}

const ENGINE = parseCaptureEngine(ARGS);
const REPO_ROOT = CAPTURE_REPO_ROOT;
const EVIDENCE_DIR = 'evidence/plan-579-series-ui';
const DEFAULT_BEFORE_ROOT = '.plan/plan-579-before';
const { port: AFTER_PORT, pairedPort: BEFORE_PORT } = parsePreviewPortPair(
  process.env.PREVIEW_PORT,
  DEFAULT_PREVIEW_PORT,
);
const AFTER_ORIGIN = `http://127.0.0.1:${AFTER_PORT}`;
const BEFORE_ORIGIN = `http://127.0.0.1:${BEFORE_PORT}`;

const STATES = [
  { id: 'playing-1-0', pending: false },
  { id: 'playing-1-1', pending: false },
  { id: 'finished-2-1', pending: false },
  { id: 'finished-1-0', pending: true },
];

const VIEWPORTS = [
  { kind: 'desktop', width: 1440, height: 1000 },
  { kind: 'mobile', width: 390, height: 844 },
];

function harnessUrl(origin, state) {
  const query = new URLSearchParams({ state: state.id });
  if (state.pending) {
    query.set('rematch', 'pending');
  }
  return `${origin}/${EVIDENCE_DIR}/harness.html?${query.toString()}`;
}

/**
 * Make the baseline tree loadable: copy the shared harness in and point its
 * dependency tree at this checkout's `node_modules` (same lockfile).
 */
function prepareBeforeRoot(beforeRoot) {
  if (!existsSync(join(beforeRoot, 'package.json'))) {
    throw new Error(
      `Before worktree ${beforeRoot} is missing. Prepare the task baseline first:\n` +
        '  mkdir -p .plan/plan-579-before\n' +
        '  git archive <baseline-commit> | tar -x -C .plan/plan-579-before',
    );
  }
  const beforeEvidence = join(beforeRoot, EVIDENCE_DIR);
  mkdirSync(beforeEvidence, { recursive: true });
  for (const file of ['harness.html', 'harness.ts']) {
    copyFileSync(join(REPO_ROOT, EVIDENCE_DIR, file), join(beforeEvidence, file));
  }
  const link = join(beforeRoot, 'node_modules');
  const target = join(REPO_ROOT, 'node_modules');
  let current = null;
  try {
    const stats = lstatSync(link);
    current = stats.isSymbolicLink() ? readlinkSync(link) : null;
    if (!stats.isSymbolicLink()) {
      return;
    }
  } catch {
    current = null;
  }
  if (current !== target) {
    if (current !== null) {
      unlinkSync(link);
    }
    symlinkSync(target, link, 'dir');
  }
}

function startDevServer(root, port) {
  const viteEntry = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(
    process.execPath,
    [viteEntry, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  process.on('exit', () => child.kill('SIGTERM'));
  return child;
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

async function loadScenario(page, url, state, phase) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => document.body.dataset.evidenceReady === 'true',
    undefined,
    { timeout: 20_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);

  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    scenario: document.body.dataset.evidenceScenario ?? '',
    seriesVisible:
      document.querySelector('[data-testid="series"]') !== null
        ? !document
            .querySelector('[data-testid="series"]')
            .hasAttribute('hidden')
        : false,
  }));
  if (metrics.scrollWidth > metrics.clientWidth) {
    throw new Error(
      `${state.id}: horizontal overflow (${metrics.scrollWidth} > ${metrics.clientWidth})`,
    );
  }
  if (!state.id.startsWith('finished')) {
    const countdowns = await page.evaluate(() => ({
      turn: document.querySelector('[data-testid="turn-countdown"]')?.textContent ?? null,
      match: document.querySelector('[data-testid="match-countdown"]')?.textContent ?? null,
    }));
    if (countdowns.turn !== '0:30' || countdowns.match !== '10:00') {
      throw new Error(
        `${state.id}: frozen countdowns expected 0:30 / 10:00, got ${JSON.stringify(countdowns)}`,
      );
    }
  }
  const expectSeries = phase === 'after';
  if (metrics.seriesVisible !== expectSeries) {
    throw new Error(
      `${state.id}: series block visible=${String(metrics.seriesVisible)}, expected ${String(expectSeries)} for ${phase}`,
    );
  }
  if (phase === 'after') {
    const rematch = await page.evaluate(() => {
      const button = document.querySelector('[data-testid="rematch"]');
      return button === null
        ? null
        : {
            text: button.textContent ?? '',
            disabled: button.hasAttribute('disabled'),
          };
    });
    if (state.id === 'finished-2-1' && rematch?.text !== '再来一轮系列赛') {
      throw new Error(
        `${state.id}: expected the decided rematch label, got ${JSON.stringify(rematch)}`,
      );
    }
    if (
      state.pending &&
      (rematch?.text !== '已申请下一局，等待对手' || !rematch.disabled)
    ) {
      throw new Error(
        `${state.id}: expected the pending rematch state, got ${JSON.stringify(rematch)}`,
      );
    }
  }
  return metrics;
}

function viewportContext(browser, viewport) {
  return viewport.kind === 'desktop'
    ? createDesktopContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: 'dark',
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
      })
    : createMobileContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        screen: { width: viewport.width, height: viewport.height },
        colorScheme: 'dark',
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
      });
}

/**
 * Capture every state for one phase (`before` / `after`) and one origin.
 * Returns one report row per screenshot.
 */
async function capturePhase(browser, origin, phase) {
  const rows = [];
  for (const viewport of VIEWPORTS) {
    const context = await viewportContext(browser, viewport);
    try {
      const page = await context.newPage();
      for (const state of STATES) {
        const name = `${phase}-${state.id}${state.pending ? '-pending' : ''}-${viewport.kind}.png`;
        const url = harnessUrl(origin, state);
        const metrics = await loadScenario(page, url, state, phase);
        await captureScreenshot(page, name, {
          engine: ENGINE,
          fullPage: true,
          outputDir: EVIDENCE_DIR,
          colorScheme: 'dark',
          reducedMotion: 'reduce',
        });
        rows.push({
          file: name,
          phase,
          state: state.id,
          pending: state.pending,
          viewport: `${viewport.width}x${viewport.height}`,
          deviceScaleFactor: viewport.kind === 'desktop' ? 1 : 2,
          theme: 'dark',
          scrollWidth: metrics.scrollWidth,
          clientWidth: metrics.clientWidth,
          scrollHeight: metrics.scrollHeight,
          seriesVisible: metrics.seriesVisible,
          origin,
        });
        console.log(
          `captured ${name} (${viewport.width}x${viewport.height}, scroll ${metrics.scrollHeight}px, series=${String(metrics.seriesVisible)})`,
        );
      }
    } finally {
      await context.close();
    }
  }
  return rows;
}

async function captureBaselineAndAfter() {
  const beforeRoot = resolve(
    REPO_ROOT,
    process.env.BEFORE_ROOT ?? DEFAULT_BEFORE_ROOT,
  );
  prepareBeforeRoot(beforeRoot);

  const rows = [];
  let beforeServer = null;
  let afterServer = null;
  let browser = null;
  try {
    await assertPortAvailable(AFTER_PORT, '127.0.0.1', { serverName: 'dev' });
    await assertPortAvailable(BEFORE_PORT, '127.0.0.1', { serverName: 'dev' });

    // Sequential servers keep the shared Vite dep cache from being written by
    // two roots at once; the browser contexts stay deterministic either way.
    beforeServer = startDevServer(beforeRoot, BEFORE_PORT);
    await waitForPreviewServer(beforeServer, {
      origin: BEFORE_ORIGIN,
      port: BEFORE_PORT,
      serverName: 'dev',
      timeoutMs: 60_000,
    });

    browser = await launchCaptureBrowser(ENGINE);
    rows.push(...(await capturePhase(browser, BEFORE_ORIGIN, 'before')));
    await stopServer(beforeServer);
    beforeServer = null;

    afterServer = startDevServer(REPO_ROOT, AFTER_PORT);
    await waitForPreviewServer(afterServer, {
      origin: AFTER_ORIGIN,
      port: AFTER_PORT,
      serverName: 'dev',
      timeoutMs: 60_000,
    });

    rows.push(...(await capturePhase(browser, AFTER_ORIGIN, 'after')));

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS);
    return rows;
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(beforeServer);
    await stopServer(afterServer);
  }
}

const rows = await captureBaselineAndAfter();
writeFileSync(
  join(REPO_ROOT, EVIDENCE_DIR, 'capture-report.json'),
  `${JSON.stringify(
    {
      engine: engineLabel(ENGINE),
      previewPort: AFTER_PORT,
      beforePort: BEFORE_PORT,
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'host',
      rows,
    },
    null,
    2,
  )}\n`,
);
console.log(`Captured ${rows.length} series-UI screenshots into ${EVIDENCE_DIR}`);
