import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TETRIS_CONFIG } from '../../src/games/tetris/engine';
import { DUEL_KEY_BINDINGS } from '../../src/games/tetris/duel-view-contract';
import { bestScoreStorageKey } from '../../src/share/best-scores';
import { DIFFICULTY_STORAGE_KEYS } from '../../src/share/difficulty';
import { REPORT_HISTORY_STORAGE_KEY } from '../../src/share/report-history';
import { ACHIEVEMENT_PROGRESS_STORAGE_KEY } from '../../src/share/achievements';
import { DAILY_RECORD_STORAGE_KEY } from '../../src/share/daily-record';
import { GHOST_LEDGER_STORAGE_KEY } from '../../src/share/ghost-ledger';
import { runSaveStorageKey } from '../../src/share/run-save';

/**
 * Structural guard for the two-player Tetris duel shared contract in
 * `docs/framework.md` section 9.
 *
 * The guard parses the `#### 俄罗斯方块` sub-subsection of
 * `### 双人同屏共享约定` instead of snapshotting the whole document. It pins
 * the rule boundary, the keyboard table against the real
 * `DUEL_KEY_BINDINGS`, the focus / native-activation rules, the read-only debug
 * seam, the storage boundary, the desktop-only platform limit, the single
 * player regression contract, the unit/e2e coverage map and the link back to
 * README. Facts in the sibling `#### 贪食蛇` subsection can never satisfy it.
 * The mutation cases at the bottom run the same checker against deliberately
 * edited copies.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const FRAMEWORK_PATH = 'docs/framework.md';
const FRAMEWORK = read(FRAMEWORK_PATH);
const README_PATH = 'README.md';
const README = read(README_PATH);
const SERVICES_HEADING = '## 9. 共享服务';
const KEYBOARD_HEADING =
  '### 键盘与读屏契约（`src/share/keyboard-controls.ts` 与六款游戏视图）';
const DUEL_HEADING = '### 双人同屏共享约定';
const SNAKE_DUEL_HEADING = '#### 贪食蛇';
const TETRIS_DUEL_HEADING = '#### 俄罗斯方块';
const README_TETRIS_HEADING = '## 俄罗斯方块玩法';
const README_SNAKE_HEADING = '## 贪食蛇玩法';
const README_DUEL_HEADING = '### 双人同屏';

const E2E_SPECS = [
  {
    path: 'tests/e2e/tetris.spec.ts',
    define: 'defineTetrisDuelDesktopCases',
  },
  {
    path: 'tests/e2e/tetris.mobile.spec.ts',
    define: 'defineTetrisDuelMobileCases',
  },
  {
    path: 'tests/e2e/tetris.mobile.webkit.spec.ts',
    define: 'defineTetrisDuelMobileCases',
  },
] as const;

const DUEL_UNIT_FILES = [
  'src/games/tetris/duel.test.ts',
  'duel-view-contract.test.ts',
  'duel-view-copy.test.ts',
  'duel-view-css.test.ts',
  'duel-scene.test.ts',
  'tetris-view.test.ts',
] as const;

/** Every individual fact whose deletion must fail the guard. */
const REQUIRED_FACTS = [
  '`src/games/tetris/duel.ts`',
  '框架无关的纯规则引擎',
  '不依赖渲染、存储或网络',
  '只接收纯数据选项并返回可序列化的 `TetrisDuelSnapshot`',
  '独立 10 × 20 棋盘',
  '一次消 2 / 3 / 4 行向对手发送 1 / 2 / 4 行垃圾行',
  '消 1 行不攻击',
  '9 个实心格 + 1 个空洞',
  '堆到顶判负',
  '同一 tick 双方都死判平局',
  '`snapshot()` 返回防御性副本',
  '只有调试接缝 `getDuelState()` 再 `Object.freeze` 成只读快照',
  '`duel-scene.ts` 负责 Canvas 2D 绘制、键位路由',
  '`update()` 推进 tick',
  '`requestFixedTicks()` 固定 tick 接缝',
  '`resetRunState()`',
  '`src/games/tetris/duel-view-contract.ts`',
  '`DUEL_KEY_BINDINGS`',
  '`resolveDuelKeyAction()`',
  '按物理 `KeyboardEvent.code` 映射',
  '不受 Caps Lock 或键盘布局影响',
  '13 个 code',
  '玩家 1 方向键移动 / 旋转 / 软降 + `Space` 硬降',
  '玩家 2 WASD 移动 / 旋转 / 软降 + `Enter` 硬降',
  '`KeyP` / `Escape` 暂停 / 继续',
  '`KeyR` 重开',
  '未映射键返回 `null` 并被忽略',
  '可编辑目标（`input` / `textarea` / `select` / `contenteditable` / `role=textbox`）时忽略全部双人键位',
  '链接、按钮与 ARIA 控件只保留 `Space` / `Enter` 原生激活、不触发硬降',
  '其他映射键仍路由',
  '软降 keyup release 永不被吞',
  '`?debug=1`',
  '开发服务器（dev）',
  '`getDuelState()` 在双人局激活时返回深度冻结的只读 `TetrisDuelSnapshot`',
  '未进入或销毁后返回 `null`',
  '不改变单人 `getState()` 的语义',
  '`seed` 固定双人开局种子',
  '`p1Board` / `p2Board`',
  '`p1Piece` / `p2Piece`',
  '`p1Next` / `p2Next`',
  '`ticks` 固定步数',
  '`tetris.run`',
  '`tetris.best.*`',
  '`tetris.difficulty`',
  '`report.history`',
  '`achievement.progress`',
  '`daily.history`',
  '`ghost.history`',
  '不改 localStorage',
  '不发起 fetch / XHR / WebSocket',
  '仅限桌面',
  '桌面支持键盘与手柄两种分座',
  '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
  '单手柄时玩家 2 仍可用键盘',
  '手机 / 窄屏不显示双人入口',
  '不支持触屏、联机或观战',
  '`tetris-duel-start`',
  '在手机 / 窄屏（`max-width: 560px`）与粗指针设备隐藏',
  '320×640 无横向溢出',
  '进入 / 退出双人后单人入口、难度选择器与触屏控制恢复可用',
  '单人引擎与 `getState()` 的语义不变',
  '`src/games/tetris/duel.test.ts`',
  '`duel-view-contract.test.ts`',
  '`duel-view-copy.test.ts`',
  '`duel-view-css.test.ts`',
  '`duel-scene.test.ts`',
  '`tetris-view.test.ts`',
  '`tetris duel view`',
  '`tests/e2e/tetris-duel-cases.ts`',
  '`defineTetrisDuelDesktopCases()`',
  '`defineTetrisDuelMobileCases()`',
  '桌面 Chromium',
  'Chromium 手机',
  'WebKit 手机',
  '三端接线',
  '无新增 skip',
  '`tests/unit/framework-tetris-duel-docs.test.ts`',
  '[README.md](../README.md)',
  '「双人同屏」',
] as const;

