#!/usr/bin/env node
/**
 * Real Before / After evidence for the Minesweeper resume prompt (Issue #1570 t1).
 *
 *   before: baseline main 2cbf6dae — no run-save integration; after revealing a
 *           cell in an ordinary debug round and reloading, the page returns to
 *           the plain ready board and `playground:v1:minesweeper.run` does not
 *           exist.
 *   after:  main-reachable baseline cb253008 plus the in-repo patch
 *           evidence/plan-1570/t1-minesweeper/after-product.patch reconstructs
 *           the historical product commit 7574ebdb (this task's change) — the
 *           same round is saved under `playground:v1:minesweeper.run`, and
 *           after reload the stage shows the opening resume prompt offering
 *           继续上一局 / 重新开始.
 *
 * Prepare both fixed product trees from git archives on the host, then run
 * through the fixed container capture entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1570-t1-before .plan/plan-1570-t1-after
 *   git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1570-t1-before
 *   git archive cb25300881df7e468f3745a9c59cb4a58e0f2ed3 | tar -x -C .plan/plan-1570-t1-after
 *   git apply --unidiff-zero --directory=.plan/plan-1570-t1-after evidence/plan-1570/t1-minesweeper/after-product.patch
 *   npm run screenshots:container -- evidence/plan-1570/t1-minesweeper/capture.mjs
 *
 * Both trees are built with vite + PWA generation, served by vite preview and
 * rendered by real Chromium at 1440x1000 and 320x640 in the same dark reduced-
 * motion zh-CN UTC environment. Each capture reveals the fixed safe cell (7, 4)
 * below the mine wall of the same 9x9 debug round, waits for the clock to run, reloads, and
 * screenshots the opening screen before choosing either resume action. Every
 * capture asserts no console / page errors; the After captures also assert that
 * the resume prompt and both buttons are visible, non-overlapping, at least
 * 44px tall and free of horizontal scroll at 320x640.
 *
 * The fixed-archive build / preview / capture loop, shared probe structure,
 * common assertions, environment and report schema live in
 * `scripts/lib/plan-1570-evidence.mjs` and `scripts/lib/plan-1570-probe.mjs`;
 * this script keeps only Minesweeper's constants, content guards, scenario
 * steps, probe fields and assertions.
 */
import { resolve } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  closeCaptureBrowser,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../../scripts/lib/preview-port.mjs';
import {
  buildTree,
  capturePhase,
  prepareTree,
  writeReportAtomically,
} from '../../../scripts/lib/plan-1570-evidence.mjs';
import {
  assertCommonCapture,
  assertNoResumePrompt,
  assertResumePrompt,
  buildCaptureEnvironment,
  buildCaptureReport,
  probeResumeOpening,
} from '../../../scripts/lib/plan-1570-probe.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../../scripts/lib/plan-1570-shared.mjs';

const SCRIPT_NAME = 'evidence/plan-1570/t1-minesweeper/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1570/t1-minesweeper';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-1570-t1-before';
const AFTER_ROOT = '.plan/plan-1570-t1-after';
const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = 'cb25300881df7e468f3745a9c59cb4a58e0f2ed3';
const AFTER_PATCH = 'evidence/plan-1570/t1-minesweeper/after-product.patch';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const DEFAULT_PREVIEW_PORT = 4683;
const RUN_KEY = 'playground:v1:minesweeper.run';
const SCENARIO_HASH =
  '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
  '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8';
const SAFE_CLICK = Object.freeze({ row: 7, col: 4 });
const SAFE_CELL_INDEX = 7 * 9 + 4;
const MINESWEEPER_VIEW_FILE = 'src/games/minesweeper/view.ts';
const TITLE_SELECTOR = '#minesweeper-resume-title';
const BODY_SELECTOR = '.minesweeper-overlay-body';
const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000 }),
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
]);
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

