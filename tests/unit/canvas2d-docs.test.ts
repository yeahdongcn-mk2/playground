import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CANVAS_TEST_ID,
  Canvas2DRuntime,
  DEFAULT_ARIA_LABEL,
  DEFAULT_MAX_DELTA,
  createCanvas2D,
  cssColor,
} from '../../src/engine/canvas2d';

/**
 * Structural guard for the `docs/framework.md` section 6 runtime contract.
 *
 * Section 6 used to document the Phaser adapter as the 2D contract; after
 * #1204–#1208 it documents the engine-free `createCanvas2D()` /
 * `Canvas2DRuntime` contract instead and marks the old adapter as temporary.
 * This checker parses the section by heading and proves each required point
 * independently, including that removing one point fails.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');
const SECTION_SIX_HEADING = '## 6. 主循环、场景与资源';
const SECTION_SEVEN_HEADING = '## 7. 输入';
const RESOURCE_HEADING = '### 资源加载';
const PHASER_ADAPTER = 'src/engine/phaser2d.ts';

interface ContractPoint {
  readonly name: string;
  /** A substring that only the point's own line(s) contain, used by mutations. */
  readonly line: string;
  readonly markers: readonly string[];
}

/** Every point the section 6 acceptance list requires. */
const CONTRACT_POINTS: readonly ContractPoint[] = [
  {
    name: '运行时入口 createCanvas2D / Canvas2DRuntime',
    line: '`createCanvas2D(config)` 返回一个',
    markers: ['`createCanvas2D(config)` 返回一个 `Canvas2DRuntime`'],
  },
  {
    name: '挂载与可访问性',
    line: '**挂载与可访问性**',
    markers: ['data-testid="game-canvas"', 'role="img"', '`aria-label`', 'DEFAULT_ARIA_LABEL'],
  },
  {
    name: 'devicePixelRatio backing store',
    line: '**尺寸与 DPR**',
    markers: ['devicePixelRatio', 'backing store', 'setTransform'],
  },
  {
    name: '容器尺寸重算',
    line: '**容器重算**',
    markers: ['`ResizeObserver`', '`orientationchange`', 'onResize(size)'],
  },
  {
    name: '单调且有上限的 delta',
    line: '**主循环**',
    markers: ['onUpdate(time, delta)', '累加后的单调时钟', 'DEFAULT_MAX_DELTA', '100 ms', 'maxDelta'],
  },
  {
    name: '画布内坐标输入',
    line: '**输入**',
    markers: ['onKeyDown', 'onPointerDown', '画布内坐标', 'getBoundingClientRect()'],
  },
  {
    name: '文本与基本图形绘制',
    line: '**绘制**',
    markers: [
      '`drawText`',
      '`drawRect`',
      '`drawRoundedRect`',
      '`drawEllipse`',
      'drawEllipse({ x, y, radiusX, radiusY }, style)',
      '`drawCircle`',
      '`drawLine`',
      'cssColor(0xRRGGBB, alpha = 1)',
      '0..min(width, height) / 2',
      '宽高一半',
      '负宽高沿用 `drawRect` 的相反方向绘制',
      '零尺寸不绘制',
      '非有限或零半径不绘制',
      '钳到 `[0, 1]`',
      '缺省时白色填充',
      '只给 `stroke` 时不默认白填充',
      '不透明输出',
      'rgba(r, g, b, a)',
      '`clear()`',
    ],
  },
  {
    name: '图片加载失败降级',
    line: '**图片降级**',
    markers: ['loadImage(src)', 'resolve 成 `ok: false`', '不抛错', 'element` 为 null'],
  },
  {
    name: '首帧渲染后 ready',
    line: '**首帧 ready**',
    markers: ['第一帧真的发出绘制调用', '`isReady`'],
  },
  {
    name: '页面隐藏暂停 / 恢复',
    line: '**暂停与恢复**',
    markers: ['visibilityState', '`pause()`', '`resume()`', '`isRunning`'],
  },
  {
    name: '可重复 destroy',
    line: '**销毁**',
    markers: ['`destroy()` 移除 canvas', '`ResizeObserver`', '取消已安排的 RAF', '安全 no-op'],
  },
  {
    name: '旧 Phaser 适配层已无引用，待 #1207 移除',
    line: PHASER_ADAPTER,
    markers: ['已无游戏引用', '#1207', '移除'],
  },
];

