import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SnakeDuel } from '../../src/games/snake/duel';
import { DUEL_KEY_BINDINGS } from '../../src/games/snake/duel-view-contract';
import {
  collectPlaywrightListSync,
  parseDocumentedE2eCount,
  parsePlaywrightList,
} from '../../scripts/lib/e2e-doc-counts.mjs';
import { DEFAULT_SNAKE_CONFIG } from '../../src/games/snake/engine';

/**
 * Regression guard for docs/snake-design.md after snake moved to the shared
 * Canvas 2D runtime (#1204 / #1229 / #1230). It pins the implementation
 * wording to the current `src/games/snake/` sources and keeps the existing
 * screenshot evidence, e2e counts and generated unit-test-count conventions
 * intact.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SNAKE_DESIGN = readFileSync(join(ROOT, 'docs', 'snake-design.md'), 'utf8');
const SNAKE_VIEW = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'snake-view.ts'),
  'utf8',
);
const SNAKE_SCENE = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'scene.ts'),
  'utf8',
);
const CANVAS2D = readFileSync(
  join(ROOT, 'src', 'engine', 'canvas2d.ts'),
  'utf8',
);
const SNAKE_SPEC = readFileSync(
  join(ROOT, 'tests', 'e2e', 'snake.spec.ts'),
  'utf8',
);
const SNAKE_MOBILE_CASES = readFileSync(
  join(ROOT, 'tests', 'e2e', 'snake-mobile-cases.ts'),
  'utf8',
);
const SNAKE_DUEL_CASES = readFileSync(
  join(ROOT, 'tests', 'e2e', 'snake-duel-cases.ts'),
  'utf8',
);
const SNAKE_DUEL = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel.ts'),
  'utf8',
);
const SNAKE_DUEL_SCENE = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel-scene.ts'),
  'utf8',
);
const SNAKE_DUEL_CONTRACT = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel-view-contract.ts'),
  'utf8',
);
const SNAKE_DUEL_COPY = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel-view-copy.ts'),
  'utf8',
);
const SNAKE_DEBUG = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'debug.ts'),
  'utf8',
);
const SNAKE_VIEW_TESTS = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'snake-view.test.ts'),
  'utf8',
);
const SNAKE_DUEL_TESTS = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel.test.ts'),
  'utf8',
);
const SNAKE_DUEL_SCENE_TESTS = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel-scene.test.ts'),
  'utf8',
);
const SNAKE_DUEL_CONTRACT_TESTS = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel-view-contract.test.ts'),
  'utf8',
);
const SNAKE_DUEL_COPY_TESTS = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel-view-copy.test.ts'),
  'utf8',
);
const SNAKE_DUEL_CSS_TESTS = readFileSync(
  join(ROOT, 'src', 'games', 'snake', 'duel-view-css.test.ts'),
  'utf8',
);

/** The Markdown heading level of a line, or 0 when it is not a heading. */
function headingLevel(line: string): number {
  return /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;
}

/** Start/end line indices of one heading-delimited section, or null. */
function sectionBounds(
  text: string,
  heading: string,
): { start: number; end: number } | null {
  const lines = text.split('\n');
  const level = headingLevel(heading);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) {
    return null;
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const nextLevel = headingLevel(lines[index] ?? '');
    if (nextLevel > 0 && nextLevel <= level) {
      end = index;
      break;
    }
  }
  return { start, end };
}

/** One section body, or null when the heading is missing. */
function sectionOrNull(text: string, heading: string): string | null {
  const bounds = sectionBounds(text, heading);
  if (bounds === null) {
    return null;
  }
  return text
    .split('\n')
    .slice(bounds.start + 1, bounds.end)
    .join('\n');
}

/** One section body, ending at the next heading of the same or higher level. */
function section(text: string, heading: string): string {
  const body = sectionOrNull(text, heading);
  if (body === null) {
    throw new Error(`missing heading: ${heading}`);
  }
  return body;
}

/** Replace one section body while keeping the heading and surrounding text. */
function replaceSection(
  text: string,
  heading: string,
  replace: (body: string) => string,
): string {
  const bounds = sectionBounds(text, heading);
  if (bounds === null) {
    throw new Error(`missing heading: ${heading}`);
  }
  const lines = text.split('\n');
  const body = lines.slice(bounds.start + 1, bounds.end).join('\n');
  return [
    ...lines.slice(0, bounds.start + 1),
    ...replace(body).split('\n'),
    ...lines.slice(bounds.end),
  ].join('\n');
}

const SCOPE = section(SNAKE_DESIGN, '## 范围');
const DUEL = section(SNAKE_DESIGN, '## 双人同屏');
const DUEL_DEBUG = section(SNAKE_DESIGN, '### 只读调试接缝');
const STRUCTURE = section(SNAKE_DESIGN, '## 结构');
const RENDERING = section(SNAKE_DESIGN, '## 渲染与输入');
const TESTS = section(SNAKE_DESIGN, '## 测试');
const SCREENSHOTS = section(SNAKE_DESIGN, '### 截图');

