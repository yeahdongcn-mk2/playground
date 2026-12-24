import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEYBOARD_GAME_IDS } from './keyboard-controls';
import {
  GAMEPAD_ACTIONS,
  GAMEPAD_ACTION_BINDINGS,
  GAMEPAD_CONTROLS,
  GAMEPAD_GAME_IDS,
  GAMEPAD_HINTS,
  GAMEPAD_STANDARD_BUTTONS,
  GAMEPAD_STICK_DEADZONE,
  gamepadControlsFor,
  gamepadHintFor,
  isGamepadGameId,
  type GamepadAction,
  type GamepadGameId,
} from './gamepad-controls';

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'share', 'gamepad-controls.ts'),
  'utf8',
);

const GAMES: readonly GamepadGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
];

const CLASSIC_GAMES: readonly GamepadGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
];

function actionSet(gameId: string): Set<GamepadAction> {
  return new Set(gamepadControlsFor(gameId).map((control) => control.action));
}

describe('shared gamepad table', () => {
  it('covers exactly the six complete games with the keyboard contract ids', () => {
    expect([...GAMEPAD_GAME_IDS]).toEqual([...KEYBOARD_GAME_IDS]);
    expect([...GAMEPAD_GAME_IDS]).toEqual([...GAMES]);
    expect(Object.keys(GAMEPAD_CONTROLS).sort()).toEqual([...GAMES].sort());
    expect(GAMEPAD_CONTROLS).not.toHaveProperty('blank');
    expect(isGamepadGameId('blank')).toBe(false);
    expect(isGamepadGameId('snake')).toBe(true);
    expect(gamepadControlsFor('blank')).toEqual([]);
    expect(gamepadControlsFor('unknown-game')).toEqual([]);
  });

  it('gives every game frozen controls with unique valid actions and copy', () => {
    expect(Object.isFrozen(GAMEPAD_CONTROLS)).toBe(true);
    expect(Object.isFrozen(GAMEPAD_HINTS)).toBe(true);
    expect(Object.isFrozen(GAMEPAD_ACTIONS)).toBe(true);
    for (const gameId of GAMES) {
      const controls = gamepadControlsFor(gameId);
      expect(controls.length, gameId).toBeGreaterThan(0);
      expect(Object.isFrozen(controls), gameId).toBe(true);
      const actions = new Set<GamepadAction>();
      for (const control of controls) {
        expect(Object.isFrozen(control), `${gameId}:${control.action}`).toBe(
          true,
        );
        expect(GAMEPAD_ACTIONS, `${gameId}:${control.action}`).toContain(
          control.action,
        );
        expect(actions.has(control.action), `${gameId}:${control.action}`).toBe(
          false,
        );
        actions.add(control.action);
        expect(
          control.label.trim().length,
          `${gameId}:${control.action}`,
        ).toBeGreaterThan(0);
      }
      expect(Object.isFrozen(GAMEPAD_HINTS[gameId]), gameId).toBe(true);
      expect(GAMEPAD_HINTS[gameId].trim().length, gameId).toBeGreaterThan(0);
    }
  });

  it('keeps the classic game actions aligned with the existing keyboard actions', () => {
    for (const gameId of CLASSIC_GAMES) {
      const actions = actionSet(gameId);
      expect(actions.has('primary'), gameId).toBe(true);
      expect(actions.has('restart'), gameId).toBe(true);
      expect(actions.has('pause'), gameId).toBe(true);
      expect(actions.has('flag'), gameId).toBe(false);
    }
    for (const gameId of ['snake', 'tetris', '2048'] as const) {
      for (const direction of ['up', 'down', 'left', 'right'] as const) {
        expect(actionSet(gameId).has(direction), `${gameId}:${direction}`).toBe(
          true,
        );
      }
    }
    expect([...actionSet('breakout')]).toEqual([
      'left',
      'right',
      'primary',
      'restart',
      'pause',
    ]);
  });

  it('scopes minesweeper and zhen-sha to their existing actions only', () => {
    expect([...actionSet('minesweeper')]).toEqual([
      'up',
      'down',
      'left',
      'right',
      'primary',
      'flag',
      'restart',
    ]);
    expect([...actionSet('zhen-sha')]).toEqual(['primary', 'restart']);
  });
});