/** Fixed Minesweeper archive trees and resume-prompt source guards. */
const TREE_OPTIONS = Object.freeze({
  commits: Object.freeze({ before: BEFORE_COMMIT, after: AFTER_COMMIT }),
  requiredFiles: Object.freeze([MINESWEEPER_VIEW_FILE]),
  patches: Object.freeze({ after: AFTER_PATCH }),
  contentGuards: Object.freeze({
    before: ({ phase, shownRoot, readSource, check }) => {
      const source = readSource(MINESWEEPER_VIEW_FILE);
      check(
        !source.includes('run-resume'),
        `${phase}: ${shownRoot} unexpectedly contains the resume prompt.`,
      );
    },
    after: ({ phase, shownRoot, readSource, check }) => {
      const source = readSource(MINESWEEPER_VIEW_FILE);
      check(
        source.includes('run-resume') && source.includes('run-discard'),
        `${phase}: ${shownRoot} does not contain the resume prompt.`,
      );
    },
  }),
});

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = resolve(CAPTURE_REPO_ROOT);
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);

/** Project the raw Minesweeper run-save state into the probe's saved shape. */
function projectSavedState(state) {
  const engine = state?.engine;
  const cells = engine?.cells;
  const boardCells = Array.isArray(cells) ? cells : null;
  return {
    seed: state?.seed ?? null,
    status: engine?.status ?? null,
    elapsedMs: engine?.elapsedMs ?? null,
    config: engine?.config ?? null,
    revealedCells:
      boardCells === null
        ? null
        : boardCells.filter((cell) => cell?.revealed === true).length,
    flaggedCells:
      boardCells === null
        ? null
        : boardCells.filter((cell) => cell?.flagged === true).length,
    safeClickRevealed:
      boardCells === null ? null : boardCells[SAFE_CELL_INDEX]?.revealed ?? null,
  };
}

/** Collect the Minesweeper-specific status, timer and board summary fields. */
function probeMinesweeperFields(page) {
  return page.evaluate(() => {
    const textOf = (element) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const game = document.querySelector('[data-testid="minesweeper-game"]');
    return {
      status: game?.getAttribute('data-status') ?? null,
      timer: textOf(document.querySelector('[data-testid="timer"]')),
      statusText: textOf(document.querySelector('[data-testid="status"]')),
      boardSummary: textOf(document.querySelector('[data-testid="board-summary"]')),
    };
  });
}

