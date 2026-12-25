import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bestScoreStorageKey, LEGACY_BEST_SCORE_KEYS } from '../../src/share/best-scores';
import { DIFFICULTY_STORAGE_KEYS } from '../../src/share/difficulty';
import { REPORT_HISTORY_STORAGE_KEY } from '../../src/share/report-history';
import { ACHIEVEMENT_PROGRESS_STORAGE_KEY } from '../../src/share/achievements';
import { DAILY_RECORD_STORAGE_KEY } from '../../src/share/daily-record';
import { GHOST_LEDGER_STORAGE_KEY } from '../../src/share/ghost-ledger';
import { runSaveStorageKey } from '../../src/share/run-save';
import { DUEL_KEY_BINDINGS } from '../../src/games/snake/duel-view-contract';

/**
 * Structural guard for the two-player duel shared contract in
 * `docs/framework.md` section 9.
 *
 * The guard parses the level-3 subsection instead of snapshotting the whole
 * document. It pins the rule boundary, the keyboard table against the real
 * `DUEL_KEY_BINDINGS`, the read-only debug seam, the storage boundary, the
 * desktop-only platform limit, the unit/e2e coverage map and the links back to
 * README and `docs/snake-design.md`. The mutation cases at the bottom run the
 * same checker against deliberately edited copies, proving that deleting or
 * weakening any required fact, updating the mapping table away from the source
 * or emptying the subsection fails. Facts placed outside the subsection can
 * never satisfy it.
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
const README_SNAKE_HEADING = '## 贪食蛇玩法';
const README_DUEL_HEADING = '### 双人同屏';

const E2E_SPECS = [
  {
    path: 'tests/e2e/snake.spec.ts',
    define: 'defineSnakeDuelDesktopCases',
  },
  {
    path: 'tests/e2e/snake.mobile.spec.ts',
    define: 'defineSnakeDuelMobileCases',
  },
  {
    path: 'tests/e2e/snake.mobile.webkit.spec.ts',
    define: 'defineSnakeDuelMobileCases',
  },
] as const;

const DUEL_UNIT_FILES = [
  'src/games/snake/duel.test.ts',
  'duel-view-contract.test.ts',
  'duel-view-copy.test.ts',
  'duel-view-css.test.ts',
  'duel-scene.test.ts',
  'snake-view.test.ts',
] as const;

/** Every individual fact whose deletion must fail the guard. */
const REQUIRED_FACTS = [
  '`src/games/snake/duel.ts`',
  '纯规则引擎',
  '只依赖 `engine.ts` 的方向、默认配置与 RNG',
  '不依赖渲染、存储或网络',
  '只接收纯数据选项并返回可序列化的 `SnakeDuelSnapshot`',
  '`snapshot()` 返回防御性副本',
  '视图渲染路径 `renderDuel()`',
  '`duel-scene.ts` 的绘制 / `snapshot()` 直接使用 `duel.snapshot()` 返回的未冻结防御性副本',
  '只有调试接缝 `readDuelSnapshot()` 再调用 `freezeDuelSnapshot()`',
  '逐层 `Object.freeze` 成只读快照',
  '`duel-scene.ts` 负责 Canvas 2D 绘制与键位路由',
  '`update()` 推进 tick（含 `requestFixedTicks()` 固定 tick 接缝）',
  '暂停状态（`paused` / `setPaused()` / P 与 Escape 切换）',
  '重开时 `resetRunState()` 重置瞬态并暴露只读 `snapshot()`',
  '`src/games/snake/duel-view-contract.ts`',
  '`DUEL_KEY_BINDINGS`',
  '`resolveDuelKeyAction()`',
  '按物理 `KeyboardEvent.code` 映射',
  '不受 Caps Lock 或键盘布局影响',
  '未映射键返回 `null` 并被忽略',
  '焦点位于输入框等可编辑目标时忽略双人键位',
  '反向转向由 `SnakeDuel.turn()` 拒绝',
  '`WeakSet<KeyboardEvent>` 去重',
  '`window.__playground`',
  '`?debug=1`',
  '只读的 `getDuelState()`',
  '双人局激活时返回冻结的 `SnakeDuelSnapshot`',
  '未进入或销毁后返回 `null`',
  '不改变单人 `getState()` 的语义',
  '`?seed=n` 固定双人开局种子',
  '重开另取新种子',
  '`?food=` 与 `?ticks=` 是单人接缝，不作用于双人局',
  '不读写单人续玩 `snake.run`',
  '分档最高分 `snake.best.*` 与旧键 `snake.highscore`',
  '难度偏好 `snake.difficulty`',
  '战绩 `report.history`',
  '成就 `achievement.progress`',
  '每日 `daily.history`',
  '挑战 `ghost.history`',
  '都不改 localStorage',
  '不发起 fetch / XHR / WebSocket',
  '仅限桌面',
  '桌面支持键盘与手柄两种分座',
  '手柄 0 = 玩家 1、手柄 1 = 玩家 2',
  '单手柄时玩家 2 仍可用键盘',
  '手机 / 窄屏不显示双人入口',
  '不支持触屏、联机或观战',
  '入口 `snake-duel-start` 在桌面显示',
  '在手机 / 窄屏（`max-width: 560px`）与粗指针设备隐藏',
  '320×640 无横向溢出',
  '`src/games/snake/duel.test.ts`',
  '`duel-view-contract.test.ts`',
  '`duel-view-copy.test.ts`',
  '`duel-view-css.test.ts`',
  '`duel-scene.test.ts`',
  '`snake-view.test.ts`',
  '`snake duel view`',
  '`tests/e2e/snake-duel-cases.ts`',
  '`defineSnakeDuelDesktopCases()`',
  '`defineSnakeDuelMobileCases()`',
  '桌面 Chromium',
  'Chromium 手机',
  'WebKit 手机',
  '三端接线',
  '无新增 skip',
  '`tests/unit/framework-snake-duel-docs.test.ts`',
  '[README.md](../README.md)',
  '[docs/snake-design.md](./snake-design.md)',
  '「双人同屏」',
] as const;

