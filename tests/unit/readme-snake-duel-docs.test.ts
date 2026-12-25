import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DUEL_KEY_BINDINGS } from '../../src/games/snake/duel-view-contract';
import { DEFAULT_SNAKE_CONFIG } from '../../src/games/snake/engine';

/**
 * Structural guard for the README two-player Snake duel documentation
 * (Issue #1695 / t1).
 *
 * `## 贪食蛇玩法` owns the user-facing `### 双人同屏` subsection, and
 * `## 已知限制` owns the mobile / narrow-screen entry limit plus the rule that
 * a duel never enters records or achievements. Every required fact is pinned
 * to its own section (not the whole README), and the mutation tests prove that
 * deleting, moving or weakening any required fact makes the guard fail.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const SNAKE_DESIGN_PATH = join(ROOT, 'docs', 'snake-design.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const SNAKE_HEADING = '## 贪食蛇玩法';
const DUEL_HEADING = '### 双人同屏';
const LIMITS_HEADING = '## 已知限制';
const DESIGN_DUEL_HEADING = '## 双人同屏';

const DUEL_MISSING_PREFIX = 'README.md「双人同屏」小节缺少必需事实';
const LIMITS_MISSING_PREFIX = 'README.md「已知限制」小节缺少必需事实';

interface DocFact {
  readonly label: string;
  readonly fragments: readonly string[];
}

/** Facts that must stay inside the `### 双人同屏` subsection body. */
const DUEL_FACTS: readonly DocFact[] = [
  {
    label: '20 × 20 共享棋盘',
    fragments: ['20 × 20 共享棋盘'],
  },
  {
    label: '玩家 1 方向键',
    fragments: ['玩家 1 使用方向键'],
  },
  {
    label: '玩家 2 WASD',
    fragments: ['玩家 2 使用 `W A S D`'],
  },
  {
    label: 'P / Esc 暂停 / 继续与 R 重开',
    fragments: ['`P` / `Esc` 暂停 / 继续，`R` 重开'],
  },
  {
    label: '撞墙 / 撞自己 / 撞对方判负',
    fragments: ['撞墙、撞自己或撞对方判负'],
  },
  {
    label: '同 tick 双亡平局',
    fragments: ['同一 tick 双方都死亡判平局'],
  },
  {
    label: '速度 150 ms 起、每吃一个果实 -6 ms 且最低 70 ms',
    fragments: [
      '初始每步 150 ms',
      '每吃一个果实减少 6 ms',
      '最低 70 ms',
    ],
  },
  {
    label: '双方共享同一颗果实',
    fragments: ['双方共享同一颗果实'],
  },
  {
    label: '桌面支持键盘与手柄两种分座',
    fragments: ['桌面支持键盘与手柄两种分座'],
  },
  {
    label: '桌面手柄一人一个手柄',
    fragments: ['桌面手柄一人一个手柄'],
  },
  {
    label: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    fragments: ['手柄 0 = 玩家 1、手柄 1 = 玩家 2'],
  },
  {
    label: '只有一把手柄时玩家 2 仍可用键盘',
    fragments: ['只有一把手柄时玩家 2 仍可用键盘'],
  },
  {
    label: '手柄方向键 / 左摇杆转向',
    fragments: ['方向键 / 左摇杆转向'],
  },
  {
    label: '手柄 Start 暂停 / 继续与 Y 重新开始',
    fragments: ['Start 暂停 / 继续，Y 重新开始'],
  },
  {
    label: '双人局 A 不绑定',
    fragments: ['A 不绑定'],
  },
  {
    label: '手机 / 窄屏不显示双人入口',
    fragments: ['手机 / 窄屏不显示双人入口'],
  },
  {
    label: '不支持触屏、联机或观战',
    fragments: ['也不支持触屏、联机或观战'],
  },
  {
    label: '不写单人续玩 / 最高分 / 难度偏好 / 战绩 / 成就 / 每日 / 挑战',
    fragments: [
      '双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日与挑战记录',
    ],
  },
  {
    label: '不联网',
    fragments: ['全程不联网'],
  },
  {
    label: '链接 docs/framework.md 的双人同屏共享约定',
    fragments: ['[docs/framework.md](docs/framework.md) 的「双人同屏共享约定」小节'],
  },
  {
    label: '链接 docs/snake-design.md 的「双人同屏」',
    fragments: ['[docs/snake-design.md](docs/snake-design.md) 的「双人同屏」小节'],
  },
];

