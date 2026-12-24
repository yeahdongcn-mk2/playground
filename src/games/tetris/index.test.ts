import { describe, expect, it } from 'vitest';
import { keyboardControlsFor } from '../../share/keyboard-controls';
import { DUEL_KEY_BINDINGS, resolveDuelKeyAction } from './duel-view-contract';
import { tetrisGame } from './index';

/** Hub card copy for each key group the shared Tetris keyboard contract binds. */
const CARD_COPY_BY_CODE: Readonly<Record<string, string>> = {
  ArrowUp: '方向键 / WASD 移动旋转',
  ArrowDown: '方向键 / WASD 移动旋转',
  ArrowLeft: '方向键 / WASD 移动旋转',
  ArrowRight: '方向键 / WASD 移动旋转',
  KeyW: '方向键 / WASD 移动旋转',
  KeyS: '方向键 / WASD 移动旋转',
  KeyA: '方向键 / WASD 移动旋转',
  KeyD: '方向键 / WASD 移动旋转',
  Space: '空格硬降',
  Enter: '玩家 2 WASD + Enter',
  KeyP: 'P / Esc 暂停 / 继续',
  Escape: 'P / Esc 暂停 / 继续',
  KeyR: 'R 重开',
};

/** Player-specific duel copy the hub card must keep. */
const DUEL_CARD_COPY: Readonly<Record<string, string>> = {
  player1: '玩家 1 方向键 + 空格',
  player2: '玩家 2 WASD + Enter',
};

/** Direction / rotation / soft-drop codes each player may own in the duel. */
const DUEL_PLAYER_MOVEMENT_CODES: Readonly<
  Record<'player1' | 'player2', readonly string[]>
> = {
  player1: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'],
  player2: ['KeyW', 'KeyA', 'KeyS', 'KeyD'],
};

describe('tetris hub card controls', () => {
  it('keeps the single-player and touch copy and adds the duel hint', () => {
    expect(tetrisGame.meta.controls).toEqual([
      '方向键 / WASD 移动旋转',
      '空格硬降 · P 暂停 · R 重开',
      '触屏方向与硬降按钮',
      '双人同屏（桌面键盘）：玩家 1 方向键 + 空格 / 玩家 2 WASD + Enter，P / Esc 暂停 / 继续，R 重开',
      '手柄：方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始',
    ]);
  });

  it('covers every key binding in the shared Tetris keyboard contract', () => {
    const card = tetrisGame.meta.controls.join(' · ');
    const codes = new Set(
      keyboardControlsFor('tetris').map((control) => control.code),
    );

    expect(codes.size).toBeGreaterThan(0);
    for (const code of codes) {
      const copy = CARD_COPY_BY_CODE[code];
      expect(copy, `missing card copy mapping for ${code}`).toBeDefined();
      expect(card).toContain(copy);
    }
    for (const code of Object.keys(CARD_COPY_BY_CODE)) {
      expect(codes.has(code), `stale card copy mapping for ${code}`).toBe(true);
    }
  });

  it('mentions the desktop-keyboard duel entry and both players keys', () => {
    const card = tetrisGame.meta.controls.join(' · ');

    expect(card).toContain('双人同屏');
    expect(card).toContain('桌面键盘');
    expect(card).toContain(DUEL_CARD_COPY.player1);
    expect(card).toContain(DUEL_CARD_COPY.player2);
  });

  it('keeps the duel card hint aligned with DUEL_KEY_BINDINGS', () => {
    const card = tetrisGame.meta.controls.join(' · ');
    const entries = Object.entries(DUEL_KEY_BINDINGS);

    expect(entries).toHaveLength(13);
    for (const [code, action] of entries) {
      expect(resolveDuelKeyAction(code)).toEqual(action);
      if (action.type === 'move' || action.type === 'rotate') {
        expect(DUEL_PLAYER_MOVEMENT_CODES[action.player]).toContain(code);
      } else if (action.type === 'soft-drop') {
        expect(action.phase).toBe('press');
        expect(DUEL_PLAYER_MOVEMENT_CODES[action.player]).toContain(code);
      } else if (action.type === 'hard-drop') {
        expect(code).toBe(action.player === 'player1' ? 'Space' : 'Enter');
      } else if (action.type === 'pause-toggle') {
        expect(['KeyP', 'Escape']).toContain(code);
      } else {
        expect(action.type).toBe('restart');
        expect(code).toBe('KeyR');
      }
    }

    // Only the two held soft-drop keys have a release action.
    for (const player of ['player1', 'player2'] as const) {
      const softDropCode = player === 'player1' ? 'ArrowDown' : 'KeyS';
      expect(resolveDuelKeyAction(softDropCode, 'release')).toEqual({
        type: 'soft-drop',
        player,
        phase: 'release',
      });
      for (const code of DUEL_PLAYER_MOVEMENT_CODES[player]) {
        if (code === softDropCode) {
          continue;
        }
        expect(resolveDuelKeyAction(code, 'release')).toBeNull();
      }
    }
    expect(card).toContain('玩家 1 方向键 + 空格');
    expect(card).toContain('玩家 2 WASD + Enter');
    expect(card).toContain('P / Esc 暂停 / 继续');
    expect(card).toContain('R 重开');
  });
});
