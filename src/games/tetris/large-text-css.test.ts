import { describe, expect, it } from 'vitest';
import {
  buildElement,
  declaration,
  effectiveDeclarations,
  pixelsAtLeast44,
  readRules,
  type ElementSpec,
  type MediaContext,
} from '../2048/large-text-css-helpers';

/**
 * Read-only CSS contract for the Tetris view at large / xlarge body text
 * scale (Issue #2399).
 *
 * The Tetris stylesheet keeps its normal 16px rules untouched, while at
 * `large` / `xlarge` the HUD, side panel, next-piece header, rows, hints,
 * difficulty selector, duel HUD and overlays reflow inside the 320px shell.
 * Ready / paused overlays join the finished and duel settlement overlays as
 * viewport-level scrollers on narrow / short viewports so start / continue /
 * restart / settlement actions stay fully in the 320x640 viewport, cards stop
 * using the fixed 320px / 380px caps, action groups stack into one column and
 * every key control keeps a 44px hit target. Canvas size, rules, copy and
 * storage keys are not part of the CSS contract.
 */
const RULES = readRules(
  'src/styles/app.css',
  'src/games/achievement-settlement.css',
  'src/games/challenge-settlement.css',
  'src/games/report-save-action.css',
  'src/games/tetris/tetris.css',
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
    ['section', ['tetris-game'], { 'data-status': status, ...attributes }],
    ...nodes,
  ]);
}

const stage: ElementSpec = ['div', ['tetris-stage']];
const overlay: ElementSpec = ['div', ['tetris-overlay']];
const overlayCard: ElementSpec = ['div', ['tetris-overlay-card']];
const overlayActions: ElementSpec = ['div', ['tetris-overlay-actions']];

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

function duelResult(
  scale: string,
  nodes: readonly ElementSpec[] = [],
  status = 'gameover',
) {
  return chain(
    scale,
    [
      stage,
      ['div', ['tetris-duel-overlay']],
      ['div', ['tetris-duel-result']],
      ...nodes,
    ],
    status,
  );
}

