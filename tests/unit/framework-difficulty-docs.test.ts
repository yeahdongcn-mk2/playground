import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BREAKOUT_DIFFICULTY_CONFIGS,
  breakoutConfigForDifficulty,
} from '../../src/games/breakout/difficulty';
import { DEFAULT_BREAKOUT_CONFIG } from '../../src/games/breakout/engine';
import {
  DEFAULT_GAME_2048_DIFFICULTY,
  DIFFICULTY_CONFIGS as GAME_2048_DIFFICULTY_CONFIGS,
  GAME_2048_DIFFICULTY_TIERS,
  difficultyConfigFor as game2048ConfigForDifficulty,
} from '../../src/games/2048/difficulty';
import {
  DEFAULT_FOUR_CHANCE,
  STARTING_TILES,
} from '../../src/games/2048/engine';
import {
  SNAKE_DIFFICULTY_CONFIGS,
  snakeConfigForDifficulty,
} from '../../src/games/snake/difficulty';
import { DEFAULT_SNAKE_CONFIG } from '../../src/games/snake/engine';
import {
  TETRIS_DIFFICULTY_CONFIGS,
  tetrisConfigForDifficulty,
} from '../../src/games/tetris/difficulty';
import { DEFAULT_TETRIS_CONFIG } from '../../src/games/tetris/engine';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_GAME_IDS,
  DIFFICULTY_KEY_SUFFIX,
  DIFFICULTY_LABELS,
  DIFFICULTY_STORAGE_KEYS,
  DIFFICULTY_TIERS,
  difficultyStorageKey,
  parseDifficulty,
} from '../../src/share/difficulty';

/**
 * Structural guard for the shared difficulty contract in `docs/framework.md`.
 *
 * The guard parses the level-3 subsection inside section 9 instead of
 * snapshotting the whole file. It pins the shared tier contract, Chinese
 * labels, default tier, the four storage keys, all four per-game parameter
 * tables, the challenge > daily > local-preference priority, the write timing
 * and the test coverage map. Table values are compared with the source
 * difficulty tables so a doc edit or a source drift fails loudly. Contextual
 * assertions also require each core fact to stay in the paragraph that owns
 * it, so a duplicate word elsewhere cannot mask a deleted or weakened claim.
 * The source behaviour test pins the per-game parser / fallback contract,
 * including 2048 reusing the shared `parseDifficulty` and falling back to
 * `normal` for invalid input. The mutation cases at the bottom run the same
 * checker against deliberately edited copies, proving that deleting or
 * weakening any required fact, table row or the README link fails.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const SERVICES_HEADING = '## 9. 共享服务';
const FRAMEWORK_HEADING =
  '### 共享难度契约（`src/share/difficulty.ts` 与各游戏 `difficulty.ts`）';

const EXPECTED_TIERS = ['easy', 'normal', 'hard'] as const;
type Tier = (typeof EXPECTED_TIERS)[number];

const EXPECTED_LABELS: Readonly<Record<Tier, string>> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
};

const EXPECTED_GAMES = ['snake', 'tetris', '2048', 'breakout'] as const;

const EXPECTED_STORAGE_KEYS: Readonly<Record<(typeof EXPECTED_GAMES)[number], string>> = {
  snake: 'snake.difficulty',
  tetris: 'tetris.difficulty',
  '2048': '2048.difficulty',
  breakout: 'breakout.difficulty',
};

/** Relative link back to the user-facing README that the subsection keeps. */
const README_LINK = '[README.md](../README.md)';

/** The coverage files the subsection must name. */
const COVERAGE_FILES = [
  'tests/unit/framework-difficulty-docs.test.ts',
  'src/share/difficulty.test.ts',
  'src/games/snake/difficulty.test.ts',
  'src/games/tetris/difficulty.test.ts',
  'src/games/2048/difficulty.test.ts',
  'src/games/breakout/difficulty.test.ts',
  'tests/unit/challenge-start.test.ts',
  'tests/unit/challenge-wiring.test.ts',
  'tests/unit/daily-start.test.ts',
  'tests/unit/daily-wiring.test.ts',
  'tests/unit/save-file.test.ts',
  'src/app/app.test.ts',
  'tests/e2e/difficulty-e2e.ts',
  'tests/e2e/snake.spec.ts',
  'tests/e2e/tetris.spec.ts',
  'tests/e2e/2048.spec.ts',
  'tests/e2e/breakout.spec.ts',
  'tests/e2e/snake-mobile-cases.ts',
  'tests/e2e/tetris-mobile-cases.ts',
  'tests/e2e/2048-mobile-cases.ts',
  'tests/e2e/breakout-mobile-cases.ts',
  'tests/e2e/challenge-cases.ts',
  'tests/e2e/daily-cases.ts',
  'tests/e2e/save-transfer-cases.ts',
] as const;

