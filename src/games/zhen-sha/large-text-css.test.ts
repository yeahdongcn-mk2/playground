import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  buildElement,
  declaration,
  pixelsAtLeast44,
  readRules,
  type ElementSpec,
  type MediaContext,
} from './large-text-css-helpers';

/**
 * Read-only CSS contract for the Zhen-Sha view at large / xlarge body text
 * scale (Issue #2399).
 *
 * The normal 16px rules stay untouched. At `large` / `xlarge` the HUD, status
 * and ghost rows, gesture / control lists, tutorial hint, settlement overlay
 * and action groups wrap and reflow inside the shell; on phones the gesture
 * hints move below the stage, the result / resume overlay becomes a fixed
 * viewport scroller and the settlement card compacts so every action stays
 * inside 320x640 and 1440x1000 with a 44px hit target. The canvas logical
 * size, rules, copy and storage keys are not part of this CSS contract.
 */
const RULES = readRules(
  'src/styles/app.css',
  'src/games/achievement-settlement.css',
  'src/games/challenge-settlement.css',
  'src/games/ghost-link-action.css',
  'src/games/report-save-action.css',
  'src/games/zhen-sha/zhen-sha.css',
);
const ZHEN_SHA_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'games', 'zhen-sha', 'zhen-sha.css'),
  'utf8',
);
const ZHEN_SHA_CSS_WITHOUT_COMMENTS = ZHEN_SHA_CSS.replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

const PHONE_320: MediaContext = {
  width: 320,
  height: 640,
  hover: 'hover',
  pointer: 'fine',
};
const DESKTOP_1440: MediaContext = {
  width: 1440,
  height: 1000,
  hover: 'hover',
  pointer: 'fine',
};
const SHORT_DESKTOP: MediaContext = {
  width: 1440,
  height: 700,
  hover: 'hover',
  pointer: 'fine',
};
const SCALES = ['large', 'xlarge'] as const;
const ALL_SCALES = ['normal', ...SCALES] as const;

const ADAPTATION_SELECTOR_PATTERN =
  /^html\[data-text-scale="(?:large|xlarge)"\] (.+)$/;

const EXPECTED_ADAPTATION_DECLARATIONS: readonly (readonly [string, string])[] = [
  ['base | .zhen-sha-game, .zhen-sha-layout, .zhen-sha-main, .zhen-sha-panel, .zhen-sha-stage',
   'min-width: 0; max-width: 100%'],
  ['@media (min-width: 901px) | .zhen-sha-layout',
   'grid-template-columns: minmax(0, 1fr) minmax(0, 20rem)'],
  ['base | .zhen-sha-hud',
   'flex-wrap: wrap; min-width: 0; max-width: 100%'],
  ['base | .zhen-sha-stat',
   'min-width: 0; max-width: 100%'],
  ['base | .zhen-sha-stat dt, .zhen-sha-stat dd, .zhen-sha-momentum',
   'min-width: 0; max-width: 100%; overflow-wrap: anywhere'],
  ['base | .zhen-sha-momentum',
   'flex-wrap: wrap'],
  ['base | .zhen-sha-hints, .zhen-sha-gesture-note',
   'min-width: 0; max-width: 100%'],
  ['base | .zhen-sha-hints li, .zhen-sha-hints span, .zhen-sha-gesture-note',
   'min-width: 0; max-width: 100%; overflow-wrap: anywhere'],
  ['base | .zhen-sha-row, .zhen-sha-row strong, .zhen-sha-note, .zhen-sha-ghost-compare',
   'min-width: 0; max-width: 100%; overflow-wrap: anywhere'],
  ['base | .zhen-sha-row',
   'flex-wrap: wrap; gap: 4px 8px'],
  ['base | .zhen-sha-tutorial',
   'min-width: 0; max-width: 100%; padding-inline: 8px'],
  ['base | .zhen-sha-tutorial-copy',
   'max-width: 100%; overflow-wrap: anywhere; line-height: 1.4; letter-spacing: 0.08em'],
  ['base | .zhen-sha-overlay',
   'min-width: 0; max-width: 100%; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain'],
  ['base | .zhen-sha-overlay-card',
   'width: 100%; min-width: 0; max-width: min(100%, 20rem); gap: 5px; margin-block: auto; padding: 12px; overflow-wrap: anywhere'],
  ['base | .zhen-sha-overlay-card h2, .zhen-sha-overlay-body',
   'max-width: 100%; overflow-wrap: anywhere'],
  ['base | .zhen-sha-overlay-card h2',
   'line-height: 1.2'],
  ['base | .zhen-sha-settlement',
   'gap: 5px; padding: 10px'],
  ['base | .zhen-sha-settlement-canvas',
   'max-width: 120px; height: auto'],
  ['base | .zhen-sha-settlement-stats',
   'grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 6px; min-width: 0; max-width: 100%'],
  ['base | .zhen-sha-settlement-stats div',
   'flex-direction: row; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 6px; min-width: 0; max-width: 100%; padding: 3px 6px'],
  ['base | .zhen-sha-settlement-stats dt, .zhen-sha-settlement-stats dd',
   'min-width: 0; max-width: 100%; overflow-wrap: anywhere'],
  ['base | .zhen-sha-overlay-actions',
   'gap: 5px; min-width: 0; max-width: 100%; overflow-wrap: anywhere'],
  ['base | .zhen-sha-overlay-actions .button, .zhen-sha-resume-actions .button',
   'min-width: 44px; min-height: 44px; max-width: 100%; overflow-wrap: anywhere'],
  ['base | .zhen-sha-overlay-actions .ghost-link-action .button',
   'flex: 1 1 0; min-width: 44px'],
  ['@media (max-width: 560px) | .zhen-sha-hints',
   'order: 0; margin: 12px auto 0; grid-template-columns: minmax(0, 1fr); gap: 6px'],
  ['@media (max-width: 560px) | .zhen-sha-hints li',
   'padding: 7px 8px; font-size: 0.76rem'],
  ['@media (max-width: 560px) | .zhen-sha-settlement-canvas',
   'max-width: 96px'],
  ['@media (max-width: 860px), (max-height: 720px) | .zhen-sha-overlay',
   'position: fixed; inset: 0; z-index: 40; padding: 10px'],
  ['@media (max-width: 860px), (max-height: 720px) | .zhen-sha-game[data-status="won"] .zhen-sha-stage, .zhen-sha-game[data-status="lost"] .zhen-sha-stage, .zhen-sha-stage:has(> .zhen-sha-overlay:not([hidden]))',
   'z-index: 30'],
];

