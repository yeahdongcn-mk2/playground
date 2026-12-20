import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { games } from '../../src/games/registry';

/**
 * Structural guard for the unfinished-round resume docs and the three-project
 * cross-mode e2e wiring (Issue #1571).
 *
 * README.md owns the player-facing 「续玩未完成的一局」 section and the
 * 「已知限制」 additions; docs/framework.md owns the snapshot contract in
 * section 9. Both are parsed by heading, and every required fact is pinned to
 * a keyword (or a line in the known-limitations list). The mutation tests at
 * the bottom delete each required fragment and prove the guard fails, so a
 * later docs edit cannot silently drop one of the contract facts. The e2e
 * wiring checks pin the shared helper and the shared case modules on all
 * three browser projects without adding skips.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const README_HEADING = '## 续玩未完成的一局';
const README_LIMITS_HEADING = '## 已知限制';
const README_COMMANDS_HEADING = '## 命令';

const FRAMEWORK_SERVICES_HEADING = '## 9. 共享服务';
const FRAMEWORK_HEADING = '### 续玩快照契约（`src/share/run-save.ts` 与六款游戏视图）';

const README_KEYWORDS = [
  '六款完整游戏（贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞）',
  '`playground:v1:<gameId>.run`',
  '「继续上一局」与「重新开始」',
  '每日一局只在当天可续',
  '`?daily=<YYYY-MM-DD>`',
  '日期与快照信封里的日期一致',
  '不会改写或删除原来的每日快照',
  '挑战链接 `?challenge=` 与镇煞幽灵回放 `?ghost=` 不读取、不写入、不删除任何 `.run` 键',
  '结算（胜利 / 失败 / 无路可走）、重新开始',
  '切换难度档位都会清除当前游戏的未完成快照',
  '清除只影响本游戏自己的 `.run` 键',
  '损坏或不合法的快照在下次进入时只删除本游戏这个键',
  '其它 `playground:v1:` 键保持不变',
  '「导出存档 / 导入存档」整份往返',
  'docs/framework.md',
  '「续玩快照契约」小节',
] as const;

const README_LIMIT_KEYWORDS = [
  '每款完整游戏只保留一份未完成对局',
  '续玩快照只保存在当前浏览器本机，不跨设备自动同步',
  '「导出存档 / 导入存档」手动往返',
] as const;

const FRAMEWORK_KEYWORDS = [
  '`RUN_SAVE_GAME_IDS`',
  '`snake`、`tetris`、`2048`、`breakout`、`minesweeper`、`zhen-sha`',
  '`playground:v1:<gameId>.run`',
  '`runSaveStorageKey(gameId)`',
  "`{ version: 1, gameId, mode: 'normal' | 'daily', daily?: 'YYYY-MM-DD', savedAt, state }`",
  '`RUN_SAVE_VERSION = 1`',
  '`mode` 只接受 `normal` / `daily`',
  '`RUN_SAVE_MAX_BYTES`',
  '65536',
  '`validateState`',
  '`runSaveModeForStart(start)`',
  '任何带 `challenge` 或 `ghost` 的开局返回 `null`',
  '模式或日期与已存信封不一致时返回 `null` 且**不删除**该键',
  '非法 JSON',
  '只删除被请求的 `<gameId>.run` 键',
  '逐字节保持不变',
  '模式 / 日期匹配检查发生在 `validateState` 之前',
  '写入自己的 `<gameId>.run`',
  '结算（胜利 / 失败 / 无路可走）清除本键',
  '贪食蛇、俄罗斯方块、2048 与打砖块切换难度档位也会清除本游戏的未完成快照',
  '挑战链接 `?challenge=` 与镇煞幽灵回放 `?ghost=` 不进入续玩契约',
  '每日一局只有 `?daily=<当天且与快照日期一致>` 才可继续',
  '随存档导出 / 导入原样往返',
  '不跨设备自动同步',
  '`tests/e2e/resume-cross-mode.ts`',
  '六款游戏均在三个项目断言',
  '损坏 `.run` 自愈只删本键',
  '`?daily=<不匹配日期>` 不显示续玩入口、不改写也不删除已存每日信封',
  '[README.md](../README.md)',
] as const;

const RESUME_GAME_IDS = [
  '2048',
  'breakout',
  'minesweeper',
  'snake',
  'tetris',
  'zhen-sha',
] as const;

const DEFINE_NAMES: Readonly<Record<(typeof RESUME_GAME_IDS)[number], string>> = {
  '2048': 'define2048ResumeCases',
  breakout: 'defineBreakoutResumeCases',
  minesweeper: 'defineMinesweeperResumeCases',
  snake: 'defineSnakeResumeCases',
  tetris: 'defineTetrisResumeCases',
  'zhen-sha': 'defineZhenShaResumeCases',
};

const SHARED_CASE_TESTS = [
  "test('challenge rounds never read, write or delete any run key'",
  "test('corrupt run snapshots self-heal only the game run key'",
  "test('a mismatched daily link neither resumes nor rewrites the stored run key'",
] as const;

const SHARED_HELPER_EXPORTS = [
  'prepareResumeStorage',
  'installRunKeyAudit',
  'readRunKeyAudit',
  'stopRunKeyAudit',
  'snapshotPlaygroundStorage',
  'expectNoResumeEntry',
  'expectResumeGameMounted',
  'withoutStorageKey',
  'asDailyRunEnvelope',
  'verifyResumeDailyDates',
  'RESUME_RUN_KEYS',
] as const;

function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

/** Body of one heading-delimited section, excluding the heading itself. */
function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/);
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
  const lines = text.split(/\r?\n/);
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
  return [
    ...lines.slice(0, start + 1),
    replace(body),
    ...lines.slice(end),
  ].join('\n');
}

