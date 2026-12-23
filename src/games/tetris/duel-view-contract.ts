/**
 * Shared contract between the Tetris duel (two-player) scene and its view.
 *
 * This module owns the stable non-copy pieces both layers must agree on: the
 * keyboard mapping, the focus guard for interactive controls, the DOM test ids
 * and class names, and the callback / snapshot types passed across the
 * scene/view boundary. User-visible copy lives in `duel-view-copy.ts`.
 *
 * It is deliberately pure: it never touches the DOM, Canvas, timers, storage
 * or the network, so the same data drives the scene, the view, the CSS and the
 * debug seam without duplicating identifiers or key codes.
 */

import {
  INTERACTIVE_FOCUS_SELECTOR,
  shouldPreserveNativeActivation,
  type FocusTargetDescriptor,
} from '../../share/keyboard-controls';
import type {
  DuelPlayer,
  DuelStepResult,
  DuelWinner,
  TetrisDuelSnapshot,
} from './duel';

export { INTERACTIVE_FOCUS_SELECTOR };
export type { FocusTargetDescriptor };

/** A horizontal movement direction; rotation and drops are separate actions. */
export type DuelMoveDirection = 'left' | 'right';

/** Whether a key action belongs to the keydown (`press`) or keyup (`release`) phase. */
export type DuelKeyPhase = 'press' | 'release';

/** ArrowLeft / ArrowRight / KeyA / KeyD: move one player's active piece. */
export interface DuelMoveAction {
  readonly type: 'move';
  readonly player: DuelPlayer;
  readonly direction: DuelMoveDirection;
}

/** ArrowUp / KeyW: rotate one player's active piece clockwise. */
export interface DuelRotateAction {
  readonly type: 'rotate';
  readonly player: DuelPlayer;
}

/**
 * ArrowDown / KeyS: hold or release soft drop.
 *
 * `press` starts accelerated fall and `release` stops it; both phases are
 * part of the same physical key so the scene can stop the fall on keyup.
 */
export interface DuelSoftDropAction {
  readonly type: 'soft-drop';
  readonly player: DuelPlayer;
  readonly phase: DuelKeyPhase;
}

/** Space / Enter: drop one player's active piece to the stack immediately. */
export interface DuelHardDropAction {
  readonly type: 'hard-drop';
  readonly player: DuelPlayer;
}

/** KeyP / Escape: toggle between running and paused. */
export interface DuelPauseToggleAction {
  readonly type: 'pause-toggle';
}

/** KeyR: restart the duel from its opening. */
export interface DuelRestartAction {
  readonly type: 'restart';
}

/** Every action the duel keyboard contract can produce. */
export type DuelKeyAction =
  | DuelMoveAction
  | DuelRotateAction
  | DuelSoftDropAction
  | DuelHardDropAction
  | DuelPauseToggleAction
  | DuelRestartAction;

const PAUSE_TOGGLE_ACTION: DuelPauseToggleAction = Object.freeze({
  type: 'pause-toggle',
});
const RESTART_ACTION: DuelRestartAction = Object.freeze({ type: 'restart' });

function moveAction(
  player: DuelPlayer,
  direction: DuelMoveDirection,
): DuelMoveAction {
  return Object.freeze({ type: 'move', player, direction });
}

function rotateAction(player: DuelPlayer): DuelRotateAction {
  return Object.freeze({ type: 'rotate', player });
}

function softDropAction(
  player: DuelPlayer,
  phase: DuelKeyPhase,
): DuelSoftDropAction {
  return Object.freeze({ type: 'soft-drop', player, phase });
}

function hardDropAction(player: DuelPlayer): DuelHardDropAction {
  return Object.freeze({ type: 'hard-drop', player });
}

/**
 * `KeyboardEvent.code` to duel action on keydown.
 *
 * Player 1 uses the arrow cluster plus Space; player 2 uses WASD (by physical
 * code, so Caps Lock and keyboard layout do not matter) plus Enter. P and
 * Escape both toggle pause/resume; R restarts the round.
 */
