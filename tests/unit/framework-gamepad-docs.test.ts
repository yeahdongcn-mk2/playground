import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  GamepadService,
  type GamepadEvent,
  type GamepadEventSource,
  type GamepadLike,
  type GamepadList,
  type GamepadListener,
} from '../../src/core/gamepad';
import {
  GAMEPAD_ACTION_BINDINGS,
  GAMEPAD_ACTIONS,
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
} from '../../src/share/gamepad-controls';

/**
 * Structural guard for the gamepad input contract in `docs/framework.md`
 * (Issue #1879 / t2).
 *
 * The section is located by its `###` heading, required to follow the
 * keyboard contract directly, and every action / hint table cell is compared
 * against the shared constants from `src/share/gamepad-controls.ts`. The
 * runtime probes below exercise `src/core/gamepad.ts` through injected
 * dependencies so the documented edge semantics, `gameId` filtering, single
 * rAF loop, subscriber isolation, cleanup and quiet degradation must still
 * hold in the source. The mutation cases prove deleting any required fact or
 * row makes the guard fail.
 */

/**
 * Explicit budget for the mutation cases in this file.
 *
 * The contract checks run every collected problem once per required fact, and
 * that loop performs hundreds of synchronous file reads on a busy host. The
 * default Vitest 5000ms budget is tight under container concurrency, so this
 * file widens the budget without changing assertions or case counts.
 */
const FRAMEWORK_GAMEPAD_DOCS_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: FRAMEWORK_GAMEPAD_DOCS_TIMEOUT_MS });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');

const KEYBOARD_HEADING_TOKEN = '键盘与读屏契约';
const GAMEPAD_HEADING_TOKEN = '手柄输入契约';
const DUEL_HEADING = '### 双人同屏共享约定';
const ACTION_TABLE_HEADER =
  '| 游戏 | 方向（d-pad / 左摇杆） | A（`primary`） | X（`flag`） | Y（`restart`） | Start（`pause`） |';
const HINT_TABLE_HEADER = '| 游戏 | 连接提示 |';

const DIRECTION_ACTIONS: readonly GamepadAction[] = ['up', 'down', 'left', 'right'];
const BUTTON_COLUMNS = ['primary', 'flag', 'restart', 'pause'] as const;
type ButtonColumn = (typeof BUTTON_COLUMNS)[number];

const BUTTON_KEY_LABELS: Readonly<Record<ButtonColumn, string>> = {
  primary: 'A',
  flag: 'X',
  restart: 'Y',
  pause: 'Start',
};

/** Evidence guards the gamepad contract lists as existing; each must exist. */
const EVIDENCE_GUARD_FILES = [
  'tests/unit/evidence-plan-1876-snake.test.ts',
  'tests/unit/evidence-plan-1876-tetris.test.ts',
  'tests/unit/evidence-plan-1876-2048.test.ts',
  'tests/unit/evidence-plan-1876-breakout.test.ts',
  'tests/unit/evidence-plan-1877-t1.test.ts',
  'tests/unit/evidence-plan-1877.test.ts',
  'tests/unit/evidence-plan-1878.test.ts',
  'tests/unit/evidence-plan-1879.test.ts',
] as const;

/** The Tetris evidence guard landed in #1974; the old claim is now false. */
const STALE_TETRIS_EVIDENCE_GUARD_CLAIM =
  '`evidence/plan-1876/tetris` 暂无独立证据守卫';
const FORBIDDEN_FACTS = [STALE_TETRIS_EVIDENCE_GUARD_CLAIM] as const;

const GAME_NAMES: Readonly<Record<GamepadGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

const COVERAGE_FILES = [
  'src/share/gamepad-controls.test.ts',
  'src/core/gamepad.test.ts',
  'src/app/app.test.ts',
  'src/games/breakout/gamepad.test.ts',
  'src/games/breakout/scene.test.ts',
  'src/games/snake/snake-view.test.ts',
  'src/games/tetris/tetris-view.test.ts',
  'src/games/tetris/scene.test.ts',
  'src/games/tetris/duel-scene.test.ts',
  'src/games/2048/view.test.ts',
  'src/games/minesweeper/view.test.ts',
  'src/games/zhen-sha/zhen-sha-view.test.ts',
  'tests/unit/gamepad-card-controls.test.ts',
  'tests/e2e/gamepad-cases.ts',
  'tests/e2e/gamepad.spec.ts',
  'tests/e2e/gamepad.mobile.spec.ts',
  'tests/e2e/gamepad.mobile.webkit.spec.ts',
  ...EVIDENCE_GUARD_FILES,
  'tests/unit/framework-gamepad-docs.test.ts',
] as const;

const EVIDENCE_DIRECTORIES = [
  'evidence/plan-1876/snake',
  'evidence/plan-1876/tetris',
  'evidence/plan-1876/2048',
  'evidence/plan-1876/breakout',
  'evidence/plan-1877/t1',
  'evidence/plan-1877/t2',
  'evidence/plan-1878',
  'evidence/plan-1879',
] as const;

/** Each game view must keep the subscription filter and hint named in the doc. */
const VIEW_GAMEPAD_SOURCES: readonly {
  readonly id: GamepadGameId;
  readonly path: string;
  readonly gameIdToken: string;
}[] = [
  {
    id: 'snake',
    path: 'src/games/snake/snake-view.ts',
    gameIdToken: "gameId: 'snake'",
  },
  {
    id: 'tetris',
    path: 'src/games/tetris/tetris-view.ts',
    gameIdToken: "gameId: 'tetris'",
  },
  {
    id: '2048',
    path: 'src/games/2048/view.ts',
    gameIdToken: "gameId: '2048'",
  },
  {
    id: 'breakout',
    path: 'src/games/breakout/view.ts',
    gameIdToken: "gameId: 'breakout'",
  },
  {
    id: 'minesweeper',
    path: 'src/games/minesweeper/view.ts',
    gameIdToken: "gameId: 'minesweeper'",
  },
  {
    id: 'zhen-sha',
    path: 'src/games/zhen-sha/zhen-sha-view.ts',
    gameIdToken: 'gameId: GAMEPAD_GAME_ID',
  },
];

const APP_WIRING_FACTS = [
  'new GamepadService()',
  'gamepad: this.gamepad',
  'this.gamepad.destroy()',
] as const;

const RUNTIME_FORBIDDEN_TOKENS = [
  'localStorage',
  'sessionStorage',
  'fetch(',
  'XMLHttpRequest',
  'WebSocket',
  '.click(',
  'dispatchEvent',
] as const;

const SHARED_FORBIDDEN_TOKENS = [
  ...RUNTIME_FORBIDDEN_TOKENS,
  'document',
  'window',
  'Math.random',
  'Date',
] as const;

/** Facts derived from the two shared gamepad sources, never a copied table. */
const DIRECTION_BUTTONS = GAMEPAD_ACTION_BINDINGS.filter(
  (binding) =>
    binding.button !== undefined && DIRECTION_ACTIONS.includes(binding.action),
)
  .map((binding) => binding.button as number)
  .sort((left, right) => left - right);

