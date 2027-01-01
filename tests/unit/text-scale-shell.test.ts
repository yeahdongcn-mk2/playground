import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Static guard for the shell / lobby / report / route-state large-text
 * adaptation (Issue #2398 t1) and the shared game-shell adaptation rules
 * (Issue #2399) in app.css.
 *
 * The contract has three parts:
 * 1. `html[data-text-scale="large" | "xlarge"]` rules reflow the shell, lobby,
 *    report deep links, route states and shared game shell at 320px without
 *    introducing horizontal overflow or shrinking any font size back down;
 * 2. the `normal` tier keeps its root size and the existing layout rules
 *    untouched, with `body` scaling through `1rem` instead of a fixed 16px;
 * 3. no stylesheet keeps a `px` font size except the three root-size contract
 *    rules, and Zhen Sha's clamp() wordmark sizes use the equivalent rem form.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP_CSS_PATH = join(ROOT, 'src', 'styles', 'app.css');
const ZHEN_SHA_CSS_PATH = join(ROOT, 'src', 'games', 'zhen-sha', 'zhen-sha.css');
const GAME_2048_CSS_PATH = join(ROOT, 'src', 'games', '2048', '2048.css');
const APP_CSS = stripComments(readFileSync(APP_CSS_PATH, 'utf8'));
const ZHEN_SHA_CSS = stripComments(readFileSync(ZHEN_SHA_CSS_PATH, 'utf8'));
const GAME_2048_CSS = stripComments(readFileSync(GAME_2048_CSS_PATH, 'utf8'));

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

interface AdaptationBlock {
  readonly media?: string;
  readonly selectors: readonly string[];
  readonly declarations: Readonly<Record<string, string>>;
}

/**
 * Every large / xlarge adaptation rule block added to app.css, in source
 * order. The exact block table is the falsifiable contract: removing a rule,
 * one of its selectors, one declaration or its `@media` wrapper makes the
 * signature comparison below fail. When adding a new adaptation rule, add its
 * block here too.
 */
const SCOPED_ADAPTATION_BLOCKS: readonly AdaptationBlock[] = [
  // Shell header / footer.
  {
    selectors: ['.site-header'],
    declarations: { 'flex-wrap': 'wrap', 'row-gap': '8px' },
  },
  {
    selectors: ['.brand', '.brand-text'],
    declarations: { 'min-width': '0' },
  },
  {
    selectors: ['.brand-text strong', '.brand-text span'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.site-nav'],
    declarations: {
      'flex-wrap': 'wrap',
      'justify-content': 'flex-end',
      'min-width': '0',
    },
  },
  {
    selectors: ['.site-footer'],
    declarations: { 'flex-wrap': 'wrap', 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.footer-brand', '.footer-links'],
    declarations: { 'flex-wrap': 'wrap', 'min-width': '0' },
  },
  {
    selectors: ['.pwa-update__text'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  // Shared atoms.
  {
    selectors: ['.button'],
    declarations: {
      'max-width': '100%',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    selectors: ['.eyebrow', '.panel-kicker'],
    declarations: {
      'flex-wrap': 'wrap',
      'min-width': '0',
      'overflow-wrap': 'anywhere',
    },
  },
  // Lobby hero, today entry, cards and ghost strip.
  {
    selectors: ['.hero', '.hero-copy', '.hero-actions'],
    declarations: { 'min-width': '0' },
  },
  {
    selectors: ['.hero-copy h1', '.lede', '.hero-made'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.hero-secondary-entries'],
    declarations: { 'flex-wrap': 'wrap', 'min-width': '0' },
  },
  {
    selectors: ['.hero-secondary-entries .hero-records-entry'],
    declarations: {
      'max-width': '100%',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    selectors: ['.section-heading'],
    declarations: { 'flex-wrap': 'wrap', 'min-width': '0' },
  },
  {
    selectors: ['.section-note'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.section-note .button'],
    declarations: {
      'max-width': '100%',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    selectors: ['.hub-ghost', '.hub-ghost__copy'],
    declarations: { 'min-width': '0' },
  },
  {
    selectors: ['.hub-ghost h2', '.hub-ghost__meta'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.hub-ghost__replay'],
    declarations: {
      flex: '0 1 auto',
      'max-width': '100%',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    selectors: ['.game-grid'],
    declarations: {
      'grid-template-columns': 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))',
    },
  },
  {
    selectors: ['.game-card', '.game-card-body'],
    declarations: { 'min-width': '0' },
  },
  {
    selectors: ['.game-card-body'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.game-card-engine'],
    declarations: { 'max-width': 'calc(100% - 28px)', 'white-space': 'normal' },
  },
  // Report deep link: valid card, fallback and unusable-link states.
  {
    selectors: ['.report-page', '.report-page > *'],
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    selectors: ['.report-page h1', '.report-page__result', '.report-page__fallback'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.report-page__card', '.report-page__canvas'],
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    selectors: ['.report-page__canvas'],
    declarations: { height: 'auto' },
  },
  {
    selectors: ['.report-page__actions'],
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    selectors: ['.report-page__actions .button'],
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    selectors: ['.report-page__meta', '.report-page__error-detail'],
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  // Unknown route and route loading state.
  {
    selectors: ['.route-loading'],
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'padding-inline': '12px',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    selectors: ['.route-loading p'],
    declarations: {
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
      'text-align': 'center',
    },
  },
  {
    selectors: ['.route-error'],
    declarations: { 'min-width': '0', 'max-width': 'min(560px, 100%)' },
  },
  {
    selectors: ['.route-error h1', '.route-error > p', '.route-error-hint'],
    declarations: { 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.route-error-actions'],
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    selectors: ['.route-error-actions .button'],
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    media: '@media (max-width: 560px)',
    selectors: ['.hero-actions .button'],
    declarations: { flex: '1 1 100%' },
  },
  // Shared game shell adaptation (Issue #2399). Every `.view--game` scoped
  // rule is listed here too, so adding, removing or changing one of these
  // rules/selectors/declarations/media conditions still fails the exact
  // signature comparison instead of being skipped by a prefix filter (#2430).
  {
    selectors: ['.view--game .game-heading'],
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      gap: '12px',
    },
  },
  {
    selectors: ['.view--game .game-heading > *', '.view--game .game-heading-copy'],
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    selectors: [
      '.view--game .game-heading-copy h1',
      '.view--game .game-heading-copy h1 span',
    ],
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.view--game .eyebrow'],
    declarations: {
      'flex-wrap': 'wrap',
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    selectors: ['.view--game .back-link'],
    declarations: {
      'justify-content': 'center',
      'min-width': '44px',
      'min-height': '44px',
      'max-width': '100%',
      'padding-block': '10px',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
      'text-align': 'center',
    },
  },
  {
    selectors: ['.view--game .route-pill'],
    declarations: {
      'min-width': '44px',
      'min-height': '44px',
      'max-width': '100%',
      'padding-block': '8px',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
      'text-align': 'center',
    },
  },
  {
    media: '@media (min-width: 861px)',
    selectors: ['.view--game .route-pill'],
    declarations: {
      display: 'inline-flex',
      'align-items': 'center',
      'justify-content': 'center',
    },
  },
  {
    selectors: ['.view--game .challenge-notice'],
    declarations: { 'align-items': 'flex-start' },
  },
  {
    selectors: ['.view--game .panel-card'],
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-x': 'auto',
      'overflow-wrap': 'anywhere',
      'overscroll-behavior': 'contain',
    },
  },
  {
    selectors: ['.view--game .panel-card h2', '.view--game .panel-kicker'],
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    selectors: ['.view--game .control-list', '.view--game .control-list > div'],
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    selectors: ['.view--game .control-list dt', '.view--game .control-list dd'],
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
      'line-height': '1.5',
    },
  },
  {
    selectors: ['.view--game .control-list kbd'],
    declarations: {
      height: 'auto',
      'min-height': '1.5rem',
      'max-width': '100%',
      'white-space': 'normal',
    },
  },
  {
    selectors: ['.view--game .panel-actions'],
    declarations: {
      'grid-template-columns': 'minmax(0, 1fr)',
      'justify-items': 'stretch',
      'align-items': 'stretch',
      'min-width': '0',
      'max-width': '100%',
    },
  },
  {
    selectors: ['.view--game .button'],
    declarations: {
      'min-width': '44px',
      'max-width': '100%',
      height: 'auto',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
      'line-height': '1.3',
      'text-align': 'center',
    },
  },
  {
    media: '@media (max-width: 720px)',
    selectors: ['.view--game .game-heading'],
    declarations: {
      'grid-template-columns': 'minmax(0, 1fr)',
      'justify-items': 'stretch',
    },
  },
];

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

/** Rules matching one tier-scoped selector in any media context. */
function scopedRules(tier: 'large' | 'xlarge', selector: string): CssRule[] {
  const wanted = `html[data-text-scale="${tier}"] ${selector}`;
  return APP_RULES.filter((rule) => rule.selectors.includes(wanted));
}

/** Sorted `property: value` entries for one rule body. */
function canonicalDeclarations(body: string): string[] {
  return declarations(body)
    .map(({ property, value }) => `${property}: ${value}`)
    .sort();
}

function addSignature(
  signatures: Map<string, Set<string>>,
  media: readonly string[],
  selector: string,
  values: readonly string[],
): void {
  const key = `${media.join(' | ')}::${selector}`;
  const existing = signatures.get(key) ?? new Set<string>();
  for (const value of values) {
    existing.add(value);
  }
  signatures.set(key, existing);
}

/** Expected selector/media -> declaration signature from the block table. */
function expectedScopedSignatures(): Map<string, Set<string>> {
  const expected = new Map<string, Set<string>>();
  for (const block of SCOPED_ADAPTATION_BLOCKS) {
    const media = block.media === undefined ? [] : [block.media];
    const values = Object.entries(block.declarations)
      .map(([property, value]) => `${property}: ${value}`)
      .sort();
    for (const tier of ['large', 'xlarge'] as const) {
      for (const selector of block.selectors) {
        addSignature(expected, media, `html[data-text-scale="${tier}"] ${selector}`, values);
      }
    }
  }
  return expected;
}

/**
 * Actual selector/media -> declaration signature from every scoped rule,
 * including the `.view--game` rules, so none of them can be added, removed or
 * edited without updating the fixed block table (#2430).
 */
function actualScopedSignatures(): Map<string, Set<string>> {
  const actual = new Map<string, Set<string>>();
  for (const rule of SCOPED_RULES) {
    const values = canonicalDeclarations(rule.body);
    for (const selector of rule.selectors) {
      addSignature(actual, rule.media, selector, values);
    }
  }
  return actual;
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

interface ClampParts {
  readonly min: string;
  readonly middle: string;
  readonly max: string;
}

function clampParts(value: string | undefined, label: string): ClampParts {
  const match = /^clamp\(([^,]+),\s*([^,]+),\s*([^)]+)\)$/.exec(value ?? '');
  if (match === null) {
    throw new Error(`${label} 的 font-size 不是 clamp()：${String(value)}`);
  }
  const min = match[1];
  const middle = match[2];
  const max = match[3];
  if (min === undefined || middle === undefined || max === undefined) {
    throw new Error(`${label} 的 clamp() 无法解析：${String(value)}`);
  }
  return { min: min.trim(), middle: middle.trim(), max: max.trim() };
}

function remPx(rem: string, label: string): number {
  const match = /^([0-9]+(?:\.[0-9]+)?)rem$/.exec(rem);
  const amount = match?.[1];
  if (amount === undefined) {
    throw new Error(`${label} 不是 rem 数值：${rem}`);
  }
  return Number(amount) * 16;
}

function specificity(selector: string): readonly [number, number, number] {
  const ids = (selector.match(/#[\w-]+/g) ?? []).length;
  const classes = (
    selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+(?:\([^)]*\))?/g) ?? []
  ).length;
  const elements = (selector.match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
  return [ids, classes, elements];
}

function outranks(
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): boolean {
  if (left[0] !== right[0]) {
    return left[0] > right[0];
  }
  if (left[1] !== right[1]) {
    return left[1] > right[1];
  }
  return left[2] > right[2];
}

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
    'covers every scoped adaptation rule, media condition and declaration for %s',
    (tier) => {
      const expected = expectedScopedSignatures();
      const actual = actualScopedSignatures();
      const tierPrefix = `::html[data-text-scale="${tier}"] `;
      const expectedKeys = [...expected.keys()]
        .filter((key) => key.includes(tierPrefix))
        .sort();
      const actualKeys = [...actual.keys()]
        .filter((key) => key.includes(tierPrefix))
        .sort();

      expect(actualKeys).toEqual(expectedKeys);
      for (const key of expectedKeys) {
        expect(
          [...(actual.get(key) ?? [])].sort(),
          `${tier} 档规则声明漂移：${key}`,
        ).toEqual([...(expected.get(key) ?? [])].sort());
      }
    },
  );

  it.each(['large', 'xlarge'] as const)(
    'keeps the %s hero CTA stacking rule inside the phone-only media query',
    (tier) => {
      const selector = `html[data-text-scale="${tier}"] .hero-actions .button`;
      const rules = scopedRules(tier, '.hero-actions .button');
      expect(rules).toHaveLength(1);
      expect(rules[0]?.media).toEqual(['@media (max-width: 560px)']);
      expect(declarationMap(rules, selector).get('flex')).toBe('1 1 100%');
    },
  );

  it('documents the shared .button wrapping override over the 2048 overlay nowrap', () => {
    const gameRules = parseRules(GAME_2048_CSS);
    const gameBaseRule = declarationMap(
      gameRules.filter((rule) => rule.media.length === 0),
      '.game-2048-overlay-actions .button',
    );
    expect(gameBaseRule.get('white-space')).toBe('nowrap');

    for (const tier of ['large', 'xlarge'] as const) {
      const selector = `html[data-text-scale="${tier}"] .button`;
      const rules = APP_RULES.filter(
        (rule) => rule.media.length === 0 && rule.selectors.includes(selector),
      );
      expect(rules).toHaveLength(1);
      const declarations = declarationMap(rules, selector);
      expect(declarations.get('white-space')).toBe('normal');
      expect(declarations.get('overflow-wrap')).toBe('anywhere');
      expect(specificity(selector)).toEqual([0, 2, 1]);
      expect(
        outranks(
          specificity(selector),
          specificity('.game-2048-overlay-actions .button'),
        ),
      ).toBe(true);
    }
  });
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
    const seal = clampParts(
      declarationMap(rules, '.zhen-sha-seal').get('font-size'),
      '.zhen-sha-seal',
    );
    const wordmark = clampParts(
      declarationMap(rules, '.zhen-sha-wordmark').get('font-size'),
      '.zhen-sha-wordmark',
    );
    expect(seal).toEqual({ min: '0.9375rem', middle: '3.6vw', max: '1.1875rem' });
    expect(wordmark).toEqual({
      min: '1.3125rem',
      middle: '5.2vw',
      max: '1.75rem',
    });
    // At the normal 16px root the rem bounds must equal the previous 15/19px
    // and 21/28px bounds while the vw middle term stays unchanged.
    expect(remPx(seal.min, '.zhen-sha-seal')).toBe(15);
    expect(remPx(seal.max, '.zhen-sha-seal')).toBe(19);
    expect(remPx(wordmark.min, '.zhen-sha-wordmark')).toBe(21);
    expect(remPx(wordmark.max, '.zhen-sha-wordmark')).toBe(28);
  });
});