/** Facts that must stay inside the `## 已知限制` section body. */
const LIMIT_FACTS: readonly DocFact[] = [
  {
    label: '手机 / 窄屏没有双人入口',
    fragments: ['手机 / 窄屏没有双人入口'],
  },
  {
    label: '双人局不进记录与成就',
    fragments: ['双人局不进记录与成就'],
  },
  {
    label: '桌面支持键盘与手柄两种分座',
    fragments: ['桌面支持键盘与手柄两种分座'],
  },
  {
    label: '手柄一人一个手柄',
    fragments: ['手柄一人一个手柄'],
  },
  {
    label: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    fragments: ['手柄 0 = 玩家 1、手柄 1 = 玩家 2'],
  },
  {
    label: '只有一把手柄时玩家 2 仍可用键盘',
    fragments: ['只有一把手柄时玩家 2 仍可用键盘'],
  },
  {
    label: '双人局不写入单人续玩 / 最高分 / 难度偏好 / 每日 / 挑战',
    fragments: ['也不写入单人续玩、最高分、难度偏好、每日与挑战数据'],
  },
];

/** Weakened statements that silently drop a required fact if not guarded. */
const WEAKENING_CASES: readonly {
  readonly section: string;
  readonly prefix: string;
  readonly label: string;
  readonly from: string;
  readonly to: string;
}[] = [
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把共享棋盘弱化为独立棋盘',
    from: '20 × 20 共享棋盘',
    to: '20 × 20 独立棋盘',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把玩家 1 方向键弱化为 WASD',
    from: '玩家 1 使用方向键',
    to: '玩家 1 使用 WASD',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把玩家 2 WASD 弱化为方向键',
    from: '玩家 2 使用 `W A S D`',
    to: '玩家 2 使用方向键',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把 P / Esc 暂停与 R 重开弱化为开始与观战',
    from: '`P` / `Esc` 暂停 / 继续，`R` 重开',
    to: '`P` / `Esc` 开始，`R` 观战',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把撞墙 / 撞自己 / 撞对方判负弱化为不计负',
    from: '撞墙、撞自己或撞对方判负',
    to: '撞墙、撞自己或撞对方不计负',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把同 tick 双亡平局弱化为双方均获胜',
    from: '同一 tick 双方都死亡判平局',
    to: '同一 tick 双方都死亡时双方均获胜',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把初始 150 ms 弱化为 200 ms',
    from: '初始每步 150 ms',
    to: '初始每步 200 ms',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把每吃一个果实减少 6 ms 弱化为增加 6 ms',
    from: '每吃一个果实减少 6 ms',
    to: '每吃一个果实增加 6 ms',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把最低 70 ms 弱化为最低 80 ms',
    from: '最低 70 ms',
    to: '最低 80 ms',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把双方共享同一颗果实弱化为各自生成果实',
    from: '双方共享同一颗果实',
    to: '双方各自生成果实',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把桌面键盘与手柄两种分座弱化为仅支持桌面键盘',
    from: '桌面支持键盘与手柄两种分座',
    to: '仅支持桌面键盘',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把桌面手柄一人一个手柄弱化为两人共用一套键盘',
    from: '桌面手柄一人一个手柄',
    to: '仅支持两人共用一套键盘',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把手柄 0 = 玩家 1、手柄 1 = 玩家 2 弱化为对调座位',
    from: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    to: '手柄 0 = 玩家 2、手柄 1 = 玩家 1',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把只有一把手柄时玩家 2 仍可用键盘弱化为不能用键盘',
    from: '只有一把手柄时玩家 2 仍可用键盘',
    to: '只有一把手柄时玩家 2 不能使用键盘',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把手机 / 窄屏不显示双人入口弱化为显示',
    from: '手机 / 窄屏不显示双人入口',
    to: '手机 / 窄屏也显示双人入口',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把不支持触屏 / 联机 / 观战弱化为支持',
    from: '也不支持触屏、联机或观战',
    to: '支持触屏、联机与观战',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把双人局不写入本地记录弱化为写入',
    from:
      '双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日与挑战记录',
    to: '双人局写入单人续玩、最高分、难度偏好、战绩、成就、每日与挑战记录',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把全程不联网弱化为结算时联网',
    from: '全程不联网',
    to: '结算时联网上传结果',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把 docs/framework.md 双人同屏共享约定链接弱化为键盘与读屏契约',
    from: '[docs/framework.md](docs/framework.md) 的「双人同屏共享约定」小节',
    to: '[docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把 docs/snake-design.md 双人同屏链接弱化为已知限制',
    from: '[docs/snake-design.md](docs/snake-design.md) 的「双人同屏」小节',
    to: '[docs/snake-design.md](docs/snake-design.md) 的「已知限制」小节',
  },
  {
    section: LIMITS_HEADING,
    prefix: LIMITS_MISSING_PREFIX,
    label: '把手机 / 窄屏没有双人入口弱化为也有入口',
    from: '手机 / 窄屏没有双人入口',
    to: '手机 / 窄屏也有双人入口',
  },
  {
    section: LIMITS_HEADING,
    prefix: LIMITS_MISSING_PREFIX,
    label: '把双人局不进记录与成就弱化为写入',
    from: '双人局不进记录与成就',
    to: '双人局写入记录与成就',
  },
  {
    section: LIMITS_HEADING,
    prefix: LIMITS_MISSING_PREFIX,
    label: '把已知限制的桌面键盘与手柄两种分座弱化为仅支持桌面键盘',
    from: '桌面支持键盘与手柄两种分座',
    to: '仅支持桌面键盘',
  },
  {
    section: LIMITS_HEADING,
    prefix: LIMITS_MISSING_PREFIX,
    label: '把已知限制的手柄一人一个手柄弱化为两人共用一套键盘',
    from: '手柄一人一个手柄',
    to: '仅支持两人共用一套键盘',
  },
  {
    section: LIMITS_HEADING,
    prefix: LIMITS_MISSING_PREFIX,
    label: '把已知限制的手柄 0/1 座位弱化为对调',
    from: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    to: '手柄 0 = 玩家 2、手柄 1 = 玩家 1',
  },
  {
    section: LIMITS_HEADING,
    prefix: LIMITS_MISSING_PREFIX,
    label: '把已知限制的单手柄玩家 2 仍可用键盘弱化为不可用',
    from: '只有一把手柄时玩家 2 仍可用键盘',
    to: '只有一把手柄时玩家 2 不能使用键盘',
  },
  {
    section: LIMITS_HEADING,
    prefix: LIMITS_MISSING_PREFIX,
    label: '把已知限制的不写入本地记录弱化为写入',
    from: '也不写入单人续玩、最高分、难度偏好、每日与挑战数据',
    to: '并写入单人续玩、最高分、难度偏好、每日与挑战数据',
  },
];

