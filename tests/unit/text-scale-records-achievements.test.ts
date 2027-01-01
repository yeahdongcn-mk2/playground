import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');

const ADAPTATION_MARKER =
  '/* ---------- large / xlarge text-scale adaptation (#2398) ---------- */';

const RECORDS_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'records-page.css'),
  'utf8',
);
const ACHIEVEMENTS_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'achievements-page.css'),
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
 * Minimal block parser for the flat page stylesheets: records every normal
 * rule with its declarations and the enclosing `@media` prelude (if any).
 * Nested at-rules other than `@media` do not exist in these files.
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
          selector: prelude,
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
  expect(markerIndex, `missing adaptation marker in CSS`).toBeGreaterThan(-1);
  return source.slice(markerIndex + ADAPTATION_MARKER.length);
}

function selectorHasClass(selector: string, className: string): boolean {
  const escaped = className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\.${escaped}(?![\\w-])`).test(selector);
}

/** Declarations of adaptation rules that target `className`, optionally in one media query. */
function adaptationDeclarations(
  rules: readonly CssRule[],
  className: string,
  mediaIncludes?: string,
): string {
  return rules
    .filter(
      (rule) =>
        (mediaIncludes === undefined ||
          (rule.media ?? '').includes(mediaIncludes)) &&
        rule.selector
          .split(',')
          .some((selector) => selectorHasClass(selector, className)),
    )
    .map((rule) => rule.declarations)
    .join('\n');
}

function expectWrapRule(declarations: string, label: string): void {
  expect(declarations, `${label} should allow long text to wrap`)
    .toContain('overflow-wrap: anywhere');
  expect(declarations, `${label} should allow its grid/flex child to shrink`)
    .toContain('min-width: 0');
  expect(declarations, `${label} should stay inside its container`)
    .toContain('max-width: 100%');
}

describe('records page large/xlarge text-scale adaptation', () => {
  const adaptation = adaptationSource(RECORDS_CSS);
  const rules = parseCss(adaptation);
  const base = RECORDS_CSS.slice(0, RECORDS_CSS.indexOf(ADAPTATION_MARKER));

  it('scopes every adaptation rule to the large and xlarge tiers only', () => {
    expect(rules.length).toBeGreaterThan(0);
    expect(adaptation).toContain('html[data-text-scale="large"]');
    expect(adaptation).toContain('html[data-text-scale="xlarge"]');
    expect(adaptation).not.toContain('data-text-scale="normal"');
    expect(base).not.toContain('data-text-scale');

    for (const rule of rules) {
      const selectors = rule.selector.split(',').map((part) => part.trim());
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

  it('keeps the normal-tier base layout signatures intact', () => {
    expect(base).toContain('font-size: clamp(1.7rem, 6vw, 2.6rem)');
    expect(base).toContain(
      'grid-template-columns: repeat(4, minmax(0, 1fr));',
    );
    expect(base).toMatch(
      /\.records-page__actions \.button \{[^}]*min-height: 44px/s,
    );
    expect(base).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('wraps long titles, numbers and dates without clipping', () => {
    expect(adaptationDeclarations(rules, 'records-page__title').length)
      .toBeGreaterThan(0);
    for (const className of [
      'records-page__title',
      'records-page__intro',
      'records-page__time',
      'records-page__unavailable',
      'records-page__best-title',
      'records-page__best-game-title',
      'records-page__best-tier',
      'records-page__best-value',
      'records-page__export-reason',
      'records-page__export-status',
      'records-page__export-alert',
      'records-page__import-reason',
      'records-page__import-status',
      'records-page__import-alert',
    ]) {
      expectWrapRule(
        adaptationDeclarations(rules, className),
        `.${className}`,
      );
    }

    const resultAndOpen = adaptationDeclarations(rules, 'records-page__result');
    expect(resultAndOpen).toContain('white-space: normal');
    expect(resultAndOpen).toContain('overflow-wrap: anywhere');
    expect(resultAndOpen).toContain('flex: 0 1 auto');
    const open = adaptationDeclarations(rules, 'records-page__open');
    expect(open).toContain('white-space: normal');
    expect(open).toContain('overflow-wrap: anywhere');
  });

  it('reflows numbers, entries and the narrow best-scores board', () => {
    const numbers = adaptationDeclarations(rules, 'records-page__numbers');
    expect(numbers).toContain('align-items: flex-start');
    const number = adaptationDeclarations(rules, 'records-page__number');
    expect(number).toContain('flex: 1 1 100%');
    expect(number).toContain('min-width: 0');

    const entry = adaptationDeclarations(rules, 'records-page__entry');
    expect(entry).toContain('min-height: 44px');
    const entryMain = adaptationDeclarations(
      rules,
      'records-page__entry-main',
    );
    expect(entryMain).toContain('align-items: flex-start');

    const narrowBestList = adaptationDeclarations(
      rules,
      'records-page__best-list',
      '(max-width: 560px)',
    );
    expect(narrowBestList).toContain(
      'grid-template-columns: repeat(2, minmax(0, 1fr))',
    );
    expect(narrowBestList).toContain('gap: 6px');
    const narrowBestRow = adaptationDeclarations(
      rules,
      'records-page__best-row',
      '(max-width: 560px)',
    );
    expect(narrowBestRow).toContain('flex-direction: column');
    expect(narrowBestRow).toContain('align-items: flex-start');
    const narrowBestValue = adaptationDeclarations(
      rules,
      'records-page__best-value',
      '(max-width: 560px)',
    );
    expect(narrowBestValue).toContain('width: 100%');
  });

  it('keeps buttons, rows and the inline home link at least 44px tall', () => {
    const actions = adaptationDeclarations(
      rules,
      'records-page__actions',
    );
    expect(actions).toContain('min-height: 44px');
    expect(actions).toContain('min-width: 44px');
    expect(actions).toContain('white-space: normal');
    const saveImportActions = adaptationDeclarations(
      rules,
      'save-import-actions',
    );
    expect(saveImportActions).toContain('min-height: 44px');
    expect(saveImportActions).toContain('min-width: 44px');

    const homeInline = adaptationDeclarations(
      rules,
      'records-page__home-inline',
    );
    expect(homeInline).toContain('display: inline-flex');
    expect(homeInline).toContain('min-height: 44px');
    expect(homeInline).toContain('min-width: 44px');
    expect(homeInline).toContain('align-items: center');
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
});

describe('achievements page large/xlarge text-scale adaptation', () => {
  const adaptation = adaptationSource(ACHIEVEMENTS_CSS);
  const rules = parseCss(adaptation);
  const base = ACHIEVEMENTS_CSS.slice(
    0,
    ACHIEVEMENTS_CSS.indexOf(ADAPTATION_MARKER),
  );

  it('scopes every adaptation rule to the large and xlarge tiers only', () => {
    expect(rules.length).toBeGreaterThan(0);
    expect(adaptation).toContain('html[data-text-scale="large"]');
    expect(adaptation).toContain('html[data-text-scale="xlarge"]');
    expect(adaptation).not.toContain('data-text-scale="normal"');
    expect(base).not.toContain('data-text-scale');

    for (const rule of rules) {
      const selectors = rule.selector.split(',').map((part) => part.trim());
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

  it('keeps the normal-tier base layout signatures and 44px touch target intact', () => {
    expect(base).toContain(
      'grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));',
    );
    expect(base).toMatch(
      /\.achievements-page__home \{[^}]*min-height: 44px/s,
    );
    expect(base).toMatch(/@media \(max-width: 560px\)/);
    expect(base).toContain('grid-template-columns: minmax(0, 1fr) auto');
  });

  it('wraps long headings, badge text and the next-badge callout', () => {
    for (const className of [
      'achievements-page__summary',
      'achievements-page__intro',
      'achievements-page__next-kicker',
      'achievements-page__next-title',
      'achievements-page__next-complete',
      'achievements-page__next-condition',
      'achievements-page__next-remaining',
      'achievements-page__group-title',
      'achievements-page__badge-title',
      'achievements-page__badge-condition',
      'achievements-page__badge-progress',
    ]) {
      expectWrapRule(
        adaptationDeclarations(rules, className),
        `.${className}`,
      );
    }

    const next = adaptationDeclarations(rules, 'achievements-page__next');
    expect(next).toContain('overflow-wrap: anywhere');
    expect(next).toContain('min-width: 0');
  });

  it('reflows badge cards and the badge grid for both viewports', () => {
    const badge = adaptationDeclarations(rules, 'achievements-page__badge');
    expect(badge).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(badge).toContain('align-items: start');

    const state = adaptationDeclarations(
      rules,
      'achievements-page__badge-state',
    );
    expect(state).toContain('justify-self: start');
    expect(state).toContain('white-space: normal');
    expect(state).toContain('overflow-wrap: anywhere');

    const badges = adaptationDeclarations(rules, 'achievements-page__badges');
    expect(badges).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(badges).toContain('gap: 10px');
    const wideBadges = adaptationDeclarations(
      rules,
      'achievements-page__badges',
      '(min-width: 561px)',
    );
    expect(wideBadges).toContain(
      'grid-template-columns: repeat(2, minmax(0, 1fr))',
    );

    const footer = adaptationDeclarations(rules, 'achievements-page__footer');
    expect(footer).toContain('min-width: 0');
    expect(footer).toContain('max-width: 100%');
  });

  it('keeps the home action at least 44px tall at both enlarged tiers', () => {
    const home = adaptationDeclarations(rules, 'achievements-page__home');
    expect(home).toContain('min-height: 44px');
    expect(home).toContain('min-width: 44px');
    expect(home).toContain('white-space: normal');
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
});
