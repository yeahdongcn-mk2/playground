import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the GitHub Pages deployment contract in README.md and
 * docs/framework.md (Issue #1049, work0-t1).
 *
 * Both documents repeat the same deployment facts, but this guard never
 * snapshots either whole file: it slices README's deployment section and
 * framework's 13.1 subsection out first. A fact deleted from one document
 * therefore cannot hide behind the same words in an unrelated section or in
 * the other document. The mutation cases at the bottom run the same checker
 * against edited copies, so a checker that silently stops checking cannot
 * pass.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');

const README_VERIFICATION = '## 验证';
const README_HEADING = '## 部署（GitHub Pages）';
const FRAMEWORK_SECTION_HEADING = '## 13. 环境与命令';
const FRAMEWORK_HEADING = '### 13.1 GitHub Pages 部署';
const FRAMEWORK_NEXT_SECTION = '## 14. 性能与已知限制';

const SITE_URL = 'https://yeahdongcn-mk2.github.io/playground/';
const WORKFLOW_PATH = '.github/workflows/deploy-pages.yml';
const BUILD_COMMAND = 'PAGES_BASE_PATH=/playground/ npm run build';
const CHECK_COMMAND =
  'PAGES_BASE_PATH=/playground/ node scripts/check-pages-build.mjs --dist dist';
const NOT_FOUND = 'Not Found: Ensure GitHub Pages has been enabled';

/** Wording that would wrongly present the Pages site as already available. */
const ONLINE_CLAIMS =
  /(?:已(?:经)?|现已|当前|目前|现在)(?:在线|上线|发布|部署|可用|可访问)|站点(?:发布在|已上线|已经上线|现已上线|当前在线|目前在线|现在在线)/u;

interface Fact {
  readonly label: string;
  /** Literal both documents must carry inside their deployment section. */
  readonly term: string;
}

/**
 * The shared deployment contract. The order mirrors the documents: public
 * URL, trigger and workflow, the copyable build/check commands and their base,
 * the one manual prerequisite with its 404 failure mode, and the post-enable
 * verification steps.
 */
const DEPLOY_FACTS: readonly Fact[] = [
  { label: '公开地址', term: SITE_URL },
  { label: 'push 到 main 的触发方式', term: 'push 到 `main`' },
  { label: 'workflow 路径', term: WORKFLOW_PATH },
  { label: 'PAGES_BASE_PATH 构建命令', term: BUILD_COMMAND },
  { label: 'PAGES_BASE_PATH 校验命令', term: CHECK_COMMAND },
  { label: 'base 决定方式', term: 'base 只由 `PAGES_BASE_PATH` 决定' },
  { label: 'Vite base 接线', term: 'vite.config.ts' },
  {
    label: 'PWA manifest 适配',
    term: 'manifest、precache 清单与 Service Worker 注册',
  },
  { label: 'PWA precache 适配', term: 'precache' },
  { label: 'Service Worker 注册适配', term: 'Service Worker' },
  { label: '人工 Settings 前置', term: 'Settings → Pages → Source' },
  { label: 'GitHub Actions 来源', term: '「GitHub Actions」' },
  { label: '唯一人工前置口径', term: '唯一人工前置' },
  { label: 'deploy action', term: 'actions/deploy-pages@v4' },
  { label: '未开通时的 404', term: 'HTTP 404' },
  { label: '404 原文', term: NOT_FOUND },
  { label: '失败变红', term: '失败变红' },
  { label: '不静默跳过', term: '不静默跳过' },
  { label: 'gh run list 复核命令', term: 'gh run list --workflow deploy-pages.yml' },
  { label: 'gh run view 复核命令', term: 'gh run view <run-id> --log' },
  { label: '六款游戏复核', term: '六款游戏' },
  { label: '断网冷启动复核', term: '断网冷启动' },
  { label: '连续两次部署复核', term: '连续两次' },
  { label: '开通后可用口径', term: 'Pages 开通后可用' },
];

/**
 * Independent copy of the expected fact labels.
 *
 * The mutation test below iterates `DEPLOY_FACTS`, so without this list
 * deleting a fact entry would silently delete both its assertion and its
 * mutation. Shrinking the contract therefore requires editing two places on
 * purpose.
 */
const EXPECTED_FACT_LABELS = [
  '公开地址',
  'push 到 main 的触发方式',
  'workflow 路径',
  'PAGES_BASE_PATH 构建命令',
  'PAGES_BASE_PATH 校验命令',
  'base 决定方式',
  'Vite base 接线',
  'PWA manifest 适配',
  'PWA precache 适配',
  'Service Worker 注册适配',
  '人工 Settings 前置',
  'GitHub Actions 来源',
  '唯一人工前置口径',
  'deploy action',
  '未开通时的 404',
  '404 原文',
  '失败变红',
  '不静默跳过',
  'gh run list 复核命令',
  'gh run view 复核命令',
  '六款游戏复核',
  '断网冷启动复核',
  '连续两次部署复核',
  '开通后可用口径',
] as const;

/** The deployment heading each document must carry. */
function documentHeading(name: string): string {
  return name === 'README.md' ? README_HEADING : FRAMEWORK_HEADING;
}

interface HeadingEntry {
  readonly index: number;
  readonly level: number;
  readonly title: string;
}

/** Heading level of one Markdown heading line, or `null` when it is not one. */
function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

/**
 * Heading entries in document order, ignoring heading-looking lines inside
 * fenced code blocks such as the copyable bash commands.
 */
function headingEntries(lines: string[]): HeadingEntry[] {
  const entries: HeadingEntry[] = [];
  let inFence = false;
  for (const [index, line] of lines.entries()) {
    if (line.trim().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const level = headingLevel(line);
    if (level === null) {
      continue;
    }
    entries.push({
      index,
      level,
      title: line.trim().slice(level).trim(),
    });
  }
  return entries;
}

/** Body of one heading-delimited section, excluding the heading itself. */
function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/u);
  const entries = headingEntries(lines);
  const start = entries.findIndex(
    (entry) => lines[entry.index]?.trim() === heading,
  );
  const target = entries[start];
  if (start === -1 || target === undefined) {
    return null;
  }
  const next = entries
    .slice(start + 1)
    .find((entry) => entry.level <= target.level);
  const end = next?.index ?? lines.length;
  return lines.slice(target.index + 1, end).join('\n').trim();
}

