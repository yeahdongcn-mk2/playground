#!/usr/bin/env node
/**
 * Real Before / After evidence for the six resume entries (Issue #1571 t2).
 *
 *   before: baseline main 2cbf6dae — none of the six games integrates the
 *           shared run-save contract, so after playing an ordinary debug round
 *           and reloading, the page returns to its plain ready screen and no
 *           `playground:v1:<gameId>.run` key exists.
 *   after:  current main product tree 2b4bac32 (includes the 2048 resume prompt
 *           fix in 21453be6) — every game saves the
 *           unfinished normal round and, after reload, offers the opening
 *           resume entry (`继续上一局` / `重新开始`, or the Minesweeper / Zhen
 *           Sha resume prompt) while the untouched round waits for a choice.
 *
 * Both fixed product trees are extracted from git archives on the host, then
 * captured through the fixed container entry:
 *
 *   npm run deps:worktree
 *   mkdir -p .plan/plan-1571-before .plan/plan-1571-after
 *   git archive 2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71 | tar -x -C .plan/plan-1571-before
 *   git archive 2b4bac32530c0752aecec4c925b34faaa60f93de | tar -x -C .plan/plan-1571-after
 *   npm run screenshots:container -- evidence/plan-1571/capture.mjs
 *
 * Every tree is built once with Vite + PWA generation, served by `vite preview`
 * and rendered by real Chromium at 1440x1000 and 320x640 in the same dark
 * reduced-motion zh-CN UTC environment. Each game runs its own deterministic
 * debug scenario, reloads and screenshots the pre-start resume entry before
 * choosing either action. The script writes the 24 PNGs, capture-report.json
 * and both product-tree provenance manifests; it never edits product source or
 * the docs/screenshots sha256 manifests.
 */
import { resolve } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  closeCaptureBrowser,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import {
  buildTree,
  capturePhase,
  check,
  prepareTree,
  writeReportAtomically,
} from '../../scripts/lib/plan-1570-evidence.mjs';
import {
  assertCommonCapture,
  assertNoResumePrompt,
  assertResumePrompt,
  buildCaptureEnvironment,
  probeResumeOpening,
} from '../../scripts/lib/plan-1570-probe.mjs';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
} from '../../scripts/lib/plan-1570-shared.mjs';
import { createProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-1571/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-1571';
const REPORT_NAME = 'capture-report.json';
const BEFORE_PRODUCT_TREE_NAME = 'before-product-tree.json';
const AFTER_PRODUCT_TREE_NAME = 'after-product-tree.json';
const BEFORE_ROOT = '.plan/plan-1571-before';
const AFTER_ROOT = '.plan/plan-1571-after';
const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = '2b4bac32530c0752aecec4c925b34faaa60f93de';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480';
const AFTER_PRODUCT_TREE_SHA256 =
  '3315e5f74f42c698af3c6bbccc8fd28da8c52ca34756273a82221c61160cc904';
const DEFAULT_PREVIEW_PORT = 4707;
const VIEWPORTS = Object.freeze([
  Object.freeze({ name: '1440x1000', width: 1440, height: 1000 }),
  Object.freeze({ name: '320x640', width: 320, height: 640 }),
]);
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET_IDS.DESKTOP]);
const RUN_KEYS = Object.freeze({
  snake: 'playground:v1:snake.run',
  tetris: 'playground:v1:tetris.run',
  '2048': 'playground:v1:2048.run',
  breakout: 'playground:v1:breakout.run',
  minesweeper: 'playground:v1:minesweeper.run',
  'zhen-sha': 'playground:v1:zhen-sha.run',
});
const GAME_VIEW_FILES = Object.freeze({
  snake: 'src/games/snake/snake-view.ts',
  tetris: 'src/games/tetris/tetris-view.ts',
  '2048': 'src/games/2048/view.ts',
  breakout: 'src/games/breakout/view.ts',
  minesweeper: 'src/games/minesweeper/view.ts',
  'zhen-sha': 'src/games/zhen-sha/zhen-sha-view.ts',
});
const GAME_SELECTORS = Object.freeze({
  snake: '[data-testid="snake-game"]',
  tetris: '[data-testid="tetris-game"]',
  '2048': '[data-testid="2048-game"]',
  breakout: '[data-testid="breakout-game"]',
  minesweeper: '[data-testid="minesweeper-game"]',
  'zhen-sha': '[data-testid="zhen-sha-game"]',
});
const GAME_NAMES = Object.freeze({
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
});
const SNAKE_BEST_KEY = 'playground:v1:snake.best.normal';
const SNAKE_SCENARIO_URL = '#/games/snake?debug=1&food=11,10&seed=7&ticks=3';
const TETRIS_SCENARIO_URL = '#/games/tetris?debug=1&seed=424242&piece=T';
const BOARD_2048 = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
const SCENARIO_2048_URL = `#/games/2048?debug=1&board=${BOARD_2048}&seed=135`;
const BREAKOUT_SCENARIO_URL = '#/games/breakout?debug=1&seed=99';
const MINESWEEPER_SCENARIO_URL =
  '#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1' +
  '&mines=0,0;4,0;4,1;4,2;4,3;4,4;4,5;4,6;4,7;4,8';
const ZHEN_SHA_SCENARIO_URL = '#/games/zhen-sha?debug=1';
const MINESWEEPER_SAFE_CLICK = Object.freeze({ row: 7, col: 4 });

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = resolve(CAPTURE_REPO_ROOT);
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);

