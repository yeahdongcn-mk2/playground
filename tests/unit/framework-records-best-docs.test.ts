import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BEST_SCORE_GAME_IDS,
  LEGACY_BEST_SCORE_KEYS,
  bestScoreStorageKey,
} from '../../src/share/best-scores';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
} from '../../src/share/difficulty';

/**
 * Structural guard for the「本机最高分」contract and the records / save-transfer
 * e2e coverage descriptions in `docs/framework.md`.
 *
 * The guard parses the owning section and the exact lines that carry each
 * claim instead of snapshotting the whole document: facts must stay in the
 * line that owns them, so moving a phrase elsewhere cannot hide a deleted
 * claim. Every required fact is individually removed from its owning line in
 * a mutation case, proving that deleting or weakening it fails the guard.
 * The live best-score constants and the page markup are cross-checked so a
 * source drift or a missing coverage file fails loudly too.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const SERVICES_HEADING = '## 9. 共享服务';
const SAVE_HEADING =
  '### 存档导出与导入（`src/share/save-file.ts` 与 `src/app/save-export.ts` / `src/app/save-import.ts`）';
const RECORDS_HEADING =
  '### 战绩册（`src/share/report-history.ts` 与 `src/app/records-page.ts`）';
const BEST_CONTRACT_HEADING = '### 分档最高分（`src/share/best-scores.ts`）';
const MOBILE_HEADING = '### 12.1 浏览器覆盖与真实 iOS 限制';

const RECORDS_BEST_ANCHOR = '- **本机最高分**';
const RECORDS_E2E_ANCHOR = '三套 Playwright 项目覆盖同一组流程：';
const SAVE_COVERAGE_ANCHOR = '- **覆盖**：`tests/unit/save-file.test.ts`';
const SAVE_E2E_ANCHOR = '- 存档导出 / 导入的三套入口只接线：';

/** Facts that must stay on the records「本机最高分」contract line. */
const RECORDS_BEST_FACTS = [
  '`#/records` 始终渲染「本机最高分」区',
  '战绩为空与非空都渲染',
  '贪食蛇',
  '俄罗斯方块',
  '2048',
  '打砖块',
  '简单',
  '普通',
  '困难',
  '12 个非负整数',
  '`records-best-<gameId>-<difficulty>`',
  'testid',
  '中文游戏名 / 档位标签',
  '`src/share/best-scores.ts`',
  '只读接口',
  '`readBestScores`',
  '普通档遵守旧键 `snake.highscore` / `2048.best` 回退',
  '取新旧较大值',
  '缺失、非法或负值显示 `0`',
  '不写入任何最高分键',
  '不读时钟',
  '不联网',
  '清空战绩只删除 `playground:v1:report.history`',
  '不影响最高分区',
  '四款游戏的最高分键',
  '导入成功后重绘最高分区',
] as const;

/** Facts that must stay on the records e2e coverage paragraph. */
const RECORDS_E2E_FACTS = [
  '`tests/e2e/records.spec.ts`',
  '`tests/e2e/records-record.spec.ts`',
  '`tests/e2e/records.mobile.spec.ts`',
  '`tests/e2e/records-record.mobile.spec.ts`',
  '`tests/e2e/records.mobile.webkit.spec.ts`',
  '`tests/e2e/records-record.mobile.webkit.spec.ts`',
  '`tests/e2e/records-cases.ts`',
  '`tests/e2e/records-record-cases.ts`',
  '`tests/e2e/records-page.ts`',
  '空战绩与非空战绩',
  '最高分区渲染',
  '12 个 `records-best-<gameId>-<difficulty>` 值',
  '中文游戏名 / 档位标签',
  '普通档旧键回退与新旧取大',
  '缺失 / 非法 / 负值显示 `0`',
  '320×640',
  '无横向滚动',
  '12 个值完整可读',
  '不与动作控件 / 战绩列表或空态重叠',
  '既有 CTA 触控高度 ≥44px',
  '清空战绩只删除 `report.history`',
  '不影响最高分区与最高分键',
  '刷新后保留',
  '零 fetch / XHR / WebSocket',
  '`tests/unit/framework-records-best-docs.test.ts`',
] as const;

