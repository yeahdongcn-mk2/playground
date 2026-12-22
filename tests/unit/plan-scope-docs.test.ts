import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAN_PATH,
  MAX_TASKS,
  MIN_TASKS,
  USAGE,
} from '../../scripts/check-plan-scope.mjs';
import {
  ACCEPTANCE_SELF_COVERAGE_CHECKS,
  GENERATED_ARTIFACTS,
} from '../../scripts/lib/generated-artifacts.mjs';

/**
 * Documentation contract for `npm run plan:check-scope` (#856 t2; sibling
 * `.d.mts` declaration rule #1669/t1).
 *
 * The CLI only helps if an operator can find it: the README command table,
 * `docs/framework.md` section 13 and `AGENTS.md` section 4 must name the
 * default plan file, the generated-artifact registry, the 1..6 task range, the
 * exit codes, the `commit=never` exemption and the sibling `X.d.mts`
 * declaration-coverage rule. These cases read tracked repository files only
 * and pin the literals to the CLI's exported constants and `--help` text, so a
 * CLI change that is not mirrored in all three documents fails here instead of
 * drifting silently.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');
const AGENTS = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8');

const COMMAND = 'npm run plan:check-scope';
const CLI_PATH = 'scripts/check-plan-scope.mjs';
const REGISTRY_PATH = 'scripts/lib/generated-artifacts.mjs';
const TASK_COUNT_RANGE = `${MIN_TASKS}..${MAX_TASKS}`;
const NEVER_EXEMPTION = 'CI 生成、PR 不提交';
const EXIT_CODE_DOC = '退出码 0 通过、1 规则不满足、2 文件缺失';
const FRAMEWORK_ENV_HEADING = '## 13. 环境与命令';
const AGENTS_SCOPE_HEADING = '## 4. 生成产物与拆解范围（强制）';
const SELF_SCOPE_MODE = "scopeCoverage='self'";
const DOWNSTREAM_SCOPE_MODE = "scopeCoverage='self-or-downstream'";

function artifactById(id: string) {
  const artifact = GENERATED_ARTIFACTS.find((candidate) => candidate.id === id);
  if (artifact === undefined) {
    throw new Error(`生成产物清单缺少 ${id}`);
  }
  return artifact;
}

const E2E_COUNTS = artifactById('e2e-test-counts');

/**
 * Every fragment the three documents must state about `scopeCoverage`:
 * - `self` is covered by the hitting task's own scope for all paths and cannot
 *   be delegated to a downstream sync task;
 * - `self-or-downstream` accepts the hitting task or its `depends_on` closure;
 * - tasks touching the e2e triggers list every e2e count path in their own
 *   scope.
 */
const SCOPE_COVERAGE_CONTRACT = [
  SELF_SCOPE_MODE,
  DOWNSTREAM_SCOPE_MODE,
  E2E_COUNTS.id,
  '命中任务自身 scope 覆盖全部 paths',
  '不能交给下游收尾任务',
  'depends_on 传递闭包',
  '在自身 scope 显式列出全部 e2e 计数路径',
  ...E2E_COUNTS.paths,
  ...E2E_COUNTS.triggers,
];

function expectScopeCoverageContract(label: string, text: string): void {
  const plain = text.replaceAll('`', '');
  for (const fragment of SCOPE_COVERAGE_CONTRACT) {
    expect(plain, `${label} 缺少覆盖规则 ${fragment}`).toContain(fragment);
  }
}

const DECLARATION_LOCATION_DOC = '文件存在性以仓库根（CLI 当前工作目录）为准';

/**
 * Every fragment the three documents and `USAGE` must state about the sibling
 * `.d.mts` declaration rule (#1669/t1):
 * - naming an existing `X.mjs` or `X.js` in scope also requires covering the
 *   `X.d.mts` declaration in the same directory;
 * - a directory prefix that covers both files satisfies the rule;
 * - file existence is probed from the repository root, the CLI's cwd.
 */
const DECLARATION_COVERAGE_CONTRACT = [
  'X.mjs 或 X.js',
  '同目录存在 X.d.mts',
  '必须同时覆盖该 X.d.mts',
  '目录前缀同时覆盖两者时不报错',
  '文件存在性以',
  '仓库根',
  '当前工作目录',
];

function expectDeclarationCoverageFragments(label: string, text: string): void {
  const plain = text.replaceAll('`', '');
  for (const fragment of DECLARATION_COVERAGE_CONTRACT) {
    expect(plain, `${label} 缺少声明覆盖规则 ${fragment}`).toContain(fragment);
  }
}

