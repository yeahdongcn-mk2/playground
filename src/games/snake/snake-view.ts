import { query, setText } from '../../core/dom';
import type { GamepadEvent } from '../../core/gamepad';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type { Canvas2DRuntime } from '../../engine/canvas2d';
import {
  gamepadHintFor,
  type GamepadAction,
} from '../../share/gamepad-controls';
import type { ChallengeDifficulty } from '../../share/challenge-link';
import { readBestScore } from '../../share/best-scores';
import { recordBestScore } from '../../share/best-score-lock';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
  parseDifficulty,
  readDifficulty,
  writeDifficulty,
} from '../../share/difficulty';
import {
  hasRecordedAchievementProgress,
  readAchievementProgressSnapshot,
  type AchievementProgress,
} from '../../share/achievements';
import type {
  Cell,
  Direction,
  SnakeSnapshot,
  SnakeStatus,
  StepResult,
} from './engine';
import {
  createSeededRng,
  DEFAULT_SNAKE_CONFIG,
  oppositeDirection,
  SnakeEngine,
} from './engine';
import { snakeConfigForDifficulty } from './difficulty';
import { resolveDebugSeed, resolveDebugTicks } from './debug';
import type { SnakeScene, SnakeSceneCallbacks } from './scene';
import { SnakeDuel, type SnakeDuelSnapshot } from './duel';
import { SnakeDuelScene } from './duel-scene';
import {
  DUEL_CLASS_NAMES,
  DUEL_TEST_IDS,
  type SnakeDuelSceneCallbacks,
} from './duel-view-contract';
import {
  DUEL_ACTION_LABELS,
  DUEL_ENTRY_LABEL,
  DUEL_PLAYER_LABELS,
  duelResultLabel,
} from './duel-view-copy';
import {
  captureSnakeRunState,
  parseSnakeRunState,
  restoreSnakeRunState,
  type SnakeRunState,
} from './run-state';
import {
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
} from '../../share/run-save';
import { createAchievementSettlement } from '../achievement-settlement';
import {
  createChallengeSettlement,
  type ChallengeSettlement,
} from '../challenge-settlement';
import {
  createReportSaveAction,
  formatReportTimeLabel,
  type ReportSaveAction,
} from '../report-save-action';
import { recordDaily, recordReportCard } from '../report-record';
import { toReportSummary } from '../report-summary';
import {
  announcerMessageFor,
  keyboardKeycapFor,
  type AnnouncerEvent,
} from '../../share/keyboard-controls';
import {
  abortError,
  blurActiveElement,
  queryAll,
  waitForReady,
} from '../view-runtime';
import './snake.css';

const READY_TIMEOUT_MS = 12_000;

/** Game id and namespaced key used by the shared run-save contract. */
const SNAKE_RUN_SAVE_GAME_ID = 'snake' as const;

/**
 * Render the keycaps for one control group from the shared Snake keyboard
 * table. Keycap copy never lives in the view, so the panel cannot drift from
 * `src/share/keyboard-controls.ts`; codes keep the established visual order.
 */
function snakeKeycapsHtml(codes: readonly string[]): string {
  return codes
    .map((code) => {
      const keycap = keyboardKeycapFor('snake', code);
      return keycap === null
        ? ''
        : `<kbd data-code="${code}">${keycap}</kbd>`;
    })
    .join('');
}

const VIEW_HTML = `
  <section class="snake-game" data-testid="snake-game" data-status="ready">
    <div class="game-heading">
      <a class="back-link" href="#/">
        <span aria-hidden="true">←</span> 返回大厅
      </a>
      <div class="game-heading-copy">
        <p class="eyebrow"><span class="status-dot" aria-hidden="true"></span> 2D · 街机 · Canvas 2D</p>
        <h1>贪食蛇 <span>Snake</span></h1>
      </div>
      <dl class="snake-hud" aria-label="游戏数据">
        <div class="snake-stat">
          <dt>得分</dt>
          <dd data-testid="score">0</dd>
        </div>
        <div class="snake-stat">
          <dt>最高分</dt>
          <dd data-testid="best">0</dd>
        </div>
        <div class="snake-stat">
          <dt>长度</dt>
          <dd data-testid="length">3</dd>
        </div>
      </dl>
    </div>

    <div class="snake-layout">
      <div class="snake-main">
        <div class="${DUEL_CLASS_NAMES.hud}" data-testid="${DUEL_TEST_IDS.hud}" hidden>
          <div class="${DUEL_CLASS_NAMES.player} ${DUEL_CLASS_NAMES.player1}" data-testid="${DUEL_TEST_IDS.player1}">
            <span class="${DUEL_CLASS_NAMES.playerLabel}" data-testid="${DUEL_TEST_IDS.player1Label}">${DUEL_PLAYER_LABELS.player1}</span>
            <strong class="${DUEL_CLASS_NAMES.playerScore}" data-testid="${DUEL_TEST_IDS.player1Score}">0</strong>
          </div>
          <div class="${DUEL_CLASS_NAMES.player} ${DUEL_CLASS_NAMES.player2}" data-testid="${DUEL_TEST_IDS.player2}">
            <span class="${DUEL_CLASS_NAMES.playerLabel}" data-testid="${DUEL_TEST_IDS.player2Label}">${DUEL_PLAYER_LABELS.player2}</span>
            <strong class="${DUEL_CLASS_NAMES.playerScore}" data-testid="${DUEL_TEST_IDS.player2Score}">0</strong>
          </div>
          <button class="button button--ghost ${DUEL_CLASS_NAMES.pause}" type="button" data-testid="${DUEL_TEST_IDS.pause}">暂停</button>
          <button class="button button--ghost ${DUEL_CLASS_NAMES.restart}" type="button" data-testid="${DUEL_TEST_IDS.restart}">重开</button>
        </div>
        <div class="snake-stage">
          <div class="snake-board" data-testid="snake-board"></div>
          <div class="snake-overlay" data-testid="overlay" role="group" aria-labelledby="snake-overlay-title">
            <div class="snake-overlay-card">
              <p class="panel-kicker" data-testid="overlay-kicker">LOADING</p>
              <h2 id="snake-overlay-title" data-testid="overlay-title">正在准备棋盘</h2>
              <p class="snake-overlay-body" data-testid="overlay-body">
                引擎加载中，马上开始。
              </p>
              <p class="snake-overlay-score" data-testid="overlay-score" hidden></p>
              <div class="snake-overlay-actions" data-testid="overlay-actions">
                <button class="button button--primary" type="button" data-action="primary" disabled>
                  开始游戏
                </button>
              </div>
              <div class="${DUEL_CLASS_NAMES.entry}">
                <button class="${DUEL_CLASS_NAMES.start}" type="button" data-testid="${DUEL_TEST_IDS.start}">${DUEL_ENTRY_LABEL}</button>
              </div>
            </div>
          </div>
          <div class="${DUEL_CLASS_NAMES.overlay}" data-testid="${DUEL_TEST_IDS.overlay}" role="group" aria-labelledby="duel-result-title" hidden>
            <div class="${DUEL_CLASS_NAMES.result}" data-testid="${DUEL_TEST_IDS.result}">
              <p class="panel-kicker">DUEL</p>
              <h2 id="duel-result-title" class="${DUEL_CLASS_NAMES.resultTitle}" data-testid="${DUEL_TEST_IDS.resultTitle}"></h2>
              <div class="${DUEL_CLASS_NAMES.actions}">
                <button class="${DUEL_CLASS_NAMES.playAgain}" type="button" data-testid="${DUEL_TEST_IDS.playAgain}">${DUEL_ACTION_LABELS.playAgain}</button>
                <button class="${DUEL_CLASS_NAMES.backToLobby}" type="button" data-testid="${DUEL_TEST_IDS.backToLobby}">${DUEL_ACTION_LABELS.backToLobby}</button>
              </div>
            </div>
          </div>
        </div>

        <div class="snake-touch" data-testid="dpad" role="group" aria-label="触屏方向键">
          <div class="snake-dpad">
            <span></span>
            <button type="button" class="snake-key" data-direction="up" aria-label="向上">↑</button>
            <span></span>
            <button type="button" class="snake-key" data-direction="left" aria-label="向左">←</button>
            <button type="button" class="snake-key snake-key--center"
              data-action="center" data-testid="dpad-center" aria-label="开始或暂停">●</button>
            <button type="button" class="snake-key" data-direction="right" aria-label="向右">→</button>
            <span></span>
            <button type="button" class="snake-key" data-direction="down" aria-label="向下">↓</button>
            <span></span>
          </div>
        </div>
      </div>

      <aside class="snake-panel" aria-label="操作与状态">
        <div class="panel-card">
          <p class="panel-kicker">CONTROLS</p>
          <h2>操作</h2>
          <dl class="control-list" data-testid="snake-controls">
            <div>
              <dt>${snakeKeycapsHtml(['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'])}<span class="key-divider">/</span>${snakeKeycapsHtml(['KeyW', 'KeyA', 'KeyS', 'KeyD'])}</dt>
              <dd>转向</dd>
            </div>
            <div><dt>${snakeKeycapsHtml(['Space'])} / ${snakeKeycapsHtml(['Enter'])}</dt><dd>开始 / 暂停</dd></div>
            <div><dt>${snakeKeycapsHtml(['KeyP'])} / ${snakeKeycapsHtml(['Escape'])}</dt><dd>暂停 / 继续</dd></div>
            <div><dt>${snakeKeycapsHtml(['KeyR'])}</dt><dd>重新开始</dd></div>
            <div><dt><span class="pointer-glyph" aria-hidden="true"></span> 触屏</dt><dd>滑动或方向键</dd></div>
          </dl>
        </div>

        <div class="panel-card snake-difficulty" aria-labelledby="snake-difficulty-title">
          <p class="panel-kicker">DIFFICULTY</p>
          <h2 id="snake-difficulty-title">难度</h2>
          <div class="snake-difficulty-selector" data-testid="difficulty-selector"
            role="group" aria-label="难度"></div>
        </div>

        <div class="panel-card">
          <p class="panel-kicker">STATUS</p>
          <h2>本局</h2>
          <p class="snake-row"><span>速度</span><strong data-testid="speed">1.00×</strong></p>
          <p class="snake-row"><span>模式</span><strong>经典 · 无尽</strong></p>
          <div class="panel-actions">
            <button class="button button--ghost" type="button" data-action="pause" disabled>暂停</button>
            <button class="button button--ghost" type="button" data-action="restart" disabled>重开</button>
          </div>
        </div>

        <p class="snake-hint">每吃到一个果实都会稍微加速。撞墙或撞到自己，本局结束。</p>
        <p class="sr-only" data-testid="announcer" aria-live="polite"></p>
      </aside>
    </div>
  </section>
`;

