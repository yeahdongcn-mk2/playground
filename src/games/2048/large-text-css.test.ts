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
 * Read-only CSS contract for the 2048 view at large / xlarge body text scale
 * (Issue #2399).
 *
 * The 2048 stylesheet keeps every normal 16px rule untouched, while at
 * `large` / `xlarge` its HUD, side panel, rows, hints, difficulty selector and
 * overlays reflow inside the 320px shell. Ready and finished overlays become
 * viewport-level scrollers on narrow / short viewports so the primary action
 * stays fully in the 320x640 viewport, cards stop using the fixed 320px cap,
 * actions stack into one column and every key control keeps a 44px hit
 * target. Canvas size, rules, copy and storage keys are not part of the CSS
 * contract.
 */
const RULES = readRules(
  'src/styles/app.css',
  'src/games/achievement-settlement.css',
  'src/games/challenge-settlement.css',
  'src/games/report-save-action.css',
  'src/games/2048/2048.css',
);

const PHONE_320: MediaContext = {
  width: 320,
  height: 640,
  hover: 'hover',
  pointer: 'fine',
};
const TABLET_800: MediaContext = {
  width: 800,
  height: 900,
  hover: 'hover',
  pointer: 'fine',
};
const DESKTOP_1440: MediaContext = {
  width: 1440,
  height: 1000,
  hover: 'hover',
  pointer: 'fine',
};
const SCALES = ['large', 'xlarge'] as const;
type Scale = (typeof SCALES)[number];

function chain(
  scale: string,
  nodes: readonly ElementSpec[],
  status = 'ready',
  attributes: Readonly<Record<string, string>> = {},
) {
  return buildElement(scale, [
    ['div', ['view', 'view--game']],
    ['section', ['game-2048'], { 'data-status': status, ...attributes }],
    ...nodes,
  ]);
}

const stage: ElementSpec = ['div', ['game-2048-stage']];
const overlay: ElementSpec = ['div', ['game-2048-overlay']];
const overlayCard: ElementSpec = ['div', ['game-2048-overlay-card']];
const overlayActions: ElementSpec = ['div', ['game-2048-overlay-actions']];

function overlayElement(
  scale: string,
  status = 'ready',
  attributes: Readonly<Record<string, string>> = {},
) {
  return chain(scale, [stage, overlay], status, attributes);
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

describe('2048 large-text CSS contract', () => {
  it.each(SCALES)(
    'promotes ready overlays to viewport-level scrollers at %s on 320x640 and keeps desktop scrolling',
    (scale: Scale) => {
      const ready = overlayElement(scale);
      const phone = effectiveDeclarations(RULES, ready, PHONE_320);
      expect(phone.get('position')).toBe('fixed');
      expect(phone.get('inset')).toBe('0');
      expect(phone.get('z-index')).toBe('40');
      expect(phone.get('padding')).toBe('12px');
      expect(phone.get('display')).toBe('flex');
      expect(phone.get('flex-direction')).toBe('column');
      expect(phone.get('align-items')).toBe('center');
      expect(phone.get('justify-content')).toBe('flex-start');
      expect(phone.get('overflow-x')).toBe('hidden');
      expect(phone.get('overflow-y')).toBe('auto');
      expect(phone.get('overscroll-behavior')).toBe('contain');
      expect(phone.get('min-width')).toBe('0');
      expect(phone.get('max-width')).toBe('100%');

      const desktop = effectiveDeclarations(RULES, ready, DESKTOP_1440);
      expect(desktop.get('position')).toBe('absolute');
      expect(desktop.get('display')).toBe('flex');
      expect(desktop.get('overflow-y')).toBe('auto');
      expect(desktop.get('overflow-x')).toBe('hidden');
      expect(desktop.get('min-width')).toBe('0');
      expect(desktop.get('max-width')).toBe('100%');

      const hidden = chain(
        scale,
        [stage, ['div', ['game-2048-overlay'], { hidden: '' }]],
      );
      expect(declaration(RULES, hidden, PHONE_320, 'display')).toBe('none');
    },
  );

  it.each(SCALES)(
    'keeps the stage above the sticky header for fixed overlays at %s on 320x640',
    (scale: Scale) => {
      for (const status of ['loading', 'ready', 'paused', 'gameover']) {
        expect(
          declaration(RULES, chain(scale, [stage], status), PHONE_320, 'z-index'),
          status,
        ).toBe('30');
        expect(
          declaration(
            RULES,
            chain(scale, [stage], status),
            PHONE_320,
            'touch-action',
          ),
          status,
        ).toBe('pan-y');
      }
      expect(
        declaration(RULES, chain(scale, [stage], 'playing'), PHONE_320, 'z-index'),
      ).toBeUndefined();
      expect(
        declaration(
          RULES,
          chain(scale, [stage], 'playing'),
          PHONE_320,
          'touch-action',
        ),
      ).toBe('none');
    },
  );

  it.each(SCALES)(
    'lets the %s overlay card and copy wrap instead of using the fixed 320px cap',
    (scale: Scale) => {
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

        const body = effectiveDeclarations(
          RULES,
          chain(scale, [
            stage,
            overlay,
            overlayCard,
            ['p', ['game-2048-overlay-body']],
          ]),
          context,
        );
        expect(body.get('white-space')).toBe('normal');
        expect(body.get('overflow-wrap')).toBe('anywhere');
        expect(body.get('min-width')).toBe('0');
        expect(body.get('max-width')).toBe('100%');

        const score = effectiveDeclarations(
          RULES,
          chain(scale, [
            stage,
            overlay,
            overlayCard,
            ['p', ['game-2048-overlay-score']],
          ]),
          context,
        );
        expect(score.get('white-space')).toBe('normal');
        expect(score.get('overflow-wrap')).toBe('anywhere');
        expect(score.get('min-width')).toBe('0');
        expect(score.get('max-width')).toBe('100%');

        const heading = effectiveDeclarations(
          RULES,
          chain(scale, [stage, overlay, overlayCard, ['h2', []]]),
          context,
        );
        expect(heading.get('overflow-wrap')).toBe('anywhere');
        expect(heading.get('min-width')).toBe('0');
        expect(heading.get('max-width')).toBe('100%');
      }
    },
  );

  it.each(SCALES)(
    'stacks the %s finished and resumable action rows and keeps 44px targets',
    (scale: Scale) => {
      const finished = chain(
        scale,
        [stage, overlay, overlayCard, overlayActions],
        'gameover',
      );
      expect(
        declaration(RULES, finished, PHONE_320, 'grid-template-columns'),
      ).toBe('minmax(0, 1fr)');
      expect(
        declaration(RULES, finished, DESKTOP_1440, 'grid-template-columns'),
      ).toBe('minmax(0, 1fr)');

      const resumable = chain(
        scale,
        [stage, overlay, overlayCard, overlayActions],
        'ready',
        { 'data-run-save': 'resume' },
      );
      expect(
        declaration(RULES, resumable, PHONE_320, 'grid-template-columns'),
      ).toBe('minmax(0, 1fr)');

      const finishedActions = effectiveDeclarations(RULES, finished, PHONE_320);
      expect(finishedActions.get('min-width')).toBe('0');
      expect(finishedActions.get('max-width')).toBe('100%');
      expect(finishedActions.get('justify-items')).toBe('stretch');
      expect(finishedActions.get('align-items')).toBe('stretch');
      expect(finishedActions.get('overflow-wrap')).toBe('anywhere');

      for (const settlement of [
        'report-save-action',
        'challenge-settlement',
        'achievement-settlement',
      ] as const) {
        const wrapper = effectiveDeclarations(
          RULES,
          chain(
            scale,
            [stage, overlay, overlayCard, overlayActions, ['div', [settlement]]],
            'gameover',
          ),
          PHONE_320,
        );
        expect(wrapper.get('min-width'), settlement).toBe('0');
        expect(wrapper.get('max-width'), settlement).toBe('100%');
      }

      const button = effectiveDeclarations(
        RULES,
        actionButton(scale, 'gameover'),
        PHONE_320,
      );
      expect(button.get('width')).toBe('100%');
      expect(button.get('max-width')).toBe('100%');
      expect(button.get('height')).toBe('auto');
      expect(button.get('white-space')).toBe('normal');
      expect(button.get('overflow-wrap')).toBe('anywhere');
      expect(button.get('line-height')).toBe('1.3');
      expect(button.get('text-align')).toBe('center');
      expect(pixelsAtLeast44(button.get('min-width'))).toBeGreaterThanOrEqual(44);
      expect(pixelsAtLeast44(button.get('min-height'))).toBeGreaterThanOrEqual(44);

      const reportButton = effectiveDeclarations(
        RULES,
        chain(
          scale,
          [
            stage,
            overlay,
            overlayCard,
            overlayActions,
            ['div', ['report-save-action']],
            ['button', ['button', 'button--ghost', 'report-save-action__button']],
          ],
          'gameover',
        ),
        PHONE_320,
      );
      expect(reportButton.get('width')).toBe('100%');
      expect(reportButton.get('max-width')).toBe('100%');
      expect(reportButton.get('height')).toBe('auto');
      expect(reportButton.get('white-space')).toBe('normal');
      expect(reportButton.get('overflow-wrap')).toBe('anywhere');
      expect(reportButton.get('line-height')).toBe('1.3');
      expect(reportButton.get('text-align')).toBe('center');
      expect(pixelsAtLeast44(reportButton.get('min-width'))).toBeGreaterThanOrEqual(44);
      expect(pixelsAtLeast44(reportButton.get('min-height'))).toBeGreaterThanOrEqual(44);

      const challengeButton = effectiveDeclarations(
        RULES,
        chain(
          scale,
          [
            stage,
            overlay,
            overlayCard,
            overlayActions,
            ['div', ['challenge-settlement']],
            ['div', ['challenge-settlement__actions']],
            [
              'button',
              ['button', 'button--ghost', 'challenge-settlement__button'],
            ],
          ],
          'gameover',
        ),
        PHONE_320,
      );
      expect(challengeButton.get('width')).toBe('100%');
      expect(challengeButton.get('max-width')).toBe('100%');
      expect(challengeButton.get('white-space')).toBe('normal');
      expect(challengeButton.get('overflow-wrap')).toBe('anywhere');
      expect(challengeButton.get('height')).toBe('auto');
      expect(challengeButton.get('line-height')).toBe('1.3');
      expect(challengeButton.get('text-align')).toBe('center');
      expect(pixelsAtLeast44(challengeButton.get('min-width'))).toBeGreaterThanOrEqual(44);
      expect(pixelsAtLeast44(challengeButton.get('min-height'))).toBeGreaterThanOrEqual(44);
    },
  );

  it.each(SCALES)(
    'reflows the %s HUD, side panel, rows, hints, difficulty selector and panel actions',
    (scale: Scale) => {
      const hud = effectiveDeclarations(
        RULES,
        chain(scale, [['div', ['game-2048-hud']]]),
        PHONE_320,
      );
      expect(hud.get('flex-wrap')).toBe('wrap');
      expect(hud.get('min-width')).toBe('0');
      expect(hud.get('max-width')).toBe('100%');

      const stat = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['div', ['game-2048-hud']],
          ['dl', ['game-2048-stat']],
        ]),
        PHONE_320,
      );
      expect(stat.get('min-width')).toBe('0');
      expect(stat.get('max-width')).toBe('100%');

      for (const tag of ['dt', 'dd'] as const) {
        const text = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['game-2048-hud']],
            ['dl', ['game-2048-stat']],
            [tag, []],
          ]),
          PHONE_320,
        );
        expect(text.get('white-space'), tag).toBe('normal');
        expect(text.get('overflow-wrap'), tag).toBe('anywhere');
        expect(text.get('min-width'), tag).toBe('0');
        expect(text.get('max-width'), tag).toBe('100%');
      }

      const panel = effectiveDeclarations(
        RULES,
        chain(scale, [['aside', ['game-2048-panel']]]),
        TABLET_800,
      );
      expect(panel.get('grid-template-columns')).toBe('minmax(0, 1fr)');
      expect(panel.get('min-width')).toBe('0');
      expect(panel.get('max-width')).toBe('100%');

      const row = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['game-2048-panel']],
          ['div', ['panel-card']],
          ['p', ['game-2048-row']],
        ]),
        PHONE_320,
      );
      expect(row.get('flex-wrap')).toBe('wrap');
      expect(row.get('gap')).toBe('4px 8px');
      expect(row.get('overflow-wrap')).toBe('anywhere');
      expect(row.get('min-width')).toBe('0');
      expect(row.get('max-width')).toBe('100%');

      const rowValue = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['game-2048-panel']],
          ['div', ['panel-card']],
          ['p', ['game-2048-row']],
          ['strong', []],
        ]),
        PHONE_320,
      );
      expect(rowValue.get('white-space')).toBe('normal');
      expect(rowValue.get('overflow-wrap')).toBe('anywhere');
      expect(rowValue.get('min-width')).toBe('0');
      expect(rowValue.get('max-width')).toBe('100%');

      const hints: ReadonlyArray<{
        readonly label: string;
        readonly path: readonly ElementSpec[];
      }> = [
        {
          label: 'hint',
          path: [
            ['aside', ['game-2048-panel']],
            ['p', ['game-2048-hint']],
          ],
        },
        {
          label: 'gamepad-hint',
          path: [
            ['aside', ['game-2048-panel']],
            [
              'p',
              ['game-2048-hint'],
              { 'data-testid': 'gamepad-hint' },
            ],
          ],
        },
        {
          label: 'swipe-hint',
          path: [
            ['div', ['game-2048-main']],
            ['p', ['game-2048-swipe-hint']],
          ],
        },
      ];
      for (const { label, path } of hints) {
        const hint = effectiveDeclarations(RULES, chain(scale, path), PHONE_320);
        expect(hint.get('white-space'), label).toBe('normal');
        expect(hint.get('overflow-wrap'), label).toBe('anywhere');
        expect(hint.get('min-width'), label).toBe('0');
        expect(hint.get('max-width'), label).toBe('100%');
      }

      const difficulty = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['game-2048-panel']],
          ['div', ['panel-card', 'game-2048-difficulty']],
        ]),
        PHONE_320,
      );
      expect(difficulty.get('min-width')).toBe('0');
      expect(difficulty.get('max-width')).toBe('100%');

      const difficultyButtons = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['game-2048-panel']],
          ['div', ['panel-card', 'game-2048-difficulty']],
          ['div', ['game-2048-difficulty-buttons']],
        ]),
        PHONE_320,
      );
      expect(difficultyButtons.get('min-width')).toBe('0');
      expect(difficultyButtons.get('max-width')).toBe('100%');

      const difficultyButton = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['game-2048-panel']],
          ['div', ['panel-card', 'game-2048-difficulty']],
          ['div', ['game-2048-difficulty-buttons']],
          ['button', ['button', 'button--ghost', 'game-2048-difficulty-button']],
        ]),
        PHONE_320,
      );
      expect(difficultyButton.get('height')).toBe('auto');
      expect(difficultyButton.get('max-width')).toBe('100%');
      expect(difficultyButton.get('white-space')).toBe('normal');
      expect(difficultyButton.get('overflow-wrap')).toBe('anywhere');
      expect(difficultyButton.get('line-height')).toBe('1.3');
      expect(
        pixelsAtLeast44(difficultyButton.get('min-width')),
      ).toBeGreaterThanOrEqual(44);
      expect(
        pixelsAtLeast44(difficultyButton.get('min-height')),
      ).toBeGreaterThanOrEqual(44);

      const panelAction = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['game-2048-panel']],
          ['div', ['panel-card']],
          ['div', ['panel-actions']],
          ['button', ['button', 'button--ghost']],
        ]),
        PHONE_320,
      );
      expect(panelAction.get('white-space')).toBe('normal');
      expect(panelAction.get('overflow-wrap')).toBe('anywhere');
      expect(panelAction.get('height')).toBe('auto');
      expect(pixelsAtLeast44(panelAction.get('min-width'))).toBeGreaterThanOrEqual(44);
      expect(pixelsAtLeast44(panelAction.get('min-height'))).toBeGreaterThanOrEqual(44);
    },
  );

  it.each(SCALES)(
    'keeps the %s announcer sr-only and the stage / canvas geometry unchanged',
    (scale: Scale) => {
      const announcer = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['game-2048-panel']],
          ['p', ['sr-only'], { 'data-testid': 'announcer' }],
        ]),
        PHONE_320,
      );
      expect(announcer.get('position')).toBe('absolute');
      expect(announcer.get('width')).toBe('1px');
      expect(announcer.get('height')).toBe('1px');
      expect(announcer.get('overflow')).toBe('hidden');
      expect(announcer.get('clip')).toBe('rect(0, 0, 0, 0)');
      expect(announcer.get('white-space')).toBe('nowrap');

      expect(
        declaration(RULES, chain(scale, [stage]), PHONE_320, 'width'),
      ).toBe('min(100%, clamp(260px, 50dvh, 440px))');
      expect(
        declaration(RULES, chain(scale, [stage]), DESKTOP_1440, 'width'),
      ).toBe('min(100%, clamp(260px, 52dvh, 480px))');

      const canvas = effectiveDeclarations(
        RULES,
        chain(scale, [
          stage,
          ['div', ['game-2048-board']],
          ['canvas', []],
        ]),
        PHONE_320,
      );
      expect(canvas.get('width')).toBe('100% !important');
      expect(canvas.get('height')).toBe('100% !important');
    },
  );
});

