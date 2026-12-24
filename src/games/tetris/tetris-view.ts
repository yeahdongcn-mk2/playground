import { query, setText } from '../../core/dom';
import type {
  GamepadActionEvent,
  GamepadConnectionEvent,
  GamepadEvent,
} from '../../core/gamepad';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type { Canvas2DRuntime } from '../../engine/canvas2d';
import type {
  ChallengeDifficulty,
  ChallengeStartConfig,
} from '../../share/challenge-link';
import {
  hasRecordedAchievementProgress,
  readAchievementProgressSnapshot,
  type AchievementProgress,
} from '../../share/achievements';
import { readBestScore } from '../../share/best-scores';
import { gamepadHintFor } from '../../share/gamepad-controls';
import {
  announcerMessageFor,
  keyboardKeycapFor,
  type AnnouncerEvent,
} from '../../share/keyboard-controls';
import { recordBestScore } from '../../share/best-score-lock';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
  parseDifficulty,
  readDifficulty,
  writeDifficulty,
} from '../../share/difficulty';
import {
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
} from '../../share/run-save';
import {
  createSeededRng,
  DEFAULT_TETRIS_CONFIG,
  TETROMINO_TYPES,
  TetrisEngine,
  tetrominoCells,
  type Board,
  type StepResult,
  type TetrominoType,
  type TetrisEngineOptions,
  type TetrisSnapshot,
  type TetrisStatus,
} from './engine';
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
import { abortError, blurActiveElement, waitForReady } from '../view-runtime';
import { tetrisConfigForDifficulty } from './difficulty';
import { TETROMINO_COLORS } from './palette';
import {
  TetrisDuel,
  type DuelPlayer,
  type TetrisDuelOptions,
  type TetrisDuelSnapshot,
} from './duel';
import { TetrisDuelScene } from './duel-scene';
import {
  DUEL_CLASS_NAMES,
  DUEL_TEST_IDS,
  type TetrisDuelSceneCallbacks,
} from './duel-view-contract';
import {
  DUEL_ACTION_LABELS,
  DUEL_ENTRY_LABEL,
  DUEL_PLAYER_LABELS,
  duelResultLabel,
} from './duel-view-copy';
import {
  captureTetrisRunState,
  parseTetrisRunState,
  restoreTetrisRunState,
  type TetrisRunState,
} from './run-state';
import type { TetrisAction, TetrisScene } from './scene';
import './tetris.css';

const READY_TIMEOUT_MS = 12_000;
const NEXT_GRID_SIZE = 4;

const TETRIS_ACTIONS: readonly TetrisAction[] = [
  'left',
  'right',
  'rotate',
  'softDrop',
  'hardDrop',
  'primary',
  'pause',
  'restart',
];

/** Render one panel `<kbd>` from the shared Tetris keycap contract. */
function tetrisKeycap(code: string): string {
  const keycap = keyboardKeycapFor('tetris', code);
  if (keycap === null) {
    throw new Error(`Missing shared Tetris keycap for "${code}".`);
  }
  return `<kbd data-code="${code}">${keycap}</kbd>`;
}

const STATUS_LABELS: Readonly<Record<TetrisStatus, string>> = {
  ready: '待开始',
  running: '进行中',
  paused: '已暂停',
  gameover: '已结束',
};

const DIFFICULTY_SELECTOR_HTML = `
        <div class="panel-card tetris-difficulty" aria-labelledby="tetris-difficulty-title">
          <p class="panel-kicker">DIFFICULTY</p>
          <h2 id="tetris-difficulty-title">难度</h2>
          <div class="tetris-difficulty-selector" data-testid="difficulty-selector"
            role="group" aria-label="难度">
            ${DIFFICULTY_TIERS.map(
              (tier) => `<button class="button button--ghost tetris-difficulty-button" type="button"
              data-difficulty="${tier}" aria-pressed="false" disabled>${DIFFICULTY_LABELS[tier]}</button>`,
            ).join('\n            ')}
          </div>
        </div>
`;

const VIEW_HTML = `
  <section class="tetris-game" data-testid="tetris-game" data-status="loading">
    <div class="game-heading">
      <a class="back-link" href="#/">
        <span aria-hidden="true">←</span> 返回大厅
      </a>
      <div class="game-heading-copy">
        <p class="eyebrow"><span class="status-dot" aria-hidden="true"></span> 2D · 街机 · Canvas 2D</p>
        <h1>俄罗斯方块 <span>Tetris</span></h1>
      </div>
      <dl class="tetris-hud" aria-label="游戏数据">
        <div class="tetris-stat">
          <dt>得分</dt>
          <dd data-testid="score">0</dd>
        </div>
        <div class="tetris-stat">
          <dt>最高分</dt>
          <dd data-testid="best">0</dd>
        </div>
        <div class="tetris-stat">
          <dt>等级</dt>
          <dd data-testid="level">1</dd>
        </div>
        <div class="tetris-stat">
          <dt>消行</dt>
          <dd data-testid="lines">0</dd>
        </div>
      </dl>
    </div>

    <div class="tetris-layout">
      <div class="tetris-main">
        <div class="${DUEL_CLASS_NAMES.hud}" data-testid="${DUEL_TEST_IDS.hud}" hidden>
          <div class="${DUEL_CLASS_NAMES.player} ${DUEL_CLASS_NAMES.player1}" data-testid="${DUEL_TEST_IDS.player1}">
            <span class="${DUEL_CLASS_NAMES.playerLabel}" data-testid="${DUEL_TEST_IDS.player1Label}">${DUEL_PLAYER_LABELS.player1}</span>
            <span class="tetris-duel-stat">
              <span class="tetris-duel-stat-label">分数</span>
              <strong class="${DUEL_CLASS_NAMES.playerScore}" data-testid="${DUEL_TEST_IDS.player1Score}">0</strong>
            </span>
            <span class="tetris-duel-meta">消行 <strong data-testid="duel-player1-lines">0</strong></span>
            <span class="tetris-duel-meta">下一块 <strong data-testid="duel-player1-next">I</strong></span>
          </div>
          <div class="${DUEL_CLASS_NAMES.player} ${DUEL_CLASS_NAMES.player2}" data-testid="${DUEL_TEST_IDS.player2}">
            <span class="${DUEL_CLASS_NAMES.playerLabel}" data-testid="${DUEL_TEST_IDS.player2Label}">${DUEL_PLAYER_LABELS.player2}</span>
            <span class="tetris-duel-stat">
              <span class="tetris-duel-stat-label">分数</span>
              <strong class="${DUEL_CLASS_NAMES.playerScore}" data-testid="${DUEL_TEST_IDS.player2Score}">0</strong>
            </span>
            <span class="tetris-duel-meta">消行 <strong data-testid="duel-player2-lines">0</strong></span>
            <span class="tetris-duel-meta">下一块 <strong data-testid="duel-player2-next">I</strong></span>
          </div>
          <button class="button button--ghost ${DUEL_CLASS_NAMES.pause}" type="button" data-testid="${DUEL_TEST_IDS.pause}">暂停</button>
          <button class="button button--ghost ${DUEL_CLASS_NAMES.restart}" type="button" data-testid="${DUEL_TEST_IDS.restart}">重开</button>
        </div>
        <div class="tetris-stage" data-testid="tetris-stage">
          <div class="tetris-board" data-testid="tetris-board"></div>
          <div class="tetris-overlay" data-testid="overlay" role="group" aria-labelledby="tetris-overlay-title">
            <div class="tetris-overlay-card">
              <p class="panel-kicker" data-testid="overlay-kicker">LOADING</p>
              <h2 id="tetris-overlay-title" data-testid="overlay-title">正在准备棋盘</h2>
              <p class="tetris-overlay-body" data-testid="overlay-body">
                引擎加载中，马上开始。
              </p>
              <p class="tetris-overlay-score" data-testid="overlay-score" hidden></p>
              <div class="tetris-overlay-actions" data-testid="overlay-actions">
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

        <div class="tetris-touch" data-testid="touch-controls" role="group" aria-label="触屏操作按钮">
          <div class="tetris-touch-grid">
            <button type="button" class="tetris-key" data-action="left" aria-label="向左移动">←</button>
            <button type="button" class="tetris-key tetris-key--accent" data-action="rotate" aria-label="旋转">↻</button>
            <button type="button" class="tetris-key" data-action="right" aria-label="向右移动">→</button>
            <button type="button" class="tetris-key" data-action="softDrop" aria-label="加速下落">↓</button>
            <button type="button" class="tetris-key tetris-key--accent" data-action="hardDrop" aria-label="硬降到底">⤓</button>
            <button type="button" class="tetris-key" data-action="pause" aria-label="暂停或继续">⏸</button>
          </div>
        </div>
      </div>

      <aside class="tetris-panel" aria-label="操作与状态">
        <div class="panel-card">
          <div class="tetris-next-head">
            <div>
              <p class="panel-kicker">NEXT</p>
              <h2>下一块</h2>
            </div>
            <div class="tetris-next" data-testid="next" data-piece="I" aria-label="下一块"></div>
          </div>
        </div>

        <div class="panel-card">
          <p class="panel-kicker">CONTROLS</p>
          <h2>操作</h2>
          <dl class="control-list">
            <div>
              <dt>
                ${tetrisKeycap('ArrowLeft')}${tetrisKeycap('ArrowRight')}<span class="key-divider">/</span>${tetrisKeycap('KeyA')}${tetrisKeycap('KeyD')}
              </dt>
              <dd>左右移动</dd>
            </div>
            <div><dt>${tetrisKeycap('ArrowUp')} / ${tetrisKeycap('KeyW')}</dt><dd>旋转</dd></div>
            <div><dt>${tetrisKeycap('ArrowDown')} / ${tetrisKeycap('KeyS')}</dt><dd>加速下落</dd></div>
            <div><dt>${tetrisKeycap('Space')}</dt><dd>硬降到底</dd></div>
            <div><dt>${tetrisKeycap('KeyP')} / ${tetrisKeycap('Escape')}</dt><dd>暂停 / 继续</dd></div>
            <div><dt>${tetrisKeycap('KeyR')}</dt><dd>重新开始</dd></div>
          </dl>
        </div>

        <div class="panel-card">
          <p class="panel-kicker">STATUS</p>
          <h2>本局</h2>
          <p class="tetris-row"><span>速度</span><strong data-testid="speed">1.00×</strong></p>
          <p class="tetris-row"><span>状态</span><strong data-testid="status">待开始</strong></p>
          <div class="panel-actions">
            <button class="button button--ghost" type="button" data-action="pause"
              data-testid="pause-button" disabled>暂停</button>
            <button class="button button--ghost" type="button" data-action="restart"
              data-testid="restart-button" disabled>重开</button>
          </div>
        </div>

        ${DIFFICULTY_SELECTOR_HTML}

        <p class="tetris-hint">
          消行得分并提升等级，堆到顶端就结束。移动端可以用棋盘下方的按钮操作。
        </p>
        <p class="sr-only" data-testid="announcer" aria-live="polite"></p>
      </aside>
    </div>
  </section>
`;

