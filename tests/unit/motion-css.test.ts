import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC_DIR = join(ROOT, 'src');

/**
 * Every stylesheet that currently asks the system for reduced motion. The
 * in-app "reduce" preference is mirrored on `<html data-motion="reduce">`, so
 * each block below must keep its original media query and carry an equivalent
 * root-attribute override.
 */
const REDUCED_MOTION_FILES = [
  'src/styles/app.css',
  'src/app/about-page.css',
  'src/app/achievements-page.css',
  'src/app/ghosts-page.css',
  'src/games/minesweeper/minesweeper.css',
  'src/games/minesweeper/online/client/board.css',
  'src/games/zhen-sha/zhen-sha.css',
] as const;

const REDUCED_MOTION_FEATURE = /prefers-reduced-motion\s*:\s*reduce/i;
const REDUCED_MOTION_MEDIA_QUERY = '@media (prefers-reduced-motion: reduce)';
const ROOT_REDUCED_MOTION_PREFIX = /^(?:html|:root)?\[data-motion=["']reduce["']\]/;

/**
 * The exact selector -> sorted declarations of every original
 * `@media (prefers-reduced-motion: reduce)` block, pinned independently of the
 * mirror. The equivalence assertions below prove the mirror matches this
 * baseline, so dropping a selector or declaration from BOTH the media block
 * and its mirror still fails.
 */
const EXPECTED_MEDIA_SIGNATURES: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  'src/styles/app.css': {
    '*': [
      'animation-duration: 0.001ms !important',
      'animation-iteration-count: 1 !important',
      'scroll-behavior: auto !important',
      'transition-duration: 0.001ms !important',
    ],
    '*::before': [
      'animation-duration: 0.001ms !important',
      'animation-iteration-count: 1 !important',
      'scroll-behavior: auto !important',
      'transition-duration: 0.001ms !important',
    ],
    '*::after': [
      'animation-duration: 0.001ms !important',
      'animation-iteration-count: 1 !important',
      'scroll-behavior: auto !important',
      'transition-duration: 0.001ms !important',
    ],
  },
  'src/app/about-page.css': {
    '.about-page': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.about-page *': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.about-page *::before': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.about-page *::after': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
  },
  'src/app/achievements-page.css': {
    '.achievements-page': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.achievements-page *': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.achievements-page *::before': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.achievements-page *::after': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
  },
  'src/app/ghosts-page.css': {
    '.ghosts-page': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.ghosts-page *': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.ghosts-page *::before': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
    '.ghosts-page *::after': [
      'animation: none !important',
      'scroll-behavior: auto !important',
      'transition: none !important',
    ],
  },
  'src/games/minesweeper/minesweeper.css': {
    '.minesweeper-cell': ['transition: none'],
  },
  'src/games/minesweeper/online/client/board.css': {
    '.online-board__cell': ['transition: none'],
  },
  'src/games/zhen-sha/zhen-sha.css': {
    '.zhen-sha-stage': ['--fx-scan: transparent'],
    '.zhen-sha-stage::before': ['animation: none'],
    '.zhen-sha-stage::after': ['animation: none'],
  },
};

interface CssBlock {
  readonly prelude: string;
  readonly body: string;
  readonly start: number;
  readonly end: number;
}

/** A selector with surrounding and repeated whitespace normalised. */
function normalizeSelector(selector: string): string {
  return selector.trim().replace(/\s+/g, ' ');
}

/** The CSS text without comments, so braces inside comments cannot be parsed. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Every top-level block in source order: its normalised prelude (at-rule or
 * selector list), body and source range. Blocks nested in an at-rule are part
 * of that at-rule's body and are only returned when the body itself is parsed.
 */
function parseBlocks(source: string): CssBlock[] {
  const blocks: CssBlock[] = [];
  let depth = 0;
  let preludeStart = 0;
  let openBrace = -1;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') {
      if (depth === 0) {
        openBrace = index;
      }
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0 && openBrace >= 0) {
        blocks.push({
          prelude: normalizeSelector(source.slice(preludeStart, openBrace)),
          body: source.slice(openBrace + 1, index),
          start: preludeStart,
          end: index + 1,
        });
        preludeStart = index + 1;
        openBrace = -1;
      }
    }
  }
  return blocks;
}

