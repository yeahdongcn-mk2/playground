import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const README = read('README.md');
const FRAMEWORK = read('docs/framework.md');
const ADR = read('docs/tech-stack-decision.md');

/** The four files the generated unit-test count may touch. */
const COUNT_PATHS = [
  'README.md',
  'docs/framework.md',
  'docs/snake-design.md',
  'docs/score-baseline.json',
];

/** The body of one section, up to the next heading at the same or a higher level. */
function section(text: string, heading: string, nextHeading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`找不到小节：${heading}`);
  }
  const end = text.indexOf(nextHeading, start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/**
 * The one command-table row for an npm script. Exactly one row is required so
 * the docs cannot keep a stale duplicate next to the current description.
 */
function commandRow(script: string): string {
  const prefix = `| \`${script}\` |`;
  const rows = README.split('\n').filter((line) => line.startsWith(prefix));
  expect(rows, `README.md 的命令表应恰好有一行以 ${prefix} 开头`).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) {
    throw new Error(`README.md 的命令表缺少 ${script}`);
  }
  return row;
}

function readmeCiSection(): string {
  return section(README, '### CI 检查顺序', '\n### ');
}

function frameworkSectionThirteen(): string {
  return section(FRAMEWORK, '## 13. 环境与命令', '\n## ');
}

function adrSectionSeven(): string {
  return section(ADR, '## 7. 本地开发 / 构建 / 测试命令', '\n## ');
}

/** The one line that records what the current commit passes locally. */
function frameworkVerificationLine(): string {
  const line = FRAMEWORK.split('\n').find((candidate) =>
    candidate.startsWith('当前提交本地通过：'),
  );
  if (line === undefined) {
    throw new Error('docs/framework.md 缺少「当前提交本地通过」验证句');
  }
  return line;
}

