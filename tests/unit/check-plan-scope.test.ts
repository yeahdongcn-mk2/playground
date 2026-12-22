import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAN_PATH as SCRIPT_DEFAULT_PLAN_PATH,
  MAX_TASKS,
  MIN_TASKS,
  USAGE,
  parseArgs,
  validatePlan,
} from '../../scripts/check-plan-scope.mjs';

/**
 * Contract tests for `scripts/check-plan-scope.mjs` (#856 t1).
 *
 * The CLI reads a `.plan/tasks.json` decomposition plan and validates it
 * against the generated-artifact registry: structural rules are exit code 1,
 * missing/ambiguous plan files or arguments are exit code 2, and a plan that
 * covers every `with-change` artifact passes with exit code 0. Fixtures live in
 * `os.tmpdir()` so the cases never read or rewrite the repository's own plan.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'check-plan-scope.mjs');
const DEFAULT_PLAN_PATH = SCRIPT_DEFAULT_PLAN_PATH;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-plan-scope-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

/** A task whose default scope triggers no generated artifact. */
function task(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 't1',
    title: '子任务标题',
    detail: '子任务细节',
    acceptance: '子任务验收标准',
    depends_on: [],
    scope: ['docs/snake-design.md'],
    ...overrides,
  };
}

function plan(
  tasks: unknown[],
  issue: unknown = 'yeahdongcn-mk2/playground#856',
): Record<string, unknown> {
  return { issue, tasks };
}

function writePlan(
  dir: string,
  planValue: unknown,
  relativePath = DEFAULT_PLAN_PATH,
): string {
  const target = join(dir, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(planValue, null, 2));
  return target;
}