/**
 * Every individual fact whose deletion must fail the guard. The list covers
 * the shared exports, the tier labels and keys, the read / write semantics,
 * the four game modules, the priority rules, the write timing, the coverage
 * map and the link back to README.
 */
const REQUIRED_FACTS = [
  'src/share/difficulty.ts',
  'DIFFICULTY_TIERS',
  'DIFFICULTY_LABELS',
  'DEFAULT_DIFFICULTY',
  'DIFFICULTY_GAME_IDS',
  'DIFFICULTY_KEY_SUFFIX',
  'DIFFICULTY_STORAGE_KEYS',
  'difficultyStorageKey',
  "['easy', 'normal', 'hard']",
  '简单',
  '普通',
  '困难',
  'snake.difficulty',
  'tetris.difficulty',
  '2048.difficulty',
  'breakout.difficulty',
  'playground:v1:<gameId>.difficulty',
  'parseDifficulty',
  'readDifficulty',
  'writeDifficulty',
  '不抛异常',
  '回退 `normal`',
  '不写入',
  '不改写原始存储值',
  '不修改或删除任何其它键',
  '只写所选游戏的键',
  '返回实际写入的档位',
  '静默不阻塞游戏',
  '随存档导出 / 导入逐字节往返',
  '扫雷保留自己的初级 / 中级 / 高级预设与 5–30 行 / 列自定义棋盘',
  '不读写共享难度键',
  'src/games/snake/difficulty.ts',
  'SNAKE_DIFFICULTY_CONFIGS',
  'snakeConfigForDifficulty',
  'src/games/tetris/difficulty.ts',
  'TETRIS_DIFFICULTY_CONFIGS',
  'tetrisConfigForDifficulty',
  'src/games/2048/difficulty.ts',
  'DIFFICULTY_CONFIGS',
  'difficultyConfigFor',
  'GAME_2048_DIFFICULTY_TIERS',
  'DEFAULT_GAME_2048_DIFFICULTY',
  '复用共享档位与 `parseDifficulty`',
  '经共享解析选择档位',
  '非法输入不抛异常并回退 `normal`',
  '`normal` 与该游戏引擎默认配置逐项一致',
  'src/games/breakout/difficulty.ts',
  'BREAKOUT_DIFFICULTY_CONFIGS',
  'breakoutConfigForDifficulty',
  'applyBreakoutDifficulty',
  'challenge 有效链接 > daily 每日一局（固定 normal）> 本地偏好',
  '?challenge=',
  '?daily=',
  "{ difficulty: 'normal' }",
  '每日开局忽略并保留本地偏好',
  'challenge-notice',
  '按本地偏好，缺失或非法则 `normal`',
  '幽灵同场与本地开局正交',
  '不替换本地 `seed` / `config`',
  '无效幽灵不改动本地开局',
  '只有玩家显式选择档位',
  '仅进入游戏、进行中、重开、结束 / 结算、挑战或每日开局展示链接档位都不写本地偏好',
  '显式切到当前档位也不写',
  '结算后发出的挑战链接携带实际进行档位',
  README_LINK,
] as const;

interface RequiredContext {
  readonly label: string;
  readonly anchor: string;
  readonly facts: readonly string[];
}

/**
 * Core facts that must stay in the paragraph that owns them. Checking only
 * the whole subsection lets a repeated word in another paragraph hide a
 * deleted claim (for example removing the four-game parser statement while
 * the read/write paragraph still mentions `parseDifficulty`).
 */
