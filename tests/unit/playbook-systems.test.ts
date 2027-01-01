import { describe, expect, it } from 'vitest';
import { composePlaybookContent } from '../../scripts/generate-playbook';
import { PLAYBOOK_GAMES_CONTENT } from '../../scripts/playbook/content/games';
import { PLAYBOOK_SYSTEM_CONTENT } from '../../scripts/playbook/content/system';
import { escapePlaybookHtml, renderPlaybookPage } from '../../scripts/playbook/render';
import { achievementUnitLabel } from '../../src/share/achievement-copy';
import { achievementUnit } from '../../src/share/achievement-feedback';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_TOTAL,
} from '../../src/share/achievements';

/**
 * Content tests for the filled system chapters (#2166 t1).
 *
 * The generated playbook page must describe the current product facts:
 * local `playground:v1:` storage, records/best scores, daily records, the 18
 * catalogue achievements in order, ghosts, save export/import, settings and
 * clear-local-data boundaries, plus the PWA offline/update semantics. Routes
 * and cross-chapter links are ordinary anchors, and the page promises none of
 * the unimplemented capabilities.
 */

const SYSTEM_CHAPTER_IDS = [
  'system-daily',
  'system-records',
  'system-achievements',
  'system-ghosts',
  'system-save',
  'system-settings',
  'system-offline',
] as const;

const GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

const REQUIRED_ROUTES = [
  '#/daily',
  '#/records',
  '#/achievements',
  '#/ghosts',
  '#/settings',
  '#/about',
] as const;

const SYSTEM_CONTENT = composePlaybookContent(
  PLAYBOOK_GAMES_CONTENT,
  PLAYBOOK_SYSTEM_CONTENT,
);

const HTML = renderPlaybookPage({ content: SYSTEM_CONTENT, basePath: '/' });

/** Raw `href` attribute values in document order. */
function extractHrefs(html: string): string[] {
  return [...html.matchAll(/\shref="([^"]*)"/g)].map((match) => match[1] ?? '');
}

/** One chapter's rendered HTML, from its opening section to the next one. */
function extractChapterHtml(html: string, chapterId: string): string {
  const marker = `<section class="playbook-chapter" id="${chapterId}">`;
  const start = html.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = html.indexOf(
    '<section class="playbook-chapter"',
    start + marker.length,
  );
  return html.slice(start, next === -1 ? undefined : next);
}

describe('playbook system chapter anchors and links', () => {
  it('renders all seven system chapter anchors', () => {
    for (const id of SYSTEM_CHAPTER_IDS) {
      expect(HTML).toContain(`<section class="playbook-chapter" id="${id}">`);
    }
  });

  it('links the required routes and game routes as ordinary anchors under the root base', () => {
    const hrefs = extractHrefs(HTML);
    for (const route of REQUIRED_ROUTES) {
      expect(hrefs).toContain(`/${route}`);
      expect(HTML).toContain(`<a href="/${route}">`);
    }
    for (const gameId of GAME_IDS) {
      expect(hrefs).toContain(`/#/games/${gameId}`);
      expect(hrefs).toContain(`#game-${gameId}`);
    }
    expect(HTML).not.toContain('<button');
  });

  it('links every system chapter to another system chapter and to a game chapter or route', () => {
    for (const chapterId of SYSTEM_CHAPTER_IDS) {
      const chapterHtml = extractChapterHtml(HTML, chapterId);
      const hrefs = extractHrefs(chapterHtml);
      const otherChapterAnchors = SYSTEM_CHAPTER_IDS.filter(
        (id) => id !== chapterId,
      ).map((id) => `#${id}`);
      expect(hrefs.some((href) => otherChapterAnchors.includes(href))).toBe(
        true,
      );
      expect(
        hrefs.some(
          (href) => href.startsWith('#game-') || href.startsWith('/#/games/'),
        ),
      ).toBe(true);
    }
  });
});

