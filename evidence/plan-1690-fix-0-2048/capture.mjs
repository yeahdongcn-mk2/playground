#!/usr/bin/env node
/**
 * Real Before / After evidence for the PR #1740 review fix (#1690/t3).
 *
 * The PR wires the 2048 operation panel to the shared keyboard contract and
 * adds a keyboard pause state. The review asked for real Before / After
 * captures of the visible UI changes:
 *
 * - `before`: baseline main 3a3f4e71 (the PR branch's base). The operation
 *   panel only lists the direction keys, touch and R; pressing P does nothing
 *   and the status stays 「进行中」.
 * - `after`: the origin/main-reachable PR #1740 squash merge commit cd9f75c9
 *   (product tree identical to the historical PR branch commit 07384377, which
 *   is provenance only). The panel adds 「空格 / Enter 开始 / 继续」 and
 *   「P / Esc 暂停 / 继续」 rows, keeps the visible W A S D order, and the same
 *   start + P scenario now shows 「已暂停」.
 *
 * Prepare the two pinned product trees on the host (they live in the
 * gitignored `.plan/` directory), then run each phase through the fixed
 * capture container:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1690-fix-0-2048-before .plan/plan-1690-fix-0-2048-after
 *   git archive 3a3f4e7176f06a837404ced44a5667964bab6ec3 | tar -x -C .plan/plan-1690-fix-0-2048-before
 *   git archive cd9f75c942502e9019313b30e2c48d28ff0e3798 | tar -x -C .plan/plan-1690-fix-0-2048-after
 *   npm run screenshots:container -- evidence/plan-1690-fix-0-2048/capture.mjs --phase before
 *   npm run screenshots:container -- evidence/plan-1690-fix-0-2048/capture.mjs --phase after
 *
 * Both phases serve their archived source tree with the same Vite dev server,
 * Chromium build, dark theme, reduced motion, zh-CN locale, UTC timezone and
 * fixed clock. Every capture asserts the scenario contract (page state, panel
 * rows, status, announcer, score, PNG dimensions and zero horizontal overflow)
 * before writing, so a drifted tree fails instead of writing a misleading PNG.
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
  CAPTURE_IMAGE_TAG_VAR,
  CAPTURE_PLATFORM_VAR,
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
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1690-fix-0-2048/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1690-fix-0-2048';
const REPORT_NAME = 'capture-report.json';
const DEFAULT_PREVIEW_PORT = 4693;
const BEFORE_COMMIT = '3a3f4e7176f06a837404ced44a5667964bab6ec3';
const AFTER_COMMIT = 'cd9f75c942502e9019313b30e2c48d28ff0e3798';
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const DEBUG_SEED = '135';
const COLOR_BOARD = '2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.';
const MERGE_BOARD = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
const ENGINE = 'chromium';
const THEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';

const PHASES = {
  before: {
    root: '.plan/plan-1690-fix-0-2048-before',
    commit: BEFORE_COMMIT,
    short: BEFORE_COMMIT.slice(0, 8),
    label: 'main before PR #1740',
  },
  after: {
    root: '.plan/plan-1690-fix-0-2048-after',
    commit: AFTER_COMMIT,
    short: AFTER_COMMIT.slice(0, 8),
    label: 'PR #1740 review fix',
  },
};

const VIEWPORTS = [
  { name: '1440x1000', width: 1440, height: 1000, fullPage: false },
  { name: '320x640', width: 320, height: 640, fullPage: true },
];

const DIRECTION_ROW = {
  keys: ['↑', '↓', '←', '→', 'W', 'A', 'S', 'D'],
  action: '滑动并合并',
};
const TOUCH_ROW = { keys: [], action: '在棋盘上滑动' };
const RESTART_ROW = { keys: ['R'], action: '开始 / 重新开始' };
const EXPECTED_ROWS = {
  before: [DIRECTION_ROW, TOUCH_ROW, RESTART_ROW],
  after: [
    DIRECTION_ROW,
    TOUCH_ROW,
    { keys: ['空格', 'Enter'], action: '开始 / 继续' },
    { keys: ['P', 'Esc'], action: '暂停 / 继续' },
    RESTART_ROW,
  ],
};

const SCENARIOS = [
  {
    id: 'ready',
    board: COLOR_BOARD,
    steps: ['load the debug board in READY state'],
    expected: {
      before: {
        status: '准备开始',
        announcer: '',
        score: '0',
        overlayHidden: false,
      },
      after: {
        status: '准备开始',
        announcer: '',
        score: '0',
        overlayHidden: false,
      },
    },
  },
  {
    id: 'paused',
    board: MERGE_BOARD,
    steps: [
      'load the debug board in READY state',
      'press ArrowLeft to start and merge (score 60)',
      'press KeyP',
    ],
    expected: {
      before: {
        status: '进行中',
        announcer: '游戏开始',
        score: '60',
        overlayHidden: true,
      },
      after: {
        status: '已暂停',
        announcer: '游戏已暂停',
        score: '60',
        overlayHidden: true,
      },
    },
  },
];

function scenarioUrl(scenario) {
  const debugQuery = new URLSearchParams({
    debug: '1',
    board: scenario.board,
    seed: DEBUG_SEED,
  });
  return `#/games/2048?${debugQuery.toString()}`;
}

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
 * Point an archived baseline source tree at this worktree's dependencies.
 *
 * The archive carries no `node_modules`; a symlink to the repository's
 * installed tree lets its Vite dev server resolve the same toolchain as the
 * after phase.
 */