/** Facts every two-player platform limitation must state. */
const PLATFORM_FACTS = [
  '仅限桌面',
  '桌面支持键盘与手柄两种分座',
  '键盘为玩家 1 方向键 / 玩家 2 WASD',
  '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
  '单手柄时玩家 2 仍可用键盘',
  '手机 / 窄屏不显示双人入口',
  '不支持触屏、联机或观战',
] as const;

/** Desktop-keyboard-only wording that contradicts keyboard + gamepad seating. */
const EXCLUSIVE_PLATFORM_SOURCE =
  '桌面键盘限定|仅支持桌面键盘|两名玩家共用一套键盘|共用一套键盘|仅支持键盘';

/** One of the four platform-limitation locations in docs/snake-design.md. */
interface PlatformLocation {
  readonly label: string;
  readonly heading: string;
  readonly matches: (line: string) => boolean;
}

const PLATFORM_LOCATIONS: readonly PlatformLocation[] = [
  {
    label: '范围里的双人同屏平台说明',
    heading: '## 范围',
    matches: (line) => line.includes('双人同屏模式'),
  },
  {
    label: '双人同屏开头的平台说明',
    heading: '## 双人同屏',
    matches: (line) => line.trimStart().startsWith('双人模式'),
  },
  {
    label: '双人规则表的平台行',
    heading: '## 双人同屏',
    matches: (line) => line.trimStart().startsWith('| 平台 |'),
  },
  {
    label: '已知限制的双人同屏条目',
    heading: '## 已知限制',
    matches: (line) => line.trimStart().startsWith('- 双人同屏'),
  },
];

function platformLocationText(
  text: string,
  location: PlatformLocation,
): string | null {
  const body = sectionOrNull(text, location.heading);
  if (body === null) {
    return null;
  }
  return body.split('\n').find((line) => location.matches(line)) ?? null;
}

function replacePlatformLocation(
  text: string,
  location: PlatformLocation,
  from: string,
  to: string,
): string {
  return replaceSection(text, location.heading, (body) => {
    let replaced = false;
    const lines = body.split('\n').map((line) => {
      if (replaced || !location.matches(line) || !line.includes(from)) {
        return line;
      }
      replaced = true;
      return line.split(from).join(to);
    });
    if (!replaced) {
      throw new Error(
        `platform location missing text: ${location.label}: ${from}`,
      );
    }
    return lines.join('\n');
  });
}

function exclusivePlatformWording(text: string): string[] {
  return [...text.matchAll(new RegExp(EXCLUSIVE_PLATFORM_SOURCE, 'gu'))].map(
    (match) => match[0],
  );
}

/** Collect platform-limit problems, shared by the mutation tests. */
function collectPlatformProblems(text: string): string[] {
  const problems: string[] = [];
  for (const location of PLATFORM_LOCATIONS) {
    const target = platformLocationText(text, location);
    if (target === null) {
      problems.push(`docs/snake-design.md 缺少${location.label}`);
      continue;
    }
    for (const fact of PLATFORM_FACTS) {
      if (!target.includes(fact)) {
        problems.push(
          `docs/snake-design.md ${location.label}缺少必需平台事实：${fact}`,
        );
      }
    }
  }
  for (const wording of exclusivePlatformWording(text)) {
    problems.push(`docs/snake-design.md 仍含独占桌面键盘表述：${wording}`);
  }
  return problems;
}

/** The `### 端到端（N）` section body, whatever its current total is. */
function e2eSection(text: string): string {
  const heading = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => /^### 端到端（\d+）$/.test(line));
  if (heading === undefined) {
    throw new Error('missing e2e section heading');
  }
  return section(text, heading);
}

interface PlaywrightListSuite {
  title?: string;
  file?: string;
  specs?: Array<{
    title?: string;
    tests?: Array<{ projectName?: string }>;
  }>;
  suites?: PlaywrightListSuite[];
}

/** Every listed snake test with its defining file and Playwright project. */
function listedSnakeTests(
  reportText: string,
): Array<{ file: string; project: string; title: string }> {
  const report = JSON.parse(reportText) as { suites?: PlaywrightListSuite[] };
  const rows: Array<{ file: string; project: string; title: string }> = [];

  const visit = (
    suites: PlaywrightListSuite[] | undefined,
    parentFile: string,
  ): void => {
    for (const suite of suites ?? []) {
      const file = suite.file ?? parentFile;
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests ?? []) {
          if (
            typeof test.projectName !== 'string' ||
            (!/^snake(?:-|\.)/.test(file) &&
              !(
                file === 'classic-keyboard-cases.ts' &&
                /^snake\b/.test(spec.title ?? '')
              ))
          ) {
            continue;
          }
          rows.push({
            file,
            project: test.projectName,
            title: spec.title ?? '',
          });
        }
      }
      visit(suite.suites, file);
    }
  };

  visit(report.suites, '');
  return rows;
}

