import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  mediaMatches,
  normalizeSelector,
  parseCssRules,
  type CssRule,
  type MediaContext,
} from '../../src/games/duel-view-css-helpers';

/**
 * Read-only CSS contract for the shared game shell at large / xlarge body
 * text scale (Issue 2399).
 *
 * The shared game atoms (`game-heading`, `panel-card`, `control-list`,
 * `challenge-notice`, `panel-actions`, `button`) and the shared settlement /
 * action blocks must keep the normal 16px layout untouched, while at
 * `large` / `xlarge` they wrap their rem-based copy, reflow inside the 320px
 * shell, scroll internally instead of widening the page, and keep key controls
 * at a 44px hit target. This test parses the stylesheets with the shared CSS
 * helper at the 320x640 viewport and resolves the winning declarations per
 * property, so a later rule that removes a fix fails here even if the earlier
 * rule is still present. The browser-level layout check stays in the e2e layer.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SHARED_CSS_FILES = [
  'src/styles/app.css',
  'src/games/achievement-settlement.css',
  'src/games/challenge-settlement.css',
  'src/games/report-save-action.css',
  'src/games/report-link-action.css',
  'src/games/ghost-link-action.css',
] as const;

type SharedCssFile = (typeof SHARED_CSS_FILES)[number];
type TextScale = 'normal' | 'large' | 'xlarge';

const SCALES: readonly TextScale[] = ['large', 'xlarge'];

const PHONE_320: MediaContext = {
  width: 320,
  height: 640,
  hover: 'hover',
  pointer: 'fine',
};

const KEY_CONTROLS = [
  '.button',
  '.back-link',
  '.challenge-settlement__button',
  '.report-save-action__button',
  '.report-link-action__button',
  '.ghost-link-action__button',
  '.ghost-link-action__replay',
] as const;

interface Stylesheet {
  readonly relativePath: SharedCssFile;
  readonly rules: readonly CssRule[];
}

/** Comments removed, so prose cannot satisfy a declaration assertion. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const STYLESHEETS: readonly Stylesheet[] = SHARED_CSS_FILES.map(
  (relativePath) => ({
    relativePath,
    rules: parseCssRules(
      stripComments(readFileSync(join(ROOT, relativePath), 'utf8')),
    ),
  }),
);

type Specificity = readonly [number, number, number];

interface TestElement {
  readonly tag: string;
  readonly classes: readonly string[];
  readonly attributes: Readonly<Record<string, string>>;
  readonly parent: TestElement | null;
}

interface ParsedCompound {
  readonly tag: string | null;
  readonly classes: readonly string[];
  readonly attributes: readonly (readonly [string, string | null])[];
}

interface ParsedSelector {
  readonly compounds: readonly ParsedCompound[];
  readonly combinators: readonly (' ' | '>')[];
  readonly specificity: Specificity;
}

function makeElement(
  tag: string,
  classes: readonly string[],
  attributes: Readonly<Record<string, string>>,
  parent: TestElement | null,
): TestElement {
  return { tag, classes, attributes, parent };
}

/** Parse one compound selector (type, classes and simple attributes only). */
function parseCompound(source: string): ParsedCompound | null {
  let rest = source;
  let tag: string | null = null;
  const tagMatch = /^([A-Za-z][A-Za-z0-9_-]*)/.exec(rest);
  if (tagMatch !== null) {
    const parsedTag = tagMatch[1];
    if (parsedTag === undefined) {
      return null;
    }
    tag = parsedTag.toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }
  const classes: string[] = [];
  const attributes: Array<readonly [string, string | null]> = [];
  while (rest.length > 0) {
    if (rest.startsWith('.')) {
      const match = /^\.([A-Za-z0-9_-]+)/.exec(rest);
      if (match === null) {
        return null;
      }
      const className = match[1];
      if (className === undefined) {
        return null;
      }
      classes.push(className);
      rest = rest.slice(match[0].length);
      continue;
    }
    if (rest.startsWith('[')) {
      const end = rest.indexOf(']');
      if (end < 0) {
        return null;
      }
      const body = rest.slice(1, end);
      const match = /^([A-Za-z0-9_-]+)(?:="([^"]*)")?$/.exec(body);
      if (match === null) {
        return null;
      }
      const name = match[1];
      if (name === undefined) {
        return null;
      }
      attributes.push([name, match[2] ?? null]);
      rest = rest.slice(end + 1);
      continue;
    }
    // Pseudo classes/elements, ids and other combinators stay outside this
    // contract guard; selectors using them are ignored instead of mis-parsed.
    return null;
  }
  return { tag, classes, attributes };
}