const TREE_OPTIONS = Object.freeze({
  commits: Object.freeze({ before: BEFORE_COMMIT, after: AFTER_COMMIT }),
  requiredFiles: Object.freeze(Object.values(GAME_VIEW_FILES)),
  contentGuards: Object.freeze({
    before: ({ phase, shownRoot, readSource, check: guardCheck }) => {
      for (const [gameId, file] of Object.entries(GAME_VIEW_FILES)) {
        const source = readSource(file);
        guardCheck(
          !source.includes('run-resume'),
          `${phase}: ${shownRoot} ${file} (${gameId}) unexpectedly contains the resume entry.`,
        );
      }
    },
    after: ({ phase, shownRoot, readSource, check: guardCheck }) => {
      for (const [gameId, file] of Object.entries(GAME_VIEW_FILES)) {
        const source = readSource(file);
        guardCheck(
          source.includes('run-resume') && source.includes('run-discard'),
          `${phase}: ${shownRoot} ${file} (${gameId}) does not contain the resume entry.`,
        );
      }
    },
  }),
});

/** Project each game's raw saved state into a compact, asserted probe shape. */
function projectSnakeSaved(state) {
  const engine = state?.engine;
  return {
    difficulty: state?.difficulty ?? null,
    roundSeed: state?.roundSeed ?? null,
    timing: state?.timing ?? null,
    engine: {
      status: engine?.status ?? null,
      score: engine?.score ?? null,
      snakeLength: Array.isArray(engine?.snake) ? engine.snake.length : null,
      stepMs: engine?.stepMs ?? null,
    },
  };
}

function projectTetrisSaved(state) {
  const engine = state?.engine;
  return {
    status: engine?.status ?? null,
    score: engine?.score ?? null,
    boardLocked: Array.isArray(engine?.board)
      ? engine.board.flat().filter((cell) => cell !== null).length
      : null,
    difficulty: state?.difficulty ?? null,
    timing: state?.timing ?? null,
    roundSeed: state?.roundSeed ?? null,
  };
}

function project2048Saved(state) {
  const engine = state?.engine;
  return {
    version: state?.version ?? null,
    difficulty: state?.difficulty ?? null,
    seed: state?.seed ?? null,
    engine: {
      version: engine?.version ?? null,
      board: engine?.board ?? null,
      score: engine?.score ?? null,
      status: engine?.status ?? null,
      fourChance: engine?.fourChance ?? null,
      initialTiles: engine?.initialTiles ?? null,
      initialBoard: engine?.initialBoard ?? null,
      rngState: engine?.rngState ?? null,
    },
  };
}

function projectBreakoutSaved(state) {
  const engine = state?.engine;
  return {
    version: state?.version ?? null,
    difficulty: state?.difficulty ?? null,
    seed: state?.seed ?? null,
    status: engine?.status ?? null,
    score: engine?.score ?? null,
    lives: engine?.lives ?? null,
    level: engine?.level ?? null,
    paddleX: engine?.paddleX ?? null,
    ball: engine?.ball ?? null,
    paddleDirection: engine?.paddleDirection ?? null,
    ballSpeed: engine?.ballSpeed ?? null,
    accumulatorMs: engine?.accumulatorMs ?? null,
    rngState: engine?.rngState ?? null,
    bricksRemaining: Array.isArray(engine?.bricks) ? engine.bricks.length : null,
    config: engine?.config ?? null,
  };
}

function projectMinesweeperSaved(state) {
  const engine = state?.engine;
  return {
    seed: state?.seed ?? null,
    status: engine?.status ?? null,
    elapsedMs: engine?.elapsedMs ?? null,
    config: engine?.config ?? null,
    revealedCells: Array.isArray(engine?.cells)
      ? engine.cells.filter((cell) => cell?.revealed === true).length
      : null,
    flaggedCells: Array.isArray(engine?.cells)
      ? engine.cells.filter((cell) => cell?.flagged === true).length
      : null,
    safeClickRevealed: Array.isArray(engine?.cells)
      ? engine.cells[7 * 9 + 4]?.revealed ?? null
      : null,
  };
}

