import { query, setText } from '../../core/dom';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type { GamepadEvent } from '../../core/gamepad';
import type { ChallengeStartConfig } from '../../share/challenge-link';
import { gamepadHintFor, type GamepadAction } from '../../share/gamepad-controls';
import {
  hasRecordedAchievementProgress,
  readAchievementProgressSnapshot,
  type AchievementProgress,
} from '../../share/achievements';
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
import {
  announcerMessageFor,
  keyboardControlFor,
  keyboardControlsFor,
  type KeyboardControl,
} from '../../share/keyboard-controls';
import { toReportSummary } from '../report-summary';
import { abortError } from '../view-runtime';
import {
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
  type RunSaveExpected,
} from '../../share/run-save';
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
  type MinesweeperOptions,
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
    (preset) => `<button class="button button--ghost minesweeper-preset" type="button"
      data-difficulty="${preset.id}" data-testid="difficulty-${preset.id}"
      aria-pressed="${String(preset.id === active)}">${preset.label}</button>`,
  ).join('');
}

/**
 * Render the three preset score rows from the same list the selector and the
 * score store use, so ids, labels and order cannot drift.
 */
function scorePresetRowsHtml(): string {
  return DIFFICULTY_PRESETS.map(
    (preset) => `<div class="minesweeper-score" data-score-bucket="${preset.id}">
              <dt>${preset.label}</dt>
              <dd data-testid="score-${preset.id}-time">—</dd>
            </div>`,
  ).join('');
}

/** Human-readable key glyphs for the shared KeyboardEvent codes. */
function keyGlyphForCode(code: string): string {
  switch (code) {
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'Space':
      return '空格';
    case 'Enter':
      return 'Enter';
    default:
      return code.startsWith('Key') ? code.slice(3) : code;
  }
}

/**
 * Build the keyboard legend shown in the side panels from the shared
 * Minesweeper key table. Action copy is never duplicated in the view: every
 * <dd> is derived from `keyboardControlsFor('minesweeper')`, so the shared
 * contract stays the single source of truth.
 */
function keyboardHelpHtml(testId: string): string {
  const controls = keyboardControlsFor('minesweeper');
  const arrows = controls.filter((control) => control.code.startsWith('Arrow'));
  const reveal = controls.filter(
    (control) => control.code === 'Enter' || control.code === 'Space',
  );
  const flag = controls.filter((control) => control.code === 'KeyF');
  const covered = new Set<KeyboardControl>([...arrows, ...reveal, ...flag]);
  const rest = controls.filter((control) => !covered.has(control));
  const groups = [arrows, reveal, flag, rest].filter((group) => group.length > 0);
  const rows = groups
    .map((group) => {
      const keys = group
        .map((control) => `<kbd>${keyGlyphForCode(control.code)}</kbd>`)
        .join('');
      const actions = [...new Set(group.map((control) => control.action))].join(' / ');
      return `<div><dt>${keys}</dt><dd>${actions}</dd></div>`;
    })
    .join('');
  return `<div class="minesweeper-keyboard-help" data-testid="${testId}">
            <dl class="control-list">${rows}</dl>
          </div>`;
}

/** Render the shell for one board configuration; the board itself is rebuilt later. */
function viewHtml(config: Readonly<MinesweeperConfig>): string {
  return `
  <section class="minesweeper-game" data-testid="minesweeper-game" data-status="ready">
    <div class="game-heading">
      <a class="back-link" href="#/">
        <span aria-hidden="true">←</span> 返回大厅
      </a>
      <div class="game-heading-copy">
        <p class="eyebrow"><span class="status-dot" aria-hidden="true"></span> DOM · 益智 · 经典</p>
        <h1>扫雷 <span>Minesweeper</span></h1>
      </div>
      <dl class="minesweeper-hud" aria-label="游戏数据">
        <div class="minesweeper-stat">
          <dt>剩余雷数</dt>
          <dd data-testid="remaining-mines">${config.mines}</dd>
        </div>
        <div class="minesweeper-stat">
          <dt>用时</dt>
          <dd data-testid="timer">0:00</dd>
        </div>
        <div class="minesweeper-stat">
          <dt>状态</dt>
          <dd data-testid="status">待开始</dd>
        </div>
      </dl>
    </div>

    <div class="minesweeper-layout">
      <div class="minesweeper-main">
        <div class="minesweeper-stage" data-testid="minesweeper-stage">
          <div class="minesweeper-board" data-testid="minesweeper-board" role="group"
            aria-label="${config.rows} × ${config.cols} 扫雷棋盘"></div>
          <div class="minesweeper-overlay" data-testid="overlay" role="group"
            aria-labelledby="minesweeper-overlay-title" hidden>
            <div class="minesweeper-overlay-card">
              <p class="panel-kicker" data-testid="overlay-kicker">RESULT</p>
              <h2 id="minesweeper-overlay-title" data-testid="overlay-title">棋局结束</h2>
              <p class="minesweeper-overlay-body" data-testid="overlay-body">点击「再来一局」重新开始。</p>
              <div class="minesweeper-overlay-actions" data-testid="overlay-actions">
                <button class="button button--primary" type="button" data-action="restart"
                  data-testid="overlay-primary">再来一局</button>
              </div>
            </div>
          </div>
        </div>
        <p class="minesweeper-board-size-warning" data-testid="board-size-warning"
          role="status">
          大棋盘在窄屏下按比例缩小，≥36px 的触控目标只对 9×9 保证；建议横屏或改用更小的棋盘。
        </p>
        <p class="minesweeper-hint minesweeper-pointer-hint">
          左键翻开格子，右键插旗标记地雷。第一次翻开总是安全的，雷区在第一次翻开后生成。
        </p>
        <p class="minesweeper-touch-hint" data-testid="touch-hint">
          轻点翻开格子，长按约 0.5 秒插旗 / 取消旗。长按期间移动或滚动会取消，不会误触。
        </p>
        <div class="minesweeper-touch-actions">
          <button class="button button--ghost" type="button" data-action="restart"
            data-testid="mobile-restart-button">重开</button>
        </div>
      </div>

      <aside class="minesweeper-panel" aria-label="操作与状态">
        <div class="panel-card">
          <p class="panel-kicker">CONTROLS</p>
          <h2>操作</h2>
          <dl class="control-list">
            <div>
              <dt><span class="pointer-glyph" aria-hidden="true"></span> 左键</dt>
              <dd>翻开格子</dd>
            </div>
            <div><dt>右键</dt><dd>插旗 / 取消旗</dd></div>
            <div><dt>触屏</dt><dd>轻点翻开 / 长按插旗</dd></div>
            <div><dt>按钮</dt><dd>重开 / 返回大厅</dd></div>
          </dl>
          ${keyboardHelpHtml('keyboard-help-controls')}
        </div>

        <div class="panel-card">
          <p class="panel-kicker">STATUS</p>
          <h2>本局</h2>
          <p class="minesweeper-summary"><span>已插旗</span><strong data-testid="flag-count">0</strong></p>
          <p class="minesweeper-summary"><span>棋盘</span><strong data-testid="board-summary">${config.rows} × ${config.cols} · ${config.mines} 雷</strong></p>
          <div class="panel-actions">
            <button class="button button--ghost" type="button" data-action="restart"
              data-testid="restart-button">重开</button>
          </div>
        </div>

        <div class="panel-card minesweeper-difficulty" aria-labelledby="minesweeper-difficulty-title">
          <p class="panel-kicker">DIFFICULTY</p>
          <h2 id="minesweeper-difficulty-title">难度</h2>
          <div class="minesweeper-presets" role="group" aria-label="预设难度"
            data-testid="difficulty-presets">
            ${difficultyPresetButtonsHtml(config)}
          </div>
          <form class="minesweeper-custom" data-testid="custom-difficulty-form"
            aria-describedby="minesweeper-difficulty-error" novalidate>
            <div class="minesweeper-custom-fields">
              <div class="minesweeper-field">
                <label for="minesweeper-custom-rows">行数</label>
                <input id="minesweeper-custom-rows" type="number" inputmode="numeric"
                  min="${MIN_ROWS}" max="${MAX_ROWS}" step="1" name="rows"
                  value="${config.rows}" data-testid="custom-rows">
              </div>
              <div class="minesweeper-field">
                <label for="minesweeper-custom-cols">列数</label>
                <input id="minesweeper-custom-cols" type="number" inputmode="numeric"
                  min="${MIN_COLS}" max="${MAX_COLS}" step="1" name="cols"
                  value="${config.cols}" data-testid="custom-cols">
              </div>
              <div class="minesweeper-field">
                <label for="minesweeper-custom-mines">雷数</label>
                <input id="minesweeper-custom-mines" type="number" inputmode="numeric"
                  min="1" step="1" name="mines"
                  value="${config.mines}" data-testid="custom-mines">
              </div>
            </div>
            <button class="button button--primary minesweeper-custom-submit" type="submit"
              data-testid="custom-difficulty-submit">开始自定义</button>
            <p class="minesweeper-error" id="minesweeper-difficulty-error" role="alert"
              data-testid="difficulty-error" hidden></p>
          </form>
          ${keyboardHelpHtml('keyboard-help-difficulty')}
        </div>

        <div class="panel-card minesweeper-scores" data-testid="scores-panel"
          aria-labelledby="minesweeper-scores-title">
          <p class="panel-kicker">BEST TIMES</p>
          <h2 id="minesweeper-scores-title">最高用时</h2>
          <p class="minesweeper-scores-empty" data-testid="scores-empty">还没有记录</p>
          <dl class="minesweeper-scores-list" data-testid="scores-presets" hidden>
            ${scorePresetRowsHtml()}
          </dl>
          <div class="minesweeper-scores-custom" data-testid="scores-custom" hidden>
            <dl class="minesweeper-scores-list" data-testid="scores-custom-list"></dl>
          </div>
          <div class="panel-actions minesweeper-scores-actions">
            <button class="button button--ghost" type="button"
              data-action="clear-scores" data-testid="clear-scores-button"
              aria-label="清空记录">清空记录</button>
          </div>
          ${keyboardHelpHtml('keyboard-help-scores')}
        </div>

        <p class="minesweeper-hint">全部安全格翻开即获胜；插旗数量可以超过雷数，剩余雷数会随之变为负数。</p>
        <p class="sr-only" data-testid="announcer" aria-live="polite"></p>
      </aside>
    </div>
  </section>
`;
}

