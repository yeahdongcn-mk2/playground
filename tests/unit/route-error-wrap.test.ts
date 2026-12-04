import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Static guard for Issue #662.
 *
 * The generic "没有找到这个页面" error renders the raw unknown hash inside
 * `.route-error > p`, so a deliberately long, unbroken hash used to widen the
 * document (scrollWidth 19692 at 1440px, 19680 at 320px in the issue).
 * `overflow-wrap: anywhere` lets that message wrap, and unlike `break-word` it
 * also shrinks the paragraph's min-content width inside the grid container, so
 * no extra `min-width: 0` is required.
 *
 * The browser-level 320×640 / 1440×1000 layout check stays in the e2e/capture
 * layers; this cheap CSS-rule guard keeps the contract from regressing.
 */
const APP_CSS = readFileSync(new URL('../../src/styles/app.css', import.meta.url), 'utf8');

/** Any of these declarations makes arbitrary long words wrap. */
const WRAP_DECLARATIONS: Readonly<Record<string, readonly string[]>> = {
  'overflow-wrap': ['anywhere', 'break-word'],
  'word-wrap': ['break-word'],
  'word-break': ['break-word', 'break-all'],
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
      return colon === -1
        ? { property: entry, value: '' }
        : { property: entry.slice(0, colon).trim(), value: entry.slice(colon + 1).trim() };
    });
}

/** The first wrapping declaration in a rule body, if any. */
function wrappingDeclaration(
  body: string,
): { property: string; value: string } | undefined {
  return declarations(body).find(({ property, value }) =>
    (WRAP_DECLARATIONS[property] ?? []).includes(value),
  );
}

describe('route error wrapping contract', () => {
  it('lets the generic route error paragraph break an unbroken unknown hash', () => {
    const bodies = ruleBodies('.route-error > p');

    expect(bodies.length, 'app.css must keep a `.route-error > p` rule').toBeGreaterThan(0);
    expect(
      bodies.some((body) => wrappingDeclaration(body) !== undefined),
      '`.route-error > p` must declare overflow-wrap: anywhere (or an equivalent wrap rule)',
    ).toBe(true);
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

  it('fails to recognize the wrapping declaration when it is missing', () => {
    // The pre-fix rule body from Issue #662: colour only, no wrapping.
    expect(wrappingDeclaration('color: var(--muted);')).toBeUndefined();
  });
});