function prepareRoot(root, phaseId) {
  const phase = PHASES[phaseId];
  const viewPath = join(root, 'src/games/2048/view.ts');
  if (!existsSync(viewPath)) {
    throw new Error(
      `Baseline source not found at ${root}. Prepare it with: ` +
        `mkdir -p ${phase.root} && git archive ${phase.commit} | tar -x -C ${phase.root}`,
    );
  }

  // The archives carry no git metadata, so pin the expected source instead of
  // trusting the directory name: a stale tree must not be labelled as a phase.
  const source = readFileSync(viewPath, 'utf8');
  if (phaseId === 'before') {
    if (source.includes('keyboardPanelHtml')) {
      throw new Error(
        `before: ${root} already contains the shared keyboard panel; it is not ${phase.commit}.`,
      );
    }
    if (!source.includes('<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>')) {
      throw new Error(
        `before: ${root} does not contain the original W A S D panel row.`,
      );
    }
  } else {
    if (!source.includes('keyboardPanelHtml')) {
      throw new Error(
        `after: ${root} is missing the shared keyboard panel; it is not ${phase.commit}.`,
      );
    }
    if (
      !source.includes(
        "const DIRECTION_LETTER_CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD'] as const;",
      )
    ) {
      throw new Error(
        `after: ${root} does not keep the visible W A S D direction order.`,
      );
    }
    if (!source.includes('function keyboardCodeFor(')) {
      throw new Error(
        `after: ${root} is missing the legacy keyboard code fallback.`,
      );
    }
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

/** Read the PNG IHDR so the report records the actual committed dimensions. */
function readPngSize(path) {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`${path} is not a PNG file`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Read the visible page contract the assertions and the report care about. */
function probePage(page) {
  return page.evaluate(() => {
    const textOf = (testId) =>
      (document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    const panel = document.querySelector('.game-2048-panel .control-list');
    const rows = panel
      ? [...panel.children].map((row) => ({
          keys: [...row.querySelectorAll('kbd')].map((key) =>
            (key.textContent ?? '').trim(),
          ),
          action: (row.querySelector('dd')?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim(),
        }))
      : [];
    const overlay = document.querySelector('[data-testid="overlay"]');
    return {
      status: textOf('status'),
      score: textOf('score'),
      announcer: textOf('announcer'),
      overlayHidden: overlay?.hidden ?? null,
      rows,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: window.scrollY,
      horizontalOverflow: Math.max(
        0,
        document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    };
  });
}

function assertProbe(probe, phaseId, scenario, viewport) {
  const expected = scenario.expected[phaseId];
  const problems = [];
  for (const field of ['status', 'announcer', 'score', 'overlayHidden']) {
    if (probe[field] !== expected[field]) {
      problems.push(
        `${field}: expected ${JSON.stringify(expected[field])}, got ${JSON.stringify(probe[field])}`,
      );
    }
  }
  const expectedRows = EXPECTED_ROWS[phaseId];
  if (JSON.stringify(probe.rows) !== JSON.stringify(expectedRows)) {
    problems.push(
      `panel rows: expected ${JSON.stringify(expectedRows)}, got ${JSON.stringify(probe.rows)}`,
    );
  }
  if (probe.viewport.width !== viewport.width || probe.viewport.height !== viewport.height) {
    problems.push(
      `viewport: expected ${viewport.width}x${viewport.height}, got ${probe.viewport.width}x${probe.viewport.height}`,
    );
  }
  if (probe.horizontalOverflow !== 0) {
    problems.push(`horizontal overflow: ${probe.horizontalOverflow}px`);
  }
  if (problems.length > 0) {
    throw new Error(
      `${phaseId}/${scenario.id}/${viewport.name}: unexpected page state:\n  ` +
        problems.join('\n  '),
    );
  }
}

async function prepareScenario(page, origin, phaseId, scenario) {
  await page.goto(`${origin}/${scenarioUrl(scenario)}`, {
    waitUntil: 'networkidle',
  });
  await page
    .locator('[data-testid="2048-board"] canvas')
    .waitFor({ timeout: 15_000 });
  await page
    .getByTestId('overlay-title')
    .filter({ hasText: '合并出 2048' })
    .waitFor({ timeout: 15_000 });
  await page
    .getByTestId('status')
    .filter({ hasText: '准备开始' })
    .waitFor({ timeout: 15_000 });
  await settleCapturePaint(page);

  if (scenario.id === 'paused') {
    await page.keyboard.press('ArrowLeft');
    await page
      .getByTestId('status')
      .filter({ hasText: '进行中' })
      .waitFor({ timeout: 10_000 });
    await page
      .getByTestId('score')
      .filter({ hasText: '60' })
      .waitFor({ timeout: 10_000 });
    await page.keyboard.press('KeyP');
    await page
      .getByTestId('status')
      .filter({ hasText: scenario.expected[phaseId].status })
      .waitFor({ timeout: 10_000 });
    await settleCapturePaint(page);
  }
}

async function capturePhase() {
  const phaseId = parsePhase(ARGS);
  const phase = { id: phaseId, ...PHASES[phaseId] };
  const root = resolve(CAPTURE_REPO_ROOT, phase.root);
  prepareRoot(root, phaseId);

  const port = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
  const origin = `http://127.0.0.1:${port}`;
  let server = null;
  let browser = null;
  const shots = {};

  try {
    await assertPortAvailable(port, '127.0.0.1', { serverName: 'dev' });
    server = startDevServer(root, port);
    await waitForPreviewServer(server, {
      origin,
      port,
      serverName: 'dev',
      timeoutMs: 60_000,
    });

    browser = await launchCaptureBrowser(ENGINE);
    for (const viewport of VIEWPORTS) {
      const context = await createDesktopContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: THEME,
        deviceScaleFactor: 1,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezoneId: TIMEZONE,
      });
      try {
        for (const scenario of SCENARIOS) {
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', (error) => {
            errors.push(`pageerror: ${error.message}`);
          });
          page.on('console', (message) => {
            if (message.type() === 'error') {
              errors.push(`console: ${message.text()}`);
            }
          });
          try {
            await page.clock.setFixedTime(new Date(FIXED_CLOCK));
            await prepareScenario(page, origin, phaseId, scenario);
            const probe = await probePage(page);
            assertProbe(probe, phaseId, scenario, viewport);
            if (errors.length > 0) {
              throw new Error(
                `${phaseId}/${scenario.id}/${viewport.name}: page errors: ${errors.join('; ')}`,
              );
            }

            const name = `${phaseId}-2048-${scenario.id}-${viewport.name}.png`;
            await captureScreenshot(page, name, {
              engine: ENGINE,
              fullPage: viewport.fullPage,
              outputDir: EVIDENCE_DIR,
              colorScheme: THEME,
              reducedMotion: REDUCED_MOTION,
              stable: true,
            });

            const path = join(CAPTURE_REPO_ROOT, EVIDENCE_DIR, name);
            const bytes = readFileSync(path);
            const png = readPngSize(path);
            if (png.width !== viewport.width) {
              throw new Error(
                `${name}: expected width ${viewport.width}, found ${png.width}`,
              );
            }
            if (viewport.fullPage && png.height < viewport.height) {
              throw new Error(
                `${name}: full-page PNG height ${png.height} is smaller than viewport ${viewport.height}`,
              );
            }
            if (!viewport.fullPage && png.height !== viewport.height) {
              throw new Error(
                `${name}: expected height ${viewport.height}, found ${png.height}`,
              );
            }

            const sha256 = createHash('sha256').update(bytes).digest('hex');
            shots[`${scenario.id}:${viewport.name}`] = {
              phase: phaseId,
              scenario: scenario.id,
              viewport: viewport.name,
              file: `${EVIDENCE_DIR}/${name}`,
              width: png.width,
              height: png.height,
              bytes: bytes.length,
              sha256,
              fullPage: viewport.fullPage,
              url: scenarioUrl(scenario),
              probe,
            };
            console.log(
              `${phaseId}/${scenario.id}/${viewport.name}: ${name} ` +
                `sha256=${sha256} ${png.width}x${png.height}`,
            );
          } finally {
            await page.close();
          }
        }
      } finally {
        await context.close();
      }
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
      script: SCRIPT_NAME,
      title:
        '2048 keyboard panel and pause Before / After evidence (#1690/t3 PR #1740 review fix)',
      captureCommand:
        `npm run screenshots:container -- ${SCRIPT_NAME} --phase before && ` +
        `npm run screenshots:container -- ${SCRIPT_NAME} --phase after`,
      baselineCommit: BEFORE_COMMIT,
      baselineShort: BEFORE_COMMIT.slice(0, 8),
      afterCommit: AFTER_COMMIT,
      afterShort: AFTER_COMMIT.slice(0, 8),
      phases: {
        ...previous.phases,
        [phaseId]: {
          root: phase.root,
          commit: phase.commit,
          short: phase.short,
          source: phase.label,
        },
      },
      scenario: {
        route: '#/games/2048',
        seed: DEBUG_SEED,
        boards: { ready: COLOR_BOARD, paused: MERGE_BOARD },
        steps: Object.fromEntries(
          SCENARIOS.map((scenario) => [scenario.id, scenario.steps]),
        ),
        theme: THEME,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezone: TIMEZONE,
        clock: FIXED_CLOCK,
        deviceScaleFactor: 1,
        viewports: VIEWPORTS.map((viewport) => ({
          name: viewport.name,
          width: viewport.width,
          height: viewport.height,
          fullPage: viewport.fullPage,
        })),
        expected: {
          before: {
            ready: { status: '准备开始', panel: 'direction, touch, R' },
            paused: { status: '进行中', announcer: '游戏开始' },
            rows: EXPECTED_ROWS.before,
          },
          after: {
            ready: {
              status: '准备开始',
              panel: 'direction, touch, Space/Enter, P/Esc, R',
            },
            paused: { status: '已暂停', announcer: '游戏已暂停' },
            rows: EXPECTED_ROWS.after,
          },
        },
      },
      environment: {
        source: process.env.CAPTURE_CONTAINER === '1' ? 'container' : 'host',
        target: 'desktop',
        dpr: '1',
        platform: process.env[CAPTURE_PLATFORM_VAR] ?? 'unavailable',
        imageTag: process.env[CAPTURE_IMAGE_TAG_VAR] ?? 'unavailable',
        imageDigest:
          process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? 'unavailable',
        engine: engineLabel(ENGINE),
        browserVersion: browser.version(),
        theme: THEME,
        reducedMotion: REDUCED_MOTION,
        locale: LOCALE,
        timezone: TIMEZONE,
      },
      shots: { ...previous.shots, [phaseId]: shots },
    };
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`${phaseId}: wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
  } finally {
    await closeCaptureBrowser(browser);
    await stopServer(server);
  }
}

await capturePhase();
