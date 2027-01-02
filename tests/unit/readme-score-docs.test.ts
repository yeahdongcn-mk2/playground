import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');
const ADR = readFileSync(join(ROOT, 'docs', 'tech-stack-decision.md'), 'utf8');
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts?: Record<string, string>;
};
const BASELINE = JSON.parse(readFileSync(join(ROOT, 'docs', 'score-baseline.json'), 'utf8')) as {
  unitTests: number;
};

/** The body of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`找不到小节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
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

/** The ordered verify checks documented under `### CI 检查顺序` in README.md. */
function readmeCiCheckOrder(): string[] {
  const heading = '### CI 检查顺序';
  const start = README.indexOf(heading);
  if (start < 0) {
    throw new Error(`README is missing the "${heading}" section`);
  }
  const end = README.indexOf('\n### ', start + heading.length);
  const ciSection = README.slice(start, end === -1 ? undefined : end);
  return [...ciSection.matchAll(/^\d+\. `([^`]+)`$/gm)].map((match) => match[1] ?? '');
}

describe('README score documentation', () => {
  it('lists npm run score in the command table against the baseline file', () => {
    expect(commandRow('npm run score')).toContain('docs/score-baseline.json');
    // 门槛只许抬不许降：基线被悄悄调低会重新留下余量（Issue #389）。
    expect(BASELINE.unitTests).toBeGreaterThanOrEqual(1747);
  });

  it('documents the comparison table, SCORE_JSON line, exit code, --update and build step', () => {
    const row = commandRow('npm run score');

    for (const marker of [
      '指标 / 当前值 / 基线值 / 差值',
      'SCORE_JSON',
      '--update',
      '退出 1',
      '只报差值',
      '不自动更新基线',
      'npm run build',
      'check:budget',
      'dist/',
    ]) {
      expect(row, `npm run score 的用法说明缺少：${marker}`).toContain(marker);
    }
  });

  it('records npm run score in the verification section', () => {
    const verification = section(README, '## 验证');
    const scoreLine = verification
      .split('\n')
      .find((line) => line.trimStart().startsWith('npm run score'));

    expect(scoreLine, 'README 的「验证」段落应记录 npm run score').toBeDefined();
    expect(scoreLine).toContain('SCORE_JSON');
  });

  it('says CI runs npm run score without --update and the unit counts are generated', () => {
    const verification = section(README, '## 验证');

    expect(verification).toContain('CI');
    expect(verification).toContain('`npm run score`');
    expect(verification).toContain('不会运行 `npm run score -- --update`');
    expect(verification).toContain('docs:counts:write');
    expect(verification).toContain('doc-counts-sync');
  });

  it('wires check:score-baseline to the exact-byte CLI and documents its contract', () => {
    // The documented command must map to the real CLI; pointing at another
    // script would make the gate claim an exact-byte comparison it never runs.
    expect(PACKAGE.scripts?.['check:score-baseline']).toBe(
      'node scripts/check-score-baseline.mjs',
    );

    // commandRow also asserts the table has exactly one such row, so a stale
    // duplicate cannot sit next to the current description.
    const row = commandRow('npm run check:score-baseline');
    for (const marker of [
      'npm run build',
      'entryGzipBytes',
      'totalJsGzipBytes',
      'docs/score-baseline.json',
      '完全相等',
      '退出 1',
      '--update',
      'dist/',
    ]) {
      expect(row, `npm run check:score-baseline 的命令表行缺少：${marker}`).toContain(marker);
    }
  });

  it('records a passing check:score-baseline run in the verification section', () => {
    const verification = section(README, '## 验证');
    const lines = verification
      .split('\n')
      .filter((line) => line.trimStart().startsWith('npm run check:score-baseline'));

    expect(lines, 'README 的「验证」段落应恰好记录一次 npm run check:score-baseline').toHaveLength(
      1,
    );
    const [line] = lines;
    if (line === undefined) {
      throw new Error('README 的「验证」段落缺少 npm run check:score-baseline 的通过记录');
    }
    for (const marker of ['通过', 'entryGzipBytes', 'totalJsGzipBytes', 'dist']) {
      expect(line, `npm run check:score-baseline 的通过记录缺少：${marker}`).toContain(marker);
    }
  });

  it('keeps the exact-byte gate between Budget docs and Score baseline in README and framework §13', () => {
    // README's ordered list is pinned to the real ci.yml verify steps by
    // tests/unit/ci-workflow.test.ts. Derive the expected gate chain from it
    // instead of restating a second copy that can drift (Issue #602).
    const order = readmeCiCheckOrder();
    const gates = [
      ['Bundle budget', '`check:budget`'],
      ['Budget docs', '`check:budget-docs`'],
      ['Score baseline bytes', '`check:score-baseline`'],
      ['Score baseline', '`score`'],
    ] as const;

    let readmeIndex = -1;
    for (const [step] of gates) {
      const index = order.indexOf(step);
      expect(index, `README「CI 检查顺序」缺少「${step}」`).toBeGreaterThan(readmeIndex);
      readmeIndex = index;
    }

    // docs/framework.md §13 keeps the command list and the CI sequence, and
    // §14 explains what the gate adds over the rounded `score` comparison.
    const thirteen = section(FRAMEWORK, '## 13. 环境与命令');
    expect(thirteen).toContain('npm run check:score-baseline');
    const sequenceStart = thirteen.indexOf('CI（`.github/workflows/ci.yml`）按');
    expect(sequenceStart).toBeGreaterThanOrEqual(0);
    const sequenceEnd = thirteen.indexOf('的顺序执行', sequenceStart);
    expect(sequenceEnd).toBeGreaterThan(sequenceStart);
    const sequence = thirteen.slice(sequenceStart, sequenceEnd);
    let frameworkIndex = -1;
    for (const [step, script] of gates) {
      const index = sequence.indexOf(script);
      expect(
        index,
        `docs/framework.md §13 的 CI 顺序缺少或错放「${step}」（${script}）`,
      ).toBeGreaterThan(frameworkIndex);
      frameworkIndex = index;
    }
    expect(thirteen).toContain('entryGzipBytes');
    expect(thirteen).toContain('totalJsGzipBytes');
    const fourteen = section(FRAMEWORK, '## 14. 性能与已知限制');
    expect(fourteen).toContain('check:score-baseline');

    // The ADR delegates the CI order to README but keeps the local command.
    const seven = section(ADR, '## 7. 本地开发 / 构建 / 测试命令');
    expect(seven).toContain('npm run check:score-baseline');
    expect(seven).toContain('docs/score-baseline.json');
  });

  it('documents budget numbers and exact baseline bytes as commit=never generated artifacts', () => {
    const verification = section(README, '## 验证');
    for (const marker of [
      'commit=never',
      'npm run budget:docs:write',
      'Generate budget docs',
      'PR 只生成不提交',
      'doc-counts-sync',
      '写回 main',
    ]) {
      expect(verification, `README 的「验证」段落缺少：${marker}`).toContain(marker);
    }

    const seven = section(ADR, '## 7. 本地开发 / 构建 / 测试命令');
    for (const marker of [
      'npm run budget:docs:write',
      'commit=never',
      'entryGzipBytes',
      'totalJsGzipBytes',
      'PR 只生成不提交',
      'Generate budget docs',
      'doc-counts-sync',
      '写回 main',
    ]) {
      expect(seven, `docs/tech-stack-decision.md §7 缺少：${marker}`).toContain(marker);
    }
    expect(seven).not.toContain(
      '要求跑通 `check:budget-docs` 时对应 `budget-docs` 产物',
    );
  });
});
