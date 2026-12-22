import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  collectPlaywrightListSync,
  parseDocumentedE2eCount,
  parsePlaywrightList,
} from '../../scripts/lib/e2e-doc-counts.mjs';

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

/** The Markdown heading level of a line, or 0 when it is not a heading. */
function headingLevel(line: string): number {
  return /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;
}

/** One section body, ending at the next heading of the same or higher level. */
function section(text: string, heading: string): string {
  const lines = text.split('\n');
  const level = headingLevel(heading);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) {
    throw new Error(`missing heading: ${heading}`);
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const nextLevel = headingLevel(lines[index] ?? '');
    if (nextLevel > 0 && nextLevel <= level) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n');
}

const SCOPE = section(SNAKE_DESIGN, '## 范围');
const STRUCTURE = section(SNAKE_DESIGN, '## 结构');
const RENDERING = section(SNAKE_DESIGN, '## 渲染与输入');
const SCREENSHOTS = section(SNAKE_DESIGN, '### 截图');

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