const AXIS_BINDINGS = GAMEPAD_ACTION_BINDINGS.filter(
  (binding) => binding.axis !== undefined,
);
const AXIS_INDICES = [...new Set(AXIS_BINDINGS.map((binding) => binding.axis as number))].sort(
  (left, right) => left - right,
);

const DERIVED_FACTS = [
  `d-pad 按钮 ${DIRECTION_BUTTONS[0] ?? '?'}–${DIRECTION_BUTTONS[DIRECTION_BUTTONS.length - 1] ?? '?'}`,
  `左摇杆 axes ${AXIS_INDICES.join('/')}`,
  `摇杆死区 \`GAMEPAD_STICK_DEADZONE = ${GAMEPAD_STICK_DEADZONE}\``,
  `\`GAMEPAD_ACTIONS\` 固定 ${GAMEPAD_ACTIONS.map((action) => `\`${action}\``).join(' / ')} ${GAMEPAD_ACTIONS.length} 个动作`,
  GAMEPAD_GAME_IDS.map((gameId) => `\`${gameId}\``).join('、'),
  ...BUTTON_COLUMNS.map((action) => {
    const button = GAMEPAD_STANDARD_BUTTONS[action];
    return `${BUTTON_KEY_LABELS[action]} = button ${button}（\`${action}\`）`;
  }),
] as const;

const REQUIRED_FACTS = [
  '`src/share/gamepad-controls.ts` 为六款完整游戏',
  '`GAMEPAD_GAME_IDS` 固定列出六款',
  '`blank` 故意除外',
  "`isGamepadGameId('blank')` 为 `false`",
  "`gamepadControlsFor('blank')` 返回空冻结列表",
  "`gamepadHintFor('blank')` 返回 `null`",
  '模块 data-only 且确定',
  '不读时钟、随机数、DOM、存储或网络',
  '`GAMEPAD_STANDARD_BUTTONS` 与 `GAMEPAD_ACTION_BINDINGS`',
  '`GAMEPAD_CONTROLS` 为每款游戏列出实际绑定的动作',
  '`GAMEPAD_HINTS` 为每款游戏提供唯一连接提示',
  '其余按钮与轴不映射并被运行时忽略',
  '无自定义键位 / 震动 / 非标准布局映射 / 菜单导航',
  '`press` / `release` / `tap`',
  '从未按下到按下的边沿同时派发 `press`',
  '`tap` 只随首次按下出现一次，按住期间不重复触发 `tap`',
  '松开边沿只派发 `release`',
  'd-pad 与左摇杆是同一逻辑动作的两个来源，合并为一次边沿',
  '控制器断开或消失时先按 `GAMEPAD_ACTIONS` 顺序释放它仍按住的全部动作',
  '避免粘键',
  '`connectedIndices()` 按索引升序返回',
  '`gameId` 只过滤动作事件',
  '连接事件始终投递',
  '订阅者回调抛错会被隔离',
  '双人同屏只存在于贪食蛇与俄罗斯方块',
  '两游戏都把前两把已连接手柄映射为',
  '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
  '贪食蛇按 `connectedIndices()` 升序的前两个序号，俄罗斯方块按连接事件维护的 `gamepadOrder` 前两项',
  '其余手柄在双人局中不占座位',
  '一把手柄时玩家 2 仍可用键盘',
  '双人局中暂停 / 继续（Start）与重开（Y）由任意已连接手柄共享',
  '贪食蛇双人局方向按座位转向、A 不绑定',
  '俄罗斯方块双人局方向与左摇杆按座位移动 / 旋转 / 加速下落（`down` 为按住 / 松开），A 按座位硬降',
  '单人对局取第一个已连接手柄',
  '贪食蛇、2048、打砖块取 `connectedIndices()[0]`，俄罗斯方块取 `gamepadOrder[0]`',
  '扫雷与镇煞不区分手柄序号',
  '`src/app/app.ts` 创建并持有单个 `GamepadService`',
  '`GameServices` 下共享单例',
  '`GameServices.gamepad` 传给每个视图',
  '`App.stop()` 调用 `destroy()`',
  '`blank` 不订阅也不渲染',
  '第一个订阅者挂接 `gamepadconnected` / `gamepaddisconnected` 热插拔事件',
  '所有订阅者共享同一条 `requestAnimationFrame` 轮询循环',
  '没有已连接手柄时停止调度下一帧但保留连接监听',
  '取消最后一个订阅时停轮询、解绑连接 / 断开监听并清空已连接状态',
  '`destroy()` 另外清空全部订阅与状态',
  '缺失 `navigator.getGamepads`',
  '返回 `null` / `undefined` / 空列表 / 全空项',
  '读取抛错时静默降级为「没有手柄」',
  '不派发连接或动作事件',
  '缺失 `requestAnimationFrame` 时不再调度后续帧',
  '缺失连接事件源时不注册连接 / 断开监听',
  '`gamepad-hint` 仅在至少一把手柄连接时出现',
  '最后一把断开后移除',
  '不读写存储',
  '不发 fetch / XHR / WebSocket',
  '不合成 `keydown` / `keyup` / click 等 DOM 事件',
  '不调用原生按钮 `.click()` 或触发原生按钮激活',
  '键盘 / 鼠标 / 触屏可与手柄并用',
  '等价状态与逐字节一致的存储',
  ...COVERAGE_FILES.map((file) => `\`${file}\``),
  ...EVIDENCE_DIRECTORIES.map((dir) => `\`${dir}\``),
] as const;

/** Dual-seat and evidence-guard facts whose weakening must fail the guard. */
const WEAKENED_FACTS = [
  {
    label: '双人同屏只存在于贪食蛇与俄罗斯方块',
    from: '双人同屏只存在于贪食蛇与俄罗斯方块',
    to: '双人同屏在六款游戏中都可用',
  },
  {
    label: '前两把已连接手柄分座',
    from: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    to: '手柄 0 = 玩家 2、手柄 1 = 玩家 1',
  },
  {
    label: '其余手柄在双人局中不占座位',
    from: '其余手柄在双人局中不占座位',
    to: '其余手柄在双人局中也占座位',
  },
  {
    label: '一把手柄时玩家 2 仍可用键盘',
    from: '一把手柄时玩家 2 仍可用键盘',
    to: '一把手柄时玩家 2 不能使用键盘',
  },
  {
    label: '双人局暂停 / 重开由任意已连接手柄共享',
    from: '双人局中暂停 / 继续（Start）与重开（Y）由任意已连接手柄共享',
    to: '双人局中暂停 / 继续与重开只能由玩家 1 的手柄操作',
  },
  {
    label: '贪食蛇双人局按座位转向且 A 不绑定',
    from: '贪食蛇双人局方向按座位转向、A 不绑定',
    to: '贪食蛇双人局方向不按座位转向、A 绑定',
  },
  {
    label: '俄罗斯方块双人局按座位操作且 A 按座位硬降',
    from: '俄罗斯方块双人局方向与左摇杆按座位移动 / 旋转 / 加速下落（`down` 为按住 / 松开），A 按座位硬降',
    to: '俄罗斯方块双人局方向与左摇杆不按座位操作，A 不硬降',
  },
  {
    label: 'tetris 证据守卫列入清单',
    from: '`tests/unit/evidence-plan-1876-tetris.test.ts`',
    to: '`tests/unit/framework-gamepad-docs.test.ts`',
  },
] as const;

