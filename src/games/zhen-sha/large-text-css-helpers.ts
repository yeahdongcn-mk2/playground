import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  mediaMatches,
  normalizeSelector,
  parseCssRules,
  type CssRule,
  type MediaContext,
} from '../duel-view-css-helpers';

/**
 * Read-only cascade helper for the Zhen-Sha large-text CSS contract (Issue 2399).
 *
 * The shared shell rules and the game stylesheet are parsed into one cascade;
 * the winning declaration per property is resolved for a representative
 * element chain, honouring source order, selector specificity and the active
 * media context. Element chains, attributes, `:not(...)` compound negations
 * and `:has(...)` relative selectors (direct-child and descendant) are
 * evaluated; unsupported selector syntax (other pseudo classes, ids, sibling
 * combinators) is skipped so only the supported grammar is evaluated.
 * This file is only imported by `large-text-css.test.ts`; it never enters the
 * game bundle.
 */
export const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
);

export type { MediaContext };

export function readRules(...paths: string[]): CssRule[] {
  return paths.flatMap((relativePath) => {
    const css = readFileSync(join(REPO_ROOT, relativePath), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    return parseCssRules(css);
  });
}

export type ElementSpec = readonly [
  tag: string,
  classes?: readonly string[],
  attributes?: Readonly<Record<string, string>>,
];

export interface ElementNode {
  readonly tag: string;
  readonly classes: readonly string[];
  readonly attributes: Readonly<Record<string, string>>;
  readonly parent: ElementNode | null;
  readonly children: ElementNode[];
}

function makeElement(
  tag: string,
  classes: readonly string[],
  attributes: Readonly<Record<string, string>>,
  parent: ElementNode | null,
): ElementNode {
  const element: ElementNode = {
    tag,
    classes,
    attributes,
    parent,
    children: [],
  };
  parent?.children.push(element);
  return element;
}

/**
 * Build `html[data-text-scale] > body > ...path` and return the last node.
 * `scale` is kept as a string so the normal tier can be asserted untouched.
 */
export function buildElement(
  scale: string,
  path: readonly ElementSpec[],
): ElementNode {
  let current = makeElement('html', [], { 'data-text-scale': scale }, null);
  current = makeElement('body', [], {}, current);
  for (const [tag, classes = [], attributes = {}] of path) {
    current = makeElement(tag, classes, attributes, current);
  }
  return current;
}

interface ParsedCompound {
  readonly tag: string | null;
  readonly classes: readonly string[];
  readonly attributes: readonly (readonly [string, string | null])[];
  readonly hasSelectors: readonly RelativeSelector[];
  readonly notSelectors: readonly ParsedSelector[];
}

interface RelativeSelector {
  readonly combinator: ' ' | '>';
  readonly selector: ParsedSelector;
}

interface ParsedSelector {
  readonly compounds: readonly ParsedCompound[];
  readonly combinators: readonly (' ' | '>')[];
  readonly specificity: readonly [number, number, number];
}

/** Split on a top-level delimiter while respecting brackets, parens, quotes. */
function splitTopLevel(source: string, delimiter: string): string[] | null {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index] ?? '';
    if (quote !== null) {
      current += character;
      if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === '(' || character === '[') {
      depth += 1;
      current += character;
      continue;
    }
    if (character === ')' || character === ']') {
      depth -= 1;
      if (depth < 0) {
        return null;
      }
      current += character;
      continue;
    }
    if (depth === 0 && character === delimiter) {
      parts.push(current);
      current = '';
      continue;
    }
    current += character;
  }
  if (quote !== null || depth !== 0) {
    return null;
  }
  parts.push(current);
  return parts;
}

function tokenizeSelector(selector: string): string[] | null {
  const normalized = normalizeSelector(selector);
  const tokens: string[] = [];
  let current = '';
  let depth = 0;
  let quote: '"' | "'" | null = null;
  const flush = () => {
    if (current !== '') {
      tokens.push(current);
      current = '';
    }
  };
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index] ?? '';
    if (quote !== null) {
      current += character;
      if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === '(' || character === '[') {
      depth += 1;
      current += character;
      continue;
    }
    if (character === ')' || character === ']') {
      depth -= 1;
      if (depth < 0) {
        return null;
      }
      current += character;
      continue;
    }
    if (depth === 0 && character === ' ') {
      flush();
      continue;
    }
    if (depth === 0 && character === '>') {
      flush();
      tokens.push('>');
      continue;
    }
    current += character;
  }
  if (quote !== null || depth !== 0) {
    return null;
  }
  flush();
  return tokens;
}