export const DUEL_KEY_BINDINGS: Readonly<Record<string, DuelKeyAction>> =
  Object.freeze({
    ArrowLeft: moveAction('player1', 'left'),
    ArrowRight: moveAction('player1', 'right'),
    ArrowUp: rotateAction('player1'),
    ArrowDown: softDropAction('player1', 'press'),
    Space: hardDropAction('player1'),
    KeyA: moveAction('player2', 'left'),
    KeyD: moveAction('player2', 'right'),
    KeyW: rotateAction('player2'),
    KeyS: softDropAction('player2', 'press'),
    Enter: hardDropAction('player2'),
    KeyP: PAUSE_TOGGLE_ACTION,
    Escape: PAUSE_TOGGLE_ACTION,
    KeyR: RESTART_ACTION,
  });

/** Keyup only ends held soft drop; every other binding is an instant press. */
const DUEL_KEY_RELEASE_BINDINGS: Readonly<Record<string, DuelSoftDropAction>> =
  Object.freeze({
    ArrowDown: softDropAction('player1', 'release'),
    KeyS: softDropAction('player2', 'release'),
  });

function resolveBinding<A extends DuelKeyAction>(
  bindings: Readonly<Record<string, A>>,
  code: string,
): A | null {
  if (!Object.hasOwn(bindings, code)) {
    return null;
  }
  return bindings[code] ?? null;
}

/**
 * Resolve one `KeyboardEvent.code` and phase to its duel action.
 *
 * On keydown all 13 bound codes map to an action. On keyup only the two
 * soft-drop codes produce a release action; every other code returns `null`.
 * Unmapped codes (including empty input and prototype property names such as
 * `toString`) always return `null`, so they stay untouched.
 */
export function resolveDuelKeyAction(
  code: string,
  phase: DuelKeyPhase = 'press',
): DuelKeyAction | null {
  if (phase === 'release') {
    return resolveBinding(DUEL_KEY_RELEASE_BINDINGS, code);
  }
  return resolveBinding(DUEL_KEY_BINDINGS, code);
}

function hasTextEntryRole(role: string | null | undefined): boolean {
  if (typeof role !== 'string') {
    return false;
  }
  const tokens = role.toLowerCase().trim().split(/[\t\n\f\r ]+/);
  return tokens.includes('textbox');
}

/**
 * Whether the described focus target is a form field, editor or textbox.
 *
 * Mirrors the editable-target boundary of `src/core/input.ts`: inputs,
 * textareas, selects, contenteditable elements and `role=textbox` keep every
 * keystroke for typing and editing instead of feeding the duel.
 */
function isEditableDuelFocusTarget(
  target: FocusTargetDescriptor | null | undefined,
): boolean {
  if (target === null || target === undefined) {
    return false;
  }
  const tag =
    typeof target.tagName === 'string'
      ? target.tagName.trim().toUpperCase()
      : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable === true) {
    return true;
  }
  return hasTextEntryRole(target.role);
}

/**
 * Whether a keydown must be ignored because focus is on an interactive control.
 *
 * Editable targets (inputs, textareas, selects, contenteditable and textbox
 * roles) keep every bound key for typing and editing. Other interactive
 * controls (links, buttons and ARIA widgets) keep native activation for
 * Space/Enter only, matching the shared keyboard contract and the single-player
 * scenes; the remaining mapped keys still reach the duel. Because Space and
 * Enter are player 1/2 hard-drop keys, a focused control never drops a piece.
 * Unmapped codes are never claimed.
 *
 * Releasing a held soft-drop key always belongs to the game, so a `release`
 * keyup is never suppressed even if focus moved to a control while the key was
 * held. Call this for keydown with the default phase; keyup code must still be
 * forwarded to the scene.
 *
 * `target` describes the focused control (or its closest interactive
 * ancestor). DOM callers can resolve that element with
 * `closest(INTERACTIVE_FOCUS_SELECTOR)` and pass its descriptor.
 */
