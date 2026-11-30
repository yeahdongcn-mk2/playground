import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const ADR = read('docs/tech-stack-decision.md');
const FRAMEWORK = read('docs/framework.md');
const DESIGN = read('docs/minesweeper-online-design.md');
const SCRIPTS = (
  JSON.parse(read('package.json')) as { scripts?: Record<string, string> }
).scripts ?? {};

const DESIGN_LINK = '[联机扫雷设计](./minesweeper-online-design.md)';

/** One `##` section, from its heading up to the next `##` heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`小节缺失：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

const adrGoals = section(ADR, '## 1. 背景与需求');
const adrDecision = section(ADR, '## 4. 决策（ADR-001）');
const frameworkGoals = section(FRAMEWORK, '## 1. 目标与边界');

/** The scope statements this ticket owns: both ADR sections and framework §1. */
const SCOPE_SECTIONS = [
  ['docs/tech-stack-decision.md §1', adrGoals],
  ['docs/tech-stack-decision.md §4', adrDecision],
  ['docs/framework.md §1', frameworkGoals],
] as const;

/** The goal sections that still declare what the project does not cover. */
const GOAL_SECTIONS = [
  ['docs/tech-stack-decision.md §1', adrGoals],
  ['docs/framework.md §1', frameworkGoals],
] as const;

/** Lines that declare the current non-goals. */
function nonGoalLines(text: string): string[] {
  return text.split('\n').filter((line) => line.includes('非目标') || line.includes('不包含'));
}

/** Every `npm run <script>` referenced by the given text. */
function npmRuns(text: string): string[] {
  return [...text.matchAll(/npm run ([A-Za-z0-9:_-]+)/g)].map((match) => match[1] ?? '');
}

describe('online scope documentation', () => {
  it('links the online minesweeper design document from both scope docs', () => {
    expect(DESIGN.length).toBeGreaterThan(0);
    expect(ADR).toContain(DESIGN_LINK);
    expect(FRAMEWORK).toContain(DESIGN_LINK);
  });

  it('no longer lists realtime or online battles as a current non-goal', () => {
    for (const [label, text] of GOAL_SECTIONS) {
      const lines = nonGoalLines(text);
      expect(lines.length, `${label} 应保留当前非目标声明`).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line, `${label} 不应再把对战列为当前非目标`).not.toContain('对战');
      }
      const joined = lines.join('\n');
      // Leaderboards, accounts and public release stay out of scope.
      expect(joined, `${label} 应保留排行榜非目标`).toContain('排行榜');
      expect(joined, `${label} 应保留公网发布非目标`).toContain('公网发布');
    }
    expect(ADR).not.toContain('在线排行/对战');
  });

  it('registers the independent room service that carries online minesweeper', () => {
    for (const [label, text] of SCOPE_SECTIONS) {
      expect(text, `${label} 应登记独立房间服务`).toContain('独立房间服务');
      expect(text, `${label} 应说明它承载联机扫雷`).toContain('联机扫雷');
      expect(text, `${label} 应给出房间服务目录`).toContain('server/room/');
      expect(text, `${label} 应给出房间服务启动命令`).toContain('npm run server:room');
      expect(text, `${label} 应给出 demo 入口`).toContain('npm run demo');
      expect(text, `${label} 应说明 demo 使用 compose`).toContain('compose');
    }
    for (const [label, text] of GOAL_SECTIONS) {
      expect(text, `${label} 应说明单机与大厅不依赖房间服务`).toContain('不依赖');
    }
  });

  it('keeps the static default deployment boundary explicit', () => {
    for (const [label, text] of SCOPE_SECTIONS) {
      expect(text, `${label} 应说明静态 dist 仍是默认发布物`).toContain('默认发布物仍是静态');
      expect(text, `${label} 应保留 dist/ 构建产物`).toContain('`dist/`');
    }
    expect(adrDecision, 'ADR §4 不应再把部署写成纯静态产物').not.toContain('纯静态产物');
  });

  it('documents room and demo commands that package.json actually exposes', () => {
    const serverRoom = SCRIPTS['server:room'];
    const demo = SCRIPTS.demo;
    expect(serverRoom, 'package.json 应保留 server:room 脚本').toBeDefined();
    expect(demo, 'package.json 应保留 demo 脚本').toBeDefined();
    if (serverRoom === undefined || demo === undefined) {
      throw new Error('package.json 缺少 server:room 或 demo 脚本');
    }
    expect(serverRoom).toContain('server/room/');

    const documented = [...new Set(SCOPE_SECTIONS.flatMap(([, text]) => npmRuns(text)))];
    expect(documented, '范围文档应写明 server:room').toContain('server:room');
    expect(documented, '范围文档应写明 demo').toContain('demo');
    for (const script of documented) {
      expect(
        Object.keys(SCRIPTS),
        `docs 引用了 package.json 不存在的 npm 脚本：${script}`,
      ).toContain(script);
    }
  });

  it('does not claim the room service is publicly released or playtested', () => {
    for (const [label, text] of [
      ['docs/tech-stack-decision.md', ADR],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const claim of ['已上线', '已试玩', '公网可玩']) {
        expect(text, `${label} 不应声称「${claim}」`).not.toContain(claim);
      }
    }
  });
});