/** Facts that must stay on the save section coverage bullet. */
const SAVE_COVERAGE_FACTS = [
  '`tests/e2e/save-transfer.spec.ts`',
  '`tests/e2e/save-transfer.mobile.spec.ts`',
  '`tests/e2e/save-transfer.mobile.webkit.spec.ts`',
  '`tests/e2e/save-transfer-cases.ts`',
  '旧档普通档回退',
  '12 个 `playground:v1:<gameId>.best.<difficulty>` 键导出',
  '全新上下文导入后键值逐字节一致',
  '12 个最高分值逐项还原',
  '仅含旧 `snake.highscore` / `2048.best` 的旧存档',
  '普通档回退其余档为 0',
  '非法 / 负值显示 0',
  '全程零 fetch / XHR / WebSocket',
] as const;

/** Facts that must stay on the save-transfer e2e coverage bullet. */
const SAVE_E2E_FACTS = [
  '`tests/e2e/save-transfer.spec.ts`',
  '`tests/e2e/save-transfer.mobile.spec.ts`',
  '`tests/e2e/save-transfer.mobile.webkit.spec.ts`',
  '`tests/e2e/save-transfer-cases.ts`',
  '`defineSaveTransferCases()`',
  '12 个 `playground:v1:<gameId>.best.<difficulty>` 键',
  '导出 `keys` 包含这 12 个分档键',
  '键值逐字节一致',
  '全新空上下文导入',
  '12 个 `records-best-<gameId>-<difficulty>` 值逐项还原',
  '仅含旧 `snake.highscore` / `2048.best` 的旧存档',
  '只有普通档回退到旧值、其余档为 0',
  '俄罗斯方块与打砖块三档均为 0',
  '非法 / 负值存档',
  '12 个最高分值全部显示 0',
  '损坏 / 越界文件被拒绝且 storage 不变',
  '全程零 fetch / XHR / WebSocket',
] as const;