function writeRawPlan(
  dir: string,
  text: string,
  relativePath = DEFAULT_PLAN_PATH,
): string {
  const target = join(dir, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  return target;
}

/** Create a repository fixture file; only its existence matters. */
function writeRepoFile(root: string, relativePath: string): void {
  const target = join(root, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, '// fixture\n');
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(cwd: string, args: readonly string[] = []): RunResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** The complete scope a `src/` change needs for the with-change artifacts. */
const SRC_COMPLETE_SCOPE = [
  'src/app/foo.ts',
  'README.md',
  'docs/framework.md',
  'docs/score-baseline.json',
];

/** The complete scope a `tests/e2e/` change needs for the e2e count lock. */
const E2E_COMPLETE_SCOPE = [
  'tests/e2e/foo.spec.ts',
  'README.md',
  'docs/framework.md',
  'docs/snake-design.md',
  'tests/unit/e2e-doc-counts.test.ts',
  'tests/unit/browser-coverage-docs.test.ts',
  'tests/unit/snake-design-docs.test.ts',
];

describe('check-plan-scope success', () => {
  it('accepts the default .plan/tasks.json path', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task()]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`OK: ${DEFAULT_PLAN_PATH}`);
  });

  it('accepts a first positional plan path', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task()]), 'custom/plan.json');

    const result = runCli(dir, ['custom/plan.json']);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('OK: custom/plan.json');
  });

  it('accepts six tasks, the upper bound', () => {
    const dir = makeTempDir();
    const tasks = Array.from({ length: 6 }, (_, index) =>
      task({ id: `t${index + 1}` }),
    );
    writePlan(dir, plan(tasks));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('accepts a docs-only change without any generated-artifact hint', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['docs/snake-design.md'] })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('CI 生成');
  });

  it('accepts the repository root as a scope', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['.'] })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('prints the never-unit-count hint and exits 0 for a tests/unit change', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['tests/unit/foo.test.ts'] })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('unit-test-counts');
    expect(result.stdout).toContain('仅单测计数行');
    expect(result.stdout).toContain('CI 生成');
    expect(result.stdout).toContain('PR 不提交');
    expect(result.stdout).toContain('docs/snake-design.md 的 e2e 计数不豁免');
    expect(result.stdout).toContain('e2e-test-counts');
    expect(result.stdout).not.toContain('docs/snake-design.md 的计数即由此豁免');
  });

  it('accepts a src change once the budget and baseline paths are in scope', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: SRC_COMPLETE_SCOPE })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('unit-test-counts');
  });

  it('accepts a tests/e2e change once the e2e count lock is in scope', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: E2E_COMPLETE_SCOPE })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('lets a finishing task cover a scopeCoverage=self-or-downstream artifact', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({ id: 't1', scope: ['src/app/foo.ts'] }),
        task({
          id: 't2',
          depends_on: ['t1'],
          scope: ['README.md', 'docs/framework.md', 'docs/score-baseline.json'],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('walks the depends_on closure transitively for the finishing task', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({ id: 't1', scope: ['src/app/foo.ts'] }),
        task({ id: 't2', depends_on: ['t1'], scope: ['README.md'] }),
        task({
          id: 't3',
          depends_on: ['t2'],
          scope: ['docs/framework.md', 'docs/score-baseline.json'],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});

describe('check-plan-scope structural failures', () => {
  function expectFailure(dir: string, fragment: string): void {
    const result = runCli(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FAIL:');
    expect(result.stderr).toContain(fragment);
  }

  it('rejects a malformed issue reference', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task()], 'not-an-issue'));
    expectFailure(dir, 'issue');
  });

  it('rejects seven tasks', () => {
    const dir = makeTempDir();
    const tasks = Array.from({ length: 7 }, (_, index) =>
      task({ id: `t${index + 1}` }),
    );
    writePlan(dir, plan(tasks));
    expectFailure(dir, '1..6');
  });

  it('rejects an empty task list', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([]));
    expectFailure(dir, '0 条');
  });

  it('rejects duplicate ids', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ id: 't1' }), task({ id: 't1' })]));
    expectFailure(dir, '重复');
  });

  it('rejects an empty id', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ id: '   ' })]));
    expectFailure(dir, 'id 必须是非空字符串');
  });

  it('rejects empty title, detail and acceptance', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([task({ title: '', detail: ' ', acceptance: '' })]),
    );
    expectFailure(dir, 'title 必须是非空字符串');
  });

  it('rejects an unknown dependency', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ id: 't1', depends_on: ['t9'] })]));
    expectFailure(dir, 't9');
  });

  it('rejects a dependency cycle', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({ id: 't1', depends_on: ['t2'] }),
        task({ id: 't2', depends_on: ['t1'] }),
      ]),
    );
    expectFailure(dir, '依赖环');
  });

  it('rejects a self dependency', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ id: 't1', depends_on: ['t1'] })]));
    expectFailure(dir, '自环');
  });

  it('rejects an empty scope', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: [] })]));
    expectFailure(dir, 'scope 不能为空');
  });

  it('rejects an absolute scope path', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['/etc/passwd'] })]));
    expectFailure(dir, 'tasks[0].scope[0] 非法：必须是仓库相对路径');
  });

  it('rejects a scope path with a parent traversal', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['src/../secret'] })]));
    expectFailure(dir, '不能包含 ".."');
  });

  it('rejects a wildcard scope', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['src/*.ts'] })]));
    expectFailure(dir, '通配符');
  });

  it('rejects an empty scope entry', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: [''] })]));
    expectFailure(dir, '不能为空字符串');
  });

  it('rejects a non-array scope', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: 'src/app/foo.ts' })]));
    expectFailure(dir, 'scope 必须是字符串数组');
  });

  it('rejects a non-array tasks field', () => {
    const dir = makeTempDir();
    writePlan(dir, { issue: 'yeahdongcn-mk2/playground#856', tasks: {} });
    expectFailure(dir, 'tasks 必须是数组');
  });

  it('rejects a non-object plan root', () => {
    const dir = makeTempDir();
    writePlan(dir, ['not', 'a', 'plan']);
    expectFailure(dir, '计划根节点必须是 JSON 对象');
  });
});

