import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guard for the Issue #1207 re-evaluation of ADR-001.
 *
 * The 2D route moved from Phaser 4 to the self-built Canvas 2D runtime, the
 * total JS gzip budget dropped to 180 KB, and section 8 records the
 * re-evaluation. The Three.js 3D reservation and the existing online, Node and
 * generated doc-count contracts must stay intact.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ADR_PATH = 'docs/tech-stack-decision.md';
const ADR = readFileSync(join(ROOT, ADR_PATH), 'utf8');

/** One level-two section, from its heading up to the next `## ` heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`${ADR_PATH} 缺少小节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** One level-three subsection inside `text`, up to the next `### ` heading. */
function subsection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`${ADR_PATH} 缺少子节：${heading}`);
  }
  const end = text.indexOf('\n### ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** The one table row in `text` whose first cell is exactly `label`. */
function tableRow(text: string, label: string): string {
  const prefix = `| ${label} |`;
  const rows = text.split('\n').filter((line) => line.startsWith(prefix));
  expect(rows, `${ADR_PATH} 应恰好有一行以 ${prefix} 开头`).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) {
    throw new Error(`${ADR_PATH} 缺少表格行：${prefix}`);
  }
  return row;
}

const GOALS = section(ADR, '## 1. 背景与需求');
const DECISION = section(ADR, '## 4. 决策（ADR-001）');
const EXTENSION = section(ADR, '## 6. 2D / 3D 扩展路径');
const COMMANDS = section(ADR, '## 7. 本地开发 / 构建 / 测试命令');
const RISKS = section(ADR, '## 8. 风险与复核条件');
const PATH_2D = subsection(EXTENSION, '### 2D');
const PATH_3D = subsection(EXTENSION, '### 3D');
const REEVALUATION = subsection(RISKS, '### 8.1 重新评估记录');

