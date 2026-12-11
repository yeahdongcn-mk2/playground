#!/usr/bin/env node
/**
 * Capture the Before / After evidence for Issue #1053 t4.
 *
 * Before: `origin/main` at the pre-t4 baseline commit, built from the same
 * harness page. After: this checkout, whose view records/replays the ghost.
 *
 * The `?ghost=` route wiring is a separate subtask (t5), so the harness page
 * stands in for the route: it mounts the real App shell (without starting the
 * router) and the real `mountZhenSha` view with a real GhostRun. Both builds
 * use the identical harness and run, so the only difference is the product
 * source: the Before view ignores `start.ghost`, the After view draws the
 * second staff and settles the comparison.
 *
 * Both phases are driven through the view's `?debug=1` seam: the ghost race is
 * captured at tick 181 (ghost 300 points ahead), then the same context is
 * restarted and played to a local win at tick 543 against a ghost that wins at
 * 601, so the settlement reads 你比他快 0.5 秒.
 *
 * Usage:
 *
 *   mkdir -p .plan/plan-1053-t4-before
 *   git archive <before-commit> | tar -x -C .plan/plan-1053-t4-before
 *   npm run screenshots:container -- evidence/plan-1053-t4/capture-ghost.mjs
 *
 * The script builds both trees (`vite build --config
 * evidence/plan-1053-t4/vite.evidence.config.mjs`), serves each with `vite
 * preview`, asserts the DOM state, and only then renames each PNG over the
 * committed evidence. A failed run never replaces committed PNGs.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  renameSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { CAPTURE_CONTAINER_FLAG } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import { waitForServer } from '../../scripts/lib/preview-server.mjs';

const SCRIPT_NAME = 'evidence/plan-1053-t4/capture-ghost.mjs';
const DEFAULT_PREVIEW_PORT = 4233;
const EVIDENCE_DIR = 'evidence/plan-1053-t4';
const HARNESS = `${EVIDENCE_DIR}/harness.html`;
const CONFIG = `${EVIDENCE_DIR}/vite.evidence.config.mjs`;
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const BEFORE_ROOT = join(REPO_ROOT, '.plan', 'plan-1053-t4-before');
const VITE_ENTRY = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

/** `origin/main` at the t4 rebase base: the pre-t4 view without the ghost UI. */
const BEFORE_COMMIT = 'd9efbcffc4d91ba9e6b487b6625b9a71d300916b';

const PHASES = ['before', 'after'];
const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '390x844', width: 390, height: 844 },
];

const ARGS = process.argv.slice(2);
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    [CAPTURE_TARGET_IDS.DESKTOP],
    DEFAULT_PREVIEW_PORT,
  );
}

if (process.env[CAPTURE_CONTAINER_FLAG] !== '1') {
  throw new Error(
    `${SCRIPT_NAME} must run through the fixed capture container: ` +
      `npm run screenshots:container -- ${SCRIPT_NAME}`,
  );
}

const browser = await chromium.launch();
try {
  for (const [index, phase] of PHASES.entries()) {
    const root = phase === 'before' ? BEFORE_ROOT : REPO_ROOT;
    const port = DEFAULT_PREVIEW_PORT + index;
    prepareRoot(root, phase);
    buildRoot(root, phase);
    const server = startPreview(root, port);
    try {
      await waitForServer(
        `http://127.0.0.1:${port}/${HARNESS}`,
        {
          port,
          failure: () =>
            server.exitCode === null ? null : `vite preview exited ${server.exitCode}`,
          serverName: 'preview',
        },
      );
      for (const viewport of VIEWPORTS) {
        await capturePhase(phase, port, viewport);
      }
    } finally {
      await stopServer(server);
    }
  }
} finally {
  await browser.close();
}