/** Remove one section (heading and body) from a document. */
function removeSection(text: string, heading: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    throw new Error(`找不到小节：${heading}`);
  }
  const level = headingLevel(heading);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (level !== null && candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return [...lines.slice(0, start), ...lines.slice(end)].join('\n');
}

function headingCount(text: string, heading: string): number {
  return text
    .split(/\r?\n/u)
    .filter((line) => line.trim() === heading).length;
}

/** Collect every documentation problem in README.md and docs/framework.md. */
function collectDocProblems(readme: string, framework: string): string[] {
  const problems: string[] = [];
  const readmeBody = sectionBody(readme, README_HEADING);
  if (readmeBody === null) {
    problems.push(`README.md 缺少「${README_HEADING}」小节`);
  } else if (readmeBody.length === 0) {
    problems.push('README.md「续玩未完成的一局」小节正文为空');
  } else {
    for (const keyword of README_KEYWORDS) {
      if (!readmeBody.includes(keyword)) {
        problems.push(`README.md「续玩未完成的一局」小节缺少必需内容：${keyword}`);
      }
    }
  }

  const limitsBody = sectionBody(readme, README_LIMITS_HEADING);
  if (limitsBody === null) {
    problems.push(`README.md 缺少「${README_LIMITS_HEADING}」小节`);
  } else {
    for (const keyword of README_LIMIT_KEYWORDS) {
      if (!limitsBody.includes(keyword)) {
        problems.push(`README.md「已知限制」缺少必需内容：${keyword}`);
      }
    }
  }

  const frameworkBody = sectionBody(framework, FRAMEWORK_HEADING);
  if (frameworkBody === null) {
    problems.push(`docs/framework.md 缺少「${FRAMEWORK_HEADING}」小节`);
  } else {
    if (frameworkBody.length === 0) {
      problems.push('docs/framework.md「续玩快照契约」小节正文为空');
    }
    const frameworkSection = `${FRAMEWORK_HEADING}\n${frameworkBody}`;
    for (const keyword of FRAMEWORK_KEYWORDS) {
      if (!frameworkSection.includes(keyword)) {
        problems.push(`docs/framework.md「续玩快照契约」小节缺少必需内容：${keyword}`);
      }
    }
  }
  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');
const FRAMEWORK_TEXT = readFileSync(FRAMEWORK_PATH, 'utf8');

describe('续玩快照文档契约守卫', () => {
  it('README 与 docs/framework.md 都包含完整的续玩契约与已知限制', () => {
    expect(collectDocProblems(README_TEXT, FRAMEWORK_TEXT)).toEqual([]);
  });

  it('README 在成就墙与命令之间新增续玩小节且标题唯一', () => {
    const achievements = README_TEXT.indexOf('## 成就墙');
    const resume = README_TEXT.indexOf(README_HEADING);
    const commands = README_TEXT.indexOf(README_COMMANDS_HEADING);
    expect(achievements).toBeGreaterThanOrEqual(0);
    expect(resume).toBeGreaterThan(achievements);
    expect(commands).toBeGreaterThan(resume);
    expect(headingCount(README_TEXT, README_HEADING)).toBe(1);
  });

  it('framework 第 9 节在每日一局之后新增续玩快照契约小节且标题唯一', () => {
    const services = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_SERVICES_HEADING);
    expect(services).not.toBeNull();
    const text = services ?? '';
    const daily = text.indexOf('### 每日一局');
    const resume = text.indexOf(FRAMEWORK_HEADING);
    expect(daily).toBeGreaterThanOrEqual(0);
    expect(resume).toBeGreaterThan(daily);
    expect(headingCount(FRAMEWORK_TEXT, FRAMEWORK_HEADING)).toBe(1);
  });

  it('README 与 framework 的续玩小节互相链接且目标存在', () => {
    const readmeSection = sectionBody(README_TEXT, README_HEADING) ?? '';
    expect(readmeSection).toContain('docs/framework.md');
    expect(readmeSection).toContain('「续玩快照契约」小节');
    expect(existsSync(join(ROOT, 'docs', 'framework.md'))).toBe(true);

    const frameworkSection = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING) ?? '';
    expect(frameworkSection).toContain('[README.md](../README.md)');
    expect(frameworkSection).toContain('「续玩未完成的一局」小节');
    expect(existsSync(join(ROOT, 'README.md'))).toBe(true);
  });

  it('删掉 README 或 framework 的续玩小节后守卫失败', () => {
    const withoutReadme = collectDocProblems(
      removeSection(README_TEXT, README_HEADING),
      FRAMEWORK_TEXT,
    );
    expect(withoutReadme).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`README.md 缺少「${README_HEADING}」小节`),
      ]),
    );

    const withoutFramework = collectDocProblems(
      README_TEXT,
      removeSection(FRAMEWORK_TEXT, FRAMEWORK_HEADING),
    );
    expect(withoutFramework).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`docs/framework.md 缺少「${FRAMEWORK_HEADING}」小节`),
      ]),
    );
  });

  it('逐项删除 README 续玩小节的必需关键词后守卫都会失败', () => {
    for (const keyword of README_KEYWORDS) {
      const mutated = replaceSectionBody(README_TEXT, README_HEADING, (body) =>
        body.split(keyword).join(''),
      );
      const problems = collectDocProblems(mutated, FRAMEWORK_TEXT);
      expect(problems, `删除 README 关键词「${keyword}」后守卫没有失败`).toEqual(
        expect.arrayContaining([
          expect.stringContaining('README.md「续玩未完成的一局」小节缺少必需内容'),
        ]),
      );
    }
  });

  it('逐项删除 README 已知限制的续玩条目后守卫都会失败', () => {
    for (const keyword of README_LIMIT_KEYWORDS) {
      const mutated = replaceSectionBody(README_TEXT, README_LIMITS_HEADING, (body) =>
        body.split(keyword).join(''),
      );
      const problems = collectDocProblems(mutated, FRAMEWORK_TEXT);
      expect(problems, `删除已知限制「${keyword}」后守卫没有失败`).toEqual(
        expect.arrayContaining([
          expect.stringContaining('README.md「已知限制」缺少必需内容'),
        ]),
      );
    }
  });

  it('逐项删除 framework 续玩契约的必需关键词后守卫都会失败', () => {
    for (const keyword of FRAMEWORK_KEYWORDS) {
      const mutated = replaceSectionBody(FRAMEWORK_TEXT, FRAMEWORK_HEADING, (body) =>
        body.split(keyword).join(''),
      );
      const problems = collectDocProblems(README_TEXT, mutated);
      expect(problems, `删除 framework 关键词「${keyword}」后守卫没有失败`).toEqual(
        expect.arrayContaining([
          expect.stringContaining('docs/framework.md「续玩快照契约」小节缺少必需内容'),
        ]),
      );
    }
  });
});

