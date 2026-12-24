import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the README.md 「本机最高分」 documentation and the
 * records / save-transfer e2e coverage paragraphs (Issue #1316, t1).
 *
 * The records section must document that `#/records` always renders the
 * best-scores board (four games × three tiers = 12 values) from the read-only
 * `src/share/best-scores.ts` contract, including the normal-tier legacy
 * fallback, zero fallback, the read-only / clock-free / offline page contract,
 * and the clear / import boundaries. The records and save-transfer e2e
 * paragraphs must name the assertions the shared browser cases actually make.
 *
 * Every required fact is pinned to one heading-delimited section and one
 * physical line inside it. The mutation tests at the bottom delete each
 * required fragment from its section and prove the guard fails, so a later
 * docs edit cannot silently drop one of these facts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const README_TEXT = readFileSync(README_PATH, 'utf8');

/**
 * The fragment-mutation case rewrites every required fragment and rescans the
 * README; on a loaded host it exceeds Vitest's 5000ms default.
 */
const FRAGMENT_MUTATION_TEST_TIMEOUT_MS = 60_000;

const RECORDS_HEADING = '## 战绩册与本地记录';
const BROWSER_COVERAGE_HEADING = '### 浏览器覆盖范围';
const SNAKE_HEADING = '## 贪食蛇玩法';
const TETRIS_HEADING = '## 俄罗斯方块玩法';
const GAME_2048_HEADING = '## 2048 玩法';
const BREAKOUT_HEADING = '## 打砖块玩法';
const SAVE_HEADING = '## 存档导出与导入';
const VALIDATION_HEADING = '## 验证';
const TARGET_HEADINGS = [
  SNAKE_HEADING,
  TETRIS_HEADING,
  GAME_2048_HEADING,
  BREAKOUT_HEADING,
  RECORDS_HEADING,
  SAVE_HEADING,
  VALIDATION_HEADING,
  BROWSER_COVERAGE_HEADING,
] as const;

interface DocFact {
  readonly section: string;
  readonly label: string;
  readonly fragments: readonly string[];
}

const FACTS: readonly DocFact[] = [
  {
    section: RECORDS_HEADING,
    label: '「本机最高分」始终渲染与四游戏 × 三档 12 个值',
    fragments: [
      '`#/records` 始终渲染「本机最高分」区（战绩为空与非空都渲染）',
      '四款难度游戏（贪食蛇、俄罗斯方块、2048、打砖块）× 三档（简单、普通、困难）',
      '12 个非负整数',
      '`records-best-<gameId>-<difficulty>`',
      '中文游戏名 / 档位标签',
    ],
  },
  {
    section: RECORDS_HEADING,
    label: '只经 best-scores 只读读取、旧键普通档回退与零值回退',
    fragments: [
      '`src/share/best-scores.ts`',
      '只读读取',
      '12 个值来自 `playground:v1:<gameId>.best.<difficulty>`',
      '普通档遵守旧键 `snake.highscore` / `2048.best` 回退',
      '新旧较大值',
      '简单 / 困难档不读旧键',
      '俄罗斯方块 / 打砖块没有旧键',
      '缺失、非法或负值显示 `0`',
      '页面不写入任何最高分键',
      '不读时钟',
      '不联网',
    ],
  },
  {
    section: SNAKE_HEADING,
    label: '贪食蛇规则表写明按当前难度档记录与普通档旧键回退',
    fragments: [
      '| 最高分 |',
      '按当前难度档记录',
      '`playground:v1:snake.best.<difficulty>`',
      '普通档兼容旧键 `playground:v1:snake.highscore`',
      '取新旧较大值',
      '旧键只读不写不删',
    ],
  },
  {
    section: SNAKE_HEADING,
    label: '贪食蛇新纪录只写当前档、挑战与每日归属当前档',
    fragments: [
      '只有本局得分严格超过当前档已有最高分才写入',
      '平过或更低不写',
      '非法、负值或存储不可用回退 `0`',
      '撞墙或自撞结束结算时',
      '「新纪录！」',
      '「这局刷新了你的最高分。」',
      '挑战与每日对局按开局档位读写当前档最高分',
      '不覆盖本地难度偏好',
      '「分档最高分」小节',
    ],
  },
  {
    section: TETRIS_HEADING,
    label: '俄罗斯方块规则表补充分档最高分与无旧键回退',
    fragments: [
      '| 最高分 |',
      '按当前难度档记录',
      '`playground:v1:tetris.best.<difficulty>`',
      '三档各记各的',
      '没有旧键回退',
    ],
  },
  {
    section: TETRIS_HEADING,
    label: '俄罗斯方块新纪录只写当前档且结算按实际实现描述',
    fragments: [
      '只有本局得分严格超过当前档已有最高分才写入',
      '非法、负值或存储不可用回退 `0`',
      '俄罗斯方块没有旧单值最高分键',
      '堆到顶结束结算时',
      '「新纪录！」',
      '「这局刷新了你的最高分。」',
      '「堆到顶了」',
      '挑战与每日对局按开局档位读写当前档最高分',
      '不覆盖本地难度偏好',
      '「分档最高分」小节',
    ],
  },
  {
    section: GAME_2048_HEADING,
    label: '2048 规则表写明按当前难度档记录与普通档旧键回退',
    fragments: [
      '| 最高分 |',
      '按当前难度档记录',
      '`playground:v1:2048.best.<difficulty>`',
      '普通档兼容旧键 `playground:v1:2048.best`',
      '取新旧较大值',
      '旧键只读不写不删',
    ],
  },
  {
    section: GAME_2048_HEADING,
    label: '2048 新纪录只写当前档、挑战与每日归属当前档',
    fragments: [
      '只有本局得分严格超过当前档已有最高分才写入',
      '平过或更低不写',
      '非法、负值或存储不可用回退 `0`',
      '无路可走结束结算时',
      '「新纪录！」',
      '「这局刷新了你的最高分。」',
      '「无路可走」',
      '挑战与每日对局按开局档位读写当前档最高分',
      '不覆盖本地难度偏好',
      '「分档最高分」小节',
    ],
  },
  {
    section: BREAKOUT_HEADING,
    label: '打砖块规则表补充分档最高分与无旧键回退',
    fragments: [
      '| 最高分 |',
      '按当前难度档记录',
      '`playground:v1:breakout.best.<difficulty>`',
      '三档各记各的',
      '没有旧键回退',
    ],
  },
  {
    section: BREAKOUT_HEADING,
    label: '打砖块新纪录只写当前档且结算按实际实现描述',
    fragments: [
      '只有本局得分严格超过当前档已有最高分才写入',
      '平过或更低不写',
      '非法、负值或存储不可用回退 `0`',
      '打砖块没有旧单值最高分键',
      '三条命用完结算时',
      '「新纪录！」',
      '「这局刷新了你的最高分。」',
      '「生命用完了」',
      '挑战与每日对局按开局档位读写当前档最高分',
      '不覆盖本地难度偏好',
      '「分档最高分」小节',
    ],
  },
  {
    section: SAVE_HEADING,
    label: '存档段写明 12 个分档最高分键与旧键普通档回退',
    fragments: [
      '12 个分档键 `playground:v1:<gameId>.best.<difficulty>`',
      '旧键 `playground:v1:snake.highscore` / `playground:v1:2048.best`',
      '按原样导出 / 导入',
      '只作为普通档回退并与新键取较大值',
      '其余档位不读旧键',
    ],
  },
  {
    section: VALIDATION_HEADING,
    label: '验证段端到端覆盖分档最高分展示、切档、刷新与当前档写入',
    fragments: [
      '各档最高分展示与切档即时切换',
      '新纪录只写当前档键且不碰其它档与旧键',
      '普通档旧键回退取大',
      '各档最高分展示与切档',
      '当前档新纪录只写当前档键且不碰其它档',
      '刷新后最高分仍在',
    ],
  },
  {
    section: RECORDS_HEADING,
    label: '清空战绩只删 report.history 且最高分区与最高分键不受影响',
    fragments: [
      '「清空战绩」只删除 `playground:v1:report.history`',
      '「本机最高分」区与各游戏最高分键同样不受影响',
    ],
  },
  {
    section: RECORDS_HEADING,
    label: '导入存档成功后重绘并更新最高分区',
    fragments: ['导入存档成功后重绘并更新最高分区'],
  },
  {
    section: RECORDS_HEADING,
    label:
      '战绩册 e2e 覆盖空/非空最高分区、12 值与中文标签、320×640 布局、清空边界、刷新保留与零网络',
    fragments: [
      '`records-cases.ts` 的用例覆盖',
      '战绩为空与非空时都始终渲染「本机最高分」区',
      '12 个 `records-best-<gameId>-<difficulty>` 值与中文游戏名 / 档位标签展示正确',
      '320×640 下无横向滚动',
      '不与动作控件或战绩列表重叠',
      '既有 CTA 触控高度 ≥44px',
      '「清空战绩」只删除 `playground:v1:report.history` 且最高分区与最高分键不受影响',
      '刷新后值仍保留',
      '全程零 fetch / XHR / WebSocket',
    ],
  },
  {
    section: BROWSER_COVERAGE_HEADING,
    label: '存档 e2e 既有导出导入覆盖描述保留',
    fragments: [
      '`tests/e2e/save-transfer-cases.ts`',
      '`defineSaveTransferCases()`',
      '`report.history` / `daily.history` / `snake.highscore`',
      '损坏 / 越界文件被拒绝且 storage 不变',
      '全程零 fetch / XHR / WebSocket',
    ],
  },
  {
    section: BROWSER_COVERAGE_HEADING,
    label:
      '存档往返 e2e 覆盖 12 个分档键、全新上下文逐字节一致、旧存档普通档回退与非法/负值为 0',
    fragments: [
      '12 个 `playground:v1:<gameId>.best.<difficulty>` 键',
      '同一份存档在全新上下文导入后这些键值逐字节一致',
      '12 个 `records-best-<gameId>-<difficulty>` 值逐项还原',
      '仅含旧 `snake.highscore` / `2048.best` 的旧存档',
      '贪食蛇与 2048 普通档显示旧值',
      '其余 10 个档位为 `0`',
      '非法 / 负值显示 `0`',
      '导出 / 导入 / 回读全程零 fetch / XHR / WebSocket',
    ],
  },
];

/** Heading level of one Markdown heading line, or `null` when not a heading. */
function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

interface SectionInfo {
  readonly count: number;
  readonly lines: readonly string[];
}

interface HeadingScan {
  readonly index: number;
  readonly level: number;
}

/**
 * Heading lines outside fenced code blocks.
 *
 * The README 「验证」 section contains a fenced shell block whose comment
 * lines start with `#`; those are not Markdown headings and must not end the
 * section before its end-to-end coverage paragraph.
 */
function scanHeadings(lines: readonly string[]): HeadingScan[] {
  const headings: HeadingScan[] = [];
  let fence: string | null = null;
  lines.forEach((line, index) => {
    const fenceMatch = /^\s*(`{3,}|~{3,})/u.exec(line);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1]?.[0] ?? '';
      if (fence === null) {
        fence = marker;
      } else if (fence === marker) {
        fence = null;
      }
      return;
    }
    if (fence !== null) {
      return;
    }
    const level = headingLevel(line);
    if (level !== null) {
      headings.push({ index, level });
    }
  });
  return headings;
}

/** Heading occurrence count and body lines of one heading-delimited section. */
function findSection(text: string, heading: string): SectionInfo {
  const lines = text.split(/\r?\n/);
  const headings = scanHeadings(lines);
  const indexes = headings
    .filter((candidate) => (lines[candidate.index] ?? '').trim() === heading)
    .map((candidate) => candidate.index);
  const start = indexes[0];
  const level = headingLevel(heading);
  if (indexes.length !== 1 || start === undefined || level === null) {
    return { count: indexes.length, lines: [] };
  }
  const end =
    headings.find(
      (candidate) => candidate.index > start && candidate.level <= level,
    )?.index ?? lines.length;
  return { count: 1, lines: lines.slice(start + 1, end) };
}

/** Replace one section body while keeping the heading and the rest of the doc. */
function replaceSectionBody(
  text: string,
  heading: string,
  replace: (body: string) => string,
): string {
  const lines = text.split(/\r?\n/);
  const headings = scanHeadings(lines);
  const start = headings.find(
    (candidate) => (lines[candidate.index] ?? '').trim() === heading,
  )?.index;
  const level = headingLevel(heading);
  if (start === undefined || level === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  const end =
    headings.find(
      (candidate) => candidate.index > start && candidate.level <= level,
    )?.index ?? lines.length;
  const body = lines.slice(start + 1, end).join('\n');
  return [
    ...lines.slice(0, start + 1),
    replace(body),
    ...lines.slice(end),
  ].join('\n');
}

/**
 * Collect every documentation problem in README.md.
 *
 * Shared by the mutation tests so the same checker must fail when a heading,
 * a required fact or a key line disappears.
 */
function collectProblems(readme: string): string[] {
  const problems: string[] = [];
  for (const heading of TARGET_HEADINGS) {
    const info = findSection(readme, heading);
    if (info.count === 0) {
      problems.push(`README.md 缺少小节：${heading}`);
    } else if (info.count > 1) {
      problems.push(`README.md 小节标题重复 ${info.count} 次：${heading}`);
    }
  }
  for (const fact of FACTS) {
    const info = findSection(readme, fact.section);
    if (info.count !== 1) {
      continue;
    }
    const matchingLine = info.lines.find((line) =>
      fact.fragments.every((fragment) => line.includes(fragment)),
    );
    if (matchingLine !== undefined) {
      continue;
    }
    const missing = fact.fragments.filter(
      (fragment) => !info.lines.some((line) => line.includes(fragment)),
    );
    const detail =
      missing.length > 0
        ? `缺失片段：${missing.join('、')}`
        : '必需片段没有出现在同一关键行';
    problems.push(
      `README.md ${fact.section} 缺少必需事实（${fact.label}）：${detail}`,
    );
  }
  return problems;
}

describe('README 本机最高分与战绩册/存档 e2e 文档守卫', () => {
  it('records 小节与浏览器覆盖范围写明全部关键事实', () => {
    expect(collectProblems(README_TEXT)).toEqual([]);
  });

  it('目标小节标题都恰好出现一次', () => {
    for (const heading of TARGET_HEADINGS) {
      const info = findSection(README_TEXT, heading);
      expect(info.count, `README.md 应恰好有一个「${heading}」标题`).toBe(1);
      expect(info.lines.length, `README.md「${heading}」正文不能为空`).toBeGreaterThan(0);
    }
  });

  it('删掉 records 小节标题后守卫失败', () => {
    const mutated = README_TEXT.replace(RECORDS_HEADING, '');
    expect(mutated).not.toBe(README_TEXT);
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`README.md 缺少小节：${RECORDS_HEADING}`),
      ]),
    );
  });

  it('删掉浏览器覆盖范围小节标题后守卫失败', () => {
    const mutated = README_TEXT.replace(BROWSER_COVERAGE_HEADING, '');
    expect(mutated).not.toBe(README_TEXT);
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`README.md 缺少小节：${BROWSER_COVERAGE_HEADING}`),
      ]),
    );
  });

  it('逐项从对应小节删除每个必需片段后守卫都会失败', () => {
    for (const fact of FACTS) {
      for (const fragment of fact.fragments) {
        const mutated = replaceSectionBody(README_TEXT, fact.section, (body) =>
          body.split(fragment).join(''),
        );
        expect(
          mutated,
          `从「${fact.section}」删除片段「${fragment}」后文档应发生变化`,
        ).not.toBe(README_TEXT);
        const problems = collectProblems(mutated);
        expect(
          problems,
          `从「${fact.section}」删除片段「${fragment}」后守卫没有失败（${fact.label}）`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(`README.md ${fact.section} 缺少必需事实（${fact.label}）`),
          ]),
        );
      }
    }
  }, FRAGMENT_MUTATION_TEST_TIMEOUT_MS);

  it('把必需事实移到错误小节后守卫失败', () => {
    const moved = replaceSectionBody(README_TEXT, RECORDS_HEADING, (body) =>
      body.replace('导入存档成功后重绘并更新最高分区。', ''),
    );
    const mutated = `${moved}\n\n## 其它\n\n导入存档成功后重绘并更新最高分区。\n`;
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          `README.md ${RECORDS_HEADING} 缺少必需事实（导入存档成功后重绘并更新最高分区）`,
        ),
      ]),
    );
  });
});