/** Parse a descendant / child selector chain with its specificity. */
function parseSelector(selector: string): ParsedSelector | null {
  const normalized = normalizeSelector(selector).replace(
    /\s*>\s*/g,
    ' > ',
  );
  const tokens = normalized.split(' ').filter((token) => token !== '');
  const compounds: ParsedCompound[] = [];
  const combinators: Array<' ' | '>'> = [];
  let pending: ' ' | '>' = ' ';
  let expectCompound = true;
  for (const token of tokens) {
    if (token === '>') {
      if (expectCompound) {
        return null;
      }
      pending = '>';
      expectCompound = true;
      continue;
    }
    const compound = parseCompound(token);
    if (compound === null) {
      return null;
    }
    if (compounds.length > 0) {
      combinators.push(pending);
    }
    compounds.push(compound);
    pending = ' ';
    expectCompound = false;
  }
  if (compounds.length === 0 || expectCompound) {
    return null;
  }
  let classCount = 0;
  let typeCount = 0;
  for (const compound of compounds) {
    classCount += compound.classes.length + compound.attributes.length;
    if (compound.tag !== null) {
      typeCount += 1;
    }
  }
  return { compounds, combinators, specificity: [0, classCount, typeCount] };
}

function compoundMatches(compound: ParsedCompound, element: TestElement): boolean {
  if (compound.tag !== null && compound.tag !== element.tag) {
    return false;
  }
  if (!compound.classes.every((name) => element.classes.includes(name))) {
    return false;
  }
  return compound.attributes.every(([name, value]) => {
    const actual = element.attributes[name];
    if (actual === undefined) {
      return false;
    }
    return value === null || actual === value;
  });
}

function matchesChain(
  parsed: ParsedSelector,
  element: TestElement,
  index: number,
): boolean {
  const compound = parsed.compounds[index];
  if (compound === undefined || !compoundMatches(compound, element)) {
    return false;
  }
  if (index === 0) {
    return true;
  }
  const combinator = parsed.combinators[index - 1];
  if (combinator === '>') {
    return (
      element.parent !== null &&
      matchesChain(parsed, element.parent, index - 1)
    );
  }
  let ancestor = element.parent;
  while (ancestor !== null) {
    if (matchesChain(parsed, ancestor, index - 1)) {
      return true;
    }
    ancestor = ancestor.parent;
  }
  return false;
}

function matchSelector(
  selector: string,
  element: TestElement,
): Specificity | null {
  const parsed = parseSelector(selector);
  if (parsed === null) {
    return null;
  }
  const last = parsed.compounds.length - 1;
  return matchesChain(parsed, element, last) ? parsed.specificity : null;
}

function compareSpecificity(a: Specificity, b: Specificity): number {
  if (a[0] !== b[0]) {
    return a[0] - b[0];
  }
  if (a[1] !== b[1]) {
    return a[1] - b[1];
  }
  return a[2] - b[2];
}

function normalizeValue(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s*!\s*important$/, ' !important');
}

/**
 * A representative element chain for a target like `.panel-actions .button`
 * inside the game view: html[data-text-scale] > body > .view--game > target...
 */
function targetElement(target: string, scale: TextScale): TestElement {
  const root = makeElement('html', [], { 'data-text-scale': scale }, null);
  const body = makeElement('body', [], {}, root);
  let current = makeElement(
    'div',
    ['view', 'view--game'],
    {},
    body,
  );
  for (const token of target.split(/\s+/).filter((part) => part !== '')) {
    const compound = parseCompound(token);
    if (compound === null || compound.attributes.length > 0) {
      throw new Error(`测试目标选择器不受支持：${target}`);
    }
    const classes = [...compound.classes];
    if (
      !classes.includes('button') &&
      classes.some(
        (name) =>
          name.endsWith('__button') || name === 'ghost-link-action__replay',
      )
    ) {
      classes.push('button');
    }
    current = makeElement(
      compound.tag ?? 'div',
      classes,
      {},
      current,
    );
  }
  return current;
}