describe('snake design doc follows the Canvas 2D implementation (#1230)', () => {
  it('no longer keeps the pre-migration Phaser / Graphics wording', () => {
    expect(SNAKE_DESIGN).not.toMatch(/Phaser/i);
    expect(SNAKE_DESIGN).not.toContain('phaser2d');
    expect(SNAKE_DESIGN).not.toContain('createPhaser2DGame');
    expect(SNAKE_DESIGN).not.toMatch(/\bGraphics\b/);
    expect(SNAKE_DESIGN).not.toMatch(/\bWebGL\b/);
  });

  it('describes scene.ts as the Canvas 2D scene in the scope and file tree', () => {
    expect(SCOPE).toContain('Canvas 2D 场景');
    expect(SCOPE).not.toContain('Phaser');

    const sceneLine = STRUCTURE.split('\n').find((line) =>
      line.trimStart().startsWith('scene.ts'),
    );
    expect(sceneLine).toBeDefined();
    expect(sceneLine).toContain('Canvas 2D 场景');
    expect(sceneLine).toContain('固定 tick 截图接缝');
    expect(sceneLine).not.toMatch(/Phaser|Graphics/);

    const fixedTicksLine = STRUCTURE.split('\n').find((line) =>
      line.trimStart().startsWith('fixed-ticks.ts'),
    );
    expect(fixedTicksLine).toBeDefined();
    expect(fixedTicksLine).toContain('固定 tick 推进循环');
    expect(fixedTicksLine).not.toMatch(/Phaser/);
  });

  it('documents the Canvas 2D dependency direction instead of phaser2d', () => {
    const sceneDependency = STRUCTURE.split('\n').find((line) =>
      line.includes('`scene.ts` 依赖'),
    );
    expect(sceneDependency).toBeDefined();
    expect(sceneDependency).toContain('../../engine/canvas2d');
    expect(sceneDependency).toContain('event.target');
    expect(sceneDependency).not.toMatch(/phaser2d|Phaser/i);

    const viewDependency = STRUCTURE.split('\n').find((line) =>
      line.includes('`snake-view.ts` 依赖'),
    );
    expect(viewDependency).toBeDefined();
    expect(viewDependency).toContain('../../engine/canvas2d');
    expect(viewDependency).toContain('./scene');
    expect(viewDependency).not.toContain('phaser2d');

    // The doc mirrors the actual dynamic imports in the view and scene source.
    expect(SNAKE_VIEW).toContain("import('../../engine/canvas2d')");
    expect(SNAKE_VIEW).toContain("import('./scene')");
    expect(SNAKE_VIEW).not.toContain('phaser2d');
    expect(SNAKE_SCENE).toContain("from '../../engine/canvas2d'");
    expect(SNAKE_SCENE).toContain("from '../../core/input'");
    expect(SNAKE_SCENE).toContain('isEditableTarget');
    expect(SNAKE_SCENE).toContain("closest('[data-direction]')");
  });

  it('describes createCanvas2D sizing / DPR, immediate drawing and scene key handling', () => {
    expect(RENDERING).toContain('createCanvas2D()');
    expect(RENDERING).toContain('devicePixelRatio');
    expect(RENDERING).toContain('backing store');
    expect(RENDERING).toContain('ResizeObserver');
    expect(RENDERING).toContain('Canvas 2D 即时绘制');
    expect(RENDERING).toContain('clear()');
    expect(RENDERING).toContain('SnakeScene.keyDown()');
    expect(RENDERING).toContain('window');
    expect(RENDERING).toContain('keydown');
    expect(RENDERING).toContain('keyup');
    expect(RENDERING).toContain('WeakSet<KeyboardEvent>');
    expect(RENDERING).not.toMatch(/Phaser|Graphics|createPhaser2DGame/i);
    expect(CANVAS2D).toContain("window.addEventListener('keydown'");
    expect(CANVAS2D).toContain("window.addEventListener('keyup'");
    expect(CANVAS2D).toContain("window.addEventListener('orientationchange'");
    expect(CANVAS2D).toContain('new ResizeObserver');
  });

  it('keeps screenshot determinism, frozen repaint wording and historical evidence rules', () => {
    expect(SCREENSHOTS).toContain('固定首果');
    expect(SCREENSHOTS).toContain('?seed=7&ticks=3');
    expect(SCREENSHOTS).toContain('backing store');
    expect(SCREENSHOTS).toContain('onFixedTicks');
    expect(SCREENSHOTS).toContain('#14 历史证据');
    expect(SCREENSHOTS).toContain('--allow-historical-overwrite');
    expect(SCREENSHOTS).toContain(
      'npm run screenshots:container -- screenshots:snake --allow-historical-overwrite',
    );
    expect(SCREENSHOTS).toContain('capture-sha256-manifest.json');
    expect(SCREENSHOTS).toContain('--before');
    expect(SCREENSHOTS).toContain('60c0206');
    expect(SCREENSHOTS).toContain('sha256 完全一致');
    expect(SCREENSHOTS).not.toMatch(/Phaser|Graphics|WebGL/i);
  });

  it('keeps the generated unit-test count line untouched', () => {
    const unitCountLines = SNAKE_DESIGN.split('\n').filter((line) =>
      line.includes('`npm run test:unit`'),
    );
    expect(unitCountLines).toHaveLength(1);
    expect(unitCountLines[0]).toMatch(
      /^运行：`npm run test:unit`（全仓 \d+ 个用例）。$/,
    );
  });
});