/** Fresh random seed for one ordinary round, normalized to the codec's uint32. */
function nextSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/** Resolve the four direction actions to a Snake turn, or null for buttons. */
function gamepadDirectionFor(action: GamepadAction): Direction | null {
  return action === 'up' ||
    action === 'down' ||
    action === 'left' ||
    action === 'right'
    ? action
    : null;
}

/** Render one selector button per difficulty tier, marking the active one. */
function difficultyButtonsHtml(active: ChallengeDifficulty): string {
  return DIFFICULTY_TIERS.map(
    (tier) => `<button class="button button--ghost snake-difficulty__button" type="button"
      data-difficulty="${tier}" data-testid="difficulty-${tier}"
      aria-pressed="${String(tier === active)}">${DIFFICULTY_LABELS[tier]}</button>`,
  ).join('');
}

/**
 * Seed that opens the mounted round.
 *
 * A challenge `start` wins over the debug `?seed=` value; inside the debug seam
 * an explicit seed pins the fruit sequence, and every other mount draws one
 * random uint32. A restart is a new round and draws its own seed instead of
 * reusing this one. The engine and the settlement link both use the current
 * round's seed, so the "发起挑战" link reopens the same fruit sequence instead
 * of an unrelated one.
 */
function openingSeed(start?: GameStart): number {
  if (start) {
    return start.seed >>> 0;
  }
  const debugSeed = debugSeedFromHash();
  if (debugSeed !== undefined) {
    return debugSeed >>> 0;
  }
  return nextSeed();
}

/** Seed that opens a duel round; a debug `?seed=` pins it deterministically. */
function openingDuelSeed(): number {
  const debugSeed = debugSeedFromHash();
  return debugSeed === undefined ? nextSeed() : debugSeed >>> 0;
}

/** Freeze a fresh duel snapshot so the debug seam cannot mutate live state. */
function freezeDuelSnapshot(snapshot: SnakeDuelSnapshot): SnakeDuelSnapshot {
  const freeze = (value: unknown): void => {
    if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
      return;
    }
    Object.freeze(value);
    for (const nested of Object.values(value as Record<string, unknown>)) {
      freeze(nested);
    }
  };
  freeze(snapshot);
  return snapshot;
}