interface HeadingLocation {
  readonly index: number;
  readonly heading: string;
}

function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

function isLevelThreeHeading(line: string): boolean {
  return headingLevel(line) === 3;
}

function lineIndexes(lines: readonly string[]): readonly number[] {
  return lines
    .map((line, index) => (isLevelThreeHeading(line) ? index : -1))
    .filter((index) => index >= 0);
}

function gamepadHeadings(lines: readonly string[]): readonly HeadingLocation[] {
  return lines
    .map((line, index) =>
      isLevelThreeHeading(line) && line.includes(GAMEPAD_HEADING_TOKEN)
        ? { index, heading: line.trim() }
        : null,
    )
    .filter((entry): entry is HeadingLocation => entry !== null);
}

function keyboardHeadingIndex(lines: readonly string[]): number {
  return lines.findIndex(
    (line) =>
      isLevelThreeHeading(line) && line.includes(KEYBOARD_HEADING_TOKEN),
  );
}

function sectionBody(text: string, heading: HeadingLocation): string | null {
  const lines = text.split(/\r?\n/u);
  const level = headingLevel(heading.heading);
  if (level === null) return null;
  let end = lines.length;
  for (let index = heading.index + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return lines.slice(heading.index + 1, end).join('\n').trim();
}

function replaceSectionBody(
  text: string,
  heading: HeadingLocation,
  replace: (body: string) => string,
): string {
  const body = sectionBody(text, heading);
  if (body === null) throw new Error(`找不到小节：${heading.heading}`);
  const lines = text.split(/\r?\n/u);
  const level = headingLevel(heading.heading);
  let end = lines.length;
  for (let index = heading.index + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (level !== null && candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return [...lines.slice(0, heading.index + 1), replace(body), ...lines.slice(end)].join('\n');
}

function tableRows(section: string, header: string): string[][] | null {
  const lines = section.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === header);
  if (start === -1) return null;
  const rows: string[][] = [];
  for (let index = start + 2; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!line.trim().startsWith('|')) break;
    rows.push(
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  }
  return rows;
}

function cellGameId(cell: string | undefined): string {
  const match = /`([^`]+)`/u.exec(cell ?? '');
  return match?.[1] ?? '';
}

function gameLabel(gameId: GamepadGameId): string {
  return `${GAME_NAMES[gameId]}（\`${gameId}\`）`;
}

function controlsCell(
  gameId: GamepadGameId,
  actions: readonly GamepadAction[],
): string {
  const selected = new Set<GamepadAction>(actions);
  const labels = GAMEPAD_CONTROLS[gameId]
    .filter((control) => selected.has(control.action))
    .map((control) => control.label);
  return labels.length === 0 ? '—' : labels.join(' / ');
}

function collectMappingProblems(section: string): string[] {
  const problems: string[] = [];
  const expectedIds = [...GAMEPAD_GAME_IDS];
  const controlIds = Object.keys(GAMEPAD_CONTROLS);
  if (
    controlIds.length !== expectedIds.length ||
    expectedIds.some((id) => !controlIds.includes(id))
  ) {
    problems.push('GAMEPAD_CONTROLS 的游戏集合与 GAMEPAD_GAME_IDS 不一致');
  }

  for (const action of BUTTON_COLUMNS) {
    const expectedButton = GAMEPAD_STANDARD_BUTTONS[action];
    const boundButtons = GAMEPAD_ACTION_BINDINGS.filter(
      (binding) => binding.action === action && binding.button !== undefined,
    ).map((binding) => binding.button);
    if (boundButtons.length !== 1 || boundButtons[0] !== expectedButton) {
      problems.push(
        `GAMEPAD_ACTION_BINDINGS 中 ${action} 应唯一映射按钮 ${expectedButton}`,
      );
    }
  }
  if (
    AXIS_BINDINGS.some((binding) => binding.deadzone !== GAMEPAD_STICK_DEADZONE)
  ) {
    problems.push('左摇杆绑定的死区应与 GAMEPAD_STICK_DEADZONE 一致');
  }

  const actionRows = tableRows(section, ACTION_TABLE_HEADER);
  if (actionRows === null) {
    problems.push('docs/framework.md「手柄输入契约」缺少动作映射表');
  } else {
    const actualIds = actionRows.map((cells) => cellGameId(cells[0]));
    if (actualIds.join(',') !== expectedIds.join(',')) {
      problems.push(
        `动作映射表游戏顺序与 GAMEPAD_GAME_IDS 不一致：期望 ${expectedIds.join(', ')}，实际 ${actualIds.join(', ')}`,
      );
    }
    for (const [rowIndex, cells] of actionRows.entries()) {
      const id = actualIds[rowIndex];
      if (id === undefined || !isGamepadGameId(id)) continue;
      const gameId = id;
      if (cells.length !== ACTION_TABLE_HEADER.split('|').length - 2) {
        problems.push(`动作映射表 ${gameId} 列数不正确`);
        continue;
      }
      const expectedCells = [
        gameLabel(gameId),
        controlsCell(gameId, DIRECTION_ACTIONS),
        ...BUTTON_COLUMNS.map((action) => controlsCell(gameId, [action])),
      ];
      for (const [column, expected] of expectedCells.entries()) {
        if (cells[column] !== expected) {
          problems.push(
            `动作映射表 ${gameId} 第 ${column + 1} 列与共享表不一致：期望「${expected}」，实际「${cells[column] ?? ''}」`,
          );
        }
      }
    }
  }

  const hintRows = tableRows(section, HINT_TABLE_HEADER);
  if (hintRows === null) {
    problems.push('docs/framework.md「手柄输入契约」缺少连接提示表');
  } else {
    const actualIds = hintRows.map((cells) => cellGameId(cells[0]));
    if (actualIds.join(',') !== expectedIds.join(',')) {
      problems.push(
        `连接提示表游戏顺序与 GAMEPAD_GAME_IDS 不一致：期望 ${expectedIds.join(', ')}，实际 ${actualIds.join(', ')}`,
      );
    }
    for (const [rowIndex, cells] of hintRows.entries()) {
      const id = actualIds[rowIndex];
      if (id === undefined || !isGamepadGameId(id)) continue;
      const expected = [gameLabel(id), GAMEPAD_HINTS[id]];
      for (const [column, expectedCell] of expected.entries()) {
        if (cells[column] !== expectedCell) {
          problems.push(
            `连接提示表 ${id} 第 ${column + 1} 列与 GAMEPAD_HINTS 不一致：期望「${expectedCell}」，实际「${cells[column] ?? ''}」`,
          );
        }
      }
    }
  }

  return problems;
}

