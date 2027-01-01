import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Static guard for the shell / lobby / report / route-state large-text
 * adaptation (Issue #2398 t1).
 *
 * The contract has three parts:
 * 1. `html[data-text-scale="large" | "xlarge"]` rules reflow the shell, lobby,
 *    report deep links and route states at 320px without introducing horizontal
 *    overflow or shrinking any font size back down;
 * 2. the `normal` tier keeps its root size and the existing layout rules
 *    untouched, with `body` scaling through `1rem` instead of a fixed 16px;
 * 3. no stylesheet keeps a `px` font size except the three root-size contract
 *    rules, and Zhen Sha's clamp() wordmark sizes use the equivalent rem form.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP_CSS_PATH = join(ROOT, 'src', 'styles', 'app.css');
const ZHEN_SHA_CSS_PATH = join(ROOT, 'src', 'games', 'zhen-sha', 'zhen-sha.css');
const APP_CSS = stripComments(readFileSync(APP_CSS_PATH, 'utf8'));
const ZHEN_SHA_CSS = stripComments(readFileSync(ZHEN_SHA_CSS_PATH, 'utf8'));

const APP_RULES = parseRules(APP_CSS);
const SCOPED_SELECTOR = /^html\[data-text-scale="(?:large|xlarge)"\]\s+\S/;
const SCOPED_RULES = APP_RULES.filter((rule) =>
  rule.selectors.some((selector) => SCOPED_SELECTOR.test(selector)),
);

interface Declaration {
  readonly property: string;
  readonly value: string;
}

interface CssRule {
  readonly media: readonly string[];
  readonly selectors: readonly string[];
  readonly body: string;
}

/** Remove comments so braces and declarations inside them cannot be parsed. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Normalise insignificant selector whitespace. */
function normalizeSelector(selector: string): string {
  return selector.trim().replace(/\s+/g, ' ');
}

/** Parse top-level style rules, descending into `@media` blocks. */
function parseRules(source: string, media: readonly string[] = []): CssRule[] {
  const rules: CssRule[] = [];
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf('{', index);
    if (open === -1) {
      break;
    }
    const prelude = source.slice(index, open).trim();
    let depth = 1;
    let cursor = open + 1;
    while (cursor < source.length && depth > 0) {
      const char = source[cursor];
      if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
      }
      cursor += 1;
    }
    const body = source.slice(open + 1, cursor - 1);
    if (prelude.startsWith('@media')) {
      rules.push(...parseRules(body, [...media, normalizeSelector(prelude)]));
    } else if (!prelude.startsWith('@') && prelude !== '') {
      rules.push({
        media,
        selectors: prelude.split(',').map(normalizeSelector),
        body,
      });
    }
    index = cursor;
  }
  return rules;
}

/** Every property/value declaration in one rule body. */
function declarations(body: string): Declaration[] {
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
      const rawValue = entry.slice(colon + 1).replace(/!\s*important\s*$/i, '').trim();
      return {
        property: rawProperty.startsWith('--') ? rawProperty : rawProperty.toLowerCase(),
        value: rawValue.toLowerCase(),
      };
    });
}

function declarationMap(rules: readonly CssRule[], ...selectors: string[]): Map<string, string> {
  const wanted = new Set(selectors.map(normalizeSelector));
  const values = new Map<string, string>();
  for (const rule of rules) {
    if (!rule.selectors.some((selector) => wanted.has(selector))) {
      continue;
    }
    for (const { property, value } of declarations(rule.body)) {
      values.set(property, value);
    }
  }
  return values;
}

function baseRule(selector: string): Map<string, string> {
  return declarationMap(
    APP_RULES.filter((rule) => rule.media.length === 0),
    selector,
  );
}

function scopedRule(tier: 'large' | 'xlarge', selector: string): Map<string, string> {
  return declarationMap(APP_RULES, `html[data-text-scale="${tier}"] ${selector}`);
}

/** Every `.css` file under `src`, in a stable relative-path order. */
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