/** Facts that must stay inside the 「分档最高分」 contract subsection. */
const BEST_CONTRACT_FACTS = [
  '四款难度游戏（贪食蛇 `snake`、俄罗斯方块 `tetris`、2048 `2048`、打砖块 `breakout`）',
  '简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档',
  '纯模块 `src/share/best-scores.ts`',
  '`src/share/best-scores.ts` 只提供键名与只读读取 / 解析',
  '所有写入统一走异步、Web Locks 串行化的 `src/share/best-score-lock.ts`',
  '12 个分档键（4 游戏 × 3 档）',
  '`playground:v1:<gameId>.best.<difficulty>`',
  '`bestScoreStorageKey(gameId, difficulty)` 返回 `<gameId>.best.<difficulty>`',
  '旧单值键 `snake.highscore` / `2048.best`',
  '`LEGACY_BEST_SCORE_KEYS`',
  '只归普通档',
  '取新键与旧键的较大值',
  '简单 / 困难档从不读取旧键',
  '俄罗斯方块与打砖块没有旧键',
  '旧键只读',
  '从不写入或删除它',
  '`readBestScore` / `readBestScores`',
  '非负安全整数的规范十进制字符串',
  '回退 `0`',
  '从不抛异常',
  '`#/records` 的「本机最高分」区只调用只读接口',
  '`recordBestScore(storage, gameId, difficulty, score, options?)`',
  '返回 `Promise<boolean>`',
  '可选第五参数 `options`',
  '严格大于当前档已有最高分',
  '相等或更低不写',
  '非法输入（游戏 / 档位 / 分数）或存储不可用 / 写入失败解析为 `false` 且不抛异常',
  '写入后回读校验',
  '不写入或删除旧键',
  '不改其它档位、难度偏好或其它键',
  '无 Web Locks（`navigator.locks` 不可用）或锁请求失败时降级为 lock-free 写入',
  '通过 `getBestScoreLockStatus` / `subscribeBestScoreLockStatus` / `onFallback` 可观测',
  '进入、切档、重开与刷新都按当前档读取最高分',
  '只有本局得分严格超过当前档已有最高分',
  '「新纪录！」',
  '「这局刷新了你的最高分。」',
  '平过或未超过当前档纪录不算新纪录',
  '跨标签页同步时较高的已存纪录优先',
  '存储不可用时仍按内存纪录更新 HUD 与新纪录文案',
  '`start.config.difficulty`',
  '挑战为链接档位，每日固定 `normal`',
  '最高分的读取与写入归属该档',
  '不覆盖本地难度偏好',
  '玩家在对局中显式切档仍按共享难度契约写入偏好并切换到该档最高分',
  '只导入 `StorageService` 类型、`DIFFICULTY_TIERS` 与 `isCount`',
  '不读时钟、随机数、DOM、引擎或网络',
  '`src/share/best-scores.test.ts`',
  '写入语义由 `src/share/best-score-lock.test.ts` 覆盖',
  '`src/games/snake/snake-view.test.ts`',
  '`src/games/tetris/tetris-view.test.ts`',
  '`src/games/2048/view.test.ts`',
  '`src/games/breakout/view.test.ts`',
  '`src/games/breakout/challenge-start.test.ts`',
  '`tests/e2e/snake.spec.ts`',
  '`tests/e2e/tetris.spec.ts`',
  '`tests/e2e/2048.spec.ts`',
  '`tests/e2e/breakout.spec.ts`',
  '`tests/e2e/snake-mobile-cases.ts`',
  '`tests/e2e/tetris-mobile-cases.ts`',
  '`tests/e2e/2048-mobile-cases.ts`',
  '`tests/e2e/breakout-mobile-cases.ts`',
  '`tests/e2e/records-cases.ts` 与 `tests/e2e/save-transfer-cases.ts`',
  '12 个分档键的只读战绩册展示与存档往返',
] as const;

/** Old synchronous-write claims that must not return to the subsection. */
const FORBIDDEN_BEST_CONTRACT_FACTS = [
  '`recordBestScore(storage, gameId, difficulty, score)`',
  '`src/share/best-scores.test.ts` 覆盖键名、旧键映射、读取 / 写入语义',
] as const;

/** Existing records-history claims that the edit must not delete. */
const RECORDS_EXISTING_FACTS = [
  '`playground:v1:report.history`',
  '`REPORT_HISTORY_LIMIT`（30）',
  '`sameCard`',
  '`ReportHistory.clear`',
  '`encodeReportLink` / `reportHref`',
  '只显示空态与返回大厅',
] as const;

/** Files the documented coverage map names; each must exist. */
const COVERAGE_FILES = [
  'src/share/best-scores.ts',
  'src/share/best-score-lock.ts',
  'src/share/best-scores.test.ts',
  'src/share/best-score-lock.test.ts',
  'src/app/records-page.ts',
  'src/games/snake/snake-view.test.ts',
  'src/games/tetris/tetris-view.test.ts',
  'src/games/2048/view.test.ts',
  'src/games/breakout/view.test.ts',
  'src/games/breakout/challenge-start.test.ts',
  'tests/unit/framework-records-best-docs.test.ts',
  'tests/e2e/snake.spec.ts',
  'tests/e2e/tetris.spec.ts',
  'tests/e2e/2048.spec.ts',
  'tests/e2e/breakout.spec.ts',
  'tests/e2e/snake-mobile-cases.ts',
  'tests/e2e/tetris-mobile-cases.ts',
  'tests/e2e/2048-mobile-cases.ts',
  'tests/e2e/breakout-mobile-cases.ts',
  'tests/e2e/records.spec.ts',
  'tests/e2e/records-record.spec.ts',
  'tests/e2e/records.mobile.spec.ts',
  'tests/e2e/records-record.mobile.spec.ts',
  'tests/e2e/records.mobile.webkit.spec.ts',
  'tests/e2e/records-record.mobile.webkit.spec.ts',
  'tests/e2e/records-cases.ts',
  'tests/e2e/records-record-cases.ts',
  'tests/e2e/records-page.ts',
  'tests/e2e/save-transfer.spec.ts',
  'tests/e2e/save-transfer.mobile.spec.ts',
  'tests/e2e/save-transfer.mobile.webkit.spec.ts',
  'tests/e2e/save-transfer-cases.ts',
  'tests/e2e/save-import-a11y.spec.ts',
  'tests/e2e/save-import-a11y.mobile.spec.ts',
  'tests/e2e/save-import-a11y-helpers.ts',
] as const;

