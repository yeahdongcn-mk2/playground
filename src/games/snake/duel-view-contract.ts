/**
 * Shared contract between the Snake duel (two-player) scene and its view.
 *
 * This module owns the stable pieces both layers must agree on: the keyboard
 * mapping, the visible result / player / action copy, the DOM test ids and
 * class names, and the callback / snapshot types passed across the scene/view
 * boundary. It is deliberately pure: it never touches the DOM, Canvas, timers,
 * storage or the network, so the same data drives the scene, the view, the CSS
 * and the debug seam without duplicating strings.
 *
 * The rules stay in `duel.ts`: `resolveDuelKeyAction` reports every mapped
 * direction key even when it would reverse a snake, because the 180° reversal
 * check belongs to `SnakeDuel.turn` and is ignored there instead.
 */

import type { Direction } from './engine';
import type {
  DuelPlayer,
  DuelStepResult,
  DuelWinner,
  SnakeDuelSnapshot,
} from './duel';

/** A mapped direction key: turn one player's snake. */
export interface DuelTurnAction {
  readonly type: 'turn';
  readonly player: DuelPlayer;
  readonly direction: Direction;
}

/** P or Escape: toggle between running and paused. */
export interface DuelPauseToggleAction {
  readonly type: 'pause-toggle';
}

/** R: restart the duel from its opening. */
export interface DuelRestartAction {
  readonly type: 'restart';
}

/** Every action the duel keyboard contract can produce. */
export type DuelKeyAction =
  | DuelTurnAction
  | DuelPauseToggleAction
  | DuelRestartAction;

const PAUSE_TOGGLE_ACTION: DuelPauseToggleAction = Object.freeze({
  type: 'pause-toggle',
});
const RESTART_ACTION: DuelRestartAction = Object.freeze({ type: 'restart' });

function turnAction(player: DuelPlayer, direction: Direction): DuelTurnAction {
  return Object.freeze({ type: 'turn', player, direction });
}

/**
 * `KeyboardEvent.code` to duel action.
 *
 * Arrow keys belong to player 1 and WASD (by physical code) belongs to player
 * 2, so both players can steer at the same time regardless of Caps Lock or
 * layout. P and Escape both toggle pause/resume; R restarts the round.
 */
export const DUEL_KEY_BINDINGS: Readonly<Record<string, DuelKeyAction>> =
  Object.freeze({
    ArrowUp: turnAction('player1', 'up'),
    ArrowDown: turnAction('player1', 'down'),
    ArrowLeft: turnAction('player1', 'left'),
    ArrowRight: turnAction('player1', 'right'),
    KeyW: turnAction('player2', 'up'),
    KeyA: turnAction('player2', 'left'),
    KeyS: turnAction('player2', 'down'),
    KeyD: turnAction('player2', 'right'),
    KeyP: PAUSE_TOGGLE_ACTION,
    Escape: PAUSE_TOGGLE_ACTION,
    KeyR: RESTART_ACTION,
  });

/**
 * Resolve one `KeyboardEvent.code` to its duel action.
 *
 * Returns `null` for every unmapped code (including empty input and prototype
 * property names such as `toString`). Opposite-direction keys are still
 * returned; the duel rules ignore a 180° reversal when it is applied.
 */
export function resolveDuelKeyAction(code: string): DuelKeyAction | null {
  if (!Object.hasOwn(DUEL_KEY_BINDINGS, code)) {
    return null;
  }
  return DUEL_KEY_BINDINGS[code] ?? null;
}

/** One finished duel outcome, excluding the in-progress `null` winner. */
export type DuelResult = Exclude<DuelWinner, null>;

/** The only settlement copy each winner may show. */
export const DUEL_RESULT_LABELS = Object.freeze({
  player1: '玩家 1 胜',
  player2: '玩家 2 胜',
  draw: '平局',
} as const satisfies Readonly<Record<DuelResult, string>>);

/**
 * Settlement label for a winner, or `null` while the round has no winner yet.
 * Renderers must read the copy from here instead of inventing their own.
 */