export async function mountSnake(
  root: HTMLElement,
  services: GameServices,
  mountSignal: AbortSignal,
  start?: GameStart,
): Promise<GameHandle> {
  if (mountSignal.aborted) {
    throw abortError();
  }
  const runSaveMode = runSaveModeForStart(start);
  // A challenge / ghost start never touches `snake.run`. A normal or daily
  // start reads it with its expected mode/day; a mismatched envelope is
  // returned as null without being deleted, while a corrupt one self-heals.
  const savedRun =
    runSaveMode === null
      ? null
      : (readRunSave<SnakeRunState>(
          services.storage,
          SNAKE_RUN_SAVE_GAME_ID,
          parseSnakeRunState,
          { mode: runSaveMode, daily: start?.daily },
        )?.state ?? null);
  const restoredRun = savedRun === null ? null : restoreSnakeRunState(savedRun);
  // A challenge / daily start owns this round's tier; an ordinary entry reads
  // the locally remembered preference, falling back to normal when invalid.
  // A resumable round keeps the difficulty tier it was saved at.
  let currentDifficulty: ChallengeDifficulty = restoredRun
    ? restoredRun.difficulty
    : start
      ? parseDifficulty(
          'difficulty' in start.config ? start.config.difficulty : undefined,
        )
      : readDifficulty(services.storage, 'snake');
  root.innerHTML = VIEW_HTML;

  const gameRoot = query<HTMLElement>(root, '[data-testid="snake-game"]');
  const difficultySelector = query<HTMLElement>(
    root,
    '[data-testid="difficulty-selector"]',
  );
  difficultySelector.innerHTML = difficultyButtonsHtml(currentDifficulty);
  const difficultyButtons = queryAll<HTMLButtonElement>(
    difficultySelector,
    'button[data-difficulty]',
  );
  const boardElement = query<HTMLElement>(root, '[data-testid="snake-board"]');
  const overlay = query<HTMLElement>(root, '[data-testid="overlay"]');
  const overlayKicker = query<HTMLElement>(root, '[data-testid="overlay-kicker"]');
  const overlayTitle = query<HTMLElement>(root, '[data-testid="overlay-title"]');
  const overlayBody = query<HTMLElement>(root, '[data-testid="overlay-body"]');
  const overlayScore = query<HTMLElement>(root, '[data-testid="overlay-score"]');
  const overlayActions = query<HTMLElement>(root, '[data-testid="overlay-actions"]');
  const primaryButton = query<HTMLButtonElement>(
    root,
    '[data-testid="overlay"] [data-action="primary"]',
  );
  const centerDpadButton = query<HTMLButtonElement>(root, '[data-testid="dpad-center"]');
  const pauseButton = query<HTMLButtonElement>(root, '[data-action="pause"]');
  const restartButton = query<HTMLButtonElement>(root, '[data-action="restart"]');
  const scoreElement = query<HTMLElement>(root, '[data-testid="score"]');
  const bestElement = query<HTMLElement>(root, '[data-testid="best"]');
  const lengthElement = query<HTMLElement>(root, '[data-testid="length"]');
  const speedElement = query<HTMLElement>(root, '[data-testid="speed"]');
  const announcer = query<HTMLElement>(root, '[data-testid="announcer"]');
  const gamepadHintAnchor = query<HTMLElement>(root, '.snake-panel > .snake-hint');
  const duelStartButton = query<HTMLButtonElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.start}"]`,
  );
  const duelHud = query<HTMLElement>(root, `[data-testid="${DUEL_TEST_IDS.hud}"]`);
  const duelPlayer1Score = query<HTMLElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.player1Score}"]`,
  );
  const duelPlayer2Score = query<HTMLElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.player2Score}"]`,
  );
  const duelPauseButton = query<HTMLButtonElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.pause}"]`,
  );
  const duelRestartButton = query<HTMLButtonElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.restart}"]`,
  );
  const duelOverlay = query<HTMLElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
  );
  const duelResultTitle = query<HTMLElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.resultTitle}"]`,
  );
  const duelPlayAgainButton = query<HTMLButtonElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.playAgain}"]`,
  );
  const duelBackToLobbyButton = query<HTMLButtonElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.backToLobby}"]`,
  );

  // Seed of the round currently on screen: the mount seed until the player
  // restarts, then the fresh seed drawn for each restarted round. The engine
  // is built (and restarted) from this value and the settlement link reads it
  // live, so both always describe the round the player is looking at. A debug
  // `food` option still pins the opening fruit on every reset.
  let roundSeed = openingSeed(start);
  /**
   * Boot a fresh ready engine. The visible ready screen (HUD, status and debug
   * seam) stays a fresh round even while a saved round waits behind the resume
   * prompt; the saved engine is swapped in only when the player continues.
   */
  const buildEngine = (): SnakeEngine => {
    const rng = createSeededRng(roundSeed);
    const config = snakeConfigForDifficulty(currentDifficulty);
    const initialFood = debugFoodFromHash();
    if (!initialFood) {
      return new SnakeEngine({ ...config, rng });
    }
    try {
      return new SnakeEngine({ ...config, rng, initialFood });
    } catch {
      // A debug-only food that overlaps the starting snake is ignored.
      return new SnakeEngine({ ...config, rng });
    }
  };
  let engine = buildEngine();
  /**
   * Duel (two-player) state. While a duel is active the single-player engine,
   * its scene and every persistence or best-score path stay untouched.
   */
  let duelActive = false;
  let duel: SnakeDuel | null = null;
  let duelScene: SnakeDuelScene | null = null;
  let duelPaused = false;
  /**
   * Validated saved round waiting behind the ready prompt. It stays untouched
   * byte-for-byte until the player chooses to continue or start over.
   */
  let pendingResume = restoredRun;
  const fixedTickCount = debugTicksFromHash();
  /** Friend's card from the link that opened this round, if any. */
  const friendCard = start?.challenge?.card ?? null;
  /**
   * Daily date key of the round opened from a daily link, if any. It is read
   * once at mount and reused by every settlement of this mounted game, so a
   * restart still belongs to the same day and the daily store's
   * first-write-wins rule keeps that day's first result.
   */
  const dailyDate = start?.daily;

  let best = readBestScore(services.storage, 'snake', currentDifficulty);
  let runStartBest = best;
  /**
   * Whether this run's current score set a new record by strictly exceeding
   * every record in memory or storage when it was reached. A score that merely
   * ties a record another tab raised mid-run is not a new record; the flag is
   * cleared at each run start, on a tier switch, and whenever a sync finds the
   * stored record above the current score, or equal to it unless this run's own
   * successful write set that stored value.
   */
  let runRaisedBest = false;
  /**
   * Highest score this run successfully persisted. A stored record equal to the
   * current score is this run's own write only when it matches this value; an
   * equal value after a failed write is another tab's tie.
   */
  let runRecordedBest = 0;
  /**
   * Identity of the round currently on screen. Every start, restart and tier
   * switch starts a new round, so a write requested by a previous round can
   * only reconcile its stored score and never mark the new round as a record.
   */
  let roundId = 0;
  /**
   * Difficulty/score pairs with an asynchronous best-score write in flight,
   * mapped to the rounds that requested or coalesced into that write. Repeated
   * syncs (duplicate step callbacks, terminal syncs, re-renders) must not queue
   * the same write twice before the first request resolves, but a later round
   * that reaches the same score still owns the write's outcome for its own
   * new-record claim.
   */
  const pendingBestWrites = new Map<string, Set<number>>();
  let lastStatus: SnakeStatus | null = null;
  let destroyed = false;
  /** Shared gamepad subscription cleanup and the single connection hint node. */
  let gamepadUnsubscribe: (() => void) | null = null;
  let gamepadHintElement: HTMLElement | null = null;

  const controller = new AbortController();
  const listenerSignal = controller.signal;
  mountSignal.addEventListener('abort', () => controller.abort(), { once: true });
  let pausedByVisibility = false;
  /**
   * The terminal overlay's settlement actions, created once per finished round.
   *
   * The time label is sampled on the first sync that observes a terminal status
   * and the actions are reused for every later sync of the same round, so a
   * repeated step/visibility callback can neither refresh the label nor append
   * a second button or challenge link. Starting a new round removes them; the
   * next finish builds a fresh summary.
   */
  let saveAction: ReportSaveAction | null = null;
  let challengeSettlement: ChallengeSettlement | null = null;
  let achievementSettlement: HTMLElement | null = null;
  /**
   * Set once a debug fixed-tick count is requested. It keeps focus / visibility
   * events from waking the loop or pausing the engine before the deterministic
   * screenshot state has been advanced and frozen.
   */
  let debugTicksPaused = false;
  /** Secondary "重新开始" action shown only beside a resumable round. */
  let discardButton: HTMLButtonElement | null = null;

  /**
   * Write the current normal/daily round to `snake.run`, or clear it once the
   * round settles.
   *
   * Challenge and ghost rounds (`runSaveMode === null`) never read, write or
   * clear the key. A round waiting behind the ready resume prompt is left
   * byte-for-byte untouched until the player continues or discards it.
   */
  function persistRunSave(): void {
    if (
      destroyed ||
      duelActive ||
      pendingResume !== null ||
      runSaveMode === null
    ) {
      return;
    }
    const status = engine.currentStatus;
    if (status === 'gameover' || status === 'won') {
      clearRunSave(services.storage, SNAKE_RUN_SAVE_GAME_ID);
      return;
    }
    if (status !== 'running' && status !== 'paused') {
      return;
    }
    try {
      const state = captureSnakeRunState(
        engine,
        { readTiming: () => scene?.readTiming() ?? { accumulator: 0 } },
        currentDifficulty,
        roundSeed >>> 0,
      );
      writeRunSave(services.storage, SNAKE_RUN_SAVE_GAME_ID, {
        mode: runSaveMode,
        ...(runSaveMode === 'daily' && dailyDate !== undefined
          ? { daily: dailyDate }
          : {}),
        savedAt: Date.now(),
        state,
      });
    } catch {
      // Storage and snapshot failures are best-effort; the round keeps playing.
    }
  }

  /** Show the ready overlay's resume and discard controls. */
  function showResumeControls(): void {
    primaryButton.dataset.testid = 'run-resume';
    overlayActions.classList.add('snake-overlay-actions--resume');
    if (discardButton === null) {
      discardButton = document.createElement('button');
      discardButton.type = 'button';
      discardButton.className = 'button button--ghost';
      discardButton.dataset.testid = 'run-discard';
      discardButton.textContent = '重新开始';
      discardButton.addEventListener('click', restartRun, {
        signal: listenerSignal,
      });
    }
    if (discardButton.parentElement !== overlayActions) {
      overlayActions.append(discardButton);
    }
  }

  /** Restore the single-primary ready overlay when no resume is offered. */
  function hideResumeControls(): void {
    delete primaryButton.dataset.testid;
    overlayActions.classList.remove('snake-overlay-actions--resume');
    discardButton?.remove();
  }

  /** Continue the saved round behind the resume prompt. */
  function resumeRun(): void {
    const restored = pendingResume;
    if (restored === null) {
      return;
    }
    blurActiveElement();
    pendingResume = null;
    engine = restored.engine;
    roundSeed = restored.roundSeed;
    currentDifficulty = restored.difficulty;
    roundId += 1;
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
    // Swap the scene to the restored engine through the scene's public
    // constructor instead of reaching into it: the previous ready scene is
    // torn down and the new one attaches to the same canvas runtime, whose
    // callbacks forward frames and input through the view's current scene.
    const previousScene = scene;
    const nextScene = createScene(engine);
    scene = nextScene;
    previousScene?.destroy();
    try {
      nextScene.restoreTiming(restored.timing);
    } catch {
      // The timing was validated on load; keep the round playable anyway.
    }
    services.audio.unlock();
    services.audio.play('start');
    armDebugFixedTicks();
    // Restoring a running save continues play; a saved paused round keeps the
    // regular paused announcement from the status transition below.
    sync(undefined, engine.currentStatus === 'running' ? 'resume' : undefined);
  }

  /**
   * Read one achievement snapshot for the settlement feedback.
   *
   * A `failed` snapshot means the backing store could not be read, so the view
   * treats the progress as unavailable and hides the feedback instead of
   * reporting a misleading empty progress. An unexpected throw is treated the
   * same way so a broken read can never break the settlement.
   */
  function readSettlementProgress(): AchievementProgress | null {
    try {
      const snapshot = readAchievementProgressSnapshot(services.storage);
      return snapshot.status === 'failed' ? null : snapshot.progress;
    } catch {
      return null;
    }
  }

  /**
   * Create the terminal overlay's settlement actions and append this round's
   * one report-history record. The settlement time is sampled here, on the
   * first sync that observes a terminal status, and reused for the card label,
   * the stored `at` and the challenge link, so later syncs of the same round
   * cannot append a second record or action.
   *
   * The achievement feedback snapshots the progress before the settlement
   * writes, replays those writes, then snapshots the progress afterwards, so
   * the block shows exactly the badges this round unlocked. Building the block
   * and reading its snapshots stay isolated from the save, challenge and
   * best-score paths.
   *
   * The challenge link is encoded from this round's own card plus the current
   * round's seed and start configuration, so a later round never keeps the
   * previous one's link; a friend's card, when the round came from a challenge
   * link, adds the comparison block.
   */
  function ensureSettlementActions(state: SnakeSnapshot): void {
    if (saveAction !== null) {
      return;
    }
    const settledAt = new Date();
    const summary = toReportSummary(
      'snake',
      state,
      formatReportTimeLabel(settledAt),
    );
    const achievementBefore = readSettlementProgress();
    saveAction = createReportSaveAction(summary, { announcer });
    // Record the history before building the optional challenge action, so a
    // link problem can never lose the finished run's report record.
    recordReportCard(summary, services.storage, settledAt.getTime());
    // A daily round also freezes this settlement as the day's check-in. The
    // first write for a date wins, so a restart or a repeated terminal sync
    // can never replace it; an ordinary or challenge round writes nothing here.
    if (dailyDate !== undefined) {
      recordDaily(dailyDate, 'snake', summary, services.storage);
    }
    const achievementAfter = readSettlementProgress();
    overlayActions.classList.add('snake-overlay-actions--split');
    overlayActions.append(saveAction.element);
    challengeSettlement = createChallengeSettlement({
      gameId: 'snake',
      seed: roundSeed,
      config: { difficulty: currentDifficulty },
      card: summary,
      friendCard,
    });
    overlayActions.append(challengeSettlement.element);
    if (achievementBefore !== null && achievementAfter !== null) {
      try {
        // A settlement records at least one play, so an empty after snapshot
        // means the read/write did not round-trip; hide it rather than showing
        // `下一枚` for a settlement that was not recorded.
        if (hasRecordedAchievementProgress(achievementAfter)) {
          const feedback = createAchievementSettlement(
            achievementBefore,
            achievementAfter,
          );
          overlayActions.append(feedback);
          achievementSettlement = feedback;
        }
      } catch {
        achievementSettlement = null;
      }
    }
  }

  /** Remove the finished round's actions when the round leaves the terminal state. */
  function clearSettlementActions(): void {
    if (
      saveAction === null &&
      challengeSettlement === null &&
      achievementSettlement === null
    ) {
      return;
    }
    saveAction?.element.remove();
    saveAction = null;
    challengeSettlement?.element.remove();
    challengeSettlement = null;
    achievementSettlement?.remove();
    achievementSettlement = null;
    overlayActions.classList.remove('snake-overlay-actions--split');
  }

  /** Mark the current difficulty button pressed, and only that button. */
  function syncDifficultySelector(): void {
    for (const button of difficultyButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.difficulty === currentDifficulty),
      );
    }
  }

  /**
   * Switch difficulty tier: remember the player's explicit choice, reset the
   * engine to the new tier's initial ready state and sync the selector.
   *
   * An explicit selector click always writes the local preference, including
   * inside a challenge or daily round. Merely entering, playing or finishing a
   * `start` round never writes it; `start.config.difficulty` only seeds that
   * round's initial tier.
   */
  function applyDifficulty(next: ChallengeDifficulty): void {
    if (duelActive || next === currentDifficulty) {
      return;
    }
    currentDifficulty = next;
    writeDifficulty(services.storage, 'snake', next);
    best = readBestScore(services.storage, 'snake', next);
    runRaisedBest = false;
    runRecordedBest = 0;
    roundId += 1;
    clearSettlementActions();
    pendingResume = null;
    if (runSaveMode !== null) {
      clearRunSave(services.storage, SNAKE_RUN_SAVE_GAME_ID);
    }
    roundSeed = nextSeed();
    engine.setConfig(snakeConfigForDifficulty(next), roundSeed);
    scene?.resetRunState();
    syncDifficultySelector();
    sync();
  }

  /**
   * Persist one new in-memory maximum through the Web Locks writer.
   *
   * The HUD already follows the in-memory maximum when the request is made;
   * `applyBestWriteResult` reconciles it with the stored value when the request
   * settles. Web Locks serialise the read-modify-write with other tabs, and
   * when the API is unavailable or the request fails the writer still runs its
   * lock-free fallback and records the degradation through the shared status
   * interface.
   */
  function persistBestScore(
    difficulty: ChallengeDifficulty,
    round: number,
    score: number,
  ): void {
    const pendingKey = `${difficulty}:${score}`;
    const pendingRounds = pendingBestWrites.get(pendingKey);
    if (pendingRounds) {
      // A new round reaching the same score reuses the in-flight write and
      // shares ownership of its result.
      pendingRounds.add(round);
      return;
    }
    const rounds = new Set<number>([round]);
    pendingBestWrites.set(pendingKey, rounds);
    void recordBestScore(services.storage, 'snake', difficulty, score).then(
      (recorded) => {
        pendingBestWrites.delete(pendingKey);
        applyBestWriteResult(
          difficulty,
          round,
          score,
          recorded,
          rounds.has(roundId),
        );
      },
      () => {
        pendingBestWrites.delete(pendingKey);
        applyBestWriteResult(
          difficulty,
          round,
          score,
          false,
          rounds.has(roundId),
        );
      },
    );
  }

  /**
   * Reconcile one settled asynchronous best-score write with what is on screen.
   *
   * The stored value is authoritative: a higher stored record (for example one
   * another tab wrote before this request held the lock) wins and drops the
   * new-record claim, while an equal stored record is this run's own write only
   * when the locked writer verified it. A rejected write whose stored value
   * stayed below the score still keeps the in-memory new-record display when
   * storage is unavailable, matching the previous synchronous behaviour.
   *
   * Callbacks are discarded once the view is destroyed or after the player
   * switched to another difficulty. A write from an earlier round (restart or
   * tier switch) still persists its tier, but it may only raise the currently
   * displayed record, never mark the new round as a new record — unless the
   * current round reached the same score and coalesced into that in-flight
   * write, in which case the write's success or failure belongs to it as well.
   */
  function applyBestWriteResult(
    difficulty: ChallengeDifficulty,
    round: number,
    score: number,
    recorded: boolean,
    claimedByCurrentRound: boolean,
  ): void {
    if (destroyed || duelActive || difficulty !== currentDifficulty) {
      return;
    }
    const state = engine.state;
    const stateScore = state.score;
    const persistedBest = readBestScore(services.storage, 'snake', difficulty);
    const roundOwnsWrite = round === roundId || claimedByCurrentRound;
    if (recorded && roundOwnsWrite) {
      runRecordedBest = Math.max(runRecordedBest, score);
    }
    best = Math.max(best, persistedBest, stateScore);
    // A settled request deletes its pending key before reconciling, so an
    // entry here is a *different* in-flight write for the current score.
    const writePending = pendingBestWrites.has(
      `${difficulty}:${stateScore}`,
    );
    if (persistedBest > stateScore) {
      runRaisedBest = false;
    } else if (persistedBest === stateScore) {
      if (runRecordedBest === stateScore) {
        runRaisedBest = true;
      } else if (!writePending) {
        // Another tab holds exactly the current score; a lower write from
        // this run having succeeded earlier does not make it a new record.
        runRaisedBest = false;
      }
    } else if (
      (roundOwnsWrite && (recorded || score === stateScore)) ||
      writePending
    ) {
      // Storage stayed below the current score: the in-memory record keeps
      // displaying as new when its own write failed; a later write still in
      // flight decides for itself. A stale lower write from an earlier round
      // may not revive the current round's claim otherwise.
      runRaisedBest = true;
    }
    render(state);
  }

  function sync(result?: StepResult, announcement?: AnnouncerEvent): void {
    if (destroyed || duelActive) {
      return;
    }
    const state = engine.state;

    // Reconcile with storage on every sync, not only when the score grows:
    // another tab can raise this tier's record after this run already wrote its
    // own best, and the HUD / settlement must then follow the stored value
    // instead of keeping a stale in-memory best and new-record flag.
    const storedBest = readBestScore(
      services.storage,
      'snake',
      currentDifficulty,
    );
    const standingBest = Math.max(best, storedBest);
    if (state.score > standingBest) {
      // The HUD, settlement copy and new-record check always follow the
      // in-memory best immediately, even when storage is unavailable (private
      // mode, quota). Persistence is attempted once per new in-memory maximum,
      // not on every sync; the asynchronous writer re-reads under the shared
      // lock before writing, so a score that only ties an externally raised
      // record is left unwritten and its new-record claim is cleared when the
      // request settles.
      best = state.score;
      runRaisedBest = true;
      persistBestScore(currentDifficulty, roundId, state.score);
    } else {
      best = standingBest;
      // Keep the flag when storage merely equals the score this run wrote
      // itself, or while this run's write for that score is still in flight
      // (the settled write decides whether the equal value is its own or
      // another tab's tie). A higher stored record, or an equal one after this
      // run's write failed, belongs to another tab and is only a tie.
      const writePending = pendingBestWrites.has(
        `${currentDifficulty}:${state.score}`,
      );
      if (
        storedBest > state.score ||
        (storedBest === state.score &&
          runRecordedBest !== state.score &&
          !writePending)
      ) {
        runRaisedBest = false;
      }
    }

    render(state, result, announcement);
    persistRunSave();
  }

  function render(
    state: SnakeSnapshot,
    result?: StepResult,
    announcement?: AnnouncerEvent,
  ): void {
    const hasResumePrompt = pendingResume !== null;
    const renderedStatus: SnakeStatus = hasResumePrompt ? 'ready' : state.status;
    gameRoot.dataset.status = renderedStatus;
    setText(scoreElement, String(state.score));
    setText(bestElement, String(best));
    setText(lengthElement, String(state.snake.length));
    setText(speedElement, `${(state.baseStepMs / state.stepMs).toFixed(2)}×`);

    const settled =
      renderedStatus === 'ready' ||
      renderedStatus === 'gameover' ||
      renderedStatus === 'won';
    primaryButton.disabled = false;
    restartButton.disabled = renderedStatus === 'ready';
    pauseButton.disabled = settled;
    centerDpadButton.setAttribute(
      'aria-label',
      hasResumePrompt
        ? '继续上一局'
        : renderedStatus === 'ready'
          ? '开始游戏'
          : renderedStatus === 'running'
            ? '暂停'
            : renderedStatus === 'paused'
              ? '继续'
              : '再来一局',
    );
    pauseButton.textContent = renderedStatus === 'paused' ? '继续' : '暂停';
    if (hasResumePrompt) {
      showResumeControls();
    } else {
      hideResumeControls();
    }

    if (renderedStatus !== lastStatus && renderedStatus === 'running') {
      // The overlay and its actions are hidden while running, so a focused
      // overlay control must not stay focused (Space/Enter would then be
      // treated as native activation on an invisible button). Blur before the
      // overlay becomes hidden so the element is still focusable.
      if (overlay.contains(document.activeElement)) {
        blurActiveElement();
      }
    }
    overlay.hidden = renderedStatus === 'running';
    if (renderedStatus !== 'running') {
      const isNewRecord =
        state.score > runStartBest &&
        state.score > 0 &&
        runRaisedBest;
      switch (renderedStatus) {
        case 'ready':
          setText(overlayKicker, 'READY');
          setText(overlayTitle, '吃掉果实，别撞墙');
          setText(overlayBody, '方向键 / WASD 控制方向；空格开始。');
          overlayScore.hidden = true;
          primaryButton.textContent = hasResumePrompt ? '继续上一局' : '开始游戏';
          break;
        case 'paused':
          setText(overlayKicker, 'PAUSED');
          setText(overlayTitle, '已暂停');
          setText(overlayBody, '按空格、P 或点击按钮继续。');
          overlayScore.hidden = true;
          primaryButton.textContent = '继续游戏';
          break;
        case 'gameover':
          setText(overlayKicker, 'GAME OVER');
          setText(overlayTitle, isNewRecord ? '新纪录！' : '撞上了');
          setText(
            overlayBody,
            isNewRecord ? '这局刷新了你的最高分。' : '再来一局，冲一次最高分。',
          );
          setText(overlayScore, `本局 ${state.score} 分 · 最高 ${best} 分`);
          overlayScore.hidden = false;
          primaryButton.textContent = '再来一局';
          break;
        case 'won':
          setText(overlayKicker, 'PERFECT');
          setText(overlayTitle, '全盘制胜');
          setText(overlayBody, '棋盘被填满了，真正的贪食蛇大师。');
          setText(overlayScore, `本局 ${state.score} 分 · 最高 ${best} 分`);
          overlayScore.hidden = false;
          primaryButton.textContent = '再来一局';
          break;
      }
    }

    if (renderedStatus === 'gameover' || renderedStatus === 'won') {
      ensureSettlementActions(state);
    } else {
      clearSettlementActions();
    }

    if (renderedStatus !== lastStatus) {
      if (renderedStatus !== 'running') {
        // Every visible overlay state has one primary action: start / resume,
        // continue, or replay. Move focus there only on the transition so a
        // later sync (for example an async best-score write settling) never
        // pulls focus off the settlement actions.
        primaryButton.focus({ preventScroll: true });
      }
      if (renderedStatus === 'paused') {
        announceEvent('pause');
      } else if (renderedStatus === 'gameover') {
        announceEvent('end');
      } else if (renderedStatus === 'won') {
        announceEvent('win');
      } else if (announcement !== undefined) {
        // Running transitions come from an explicit action path: start,
        // resume, restart or restoring a saved running round. Inferring the
        // event from the previous status mislabels paused -> restart.
        announceEvent(announcement);
      }
      lastStatus = renderedStatus;
    }

    if (result === 'ate') {
      services.audio.play('blip');
    } else if (result === 'died') {
      services.audio.play('reset');
    } else if (result === 'won') {
      services.audio.play('start');
    }
  }

  /** Announce one shared screen-reader event through the Snake announcer. */
  function announceEvent(event: AnnouncerEvent): void {
    setText(announcer, announcerMessageFor('snake', event));
  }

  function beginRun(
    turn?: Direction,
    announcement: AnnouncerEvent = 'start',
  ): void {
    blurActiveElement();
    scene?.resetRunState();
    engine.start();
    roundId += 1;
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
    if (turn) {
      engine.turn(turn);
    }
    services.audio.unlock();
    services.audio.play('start');
    armDebugFixedTicks();
    sync(undefined, announcement);
  }

  /**
   * Arm the debug fixed-tick seam on the current scene. A `?debug=1&ticks=N`
   * round freezes after N ticks; both the fresh-start path and the resume path
   * use this so the seam behaves the same for a continued round.
   */
  function armDebugFixedTicks(): void {
    if (fixedTickCount !== undefined) {
      debugTicksPaused = true;
      // The loop may be paused after a visibility change; resume it so the next
      // frame can advance the fixed ticks.
      runtime?.resume();
      scene?.requestFixedTicks(fixedTickCount);
    }
  }

  function startRun(): void {
    beginRun();
  }

  function restartRun(): void {
    if (duelActive) {
      return;
    }
    // Clear before restarting so even a round that ends immediately gets a
    // fresh settlement instead of keeping the previous run's link.
    clearSettlementActions();
    pendingResume = null;
    if (runSaveMode !== null) {
      clearRunSave(services.storage, SNAKE_RUN_SAVE_GAME_ID);
    }
    // Every restart is a new round: draw a fresh uint32 seed and rebuild the
    // engine RNG from it, so the settlement link reproduces the fruit sequence
    // this restart actually deals instead of continuing the previous RNG.
    roundSeed = nextSeed();
    engine.restart(roundSeed);
    beginRun(undefined, 'restart');
  }

  function primaryAction(): void {
    if (duelActive) {
      return;
    }
    if (pendingResume !== null) {
      resumeRun();
      return;
    }
    switch (engine.currentStatus) {
      case 'ready':
        startRun();
        break;
      case 'paused':
        engine.resume();
        services.audio.unlock();
        sync(undefined, 'resume');
        break;
      case 'running':
        pauseGame();
        break;
      case 'gameover':
      case 'won':
        restartRun();
        break;
    }
  }

  function pauseGame(): void {
    blurActiveElement();
    engine.pause();
    services.audio.play('blip');
    sync();
  }

  function pauseToggle(): void {
    if (duelActive || pendingResume !== null) {
      return;
    }
    blurActiveElement();
    if (engine.currentStatus === 'running') {
      pauseGame();
    } else if (engine.currentStatus === 'paused') {
      engine.resume();
      sync(undefined, 'resume');
    }
  }

  function handleDirection(direction: Direction): void {
    if (duelActive || pendingResume !== null) {
      return;
    }
    if (engine.currentStatus === 'ready') {
      // The starting snake points right and its body is to the left, so a
      // 180-degree first turn is impossible; do not start just to ignore it.
      if (direction === oppositeDirection(engine.state.direction)) {
        return;
      }
      beginRun(direction);
      return;
    }
    if (engine.currentStatus === 'running') {
      if (engine.turn(direction)) {
        persistRunSave();
      }
    }
  }

  /** Connected controller indices in the order the shared runtime reports. */
  function connectedGamepads(): readonly number[] {
    if (services.gamepad === undefined) {
      return [];
    }
    try {
      return services.gamepad.connectedIndices();
    } catch {
      return [];
    }
  }

  /** Keep exactly one connection hint while any controller is connected. */
  function syncGamepadHint(): void {
    if (connectedGamepads().length === 0) {
      gamepadHintElement?.remove();
      gamepadHintElement = null;
      return;
    }
    if (gamepadHintElement !== null) {
      return;
    }
    const copy = gamepadHintFor('snake');
    if (copy === null) {
      return;
    }
    const hint = document.createElement('p');
    hint.className = 'snake-hint';
    hint.dataset.testid = 'gamepad-hint';
    hint.textContent = copy;
    gamepadHintAnchor.before(hint);
    gamepadHintElement = hint;
  }

  /**
   * Apply one one-shot gamepad action from the controller that owns it.
   * Single-player consumes only the first connected controller; the duel maps
   * the first two to player 1 and player 2 while pause / restart stay shared.
   */
  function handleGamepadAction(index: number, action: GamepadAction): void {
    const connected = connectedGamepads();
    if (!connected.includes(index)) {
      return;
    }
    const direction = gamepadDirectionFor(action);
    if (duelActive) {
      if (direction !== null) {
        const seat = connected.indexOf(index);
        if (
          seat <= 1 &&
          duel !== null &&
          !duelPaused &&
          duel.currentStatus === 'running'
        ) {
          duel.turn(seat === 0 ? 'player1' : 'player2', direction);
        }
        return;
      }
      if (action === 'pause') {
        toggleDuelPause();
      } else if (action === 'restart') {
        restartDuel();
      }
      // `primary` has no duel keyboard equivalent: Space / Enter are unmapped.
      return;
    }
    if (connected[0] !== index) {
      return;
    }
    if (direction !== null) {
      handleDirection(direction);
      return;
    }
    switch (action) {
      case 'primary':
        primaryAction();
        break;
      case 'restart':
        restartRun();
        break;
      case 'pause':
        pauseToggle();
        break;
      default:
        break;
    }
  }

  const onGamepadEvent = (event: GamepadEvent): void => {
    if (destroyed) {
      return;
    }
    if (event.type === 'connection') {
      syncGamepadHint();
      return;
    }
    // The runtime emits `tap` once per press edge next to `press`; one-shot
    // actions listen to `tap` so a held button never repeats and release does
    // not trigger anything.
    if (event.phase !== 'tap') {
      return;
    }
    handleGamepadAction(event.index, event.action);
  };

  const [{ createCanvas2D }, { SnakeScene: SnakeSceneClass }] = await Promise.all([
    import('../../engine/canvas2d'),
    import('./scene'),
  ]);
  if (mountSignal.aborted) {
    throw abortError();
  }

  let resolveReady: (() => void) | null = null;
  let readyTimer = 0;
  let ready: Promise<void> | null = null;
  let scene: SnakeScene | null = null;
  let runtime: Canvas2DRuntime | null = null;
  const sceneCallbacks: SnakeSceneCallbacks = {
    onStep(result) {
      sync(result);
    },
    onDirection: handleDirection,
    onPrimaryAction: primaryAction,
    onPauseToggle: pauseToggle,
    onRestart: restartRun,
    onReady() {
      window.clearTimeout(readyTimer);
      resolveReady?.();
    },
    onFixedTicks(ticks) {
      sync();
      // The capture script waits for this marker, so it can never snapshot
      // a half-advanced fixed-tick sequence.
      gameRoot.dataset.debugTicks = String(ticks);
    },
  };
  /** Build a scene for one engine and attach it to the live runtime, if any. */
  const createScene = (target: SnakeEngine): SnakeScene => {
    const next = new SnakeSceneClass(
      target,
      sceneCallbacks,
      services.reduceMotion,
    );
    if (runtime !== null) {
      next.attach(runtime);
    }
    return next;
  };
  try {
    // Start the boot timeout only after the chunks have arrived: a slow network
    // must not reject a promise that has no handler yet.
    ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      readyTimer = window.setTimeout(() => {
        reject(new Error('The Snake 2D runtime did not become ready in time.'));
      }, READY_TIMEOUT_MS);
    });
    void ready.catch(() => {});
    const readyPromise = ready;

    scene = new SnakeSceneClass(
      engine,
      sceneCallbacks,
      services.reduceMotion,
    );

    // The runtime's initial onResize fires synchronously inside the
    // constructor, so the scene exists (with its size) before the first frame.
    runtime = createCanvas2D({
      parent: boardElement,
      ariaLabel: '贪食蛇棋盘',
      onUpdate: (time, delta) => {
        if (duelActive) {
          duelScene?.update(time, delta);
        } else {
          scene?.update(time, delta);
        }
      },
      onResize: (size) => {
        scene?.resize(size);
        if (duelActive) {
          duelScene?.resize(size);
        }
      },
      onKeyDown: (event) => {
        if (duelActive) {
          duelScene?.keyDown(event);
        } else {
          scene?.keyDown(event);
        }
      },
      onKeyUp: (event) => {
        if (duelActive) {
          duelScene?.keyUp(event);
        } else {
          scene?.keyUp(event);
        }
      },
      onPointerDown: (point, event) => {
        if (!duelActive) {
          scene?.pointerDown(point, event);
        }
      },
      onPointerMove: (point, event) => {
        if (!duelActive) {
          scene?.pointerMove(point, event);
        }
      },
      onPointerUp: (point, event) => {
        if (!duelActive) {
          scene?.pointerUp(point, event);
        }
      },
      onPointerLeave: (point, event) => {
        if (!duelActive) {
          scene?.pointerLeave(point, event);
        }
      },
      onReady: () => scene?.notifyReady(),
    });
    scene.attach(runtime);

    await waitForReady(readyPromise, mountSignal);
    if (mountSignal.aborted) {
      throw abortError();
    }
  } catch (error) {
    window.clearTimeout(readyTimer);
    scene?.destroy();
    runtime?.destroy();
    throw error;
  }

  if (!scene || !runtime) {
    window.clearTimeout(readyTimer);
    scene?.destroy();
    runtime?.destroy();
    throw new Error('The Snake 2D runtime failed to initialize.');
  }
  const activeRuntime = runtime;

  /** Read-only duel snapshot for the debug seam; null outside a duel. */
  function readDuelSnapshot(): SnakeDuelSnapshot | null {
    if (!duelActive || duelScene === null) {
      return null;
    }
    const snapshot = duelScene.snapshot();
    return snapshot === null ? null : freezeDuelSnapshot(snapshot);
  }

  /** Repaint the duel HUD, stage status and settlement layer from the rules. */
  function renderDuel(): void {
    if (duel === null) {
      return;
    }
    const state = duel.snapshot();
    const finished = state.status === 'over';
    gameRoot.dataset.status = finished
      ? 'gameover'
      : duelPaused
        ? 'paused'
        : state.status;
    setText(duelPlayer1Score, String(state.player1.score));
    setText(duelPlayer2Score, String(state.player2.score));
    duelPauseButton.textContent = duelPaused ? '继续' : '暂停';
    duelPauseButton.disabled = finished;
    duelRestartButton.disabled = false;
    overlay.hidden = true;
    duelHud.hidden = false;
    duelOverlay.hidden = !finished;
    if (finished) {
      setText(duelResultTitle, duelResultLabel(state.winner) ?? '');
    }
  }

  /** Pause or resume the running duel from its button or P / Escape. */
  function toggleDuelPause(): void {
    if (!duelActive || duel === null || duelScene === null) {
      return;
    }
    const scenePaused = duelScene.paused;
    if (duel.currentStatus !== 'running' && !scenePaused) {
      return;
    }
    blurActiveElement();
    duelScene.setPaused(!scenePaused);
    duelPaused = duelScene.paused;
    renderDuel();
  }

  /** Restart the duel from its opening with a fresh round seed. */
  function restartDuel(): void {
    if (duel === null || duelScene === null) {
      return;
    }
    blurActiveElement();
    duel.reset(nextSeed());
    duel.start();
    duelScene.resetRunState();
    duelPaused = false;
    renderDuel();
  }

  const duelCallbacks: SnakeDuelSceneCallbacks = {
    onStep() {
      renderDuel();
    },
    onDirection() {
      // The duel scene already queued the mapped turn on its own rules instance.
    },
    onPauseToggle() {
      duelPaused = duelScene?.paused ?? false;
      renderDuel();
    },
    onRestart() {
      restartDuel();
    },
  };

  /** Enter the two-player duel from the ready layer, without touching storage. */
  function startDuel(): void {
    if (duelActive || destroyed) {
      return;
    }
    blurActiveElement();
    duelActive = true;
    duel = new SnakeDuel({ seed: openingDuelSeed() });
    duelScene = new SnakeDuelScene(
      duel,
      duelCallbacks,
      services.reduceMotion,
    );
    duelScene.attach(activeRuntime);
    duel.start();
    duelPaused = false;
    clearSettlementActions();
    hideResumeControls();
    primaryButton.disabled = true;
    pauseButton.disabled = true;
    restartButton.disabled = true;
    centerDpadButton.disabled = true;
    for (const difficultyButton of difficultyButtons) {
      difficultyButton.disabled = true;
    }
    renderDuel();
  }

  function returnToLobby(): void {
    window.location.hash = '#/';
  }

  duelStartButton.addEventListener('click', startDuel, { signal: listenerSignal });
  duelPauseButton.addEventListener('click', toggleDuelPause, {
    signal: listenerSignal,
  });
  duelRestartButton.addEventListener('click', restartDuel, {
    signal: listenerSignal,
  });
  duelPlayAgainButton.addEventListener('click', restartDuel, {
    signal: listenerSignal,
  });
  duelBackToLobbyButton.addEventListener('click', returnToLobby, {
    signal: listenerSignal,
  });

  primaryButton.addEventListener('click', primaryAction, { signal: listenerSignal });
  pauseButton.addEventListener('click', pauseToggle, { signal: listenerSignal });
  restartButton.addEventListener('click', restartRun, { signal: listenerSignal });

  for (const difficultyButton of difficultyButtons) {
    const activate = (): void => {
      applyDifficulty(parseDifficulty(difficultyButton.dataset.difficulty));
    };
    // Native buttons keep Enter / Space activation; the view never intercepts
    // those keys, so keyboard and assistive activation follow the same click.
    difficultyButton.addEventListener('click', activate, {
      signal: listenerSignal,
    });
  }

  for (const button of queryAll<HTMLButtonElement>(root, '[data-direction]')) {
    button.addEventListener(
      'click',
      () => {
        const direction = button.dataset.direction as Direction | undefined;
        if (direction) {
          handleDirection(direction);
        }
      },
      { signal: listenerSignal },
    );
  }

  centerDpadButton.addEventListener('click', primaryAction, { signal: listenerSignal });

  // The runtime owns the board's pointer listeners, including touch swipes, so
  // the view only forwards them to the scene above.

  const onVisibilityChange = (): void => {
    if (debugTicksPaused) {
      return;
    }
    if (duelActive) {
      return;
    }
    if (document.hidden) {
      pausedByVisibility = engine.currentStatus === 'running';
      if (engine.currentStatus === 'running') {
        engine.pause();
        sync();
        // The tab is hidden; announce once when it becomes visible again.
        setText(announcer, '');
      } else {
        persistRunSave();
      }
      activeRuntime.pause();
      return;
    }
    activeRuntime.resume();
    if (pausedByVisibility) {
      pausedByVisibility = false;
      announceEvent('pause');
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange, { signal: listenerSignal });

  const onWindowBlur = (): void => {
    if (duelActive) {
      return;
    }
    if (!debugTicksPaused && engine.currentStatus === 'running') {
      engine.pause();
      sync();
    }
  };
  window.addEventListener('blur', onWindowBlur, { signal: listenerSignal });
  window.addEventListener('pagehide', persistRunSave, { signal: listenerSignal });

  if (debugEnabled()) {
    window.__playground = {
      gameId: 'snake',
      getState: () => engine.state,
      getDuelState: readDuelSnapshot,
    };
  }

  sync();

  if (services.gamepad !== undefined) {
    gamepadUnsubscribe = services.gamepad.subscribe(onGamepadEvent, {
      gameId: 'snake',
    });
    syncGamepadHint();
  }

  return {
    destroy(): void {
      if (destroyed) {
        return;
      }
      if (!duelActive) {
        persistRunSave();
      }
      destroyed = true;
      controller.abort();
      gamepadUnsubscribe?.();
      gamepadUnsubscribe = null;
      gamepadHintElement?.remove();
      gamepadHintElement = null;
      clearSettlementActions();
      window.clearTimeout(readyTimer);
      if (window.__playground?.gameId === 'snake') {
        delete window.__playground;
      }
      duelScene?.destroy();
      duelScene = null;
      duel = null;
      scene?.destroy();
      activeRuntime.destroy();
    },
  };
}

