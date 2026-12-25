import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  GAMEPAD_ACTION_BINDINGS,
  GAMEPAD_CONTROLS,
  GAMEPAD_GAME_IDS,
  GAMEPAD_HINTS,
  GAMEPAD_STANDARD_BUTTONS,
  GAMEPAD_STICK_DEADZONE,
  type GamepadAction,
  type GamepadGameId,
} from '../../src/share/gamepad-controls';

/**
 * Structural guard for the README gamepad documentation (#1879 / t1).
 *
 * The six complete games' gamepad mappings, the keyboard / gamepad duel seats,
 * the known limitations and the unchanged no-controller mobile UI are all
 * pinned to their own README sections. Expected copy is derived from the
 * shared contract (`GAMEPAD_ACTION_BINDINGS` / `GAMEPAD_CONTROLS` /
 * `GAMEPAD_HINTS` / `GAMEPAD_STANDARD_BUTTONS`) so the README cannot drift
 * from the source of truth. README.md and docs/framework.md are only read,
 * never written; the mutation cases prove deleting or weakening any required
 * fact makes the guard fail.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');

const OVERVIEW_HEADING = '## 游戏与框架总览';
const LIMITS_HEADING = '## 已知限制';
const DUEL_HEADING = '### 双人同屏';
const FRAMEWORK_GAMEPAD_HEADING = '### 手柄输入契约';
const GAMEPAD_PARAGRAPH_PREFIX = '**手柄输入契约**：';
const HINT_ROW_PREFIX = '| 手柄（连接时显示 `gamepad-hint`） |';
const FRAMEWORK_GAMEPAD_LINK =
  '[docs/framework.md](docs/framework.md) 的「手柄输入契约」小节';

const OVERVIEW_MISSING_PREFIX = 'README.md「游戏与框架总览」缺少手柄事实';
const LIMITS_MISSING_PREFIX = 'README.md「已知限制」缺少手柄事实';
const FORBIDDEN_PREFIX = 'README.md 仍包含与手柄分座冲突的旧表述';
const FRAMEWORK_LINK_PREFIX = 'README.md 的「手柄输入契约」链接目标 docs/framework.md';

const GAME_HEADINGS: Readonly<Record<GamepadGameId, string>> = {
  snake: '## 贪食蛇玩法',
  tetris: '## 俄罗斯方块玩法',
  '2048': '## 2048 玩法',
  breakout: '## 打砖块玩法',
  minesweeper: '## 扫雷玩法',
  'zhen-sha': '## 镇煞玩法',
};

const GAME_TITLES: Readonly<Record<GamepadGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

const DUAL_GAMES: readonly GamepadGameId[] = ['snake', 'tetris'];

type ButtonAction = 'primary' | 'flag' | 'restart' | 'pause';

const BUTTON_ACTIONS: readonly ButtonAction[] = [
  'primary',
  'flag',
  'restart',
  'pause',
];

const BUTTON_NAMES: Readonly<Record<ButtonAction, string>> = {
  primary: 'A',
  flag: 'X',
  restart: 'Y',
  pause: 'Start',
};

const DIRECTION_ACTIONS: readonly GamepadAction[] = [
  'up',
  'down',
  'left',
  'right',
];

const FORBIDDEN_README_PHRASES: readonly string[] = [
  '桌面键盘限定',
  '仅支持桌面键盘',
  '仅支持两人共用一套键盘',
];

function uniqueNumbers(values: readonly number[]): readonly number[] {
  return [...new Set(values)].sort((left, right) => left - right);
}

const directionButtons: number[] = [];
const stickAxes: number[] = [];
for (const binding of GAMEPAD_ACTION_BINDINGS) {
  if (binding.button !== undefined && DIRECTION_ACTIONS.includes(binding.action)) {
    directionButtons.push(binding.button);
  }
  if (binding.axis !== undefined) {
    stickAxes.push(binding.axis);
  }
}
const uniqueDirectionButtons = uniqueNumbers(directionButtons);
const uniqueStickAxes = uniqueNumbers(stickAxes);
const firstDirectionButton = uniqueDirectionButtons[0];
const lastDirectionButton = uniqueDirectionButtons[uniqueDirectionButtons.length - 1];
const DPAD_RANGE =
  firstDirectionButton === undefined || lastDirectionButton === undefined
    ? 'button 缺失'
    : `button ${firstDirectionButton}–${lastDirectionButton}`;
const STICK_AXIS_TEXT = `轴 ${uniqueStickAxes.join('/')}`;
const STANDARD_LAYOUT = `d-pad + 左摇杆 + ${BUTTON_ACTIONS.map(
  (action) => BUTTON_NAMES[action],
).join(' / ')}`;

interface RequiredFact {
  readonly label: string;
  readonly fragment: string;
  readonly prefix: string;
  readonly target: MutationTarget;
}

interface WeakeningCase {
  readonly label: string;
  readonly from: string;
  readonly to: string;
  readonly prefix: string;
  readonly target: MutationTarget;
}

type MutationTarget =
  | { readonly kind: 'section'; readonly heading: string }
  | { readonly kind: 'nested'; readonly parent: string; readonly child: string }
  | { readonly kind: 'paragraph'; readonly heading: string };

function gameMissingPrefix(id: GamepadGameId): string {
  return `README.md「${GAME_HEADINGS[id]}」缺少手柄事实`;
}

function duelMissingPrefix(id: GamepadGameId): string {
  return `README.md「${GAME_HEADINGS[id]}」的「${DUEL_HEADING}」缺少手柄分座事实`;
}

const OVERVIEW_FACTS: readonly RequiredFact[] = [
  {
    label: '手柄输入契约条目',
    fragment: '**手柄输入契约**',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '标准布局 d-pad 按钮范围',
    fragment: `d-pad（${DPAD_RANGE}）`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '左摇杆轴与死区',
    fragment: `左摇杆（${STICK_AXIS_TEXT}，死区 ${GAMEPAD_STICK_DEADZONE}）`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  ...BUTTON_ACTIONS.map((action) => ({
    label: `标准按钮 ${BUTTON_NAMES[action]}`,
    fragment: `${BUTTON_NAMES[action]}（button ${GAMEPAD_STANDARD_BUTTONS[action]}）`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING } as const,
  })),
  {
    label: '方向动作映射',
    fragment: '方向键 / 左摇杆对应各游戏原有方向动作',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: 'A 为主按钮',
    fragment: `A（button ${GAMEPAD_STANDARD_BUTTONS.primary}）为主按钮`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: 'X 只在扫雷切换插旗',
    fragment: `X（button ${GAMEPAD_STANDARD_BUTTONS.flag}）只在扫雷切换插旗`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: 'Y 为重新开始或开始',
    fragment: `Y（button ${GAMEPAD_STANDARD_BUTTONS.restart}）为重新开始或开始`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: 'Start 为暂停 / 继续',
    fragment: `Start（button ${GAMEPAD_STANDARD_BUTTONS.pause}）为暂停 / 继续（扫雷与镇煞不绑定）`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '连接时显示唯一 gamepad-hint',
    fragment: '连接任意手柄时游戏内出现唯一 `data-testid="gamepad-hint"`',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '断开后移除提示',
    fragment: '最后一把手柄断开后移除',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '键盘可同时并用',
    fragment: '键盘可同时并用',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '单人使用第一个已连接手柄',
    fragment: '单人使用第一个已连接手柄',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '扫雷与镇煞任意手柄可操作',
    fragment: '扫雷与镇煞任意已连接手柄都能操作当前棋局 / 决斗',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '双人同屏一人一个手柄',
    fragment: '贪食蛇与俄罗斯方块双人同屏一人一个手柄',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '手柄座位映射',
    fragment: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '单手柄玩家 2 仍可用键盘',
    fragment: '只有一把手柄时玩家 2 仍可用键盘',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '贪食蛇 / 2048 / 打砖块取编号最小的已连接手柄',
    fragment: '贪食蛇、2048、打砖块取编号最小的已连接手柄',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '俄罗斯方块取最先连接的手柄',
    fragment: '俄罗斯方块取最先连接的手柄',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '总览按游戏写明双人前两把手柄顺序',
    fragment: '贪食蛇按已连接手柄编号升序、俄罗斯方块按连接顺序取前两把',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '链接 framework 手柄输入契约',
    fragment: FRAMEWORK_GAMEPAD_LINK,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '引用共享绑定常量',
    fragment: '`GAMEPAD_ACTION_BINDINGS`',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '引用共享动作表',
    fragment: '`GAMEPAD_CONTROLS`',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '引用共享连接提示',
    fragment: '`GAMEPAD_HINTS`',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  ...GAMEPAD_GAME_IDS.map((id) => ({
    label: `${GAME_TITLES[id]} 在总览中的手柄提示`,
    fragment: `${GAME_TITLES[id]}「${GAMEPAD_HINTS[id]}」`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING } as const,
  })),
];

const GAME_IDENTIFIER_FACTS: Readonly<Record<GamepadGameId, readonly string[]>> = {
  snake: [
    '方向键 / 左摇杆转向',
    'A 开始 / 暂停 / 继续',
    'Start 暂停 / 继续',
    'Y 重新开始',
    '这些动作在按下时生效（`tap`）',
    '松开不产生额外动作',
    '单人只响应第一个已连接手柄',
    '双人同屏一人一个手柄',
    '按已连接手柄编号升序取前两把',
    '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    'Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享',
    'A 在双人局中不绑定',
    '只有一把手柄时玩家 2 仍可用键盘',
  ],
  tetris: [
    '方向键 / 左摇杆左右移动方块',
    '向上旋转',
    '向下为按住加速下落、松开停止加速下落（`press` / `release`）',
    'A 开始 / 继续 / 硬降',
    'Start 暂停 / 继续',
    'Y 重新开始',
    'A / Start / Y 按下即生效（`press`）',
    '松开不产生额外动作',
    '单人只响应第一个已连接手柄',
    '双人同屏一人一个手柄',
    '按连接顺序取前两把已连接手柄',
    '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    '方向键 / 左摇杆按座位移动与旋转',
    '向下按住加速下落、松开停止',
    'A 为该座位硬降',
    'Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享',
    '只有一把手柄时玩家 2 仍可用键盘',
  ],
  '2048': [
    '方向键 / 左摇杆滑动',
    'A 开始 / 继续',
    'Start 暂停 / 继续',
    'Y 开始 / 重新开始',
    '这些动作在按下时生效（`press`）',
    '松开不产生额外动作',
    '按住不会重复滑动',
    '单人只响应第一个已连接手柄',
  ],
  breakout: [
    '方向键 / 左摇杆左右为按住移动挡板、松开停止移动（`press` / `release`）',
    'A 开始 / 发球 / 继续',
    'Start 暂停 / 继续',
    'Y 重新开始',
    'A / Start / Y 按下即生效（`press`）',
    '松开不产生额外动作',
    '单人只响应第一个已连接手柄',
  ],
  minesweeper: [
    '方向键 / 左摇杆每次按下移动一格棋盘焦点',
    'A 翻开当前格',
    'X 切换插旗',
    'Y 重新开始',
    '这些动作按下即生效（`press`）',
    '松开只清理按键状态、不触发新动作',
    '按住不会连续移动',
    '不绑定暂停动作',
    '任意已连接手柄都能操作当前棋局',
  ],
  'zhen-sha': [
    'A 格挡 / 蓄势 / 棍击',
    '按下格挡并开始蓄势',
    '松开后蓄势完成则棍击',
    '短按只格挡（`press` / `release`）',
    'Y 按下重新开始（`press`）',
    '松开不产生额外动作',
    '不绑定暂停动作',
    '任意已连接手柄都能操作当前决斗',
    'A 在交互控件获得焦点时不触发',
  ],
};

const COMMON_PARAGRAPH_FACTS: readonly string[] = [
  '仅连接手柄时出现 `gamepad-hint`',
  '全部断开后移除',
  '键盘可同时并用',
  FRAMEWORK_GAMEPAD_LINK,
];

interface GameExpectation {
  readonly boundButtons: readonly ButtonAction[];
  readonly unboundButtonNames: readonly string[];
  readonly directionBound: boolean;
  readonly mappingFragments: readonly string[];
  readonly hintRow: string;
}

function buildGameExpectation(id: GamepadGameId): GameExpectation {
  const controls = GAMEPAD_CONTROLS[id];
  const boundActions = new Set(controls.map((control) => control.action));
  const mappingFragments: string[] = [];
  for (const action of BUTTON_ACTIONS) {
    if (!boundActions.has(action)) {
      continue;
    }
    const control = controls.find((candidate) => candidate.action === action);
    if (control !== undefined) {
      mappingFragments.push(`${BUTTON_NAMES[action]} ${control.label}`);
    }
  }
  return {
    boundButtons: BUTTON_ACTIONS.filter((action) => boundActions.has(action)),
    unboundButtonNames: BUTTON_ACTIONS.filter((action) => !boundActions.has(action)).map(
      (action) => BUTTON_NAMES[action],
    ),
    directionBound: DIRECTION_ACTIONS.some((action) => boundActions.has(action)),
    mappingFragments,
    hintRow: `${HINT_ROW_PREFIX} ${GAMEPAD_HINTS[id]} |`,
  };
}

const GAME_EXPECTATIONS: Readonly<Record<GamepadGameId, GameExpectation>> = {
  snake: buildGameExpectation('snake'),
  tetris: buildGameExpectation('tetris'),
  '2048': buildGameExpectation('2048'),
  breakout: buildGameExpectation('breakout'),
  minesweeper: buildGameExpectation('minesweeper'),
  'zhen-sha': buildGameExpectation('zhen-sha'),
};

const GAME_SECTION_FACTS: readonly RequiredFact[] = GAMEPAD_GAME_IDS.flatMap((id) => {
  const expectation = GAME_EXPECTATIONS[id];
  const target: MutationTarget = { kind: 'section', heading: GAME_HEADINGS[id] };
  const prefix = gameMissingPrefix(id);
  return [
    {
      label: `${GAME_TITLES[id]} 手柄提示行`,
      fragment: expectation.hintRow,
      prefix,
      target,
    },
    {
      label: `${GAME_TITLES[id]} 手柄输入契约段落前缀`,
      fragment: GAMEPAD_PARAGRAPH_PREFIX,
      prefix,
      target,
    },
    ...expectation.mappingFragments.map((fragment) => ({
      label: `${GAME_TITLES[id]} 手柄按钮映射`,
      fragment,
      prefix,
      target,
    })),
  ];
});

const GAME_PARAGRAPH_FACTS: readonly RequiredFact[] = GAMEPAD_GAME_IDS.flatMap((id) => {
  const target: MutationTarget = { kind: 'paragraph', heading: GAME_HEADINGS[id] };
  const prefix = gameMissingPrefix(id);
  const fragments = [...GAME_IDENTIFIER_FACTS[id], ...COMMON_PARAGRAPH_FACTS];
  return fragments.map((fragment) => ({
    label: `${GAME_TITLES[id]} 手柄契约段落`,
    fragment,
    prefix,
    target,
  }));
});

const DUEL_FACTS: Readonly<Record<GamepadGameId, readonly string[]>> = {
  snake: [
    '桌面支持键盘与手柄两种分座',
    '桌面手柄一人一个手柄',
    '按已连接手柄编号升序取前两把',
    '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    '方向键 / 左摇杆转向',
    'Start 暂停 / 继续',
    'Y 重新开始',
    'A 不绑定',
    '只有一把手柄时玩家 2 仍可用键盘',
    '手机 / 窄屏不显示双人入口',
    '也不支持触屏、联机或观战',
  ],
  tetris: [
    '桌面支持键盘与手柄两种分座',
    '桌面手柄一人一个手柄',
    '按连接顺序取前两把已连接手柄',
    '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    '方向键 / 左摇杆按座位移动与旋转',
    '向下按住加速下落 / 松开停止',
    'A 为该座位硬降',
    'Start 暂停 / 继续与 Y 重新开始由任一已连接手柄共享',
    '只有一把手柄时玩家 2 仍可用键盘',
    '手机 / 窄屏不显示双人入口',
  ],
  '2048': [],
  breakout: [],
  minesweeper: [],
  'zhen-sha': [],
};

const DUEL_FACT_LIST: readonly RequiredFact[] = DUAL_GAMES.flatMap((id) => {
  const target: MutationTarget = {
    kind: 'nested',
    parent: GAME_HEADINGS[id],
    child: DUEL_HEADING,
  };
  const prefix = duelMissingPrefix(id);
  return (DUEL_FACTS[id] ?? []).map((fragment) => ({
    label: `${GAME_TITLES[id]} 双人手柄分座`,
    fragment,
    prefix,
    target,
  }));
});

const LIMIT_FACTS: readonly RequiredFact[] = [
  {
    label: '标准手柄布局',
    fragment: `手柄按标准布局（${STANDARD_LAYOUT}）读取`,
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '无自定义键位 / 震动 / 非标准布局映射 / 菜单导航',
    fragment: '无自定义键位 / 震动 / 非标准布局映射 / 菜单导航',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '不支持手柄模拟原生按钮点击',
    fragment: '不支持手柄模拟原生按钮点击',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '只有连接手柄时才出现 gamepad-hint',
    fragment: '只有连接手柄时才出现 `gamepad-hint`',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '手机无手柄时界面完全一致',
    fragment: '手机在没有手柄时界面与现在完全一致',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '不做手机专用手柄布局或提示',
    fragment: '不做手机专用手柄布局或提示',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '站点公开仍受 #1049 限制',
    fragment: '站点公开仍受 #1049 限制',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '桌面支持键盘与手柄两种分座',
    fragment: '桌面支持键盘与手柄两种分座',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '手柄一人一个手柄',
    fragment: '手柄一人一个手柄',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    fragment: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '只有一把手柄时玩家 2 仍可用键盘',
    fragment: '只有一把手柄时玩家 2 仍可用键盘',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
];

const REQUIRED_FACTS: readonly RequiredFact[] = [
  ...OVERVIEW_FACTS,
  ...GAME_SECTION_FACTS,
  ...GAME_PARAGRAPH_FACTS,
  ...DUEL_FACT_LIST,
  ...LIMIT_FACTS,
];

const WEAKENING_CASES: readonly WeakeningCase[] = [
  {
    label: '把手柄 0/1 座位对调',
    from: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    to: '手柄 0 = 玩家 2、手柄 1 = 玩家 1',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '把双人前两把手柄的顺序弱化为统一按连接顺序',
    from: '贪食蛇按已连接手柄编号升序、俄罗斯方块按连接顺序取前两把',
    to: '贪食蛇与俄罗斯方块都按连接顺序取前两把',
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '把贪食蛇总览提示替换成俄罗斯方块提示',
    from: `贪食蛇「${GAMEPAD_HINTS.snake}」`,
    to: `贪食蛇「${GAMEPAD_HINTS.tetris}」`,
    prefix: OVERVIEW_MISSING_PREFIX,
    target: { kind: 'section', heading: OVERVIEW_HEADING },
  },
  {
    label: '把扫雷手柄提示行替换成贪食蛇提示',
    from: `${HINT_ROW_PREFIX} ${GAMEPAD_HINTS.minesweeper} |`,
    to: `${HINT_ROW_PREFIX} ${GAMEPAD_HINTS.snake} |`,
    prefix: gameMissingPrefix('minesweeper'),
    target: { kind: 'section', heading: GAME_HEADINGS.minesweeper },
  },
  {
    label: '把打砖块 A 主操作弱化为只有开始',
    from: 'A 开始 / 发球 / 继续',
    to: 'A 开始',
    prefix: gameMissingPrefix('breakout'),
    target: { kind: 'paragraph', heading: GAME_HEADINGS.breakout },
  },
  {
    label: '把镇煞 A 按下 / 松开弱化为只按下',
    from: '按下格挡并开始蓄势',
    to: '按下只格挡',
    prefix: gameMissingPrefix('zhen-sha'),
    target: { kind: 'paragraph', heading: GAME_HEADINGS['zhen-sha'] },
  },
  {
    label: '把已知限制的桌面键盘与手柄两种分座弱化为仅支持桌面键盘',
    from: '桌面支持键盘与手柄两种分座',
    to: '仅支持桌面键盘',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把已知限制的手柄一人一个手柄弱化为两人共用一套键盘',
    from: '手柄一人一个手柄',
    to: '仅支持两人共用一套键盘',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把标准布局说明弱化为任意布局',
    from: `手柄按标准布局（${STANDARD_LAYOUT}）读取`,
    to: '手柄可读取任意布局',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把无自定义键位 / 震动 / 菜单导航弱化为支持',
    from: '无自定义键位 / 震动 / 非标准布局映射 / 菜单导航',
    to: '支持自定义键位 / 震动 / 非标准布局映射 / 菜单导航',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把手机无手柄界面不变弱化为显示手柄提示',
    from: '手机在没有手柄时界面与现在完全一致',
    to: '手机在没有手柄时也显示手柄提示',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把不做手机专用手柄布局或提示弱化为提供',
    from: '不做手机专用手柄布局或提示',
    to: '提供手机专用手柄布局或提示',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把不支持手柄模拟原生按钮点击弱化为支持',
    from: '不支持手柄模拟原生按钮点击',
    to: '支持手柄模拟原生按钮点击',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把站点公开仍受 #1049 限制弱化为已公开',
    from: '站点公开仍受 #1049 限制',
    to: '站点已公开',
    prefix: LIMITS_MISSING_PREFIX,
    target: { kind: 'section', heading: LIMITS_HEADING },
  },
  {
    label: '把贪食蛇双人分座弱化为仅支持桌面键盘',
    from: '桌面支持键盘与手柄两种分座',
    to: '仅支持桌面键盘',
    prefix: duelMissingPrefix('snake'),
    target: { kind: 'nested', parent: GAME_HEADINGS.snake, child: DUEL_HEADING },
  },
  {
    label: '把俄罗斯方块双人分座弱化为仅支持桌面键盘',
    from: '桌面支持键盘与手柄两种分座',
    to: '仅支持桌面键盘',
    prefix: duelMissingPrefix('tetris'),
    target: { kind: 'nested', parent: GAME_HEADINGS.tetris, child: DUEL_HEADING },
  },
  {
    label: '把俄罗斯方块座位硬降弱化为公共硬降',
    from: 'A 为该座位硬降',
    to: 'A 为公共硬降',
    prefix: duelMissingPrefix('tetris'),
    target: { kind: 'nested', parent: GAME_HEADINGS.tetris, child: DUEL_HEADING },
  },
];

function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

interface LineRange {
  readonly start: number;
  readonly end: number;
}

function sectionRange(
  lines: readonly string[],
  heading: string,
  from = 0,
): LineRange | null {
  const start = lines.findIndex(
    (line, index) => index >= from && line.trim() === heading,
  );
  if (start === -1) {
    return null;
  }
  const level = headingLevel(heading);
  if (level === null) {
    return null;
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return { start, end };
}

function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/);
  const range = sectionRange(lines, heading);
  if (range === null) {
    return null;
  }
  return lines.slice(range.start + 1, range.end).join('\n').trim();
}

function nestedRange(
  lines: readonly string[],
  parent: string,
  child: string,
): LineRange | null {
  const parentRange = sectionRange(lines, parent);
  if (parentRange === null) {
    return null;
  }
  const start = lines.findIndex(
    (line, index) =>
      index > parentRange.start &&
      index < parentRange.end &&
      line.trim() === child,
  );
  if (start === -1) {
    return null;
  }
  const level = headingLevel(child);
  if (level === null) {
    return null;
  }
  let end = parentRange.end;
  for (let index = start + 1; index < parentRange.end; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return { start, end };
}

function nestedSectionBody(
  text: string,
  parent: string,
  child: string,
): string | null {
  const lines = text.split(/\r?\n/);
  const range = nestedRange(lines, parent, child);
  if (range === null) {
    return null;
  }
  return lines.slice(range.start + 1, range.end).join('\n').trim();
}

function paragraphRange(
  lines: readonly string[],
  heading: string,
): LineRange | null {
  const range = sectionRange(lines, heading);
  if (range === null) {
    return null;
  }
  for (let index = range.start + 1; index < range.end; index += 1) {
    if ((lines[index] ?? '').trim().startsWith(GAMEPAD_PARAGRAPH_PREFIX)) {
      return { start: index, end: index + 1 };
    }
  }
  return null;
}

function targetRange(
  lines: readonly string[],
  target: MutationTarget,
): LineRange | null {
  if (target.kind === 'section') {
    return sectionRange(lines, target.heading);
  }
  if (target.kind === 'nested') {
    return nestedRange(lines, target.parent, target.child);
  }
  return paragraphRange(lines, target.heading);
}

/** Replace only the selected section / nested section / gamepad paragraph line. */
function replaceTarget(
  text: string,
  target: MutationTarget,
  replace: (body: string) => string,
): string | null {
  const lines = text.split(/\r?\n/);
  const range = targetRange(lines, target);
  if (range === null) {
    return null;
  }
  if (target.kind === 'paragraph') {
    const current = lines[range.start] ?? '';
    return [
      ...lines.slice(0, range.start),
      replace(current),
      ...lines.slice(range.start + 1),
    ].join('\n');
  }
  const body = lines.slice(range.start + 1, range.end).join('\n').trim();
  return [
    ...lines.slice(0, range.start + 1),
    replace(body),
    ...lines.slice(range.end),
  ].join('\n');
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function headingCount(text: string, heading: string): number {
  return text.split(/\r?\n/).filter((line) => line.trim() === heading).length;
}

function missingFacts(
  body: string,
  facts: readonly RequiredFact[],
  problems: string[],
): void {
  for (const fact of facts) {
    if (!body.includes(fact.fragment)) {
      problems.push(`${fact.prefix}（${fact.label}）：${fact.fragment}`);
    }
  }
}

function standaloneButtonPattern(label: string): RegExp {
  return new RegExp(`(^|[^A-Za-z])${label}(?![A-Za-z])`, 'u');
}

/**
 * Collect every README / contract drift problem.
 *
 * The optional framework text lets the mutation test simulate removing the
 * linked `### 手柄输入契约` section without touching the real document.
 */
function collectProblems(
  readme: string,
  framework: string = FRAMEWORK,
): string[] {
  const problems: string[] = [];

  if (headingCount(readme, OVERVIEW_HEADING) !== 1) {
    problems.push(`README.md 应唯一包含「${OVERVIEW_HEADING}」小节`);
  }
  if (headingCount(readme, LIMITS_HEADING) !== 1) {
    problems.push(`README.md 应唯一包含「${LIMITS_HEADING}」小节`);
  }

  const overview = sectionBody(readme, OVERVIEW_HEADING);
  if (overview === null) {
    problems.push(`README.md 缺少「${OVERVIEW_HEADING}」小节`);
  } else {
    missingFacts(overview, OVERVIEW_FACTS, problems);
  }

  for (const id of GAMEPAD_GAME_IDS) {
    const heading = GAME_HEADINGS[id];
    const title = GAME_TITLES[id];
    const prefix = gameMissingPrefix(id);
    if (headingCount(readme, heading) !== 1) {
      problems.push(`README.md 应唯一包含「${heading}」小节`);
      continue;
    }
    const body = sectionBody(readme, heading);
    if (body === null) {
      problems.push(`README.md 缺少「${heading}」小节`);
      continue;
    }
    const expectation = GAME_EXPECTATIONS[id];
    if (countOccurrences(body, HINT_ROW_PREFIX) !== 1) {
      problems.push(`${prefix}（${title} 手柄提示行应唯一）：${expectation.hintRow}`);
    }
    missingFacts(
      body,
      GAME_SECTION_FACTS.filter((fact) => fact.prefix === prefix),
      problems,
    );

    const lines = readme.split(/\r?\n/);
    const range = paragraphRange(lines, heading);
    if (range === null) {
      problems.push(`${prefix}（${title} 手柄输入契约段落）：${GAMEPAD_PARAGRAPH_PREFIX}`);
      continue;
    }
    const paragraph = lines[range.start] ?? '';
    missingFacts(
      paragraph,
      GAME_PARAGRAPH_FACTS.filter((fact) => fact.prefix === prefix),
      problems,
    );
    if (!expectation.directionBound) {
      for (const token of ['方向键', '左摇杆']) {
        if (paragraph.includes(token)) {
          problems.push(`${prefix}（${title} 手柄输入契约段落不应声明方向动作）：${token}`);
        }
      }
    }
    for (const label of expectation.unboundButtonNames) {
      if (standaloneButtonPattern(label).test(paragraph)) {
        problems.push(
          `${prefix}（${title} 手柄输入契约段落声明了未绑定按钮 ${label}）`,
        );
      }
    }
  }

  for (const id of DUAL_GAMES) {
    const heading = GAME_HEADINGS[id];
    const prefix = duelMissingPrefix(id);
    if (headingCount(readme, heading) !== 1) {
      continue;
    }
    const body = nestedSectionBody(readme, heading, DUEL_HEADING);
    if (body === null) {
      problems.push(`${prefix}（${heading} 下应唯一存在「${DUEL_HEADING}」小节）`);
      continue;
    }
    missingFacts(
      body,
      DUEL_FACT_LIST.filter((fact) => fact.prefix === prefix),
      problems,
    );
  }

  const limits = sectionBody(readme, LIMITS_HEADING);
  if (limits === null) {
    problems.push(`README.md 缺少「${LIMITS_HEADING}」小节`);
  } else {
    missingFacts(limits, LIMIT_FACTS, problems);
  }

  for (const phrase of FORBIDDEN_README_PHRASES) {
    if (readme.includes(phrase)) {
      problems.push(`${FORBIDDEN_PREFIX}：${phrase}`);
    }
  }

  if (!framework.includes(FRAMEWORK_GAMEPAD_HEADING)) {
    problems.push(`${FRAMEWORK_LINK_PREFIX} 缺少「${FRAMEWORK_GAMEPAD_HEADING}」小节`);
  }

  return problems;
}

describe('README gamepad documentation (#1879 / t1)', () => {
  it('六款游戏的手柄映射、双人分座、已知限制与共享契约逐条一致', () => {
    expect(collectProblems(README)).toEqual([]);
  });

  it('六款游戏操作表的手柄提示行逐字等于 GAMEPAD_HINTS', () => {
    for (const id of GAMEPAD_GAME_IDS) {
      const body = sectionBody(README, GAME_HEADINGS[id]);
      expect(body, `README 缺少 ${GAME_HEADINGS[id]}`).not.toBeNull();
      expect(body ?? '').toContain(`${HINT_ROW_PREFIX} ${GAMEPAD_HINTS[id]} |`);
    }
  });

  it('总览列出六款游戏各自的手柄提示', () => {
    const overview = sectionBody(README, OVERVIEW_HEADING) ?? '';
    for (const id of GAMEPAD_GAME_IDS) {
      expect(overview).toContain(`${GAME_TITLES[id]}「${GAMEPAD_HINTS[id]}」`);
    }
  });

  it('README 不再出现与键盘 + 手柄双人分座冲突的旧表述', () => {
    for (const phrase of FORBIDDEN_README_PHRASES) {
      expect(README).not.toContain(phrase);
    }
  });

  it('docs/framework.md 保留 README 链接的「手柄输入契约」小节', () => {
    expect(FRAMEWORK).toContain(FRAMEWORK_GAMEPAD_HEADING);
  });

  it('游戏段落声明未绑定按钮时守卫失败', () => {
    const mutated = replaceTarget(
      README,
      { kind: 'paragraph', heading: GAME_HEADINGS.snake },
      (body) => `${body} X 切换插旗。`,
    );
    expect(mutated).not.toBeNull();
    expect(collectProblems(mutated ?? '')).toEqual(
      expect.arrayContaining([expect.stringContaining('未绑定按钮 X')]),
    );
  });

  it('镇煞段落声明方向动作时守卫失败', () => {
    const mutated = replaceTarget(
      README,
      { kind: 'paragraph', heading: GAME_HEADINGS['zhen-sha'] },
      (body) => `${body} 方向键 / 左摇杆移动。`,
    );
    expect(mutated).not.toBeNull();
    expect(collectProblems(mutated ?? '')).toEqual(
      expect.arrayContaining([expect.stringContaining('不应声明方向动作')]),
    );
  });

  it('重新引入旧的桌面键盘独占表述时守卫失败', () => {
    const mutated = replaceTarget(
      README,
      { kind: 'section', heading: LIMITS_HEADING },
      (body) => `${body}\n- 仅支持桌面键盘，仅支持两人共用一套键盘。`,
    );
    expect(mutated).not.toBeNull();
    expect(collectProblems(mutated ?? '')).toEqual(
      expect.arrayContaining([expect.stringContaining(FORBIDDEN_PREFIX)]),
    );
  });

  it('docs/framework.md 缺少手柄输入契约小节时守卫失败', () => {
    const mutated = FRAMEWORK.replace(FRAMEWORK_GAMEPAD_HEADING, '### 其他契约');
    expect(mutated).not.toBe(FRAMEWORK);
    expect(collectProblems(README, mutated)).toEqual(
      expect.arrayContaining([expect.stringContaining(FRAMEWORK_LINK_PREFIX)]),
    );
  });

  for (const fact of REQUIRED_FACTS) {
    it(`删除必需事实「${fact.label}」后守卫失败：${fact.fragment}`, () => {
      const mutated = replaceTarget(README, fact.target, (body) => {
        expect(body, `目标缺少待删除片段：${fact.fragment}`).toContain(
          fact.fragment,
        );
        return body.split(fact.fragment).join('');
      });
      expect(mutated).not.toBeNull();
      expect(mutated).not.toBe(README);
      expect(collectProblems(mutated ?? '')).toEqual(
        expect.arrayContaining([expect.stringContaining(fact.prefix)]),
      );
    });
  }

  for (const weakening of WEAKENING_CASES) {
    it(`弱化语句「${weakening.label}」后守卫失败`, () => {
      const mutated = replaceTarget(README, weakening.target, (body) => {
        expect(body, `目标缺少待弱化片段：${weakening.from}`).toContain(
          weakening.from,
        );
        return body.split(weakening.from).join(weakening.to);
      });
      expect(mutated).not.toBeNull();
      expect(mutated).not.toBe(README);
      expect(collectProblems(mutated ?? '')).toEqual(
        expect.arrayContaining([expect.stringContaining(weakening.prefix)]),
      );
    });
  }
});