/** Statements that must not be softened into a weaker claim. */
const WEAKENED_FACTS = [
  {
    label: '纯规则引擎不依赖渲染、存储或网络',
    from: '不依赖渲染、存储或网络',
    to: '依赖渲染、存储与网络',
  },
  {
    label: '两块独立 10 × 20 棋盘',
    from: '独立 10 × 20 棋盘',
    to: '共享 10 × 20 棋盘',
  },
  {
    label: '2 / 3 / 4 行发送 1 / 2 / 4 行垃圾行',
    from: '一次消 2 / 3 / 4 行向对手发送 1 / 2 / 4 行垃圾行',
    to: '一次消 2 / 3 / 4 行向对手发送 1 / 2 / 3 行垃圾行',
  },
  {
    label: '消 1 行不攻击',
    from: '消 1 行不攻击',
    to: '消 1 行也攻击',
  },
  {
    label: '9 个实心格 + 1 个空洞',
    from: '9 个实心格 + 1 个空洞',
    to: '9 个实心格 + 2 个空洞',
  },
  {
    label: '堆到顶判负',
    from: '堆到顶判负',
    to: '堆到顶不计负',
  },
  {
    label: '同 tick 双亡平局',
    from: '同一 tick 双方都死判平局',
    to: '同一 tick 双方都死时先死者负',
  },
  {
    label: 'snapshot 返回防御性副本',
    from: '`snapshot()` 返回防御性副本',
    to: '`snapshot()` 直接暴露内部状态',
  },
  {
    label: '只有调试接缝冻结快照',
    from: '只有调试接缝 `getDuelState()` 再 `Object.freeze` 成只读快照',
    to: '调试接缝也暴露可写快照',
  },
  {
    label: '按物理 KeyboardEvent.code 映射',
    from: '按物理 `KeyboardEvent.code` 映射',
    to: '按 `KeyboardEvent.key` 字符映射',
  },
  {
    label: '13 个 code',
    from: '13 个 code',
    to: '12 个 code',
  },
  {
    label: '未映射键被忽略',
    from: '未映射键返回 `null` 并被忽略',
    to: '未映射键也会触发动作',
  },
  {
    label: '可编辑目标忽略全部双人键位',
    from: '可编辑目标（`input` / `textarea` / `select` / `contenteditable` / `role=textbox`）时忽略全部双人键位',
    to: '可编辑目标时也响应全部双人键位',
  },
  {
    label: '链接 / 按钮 / ARIA 控件不触发硬降',
    from: '链接、按钮与 ARIA 控件只保留 `Space` / `Enter` 原生激活、不触发硬降',
    to: '链接、按钮与 ARIA 控件也触发硬降',
  },
  {
    label: '其他映射键仍路由',
    from: '其他映射键仍路由',
    to: '其他映射键也不路由',
  },
  {
    label: '软降 keyup release 永不被吞',
    from: '软降 keyup release 永不被吞',
    to: '软降 keyup release 可被吞',
  },
  {
    label: 'getDuelState 返回深度冻结只读快照',
    from: '`getDuelState()` 在双人局激活时返回深度冻结的只读 `TetrisDuelSnapshot`',
    to: '`getDuelState()` 返回可写的 `TetrisDuelSnapshot`',
  },
  {
    label: '局外 getDuelState 返回 null',
    from: '未进入或销毁后返回 `null`',
    to: '未进入或销毁后抛出错误',
  },
  {
    label: '不改单人 getState 语义',
    from: '不改变单人 `getState()` 的语义',
    to: '同时改写单人 `getState()` 的语义',
  },
  {
    label: 'seed 固定双人开局种子',
    from: '`seed` 固定双人开局种子',
    to: '`seed` 不作用于双人局',
  },
  {
    label: 'p1Board / p2Board 固定双方棋盘',
    from: '`p1Board` / `p2Board`',
    to: '`board` 固定双方棋盘',
  },
  {
    label: 'p1Next / p2Next 固定双方下一块',
    from: '`p1Next` / `p2Next`',
    to: '`next` 固定双方下一块',
  },
  {
    label: 'ticks 固定步数',
    from: '`ticks` 固定步数',
    to: '`ticks` 对双人不生效',
  },
  {
    label: '不读写 tetris.run',
    from: '`tetris.run`',
    to: '`snake.run`',
  },
  {
    label: '不改 localStorage',
    from: '不改 localStorage',
    to: '会改写 localStorage',
  },
  {
    label: '不发起网络请求',
    from: '不发起 fetch / XHR / WebSocket',
    to: '可发起 fetch / XHR / WebSocket',
  },
  {
    label: '仅限桌面',
    from: '仅限桌面',
    to: '桌面与手机通用',
  },
  {
    label: '桌面支持键盘与手柄两种分座',
    from: '桌面支持键盘与手柄两种分座',
    to: '桌面只支持键盘分座',
  },
  {
    label: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    from: '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
    to: '手柄 0 = 玩家 2、手柄 1 = 玩家 1',
  },
  {
    label: '单手柄时玩家 2 仍可用键盘',
    from: '单手柄时玩家 2 仍可用键盘',
    to: '单手柄时玩家 2 不能使用键盘',
  },
  {
    label: '手机 / 窄屏不显示双人入口',
    from: '手机 / 窄屏不显示双人入口',
    to: '手机 / 窄屏显示双人入口',
  },
  {
    label: '不支持触屏、联机或观战',
    from: '不支持触屏、联机或观战',
    to: '支持触屏、联机或观战',
  },
  {
    label: '窄屏与粗指针隐藏入口',
    from: '在手机 / 窄屏（`max-width: 560px`）与粗指针设备隐藏',
    to: '在手机 / 窄屏（`max-width: 560px`）与粗指针设备显示',
  },
  {
    label: '320×640 无横向溢出',
    from: '320×640 无横向溢出',
    to: '320×640 可横向滚动',
  },
  {
    label: '退出双人恢复单人入口与触屏',
    from: '进入 / 退出双人后单人入口、难度选择器与触屏控制恢复可用',
    to: '进入 / 退出双人后单人入口、难度选择器与触屏控制保持禁用',
  },
  {
    label: '单人引擎与 getState 语义不变',
    from: '单人引擎与 `getState()` 的语义不变',
    to: '单人引擎与 `getState()` 语义被改写',
  },
  {
    label: '无新增 skip',
    from: '无新增 skip',
    to: '按需新增 skip',
  },
  {
    label: 'tetris duel view 测试组',
    from: '`tetris duel view`',
    to: '`snake duel view`',
  },
] as const;

