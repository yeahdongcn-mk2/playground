import { readFileSync } from 'node:fs';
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
  NATIVE_ACTIVATION_CODES,
  announcerMessageFor,
  isInteractiveFocusTarget,
  isKeyboardGameId,
  keyboardActionForCode,
  keyboardControlFor,
  keyboardControlsFor,
  keyboardControlsForCode,
  shouldPreserveNativeActivation,
  type KeyboardControl,
  type KeyboardGameId,
  type KeyboardPhase,
} from './keyboard-controls';

const SOURCE = readFileSync(
  new URL('./keyboard-controls.ts', import.meta.url),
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

const CLASSIC_GAMES: readonly KeyboardGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
];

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
      '[role="button"]',
    ]) {
      expect(INTERACTIVE_FOCUS_SELECTOR).toContain(selector);
    }
    expect([...NATIVE_ACTIVATION_CODES]).toEqual(['Enter', 'Space']);
    expect(INTERACTIVE_ROLES).toContain('button');
  });

  it('keeps the selector role list identical to INTERACTIVE_ROLES', () => {
    const selectorRoles = [
      ...INTERACTIVE_FOCUS_SELECTOR.matchAll(/\[role="([^"]+)"\]/g),
    ].map((match) => match[1]);
    expect(selectorRoles).toEqual([...INTERACTIVE_ROLES]);
  });

  it('lists every interactive role in the selector and predicate', () => {
    for (const role of INTERACTIVE_ROLES) {
      expect(INTERACTIVE_FOCUS_SELECTOR).toContain(`[role="${role}"]`);
      expect(
        isInteractiveFocusTarget({ tagName: 'div', role }),
        role,
      ).toBe(true);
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

  it('keeps each game-specific existing copy and falls back for the rest', () => {
    expect(Object.keys(ANNOUNCER_GAME_MESSAGES).sort()).toEqual(
      [...GAMES].sort(),
    );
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
