// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderAboutPage } from '../../src/app/about-page';
import {
  renderSettingsPage,
  type RenderedSettingsPage,
} from '../../src/app/settings-page';
import { AudioService } from '../../src/core/audio';
import { SettingsService } from '../../src/core/settings';
import { createBrowserStorage } from '../../src/core/storage';
import { TEXT_SCALE_ROOT_FONT_PX } from '../../src/share/settings';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');

function readSource(path: string): string {
  return readFileSync(join(REPO_ROOT, path), 'utf8');
}

const ABOUT_CSS = readSource('src/app/about-page.css');
const SETTINGS_CSS = readSource('src/app/settings-page.css');
const ABOUT_SOURCE = readSource('src/app/about-page.ts');
const SETTINGS_SOURCE = readSource('src/app/settings-page.ts');
const APP_CSS = readSource('src/styles/app.css');

interface CssRule {
  readonly selectors: readonly string[];
  readonly body: string;
}

interface CssDeclaration {
  readonly property: string;
  readonly value: string;
}

/**
 * Parse the innermost CSS rule blocks. Comments are stripped first so braces
 * mentioned in prose can never be mistaken for a rule, and `@media` preludes
 * are ignored because their inner rules are matched on their own.
 */
function parseRules(css: string): CssRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: CssRule[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(withoutComments)) !== null) {
    const prelude = (match[1] ?? '').trim().replace(/\s+/g, ' ');
    if (prelude.startsWith('@')) {
      continue;
    }
    const selectors = prelude
      .split(',')
      .map((selector) => selector.trim().replace(/\s+/g, ' '))
      .filter((selector) => selector.length > 0);
    rules.push({ selectors, body: match[2] ?? '' });
  }
  return rules;
}

function declarations(rule: CssRule): CssDeclaration[] {
  return rule.body
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const separator = part.indexOf(':');
      return {
        property: part.slice(0, separator).trim().toLowerCase(),
        value: part.slice(separator + 1).trim().replace(/\s+/g, ' '),
      };
    });
}

function selectorMatches(actual: string, expected: string): boolean {
  return actual === expected || actual.endsWith(` ${expected}`);
}

/** All rules (base or scoped) that target one exact selector suffix. */
function rulesFor(css: string, selector: string): CssRule[] {
  return parseRules(css).filter((rule) =>
    rule.selectors.some((actual) => selectorMatches(actual, selector)),
  );
}

/** Rules that live under `html[data-text-scale="large" | "xlarge"]`. */
function scopedRules(css: string): CssRule[] {
  return parseRules(css).filter((rule) =>
    rule.selectors.some(
      (selector) =>
        selector.startsWith('html[data-text-scale="large"]') ||
        selector.startsWith('html[data-text-scale="xlarge"]'),
    ),
  );
}

function hasScopedDeclaration(
  css: string,
  selector: string,
  property: string,
  value: RegExp,
): boolean {
  return scopedRules(css).some(
    (rule) =>
      rule.selectors.some((actual) => selectorMatches(actual, selector)) &&
      declarations(rule).some(
        (declaration) =>
          declaration.property === property && value.test(declaration.value),
      ),
  );
}

/** Numeric CSS pixel value of a `min-height` / `min-width` declaration. */
function pxValue(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
  return match === null ? null : Number(match[1] ?? NaN);
}

function touchTargetSize(css: string, selector: string): {
  minWidths: number[];
  minHeights: number[];
} {
  const minWidths: number[] = [];
  const minHeights: number[] = [];
  for (const rule of rulesFor(css, selector)) {
    for (const declaration of declarations(rule)) {
      if (declaration.property !== 'min-width' && declaration.property !== 'min-height') {
        continue;
      }
      const size = pxValue(declaration.value);
      if (size === null) {
        continue;
      }
      if (declaration.property === 'min-width') {
        minWidths.push(size);
      } else {
        minHeights.push(size);
      }
    }
  }
  return { minWidths, minHeights };
}

