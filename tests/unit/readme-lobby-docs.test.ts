import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  aboutHref,
  achievementsHref,
  dailyHref,
  gameHref,
  ghostsHref,
  recordsHref,
} from '../../src/app/router';
import { ACHIEVEMENT_TOTAL } from '../../src/share/achievements';

/**
 * Guard the README's「大厅」section (Issue #1143 / work0-t1).
 *
 * The lobby is the product's first screen, so its structure must be documented
 * in one place: the「街机厅开场」opening and its single primary CTA, the four
 * secondary entries and the routes they build, the `#/about` entry, the
 * featured card plus the six game cards, and the conditional「本机幽灵」block.
 * The canonical hrefs and the achievement total are imported from the
 * implementation instead of being restated, so moving a route or changing the
 * badge count without updating the README fails here. Each entry is checked on
 * its own bullet line so deleting that line cannot be masked by the same words
 * appearing elsewhere in the section.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

const LOBBY_HEADING = '## 大厅';
const OVERVIEW_HEADING = '## 游戏与框架总览';
const FIRST_GAMEPLAY_HEADING = '## 贪食蛇玩法';

/** The index of one heading line, or -1 when it is missing. */
function headingIndex(heading: string): number {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = README.match(new RegExp(`^${escaped}$`, 'm'));
  return match?.index ?? -1;
}

/** The text of the「大厅」section, up to the next level-2 heading. */
function lobbySection(): string {
  const start = headingIndex(LOBBY_HEADING);
  if (start < 0) {
    throw new Error(`README.md 缺少「${LOBBY_HEADING}」小节`);
  }
  const end = README.indexOf('\n## ', start + LOBBY_HEADING.length);
  return README.slice(start, end === -1 ? undefined : end);
}

/** Assert one required phrase, naming the missing item in the failure message. */
function expectLobbyMarker(section: string, marker: string, label: string): void {
  expect(
    section,
    `README「大厅」小节缺少${label}（期望包含「${marker}」）`,
  ).toContain(marker);
}

/** The one section line that contains a marker, named in the failure message. */
function sectionLine(section: string, marker: string): string {
  const line = section.split('\n').find((candidate) => candidate.includes(marker));
  if (line === undefined) {
    throw new Error(`README「大厅」小节缺少包含「${marker}」的行`);
  }
  return line;
}

