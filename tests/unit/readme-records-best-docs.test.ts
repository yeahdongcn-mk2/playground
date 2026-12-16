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

const RECORDS_HEADING = '## 战绩册与本地记录';
const BROWSER_COVERAGE_HEADING = '### 浏览器覆盖范围';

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
      '普通档遵守旧键 `snake.highscore` / `2048.best` 回退',
      '新旧较大值',
      '缺失、非法或负值显示 `0`',
      '页面不写入任何最高分键',
      '不读时钟',
      '不联网',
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

/** Heading occurrence count and body lines of one heading-delimited section. */
function findSection(text: string, heading: string): SectionInfo {
  const lines = text.split(/\r?\n/);
  const indexes: number[] = [];
  lines.forEach((line, index) => {
    if (line.trim() === heading) {
      indexes.push(index);
    }
  });
  const start = indexes[0];
  const level = headingLevel(heading);
  if (indexes.length !== 1 || start === undefined || level === null) {
    return { count: indexes.length, lines: [] };
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return { count: 1, lines: lines.slice(start + 1, end) };
}

/** Replace one section body while keeping the heading and the rest of the doc. */
function replaceSectionBody(
  text: string,
  heading: string,
  replace: (body: string) => string,
): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  const level = headingLevel(heading);
  if (start === -1 || level === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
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
  for (const heading of [RECORDS_HEADING, BROWSER_COVERAGE_HEADING]) {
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

  it('两个目标小节标题都恰好出现一次', () => {
    for (const heading of [RECORDS_HEADING, BROWSER_COVERAGE_HEADING]) {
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
  });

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