/** Heading level of one Markdown heading line, or `null` when not a heading. */
function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

interface SectionRange {
  readonly start: number;
  readonly end: number;
}

/** Lines that are exactly the given heading. */
function headingLines(text: string, heading: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() === heading);
}

/** Find one heading-delimited section range between two line bounds. */
function sectionRange(
  lines: readonly string[],
  heading: string,
  from = 0,
  to = lines.length,
): SectionRange | null {
  const start = lines.findIndex(
    (line, index) => index >= from && index < to && line.trim() === heading,
  );
  if (start === -1) {
    return null;
  }
  const level = headingLevel(heading);
  if (level === null) {
    return null;
  }
  let end = to;
  for (let index = start + 1; index < to; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return { start, end };
}

/** Body of one heading-delimited section, excluding the heading itself. */
function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/);
  const range = sectionRange(lines, heading);
  if (range === null) {
    return null;
  }
  return lines.slice(range.start + 1, range.end).join('\n').trim();
}

/** Body of a nested section, looked up only inside its parent section. */
function nestedSectionBody(
  text: string,
  parentHeading: string,
  childHeading: string,
): string | null {
  const lines = text.split(/\r?\n/);
  const parent = sectionRange(lines, parentHeading);
  if (parent === null) {
    return null;
  }
  const child = sectionRange(
    lines,
    childHeading,
    parent.start + 1,
    parent.end,
  );
  if (child === null) {
    return null;
  }
  return lines.slice(child.start + 1, child.end).join('\n').trim();
}

