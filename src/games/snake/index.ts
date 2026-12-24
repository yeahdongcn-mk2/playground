import type { GameModule } from '../../core/game';

export const snakeGame: GameModule = {
  meta: {
    id: 'snake',
    title: '贪食蛇',
    englishTitle: 'Snake',
    description:
      '吃掉果实变长、加速，别撞上墙或自己的身体。经典玩法，键盘与触屏都能玩。',
    engine: 'canvas2d',
    genre: '街机',
    accent: '#a3e635',
    controls: [
      '方向键 / WASD 转向',
      '空格 / Enter 开始 / 暂停',
      'P / Esc 暂停 / 继续',
      'R 重新开始',
      '触屏滑动或 D-pad 转向',
      '双人同屏（桌面键盘「双人对战」）：玩家 1 方向键 / 玩家 2 WASD',
      '手柄：方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始',
    ],
  },
  async mount(root, services, signal, start) {
    // The Canvas 2D runtime is only downloaded when this game starts, keeping the hub
    // shell small even as more engine-backed games are added.
    const { mountSnake } = await import('./snake-view');
    return mountSnake(root, services, signal, start);
  },
};