type SourceReader = (relativePath: string) => string;

const readSourceFile: SourceReader = (relativePath) =>
  readFileSync(join(ROOT, relativePath), 'utf8');

/** Advance past one quoted literal, handling escapes. */
function skipQuotedLiteral(source: string, start: number): number {
  const quote = source[start];
  let cursor = start + 1;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === quote) {
      return cursor + 1;
    }
    cursor += 1;
  }
  return source.length;
}

/** Return the top-level arguments of the call whose `(` is at `openIndex`. */
function callArguments(source: string, openIndex: number): string[] | null {
  const args: string[] = [];
  let argStart = openIndex + 1;
  let depth = 0;
  let cursor = openIndex + 1;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '/' && source[cursor + 1] === '/') {
      const newline = source.indexOf('\n', cursor + 2);
      cursor = newline === -1 ? source.length : newline + 1;
      continue;
    }
    if (char === '/' && source[cursor + 1] === '*') {
      const end = source.indexOf('*/', cursor + 2);
      cursor = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      cursor = skipQuotedLiteral(source, cursor);
      continue;
    }
    if (char === '(' || char === '[' || char === '{') {
      depth += 1;
      cursor += 1;
      continue;
    }
    if (char === ')' || char === ']' || char === '}') {
      if (char === ')' && depth === 0) {
        args.push(source.slice(argStart, cursor).trim());
        return args;
      }
      depth -= 1;
      cursor += 1;
      continue;
    }
    if (char === ',' && depth === 0) {
      args.push(source.slice(argStart, cursor).trim());
      argStart = cursor + 1;
    }
    cursor += 1;
  }
  return null;
}

const CONNECT_GAMEPAD_VIEW = 'connectGamepadView';

/**
 * Find `connectGamepadView` in code (not comments or string literals) and
 * extract the third argument (`gameId`) of each call. A file-wide `'<id>'`
 * substring is not enough: the same literal appears in hints or debug APIs
 * and would hide a wrong subscription filter.
 */
function scanConnectGamepadView(source: string): {
  readonly referenced: boolean;
  readonly gameIds: readonly (string | undefined)[];
} {
  const gameIds: (string | undefined)[] = [];
  let referenced = false;
  let cursor = 0;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '/' && source[cursor + 1] === '/') {
      const newline = source.indexOf('\n', cursor + 2);
      cursor = newline === -1 ? source.length : newline + 1;
      continue;
    }
    if (char === '/' && source[cursor + 1] === '*') {
      const end = source.indexOf('*/', cursor + 2);
      cursor = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      cursor = skipQuotedLiteral(source, cursor);
      continue;
    }
    if (!source.startsWith(CONNECT_GAMEPAD_VIEW, cursor)) {
      cursor += 1;
      continue;
    }
    const before = source[cursor - 1];
    const after = source[cursor + CONNECT_GAMEPAD_VIEW.length];
    if (
      (before !== undefined && /[\w$]/u.test(before)) ||
      (after !== undefined && /[\w$]/u.test(after))
    ) {
      cursor += 1;
      continue;
    }
    referenced = true;
    let open = cursor + CONNECT_GAMEPAD_VIEW.length;
    while (open < source.length && /\s/u.test(source[open] ?? '')) open += 1;
    if (source[open] === '(') {
      const args = callArguments(source, open);
      if (args !== null) gameIds.push(args[2]);
    }
    cursor = open + 1;
  }
  return { referenced, gameIds };
}

/** Remove comments outside quoted literals from a source slice. */
function stripSourceComments(source: string): string {
  let result = '';
  let cursor = 0;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '/' && source[cursor + 1] === '/') {
      const newline = source.indexOf('\n', cursor + 2);
      if (newline === -1) break;
      result += '\n';
      cursor = newline + 1;
      continue;
    }
    if (char === '/' && source[cursor + 1] === '*') {
      const end = source.indexOf('*/', cursor + 2);
      cursor = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      const end = skipQuotedLiteral(source, cursor);
      result += source.slice(cursor, end);
      cursor = end;
      continue;
    }
    result += char;
    cursor += 1;
  }
  return result;
}

/** Extract the `gameId` value from a subscription options object literal. */
function gameIdFromOptions(options: string | undefined): string | undefined {
  if (options === undefined) return undefined;
  const trimmed = options.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return undefined;
  const body = trimmed.slice(1, -1);
  let cursor = 0;
  while (cursor < body.length) {
    while (cursor < body.length && /[\s,]/u.test(body[cursor] ?? '')) cursor += 1;
    if (cursor >= body.length) break;
    const char = body[cursor];
    if (char === '/' && body[cursor + 1] === '/') {
      const newline = body.indexOf('\n', cursor + 2);
      cursor = newline === -1 ? body.length : newline + 1;
      continue;
    }
    if (char === '/' && body[cursor + 1] === '*') {
      const end = body.indexOf('*/', cursor + 2);
      cursor = end === -1 ? body.length : end + 2;
      continue;
    }
    let key: string;
    if (char === "'" || char === '"') {
      const end = skipQuotedLiteral(body, cursor);
      key = body.slice(cursor + 1, end - 1);
      cursor = end;
    } else {
      const match = /^[A-Za-z_$][\w$]*/u.exec(body.slice(cursor));
      if (match === null) {
        cursor += 1;
        continue;
      }
      key = match[0];
      cursor += key.length;
    }
    while (cursor < body.length && /\s/u.test(body[cursor] ?? '')) cursor += 1;
    const hasColon = body[cursor] === ':';
    if (hasColon) cursor += 1;
    const valueStart = cursor;
    let valueEnd = body.length;
    let depth = 0;
    while (cursor < body.length) {
      const current = body[cursor];
      if (current === '/' && body[cursor + 1] === '/') {
        const newline = body.indexOf('\n', cursor + 2);
        cursor = newline === -1 ? body.length : newline + 1;
        continue;
      }
      if (current === '/' && body[cursor + 1] === '*') {
        const end = body.indexOf('*/', cursor + 2);
        cursor = end === -1 ? body.length : end + 2;
        continue;
      }
      if (current === "'" || current === '"' || current === '`') {
        cursor = skipQuotedLiteral(body, cursor);
        continue;
      }
      if (current === '(' || current === '[' || current === '{') {
        depth += 1;
        cursor += 1;
        continue;
      }
      if (current === ')' || current === ']' || current === '}') {
        depth -= 1;
        cursor += 1;
        continue;
      }
      if (current === ',' && depth === 0) {
        valueEnd = cursor;
        cursor += 1;
        break;
      }
      cursor += 1;
    }
    if (key === 'gameId') {
      if (!hasColon) return key;
      const value = stripSourceComments(body.slice(valueStart, valueEnd)).trim();
      return value.length > 0 ? value : undefined;
    }
  }
  return undefined;
}

