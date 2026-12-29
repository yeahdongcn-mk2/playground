import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  PLAYBOOK_GAMES_CONTENT,
} from '../../scripts/playbook/content/games';
import {
  PLAYBOOK_SYSTEM_CONTENT,
} from '../../scripts/playbook/content/system';
import {
  PLAYBOOK_ANCHOR_ID_PATTERN,
  PLAYBOOK_BODY_BLOCK_KINDS,
  comparePlaybookOrder,
  isPlaybookAnchorId,
  playbookAnchorHref,
  sortPlaybookChapters,
  sortPlaybookEntries,
  type PlaybookBodyBlock,
  type PlaybookChapter,
  type PlaybookContent,
  type PlaybookEntry,
  type PlaybookOrdered,
} from '../../scripts/playbook/types';

/**
 * Contract tests for the playbook content modules
 * (#2164 t1 / #2165 t1 / #2166 t1).
 *
 * The content modules are deliberately plain data: the renderer only walks
 * `chapters` -> `entries` -> `blocks`, using the stable ids as anchors and
 * canonical ordering. These assertions pin the module shape, the six filled
 * game chapters and the seven filled system chapters with their anchors and
 * order, module independence and byte-stable static data. The detailed game
 * and system facts are covered by `playbook-games.test.ts` and
 * `tests/unit/playbook-systems.test.ts`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONTENT_DIR = join(ROOT, 'scripts', 'playbook', 'content');

const EXPECTED_GAME_CHAPTERS = [
  { id: 'game-snake', order: 0, title: '贪食蛇' },
  { id: 'game-tetris', order: 1, title: '俄罗斯方块' },
  { id: 'game-2048', order: 2, title: '2048' },
  { id: 'game-breakout', order: 3, title: '打砖块' },
  { id: 'game-minesweeper', order: 4, title: '扫雷' },
  { id: 'game-zhen-sha', order: 5, title: '镇煞' },
] as const;

const EXPECTED_SYSTEM_CHAPTERS = [
  { id: 'system-daily', order: 0, title: '每日一局' },
  { id: 'system-records', order: 1, title: '战绩册与最高分' },
  { id: 'system-achievements', order: 2, title: '成就' },
  { id: 'system-ghosts', order: 3, title: '幽灵' },
  { id: 'system-save', order: 4, title: '存档' },
  { id: 'system-settings', order: 5, title: '设置' },
  { id: 'system-offline', order: 6, title: '离线与更新' },
] as const;

/** Asserts the shared chapter/entry shape and canonical order of a content file. */
function assertContentContract(content: PlaybookContent): void {
  expect(Object.keys(content)).toEqual(['chapters']);
  expect(Array.isArray(content.chapters)).toBe(true);

  const chapterIds = content.chapters.map((chapter) => chapter.id);
  expect(new Set(chapterIds).size).toBe(chapterIds.length);
  expect(sortPlaybookChapters(content.chapters)).toEqual(content.chapters);

  const entryIds: string[] = [];
  for (const chapter of content.chapters) {
    expect(Object.keys(chapter).sort()).toEqual(
      (chapter.summary === undefined
        ? ['entries', 'id', 'order', 'title']
        : ['entries', 'id', 'order', 'summary', 'title']
      ).sort(),
    );
    if (chapter.summary !== undefined) {
      expect(typeof chapter.summary).toBe('string');
      expect(chapter.summary.trim().length).toBeGreaterThan(0);
    }
    expect(isPlaybookAnchorId(chapter.id)).toBe(true);
    expect(Number.isInteger(chapter.order)).toBe(true);
    expect(chapter.order).toBeGreaterThanOrEqual(0);
    expect(chapter.title.trim().length).toBeGreaterThan(0);
    expect(Array.isArray(chapter.entries)).toBe(true);
    expect(sortPlaybookEntries(chapter.entries)).toEqual(chapter.entries);

    for (const entry of chapter.entries) {
      expect(Object.keys(entry).sort()).toEqual(
        ['blocks', 'id', 'order', 'title'].sort(),
      );
      expect(isPlaybookAnchorId(entry.id)).toBe(true);
      expect(Number.isInteger(entry.order)).toBe(true);
      expect(entry.order).toBeGreaterThanOrEqual(0);
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(Array.isArray(entry.blocks)).toBe(true);
      for (const block of entry.blocks) {
        expect(PLAYBOOK_BODY_BLOCK_KINDS).toContain(block.kind);
        expect(JSON.parse(JSON.stringify(block))).toEqual(block);
      }
      entryIds.push(entry.id);
    }
  }
  expect(new Set(entryIds).size).toBe(entryIds.length);
  expect(entryIds.some((entryId) => chapterIds.includes(entryId))).toBe(false);
}

