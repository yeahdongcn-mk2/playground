import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Static guard for the visible "challenge link unusable" notice.
 *
 * The notice renders a reason next to the game container, so a long unbroken
 * reason must shrink the paragraph's min-content width instead of widening the
 * 320px shell. Only values that shrink min-content count as a fix:
 * `overflow-wrap: anywhere` and `word-break: break-all`. `break-word` wraps the
 * visible text but leaves min-content intact, so it is rejected too.
 *
 * This guard lives beside the app that renders the notice (the unit-suite CSS
 * guards stay in `tests/unit`) and checks the declarations that actually win
 * when the same property is declared twice.
 */
const APP_CSS = readFileSync(
  new URL('../styles/app.css', import.meta.url),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** Values that shrink an unbroken token's min-content width. */
const WRAPPING_DECLARATIONS: Readonly<Record<string, readonly string[]>> = {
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

/** `{ property, value }` pairs of a rule body, in source order. */
function declarations(body: string): Array<{ property: string; value: string }> {
  return body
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

describe('challenge notice wrapping contract', () => {
  it('fits the invalid-challenge notice inside the narrow shell', () => {
    const bodies = ruleBodies('.challenge-notice');

    expect(
      bodies.length,
      'app.css must keep the `.challenge-notice` rule',
    ).toBeGreaterThan(0);

    // Later declarations win, so only the final value of each property matters.
    const finalValues = new Map<string, string>();
    for (const body of bodies) {
      for (const { property, value } of declarations(body)) {
        finalValues.set(property, value);
      }
    }
    const wrapping = [...finalValues].filter(([property, value]) =>
      (WRAPPING_DECLARATIONS[property] ?? []).includes(value),
    );
    expect(
      wrapping,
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