const REQUIRED_CONTEXTS: readonly RequiredContext[] = [
  {
    label: '范围与扫雷边界',
    anchor: '贪食蛇、俄罗斯方块、2048 与打砖块共用同一套三档难度契约与本地偏好记忆',
    facts: [
      '扫雷保留自己的初级 / 中级 / 高级预设与 5–30 行 / 列自定义棋盘',
      '不读写共享难度键',
    ],
  },
  {
    label: '共享契约',
    anchor: '**共享契约**',
    facts: [
      "`DIFFICULTY_TIERS` 按由易到难固定为 `['easy', 'normal', 'hard']`",
      '`DIFFICULTY_GAME_IDS` 按 `snake`、`tetris`、`2048`、`breakout` 列出四款游戏',
      '`playground:v1:<gameId>.difficulty`',
    ],
  },
  {
    label: '读写契约',
    anchor: '**读写契约**',
    facts: [
      '`parseDifficulty(value)` 只接受三个精确小写档位字符串并原样返回',
      '缺失、空串、大小写不同、带空白、数字、对象等其它输入一律不抛异常并回退 `normal`',
      '`readDifficulty(storage, gameId)` 只读取所选游戏的键',
      '键缺失、存储不可用 / 抛错或存储值非法时都返回 `normal` 且不写入，也不改写原始存储值',
      '`writeDifficulty(storage, gameId, difficulty)` 先用 `parseDifficulty` 归一化（非法运行值写成 `normal`）再只写所选游戏的键',
      '不修改或删除任何其它键',
      '返回实际写入的档位',
      '存储抛错或不可用时静默不阻塞游戏',
      '随存档导出 / 导入逐字节往返',
    ],
  },
  {
    label: '四款游戏参数表',
    anchor: '**四款游戏参数表**',
    facts: [
      '贪食蛇、俄罗斯方块、2048 与打砖块',
      '复用共享档位与 `parseDifficulty`',
      '未知输入回退 `normal`',
      '`normal` 与该游戏引擎默认配置逐项一致',
    ],
  },
  {
    label: '2048 参数说明',
    anchor: '2048（`src/games/2048/difficulty.ts`）',
    facts: [
      '`normal` 的 `fourChance` / `initialTiles` 等于 `DEFAULT_FOUR_CHANCE` / `STARTING_TILES`（0.1 / 2）',
      '复用共享档位与 `parseDifficulty`',
      '经共享解析选择档位',
      '非法输入不抛异常并回退 `normal`',
    ],
  },
  {
    label: '开局优先级',
    anchor: '**开局优先级**',
    facts: [
      'challenge 有效链接 > daily 每日一局（固定 normal）> 本地偏好',
      '有效的 `?challenge=` 使用链接携带的 `seed` 与 `config.difficulty` 开局并覆盖每日参数和本地偏好',
      "有效的 `?daily=` 固定使用 `{ difficulty: 'normal' }`（每日开局忽略并保留本地偏好）",
      '挑战参数存在但无效时仍优先于每日参数',
      '回退普通随机开局（按本地偏好，缺失或非法则 `normal`）',
      '无效幽灵不改动本地开局',
    ],
  },
  {
    label: '写入时机',
    anchor: '**写入时机**',
    facts: [
      '只有玩家显式选择档位',
      '仅进入游戏、进行中、重开、结束 / 结算、挑战或每日开局展示链接档位都不写本地偏好',
      '显式切到当前档位也不写',
      '挑战或每日局中显式切档仍会写入新偏好，并按新档位重建当前局',
      '结算后发出的挑战链接携带实际进行档位',
    ],
  },
];

/** False claims that must never return to the subsection. */
const FORBIDDEN_FACTS = [
  '2048 当前未复用共享解析',
  '2048 未导入共享 `parseDifficulty`',
  '查表未命中时返回 `undefined`',
  '不会回退 `normal`',
] as const;

interface ForbiddenContext {
  readonly label: string;
  readonly anchor: string;
  readonly facts: readonly string[];
}

/** False claims that are only forbidden inside the paragraph they contradict. */
const FORBIDDEN_CONTEXTS: readonly ForbiddenContext[] = [
  {
    label: '2048 参数说明',
    anchor: '2048（`src/games/2048/difficulty.ts`）',
    facts: [
      '2048 当前未复用共享解析',
      '未导入共享 `parseDifficulty`',
      '直接按 `DIFFICULTY_CONFIGS[difficulty]` 查表',
      '查表未命中时返回 `undefined`',
      '不会回退 `normal`',
    ],
  },
];

interface WeakenedFact {
  readonly label: string;
  readonly anchor: string;
  readonly fact: string;
  readonly weakened: string;
}

/**
 * Weak edits to the previously uncovered facts. Each still reads like a
 * guarantee but drops the required wording, so the contextual guard must fail.
 */
