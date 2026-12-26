import { query, setText } from '../../core/dom';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type { GamepadEvent } from '../../core/gamepad';
import { directionFromCode, isEditableTarget } from '../../core/input';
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
import { recordBestScore } from '../../share/best-score-lock';
import {
  gamepadHintFor,
  type GamepadAction,
} from '../../share/gamepad-controls';
import {
  INTERACTIVE_FOCUS_SELECTOR,
  announcerMessageFor,
  keyboardControlFor,
  keyboardKeycapFor,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import {
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
} from '../../share/run-save';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
  parseDifficulty,
  readDifficulty,
  writeDifficulty,
} from '../../share/difficulty';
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
import { resolveDebugSeed } from './debug';
import { difficultyConfigFor } from './difficulty';
import {
  createSeededRng,
  Game2048Engine,
  parseGame2048RunState,
  type Board,
  type Direction,
  type Game2048Options,
  type Game2048RunState,
  type Game2048Snapshot,
} from './engine';
import type { Game2048Scene } from './scene';
import './2048.css';

const READY_TIMEOUT_MS = 12_000;
const SWIPE_THRESHOLD = 24;

/** Shared 2048 codes shown together as the direction swipe row. */
const DIRECTION_KEYCAP_CODES: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);

/**
 * Visible WASD order for the direction row. Labels still come from the shared
 * contract, but the panel keeps its established W A S D layout instead of
 * adopting the contract's W S A D listing order.
 */
const DIRECTION_LETTER_CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD'] as const;

/**
 * Render shared keycap labels tagged with their source `KeyboardEvent.code`,
 * matching the other game panels; copy comes only from the shared contract.
 */
function keycapsHtml(codes: readonly string[], separator = ''): string {
  return codes
    .map(
      (code) =>
        `<kbd data-code="${code}">${keyboardKeycapFor('2048', code) ?? ''}</kbd>`,
    )
    .join(separator);
}

/**
 * Build the operation panel from the shared 2048 keyboard contract.
 *
 * Every `<kbd>` label is looked up through `keyboardKeycapFor` for the codes
 * returned by `keyboardKeycapsFor('2048')`, and every key-driven row's action
 * copy comes from the same shared control, so the panel cannot drift from the
 * documented key table. The direction row keeps the existing combined wording
 * and pointer row.
 */
function keyboardPanelHtml(): string {
  const keycaps = keyboardKeycapsFor('2048');
  const directionCodes = keycaps
    .filter((entry) => DIRECTION_KEYCAP_CODES.has(entry.code))
    .map((entry) => entry.code);
  const arrowCodes = directionCodes.filter((code) => code.startsWith('Arrow'));
  const letterCodes = DIRECTION_LETTER_CODES.filter((code) =>
    directionCodes.includes(code),
  );
  const divider = '<span class="key-divider">/</span>';
  const directionKeys = `${keycapsHtml(arrowCodes)}${
    arrowCodes.length > 0 && letterCodes.length > 0 ? divider : ''
  }${keycapsHtml(letterCodes)}`;
  const rows: string[] = [];
  if (directionCodes.length > 0) {
    rows.push(`<div>
              <dt>${directionKeys}</dt>
              <dd>滑动并合并</dd>
            </div>`);
  }
  rows.push(
    `<div><dt><span class="pointer-glyph" aria-hidden="true"></span> 触屏</dt><dd>在棋盘上滑动</dd></div>`,
  );
  const actionGroups = new Map<string, string[]>();
  for (const { code } of keycaps) {
    if (DIRECTION_KEYCAP_CODES.has(code)) {
      continue;
    }
    const action = keyboardControlFor('2048', code)?.action;
    if (action === undefined) {
      continue;
    }
    const group = actionGroups.get(action) ?? [];
    group.push(code);
    actionGroups.set(action, group);
  }
  for (const [action, codes] of actionGroups) {
    rows.push(
      `<div><dt>${keycapsHtml(codes, divider)}</dt><dd>${action}</dd></div>`,
    );
  }
  return rows.join('\n            ');
}

const DIFFICULTY_SELECTOR_HTML = `
        <div class="panel-card game-2048-difficulty" data-testid="difficulty-selector"
          role="group" aria-labelledby="game-2048-difficulty-title">
          <p class="panel-kicker">DIFFICULTY</p>
          <h2 id="game-2048-difficulty-title">难度</h2>
          <div class="game-2048-difficulty-buttons">
            ${DIFFICULTY_TIERS.map(
              (tier) => `<button class="button button--ghost game-2048-difficulty-button"
              type="button" data-difficulty="${tier}" aria-pressed="false">${DIFFICULTY_LABELS[tier]}</button>`,
            ).join('\n            ')}
          </div>
        </div>
`;

