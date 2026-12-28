import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the PWA offline semantics in the user and
 * implementation docs (Issue #873, task t2; update semantics #2113).
 *
 * README.md and docs/framework.md repeat the same five-clause contract, but
 * this guard never snapshots either whole file: it slices the browser
 * coverage section out of each document first. A clause deleted from one
 * document therefore cannot hide behind the same words in an unrelated
 * section or in the other document. The mutation tests at the bottom run the
 * checker against edited copies, so deleting any required update fact or
 * adding back an old update sentence fails the guard.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const README = readFileSync(README_PATH, 'utf8');
const FRAMEWORK = readFileSync(FRAMEWORK_PATH, 'utf8');

const README_HEADING = '### 浏览器覆盖范围';
const FRAMEWORK_HEADING = '### 12.1 浏览器覆盖与真实 iOS 限制';
const FRAMEWORK_SECTION_ONE = '## 1. 目标与边界';
const CLAUSE_INTRO = '**PWA 离线语义**';

/** The game title must match `src/games/snake/index.ts` everywhere. */
const CANONICAL_GAME_NAME = '贪食蛇';
/** The old spelling the PWA block must no longer use. */
const STALE_GAME_NAME = '贪吃蛇';

/** The three Playwright entries and the shared module the docs must name. */
const ENTRY_PATHS = [
  'tests/e2e/pwa-offline.spec.ts',
  'tests/e2e/pwa-offline.mobile.spec.ts',
  'tests/e2e/pwa-offline.mobile.webkit.spec.ts',
] as const;
const SHARED_MODULE = 'tests/e2e/pwa-offline-cases.ts';

/**
 * Required facts of the user-confirmed update semantics (#2109-#2112) that
 * clause 4 must state: wait -> prompt -> user click -> PWA_SKIP_WAITING /
 * skipWaiting -> reload only this tab, plus dismiss, multi-tab, resume,
 * offline and no new storage key or page request constraints.
 */
const UPDATE_CLAUSE_TERMS = [
  '等待',
  '提示',
  '新版本已就绪',
  '刷新升级',
  'PWA_SKIP_WAITING',
  'skipWaiting',
  '只重载当前标签页',
  '稍后',
  '当前页面会话隐藏',
  '其他标签页不自动重载',
  '六款游戏',
  '续玩可恢复',
  '离线冷启动不退化',
  '不新增存储键',
  '页面请求',
  '`cacheName`',
  '版本信号',
] as const;

/** Old update wording that contradicts the user-confirmed prompt. */
const STALE_UPDATE_PHRASES: readonly (readonly [string, RegExp])[] = [
  ['页面不调用 `skipWaiting`', /不调用\s*`?skipWaiting`?/u],
  ['页面从不提示', /页面(?:从不|不|不会)(?:主动)?提示/u],
  ['页面从不刷新', /页面(?:从不|不|不会)(?:自动)?刷新/u],
  ['不自动刷新', /不自动刷新/u],
  ['关闭所有旧页面', /关闭(?:所有|全部)旧页面/u],
];

/**
 * Required terms per numbered clause, in order. Each list is the semantic
 * core of one clause: a rewording that drops a game, the online-first
 * requirement, the no-reconnect boundary, the update prompt contract or the
 * non-cached traffic class fails the guard.
 */
const CLAUSE_TERMS: readonly (readonly string[])[] = [
  ['首次在线访问', 'Service Worker', '控制', '缓存', '首次就断网', '不可用'],
  [
    CANONICAL_GAME_NAME,
    '俄罗斯方块',
    '2048',
    '打砖块',
    '扫雷',
    '镇煞',
    '`#/daily`',
    '断网',
    '冷启动',
    '可玩',
  ],
  ['`#/online/minesweeper`', '降级提示', '不自动恢复重连', '恢复不在本单范围'],
  UPDATE_CLAUSE_TERMS,
  ['`/ws`', '非 GET', '跨域', '不缓存'],
];

const WEBKIT_CAVEAT_TERMS = [
  'Playwright WebKit',
  '真实 iOS Safari',
  'test.skip',
  '写明 skip 原因',
] as const;

/** The stale section 1 sentence that used to exclude PWA offline caching. */
const STALE_BOUNDARY = /(?:不包含|未包含)[^。\n]{0,80}PWA 离线缓存/u;

interface Clause {
  readonly number: number;
  readonly text: string;
  /** The full source line, so mutation tests can remove exactly one clause. */
  readonly line: string;
}

/** Heading level of one Markdown heading line, or `null` when it is not one. */
function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

/** Body of one heading-delimited section, excluding the heading itself. */
function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    return null;
  }
  const level = headingLevel(heading);
  if (level === null) {
    return null;
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n').trim();
}