function headingLevel(line: string): number {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? 0 : match[1].length;
}

interface SectionRange {
  readonly start: number;
  readonly end: number;
}

function sectionRange(
  lines: readonly string[],
  heading: string,
  from = 0,
  to = lines.length,
): SectionRange | null {
  const start = lines.findIndex(
    (line, index) => index >= from && index < to && line.trim() === heading,
  );
  if (start === -1) {
    return null;
  }
  const level = headingLevel(heading);
  if (level === 0) {
    return null;
  }
  let end = to;
  for (let index = start + 1; index < to; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate > 0 && candidate <= level) {
      end = index;
      break;
    }
  }
  return { start, end };
}

/** Body of one heading-delimited section, excluding the heading itself. */
function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/u);
  const range = sectionRange(lines, heading);
  if (range === null) {
    return null;
  }
  return lines.slice(range.start + 1, range.end).join('\n').trim();
}

function replaceSectionBody(
  text: string,
  heading: string,
  replace: (body: string) => string,
): string {
  const lines = text.split(/\r?\n/u);
  const range = sectionRange(lines, heading);
  if (range === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  const body = lines.slice(range.start + 1, range.end).join('\n');
  return [
    ...lines.slice(0, range.start + 1),
    ...replace(body).split('\n'),
    ...lines.slice(range.end),
  ].join('\n');
}

/** Tetris sub-subsection body inside the shared duel contract. */
function tetrisDuelBody(framework: string): string {
  const shared = sectionBody(framework, DUEL_HEADING) ?? '';
  return sectionBody(shared, TETRIS_DUEL_HEADING) ?? '';
}

const DIRECTION_COPY: Readonly<Record<string, string>> = {
  left: '向左移动',
  right: '向右移动',
};

function playerLabel(player: 'player1' | 'player2'): string {
  return player === 'player1' ? '玩家 1' : '玩家 2';
}

/** Expected table rows derived from the real Tetris duel key contract. */
function expectedDuelRows(): readonly (readonly [string, string])[] {
  return Object.entries(DUEL_KEY_BINDINGS).map(([code, action]) => {
    const key = `\`${code}\``;
    if (action.type === 'move') {
      return [key, `${playerLabel(action.player)} ${DIRECTION_COPY[action.direction]}`] as const;
    }
    if (action.type === 'rotate') {
      return [key, `${playerLabel(action.player)} 顺时针旋转`] as const;
    }
    if (action.type === 'soft-drop') {
      return [
        key,
        `${playerLabel(action.player)} 软降（按下开始 / 松开停止）`,
      ] as const;
    }
    if (action.type === 'hard-drop') {
      return [key, `${playerLabel(action.player)} 硬降`] as const;
    }
    if (action.type === 'pause-toggle') {
      return [key, '暂停 / 继续'] as const;
    }
    return [key, '重开'] as const;
  });
}

/** Rows of the key mapping table, restricted to two-cell backticked rows. */
function duelTableRows(body: string): readonly (readonly [string, string])[] {
  const rows: (readonly [string, string])[] = [];
  for (const line of body.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
      continue;
    }
    const cells = trimmed
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
    if (cells.length !== 2) {
      continue;
    }
    const [first, second] = cells;
    if (
      first === undefined ||
      second === undefined ||
      !/^`[A-Za-z0-9]+`$/u.test(first)
    ) {
      continue;
    }
    rows.push([first, second]);
  }
  return rows;
}

