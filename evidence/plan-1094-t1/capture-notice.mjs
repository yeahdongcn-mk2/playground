#!/usr/bin/env node
/**
 * Before / After visual evidence for Issue #1094 t1 ("non-standard opening").
 *
 * One crafted but codec-valid ghost link records `firstTelegraphTicks: 240`.
 * Before the fix the route accepts every decodable run, so the page mounts the
 * duel with that 240-tick opening and replays the ghost beside it. After the
 * fix the route rejects the non-standard opening: the page still mounts the
 * local round, but shows the existing `ghost-notice` and never loads a ghost.
 *
 * Both phases build their own production `dist` and are served by `vite
 * preview` in one real headless Chromium run with the same viewport, colour
 * scheme, reduced motion, locale and route. Before is the PR baseline commit
 * (`168660dd`, prepared with `git archive`); After is this worktree.
 *
 * The script refuses to start unless the Before archive is pinned to the
 * baseline commit and still contains the pre-fix route, so a stale or wrong
 * tree cannot be labelled as Before. PNGs are staged until both phases have
 * asserted their expected state.
 *
 * Usage:
 *   npm run screenshots:container -- evidence/plan-1094-t1/capture-notice.mjs
 *
 * The Before tree must exist at `.plan/plan-1094-baseline` (see README.md).
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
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

const SCRIPT_NAME = 'evidence/plan-1094-t1/capture-notice.mjs';
const DEFAULT_PREVIEW_PORT = 4210;
const BASELINE_COMMIT = '168660dd966506eb33dcd9393c2513d11b7e79e5';
const VIEWPORT = { width: 1280, height: 800 };
const EVIDENCE_DIR = 'evidence/plan-1094-t1';
const ARGS = process.argv.slice(2);

/**
 * A codec-valid recording whose opening is 240 ticks. The codec accepts it
 * (`1..72000`), so only the Zhen Sha route rule can reject it.
 */
const NON_STANDARD_GHOST_CODE =
  'eyJ2ZXJzaW9uIjoxLCJzZWVkIjo3LCJmaXJzdFRlbGVncmFwaFRpY2tzIjoyNDAsImlucHV0cyI6W1swLDI0MF0sWzEsNTYwXSxbMiw1NzBdXSwicmVzdWx0Ijp7InN0YXR1cyI6IndvbiIsImVsYXBzZWRNcyI6NDc1OC4zMzMzMzMzMzMzMzMsInBlcmZlY3RzIjoxfX0';
const ROUTE = `/#/games/zhen-sha?debug=1&seed=7&ghost=${NON_STANDARD_GHOST_CODE}`;
const EXPECTED_NOTICE =
  '幽灵链接不可用这局幽灵的开局节奏不是镇煞标准开局，本局未加载幽灵。';

if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    [CAPTURE_TARGET_IDS.DESKTOP],
    DEFAULT_PREVIEW_PORT,
  );
}