describe('playbook games content chapters', () => {
  it('exports only the content wrapper with six game chapters in canonical order', () => {
    assertContentContract(PLAYBOOK_GAMES_CONTENT);
    expect(
      PLAYBOOK_GAMES_CONTENT.chapters.map(({ id, order, title }) => ({
        id,
        order,
        title,
      })),
    ).toEqual(EXPECTED_GAME_CHAPTERS);
  });

  it('fills every game chapter with a summary and non-empty entries', () => {
    for (const chapter of PLAYBOOK_GAMES_CONTENT.chapters) {
      expect(typeof chapter.summary).toBe('string');
      expect(chapter.summary?.trim().length ?? 0).toBeGreaterThan(0);
      expect(chapter.entries.length).toBeGreaterThan(0);
      for (const entry of chapter.entries) {
        expect(entry.blocks.length).toBeGreaterThan(0);
      }
    }
  });

  it('exposes stable per-game anchors in canonical game order', () => {
    expect(
      PLAYBOOK_GAMES_CONTENT.chapters.map((chapter) =>
        playbookAnchorHref(chapter.id),
      ),
    ).toEqual([
      '#game-snake',
      '#game-tetris',
      '#game-2048',
      '#game-breakout',
      '#game-minesweeper',
      '#game-zhen-sha',
    ]);
  });
});

describe('playbook system content', () => {
  it('exports only the content wrapper with seven filled system chapters', () => {
    assertContentContract(PLAYBOOK_SYSTEM_CONTENT);
    expect(
      PLAYBOOK_SYSTEM_CONTENT.chapters.map(({ id, order, title }) => ({
        id,
        order,
        title,
      })),
    ).toEqual(EXPECTED_SYSTEM_CHAPTERS);
  });

  it('fills every system chapter with non-empty entries and body blocks', () => {
    const entryIds = new Set<string>();
    for (const chapter of PLAYBOOK_SYSTEM_CONTENT.chapters) {
      expect(chapter.entries.length).toBeGreaterThan(0);
      for (const entry of chapter.entries) {
        expect(isPlaybookAnchorId(entry.id)).toBe(true);
        expect(entryIds.has(entry.id)).toBe(false);
        entryIds.add(entry.id);
        expect(entry.title.trim().length).toBeGreaterThan(0);
        expect(entry.blocks.length).toBeGreaterThan(0);
      }
    }
  });

  it('exposes stable system anchors in canonical order', () => {
    expect(
      PLAYBOOK_SYSTEM_CONTENT.chapters.map((chapter) =>
        playbookAnchorHref(chapter.id),
      ),
    ).toEqual([
      '#system-daily',
      '#system-records',
      '#system-achievements',
      '#system-ghosts',
      '#system-save',
      '#system-settings',
      '#system-offline',
    ]);
  });
});

describe('playbook content module independence', () => {
  for (const fileName of ['games.ts', 'system.ts'] as const) {
    it(`${fileName} depends on the shared contract and never on its sibling`, () => {
      const source = readFileSync(join(CONTENT_DIR, fileName), 'utf8');
      const specifiers = [
        ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
      ].map((match) => match[1]);
      expect(specifiers).toContain('../types');
      expect(specifiers).not.toContain('./games');
      expect(specifiers).not.toContain('./games.ts');
      expect(specifiers).not.toContain('./system');
      expect(specifiers).not.toContain('./system.ts');
      expect(specifiers).not.toContain('../content/games');
      expect(specifiers).not.toContain('../content/games.ts');
      expect(specifiers).not.toContain('../content/system');
      expect(specifiers).not.toContain('../content/system.ts');
    });
  }
});

