import { query, setText } from '../../core/dom';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type { ChallengeStartConfig } from '../../share/challenge-link';
import { isRecord } from '../../core/validation';
import { gamepadHintFor, type GamepadAction } from '../../share/gamepad-controls';
import {
  announcerMessageFor,
  keyboardControlFor,
  keyboardControlsFor,
  keycapLabelForCode,
  type AnnouncerEvent,
} from '../../share/keyboard-controls';
import type { ReportCard } from '../../share/report-card';
import {
  announcerHtml,
  connectGamepadView,
  createGamepadView,
  createResumeController,
  createSettlementActions,
  gameHeadingHtml,
  gameOverlayHtml,
  gamePageShellHtml,
  panelCardHtml,
  syncDifficultySelector,
} from '../game-view-shared';
import {
  abortError,
  createMountSignal,
  debugEnabled,
  debugParams,
  installDebugApi,
  resolveDebugInt,
  resolveOpeningSeed,
} from '../view-runtime';
import {
  cellContent,
  cellLabel,
  cellVisual,
  createClickSuppressor,
  createRovingFocus,
} from './board-shared';
import { resolveDebugSeed } from './debug';
import {
  DIFFICULTY_PRESETS,
  findDifficultyForConfig,
  getDifficulty,
  parseCustomDifficulty,
} from './difficulty';
import {
  createSeededRng,
  DEFAULT_MINESWEEPER_CONFIG,
  MAX_COLS,
  MAX_ROWS,
  MIN_COLS,
  MIN_ROWS,
  MinesweeperEngine,
  parseMinesweeperSavedState,
  validateConfig,
  type Cell,
  type MinesweeperCell,
  type MinesweeperConfig,
  type MinesweeperSavedState,
  type MinesweeperSnapshot,
  type MinesweeperStatus,
} from './engine';
import { bucketForConfig, createMinesweeperScores } from './scores';
import './minesweeper.css';

const CLOCK_INTERVAL_MS = 250;
/** The only board width whose narrow-screen cells keep the ≥36px promise. */
const TOUCH_TARGET_GUARANTEED_COLS = 9;
/** Hold this long on a touchscreen to toggle a flag instead of revealing. */
const LONG_PRESS_MS = 500;
/** Moving further than this while holding cancels the long press (e.g. scroll). */
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
const MOVES: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};
const TIERS = ['easy', 'normal', 'hard'] as const;

const STATUS_LABELS: Readonly<Record<MinesweeperStatus, string>> = {
  ready: '待开始',
  playing: '进行中',
  won: '胜利',
  lost: '踩雷结束',
};

/**
 * Render the three preset buttons with the active one pressed. The labels and
 * boards come from the difficulty module so the selector cannot drift from the
 * presets the parser and the engine validate against.
 */
function difficultyPresetButtonsHtml(config: Readonly<MinesweeperConfig>): string {
  const active = findDifficultyForConfig(config);
  return DIFFICULTY_PRESETS.map(
    (preset) => `<button class="button button--ghost minesweeper-preset" type=button data-difficulty="${preset.id}" data-testid="difficulty-${preset.id}" aria-pressed="${String(preset.id === active)}">${preset.label}</button>`,
  ).join('');
}

/**
 * Render the three preset score rows from the same list the selector and the
 * score store use, so ids, labels and order cannot drift.
 */
function scorePresetRowsHtml(): string {
  return DIFFICULTY_PRESETS.map(
    (preset) => `<div class=minesweeper-score data-score-bucket="${preset.id}"><dt>${preset.label}<dd data-testid="score-${preset.id}-time">—</div>`,
  ).join('');
}

/**
 * Build the keyboard legend shown in the side panels from the shared
 * Minesweeper key table. Action copy is never duplicated in the view: every
 * <dd> is derived from `keyboardControlsFor('minesweeper')`, so the shared
 * contract stays the single source of truth.
 */
function keyboardHelpHtml(testId: string): string {
  const controls = keyboardControlsFor('minesweeper');
  const rows = [controls.slice(0, 4), controls.slice(4, 6), controls.slice(6)].map(
    (group) => {
      const keys = group
        .map((control) => `<kbd>${keycapLabelForCode(control.code)}</kbd>`)
        .join('');
      const actions = [...new Set(group.map((control) => control.action))].join(' / ');
      return `<div><dt>${keys}<dd>${actions}</div>`;
  }).join('');
  return `<div class=minesweeper-keyboard-help data-testid="${testId}"><dl class=control-list>${rows}</dl></div>`;
}