/** Value after `--flag`, or `fallback` when the flag is absent. */
function argumentValue(flag, fallback) {
  const index = ARGS.indexOf(flag);
  if (index < 0) {
    return fallback;
  }
  const value = ARGS[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} needs a value.`);
  }
  return value;
}

const BEFORE_ROOT = resolve(
  CAPTURE_REPO_ROOT,
  argumentValue('--before-root', '.plan/plan-1094-baseline'),
);
const OUT_DIR = resolve(CAPTURE_REPO_ROOT, argumentValue('--out', EVIDENCE_DIR));
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const APP_URL = `${ORIGIN}${ROUTE}`;

const BEFORE_GHOST_START = join(BEFORE_ROOT, 'src', 'games', 'ghost-start.ts');
const BEFORE_APP = join(BEFORE_ROOT, 'src', 'app', 'app.ts');
const AFTER_GHOST_START = join(CAPTURE_REPO_ROOT, 'src', 'games', 'ghost-start.ts');
const AFTER_APP = join(CAPTURE_REPO_ROOT, 'src', 'app', 'app.ts');

/**
 * Refuse to label a wrong or already-fixed tree as Before.
 *
 * `git archive` leaves no `.git`, so the preparation writes the extracted
 * commit into `.origin-commit`; the product source check then proves that same
 * tree still predates this fix.
 */
function assertProductTrees() {
  if (!existsSync(join(BEFORE_ROOT, 'package.json'))) {
    throw new Error(
      `Before tree ${BEFORE_ROOT} is missing. Prepare it as evidence/plan-1094-t1/README.md describes.`,
    );
  }
  const marker = readFileSync(join(BEFORE_ROOT, '.origin-commit'), 'utf8').trim();
  if (marker !== BASELINE_COMMIT) {
    throw new Error(
      `Before tree ${BEFORE_ROOT} is not pinned to ${BASELINE_COMMIT} (marker ${JSON.stringify(marker)}).`,
    );
  }

  const beforeGhostStart = readFileSync(BEFORE_GHOST_START, 'utf8');
  const beforeApp = readFileSync(BEFORE_APP, 'utf8');
  if (
    beforeGhostStart.includes("'non-standard-opening'") ||
    beforeApp.includes('这局幽灵的开局节奏不是镇煞标准开局')
  ) {
    throw new Error(
      `Before tree ${BEFORE_ROOT} already contains this fix; re-extract ${BASELINE_COMMIT}.`,
    );
  }

  const afterGhostStart = readFileSync(AFTER_GHOST_START, 'utf8');
  const afterApp = readFileSync(AFTER_APP, 'utf8');
  if (
    !afterGhostStart.includes("'non-standard-opening'") ||
    !afterApp.includes('这局幽灵的开局节奏不是镇煞标准开局')
  ) {
    throw new Error(
      'After tree is missing the non-standard-opening route rule or its notice copy.',
    );
  }
}

/** Build one product tree so both phases capture a production bundle. */
function buildTree(label, root) {
  console.log(`[${label}] building ${root}`);
  const result = spawnSync('npm', ['run', 'build'], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error !== undefined) {
    throw new Error(`[${label}] npm run build failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`[${label}] npm run build exited with ${String(result.status)}.`);
  }
}

