import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ENTRY_LIMIT,
  PER_GAME_LIMIT,
  TOTAL_JS_LIMIT,
  ZHEN_SHA_VIEW_CHUNK,
} from '../../scripts/lib/budget.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const LABEL = 'docs/framework.md';
const KB = 1024;

/**
 * The section 12 marker for the plain check:budget row. The trailing comment
 * marker is required because `npm run check:budget-docs` also starts with
 * `npm run check:budget` and must not satisfy this gate's row lookup.
 */
const BUDGET_ROW = 'npm run check:budget #';
const BUDGET_DOCS_ROW = 'npm run check:budget-docs';
const SCORE_BASELINE_ROW = 'npm run check:score-baseline';

/** A budget limit spelled the way the docs write it. */
function limitKb(limit: number): string {
  return `${limit / KB} KB`;
}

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
 * The only line of `label` that contains `marker`. Requiring exactly one line
 * keeps the gate documented in one place instead of a stale duplicate.
 */
function uniqueLine(source: string, marker: string, label: string): string {
  const lines = source.split('\n').filter((line) => line.includes(marker));
  expect(lines, `${label} 应恰好有一行包含：${marker}`).toHaveLength(1);
  const [line] = lines;
  if (line === undefined) {
    throw new Error(`${label} 缺少包含 ${marker} 的行`);
  }
  return line;
}

/** Section 12 (测试), which holds the check:budget command line. */
function testSection(): string {
  return section(FRAMEWORK, '## 12. ');
}

/** Section 13 (环境与命令), which records the CI command sequence. */
function environmentSection(): string {
  return section(FRAMEWORK, '## 13. ');
}

/** Section 14 (性能与已知限制), which records the removed Phaser adapter state. */
function performanceSection(): string {
  return section(FRAMEWORK, '## 14. ');
}

/** The ordered commands of the CI sequence recorded in section 13. */
function ciSequence(): string[] {
  const text = environmentSection();
  const prefix = 'CI（`.github/workflows/ci.yml`）按';
  const start = text.indexOf(prefix);
  expect(start, '第 13 节应记录 CI 顺序').toBeGreaterThanOrEqual(0);
  const end = text.indexOf('的顺序执行', start + prefix.length);
  expect(end, '第 13 节 CI 顺序应以「的顺序执行」结尾').toBeGreaterThan(start);
  return text
    .slice(start + prefix.length, end)
    .split('→')
    .map((step) => step.trim().replace(/^`|`$/g, ''));
}

/** The position of exactly one command in the section 13 CI sequence. */
function sequenceIndex(sequence: string[], command: string): number {
  const positions = sequence.flatMap((candidate, index) => (candidate === command ? [index] : []));
  expect(positions, `第 13 节 CI 顺序应恰好包含一次：${command}`).toHaveLength(1);
  return positions[0] ?? -1;
}

/** The documented section 14 bullet that lists the current gzip measurements. */
function budgetBullet(): string {
  return uniqueLine(FRAMEWORK, '入口 JS 约', LABEL);
}