/** Render the shell for one board configuration; the board itself is rebuilt later. */
function viewHtml(config: Readonly<MinesweeperConfig>): string {
  const controlsBody = `<dl class=control-list><div><dt><span class=pointer-glyph aria-hidden=true></span> 左键<dd>翻开格子</div><div><dt>右键<dd>插旗 / 取消旗</div><div><dt>触屏<dd>轻点翻开 / 长按插旗</div><div><dt>按钮<dd>重开 / 返回大厅</div></dl>${keyboardHelpHtml('keyboard-help-controls')}`;
  const statusBody = `<p class=minesweeper-summary><span>已插旗</span><strong data-testid=flag-count>0</strong><p class=minesweeper-summary><span>棋盘</span><strong data-testid=board-summary>${config.rows} × ${config.cols} · ${config.mines} 雷</strong><div class=panel-actions><button class="button button--ghost" type=button data-action=restart data-testid=restart-button>重开</button></div>`;
  const customFields = [
    ['rows', '行数', MIN_ROWS, MAX_ROWS],
    ['cols', '列数', MIN_COLS, MAX_COLS],
    ['mines', '雷数', 1, undefined],
  ]
    .map(
      ([id, label, min, max]) =>
        `<div class=minesweeper-field><label for="minesweeper-custom-${id}">${label}</label><input id="minesweeper-custom-${id}" type=number inputmode=numeric min="${min}"${max === undefined ? '' : ` max="${max}"`} step=1 name="${id}" value="${config[id as 'rows' | 'cols' | 'mines']}" data-testid="custom-${id}"></div>`,
    )
    .join('');
  const difficultyBody = `<div class=minesweeper-presets role=group aria-label=预设难度 data-testid=difficulty-presets>${difficultyPresetButtonsHtml(config)}</div><form class=minesweeper-custom data-testid=custom-difficulty-form aria-describedby=minesweeper-difficulty-error novalidate><div class=minesweeper-custom-fields>${customFields}</div><button class="button button--primary minesweeper-custom-submit" type=submit data-testid=custom-difficulty-submit>开始自定义</button><p class=minesweeper-error id=minesweeper-difficulty-error role=alert data-testid=difficulty-error hidden></form>${keyboardHelpHtml('keyboard-help-difficulty')}`;
  const scoresBody = `<p class=minesweeper-scores-empty data-testid=scores-empty>还没有记录<dl class=minesweeper-scores-list data-testid=scores-presets hidden>${scorePresetRowsHtml()}</dl><div class=minesweeper-scores-custom data-testid=scores-custom hidden><dl class=minesweeper-scores-list data-testid=scores-custom-list></dl></div><div class="panel-actions minesweeper-scores-actions"><button class="button button--ghost" type=button data-action=clear-scores data-testid=clear-scores-button aria-label=清空记录>清空记录</button></div>${keyboardHelpHtml('keyboard-help-scores')}`;
  const contentHtml = `<div class=minesweeper-layout><div class=minesweeper-main><div class=minesweeper-stage data-testid=minesweeper-stage><div class=minesweeper-board data-testid=minesweeper-board role=group aria-label="${config.rows} × ${config.cols} 扫雷棋盘"></div>${gameOverlayHtml({
            prefix: 'minesweeper',
            kicker: 'RESULT',
            title: '棋局结束',
            body: '点击「再来一局」重新开始。',
            actionsHtml: `<button class="button button--primary" type="button" data-action="restart"
                  data-testid="overlay-primary">再来一局</button>`,
            hidden: true,
            showScore: false,
          })}</div><p class=minesweeper-board-size-warning data-testid=board-size-warning role=status>大棋盘在窄屏下按比例缩小，≥36px 的触控目标只对 9×9 保证；建议横屏或改用更小的棋盘。<p class="minesweeper-hint minesweeper-pointer-hint">左键翻开格子，右键插旗标记地雷。第一次翻开总是安全的，雷区在第一次翻开后生成。<p class=minesweeper-touch-hint data-testid=touch-hint>轻点翻开格子，长按约 0.5 秒插旗 / 取消旗。长按期间移动或滚动会取消，不会误触。<div class=minesweeper-touch-actions><button class="button button--ghost" type=button data-action=restart data-testid=mobile-restart-button>重开</button></div></div><aside class=minesweeper-panel aria-label=操作与状态>${panelCardHtml({
          kicker: 'CONTROLS',
          title: '操作',
          body: controlsBody,
        })}  ${panelCardHtml({
          kicker: 'STATUS',
          title: '本局',
          body: statusBody,
        })}  ${panelCardHtml({
          kicker: 'DIFFICULTY',
          title: '难度',
          body: difficultyBody,
          className: 'minesweeper-difficulty',
          titleId: 'minesweeper-difficulty-title',
        })}  ${panelCardHtml({
          kicker: 'BEST TIMES',
          title: '最高用时',
          body: scoresBody,
          className: 'minesweeper-scores',
          titleId: 'minesweeper-scores-title',
          testId: 'scores-panel',
        })} <p class=minesweeper-hint>全部安全格翻开即获胜；插旗数量可以超过雷数，剩余雷数会随之变为负数。${announcerHtml()}</aside></div>`;
  return gamePageShellHtml({
    className: 'minesweeper-game',
    testId: 'minesweeper-game',
    status: 'ready',
    headingHtml: gameHeadingHtml({
      prefix: 'minesweeper',
      eyebrow: 'DOM · 益智 · 经典',
      title: '扫雷',
      englishTitle: 'Minesweeper',
      stats: [
        { label: '剩余雷数', value: String(config.mines), testId: 'remaining-mines' },
        { label: '用时', value: '0:00', testId: 'timer' },
        { label: '状态', value: '待开始', testId: 'status' },
      ],
    }),
    contentHtml,
  });
}

/** Build the row-major button grid for one board configuration. */
function boardHtml(config: Readonly<MinesweeperConfig>): string {
  return Array.from({ length: config.rows }, (_, row) => {
    const cells = Array.from(
      { length: config.cols },
      (_, col) =>
        `<button class=minesweeper-cell type=button tabindex=-1 data-cell data-row="${row}" data-col="${col}" data-testid="cell-${row}-${col}"></button>`,
    ).join('');
    return `<div class=minesweeper-row>${cells}</div>`;
  }).join('');
}

/** Collect the buttons of a freshly rendered board in row-major order. */
function cellButtonsFor(
  board: HTMLElement,
  config: Readonly<MinesweeperConfig>,
): HTMLButtonElement[][] {
  const cells = Array.from(
    board.querySelectorAll<HTMLButtonElement>('[data-cell]'),
  );
  return Array.from({ length: config.rows }, (_, row) =>
    cells.slice(row * config.cols, (row + 1) * config.cols),
  );
}

interface MinesweeperDebugApi {
  gameId: 'minesweeper';
  getState: () => MinesweeperSnapshot;
  /** Test seam: rebuild the mount with another board configuration. */
  setConfig: (config: MinesweeperConfig) => void;
  /** Test seam: run one settlement sync without changing the board. */
  sync: () => void;
  /** Test seam: destroy the mount without waiting for a route change. */
  destroy: () => void;
}

/**
 * Resolve the board configuration from the debug query string.
 *
 * Each integer token goes through the shared bounded parser: an absent, blank,
 * non-integer or out-of-range value falls back to that field's default, while
 * valid fields keep their explicit value. An invalid combination (for example
 * too many mines for the board) falls back to the classic beginner board
 * instead of throwing while the view mounts.
 */
function resolveDebugConfig(): Readonly<MinesweeperConfig> {
  const params = debugParams();
  const defaults = DEFAULT_MINESWEEPER_CONFIG;
  const safeFirst = (params.get('safeFirst') ?? '').trim().toLowerCase();
  try {
    return validateConfig({
      rows:
        resolveDebugInt(params.get('rows'), MIN_ROWS, MAX_ROWS) ?? defaults.rows,
      cols:
        resolveDebugInt(params.get('cols'), MIN_COLS, MAX_COLS) ?? defaults.cols,
      mines:
        resolveDebugInt(params.get('mineCount'), 1, MAX_ROWS * MAX_COLS - 1) ??
        defaults.mines,
      firstClickSafe: safeFirst !== '0' && safeFirst !== 'false',
    });
  } catch {
    return defaults;
  }
}

/**
 * Parse a fixed mine layout, e.g. `mines=0,0;0,1;...`, against the current
 * board. Invalid or incomplete layouts are ignored instead of surfacing a
 * debug-only crash to the player.
 */