const VIEW_HTML = `
  <section class="game-2048" data-testid="2048-game" data-status="loading">
    <div class="game-heading">
      <a class="back-link" href="#/">
        <span aria-hidden="true">←</span> 返回大厅
      </a>
      <div class="game-heading-copy">
        <p class="eyebrow"><span class="status-dot" aria-hidden="true"></span> 2D · 益智 · Canvas 2D</p>
        <h1>2048 <span>Twenty Forty-Eight</span></h1>
      </div>
      <dl class="game-2048-hud" aria-label="游戏数据">
        <div class="game-2048-stat">
          <dt>得分</dt>
          <dd data-testid="score">0</dd>
        </div>
        <div class="game-2048-stat">
          <dt>最高分</dt>
          <dd data-testid="best">0</dd>
        </div>
        <div class="game-2048-stat">
          <dt>状态</dt>
          <dd data-testid="status">准备开始</dd>
        </div>
      </dl>
    </div>

    <div class="game-2048-layout">
      <div class="game-2048-main">
        <div class="game-2048-stage" data-testid="2048-stage">
          <div class="game-2048-board" data-testid="2048-board"></div>
          <div class="game-2048-overlay" data-testid="overlay" role="group" aria-labelledby="game-2048-overlay-title">
            <div class="game-2048-overlay-card">
              <p class="panel-kicker" data-testid="overlay-kicker">LOADING</p>
              <h2 id="game-2048-overlay-title" data-testid="overlay-title">正在准备棋盘</h2>
              <p class="game-2048-overlay-body" data-testid="overlay-body">
                引擎加载中，马上开始。
              </p>
              <p class="game-2048-overlay-score" data-testid="overlay-score" hidden></p>
              <div class="game-2048-overlay-actions" data-testid="overlay-actions">
                <button class="button button--primary" type="button" data-action="primary" disabled>
                  开始游戏
                </button>
                <button class="button button--ghost" type="button" data-action="run-discard"
                  data-testid="run-discard" hidden>重新开始</button>
              </div>
            </div>
          </div>
        </div>

        <p class="game-2048-swipe-hint" data-testid="swipe-hint">
          在棋盘上向任意方向滑动，相同数字相撞会合并。
        </p>
      </div>

      <aside class="game-2048-panel" aria-label="操作与状态">
        <div class="panel-card">
          <p class="panel-kicker">CONTROLS</p>
          <h2>操作</h2>
          <dl class="control-list">
            ${keyboardPanelHtml()}
          </dl>
        </div>

        <div class="panel-card">
          <p class="panel-kicker">STATUS</p>
          <h2>本局</h2>
          <p class="game-2048-row"><span>最大方块</span><strong data-testid="max-tile">0</strong></p>
          <div class="panel-actions">
            <button class="button button--ghost" type="button" data-action="restart"
              data-testid="restart-button" disabled>重开</button>
          </div>
        </div>

        ${DIFFICULTY_SELECTOR_HTML}

        <p class="game-2048-hint">
          每步都会在空格生成 2 或 4。填满且无法合并时结束，最高分保存在本机。
        </p>
        <p class="sr-only" data-testid="announcer" aria-live="polite"></p>
      </aside>
    </div>
  </section>
`;

/** Engine snapshot plus the seed that drove this opening through the debug seam. */
interface Game2048DebugState extends Game2048Snapshot {
  readonly seed: number;
}

interface Game2048DebugApi {
  gameId: '2048';
  getState: () => Game2048DebugState;
  /** Test seam: destroy the mount without waiting for a route change. */
  destroy: () => void;
}

/**
 * Test seam. `window.__playground` is also declared for the snake game, so use
 * one local cast instead of merging a conflicting global declaration.
 */
interface Game2048DebugWindow {
  __playground?: Game2048DebugApi;
}

function debugWindow(): Game2048DebugWindow {
  return window as unknown as Game2048DebugWindow;
}

function nextSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/** Test seam: enabled on the dev server, or with `?debug=1` in a build. */
function debugEnabled(): boolean {
  if (import.meta.env.DEV) {
    return true;
  }
  const query = window.location.hash.split('?')[1];
  return query ? new URLSearchParams(query).has('debug') : false;
}

/** Query string after the hash route, e.g. `#/games/2048?debug=1&board=...`. */
function debugParams(): URLSearchParams {
  const hash = window.location.hash;
  const queryIndex = hash.indexOf('?');
  return new URLSearchParams(
    queryIndex >= 0 ? hash.slice(queryIndex + 1) : window.location.search,
  );
}

/**
 * Deterministic debug options. With `?debug=1` a `board` parameter replaces
 * the random starting layout. The seed itself is resolved once by
 * {@link openingSeed}, so this function and the engine share one value.
 */
function debugEngineOptions(): Pick<Game2048Options, 'initialBoard'> {
  if (!debugEnabled()) {
    return {};
  }
  const raw = debugParams().get('board');
  const board = raw ? parseDebugBoard(raw) : undefined;
  return board ? { initialBoard: board } : {};
}

/**
 * Row-major board: `/` separates rows, `,` separates cells and `.` is empty,
 * e.g. `2,2,.,./.,.,.,./.,.,.,./.,.,.,.`. Values must be positive powers of two.
 */
function parseDebugBoard(raw: string): Board | undefined {
  const rows = raw.split('/');
  if (rows.length !== 4) {
    return undefined;
  }

  const board: (number | null)[][] = [];
  for (const row of rows) {
    const cells = row.split(',');
    if (cells.length !== 4) {
      return undefined;
    }
    const parsedRow: (number | null)[] = [];
    for (const cell of cells) {
      if (cell === '' || cell === '.') {
        parsedRow.push(null);
        continue;
      }
      const value = Number(cell);
      if (!Number.isInteger(value) || value < 2) {
        return undefined;
      }
      const exponent = Math.log2(value);
      if (!Number.isInteger(exponent)) {
        return undefined;
      }
      parsedRow.push(value);
    }
    board.push(parsedRow);
  }

  if (!board.some((row) => row.some((value) => value !== null))) {
    return undefined;
  }
  return board;
}

/**
 * Seed that actually opens this round.
 *
 * A challenge `start` replaces both the default `Date.now()` / `Math.random()`
 * seed and the debug `?seed=` value with the challenge seed, so the same start
 * always opens the same board. Inside the debug seam a missing or invalid
 * `seed` falls back to 1; a normal round draws a fresh random seed once at
 * mount.
 *
 * The settlement link records this exact value, so a friend reopening the
 * challenge gets the same opening board instead of a new random one. Every
 * path is normalized to the codec's uint32 range (the engine applies the same
 * `>>> 0`, so openings are unchanged), which keeps the link encodable even for
 * a debug `?seed=` such as `-3` or `1.5`.
 */
function openingSeed(start: GameStart | undefined): number {
  if (start) {
    return start.seed >>> 0;
  }
  if (debugEnabled()) {
    return resolveDebugSeed(debugParams().get('seed')) >>> 0;
  }
  return nextSeed() >>> 0;
}