describe('playbook achievements chapter', () => {
  const achievementsChapter = extractChapterHtml(
    HTML,
    'system-achievements',
  );

  it('lists all 18 catalogue badges in order with title, condition and target', () => {
    expect(ACHIEVEMENT_TOTAL).toBe(18);
    expect(ACHIEVEMENT_CATALOG).toHaveLength(18);
    expect(achievementsChapter).toContain('18 枚徽章');
    expect(achievementsChapter).toContain('X / 18');

    // Titles and conditions appear in the exact catalogue order.
    let cursor = 0;
    for (const definition of ACHIEVEMENT_CATALOG) {
      const title = escapePlaybookHtml(definition.title);
      const condition = escapePlaybookHtml(definition.condition);
      const titleAt = achievementsChapter.indexOf(title, cursor);
      expect(titleAt).toBeGreaterThanOrEqual(0);
      const conditionAt = achievementsChapter.indexOf(
        condition,
        titleAt + title.length,
      );
      expect(conditionAt).toBeGreaterThanOrEqual(0);
      cursor = conditionAt + condition.length;
    }

    const rows = [
      ...achievementsChapter.matchAll(
        /<tr><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g,
      ),
    ].map((match): [string, string, string] => [
      match[1] ?? '',
      match[2] ?? '',
      match[3] ?? '',
    ]);

    expect(rows).toHaveLength(ACHIEVEMENT_CATALOG.length);
    ACHIEVEMENT_CATALOG.forEach((definition, index) => {
      const row = rows[index];
      expect(row?.[0]).toBe(escapePlaybookHtml(definition.title));
      expect(row?.[1]).toBe(escapePlaybookHtml(definition.condition));
      expect(row?.[2]).toBe(
        `${definition.target} ${achievementUnitLabel(achievementUnit(definition))}`,
      );
    });
  });

  it('states that achievement progress is independent from report history', () => {
    expect(achievementsChapter).toContain('playground:v1:achievement.progress');
    expect(achievementsChapter).toContain('清空战绩只删 report.history');
    expect(achievementsChapter).toContain('achievement.progress');
  });

  it('describes save import as whole-file restore, not monotonic progress', () => {
    expect(achievementsChapter).toContain(
      '导入按存档里的 achievement.progress 整份还原，不与当前进度合并或取大',
    );
    expect(achievementsChapter).toContain('重复导入同一份存档是幂等的');
    expect(achievementsChapter).toContain(
      '导入较旧的存档会把进度还原为存档里的值，可能低于当前计数',
    );
    expect(achievementsChapter).not.toContain(
      '重复导入同一份存档都不会让计数回退',
    );
  });
});