/** Test seam: enabled on the dev server, or with `?debug=1` in a build. */
function debugEnabled(): boolean {
  if (import.meta.env.DEV) {
    return true;
  }
  const query = window.location.hash.split('?')[1];
  return query ? new URLSearchParams(query).has('debug') : false;
}

/** Query string after the hash route, e.g. `#/games/snake?debug=1&food=11,10`. */
function debugParams(): URLSearchParams {
  const hash = window.location.hash;
  const queryIndex = hash.indexOf('?');
  return new URLSearchParams(
    queryIndex >= 0 ? hash.slice(queryIndex + 1) : window.location.search,
  );
}

/** Test seam used by Playwright to pin the next-fruit RNG deterministically. */
function debugSeedFromHash(): number | undefined {
  if (!debugEnabled()) {
    return undefined;
  }
  return resolveDebugSeed(debugParams().get('seed'));
}

/** Test seam used by screenshots to freeze the run after a fixed tick count. */
function debugTicksFromHash(): number | undefined {
  if (!debugEnabled()) {
    return undefined;
  }
  return resolveDebugTicks(debugParams().get('ticks'));
}

/** Test seam used by Playwright to place the first fruit deterministically. */
function debugFoodFromHash(): Cell | undefined {
  if (!debugEnabled()) {
    return undefined;
  }
  const raw = debugParams().get('food');
  if (!raw) {
    return undefined;
  }
  const [x, y] = raw.split(',').map(Number);
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x === undefined ||
    y === undefined ||
    x < 0 ||
    y < 0 ||
    x >= DEFAULT_SNAKE_CONFIG.width ||
    y >= DEFAULT_SNAKE_CONFIG.height
  ) {
    return undefined;
  }
  return { x, y };
}
