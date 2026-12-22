import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { games } from '../../src/games/registry';
import {
  ANNOUNCER_ARIA_LIVE,
  ANNOUNCER_EVENTS,
  ANNOUNCER_GAME_MESSAGES,
  ANNOUNCER_MESSAGES,
  ANNOUNCER_SELECTOR,
  KEYBOARD_CONTROLS,
  KEYBOARD_GAME_IDS,
  type KeyboardGameId,
} from '../../src/share/keyboard-controls';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

const SERVICES_HEADING = '## 9. 共享服务';
const DIFFICULTY_HEADING =
  '### 共享难度契约（`src/share/difficulty.ts` 与各游戏 `difficulty.ts`）';
const BEST_SCORE_HEADING = '### 分档最高分（`src/share/best-scores.ts`）';
const KEYBOARD_HEADING =
  '### 键盘与读屏契约（`src/share/keyboard-controls.ts` 与六款游戏视图）';
const BROWSER_COVERAGE_HEADING = '### 12.1 浏览器覆盖与真实 iOS 限制';

const KEYBOARD_GAME_HEADINGS: Readonly<Record<KeyboardGameId, string>> = {
  snake: '#### 贪食蛇（`snake`）',
  tetris: '#### 俄罗斯方块（`tetris`）',
  '2048': '#### 2048（`2048`）',
  breakout: '#### 打砖块（`breakout`）',
  minesweeper: '#### 扫雷（`minesweeper`）',
  'zhen-sha': '#### 镇煞（`zhen-sha`）',
};

/** Stable contract facts inside the section 9 keyboard and screen-reader subsection. */
const KEYBOARD_CONTRACT_FACTS = [
  '`src/share/keyboard-controls.ts`',
  '`KEYBOARD_GAME_IDS`',
  '`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`',
  '`blank` 故意除外',
  '`KEYBOARD_CONTROLS`',
  '`KeyboardEvent.code`',
  '`KeyboardControl`',
  '`press` / `release` / `tap`',
  '`press` 表示按住动作开始',
  '`release` 表示松开结束',
  '`tap` 是 keydown 时触发的一次性动作',
  '`keyboardControlsFor(gameId)`',
  '`keyboardControlsForCode(gameId, code)`',
  '`keyboardControlFor(gameId, code, phase?)`',
  '`keyboardActionForCode`',
  '六款游戏视图都已接入共享键盘监听',
  '触屏与指针手势保持原样',
  '不改变引擎规则或现有行为',
  '`a[href]`',
  '`button`',
  '`input`',
  '`select`',
  '`textarea`',
  '`[role~="button" i]`',
  '`INTERACTIVE_ROLES`',
  '`[contenteditable="true" i]`',
  '`INTERACTIVE_FOCUS_SELECTOR`',
  '`NATIVE_ACTIVATION_CODES`',
  '焦点位于这些交互控件',
  '保留原生激活、不触发游戏快捷键',
  '其他键（方向键、`KeyR`、`KeyP`、`KeyF`、`Escape` 等）仍按游戏键位处理',
  '`isInteractiveFocusTarget(descriptor)`',
  '`shouldPreserveNativeActivation(target, code)`',
  '`ANNOUNCER_SELECTOR`',
  '`ANNOUNCER_ARIA_LIVE`',
  '`[data-testid="announcer"]`',
  '`aria-live="polite"`',
  '不新增网络请求与存储键',
  '`ANNOUNCER_EVENTS`',
  '`ANNOUNCER_MESSAGES`',
  '`ANNOUNCER_GAME_MESSAGES`',
  '`announcerMessageFor(gameId, event)`',
  '与指针 / 触屏手势的对应关系',
  '按下格挡并开始蓄势',
  '松开时蓄势后棍击，短按只格挡',
  '220 毫秒',
  '0.5 秒',
  '六款完整游戏的仅键盘闭环',
  '桌面、Pixel 7 与 mobile-webkit 三端接线验证',
  '`tests/e2e/classic-keyboard-cases.ts`',
  '`tests/e2e/minesweeper-keyboard-cases.ts`',
  '`tests/e2e/zhen-sha-keyboard-cases.ts`',
  '`defineClassicKeyboardCases(gameId)`',
  '`defineMinesweeperKeyboardCases()`',
  '`defineZhenShaKeyboardCases()`',
  '三端入口只接线不复制断言，均不新增 skip',
] as const;
const KEYBOARD_E2E_COVERAGE_FACTS = [
  '`tests/e2e/classic-keyboard-cases.ts`',
  '`tests/e2e/minesweeper-keyboard-cases.ts`',
  '`tests/e2e/zhen-sha-keyboard-cases.ts`',
  '`defineClassicKeyboardCases(gameId)`',
  '`defineMinesweeperKeyboardCases()`',
  '`defineZhenShaKeyboardCases()`',
  '`tests/e2e/minesweeper.spec.ts`',
  '`minesweeper.mobile.spec.ts`',
  '`tests/e2e/minesweeper.mobile.webkit.spec.ts`',
  '`tests/e2e/zhen-sha.spec.ts`',
  '`zhen-sha.mobile.spec.ts`',
  '`tests/e2e/zhen-sha.mobile.webkit.spec.ts`',
  '六款完整游戏的仅键盘闭环在三端均不新增 skip',
] as const;
const README_SHARED_DIFFICULTY_LINK =
  '[docs/framework.md](docs/framework.md) 的「共享难度契约」小节';