/** Every level-2 heading title in document order, ignoring fenced code. */
function level2Headings(text: string): string[] {
  return headingEntries(text.split(/\r?\n/u))
    .filter((entry) => entry.level === 2)
    .map((entry) => entry.title);
}

/** Number of non-overlapping occurrences of one literal in text. */
function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** Replace every occurrence of one literal, failing when it is absent. */
function replaceTerm(text: string, term: string, replacement: string): string {
  if (!text.includes(term)) {
    throw new Error(`找不到要改写的文本：${term}`);
  }
  return text.split(term).join(replacement);
}

/**
 * Collect every structural problem in the two documents.
 *
 * Shared by the mutation tests: the same checker runs against edited copies,
 * so it must fail when a required section, fact or the "available once Pages
 * is enabled" wording disappears.
 */
function collectProblems(readme: string, framework: string): string[] {
  const problems: string[] = [];
  const documents = [
    { name: 'README.md', text: readme, heading: README_HEADING },
    { name: 'docs/framework.md', text: framework, heading: FRAMEWORK_HEADING },
  ] as const;

  for (const document of documents) {
    const count = occurrences(document.text, document.heading);
    if (count === 0) {
      problems.push(`${document.name} 缺少「${document.heading}」小节`);
      continue;
    }
    if (count > 1) {
      problems.push(
        `${document.name} 应有且仅有一个「${document.heading}」小节，实际 ${count} 个`,
      );
      continue;
    }

    const section = sectionBody(document.text, document.heading) ?? '';
    for (const fact of DEPLOY_FACTS) {
      if (!section.includes(fact.term)) {
        problems.push(
          `${document.name}「${document.heading}」缺少${fact.label}：${fact.term}`,
        );
      }
    }
    if (ONLINE_CLAIMS.test(section)) {
      problems.push(
        `${document.name}「${document.heading}」不应声称站点已经在线，必须写成「Pages 开通后可用」`,
      );
    }
  }

  return problems;
}

