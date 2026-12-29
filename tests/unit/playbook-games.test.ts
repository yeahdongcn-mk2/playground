import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { composePlaybookContent } from '../../scripts/generate-playbook';
import { PLAYBOOK_GAMES_CONTENT } from '../../scripts/playbook/content/games';
import { PLAYBOOK_SYSTEM_CONTENT } from '../../scripts/playbook/content/system';
import {
  escapePlaybookHtml,
  renderPlaybookPage,
} from '../../scripts/playbook/render';
import type {
  PlaybookBodyBlock,
  PlaybookChapter,
  PlaybookEntry,
  PlaybookLink,
} from '../../scripts/playbook/types';
import { DIFFICULTY_LABELS, DIFFICULTY_TIERS } from '../../src/share/difficulty';
import { gamepadHintFor } from '../../src/share/gamepad-controls';
import { GHOST_STANDARD_FIRST_TELEGRAPH_TICKS } from '../../src/share/ghost-contract';
import {
  keyboardControlsFor,
  keyboardKeycapFor,
} from '../../src/share/keyboard-controls';
import { DIFFICULTY_PRESETS } from '../../src/games/minesweeper/difficulty';
import {
  MAX_COLS,
  MAX_ROWS,
  MIN_COLS,
  MIN_ROWS,
} from '../../src/games/minesweeper/engine';
import {
  FIRST_TELEGRAPH_TICKS,
  MAX_HITS,
  MOMENTUM_FOR_BREAK,
  SCORE_FINISHER,
  SCORE_NORMAL,
  SCORE_PERFECT,
} from '../../src/games/zhen-sha/engine';
import { TUTORIAL_FIRST_TELEGRAPH_TICKS } from '../../src/games/zhen-sha/tutorial';