function mappingProblems(body: string): string[] {
  const problems: string[] = [];
  const expected = expectedDuelRows();
  const actual = duelTableRows(body);
  const expectedRows = new Set(expected.map((row) => row.join('|')));
  const actualRows = new Set(actual.map((row) => row.join('|')));

  if (actual.length !== expected.length) {
    problems.push(
      `docs/framework.md 俄罗斯方块映射表行数与 DUEL_KEY_BINDINGS 不一致：${actual.length} vs ${expected.length}`,
    );
  }
  for (const row of expected) {
    if (!actualRows.has(row.join('|'))) {
      problems.push(
        `docs/framework.md 俄罗斯方块映射表缺少与 DUEL_KEY_BINDINGS 一致的行：${row.join(' -> ')}`,
      );
    }
  }
  for (const row of actual) {
    if (!expectedRows.has(row.join('|'))) {
      problems.push(
        `docs/framework.md 俄罗斯方块映射表多出或改动了行：${row.join(' -> ')}`,
      );
    }
  }
  return problems;
}

function readmeDuelProblems(readme: string): string[] {
  const problems: string[] = [];
  const tetris = sectionBody(readme, README_TETRIS_HEADING);
  if (tetris === null) {
    problems.push('README.md 缺少「## 俄罗斯方块玩法」小节');
    return problems;
  }
  if (
    !tetris
      .split(/\r?\n/u)
      .some((line) => line.trim() === README_DUEL_HEADING)
  ) {
    problems.push('README.md「## 俄罗斯方块玩法」小节缺少「### 双人同屏」小节');
    return problems;
  }
  if ((sectionBody(tetris, README_DUEL_HEADING) ?? '').length === 0) {
    problems.push('README.md「### 双人同屏」小节正文为空');
  }
  return problems;
}