describe('gamepad hints', () => {
  it('describes only the actions each game owns', () => {
    for (const gameId of GAMES) {
      const hint = gamepadHintFor(gameId);
      expect(hint, gameId).not.toBeNull();
      expect(hint?.trim().length, gameId).toBeGreaterThan(0);
      const actions = actionSet(gameId);
      expect(hint, gameId).toContain('A');
      expect(hint, gameId).toContain('Y');
      expect(hint?.includes('X') ?? false, gameId).toBe(actions.has('flag'));
      expect(hint?.includes('Start') ?? false, gameId).toBe(
        actions.has('pause'),
      );
      if (gameId === 'zhen-sha') {
        expect(hint?.includes('方向') ?? false, gameId).toBe(false);
      } else {
        expect(hint, gameId).toContain('方向');
      }
      if (gameId === 'breakout') {
        expect(hint, gameId).toContain('左右');
        expect(hint, gameId).not.toMatch(/上|下|旋转/);
      }
    }
    expect(gamepadHintFor('zhen-sha')).toContain('格挡');
    expect(gamepadHintFor('zhen-sha')).toContain('棍击');
    expect(gamepadHintFor('minesweeper')).toContain('翻');
    expect(gamepadHintFor('minesweeper')).toContain('插旗');
  });

  it('falls back safely for unknown games and prototype names', () => {
    for (const gameId of [
      'blank',
      'unknown-game',
      '',
      'snake ',
      'toString',
      '__proto__',
      'constructor',
      'hasOwnProperty',
    ]) {
      expect(() => gamepadControlsFor(gameId), gameId).not.toThrow();
      expect(() => gamepadHintFor(gameId), gameId).not.toThrow();
      const controls = gamepadControlsFor(gameId);
      expect(controls, gameId).toEqual([]);
      expect(Object.isFrozen(controls), gameId).toBe(true);
      expect(gamepadHintFor(gameId), gameId).toBeNull();
    }
  });

  it('returns the shared table entries for known games', () => {
    for (const gameId of GAMES) {
      expect(gamepadControlsFor(gameId)).toBe(GAMEPAD_CONTROLS[gameId]);
      expect(gamepadHintFor(gameId)).toBe(GAMEPAD_HINTS[gameId]);
    }
  });
});

describe('standard gamepad mapping', () => {
  it('pins the standard buttons and the 0.5 left-stick deadzone', () => {
    expect(GAMEPAD_STANDARD_BUTTONS).toEqual({
      primary: 0,
      flag: 2,
      restart: 3,
      pause: 9,
      up: 12,
      down: 13,
      left: 14,
      right: 15,
    });
    expect(GAMEPAD_STICK_DEADZONE).toBe(0.5);

    const expectedButton: Readonly<Record<string, number>> = {
      primary: 0,
      flag: 2,
      restart: 3,
      pause: 9,
      up: 12,
      down: 13,
      left: 14,
      right: 15,
    };
    for (const [action, button] of Object.entries(expectedButton)) {
      const bindings = GAMEPAD_ACTION_BINDINGS.filter(
        (binding) => binding.action === action,
      );
      expect(
        bindings.some((binding) => binding.button === button),
        action,
      ).toBe(true);
    }
  });

  it('maps four directions from d-pad buttons and left-stick axes, with no extra buttons', () => {
    const expectedStick: Readonly<
      Record<string, { axis: number; direction: -1 | 1 }>
    > = {
      up: { axis: 1, direction: -1 },
      down: { axis: 1, direction: 1 },
      left: { axis: 0, direction: -1 },
      right: { axis: 0, direction: 1 },
    };
    for (const [action, expected] of Object.entries(expectedStick)) {
      const sticks = GAMEPAD_ACTION_BINDINGS.filter(
        (binding) =>
          binding.action === action && binding.button === undefined,
      );
      expect(sticks, action).toEqual([
        {
          action,
          axis: expected.axis,
          direction: expected.direction,
          deadzone: 0.5,
        },
      ]);
    }

    const mappedButtons = GAMEPAD_ACTION_BINDINGS.flatMap((binding) =>
      binding.button === undefined ? [] : [binding.button],
    );
    expect([...mappedButtons].sort((left, right) => left - right)).toEqual([
      0, 2, 3, 9, 12, 13, 14, 15,
    ]);
    for (const binding of GAMEPAD_ACTION_BINDINGS) {
      expect(Object.isFrozen(binding)).toBe(true);
      expect(
        binding.button !== undefined ||
          (binding.axis !== undefined && binding.direction !== undefined),
      ).toBe(true);
    }
    expect(GAMEPAD_ACTION_BINDINGS.every((binding) => binding.button !== 1)).toBe(
      true,
    );
  });
});

describe('module purity guard', () => {
  it('imports nothing and never reaches a game view or engine', () => {
    expect(SOURCE).not.toMatch(/\bfrom\s+['"]/);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
    expect(SOURCE).not.toMatch(/\brequire\s*\(/);
    expect(SOURCE).not.toMatch(/\.\.\/games\//);
  });

  it('does not read clocks, randomness, storage, the browser or the network', () => {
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
