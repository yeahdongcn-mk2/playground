import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_WIDTH,
} from '../../src/share/report-card';
import {
  REPORT_DEEP_LINK_SCENARIOS,
  SHARED_SAVE_SCENARIOS,
  ZHEN_SHA_SAVE_SCENARIO,
} from '../e2e/report-card-cases';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

/** Heading of the user-facing report-card section guarded here. */
const REPORT_SECTION_HEADING = '## 保存战报与只读深链';

/** Heading of the Before/After evidence index the section links to. */
const SCREENSHOTS_INDEX_HEADING = '#633–#636 战报保存 Before/After 来源';

/** Name of the shared report-card convention the section links to. */
const FRAMEWORK_CONVENTION = '共享战报卡约定';

/** The body of one section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`找不到小节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** The one command-table row for an npm script. */
function commandRow(command: string): string {
  const prefix = `| \`${command}\` |`;
  const rows = README.split('\n').filter((line) => line.startsWith(prefix));
  expect(rows, `README.md 的命令表应恰好有一行以 ${prefix} 开头`).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) {
    throw new Error(`README.md 的命令表缺少 ${command}`);
  }
  return row;
}

/** Relative Markdown link targets in a chunk of README text. */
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

const reportSection = section(README, REPORT_SECTION_HEADING);

describe('README 保存战报与只读深链文档', () => {
  it('adds a non-empty user-facing section', () => {
    expect(README).toContain(REPORT_SECTION_HEADING);
    expect(reportSection.length).toBeGreaterThan(REPORT_SECTION_HEADING.length);
  });

  it('documents the five shared-save games and the Zhen Sha exception', () => {
    expect(SHARED_SAVE_SCENARIOS).toHaveLength(5);
    for (const scenario of REPORT_DEEP_LINK_SCENARIOS) {
      expect(reportSection, `缺少共享保存游戏：${scenario.cardTitle}`).toContain(
        scenario.cardTitle,
      );
    }
    for (const scenario of SHARED_SAVE_SCENARIOS) {
      expect(reportSection, `缺少共享保存按钮：${scenario.gameId}`).toContain(
        scenario.saveButtonLabel,
      );
    }

    expect(reportSection).toContain('镇煞');
    expect(reportSection).toContain('唯一例外');
    expect(reportSection).toContain('不接共享保存按钮');
    expect(reportSection).toContain(ZHEN_SHA_SAVE_SCENARIO.saveButtonLabel);
    expect(reportSection).toContain(
      `${REPORT_CARD_WIDTH}×${REPORT_CARD_HEIGHT}`,
    );
    expect(reportSection).toContain('PNG');

    // #710 收紧计数守卫后，320×640 段应点名「五款共享保存游戏」，
    // 不能再退回不指名数量的「上述共享保存游戏」。
    expect(reportSection).toContain('五款共享保存游戏');
    expect(reportSection).not.toContain('上述共享保存游戏');
    // 旧页脚计数「五款游戏已上线」不能回到 README 的战报小节。
    expect(reportSection).not.toContain('五款游戏已上线');
  });

  it('documents the read-only deep link and the unusable-link state', () => {
    expect(reportSection).toContain('#/report/<game>/<code>');
    expect(reportSection).toContain('只读深链');
    expect(reportSection).toContain('共享战报卡');
    expect(reportSection).toContain('再玩一局');
    expect(reportSection).toContain('返回大厅');
    expect(reportSection).toContain('战报链接不可用');
    expect(reportSection).toMatch(/非法[^。\n]{0,10}不完整/);
  });

  it('documents the 320x640 layout and the 44px touch targets', () => {
    expect(reportSection).toContain('320×640');
    expect(reportSection).toMatch(/保存按钮[^。\n]{0,20}首屏/);
    expect(reportSection).toContain('不横向滚动');
    expect(reportSection).toContain('两个 CTA');
    expect(reportSection).toContain('≥44px');
  });

  it('links the screenshot index and the framework convention, and every local link exists', () => {
    expect(reportSection).toContain('docs/screenshots/README.md');
    expect(reportSection).toContain(SCREENSHOTS_INDEX_HEADING);
    expect(reportSection).toContain('docs/framework.md');
    expect(reportSection).toContain(FRAMEWORK_CONVENTION);

    const targets = localLinkTargets(reportSection);
    expect(
      targets,
      '战报小节应同时链到截图来源索引与 framework 约定',
    ).toEqual(
      expect.arrayContaining(['docs/screenshots/README.md', 'docs/framework.md']),
    );
    for (const target of targets) {
      expect(
        existsSync(join(ROOT, target)),
        `README 战报小节链接目标不存在：${target}`,
      ).toBe(true);
    }
  });

  it('documents the three-project report-card e2e entries', () => {
    for (const spec of [
      'tests/e2e/report-card.spec.ts',
      'tests/e2e/report-card.mobile.spec.ts',
      'tests/e2e/report-card.mobile.webkit.spec.ts',
    ]) {
      expect(README, `README 缺少战报用例入口：${spec}`).toContain(spec);
    }
    expect(reportSection).toContain('三套项目');

    const webkitDifferences = section(
      README,
      '### WebKit 模拟与真实 iOS Safari 的差异',
    );
    expect(webkitDifferences, 'WebKit 差异小节缺少战报用例').toContain('战报');
    expect(webkitDifferences).toContain(
      '桌面 Chromium、Pixel 7 与 mobile-webkit',
    );

    const knownLimitations = section(README, '## 已知限制');
    expect(knownLimitations, '已知限制小节缺少战报手机端枚举').toContain(
      '战报保存 / 深链',
    );
  });

  it('keeps the report-card cases in the test:e2e:webkit command row', () => {
    const row = commandRow('npm run test:e2e:webkit');
    expect(row).toContain('战报');
    expect(row).toContain('1080×1440');
    expect(row).toContain('深链');
    expect(row).toContain('320×640');
    expect(row).toContain('44px');
  });
});