/** Serve one built tree's `dist/` with the real Vite preview server. */
function startPreviewServer(root) {
  const entry = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  return spawn(
    process.execPath,
    [
      entry,
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

/** Stop the preview server and wait for exit, escalating if it ignores TERM. */
async function stopPreviewServer(server) {
  if (server.exitCode !== null || server.signalCode !== null) {
    return;
  }
  const exited = new Promise((resolveExit) => server.once('exit', resolveExit));
  server.kill('SIGTERM');
  await Promise.race([
    exited,
    new Promise((resolveTimer) => setTimeout(resolveTimer, 5_000)),
  ]);
  if (server.exitCode === null && server.signalCode === null) {
    server.kill('SIGKILL');
    await exited;
  }
}

/** Read the player-visible state the evidence asserts on. */
async function pageState(page) {
  return page.evaluate(() => {
    const notice = document.querySelector('[data-testid="ghost-notice"]');
    const game = document.querySelector('[data-testid="zhen-sha-game"]');
    const ghostRow = document.querySelector('[data-testid="ghost-row"]');
    const app = document.querySelector('#app');
    return {
      noticeText: notice instanceof HTMLElement ? notice.textContent : null,
      noticeRole: notice === null ? null : notice.getAttribute('role'),
      gameMounted: game instanceof HTMLElement,
      ghostRowHidden:
        ghostRow instanceof HTMLElement ? ghostRow.hidden : null,
      viewRoute: app instanceof HTMLElement ? app.dataset.route ?? null : null,
    };
  });
}

/** Assert one phase's expected product behaviour before staging its PNG. */
function assertPhase(label, state) {
  if (!state.gameMounted || state.viewRoute !== 'game') {
    throw new Error(
      `${label}: the zhen-sha game must still mount, got ${JSON.stringify(state)}`,
    );
  }
  if (label === 'before') {
    if (state.noticeText !== null) {
      throw new Error(
        `before: the baseline must not show a ghost notice, got ${JSON.stringify(state.noticeText)}`,
      );
    }
    if (state.ghostRowHidden !== false) {
      throw new Error(
        `before: the baseline must replay the ghost (ghost-row visible), got ${JSON.stringify(state)}`,
      );
    }
    return;
  }
  if (state.noticeText !== EXPECTED_NOTICE) {
    throw new Error(
      `after: expected the non-standard-opening notice ${JSON.stringify(EXPECTED_NOTICE)}, got ${JSON.stringify(state.noticeText)}`,
    );
  }
  if (state.noticeRole !== 'status') {
    throw new Error(
      `after: the ghost notice must be a role=status live region, got ${JSON.stringify(state.noticeRole)}`,
    );
  }
  if (state.ghostRowHidden !== true) {
    throw new Error(
      `after: the rejected ghost must not be replayed (ghost-row hidden), got ${JSON.stringify(state)}`,
    );
  }
}

/** Capture one phase; the PNG is staged until both phases have asserted. */
async function capture(label, root, browser) {
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  const server = startPreviewServer(root);
  try {
    await waitForPreviewServer(server, {
      origin: APP_URL,
      port: PORT,
      serverName: 'preview',
    });

    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
    });
    try {
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      await page.goto(APP_URL, { waitUntil: 'load' });
      await page.waitForSelector('[data-testid="zhen-sha-game"]');
      if (label === 'before') {
        // The baseline replays the decoded ghost, so wait until the race HUD
        // has actually appeared instead of screenshotting a pre-frame mount.
        await page.waitForFunction(() => {
          const row = document.querySelector('[data-testid="ghost-row"]');
          return row instanceof HTMLElement && !row.hidden;
        });
      }
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);

      const state = await pageState(page);
      if (pageErrors.length > 0) {
        throw new Error(`${label}: page errors: ${pageErrors.join(' | ')}`);
      }
      assertPhase(label, state);
      await page.screenshot({
        path: tempPath(label),
        animations: 'disabled',
      });
      console.log(
        `${label} ${JSON.stringify({ root, viewport: VIEWPORT, route: ROUTE, ...state })}`,
      );
    } finally {
      await context.close();
    }
  } finally {
    await stopPreviewServer(server);
  }
}

/** The committed image path for one phase. */
function finalPath(label) {
  return join(OUT_DIR, `${label}-1280x800.png`);
}

/** The staging image path, renamed only after both phases pass. */
function tempPath(label) {
  return `${finalPath(label)}.tmp.png`;
}

assertProductTrees();
mkdirSync(OUT_DIR, { recursive: true });
buildTree('before', BEFORE_ROOT);
buildTree('after', CAPTURE_REPO_ROOT);
const browser = await chromium.launch();
try {
  await capture('before', BEFORE_ROOT, browser);
  await capture('after', CAPTURE_REPO_ROOT, browser);
  renameSync(tempPath('before'), finalPath('before'));
  renameSync(tempPath('after'), finalPath('after'));
  writeFileSync(
    join(OUT_DIR, 'capture-environment.txt'),
    `${JSON.stringify(
      {
        script: SCRIPT_NAME,
        baselineCommit: BASELINE_COMMIT,
        beforeRoot: '.plan/plan-1094-baseline',
        route: ROUTE,
        viewport: VIEWPORT,
        engine: 'chromium',
      },
      null,
      2,
    )}\n`,
  );
} finally {
  for (const label of ['before', 'after']) {
    if (existsSync(tempPath(label))) {
      unlinkSync(tempPath(label));
    }
  }
  await browser.close();
}