/** Replace one section body while keeping the heading and the rest intact. */
function replaceSectionBody(
  text: string,
  heading: string,
  replace: (body: string) => string,
): string {
  const lines = text.split(/\r?\n/);
  const range = sectionRange(lines, heading);
  if (range === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  const body = lines.slice(range.start + 1, range.end).join('\n');
  return [
    ...lines.slice(0, range.start + 1),
    ...replace(body).split('\n'),
    ...lines.slice(range.end),
  ].join('\n');
}

/** Replace a nested section body, targeting only the parent's child. */
function replaceNestedSectionBody(
  text: string,
  parentHeading: string,
  childHeading: string,
  replace: (body: string) => string,
): string {
  const lines = text.split(/\r?\n/);
  const parent = sectionRange(lines, parentHeading);
  if (parent === null) {
    throw new Error(`找不到小节：${parentHeading}`);
  }
  const child = sectionRange(
    lines,
    childHeading,
    parent.start + 1,
    parent.end,
  );
  if (child === null) {
    throw new Error(`找不到小节：${childHeading}`);
  }
  const body = lines.slice(child.start + 1, child.end).join('\n');
  return [
    ...lines.slice(0, child.start + 1),
    ...replace(body).split('\n'),
    ...lines.slice(child.end),
  ].join('\n');
}

/** Remove one nested section (heading and body) from its parent section. */
function removeNestedSection(
  text: string,
  parentHeading: string,
  childHeading: string,
): string {
  const lines = text.split(/\r?\n/);
  const parent = sectionRange(lines, parentHeading);
  if (parent === null) {
    throw new Error(`找不到小节：${parentHeading}`);
  }
  const child = sectionRange(
    lines,
    childHeading,
    parent.start + 1,
    parent.end,
  );
  if (child === null) {
    throw new Error(`找不到小节：${childHeading}`);
  }
  return [...lines.slice(0, child.start), ...lines.slice(child.end)].join('\n');
}

function missingFactsProblems(
  section: string | null,
  facts: readonly DocFact[],
  prefix: string,
): string[] {
  if (section === null) {
    return [`${prefix}：小节不存在`];
  }
  if (section.length === 0) {
    return [`${prefix}：小节正文为空`];
  }
  const problems: string[] = [];
  for (const fact of facts) {
    for (const fragment of fact.fragments) {
      if (!section.includes(fragment)) {
        problems.push(`${prefix}（${fact.label}）：${fragment}`);
      }
    }
  }
  return problems;
}

/** Collect every problem in README.md, shared by the mutation tests. */
function collectProblems(readme: string): string[] {
  const problems: string[] = [];

  if (headingLines(readme, SNAKE_HEADING).length !== 1) {
    problems.push(
      `README.md 应恰好有一个「${SNAKE_HEADING}」标题，实际 ${headingLines(readme, SNAKE_HEADING).length} 个`,
    );
  }

  const snakeBody = sectionBody(readme, SNAKE_HEADING);
  if (snakeBody === null) {
    problems.push(`README.md 缺少「${SNAKE_HEADING}」小节`);
  } else {
    // Tetris 也有一段「### 双人同屏」，因此这里只要求贪食蛇小节内恰好有一个，
    // 不再把该标题当成整篇 README 的全局唯一标题。
    const duelCount = headingLines(snakeBody, DUEL_HEADING).length;
    if (duelCount === 0) {
      problems.push(
        `README.md「${DUEL_HEADING}」必须位于「${SNAKE_HEADING}」小节内`,
      );
    } else if (duelCount > 1) {
      problems.push(
        `README.md「${SNAKE_HEADING}」小节内应恰好有一个「${DUEL_HEADING}」小节标题，实际 ${duelCount} 个`,
      );
    }
  }

  problems.push(
    ...missingFactsProblems(
      nestedSectionBody(readme, SNAKE_HEADING, DUEL_HEADING),
      DUEL_FACTS,
      DUEL_MISSING_PREFIX,
    ),
  );

  if (headingLines(readme, LIMITS_HEADING).length !== 1) {
    problems.push(
      `README.md 应恰好有一个「${LIMITS_HEADING}」标题，实际 ${headingLines(readme, LIMITS_HEADING).length} 个`,
    );
  }
  problems.push(
    ...missingFactsProblems(
      sectionBody(readme, LIMITS_HEADING),
      LIMIT_FACTS,
      LIMITS_MISSING_PREFIX,
    ),
  );

  if (!existsSync(FRAMEWORK_PATH)) {
    problems.push('README.md 双人同屏链接目标不存在：docs/framework.md');
  }
  if (!existsSync(SNAKE_DESIGN_PATH)) {
    problems.push('README.md 双人同屏链接目标不存在：docs/snake-design.md');
  }

  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');
const SNAKE_DESIGN_TEXT = readFileSync(SNAKE_DESIGN_PATH, 'utf8');

describe('README 贪食蛇双人同屏文档守卫', () => {
  it('「贪食蛇玩法」含「双人同屏」小节，且「已知限制」补齐平台与记录边界', () => {
    expect(collectProblems(README_TEXT)).toEqual([]);
  });

  it('双人同屏规则数值与贪食蛇默认配置一致', () => {
    expect(DEFAULT_SNAKE_CONFIG.width).toBe(20);
    expect(DEFAULT_SNAKE_CONFIG.height).toBe(20);
    expect(DEFAULT_SNAKE_CONFIG.initialStepMs).toBe(150);
    expect(DEFAULT_SNAKE_CONFIG.speedUpMs).toBe(6);
    expect(DEFAULT_SNAKE_CONFIG.minStepMs).toBe(70);
  });

  it('双人键位映射与 README 写明的玩家 1 方向键 / 玩家 2 WASD 一致', () => {
    const player1Codes = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
    const player2Codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
    for (const code of player1Codes) {
      expect(DUEL_KEY_BINDINGS[code]?.type).toBe('turn');
      expect(DUEL_KEY_BINDINGS[code]).toMatchObject({ player: 'player1' });
    }
    for (const code of player2Codes) {
      expect(DUEL_KEY_BINDINGS[code]?.type).toBe('turn');
      expect(DUEL_KEY_BINDINGS[code]).toMatchObject({ player: 'player2' });
    }
    expect(DUEL_KEY_BINDINGS.KeyP).toEqual({ type: 'pause-toggle' });
    expect(DUEL_KEY_BINDINGS.Escape).toEqual({ type: 'pause-toggle' });
    expect(DUEL_KEY_BINDINGS.KeyR).toEqual({ type: 'restart' });
  });

  it('链接目标存在，docs/snake-design.md 有唯一的「双人同屏」小节', () => {
    expect(existsSync(FRAMEWORK_PATH)).toBe(true);
    expect(existsSync(SNAKE_DESIGN_PATH)).toBe(true);
    expect(headingLines(SNAKE_DESIGN_TEXT, DESIGN_DUEL_HEADING)).toHaveLength(1);
    expect(sectionBody(SNAKE_DESIGN_TEXT, DESIGN_DUEL_HEADING) ?? '').not.toBe('');
    // docs/framework.md 的「双人同屏共享约定」小节由 #1695/t2 补齐并由其守卫校验；
    // 本任务独立交付时不依赖尚未合入的 t2 内容，只校验链接目标文件存在。
  });

  it('删除「### 双人同屏」小节后守卫失败', () => {
    const mutated = removeNestedSection(README_TEXT, SNAKE_HEADING, DUEL_HEADING);
    expect(mutated).not.toBe(README_TEXT);
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([expect.stringContaining(DUEL_HEADING)]),
    );
  });

  it('把「### 双人同屏」移出「## 贪食蛇玩法」后守卫失败', () => {
    const body =
      nestedSectionBody(README_TEXT, SNAKE_HEADING, DUEL_HEADING) ?? '';
    const moved = `${removeNestedSection(README_TEXT, SNAKE_HEADING, DUEL_HEADING)}\n\n${DUEL_HEADING}\n\n${body}\n`;
    expect(collectProblems(moved)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          `README.md「${DUEL_HEADING}」必须位于「${SNAKE_HEADING}」小节内`,
        ),
      ]),
    );
  });

  it('does not treat the Tetris duel subsection as the Snake one', () => {
    const tetrisBody =
      nestedSectionBody(README_TEXT, '## 俄罗斯方块玩法', DUEL_HEADING) ?? '';
    expect(tetrisBody).not.toBe('');
    const replaced = replaceNestedSectionBody(
      README_TEXT,
      SNAKE_HEADING,
      DUEL_HEADING,
      () => tetrisBody,
    );
    expect(replaced).not.toBe(README_TEXT);
    expect(collectProblems(replaced)).toEqual(
      expect.arrayContaining([expect.stringContaining(DUEL_MISSING_PREFIX)]),
    );
  });

  for (const fact of DUEL_FACTS) {
    for (const fragment of fact.fragments) {
      it(`删除双人同屏事实「${fact.label}」（${fragment}）后守卫失败`, () => {
        const mutated = replaceNestedSectionBody(
          README_TEXT,
          SNAKE_HEADING,
          DUEL_HEADING,
          (body) => {
            expect(
              body,
              `README「双人同屏」小节缺少待删除片段：${fragment}`,
            ).toContain(fragment);
            return body.split(fragment).join('');
          },
        );
        expect(mutated).not.toBe(README_TEXT);
        expect(collectProblems(mutated)).toEqual(
          expect.arrayContaining([expect.stringContaining(DUEL_MISSING_PREFIX)]),
        );
      });

      it(`把双人同屏事实「${fact.label}」（${fragment}）移到「已知限制」后守卫仍失败`, () => {
        const removed = replaceNestedSectionBody(
          README_TEXT,
          SNAKE_HEADING,
          DUEL_HEADING,
          (body) => body.split(fragment).join(''),
        );
        const moved = replaceSectionBody(
          removed,
          LIMITS_HEADING,
          (body) => `${body}\n- ${fragment}`,
        );
        expect(collectProblems(moved)).toEqual(
          expect.arrayContaining([expect.stringContaining(DUEL_MISSING_PREFIX)]),
        );
      });
    }
  }

  for (const fact of LIMIT_FACTS) {
    for (const fragment of fact.fragments) {
      it(`删除已知限制「${fact.label}」（${fragment}）后守卫失败`, () => {
        const mutated = replaceSectionBody(README_TEXT, LIMITS_HEADING, (body) => {
          expect(
            body,
            `README「已知限制」小节缺少待删除片段：${fragment}`,
          ).toContain(fragment);
          return body.split(fragment).join('');
        });
        expect(mutated).not.toBe(README_TEXT);
        expect(collectProblems(mutated)).toEqual(
          expect.arrayContaining([
            expect.stringContaining(LIMITS_MISSING_PREFIX),
          ]),
        );
      });

      it(`把已知限制「${fact.label}」（${fragment}）移到「贪食蛇玩法」后守卫仍失败`, () => {
        const removed = replaceSectionBody(README_TEXT, LIMITS_HEADING, (body) =>
          body.split(fragment).join(''),
        );
        const moved = replaceSectionBody(
          removed,
          SNAKE_HEADING,
          (body) => `${body}\n${fragment}`,
        );
        expect(collectProblems(moved)).toEqual(
          expect.arrayContaining([
            expect.stringContaining(LIMITS_MISSING_PREFIX),
          ]),
        );
      });
    }
  }

  for (const { section, prefix, label, from, to } of WEAKENING_CASES) {
    it(`弱化语句「${label}」后守卫失败`, () => {
      const mutated = replaceSectionBody(README_TEXT, section, (body) => {
        expect(body, `「${section}」缺少待弱化片段：${from}`).toContain(from);
        return body.split(from).join(to);
      });
      expect(mutated).not.toBe(README_TEXT);
      expect(collectProblems(mutated)).toEqual(
        expect.arrayContaining([expect.stringContaining(prefix)]),
      );
    });
  }
});
