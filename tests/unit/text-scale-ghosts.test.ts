// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderGhostsPage } from '../../src/app/ghosts-page';
import {
  GHOST_RUN_VERSION,
  validateGhostRun,
  type GhostRun,
} from '../../src/share/ghost-contract';
import type { GhostLedgerEntry } from '../../src/share/ghost-ledger';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');

const ADAPTATION_MARKER =
  '/* ---------- large / xlarge text-scale adaptation (#2398) ---------- */';

const GHOSTS_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'ghosts-page.css'),
  'utf8',
);

interface CssRule {
  readonly selector: string;
  readonly declarations: string;
  readonly media: string | null;
}

function stripCssComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Minimal block parser for the flat ghost wall stylesheet: records every
 * normal rule with its declarations and the enclosing `@media` prelude (if
 * any). Nested at-rules other than `@media` do not exist in this file.
 */
function parseCss(source: string): CssRule[] {
  const css = stripCssComments(source);
  const rules: CssRule[] = [];

  const visit = (start: number, end: number, media: string | null): void => {
    let cursor = start;
    while (cursor < end) {
      const open = css.indexOf('{', cursor);
      if (open === -1 || open >= end) {
        break;
      }
      const prelude = css.slice(cursor, open).trim();
      let depth = 1;
      let close = open + 1;
      while (close < end && depth > 0) {
        const char = css[close];
        if (char === '{') {
          depth += 1;
        } else if (char === '}') {
          depth -= 1;
        }
        close += 1;
      }
      const bodyStart = open + 1;
      const bodyEnd = close - 1;
      if (prelude.startsWith('@media')) {
        visit(bodyStart, bodyEnd, prelude.replace(/\s+/g, ' '));
      } else if (!prelude.startsWith('@')) {
        rules.push({
          selector: prelude.replace(/\s+/g, ' '),
          declarations: css.slice(bodyStart, bodyEnd).trim(),
          media,
        });
      }
      cursor = close;
    }
  };

  visit(0, css.length, null);
  return rules;
}

function adaptationSource(source: string): string {
  const markerIndex = source.indexOf(ADAPTATION_MARKER);
  expect(
    markerIndex,
    'missing adaptation marker in ghosts-page.css',
  ).toBeGreaterThan(-1);
  return source.slice(markerIndex + ADAPTATION_MARKER.length);
}

function selectorsOf(rule: CssRule): string[] {
  return rule.selector
    .split(',')
    .map((part) => part.trim().replace(/\s+/g, ' '));
}

function selectorMatches(actual: string, expected: string): boolean {
  return actual === expected || actual.endsWith(` ${expected}`);
}

/** Declarations of every scoped rule whose selector list includes one target. */
function declarationsFor(
  rules: readonly CssRule[],
  selector: string,
  mediaIncludes?: string,
): string {
  return rules
    .filter((rule) => {
      // Without an explicit media filter only top-level rules count, so the
      // desktop (1440x1000) tier is proven by rules that always apply rather
      // than by declarations that only exist inside the narrow breakpoint.
      const mediaMatches =
        mediaIncludes === undefined
          ? rule.media === null
          : (rule.media ?? '').includes(mediaIncludes);
      return (
        mediaMatches &&
        selectorsOf(rule).some((actual) => selectorMatches(actual, selector))
      );
    })
    .map((rule) => rule.declarations)
    .join('\n');
}

function declarationValues(
  rules: readonly CssRule[],
  selector: string,
  property: string,
  mediaIncludes?: string,
): string[] {
  const values: string[] = [];
  for (const rule of rules) {
    const mediaMatches =
      mediaIncludes === undefined
        ? rule.media === null
        : (rule.media ?? '').includes(mediaIncludes);
    if (!mediaMatches) {
      continue;
    }
    if (!selectorsOf(rule).some((actual) => selectorMatches(actual, selector))) {
      continue;
    }
    for (const part of rule.declarations.split(';')) {
      const separator = part.indexOf(':');
      if (separator === -1) {
        continue;
      }
      const propertyName = part.slice(0, separator).trim().toLowerCase();
      if (propertyName === property.toLowerCase()) {
        values.push(part.slice(separator + 1).trim().replace(/\s+/g, ' '));
      }
    }
  }
  return values;
}

function pxValue(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
  return match === null ? null : Number(match[1] ?? NaN);
}

function expectWrapContract(
  rules: readonly CssRule[],
  selector: string,
): void {
  const declarations = declarationsFor(rules, selector);
  expect(declarations, `${selector} should allow long text to wrap`)
    .toContain('overflow-wrap: anywhere');
  expect(declarations, `${selector} should allow its grid/flex child to shrink`)
    .toContain('min-width: 0');
  expect(declarations, `${selector} should stay inside its container`)
    .toContain('max-width: 100%');
}