const REQUIRED_RULES: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  // Shell header / footer.
  '.site-header': { 'flex-wrap': 'wrap' },
  '.site-nav': { 'flex-wrap': 'wrap' },
  '.site-footer': { 'flex-wrap': 'wrap' },
  '.footer-links': { 'flex-wrap': 'wrap' },
  '.brand-text strong': { 'overflow-wrap': 'anywhere' },
  // Shared atoms.
  '.button': { 'max-width': '100%', 'white-space': 'normal', 'overflow-wrap': 'anywhere' },
  '.eyebrow': { 'flex-wrap': 'wrap' },
  // Lobby hero, daily entry, cards and ghost strip.
  '.hero-copy h1': { 'overflow-wrap': 'anywhere' },
  '.lede': { 'overflow-wrap': 'anywhere' },
  '.hero-made': { 'overflow-wrap': 'anywhere' },
  '.hero-actions .button': { flex: '1 1 100%' },
  '.hero-secondary-entries .hero-records-entry': {
    'max-width': '100%',
    'white-space': 'normal',
    'overflow-wrap': 'anywhere',
  },
  '.section-note': { 'overflow-wrap': 'anywhere' },
  '.section-note .button': { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  '.game-grid': { 'grid-template-columns': 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))' },
  '.game-card': { 'min-width': '0' },
  '.game-card-body': { 'min-width': '0', 'overflow-wrap': 'anywhere' },
  '.hub-ghost__replay': { 'max-width': '100%', 'white-space': 'normal' },
  '.hub-ghost__meta': { 'overflow-wrap': 'anywhere' },
  // Report deep link: valid, fallback and unusable states.
  '.report-page > *': { 'min-width': '0', 'max-width': '100%' },
  '.report-page h1': { 'overflow-wrap': 'anywhere' },
  '.report-page__canvas': { 'max-width': '100%', height: 'auto' },
  '.report-page__actions .button': {
    'min-width': '0',
    'max-width': '100%',
    'overflow-wrap': 'anywhere',
  },
  '.report-page__error-detail': { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  // Unknown route and route loading states.
  '.route-loading p': { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  '.route-error h1': { 'overflow-wrap': 'anywhere' },
  '.route-error > p': { 'overflow-wrap': 'anywhere' },
  '.route-error-actions .button': {
    'min-width': '0',
    'max-width': '100%',
    'overflow-wrap': 'anywhere',
  },
  '.route-error-hint': { 'overflow-wrap': 'anywhere' },
};

describe('large / xlarge text scale adaptation', () => {
  it.each(['large', 'xlarge'] as const)('scopes the %s tier adaptation rules', (tier) => {
    const tierRules = APP_RULES.filter((rule) =>
      rule.selectors.some((selector) =>
        selector.startsWith(`html[data-text-scale="${tier}"]`),
      ),
    );
    expect(tierRules.length).toBeGreaterThan(10);
    for (const rule of tierRules) {
      for (const selector of rule.selectors) {
        expect(
          selector === `html[data-text-scale="${tier}"]` ||
            selector.startsWith('html[data-text-scale="large"] ') ||
            selector.startsWith('html[data-text-scale="xlarge"] '),
          `未限定到 large/xlarge 的选择器：${selector}`,
        ).toBe(true);
      }
    }
  });

  it('never mixes an unscoped selector into a tier rule', () => {
    expect(SCOPED_RULES.length).toBeGreaterThan(20);
    for (const rule of SCOPED_RULES) {
      for (const selector of rule.selectors) {
        expect(selector, `未限定档位的适配选择器：${selector}`).toMatch(
          /^html\[data-text-scale="(?:large|xlarge)"\] /,
        );
      }
    }
  });

  it('never shrinks a font size inside an adaptation rule', () => {
    for (const rule of SCOPED_RULES) {
      const fontSizes = declarations(rule.body).filter(
        ({ property }) => property === 'font-size',
      );
      expect(
        fontSizes,
        `${rule.selectors.join(', ')} 不应覆盖字号`,
      ).toEqual([]);
    }
  });

  it.each(['large', 'xlarge'] as const)(
    'covers shell, lobby, report and route states for %s',
    (tier) => {
      for (const [selector, expected] of Object.entries(REQUIRED_RULES)) {
        const actual = scopedRule(tier, selector);
        for (const [property, value] of Object.entries(expected)) {
          expect(
            actual.get(property),
            `${tier} 档缺少 ${selector} { ${property}: ${value}; }`,
          ).toBe(value);
        }
      }
    },
  );
});

describe('normal tier stays untouched', () => {
  it('keeps the 16 / 20 / 24px root contract and scales body text through 1rem', () => {
    expect(baseRule('html[data-text-scale="normal"]').get('font-size')).toBe('16px');
    expect(baseRule('html[data-text-scale="large"]').get('font-size')).toBe('20px');
    expect(baseRule('html[data-text-scale="xlarge"]').get('font-size')).toBe('24px');
    expect(baseRule('body').get('font-size')).toBe('1rem');
  });

  it('pins the normal-tier layout rules the adaptation must not change', () => {
    expect(baseRule('.site-header').get('display')).toBe('flex');
    expect(baseRule('.site-header').get('gap')).toBe('24px');
    expect(baseRule('.site-header').get('padding')).toBe('18px 0');
    expect(baseRule('.site-footer').get('padding')).toBe('24px 0 36px');
    expect(baseRule('.hero').get('grid-template-columns')).toBe(
      'minmax(0, 1.15fr) minmax(320px, 0.85fr)',
    );
    expect(baseRule('.game-grid').get('grid-template-columns')).toBe(
      'repeat(auto-fit, minmax(300px, 1fr))',
    );
    expect(baseRule('.game-card').get('overflow')).toBe('hidden');
    expect(baseRule('.hub-ghost').get('flex-wrap')).toBe('wrap');
    expect(baseRule('.report-page').get('max-width')).toBe('640px');
    expect(baseRule('.route-error').get('max-width')).toBe('560px');
    expect(baseRule('.button').get('min-height')).toBe('44px');
    expect(baseRule('.nav-link--settings').get('min-width')).toBe('44px');
    expect(baseRule('.nav-link--settings').get('min-height')).toBe('44px');
  });

  it('does not add any normal-tier adaptation rule', () => {
    const normalRules = APP_RULES.filter((rule) =>
      rule.selectors.some((selector) => selector.includes('data-text-scale="normal"')),
    );
    expect(normalRules).toHaveLength(1);
    expect(declarations(normalRules[0]?.body ?? '')).toEqual([
      { property: 'font-size', value: '16px' },
    ]);
  });
});

describe('font-size residue', () => {
  it('keeps px font sizes only in the three root text-scale contract rules', () => {
    const pxFontSizes: string[] = [];
    for (const file of listCssFiles(join(ROOT, 'src'))) {
      const relativePath = relative(ROOT, file).replaceAll('\\', '/');
      const rules = parseRules(stripComments(readFileSync(file, 'utf8')));
      for (const rule of rules) {
        for (const { property, value } of declarations(rule.body)) {
          if (property !== 'font-size' || !/\d(?:\.\d+)?px\b/.test(value)) {
            continue;
          }
          const isRootTier =
            relativePath === 'src/styles/app.css' &&
            rule.media.length === 0 &&
            rule.selectors.length === 1 &&
            /^html\[data-text-scale="(?:normal|large|xlarge)"\]$/.test(
              rule.selectors[0] ?? '',
            ) &&
            /^(?:16|20|24)px$/.test(value);
          if (!isRootTier) {
            pxFontSizes.push(`${relativePath}: ${rule.selectors.join(', ')} { font-size: ${value}; }`);
          }
        }
      }
    }
    expect(pxFontSizes, `仍有 px 字号残留：\n${pxFontSizes.join('\n')}`).toEqual([]);
  });

  it('keeps the Zhen Sha clamp font sizes in their equivalent rem form', () => {
    const rules = parseRules(ZHEN_SHA_CSS);
    expect(declarationMap(rules, '.zhen-sha-seal').get('font-size')).toBe(
      'clamp(0.9375rem, 3.6vw, 1.1875rem)',
    );
    expect(declarationMap(rules, '.zhen-sha-wordmark').get('font-size')).toBe(
      'clamp(1.3125rem, 5.2vw, 1.75rem)',
    );
    // At the normal 16px root the rem bounds equal the previous 15/19px and
    // 21/28px bounds; the vw middle term is unchanged.
    expect(15 / 16).toBe(0.9375);
    expect(19 / 16).toBe(1.1875);
    expect(21 / 16).toBe(1.3125);
    expect(28 / 16).toBe(1.75);
  });
});