function expectDeclarationCoverageContract(label: string, text: string): void {
  expectDeclarationCoverageFragments(label, text);
  expect(
    text.replaceAll('`', ''),
    `${label} 缺少声明存在性以仓库根（CLI 当前工作目录）为准的说明`,
  ).toContain(DECLARATION_LOCATION_DOC);
}

/**
 * Structural phrases the three documents and `USAGE` must state about the
 * acceptance-required scope coverage (#1727/t2). Token names and artifact IDs
 * are read from `ACCEPTANCE_SELF_COVERAGE_CHECKS` so the registry stays the
 * single source of truth; the check-to-artifact pairing is asserted from that
 * registry in `expectAcceptanceCoverageContract`.
 */
const ACCEPTANCE_COVERAGE_CONTRACT = [
  '任务验收标准 acceptance',
  '（含「单测」）或 ci:container 时对应该任务 scope 命中的全部',
  'commit=with-change 产物',
  '命中时该任务必须在自身 scope 覆盖对应产物的',
  '全部 paths',
  '同口径',
  '不能由 depends_on 下游收尾',
  '任务代缴',
  '未要求这些检查时仍按各产物自身的 scopeCoverage 规则覆盖',
];

function normalizeContractText(text: string): string {
  return text.replaceAll('`', '').replace(/\s+/g, ' ');
}

function expectAcceptanceCoverageContract(label: string, text: string): void {
  const plain = normalizeContractText(text);
  for (const fragment of ACCEPTANCE_COVERAGE_CONTRACT) {
    expect(plain, `${label} 缺少验收-范围规则 ${fragment}`).toContain(fragment);
  }
  for (const rule of ACCEPTANCE_SELF_COVERAGE_CHECKS) {
    expect(plain, `${label} 缺少验收检查令牌 ${rule.token}`).toContain(
      rule.token,
    );
    if (rule.artifactIds === null) {
      expect(
        plain,
        `${label} 缺少 ${rule.token} 对应全部 with-change 产物的说明`,
      ).toContain('该任务 scope 命中的全部');
      continue;
    }
    for (const artifactId of rule.artifactIds) {
      expect(
        plain,
        `${label} 缺少 ${rule.token} → ${artifactId} 的产物映射`,
      ).toContain(`${rule.token} 时对应 ${artifactId} 产物`);
    }
  }
}

/** One `##` section, up to the next `##` heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`找不到小节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/**
 * The two command-table cells for an npm script. Exactly one row is required,
 * so a stale duplicate cannot sit next to the current description.
 */
function readmeCommandRows(script: string): string[] {
  const prefix = `| \`${script}\` |`;
  return README.split('\n').filter((line) => line.startsWith(prefix));
}

/** The fenced bash block of `docs/framework.md` section 13. */
function frameworkCodeBlock(): string {
  const sectionText = section(FRAMEWORK, FRAMEWORK_ENV_HEADING);
  const open = sectionText.indexOf('```bash');
  if (open < 0) {
    throw new Error(`${FRAMEWORK_ENV_HEADING} 缺少 bash 命令代码块`);
  }
  const bodyStart = open + '```bash'.length;
  const close = sectionText.indexOf('```', bodyStart);
  if (close < 0) {
    throw new Error(`${FRAMEWORK_ENV_HEADING} 的 bash 命令代码块未闭合`);
  }
  return sectionText.slice(bodyStart, close);
}

/** The explanation paragraph immediately after that code block. */
function frameworkCommandNote(): string {
  const sectionText = section(FRAMEWORK, FRAMEWORK_ENV_HEADING);
  const open = sectionText.indexOf('```bash');
  if (open < 0) {
    throw new Error(`${FRAMEWORK_ENV_HEADING} 缺少 bash 命令代码块`);
  }
  const close = sectionText.indexOf('```', open + '```bash'.length);
  if (close < 0) {
    throw new Error(`${FRAMEWORK_ENV_HEADING} 的 bash 命令代码块未闭合`);
  }
  const rest = sectionText.slice(close + '```'.length).trimStart();
  const nextParagraph = rest.indexOf('\n\n');
  return nextParagraph === -1 ? rest : rest.slice(0, nextParagraph);
}