function adaptationTails(
  rule: ReturnType<typeof readRules>[number],
): string[] {
  const tails = rule.selectors.map((selector) => {
    const match = ADAPTATION_SELECTOR_PATTERN.exec(selector);
    if (match === null || match[1] === undefined) {
      throw new Error(`unexpected adaptation selector: ${selector}`);
    }
    return match[1];
  });
  const unique = [...new Set(tails)];
  const expected = unique.flatMap((tail) => [
    `html[data-text-scale="large"] ${tail}`,
    `html[data-text-scale="xlarge"] ${tail}`,
  ]);
  expect([...rule.selectors].sort()).toEqual([...expected].sort());
  return unique;
}

function chain(
  scale: string,
  nodes: readonly ElementSpec[],
  status = 'playing',
) {
  return buildElement(scale, [
    ['div', ['view', 'view--game']],
    ['section', ['zhen-sha-game'], { 'data-status': status }],
    ...nodes,
  ]);
}

const layout: ElementSpec = ['div', ['zhen-sha-layout']];
const stage: ElementSpec = ['div', ['zhen-sha-stage'], { 'data-testid': 'zhen-sha-stage' }];
const overlay: ElementSpec = ['div', ['zhen-sha-overlay'], { 'data-testid': 'overlay' }];
const settlement: ElementSpec = [
  'div',
  ['zhen-sha-overlay-card', 'zhen-sha-settlement'],
  { 'data-testid': 'settlement' },
];
const overlayActions: ElementSpec = ['div', ['zhen-sha-overlay-actions']];
const fixedButton: ElementSpec = [
  'button',
  ['button', 'button--primary'],
  { 'data-testid': 'overlay-restart' },
];
const ghostAction: ElementSpec = ['div', ['ghost-link-action']];
const ghostButton: ElementSpec = [
  'button',
  ['button', 'button--ghost', 'ghost-link-action__button'],
];
const resumeAction: ElementSpec = [
  'div',
  ['zhen-sha-overlay-actions', 'zhen-sha-resume-actions'],
];
const panel: ElementSpec = ['aside', ['zhen-sha-panel']];
const panelCard: ElementSpec = ['div', ['panel-card']];
const panelButton: ElementSpec = ['button', ['button', 'button--ghost']];
const controlList: ElementSpec = ['dl', ['control-list']];

function stageElement(scale: string, status = 'playing') {
  return chain(scale, [stage], status);
}

function stageWithOverlay(
  scale: string,
  attributes: Readonly<Record<string, string>> = {},
  status = 'playing',
) {
  const overlayNode = chain(
    scale,
    [stage, ['div', ['zhen-sha-overlay'], attributes]],
    status,
  );
  const parent = overlayNode.parent;
  if (parent === null) {
    throw new Error('expected the overlay to have a stage parent');
  }
  return parent;
}

function overlayElement(scale: string, status = 'won') {
  return chain(scale, [stage, overlay], status);
}