function projectZhenShaSaved(state) {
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

/**
 * Collect the DOM fields shared by the six ready screens. The selector picks
 * the game root; every other element is optional so the same probe works for
 * both the overlay entry (Snake / Tetris / 2048 / Breakout) and the prompt
 * entry (Minesweeper / Zhen Sha).
 */
async function probeDomFields(page, gameSelector) {
  return page.evaluate((selector) => {
    const textOf = (element) =>
      (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const game = document.querySelector(selector);
    const overlay = document.querySelector('[data-testid="overlay"]');
    const actions = document.querySelector('[data-testid="overlay-actions"]');
    const primary = document.querySelector(
      '[data-testid="overlay"] [data-action="primary"]',
    );
    const resume = document.querySelector('[data-testid="run-resume"]');
    const discard = document.querySelector('[data-testid="run-discard"]');
    const pressedDifficulty = Array.from(
      document.querySelectorAll(
        '[data-testid="difficulty-selector"] button[aria-pressed="true"]',
      ),
    ).map((element) => element.dataset.difficulty ?? '');
    const debugApi = window.__playground;
    let debug = null;
    if (debugApi && typeof debugApi.getState === 'function') {
      const state = debugApi.getState();
      debug = {
        gameId: debugApi.gameId ?? null,
        status: state?.status ?? null,
        score: state?.score ?? null,
        step: state?.step ?? null,
        elapsedMs: state?.elapsedMs ?? null,
        momentum: state?.momentum ?? null,
        perfects: state?.perfects ?? null,
        hits: state?.hits ?? null,
        boss: state?.boss ?? null,
        breakTicksLeft: state?.breakTicksLeft ?? null,
        seed: state?.seed ?? null,
      };
    }
    return {
      status: game?.getAttribute('data-status') ?? null,
      runSave: game?.getAttribute('data-run-save') ?? null,
      overlayHidden: overlay instanceof HTMLElement ? overlay.hidden : null,
      overlayKicker: textOf(document.querySelector('[data-testid="overlay-kicker"]')),
      overlayTitle: textOf(document.querySelector('[data-testid="overlay-title"]')),
      overlayBody: textOf(document.querySelector('[data-testid="overlay-body"]')),
      statusText: textOf(document.querySelector('[data-testid="status"]')),
      scoreText: textOf(document.querySelector('[data-testid="score"]')),
      timer: textOf(document.querySelector('[data-testid="timer"]')),
      boardSummary: textOf(document.querySelector('[data-testid="board-summary"]')),
      lives: textOf(document.querySelector('[data-testid="lives"]')),
      level: textOf(document.querySelector('[data-testid="level"]')),
      maxTile: textOf(document.querySelector('[data-testid="max-tile"]')),
      momentumFilled:
        document.querySelector('[data-testid="momentum"]')?.getAttribute('data-filled') ??
        null,
      momentumLabel:
        document.querySelector('[data-testid="momentum"]')?.getAttribute('aria-label') ??
        null,
      perfects: textOf(document.querySelector('[data-testid="perfects"]')),
      hits: textOf(document.querySelector('[data-testid="hits"]')),
      judgement: textOf(document.querySelector('[data-testid="judgement"]')),
      overlayActionsPresent: actions !== null,
      actionsClass: actions?.className ?? '',
      actionCount: actions?.querySelectorAll('button').length ?? 0,
      primaryCount: document.querySelectorAll(
        '[data-testid="overlay"] [data-action="primary"]',
      ).length,
      primary: primary
        ? {
            testid: primary.getAttribute('data-testid') ?? '',
            action: primary.getAttribute('data-action') ?? '',
            text: textOf(primary),
          }
        : null,
      resumeAction: resume?.getAttribute('data-action') ?? null,
      discardAction: discard?.getAttribute('data-action') ?? null,
      resumeBeforeDiscard:
        resume !== null && discard !== null
          ? resume.nextElementSibling === discard
          : null,
      discardHidden: discard instanceof HTMLElement ? discard.hidden : null,
      hud: {
        score: textOf(document.querySelector('[data-testid="score"]')),
        length: textOf(document.querySelector('[data-testid="length"]')),
        best: textOf(document.querySelector('[data-testid="best"]')),
        speed: textOf(document.querySelector('[data-testid="speed"]')),
        difficulty: pressedDifficulty,
      },
      hash: window.location.hash,
      debug,
    };
  }, gameSelector);
}

async function probeGame(page, options) {
  const {
    gameId,
    runKey,
    titleSelector,
    bodySelector,
    promptSelector,
    projectSavedState,
  } = options;
  const shared = await probeResumeOpening(page, {
    runKey,
    titleSelector,
    bodySelector,
    promptSelector,
    reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
    projectSavedState,
  });
  const dom = await probeDomFields(page, GAME_SELECTORS[gameId]);
  return { ...shared, ...dom, gameId };
}

function assertOverlayReady(assert, probe, viewport, size, errors) {
  assertCommonCapture(assert, {
    errors,
    probe,
    viewport,
    size,
    locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
    timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
  });
  assert('ready-status', probe.status === 'ready', String(probe.status));
  assert(
    'ready-overlay-visible',
    probe.overlayHidden === false,
    String(probe.overlayHidden),
  );
  assert(
    'overlay-actions-structure',
    probe.overlayActionsPresent === true &&
      probe.primary?.action === 'primary' &&
      probe.primaryCount === 1,
    JSON.stringify({
      present: probe.overlayActionsPresent,
      primary: probe.primary,
      count: probe.primaryCount,
    }),
  );
}

function assertOverlayBefore(assert, probe) {
  assert(
    'before-primary-label',
    probe.primary?.text === '开始游戏' &&
      probe.primary?.testid === '' &&
      probe.primary?.action === 'primary',
    JSON.stringify(probe.primary),
  );
  assert(
    'no-resume-entry',
    !probe.runResumePresent && !probe.runDiscardPresent,
    `${String(probe.runResumePresent)}/${String(probe.runDiscardPresent)}`,
  );
  assert('no-run-save', !probe.savedRawPresent && probe.saved === null);
}

function assertResumeButtons(assert, probe, viewport, discardAction) {
  assert(
    'resume-and-discard-present',
    probe.runResumePresent && probe.runDiscardPresent,
    `${String(probe.runResumePresent)}/${String(probe.runDiscardPresent)}`,
  );
  const resume = probe.buttons.find((button) => button.testid === 'run-resume');
  const discard = probe.buttons.find((button) => button.testid === 'run-discard');
  assert('resume-label', resume?.text === '继续上一局', JSON.stringify(resume));
  assert('discard-label', discard?.text === '重新开始', JSON.stringify(discard));
  assert(
    'discard-action',
    probe.discardAction === discardAction,
    `${String(probe.discardAction)} != ${String(discardAction)}`,
  );
  for (const button of [resume, discard]) {
    assert(`exists-${button?.testid}`, button !== undefined, JSON.stringify(probe.buttons));
    if (button === undefined) {
      continue;
    }
    assert(
      `touch-${button.testid}`,
      button.rect !== null && button.rect.height >= 44 && button.rect.width > 0,
      JSON.stringify(button.rect),
    );
    assert(
      `visible-${button.testid}`,
      button.hidden === false &&
        button.disabled === false &&
        button.display !== 'none' &&
        button.visibility !== 'hidden',
      JSON.stringify(button),
    );
    assert(
      `in-viewport-${button.testid}`,
      button.rect !== null &&
        button.rect.x >= -0.5 &&
        button.rect.right <= viewport.width + 0.5 &&
        button.rect.y >= -0.5 &&
        button.rect.bottom <= viewport.height + 0.5,
      JSON.stringify(button.rect),
    );
  }
  for (const pair of probe.pairs) {
    assert(
      `no-overlap-${pair.left}-${pair.right}`,
      pair.overlapArea === 0,
      String(pair.overlapArea),
    );
  }
}

function assertOverlayAfter(assert, probe, viewport, discardAction) {
  assert(
    'primary-is-resume',
    probe.primary?.testid === 'run-resume' &&
      probe.primary?.text === '继续上一局' &&
      probe.primary?.action === 'primary',
    JSON.stringify(probe.primary),
  );
  assertResumeButtons(assert, probe, viewport, discardAction);
  assert(
    'resume-before-discard',
    probe.resumeBeforeDiscard === true,
    String(probe.resumeBeforeDiscard),
  );
}

async function runSnakeScenario({ page, phase, origin }) {
  await page.goto(`${origin}/${SNAKE_SCENARIO_URL}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="snake-board"] canvas');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'ready',
  );
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => window.__playground?.getState?.()?.status === 'running',
  );
  await page.waitForFunction(
    (ticks) =>
      document
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-debug-ticks') === String(ticks),
    3,
  );
  await page.waitForFunction(
    ({ score, length }) => {
      const state = window.__playground?.getState?.();
      return (
        state?.status === 'running' &&
        state?.score === score &&
        Array.isArray(state?.snake) &&
        state.snake.length === length
      );
    },
    { score: 10, length: 4 },
  );
  await page.waitForFunction(
    (key) => localStorage.getItem(key) === '10',
    SNAKE_BEST_KEY,
  );
  await settleCapturePaint(page);
  const playedBeforeReload = await page.evaluate(
    ({ runSaveKey, bestKey }) => {
      const state = window.__playground?.getState?.();
      return {
        status: state?.status ?? '',
        score: state?.score ?? 0,
        length: Array.isArray(state?.snake) ? state.snake.length : 0,
        direction: state?.direction ?? '',
        bestStored: localStorage.getItem(bestKey),
        runSavePresent: localStorage.getItem(runSaveKey) !== null,
      };
    },
    { runSaveKey: RUN_KEYS.snake, bestKey: SNAKE_BEST_KEY },
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="snake-board"] canvas');
  if (phase === 'after') {
    await page.waitForSelector('[data-testid="run-resume"]');
  } else {
    await page
      .getByTestId('overlay')
      .getByRole('button', { name: '开始游戏', exact: true })
      .waitFor();
  }
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  await settleCapturePaint(page);
  const probe = await probeGame(page, {
    gameId: 'snake',
    runKey: RUN_KEYS.snake,
    titleSelector: '[data-testid="overlay-title"]',
    bodySelector: '[data-testid="overlay-body"]',
    promptSelector: '[data-testid="overlay-actions"]',
    projectSavedState: projectSnakeSaved,
  });
  return { probe, playedBeforeReload };
}

async function runTetrisScenario({ page, phase, origin }) {
  await page.goto(`${origin}/${TETRIS_SCENARIO_URL}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="tetris-board"] canvas');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="tetris-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  await page.locator('[data-testid="overlay"] [data-action="primary"]').click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="tetris-game"]')
        ?.getAttribute('data-status') === 'running',
  );
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await page.waitForTimeout(120);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="tetris-board"] canvas');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="tetris-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  if (phase === 'after') {
    await page.waitForSelector('[data-testid="run-resume"]');
  }
  await settleCapturePaint(page);
  const probe = await probeGame(page, {
    gameId: 'tetris',
    runKey: RUN_KEYS.tetris,
    titleSelector: '[data-testid="overlay-title"]',
    bodySelector: '[data-testid="overlay-body"]',
    promptSelector: '[data-testid="overlay-actions"]',
    projectSavedState: projectTetrisSaved,
  });
  return { probe };
}