describe('README 命令表的 plan:check-scope 行', () => {
  it('恰好登记一行 npm run plan:check-scope', () => {
    const rows = readmeCommandRows(COMMAND);
    expect(
      rows,
      `README.md 的命令表应恰好有一行以 | \`${COMMAND}\` | 开头`,
    ).toHaveLength(1);
  });

  it('说明计划路径、生成产物清单、任务条数、退出码与 never 豁免', () => {
    const [row] = readmeCommandRows(COMMAND);
    if (row === undefined) {
      throw new Error(`README.md 的命令表缺少 ${COMMAND}`);
    }

    expect(row).toContain(DEFAULT_PLAN_PATH);
    expect(row, '应说明第一个位置参数可覆盖计划路径').toContain('第一个位置参数');
    expect(row).toContain(REGISTRY_PATH);
    expect(row).toContain(TASK_COUNT_RANGE);
    expect(row).toContain(CLI_PATH);
    expect(row).toContain('commit=with-change');
    expect(row).toContain('commit=never');
    expect(row).toContain('docs/snake-design.md');
    expect(row).toContain(NEVER_EXEMPTION);
    expect(row).toContain(EXIT_CODE_DOC);
    expect(row, '缺路径时应退出 1').toContain('退出 1');
    expect(row, '应提示缺失路径与同步 / 校验命令').toContain('缺失路径');
    expect(row).toContain('同步');
    expect(row).toContain('校验');
    expect(row).toContain('--help');
  });

  it('写明 self 与 self-or-downstream 的区别及 e2e 任务的自身 scope 要求', () => {
    const [row] = readmeCommandRows(COMMAND);
    if (row === undefined) {
      throw new Error(`README.md 的命令表缺少 ${COMMAND}`);
    }

    expectScopeCoverageContract('README.md 命令表的 plan:check-scope 行', row);
  });

  it('写明 .mjs/.js 命中时同目录 .d.mts 必须被 scope 覆盖', () => {
    const [row] = readmeCommandRows(COMMAND);
    if (row === undefined) {
      throw new Error(`README.md 的命令表缺少 ${COMMAND}`);
    }

    expectDeclarationCoverageContract('README.md 命令表的 plan:check-scope 行', row);
  });
});

describe('docs/framework.md 第 13 节的 plan:check-scope 登记', () => {
  it('在命令代码块里登记命令、默认计划路径、产物清单和任务条数', () => {
    const code = frameworkCodeBlock();

    expect(code).toContain(COMMAND);
    expect(code).toContain(DEFAULT_PLAN_PATH);
    expect(code).toContain(REGISTRY_PATH);
    expect(code).toContain(TASK_COUNT_RANGE);
  });

  it('紧随说明指向 CLI 与生成产物清单，并写明退出码与 never 豁免', () => {
    const sectionText = section(FRAMEWORK, FRAMEWORK_ENV_HEADING);
    const note = frameworkCommandNote();

    expect(sectionText).toContain(CLI_PATH);
    expect(sectionText).toContain(REGISTRY_PATH);
    expect(note).toContain(DEFAULT_PLAN_PATH);
    expect(note).toContain('commit=with-change');
    expect(note).toContain('commit=never');
    expect(note).toContain('docs/snake-design.md');
    expect(note).toContain(NEVER_EXEMPTION);
    expect(note).toContain(EXIT_CODE_DOC);
    expect(note, '缺路径时应退出 1').toContain('退出 1');
    expect(note, '应提示缺失路径与同步 / 校验命令').toContain('缺失路径');
    expect(note).toContain('同步');
    expect(note).toContain('校验');
    expect(note).toContain('--help');
  });

  it('写明 self 与 self-or-downstream 的区别及 e2e 任务的自身 scope 要求', () => {
    expectScopeCoverageContract('docs/framework.md 第 13 节说明', frameworkCommandNote());
  });

  it('写明 .mjs/.js 命中时同目录 .d.mts 必须被 scope 覆盖', () => {
    expectDeclarationCoverageContract('docs/framework.md 第 13 节说明', frameworkCommandNote());
  });
});