describe('snake design doc e2e counts and coverage', () => {
  it('matches the Playwright --list manifest for snake projects and the overall e2e count', () => {
    const manifest = collectPlaywrightListSync();
    const measured = parsePlaywrightList(manifest.reportText, manifest.reportPath);
    const documented = parseDocumentedE2eCount(
      SNAKE_DESIGN,
      'docs/snake-design.md',
    );
    expect(documented.total).toBe(measured.total);
    expect(documented.chromium).toBe(measured.byProject.chromium ?? 0);
    expect(documented.mobile).toBe(measured.byProject.mobile ?? 0);
    expect(documented.mobileWebkit).toBe(measured.byProject['mobile-webkit'] ?? 0);

    const snakeRows = listedSnakeTests(manifest.reportText);
    const desktop = snakeRows.filter((row) => row.project === 'chromium');
    const mobile = snakeRows.filter((row) => row.project === 'mobile');
    const webkit = snakeRows.filter((row) => row.project === 'mobile-webkit');
    const desktopSpec = desktop.filter(
      (row) => row.file === 'snake.spec.ts',
    ).length;
    const mobileCases = mobile.filter(
      (row) => row.file === 'snake-mobile-cases.ts',
    ).length;
    const pixelCases = desktop.filter(
      (row) => row.file === 'snake-pixels.ts',
    ).length;
    const pixelTotal = snakeRows.filter(
      (row) => row.file === 'snake-pixels.ts',
    ).length;
    const resumeCases = desktop.filter(
      (row) => row.file === 'snake-resume-cases.ts',
    ).length;
    const resumeTotal = snakeRows.filter(
      (row) => row.file === 'snake-resume-cases.ts',
    ).length;
    const classicCases = desktop.filter(
      (row) => row.file === 'classic-keyboard-cases.ts',
    ).length;
    const classicTotal = snakeRows.filter(
      (row) => row.file === 'classic-keyboard-cases.ts',
    ).length;
    const duelDesktop = desktop.filter(
      (row) => row.file === 'snake-duel-cases.ts',
    ).length;
    const duelMobile = mobile.filter(
      (row) => row.file === 'snake-duel-cases.ts',
    ).length;
    const duelWebkit = webkit.filter(
      (row) => row.file === 'snake-duel-cases.ts',
    ).length;
    const duelTotal = snakeRows.filter(
      (row) => row.file === 'snake-duel-cases.ts',
    ).length;

    expect(desktopSpec).toBeGreaterThan(0);
    expect(mobileCases).toBeGreaterThan(0);
    expect(pixelCases).toBeGreaterThan(0);
    expect(resumeCases).toBeGreaterThan(0);
    expect(classicCases).toBeGreaterThan(0);
    expect(
      mobile.filter((row) => row.file === 'classic-keyboard-cases.ts').length,
    ).toBe(classicCases);
    expect(
      webkit.filter((row) => row.file === 'classic-keyboard-cases.ts').length,
    ).toBe(classicCases);
    expect(classicTotal).toBe(classicCases * 3);
    expect(
      webkit.filter((row) => row.file === 'snake-mobile-cases.ts').length,
    ).toBe(mobileCases);
    expect(
      mobile.filter((row) => row.file === 'snake-pixels.ts').length,
    ).toBe(pixelCases);
    expect(
      webkit.filter((row) => row.file === 'snake-pixels.ts').length,
    ).toBe(pixelCases);
    expect(
      mobile.filter((row) => row.file === 'snake-resume-cases.ts').length,
    ).toBe(resumeCases);
    expect(
      webkit.filter((row) => row.file === 'snake-resume-cases.ts').length,
    ).toBe(resumeCases);
    expect(resumeTotal).toBe(resumeCases * 3);
    expect(duelDesktop).toBeGreaterThan(0);
    expect(duelMobile).toBeGreaterThan(0);
    expect(duelWebkit).toBe(duelMobile);
    expect(duelTotal).toBe(duelDesktop + duelMobile + duelWebkit);
    expect(duelTotal).toBe(6);

    const heading = `### 端到端（${snakeRows.length}）`;
    expect(SNAKE_DESIGN).toContain(heading);
    const E2E = e2eSection(SNAKE_DESIGN);
    expect(E2E).toContain(`\`tests/e2e/snake.spec.ts\`（桌面 ${desktopSpec} 个）`);
    expect(E2E).toContain(
      `\`tests/e2e/snake-mobile-cases.ts\`（手机 ${mobileCases} 个，Chromium 手机与 WebKit 手机各运行一遍，共 ${mobileCases * 2} 条）`,
    );
    expect(E2E).toContain(
      `\`tests/e2e/snake-resume-cases.ts\`（${resumeCases} 个共享续玩用例，在三个项目各跑一遍，共 ${resumeTotal} 条）`,
    );
    expect(E2E).toContain(
      `\`tests/e2e/snake-pixels.ts\`（${pixelCases} 个共享像素用例，在三个项目各跑一遍，共 ${pixelTotal} 条）`,
    );
    expect(E2E).toContain(
      `\`tests/e2e/classic-keyboard-cases.ts\`（${classicCases} 个共享键盘闭环用例，在三个项目各跑一遍，共 ${classicTotal} 条）`,
    );
    expect(E2E).toContain(
      `\`tests/e2e/snake-duel-cases.ts\`（桌面 ${duelDesktop} 个双人用例在 Chromium 桌面运行，手机 ${duelMobile} 个双人用例在 Chromium 手机与 WebKit 手机各运行一遍，共 ${duelTotal} 条）`,
    );
    expect(E2E).toContain(
      `合计桌面 ${desktop.length} 条（${desktopSpec} + ${pixelCases} + ${resumeCases} + ${classicCases} + ${duelDesktop}）、手机 ${mobile.length} 条（${mobileCases} + ${pixelCases} + ${resumeCases} + ${classicCases} + ${duelMobile}）、WebKit ${webkit.length} 条（${mobileCases} + ${pixelCases} + ${resumeCases} + ${classicCases} + ${duelWebkit}），共 ${snakeRows.length} 条`,
    );
    for (const phrase of [
      'snake-duel-start',
      '玩家 1 胜',
      '玩家 2 胜',
      '平局',
      '再来一局',
      '返回大厅',
      '逐字节不变',
      '零 fetch / XHR / WebSocket',
    ]) {
      expect(E2E, `snake e2e docs should mention ${phrase}`).toContain(phrase);
    }
    expect(SNAKE_DUEL_CASES).toContain('defineSnakeDuelDesktopCases');
    expect(SNAKE_DUEL_CASES).toContain('defineSnakeDuelMobileCases');
  });

  it('documents the three-tier best score coverage asserted by desktop and mobile e2e', () => {
    const E2E = e2eSection(SNAKE_DESIGN);
    expect(E2E).toContain('三档最高分');
    expect(E2E).toContain('`normal` 档回退旧版 `snake.highscore`');
    expect(E2E).toContain('`hard` 档显示 0 且不借用其他档分数');
    expect(E2E).toContain('`easy` 档显示自己的 5 分');
    expect(E2E).toContain('只把超过当前档的新高分写入当前档且不改其他档与旧版键');
    expect(E2E).toContain('刷新后保持当前档与更新后的最高分');

    const tierBestTitle =
      'shows each tier best score, keeps it after reload and records a higher current-tier score';
    expect(SNAKE_SPEC).toContain(tierBestTitle);
    expect(SNAKE_MOBILE_CASES).toContain(tierBestTitle);
  });
});