function adaptationClasses(adaptation: string): Set<string> {
  return new Set(
    [...stripCssComments(adaptation).matchAll(/\.([a-z][a-z0-9_-]*)/g)].map(
      (match) => match[1] ?? '',
    ),
  );
}

/** Classes present on the rendered page and everything inside it. */
function renderedGhostsClasses(root: HTMLElement): Set<string> {
  const classes = new Set<string>();
  for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const className of Array.from(element.classList)) {
      if (className.startsWith('ghosts-page')) {
        classes.add(className);
      }
    }
  }
  return classes;
}

const controllers: AbortController[] = [];

function renderWithEntries(
  entries: readonly GhostLedgerEntry[],
): HTMLElement {
  const controller = new AbortController();
  controllers.push(controller);
  const page = renderGhostsPage({
    document,
    ledger: {
      list: () => [...entries],
      clear: () => undefined,
    },
    signal: controller.signal,
  });
  document.body.append(page.element);
  return page.element;
}

function validRun(): GhostRun {
  const validation = validateGhostRun({
    version: GHOST_RUN_VERSION,
    seed: 7,
    firstTelegraphTicks: 180,
    inputs: [
      { action: 'block', tick: 180 },
      { action: 'charge', tick: 560 },
      { action: 'strike', tick: 570 },
    ],
    result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 },
  });
  if (!validation.ok) {
    throw new Error(`ghost fixture was rejected: ${validation.code}`);
  }
  return validation.run;
}

function oneEntry(): GhostLedgerEntry {
  return {
    game: 'zhen-sha',
    at: Date.UTC(2026, 11, 10, 12, 0, 0),
    run: validRun(),
  };
}

/**
 * Structurally accepted by the page guard but rejected by the shared codec,
 * so the non-empty state also paints its unavailable-row fallback.
 */
function unplayableEntry(): GhostLedgerEntry {
  const run: GhostRun = {
    ...validRun(),
    inputs: Array.from({ length: 2049 }, () => ({
      action: 'block' as const,
      tick: 180,
    })),
  };
  return {
    game: 'zhen-sha',
    at: Date.UTC(2026, 11, 9, 12, 0, 0),
    run,
  };
}

afterEach(() => {
  for (const controller of controllers.splice(0)) {
    controller.abort();
  }
  document.body.replaceChildren();
});