describe('check-plan-scope artifact coverage failures', () => {
  it('rejects a src change that misses the budget and baseline paths', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['src/app/foo.ts'] })]));

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('任务 t1');
    expect(result.stderr).toContain('budget-docs');
    expect(result.stderr).toContain('README.md');
    expect(result.stderr).toContain('docs/framework.md');
    expect(result.stderr).toContain('score-baseline-bytes');
    expect(result.stderr).toContain('docs/score-baseline.json');
    expect(result.stderr).toContain('npm run build');
    expect(result.stderr).toContain('npm run check:budget-docs');
    expect(result.stderr).toContain('npm run check:score-baseline');
  });

  it('rejects a tests/e2e change that misses the e2e count lock', () => {
    const dir = makeTempDir();
    writePlan(dir, plan([task({ scope: ['tests/e2e/foo.spec.ts'] })]));

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('e2e-test-counts');
    expect(result.stderr).toContain('scopeCoverage=self，');
    expect(result.stderr).toContain('不能代缴');
    expect(result.stderr).toContain('docs/snake-design.md');
    expect(result.stderr).toContain('tests/unit/e2e-doc-counts.test.ts');
    expect(result.stderr).toContain('tests/unit/browser-coverage-docs.test.ts');
    expect(result.stderr).toContain('tests/unit/snake-design-docs.test.ts');
    expect(result.stderr).toContain('npx playwright test --list');
    expect(result.stderr).toContain('npm run test:unit');
  });

  it('rejects a self-covered e2e task even when a downstream task covers every path', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({ id: 't1', scope: ['tests/e2e/foo.spec.ts'] }),
        task({
          id: 't2',
          depends_on: ['t1'],
          scope: [
            'README.md',
            'docs/framework.md',
            'docs/snake-design.md',
            'tests/unit/e2e-doc-counts.test.ts',
            'tests/unit/browser-coverage-docs.test.ts',
            'tests/unit/snake-design-docs.test.ts',
          ],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FAIL:');
    expect(result.stderr).toContain('任务 t1');
    expect(result.stderr).toContain('e2e-test-counts');
    expect(result.stderr).toContain('scopeCoverage=self，');
    expect(result.stderr).toContain('不能代缴');
    for (const path of [
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
      'tests/unit/e2e-doc-counts.test.ts',
      'tests/unit/browser-coverage-docs.test.ts',
      'tests/unit/snake-design-docs.test.ts',
    ]) {
      expect(result.stderr, `缺少路径 ${path}`).toContain(`  - ${path}`);
    }
  });

  it('reports only tests/unit/snake-design-docs.test.ts when that is the only missing e2e count path', () => {
    const dir = makeTempDir();
    const scope = E2E_COMPLETE_SCOPE.filter(
      (path) => path !== 'tests/unit/snake-design-docs.test.ts',
    );
    writePlan(dir, plan([task({ scope })]));

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FAIL:');
    expect(result.stderr).toContain('任务 t1');
    expect(result.stderr).toContain('e2e-test-counts');
    expect(result.stderr).toContain('scopeCoverage=self，');
    expect(result.stderr).toContain('  - tests/unit/snake-design-docs.test.ts');
    for (const path of [
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
      'tests/unit/e2e-doc-counts.test.ts',
      'tests/unit/browser-coverage-docs.test.ts',
    ]) {
      expect(
        result.stderr,
        `已覆盖路径 ${path} 不应被报告缺失`,
      ).not.toContain(`  - ${path}`);
    }
  });

  it('rejects a partially covered src change and reports only the remaining paths', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({
          scope: ['src/app/foo.ts', 'README.md', 'docs/framework.md'],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('docs/score-baseline.json');
    expect(result.stderr).not.toContain('  - README.md');
  });

  it('does not let a sibling task cover the paths', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({ id: 't1', scope: ['src/app/foo.ts'] }),
        task({
          id: 't2',
          scope: ['README.md', 'docs/framework.md', 'docs/score-baseline.json'],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('任务 t1');
  });

  it('reports the paths a partial finishing task still misses', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({ id: 't1', scope: ['src/app/foo.ts'] }),
        task({ id: 't2', depends_on: ['t1'], scope: ['README.md'] }),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('scopeCoverage=self-or-downstream');
    expect(result.stderr).toContain('传递闭包');
    expect(result.stderr).toContain('docs/framework.md');
    expect(result.stderr).toContain('docs/score-baseline.json');
    expect(result.stderr).not.toContain('  - README.md');
  });
});

