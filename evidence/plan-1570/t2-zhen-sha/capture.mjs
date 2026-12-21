#!/usr/bin/env node
/**
 * Real Before / After evidence for the Zhen Sha resume prompt (Issue #1570 t2).
 *
 *   before: baseline main 2cbf6dae — no run-save integration; after playing an
 *           ordinary debug duel (three perfect parries, guard broken, four
 *           seconds of game time) and reloading, the page returns to a fresh
 *           duel and `playground:v1:zhen-sha.run` does not exist.
 *   after:  main bcd7b903 (the product tree this task's final head builds; the
 *           zhen-sha resume implementation landed in commit 15069218) — the
 *           same duel is saved under `playground:v1:zhen-sha.run`, and after
 *           reload the opening shows the resume prompt offering 继续上一局 /
 *           重新开始 above the untouched initial scene.
 *
 * Prepare both fixed product trees from git archives on the host, then run
 * through the fixed container capture entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1570-t2-before .plan/plan-1570-t2-after
 *   git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1570-t2-before
 *   git archive bcd7b903f6bd6410578ae674ddbe3f7e601eca49 | tar -x -C .plan/plan-1570-t2-after
 *   npm run screenshots:container -- evidence/plan-1570/t2-zhen-sha/capture.mjs
 *
 * Both trees are built with vite + PWA generation, served by vite preview and
 * rendered by real Chromium at 1440x1000 and 320x640 in the same dark reduced-
 * motion zh-CN UTC environment. Each capture drives the same ordinary duel
 * through its debug seam (perfect parries at ticks 180 / 360 / 540, then 20
 * more ticks to tick 561: 势 3 / 3, guard broken, 4 seconds elapsed), reloads,
 * and screenshots the opening screen before choosing either resume action.
 * Every capture asserts no console / page errors; the After captures also
 * assert that the resume prompt and both buttons are visible, non-overlapping,
 * at least 44px tall, fully inside the viewport and free of horizontal scroll
 * at 320x640.
 *
 * The fixed-archive build / preview / capture loop, shared probe structure,
 * common assertions, environment and report schema live in
 * `scripts/lib/plan-1570-evidence.mjs` and `scripts/lib/plan-1570-probe.mjs`;
 * this script keeps only Zhen Sha's constants, content guards, scenario steps,
 * probe fields and assertions.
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

const SCRIPT_NAME = 'evidence/plan-1570/t2-zhen-sha/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1570/t2-zhen-sha';
const REPORT_NAME = 'capture-report.json';
const BEFORE_ROOT = '.plan/plan-1570-t2-before';
const AFTER_ROOT = '.plan/plan-1570-t2-after';
const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = 'bcd7b903f6bd6410578ae674ddbe3f7e601eca49';
const BEFORE_SHORT = BEFORE_COMMIT.slice(0, 8);
const AFTER_SHORT = AFTER_COMMIT.slice(0, 8);
const DEFAULT_PREVIEW_PORT = 4684;
const RUN_KEY = 'playground:v1:zhen-sha.run';
const SCENARIO_HASH = '#/games/zhen-sha?debug=1';
const ZHEN_SHA_VIEW_FILE = 'src/games/zhen-sha/zhen-sha-view.ts';
const TITLE_SELECTOR = '#zhen-sha-resume-title';
const BODY_SELECTOR = '.zhen-sha-overlay-body';
const EXPECTED_STEP = 561;
const EXPECTED_SECONDS = 4;
const EXPECTED_MOMENTUM = 3;
const EXPECTED_PERFECTS = 3;
const EXPECTED_SCORE = 900;
const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000 }),
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
]);
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = resolve(CAPTURE_REPO_ROOT);
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);

/**
 * The fixed Zhen Sha archive trees: shared `.plan` roots, pinned commits and
 * the resume-prompt content guard for each phase.
 */