const WEAKENED_FACTS: readonly WeakenedFact[] = [
  {
    label: '读写契约',
    anchor: '**读写契约**',
    fact: '不修改或删除任何其它键',
    weakened: '不修改任何其它键',
  },
  {
    label: '读写契约',
    anchor: '**读写契约**',
    fact: '随存档导出 / 导入逐字节往返',
    weakened: '随存档导出 / 导入往返',
  },
  {
    label: '范围与扫雷边界',
    anchor: '贪食蛇、俄罗斯方块、2048 与打砖块共用同一套三档难度契约与本地偏好记忆',
    fact: '不读写共享难度键',
    weakened: '按需读写共享难度键',
  },
  {
    label: '开局优先级',
    anchor: '**开局优先级**',
    fact: '无效幽灵不改动本地开局',
    weakened: '无效幽灵通常不改动本地开局',
  },
  {
    label: '四款游戏参数表',
    anchor: '**四款游戏参数表**',
    fact: '`normal` 与该游戏引擎默认配置逐项一致',
    weakened: '`normal` 与该游戏引擎默认配置大致一致',
  },
  {
    label: '2048 参数说明',
    anchor: '2048（`src/games/2048/difficulty.ts`）',
    fact: '非法输入不抛异常并回退 `normal`',
    weakened: '保持当前档位',
  },
];

interface DocTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

interface ExpectedTable {
  readonly label: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

function gameRow(tier: Tier, values: readonly (string | number)[]): string[] {
  return [tier, ...values.map((value) => String(value))];
}

const EXPECTED_TABLES: readonly ExpectedTable[] = [
  {
    label: '贪食蛇',
    header: ['档位', 'initialStepMs', 'minStepMs', 'speedUpMs'],
    rows: EXPECTED_TIERS.map((tier) =>
      gameRow(tier, [
        SNAKE_DIFFICULTY_CONFIGS[tier].initialStepMs,
        SNAKE_DIFFICULTY_CONFIGS[tier].minStepMs,
        SNAKE_DIFFICULTY_CONFIGS[tier].speedUpMs,
      ]),
    ),
  },
  {
    label: '俄罗斯方块',
    header: [
      '档位',
      'width',
      'height',
      'linesPerLevel',
      'initialGravityMs',
      'gravityStepMs',
      'minGravityMs',
    ],
    rows: EXPECTED_TIERS.map((tier) =>
      gameRow(tier, [
        TETRIS_DIFFICULTY_CONFIGS[tier].width,
        TETRIS_DIFFICULTY_CONFIGS[tier].height,
        TETRIS_DIFFICULTY_CONFIGS[tier].linesPerLevel,
        TETRIS_DIFFICULTY_CONFIGS[tier].initialGravityMs,
        TETRIS_DIFFICULTY_CONFIGS[tier].gravityStepMs,
        TETRIS_DIFFICULTY_CONFIGS[tier].minGravityMs,
      ]),
    ),
  },
  {
    label: '2048',
    header: ['档位', 'fourChance', 'initialTiles'],
    rows: EXPECTED_TIERS.map((tier) =>
      gameRow(tier, [
        GAME_2048_DIFFICULTY_CONFIGS[tier].fourChance,
        GAME_2048_DIFFICULTY_CONFIGS[tier].initialTiles,
      ]),
    ),
  },
  {
    label: '打砖块',
    header: [
      '档位',
      'lives',
      'paddleWidth',
      'ballSpeed',
      'ballSpeedGain',
      'maxBallSpeed',
    ],
    rows: EXPECTED_TIERS.map((tier) =>
      gameRow(tier, [
        BREAKOUT_DIFFICULTY_CONFIGS[tier].lives,
        BREAKOUT_DIFFICULTY_CONFIGS[tier].paddleWidth,
        BREAKOUT_DIFFICULTY_CONFIGS[tier].ballSpeed,
        BREAKOUT_DIFFICULTY_CONFIGS[tier].ballSpeedGain,
        BREAKOUT_DIFFICULTY_CONFIGS[tier].maxBallSpeed,
      ]),
    ),
  },
];

/** Heading level of one Markdown heading line, or `null` when it is not one. */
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

/** Find the paragraph that starts with `anchor`, split on blank lines. */
function paragraphStartingWith(body: string, anchor: string): string | null {
  return (
    body
      .split(/\n\s*\n/u)
      .find((paragraph) => paragraph.trim().startsWith(anchor)) ?? null
  );
}

/** Mutate only the paragraph that starts with `anchor` inside the subsection. */
function replaceParagraph(
  text: string,
  anchor: string,
  mutate: (paragraph: string) => string,
): string {
  return replaceSectionBody(text, FRAMEWORK_HEADING, (body) =>
    body
      .split(/\n\s*\n/u)
      .map((paragraph) =>
        paragraph.trim().startsWith(anchor) ? mutate(paragraph) : paragraph,
      )
      .join('\n\n'),
  );
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/u, '')
    .replace(/\|$/u, '')
    .split('|')
    .map((cell) => cell.trim().replaceAll('`', ''));
}