async function run2048Scenario({ page, phase, origin }) {
  await page.goto(`${origin}/${SCENARIO_2048_URL}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="2048-game"]');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="2048-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  await page.waitForSelector('[data-testid="2048-board"] canvas');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => {
    const game = document.querySelector('[data-testid="2048-game"]');
    const score = document.querySelector('[data-testid="score"]');
    return (
      game?.getAttribute('data-status') === 'playing' &&
      score?.textContent?.trim() === '60'
    );
  });
  if (phase === 'after') {
    await page.waitForFunction(
      (key) => localStorage.getItem(key) !== null,
      RUN_KEYS['2048'],
    );
  }
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="2048-game"]');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="2048-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  await page.waitForSelector('[data-testid="2048-board"] canvas');
  if (phase === 'after') {
    await page.waitForSelector('[data-testid="run-resume"]');
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="2048-game"]')
          ?.getAttribute('data-run-save') === 'resume',
    );
  }
  await settleCapturePaint(page);
  const probe = await probeGame(page, {
    gameId: '2048',
    runKey: RUN_KEYS['2048'],
    titleSelector: '[data-testid="overlay-title"]',
    bodySelector: '[data-testid="overlay-body"]',
    promptSelector: '[data-testid="overlay-actions"]',
    projectSavedState: project2048Saved,
  });
  return { probe };
}

async function runBreakoutScenario({ page, phase, origin }) {
  await page.goto(`${origin}/${BREAKOUT_SCENARIO_URL}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="breakout-game"]');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="breakout-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  await page.click('[data-testid="overlay"] [data-action="primary"]');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="breakout-game"]')
        ?.getAttribute('data-status') === 'running',
  );
  await page.waitForTimeout(700);
  const savedBeforeReload = await page.evaluate((runKey) => {
    const raw = window.localStorage.getItem(runKey);
    if (raw === null) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        version: parsed.version,
        gameId: parsed.gameId,
        mode: parsed.mode,
        daily: parsed.daily ?? null,
        stateVersion: parsed.state?.version ?? null,
        difficulty: parsed.state?.difficulty ?? null,
        seed: parsed.state?.seed ?? null,
        status: parsed.state?.engine?.status ?? null,
        ball: parsed.state?.engine?.ball ?? null,
        paddleX: parsed.state?.engine?.paddleX ?? null,
        accumulatorMs: parsed.state?.engine?.accumulatorMs ?? null,
        rngState: parsed.state?.engine?.rngState ?? null,
      };
    } catch {
      return { corrupt: true };
    }
  }, RUN_KEYS.breakout);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="breakout-game"]');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="breakout-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  if (phase === 'after') {
    await page.waitForSelector('[data-testid="run-resume"]');
  }
  await settleCapturePaint(page);
  const probe = await probeGame(page, {
    gameId: 'breakout',
    runKey: RUN_KEYS.breakout,
    titleSelector: '[data-testid="overlay-title"]',
    bodySelector: '[data-testid="overlay-body"]',
    promptSelector: '[data-testid="overlay-actions"]',
    projectSavedState: projectBreakoutSaved,
  });
  return { probe, savedBeforeReload };
}