/** Number of non-overlapping occurrences of one literal in text. */
function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/**
 * Read the five numbered clauses of the PWA block.
 *
 * The block must exist exactly once in the section and end at the first blank
 * line after clause 1, so a later numbered list cannot be mistaken for the
 * contract. Returns an empty array when the block is missing or malformed;
 * `collectProblems` reports the marker count separately.
 */
function pwaClauses(section: string): Clause[] {
  if (occurrences(section, CLAUSE_INTRO) !== 1) {
    return [];
  }
  const start = section.indexOf(CLAUSE_INTRO);
  const clauses: Clause[] = [];
  for (const line of section.slice(start).split(/\r?\n/u)) {
    const match = /^(\d+)\.\s+(.+)$/u.exec(line.trim());
    if (match !== null) {
      const number = Number(match[1]);
      const text = match[2] ?? '';
      clauses.push({ number, text, line });
      continue;
    }
    if (clauses.length > 0 && line.trim() === '') {
      break;
    }
  }
  return clauses;
}

/** Remove exactly one full line, leaving every other byte untouched. */
function removeLine(text: string, target: string): string {
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line === target);
  if (index === -1) {
    throw new Error(`找不到要删除的行：${target}`);
  }
  return [...lines.slice(0, index), ...lines.slice(index + 1)].join('\n');
}

/**
 * Collect every structural problem in the two documents.
 *
 * Shared by the mutation tests: the same checker runs against edited copies,
 * so it must fail when a required section, clause, term, entry or caveat
 * disappears.
 */
function collectProblems(readme: string, framework: string): string[] {
  const problems: string[] = [];
  const documents = [
    { name: 'README.md', text: readme, heading: README_HEADING },
    { name: 'docs/framework.md', text: framework, heading: FRAMEWORK_HEADING },
  ] as const;

  for (const document of documents) {
    const section = sectionBody(document.text, document.heading);
    if (section === null) {
      problems.push(`${document.name} 缺少「${document.heading}」小节`);
      continue;
    }

    const markerCount = occurrences(section, CLAUSE_INTRO);
    if (markerCount !== 1) {
      problems.push(
        `${document.name}「${document.heading}」应有且仅有一个「PWA 离线语义」块，实际 ${markerCount} 个`,
      );
      continue;
    }

    const clauses = pwaClauses(section);
    const numbers = clauses.map((clause) => clause.number).join(',');
    if (numbers !== '1,2,3,4,5') {
      problems.push(
        `${document.name} 的 PWA 离线语义必须恰好编号 1-5，实际 [${numbers}]`,
      );
    }

    for (const [index, terms] of CLAUSE_TERMS.entries()) {
      const clause = clauses.find((candidate) => candidate.number === index + 1);
      if (clause === undefined) {
        problems.push(`${document.name} 缺少 PWA 离线语义第 ${index + 1} 条`);
        continue;
      }
      for (const term of terms) {
        if (!clause.text.includes(term)) {
          problems.push(
            `${document.name} 的 PWA 离线语义第 ${index + 1} 条缺少必需内容：${term}`,
          );
        }
      }
    }

    if (section.includes(STALE_GAME_NAME)) {
      problems.push(
        `${document.name} 的 PWA 离线语义段落仍使用旧写法「${STALE_GAME_NAME}」，应统一为「${CANONICAL_GAME_NAME}」`,
      );
    }

    for (const entry of ENTRY_PATHS) {
      if (!section.includes(entry)) {
        problems.push(`${document.name} 的 PWA 离线语义缺少入口：${entry}`);
      }
    }
    if (!section.includes(SHARED_MODULE)) {
      problems.push(`${document.name} 的 PWA 离线语义缺少共享模块：${SHARED_MODULE}`);
    }
    for (const term of WEBKIT_CAVEAT_TERMS) {
      if (!section.includes(term)) {
        problems.push(`${document.name} 的 PWA 离线语义缺少 WebKit 限制说明：${term}`);
      }
    }

    for (const [phrase, pattern] of STALE_UPDATE_PHRASES) {
      if (pattern.test(document.text)) {
        problems.push(
          `${document.name} 仍包含旧更新语义「${phrase}」；应改为等待新版本提示、用户点「刷新升级」才 skipWaiting 并只重载当前标签页`,
        );
      }
    }
  }

  if (STALE_BOUNDARY.test(framework)) {
    problems.push(
      'docs/framework.md 第 1 节仍把「PWA 离线缓存」列为不包含；应改为已包含并指向 12.1 节',
    );
  }

  const sectionOne = sectionBody(framework, FRAMEWORK_SECTION_ONE);
  if (sectionOne === null) {
    problems.push(`docs/framework.md 缺少「${FRAMEWORK_SECTION_ONE}」小节`);
  } else {
    if (!sectionOne.includes('12.1')) {
      problems.push('docs/framework.md 第 1 节没有指向 12.1 节');
    }
    if (!sectionOne.includes('「PWA 离线语义」')) {
      problems.push('docs/framework.md 第 1 节没有指向「PWA 离线语义」段落');
    }
    for (const term of [
      '等待新版本时页面显示',
      '「新版本已就绪」',
      '「刷新升级」',
      '`skipWaiting`',
      '只重载当前标签页',
      '「稍后」',
      '当前页面会话隐藏',
      '其他标签页不自动重载',
    ]) {
      if (!sectionOne.includes(term)) {
        problems.push(`docs/framework.md 第 1 节缺少更新语义：${term}`);
      }
    }
  }

  return problems;
}