/** The deployment section body of one document, or `''` when it is missing. */
function deploymentSection(name: string, text: string): string {
  return sectionBody(text, documentHeading(name)) ?? '';
}

/** Run the checker with only one of the two documents replaced. */
function problemsWith(name: string, mutated: string): string[] {
  return name === 'README.md'
    ? collectProblems(mutated, FRAMEWORK)
    : collectProblems(README, mutated);
}

describe('GitHub Pages 部署文档守卫', () => {
  it('README 与 docs/framework.md 都记录同一套部署事实', () => {
    expect(collectProblems(README, FRAMEWORK)).toEqual([]);
  });

  it('mutation 自测不会因为删掉 fact 条目而消失', () => {
    expect(DEPLOY_FACTS.map((fact) => fact.label)).toEqual([
      ...EXPECTED_FACT_LABELS,
    ]);
  });

  it('README 的部署小节紧跟「验证」的全部 ### 子小节之后、位于「已知限制」之前', () => {
    const headings = level2Headings(README);
    const deploymentIndex = headings.indexOf('部署（GitHub Pages）');
    const verificationIndex = headings.indexOf('验证');
    const knownLimitationsIndex = headings.indexOf('已知限制');

    expect(deploymentIndex, 'README 缺少「## 部署（GitHub Pages）」小节').toBeGreaterThan(
      -1,
    );
    expect(verificationIndex, 'README 缺少「## 验证」小节').toBeGreaterThan(-1);
    expect(
      knownLimitationsIndex,
      'README 缺少「## 已知限制」小节',
    ).toBeGreaterThan(deploymentIndex);
    expect(
      headings[deploymentIndex - 1],
      '部署小节必须直接位于「## 验证」之后，不能插进验证与它的 ### 子小节之间',
    ).toBe('验证');
    expect(
      headings.at(-1),
      '「## 快速开始」仍应是 README 最后一个二级小节',
    ).toBe('快速开始');

    const lines = README.split('\n');
    const verificationLine = lines.findIndex(
      (line) => line.trim() === README_VERIFICATION,
    );
    const deploymentLine = lines.findIndex(
      (line) => line.trim() === README_HEADING,
    );
    const between = lines.slice(verificationLine + 1, deploymentLine);
    const betweenHeadings = headingEntries(between);
    expect(
      betweenHeadings.filter((entry) => entry.level === 3).length,
      '部署小节插到了「## 验证」与它的 ### 子小节之间',
    ).toBeGreaterThan(0);
    expect(
      betweenHeadings.some((entry) => entry.level <= 2),
      '「## 验证」与部署小节之间不应再出现其它二级小节',
    ).toBe(false);
    expect(
      headingEntries(
        (sectionBody(README, README_HEADING) ?? '').split(/\r?\n/u),
      ).some((entry) => entry.level === 3),
      '部署小节不能吞掉「## 验证」的 ### 子小节',
    ).toBe(false);
  });

  it('framework 的 13.1 部署小节是第 13 节最后一个子小节', () => {
    const lines = FRAMEWORK.split('\n');
    const sectionLine = lines.findIndex(
      (line) => line.trim() === FRAMEWORK_SECTION_HEADING,
    );
    const deploymentLine = lines.findIndex(
      (line) => line.trim() === FRAMEWORK_HEADING,
    );
    const nextSectionLine = lines.findIndex(
      (line) => line.trim() === FRAMEWORK_NEXT_SECTION,
    );

    expect(sectionLine, 'docs/framework.md 缺少第 13 节').toBeGreaterThan(-1);
    expect(
      deploymentLine,
      'docs/framework.md 缺少「### 13.1 GitHub Pages 部署」小节',
    ).toBeGreaterThan(sectionLine);
    expect(
      nextSectionLine,
      'docs/framework.md 缺少第 14 节',
    ).toBeGreaterThan(deploymentLine);
    expect(
      occurrences(FRAMEWORK, FRAMEWORK_HEADING),
      '13.1 部署小节应恰好出现一次',
    ).toBe(1);
    expect(
      headingEntries(lines.slice(deploymentLine + 1, nextSectionLine)).some(
        (entry) => entry.level === 3,
      ),
      '13.1 应是第 13 节最后一个子小节',
    ).toBe(false);
  });

  it('workflow 相对链接在两份文档中都按所在目录解析', () => {
    expect(
      deploymentSection('README.md', README),
      'README 的 workflow 链接应相对仓库根目录',
    ).toContain(`](${WORKFLOW_PATH})`);
    expect(
      deploymentSection('docs/framework.md', FRAMEWORK),
      'framework 的 workflow 链接应相对 docs/ 目录',
    ).toContain(`](../${WORKFLOW_PATH})`);
    expect(
      existsSync(join(ROOT, WORKFLOW_PATH)),
      `workflow 文件不存在：${WORKFLOW_PATH}`,
    ).toBe(true);
  });

  it('不复述站点已经在线，只写「Pages 开通后可用」', () => {
    for (const [name, text] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      const section = deploymentSection(name, text);
      expect(section, `${name} 的部署小节为空`).not.toBe('');
      expect(section, `${name} 不应出现「已在线」类措辞`).not.toMatch(ONLINE_CLAIMS);
      expect(section, `${name} 应写明「Pages 开通后可用」`).toContain(
        'Pages 开通后可用',
      );
    }
  });

  it('改掉任一侧的部署小节标题后守卫都会失败', () => {
    for (const [name, document] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      const mutated = replaceTerm(
        document,
        documentHeading(name),
        '已删除的小节',
      );
      const problems = problemsWith(name, mutated);
      expect(
        problems,
        `${name} 改掉小节标题后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([expect.stringContaining('缺少「')]),
      );
    }
  });

  it('删掉或改写任一项事实后守卫都会失败', () => {
    for (const [name, document] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const fact of DEPLOY_FACTS) {
        const mutated = replaceTerm(document, fact.term, '（已删除）');
        const problems = problemsWith(name, mutated);
        expect(
          problems,
          `${name} 改写「${fact.label}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(`缺少${fact.label}：`),
          ]),
        );
      }
    }
  });

  it('事实被移到部署小节之外后守卫会失败（只认小节内文字）', () => {
    for (const [name, document] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      const heading = documentHeading(name);
      const mutated = document
        .split(BUILD_COMMAND)
        .join('（已删除）')
        .replace(heading, `${BUILD_COMMAND}\n\n${heading}`);
      const problems = problemsWith(name, mutated);
      expect(
        problems,
        `${name} 把构建命令移到部署小节外后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('缺少PAGES_BASE_PATH 构建命令：'),
        ]),
      );
    }
  });

  it('把「已在线」写回任一侧后守卫都会失败', () => {
    for (const [name, document] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const claim of [
        '站点现已在线。',
        '站点已上线。',
        '站点目前在线。',
        '站点已可用。',
        '站点发布在 <https://example.com/>。',
      ]) {
        const mutated = document.replace(
          documentHeading(name),
          `${documentHeading(name)}\n\n${claim}`,
        );
        const problems = problemsWith(name, mutated);
        expect(
          problems,
          `${name} 加上「${claim}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining('不应声称站点已经在线'),
          ]),
        );
      }
    }
  });
});
