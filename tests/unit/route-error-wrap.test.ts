import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Static guard for Issue #662.
 *
 * The generic "没有找到这个页面" error renders the raw unknown hash inside
 * `.route-error > p`, so a deliberately long, unbroken hash used to widen the
 * document (scrollWidth 19692 at 1440px, 19680 at 320px in the issue).
 *
 * Only values that shrink the paragraph's min-content width count as a fix:
 * `overflow-wrap: anywhere` and `word-break: break-all`. `overflow-wrap:
 * break-word` / `word-wrap: break-word` wrap the visible text but leave the
 * min-content width untouched, so the grid track still widens to the whole
 * unbroken token (measured in the PR #673 review: 19680/19692 again). This
 * guard therefore rejects every `break-word` value, including the deprecated
 * `word-break: break-word`, whose min-content behaviour this guard does not
 * rely on.
 *
 * Browsers apply the last declaration of a property, and a later
 * `.route-error > p` rule overrides an earlier one, so the guard checks the
 * value that actually wins instead of the first match in the file.
 *
 * The browser-level 320×640 / 1440×1000 layout check stays in the e2e/capture
 * layers; this cheap CSS-rule guard keeps the contract from regressing.
 */
const APP_CSS = readFileSync(new URL('../../src/styles/app.css', import.meta.url), 'utf8');

/** Values that shrink an unbroken token's min-content width. */
const WRAP_DECLARATIONS: Readonly<Record<string, readonly string[]>> = {
  'overflow-wrap': ['anywhere'],
  'word-wrap': ['anywhere'],
  'word-break': ['break-all'],
};

/** The declaration bodies of every rule whose selector is exactly `selector`. */
function ruleBodies(selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g');
  return [...APP_CSS.matchAll(pattern)].map((match) => match[1] ?? '');
}

/** `{ property, value }` pairs of a rule body, ignoring comments and empty entries. */
function declarations(body: string): Array<{ property: string; value: string }> {
  return body
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const colon = entry.indexOf(':');
      if (colon === -1) return { property: entry, value: '' };
      return {
        property: entry.slice(0, colon).trim().toLowerCase(),
        value: entry
          .slice(colon + 1)
          .replace(/!\s*important\s*$/i, '')
          .trim()
          .toLowerCase(),
      };
    });
}

/** The value each property ends up with inside one rule body (later wins). */
function finalValues(body: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const { property, value } of declarations(body)) {
    values.set(property, value);
  }
  return values;
}

/** The wrapping declarations that actually apply to the given final values. */
function wrappingDeclarations(
  values: ReadonlyMap<string, string>,
): Array<{ property: string; value: string }> {
  return [...values]
    .filter(([property, value]) => (WRAP_DECLARATIONS[property] ?? []).includes(value))
    .map(([property, value]) => ({ property, value }));
}

/** The wrapping declaration that survives the in-rule cascade, if any. */
function wrappingDeclaration(
  body: string,
): { property: string; value: string } | undefined {
  return wrappingDeclarations(finalValues(body))[0];
}

/**
 * The wrapping declarations in effect after every matching rule, in source
 * order, so a later rule that overrides a property is honoured.
 */
function effectiveWrappingDeclarations(
  bodies: readonly string[],
): Array<{ property: string; value: string }> {
  const values = new Map<string, string>();
  for (const body of bodies) {
    for (const [property, value] of finalValues(body)) {
      values.set(property, value);
    }
  }
  return wrappingDeclarations(values);
}