/** A CSS value with insignificant whitespace and keyword case folded. */
function normalizeValue(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s*!\s*important$/, ' !important');
}

/** Every property/value declaration in a rule body, in source order. */
function declarationsIn(body: string): { property: string; value: string }[] {
  return body
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const colon = entry.indexOf(':');
      if (colon === -1) {
        throw new Error(`无法解析 CSS 声明：${entry}`);
      }
      const rawProperty = entry.slice(0, colon).trim();
      const property = rawProperty.startsWith('--')
        ? rawProperty
        : rawProperty.toLowerCase();
      return { property, value: normalizeValue(entry.slice(colon + 1)) };
    });
}

/** Normalised `property: value` declarations for each selector of each rule. */
function ruleSignatures(
  blocks: CssBlock[],
): { selector: string; declarations: string[] }[] {
  return blocks
    .filter(({ prelude }) => !prelude.startsWith('@'))
    .flatMap(({ prelude, body }) => {
      const declarations = declarationsIn(body)
        .map(({ property, value }) => `${property}: ${value}`)
        .sort();
      return prelude
        .split(',')
        .map(normalizeSelector)
        .map((selector) => ({ selector, declarations }));
    });
}

/** Strip the root `[data-motion="reduce"]` guard to the selector it mirrors. */
function rootMotionBaseSelector(selector: string): string {
  const normalized = normalizeSelector(selector);
  if (!ROOT_REDUCED_MOTION_PREFIX.test(normalized)) {
    throw new Error(`不是 [data-motion="reduce"] 覆盖选择器：${selector}`);
  }
  const rest = normalized.replace(ROOT_REDUCED_MOTION_PREFIX, '').trim();
  if (rest === '') {
    return '*';
  }
  return rest.startsWith('::') ? `*${rest}` : rest;
}

/** Every `.css` file under the source tree, in a stable order. */
function listCssFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory()
        ? listCssFiles(path)
        : entry.name.endsWith('.css')
          ? [path]
          : [];
    })
    .sort();
}

const SOURCE_CSS = listCssFiles(SRC_DIR).map((path) => ({
  path,
  relativePath: relative(ROOT, path).replaceAll('\\', '/'),
  css: stripComments(readFileSync(path, 'utf8')),
}));

/** Top-level media blocks in one stylesheet that mention reduced motion. */
function reducedMotionMediaBlocks(css: string): CssBlock[] {
  return parseBlocks(css).filter(
    ({ prelude }) =>
      prelude.startsWith('@media') && REDUCED_MOTION_FEATURE.test(prelude),
  );
}

