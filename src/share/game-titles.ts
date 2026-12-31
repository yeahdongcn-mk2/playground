/**
 * Shared Chinese display titles for the six complete games.
 *
 * The achievements wall, daily page, records page and achievement contract all
 * label the same games; this table is the single copy they reuse instead of
 * each page carrying its own local title map. Titles stay aligned with the
 * game registry metadata, which the unit tests pin in both directions.
 *
 * The module imports nothing and touches no DOM, storage, clock or network.
 */

/** Chinese display title for each of the six complete games. */
export const GAME_TITLES = Object.freeze({
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
} as const);

/** A game id that carries a shared display title. */
export type GameTitleId = keyof typeof GAME_TITLES;