/** The ordered verify checks documented in the README list. */
function readmeCiCheckOrder(): string[] {
  return [...readmeCiSection().matchAll(/^\d+\. `([^`]+)`$/gm)].map((match) => match[1] ?? '');
}

describe('doc test count documentation', () => {
  it('documents docs:counts:write as the single entry point for the four files', () => {
    const row = commandRow('npm run docs:counts:write');

    expect(row).toContain('唯一入口');
    for (const path of COUNT_PATHS) {
      expect(row, `docs:counts:write 的说明缺少 ${path}`).toContain(path);
    }
    expect(row).toContain('unitTests');
    expect(row).toContain('--report');
    expect(row).toContain('npm run test:unit');
    // The generator only rewrites the measured numbers, so a repeated run is
    // an empty diff; both promises must stay documented.
    expect(row).toContain('只改数字');
    expect(row).toContain('重复跑无 diff');
  });

  it('documents verify:doc-counts as the guard for the three docs and the baseline', () => {
    const row = commandRow('npm run verify:doc-counts');

    expect(row).toContain('三份文档');
    expect(row).toContain('基线');
    expect(row).toContain('unitTests');
    expect(row).toContain('`npm run score`');
  });

  it('keeps the README CI list gate-only and explains generation and sync after it', () => {
    const ciSection = readmeCiSection();
    const order = readmeCiCheckOrder();

    // tests/unit/ci-workflow.test.ts owns the exact list. This assertion only
    // guards the Issue #426 contract: the working-tree generation step is not
    // a gate and must stay outside the numbered list.
    expect(order).toContain('Unit tests');
    expect(order).toContain('Verify doc test counts');
    expect(order).not.toContain('Generate doc test counts');

    expect(ciSection).toContain('Generate doc test counts');
    expect(ciSection).toContain('PR 只生成不提交');
    expect(ciSection).toContain('doc-counts-sync');
    for (const path of COUNT_PATHS) {
      expect(ciSection, `README 的 CI 段缺少计数文件 ${path}`).toContain(path);
    }
    // The verify job compares the baseline but never commits or updates it;
    // only the working-tree unitTests may be rewritten by the Generate step.
    // The subject must stay narrow: main's doc-counts-sync does commit the four
    // count files, including docs/score-baseline.json.
    expect(ciSection).toContain('`--update`');
    expect(ciSection).toContain('`verify` job 不会提交或更新基线');
    expect(ciSection).toContain('`Generate doc test counts` 只改写工作区的 `unitTests`');
    expect(ciSection).not.toContain('CI 不会提交或更新基线');
  });

  it('documents that a Unit tests failure does not short-circuit the later verify gates', () => {
    const ciSection = readmeCiSection();

    // Issue #2279: Unit tests failure must not hide the results of the later
    // independent gates; each still runs and reports, while the workflow as a
    // whole still fails because Unit tests failed.
    expect(ciSection).not.toContain('任一步失败立即中止');
    expect(ciSection).toContain('`Unit tests` 失败不会短路其后的独立门禁');
    expect(ciSection).toContain('后续门禁仍继续执行并各自汇报结果');
    expect(ciSection).toContain('整个 workflow 仍因 `Unit tests` 失败而失败');
  });

  it('keeps the README verification paragraph narrow about who skips the commit', () => {
    const verification = section(README, '## 验证', '\n## ');

    expect(verification).toContain('`verify` job 不会提交或更新基线');
    expect(verification).toContain('`doc-counts-sync` 只提交');
    for (const path of COUNT_PATHS) {
      expect(verification, `README 的「验证」段缺少计数文件 ${path}`).toContain(path);
    }
    // The same paragraph says the main sync workflow commits those files, so it
    // cannot also claim that "CI" never commits them.
    expect(verification).not.toContain('CI 不会提交或更新基线');
  });

  it('drops the stale manual baseline wording from the README', () => {
    for (const stale of [
      '新基线仍由人显式运行',
      '人显式提交',
      '人工提交基线',
      '手改计数',
    ]) {
      expect(README, `README.md 不应再写 ${stale}`).not.toContain(stale);
    }
  });

  it('documents the generated count contract in framework section 13', () => {
    const thirteen = frameworkSectionThirteen();

    expect(thirteen).toContain('npm run docs:counts:write');
    expect(thirteen).toContain('npm run verify:doc-counts');
    expect(thirteen).toContain('Generate doc test counts');
    expect(thirteen).toContain('doc-counts-sync');
    for (const path of COUNT_PATHS) {
      expect(thirteen, `docs/framework.md §13 缺少计数文件 ${path}`).toContain(path);
    }
    // The CI order must name the generation step between Unit tests and the guard.
    expect(thirteen).toContain('`test:unit` → `Generate doc test counts` → `verify:doc-counts`');
    expect(thirteen).toContain('生成产物');
    expect(thirteen).toContain('子任务不再修改');
    expect(thirteen).toContain('`--update`');

    // The "current commit passes locally" verification sentence sits in the
    // neighbouring §12, but this is the one contract test for the framework's
    // documented unit-test count, so it also guards how that count is worded.
    const verification = frameworkVerificationLine();
    // Slice only the unit-test fragment: the e2e total on the same line keeps
    // its `passed` wording, so a document-wide check would mask a regression.
    const unit = /`npm run test:unit`([^；]*)/.exec(verification)?.[1] ?? '';
    expect(
      unit,
      'docs/framework.md 的 test:unit 计数必须写成「N 个用例（含 skipped）」',
    ).toMatch(/^\s*\d+ 个用例（含 skipped）\s*$/);
    expect(
      unit,
      'docs/framework.md 的 test:unit 计数不能声称 passed',
    ).not.toContain('passed');
    // The e2e count and its desktop / mobile / WebKit breakdown are unchanged.
    expect(verification).toMatch(
      /`npm run test:e2e` \d+ passed（桌面 \d+ \+ 手机 \d+ \+ WebKit \d+）/,
    );
  });

  it('documents the generated count contract in ADR section 7', () => {
    const seven = adrSectionSeven();

    expect(seven).toContain('npm run docs:counts:write');
    expect(seven).toContain('npm run verify:doc-counts');
    for (const path of COUNT_PATHS) {
      expect(seven, `docs/tech-stack-decision.md §7 缺少计数文件 ${path}`).toContain(path);
    }
    expect(seven).toContain('生成产物');
    expect(seven).toContain('子任务不再修改计数');
    expect(seven).toContain('`--update`');
    // The README list is the gate contract, so §7 must not claim it mirrors
    // every verify step: Generate doc test counts is a preparation step.
    expect(seven).toContain('门禁步骤');
    expect(seven).toContain('`Generate doc test counts` 是工作区准备步骤，不在该列表中');
  });

  it('does not claim a person commits the generated unit-test baseline', () => {
    for (const [label, text] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
      ['docs/tech-stack-decision.md', ADR],
    ] as const) {
      for (const stale of ['新基线仍由人在本地显式提交', '人显式提交', '手改计数']) {
        expect(text, `${label} 不应再写 ${stale}`).not.toContain(stale);
      }
    }
  });

  it('documents the budget docs and baseline bytes as commit=never generated artifacts', () => {
    const ci = readmeCiSection();
    const verification = section(README, '## 验证', '\n## ');
    const thirteen = frameworkSectionThirteen();
    const seven = adrSectionSeven();

    for (const [label, text] of [
      ['README CI 段', ci],
      ['README 验证段', verification],
      ['docs/framework.md §13', thirteen],
      ['docs/tech-stack-decision.md §7', seven],
    ] as const) {
      expect(text, `${label} 缺少 budget:docs:write`).toContain('npm run budget:docs:write');
      expect(text, `${label} 缺少 commit=never`).toContain('commit=never');
      expect(text, `${label} 缺少 PR 只生成不提交`).toContain('PR 只生成不提交');
      expect(text, `${label} 缺少 doc-counts-sync`).toContain('doc-counts-sync');
      expect(text, `${label} 缺少写回 main`).toContain('写回 main');
    }
    expect(ci).toContain('Generate budget docs');
    expect(thirteen).toContain('Generate budget docs');
    expect(thirteen).toContain('entryGzipBytes');
    expect(thirteen).toContain('totalJsGzipBytes');
    expect(seven).toContain('Generate budget docs');
    for (const path of COUNT_PATHS) {
      expect(ci, `README CI 段缺少计数文件 ${path}`).toContain(path);
      expect(thirteen, `docs/framework.md §13 缺少计数文件 ${path}`).toContain(path);
      expect(seven, `docs/tech-stack-decision.md §7 缺少计数文件 ${path}`).toContain(path);
    }
    expect(README).not.toContain('要求跑通 `check:budget-docs` 时对应 `budget-docs` 产物');
    expect(FRAMEWORK).not.toContain('要求跑通 `check:budget-docs` 时对应 `budget-docs` 产物');
  });
});