describe('playbook system facts', () => {
  it('covers the documented records, best-score and daily facts', () => {
    expect(HTML).toContain('最多保留 30 条');
    expect(HTML).toContain('按内容去重');
    expect(HTML).toContain('清空战绩只删 report.history');
    expect(HTML).toContain('playground:v1:report.history');
    expect(HTML).toContain('四款难度游戏');
    expect(HTML).toContain('三档');
    expect(HTML).toContain('共 12 个值');
    expect(HTML).toContain(
      'playground:v1:&lt;gameId&gt;.best.&lt;difficulty&gt;',
    );

    expect(HTML).toContain('playground:v1:daily.history');
    expect(HTML).toContain('每天只记当天首条');
    expect(HTML).toContain('重放不覆盖');
    expect(HTML).toContain('连续天数');
    expect(HTML).toContain('漏掉一天');
  });

  it('covers the documented ghost limits and save boundaries', () => {
    expect(HTML).toContain('playground:v1:ghost.history');
    expect(HTML).toContain('最多 20 条');
    expect(HTML).toContain('32768');
    expect(HTML).toContain('至少保留最新一条');

    expect(HTML).toContain('损坏的整份 payload');
    expect(HTML).toContain('读取时自愈为空账本并清掉该键');
    expect(HTML).toContain('超出 32768 B 字节预算的 payload');
    expect(HTML).toContain('读取时不会清空账本或删键');
    expect(HTML).toContain('从最旧条目开始淘汰、至少保留最新一条');
    expect(HTML).toContain('把裁剪后的 payload 写回');
    expect(HTML).not.toContain('损坏或超限的整份 payload');

    expect(HTML).toContain('playground:v1: 命名空间下的全部键');
    expect(HTML).toContain('导入只做整份还原');
    expect(HTML).toContain('不碰其它命名空间');
  });

  it('covers the settings defaults, text-scale controls, clear-local-data boundary and PWA semantics', () => {
    expect(HTML).toContain('四项设置');
    expect(HTML).toContain('playground:v1:settings.volume');
    expect(HTML).toContain('playground:v1:settings.motion');
    expect(HTML).toContain('playground:v1:settings.sound');
    expect(HTML).toContain('playground:v1:settings.textScale');
    expect(HTML).toContain('音量 100');
    expect(HTML).toContain('动画跟随系统');
    expect(HTML).toContain('音效开');
    expect(HTML).toContain('正文大小标准');
    expect(HTML).toContain('normal / large / xlarge');
    expect(HTML).toContain('16 / 20 / 24 px');
    expect(HTML).toContain('data-text-scale');
    expect(HTML).toContain('主题 / 键位自定义仍不做');
    expect(HTML).toContain('即时生效');

    // The settings page now provides a control for all four settings,
    // including the 正文大小 tiers, and selecting a tier updates the stored
    // key, the root attribute and the root font size.
    expect(HTML).toContain('设置页为音量、动画、音效与正文大小四项都提供控件');
    expect(HTML).toContain('其中正文大小以标准 / 大 / 特大三档选项切换');
    expect(HTML).toContain('在设置页选择正文大小的标准 / 大 / 特大即时写入');
    expect(HTML).toContain('playground:v1:settings.textScale');
    expect(HTML).toContain('html[data-text-scale]');
    expect(HTML).toContain('16 / 20 / 24 px 根字号');
    expect(HTML).toContain('改动即时生效并在刷新后保持');

    // Typography adaptation is still a follow-up; the playbook must not
    // claim it is done or resurrect the pre-#2420 "no control" description.
    expect(HTML).toContain('页面与六款游戏的大字号排版适配尚未完成');
    expect(HTML).toContain('后续单（#2398 / #2399 方向）');
    for (const stale of [
      '设置页当前提供音量、动画与音效控件',
      '正文大小档位由共享契约、根属性与根字号生效',
      '正文大小当前未在设置页提供控件',
      '尚未提供正文大小控件',
      '未在设置页提供控件',
      '页面与游戏排版适配由后续单负责',
      '排版适配已完成',
      '已适配',
    ]) {
      expect(HTML).not.toContain(stale);
    }

    expect(HTML).toContain('二次确认');
    expect(HTML).toContain('只删 playground:v1:');
    expect(HTML).toContain('不清 Service Worker / Cache Storage');
    expect(HTML).toContain('不删其它命名空间');

    expect(HTML).toContain('PWA 离线预缓存');
    expect(HTML).toContain('受控换班更新提示');
    expect(HTML).toContain('刷新升级');
    expect(HTML).toContain('skipWaiting');
  });
});

describe('playbook generated page constraints', () => {
  it('has no script, external URL or network API wording', () => {
    expect(HTML).not.toMatch(/<script/i);
    expect(HTML).not.toMatch(/https?:\/\//i);
    expect(HTML).not.toMatch(/\bfetch\b/i);
    expect(HTML).not.toMatch(/XMLHttpRequest/);
  });

  it('does not promise unimplemented capabilities', () => {
    for (const forbidden of [
      '账号',
      '云同步',
      '在线排行榜',
      '推送',
      '字号自定义',
      '主题自定义',
      '键位自定义已支持',
    ]) {
      expect(HTML).not.toContain(forbidden);
    }
    expect(HTML).toContain('主题 / 键位自定义仍不做');
  });
});