const README_BEST_SCORE_LINK =
  '[docs/framework.md](docs/framework.md) 的「分档最高分」小节';
const FRAMEWORK_README_LINK = '[README.md](../README.md)';

/** README user-facing sections that cross-link to the shared difficulty contract. */
const README_DIFFICULTY_LINK_SECTIONS = [
  '## 贪食蛇玩法',
  '## 俄罗斯方块玩法',
  '## 2048 玩法',
  '## 打砖块玩法',
  '## 挑战链接',
  '## 每日一局',
] as const;

/** README gameplay sections that cross-link to the per-difficulty best-score contract. */
const README_BEST_SCORE_LINK_SECTIONS = [
  '## 贪食蛇玩法',
  '## 俄罗斯方块玩法',
  '## 2048 玩法',
  '## 打砖块玩法',
] as const;

/** README sections the framework difficulty contract points back to. */
const FRAMEWORK_README_LINK_LABELS = [
  '「贪食蛇玩法」',
  '「俄罗斯方块玩法」',
  '「2048 玩法」',
  '「打砖块玩法」',
  '「挑战链接」',
  '「每日一局」',
  '「幽灵同场」',
] as const;

/** Stable contract facts inside the section 9 shared difficulty subsection. */
const DIFFICULTY_CONTRACT_FACTS = [
  'DIFFICULTY_TIERS',
  "['easy', 'normal', 'hard']",
  'DIFFICULTY_LABELS',
  'DEFAULT_DIFFICULTY',
  'DIFFICULTY_GAME_IDS',
  'challenge 有效链接 > daily 每日一局（固定 normal）> 本地偏好',
  '?challenge=',
  '?daily=',
  "{ difficulty: 'normal' }",
  '每日开局忽略并保留本地偏好',
  '只有玩家显式选择档位',
  '挑战或每日局中显式切档仍会写入新偏好',
  '结算后发出的挑战链接携带实际进行档位',
] as const;

/** Complete games shipped in the registry; blank only demonstrates the shell. */
const shippedGames = games.filter((game) => game.meta.id !== 'blank');
const domGames = shippedGames.filter((game) => game.meta.engine === 'dom');
const canvas2dGames = shippedGames.filter((game) => game.meta.engine === 'canvas2d');

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The first `text` fence in section 3, which holds the directory tree. */
function directoryTree(source: string): string {
  const sectionStart = source.indexOf('## 3. ');
  const sectionEnd = source.indexOf('\n## 4. ', sectionStart);
  if (sectionStart < 0 || sectionEnd < 0) {
    throw new Error('docs/framework.md is missing section 3 (目录与依赖方向)');
  }
  const match = /```text\n([\s\S]*?)```/.exec(source.slice(sectionStart, sectionEnd));
  if (match?.[1] === undefined) {
    throw new Error('docs/framework.md section 3 is missing the directory tree fence');
  }
  return match[1];
}

