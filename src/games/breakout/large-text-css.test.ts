import { describe, expect, it } from 'vitest';
import {
  buildElement,
  declaration,
  effectiveDeclarations,
  pixelsAtLeast44,
  readRules,
  type ElementSpec,
  type MediaContext,
} from '../snake/large-text-css-helpers';

/**
 * Read-only CSS contract for the Breakout view at large / xlarge body text
 * scale (Issue #2399).
 *
 * The Breakout stylesheet keeps its normal 16px rules untouched, while at
 * `large` / `xlarge` the HUD, side panel, hints, touch hint, status rows,
 * difficulty selector and ready / level-clear / finished overlays
 * reflow inside the 320px shell. Overlays become viewport-level scrollers on
 * narrow or short viewports so start / continue / restart / settlement actions
 * stay fully visible, actions stack into one column and every key control
 * keeps a 44px hit target. Canvas size, rules, copy and storage keys are not
 * part of the CSS contract.
 */
const RULES = readRules(
  'src/styles/app.css',
  'src/games/achievement-settlement.css',
  'src/games/challenge-settlement.css',
  'src/games/report-save-action.css',
  'src/games/breakout/breakout.css',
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
const WIDE_SHORT_1440: MediaContext = {
  width: 1440,
  height: 700,
  hover: 'hover',
  pointer: 'fine',
};
const SCALES = ['large', 'xlarge'] as const;
type Scale = (typeof SCALES)[number];
const ALL_SCALES = ['normal', ...SCALES] as const;

function expectPinnedSelector(
  selector: string,
  declarations: readonly (readonly [string, string])[],
  media: 'none' | 'any' = 'none',
) {
  const matches = RULES.filter(
    (rule) =>
      rule.selectors.includes(selector) &&
      (media === 'any' ? rule.media !== null : rule.media === null),
  );
  expect(matches, selector).toHaveLength(1);
  const rule = matches[0];
  if (rule === undefined) {
    return;
  }
  const values = new Map(rule.declarations);
  for (const [property, value] of declarations) {
    expect(values.get(property), `${selector} ${property}`).toBe(value);
  }
}

function chain(
  scale: string,
  nodes: readonly ElementSpec[],
  status = 'ready',
  attributes: Readonly<Record<string, string>> = {},
) {
  return buildElement(scale, [
    ['div', ['view', 'view--game']],
    ['section', ['breakout-game'], { 'data-status': status, ...attributes }],
    ...nodes,
  ]);
}

const stage: ElementSpec = ['div', ['breakout-stage'], { 'data-testid': 'breakout-stage' }];
const overlay: ElementSpec = ['div', ['breakout-overlay'], { 'data-testid': 'overlay' }];
const overlayCard: ElementSpec = ['div', ['breakout-overlay-card']];
const overlayActions: ElementSpec = [
  'div',
  ['breakout-overlay-actions'],
  { 'data-testid': 'overlay-actions' },
];
const panel: ElementSpec = ['aside', ['breakout-panel']];
const difficultyButton: ElementSpec = [
  'button',
  ['button', 'button--ghost', 'breakout-difficulty__button'],
];

function overlayElement(scale: string, status = 'ready') {
  return chain(scale, [stage, overlay], status);
}

function actionButton(scale: string, status = 'gameover') {
  return chain(
    scale,
    [
      stage,
      overlay,
      overlayCard,
      overlayActions,
      ['button', ['button', 'button--primary']],
    ],
    status,
  );
}

describe('Breakout large-text CSS contract', () => {
  it('leaves the normal 16px layout, overlay and action rules unchanged', () => {
    for (const context of [PHONE_320, DESKTOP_1440]) {
      const layout = effectiveDeclarations(
        RULES,
        chain('normal', [['div', ['breakout-layout']]]),
        context,
      );
      expect(layout.get('grid-template-columns'), `${context.width}`).toBe(
        context.width <= 860
          ? '1fr'
          : 'minmax(0, 560px) 300px',
      );

      const overlayRules = effectiveDeclarations(
        RULES,
        overlayElement('normal'),
        context,
      );
      expect(overlayRules.get('position'), `${context.width}`).toBe('absolute');
      expect(overlayRules.get('display'), `${context.width}`).toBe('grid');
      expect(overlayRules.get('overflow-y'), `${context.width}`).toBeUndefined();

      expect(
        effectiveDeclarations(
          RULES,
          chain('normal', [stage, overlay, overlayCard]),
          context,
        ).get('max-width'),
        `${context.width} overlay card`,
      ).toBe('320px');
    }

    expect(
      declaration(
        RULES,
        chain('normal', [stage, overlay, overlayCard, overlayActions]),
        DESKTOP_1440,
        'grid-template-columns',
      ),
    ).toBe('minmax(0, 1fr)');

    for (const scale of ALL_SCALES) {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const stageRules = effectiveDeclarations(
          RULES,
          chain(scale, [stage]),
          context,
        );
        expect(stageRules.get('aspect-ratio'), `${scale} ${context.width}`).toBe(
          '2 / 3',
        );
        expect(stageRules.get('width'), `${scale} ${context.width}`).toBe(
          context.width <= 860
            ? 'min(100%, clamp(240px, 46dvh, 420px))'
            : 'min(100%, clamp(240px, 44dvh, 430px))',
        );
        const canvas = effectiveDeclarations(
          RULES,
          chain(scale, [
            stage,
            ['div', ['breakout-board']],
            ['canvas', []],
          ]),
          context,
        );
        expect(
          canvas.get('width')?.startsWith('100%'),
          `${scale} ${context.width} canvas width`,
        ).toBe(true);
        expect(
          canvas.get('height')?.startsWith('100%'),
          `${scale} ${context.width} canvas height`,
        ).toBe(true);
        expect(
          declaration(RULES, chain(scale, [stage]), context, 'min-width'),
        ).toBeUndefined();
      }
    }

    const normalDifficulty = effectiveDeclarations(
      RULES,
      chain('normal', [panel, ['div', ['breakout-difficulty']], difficultyButton]),
      PHONE_320,
    );
    expect(normalDifficulty.get('font-size')).toBe('0.82rem');
    expect(normalDifficulty.get('min-height')).toBe('44px');
    expect(normalDifficulty.get('height')).toBeUndefined();
    expect(normalDifficulty.get('overflow-wrap')).toBeUndefined();
  });

  it.each(SCALES)(
    'wraps the %s HUD, panel, rows, hints and difficulty selector at 320x640 and 1440x1000',
    (scale: Scale) => {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const layoutContainer = effectiveDeclarations(
          RULES,
          chain(scale, [['div', ['breakout-layout']]]),
          context,
        );
        expect(
          layoutContainer.get('min-width'),
          `${context.width} layout container`,
        ).toBe('0');
        expect(
          layoutContainer.get('max-width'),
          `${context.width} layout container`,
        ).toBe('100%');

        const layout = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['breakout-layout']],
            ['div', ['breakout-main']],
          ]),
          context,
        );
        expect(layout.get('min-width')).toBe('0');
        expect(layout.get('max-width')).toBe('100%');

        const hud = effectiveDeclarations(
          RULES,
          chain(scale, [['dl', ['breakout-hud']]]),
          context,
        );
        expect(hud.get('flex-wrap')).toBe('wrap');
        expect(hud.get('min-width')).toBe('0');
        expect(hud.get('max-width')).toBe('100%');

        const statBox = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['dl', ['breakout-hud']],
            ['div', ['breakout-stat']],
          ]),
          context,
        );
        expect(statBox.get('min-width'), `${context.width} stat box`).toBe('0');
        expect(statBox.get('max-width'), `${context.width} stat box`).toBe(
          '100%',
        );

        const stat = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['dl', ['breakout-hud']],
            ['div', ['breakout-stat']],
            ['dt', []],
          ]),
          context,
        );
        expect(stat.get('min-width')).toBe('0');
        expect(stat.get('max-width')).toBe('100%');
        expect(stat.get('white-space')).toBe('normal');
        expect(stat.get('overflow-wrap')).toBe('anywhere');

        const dd = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['dl', ['breakout-hud']],
            ['div', ['breakout-stat']],
            ['dd', []],
          ]),
          context,
        );
        expect(dd.get('white-space')).toBe('normal');
        expect(dd.get('overflow-wrap')).toBe('anywhere');
        expect(dd.get('font-size'), `${context.width} dd font-size`).toMatch(
          /rem$/,
        );

        const panelRules = effectiveDeclarations(
          RULES,
          chain(scale, [panel]),
          context,
        );
        expect(panelRules.get('grid-template-columns')).toBe('minmax(0, 1fr)');
        expect(panelRules.get('min-width')).toBe('0');
        expect(panelRules.get('max-width')).toBe('100%');

        const row = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['p', ['breakout-row']]]),
          context,
        );
        expect(row.get('flex-wrap')).toBe('wrap');
        expect(row.get('overflow-wrap')).toBe('anywhere');

        const strong = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['p', ['breakout-row']], ['strong', []]]),
          context,
        );
        expect(strong.get('white-space')).toBe('normal');
        expect(strong.get('overflow-wrap')).toBe('anywhere');

        for (const classes of [['breakout-hint'], ['breakout-touch-hint']]) {
          const hint = effectiveDeclarations(
            RULES,
            chain(scale, [
              panel,
              [
                'p',
                classes,
                {
                  'data-testid':
                    classes[0] === 'breakout-hint' ? 'gamepad-hint' : 'touch-hint',
                },
              ],
            ]),
            context,
          );
          expect(hint.get('white-space'), classes[0]).toBe('normal');
          expect(hint.get('overflow-wrap'), classes[0]).toBe('anywhere');
          expect(hint.get('font-size'), classes[0]).toMatch(/rem$/);
        }

        const difficulty = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['div', ['breakout-difficulty']]]),
          context,
        );
        expect(difficulty.get('min-width')).toBe('0');
        expect(difficulty.get('max-width')).toBe('100%');

        const difficultySelector = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['div', ['breakout-difficulty-selector']]]),
          context,
        );
        expect(difficultySelector.get('min-width')).toBe('0');
        expect(difficultySelector.get('max-width')).toBe('100%');

        const button = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['div', ['breakout-difficulty']], difficultyButton]),
          context,
        );
        expect(button.get('height')).toBe('auto');
        expect(button.get('white-space')).toBe('normal');
        expect(button.get('overflow-wrap')).toBe('anywhere');
        expect(button.get('line-height')).toBe('1.3');
        expect(button.get('font-size')).toMatch(/rem$/);
        expect(pixelsAtLeast44(button.get('min-width'))).toBeGreaterThanOrEqual(
          44,
        );
        expect(pixelsAtLeast44(button.get('min-height'))).toBeGreaterThanOrEqual(
          44,
        );
      }
    },
  );

  it.each(SCALES)(
    'turns the %s overlay into a wrapping scroller and promotes it on narrow or short viewports',
    (scale: Scale) => {
      for (const context of [PHONE_320, DESKTOP_1440, WIDE_SHORT_1440]) {
        const label = `${context.width}x${context.height}`;
        const rules = effectiveDeclarations(
          RULES,
          overlayElement(scale),
          context,
        );
        expect(rules.get('display'), label).toBe('flex');
        expect(rules.get('flex-direction'), label).toBe('column');
        expect(rules.get('align-items'), label).toBe('center');
        expect(rules.get('justify-content'), label).toBe(
          'flex-start',
        );
        expect(rules.get('overflow-x'), label).toBe('hidden');
        expect(rules.get('overflow-y'), label).toBe('auto');
        expect(rules.get('overscroll-behavior'), label).toBe(
          'contain',
        );
        expect(rules.get('max-width'), label).toBe('100%');
        const promoted = context.width <= 860 || context.height <= 720;
        expect(rules.get('position'), label).toBe(
          promoted ? 'fixed' : 'absolute',
        );
        if (promoted) {
          expect(rules.get('inset'), label).toBe('0');
          expect(rules.get('z-index'), label).toBe('40');
          expect(rules.get('padding'), label).toBe('12px');
        }
      }

      const hidden = chain(scale, [
        stage,
        ['div', ['breakout-overlay'], { hidden: '' }],
      ]);
      for (const context of [PHONE_320, DESKTOP_1440]) {
        expect(
          declaration(RULES, hidden, context, 'display'),
          `hidden ${context.width}`,
        ).toBe('none');
      }

      for (const context of [PHONE_320, DESKTOP_1440]) {
        const card = effectiveDeclarations(
          RULES,
          chain(scale, [stage, overlay, overlayCard]),
          context,
        );
        expect(card.get('width')).toBe('100%');
        expect(card.get('min-width')).toBe('0');
        expect(card.get('max-width')).toBe('min(100%, 20rem)');
        expect(card.get('margin-block')).toBe('auto');
        expect(card.get('overflow-wrap')).toBe('anywhere');

        for (const [tag, classes] of [
          ['h2', []],
          ['p', ['breakout-overlay-body']],
          ['p', ['breakout-overlay-score']],
        ] as const) {
          const copy = effectiveDeclarations(
            RULES,
            chain(scale, [stage, overlay, overlayCard, [tag, classes]]),
            context,
          );
          expect(copy.get('white-space'), `${tag}.${classes}`).toBe('normal');
          expect(copy.get('overflow-wrap'), `${tag}.${classes}`).toBe(
            'anywhere',
          );
          expect(copy.get('min-width'), `${tag}.${classes}`).toBe('0');
        }
      }
    },
  );

  it.each(SCALES)(
    'stacks the %s overlay actions and keeps 44px targets',
    (scale: Scale) => {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const actions = effectiveDeclarations(
          RULES,
          chain(scale, [stage, overlay, overlayCard, overlayActions]),
          context,
        );
        expect(actions.get('grid-template-columns')).toBe('minmax(0, 1fr)');
        expect(actions.get('justify-items')).toBe('stretch');
        expect(actions.get('align-items')).toBe('stretch');
        expect(actions.get('min-width')).toBe('0');
        expect(actions.get('max-width')).toBe('100%');

        const button = effectiveDeclarations(
          RULES,
          actionButton(scale),
          context,
        );
        expect(button.get('width')).toBe('100%');
        expect(button.get('height')).toBe('auto');
        expect(button.get('white-space')).toBe('normal');
        expect(button.get('overflow-wrap')).toBe('anywhere');
        expect(button.get('line-height')).toBe('1.3');
        expect(button.get('text-align')).toBe('center');
        expect(pixelsAtLeast44(button.get('min-width'))).toBeGreaterThanOrEqual(
          44,
        );
        expect(pixelsAtLeast44(button.get('min-height'))).toBeGreaterThanOrEqual(
          44,
        );

        const saveButton = effectiveDeclarations(
          RULES,
          chain(scale, [
            stage,
            overlay,
            overlayCard,
            overlayActions,
            [
              'button',
              ['button', 'report-save-action__button'],
            ],
          ]),
          context,
        );
        expect(saveButton.get('width')).toBe('100%');
        expect(saveButton.get('height')).toBe('auto');
        expect(pixelsAtLeast44(saveButton.get('min-height'))).toBeGreaterThanOrEqual(
          44,
        );

        for (const className of [
          'report-save-action',
          'challenge-settlement',
          'achievement-settlement',
        ]) {
          const block = effectiveDeclarations(
            RULES,
            chain(scale, [
              stage,
              overlay,
              overlayCard,
              overlayActions,
              ['div', [className]],
            ]),
            context,
          );
          expect(block.get('min-width'), className).toBe('0');
          expect(block.get('max-width'), className).toBe('100%');
          expectPinnedSelector(
            `html[data-text-scale="${scale}"] .breakout-overlay-actions .${className}`,
            [
              ['min-width', '0'],
              ['max-width', '100%'],
            ],
          );
        }
      }
    },
  );

  it.each(SCALES)(
    'raises the %s stage above the sticky header while a fixed overlay is open',
    (scale: Scale) => {
      for (const status of ['ready', 'levelclear', 'gameover']) {
        expectPinnedSelector(
          `html[data-text-scale="${scale}"] .breakout-game[data-status="${status}"] .breakout-stage`,
          [['z-index', '30']],
          'any',
        );
        expect(
          declaration(
            RULES,
            chain(scale, [stage], status),
            PHONE_320,
            'z-index',
          ),
          `320 ${status}`,
        ).toBe('30');
      }
      for (const status of ['ready']) {
        expect(
          declaration(
            RULES,
            chain(scale, [stage], status),
            DESKTOP_1440,
            'z-index',
          ),
          `desktop ${status}`,
        ).toBeUndefined();
        expect(
          declaration(
            RULES,
            chain(scale, [stage], status),
            WIDE_SHORT_1440,
            'z-index',
          ),
          `wide-short ${status}`,
        ).toBe('30');
      }
      for (const status of ['levelclear', 'gameover']) {
        expect(
          declaration(
            RULES,
            chain(scale, [stage], status),
            DESKTOP_1440,
            'z-index',
          ),
          `desktop ${status}`,
        ).toBe('30');
      }
      for (const status of ['levelclear', 'gameover']) {
        expect(
          declaration(
            RULES,
            chain(scale, [stage], status),
            WIDE_SHORT_1440,
            'z-index',
          ),
          `wide-short ${status}`,
        ).toBe('30');
      }
    },
  );

  it.each(SCALES)(
    'keeps the %s announcer visually hidden and does not resize the canvas',
    (scale: Scale) => {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const announcer = effectiveDeclarations(
          RULES,
          chain(scale, [
            panel,
            ['p', ['sr-only'], { 'data-testid': 'announcer' }],
          ]),
          context,
        );
        expect(announcer.get('position')).toBe('absolute');
        expect(announcer.get('width')).toBe('1px');
        expect(announcer.get('height')).toBe('1px');
        expect(announcer.get('overflow')).toBe('hidden');

        const board = effectiveDeclarations(
          RULES,
          chain(scale, [stage, ['div', ['breakout-board']]]),
          context,
        );
        expect(board.get('position')).toBe('absolute');
        expect(board.get('inset')).toBe('0');
      }
    },
  );

  it('scopes every adaptation rule to the large / xlarge root with matching tiers', () => {
    const adaptation = readRules('src/games/breakout/breakout.css').filter(
      (rule) =>
        rule.selectors.some((selector) => selector.includes('data-text-scale')),
    );
    expect(adaptation.length).toBeGreaterThan(0);
    for (const rule of adaptation) {
      for (const selector of rule.selectors) {
        expect(selector).toMatch(
          /^html\[data-text-scale="(?:large|xlarge)"\]\s+/,
        );
      }
    }

    const selectorsFor = (tier: Scale): string[] => {
      const prefix = `html[data-text-scale="${tier}"] `;
      return [
        ...new Set(
          readRules('src/games/breakout/breakout.css').flatMap((rule) =>
            rule.selectors
              .filter((selector) => selector.startsWith(prefix))
              .map((selector) => selector.slice(prefix.length)),
          ),
        ),
      ].sort();
    };
    expect(selectorsFor('large')).toEqual(selectorsFor('xlarge'));
  });
});
