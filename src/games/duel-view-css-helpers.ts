/**
 * Shared CSS contract helpers for the dual-player game views.
 *
 * These helpers only parse CSS text, evaluate media contexts and match simple
 * selectors against a test element. Callers own the CSS path, selectors and
 * assertions; there is no module-level rules cache.
 */

export interface MediaContext {
  readonly width: number;
  readonly height: number;
  readonly hover: 'hover' | 'none';
  readonly pointer: 'fine' | 'coarse';
}

export interface CssRule {
  readonly media: string | null;
  readonly selectors: string[];
  readonly declarations: ReadonlyArray<readonly [string, string]>;
}

export interface TestElement {
  readonly classes: readonly string[];
  readonly attributes: Readonly<Record<string, string | true>>;
  readonly ancestors: readonly TestElement[];
}

export interface CompoundSelector {
  readonly classes: readonly string[];
  readonly attributes: ReadonlyArray<readonly [string, string | null]>;
  readonly excludedAttributes: ReadonlyArray<
    readonly [string, string | null]
  >;
}

export function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, ' ').trim();
}

export function normalizeQuery(query: string): string {
  return query.replace(/\s+/g, ' ').trim();
}

export function parseDeclarations(body: string): Array<readonly [string, string]> {
  const declarations: Array<readonly [string, string]> = [];
  for (const part of body.split(';')) {
    const trimmed = part.trim();
    if (trimmed === '') {
      continue;
    }
    const colon = trimmed.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    declarations.push([
      trimmed.slice(0, colon).trim().toLowerCase(),
      trimmed.slice(colon + 1).trim(),
    ]);
  }
  return declarations;
}

/** Intersect two media query lists (`a, b` and `c, d`) into one list. */
function intersectMediaQueries(outer: string, inner: string): string {
  const outerClauses = outer
    .split(',')
    .map(normalizeQuery)
    .filter((clause) => clause !== '');
  const innerClauses = inner
    .split(',')
    .map(normalizeQuery)
    .filter((clause) => clause !== '');
  if (outerClauses.length === 0 || innerClauses.length === 0) {
    return normalizeQuery(inner);
  }
  const combined: string[] = [];
  for (const outerClause of outerClauses) {
    for (const innerClause of innerClauses) {
      combined.push(`${outerClause} and ${innerClause}`);
    }
  }
  return combined.join(', ');
}

/** Flatten top-level rules and @media blocks, keeping each rule's query. */
export function parseCssRules(
  css: string,
  media: string | null = null,
): CssRule[] {
  const rules: CssRule[] = [];
  let cursor = 0;
  while (cursor < css.length) {
    const open = css.indexOf('{', cursor);
    if (open < 0) {
      break;
    }
    const prelude = css.slice(cursor, open).trim();
    let depth = 1;
    let index = open + 1;
    while (index < css.length && depth > 0) {
      if (css[index] === '{') {
        depth += 1;
      } else if (css[index] === '}') {
        depth -= 1;
      }
      index += 1;
    }
    const body = css.slice(open + 1, index - 1);
    if (prelude.startsWith('@media')) {
      const query = normalizeQuery(prelude.slice('@media'.length));
      rules.push(
        ...parseCssRules(
          body,
          media === null ? query : intersectMediaQueries(media, query),
        ),
      );
    } else if (!prelude.startsWith('@')) {
      const selectors = prelude
        .split(',')
        .map(normalizeSelector)
        .filter((selector) => selector !== '');
      rules.push({
        media,
        selectors,
        declarations: parseDeclarations(body),
      });
    }
    cursor = index;
  }
  return rules;
}