describe('reduced-motion CSS root-attribute mirror', () => {
  it('lists every stylesheet in src that has a reduced-motion media block', () => {
    const discovered = SOURCE_CSS.filter(
      ({ css }) => reducedMotionMediaBlocks(css).length > 0,
    ).map(({ relativePath }) => relativePath);
    expect(discovered).toEqual([...REDUCED_MOTION_FILES].sort());
  });

  for (const relativeFile of REDUCED_MOTION_FILES) {
    it(`${relativeFile} keeps its media query and mirrors it with [data-motion="reduce"]`, () => {
      const entry = SOURCE_CSS.find(({ relativePath }) => relativePath === relativeFile);
      if (entry === undefined) {
        throw new Error(`缺少样式文件：${relativeFile}`);
      }
      const blocks = parseBlocks(entry.css);
      const mediaBlocks = blocks.filter(
        ({ prelude }) =>
          prelude.startsWith('@media') && REDUCED_MOTION_FEATURE.test(prelude),
      );
      expect(
        mediaBlocks,
        `${relativeFile} 应恰好保留一条 prefers-reduced-motion: reduce 媒体查询`,
      ).toHaveLength(1);
      const [media] = mediaBlocks;
      if (media === undefined) {
        throw new Error(`${relativeFile} 缺少 reduced-motion 媒体块`);
      }
      expect(
        media.prelude.toLowerCase(),
        `${relativeFile} 的 reduced-motion 媒体查询应保持原样`,
      ).toBe(REDUCED_MOTION_MEDIA_QUERY);

      const mediaSignatures = ruleSignatures(parseBlocks(media.body));
      expect(
        mediaSignatures.length,
        `${relativeFile} 的 reduced-motion 媒体块不应为空`,
      ).toBeGreaterThan(0);

      const expectedMedia = EXPECTED_MEDIA_SIGNATURES[relativeFile];
      if (expectedMedia === undefined) {
        throw new Error(`${relativeFile} 缺少独立钉住的 reduced-motion 媒体块基线`);
      }
      expect(
        Object.fromEntries(
          mediaSignatures.map(({ selector, declarations }) => [
            selector,
            declarations,
          ]),
        ),
        `${relativeFile} 的原始 reduced-motion 媒体块选择器与声明应保持钉住的基线`,
      ).toEqual(expectedMedia);

      const expectedDeclarations = new Map<string, string[]>();
      for (const { selector, declarations } of mediaSignatures) {
        const existing = expectedDeclarations.get(selector);
        if (existing !== undefined) {
          expect(
            declarations,
            `${relativeFile} 的媒体块对 ${selector} 有多组不一致的声明`,
          ).toEqual(existing);
        }
        expectedDeclarations.set(selector, declarations);
      }

      const expectedMirrorSelectors = [...expectedDeclarations.keys()]
        .flatMap((selector) => {
          if (selector === '*' || selector.startsWith('*::')) {
            const suffix = selector.slice(1);
            return [
              `html[data-motion="reduce"]${suffix}`,
              `html[data-motion="reduce"] *${suffix}`,
            ];
          }
          return [`html[data-motion="reduce"] ${selector}`];
        })
        .sort();

      const topLevelRules = blocks.filter(({ prelude }) => !prelude.startsWith('@'));
      const mirrorBlocks: CssBlock[] = [];
      const mirrorSelectors: string[] = [];
      for (const rule of topLevelRules) {
        const selectors = rule.prelude.split(',').map(normalizeSelector);
        const mirrorCount = selectors.filter((selector) =>
          ROOT_REDUCED_MOTION_PREFIX.test(selector),
        ).length;
        if (mirrorCount === 0) {
          continue;
        }
        expect(
          mirrorCount,
          `${relativeFile} 中 [data-motion="reduce"] 不能与非镜像选择器混写：${rule.prelude}`,
        ).toBe(selectors.length);
        mirrorSelectors.push(...selectors);
        mirrorBlocks.push(rule);
      }

      expect(
        mirrorSelectors.sort(),
        `${relativeFile} 应有与媒体块逐条等价的 [data-motion="reduce"] 选择器`,
      ).toEqual(expectedMirrorSelectors);

      const mirrorSignatures = ruleSignatures(mirrorBlocks);
      const mirroredBases = new Set<string>();
      for (const { selector, declarations } of mirrorSignatures) {
        const base = rootMotionBaseSelector(selector);
        const expected = expectedDeclarations.get(base);
        expect(
          expected,
          `${relativeFile} 的 ${selector} 不是媒体块中任何选择器的镜像`,
        ).toBeDefined();
        expect(
          declarations,
          `${relativeFile} 的 ${selector} 声明应与媒体块中的 ${base} 等价`,
        ).toEqual(expected);
        mirroredBases.add(base);
      }
      expect(
        [...mirroredBases].sort(),
        `${relativeFile} 的 [data-motion="reduce"] 覆盖应覆盖媒体块全部选择器`,
      ).toEqual([...expectedDeclarations.keys()].sort());
    });
  }
});
