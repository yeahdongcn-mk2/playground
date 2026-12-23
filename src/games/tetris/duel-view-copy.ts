/**
 * User-visible copy for the Tetris duel (two-player) view.
 *
 * This module is the single source of truth for every visible string the duel
 * scene renders: player HUD labels, settlement titles, the duel entry button
 * and the settlement actions. Renderers read these tables instead of building
 * their own wording, so both boards and every overlay stay consistent.
 *
 * It imports only types from the duel rules module and is deterministic and
 * side-effect free: the module reads no clock, storage, DOM, Canvas, randomness
 * or network, and its copy objects are frozen.
 */

import type { DuelPlayer, DuelWinner } from './duel';

/** The only settlement copy each finished outcome may show. */
export const DUEL_RESULT_LABELS = Object.freeze({
  player1: '玩家 1 胜',
  player2: '玩家 2 胜',
  draw: '平局',
} as const satisfies Readonly<Record<Exclude<DuelWinner, null>, string>>);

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
