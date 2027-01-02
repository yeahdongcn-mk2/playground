import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GENERATED_ARTIFACTS } from '../../scripts/lib/generated-artifacts.mjs';

/**
 * `AGENTS.md` is the instruction file an agent reads while working inside a
 * generated pipeline worktree (Issue #520). The five mandatory rules there
 * keep container output removable, keep the disk from growing with every task,
 * keep generated artifacts inside a decomposable scope and keep PR evidence
 * links pinned to immutable revisions, so the commands and the "why / where it
 * stops" sentences must not silently disappear.
 *
 * The cases read `AGENTS.md` and the generated-artifact registry only, never
 * `node_modules`, so they keep working on a fresh checkout before `npm ci`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AGENTS_PATH = join(ROOT, 'AGENTS.md');
const AGENTS = readFileSync(AGENTS_PATH, 'utf8');
const GENERATED_ARTIFACTS_HEADING = '## 4. 生成产物与拆解范围（强制）';
const PR_EVIDENCE_LINKS_HEADING = '## 5. PR 描述证据链接固定到 commit SHA 或 main（强制）';

/** The text of a level-2 section, up to the next level-2 heading. */
function section(heading: string): string {
  const start = AGENTS.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const afterHeading = AGENTS.slice(start + heading.length);
  const next = afterHeading.indexOf('\n## ');
  return next < 0 ? AGENTS.slice(start) : AGENTS.slice(start, start + heading.length + next);
}

/** Every distinct path carrying an artifact with the given commit mode. */
function artifactPaths(commit: 'never' | 'with-change'): string[] {
  return [
    ...new Set(
      GENERATED_ARTIFACTS.filter((artifact) => artifact.commit === commit).flatMap(
        (artifact) => artifact.paths,
      ),
    ),
  ];
}

