import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDocDimensions } from '../../scripts/lib/screenshot-doc-dims.mjs';

/**
 * Shared contract for the `docs/screenshots/README.md` evidence index after
 * Issue #972 added product-tree provenance guards to every collection lane.
 *
 * The README is parsed by level-2 section, so this suite only guards the five
 * lane sections it is responsible for: the frozen #751 / #632-Minesweeper
 * evidence must say the committed PNG bytes are historical and cannot be
 * recaptured, while #716 / #903 / #938 must keep the provenance recheck
 * commands, fixed commits, digests and evidence README links that make them
 * replayable from their fixed archives. None of these sections may grow a new
 * screenshot size row: the PNGs stay under `evidence/` and are never copied or
 * re-registered in `docs/screenshots/`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const README_PATH = join(DOCS_DIR, 'README.md');
const readme = readFileSync(README_PATH, 'utf8');

const SECTIONS = {
  frozen751: '## 挑战结果 Before/After 来源（Issue #751 / 子任务 0）',
  frozen632:
    '## #633–#636 战报保存 Before/After 来源（Issue #632 / 子任务 3）',
  records716:
    '## 战绩册入口与 #/records Before/After 来源（Issue #716 / 子任务 1）',
  export903:
    '## 战绩册导出存档 Before/After 来源（Issue #903 / 子任务 1）',
  import938:
    '## 战绩册导入焦点与路由 teardown Before/After 来源（Issue #938 / 子任务 1）',
  ghosts1102: '## #/ghosts 幽灵墙 Before/After 来源（Issue #1102）',
} as const;

/** The text of one level-2 section, up to the next level-2 heading. */
function section(heading: string): string {
  const marker = `\n${heading}\n`;
  const start = readme.indexOf(marker);
  if (start < 0) {
    throw new Error(`docs/screenshots/README.md 缺少 level-2 章节：${heading}`);
  }
  const bodyStart = start + 1 + heading.length;
  const end = readme.indexOf('\n## ', bodyStart);
  return readme.slice(bodyStart, end === -1 ? undefined : end);
}

/** Every repository-local Markdown link target in one section. */
function localLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/.test(target)) {
      continue;
    }
    const clean = target.split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') {
      targets.push(clean);
    }
  }
  return targets;
}

function expectMarkers(
  sectionText: string,
  label: string,
  markers: readonly string[],
): void {
  for (const marker of markers) {
    expect(sectionText, `${label} 缺少「${marker}」`).toContain(marker);
  }
}

function expectLinksResolve(label: string, sectionText: string): void {
  for (const target of localLinks(sectionText)) {
    expect(
      existsSync(resolve(DOCS_DIR, target)),
      `${label} 的相对链接不存在：${target}`,
    ).toBe(true);
  }
}