describe('ADR-001 re-evaluation for Issue #1207', () => {
  it('chooses the self-built Canvas 2D runtime with the canvas2d engine identity', () => {
    const row = tableRow(DECISION, '2D 引擎');

    expect(row, '第 4 节 2D 引擎行应指向自研 Canvas 2D 运行时').toContain(
      '自研 Canvas 2D 运行时',
    );
    expect(row, '2D 引擎行应记录引擎标识 canvas2d').toContain('canvas2d');
    expect(row, '2D 引擎行应记录大厅标签 Canvas 2D').toContain('Canvas 2D');
    expect(row, '2D 引擎行不应再把 Phaser 写成当前选型').not.toMatch(/Phaser/i);
    expect(row, '2D 引擎行不应保留 Phaser 4.2.1 版本基线').not.toContain('4.2.1');

    expect(DECISION, '第 4 节应写明大厅标签为 Canvas 2D').toContain('大厅标签 `Canvas 2D`');
    expect(DECISION, '第 4 节应说明 Phaser 依赖与旧适配层已退场').toMatch(
      /Phaser[^\n]*退场|退场[^\n]*Phaser/,
    );
    expect(DECISION, '第 4 节不应再保留旧 Phaser 4 选型理由').not.toContain(
      'Phaser 4 提供完整的 2D 游戏系统',
    );
  });

  it('moves the documented 2D extension path to the shared Canvas 2D runtime', () => {
    expect(PATH_2D, '第 6 节 2D 标题应标出当前主路径').toContain('当前主路径');
    expect(PATH_2D, '第 6 节 2D 路径应指向自研 Canvas 2D 运行时').toContain('Canvas 2D');
    expect(PATH_2D, '第 6 节 2D 路径不应再描述 Phaser').not.toMatch(/Phaser/i);
    expect(PATH_2D, '第 6 节 2D 路径应引用共享运行时模块').toContain(
      'src/engine/canvas2d.ts',
    );
    expect(PATH_2D, '第 6 节 2D 路径应引用运行时入口').toContain('createCanvas2D()');
    expect(PATH_2D, '第 6 节 2D 路径应引用 Canvas2DRuntime 契约').toContain(
      'Canvas2DRuntime',
    );
    expect(PATH_2D, '第 6 节 2D 路径应写明 meta.engine 的 canvas2d 标识').toContain(
      "'canvas2d'",
    );

    for (const stale of ['Phaser Scene', 'game.destroy(true)', 'Migration Guide']) {
      expect(EXTENSION, `第 6 节不应保留旧 2D 路径措辞：${stale}`).not.toContain(stale);
    }
  });

  it('tightens the documented JS budget to 180 KB and drops the Phaser-era allowance', () => {
    expect(EXTENSION, '第 6 节预算应写明 180 KB 总 JS 上限').toContain('180 KB');
    expect(EXTENSION, '第 6 节预算应写明 184,320 B 精确上限').toContain('184,320 B');
    expect(EXTENSION, '第 6 节预算不应保留 450 KB 的 Phaser 时代额度').not.toContain(
      '450 KB',
    );
    expect(EXTENSION, '第 6 节预算不应再按共享 Phaser 块估算').not.toContain(
      '共享 Phaser 块',
    );
    expect(EXTENSION, '第 6 节预算应保留 3D 首局 800 KB 预留').toContain(
      '3D 首局总下载 < 800 KB gzip',
    );
  });

  it('records the 2026-12-15 re-evaluation with the Phaser chunk drop in section 8', () => {
    expect(REEVALUATION, '第 8 节应记录本次重新评估日期').toContain('2026-12-15');
    expect(REEVALUATION, '第 8 节应记录 Phaser chunk 实测值').toContain('Phaser chunk');
    expect(REEVALUATION, '第 8 节应记录 322,041 B gzip → 0').toMatch(
      /322,041\s*B gzip\s*→\s*0/,
    );
    expect(REEVALUATION, '第 8 节应记录新运行时为自研 Canvas 2D').toContain(
      '自研',
    );
    expect(REEVALUATION, '第 8 节应记录新运行时的引擎标识 canvas2d').toContain(
      'canvas2d',
    );
    expect(REEVALUATION, '第 8 节应记录大厅标签 Canvas 2D').toContain('Canvas 2D');
    expect(REEVALUATION, '第 8 节应记录 180 KB 总 JS 上限').toContain('180 KB');
    expect(REEVALUATION, '第 8 节应记录 184,320 B 精确上限').toContain('184,320 B');
    expect(REEVALUATION, '第 8 节应列出下次重新评估条件').toContain(
      '下次重新评估条件',
    );
    expect(REEVALUATION, '下次重新评估条件应保留 3D/Three.js 复核项').toContain(
      'Three.js',
    );
    expect(REEVALUATION, '第 8 节应保留 3D 预留不变').toContain('3D 预留');
  });

  it('preserves the Three.js 3D reservation and the online, Node and count contracts', () => {
    const threeRow = tableRow(DECISION, '3D 引擎');
    expect(threeRow, '第 4 节应保留 Three.js 3D 预留').toContain('Three.js');
    expect(threeRow, '3D 仍应在首个 3D 游戏时接入').toContain('首个 3D 游戏时接入');
    expect(threeRow, '第 4 节应保留 Three.js 版本基线').toContain('0.187.0');
    expect(PATH_3D, '第 6 节应保留 Three.js 3D 接入路径').toContain('Three.js');
    expect(PATH_3D, '第 6 节应保留 WebGLRenderer 接入说明').toContain('WebGLRenderer');

    for (const [label, text] of [
      ['§1', GOALS],
      ['§4', DECISION],
    ] as const) {
      expect(text, `第 ${label} 应保留联机扫雷范围声明`).toContain('联机扫雷');
      expect(text, `第 ${label} 应保留独立房间服务`).toContain('独立房间服务');
      expect(text, `第 ${label} 应保留房间服务目录`).toContain('server/room/');
      expect(text, `第 ${label} 应保留 room 启动命令`).toContain('npm run server:room');
      expect(text, `第 ${label} 应保留 demo 入口`).toContain('npm run demo');
      expect(text, `第 ${label} 应保留 compose 说明`).toContain('compose');
    }
    expect(GOALS, '第 1 节应保留静态 dist 默认部署边界').toContain(
      '默认发布物仍是静态 `dist/`',
    );
    expect(GOALS, '第 1 节应保留联机扫雷设计链接').toContain(
      '[联机扫雷设计](./minesweeper-online-design.md)',
    );

    const nodeRow = tableRow(DECISION, 'Node 运行时');
    expect(nodeRow, '第 4 节 Node 运行时行不应改动').toContain(
      'Node.js（推荐 24 LTS）',
    );
    expect(nodeRow, '第 4 节应保留 Node 版本下限').toContain(
      '^22.22.2 \\|\\| ^24.15.0 \\|\\| >=26.0.0',
    );
    expect(nodeRow, '第 4 节应保留 jsdom Node engines 约束说明').toContain(
      '受 jsdom 30 的 Node engines 约束',
    );

    for (const path of [
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
      'docs/score-baseline.json',
    ]) {
      expect(COMMANDS, `第 7 节计数契约应保留文件 ${path}`).toContain(path);
    }
    expect(COMMANDS, '第 7 节应保留 unitTests 字段').toContain('unitTests');
    expect(COMMANDS, '第 7 节应保留计数生成入口').toContain('npm run docs:counts:write');
    expect(COMMANDS, '第 7 节应保留 PR 只生成不提交约定').toContain('PR 只生成不提交');
    expect(COMMANDS, '第 7 节应保留 doc-counts-sync 说明').toContain('doc-counts-sync');
    expect(COMMANDS, '第 7 节应保留 verify:doc-counts').toContain(
      'npm run verify:doc-counts',
    );
    expect(COMMANDS, '第 7 节应保留 score 对照基线说明').toContain(
      '`score` 继续对比基线且不运行 `--update`',
    );
  });

  it('documents the budget docs and exact baseline bytes commit=never contract', () => {
    for (const marker of [
      'npm run budget:docs:write',
      'commit=never',
      'entryGzipBytes',
      'totalJsGzipBytes',
      'Generate budget docs',
      'PR 只生成不提交',
      'doc-counts-sync',
      '写回 main',
      'check:budget-docs',
      'check:score-baseline',
    ]) {
      expect(COMMANDS, `第 7 节预算契约缺少：${marker}`).toContain(marker);
    }
  });
});