/** Drive one fixed tree through the debug round and return the probe row. */
async function scenario({ page, phase, origin }) {
  await page.goto(`${origin}/${SCENARIO_HASH}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="minesweeper-game"]');
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="minesweeper-game"]')?.getAttribute('data-status') ===
      'ready',
  );
  const firstCell = page.locator(
    `[data-testid="cell-${SAFE_CLICK.row}-${SAFE_CLICK.col}"]`,
  );
  await firstCell.waitFor();
  await firstCell.click();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="minesweeper-game"]')?.getAttribute('data-status') ===
      'playing',
  );
  // Let the running clock cross a second so the saved elapsed time and the
  // prompt's 已用时 line are visibly non-zero.
  await page.waitForTimeout(1_200);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="minesweeper-game"]');
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="minesweeper-game"]')?.getAttribute('data-status') ===
      'ready',
  );
  if (phase === 'after') {
    await page.waitForSelector('[data-testid="run-resume-prompt"]');
  }
  await settleCapturePaint(page);
  const specificProbe = await probeMinesweeperFields(page);
  // Minesweeper-specific status/timer fields stay in a local evaluate instead
  // of changing the shared probe API (scripts/lib is out of scope for t1).
  const sharedProbe = await probeResumeOpening(page, {
    runKey: RUN_KEY,
    titleSelector: TITLE_SELECTOR,
    bodySelector: BODY_SELECTOR,
    reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
    projectSavedState,
  });
  return { probe: { ...specificProbe, ...sharedProbe } };
}

/** Assert the Minesweeper ready board, shared capture contract and resume state. */
function assertPhase({ assert, probe, errors, size, viewport, phase }) {
  assertCommonCapture(assert, {
    errors,
    probe,
    viewport,
    size,
    locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
    timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
  });
  assert('ready-status', probe.status === 'ready', String(probe.status));
  assert('ready-timer', probe.timer === '0:00', probe.timer);
  assert('ready-status-label', probe.statusText === '待开始', probe.statusText);
  assert(
    'ready-board-summary',
    probe.boardSummary === '9 × 9 · 10 雷',
    probe.boardSummary,
  );
  if (phase === 'before') {
    assertNoResumePrompt(assert, probe);
    return;
  }
  assertResumePrompt(assert, probe, {
    viewport,
    title: '继续上一局？',
    body: /^上一局 9 × 9 · 10 雷，已用时 0:\d{2}。$/,
  });
  const saved = probe.saved;
  assert(
    'run-save-written',
    saved !== null &&
      saved.corrupt !== true &&
      saved.version === 1 &&
      saved.gameId === 'minesweeper' &&
      saved.mode === 'normal' &&
      saved.state?.status === 'playing' &&
      saved.state?.config?.rows === 9 &&
      saved.state?.config?.cols === 9 &&
      saved.state?.config?.mines === 10 &&
      typeof saved.state?.elapsedMs === 'number' &&
      saved.state.elapsedMs >= 1_000 &&
      saved.state?.safeClickRevealed === true &&
      saved.state?.revealedCells > 0,
    JSON.stringify(saved),
  );
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareTree(beforeRoot, 'before', TREE_OPTIONS);
const afterTree = prepareTree(afterRoot, 'after', TREE_OPTIONS);
buildTree(beforeRoot, `before (${BEFORE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_SHORT})`);

await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
const browser = await launchCaptureBrowser('chromium');
try {
  const captureOptions = {
    repoRoot: REPO_ROOT,
    port: PORT,
    evidenceDir: EVIDENCE_DIR,
    viewports: VIEWPORTS,
    screenshotName: (phase, viewport) =>
      `${phase}-minesweeper-resume-${viewport.name}.png`,
    scenario,
    assertPhase,
    settings: PLAN_1570_CAPTURE_SETTINGS,
  };
  const beforeResult = await capturePhase(
    browser,
    'before',
    beforeRoot,
    beforeTree,
    captureOptions,
  );
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  const afterResult = await capturePhase(
    browser,
    'after',
    afterRoot,
    afterTree,
    captureOptions,
  );
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const browserVersion = browser.version();
  const captures = [...beforeResult.captures, ...afterResult.captures].sort((left, right) =>
    left.file.localeCompare(right.file),
  );
  const report = buildCaptureReport({
    script: SCRIPT_NAME,
    issue: 1570,
    subtask: 't1',
    title: '重落并修复扫雷续玩：快照往返、配置恢复与提示守卫',
    baselineCommit: BEFORE_COMMIT,
    afterCommit: AFTER_COMMIT,
    afterPatch: AFTER_PATCH,
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    environment: buildCaptureEnvironment({
      browserVersion,
      engine: 'chromium',
      target: CAPTURE_TARGET_IDS.DESKTOP,
      theme: PLAN_1570_CAPTURE_ENVIRONMENT.theme,
      reducedMotion: PLAN_1570_CAPTURE_ENVIRONMENT.reducedMotion,
      locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
      timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
    }),
    scenario: {
      url: SCENARIO_HASH,
      steps: [
        'load the debug ordinary round in ready status',
        'click the safe cell (7, 4) and wait 1.2s for the clock to run',
        'reload the page',
        'wait for the opening screen and capture it before resuming',
      ],
      saveKey: RUN_KEY,
      viewports: VIEWPORTS.map((viewport) => viewport.name),
    },
    captures,
    assertions: {
      before: beforeResult.assertions,
      after: afterResult.assertions,
    },
  });
  writeReportAtomically(resolve(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME), report);
  console.log(`wrote ${EVIDENCE_DIR}/${REPORT_NAME}`);
} finally {
  await closeCaptureBrowser(browser);
}
