import { describe, expect, it } from 'vitest';
import { games } from '../../src/games/registry';
import {
  GAMEPAD_ACTIONS,
  GAMEPAD_GAME_IDS,
  GAMEPAD_HINTS,
  gamepadControlsFor,
  gamepadHintFor,
  type GamepadAction,
} from '../../src/share/gamepad-controls';

/**
 * Structural guard for the gamepad copy on the six complete hub cards.
 *
 * Every complete game appends exactly one `手柄：...` line equal to the shared
 * `GAMEPAD_HINTS` entry for that game, and the hint only names the buttons the
 * game's gamepad contract actually binds. `blank` deliberately carries no
 * gamepad hint.
 */

const HINT_PREFIX = '手柄：';

/** Key labels the shared hint copy uses for each logical action. */
const ACTION_TOKENS: Readonly<Record<GamepadAction, readonly string[]>> = {
  up: ['方向键', '左摇杆'],
  down: ['方向键', '左摇杆'],
  left: ['方向键', '左摇杆'],
  right: ['方向键', '左摇杆'],
  primary: ['A'],
  flag: ['X'],
  restart: ['Y'],
  pause: ['Start'],
};

const completeGames = games.filter((game) => game.meta.id !== 'blank');
const blankGame = games.find((game) => game.meta.id === 'blank');

describe('gamepad hub card controls', () => {
  it('covers the six complete registry games in the shared contract order', () => {
    expect(completeGames.map((game) => game.meta.id)).toEqual([
      ...GAMEPAD_GAME_IDS,
    ]);
    expect(blankGame).toBeDefined();
    expect(GAMEPAD_GAME_IDS).not.toContain('blank');
  });

  it.each(GAMEPAD_GAME_IDS)(
    '%s appends one hint equal to gamepadHintFor and GAMEPAD_HINTS',
    (id) => {
      const game = completeGames.find((candidate) => candidate.meta.id === id);
      expect(game, `missing complete game ${id}`).toBeDefined();
      if (game === undefined) return;

      const controls = game.meta.controls;
      const hint = gamepadHintFor(id);
      expect(hint, `${id} should have a shared hint`).toBeTypeOf('string');
      expect(hint).toBe(GAMEPAD_HINTS[id]);
      expect(hint?.trim().length ?? 0).toBeGreaterThan(0);

      const hintLines = controls.filter((line) =>
        line.startsWith(HINT_PREFIX),
      );
      expect(hintLines, `${id} should append exactly one gamepad line`).toEqual([
        `${HINT_PREFIX}${hint}`,
      ]);
      expect(controls[controls.length - 1]).toBe(`${HINT_PREFIX}${hint}`);
    },
  );

  it.each(GAMEPAD_GAME_IDS)(
    '%s hint mentions only the actions its gamepad contract binds',
    (id) => {
      const hint = gamepadHintFor(id) ?? '';
      const bound = new Set(
        gamepadControlsFor(id).map((control) => control.action),
      );

      const directionActions = GAMEPAD_ACTIONS.filter((action) =>
        ACTION_TOKENS[action].includes('方向键'),
      );
      const hasDirection = directionActions.some((action) => bound.has(action));
      for (const token of ['方向键', '左摇杆']) {
        expect(
          hint.includes(token),
          `${id} ${hasDirection ? 'binds' : 'does not bind'} a direction but ` +
            `its hint ${JSON.stringify(hint)} ` +
            `${hasDirection ? 'does not mention' : 'mentions'} ${token}`,
        ).toBe(hasDirection);
      }

      for (const action of GAMEPAD_ACTIONS) {
        if (directionActions.includes(action)) continue;
        const tokens = ACTION_TOKENS[action];
        if (bound.has(action)) {
          expect(
            tokens.some((token) => hint.includes(token)),
            `${id} binds ${action} but its hint ${JSON.stringify(hint)} ` +
              `does not mention ${tokens.join(' / ')}`,
          ).toBe(true);
        } else {
          for (const token of tokens) {
            expect(
              hint.includes(token),
              `${id} does not bind ${action} but its hint ` +
                `${JSON.stringify(hint)} mentions ${token}`,
            ).toBe(false);
          }
        }
      }
    },
  );

  it('keeps the card copy consistent with each shared action label', () => {
    for (const id of GAMEPAD_GAME_IDS) {
      const game = completeGames.find((candidate) => candidate.meta.id === id);
      expect(game, `missing complete game ${id}`).toBeDefined();
      if (game === undefined) continue;

      const hint = gamepadHintFor(id) ?? '';
      const controls = gamepadControlsFor(id);
      expect(controls.length).toBeGreaterThan(0);
      for (const control of controls) {
        expect(control.label.trim().length).toBeGreaterThan(0);
        if (control.action === 'primary') {
          expect(hint).toContain('A');
        } else if (control.action === 'flag') {
          expect(hint).toContain('X');
        } else if (control.action === 'restart') {
          expect(hint).toContain('Y');
        } else if (control.action === 'pause') {
          expect(hint).toContain('Start');
        }
      }
    }
  });

  it('keeps gamepad copy off the blank canvas card', () => {
    const blankControls = blankGame?.meta.controls ?? [];
    expect(blankControls).not.toEqual(
      expect.arrayContaining([expect.stringContaining(HINT_PREFIX)]),
    );
    for (const line of blankControls) {
      expect(line).not.toContain('手柄');
      expect(line).not.toContain('左摇杆');
      expect(line).not.toContain('gamepad');
    }
    expect(gamepadHintFor('blank')).toBeNull();
    expect(gamepadControlsFor('blank')).toEqual([]);
  });
});