/** Required facts whose weakening must fail the guard. */
const WEAKENED_FACTS = [
  {
    label: '规则纯度',
    from: '不依赖渲染、存储或网络',
    to: '只依赖渲染与存储',
  },
  {
    label: '防御性快照',
    from: '`snapshot()` 返回防御性副本',
    to: '`snapshot()` 直接返回实时蛇身引用',
  },
  {
    label: '仅调试接缝冻结快照',
    from: '只有调试接缝 `readDuelSnapshot()` 再调用 `freezeDuelSnapshot()`',
    to: '视图与调试接缝再用 `freezeDuelSnapshot()`',
  },
  {
    label: '渲染路径使用未冻结副本',
    from: '直接使用 `duel.snapshot()` 返回的未冻结防御性副本',
    to: '直接使用 `duel.snapshot()` 返回的冻结只读快照',
  },
  {
    label: 'duel-scene 职责不缩减',
    from: '`duel-scene.ts` 负责 Canvas 2D 绘制与键位路由',
    to: '`duel-scene.ts` 只负责 Canvas 2D 绘制与键位路由',
  },
  {
    label: 'tick 推进职责',
    from: '`update()` 推进 tick（含 `requestFixedTicks()` 固定 tick 接缝）',
    to: '`update()` 只绘制画面',
  },
  {
    label: '暂停状态职责',
    from: '暂停状态（`paused` / `setPaused()` / P 与 Escape 切换）',
    to: '不负责暂停状态',
  },
  {
    label: '重开瞬态与只读快照',
    from: '重开时 `resetRunState()` 重置瞬态并暴露只读 `snapshot()`',
    to: '重开时不重置瞬态也不暴露只读快照',
  },
  {
    label: '只读调试快照',
    from: '只读的 `getDuelState()`',
    to: '可写的 `getDuelState()`',
  },
  {
    label: '调试种子',
    from: '`?seed=n` 固定双人开局种子',
    to: '`?seed=n` 不影响双人开局',
  },
  {
    label: '单人调试接缝隔离',
    from: '`?food=` 与 `?ticks=` 是单人接缝，不作用于双人局',
    to: '`?food=` 与 `?ticks=` 也作用于双人局',
  },
  {
    label: '存储隔离',
    from: '不读写单人续玩 `snake.run`',
    to: '会读写单人续玩 `snake.run`',
  },
  {
    label: '零网络',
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
    label: '手机入口隐藏',
    from: '与粗指针设备隐藏',
    to: '与粗指针设备显示',
  },
  {
    label: '可编辑焦点忽略',
    from: '可编辑目标时忽略双人键位',
    to: '可编辑目标时也响应双人键位',
  },
  {
    label: '反向转向拒绝',
    from: '反向转向由 `SnakeDuel.turn()` 拒绝',
    to: '反向转向由视图接受',
  },
  {
    label: 'e2e 无新增 skip',
    from: '无新增 skip',
    to: '按需新增 skip',
  },
] as const;