const TREE_OPTIONS = Object.freeze({
  commits: Object.freeze({ before: BEFORE_COMMIT, after: AFTER_COMMIT }),
  requiredFiles: Object.freeze([ZHEN_SHA_VIEW_FILE]),
  contentGuards: Object.freeze({
    before: ({ phase, shownRoot, readSource, check }) => {
      const source = readSource(ZHEN_SHA_VIEW_FILE);
      check(
        !source.includes('run-resume'),
        `${phase}: ${shownRoot} unexpectedly contains the resume prompt.`,
      );
    },
    after: ({ phase, shownRoot, readSource, check }) => {
      const source = readSource(ZHEN_SHA_VIEW_FILE);
      check(
        source.includes('run-resume') &&
          source.includes('run-discard') &&
          source.includes('run-resume-prompt'),
        `${phase}: ${shownRoot} does not contain the resume prompt.`,
      );
    },
  }),
});

/** Project the raw Zhen Sha run-save state into the probe's saved shape. */
function projectSavedState(state) {
  const engine = state?.engine;
  const events = Array.isArray(state?.events) ? state.events : [];
  return {
    engine: {
      status: engine?.status ?? null,
      stepIndex: engine?.stepIndex ?? null,
      elapsedMs:
        typeof engine?.stepIndex === 'number'
          ? Math.round((engine.stepIndex * 1000) / 120)
          : null,
      bossIndex: engine?.bossIndex ?? null,
      phaseIndex: engine?.phaseIndex ?? null,
      moveIndex: engine?.moveIndex ?? null,
      attack: engine?.attack ?? null,
      nextAttackAtStep: engine?.nextAttackAtStep ?? null,
      charging: engine?.charging ?? null,
      momentum: engine?.momentum ?? null,
      perfects: engine?.perfects ?? null,
      hits: engine?.hits ?? null,
      score: engine?.score ?? null,
      breakUntilStep: engine?.breakUntilStep ?? null,
      lastJudgement: engine?.lastJudgement ?? null,
      chartBosses: Array.isArray(engine?.chart?.bosses)
        ? engine.chart.bosses.length
        : null,
      pendingInputs: Array.isArray(engine?.pendingInputs)
        ? engine.pendingInputs.length
        : null,
    },
    events: events.length,
    eventTypes: [
      ...new Set(
        events
          .map((event) => event?.type)
          .filter((type) => typeof type === 'string'),
      ),
    ],
    lastEvent: events.at(-1) ?? null,
  };
}

/** Collect the Zhen Sha-specific status, HUD and debug probe fields. */
function probeZhenShaFields(page) {
  return page.evaluate(() => {
    const textOf = (element) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const game = document.querySelector('[data-testid="zhen-sha-game"]');
    const momentum = document.querySelector('[data-testid="momentum"]');
    const debugApi = window.__playground;
    let debug = null;
    if (debugApi?.gameId === 'zhen-sha') {
      const state = debugApi.getState();
      debug = {
        step: state.step ?? null,
        elapsedMs: state.elapsedMs ?? null,
        status: state.status ?? null,
        momentum: state.momentum ?? null,
        perfects: state.perfects ?? null,
        hits: state.hits ?? null,
        score: state.score ?? null,
        boss: state.boss ?? null,
        breakTicksLeft: state.breakTicksLeft ?? null,
        seed: state.seed ?? null,
      };
    }
    return {
      status: game?.getAttribute('data-status') ?? null,
      momentumFilled: momentum?.getAttribute('data-filled') ?? null,
      momentumLabel: momentum?.getAttribute('aria-label') ?? null,
      perfects: textOf(document.querySelector('[data-testid="perfects"]')),
      hits: textOf(document.querySelector('[data-testid="hits"]')),
      score: textOf(document.querySelector('[data-testid="score"]')),
      statusText: textOf(document.querySelector('[data-testid="status"]')),
      judgement: textOf(document.querySelector('[data-testid="judgement"]')),
      debug,
    };
  });
}

/** Run the same deterministic ordinary duel in either fixed product tree. */
function playScenario(page) {
  return page.evaluate(() => {
    const api = window.__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Zhen Sha debug API is not available');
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
    api.step(20);
    const state = api.getState();
    return {
      step: state.step,
      elapsedMs: Math.round(state.elapsedMs),
      status: state.status,
      momentum: state.momentum,
      perfects: state.perfects,
      hits: state.hits,
      score: state.score,
      boss: state.boss,
      breakTicksLeft: state.breakTicksLeft,
      attack: state.attack,
    };
  });
}