export function mediaMatches(query: string, context: MediaContext): boolean {
  return query.split(',').some((clause) =>
    clause
      .trim()
      .split(/\s+and\s+/i)
      .every((condition) => {
        const trimmed = condition.trim();
        const lowered = trimmed.toLowerCase();
        if (lowered === '' || lowered === 'all' || lowered === 'screen') {
          return true;
        }
        if (lowered === 'print') {
          return false;
        }
        const size =
          /^\(\s*(min|max)-(width|height)\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/i.exec(
            trimmed,
          );
        if (size !== null) {
          const bound = size[1]?.toLowerCase();
          const axis = size[2]?.toLowerCase();
          const limit = Number(size[3]);
          const actual = axis === 'width' ? context.width : context.height;
          if (!Number.isFinite(limit)) {
            return false;
          }
          return bound === 'max' ? actual <= limit : actual >= limit;
        }
        const feature =
          /^\(\s*(hover|pointer)\s*:\s*(hover|none|fine|coarse)\s*\)$/i.exec(
            trimmed,
          );
        if (feature !== null) {
          const key = feature[1]?.toLowerCase();
          const value = feature[2]?.toLowerCase();
          if (key === 'hover') {
            return context.hover === value;
          }
          return context.pointer === value;
        }
        return false;
      }),
  );
}

/** Declarations for one exact selector in source order at a media context. */
export function declarationsAt(
  selector: string,
  context: MediaContext,
  rules: readonly CssRule[],
): Map<string, string> {
  const declarations = new Map<string, string>();
  const wanted = normalizeSelector(selector);
  for (const rule of rules) {
    if (rule.media !== null && !mediaMatches(rule.media, context)) {
      continue;
    }
    if (!rule.selectors.includes(wanted)) {
      continue;
    }
    for (const [property, value] of rule.declarations) {
      declarations.set(property, value);
    }
  }
  return declarations;
}

export function parseAttributeSelector(
  source: string,
): readonly [string, string | null] | null {
  const match = /^\[([A-Za-z0-9_-]+)(?:="([^"]*)")?\]$/.exec(source);
  if (match === null) {
    return null;
  }
  const name = match[1];
  if (name === undefined) {
    return null;
  }
  return [name, match[2] ?? null];
}

export function parseCompoundSelector(
  source: string,
): CompoundSelector | null {
  const classes: string[] = [];
  const attributes: Array<readonly [string, string | null]> = [];
  const excludedAttributes: Array<readonly [string, string | null]> = [];
  let rest = source;
  while (rest.length > 0) {
    if (rest.startsWith('.')) {
      const match = /^\.([A-Za-z0-9_-]+)/.exec(rest);
      if (match === null) {
        return null;
      }
      const name = match[1];
      if (name === undefined) {
        return null;
      }
      classes.push(name);
      rest = rest.slice(match[0].length);
      continue;
    }
    if (rest.startsWith(':not(')) {
      const end = rest.indexOf(')');
      if (end < 0) {
        return null;
      }
      const attribute = parseAttributeSelector(
        rest.slice(':not('.length, end),
      );
      if (attribute === null) {
        return null;
      }
      excludedAttributes.push(attribute);
      rest = rest.slice(end + 1);
      continue;
    }
    if (rest.startsWith('[')) {
      const end = rest.indexOf(']');
      if (end < 0) {
        return null;
      }
      const attribute = parseAttributeSelector(rest.slice(0, end + 1));
      if (attribute === null) {
        return null;
      }
      attributes.push(attribute);
      rest = rest.slice(end + 1);
      continue;
    }
    return null;
  }
  return { classes, attributes, excludedAttributes };
}

export function attributeMatches(
  element: TestElement,
  [name, value]: readonly [string, string | null],
): boolean {
  if (!Object.hasOwn(element.attributes, name)) {
    return false;
  }
  const actual = element.attributes[name];
  return value === null ? actual !== undefined : actual === value;
}

export function compoundMatches(
  element: TestElement,
  compound: CompoundSelector,
): boolean {
  return (
    compound.classes.every((name) => element.classes.includes(name)) &&
    compound.attributes.every((attribute) =>
      attributeMatches(element, attribute),
    ) &&
    compound.excludedAttributes.every(
      (attribute) => !attributeMatches(element, attribute),
    )
  );
}

function flattenAncestors(
  ancestors: readonly TestElement[],
): readonly TestElement[] {
  const flattened: TestElement[] = [];
  const seen = new Set<TestElement>();
  const visit = (list: readonly TestElement[]): void => {
    for (const ancestor of list) {
      if (seen.has(ancestor)) {
        continue;
      }
      seen.add(ancestor);
      flattened.push(ancestor);
      visit(ancestor.ancestors);
    }
  };
  visit(ancestors);
  return flattened;
}

function ancestorCompoundsMatch(
  compounds: readonly CompoundSelector[],
  index: number,
  ancestors: readonly TestElement[],
): boolean {
  if (index < 0) {
    return true;
  }
  const compound = compounds[index];
  if (compound === undefined) {
    return false;
  }
  return flattenAncestors(ancestors).some(
    (ancestor) =>
      compoundMatches(ancestor, compound) &&
      ancestorCompoundsMatch(compounds, index - 1, ancestor.ancestors),
  );
}

/**
 * A miniature descendant-combinator matcher for the selectors the CSS contract
 * tests exercise. Returns the selector specificity when it matches, or null
 * when it does not match or uses syntax outside this guard's scope.
 */
export function selectorMatchesElement(
  selector: string,
  element: TestElement,
): number | null {
  const trimmed = selector.trim();
  if (trimmed === '') {
    return null;
  }
  const parts = trimmed.split(/\s+/);
  const compounds: CompoundSelector[] = [];
  for (const part of parts) {
    const parsed = parseCompoundSelector(part);
    if (parsed === null) {
      return null;
    }
    compounds.push(parsed);
  }
  const target = compounds[compounds.length - 1];
  if (target === undefined || !compoundMatches(element, target)) {
    return null;
  }
  if (!ancestorCompoundsMatch(compounds, compounds.length - 2, element.ancestors)) {
    return null;
  }
  return compounds.reduce(
    (total, compound) =>
      total +
      compound.classes.length +
      compound.attributes.length +
      compound.excludedAttributes.length,
    0,
  );
}

/** Resolve the winning `display` value for a concrete element and cascade. */
export function effectiveDisplay(
  element: TestElement,
  context: MediaContext,
  rules: readonly CssRule[],
): string | null {
  let winner: { specificity: number; order: number; value: string } | null =
    null;
  for (const [index, rule] of rules.entries()) {
    if (rule.media !== null && !mediaMatches(rule.media, context)) {
      continue;
    }
    let display: string | undefined;
    for (const [property, value] of rule.declarations) {
      if (property === 'display') {
        display = value;
      }
    }
    if (display === undefined) {
      continue;
    }
    for (const selector of rule.selectors) {
      const specificity = selectorMatchesElement(selector, element);
      if (specificity === null) {
        continue;
      }
      if (
        winner === null ||
        specificity > winner.specificity ||
        (specificity === winner.specificity && index >= winner.order)
      ) {
        winner = { specificity, order: index, value: display };
      }
    }
  }
  return winner?.value ?? null;
}