const DIRECTION_TEXT: Readonly<Record<string, string>> = {
  up: '向上转向',
  down: '向下转向',
  left: '向左转向',
  right: '向右转向',
};

function headingLevel(line: string): number {
  return /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;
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

/** Snake sub-subsection body inside the shared duel contract. */
function snakeDuelBody(framework: string): string {
  const shared = sectionBody(framework, DUEL_HEADING) ?? '';
  return sectionBody(shared, SNAKE_DUEL_HEADING) ?? '';
}

/** Expected mapping rows derived from the real `DUEL_KEY_BINDINGS`. */
function expectedDuelRows(): string[][] {
  return Object.entries(DUEL_KEY_BINDINGS).map(([code, action]) => {
    const key = `\`${code}\``;
    if (action.type === 'turn') {
      const player = action.player === 'player1' ? '1' : '2';
      return [key, `玩家 ${player} ${DIRECTION_TEXT[action.direction] ?? ''}`];
    }
    if (action.type === 'pause-toggle') {
      return [key, '暂停 / 继续'];
    }
    return [key, '重开'];
  });
}

/** Extract the documented `KeyboardEvent.code` -> action table rows. */
function duelTableRows(body: string): string[][] {
  const rows: string[][] = [];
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
    const [code, action] = cells;
    if (
      code === undefined ||
      action === undefined ||
      !/^`[A-Za-z0-9]+`$/u.test(code)
    ) {
      continue;
    }
    rows.push([code, action]);
  }
  return rows;
}

function normalizedRows(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) => row.join(' | '))
    .sort()
    .join('\n');
}

function mappingProblems(body: string): string[] {
  const problems: string[] = [];
  const expected = expectedDuelRows();
  const actual = duelTableRows(body);
  if (actual.length !== expected.length) {
    problems.push(
      `docs/framework.md「双人同屏共享约定」小节映射表行数与 DUEL_KEY_BINDINGS 不一致：期望 ${expected.length}，实际 ${actual.length}`,
    );
  }
  for (const row of expected) {
    if (!actual.some((candidate) => candidate.join(' | ') === row.join(' | '))) {
      problems.push(
        `docs/framework.md「双人同屏共享约定」小节映射表缺少与 DUEL_KEY_BINDINGS 一致的行：${row.join(' | ')}`,
      );
    }
  }
  for (const row of actual) {
    if (!expected.some((candidate) => candidate.join(' | ') === row.join(' | '))) {
      problems.push(
        `docs/framework.md「双人同屏共享约定」小节映射表多出或改动了行：${row.join(' | ')}`,
      );
    }
  }
  return problems;
}

