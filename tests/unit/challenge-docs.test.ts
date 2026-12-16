import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the challenge-link user and implementation docs
 * (Issue #750, final docs subtask).
 *
 * The user-facing README section and the `docs/framework.md` section are
 * checked by parsing their section bodies, not by snapshotting either whole
 * file. Every required paragraph is represented by a list of keywords: if a
 * later edit deletes the section or any required keyword, the guard fails and
 * names the missing item. The mutation tests at the bottom run the same
 * checker against deliberately edited copies, so a checker that silently
 * stops checking cannot pass.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const README_HEADING = '## 挑战链接';
const FRAMEWORK_HEADING = '### 挑战链接';

/** README neighbours: the challenge section sits between these two sections. */
const README_SAVE_HEADING = '## 保存战报与只读深链';
const README_RECORDS_HEADING = '## 战绩册与本地记录';

/** Framework neighbours: inside section 9, after the report-card section. */
const FRAMEWORK_SERVICES_HEADING = '## 9. 共享服务';
const FRAMEWORK_REPORT_HEADING =
  '### 战报卡与深链（`src/share/` 与 `src/app/report-page.ts`）';
const FRAMEWORK_RECORDS_HEADING =
  '### 战绩册（`src/share/report-history.ts` 与 `src/app/records-page.ts`）';

/** Keywords the README challenge section must keep. */
const README_KEYWORDS = [
  '六款完整游戏',
  '`snake`',
  '`tetris`',
  '`2048`',
  '`breakout`',
  '`minesweeper`',
  '`zhen-sha`',
  '`#/games/<id>?challenge=<code>`',
  '`CHALLENGE_LINK_VERSION = 1`',
  '`CHALLENGE_LINK_MAX_CODE_LENGTH = 1024`',
  '64 个 UTF-16 单元',
  '空 code',
  '损坏 code',
  '非挑战游戏',
  '跨游戏 code',
  '普通随机开局',
  '`challenge-notice`',
  '扫雷是唯一 lower-is-better',
  '越小越好',
  '四款难度游戏（贪食蛇、俄罗斯方块、2048 与打砖块）',
  '挑战链接携带并固定该局难度（简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档）',
  '打开后按链接档位开局与重开且不覆盖本地难度偏好',
  '玩家在挑战对局中显式切档仍按共享规则写入本地偏好',
  '结算后发出的挑战链接携带实际进行档位',
  '「共享难度契约」小节',
  'docs/challenge-link-test.md',
  'evidence/plan-751',
  'docs/screenshots/README.md',
  '挑战结果 Before/After 来源',
  'docs/framework.md',
] as const;

/** Keywords the framework challenge section must keep. */
const FRAMEWORK_KEYWORDS = [
  '`src/share/challenge-link.ts`',
  '`#/games/<id>?challenge=<code>`',
  '`CHALLENGE_LINK_VERSION` 为 1',
  '`CHALLENGE_LINK_MAX_CODE_LENGTH`（1024）',
  '版本化 JSON',
  '无填充 base64url',
  'UTF-8',
  '固定顺序',
  '`TypeError`',
  '`ChallengeLinkErrorCode`',
  '`ChallengeStartConfig`',
  '`difficulty`',
  '`board`',
  '5–30',
  '首击安全',
  'parseChallengeRoute',
  '`none`',
  '`valid`',
  '`invalid`',
  '`unsupported-game`',
  '`empty-code`',
  '`malformed-code`',
  '`game-mismatch`',
  '`src/share/challenge-contract.ts`',
  '`CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME`',
  '`lower-is-better`',
  '[README.md](../README.md)',
] as const;

/** Relative links the README challenge section must keep. */
const README_LINK_TARGETS = [
  'docs/challenge-link-test.md',
  'docs/screenshots/README.md',
  'evidence/plan-751/README.md',
  'docs/framework.md',
] as const;

/** Relative links the framework challenge section must keep. */
const FRAMEWORK_LINK_TARGETS = ['../README.md'] as const;

/** Heading level of one Markdown heading line, or `null` when it is not one. */
function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

/**
 * Body of one heading-delimited section, excluding the heading itself.
 *
 * The section ends at the next heading of the same or a higher level, so a
 * level-3 framework section stops at the next level-3 heading or at the next
 * level-2 chapter. Returns `null` when the heading is absent.
 */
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
  const rebuilt = [
    ...lines.slice(0, start + 1),
    replace(body),
    ...lines.slice(end),
  ];
  return rebuilt.join('\n');
}

