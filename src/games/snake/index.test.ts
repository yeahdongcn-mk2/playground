import { describe, expect, it } from 'vitest';
import { keyboardControlsFor } from '../../share/keyboard-controls';
import { DUEL_KEY_BINDINGS, resolveDuelKeyAction } from './duel-view-contract';
import { snakeGame } from './index';

/** Hub card copy for each key group the shared Snake keyboard contract binds. */
const CARD_COPY_BY_CODE: Readonly<Record<string, string>> = {
  ArrowUp: '方向键 / WASD 转向',
  ArrowDown: '方向键 / WASD 转向',
  ArrowLeft: '方向键 / WASD 转向',
  ArrowRight: '方向键 / WASD 转向',
  KeyW: '方向键 / WASD 转向',
  KeyS: '方向键 / WASD 转向',
  KeyA: '方向键 / WASD 转向',
  KeyD: '方向键 / WASD 转向',
  Space: '空格 / Enter 开始 / 暂停',
  Enter: '空格 / Enter 开始 / 暂停',
  KeyP: 'P / Esc 暂停 / 继续',
  Escape: 'P / Esc 暂停 / 继续',
  KeyR: 'R 重新开始',
};

/** Player-specific duel steering copy the hub card must keep. */
const DUEL_CARD_COPY: Readonly<Record<string, string>> = {
  player1: '玩家 1 方向键',
  player2: '玩家 2 WASD',
};

describe('snake hub card controls', () => {
  it('lists the single-player, touch and duel copy', () => {
    expect(snakeGame.meta.controls).toEqual([
      '方向键 / WASD 转向',
      '空格 / Enter 开始 / 暂停',
      'P / Esc 暂停 / 继续',
      'R 重新开始',
      '触屏滑动或 D-pad 转向',
      '双人同屏（桌面键盘「双人对战」）：玩家 1 方向键 / 玩家 2 WASD',
      '手柄：方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始',
    ]);
  });

  it('covers every key binding in the shared Snake keyboard contract', () => {
    const card = snakeGame.meta.controls.join(' · ');
    const codes = new Set(
      keyboardControlsFor('snake').map((control) => control.code),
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
    const card = snakeGame.meta.controls.join(' · ');

    expect(card).toContain('双人同屏');
    expect(card).toContain('桌面键盘');
    expect(card).toContain('双人对战');
    expect(card).toContain(DUEL_CARD_COPY.player1);
    expect(card).toContain(DUEL_CARD_COPY.player2);
  });

  it('keeps the duel steering hint aligned with the shared duel key bindings', () => {
    for (const [code, action] of Object.entries(DUEL_KEY_BINDINGS)) {
      if (action.type !== 'turn') continue;
      expect(resolveDuelKeyAction(code)).toEqual(action);
      expect(DUEL_CARD_COPY[action.player]).toBeDefined();
    }
    expect(DUEL_KEY_BINDINGS.ArrowUp).toEqual({
      type: 'turn',
      player: 'player1',
      direction: 'up',
    });
    expect(DUEL_KEY_BINDINGS.KeyW).toEqual({
      type: 'turn',
      player: 'player2',
      direction: 'up',
    });
  });
});
