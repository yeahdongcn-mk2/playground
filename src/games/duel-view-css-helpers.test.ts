import { describe, expect, it } from 'vitest';
import {
  attributeMatches,
  compoundMatches,
  declarationsAt,
  effectiveDisplay,
  mediaMatches,
  normalizeQuery,
  normalizeSelector,
  parseAttributeSelector,
  parseCompoundSelector,
  parseCssRules,
  parseDeclarations,
  selectorMatchesElement,
} from './duel-view-css-helpers';
import type {
  CssRule,
  MediaContext,
  TestElement,
} from './duel-view-css-helpers';

const DESKTOP: MediaContext = {
  width: 1440,
  height: 1000,
  hover: 'hover',
  pointer: 'fine',
};

const PHONE: MediaContext = {
  width: 320,
  height: 640,
  hover: 'hover',
  pointer: 'fine',
};

const COARSE: MediaContext = {
  width: 412,
  height: 915,
  hover: 'none',
  pointer: 'coarse',
};

function parsedCompound(source: string) {
  const compound = parseCompoundSelector(source);
  if (compound === null) {
    throw new Error(`Expected ${source} to parse`);
  }
  return compound;
}

describe('duel-view-css helpers', () => {
  it('normalizes selector and media query whitespace', () => {
    expect(normalizeSelector('  .panel   .title  ')).toBe('.panel .title');
    expect(normalizeQuery(' (max-width:\n  600px) ')).toBe(
      '(max-width: 600px)',
    );
  });

  it('parses declarations, skipping blanks and malformed entries', () => {
    expect(
      parseDeclarations(
        ' Color : Red ; display: grid; ; malformed; : orphan; background: linear-gradient(red, blue); ',
      ),
    ).toEqual([
      ['color', 'Red'],
      ['display', 'grid'],
      ['background', 'linear-gradient(red, blue)'],
    ]);
  });

  it('flattens nested media blocks and comma-grouped selectors', () => {
    const css = `
      .panel, .card { color: red; }
      @media (max-width: 600px) {
        .panel { display: block; }
        @media (hover: hover) and (pointer: fine) {
          .card { display: none; }
        }
      }
      @keyframes pulse {
        from { opacity: 0; }
        to { opacity: 1; }
      }
    `;
    const rules = parseCssRules(css);
    expect(rules).toHaveLength(3);
    expect(rules[0]).toEqual({
      media: null,
      selectors: ['.panel', '.card'],
      declarations: [['color', 'red']],
    });
    expect(rules[1]).toEqual({
      media: '(max-width: 600px)',
      selectors: ['.panel'],
      declarations: [['display', 'block']],
    });
    expect(rules[2]).toEqual({
      media: '(max-width: 600px) and (hover: hover) and (pointer: fine)',
      selectors: ['.card'],
      declarations: [['display', 'none']],
    });
  });

  it('intersects comma-grouped media queries when nesting', () => {
    const rules = parseCssRules(`
      @media (max-width: 700px), (hover: none) {
        @media (min-width: 400px) {
          .panel { display: block; }
        }
      }
    `);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.media).toBe(
      '(max-width: 700px) and (min-width: 400px), (hover: none) and (min-width: 400px)',
    );
  });

  it('evaluates width, height, hover and pointer media conditions', () => {
    expect(mediaMatches('screen and (max-width: 560px)', PHONE)).toBe(true);
    expect(mediaMatches('(min-width: 560px)', PHONE)).toBe(false);
    expect(mediaMatches('(max-width: 320px)', PHONE)).toBe(true);
    expect(mediaMatches('(min-width: 320px)', PHONE)).toBe(true);
    expect(mediaMatches('(max-width: 320.5px)', PHONE)).toBe(true);
    expect(mediaMatches('(max-height: 639px)', PHONE)).toBe(false);
    expect(mediaMatches('(min-height: 640px)', PHONE)).toBe(true);
    expect(mediaMatches('(hover: none) and (pointer: coarse)', PHONE)).toBe(
      false,
    );
    expect(mediaMatches('(hover: none) and (pointer: coarse)', COARSE)).toBe(
      true,
    );
    expect(mediaMatches('(hover: hover) and (pointer: fine)', DESKTOP)).toBe(
      true,
    );
    expect(mediaMatches('(hover: none)', COARSE)).toBe(true);
    expect(mediaMatches('(pointer: coarse)', DESKTOP)).toBe(false);
    expect(
      mediaMatches('(max-width: 400px), (min-width: 1000px)', DESKTOP),
    ).toBe(true);
    expect(
      mediaMatches('(max-width: 400px), (min-width: 2000px)', DESKTOP),
    ).toBe(false);
    expect(mediaMatches('print', DESKTOP)).toBe(false);
    expect(mediaMatches('all', DESKTOP)).toBe(true);
    expect(mediaMatches('screen', DESKTOP)).toBe(true);
    expect(mediaMatches('(orientation: landscape)', DESKTOP)).toBe(false);
  });

  it('parses attribute selectors with and without a value', () => {
    expect(parseAttributeSelector('[hidden]')).toEqual(['hidden', null]);
    expect(parseAttributeSelector('[data-testid="panel"]')).toEqual([
      'data-testid',
      'panel',
    ]);
    expect(parseAttributeSelector('[data-empty=""]')).toEqual([
      'data-empty',
      '',
    ]);
    expect(parseAttributeSelector('[disabled=disabled]')).toBeNull();
    expect(parseAttributeSelector('[hidden')).toBeNull();
    expect(parseAttributeSelector('.panel')).toBeNull();
  });

  it('parses compound selectors with classes, attributes and :not()', () => {
    expect(
      parseCompoundSelector('.panel.is-open[data-state="open"]:not([hidden])'),
    ).toEqual({
      classes: ['panel', 'is-open'],
      attributes: [['data-state', 'open']],
      excludedAttributes: [['hidden', null]],
    });
    expect(parseCompoundSelector('#panel')).toBeNull();
    expect(parseCompoundSelector('.panel:')).toBeNull();
    expect(parseCompoundSelector('.panel:not([hidden)')).toBeNull();
    expect(parseCompoundSelector('[data-state')).toBeNull();
  });

  it('matches attributes by presence and by exact value', () => {
    const element: TestElement = {
      classes: ['panel'],
      attributes: { 'data-state': 'open', hidden: true },
      ancestors: [],
    };
    expect(attributeMatches(element, ['data-state', 'open'])).toBe(true);
    expect(attributeMatches(element, ['data-state', 'closed'])).toBe(false);
    expect(attributeMatches(element, ['data-state', null])).toBe(true);
    expect(attributeMatches(element, ['hidden', null])).toBe(true);
    expect(attributeMatches(element, ['data-missing', null])).toBe(false);
    expect(attributeMatches(element, ['data-missing', 'open'])).toBe(false);
  });

  it('matches compound selectors and excludes :not() attributes', () => {
    const open: TestElement = {
      classes: ['panel', 'is-open'],
      attributes: { 'data-state': 'open' },
      ancestors: [],
    };
    const compound = parsedCompound(
      '.panel[data-state="open"]:not([hidden])',
    );
    expect(compoundMatches(open, compound)).toBe(true);
    expect(
      compoundMatches(
        { ...open, attributes: { ...open.attributes, hidden: true } },
        compound,
      ),
    ).toBe(false);
    expect(
      compoundMatches({ ...open, classes: ['panel'] }, compound),
    ).toBe(true);
    expect(
      compoundMatches(
        { ...open, classes: ['panel', 'is-open'], attributes: {} },
        compound,
      ),
    ).toBe(false);
    expect(
      compoundMatches(
        {
          ...open,
          attributes: { 'data-state': 'closed' },
        },
        compound,
      ),
    ).toBe(false);
  });

  it('matches classes and attributes with specificity counts', () => {
    const element: TestElement = {
      classes: ['card', 'is-open'],
      attributes: { 'data-state': 'open' },
      ancestors: [],
    };
    expect(selectorMatchesElement('.card', element)).toBe(1);
    expect(selectorMatchesElement('.card.is-open', element)).toBe(2);
    expect(selectorMatchesElement('.card[data-state="open"]', element)).toBe(2);
    expect(selectorMatchesElement('.card:not([hidden])', element)).toBe(2);
    expect(selectorMatchesElement('.card.missing', element)).toBeNull();
    expect(selectorMatchesElement('.card[data-state="closed"]', element)).toBeNull();
    expect(selectorMatchesElement('#card', element)).toBeNull();
    expect(selectorMatchesElement('', element)).toBeNull();
  });

  it('matches descendant combinators and sums specificity across compounds', () => {
    const root: TestElement = {
      classes: ['banner'],
      attributes: { 'data-role': 'header' },
      ancestors: [],
    };
    const panel: TestElement = {
      classes: ['panel'],
      attributes: { 'data-testid': 'panel' },
      ancestors: [root],
    };
    const card: TestElement = {
      classes: ['card', 'is-open'],
      attributes: { 'data-state': 'open' },
      ancestors: [panel],
    };
    expect(selectorMatchesElement('.panel .card', card)).toBe(2);
    expect(selectorMatchesElement('.banner .panel .card', card)).toBe(3);
    expect(selectorMatchesElement('.banner .card', card)).toBe(2);
    expect(
      selectorMatchesElement('.banner .card[data-state="open"]', card),
    ).toBe(3);
    expect(selectorMatchesElement('.card .panel', card)).toBeNull();
    expect(selectorMatchesElement('.banner .missing .card', card)).toBeNull();
    expect(selectorMatchesElement('.banner > .card', card)).toBeNull();
  });

  it('applies declarations by media context and later source order', () => {
    const rules = parseCssRules(`
      .panel { display: block; min-width: 10px; }
      .panel { min-width: 0; color: red; display: flex; display: grid; }
      @media (max-width: 560px) {
        .panel { min-width: 20px; }
      }
      .other { color: blue; }
    `);
    const desktop = declarationsAt('.panel', DESKTOP, rules);
    expect(desktop.get('display')).toBe('grid');
    expect(desktop.get('min-width')).toBe('0');
    expect(desktop.get('color')).toBe('red');
    expect(desktop.has('background')).toBe(false);

    const phone = declarationsAt('  .panel  ', PHONE, rules);
    expect(phone.get('display')).toBe('grid');
    expect(phone.get('min-width')).toBe('20px');

    expect(declarationsAt('.missing', DESKTOP, rules).size).toBe(0);
    expect(declarationsAt('.other', DESKTOP, rules).get('color')).toBe('blue');
  });

  it('keeps rule sets independent across calls', () => {
    const first: readonly CssRule[] = [
      {
        media: null,
        selectors: ['.panel'],
        declarations: [['display', 'block']],
      },
    ];
    const second: readonly CssRule[] = [
      {
        media: null,
        selectors: ['.panel'],
        declarations: [['display', 'flex']],
      },
    ];
    expect(declarationsAt('.panel', DESKTOP, first).get('display')).toBe(
      'block',
    );
    expect(declarationsAt('.panel', DESKTOP, second).get('display')).toBe(
      'flex',
    );
  });

  it('resolves display by specificity, source order and media context', () => {
    const rules = parseCssRules(`
      .panel .card { display: inline; }
      .card { display: block; }
      .card.is-open { display: flex; }
      .card.is-open { display: grid; }
      @media (max-width: 560px) {
        .panel .card { display: none; }
      }
    `);
    const panel: TestElement = {
      classes: ['panel'],
      attributes: {},
      ancestors: [],
    };
    const card: TestElement = {
      classes: ['card'],
      attributes: {},
      ancestors: [panel],
    };
    expect(effectiveDisplay(card, DESKTOP, rules)).toBe('inline');
    expect(
      effectiveDisplay({ ...card, classes: ['card', 'is-open'] }, DESKTOP, rules),
    ).toBe('grid');
    expect(effectiveDisplay(card, COARSE, rules)).toBe('none');
    expect(effectiveDisplay(panel, DESKTOP, rules)).toBeNull();
  });

  it('honours hidden exclusions when resolving display', () => {
    const rules = parseCssRules(`
      .overlay { display: flex; }
      .overlay:not([hidden]) { display: grid; }
      .overlay[hidden] { display: none; }
      .root[data-status="gameover"] .overlay:not([hidden]) { display: block; }
    `);
    const overlay: TestElement = {
      classes: ['overlay'],
      attributes: { 'data-testid': 'overlay' },
      ancestors: [
        {
          classes: ['root'],
          attributes: { 'data-status': 'gameover' },
          ancestors: [],
        },
      ],
    };
    expect(effectiveDisplay(overlay, DESKTOP, rules)).toBe('block');
    expect(
      effectiveDisplay(
        { ...overlay, attributes: { ...overlay.attributes, hidden: true } },
        DESKTOP,
        rules,
      ),
    ).toBe('none');
    expect(
      effectiveDisplay(
        {
          ...overlay,
          ancestors: [
            {
              classes: ['root'],
              attributes: { 'data-status': 'running' },
              ancestors: [],
            },
          ],
        },
        DESKTOP,
        rules,
      ),
    ).toBe('grid');
  });

  it('uses the last display declaration within a single rule', () => {
    const rules: readonly CssRule[] = [
      {
        media: null,
        selectors: ['.panel'],
        declarations: [
          ['display', 'block'],
          ['display', 'flex'],
        ],
      },
    ];
    const element: TestElement = {
      classes: ['panel'],
      attributes: {},
      ancestors: [],
    };
    expect(effectiveDisplay(element, DESKTOP, rules)).toBe('flex');
    expect(declarationsAt('.panel', DESKTOP, rules).get('display')).toBe(
      'flex',
    );
  });
});