interface LineHit {
  readonly index: number;
  readonly text: string;
}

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

/** Find the first line inside one section that starts with `anchor`. */
function findAnchorLine(
  text: string,
  heading: string,
  anchor: string,
): LineHit | null {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    return null;
  }
  const level = headingLevel(heading);
  if (level === null) {
    return null;
  }
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const candidate = headingLevel(line);
    if (candidate !== null && candidate <= level) {
      return null;
    }
    if (line.trim().startsWith(anchor)) {
      return { index, text: line };
    }
  }
  return null;
}

/** Replace the one line inside `heading` that starts with `anchor`. */
function replaceAnchorLine(
  text: string,
  heading: string,
  anchor: string,
  mutate: (line: string) => string,
): string {
  const hit = findAnchorLine(text, heading, anchor);
  if (hit === null) {
    throw new Error(`docs/framework.md is missing line ${anchor} in ${heading}`);
  }
  const lines = text.split(/\r?\n/u);
  lines[hit.index] = mutate(hit.text);
  return lines.join('\n');
}

/**
 * Remove `fact` only from the first line of one subsection that contains it.
 * This keeps the mutation scoped to the line that owns the claim so a moved
 * copy cannot hide a deleted fact.
 */
function removeFactFromOwnedLine(
  text: string,
  heading: string,
  fact: string,
): string {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    throw new Error(`docs/framework.md is missing ${heading}`);
  }
  const level = headingLevel(heading);
  if (level === null) {
    throw new Error(`invalid heading ${heading}`);
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  for (let index = start + 1; index < end; index += 1) {
    const line = lines[index] ?? '';
    if (line.includes(fact)) {
      lines[index] = line.split(fact).join('');
      return lines.join('\n');
    }
  }
  throw new Error(`docs/framework.md is missing "${fact}" in ${heading}`);
}

