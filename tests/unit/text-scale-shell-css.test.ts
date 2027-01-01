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

/** Smallest desktop width; matches the `min-width: 861px` game shell branch. */
const WIDE_861: MediaContext = {
  width: 861,
  height: 900,
  hover: 'hover',
  pointer: 'fine',
};

const KEY_CONTROLS = [
  '.button',
  '.back-link',
  '.route-pill',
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

/** Parse one compound selector (type/universal, classes and simple attributes). */
function parseCompound(source: string): ParsedCompound | null {
  let rest = source;
  let tag: string | null = null;
  if (rest.startsWith('*')) {
    // Universal selector: matches any tag and adds no specificity.
    rest = rest.slice(1);
  } else {
    const tagMatch = /^([A-Za-z][A-Za-z0-9_-]*)/.exec(rest);
    if (tagMatch !== null) {
      const parsedTag = tagMatch[1];
      if (parsedTag === undefined) {
        return null;
      }
      tag = parsedTag.toLowerCase();
      rest = rest.slice(tagMatch[0].length);
    }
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
  let afterChildCombinator = false;
  for (const token of target.split(/\s+/).filter((part) => part !== '')) {
    if (token === '>') {
      if (afterChildCombinator) {
        throw new Error(`测试目标选择器不受支持：${target}`);
      }
      afterChildCombinator = true;
      continue;
    }
    const compound = parseCompound(token);
    if (compound === null || compound.attributes.length > 0) {
      throw new Error(`测试目标选择器不受支持：${target}`);
    }
    afterChildCombinator = false;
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

/** True for the rules this Issue 2399 diff added (gated on the root attribute). */
function isTextScaleSelector(selector: string): boolean {
  return normalizeSelector(selector).includes('data-text-scale');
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
        const parsed = parseSelector(selector);
        if (parsed === null) {
          // Unsupported syntax must never silently hide a gated 2399 rule:
          // a future selector this guard cannot evaluate fails the contract
          // instead of letting a deleted declaration slip through.
          if (isTextScaleSelector(selector)) {
            throw new Error(
              `${sheet.relativePath} 中的受审选择器无法解析：${selector}`,
            );
          }
          continue;
        }
        const last = parsed.compounds.length - 1;
        if (!matchesChain(parsed, element, last)) {
          continue;
        }
        const specificity = parsed.specificity;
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

function expectedDeclaration(
  target: string,
  scale: TextScale,
  property: string,
  expected: string,
  context: MediaContext = PHONE_320,
): void {
  expect(
    effectiveDeclarations(target, scale, context).get(property),
    `${scale} ${context.width}x${context.height} ${target} ${property}`,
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

function expectHitTarget(
  target: string,
  scale: TextScale,
  context: MediaContext = PHONE_320,
): void {
  const styles = effectiveDeclarations(target, scale, context);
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
      expectedDeclaration('.game-heading', scale, 'justify-items', 'stretch');
      expectedDeclaration('.game-heading', scale, 'min-width', '0');
      expectedDeclaration('.game-heading', scale, 'max-width', '100%');
      expectedDeclaration('.game-heading > *', scale, 'min-width', '0');
      expectedDeclaration('.game-heading > *', scale, 'max-width', '100%');
      expectedDeclaration('.game-heading-copy', scale, 'min-width', '0');
      expectedDeclaration('.game-heading-copy', scale, 'max-width', '100%');
      expectedDeclaration('.game-heading-copy h1', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.game-heading-copy h1', scale, 'max-width', '100%');
      expectedDeclaration('.game-heading-copy h1 span', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.game-heading-copy h1 span', scale, 'max-width', '100%');
      expectedDeclaration('.back-link', scale, 'justify-content', 'center');
      expectedDeclaration('.back-link', scale, 'padding-block', '10px');
      expectedDeclaration('.back-link', scale, 'white-space', 'normal');
      expectedDeclaration('.back-link', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.back-link', scale, 'max-width', '100%');
      expectedDeclaration('.back-link', scale, 'text-align', 'center');
      expectedDeclaration('.route-pill', scale, 'display', 'none');
    }
  });

  it('keeps the game-heading gap and route-pill at the 861px desktop branch', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.game-heading', scale, 'gap', '12px', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'display', 'inline-flex', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'align-items', 'center', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'justify-content', 'center', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'min-width', '44px', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'min-height', '44px', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'max-width', '100%', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'padding-block', '8px', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'white-space', 'normal', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'overflow-wrap', 'anywhere', WIDE_861);
      expectedDeclaration('.route-pill', scale, 'text-align', 'center', WIDE_861);
      expectHitTarget('.route-pill', scale, WIDE_861);
    }
  });

  it('wraps the eyebrow and only applies the new values outside normal scale', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.eyebrow', scale, 'flex-wrap', 'wrap');
      expectedDeclaration('.eyebrow', scale, 'min-width', '0');
      expectedDeclaration('.eyebrow', scale, 'max-width', '100%');
      expectedDeclaration('.eyebrow', scale, 'overflow-wrap', 'anywhere');
    }
    const normal = effectiveDeclarations('.eyebrow', 'normal', PHONE_320);
    expect(normal.get('flex-wrap')).toBeUndefined();
    expect(normal.get('min-width')).toBeUndefined();
    expect(normal.get('max-width')).toBeUndefined();
    expect(normal.get('overflow-wrap')).toBeUndefined();
  });

  it('wraps the shared challenge notice and aligns its lines from the top', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.challenge-notice', scale, 'align-items', 'flex-start');
      expectedDeclaration('.challenge-notice', scale, 'flex-wrap', 'wrap');
      expectedDeclaration('.challenge-notice', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.challenge-notice', scale, 'min-width', '0');
      expectedDeclaration('.challenge-notice', scale, 'max-width', '100%');
    }
    expect(
      effectiveDeclarations('.challenge-notice', 'normal', PHONE_320).get(
        'align-items',
      ),
    ).toBe('baseline');
  });

  it('keeps panel cards shrinkable, wrapping and internally scrollable', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.panel-card', scale, 'min-width', '0');
      expectedDeclaration('.panel-card', scale, 'max-width', '100%');
      expectedDeclaration('.panel-card', scale, 'overflow-x', 'auto');
      expectedDeclaration('.panel-card', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.panel-card', scale, 'overscroll-behavior', 'contain');
      expectedDeclaration('.panel-card h2', scale, 'max-width', '100%');
      expectedDeclaration('.panel-card h2', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.panel-kicker', scale, 'max-width', '100%');
      expectedDeclaration('.panel-kicker', scale, 'overflow-wrap', 'anywhere');
    }
  });

  it('wraps control-list key and description text without fixed height keycaps', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.control-list', scale, 'min-width', '0');
      expectedDeclaration('.control-list', scale, 'max-width', '100%');
      expectedDeclaration('.control-list > div', scale, 'min-width', '0');
      expectedDeclaration('.control-list > div', scale, 'max-width', '100%');
      for (const selector of ['.control-list dt', '.control-list dd']) {
        expectedDeclaration(selector, scale, 'min-width', '0');
        expectedDeclaration(selector, scale, 'max-width', '100%');
        expectedDeclaration(selector, scale, 'white-space', 'normal');
        expectedDeclaration(selector, scale, 'overflow-wrap', 'anywhere');
        expectedDeclaration(selector, scale, 'line-height', '1.5');
      }
      expectedDeclaration('.control-list kbd', scale, 'height', 'auto');
      expectedDeclaration('.control-list kbd', scale, 'min-height', '1.5rem');
      expectedDeclaration('.control-list kbd', scale, 'max-width', '100%');
      expectedDeclaration('.control-list kbd', scale, 'white-space', 'normal');
    }
  });

  it('stacks panel actions and lets button labels wrap', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.panel-actions', scale, 'grid-template-columns', 'minmax(0, 1fr)');
      expectedDeclaration('.panel-actions', scale, 'justify-items', 'stretch');
      expectedDeclaration('.panel-actions', scale, 'align-items', 'stretch');
      expectedDeclaration('.panel-actions', scale, 'min-width', '0');
      expectedDeclaration('.panel-actions', scale, 'max-width', '100%');
      expectedDeclaration('.button', scale, 'min-width', '44px');
      expectedDeclaration('.button', scale, 'max-width', '100%');
      expectedDeclaration('.button', scale, 'height', 'auto');
      expectedDeclaration('.button', scale, 'white-space', 'normal');
      expectedDeclaration('.button', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.button', scale, 'line-height', '1.3');
      expectedDeclaration('.button', scale, 'text-align', 'center');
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
      expectedDeclaration('.achievement-settlement__unlocked', scale, 'overflow-wrap', 'anywhere');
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
      expectedDeclaration('.challenge-settlement__actions', scale, 'align-items', 'stretch');
      expectedDeclaration('.challenge-settlement__actions', scale, 'min-width', '0');
      expectedDeclaration('.challenge-settlement__actions', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__actions', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.challenge-settlement__button', scale, 'white-space', 'normal');
      expectedDeclaration('.challenge-settlement__button', scale, 'height', 'auto');
      expectedDeclaration('.challenge-settlement__button', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__button', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.challenge-settlement__button', scale, 'line-height', '1.3');
      expectedDeclaration('.challenge-settlement__button', scale, 'text-align', 'center');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'flex', '1 1 100%');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'width', '100%');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'overflow-x', 'auto');
      expectedDeclaration('.challenge-settlement__fallback', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.challenge-settlement__compare', scale, 'min-width', '0');
      expectedDeclaration('.challenge-settlement__compare', scale, 'max-width', '100%');
      expectedDeclaration('.challenge-settlement__compare', scale, 'overflow-x', 'auto');
      expectedDeclaration('.challenge-settlement__compare', scale, 'overflow-wrap', 'anywhere');
    }
  });

  it('wraps the report save action and its rem-based label', () => {
    for (const scale of SCALES) {
      expectedDeclaration('.report-save-action', scale, 'display', 'flex');
      expectedDeclaration('.report-save-action', scale, 'flex-wrap', 'wrap');
      expectedDeclaration('.report-save-action', scale, 'align-items', 'stretch');
      expectedDeclaration('.report-save-action', scale, 'min-width', '0');
      expectedDeclaration('.report-save-action', scale, 'max-width', '100%');
      expectedDeclaration('.report-save-action__button', scale, 'white-space', 'normal');
      expectedDeclaration('.report-save-action__button', scale, 'height', 'auto');
      expectedDeclaration('.report-save-action__button', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.report-save-action__button', scale, 'max-width', '100%');
      expectedDeclaration('.report-save-action__button', scale, 'line-height', '1.3');
      expectedDeclaration('.report-save-action__button', scale, 'text-align', 'center');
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
      expectedDeclaration('.report-link-action__button', scale, 'overflow-wrap', 'anywhere');
      expectedDeclaration('.report-link-action__button', scale, 'line-height', '1.3');
      expectedDeclaration('.report-link-action__button', scale, 'text-align', 'center');
      expectedDeclaration('.report-link-action__fallback', scale, 'flex', '1 1 100%');
      expectedDeclaration('.report-link-action__fallback', scale, 'width', '100%');
      expectedDeclaration('.report-link-action__fallback', scale, 'max-width', '100%');
      expectedDeclaration('.report-link-action__fallback', scale, 'overflow-x', 'auto');
      expectedDeclaration('.report-link-action__fallback', scale, 'overflow-wrap', 'anywhere');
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
        expectedDeclaration(selector, scale, 'line-height', '1.3');
        expectedDeclaration(selector, scale, 'text-align', 'center');
      }
      expectedDeclaration('.ghost-link-action__fallback', scale, 'flex', '1 1 100%');
      expectedDeclaration('.ghost-link-action__fallback', scale, 'width', '100%');
      expectedDeclaration('.ghost-link-action__fallback', scale, 'max-width', '100%');
      expectedDeclaration('.ghost-link-action__fallback', scale, 'overflow-x', 'auto');
      expectedDeclaration('.ghost-link-action__fallback', scale, 'overflow-wrap', 'anywhere');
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
    expect(heading.get('justify-items')).toBeUndefined();
    expect(heading.get('min-width')).toBeUndefined();
    expect(heading.get('max-width')).toBeUndefined();
    const wideHeading = effectiveDeclarations('.game-heading', 'normal', WIDE_861);
    expect(wideHeading.get('gap')).toBe('22px');
    expect(wideHeading.get('grid-template-columns')).toBe(
      'auto minmax(0, 1fr) auto',
    );
    expect(wideHeading.get('min-width')).toBeUndefined();
    const headingChild = effectiveDeclarations('.game-heading > *', 'normal', PHONE_320);
    expect(headingChild.get('min-width')).toBeUndefined();
    expect(headingChild.get('max-width')).toBeUndefined();
    const headingCopy = effectiveDeclarations('.game-heading-copy', 'normal', PHONE_320);
    expect(headingCopy.get('min-width')).toBeUndefined();
    expect(headingCopy.get('max-width')).toBeUndefined();
    const headingTitle = effectiveDeclarations('.game-heading-copy h1', 'normal', PHONE_320);
    expect(headingTitle.get('max-width')).toBeUndefined();
    expect(headingTitle.get('overflow-wrap')).toBeUndefined();
    const headingSpan = effectiveDeclarations(
      '.game-heading-copy h1 span',
      'normal',
      PHONE_320,
    );
    expect(headingSpan.get('max-width')).toBeUndefined();
    expect(headingSpan.get('overflow-wrap')).toBeUndefined();
    const backLink = effectiveDeclarations('.back-link', 'normal', PHONE_320);
    expect(backLink.get('white-space')).toBe('nowrap');
    expect(backLink.get('justify-content')).toBeUndefined();
    expect(backLink.get('min-width')).toBeUndefined();
    expect(backLink.get('min-height')).toBeUndefined();
    expect(backLink.get('max-width')).toBeUndefined();
    expect(backLink.get('padding-block')).toBeUndefined();
    expect(backLink.get('overflow-wrap')).toBeUndefined();
    expect(backLink.get('text-align')).toBeUndefined();
    const eyebrow = effectiveDeclarations('.eyebrow', 'normal', PHONE_320);
    expect(eyebrow.get('flex-wrap')).toBeUndefined();
    expect(eyebrow.get('min-width')).toBeUndefined();
    expect(eyebrow.get('max-width')).toBeUndefined();
    expect(eyebrow.get('overflow-wrap')).toBeUndefined();
    const routePill = effectiveDeclarations('.route-pill', 'normal', PHONE_320);
    expect(routePill.get('display')).toBe('none');
    expect(routePill.get('min-width')).toBeUndefined();
    expect(routePill.get('min-height')).toBeUndefined();
    expect(routePill.get('max-width')).toBeUndefined();
    expect(routePill.get('padding-block')).toBeUndefined();
    expect(routePill.get('white-space')).toBe('nowrap');
    expect(routePill.get('overflow-wrap')).toBeUndefined();
    expect(routePill.get('text-align')).toBeUndefined();
    const wideRoutePill = effectiveDeclarations('.route-pill', 'normal', WIDE_861);
    expect(wideRoutePill.get('display')).toBeUndefined();
    expect(wideRoutePill.get('align-items')).toBeUndefined();
    expect(wideRoutePill.get('justify-content')).toBeUndefined();
    expect(wideRoutePill.get('padding-block')).toBeUndefined();
    expect(wideRoutePill.get('white-space')).toBe('nowrap');
    const notice = effectiveDeclarations('.challenge-notice', 'normal', PHONE_320);
    expect(notice.get('align-items')).toBe('baseline');
    const panelCard = effectiveDeclarations('.panel-card', 'normal', PHONE_320);
    expect(panelCard.get('min-width')).toBeUndefined();
    expect(panelCard.get('max-width')).toBeUndefined();
    expect(panelCard.get('overflow-x')).toBeUndefined();
    expect(panelCard.get('overflow-wrap')).toBeUndefined();
    expect(panelCard.get('overscroll-behavior')).toBeUndefined();
    const panelTitle = effectiveDeclarations('.panel-card h2', 'normal', PHONE_320);
    expect(panelTitle.get('max-width')).toBeUndefined();
    expect(panelTitle.get('overflow-wrap')).toBeUndefined();
    const kicker = effectiveDeclarations('.panel-kicker', 'normal', PHONE_320);
    expect(kicker.get('max-width')).toBeUndefined();
    expect(kicker.get('overflow-wrap')).toBeUndefined();
    const controlList = effectiveDeclarations('.control-list', 'normal', PHONE_320);
    expect(controlList.get('min-width')).toBeUndefined();
    expect(controlList.get('max-width')).toBeUndefined();
    const controlRow = effectiveDeclarations('.control-list > div', 'normal', PHONE_320);
    expect(controlRow.get('min-width')).toBeUndefined();
    expect(controlRow.get('max-width')).toBeUndefined();
    for (const selector of ['.control-list dt', '.control-list dd']) {
      const row = effectiveDeclarations(selector, 'normal', PHONE_320);
      expect(row.get('min-width')).toBeUndefined();
      expect(row.get('max-width')).toBeUndefined();
      expect(row.get('white-space')).toBeUndefined();
      expect(row.get('overflow-wrap')).toBeUndefined();
      expect(row.get('line-height')).toBeUndefined();
    }
    const keycap = effectiveDeclarations('.control-list kbd', 'normal', PHONE_320);
    expect(keycap.get('height')).toBe('24px');
    expect(keycap.get('min-height')).toBeUndefined();
    expect(keycap.get('max-width')).toBeUndefined();
    expect(keycap.get('white-space')).toBeUndefined();
    const panelActions = effectiveDeclarations('.panel-actions', 'normal', PHONE_320);
    expect(panelActions.get('grid-template-columns')).toBeUndefined();
    expect(panelActions.get('justify-items')).toBeUndefined();
    expect(panelActions.get('align-items')).toBeUndefined();
    expect(panelActions.get('min-width')).toBeUndefined();
    expect(panelActions.get('max-width')).toBeUndefined();
    const button = effectiveDeclarations('.button', 'normal', PHONE_320);
    expect(button.get('min-width')).toBeUndefined();
    expect(button.get('min-height')).toBe('44px');
    expect(button.get('max-width')).toBeUndefined();
    expect(button.get('height')).toBeUndefined();
    expect(button.get('white-space')).toBeUndefined();
    expect(button.get('overflow-wrap')).toBeUndefined();
    expect(button.get('line-height')).toBeUndefined();
    expect(button.get('text-align')).toBeUndefined();
  });

  it('keeps the normal settlement and action blocks at their base layout', () => {
    const unlocked = effectiveDeclarations(
      '.achievement-settlement__unlocked',
      'normal',
      PHONE_320,
    );
    expect(unlocked.get('overflow-wrap')).toBeUndefined();
    for (const selector of [
      '.achievement-settlement__unlocked-item',
      '.achievement-settlement__next',
    ]) {
      const item = effectiveDeclarations(selector, 'normal', PHONE_320);
      expect(item.get('white-space')).toBeUndefined();
    }
    const challengeActions = effectiveDeclarations(
      '.challenge-settlement__actions',
      'normal',
      PHONE_320,
    );
    expect(challengeActions.get('align-items')).toBe('center');
    expect(challengeActions.get('overflow-wrap')).toBeUndefined();
    const challengeButton = effectiveDeclarations(
      '.challenge-settlement__button',
      'normal',
      PHONE_320,
    );
    expect(challengeButton.get('max-width')).toBeUndefined();
    expect(challengeButton.get('height')).toBeUndefined();
    expect(challengeButton.get('white-space')).toBeUndefined();
    expect(challengeButton.get('overflow-wrap')).toBeUndefined();
    expect(challengeButton.get('line-height')).toBeUndefined();
    expect(challengeButton.get('text-align')).toBeUndefined();
    const challengeFallback = effectiveDeclarations(
      '.challenge-settlement__fallback',
      'normal',
      PHONE_320,
    );
    expect(challengeFallback.get('flex')).toBe('1 1 17rem');
    expect(challengeFallback.get('width')).toBeUndefined();
    expect(challengeFallback.get('max-width')).toBeUndefined();
    expect(challengeFallback.get('overflow-x')).toBeUndefined();
    expect(challengeFallback.get('overflow-wrap')).toBeUndefined();
    const compare = effectiveDeclarations(
      '.challenge-settlement__compare',
      'normal',
      PHONE_320,
    );
    expect(compare.get('overflow-x')).toBeUndefined();
    expect(compare.get('overflow-wrap')).toBeUndefined();
    const saveAction = effectiveDeclarations(
      '.report-save-action',
      'normal',
      PHONE_320,
    );
    expect(saveAction.get('display')).toBe('inline-flex');
    expect(saveAction.get('flex-wrap')).toBeUndefined();
    expect(saveAction.get('align-items')).toBe('center');
    const saveButton = effectiveDeclarations(
      '.report-save-action__button',
      'normal',
      PHONE_320,
    );
    expect(saveButton.get('max-width')).toBeUndefined();
    expect(saveButton.get('height')).toBeUndefined();
    expect(saveButton.get('white-space')).toBeUndefined();
    expect(saveButton.get('overflow-wrap')).toBeUndefined();
    expect(saveButton.get('line-height')).toBeUndefined();
    expect(saveButton.get('text-align')).toBeUndefined();
    for (const action of ['.report-link-action', '.ghost-link-action']) {
      const container = effectiveDeclarations(action, 'normal', PHONE_320);
      expect(container.get('align-items')).toBe('center');
      const fallback = effectiveDeclarations(
        `${action}__fallback`,
        'normal',
        PHONE_320,
      );
      expect(fallback.get('flex')).toBe('1 1 17rem');
      expect(fallback.get('width')).toBeUndefined();
      expect(fallback.get('max-width')).toBeUndefined();
      expect(fallback.get('overflow-x')).toBeUndefined();
      expect(fallback.get('overflow-wrap')).toBeUndefined();
    }
    for (const selector of [
      '.report-link-action__button',
      '.ghost-link-action__button',
      '.ghost-link-action__replay',
    ]) {
      const control = effectiveDeclarations(selector, 'normal', PHONE_320);
      expect(control.get('max-width')).toBeUndefined();
      expect(control.get('height')).toBeUndefined();
      expect(control.get('white-space')).toBeUndefined();
      expect(control.get('overflow-wrap')).toBeUndefined();
      expect(control.get('line-height')).toBeUndefined();
      expect(control.get('text-align')).toBeUndefined();
    }
  });
});
