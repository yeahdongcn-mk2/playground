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
  onlineRoomHref,
  recordsHref,
} from '../../src/app/router';

/**
 * Structural guard for the `docs/framework.md` lobby contract (Issue #1143 t1).
 *
 * Section 5 must keep the public route list (including the `#/about` route that
 * #1141 added) and a `### 5.1 大厅结构` subsection that records the lobby's
 * render order, data sources and coverage. The checker below parses the doc by
 * heading instead of snapshotting the whole file, and the mutation cases at the
 * bottom run the same checker against deliberately edited copies, so deleting
 * the subsection, a route or a required keyword fails loudly.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const SECTION_FIVE_HEADING = '## 5. 生命周期与路由';
const LOBBY_HEADING = '### 5.1 大厅结构';
const SECTION_SIX_HEADING = '## 6. 主循环、场景与资源';

/**
 * The public routes the shell parses, in the order the doc lists them.
 *
 * `aboutHref` / `dailyHref` / `recordsHref` / `achievementsHref` /
 * `ghostsHref` / `onlineRoomHref` come from the implementation's own builders,
 * so renaming a route without updating the doc fails this test instead of
 * leaving a stale spelling behind.
 */
const PUBLIC_ROUTES = [
  '#/',
  aboutHref(),
  '#/games/<id>',
  dailyHref(),
  recordsHref(),
  achievementsHref(),
  ghostsHref(),
  '#/report/<game>/<code>',
  onlineRoomHref(),
] as const;

/** The four secondary lobby entries, in render order, with their canonical hrefs. */
const SECONDARY_ENTRIES = [
  { keyword: '今日一局', href: dailyHref() },
  { keyword: '战绩册', href: recordsHref() },
  { keyword: '成就墙', href: achievementsHref() },
  { keyword: '幽灵墙', href: ghostsHref() },
] as const;

/** The lobby beats the subsection must document. */
const LOBBY_KEYWORDS = [
  '街机厅开场',
  '唯一主 CTA',
  '首屏',
  '次入口行',
  '镇煞',
  'featured 卡',
  '游戏网格',
  '本机幽灵',
  '条件渲染',
  aboutHref(),
  '数据来源',
] as const;

/** The coverage evidence the subsection must keep referencing. */
const LOBBY_COVERAGE = [
  'tests/e2e/about-cases.ts',
  'tests/e2e/hub-today-cases.ts',
  'tests/e2e/ghosts-cases.ts',
  'tests/e2e/framework.spec.ts',
  'tests/e2e/framework-mobile-cases.ts',
  'tests/unit/hub.test.ts',
  'hub-daily-entry.test.ts',
  'hub-records-entry.test.ts',
  'hub-achievements-entry.test.ts',
  'hub-ghosts-entry.test.ts',
  'hub-ghost-entry.test.ts',
  'hub-online-entry.test.ts',
] as const;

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