/**
 * Build an engine from the resolved seed and the current difficulty tier.
 *
 * Only the tier's `fourChance` and `initialTiles` are applied; the 4x4 board,
 * scoring and spawn-position rules stay unchanged. The optional debug board
 * still overrides the random starting tiles.
 */
function createEngine(
  seed: number,
  difficulty: ChallengeDifficulty,
): Game2048Engine {
  const config = difficultyConfigFor(difficulty);
  return new Game2048Engine({
    ...debugEngineOptions(),
    fourChance: config.fourChance,
    initialTiles: config.initialTiles,
    rng: createSeededRng(seed),
  });
}

/**
 * Difficulty of the round this mount opens with.
 *
 * A `start` round (challenge / daily) owns its tier from `start.config` and
 * never reads the local preference; an ordinary round reads the saved 2048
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
  return readDifficulty(services.storage, '2048');
}

function maxTileOf(state: Game2048Snapshot): number {
  let max = 0;
  for (const row of state.board) {
    for (const value of row) {
      if (value !== null && value > max) {
        max = value;
      }
    }
  }
  return max;
}

function bindSwipe(
  target: HTMLElement,
  onDirection: (direction: Direction) => void,
  listenerSignal: AbortSignal,
): void {
  let origin: { readonly pointerId: number; readonly x: number; readonly y: number } | null = null;

  target.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isPrimary) {
        return;
      }
      // Let buttons and links keep their normal click behaviour; the overlay's
      // start button is inside the stage.
      if (event.target instanceof Element && event.target.closest('button, a')) {
        origin = null;
        return;
      }
      origin = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is a best-effort enhancement for drags leaving the stage.
      }
    },
    { signal: listenerSignal },
  );

  target.addEventListener(
    'pointerup',
    (event) => {
      if (!origin || event.pointerId !== origin.pointerId) {
        return;
      }
      const dx = event.clientX - origin.x;
      const dy = event.clientY - origin.y;
      origin = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) {
        return;
      }
      if (Math.abs(dx) > Math.abs(dy)) {
        onDirection(dx > 0 ? 'right' : 'left');
      } else {
        onDirection(dy > 0 ? 'down' : 'up');
      }
    },
    { signal: listenerSignal },
  );

  const clearOrigin = (event: PointerEvent): void => {
    if (origin?.pointerId === event.pointerId) {
      origin = null;
    }
  };
  target.addEventListener('pointercancel', clearOrigin, { signal: listenerSignal });
  target.addEventListener('lostpointercapture', clearOrigin, { signal: listenerSignal });
}

const GAME_2048_STORED_RUN_VERSION = 1;

/** Complete persisted round state for 2048, including its tier and seed. */
interface Game2048StoredRunState {
  readonly version: typeof GAME_2048_STORED_RUN_VERSION;
  readonly difficulty: ChallengeDifficulty;
  readonly seed: number;
  readonly engine: Game2048RunState;
}

/** Validate one untrusted `<2048>.run` state; only unfinished rounds resume. */
function validateGame2048StoredRunState(
  value: unknown,
): Game2048StoredRunState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.version !== GAME_2048_STORED_RUN_VERSION) {
    return null;
  }
  const difficulty = record.difficulty;
  if (
    typeof difficulty !== 'string' ||
    !(DIFFICULTY_TIERS as readonly string[]).includes(difficulty)
  ) {
    return null;
  }
  const seed = record.seed;
  if (
    typeof seed !== 'number' ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffff_ffff
  ) {
    return null;
  }
  const engine = parseGame2048RunState(record.engine);
  if (engine === null || engine.status !== 'playing') {
    return null;
  }
  const config = difficultyConfigFor(difficulty as ChallengeDifficulty);
  if (
    engine.fourChance !== config.fourChance ||
    engine.initialTiles !== config.initialTiles
  ) {
    return null;
  }
  return {
    version: GAME_2048_STORED_RUN_VERSION,
    difficulty: difficulty as ChallengeDifficulty,
    seed,
    engine,
  };
}