describe('三份文档对 scopeCoverage 覆盖方式的一致契约', () => {
  it('清单把 e2e-test-counts 标为 self，其余 with-change 产物为 self-or-downstream', () => {
    expect(E2E_COUNTS.scopeCoverage).toBe('self');
    expect(E2E_COUNTS.triggers).toEqual(['tests/e2e/', 'playwright.config.ts']);
    const selfWithChange = GENERATED_ARTIFACTS.filter(
      (artifact) => artifact.commit === 'with-change' && artifact.scopeCoverage === 'self',
    ).map((artifact) => artifact.id);
    expect(selfWithChange).toEqual(['e2e-test-counts']);
    for (const artifact of GENERATED_ARTIFACTS) {
      if (artifact.commit !== 'with-change' || artifact.id === 'e2e-test-counts') continue;
      expect(
        artifact.scopeCoverage,
        `${artifact.id} 应为 self-or-downstream`,
      ).toBe('self-or-downstream');
    }
  });

  it('AGENTS.md 生成产物规则写明两种覆盖方式与 e2e 全部计数路径', () => {
    expectScopeCoverageContract(
      'AGENTS.md 生成产物规则',
      section(AGENTS, AGENTS_SCOPE_HEADING),
    );
  });

  it('README.md、docs/framework.md 与 AGENTS.md 都写明 self 与 self-or-downstream 的区别', () => {
    for (const [label, text] of [
      ['README.md', readmeCommandRows(COMMAND).join('\n')],
      ['docs/framework.md 第 13 节', frameworkCommandNote()],
      ['AGENTS.md 生成产物规则', section(AGENTS, AGENTS_SCOPE_HEADING)],
    ] as const) {
      expectScopeCoverageContract(label, text);
    }
  });
});

describe('三份文档对 .d.mts 声明覆盖规则的一致契约', () => {
  it('AGENTS.md 生成产物规则写明 .mjs/.js 命中时同目录 .d.mts 必须被 scope 覆盖', () => {
    expectDeclarationCoverageContract(
      'AGENTS.md 生成产物规则',
      section(AGENTS, AGENTS_SCOPE_HEADING),
    );
  });

  it('README.md、docs/framework.md 与 AGENTS.md 都写明 .mjs/.js 命中时同目录 .d.mts 必须被 scope 覆盖', () => {
    for (const [label, text] of [
      ['README.md', readmeCommandRows(COMMAND).join('\n')],
      ['docs/framework.md 第 13 节', frameworkCommandNote()],
      ['AGENTS.md 生成产物规则', section(AGENTS, AGENTS_SCOPE_HEADING)],
    ] as const) {
      expectDeclarationCoverageContract(label, text);
    }
  });
});

describe('文档与 plan:check-scope CLI 的契约一致', () => {
  it('CLI 导出的默认路径与任务条数正是文档登记的值', () => {
    expect(DEFAULT_PLAN_PATH).toBe('.plan/tasks.json');
    expect(MIN_TASKS).toBe(1);
    expect(MAX_TASKS).toBe(6);
  });

  it('--help 仍描述文档登记的路径、条数、with-change 覆盖、never 豁免与 .d.mts 声明规则', () => {
    for (const contract of [
      DEFAULT_PLAN_PATH,
      TASK_COUNT_RANGE,
      'commit=with-change',
      'commit=never',
      NEVER_EXEMPTION,
    ]) {
      expect(USAGE, `--help 说明缺少 ${contract}`).toContain(contract);
    }
    expect(USAGE).toContain('0 通过');
    expect(USAGE).toContain('1 规则不满足');
    expect(USAGE).toContain('2 文件缺失');
    expect(USAGE).toContain('--help');
  });

  it('--help 仍描述文档登记的同目录 .d.mts 声明覆盖规则', () => {
    expectDeclarationCoverageFragments('USAGE', USAGE);
  });

  it('README 与 docs/framework.md 的退出码 0 / 1 / 2 含义和 --help 一致', () => {
    for (const [label, text] of [
      ['README.md', readmeCommandRows(COMMAND).join('\n')],
      ['docs/framework.md 第 13 节', section(FRAMEWORK, FRAMEWORK_ENV_HEADING)],
    ] as const) {
      expect(text, `${label} 缺少退出码说明`).toContain(EXIT_CODE_DOC);
      expect(text, `${label} 缺少坏 JSON / 用法错误的退出码 2`).toContain(
        '坏 JSON',
      );
      expect(text, `${label} 缺少 --help`).toContain('--help');
    }
  });
});

describe('三份文档对验收检查命令自身 scope 覆盖规则的一致契约', () => {
  it('README.md、docs/framework.md 与 AGENTS.md 都写明 acceptance 检查命令的自身 scope 覆盖规则', () => {
    expectAcceptanceCoverageContract(
      'AGENTS.md 生成产物规则',
      section(AGENTS, AGENTS_SCOPE_HEADING),
    );
    for (const [label, text] of [
      ['README.md', readmeCommandRows(COMMAND).join('\n')],
      ['docs/framework.md 第 13 节', frameworkCommandNote()],
    ] as const) {
      expectAcceptanceCoverageContract(label, text);
    }
  });

  it('--help 与三份文档的验收-范围规则一致', () => {
    expectAcceptanceCoverageContract('USAGE', USAGE);
  });
});