/** Replace one section body while keeping the heading and the rest of the doc. */
function replaceSectionBody(
  text: string,
  heading: string,
  replace: (body: string) => string,
): string {
  const body = sectionBody(text, heading);
  if (body === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
  const level = headingLevel(heading);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (level !== null && candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return [...lines.slice(0, start + 1), replace(body), ...lines.slice(end)].join('\n');
}

/** Remove one section (heading and body) from a document. */
function removeSection(text: string, heading: string): string {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    throw new Error(`找不到小节：${heading}`);
  }
  const level = headingLevel(heading);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (level !== null && candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return [...lines.slice(0, start), ...lines.slice(end)].join('\n');
}

/** Remove the one route-list line that starts with the route's list marker. */
function removeRouteLine(text: string, route: string): string {
  const lines = text.split(/\r?\n/u);
  const prefix = `- \`${route}\`：`;
  const kept = lines.filter((line) => !line.startsWith(prefix));
  if (kept.length === lines.length) {
    throw new Error(`找不到路由清单行：${prefix}`);
  }
  return kept.join('\n');
}

/** Remove every occurrence of `keyword` from `body`, or throw. */
function withoutKeyword(body: string, keyword: string): string {
  const next = body.replaceAll(keyword, '');
  if (next === body) {
    throw new Error(`找不到关键词：${keyword}`);
  }
  return next;
}

/**
 * The one route-list entry for `route`, or `null` when it is missing or
 * duplicated. The list is the section-5 bullet block that opens each item with
 * a backticked route followed by a full-width colon.
 */
function routeListLine(section: string, route: string): string | null {
  const prefix = `- \`${route}\`：`;
  const lines = section.split(/\r?\n/u).filter((line) => line.startsWith(prefix));
  return lines.length === 1 ? (lines[0] ?? null) : null;
}

/**
 * Collect every structural problem in `docs/framework.md`.
 *
 * Shared by the mutation tests, so it must flag a missing subsection, route,
 * keyword or coverage reference rather than silently skipping the check.
 */
function collectProblems(text: string): string[] {
  const problems: string[] = [];

  for (const heading of [SECTION_FIVE_HEADING, LOBBY_HEADING]) {
    const count = text
      .split(/\r?\n/u)
      .filter((line) => line.trim() === heading).length;
    if (count !== 1) {
      problems.push(`docs/framework.md 必须恰好有一个「${heading}」标题（当前 ${count}）`);
    }
  }

  const sectionFive = sectionBody(text, SECTION_FIVE_HEADING);
  if (sectionFive === null) {
    problems.push(`docs/framework.md 缺少「${SECTION_FIVE_HEADING}」小节`);
    return problems;
  }

  for (const route of PUBLIC_ROUTES) {
    if (routeListLine(sectionFive, route) === null) {
      problems.push(
        `第 5 节公开路由清单缺少（或重复）一行以「- \`${route}\`：」开头的条目`,
      );
    }
  }
  const aboutLine = routeListLine(sectionFive, aboutHref());
  if (aboutLine !== null && !aboutLine.includes('#1141')) {
    problems.push('第 5 节应把 #/about 记成 #1141 新增的公开路由');
  }
  if (!sectionFive.includes('可恢复的错误页')) {
    problems.push('第 5 节应保留未知路径的可恢复错误页说明');
  }

  const lobby = sectionBody(text, LOBBY_HEADING);
  if (lobby === null) {
    problems.push(`docs/framework.md 缺少「${LOBBY_HEADING}」子小节`);
    return problems;
  }
  if (lobby.length === 0) {
    problems.push('5.1 大厅结构正文为空');
  }
  for (const keyword of LOBBY_KEYWORDS) {
    if (!lobby.includes(keyword)) {
      problems.push(`5.1 大厅结构缺少必需内容：${keyword}`);
    }
  }
  for (const entry of SECONDARY_ENTRIES) {
    if (!lobby.includes(entry.keyword)) {
      problems.push(`5.1 大厅结构缺少次入口关键词：${entry.keyword}`);
    }
    // Pair each label with its own href: checking both somewhere in the
    // subsection would still pass when two entries' routes are swapped.
    if (!lobby.includes(`${entry.keyword} \`${entry.href}\``)) {
      problems.push(`5.1 次入口必须把「${entry.keyword}」与 \`${entry.href}\` 写在一起`);
    }
  }
  for (const href of [aboutHref(), gameHref('blank'), gameHref('zhen-sha')]) {
    if (!lobby.includes(`\`${href}\``)) {
      problems.push(`5.1 缺少与路由构建器一致的入口写法：\`${href}\``);
    }
  }
  for (const evidence of LOBBY_COVERAGE) {
    if (!lobby.includes(evidence)) {
      problems.push(`5.1 缺少覆盖证据：${evidence}`);
    }
  }

  const lobbyIndex = text.indexOf(LOBBY_HEADING);
  const sectionSixIndex = text.indexOf(SECTION_SIX_HEADING);
  if (lobbyIndex < 0 || sectionSixIndex < 0 || !(lobbyIndex < sectionSixIndex)) {
    problems.push('5.1 大厅结构必须位于第 5 节内、第 6 节之前');
  }
  // Adding 5.1 must not renumber the existing top-level sections: later text
  // (for example section 12's "第 14 节" reference) still points at them.
  const numberedHeadings = [...text.matchAll(/^## (\d+)\. /gmu)].map((match) =>
    Number(match[1]),
  );
  const expectedHeadings = Array.from({ length: 14 }, (_, index) => index + 1);
  if (
    numberedHeadings.length !== expectedHeadings.length ||
    numberedHeadings.some((value, index) => value !== expectedHeadings[index])
  ) {
    problems.push('docs/framework.md 的第 1–14 节编号必须保持连续，新增 5.1 不得重排既有编号');
  }

  return problems;
}

const FRAMEWORK_TEXT = readFileSync(FRAMEWORK_PATH, 'utf8');

describe('docs/framework.md 大厅结构契约', () => {
  it('第 5 节记录公开路由清单并保留可恢复错误页', () => {
    const problems = collectProblems(FRAMEWORK_TEXT);
    expect(problems).toEqual([]);

    const sectionFive = sectionBody(FRAMEWORK_TEXT, SECTION_FIVE_HEADING);
    expect(sectionFive).not.toBeNull();
    for (const route of PUBLIC_ROUTES) {
      expect(routeListLine(sectionFive ?? '', route)).not.toBeNull();
    }
  });

  it('#/about 记成 #1141 新增的公开路由', () => {
    const sectionFive = sectionBody(FRAMEWORK_TEXT, SECTION_FIVE_HEADING) ?? '';
    const aboutLine = routeListLine(sectionFive, aboutHref());
    expect(aboutLine).not.toBeNull();
    expect(aboutLine).toContain('#1141');
  });

  it('5.1 大厅结构记录渲染顺序、数据来源、四条入口与覆盖证据', () => {
    const lobby = sectionBody(FRAMEWORK_TEXT, LOBBY_HEADING);
    expect(lobby).not.toBeNull();
    const body = lobby ?? '';

    for (const keyword of LOBBY_KEYWORDS) {
      expect(body).toContain(keyword);
    }
    for (const entry of SECONDARY_ENTRIES) {
      expect(body).toContain(entry.keyword);
      expect(body).toContain(`${entry.keyword} \`${entry.href}\``);
    }
    for (const evidence of LOBBY_COVERAGE) {
      expect(body).toContain(evidence);
    }

    // The subsection sits between section 5 and section 6, so the later
    // numbered sections keep their references.
    const lobbyIndex = FRAMEWORK_TEXT.indexOf(LOBBY_HEADING);
    expect(lobbyIndex).toBeGreaterThan(FRAMEWORK_TEXT.indexOf(SECTION_FIVE_HEADING));
    expect(lobbyIndex).toBeLessThan(FRAMEWORK_TEXT.indexOf(SECTION_SIX_HEADING));
  });

  it('缺少 5.1 子小节时检查失败', () => {
    const mutated = removeSection(FRAMEWORK_TEXT, LOBBY_HEADING);
    expect(collectProblems(mutated)).toContain(
      'docs/framework.md 缺少「### 5.1 大厅结构」子小节',
    );
  });

  it('缺少公开路由时检查失败', () => {
    for (const route of PUBLIC_ROUTES) {
      const mutated = removeRouteLine(FRAMEWORK_TEXT, route);
      expect(collectProblems(mutated)).toContain(
        `第 5 节公开路由清单缺少（或重复）一行以「- \`${route}\`：」开头的条目`,
      );
    }
  });

  it('5.1 入口路由与实现不一致时检查失败', () => {
    const mutated = replaceSectionBody(FRAMEWORK_TEXT, LOBBY_HEADING, (body) =>
      body.replaceAll(ghostsHref(), '#/ghost'),
    );
    expect(collectProblems(mutated)).toContain(
      `5.1 次入口必须把「幽灵墙」与 \`${ghostsHref()}\` 写在一起`,
    );
  });

  it('5.1 次入口与路由错配时检查失败', () => {
    const mutated = replaceSectionBody(FRAMEWORK_TEXT, LOBBY_HEADING, (body) => {
      const next = body.replace(
        `今日一局 \`${dailyHref()}\``,
        `今日一局 \`${recordsHref()}\``,
      );
      if (next === body) {
        throw new Error('找不到今日一局的入口与路由配对');
      }
      return next;
    });
    expect(collectProblems(mutated)).toContain(
      `5.1 次入口必须把「今日一局」与 \`${dailyHref()}\` 写在一起`,
    );
  });

  it('缺少次入口关键词或覆盖证据时检查失败', () => {
    const withoutGhostWall = replaceSectionBody(FRAMEWORK_TEXT, LOBBY_HEADING, (body) =>
      withoutKeyword(body, '幽灵墙'),
    );
    expect(collectProblems(withoutGhostWall)).toContain(
      '5.1 大厅结构缺少次入口关键词：幽灵墙',
    );

    const withoutCoverage = replaceSectionBody(FRAMEWORK_TEXT, LOBBY_HEADING, (body) =>
      withoutKeyword(body, 'tests/e2e/about-cases.ts'),
    );
    expect(collectProblems(withoutCoverage)).toContain(
      '5.1 缺少覆盖证据：tests/e2e/about-cases.ts',
    );
  });
});
