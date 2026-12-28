import type { PlaybookContent } from '../types';

/**
 * System chapters in their canonical order (#2164 t1).
 *
 * This is the empty content skeleton: stable chapter anchors and titles only.
 * The content task fills `entries` and body blocks without touching this
 * module's imports or chapter order. Keep it independent from `games.ts`.
 */
export const PLAYBOOK_SYSTEM_CONTENT: PlaybookContent = {
  chapters: [
    {
      id: 'system-daily',
      order: 0,
      title: '每日一局',
      entries: [],
    },
    {
      id: 'system-records',
      order: 1,
      title: '战绩册与最高分',
      entries: [],
    },
    {
      id: 'system-achievements',
      order: 2,
      title: '成就',
      entries: [],
    },
    {
      id: 'system-ghosts',
      order: 3,
      title: '幽灵',
      entries: [],
    },
    {
      id: 'system-save',
      order: 4,
      title: '存档',
      entries: [],
    },
    {
      id: 'system-settings',
      order: 5,
      title: '设置',
      entries: [],
    },
    {
      id: 'system-offline',
      order: 6,
      title: '离线与更新',
      entries: [],
    },
  ],
};