function isTetrisAction(value: string | undefined): value is TetrisAction {
  return value !== undefined && (TETRIS_ACTIONS as readonly string[]).includes(value);
}

/** Fresh random seed for one ordinary round, normalized to the codec's uint32. */
function nextSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/**
 * Seed that opens the mounted round.
 *
 * A challenge `start` wins over the debug `?seed=` value; inside the debug seam
 * an explicit seed pins the piece bag, and every other mount draws one random
 * uint32. A restart is a new round and draws its own seed instead of reusing
 * this one. The engine and the settlement link both use the current round's
 * seed, so the "发起挑战" link reopens the same piece sequence instead of an
 * unrelated one.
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

/**
 * Difficulty of the round this mount opens with.
 *
 * A `start` round (challenge / daily) owns its tier from `start.config` and
 * never reads the local preference; an ordinary round reads the saved tetris
 * preference and falls back to `normal` when it is missing or invalid.
 */
function initialDifficulty(
  services: GameServices,
  start: GameStart | undefined,
): ChallengeDifficulty {
  if (start !== undefined) {
    return 'difficulty' in start.config
      ? parseDifficulty(start.config.difficulty)
      : DEFAULT_DIFFICULTY;
  }
  return readDifficulty(services.storage, 'tetris');
}

/** Build an engine from the resolved seed and difficulty tier. */
function createEngine(
  seed: number,
  difficulty: ChallengeDifficulty,
): TetrisEngine {
  return new TetrisEngine({
    ...tetrisConfigForDifficulty(difficulty),
    rng: createSeededRng(seed),
    ...debugEngineOptions(),
  });
}