/** The only line in the document that contains `marker`. */
function uniqueLine(source: string, marker: string): string {
  const matches = source.split('\n').filter((candidate) => candidate.includes(marker));
  expect(
    matches,
    `docs/framework.md should have exactly one line containing ${marker}`,
  ).toHaveLength(1);
  const [line] = matches;
  if (line === undefined) {
    throw new Error(`docs/framework.md is missing the line containing ${marker}`);
  }
  return line;
}

/** The one line that enumerates the complete playable references (section 14). */
function gameplayReference(source: string): string {
  return uniqueLine(source, '是完整玩法参考');
}

/** The one line that enumerates the complete split examples (section 10). */
function splitExample(source: string): string {
  return uniqueLine(source, '完整的拆分示例');
}

/** The tree line that documents one game directory. */
function treeEntry(tree: string, id: string): string {
  const pattern = new RegExp(`^\\s+${escapeRegExp(id)}/\\s`);
  const line = tree.split('\n').find((candidate) => pattern.test(candidate));
  if (line === undefined) {
    throw new Error(`docs/framework.md directory tree is missing the ${id}/ entry`);
  }
  return line;
}

/** The body of section 10, which documents the debug seams and the DOM notes. */
function sectionTen(source: string): string {
  const start = source.indexOf('## 10. ');
  const end = source.indexOf('\n## 11. ', start);
  if (start < 0 || end < 0) {
    throw new Error('docs/framework.md is missing section 10 (新增一个 2D 游戏)');
  }
  return source.slice(start, end);
}

/** The body of the 10.1 DOM debug seam subsection. */
function domSeamSection(source: string): string {
  const start = source.indexOf('### 10.1 ');
  const end = source.indexOf('\n## 11. ', start);
  if (start < 0 || end < 0) {
    throw new Error('docs/framework.md is missing section 10.1 (DOM 游戏)');
  }
  return source.slice(start, end);
}

/** Heading level of one Markdown heading line, or `null` when not a heading. */
function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

/** Body of one heading-delimited section, excluding the heading itself. */
function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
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
  return lines.slice(start + 1, end).join('\n').trim();
}

