import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Regression guard for docs/snake-design.md after snake moved to the shared
 * Canvas 2D runtime (#1204 / #1229 / #1230). It pins the implementation
 * wording to the current `src/games/snake/` sources and keeps the existing
 * screenshot evidence and generated unit-test-count conventions intact.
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