describe('route error wrapping contract', () => {
  it('lets the generic route error paragraph break an unbroken unknown hash', () => {
    const bodies = ruleBodies('.route-error > p');

    expect(bodies.length, 'app.css must keep a `.route-error > p` rule').toBeGreaterThan(0);
    expect(
      effectiveWrappingDeclarations(bodies),
      '`.route-error > p` must end up with overflow-wrap: anywhere (or word-break: break-all)',
    ).not.toHaveLength(0);
  });

  it('does not re-establish a single unbreakable line in the route error blocks', () => {
    const bodies = [...ruleBodies('.route-error'), ...ruleBodies('.route-error > p')];

    expect(
      bodies.length,
      'app.css must keep the `.route-error` and `.route-error > p` rules',
    ).toBeGreaterThan(0);
    for (const body of bodies) {
      for (const { property, value } of declarations(body)) {
        expect(
          `${property}: ${value}`,
          'a nowrap/pre line would let a long hash widen the page again',
        ).not.toMatch(/^white-space:\s*(?:nowrap|pre)$/);
        // A fixed numeric width or min-width would overflow the 320px
        // viewport (`min-width: 0` stays allowed as a grid-item escape hatch).
        // max-width, percentages and viewport units stay allowed;
        // `.route-error` already caps itself with `max-width: 560px`.
        if (property === 'width' || property === 'min-width') {
          expect(value, 'a fixed width would overflow narrow screens').not.toMatch(
            /^-?(?:\d*\.)?\d+(?:px|rem|em)$/,
          );
        }
      }
    }
  });
});

describe('challenge notice wrapping contract', () => {
  it('fits the invalid-challenge notice inside the narrow shell', () => {
    const bodies = ruleBodies('.challenge-notice');

    expect(
      bodies.length,
      'app.css must keep the `.challenge-notice` rule',
    ).toBeGreaterThan(0);
    // The notice renders a reason next to the game container, so it must shrink
    // its min-content width instead of widening the 320px viewport.
    expect(
      effectiveWrappingDeclarations(bodies),
      '`.challenge-notice` must end up with overflow-wrap: anywhere (or word-break: break-all)',
    ).not.toHaveLength(0);

    for (const body of bodies) {
      for (const { property, value } of declarations(body)) {
        expect(
          `${property}: ${value}`,
          'a nowrap/pre line would let the reason widen the page again',
        ).not.toMatch(/^white-space:\s*(?:nowrap|pre)$/);
        // A fixed numeric width or min-width would overflow the 320px shell;
        // `min-width: 0` stays allowed as the flex-item escape hatch.
        if (property === 'width' || property === 'min-width') {
          expect(value, 'a fixed width would overflow narrow screens').not.toMatch(
            /^-?(?:\d*\.)?\d+(?:px|rem|em)$/,
          );
        }
      }
    }
  });
});

describe('wrapping declaration detection', () => {
  it.each([
    'overflow-wrap: anywhere;',
    'word-wrap: anywhere;',
    'word-break: break-all;',
    'color: var(--muted); overflow-wrap: anywhere;',
    'overflow-wrap: break-word; overflow-wrap: anywhere;',
    'overflow-wrap: ANYWHERE !important;',
  ])('accepts a declaration that shrinks min-content width: %s', (body) => {
    expect(wrappingDeclaration(body)).toBeDefined();
  });

  it.each([
    'color: var(--muted);',
    'overflow-wrap: normal;',
    'overflow-wrap: break-word;',
    'word-wrap: break-word;',
    'word-break: break-word;',
    'overflow-wrap: anywhere; overflow-wrap: normal;',
    'word-wrap: anywhere; word-wrap: normal;',
    'word-break: break-all; word-break: normal;',
  ])('rejects a declaration that leaves min-content width intact: %s', (body) => {
    expect(wrappingDeclaration(body)).toBeUndefined();
  });

  it('honours a later rule overriding an earlier wrapping declaration', () => {
    expect(
      effectiveWrappingDeclarations(['overflow-wrap: anywhere;', 'overflow-wrap: normal;']),
    ).toHaveLength(0);
  });

  it('keeps a wrapping declaration contributed by a later rule', () => {
    expect(
      effectiveWrappingDeclarations(['color: var(--muted);', 'overflow-wrap: anywhere;']),
    ).toHaveLength(1);
  });
});
