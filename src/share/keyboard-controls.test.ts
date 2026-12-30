// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANNOUNCER_ARIA_LIVE,
  ANNOUNCER_EVENTS,
  ANNOUNCER_GAME_MESSAGES,
  ANNOUNCER_MESSAGES,
  ANNOUNCER_SELECTOR,
  INTERACTIVE_FOCUS_SELECTOR,
  INTERACTIVE_ROLES,
  KEYBOARD_CONTROLS,
  KEYBOARD_GAME_IDS,
  KEYCAP_LABELS,
  NATIVE_ACTIVATION_CODES,
  UNKNOWN_KEYCAP_LABEL,
  announcerMessageFor,
  isInteractiveFocusTarget,
  isKeyboardGameId,
  keycapLabelForCode,
  keyboardActionForCode,
  keyboardControlFor,
  keyboardControlsFor,
  keyboardControlsForCode,
  keyboardKeycapFor,
  keyboardKeycapsFor,
  shouldPreserveNativeActivation,
  type FocusTargetDescriptor,
  type KeyboardControl,
  type KeyboardGameId,
  type KeyboardKeycapCode,
  type KeyboardPhase,
} from './keyboard-controls';

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'share', 'keyboard-controls.ts'),
  'utf8',
);

const GAMES: readonly KeyboardGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];

type ClassicGameId = 'snake' | 'tetris' | '2048' | 'breakout';

const CLASSIC_GAMES: readonly ClassicGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
];

const EXPECTED_KEYCAP_LABELS = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  KeyW: 'W',
  KeyA: 'A',
  KeyS: 'S',
  KeyD: 'D',
  Space: '空格',
  Enter: 'Enter',
  KeyP: 'P',
  Escape: 'Esc',
  KeyR: 'R',
  KeyF: 'F',
} as const satisfies Readonly<Record<KeyboardKeycapCode, string>>;

/** Codes and keycaps shown by each classic game's current control panel. */
const CLASSIC_PANEL_KEYCAPS: Readonly<
  Record<ClassicGameId, readonly (readonly [string, string])[]>
> = {
  snake: [
    ['ArrowUp', '↑'],
    ['ArrowDown', '↓'],
    ['ArrowLeft', '←'],
    ['ArrowRight', '→'],
    ['KeyW', 'W'],
    ['KeyA', 'A'],
    ['KeyS', 'S'],
    ['KeyD', 'D'],
    ['Space', '空格'],
    ['Enter', 'Enter'],
    ['KeyP', 'P'],
    ['Escape', 'Esc'],
    ['KeyR', 'R'],
  ],
  tetris: [
    ['ArrowLeft', '←'],
    ['ArrowRight', '→'],
    ['KeyA', 'A'],
    ['KeyD', 'D'],
    ['ArrowUp', '↑'],
    ['KeyW', 'W'],
    ['ArrowDown', '↓'],
    ['KeyS', 'S'],
    ['Space', '空格'],
    ['KeyP', 'P'],
    ['Escape', 'Esc'],
    ['KeyR', 'R'],
  ],
  '2048': [
    ['ArrowUp', '↑'],
    ['ArrowDown', '↓'],
    ['ArrowLeft', '←'],
    ['ArrowRight', '→'],
    ['KeyW', 'W'],
    ['KeyA', 'A'],
    ['KeyS', 'S'],
    ['KeyD', 'D'],
    ['Space', '空格'],
    ['Enter', 'Enter'],
    ['KeyP', 'P'],
    ['Escape', 'Esc'],
    ['KeyR', 'R'],
  ],
  breakout: [
    ['ArrowLeft', '←'],
    ['ArrowRight', '→'],
    ['KeyA', 'A'],
    ['KeyD', 'D'],
    ['Space', '空格'],
    ['Enter', 'Enter'],
    ['KeyR', 'R'],
  ],
};

const PHASES: readonly KeyboardPhase[] = ['press', 'release', 'tap'];

const CLASSIC_DIRECTION_CODES = [
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
] as const;

function byCode(gameId: KeyboardGameId): ReadonlyMap<string, KeyboardControl[]> {
  const grouped = new Map<string, KeyboardControl[]>();
  for (const control of keyboardControlsFor(gameId)) {
    const list = grouped.get(control.code) ?? [];
    list.push(control);
    grouped.set(control.code, list);
  }
  return grouped;
}