describe('playbook skeleton is renderable static data', () => {
  it('serialises as plain JSON that survives a round trip', () => {
    for (const content of [PLAYBOOK_GAMES_CONTENT, PLAYBOOK_SYSTEM_CONTENT]) {
      const serialised = JSON.stringify(content);
      expect(serialised).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
      expect(serialised).not.toContain(ROOT);
      expect(JSON.parse(serialised)).toEqual(content);
    }
  });

  it('produces identical bytes on every fresh module evaluation', async () => {
    vi.resetModules();
    const firstGames = await import(
      '../../scripts/playbook/content/games'
    );
    const firstSystem = await import(
      '../../scripts/playbook/content/system'
    );
    const firstSnapshot = JSON.stringify([
      firstGames.PLAYBOOK_GAMES_CONTENT,
      firstSystem.PLAYBOOK_SYSTEM_CONTENT,
    ]);

    vi.resetModules();
    const secondGames = await import(
      '../../scripts/playbook/content/games'
    );
    const secondSystem = await import(
      '../../scripts/playbook/content/system'
    );
    const secondSnapshot = JSON.stringify([
      secondGames.PLAYBOOK_GAMES_CONTENT,
      secondSystem.PLAYBOOK_SYSTEM_CONTENT,
    ]);

    expect(secondSnapshot).toBe(firstSnapshot);
  });
});

describe('playbook anchor and ordering helpers', () => {
  it('recognises only lowercase slug anchor ids and prefixes hrefs with #', () => {
    for (const id of [
      'game-snake',
      'game-2048',
      'game-zhen-sha',
      'system-daily',
    ]) {
      expect(PLAYBOOK_ANCHOR_ID_PATTERN.test(id)).toBe(true);
      expect(isPlaybookAnchorId(id)).toBe(true);
      expect(playbookAnchorHref(id)).toBe(`#${id}`);
    }
    for (const id of [
      '',
      'Game-Snake',
      'game_snake',
      '#game-snake',
      'game--snake',
      'game-snake-',
    ]) {
      expect(isPlaybookAnchorId(id)).toBe(false);
    }
  });

  it('orders by order first and id as the deterministic tie-break', () => {
    const items: readonly PlaybookOrdered[] = [
      { id: 'b', order: 1 },
      { id: 'z', order: 0 },
      { id: 'a', order: 1 },
    ];
    expect([...items].sort(comparePlaybookOrder)).toEqual([
      { id: 'z', order: 0 },
      { id: 'a', order: 1 },
      { id: 'b', order: 1 },
    ]);
  });

  it('sorts chapters and entries into new arrays without mutating input', () => {
    const chapters: readonly PlaybookChapter[] = [
      { id: 'chapter-b', order: 1, title: 'B', entries: [] },
      { id: 'chapter-a', order: 0, title: 'A', entries: [] },
    ];
    const entries: readonly PlaybookEntry[] = [
      { id: 'entry-b', order: 1, title: 'B', blocks: [] },
      { id: 'entry-a', order: 0, title: 'A', blocks: [] },
    ];

    const sortedChapters = sortPlaybookChapters(chapters);
    const sortedEntries = sortPlaybookEntries(entries);

    expect(sortedChapters).not.toBe(chapters);
    expect(sortedEntries).not.toBe(entries);
    expect(sortedChapters.map((chapter) => chapter.id)).toEqual([
      'chapter-a',
      'chapter-b',
    ]);
    expect(sortedEntries.map((entry) => entry.id)).toEqual([
      'entry-a',
      'entry-b',
    ]);
    expect(chapters.map((chapter) => chapter.id)).toEqual([
      'chapter-b',
      'chapter-a',
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(['entry-b', 'entry-a']);
  });
});

describe('playbook body block contract', () => {
  const sampleBlocks: readonly PlaybookBodyBlock[] = [
    { kind: 'paragraph', text: '一段正文' },
    { kind: 'list', items: ['第一项', '第二项'] },
    { kind: 'list', ordered: true, items: ['步骤一'] },
    {
      kind: 'links',
      items: [{ href: '#/games/snake', label: '去玩贪食蛇' }],
    },
    {
      kind: 'table',
      caption: '键位',
      columns: ['按键', '动作'],
      rows: [['↑', '向上']],
    },
    { kind: 'code', text: 'npm run build' },
    { kind: 'note', text: '说明' },
  ];

  it('covers every declared block kind exactly once', () => {
    expect([...PLAYBOOK_BODY_BLOCK_KINDS]).toEqual([
      'paragraph',
      'list',
      'links',
      'table',
      'code',
      'note',
    ]);
    expect(new Set(sampleBlocks.map((block) => block.kind))).toEqual(
      new Set(PLAYBOOK_BODY_BLOCK_KINDS),
    );
  });

  it('keeps entry blocks plain JSON data', () => {
    const entry: PlaybookEntry = {
      id: 'game-snake-controls',
      order: 0,
      title: '键位',
      blocks: sampleBlocks,
    };
    expect(JSON.parse(JSON.stringify(entry))).toEqual(entry);
  });
});
