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
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts?: Record<string, string>;
};
const KB = 1024;

/** A budget limit spelled the way the README writes it. */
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

describe('README check:budget documentation', () => {
  it('keeps the three documented limits in sync with the budget implementation', () => {
    // The 50 KB / 180 KB / 35 KB values are product policy, so pin them to the
    // constants the gate actually enforces instead of duplicating the numbers.
    expect(ENTRY_LIMIT).toBe(50 * KB);
    expect(TOTAL_JS_LIMIT).toBe(180 * KB);
    expect(PER_GAME_LIMIT).toBe(35 * KB);
  });

  it('has exactly one check:budget row that names every gzip gate', () => {
    const row = commandRow('npm run check:budget');

    for (const marker of [
      '入口',
      'Phaser.Game',
      'Scene',
      'AUTO',
      'THREE.',
      `≤${limitKb(ENTRY_LIMIT)} gzip`,
      '全部 JS chunk 合计',
      `合计 ≤${limitKb(TOTAL_JS_LIMIT)} gzip`,
      'dist/assets/zhen-sha-view-*.js',
      `合计 ≤${limitKb(PER_GAME_LIMIT)} gzip`,
    ]) {
      expect(row, `npm run check:budget 的命令表行缺少：${marker}`).toContain(marker);
    }
  });

  it('documents the zero-match, combined-match and gzip measurement rules', () => {
    const row = commandRow('npm run check:budget');

    for (const marker of [
      '0 个匹配视为失败',
      'npm run build',
      '多个匹配按合计判定',
      'node:zlib',
      'gzipSync',
      '默认级别',
      'Vite',
      '不是门禁输入',
    ]) {
      expect(row, `npm run check:budget 的命令表行缺少：${marker}`).toContain(marker);
    }
  });

  it('matches the zhen-sha view glob the gate implements', () => {
    const row = commandRow('npm run check:budget');

    expect(row).toContain('dist/assets/zhen-sha-view-*.js');
    expect(ZHEN_SHA_VIEW_CHUNK.test('zhen-sha-view-BxyVRsgc.js')).toBe(true);
    expect(ZHEN_SHA_VIEW_CHUNK.test('zhen-sha-view.css')).toBe(false);
  });

  it('has exactly one check:budget-docs row that explains the post-build comparison', () => {
    const row = commandRow('npm run check:budget-docs');

    // The documented command must map to the real CLI, not another budget
    // script that would make the CI gate silently check the wrong thing.
    expect(PACKAGE.scripts?.['check:budget-docs']).toBe('node scripts/check-budget-docs.mjs');

    for (const marker of [
      'npm run build',
      '逐项与 `dist/` 实测值比对',
      'README',
      '「验证」段',
      'Entry JS',
      'All JS chunks',
      'CSS',
      'Zhen Sha view JS chunk 名',
      'docs/framework.md',
      '第 14 节',
      'dist/',
      '任一项不一致时非 0 退出',
    ]) {
      expect(
        row,
        `npm run check:budget-docs 的命令表行缺少：${marker}`,
      ).toContain(marker);
    }
  });

  it('records a passing check:budget-docs run in the verification section', () => {
    const verification = section(README, '## 验证');
    const lines = verification
      .split('\n')
      .filter((line) => line.trimStart().startsWith('npm run check:budget-docs'));
    expect(
      lines,
      'README 的「验证」段落应恰好记录一次 npm run check:budget-docs',
    ).toHaveLength(1);
    const [line] = lines;
    if (line === undefined) {
      throw new Error('README 的「验证」段落缺少 npm run check:budget-docs 的通过记录');
    }

    for (const marker of ['通过', 'README', 'docs/framework.md', '第 14 节', 'dist']) {
      expect(line, `npm run check:budget-docs 的通过记录缺少：${marker}`).toContain(marker);
    }
  });

  it('shows the real check:budget output with a measurable Zhen Sha view line', () => {
    const verification = section(README, '## 验证');

    for (const marker of [
      'Entry JS:',
      'All JS chunks:',
      `(2D game budget ${limitKb(TOTAL_JS_LIMIT)})`,
      'Zhen Sha view JS:',
      `gzip (per-game budget ${limitKb(PER_GAME_LIMIT)})`,
      'Budget check OK: shell is engine-free and within the 2D download budget.',
    ]) {
      expect(verification, `README 的「验证」段落缺少：${marker}`).toContain(marker);
    }

    const entry = /Entry JS: [\d.]+ KB \(([\d.]+) KB gzip\)/.exec(verification);
    expect(entry?.[1], '「验证」段落应记录入口的 gzip 实测值').toBeDefined();
    expect(Number(entry?.[1])).toBeLessThanOrEqual(ENTRY_LIMIT / KB);

    const allJs = /All JS chunks: ([\d.]+) KB gzip/.exec(verification);
    expect(allJs?.[1], '「验证」段落应记录全部 JS 的 gzip 实测值').toBeDefined();
    expect(Number(allJs?.[1])).toBeLessThanOrEqual(TOTAL_JS_LIMIT / KB);

    const zhenSha =
      /Zhen Sha view JS: (\S+\.js) ([\d.]+) KB gzip \(per-game budget (\d+) KB\)/.exec(
        verification,
      );
    expect(zhenSha, '「验证」段落应记录 Zhen Sha view 的 chunk 与 gzip 实测值').not.toBeNull();
    expect(ZHEN_SHA_VIEW_CHUNK.test(zhenSha?.[1] ?? '')).toBe(true);
    expect(Number(zhenSha?.[2])).toBeLessThanOrEqual(PER_GAME_LIMIT / KB);
    expect(Number(zhenSha?.[3])).toBe(PER_GAME_LIMIT / KB);
  });

  it('has exactly one budget:docs:write row that documents the commit=never post-merge contract', () => {
    const row = commandRow('npm run budget:docs:write');

    expect(PACKAGE.scripts?.['budget:docs:write']).toBe('node scripts/sync-budget-docs.mjs');
    for (const marker of [
      'dist/',
      'README',
      '「验证」段',
      'docs/framework.md',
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
      expect(row, `npm run budget:docs:write 的命令表行缺少：${marker}`).toContain(marker);
    }
  });

  it('documents the working-tree budget generation and post-merge writeback', () => {
    const verification = section(README, '## 验证');

    for (const marker of [
      'Generate budget docs',
      'npm run budget:docs:write',
      'commit=never',
      'PR 只生成不提交',
      'doc-counts-sync',
      '写回 main',
      'docs/score-baseline.json',
    ]) {
      expect(verification, `README 的「验证」段落缺少：${marker}`).toContain(marker);
    }

    const ciStart = README.indexOf('### CI 检查顺序');
    const ciEnd = README.indexOf('\n### ', ciStart);
    const ciSection = README.slice(ciStart, ciEnd === -1 ? undefined : ciEnd);
    for (const marker of [
      'Generate budget docs',
      'npm run budget:docs:write',
      'commit=never',
      'PR 只生成不提交',
      'doc-counts-sync',
      '写回 main',
    ]) {
      expect(ciSection, `README 的 CI 说明缺少：${marker}`).toContain(marker);
    }
  });

  it('keeps check:budget-docs between Generate budget docs and check:score-baseline in the verify note', () => {
    const verification = section(README, '## 验证');
    const note = verification
      .split('\n\n')
      .find((paragraph) => paragraph.startsWith('CI 的 `verify` job'));
    expect(note, 'README 的「验证」段落缺少 CI verify 顺序说明').toBeDefined();
    if (note === undefined) {
      throw new Error('README 的「验证」段落缺少 CI verify 顺序说明');
    }

    const generate = note.indexOf('`Generate budget docs`');
    const budgetDocs = note.indexOf('`npm run check:budget-docs`');
    const scoreBaseline = note.indexOf('`npm run check:score-baseline`');
    const score = note.indexOf('`npm run score`');

    expect(generate, 'CI 顺序说明应提及 Generate budget docs').toBeGreaterThanOrEqual(0);
    expect(budgetDocs, 'CI 顺序说明应提及 npm run check:budget-docs').toBeGreaterThan(generate);
    expect(scoreBaseline, 'CI 顺序说明应提及 npm run check:score-baseline').toBeGreaterThan(
      budgetDocs,
    );
    expect(score, 'CI 顺序说明应提及 npm run score').toBeGreaterThan(scoreBaseline);
  });

  it('no longer marks budget documents or baseline bytes as with-change artifacts', () => {
    expect(README).not.toContain('要求跑通 `check:budget-docs` 时对应 `budget-docs` 产物');
    expect(README).not.toContain(
      '要求跑通 `check:score-baseline` 时对应 `score-baseline-bytes` 产物',
    );
    expect(README).toContain('`check:budget-docs` 与 `check:score-baseline` 仍是防漂移校验命令');
  });
});
