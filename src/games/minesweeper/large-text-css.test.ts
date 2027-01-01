import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  declarationsAt,
  normalizeSelector,
  parseCssRules,
  type CssRule,
  type MediaContext,
} from '../duel-view-css-helpers';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

type StylesheetKey = 'minesweeper' | 'room' | 'board' | 'app';

const STYLESHEETS: Record<StylesheetKey, string> = {
  minesweeper: 'src/games/minesweeper/minesweeper.css',
  room: 'src/games/minesweeper/online/client/room-view.css',
  board: 'src/games/minesweeper/online/client/board.css',
  app: 'src/styles/app.css',
};

function loadRules(relativePath: string): CssRule[] {
  const css = readFileSync(join(ROOT, relativePath), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
  return parseCssRules(css);
}

const RULES: Record<StylesheetKey, CssRule[]> = {
  minesweeper: loadRules(STYLESHEETS.minesweeper),
  room: loadRules(STYLESHEETS.room),
  board: loadRules(STYLESHEETS.board),
  app: loadRules(STYLESHEETS.app),
};

const TIERS = ['large', 'xlarge'] as const;
type Tier = (typeof TIERS)[number];

/** 320x640 desktop-style pointer context: the narrow shell the issue targets. */
const PHONE_320: MediaContext = {
  width: 320,
  height: 640,
  hover: 'hover',
  pointer: 'fine',
};

/** Wide desktop context used to resolve rules that narrow media queries avoid. */
const DESKTOP: MediaContext = {
  width: 1440,
  height: 1000,
  hover: 'hover',
  pointer: 'fine',
};

function scopedSelector(tier: Tier, selector: string): string {
  return `html[data-text-scale="${tier}"] ${selector}`;
}

function scopedDeclarations(
  key: StylesheetKey,
  tier: Tier,
  selector: string,
  context: MediaContext = PHONE_320,
): Map<string, string> {
  return declarationsAt(scopedSelector(tier, selector), context, RULES[key]);
}

function compact(value: string): string {
  return value.replace(/\s+/g, '');
}

interface RuleExpectation {
  readonly file: StylesheetKey;
  readonly selector: string;
  readonly declarations: Readonly<Record<string, string | RegExp>>;
}

function expectDeclarations(
  key: StylesheetKey,
  tier: Tier,
  expectation: RuleExpectation,
): void {
  const declarations = scopedDeclarations(key, tier, expectation.selector);
  expect(
    declarations.size,
    `${STYLESHEETS[key]} is missing the ${tier} rule for ${expectation.selector}`,
  ).toBeGreaterThan(0);
  for (const [property, expected] of Object.entries(
    expectation.declarations,
  )) {
    const actual = declarations.get(property);
    const label = `${STYLESHEETS[key]} ${tier} ${expectation.selector} ${property}`;
    if (expected instanceof RegExp) {
      expect(actual, label).toMatch(expected);
    } else {
      expect(actual, label).toBe(expected);
    }
  }
}

const FLEXIBLE_GRID =
  /^repeat\(auto-fit, minmax\(min\(100%, \d+(?:\.\d+)?rem\), 1fr\)\)$/;

const LARGE_TEXT_RULES: readonly RuleExpectation[] = [
  {
    file: 'minesweeper',
    selector: '.minesweeper-game',
    declarations: { 'min-width': '0' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-layout',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-main',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-panel',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-stage',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-hud',
    declarations: {
      'flex-wrap': 'wrap',
      'min-width': '0',
      'max-width': '100%',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-stat',
    declarations: {
      flex: '1 1 0',
      'min-width': '0',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-stat dt',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-stat dd',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-summary',
    declarations: {
      'flex-wrap': 'wrap',
      gap: '2px 10px',
      'min-width': '0',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-summary strong',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-hint',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-touch-hint',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-board-size-warning',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-error',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-scores-empty',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-presets',
    declarations: {
      'grid-template-columns': FLEXIBLE_GRID,
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-preset',
    declarations: {
      height: 'auto',
      'min-height': '44px',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-custom-fields',
    declarations: {
      'grid-template-columns': FLEXIBLE_GRID,
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-custom-submit',
    declarations: {
      height: 'auto',
      'min-height': '44px',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-field',
    declarations: { 'min-width': '0' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-field label',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-field input',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'min-height': '44px',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-scores',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-score',
    declarations: {
      'flex-wrap': 'wrap',
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-score dd',
    declarations: { 'max-width': '100%' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-overlay:not([hidden])',
    declarations: {
      position: 'fixed',
      inset: '0',
      'z-index': '40',
      display: 'flex',
      'flex-direction': 'column',
      'align-items': 'center',
      padding: '12px',
      'overflow-x': 'hidden',
      'overflow-y': 'auto',
      'overscroll-behavior': 'contain',
      'border-radius': '0',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-overlay-card',
    declarations: {
      'min-width': '0',
      'max-width': /^min\(100%, 320px\)$/,
      'margin-block': 'auto',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-resume-card',
    declarations: { 'max-width': /^min\(100%, 300px\)$/ },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-overlay-card h2',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-overlay-body',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'minesweeper',
    selector: '.minesweeper-overlay-actions',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'minesweeper',
    selector:
      '.minesweeper-game .minesweeper-stage:has(> .minesweeper-overlay:not([hidden]))',
    declarations: { 'z-index': '30' },
  },
  {
    file: 'room',
    selector: '.online-room',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__card',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__series',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__banner',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__error',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__card h2',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__card h3',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__hint',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__series-round',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__series-status',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__reason',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__action-error',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__form-error',
    declarations: { 'max-width': '100%', 'overflow-wrap': 'anywhere' },
  },
  {
    file: 'room',
    selector: '.online-room__identity',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'room',
    selector: '.online-room__form',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'room',
    selector: '.online-room__forms',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'room',
    selector: '.online-room__share',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'room',
    selector: '.online-room__custom-fields',
    declarations: {
      'grid-template-columns': FLEXIBLE_GRID,
    },
  },
  {
    file: 'room',
    selector: '.online-room__custom-field',
    declarations: { 'min-width': '0' },
  },
  {
    file: 'room',
    selector: '.online-room input',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'min-height': '44px',
    },
  },
  {
    file: 'room',
    selector: '.online-room select',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'min-height': '44px',
    },
  },
  {
    file: 'room',
    selector: '.online-room__actions',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'room',
    selector: '.online-room__player',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__player-name',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
      'white-space': 'normal',
    },
  },
  {
    file: 'room',
    selector: '.online-room__player-tags',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__tag',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
      'white-space': 'normal',
    },
  },
  {
    file: 'room',
    selector: '.online-room__series-head',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
      'white-space': 'normal',
    },
  },
  {
    file: 'room',
    selector: '.online-room__series-score',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
      'white-space': 'normal',
    },
  },
  {
    file: 'room',
    selector: '.online-room__countdown',
    declarations: {
      'flex-wrap': 'wrap',
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__hud',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'room',
    selector: '.online-room__stats',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'room',
    selector: '.online-room__stat',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__stats div',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__stat span',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__stat strong',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__stats dt',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__stats dd',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'room',
    selector: '.online-room__board',
    declarations: { 'min-width': '0', 'max-width': '100%' },
  },
  {
    file: 'board',
    selector: '.online-board__toolbar',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'board',
    selector: '.online-board__hint',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'overflow-wrap': 'anywhere',
    },
  },
  {
    file: 'board',
    selector: '.online-board__flag-mode',
    declarations: {
      'min-width': '0',
      'max-width': '100%',
      'min-height': '44px',
      height: 'auto',
      'white-space': 'normal',
      'overflow-wrap': 'anywhere',
    },
  },
];

const KEY_CONTROLS: ReadonlyArray<readonly [StylesheetKey, string]> = [
  ['minesweeper', '.minesweeper-game .button'],
  ['minesweeper', '.minesweeper-preset'],
  ['minesweeper', '.minesweeper-custom-submit'],
  ['minesweeper', '.minesweeper-field input'],
  ['minesweeper', '.minesweeper-overlay-actions .button'],
  ['minesweeper', '.minesweeper-resume-actions .button'],
  ['minesweeper', '.minesweeper-touch-actions .button'],
  ['room', '.online-room .button'],
  ['room', '.online-room__actions .button'],
  ['room', '.online-room input'],
  ['room', '.online-room select'],
  ['board', '.online-board__flag-mode'],
];

describe('Minesweeper large-text CSS contract', () => {
  it('keeps the normal root at 16px and only scales the large/xlarge tiers', () => {
    const rootFontSize = (tier: string): string | undefined =>
      declarationsAt(
        `html[data-text-scale="${tier}"]`,
        PHONE_320,
        RULES.app,
      ).get('font-size');
    expect(rootFontSize('normal')).toBe('16px');
    expect(rootFontSize('large')).toBe('20px');
    expect(rootFontSize('xlarge')).toBe('24px');
  });

  it('keeps the existing normal 16px layout rules untouched', () => {
    const minesweeper = (selector: string, context: MediaContext) =>
      declarationsAt(selector, context, RULES.minesweeper);
    const room = (selector: string, context: MediaContext) =>
      declarationsAt(selector, context, RULES.room);
    const board = (selector: string, context: MediaContext) =>
      declarationsAt(selector, context, RULES.board);

    expect(
      minesweeper('.minesweeper-presets', DESKTOP).get('grid-template-columns'),
    ).toBe('repeat(3, minmax(0, 1fr))');
    expect(
      minesweeper('.minesweeper-custom-fields', DESKTOP).get(
        'grid-template-columns',
      ),
    ).toBe('repeat(3, minmax(0, 1fr))');
    expect(minesweeper('.minesweeper-stat', DESKTOP).get('min-width')).toBe(
      '78px',
    );
    expect(minesweeper('.minesweeper-field input', DESKTOP).get('min-height')).toBe(
      '38px',
    );
    expect(minesweeper('.minesweeper-overlay-card', DESKTOP).get('max-width')).toBe(
      '320px',
    );
    expect(minesweeper('.minesweeper-resume-card', DESKTOP).get('max-width')).toBe(
      '300px',
    );
    const baseOverlay = minesweeper('.minesweeper-overlay', DESKTOP);
    expect(baseOverlay.get('position')).toBe('absolute');
    expect(baseOverlay.get('overflow-y')).toBeUndefined();
    expect(baseOverlay.get('padding')).toBe('16px');

    expect(
      room('.online-room__custom-fields', DESKTOP).get('grid-template-columns'),
    ).toBe('repeat(3, minmax(0, 1fr))');
    expect(
      room('.online-room__actions .button', DESKTOP).get('min-height'),
    ).toBe('40px');
    expect(board('.online-board__flag-mode', DESKTOP).get('min-height')).toBe(
      '36px',
    );
  });

  for (const tier of TIERS) {
    it(`applies the wrapping, reflow, scroll and stacking contract at ${tier}`, () => {
      for (const expectation of LARGE_TEXT_RULES) {
        expectDeclarations(expectation.file, tier, expectation);
      }
    });

    it(`keeps every key control at least 44px tall at ${tier}`, () => {
      for (const [file, selector] of KEY_CONTROLS) {
        const minHeight = scopedDeclarations(file, tier, selector).get(
          'min-height',
        );
        expect(
          minHeight,
          `${STYLESHEETS[file]} ${tier} ${selector} min-height`,
        ).toMatch(/^\d+(?:\.\d+)?px$/);
        expect(
          Number.parseFloat(minHeight ?? ''),
          `${STYLESHEETS[file]} ${tier} ${selector} hit target`,
        ).toBeGreaterThanOrEqual(44);
      }
    });
  }

  it('asserts every scoped large-text rule in the contract table', () => {
    const asserted = new Set<string>();
    for (const expectation of LARGE_TEXT_RULES) {
      asserted.add(normalizeSelector(expectation.selector));
    }
    for (const [, selector] of KEY_CONTROLS) {
      asserted.add(normalizeSelector(selector));
    }
    for (const key of ['minesweeper', 'room', 'board'] as const) {
      const unasserted = new Set<string>();
      for (const rule of RULES[key]) {
        for (const selector of rule.selectors) {
          const match = /^html\[data-text-scale="(?:large|xlarge)"\]\s+(.+)$/.exec(
            selector,
          );
          if (match === null) {
            continue;
          }
          const base = normalizeSelector(match[1] ?? '');
          if (!asserted.has(base)) {
            unasserted.add(base);
          }
        }
      }
      expect(
        [...unasserted].sort(),
        `${STYLESHEETS[key]} has scoped selectors missing from LARGE_TEXT_RULES / KEY_CONTROLS`,
      ).toEqual([]);
    }
  });

  it('scopes every Minesweeper large-text selector to large/xlarge with both tiers in sync', () => {
    for (const key of ['minesweeper', 'room', 'board'] as const) {
      const selectorsByTier: Record<Tier, Set<string>> = {
        large: new Set(),
        xlarge: new Set(),
      };
      for (const rule of RULES[key]) {
        for (const selector of rule.selectors) {
          if (!selector.includes('data-text-scale')) {
            continue;
          }
          const match =
            /^html\[data-text-scale="(large|xlarge)"\] (.+)$/.exec(selector);
          expect(
            match,
            `${STYLESHEETS[key]} scoped selector must start with a large/xlarge root attribute: ${selector}`,
          ).not.toBeNull();
          expect(rule.media, `${selector} must apply at every viewport`).toBeNull();
          const tier = match?.[1] as Tier;
          const baseSelector = normalizeSelector(match?.[2] ?? '');
          selectorsByTier[tier].add(baseSelector);
        }
      }
      expect(
        selectorsByTier.large.size,
        `${STYLESHEETS[key]} has no large-text rules`,
      ).toBeGreaterThan(0);
      expect(
        [...selectorsByTier.xlarge].sort(),
        `${STYLESHEETS[key]} large and xlarge selectors drifted apart`,
      ).toEqual([...selectorsByTier.large].sort());
      expect(
        [...selectorsByTier.large, ...selectorsByTier.xlarge].some((selector) =>
          selector.includes('data-text-scale'),
        ),
      ).toBe(false);
    }
  });

  it('keeps every Minesweeper font size root-relative with no px clamp', () => {
    for (const key of ['minesweeper', 'room', 'board'] as const) {
      for (const rule of RULES[key]) {
        for (const [property, value] of rule.declarations) {
          if (property !== 'font-size') {
            continue;
          }
          expect(
            /\d(?:\.\d+)?px\b/.test(value),
            `${STYLESHEETS[key]} font-size must not use px: ${value}`,
          ).toBe(false);
          if (value.includes('clamp(')) {
            expect(
              value,
              `${STYLESHEETS[key]} clamp() font-size must use a scalable unit: ${value}`,
            ).toContain('rem');
            expect(
              /\d(?:\.\d+)?px\b/.test(value),
              `${STYLESHEETS[key]} clamp() font-size must not mix px: ${value}`,
            ).toBe(false);
          }
        }
      }
    }

    const cellClamp =
      'clamp(max(0.4rem,calc(0.72rem*9/var(--cols))),calc(3.1vmin*9/var(--cols)),1.2rem)';
    expect(
      compact(
        declarationsAt('.minesweeper-cell', PHONE_320, RULES.minesweeper).get(
          'font-size',
        ) ?? '',
      ),
    ).toBe(cellClamp);
    expect(
      compact(
        declarationsAt(
          '.online-board__cell',
          PHONE_320,
          RULES.board,
        ).get('font-size') ?? '',
      ),
    ).toBe(cellClamp);
    expect(
      compact(
        declarationsAt(
          '.online-room__series-score',
          PHONE_320,
          RULES.room,
        ).get('font-size') ?? '',
      ),
    ).toBe('clamp(1.5rem,4vw,2rem)');
    expect(
      compact(
        declarationsAt(
          '.online-room__card h2',
          PHONE_320,
          RULES.room,
        ).get('font-size') ?? '',
      ),
    ).toBe('clamp(1.35rem,2.6vw,1.9rem)');
  });
});