/** Winning declarations for one concrete element at a scale and viewport. */
function effectiveDeclarations(
  target: string,
  scale: TextScale,
  context: MediaContext,
): ReadonlyMap<string, string> {
  const element = targetElement(target, scale);
  interface Winner {
    readonly specificity: Specificity;
    readonly order: number;
    readonly value: string;
  }
  const winners = new Map<string, Winner>();
  let order = 0;
  for (const sheet of STYLESHEETS) {
    for (const rule of sheet.rules) {
      const ruleOrder = order;
      order += 1;
      if (rule.media !== null && !mediaMatches(rule.media, context)) {
        continue;
      }
      let best: Specificity | null = null;
      for (const selector of rule.selectors) {
        const specificity = matchSelector(selector, element);
        if (specificity === null) {
          continue;
        }
        if (best === null || compareSpecificity(specificity, best) > 0) {
          best = specificity;
        }
      }
      if (best === null) {
        continue;
      }
      for (const [property, rawValue] of rule.declarations) {
        const value = normalizeValue(rawValue);
        const current = winners.get(property);
        if (current === undefined) {
          winners.set(property, { specificity: best, order: ruleOrder, value });
          continue;
        }
        const comparison = compareSpecificity(best, current.specificity);
        if (comparison > 0 || (comparison === 0 && ruleOrder >= current.order)) {
          winners.set(property, { specificity: best, order: ruleOrder, value });
        }
      }
    }
  }
  return new Map(
    [...winners].map(([property, winner]) => [property, winner.value]),
  );
}

function atPhone(
  target: string,
  scale: TextScale,
): ReadonlyMap<string, string> {
  return effectiveDeclarations(target, scale, PHONE_320);
}

function expectedDeclaration(
  target: string,
  scale: TextScale,
  property: string,
  expected: string,
): void {
  expect(
    atPhone(target, scale).get(property),
    `${scale} 320x640 ${target} ${property}`,
  ).toBe(expected);
}

