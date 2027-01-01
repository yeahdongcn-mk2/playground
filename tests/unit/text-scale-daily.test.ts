import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');

const ADAPTATION_MARKER =
  '/* ---------- large / xlarge text-scale adaptation (#2398) ---------- */';

const DAILY_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'daily-page.css'),
  'utf8',
);
const DAILY_SOURCE = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'daily-page.ts'),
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
 * Minimal block parser for the flat daily page stylesheet: records every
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
  expect(markerIndex, 'missing adaptation marker in daily-page.css').toBeGreaterThan(-1);
  return source.slice(markerIndex + ADAPTATION_MARKER.length);
}

function selectorsOf(rule: CssRule): string[] {
  return rule.selector.split(',').map((part) => part.trim().replace(/\s+/g, ' '));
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
    .filter(
      (rule) =>
        (mediaIncludes === undefined ||
          (rule.media ?? '').includes(mediaIncludes)) &&
        selectorsOf(rule).some((actual) => selectorMatches(actual, selector)),
    )
    .map((rule) => rule.declarations)
    .join('\n');
}

function declarationValue(
  rules: readonly CssRule[],
  selector: string,
  property: string,
  mediaIncludes?: string,
): string[] {
  const values: string[] = [];
  for (const rule of rules) {
    if (
      mediaIncludes !== undefined &&
      !(rule.media ?? '').includes(mediaIncludes)
    ) {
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

describe('daily page large/xlarge text-scale adaptation', () => {
  const adaptation = adaptationSource(DAILY_CSS);
  const rules = parseCss(adaptation);
  const base = DAILY_CSS.slice(0, DAILY_CSS.indexOf(ADAPTATION_MARKER));

  it('scopes every adaptation rule to the large and xlarge tiers only', () => {
    expect(rules.length).toBeGreaterThan(0);
    expect(adaptation).toContain('html[data-text-scale="large"]');
    expect(adaptation).toContain('html[data-text-scale="xlarge"]');
    expect(adaptation).not.toContain('data-text-scale="normal"');
    expect(base).not.toContain('data-text-scale');
    expect(DAILY_CSS).not.toContain('data-text-scale="normal"');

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
    expect(base).toContain(
      'grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));',
    );
    expect(base).toContain('max-width: 360px;');
    expect(base).toMatch(/\.daily-page__cta \{[^}]*min-height: 48px/s);
    expect(base).toContain('font-size: clamp(1.6rem, 6vw, 2.3rem)');
    // The narrow-screen base reflow still stacks actions and number cards.
    expect(base).toMatch(/@media \(max-width: 560px\)/);
    expect(base).toMatch(
      /\.daily-page__actions \{[^}]*flex-direction: column;/s,
    );
    expect(base).toMatch(
      /\.daily-page__numbers \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s,
    );
    // No fixed px font size may bypass the 16 / 20 / 24px root scale.
    expect(DAILY_CSS).not.toMatch(/font-size\s*:[^;]*\d+(?:\.\d+)?px/);
  });

  it('wraps long titles, dates, labels and stored numbers in both large tiers', () => {
    expectWrapContract(rules, '.daily-page__today');
    expectWrapContract(rules, '.daily-page__status');
    expectWrapContract(rules, '.daily-page__card');
    expectWrapContract(rules, '.daily-page__empty');
    for (const selector of [
      '.daily-page h1',
      '.daily-page__intro',
      '.daily-page__date',
      '.daily-page__game-label',
      '.daily-page__game',
      '.daily-page__status-title',
      '.daily-page__streak',
      '.daily-page__hint',
      '.daily-page__result',
      '.daily-page__number dt',
      '.daily-page__number dd',
      '.daily-page__fallback',
      '.daily-page__empty-title',
      '.daily-page__empty-text',
    ]) {
      expectWrapContract(rules, selector);
    }
    expect(declarationsFor(rules, '.daily-page')).toContain(
      'overflow-wrap: anywhere',
    );
  });

  it('reflows the number cards, report card and action buttons', () => {
    const numbers = declarationsFor(rules, '.daily-page__numbers');
    expect(numbers).toContain(
      'grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr))',
    );
    expect(numbers).toContain('min-width: 0');
    expect(numbers).toContain('max-width: 100%');

    const number = declarationsFor(rules, '.daily-page__number');
    expect(number).toContain('min-width: 0');
    expect(number).toContain('max-width: 100%');

    expect(declarationsFor(rules, '.daily-page__canvas')).toContain(
      'max-width: min(100%, 22.5rem)',
    );

    const actions = declarationsFor(rules, '.daily-page__actions');
    expect(actions).toContain('flex-wrap: wrap');
    expect(actions).toContain('align-items: stretch');
    expect(actions).toContain('min-width: 0');
    expect(actions).toContain('max-width: 100%');

    for (const selector of [
      '.daily-page__actions .button',
      '.daily-page__empty .button',
    ]) {
      const button = declarationsFor(rules, selector);
      expect(button).toContain('flex: 0 1 auto');
      expect(button).toContain('white-space: normal');
      expect(button).toContain('overflow-wrap: anywhere');
      expect(button).toContain('max-width: 100%');
    }
  });

  it('keeps every interactive action at a 44px-or-larger touch target', () => {
    for (const selector of [
      '.daily-page__actions .button',
      '.daily-page__empty .button',
    ]) {
      const minWidths = declarationValue(rules, selector, 'min-width')
        .map(pxValue)
        .filter((size): size is number => size !== null);
      const minHeights = declarationValue(rules, selector, 'min-height')
        .map(pxValue)
        .filter((size): size is number => size !== null);
      expect(minWidths.length, `${selector} needs a 44px minimum width`)
        .toBeGreaterThan(0);
      expect(minHeights.length, `${selector} needs a 44px minimum height`)
        .toBeGreaterThan(0);
      expect(minWidths.every((size) => size >= 44)).toBe(true);
      expect(minHeights.every((size) => size >= 44)).toBe(true);
    }

    const ctaHeights = declarationValue(rules, '.daily-page__cta', 'min-height')
      .map(pxValue)
      .filter((size): size is number => size !== null);
    expect(ctaHeights).toContain(48);
    expect(ctaHeights.every((size) => size >= 48)).toBe(true);
  });

  it('keeps the primary CTA 48px high despite the 44px action-group floor', () => {
    // The scoped action-group rule gives every `.daily-page__actions .button`
    // a 44px floor. The primary CTA must keep its larger 48px target after
    // that rule, so its scoped selector needs at least the same specificity
    // (three classes plus the html[data-text-scale] attribute) and appear
    // later in the sheet.
    const buttonRuleIndex = rules.findIndex((rule) =>
      selectorsOf(rule).some((selector) =>
        selector.endsWith(' .daily-page__actions .button'),
      ),
    );
    expect(buttonRuleIndex).toBeGreaterThan(-1);
    const ctaRuleIndexes = rules
      .map((rule, index) => ({ rule, index }))
      .filter(
        ({ rule }) =>
          declarationValue([rule], '.daily-page__cta', 'min-height').some(
            (value) => pxValue(value) === 48,
          ) &&
          selectorsOf(rule).some(
            (selector) =>
              selector.endsWith(' .daily-page__actions .daily-page__cta'),
          ),
      )
      .map(({ index }) => index);
    expect(ctaRuleIndexes.length).toBeGreaterThan(0);
    expect(ctaRuleIndexes.some((index) => index > buttonRuleIndex)).toBe(true);
    for (const index of ctaRuleIndexes) {
      const rule = rules[index];
      if (rule === undefined) continue;
      for (const selector of selectorsOf(rule)) {
        if (!selector.endsWith(' .daily-page__cta')) continue;
        const classCount = (selector.match(/\.[a-z][a-z0-9_-]*/g) ?? []).length;
        expect(
          classCount,
          `${selector} must outrank or tie the action-group button rule after it`,
        ).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('stacks actions and number cards to one column on narrow screens', () => {
    const narrow = '(max-width: 560px)';
    const scopedNarrow = rules.filter((rule) =>
      (rule.media ?? '').includes(narrow),
    );
    expect(scopedNarrow.length).toBeGreaterThan(0);

    const actions = declarationsFor(
      rules,
      '.daily-page__actions',
      narrow,
    );
    expect(actions).toContain('flex-direction: column');
    expect(actions).toContain('align-items: stretch');

    expect(
      declarationsFor(rules, '.daily-page__actions .button', narrow),
    ).toContain('width: 100%');
    expect(declarationsFor(rules, '.daily-page__numbers', narrow)).toContain(
      'grid-template-columns: minmax(0, 1fr)',
    );
    expect(declarationsFor(rules, '.daily-page__canvas', narrow)).toContain(
      'max-width: 100%',
    );
  });

  it('does not use nowrap, hidden overflow or fixed heights that could clip enlarged text', () => {
    for (const rule of rules) {
      expect(rule.declarations).not.toContain('white-space: nowrap');
      expect(rule.declarations).not.toContain('overflow: hidden');
      expect(rule.declarations).not.toContain('text-overflow');
      expect(rule.declarations).not.toMatch(/(?:^|[;\s])height\s*:/);
      expect(rule.declarations).not.toContain('position: absolute');
    }
  });

  it('targets class hooks that exist in the daily page markup for all three states', () => {
    const classes = new Set(
      [...adaptation.matchAll(/\.([a-z][a-z0-9_-]*)/g)].map(
        (match) => match[1] ?? '',
      ),
    );
    expect(classes.size).toBeGreaterThan(0);
    // `pageElement` derives the intro hook from the page class name.
    const derivedHooks = new Set(['daily-page__intro']);
    expect(DAILY_SOURCE).toContain('pageElement(');
    expect(DAILY_SOURCE).toContain("'daily-page'");
    for (const className of classes) {
      if (derivedHooks.has(className)) {
        continue;
      }
      expect(
        DAILY_SOURCE,
        `.${className} must come from the daily page markup`,
      ).toContain(className);
    }
    // The three rendered states keep their hooks so one scoped stylesheet
    // covers unplayed, played and invalid-date pages.
    for (const testId of [
      'daily-unplayed',
      'daily-played',
      'daily-invalid',
      'daily-numbers',
      'daily-start',
      'daily-challenge',
      'daily-home',
    ]) {
      expect(DAILY_SOURCE).toContain(testId);
    }
  });
});