describe('shared keyboard table', () => {
  it('covers exactly the six complete games and excludes blank', () => {
    expect([...KEYBOARD_GAME_IDS]).toEqual([...GAMES]);
    expect(Object.keys(KEYBOARD_CONTROLS).sort()).toEqual([...GAMES].sort());
    expect(KEYBOARD_CONTROLS).not.toHaveProperty('blank');
    expect(isKeyboardGameId('blank')).toBe(false);
    expect(keyboardControlsFor('blank')).toEqual([]);
    expect(keyboardControlsFor('unknown-game')).toEqual([]);
  });

  it('gives every game a non-empty table with stable codes, copy and phases', () => {
    expect(Object.isFrozen(KEYBOARD_CONTROLS)).toBe(true);
    for (const gameId of GAMES) {
      const controls = keyboardControlsFor(gameId);
      expect(controls.length, gameId).toBeGreaterThan(0);
      expect(Object.isFrozen(controls), gameId).toBe(true);
      for (const control of controls) {
        expect(Object.isFrozen(control), `${gameId}:${control.code}`).toBe(true);
        expect(control.code, gameId).toMatch(/^[A-Z][A-Za-z0-9]*$/);
        expect(control.action.trim().length, `${gameId}:${control.code}`).toBeGreaterThan(0);
        expect(PHASES, `${gameId}:${control.code}`).toContain(control.phase);
      }
    }
  });

  it('never repeats a code inside one game except a press/release pair', () => {
    for (const gameId of GAMES) {
      for (const [code, controls] of byCode(gameId)) {
        if (controls.length === 1) {
          continue;
        }
        expect(controls.length, `${gameId}:${code}`).toBe(2);
        expect(
          controls.map((control) => control.phase).sort(),
          `${gameId}:${code}`,
        ).toEqual(['press', 'release']);
      }
    }
  });

  it('binds Zhen Sha Space and Enter as press/release pairs', () => {
    for (const code of ['Space', 'Enter']) {
      const controls = keyboardControlsForCode('zhen-sha', code);
      expect(controls.map((control) => control.phase).sort(), code).toEqual([
        'press',
        'release',
      ]);

      const press = keyboardControlFor('zhen-sha', code, 'press');
      const release = keyboardControlFor('zhen-sha', code, 'release');
      expect(press?.action, code).toContain('格挡');
      expect(press?.action, code).toContain('蓄势');
      expect(release?.action, code).toContain('棍击');
      expect(release?.action, code).toContain('短按');
      expect(release?.action, code).toContain('格挡');
    }
  });

  it('keeps the Minesweeper arrows, reveal keys and KeyF flag toggle', () => {
    const codes = new Set(
      keyboardControlsFor('minesweeper').map((control) => control.code),
    );
    for (const code of [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Enter',
      'Space',
      'KeyF',
    ]) {
      expect(codes.has(code), code).toBe(true);
    }
    expect(keyboardControlFor('minesweeper', 'KeyF')?.action).toContain('插旗');
    expect(keyboardControlFor('minesweeper', 'Enter')?.action).toContain('翻开');
    expect(keyboardControlFor('minesweeper', 'Space')?.action).toContain('翻开');
    for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      expect(keyboardControlFor('minesweeper', code)?.action).toContain('焦点');
    }
  });

  it('keeps arrows/WASD, Space/Enter, KeyR and P/Escape for classic games', () => {
    for (const gameId of CLASSIC_GAMES) {
      const codes = new Set(
        keyboardControlsFor(gameId).map((control) => control.code),
      );
      for (const code of [...CLASSIC_DIRECTION_CODES, 'Space', 'Enter', 'KeyR', 'KeyP', 'Escape']) {
        expect(codes.has(code), `${gameId}:${code}`).toBe(true);
      }
      expect(keyboardControlFor(gameId, 'Space')?.action, gameId).toContain('开始');
      expect(keyboardControlFor(gameId, 'Space')?.action, gameId).toContain('继续');
      expect(keyboardControlFor(gameId, 'Enter')?.action, gameId).toContain('继续');
      expect(keyboardControlFor(gameId, 'KeyR')?.action, gameId).toContain('重');
      expect(keyboardControlFor(gameId, 'KeyP')?.action, gameId).toContain('暂停');
      expect(keyboardControlFor(gameId, 'Escape')?.action, gameId).toContain('暂停');
    }
  });
});