function findClosingParenthesis(source: string): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index] ?? '';
    if (quote !== null) {
      if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === '(') {
      depth += 1;
    } else if (character === ')') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function parseCompound(source: string): ParsedCompound | null {
  let rest = source;
  let tag: string | null = null;
  if (rest.startsWith('*')) {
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
  const hasSelectors: RelativeSelector[] = [];
  const notSelectors: ParsedSelector[] = [];
  while (rest.length > 0) {
    if (rest.startsWith('.')) {
      const match = /^\.([A-Za-z0-9_-]+)/.exec(rest);
      if (match === null || match[1] === undefined) {
        return null;
      }
      classes.push(match[1]);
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
      if (match === null || match[1] === undefined) {
        return null;
      }
      attributes.push([match[1], match[2] ?? null]);
      rest = rest.slice(end + 1);
      continue;
    }
    if (rest.startsWith(':')) {
      if (rest.startsWith('::')) {
        return null;
      }
      const pseudo = /^:([A-Za-z-]+)/.exec(rest);
      if (pseudo === null || pseudo[1] === undefined) {
        return null;
      }
      const name = pseudo[1].toLowerCase();
      rest = rest.slice(pseudo[0].length);
      if (!rest.startsWith('(')) {
        return null;
      }
      const end = findClosingParenthesis(rest);
      if (end < 0) {
        return null;
      }
      const argument = rest.slice(1, end);
      rest = rest.slice(end + 1);
      if (name === 'has') {
        const relatives = parseRelativeList(argument);
        if (relatives === null) {
          return null;
        }
        hasSelectors.push(...relatives);
        continue;
      }
      if (name === 'not') {
        const inner = parseSelectorList(argument);
        if (inner === null) {
          return null;
        }
        notSelectors.push(...inner);
        continue;
      }
      return null;
    }
    return null;
  }
  return { tag, classes, attributes, hasSelectors, notSelectors };
}

function parseSelectorList(source: string): ParsedSelector[] | null {
  const parts = splitTopLevel(source, ',');
  if (parts === null) {
    return null;
  }
  const parsed: ParsedSelector[] = [];
  for (const part of parts) {
    const selector = parseSelector(part);
    if (selector === null) {
      return null;
    }
    parsed.push(selector);
  }
  return parsed.length === 0 ? null : parsed;
}

function parseRelativeList(source: string): RelativeSelector[] | null {
  const parts = splitTopLevel(source, ',');
  if (parts === null) {
    return null;
  }
  const relatives: RelativeSelector[] = [];
  for (const part of parts) {
    const trimmed = normalizeSelector(part);
    if (trimmed === '') {
      return null;
    }
    let combinator: ' ' | '>' = ' ';
    let rest = trimmed;
    if (rest.startsWith('>')) {
      combinator = '>';
      rest = rest.slice(1).trim();
    } else if (rest.startsWith('+') || rest.startsWith('~')) {
      return null;
    }
    const selector = parseSelector(rest);
    if (selector === null) {
      return null;
    }
    relatives.push({ combinator, selector });
  }
  return relatives.length === 0 ? null : relatives;
}

function parseSelector(selector: string): ParsedSelector | null {
  const tokens = tokenizeSelector(selector);
  if (tokens === null) {
    return null;
  }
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
    for (const relative of compound.hasSelectors) {
      classCount += relative.selector.specificity[1];
      typeCount += relative.selector.specificity[2];
    }
    for (const inner of compound.notSelectors) {
      classCount += inner.specificity[1];
      typeCount += inner.specificity[2];
    }
  }
  return { compounds, combinators, specificity: [0, classCount, typeCount] };
}

function matchesSelector(parsed: ParsedSelector, element: ElementNode): boolean {
  return matchesChain(parsed, element, parsed.compounds.length - 1);
}