describe('2048 normal 16px layout stays untouched', () => {
  it('keeps the ready overlay, card, action rows and button behaviour', () => {
    const ready = effectiveDeclarations(RULES, overlayElement('normal'), PHONE_320);
    expect(ready.get('position')).toBe('absolute');
    expect(ready.get('display')).toBe('grid');
    expect(ready.get('padding')).toBe('16px');
    expect(ready.get('overflow-y')).toBeUndefined();

    const card = effectiveDeclarations(
      RULES,
      chain('normal', [stage, overlay, overlayCard]),
      PHONE_320,
    );
    expect(card.get('max-width')).toBe('320px');
    expect(card.get('padding')).toBe('20px 16px');
    expect(card.get('margin-block')).toBeUndefined();

    const finishedActions = chain(
      'normal',
      [stage, overlay, overlayCard, overlayActions],
      'gameover',
    );
    expect(
      declaration(RULES, finishedActions, PHONE_320, 'grid-template-columns'),
    ).toBe('repeat(2, minmax(0, 1fr))');
    const resumableActions = chain(
      'normal',
      [stage, overlay, overlayCard, overlayActions],
      'ready',
      { 'data-run-save': 'resume' },
    );
    expect(
      declaration(RULES, resumableActions, PHONE_320, 'grid-template-columns'),
    ).toBe('repeat(2, minmax(0, 1fr))');

    const button = effectiveDeclarations(
      RULES,
      actionButton('normal'),
      PHONE_320,
    );
    expect(button.get('white-space')).toBe('nowrap');
    expect(button.get('padding')).toBe('10px 18px');
  });

  it('keeps the normal HUD, panel, hint and difficulty rules', () => {
    const stat = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['div', ['game-2048-hud']],
        ['dl', ['game-2048-stat']],
      ]),
      DESKTOP_1440,
    );
    expect(stat.get('min-width')).toBe('78px');

    const panel = effectiveDeclarations(
      RULES,
      chain('normal', [['aside', ['game-2048-panel']]]),
      TABLET_800,
    );
    expect(panel.get('grid-template-columns')).toBe('repeat(2, minmax(0, 1fr))');

    const hint = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['game-2048-panel']],
        ['p', ['game-2048-hint']],
      ]),
      PHONE_320,
    );
    expect(hint.get('font-size')).toBe('0.74rem');
    expect(hint.get('overflow-wrap')).toBeUndefined();

    const difficultyButton = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['game-2048-panel']],
        ['div', ['panel-card', 'game-2048-difficulty']],
        ['div', ['game-2048-difficulty-buttons']],
        ['button', ['button', 'button--ghost', 'game-2048-difficulty-button']],
      ]),
      PHONE_320,
    );
    expect(difficultyButton.get('min-width')).toBe('0');
    expect(difficultyButton.get('min-height')).toBe('44px');
    expect(difficultyButton.get('padding')).toBe('8px 6px');
    expect(difficultyButton.get('padding-inline')).toBe('4px');
  });

  it('keeps the normal stage / canvas geometry and the sr-only announcer', () => {
    expect(
      declaration(RULES, chain('normal', [stage]), PHONE_320, 'width'),
    ).toBe('min(100%, clamp(260px, 50dvh, 440px))');
    expect(
      declaration(RULES, chain('normal', [stage]), DESKTOP_1440, 'width'),
    ).toBe('min(100%, clamp(260px, 52dvh, 480px))');

    const canvas = effectiveDeclarations(
      RULES,
      chain('normal', [
        stage,
        ['div', ['game-2048-board']],
        ['canvas', []],
      ]),
      PHONE_320,
    );
    expect(canvas.get('width')).toBe('100% !important');
    expect(canvas.get('height')).toBe('100% !important');

    const announcer = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['game-2048-panel']],
        ['p', ['sr-only'], { 'data-testid': 'announcer' }],
      ]),
      PHONE_320,
    );
    expect(announcer.get('position')).toBe('absolute');
    expect(announcer.get('overflow')).toBe('hidden');
    expect(announcer.get('white-space')).toBe('nowrap');
  });

  it('scopes every 2048 adaptation rule to the large / xlarge root', () => {
    const adaptation = readRules('src/games/2048/2048.css').filter((rule) =>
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
          readRules('src/games/2048/2048.css').flatMap((rule) =>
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
