import { query, setText } from '../../core/dom';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type { GamepadEvent } from '../../core/gamepad';
import type { Canvas2DRuntime } from '../../engine/canvas2d';
import type { ChallengeStartConfig } from '../../share/challenge-link';
import {
  hasRecordedAchievementProgress,
  readAchievementProgressSnapshot,
  type AchievementProgress,
} from '../../share/achievements';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
  parseDifficulty,
  readDifficulty,
  writeDifficulty,
} from '../../share/difficulty';
import { readBestScore } from '../../share/best-scores';
import { recordBestScore } from '../../share/best-score-lock';
import {
  gamepadHintFor,
  type GamepadAction,
} from '../../share/gamepad-controls';
import {
  announcerMessageFor,
  keyboardKeycapFor,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import {
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
  type RunSaveExpected,
  type RunSaveMode,
} from '../../share/run-save';
import {
  applyBreakoutDifficulty,
  type BreakoutDifficulty,
} from './difficulty';
import {
  BreakoutEngine,
  createSeededRng,
  DEFAULT_BREAKOUT_CONFIG,
  validateBreakoutEngineSnapshot,
  type BreakoutConfig,
  type BreakoutEngineOptions,
  type BreakoutEngineSnapshot,
  type BreakoutSnapshot,
  type BreakoutStatus,
  type BreakoutUpdate,
  type BrickSpec,
  type InitialBall,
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
import {
  abortError,
  blurActiveElement,
  queryAll,
  waitForReady,
} from '../view-runtime';
import type { BreakoutScene } from './scene';
import './breakout.css';

const READY_TIMEOUT_MS = 12_000;

/**
 * Minimum interval between per-frame `onUpdate` run-save writes. Pauses,
 * hidden tabs and pagehide bypass this window and force the latest snapshot.
 */
const RUN_SAVE_THROTTLE_MS = 300;

const STATUS_LABELS: Readonly<Record<BreakoutStatus, string>> = {
  ready: '待开始',
  running: '进行中',
  levelclear: '已过关',
  gameover: '已结束',
};

/**
 * Codes whose keycaps the control panel displays, in the established visual
 * order. Labels still come from the shared Breakout keyboard contract so the
 * panel cannot drift from `src/share/keyboard-controls.ts`. The shared table's
 * reserved up/down codes are intentionally not shown.
 */
const BREAKOUT_PANEL_CODES = [
  'ArrowLeft',
  'ArrowRight',
  'KeyA',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
] as const;

/** Render one panel `<kbd>` from the shared Breakout keycap contract. */
function breakoutKeycap(code: string): string {
  const shared = keyboardKeycapsFor('breakout');
  const keycap = keyboardKeycapFor('breakout', code);
  if (
    keycap === null ||
    !shared.some((entry) => entry.code === code && entry.keycap === keycap)
  ) {
    throw new Error(`Missing shared Breakout keycap for "${code}".`);
  }
  return `<kbd data-code="${code}">${keycap}</kbd>`;
}

/** Build the operation panel from the shared Breakout keycap contract. */
function breakoutControlsHtml(): string {
  const shared = keyboardKeycapsFor('breakout');
  for (const code of BREAKOUT_PANEL_CODES) {
    if (!shared.some((entry) => entry.code === code)) {
      throw new Error(`Missing shared Breakout keyboard control for "${code}".`);
    }
  }
  return `<div>
              <dt>
                ${breakoutKeycap('ArrowLeft')}${breakoutKeycap('ArrowRight')}<span class="key-divider">/</span>${breakoutKeycap('KeyA')}${breakoutKeycap('KeyD')}
              </dt>
              <dd>移动挡板</dd>
            </div>
            <div><dt>${breakoutKeycap('Space')} / ${breakoutKeycap('Enter')}</dt><dd>发球 / 继续</dd></div>
            <div><dt>${breakoutKeycap('KeyP')} / ${breakoutKeycap('Escape')}</dt><dd>暂停 / 继续</dd></div>
            <div><dt>${breakoutKeycap('KeyR')}</dt><dd>重新开始</dd></div>
            <div><dt><span class="pointer-glyph" aria-hidden="true"></span> 触屏</dt><dd>在球场上拖动挡板</dd></div>`;
}

/** Render one selector button per difficulty tier, marking the active one. */
function difficultyButtonsHtml(active: BreakoutDifficulty): string {
  return DIFFICULTY_TIERS.map(
    (tier) => `<button class="button button--ghost breakout-difficulty__button" type="button"
      data-difficulty="${tier}" data-testid="difficulty-${tier}"
      aria-pressed="${String(tier === active)}">${DIFFICULTY_LABELS[tier]}</button>`,
  ).join('');
}

const VIEW_HTML = `
  <section class="breakout-game" data-testid="breakout-game" data-status="loading">
    <div class="game-heading">
      <a class="back-link" href="#/">
        <span aria-hidden="true">←</span> 返回大厅
      </a>
      <div class="game-heading-copy">
        <p class="eyebrow"><span class="status-dot" aria-hidden="true"></span> 2D · 街机 · Canvas 2D</p>
        <h1>打砖块 <span>Breakout</span></h1>
      </div>
      <dl class="breakout-hud" aria-label="游戏数据">
        <div class="breakout-stat">
          <dt>得分</dt>
          <dd data-testid="score">0</dd>
        </div>
        <div class="breakout-stat">
          <dt>生命</dt>
          <dd data-testid="lives">3</dd>
        </div>
        <div class="breakout-stat">
          <dt>关卡</dt>
          <dd data-testid="level">1</dd>
        </div>
        <div class="breakout-stat">
          <dt>最高分</dt>
          <dd data-testid="best">0</dd>
        </div>
      </dl>
    </div>

    <div class="breakout-layout">
      <div class="breakout-main">
        <div class="breakout-stage" data-testid="breakout-stage">
          <div class="breakout-board" data-testid="breakout-board"></div>
          <div class="breakout-overlay" data-testid="overlay" role="group" aria-labelledby="breakout-overlay-title">
            <div class="breakout-overlay-card">
              <p class="panel-kicker" data-testid="overlay-kicker">LOADING</p>
              <h2 id="breakout-overlay-title" data-testid="overlay-title">正在准备球场</h2>
              <p class="breakout-overlay-body" data-testid="overlay-body">
                引擎加载中，马上开始。
              </p>
              <p class="breakout-overlay-score" data-testid="overlay-score" hidden></p>
              <div class="breakout-overlay-actions" data-testid="overlay-actions">
                <button class="button button--primary" type="button" data-action="primary" disabled>
                  开始游戏
                </button>
                <button class="button button--ghost" type="button" data-action="run-discard"
                  data-testid="run-discard" hidden>重新开始</button>
              </div>
            </div>
          </div>
        </div>

        <p class="breakout-touch-hint" data-testid="touch-hint">
          在球场上拖动或按住左右两侧，挡板会跟着移动。
        </p>
      </div>

      <aside class="breakout-panel" aria-label="操作与状态">
        <div class="panel-card">
          <p class="panel-kicker">CONTROLS</p>
          <h2>操作</h2>
          <dl class="control-list">
            ${breakoutControlsHtml()}
          </dl>
        </div>

        <div class="panel-card breakout-difficulty" aria-labelledby="breakout-difficulty-title">
          <p class="panel-kicker">DIFFICULTY</p>
          <h2 id="breakout-difficulty-title">难度</h2>
          <div class="breakout-difficulty-selector" data-testid="difficulty-selector"
            role="group" aria-label="难度"></div>
        </div>

        <div class="panel-card">
          <p class="panel-kicker">STATUS</p>
          <h2>本局</h2>
          <p class="breakout-row"><span>状态</span><strong data-testid="status">待开始</strong></p>
          <p class="breakout-row"><span>球速</span><strong data-testid="speed">320</strong></p>
          <p class="breakout-row"><span>剩余砖块</span><strong data-testid="bricks-left">0</strong></p>
          <div class="panel-actions">
            <button class="button button--ghost" type="button" data-action="restart"
              data-testid="restart-button" disabled>重开</button>
          </div>
        </div>

        <p class="breakout-hint">
          挡板接住小球并弹回，击碎所有砖块过关。每过一关砖块更多、球速更快；漏球扣一条命。
        </p>
        <p class="sr-only" data-testid="announcer" aria-live="polite"></p>
      </aside>
    </div>
  </section>
`;

/** Debug snapshot: the engine state plus the seed of the round on screen. */
type BreakoutDebugState = BreakoutSnapshot & { readonly seed: number };

interface BreakoutDebugApi {
  gameId: 'breakout';
  getState: () => BreakoutDebugState;
  /** Test seam: destroy the mount without waiting for a route change. */
  destroy: () => void;
}

/**
 * Test seam. `window.__playground` is shared with other games, so use one local
 * cast instead of merging a conflicting global declaration.
 */
interface BreakoutDebugWindow {
  __playground?: BreakoutDebugApi;
}

function debugWindow(): BreakoutDebugWindow {
  return window as unknown as BreakoutDebugWindow;
}

/** Test seam: enabled on the dev server, or with `?debug=1` in a build. */
function debugEnabled(): boolean {
  if (import.meta.env.DEV) {
    return true;
  }
  const hashQuery = window.location.hash.split('?')[1];
  return hashQuery ? new URLSearchParams(hashQuery).has('debug') : false;
}

/** Query string after the hash route, e.g. `#/games/breakout?debug=1&lives=1`. */
function debugParams(): URLSearchParams {
  const hash = window.location.hash;
  const queryIndex = hash.indexOf('?');
  return new URLSearchParams(
    queryIndex >= 0 ? hash.slice(queryIndex + 1) : window.location.search,
  );
}

function readDebugInt(raw: string | null, min: number, max: number): number | undefined {
  if (!raw) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    return undefined;
  }
  return value;
}

/**
 * `?debug=1&steps=<n>`: advance exactly `n` fixed simulation steps after a
 * serve and pause the loop, so the captured state depends only on the seed and
 * the step count. Undefined outside debug mode or for an absent / invalid
 * value, leaving normal play and every other debug scene untouched.
 */
function debugStepCount(): number | undefined {
  if (!debugEnabled()) {
    return undefined;
  }
  return readDebugInt(debugParams().get('steps'), 0, 100_000);
}

/** `row,col;row,col` in the engine's logical brick grid. */
function parseDebugBricks(raw: string | null): BrickSpec[] | undefined {
  if (!raw) {
    return undefined;
  }
  const specs: BrickSpec[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(';')) {
    const tokens = part.split(',');
    if (tokens.length !== 2) {
      return undefined;
    }
    const row = Number(tokens[0]);
    const col = Number(tokens[1]);
    if (
      !Number.isInteger(row) ||
      !Number.isInteger(col) ||
      row < 0 ||
      row >= DEFAULT_BREAKOUT_CONFIG.brickMaxRows ||
      col < 0 ||
      col >= DEFAULT_BREAKOUT_CONFIG.brickColumns
    ) {
      return undefined;
    }
    const key = `${row},${col}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    specs.push({ row, col });
  }
  return specs.length > 0 ? specs : undefined;
}

/** `x,y,vx,vy` in logical court units. */
function parseDebugBall(raw: string | null): InitialBall | undefined {
  if (!raw) {
    return undefined;
  }
  const parts = raw.split(',').map(Number);
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    return undefined;
  }
  const [x, y, vx, vy] = parts;
  if (x === undefined || y === undefined || vx === undefined || vy === undefined) {
    return undefined;
  }
  // A zero-velocity ball can never hit a brick or fall out, so it would leave
  // the debug game permanently running.
  if (vx === 0 && vy === 0) {
    return undefined;
  }
  return { x, y, vx, vy };
}

/** Fresh random seed for one ordinary round. */
function nextSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/**
 * Seed that actually opens this round.
 *
 * A challenge `start` wins over the debug `?seed=` value, so the same start
 * opens the same serve direction even when `?debug=1` is present. Inside the
 * debug seam an explicit `?seed=` value is used as-is; otherwise a fresh
 * random seed is drawn once for the mount round. A restart is a new round and
 * draws its own seed instead of reusing this one.
 *
 * The engine receives this seed as its RNG, so the "发起挑战" action can record
 * a value that reopens the same serve instead of an unrelated one.
 */
function openingSeed(start?: GameStart): number {
  if (start) {
    return start.seed;
  }
  if (debugEnabled()) {
    const seed = readDebugInt(debugParams().get('seed'), 0, 0xffffffff);
    if (seed !== undefined) {
      return seed;
    }
  }
  return nextSeed();
}

/**
 * Full engine configuration for one difficulty tier.
 *
 * `applyBreakoutDifficulty` overlays the tier's five tuning fields on top of
 * the engine defaults, so `normal` stays field-for-field identical to
 * `DEFAULT_BREAKOUT_CONFIG`. The debug seam's existing lives / speed query
 * parameters still override those fields on top of the tier; speed is capped
 * at the tier's `maxBallSpeed` so an older debug URL stays valid after a
 * switch to a slower tier.
 */
function engineConfig(difficulty: BreakoutDifficulty): BreakoutConfig {
  const base = applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, difficulty);
  if (!debugEnabled()) {
    return { ...base };
  }
  const params = debugParams();
  const lives = readDebugInt(params.get('lives'), 1, 9);
  const speed = readDebugInt(
    params.get('speed'),
    100,
    DEFAULT_BREAKOUT_CONFIG.maxBallSpeed,
  );
  return {
    ...base,
    ...(lives !== undefined ? { lives } : {}),
    ...(speed !== undefined ? { ballSpeed: Math.min(speed, base.maxBallSpeed) } : {}),
  };
}

/**
 * Engine options for one opening.
 *
 * The RNG comes from the already-resolved seed and the tuning comes from the
 * current difficulty tier; the debug seam's level, bricks and ball still
 * override the opening state.
 */
function engineOptions(
  seed: number,
  difficulty: BreakoutDifficulty,
): BreakoutEngineOptions {
  const options: {
    rng: () => number;
    initialLevel?: number;
    initialBricks?: BrickSpec[];
    initialBall?: InitialBall;
  } = { ...engineConfig(difficulty), rng: createSeededRng(seed) };
  if (!debugEnabled()) {
    return options;
  }
  const params = debugParams();

  const level = readDebugInt(params.get('level'), 1, 99);
  if (level !== undefined) {
    options.initialLevel = level;
  }
  const bricks = parseDebugBricks(params.get('bricks'));
  if (bricks) {
    options.initialBricks = bricks;
  }
  const ball = parseDebugBall(params.get('ball'));
  if (ball) {
    options.initialBall = ball;
  }
  return options;
}

function createEngine(
  seed: number,
  difficulty: BreakoutDifficulty,
): BreakoutEngine {
  try {
    return new BreakoutEngine(engineOptions(seed, difficulty));
  } catch {
    // Invalid debug-only state must never break the normal route, and the
    // recorded seed must still reproduce the opening at the current tier.
    return new BreakoutEngine({
      ...engineConfig(difficulty),
      rng: createSeededRng(seed),
    });
  }
}

const BREAKOUT_STORED_RUN_VERSION = 1;

/** Complete persisted round state for Breakout, including its tier and seed. */
interface BreakoutStoredRunState {
  readonly version: typeof BREAKOUT_STORED_RUN_VERSION;
  readonly difficulty: BreakoutDifficulty;
  readonly seed: number;
  readonly engine: BreakoutEngineSnapshot;
}

/**
 * Validate one untrusted `<breakout>.run` state; only unfinished rounds resume.
 *
 * The engine snapshot already validates every court, brick, ball and RNG
 * field. Here we additionally require an unfinished status and the exact
 * tuning of the stored difficulty tier, so a tampered lives / speed / paddle
 * config can never create a round that disagrees with the tier on screen.
 */
function validateBreakoutStoredRunState(
  value: unknown,
): BreakoutStoredRunState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.version !== BREAKOUT_STORED_RUN_VERSION) {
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
  const engine = validateBreakoutEngineSnapshot(record.engine);
  if (
    engine === null ||
    (engine.status !== 'ready' && engine.status !== 'running')
  ) {
    return null;
  }
  const tier = applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, difficulty);
  for (const key of Object.keys(DEFAULT_BREAKOUT_CONFIG) as (keyof BreakoutConfig)[]) {
    if (engine.config[key] !== tier[key]) {
      return null;
    }
  }
  return {
    version: BREAKOUT_STORED_RUN_VERSION,
    difficulty: difficulty as BreakoutDifficulty,
    seed,
    engine,
  };
}

export async function mountBreakout(
  root: HTMLElement,
  services: GameServices,
  mountSignal: AbortSignal,
  start?: GameStart,
): Promise<GameHandle> {
  if (mountSignal.aborted) {
    throw abortError();
  }
  // A challenge / daily start owns this round's tier; an ordinary entry reads
  // the locally remembered preference, falling back to normal when invalid.
  let currentDifficulty: BreakoutDifficulty = start
    ? parseDifficulty(
        'difficulty' in start.config ? start.config.difficulty : undefined,
      )
    : readDifficulty(services.storage, 'breakout');
  /**
   * Local `YYYY-MM-DD` key of the daily round that opened this mount, if any.
   * It is fixed for the whole mount, so a restart or a repeated settlement of
   * the same day keeps writing to the same daily record.
   */
  const dailyDate = start?.daily ?? null;
  // Challenge and ghost rounds are never resumable: their mode is null and
  // they never read, write or clear `breakout.run`.
  const runSaveMode: RunSaveMode | null = runSaveModeForStart(start);
  let pendingResume: BreakoutStoredRunState | null = null;
  if (runSaveMode !== null) {
    const expected: RunSaveExpected =
      runSaveMode === 'daily'
        ? {
            mode: 'daily',
            ...(dailyDate !== null ? { daily: dailyDate } : {}),
          }
        : { mode: 'normal' };
    const saved = readRunSave(
      services.storage,
      'breakout',
      validateBreakoutStoredRunState,
      expected,
    );
    pendingResume = saved?.state ?? null;
  }
  if (pendingResume !== null) {
    // The saved round owns its tier, so the selector and controls show the
    // restored difficulty while the resume choice is on screen.
    currentDifficulty = pendingResume.difficulty;
  }
  root.innerHTML = VIEW_HTML;

  const gameRoot = query<HTMLElement>(root, '[data-testid="breakout-game"]');
  const difficultySelector = query<HTMLElement>(
    root,
    '[data-testid="difficulty-selector"]',
  );
  difficultySelector.innerHTML = difficultyButtonsHtml(currentDifficulty);
  const difficultyButtons = queryAll<HTMLButtonElement>(
    difficultySelector,
    'button[data-difficulty]',
  );
  const boardElement = query<HTMLElement>(root, '[data-testid="breakout-board"]');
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
  const livesElement = query<HTMLElement>(root, '[data-testid="lives"]');
  const levelElement = query<HTMLElement>(root, '[data-testid="level"]');
  const bestElement = query<HTMLElement>(root, '[data-testid="best"]');
  const statusElement = query<HTMLElement>(root, '[data-testid="status"]');
  const speedElement = query<HTMLElement>(root, '[data-testid="speed"]');
  const bricksLeftElement = query<HTMLElement>(root, '[data-testid="bricks-left"]');
  const announcer = query<HTMLElement>(root, '[data-testid="announcer"]');
  const gamepadHintAnchor = query<HTMLElement>(root, '.breakout-hint');

  /**
   * Seed of the round currently on screen: the mount seed until the player
   * restarts, then the fresh seed drawn for each restarted round. The
   * settlement link and the debug snapshot both read this live value, so they
   * always describe the round the player is looking at.
   */
  let roundSeed = openingSeed(start);
  /**
   * Best score for the active tier. Breakout keeps one record per difficulty
   * tier with no legacy key, so all three start at zero and only the current
   * tier's key is ever written.
   */
  let bestScore = readBestScore(
    services.storage,
    'breakout',
    currentDifficulty,
  );
  /** Record when the current run began; only beating it is a new record. */
  let runStartBest = bestScore;
  /** Set when this mount is destroyed so late lock callbacks do nothing. */
  let destroyed = false;
  /**
   * Identity of the current run/round. Starting, restarting and switching
   * tiers advance it so a best-score write from an earlier round can never
   * overwrite the new round's HUD or new-record flag when it completes.
   */
  let runToken = 0;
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
   * Highest score this run successfully persisted, including a write it
   * coalesced into while another round's request for the same tier and score
   * was in flight. A stored record equal to the current score is this run's own
   * write only when it matches this value; an equal value after a failed write
   * is another tab's tie.
   */
  let runRecordedBest = 0;
  interface PendingBestWrite {
    readonly score: number;
    readonly difficulty: BreakoutDifficulty;
    /**
     * Round tokens that requested or coalesced into this write. Every owning
     * round shares the write's recorded outcome for its new-record claim.
     */
    readonly tokens: Set<number>;
  }
  /**
   * Asynchronous best-score writes that have been started but not settled yet.
   * A later round that reaches the same tier and score coalesces into the
   * pending write instead of queueing a duplicate, and shares its ownership:
   * an equal stored value is this run's own write while its entry is pending,
   * not another tab's tie.
   */
  const pendingBestWrites: PendingBestWrite[] = [];
  let engine = createEngine(roundSeed, currentDifficulty);
  /**
   * Start configuration carried by this round's challenge link. It always
   * describes the tier the current round is actually using (including a tier
   * switched from the selector), so a friend reopens the same difficulty.
   */
  let roundConfig: ChallengeStartConfig = { difficulty: currentDifficulty };
  /** Friend's card from the link that opened this round, if any. */
  const friendCard = start?.challenge?.card ?? null;
  const fixedStepCount = debugStepCount();
  let started = pendingResume === null && engine.currentStatus !== 'ready';
  let lastStatus: BreakoutStatus = engine.currentStatus;
  /**
   * View-level pause for the KeyP / Escape shortcut. The engine and run-save
   * schema stay unchanged: pausing stops the runtime and locks input while the
   * round is running, and resuming continues the same snapshot.
   */
  let paused = false;
  /** Visible status last painted, used to move focus only on transitions. */
  let lastDisplayStatus: BreakoutStatus | 'paused' | null = null;
  let activeScene: BreakoutScene | null = null;
  let scene: BreakoutScene | null = null;
  let runtime: Canvas2DRuntime | null = null;
  let debugStepsPaused = false;
  /** True while a saved round may still be written on ticks, pause or hide. */
  let runSaveActive = started && runSaveMode !== null;
  /** Serialized state last written to `breakout.run`, to skip duplicate ticks. */
  let lastSavedFingerprint: string | null = null;
  /**
   * Timestamp of the last per-frame or forced save. Frame writes inside the
   * throttle window return before snapshotting or serializing anything.
   */
  let lastRunSaveAt = Number.NEGATIVE_INFINITY;
  /**
   * The settlement actions for the current settlement (a cleared level or a
   * finished run). They are kept across repeated `sync()` calls so the
   * settlement time and the buttons are created exactly once, and they are
   * replaced when the next settlement starts with a different outcome.
   */
  let reportSaveAction: ReportSaveAction | null = null;
  let reportSaveStatus: BreakoutStatus | null = null;
  let challengeSettlement: ChallengeSettlement | null = null;
  let achievementSettlement: HTMLElement | null = null;
  /** The single connection hint; present only while a controller is connected. */
  let gamepadHintElement: HTMLElement | null = null;
  const gamepadHintText = gamepadHintFor('breakout');
  /** Controller index that currently owns each held gamepad direction. */
  const gamepadDirectionIndex = new Map<'left' | 'right', number>();

  const controller = new AbortController();
  const listenerSignal = controller.signal;
  const onMountAbort = (): void => controller.abort();
  mountSignal.addEventListener('abort', onMountAbort, { once: true });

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
    difficulty: BreakoutDifficulty,
    token: number,
  ): void {
    const pending = pendingBestWrites.find(
      (write) => write.difficulty === difficulty && write.score === score,
    );
    if (pending) {
      // A later round reaching the same tier and score reuses the in-flight
      // write and shares ownership of its result, so it still claims the new
      // record its own score raised instead of reading the old write as an
      // external tie.
      pending.tokens.add(token);
      return;
    }
    const entry: PendingBestWrite = {
      score,
      difficulty,
      tokens: new Set([token]),
    };
    pendingBestWrites.push(entry);
    const settle = (recorded: boolean): void => {
      const index = pendingBestWrites.indexOf(entry);
      if (index >= 0) {
        pendingBestWrites.splice(index, 1);
      }
      applyBestScoreWrite(score, difficulty, recorded, entry.tokens);
    };
    void recordBestScore(services.storage, 'breakout', difficulty, score).then(
      settle,
      () => settle(false),
    );
  }

  /**
   * Reconcile one completed asynchronous write with the current round.
   *
   * Only a write from the same tier can affect the on-screen record. A write
   * from an earlier round in the same tier may still raise the HUD to the
   * stored record, but it is attributed to the new round only when that round
   * coalesced into the same write.
   */
  function applyBestScoreWrite(
    score: number,
    difficulty: BreakoutDifficulty,
    recorded: boolean,
    tokens: ReadonlySet<number>,
  ): void {
    if (destroyed || difficulty !== currentDifficulty) {
      return;
    }
    const storedBest = readBestScore(services.storage, 'breakout', difficulty);
    const stateScore = engine.state.score;
    const roundOwnsWrite = tokens.has(runToken);
    // Defensive isolation for a stale round's settle. The score-mismatch path
    // below would reach the same final HUD and new-record state, but this
    // guard also keeps the stale settle from touching this round's recorded
    // score or clearing its optimistic new-record flag while this round's own
    // write is still pending.
    if (!roundOwnsWrite) {
      if (storedBest > bestScore) {
        bestScore = storedBest;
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
      if (storedBest > bestScore) {
        bestScore = storedBest;
      }
      if (storedBest > stateScore) {
        runRaisedBest = false;
      }
      sync();
      return;
    }
    if (storedBest > score) {
      bestScore = storedBest;
      runRaisedBest = false;
    } else if (recorded || storedBest < score) {
      bestScore = score;
      runRaisedBest = true;
    } else {
      // Another tab holds exactly this score, so this run only tied it.
      bestScore = storedBest;
      runRaisedBest = false;
    }
    sync();
  }

  function sync(): void {
    const state = engine.state;
    if (state.status !== 'running') {
      paused = false;
    }
    const showResume = !started && pendingResume !== null;
    // A saved running round is shown as a ready opening until the player
    // chooses 继续上一局 or 重新开始; the debug opening's fresh engine is not
    // resumed behind the choice. An active round can also be view-paused.
    const displayStatus: BreakoutStatus | 'paused' =
      state.status === 'running' && paused
        ? 'paused'
        : showResume && state.status === 'running'
          ? 'ready'
          : state.status;
    if (displayStatus === 'running' && overlay.contains(document.activeElement)) {
      // Hiding the overlay while one of its buttons owns focus would leave
      // focus on an invisible element and let it swallow later game shortcuts.
      blurActiveElement();
    }
    activeScene?.setPaused?.(paused);
    if (displayStatus !== 'running') {
      // A drag captured during play must not keep steering the paddle behind
      // the life-lost / level-clear / paused / game-over overlay.
      activeScene?.releasePointer?.();
    }
    gameRoot.dataset.status = displayStatus;
    if (showResume) {
      primaryButton.dataset.testid = 'run-resume';
      discardButton.hidden = false;
      gameRoot.dataset.runSave = 'resume';
    } else {
      delete primaryButton.dataset.testid;
      discardButton.hidden = true;
      delete gameRoot.dataset.runSave;
    }
    setText(scoreElement, String(state.score));
    // Reconcile with storage on every sync, not only when the score grows:
    // another tab can raise this tier's record after this run already wrote its
    // own best, and the HUD / settlement must then follow the stored value
    // instead of keeping a stale in-memory best and new-record flag.
    const storedBest = readBestScore(
      services.storage,
      'breakout',
      currentDifficulty,
    );
    const standingBest = Math.max(bestScore, storedBest);
    if (state.score > standingBest) {
      // The HUD, settlement copy and new-record check always follow the
      // in-memory best immediately, even while the asynchronous write is
      // pending or storage is unavailable (private mode, quota). Persistence is
      // attempted once per new in-memory maximum, not on every sync; the stored
      // value stays authoritative across restarts.
      bestScore = state.score;
      runRaisedBest = true;
      persistBestScore(state.score, currentDifficulty, runToken);
    } else {
      bestScore = standingBest;
      // Keep the flag when storage merely equals the score this run wrote
      // itself, including while that asynchronous write is still pending; a
      // higher stored record, or an equal one after this run's write failed,
      // belongs to another tab and is only a tie.
      const ownWritePending = pendingBestWrites.some(
        (write) =>
          write.tokens.has(runToken) &&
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
    setText(bestElement, String(bestScore));
    setText(livesElement, String(state.lives));
    setText(levelElement, String(state.level));
    setText(
      statusElement,
      displayStatus === 'paused' ? '已暂停' : STATUS_LABELS[state.status],
    );
    setText(speedElement, String(Math.round(state.ballSpeed)));
    setText(bricksLeftElement, String(state.bricks.length));

    restartButton.disabled = !started;
    primaryButton.disabled = false;
    overlay.hidden = displayStatus === 'running';

    if (displayStatus === 'ready' && !started) {
      setText(overlayKicker, 'READY');
      setText(overlayTitle, '击碎整面砖墙');
      setText(
        overlayBody,
        '← / → 或 A / D 移动挡板，按空格发球。接住小球，打光砖块即可过关。',
      );
      overlayScore.hidden = true;
      setText(primaryButton, showResume ? '继续上一局' : '开始游戏');
    } else if (displayStatus === 'paused') {
      setText(overlayKicker, 'PAUSED');
      setText(overlayTitle, '已暂停');
      setText(overlayBody, '按 P、Esc、空格或点击按钮继续。');
      overlayScore.hidden = true;
      setText(primaryButton, '继续游戏');
    } else if (state.status === 'ready') {
      setText(overlayKicker, 'LIFE LOST');
      setText(overlayTitle, '漏球了');
      setText(
        overlayBody,
        `还剩 ${state.lives} 条命。按空格或点击按钮继续发球，挡板会接住下一球。`,
      );
      setText(overlayScore, `本局 ${state.score} 分 · 第 ${state.level} 关`);
      overlayScore.hidden = false;
      setText(primaryButton, '继续发球');
    } else if (state.status === 'levelclear') {
      setText(overlayKicker, 'LEVEL CLEAR');
      setText(overlayTitle, `第 ${state.level} 关清空`);
      setText(overlayBody, '下一关砖块更多、球速更快。按空格或点击按钮继续。');
      setText(
        overlayScore,
        `本局 ${state.score} 分 · 球速 ${Math.round(state.ballSpeed)}`,
      );
      overlayScore.hidden = false;
      setText(primaryButton, `进入第 ${state.level + 1} 关`);
    } else if (state.status === 'gameover') {
      const isNewRecord =
        state.score > runStartBest &&
        state.score > 0 &&
        runRaisedBest;
      setText(overlayKicker, 'GAME OVER');
      setText(overlayTitle, isNewRecord ? '新纪录！' : '生命用完了');
      setText(
        overlayBody,
        isNewRecord ? '这局刷新了你的最高分。' : '按 R 或点击按钮，再来一局。',
      );
      setText(
        overlayScore,
        `本局 ${state.score} 分 · 到达第 ${state.level} 关`,
      );
      overlayScore.hidden = false;
      setText(primaryButton, '再来一局');
    }

    if (state.status !== lastStatus) {
      announce(state.status);
      lastStatus = state.status;
    }

    // Move focus with the visible primary action on first paint and whenever
    // the visible status changes (ready / paused / settlement). Repeated syncs
    // of the same state never steal focus from the settlement actions.
    if (displayStatus !== 'running' && displayStatus !== lastDisplayStatus) {
      primaryButton.focus({ preventScroll: true });
    }
    lastDisplayStatus = displayStatus;

    // Persist an unfinished round on every state change, and remove the key
    // as soon as the round settles. The check runs inside sync so tick, pause
    // and explicit action paths all share the same lifecycle. Challenge and
    // ghost mounts (runSaveMode === null) never touch the key.
    if (runSaveMode !== null) {
      if (state.status === 'levelclear' || state.status === 'gameover') {
        if (runSaveActive) {
          runSaveActive = false;
          clearStoredRunSave();
        }
      } else if (runSaveActive) {
        writeCurrentRunSave();
      }
    }

    // A cleared level and a finished run are both settlements: each gets one
    // save action and one "发起挑战" action. Ready / running overlays never
    // keep an old button or a stale challenge link.
    if (state.status === 'levelclear' || state.status === 'gameover') {
      ensureSettlementActions(state, state.status);
    } else {
      clearSettlementActions();
    }
  }

  /**
   * Build the summary, shared save action and "发起挑战" action for one
   * settlement. The settlement time is read here and nowhere else, so repeated
   * syncs keep the same label; a different settlement outcome replaces the
   * previous actions. Only the finished run is a terminal state: a cleared
   * level keeps its buttons but must not append a report-history record.
   *
   * The challenge link is encoded from this settlement's own card plus the
   * current round's seed and start configuration, so a later round never
   * keeps the previous one's link. A friend's card, when the round came from a
   * challenge link, adds the comparison block.
   */
  function ensureSettlementActions(
    state: BreakoutSnapshot,
    status: BreakoutStatus,
  ): void {
    if (reportSaveAction !== null && reportSaveStatus === status) {
      return;
    }
    clearSettlementActions();
    const settledAt = new Date();
    const summary = toReportSummary(
      'breakout',
      state,
      formatReportTimeLabel(settledAt),
    );
    const action = createReportSaveAction(summary, { announcer });
    reportSaveAction = action;
    reportSaveStatus = status;
    overlayActions.append(action.element);
    // Snapshot the achievement progress before the finished run's writes so
    // the feedback block lists exactly what this round unlocked. A cleared
    // level writes no progress and shows no achievement feedback; a failed
    // read silently hides the feedback and never blocks the existing writes.
    const achievementBefore =
      status === 'gameover' ? readAchievementSnapshot() : null;
    // Record the history before building the optional challenge action, so a
    // link problem can never lose the finished run's report record.
    if (status === 'gameover') {
      recordReportCard(summary, services.storage, settledAt.getTime());
      // Only the finished run of a daily round writes the daily check-in; a
      // cleared level is not the run's end. The daily record store keeps the
      // first write for a date, so restarting and settling again on the same
      // day never changes that day's record.
      if (dailyDate !== null) {
        recordDaily(dailyDate, 'breakout', summary, services.storage);
      }
    }
    const achievementAfter =
      achievementBefore === null ? null : readAchievementSnapshot();
    const challenge = createChallengeSettlement({
      gameId: 'breakout',
      seed: roundSeed,
      config: roundConfig,
      card: summary,
      friendCard,
    });
    challengeSettlement = challenge;
    overlayActions.append(challenge.element);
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

  /** Remove the settlement actions so the next settlement starts fresh. */
  function clearSettlementActions(): void {
    reportSaveAction?.element.remove();
    reportSaveAction = null;
    reportSaveStatus = null;
    challengeSettlement?.element.remove();
    challengeSettlement = null;
    achievementSettlement?.remove();
    achievementSettlement = null;
  }

  /** Keep exactly the current tier's button pressed. */
  function syncDifficultySelector(): void {
    for (const button of difficultyButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.difficulty === currentDifficulty),
      );
    }
  }

  /**
   * Switch difficulty tier: an explicit switch always updates the local
   * preference, including inside a challenge or daily round. Then reset the
   * engine to the new tier's initial state with a fresh round seed and make
   * the challenge link carry the tier now in play. Entering or finishing a
   * `start` round itself never writes the preference.
   */
  function applyDifficulty(next: BreakoutDifficulty): void {
    if (next === currentDifficulty) {
      return;
    }
    const wasPaused = paused;
    paused = false;
    pendingResume = null;
    runSaveActive = false;
    clearStoredRunSave();
    currentDifficulty = next;
    writeDifficulty(services.storage, 'breakout', next);
    runToken += 1;
    bestScore = readBestScore(services.storage, 'breakout', next);
    runStartBest = bestScore;
    runRaisedBest = false;
    runRecordedBest = 0;
    roundConfig = { difficulty: next };
    clearSettlementActions();
    roundSeed = nextSeed();
    engine.setConfig(engineConfig(next), roundSeed);
    started = engine.currentStatus !== 'ready';
    if (wasPaused) {
      // A reset from the paused overlay is a new round, not a pause: replace
      // the pause copy even when the fresh state does not change `lastStatus`.
      setText(announcer, announcerMessageFor('breakout', 'restart'));
    }
    if (started && runSaveMode !== null) {
      runSaveActive = true;
    }
    syncDifficultySelector();
    resumeAfterResumeChoice();
    sync();
  }

  function announce(status: BreakoutStatus): void {
    switch (status) {
      case 'running':
        setText(announcer, announcerMessageFor('breakout', 'start'));
        break;
      case 'ready':
        if (started) {
          setText(announcer, `漏球了，还剩 ${engine.state.lives} 条命`);
        }
        break;
      case 'levelclear':
        setText(announcer, `第 ${engine.state.level} 关清空`);
        break;
      case 'gameover':
        setText(announcer, announcerMessageFor('breakout', 'end'));
        break;
    }
  }

  function startRun(): void {
    paused = false;
    blurActiveElement();
    // Starting a fresh round from the ready screen abandons any pending resume
    // entry so it can never resurface for the new round.
    if (pendingResume !== null) {
      pendingResume = null;
      clearStoredRunSave();
    }
    if (!engine.start()) {
      if (engine.currentStatus === 'running') {
        // A debug initial-ball opening is already running; choosing a new game
        // keeps that fresh round and records it from here on.
        started = true;
        if (runSaveMode !== null) {
          runSaveActive = true;
        }
      }
      resumeAfterResumeChoice();
      sync();
      return;
    }
    if (!started) {
      runToken += 1;
      runStartBest = bestScore;
      runRaisedBest = false;
      runRecordedBest = 0;
    }
    started = true;
    if (runSaveMode !== null) {
      runSaveActive = true;
    }
    services.audio.unlock();
    services.audio.play('start');
    if (fixedStepCount !== undefined) {
      // Guard the focus / visibility wake-ups until the deterministic frame has
      // been advanced and the scene has paused the loop itself.
      debugStepsPaused = true;
      activeScene?.requestFixedSteps(fixedStepCount);
    }
    resumeAfterResumeChoice();
    sync();
  }

  function nextLevelRun(): void {
    paused = false;
    blurActiveElement();
    clearSettlementActions();
    if (!engine.nextLevel()) {
      sync();
      return;
    }
    started = true;
    if (runSaveMode !== null) {
      runSaveActive = true;
    }
    services.audio.unlock();
    services.audio.play('start');
    engine.start();
    sync();
  }

  function restartRun(): void {
    const wasPaused = paused;
    paused = false;
    blurActiveElement();
    clearSettlementActions();
    pendingResume = null;
    runSaveActive = false;
    clearStoredRunSave();
    // Every restart is a new round: draw a fresh uint32 seed and rebuild the
    // engine RNG from it, so the settlement link reproduces the serve this
    // restart actually opens instead of continuing the previous RNG stream.
    roundSeed = nextSeed();
    engine.restart(roundSeed);
    started = engine.currentStatus !== 'ready';
    if (wasPaused) {
      // Restarting from the paused overlay replaces the pause copy even though
      // the engine was already running, so the status transition is a no-op.
      setText(announcer, announcerMessageFor('breakout', 'restart'));
    }
    if (!started) {
      startRun();
      return;
    }
    if (runSaveMode !== null) {
      runSaveActive = true;
    }
    runToken += 1;
    runStartBest = bestScore;
    runRaisedBest = false;
    runRecordedBest = 0;
    services.audio.unlock();
    services.audio.play('start');
    resumeAfterResumeChoice();
    sync();
  }

  /** Pause the current round and announce it; no-op outside active play. */
  function pauseGame(): void {
    if (!started || engine.currentStatus !== 'running' || paused) {
      return;
    }
    paused = true;
    releaseGameInput();
    runtime?.pause();
    setText(announcer, announcerMessageFor('breakout', 'pause'));
    sync();
  }

  /** Resume a paused round without restarting or changing its saved state. */
  function resumeGame(): void {
    if (!paused) {
      return;
    }
    paused = false;
    services.audio.unlock();
    setText(announcer, announcerMessageFor('breakout', 'resume'));
    resumeAfterResumeChoice();
    sync();
  }

  /** Toggle the view-level pause with the shared KeyP / Escape shortcuts. */
  function togglePause(): void {
    if (paused) {
      resumeGame();
    } else {
      pauseGame();
    }
  }

  function primaryAction(): void {
    if (paused) {
      resumeGame();
      return;
    }
    if (!started && pendingResume !== null) {
      resumeRun();
      return;
    }
    switch (engine.currentStatus) {
      case 'ready':
        startRun();
        break;
      case 'levelclear':
        nextLevelRun();
        break;
      case 'gameover':
        restartRun();
        break;
      default:
        break;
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
        hint.className = 'breakout-hint';
        hint.dataset.testid = 'gamepad-hint';
        hint.textContent = gamepadHintText;
        gamepadHintAnchor.after(hint);
        gamepadHintElement = hint;
      } else if (!gamepadHintElement.isConnected) {
        gamepadHintAnchor.after(gamepadHintElement);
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
   * A matches Space / Enter, Y matches R and Start matches P / Escape.
   * Single-player Breakout consumes only the first connected controller.
   */
  function runGamepadAction(action: GamepadAction, index: number): void {
    if (index !== firstGamepadIndex()) {
      return;
    }
    if (action === 'primary') {
      primaryAction();
      return;
    }
    if (action === 'restart') {
      restartRun();
      return;
    }
    if (action === 'pause' && engine.currentStatus === 'running') {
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
    if (event.action === 'left' || event.action === 'right') {
      if (event.phase === 'press') {
        if (event.index !== firstGamepadIndex()) {
          return;
        }
        gamepadDirectionIndex.set(event.action, event.index);
        activeScene?.setGamepadDirection?.(event.action, true);
      } else if (
        event.phase === 'release' &&
        gamepadDirectionIndex.get(event.action) === event.index
      ) {
        // Release the direction this view actually applied, even when a
        // disconnect changed the first connected index before the edge.
        gamepadDirectionIndex.delete(event.action);
        activeScene?.setGamepadDirection?.(event.action, false);
      }
      return;
    }
    // Only the press edge acts: the shared runtime emits press and tap for the
    // same edge, and holding an action emits nothing further.
    if (event.phase !== 'press') {
      return;
    }
    runGamepadAction(event.action, event.index);
  };

  function handleStep(result: BreakoutUpdate): void {
    if (result.gameOver) {
      services.audio.play('gameOver');
    } else if (result.lifeLost) {
      services.audio.play('lifeLost');
    } else if (result.levelCleared) {
      services.audio.play('levelClear');
    } else if (result.destroyedBricks.length > 0) {
      services.audio.play('brickHit');
    } else if (result.paddleHit) {
      services.audio.play('paddleHit');
      // A paddle bounce changes no score, lives, level or status. Skip the
      // unthrottled HUD/run-save sync that non-paddle outcomes need; the
      // per-frame onUpdate path already persists the round under its throttle.
      return;
    }
    sync();
  }

  let windowFocused = true;

  function releaseGameInput(): void {
    activeScene?.releaseInput?.();
  }

  const onWindowBlur = (): void => {
    windowFocused = false;
    releaseGameInput();
    writeCurrentRunSave(true);
    // The Canvas 2D runtime keeps running across window blur, so pause it
    // explicitly or the ball would keep falling while the player cannot reach
    // the keyboard.
    runtime?.pause();
  };

  const onWindowFocus = (): void => {
    windowFocused = true;
    if (pendingResume !== null || paused) {
      return;
    }
    if (!document.hidden && !debugStepsPaused) {
      runtime?.resume();
    }
  };

  let modules: [typeof import('../../engine/canvas2d'), typeof import('./scene')];
  try {
    modules = await Promise.all([
      import('../../engine/canvas2d'),
      import('./scene'),
    ]);
  } catch (error) {
    mountSignal.removeEventListener('abort', onMountAbort);
    controller.abort();
    throw error;
  }
  if (mountSignal.aborted) {
    mountSignal.removeEventListener('abort', onMountAbort);
    controller.abort();
    throw abortError();
  }
  const [{ createCanvas2D }, { BreakoutScene: BreakoutSceneClass }] = modules;

  let resolveReady: (() => void) | null = null;
  let readyTimer = 0;
  runtime = null;
  const sceneCallbacks = {
    onStep: handleStep,
    onReady() {
      window.clearTimeout(readyTimer);
      const resolve = resolveReady;
      resolveReady = null;
      resolve?.();
    },
    onFixedSteps(steps: number) {
      sync();
      // The capture script waits for this marker, so it can never snapshot
      // a half-advanced fixed-step sequence.
      gameRoot.dataset.debugSteps = String(steps);
    },
    onPrimaryAction: primaryAction,
    onPauseToggle: togglePause,
    onRestart: restartRun,
  };
  try {
    // Start the boot timeout only after the chunks arrived; a slow network
    // must not reject a promise that has no handler yet.
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      readyTimer = window.setTimeout(() => {
        reject(new Error('The Breakout 2D runtime did not become ready in time.'));
      }, READY_TIMEOUT_MS);
    });
    void ready.catch(() => {});

    const openingScene: BreakoutScene = new BreakoutSceneClass(
      engine,
      sceneCallbacks,
      services.reduceMotion,
    );
    scene = openingScene;
    activeScene = openingScene;

    runtime = createCanvas2D({
      parent: boardElement,
      ariaLabel: '打砖块球场',
      onUpdate: (time, delta) => {
        if (pendingResume !== null || paused) {
          return;
        }
        scene?.update(time, delta);
        writeCurrentRunSave(false, true);
      },
      onResize: (size) => scene?.resize(size),
      onKeyDown: (event) => scene?.keyDown(event),
      onKeyUp: (event) => scene?.keyUp(event),
      onPointerDown: (point, event) => scene?.pointerDown(point, event),
      onPointerMove: (point, event) => scene?.pointerMove(point, event),
      onPointerUp: (point, event) => scene?.pointerUp(point, event),
      onPointerLeave: (point, event) => scene?.pointerLeave(point, event),
      onReady: () => scene?.notifyReady(),
    });
    openingScene.attach(runtime);

    await waitForReady(ready, mountSignal);
    if (mountSignal.aborted) {
      throw abortError();
    }
  } catch (error) {
    window.clearTimeout(readyTimer);
    mountSignal.removeEventListener('abort', onMountAbort);
    controller.abort();
    activeScene?.destroy();
    runtime?.destroy();
    throw error;
  }

  if (!runtime) {
    window.clearTimeout(readyTimer);
    mountSignal.removeEventListener('abort', onMountAbort);
    controller.abort();
    activeScene?.destroy();
    throw new Error('The Breakout 2D runtime failed to initialize.');
  }
  const activeRuntime = runtime;

  // A debug opening with an injected running ball normally plays immediately,
  // but a resumable snapshot must still ask the player first. Pause that fresh
  // opening until they resume or choose a new game.
  if (pendingResume !== null && engine.currentStatus !== 'ready') {
    activeRuntime.pause();
  }

  /**
   * Persist the unfinished round.
   *
   * `force` bypasses the fingerprint dedupe and the throttle window so pauses,
   * hidden tabs and pagehide refresh `savedAt` with the latest snapshot.
   * `fromFrame` marks the per-frame `onUpdate` path: inside
   * RUN_SAVE_THROTTLE_MS it returns before snapshotting or serializing.
   */
  function writeCurrentRunSave(force = false, fromFrame = false): void {
    if (runSaveMode === null || !runSaveActive) {
      return;
    }
    const state = engine.state;
    if (state.status === 'levelclear' || state.status === 'gameover') {
      return;
    }
    if (runSaveMode === 'daily' && dailyDate === null) {
      return;
    }
    const now = Date.now();
    if (!force && fromFrame && now - lastRunSaveAt < RUN_SAVE_THROTTLE_MS) {
      return;
    }
    if (force || fromFrame) {
      lastRunSaveAt = now;
    }
    try {
      const storedState: BreakoutStoredRunState = {
        version: BREAKOUT_STORED_RUN_VERSION,
        difficulty: currentDifficulty,
        seed: roundSeed >>> 0,
        engine: engine.snapshot(),
      };
      const fingerprint = JSON.stringify(storedState);
      if (!force && fingerprint === lastSavedFingerprint) {
        return;
      }
      const written = writeRunSave(services.storage, 'breakout', {
        mode: runSaveMode,
        ...(runSaveMode === 'daily' && dailyDate !== null
          ? { daily: dailyDate }
          : {}),
        savedAt: now,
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
      clearRunSave(services.storage, 'breakout');
    }
    lastSavedFingerprint = null;
    lastRunSaveAt = Number.NEGATIVE_INFINITY;
  }

  /**
   * Wake the runtime once the player leaves the resume prompt.
   *
   * The loop can be paused while the prompt is visible either because a debug
   * opening was auto-paused for the choice, or because the page blurred or
   * became hidden while the player was deciding. Calling `resume()` eagerly is
   * safe: it is an idempotent no-op when the loop already runs, and when the
   * page is still blurred or hidden the focus / visibility listeners wake it
   * once the page returns.
   */
  function resumeAfterResumeChoice(): void {
    if (!document.hidden && windowFocused && !debugStepsPaused) {
      runtime?.resume();
    }
  }

  /** Restore the saved round exactly as it was left and keep playing. */
  function applyResumedRound(saved: BreakoutStoredRunState): boolean {
    let restored: BreakoutEngine;
    try {
      restored = BreakoutEngine.fromSnapshot(saved.engine);
    } catch {
      return false;
    }
    pendingResume = null;
    paused = false;
    currentDifficulty = saved.difficulty;
    roundSeed = saved.seed >>> 0;
    roundConfig = { difficulty: currentDifficulty };
    engine = restored;
    bestScore = readBestScore(services.storage, 'breakout', currentDifficulty);
    runToken += 1;
    runStartBest = bestScore;
    runRaisedBest = false;
    runRecordedBest = 0;
    started = true;
    runSaveActive = runSaveMode !== null;
    lastStatus = engine.currentStatus;
    clearSettlementActions();
    syncDifficultySelector();

    // The scene owns a direct engine reference; replace it with one bound to
    // the restored engine and paint the restored court through the same
    // runtime instead of asking the engine to mutate in place.
    const previousScene = scene;
    previousScene?.releaseInput?.();
    previousScene?.destroy?.();
    const nextScene: BreakoutScene = new BreakoutSceneClass(
      engine,
      sceneCallbacks,
      services.reduceMotion,
    );
    scene = nextScene;
    activeScene = nextScene;
    nextScene.attach(activeRuntime);

    setText(announcer, announcerMessageFor('breakout', 'resume'));
    services.audio.unlock();
    services.audio.play('start');
    resumeAfterResumeChoice();
    sync();
    return true;
  }

  function resumeRun(): void {
    const saved = pendingResume;
    if (saved === null || started) {
      return;
    }
    blurActiveElement();
    if (!applyResumedRound(saved)) {
      pendingResume = null;
      clearStoredRunSave();
      resumeAfterResumeChoice();
      // The resume action was blurred before the restore attempt failed; force
      // sync to refocus the now-visible ready action instead of leaving focus
      // on the body.
      lastDisplayStatus = null;
      sync();
    }
  }

  /** Delete the saved round and immediately start a fresh one. */
  function discardRun(): void {
    if (pendingResume === null || runSaveMode === null) {
      return;
    }
    blurActiveElement();
    pendingResume = null;
    runSaveActive = false;
    clearStoredRunSave();
    startRun();
  }

  root.addEventListener(
    'click',
    (event) => {
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLButtonElement>('button[data-action]')
          : null;
      if (!target || !root.contains(target)) {
        return;
      }
      if (target.dataset.action === 'primary') {
        primaryAction();
      } else if (target.dataset.action === 'run-discard') {
        discardRun();
      } else if (target.dataset.action === 'restart' && started) {
        restartRun();
      }
    },
    { signal: listenerSignal },
  );

  for (const difficultyButton of difficultyButtons) {
    const activate = (): void => {
      applyDifficulty(parseDifficulty(difficultyButton.dataset.difficulty));
    };
    difficultyButton.addEventListener('click', activate, {
      signal: listenerSignal,
    });
    // Native buttons already activate on Enter / Space; handle it explicitly
    // and cancel the default so both the browser and keyboard-only test events
    // switch exactly once.
    difficultyButton.addEventListener(
      'keydown',
      (event) => {
        if (
          event.repeat ||
          (event.key !== 'Enter' &&
            event.key !== ' ' &&
            event.code !== 'Enter' &&
            event.code !== 'Space')
        ) {
          return;
        }
        event.preventDefault();
        activate();
      },
      { signal: listenerSignal },
    );
  }

  window.addEventListener('blur', onWindowBlur, { signal: listenerSignal });
  window.addEventListener('focus', onWindowFocus, { signal: listenerSignal });

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      releaseGameInput();
      activeRuntime.pause();
      writeCurrentRunSave(true);
    } else if (pendingResume !== null) {
      // Keep the opening paused until the player picks resume or restart.
    } else if (paused) {
      // Keep a view-paused round paused when the tab becomes visible again.
    } else if (windowFocused && !debugStepsPaused) {
      activeRuntime.resume();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange, { signal: listenerSignal });
  const onPageHide = (): void => {
    writeCurrentRunSave(true);
  };
  window.addEventListener('pagehide', onPageHide, { signal: listenerSignal });

  if (services.gamepad !== undefined) {
    const unsubscribeGamepad = services.gamepad.subscribe(onGamepadEvent, {
      gameId: 'breakout',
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
    // window blur/focus, visibility and the gamepad subscription use
    // listenerSignal; mountSignal is separate.
    mountSignal.removeEventListener('abort', onMountAbort);
    gamepadHintElement?.remove();
    gamepadHintElement = null;
    gamepadDirectionIndex.clear();
    controller.abort();
    window.clearTimeout(readyTimer);
    clearSettlementActions();
    const debug = debugWindow();
    const api = debug.__playground;
    if (api?.gameId === 'breakout' && api.destroy === destroy) {
      delete debug.__playground;
    }
    activeScene?.destroy();
    activeRuntime.destroy();
  };

  if (debugEnabled()) {
    debugWindow().__playground = {
      gameId: 'breakout',
      // Expose the same live roundSeed the settlement link reads, so the debug
      // snapshot cannot report a different current seed.
      getState: () => ({ ...engine.state, seed: roundSeed }),
      destroy,
    };
  }

  sync();

  return { destroy };
}