function overlayCardElement(scale: string) {
  return chain(scale, [stage, overlay, settlement], 'won');
}

function canvasElement(scale: string) {
  return chain(scale, [stage, ['canvas', ['zhen-sha-canvas']]]);
}

function overlayButtonElement(scale: string) {
  return chain(
    scale,
    [stage, overlay, settlement, overlayActions, fixedButton],
    'won',
  );
}

function ghostButtonElement(scale: string) {
  return chain(
    scale,
    [stage, overlay, settlement, overlayActions, ghostAction, ghostButton],
    'won',
  );
}

function resumeButtonElement(scale: string) {
  return chain(
    scale,
    [
      stage,
      ['div', ['zhen-sha-overlay'], { 'data-testid': 'run-resume-prompt' }],
      ['div', ['zhen-sha-overlay-card', 'zhen-sha-resume-card']],
      resumeAction,
      ['button', ['button', 'button--primary'], { 'data-testid': 'run-resume' }],
    ],
    'playing',
  );
}

function panelActionButton(scale: string) {
  return chain(
    scale,
    [
      panel,
      panelCard,
      ['div', ['panel-actions']],
      panelButton,
    ],
  );
}

describe('Zhen-Sha large-text CSS contract', () => {
  it('pins every declaration in the large / xlarge adaptation block so deletion or tampering fails', () => {
    const adaptationRules = readRules('src/games/zhen-sha/zhen-sha.css').filter(
      (rule) =>
        rule.selectors.some((selector) =>
          selector.startsWith('html[data-text-scale='),
        ),
    );
    const entries = adaptationRules.map((rule) => {
      const media = rule.media === null ? 'base' : `@media ${rule.media}`;
      const declarations = rule.declarations
        .map(([property, value]) => `${property}: ${value}`)
        .join('; ');
      return [
        `${media} | ${adaptationTails(rule).join(', ')}`,
        declarations,
      ] as const;
    });
    expect(entries).toEqual(EXPECTED_ADAPTATION_DECLARATIONS);
    expect(
      adaptationRules.reduce(
        (count, rule) => count + rule.declarations.length,
        0,
      ),
    ).toBe(85);
  });

  it('leaves the normal 16px layout, overlay and action rules unchanged', () => {
    for (const context of [PHONE_320, DESKTOP_1440]) {
      const layoutElement = chain('normal', [layout]);
      expect(declaration(RULES, layoutElement, context, 'min-width')).toBeUndefined();
      expect(
        declaration(RULES, stageElement('normal'), context, 'width'),
      ).toBe('min(100%, 420px)');
      expect(
        declaration(RULES, stageElement('normal'), context, 'aspect-ratio'),
      ).toBe('9 / 14');
      expect(
        declaration(RULES, chain('normal', [overlay]), context, 'position'),
      ).toBe(context === PHONE_320 ? 'fixed' : 'absolute');
      expect(
        declaration(RULES, overlayCardElement('normal'), context, 'max-width'),
      ).toBe('340px');
      expect(
        declaration(RULES, canvasElement('normal'), context, 'width'),
      ).toBe('100%');
      expect(
        declaration(RULES, canvasElement('normal'), context, 'height'),
      ).toBe('100%');
      expect(
        declaration(
          RULES,
          chain('normal', [stage, ['ul', ['zhen-sha-hints']]]),
          context,
          'order',
        ),
      ).toBe(context === PHONE_320 ? '-1' : undefined);
    }

    expect(
      declaration(
        RULES,
        chain('normal', [stage, ['ul', ['zhen-sha-hints']]]),
        PHONE_320,
        'grid-template-columns',
      ),
    ).toBe('repeat(3, minmax(0, 1fr))');
    expect(
      declaration(
        RULES,
        chain('normal', [stage, overlay, settlement, ['canvas', ['zhen-sha-settlement-canvas']]]),
        DESKTOP_1440,
        'max-width',
      ),
    ).toBe('260px');
    expect(
      declaration(
        RULES,
        chain('normal', [stage, overlay, settlement, ['canvas', ['zhen-sha-settlement-canvas']]]),
        PHONE_320,
        'max-width',
      ),
    ).toBe('150px');
    expect(
      declaration(
        RULES,
        chain('normal', [stage, ['ul', ['zhen-sha-hints']], ['li', []]]),
        DESKTOP_1440,
        'font-size',
      ),
    ).toBe('0.82rem');
    expect(
      declaration(RULES, overlayButtonElement('normal'), PHONE_320, 'min-width'),
    ).toBe('0');
    expect(
      declaration(
        RULES,
        chain('normal', [stage, overlay]),
        PHONE_320,
        'position',
      ),
    ).toBe('fixed');
  });

  it('keeps the px clamp-free scalable font sizes in zhen-sha.css', () => {
    const fontSizes = [
      ...ZHEN_SHA_CSS_WITHOUT_COMMENTS.matchAll(
        /font-size\s*:\s*([^;]+);/g,
      ),
    ].map((match) => (match[1] ?? '').trim());
    expect(fontSizes.length).toBeGreaterThan(10);
    for (const value of fontSizes) {
      expect(value, `font-size 不应含 px：${value}`).not.toMatch(/\dpx\b/);
      expect(value, `font-size 应使用 rem/vw：${value}`).toMatch(
        /\d(?:\.\d+)?rem\b/,
      );
    }

    const seal = /\.zhen-sha-seal\s*\{([^}]*)\}/.exec(ZHEN_SHA_CSS_WITHOUT_COMMENTS)?.[1] ?? '';
    const wordmark =
      /\.zhen-sha-wordmark\s*\{([^}]*)\}/.exec(ZHEN_SHA_CSS_WITHOUT_COMMENTS)?.[1] ?? '';
    expect(seal).toContain('font-size: clamp(0.9375rem, 3.6vw, 1.1875rem)');
    expect(wordmark).toContain(
      'font-size: clamp(1.3125rem, 5.2vw, 1.75rem)',
    );
    // The large-text block itself never introduces a fixed px font size.
    const adaptationStart = ZHEN_SHA_CSS_WITHOUT_COMMENTS.indexOf(
      'html[data-text-scale="large"] .zhen-sha-game',
    );
    expect(adaptationStart).toBeGreaterThanOrEqual(0);
    const adaptation = ZHEN_SHA_CSS_WITHOUT_COMMENTS.slice(adaptationStart);
    expect(adaptation).not.toMatch(/font-size\s*:\s*[^;]*\dpx\b/);
    expect(adaptation).toMatch(/@media \(min-width: 901px\)/);
    expect(adaptation).toMatch(/@media \(max-width: 560px\)/);
    expect(adaptation).toMatch(
      /@media \(max-width: 860px\), \(max-height: 720px\)/,
    );
  });

  it('wraps the HUD, status / ghost rows, hints, tutorial and panel copy at large and xlarge', () => {
    for (const scale of SCALES) {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const hud = chain(scale, [
          ['dl', ['zhen-sha-hud']],
        ]);
        expect(declaration(RULES, hud, context, 'flex-wrap')).toBe('wrap');
        expect(declaration(RULES, hud, context, 'min-width')).toBe('0');
        expect(declaration(RULES, hud, context, 'max-width')).toBe('100%');

        for (const wrapper of [
          chain(scale, []),
          chain(scale, [layout]),
          chain(scale, [['div', ['zhen-sha-main']]]),
          chain(scale, [panel]),
          stageElement(scale),
        ]) {
          expect(declaration(RULES, wrapper, context, 'min-width')).toBe('0');
          expect(declaration(RULES, wrapper, context, 'max-width')).toBe('100%');
        }

        const stat = chain(scale, [
          ['dl', ['zhen-sha-hud']],
          ['div', ['zhen-sha-stat']],
        ]);
        expect(declaration(RULES, stat, context, 'min-width')).toBe('0');
        expect(declaration(RULES, stat, context, 'max-width')).toBe('100%');
        for (const tag of ['dt', 'dd']) {
          const cell = chain(scale, [
            ['dl', ['zhen-sha-hud']],
            ['div', ['zhen-sha-stat']],
            [tag, []],
          ]);
          expect(declaration(RULES, cell, context, 'min-width')).toBe('0');
          expect(declaration(RULES, cell, context, 'max-width')).toBe('100%');
          expect(declaration(RULES, cell, context, 'white-space')).not.toBe(
            'nowrap',
          );
          expect(declaration(RULES, cell, context, 'overflow-wrap')).toBe(
            'anywhere',
          );
        }

        const momentum = chain(scale, [
          ['dl', ['zhen-sha-hud']],
          ['div', ['zhen-sha-stat']],
          ['dd', ['zhen-sha-momentum']],
        ]);
        expect(declaration(RULES, momentum, context, 'min-width')).toBe('0');
        expect(declaration(RULES, momentum, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, momentum, context, 'overflow-wrap')).toBe(
          'anywhere',
        );
        expect(declaration(RULES, momentum, context, 'flex-wrap')).toBe('wrap');

        const statCards = panelActionButton(scale);
        expect(declaration(RULES, statCards, context, 'height')).toBe('auto');
        expect(declaration(RULES, statCards, context, 'white-space')).toBe(
          'normal',
        );

        const hintList = chain(scale, [
          stage,
          ['ul', ['zhen-sha-hints']],
        ]);
        expect(declaration(RULES, hintList, context, 'min-width')).toBe('0');
        expect(declaration(RULES, hintList, context, 'max-width')).toBe('100%');
        const hintItem = chain(scale, [
          stage,
          ['ul', ['zhen-sha-hints']],
          ['li', []],
        ]);
        expect(declaration(RULES, hintItem, context, 'min-width')).toBe('0');
        expect(declaration(RULES, hintItem, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, hintItem, context, 'white-space')).not.toBe(
          'nowrap',
        );
        expect(declaration(RULES, hintItem, context, 'overflow-wrap')).toBe(
          'anywhere',
        );
        const hintLabel = chain(scale, [
          stage,
          ['ul', ['zhen-sha-hints']],
          ['li', []],
          ['span', []],
        ]);
        expect(declaration(RULES, hintLabel, context, 'min-width')).toBe('0');
        expect(declaration(RULES, hintLabel, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, hintLabel, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const gestureNote = chain(scale, [
          stage,
          ['p', ['zhen-sha-gesture-note']],
        ]);
        expect(declaration(RULES, gestureNote, context, 'min-width')).toBe('0');
        expect(declaration(RULES, gestureNote, context, 'max-width')).toBe(
          '100%',
        );
        expect(declaration(RULES, gestureNote, context, 'white-space')).not.toBe(
          'nowrap',
        );
        expect(declaration(RULES, gestureNote, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const row = chain(scale, [
          panel,
          panelCard,
          ['p', ['zhen-sha-row']],
        ]);
        expect(declaration(RULES, row, context, 'flex-wrap')).toBe('wrap');
        expect(declaration(RULES, row, context, 'gap')).toBe('4px 8px');
        expect(declaration(RULES, row, context, 'min-width')).toBe('0');
        expect(declaration(RULES, row, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, row, context, 'overflow-wrap')).toBe(
          'anywhere',
        );
        const rowValue = chain(scale, [
          panel,
          panelCard,
          ['p', ['zhen-sha-row']],
          ['strong', ['zhen-sha-row-strong']],
        ]);
        expect(declaration(RULES, rowValue, context, 'min-width')).toBe('0');
        expect(declaration(RULES, rowValue, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, rowValue, context, 'white-space')).not.toBe(
          'nowrap',
        );
        expect(declaration(RULES, rowValue, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const ghostCompare = chain(scale, [
          stage,
          overlay,
          settlement,
          ['p', ['zhen-sha-ghost-compare']],
        ]);
        expect(declaration(RULES, ghostCompare, context, 'min-width')).toBe('0');
        expect(declaration(RULES, ghostCompare, context, 'max-width')).toBe(
          '100%',
        );
        expect(declaration(RULES, ghostCompare, context, 'overflow-wrap')).toBe(
          'anywhere',
        );
        expect(declaration(RULES, ghostCompare, context, 'white-space')).not.toBe(
          'nowrap',
        );

        const note = chain(scale, [
          panel,
          ['p', ['zhen-sha-note']],
        ]);
        expect(declaration(RULES, note, context, 'min-width')).toBe('0');
        expect(declaration(RULES, note, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, note, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const tutorial = chain(scale, [
          stage,
          ['div', ['zhen-sha-tutorial']],
        ]);
        expect(declaration(RULES, tutorial, context, 'min-width')).toBe('0');
        expect(declaration(RULES, tutorial, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, tutorial, context, 'padding-inline')).toBe(
          '8px',
        );
        const tutorialCopy = chain(scale, [
          stage,
          ['div', ['zhen-sha-tutorial']],
          ['span', ['zhen-sha-tutorial-copy']],
        ]);
        expect(declaration(RULES, tutorialCopy, context, 'white-space')).not.toBe(
          'nowrap',
        );
        expect(declaration(RULES, tutorialCopy, context, 'overflow-wrap')).toBe(
          'anywhere',
        );
        expect(declaration(RULES, tutorialCopy, context, 'max-width')).toBe(
          '100%',
        );
        expect(declaration(RULES, tutorialCopy, context, 'line-height')).toBe(
          '1.4',
        );
        expect(declaration(RULES, tutorialCopy, context, 'letter-spacing')).toBe(
          '0.08em',
        );
      }
    }
  });

  it('composes the shared panel, control list and hit-target rules', () => {
    for (const scale of SCALES) {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const card = chain(scale, [panel, panelCard]);
        expect(declaration(RULES, card, context, 'min-width')).toBe('0');
        expect(declaration(RULES, card, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, card, context, 'overflow-x')).toBe('auto');
        expect(declaration(RULES, card, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const list = chain(scale, [panel, panelCard, controlList]);
        expect(declaration(RULES, list, context, 'min-width')).toBe('0');
        expect(declaration(RULES, list, context, 'max-width')).toBe('100%');
        const dd = chain(scale, [
          panel,
          panelCard,
          controlList,
          ['div', []],
          ['dd', []],
        ]);
        expect(declaration(RULES, dd, context, 'white-space')).toBe('normal');
        expect(declaration(RULES, dd, context, 'overflow-wrap')).toBe(
          'anywhere',
        );
        const kbd = chain(scale, [
          panel,
          panelCard,
          controlList,
          ['div', []],
          ['dt', []],
          ['kbd', []],
        ]);
        expect(declaration(RULES, kbd, context, 'white-space')).toBe('normal');
        expect(declaration(RULES, kbd, context, 'max-width')).toBe('100%');

        const panelActions = chain(scale, [
          panel,
          panelCard,
          ['div', ['panel-actions']],
        ]);
        expect(
          declaration(RULES, panelActions, context, 'grid-template-columns'),
        ).toBe('minmax(0, 1fr)');
        expect(pixelsAtLeast44(declaration(RULES, panelActionButton(scale), context, 'min-height'))).toBeGreaterThanOrEqual(44);
      }
    }
  });

  it('turns the overlay and settlement card into a wrapping scroller with 44px actions', () => {
    for (const scale of SCALES) {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const box = overlayElement(scale);
        expect(declaration(RULES, box, context, 'overflow-x')).toBe('hidden');
        expect(declaration(RULES, box, context, 'overflow-y')).toBe('auto');
        expect(declaration(RULES, box, context, 'min-width')).toBe('0');
        expect(declaration(RULES, box, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, box, context, 'overscroll-behavior')).toBe(
          'contain',
        );

        const card = overlayCardElement(scale);
        expect(declaration(RULES, card, context, 'width')).toBe('100%');
        expect(declaration(RULES, card, context, 'min-width')).toBe('0');
        expect(declaration(RULES, card, context, 'max-width')).toBe(
          'min(100%, 20rem)',
        );
        expect(declaration(RULES, card, context, 'gap')).toBe('5px');
        expect(declaration(RULES, card, context, 'margin-block')).toBe('auto');
        expect(declaration(RULES, card, context, 'padding')).toBe('10px');
        expect(declaration(RULES, card, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const resumeCard = chain(
          scale,
          [
            stage,
            ['div', ['zhen-sha-overlay'], { 'data-testid': 'run-resume-prompt' }],
            ['div', ['zhen-sha-overlay-card', 'zhen-sha-resume-card']],
          ],
          'playing',
        );
        expect(declaration(RULES, resumeCard, context, 'width')).toBe('100%');
        expect(declaration(RULES, resumeCard, context, 'min-width')).toBe('0');
        expect(declaration(RULES, resumeCard, context, 'max-width')).toBe(
          'min(100%, 20rem)',
        );
        expect(declaration(RULES, resumeCard, context, 'gap')).toBe('5px');
        expect(declaration(RULES, resumeCard, context, 'margin-block')).toBe(
          'auto',
        );
        expect(declaration(RULES, resumeCard, context, 'padding')).toBe('12px');
        expect(declaration(RULES, resumeCard, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const body = chain(scale, [
          stage,
          ['div', ['zhen-sha-overlay'], { 'data-testid': 'run-resume-prompt' }],
          ['div', ['zhen-sha-overlay-card', 'zhen-sha-resume-card']],
          ['p', ['zhen-sha-overlay-body']],
        ]);
        expect(declaration(RULES, body, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, body, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const title = chain(scale, [
          stage,
          overlay,
          settlement,
          ['h2', []],
        ]);
        expect(declaration(RULES, title, context, 'line-height')).toBe('1.2');
        expect(declaration(RULES, title, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, title, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        const seal = chain(scale, [
          stage,
          overlay,
          settlement,
          ['canvas', ['zhen-sha-settlement-canvas']],
        ]);
        expect(declaration(RULES, seal, context, 'max-width')).toBe(
          context === PHONE_320 ? '96px' : '120px',
        );
        expect(declaration(RULES, seal, context, 'height')).toBe('auto');

        const stats = chain(scale, [
          stage,
          overlay,
          settlement,
          ['dl', ['zhen-sha-settlement-stats']],
        ]);
        expect(declaration(RULES, stats, context, 'grid-template-columns')).toBe(
          'repeat(2, minmax(0, 1fr))',
        );
        expect(declaration(RULES, stats, context, 'gap')).toBe('4px 6px');
        expect(declaration(RULES, stats, context, 'min-width')).toBe('0');
        expect(declaration(RULES, stats, context, 'max-width')).toBe('100%');
        const statCell = chain(scale, [
          stage,
          overlay,
          settlement,
          ['dl', ['zhen-sha-settlement-stats']],
          ['div', []],
        ]);
        expect(declaration(RULES, statCell, context, 'flex-direction')).toBe(
          'row',
        );
        expect(declaration(RULES, statCell, context, 'flex-wrap')).toBe('wrap');
        expect(declaration(RULES, statCell, context, 'align-items')).toBe(
          'baseline',
        );
        expect(declaration(RULES, statCell, context, 'justify-content')).toBe(
          'space-between',
        );
        expect(declaration(RULES, statCell, context, 'gap')).toBe('2px 6px');
        expect(declaration(RULES, statCell, context, 'min-width')).toBe('0');
        expect(declaration(RULES, statCell, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, statCell, context, 'padding')).toBe(
          '3px 6px',
        );
        for (const tag of ['dt', 'dd']) {
          const statText = chain(scale, [
            stage,
            overlay,
            settlement,
            ['dl', ['zhen-sha-settlement-stats']],
            ['div', []],
            [tag, []],
          ]);
          expect(declaration(RULES, statText, context, 'min-width')).toBe('0');
          expect(declaration(RULES, statText, context, 'max-width')).toBe(
            '100%',
          );
          expect(declaration(RULES, statText, context, 'white-space')).not.toBe(
            'nowrap',
          );
          expect(declaration(RULES, statText, context, 'overflow-wrap')).toBe(
            'anywhere',
          );
        }

        const actions = chain(scale, [
          stage,
          overlay,
          settlement,
          overlayActions,
        ]);
        expect(declaration(RULES, actions, context, 'gap')).toBe('5px');
        expect(declaration(RULES, actions, context, 'min-width')).toBe('0');
        expect(declaration(RULES, actions, context, 'max-width')).toBe('100%');
        expect(declaration(RULES, actions, context, 'overflow-wrap')).toBe(
          'anywhere',
        );

        for (const button of [
          overlayButtonElement(scale),
          resumeButtonElement(scale),
          ghostButtonElement(scale),
        ]) {
          expect(
            pixelsAtLeast44(declaration(RULES, button, context, 'min-height')),
          ).toBeGreaterThanOrEqual(44);
          expect(
            pixelsAtLeast44(declaration(RULES, button, context, 'min-width')),
          ).toBeGreaterThanOrEqual(44);
          expect(declaration(RULES, button, context, 'max-width')).toBe('100%');
          expect(declaration(RULES, button, context, 'white-space')).toBe(
            'normal',
          );
          expect(declaration(RULES, button, context, 'overflow-wrap')).toBe(
            'anywhere',
          );
        }
        const ghost = ghostButtonElement(scale);
        expect(declaration(RULES, ghost, context, 'flex')).toBe('1 1 0');
        const challengeButton = chain(
          scale,
          [
            stage,
            overlay,
            settlement,
            overlayActions,
            ['div', ['challenge-settlement']],
            ['button', ['button', 'button--ghost', 'challenge-settlement__button']],
          ],
          'won',
        );
        expect(
          pixelsAtLeast44(
            declaration(RULES, challengeButton, context, 'min-height'),
          ),
        ).toBeGreaterThanOrEqual(44);
      }
    }
  });

  it('keeps hidden overlays hidden and the announcer visually hidden at every scale', () => {
    for (const scale of ALL_SCALES) {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const hiddenOverlay = chain(
          scale,
          [
            stage,
            ['div', ['zhen-sha-overlay'], { hidden: '' }],
          ],
          'won',
        );
        expect(declaration(RULES, hiddenOverlay, context, 'display')).toBe(
          'none',
        );

        const announcer = chain(scale, [
          panel,
          ['p', ['sr-only'], { 'data-testid': 'announcer' }],
        ]);
        expect(declaration(RULES, announcer, context, 'position')).toBe(
          'absolute',
        );
        expect(declaration(RULES, announcer, context, 'width')).toBe('1px');
        expect(declaration(RULES, announcer, context, 'height')).toBe('1px');
        expect(declaration(RULES, announcer, context, 'overflow')).toBe(
          'hidden',
        );
        expect(declaration(RULES, announcer, context, 'white-space')).toBe(
          'nowrap',
        );
      }
    }
  });

  it('promotes the overlay to a fixed scroller and keeps the playfield first on phones', () => {
    for (const scale of SCALES) {
      const box = overlayElement(scale);
      expect(declaration(RULES, box, PHONE_320, 'position')).toBe('fixed');
      expect(declaration(RULES, box, PHONE_320, 'inset')).toBe('0');
      expect(declaration(RULES, box, PHONE_320, 'z-index')).toBe('40');
      expect(declaration(RULES, box, PHONE_320, 'padding')).toBe('10px');
      expect(declaration(RULES, box, PHONE_320, 'display')).toBe('flex');
      expect(declaration(RULES, box, DESKTOP_1440, 'position')).toBe('absolute');
      expect(declaration(RULES, box, DESKTOP_1440, 'z-index')).toBe('4');

      for (const context of [PHONE_320, SHORT_DESKTOP]) {
        expect(declaration(RULES, box, context, 'position')).toBe('fixed');
        expect(declaration(RULES, box, context, 'inset')).toBe('0');
        expect(declaration(RULES, box, context, 'z-index')).toBe('40');
        expect(declaration(RULES, box, context, 'padding')).toBe('10px');
      }

      for (const context of [PHONE_320, SHORT_DESKTOP]) {
        expect(
          declaration(RULES, stageElement(scale, 'won'), context, 'z-index'),
        ).toBe('30');
        expect(
          declaration(RULES, stageElement(scale, 'lost'), context, 'z-index'),
        ).toBe('30');
        expect(
          declaration(RULES, stageElement(scale, 'playing'), context, 'z-index'),
        ).toBeUndefined();

        const stageWithVisibleOverlay = stageWithOverlay(scale);
        expect(
          declaration(RULES, stageWithVisibleOverlay, context, 'z-index'),
        ).toBe('30');
        const stageWithHiddenOverlay = stageWithOverlay(scale, { hidden: '' });
        expect(
          declaration(RULES, stageWithHiddenOverlay, context, 'z-index'),
        ).toBeUndefined();

        // The `:has(> ...)` rule is direct-child: an overlay below a wrapper
        // must not promote the stage.
        const nestedOverlay = chain(
          scale,
          [stage, ['div', ['zhen-sha-overlay-wrapper']], overlay],
          'playing',
        );
        const nestedStage = nestedOverlay.parent?.parent;
        if (nestedStage === null || nestedStage === undefined) {
          throw new Error('expected a nested stage ancestor');
        }
        expect(
          declaration(RULES, nestedStage, context, 'z-index'),
        ).toBeUndefined();
      }
      expect(
        declaration(RULES, stageWithOverlay(scale), DESKTOP_1440, 'z-index'),
      ).toBeUndefined();

      const hints = chain(scale, [
        stage,
        ['ul', ['zhen-sha-hints']],
      ]);
      expect(declaration(RULES, hints, PHONE_320, 'order')).toBe('0');
      expect(declaration(RULES, hints, PHONE_320, 'margin')).toBe(
        '12px auto 0',
      );
      expect(
        declaration(RULES, hints, PHONE_320, 'grid-template-columns'),
      ).toBe('minmax(0, 1fr)');
      expect(declaration(RULES, hints, PHONE_320, 'gap')).toBe('6px');
      const hintItem = chain(scale, [
        stage,
        ['ul', ['zhen-sha-hints']],
        ['li', []],
      ]);
      expect(declaration(RULES, hintItem, PHONE_320, 'padding')).toBe(
        '7px 8px',
      );
      expect(declaration(RULES, hintItem, PHONE_320, 'font-size')).toBe(
        '0.76rem',
      );
      expect(declaration(RULES, hints, DESKTOP_1440, 'order')).toBeUndefined();
    }
  });

  it('keeps the stage aspect, canvas box and desktop two-column layout intact', () => {
    for (const scale of ALL_SCALES) {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        expect(
          declaration(RULES, stageElement(scale), context, 'width'),
        ).toBe('min(100%, 420px)');
        expect(
          declaration(RULES, stageElement(scale), context, 'aspect-ratio'),
        ).toBe('9 / 14');
        if (scale !== 'normal') {
          expect(
            declaration(RULES, stageElement(scale), context, 'min-width'),
          ).toBe('0');
          expect(
            declaration(RULES, stageElement(scale), context, 'max-width'),
          ).toBe('100%');
        }

        const canvas = canvasElement(scale);
        expect(declaration(RULES, canvas, context, 'width')).toBe('100%');
        expect(declaration(RULES, canvas, context, 'height')).toBe('100%');
        expect(declaration(RULES, canvas, context, 'position')).toBe(
          'relative',
        );
      }
    }

    for (const scale of SCALES) {
      const layoutElement = chain(scale, [layout]);
      expect(
        declaration(RULES, layoutElement, DESKTOP_1440, 'grid-template-columns'),
      ).toBe('minmax(0, 1fr) minmax(0, 20rem)');
      expect(
        declaration(RULES, layoutElement, PHONE_320, 'grid-template-columns'),
      ).toBe('1fr');
      expect(declaration(RULES, layoutElement, DESKTOP_1440, 'min-width')).toBe(
        '0',
      );
      expect(declaration(RULES, layoutElement, DESKTOP_1440, 'max-width')).toBe(
        '100%',
      );
    }

    const normalLayout = chain('normal', [layout]);
    expect(
      declaration(RULES, normalLayout, DESKTOP_1440, 'grid-template-columns'),
    ).toBe('minmax(0, 1fr) 300px');
    expect(
      declaration(RULES, normalLayout, PHONE_320, 'grid-template-columns'),
    ).toBe('1fr');
  });
});