export function duelResultLabel(winner: DuelWinner): string | null {
  return winner === null ? null : DUEL_RESULT_LABELS[winner];
}

/** The only HUD labels the two players may use. */
export const DUEL_PLAYER_LABELS = Object.freeze({
  player1: '玩家 1',
  player2: '玩家 2',
} as const satisfies Readonly<Record<DuelPlayer, string>>);

/** Ready-overlay entry button copy for starting a duel. */
export const DUEL_ENTRY_LABEL = '双人对战';

/** Settlement action button copy. */
export const DUEL_ACTION_LABELS = Object.freeze({
  playAgain: '再来一局',
  backToLobby: '返回大厅',
} as const);

/**
 * Stable `data-testid` values for the duel entry, HUD and settlement layers.
 * `start` is the required `snake-duel-start` entry; `result` is `duel-result`.
 */
export const DUEL_TEST_IDS = Object.freeze({
  start: 'snake-duel-start',
  hud: 'duel-hud',
  player1: 'duel-player1',
  player2: 'duel-player2',
  player1Label: 'duel-player1-label',
  player2Label: 'duel-player2-label',
  player1Score: 'duel-player1-score',
  player2Score: 'duel-player2-score',
  overlay: 'duel-overlay',
  result: 'duel-result',
  resultTitle: 'duel-result-title',
  playAgain: 'duel-play-again',
  backToLobby: 'duel-back-to-lobby',
  pause: 'duel-pause',
  restart: 'duel-restart',
} as const);

export type DuelTestId = (typeof DUEL_TEST_IDS)[keyof typeof DUEL_TEST_IDS];

/** Stable class names for the duel entry, HUD and settlement styling. */
export const DUEL_CLASS_NAMES = Object.freeze({
  entry: 'snake-duel-entry',
  start: 'snake-duel-start',
  hud: 'snake-duel-hud',
  player: 'snake-duel-player',
  player1: 'snake-duel-player--p1',
  player2: 'snake-duel-player--p2',
  playerLabel: 'snake-duel-player-label',
  playerScore: 'snake-duel-player-score',
  overlay: 'snake-duel-overlay',
  result: 'snake-duel-result',
  resultTitle: 'snake-duel-result-title',
  actions: 'snake-duel-actions',
  playAgain: 'snake-duel-play-again',
  backToLobby: 'snake-duel-back-to-lobby',
  pause: 'snake-duel-pause',
  restart: 'snake-duel-restart',
} as const);

export type DuelClassName =
  (typeof DUEL_CLASS_NAMES)[keyof typeof DUEL_CLASS_NAMES];

/**
 * Read-only snapshot accessor shared by the scene, the view and the debug
 * seam: returns the current immutable duel snapshot, or `null` when no duel
 * is active.
 */
export type DuelSnapshotReader = () => SnakeDuelSnapshot | null;

/** A scene or view that can hand out the current duel snapshot. */
export interface SnakeDuelSnapshotSource {
  /** Current immutable snapshot, or `null` before a duel exists. */
  snapshot(): SnakeDuelSnapshot | null;
}

/**
 * Callbacks the duel scene reports to the view, mirroring the single-player
 * `SnakeSceneCallbacks` shape while keeping the two players distinct.
 */
export interface SnakeDuelSceneCallbacks {
  /** One simultaneous tick finished; `finished` means the round is over. */
  onStep(result: DuelStepResult): void;
  /**
   * A mapped direction key was pressed. The direction is reported as mapped;
   * the rules in `duel.ts` ignore a 180° reversal.
   */
  onDirection(player: DuelPlayer, direction: Direction): void;
  /** P or Escape: pause a running duel or resume a paused one. */
  onPauseToggle(): void;
  /** R: restart the duel. */
  onRestart(): void;
  /** Fired after the scene painted its first frame. */
  onReady?(): void;
  /** Fired after a debug fixed-tick sequence advanced `ticks` ticks. */
  onFixedTicks?(ticks: number): void;
}