/**
 * Find direct `.subscribe(...)` calls in code (not comments or string
 * literals) and extract the `gameId` option from each second argument.
 */
function scanDirectSubscriptions(source: string): {
  readonly calls: number;
  readonly gameIds: readonly (string | undefined)[];
} {
  const gameIds: (string | undefined)[] = [];
  let calls = 0;
  let cursor = 0;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '/' && source[cursor + 1] === '/') {
      const newline = source.indexOf('\n', cursor + 2);
      cursor = newline === -1 ? source.length : newline + 1;
      continue;
    }
    if (char === '/' && source[cursor + 1] === '*') {
      const end = source.indexOf('*/', cursor + 2);
      cursor = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      cursor = skipQuotedLiteral(source, cursor);
      continue;
    }
    if (char !== '.' || !source.startsWith('subscribe', cursor + 1)) {
      cursor += 1;
      continue;
    }
    const after = source[cursor + 1 + 'subscribe'.length];
    if (after !== undefined && /[\w$]/u.test(after)) {
      cursor += 1;
      continue;
    }
    let open = cursor + 1 + 'subscribe'.length;
    while (open < source.length && /\s/u.test(source[open] ?? '')) open += 1;
    if (source[open] !== '(') {
      cursor += 1;
      continue;
    }
    calls += 1;
    const args = callArguments(source, open);
    gameIds.push(gameIdFromOptions(args?.[1]));
    cursor = open + 1;
  }
  return { calls, gameIds };
}

/** Collect every problem where the documented wiring drifted from the source. */
function collectWiringProblems(
  readSource: SourceReader = readSourceFile,
): string[] {
  const problems: string[] = [];
  const app = readSource('src/app/app.ts');
  for (const fact of APP_WIRING_FACTS) {
    if (!app.includes(fact)) {
      problems.push(`src/app/app.ts 不再满足文档的手柄单例约定：缺少 ${fact}`);
    }
  }

  for (const { id, path, gameIdToken } of VIEW_GAMEPAD_SOURCES) {
    const source = readSource(path);
    const expectedSharedGameId = gameIdToken.replace(/^gameId:\s*/u, '');
    const { referenced, gameIds } = scanConnectGamepadView(source);
    if (referenced) {
      if (gameIds.length === 0) {
        if (!source.includes('.subscribe(')) {
          problems.push(`${path} 不再订阅共享手柄事件`);
        }
        problems.push(`${path} 的手柄订阅不再按 gameId=${id} 过滤`);
      } else {
        const wrongGameIds = gameIds.filter(
          (gameId) => gameId !== expectedSharedGameId,
        );
        if (wrongGameIds.length > 0) {
          problems.push(
            `${path} 的 connectGamepadView gameId 实参应为 ${expectedSharedGameId}，实际 ${wrongGameIds
              .map((gameId) => gameId ?? '<缺失>')
              .join('、')}`,
          );
        }
      }
    } else {
      const { calls, gameIds: directGameIds } = scanDirectSubscriptions(source);
      if (calls === 0) {
        problems.push(`${path} 不再订阅共享手柄事件`);
        problems.push(
          `${path} 的手柄订阅不再按 gameId=${id} 过滤：期望 ${expectedSharedGameId}，实际 <缺失>`,
        );
      } else {
        const wrongGameIds = directGameIds.filter(
          (gameId) => gameId !== expectedSharedGameId,
        );
        if (wrongGameIds.length > 0) {
          problems.push(
            `${path} 的手柄订阅不再按 gameId=${id} 过滤：期望 ${expectedSharedGameId}，实际 ${wrongGameIds
              .map((gameId) => gameId ?? '<缺失>')
              .join('、')}`,
          );
        }
      }
    }
    if (!source.includes('gamepadHintFor(')) {
      problems.push(`${path} 不再使用共享手柄连接提示`);
    }
  }

  const runtime = readFileSync(
    join(ROOT, 'src', 'core', 'gamepad.ts'),
    'utf8',
  );
  for (const token of RUNTIME_FORBIDDEN_TOKENS) {
    if (runtime.includes(token)) {
      problems.push(`src/core/gamepad.ts 不应出现副作用入口：${token}`);
    }
  }

  const shared = readFileSync(
    join(ROOT, 'src', 'share', 'gamepad-controls.ts'),
    'utf8',
  );
  for (const token of SHARED_FORBIDDEN_TOKENS) {
    if (shared.includes(token)) {
      problems.push(`src/share/gamepad-controls.ts 不应出现副作用入口：${token}`);
    }
  }

  return problems;
}

/**
 * Collect every problem in the gamepad contract subsection of the doc.
 * The existence probe defaults to the real filesystem and is injectable so
 * the mutation tests can prove a missing guard file fails the guard.
 */
function collectProblems(
  framework: string,
  exists: (relativePath: string) => boolean = (relativePath) =>
    existsSync(join(ROOT, relativePath)),
  readSource: SourceReader = readSourceFile,
): string[] {
  const problems: string[] = [];
  const lines = framework.split(/\r?\n/u);
  const headings = gamepadHeadings(lines);
  if (headings.length !== 1) {
    problems.push(
      `docs/framework.md 应恰好有一个标题含「${GAMEPAD_HEADING_TOKEN}」的 ### 小节，实际 ${headings.length} 个`,
    );
    return problems;
  }
  const gamepad = headings[0];
  if (gamepad === undefined) {
    problems.push('docs/framework.md 缺少「手柄输入契约」小节');
    return problems;
  }

  const keyboardIndex = keyboardHeadingIndex(lines);
  const levelThree = lineIndexes(lines);
  const nextLevelThree = levelThree.find((index) => index > keyboardIndex);
  const duelIndex = lines.findIndex((line) => line.trim() === DUEL_HEADING);
  if (
    keyboardIndex < 0 ||
    !(keyboardIndex < gamepad.index) ||
    nextLevelThree !== gamepad.index ||
    duelIndex < 0 ||
    !(gamepad.index < duelIndex)
  ) {
    problems.push(
      'docs/framework.md「手柄输入契约」应紧跟「键盘与读屏契约」之后、位于「双人同屏共享约定」之前',
    );
  }

  const section = sectionBody(framework, gamepad);
  if (section === null || section.length === 0) {
    problems.push('docs/framework.md 缺少「手柄输入契约」小节');
    return problems;
  }

  for (const fact of [...REQUIRED_FACTS, ...DERIVED_FACTS]) {
    if (!section.includes(fact)) {
      problems.push(`docs/framework.md「手柄输入契约」缺少必需内容：${fact}`);
    }
  }
  for (const fact of FORBIDDEN_FACTS) {
    if (section.includes(fact)) {
      problems.push(`docs/framework.md「手柄输入契约」不得声称：${fact}`);
    }
  }

  for (const file of COVERAGE_FILES) {
    if (!exists(file)) {
      problems.push(`手柄测试覆盖说明引用了不存在的文件：${file}`);
    }
  }
  for (const directory of EVIDENCE_DIRECTORIES) {
    if (!exists(directory)) {
      problems.push(`手柄证据说明引用了不存在的目录：${directory}`);
    }
  }

  problems.push(...collectMappingProblems(section));
  problems.push(...collectWiringProblems(readSource));
  return problems;
}

