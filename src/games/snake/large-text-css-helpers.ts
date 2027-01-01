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
 * Read-only cascade helper for the Snake / Breakout large-text contracts (Issue 2399).
 *
 * `text-scale-shell-css.test.ts` resolves the shared shell rules with a full
 * element chain. This helper does the same for a game stylesheet plus the
 * shared rules it composes with: parse the winning declarations per property,
 * honouring source order, selector specificity and the active media context.
 * Unsupported selector syntax (pseudo classes, ids, sibling combinators) is
 * skipped, matching the shared test's policy so only representative element
 * chains are evaluated.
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
}

function makeElement(
  tag: string,
  classes: readonly string[],
  attributes: Readonly<Record<string, string>>,
  parent: ElementNode | null,
): ElementNode {
  return { tag, classes, attributes, parent };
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
}

interface ParsedSelector {
  readonly compounds: readonly ParsedCompound[];
  readonly combinators: readonly (' ' | '>')[];
  readonly specificity: readonly [number, number, number];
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
    return null;
  }
  return { tag, classes, attributes };
}

function parseSelector(selector: string): ParsedSelector | null {
  const normalized = normalizeSelector(selector).replace(/\s*>\s*/g, ' > ');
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
  return compound.attributes.every(([name, value]) => {
    if (!Object.hasOwn(element.attributes, name)) {
      return false;
    }
    const actual = element.attributes[name];
    return value === null || actual === value;
  });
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