describe('framework check:budget documentation', () => {
  it('keeps the three documented limits in sync with the budget implementation', () => {
    expect(ENTRY_LIMIT).toBe(50 * KB);
    expect(TOTAL_JS_LIMIT).toBe(180 * KB);
    expect(PER_GAME_LIMIT).toBe(35 * KB);
  });

  it('names every gzip gate in the section 12 check:budget command', () => {
    const line = uniqueLine(testSection(), BUDGET_ROW, 'docs/framework.md 第 12 节');

    for (const marker of [
      '入口不含引擎标记',
      'Phaser.Game',
      'Scene',
      'AUTO',
      'THREE.',
      `≤${limitKb(ENTRY_LIMIT)} gzip`,
      '全部 JS chunk 合计',
      `合计 ≤${limitKb(TOTAL_JS_LIMIT)} gzip`,
      'dist/assets/zhen-sha-view-*.js',
      `合计 ≤${limitKb(PER_GAME_LIMIT)} gzip`,
      '0 个匹配视为失败',
      'npm run build',
      '多个匹配按合计判定',
      'node:zlib',
      'gzipSync',
      '默认级别',
      'Vite',
      '不是门禁输入',
    ]) {
      expect(line, `第 12 节的 check:budget 命令行缺少：${marker}`).toContain(marker);
    }
  });

  it('documents check:budget-docs and check:score-baseline in the section 12 command table', () => {
    const section12 = testSection();

    const budgetDocs = uniqueLine(section12, BUDGET_DOCS_ROW, 'docs/framework.md 第 12 节');
    for (const marker of ['构建后', 'README', '第 14 节', 'dist/', '非 0 退出']) {
      expect(budgetDocs, `第 12 节的 check:budget-docs 命令行缺少：${marker}`).toContain(marker);
    }

    const scoreBaseline = uniqueLine(section12, SCORE_BASELINE_ROW, 'docs/framework.md 第 12 节');
    for (const marker of [
      '构建后',
      'entryGzipBytes',
      'totalJsGzipBytes',
      'docs/score-baseline.json',
      '退出 1',
      '--update',
    ]) {
      expect(scoreBaseline, `第 12 节的 check:score-baseline 命令行缺少：${marker}`).toContain(
        marker,
      );
    }

    // The table follows the CI order: check:budget, then its docs gate.
    const budgetIndex = section12.indexOf(BUDGET_ROW);
    expect(budgetIndex, '第 12 节应记录 check:budget 行').toBeGreaterThanOrEqual(0);
    expect(
      section12.indexOf(BUDGET_DOCS_ROW),
      '第 12 节应把 check:budget-docs 放在 check:budget 之后',
    ).toBeGreaterThan(budgetIndex);
  });

  it('keeps check:budget-docs between check:budget and check:score-baseline in the section 13 CI order', () => {
    const sequence = ciSequence();
    const budget = sequenceIndex(sequence, 'check:budget');
    const budgetDocs = sequenceIndex(sequence, 'check:budget-docs');
    const scoreBaseline = sequenceIndex(sequence, 'check:score-baseline');

    expect(
      budgetDocs,
      '第 13 节 CI 顺序应把 check:budget-docs 放在 check:budget 之后',
    ).toBeGreaterThan(budget);
    expect(
      scoreBaseline,
      '第 13 节 CI 顺序应把 check:score-baseline 放在 check:budget-docs 之后',
    ).toBeGreaterThan(budgetDocs);
  });

  it('names every gzip gate and measurement rule in the section 14 budget bullet', () => {
    const line = budgetBullet();

    for (const marker of [
      '入口不含引擎标记',
      'Phaser.Game',
      'Scene',
      'AUTO',
      'THREE.',
      `≤${limitKb(ENTRY_LIMIT)} gzip`,
      '全部 JS chunk 合计',
      `合计 ≤${limitKb(TOTAL_JS_LIMIT)} gzip`,
      'dist/assets/zhen-sha-view-*.js',
      `合计 ≤${limitKb(PER_GAME_LIMIT)} gzip`,
      '0 个匹配视为失败',
      'npm run build',
      '多个匹配按合计',
      'node:zlib',
      'gzipSync',
      '默认级别',
      'Vite',
      '不是门禁输入',
    ]) {
      expect(line, `第 14 节的预算条目缺少：${marker}`).toContain(marker);
    }
  });

  it('matches the zhen-sha view glob the gate implements', () => {
    for (const line of [
      uniqueLine(testSection(), BUDGET_ROW, 'docs/framework.md 第 12 节'),
      budgetBullet(),
    ]) {
      expect(line).toContain('dist/assets/zhen-sha-view-*.js');
    }
    expect(ZHEN_SHA_VIEW_CHUNK.test('zhen-sha-view-BxyVRsgc.js')).toBe(true);
    expect(ZHEN_SHA_VIEW_CHUNK.test('zhen-sha-view.css')).toBe(false);
  });

  it('keeps the documented limits and measurements within budget and in sync with README', () => {
    const line = budgetBullet();

    const entryLimit = /入口不含引擎标记[^且]*且 ≤(\d+) KB gzip/.exec(line);
    expect(entryLimit?.[1], '第 14 节应记录入口的 gzip 上限').toBeDefined();
    expect(Number(entryLimit?.[1])).toBe(ENTRY_LIMIT / KB);

    const entry = /入口 JS 约 ([\d.]+) KB gzip/.exec(line);
    expect(entry?.[1], '第 14 节应记录入口 JS 的 gzip 实测值').toBeDefined();
    expect(Number(entry?.[1])).toBeLessThanOrEqual(ENTRY_LIMIT / KB);

    const allJs = /全部 JS chunk 合计 ≤(\d+) KB gzip（当前约 ([\d.]+) KB gzip）/.exec(line);
    expect(allJs?.[1], '第 14 节应记录全部 JS chunk 的 gzip 上限').toBeDefined();
    expect(Number(allJs?.[1])).toBe(TOTAL_JS_LIMIT / KB);
    expect(allJs?.[2], '第 14 节应记录全部 JS chunk 的 gzip 实测值').toBeDefined();
    expect(Number(allJs?.[2])).toBeLessThanOrEqual(TOTAL_JS_LIMIT / KB);

    const zhenSha = /zhen-sha-view-\*\.js[^（]*合计 ≤(\d+) KB gzip（当前约 ([\d.]+) KB gzip）/.exec(
      line,
    );
    expect(zhenSha?.[1], '第 14 节应记录 zhen-sha view 的 gzip 上限').toBeDefined();
    expect(Number(zhenSha?.[1])).toBe(PER_GAME_LIMIT / KB);
    expect(zhenSha?.[2], '第 14 节应记录 zhen-sha view 的 gzip 实测值').toBeDefined();
    expect(Number(zhenSha?.[2])).toBeLessThanOrEqual(PER_GAME_LIMIT / KB);

    // The README "验证" section carries the real `npm run check:budget` output;
    // the framework measurements must not drift away from that copy.
    const verification = section(README, '## 验证');
    const readmeZhenSha = new RegExp(
      `Zhen Sha view JS: \\S+\\.js ([\\d.]+) KB gzip \\(per-game budget ${limitKb(PER_GAME_LIMIT)}\\)`,
    ).exec(verification);
    expect(readmeZhenSha?.[1], 'README 应记录 Zhen Sha view 的 gzip 实测值').toBeDefined();
    expect(zhenSha?.[2]).toBe(readmeZhenSha?.[1]);

    const readmeZhenShaFile = /Zhen Sha view JS: (\S+\.js) [\d.]+ KB gzip/.exec(verification);
    expect(readmeZhenShaFile?.[1], 'README 应记录 Zhen Sha view 的文件名').toBeDefined();
    const frameworkZhenShaFile = /当前文件名 `(zhen-sha-view-\S+\.js)`/.exec(line);
    expect(frameworkZhenShaFile?.[1], '第 14 节应记录 Zhen Sha view 的文件名').toBe(
      readmeZhenShaFile?.[1],
    );

    const readmeEntry = /Entry JS: [\d.]+ KB \(([\d.]+) KB gzip\)/.exec(verification);
    expect(readmeEntry?.[1], 'README 应记录入口的 gzip 实测值').toBeDefined();
    expect(entry?.[1]).toBe(readmeEntry?.[1]);

    const readmeAllJs = /All JS chunks: ([\d.]+) KB gzip/.exec(verification);
    expect(readmeAllJs?.[1], 'README 应记录全部 JS 的 gzip 实测值').toBeDefined();
    expect(allJs?.[2]).toBe(readmeAllJs?.[1]);
  });

  it('documents that the Phaser adapter and dependency are removed and keeps README in sync', () => {
    const line = uniqueLine(
      performanceSection(),
      '旧 Phaser 适配层',
      'docs/framework.md 第 14 节',
    );
    expect(line, '第 14 节应说明旧 Phaser 适配层与依赖已移除').toContain(
      '旧 Phaser 适配层与依赖已移除',
    );
    expect(line, '第 14 节不应再保留待 #1207 的旧口径').not.toContain('#1207');
    expect(line, '第 14 节应说明构建不再产出 Phaser chunk').toContain(
      '构建不再产出 Phaser chunk',
    );

    // README pastes the real `npm run check:budget` output; the dedicated
    // Phaser chunk line was removed together with the reporting code.
    const verification = section(README, '## 验证');
    expect(verification, 'README 不应再粘贴 check:budget 的 Phaser chunk 报告行').not.toMatch(
      /Phaser chunk:/,
    );
    expect(verification, 'README 不应再保留待 #1207 移除的旧口径').not.toContain('#1207');
  });

  it('documents budget:docs:write as a commit=never generator in section 12', () => {
    const line = uniqueLine(
      testSection(),
      'npm run budget:docs:write',
      'docs/framework.md 第 12 节',
    );

    for (const marker of [
      'dist/',
      'README',
      '「验证」段',
      '第 14 节',
      'docs/score-baseline.json',
      'entryGzipBytes',
      'totalJsGzipBytes',
      'commit=never',
      '生成产物',
      'PR',
      '只生成不提交',
      'Generate budget docs',
      'CI 工作区准备步骤',
      'doc-counts-sync',
      '写回 main',
    ]) {
      expect(line, `第 12 节的 budget:docs:write 命令行缺少：${marker}`).toContain(marker);
    }
  });

  it('records budget:docs:write and the post-merge writeback in the section 13 CI order', () => {
    const sequence = ciSequence();
    const budget = sequenceIndex(sequence, 'check:budget');
    const budgetDocsWrite = sequenceIndex(sequence, 'budget:docs:write');
    const budgetDocs = sequenceIndex(sequence, 'check:budget-docs');

    expect(
      budgetDocsWrite,
      '第 13 节 CI 顺序应把 budget:docs:write 放在 check:budget 之后',
    ).toBeGreaterThan(budget);
    expect(
      budgetDocs,
      '第 13 节 CI 顺序应把 check:budget-docs 放在 budget:docs:write 之后',
    ).toBeGreaterThan(budgetDocsWrite);

    const environment = environmentSection();
    for (const marker of [
      'npm run budget:docs:write',
      'commit=never',
      'PR 只生成不提交',
      'Generate budget docs',
      'doc-counts-sync',
      '写回 main',
      'entryGzipBytes',
      'totalJsGzipBytes',
    ]) {
      expect(environment, `第 13 节缺少预算契约：${marker}`).toContain(marker);
    }
  });

  it('documents the budget/baseline commit=never contract in section 14', () => {
    const performance = performanceSection();

    for (const marker of [
      'commit=never',
      'npm run budget:docs:write',
      'PR 只生成不提交',
      'Generate budget docs',
      'doc-counts-sync',
      '写回 main',
      'check:budget-docs',
      'check:score-baseline',
    ]) {
      expect(performance, `第 14 节缺少预算契约：${marker}`).toContain(marker);
    }
  });
});
