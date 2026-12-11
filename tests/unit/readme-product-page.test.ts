import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { games } from '../../src/games/registry';

/**
 * Structural guard for the README product page (Issue #1050 / t1).
 *
 * The README is the shop window: the first screen must say what this is (six
 * games, playable without installing), show the merged 1440×1000 lobby capture,
 * list every game with one gameplay line, explain why the repository is
 * unusual, and keep `快速开始` last. Only README.md, the committed hero PNG and
 * the screenshots README's provenance row are read here; the game structure
 * itself is covered by its own tests.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const SCREENSHOTS_README = readFileSync(
  join(ROOT, 'docs', 'screenshots', 'README.md'),
  'utf8',
);

const HERO_IMAGE = 'docs/screenshots/readme-hero-1440x1000.png';
const PRODUCT_NAME = 'Playground Arcade';
const PRODUCT_TITLE = `# ${PRODUCT_NAME}`;

/** The retired fixture disclaimer that must not open the README any more. */
const RETIRED_OPENING = [
  '本仓库用于验证 dsh-superagent 的端到端流程',
  '随时可能被自动改写',
  '供 dsh-superagent 做端到端测试使用',
] as const;

/** Phrases the product page must keep when it explains the pipeline. */
const PIPELINE_FACTS = [
  '每一行代码',
  '每一次评审',
  '每一次合并',
  '自动化流水线',
  '人只做产品和方向',
  '流水线试验场',
] as const;

const PIPELINE_TITLE = '为什么这个仓库特别';
const OVERVIEW_TITLE = '游戏与框架总览';
const NEW_GAME_TITLE = '新增一个游戏';
const KNOWN_LIMITATIONS_TITLE = '已知限制';
const QUICK_START_TITLE = '快速开始';
const PIPELINE_HEADING = `## ${PIPELINE_TITLE}`;
const OVERVIEW_HEADING = `## ${OVERVIEW_TITLE}`;
const NEW_GAME_HEADING = `## ${NEW_GAME_TITLE}`;
const KNOWN_LIMITATIONS_HEADING = `## ${KNOWN_LIMITATIONS_TITLE}`;
const QUICK_START_HEADING = `## ${QUICK_START_TITLE}`;

/** The moved Issue #11 delivery history now opens the 新增一个游戏 section. */
const ISSUE_HISTORY_MARKER = '本仓库从 Issue #11 起步';

/** The lobby capture already used as the first-screen hero, not repeated in 总览. */
const DUPLICATE_HUB_IMAGE = 'docs/screenshots/after-hub-desktop.png';

/** Copy `快速开始` must keep, in document order, after moving to the README end. */
const QUICK_START_MARKERS = [
  '要求 Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`',
  'npm install',
  'npm run dev',
  '打开 <http://localhost:5173>，点击「开始《镇煞》」直接开玩',
  '「进入空白画布」',
  '### 本地 pre-commit',
  'pip install pre-commit==4.7.0',
  'pre-commit install',
  'pre-commit run --all-files',
  'pre-commit 固定为 `4.7.0`，与 `.github/workflows/ci.yml` 的安装命令和缓存键保持一致。升级时请同步更新 CI 的安装命令与缓存键',
] as const;

/** Gameplay keywords each first-screen list line must carry, keyed by game id. */
const GAMEPLAY_KEYWORDS: Record<string, readonly string[]> = {
  snake: ['果实', '变长'],
  tetris: ['方块', '消行'],
  '2048': ['合并', '数字'],
  breakout: ['挡板', '砖块'],
  minesweeper: ['雷', '翻开'],
  'zhen-sha': ['格挡', '蓄势'],
};

/** Games shipped in the registry; `blank` only demonstrates the framework. */
const shippedGames = games.filter((game) => game.meta.id !== 'blank');

/** Text before the first level-2 heading: the product page's first screen. */
function opening(source: string): string {
  const firstSection = source.indexOf('\n## ');
  if (firstSection < 0) {
    throw new Error('README.md 缺少二级标题小节，无法定位产品页开场');
  }
  return source.slice(0, firstSection);
}

/** Body of one level-2 section, up to the next level-2 heading (or EOF). */
function sectionBody(source: string, heading: string): string {
  const start = source.indexOf(heading);
  if (start < 0) {
    throw new Error(`README.md 缺少小节：${heading}`);
  }
  const bodyStart = start + heading.length;
  const end = source.indexOf('\n## ', bodyStart);
  return source.slice(bodyStart, end === -1 ? undefined : end);
}