function prepareRoot(root, phase) {
  if (!existsSync(join(root, 'package.json'))) {
    throw new Error(
      `Missing ${phase} tree ${root}; extract it with:\n` +
        `  mkdir -p .plan/plan-1053-t4-before\n` +
        `  git archive ${BEFORE_COMMIT.slice(0, 8)} | tar -x -C .plan/plan-1053-t4-before`,
    );
  }
  const target = join(root, EVIDENCE_DIR);
  mkdirSync(target, { recursive: true });
  copyFileSync(join(REPO_ROOT, HARNESS), join(root, HARNESS));
  copyFileSync(join(REPO_ROOT, CONFIG), join(root, CONFIG));
}

function buildRoot(root, phase) {
  console.log(`building ${phase}: ${root}`);
  execFileSync(process.execPath, [VITE_ENTRY, 'build', '--config', CONFIG], {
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
      '--config',
      CONFIG,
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
  if (child.exitCode !== null) {
    return;
  }
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function capturePhase(phase, port, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
    locale: 'zh-CN',
  });
  try {
    const page = await context.newPage();
    const url = `http://127.0.0.1:${port}/${HARNESS}?debug=1`;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.getByTestId('zhen-sha-game').waitFor({ state: 'visible' });

    // Scene 1: the ghost is 300 points ahead of the idle local player.
    await page.evaluate(() => {
      window.__playground.step(181);
    });
    await assertRace(page, phase);
    await capture(page, `${phase}-race-${viewport.label}.png`);

    // Scene 2: replay the same local win against the slower ghost.
    await page.evaluate(() => {
      const api = window.__playground;
      api.restart();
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
    });
    await page.getByTestId('overlay').waitFor({ state: 'visible' });
    await assertSettlement(page, phase);
    await capture(page, `${phase}-settlement-${viewport.label}.png`);
  } finally {
    await context.close();
  }
}

async function assertRace(page, phase) {
  const ghostRows = await page.locator('[data-testid="ghost-row"]').count();
  if (phase === 'after') {
    if (ghostRows !== 1) {
      throw new Error('After race: the ghost HUD row is missing');
    }
    const status = (await page.getByTestId('ghost-status').textContent())?.trim();
    if (status !== '幽灵领先，你在追') {
      throw new Error(`After race: unexpected ghost status ${JSON.stringify(status)}`);
    }
    if (!(await page.getByTestId('ghost-row').isVisible())) {
      throw new Error('After race: the ghost HUD row is not visible');
    }
  } else if (ghostRows !== 0) {
    throw new Error('Before race: the baseline must not render a ghost HUD row');
  }
}

async function assertSettlement(page, phase) {
  const compareCount = await page.locator('[data-testid="ghost-compare"]').count();
  const actionCount = await page.locator('[data-testid="ghost-action"]').count();
  if (phase === 'after') {
    const copy = (await page.getByTestId('ghost-compare').textContent())?.trim();
    if (copy !== '你比他快 0.5 秒') {
      throw new Error(`After settlement: unexpected comparison ${JSON.stringify(copy)}`);
    }
    if (!(await page.getByTestId('ghost-compare').isVisible())) {
      throw new Error('After settlement: the comparison row is not visible');
    }
    // The After page replays a carried ghost, so it compares but must not
    // record this round: the copy action belongs only to recording mode.
    if (actionCount !== 0) {
      throw new Error('After settlement: replay mode must not offer the copy action');
    }
  } else {
    if (compareCount !== 0 || actionCount !== 0) {
      throw new Error('Before settlement: the baseline must not render ghost UI');
    }
  }
}

async function capture(page, name) {
  const path = join(REPO_ROOT, EVIDENCE_DIR, `plan-1053-t4-${name}`);
  const temporary = `${path}.tmp.png`;
  // Screenshot into a temporary file first: a throw must leave the committed
  // PNG untouched, and the rename only replaces it after a successful capture.
  await page.screenshot({ path: temporary, fullPage: false });
  renameSync(temporary, path);
  console.log(`wrote ${path}`);
}