describe('keyboard lookup helpers', () => {
  it('returns the same frozen table for each game and an empty list otherwise', () => {
    for (const gameId of GAMES) {
      const first = keyboardControlsFor(gameId);
      expect(first).toBe(KEYBOARD_CONTROLS[gameId]);
      expect(keyboardControlsFor(gameId)).toBe(first);
      expect(keyboardControlsForCode(gameId, 'NoSuchKey')).toEqual([]);
    }
    expect(Object.isFrozen(keyboardControlsFor('blank'))).toBe(true);
  });

  it('looks up controls by code and optional phase', () => {
    expect(keyboardControlFor('snake', 'ArrowLeft')?.action).toBe('向左转向');
    expect(keyboardControlFor('minesweeper', 'KeyF')?.phase).toBe('tap');
    expect(keyboardControlFor('zhen-sha', 'Space')?.phase).toBe('press');
    expect(keyboardControlFor('zhen-sha', 'Space', 'release')?.phase).toBe(
      'release',
    );
    expect(keyboardControlFor('zhen-sha', 'Space', 'tap')).toBeNull();
    expect(keyboardControlFor('snake', 'KeyF')).toBeNull();
    expect(keyboardControlFor('blank', 'ArrowLeft')).toBeNull();
    expect(keyboardControlsForCode('zhen-sha', 'Space')).toHaveLength(2);

    const phases = [undefined, 'press', 'release', 'tap'] as const;
    for (const gameId of GAMES) {
      const controls = keyboardControlsFor(gameId);
      for (const control of controls) {
        expect(Object.keys(control).sort(), `${gameId}:${control.code}`).toEqual([
          'action',
          'code',
          'phase',
        ]);
        expect(Object.isFrozen(control), `${gameId}:${control.code}`).toBe(true);
      }
      for (const code of new Set(controls.map((control) => control.code))) {
        const byCode = controls.filter((control) => control.code === code);
        expect(keyboardControlsForCode(gameId, code), `${gameId}:${code}`).toEqual(
          byCode,
        );
        for (const phase of phases) {
          const matching = byCode.filter(
            (control) => phase === undefined || control.phase === phase,
          );
          const expected =
            matching.find((control) => control.phase === 'tap') ??
            matching.find((control) => control.phase === 'press') ??
            matching[0] ??
            null;
          expect(
            keyboardControlFor(gameId, code, phase),
            `${gameId}:${code}:${String(phase)}`,
          ).toBe(expected);
        }
      }
      expect(keyboardControlsForCode(gameId, 'NoSuchKey')).toEqual([]);
      expect(keyboardControlFor(gameId, 'NoSuchKey')).toBeNull();
    }
  });

  it('returns both entries for every press/release code and one otherwise', () => {
    const pairedCodes: readonly (readonly [KeyboardGameId, string])[] = [
      ['zhen-sha', 'Space'],
      ['zhen-sha', 'Enter'],
      ['tetris', 'ArrowDown'],
      ['tetris', 'KeyS'],
      ['breakout', 'ArrowLeft'],
      ['breakout', 'ArrowRight'],
      ['breakout', 'KeyA'],
      ['breakout', 'KeyD'],
    ];
    for (const [gameId, code] of pairedCodes) {
      const controls = keyboardControlsForCode(gameId, code);
      expect(controls, `${gameId}:${code}`).toHaveLength(2);
      expect(
        controls.map((control) => control.phase).sort(),
        `${gameId}:${code}`,
      ).toEqual(['press', 'release']);
    }

    expect(keyboardControlsForCode('snake', 'ArrowUp')).toHaveLength(1);
    expect(keyboardControlsForCode('blank', 'Space')).toEqual([]);
    expect(keyboardControlsForCode('2048', 'Space')).toHaveLength(1);
    expect(keyboardControlsForCode('tetris', 'Space')).toHaveLength(1);
    expect(keyboardControlsForCode('breakout', 'ArrowUp')).toHaveLength(1);
  });

  it('returns action copy by code and never mutates the table', () => {
    expect(keyboardActionForCode('snake', 'ArrowUp')).toBe('向上转向');
    expect(keyboardActionForCode('minesweeper', 'KeyF')).toBe('切换插旗');
    expect(keyboardActionForCode('zhen-sha', 'Enter', 'press')).toContain(
      '格挡',
    );
    expect(keyboardActionForCode('zhen-sha', 'Enter', 'release')).toContain(
      '棍击',
    );
    expect(keyboardActionForCode('unknown-game', 'ArrowUp')).toBeNull();
    expect(keyboardActionForCode('snake', 'NoSuchKey')).toBeNull();

    const snapshot = [...keyboardControlsFor('snake')];
    expect(keyboardControlsFor('snake')).toEqual(snapshot);
    expect(keyboardActionForCode('snake', 'ArrowUp')).toBe(
      keyboardActionForCode('snake', 'ArrowUp'),
    );
  });
});