export function shouldIgnoreDuelKey(
  target: FocusTargetDescriptor | null | undefined,
  code: string,
  phase: DuelKeyPhase = 'press',
): boolean {
  if (phase === 'release') {
    return false;
  }
  if (resolveDuelKeyAction(code, 'press') === null) {
    return false;
  }
  return (
    isEditableDuelFocusTarget(target) ||
    shouldPreserveNativeActivation(target, code)
  );
}

/** One finished duel outcome, excluding the in-progress `null` winner. */
export type DuelResult = Exclude<DuelWinner, null>;

/**
 * Stable `data-testid` values for the duel entry, HUD and settlement layers.
 * `start` is the required `tetris-duel-start` entry and `result` is the
 * required `tetris-duel-result` settlement layer.
 */
export const DUEL_TEST_IDS = Object.freeze({
  start: 'tetris-duel-start',
  hud: 'duel-hud',
  player1: 'duel-player1',
  player2: 'duel-player2',
  player1Label: 'duel-player1-label',
  player2Label: 'duel-player2-label',
  player1Score: 'duel-player1-score',
  player2Score: 'duel-player2-score',
  overlay: 'duel-overlay',
  result: 'tetris-duel-result',
  resultTitle: 'tetris-duel-result-title',
  playAgain: 'duel-play-again',
  backToLobby: 'duel-back-to-lobby',
  pause: 'duel-pause',
  restart: 'duel-restart',
} as const);

export type DuelTestId = (typeof DUEL_TEST_IDS)[keyof typeof DUEL_TEST_IDS];

/** Stable class names for the duel entry, HUD and settlement styling. */
export const DUEL_CLASS_NAMES = Object.freeze({
  entry: 'tetris-duel-entry',
  start: 'tetris-duel-start',
  hud: 'tetris-duel-hud',
  player: 'tetris-duel-player',
  player1: 'tetris-duel-player--p1',
  player2: 'tetris-duel-player--p2',
  playerLabel: 'tetris-duel-player-label',
  playerScore: 'tetris-duel-player-score',
  overlay: 'tetris-duel-overlay',
  result: 'tetris-duel-result',
  resultTitle: 'tetris-duel-result-title',
  actions: 'tetris-duel-actions',
  playAgain: 'tetris-duel-play-again',
  backToLobby: 'tetris-duel-back-to-lobby',
  pause: 'tetris-duel-pause',
  restart: 'tetris-duel-restart',
} as const);

export type DuelClassName =
  (typeof DUEL_CLASS_NAMES)[keyof typeof DUEL_CLASS_NAMES];

/**
 * Read-only snapshot accessor shared by the scene, the view and the debug
 * seam: returns the current immutable duel snapshot, or `null` when no duel
 * is active.
 */
export type DuelSnapshotReader = () => TetrisDuelSnapshot | null;

/** A scene or view that can hand out the current duel snapshot. */
export interface TetrisDuelSnapshotSource {
  /** Current immutable snapshot, or `null` before a duel exists. */
  snapshot(): TetrisDuelSnapshot | null;
}

/**
 * Callbacks the duel scene reports to the view, mirroring the single-player
 * `TetrisSceneCallbacks` shape while keeping the two players distinct through
 * the action's `player` field.
 */
export interface TetrisDuelSceneCallbacks {
  /** One simultaneous tick finished; `finished` means the round is over. */
  onStep(result: DuelStepResult): void;
  /** A mapped key produced an action (including soft-drop release). */
  onAction(action: DuelKeyAction): void;
  /** Fired after the scene painted its first frame. */
  onReady?(): void;
  /** Fired after a debug fixed-tick sequence advanced `ticks` ticks. */
  onFixedTicks?(ticks: number): void;
}