async function runMinesweeperScenario({ page, phase, origin }) {
  await page.goto(`${origin}/${MINESWEEPER_SCENARIO_URL}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('[data-testid="minesweeper-game"]');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="minesweeper-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  const cell = page.locator(
    `[data-testid="cell-${MINESWEEPER_SAFE_CLICK.row}-${MINESWEEPER_SAFE_CLICK.col}"]`,
  );
  await cell.waitFor();
  await cell.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="minesweeper-game"]')
        ?.getAttribute('data-status') === 'playing',
  );
  await page.waitForTimeout(1_200);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="minesweeper-game"]');
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="minesweeper-game"]')
        ?.getAttribute('data-status') === 'ready',
  );
  if (phase === 'after') {
    await page.waitForSelector('[data-testid="run-resume-prompt"]');
  }
  await settleCapturePaint(page);
  const probe = await probeGame(page, {
    gameId: 'minesweeper',
    runKey: RUN_KEYS.minesweeper,
    titleSelector: '#minesweeper-resume-title',
    bodySelector: '.minesweeper-overlay-body',
    projectSavedState: projectMinesweeperSaved,
  });
  return { probe };
}

function playZhenShaDuel(page) {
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

async function runZhenShaScenario({ page, phase, origin }) {
  await page.goto(`${origin}/${ZHEN_SHA_SCENARIO_URL}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('[data-testid="zhen-sha-game"]');
  await page.waitForFunction(() => window.__playground?.gameId === 'zhen-sha');
  const played = await playZhenShaDuel(page);
  const playedSavedPresent = await page.evaluate(
    (runKey) => window.localStorage.getItem(runKey) !== null,
    RUN_KEYS['zhen-sha'],
  );
  if (phase === 'after') {
    await page.waitForFunction(
      (runKey) => window.localStorage.getItem(runKey) !== null,
      RUN_KEYS['zhen-sha'],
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
    RUN_KEYS['zhen-sha'],
  );
  await page.waitForTimeout(300);
  const savedWhileWaiting = await page.evaluate(
    (runKey) => window.localStorage.getItem(runKey),
    RUN_KEYS['zhen-sha'],
  );
  const probe = await probeGame(page, {
    gameId: 'zhen-sha',
    runKey: RUN_KEYS['zhen-sha'],
    titleSelector: '#zhen-sha-resume-title',
    bodySelector: '.zhen-sha-overlay-body',
    projectSavedState: projectZhenShaSaved,
  });
  return {
    probe,
    playedBeforeReload: { ...played, savedRawPresent: playedSavedPresent },
    savedAfterReload,
    savedWhileWaiting,
  };
}

const GAMES = Object.freeze([
  {
    id: 'snake',
    name: GAME_NAMES.snake,
    scenarioUrl: SNAKE_SCENARIO_URL,
    steps: [
      'load the ordinary debug round (#/games/snake?debug=1&food=11,10&seed=7&ticks=3)',
      'press Space and advance exactly three fixed ticks (score 10, length 4, best 10)',
      'reload the page',
      'wait for the ready overlay and capture it before choosing resume or discard',
    ],
    runScenario: runSnakeScenario,
    assertPhase: ({ assert, phase, probe, errors, viewport, size, scenarioResult }) => {
      assertOverlayReady(assert, probe, viewport, size, errors);
      assert('ready-title', probe.overlayTitle === '吃掉果实，别撞墙', probe.overlayTitle);
      assert('ready-kicker', probe.overlayKicker === 'READY', probe.overlayKicker);
      assert('same-scenario-hash', probe.hash === SNAKE_SCENARIO_URL, probe.hash);
      const { playedBeforeReload } = scenarioResult;
      assert(
        'played-before-reload',
        playedBeforeReload.status === 'running' &&
          playedBeforeReload.score === 10 &&
          playedBeforeReload.length === 4 &&
          playedBeforeReload.direction === 'right' &&
          playedBeforeReload.bestStored === '10' &&
          playedBeforeReload.runSavePresent === (phase === 'after'),
        JSON.stringify(playedBeforeReload),
      );
      assert(
        'ready-hud',
        probe.hud.score === '0' &&
          probe.hud.length === '3' &&
          probe.hud.best === '10' &&
          probe.hud.difficulty.join(',') === 'normal',
        JSON.stringify(probe.hud),
      );
      if (phase === 'before') {
        assert(
          'before-old-ready-primary',
          probe.primary?.testid === '' &&
            probe.primary?.text === '开始游戏' &&
            !probe.runResumePresent &&
            !probe.runDiscardPresent &&
            probe.actionCount === 1 &&
            !probe.actionsClass
              .split(/\s+/)
              .includes('snake-overlay-actions--resume'),
          JSON.stringify({
            primary: probe.primary,
            runResumePresent: probe.runResumePresent,
            runDiscardPresent: probe.runDiscardPresent,
            actionCount: probe.actionCount,
            actionsClass: probe.actionsClass,
          }),
        );
        assert('no-run-save', !probe.savedRawPresent && probe.saved === null);
        const primary = probe.buttons[0];
        assert(
          'before-ready-button-44px',
          primary?.rect !== null &&
            primary?.rect !== undefined &&
            primary.rect.height >= 44 &&
            primary.rect.width > 0 &&
            primary.rect.x >= -0.5 &&
            primary.rect.right <= viewport.width + 0.5,
          JSON.stringify(primary?.rect),
        );
      } else {
        assertOverlayAfter(assert, probe, viewport, null);
        assert(
          'after-overlay-actions-resume-class',
          probe.actionsClass
            .split(/\s+/)
            .includes('snake-overlay-actions--resume'),
          probe.actionsClass,
        );
        assert(
          'after-fresh-ready-debug-seam',
          probe.debug?.status === 'ready' && probe.debug?.score === 0,
          JSON.stringify(probe.debug),
        );
        assert(
          'run-save-written',
          probe.saved !== null &&
            !probe.saved.corrupt &&
            probe.saved.version === 1 &&
            probe.saved.gameId === 'snake' &&
            probe.saved.mode === 'normal' &&
            probe.saved.daily === null &&
            typeof probe.saved.savedAt === 'number' &&
            probe.saved.state?.difficulty === 'normal' &&
            typeof probe.saved.state?.roundSeed === 'number' &&
            probe.saved.state?.timing?.accumulator >= 0 &&
            probe.saved.state?.engine?.status === 'running' &&
            probe.saved.state?.engine?.score === 10 &&
            probe.saved.state?.engine?.snakeLength === 4,
          JSON.stringify(probe.saved),
        );
      }
    },
  },
  {
    id: 'tetris',
    name: GAME_NAMES.tetris,
    scenarioUrl: TETRIS_SCENARIO_URL,
    steps: [
      'load the debug ordinary round in ready status',
      'click the primary action to start',
      'press ArrowLeft, ArrowRight, ArrowDown and Space (hard drop)',
      'reload the page',
      'wait for the ready overlay and capture it before resuming',
    ],
    runScenario: runTetrisScenario,
    assertPhase: ({ assert, phase, probe, errors, viewport, size }) => {
      assertOverlayReady(assert, probe, viewport, size, errors);
      assert('ready-title', probe.overlayTitle === '堆出你的最高分', probe.overlayTitle);
      if (phase === 'before') {
        assertOverlayBefore(assert, probe);
      } else {
        assertOverlayAfter(assert, probe, viewport, 'discard');
        assert(
          'run-save-written',
          probe.saved !== null &&
            !probe.saved.corrupt &&
            probe.saved.version === 1 &&
            probe.saved.gameId === 'tetris' &&
            probe.saved.mode === 'normal' &&
            probe.saved.daily === null &&
            probe.saved.state?.status === 'running' &&
            probe.saved.state?.difficulty === 'normal' &&
            typeof probe.saved.state?.roundSeed === 'number' &&
            probe.saved.state?.boardLocked > 0,
          JSON.stringify(probe.saved),
        );
      }
    },
  },
  {
    id: '2048',
    name: GAME_NAMES['2048'],
    scenarioUrl: SCENARIO_2048_URL,
    steps: [
      'load the debug ordinary round (seed 135) in ready status',
      'press ArrowLeft once to merge 60 points and save the round',
      'reload the page',
      'wait for the opening screen and capture it before resuming or restarting',
    ],
    runScenario: run2048Scenario,
    assertPhase: ({ assert, phase, probe, errors, viewport, size }) => {
      assertOverlayReady(assert, probe, viewport, size, errors);
      assert(
        'ready-overlay-title',
        probe.overlayTitle === '合并出 2048',
        probe.overlayTitle,
      );
      assert('ready-kicker', probe.overlayKicker === 'READY', probe.overlayKicker);
      assert('ready-status-label', probe.statusText === '准备开始', probe.statusText);
      assert(
        'normal-difficulty',
        probe.hud.difficulty.join(',') === 'normal',
        probe.hud.difficulty.join(','),
      );
      if (phase === 'before') {
        assertOverlayBefore(assert, probe);
        assert('no-run-save-attribute', probe.runSave === null, String(probe.runSave));
      } else {
        assert('run-save-attribute', probe.runSave === 'resume', String(probe.runSave));
        assertOverlayAfter(assert, probe, viewport, 'run-discard');
        const saved = probe.saved;
        const engine = saved?.state?.engine;
        const flatBoard = Array.isArray(engine?.board) ? engine.board.flat() : [];
        assert(
          'run-save-written',
          saved !== null &&
            !saved.corrupt &&
            saved.version === 1 &&
            saved.gameId === '2048' &&
            saved.mode === 'normal' &&
            saved.daily === null &&
            typeof saved.savedAt === 'number' &&
            Number.isFinite(saved.savedAt) &&
            saved.state?.version === 1 &&
            saved.state?.difficulty === 'normal' &&
            saved.state?.seed === 135 &&
            engine?.version === 1 &&
            engine?.status === 'playing' &&
            engine?.score === 60 &&
            Array.isArray(engine?.board) &&
            engine.board.length === 4 &&
            engine.board.every((row) => Array.isArray(row) && row.length === 4) &&
            [4, 8, 16, 32].every((tile) => flatBoard.includes(tile)),
          JSON.stringify(saved),
        );
      }
    },
  },
  {
    id: 'breakout',
    name: GAME_NAMES.breakout,
    scenarioUrl: BREAKOUT_SCENARIO_URL,
    steps: [
      'load the debug ordinary round in ready status',
      'click the primary button to serve the ball and wait 700ms',
      'reload the page',
      'wait for the opening screen and capture it before resuming',
    ],
    runScenario: runBreakoutScenario,
    assertPhase: ({ assert, phase, probe, errors, viewport, size, scenarioResult }) => {
      assertOverlayReady(assert, probe, viewport, size, errors);
      assert('ready-status-label', probe.statusText === '待开始', probe.statusText);
      const { savedBeforeReload } = scenarioResult;
      if (phase === 'before') {
        assertOverlayBefore(assert, probe);
        assert('no-run-save-attribute', probe.runSave === null, String(probe.runSave));
        assert(
          'no-saved-round-before-reload',
          savedBeforeReload === null,
          JSON.stringify(savedBeforeReload),
        );
      } else {
        assert('run-save-state', probe.runSave === 'resume', String(probe.runSave));
        assertOverlayAfter(assert, probe, viewport, 'run-discard');
        assert(
          'run-save-written',
          probe.saved !== null &&
            !probe.saved.corrupt &&
            probe.saved.version === 1 &&
            probe.saved.gameId === 'breakout' &&
            probe.saved.mode === 'normal' &&
            probe.saved.daily === null &&
            probe.saved.state?.version === 1 &&
            probe.saved.state?.difficulty === 'normal' &&
            probe.saved.state?.seed === 99 &&
            probe.saved.state?.status === 'running' &&
            probe.saved.state?.ball?.attached === false &&
            probe.saved.state?.config?.width === 480 &&
            probe.saved.state?.config?.height === 720 &&
            probe.saved.state?.config?.lives === 3 &&
            probe.saved.state?.config?.ballSpeed === 320 &&
            probe.saved.state?.config?.paddleWidth === 96 &&
            probe.saved.state?.config?.ballSpeedGain === 40 &&
            probe.saved.state?.config?.maxBallSpeed === 680 &&
            probe.saved.state?.level === 1 &&
            probe.saved.state?.lives === 3 &&
            probe.saved.state?.bricksRemaining > 0 &&
            typeof probe.saved.state?.accumulatorMs === 'number' &&
            typeof probe.saved.state?.rngState === 'number' &&
            probe.saved.state?.paddleDirection === 0 &&
            typeof probe.saved.state?.paddleX === 'number' &&
            probe.saved.state?.paddleX > 0,
          JSON.stringify(probe.saved),
        );
        assert(
          'saved-round-survives-reload',
          savedBeforeReload !== null &&
            !savedBeforeReload.corrupt &&
            savedBeforeReload.version === 1 &&
            savedBeforeReload.gameId === 'breakout' &&
            savedBeforeReload.mode === 'normal' &&
            savedBeforeReload.stateVersion === 1 &&
            savedBeforeReload.difficulty === 'normal' &&
            savedBeforeReload.seed === 99 &&
            savedBeforeReload.status === 'running' &&
            probe.saved !== null &&
            !probe.saved.corrupt &&
            savedBeforeReload.status === probe.saved.state.status &&
            savedBeforeReload.rngState === probe.saved.state.rngState &&
            savedBeforeReload.seed === probe.saved.state.seed &&
            savedBeforeReload.difficulty === probe.saved.state.difficulty &&
            probe.saved.state.ball?.attached === false,
          `${JSON.stringify(savedBeforeReload)} / ${JSON.stringify(probe.saved)}`,
        );
      }
    },
  },
  {
    id: 'minesweeper',
    name: GAME_NAMES.minesweeper,
    scenarioUrl: MINESWEEPER_SCENARIO_URL,
    steps: [
      'load the fixed debug board (9x9, 10 mines) in ready status',
      'click the safe cell (7, 4) and let the clock pass one second',
      'reload the page',
      'wait for the ready board with the resume prompt and capture it before choosing',
    ],
    runScenario: runMinesweeperScenario,
    assertPhase: ({ assert, phase, probe, errors, viewport, size }) => {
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
      } else {
        assertResumePrompt(assert, probe, {
          viewport,
          title: '继续上一局？',
          body: /^上一局 9 × 9 · 10 雷，已用时 0:\d{2}。$/,
        });
        assert(
          'run-save-written',
          probe.saved !== null &&
            !probe.saved.corrupt &&
            probe.saved.version === 1 &&
            probe.saved.gameId === 'minesweeper' &&
            probe.saved.mode === 'normal' &&
            probe.saved.daily === null &&
            probe.saved.state?.status === 'playing' &&
            probe.saved.state?.config?.rows === 9 &&
            probe.saved.state?.config?.cols === 9 &&
            probe.saved.state?.config?.mines === 10 &&
            typeof probe.saved.state?.elapsedMs === 'number' &&
            probe.saved.state?.elapsedMs >= 1_000 &&
            probe.saved.state?.safeClickRevealed === true &&
            probe.saved.state?.revealedCells > 0,
          JSON.stringify(probe.saved),
        );
      }
    },
  },
  {
    id: 'zhen-sha',
    name: GAME_NAMES['zhen-sha'],
    scenarioUrl: ZHEN_SHA_SCENARIO_URL,
    steps: [
      'load the ordinary debug duel (#/games/zhen-sha?debug=1)',
      'perfect parries at ticks 180, 360 and 540, then advance to tick 561 (4 seconds, 势 3 / 3, guard broken)',
      'reload the page',
      'wait for the opening screen with the resume prompt and capture it before choosing',
    ],
    runScenario: runZhenShaScenario,
    assertPhase: ({ assert, phase, probe, errors, viewport, size, scenarioResult }) => {
      assertCommonCapture(assert, {
        errors,
        probe,
        viewport,
        size,
        locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
        timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
      });
      const { playedBeforeReload, savedAfterReload, savedWhileWaiting } =
        scenarioResult;
      assert(
        'played-before-reload',
        playedBeforeReload.step === 561 &&
          playedBeforeReload.status === 'playing' &&
          playedBeforeReload.momentum === 3 &&
          playedBeforeReload.perfects === 3 &&
          playedBeforeReload.hits === 0 &&
          playedBeforeReload.score === 900 &&
          playedBeforeReload.boss?.guard === 'broken' &&
          playedBeforeReload.breakTicksLeft > 0 &&
          playedBeforeReload.savedRawPresent === (phase === 'after'),
        JSON.stringify(playedBeforeReload),
      );
      assert(
        'reload-prompt-frozen',
        probe.debug?.step === 0 &&
          probe.debug?.status === 'playing' &&
          probe.debug?.momentum === 0 &&
          probe.debug?.perfects === 0 &&
          probe.debug?.score === 0 &&
          probe.debug?.boss?.guard === 'up' &&
          probe.status === 'playing' &&
          probe.momentumFilled === '0' &&
          probe.perfects === '0' &&
          probe.scoreText === '0' &&
          probe.statusText === '进行中',
        JSON.stringify(probe.debug),
      );
      if (phase === 'before') {
        assertNoResumePrompt(assert, probe);
      } else {
        assertResumePrompt(assert, probe, {
          viewport,
          title: '继续上一局？',
          body: '上一局已进行 4 秒，势 3 / 3。',
        });
        const saved = probe.saved;
        assert(
          'run-save-written',
          saved !== null &&
            !saved.corrupt &&
            saved.version === 1 &&
            saved.gameId === 'zhen-sha' &&
            saved.mode === 'normal' &&
            saved.daily === null &&
            saved.state?.engine.status === 'playing' &&
            saved.state?.engine.stepIndex === 561 &&
            saved.state?.engine.elapsedMs === Math.round((561 * 1000) / 120) &&
            saved.state?.engine.momentum === 3 &&
            saved.state?.engine.perfects === 3 &&
            saved.state?.engine.hits === 0 &&
            saved.state?.engine.score === 900 &&
            saved.state?.engine.bossIndex === 0 &&
            saved.state?.engine.phaseIndex === 0 &&
            saved.state?.engine.breakUntilStep > saved.state?.engine.stepIndex &&
            saved.state?.engine.lastJudgement === 'perfect' &&
            saved.state?.engine.pendingInputs === 0 &&
            saved.state?.events > 0 &&
            saved.state?.eventTypes.includes('perfect') &&
            saved.state?.eventTypes.includes('break'),
          JSON.stringify(saved),
        );
        assert(
          'saved-unchanged-while-waiting',
          savedAfterReload !== null && savedAfterReload === savedWhileWaiting,
        );
      }
    },
  },
]);

function reportScenario(game) {
  return {
    game: game.id,
    name: game.name,
    url: game.scenarioUrl,
    steps: game.steps,
    saveKey: RUN_KEYS[game.id],
    viewports: VIEWPORTS.map((viewport) => viewport.name),
  };
}

const beforeRoot = resolve(REPO_ROOT, BEFORE_ROOT);
const afterRoot = resolve(REPO_ROOT, AFTER_ROOT);
const beforeTree = prepareTree(beforeRoot, 'before', TREE_OPTIONS);
const afterTree = prepareTree(afterRoot, 'after', TREE_OPTIONS);
check(
  beforeTree.productTreeSha256 === BEFORE_PRODUCT_TREE_SHA256,
  `before product tree mismatch: expected ${BEFORE_PRODUCT_TREE_SHA256}, got ${beforeTree.productTreeSha256}`,
);
check(
  afterTree.productTreeSha256 === AFTER_PRODUCT_TREE_SHA256,
  `after product tree mismatch: expected ${AFTER_PRODUCT_TREE_SHA256}, got ${afterTree.productTreeSha256}`,
);
const beforeManifest = createProductTreeManifest(beforeRoot, BEFORE_COMMIT);
const afterManifest = createProductTreeManifest(afterRoot, AFTER_COMMIT);
buildTree(beforeRoot, `before (${BEFORE_COMMIT.slice(0, 8)})`);
buildTree(afterRoot, `after (${AFTER_COMMIT.slice(0, 8)})`);

await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
const browser = await launchCaptureBrowser('chromium');
try {
  const captures = [];
  const assertions = { before: {}, after: {} };
  for (const game of GAMES) {
    for (const phase of ['before', 'after']) {
      const root = phase === 'before' ? beforeRoot : afterRoot;
      const productTree = phase === 'before' ? beforeTree : afterTree;
      await assertPortAvailable(PORT, '127.0.0.1', { serverName: 'preview' });
      const result = await capturePhase(browser, phase, root, productTree, {
        port: PORT,
        evidenceDir: EVIDENCE_DIR,
        viewports: VIEWPORTS,
        screenshotName: (shotPhase, viewport) =>
          `${shotPhase}-${game.id}-resume-${viewport.name}.png`,
        settings: PLAN_1570_CAPTURE_SETTINGS,
        scenario: (context) => game.runScenario(context),
        assertPhase: (context) => game.assertPhase(context),
      });
      for (const capture of result.captures) {
        captures.push({ game: game.id, ...capture });
      }
      for (const [label, names] of Object.entries(result.assertions)) {
        assertions[phase][`${game.id} ${label}`] = names;
      }
    }
  }
  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  captures.sort((left, right) => left.file.localeCompare(right.file));
  const report = {
    script: SCRIPT_NAME,
    issue: 1571,
    subtask: 't2',
    title: '重采六款游戏续玩入口 Before/After 真实证据并补来源索引与证据守卫',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    baselineCommit: BEFORE_COMMIT,
    baselineShort: BEFORE_COMMIT.slice(0, 8),
    afterCommit: AFTER_COMMIT,
    afterShort: AFTER_COMMIT.slice(0, 8),
    provenance: {
      before: { ...beforeTree, manifest: BEFORE_PRODUCT_TREE_NAME },
      after: { ...afterTree, manifest: AFTER_PRODUCT_TREE_NAME },
    },
    environment: buildCaptureEnvironment({
      browserVersion: browser.version(),
      theme: PLAN_1570_CAPTURE_ENVIRONMENT.theme,
      reducedMotion: PLAN_1570_CAPTURE_ENVIRONMENT.reducedMotion,
      locale: PLAN_1570_CAPTURE_ENVIRONMENT.locale,
      timezone: PLAN_1570_CAPTURE_ENVIRONMENT.timezone,
    }),
    viewports: VIEWPORTS.map((viewport) => viewport.name),
    scenarios: GAMES.map(reportScenario),
    captures,
    assertions,
  };
  writeReportAtomically(resolve(REPO_ROOT, EVIDENCE_DIR, REPORT_NAME), report);
  writeReportAtomically(
    resolve(REPO_ROOT, EVIDENCE_DIR, BEFORE_PRODUCT_TREE_NAME),
    beforeManifest,
  );
  writeReportAtomically(
    resolve(REPO_ROOT, EVIDENCE_DIR, AFTER_PRODUCT_TREE_NAME),
    afterManifest,
  );
  console.log(
    `wrote ${captures.length} captures, ${REPORT_NAME} and both product-tree manifests to ${EVIDENCE_DIR}`,
  );
} finally {
  await closeCaptureBrowser(browser);
}