// The stored-snapshot comparison for the current viewport, filled by the
// scenario before the shared capture loop hands the row to `assertPhase`.
let pendingSavedSnapshot = { afterReload: null, whileWaiting: null };

async function scenario({ page, phase, origin }) {
  await page.goto(`${origin}/${SCENARIO_HASH}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="zhen-sha-game"]');
  await page.waitForFunction(() => window.__playground?.gameId === 'zhen-sha');
  const played = await playScenario(page);
  const playedSavedPresent = await page.evaluate(
    (runKey) => window.localStorage.getItem(runKey) !== null,
    RUN_KEY,
  );
  if (phase === 'after') {
    await page.waitForFunction(
      (runKey) => window.localStorage.getItem(runKey) !== null,
      RUN_KEY,
    );
  }
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="zhen-sha-game"]');
  await page.waitForFunction(() => window.__playground?.gameId === 'zhen-sha');
  if (phase === 'after') {
    await page.waitForSelector('[data-testid="run-resume-prompt"]');
  }
  await settleCapturePaint(page);
  const savedAfterReload = await page.evaluate(
    (runKey) => window.localStorage.getItem(runKey),
    RUN_KEY,
  );
  // The prompt must leave the stored snapshot untouched and freeze the duel
  // while it waits for a choice.
  await page.waitForTimeout(300);
  const savedWhileWaiting = await page.evaluate(
    (runKey) => window.localStorage.getItem(runKey),
    RUN_KEY,
  );
  const sharedProbe = await probeResumeOpening(page, {
    runKey: RUN_KEY,
    titleSelector: TITLE_SELECTOR,
    bodySelector: BODY_SELECTOR,
    reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
    projectSavedState,
  });
  const specific = await probeZhenShaFields(page);
  const { debug, ...specificWithoutDebug } = specific;
  const {
    viewport: probedViewport,
    document: probedDocument,
    environment,
    ...sharedRest
  } = sharedProbe;
  const probe = {
    ...specificWithoutDebug,
    ...sharedRest,
    debug,
    viewport: probedViewport,
    document: probedDocument,
    environment,
  };
  pendingSavedSnapshot = { afterReload: savedAfterReload, whileWaiting: savedWhileWaiting };
  return {
    probe,
    playedBeforeReload: { ...played, savedRawPresent: playedSavedPresent },
  };
}

function assertPhase({
  assert,
  probe,
  errors,
  size,
  viewport,
  phase,
  scenarioResult,
}) {
  const { playedBeforeReload } = scenarioResult;
  const playedSavedPresent = playedBeforeReload.savedRawPresent;
  assertCommonCapture(assert, {
    errors,
    probe,
    viewport,
    size,
    locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
    timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
  });
  assert(
    'played-before-reload',
    playedBeforeReload.step === EXPECTED_STEP &&
      playedBeforeReload.status === 'playing' &&
      playedBeforeReload.momentum === EXPECTED_MOMENTUM &&
      playedBeforeReload.perfects === EXPECTED_PERFECTS &&
      playedBeforeReload.hits === 0 &&
      playedBeforeReload.score === EXPECTED_SCORE &&
      playedBeforeReload.boss?.guard === 'broken' &&
      playedBeforeReload.breakTicksLeft > 0 &&
      playedSavedPresent === (phase === 'after'),
    JSON.stringify({ played: playedBeforeReload, playedSavedPresent }),
  );
  assert(
    'reload-prompt-frozen',
    probe.debug !== null &&
      probe.debug.step === 0 &&
      probe.debug.status === 'playing' &&
      probe.debug.momentum === 0 &&
      probe.debug.perfects === 0 &&
      probe.debug.score === 0 &&
      probe.debug.boss?.guard === 'up' &&
      probe.status === 'playing' &&
      probe.momentumFilled === '0' &&
      probe.perfects === '0' &&
      probe.score === '0' &&
      probe.statusText === '进行中',
    JSON.stringify(probe.debug),
  );
  if (phase === 'before') {
    assertNoResumePrompt(assert, probe);
  } else {
    assertResumePrompt(assert, probe, {
      viewport,
      title: '继续上一局？',
      body: `上一局已进行 ${EXPECTED_SECONDS} 秒，势 ${EXPECTED_MOMENTUM} / 3。`,
    });
    const saved = probe.saved;
    assert(
      'run-save-written',
      saved !== null &&
        saved.corrupt !== true &&
        saved.version === 1 &&
        saved.gameId === 'zhen-sha' &&
        saved.mode === 'normal' &&
        saved.daily === null &&
        saved.state.engine.status === 'playing' &&
        saved.state.engine.stepIndex === EXPECTED_STEP &&
        saved.state.engine.elapsedMs === Math.round((EXPECTED_STEP * 1000) / 120) &&
        saved.state.engine.momentum === EXPECTED_MOMENTUM &&
        saved.state.engine.perfects === EXPECTED_PERFECTS &&
        saved.state.engine.hits === 0 &&
        saved.state.engine.score === EXPECTED_SCORE &&
        saved.state.engine.bossIndex === 0 &&
        saved.state.engine.phaseIndex === 0 &&
        saved.state.engine.breakUntilStep > saved.state.engine.stepIndex &&
        saved.state.engine.lastJudgement === 'perfect' &&
        saved.state.engine.pendingInputs === 0 &&
        saved.state.events > 0 &&
        saved.state.eventTypes.includes('perfect') &&
        saved.state.eventTypes.includes('break'),
      JSON.stringify(saved),
    );
    const { afterReload, whileWaiting } = pendingSavedSnapshot;
    assert(
      'saved-unchanged-while-waiting',
      afterReload !== null && afterReload === whileWaiting,
    );
  }
}

const CAPTURE_OPTIONS = Object.freeze({
  port: PORT,
  evidenceDir: EVIDENCE_DIR,
  viewports: VIEWPORTS,
  screenshotName: (phase, viewport) =>
    `${phase}-zhen-sha-resume-${viewport.name}.png`,
  settings: PLAN_1570_CAPTURE_SETTINGS,
  scenario,
  assertPhase,
});

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareTree(beforeRoot, 'before', TREE_OPTIONS);
const afterTree = prepareTree(afterRoot, 'after', TREE_OPTIONS);
buildTree(beforeRoot, `before (${BEFORE_SHORT})`);
buildTree(afterRoot, `after (${AFTER_SHORT})`);

await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
const browser = await launchCaptureBrowser('chromium');
let beforeResult;
let afterResult;
try {
  beforeResult = await capturePhase(browser, 'before', beforeRoot, beforeTree, CAPTURE_OPTIONS);
  await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
  afterResult = await capturePhase(browser, 'after', afterRoot, afterTree, CAPTURE_OPTIONS);
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const browserVersion = browser.version();
  const captures = [...beforeResult.captures, ...afterResult.captures].sort((left, right) =>
    left.file.localeCompare(right.file),
  );
  const report = buildCaptureReport({
    script: SCRIPT_NAME,
    issue: 1570,
    subtask: 't2',
    title: '补镇煞续玩开局前 Before/After 真实视觉证据与守卫单测',
    baselineCommit: BEFORE_COMMIT,
    afterCommit: AFTER_COMMIT,
    provenance: {
      before: beforeTree,
      after: afterTree,
    },
    environment: buildCaptureEnvironment({
      browserVersion,
      theme: PLAN_1570_CAPTURE_ENVIRONMENT.theme,
      reducedMotion: PLAN_1570_CAPTURE_ENVIRONMENT.reducedMotion,
      locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
      timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
    }),
    scenario: {
      url: SCENARIO_HASH,
      steps: [
        'load the ordinary debug duel (#/games/zhen-sha?debug=1)',
        'perfect parries at ticks 180, 360 and 540, then advance to tick 561 (4 seconds, 势 3 / 3, guard broken)',
        'reload the page',
        'wait for the opening screen and capture it before choosing resume or discard',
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
