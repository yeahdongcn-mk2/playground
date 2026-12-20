import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the daily-round user and implementation docs
 * (Issue #836, subtask 0).
 *
 * The user-facing README section and the `docs/framework.md` section are
 * checked by parsing their own heading-delimited bodies, not by snapshotting
 * either whole file. Every required statement is represented by a list of
 * keywords: if a later edit deletes the section, a required keyword or a
 * required link, the guard fails and names the missing item. The mutation
 * tests at the bottom run the same checker against deliberately edited copies,
 * so a checker that silently stops checking cannot pass.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const README_HEADING = '## 每日一局';
const README_RECORDS_HEADING = '## 战绩册与本地记录';
const README_COMMANDS_HEADING = '## 命令';

const FRAMEWORK_SERVICES_HEADING = '## 9. 共享服务';
const FRAMEWORK_RECORDS_HEADING =
  '### 战绩册（`src/share/report-history.ts` 与 `src/app/records-page.ts`）';
const FRAMEWORK_HEADING = '### 每日一局';

/** Keywords the README daily section must keep. */
const README_KEYWORDS = [
  '大厅「今日一局」',
  '`#/daily`',
  '`dailyPlanFor(date)`',
  '`DAILY_GAME_IDS`',
  '逐日轮换',
  '固定开局配置',
  '`?daily=<YYYY-MM-DD>`',
  '`#/games/<id>`',
  '只作当天身份',
  '不改变 seed',
  '未打',
  '已打',
  '非法日期',
  '连续 N 天',
  '每天只记首条',
  '重放不覆盖',
  '四款难度游戏（贪食蛇、俄罗斯方块、2048 与打砖块）',
  '每日一局固定以普通（`normal`）难度开局',
  '开局与结算不读取也不改写本地难度偏好',
  '玩家在每日对局中显式切档仍按共享规则写入本地偏好',
  '「共享难度契约」小节',
  '跨到次日',
  '320×640',
  '44px',
  '零网络',
  'docs/framework.md',
] as const;

/** Keywords the framework daily section must keep. */
const FRAMEWORK_KEYWORDS = [
  '`src/share/daily.ts`',
  '`DAILY_GAME_IDS`',
  '`DAILY_ROTATION_DAYS`',
  'dailyPlanFor',
  'dailySeed',
  'formatDailyDateKey',
  '`src/games/daily-start.ts`',
  'parseDailyRoute',
  '`none`',
  '`valid`',
  '`invalid`',
  '`GameStart.daily`',
  '`src/app/router.ts`',
  'dailyHref',
  '`src/app/daily-page.ts`',
  'dailyStartHref',
  '未打',
  '已打',
  '非法日期',
  '`src/share/daily-record.ts`',
  'DAILY_RECORD_STORAGE_KEY',
  '每天一条',
  '连续天数',
  '`src/share/date-key.ts`',
  '`src/share/daily.ts`',
  '`src/share/run-save.ts`',
  '`./date-key`',
  'parseDateKey',
  'isCalendarDateKey',
  '唯一实现',
  'tests/unit/date-key-dedup.test.ts',
  '[README.md](../README.md)',
] as const;

/** Relative links the README daily section must keep. */
const README_LINK_TARGETS = ['docs/framework.md'] as const;

/** Relative links the framework daily section must keep. */
const FRAMEWORK_LINK_TARGETS = ['../README.md'] as const;

/** Heading level of one Markdown heading line, or `null` when it is not one. */
function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

/** Body of one heading-delimited section, excluding the heading itself. */
function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/);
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
  const lines = text.split(/\r?\n/);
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
  return [
    ...lines.slice(0, start + 1),
    replace(body),
    ...lines.slice(end),
  ].join('\n');
}

/** Remove one section (heading and body) from a document. */
function removeSection(text: string, heading: string): string {
  const lines = text.split(/\r?\n/);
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

/** Relative Markdown link targets, ignoring anchors and absolute URLs. */
function localLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of markdown.matchAll(/\]\(([^)\s]+)\)/gu)) {
    const target = match[1];
    if (target === undefined || target === '') {
      continue;
    }
    if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/iu.test(target)) {
      continue;
    }
    const [path] = target.split('#');
    if (path !== undefined && path !== '') {
      targets.push(path);
    }
  }
  return targets;
}

/** Lines that are exactly the given heading, so duplicates are detectable. */
function headingLines(text: string, heading: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() === heading);
}