/** Collect every problem in the guarded records / save-transfer documentation. */
function collectProblems(framework: string): string[] {
  const problems: string[] = [];

  const headingCount = framework
    .split(/\r?\n/u)
    .filter((line) => line.trim() === RECORDS_HEADING).length;
  if (headingCount !== 1) {
    problems.push(
      `docs/framework.md 应恰好有一个「${RECORDS_HEADING}」标题，实际 ${headingCount} 个`,
    );
  }

  const services = sectionBody(framework, SERVICES_HEADING);
  if (services === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else if (!services.includes(RECORDS_HEADING)) {
    problems.push('docs/framework.md「战绩册」小节必须位于第 9 节「共享服务」内');
  }

  const bestContractHeadingCount = framework
    .split(/\r?\n/u)
    .filter((line) => line.trim() === BEST_CONTRACT_HEADING).length;
  if (bestContractHeadingCount !== 1) {
    problems.push(
      `docs/framework.md 应恰好有一个「${BEST_CONTRACT_HEADING}」标题，实际 ${bestContractHeadingCount} 个`,
    );
  }
  if (services !== null && !services.includes(BEST_CONTRACT_HEADING)) {
    problems.push('docs/framework.md「分档最高分」小节必须位于第 9 节「共享服务」内');
  }
  const bestContract = sectionBody(framework, BEST_CONTRACT_HEADING);
  if (bestContract === null) {
    problems.push('docs/framework.md 缺少「分档最高分」小节');
  } else {
    for (const fact of BEST_CONTRACT_FACTS) {
      if (!bestContract.includes(fact)) {
        problems.push(`docs/framework.md「分档最高分」小节缺少必需内容：${fact}`);
      }
    }
    for (const forbidden of FORBIDDEN_BEST_CONTRACT_FACTS) {
      if (bestContract.includes(forbidden)) {
        problems.push(
          `docs/framework.md「分档最高分」小节仍包含旧同步写表述：${forbidden}`,
        );
      }
    }
  }

  const records = sectionBody(framework, RECORDS_HEADING);
  if (records === null) {
    problems.push('docs/framework.md 缺少「战绩册」小节');
  } else {
    for (const fact of RECORDS_EXISTING_FACTS) {
      if (!records.includes(fact)) {
        problems.push(`docs/framework.md「战绩册」小节缺少既有内容：${fact}`);
      }
    }
  }

  const checkFacts = (
    label: string,
    line: LineHit | null,
    anchor: string,
    facts: readonly string[],
  ): void => {
    if (line === null) {
      problems.push(`docs/framework.md 缺少以「${anchor}」开头的${label}`);
      return;
    }
    for (const fact of facts) {
      if (!line.text.includes(fact)) {
        problems.push(`docs/framework.md${label}缺少必需内容：${fact}`);
      }
    }
  };

  checkFacts(
    '「本机最高分」契约行',
    findAnchorLine(framework, RECORDS_HEADING, RECORDS_BEST_ANCHOR),
    RECORDS_BEST_ANCHOR,
    RECORDS_BEST_FACTS,
  );
  checkFacts(
    '战绩册 e2e 覆盖描述',
    findAnchorLine(framework, RECORDS_HEADING, RECORDS_E2E_ANCHOR),
    RECORDS_E2E_ANCHOR,
    RECORDS_E2E_FACTS,
  );
  checkFacts(
    '存档导出 / 导入覆盖说明',
    findAnchorLine(framework, SAVE_HEADING, SAVE_COVERAGE_ANCHOR),
    SAVE_COVERAGE_ANCHOR,
    SAVE_COVERAGE_FACTS,
  );
  checkFacts(
    '存档导出 / 导入 e2e 覆盖描述',
    findAnchorLine(framework, MOBILE_HEADING, SAVE_E2E_ANCHOR),
    SAVE_E2E_ANCHOR,
    SAVE_E2E_FACTS,
  );

  for (const file of COVERAGE_FILES) {
    if (!existsSync(join(ROOT, file))) {
      problems.push(`文档覆盖说明引用了不存在的文件：${file}`);
    }
  }

  return problems;
}

const FRAMEWORK = read('docs/framework.md');

describe('framework records best-score documentation guard', () => {
  it('contains the complete「本机最高分」contract and e2e coverage descriptions', () => {
    expect(collectProblems(FRAMEWORK)).toEqual([]);
  });

  it('pins the documented games, tiers, test ids and legacy keys to the live contract', () => {
    expect([...BEST_SCORE_GAME_IDS]).toEqual([
      'snake',
      'tetris',
      '2048',
      'breakout',
    ]);
    expect([...DIFFICULTY_TIERS]).toEqual(['easy', 'normal', 'hard']);
    expect({ ...DIFFICULTY_LABELS }).toEqual({
      easy: '简单',
      normal: '普通',
      hard: '困难',
    });
    expect({ ...LEGACY_BEST_SCORE_KEYS }).toEqual({
      snake: 'snake.highscore',
      '2048': '2048.best',
    });

    const bestLine = findAnchorLine(
      FRAMEWORK,
      RECORDS_HEADING,
      RECORDS_BEST_ANCHOR,
    );
    if (bestLine === null) {
      throw new Error('missing the records best-score contract line');
    }
    for (const gameTitle of ['贪食蛇', '俄罗斯方块', '2048', '打砖块']) {
      expect(bestLine.text).toContain(gameTitle);
    }
    for (const tierLabel of Object.values(DIFFICULTY_LABELS)) {
      expect(bestLine.text).toContain(tierLabel);
    }
    for (const gameId of BEST_SCORE_GAME_IDS) {
      for (const difficulty of DIFFICULTY_TIERS) {
        expect(bestScoreStorageKey(gameId, difficulty)).toBe(
          `${gameId}.best.${difficulty}`,
        );
        expect(bestLine.text).toContain('records-best-<gameId>-<difficulty>');
      }
    }

    const contract = sectionBody(FRAMEWORK, BEST_CONTRACT_HEADING);
    if (contract === null) {
      throw new Error('missing the per-difficulty best-score contract subsection');
    }
    for (const gameTitle of ['贪食蛇', '俄罗斯方块', '2048', '打砖块']) {
      expect(contract).toContain(gameTitle);
    }
    for (const tierLabel of Object.values(DIFFICULTY_LABELS)) {
      expect(contract).toContain(tierLabel);
    }
    for (const legacyKey of Object.values(LEGACY_BEST_SCORE_KEYS)) {
      expect(contract).toContain(legacyKey);
    }
    for (const gameId of BEST_SCORE_GAME_IDS) {
      expect(contract).toContain(`\`${gameId}\``);
    }
    expect(contract).toContain('`playground:v1:<gameId>.best.<difficulty>`');

    const bestSource = read('src/share/best-scores.ts');
    expect(bestSource).toContain('export function readBestScores(');
    expect(bestSource).not.toMatch(/\brecordBestScore\b/);
    const lockSource = read('src/share/best-score-lock.ts');
    expect(lockSource).toContain('export async function recordBestScore(');
    expect(lockSource).toContain('): Promise<boolean>');
    expect(lockSource).toContain('options: BestScoreLockOptions = {}');
    const pageSource = read('src/app/records-page.ts');
    expect(pageSource).toContain('readBestScores(storage, gameId)');
    expect(pageSource).toContain(
      'data-testid="records-best-${gameId}-${difficulty}"',
    );
    expect(pageSource).toContain('本机最高分');
  });

  it('fails when the records subsection heading is removed or relocated', () => {
    const removed = FRAMEWORK.split(RECORDS_HEADING).join('');
    expect(
      collectProblems(removed).some((problem) =>
        problem.includes('「战绩册」小节'),
      ),
    ).toBe(true);

    const relocated = FRAMEWORK.replace(
      RECORDS_HEADING,
      '### 战绩册（移出共享服务）',
    ).replace(
      '## 10. 新增一个 2D 游戏',
      `## 10. 新增一个 2D 游戏\n\n${RECORDS_HEADING}`,
    );
    expect(
      collectProblems(relocated).some((problem) =>
        problem.includes('必须位于第 9 节'),
      ),
    ).toBe(true);

    const removedContract = FRAMEWORK.split(BEST_CONTRACT_HEADING).join('');
    expect(
      collectProblems(removedContract).some((problem) =>
        problem.includes('「分档最高分」小节'),
      ),
    ).toBe(true);

    const relocatedContract = FRAMEWORK.replace(
      BEST_CONTRACT_HEADING,
      '### 分档最高分（移出共享服务）',
    ).replace(
      '## 10. 新增一个 2D 游戏',
      `## 10. 新增一个 2D 游戏\n\n${BEST_CONTRACT_HEADING}`,
    );
    expect(
      collectProblems(relocatedContract).some((problem) =>
        problem.includes('「分档最高分」小节必须位于第 9 节'),
      ),
    ).toBe(true);
  });

  it('fails when any required contract fact is deleted from its owning line', () => {
    const cases: readonly [string, string, string, readonly string[]][] = [
      ['本机最高分', RECORDS_HEADING, RECORDS_BEST_ANCHOR, RECORDS_BEST_FACTS],
      ['records e2e', RECORDS_HEADING, RECORDS_E2E_ANCHOR, RECORDS_E2E_FACTS],
      [
        'save coverage',
        SAVE_HEADING,
        SAVE_COVERAGE_ANCHOR,
        SAVE_COVERAGE_FACTS,
      ],
      ['save e2e', MOBILE_HEADING, SAVE_E2E_ANCHOR, SAVE_E2E_FACTS],
    ];

    for (const [label, heading, anchor, facts] of cases) {
      for (const fact of facts) {
        const mutated = replaceAnchorLine(FRAMEWORK, heading, anchor, (line) =>
          line.split(fact).join(''),
        );
        expect(
          collectProblems(mutated),
          `${label} deleting "${fact}" must fail the guard`,
        ).not.toEqual([]);
      }
    }

    const contract = sectionBody(FRAMEWORK, BEST_CONTRACT_HEADING);
    if (contract === null) {
      throw new Error('missing the per-difficulty best-score contract subsection');
    }
    for (const fact of BEST_CONTRACT_FACTS) {
      const mutated = removeFactFromOwnedLine(
        FRAMEWORK,
        BEST_CONTRACT_HEADING,
        fact,
      );
      expect(
        collectProblems(mutated).some(
          (problem) =>
            problem.includes('「分档最高分」小节缺少必需内容') &&
            problem.includes(fact),
        ),
        `best-score contract deleting "${fact}" from its owning line must fail the guard`,
      ).toBe(true);
    }
  });

  it('fails when a required line is removed entirely', () => {
    const cases: readonly [string, string, string][] = [
      ['本机最高分', RECORDS_HEADING, RECORDS_BEST_ANCHOR],
      ['records e2e', RECORDS_HEADING, RECORDS_E2E_ANCHOR],
      ['save coverage', SAVE_HEADING, SAVE_COVERAGE_ANCHOR],
      ['save e2e', MOBILE_HEADING, SAVE_E2E_ANCHOR],
    ];

    for (const [label, heading, anchor] of cases) {
      const mutated = replaceAnchorLine(
        FRAMEWORK,
        heading,
        anchor,
        () => '',
      );
      expect(
        collectProblems(mutated),
        `removing the ${label} line must fail the guard`,
      ).not.toEqual([]);
    }
  });

  it('fails when a fact is moved out of its owning line but kept elsewhere', () => {
    const fact = '`readBestScores`';
    const moved = replaceAnchorLine(
      FRAMEWORK,
      RECORDS_HEADING,
      RECORDS_BEST_ANCHOR,
      (line) => line.split(fact).join(''),
    );
    const withElsewhere = replaceAnchorLine(
      moved,
      RECORDS_HEADING,
      RECORDS_E2E_ANCHOR,
      (line) => `${line}${fact}`,
    );
    expect(withElsewhere).toContain(fact);
    const problems = collectProblems(withElsewhere);
    expect(
      problems.some(
        (problem) =>
          problem.includes('「本机最高分」契约行') &&
          problem.includes(fact),
      ),
    ).toBe(true);
  });

  it('keeps the existing records-history claims in the subsection', () => {
    const records = sectionBody(FRAMEWORK, RECORDS_HEADING);
    if (records === null) {
      throw new Error('missing the records subsection');
    }
    for (const fact of RECORDS_EXISTING_FACTS) {
      expect(records).toContain(fact);
      const mutated = FRAMEWORK.replace(records, records.split(fact).join(''));
      expect(
        collectProblems(mutated).some((problem) =>
          problem.includes('缺少既有内容'),
        ),
        `deleting existing fact "${fact}" must fail the guard`,
      ).toBe(true);
    }
  });

  it('reports missing coverage files named by the guarded paragraphs', () => {
    const problems = collectProblems(FRAMEWORK);
    expect(problems.filter((problem) => problem.includes('不存在的文件'))).toEqual(
      [],
    );
  });
});