/** The body of section 6, up to (not including) section 7. */
function sectionSix(text: string): string | null {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === SECTION_SIX_HEADING);
  if (start === -1) {
    return null;
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if ((lines[index] ?? '').trim() === SECTION_SEVEN_HEADING) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n').trim();
}

/** Remove the one line that contains `marker`; used to simulate doc drift. */
function withoutLine(text: string, marker: string): string {
  const lines = text.split(/\r?\n/u);
  const index = lines.findIndex((line) => line.includes(marker));
  if (index === -1) {
    throw new Error(`无法删除包含「${marker}」的行`);
  }
  lines.splice(index, 1);
  return lines.join('\n');
}

/** One problem per missing contract marker, plus the section / adapter shape. */
function collectProblems(text: string): string[] {
  const problems: string[] = [];
  const headingCount = text
    .split(/\r?\n/u)
    .filter((line) => line.trim() === SECTION_SIX_HEADING).length;
  if (headingCount !== 1) {
    problems.push(`docs/framework.md 必须恰好有一个「${SECTION_SIX_HEADING}」标题（当前 ${headingCount}）`);
  }

  const section = sectionSix(text);
  if (section === null) {
    problems.push(`docs/framework.md 缺少第 6 节（${SECTION_SIX_HEADING}）`);
    return problems;
  }

  for (const point of CONTRACT_POINTS) {
    for (const marker of point.markers) {
      if (!section.includes(marker)) {
        problems.push(`第 6 节「${point.name}」缺少：${marker}`);
      }
    }
  }

  const adapterLines = section
    .split(/\r?\n/u)
    .filter((line) => line.includes(PHASER_ADAPTER));
  if (adapterLines.length !== 1) {
    problems.push(
      `第 6 节「旧 Phaser 适配层已无引用，待 #1207 移除」应恰好有一行提到 ${PHASER_ADAPTER}（当前 ${adapterLines.length}）`,
    );
  }

  return problems;
}

describe('docs/framework.md Canvas 2D runtime contract', () => {
  it('documents the symbols the runtime actually exports', () => {
    expect(CANVAS_TEST_ID).toBe('game-canvas');
    expect(DEFAULT_ARIA_LABEL).toBe('游戏画布');
    expect(DEFAULT_MAX_DELTA).toBe(100);
    expect(typeof createCanvas2D).toBe('function');
    expect(typeof Canvas2DRuntime).toBe('function');
    expect(typeof cssColor).toBe('function');
    expect(typeof Canvas2DRuntime.prototype.drawRoundedRect).toBe('function');
    expect(typeof Canvas2DRuntime.prototype.drawEllipse).toBe('function');

    const section = sectionSix(FRAMEWORK) ?? '';
    expect(section).toContain(CANVAS_TEST_ID);
    expect(section).toContain(DEFAULT_ARIA_LABEL);
    expect(section).toContain('DEFAULT_MAX_DELTA');
  });

  it('covers every contract point the migrated games rely on', () => {
    expect(collectProblems(FRAMEWORK)).toEqual([]);
  });

  it('keeps the resource-loading subsection inside section 6', () => {
    const section = sectionSix(FRAMEWORK) ?? '';
    expect(section).toContain(RESOURCE_HEADING);
    expect(section).toContain('import.meta.env.BASE_URL');
  });

  it('no longer presents the Phaser adapter contract as the current one', () => {
    const section = sectionSix(FRAMEWORK) ?? '';
    for (const stale of ['Phaser.AUTO', 'Scale.RESIZE', 'createPhaser2DGame']) {
      expect(section, `第 6 节不应再保留旧 Phaser 适配层契约：${stale}`).not.toContain(stale);
    }
  });

  it('fails when any single contract point is removed', () => {
    for (const point of CONTRACT_POINTS) {
      const problems = collectProblems(withoutLine(FRAMEWORK, point.line));
      expect(
        problems.some((problem) => problem.includes(point.name)),
        `删除「${point.name}」对应的文档内容后应报错，实际：${problems.join('；')}`,
      ).toBe(true);
    }
  });
});
