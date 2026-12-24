import { describe, expect, it } from 'vitest';
import { keyboardControlsFor } from '../../share/keyboard-controls';
import { game2048 } from './index';

/** Hub card copy for each key group the shared 2048 keyboard contract binds. */
const CARD_COPY_BY_CODE: Readonly<Record<string, string>> = {
  ArrowUp: '方向键 / WASD 滑动',
  ArrowDown: '方向键 / WASD 滑动',
  ArrowLeft: '方向键 / WASD 滑动',
  ArrowRight: '方向键 / WASD 滑动',
  KeyW: '方向键 / WASD 滑动',
  KeyS: '方向键 / WASD 滑动',
  KeyA: '方向键 / WASD 滑动',
  KeyD: '方向键 / WASD 滑动',
  Space: 'Space / Enter 开始 / 继续',
  Enter: 'Space / Enter 开始 / 继续',
  KeyP: 'P / Esc 暂停 / 继续',
  Escape: 'P / Esc 暂停 / 继续',
  KeyR: 'R 开始 / 重新开始',
};

describe('2048 hub card controls', () => {
  it('lists direction, touch, start/resume, pause/resume and restart copy', () => {
    expect(game2048.meta.controls).toEqual([
      '方向键 / WASD 滑动',
      '触屏在棋盘上滑动',
      'Space / Enter 开始 / 继续',
      'P / Esc 暂停 / 继续',
      'R 开始 / 重新开始',
      '手柄：方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始',
    ]);
  });

  it('covers every key binding in the shared 2048 keyboard contract', () => {
    const card = game2048.meta.controls.join(' · ');
    const codes = new Set(
      keyboardControlsFor('2048').map((control) => control.code),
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
});
