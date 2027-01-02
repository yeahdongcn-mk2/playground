import { describe, expect, it } from 'vitest';
import {
  buildElement,
  declaration,
  effectiveDeclarations,
  pixelsAtLeast44,
  readRules,
  type ElementSpec,
  type MediaContext,
} from './large-text-css-helpers';

/**
 * Read-only CSS contract for the Snake view at large / xlarge body text scale
 * (Issue #2399).
 *
 * The Snake stylesheet keeps its normal 16px rules untouched, while at
 * `large` / `xlarge` the HUD, side panel, controls, hints, difficulty
 * selector, ready / paused / settlement overlays, duel HUD / result and
 * announcer reflow inside the 320px shell. Ready / paused overlays join the
 * finished and duel settlement overlays as viewport-level scrollers on narrow
 * or short viewports so the start / continue / restart / settlement actions
 * stay fully visible, action groups stack into one column and every key
 * control keeps a 44px hit target. Canvas size, rules, copy and storage keys
 * are not part of the CSS contract.
 */
const RULES = readRules(
  'src/styles/app.css',
  'src/games/achievement-settlement.css',
  'src/games/challenge-settlement.css',
  'src/games/report-save-action.css',
  'src/games/snake/snake.css',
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

function chain(
  scale: string,
  nodes: readonly ElementSpec[],
  status = 'ready',
  attributes: Readonly<Record<string, string>> = {},
) {
  return buildElement(scale, [
    ['div', ['view', 'view--game']],
    ['section', ['snake-game'], { 'data-status': status, ...attributes }],
    ...nodes,
  ]);
}

const stage: ElementSpec = ['div', ['snake-stage']];
const overlay: ElementSpec = ['div', ['snake-overlay'], { 'data-testid': 'overlay' }];
const overlayCard: ElementSpec = ['div', ['snake-overlay-card']];
const overlayActions: ElementSpec = [
  'div',
  ['snake-overlay-actions'],
  { 'data-testid': 'overlay-actions' },
];
const panel: ElementSpec = ['aside', ['snake-panel']];
const difficultyButton: ElementSpec = [
  'button',
  ['button', 'button--ghost', 'snake-difficulty__button'],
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

function overlayClasses(scale: string, actionsClasses: readonly string[]) {
  return chain(scale, [
    stage,
    overlay,
    overlayCard,
    ['div', ['snake-overlay-actions', ...actionsClasses]],
  ]);
}

function duelResult(
  scale: string,
  nodes: readonly ElementSpec[] = [],
  status = 'gameover',
) {
  return chain(
    scale,
    [
      stage,
      ['div', ['snake-duel-overlay'], { 'data-testid': 'duel-overlay' }],
      ['div', ['snake-duel-result'], { 'data-testid': 'duel-result' }],
      ...nodes,
    ],
    status,
  );
}

/*
 * Several large/xlarge selectors restate bounds the normal tier already
 * provides, so an effective-declaration check alone would stay green if one of
 * those selectors were deleted. Pin the rule declarations as well: every
 * large/xlarge selector named in the contract must keep its own rule, while
 * the product stylesheet stays untouched so the measured bundle bytes do not
 * drift.
 */
const LARGE_TEXT_RULES = {
  'snake-layout': [
    ['min-width', '0'],
    ['max-width', '100%'],
  ],
  'snake-stat': [
    ['min-width', '0'],
    ['max-width', '100%'],
  ],
  'snake-touch': [
    ['min-width', '0'],
    ['max-width', '100%'],
  ],
  'snake-dpad': [
    ['min-width', '0'],
    ['max-width', '100%'],
  ],
  'snake-duel-entry': [
    ['min-width', '0'],
    ['max-width', '100%'],
  ],
  'snake-duel-hud': [
    ['min-width', '0'],
    ['max-width', '100%'],
  ],
  'snake-duel-player-score': [
    ['min-width', '0'],
    ['max-width', '100%'],
    ['white-space', 'normal'],
    ['overflow-wrap', 'anywhere'],
  ],
  'snake-duel-overlay': [
    ['display', 'flex'],
    ['flex-direction', 'column'],
    ['align-items', 'center'],
    ['justify-content', 'flex-start'],
    ['min-width', '0'],
    ['max-width', '100%'],
    ['overflow-x', 'hidden'],
    ['overflow-y', 'auto'],
    ['overscroll-behavior', 'contain'],
  ],
  'snake-duel-result': [
    ['width', '100%'],
    ['min-width', '0'],
    ['max-width', 'min(100%, 20rem)'],
    ['margin-block', 'auto'],
    ['overflow-wrap', 'anywhere'],
  ],
} as const;

type LargeTextRule = keyof typeof LARGE_TEXT_RULES;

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

function expectLargeTextRule(scale: Scale, target: LargeTextRule) {
  expectPinnedSelector(
    `html[data-text-scale="${scale}"] .${target}`,
    LARGE_TEXT_RULES[target],
  );
}

describe('Snake large-text CSS contract', () => {
  it('leaves the normal 16px layout, overlay and action rules unchanged', () => {
    for (const context of [PHONE_320, DESKTOP_1440]) {
      const layout = effectiveDeclarations(
        RULES,
        chain('normal', [['div', ['snake-layout']]]),
        context,
      );
      expect(layout.get('grid-template-columns'), `${context.width}`).toBe(
        context.width <= 860
          ? '1fr'
          : 'minmax(0, 680px) 300px',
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
        ).get('width'),
        `${context.width} overlay card`,
      ).toBe('min(360px, 100%)');
    }

    expect(
      declaration(
        RULES,
        overlayClasses('normal', ['snake-overlay-actions--split']),
        DESKTOP_1440,
        'grid-template-columns',
      ),
    ).toBe('repeat(2, minmax(0, 1fr))');
    expect(
      declaration(
        RULES,
        overlayClasses('normal', ['snake-overlay-actions--resume']),
        DESKTOP_1440,
        'grid-template-columns',
      ),
    ).toBe('repeat(2, minmax(0, 1fr))');

    for (const scale of ALL_SCALES) {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const stageRules = effectiveDeclarations(
          RULES,
          chain(scale, [stage]),
          context,
        );
        expect(stageRules.get('width'), `${scale} ${context.width}`).toBe(
          '100%',
        );
        expect(stageRules.get('aspect-ratio'), `${scale} ${context.width}`).toBe(
          '1',
        );
        const canvas = effectiveDeclarations(
          RULES,
          chain(scale, [
            stage,
            ['div', ['snake-board']],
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

    // The normal difficulty control keeps its compact rem sizing.
    const normalDifficulty = effectiveDeclarations(
      RULES,
      chain('normal', [panel, ['div', ['snake-difficulty']], difficultyButton]),
      PHONE_320,
    );
    expect(normalDifficulty.get('font-size')).toBe('0.82rem');
    expect(normalDifficulty.get('min-height')).toBe('44px');
    expect(normalDifficulty.get('height')).toBeUndefined();
    expect(normalDifficulty.get('overflow-wrap')).toBeUndefined();
  });

  it.each(SCALES)(
    'wraps the %s HUD, panel, controls and difficulty selector at 320x640 and 1440x1000',
    (scale: Scale) => {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const layout = effectiveDeclarations(
          RULES,
          chain(scale, [['div', ['snake-layout']]]),
          context,
        );
        expect(layout.get('min-width'), `${context.width} layout`).toBe('0');
        expect(layout.get('max-width'), `${context.width} layout`).toBe('100%');

        const main = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['snake-layout']],
            ['div', ['snake-main']],
          ]),
          context,
        );
        expect(main.get('min-width'), `${context.width} main`).toBe('0');
        expect(main.get('max-width'), `${context.width} main`).toBe('100%');

        const hud = effectiveDeclarations(
          RULES,
          chain(scale, [['dl', ['snake-hud']]]),
          context,
        );
        expect(hud.get('flex-wrap')).toBe('wrap');
        expect(hud.get('min-width')).toBe('0');
        expect(hud.get('max-width')).toBe('100%');

        const stat = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['dl', ['snake-hud']],
            ['div', ['snake-stat']],
          ]),
          context,
        );
        expect(stat.get('min-width'), `${context.width} stat`).toBe('0');
        expect(stat.get('max-width'), `${context.width} stat`).toBe('100%');

        const statLabel = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['dl', ['snake-hud']],
            ['div', ['snake-stat']],
            ['dt', []],
          ]),
          context,
        );
        expect(statLabel.get('min-width')).toBe('0');
        expect(statLabel.get('max-width')).toBe('100%');
        expect(statLabel.get('white-space')).toBe('normal');
        expect(statLabel.get('overflow-wrap')).toBe('anywhere');

        const dd = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['dl', ['snake-hud']],
            ['div', ['snake-stat']],
            ['dd', []],
          ]),
          context,
        );
        expect(dd.get('white-space')).toBe('normal');
        expect(dd.get('overflow-wrap')).toBe('anywhere');
        // Font sizes stay rem-based so the root scale keeps driving them.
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
          chain(scale, [panel, ['p', ['snake-row']]]),
          context,
        );
        expect(row.get('flex-wrap')).toBe('wrap');
        expect(row.get('overflow-wrap')).toBe('anywhere');

        const strong = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['p', ['snake-row']], ['strong', []]]),
          context,
        );
        expect(strong.get('white-space')).toBe('normal');
        expect(strong.get('overflow-wrap')).toBe('anywhere');

        const hint = effectiveDeclarations(
          RULES,
          chain(scale, [
            panel,
            ['p', ['snake-hint'], { 'data-testid': 'gamepad-hint' }],
          ]),
          context,
        );
        expect(hint.get('white-space')).toBe('normal');
        expect(hint.get('overflow-wrap')).toBe('anywhere');
        expect(hint.get('font-size')).toMatch(/rem$/);

        const difficulty = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['div', ['snake-difficulty']]]),
          context,
        );
        expect(difficulty.get('min-width')).toBe('0');
        expect(difficulty.get('max-width')).toBe('100%');

        const difficultySelector = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['div', ['snake-difficulty-selector']]]),
          context,
        );
        expect(difficultySelector.get('min-width')).toBe('0');
        expect(difficultySelector.get('max-width')).toBe('100%');

        const button = effectiveDeclarations(
          RULES,
          chain(scale, [panel, ['div', ['snake-difficulty']], difficultyButton]),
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

        const touch = effectiveDeclarations(
          RULES,
          chain(scale, [['div', ['snake-touch']]]),
          context,
        );
        expect(touch.get('min-width'), `${context.width} touch`).toBe('0');
        expect(touch.get('max-width'), `${context.width} touch`).toBe('100%');

        const dpad = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['snake-touch']],
            ['div', ['snake-dpad']],
          ]),
          context,
        );
        expect(dpad.get('min-width'), `${context.width} dpad`).toBe('0');
        expect(dpad.get('max-width'), `${context.width} dpad`).toBe('100%');
      }

      for (const target of [
        'snake-layout',
        'snake-stat',
        'snake-touch',
        'snake-dpad',
      ] as const) {
        expectLargeTextRule(scale, target);
      }

      const dpadKey = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['div', ['snake-touch']],
          ['div', ['snake-dpad']],
          ['button', ['snake-key']],
        ]),
        PHONE_320,
      );
      expect(pixelsAtLeast44(dpadKey.get('min-width'))).toBeGreaterThanOrEqual(44);
      expect(pixelsAtLeast44(dpadKey.get('min-height'))).toBeGreaterThanOrEqual(
        44,
      );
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
        ['div', ['snake-overlay'], { hidden: '' }],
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
          ['p', ['snake-overlay-body']],
          ['p', ['snake-overlay-score']],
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
    'stacks the %s overlay action groups and keeps 44px targets',
    (scale: Scale) => {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        for (const actionsClasses of [
          [],
          ['snake-overlay-actions--split'],
          ['snake-overlay-actions--resume'],
        ]) {
          const actions = effectiveDeclarations(
            RULES,
            overlayClasses(scale, actionsClasses),
            context,
          );
          expect(
            actions.get('grid-template-columns'),
            `${actionsClasses.join(' ')} ${context.width}`,
          ).toBe('minmax(0, 1fr)');
          expect(actions.get('justify-items')).toBe('stretch');
          expect(actions.get('align-items')).toBe('stretch');
          expect(actions.get('min-width')).toBe('0');
          expect(actions.get('max-width')).toBe('100%');
        }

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
            `html[data-text-scale="${scale}"] .snake-overlay-actions .${className}`,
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
      for (const status of ['ready', 'paused', 'gameover', 'won']) {
        expectPinnedSelector(
          `html[data-text-scale="${scale}"] .snake-game[data-status="${status}"] .snake-stage`,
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
      for (const status of ['ready', 'paused']) {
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
      for (const status of ['gameover', 'won']) {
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
      for (const status of ['gameover', 'won']) {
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
    'wraps the %s duel HUD / result and keeps its actions tappable',
    (scale: Scale) => {
      for (const context of [PHONE_320, DESKTOP_1440]) {
        const duelOverlay = effectiveDeclarations(
          RULES,
          chain(
            scale,
            [
              stage,
              ['div', ['snake-duel-overlay'], { 'data-testid': 'duel-overlay' }],
            ],
            'gameover',
          ),
          context,
        );
        expect(
          duelOverlay.get('display'),
          `${context.width} duel overlay display`,
        ).toBe('flex');
        expect(
          duelOverlay.get('flex-direction'),
          `${context.width} duel overlay flex-direction`,
        ).toBe('column');
        expect(
          duelOverlay.get('align-items'),
          `${context.width} duel overlay align-items`,
        ).toBe('center');
        expect(
          duelOverlay.get('justify-content'),
          `${context.width} duel overlay justify-content`,
        ).toBe('flex-start');
        expect(
          duelOverlay.get('min-width'),
          `${context.width} duel overlay min-width`,
        ).toBe('0');
        expect(
          duelOverlay.get('max-width'),
          `${context.width} duel overlay max-width`,
        ).toBe('100%');
        expect(
          duelOverlay.get('overflow-x'),
          `${context.width} duel overlay overflow-x`,
        ).toBe('hidden');
        expect(
          duelOverlay.get('overflow-y'),
          `${context.width} duel overlay overflow-y`,
        ).toBe('auto');
        expect(
          duelOverlay.get('overscroll-behavior'),
          `${context.width} duel overlay overscroll-behavior`,
        ).toBe('contain');

        const entry = effectiveDeclarations(
          RULES,
          chain(scale, [['div', ['snake-duel-entry']]]),
          context,
        );
        expect(entry.get('min-width'), `${context.width} duel entry`).toBe('0');
        expect(entry.get('max-width'), `${context.width} duel entry`).toBe(
          '100%',
        );

        const duelHud = effectiveDeclarations(
          RULES,
          chain(scale, [['div', ['snake-duel-hud']]]),
          context,
        );
        expect(duelHud.get('min-width'), `${context.width} duel hud`).toBe('0');
        expect(duelHud.get('max-width'), `${context.width} duel hud`).toBe(
          '100%',
        );

        const player = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['snake-duel-hud'], { 'data-testid': 'duel-hud' }],
            [
              'div',
              ['snake-duel-player', 'snake-duel-player--p1'],
              { 'data-testid': 'duel-player1' },
            ],
          ]),
          context,
        );
        expect(player.get('min-width')).toBe('0');
        expect(player.get('max-width')).toBe('100%');

        const label = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['snake-duel-hud']],
            ['div', ['snake-duel-player']],
            ['span', ['snake-duel-player-label']],
          ]),
          context,
        );
        expect(label.get('white-space')).toBe('normal');
        expect(label.get('overflow-wrap')).toBe('anywhere');

        const score = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['snake-duel-hud']],
            ['div', ['snake-duel-player']],
            ['span', ['snake-duel-player-score']],
          ]),
          context,
        );
        expect(score.get('min-width'), `${context.width} score`).toBe('0');
        expect(score.get('max-width'), `${context.width} score`).toBe('100%');
        expect(score.get('white-space'), `${context.width} score`).toBe('normal');
        expect(score.get('overflow-wrap'), `${context.width} score`).toBe(
          'anywhere',
        );

        const result = effectiveDeclarations(RULES, duelResult(scale), context);
        expect(result.get('width'), `${context.width} result`).toBe('100%');
        expect(result.get('min-width'), `${context.width} result`).toBe('0');
        expect(result.get('max-width'), `${context.width} result`).toBe(
          'min(100%, 20rem)',
        );
        expect(result.get('margin-block'), `${context.width} result`).toBe(
          'auto',
        );
        expect(result.get('overflow-wrap'), `${context.width} result`).toBe(
          'anywhere',
        );

        const title = effectiveDeclarations(
          RULES,
          duelResult(scale, [['h2', ['snake-duel-result-title']]]),
          context,
        );
        expect(title.get('white-space')).toBe('normal');
        expect(title.get('overflow-wrap')).toBe('anywhere');

        const actions = effectiveDeclarations(
          RULES,
          duelResult(scale, [['div', ['snake-duel-actions']]]),
          context,
        );
        expect(actions.get('grid-template-columns')).toBe('minmax(0, 1fr)');
        expect(actions.get('min-width')).toBe('0');
        expect(actions.get('max-width')).toBe('100%');
        expect(actions.get('overflow-wrap')).toBe('anywhere');

        for (const [tag, classes] of [
          ['button', ['snake-duel-play-again']],
          ['button', ['snake-duel-back-to-lobby']],
          ['button', ['snake-duel-pause']],
          ['button', ['snake-duel-restart']],
          ['button', ['snake-duel-start']],
        ] as const) {
          const button = effectiveDeclarations(
            RULES,
            duelResult(scale, [['div', ['snake-duel-actions']], [tag, classes]]),
            context,
          );
          expect(
            pixelsAtLeast44(button.get('min-width')),
            `${classes.join(' ')} min-width`,
          ).toBeGreaterThanOrEqual(44);
          expect(
            pixelsAtLeast44(button.get('min-height')),
            `${classes.join(' ')} min-height`,
          ).toBeGreaterThanOrEqual(44);
          expect(button.get('height'), `${classes.join(' ')} height`).toBe(
            'auto',
          );
          expect(
            button.get('white-space'),
            `${classes.join(' ')} white-space`,
          ).toBe('normal');
        }

        const hiddenDuel = chain(
          scale,
          [
            stage,
            ['div', ['snake-duel-overlay'], { 'data-testid': 'duel-overlay', hidden: '' }],
          ],
          'gameover',
        );
        expect(
          declaration(RULES, hiddenDuel, context, 'display'),
          `${context.width} hidden duel overlay`,
        ).toBe('none');
      }

      for (const target of [
        'snake-duel-entry',
        'snake-duel-hud',
        'snake-duel-player-score',
        'snake-duel-overlay',
        'snake-duel-result',
      ] as const) {
        expectLargeTextRule(scale, target);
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
          chain(scale, [stage, ['div', ['snake-board']]]),
          context,
        );
        expect(board.get('position')).toBe('absolute');
        expect(board.get('inset')).toBe('0');
      }
    },
  );

  it('scopes every adaptation rule to the large / xlarge root with matching tiers', () => {
    const adaptation = readRules('src/games/snake/snake.css').filter((rule) =>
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
          readRules('src/games/snake/snake.css').flatMap((rule) =>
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