function parseTables(body: string): DocTable[] {
  const lines = body.split(/\r?\n/u);
  const tables: DocTable[] = [];
  for (let index = 0; index < lines.length - 1; index += 1) {
    const headerLine = lines[index] ?? '';
    const separatorLine = lines[index + 1] ?? '';
    if (!headerLine.trim().startsWith('|')) {
      continue;
    }
    if (!/^\|[\s:|-]+\|?$/u.test(separatorLine.trim()) || !separatorLine.includes('-')) {
      continue;
    }
    const header = splitTableRow(headerLine);
    const rows: string[][] = [];
    let cursor = index + 2;
    while (cursor < lines.length && (lines[cursor] ?? '').trim().startsWith('|')) {
      rows.push(splitTableRow(lines[cursor] ?? ''));
      cursor += 1;
    }
    tables.push({ header, rows });
    index = cursor - 1;
  }
  return tables;
}

function findTable(tables: readonly DocTable[], header: readonly string[]): DocTable | undefined {
  return tables.find(
    (table) =>
      table.header.length === header.length &&
      header.every((cell, index) => table.header[index] === cell),
  );
}

function sameRows(
  actual: readonly (readonly string[])[],
  expected: readonly (readonly string[])[],
): boolean {
  return (
    actual.length === expected.length &&
    expected.every((expectedRow, rowIndex) => {
      const actualRow = actual[rowIndex];
      return (
        actualRow !== undefined &&
        actualRow.length === expectedRow.length &&
        expectedRow.every((cell, cellIndex) => actualRow[cellIndex] === cell)
      );
    })
  );
}