describe('snake design doc follows the two-player duel implementation (#1695)', () => {
  function finishDuel(duel: SnakeDuel, limit = 40): void {
    for (
      let tick = 0;
      tick < limit && duel.currentStatus === 'running';
      tick += 1
    ) {
      duel.step();
    }
    expect(duel.currentStatus, 'duel should reach a settlement').toBe('over');
  }

  it('pins the duel rules to the duel defaults and real outcomes', () => {
    for (const phrase of [
      '20 × 20 共享棋盘',
      '两条蛇初始镜像、长度 3',
      '双蛇在每个 tick 同时移动',
      '撞墙、撞自己身体或撞对方身体判负',
      '同一 tick 双方都死亡时平局',
      '初始每步 150 ms；每吃一个食物 -6 ms，最低 70 ms',
      '速度由双方共享',
      '仅限桌面',
      '桌面支持键盘与手柄两种分座',
      '键盘为玩家 1 方向键 / 玩家 2 WASD',
      '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
      '单手柄时玩家 2 仍可用键盘',
      '手机 / 窄屏不显示双人入口',
      '不支持触屏、联机或观战',
      '双人模式本身不读写单人续玩 `snake.run`',
      '`snake.best.*` 与旧版 `snake.highscore`',
      '`report.history`',
      '`achievement.progress`',
      '`daily.history`',
      '`ghost.history`',
      '全程不发起 fetch / XHR / WebSocket',
      '同 tick 只有一方存活则另一方胜',
    ]) {
      expect(DUEL, `duel rules should mention ${phrase}`).toContain(phrase);
    }

    expect(DEFAULT_SNAKE_CONFIG).toMatchObject({
      width: 20,
      height: 20,
      initialLength: 3,
      initialStepMs: 150,
      minStepMs: 70,
      speedUpMs: 6,
      scorePerFood: 10,
    });
    expect(SNAKE_DUEL).toContain(
      'this.stepMs = Math.max(this.config.minStepMs, this.stepMs - this.config.speedUpMs)',
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      'speeds the shared tick from 150 ms by 6 ms per fruit down to 70 ms',
    );

    const fresh = new SnakeDuel({ seed: 7 });
    expect(fresh.currentStatus).toBe('ready');
    const opening = fresh.snapshot();
    expect(opening).toMatchObject({
      width: 20,
      height: 20,
      stepMs: 150,
      status: 'ready',
      winner: null,
    });
    expect(opening.player1.snake).toHaveLength(3);
    expect(opening.player2.snake).toHaveLength(3);
    expect(opening.player1.direction).toBe('right');
    expect(opening.player2.direction).toBe('left');
    expect(opening.food).not.toBeNull();

    fresh.start();
    finishDuel(fresh, 10);
    expect(fresh.snapshot().winner).toBe('draw');

    const wall = new SnakeDuel({ seed: 7 });
    wall.start();
    expect(wall.turn('player2', 'up')).toBe(true);
    finishDuel(wall);
    expect(wall.snapshot().winner).toBe('player1');
    expect(wall.snapshot().player2.alive).toBe(false);

    const selfCollision = new SnakeDuel({
      seed: 7,
      initialFood: { x: 0, y: 0 },
      initialPlayer1: [
        { x: 2, y: 2 },
        { x: 2, y: 3 },
        { x: 1, y: 3 },
        { x: 1, y: 2 },
        { x: 1, y: 1 },
      ],
      initialPlayer2: [
        { x: 8, y: 8 },
        { x: 7, y: 8 },
        { x: 6, y: 8 },
      ],
      initialDirections: { player1: 'up', player2: 'right' },
    });
    selfCollision.start();
    expect(selfCollision.turn('player1', 'left')).toBe(true);
    expect(selfCollision.step()).toBe('finished');
    expect(selfCollision.snapshot().winner).toBe('player2');
    expect(selfCollision.snapshot().player1.alive).toBe(false);

    const otherCollision = new SnakeDuel({
      seed: 7,
      initialFood: { x: 0, y: 0 },
      initialPlayer1: [
        { x: 5, y: 5 },
        { x: 4, y: 5 },
        { x: 3, y: 5 },
      ],
      initialPlayer2: [
        { x: 6, y: 4 },
        { x: 6, y: 5 },
        { x: 6, y: 6 },
      ],
      initialDirections: { player1: 'right', player2: 'up' },
    });
    otherCollision.start();
    expect(otherCollision.step()).toBe('finished');
    expect(otherCollision.snapshot().winner).toBe('player2');
    expect(otherCollision.snapshot().player1.alive).toBe(false);

    expect(SNAKE_DUEL_TESTS).toContain(
      "it('starts a 20x20 ready duel with mirrored length-3 snakes and one loose fruit'",
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      "it('ends in a draw when both heads claim the same empty cell'",
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      "it('awards player2 the win when player1 hits a wall'",
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      "it('kills player1 when its head runs into its own body'",
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      "it('kills a snake that enters the other snake body'",
    );
  });

  it('keeps the duel module structure and dependency direction in sync', () => {
    for (const [file, description] of [
      ['duel.ts', '双人规则引擎'],
      ['duel-scene.ts', '双人 Canvas 2D 场景'],
      ['duel-view-contract.ts', '双人契约'],
      ['duel-view-copy.ts', '双人可见文案'],
    ] as const) {
      const line = STRUCTURE.split('\n').find((candidate) =>
        candidate.trimStart().startsWith(file),
      );
      expect(line, `structure tree should list ${file}`).toBeDefined();
      expect(line).toContain(description);
    }

    for (const testFile of [
      'duel.test.ts',
      'duel-scene.test.ts',
      'duel-view-contract.test.ts',
      'duel-view-copy.test.ts',
      'duel-view-css.test.ts',
    ]) {
      expect(
        STRUCTURE.split('\n').some((candidate) =>
          candidate.trimStart().startsWith(testFile),
        ),
        `structure tree should list ${testFile}`,
      ).toBe(true);
    }

    for (const phrase of [
      '`duel.ts` 只依赖 `engine.ts`',
      '`duel-scene.ts` 依赖',
      '`duel-view-contract.ts` 只放',
      '`duel-view-copy.ts` 只放',
      '创建 `SnakeDuel` / `SnakeDuelScene`',
    ]) {
      expect(STRUCTURE, `dependencies should mention ${phrase}`).toContain(
        phrase,
      );
    }

    expect(SNAKE_VIEW).toContain('new SnakeDuel(');
    expect(SNAKE_VIEW).toContain('new SnakeDuelScene(');
    expect(SNAKE_DUEL_SCENE).toContain('snapshot(): SnakeDuelSnapshot | null');
    expect(SNAKE_DUEL_SCENE).toContain('requestFixedTicks(ticks: number)');
    expect(SNAKE_DUEL_CONTRACT).toContain('export const DUEL_KEY_BINDINGS');
    expect(SNAKE_DUEL_COPY).toContain('export const DUEL_RESULT_LABELS');
  });

  it('documents the duel key mapping against duel-view-contract.ts', () => {
    for (const phrase of [
      '玩家 1 用方向键',
      '`ArrowUp`',
      '`ArrowDown`',
      '`ArrowLeft`',
      '`ArrowRight`',
      '玩家 2 用 `WASD`',
      '`KeyW`',
      '`KeyA`',
      '`KeyS`',
      '`KeyD`',
      '按物理 code',
      '`KeyP` 与 `Escape` 切换暂停 / 继续',
      '`KeyR` 重开',
      '`DUEL_KEY_BINDINGS` 与 `resolveDuelKeyAction()`',
      '手机 / 窄屏与粗指针设备隐藏',
      '`WeakSet<KeyboardEvent>` 去重',
      '`SnakeDuel.turn()` 拒绝',
    ]) {
      expect(RENDERING, `duel input docs should mention ${phrase}`).toContain(
        phrase,
      );
    }

    expect(DUEL_KEY_BINDINGS).toMatchObject({
      ArrowUp: { type: 'turn', player: 'player1', direction: 'up' },
      ArrowDown: { type: 'turn', player: 'player1', direction: 'down' },
      ArrowLeft: { type: 'turn', player: 'player1', direction: 'left' },
      ArrowRight: { type: 'turn', player: 'player1', direction: 'right' },
      KeyW: { type: 'turn', player: 'player2', direction: 'up' },
      KeyA: { type: 'turn', player: 'player2', direction: 'left' },
      KeyS: { type: 'turn', player: 'player2', direction: 'down' },
      KeyD: { type: 'turn', player: 'player2', direction: 'right' },
      KeyP: { type: 'pause-toggle' },
      Escape: { type: 'pause-toggle' },
      KeyR: { type: 'restart' },
    });
    expect(Object.keys(DUEL_KEY_BINDINGS).sort()).toEqual(
      [
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'Escape',
        'KeyA',
        'KeyD',
        'KeyP',
        'KeyR',
        'KeyS',
        'KeyW',
      ].sort(),
    );
    expect(SNAKE_DUEL_CONTRACT).toContain('by physical code');
  });

  it('documents the read-only getDuelState debug seam and its wiring', () => {
    for (const phrase of [
      '`getDuelState()`',
      '冻结的 `SnakeDuelSnapshot`',
      '非双人局（未进入或销毁后）返回 `null`',
      '防御性副本（逐层 `Object.freeze`）',
      '不改变 `getState()` 的单人快照语义',
      '生产构建默认不安装 `window.__playground`',
      '`?debug=1` 时才暴露',
      '`?seed=n` 可固定双人开局种子（重开另取新种子）',
      '`?food=` 与 `?ticks=` 是单人接缝，不作用于双人局',
    ]) {
      expect(DUEL_DEBUG, `debug seam docs should mention ${phrase}`).toContain(
        phrase,
      );
    }

    expect(SNAKE_VIEW).toContain('getDuelState: readDuelSnapshot');
    expect(SNAKE_VIEW).toContain('getState: () => engine.state');
    expect(SNAKE_VIEW).toContain('function freezeDuelSnapshot');
    expect(SNAKE_VIEW).toContain('Object.freeze(value)');
    expect(SNAKE_VIEW).toContain('if (debugEnabled())');
    expect(SNAKE_DEBUG).toContain(
      'readonly getDuelState?: () => SnakeDuelSnapshot | null;',
    );
    expect(SNAKE_VIEW_TESTS).toContain(
      'exposes a read-only duel snapshot without changing getState()',
    );
  });

  it('documents the duel unit tests and the six shared duel e2e cases', () => {
    for (const phrase of [
      'duel.test.ts',
      'duel-view-contract.test.ts',
      'duel-view-copy.test.ts',
      'duel-view-css.test.ts',
      'duel-scene.test.ts',
      'snake-view.test.ts',
      '`snake duel view`',
      '`getDuelState()`',
    ]) {
      expect(TESTS, `unit coverage docs should mention ${phrase}`).toContain(
        phrase,
      );
    }

    expect(SNAKE_DUEL_TESTS).toContain(
      "it('ends in a draw when both heads claim the same empty cell'",
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      "it('speeds the shared tick from 150 ms by 6 ms per fruit down to 70 ms'",
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      "it('kills a snake that enters the other snake body'",
    );
    expect(SNAKE_DUEL_TESTS).toContain(
      "it('kills player1 when its head runs into its own body'",
    );
    expect(SNAKE_DUEL_SCENE_TESTS).toContain(
      'routes arrows to player 1 and WASD to player 2 and advances both snakes',
    );
    expect(SNAKE_DUEL_SCENE_TESTS).toContain(
      'exposes a defensive read-only snapshot of the duel',
    );
    expect(SNAKE_DUEL_CONTRACT_TESTS).toContain(
      'maps all four arrow keys to player 1',
    );
    expect(SNAKE_DUEL_CONTRACT_TESTS).toContain(
      'maps WASD to player 2 with the matching directions',
    );
    expect(SNAKE_DUEL_CONTRACT_TESTS).toContain(
      'maps P and Escape to pause/resume and R to restart',
    );
    expect(SNAKE_DUEL_COPY_TESTS).toContain(
      'defines the three settlement labels and returns null before the round ends',
    );
    expect(SNAKE_DUEL_CSS_TESTS).toContain(
      'shows the duel entry on desktop but hides it on narrow and coarse pointers',
    );

    const E2E = e2eSection(SNAKE_DESIGN);
    expect(E2E).toContain('`tests/e2e/snake-duel-cases.ts`');
    expect(E2E).toContain('共 6 条');
    expect(E2E).toContain('defineSnakeDuelDesktopCases()');
    expect(E2E).toContain('defineSnakeDuelMobileCases()');
    expect(E2E).toContain('`getDuelState()`');
    expect(E2E).toContain('320×640 无横向滚动');
    expect(SNAKE_DUEL_CASES).toContain('defineSnakeDuelDesktopCases');
    expect(SNAKE_DUEL_CASES).toContain('defineSnakeDuelMobileCases');
    expect(SNAKE_DUEL_CASES).toContain('snake-duel-start');
    expect(SNAKE_DUEL_CASES).toContain('readDuelState');
    expect(SNAKE_DUEL_CASES).toContain('toBeHidden');
  });
});