function parseDebugMines(
  raw: string | null,
  config: Readonly<MinesweeperConfig>,
): readonly Cell[] | undefined {
  if (!raw) {
    return;
  }
  const cells: Cell[] = [];
  for (const part of raw.split(';').filter(Boolean)) {
    const coords = part.split(',');
    if (coords.length !== 2) {
      return;
    }
    const row = resolveDebugInt(coords[0]!, 0, config.rows - 1);
    const col = resolveDebugInt(coords[1]!, 0, config.cols - 1);
    if (
      row === undefined ||
      col === undefined ||
      cells.some((cell) => cell.row === row && cell.col === col)
    ) {
      return;
    }
    cells.push({ row, col });
  }
  return cells.length === config.mines ? cells : undefined;
}

/**
 * Resolve the board a challenge start asks for, or `null` when the mount did
 * not come from a challenge link.
 *
 * An exact board goes through the engine's own `validateConfig`, the same
 * boundary the difficulty form and the debug query use, so the view never
 * grows a second set of bounds or mine-count rules. A difficulty tier maps
 * onto the existing preset instead of defining a parallel board. The challenge
 * link codec has already validated both forms, so a rejection here is a
 * programming error rather than a bad link.
 */

/** Build the engine for one round from the already-resolved seed. */
function createRoundEngine(
  config: Readonly<MinesweeperConfig>,
  start: GameStart | undefined,
  seed: number,
): MinesweeperEngine {
  return new MinesweeperEngine({
    config,
    rng: createSeededRng(seed),
    initialMines:
      start === undefined && debugEnabled()
        ? parseDebugMines(debugParams().get('mines'), config)
        : undefined,
  });
}

/**
 * Record the start configuration of the actual board.
 *
 * A board that matches a built-in preset is recorded as its shared difficulty
 * tier, so the link stays small and keeps following that preset. Any other
 * board is recorded as its exact validated configuration. The engine's own
 * `validateConfig` has already rejected anything the codec would refuse.
 */
function challengeStartConfig(
  config: Readonly<MinesweeperConfig>,
): ChallengeStartConfig {
  const difficulty = findDifficultyForConfig(config);
  return difficulty === null
    ? { board: config }
    : {
        difficulty:
          TIERS[
            DIFFICULTY_PRESETS.findIndex((preset) => preset.id === difficulty)
          ]!,
      };
}

