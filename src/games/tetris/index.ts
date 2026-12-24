import type { GameModule } from '../../core/game';

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException('Game mount aborted', 'AbortError');
  }
}

export const tetrisGame: GameModule = {
  meta: {
    id: 'tetris',
    title: '俄罗斯方块',
    englishTitle: 'Tetris',
    description:
      '七种方块从天而降，旋转、移动、消行得分。等级越高下落越快，堆到顶端就结束。键盘与触屏都能玩。',
    engine: 'canvas2d',
    genre: '街机 · 益智',
    accent: '#c084fc',
    controls: [
      '方向键 / WASD 移动旋转',
      '空格硬降 · P 暂停 · R 重开',
      '触屏方向与硬降按钮',
      '双人同屏（桌面键盘）：玩家 1 方向键 + 空格 / 玩家 2 WASD + Enter，P / Esc 暂停 / 继续，R 重开',
      '手柄：方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始',
    ],
  },
  async mount(root, services, signal, start) {
    throwIfAborted(signal);
    // The Canvas 2D runtime and the scene only load when the player opens this
    // game, so the hub shell never pays the 2D runtime's bundle cost.
    const { mountTetris } = await import('./tetris-view');
    throwIfAborted(signal);
    return mountTetris(root, services, signal, start);
  },
};