function descendantsOf(element: ElementNode): ElementNode[] {
  const descendants: ElementNode[] = [];
  const stack = [...element.children];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    descendants.push(current);
    stack.push(...current.children);
  }
  return descendants;
}

function matchesRelativeFrom(
  element: ElementNode,
  parsed: ParsedSelector,
  index: number,
): boolean {
  const compound = parsed.compounds[index];
  if (compound === undefined || !compoundMatches(compound, element)) {
    return false;
  }
  if (index === parsed.compounds.length - 1) {
    return true;
  }
  const combinator = parsed.combinators[index];
  if (combinator === '>') {
    return element.children.some((child) =>
      matchesRelativeFrom(child, parsed, index + 1),
    );
  }
  return descendantsOf(element).some((descendant) =>
    matchesRelativeFrom(descendant, parsed, index + 1),
  );
}

function hasRelativeMatch(
  anchor: ElementNode,
  relative: RelativeSelector,
): boolean {
  const { selector, combinator } = relative;
  if (combinator === '>') {
    return anchor.children.some((child) =>
      matchesRelativeFrom(child, selector, 0),
    );
  }
  return descendantsOf(anchor).some((descendant) =>
    matchesRelativeFrom(descendant, selector, 0),
  );
}

function compoundMatches(
  compound: ParsedCompound,
  element: ElementNode,
): boolean {
  if (compound.tag !== null && compound.tag !== element.tag) {
    return false;
  }
  if (!compound.classes.every((name) => element.classes.includes(name))) {
    return false;
  }
  const attributesMatch = compound.attributes.every(([name, value]) => {
    if (!Object.hasOwn(element.attributes, name)) {
      return false;
    }
    const actual = element.attributes[name];
    return value === null || actual === value;
  });
  if (!attributesMatch) {
    return false;
  }
  if (
    !compound.notSelectors.every(
      (inner) => !matchesSelector(inner, element),
    )
  ) {
    return false;
  }
  return compound.hasSelectors.every((relative) =>
    hasRelativeMatch(element, relative),
  );
}

function matchesChain(
  parsed: ParsedSelector,
  element: ElementNode,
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

function compareSpecificity(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

function normalizeValue(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Winning declarations for one concrete element at a scale and viewport. */
export function effectiveDeclarations(
  rules: readonly CssRule[],
  element: ElementNode,
  context: MediaContext,
): ReadonlyMap<string, string> {
  interface Winner {
    readonly specificity: readonly [number, number, number];
    readonly order: number;
    readonly value: string;
  }
  const winners = new Map<string, Winner>();
  let order = 0;
  for (const rule of rules) {
    const ruleOrder = order;
    order += 1;
    if (rule.media !== null && !mediaMatches(rule.media, context)) {
      continue;
    }
    let best: readonly [number, number, number] | null = null;
    for (const selector of rule.selectors) {
      const parsed = parseSelector(selector);
      if (parsed === null) {
        continue;
      }
      if (!matchesChain(parsed, element, parsed.compounds.length - 1)) {
        continue;
      }
      if (best === null || compareSpecificity(parsed.specificity, best) > 0) {
        best = parsed.specificity;
      }
    }
    if (best === null) {
      continue;
    }
    for (const [property, value] of rule.declarations) {
      const current = winners.get(property);
      if (
        current === undefined ||
        compareSpecificity(best, current.specificity) > 0 ||
        (compareSpecificity(best, current.specificity) === 0 &&
          ruleOrder >= current.order)
      ) {
        winners.set(property, {
          specificity: best,
          order: ruleOrder,
          value: normalizeValue(value),
        });
      }
    }
  }
  return new Map([...winners].map(([property, winner]) => [property, winner.value]));
}

/** Winning value of one property, or `undefined` when no rule sets it. */
export function declaration(
  rules: readonly CssRule[],
  element: ElementNode,
  context: MediaContext,
  property: string,
): string | undefined {
  return effectiveDeclarations(rules, element, context).get(property);
}

/** Assert a `<length>px` value is at least 44px; returns the numeric value. */
export function pixelsAtLeast44(value: string | undefined): number {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value ?? '');
  if (match === null) {
    throw new Error(`Expected a px length, received ${String(value)}`);
  }
  return Number(match[1]);
}
