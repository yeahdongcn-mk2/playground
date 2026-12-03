import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-487-t0');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const TEST_PATH = join(ROOT, 'tests', 'unit', 'evidence-plan-487-t0.test.ts');

/** The documented evidence files committed by PR #533 at head 08e9f9e. */
const EVIDENCE_FILES = [
  'README.md',
  'after-hub.png',
  'after-online.png',
  'before-hub.png',
  'before-online.png',
  'capture-after.mjs',
  'capture-before.mjs',
];

/** sha256 of the four PNGs and two capture scripts at #533 head 08e9f9e. */
const PR_HEAD_SHA256: Record<string, string> = {
  'before-hub.png': '36192cafed6055d4697a3bda21f315ca3b6c51b9a87c68380716ef4fbd006bbe',
  'after-hub.png': '07d2c107987569273e36917a8093f3fd09865c8ddd9bc7e18ddff3fecd21af74',
  'before-online.png': 'ca7e88053749c1c942f91b710d9736eb2ce45f3ea652ea6da205a5ede787806c',
  'after-online.png': 'd96153ecd971d5faeac53354c9abaf908b84fbfd88510f3d719c0deaa1db7a15',
  'capture-before.mjs': '55a8191b26b0951d2d6c603cc3600c44f49c64ecb041a3fbc42bfe928abf071c',
  'capture-after.mjs': 'dead85e16092d785e65a9907a858c5a6854653894474781605e450c2fe5ead80',
};

const RAW_EVIDENCE_BASE =
  'https://raw.githubusercontent.com/yeahdongcn-mk2/playground/08e9f9ea50e845ba5bc5e1ae96cb5103113a5cd9/evidence/plan-487-t0';

/** Relative Markdown link targets in a chunk of text. */
function localLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (target === undefined || target === '') {
      continue;
    }
    if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue;
    }
    const [path] = target.split('#');
    if (path !== undefined && path !== '') {
      targets.push(path);
    }
  }
  return targets;
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const README = readFileSync(README_PATH, 'utf8');

describe('evidence/plan-487-t0 evidence index', () => {
  it('ships exactly the seven evidence files from PR #533', () => {
    expect(existsSync(EVIDENCE_DIR), '缺少 evidence/plan-487-t0/ 目录').toBe(true);
    expect(existsSync(README_PATH), '缺少 evidence/plan-487-t0/README.md').toBe(true);

    const files = readdirSync(EVIDENCE_DIR).sort();
    expect(files, '本目录应只包含 #533 的 7 个证据文件').toEqual(EVIDENCE_FILES);
  });

  it('keeps the PNGs and capture scripts byte-identical to #533 head 08e9f9e', () => {
    for (const [name, expected] of Object.entries(PR_HEAD_SHA256)) {
      const path = join(EVIDENCE_DIR, name);
      expect(existsSync(path), `缺少证据文件：${name}`).toBe(true);
      expect(sha256(path), `${name} 的 sha256 与 #533 head 不一致`).toBe(expected);
    }
  });

  it('records the original baseline, changed revision and reproduction commands', () => {
    for (const marker of [
      '#487 t1',
      '#533',
      'baseline',
      'After',
      '76f6f5e',
      '71df2a2',
      '1280×900',
      'DPR 1',
      'Chromium',
      'fullPage',
      '复现',
      'node evidence/plan-487-t0/capture-before.mjs',
      'node evidence/plan-487-t0/capture-after.mjs',
      'capture-before.mjs',
      'capture-after.mjs',
    ]) {
      expect(README, `README 缺少原始证据标记：${marker}`).toContain(marker);
    }
  });

  it('records the #535 scope closure and delegated generated count files', () => {
    for (const marker of [
      'scope 收口',
      '#535',
      '#426',
      'npm run docs:counts:write',
      'doc-counts-sync',
      '#531',
      'docs/score-baseline.json',
      '#537',
      '#579',
      '08e9f9e',
      '逐字节',
    ]) {
      expect(README, `README 缺少 scope 收口标记：${marker}`).toContain(marker);
    }

    for (const name of [
      'before-hub.png',
      'after-hub.png',
      'before-online.png',
      'after-online.png',
    ]) {
      expect(
        README,
        `README 应同时记录原始 raw 链接与 main 镜像：${name}`,
      ).toContain(`${RAW_EVIDENCE_BASE}/${name}`);
    }
  });

  it('links only repository paths that exist', () => {
    const links = localLinkTargets(README);
    expect(links, 'README 应至少有一个仓库内相对链接').not.toHaveLength(0);

    for (const expected of [
      '../../README.md',
      '../../docs/framework.md',
      '../../docs/snake-design.md',
      '../../docs/score-baseline.json',
      '../../tests/unit/evidence-plan-487-t0.test.ts',
      './capture-before.mjs',
      './capture-after.mjs',
    ]) {
      expect(links, `README 缺少链接：${expected}`).toContain(expected);
    }

    for (const link of links) {
      const target = resolve(EVIDENCE_DIR, link);
      expect(
        existsSync(target),
        `README 的链接目标不存在：${link}（解析为 ${target}）`,
      ).toBe(true);
    }

    expect(existsSync(TEST_PATH), '钉住证据的测试文件自身应存在').toBe(true);
  });

  it('makes no unverified shipped or playtested claims', () => {
    for (const claim of ['已上线', '已试玩', '已合入', '公网可玩']) {
      expect(README, `README 不应声称：${claim}`).not.toContain(claim);
    }
  });

  it('contains no fabricated screenshots or embedded images', () => {
    expect(README, '证据索引不应嵌入图片').not.toMatch(/!\[[^\]]*\]\(/);
    expect(README, '证据索引不应嵌入 img 标签').not.toContain('<img');
  });
});