interface Harness {
  readonly service: GamepadService;
  readonly frames: Map<number, (time: number) => void>;
  readonly cancelled: number[];
  setPads(pads: GamepadList): void;
  dispatch(type: string, index: number): void;
  frame(): void;
  listenerCount(type: string): number;
}

function makePad(buttons: readonly number[], axes: readonly number[] = []): GamepadLike {
  const pressed = new Set(buttons);
  return {
    index: 0,
    connected: true,
    buttons: Array.from({ length: 17 }, (_, index) => ({
      pressed: pressed.has(index),
    })),
    axes,
  };
}

function makeHarness(initialPads: GamepadList): Harness {
  let pads = initialPads;
  const frames = new Map<number, (time: number) => void>();
  const cancelled: number[] = [];
  const sourceListeners = new Map<string, Set<(event: Event) => void>>();
  let nextHandle = 1;
  const eventSource: GamepadEventSource = {
    addEventListener(type, listener) {
      const listeners = sourceListeners.get(type) ?? new Set();
      listeners.add(listener);
      sourceListeners.set(type, listeners);
    },
    removeEventListener(type, listener) {
      sourceListeners.get(type)?.delete(listener);
    },
  };
  const service = new GamepadService({
    getGamepads: () => pads,
    requestAnimationFrame: (callback) => {
      const handle = nextHandle;
      nextHandle += 1;
      frames.set(handle, callback);
      return handle;
    },
    cancelAnimationFrame: (handle) => {
      cancelled.push(handle);
      frames.delete(handle);
    },
    eventSource,
  });
  return {
    service,
    frames,
    cancelled,
    setPads(next) {
      pads = next;
    },
    dispatch(type, index) {
      const event = { gamepad: { index } } as unknown as Event;
      for (const listener of Array.from(sourceListeners.get(type) ?? [])) {
        listener(event);
      }
    },
    frame() {
      const pending = Array.from(frames.values());
      frames.clear();
      for (const callback of pending) callback(0);
    },
    listenerCount(type) {
      return sourceListeners.get(type)?.size ?? 0;
    },
  };
}

function actionEvents(
  listenerEvents: readonly GamepadEvent[],
): Extract<GamepadEvent, { type: 'action' }>[] {
  return listenerEvents.filter(
    (event): event is Extract<GamepadEvent, { type: 'action' }> =>
      event.type === 'action',
  );
}