/** Every level-2 heading in document order. */
function level2Headings(source: string): string[] {
  return [...source.matchAll(/^## (.+)$/gm)].map((match) => match[1] ?? '');
}

/** Every markdown heading line, levels 1-6, in document order. */
function headingLines(source: string): string[] {
  return [...source.matchAll(/^#{1,6} .+$/gm)].map((match) => match[0]);
}

/** One gameplay bullet line directly below the hero image, if any. */
function gameplayLine(source: string, title: string): string | undefined {
  const heroIndex = source.indexOf(HERO_IMAGE);
  if (heroIndex < 0) {
    return undefined;
  }
  return source
    .slice(heroIndex)
    .split('\n')
    .find((line) => line.startsWith(`- **${title}**：`));
}

/** The hero sha256 documented in docs/screenshots/README.md, the single source. */
function documentedHeroSha256(): string {
  const row = SCREENSHOTS_README.split('\n').find((line) =>
    line.startsWith(`| \`${HERO_IMAGE.replace(/^docs\/screenshots\//u, '')}\` |`),
  );
  if (row === undefined) {
    throw new Error(
      `docs/screenshots/README.md 缺少首屏主视觉行：${HERO_IMAGE}`,
    );
  }
  const match = /`([0-9a-f]{64})`/u.exec(row);
  const hash = match?.[1];
  if (hash === undefined) {
    throw new Error(
      `docs/screenshots/README.md 的首屏主视觉行缺少 sha256：${HERO_IMAGE}`,
    );
  }
  return hash;
}

function assertProductOpening(source: string): void {
  const top = opening(source);
  expect(
    source.startsWith(`${PRODUCT_TITLE}\n`),
    `README 应以一级标题「${PRODUCT_NAME}」开头`,
  ).toBe(true);
  for (const retired of RETIRED_OPENING) {
    expect(
      top,
      `README 开头不应再出现旧的夹具说明：${retired}`,
    ).not.toContain(retired);
  }
  expect(top, 'README 开头应说明这是六款游戏').toMatch(/六款(?:完整)?游戏/);
  expect(top, 'README 开头应说明打开就玩').toContain('打开就玩');
  expect(top, 'README 开头应说明不用安装').toMatch(/不(?:用|需要)安装/);
  for (const game of shippedGames) {
    expect(top, `README 开头应列出${game.meta.title}`).toContain(
      game.meta.title,
    );
  }
}

function assertHeroImage(source: string): void {
  const top = opening(source);
  expect(
    top,
    `README 第一屏应引用首屏主视觉 ${HERO_IMAGE}`,
  ).toContain(`](${HERO_IMAGE})`);

  const heroPath = join(ROOT, HERO_IMAGE);
  expect(
    existsSync(heroPath),
    `README 首屏主视觉文件不存在：${HERO_IMAGE}`,
  ).toBe(true);
  const actual = createHash('sha256')
    .update(readFileSync(heroPath))
    .digest('hex');
  expect(
    actual,
    `README 首屏主视觉已被重拍或覆盖，应与 docs/screenshots/README.md 记录的 sha256 一致：${HERO_IMAGE}`,
  ).toBe(documentedHeroSha256());
}

function assertSixGameList(source: string): void {
  expect(shippedGames, '注册表应提供六款完整游戏').toHaveLength(6);
  const top = opening(source);
  expect(
    top,
    `README 第一屏缺少首屏主视觉 ${HERO_IMAGE}，无法定位六款游戏列表`,
  ).toContain(HERO_IMAGE);

  for (const game of shippedGames) {
    const line = gameplayLine(top, game.meta.title);
    expect(
      line,
      `README 首屏图下缺少「${game.meta.title}」的玩法列表行`,
    ).toBeDefined();
    if (line === undefined) {
      continue;
    }
    const description = line.slice(line.indexOf('：') + 1).trim();
    expect(
      description.length,
      `「${game.meta.title}」的玩法句太短，应给出至少一句玩法`,
    ).toBeGreaterThanOrEqual(8);
    const keywords = GAMEPLAY_KEYWORDS[game.meta.id];
    expect(
      keywords,
      `缺少 ${game.meta.id} 的玩法关键词，新增游戏时同步补充产品页测试`,
    ).toBeDefined();
    for (const keyword of keywords ?? []) {
      expect(
        description,
        `「${game.meta.title}」的玩法句缺少关键词「${keyword}」`,
      ).toContain(keyword);
    }
  }
}

function assertPipelineSection(source: string): void {
  const matches = level2Headings(source).filter(
    (heading) => heading === PIPELINE_TITLE,
  );
  expect(
    matches,
    `README 应恰有一个二级小节「${PIPELINE_HEADING}」`,
  ).toHaveLength(1);
  const body = sectionBody(source, PIPELINE_HEADING);
  for (const fact of PIPELINE_FACTS) {
    expect(
      body,
      `「为什么这个仓库特别」缺少：${fact}`,
    ).toContain(fact);
  }
}

function assertQuickStartLast(source: string): void {
  const headings = level2Headings(source);
  const knownIndex = headings.indexOf(KNOWN_LIMITATIONS_TITLE);
  const quickIndex = headings.indexOf(QUICK_START_TITLE);
  expect(knownIndex, `README 缺少「${KNOWN_LIMITATIONS_HEADING}」小节`).toBeGreaterThan(
    -1,
  );
  expect(quickIndex, `README 缺少「${QUICK_START_HEADING}」小节`).toBeGreaterThan(
    -1,
  );
  expect(
    quickIndex,
    `「${QUICK_START_HEADING}」应位于「${KNOWN_LIMITATIONS_HEADING}」之后`,
  ).toBeGreaterThan(knownIndex);
  expect(
    headings.at(-1),
    `「${QUICK_START_HEADING}」应是 README 最后一个二级小节`,
  ).toBe(QUICK_START_TITLE);

  const body = sectionBody(source, QUICK_START_HEADING);
  let previousIndex = -1;
  for (const marker of QUICK_START_MARKERS) {
    const index = body.indexOf(marker);
    expect(index, `README「快速开始」缺少：${marker}`).toBeGreaterThan(-1);
    expect(
      index,
      `README「快速开始」内容顺序被改动：${marker}`,
    ).toBeGreaterThan(previousIndex);
    previousIndex = index;
  }
}

function assertSingleProductNameHeading(source: string): void {
  const named = headingLines(source).filter((heading) =>
    heading.includes(PRODUCT_NAME),
  );
  expect(
    named,
    `README 中带「${PRODUCT_NAME}」的标题应只有一级标题「${PRODUCT_TITLE}」`,
  ).toEqual([PRODUCT_TITLE]);
}

function assertOverviewSection(source: string): void {
  const headings = level2Headings(source);
  const pipelineIndex = headings.indexOf(PIPELINE_TITLE);
  const overviewIndex = headings.indexOf(OVERVIEW_TITLE);
  expect(
    pipelineIndex,
    `README 缺少「${PIPELINE_HEADING}」小节`,
  ).toBeGreaterThan(-1);
  expect(
    overviewIndex,
    `README 缺少「${OVERVIEW_HEADING}」小节`,
  ).toBeGreaterThan(-1);
  expect(
    overviewIndex,
    `「${OVERVIEW_HEADING}」应位于「${PIPELINE_HEADING}」之后`,
  ).toBeGreaterThan(pipelineIndex);

  const firstGameplayIndex = headings.findIndex((heading) =>
    heading.endsWith('玩法'),
  );
  expect(firstGameplayIndex, 'README 缺少游戏玩法小节').toBeGreaterThan(-1);
  expect(
    overviewIndex,
    `「${OVERVIEW_HEADING}」应位于各游戏玩法小节之前`,
  ).toBeLessThan(firstGameplayIndex);

  const body = sectionBody(source, OVERVIEW_HEADING);
  expect(
    body,
    `「${OVERVIEW_HEADING}」不应再以 Issue #11 交付史开场`,
  ).not.toContain('Issue #11 的交付');
  expect(
    body,
    `「${OVERVIEW_HEADING}」不应再重复首屏主视觉之外的大厅截图 ${DUPLICATE_HUB_IMAGE}`,
  ).not.toContain(DUPLICATE_HUB_IMAGE);
}

function assertMigratedIssueHistory(source: string): void {
  const body = sectionBody(source, NEW_GAME_HEADING);
  expect(
    body,
    `「${NEW_GAME_HEADING}」应包含迁移后的 Issue #11 历史段`,
  ).toContain(ISSUE_HISTORY_MARKER);
  for (const issue of ['Issue #11', 'Issue #19', 'Issue #250'] as const) {
    expect(
      body,
      `「${NEW_GAME_HEADING}」的历史段应保留 ${issue}`,
    ).toContain(issue);
  }
  expect(body, '历史段应保留「第六款完整游戏」事实').toContain(
    '第六款完整游戏',
  );
  for (const game of shippedGames) {
    expect(body, `历史段应保留「${game.meta.title}」`).toContain(
      game.meta.title,
    );
  }
}

describe('README product page', () => {
  it('opens with the product pitch instead of the retired fixture disclaimer', () => {
    assertProductOpening(README);
  });

  it('shows the merged lobby capture as the first-screen hero image', () => {
    assertHeroImage(README);
  });

  it('lists all six games with one gameplay line each below the hero image', () => {
    assertSixGameList(README);
  });

  it('keeps a 为什么这个仓库特别 section with the automated-pipeline story', () => {
    assertPipelineSection(README);
  });

  it('keeps only the H1 as the heading that repeats the product name', () => {
    assertSingleProductNameHeading(README);
  });

  it('places 游戏与框架总览 after 为什么这个仓库特别 without history or the duplicate hub capture', () => {
    assertOverviewSection(README);
  });

  it('moves the Issue #11 delivery history into 新增一个游戏', () => {
    assertMigratedIssueHistory(README);
  });

  it('moves 快速开始 after 已知限制 and keeps it as the last level-2 section', () => {
    assertQuickStartLast(README);
  });
});

describe('README product page guards', () => {
  it('rejects the retired fixture opening', () => {
    const retired = `${PRODUCT_TITLE}\n\n本仓库用于验证 dsh-superagent 的端到端流程，随时可能被自动改写。\n\n供 dsh-superagent 做端到端测试使用。\n\n## 仓库说明\n`;
    expect(() => assertProductOpening(retired)).toThrow(/不应再出现旧的夹具说明/);
  });

  it('rejects a first screen that loses the merged hero image', () => {
    const withoutHero = README.replace(
      `(${HERO_IMAGE})`,
      '(docs/screenshots/after-hub-desktop.png)',
    );
    expect(() => assertHeroImage(withoutHero)).toThrow(/readme-hero-1440x1000/);
  });

  it('rejects a six-game list that loses one gameplay line', () => {
    const missingSnake = README.replace(/^- \*\*贪食蛇\*\*：.*$/m, '');
    expect(() => assertSixGameList(missingSnake)).toThrow(/贪食蛇/);
  });

  it('rejects a missing or demoted pipeline section', () => {
    const missing = README.replace(PIPELINE_HEADING, '## 仓库说明');
    expect(() => assertPipelineSection(missing)).toThrow(/为什么这个仓库特别/);

    const demoted = README.replace(PIPELINE_HEADING, `### ${PIPELINE_TITLE}`);
    expect(() => assertPipelineSection(demoted)).toThrow(/为什么这个仓库特别/);
  });

  it('rejects a 快速开始 that is not after 已知限制', () => {
    const misplaced = README.replace(
      KNOWN_LIMITATIONS_HEADING,
      `${QUICK_START_HEADING}\n\n旧位置的快速开始。\n\n${KNOWN_LIMITATIONS_HEADING}`,
    );
    expect(() => assertQuickStartLast(misplaced)).toThrow(/之后/);
  });

  it('rejects a 快速开始 that is not the last level-2 section', () => {
    const withAppendix = `${README}\n## 附录\n\n追加的小节。\n`;
    expect(() => assertQuickStartLast(withAppendix)).toThrow(/最后一个/);
  });

  it('rejects a second heading that repeats the product name', () => {
    const duplicated = `${PRODUCT_TITLE}\n\n## ${PRODUCT_NAME}：共享网页游戏框架\n\n${README.slice(
      PRODUCT_TITLE.length,
    )}`;
    expect(() => assertSingleProductNameHeading(duplicated)).toThrow(
      /Playground Arcade/,
    );
  });

  it('rejects an overview section that keeps the issue history or the duplicate hub capture', () => {
    const withHistory = README.replace(
      OVERVIEW_HEADING,
      `${OVERVIEW_HEADING}\n\n这是 Issue #11 的交付：旧的总览开场。`,
    );
    expect(() => assertOverviewSection(withHistory)).toThrow(/Issue #11 的交付/);

    const withHubCapture = README.replace(
      OVERVIEW_HEADING,
      `${OVERVIEW_HEADING}\n\n![Playground Arcade 大厅](${DUPLICATE_HUB_IMAGE})`,
    );
    expect(() => assertOverviewSection(withHubCapture)).toThrow(
      /after-hub-desktop/,
    );
  });

  it('rejects 游戏与框架总览 placed before 为什么这个仓库特别', () => {
    const swapped = README.replace(OVERVIEW_HEADING, '## __OVERVIEW__')
      .replace(PIPELINE_HEADING, OVERVIEW_HEADING)
      .replace('## __OVERVIEW__', PIPELINE_HEADING);
    expect(() => assertOverviewSection(swapped)).toThrow(/之后/);
  });

  it('rejects 新增一个游戏 that lost the migrated Issue #11 history', () => {
    const withoutHistory = README.replace(/^本仓库从 Issue #11 起步.*$/m, '');
    expect(() => assertMigratedIssueHistory(withoutHistory)).toThrow(
      /Issue #11/,
    );
  });
});
