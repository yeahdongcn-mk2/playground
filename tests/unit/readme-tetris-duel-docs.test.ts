import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TETRIS_CONFIG } from '../../src/games/tetris/engine';
import { DUEL_KEY_BINDINGS } from '../../src/games/tetris/duel-view-contract';

/**
 * Structural guard for the README two-player Tetris duel documentation
 * (Issue #1822 / t1).
 *
 * `## 俄罗斯方块玩法` owns the second user-facing `### 双人同屏` subsection,
 * while `## 贪食蛇玩法` already owns its own. Every required fact is pinned to
 * the Tetris subsection (never the whole README), and the mutation tests prove
 * that deleting, moving or weakening any required fact makes the guard fail.
 * The Snake facts in `## 贪食蛇玩法` can never satisfy this guard.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const TETRIS_HEADING = '## 俄罗斯方块玩法';
const SNAKE_HEADING = '## 贪食蛇玩法';
const DUEL_HEADING = '### 双人同屏';
const LIMITS_HEADING = '## 已知限制';

const DUEL_MISSING_PREFIX = 'README.md「双人同屏」小节缺少必需事实';
const LIMITS_MISSING_PREFIX = 'README.md「已知限制」小节缺少必需事实';

interface DocFact {
  readonly label: string;
  readonly fragments: readonly string[];
}

/** Facts that must stay inside the Tetris `### 双人同屏` subsection body. */
const DUEL_FACTS: readonly DocFact[] = [
  {
    label: '两块独立 10 × 20 棋盘',
    fragments: ['两块独立 10 × 20 棋盘'],
  },
  {
    label: '玩家 1 方向键 + 空格硬降',
    fragments: ['玩家 1 使用方向键移动 / 旋转 / 软降 + `空格` 硬降'],
  },
  {
    label: '玩家 2 WASD + Enter 硬降',
    fragments: ['玩家 2 使用 `W A S D` 移动 / 旋转 / 软降 + `Enter` 硬降'],
  },
  {
    label: 'P / Esc 暂停 / 继续与 R 重开',
    fragments: ['`P` / `Esc` 暂停 / 继续，`R` 重开'],
  },
  {
    label: '2 / 3 / 4 行发送 1 / 2 / 4 行垃圾行',
    fragments: ['一次消 2 / 3 / 4 行向对手发送 1 / 2 / 4 行垃圾行'],
  },
  {
    label: '消 1 行不攻击',
    fragments: ['消 1 行不攻击'],
  },
  {
    label: '垃圾行为 9 个实心格 + 1 个空洞',
    fragments: ['每行 9 个实心格 + 1 个空洞'],
  },
  {
    label: '堆到顶判负',
    fragments: ['堆到顶判负'],
  },
  {
    label: '同一 tick 双方都死亡判平局',
    fragments: ['同一 tick 双方都死亡判平局'],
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
    label: '方向键 / 左摇杆按座位移动与旋转',
    fragments: ['方向键 / 左摇杆按座位移动与旋转'],
  },
  {
    label: '向下按住加速下落 / 松开停止',
    fragments: ['向下按住加速下落 / 松开停止'],
  },
  {
    label: 'A 为该座位硬降',
    fragments: ['A 为该座位硬降'],
  },
  {
    label: 'Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享',
    fragments: ['Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享'],
  },
  {
    label: '只有一把手柄时玩家 2 仍可用键盘',
    fragments: ['只有一把手柄时玩家 2 仍可用键盘'],
  },
  {
    label: '手机 / 窄屏不显示双人入口',
    fragments: ['手机 / 窄屏不显示双人入口'],
  },
  {
    label:
      '双人局不写单人续玩 / 最高分 / 难度偏好 / 战绩 / 成就 / 每日 / 挑战 / 幽灵',
    fragments: [
      '双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日、挑战与幽灵记录',
    ],
  },
  {
    label: '全程不联网',
    fragments: ['全程不联网'],
  },
  {
    label: '链接 docs/framework.md 的双人同屏共享约定',
    fragments: ['[docs/framework.md](docs/framework.md) 的「双人同屏共享约定」小节'],
  },
];