describe('Tetris large-text CSS contract', () => {
  it.each(SCALES)(
    'promotes ready / paused overlays to viewport-level scrollers at %s on 320x640',
    (scale: Scale) => {
      for (const status of ['loading', 'ready', 'paused', 'gameover']) {
        const phone = effectiveDeclarations(
          RULES,
          overlayElement(scale, status),
          PHONE_320,
        );
        expect(phone.get('position'), status).toBe('fixed');
        expect(phone.get('inset'), status).toBe('0');
        expect(phone.get('z-index'), status).toBe('40');
        expect(phone.get('padding'), status).toBe('12px');
        expect(phone.get('display'), status).toBe('flex');
        expect(phone.get('flex-direction'), status).toBe('column');
        expect(phone.get('align-items'), status).toBe('center');
        expect(phone.get('justify-content'), status).toBe('flex-start');
        expect(phone.get('overflow-x'), status).toBe('hidden');
        expect(phone.get('overflow-y'), status).toBe('auto');
        expect(phone.get('overscroll-behavior'), status).toBe('contain');
        expect(phone.get('min-width'), status).toBe('0');
        expect(phone.get('max-width'), status).toBe('100%');
      }

      const desktop = effectiveDeclarations(
        RULES,
        overlayElement(scale),
        DESKTOP_1440,
      );
      expect(desktop.get('position')).toBe('absolute');
      expect(desktop.get('display')).toBe('flex');
      expect(desktop.get('overflow-y')).toBe('auto');
      expect(desktop.get('overflow-x')).toBe('hidden');
      expect(desktop.get('min-width')).toBe('0');
      expect(desktop.get('max-width')).toBe('100%');

      const hidden = chain(scale, [
        stage,
        ['div', ['tetris-overlay'], { hidden: '' }],
      ]);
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
      }
      expect(
        declaration(RULES, chain(scale, [stage], 'running'), PHONE_320, 'z-index'),
      ).toBeUndefined();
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
            ['p', ['tetris-overlay-body']],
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
            ['p', ['tetris-overlay-score']],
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
    'stacks the %s finished / ready action rows and keeps 44px targets',
    (scale: Scale) => {
      for (const status of ['gameover', 'ready']) {
        const actions = chain(
          scale,
          [stage, overlay, overlayCard, overlayActions],
          status,
        );
        expect(
          declaration(RULES, actions, PHONE_320, 'grid-template-columns'),
          status,
        ).toBe('minmax(0, 1fr)');
        expect(
          declaration(RULES, actions, DESKTOP_1440, 'grid-template-columns'),
          status,
        ).toBe('minmax(0, 1fr)');
        const geometry = effectiveDeclarations(RULES, actions, PHONE_320);
        expect(geometry.get('min-width'), status).toBe('0');
        expect(geometry.get('max-width'), status).toBe('100%');
        expect(geometry.get('justify-items'), status).toBe('stretch');
        expect(geometry.get('align-items'), status).toBe('stretch');
        expect(geometry.get('overflow-wrap'), status).toBe('anywhere');
      }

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
        actionButton(scale, 'ready'),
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

      const discard = effectiveDeclarations(
        RULES,
        chain(
          scale,
          [
            stage,
            overlay,
            overlayCard,
            overlayActions,
            [
              'button',
              ['button', 'button--ghost', 'tetris-overlay-discard'],
            ],
          ],
          'ready',
        ),
        PHONE_320,
      );
      expect(discard.get('width')).toBe('100%');
      expect(discard.get('max-width')).toBe('100%');
      expect(discard.get('height')).toBe('auto');
      expect(discard.get('white-space')).toBe('normal');
      expect(discard.get('overflow-wrap')).toBe('anywhere');
      expect(pixelsAtLeast44(discard.get('min-width'))).toBeGreaterThanOrEqual(44);
      expect(pixelsAtLeast44(discard.get('min-height'))).toBeGreaterThanOrEqual(44);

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

      const achievement = effectiveDeclarations(
        RULES,
        chain(
          scale,
          [
            stage,
            overlay,
            overlayCard,
            overlayActions,
            ['div', ['achievement-settlement']],
          ],
          'gameover',
        ),
        PHONE_320,
      );
      expect(achievement.get('min-width')).toBe('0');
      expect(achievement.get('max-width')).toBe('100%');
    },
  );

  it.each(SCALES)(
    'reflows the %s HUD, side panel, next-piece header, rows, hints and difficulty selector',
    (scale: Scale) => {
      const hud = effectiveDeclarations(
        RULES,
        chain(scale, [['div', ['tetris-hud']]]),
        PHONE_320,
      );
      expect(hud.get('min-width')).toBe('0');
      expect(hud.get('max-width')).toBe('100%');

      const stat = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['div', ['tetris-hud']],
          ['div', ['tetris-stat']],
        ]),
        PHONE_320,
      );
      expect(stat.get('min-width')).toBe('0');
      expect(stat.get('max-width')).toBe('100%');

      for (const tag of ['dt', 'dd'] as const) {
        const text = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['tetris-hud']],
            ['div', ['tetris-stat']],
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
        chain(scale, [['aside', ['tetris-panel']]]),
        TABLET_800,
      );
      expect(panel.get('grid-template-columns')).toBe('minmax(0, 1fr)');
      expect(panel.get('min-width')).toBe('0');
      expect(panel.get('max-width')).toBe('100%');

      const nextHead = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
          ['div', ['panel-card']],
          ['div', ['tetris-next-head']],
        ]),
        PHONE_320,
      );
      expect(nextHead.get('flex-wrap')).toBe('wrap');
      expect(nextHead.get('min-width')).toBe('0');
      expect(nextHead.get('max-width')).toBe('100%');

      const nextHeadChild = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
          ['div', ['panel-card']],
          ['div', ['tetris-next-head']],
          ['div', []],
        ]),
        PHONE_320,
      );
      expect(nextHeadChild.get('min-width')).toBe('0');
      expect(nextHeadChild.get('max-width')).toBe('100%');

      const row = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
          ['div', ['panel-card']],
          ['p', ['tetris-row']],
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
          ['aside', ['tetris-panel']],
          ['div', ['panel-card']],
          ['p', ['tetris-row']],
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
            ['aside', ['tetris-panel']],
            ['p', ['tetris-hint']],
          ],
        },
        {
          label: 'gamepad-hint',
          path: [
            ['aside', ['tetris-panel']],
            [
              'p',
              ['tetris-hint', 'tetris-gamepad-hint'],
              { 'data-testid': 'gamepad-hint' },
            ],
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

      const difficultyCard = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
          ['div', ['panel-card', 'tetris-difficulty']],
        ]),
        PHONE_320,
      );
      expect(difficultyCard.get('min-width')).toBe('0');
      expect(difficultyCard.get('max-width')).toBe('100%');

      const difficulty = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
          ['div', ['panel-card', 'tetris-difficulty']],
          ['div', ['tetris-difficulty-selector']],
        ]),
        PHONE_320,
      );
      expect(difficulty.get('min-width')).toBe('0');
      expect(difficulty.get('max-width')).toBe('100%');

      const difficultyButton = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
          ['div', ['panel-card', 'tetris-difficulty']],
          ['div', ['tetris-difficulty-selector']],
          ['button', ['button', 'button--ghost', 'tetris-difficulty-button']],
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

      const panelActions = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
          ['div', ['panel-card']],
          ['div', ['panel-actions']],
        ]),
        PHONE_320,
      );
      expect(panelActions.get('grid-template-columns')).toBe('minmax(0, 1fr)');
      const panelAction = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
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
    'wraps the %s duel HUD / result and stacks duel actions on narrow screens',
    (scale: Scale) => {
      const player = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['div', ['tetris-duel-hud']],
          ['div', ['tetris-duel-player']],
        ]),
        PHONE_320,
      );
      expect(player.get('min-width')).toBe('0');
      expect(player.get('max-width')).toBe('100%');

      const hud = effectiveDeclarations(
        RULES,
        chain(scale, [['div', ['tetris-duel-hud']]]),
        PHONE_320,
      );
      expect(hud.get('min-width')).toBe('0');
      expect(hud.get('max-width')).toBe('100%');

      for (const className of [
        'tetris-duel-player-label',
        'tetris-duel-player-score',
        'tetris-duel-stat',
        'tetris-duel-stat-label',
        'tetris-duel-meta',
      ]) {
        const text = effectiveDeclarations(
          RULES,
          chain(scale, [
            ['div', ['tetris-duel-hud']],
            ['div', ['tetris-duel-player']],
            ['span', [className]],
          ]),
          PHONE_320,
        );
        expect(text.get('white-space'), className).toBe('normal');
        expect(text.get('overflow-wrap'), className).toBe('anywhere');
        expect(text.get('min-width'), className).toBe('0');
        expect(text.get('max-width'), className).toBe('100%');
      }

      for (const context of [PHONE_320, DESKTOP_1440]) {
        const result = effectiveDeclarations(RULES, duelResult(scale), context);
        expect(result.get('width')).toBe('min(100%, 20rem)');
        expect(result.get('max-width')).toBe('100%');
        expect(result.get('min-width')).toBe('0');
        expect(result.get('overflow-wrap')).toBe('anywhere');

        const title = effectiveDeclarations(
          RULES,
          duelResult(scale, [['h2', ['tetris-duel-result-title']]]),
          context,
        );
        expect(title.get('white-space')).toBe('normal');
        expect(title.get('overflow-wrap')).toBe('anywhere');
        expect(title.get('min-width')).toBe('0');
        expect(title.get('max-width')).toBe('100%');
      }

      const actions = duelResult(scale, [
        ['div', ['tetris-duel-actions']],
      ]);
      expect(
        declaration(RULES, actions, PHONE_320, 'grid-template-columns'),
      ).toBe('minmax(0, 1fr)');
      expect(
        declaration(RULES, actions, DESKTOP_1440, 'grid-template-columns'),
      ).toBe('repeat(2, minmax(0, 1fr))');
      const actionGeometry = effectiveDeclarations(RULES, actions, PHONE_320);
      expect(actionGeometry.get('min-width')).toBe('0');
      expect(actionGeometry.get('max-width')).toBe('100%');
      expect(actionGeometry.get('overflow-wrap')).toBe('anywhere');

      const buttons: ReadonlyArray<{
        readonly label: string;
        readonly path: readonly ElementSpec[];
      }> = [
        {
          label: 'play-again',
          path: [
            ['div', ['tetris-duel-actions']],
            ['button', ['tetris-duel-play-again']],
          ],
        },
        {
          label: 'back-to-lobby',
          path: [
            ['div', ['tetris-duel-actions']],
            ['button', ['tetris-duel-back-to-lobby']],
          ],
        },
        {
          label: 'duel-start',
          path: [
            ['div', ['tetris-overlay-actions']],
            ['div', ['tetris-duel-entry']],
            ['button', ['tetris-duel-start']],
          ],
        },
        {
          label: 'duel-pause',
          path: [
            ['div', ['tetris-duel-hud']],
            ['div', ['tetris-duel-player']],
            ['button', ['button', 'button--ghost', 'tetris-duel-pause']],
          ],
        },
        {
          label: 'duel-restart',
          path: [
            ['div', ['tetris-duel-hud']],
            ['div', ['tetris-duel-player']],
            ['button', ['button', 'button--ghost', 'tetris-duel-restart']],
          ],
        },
      ];
      for (const { label, path } of buttons) {
        const button = effectiveDeclarations(RULES, chain(scale, path), PHONE_320);
        expect(button.get('height'), label).toBe('auto');
        expect(button.get('max-width'), label).toBe('100%');
        expect(button.get('white-space'), label).toBe('normal');
        expect(button.get('overflow-wrap'), label).toBe('anywhere');
        expect(button.get('line-height'), label).toBe('1.3');
        expect(button.get('text-align'), label).toBe('center');
        expect(
          pixelsAtLeast44(button.get('min-width')),
          label,
        ).toBeGreaterThanOrEqual(44);
        expect(
          pixelsAtLeast44(button.get('min-height')),
          label,
        ).toBeGreaterThanOrEqual(44);
      }
    },
  );

  it.each(SCALES)(
    'keeps the %s announcer sr-only and the stage / canvas geometry unchanged',
    (scale: Scale) => {
      const announcer = effectiveDeclarations(
        RULES,
        chain(scale, [
          ['aside', ['tetris-panel']],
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
      ).toBe('min(100%, clamp(210px, 34dvh, 340px))');
      expect(
        declaration(RULES, chain(scale, [stage]), DESKTOP_1440, 'width'),
      ).toBe('min(100%, clamp(210px, 35dvh, 360px))');

      const canvas = effectiveDeclarations(
        RULES,
        chain(scale, [
          stage,
          ['div', ['tetris-board']],
          ['canvas', []],
        ]),
        PHONE_320,
      );
      expect(canvas.get('width')).toBe('100% !important');
      expect(canvas.get('height')).toBe('100% !important');
    },
  );
});