function pxValue(value: string | undefined, label: string): number {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value ?? '');
  if (match === null) {
    throw new Error(`${label} 需要 px 数值，实际为 ${String(value)}`);
  }
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${label} 的 px 数值无法解析：${String(value)}`);
  }
  return parsed;
}

function expectHitTarget(target: string, scale: TextScale): void {
  const styles = atPhone(target, scale);
  for (const property of ['min-width', 'min-height']) {
    const value = pxValue(
      styles.get(property),
      `${scale} ${target} ${property}`,
    );
    expect(value, `${scale} ${target} ${property}`).toBeGreaterThanOrEqual(44);
  }
}

function ruleDeclarations(selector: string): ReadonlyMap<string, string> {
  const declarations = new Map<string, string>();
  for (const sheet of STYLESHEETS) {
    for (const rule of sheet.rules) {
      if (rule.media !== null) {
        continue;
      }
      if (!rule.selectors.includes(selector)) {
        continue;
      }
      for (const [property, value] of rule.declarations) {
        declarations.set(property, normalizeValue(value));
      }
    }
  }
  return declarations;
}

describe('root text-scale contract', () => {
  it('maps normal / large / xlarge root font sizes to 16 / 20 / 24 px', () => {
    const expected: ReadonlyArray<readonly [TextScale, string]> = [
      ['normal', '16px'],
      ['large', '20px'],
      ['xlarge', '24px'],
    ];
    for (const [tier, size] of expected) {
      expect(
        ruleDeclarations(`html[data-text-scale="${tier}"]`).get('font-size'),
        tier,
      ).toBe(size);
    }
  });

  it('uses no fixed px font-size on shared game atoms or action blocks', () => {
    for (const sheet of STYLESHEETS) {
      for (const rule of sheet.rules) {
        for (const [property, value] of rule.declarations) {
          if (property !== 'font-size' || !/px$/i.test(value.trim())) {
            continue;
          }
          const isRootOrBaseline =
            rule.media === null &&
            rule.selectors.every(
              (selector) =>
                selector === 'body' ||
                /^html\[data-text-scale="(?:normal|large|xlarge)"\]$/.test(
                  selector,
                ),
            );
          expect(
            isRootOrBaseline,
            `${sheet.relativePath}: ${rule.selectors.join(', ')} 使用了固定 px 字号 ${value}`,
          ).toBe(true);
        }
      }
    }
  });
});

describe('shared game shell wraps and reflows at 320x640 large/xlarge', () => {
  it('reflows game-heading to one shrinkable column', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.game-heading', scale, 'grid-template-columns', 'minmax(0, 1fr)');
      expectedDeclaration('.game-heading', scale, 'min-width', '0');
      expectedDeclaration('.game-heading', scale, 'max-width', '100%');
      expectedDeclaration('.game-heading-copy', scale, 'min-width', '0');
      expectedDeclaration('.game-heading-copy', scale, 'max-width', '100%');
      expectedDeclaration('.game-heading-copy h1', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.game-heading-copy h1', scale, 'max-width', '100%');
      expectedDeclaration('.game-heading-copy h1 span', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.back-link', scale, 'white-space', 'normal');
      expectedDeclaration('.back-link', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.back-link', scale, 'max-width', '100%');
      expectedDeclaration('.route-pill', scale, 'display', 'none');
    }
  });

  it('wraps the shared challenge notice and keeps it shrinkable', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.challenge-notice', scale, 'flex-wrap', 'wrap');
      expectedDeclaration('.challenge-notice', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.challenge-notice', scale, 'min-width', '0');
      expectedDeclaration('.challenge-notice', scale, 'max-width', '100%');
    }
  });

  it('keeps panel cards shrinkable, wrapping and internally scrollable', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.panel-card', scale, 'min-width', '0');
      expectedDeclaration('.panel-card', scale, 'max-width', '100%');
      expectedDeclaration('.panel-card', scale, 'overflow-x', 'auto');
      expectedDeclaration('.panel-card', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.panel-card h2', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.panel-kicker', scale, 'overflow-wrap', 'anywhere');
    }
  });

  it('wraps control-list key and description text without fixed height keycaps', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.control-list', scale, 'min-width', '0');
      expectedDeclaration('.control-list', scale, 'max-width', '100%');
      for (const selector of ['.control-list dt', '.control-list dd']) {
        expectedDeclaration(selector, scale, 'min-width', '0');
        expectedDeclaration(selector, scale, 'max-width', '100%');
        expectedDeclaration(selector, scale, 'white-space', 'normal');
        expectedDeclaration(selector, scale, 'overflow-wrap', 'anywhere');
      }
      expectedDeclaration('.control-list kbd', scale, 'height', 'auto');
      expectedDeclaration('.control-list kbd', scale, 'max-width', '100%');
    }
  });

  it('stacks panel actions and lets button labels wrap', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.panel-actions', scale, 'grid-template-columns', 'minmax(0, 1fr)');
      expectedDeclaration('.panel-actions', scale, 'min-width', '0');
      expectedDeclaration('.panel-actions', scale, 'max-width', '100%');
      expectedDeclaration('.panel-actions .button', scale, 'width', '100%');
      expectedDeclaration('.panel-actions .button', scale, 'white-space', 'normal');
      expectedDeclaration('.panel-actions .button', scale, 'height', 'auto');
      expectedDeclaration('.panel-actions .button', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.button', scale, 'white-space', 'normal');
      expectedDeclaration('.button', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.button', scale, 'max-width', '100%');
    }
  });
});

describe('shared settlement and action blocks at 320x640 large/xlarge', () => {
  it('wraps achievement feedback and its badge copy', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.achievement-settlement', scale, 'min-width', '0');
      expectedDeclaration('.achievement-settlement', scale, 'max-width', '100%');
      expectedDeclaration('.achievement-settlement', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.achievement-settlement__unlocked', scale, 'flex-wrap', 'wrap');
      expectedDeclaration('.achievement-settlement__unlocked', scale, 'min-width', '0');
      expectedDeclaration('.achievement-settlement__unlocked', scale, 'max-width', '100%');
      for (const selector of [
        '.achievement-settlement__unlocked-item',
        '.achievement-settlement__next',
      ]) {
        expectedDeclaration(selector, scale, 'min-width', '0');
        expectedDeclaration(selector, scale, 'max-width', '100%');
        expectedDeclaration(selector, scale, 'white-space', 'normal');
        expectedDeclaration(selector, scale, 'overflow-wrap', 'anywhere');
      }
    }
  });

  it('wraps the challenge settlement actions, fallback field and compare mount', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.challenge-settlement', scale, 'min-width', '0');
      expectedDeclaration('.challenge-settlement', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.challenge-settlement__actions', scale, 'flex-wrap', 'wrap');
      expectedDeclaration('.challenge-settlement__actions', scale, 'min-width', '0');
      expectedDeclaration('.challenge-settlement__actions', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__actions', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.challenge-settlement__button', scale, 'white-space', 'normal');
      expectedDeclaration('.challenge-settlement__button', scale, 'height', 'auto');
      expectedDeclaration('.challenge-settlement__button', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'width', '100%');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'overflow-x', 'auto');
      expectedDeclaration('.challenge-settlement__compare', scale, 'min-width', '0');
      expectedDeclaration('.challenge-settlement__compare', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__compare', scale, 'overflow-x', 'auto');
    }
  });

  it('wraps the report save action and its rem-based label', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.report-save-action', scale, 'display', 'flex');
      expectedDeclaration('.report-save-action', scale, 'flex-wrap', 'wrap');
      expectedDeclaration('.report-save-action', scale, 'min-width', '0');
      expectedDeclaration('.report-save-action', scale, 'max-width', '100%');
      expectedDeclaration('.report-save-action__button', scale, 'white-space', 'normal');
      expectedDeclaration('.report-save-action__button', scale, 'height', 'auto');
      expectedDeclaration('.report-save-action__button', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.report-save-action__button', scale, 'max-width', '100%');
    }
  });

  it('wraps the report link action and gives its fallback its own scrollable row', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.report-link-action', scale, 'align-items', 'stretch');
      expectedDeclaration('.report-link-action', scale, 'min-width', '0');
      expectedDeclaration('.report-link-action', scale, 'max-width', '100%');
      expectedDeclaration('.report-link-action__button', scale, 'white-space', 'normal');
      expectedDeclaration('.report-link-action__button', scale, 'height', 'auto');
      expectedDeclaration('.report-link-action__button', scale, 'max-width', '100%');
      expectedDeclaration('.report-link-action__fallback', scale, 'width', '100%');
      expectedDeclaration('.report-link-action__fallback', scale, 'max-width', '100%');
      expectedDeclaration('.report-link-action__fallback', scale, 'overflow-x', 'auto');
    }
  });

  it('wraps both ghost actions and gives the fallback its own scrollable row', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.ghost-link-action', scale, 'align-items', 'stretch');
      expectedDeclaration('.ghost-link-action', scale, 'min-width', '0');
      expectedDeclaration('.ghost-link-action', scale, 'max-width', '100%');
      for (const selector of [
        '.ghost-link-action__button',
        '.ghost-link-action__replay',
      ]) {
        expectedDeclaration(selector, scale, 'white-space', 'normal');
        expectedDeclaration(selector, scale, 'height', 'auto');
        expectedDeclaration(selector, scale, 'overflow-wrap', 'anywhere');
        expectedDeclaration(selector, scale, 'max-width', '100%');
      }
      expectedDeclaration('.ghost-link-action__fallback', scale, 'width', '100%');
      expectedDeclaration('.ghost-link-action__fallback', scale, 'max-width', '100%');
      expectedDeclaration('.ghost-link-action__fallback', scale, 'overflow-x', 'auto');
    }
  });
});

describe('shared key controls keep a 44px hit target at large/xlarge', () => {
  for (const scale of SCALES) {
    it(`${scale} controls are at least 44px wide and tall at 320x640`, () => {
      for (const control of KEY_CONTROLS) {
        expectHitTarget(control, scale);
      }
    });
  }
});

describe('normal 16px shell remains unchanged', () => {
  it('only gates shared shell changes on the large/xlarge root attribute', () => {
    for (const sheet of STYLESHEETS) {
      for (const rule of sheet.rules) {
        for (const selector of rule.selectors) {
          const normalized = normalizeSelector(selector);
          if (!normalized.includes('data-text-scale')) {
            continue;
          }
          const tierMatch = /data-text-scale="([^"]*)"/.exec(normalized);
          const tier = tierMatch?.[1];
          expect(
            tier,
            `${sheet.relativePath}: ${normalized} 的档位无法解析`,
          ).toBeDefined();
          if (tier === 'normal') {
            expect(
              normalized,
              `${sheet.relativePath}: normal 只允许根字号映射，不能覆盖共享原子`,
            ).toMatch(
              /^html\[data-text-scale="normal"\]$/,
            );
            continue;
          }
          expect(
            ['large', 'xlarge'],
            `${sheet.relativePath}: ${normalized}`,
          ).toContain(tier);
          const isRootMapping =
            /^html\[data-text-scale="(?:normal|large|xlarge)"\]$/.test(
              normalized,
            );
          if (isRootMapping) {
            continue;
          }
          expect(
            normalized,
            `${sheet.relativePath}: ${normalized} 必须挂在 html[data-text-scale] 根上`,
          ).toMatch(/^html\[data-text-scale="(?:large|xlarge)"\] /);
        }
      }
    }
  });

  it('keeps the normal game-heading columns, back-link nowrap and button defaults', () => {
    const heading = effectiveDeclarations('.game-heading', 'normal', PHONE_320);
    expect(heading.get('grid-template-columns')).toBe('auto 1fr');
    expect(heading.get('min-width')).toBeUndefined();
    const backLink = effectiveDeclarations('.back-link', 'normal', PHONE_320);
    expect(backLink.get('white-space')).toBe('nowrap');
    expect(backLink.get('min-height')).toBeUndefined();
    const button = effectiveDeclarations('.button', 'normal', PHONE_320);
    expect(button.get('white-space')).toBeUndefined();
    expect(button.get('overflow-wrap')).toBeUndefined();
  });
});