/** Collect every problem in docs/framework.md, shared by the mutation tests. */
function collectProblems(framework: string): string[] {
  const problems: string[] = [];

  const services = sectionBody(framework, SERVICES_HEADING);
  if (services === null || services.length === 0) {
    problems.push('docs/framework.md 缺少「## 9. 共享服务」小节');
  }

  if (!framework.includes(KEYBOARD_HEADING)) {
    problems.push(
      `docs/framework.md 缺少「${KEYBOARD_HEADING}」小节`,
    );
  }

  const shared = sectionBody(framework, DUEL_HEADING);
  if (shared === null) {
    problems.push('docs/framework.md 缺少「双人同屏共享约定」小节');
    return problems;
  }
  if (shared.length === 0) {
    problems.push('docs/framework.md「双人同屏共享约定」小节正文为空');
    return problems;
  }
  if (!shared.includes(SNAKE_DUEL_HEADING)) {
    problems.push(
      `docs/framework.md「双人同屏共享约定」小节缺少「${SNAKE_DUEL_HEADING}」子节`,
    );
  }
  if (!shared.includes(TETRIS_DUEL_HEADING)) {
    problems.push(
      `docs/framework.md「双人同屏共享约定」小节缺少「${TETRIS_DUEL_HEADING}」子节`,
    );
  }

  // 共享约定小节并列贪食蛇与俄罗斯方块；这里只校验俄罗斯方块子节内的事实，
  // 贪食蛇子节中相同的框架用词不能替代俄罗斯方块约定。
  const body = sectionBody(shared, TETRIS_DUEL_HEADING);
  if (body === null) {
    problems.push(
      `docs/framework.md「双人同屏共享约定」小节缺少「${TETRIS_DUEL_HEADING}」子节`,
    );
    return problems;
  }
  if (body.length === 0) {
    problems.push('docs/framework.md「俄罗斯方块」子节正文为空');
    return problems;
  }

  for (const fact of REQUIRED_FACTS) {
    if (!body.includes(fact)) {
      problems.push(`docs/framework.md「双人同屏共享约定」小节缺少必需内容：${fact}`);
    }
  }
  problems.push(...mappingProblems(body));

  if (!body.includes('[README.md](../README.md)')) {
    problems.push('docs/framework.md「双人同屏共享约定」小节缺少 README 链接');
  }
  if (!body.includes('「双人同屏」')) {
    problems.push('docs/framework.md「双人同屏共享约定」小节缺少「双人同屏」链接标签');
  }

  problems.push(...readmeDuelProblems(README));
  return problems;
}