describe('docs/framework.md gamepad contract', () => {
  it('pins the shared gamepad tables and blank exclusion in the source', () => {
    expect(GAMEPAD_GAME_IDS).toEqual([
      'snake',
      'tetris',
      '2048',
      'breakout',
      'minesweeper',
      'zhen-sha',
    ]);
    expect(GAMEPAD_ACTIONS).toEqual([
      'up',
      'down',
      'left',
      'right',
      'primary',
      'flag',
      'restart',
      'pause',
    ]);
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
    expect(DIRECTION_BUTTONS).toEqual([12, 13, 14, 15]);
    expect(AXIS_INDICES).toEqual([0, 1]);
    for (const gameId of GAMEPAD_GAME_IDS) {
      expect(gamepadControlsFor(gameId)).toBe(GAMEPAD_CONTROLS[gameId]);
      expect(gamepadHintFor(gameId)).toBe(GAMEPAD_HINTS[gameId]);
    }
    expect(isGamepadGameId('blank')).toBe(false);
    expect(gamepadControlsFor('blank')).toEqual([]);
    expect(Object.isFrozen(gamepadControlsFor('blank'))).toBe(true);
    expect(gamepadHintFor('blank')).toBeNull();
  });

  it('contains the complete gamepad contract subsection directly after the keyboard contract', () => {
    expect(collectProblems(FRAMEWORK)).toEqual([]);
  });

  it('fails when the gamepad subsection heading or position is broken', () => {
    const headings = gamepadHeadings(FRAMEWORK.split(/\r?\n/u));
    expect(headings).toHaveLength(1);
    const heading = headings[0];
    if (heading === undefined) throw new Error('缺少手柄输入契约标题');

    const renamedHeading = FRAMEWORK.replace(
      `${heading.heading}\n`,
      '### 输入契约（已移除）\n',
    );
    expect(renamedHeading).not.toBe(FRAMEWORK);
    expect(collectProblems(renamedHeading)).toEqual(
      expect.arrayContaining([expect.stringContaining('恰好有一个')]),
    );

    const withoutBody = replaceSectionBody(
      FRAMEWORK,
      heading,
      (body) => body.replace(/\S/gu, ''),
    );
    expect(collectProblems(withoutBody)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少「手柄输入契约」小节')]),
    );

    const lines = FRAMEWORK.split(/\r?\n/u);
    const keyboardIndex = keyboardHeadingIndex(lines);
    const duelIndex = lines.findIndex((line) => line.trim() === DUEL_HEADING);
    if (keyboardIndex < 0 || duelIndex < 0) {
      throw new Error('缺少键盘或双人小节标题');
    }
    const before = lines.slice(0, keyboardIndex);
    const keyboard = lines.slice(keyboardIndex, heading.index);
    const gamepad = lines.slice(heading.index, duelIndex);
    const after = lines.slice(duelIndex);
    const movedBeforeKeyboard = [
      ...before,
      ...gamepad,
      ...keyboard,
      ...after,
    ].join('\n');
    expect(collectProblems(movedBeforeKeyboard)).toEqual(
      expect.arrayContaining([expect.stringContaining('应紧跟')]),
    );
  });

  it('fails when any documented action or hint row drifts from the shared tables', () => {
    const actionRow =
      '| 贪食蛇（`snake`） | 向上转向 / 向下转向 / 向左转向 / 向右转向 | 开始 / 暂停 / 继续 | — | 重新开始 | 暂停 / 继续 |';
    const actionDrift = FRAMEWORK.replace(
      actionRow,
      actionRow.replace('开始 / 暂停 / 继续', '开始 / 结束'),
    );
    expect(actionDrift).not.toBe(FRAMEWORK);
    expect(collectProblems(actionDrift)).toEqual(
      expect.arrayContaining([expect.stringContaining('动作映射表 snake')]),
    );

    const hintRow =
      '| 俄罗斯方块（`tetris`） | 方向键 / 左摇杆移动与旋转，A 开始 / 继续 / 硬降，Start 暂停 / 继续，Y 重新开始 |';
    const hintDrift = FRAMEWORK.replace(
      hintRow,
      hintRow.replace('Start 暂停 / 继续', 'Start 暂停'),
    );
    expect(hintDrift).not.toBe(FRAMEWORK);
    expect(collectProblems(hintDrift)).toEqual(
      expect.arrayContaining([expect.stringContaining('连接提示表 tetris')]),
    );

    const missingRow = FRAMEWORK.replace(`${actionRow}\n`, '');
    expect(missingRow).not.toBe(FRAMEWORK);
    expect(collectProblems(missingRow)).toEqual(
      expect.arrayContaining([expect.stringContaining('动作映射表游戏顺序')]),
    );
  });

  it('fails when any required contract fact is deleted from the subsection', () => {
    const headings = gamepadHeadings(FRAMEWORK.split(/\r?\n/u));
    const heading = headings[0];
    if (heading === undefined) throw new Error('缺少手柄输入契约标题');

    for (const fact of [...REQUIRED_FACTS, ...DERIVED_FACTS]) {
      const mutated = replaceSectionBody(FRAMEWORK, heading, (body) =>
        body.split(fact).join(''),
      );
      expect(mutated, `删除「${fact}」后文档没有变化`).not.toBe(FRAMEWORK);
      expect(
        collectProblems(mutated),
        `删除必需事实「${fact}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([expect.stringContaining('缺少必需内容')]),
      );
    }
  });

  it('requires every listed evidence guard file to exist and keeps the stale claim forbidden', () => {
    for (const guard of EVIDENCE_GUARD_FILES) {
      expect(COVERAGE_FILES).toContain(guard);
      expect(REQUIRED_FACTS).toContain(`\`${guard}\``);
    }

    const headings = gamepadHeadings(FRAMEWORK.split(/\r?\n/u));
    const heading = headings[0];
    if (heading === undefined) throw new Error('缺少手柄输入契约标题');

    for (const guard of EVIDENCE_GUARD_FILES) {
      const unlisted = replaceSectionBody(FRAMEWORK, heading, (body) =>
        body.split(guard).join(''),
      );
      expect(unlisted).not.toBe(FRAMEWORK);
      expect(collectProblems(unlisted)).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`缺少必需内容：\`${guard}\``),
        ]),
      );

      const missing = collectProblems(
        FRAMEWORK,
        (relativePath) =>
          relativePath !== guard && existsSync(join(ROOT, relativePath)),
      );
      expect(missing).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `手柄测试覆盖说明引用了不存在的文件：${guard}`,
          ),
        ]),
      );
    }

    const stale = replaceSectionBody(FRAMEWORK, heading, (body) =>
      body.replace(
        '；本小节由',
        `（${STALE_TETRIS_EVIDENCE_GUARD_CLAIM}）；本小节由`,
      ),
    );
    expect(stale).not.toBe(FRAMEWORK);
    expect(collectProblems(stale)).toEqual(
      expect.arrayContaining([expect.stringContaining('不得声称')]),
    );
  });

  it('fails when any dual-seat or evidence-guard fact is weakened', () => {
    const headings = gamepadHeadings(FRAMEWORK.split(/\r?\n/u));
    const heading = headings[0];
    if (heading === undefined) throw new Error('缺少手柄输入契约标题');

    for (const { label, from, to } of WEAKENED_FACTS) {
      const mutated = replaceSectionBody(FRAMEWORK, heading, (body) =>
        body.split(from).join(to),
      );
      expect(mutated, `弱化「${label}」后文档没有变化`).not.toBe(FRAMEWORK);
      expect(
        collectProblems(mutated),
        `弱化「${label}」（${from} -> ${to}）后守卫没有失败`,
      ).not.toEqual([]);
    }
  });

  it('validates the connectGamepadView gameId argument and fails when the call is removed', () => {
    const breakoutPath = 'src/games/breakout/view.ts';
    const breakout = readSourceFile(breakoutPath);
    const readWith = (source: string): SourceReader => (relativePath) =>
      relativePath === breakoutPath ? source : readSourceFile(relativePath);

    expect(collectWiringProblems(readWith(breakout))).toEqual([]);

    const gameIdPattern =
      /(connectGamepadView\([\s\S]*?services\.gamepad,\s*)'breakout'/u;
    expect(gameIdPattern.test(breakout)).toBe(true);
    const wrongGameId = breakout.replace(gameIdPattern, "$1'snake'");
    expect(wrongGameId).not.toBe(breakout);
    // The literal still appears in the hint and debug lookups, so a file-wide
    // substring check would not catch the wrong subscription argument.
    expect(wrongGameId).toContain("gamepadHintFor('breakout')");
    expect(wrongGameId).toContain("gameId: 'breakout'");
    expect(collectWiringProblems(readWith(wrongGameId))).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          "src/games/breakout/view.ts 的 connectGamepadView gameId 实参应为 'breakout'，实际 'snake'",
        ),
      ]),
    );

    const callPattern = /  connectGamepadView\(\n[\s\S]*?\n  \);\n/u;
    expect(callPattern.test(breakout)).toBe(true);
    const withoutCall = breakout.replace(callPattern, '');
    expect(withoutCall).not.toBe(breakout);
    expect(collectWiringProblems(readWith(withoutCall))).toEqual(
      expect.arrayContaining([
        expect.stringContaining('src/games/breakout/view.ts 不再订阅共享手柄事件'),
      ]),
    );
  });

  it('keeps checking direct subscribe wiring on views not migrated to connectGamepadView', () => {
    const cases = [
      {
        id: 'snake',
        path: 'src/games/snake/snake-view.ts',
        expectedGameId: "'snake'",
        wrongGameId: "'tetris'",
      },
      {
        id: 'tetris',
        path: 'src/games/tetris/tetris-view.ts',
        expectedGameId: "'tetris'",
        wrongGameId: "'snake'",
      },
      {
        id: '2048',
        path: 'src/games/2048/view.ts',
        expectedGameId: "'2048'",
        wrongGameId: "'snake'",
      },
      {
        id: 'zhen-sha',
        path: 'src/games/zhen-sha/zhen-sha-view.ts',
        expectedGameId: 'GAMEPAD_GAME_ID',
        wrongGameId: "'snake'",
      },
    ] as const;
    const subscribeGameIdPattern =
      /(\.subscribe\([\s\S]*?gameId:\s*)([^,\n}]+)/u;
    for (const { id, path, expectedGameId, wrongGameId } of cases) {
      const source = readSourceFile(path);
      const readWith = (text: string): SourceReader => (relativePath) =>
        relativePath === path ? text : readSourceFile(relativePath);
      expect(collectWiringProblems(readWith(source))).toEqual([]);
      expect(subscribeGameIdPattern.test(source)).toBe(true);
      const wrongFilter = source.replace(
        subscribeGameIdPattern,
        (_match: string, prefix: string) => `${prefix}${wrongGameId}`,
      );
      expect(wrongFilter).not.toBe(source);
      // Other `gameId` occurrences and the hint lookup stay intact, so a
      // file-wide substring check would miss this subscription mutation.
      expect(wrongFilter).toContain(`gameId: ${expectedGameId}`);
      expect(wrongFilter).toContain('gamepadHintFor(');
      expect(collectWiringProblems(readWith(wrongFilter))).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `${path} 的手柄订阅不再按 gameId=${id} 过滤`,
          ),
        ]),
      );
    }
  });
});

