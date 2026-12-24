/**
 * Shared gamepad contract for the six complete games.
 *
 * Like the keyboard contract, this table is data-only and deterministic: it
 * reads no browser surface, clock, storage or random source, and it imports no
 * game view or engine. The runtime in `src/core/gamepad.ts` consumes the
 * standard bindings below and games consume the per-game action lists and
 * Chinese connection hint through `gamepadControlsFor` / `gamepadHintFor`.
 */

/** The six complete games covered by this contract, in registry order. */
export const GAMEPAD_GAME_IDS = Object.freeze([
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const);

/** A game id that owns gamepad controls. `blank` is intentionally excluded. */
export type GamepadGameId = (typeof GAMEPAD_GAME_IDS)[number];

/** The fixed standard gamepad actions shared by every game. */
export const GAMEPAD_ACTIONS = Object.freeze([
  'up',
  'down',
  'left',
  'right',
  'primary',
  'flag',
  'restart',
  'pause',
] as const);

/** One logical gamepad action. */
export type GamepadAction = (typeof GAMEPAD_ACTIONS)[number];

/** Standard gamepad button numbers used by the shared action map. */
export const GAMEPAD_STANDARD_BUTTONS = Object.freeze({
  primary: 0,
  flag: 2,
  restart: 3,
  pause: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const);

/** Left stick deadzone: values within ±0.5 are ignored. */
export const GAMEPAD_STICK_DEADZONE = 0.5;

/** One standard source that can activate an action. */
export interface GamepadBinding {
  /** Logical action produced by this source. */
  readonly action: GamepadAction;
  /** Standard `GamepadButton.index`, when this binding is a button. */
  readonly button?: number;
  /** Standard `Gamepad.axes` index, when this binding is a stick axis. */
  readonly axis?: number;
  /** Axis direction that activates the action: `-1` negative, `1` positive. */
  readonly direction?: -1 | 1;
  /** Inclusive deadzone for an axis binding. */
  readonly deadzone?: number;
}

/**
 * Fixed standard gamepad mapping.
 *
 * `primary` is button 0 / A, `flag` button 2 / X, `restart` button 3 / Y and
 * `pause` button 9 / Start. Directions come from d-pad buttons 12–15 and the
 * left stick axes 0/1 with a 0.5 deadzone. Every other button is unmapped and
 * ignored by the runtime.
 */
export const GAMEPAD_ACTION_BINDINGS: readonly GamepadBinding[] = Object.freeze([
  Object.freeze({ action: 'up', button: 12 }),
  Object.freeze({ action: 'down', button: 13 }),
  Object.freeze({ action: 'left', button: 14 }),
  Object.freeze({ action: 'right', button: 15 }),
  Object.freeze({
    action: 'up',
    axis: 1,
    direction: -1,
    deadzone: GAMEPAD_STICK_DEADZONE,
  }),
  Object.freeze({
    action: 'down',
    axis: 1,
    direction: 1,
    deadzone: GAMEPAD_STICK_DEADZONE,
  }),
  Object.freeze({
    action: 'left',
    axis: 0,
    direction: -1,
    deadzone: GAMEPAD_STICK_DEADZONE,
  }),
  Object.freeze({
    action: 'right',
    axis: 0,
    direction: 1,
    deadzone: GAMEPAD_STICK_DEADZONE,
  }),
  Object.freeze({ action: 'primary', button: 0 }),
  Object.freeze({ action: 'flag', button: 2 }),
  Object.freeze({ action: 'restart', button: 3 }),
  Object.freeze({ action: 'pause', button: 9 }),
] as const);

/** One action available to a game, with its Chinese action copy. */
export interface GamepadControl {
  /** Logical action id. */
  readonly action: GamepadAction;
  /** Human-readable Chinese action copy for this game. */
  readonly label: string;
}

function defineControl(action: GamepadAction, label: string): GamepadControl {
  return Object.freeze({ action, label });
}

function defineControls(
  ...controls: GamepadControl[]
): readonly GamepadControl[] {
  return Object.freeze(controls);
}

const EMPTY_CONTROLS: readonly GamepadControl[] = Object.freeze([]);

/** Gamepad actions currently available in each of the six complete games. */
export const GAMEPAD_CONTROLS: Readonly<
  Record<GamepadGameId, readonly GamepadControl[]>
> = Object.freeze({
  snake: defineControls(
    defineControl('up', '向上转向'),
    defineControl('down', '向下转向'),
    defineControl('left', '向左转向'),
    defineControl('right', '向右转向'),
    defineControl('primary', '开始 / 暂停 / 继续'),
    defineControl('restart', '重新开始'),
    defineControl('pause', '暂停 / 继续'),
  ),
  tetris: defineControls(
    defineControl('up', '旋转方块'),
    defineControl('down', '加速下落'),
    defineControl('left', '向左移动方块'),
    defineControl('right', '向右移动方块'),
    defineControl('primary', '开始 / 继续 / 硬降'),
    defineControl('restart', '重新开始'),
    defineControl('pause', '暂停 / 继续'),
  ),
  '2048': defineControls(
    defineControl('up', '向上滑动'),
    defineControl('down', '向下滑动'),
    defineControl('left', '向左滑动'),
    defineControl('right', '向右滑动'),
    defineControl('primary', '开始 / 继续'),
    defineControl('restart', '开始 / 重新开始'),
    defineControl('pause', '暂停 / 继续'),
  ),
  breakout: defineControls(
    defineControl('left', '按住向左移动挡板'),
    defineControl('right', '按住向右移动挡板'),
    defineControl('primary', '开始 / 发球 / 继续'),
    defineControl('restart', '重新开始'),
    defineControl('pause', '暂停 / 继续'),
  ),
  minesweeper: defineControls(
    defineControl('up', '棋盘焦点上移'),
    defineControl('down', '棋盘焦点下移'),
    defineControl('left', '棋盘焦点左移'),
    defineControl('right', '棋盘焦点右移'),
    defineControl('primary', '翻开当前格'),
    defineControl('flag', '切换插旗'),
    defineControl('restart', '重新开始'),
  ),
  'zhen-sha': defineControls(
    defineControl('primary', '格挡 / 蓄势 / 棍击'),
    defineControl('restart', '重新开始'),
  ),
});

/** Chinese connection hint describing only the actions a game already owns. */
export const GAMEPAD_HINTS: Readonly<Record<GamepadGameId, string>> =
  Object.freeze({
    snake:
      '方向键 / 左摇杆转向，A 开始 / 暂停 / 继续，Start 暂停 / 继续，Y 重新开始',
    tetris:
      '方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始',
    '2048':
      '方向键 / 左摇杆滑动，A 开始 / 继续，Start 暂停 / 继续，Y 开始 / 重新开始',
    breakout:
      '方向键 / 左摇杆左右移动挡板，A 开始 / 发球 / 继续，Start 暂停 / 继续，Y 重新开始',
    minesweeper:
      '方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始',
    'zhen-sha':
      'A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始',
  });

/** Whether `value` is one of the six games that own gamepad controls. */
export function isGamepadGameId(value: string): value is GamepadGameId {
  return (GAMEPAD_GAME_IDS as readonly string[]).includes(value);
}

/**
 * Return the gamepad controls available to a game id, in display order.
 *
 * Unknown ids, including `blank`, return an empty frozen list without throwing.
 */
export function gamepadControlsFor(gameId: string): readonly GamepadControl[] {
  return isGamepadGameId(gameId) ? GAMEPAD_CONTROLS[gameId] : EMPTY_CONTROLS;
}

/** Return the Chinese connection hint for a game, or `null` when unknown. */
export function gamepadHintFor(gameId: string): string | null {
  return isGamepadGameId(gameId) ? GAMEPAD_HINTS[gameId] : null;
}