describe('docs/framework.md 俄罗斯方块双人同屏共享约定守卫', () => {
  it('文档中的俄罗斯方块共享约定满足全部必需事实', () => {
    expect(collectProblems(FRAMEWORK)).toEqual([]);
    expect(sectionBody(FRAMEWORK, DUEL_HEADING)).not.toMatch(
      /桌面键盘限定|仅支持桌面键盘|仅支持两人共用一套键盘|共用一套键盘/u,
    );
  });

  it('keeps the documented keyboard table derived from DUEL_KEY_BINDINGS', () => {
    const body = tetrisDuelBody(FRAMEWORK);
    expect(body).not.toBe('');
    const expected = expectedDuelRows();
    expect(expected).toHaveLength(13);
    const actual = duelTableRows(body);
    expect(actual.map((row) => row.join('|')).sort()).toEqual(
      expected.map((row) => row.join('|')).sort(),
    );
    expect(actual[0]?.[0]).toBe('`ArrowLeft`');
  });

  it('pins the documented Tetris rules and constants to the real sources', () => {
    expect(DEFAULT_TETRIS_CONFIG.width).toBe(10);
    expect(DEFAULT_TETRIS_CONFIG.height).toBe(20);
    expect(DUEL_KEY_BINDINGS.KeyP).toEqual({ type: 'pause-toggle' });
    expect(DUEL_KEY_BINDINGS.Escape).toEqual({ type: 'pause-toggle' });
    expect(DUEL_KEY_BINDINGS.KeyR).toEqual({ type: 'restart' });
    expect(DUEL_KEY_BINDINGS.Space).toEqual({
      type: 'hard-drop',
      player: 'player1',
    });
    expect(DUEL_KEY_BINDINGS.Enter).toEqual({
      type: 'hard-drop',
      player: 'player2',
    });
    expect(DUEL_KEY_BINDINGS.ArrowDown).toEqual({
      type: 'soft-drop',
      player: 'player1',
      phase: 'press',
    });
    expect(DUEL_KEY_BINDINGS.KeyS).toEqual({
      type: 'soft-drop',
      player: 'player2',
      phase: 'press',
    });

    const duel = read('src/games/tetris/duel.ts');
    expect(duel).toContain('export const GARBAGE_ROWS_SENT');
    expect(duel).toContain('[0, 0, 1, 2, 4]');
    expect(duel).toContain('export const GARBAGE_CELL');
    expect(duel).toContain("this.winner = 'draw'");
  });

  it('keeps the documented debug seam arguments in tetris-view.ts', () => {
    const body = tetrisDuelBody(FRAMEWORK);
    const view = read('src/games/tetris/tetris-view.ts');

    expect(view).toContain('debugWindow().__playground = {');
    expect(view).toContain('getDuelState: readDuelSnapshot');
    expect(view).toContain('function debugEnabled(): boolean {');
    expect(view).toContain('import.meta.env.DEV');
    for (const param of [
      'seed',
      'p1Board',
      'p2Board',
      'p1Piece',
      'p2Piece',
      'p1Next',
      'p2Next',
      'ticks',
    ]) {
      expect(body, `documented debug parameter ${param}`).toContain(`\`${param}\``);
      expect(view, `debug parameter ${param} in view`).toContain(
        `get('${param}')`,
      );
    }
  });

  it('keeps the documented freeze, focus and release behaviour in the duel scene', () => {
    const scene = read('src/games/tetris/duel-scene.ts');
    const contract = read('src/games/tetris/duel-view-contract.ts');

    expect(scene).toContain('deepFreeze(this.duel.snapshot())');
    expect(scene).toContain('shouldIgnoreDuelKey');
    expect(scene).toContain('resolveDuelKeyAction');
    expect(scene).toContain('requestFixedTicks(ticks: number): void');
    expect(scene).toContain('resetRunState(): void');
    expect(scene).toContain('setPaused(');

    expect(contract).toContain('export const DUEL_KEY_BINDINGS');
    expect(contract).toContain('export function resolveDuelKeyAction');
    expect(contract).toContain('export function shouldIgnoreDuelKey');
    expect(contract).toContain("if (phase === 'release') {");
    expect(contract).toContain('shouldPreserveNativeActivation');
  });

  it('pins the documented storage keys to the shared storage modules', () => {
    const body = tetrisDuelBody(FRAMEWORK);
    expect(runSaveStorageKey('tetris')).toBe('tetris.run');
    expect(bestScoreStorageKey('tetris', 'easy')).toBe('tetris.best.easy');
    expect(DIFFICULTY_STORAGE_KEYS.tetris).toBe('tetris.difficulty');
    expect(REPORT_HISTORY_STORAGE_KEY).toBe('report.history');
    expect(ACHIEVEMENT_PROGRESS_STORAGE_KEY).toBe('achievement.progress');
    expect(DAILY_RECORD_STORAGE_KEY).toBe('daily.history');
    expect(GHOST_LEDGER_STORAGE_KEY).toBe('ghost.history');

    for (const key of [
      '`tetris.run`',
      '`tetris.best.*`',
      '`tetris.difficulty`',
      '`report.history`',
      '`achievement.progress`',
      '`daily.history`',
      '`ghost.history`',
    ]) {
      expect(body, `storage key ${key}`).toContain(key);
    }
  });

  it('wires the documented Tetris duel unit and three-engine e2e coverage', () => {
    const body = tetrisDuelBody(FRAMEWORK);

    for (const file of DUEL_UNIT_FILES) {
      const base = file.includes('/') ? file : `src/games/tetris/${file}`;
      expect(body, `unit file ${file}`).toContain(`\`${file}\``);
      expect(read(base).length, `unit file exists: ${base}`).toBeGreaterThan(0);
    }
    expect(read('src/games/tetris/tetris-view.test.ts')).toContain(
      "describe('tetris duel view', () => {",
    );

    const shared = read('tests/e2e/tetris-duel-cases.ts');
    expect(shared).toContain('export function defineTetrisDuelDesktopCases()');
    expect(shared).toContain('export function defineTetrisDuelMobileCases()');
    expect(shared).not.toContain('.skip(');

    for (const spec of E2E_SPECS) {
      const source = read(spec.path);
      expect(body, `e2e spec ${spec.path}`).toContain(`\`${spec.path}\``);
      expect(source).toContain("from './tetris-duel-cases'");
      expect(source).toContain(`${spec.define}()`);
      expect(source).not.toContain('.skip(');
    }
  });

  it('links the README Tetris duel subsection', () => {
    expect(readmeDuelProblems(README)).toEqual([]);
    const snake = sectionBody(README, README_SNAKE_HEADING) ?? '';
    expect(snake).toContain(`\n${README_DUEL_HEADING}\n`);
    expect(
      (sectionBody(sectionBody(README, README_TETRIS_HEADING) ?? '', README_DUEL_HEADING) ?? '')
        .length,
    ).toBeGreaterThan(0);
  });

  it('fails when the shared subsection heading is removed', () => {
    const mutated = FRAMEWORK.replace(
      DUEL_HEADING,
      '### 双人同屏共享约定（已移除）',
    );
    expect(mutated).not.toBe(FRAMEWORK);
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('docs/framework.md 缺少「双人同屏共享约定」小节'),
      ]),
    );
  });

  it('fails when the shared section is emptied', () => {
    const emptied = replaceSectionBody(FRAMEWORK, DUEL_HEADING, () => '');
    expect(emptied).not.toBe(FRAMEWORK);
    expect(collectProblems(emptied)).toEqual(
      expect.arrayContaining([expect.stringContaining('小节正文为空')]),
    );
  });

  it('fails when any single required contract fact is deleted', () => {
    for (const fact of REQUIRED_FACTS) {
      const mutated = replaceSectionBody(
        FRAMEWORK,
        TETRIS_DUEL_HEADING,
        (body) => body.split(fact).join(''),
      );
      expect(mutated, `删除「${fact}」后文档没有变化`).not.toBe(FRAMEWORK);
      expect(
        collectProblems(mutated),
        `删除必需契约事实「${fact}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `docs/framework.md「双人同屏共享约定」小节缺少必需内容：${fact}`,
          ),
        ]),
      );
    }
  });

  it('fails when any core contract fact is weakened instead of stated', () => {
    for (const { label, from, to } of WEAKENED_FACTS) {
      const mutated = replaceSectionBody(
        FRAMEWORK,
        TETRIS_DUEL_HEADING,
        (body) => body.split(from).join(to),
      );
      expect(mutated, `弱化「${label}」后文档没有变化`).not.toBe(FRAMEWORK);
      expect(
        collectProblems(mutated),
        `弱化「${label}」（${from} -> ${to}）后守卫没有失败`,
      ).not.toEqual([]);
    }
  });

  it('fails when a Tetris mapping row drifts from DUEL_KEY_BINDINGS', () => {
    const edited = replaceSectionBody(
      FRAMEWORK,
      TETRIS_DUEL_HEADING,
      (body) =>
        body.replace(
          '| `KeyW` | 玩家 2 顺时针旋转 |',
          '| `KeyW` | 玩家 1 顺时针旋转 |',
        ),
    );
    expect(edited).not.toBe(FRAMEWORK);
    expect(collectProblems(edited)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('俄罗斯方块映射表缺少与 DUEL_KEY_BINDINGS 一致的行'),
        expect.stringContaining('俄罗斯方块映射表多出或改动了行'),
      ]),
    );

    const removed = replaceSectionBody(
      FRAMEWORK,
      TETRIS_DUEL_HEADING,
      (body) => body.replace('| `KeyR` | 重开 |\n', ''),
    );
    expect(removed).not.toBe(FRAMEWORK);
    expect(collectProblems(removed)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('俄罗斯方块映射表行数与 DUEL_KEY_BINDINGS 不一致'),
      ]),
    );
  });

  it('cannot be satisfied by facts in the Snake subsection or outside the shared section', () => {
    const shared = sectionBody(FRAMEWORK, DUEL_HEADING) ?? '';
    const snakeBody = sectionBody(shared, SNAKE_DUEL_HEADING);
    expect(snakeBody).not.toBeNull();
    const replaced = replaceSectionBody(
      FRAMEWORK,
      TETRIS_DUEL_HEADING,
      () => snakeBody ?? '',
    );
    expect(replaced).not.toBe(FRAMEWORK);
    expect(collectProblems(replaced)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md「双人同屏共享约定」小节缺少必需内容',
        ),
      ]),
    );

    const emptied = replaceSectionBody(FRAMEWORK, DUEL_HEADING, () => '');
    const outside = `${emptied}\n\n## 附录\n\n${REQUIRED_FACTS.join('\n')}\n`;
    expect(outside).not.toBe(FRAMEWORK);
    expect(collectProblems(outside)).not.toEqual([]);
  });
});