describe('keyboard panel keycap contract', () => {
  it('pins the display label for every shared control code', () => {
    expect(Object.isFrozen(KEYCAP_LABELS)).toBe(true);
    expect(KEYCAP_LABELS).toEqual(EXPECTED_KEYCAP_LABELS);
    for (const gameId of GAMES) {
      for (const control of keyboardControlsFor(gameId)) {
        const expected =
          EXPECTED_KEYCAP_LABELS[
            control.code as keyof typeof EXPECTED_KEYCAP_LABELS
          ];
        expect(
          Object.hasOwn(KEYCAP_LABELS, control.code),
          `${gameId}:${control.code}`,
        ).toBe(true);
        expect(
          keycapLabelForCode(control.code),
          `${gameId}:${control.code}`,
        ).toBe(expected);
        expect(
          keycapLabelForCode(control.code),
          `${gameId}:${control.code}`,
        ).not.toBe(UNKNOWN_KEYCAP_LABEL);
      }
    }
    expect(keycapLabelForCode('KeyF')).toBe('F');
  });

  it('closes keycap codes at compile time while keeping the runtime fallback', () => {
    // @ts-expect-error misspelled keycap codes are not part of KeyboardKeycapCode
    const misspelled: KeyboardKeycapCode = 'Space ';
    expect(misspelled).toBe('Space ');
    expect(keycapLabelForCode(misspelled)).toBe(UNKNOWN_KEYCAP_LABEL);
    // @ts-expect-error KEYCAP_LABELS is not indexed by arbitrary strings
    expect(KEYCAP_LABELS['Space ']).toBeUndefined();
  });

  it('maps every code shown in the four classic control panels to its keycap', () => {
    for (const gameId of CLASSIC_GAMES) {
      const tableCodes = new Set(
        keyboardControlsFor(gameId).map((control) => control.code),
      );
      const keycapByCode = new Map(
        keyboardKeycapsFor(gameId).map((entry) => [entry.code, entry.keycap]),
      );
      const expected = CLASSIC_PANEL_KEYCAPS[gameId];
      expect(expected.length, gameId).toBeGreaterThan(0);
      for (const [code, keycap] of expected) {
        expect(tableCodes.has(code), `${gameId}:${code}`).toBe(true);
        expect(keycapLabelForCode(code), `${gameId}:${code}`).toBe(keycap);
        expect(keyboardKeycapFor(gameId, code), `${gameId}:${code}`).toBe(
          keycap,
        );
        expect(keycapByCode.get(code), `${gameId}:${code}`).toBe(keycap);
      }
      expect(
        new Set(expected.map(([code]) => code)).size,
        `${gameId}: duplicate panel code`,
      ).toBe(expected.length);
    }
  });

  it('keeps the 2048 panel fixture identical to keyboardKeycapsFor("2048")', () => {
    const sortByCode = (
      entries: readonly (readonly [string, string])[],
    ): (readonly [string, string])[] =>
      [...entries].sort(([left], [right]) => left.localeCompare(right));
    const fixture = sortByCode(CLASSIC_PANEL_KEYCAPS['2048']);
    const shared = sortByCode(
      keyboardKeycapsFor('2048').map(
        ({ code, keycap }) => [code, keycap] as const,
      ),
    );
    expect(fixture).toEqual(shared);
  });

  it('derives distinct frozen keycaps in keyboardControlsFor order', () => {
    for (const gameId of GAMES) {
      const keycaps = keyboardKeycapsFor(gameId);
      expect(Object.isFrozen(keycaps), gameId).toBe(true);
      expect(keycaps.map((entry) => entry.code), gameId).toEqual([
        ...byCode(gameId).keys(),
      ]);
      for (const entry of keycaps) {
        expect(Object.isFrozen(entry), `${gameId}:${entry.code}`).toBe(true);
        expect(entry.keycap, `${gameId}:${entry.code}`).toBe(
          keycapLabelForCode(entry.code),
        );
        expect(entry.keycap, `${gameId}:${entry.code}`).not.toBe(
          UNKNOWN_KEYCAP_LABEL,
        );
      }
    }
    expect(
      keyboardKeycapsFor('tetris').filter((entry) => entry.code === 'ArrowDown'),
    ).toHaveLength(1);
    expect(
      keyboardKeycapsFor('breakout').filter((entry) => entry.code === 'ArrowLeft'),
    ).toHaveLength(1);
    expect(keyboardKeycapsFor('snake')).toEqual(keyboardKeycapsFor('snake'));
  });

  it('falls back safely for unknown codes, games and prototype names', () => {
    expect(UNKNOWN_KEYCAP_LABEL).toBe('?');
    for (const code of [
      '',
      'NoSuchKey',
      'keyr',
      'Space ',
      'toString',
      '__proto__',
      'constructor',
      'hasOwnProperty',
    ]) {
      expect(() => keycapLabelForCode(code), code).not.toThrow();
      expect(keycapLabelForCode(code), code).toBe(UNKNOWN_KEYCAP_LABEL);
    }
    for (const gameId of [
      'blank',
      'unknown-game',
      '',
      'snake ',
      'toString',
      '__proto__',
    ]) {
      expect(() => keyboardKeycapsFor(gameId), gameId).not.toThrow();
      const keycaps = keyboardKeycapsFor(gameId);
      expect(keycaps, gameId).toEqual([]);
      expect(Object.isFrozen(keycaps), gameId).toBe(true);
      expect(() => keyboardKeycapFor(gameId, 'Space'), gameId).not.toThrow();
      expect(keyboardKeycapFor(gameId, 'Space'), gameId).toBeNull();
    }
    expect(keyboardKeycapFor('snake', 'NoSuchKey')).toBeNull();
    expect(keyboardKeycapFor('snake', 'KeyF')).toBeNull();
    expect(keyboardKeycapFor('minesweeper', 'KeyF')).toBe('F');
    expect(keyboardKeycapFor('zhen-sha', 'Space')).toBe('空格');
  });
});