describe('check-plan-scope acceptance-required checks', () => {
  /** A finishing task that covers every src-triggered with-change path. */
  function finishingTask(): Record<string, unknown> {
    return task({
      id: 't2',
      depends_on: ['t1'],
      scope: ['README.md', 'docs/framework.md', 'docs/score-baseline.json'],
    });
  }

  it('forces budget-docs coverage when acceptance requires check:budget-docs despite a downstream task', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({
          id: 't1',
          acceptance: '跑通 npm run check:budget-docs 再交付',
          scope: ['src/app/foo.ts'],
        }),
        finishingTask(),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('任务 t1');
    expect(result.stderr).toContain('budget-docs');
    expect(result.stderr).toContain('  - README.md');
    expect(result.stderr).toContain('  - docs/framework.md');
    expect(result.stderr).toContain('acceptance 要求跑通 check:budget-docs');
    expect(result.stderr).toContain('不能代缴');
    expect(result.stderr).not.toContain('score-baseline-bytes');
  });

  it('forces score-baseline-bytes coverage when acceptance requires check:score-baseline despite a downstream task', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({
          id: 't1',
          acceptance: 'npm run check:score-baseline 退出 0',
          scope: ['src/app/foo.ts'],
        }),
        finishingTask(),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('任务 t1');
    expect(result.stderr).toContain('score-baseline-bytes');
    expect(result.stderr).toContain('  - docs/score-baseline.json');
    expect(result.stderr).toContain('acceptance 要求跑通 check:score-baseline');
    expect(result.stderr).toContain('不能代缴');
    expect(result.stderr).not.toContain('budget-docs');
  });

  for (const acceptance of [
    '跑通 npm run test:unit',
    '补齐相关单测',
    '跑通 npm run ci:container',
  ]) {
    it(`forces every hit with-change artifact when acceptance requires ${acceptance}`, () => {
      const dir = makeTempDir();
      writePlan(
        dir,
        plan([
          task({
            id: 't1',
            acceptance,
            scope: ['src/app/foo.ts'],
          }),
          finishingTask(),
        ]),
      );

      const result = runCli(dir);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('发现 2 处拆解范围问题');
      expect(result.stderr).toContain('任务 t1');
      expect(result.stderr).toContain('budget-docs');
      expect(result.stderr).toContain('score-baseline-bytes');
      expect(result.stderr).toContain('  - README.md');
      expect(result.stderr).toContain('  - docs/framework.md');
      expect(result.stderr).toContain('  - docs/score-baseline.json');
      expect(result.stderr).toContain('acceptance 要求跑通');
      expect(result.stderr).toContain('不能代缴');
    });
  }

  it('accepts when the task own scope covers every path of the required artifacts', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({
          id: 't1',
          acceptance:
            '跑通 npm run check:budget-docs、npm run check:score-baseline 与 npm run test:unit',
          scope: SRC_COMPLETE_SCOPE,
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('only forces the artifact named by check:budget-docs and keeps downstream coverage for the other', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({
          id: 't1',
          acceptance: '跑通 npm run check:budget-docs',
          scope: ['src/app/foo.ts', 'README.md', 'docs/framework.md'],
        }),
        task({
          id: 't2',
          depends_on: ['t1'],
          scope: ['docs/score-baseline.json'],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('keeps existing downstream coverage when acceptance does not require those checks', () => {
    const dir = makeTempDir();
    writePlan(
      dir,
      plan([
        task({
          id: 't1',
          acceptance: '跑通 npm run typecheck 与 npm run lint，并交付文档',
          scope: ['src/app/foo.ts'],
        }),
        finishingTask(),
      ]),
    );

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});

describe('check-plan-scope sibling .d.mts coverage', () => {
  it('rejects a real-repo .mjs whose sibling .d.mts is missing from scope', () => {
    const planPath = writePlan(
      makeTempDir(),
      plan([task({ scope: ['scripts/lib/pr-evidence-links.mjs'] })]),
    );

    const result = runCli(ROOT, [planPath]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FAIL:');
    expect(result.stderr).toContain('scripts/lib/pr-evidence-links.d.mts');
  });

  it('accepts the real-repo .mjs once its sibling .d.mts is in scope', () => {
    const planPath = writePlan(
      makeTempDir(),
      plan([
        task({
          scope: [
            'scripts/lib/pr-evidence-links.mjs',
            'scripts/lib/pr-evidence-links.d.mts',
          ],
        }),
      ]),
    );

    const result = runCli(ROOT, [planPath]);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('ignores a source file without a sibling .d.mts', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/lib/plain.mjs');
    writePlan(dir, plan([task({ scope: ['scripts/lib/plain.mjs'] })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('ignores a missing .mjs even when a sibling .d.mts exists', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/lib/ghost.d.mts');
    writePlan(dir, plan([task({ scope: ['scripts/lib/ghost.mjs'] })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('accepts a directory prefix that covers both the source and declaration', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/lib/sample.mjs');
    writeRepoFile(dir, 'scripts/lib/sample.d.mts');
    writePlan(
      dir,
      plan([task({ scope: ['scripts/lib/sample.mjs', 'scripts/'] })]),
    );

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('accepts a scope containing only the covering directory prefix', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/lib/sample.mjs');
    writeRepoFile(dir, 'scripts/lib/sample.d.mts');
    writePlan(dir, plan([task({ scope: ['scripts/lib/'] })]));

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('rejects a .js file whose sibling .d.mts is missing from scope', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/pwa/legacy.js');
    writeRepoFile(dir, 'scripts/pwa/legacy.d.mts');
    writePlan(dir, plan([task({ scope: ['scripts/pwa/legacy.js'] })]));

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('scripts/pwa/legacy.js');
    expect(result.stderr).toContain('scripts/pwa/legacy.d.mts');
  });

  it('accepts a .js file once its sibling .d.mts is in scope', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/pwa/legacy.js');
    writeRepoFile(dir, 'scripts/pwa/legacy.d.mts');
    writePlan(
      dir,
      plan([
        task({
          scope: ['scripts/pwa/legacy.js', 'scripts/pwa/legacy.d.mts'],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('does not let another task cover the sibling declaration', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/lib/sample.mjs');
    writeRepoFile(dir, 'scripts/lib/sample.d.mts');
    writePlan(
      dir,
      plan([
        task({ id: 't1', scope: ['scripts/lib/sample.mjs'] }),
        task({ id: 't2', scope: ['scripts/lib/sample.d.mts'] }),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('任务 t1');
    expect(result.stderr).toContain('scripts/lib/sample.d.mts');
  });

  it('reports a repeated .mjs entry only once', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/lib/sample.mjs');
    writeRepoFile(dir, 'scripts/lib/sample.d.mts');
    writePlan(
      dir,
      plan([
        task({
          scope: ['scripts/lib/sample.mjs', './scripts/lib/sample.mjs'],
        }),
      ]),
    );

    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('发现 1 处拆解范围问题');
  });

  it('probes an explicit repoRoot in-process', () => {
    const dir = makeTempDir();
    writeRepoFile(dir, 'scripts/lib/rooted.mjs');
    writeRepoFile(dir, 'scripts/lib/rooted.d.mts');

    const report = validatePlan(
      plan([task({ scope: ['scripts/lib/rooted.mjs'] })]),
      { repoRoot: dir },
    );

    expect(report.hints).toEqual([]);
    expect(report.problems.join('\n')).toContain('scripts/lib/rooted.d.mts');
  });

  it('accepts a custom fileExists probe in-process', () => {
    const files = new Set([
      'scripts/lib/virtual.mjs',
      'scripts/lib/virtual.d.mts',
    ]);
    const fileExists = (relativePath: string): boolean =>
      files.has(relativePath);

    const missing = validatePlan(
      plan([task({ scope: ['scripts/lib/virtual.mjs'] })]),
      { fileExists },
    );
    expect(missing.problems.join('\n')).toContain('scripts/lib/virtual.d.mts');

    const covered = validatePlan(
      plan([
        task({
          scope: ['scripts/lib/virtual.mjs', 'scripts/lib/virtual.d.mts'],
        }),
      ]),
      { fileExists },
    );
    expect(covered).toEqual({ problems: [], hints: [] });
  });
});

describe('check-plan-scope I/O and usage errors', () => {
  it('exits 2 when the default plan file is missing', () => {
    const dir = makeTempDir();

    const result = runCli(dir);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('无法读取计划文件');
    expect(result.stderr).toContain(DEFAULT_PLAN_PATH);
  });

  it('exits 2 when a positional plan file is missing', () => {
    const dir = makeTempDir();

    const result = runCli(dir, ['custom/missing.json']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('无法读取计划文件');
    expect(result.stderr).toContain('custom/missing.json');
  });

  it('exits 2 when the plan file is not valid JSON', () => {
    const dir = makeTempDir();
    writeRawPlan(dir, '{ "issue": ');

    const result = runCli(dir);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('无法解析 JSON');
  });

  it('exits 2 on an unknown option', () => {
    const dir = makeTempDir();

    const result = runCli(dir, ['--bogus']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('未知参数');
    expect(result.stderr).toContain('Usage:');
  });

  it('exits 2 on more than one positional argument', () => {
    const dir = makeTempDir();

    const result = runCli(dir, ['one.json', 'two.json']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('只能指定一个计划文件路径');
  });

  it('exits 0 and prints the usage for --help', () => {
    const dir = makeTempDir();

    const result = runCli(dir, ['--help']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
    expect(result.stdout).toContain(DEFAULT_PLAN_PATH);
    expect(result.stdout).toContain('scopeCoverage=self 要求');
    expect(result.stdout).toContain('scopeCoverage=self-or-downstream');
    expect(result.stdout).toContain('不能代缴');
    expect(result.stdout).toContain('X.mjs 或 X.js');
    expect(result.stdout).toContain('同目录存在 X.d.mts');
    expect(result.stdout).toContain('Exit codes');
  });

  it('exits 0 and prints the usage for -h', () => {
    const dir = makeTempDir();

    const result = runCli(dir, ['-h']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
  });
});

describe('check-plan-scope exported contract', () => {
  it('exports the plan boundaries and default path', () => {
    expect(DEFAULT_PLAN_PATH).toBe('.plan/tasks.json');
    expect(MIN_TASKS).toBe(1);
    expect(MAX_TASKS).toBe(6);
  });

  it('parses the default path, a positional override and --help', () => {
    expect(parseArgs([])).toEqual({ help: false, path: DEFAULT_PLAN_PATH });
    expect(parseArgs(['custom/plan.json'])).toEqual({
      help: false,
      path: 'custom/plan.json',
    });
    expect(parseArgs(['--help']).help).toBe(true);
  });

  it('validates a plan object in-process', () => {
    expect(validatePlan(plan([task()]))).toEqual({ problems: [], hints: [] });

    const invalid = validatePlan(plan([task({ depends_on: ['t9'] })]));
    expect(invalid.problems.join('\n')).toContain('t9');
  });

  it('returns the never-unit-count hint without problems', () => {
    const report = validatePlan(
      plan([task({ scope: ['tests/unit/foo.test.ts'] })]),
    );
    expect(report.problems).toEqual([]);
    expect(report.hints.join('\n')).toContain('PR 不提交');
  });

  it('documents the acceptance self-coverage rules in USAGE', () => {
    for (const fragment of [
      'acceptance',
      'check:budget-docs',
      'check:score-baseline',
      'test:unit',
      '单测',
      'ci:container',
      'scopeCoverage=self',
      '不能代缴',
    ]) {
      expect(USAGE, `USAGE 缺少 ${fragment}`).toContain(fragment);
    }
  });
});

describe('check-plan-scope package wiring', () => {
  it('wires npm run plan:check-scope to a present CLI file', () => {
    const packageJson = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string> };

    expect(packageJson.scripts?.['plan:check-scope']?.split(/\s+/)).toEqual([
      'node',
      'scripts/check-plan-scope.mjs',
    ]);
    expect(existsSync(CLI)).toBe(true);
  });
});