describe('Tetris normal 16px layout stays untouched', () => {
  it('keeps the ready overlay, card, action group and buttons', () => {
    const ready = effectiveDeclarations(
      RULES,
      overlayElement('normal'),
      PHONE_320,
    );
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

    const actions = chain(
      'normal',
      [stage, overlay, overlayCard, overlayActions],
      'ready',
    );
    expect(
      declaration(RULES, actions, PHONE_320, 'grid-template-columns'),
    ).toBeUndefined();

    const button = effectiveDeclarations(
      RULES,
      actionButton('normal', 'ready'),
      PHONE_320,
    );
    expect(button.get('padding')).toBe('10px 18px');
    expect(button.get('white-space')).toBeUndefined();
    expect(button.get('overflow-wrap')).toBeUndefined();
    expect(button.get('min-height')).toBe('44px');
    expect(button.get('min-width')).toBeUndefined();
  });

  it('keeps the normal HUD, panel, rows, hints, difficulty selector and next preview', () => {
    const stat = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['div', ['tetris-hud']],
        ['div', ['tetris-stat']],
      ]),
      DESKTOP_1440,
    );
    expect(stat.get('min-width')).toBe('78px');

    const dt = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['div', ['tetris-hud']],
        ['div', ['tetris-stat']],
        ['dt', []],
      ]),
      PHONE_320,
    );
    expect(dt.get('white-space')).toBe('nowrap');

    const panel = effectiveDeclarations(
      RULES,
      chain('normal', [['aside', ['tetris-panel']]]),
      TABLET_800,
    );
    expect(panel.get('grid-template-columns')).toBe('repeat(2, minmax(0, 1fr))');

    const hint = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['tetris-panel']],
        ['p', ['tetris-hint']],
      ]),
      PHONE_320,
    );
    expect(hint.get('font-size')).toBe('0.74rem');
    expect(hint.get('overflow-wrap')).toBeUndefined();

    const nextHead = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['tetris-panel']],
        ['div', ['panel-card']],
        ['div', ['tetris-next-head']],
      ]),
      PHONE_320,
    );
    expect(nextHead.get('flex-wrap')).toBeUndefined();

    const nextPreview = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['tetris-panel']],
        ['div', ['panel-card']],
        ['div', ['tetris-next']],
      ]),
      PHONE_320,
    );
    expect(nextPreview.get('width')).toBe('92px');
    expect(nextPreview.get('aspect-ratio')).toBe('1');

    const difficultyButton = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['tetris-panel']],
        ['div', ['panel-card', 'tetris-difficulty']],
        ['div', ['tetris-difficulty-selector']],
        ['button', ['button', 'button--ghost', 'tetris-difficulty-button']],
      ]),
      PHONE_320,
    );
    expect(difficultyButton.get('min-width')).toBe('0');
    expect(difficultyButton.get('min-height')).toBe('44px');
    expect(difficultyButton.get('padding')).toBe('8px 4px');
  });

  it('keeps the normal duel result, action row and button rules', () => {
    const result = effectiveDeclarations(RULES, duelResult('normal'), PHONE_320);
    expect(result.get('width')).toBe('min(380px, 100%)');
    expect(result.get('padding')).toBe('20px 16px');

    const actions = duelResult('normal', [['div', ['tetris-duel-actions']]]);
    expect(
      declaration(RULES, actions, PHONE_320, 'grid-template-columns'),
    ).toBe('repeat(2, minmax(0, 1fr))');

    const playAgain = effectiveDeclarations(
      RULES,
      duelResult('normal', [
        ['div', ['tetris-duel-actions']],
        ['button', ['tetris-duel-play-again']],
      ]),
      PHONE_320,
    );
    expect(playAgain.get('min-width')).toBe('0');
    expect(playAgain.get('min-height')).toBe('44px');
    expect(playAgain.get('padding')).toBe('10px 12px');
    expect(playAgain.get('padding-inline')).toBe('10px');
    expect(playAgain.get('white-space')).toBeUndefined();

    const duelTitle = effectiveDeclarations(
      RULES,
      duelResult('normal', [['h2', ['tetris-duel-result-title']]]),
      PHONE_320,
    );
    expect(duelTitle.get('font-size')).toBe('1.35rem');

    const duelOverlay = effectiveDeclarations(
      RULES,
      chain('normal', [
        stage,
        ['div', ['tetris-duel-overlay']],
      ], 'gameover'),
      PHONE_320,
    );
    expect(duelOverlay.get('position')).toBe('absolute');
    expect(duelOverlay.get('display')).toBe('grid');
    expect(duelOverlay.get('padding')).toBe('12px');
  });

  it('keeps the normal stage / canvas geometry and the sr-only announcer', () => {
    expect(
      declaration(RULES, chain('normal', [stage]), PHONE_320, 'width'),
    ).toBe('min(100%, clamp(210px, 34dvh, 340px))');
    expect(
      declaration(RULES, chain('normal', [stage]), DESKTOP_1440, 'width'),
    ).toBe('min(100%, clamp(210px, 35dvh, 360px))');

    const canvas = effectiveDeclarations(
      RULES,
      chain('normal', [
        stage,
        ['div', ['tetris-board']],
        ['canvas', []],
      ]),
      PHONE_320,
    );
    expect(canvas.get('width')).toBe('100% !important');
    expect(canvas.get('height')).toBe('100% !important');

    const announcer = effectiveDeclarations(
      RULES,
      chain('normal', [
        ['aside', ['tetris-panel']],
        ['p', ['sr-only'], { 'data-testid': 'announcer' }],
      ]),
      PHONE_320,
    );
    expect(announcer.get('position')).toBe('absolute');
    expect(announcer.get('overflow')).toBe('hidden');
    expect(announcer.get('white-space')).toBe('nowrap');
  });

  it('scopes every Tetris adaptation rule to the large / xlarge root', () => {
    const adaptation = readRules('src/games/tetris/tetris.css').filter((rule) =>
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
          readRules('src/games/tetris/tetris.css').flatMap((rule) =>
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
