import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  NON_VISUAL_DECLARATION_PREFIX,
  NON_VISUAL_DECLARATION_SYNTAX,
  NON_VISUAL_SRC_TEST_PAIRS,
  validatePrEvidenceNonVisualDeclarations,
} from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Documentation guard for the PR evidence non-visual declaration contract
 * (#2106/t2).
 *
 * The declaration grammar and allow-list live in
 * `scripts/lib/pr-evidence-links.mjs`; AGENTS.md §5 and the README
 * `pr-evidence-links` explanation must state the same syntax, allow-list
 * constraints, failure boundaries and Before/After evidence limits. The
 * checker below reads only the two tracked Markdown files and pins every fact
 * to the library's exported constants and validator issue codes, so a drift in
 * either document or constant fails here instead of silently shipping.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIBRARY_PATH = 'scripts/lib/pr-evidence-links.mjs';
const AGENTS_PATH = 'AGENTS.md';
const README_PATH = 'README.md';
const AGENTS_HEADING = '## 5. PR 描述证据链接固定到 commit SHA 或 main（强制）';
const README_HEADING = '### PR 证据门禁与非视觉改动声明';

const AGENTS = readFileSync(join(ROOT, AGENTS_PATH), 'utf8');
const README = readFileSync(join(ROOT, README_PATH), 'utf8');

const EXAMPLE_SOURCE_PATHS = [
  'src/games/2048/scene.ts',
  'src/games/zhen-sha/zhen-sha-view.ts',
] as const;

const EXPECTED_ISSUE_CODES = [
  'malformed',
  'source-not-paired',
  'empty-reason',
  'duplicate',
  'source-not-changed',
  'missing-paired-test',
] as const;

type DocId = 'agents' | 'readme';

interface DocSpec {
  readonly id: DocId;
  readonly path: string;
  readonly heading: string;
  readonly level: number;
  readonly text: string;
}

const DOCS: readonly DocSpec[] = [
  {
    id: 'agents',
    path: AGENTS_PATH,
    heading: AGENTS_HEADING,
    level: 2,
    text: AGENTS,
  },
  {
    id: 'readme',
    path: README_PATH,
    heading: README_HEADING,
    level: 3,
    text: README,
  },
];

interface Requirement {
  readonly description: string;
  readonly matches: (section: string) => boolean;
}

function extractSection(
  text: string,
  heading: string,
  level: number,
): string | null {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === heading);
  if (start === -1) {
    return null;
  }
  const end = lines.findIndex((line, index) => {
    if (index <= start) {
      return false;
    }
    const headingMatch = line.match(/^(#{1,6})\s/);
    if (headingMatch === null) {
      return false;
    }
    const hashes = headingMatch[1] ?? '';
    return hashes.length > 0 && hashes.length <= level;
  });
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

function examplePairs(): Array<{ source: string; test: string }> {
  return EXAMPLE_SOURCE_PATHS.map((source) => {
    const pair = NON_VISUAL_SRC_TEST_PAIRS.find(
      (candidate) => candidate.source === source,
    );
    if (pair === undefined) {
      throw new Error(
        `NON_VISUAL_SRC_TEST_PAIRS 缺少文档示例源文件：${source}`,
      );
    }
    return pair;
  });
}

function buildRequirements(): Requirement[] {
  const requirements: Requirement[] = [
    {
      description: `声明语法 ${NON_VISUAL_DECLARATION_SYNTAX}`,
      matches: (section) => section.includes(NON_VISUAL_DECLARATION_SYNTAX),
    },
    {
      description: '声明语法常量 NON_VISUAL_DECLARATION_SYNTAX',
      matches: (section) =>
        section.includes('`NON_VISUAL_DECLARATION_SYNTAX`'),
    },
    {
      description: '允许清单常量 NON_VISUAL_SRC_TEST_PAIRS',
      matches: (section) =>
        section.includes('`NON_VISUAL_SRC_TEST_PAIRS`'),
    },
    {
      description: `允许清单所在模块 ${LIBRARY_PATH}`,
      matches: (section) => section.includes(LIBRARY_PATH),
    },
    {
      description: 'view/scene 源文件范围',
      matches: (section) => section.includes('view/scene'),
    },
    {
      description: '源文件必须出现在 changedFiles',
      matches: (section) => section.includes('changedFiles'),
    },
    {
      description: '同一个 PR 必须同时改动其同目录配对单测',
      matches: (section) =>
        section.includes('同一个 PR 必须同时改动') &&
        section.includes('同目录配对单测'),
    },
    {
      description: '理由不能为空',
      matches: (section) => section.includes('理由不能为空'),
    },
    {
      description: '每个源文件只能声明一次',
      matches: (section) => section.includes('每个源文件只能声明一次'),
    },
    {
      description:
        '绘制 / 布局 / 配色 / 文案 / 视觉反馈改动仍需 Before/After 证据的边界',
      matches: (section) =>
        section.includes('绘制 / 布局 / 配色 / 文案 / 视觉反馈改动') &&
        section.includes('仍需 Before/After 证据'),
    },
    {
      description: 'check:pr-evidence-links 失败行为',
      matches: (section) =>
        section.includes('npm run check:pr-evidence-links') &&
        section.includes('退出 1') &&
        section.includes('行号') &&
        section.includes('代码') &&
        section.includes('原因'),
    },
  ];

  for (const pair of examplePairs()) {
    requirements.push({
      description: `示例 view/scene 源文件 ${pair.source}`,
      matches: (section) => section.includes(`\`${pair.source}\``),
    });
    requirements.push({
      description: `示例同目录配对单测 ${pair.test}`,
      matches: (section) => section.includes(`\`${pair.test}\``),
    });
  }

  for (const code of EXPECTED_ISSUE_CODES) {
    requirements.push({
      description: `声明失败代码 ${code}`,
      matches: (section) => section.includes(`\`${code}\``),
    });
  }

  return requirements;
}

function collectProblems(
  agentsText: string,
  readmeText: string,
): string[] {
  const texts: Record<DocId, string> = {
    agents: agentsText,
    readme: readmeText,
  };
  const requirements = buildRequirements();
  const problems: string[] = [];

  for (const doc of DOCS) {
    const section = extractSection(texts[doc.id], doc.heading, doc.level);
    if (section === null) {
      problems.push(`${doc.path} 缺少小节：${doc.heading}`);
      continue;
    }
    for (const requirement of requirements) {
      if (!requirement.matches(section)) {
        problems.push(`${doc.path} 的声明契约缺少：${requirement.description}`);
      }
    }
  }

  return problems;
}

function replaceInSection(
  doc: DocSpec,
  search: string,
  replacement: string,
): string {
  const section = extractSection(doc.text, doc.heading, doc.level);
  if (section === null) {
    throw new Error(`${doc.path} 缺少小节：${doc.heading}`);
  }
  const changed = section.replace(search, replacement);
  if (changed === section) {
    throw new Error(`${doc.path} 的声明契约缺少待变更文本：${search}`);
  }
  return doc.text.replace(section, changed);
}

function expectMutationDetected(
  doc: DocSpec,
  search: string,
  replacement: string,
): void {
  const mutated =
    doc.id === 'agents'
      ? replaceInSection(doc, search, replacement)
      : doc.text;
  const mutatedReadme =
    doc.id === 'readme'
      ? replaceInSection(doc, search, replacement)
      : doc.text;
  const problems = collectProblems(mutated, mutatedReadme);
  expect(
    problems.some((problem) => problem.startsWith(doc.path)),
    `删除或改写 ${doc.path} 的「${search}」后守卫应报错，实际：${JSON.stringify(problems)}`,
  ).toBe(true);
}

describe('PR 证据非视觉声明文档守卫', () => {
  it('AGENTS.md §5 与 README 都记录完整且一致的声明契约', () => {
    expect(collectProblems(AGENTS, README)).toEqual([]);
  });

  it('声明语法与导出的 NON_VISUAL_DECLARATION_SYNTAX 一致', () => {
    expect(NON_VISUAL_DECLARATION_SYNTAX).toBe(
      `${NON_VISUAL_DECLARATION_PREFIX} <path> — <reason>`,
    );
    expect(NON_VISUAL_DECLARATION_SYNTAX).toContain(' — ');
    expect(NON_VISUAL_DECLARATION_SYNTAX).toContain('—');
    for (const doc of DOCS) {
      const section = extractSection(doc.text, doc.heading, doc.level);
      expect(section, `${doc.path} 缺少声明小节`).not.toBeNull();
      expect(section).toContain(NON_VISUAL_DECLARATION_SYNTAX);
    }
  });

  it('文档示例 view/scene 源文件在 NON_VISUAL_SRC_TEST_PAIRS 内且有同目录配对单测', () => {
    expect(EXAMPLE_SOURCE_PATHS.length).toBeGreaterThan(0);
    for (const pair of examplePairs()) {
      const directory = pair.source.slice(0, pair.source.lastIndexOf('/') + 1);
      expect(pair.source.endsWith('.ts')).toBe(true);
      expect(pair.source.endsWith('.test.ts')).toBe(false);
      expect(pair.test).toBe(`${pair.source.slice(0, -'.ts'.length)}.test.ts`);
      expect(pair.test.startsWith(directory)).toBe(true);
    }
  });

  it('文档列出的失败行为与 validatePrEvidenceNonVisualDeclarations 的 issue code 一致', () => {
    const [pair] = examplePairs();
    if (pair === undefined) {
      throw new Error('NON_VISUAL_SRC_TEST_PAIRS 缺少文档示例');
    }

    const validLine = `Non-visual change: ${pair.source} — 仅调整回调接线`;
    const valid = validatePrEvidenceNonVisualDeclarations(validLine, [
      pair.source,
      pair.test,
    ]);
    expect(valid.ok).toBe(true);
    expect(valid.declaredSources).toEqual([pair.source]);
    expect(valid.issues).toEqual([]);

    const scenarios: ReadonlyArray<{
      readonly body: string;
      readonly changedFiles: readonly string[];
      readonly code: (typeof EXPECTED_ISSUE_CODES)[number];
    }> = [
      {
        body: `Non-visual change: ${pair.source}`,
        changedFiles: [pair.source, pair.test],
        code: 'malformed',
      },
      {
        body: 'Non-visual change: README.md — 仅文档调整',
        changedFiles: ['README.md'],
        code: 'source-not-paired',
      },
      {
        body: `Non-visual change: ${pair.source} — `,
        changedFiles: [pair.source, pair.test],
        code: 'empty-reason',
      },
      {
        body: `${validLine}\n${validLine}`,
        changedFiles: [pair.source, pair.test],
        code: 'duplicate',
      },
      {
        body: validLine,
        changedFiles: [pair.test],
        code: 'source-not-changed',
      },
      {
        body: validLine,
        changedFiles: [pair.source],
        code: 'missing-paired-test',
      },
    ];

    const observedCodes = new Set<string>();
    for (const scenario of scenarios) {
      const result = validatePrEvidenceNonVisualDeclarations(
        scenario.body,
        scenario.changedFiles,
      );
      expect(result.ok, `场景 ${scenario.code} 应为无效声明`).toBe(false);
      const codes = result.issues.map((issue) => issue.code);
      expect(codes, `场景 ${scenario.code} 缺少对应 issue code`).toContain(
        scenario.code,
      );
      for (const issue of result.issues) {
        expect(issue.reason.length).toBeGreaterThan(0);
        expect(issue.line).not.toBeNull();
        observedCodes.add(issue.code);
      }
    }

    expect([...observedCodes].sort()).toEqual([...EXPECTED_ISSUE_CODES].sort());
    for (const doc of DOCS) {
      const section = extractSection(doc.text, doc.heading, doc.level);
      expect(section, `${doc.path} 缺少声明小节`).not.toBeNull();
      for (const code of EXPECTED_ISSUE_CODES) {
        expect(section, `${doc.path} 缺少失败代码 ${code}`).toContain(
          `\`${code}\``,
        );
      }
    }
  });
});

describe('文档守卫能发现漂移', () => {
  const agentsDoc = DOCS[0];
  const readmeDoc = DOCS[1];
  if (agentsDoc === undefined || readmeDoc === undefined) {
    throw new Error('文档清单不完整');
  }

  it('基线通过', () => {
    expect(collectProblems(AGENTS, README)).toEqual([]);
  });

  it('AGENTS.md §5 缺少声明语法时失败', () => {
    expectMutationDetected(
      agentsDoc,
      NON_VISUAL_DECLARATION_SYNTAX,
      '非视觉声明',
    );
  });

  it('README 缺少声明语法时失败', () => {
    expectMutationDetected(
      readmeDoc,
      NON_VISUAL_DECLARATION_SYNTAX,
      '非视觉声明',
    );
  });

  it('缺少允许清单常量时失败', () => {
    expectMutationDetected(
      agentsDoc,
      '`NON_VISUAL_SRC_TEST_PAIRS`',
      '`ALLOW_LIST`',
    );
    expectMutationDetected(
      readmeDoc,
      '`NON_VISUAL_SRC_TEST_PAIRS`',
      '`ALLOW_LIST`',
    );
  });

  it('缺少示例源文件或配对单测时失败', () => {
    const [firstPair, secondPair] = examplePairs();
    if (firstPair === undefined || secondPair === undefined) {
      throw new Error('NON_VISUAL_SRC_TEST_PAIRS 缺少文档示例');
    }
    expectMutationDetected(agentsDoc, `\`${firstPair.source}\``, '');
    expectMutationDetected(readmeDoc, `\`${secondPair.test}\``, '');
  });

  it('缺少 changedFiles 约束时失败', () => {
    expectMutationDetected(readmeDoc, 'changedFiles', '改动集合');
  });

  it('缺少同目录配对单测约束时失败', () => {
    expectMutationDetected(
      agentsDoc,
      '同目录配对单测',
      '相邻测试',
    );
  });

  it('缺少非空理由或单次声明约束时失败', () => {
    expectMutationDetected(agentsDoc, '理由不能为空', '理由可选');
    expectMutationDetected(
      readmeDoc,
      '每个源文件只能声明一次',
      '可重复声明',
    );
  });

  it('缺少仍需 Before/After 证据的边界时失败', () => {
    expectMutationDetected(
      agentsDoc,
      '绘制 / 布局 / 配色 / 文案 / 视觉反馈改动',
      '视觉改动',
    );
    expectMutationDetected(
      readmeDoc,
      '仍需 Before/After 证据',
      '可豁免证据',
    );
  });

  it('缺少退出码与诊断输出说明时失败', () => {
    expectMutationDetected(agentsDoc, '退出 1', '直接失败');
    expectMutationDetected(readmeDoc, '逐条打印行号、代码与原因', '打印失败');
  });

  it('缺少失败代码时失败', () => {
    expectMutationDetected(
      agentsDoc,
      '`missing-paired-test`',
      '`paired-test`',
    );
    expectMutationDetected(
      readmeDoc,
      '`empty-reason`',
      '`empty`',
    );
  });

  it('缺少 README 小节标题时失败', () => {
    const mutated = README.replace(
      README_HEADING,
      '### 其他验证说明',
    );
    expect(mutated).not.toBe(README);
    expect(collectProblems(AGENTS, mutated)).toContain(
      `${README_PATH} 缺少小节：${README_HEADING}`,
    );
  });

  it('两份文档出现不一致语法时失败', () => {
    const mutated = replaceInSection(
      readmeDoc,
      NON_VISUAL_DECLARATION_SYNTAX,
      'Non-visual change: <path> - <reason>',
    );
    expect(collectProblems(AGENTS, mutated)).not.toEqual([]);
  });
});