/** Remove one section (heading and body) from a document. */
function removeSection(text: string, heading: string): string {
  const body = sectionBody(text, heading);
  if (body === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  const index = text.indexOf(heading);
  const bodyStart = index + heading.length;
  return text.slice(0, index) + text.slice(bodyStart + body.length);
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
 * Exported for the mutation tests: the same checker runs against mutated
 * copies, so it must fail when a required section or keyword disappears.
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
    problems.push('README.md 缺少「## 挑战链接」小节');
  } else {
    if (readmeSection.length === 0) {
      problems.push('README.md「挑战链接」小节正文为空');
    }
    for (const keyword of README_KEYWORDS) {
      if (!readmeSection.includes(keyword)) {
        problems.push(`README.md「挑战链接」小节缺少必需内容：${keyword}`);
      }
    }
    const targets = localLinkTargets(readmeSection);
    for (const target of README_LINK_TARGETS) {
      if (!targets.includes(target)) {
        problems.push(`README.md「挑战链接」小节缺少链接：${target}`);
      }
    }
  }

  const frameworkSection = sectionBody(framework, FRAMEWORK_HEADING);
  if (frameworkSection === null) {
    problems.push('docs/framework.md 缺少「### 挑战链接」小节');
  } else {
    if (frameworkSection.length === 0) {
      problems.push('docs/framework.md「挑战链接」小节正文为空');
    }
    for (const keyword of FRAMEWORK_KEYWORDS) {
      if (!frameworkSection.includes(keyword)) {
        problems.push(`docs/framework.md「挑战链接」小节缺少必需内容：${keyword}`);
      }
    }
    const targets = localLinkTargets(frameworkSection);
    for (const target of FRAMEWORK_LINK_TARGETS) {
      if (!targets.includes(target)) {
        problems.push(`docs/framework.md「挑战链接」小节缺少链接：${target}`);
      }
    }
  }

  // README order: save-report section → challenge section → records section.
  const saveIndex = readme.indexOf(README_SAVE_HEADING);
  const challengeIndex = readme.indexOf(README_HEADING);
  const recordsIndex = readme.indexOf(README_RECORDS_HEADING);
  if (saveIndex < 0 || challengeIndex < 0 || recordsIndex < 0) {
    problems.push('README.md 缺少挑战链接相邻小节之一，无法校验小节顺序');
  } else if (!(saveIndex < challengeIndex && challengeIndex < recordsIndex)) {
    problems.push(
      'README.md「挑战链接」小节必须位于「保存战报与只读深链」与「战绩册与本地记录」之间',
    );
  }

  // Framework order: inside section 9, after the report-card section.
  const servicesSection = sectionBody(framework, FRAMEWORK_SERVICES_HEADING);
  if (servicesSection === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else {
    const reportIndex = servicesSection.indexOf(FRAMEWORK_REPORT_HEADING);
    const frameworkChallengeIndex = servicesSection.indexOf(FRAMEWORK_HEADING);
    const frameworkRecordsIndex = servicesSection.indexOf(FRAMEWORK_RECORDS_HEADING);
    if (
      reportIndex < 0 ||
      frameworkChallengeIndex < 0 ||
      frameworkRecordsIndex < 0
    ) {
      problems.push('docs/framework.md 第 9 节缺少挑战链接相邻小节之一，无法校验小节顺序');
    } else if (
      !(reportIndex < frameworkChallengeIndex &&
        frameworkChallengeIndex < frameworkRecordsIndex)
    ) {
      problems.push(
        'docs/framework.md「挑战链接」小节必须位于「战报卡与深链」之后、「战绩册」之前',
      );
    }
  }

  for (const target of [...README_LINK_TARGETS, ...FRAMEWORK_LINK_TARGETS]) {
    const base = target.startsWith('../')
      ? 'docs'
      : '';
    if (!existsSync(join(ROOT, base, target))) {
      problems.push(`文档链接目标不存在：${target}`);
    }
  }

  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');
const FRAMEWORK_TEXT = readFileSync(FRAMEWORK_PATH, 'utf8');

describe('挑战链接文档结构守卫', () => {
  it('README 与 docs/framework.md 都包含完整的挑战链接小节', () => {
    expect(collectProblems(README_TEXT, FRAMEWORK_TEXT)).toEqual([]);
  });

  it('README 在保存战报与战绩册之间新增挑战链接小节', () => {
    const saveIndex = README_TEXT.indexOf(README_SAVE_HEADING);
    const challengeIndex = README_TEXT.indexOf(README_HEADING);
    const recordsIndex = README_TEXT.indexOf(README_RECORDS_HEADING);
    expect(saveIndex).toBeGreaterThanOrEqual(0);
    expect(challengeIndex).toBeGreaterThan(saveIndex);
    expect(recordsIndex).toBeGreaterThan(challengeIndex);
    expect(headingLines(README_TEXT, README_HEADING)).toHaveLength(1);
  });

  it('framework 第 9 节在战报卡之后新增挑战链接小节', () => {
    const services = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_SERVICES_HEADING);
    expect(services).not.toBeNull();
    const text = services ?? '';
    const reportIndex = text.indexOf(FRAMEWORK_REPORT_HEADING);
    const challengeIndex = text.indexOf(FRAMEWORK_HEADING);
    const recordsIndex = text.indexOf(FRAMEWORK_RECORDS_HEADING);
    expect(reportIndex).toBeGreaterThanOrEqual(0);
    expect(challengeIndex).toBeGreaterThan(reportIndex);
    expect(recordsIndex).toBeGreaterThan(challengeIndex);
    expect(headingLines(FRAMEWORK_TEXT, FRAMEWORK_HEADING)).toHaveLength(1);
  });

  it('README 与 framework 的挑战链接小节互相链接', () => {
    const readmeSection = sectionBody(README_TEXT, README_HEADING) ?? '';
    expect(readmeSection).toContain('docs/framework.md');
    expect(readmeSection).toContain('「挑战链接」');

    const frameworkSection = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING) ?? '';
    expect(frameworkSection).toContain('[README.md](../README.md)');
    expect(frameworkSection).toContain('「挑战链接」');
  });

  it('README 挑战链接小节的所有仓库内链接都存在', () => {
    const section = sectionBody(README_TEXT, README_HEADING) ?? '';
    const targets = localLinkTargets(section).filter((target) =>
      README_LINK_TARGETS.includes(target as (typeof README_LINK_TARGETS)[number]),
    );
    expect(targets).toEqual(expect.arrayContaining([...README_LINK_TARGETS]));
    for (const target of README_LINK_TARGETS) {
      expect(existsSync(join(ROOT, target)), `链接目标不存在：${target}`).toBe(true);
    }
  });

  it('删掉 README 或 framework 的挑战链接小节后守卫失败', () => {
    const withoutReadme = collectProblems(
      removeSection(README_TEXT, README_HEADING),
      FRAMEWORK_TEXT,
    );
    expect(withoutReadme).toEqual(
      expect.arrayContaining([expect.stringContaining('README.md 缺少「## 挑战链接」小节')]),
    );

    const withoutFramework = collectProblems(
      README_TEXT,
      removeSection(FRAMEWORK_TEXT, FRAMEWORK_HEADING),
    );
    expect(withoutFramework).toEqual(
      expect.arrayContaining([expect.stringContaining('docs/framework.md 缺少「### 挑战链接」小节')]),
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
          expect.stringContaining('README.md「挑战链接」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('弱化 README 挑战链接难度说明后守卫失败', () => {
    const weakeningCases = [
      {
        label: '缩小四款难度游戏范围',
        from: '四款难度游戏（贪食蛇、俄罗斯方块、2048 与打砖块）',
        to: '部分游戏',
      },
      {
        label: '把固定难度与三档弱化为只携带难度',
        from: '挑战链接携带并固定该局难度（简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档）',
        to: '挑战链接携带该局难度',
      },
      {
        label: '删掉重开也按链接档位',
        from: '打开后按链接档位开局与重开',
        to: '打开后按链接档位开局',
      },
      {
        label: '把不覆盖本地难度偏好改成覆盖',
        from: '打开后按链接档位开局与重开且不覆盖本地难度偏好',
        to: '打开后按链接档位开局与重开且覆盖本地难度偏好',
      },
      {
        label: '删掉玩家显式切档仍写入本地偏好的例外',
        from: '玩家在挑战对局中显式切档仍按共享规则写入本地偏好',
        to: '玩家在挑战对局中不能切档',
      },
      {
        label: '把结算链接携带实际进行档位改成默认档位',
        from: '结算后发出的挑战链接携带实际进行档位',
        to: '结算后发出的挑战链接固定为默认档位',
      },
    ] as const;

    for (const { label, from, to } of weakeningCases) {
      const mutated = replaceSectionBody(README_TEXT, README_HEADING, (body) => {
        expect(body, `README 挑战链接小节缺少待弱化片段：${from}`).toContain(from);
        return body.split(from).join(to);
      });
      const problems = collectProblems(mutated, FRAMEWORK_TEXT);
      expect(
        problems,
        `弱化 README 挑战链接难度说明（${label}）后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('README.md「挑战链接」小节缺少必需内容'),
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
          expect.stringContaining('docs/framework.md「挑战链接」小节缺少必需内容'),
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
          expect.stringContaining('README.md「挑战链接」小节缺少链接'),
        ]),
      );
    }
  });

  it('把 README 挑战链接小节移到战绩册之后时守卫失败', () => {
    const section = sectionBody(README_TEXT, README_HEADING);
    expect(section).not.toBeNull();
    const without = removeSection(README_TEXT, README_HEADING);
    const reordered = `${without.trimEnd()}\n\n${README_HEADING}\n\n${section ?? ''}\n`;
    const problems = collectProblems(reordered, FRAMEWORK_TEXT);
    expect(problems).toEqual(
      expect.arrayContaining([expect.stringContaining('必须位于')]),
    );
  });
});