describe('focus rule', () => {
  const interactiveTargets = [
    { tagName: 'A', href: '#/games' },
    { tagName: 'a', href: '' },
    { tagName: 'BUTTON' },
    { tagName: 'button' },
    { tagName: 'input' },
    { tagName: 'SELECT' },
    { tagName: 'textarea' },
    { tagName: 'div', role: 'button' },
    { tagName: 'span', role: 'link' },
    { tagName: 'div', role: 'textbox' },
    { tagName: 'div', role: '  BUTTON  checkbox ' },
    { tagName: 'div', isContentEditable: true },
  ];

  const nonInteractiveTargets = [
    null,
    undefined,
    { tagName: 'A' },
    { tagName: 'DIV' },
    { tagName: 'div', role: 'presentation' },
    { tagName: 'div', role: 'region' },
    { tagName: 'div', isContentEditable: false },
  ];

  it('names the controls whose native activation must be kept', () => {
    for (const selector of [
      'a[href]',
      'button',
      'input',
      'select',
      'textarea',
      '[role~="button" i]',
      '[contenteditable=""]',
      '[contenteditable="true" i]',
      '[contenteditable="plaintext-only" i]',
    ]) {
      expect(INTERACTIVE_FOCUS_SELECTOR).toContain(selector);
    }
    expect([...NATIVE_ACTIVATION_CODES]).toEqual(['Enter', 'Space']);
    expect(INTERACTIVE_ROLES).toContain('button');
  });

  it('keeps the selector role list identical to INTERACTIVE_ROLES', () => {
    const selectorRoles = [
      ...INTERACTIVE_FOCUS_SELECTOR.matchAll(/\[role~="([^"]+)" i\]/g),
    ].map((match) => match[1]);
    expect(selectorRoles).toEqual([...INTERACTIVE_ROLES]);
  });

  it('lists every interactive role in the selector and predicate', () => {
    for (const role of INTERACTIVE_ROLES) {
      expect(INTERACTIVE_FOCUS_SELECTOR).toContain(`[role~="${role}" i]`);
      expect(
        isInteractiveFocusTarget({ tagName: 'div', role }),
        role,
      ).toBe(true);
    }
  });

  it('agrees with isInteractiveFocusTarget for a standalone element via closest()', () => {
    const cases: readonly {
      readonly html: string;
      readonly target: FocusTargetDescriptor;
      readonly expected: boolean;
    }[] = [
      {
        html: '<a href="#/games">x</a>',
        target: { tagName: 'A', href: '#/games' },
        expected: true,
      },
      {
        html: '<a>x</a>',
        target: { tagName: 'A', href: null },
        expected: false,
      },
      { html: '<button>x</button>', target: { tagName: 'BUTTON' }, expected: true },
      { html: '<input>', target: { tagName: 'INPUT' }, expected: true },
      { html: '<select></select>', target: { tagName: 'SELECT' }, expected: true },
      { html: '<textarea></textarea>', target: { tagName: 'TEXTAREA' }, expected: true },
      {
        html: '<div role="button">x</div>',
        target: { tagName: 'DIV', role: 'button' },
        expected: true,
      },
      {
        html: '<div role="BUTTON">x</div>',
        target: { tagName: 'DIV', role: 'BUTTON' },
        expected: true,
      },
      {
        html: '<div role="  BUTTON  checkbox ">x</div>',
        target: { tagName: 'DIV', role: '  BUTTON  checkbox ' },
        expected: true,
      },
      {
        html: '<div role="foo button">x</div>',
        target: { tagName: 'DIV', role: 'foo button' },
        expected: true,
      },
      {
        html: '<div role="menuitemradio">x</div>',
        target: { tagName: 'DIV', role: 'menuitemradio' },
        expected: true,
      },
      {
        html: '<div role="presentation">x</div>',
        target: { tagName: 'DIV', role: 'presentation' },
        expected: false,
      },
      {
        html: '<div contenteditable="">x</div>',
        target: { tagName: 'DIV', isContentEditable: true },
        expected: true,
      },
      {
        html: '<div contenteditable="true">x</div>',
        target: { tagName: 'DIV', isContentEditable: true },
        expected: true,
      },
      {
        html: '<div contenteditable="TRUE">x</div>',
        target: { tagName: 'DIV', isContentEditable: true },
        expected: true,
      },
      {
        html: '<div contenteditable="plaintext-only">x</div>',
        target: { tagName: 'DIV', isContentEditable: true },
        expected: true,
      },
      {
        html: '<div contenteditable="false">x</div>',
        target: { tagName: 'DIV', isContentEditable: false },
        expected: false,
      },
      { html: '<div>x</div>', target: { tagName: 'DIV' }, expected: false },
    ];

    for (const { html, target, expected } of cases) {
      const host = document.createElement('div');
      host.innerHTML = html;
      const element = host.firstElementChild;
      expect(element, html).not.toBeNull();
      const matchedBySelector =
        element?.closest(INTERACTIVE_FOCUS_SELECTOR) !== null;
      expect(matchedBySelector, `selector: ${html}`).toBe(expected);
      expect(isInteractiveFocusTarget(target), `predicate: ${html}`).toBe(
        expected,
      );
    }
  });

  it('documents ancestor matching: closest() sees interactive hosts, predicate sees one element', () => {
    const nestedCases: readonly {
      readonly html: string;
      readonly inner: FocusTargetDescriptor;
      readonly outer: FocusTargetDescriptor;
      readonly outerTagName: string;
    }[] = [
      {
        html: '<button><span tabindex="0">x</span></button>',
        inner: { tagName: 'SPAN' },
        outer: { tagName: 'BUTTON' },
        outerTagName: 'BUTTON',
      },
      {
        html: '<div contenteditable="true"><span contenteditable="false" tabindex="0">x</span></div>',
        inner: { tagName: 'SPAN', isContentEditable: false },
        outer: { tagName: 'DIV', isContentEditable: true },
        outerTagName: 'DIV',
      },
      {
        html: '<div role="button"><span tabindex="0">x</span></div>',
        inner: { tagName: 'SPAN' },
        outer: { tagName: 'DIV', role: 'button' },
        outerTagName: 'DIV',
      },
    ];

    for (const { html, inner, outer, outerTagName } of nestedCases) {
      const host = document.createElement('div');
      host.innerHTML = html;
      const innerElement = host.querySelector('span');
      expect(innerElement, html).not.toBeNull();
      const matched = innerElement?.closest(INTERACTIVE_FOCUS_SELECTOR);
      expect(matched?.tagName, `closest(): ${html}`).toBe(outerTagName);
      expect(isInteractiveFocusTarget(inner), `inner predicate: ${html}`).toBe(
        false,
      );
      expect(isInteractiveFocusTarget(outer), `outer predicate: ${html}`).toBe(
        true,
      );
    }
  });

  it('treats links, buttons, inputs and ARIA controls as interactive', () => {
    for (const target of interactiveTargets) {
      expect(isInteractiveFocusTarget(target), JSON.stringify(target)).toBe(
        true,
      );
      expect(
        shouldPreserveNativeActivation(target, 'Enter'),
        JSON.stringify(target),
      ).toBe(true);
      expect(
        shouldPreserveNativeActivation(target, 'Space'),
        JSON.stringify(target),
      ).toBe(true);
    }
  });

  it('does not intercept Enter/Space outside interactive controls', () => {
    for (const target of nonInteractiveTargets) {
      expect(isInteractiveFocusTarget(target), JSON.stringify(target)).toBe(
        false,
      );
      expect(
        shouldPreserveNativeActivation(target, 'Enter'),
        JSON.stringify(target),
      ).toBe(false);
      expect(
        shouldPreserveNativeActivation(target, 'Space'),
        JSON.stringify(target),
      ).toBe(false);
    }
  });

  it('only reserves Enter and Space; other game keys still pass through', () => {
    const button = { tagName: 'button' };
    expect(shouldPreserveNativeActivation(button, 'ArrowLeft')).toBe(false);
    expect(shouldPreserveNativeActivation(button, 'KeyR')).toBe(false);
    expect(shouldPreserveNativeActivation(button, 'KeyF')).toBe(false);
    expect(shouldPreserveNativeActivation(button, 'Escape')).toBe(false);
  });
});

