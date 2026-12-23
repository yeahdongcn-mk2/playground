import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DUEL_CLASS_NAMES, DUEL_TEST_IDS } from './duel-view-contract';
import {
  declarationsAt,
  effectiveDisplay,
  mediaMatches,
  parseCssRules,
  type MediaContext,
  type TestElement,
} from '../duel-view-css-helpers';

/** Comments removed, so prose cannot satisfy a declaration assertion. */
const DUEL_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'snake', 'snake.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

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

const ENTRY_SELECTORS = [
  `.${DUEL_CLASS_NAMES.entry}`,
  `.${DUEL_CLASS_NAMES.start}`,
  `[data-testid="${DUEL_TEST_IDS.start}"]`,
] as const;

const TOUCH_TARGET_CLASSES = [
  DUEL_CLASS_NAMES.start,
  DUEL_CLASS_NAMES.playAgain,
  DUEL_CLASS_NAMES.backToLobby,
  DUEL_CLASS_NAMES.pause,
  DUEL_CLASS_NAMES.restart,
] as const;

const NARROW_LAYOUT_SELECTORS = [
  `.${DUEL_CLASS_NAMES.entry}`,
  `.${DUEL_CLASS_NAMES.start}`,
  `.${DUEL_CLASS_NAMES.hud}`,
  `.${DUEL_CLASS_NAMES.player}`,
  `.${DUEL_CLASS_NAMES.overlay}`,
  `.${DUEL_CLASS_NAMES.result}`,
  `.${DUEL_CLASS_NAMES.resultTitle}`,
  `.${DUEL_CLASS_NAMES.actions}`,
  `.${DUEL_CLASS_NAMES.playAgain}`,
  `.${DUEL_CLASS_NAMES.backToLobby}`,
  `.${DUEL_CLASS_NAMES.pause}`,
  `.${DUEL_CLASS_NAMES.restart}`,
] as const;

const RULES = parseCssRules(DUEL_CSS);

function isDuelSelector(selector: string): boolean {
  return (
    selector.startsWith('.snake-duel') ||
    selector.startsWith('[data-testid="duel-') ||
    selector === `[data-testid="${DUEL_TEST_IDS.start}"]`
  );
}