/** Replace one section body while keeping the heading and the rest of the doc. */
function replaceSectionBody(
  text: string,
  heading: string,
  replace: (body: string) => string,
): string {
  const body = sectionBody(text, heading);
  if (body === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
  const level = headingLevel(heading);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (level !== null && candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return [...lines.slice(0, start + 1), replace(body), ...lines.slice(end)].join('\n');
}

/** Remove one section (heading and body) from a document. */
function removeSection(text: string, heading: string): string {
  const body = sectionBody(text, heading);
  if (body === null) {
    throw new Error(`找不到小节：${heading}`);
  }
  const index = text.indexOf(heading);
  const bodyStart = index + heading.length;
  return text.slice(0, index) + text.slice(bodyStart + body.length);
}

/**
 * Collect every structural problem in the section 9 shared difficulty contract
 * and its README cross-links.
 *
 * Shared by the mutation tests so the same checker must fail when the heading,
 * a contract fact, or either direction of the README cross-link disappears.
 */
function collectDifficultyContractProblems(readme: string, framework: string): string[] {
  const problems: string[] = [];
  const services = sectionBody(framework, SERVICES_HEADING);
  if (services === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else if (!services.includes(DIFFICULTY_HEADING)) {
    problems.push('docs/framework.md 第 9 节缺少「共享难度契约」小节');
  }

  const difficulty = sectionBody(framework, DIFFICULTY_HEADING);
  if (difficulty === null) {
    problems.push('docs/framework.md 缺少「共享难度契约」小节');
  } else {
    if (difficulty.length === 0) {
      problems.push('docs/framework.md「共享难度契约」小节正文为空');
    }
    for (const fact of DIFFICULTY_CONTRACT_FACTS) {
      if (!difficulty.includes(fact)) {
        problems.push(`docs/framework.md「共享难度契约」小节缺少必需内容：${fact}`);
      }
    }
    if (!difficulty.includes(FRAMEWORK_README_LINK)) {
      problems.push('docs/framework.md「共享难度契约」小节缺少 README 交叉链接');
    }
    for (const label of FRAMEWORK_README_LINK_LABELS) {
      if (!difficulty.includes(label)) {
        problems.push(`docs/framework.md「共享难度契约」小节缺少 README 小节引用：${label}`);
      }
    }
  }

  for (const heading of README_DIFFICULTY_LINK_SECTIONS) {
    const body = sectionBody(readme, heading);
    if (body === null) {
      problems.push(`README.md 缺少「${heading}」小节`);
    } else if (!body.includes(README_SHARED_DIFFICULTY_LINK)) {
      problems.push(`README.md「${heading}」小节缺少共享难度契约交叉链接`);
    }
  }

  if (services !== null && !services.includes(BEST_SCORE_HEADING)) {
    problems.push('docs/framework.md 第 9 节缺少「分档最高分」小节');
  }
  const bestScoreContract = sectionBody(framework, BEST_SCORE_HEADING);
  if (bestScoreContract === null) {
    problems.push('docs/framework.md 缺少「分档最高分」小节');
  } else if (bestScoreContract.length === 0) {
    problems.push('docs/framework.md「分档最高分」小节正文为空');
  }

  for (const heading of README_BEST_SCORE_LINK_SECTIONS) {
    const body = sectionBody(readme, heading);
    if (body === null) {
      problems.push(`README.md 缺少「${heading}」小节`);
    } else if (!body.includes(README_BEST_SCORE_LINK)) {
      problems.push(`README.md「${heading}」小节缺少分档最高分契约交叉链接`);
    }
  }

  return problems;
}

/**
 * Parse the three-cell key rows from one game table inside the keyboard
 * contract subsection, ignoring the header and separator rows.
 */
function keyboardTableRows(body: string): string[][] {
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
    if (cells.length !== 3) {
      continue;
    }
    const [code, action, phase] = cells;
    if (
      code === undefined ||
      action === undefined ||
      phase === undefined ||
      !/^`[A-Za-z0-9]+`$/u.test(code) ||
      !/^`(?:press|release|tap)`$/u.test(phase)
    ) {
      continue;
    }
    rows.push([code, action, phase]);
  }
  return rows;
}

function sameKeyboardRow(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((cell, index) => cell === right[index]);
}

/**
 * Collect structural problems in the section 9 keyboard and screen-reader
 * contract: heading placement, required wording, the six per-game key tables
 * against KEYBOARD_CONTROLS, and the announcer events and overrides against
 * the shared module.
 */
function collectKeyboardContractProblems(framework: string): string[] {
  const problems: string[] = [];
  const services = sectionBody(framework, SERVICES_HEADING);
  if (services === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else if (!services.includes(KEYBOARD_HEADING)) {
    problems.push('docs/framework.md 第 9 节缺少「键盘与读屏契约」小节');
  }

  const keyboard = sectionBody(framework, KEYBOARD_HEADING);
  if (keyboard === null) {
    problems.push('docs/framework.md 缺少「键盘与读屏契约」小节');
    return problems;
  }
  if (keyboard.length === 0) {
    problems.push('docs/framework.md「键盘与读屏契约」小节正文为空');
  }
  for (const fact of KEYBOARD_CONTRACT_FACTS) {
    if (!keyboard.includes(fact)) {
      problems.push(`docs/framework.md「键盘与读屏契约」小节缺少必需内容：${fact}`);
    }
  }
  if (!keyboard.includes(`\`${ANNOUNCER_SELECTOR}\``)) {
    problems.push(`docs/framework.md「键盘与读屏契约」小节缺少播报区选择器：${ANNOUNCER_SELECTOR}`);
  }
  if (!keyboard.includes(`\`aria-live="${ANNOUNCER_ARIA_LIVE}"\``)) {
    problems.push(`docs/framework.md「键盘与读屏契约」小节缺少播报属性：aria-live=${ANNOUNCER_ARIA_LIVE}`);
  }

  for (const gameId of KEYBOARD_GAME_IDS) {
    const heading = KEYBOARD_GAME_HEADINGS[gameId];
    if (!keyboard.includes(heading)) {
      problems.push(`docs/framework.md「键盘与读屏契约」小节缺少 ${gameId} 键位表标题：${heading}`);
    }
    const body = sectionBody(framework, heading);
    if (body === null) {
      problems.push(`docs/framework.md「键盘与读屏契约」小节缺少 ${gameId} 键位表`);
      continue;
    }
    const expectedRows = KEYBOARD_CONTROLS[gameId].map((control) => [
      `\`${control.code}\``,
      control.action,
      `\`${control.phase}\``,
    ]);
    const actualRows = keyboardTableRows(body);
    if (actualRows.length !== expectedRows.length) {
      problems.push(
        `docs/framework.md「键盘与读屏契约」小节 ${gameId} 键位表行数与 KEYBOARD_CONTROLS 不一致：期望 ${expectedRows.length}，实际 ${actualRows.length}`,
      );
    }
    for (const expected of expectedRows) {
      if (!actualRows.some((actual) => sameKeyboardRow(actual, expected))) {
        problems.push(
          `docs/framework.md「键盘与读屏契约」小节 ${gameId} 键位表缺少与 KEYBOARD_CONTROLS 一致的行：${expected.join(' | ')}`,
        );
      }
    }
    for (const actual of actualRows) {
      if (!expectedRows.some((expected) => sameKeyboardRow(actual, expected))) {
        problems.push(
          `docs/framework.md「键盘与读屏契约」小节 ${gameId} 键位表多出或改动了行：${actual.join(' | ')}`,
        );
      }
    }
  }

  for (const event of ANNOUNCER_EVENTS) {
    if (!keyboard.includes(`\`${event}\``)) {
      problems.push(`docs/framework.md「键盘与读屏契约」小节缺少播报事件：${event}`);
    }
    const message = ANNOUNCER_MESSAGES[event];
    if (!keyboard.includes(message)) {
      problems.push(`docs/framework.md「键盘与读屏契约」小节缺少播报兜底文案：${event} → ${message}`);
    }
  }
  for (const gameId of KEYBOARD_GAME_IDS) {
    for (const [event, message] of Object.entries(ANNOUNCER_GAME_MESSAGES[gameId])) {
      if (typeof message !== 'string') {
        continue;
      }
      if (!keyboard.includes(`\`${event}\` → ${message}`)) {
        problems.push(
          `docs/framework.md「键盘与读屏契约」小节缺少 ${gameId} 专属播报：${event} → ${message}`,
        );
      }
    }
  }

  return problems;
}

describe('framework docs game copy', () => {
  it('derives six complete games with two DOM and four Canvas 2D engines from the registry', () => {
    expect(shippedGames).toHaveLength(6);
    expect(shippedGames.map((game) => game.meta.id)).toContain('zhen-sha');
    expect(shippedGames.map((game) => game.meta.title)).toContain('镇煞');
    expect(domGames.map((game) => game.meta.id)).toEqual(['minesweeper', 'zhen-sha']);
    expect(canvas2dGames).toHaveLength(4);
  });

  it('lists every complete game in the directory tree and marks both DOM entries', () => {
    const tree = directoryTree(FRAMEWORK);
    for (const game of shippedGames) {
      const entry = treeEntry(tree, game.meta.id);
      if (game.meta.engine === 'dom') {
        expect(entry, `${game.meta.id}/ should be documented as a DOM game`).toContain('DOM');
        expect(entry, `${game.meta.id}/ should be documented as engine-free`).toContain(
          '不加载引擎',
        );
      }
    }

    const zhenShaEntry = treeEntry(tree, 'zhen-sha');
    expect(zhenShaEntry, 'zhen-sha/ should be documented as 镇煞').toContain('镇煞');
    expect(zhenShaEntry, 'zhen-sha/ should be documented as the sixth complete game').toContain(
      '第六个完整玩法',
    );
  });

  it('lists every complete game in the section 10 split example, the gameplay reference and the zhen-sha debug seam', () => {
    const splitExamples = splitExample(FRAMEWORK);
    for (const game of shippedGames) {
      expect(
        splitExamples,
        `section 10 split example should list ${game.meta.id}`,
      ).toContain(`src/games/${game.meta.id}/`);
    }
    expect(splitExamples).toContain('镇煞');

    const reference = gameplayReference(FRAMEWORK);
    for (const game of shippedGames) {
      expect(
        reference,
        `complete gameplay reference should list ${game.meta.id}`,
      ).toContain(`src/games/${game.meta.id}/`);
    }
    expect(reference).toContain('镇煞');

    const domCopy = `${domGames.map((game) => game.meta.title).join('与')}是 ${
      domGames.length
    } 款纯 DOM 参考`;
    expect(reference).toContain(domCopy);
    expect(canvas2dGames).toHaveLength(4);
    expect(reference).toContain('其余四款使用 Canvas 2D 运行时');
    expect(reference).not.toMatch(/Phaser/i);

    // Section 10 step 6 names the games that install the debug seam.
    const ten = sectionTen(FRAMEWORK);
    const testingStep = ten.split('\n').find((line) => line.startsWith('6. **测试**'));
    expect(testingStep, 'section 10 step 6 should list the debug seam games').toBeDefined();
    expect(testingStep).toContain('minesweeper');
    expect(testingStep).toContain('镇煞');

    // §10.1 documents the zhen-sha engine-free seam: exact ?debug=1 only.
    const seam = domSeamSection(FRAMEWORK);
    for (const marker of [
      'src/games/zhen-sha/',
      '镇煞',
      '#/games/zhen-sha?debug=1',
      'seed',
      'inputs=<action>@<tick>,...',
      'block@180,charge@541,strike@542',
      'step(n)',
      'restart()',
      'destroy()',
      '__playground',
      '只有精确的 `debug=1`',
      '正常入口不安装 `window.__playground`',
    ]) {
      expect(seam, `§10.1 should document the zhen-sha debug seam: ${marker}`).toContain(marker);
    }
  });

  it('removes the stale five-game unit-test wording', () => {
    expect(FRAMEWORK).not.toContain('五个游戏');
    const unitLine = FRAMEWORK.split('\n').find(
      (line) => line.includes('npm run test:unit') && line.includes('Vitest：'),
    );
    expect(unitLine, 'section 12 should keep the test:unit summary').toBeDefined();
    expect(unitLine).toContain('六个游戏');
  });
});

describe('framework section 9 shared difficulty contract docs', () => {
  it('keeps the shared difficulty contract inside section 9 and cross-linked with README', () => {
    expect(collectDifficultyContractProblems(README, FRAMEWORK)).toEqual([]);
  });

  it('fails when the shared difficulty contract heading is removed, renamed or moved out of section 9', () => {
    expect(FRAMEWORK).toContain(DIFFICULTY_HEADING);
    const renamed = FRAMEWORK.replace(DIFFICULTY_HEADING, '### 已改名小节');
    expect(renamed).not.toBe(FRAMEWORK);
    expect(collectDifficultyContractProblems(README, renamed)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少「共享难度契约」小节')]),
    );

    const removed = removeSection(FRAMEWORK, DIFFICULTY_HEADING);
    expect(removed).not.toBe(FRAMEWORK);
    expect(collectDifficultyContractProblems(README, removed)).toEqual(
      expect.arrayContaining([expect.stringContaining('第 9 节缺少「共享难度契约」小节')]),
    );

    const body = sectionBody(FRAMEWORK, DIFFICULTY_HEADING) ?? '';
    const moved = `${removeSection(FRAMEWORK, DIFFICULTY_HEADING).trimEnd()}\n\n${DIFFICULTY_HEADING}\n\n${body}\n`;
    expect(collectDifficultyContractProblems(README, moved)).toEqual(
      expect.arrayContaining([expect.stringContaining('第 9 节缺少「共享难度契约」小节')]),
    );

    const bestScoreRemoved = FRAMEWORK.split(BEST_SCORE_HEADING).join('');
    expect(bestScoreRemoved).not.toBe(FRAMEWORK);
    expect(collectDifficultyContractProblems(README, bestScoreRemoved)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少「分档最高分」小节')]),
    );
  });

  it('fails when any shared difficulty contract fact is deleted or weakened', () => {
    for (const fact of DIFFICULTY_CONTRACT_FACTS) {
      const mutated = replaceSectionBody(FRAMEWORK, DIFFICULTY_HEADING, (body) =>
        body.split(fact).join(''),
      );
      expect(
        collectDifficultyContractProblems(README, mutated),
        `删除共享难度契约必需内容「${fact}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('「共享难度契约」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('fails when the framework difficulty contract drops its README cross-links', () => {
    const withoutLink = replaceSectionBody(FRAMEWORK, DIFFICULTY_HEADING, (body) =>
      body.split(FRAMEWORK_README_LINK).join('missing-link'),
    );
    expect(collectDifficultyContractProblems(README, withoutLink)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少 README 交叉链接')]),
    );

    for (const label of FRAMEWORK_README_LINK_LABELS) {
      const mutated = replaceSectionBody(FRAMEWORK, DIFFICULTY_HEADING, (body) =>
        body.split(label).join(''),
      );
      expect(
        collectDifficultyContractProblems(README, mutated),
        `删除 README 小节引用「${label}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('缺少 README 小节引用'),
        ]),
      );
    }
  });

  it('fails when any README section drops or weakens the shared difficulty contract link', () => {
    for (const heading of README_DIFFICULTY_LINK_SECTIONS) {
      const removed = replaceSectionBody(README, heading, (body) =>
        body.split(README_SHARED_DIFFICULTY_LINK).join('docs/framework.md'),
      );
      expect(
        collectDifficultyContractProblems(removed, FRAMEWORK),
        `删除 README「${heading}」的共享难度契约链接后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`README.md「${heading}」小节缺少共享难度契约交叉链接`),
        ]),
      );

      const weakened = replaceSectionBody(README, heading, (body) =>
        body.split('「共享难度契约」小节').join('「共享难度」小节'),
      );
      expect(
        collectDifficultyContractProblems(weakened, FRAMEWORK),
        `弱化 README「${heading}」的共享难度契约链接后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`README.md「${heading}」小节缺少共享难度契约交叉链接`),
        ]),
      );
    }

    for (const heading of README_BEST_SCORE_LINK_SECTIONS) {
      const removed = replaceSectionBody(README, heading, (body) =>
        body.split(README_BEST_SCORE_LINK).join('docs/framework.md'),
      );
      expect(
        collectDifficultyContractProblems(removed, FRAMEWORK),
        `删除 README「${heading}」的分档最高分契约链接后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`README.md「${heading}」小节缺少分档最高分契约交叉链接`),
        ]),
      );
    }
  });
});

describe('framework section 9 keyboard and screen-reader contract docs', () => {
  it('keeps the keyboard and screen-reader contract inside section 9 and aligned with the six complete games', () => {
    expect(collectKeyboardContractProblems(FRAMEWORK)).toEqual([]);
    expect([...KEYBOARD_GAME_IDS]).toEqual(shippedGames.map((game) => game.meta.id));
    expect(KEYBOARD_GAME_IDS).not.toContain('blank');

    const coverage = sectionBody(FRAMEWORK, BROWSER_COVERAGE_HEADING) ?? '';
    expect(coverage, 'docs/framework.md 缺少 §12.1 浏览器覆盖小节').not.toBe('');
    for (const fragment of KEYBOARD_E2E_COVERAGE_FACTS) {
      expect(
        coverage,
        `§12.1 缺少三端键盘闭环说明：${fragment}`,
      ).toContain(fragment);
    }
  });

  it('fails when the keyboard contract heading is removed, renamed or moved out of section 9', () => {
    expect(FRAMEWORK).toContain(KEYBOARD_HEADING);

    const renamed = FRAMEWORK.replace(KEYBOARD_HEADING, '### 已改名小节');
    expect(renamed).not.toBe(FRAMEWORK);
    expect(collectKeyboardContractProblems(renamed)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('第 9 节缺少「键盘与读屏契约」小节'),
        expect.stringContaining('缺少「键盘与读屏契约」小节'),
      ]),
    );

    const removed = removeSection(FRAMEWORK, KEYBOARD_HEADING);
    expect(removed).not.toBe(FRAMEWORK);
    expect(collectKeyboardContractProblems(removed)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('第 9 节缺少「键盘与读屏契约」小节'),
        expect.stringContaining('缺少「键盘与读屏契约」小节'),
      ]),
    );

    const body = sectionBody(FRAMEWORK, KEYBOARD_HEADING) ?? '';
    const moved = `${removeSection(FRAMEWORK, KEYBOARD_HEADING).trimEnd()}\n\n${KEYBOARD_HEADING}\n\n${body}\n`;
    expect(collectKeyboardContractProblems(moved)).toEqual(
      expect.arrayContaining([expect.stringContaining('第 9 节缺少「键盘与读屏契约」小节')]),
    );
  });

  it('fails when any keyboard contract fact is deleted or weakened', () => {
    for (const fact of KEYBOARD_CONTRACT_FACTS) {
      const mutated = replaceSectionBody(FRAMEWORK, KEYBOARD_HEADING, (body) =>
        body.split(fact).join(''),
      );
      expect(
        collectKeyboardContractProblems(mutated),
        `删除键盘与读屏契约必需内容「${fact}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('「键盘与读屏契约」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('fails when a game key table heading, row or action drifts from KEYBOARD_CONTROLS', () => {
    const renamedGame = FRAMEWORK.replace(
      KEYBOARD_GAME_HEADINGS.snake,
      '#### 贪食蛇（已改名）',
    );
    expect(renamedGame).not.toBe(FRAMEWORK);
    expect(collectKeyboardContractProblems(renamedGame)).toEqual(
      expect.arrayContaining([expect.stringContaining('snake 键位表')]),
    );

    const removedRow = replaceSectionBody(
      FRAMEWORK,
      KEYBOARD_GAME_HEADINGS.snake,
      (body) => body.split('| `ArrowUp` | 向上转向 | `tap` |').join(''),
    );
    expect(removedRow).not.toBe(FRAMEWORK);
    expect(collectKeyboardContractProblems(removedRow)).toEqual(
      expect.arrayContaining([expect.stringContaining('snake 键位表')]),
    );

    const changedAction = replaceSectionBody(
      FRAMEWORK,
      KEYBOARD_GAME_HEADINGS.snake,
      (body) => body.replace('| 向上转向 |', '| 向上移动 |'),
    );
    expect(changedAction).not.toBe(FRAMEWORK);
    expect(collectKeyboardContractProblems(changedAction)).toEqual(
      expect.arrayContaining([expect.stringContaining('snake 键位表')]),
    );
  });

  it('fails when an announcer event or a game-specific message disappears', () => {
    const missingEvent = replaceSectionBody(FRAMEWORK, KEYBOARD_HEADING, (body) =>
      body.split('| `mine` | 踩到地雷，本局结束 |').join(''),
    );
    expect(missingEvent).not.toBe(FRAMEWORK);
    expect(collectKeyboardContractProblems(missingEvent)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少播报兜底文案：mine')]),
    );

    const missingOverride = replaceSectionBody(FRAMEWORK, KEYBOARD_HEADING, (body) =>
      body.split('| `snake` | `win` → 你赢了，棋盘已被填满 |').join(''),
    );
    expect(missingOverride).not.toBe(FRAMEWORK);
    expect(collectKeyboardContractProblems(missingOverride)).toEqual(
      expect.arrayContaining([expect.stringContaining('snake 专属播报')]),
    );
  });
});