const renderedSettings: RenderedSettingsPage[] = [];

function renderPages(): { about: HTMLElement; settings: HTMLElement } {
  const about = renderAboutPage().element;
  const storage = createBrowserStorage();
  const settingsPage = renderSettingsPage({
    settings: new SettingsService(storage),
    audio: new AudioService(storage),
  });
  renderedSettings.push(settingsPage);
  document.body.append(about, settingsPage.element);
  return { about, settings: settingsPage.element };
}

afterEach(() => {
  for (const page of renderedSettings.splice(0)) {
    page.dispose();
    page.element.remove();
  }
  document.body.replaceChildren();
  window.localStorage.clear();
});

describe('text scale adaptation for about and settings', () => {
  it('scopes every large / xlarge adaptation rule to the two larger tiers', () => {
    for (const [name, css] of [
      ['about-page.css', ABOUT_CSS],
      ['settings-page.css', SETTINGS_CSS],
    ] as const) {
      const scoped = scopedRules(css);
      expect(scoped.length, `${name} needs large / xlarge rules`).toBeGreaterThan(0);
      for (const rule of scoped) {
        for (const selector of rule.selectors) {
          expect(
            selector,
            `${name}: ${selector} must stay scoped to large / xlarge`,
          ).toMatch(/^html\[data-text-scale="(?:large|xlarge)"\] /);
        }
      }
      for (const tier of ['large', 'xlarge'] as const) {
        expect(
          scoped.some((rule) =>
            rule.selectors.some((selector) =>
              selector.startsWith(`html[data-text-scale="${tier}"] `),
            ),
          ),
          `${name} must cover ${tier}`,
        ).toBe(true);
      }
      // The normal tier must never be targeted by an adaptation rule: its
      // layout, copy and visuals stay exactly as before.
      expect(css).not.toContain('data-text-scale="normal"');
    }
  });

  it('keeps the normal tier layout, copy hooks and 16px base text unchanged', () => {
    // The normal root size is the previous 16px body text, and body plus both
    // pages ask for 1rem instead of a fixed px size so every inherited label
    // follows the root text scale without changing the standard tier.
    expect(TEXT_SCALE_ROOT_FONT_PX.normal).toBe(16);
    expect(APP_CSS).toMatch(/body\s*\{[^}]*font-size:\s*1rem;/s);
    expect(ABOUT_CSS).toMatch(/\.about-page\s*\{[^}]*font-size:\s*1rem;/s);
    expect(SETTINGS_CSS).toMatch(/\.settings-page\s*\{[^}]*font-size:\s*1rem;/s);
    // No fixed px font size may bypass the 16 / 20 / 24px root scale.
    for (const css of [ABOUT_CSS, SETTINGS_CSS]) {
      expect(css).not.toMatch(/font-size\s*:[^;]*\d+(?:\.\d+)?px/);
    }

    // Base about layout rules survive: full-width grid, one 360px placeholder
    // card column and the narrow footer stack.
    expect(ABOUT_CSS).toMatch(/\.about-page\s*\{[^}]*width:\s*100%;/s);
    expect(ABOUT_CSS).toMatch(/\.about-page\s*\{[^}]*max-width:\s*1120px;/s);
    expect(ABOUT_CSS).toMatch(
      /\.about-page__next\s+\.game-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*360px\);/s,
    );
    expect(ABOUT_CSS).toMatch(/@media \(max-width: 560px\)/);

    // Base settings layout rules survive: 760px column, two confirmation
    // columns above 560px and one full-width column on narrow screens.
    expect(SETTINGS_CSS).toMatch(/\.settings-page\s*\{[^}]*max-width:\s*760px;/s);
    expect(SETTINGS_CSS).toMatch(
      /\.settings-card\s*>\s*\[data-testid="settings-reset-confirm"\]\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s,
    );
    expect(SETTINGS_CSS).toMatch(
      /@media \(max-width: 560px\)[\s\S]*\[data-testid="settings-reset-confirm"\]\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s,
    );
  });

  it('wraps long text and reflows cards, steps and lists in the about page large tiers', () => {
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.about-page', 'overflow-wrap', /^anywhere$/),
    ).toBe(true);
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.section-heading', 'flex-wrap', /^wrap$/),
    ).toBe(true);
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.section-heading > *', 'min-width', /^0$/),
    ).toBe(true);
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.steps li > *', 'min-width', /^0$/),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        ABOUT_CSS,
        '.feature-grid',
        'grid-template-columns',
        /^repeat\(auto-fit, minmax\(min\(100%, 18rem\), 1fr\)\)$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        ABOUT_CSS,
        '.about-page__next .game-grid',
        'grid-template-columns',
        /^minmax\(0, min\(100%, 26rem\)\)$/,
      ),
    ).toBe(true);
    // The numbered column stays fixed while the description column can shrink
    // and wrap instead of pushing the list past 320px.
    expect(
      hasScopedDeclaration(
        ABOUT_CSS,
        '.steps li',
        'grid-template-columns',
        /^34px minmax\(0, 1fr\)$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.feature-grid > *', 'min-width', /^0$/),
    ).toBe(true);
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.game-grid > *', 'min-width', /^0$/),
    ).toBe(true);
  });

  it('wraps labels and reflows controls and confirmation buttons in the settings page large tiers', () => {
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '.settings-page',
        'overflow-wrap',
        /^anywhere$/,
      ),
    ).toBe(true);
    for (const selector of [
      '.settings-switch__label',
      '.settings-choice__text',
    ]) {
      expect(
        hasScopedDeclaration(SETTINGS_CSS, selector, 'min-width', /^0$/),
        `${selector} must be allowed to shrink`,
      ).toBe(true);
      expect(
        hasScopedDeclaration(SETTINGS_CSS, selector, 'overflow-wrap', /^anywhere$/),
        `${selector} must wrap long text`,
      ).toBe(true);
    }
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '.settings-volume__row',
        'flex-wrap',
        /^wrap$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '.settings-volume__input',
        'flex',
        /^1 1 6rem$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '.settings-volume__value',
        'flex',
        /^none$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '.settings-volume__unit',
        'flex',
        /^none$/,
      ),
    ).toBe(true);
    // The confirmation panel stays within its card; the base narrow-screen
    // media rule still reflows the two buttons to one column at 320px.
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '[data-testid="settings-reset-confirm"]',
        'min-width',
        /^0$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '[data-testid="settings-reset-confirm"]',
        'max-width',
        /^100%$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '[data-testid="settings-reset-confirm"]',
        'grid-template-columns',
        /./,
      ),
      'the large tiers must not override the narrow single-column reflow',
    ).toBe(false);
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '[data-testid="settings-reset-confirm"] .button',
        'white-space',
        /^normal$/,
      ),
    ).toBe(true);
    expect(
      hasScopedDeclaration(
        SETTINGS_CSS,
        '[data-testid="settings-reset-confirm"] .button',
        'overflow-wrap',
        /^anywhere$/,
      ),
    ).toBe(true);
  });

  it('keeps every interactive target at 44px or more in the base and large tiers', () => {
    const targets: Array<[string, string]> = [
      [ABOUT_CSS, '.about-page__home'],
      [SETTINGS_CSS, '.settings-switch'],
      [SETTINGS_CSS, '.settings-choice'],
      [SETTINGS_CSS, '.settings-volume__input'],
      [SETTINGS_CSS, '.settings-card > [data-testid="settings-reset"]'],
      [SETTINGS_CSS, '[data-testid="settings-reset-confirm"] .button'],
      [SETTINGS_CSS, '.settings-page__home'],
      [ABOUT_CSS, '.section-note a'],
    ];
    for (const [css, selector] of targets) {
      const { minWidths, minHeights } = touchTargetSize(css, selector);
      expect(
        minHeights.some((size) => size >= 44),
        `${selector} needs a 44px minimum height`,
      ).toBe(true);
      expect(
        minHeights.every((size) => size >= 44),
        `${selector} must never drop below a 44px minimum height`,
      ).toBe(true);
      if (
        selector === '.about-page__home' ||
        selector === '.settings-page__home' ||
        selector === '.settings-card > [data-testid="settings-reset"]' ||
        selector === '[data-testid="settings-reset-confirm"] .button'
      ) {
        expect(
          minWidths.some((size) => size >= 44),
          `${selector} needs a 44px minimum width`,
        ).toBe(true);
        expect(
          minWidths.every((size) => size >= 44),
          `${selector} must never drop below a 44px minimum width`,
        ).toBe(true);
      }
    }
    // The scoped tier restates the touch target for each control so bigger
    // text cannot shrink a target.
    for (const selector of [
      '.settings-switch',
      '.settings-choice',
      '.settings-volume__input',
      '.settings-card > [data-testid="settings-reset"]',
      '[data-testid="settings-reset-confirm"] .button',
      '.settings-page__home',
    ]) {
      expect(
        hasScopedDeclaration(SETTINGS_CSS, selector, 'min-height', /^44px$/),
        `${selector} must keep its 44px target in large / xlarge`,
      ).toBe(true);
    }
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.about-page__home', 'min-width', /^44px$/),
    ).toBe(true);
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.about-page__home', 'min-height', /^44px$/),
    ).toBe(true);
    expect(
      hasScopedDeclaration(ABOUT_CSS, '.section-note a', 'min-height', /^44px$/),
    ).toBe(true);
  });

  it('targets rendered page hooks and leaves markup, controls and storage untouched', () => {
    const { about, settings } = renderPages();
    const hooks = [
      '.about-page',
      '.about-page .section-heading',
      '.about-page .feature-grid',
      '.about-page .about-page__next .game-grid',
      '.about-page .steps li',
      '.about-page .section-note a',
      '.about-page__home',
      '.settings-page',
      '.settings-switch',
      '.settings-switch__label',
      '.settings-choice',
      '.settings-choice__text',
      '.settings-volume__row',
      '.settings-volume__input',
      '.settings-volume__value',
      '.settings-volume__unit',
      '.settings-card > [data-testid="settings-reset"]',
      '[data-testid="settings-reset-confirm"]',
      '[data-testid="settings-reset-confirm"] .button',
      '.settings-page__home',
    ];
    for (const selector of hooks) {
      expect(
        document.querySelector(selector),
        `the CSS hook ${selector} must match rendered markup`,
      ).not.toBeNull();
    }

    // Adaptation is CSS-only: the pages keep their own markup, expose no
    // text-scale attribute themselves and do not add storage or network access.
    for (const element of [about, settings]) {
      expect(element.hasAttribute('data-text-scale')).toBe(false);
      expect(element.querySelector('[data-text-scale]')).toBeNull();
    }
    for (const [name, source] of [
      ['about-page.ts', ABOUT_SOURCE],
      ['settings-page.ts', SETTINGS_SOURCE],
    ] as const) {
      expect(source, `${name} must not read the root text scale directly`).not.toContain(
        'data-text-scale',
      );
      expect(source, `${name} must not read or write storage directly`).not.toMatch(
        /\b(?:localStorage|sessionStorage)\s*\.\s*(?:getItem|setItem|removeItem|clear|key)\b/,
      );
      expect(source, `${name} must not add network access`).not.toMatch(
        /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/,
      );
    }
    // No remote font, stylesheet import or image may ride along with the CSS.
    for (const [name, css] of [
      ['about-page.css', ABOUT_CSS],
      ['settings-page.css', SETTINGS_CSS],
    ] as const) {
      expect(css, `${name} must stay dependency-free`).not.toMatch(
        /@import\b|\burl\s*\(/,
      );
    }
  });
});