/** Build the row-major button grid for one board configuration. */
function boardHtml(config: Readonly<MinesweeperConfig>): string {
  return Array.from({ length: config.rows }, (_, row) => {
    const cells = Array.from({ length: config.cols }, (_, col) => {
      const testId = `cell-${row}-${col}`;
      return `<button class="minesweeper-cell" type="button" tabindex="-1"
        data-cell data-row="${row}" data-col="${col}" data-state="hidden"
        data-testid="${testId}" aria-label="第 ${row + 1} 行第 ${col + 1} 列，未翻开"></button>`;
    }).join('');
    return `<div class="minesweeper-row">${cells}</div>`;
  }).join('');
}

/** Collect the buttons of a freshly rendered board in row-major order. */
function cellButtonsFor(
  board: HTMLElement,
  config: Readonly<MinesweeperConfig>,
): HTMLButtonElement[][] {
  return Array.from({ length: config.rows }, (_, row) =>
    Array.from({ length: config.cols }, (_, col) =>
      query<HTMLButtonElement>(board, `[data-testid="cell-${row}-${col}"]`),
    ),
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
 * The snake, tetris, 2048 and breakout views also use `window.__playground`,
 * so one local cast avoids a conflicting global declaration.
 */
interface MinesweeperDebugWindow {
  __playground?: MinesweeperDebugApi;
}

function debugWindow(): MinesweeperDebugWindow {
  return window as unknown as MinesweeperDebugWindow;
}

/** Test seam, enabled on the dev server or with `?debug=1` in a build. */
function debugEnabled(): boolean {
  if (import.meta.env.DEV) {
    return true;
  }
  const query = window.location.hash.split('?')[1];
  return query ? new URLSearchParams(query).has('debug') : false;
}

/** Query string after the hash route, e.g. `#/games/minesweeper?debug=1&mines=...`. */
function debugParams(): URLSearchParams {
  const hash = window.location.hash;
  const queryIndex = hash.indexOf('?');
  return new URLSearchParams(
    queryIndex >= 0 ? hash.slice(queryIndex + 1) : window.location.search,
  );
}

/** Read one integer debug parameter, or null when the supplied token is invalid. */
function parseDebugInteger(raw: string | null, fallback: number): number | null {
  if (raw === null) {
    return fallback;
  }
  const token = raw.trim();
  if (!/^\d+$/.test(token)) {
    return null;
  }
  const value = Number(token);
  return Number.isSafeInteger(value) ? value : null;
}

/** Read the optional safe-first flag (`1`/`true` or `0`/`false`). */
function parseDebugSafeFirst(raw: string | null): boolean | null {
  if (raw === null) {
    return true;
  }
  const token = raw.trim().toLowerCase();
  if (token === '1' || token === 'true') {
    return true;
  }
  if (token === '0' || token === 'false') {
    return false;
  }
  return null;
}

/**
 * Resolve the board configuration from the debug query string. An invalid
 * value or an invalid combination falls back to the classic beginner board
 * instead of throwing while the view mounts.
 */
function resolveDebugConfig(): Readonly<MinesweeperConfig> {
  const params = debugParams();
  const rows = parseDebugInteger(params.get('rows'), DEFAULT_MINESWEEPER_CONFIG.rows);
  const cols = parseDebugInteger(params.get('cols'), DEFAULT_MINESWEEPER_CONFIG.cols);
  const mines = parseDebugInteger(
    params.get('mineCount'),
    DEFAULT_MINESWEEPER_CONFIG.mines,
  );
  const firstClickSafe = parseDebugSafeFirst(params.get('safeFirst'));
  if (rows === null || cols === null || mines === null || firstClickSafe === null) {
    return DEFAULT_MINESWEEPER_CONFIG;
  }
  try {
    return validateConfig({ rows, cols, mines, firstClickSafe });
  } catch {
    return DEFAULT_MINESWEEPER_CONFIG;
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
    return undefined;
  }
  const cells: Cell[] = [];
  const seen = new Set<number>();
  for (const part of raw.split(';')) {
    if (part === '') {
      continue;
    }
    const [rowText, colText, extra] = part.split(',');
    if (rowText === undefined || colText === undefined || extra !== undefined) {
      return undefined;
    }
    // `Number('')` is 0, so require a non-empty integer token; otherwise a
    // malformed layout would silently become a valid row-0 board.
    const rowToken = rowText.trim();
    const colToken = colText.trim();
    if (!/^\d+$/.test(rowToken) || !/^\d+$/.test(colToken)) {
      return undefined;
    }
    const row = Number(rowToken);
    const col = Number(colToken);
    if (row >= config.rows || col >= config.cols) {
      return undefined;
    }
    const index = row * config.cols + col;
    if (seen.has(index)) {
      return undefined;
    }
    seen.add(index);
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
function resolveStartConfig(start: GameStart): Readonly<MinesweeperConfig> {
  if ('board' in start.config) {
    return validateConfig(start.config.board);
  }
  switch (start.config.difficulty) {
    case 'easy':
      return getDifficulty('beginner');
    case 'normal':
      return getDifficulty('intermediate');
    case 'hard':
      return getDifficulty('expert');
  }
}

/** Fresh random seed for one ordinary round, normalized to the codec's uint32. */
function nextSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/**
 * Seed that opens one round.
 *
 * A challenge start wins over the debug seam, so the same shared link reopens
 * the same seeded opening; the first click then plants the same mines. Inside
 * the debug seam an explicit `?seed=` value is normalized to uint32 and a
 * missing one keeps the documented seed 1; every other mount draws a fresh
 * random uint32. The same value drives the engine and the settlement link, so
 * "发起挑战" can reproduce this round instead of an unrelated one.
 */
function openingSeed(start: GameStart | undefined): number {
  if (start !== undefined) {
    return start.seed >>> 0;
  }
  if (debugEnabled()) {
    return resolveDebugSeed(debugParams().get('seed')) >>> 0;
  }
  return nextSeed();
}

/**
 * Engine options for one opening. The engine always receives `seed`, which is
 * what the settlement records. Debug mounts additionally keep their fixed mine
 * layout; a challenge start deliberately ignores that query seam.
 */
function engineSeamOptions(
  config: Readonly<MinesweeperConfig>,
  start: GameStart | undefined,
  seed: number,
): Pick<MinesweeperOptions, 'initialMines' | 'rng'> {
  if (start !== undefined || !debugEnabled()) {
    return { rng: createSeededRng(seed) };
  }
  return {
    rng: createSeededRng(seed),
    initialMines: parseDebugMines(debugParams().get('mines'), config),
  };
}

/** Build the engine for one round from the already-resolved seed. */
function createRoundEngine(
  config: Readonly<MinesweeperConfig>,
  start: GameStart | undefined,
  seed: number,
): MinesweeperEngine {
  return new MinesweeperEngine({
    config,
    ...engineSeamOptions(config, start, seed),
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
  switch (difficulty) {
    case 'beginner':
      return { difficulty: 'easy' };
    case 'intermediate':
      return { difficulty: 'normal' };
    case 'expert':
      return { difficulty: 'hard' };
    default:
      return {
        board: {
          rows: config.rows,
          cols: config.cols,
          mines: config.mines,
          firstClickSafe: config.firstClickSafe,
        },
      };
  }
}

function formatTime(elapsedMs: number): string {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

type CellVisual = 'hidden' | 'flagged' | 'revealed' | 'mine' | 'exploded';

function cellVisual(cell: MinesweeperCell, status: MinesweeperStatus): CellVisual {
  if (status === 'lost' && cell.mine) {
    if (cell.revealed) {
      return 'exploded';
    }
    // Keep a correct flag visible after the loss; only unflagged mines are
    // exposed so the board still agrees with the HUD flag count.
    return cell.flagged ? 'flagged' : 'mine';
  }
  if (cell.revealed) {
    return 'revealed';
  }
  return cell.flagged ? 'flagged' : 'hidden';
}

function cellLabel(cell: MinesweeperCell, status: MinesweeperStatus): string {
  const position = `第 ${cell.row + 1} 行第 ${cell.col + 1} 列`;
  const visual = cellVisual(cell, status);
  switch (visual) {
    case 'flagged':
      return `${position}，已插旗`;
    case 'revealed':
      return cell.adjacentMines === 0
        ? `${position}，已翻开，周围没有地雷`
        : `${position}，已翻开，周围 ${cell.adjacentMines} 颗雷`;
    case 'mine':
    case 'exploded':
      return `${position}，地雷`;
    case 'hidden':
      return `${position}，未翻开`;
  }
}

function cellContent(cell: MinesweeperCell, visual: CellVisual): string {
  switch (visual) {
    case 'flagged':
      return '⚑';
    case 'mine':
    case 'exploded':
      return '✹';
    case 'revealed':
      return cell.adjacentMines === 0 ? '' : String(cell.adjacentMines);
    case 'hidden':
      return '';
  }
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
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const seed = record.seed;
  if (
    typeof seed !== 'number' ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff
  ) {
    return null;
  }
  const engine = parseMinesweeperSavedState(record.engine);
  if (engine === null || engine.status !== 'playing') {
    return null;
  }
  return { seed, engine };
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
  const dailyDate = start?.daily ?? null;
  const runMode = runSaveModeForStart(start);
  const runExpected: RunSaveExpected | undefined =
    runMode === 'daily'
      ? { mode: 'daily', daily: dailyDate ?? undefined }
      : runMode === 'normal'
        ? { mode: 'normal' }
        : undefined;
  // Read once before the first board is built. A challenge or ghost start has
  // no mode and never touches the run-save key at all.
  const savedRun =
    runMode === null || runExpected === undefined
      ? null
      : readRunSave(services.storage, 'minesweeper', parseMinesweeperRunState, runExpected);
  // A challenge start outranks the debug query and the default board, so a
  // shared link always opens the round it names.
  const startConfig = start === undefined ? null : resolveStartConfig(start);
  const initialConfig =
    startConfig ?? (debugEnabled() ? resolveDebugConfig() : DEFAULT_MINESWEEPER_CONFIG);
  root.innerHTML = viewHtml(initialConfig);

  const gameRoot = query<HTMLElement>(root, '[data-testid="minesweeper-game"]');
  const stageElement = query<HTMLElement>(root, '[data-testid="minesweeper-stage"]');
  const boardElement = query<HTMLElement>(root, '[data-testid="minesweeper-board"]');
  const overlay = query<HTMLElement>(root, '[data-testid="overlay"]');
  const overlayKicker = query<HTMLElement>(root, '[data-testid="overlay-kicker"]');
  const overlayTitle = query<HTMLElement>(root, '[data-testid="overlay-title"]');
  const overlayBody = query<HTMLElement>(root, '[data-testid="overlay-body"]');
  const overlayActions = query<HTMLElement>(root, '[data-testid="overlay-actions"]');
  const primaryButton = query<HTMLButtonElement>(root, '[data-testid="overlay-primary"]');
  const restartButton = query<HTMLButtonElement>(root, '[data-testid="restart-button"]');
  const mobileRestartButton = query<HTMLButtonElement>(
    root,
    '[data-testid="mobile-restart-button"]',
  );
  const remainingElement = query<HTMLElement>(root, '[data-testid="remaining-mines"]');
  const flagCountElement = query<HTMLElement>(root, '[data-testid="flag-count"]');
  const timerElement = query<HTMLElement>(root, '[data-testid="timer"]');
  const statusElement = query<HTMLElement>(root, '[data-testid="status"]');
  const boardSummary = query<HTMLElement>(root, '[data-testid="board-summary"]');
  const announcer = query<HTMLElement>(root, '[data-testid="announcer"]');
  const controlsCard = query<HTMLElement>(root, '.minesweeper-panel .panel-card');
  const presetButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('button[data-difficulty]'),
  );
  const customForm = query<HTMLFormElement>(root, '[data-testid="custom-difficulty-form"]');
  const rowsInput = query<HTMLInputElement>(root, '[data-testid="custom-rows"]');
  const colsInput = query<HTMLInputElement>(root, '[data-testid="custom-cols"]');
  const minesInput = query<HTMLInputElement>(root, '[data-testid="custom-mines"]');
  const customSubmit = query<HTMLButtonElement>(
    root,
    '[data-testid="custom-difficulty-submit"]',
  );
  const difficultyError = query<HTMLElement>(root, '[data-testid="difficulty-error"]');
  const scoresEmpty = query<HTMLElement>(root, '[data-testid="scores-empty"]');
  const scoresPresets = query<HTMLElement>(root, '[data-testid="scores-presets"]');
  const scoresCustom = query<HTMLElement>(root, '[data-testid="scores-custom"]');
  const scoresCustomList = query<HTMLElement>(root, '[data-testid="scores-custom-list"]');
  const clearScoresButton = query<HTMLButtonElement>(
    root,
    '[data-testid="clear-scores-button"]',
  );
  const presetScoreElements = DIFFICULTY_PRESETS.map((preset) => ({
    preset,
    element: query<HTMLElement>(root, `[data-testid="score-${preset.id}-time"]`),
  }));
  const scores = createMinesweeperScores(services.storage);

  const controller = new AbortController();
  const listenerSignal = controller.signal;
  const onMountAbort = (): void => {
    // Route teardown aborts the mount signal before (or alongside) destroy,
    // so the gamepad subscription ends on that path without a second abort
    // listener on the listener signal.
    cleanupGamepad();
    controller.abort();
  };
  mountSignal.addEventListener('abort', onMountAbort, { once: true });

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
  /** Seed that drove the current round; re-drawn when an ordinary round restarts. */
  const initialSeed = openingSeed(roundStart);
  let roundSeed = initialSeed;
  /** Start configuration the current board records in its challenge link. */
  let roundConfig: ChallengeStartConfig = challengeStartConfig(initialConfig);
  let engine: MinesweeperEngine;
  let cellButtons: HTMLButtonElement[][] = [];
  /** The single roving tab stop and keyboard focus position on the board. */
  let focusRow = 0;
  let focusCol = 0;
  /** Whether the opening resume prompt is blocking every game action. */
  let resumePending = savedRun !== null;
  /** Validated snapshot waiting behind the resume prompt. */
  let pendingResumeState: MinesweeperRunState | null = savedRun?.state ?? null;
  /** Prompt element while waiting for the player's choice. */
  let resumePromptElement: HTMLElement | null = null;
  /**
   * The save action for the current finished game. It is created once on the
   * first won / lost sync so the settlement time cannot change, and replaced
   * only when a new game finishes again.
   */
  let reportSaveAction: ReportSaveAction | null = null;
  let reportSaveStatus: MinesweeperStatus | null = null;
  /** The "发起挑战" action created with the same finished game, if any. */
  let challengeSettlement: ChallengeSettlement | null = null;
  /** The shared achievement feedback created with the same finished game. */
  let achievementSettlement: HTMLElement | null = null;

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
  // Release clicks that must not also reveal a cell: the long press already
  // toggled a flag, or the finger moved / the page scrolled. This is
  // gesture-level state, not a timer: the release click arrives when the finger
  // lifts, which may be long after the 500 ms long-press timer (for example a
  // second hold that clears a flag). A real touch release click cannot be
  // matched back by pointer id: WebKit reports the pointerdown as pointerType
  // "touch" / pointerId 2, then the click as a mouse-mediated PointerEvent with
  // pointerType "mouse" / pointerId 1. Remember the gesture's target cell
  // instead and swallow the first detail > 0 click on that cell. The pointer id
  // is bookkeeping only: it lets a cancelled pointer drop its own token and
  // lets a second finger start its own gesture without clearing the first
  // finger's suppression. Restart / rebuild cancel the gesture while its
  // finger is still down, and another finger may press before it lifts, so
  // those paths store `null` ("detached"): the token no longer names a cell
  // and swallows the next detail > 0 click wherever it lands once its finger
  // has lifted. A rebuild can also change the rows / columns, so its release
  // click may land on a different cell. Tokens survive restart / rebuild, any
  // pointerdown drops the tokens whose finger has already lifted (a still-held
  // token stays unless the press lands on its own cell), and destroy clears
  // them. Keyboard activation (detail 0) never consumes one.
  const suppressedClicks = new Map<number, { row: number; col: number } | null>();
  // Touch pointers that are still physically down on the board. A detached
  // token outlives cancelTouchGesture(), so `touchGesture === null` no longer
  // means no finger is down: while the detached pointer is still down, a click
  // belongs to another finger and must reveal normally instead of consuming the
  // token. The token is consumed by the released finger's own click.
  const activeTouchPointers = new Set<number>();

  function clearGestureTimer(gesture: TouchGesture): void {
    if (gesture.timer !== null) {
      window.clearTimeout(gesture.timer);
      gesture.timer = null;
    }
  }

  function suppressNextClick(pointerId: number, row: number, col: number): void {
    suppressedClicks.set(pointerId, { row, col });
  }

  function endTouchGesture(suppressClick: boolean, detachTarget = false): void {
    if (!touchGesture) {
      return;
    }
    clearGestureTimer(touchGesture);
    if (suppressClick) {
      // Keep this finger's release click from revealing the cell, even if a
      // second finger starts its own gesture in the meantime. Restart /
      // rebuild cancel the gesture while the finger is still down, so they
      // detach the token: an intervening press must not drop it, and a rebuild
      // can change the cell under the finger.
      suppressedClicks.set(
        touchGesture.pointerId,
        detachTarget ? null : { row: touchGesture.row, col: touchGesture.col },
      );
    }
    touchGesture = null;
  }

  function cancelTouchGesture(detachTarget = false): void {
    endTouchGesture(true, detachTarget);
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

  /** Remove only `minesweeper.run`; challenge and ghost mounts never call it. */
  function clearResumableRun(): void {
    if (runMode === null) {
      return;
    }
    clearRunSave(services.storage, 'minesweeper');
  }

  /**
   * Save the current unfinished round, never before the player starts it and
   * never while the resume prompt is waiting for a choice. A settled round is
   * cleared by {@link syncResumableRun} instead.
   */
  function persistRun(): void {
    if (runMode === null || resumePending) {
      return;
    }
    if (engine.currentStatus !== 'playing') {
      return;
    }
    if (runMode === 'daily' && dailyDate === null) {
      return;
    }
    const state: MinesweeperRunState = {
      seed: roundSeed >>> 0,
      engine: engine.exportState(),
    };
    writeRunSave(services.storage, 'minesweeper', {
      mode: runMode,
      ...(runMode === 'daily' && dailyDate !== null ? { daily: dailyDate } : {}),
      savedAt: Date.now(),
      state,
    });
  }

  /**
   * Keep `<gameId>.run` in step with the game status: an active round is
   * written on every observed change and a settled round is cleared so it can
   * never reopen the resume prompt. Ready (pre-first-reveal) stays untouched.
   */
  function syncResumableRun(status: MinesweeperStatus): void {
    if (status === 'playing') {
      persistRun();
    } else if (status === 'won' || status === 'lost') {
      clearResumableRun();
    }
  }

  function removeResumePrompt(): void {
    resumePromptElement?.remove();
    resumePromptElement = null;
  }

  /**
   * Show the opening resume prompt over the untouched ready board. Nothing is
   * timed, planted or written until the player chooses one of its buttons.
   */
  function showResumePrompt(saved: MinesweeperRunState): void {
    const state = saved.engine;
    const prompt = document.createElement('div');
    prompt.className = 'minesweeper-overlay minesweeper-resume';
    prompt.dataset.testid = 'run-resume-prompt';
    prompt.setAttribute('role', 'dialog');
    prompt.setAttribute('aria-modal', 'true');
    prompt.setAttribute('aria-labelledby', 'minesweeper-resume-title');
    prompt.innerHTML = `
      <div class="minesweeper-overlay-card minesweeper-resume-card">
        <p class="panel-kicker">RESUME</p>
        <h2 id="minesweeper-resume-title">继续上一局？</h2>
        <p class="minesweeper-overlay-body">上一局 ${
          state.config.rows
        } × ${state.config.cols} · ${state.config.mines} 雷，已用时 ${formatTime(
          state.elapsedMs,
        )}。</p>
        <div class="minesweeper-overlay-actions minesweeper-resume-actions">
          <button class="button button--primary" type="button"
            data-testid="run-resume">继续上一局</button>
          <button class="button button--ghost" type="button"
            data-testid="run-discard">重新开始</button>
        </div>
      </div>`;
    resumePromptElement = prompt;
    stageElement.append(prompt);
    prompt
      .querySelector<HTMLButtonElement>('[data-testid="run-resume"]')
      ?.focus({ preventScroll: true });
  }

  function resumeRound(): void {
    const saved = pendingResumeState;
    if (!resumePending || saved === null) {
      return;
    }
    const restored = MinesweeperEngine.restore(saved.engine);
    resumePending = false;
    pendingResumeState = null;
    removeResumePrompt();
    if (restored === null) {
      clearResumableRun();
      restart();
      return;
    }
    // Rebuild the board from the saved config without clearing the snapshot,
    // then keep going from the saved clock and RNG progress.
    applyConfig(saved.engine.config, saved.seed, true, {
      engine: restored,
      clearResumable: false,
    });
    announce(announcerMessageFor('minesweeper', 'resume'));
  }

  function discardResume(): void {
    if (!resumePending) {
      return;
    }
    resumePending = false;
    pendingResumeState = null;
    removeResumePrompt();
    clearResumableRun();
    restart();
  }

  function showDifficultyError(message: string): void {
    // Unhide the live region before filling it so assistive technology sees the
    // alert appear with its text, rather than a text update on a hidden node.
    difficultyError.hidden = false;
    setText(difficultyError, message);
  }

  function hideDifficultyError(): void {
    setText(difficultyError, '');
    difficultyError.hidden = true;
  }

  /**
   * Mark the preset matching `currentConfig` as pressed (or none for a custom
   * board) and keep the custom fields showing the active rows, columns and
   * mines. A custom board equal to a preset therefore lights that preset up.
   */
  function syncDifficultyControls(): void {
    const active = findDifficultyForConfig(currentConfig);
    for (const button of presetButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.difficulty === active),
      );
    }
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
    const presetIds: ReadonlySet<string> = new Set(
      DIFFICULTY_PRESETS.map((preset) => preset.id),
    );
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
      (entry) => !presetIds.has(entry.bucket.id),
    );
    scoresCustom.hidden = customEntries.length === 0;
    scoresCustomList.replaceChildren(
      ...customEntries.map((entry) => {
        const row = document.createElement('div');
        row.className = 'minesweeper-score';
        row.dataset.scoreBucket = entry.bucket.id;
        const label = document.createElement('dt');
        label.textContent = entry.bucket.label;
        const time = document.createElement('dd');
        time.textContent = formatTime(entry.elapsedMs);
        row.append(label, time);
        return row;
      }),
    );
    // The button stays in the DOM on an empty table so the card does not shift
    // when the last record appears or disappears.
    clearScoresButton.disabled = entries.length === 0;
  }

  /** Clear the local best-time table and show the empty state immediately. */
  function clearScores(): void {
    scores.clear();
    renderScores();
    announce('最高用时记录已清空');
  }

  /**
   * Persist the finishing time once per game. `scores.record` ignores invalid
   * values and non-improving times, so a repeated sync or a stale transition
   * cannot write twice.
   */
  function recordWin(elapsedMs: number): void {
    scores.record(bucketForConfig(currentConfig), elapsedMs);
    renderScores();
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
    // The opening prompt freezes every rebuild except its own resume call.
    if (resumePending && options.clearResumable !== false) {
      return;
    }
    let config: Readonly<MinesweeperConfig>;
    try {
      config = validateConfig(rawConfig);
    } catch {
      // Debug-only callers may pass anything; never leave a half-built board.
      config = DEFAULT_MINESWEEPER_CONFIG;
    }
    if (options.clearResumable !== false) {
      clearResumableRun();
    }
    const focusWasInOverlay = overlay.contains(document.activeElement);
    const focusWasInBoard = boardElement.contains(document.activeElement);
    // A rebuild is a new local round. Only the initial mount still belongs to
    // the challenge link (and may show the friend's card); switching a preset
    // or board must not keep that unrelated context.
    if (!keepChallenge) {
      roundStart = undefined;
      friendCard = null;
    }
    currentConfig = config;
    roundSeed = seed ?? openingSeed(roundStart);
    roundConfig = challengeStartConfig(config);
    hideDifficultyError();

    stopClock();
    // A rebuilt board is a fresh game: drop the finished game's settlement
    // actions before the new engine so they cannot leak into the next board.
    clearSettlementActions();
    // Like restart, a rebuild must keep the suppression that cancelTouchGesture
    // adds: the finger is still down and its release click will target the
    // rebuilt board. Rows / columns may change, so the token is detached from
    // the old cell and swallows that click wherever it lands.
    cancelTouchGesture(true);

    stageElement.style.setProperty('--rows', String(config.rows));
    stageElement.style.setProperty('--cols', String(config.cols));
    // Only 9×9 keeps the 36px touch-target guarantee; the narrow-screen warning
    // is keyed off this state instead of duplicating the column check in CSS.
    gameRoot.dataset.largeBoard = String(config.cols > TOUCH_TARGET_GUARANTEED_COLS);
    // Square boards derive the stage height from the unpadded board in CSS;
    // this keeps WebKit's aspect-ratio handling from stretching the padded
    // stage (see minesweeper.css).
    gameRoot.dataset.squareBoard = String(config.rows === config.cols);
    boardElement.setAttribute(
      'aria-label',
      `${config.rows} × ${config.cols} 扫雷棋盘`,
    );
    setText(boardSummary, `${config.rows} × ${config.cols} · ${config.mines} 雷`);

    boardElement.innerHTML = boardHtml(config);
    cellButtons = cellButtonsFor(boardElement, config);
    // A new board starts its roving tab stop and keyboard focus at the
    // top-left cell, independent of the previous board's focus position.
    focusRow = 0;
    focusCol = 0;
    applyRovingTabindex();
    // A challenge start replaces the debug seam: its seed drives the mine
    // placement, so the same start and first click replay the same seeded
    // opening instead of depending on the query string or Math.random. Every
    // round now carries its own resolved seed, which is also what the
    // settlement link records. A resumed round brings its already-restored
    // engine instead of building an empty one.
    engine =
      options.engine ?? createRoundEngine(config, roundStart, roundSeed);

    // Reset every piece of per-game HUD and overlay state before syncing.
    setText(remainingElement, String(config.mines));
    setText(flagCountElement, '0');
    setText(timerElement, formatTime(0));
    setText(statusElement, STATUS_LABELS.ready);
    setText(announcer, '');
    setText(overlayKicker, 'RESULT');
    setText(overlayTitle, '棋局结束');
    setText(overlayBody, '点击「再来一局」重新开始。');
    overlay.hidden = true;
    gameRoot.dataset.status = 'ready';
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
      focusCell(0, 0);
    }
  }

  applyConfig(initialConfig, initialSeed, true, { clearResumable: false });
  if (savedRun !== null) {
    showResumePrompt(savedRun.state);
  }

  function announce(message: string): void {
    setText(announcer, message);
  }

  function applyRovingTabindex(): void {
    for (let row = 0; row < cellButtons.length; row += 1) {
      const buttons = cellButtons[row];
      if (!buttons) {
        continue;
      }
      for (let col = 0; col < buttons.length; col += 1) {
        const button = buttons[col];
        if (button) {
          button.tabIndex = row === focusRow && col === focusCol ? 0 : -1;
        }
      }
    }
  }

  function focusCell(row: number, col: number): void {
    const button = cellButtons[row]?.[col];
    if (!button) {
      return;
    }
    focusRow = row;
    focusCol = col;
    applyRovingTabindex();
    button.focus();
  }

  /** Move the roving focus one step and clamp at the board edges. */
  function moveBoardFocus(
    row: number,
    col: number,
    rowDelta: number,
    colDelta: number,
  ): void {
    const nextRow = Math.min(Math.max(row + rowDelta, 0), currentConfig.rows - 1);
    const nextCol = Math.min(Math.max(col + colDelta, 0), currentConfig.cols - 1);
    focusCell(nextRow, nextCol);
  }

  function renderCell(cell: MinesweeperCell, status: MinesweeperStatus): void {
    const button = cellButtons[cell.row]?.[cell.col];
    if (!button) {
      return;
    }
    const visual = cellVisual(cell, status);
    button.dataset.state = visual;
    if (cell.revealed) {
      button.dataset.revealed = 'true';
    } else {
      delete button.dataset.revealed;
    }
    if (visual === 'revealed' && cell.adjacentMines > 0) {
      button.dataset.number = String(cell.adjacentMines);
    } else {
      delete button.dataset.number;
    }
    if (cell.mine && (visual === 'mine' || visual === 'exploded')) {
      button.dataset.mine = 'true';
    } else {
      delete button.dataset.mine;
    }
    button.textContent = cellContent(cell, visual);
    button.setAttribute('aria-label', cellLabel(cell, status));
  }

  function sync(): void {
    const state = engine.state;
    gameRoot.dataset.status = state.status;
    for (const row of state.board) {
      for (const cell of row) {
        renderCell(cell, state.status);
      }
    }
    setText(remainingElement, String(state.remainingMines));
    setText(flagCountElement, String(state.flaggedCount));
    setText(timerElement, formatTime(state.elapsedMs));
    setText(statusElement, STATUS_LABELS[state.status]);

    const finished = state.status === 'won' || state.status === 'lost';
    overlay.hidden = !finished;
    if (finished) {
      if (state.status === 'won') {
        setText(overlayKicker, 'CLEARED');
        setText(overlayTitle, '扫雷成功');
        setText(overlayBody, `全部安全格已翻开，用时 ${formatTime(state.elapsedMs)}。`);
      } else {
        setText(overlayKicker, 'BOOM');
        setText(overlayTitle, '踩到地雷');
        setText(overlayBody, `本局用时 ${formatTime(state.elapsedMs)}，点击「再来一局」重新开始。`);
      }
    }

    // The finished overlay (won or lost) carries exactly one shared save
    // action and one challenge action; ready / playing overlays never keep
    // either from a previous game.
    if (finished) {
      ensureSettlementActions(state, state.status);
    } else {
      clearSettlementActions();
    }

    if (state.status === 'playing') {
      startClock();
    } else {
      stopClock();
    }
    syncResumableRun(state.status);

    if (state.status !== lastStatus) {
      // The win chime belongs to entering the won state. A first reveal can
      // clear the whole board before the view ever observes "playing", so the
      // transition may be ready -> won as well as playing -> won. A repeated
      // sync, a restart or a board rebuild cannot play it again. The same
      // one-shot transition is what records the best time, so a lost game and
      // a restart never touch the table.
      if (state.status === 'won' && lastStatus !== 'won') {
        recordWin(state.elapsedMs);
        services.audio.play('win');
      }
      if (state.status === 'playing') {
        announce(announcerMessageFor('minesweeper', 'start'));
      } else if (state.status === 'won') {
        announce(announcerMessageFor('minesweeper', 'win'));
      } else if (state.status === 'lost') {
        announce(announcerMessageFor('minesweeper', 'mine'));
      }
      lastStatus = state.status;
      if (finished) {
        primaryButton.focus({ preventScroll: true });
      }
    }
  }

  /**
   * Read one achievement progress snapshot, or `null` when the read fails.
   *
   * A `failed` snapshot means the backing store could not be read, so the view
   * treats the progress as unavailable and hides the feedback instead of
   * showing a misleading next-badge line. An unexpected throw is treated the
   * same way so a broken read can never block the settlement.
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
   * Build the report summary, the shared save action, the "发起挑战" action,
   * the shared achievement feedback and one report-history record for the
   * first sync that observes this game's finished state. A daily start
   * additionally writes the day's first check-in; the store's
   * first-write-wins rule keeps a replay from changing it. The settlement time
   * is read here and nowhere else, so repeated syncs keep the same label and
   * cannot append a second record, action or feedback node; a different
   * outcome replaces the previous set.
   *
   * The achievement feedback snapshots the progress before the settlement
   * writes, lets those writes finish, then snapshots the progress afterwards,
   * so the block lists exactly the badges this round unlocked. A failed read
   * silently hides the feedback without disturbing the existing actions.
   *
   * The history and daily check-in are recorded before the challenge link is
   * encoded, so a link problem can never lose the finished run's record.
   */
  function ensureSettlementActions(
    state: MinesweeperSnapshot,
    status: MinesweeperStatus,
  ): void {
    if (reportSaveAction !== null && reportSaveStatus === status) {
      return;
    }
    clearSettlementActions();
    const settledAt = new Date();
    const summary = toReportSummary(
      'minesweeper',
      state,
      formatReportTimeLabel(settledAt),
    );
    const action = createReportSaveAction(summary, { announcer });
    reportSaveAction = action;
    reportSaveStatus = status;
    overlayActions.append(action.element);
    // Snapshot progress before this settlement advances it, so the feedback
    // below lists exactly the badges this round unlocked.
    const achievementBefore = readAchievementSnapshot();
    recordReportCard(summary, services.storage, settledAt.getTime());
    if (dailyDate !== null) {
      // First write for the date wins, so a replay or a later finished round on
      // the same day leaves the stored check-in untouched.
      recordDaily(dailyDate, 'minesweeper', summary, services.storage);
    }
    // Read progress after every settlement write; a failed read hides the
    // feedback without disturbing the save action, challenge link or writes.
    const achievementAfter =
      achievementBefore === null ? null : readAchievementSnapshot();
    const challenge = createChallengeSettlement({
      gameId: 'minesweeper',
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
   * Remove the finished game's settlement actions so the next game starts
   * fresh and cannot keep a stale challenge link or achievement feedback.
   */
  function clearSettlementActions(): void {
    reportSaveAction?.element.remove();
    reportSaveAction = null;
    reportSaveStatus = null;
    challengeSettlement?.element.remove();
    challengeSettlement = null;
    achievementSettlement?.remove();
    achievementSettlement = null;
  }

  function currentCell(target: EventTarget | null): { row: number; col: number } | null {
    if (!(target instanceof Element)) {
      return null;
    }
    const button = target.closest<HTMLElement>('[data-cell]');
    if (!button || !boardElement.contains(button)) {
      return null;
    }
    const row = Number(button.dataset.row);
    const col = Number(button.dataset.col);
    return Number.isInteger(row) &&
      Number.isInteger(col) &&
      row >= 0 &&
      row < currentConfig.rows &&
      col >= 0 &&
      col < currentConfig.cols
      ? { row, col }
      : null;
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
        const label = cellLabel(cell, state.status);
        announce(
          statusBefore === 'ready'
            ? `${announcerMessageFor('minesweeper', 'start')}，${label}`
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
      announce(
        announcerMessageFor('minesweeper', result.flagged ? 'flag' : 'unflag'),
      );
    }
  }

  function restart(): void {
    if (resumePending) {
      return;
    }
    clearResumableRun();
    // A restart from another finger must not let a held cell's timer flag the
    // fresh board a moment later. Restart keeps the board layout, but it
    // cancels the gesture while the finger is down, so detach the token: a
    // press from another finger before this one lifts must not drop it.
    cancelTouchGesture(true);
    services.audio.unlock();
    clearSettlementActions();
    // Restart starts a new round. An ordinary round draws a fresh seed so the
    // next settlement describes the restarted board; a debug or challenge
    // opening keeps its pinned seed under the existing seam. A local rebuild
    // has already dropped `roundStart`, so its restart draws a fresh seed too.
    roundSeed = openingSeed(roundStart);
    engine = createRoundEngine(currentConfig, roundStart, roundSeed);
    stopClock();
    lastStatus = engine.currentStatus;
    // Every new round keeps the same deterministic roving landing point,
    // even though the rebuilt engine reuses the existing cell buttons.
    focusRow = 0;
    focusCol = 0;
    applyRovingTabindex();
    sync();
    // A rejected custom board can leave a stale alert and field values while
    // the active game still uses the previous config. Restarting is a fresh
    // game action, so clear that transient error and show the active config.
    hideDifficultyError();
    syncDifficultyControls();
    renderScores();
    announce(announcerMessageFor('minesweeper', 'restart'));
    // The overlay hides with focus still inside it, so move focus back to a
    // visible restart control once the new board is ready. On touch layouts the
    // compact button next to the board is preferred even when the restart came
    // from the sidebar button, which can sit below the phone fold; desktop
    // hides the touch actions and keeps the sidebar button.
    const focusTarget =
      mobileRestartButton.offsetParent !== null ? mobileRestartButton : restartButton;
    // Let focus scroll the target into view: a sidebar restart on a phone can
    // leave the compact button above the fold, and a focused off-screen button
    // would only look like the focus was lost.
    focusTarget.focus();
  }

  boardElement.addEventListener(
    'focusin',
    (event) => {
      const cell = currentCell(event.target);
      if (!cell) {
        return;
      }
      focusRow = cell.row;
      focusCol = cell.col;
      applyRovingTabindex();
    },
    { signal: listenerSignal },
  );

  // Keyboard keys are owned only while focus is on a board cell. Other
  // controls (custom difficulty inputs, preset/submit/restart buttons) keep
  // every key native because the view never intercepts them.
  const keyboardCodeFor = (event: KeyboardEvent): string => {
    if (event.code !== '') {
      return event.code;
    }
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'Enter':
        return event.key;
      case ' ':
      case 'Spacebar':
        return 'Space';
      case 'f':
      case 'F':
        return 'KeyF';
      default:
        return '';
    }
  };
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
      if (code === '') {
        return;
      }
      const cell = currentCell(event.target);
      // Only board cells own keyboard shortcuts; every other control keeps its
      // native keys instead of being swallowed by board shortcuts.
      if (!cell) {
        return;
      }
      const control = keyboardControlFor('minesweeper', code);
      if (!control) {
        return;
      }
      if (control.code === 'Enter' || control.code === 'Space') {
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
      focusRow = cell.row;
      focusCol = cell.col;
      switch (control.code) {
        case 'ArrowUp':
          moveBoardFocus(cell.row, cell.col, -1, 0);
          return;
        case 'ArrowDown':
          moveBoardFocus(cell.row, cell.col, 1, 0);
          return;
        case 'ArrowLeft':
          moveBoardFocus(cell.row, cell.col, 0, -1);
          return;
        case 'ArrowRight':
          moveBoardFocus(cell.row, cell.col, 0, 1);
          return;
        case 'KeyF':
          toggleFlag(cell.row, cell.col);
          return;
      }
    },
    { signal: listenerSignal },
  );

  boardElement.addEventListener(
    'pointerdown',
    (event) => {
      if (resumePending) {
        return;
      }
      // Any new press supersedes a pending touch hold: a second finger, a
      // mouse click after a cancelled hold, or a pen tap.
      cancelTouchGesture();
      // A pending token whose finger has lifted has no release click we can
      // attribute, so drop it rather than let it swallow this new press's
      // click. A gesture cancelled by movement or scroll still has its finger
      // down, though: another pointer's press must not clear that finger's
      // suppression, because its own release click is still coming. Keep a
      // still-held token unless this press lands on the token's own cell: a tap
      // on the same cell is ambiguous, so the new press wins. A detached token
      // is kept the same way.
      const pressedCell = currentCell(event.target);
      for (const [pointerId, suppressed] of suppressedClicks) {
        if (activeTouchPointers.has(pointerId)) {
          const sameCell =
            suppressed !== null &&
            pressedCell !== null &&
            suppressed.row === pressedCell.row &&
            suppressed.col === pressedCell.col;
          if (!sameCell) {
            continue;
          }
        }
        suppressedClicks.delete(pointerId);
      }
      // Only this pointer's stale token is cleared; another finger's pending
      // release click keeps its own entry.
      suppressedClicks.delete(event.pointerId);
      if (event.pointerType !== 'touch') {
        return;
      }
      activeTouchPointers.add(event.pointerId);
      const cell = currentCell(event.target);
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
          cancelTouchGesture();
          return;
        }
        gesture.longPressed = true;
        // The release must not reveal the cell on the synthetic click.
        suppressNextClick(gesture.pointerId, gesture.row, gesture.col);
        toggleFlag(gesture.row, gesture.col);
      }, LONG_PRESS_MS);
      touchGesture = gesture;
    },
    { signal: listenerSignal },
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
        cancelTouchGesture();
      }
    },
    { signal: listenerSignal },
  );

  boardElement.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerType === 'touch') {
        activeTouchPointers.delete(event.pointerId);
      }
      if (!touchGesture || touchGesture.pointerId !== event.pointerId) {
        return;
      }
      clearGestureTimer(touchGesture);
      touchGesture = null;
      // A quick tap reaches the click handler below and reveals exactly once.
    },
    { signal: listenerSignal },
  );

  boardElement.addEventListener(
    'pointercancel',
    (event) => {
      if (event.pointerType === 'touch') {
        activeTouchPointers.delete(event.pointerId);
      }
      if (touchGesture?.pointerId === event.pointerId) {
        // A cancelled pointer never produces a click, so cancel without adding
        // a suppression token.
        endTouchGesture(false);
      }
      // Drop only this pointer's token: its click cannot arrive any more,
      // while another finger's pending release click keeps its suppression.
      suppressedClicks.delete(event.pointerId);
    },
    { signal: listenerSignal },
  );
  // A rebuild can remove the element that holds implicit touch capture, so the
  // terminal pointer event may never reach the board. Clear liveness at the
  // window level as a backstop; otherwise a detached token would stay pending
  // and its release click would no longer be swallowed.
  const clearTouchPointer = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      activeTouchPointers.delete(event.pointerId);
    }
  };
  window.addEventListener('pointerup', clearTouchPointer, {
    signal: listenerSignal,
  });
  window.addEventListener('pointercancel', clearTouchPointer, {
    signal: listenerSignal,
  });
  boardElement.addEventListener('pointerleave', () => cancelTouchGesture(), {
    signal: listenerSignal,
  });

  // Scrolling must cancel a pending flag even when the browser does not send
  // pointercancel (for example a programmatic scroll or a nested scroller).
  window.addEventListener('scroll', () => cancelTouchGesture(), {
    capture: true,
    passive: true,
    signal: listenerSignal,
  });

  boardElement.addEventListener(
    'click',
    (event) => {
      // A touch release click cannot be identified by pointer id: WebKit sends
      // pointerdown as pointerType "touch" / pointerId 2 but the click as a
      // mouse-mediated PointerEvent with pointerType "mouse" / pointerId 1.
      // Match the pending gesture by its target cell instead and swallow that
      // first detail > 0 click. A click on another cell belongs to a different
      // finger or a later tap, so it must neither reveal the suppressed cell
      // nor clear that finger's suppression. A detached token (restart /
      // rebuild) names no cell: it swallows the click wherever it lands once
      // its own finger has lifted, while a still-held finger's click belongs
      // to another finger and must reveal. Keyboard activation (detail 0)
      // always passes.
      if (event.detail > 0 && suppressedClicks.size > 0) {
        const target = currentCell(event.target);
        let matched: number | undefined;
        let detached: number | undefined;
        for (const [pointerId, suppressed] of suppressedClicks) {
          if (
            target !== null &&
            suppressed !== null &&
            suppressed.row === target.row &&
            suppressed.col === target.col
          ) {
            matched = pointerId;
            break;
          }
          if (
            suppressed === null &&
            detached === undefined &&
            !activeTouchPointers.has(pointerId)
          ) {
            detached = pointerId;
          }
        }
        const consumed = matched ?? detached;
        if (consumed !== undefined) {
          // Only a lifted finger's token is spent here. Another pointer's
          // click can land on a still-suppressed cell while its owner is
          // down; the click is swallowed, but the token stays for the owner's
          // own release click.
          if (!activeTouchPointers.has(consumed)) {
            suppressedClicks.delete(consumed);
          }
          return;
        }
        if (!target) {
          // The click missed every cell. Consume a token whose finger has
          // already lifted so it cannot swallow a later real click, but keep a
          // still-held token: its release click is still coming, and another
          // pointer's background click must not clear it.
          for (const [pointerId] of suppressedClicks) {
            if (!activeTouchPointers.has(pointerId)) {
              suppressedClicks.delete(pointerId);
              break;
            }
          }
          return;
        }
      }
      const cell = currentCell(event.target);
      if (cell) {
        reveal(cell.row, cell.col);
      }
    },
    { signal: listenerSignal },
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
      const touchContextMenu =
        event instanceof PointerEvent && event.pointerType === 'touch';
      if (touchContextMenu || touchGesture !== null) {
        // Some touch browsers fire the native contextmenu at the same moment
        // as our timer. Whichever runs first owns the flag; if the menu wins,
        // disarm the timer so one hold still toggles exactly once.
        if (touchGesture && !touchGesture.longPressed) {
          clearGestureTimer(touchGesture);
          touchGesture.longPressed = true;
          suppressNextClick(touchGesture.pointerId, touchGesture.row, touchGesture.col);
          toggleFlag(touchGesture.row, touchGesture.col);
        }
        return;
      }
      toggleFlag(cell.row, cell.col);
    },
    { signal: listenerSignal },
  );

  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }
      const resumeTarget = event.target.closest<HTMLButtonElement>(
        '[data-testid="run-resume"]',
      );
      if (resumeTarget && root.contains(resumeTarget)) {
        resumeRound();
        return;
      }
      const discardTarget = event.target.closest<HTMLButtonElement>(
        '[data-testid="run-discard"]',
      );
      if (discardTarget && root.contains(discardTarget)) {
        discardResume();
        return;
      }
      const presetButton = event.target.closest<HTMLButtonElement>(
        'button[data-difficulty]',
      );
      if (presetButton && root.contains(presetButton)) {
        if (resumePending) {
          return;
        }
        const preset = DIFFICULTY_PRESETS.find(
          (candidate) => candidate.id === presetButton.dataset.difficulty,
        );
        if (preset) {
          applyConfig(preset);
        }
        return;
      }
      const restartTarget = event.target.closest<HTMLButtonElement>(
        'button[data-action="restart"]',
      );
      if (restartTarget && root.contains(restartTarget)) {
        if (resumePending) {
          return;
        }
        restart();
        return;
      }
      const clearTarget = event.target.closest<HTMLButtonElement>(
        'button[data-action="clear-scores"]',
      );
      if (clearTarget && root.contains(clearTarget)) {
        clearScores();
      }
    },
    { signal: listenerSignal },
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
        showDifficultyError(result.message);
        return;
      }
      applyConfig(result.config);
    },
    { signal: listenerSignal },
  );

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      persistRun();
      stopClock();
    } else if (!resumePending && engine.currentStatus === 'playing') {
      startClock();
    }
  };
  const onPageHide = (): void => {
    persistRun();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);

  let destroyed = false;
  let gamepadActive = false;
  let unsubscribeGamepad: (() => void) | null = null;
  let gamepadHintElement: HTMLElement | null = null;
  /** Press edges already handled, so a runtime's paired tap cannot repeat them. */
  const handledGamepadPresses = new Set<string>();

  function cleanupGamepad(): void {
    gamepadActive = false;
    unsubscribeGamepad?.();
    unsubscribeGamepad = null;
    handledGamepadPresses.clear();
    gamepadHintElement?.remove();
    gamepadHintElement = null;
  }

  function syncGamepadHint(connected: boolean): void {
    if (!connected) {
      gamepadHintElement?.remove();
      gamepadHintElement = null;
      return;
    }
    const hintText = gamepadHintFor('minesweeper');
    if (gamepadHintElement !== null || hintText === null) {
      return;
    }
    const hint = document.createElement('p');
    hint.className = 'minesweeper-hint';
    hint.dataset.testid = 'gamepad-hint';
    hint.textContent = hintText;
    controlsCard.append(hint);
    gamepadHintElement = hint;
  }

  function applyGamepadAction(action: GamepadAction): void {
    if (resumePending) {
      return;
    }
    if (
      action === 'up' ||
      action === 'down' ||
      action === 'left' ||
      action === 'right'
    ) {
      // Like the keyboard arrows, navigation belongs to the board: a finished
      // round keeps focus on the overlay instead of moving it behind it.
      if (engine.currentStatus !== 'ready' && engine.currentStatus !== 'playing') {
        return;
      }
      const rowDelta = action === 'up' ? -1 : action === 'down' ? 1 : 0;
      const colDelta = action === 'left' ? -1 : action === 'right' ? 1 : 0;
      moveBoardFocus(focusRow, focusCol, rowDelta, colDelta);
      return;
    }
    switch (action) {
      case 'primary':
        reveal(focusRow, focusCol);
        return;
      case 'flag':
        toggleFlag(focusRow, focusCol);
        return;
      case 'restart':
        restart();
        return;
      default:
        return;
    }
  }

  function onGamepadEvent(event: GamepadEvent): void {
    if (destroyed || !gamepadActive) {
      return;
    }
    if (event.type === 'connection') {
      syncGamepadHint(event.connectedIndices.length > 0);
      return;
    }
    const key = `${event.index}:${event.action}`;
    if (event.phase === 'release') {
      handledGamepadPresses.delete(key);
      return;
    }
    if (event.phase === 'tap' && handledGamepadPresses.has(key)) {
      return;
    }
    if (event.phase === 'press') {
      if (handledGamepadPresses.has(key)) {
        return;
      }
      handledGamepadPresses.add(key);
    }
    applyGamepadAction(event.action);
  }

  const gamepad = services.gamepad;
  if (gamepad !== undefined) {
    gamepadActive = true;
    unsubscribeGamepad = gamepad.subscribe(onGamepadEvent, {
      gameId: 'minesweeper',
    });
    syncGamepadHint(gamepad.connectedIndices().length > 0);
  }

  const destroy = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    cleanupGamepad();
    // Leaving the route flushes the latest elapsed state; settled, ready and
    // prompt-blocked rounds are no-ops inside persistRun.
    persistRun();
    // The board and restart listeners are signal-bound; the clock and the
    // mountSignal bridge are not, so both are released explicitly here.
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    mountSignal.removeEventListener('abort', onMountAbort);
    controller.abort();
    cancelTouchGesture();
    // No further click can reach this mount; drop any pending suppression
    // tokens and the pointer liveness they consult.
    suppressedClicks.clear();
    activeTouchPointers.clear();
    stopClock();
    // The mount may be detached without its root being removed immediately, so
    // a finished game's settlement actions must not survive `destroy`.
    clearSettlementActions();
    const debug = debugWindow();
    const api = debug.__playground;
    if (api?.gameId === 'minesweeper' && api.destroy === destroy) {
      delete debug.__playground;
    }
  };

  if (debugEnabled()) {
    debugWindow().__playground = {
      gameId: 'minesweeper',
      getState: () => engine.state,
      setConfig: (config) => applyConfig(config),
      sync,
      destroy,
    };
  }

  sync();

  return { destroy };
}