describe('docs/screenshots evidence provenance index', () => {
  it('freezes the #751 challenge lane and documents why it cannot be recaptured', () => {
    const text = section(SECTIONS.frozen751);
    expectMarkers(text, '#751 章节', [
      '冻结',
      '不可逐字节重采',
      '历史字节',
      '不要覆盖',
      'ac96898934494a9e62acb03e1db9bff2db954fd8',
      '24f89c1d2dbf822ccd481751f7bef0488155bcc7',
      'a27265d1fb92e14408660833f8bb13dba7ddc9c9471ce6289c34baf9ca81bcf8',
      'node evidence/plan-751/provenance.mjs',
      'after-product-tree.json',
      '历史采集方式',
    ]);
    // The capture command is deprecated as a reproduction path, not removed:
    // the evidence README and existing guard still reference it.
    expect(text, '#751 章节不能把冻结 lane 的命令写成复现命令').not.toContain(
      '复现命令',
    );
    expect(
      text,
      '#751 章节必须保留冻结 lane 的历史采集命令',
    ).toContain(
      'npm run screenshots:container -- evidence/plan-751/capture-challenge.mjs',
    );
    expect(text, '#751 章节必须链接证据 README').toContain(
      '../../evidence/plan-751/README.md',
    );
    expect(text, '#751 章节必须链接 After 产品树清单').toContain(
      '../../evidence/plan-751/after-product-tree.json',
    );
    expectLinksResolve('#751 章节', text);
  });

  it('freezes the #632 Minesweeper lane without adding links or PNG rows', () => {
    const text = section(SECTIONS.frozen632);
    expectMarkers(text, '#632 扫雷章节', [
      '冻结',
      '不可逐字节重采',
      '历史字节',
      '不要覆盖',
      '048cf47e',
      'd8a0e6c4',
      'node evidence/plan-632-minesweeper/provenance.mjs',
      'before-product-tree.json',
      'after-product-tree.json',
      'e9228c667147b3dc7338662debc1afbd76938823813acc17d536895684df45de',
      '3567dc6e3f14446216a0d2acf4707c8b8c458e51a68e5b054a1fe26709949941',
    ]);
    // #632 is an index-only section: the five evidence README links are pinned
    // by tests/unit/evidence-plan-632.test.ts, and no PNG may be named as a
    // local file here.
    expect(text, '#632 扫雷章节不能新增反引号 PNG 文件名').not.toMatch(
      /`[^`\n]+\.png`/,
    );
    expect(
      localLinks(text),
      '#632 扫雷章节不能新增 Markdown 本地链接',
    ).toHaveLength(5);
  });

  it('keeps the #716 records lane replayable from its two fixed archives', () => {
    const text = section(SECTIONS.records716);
    expectMarkers(text, '#716 章节', [
      'c0769bf28b7e15b60dbf1fc58c90f00e3b9ce7a5',
      'b87f25e61d65a6627910eb43d9b012ee14363184',
      '2ff8b5ce7858034c7c40fa26cde0d85b41bb24539b125adb4b08c84e8a4ee99a',
      'b80f65aa1ccc21ddf29c6b455f442b4e170ac5541d9c060447cf59a1b2318117',
      'node evidence/plan-716-records/provenance.mjs',
      'before-product-tree.json',
      'after-product-tree.json',
      'npm run deps:worktree',
      '不是冻结',
    ]);
    expect(text, '#716 章节必须链接证据 README').toContain(
      '../../evidence/plan-716-records/README.md',
    );
    expect(text, '#716 章节必须链接 Before 产品树清单').toContain(
      '../../evidence/plan-716-records/before-product-tree.json',
    );
    expect(text, '#716 章节必须链接 After 产品树清单').toContain(
      '../../evidence/plan-716-records/after-product-tree.json',
    );
    expectLinksResolve('#716 章节', text);
  });

  it('documents the #903 export lane Before/After provenance and capture command', () => {
    const text = section(SECTIONS.export903);
    expectMarkers(text, '#903 章节', [
      'da8ceedb74fde6efcf0b6468401b1b383ce2553b',
      '5e1221fca82763fb351b15874ffbf3294bd04a79',
      '9d0679a5ae23cf5446bd03346679f17bab2cdad916c19b3ab77731a972aad4fb',
      'eddf68b0a85dc3a29745d6fe5e2a5baed339d4ef701c8e4546c44878f1dc02d3',
      'node evidence/plan-903/provenance.mjs',
      'before-product-tree.json',
      'after-product-tree.json',
      'npm run deps:worktree',
      'npm run screenshots:container -- evidence/plan-903/capture-records-export.mjs',
      '--after-commit 5e1221fca82763fb351b15874ffbf3294bd04a79',
      '不是冻结',
    ]);
    expect(text, '#903 章节必须链接证据 README').toContain(
      '../../evidence/plan-903/README.md',
    );
    expect(text, '#903 章节必须链接 Before 产品树清单').toContain(
      '../../evidence/plan-903/before-product-tree.json',
    );
    expect(text, '#903 章节必须链接 After 产品树清单').toContain(
      '../../evidence/plan-903/after-product-tree.json',
    );
    expectLinksResolve('#903 章节', text);
  });

  it('documents the #938 import focus / route teardown lane provenance', () => {
    const text = section(SECTIONS.import938);
    expectMarkers(text, '#938 章节', [
      'd3324d11d16d1c6fe3a9baf7b1b00b9c7e6c836c',
      'da847c977a4ba390db14747b201fb7b0edc0f4f3',
      '1607a6b7359be575ca92d3f74ac52138bd096bbe',
      'dbd6d7fcae94c0a49dff40b0cd07cf9e1fd2c7b9abfffbb6157553afa97367ab',
      '0726d3f792d23cef9841feebad802d240e1d1cc111b0c8c7f2782ef759c85f06',
      'd1579a4fb64cd9a5a0ca5e5dd62c626118bebb514c2c1c533d564350e4fd1d7d',
      'node evidence/plan-938/provenance.mjs',
      'before-route-product-tree.json',
      'before-focus-product-tree.json',
      'after-product-tree.json',
      'npm run deps:worktree',
      'npm run screenshots:container -- evidence/plan-938/capture.mjs',
      '--after-commit 1607a6b7359be575ca92d3f74ac52138bd096bbe',
      '不是冻结',
    ]);
    expect(text, '#938 章节必须链接证据 README').toContain(
      '../../evidence/plan-938/README.md',
    );
    expect(text, '#938 章节必须链接三份产品树清单').toContain(
      '../../evidence/plan-938/before-route-product-tree.json',
    );
    expect(text, '#938 章节必须链接 before-focus 清单').toContain(
      '../../evidence/plan-938/before-focus-product-tree.json',
    );
    expect(text, '#938 章节必须链接 After 清单').toContain(
      '../../evidence/plan-938/after-product-tree.json',
    );
    expectLinksResolve('#938 章节', text);
  });

  it('documents the #/ghosts ghost wall lane Before/After provenance', () => {
    const text = section(SECTIONS.ghosts1102);
    expectMarkers(text, '#1102 章节', [
      '55ade0831744afcdbf97c94ab7ff87fb48eca8e9',
      'c6d7f7b866e21728b248e671409e81269d4b9079',
      'ac072861de4cc51d9aa5e2036c51a4ec3b8e1e705ec7b7508d83806bd8d22ba3',
      'bd022767323cdae26ca12160a50dfbb56ded8554f806120849d3261326d5c40e',
      'node evidence/plan-1102/provenance.mjs',
      'before-product-tree.json',
      'after-product-tree.json',
      'npm run deps:worktree',
      'npm run screenshots:container -- evidence/plan-1102/capture.mjs',
      '--after-commit c6d7f7b866e21728b248e671409e81269d4b9079',
      '1440×1000',
      '320×640',
      'DPR 1',
      'DPR 2',
      '真实 Chromium',
      '不是 mockup',
      '不是冻结',
    ]);
    expect(text, '#1102 章节必须链接证据 README').toContain(
      '../../evidence/plan-1102/README.md',
    );
    expect(text, '#1102 章节必须链接 Before 产品树清单').toContain(
      '../../evidence/plan-1102/before-product-tree.json',
    );
    expect(text, '#1102 章节必须链接 After 产品树清单').toContain(
      '../../evidence/plan-1102/after-product-tree.json',
    );
    expectLinksResolve('#1102 章节', text);
  });

  it('keeps every guarded lane section free of new PNG size table rows', () => {
    for (const [label, heading] of Object.entries(SECTIONS)) {
      expect(
        parseDocDimensions(section(heading)),
        `${label} 章节不能新增截图尺寸表格行`,
      ).toEqual([]);
    }
  });
});