describe('gamepad runtime semantics documented by the contract', () => {
  it('emits press and one tap on the first press, then release, and combines d-pad with the stick', () => {
    const harness = makeHarness([makePad([0])]);
    const events: GamepadEvent[] = [];
    const unsubscribe = harness.service.subscribe((event) => events.push(event));

    expect(
      events.map((event) => (event.type === 'action' ? event.phase : event.type)),
    ).toEqual(['connection', 'press', 'tap']);
    expect(
      events.filter(
        (event) => event.type === 'action' && event.action === 'primary',
      ),
    ).toEqual([
      expect.objectContaining({ phase: 'press', pressed: true }),
      expect.objectContaining({ phase: 'tap', pressed: true }),
    ]);

    harness.frame();
    harness.frame();
    expect(
      events.filter(
        (event) => event.type === 'action' && event.action === 'primary',
      ),
    ).toHaveLength(2);

    harness.setPads([makePad([])]);
    harness.frame();
    expect(events[events.length - 1]).toEqual(
      expect.objectContaining({
        type: 'action',
        action: 'primary',
        phase: 'release',
        pressed: false,
      }),
    );

    const combined = makeHarness([makePad([12], [0, -0.6])]);
    const combinedEvents: GamepadEvent[] = [];
    combined.service.subscribe((event) => combinedEvents.push(event));
    const upEvents = combinedEvents.filter(
      (event) => event.type === 'action' && event.action === 'up',
    );
    expect(upEvents.map((event) => (event.type === 'action' ? event.phase : ''))).toEqual(
      ['press', 'tap'],
    );
    unsubscribe();
  });

  it('filters action events by gameId but always delivers connection events', () => {
    const harness = makeHarness([]);
    const filtered: GamepadEvent[] = [];
    const unfiltered: GamepadEvent[] = [];
    const snakeListener: GamepadListener = (event) => filtered.push(event);
    harness.service.subscribe(snakeListener, { gameId: 'snake' });
    harness.service.subscribe((event) => unfiltered.push(event));

    harness.setPads([makePad([0, 2])]);
    harness.dispatch('gamepadconnected', 0);

    const filteredActions = actionEvents(filtered);
    expect(filteredActions.some((event) => event.action === 'primary')).toBe(true);
    expect(filteredActions.some((event) => event.action === 'flag')).toBe(false);
    expect(actionEvents(unfiltered).map((event) => event.action)).toEqual(
      expect.arrayContaining(['primary', 'flag']),
    );
    for (const events of [filtered, unfiltered]) {
      expect(events.filter((event) => event.type === 'connection')).toEqual([
        expect.objectContaining({ index: 0, connected: true }),
      ]);
    }
  });

  it('shares one rAF loop, isolates throwing listeners, and cleans up on unsubscribe and destroy', () => {
    const harness = makeHarness([]);
    const received: GamepadEvent[] = [];
    const throwing = harness.service.subscribe(() => {
      throw new Error('listener failure');
    });
    const healthy = harness.service.subscribe((event) => received.push(event));

    expect(harness.listenerCount('gamepadconnected')).toBe(1);
    expect(harness.listenerCount('gamepaddisconnected')).toBe(1);
    expect(harness.frames.size).toBe(0);

    harness.setPads([makePad([0])]);
    harness.dispatch('gamepadconnected', 0);
    expect(received.some((event) => event.type === 'connection')).toBe(true);
    expect(received.some((event) => event.type === 'action')).toBe(true);
    expect(harness.frames.size).toBe(1);

    harness.frame();
    expect(harness.frames.size).toBe(1);
    expect(
      received.filter((event) => event.type === 'action' && event.action === 'primary'),
    ).toHaveLength(2);

    throwing();
    expect(harness.frames.size).toBe(1);
    harness.setPads([makePad([])]);
    harness.frame();
    expect(
      received.filter(
        (event) => event.type === 'action' && event.phase === 'release',
      ),
    ).toHaveLength(1);

    healthy();
    expect(harness.frames.size).toBe(0);
    expect(harness.cancelled).not.toEqual([]);
    expect(harness.listenerCount('gamepadconnected')).toBe(0);
    expect(harness.listenerCount('gamepaddisconnected')).toBe(0);
    expect(harness.service.connectedIndices()).toEqual([]);

    const destroyed = makeHarness([makePad([0])]);
    const destroyedEvents: GamepadEvent[] = [];
    destroyed.service.subscribe((event) => destroyedEvents.push(event));
    const frameCount = destroyedEvents.length;
    destroyed.service.destroy();
    destroyed.frame();
    expect(destroyedEvents).toHaveLength(frameCount);
    expect(destroyed.service.connectedIndices()).toEqual([]);
    expect(destroyed.listenerCount('gamepadconnected')).toBe(0);
    expect(destroyed.listenerCount('gamepaddisconnected')).toBe(0);
    const lateEvents: GamepadEvent[] = [];
    const late = destroyed.service.subscribe((event) => lateEvents.push(event));
    late();
    expect(lateEvents).toEqual([]);
  });

  it('degrades quietly when getGamepads, rAF or the event source is missing', () => {
    const probes: readonly GamepadList[] = [null, undefined, [], [null, undefined]];
    for (const probe of probes) {
      const source: GamepadEventSource = {
        addEventListener() {},
        removeEventListener() {},
      };
      const service = new GamepadService({
        getGamepads: () => probe,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
        eventSource: source,
      });
      const events: GamepadEvent[] = [];
      expect(() => service.subscribe((event) => events.push(event))).not.toThrow();
      expect(events).toEqual([]);
      expect(service.connectedIndices()).toEqual([]);
      expect(() => service.destroy()).not.toThrow();
    }

    const missing = new GamepadService({
      getGamepads: null,
      requestAnimationFrame: null,
      eventSource: null,
    });
    expect(() => missing.subscribe(() => {})).not.toThrow();
    expect(missing.connectedIndices()).toEqual([]);

    const throwing = new GamepadService({
      getGamepads: () => {
        throw new Error('unavailable');
      },
      requestAnimationFrame: () => 1,
      eventSource: null,
    });
    expect(() => throwing.subscribe(() => {})).not.toThrow();
    expect(throwing.connectedIndices()).toEqual([]);

    const withoutRaf = new GamepadService({
      getGamepads: () => [makePad([0])],
      requestAnimationFrame: null,
      cancelAnimationFrame: null,
      eventSource: null,
    });
    const withoutRafEvents: GamepadEvent[] = [];
    expect(() =>
      withoutRaf.subscribe((event) => withoutRafEvents.push(event)),
    ).not.toThrow();
    expect(withoutRafEvents.map((event) => event.type)).toEqual(
      expect.arrayContaining(['connection', 'action']),
    );
    expect(() => withoutRaf.destroy()).not.toThrow();
  });
});