describe('snake duel CSS contract', () => {
  it('defines a base rule for every duel class name in the shared contract', () => {
    const baseSelectors = new Set(
      RULES.filter((rule) => rule.media === null).flatMap(
        (rule) => rule.selectors,
      ),
    );
    for (const className of Object.values(DUEL_CLASS_NAMES)) {
      expect(baseSelectors.has(`.${className}`), `.${className}`).toBe(true);
    }
  });

  it('covers every duel data-testid in the shared contract', () => {
    const allSelectors = new Set(RULES.flatMap((rule) => rule.selectors));
    for (const testId of Object.values(DUEL_TEST_IDS)) {
      expect(allSelectors.has(`[data-testid="${testId}"]`), testId).toBe(true);
    }
  });

  it('shows the duel entry on desktop but hides it on narrow and coarse pointers', () => {
    for (const selector of ENTRY_SELECTORS) {
      expect(
        declarationsAt(selector, DESKTOP, RULES).get('display'),
        `${selector} desktop`,
      ).not.toBe('none');
    }
    const hiddenContexts: ReadonlyArray<
      readonly [string, MediaContext]
    > = [
      ['320x640', PHONE],
      [
        'Pixel 7',
        { width: 412, height: 915, hover: 'none', pointer: 'coarse' },
      ],
      [
        'iPhone SE',
        { width: 375, height: 667, hover: 'none', pointer: 'coarse' },
      ],
      [
        'wide coarse pointer',
        { width: 1024, height: 1366, hover: 'none', pointer: 'coarse' },
      ],
    ];
    for (const [label, context] of hiddenContexts) {
      for (const selector of ENTRY_SELECTORS) {
        expect(
          declarationsAt(selector, context, RULES).get('display'),
          `${selector} ${label}`,
        ).toBe('none');
      }
    }
  });

  it('reuses the existing phone and coarse-pointer breakpoints', () => {
    const hidingQueries = RULES.filter(
      (rule) =>
        rule.selectors.includes(`.${DUEL_CLASS_NAMES.start}`) &&
        rule.declarations.some(
          ([property, value]) => property === 'display' && value === 'none',
        ),
    ).map((rule) => rule.media);
    expect(hidingQueries).toContain('(max-width: 560px)');
    expect(hidingQueries).toContain('(hover: none) and (pointer: coarse)');
  });

  it('keeps the duel entry, settlement and pause controls at least 44px tall', () => {
    for (const className of TOUCH_TARGET_CLASSES) {
      const selector = `.${className}`;
      const value = declarationsAt(selector, DESKTOP, RULES).get('min-height');
      const match = /^(\d+(?:\.\d+)?)px$/.exec(value ?? '');
      expect(match, `${selector} min-height (${String(value)})`).not.toBeNull();
      expect(Number(match?.[1]), selector).toBeGreaterThanOrEqual(44);
    }
  });

  it('renders duel player labels and scores as visible, shrinkable text', () => {
    const labelSelectors = [
      `.${DUEL_CLASS_NAMES.playerLabel}`,
      `[data-testid="${DUEL_TEST_IDS.player1Label}"]`,
      `[data-testid="${DUEL_TEST_IDS.player2Label}"]`,
    ];
    for (const selector of labelSelectors) {
      const declarations = declarationsAt(selector, DESKTOP, RULES);
      expect(declarations.get('display'), `${selector} display`).toBe('block');
      expect(declarations.get('min-width'), `${selector} min-width`).toBe('0');
    }
    const scoreSelectors = [
      `.${DUEL_CLASS_NAMES.playerScore}`,
      `[data-testid="${DUEL_TEST_IDS.player1Score}"]`,
      `[data-testid="${DUEL_TEST_IDS.player2Score}"]`,
    ];
    for (const selector of scoreSelectors) {
      const declarations = declarationsAt(selector, DESKTOP, RULES);
      expect(declarations.get('display'), `${selector} display`).toBe('block');
      expect(declarations.get('min-width'), `${selector} min-width`).toBe('0');
      expect(
        declarations.get('font-variant-numeric'),
        `${selector} numerals`,
      ).toBe('tabular-nums');
    }
  });

  it('keeps the duel HUD as a grid and both player columns as flex', () => {
    const hudSelectors = [
      `.${DUEL_CLASS_NAMES.hud}`,
      `[data-testid="${DUEL_TEST_IDS.hud}"]`,
    ];
    const playerSelectors = [
      `.${DUEL_CLASS_NAMES.player}`,
      `[data-testid="${DUEL_TEST_IDS.player1}"]`,
      `[data-testid="${DUEL_TEST_IDS.player2}"]`,
    ];
    const contexts: ReadonlyArray<readonly [string, MediaContext]> = [
      ['desktop', DESKTOP],
      ['phone', PHONE],
      [
        'coarse touch',
        { width: 412, height: 915, hover: 'none', pointer: 'coarse' },
      ],
    ];
    for (const [label, context] of contexts) {
      for (const selector of hudSelectors) {
        expect(
          declarationsAt(selector, context, RULES).get('display'),
          `${selector} ${label} display`,
        ).toBe('grid');
      }
      for (const selector of playerSelectors) {
        expect(
          declarationsAt(selector, context, RULES).get('display'),
          `${selector} ${label} display`,
        ).toBe('flex');
      }
    }

    for (const [label, context] of contexts) {
      for (const status of ['ready', 'running', 'paused']) {
        const hud: TestElement = {
          classes: [DUEL_CLASS_NAMES.hud],
          attributes: { 'data-testid': DUEL_TEST_IDS.hud },
          ancestors: [
            {
              classes: ['snake-game'],
              attributes: { 'data-status': status },
              ancestors: [],
            },
          ],
        };
        expect(
          effectiveDisplay(hud, context, RULES),
          `${label} ${status} duel HUD display`,
        ).toBe('grid');
        expect(
          effectiveDisplay(
            {
              ...hud,
              attributes: { ...hud.attributes, hidden: true },
            },
            context,
            RULES,
          ),
          `${label} ${status} hidden duel HUD display`,
        ).toBe('none');
        expect(
          effectiveDisplay(
            {
              classes: [DUEL_CLASS_NAMES.player, DUEL_CLASS_NAMES.player1],
              attributes: { 'data-testid': DUEL_TEST_IDS.player1 },
              ancestors: [hud],
            },
            context,
            RULES,
          ),
          `${label} ${status} duel player1 display`,
        ).toBe('flex');
        expect(
          effectiveDisplay(
            {
              classes: [DUEL_CLASS_NAMES.player, DUEL_CLASS_NAMES.player2],
              attributes: { 'data-testid': DUEL_TEST_IDS.player2 },
              ancestors: [hud],
            },
            context,
            RULES,
          ),
          `${label} ${status} duel player2 display`,
        ).toBe('flex');
      }
    }
  });

  it('keeps the duel layout shrinkable and width-bounded at 320px', () => {
    for (const selector of NARROW_LAYOUT_SELECTORS) {
      expect(
        declarationsAt(selector, PHONE, RULES).get('min-width'),
        `${selector} min-width`,
      ).toBe('0');
    }
    expect(
      declarationsAt(`.${DUEL_CLASS_NAMES.hud}`, PHONE, RULES).get(
        'grid-template-columns',
      ),
    ).toContain('minmax(0, 1fr)');
    expect(
      declarationsAt(`.${DUEL_CLASS_NAMES.actions}`, PHONE, RULES).get(
        'grid-template-columns',
      ),
    ).toContain('minmax(0, 1fr)');

    const result = declarationsAt(`.${DUEL_CLASS_NAMES.result}`, PHONE, RULES);
    expect(result.get('max-width')).toBe('100%');
    const width = result.get('width') ?? '';
    const widthMatch = /^min\((\d+(?:\.\d+)?)px,\s*100%\)$/.exec(width);
    expect(widthMatch, `result width (${width})`).not.toBeNull();

    for (const rule of RULES) {
      if (rule.media !== null && !mediaMatches(rule.media, PHONE)) {
        continue;
      }
      if (!rule.selectors.some(isDuelSelector)) {
        continue;
      }
      for (const [property, value] of rule.declarations) {
        if (property !== 'width' && property !== 'min-width') {
          continue;
        }
        const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
        if (match !== null) {
          expect(
            Number(match[1]),
            `${rule.selectors.join(', ')} ${property}: ${value}`,
          ).toBeLessThanOrEqual(320);
        }
      }
    }
  });

  it('reuses the existing CSS variables for duel surfaces', () => {
    const expectations: ReadonlyArray<{
      readonly selectors: readonly string[];
      readonly uses: ReadonlyArray<readonly [string, string]>;
    }> = [
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.start}`,
          `[data-testid="${DUEL_TEST_IDS.start}"]`,
        ],
        uses: [['color', '--lime']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.player}`,
          `[data-testid="${DUEL_TEST_IDS.player1}"]`,
          `[data-testid="${DUEL_TEST_IDS.player2}"]`,
        ],
        uses: [['border', '--border']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.playerLabel}`,
          `[data-testid="${DUEL_TEST_IDS.player1Label}"]`,
          `[data-testid="${DUEL_TEST_IDS.player2Label}"]`,
        ],
        uses: [
          ['color', '--muted'],
          ['font-family', '--font-mono'],
        ],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.playerScore}`,
          `[data-testid="${DUEL_TEST_IDS.player1Score}"]`,
          `[data-testid="${DUEL_TEST_IDS.player2Score}"]`,
        ],
        uses: [['color', '--text']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.resultTitle}`,
          `[data-testid="${DUEL_TEST_IDS.resultTitle}"]`,
        ],
        uses: [['color', '--text']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.playAgain}`,
          `[data-testid="${DUEL_TEST_IDS.playAgain}"]`,
        ],
        uses: [
          ['background', '--cyan-bright'],
          ['background', '--cyan'],
        ],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.backToLobby}`,
          `[data-testid="${DUEL_TEST_IDS.backToLobby}"]`,
        ],
        uses: [
          ['border', '--border-strong'],
          ['color', '--text'],
        ],
      },
    ];
    for (const { selectors, uses } of expectations) {
      for (const selector of selectors) {
        const declarations = declarationsAt(selector, DESKTOP, RULES);
        for (const [property, variable] of uses) {
          const value = declarations.get(property);
          expect(
            value,
            `${selector} ${property} should use var(${variable})`,
          ).toContain(`var(${variable})`);
        }
      }
    }
  });

  it('reuses the single-player terminal fixed scroll layer for duel settlement', () => {
    const base = declarationsAt(`.${DUEL_CLASS_NAMES.overlay}`, DESKTOP, RULES);
    expect(base.get('position')).toBe('absolute');
    expect(base.get('inset')).toBe('0');
    expect(base.get('z-index')).toBe('3');

    const overlaySelectors = [
      '.snake-game[data-status="gameover"] .snake-duel-overlay:not([hidden])',
      '.snake-game[data-status="won"] .snake-duel-overlay:not([hidden])',
      '.snake-game[data-status="gameover"] [data-testid="duel-overlay"]:not([hidden])',
      '.snake-game[data-status="won"] [data-testid="duel-overlay"]:not([hidden])',
    ];
    for (const selector of overlaySelectors) {
      const declarations = declarationsAt(selector, DESKTOP, RULES);
      expect(declarations.get('position'), `${selector} position`).toBe(
        'fixed',
      );
      expect(declarations.get('inset'), `${selector} inset`).toBe('0');
      expect(declarations.get('z-index'), `${selector} z-index`).toBe('40');
      expect(declarations.get('display'), `${selector} display`).toBe('flex');
      expect(
        declarations.get('flex-direction'),
        `${selector} flex-direction`,
      ).toBe('column');
      expect(
        declarations.get('align-items'),
        `${selector} align-items`,
      ).toBe('center');
      expect(
        declarations.get('justify-content'),
        `${selector} justify-content`,
      ).toBe('flex-start');
      expect(declarations.get('padding'), `${selector} padding`).toBe('12px');
      expect(
        declarations.get('overflow-x'),
        `${selector} overflow-x`,
      ).toBe('hidden');
      expect(declarations.get('overflow-y'), `${selector} overflow-y`).toBe(
        'auto',
      );
      expect(
        declarations.get('overscroll-behavior'),
        `${selector} overscroll-behavior`,
      ).toBe('contain');
    }

    for (const status of ['gameover', 'won']) {
      expect(
        declarationsAt(
          `.snake-game[data-status="${status}"] .snake-duel-result`,
          DESKTOP,
          RULES,
        ).get('margin-block'),
      ).toBe('auto');
    }

    const terminalRules = RULES.filter((rule) =>
      rule.selectors.some((selector) => overlaySelectors.includes(selector)),
    );
    expect(terminalRules.length).toBeGreaterThan(0);
    for (const rule of terminalRules) {
      expect(rule.media, rule.selectors.join(', ')).toBeNull();
    }
  });

  it('honours hidden on the duel entry and overlay layers', () => {
    for (const selector of [
      `.${DUEL_CLASS_NAMES.entry}[hidden]`,
      `.${DUEL_CLASS_NAMES.start}[hidden]`,
      `.${DUEL_CLASS_NAMES.hud}[hidden]`,
      `.${DUEL_CLASS_NAMES.overlay}[hidden]`,
    ]) {
      expect(
        declarationsAt(selector, DESKTOP, RULES).get('display'),
        selector,
      ).toBe('none');
    }

    for (const status of ['gameover', 'won']) {
      for (const hidden of [true, false]) {
        const overlay: TestElement = {
          classes: [DUEL_CLASS_NAMES.overlay],
          attributes: {
            'data-testid': DUEL_TEST_IDS.overlay,
            ...(hidden ? { hidden: true } : {}),
          },
          ancestors: [
            {
              classes: ['snake-game'],
              attributes: { 'data-status': status },
              ancestors: [],
            },
          ],
        };
        expect(
          effectiveDisplay(overlay, DESKTOP, RULES),
          `duel overlay hidden=${hidden} status=${status}`,
        ).toBe(hidden ? 'none' : 'flex');
      }
    }
  });
});