describe('screen-reader announcer contract', () => {
  it('pins the existing polite live region selector and attributes', () => {
    expect(ANNOUNCER_SELECTOR).toBe('[data-testid="announcer"]');
    expect(ANNOUNCER_ARIA_LIVE).toBe('polite');
  });

  it('defines the established announcement events and copy', () => {
    for (const event of [
      'start',
      'pause',
      'resume',
      'end',
      'flag',
      'mine',
      'win',
    ]) {
      expect(ANNOUNCER_EVENTS).toContain(event);
      expect(ANNOUNCER_MESSAGES[event as keyof typeof ANNOUNCER_MESSAGES].length).toBeGreaterThan(0);
    }
    expect(ANNOUNCER_MESSAGES.start).toContain('开始');
    expect(ANNOUNCER_MESSAGES.pause).toContain('暂停');
    expect(ANNOUNCER_MESSAGES.resume).toContain('继续');
    expect(ANNOUNCER_MESSAGES.end).toContain('结束');
    expect(ANNOUNCER_MESSAGES.flag).toContain('插旗');
    expect(ANNOUNCER_MESSAGES.mine).toContain('地雷');
    expect(ANNOUNCER_MESSAGES.win).toMatch(/胜利|赢/);
    expect(Object.isFrozen(ANNOUNCER_MESSAGES)).toBe(true);
  });

  it('pins the game-specific copy that differs from the fallback', () => {
    expect(Object.keys(ANNOUNCER_GAME_MESSAGES).sort()).toEqual(
      [...GAMES].sort(),
    );
    expect(ANNOUNCER_GAME_MESSAGES.snake).toEqual({
      win: '你赢了，棋盘已被填满',
    });
    expect(ANNOUNCER_GAME_MESSAGES.tetris).toEqual({});
    expect(ANNOUNCER_GAME_MESSAGES['2048']).toEqual({
      resume: '继续上一局',
      end: '游戏结束，无路可走',
    });
    expect(ANNOUNCER_GAME_MESSAGES.breakout).toEqual({
      resume: '继续上一局',
      end: '游戏结束，生命用完了',
    });
    expect(ANNOUNCER_GAME_MESSAGES.minesweeper).toEqual({
      resume: '已继续上一局',
      win: '扫雷成功，全部安全格已翻开',
    });
    expect(ANNOUNCER_GAME_MESSAGES['zhen-sha']).toEqual({
      start: '新的一局开始',
      win: '你赢了，一棍定魂',
    });

    for (const gameId of GAMES) {
      for (const [event, message] of Object.entries(
        ANNOUNCER_GAME_MESSAGES[gameId],
      )) {
        expect(ANNOUNCER_EVENTS, `${gameId}.${event}`).toContain(event);
        expect(
          message,
          `${gameId}.${event} duplicates the fallback`,
        ).not.toBe(ANNOUNCER_MESSAGES[event as keyof typeof ANNOUNCER_MESSAGES]);
      }
    }
  });

  it('resolves existing view copy and falls back for shared or absent copy', () => {
    expect(announcerMessageFor('minesweeper', 'win')).toBe(
      '扫雷成功，全部安全格已翻开',
    );
    expect(announcerMessageFor('minesweeper', 'mine')).toBe(
      '踩到地雷，本局结束',
    );
    expect(announcerMessageFor('minesweeper', 'resume')).toBe('已继续上一局');
    expect(announcerMessageFor('zhen-sha', 'start')).toBe('新的一局开始');
    expect(announcerMessageFor('zhen-sha', 'win')).toBe('你赢了，一棍定魂');
    expect(announcerMessageFor('zhen-sha', 'defeat')).toBe('你被黑煞击倒');
    expect(announcerMessageFor('2048', 'end')).toBe('游戏结束，无路可走');
    expect(announcerMessageFor('breakout', 'end')).toBe('游戏结束，生命用完了');
    expect(announcerMessageFor('snake', 'win')).toBe('你赢了，棋盘已被填满');
    expect(announcerMessageFor('snake', 'flag')).toBe('已插旗');
    expect(announcerMessageFor('blank', 'start')).toBe('游戏开始');

    // Shared copy is not duplicated in the per-game overrides, including the
    // restart announcement that breakout does not actually emit.
    expect(ANNOUNCER_GAME_MESSAGES.breakout).not.toHaveProperty('restart');
    expect(announcerMessageFor('breakout', 'restart')).toBe(
      ANNOUNCER_MESSAGES.restart,
    );
    expect(announcerMessageFor('snake', 'pause')).toBe(ANNOUNCER_MESSAGES.pause);
    expect(announcerMessageFor('tetris', 'start')).toBe(ANNOUNCER_MESSAGES.start);
    expect(announcerMessageFor('breakout', 'start')).toBe(
      ANNOUNCER_MESSAGES.start,
    );
    expect(announcerMessageFor('minesweeper', 'restart')).toBe(
      ANNOUNCER_MESSAGES.restart,
    );

    for (const gameId of GAMES) {
      for (const event of ANNOUNCER_EVENTS) {
        expect(announcerMessageFor(gameId, event).length, gameId).toBeGreaterThan(
          0,
        );
      }
    }
  });
});

describe('module purity guard', () => {
  it('imports nothing and never reaches a game view or engine', () => {
    expect(SOURCE).not.toMatch(/\bfrom\s+['"]/);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
    expect(SOURCE).not.toMatch(/\brequire\s*\(/);
    expect(SOURCE).not.toMatch(/\.\.\/games\//);
  });

  it('does not read clocks, randomness, storage, the DOM or the network', () => {
    expect(SOURCE).not.toMatch(/\bDate\b/);
    expect(SOURCE).not.toMatch(/\bperformance\b/);
    expect(SOURCE).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(SOURCE).not.toMatch(/\b(?:localStorage|sessionStorage|indexedDB)\b/);
    expect(SOURCE).not.toMatch(/\b(?:window|document|navigator)\b/);
    expect(SOURCE).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket)\b/);
    expect(SOURCE).not.toMatch(/\b(?:setTimeout|setInterval|requestAnimationFrame)\b/);
    expect(SOURCE).not.toMatch(/playground:v1:/);
  });
});