describe('README lobby documentation', () => {
  it('places the 大厅 heading after 游戏与框架总览 and before the gameplay sections', () => {
    const overview = headingIndex(OVERVIEW_HEADING);
    const lobby = headingIndex(LOBBY_HEADING);
    const firstGameplay = headingIndex(FIRST_GAMEPLAY_HEADING);

    expect(overview, `README 缺少「${OVERVIEW_HEADING}」小节`).toBeGreaterThan(-1);
    expect(lobby, `README 缺少「${LOBBY_HEADING}」小节`).toBeGreaterThan(-1);
    expect(firstGameplay, `README 缺少「${FIRST_GAMEPLAY_HEADING}」小节`).toBeGreaterThan(
      -1,
    );
    expect(lobby, '「## 大厅」应位于「## 游戏与框架总览」之后').toBeGreaterThan(overview);
    expect(lobby, '「## 大厅」应位于游戏玩法小节之前').toBeLessThan(firstGameplay);
  });

  it('documents the opening screen, the single primary CTA and the card grid', () => {
    const section = lobbySection();

    for (const [marker, label] of [
      ['`#/` 是街机厅大厅', '`#/` 大厅路由'],
      ['街机厅开场', '「街机厅开场」首屏文案'],
      ['开始《镇煞》', '唯一主 CTA「开始《镇煞》」'],
      ['唯一主 CTA', '唯一主 CTA 的事实'],
      ['data-testid="enter-zhen-sha"', '主 CTA 的 enter-zhen-sha 钩子'],
      [gameHref('zhen-sha'), '主 CTA 指向的镇煞游戏路由'],
      ['首屏', '首屏位置'],
      ['320×640', '320×640 视口'],
      ['scrollY = 0', '首屏未滚动的断言位置'],
      ['1440×1000', '桌面 1440×1000 视口'],
      ['game-card--feature', '镇煞 featured 卡'],
      ['六张游戏卡', '游戏大厅的六张游戏卡'],
      ['#/games/<id>', '游戏卡到游戏路由的写法'],
    ] as const) {
      expectLobbyMarker(section, marker, label);
    }

    for (const title of ['贪食蛇', '俄罗斯方块', '2048', '打砖块', '扫雷', '空白画布']) {
      expectLobbyMarker(section, title, `${title}游戏卡`);
    }
  });

  it('checks each secondary entry on its own line with the canonical route', () => {
    const section = lobbySection();
    const entries = [
      {
        label: '今日一局',
        href: dailyHref(),
        testId: 'enter-daily',
        copy: ['今日一局 · 未打', '今日一局 · 已打'],
      },
      {
        label: '战绩册',
        href: recordsHref(),
        testId: 'enter-records',
        copy: ['战绩册 · N 条'],
      },
      {
        label: '成就墙',
        href: achievementsHref(),
        testId: 'enter-achievements',
        copy: [`成就墙 · X/${ACHIEVEMENT_TOTAL}`],
      },
      {
        label: '幽灵墙',
        href: ghostsHref(),
        testId: 'enter-ghosts',
        copy: ['Issue #1134', '空账本也会渲染'],
      },
    ] as const;

    for (const entry of entries) {
      const line = sectionLine(section, `data-testid="${entry.testId}"`);
      expect(line, `「${entry.label}」条目缺少入口文案`).toContain(entry.label);
      expect(line, `「${entry.label}」条目缺少路由 ${entry.href}`).toContain(entry.href);
      for (const marker of entry.copy) {
        expect(line, `「${entry.label}」条目缺少「${marker}」`).toContain(marker);
      }
    }
  });

  it('checks the 这个街机厅是怎么造的 entry on its own line with #/about', () => {
    const line = sectionLine(lobbySection(), 'data-testid="enter-about"');

    expect(line, '关于页入口缺少文案「这个街机厅是怎么造的」').toContain(
      '这个街机厅是怎么造的',
    );
    expect(line, `关于页入口缺少公开路由 ${aboutHref()}`).toContain(aboutHref());
    expect(line, '关于页入口句子缺少返回大厅的 `#/` 路由').toContain('#/');
    expect(line, '关于页入口句子缺少游戏大厅 `#games` 区块').toContain('#games');
  });

  it('documents the conditional 本机幽灵 block on its own line', () => {
    const section = lobbySection();
    const line = sectionLine(section, 'data-testid="hub-ghost"');

    for (const [marker, label] of [
      ['本机幽灵', '「本机幽灵」区块'],
      ['hub-ghost-replay', '本机幽灵回放入口'],
      ['ghostReplayHref', '幽灵回放的编码函数'],
      ['账本非空', '账本非空才渲染的条件'],
      ['整块不渲染', '空账本不渲染的说明'],
      ['幽灵同场', '指向「幽灵同场」小节的交叉引用'],
    ] as const) {
      expect(line, `「本机幽灵」段落缺少${label}（期望包含「${marker}」）`).toContain(marker);
    }
  });

  it('names each existing desktop Chromium, Pixel 7 and mobile-webkit spec', () => {
    const section = lobbySection();
    const specs = [
      'tests/e2e/framework.spec.ts',
      'tests/e2e/about.spec.ts',
      'tests/e2e/hub-today.spec.ts',
      'tests/e2e/ghosts.spec.ts',
      'tests/e2e/framework.mobile.spec.ts',
      'tests/e2e/about.mobile.spec.ts',
      'tests/e2e/hub-today.mobile.spec.ts',
      'tests/e2e/ghosts.mobile.spec.ts',
      'tests/e2e/framework.mobile.webkit.spec.ts',
      'tests/e2e/about.mobile.webkit.spec.ts',
      'tests/e2e/hub-today.mobile.webkit.spec.ts',
      'tests/e2e/ghosts.mobile.webkit.spec.ts',
    ];

    for (const spec of specs) {
      expectLobbyMarker(section, spec, `既有 e2e 用例 ${spec}`);
    }

    for (const [marker, label] of [
      ['桌面 Chromium', '桌面 Chromium 项目'],
      ['Pixel 7', 'Pixel 7 手机项目'],
      ['mobile-webkit', 'mobile-webkit 项目'],
      ['defineAboutCases', 'about 共享用例'],
      ['defineHubTodayCases', 'hub-today 共享用例'],
      ['defineGhostsCases', 'ghosts 共享用例'],
      ['defineHubGhostEntryCases', '大厅幽灵入口共享用例'],
      ['defineFrameworkMobileCases', 'framework 手机共享用例'],
      ['不新增也不复制 e2e 用例', '不新增 / 不复制 e2e 用例的说明'],
    ] as const) {
      expectLobbyMarker(section, marker, label);
    }
  });
});
