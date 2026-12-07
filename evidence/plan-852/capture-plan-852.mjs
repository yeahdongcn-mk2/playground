#!/usr/bin/env node
/**
 * Before / After evidence for #852: an unusable challenge and a daily parameter
 * on the same hash.
 *
 * `#/games/snake?daily=2026-12-09&challenge=not-a-code` is the combination from
 * the issue: the challenge parameter wins but cannot open, so before this
 * change the shell rendered one `role="status"` challenge notice plus a second
 * `role="status"` daily notice. After the change the same combination renders a
 * single merged challenge notice.
 *
 * The two phases are captured from two source trees so the comparison is
 * meaningful:
 *
 * - `before` serves `.plan/plan-852-before`, an unmodified `git archive` of the
 *   task baseline (`a4011175`, `origin/main` when the task started),
 * - `after` serves this working tree.
 *
 * Prepare the baseline archive once, then run each phase through the fixed
 * capture container:
 *
 *   mkdir -p .plan/plan-852-before
 *   git archive a4011175 | tar -x -C .plan/plan-852-before
 *   npm run screenshots:container -- evidence/plan-852/capture-plan-852.mjs --phase before
 *   npm run screenshots:container -- evidence/plan-852/capture-plan-852.mjs --phase after
 *
 * Both phases use the same Vite dev server, Chromium build, 1280x800 DPR-1
 * viewport, dark theme, `reducedMotion: reduce`, URL, and wait condition:
 * `networkidle`, then the challenge notice, then `document.fonts.ready` and a
 * 400 ms settle before a viewport screenshot.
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

const SCRIPT_NAME = 'evidence/plan-852/capture-plan-852.mjs';
const DEFAULT_PREVIEW_PORT = 4196;
const EVIDENCE_DIR = 'evidence/plan-852';
const URL_HASH = '#/games/snake?daily=2026-12-09&challenge=not-a-code';
const VIEWPORT = { width: 1280, height: 800 };
const BEFORE_COMMIT = 'a4011175';
const BEFORE_ROOT = '.plan/plan-852-before';

const ARGS = process.argv.slice(2);
const DECLARED_CAPTURE_TARGETS = [CAPTURE_TARGET_IDS.DESKTOP];
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    DECLARED_CAPTURE_TARGETS,
    DEFAULT_PREVIEW_PORT,
  );
}

/** One source tree per phase; `expectedNotices` pins the intended fix. */
const PHASES = {
  before: {
    root: BEFORE_ROOT,
    file: 'before-1280x800.png',
    baseline: `${BEFORE_COMMIT} (origin/main)`,
    expectedNotices: 2,
  },
  after: {
    root: CAPTURE_REPO_ROOT,
    file: 'after-1280x800.png',
    baseline: 'working tree',
    expectedNotices: 1,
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

/**
 * Read the state this evidence is about: the number of polite live regions and
 * the exact notice copy. The page must have exactly one `role="status"` region
 * after the fix and still describe all four consequences.
 */
async function readNoticeState(page) {
  return page.evaluate(() => {
    const notices = [...document.querySelectorAll('[role="status"]')];
    return {
      roleStatusCount: notices.length,
      challengeText:
        document.querySelector('[data-testid="challenge-notice"]')?.textContent ?? null,
      dailyText:
        document.querySelector('[data-testid="daily-notice"]')?.textContent ?? null,
      gameCanvasMounted: document.querySelector('.game-mount canvas') !== null,
    };
  });
}

function assertNoticeState(phase, state) {
  if (state.roleStatusCount !== phase.expectedNotices) {
    throw new Error(
      `${phase.id}: expected ${phase.expectedNotices} role="status" regions, found ` +
        `${state.roleStatusCount} (${JSON.stringify(state)})`,
    );
  }
  const challenge = state.challengeText ?? '';
  for (const fragment of ['挑战链接不可用', '挑战码已损坏', '已按普通随机开局']) {
    if (!challenge.includes(fragment)) {
      throw new Error(
        `${phase.id}: challenge notice is missing ${JSON.stringify(fragment)}: ` +
          `${JSON.stringify(challenge)}`,
      );
    }
  }
  if (phase.id === 'after' && !challenge.includes('每日参数已忽略')) {
    throw new Error(
      `after: merged challenge notice is missing "每日参数已忽略": ${JSON.stringify(challenge)}`,
    );
  }
  if (phase.id === 'before' && (state.dailyText ?? '') === '') {
    throw new Error('before: the baseline should render a separate daily notice');
  }
}

async function capturePhase() {
  const phaseId = parsePhase(ARGS);
  const phase = { id: phaseId, ...PHASES[phaseId] };
  const engine = parseCaptureEngine(ARGS);
  const root = resolve(CAPTURE_REPO_ROOT, phase.root);
  if (phaseId === 'before') {
    prepareBeforeRoot(root);
  }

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
    const context = await createDesktopContext(browser, {
      viewport: VIEWPORT,
      colorScheme: 'dark',
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    try {
      const page = await context.newPage();
      await page.goto(`${origin}/${URL_HASH}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="challenge-notice"]', {
        timeout: 20_000,
      });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);

      const state = await readNoticeState(page);
      assertNoticeState(phase, state);

      await captureScreenshot(page, phase.file, {
        engine,
        fullPage: false,
        outputDir: EVIDENCE_DIR,
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });

      const filePath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, phase.file);
      const pngSha256 = createHash('sha256')
        .update(readFileSync(filePath))
        .digest('hex');
      const reportPath = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, 'capture-report.json');
      let report = {};
      try {
        report = JSON.parse(readFileSync(reportPath, 'utf8'));
      } catch {
        report = {};
      }
      report[phaseId] = {
        file: phase.file,
        pngSha256,
        engine: engineLabel(engine),
        browserVersion: browser.version(),
        url: URL_HASH,
        viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
        dpr: 1,
        theme: 'dark',
        reducedMotion: 'reduce',
        source: phase.baseline,
        waitCondition: 'networkidle, challenge-notice, fonts.ready, 400ms',
        roleStatusCount: state.roleStatusCount,
        challengeText: state.challengeText,
        dailyText: state.dailyText,
        gameCanvasMounted: state.gameCanvasMounted,
      };
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
      console.log(
        `${phaseId}: captured ${phase.file} with ${state.roleStatusCount} role="status" region(s)`,
      );
      console.log(`  challenge: ${JSON.stringify(state.challengeText)}`);
      console.log(`  daily:     ${JSON.stringify(state.dailyText)}`);
    } finally {
      await context.close();
    }

    assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS);
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(server);
  }
}

await capturePhase();