/** Facts that must stay inside the `## 已知限制` section body. */
const LIMIT_FACTS: readonly DocFact[] = [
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
    label: '手机 / 窄屏没有双人入口',
    fragments: ['手机 / 窄屏没有双人入口'],
  },
  {
    label: '双人局不进记录与成就',
    fragments: ['双人局不进记录与成就'],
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
    label: '把独立棋盘弱化为共享棋盘',
    from: '两块独立 10 × 20 棋盘',
    to: '两块共享 10 × 20 棋盘',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把玩家 1 方向键 + 空格弱化为 WASD',
    from: '玩家 1 使用方向键移动 / 旋转 / 软降 + `空格` 硬降',
    to: '玩家 1 使用 WASD',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把玩家 2 WASD + Enter 弱化为方向键',
    from: '玩家 2 使用 `W A S D` 移动 / 旋转 / 软降 + `Enter` 硬降',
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
    label: '把 1 / 2 / 4 行垃圾行弱化为 1 / 2 / 3 行',
    from: '一次消 2 / 3 / 4 行向对手发送 1 / 2 / 4 行垃圾行',
    to: '一次消 2 / 3 / 4 行向对手发送 1 / 2 / 3 行垃圾行',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把消 1 行不攻击弱化为消 1 行也攻击',
    from: '消 1 行不攻击',
    to: '消 1 行也攻击',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把 9 实心 + 1 空洞弱化为 9 实心 + 2 空洞',
    from: '每行 9 个实心格 + 1 个空洞',
    to: '每行 9 个实心格 + 2 个空洞',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把堆到顶判负弱化为不计负',
    from: '堆到顶判负',
    to: '堆到顶不计负',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把同 tick 双亡平局弱化为先死者负',
    from: '同一 tick 双方都死亡判平局',
    to: '同一 tick 双方都死亡时先死者负',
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
    label: '把手柄 0/1 座位弱化为对调',
    from: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    to: '手柄 0 = 玩家 2、手柄 1 = 玩家 1',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把座位硬降弱化为公共硬降',
    from: 'A 为该座位硬降',
    to: 'A 为公共硬降',
  },
  {
    section: DUEL_HEADING,
    prefix: DUEL_MISSING_PREFIX,
    label: '把单手柄玩家 2 仍可用键盘弱化为不能用键盘',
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
    label: '把双人局不写入本地记录弱化为写入',
    from:
      '双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日、挑战与幽灵记录',
    to: '双人局写入单人续玩、最高分、难度偏好、战绩、成就、每日、挑战与幽灵记录',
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

  if (headingLines(readme, TETRIS_HEADING).length !== 1) {
    problems.push(
      `README.md 应恰好有一个「${TETRIS_HEADING}」标题，实际 ${headingLines(readme, TETRIS_HEADING).length} 个`,
    );
  }

  const tetrisBody = sectionBody(readme, TETRIS_HEADING);
  if (tetrisBody === null) {
    problems.push(`README.md 缺少「${TETRIS_HEADING}」小节`);
  } else {
    // 贪食蛇也有一个「### 双人同屏」；这里只要求俄罗斯方块小节内恰好有一个，
    // 不要求该标题在整篇 README 中全局唯一。
    const duelCount = headingLines(tetrisBody, DUEL_HEADING).length;
    if (duelCount === 0) {
      problems.push(
        `README.md「${DUEL_HEADING}」必须位于「${TETRIS_HEADING}」小节内`,
      );
    } else if (duelCount > 1) {
      problems.push(
        `README.md「${TETRIS_HEADING}」小节内应恰好有一个「${DUEL_HEADING}」小节标题，实际 ${duelCount} 个`,
      );
    }
  }

  problems.push(
    ...missingFactsProblems(
      nestedSectionBody(readme, TETRIS_HEADING, DUEL_HEADING),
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

  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');

describe('README 俄罗斯方块双人同屏文档守卫', () => {
  it('「俄罗斯方块玩法」含「双人同屏」小节，且「已知限制」补齐平台与记录边界', () => {
    expect(collectProblems(README_TEXT)).toEqual([]);
  });

  it('双人规则数值与俄罗斯方块默认配置及 DUEL_KEY_BINDINGS 一致', () => {
    expect(DEFAULT_TETRIS_CONFIG.width).toBe(10);
    expect(DEFAULT_TETRIS_CONFIG.height).toBe(20);
    const player1Codes = [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Space',
    ];
    const player2Codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Enter'];
    for (const code of player1Codes) {
      expect(DUEL_KEY_BINDINGS[code], `binding for ${code}`).toBeDefined();
      expect(
        code === 'Space'
          ? DUEL_KEY_BINDINGS[code]?.type === 'hard-drop'
          : true,
      ).toBe(true);
    }
    for (const code of player2Codes) {
      expect(DUEL_KEY_BINDINGS[code], `binding for ${code}`).toBeDefined();
      expect(
        code === 'Enter'
          ? DUEL_KEY_BINDINGS[code]?.type === 'hard-drop'
          : true,
      ).toBe(true);
    }
    expect(DUEL_KEY_BINDINGS.KeyP).toEqual({ type: 'pause-toggle' });
    expect(DUEL_KEY_BINDINGS.Escape).toEqual({ type: 'pause-toggle' });
    expect(DUEL_KEY_BINDINGS.KeyR).toEqual({ type: 'restart' });
    expect(Object.keys(DUEL_KEY_BINDINGS)).toHaveLength(13);
  });

  it('links to the existing docs/framework.md and its shared duel subsection', () => {
    expect(existsSync(FRAMEWORK_PATH)).toBe(true);
    const framework = readFileSync(FRAMEWORK_PATH, 'utf8');
    expect(sectionBody(framework, '### 双人同屏共享约定')).not.toBeNull();
  });

  it('删除「### 双人同屏」小节后守卫失败', () => {
    const mutated = removeNestedSection(README_TEXT, TETRIS_HEADING, DUEL_HEADING);
    expect(mutated).not.toBe(README_TEXT);
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([expect.stringContaining(DUEL_HEADING)]),
    );
  });

  it('把「### 双人同屏」移出「## 俄罗斯方块玩法」后守卫失败', () => {
    const body =
      nestedSectionBody(README_TEXT, TETRIS_HEADING, DUEL_HEADING) ?? '';
    const moved = `${removeNestedSection(README_TEXT, TETRIS_HEADING, DUEL_HEADING)}\n\n${DUEL_HEADING}\n\n${body}\n`;
    expect(collectProblems(moved)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          `README.md「${DUEL_HEADING}」必须位于「${TETRIS_HEADING}」小节内`,
        ),
      ]),
    );
  });

  it('does not treat the Snake duel subsection as the Tetris one', () => {
    const snakeBody =
      nestedSectionBody(README_TEXT, SNAKE_HEADING, DUEL_HEADING) ?? '';
    expect(snakeBody).not.toBe('');
    const replaced = replaceNestedSectionBody(
      README_TEXT,
      TETRIS_HEADING,
      DUEL_HEADING,
      () => snakeBody,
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
          TETRIS_HEADING,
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

      it(`把双人同屏事实「${fact.label}」（${fragment}）移到「贪食蛇玩法」后守卫仍失败`, () => {
        const removed = replaceNestedSectionBody(
          README_TEXT,
          TETRIS_HEADING,
          DUEL_HEADING,
          (body) => body.split(fragment).join(''),
        );
        const moved = replaceSectionBody(
          removed,
          SNAKE_HEADING,
          (body) => `${body}\n${fragment}`,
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

      it(`把已知限制「${fact.label}」（${fragment}）移到「俄罗斯方块玩法」后守卫仍失败`, () => {
        const removed = replaceSectionBody(README_TEXT, LIMITS_HEADING, (body) =>
          body.split(fragment).join(''),
        );
        const moved = replaceSectionBody(
          removed,
          TETRIS_HEADING,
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
      const mutated = replaceNestedOrSection(README_TEXT, section, (body) => {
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

/** Apply a weakening mutation to the duel subsection or the global limits section. */
function replaceNestedOrSection(
  text: string,
  section: string,
  replace: (body: string) => string,
): string {
  return section === DUEL_HEADING
    ? replaceNestedSectionBody(text, TETRIS_HEADING, DUEL_HEADING, replace)
    : replaceSectionBody(text, section, replace);
}