/** Collect structural problems in the section 9 duel shared contract. */
function collectProblems(framework: string): string[] {
  const problems: string[] = [];
  const services = sectionBody(framework, SERVICES_HEADING);
  if (services === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else {
    if (!services.includes(DUEL_HEADING)) {
      problems.push('docs/framework.md 第 9 节缺少「双人同屏共享约定」小节');
    }
    if (!services.includes(KEYBOARD_HEADING)) {
      problems.push('docs/framework.md 第 9 节缺少「键盘与读屏契约」小节');
    }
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

  // 共享约定小节并列贪食蛇与俄罗斯方块两段；贪食蛇的键位表与事实只在
  // 「#### 贪食蛇」子节内校验，俄罗斯方块的事实不能替代它们。
  const body = sectionBody(shared, SNAKE_DUEL_HEADING);
  if (body === null) {
    problems.push(
      `docs/framework.md「双人同屏共享约定」小节缺少「${SNAKE_DUEL_HEADING}」子节`,
    );
    return problems;
  }
  if (body.length === 0) {
    problems.push('docs/framework.md「双人同屏共享约定」小节正文为空');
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
  if (!body.includes('[docs/snake-design.md](./snake-design.md)')) {
    problems.push('docs/framework.md「双人同屏共享约定」小节缺少 docs/snake-design.md 链接');
  }
  if (!body.includes('「双人同屏」')) {
    problems.push('docs/framework.md「双人同屏共享约定」小节缺少「双人同屏」链接标签');
  }
  return problems;
}

/** Collect structural problems in README's nested two-player duel section. */
function readmeDuelProblems(readme: string): string[] {
  const problems: string[] = [];
  const snake = sectionBody(readme, README_SNAKE_HEADING);
  if (snake === null) {
    problems.push('README.md 缺少「## 贪食蛇玩法」小节');
    return problems;
  }
  if (
    !snake
      .split(/\r?\n/u)
      .some((line) => line.trim() === README_DUEL_HEADING)
  ) {
    problems.push('README.md「## 贪食蛇玩法」小节缺少「### 双人同屏」小节');
    return problems;
  }
  if ((sectionBody(snake, README_DUEL_HEADING) ?? '').length === 0) {
    problems.push('README.md「### 双人同屏」小节正文为空');
  }
  return problems;
}

describe('framework snake duel docs guard', () => {
  it('documents the complete shared duel contract in section 9', () => {
    expect(collectProblems(FRAMEWORK)).toEqual([]);
    expect(sectionBody(FRAMEWORK, DUEL_HEADING)).not.toMatch(
      /桌面键盘限定|仅支持桌面键盘|仅支持两人共用一套键盘|共用一套键盘/u,
    );
  });

  it('keeps the documented keyboard table derived from DUEL_KEY_BINDINGS', () => {
    const body = snakeDuelBody(FRAMEWORK);
    expect(body).not.toBe('');
    expect(expectedDuelRows()).toHaveLength(11);
    expect(expectedDuelRows().map((row) => row[0])).toEqual([
      '`ArrowUp`',
      '`ArrowDown`',
      '`ArrowLeft`',
      '`ArrowRight`',
      '`KeyW`',
      '`KeyA`',
      '`KeyS`',
      '`KeyD`',
      '`KeyP`',
      '`Escape`',
      '`KeyR`',
    ]);
    expect(normalizedRows(duelTableRows(body ?? ''))).toBe(
      normalizedRows(expectedDuelRows()),
    );
  });

  it('matches the documented storage keys to their source modules', () => {
    const body = snakeDuelBody(FRAMEWORK);
    expect(runSaveStorageKey('snake')).toBe('snake.run');
    expect(bestScoreStorageKey('snake', 'easy')).toBe('snake.best.easy');
    expect(LEGACY_BEST_SCORE_KEYS.snake).toBe('snake.highscore');
    expect(DIFFICULTY_STORAGE_KEYS.snake).toBe('snake.difficulty');
    expect(REPORT_HISTORY_STORAGE_KEY).toBe('report.history');
    expect(ACHIEVEMENT_PROGRESS_STORAGE_KEY).toBe('achievement.progress');
    expect(DAILY_RECORD_STORAGE_KEY).toBe('daily.history');
    expect(GHOST_LEDGER_STORAGE_KEY).toBe('ghost.history');
    for (const key of [
      'snake.run',
      'snake.best.*',
      'snake.highscore',
      'snake.difficulty',
      'report.history',
      'achievement.progress',
      'daily.history',
      'ghost.history',
    ]) {
      expect(body, `storage key ${key}`).toContain(`\`${key}\``);
    }
  });

  it('keeps the documented debug seam and source files aligned', () => {
    const body = snakeDuelBody(FRAMEWORK);
    const snakeView = read('src/games/snake/snake-view.ts');
    expect(snakeView).toContain('window.__playground = {');
    expect(snakeView).toContain('getDuelState: readDuelSnapshot');
    expect(snakeView).toContain("debugParams().get('seed')");
    expect(snakeView).toContain("debugParams().get('food')");
    expect(snakeView).toContain("debugParams().get('ticks')");
    expect(snakeView).toContain(
      'return snapshot === null ? null : freezeDuelSnapshot(snapshot);',
    );
    for (const phrase of ['`?debug=1`', '`?seed=n`', '`?food=`', '`?ticks=`']) {
      expect(body, `debug parameter ${phrase}`).toContain(phrase);
    }
    for (const file of DUEL_UNIT_FILES) {
      const inUnitDir = file.startsWith('src/') ? file : `src/games/snake/${file}`;
      expect(read(inUnitDir).length, `source file ${inUnitDir}`).toBeGreaterThan(0);
      expect(body, `unit coverage file ${file}`).toContain(`\`${file}\``);
    }
    expect(read('src/games/snake/snake-view.test.ts')).toContain(
      "describe('snake duel view', () => {",
    );
  });

  it('documents only the debug seam freezing snapshots and the full duel-scene role', () => {
    const snakeView = read('src/games/snake/snake-view.ts');
    const readDuelAt = snakeView.indexOf('function readDuelSnapshot');
    const renderDuelAt = snakeView.indexOf('function renderDuel');
    const togglePauseAt = snakeView.indexOf('function toggleDuelPause');
    expect(readDuelAt).toBeGreaterThanOrEqual(0);
    expect(renderDuelAt).toBeGreaterThan(readDuelAt);
    expect(togglePauseAt).toBeGreaterThan(renderDuelAt);
    expect(snakeView.slice(readDuelAt, renderDuelAt)).toContain(
      'freezeDuelSnapshot(snapshot)',
    );
    expect(snakeView.slice(renderDuelAt, togglePauseAt)).toContain(
      'const state = duel.snapshot();',
    );
    expect(snakeView.slice(renderDuelAt, togglePauseAt)).not.toContain(
      'freezeDuelSnapshot',
    );

    const duelScene = read('src/games/snake/duel-scene.ts');
    expect(duelScene).toContain('get paused(): boolean');
    expect(duelScene).toContain('setPaused(paused: boolean): void');
    expect(duelScene).toContain('resetRunState(): void');
    expect(duelScene).toContain('requestFixedTicks(ticks: number): void');
    expect(duelScene).toContain('snapshot(): SnakeDuelSnapshot | null');
    const snapshotAt = duelScene.indexOf('snapshot(): SnakeDuelSnapshot | null {');
    expect(snapshotAt).toBeGreaterThanOrEqual(0);
    const snapshotEnd = duelScene.indexOf('\n  }', snapshotAt);
    expect(snapshotEnd).toBeGreaterThan(snapshotAt);
    const snapshotBody = duelScene.slice(snapshotAt, snapshotEnd);
    expect(snapshotBody).toContain('return this.duel.snapshot();');
    expect(snapshotBody).not.toMatch(/Object\.freeze|freezeDuelSnapshot/u);
    expect(duelScene).toContain('update(time: number, delta: number): void');
    expect(duelScene).not.toContain('freezeDuelSnapshot');
  });

  it('wires the shared duel e2e module on three entries with no new skip', () => {
    const body = snakeDuelBody(FRAMEWORK);
    expect(body).toContain('`tests/e2e/snake-duel-cases.ts`');
    for (const { path, define } of E2E_SPECS) {
      const source = read(path);
      expect(source, `${path} imports the shared cases`).toContain(
        "from './snake-duel-cases'",
      );
      expect(source, `${path} wires ${define}()`).toContain(`${define}();`);
      expect(source, `${path} has no skip`).not.toMatch(/\.skip\s*\(/u);
      expect(body, `documented entry ${path}`).toContain(path);
    }
    const shared = read('tests/e2e/snake-duel-cases.ts');
    expect(shared).toContain('export function defineSnakeDuelDesktopCases(): void {');
    expect(shared).toContain('export function defineSnakeDuelMobileCases(): void {');
    expect(shared).not.toMatch(/\.skip\s*\(/u);
  });

  it('links README and snake-design.md sections that actually exist', () => {
    const body = snakeDuelBody(FRAMEWORK);
    expect(body).toContain('[README.md](../README.md)');
    expect(body).toContain('[docs/snake-design.md](./snake-design.md)');
    expect(body).toContain('「双人同屏」');
    expect(readmeDuelProblems(README)).toEqual([]);
    expect(sectionBody(README, README_SNAKE_HEADING)).toContain(
      `\n${README_DUEL_HEADING}\n`,
    );
    expect(read('docs/snake-design.md')).toContain('\n## 双人同屏\n');
  });

  it('fails when README loses the two-player section under the snake section', () => {
    const withoutHeading = README.replace(
      `\n${README_DUEL_HEADING}\n`,
      '\n### 双人同屏（已移除）\n',
    );
    expect(withoutHeading).not.toBe(README);
    expect(readmeDuelProblems(withoutHeading)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('缺少「### 双人同屏」小节'),
      ]),
    );

    const movedOutside = `${withoutHeading}\n\n## 附录\n\n${README_DUEL_HEADING}\n\n只保留在贪食蛇玩法之外。\n`;
    expect(movedOutside).not.toBe(README);
    expect(readmeDuelProblems(movedOutside)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('缺少「### 双人同屏」小节'),
      ]),
    );
  });

  it('fails when the subsection heading is removed', () => {
    const mutated = FRAMEWORK.replace(
      DUEL_HEADING,
      '### 双人同屏共享约定（已移除）',
    );
    expect(mutated).not.toBe(FRAMEWORK);
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('缺少「双人同屏共享约定」小节'),
      ]),
    );
  });

  it('fails when any single required contract fact is deleted', () => {
    for (const fact of REQUIRED_FACTS) {
      const mutated = replaceSectionBody(
        FRAMEWORK,
        SNAKE_DUEL_HEADING,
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
        SNAKE_DUEL_HEADING,
        (body) => body.split(from).join(to),
      );
      expect(mutated, `弱化「${label}」后文档没有变化`).not.toBe(FRAMEWORK);
      expect(
        collectProblems(mutated),
        `弱化「${label}」（${from} -> ${to}）后守卫没有失败`,
      ).not.toEqual([]);
    }
  });

  it('fails when a mapping row drifts from DUEL_KEY_BINDINGS', () => {
    const edited = replaceSectionBody(FRAMEWORK, SNAKE_DUEL_HEADING, (body) =>
      body.replace(
        '| `KeyW` | 玩家 2 向上转向 |',
        '| `KeyW` | 玩家 1 向上转向 |',
      ),
    );
    expect(edited).not.toBe(FRAMEWORK);
    expect(collectProblems(edited)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('映射表缺少与 DUEL_KEY_BINDINGS 一致的行'),
        expect.stringContaining('映射表多出或改动了行'),
      ]),
    );

    const removed = replaceSectionBody(FRAMEWORK, SNAKE_DUEL_HEADING, (body) =>
      body.replace('| `KeyR` | 重开 |\n', ''),
    );
    expect(removed).not.toBe(FRAMEWORK);
    expect(collectProblems(removed)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('映射表行数与 DUEL_KEY_BINDINGS 不一致'),
      ]),
    );
  });

  it('cannot be satisfied by facts placed outside the subsection', () => {
    const emptied = replaceSectionBody(FRAMEWORK, DUEL_HEADING, () => '');
    expect(emptied).not.toBe(FRAMEWORK);
    expect(collectProblems(emptied)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('小节正文为空'),
      ]),
    );

    const outside = `${emptied}\n\n## 附录\n\n${REQUIRED_FACTS.join('\n')}\n`;
    expect(outside).not.toBe(FRAMEWORK);
    expect(collectProblems(outside)).not.toEqual([]);
  });

  it('cannot be satisfied by the Tetris subsection alone', () => {
    const shared = sectionBody(FRAMEWORK, DUEL_HEADING) ?? '';
    const tetrisBody = sectionBody(shared, TETRIS_DUEL_HEADING);
    expect(tetrisBody).not.toBeNull();
    const replaced = replaceSectionBody(
      FRAMEWORK,
      SNAKE_DUEL_HEADING,
      () => tetrisBody ?? '',
    );
    expect(replaced).not.toBe(FRAMEWORK);
    expect(collectProblems(replaced)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md「双人同屏共享约定」小节缺少必需内容',
        ),
      ]),
    );
  });
});