/**
 * Collect every structural problem in the two documents.
 *
 * Shared by the mutation tests: the same checker runs against mutated
 * copies, so it must fail when a required section, keyword, link or order
 * disappears.
 */
function collectProblems(readme: string, framework: string): string[] {
  const problems: string[] = [];

  const readmeHeadingCount = headingLines(readme, README_HEADING).length;
  if (readmeHeadingCount !== 1) {
    problems.push(
      `README.md 应恰好有一个「${README_HEADING}」标题，实际 ${readmeHeadingCount} 个`,
    );
  }
  const frameworkHeadingCount = headingLines(framework, FRAMEWORK_HEADING).length;
  if (frameworkHeadingCount !== 1) {
    problems.push(
      `docs/framework.md 应恰好有一个「${FRAMEWORK_HEADING}」标题，实际 ${frameworkHeadingCount} 个`,
    );
  }

  const readmeSection = sectionBody(readme, README_HEADING);
  if (readmeSection === null) {
    problems.push('README.md 缺少「## 每日一局」小节');
  } else {
    if (readmeSection.length === 0) {
      problems.push('README.md「每日一局」小节正文为空');
    }
    for (const keyword of README_KEYWORDS) {
      if (!readmeSection.includes(keyword)) {
        problems.push(`README.md「每日一局」小节缺少必需内容：${keyword}`);
      }
    }
    const targets = localLinkTargets(readmeSection);
    for (const target of README_LINK_TARGETS) {
      if (!targets.includes(target)) {
        problems.push(`README.md「每日一局」小节缺少链接：${target}`);
      }
    }
  }

  const frameworkSection = sectionBody(framework, FRAMEWORK_HEADING);
  if (frameworkSection === null) {
    problems.push('docs/framework.md 缺少「### 每日一局」小节');
  } else {
    if (frameworkSection.length === 0) {
      problems.push('docs/framework.md「每日一局」小节正文为空');
    }
    for (const keyword of FRAMEWORK_KEYWORDS) {
      if (!frameworkSection.includes(keyword)) {
        problems.push(`docs/framework.md「每日一局」小节缺少必需内容：${keyword}`);
      }
    }
    const targets = localLinkTargets(frameworkSection);
    for (const target of FRAMEWORK_LINK_TARGETS) {
      if (!targets.includes(target)) {
        problems.push(`docs/framework.md「每日一局」小节缺少链接：${target}`);
      }
    }
  }

  // README order: records section → daily section → commands section.
  const recordsIndex = readme.indexOf(README_RECORDS_HEADING);
  const dailyIndex = readme.indexOf(README_HEADING);
  const commandsIndex = readme.indexOf(README_COMMANDS_HEADING);
  if (recordsIndex < 0 || dailyIndex < 0 || commandsIndex < 0) {
    problems.push('README.md 缺少每日一局相邻小节之一，无法校验小节顺序');
  } else if (!(recordsIndex < dailyIndex && dailyIndex < commandsIndex)) {
    problems.push(
      'README.md「每日一局」小节必须位于「战绩册与本地记录」与「命令」之间',
    );
  }

  // Framework order: inside section 9, after the records section.
  const servicesSection = sectionBody(framework, FRAMEWORK_SERVICES_HEADING);
  if (servicesSection === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else {
    const frameworkRecordsIndex = servicesSection.indexOf(FRAMEWORK_RECORDS_HEADING);
    const frameworkDailyIndex = servicesSection.indexOf(FRAMEWORK_HEADING);
    if (frameworkRecordsIndex < 0 || frameworkDailyIndex < 0) {
      problems.push('docs/framework.md 第 9 节缺少每日一局相邻小节之一，无法校验小节顺序');
    } else if (!(frameworkRecordsIndex < frameworkDailyIndex)) {
      problems.push('docs/framework.md「每日一局」小节必须位于「战绩册」之后');
    }
  }

  for (const target of [...README_LINK_TARGETS, ...FRAMEWORK_LINK_TARGETS]) {
    const base = target.startsWith('../') ? 'docs' : '';
    if (!existsSync(join(ROOT, base, target))) {
      problems.push(`文档链接目标不存在：${target}`);
    }
  }

  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');
const FRAMEWORK_TEXT = readFileSync(FRAMEWORK_PATH, 'utf8');

describe('每日一局文档结构守卫', () => {
  it('README 与 docs/framework.md 都包含完整的每日一局小节', () => {
    expect(collectProblems(README_TEXT, FRAMEWORK_TEXT)).toEqual([]);
  });

  it('README 在战绩册与命令之间新增每日一局小节', () => {
    const recordsIndex = README_TEXT.indexOf(README_RECORDS_HEADING);
    const dailyIndex = README_TEXT.indexOf(README_HEADING);
    const commandsIndex = README_TEXT.indexOf(README_COMMANDS_HEADING);
    expect(recordsIndex).toBeGreaterThanOrEqual(0);
    expect(dailyIndex).toBeGreaterThan(recordsIndex);
    expect(commandsIndex).toBeGreaterThan(dailyIndex);
    expect(headingLines(README_TEXT, README_HEADING)).toHaveLength(1);
  });

  it('framework 第 9 节在战绩册之后新增每日一局小节', () => {
    const services = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_SERVICES_HEADING);
    expect(services).not.toBeNull();
    const text = services ?? '';
    const recordsIndex = text.indexOf(FRAMEWORK_RECORDS_HEADING);
    const dailyIndex = text.indexOf(FRAMEWORK_HEADING);
    expect(recordsIndex).toBeGreaterThanOrEqual(0);
    expect(dailyIndex).toBeGreaterThan(recordsIndex);
    expect(headingLines(FRAMEWORK_TEXT, FRAMEWORK_HEADING)).toHaveLength(1);
  });

  it('framework 每日一局小节说明共享日期键模块与三个调用方', () => {
    const frameworkSection = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING) ?? '';
    expect(frameworkSection).toContain('`src/share/date-key.ts`');
    expect(frameworkSection).toContain('`./date-key`');
    expect(frameworkSection).toContain('parseDateKey');
    expect(frameworkSection).toContain('isCalendarDateKey');
    expect(frameworkSection).toContain('唯一实现');
    expect(frameworkSection).toContain('tests/unit/date-key-dedup.test.ts');
    for (const caller of [
      '`src/share/daily.ts`',
      '`src/share/daily-record.ts`',
      '`src/share/run-save.ts`',
    ]) {
      expect(frameworkSection).toContain(caller);
    }
  });

  it('README 与 framework 的每日一局小节互相链接', () => {
    const readmeSection = sectionBody(README_TEXT, README_HEADING) ?? '';
    expect(readmeSection).toContain('docs/framework.md');
    expect(readmeSection).toContain('「每日一局」');

    const frameworkSection = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING) ?? '';
    expect(frameworkSection).toContain('[README.md](../README.md)');
    expect(frameworkSection).toContain('「每日一局」');
  });

  it('README 的 test:e2e:webkit 命令行注明每日一局覆盖', () => {
    const rows = README_TEXT.split(/\r?\n/).filter((line) =>
      line.startsWith('| `npm run test:e2e:webkit` |'),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('每日一局');
    expect(rows[0]).toContain('#/daily');
  });

  it('README 每日一局小节的必需仓库内链接都存在', () => {
    const section = sectionBody(README_TEXT, README_HEADING) ?? '';
    const targets = localLinkTargets(section).filter((target) =>
      README_LINK_TARGETS.includes(target as (typeof README_LINK_TARGETS)[number]),
    );
    expect(targets).toEqual(expect.arrayContaining([...README_LINK_TARGETS]));
    for (const target of README_LINK_TARGETS) {
      expect(existsSync(join(ROOT, target)), `链接目标不存在：${target}`).toBe(true);
    }
  });

  it('删掉 README 或 framework 的每日一局小节后守卫失败', () => {
    const withoutReadme = collectProblems(
      removeSection(README_TEXT, README_HEADING),
      FRAMEWORK_TEXT,
    );
    expect(withoutReadme).toEqual(
      expect.arrayContaining([expect.stringContaining('README.md 缺少「## 每日一局」小节')]),
    );

    const withoutFramework = collectProblems(
      README_TEXT,
      removeSection(FRAMEWORK_TEXT, FRAMEWORK_HEADING),
    );
    expect(withoutFramework).toEqual(
      expect.arrayContaining([
        expect.stringContaining('docs/framework.md 缺少「### 每日一局」小节'),
      ]),
    );
  });

  it('逐项删除 README 必需关键词后守卫都会失败', () => {
    for (const keyword of README_KEYWORDS) {
      const mutated = replaceSectionBody(README_TEXT, README_HEADING, (body) =>
        body.split(keyword).join(''),
      );
      const problems = collectProblems(mutated, FRAMEWORK_TEXT);
      expect(
        problems,
        `删除 README 关键词「${keyword}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('README.md「每日一局」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('弱化 README 每日一局难度说明后守卫失败', () => {
    const weakeningCases = [
      {
        label: '缩小四款难度游戏范围',
        from: '四款难度游戏（贪食蛇、俄罗斯方块、2048 与打砖块）',
        to: '部分游戏',
      },
      {
        label: '把固定普通难度改成按本地偏好',
        from: '每日一局固定以普通（`normal`）难度开局',
        to: '每日一局按本地难度偏好开局',
      },
      {
        label: '把不读取也不改写改成读取并改写',
        from: '开局与结算不读取也不改写本地难度偏好',
        to: '开局与结算读取并改写本地难度偏好',
      },
      {
        label: '只保留不读取而删掉不改写',
        from: '开局与结算不读取也不改写本地难度偏好',
        to: '开局与结算不读取本地难度偏好',
      },
      {
        label: '把开局与结算限定弱化为整局',
        from: '开局与结算不读取也不改写本地难度偏好',
        to: '整局不读取也不改写本地难度偏好',
      },
      {
        label: '删掉玩家显式切档仍写入本地偏好的例外',
        from: '玩家在每日对局中显式切档仍按共享规则写入本地偏好',
        to: '玩家在每日对局中不能切档',
      },
      {
        label: '把共享难度契约链接改成每日一局链接',
        from: '「共享难度契约」小节',
        to: '「每日一局」小节',
      },
    ] as const;

    for (const { label, from, to } of weakeningCases) {
      const mutated = replaceSectionBody(README_TEXT, README_HEADING, (body) => {
        expect(body, `README 每日一局小节缺少待弱化片段：${from}`).toContain(from);
        return body.split(from).join(to);
      });
      const problems = collectProblems(mutated, FRAMEWORK_TEXT);
      expect(
        problems,
        `弱化 README 每日一局难度说明（${label}）后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('README.md「每日一局」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('逐项删除 framework 必需关键词后守卫都会失败', () => {
    for (const keyword of FRAMEWORK_KEYWORDS) {
      const mutated = replaceSectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING, (body) =>
        body.split(keyword).join(''),
      );
      const problems = collectProblems(README_TEXT, mutated);
      expect(
        problems,
        `删除 framework 关键词「${keyword}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('docs/framework.md「每日一局」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('删除 README 必需链接后守卫失败', () => {
    for (const target of README_LINK_TARGETS) {
      const mutated = replaceSectionBody(README_TEXT, README_HEADING, (body) =>
        body.split(target).join('missing-link'),
      );
      const problems = collectProblems(mutated, FRAMEWORK_TEXT);
      expect(
        problems,
        `删除 README 链接「${target}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('README.md「每日一局」小节缺少链接'),
        ]),
      );
    }
  });

  it('删除 framework 必需链接后守卫失败', () => {
    for (const target of FRAMEWORK_LINK_TARGETS) {
      const mutated = replaceSectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING, (body) =>
        body.split(target).join('missing-link'),
      );
      const problems = collectProblems(README_TEXT, mutated);
      expect(
        problems,
        `删除 framework 链接「${target}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('docs/framework.md「每日一局」小节缺少链接'),
        ]),
      );
    }
  });

  it('把 README 每日一局小节移到命令之后时守卫失败', () => {
    const section = sectionBody(README_TEXT, README_HEADING);
    expect(section).not.toBeNull();
    const without = removeSection(README_TEXT, README_HEADING);
    const reordered = `${without.trimEnd()}\n\n${README_HEADING}\n\n${section ?? ''}\n`;
    const problems = collectProblems(reordered, FRAMEWORK_TEXT);
    expect(problems).toEqual(
      expect.arrayContaining([expect.stringContaining('必须位于')]),
    );
  });

  it('把 framework 每日一局小节移到战绩册之前时守卫失败', () => {
    const section = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING);
    expect(section).not.toBeNull();
    const without = removeSection(FRAMEWORK_TEXT, FRAMEWORK_HEADING);
    const reordered = replaceSectionBody(
      without,
      FRAMEWORK_SERVICES_HEADING,
      (body) => `${FRAMEWORK_HEADING}\n\n${section ?? ''}\n\n${body}`,
    );
    const problems = collectProblems(README_TEXT, reordered);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('docs/framework.md「每日一局」小节必须位于「战绩册」之后'),
      ]),
    );
  });
});