describe('ghost wall page large/xlarge text-scale adaptation', () => {
  const adaptation = adaptationSource(GHOSTS_CSS);
  const rules = parseCss(adaptation);
  const base = GHOSTS_CSS.slice(0, GHOSTS_CSS.indexOf(ADAPTATION_MARKER));

  it('scopes every adaptation rule to the large and xlarge tiers only', () => {
    expect(rules.length).toBeGreaterThan(0);
    expect(adaptation).toContain('html[data-text-scale="large"]');
    expect(adaptation).toContain('html[data-text-scale="xlarge"]');
    expect(adaptation).not.toContain('data-text-scale="normal"');
    expect(base).not.toContain('data-text-scale');
    expect(GHOSTS_CSS).not.toContain('data-text-scale="normal"');

    for (const rule of rules) {
      const selectors = selectorsOf(rule);
      expect(
        selectors.some((selector) =>
          selector.startsWith('html[data-text-scale="large"]'),
        ),
        `large selector missing from: ${rule.selector}`,
      ).toBe(true);
      expect(
        selectors.some((selector) =>
          selector.startsWith('html[data-text-scale="xlarge"]'),
        ),
        `xlarge selector missing from: ${rule.selector}`,
      ).toBe(true);
      for (const selector of selectors) {
        expect(selector).toMatch(
          /^html\[data-text-scale="(?:large|xlarge)"\]/,
        );
      }
    }
  });

  it('keeps the normal-tier base layout, copy hooks and scalable font sizes intact', () => {
    expect(base).toContain('font-size: clamp(1.7rem, 6vw, 2.6rem)');
    expect(base).toContain('grid-template-columns: minmax(0, 1fr) auto');
    expect(base).toMatch(
      /\.ghosts-page__entry \{[^}]*min-height: 44px/s,
    );
    expect(base).toMatch(
      /\.ghosts-page__confirm-actions \.button \{[^}]*min-height: 44px/s,
    );
    expect(base).toMatch(
      /\.ghosts-page__empty-actions \.button,\s*\.ghosts-page__actions \.button \{[^}]*min-height: 44px/s,
    );
    // The narrow-screen base reflow still stacks the row and action groups.
    expect(base).toMatch(/@media \(max-width: 560px\)/);
    expect(base).toMatch(
      /\.ghosts-page__entry \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s,
    );
    expect(base).toMatch(
      /\.ghosts-page__confirm-actions \{[^}]*flex-direction: column;/s,
    );
    // No fixed px font size may bypass the 16 / 20 / 24px root scale.
    expect(GHOSTS_CSS).not.toMatch(/font-size\s*:[^;]*\d+(?:\.\d+)?px/);
  });

  it('wraps long titles, dates, durations and confirmation copy in both large tiers', () => {
    expect(declarationsFor(rules, '.ghosts-page__entry'))
      .toContain('min-height: 44px');
    for (const selector of [
      '.ghosts-page h1',
      '.ghosts-page__intro',
      '.ghosts-page__time',
      '.ghosts-page__duration',
      '.ghosts-page__unavailable',
      '.ghosts-page__empty-title',
      '.ghosts-page__empty-text',
      '.ghosts-page__confirm-title',
      '.ghosts-page__confirm-text',
      '.ghosts-page__status',
    ]) {
      expectWrapContract(rules, selector);
    }
    expect(declarationsFor(rules, '.ghosts-page'))
      .toContain('overflow-wrap: anywhere');
  });

  it('reflows the row, result chip, replay hint and action groups', () => {
    const entry = declarationsFor(rules, '.ghosts-page__entry');
    expect(entry).toContain('align-items: start');
    expect(entry).toContain('min-width: 0');
    expect(entry).toContain('min-height: 44px');

    const meta = declarationsFor(rules, '.ghosts-page__meta');
    expect(meta).toContain('align-items: flex-start');
    expect(meta).toContain('min-width: 0');
    expect(meta).toContain('max-width: 100%');

    for (const selector of [
      '.ghosts-page__result',
      '.ghosts-page__open',
    ]) {
      const declarations = declarationsFor(rules, selector);
      expect(declarations).toContain('flex: 0 1 auto');
      expect(declarations).toContain('min-width: 0');
      expect(declarations).toContain('max-width: 100%');
      expect(declarations).toContain('white-space: normal');
      expect(declarations).toContain('overflow-wrap: anywhere');
    }

    for (const selector of [
      '.ghosts-page__empty',
      '.ghosts-page__confirm',
    ]) {
      const declarations = declarationsFor(rules, selector);
      expect(declarations).toContain('min-width: 0');
      expect(declarations).toContain('max-width: 100%');
    }
  });

  it('keeps every action at a 44px-or-larger touch target in all three states', () => {
    for (const selector of [
      '.ghosts-page__empty-actions .button',
      '.ghosts-page__actions .button',
      '.ghosts-page__confirm-actions .button',
    ]) {
      const declarations = declarationsFor(rules, selector);
      expect(declarations).toContain('flex: 0 1 auto');
      expect(declarations).toContain('max-width: 100%');
      expect(declarations).toContain('white-space: normal');
      expect(declarations).toContain('overflow-wrap: anywhere');

      const minWidths = declarationValues(rules, selector, 'min-width')
        .map(pxValue)
        .filter((size): size is number => size !== null);
      const minHeights = declarationValues(rules, selector, 'min-height')
        .map(pxValue)
        .filter((size): size is number => size !== null);
      expect(
        minWidths.length,
        `${selector} needs a 44px minimum width`,
      ).toBeGreaterThan(0);
      expect(
        minHeights.length,
        `${selector} needs a 44px minimum height`,
      ).toBeGreaterThan(0);
      expect(minWidths.every((size) => size >= 44)).toBe(true);
      expect(minHeights.every((size) => size >= 44)).toBe(true);
    }

    const entryHeights = declarationValues(rules, '.ghosts-page__entry', 'min-height')
      .map(pxValue)
      .filter((size): size is number => size !== null);
    expect(entryHeights).toContain(44);
    expect(entryHeights.every((size) => size >= 44)).toBe(true);
  });

  it('stacks the row and action groups to one column on narrow screens', () => {
    const narrow = '(max-width: 560px)';
    const scopedNarrow = rules.filter((rule) =>
      (rule.media ?? '').includes(narrow),
    );
    expect(scopedNarrow.length).toBeGreaterThan(0);

    expect(
      declarationsFor(rules, '.ghosts-page__entry', narrow),
    ).toContain('grid-template-columns: minmax(0, 1fr)');
    for (const selector of [
      '.ghosts-page__open',
      '.ghosts-page__unavailable',
    ]) {
      expect(declarationsFor(rules, selector, narrow)).toContain(
        'justify-self: start',
      );
    }

    for (const selector of [
      '.ghosts-page__empty-actions',
      '.ghosts-page__actions',
      '.ghosts-page__confirm-actions',
    ]) {
      const declarations = declarationsFor(rules, selector, narrow);
      expect(declarations).toContain('flex-direction: column');
      expect(declarations).toContain('align-items: stretch');
    }

    for (const selector of [
      '.ghosts-page__empty-actions .button',
      '.ghosts-page__actions .button',
      '.ghosts-page__confirm-actions .button',
    ]) {
      expect(declarationsFor(rules, selector, narrow)).toContain(
        'width: 100%',
      );
    }
  });

  it('does not use nowrap, hidden overflow or fixed heights that could clip enlarged text', () => {
    for (const rule of rules) {
      expect(rule.declarations).not.toContain('white-space: nowrap');
      expect(rule.declarations).not.toContain('overflow: hidden');
      expect(rule.declarations).not.toContain('overflow-x: hidden');
      expect(rule.declarations).not.toContain('overflow-y: hidden');
      expect(rule.declarations).not.toContain('overflow: clip');
      expect(rule.declarations).not.toContain('overflow-x: clip');
      expect(rule.declarations).not.toContain('overflow-y: clip');
      expect(rule.declarations).not.toContain('text-overflow');
      expect(rule.declarations).not.toContain('clip-path');
      expect(rule.declarations).not.toMatch(/(?:^|[;\s])height\s*:/);
      expect(rule.declarations).not.toMatch(/(?:^|[;\s])max-height\s*:/);
      expect(rule.declarations).not.toContain('position: absolute');
    }
  });

  it('targets hooks rendered by the empty, non-empty and clear-confirmation states', () => {
    const emptyRoot = renderWithEntries([]);
    const emptyClasses = renderedGhostsClasses(emptyRoot);
    for (const className of [
      'ghosts-page__empty',
      'ghosts-page__empty-title',
      'ghosts-page__empty-text',
      'ghosts-page__empty-actions',
    ]) {
      expect(emptyClasses.has(className), `empty state needs .${className}`)
        .toBe(true);
    }

    const listRoot = renderWithEntries([oneEntry(), unplayableEntry()]);
    const listClasses = renderedGhostsClasses(listRoot);
    for (const className of [
      'ghosts-page__list',
      'ghosts-page__entry',
      'ghosts-page__meta',
      'ghosts-page__time',
      'ghosts-page__result',
      'ghosts-page__duration',
      'ghosts-page__open',
      'ghosts-page__unavailable',
      'ghosts-page__actions',
    ]) {
      expect(listClasses.has(className), `list state needs .${className}`)
        .toBe(true);
    }

    const clear = listRoot.querySelector<HTMLButtonElement>(
      '[data-testid="ghosts-clear"]',
    );
    expect(clear).not.toBeNull();
    clear?.click();
    const confirmClasses = renderedGhostsClasses(listRoot);
    for (const className of [
      'ghosts-page__confirm',
      'ghosts-page__confirm-title',
      'ghosts-page__confirm-text',
      'ghosts-page__confirm-actions',
    ]) {
      expect(confirmClasses.has(className), `confirm state needs .${className}`)
        .toBe(true);
    }

    const allRendered = new Set([
      ...emptyClasses,
      ...listClasses,
      ...confirmClasses,
    ]);
    const scopedClasses = adaptationClasses(adaptation);
    // `.button` is the shared atom owned by app.css; every page-specific
    // selector must point at markup one of the three states really renders.
    scopedClasses.delete('button');
    expect(scopedClasses.size).toBeGreaterThan(0);
    for (const className of scopedClasses) {
      expect(
        allRendered.has(className),
        `.${className} must exist in one of the three rendered states`,
      ).toBe(true);
    }
    for (const className of [
      'ghosts-page__empty',
      'ghosts-page__empty-title',
      'ghosts-page__empty-text',
      'ghosts-page__empty-actions',
      'ghosts-page__entry',
      'ghosts-page__meta',
      'ghosts-page__time',
      'ghosts-page__result',
      'ghosts-page__duration',
      'ghosts-page__open',
      'ghosts-page__actions',
      'ghosts-page__confirm',
      'ghosts-page__confirm-title',
      'ghosts-page__confirm-text',
      'ghosts-page__confirm-actions',
    ]) {
      expect(
        scopedClasses.has(className),
        `.${className} needs a scoped large / xlarge rule`,
      ).toBe(true);
    }
  });
});