describe('AGENTS.md worktree rules', () => {
  it('marks the five mandatory rules as such and pins PR evidence links to immutable refs', () => {
    const headings = AGENTS.split('\n').filter((line) => /^## [1-9]\./.test(line));

    expect(headings).toHaveLength(5);
    expect(headings).toContain(GENERATED_ARTIFACTS_HEADING);
    expect(headings).toContain(PR_EVIDENCE_LINKS_HEADING);
    for (const heading of headings) {
      expect(heading).toContain('强制');
    }

    const rules = section(PR_EVIDENCE_LINKS_HEADING);
    expect(rules).toContain('PR 描述中的 Before/After 证据链接必须固定到 commit SHA 或 `main`');
    expect(rules).toContain('`blob` / `raw`');
    expect(rules).toContain('禁止 `blob/agent/...` 等分支链接');
    expect(rules).toContain('返回 200');
    expect(rules).toContain('已合并 PR 描述');
    expect(rules).toContain('fc29ca9285d1a0e784bc3ef6ec2329410aac50d6');
    expect(AGENTS).not.toMatch(/github\.com\/[^)\s]+\/(?:blob|raw)\/agent\//);
  });

  it('routes build, test and screenshots through the container entries', () => {
    expect(AGENTS).toContain('npm run ci:container');
    expect(AGENTS).toContain('npm run screenshots:container');
  });

  it('requires the container to run as the calling host identity', () => {
    expect(AGENTS).toContain('--user "$(id -u):$(id -g)"');
    expect(AGENTS).toContain('调用者身份');
  });

  it('forbids hand-built docker run invocations', () => {
    expect(AGENTS).toContain('禁止裸 `docker run -v`');
  });

  it('reuses one shared dependency cache instead of installing per worktree', () => {
    expect(AGENTS).toContain('npm run deps:worktree');
    expect(AGENTS).toContain('不得每棵树重复 `npm ci`');
    expect(AGENTS).toContain('.node_modules-cache');
  });

  it('recovers root-owned artifacts with the reclaim script and forbids sudo deletion', () => {
    expect(AGENTS).toContain('npm run reclaim:root-owned');
    expect(AGENTS).toContain('`dist/`');
    expect(AGENTS).toContain('`test-results/`');
    expect(AGENTS).toContain('`node_modules/.vite/`');
    expect(AGENTS).toMatch(/禁止\s*`sudo`\s*手删/);
  });

  it('names both root causes', () => {
    expect(AGENTS).toContain('容器步骤默认以 root 运行');
    expect(AGENTS).toContain('每棵生成工作树各存一份 `node_modules`');
    expect(AGENTS).toContain('线性增长');
  });

  it('states the deployment boundary and that this repository never runs the commands itself', () => {
    expect(AGENTS).toContain('宿主侧 prepare');
    expect(AGENTS).toContain('不在本仓库内');
    expect(AGENTS).toContain('部署侧仍需');
    expect(AGENTS).toContain('本仓库不会自动执行这些命令');
  });

  it('points at the generated-artifact registry and the plan scope check', () => {
    const rules = section(GENERATED_ARTIFACTS_HEADING);
    expect(rules).toContain('scripts/lib/generated-artifacts.mjs');
    expect(rules).toContain('唯一来源');
    expect(rules).toContain('npm run plan:check-scope');
    expect(rules).toContain('.plan/tasks.json');
    expect(rules).toContain('npm run plan:check-scope .plan/tasks.json');
  });

  it('distinguishes self from self-or-downstream coverage for with-change artifacts', () => {
    const rules = section(GENERATED_ARTIFACTS_HEADING);
    expect(rules).toContain(`scopeCoverage='self'`);
    expect(rules).toContain(`scopeCoverage='self-or-downstream'`);
    const withChangeLine =
      rules.split('\n').find((line) => line.includes('`commit=with-change`')) ?? '';
    expect(withChangeLine).toContain('命中任务自身 `scope`');
    expect(withChangeLine).toContain('覆盖全部 paths');
    expect(withChangeLine).toContain('不能交给下游收尾任务');
    expect(withChangeLine).toContain('`scopeCoverage=\'self-or-downstream\'`');
    expect(withChangeLine).toContain('`depends_on` 传递闭包');
    for (const generatedPath of artifactPaths('with-change')) {
      expect(rules).toContain(`\`${generatedPath}\``);
    }
    expect(rules).toContain('`docs/snake-design.md`');
    expect(rules).toContain('e2e 计数');
  });

  it('requires tasks touching e2e inputs to list every e2e count path in their own scope', () => {
    const rules = section(GENERATED_ARTIFACTS_HEADING);
    const e2eArtifact = GENERATED_ARTIFACTS.find(
      (artifact) => artifact.id === 'e2e-test-counts',
    );
    expect(e2eArtifact?.scopeCoverage).toBe('self');
    const e2eLine =
      rules
        .split('\n')
        .find((line) => line.includes('触及 `tests/e2e/` 或 `playwright.config.ts`')) ?? '';
    expect(e2eLine).toContain('`e2e-test-counts`');
    expect(e2eLine).toContain("`scopeCoverage='self'`");
    expect(e2eLine).toContain('自身 `scope`');
    expect(e2eLine).toContain('不能只由下游收尾任务代缴');
    for (const generatedPath of e2eArtifact?.paths ?? []) {
      expect(e2eLine).toContain(`\`${generatedPath}\``);
    }
    for (const trigger of e2eArtifact?.triggers ?? []) {
      expect(e2eLine).toContain(`\`${trigger}\``);
    }
  });

  it('leaves the CI-generated unit-test counts to doc-counts-sync', () => {
    const rules = section(GENERATED_ARTIFACTS_HEADING);
    const neverLine =
      rules.split('\n').find((line) => line.includes('Generate doc test counts')) ?? '';
    expect(neverLine).toContain('`commit=never`');
    expect(neverLine).toContain('CI 生成、PR 不提交');
    expect(neverLine).toContain('Generate doc test counts');
    expect(neverLine).toContain('doc-counts-sync');
    expect(neverLine).toContain(
      '只有 `docs/snake-design.md` 的单测计数行属于明确豁免',
    );
    expect(neverLine).toContain('e2e 计数');
    expect(neverLine).toContain('e2e-test-counts');
    for (const generatedPath of artifactPaths('never')) {
      expect(neverLine).toContain(`\`${generatedPath}\``);
    }
  });

  it('classifies budget documents and exact baseline bytes as commit=never generated artifacts', () => {
    const rules = section(GENERATED_ARTIFACTS_HEADING);
    const budgetArtifacts = GENERATED_ARTIFACTS.filter(
      (artifact) => artifact.kind === 'budget-docs' || artifact.kind === 'baseline-bytes',
    );
    expect(budgetArtifacts.map((artifact) => artifact.id).sort()).toEqual([
      'budget-docs',
      'score-baseline-bytes',
    ]);
    for (const artifact of budgetArtifacts) {
      expect(artifact.commit, `${artifact.id} 应为 commit=never`).toBe('never');
      expect(artifact.updateCommands).toContain('npm run budget:docs:write');
      if (artifact.id === 'budget-docs') {
        expect(artifact.paths).toEqual(['README.md', 'docs/framework.md']);
        expect(artifact.verifyScripts).toEqual(['check:budget-docs']);
      } else {
        expect(artifact.paths).toEqual(['docs/score-baseline.json']);
        expect(artifact.verifyScripts).toEqual(['check:score-baseline']);
      }
    }

    const withChangeList =
      rules.split('\n').find((line) => line.includes('`with-change` 产物涉及')) ?? '';
    expect(withChangeList, 'with-change 清单段落不应消失').not.toBe('');
    expect(withChangeList, 'with-change 清单不应再把预算数字标为 with-change').not.toContain(
      '预算',
    );
    expect(withChangeList, 'with-change 清单不应再列 docs/score-baseline.json').not.toContain(
      'docs/score-baseline.json',
    );
    for (const generatedPath of artifactPaths('with-change')) {
      expect(withChangeList, `with-change 清单缺少 ${generatedPath}`).toContain(
        `\`${generatedPath}\``,
      );
    }

    const budgetLine =
      rules.split('\n').find((line) => line.includes('Generate budget docs')) ?? '';
    expect(budgetLine).toContain('`commit=never`');
    expect(budgetLine).toContain('npm run budget:docs:write');
    expect(budgetLine).toContain('Generate budget docs');
    expect(budgetLine).toContain('PR');
    expect(budgetLine).toContain('只生成不提交');
    expect(budgetLine).toContain('doc-counts-sync');
    expect(budgetLine).toContain('写回 main');
    expect(budgetLine).toContain('check:budget-docs');
    expect(budgetLine).toContain('check:score-baseline');
    expect(budgetLine).toContain('防漂移');
    expect(budgetLine).toContain('不再要求任务 scope 覆盖');
    expect(budgetLine).toContain('「验证」段');
    expect(budgetLine).toContain('第 14 节');
    expect(budgetLine).toContain('entryGzipBytes');
    expect(budgetLine).toContain('totalJsGzipBytes');
    expect(budgetLine).toContain('dist/');
    for (const path of ['README.md', 'docs/framework.md', 'docs/score-baseline.json']) {
      expect(budgetLine, `预算/基线契约缺少 ${path}`).toContain(path);
    }
    expect(rules).not.toMatch(
      /要求(?:跑通)?\s*`check:budget-docs`\s*时对应\s*`budget-docs` 产物/,
    );
    expect(rules).not.toMatch(
      /要求(?:跑通)?\s*`check:score-baseline`\s*时对应\s*`score-baseline-bytes` 产物/,
    );
  });
});