describe('续玩跨模式 e2e 三端接线守卫', () => {
  const registryIds = games
    .filter((game) => game.meta.id !== 'blank')
    .map((game) => game.meta.id)
    .sort();
  const resumeIds: readonly string[] = RESUME_GAME_IDS;

  it('六款完整游戏与 e2e 续玩模块一一对应且共享 helper 导出审计原语', () => {
    expect(registryIds).toEqual(resumeIds);
    const helperPath = join(ROOT, 'tests', 'e2e', 'resume-cross-mode.ts');
    expect(existsSync(helperPath)).toBe(true);
    const helper = readFileSync(helperPath, 'utf8');
    for (const exported of SHARED_HELPER_EXPORTS) {
      expect(helper, `resume-cross-mode.ts missing ${exported}`).toMatch(
        new RegExp(`export (?:async )?(?:function|const) ${exported}\\b`, 'u'),
      );
    }
    expect(helper).toContain("snake: 'playground:v1:snake.run'");
    expect(helper).toContain("'zhen-sha': 'playground:v1:zhen-sha.run'");
    expect(helper).toContain('localStorage');
  });

  it('每款游戏的共享续玩模块覆盖挑战、坏快照自愈与每日日期不匹配', () => {
    for (const gameId of RESUME_GAME_IDS) {
      const modulePath = join(ROOT, 'tests', 'e2e', `${gameId}-resume-cases.ts`);
      expect(existsSync(modulePath), `missing ${modulePath}`).toBe(true);
      const source = readFileSync(modulePath, 'utf8');
      expect(source, `${gameId} must import shared helper`).toContain(
        "from './resume-cross-mode'",
      );
      for (const required of SHARED_CASE_TESTS) {
        expect(source, `${gameId} resume module missing ${required}`).toContain(
          required,
        );
      }
      for (const audit of [
        'installRunKeyAudit',
        'readRunKeyAudit',
        'prepareResumeStorage',
        'expectNoResumeEntry',
        'withoutStorageKey',
      ]) {
        expect(source, `${gameId} resume module missing ${audit}`).toContain(audit);
      }
      expect(
        source.includes('snapshotStorage') ||
          source.includes('snapshotPlaygroundStorage'),
        `${gameId} resume module must compare storage snapshots`,
      ).toBe(true);
      expect(source).not.toMatch(/\b(?:test|describe)\.(?:skip|fixme|only)\b/u);
    }
    const zhenSha = readFileSync(
      join(ROOT, 'tests', 'e2e', 'zhen-sha-resume-cases.ts'),
      'utf8',
    );
    expect(zhenSha).toContain(
      "test('ghost replays never read, write or delete any run key'",
    );
    expect(zhenSha).toContain('resumeGhostPath');
  });

  it('桌面 Chromium、Pixel 7 与 mobile-webkit 的 18 个入口只接线共享续玩模块', () => {
    for (const gameId of RESUME_GAME_IDS) {
      const defineName = DEFINE_NAMES[gameId];
      for (const suffix of ['.spec.ts', '.mobile.spec.ts', '.mobile.webkit.spec.ts']) {
        const specPath = join(ROOT, 'tests', 'e2e', `${gameId}${suffix}`);
        expect(existsSync(specPath), `missing ${specPath}`).toBe(true);
        const source = readFileSync(specPath, 'utf8');
        expect(source, `${gameId}${suffix} missing import`).toContain(
          `import { ${defineName} } from './${gameId}-resume-cases'`,
        );
        const calls = source.match(new RegExp(`\\b${defineName}\\(\\);`, 'gu')) ?? [];
        expect(calls, `${gameId}${suffix} must call ${defineName}() once`).toHaveLength(1);
        expect(source).not.toMatch(/\b(?:test|describe)\.(?:skip|fixme)\b/u);
      }
    }
  });
});