describe('PWA 离线语义文档守卫', () => {
  it('README 与 docs/framework.md 都逐条写明五条离线语义', () => {
    expect(collectProblems(README, FRAMEWORK)).toEqual([]);
  });

  it('两侧都引用三套 Playwright 入口与共享用例模块', () => {
    for (const [name, document, heading] of [
      ['README.md', README, README_HEADING],
      ['docs/framework.md', FRAMEWORK, FRAMEWORK_HEADING],
    ] as const) {
      const section = sectionBody(document, heading) ?? '';
      for (const entry of ENTRY_PATHS) {
        expect(section, `${name} 应引用 ${entry}`).toContain(entry);
      }
      expect(section, `${name} 应引用 ${SHARED_MODULE}`).toContain(SHARED_MODULE);
      expect(section, `${name} 应说明三套入口只接线`).toContain('只接线');
    }
  });

  it('两侧都说明 Playwright WebKit 通过不等于真实 iOS 离线验收，skip 必须写明原因', () => {
    for (const [name, document, heading] of [
      ['README.md', README, README_HEADING],
      ['docs/framework.md', FRAMEWORK, FRAMEWORK_HEADING],
    ] as const) {
      const section = sectionBody(document, heading) ?? '';
      for (const term of WEBKIT_CAVEAT_TERMS) {
        expect(section, `${name} 应包含 ${term}`).toContain(term);
      }
    }
  });

  it('docs/framework.md 第 1 节不再把 PWA 离线缓存列为不包含', () => {
    const sectionOne = sectionBody(FRAMEWORK, FRAMEWORK_SECTION_ONE) ?? '';
    expect(sectionOne).toContain('PWA 离线缓存已包含');
    expect(sectionOne).toContain('等待新版本时页面显示');
    expect(sectionOne).toContain('「新版本已就绪」');
    expect(sectionOne).toContain('「刷新升级」');
    expect(sectionOne).toContain('`skipWaiting`');
    expect(sectionOne).toContain('只重载当前标签页');
    expect(sectionOne).toContain('「稍后」');
    expect(sectionOne).toContain('当前页面会话隐藏');
    expect(sectionOne).toContain('其他标签页不自动重载');
    expect(sectionOne).toContain('12.1');
    expect(sectionOne).toContain('「PWA 离线语义」');
    expect(sectionOne).not.toMatch(STALE_BOUNDARY);
  });

  it('第 4 条缺少任一更新语义事实后守卫都会失败', () => {
    for (const [name, document, heading] of [
      ['README.md', README, README_HEADING],
      ['docs/framework.md', FRAMEWORK, FRAMEWORK_HEADING],
    ] as const) {
      const section = sectionBody(document, heading) ?? '';
      const clause = pwaClauses(section).find((candidate) => candidate.number === 4);
      expect(clause, `${name} 应有 PWA 离线语义第 4 条`).toBeDefined();
      const line = clause?.line ?? '';
      for (const term of UPDATE_CLAUSE_TERMS) {
        const mutatedLine = line.split(term).join('');
        expect(mutatedLine, `${name} 第 4 条应包含「${term}」`).not.toBe(line);
        const mutated = document.replace(line, mutatedLine);
        const problems =
          name === 'README.md'
            ? collectProblems(mutated, FRAMEWORK)
            : collectProblems(README, mutated);
        expect(
          problems,
          `${name} 删除第 4 条事实「${term}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(`第 4 条缺少必需内容：${term}`),
          ]),
        );
      }
    }
  });

  it('把任一旧更新语义加回来后守卫都会失败', () => {
    for (const [name, document] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const [phrase] of STALE_UPDATE_PHRASES) {
        const mutated = `${document}\n\n旧说明：${phrase}。\n`;
        const problems =
          name === 'README.md'
            ? collectProblems(mutated, FRAMEWORK)
            : collectProblems(README, mutated);
        expect(
          problems,
          `${name} 加回旧表述「${phrase}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(`仍包含旧更新语义「${phrase}」`),
          ]),
        );
      }
    }
  });

  it('删除任一条语义、删除任一入口或改回旧写法后守卫都会失败', () => {
    for (const [name, document, heading] of [
      ['README.md', README, README_HEADING],
      ['docs/framework.md', FRAMEWORK, FRAMEWORK_HEADING],
    ] as const) {
      const section = sectionBody(document, heading) ?? '';
      const clauses = pwaClauses(section);
      for (const clause of clauses) {
        const mutated =
          name === 'README.md'
            ? removeLine(README, clause.line)
            : removeLine(FRAMEWORK, clause.line);
        const problems =
          name === 'README.md'
            ? collectProblems(mutated, FRAMEWORK)
            : collectProblems(README, mutated);
        expect(
          problems,
          `${name} 删除第 ${clause.number} 条后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(`缺少 PWA 离线语义第 ${clause.number} 条`),
          ]),
        );
      }

      for (const entry of ENTRY_PATHS) {
        const mutated = document.split(entry).join('missing-entry');
        const problems =
          name === 'README.md'
            ? collectProblems(mutated, FRAMEWORK)
            : collectProblems(README, mutated);
        expect(
          problems,
          `${name} 删除入口 ${entry} 后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([expect.stringContaining(`缺少入口：${entry}`)]),
        );
      }

      const reverted = document
        .split(CANONICAL_GAME_NAME)
        .join(STALE_GAME_NAME);
      const revertedProblems =
        name === 'README.md'
          ? collectProblems(reverted, FRAMEWORK)
          : collectProblems(README, reverted);
      expect(
        revertedProblems,
        `${name} 把「${CANONICAL_GAME_NAME}」改回旧写法「${STALE_GAME_NAME}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`仍使用旧写法「${STALE_GAME_NAME}」`),
        ]),
      );
    }
  });

  it('把旧的「不包含……PWA 离线缓存」加回来后守卫失败', () => {
    const mutated = FRAMEWORK.replace(
      '## 2. 技术栈',
      '当前**不包含**：后端账号、排行榜、关卡编辑器、SSR、PWA 离线缓存、公网发布。\n\n## 2. 技术栈',
    );
    expect(collectProblems(README, mutated)).toEqual(
      expect.arrayContaining([expect.stringContaining('仍把「PWA 离线缓存」列为不包含')]),
    );
  });
});
