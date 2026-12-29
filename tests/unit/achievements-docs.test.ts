import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the achievements-wall documentation (Issue #970 t5).
 *
 * The README must keep a 「成就墙」 section between 「每日一局」 and 「命令」
 * that states the 18-badge catalogue, the versioned progress key and payload,
 * the increase-only rule, the report-history independence and the save
 * export / import round trip. `docs/framework.md` must keep the achievement
 * modules in its §3 listing and a §9 「成就进度」 subsection that documents the
 * storage key, read validation, increase-only writes, the read-only page
 * projection and the save-export / save-import boundary.
 *
 * This test owns the documentation contract, not the product source: it reads
 * only README.md and docs/framework.md, so it fails if a documented guarantee
 * is deleted or the README section is moved away from the documented place,
 * while the achievement source itself is covered by its own unit tests.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

const README = read('README.md');
const FRAMEWORK = read('docs/framework.md');

const README_DAILY_HEADING = '## 每日一局';
const README_ACHIEVEMENTS_HEADING = '## 成就墙';
const README_COMMANDS_HEADING = '## 命令';
const FRAMEWORK_SECTION_3 = '## 3. 目录与依赖方向';
const FRAMEWORK_SECTION_4 = '## 4. 游戏契约';
const FRAMEWORK_SECTION_9 = '## 9. 共享服务';
const FRAMEWORK_SECTION_10 = '## 10. 新增一个 2D 游戏';
const FRAMEWORK_ACHIEVEMENTS_SUBSECTION = '### 成就进度';

/** Number of lines that are exactly `heading`, so duplicate headings are caught. */
function headingCount(text: string, heading: string): number {
  return text
    .split(/\r?\n/u)
    .filter((line) => line.trim() === heading).length;
}

/**
 * Body of the section that starts at `startHeading` and ends just before the
 * next `endHeading`. Both must exist, and `endHeading` must come after
 * `startHeading`, so a deleted or reordered section fails here.
 */
function sectionBody(
  text: string,
  startHeading: string,
  endHeading: string,
): string {
  const start = text.indexOf(startHeading);
  expect(start, `找不到起始标题：${startHeading}`).toBeGreaterThan(-1);
  const end = text.indexOf(endHeading, start + startHeading.length);
  expect(end, `找不到结束标题：${endHeading}`).toBeGreaterThan(start);
  return text.slice(start + startHeading.length, end);
}

/** Body of the `###` subsection inside `section`, up to the next `###`. */
function subsectionBody(section: string, headingPrefix: string): string {
  const start = section.indexOf(headingPrefix);
  expect(start, `找不到小节：${headingPrefix}`).toBeGreaterThan(-1);
  const rest = section.slice(start + headingPrefix.length);
  const nextHeading = rest.search(/\n###?\s/u);
  return nextHeading < 0 ? rest : rest.slice(0, nextHeading);
}

/** Assert one documented phrase exists, naming it on failure. */
function expectPhrase(text: string, phrase: string, label: string): void {
  expect(text, `${label} 应说明「${phrase}」`).toContain(phrase);
}

describe('README 成就墙小节', () => {
  it('keeps exactly one 成就墙 section between 每日一局 and 命令', () => {
    expect(headingCount(README, README_ACHIEVEMENTS_HEADING)).toBe(1);

    const daily = README.indexOf(README_DAILY_HEADING);
    const achievements = README.indexOf(README_ACHIEVEMENTS_HEADING);
    const commands = README.indexOf(README_COMMANDS_HEADING);

    expect(daily, 'README 缺少「每日一局」小节').toBeGreaterThan(-1);
    expect(achievements, 'README 缺少「成就墙」小节').toBeGreaterThan(-1);
    expect(commands, 'README 缺少「命令」小节').toBeGreaterThan(-1);
    expect(daily).toBeLessThan(achievements);
    expect(achievements).toBeLessThan(commands);
  });

  it('documents the 18-badge catalogue and both badge families', () => {
    const section = sectionBody(
      README,
      README_ACHIEVEMENTS_HEADING,
      README_COMMANDS_HEADING,
    );

    expectPhrase(section, '18 枚徽章', 'README 成就墙');
    expectPhrase(section, '首局', 'README 成就墙');
    expectPhrase(section, '十局', 'README 成就墙');
    // The six per-game achievements cover the six complete games.
    for (const game of [
      '贪食蛇',
      '俄罗斯方块',
      '2048',
      '打砖块',
      '扫雷',
      '镇煞',
    ]) {
      expectPhrase(section, game, 'README 成就墙');
    }
    // The six global badges are named one by one.
    for (const badge of [
      '六款全能',
      '十局成就',
      '五十局成就',
      '三日打卡',
      '十日打卡',
      '三十日打卡',
    ]) {
      expectPhrase(section, badge, 'README 成就墙');
    }
  });

  it('documents the storage key, payload and increase-only semantics', () => {
    const section = sectionBody(
      README,
      README_ACHIEVEMENTS_HEADING,
      README_COMMANDS_HEADING,
    );

    expectPhrase(
      section,
      'playground:v1:achievement.progress',
      'README 成就墙',
    );
    expectPhrase(section, '{version:1, plays, dailyDays}', 'README 成就墙');
    expectPhrase(section, '只增不减', 'README 成就墙');
  });

  it('documents that clearing the report history leaves progress untouched', () => {
    const section = sectionBody(
      README,
      README_ACHIEVEMENTS_HEADING,
      README_COMMANDS_HEADING,
    );

    expectPhrase(section, 'report.history', 'README 成就墙');
    expectPhrase(section, '清空战绩', 'README 成就墙');
    expectPhrase(section, '不会删除、重置或降低', 'README 成就墙');
  });

  it('documents the save export / import round trip', () => {
    const section = sectionBody(
      README,
      README_ACHIEVEMENTS_HEADING,
      README_COMMANDS_HEADING,
    );

    expectPhrase(section, '整份往返', 'README 成就墙');
    expectPhrase(section, '`keys`', 'README 成就墙');
    expectPhrase(section, '逐字节一致', 'README 成就墙');
  });

  it('documents save import as a full restore that can lower progress', () => {
    const section = sectionBody(
      README,
      README_ACHIEVEMENTS_HEADING,
      README_COMMANDS_HEADING,
    );

    expectPhrase(section, '整份还原', 'README 成就墙');
    expectPhrase(section, '不与当前进度合并或取大', 'README 成就墙');
    expectPhrase(section, '重复导入同一份存档是幂等的', 'README 成就墙');
    expectPhrase(
      section,
      '导入较旧的存档会把进度还原为存档里的值，可能低于当前计数',
      'README 成就墙',
    );
    expect(
      section,
      'README 成就墙 不应再承诺「重复导入同一份存档都不会让计数回退」',
    ).not.toContain('重复导入同一份存档都不会让计数回退');
    expect(
      section,
      'README 成就墙 不应承诺导入不会让计数回退',
    ).not.toMatch(/导入[^。\n]*(?:不会|不使)[^。\n]*(?:回退|降低|减少)/u);
  });

  it('documents the 320x640, touch and achievement feedback contracts', () => {
    const section = sectionBody(
      README,
      README_ACHIEVEMENTS_HEADING,
      README_COMMANDS_HEADING,
    );

    expectPhrase(section, '320×640', 'README 成就墙');
    expectPhrase(section, '44px', 'README 成就墙');
    // User-visible settlement and wall feedback copy must stay documented.
    expectPhrase(
      section,
      '结算页当场显示本局新解锁徽章与下一枚还差多少',
      'README 成就墙',
    );
    expectPhrase(section, '新解锁：', 'README 成就墙');
    expectPhrase(section, '下一枚：', 'README 成就墙');
    expectPhrase(section, '还差 N 局 / 天 / 款', 'README 成就墙');
    expectPhrase(section, '成就墙顶部显示下一枚徽章', 'README 成就墙');
    expectPhrase(section, '`下一枚徽章` 区块', 'README 成就墙');
    expectPhrase(section, '18 枚徽章已全部解锁', 'README 成就墙');
  });

  it('documents stable unit keys and the single shared unit copy table', () => {
    const section = sectionBody(
      README,
      README_ACHIEVEMENTS_HEADING,
      README_COMMANDS_HEADING,
    );

    expectPhrase(section, '稳定单位键', 'README 成就墙');
    expectPhrase(section, '`rounds` / `days` / `games`', 'README 成就墙');
    expectPhrase(section, '不包含任何用户可见文案', 'README 成就墙');
    expectPhrase(section, 'src/share/achievement-feedback.ts', 'README 成就墙');
    expectPhrase(section, '唯一单位文案表', 'README 成就墙');
    expectPhrase(section, 'src/share/achievement-copy.ts', 'README 成就墙');
    expectPhrase(section, 'achievementUnitLabel', 'README 成就墙');
  });
});

describe('docs/framework.md 成就文档', () => {
  it('lists the achievement modules in §3', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_3,
      FRAMEWORK_SECTION_4,
    );

    expectPhrase(section, 'share/', 'framework §3');
    expectPhrase(section, 'achievements.ts', 'framework §3');
    expectPhrase(section, 'achievements-page.ts', 'framework §3');
    expectPhrase(section, 'achievements-page.css', 'framework §3');
  });

  it('keeps exactly one 成就进度 subsection in §9', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_9,
      FRAMEWORK_SECTION_10,
    );
    const count = section
      .split(/\r?\n/u)
      .filter((line) => line.startsWith(FRAMEWORK_ACHIEVEMENTS_SUBSECTION)).length;

    expect(count).toBe(1);
  });

  it('documents the storage key and version', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_9,
      FRAMEWORK_SECTION_10,
    );
    const achievements = subsectionBody(
      section,
      FRAMEWORK_ACHIEVEMENTS_SUBSECTION,
    );

    expectPhrase(
      achievements,
      'playground:v1:achievement.progress',
      'framework 成就进度',
    );
    expectPhrase(achievements, '{version:1, plays, dailyDays}', 'framework 成就进度');
    expectPhrase(achievements, 'ACHIEVEMENT_PROGRESS_VERSION', 'framework 成就进度');
  });

  it('documents read validation for corrupt, unknown and invalid counts', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_9,
      FRAMEWORK_SECTION_10,
    );
    const achievements = subsectionBody(
      section,
      FRAMEWORK_ACHIEVEMENTS_SUBSECTION,
    );

    expectPhrase(achievements, '损坏 JSON', 'framework 成就进度');
    expectPhrase(achievements, '整份丢弃', 'framework 成就进度');
    expectPhrase(achievements, '未知游戏 id 被忽略', 'framework 成就进度');
    expectPhrase(achievements, '读 0', 'framework 成就进度');
  });

  it('documents the increase-only settlement writes', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_9,
      FRAMEWORK_SECTION_10,
    );
    const achievements = subsectionBody(
      section,
      FRAMEWORK_ACHIEVEMENTS_SUBSECTION,
    );

    expectPhrase(achievements, '只增', 'framework 成就进度');
    expectPhrase(achievements, 'recordReportCard', 'framework 成就进度');
    expectPhrase(achievements, 'recordDaily', 'framework 成就进度');
    expectPhrase(achievements, 'recordAchievementPlay', 'framework 成就进度');
    expectPhrase(
      achievements,
      'recordAchievementDailyDay',
      'framework 成就进度',
    );
  });

  it('documents the read-only achievements page projection and shared feedback contract', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_9,
      FRAMEWORK_SECTION_10,
    );
    const achievements = subsectionBody(
      section,
      FRAMEWORK_ACHIEVEMENTS_SUBSECTION,
    );

    expectPhrase(achievements, 'readAchievementProgress', 'framework 成就进度');
    expectPhrase(achievements, 'evaluateAchievements', 'framework 成就进度');
    expectPhrase(achievements, '只读投影', 'framework 成就进度');
    expectPhrase(achievements, '不读 storage', 'framework 成就进度');
    // The placeholder card left the lobby in #1173, so the six-card projection
    // sentence must only exclude `blank`, not a removed placeholder game.
    expect(
      achievements,
      'framework 成就进度 不应把已移出大厅的占位卡或占位游戏与成就行关联',
    ).not.toMatch(/占位(?:卡|游戏)[^。\n]{0,20}(?:不出现该行|不显示成就行)/u);
    expectPhrase(achievements, '`blank` 不显示成就行', 'framework 成就进度');
    // Shared feedback contract facts: diff, next selection and ties, units,
    // snapshot timing and single counting, plus the shared DOM markers.
    expectPhrase(achievements, '共享反馈契约', 'framework 成就进度');
    expectPhrase(achievements, 'newlyUnlockedAchievements', 'framework 成就进度');
    expectPhrase(achievements, 'nextAchievement', 'framework 成就进度');
    expectPhrase(achievements, 'achievementUnit', 'framework 成就进度');
    expectPhrase(achievements, '稳定单位键', 'framework 成就进度');
    expectPhrase(achievements, '`rounds` / `days` / `games`', 'framework 成就进度');
    expectPhrase(achievements, '不含任何用户可见文案', 'framework 成就进度');
    expectPhrase(achievements, '唯一单位文案表', 'framework 成就进度');
    expectPhrase(achievements, 'src/share/achievement-copy.ts', 'framework 成就进度');
    expectPhrase(achievements, 'achievementUnitLabel', 'framework 成就进度');
    expectPhrase(achievements, '`rounds → 局`', 'framework 成就进度');
    expectPhrase(achievements, '`days → 天`', 'framework 成就进度');
    expectPhrase(achievements, '`games → 款`', 'framework 成就进度');
    expectPhrase(achievements, '未知单位键回退为「局」', 'framework 成就进度');
    expectPhrase(achievements, '本局新解锁差分', 'framework 成就进度');
    expectPhrase(achievements, 'before → after', 'framework 成就进度');
    expectPhrase(achievements, '并列时保留目录顺序', 'framework 成就进度');
    expectPhrase(achievements, '`daily-*` 为 `days`', 'framework 成就进度');
    expectPhrase(achievements, '`all-games` 为 `games`', 'framework 成就进度');
    expectPhrase(achievements, '其余徽章（含未知徽章 id）为 `rounds`', 'framework 成就进度');
    expectPhrase(achievements, '结算快照时点与单次计入', 'framework 成就进度');
    expectPhrase(achievements, 'achievement-feedback', 'framework 成就进度');
    expectPhrase(
      achievements,
      'achievement-unlocked-<badgeId>',
      'framework 成就进度',
    );
    expectPhrase(achievements, 'achievement-next', 'framework 成就进度');
    expectPhrase(achievements, '一局只计入一次', 'framework 成就进度');
    expectPhrase(achievements, '不重复追加反馈块', 'framework 成就进度');
  });

  it('documents the save export / import boundary', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_9,
      FRAMEWORK_SECTION_10,
    );
    const achievements = subsectionBody(
      section,
      FRAMEWORK_ACHIEVEMENTS_SUBSECTION,
    );

    expectPhrase(
      achievements,
      '与存档导出 / 导入的边界',
      'framework 成就进度',
    );
    expectPhrase(achievements, 'exportSaveFile', 'framework 成就进度');
    expectPhrase(achievements, 'applySaveFile', 'framework 成就进度');
    expectPhrase(achievements, '逐字节', 'framework 成就进度');
    expectPhrase(achievements, '整份还原', 'framework 成就进度');
    expectPhrase(achievements, '不与当前进度合并或取大', 'framework 成就进度');
    expectPhrase(achievements, '重复导入同一份存档是幂等的', 'framework 成就进度');
    expectPhrase(
      achievements,
      '导入较旧的存档会把进度还原为存档里的值，可能低于当前计数',
      'framework 成就进度',
    );
    expect(
      achievements,
      'framework 成就进度 不应再承诺「重复导入同一份存档都不会让计数回退」',
    ).not.toContain('重复导入同一份存档都不会让计数回退');
    expect(
      achievements,
      'framework 成就进度 不应承诺导入不会让计数回退',
    ).not.toMatch(/导入[^。\n]*(?:不会|不使)[^。\n]*(?:回退|降低|减少)/u);
  });

  it('points at the unit and e2e coverage entries', () => {
    const section = sectionBody(
      FRAMEWORK,
      FRAMEWORK_SECTION_9,
      FRAMEWORK_SECTION_10,
    );
    const achievements = subsectionBody(
      section,
      FRAMEWORK_ACHIEVEMENTS_SUBSECTION,
    );

    expectPhrase(achievements, 'tests/unit/achievements.test.ts', 'framework 成就进度');
    expectPhrase(
      achievements,
      'tests/unit/achievements-page.test.ts',
      'framework 成就进度',
    );
    expectPhrase(achievements, 'tests/e2e/achievements-cases.ts', 'framework 成就进度');
    expectPhrase(
      achievements,
      'src/share/achievement-feedback.test.ts',
      'framework 成就进度',
    );
    expectPhrase(
      achievements,
      'src/share/achievement-copy.test.ts',
      'framework 成就进度',
    );
    expectPhrase(
      achievements,
      'src/games/achievement-settlement.test.ts',
      'framework 成就进度',
    );
  });
});