describe('snake design doc dual-player platform limit guard', () => {
  it('states desktop-only keyboard and gamepad seating in all four platform locations', () => {
    expect(collectPlatformProblems(SNAKE_DESIGN)).toEqual([]);
    for (const location of PLATFORM_LOCATIONS) {
      const target = platformLocationText(SNAKE_DESIGN, location);
      expect(target, `${location.label} should exist`).not.toBeNull();
      for (const fact of PLATFORM_FACTS) {
        expect(target, `${location.label} should state ${fact}`).toContain(fact);
      }
    }
  });

  for (const location of PLATFORM_LOCATIONS) {
    for (const fact of PLATFORM_FACTS) {
      it(`fails when ${location.label} loses required fact ${fact}`, () => {
        const target = platformLocationText(SNAKE_DESIGN, location);
        expect(target, `${location.label} should exist`).not.toBeNull();
        expect(target, `${location.label} should state ${fact}`).toContain(fact);
        const mutated = replacePlatformLocation(
          SNAKE_DESIGN,
          location,
          fact,
          '',
        );
        expect(mutated).not.toBe(SNAKE_DESIGN);
        expect(collectPlatformProblems(mutated)).toEqual(
          expect.arrayContaining([
            expect.stringContaining(
              `docs/snake-design.md ${location.label}缺少必需平台事实：${fact}`,
            ),
          ]),
        );
      });
    }
  }

  const exclusiveWordingCases = [
    { phrase: '桌面键盘限定', reported: '桌面键盘限定' },
    { phrase: '仅支持桌面键盘', reported: '仅支持桌面键盘' },
    { phrase: '两名玩家共用一套键盘', reported: '两名玩家共用一套键盘' },
    {
      phrase: '玩家 1 方向键 / 玩家 2 WASD 共用一套键盘',
      reported: '共用一套键盘',
    },
  ] as const;

  for (const location of PLATFORM_LOCATIONS) {
    for (const { phrase, reported } of exclusiveWordingCases) {
      it(`fails when ${location.label} reintroduces exclusive wording ${phrase}`, () => {
        const mutated = replacePlatformLocation(
          SNAKE_DESIGN,
          location,
          '桌面支持键盘与手柄两种分座',
          phrase,
        );
        expect(mutated).not.toBe(SNAKE_DESIGN);
        expect(collectPlatformProblems(mutated)).toEqual(
          expect.arrayContaining([
            expect.stringContaining('仍含独占桌面键盘表述'),
            expect.stringContaining(reported),
          ]),
        );
      });
    }
  }
});