function formatTime(elapsedMs: number): string {
  const seconds = Math.floor(elapsedMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * State stored behind `minesweeper.run`: the restored engine snapshot plus the
 * opening seed, so a resumed round keeps the challenge link it would have
 * produced had it never been refreshed.
 */
interface MinesweeperRunState {
  readonly seed: number;
  readonly engine: MinesweeperSavedState;
}

/**
 * Validate an untrusted `minesweeper.run` state. Only an unfinished (playing)
 * round is resumable; a finished or pre-reveal state self-heals like corrupt
 * data instead of reopening a stale prompt.
 */
function parseMinesweeperRunState(value: unknown): MinesweeperRunState | null {
  if (!isRecord(value)) {
    return null;
  }
  const { seed, engine } = value;
  if (typeof seed !== 'number' || (seed >>> 0) !== seed) {
    return null;
  }
  const saved = parseMinesweeperSavedState(engine);
  return saved !== null && saved.status === 'playing'
    ? { seed, engine: saved }
    : null;
}

export async function mountMinesweeper(
  root: HTMLElement,
  services: GameServices,
  mountSignal: AbortSignal,
  start?: GameStart,
): Promise<GameHandle> {
  if (mountSignal.aborted) {
    throw abortError();
  }
  // A daily start names the local calendar day this mount settles for. Capture
  // it once here so a restart or a difficulty switch keeps writing the same
  // date even though the board rebuild drops the round's other start context.
  // The shared resume controller owns the run-save read / write / clear rules:
  // a challenge or ghost start has no mode and never touches the run-save key.
  const [
    runMode,
    dailyDate,
    initialPendingResume,
    writeResume,
    clearResume,
  ] = createResumeController<MinesweeperRunState>(
    services.storage,
    'minesweeper',
    start,
    parseMinesweeperRunState,
  );
  // A challenge start outranks the debug query and the default board, so a
  // shared link always opens the round it names.
  const startConfig =
    start === undefined
      ? null
      : 'board' in start.config
        ? validateConfig(start.config.board)
        : getDifficulty(
            DIFFICULTY_PRESETS[TIERS.indexOf(start.config.difficulty)]!.id,
          );
  const initialConfig =
    startConfig ?? (debugEnabled() ? resolveDebugConfig() : DEFAULT_MINESWEEPER_CONFIG);
  root.innerHTML = viewHtml(initialConfig);
  const byId = <T extends Element = HTMLElement>(
    id: string,
    scope: ParentNode = root,
  ): T => query<T>(scope, `[data-testid="${id}"]`);
  const msg = (event: AnnouncerEvent): string =>
    announcerMessageFor('minesweeper', event);

  const gameRoot = byId<HTMLElement>('minesweeper-game');
  const stageElement = byId<HTMLElement>('minesweeper-stage');
  const boardElement = byId<HTMLElement>('minesweeper-board');
  const overlay = byId<HTMLElement>('overlay');
  const overlayKicker = byId<HTMLElement>('overlay-kicker');
  const overlayTitle = byId<HTMLElement>('overlay-title');
  const overlayBody = byId<HTMLElement>('overlay-body');
  const overlayActions = byId<HTMLElement>('overlay-actions');
  const primaryButton = byId<HTMLButtonElement>('overlay-primary');
  const restartButton = byId<HTMLButtonElement>('restart-button');
  const mobileRestartButton = byId<HTMLButtonElement>('mobile-restart-button');
  const remainingElement = byId<HTMLElement>('remaining-mines');
  const flagCountElement = byId<HTMLElement>('flag-count');
  const timerElement = byId<HTMLElement>('timer');
  const statusElement = byId<HTMLElement>('status');
  const boardSummary = byId<HTMLElement>('board-summary');
  const announcer = byId<HTMLElement>('announcer');
  const controlsCard = query<HTMLElement>(root, '.minesweeper-panel .panel-card');
  const presetButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('button[data-difficulty]'),
  );
  const rowsInput = byId<HTMLInputElement>('custom-rows');
  const colsInput = byId<HTMLInputElement>('custom-cols');
  const minesInput = byId<HTMLInputElement>('custom-mines');
  const customForm = byId<HTMLFormElement>('custom-difficulty-form');
  const customSubmit = byId<HTMLButtonElement>('custom-difficulty-submit');
  const difficultyError = byId<HTMLElement>('difficulty-error');
  const scoresEmpty = byId<HTMLElement>('scores-empty');
  const scoresPresets = byId<HTMLElement>('scores-presets');
  const scoresCustom = byId<HTMLElement>('scores-custom');
  const scoresCustomList = byId<HTMLElement>('scores-custom-list');
  const clearScoresButton = byId<HTMLButtonElement>('clear-scores-button');
  const presetScoreElements = DIFFICULTY_PRESETS.map((preset) => ({
    preset,
    element: byId(`score-${preset.id}-time`),
  }));
  const scores = createMinesweeperScores(services.storage);

  const [listenerSignal, disposeListenerSignal] = createMountSignal(mountSignal);
  const listenerOptions = { signal: listenerSignal };

  let clock: number | null = null;
  let lastTickAt = 0;
  let lastStatus: MinesweeperStatus = 'ready';
  let currentConfig: Readonly<MinesweeperConfig> = DEFAULT_MINESWEEPER_CONFIG;
  /**
   * Friend's card while the mount still belongs to the challenge that opened
   * it; a local board rebuild starts an unrelated round, so it drops this.
   */
  let friendCard = start?.challenge?.card ?? null;
  /** Challenge start still describing this round; cleared by a board rebuild. */
  let roundStart: GameStart | undefined = start;
  /**
   * Debug seed pinned for this mount. Inside the debug seam an explicit
   * `?seed=` value is normalized to uint32 and a missing one keeps the
   * documented seed 1; every other mount passes `undefined` so the shared
   * opening-seed helper draws a fresh random seed.
   */
  const debugSeed = debugEnabled()
    ? resolveDebugSeed(debugParams().get('seed'))
    : undefined;
  /**
   * Seed that opens one round. A challenge start wins over the debug seam, so
   * the same shared link reopens the same seeded opening; the first click then
   * plants the same mines. The same value drives the engine and the settlement
   * link, so "发起挑战" can reproduce this round instead of an unrelated one.
   */
  const initialSeed = resolveOpeningSeed(roundStart, debugSeed);
  let roundSeed = initialSeed;
  /** Start configuration the current board records in its challenge link. */
  let roundConfig: ChallengeStartConfig = challengeStartConfig(initialConfig);
  let engine: MinesweeperEngine;
  let cellButtons: HTMLButtonElement[][] = [];
  /** The shared roving tab stop and keyboard focus position on the board. */
  const rovingFocus = createRovingFocus(() => cellButtons);
  /** Whether the opening resume prompt is blocking every game action. */
  let resumePending = initialPendingResume !== null;
  /** Validated snapshot waiting behind the resume prompt. */
  let pendingResumeState: MinesweeperRunState | null = initialPendingResume;
  /** Prompt element while waiting for the player's choice. */
  let resumePromptElement: HTMLElement | null = null;
  /**
   * Shared settlement actions for the finished overlay. The controller owns the
   * report save action, the challenge action, the achievement feedback and the
   * report / daily writes, all pinned to the first sync that sees this finished
   * game. It is rebuilt only when a local board rebuild drops the mount's
   * challenge context so the new round is not compared with a friend's card.
   */
  function createSettlementFor(friend: ReportCard | null) {
    return createSettlementActions<MinesweeperSnapshot>(
      'minesweeper',
      services.storage,
      overlayActions,
      announcer,
      dailyDate,
      friend,
      {
        actionOrder: ['save', 'challenge', 'achievement'],
        skipAfterFailedRead: true,
      },
    );
  }
  let [ensureSettlementActions, clearSettlementActions] =
    createSettlementFor(friendCard);

  interface TouchGesture {
    readonly pointerId: number;
    readonly row: number;
    readonly col: number;
    readonly startX: number;
    readonly startY: number;
    readonly startScrollX: number;
    readonly startScrollY: number;
    timer: number | null;
    longPressed: boolean;
  }

  let touchGesture: TouchGesture | null = null;
  // Gesture-level click suppression delegated to the shared controller:
  // tokens are keyed by pointer id and keep a detached target (`null`) across
  // restart / rebuild until that finger's release click is swallowed.
  const clickSuppressor = createClickSuppressor();

  function endTouchGesture(suppressClick: boolean, detachTarget = false): void {
    if (!touchGesture) {
      return;
    }
    if (touchGesture.timer !== null) {
      window.clearTimeout(touchGesture.timer);
      touchGesture.timer = null;
    }
    if (suppressClick) {
      // Keep this finger's release click from revealing the cell, even if a
      // second finger starts its own gesture in the meantime. Restart /
      // rebuild cancel the gesture while the finger is still down, so they
      // detach the token: an intervening press must not drop it, and a rebuild
      // can change the cell under the finger.
      clickSuppressor.suppressNextClick(
        touchGesture.pointerId,
        detachTarget ? null : { row: touchGesture.row, col: touchGesture.col },
      );
    }
    touchGesture = null;
  }

  function flagFromLongPress(gesture: TouchGesture): void {
    // The release must not reveal the cell on the synthetic click.
    gesture.longPressed = true;
    clickSuppressor.suppressNextClick(gesture.pointerId, {
      row: gesture.row,
      col: gesture.col,
    });
    toggleFlag(gesture.row, gesture.col);
  }

  function stopClock(): void {
    if (clock === null) {
      return;
    }
    window.clearInterval(clock);
    clock = null;
  }

  function startClock(): void {
    if (clock !== null || resumePending) {
      return;
    }
    lastTickAt = performance.now();
    clock = window.setInterval(() => {
      const now = performance.now();
      const delta = now - lastTickAt;
      lastTickAt = now;
      engine.tick(delta);
      setText(timerElement, formatTime(engine.elapsedMs));
      persistRun();
    }, CLOCK_INTERVAL_MS);
  }

  /**
   * Save the current unfinished round, never before the player starts it and
   * never while the resume prompt is waiting for a choice. A settled round is
   * cleared by {@link syncResumableRun} instead. The shared controller skips
   * unchanged snapshots and refreshes `savedAt` when `force` is set on pause,
   * page hide and destroy.
   */
  function persistRun(force = false): void {
    if (
      runMode === null ||
      resumePending ||
      engine.currentStatus !== 'playing' ||
      (runMode === 'daily' && dailyDate === null)
    ) {
      return;
    }
    writeResume(
      { seed: roundSeed >>> 0, engine: engine.exportState() },
      force,
    );
  }



  /**
   * Show the opening resume prompt over the untouched ready board. Nothing is
   * timed, planted or written until the player chooses one of its buttons.
   */
  function showResumePrompt(saved: MinesweeperRunState): void {
    const { config, elapsedMs } = saved.engine;
    stageElement.insertAdjacentHTML(
      'beforeend',
      `<div class="minesweeper-overlay minesweeper-resume" data-testid=run-resume-prompt role=dialog aria-modal=true aria-labelledby=minesweeper-resume-title><div class="minesweeper-overlay-card minesweeper-resume-card"><p class=panel-kicker>RESUME<h2 id=minesweeper-resume-title>继续上一局？</h2><p class=minesweeper-overlay-body>上一局 ${config.rows} × ${config.cols} · ${config.mines} 雷，已用时 ${formatTime(elapsedMs)}。<div class="minesweeper-overlay-actions minesweeper-resume-actions"><button class="button button--primary" type=button data-testid=run-resume>继续上一局</button><button class="button button--ghost" type=button data-testid=run-discard>重新开始</button></div></div></div>`,
    );
    resumePromptElement = byId('run-resume-prompt', stageElement);
    byId<HTMLButtonElement>('run-resume', stageElement).focus({
      preventScroll: true,
    });
  }

  function resumeRound(): void {
    const saved = pendingResumeState;
    if (!resumePending || saved === null) {
      return;
    }
    const restored = MinesweeperEngine.restore(saved.engine);
    resumePending = false;
    pendingResumeState = null;
    resumePromptElement?.remove();
    resumePromptElement = null;
    if (restored === null) {
      clearResume();
      restart();
      return;
    }
    // Rebuild the board from the saved config without clearing the snapshot,
    // then keep going from the saved clock and RNG progress.
    applyConfig(saved.engine.config, saved.seed, true, {
      engine: restored,
      clearResumable: false,
    });
    announce(msg('resume'));
  }

  function discardResume(): void {
    if (!resumePending) {
      return;
    }
    resumePending = false;
    pendingResumeState = null;
    resumePromptElement?.remove();
    resumePromptElement = null;
    clearResume();
    restart();
  }


  /**
   * Mark the preset matching `currentConfig` as pressed (or none for a custom
   * board) and keep the custom fields showing the active rows, columns and
   * mines. A custom board equal to a preset therefore lights that preset up.
   */
  function syncDifficultyControls(): void {
    syncDifficultySelector(
      root,
      findDifficultyForConfig(currentConfig),
      '[data-testid="difficulty-presets"]',
    );
    rowsInput.value = String(currentConfig.rows);
    colsInput.value = String(currentConfig.cols);
    minesInput.value = String(currentConfig.mines);
  }

  /**
   * Re-render the best-time panel from storage.
   *
   * Presets keep their fixed order (initial difficulty, then intermediate and
   * expert) and show a dash when only other buckets have records; custom boards
   * are one row each and only appear once they have a record. An empty table
   * shows the empty-state copy instead of three dash rows. Restarting or
   * switching difficulty only re-reads the table, so the board cannot be lost.
   */
  function renderScores(): void {
    const entries = scores.list();
    const bestByBucket = new Map(
      entries.map((entry) => [entry.bucket.id, entry.elapsedMs] as const),
    );

    scoresEmpty.hidden = entries.length > 0;
    scoresPresets.hidden = entries.length === 0;
    for (const { preset, element } of presetScoreElements) {
      const elapsedMs = bestByBucket.get(preset.id);
      setText(element, elapsedMs === undefined ? '—' : formatTime(elapsedMs));
    }

    const customEntries = entries.filter(
      (entry) =>
        !presetScoreElements.some(({ preset }) => preset.id === entry.bucket.id),
    );
    scoresCustom.hidden = customEntries.length === 0;
    scoresCustomList.innerHTML = customEntries
      .map(
        (entry) =>
          `<div class=minesweeper-score data-score-bucket="${entry.bucket.id}"><dt>${entry.bucket.label}<dd>${formatTime(entry.elapsedMs)}</div>`,
      )
      .join('');
    // The button stays in the DOM on an empty table so the card does not shift
    // when the last record appears or disappears.
    clearScoresButton.disabled = entries.length === 0;
  }



  /**
   * Rebuild the whole game for `rawConfig`: stop the old clock, cancel the
   * pending touch gesture while keeping its release-click suppression, replace
   * the board DOM and engine, reset the HUD and move focus out of the overlay
   * if it was about to hide. Board, selector and form listeners live on the
   * stable `boardElement` / `customForm` / `root` and the listener signal, so
   * this path never adds listeners or intervals.
   */
  function applyConfig(
    rawConfig: MinesweeperConfig,
    seed?: number,
    keepChallenge = false,
    options: {
      readonly engine?: MinesweeperEngine;
      readonly clearResumable?: boolean;
    } = {},
  ): void {
    const clearResumable = options.clearResumable !== false;
    // The opening prompt freezes every rebuild except its own resume call.
    if (resumePending && clearResumable) {
      return;
    }
    let config: Readonly<MinesweeperConfig>;
    try {
      config = validateConfig(rawConfig);
    } catch {
      // Debug-only callers may pass anything; never leave a half-built board.
      config = DEFAULT_MINESWEEPER_CONFIG;
    }
    if (clearResumable) {
      clearResume();
    }
    const activeElement = document.activeElement;
    const focusWasInOverlay = overlay.contains(activeElement);
    const focusWasInBoard = boardElement.contains(activeElement);
    // A rebuild is a new local round. Only the initial mount still belongs to
    // the challenge link (and may show the friend's card); switching a preset
    // or board must not keep that unrelated context.
    if (!keepChallenge) {
      roundStart = undefined;
      friendCard = null;
    }
    currentConfig = config;
    roundSeed = seed ?? resolveOpeningSeed(roundStart, debugSeed);
    roundConfig = challengeStartConfig(config);
    setText(difficultyError, '');
    difficultyError.hidden = true;

    stopClock();
    // A rebuilt board is a fresh game: drop the finished game's settlement
    // actions before the new engine so they cannot leak into the next board.
    // The shared settlement controller captured the mount's friend card, so a
    // local rebuild also starts a fresh controller without that context.
    clearSettlementActions();
    if (!keepChallenge) {
      [ensureSettlementActions, clearSettlementActions] =
        createSettlementFor(null);
    }
    // Like restart, a rebuild must keep the suppression that cancelTouchGesture
    // adds: the finger is still down and its release click will target the
    // rebuilt board. Rows / columns may change, so the token is detached from
    // the old cell and swallows that click wherever it lands.
    endTouchGesture(true, true);

    stageElement.style.cssText = `--rows:${config.rows};--cols:${config.cols}`;
    // Only 9×9 keeps the 36px touch-target guarantee; the narrow-screen warning
    // is keyed off this state instead of duplicating the column check in CSS.
    gameRoot.dataset.largeBoard = String(config.cols > TOUCH_TARGET_GUARANTEED_COLS);
    // Square boards derive the stage height from the unpadded board in CSS;
    // this keeps WebKit's aspect-ratio handling from stretching the padded
    // stage (see minesweeper.css).
    gameRoot.dataset.squareBoard = String(config.rows === config.cols);
    const size = `${config.rows} × ${config.cols}`;
    boardElement.setAttribute('aria-label', `${size} 扫雷棋盘`);
    setText(boardSummary, `${size} · ${config.mines} 雷`);

    boardElement.innerHTML = boardHtml(config);
    cellButtons = cellButtonsFor(boardElement, config);
    // A new board starts its roving tab stop and keyboard focus at the
    // top-left cell, independent of the previous board's focus position.
    rovingFocus.reset();
    // A challenge start replaces the debug seam: its seed drives the mine
    // placement, so the same start and first click replay the same seeded
    // opening instead of depending on the query string or Math.random. Every
    // round now carries its own resolved seed, which is also what the
    // settlement link records. A resumed round brings its already-restored
    // engine instead of building an empty one.
    engine =
      options.engine ?? createRoundEngine(config, roundStart, roundSeed);

    setText(announcer, '');
    lastStatus = engine.currentStatus;

    syncDifficultyControls();
    renderScores();
    sync();

    // Hiding the overlay while its restart button owns focus would leave focus
    // on an invisible control. Move it to the selected preset (or the custom
    // submit button for a custom board) instead.
    if (focusWasInOverlay) {
      const activePreset = presetButtons.find(
        (button) => button.getAttribute('aria-pressed') === 'true',
      );
      (activePreset ?? customSubmit).focus();
    } else if (focusWasInBoard) {
      // A rebuild that removed the focused cell keeps keyboard focus inside
      // the new board instead of dropping it on <body>.
      rovingFocus.focusCell(0, 0);
    }
  }

  applyConfig(initialConfig, initialSeed, true, { clearResumable: false });
  if (initialPendingResume !== null) {
    showResumePrompt(initialPendingResume);
  }

  function announce(message: string): void {
    setText(announcer, message);
  }

  function renderCell(cell: MinesweeperCell, status: MinesweeperStatus): void {
    const button = cellButtons[cell.row]?.[cell.col];
    if (!button) {
      return;
    }
    const visual = cellVisual(cell, { exposeMines: status === 'lost' });
    const data = button.dataset;
    data.state = visual;
    if (cell.revealed) data.revealed = 'true';
    else delete data.revealed;
    if (visual === 'revealed' && cell.adjacentMines > 0)
      data.number = String(cell.adjacentMines);
    else delete data.number;
    if (visual === 'mine' || visual === 'exploded') data.mine = 'true';
    else delete data.mine;
    button.textContent = cellContent(visual, cell.adjacentMines);
    button.ariaLabel = cellLabel(
      cell.row,
      cell.col,
      visual,
      cell.adjacentMines,
    );
  }

  function sync(): void {
    const state = engine.state;
    const finished = state.status === 'won' || state.status === 'lost';
    const time = formatTime(state.elapsedMs);
    gameRoot.dataset.status = state.status;
    for (const cell of state.board.flat()) {
      renderCell(cell, state.status);
    }
    setText(remainingElement, String(state.remainingMines));
    setText(flagCountElement, String(state.flaggedCount));
    setText(timerElement, time);
    setText(statusElement, STATUS_LABELS[state.status]);
    overlay.hidden = !finished;
    if (finished) {
      const won = state.status === 'won';
      setText(overlayKicker, won ? 'CLEARED' : 'BOOM');
      setText(overlayTitle, won ? '扫雷成功' : '踩到地雷');
      setText(
        overlayBody,
        won
          ? `全部安全格已翻开，用时 ${time}。`
          : `本局用时 ${time}，点击「再来一局」重新开始。`,
      );
      // The finished overlay carries exactly one shared save action and one
      // challenge action; ready / playing overlays never keep either from a
      // previous game.
      ensureSettlementActions(state, roundSeed, roundConfig);
    } else {
      clearSettlementActions();
    }

    if (state.status === 'playing') {
      startClock();
      persistRun();
    } else {
      stopClock();
      if (state.status !== 'ready') {
        clearResume();
      }
    }

    if (state.status !== lastStatus) {
      // The win chime belongs to entering the won state. A first reveal can
      // clear the whole board before the view ever observes "playing", so the
      // transition may be ready -> won as well as playing -> won. A repeated
      // sync, a restart or a board rebuild cannot play it again. The same
      // one-shot transition is what records the best time, so a lost game and
      // a restart never touch the table.
      if (state.status === 'won') {
        scores.record(bucketForConfig(currentConfig), state.elapsedMs);
        renderScores();
        services.audio.play('win');
      }
      announce(
        msg(
          state.status === 'playing'
            ? 'start'
            : state.status === 'won'
              ? 'win'
              : 'mine',
        ),
      );
      lastStatus = state.status;
      if (finished) {
        primaryButton.focus({ preventScroll: true });
      }
    }
  }

  function currentCell(target: EventTarget | null): { row: number; col: number } | null {
    if (!(target instanceof Element)) {
      return null;
    }
    const button = target.closest<HTMLElement>('[data-cell]');
    if (!button || !boardElement.contains(button)) {
      return null;
    }
    return {
      row: Number(button.dataset.row),
      col: Number(button.dataset.col),
    };
  }

  function reveal(row: number, col: number): void {
    if (resumePending) {
      return;
    }
    const status = engine.currentStatus;
    if (status === 'won' || status === 'lost') {
      return;
    }
    services.audio.unlock();
    const statusBefore = lastStatus;
    const result = engine.reveal(row, col);
    if (result.hitMine) {
      services.audio.play('mine');
    } else if (result.revealed.length > 0) {
      services.audio.play('reveal');
    }
    sync();
    // Status changes (win / mine) have their own announcement inside sync. A
    // safe reveal also speaks the revealed cell; when this same reveal moved
    // ready -> playing, keep the shared start message in the same live-region
    // update instead of overwriting it in the same tick.
    if (
      result.revealed.length > 0 &&
      !result.hitMine &&
      result.status === 'playing'
    ) {
      const state = engine.state;
      const cell = state.board[row]?.[col];
      if (cell) {
        const label = cellLabel(
          cell.row,
          cell.col,
          cellVisual(cell),
          cell.adjacentMines,
        );
        announce(
          statusBefore === 'ready'
            ? `${msg('start')}，${label}`
            : label,
        );
      }
    }
  }

  function toggleFlag(row: number, col: number): void {
    if (resumePending) {
      return;
    }
    const status = engine.currentStatus;
    if (status === 'won' || status === 'lost') {
      return;
    }
    services.audio.unlock();
    const result = engine.toggleFlag(row, col);
    if (result.changed) {
      services.audio.play('flag');
    }
    sync();
    if (result.changed) {
      announce(msg(result.flagged ? 'flag' : 'unflag'));
    }
  }

  function restart(): void {
    if (resumePending) {
      return;
    }
    clearResume();
    // A restart from another finger must not let a held cell's timer flag the
    // fresh board a moment later. Restart keeps the board layout, but it
    // cancels the gesture while the finger is down, so detach the token: a
    // press from another finger before this one lifts must not drop it.
    endTouchGesture(true, true);
    services.audio.unlock();
    clearSettlementActions();
    // Restart starts a new round. An ordinary round draws a fresh seed so the
    // next settlement describes the restarted board; a debug or challenge
    // opening keeps its pinned seed under the existing seam. A local rebuild
    // has already dropped `roundStart`, so its restart draws a fresh seed too.
    roundSeed = resolveOpeningSeed(roundStart, debugSeed);
    engine = createRoundEngine(currentConfig, roundStart, roundSeed);
    lastStatus = engine.currentStatus;
    // Every new round keeps the same deterministic roving landing point,
    // even though the rebuilt engine reuses the existing cell buttons.
    rovingFocus.reset();
    sync();
    // A rejected custom board can leave a stale alert and field values while
    // the active game still uses the previous config. Restarting is a fresh
    // game action, so clear that transient error and show the active config.
    setText(difficultyError, '');
    difficultyError.hidden = true;
    syncDifficultyControls();
    renderScores();
    announce(msg('restart'));
    // The overlay hides with focus still inside it, so move focus back to a
    // visible restart control once the new board is ready. On touch layouts the
    // compact button next to the board is preferred even when the restart came
    // from the sidebar button, which can sit below the phone fold; desktop
    // hides the touch actions and keeps the sidebar button.
    // Let focus scroll the target into view: a sidebar restart on a phone can
    // leave the compact button above the fold, and a focused off-screen button
    // would only look like the focus was lost.
    (mobileRestartButton.offsetParent !== null
      ? mobileRestartButton
      : restartButton
    ).focus();
  }

  boardElement.addEventListener(
    'focusin',
    (event) => {
      const cell = currentCell(event.target);
      if (!cell) {
        return;
      }
      rovingFocus.setCurrent(cell.row, cell.col);
    },
    listenerOptions,
  );

  // Keyboard keys are owned only while focus is on a board cell. Other
  // controls (custom difficulty inputs, preset/submit/restart buttons) keep
  // every key native because the view never intercepts them.
  const keyboardCodeFor = (event: KeyboardEvent): string =>
    event.code ||
    (event.key === 'Spacebar'
      ? 'Space'
      : event.key === ' '
        ? 'Space'
        : event.key.length === 1
          ? `Key${event.key.toUpperCase()}`
          : event.key);
  root.addEventListener(
    'keydown',
    (event) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing
      ) {
        return;
      }
      const code = keyboardCodeFor(event);
      const cell = currentCell(event.target);
      // Only board cells own keyboard shortcuts; every other control keeps its
      // native keys instead of being swallowed by board shortcuts.
      if (!cell || !keyboardControlFor('minesweeper', code)) {
        return;
      }
      if (code === 'Enter' || code === 'Space') {
        // A focused cell is a native <button>: the initial Enter / Space must
        // reach its native activation (click with detail 0), which the common
        // cell click handler turns into a reveal. Only auto-repeat is
        // cancelled so a held key cannot reveal again.
        if (event.repeat) {
          event.preventDefault();
        }
        return;
      }
      // Board-owned keys always suppress the browser default (including
      // auto-repeat scrolling / text input); a repeat only skips the action.
      event.preventDefault();
      if (event.repeat) {
        return;
      }
      const move = MOVES[code];
      if (move) {
        rovingFocus.move(cell.row, cell.col, move[0], move[1]);
      } else if (code === 'KeyF') {
        toggleFlag(cell.row, cell.col);
      }
    },
    listenerOptions,
  );

  boardElement.addEventListener(
    'pointerdown',
    (event) => {
      if (resumePending) {
        return;
      }
      // Any new press supersedes a pending touch hold: a second finger, a
      // mouse click after a cancelled hold, or a pen tap.
      endTouchGesture(true);
      // A pending token whose finger has lifted has no release click we can
      // attribute, so drop it rather than let it swallow this new press's
      // click. A gesture cancelled by movement or scroll still has its finger
      // down, though: another pointer's press must not clear that finger's
      // suppression, because its own release click is still coming. Keep a
      // still-held token unless this press lands on the token's own cell: a tap
      // on the same cell is ambiguous, so the new press wins. A detached token
      // is kept the same way.
      const cell = currentCell(event.target);
      clickSuppressor.preparePointerDown(event.pointerId, cell);
      if (event.pointerType !== 'touch') {
        return;
      }
      clickSuppressor.beginPointer(event.pointerId);
      if (!cell) {
        return;
      }
      const gesture: TouchGesture = {
        pointerId: event.pointerId,
        row: cell.row,
        col: cell.col,
        startX: event.clientX,
        startY: event.clientY,
        startScrollX: window.scrollX,
        startScrollY: window.scrollY,
        timer: null,
        longPressed: false,
      };
      gesture.timer = window.setTimeout(() => {
        gesture.timer = null;
        if (touchGesture !== gesture || gesture.longPressed) {
          return;
        }
        // The scroll event is dispatched asynchronously and can arrive after
        // this timer under load. The offset is the source of truth: a scroll
        // that moved the page before the hold completed cancels the flag even
        // if its event has not been delivered yet.
        if (
          window.scrollX !== gesture.startScrollX ||
          window.scrollY !== gesture.startScrollY
        ) {
          endTouchGesture(true);
          return;
        }
        flagFromLongPress(gesture);
      }, LONG_PRESS_MS);
      touchGesture = gesture;
    },
    listenerOptions,
  );

  boardElement.addEventListener(
    'pointermove',
    (event) => {
      if (!touchGesture || touchGesture.pointerId !== event.pointerId) {
        return;
      }
      const distance = Math.hypot(
        event.clientX - touchGesture.startX,
        event.clientY - touchGesture.startY,
      );
      // A drag is a scroll / accidental movement, not a long press or a tap.
      if (distance > LONG_PRESS_MOVE_TOLERANCE_PX) {
        endTouchGesture(true);
      }
    },
    listenerOptions,
  );

  boardElement.addEventListener(
    'pointerup',
    (event) => {
      clickSuppressor.endPointer(event.pointerId);
      if (touchGesture?.pointerId === event.pointerId) {
        // A quick tap reaches the click handler below and reveals exactly once.
        endTouchGesture(false);
      }
    },
    listenerOptions,
  );

  boardElement.addEventListener(
    'pointercancel',
    (event) => {
      if (touchGesture?.pointerId === event.pointerId) {
        // A cancelled pointer never produces a click, so cancel without adding
        // a suppression token.
        endTouchGesture(false);
      }
      // Drop only this pointer's token: its click cannot arrive any more,
      // while another finger's pending release click keeps its suppression.
      clickSuppressor.clearPointer(event.pointerId);
    },
    listenerOptions,
  );
  // A rebuild can remove the element that holds implicit touch capture, so the
  // terminal pointer event may never reach the board. Clear liveness at the
  // window level as a backstop; otherwise a detached token would stay pending
  // and its release click would no longer be swallowed.
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(
      type,
      (event) => clickSuppressor.endPointer(event.pointerId),
      listenerOptions,
    );
  }
  boardElement.addEventListener(
    'pointerleave',
    () => endTouchGesture(true),
    listenerOptions,
  );

  // Scrolling must cancel a pending flag even when the browser does not send
  // pointercancel (for example a programmatic scroll or a nested scroller).
  window.addEventListener('scroll', () => endTouchGesture(true), {
    capture: true,
    passive: true,
    ...listenerOptions,
  });

  boardElement.addEventListener(
    'click',
    (event) => {
      // The shared suppressor matches a pending touch release click by its
      // target cell (WebKit reports a different pointer id for the click),
      // swallows detached tokens once their finger has lifted, and never
      // consumes keyboard activation (`detail === 0`).
      const cell = currentCell(event.target);
      if (clickSuppressor.consumeClick(cell, event.detail)) {
        return;
      }
      if (cell) {
        reveal(cell.row, cell.col);
      }
    },
    listenerOptions,
  );

  boardElement.addEventListener(
    'contextmenu',
    (event) => {
      const cell = currentCell(event.target);
      if (!cell) {
        return;
      }
      // Keep the browser menu closed so right-click stays a flag toggle and a
      // touch long press never opens the native menu or selects text.
      event.preventDefault();
      if (resumePending) {
        return;
      }
      // Touch long presses are owned by the 500 ms timer; a contextmenu that
      // arrives while the finger is down must not toggle the flag a second
      // time. Mouse right-click keeps its existing behavior.
      if (
        (event as PointerEvent).pointerType === 'touch' ||
        touchGesture !== null
      ) {
        // Some touch browsers fire the native contextmenu at the same moment
        // as our timer. Whichever runs first owns the flag; if the menu wins,
        // disarm the timer so one hold still toggles exactly once.
        if (touchGesture && !touchGesture.longPressed) {
          if (touchGesture.timer !== null) {
            window.clearTimeout(touchGesture.timer);
            touchGesture.timer = null;
          }
          flagFromLongPress(touchGesture);
        }
        return;
      }
      toggleFlag(cell.row, cell.col);
    },
    listenerOptions,
  );

  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }
      const button = event.target.closest<HTMLButtonElement>('button');
      if (!button || !root.contains(button)) {
        return;
      }
      const { testid, difficulty, action } = button.dataset;
      if (testid === 'run-resume') {
        resumeRound();
        return;
      }
      if (testid === 'run-discard') {
        discardResume();
        return;
      }
      if (difficulty !== undefined) {
        if (!resumePending) {
          const preset = DIFFICULTY_PRESETS.find(
            (candidate) => candidate.id === difficulty,
          );
          if (preset) {
            applyConfig(preset);
          }
        }
        return;
      }
      if (action === 'restart') {
        if (!resumePending) {
          restart();
        }
      } else if (action === 'clear-scores') {
        scores.clear();
        renderScores();
        announce('最高用时记录已清空');
      }
    },
    listenerOptions,
  );

  customForm.addEventListener(
    'submit',
    (event) => {
      // Always own the submission so a rejected custom board never reloads the
      // page or escapes the view. A parse failure only updates the alert; the
      // current board, clock and preset selection stay untouched.
      event.preventDefault();
      if (resumePending) {
        return;
      }
      const result = parseCustomDifficulty(
        rowsInput.value,
        colsInput.value,
        minesInput.value,
      );
      if (!result.ok) {
        difficultyError.hidden = false;
        setText(difficultyError, result.message);
        return;
      }
      applyConfig(result.config);
    },
    listenerOptions,
  );

  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        persistRun(true);
        stopClock();
      } else if (!resumePending && engine.currentStatus === 'playing') {
        startClock();
      }
    },
    listenerOptions,
  );
  window.addEventListener(
    'pagehide',
    () => persistRun(true),
    listenerOptions,
  );

  let destroyed = false;

  function applyGamepadAction(action: GamepadAction): void {
    if (resumePending) {
      return;
    }
    const move = MOVES[action];
    if (move) {
      // Like the keyboard arrows, navigation belongs to the board: a finished
      // round keeps focus on the overlay instead of moving it behind it.
      if (
        engine.currentStatus !== 'ready' &&
        engine.currentStatus !== 'playing'
      ) {
        return;
      }
      rovingFocus.move(rovingFocus.row, rovingFocus.col, move[0], move[1]);
    } else if (action === 'primary') {
      reveal(rovingFocus.row, rovingFocus.col);
    } else if (action === 'flag') {
      toggleFlag(rovingFocus.row, rovingFocus.col);
    } else if (action === 'restart') {
      restart();
    }
  }

  // Shared gamepad view: the single connection hint appended to the controls
  // card while any controller is connected, plus press / tap routing. `tap`
  // keeps the tap-only service fallback, while a press/tap pair still fires
  // once. connectGamepadView owns the gameId subscription, the initial hint
  // sync and the signal cleanup; leaving the route aborts listenerSignal, which
  // stops gamepad input even before the shell finishes tearing the view down.
  connectGamepadView(
    createGamepadView(
      controlsCard,
      'minesweeper-hint',
      gamepadHintFor('minesweeper'),
      applyGamepadAction,
      { hintPlacement: 'append', tap: true },
    ),
    services.gamepad,
    'minesweeper',
    listenerSignal,
  );

  let uninstallDebugApi: (() => void) | undefined;
  const destroy = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    disposeListenerSignal();
    // Leaving the route flushes the latest elapsed state; settled, ready and
    // prompt-blocked rounds are no-ops inside persistRun.
    persistRun(true);
    endTouchGesture(true);
    // No further click can reach this mount; drop any pending suppression
    // tokens and the pointer liveness they consult.
    clickSuppressor.clear();
    stopClock();
    // The mount may be detached without its root being removed immediately, so
    // a finished game's settlement actions must not survive `destroy`.
    clearSettlementActions();
    uninstallDebugApi?.();
  };

  if (debugEnabled()) {
    uninstallDebugApi = installDebugApi<MinesweeperDebugApi>({
      gameId: 'minesweeper',
      getState: () => engine.state,
      setConfig: (config) => applyConfig(config),
      sync,
      destroy,
    });
  }

  sync();

  return { destroy };
}
