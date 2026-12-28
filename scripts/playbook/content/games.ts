import type { PlaybookContent } from '../types';

/**
 * Six game chapters in their canonical order (#2164 t1).
 *
 * This is the empty content skeleton: stable chapter anchors and titles only.
 * The content task fills `entries` and body blocks without touching this
 * module's imports or chapter order. Keep it independent from `system.ts`.
 */
export const PLAYBOOK_GAMES_CONTENT: PlaybookContent = {
  chapters: [
    {
      id: 'game-snake',
      order: 0,
      title: '贪食蛇',
      entries: [],
    },
    {
      id: 'game-tetris',
      order: 1,
      title: '俄罗斯方块',
      entries: [],
    },
    {
      id: 'game-2048',
      order: 2,
      title: '2048',
      entries: [],
    },
    {
      id: 'game-breakout',
      order: 3,
      title: '打砖块',
      entries: [],
    },
    {
      id: 'game-minesweeper',
      order: 4,
      title: '扫雷',
      entries: [],
    },
    {
      id: 'game-zhen-sha',
      order: 5,
      title: '镇煞',
      entries: [],
    },
  ],
};