/** Collect every problem in the shared difficulty subsection of the doc. */
function collectProblems(framework: string): string[] {
  const problems: string[] = [];

  const headingCount = framework
    .split(/\r?\n/u)
    .filter((line) => line.trim() === FRAMEWORK_HEADING).length;
  if (headingCount !== 1) {
    problems.push(
      `docs/framework.md 应恰好有一个「${FRAMEWORK_HEADING}」标题，实际 ${headingCount} 个`,
    );
  }

  const services = sectionBody(framework, SERVICES_HEADING);
  if (services === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else if (!services.includes(FRAMEWORK_HEADING)) {
    problems.push('docs/framework.md「共享难度契约」小节必须位于第 9 节「共享服务」内');
  }

  const body = sectionBody(framework, FRAMEWORK_HEADING);
  if (body === null) {
    problems.push('docs/framework.md 缺少「共享难度契约」小节');
    return problems;
  }
  if (body.length === 0) {
    problems.push('docs/framework.md「共享难度契约」小节正文为空');
    return problems;
  }

  for (const fact of REQUIRED_FACTS) {
    if (!body.includes(fact)) {
      problems.push(`docs/framework.md「共享难度契约」小节缺少必需内容：${fact}`);
    }
  }
  for (const context of REQUIRED_CONTEXTS) {
    const paragraph = paragraphStartingWith(body, context.anchor);
    if (paragraph === null) {
      problems.push(
        `docs/framework.md「共享难度契约」缺少「${context.label}」段落（应以「${context.anchor}」开头）`,
      );
      continue;
    }
    for (const fact of context.facts) {
      if (!paragraph.includes(fact)) {
        problems.push(
          `docs/framework.md「共享难度契约」「${context.label}」段落缺少上下文内容：${fact}`,
        );
      }
    }
  }
  for (const fact of FORBIDDEN_FACTS) {
    if (body.includes(fact)) {
      problems.push(`docs/framework.md「共享难度契约」不得声称：${fact}`);
    }
  }
  for (const context of FORBIDDEN_CONTEXTS) {
    const paragraph = paragraphStartingWith(body, context.anchor);
    if (paragraph === null) {
      continue;
    }
    for (const fact of context.facts) {
      if (paragraph.includes(fact)) {
        problems.push(
          `docs/framework.md「共享难度契约」「${context.label}」段落不得声称：${fact}`,
        );
      }
    }
  }
  for (const file of COVERAGE_FILES) {
    if (!body.includes(file)) {
      problems.push(`docs/framework.md「共享难度契约」小节缺少测试覆盖文件：${file}`);
    }
    if (!existsSync(join(ROOT, file))) {
      problems.push(`测试覆盖说明引用了不存在的文件：${file}`);
    }
  }
  if (!existsSync(join(ROOT, 'README.md'))) {
    problems.push('README.md 链接目标不存在');
  }

  const tables = parseTables(body);

  const tierTable = findTable(tables, ['档位', '标签', '说明']);
  if (tierTable === undefined) {
    problems.push('docs/framework.md「共享难度契约」小节缺少三档位表（档位 / 标签 / 说明）');
  } else if (tierTable.rows.length !== EXPECTED_TIERS.length) {
    problems.push(
      `docs/framework.md「共享难度契约」档位表应有 ${EXPECTED_TIERS.length} 行，实际 ${tierTable.rows.length} 行`,
    );
  } else {
    for (const [index, tier] of EXPECTED_TIERS.entries()) {
      const row = tierTable.rows[index];
      if (
        row === undefined ||
        row.length < 3 ||
        row[0] !== tier ||
        row[1] !== EXPECTED_LABELS[tier] ||
        (row[2] ?? '').length === 0
      ) {
        problems.push(
          `docs/framework.md「共享难度契约」档位表第 ${index + 1} 行应与 ${tier} / ${EXPECTED_LABELS[tier]} 一致`,
        );
      }
    }
  }

  for (const expected of EXPECTED_TABLES) {
    const table = findTable(tables, expected.header);
    if (table === undefined) {
      problems.push(`docs/framework.md「共享难度契约」缺少${expected.label}参数表`);
      continue;
    }
    if (!sameRows(table.rows, expected.rows)) {
      problems.push(
        `docs/framework.md「共享难度契约」${expected.label}参数表与 ${expected.label} 的 difficulty.ts 不一致`,
      );
    }
  }

  return problems;
}

const FRAMEWORK_TEXT = readFileSync(FRAMEWORK_PATH, 'utf8');

describe('framework 共享难度契约文档守卫', () => {
  it('pins the shared tier contract, labels, default and storage keys in the source', () => {
    expect(DIFFICULTY_TIERS).toEqual(EXPECTED_TIERS);
    expect(DIFFICULTY_LABELS).toEqual(EXPECTED_LABELS);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(DIFFICULTY_GAME_IDS).toEqual(EXPECTED_GAMES);
    expect(DIFFICULTY_KEY_SUFFIX).toBe('.difficulty');
    expect(DIFFICULTY_STORAGE_KEYS).toEqual(EXPECTED_STORAGE_KEYS);
    for (const gameId of EXPECTED_GAMES) {
      expect(difficultyStorageKey(gameId)).toBe(EXPECTED_STORAGE_KEYS[gameId]);
    }
  });

  it('pins each game config lookup and invalid-input behavior described in the docs', () => {
    expect(GAME_2048_DIFFICULTY_TIERS).toBe(DIFFICULTY_TIERS);
    expect(DEFAULT_GAME_2048_DIFFICULTY).toBe(DEFAULT_DIFFICULTY);
    const invalidInputs: readonly unknown[] = [
      undefined,
      null,
      '',
      'insane',
      'EASY',
      ' easy',
      ' easy ',
      1,
      {},
      [],
      Symbol('easy'),
    ];
    for (const invalid of invalidInputs) {
      expect(snakeConfigForDifficulty(invalid)).toEqual(
        SNAKE_DIFFICULTY_CONFIGS.normal,
      );
      expect(tetrisConfigForDifficulty(invalid)).toEqual(
        TETRIS_DIFFICULTY_CONFIGS.normal,
      );
      expect(breakoutConfigForDifficulty(invalid)).toEqual(
        BREAKOUT_DIFFICULTY_CONFIGS.normal,
      );
      expect(game2048ConfigForDifficulty(invalid)).toBe(
        GAME_2048_DIFFICULTY_CONFIGS.normal,
      );
      expect(game2048ConfigForDifficulty(invalid)).toBe(
        GAME_2048_DIFFICULTY_CONFIGS[parseDifficulty(invalid)],
      );
    }
    for (const tier of EXPECTED_TIERS) {
      expect(snakeConfigForDifficulty(tier)).toEqual(
        SNAKE_DIFFICULTY_CONFIGS[tier],
      );
      expect(tetrisConfigForDifficulty(tier)).toEqual(
        TETRIS_DIFFICULTY_CONFIGS[tier],
      );
      expect(breakoutConfigForDifficulty(tier)).toEqual(
        BREAKOUT_DIFFICULTY_CONFIGS[tier],
      );
      expect(game2048ConfigForDifficulty(tier)).toBe(
        GAME_2048_DIFFICULTY_CONFIGS[parseDifficulty(tier)],
      );
      expect(game2048ConfigForDifficulty(tier)).toEqual(
        GAME_2048_DIFFICULTY_CONFIGS[tier],
      );
    }
  });

  it('keeps every documented normal config aligned with its engine defaults', () => {
    expect(SNAKE_DIFFICULTY_CONFIGS.normal).toBe(DEFAULT_SNAKE_CONFIG);
    expect(TETRIS_DIFFICULTY_CONFIGS.normal).toEqual(DEFAULT_TETRIS_CONFIG);
    expect(BREAKOUT_DIFFICULTY_CONFIGS.normal).toEqual({
      lives: DEFAULT_BREAKOUT_CONFIG.lives,
      paddleWidth: DEFAULT_BREAKOUT_CONFIG.paddleWidth,
      ballSpeed: DEFAULT_BREAKOUT_CONFIG.ballSpeed,
      ballSpeedGain: DEFAULT_BREAKOUT_CONFIG.ballSpeedGain,
      maxBallSpeed: DEFAULT_BREAKOUT_CONFIG.maxBallSpeed,
    });
    expect(GAME_2048_DIFFICULTY_CONFIGS.normal).toEqual({
      fourChance: DEFAULT_FOUR_CHANCE,
      initialTiles: STARTING_TILES,
    });
  });

  it('contains the complete shared difficulty contract subsection in section 9', () => {
    expect(collectProblems(FRAMEWORK_TEXT)).toEqual([]);
  });

  it('fails when the shared difficulty subsection heading is removed', () => {
    const mutated = FRAMEWORK_TEXT.replace(FRAMEWORK_HEADING, '### 共享难度契约（已移除）');
    expect(collectProblems(mutated)).not.toEqual([]);
  });

  it('fails when any single required contract fact is deleted', () => {
    for (const fact of REQUIRED_FACTS) {
      const mutated = replaceSectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING, (body) =>
        body.split(fact).join(''),
      );
      expect(mutated, `删除「${fact}」后文档没有变化`).not.toBe(FRAMEWORK_TEXT);
      const problems = collectProblems(mutated);
      expect(
        problems,
        `删除必需契约事实「${fact}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('docs/framework.md「共享难度契约」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('fails when any contextual contract fact is deleted from its paragraph', () => {
    for (const context of REQUIRED_CONTEXTS) {
      for (const fact of context.facts) {
        const mutated = replaceParagraph(
          FRAMEWORK_TEXT,
          context.anchor,
          (paragraph) => paragraph.split(fact).join(''),
        );
        expect(
          mutated,
          `删除「${context.label}」段落中的「${fact}」后文档没有变化`,
        ).not.toBe(FRAMEWORK_TEXT);
        expect(
          collectProblems(mutated),
          `删除「${context.label}」段落中的必需事实「${fact}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(
              `「${context.label}」段落缺少上下文内容：${fact}`,
            ),
          ]),
        );
      }
    }
  });

  it('fails when any core contract fact is weakened instead of stated', () => {
    for (const { label, anchor, fact, weakened } of WEAKENED_FACTS) {
      const mutated = replaceParagraph(FRAMEWORK_TEXT, anchor, (paragraph) =>
        paragraph.replace(fact, weakened),
      );
      expect(
        mutated,
        `弱化「${label}」段落中的「${fact}」后文档没有变化`,
      ).not.toBe(FRAMEWORK_TEXT);
      expect(
        collectProblems(mutated),
        `弱化「${label}」段落中的必需事实「${fact}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `「${label}」段落缺少上下文内容：${fact}`,
          ),
        ]),
      );
    }
  });

  it('fails when one of the previously uncovered contract facts is deleted', () => {
    const previouslyUncovered = [
      '不修改或删除任何其它键',
      '随存档导出 / 导入逐字节往返',
      '不读写共享难度键',
      '无效幽灵不改动本地开局',
      '`normal` 与该游戏引擎默认配置逐项一致',
      '复用共享档位与 `parseDifficulty`',
      '非法输入不抛异常并回退 `normal`',
    ];
    for (const fact of previouslyUncovered) {
      const mutated = replaceSectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING, (body) =>
        body.split(fact).join(''),
      );
      expect(mutated, `删除「${fact}」后文档没有变化`).not.toBe(FRAMEWORK_TEXT);
      expect(
        collectProblems(mutated),
        `删除先前漏测的契约事实「${fact}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `docs/framework.md「共享难度契约」小节缺少必需内容：${fact}`,
          ),
        ]),
      );
    }
  });

  it('fails when the four-game parser claim is deleted while parseDifficulty remains elsewhere', () => {
    const mutated = replaceParagraph(
      FRAMEWORK_TEXT,
      '**四款游戏参数表**',
      (paragraph) =>
        paragraph.replace(
          '复用共享档位与 `parseDifficulty`，未知输入回退 `normal`',
          '各有参数表',
        ),
    );
    expect(mutated).not.toBe(FRAMEWORK_TEXT);
    expect(mutated).toContain('`parseDifficulty(value)`');
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          '「四款游戏参数表」段落缺少上下文内容：复用共享档位与 `parseDifficulty`',
        ),
      ]),
    );
  });

  it('fails when any stale 2048 lookup-difference claim returns', () => {
    for (const claim of FORBIDDEN_FACTS) {
      const mutated = replaceParagraph(
        FRAMEWORK_TEXT,
        '2048（`src/games/2048/difficulty.ts`）',
        (paragraph) => `${paragraph} ${claim}。`,
      );
      expect(mutated, `插入禁止声称「${claim}」后文档没有变化`).not.toBe(
        FRAMEWORK_TEXT,
      );
      expect(
        collectProblems(mutated),
        `插入禁止声称「${claim}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`不得声称：${claim}`),
        ]),
      );
    }
  });

  it('fails when the 2048 reuse statement is replaced by the old lookup difference', () => {
    const rewritten = replaceParagraph(
      FRAMEWORK_TEXT,
      '2048（`src/games/2048/difficulty.ts`）',
      (paragraph) =>
        paragraph
          .replace('复用共享档位与 `parseDifficulty`', '未导入共享 `parseDifficulty`')
          .replace('经共享解析选择档位', '直接按 `DIFFICULTY_CONFIGS[difficulty]` 查表')
          .replace(
            '非法输入不抛异常并回退 `normal`',
            '查表未命中时返回 `undefined`，不会回退 `normal`',
          ),
    );
    expect(rewritten).not.toBe(FRAMEWORK_TEXT);
    expect(collectProblems(rewritten)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          '「2048 参数说明」段落缺少上下文内容：复用共享档位与 `parseDifficulty`',
        ),
        expect.stringContaining(
          '「2048 参数说明」段落缺少上下文内容：经共享解析选择档位',
        ),
        expect.stringContaining(
          '「2048 参数说明」段落缺少上下文内容：非法输入不抛异常并回退 `normal`',
        ),
        expect.stringContaining(
          '「2048 参数说明」段落不得声称：未导入共享 `parseDifficulty`',
        ),
        expect.stringContaining(
          '「2048 参数说明」段落不得声称：查表未命中时返回 `undefined`',
        ),
        expect.stringContaining(
          '「2048 参数说明」段落不得声称：不会回退 `normal`',
        ),
      ]),
    );
  });

  it('fails when a required game parameter table row is deleted or changed', () => {
    const removedSnakeRow = replaceSectionBody(
      FRAMEWORK_TEXT,
      FRAMEWORK_HEADING,
      (body) => body.replace('| `easy` | 190 | 95 | 5 |', ''),
    );
    expect(removedSnakeRow).not.toBe(FRAMEWORK_TEXT);
    expect(collectProblems(removedSnakeRow)).toEqual(
      expect.arrayContaining([expect.stringContaining('贪食蛇参数表')]),
    );

    const changedBreakoutRow = replaceSectionBody(
      FRAMEWORK_TEXT,
      FRAMEWORK_HEADING,
      (body) =>
        body.replace(
          '| `hard` | 2 | 72 | 380 | 50 | 760 |',
          '| `hard` | 9 | 72 | 380 | 50 | 760 |',
        ),
    );
    expect(changedBreakoutRow).not.toBe(FRAMEWORK_TEXT);
    expect(collectProblems(changedBreakoutRow)).toEqual(
      expect.arrayContaining([expect.stringContaining('打砖块参数表')]),
    );
  });

  it('fails when any test coverage file is removed from the coverage map', () => {
    for (const file of COVERAGE_FILES) {
      const mutated = replaceSectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING, (body) =>
        body.split(file).join(''),
      );
      expect(mutated, `删除覆盖文件「${file}」后文档没有变化`).not.toBe(FRAMEWORK_TEXT);
      expect(
        collectProblems(mutated),
        `删除覆盖文件「${file}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('缺少测试覆盖文件'),
        ]),
      );
    }
  });

  it('fails when the README link is removed from the subsection', () => {
    const mutated = replaceSectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING, (body) =>
      body.replace(README_LINK, 'README'),
    );
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少必需内容')]),
    );
  });
});
