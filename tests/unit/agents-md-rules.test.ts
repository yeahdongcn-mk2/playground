import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * `AGENTS.md` is the instruction file an agent reads while working inside a
 * generated pipeline worktree (Issue #520). The three mandatory rules there
 * are what keeps container output removable and keeps the disk from growing
 * with every task, so the commands and the "why / where it stops" sentences
 * must not silently disappear.
 *
 * This case only reads a repository file, never `node_modules`, so it keeps
 * working on a fresh checkout before `npm ci`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AGENTS_PATH = join(ROOT, 'AGENTS.md');
const AGENTS = readFileSync(AGENTS_PATH, 'utf8');

describe('AGENTS.md worktree rules', () => {
  it('marks the three mandatory rules as such', () => {
    const headings = AGENTS.split('\n').filter((line) => /^## [1-9]\./.test(line));

    expect(headings).toHaveLength(3);
    for (const heading of headings) {
      expect(heading).toContain('强制');
    }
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
});