/**
 * Content tests for the six filled game quick-reference chapters (#2165 t1).
 *
 * The chapters must be driven by the shared keyboard / gamepad / difficulty
 * contracts, keep the stable game anchors and play routes, cover each game's
 * rules, touch controls and unique mode, and never promise capabilities the
 * product does not have.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GAMES_SOURCE_PATH = join(
  ROOT,
  'scripts',
  'playbook',
  'content',
  'games.ts',
);

const GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

const TIERED_GAME_IDS = ['snake', 'tetris', '2048', 'breakout'] as const;

const GAME_TITLES: Readonly<Record<(typeof GAME_IDS)[number], string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

const CONTENT = composePlaybookContent(
  PLAYBOOK_GAMES_CONTENT,
  PLAYBOOK_SYSTEM_CONTENT,
);

const HTML = renderPlaybookPage({ content: CONTENT, basePath: '/' });
const HTML_WITH_BASE = renderPlaybookPage({
  content: CONTENT,
  basePath: '/playground/',
});

const FORBIDDEN_PROMISES = [
  '在线排行榜',
  '云同步',
  '账号登录',
  '排行榜',
  '账号',
  '登录',
] as const;

type TableBlock = Extract<PlaybookBodyBlock, { kind: 'table' }>;

function chapterFor(gameId: string): PlaybookChapter {
  const chapter = PLAYBOOK_GAMES_CONTENT.chapters.find(
    (candidate) => candidate.id === `game-${gameId}`,
  );
  expect(chapter).toBeDefined();
  return chapter as PlaybookChapter;
}

function entryFor(chapter: PlaybookChapter, suffix: string): PlaybookEntry {
  const entry = chapter.entries.find(
    (candidate) => candidate.id === `${chapter.id}-${suffix}`,
  );
  expect(entry).toBeDefined();
  return entry as PlaybookEntry;
}

function blockText(block: PlaybookBodyBlock): string {
  switch (block.kind) {
    case 'paragraph':
    case 'code':
    case 'note':
      return block.text;
    case 'list':
      return block.items.join('\n');
    case 'links':
      return block.items.map((item) => item.label).join('\n');
    case 'table':
      return [
        block.caption ?? '',
        block.columns.join('\n'),
        ...block.rows.map((row) => row.join('\n')),
      ].join('\n');
  }
}

function entryText(entry: PlaybookEntry): string {
  return [entry.title, ...entry.blocks.map(blockText)].join('\n');
}

function chapterText(chapter: PlaybookChapter): string {
  return [
    chapter.title,
    chapter.summary ?? '',
    ...chapter.entries.map(entryText),
  ].join('\n');
}

function tablesInChapter(chapter: PlaybookChapter): readonly TableBlock[] {
  return chapter.entries.flatMap((entry) =>
    entry.blocks.filter(
      (block): block is TableBlock => block.kind === 'table',
    ),
  );
}

function tableByCaption(chapter: PlaybookChapter, caption: string): TableBlock {
  const table = tablesInChapter(chapter).find(
    (candidate) => candidate.caption === caption,
  );
  expect(table).toBeDefined();
  return table as TableBlock;
}

function linksInChapter(chapter: PlaybookChapter): readonly PlaybookLink[] {
  return chapter.entries.flatMap((entry) =>
    entry.blocks.flatMap((block) =>
      block.kind === 'links' ? [...block.items] : [],
    ),
  );
}

function extractHrefs(html: string): string[] {
  return [...html.matchAll(/\shref="([^"]*)"/g)].map((match) => match[1] ?? '');
}

function chapterHtml(html: string, chapterId: string): string {
  const marker = `<section class="playbook-chapter" id="${chapterId}">`;
  const start = html.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = html.indexOf(
    '<section class="playbook-chapter"',
    start + marker.length,
  );
  return html.slice(start, next === -1 ? undefined : next);
}

describe('playbook game chapters and play routes', () => {
  it('keeps six game chapters with their stable anchors, titles and order', () => {
    expect(
      PLAYBOOK_GAMES_CONTENT.chapters.map(({ id, order, title }) => ({
        id,
        order,
        title,
      })),
    ).toEqual(
      GAME_IDS.map((gameId, index) => ({
        id: `game-${gameId}`,
        order: index,
        title: GAME_TITLES[gameId],
      })),
    );
  });

  it('gives every game chapter a summary and non-empty entries', () => {
    for (const gameId of GAME_IDS) {
      const chapter = chapterFor(gameId);
      expect(chapter.summary?.trim().length ?? 0).toBeGreaterThan(0);
      expect(chapter.entries.length).toBeGreaterThan(0);
      for (const entry of chapter.entries) {
        expect(entry.blocks.length).toBeGreaterThan(0);
      }
    }
  });

  it('renders every chapter anchor and an ordinary anchor to the game route', () => {
    for (const gameId of GAME_IDS) {
      const route = `#/games/${gameId}`;
      const label = `去玩${GAME_TITLES[gameId]}`;
      const chapter = chapterFor(gameId);
      expect(
        linksInChapter(chapter).some(
          (link) => link.href === route && link.label === label,
        ),
      ).toBe(true);
      expect(HTML).toContain(
        `<section class="playbook-chapter" id="game-${gameId}">`,
      );
      expect(HTML).toContain(`<a href="/${route}">${label}</a>`);
      expect(HTML_WITH_BASE).toContain(
        `<a href="/playground/${route}">${label}</a>`,
      );
      expect(extractHrefs(chapterHtml(HTML, `game-${gameId}`))).toContain(
        `/${route}`,
      );
    }
  });

  it('links every game chapter to the daily and records system chapters', () => {
    for (const gameId of GAME_IDS) {
      const chapter = chapterFor(gameId);
      const links = linksInChapter(chapter);
      expect(links.some((link) => link.href === '#system-daily')).toBe(true);
      expect(links.some((link) => link.href === '#system-records')).toBe(true);
      expect(chapterText(chapter)).toContain('每日一局与挑战');
    }
  });

  it('keeps links inside the deployment base and emits no script or external URL', () => {
    expect(HTML).not.toMatch(/<script/i);
    expect(HTML_WITH_BASE).not.toMatch(/<script/i);
    expect(HTML).not.toMatch(/https?:\/\//i);
    expect(HTML_WITH_BASE).not.toMatch(/https?:\/\//i);
    expect(JSON.stringify(PLAYBOOK_GAMES_CONTENT)).not.toMatch(
      /https?:\/\//i,
    );
    expect(JSON.stringify(PLAYBOOK_GAMES_CONTENT)).not.toMatch(/<script/i);
    for (const href of extractHrefs(HTML)) {
      expect(href.startsWith('#') || href.startsWith('/')).toBe(true);
    }
    for (const href of extractHrefs(HTML_WITH_BASE)) {
      expect(
        href.startsWith('#') || href.startsWith('/playground/'),
      ).toBe(true);
    }
    expect(HTML_WITH_BASE).toContain(
      '<a class="playbook-back" href="/playground/">',
    );
  });
});

describe('playbook game keyboard tables', () => {
  it('derives keyboard rows from the shared keyboard contract', () => {
    const source = readFileSync(GAMES_SOURCE_PATH, 'utf8');
    expect(source).toContain('../../src/share/keyboard-controls');
    expect(source).toContain('../../src/share/gamepad-controls');
    expect(source).toContain('../../src/share/difficulty');
    expect(source).toMatch(/keyboardControlsFor\(/);
    expect(source).toMatch(/keyboardKeycapFor\(/);
    expect(source).toMatch(/gamepadHintFor\(/);
    expect(source).toMatch(/DIFFICULTY_LABELS\[/);
    expect(source).toMatch(/DIFFICULTY_TIERS/);
  });

  it('lists every code keycap and action once, pairing press and release', () => {
    for (const gameId of GAME_IDS) {
      const chapter = chapterFor(gameId);
      const text = chapterText(chapter);
      const table = tableByCaption(chapter, '键盘键位');
      expect(table.columns).toEqual(['按键', '动作']);

      const controls = keyboardControlsFor(gameId);
      const codes = [...new Set(controls.map((control) => control.code))];
      expect(table.rows).toHaveLength(codes.length);

      for (const control of controls) {
        const keycap = keyboardKeycapFor(gameId, control.code);
        expect(keycap).not.toBeNull();
        expect(keycap).not.toBe('');
        const row = table.rows.find((candidate) => candidate[0] === keycap);
        expect(row).toBeDefined();
        expect(row?.[1]).toContain(control.action);
        expect(text).toContain(keycap ?? '');
        expect(text).toContain(control.action);
      }

      for (const code of codes) {
        const pair = controls.filter((control) => control.code === code);
        const press = pair.find((control) => control.phase === 'press');
        const release = pair.find((control) => control.phase === 'release');
        if (press === undefined || release === undefined) {
          continue;
        }
        const keycap = keyboardKeycapFor(gameId, code) ?? code;
        const row = table.rows.find((candidate) => candidate[0] === keycap);
        expect(row).toBeDefined();
        const actions = row?.[1] ?? '';
        expect(actions).toContain(press.action);
        expect(actions).toContain(release.action);
        expect(actions).toContain('按下');
        expect(actions).toContain('松开');
      }
    }
  });
});

describe('playbook game gamepad hints', () => {
  it('includes every non-empty shared gamepad hint in its chapter', () => {
    for (const gameId of GAME_IDS) {
      const hint = gamepadHintFor(gameId);
      expect(hint).not.toBeNull();
      expect(hint?.trim().length ?? 0).toBeGreaterThan(0);
      const chapter = chapterFor(gameId);
      expect(chapterText(chapter)).toContain(hint ?? '');
      expect(chapterHtml(HTML, `game-${gameId}`)).toContain(
        escapePlaybookHtml(hint ?? ''),
      );
    }
  });
});

describe('playbook game difficulty sections', () => {
  it('shows all three shared difficulty labels for the four tiered games', () => {
    for (const gameId of TIERED_GAME_IDS) {
      const chapter = chapterFor(gameId);
      const text = chapterText(chapter);
      const table = tableByCaption(chapter, '三档难度差异');
      expect(table.columns).toEqual(['档位', '差异']);
      expect(table.rows.map((row) => row[0])).toEqual(
        DIFFICULTY_TIERS.map((tier) => DIFFICULTY_LABELS[tier]),
      );
      for (const tier of DIFFICULTY_TIERS) {
        expect(text).toContain(DIFFICULTY_LABELS[tier]);
        expect(chapterHtml(HTML, `game-${gameId}`)).toContain(
          DIFFICULTY_LABELS[tier],
        );
      }
    }
  });

  it('writes minesweeper presets from the shared difficulty module and custom bounds', () => {
    const chapter = chapterFor('minesweeper');
    const text = chapterText(chapter);
    const table = tableByCaption(chapter, '难度预设与自定义');
    expect(table.columns).toEqual(['难度', '棋盘', '雷数']);
    expect(table.rows.slice(0, DIFFICULTY_PRESETS.length)).toEqual(
      DIFFICULTY_PRESETS.map((preset) => [
        preset.label,
        `${preset.rows} × ${preset.cols}`,
        `${preset.mines}`,
      ]),
    );
    expect(table.rows).toHaveLength(DIFFICULTY_PRESETS.length + 1);
    const customRow = table.rows[DIFFICULTY_PRESETS.length];
    expect(customRow?.[0]).toBe('自定义');
    expect(customRow?.[1]).toBe(
      `${MIN_ROWS}–${MAX_ROWS} 行 × ${MIN_COLS}–${MAX_COLS} 列`,
    );
    expect(customRow?.[2]).toContain('1 ≤ 雷数 < 行 × 列');
    expect(customRow?.[2]).toContain('首点安全区');
    expect(text).toContain('自定义配置恰好等于某档预设');
    expect(text).toContain('不改动当前棋局与计时');
  });

  it('writes zhen-sha standard openings and the duel flow from source constants', () => {
    const chapter = chapterFor('zhen-sha');
    const text = chapterText(chapter);
    const table = tableByCaption(chapter, '标准开局与对局流程');
    expect(table.columns).toEqual(['项目', '规则']);
    const rows = new Map(table.rows.map((row) => [row[0], row[1]]));
    expect(rows.get('标准开局')).toContain(
      `${TUTORIAL_FIRST_TELEGRAPH_TICKS} tick`,
    );
    expect(rows.get('标准开局')).toContain(`${FIRST_TELEGRAPH_TICKS} tick`);
    expect(rows.get('标准开局')).toContain(
      GHOST_STANDARD_FIRST_TELEGRAPH_TICKS.join(' / '),
    );
    expect(rows.get('破防与终结')).toContain(
      `累计 ${MOMENTUM_FOR_BREAK} 次完美格挡`,
    );
    expect(rows.get('计分')).toContain(`+${SCORE_PERFECT}`);
    expect(rows.get('计分')).toContain(`+${SCORE_NORMAL}`);
    expect(rows.get('计分')).toContain(`+${SCORE_FINISHER}`);
    expect(rows.get('失败')).toContain(`击中 ${MAX_HITS} 次`);
    expect(text).toContain('格挡');
    expect(text).toContain('蓄势');
    expect(text).toContain('棍击');
    expect(text).toContain('破防');
  });
});

describe('playbook game touch and unique modes', () => {
  it('gives every game a touch entry with blocks', () => {
    for (const gameId of GAME_IDS) {
      const chapter = chapterFor(gameId);
      const entry = entryFor(chapter, 'touch');
      expect(entry.title).toBe('触屏操作');
      expect(entry.blocks.length).toBeGreaterThan(0);
      expect(entryText(entry).trim().length).toBeGreaterThan(0);
    }
  });

  it('covers both same-screen games and their split controls', () => {
    for (const gameId of ['snake', 'tetris'] as const) {
      const chapter = chapterFor(gameId);
      const entry = entryFor(chapter, 'extras');
      expect(entry.title).toBe('双人同屏');
      const text = entryText(entry);
      expect(text).toContain('玩家 1');
      expect(text).toContain('玩家 2');
      expect(text).toContain('平局');
      expect(text).toContain('仅桌面');
    }
    expect(entryText(entryFor(chapterFor('snake'), 'extras'))).toContain(
      '共享棋盘',
    );
    expect(entryText(entryFor(chapterFor('tetris'), 'extras'))).toContain(
      '垃圾行',
    );
  });

  it('links the minesweeper online entry and series rules', () => {
    const chapter = chapterFor('minesweeper');
    const entry = entryFor(chapter, 'extras');
    expect(entry.title).toBe('联机扫雷');
    const text = entryText(entry);
    expect(text).toContain('三局两胜');
    expect(text).toContain('两个座位');
    expect(text).toContain('#/online/minesweeper?room=<roomId>');
    expect(linksInChapter(chapter)).toContainEqual({
      href: '#/online/minesweeper',
      label: '联机扫雷入口（#/online/minesweeper）',
    });
    expect(chapterHtml(HTML, 'game-minesweeper')).toContain(
      '<a href="/#/online/minesweeper">',
    );
  });

  it('covers the zhen-sha ghost mode and links its system chapter', () => {
    const chapter = chapterFor('zhen-sha');
    const entry = entryFor(chapter, 'extras');
    expect(entry.title).toBe('幽灵同场');
    const text = entryText(entry);
    expect(text).toContain('#/games/zhen-sha?ghost=<code>');
    expect(text).toContain('回放只比较');
    expect(text).toContain('本机浏览器');
    expect(entryText(entry)).toContain(
      GHOST_STANDARD_FIRST_TELEGRAPH_TICKS.join(' / '),
    );
    expect(linksInChapter(chapter)).toContainEqual({
      href: '#system-ghosts',
      label: '幽灵（系统章节）',
    });
  });
});

describe('playbook game chapters avoid unimplemented promises', () => {
  it('never mentions unimplemented account, leaderboard or cloud features', () => {
    const serialised = JSON.stringify(PLAYBOOK_GAMES_CONTENT);
    const gameChaptersHtml = GAME_IDS.map((gameId) =>
      chapterHtml(HTML, `game-${gameId}`),
    ).join('\n');
    for (const phrase of FORBIDDEN_PROMISES) {
      expect(serialised).not.toContain(phrase);
      expect(gameChaptersHtml).not.toContain(phrase);
    }
  });
});
