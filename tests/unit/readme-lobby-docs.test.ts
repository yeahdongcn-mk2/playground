import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  aboutHref,
  achievementsHref,
  dailyHref,
  ghostsHref,
  recordsHref,
} from '../../src/app/router';

/**
 * Guard the README's「大厅」section (Issue #1143 / work0-t1).
 *
 * The lobby is the product's first screen, so its structure must be documented
 * in one place: the「街机厅开场」opening and its single primary CTA, the four
 * secondary entries and the routes they build, the `#/about` entry, the
 * featured card plus the six game cards, and the conditional「本机幽灵」block.
 * The canonical hrefs are imported from `src/app/router.ts` instead of being
 * restated, so moving a route without updating the README fails here.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

const LOBBY_HEADING = '## 大厅';
const OVERVIEW_HEADING = '## 游戏与框架总览';
const FIRST_GAMEPLAY_HEADING = '## 贪食蛇玩法';

/** The text of the「大厅」section, up to the next level-2 heading. */
function lobbySection(): string {
  const start = README.indexOf(LOBBY_HEADING);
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

describe('README lobby documentation', () => {
  it('places the 大厅 section after 游戏与框架总览 and before the gameplay sections', () => {
    const overview = README.indexOf(OVERVIEW_HEADING);
    const lobby = README.indexOf(LOBBY_HEADING);
    const firstGameplay = README.indexOf(FIRST_GAMEPLAY_HEADING);

    expect(overview, `README 缺少「${OVERVIEW_HEADING}」小节`).toBeGreaterThan(-1);
    expect(lobby, `README 缺少「${LOBBY_HEADING}」小节`).toBeGreaterThan(-1);
    expect(firstGameplay, `README 缺少「${FIRST_GAMEPLAY_HEADING}」小节`).toBeGreaterThan(
      -1,
    );
    expect(lobby, '「## 大厅」应位于「## 游戏与框架总览」之后').toBeGreaterThan(overview);
    expect(lobby, '「## 大厅」应位于游戏玩法小节之前').toBeLessThan(firstGameplay);
  });

  it('documents the opening screen, the single primary CTA and the 320x640 position', () => {
    const section = lobbySection();

    for (const [marker, label] of [
      ['街机厅开场', '「街机厅开场」首屏文案'],
      ['开始《镇煞》', '唯一主 CTA「开始《镇煞》」'],
      ['唯一主 CTA', '唯一主 CTA 的事实'],
      ['首屏', '首屏位置'],
      ['320×640', '320×640 视口'],
      ['scrollY = 0', '首屏未滚动的断言位置'],
      ['game-card--feature', '镇煞 featured 卡'],
      ['六张游戏卡', '游戏大厅的六张游戏卡'],
    ] as const) {
      expectLobbyMarker(section, marker, label);
    }
  });

  it('documents all four secondary entries with their canonical routes', () => {
    const section = lobbySection();
    const entries = [
      ['今日一局', dailyHref(), 'enter-daily'],
      ['战绩册', recordsHref(), 'enter-records'],
      ['成就墙', achievementsHref(), 'enter-achievements'],
      ['幽灵墙', ghostsHref(), 'enter-ghosts'],
    ] as const;

    for (const [label, href, testId] of entries) {
      expectLobbyMarker(section, label, `${label}入口文案`);
      expectLobbyMarker(section, href, `${label}路由 ${href}`);
      expectLobbyMarker(section, `data-testid="${testId}"`, `${label}的 ${testId} 钩子`);
    }

    for (const [marker, label] of [
      ['已打', '「已打」今日状态'],
      ['未打', '「未打」今日状态'],
      ['战绩 N 条', '战绩条数进度'],
      ['成就 X/18', '成就解锁进度'],
      ['Issue #1134', '幽灵墙入口的来源 Issue'],
    ] as const) {
      expectLobbyMarker(section, marker, label);
    }
  });

  it('documents the 这个街机厅是怎么造的 entry and the public #/about route', () => {
    const section = lobbySection();

    expectLobbyMarker(section, '这个街机厅是怎么造的', '关于页入口文案');
    expectLobbyMarker(section, aboutHref(), `公开路由 ${aboutHref()}`);
    expectLobbyMarker(section, 'data-testid="enter-about"', '关于页入口钩子');
  });

  it('documents the conditional 本机幽灵 block and its replay entry', () => {
    const section = lobbySection();

    for (const [marker, label] of [
      ['本机幽灵', '「本机幽灵」区块'],
      ['playground:v1:ghost.history', '幽灵账本存储键'],
      ['hub-ghost', 'hub-ghost 区块钩子'],
      ['hub-ghost-replay', '本机幽灵回放入口'],
      ['?ghost=', '幽灵回放深链'],
      ['账本非空', '账本非空才渲染的条件'],
      ['整块不渲染', '空账本不渲染的说明'],
    ] as const) {
      expectLobbyMarker(section, marker, label);
    }
  });

  it('names the existing desktop Chromium, Pixel 7 and mobile-webkit coverage', () => {
    const section = lobbySection();

    for (const [marker, label] of [
      ['桌面 Chromium', '桌面 Chromium 项目'],
      ['Pixel 7', 'Pixel 7 手机项目'],
      ['mobile-webkit', 'mobile-webkit 项目'],
      ['framework', 'framework 用例'],
      ['about', 'about 用例'],
      ['hub-today', 'hub-today 用例'],
      ['ghosts', 'ghosts 用例'],
      ['不新增也不复制 e2e 用例', '不新增 / 不复制 e2e 用例的说明'],
    ] as const) {
      expectLobbyMarker(section, marker, label);
    }
  });
});