export async function mount2048(
  root: HTMLElement,
  services: GameServices,
  mountSignal: AbortSignal,
  start?: GameStart,
): Promise<GameHandle> {
  if (mountSignal.aborted) {
    throw abortError();
  }
  root.innerHTML = VIEW_HTML;

  const gameRoot = query<HTMLElement>(root, '[data-testid="2048-game"]');
  const boardElement = query<HTMLElement>(root, '[data-testid="2048-board"]');
  const stageElement = query<HTMLElement>(root, '[data-testid="2048-stage"]');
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
  const discardButton = query<HTMLButtonElement>(root, '[data-testid="run-discard"]');
  const restartButton = query<HTMLButtonElement>(root, '[data-testid="restart-button"]');
  const scoreElement = query<HTMLElement>(root, '[data-testid="score"]');
  const bestElement = query<HTMLElement>(root, '[data-testid="best"]');
  const statusElement = query<HTMLElement>(root, '[data-testid="status"]');
  const maxTileElement = query<HTMLElement>(root, '[data-testid="max-tile"]');
  const announcer = query<HTMLElement>(root, '[data-testid="announcer"]');
  const gamepadHintAnchor = query<HTMLElement>(root, '.game-2048-hint');
  const difficultyButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] [data-difficulty]',
    ),
  );

  /**
   * Tier used by the current round. An ordinary mount reads the local
   * preference; a `start` round takes its own tier for this round without
   * reading or writing the preference. A resumable saved round owns its tier
   * instead, so the ready prompt matches the round it restores. An explicit
   * switch always remembers the new choice and restarts the round.
   */
  let currentDifficulty = initialDifficulty(services, start);
  /**
   * Local `YYYY-MM-DD` key of the daily round that opened this mount, if any.
   * It is fixed for the whole mount, so a restart or a repeated settlement of
   * the same day keeps writing to the same daily record.
   */
  const dailyDate = start?.daily ?? null;
  /**
   * Resume-save mode for this mount: `normal` / `daily` read and write
   * `<2048>.run`; a challenge or ghost round returns `null` and never touches
   * the key. Only an envelope matching this mode and daily date may resume.
   */
  const runSaveMode = runSaveModeForStart(start);
  const runSaveExpected =
    runSaveMode === 'daily'
      ? { mode: 'daily' as const, daily: dailyDate ?? undefined }
      : runSaveMode === 'normal'
        ? { mode: 'normal' as const }
        : undefined;
  let pendingResume: Game2048StoredRunState | null = null;
  if (runSaveMode !== null) {
    const saved = readRunSave<Game2048StoredRunState>(
      services.storage,
      '2048',
      validateGame2048StoredRunState,
      runSaveExpected,
    );
    pendingResume = saved ? saved.state : null;
  }
  if (pendingResume !== null) {
    // The saved round owns its tier, so the selector, best score and opening
    // engine show the restored difficulty while the resume choice is on screen.
    currentDifficulty = pendingResume.difficulty;
  }
  /**
   * Seed of the round currently on screen: the mount seed until the player
   * restarts, then the fresh seed drawn for each restarted round. The
   * settlement link and the debug snapshot both read this live value, so they
   * always describe the board the player is looking at.
   */
  let roundSeed = openingSeed(start);
  let engine = createEngine(roundSeed, currentDifficulty);
  /** Start configuration carried by this round's challenge link. */
  let roundConfig: ChallengeStartConfig = { difficulty: currentDifficulty };
  /** Friend's card from the link that opened this round, if any. */
  const friendCard = start?.challenge?.card ?? null;
  /** Whether this round has really begun and should keep syncing its save. */
  let runSaveActive = false;
  /** Last written round fingerprint, so unchanged syncs do not rewrite. */
  let lastSavedFingerprint: string | null = null;

  let started = false;
  /**
   * View-level pause for the keyboard pause shortcut. 2048 is turn-based and
   * its persisted run format stays unchanged, so pausing only locks board
   * input and announces the state; it never alters the engine or a saved run.
   */
  let paused = false;
  let best = readBestScore(services.storage, '2048', currentDifficulty);
  /** Set when this mount is destroyed so late lock callbacks do nothing. */
  let destroyed = false;
  /**
   * Identity of the current run/round. Restarting, starting and switching
   * tiers advance it so a best-score write from an earlier round can never
   * overwrite the new round's HUD or new-record flag when it completes.
   */
  let runToken = 0;
  /** Record shown when the current run starts, for the settlement copy. */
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
  interface PendingBestWrite {
    readonly score: number;
    readonly difficulty: ChallengeDifficulty;
    readonly token: number;
  }
  /**
   * Asynchronous best-score writes that have been started but not settled yet.
   * An equal stored value is this run's own write while its entry is pending,
   * not another tab's tie.
   */
  const pendingBestWrites: PendingBestWrite[] = [];
  let lastStatus = engine.currentStatus;
  let scene: Game2048Scene | null = null;
  let reportSaveAction: ReportSaveAction | null = null;
  let achievementSettlement: HTMLElement | null = null;
  let challengeSettlement: ChallengeSettlement | null = null;
  /** The single connection hint; present only while a controller is connected. */
  let gamepadHintElement: HTMLElement | null = null;
  const gamepadHintText = gamepadHintFor('2048');

  const controller = new AbortController();
  const listenerSignal = controller.signal;
  const onMountAbort = (): void => controller.abort();
  mountSignal.addEventListener('abort', onMountAbort, { once: true });

  function syncDifficultySelector(): void {
    for (const button of difficultyButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.difficulty === currentDifficulty),
      );
    }
  }

  /**
   * Start the serialised best-score write for one new in-memory maximum.
   *
   * The write runs through the shared Web Locks path, so it can settle after
   * the sync that requested it. Its completion is reconciled against the
   * captured tier and round; a stale round, tier switch, later score or
   * destroyed view can never overwrite the current HUD or new-record flag.
   */
  function persistBestScore(
    score: number,
    difficulty: ChallengeDifficulty,
    token: number,
  ): void {
    const pending: PendingBestWrite = { score, difficulty, token };
    pendingBestWrites.push(pending);
    const settle = (recorded: boolean): void => {
      const index = pendingBestWrites.indexOf(pending);
      if (index >= 0) {
        pendingBestWrites.splice(index, 1);
      }
      applyBestScoreWrite(score, difficulty, token, recorded);
    };
    void recordBestScore(services.storage, '2048', difficulty, score).then(
      settle,
      () => settle(false),
    );
  }

  /**
   * Reconcile one completed asynchronous write with the current round.
   *
   * Only a write from the same tier can affect the on-screen record. A write
   * from an earlier round in the same tier may still raise the HUD to the
   * stored record, but it is never attributed to the new round's own write.
   */
  function applyBestScoreWrite(
    score: number,
    difficulty: ChallengeDifficulty,
    token: number,
    recorded: boolean,
  ): void {
    if (destroyed || difficulty !== currentDifficulty) {
      return;
    }
    const storedBest = readBestScore(services.storage, '2048', difficulty);
    const stateScore = engine.state.score;
    // Defensive isolation for a stale round's settle. The score-mismatch path
    // below would reach the same final HUD and new-record state, but this
    // guard also keeps the stale settle from touching this round's recorded
    // score or clearing its optimistic new-record flag while this round's own
    // write is still pending.
    if (token !== runToken) {
      if (storedBest > best) {
        best = storedBest;
      }
      if (storedBest > stateScore) {
        runRaisedBest = false;
      }
      sync();
      return;
    }
    if (recorded) {
      runRecordedBest = Math.max(runRecordedBest, score);
    }
    if (stateScore !== score) {
      // A higher score arrived while this write was queued. The stored record
      // still wins when another tab raised it above the current score, while
      // the in-flight write for the new maximum owns the new-record flag.
      if (storedBest > best) {
        best = storedBest;
      }
      if (storedBest > stateScore) {
        runRaisedBest = false;
      }
      sync();
      return;
    }
    if (storedBest > score) {
      best = storedBest;
      runRaisedBest = false;
    } else if (recorded || storedBest < score) {
      best = score;
      runRaisedBest = true;
    } else {
      // Another tab holds exactly this score, so this run only tied it.
      best = storedBest;
      runRaisedBest = false;
    }
    sync();
  }

  function sync(): void {
    const state = engine.state;
    const maxTile = maxTileOf(state);
    const settled = state.status === 'gameover';
    if (settled) {
      paused = false;
    }

    // Reconcile with storage on every sync, not only when the score grows:
    // another tab can raise this tier's record after this run already wrote its
    // own best, and the HUD / settlement must then follow the stored value
    // instead of keeping a stale in-memory best and new-record flag.
    const storedBest = readBestScore(
      services.storage,
      '2048',
      currentDifficulty,
    );
    const standingBest = Math.max(best, storedBest);
    if (state.score > standingBest) {
      // The HUD, settlement copy and new-record check always follow the
      // in-memory best immediately, even while the asynchronous write is
      // pending or storage is unavailable (private mode, quota). Persistence is
      // attempted once per new in-memory maximum, not on every sync; the stored
      // value stays authoritative across restarts.
      best = state.score;
      runRaisedBest = true;
      persistBestScore(state.score, currentDifficulty, runToken);
    } else {
      best = standingBest;
      // Keep the flag when storage merely equals the score this run wrote
      // itself, including while that asynchronous write is still pending; a
      // higher stored record, or an equal one after this run's write failed,
      // belongs to another tab and is only a tie.
      const ownWritePending = pendingBestWrites.some(
        (write) =>
          write.token === runToken &&
          write.difficulty === currentDifficulty &&
          write.score === state.score,
      );
      if (
        storedBest > state.score ||
        (storedBest === state.score &&
          runRecordedBest !== state.score &&
          !ownWritePending)
      ) {
        runRaisedBest = false;
      }
    }

    gameRoot.dataset.status = settled
      ? 'gameover'
      : started
        ? paused
          ? 'paused'
          : 'playing'
        : 'ready';
    setText(scoreElement, String(state.score));
    setText(bestElement, String(best));
    setText(maxTileElement, String(maxTile));
    setText(
      statusElement,
      settled ? '已结束' : started ? (paused ? '已暂停' : '进行中') : '准备开始',
    );
    syncDifficultySelector();
    scene?.render(state);

    const showResume = !started && !settled && pendingResume !== null;
    if (showResume) {
      primaryButton.dataset.testid = 'run-resume';
      discardButton.hidden = false;
      gameRoot.dataset.runSave = 'resume';
    } else {
      delete primaryButton.dataset.testid;
      discardButton.hidden = true;
      delete gameRoot.dataset.runSave;
    }

    restartButton.disabled = !started;
    overlay.hidden = started && !settled;
    primaryButton.disabled = false;

    if (!started && !settled) {
      setText(overlayKicker, 'READY');
      setText(overlayTitle, '合并出 2048');
      setText(overlayBody, '方向键 / WASD 滑动，或在棋盘上滑动；相同数字相撞会合并。');
      overlayScore.hidden = true;
      setText(primaryButton, showResume ? '继续上一局' : '开始游戏');
    } else if (settled) {
      const isNewRecord =
        state.score > runStartBest &&
        state.score > 0 &&
        runRaisedBest;
      setText(overlayKicker, 'GAME OVER');
      setText(overlayTitle, isNewRecord ? '新纪录！' : '无路可走');
      setText(
        overlayBody,
        isNewRecord
          ? '这局刷新了你的最高分。'
          : '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
      );
      setText(
        overlayScore,
        `本局 ${state.score} 分 · 最高 ${best} 分 · 最大方块 ${maxTile}`,
      );
      overlayScore.hidden = false;
      setText(primaryButton, '再来一局');
    }

    // The settlement actions exist only while the game-over overlay is visible
    // and are created once per settled run: a second sync in the same run
    // (e.g. the first direction key on an already-unmovable starting board)
    // must not create a second button or refresh the settlement time.
    if (settled) {
      ensureSettlementActions(state);
    } else {
      clearSettlementActions();
    }

    if (runSaveMode !== null) {
      if (settled) {
        if (runSaveActive || pendingResume !== null) {
          clearStoredRunSave();
        }
        runSaveActive = false;
        pendingResume = null;
      } else if (runSaveActive) {
        writeCurrentRunSave();
      }
    }

    if (state.status !== lastStatus) {
      announce(state.status);
      lastStatus = state.status;
      if (settled) {
        primaryButton.focus({ preventScroll: true });
      }
    }
  }

  function announce(status: Game2048Snapshot['status']): void {
    if (status === 'gameover') {
      setText(announcer, announcerMessageFor('2048', 'end'));
    }
  }

  /**
   * Build the report summary, the shared save action, the "发起挑战" action and
   * one report-history record for the first sync that observes this run's
   * game-over state. The settlement time is read here and nowhere else, so
   * repeated syncs keep the same time label and cannot append a second record.
   *
   * The challenge link is encoded from this run's own card plus the seed of the
   * current round and the start configuration; a friend's card, when the round
   * came from a challenge link, adds the comparison block.
   */
  function ensureSettlementActions(state: Game2048Snapshot): void {
    if (reportSaveAction !== null) {
      return;
    }
    const settledAt = new Date();
    const summary = toReportSummary(
      '2048',
      state,
      formatReportTimeLabel(settledAt),
    );
    const action = createReportSaveAction(summary, { announcer });
    reportSaveAction = action;
    overlayActions.append(action.element);
    // Snapshot the achievement progress before the settlement writes so the
    // feedback block can list exactly what this round unlocked. A failed read
    // silently hides the feedback and never blocks the existing writes.
    const achievementBefore = readAchievementSnapshot();
    // Record the history before building the optional challenge action, so a
    // link problem can never lose the finished run's report record.
    recordReportCard(summary, services.storage, settledAt.getTime());
    // Only a round opened from a daily link writes the daily check-in. The
    // daily record store keeps the first write for a date, so a restart or a
    // repeated settlement can never change that day's record.
    if (dailyDate !== null) {
      recordDaily(dailyDate, '2048', summary, services.storage);
    }
    const achievementAfter = readAchievementSnapshot();
    if (
      achievementBefore !== null &&
      achievementAfter !== null &&
      hasRecordedAchievementProgress(achievementAfter)
    ) {
      try {
        const feedback = createAchievementSettlement(
          achievementBefore,
          achievementAfter,
        );
        achievementSettlement = feedback;
        overlayActions.append(feedback);
      } catch {
        achievementSettlement = null;
      }
    }
    const challenge = createChallengeSettlement({
      gameId: '2048',
      seed: roundSeed,
      config: roundConfig,
      card: summary,
      friendCard,
    });
    challengeSettlement = challenge;
    overlayActions.append(challenge.element);
  }

  /**
   * Read one achievement snapshot, or `null` when the read fails.
   *
   * The shared snapshot reader reports a failed backing-store read as
   * `status: 'failed'`; an unexpected throw is treated the same way. Either
   * failure hides the feedback while save, challenge and best-score writes
   * still proceed.
   */
  function readAchievementSnapshot(): AchievementProgress | null {
    try {
      const snapshot = readAchievementProgressSnapshot(services.storage);
      return snapshot.status === 'failed' ? null : snapshot.progress;
    } catch {
      return null;
    }
  }

  /** Remove the finished run's actions when leaving the game-over state. */
  function clearSettlementActions(): void {
    reportSaveAction?.element.remove();
    reportSaveAction = null;
    achievementSettlement?.remove();
    achievementSettlement = null;
    challengeSettlement?.element.remove();
    challengeSettlement = null;
  }

  /**
   * Write the current playing round to `<2048>.run`; never for challenge.
   * With `force` the same state is still rewritten, refreshing `savedAt` on
   * pause / page hide; ordinary state syncs skip an unchanged snapshot.
   */
  function writeCurrentRunSave(force = false): void {
    if (runSaveMode === null || !runSaveActive) {
      return;
    }
    try {
      const state = engine.snapshotRunState();
      if (state.status !== 'playing') {
        return;
      }
      const storedState: Game2048StoredRunState = {
        version: GAME_2048_STORED_RUN_VERSION,
        difficulty: currentDifficulty,
        seed: roundSeed,
        engine: state,
      };
      const fingerprint = JSON.stringify(storedState);
      if (!force && fingerprint === lastSavedFingerprint) {
        return;
      }
      const written = writeRunSave(services.storage, '2048', {
        mode: runSaveMode,
        ...(runSaveMode === 'daily' && dailyDate !== null
          ? { daily: dailyDate }
          : {}),
        savedAt: Date.now(),
        state: storedState,
      });
      if (written) {
        lastSavedFingerprint = fingerprint;
      }
    } catch {
      // Save persistence is best-effort and never interrupts play.
    }
  }

  /** Remove only this game's resume key; challenge rounds never call it. */
  function clearStoredRunSave(): void {
    if (runSaveMode !== null) {
      clearRunSave(services.storage, '2048');
    }
    lastSavedFingerprint = null;
  }

  /** Restore the saved round exactly as it was left and keep playing. */
  function resumeRun(): void {
    const saved = pendingResume;
    if (saved === null || started) {
      return;
    }
    blurActiveElement();
    pendingResume = null;
    currentDifficulty = saved.difficulty;
    roundSeed = saved.seed >>> 0;
    roundConfig = { difficulty: currentDifficulty };
    engine = Game2048Engine.fromRunState(saved.engine);
    best = readBestScore(services.storage, '2048', currentDifficulty);
    runToken += 1;
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
    started = true;
    runSaveActive = true;
    lastStatus = engine.currentStatus;
    paused = false;
    setText(announcer, announcerMessageFor('2048', 'resume'));
    services.audio.unlock();
    services.audio.play('start');
    sync();
  }

  /** Delete the saved round and immediately open a fresh one. */
  function discardRun(): void {
    if (pendingResume === null || runSaveMode === null) {
      return;
    }
    pendingResume = null;
    runSaveActive = false;
    clearStoredRunSave();
    startRun();
  }

  function startRun(): void {
    blurActiveElement();
    started = true;
    paused = false;
    runToken += 1;
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
    setText(announcer, announcerMessageFor('2048', 'start'));
    services.audio.unlock();
    services.audio.play('start');
    sync();
  }

  function restartRun(): void {
    blurActiveElement();
    // Clear before the engine reset: a debug board that is already finished
    // would otherwise make the post-restart sync keep the old action and its
    // first settlement time.
    clearSettlementActions();
    pendingResume = null;
    runSaveActive = false;
    clearStoredRunSave();
    // Every restart is a new round: draw a fresh uint32 seed and rebuild the
    // engine RNG from it. The settlement link then reproduces the board this
    // restart actually opened instead of continuing the previous RNG stream.
    // The engine keeps the current difficulty tier across restarts.
    roundSeed = nextSeed();
    engine.restart(roundSeed);
    roundConfig = { difficulty: currentDifficulty };
    runToken += 1;
    best = readBestScore(services.storage, '2048', currentDifficulty);
    started = true;
    paused = false;
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
    setText(announcer, announcerMessageFor('2048', 'restart'));
    services.audio.unlock();
    services.audio.play('start');
    sync();
  }

  function selectDifficulty(raw: string | undefined): void {
    const next = parseDifficulty(raw);
    if (next === currentDifficulty) {
      return;
    }
    // An explicit selector click always remembers the preference, including
    // inside a challenge or daily round. Merely entering or finishing a `start`
    // round never writes the saved choice.
    writeDifficulty(services.storage, '2048', next);
    pendingResume = null;
    runSaveActive = false;
    paused = false;
    clearStoredRunSave();
    currentDifficulty = next;
    roundConfig = { difficulty: currentDifficulty };
    runToken += 1;
    best = readBestScore(services.storage, '2048', currentDifficulty);
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
    // Clear before rebuilding the engine so a finished run's settlement
    // actions and first settlement time cannot leak into the new tier.
    clearSettlementActions();
    if (started) {
      // A started round switches tier exactly like a restart: fresh seed,
      // score back to zero and the new tier's starting layout.
      roundSeed = nextSeed();
      engine = createEngine(roundSeed, currentDifficulty);
      setText(announcer, '难度已切换，游戏重新开始');
      services.audio.unlock();
      services.audio.play('start');
    } else {
      // Still on the ready screen: rebuild the opening board for the new tier
      // but do not start playing just because the tier changed.
      engine = createEngine(roundSeed, currentDifficulty);
    }
    sync();
  }

  /**
   * Begin the round from READY: continue a valid saved round when one is
   * waiting, otherwise start a fresh round. Input and the primary button share
   * this so a direction key, swipe or R can never discard a pending save.
   */
  function resumeOrStart(): void {
    if (pendingResume !== null && engine.currentStatus === 'playing') {
      resumeRun();
    } else {
      startRun();
    }
  }

  function primaryAction(): void {
    if (engine.currentStatus === 'gameover') {
      restartRun();
    } else if (!started) {
      resumeOrStart();
    }
  }

  function performMove(direction: Direction): void {
    if (paused) {
      return;
    }
    if (!started) {
      resumeOrStart();
    }
    if (engine.currentStatus !== 'playing') {
      return;
    }
    services.audio.unlock();
    const result = engine.move(direction);
    if (result.moved && runSaveMode !== null) {
      // The first valid move really starts the round; from here every state
      // change refreshes the saved snapshot.
      runSaveActive = true;
    }
    // One semantic sound per move: a finished run wins over the merge/slide
    // feedback, and a no-op direction stays silent.
    if (result.gameOver) {
      services.audio.play('gameOver');
    } else if (result.moved) {
      services.audio.play(result.mergedTiles.length > 0 ? 'merge' : 'slide');
    }
    sync();
  }

  /** Pause the current round and announce it; no-op outside active play. */
  function pauseGame(): void {
    if (!started || engine.currentStatus !== 'playing' || paused) {
      return;
    }
    paused = true;
    setText(announcer, announcerMessageFor('2048', 'pause'));
    sync();
  }

  /** Resume a paused round without restarting or changing its saved state. */
  function resumeGame(): void {
    if (!paused) {
      return;
    }
    paused = false;
    setText(announcer, announcerMessageFor('2048', 'resume'));
    sync();
  }

  function togglePause(): void {
    if (paused) {
      resumeGame();
    } else {
      pauseGame();
    }
  }

  /**
   * Render or remove the single connection hint. The element exists only while
   * at least one controller is connected, so the disconnected DOM, test ids,
   * copy and layout stay exactly as before.
   */
  function syncGamepadHint(): void {
    if (destroyed) {
      return;
    }
    const connected = (services.gamepad?.connectedIndices().length ?? 0) > 0;
    if (connected && gamepadHintText !== null) {
      if (gamepadHintElement === null) {
        const hint = document.createElement('p');
        hint.className = 'game-2048-hint';
        hint.dataset.testid = 'gamepad-hint';
        hint.textContent = gamepadHintText;
        gamepadHintAnchor.before(hint);
        gamepadHintElement = hint;
      } else if (!gamepadHintElement.isConnected) {
        gamepadHintAnchor.before(gamepadHintElement);
      }
      return;
    }
    gamepadHintElement?.remove();
    gamepadHintElement = null;
  }

  /** The first connected controller in list order, or `null` when none is. */
  function firstGamepadIndex(): number | null {
    const index = services.gamepad?.connectedIndices()[0];
    return index ?? null;
  }

  /**
   * Apply one gamepad action to the same handlers as its keyboard contract:
   * directions slide, A starts / resumes, Y starts / restarts, Start pauses /
   * resumes. Single-player 2048 consumes only the first connected controller.
   */
  function handleGamepadAction(action: GamepadAction, index: number): void {
    if (index !== firstGamepadIndex()) {
      return;
    }
    if (
      action === 'up' ||
      action === 'down' ||
      action === 'left' ||
      action === 'right'
    ) {
      performMove(action);
      return;
    }
    if (action === 'primary') {
      // Same ready / pause contract as Space and Enter.
      if (!started && engine.currentStatus !== 'gameover') {
        resumeOrStart();
      } else if (paused) {
        resumeGame();
      }
      return;
    }
    if (action === 'restart') {
      // Same ready / restart contract as R, including after game over.
      if (started || engine.currentStatus === 'gameover') {
        restartRun();
      } else {
        resumeOrStart();
      }
      return;
    }
    if (action === 'pause' && started && engine.currentStatus === 'playing') {
      togglePause();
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
    // Only the press edge acts: the shared runtime emits press and tap for the
    // same edge, and holding an action emits nothing further.
    if (event.phase !== 'press') {
      return;
    }
    handleGamepadAction(event.action, event.index);
  };

  /**
   * Normalize legacy events without `KeyboardEvent.code` so `code` stays
   * primary while key names map to the same contract codes. Single letters
   * become `Key<X>` (matching `KeyR`, `KeyP`, `KeyW`, ...), Space/Spacebar
   * becomes `Space`, and names such as `Enter` / `Escape` / arrows pass
   * through unchanged.
   */
  function keyboardCodeFor(event: KeyboardEvent): string {
    if (event.code) {
      return event.code;
    }
    if (event.key === ' ' || event.key === 'Spacebar') {
      return 'Space';
    }
    if (/^[a-z]$/i.test(event.key)) {
      return `Key${event.key.toUpperCase()}`;
    }
    return event.key;
  }

  /**
   * Whether focus or the event target sits on an interactive control. Checking
   * the focused element too covers key events dispatched at window/document
   * while a button or link owns focus, matching the shared focus contract.
   */
  function isInteractiveKeyboardTarget(event: KeyboardEvent): boolean {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(INTERACTIVE_FOCUS_SELECTOR) !== null
    ) {
      return true;
    }
    const active = document.activeElement;
    return (
      active instanceof Element &&
      active.closest(INTERACTIVE_FOCUS_SELECTOR) !== null
    );
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (isEditableTarget(event.target)) {
      return;
    }

    const code = keyboardCodeFor(event);
    const interactive = isInteractiveKeyboardTarget(event);

    const direction = directionFromCode(code);
    if (direction) {
      event.preventDefault();
      performMove(direction);
      return;
    }

    if (code === 'KeyR') {
      event.preventDefault();
      // From READY, R starts the run; once started it restarts, including
      // after a game over. This keeps the panel and README wording true.
      if (started || engine.currentStatus === 'gameover') {
        restartRun();
      } else {
        resumeOrStart();
      }
      return;
    }

    if (code === 'KeyP' || code === 'Escape') {
      if (started && engine.currentStatus === 'playing') {
        event.preventDefault();
        togglePause();
      }
      return;
    }

    if (code !== 'Space' && code !== 'Enter') {
      return;
    }
    // Native buttons and links own Enter / Space: leave the event unprevented
    // so they keep activating once and no game shortcut fires alongside them.
    if (interactive) {
      return;
    }
    event.preventDefault();
    if (!started && engine.currentStatus !== 'gameover') {
      resumeOrStart();
      return;
    }
    if (paused) {
      resumeGame();
    }
  };

  const [{ createCanvas2D }, { Game2048Scene: Game2048SceneClass }] = await Promise.all([
    import('../../engine/canvas2d'),
    import('./scene'),
  ]);
  if (mountSignal.aborted) {
    throw abortError();
  }

  let resolveReady: (() => void) | null = null;
  let readyTimer = 0;
  let runtime: Canvas2DRuntime | null = null;
  try {
    // Start the boot timeout only after the chunks arrived; a slow network
    // must not reject a promise that has no handler yet.
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      readyTimer = window.setTimeout(() => {
        reject(new Error('The 2048 2D runtime did not become ready in time.'));
      }, READY_TIMEOUT_MS);
    });
    void ready.catch(() => {});

    const activeScene = new Game2048SceneClass({
      onReady() {
        window.clearTimeout(readyTimer);
        resolveReady?.();
      },
    });
    scene = activeScene;

    // The runtime's initial onResize fires synchronously inside the
    // constructor, so the scene already exists when the first size arrives.
    runtime = createCanvas2D({
      parent: boardElement,
      ariaLabel: '2048 棋盘',
      onUpdate: (time, delta) => activeScene.update(time, delta),
      onResize: (size) => activeScene.resize(size),
      onKeyDown: (event) => activeScene.keyDown(event),
      onKeyUp: (event) => activeScene.keyUp(event),
      onPointerDown: (point, event) => activeScene.pointerDown(point, event),
      onPointerMove: (point, event) => activeScene.pointerMove(point, event),
      onPointerUp: (point, event) => activeScene.pointerUp(point, event),
      onPointerLeave: (point, event) => activeScene.pointerLeave(point, event),
      onReady: () => activeScene.notifyReady(),
    });
    activeScene.attach(runtime);

    await waitForReady(ready, mountSignal);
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
    throw new Error('The 2048 2D runtime failed to initialize.');
  }

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      writeCurrentRunSave(true);
      activeRuntime.pause();
    } else {
      activeRuntime.resume();
    }
  };

  const onPageHide = (): void => {
    writeCurrentRunSave(true);
  };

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
      } else if (action === 'run-discard') {
        discardRun();
      } else if (action === 'restart' && started) {
        restartRun();
      }
    },
    { signal: listenerSignal },
  );

  window.addEventListener('keydown', onKeyDown, { signal: listenerSignal });
  document.addEventListener('visibilitychange', onVisibilityChange, { signal: listenerSignal });
  window.addEventListener('pagehide', onPageHide, { signal: listenerSignal });
  bindSwipe(stageElement, performMove, listenerSignal);

  if (services.gamepad !== undefined) {
    const unsubscribeGamepad = services.gamepad.subscribe(onGamepadEvent, {
      gameId: '2048',
    });
    // Leaving the route aborts the listener signal, which must stop gamepad
    // input even before the shell finishes tearing the view down.
    listenerSignal.addEventListener('abort', unsubscribeGamepad, { once: true });
    syncGamepadHint();
  }

  const destroy = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    // keydown, visibilitychange, the stage pointer listeners and the gamepad
    // subscription all use listenerSignal, so abort() releases them. The
    // runtime owns its own canvas and window listeners and releases them in
    // destroy(). mountSignal is a separate signal, so its listener is removed
    // explicitly.
    mountSignal.removeEventListener('abort', onMountAbort);
    gamepadHintElement?.remove();
    gamepadHintElement = null;
    controller.abort();
    clearSettlementActions();
    const debug = debugWindow();
    const api = debug.__playground;
    if (api?.gameId === '2048' && api.destroy === destroy) {
      delete debug.__playground;
    }
    activeScene.destroy();
    activeRuntime.destroy();
  };

  if (debugEnabled()) {
    debugWindow().__playground = {
      gameId: '2048',
      // Expose the same live roundSeed createEngine and the settlement link
      // use, so the debug snapshot cannot report a different current seed.
      getState: () => ({ ...engine.state, seed: roundSeed }),
      destroy,
    };
  }

  sync();
  // READY and an already-settled debug opening both show the primary action
  // (开始游戏 / 继续上一局 / 再来一局). Focusing it lets keyboard users act
  // immediately without tabbing past the back link; a resume prompt's two
  // buttons remain reachable in the normal Tab order.
  primaryButton.focus({ preventScroll: true });

  return { destroy };
}
