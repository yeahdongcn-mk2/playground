import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-555');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const E2E_SPEC = join(ROOT, 'tests', 'e2e', 'online-series.spec.ts');
const ROOM_VIEW = join(
  ROOT,
  'src',
  'games',
  'minesweeper',
  'online',
  'client',
  'room-view.ts',
);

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

const README = readFileSync(README_PATH, 'utf8');

describe('evidence/plan-555 evidence index', () => {
  it('exists and records the #555 scope honestly', () => {
    expect(existsSync(README_PATH), '缺少 evidence/plan-555/README.md').toBe(true);
    expect(README.length).toBeGreaterThan(0);

    for (const marker of ['#555', '#579', '系列比分', '双浏览器', '缺失']) {
      expect(README, `README 缺少诚实声明标记：${marker}`).toContain(marker);
    }
  });

  it('records the delivered UI and spec plus the remaining evidence gaps', () => {
    expect(README).toContain('#556');
    expect(README).toContain('room-view.ts');
    expect(README).toContain('series-score');
    expect(README).toContain('series-round');
    expect(README).toContain('series-status');

    expect(README).toContain('#554');
    expect(README).toContain('tests/e2e/online-series.spec.ts');
    expect(README).toContain('双浏览器');

    expect(README).toContain('Before/After');
    expect(README).toContain('缺失');
    expect(README).toContain('e2e 运行输出');

    expect(README).toContain('#579');
    expect(README).toContain('缺口归属');

    // The delivered UI/spec must not still be described as missing.
    expect(README).not.toContain('未合入 main');
    expect(README).not.toMatch(/online-series\.spec\.ts[^\n]*不存在/);
  });

  it('links only repository paths that exist', () => {
    expect(README).toContain('[`evidence/plan-540/`](../plan-540/README.md)');
    expect(README).toContain('不包含系列比分');
    expect(README).toContain('不能用它代替 #556 的系列比分证据');

    const links = localLinkTargets(README);
    expect(links, 'README 应至少有一个仓库内相对链接').not.toHaveLength(0);

    const expectedLinks = [
      '../../docs/minesweeper-online-design.md',
      '../../tests/unit/online-series-contracts.test.ts',
      '../../tests/unit/online-room-series-state.test.ts',
      '../../src/games/minesweeper/online/client/series.ts',
      '../../src/games/minesweeper/online/client/room-view.ts',
      '../../tests/e2e/online-series.spec.ts',
      '../plan-540/README.md',
    ];
    for (const link of expectedLinks) {
      expect(links, `README 缺少链接：${link}`).toContain(link);
    }

    for (const link of links) {
      const target = resolve(EVIDENCE_DIR, link);
      expect(
        existsSync(target),
        `README 的链接目标不存在：${link}（解析为 ${target}）`,
      ).toBe(true);
    }
  });

  it('makes no unverified shipped or playtested claims', () => {
    for (const claim of ['已上线', '已试玩', '公网可玩']) {
      expect(README, `README 不应声称：${claim}`).not.toContain(claim);
    }
  });

  it('contains no fabricated screenshots or e2e output', () => {
    expect(README, '证据索引不应嵌入图片').not.toMatch(/!\[[^\]]*\]\(/);
    expect(README, '证据索引不应嵌入 img 标签').not.toContain('<img');

    const files = readdirSync(EVIDENCE_DIR).sort();
    expect(files, '在 #579 补齐前，本目录只应有证据索引 README').toEqual([
      'README.md',
    ]);
  });

  it('records the wired series DOM and the delivered two-browser e2e spec', () => {
    const roomView = readFileSync(ROOM_VIEW, 'utf8');
    for (const domMarker of ['series-score', 'series-round', 'series-status']) {
      expect(
        roomView,
        `room-view.ts 应已接入 ${domMarker}（#579 t1）`,
      ).toContain(domMarker);
    }
    expect(
      existsSync(E2E_SPEC),
      'tests/e2e/online-series.spec.ts 应在 #579 t1 合入；本索引的图片与输出收尾留给 t2',
    ).toBe(true);
  });
});