export async function mountTetris(
  root: HTMLElement,
  services: GameServices,
  mountSignal: AbortSignal,
  start?: GameStart,
): Promise<GameHandle> {
  if (mountSignal.aborted) {
    throw abortError();
  }
  root.innerHTML = VIEW_HTML;

  const gameRoot = query<HTMLElement>(root, '[data-testid="tetris-game"]');
  const boardElement = query<HTMLElement>(root, '[data-testid="tetris-board"]');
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
  const pauseButton = query<HTMLButtonElement>(root, '[data-testid="pause-button"]');
  const restartButton = query<HTMLButtonElement>(root, '[data-testid="restart-button"]');
  const scoreElement = query<HTMLElement>(root, '[data-testid="score"]');
  const bestElement = query<HTMLElement>(root, '[data-testid="best"]');
  const levelElement = query<HTMLElement>(root, '[data-testid="level"]');
  const linesElement = query<HTMLElement>(root, '[data-testid="lines"]');
  const speedElement = query<HTMLElement>(root, '[data-testid="speed"]');
  const statusElement = query<HTMLElement>(root, '[data-testid="status"]');
  const nextElement = query<HTMLElement>(root, '[data-testid="next"]');
  const announcer = query<HTMLElement>(root, '[data-testid="announcer"]');
  const panelHint = query<HTMLElement>(root, '.tetris-hint');
  const difficultyButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] button[data-difficulty]',
    ),
  );
  const touchControls = query<HTMLElement>(root, '[data-testid="touch-controls"]');
  const touchButtons = Array.from(
    touchControls.querySelectorAll<HTMLButtonElement>('button'),
  );
  const duelEntry = query<HTMLElement>(root, `.${DUEL_CLASS_NAMES.entry}`);
  const duelStartButton = query<HTMLButtonElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.start}"]`,
  );
  const duelHud = query<HTMLElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.hud}"]`,
  );
  const duelPlayer1Score = query<HTMLElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.player1Score}"]`,
  );
  const duelPlayer2Score = query<HTMLElement>(
    root,
    `[data-testid="${DUEL_TEST_IDS.player2Score}"]`,
  );
  const duelPlayer1Lines = query<HTMLElement>(root, '[data-testid="duel-player1-lines"]');
  const duelPlayer2Lines = query<HTMLElement>(root, '[data-testid="duel-player2-lines"]');
  const duelPlayer1Next = query<HTMLElement>(root, '[data-testid="duel-player1-next"]');
  const duelPlayer2Next = query<HTMLElement>(root, '[data-testid="duel-player2-next"]');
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
  /** Whether this mount is an ordinary entry that may start a duel. */
  const ordinaryEntry = start === undefined;
  /** The ready-overlay "重新开始" action, present only while a run can resume. */
  let discardButton: HTMLButtonElement | null = null;

  /**
   * Tier used by the current round. An ordinary mount reads the local
   * preference; a `start` round takes its own tier. Switching tiers restarts
   * this round and (only in an ordinary round) remembers the new choice.
   */
  let currentDifficulty = initialDifficulty(services, start);
  // Best score of the tier this round plays in, owned by the shared
  // per-difficulty contract. It is read again after a tier switch, raised in
  // `sync` whenever the round strictly beats it, and never touches another
  // tier's key or any legacy Tetris key.
  let bestScore = readBestScore(services.storage, 'tetris', currentDifficulty);
  /** Record shown when the current run starts, for the settlement copy. */
  let runStartBest = bestScore;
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
   * Generation of the current round. Incremented whenever a new run starts
   * (including the first start after a tier switch), so a late asynchronous
   * write completion from an earlier round or tier cannot raise the current
   * round's record flag or disturb its settlement copy. A tier switch resets
   * the round without starting it, so the next `startRun` still advances the
   * epoch and covers the tier round-trip as well.
   */
  let runEpoch = 0;
  /**
   * Asynchronous best-score writes started by this view that have not settled
   * yet. While a write is in flight, an equal stored value may be this run's
   * own pending write instead of another tab's tie until the write settles.
   */
  const pendingBestWrites = new Set<{
    readonly score: number;
    readonly difficulty: ChallengeDifficulty;
    readonly epoch: number;
  }>();
  /** Set once the component is destroyed; late write completions do nothing. */
  let destroyed = false;
  // Seed of the round currently on screen: the mount seed until the player
  // restarts, then the fresh seed drawn for each restarted round. The engine
  // is built (and restarted) from this value and the settlement link reads it
  // live, so both always describe the round the player is looking at. Debug
  // board/piece options still apply.
  let roundSeed = openingSeed(start);
  // Switching difficulty rebuilds the engine from the new tier's config.
  // The scene keeps a reference to this stable facade, so every renderer read
  // and action follows the replacement engine instead of a stale instance.
  let currentEngine = createEngine(roundSeed, currentDifficulty);
  const engine = new Proxy(currentEngine, {
    get(_target, property) {
      const target = currentEngine;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  /** Start configuration carried by this round's challenge link. */
  let roundConfig: ChallengeStartConfig = { difficulty: currentDifficulty };
  /** Friend's card from the link that opened this round, if any. */
  const friendCard = start?.challenge?.card ?? null;
  /**
   * Daily date key of the round opened from a daily link, if any. It is read
   * once at mount and reused by every settlement of this mounted game, so a
   * restart still belongs to the same day and the daily store's
   * first-write-wins rule keeps that day's first result.
   */
  const dailyDate = start?.daily;
  /**
   * Resume-save mode for this mount. Normal and daily rounds read, write and
   * clear `tetris.run`; challenge links and ghost replays return `null` and
   * never touch the key at all.
   */
  const runSaveMode = runSaveModeForStart(start);
  /**
   * Valid stored round waiting for the explicit `继续上一局` action. The live
   * engine stays in its fresh ready state until the player chooses to resume;
   * `重新开始` discards this candidate instead.
   */
  let resumeState: TetrisRunState | null = null;

  let lastStatus: TetrisStatus = engine.currentStatus;
  let hasSynced = false;
  let renderedNext: TetrominoType | null = null;
  let scene: TetrisScene | null = null;
  let pausedByVisibility = false;
  /**
   * Duel (two-player) state. While a duel is active the single-player engine,
   * its scene and every persistence or best-score path stay untouched.
   */
  let duelActive = false;
  let duel: TetrisDuel | null = null;
  let duelScene: TetrisDuelScene | null = null;
  const fixedDuelTickCount = debugTicksFromHash();
  /**
   * The settlement actions created for the current finished round. They are
   * kept across repeated `sync()` calls so the settlement time label, the save
   * button, the challenge link and the achievement feedback are created
   * exactly once per round; they are removed when the round leaves `gameover`.
   */
  let saveAction: ReportSaveAction | null = null;
  let challengeSettlement: ChallengeSettlement | null = null;
  let achievementSettlement: HTMLElement | null = null;
  /**
   * Connected controller indices in connection order: the first controller is
   * player 1, the second player 2; any further ones are ignored. Single-player
   * consumes only the first controller.
   */
  const gamepadOrder: number[] = [];
  /** Controller holding soft drop in single-player, or null when released. */
  let singleGamepadSoftDrop: number | null = null;
  /** Duel seat each controller currently holds soft drop for. */
  const duelGamepadSoftDrop = new Map<number, DuelPlayer>();
  /** The single rendered connection hint, present only while a pad is connected. */
  let gamepadHint: HTMLElement | null = null;
  let unsubscribeGamepad: (() => void) | null = null;

  const controller = new AbortController();
  const listenerSignal = controller.signal;
  mountSignal.addEventListener('abort', () => controller.abort(), { once: true });

  renderNext(engine.state.next);
  syncDifficultySelector();

  function renderNext(type: TetrominoType): void {
    if (renderedNext === type) {
      return;
    }
    renderedNext = type;
    nextElement.dataset.piece = type;
    const colors = TETROMINO_COLORS[type];
    nextElement.setAttribute('aria-label', `下一块：${type} 形`);
    nextElement.style.setProperty('--next-color', colors.css);

    const cells = tetrominoCells(type, 0);
    const xs = cells.map((cell) => cell.x);
    const ys = cells.map((cell) => cell.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const offsetX = Math.floor((NEXT_GRID_SIZE - (maxX - minX + 1)) / 2);
    const offsetY = Math.floor((NEXT_GRID_SIZE - (maxY - minY + 1)) / 2);
    const filled = new Set(
      cells.map((cell) => `${cell.x - minX + offsetX},${cell.y - minY + offsetY}`),
    );

    const grid: HTMLElement[] = [];
    for (let index = 0; index < NEXT_GRID_SIZE * NEXT_GRID_SIZE; index += 1) {
      const cell = document.createElement('span');
      cell.className = 'tetris-next-cell';
      if (filled.has(`${index % NEXT_GRID_SIZE},${Math.floor(index / NEXT_GRID_SIZE)}`)) {
        cell.classList.add('is-filled');
      }
      grid.push(cell);
    }
    nextElement.replaceChildren(...grid);
  }

  /**
   * Remove the finished round's settlement actions, if any, so the next
   * settlement starts from a fresh summary.
   */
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
  }

  /**
   * Read one achievement snapshot, or `null` when the read fails.
   *
   * The shared snapshot reader reports a throwing backing store as `failed`
   * instead of folding it into empty progress, so feedback is hidden while
   * save, challenge and best-score writes still proceed.
   */
  function readAchievementSnapshot(): AchievementProgress | null {
    try {
      const snapshot = readAchievementProgressSnapshot(services.storage);
      return snapshot.status === 'failed' ? null : snapshot.progress;
    } catch {
      return null;
    }
  }

  /**
   * Build this round's summary, save action, "发起挑战" action, achievement
   * feedback and one report-history record exactly once. The settlement time
   * is read here, on the first `gameover` sync, so later syncs of the same
   * round cannot change the label or append a second button, link, feedback
   * block or record.
   *
   * The challenge link is encoded from this round's own card plus the current
   * round's seed and start configuration, so a later round never keeps the
   * previous one's link; a friend's card, when the round came from a challenge
   * link, adds the comparison block.
   */
  function ensureSettlementActions(): void {
    if (saveAction !== null) {
      return;
    }
    const settledAt = new Date();
    const summary = toReportSummary(
      'tetris',
      engine.state,
      formatReportTimeLabel(settledAt),
    );
    saveAction = createReportSaveAction(summary, { announcer });
    overlayActions.append(saveAction.element);
    // Snapshot the achievement progress before this settlement advances it,
    // so the feedback below lists exactly the badges this round unlocked.
    const beforeAchievements = readAchievementSnapshot();
    // Record the history before building the optional challenge action, so a
    // link problem can never lose the finished run's report record.
    recordReportCard(summary, services.storage, settledAt.getTime());
    // A daily round also freezes this settlement as the day's check-in. The
    // first write for a date wins, so a restart or a repeated terminal sync
    // can never replace it; an ordinary or challenge round writes nothing here.
    if (dailyDate !== undefined) {
      recordDaily(dailyDate, 'tetris', summary, services.storage);
    }
    // Read the progress after every settlement write; a failed read hides the
    // feedback without disturbing the save action, challenge link or writes.
    const afterAchievements =
      beforeAchievements === null ? null : readAchievementSnapshot();
    challengeSettlement = createChallengeSettlement({
      gameId: 'tetris',
      seed: roundSeed,
      config: roundConfig,
      card: summary,
      friendCard,
    });
    overlayActions.append(challengeSettlement.element);
    if (
      beforeAchievements !== null &&
      afterAchievements !== null &&
      hasRecordedAchievementProgress(afterAchievements)
    ) {
      try {
        achievementSettlement = createAchievementSettlement(
          beforeAchievements,
          afterAchievements,
        );
        overlayActions.append(achievementSettlement);
      } catch {
        achievementSettlement = null;
      }
    }
  }

  function syncDifficultySelector(): void {
    for (const button of difficultyButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.difficulty === currentDifficulty),
      );
    }
  }

  /** Whether this run already has an unsettled write for `score`. */
  function hasPendingBestWrite(score: number): boolean {
    for (const pending of pendingBestWrites) {
      if (
        pending.score === score &&
        pending.difficulty === currentDifficulty &&
        pending.epoch === runEpoch
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Start one asynchronous, Web-Lock-serialised best-score write and reconcile
   * the view when it settles.
   *
   * The epoch captured here is compared on completion: a write from an earlier
   * round or tier cannot raise the current round's record flag, but its
   * completion still re-reads the current tier's stored record so another
   * tab's raise while it was pending is not missed. A write that settles after
   * the component is destroyed touches nothing. The lock module's degradation
   * status remains the observable record of lock-free fallbacks.
   */
  function beginBestScoreWrite(
    score: number,
    difficulty: ChallengeDifficulty,
    epoch: number,
  ): void {
    const pending = { score, difficulty, epoch };
    pendingBestWrites.add(pending);
    const settle = (recorded: boolean): void => {
      pendingBestWrites.delete(pending);
      if (destroyed || duelActive) {
        return;
      }
      if (recorded && epoch === runEpoch) {
        runRecordedBest = Math.max(runRecordedBest, score);
      }
      // Re-read storage and re-render: another tab may have raised the stored
      // record while this write waited for the lock, the score may only tie an
      // externally raised record, the write may have been rejected, or a
      // settlement may have been created while the write was in flight. This
      // also runs for a completion from an earlier round or tier, which only
      // refreshes the current tier's stored record.
      sync();
    };
    void recordBestScore(services.storage, 'tetris', difficulty, score).then(
      settle,
      () => settle(false),
    );
  }

  /** Create the adjacent discard action while a saved round can be resumed. */
  function ensureDiscardButton(): void {
    if (discardButton !== null) {
      return;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button--ghost tetris-overlay-discard';
    button.dataset.action = 'discard';
    button.dataset.testid = 'run-discard';
    button.textContent = '重新开始';
    primaryButton.after(button);
    discardButton = button;
  }

  /** Remove the discard action when no resume entry is on screen. */
  function removeDiscardButton(): void {
    discardButton?.remove();
    discardButton = null;
  }

  /** Remove only `tetris.run`; challenge / ghost rounds never touch the key. */
  function clearSavedRun(): void {
    if (runSaveMode === null) {
      return;
    }
    clearRunSave(services.storage, 'tetris');
  }

  /**
   * Persist the current live round under `tetris.run`.
   *
   * Called after every state change that reaches `sync` (start, tick, input,
   * pause / resume) and from the visibilitychange / pagehide listeners. Ready
   * and finished rounds are never written; only running or paused rounds are.
   * Challenge / ghost mounts return before any storage call.
   */
  function persistRun(): void {
    if (duelActive || runSaveMode === null) {
      return;
    }
    const state = engine.state;
    if (state.status !== 'running' && state.status !== 'paused') {
      return;
    }
    const timingSource =
      scene !== null && typeof scene.getTimingSnapshot === 'function'
        ? scene
        : { getTimingSnapshot: () => ({ gravityClock: 0, softDropClock: 0 }) };
    let savedState: TetrisRunState;
    try {
      savedState = captureTetrisRunState(
        engine,
        timingSource,
        currentDifficulty,
        roundSeed,
      );
    } catch {
      // A round whose engine cannot record RNG progress is not resumable.
      return;
    }
    writeRunSave(services.storage, 'tetris', {
      mode: runSaveMode,
      ...(runSaveMode === 'daily' && dailyDate !== undefined
        ? { daily: dailyDate }
        : {}),
      savedAt: Date.now(),
      state: savedState,
    });
  }

  function sync(
    result?: StepResult,
    announcement?: AnnouncerEvent,
    options: { readonly skipStorage?: boolean } = {},
  ): void {
    if (duelActive) {
      return;
    }
    const state = engine.state;
    const skipStorage = options.skipStorage === true;

    // Hiding the overlay while one of its buttons owns focus would leave focus
    // on an invisible element and let it swallow later game shortcuts. Blur
    // while the overlay is still visible so the browser and jsdom agree.
    if (state.status === 'running' && overlay.contains(document.activeElement)) {
      blurActiveElement();
    }

    gameRoot.dataset.status = state.status;
    // Reconcile with storage on every sync, not only when the score grows:
    // another tab can raise this tier's record after this run already wrote its
    // own best, and the HUD / settlement must then follow the stored value
    // instead of keeping a stale in-memory best and new-record flag.
    const storedBest = skipStorage
      ? bestScore
      : readBestScore(services.storage, 'tetris', currentDifficulty);
    const standingBest = Math.max(bestScore, storedBest);
    if (!skipStorage && state.score > standingBest) {
      // The HUD, settlement copy and new-record check follow the in-memory
      // best immediately, even before the asynchronous write settles and even
      // when storage is unavailable (private mode, quota). Persistence is
      // attempted once per new in-memory maximum, not on every sync: raising
      // bestScore here means a repeated sync at the same score no longer enters
      // this branch. The sync pre-read above, together with recordBestScore's
      // own read inside the Web Lock critical section, keeps a score that only
      // ties an externally raised record unwritten and out of the new-record
      // copy; the settlement callback then reconciles with the stored record.
      bestScore = state.score;
      runRaisedBest = true;
      beginBestScoreWrite(state.score, currentDifficulty, runEpoch);
    } else if (!skipStorage) {
      bestScore = standingBest;
      // Keep the flag when storage merely equals the score this run wrote
      // itself; a higher stored record, or an equal one after this run's write
      // failed, belongs to another tab and is only a tie. While this run's own
      // write is still in flight, an equal stored value may already be that
      // write (the lock-free fallback writes synchronously), so defer the tie
      // decision until the write settles.
      const ownWritePending = hasPendingBestWrite(state.score);
      if (
        storedBest > state.score ||
        (storedBest === state.score &&
          runRecordedBest !== state.score &&
          !ownWritePending)
      ) {
        runRaisedBest = false;
      }
    }
    setText(scoreElement, String(state.score));
    setText(bestElement, String(bestScore));
    setText(levelElement, String(state.level));
    setText(linesElement, String(state.lines));
    setText(
      speedElement,
      `${(
        tetrisConfigForDifficulty(currentDifficulty).initialGravityMs /
        state.gravityMs
      ).toFixed(2)}×`,
    );
    setText(statusElement, STATUS_LABELS[state.status]);
    syncDifficultySelector();
    renderNext(state.next);

    primaryButton.disabled = false;
    restartButton.disabled = false;
    const canPause = state.status === 'running' || state.status === 'paused';
    pauseButton.disabled = !canPause;
    setText(pauseButton, state.status === 'paused' ? '继续' : '暂停');

    const canResume = state.status === 'ready' && resumeState !== null;
    if (canResume) {
      primaryButton.dataset.testid = 'run-resume';
      ensureDiscardButton();
    } else {
      delete primaryButton.dataset.testid;
      removeDiscardButton();
    }

    overlay.hidden = state.status === 'running';
    duelEntry.hidden = !(ordinaryEntry && state.status === 'ready');
    duelStartButton.hidden = duelEntry.hidden;
    if (state.status !== 'running') {
      switch (state.status) {
        case 'ready':
          setText(overlayKicker, 'READY');
          setText(overlayTitle, '堆出你的最高分');
          setText(overlayBody, '方向键 / WASD 移动与旋转，按空格开始；游戏中空格硬降。');
          overlayScore.hidden = true;
          setText(primaryButton, canResume ? '继续上一局' : '开始游戏');
          break;
        case 'paused':
          setText(overlayKicker, 'PAUSED');
          setText(overlayTitle, '已暂停');
          setText(overlayBody, '按 P、空格或点击按钮继续。');
          overlayScore.hidden = true;
          setText(primaryButton, '继续游戏');
          break;
        case 'gameover': {
          const isNewRecord =
            state.score > runStartBest &&
            state.score > 0 &&
            runRaisedBest;
          setText(overlayKicker, 'GAME OVER');
          setText(overlayTitle, isNewRecord ? '新纪录！' : '堆到顶了');
          setText(
            overlayBody,
            isNewRecord
              ? '这局刷新了你的最高分。'
              : '按 R 或点击按钮，再来一局。',
          );
          setText(
            overlayScore,
            `本局 ${state.score} 分 · 最高 ${bestScore} 分 · 等级 ${state.level} · 消行 ${state.lines}`,
          );
          overlayScore.hidden = false;
          setText(primaryButton, '再来一局');
          ensureSettlementActions();
          break;
        }
      }
    }

    // Only the finished overlay carries the save action; ready, paused and
    // running must not show a button from an earlier round.
    if (state.status !== 'gameover') {
      clearSettlementActions();
    }

    // A finished round is never resumable; every running or paused state
    // change updates the stored snapshot (including ticks, inputs and pause).
    if (state.status === 'gameover') {
      if (!skipStorage) {
        clearSavedRun();
      }
      resumeState = null;
    } else if (
      (state.status === 'running' || state.status === 'paused') &&
      !skipStorage
    ) {
      persistRun();
    }

    const statusChanged = state.status !== lastStatus;
    if (statusChanged && state.status === 'gameover') {
      announce('end');
    } else if (announcement !== undefined && state.status !== 'gameover') {
      announce(announcement);
    } else if (statusChanged && state.status === 'paused') {
      announce('pause');
    }
    if (statusChanged) {
      lastStatus = state.status;
    }

    // Move focus with the visible primary action on first paint and whenever
    // the round enters ready, paused or gameover. Repeated syncs of the same
    // state never steal focus from the player's own target (for example the
    // settlement save button).
    if (state.status !== 'running' && (!hasSynced || statusChanged)) {
      primaryButton.focus({ preventScroll: true });
    }
    hasSynced = true;

    if (result === 'cleared') {
      services.audio.play('blip');
    } else if (result === 'gameover') {
      services.audio.play('reset');
    }
  }

  function announce(event: AnnouncerEvent): void {
    setText(announcer, announcerMessageFor('tetris', event));
  }

  function startRun(announcement: AnnouncerEvent = 'start'): void {
    if (duelActive) {
      return;
    }
    blurActiveElement();
    // A fresh round replaces any stored unfinished round and is written again
    // immediately by the sync below once the engine enters running.
    resumeState = null;
    clearSavedRun();
    scene?.resetRunState();
    engine.start();
    // Every new round gets a fresh epoch, including the first start after a
    // tier switch, so a pending write from an earlier round or tier cannot
    // raise this round's record flag or disturb its settlement copy.
    runEpoch += 1;
    runStartBest = bestScore;
    runRaisedBest = false;
    runRecordedBest = 0;
    services.audio.unlock();
    services.audio.play('start');
    sync(undefined, announcement);
  }

  /**
   * Restore the stored round selected by `继续上一局`.
   *
   * The complete engine snapshot replaces the fresh ready engine, the scene
   * timing clocks are restored from the same save, and the stored difficulty
   * and opening seed are adopted so the HUD, best-score tier and challenge link
   * all describe the resumed round. A round saved while paused restores to the
   * paused overlay and can be resumed with the primary button.
   */
  function resumeRun(): void {
    if (duelActive) {
      return;
    }
    const pending = resumeState;
    if (pending === null) {
      startRun();
      return;
    }
    if (engine.currentStatus !== 'ready') {
      return;
    }
    const restored = restoreTetrisRunState(pending);
    if (restored === null) {
      resumeState = null;
      clearSavedRun();
      sync();
      return;
    }
    blurActiveElement();
    clearSettlementActions();
    currentDifficulty = restored.difficulty;
    bestScore = readBestScore(services.storage, 'tetris', currentDifficulty);
    runStartBest = bestScore;
    runRaisedBest = false;
    runRecordedBest = 0;
    roundSeed = restored.roundSeed;
    roundConfig = { difficulty: currentDifficulty };
    currentEngine = restored.engine;
    if (typeof scene?.restoreTimingSnapshot === 'function') {
      scene.restoreTimingSnapshot(restored.timing);
    }
    resumeState = null;
    runEpoch += 1;
    services.audio.unlock();
    // Restoring a paused round keeps sync()'s pause announcement; only a
    // restored running round is an actual continuation of play.
    sync(
      undefined,
      restored.engine.currentStatus === 'running' ? 'resume' : undefined,
    );
  }

  /** Discard the stored round and immediately open a fresh one. */
  function discardRun(): void {
    if (duelActive) {
      return;
    }
    if (resumeState === null || engine.currentStatus !== 'ready') {
      return;
    }
    resumeState = null;
    clearSavedRun();
    startRun();
  }

  function restartRun(): void {
    if (duelActive) {
      return;
    }
    // Clear before the restart so a round that ends immediately (a test board
    // that is already full) still gets a fresh settlement time and summary.
    clearSettlementActions();
    // Every restart is a new round: draw a fresh uint32 seed and rebuild the
    // engine RNG from it, so the settlement link reproduces the pieces this
    // restart actually deals instead of continuing the previous RNG stream.
    roundSeed = nextSeed();
    engine.restart(roundSeed);
    roundConfig = { difficulty: currentDifficulty };
    startRun('restart');
  }

  /**
   * Switch difficulty tier, reset the engine to the new tier's initial ready
   * state, and persist the choice. A player's explicit switch always updates
   * the local preference, including inside a challenge or daily round; only
   * entering or finishing a `start` round leaves the saved preference alone.
   */
  function selectDifficulty(raw: string | undefined): void {
    if (duelActive) {
      return;
    }
    const next = parseDifficulty(raw);
    if (next === currentDifficulty) {
      return;
    }
    writeDifficulty(services.storage, 'tetris', next);
    currentDifficulty = next;
    bestScore = readBestScore(services.storage, 'tetris', currentDifficulty);
    // A tier switch resets the round without starting it; the old tier's
    // pending writes keep their epoch until the next startRun advances it.
    runStartBest = bestScore;
    runRaisedBest = false;
    runRecordedBest = 0;
    roundConfig = { difficulty: currentDifficulty };
    clearSettlementActions();
    // Switching tier resets the pending resume entry and removes any stored
    // round of the previous tier; the new ready round is not written until it
    // actually starts.
    resumeState = null;
    clearSavedRun();
    // Return keyboard focus to the game so Space/Enter start shortcuts keep
    // working after a selector click or key press.
    blurActiveElement();
    roundSeed = nextSeed();
    currentEngine = createEngine(roundSeed, currentDifficulty);
    scene?.resetRunState();
    syncDifficultySelector();
    sync();
    // A same-tier-status switch still resets to the ready overlay; keep focus
    // on its primary action so Space/Enter start shortcuts stay available.
    primaryButton.focus({ preventScroll: true });
  }

  function pauseToggle(): void {
    if (duelActive) {
      return;
    }
    if (engine.currentStatus === 'running') {
      engine.pause();
      sync();
    } else if (engine.currentStatus === 'paused') {
      engine.resume();
      services.audio.unlock();
      sync(undefined, 'resume');
    }
  }

  function primaryAction(): void {
    if (duelActive) {
      return;
    }
    switch (engine.currentStatus) {
      case 'ready':
        if (resumeState !== null) {
          resumeRun();
        } else {
          startRun();
        }
        break;
      case 'paused':
        engine.resume();
        services.audio.unlock();
        sync(undefined, 'resume');
        break;
      case 'gameover':
        restartRun();
        break;
      default:
        break;
    }
  }

  function performAction(action: TetrisAction): void {
    if (duelActive) {
      return;
    }
    if (action === 'restart') {
      restartRun();
      return;
    }
    if (action === 'pause') {
      pauseToggle();
      return;
    }
    if (action === 'primary') {
      primaryAction();
      return;
    }

    if (engine.currentStatus === 'ready') {
      if (resumeState !== null) {
        // A saved round is waiting for the player's choice: gameplay input on
        // the ready overlay must never discard it by starting a fresh round
        // behind the "继续上一局" / "重新开始" buttons. Resume it instead, so
        // Space and touch controls agree with the primary action.
        resumeRun();
      } else {
        startRun();
      }
      // Start (or resume) the round with Space without also slamming the first
      // piece down.
      if (action === 'hardDrop') {
        return;
      }
    }
    if (engine.currentStatus === 'gameover') {
      if (action === 'hardDrop' || action === 'softDrop') {
        restartRun();
      }
      return;
    }
    if (engine.currentStatus === 'paused') {
      if (action === 'hardDrop') {
        engine.resume();
        services.audio.unlock();
        sync(undefined, 'resume');
      }
      return;
    }
    if (engine.currentStatus !== 'running') {
      return;
    }

    services.audio.unlock();
    switch (action) {
      case 'left':
        engine.moveLeft();
        sync();
        break;
      case 'right':
        engine.moveRight();
        sync();
        break;
      case 'rotate':
        if (engine.rotate()) {
          services.audio.play('blip');
        }
        sync();
        break;
      case 'softDrop':
        engine.softDrop();
        sync();
        break;
      case 'hardDrop': {
        const result = engine.hardDrop();
        if (result && result.clearedLines > 0) {
          scene?.flashClear();
          services.audio.play('blip');
        }
        if (result?.gameOver) {
          services.audio.play('reset');
        }
        sync();
        break;
      }
      default:
        break;
    }
  }

  const [{ createCanvas2D }, { TetrisScene: TetrisSceneClass }] = await Promise.all([
    import('../../engine/canvas2d'),
    import('./scene'),
  ]);
  if (mountSignal.aborted) {
    throw abortError();
  }

  // Read the stored round through the shared contract. A mode or daily
  // mismatch returns null without deleting the key, and corrupt state
  // self-heals only `tetris.run` inside readRunSave.
  if (runSaveMode !== null) {
    const expected =
      runSaveMode === 'daily'
        ? dailyDate !== undefined
          ? { mode: 'daily' as const, daily: dailyDate }
          : null
        : { mode: 'normal' as const };
    if (expected !== null) {
      const entry = readRunSave(
        services.storage,
        'tetris',
        parseTetrisRunState,
        expected,
      );
      resumeState = entry?.state ?? null;
    }
  }

  let resolveReady: (() => void) | null = null;
  let readyTimer = 0;
  let ready: Promise<void> | null = null;
  let runtime: Canvas2DRuntime | null = null;
  try {
    // Start the boot timeout only after the chunks have arrived: a slow network
    // must not reject a promise that has no handler yet.
    ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      readyTimer = window.setTimeout(() => {
        reject(new Error('The Tetris 2D runtime did not become ready in time.'));
      }, READY_TIMEOUT_MS);
    });
    void ready.catch(() => {});
    const readyPromise = ready;

    const activeScene = new TetrisSceneClass(
      engine,
      {
        onAction: performAction,
        onStep(result) {
          sync(result);
        },
        onReady() {
          window.clearTimeout(readyTimer);
          resolveReady?.();
        },
      },
      services.reduceMotion,
    );
    scene = activeScene;

    runtime = createCanvas2D({
      parent: boardElement,
      ariaLabel: '俄罗斯方块棋盘',
      // Match the scene's own frame-delta cap so a slow frame still advances
      // gravity and soft drop the same way it did before the migration.
      maxDelta: 250,
      onUpdate: (time, delta) => {
        if (duelActive) {
          duelScene?.update(time, delta);
        } else {
          activeScene.update(time, delta);
        }
      },
      onResize: (size) => {
        activeScene.resize(size);
        if (duelActive) {
          duelScene?.resize(size);
        }
      },
      onKeyDown: (event) => {
        if (duelActive) {
          duelScene?.keyDown(event);
        } else {
          activeScene.keyDown(event);
        }
      },
      onKeyUp: (event) => {
        if (duelActive) {
          duelScene?.keyUp(event);
        } else {
          activeScene.keyUp(event);
        }
      },
      onPointerDown: (point) => {
        if (!duelActive) {
          activeScene.pointerDown(point);
        }
      },
      onPointerMove: (point, event) => {
        if (!duelActive) {
          activeScene.pointerMove(point, event);
        }
      },
      onPointerUp: (point) => {
        if (!duelActive) {
          activeScene.pointerUp(point);
        }
      },
      onPointerLeave: (point) => {
        if (!duelActive) {
          activeScene.pointerLeave(point);
        }
      },
      onReady: () => activeScene.notifyReady(),
    });
    activeScene.attach(runtime);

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

  const activeScene = scene;
  const activeRuntime = runtime;
  if (!activeScene || !activeRuntime) {
    window.clearTimeout(readyTimer);
    scene?.destroy();
    runtime?.destroy();
    throw new Error('The Tetris 2D runtime failed to initialize.');
  }

  /** Read-only duel snapshot for the debug seam; null outside a duel. */
  function readDuelSnapshot(): TetrisDuelSnapshot | null {
    if (!duelActive || duelScene === null) {
      return null;
    }
    return duelScene.snapshot();
  }

  /** Repaint the duel HUD, stage status and settlement layer from the rules. */
  function renderDuel(): void {
    if (duel === null) {
      return;
    }
    const state = duel.snapshot();
    const finished = state.status === 'over';
    const paused = state.status === 'paused';
    gameRoot.dataset.status = finished
      ? 'gameover'
      : paused
        ? 'paused'
        : state.status;
    setText(duelPlayer1Score, String(state.player1.score));
    setText(duelPlayer2Score, String(state.player2.score));
    setText(duelPlayer1Lines, String(state.player1.lines));
    setText(duelPlayer2Lines, String(state.player2.lines));
    setText(duelPlayer1Next, state.player1.next);
    setText(duelPlayer2Next, state.player2.next);
    setText(duelPauseButton, paused ? '继续' : '暂停');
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
    const status = duel.currentStatus;
    if (status !== 'running' && status !== 'paused') {
      return;
    }
    blurActiveElement();
    duelScene.setPaused(!duelScene.paused);
    renderDuel();
  }

  /** Restart the duel from its opening with a fresh or fixed debug seed. */
  function restartDuel(): void {
    if (!duelActive || duel === null || duelScene === null) {
      return;
    }
    blurActiveElement();
    duel.reset(openingDuelSeed());
    duel.start();
    duelScene.resetRunState();
    armDebugDuelTicks();
    renderDuel();
  }

  /** Arm the debug fixed-tick seam on the current duel scene. */
  function armDebugDuelTicks(): void {
    if (fixedDuelTickCount === undefined || duelScene === null) {
      return;
    }
    activeRuntime.resume();
    duelScene.requestFixedTicks(fixedDuelTickCount);
  }

  const duelCallbacks: TetrisDuelSceneCallbacks = {
    onStep() {
      renderDuel();
    },
    onAction(action) {
      if (action.type === 'restart') {
        restartDuel();
        return;
      }
      renderDuel();
    },
    onFixedTicks(ticks) {
      gameRoot.dataset.debugTicks = String(ticks);
      renderDuel();
    },
  };

  /** Enter the two-player duel from the ready layer, without touching storage. */
  function startDuel(): void {
    if (duelActive || destroyed || !ordinaryEntry) {
      return;
    }
    if (engine.currentStatus !== 'ready') {
      return;
    }
    blurActiveElement();
    const nextDuel = new TetrisDuel({
      seed: openingDuelSeed(),
      ...debugDuelOptions(),
    });
    duel = nextDuel;
    releaseSingleGamepadSoftDrop();
    duelActive = true;
    nextDuel.start();
    duelScene = new TetrisDuelScene(nextDuel, duelCallbacks, services.reduceMotion);
    duelScene.attach(activeRuntime);
    clearSettlementActions();
    removeDiscardButton();
    overlay.hidden = true;
    duelEntry.hidden = true;
    duelStartButton.hidden = true;
    primaryButton.disabled = true;
    pauseButton.disabled = true;
    restartButton.disabled = true;
    for (const button of difficultyButtons) {
      button.disabled = true;
    }
    touchControls.hidden = true;
    for (const button of touchButtons) {
      button.disabled = true;
    }
    armDebugDuelTicks();
    renderDuel();
  }

  /** Leave the duel and restore the single-player entry without storage I/O. */
  function exitDuel(): void {
    if (!duelActive) {
      return;
    }
    releaseAllDuelGamepadSoftDrop();
    duelScene?.destroy();
    duelScene = null;
    duel = null;
    duelActive = false;
    duelHud.hidden = true;
    duelOverlay.hidden = true;
    touchControls.hidden = false;
    for (const button of touchButtons) {
      button.disabled = false;
    }
    for (const button of difficultyButtons) {
      button.disabled = false;
    }
    sync(undefined, undefined, { skipStorage: true });
    // The hidden duel buttons must not keep focus and swallow single-player
    // shortcuts; return focus to the restored ready primary action.
    blurActiveElement();
    if (engine.currentStatus === 'ready') {
      primaryButton.focus({ preventScroll: true });
    }
  }

  /** Return to the lobby hash; the duel is torn down first in-page. */
  function returnToLobby(): void {
    exitDuel();
    window.location.hash = '#/';
  }


  /** Remove the connection hint when the last controller disconnects. */
  function removeGamepadHint(): void {
    gamepadHint?.remove();
    gamepadHint = null;
  }

  /** Keep exactly one hint while at least one controller stays connected. */
  function syncGamepadHint(): void {
    if (gamepadOrder.length === 0) {
      removeGamepadHint();
      return;
    }
    if (gamepadHint !== null) {
      return;
    }
    const hint = document.createElement('p');
    hint.className = 'tetris-hint tetris-gamepad-hint';
    hint.dataset.testid = 'gamepad-hint';
    hint.textContent = gamepadHintFor('tetris') ?? '';
    panelHint.after(hint);
    gamepadHint = hint;
  }

  /** Duel seat of a connected controller by connection order, or null. */
  function gamepadSeat(index: number): DuelPlayer | null {
    const position = gamepadOrder.indexOf(index);
    if (position === 0) {
      return 'player1';
    }
    if (position === 1) {
      return 'player2';
    }
    return null;
  }

  /** Read a controller's held state without letting a bad source break input. */
  function isGamepadActionHeld(index: number, action: 'down'): boolean {
    try {
      return services.gamepad?.isPressed(index, action) ?? false;
    } catch {
      return false;
    }
  }

  function releaseSingleGamepadSoftDrop(): void {
    if (singleGamepadSoftDrop === null) {
      return;
    }
    singleGamepadSoftDrop = null;
    scene?.setGamepadSoftDrop?.(false);
  }

  function releaseDuelGamepadSoftDrop(index: number): void {
    const player = duelGamepadSoftDrop.get(index);
    if (player === undefined) {
      return;
    }
    duelGamepadSoftDrop.delete(index);
    duelScene?.gamepadAction({ type: 'soft-drop', player, phase: 'release' });
  }

  function releaseAllDuelGamepadSoftDrop(): void {
    for (const index of Array.from(duelGamepadSoftDrop.keys())) {
      releaseDuelGamepadSoftDrop(index);
    }
  }

  /**
   * Reassign held duel soft drops when a controller connects or disconnects.
   * A release always reaches the seat that saw the press, then a still-held
   * controller applies its soft drop to its new seat.
   */
  function reconcileDuelGamepadSoftDrop(): void {
    for (const [index, player] of Array.from(duelGamepadSoftDrop)) {
      const next = gamepadSeat(index);
      if (next === player) {
        continue;
      }
      duelGamepadSoftDrop.delete(index);
      duelScene?.gamepadAction({ type: 'soft-drop', player, phase: 'release' });
      if (next !== null && isGamepadActionHeld(index, 'down')) {
        duelGamepadSoftDrop.set(index, next);
        duelScene?.gamepadAction({
          type: 'soft-drop',
          player: next,
          phase: 'press',
        });
      }
    }
  }

  function reconcileSingleGamepadSoftDrop(): void {
    if (
      singleGamepadSoftDrop !== null &&
      gamepadOrder[0] !== singleGamepadSoftDrop
    ) {
      releaseSingleGamepadSoftDrop();
    }
    const activePad = gamepadOrder[0];
    if (
      singleGamepadSoftDrop === null &&
      activePad !== undefined &&
      isGamepadActionHeld(activePad, 'down')
    ) {
      singleGamepadSoftDrop = activePad;
      performAction('softDrop');
      scene?.setGamepadSoftDrop?.(true);
    }
  }

  function reconcileGamepadSoftDrops(): void {
    if (duelActive) {
      releaseSingleGamepadSoftDrop();
      reconcileDuelGamepadSoftDrop();
    } else {
      releaseAllDuelGamepadSoftDrop();
      reconcileSingleGamepadSoftDrop();
    }
  }

  function removeFromGamepadOrder(index: number): void {
    const position = gamepadOrder.indexOf(index);
    if (position >= 0) {
      gamepadOrder.splice(position, 1);
    }
  }

  function handleGamepadConnection(event: GamepadConnectionEvent): void {
    if (event.connected) {
      if (!gamepadOrder.includes(event.index)) {
        gamepadOrder.push(event.index);
      }
    } else {
      removeFromGamepadOrder(event.index);
    }
    const connected = event.connectedIndices;
    if (Array.isArray(connected)) {
      for (const index of gamepadOrder.slice()) {
        if (!connected.includes(index)) {
          removeFromGamepadOrder(index);
        }
      }
      for (const index of connected) {
        if (!gamepadOrder.includes(index)) {
          gamepadOrder.push(index);
        }
      }
    }
    syncGamepadHint();
    reconcileGamepadSoftDrops();
  }

  function handleSingleGamepadAction(event: GamepadActionEvent): void {
    if (event.action === 'down') {
      if (event.phase === 'press') {
        if (singleGamepadSoftDrop === event.index) {
          return;
        }
        releaseSingleGamepadSoftDrop();
        singleGamepadSoftDrop = event.index;
        // Start / resume or move once as the keyboard does, then hold the
        // scene's soft-drop clock after any reset the action caused.
        performAction('softDrop');
        scene?.setGamepadSoftDrop?.(true);
      } else if (event.phase === 'release') {
        if (singleGamepadSoftDrop === event.index) {
          releaseSingleGamepadSoftDrop();
        }
      }
      return;
    }
    if (event.phase !== 'press') {
      return;
    }
    switch (event.action) {
      case 'left':
        performAction('left');
        break;
      case 'right':
        performAction('right');
        break;
      case 'up':
        performAction('rotate');
        break;
      case 'primary':
        // A mirrors Space: READY starts / resumes and playing hard-drops.
        performAction('hardDrop');
        break;
      case 'restart':
        performAction('restart');
        break;
      case 'pause':
        performAction('pause');
        break;
      default:
        break;
    }
  }

  function handleDuelGamepadAction(
    event: GamepadActionEvent,
    player: DuelPlayer,
  ): void {
    if (event.action === 'down') {
      if (event.phase === 'press') {
        if (duelGamepadSoftDrop.has(event.index)) {
          return;
        }
        duelGamepadSoftDrop.set(event.index, player);
        duelScene?.gamepadAction({
          type: 'soft-drop',
          player,
          phase: 'press',
        });
      } else if (event.phase === 'release') {
        const heldBy = duelGamepadSoftDrop.get(event.index);
        if (heldBy === undefined) {
          return;
        }
        duelGamepadSoftDrop.delete(event.index);
        duelScene?.gamepadAction({
          type: 'soft-drop',
          player: heldBy,
          phase: 'release',
        });
      }
      return;
    }
    if (event.phase !== 'press') {
      return;
    }
    switch (event.action) {
      case 'left':
        duelScene?.gamepadAction({ type: 'move', player, direction: 'left' });
        break;
      case 'right':
        duelScene?.gamepadAction({ type: 'move', player, direction: 'right' });
        break;
      case 'up':
        duelScene?.gamepadAction({ type: 'rotate', player });
        break;
      case 'primary':
        duelScene?.gamepadAction({ type: 'hard-drop', player });
        break;
      default:
        break;
    }
  }

  function handleGamepadEvent(event: GamepadEvent): void {
    if (destroyed) {
      return;
    }
    if (event.type === 'connection') {
      handleGamepadConnection(event);
      return;
    }
    // The runtime emits press and tap together for one physical press; only
    // the press / release edges are acted on so a tap never doubles an action.
    if (event.phase === 'tap') {
      return;
    }
    if (!gamepadOrder.includes(event.index)) {
      try {
        const connected = services.gamepad?.connectedIndices();
        if (Array.isArray(connected) && connected.includes(event.index)) {
          for (const index of connected) {
            if (!gamepadOrder.includes(index)) {
              gamepadOrder.push(index);
            }
          }
          syncGamepadHint();
          reconcileGamepadSoftDrops();
        }
      } catch {
        // An unreadable connected list leaves the controller unseated.
      }
    }
    if (!gamepadOrder.includes(event.index)) {
      return;
    }
    if (duelActive) {
      // Start and Y control the shared duel from any connected controller.
      if (event.action === 'pause' || event.action === 'restart') {
        if (event.phase !== 'press') {
          return;
        }
        duelScene?.gamepadAction(
          event.action === 'pause'
            ? { type: 'pause-toggle' }
            : { type: 'restart' },
        );
        return;
      }
      const player = gamepadSeat(event.index);
      if (player !== null) {
        handleDuelGamepadAction(event, player);
      }
      return;
    }
    if (gamepadOrder[0] !== event.index) {
      return;
    }
    handleSingleGamepadAction(event);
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

  // The delegated listener handles the overlay primary button, panel buttons
  // and every touch key without one listener per element.
  root.addEventListener(
    'click',
    (event) => {
      if (event.target instanceof Element) {
        const difficultyTarget =
          event.target.closest<HTMLButtonElement>('button[data-difficulty]');
        if (difficultyTarget && root.contains(difficultyTarget)) {
          selectDifficulty(difficultyTarget.dataset.difficulty);
          return;
        }
      }
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLButtonElement>('button[data-action]')
          : null;
      if (!target || !root.contains(target)) {
        return;
      }
      const action = target.dataset.action;
      if (action === 'primary') {
        primaryAction();
      } else if (action === 'discard') {
        discardRun();
      } else if (isTetrisAction(action)) {
        performAction(action);
      }
    },
    { signal: listenerSignal },
  );

  const onVisibilityChange = (): void => {
    if (duelActive) {
      return;
    }
    if (document.hidden) {
      pausedByVisibility = engine.currentStatus === 'running';
      if (pausedByVisibility) {
        engine.pause();
        sync();
        // The tab is hidden; announce once when it becomes visible again.
        setText(announcer, '');
      } else {
        // Already paused or not started: still refresh the stored snapshot on
        // this hide boundary as the contract requires.
        persistRun();
      }
      activeRuntime.pause();
      return;
    }
    activeRuntime.resume();
    if (pausedByVisibility) {
      pausedByVisibility = false;
      announce('pause');
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onWindowBlur = (): void => {
    if (duelActive) {
      return;
    }
    if (engine.currentStatus === 'running') {
      engine.pause();
      sync();
    }
  };
  window.addEventListener('blur', onWindowBlur);

  const onPageHide = (): void => {
    if (duelActive) {
      return;
    }
    // last-moment refresh for tab close / navigation; the same snapshot is
    // written by every tick, input and pause, so this never interrupts play.
    persistRun();
  };
  window.addEventListener('pagehide', onPageHide);

  if (debugEnabled()) {
    debugWindow().__playground = {
      gameId: 'tetris',
      getState: () => engine.state,
      getDuelState: readDuelSnapshot,
    };
  }

  // The selector starts disabled in the initial markup; the scene and the
  // delegated listeners above are ready now, so it can become interactive.
  for (const button of difficultyButtons) {
    button.disabled = false;
  }

  sync();

  if (services.gamepad) {
    try {
      unsubscribeGamepad = services.gamepad.subscribe(handleGamepadEvent, {
        gameId: 'tetris',
      });
    } catch {
      unsubscribeGamepad = null;
    }
    // Controllers that were already connected before subscribing may not emit
    // a fresh connection event; seat them in the runtime's reported order.
    try {
      const connected = services.gamepad.connectedIndices();
      if (Array.isArray(connected)) {
        for (const index of connected) {
          if (!gamepadOrder.includes(index)) {
            gamepadOrder.push(index);
          }
        }
      }
    } catch {
      // An unreadable connected list simply shows no hint.
    }
    syncGamepadHint();
    reconcileGamepadSoftDrops();
  }

  return {
    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      unsubscribeGamepad?.();
      unsubscribeGamepad = null;
      releaseSingleGamepadSoftDrop();
      releaseAllDuelGamepadSoftDrop();
      gamepadOrder.length = 0;
      removeGamepadHint();
      clearSettlementActions();
      // Remove these explicitly instead of relying on the abort signal: the
      // shared e2e listener probe tracks add/removeEventListener calls, and
      // signal-driven removal bypasses the patched removeEventListener.
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('pagehide', onPageHide);
      controller.abort();
      window.clearTimeout(readyTimer);
      const debug = debugWindow();
      if (debug.__playground?.gameId === 'tetris') {
        delete debug.__playground;
      }
      duelActive = false;
      duelScene?.destroy();
      duelScene = null;
      duel = null;
      activeScene.destroy();
      activeRuntime.destroy();
    },
  };
}

interface TetrisDebugApi {
  gameId: 'tetris';
  getState: () => TetrisSnapshot;
  /** Read-only duel snapshot; returns `null` outside a duel. */
  readonly getDuelState: () => TetrisDuelSnapshot | null;
}

/**
 * Test seam. The global `__playground` property is also declared for the snake
 * game, so access it through one shared cast instead of merging a conflicting
 * `Window` declaration.
 */
interface TetrisDebugWindow {
  __playground?: TetrisDebugApi;
}

function debugWindow(): TetrisDebugWindow {
  return window as unknown as TetrisDebugWindow;
}

/** Test seam: enabled on the dev server, or with `?debug=1` in a build. */
function debugEnabled(): boolean {
  if (import.meta.env.DEV) {
    return true;
  }
  const query = window.location.hash.split('?')[1];
  return query ? new URLSearchParams(query).has('debug') : false;
}

/** Query string after the hash route, e.g. `#/games/tetris?debug=1&piece=O`. */
function debugParams(): URLSearchParams {
  const hash = window.location.hash;
  const queryIndex = hash.indexOf('?');
  return new URLSearchParams(
    queryIndex >= 0 ? hash.slice(queryIndex + 1) : window.location.search,
  );
}

/** Upper bound for `createSeededRng`, which truncates its input to 32 bits. */
const MAX_DEBUG_SEED = 0xffffffff;

/** Keep a mistyped debug URL from freezing the page for an absurd step count. */
const MAX_DEBUG_TICKS = 100_000;

/** Seed that opens a duel round; a debug `?seed=` pins both players' draws. */
function openingDuelSeed(): number {
  const debugSeed = debugSeedFromHash();
  return debugSeed === undefined ? nextSeed() : debugSeed >>> 0;
}

/** Test seam used to freeze a duel after a fixed number of ticks. */
function debugTicksFromHash(): number | undefined {
  if (!debugEnabled()) {
    return undefined;
  }
  const token = debugParams().get('ticks')?.trim() ?? '';
  if (token === '') {
    return undefined;
  }
  const value = Number(token);
  if (!Number.isInteger(value) || value < 0 || value > MAX_DEBUG_TICKS) {
    return undefined;
  }
  return value;
}

/** Test seam used by tests to pin the piece bag deterministically. */
function debugSeedFromHash(): number | undefined {
  if (!debugEnabled()) {
    return undefined;
  }
  const token = debugParams().get('seed')?.trim() ?? '';
  if (token === '') {
    return undefined;
  }
  const value = Number(token);
  if (!Number.isInteger(value) || value < 0 || value > MAX_DEBUG_SEED) {
    return undefined;
  }
  return value;
}

function debugEngineOptions(): Pick<TetrisEngineOptions, 'initialBoard' | 'initialPiece'> {
  if (!debugEnabled()) {
    return {};
  }
  const params = debugParams();
  const options: { initialBoard?: Board; initialPiece?: TetrominoType } = {};

  const piece = params.get('piece');
  if (piece && isTetrominoType(piece)) {
    options.initialPiece = piece;
  }

  const board = params.get('board');
  if (board) {
    const parsed = parseDebugBoard(board);
    if (parsed) {
      options.initialBoard = parsed;
    }
  }

  return options;
}

/** Comma-separated next-piece queue, or `undefined` when any entry is invalid. */
function parseDebugNext(raw: string | null): readonly TetrominoType[] | undefined {
  if (raw === null) {
    return undefined;
  }
  const pieces: TetrominoType[] = [];
  for (const token of raw.split(',')) {
    const value = token.trim();
    if (!isTetrominoType(value)) {
      return undefined;
    }
    pieces.push(value);
  }
  return pieces;
}

/** Test seam used to pin both players' opening boards, pieces and next queues. */
function debugDuelOptions(): Pick<
  TetrisDuelOptions,
  'initialBoard' | 'initialPiece' | 'nextQueue'
> {
  if (!debugEnabled()) {
    return {};
  }
  const params = debugParams();
  const options: Pick<
    TetrisDuelOptions,
    'initialBoard' | 'initialPiece' | 'nextQueue'
  > = {};
  const initialBoard: Partial<Record<DuelPlayer, Board>> = {};
  const initialPiece: Partial<Record<DuelPlayer, TetrominoType>> = {};
  const nextQueue: Partial<Record<DuelPlayer, readonly TetrominoType[]>> = {};

  const board1 = params.get('p1Board');
  if (board1) {
    const parsed = parseDebugBoard(board1);
    if (parsed) {
      initialBoard.player1 = parsed;
    }
  }
  const board2 = params.get('p2Board');
  if (board2) {
    const parsed = parseDebugBoard(board2);
    if (parsed) {
      initialBoard.player2 = parsed;
    }
  }

  const piece1 = params.get('p1Piece');
  if (piece1 && isTetrominoType(piece1)) {
    initialPiece.player1 = piece1;
  }
  const piece2 = params.get('p2Piece');
  if (piece2 && isTetrominoType(piece2)) {
    initialPiece.player2 = piece2;
  }

  const next1 = parseDebugNext(params.get('p1Next'));
  if (next1) {
    nextQueue.player1 = next1;
  }
  const next2 = parseDebugNext(params.get('p2Next'));
  if (next2) {
    nextQueue.player2 = next2;
  }

  if (Object.keys(initialBoard).length > 0) {
    options.initialBoard = initialBoard;
  }
  if (Object.keys(initialPiece).length > 0) {
    options.initialPiece = initialPiece;
  }
  if (Object.keys(nextQueue).length > 0) {
    options.nextQueue = nextQueue;
  }
  return options;
}

/** Row-major stack with `.` for empty cells and a piece letter for filled ones. */
function parseDebugBoard(raw: string): Board | undefined {
  const rows = raw.split('/');
  if (rows.length !== DEFAULT_TETRIS_CONFIG.height) {
    return undefined;
  }
  const board: (TetrominoType | null)[][] = [];
  for (const row of rows) {
    if (row.length !== DEFAULT_TETRIS_CONFIG.width) {
      return undefined;
    }
    const cells: (TetrominoType | null)[] = [];
    for (const cell of row) {
      if (cell === '.') {
        cells.push(null);
      } else if (isTetrominoType(cell)) {
        cells.push(cell);
      } else {
        return undefined;
      }
    }
    board.push(cells);
  }
  return board;
}

function isTetrominoType(value: string): value is TetrominoType {
  return (TETROMINO_TYPES as readonly string[]).includes(value);
}
