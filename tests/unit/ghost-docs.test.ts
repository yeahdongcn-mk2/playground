import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the Zhen Sha ghost-race user and implementation docs
 * (Issue #1053 t4/t6).
 *
 * The user-facing README section and the `docs/framework.md` section are
 * checked by parsing their own heading-delimited bodies, not by snapshotting
 * either whole file. Every required statement is represented by a keyword or a
 * dedicated link-format check: deleting the section, a required keyword, the
 * canonical `?ghost=<code>` spelling or one of the settlement difference
 * sentences fails and names the missing item. The mutation cases at the bottom
 * run the same checker against deliberately edited copies, so a checker that
 * silently stops checking cannot pass.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

const README_HEADING = '## 幽灵同场';
const FRAMEWORK_HEADING = '### 幽灵同场';
const FRAMEWORK_SERVICES_HEADING = '## 9. 共享服务';
const FRAMEWORK_RECORDS_HEADING =
  '### 战绩册（`src/share/report-history.ts` 与 `src/app/records-page.ts`）';
const README_COMMANDS_HEADING = '## 命令';

/** The one canonical share-link form both documents must spell out. */
const GHOST_LINK_FORM = '#/games/zhen-sha?ghost=<code>';
const GHOST_LINK_FORM_PATTERN = /#\/games\/zhen-sha\?ghost=<code>/u;

/** The settlement difference copy the README shows with a concrete number. */
const README_DIFF_COPY = ['你比他快', '慢 0.5 秒', '他先倒下', '并列'] as const;

/** The framework keeps the same outcomes with its placeholder number. */
const FRAMEWORK_DIFF_COPY = ['你比他快', '慢 X.X 秒', '他先倒下', '你先倒下', '并列'] as const;

/** Keywords the README ghost section must keep. */
const README_KEYWORDS = [
  '同一每日种子',
  '复制幽灵链接',
  '本局录制过长',
  '?daily=',
  '?challenge=',
  'ghost-row',
  'ghost-status',
  '幽灵领先，你在追',
  '你已反超幽灵',
  '与幽灵并驾齐驱',
  'ghost-compare',
  'ghost-notice',
  '写本机战绩',
  '幽灵已完赛',
  '本局已结束',
  '不会替换本地的 seed',
  '180 / 270',
  '标准开局',
  'non-standard-opening',
  '这局幽灵的开局节奏不是镇煞标准开局',
  '保存战绩符',
  '零 fetch / XHR / WebSocket',
  'console error',
  'installNetworkProbe',
  'expectZeroNetwork',
  'tests/e2e/zhen-sha-ghost.spec.ts',
  'tests/e2e/ghosts-cases.ts',
  'tests/e2e/ghosts.mobile.webkit.spec.ts',
  '本机幽灵',
  '再打一局',
  'hub-ghost',
  'hub-ghost-replay',
  '再打这个影子',
  'data-testid="ghost-replay"',
  'ghostReplayHref',
  'playground:v1:ghost.history',
  'GhostLedger',
  'GHOST_LEDGER_LIMIT',
  'GHOST_LEDGER_MAX_BYTES',
  '20 条',
  '32768',
  '#/ghosts',
  '最新在前',
  '只读投影',
  '空账本',
  '还没有幽灵',
  '二次确认',
  '只删除',
  'aria-live',
  '只属于镇煞',
  '可以复制分享',
  '只在本机浏览器内有效',
  '不写幽灵账本',
  '仍保留最新一条',
  'enter-ghosts',
  '不等于 iOS Safari',
  '人工验收',
  'docs/framework.md',
] as const;

/** Keywords the framework ghost section must keep. */
const FRAMEWORK_KEYWORDS = [
  'src/share/ghost-contract.ts',
  '`GhostRun`',
  'GHOST_RUN_VERSION',
  'GHOST_MAX_INPUTS',
  'GHOST_MAX_TICK',
  'GHOST_MAX_ELAPSED_MS',
  '2048',
  '72000',
  '600000',
  'validateGhostRun',
  'firstTelegraphTicks',
  'src/share/ghost-link.ts',
  'encodeGhostLink',
  'tryEncodeGhostLink',
  'invalid-run',
  'too-long',
  'decodeGhostLink',
  'GhostLinkErrorCode',
  'GHOST_LINK_MAX_CODE_LENGTH',
  '32768',
  'ghostHref',
  'ghostSettlementUrl',
  'src/games/ghost-start.ts',
  'parseGhostRoute',
  '`none`',
  '`valid`',
  '`invalid`',
  'unsupported-game',
  'empty-code',
  'malformed-code',
  'non-standard-opening',
  'GHOST_STANDARD_FIRST_TELEGRAPH_TICKS',
  'isStandardGhostOpening',
  '180 / 270',
  'GHOST_ROUTE_DEFAULT_START',
  'ghost-notice',
  'src/games/zhen-sha/ghost-session.ts',
  'createGhostSession',
  '`recording`',
  '`replay`',
  'GhostRecorder',
  'GhostReplay',
  'finishLocal',
  'src/games/zhen-sha/ghost.ts',
  'ghostRaceDisplay',
  'ghost-ahead',
  'ghost-overtaken',
  'ghost-finished',
  'player-finished',
  'compareGhostResults',
  '`faster`',
  '`slower`',
  '`tie`',
  '`ghost-down`',
  '`player-down`',
  '你先倒下',
  'drawGhost',
  'reduceMotion',
  'src/games/ghost-link-action.ts',
  'createGhostLinkAction',
  'ghost-link-input',
  'Clipboard',
  'GhostLedger.latest()',
  'lastGhost',
  'renderGhostEntry',
  'renderGhostsEntry',
  '本机幽灵',
  'hub-ghost',
  'hub-ghost-result',
  'hub-ghost-duration',
  'hub-ghost-replay',
  'ghost-action',
  '`ghost-replay`',
  '再打这个影子',
  'GHOST_REPLAY_LABEL',
  'ghostReplayHref',
  'clearGhostSettlement',
  'installNetworkProbe',
  'expectZeroNetwork',
  'tests/e2e/ghosts-cases.ts',
  'tests/e2e/ghosts.mobile.webkit.spec.ts',
  'tests/e2e/zhen-sha-ghost.spec.ts',
  'src/app/ghosts-page.ts',
  'GhostLedger.list()',
  'playground:v1:ghost.history',
  'GHOST_LEDGER_LIMIT',
  'GHOST_LEDGER_MAX_BYTES',
  'GHOST_LEDGER_GAME_ID',
  '20 条',
  '#/ghosts',
  '最新在前',
  '只读投影',
  'ghosts-empty',
  'ghosts-clear',
  'ghosts-status',
  'ledger.clear()',
  'aria-live',
  '只属于镇煞',
  '可以复制分享',
  '只在本机浏览器内有效',
  '不写幽灵账本',
  '仍保留最新一条',
  'enter-ghosts',
  '不等于 iOS Safari',
  '人工验收',
  'tests/unit/ghost-docs.test.ts',
  '[README.md](../README.md)',
] as const;

/** Relative links the README ghost section must keep. */
const README_LINK_TARGETS = ['docs/framework.md'] as const;

/** Relative links the framework ghost section must keep. */
const FRAMEWORK_LINK_TARGETS = ['../README.md'] as const;

/** Heading level of one Markdown heading line, or `null` when it is not one. */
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

/** Remove every blank-line-delimited paragraph that mentions `needle`. */
function removeParagraphContaining(text: string, needle: string): string {
  const paragraphs = text.replace(/\r\n?/gu, '\n').split('\n\n');
  const kept = paragraphs.filter((paragraph) => !paragraph.includes(needle));
  if (kept.length === paragraphs.length) {
    throw new Error(`找不到包含「${needle}」的段落`);
  }
  return kept.join('\n\n');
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

/** Relative Markdown link targets, ignoring anchors and absolute URLs. */
function localLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of markdown.matchAll(/\]\(([^)\s]+)\)/gu)) {
    const target = match[1];
    if (target === undefined || target === '') {
      continue;
    }
    if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/iu.test(target)) {
      continue;
    }
    const [path] = target.split('#');
    if (path !== undefined && path !== '') {
      targets.push(path);
    }
  }
  return targets;
}

/**
 * Collect every structural problem in the two documents.
 *
 * Shared by the mutation tests: the same checker runs against mutated copies,
 * so it must fail when a required section, keyword, link format or settlement
 * sentence disappears.
 */
function collectProblems(readme: string, framework: string): string[] {
  const problems: string[] = [];

  for (const [name, text, heading] of [
    ['README.md', readme, README_HEADING],
    ['docs/framework.md', framework, FRAMEWORK_HEADING],
  ] as const) {
    const count = text
      .split(/\r?\n/u)
      .filter((line) => line.trim() === heading).length;
    if (count !== 1) {
      problems.push(`${name} 必须恰好有一个「${heading}」标题（当前 ${count}）`);
    }
  }

  const readmeSection = sectionBody(readme, README_HEADING);
  if (readmeSection === null) {
    problems.push(`README.md 缺少「${README_HEADING}」小节`);
  } else {
    if (readmeSection.length === 0) {
      problems.push('README.md「幽灵同场」小节正文为空');
    }
    for (const keyword of README_KEYWORDS) {
      if (!readmeSection.includes(keyword)) {
        problems.push(`README.md「幽灵同场」小节缺少必需内容：${keyword}`);
      }
    }
    for (const copy of README_DIFF_COPY) {
      if (!readmeSection.includes(copy)) {
        problems.push(`README.md「幽灵同场」小节缺少差值文案：${copy}`);
      }
    }
    const targets = localLinkTargets(readmeSection);
    for (const target of README_LINK_TARGETS) {
      if (!targets.includes(target)) {
        problems.push(`README.md「幽灵同场」小节缺少链接：${target}`);
      }
    }
  }

  const frameworkSection = sectionBody(framework, FRAMEWORK_HEADING);
  if (frameworkSection === null) {
    problems.push(`docs/framework.md 缺少「${FRAMEWORK_HEADING}」小节`);
  } else {
    if (frameworkSection.length === 0) {
      problems.push('docs/framework.md「幽灵同场」小节正文为空');
    }
    for (const keyword of FRAMEWORK_KEYWORDS) {
      if (!frameworkSection.includes(keyword)) {
        problems.push(`docs/framework.md「幽灵同场」小节缺少必需内容：${keyword}`);
      }
    }
    for (const copy of FRAMEWORK_DIFF_COPY) {
      if (!frameworkSection.includes(copy)) {
        problems.push(`docs/framework.md「幽灵同场」小节缺少差值文案：${copy}`);
      }
    }
    const targets = localLinkTargets(frameworkSection);
    for (const target of FRAMEWORK_LINK_TARGETS) {
      if (!targets.includes(target)) {
        problems.push(`docs/framework.md「幽灵同场」小节缺少链接：${target}`);
      }
    }
  }

  if (!readme.includes(GHOST_LINK_FORM) || !GHOST_LINK_FORM_PATTERN.test(readme)) {
    problems.push(`README.md 缺少幽灵链接的规范形式：${GHOST_LINK_FORM}`);
  }
  if (
    !framework.includes(GHOST_LINK_FORM) ||
    !GHOST_LINK_FORM_PATTERN.test(framework)
  ) {
    problems.push(`docs/framework.md 缺少幽灵链接的规范形式：${GHOST_LINK_FORM}`);
  }

  // README order: daily section → ghost section → achievements section.
  const dailyIndex = readme.indexOf('## 每日一局');
  const ghostIndex = readme.indexOf(README_HEADING);
  const achievementsIndex = readme.indexOf('## 成就墙');
  const commandsIndex = readme.indexOf(README_COMMANDS_HEADING);
  if (
    dailyIndex < 0 ||
    ghostIndex < 0 ||
    achievementsIndex < 0 ||
    commandsIndex < 0
  ) {
    problems.push('README.md 缺少幽灵同场相邻小节之一，无法校验小节顺序');
  } else if (!(dailyIndex < ghostIndex && ghostIndex < achievementsIndex)) {
    problems.push(
      'README.md「幽灵同场」小节必须位于「每日一局」与「成就墙」之间',
    );
  } else if (!(ghostIndex < commandsIndex)) {
    problems.push('README.md「幽灵同场」小节必须位于「命令」之前');
  }

  // Framework order: inside section 9, between the challenge and records sections.
  const servicesSection = sectionBody(framework, FRAMEWORK_SERVICES_HEADING);
  if (servicesSection === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else {
    const challengeIndex = servicesSection.indexOf('### 挑战链接');
    const frameworkGhostIndex = servicesSection.indexOf(FRAMEWORK_HEADING);
    const recordsIndex = servicesSection.indexOf(FRAMEWORK_RECORDS_HEADING);
    if (
      challengeIndex < 0 ||
      frameworkGhostIndex < 0 ||
      recordsIndex < 0
    ) {
      problems.push('docs/framework.md 第 9 节缺少幽灵同场相邻小节之一，无法校验小节顺序');
    } else if (!(challengeIndex < frameworkGhostIndex && frameworkGhostIndex < recordsIndex)) {
      problems.push('docs/framework.md「幽灵同场」小节必须位于「挑战链接」与「战绩册」之间');
    }
  }

  for (const target of [...README_LINK_TARGETS, ...FRAMEWORK_LINK_TARGETS]) {
    const base = target.startsWith('../') ? 'docs' : '';
    if (!existsSync(join(ROOT, base, target))) {
      problems.push(`文档链接目标不存在：${target}`);
    }
  }

  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');
const FRAMEWORK_TEXT = readFileSync(FRAMEWORK_PATH, 'utf8');

describe('幽灵同场文档结构守卫', () => {
  it('README 与 docs/framework.md 都包含完整的幽灵同场小节', () => {
    expect(collectProblems(README_TEXT, FRAMEWORK_TEXT)).toEqual([]);
  });

  it('README 在每日一局与成就墙之间新增幽灵同场小节', () => {
    const dailyIndex = README_TEXT.indexOf('## 每日一局');
    const ghostIndex = README_TEXT.indexOf(README_HEADING);
    const achievementsIndex = README_TEXT.indexOf('## 成就墙');
    expect(dailyIndex).toBeGreaterThanOrEqual(0);
    expect(ghostIndex).toBeGreaterThan(dailyIndex);
    expect(ghostIndex).toBeLessThan(achievementsIndex);
  });

  it('docs/framework.md 在挑战链接与战绩册之间新增幽灵同场小节', () => {
    const services = sectionBody(FRAMEWORK_TEXT, FRAMEWORK_SERVICES_HEADING) ?? '';
    const challengeIndex = services.indexOf('### 挑战链接');
    const ghostIndex = services.indexOf(FRAMEWORK_HEADING);
    const recordsIndex = services.indexOf(FRAMEWORK_RECORDS_HEADING);
    expect(challengeIndex).toBeGreaterThanOrEqual(0);
    expect(ghostIndex).toBeGreaterThan(challengeIndex);
    expect(ghostIndex).toBeLessThan(recordsIndex);
  });

  it('两份文档都写出规范幽灵链接形式', () => {
    for (const [name, text] of [
      ['README.md', README_TEXT],
      ['docs/framework.md', FRAMEWORK_TEXT],
    ] as const) {
      expect(text, `${name} 的幽灵链接规范形式`).toContain(GHOST_LINK_FORM);
      expect(text).toMatch(GHOST_LINK_FORM_PATTERN);
    }
  });

  it('删除 README 幽灵同场小节时守卫失败', () => {
    const mutated = removeSection(README_TEXT, README_HEADING);
    expect(collectProblems(mutated, FRAMEWORK_TEXT)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('README.md 缺少「## 幽灵同场」小节'),
      ]),
    );
  });

  it('删除 framework 幽灵同场小节时守卫失败', () => {
    const mutated = removeSection(FRAMEWORK_TEXT, FRAMEWORK_HEADING);
    expect(collectProblems(README_TEXT, mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('docs/framework.md 缺少「### 幽灵同场」小节'),
      ]),
    );
  });

  it('删掉对比行或差值文案时守卫失败', () => {
    const mutated = replaceSectionBody(README_TEXT, README_HEADING, (body) =>
      body.replace('ghost-compare', '').replace('他先倒下', ''),
    );
    const problems = collectProblems(mutated, FRAMEWORK_TEXT);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('缺少必需内容：ghost-compare'),
        expect.stringContaining('缺少差值文案：他先倒下'),
      ]),
    );
  });

  it('把 ?ghost=<code> 写成别的形式时守卫失败', () => {
    const mutated = README_TEXT.replace(
      GHOST_LINK_FORM,
      '#/games/zhen-sha?ghost=code',
    );
    expect(collectProblems(mutated, FRAMEWORK_TEXT)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`README.md 缺少幽灵链接的规范形式：${GHOST_LINK_FORM}`),
      ]),
    );
  });

  it('删掉零网络或分享动作说明时守卫失败', () => {
    const mutated = replaceSectionBody(README_TEXT, README_HEADING, (body) =>
      body
        .replaceAll('复制幽灵链接', '')
        .replaceAll('零 fetch / XHR / WebSocket', ''),
    );
    const problems = collectProblems(mutated, FRAMEWORK_TEXT);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('缺少必需内容：复制幽灵链接'),
        expect.stringContaining('缺少必需内容：零 fetch / XHR / WebSocket'),
      ]),
    );
  });

  it('删掉入口描述或网络探针措辞时两份文档的守卫都失败', () => {
    const stripSharedWording = (body: string): string =>
      body
        .replaceAll('enter-ghosts', '')
        .replaceAll('installNetworkProbe', '')
        .replaceAll('expectZeroNetwork', '');
    const readme = replaceSectionBody(
      README_TEXT,
      README_HEADING,
      stripSharedWording,
    );
    const framework = replaceSectionBody(
      FRAMEWORK_TEXT,
      FRAMEWORK_HEADING,
      stripSharedWording,
    );
    const problems = collectProblems(readme, framework);
    for (const keyword of [
      'enter-ghosts',
      'installNetworkProbe',
      'expectZeroNetwork',
    ] as const) {
      expect(problems).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `README.md「幽灵同场」小节缺少必需内容：${keyword}`,
          ),
          expect.stringContaining(
            `docs/framework.md「幽灵同场」小节缺少必需内容：${keyword}`,
          ),
        ]),
      );
    }
  });

  it('删掉标准开局集合时两份文档的守卫都失败', () => {
    const readme = replaceSectionBody(README_TEXT, README_HEADING, (body) =>
      body.replaceAll('180 / 270', '两个值'),
    );
    const framework = replaceSectionBody(
      FRAMEWORK_TEXT,
      FRAMEWORK_HEADING,
      (body) => body.replaceAll('180 / 270', '两个值'),
    );
    const problems = collectProblems(readme, framework);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('README.md「幽灵同场」小节缺少必需内容：180 / 270'),
        expect.stringContaining(
          'docs/framework.md「幽灵同场」小节缺少必需内容：180 / 270',
        ),
      ]),
    );
  });

  it('删掉非标准开局 reason 时两份文档的守卫都失败', () => {
    const readme = replaceSectionBody(README_TEXT, README_HEADING, (body) =>
      body.replaceAll('non-standard-opening', ''),
    );
    const framework = replaceSectionBody(
      FRAMEWORK_TEXT,
      FRAMEWORK_HEADING,
      (body) => body.replaceAll('non-standard-opening', ''),
    );
    const problems = collectProblems(readme, framework);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'README.md「幽灵同场」小节缺少必需内容：non-standard-opening',
        ),
        expect.stringContaining(
          'docs/framework.md「幽灵同场」小节缺少必需内容：non-standard-opening',
        ),
      ]),
    );
  });

  it('删掉 README 大厅「本机幽灵」说明时守卫失败', () => {
    const mutated = removeParagraphContaining(README_TEXT, '本机幽灵');
    const problems = collectProblems(mutated, FRAMEWORK_TEXT);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('README.md「幽灵同场」小节缺少必需内容：本机幽灵'),
        expect.stringContaining('README.md「幽灵同场」小节缺少必需内容：再打一局'),
        expect.stringContaining(
          'README.md「幽灵同场」小节缺少必需内容：hub-ghost-replay',
        ),
      ]),
    );
    // Exact match: `stringContaining('hub-ghost')` would also accept the
    // `hub-ghost-replay` problem, so the shorter keyword needs its own pin.
    expect(problems).toContain('README.md「幽灵同场」小节缺少必需内容：hub-ghost');
  });

  it('删掉 framework 结算「再打这个影子」说明时守卫失败', () => {
    const mutated = removeParagraphContaining(FRAMEWORK_TEXT, 'GHOST_REPLAY_LABEL');
    const problems = collectProblems(README_TEXT, mutated);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md「幽灵同场」小节缺少必需内容：GHOST_REPLAY_LABEL',
        ),
        expect.stringContaining(
          'docs/framework.md「幽灵同场」小节缺少必需内容：再打这个影子',
        ),
        expect.stringContaining(
          'docs/framework.md「幽灵同场」小节缺少必需内容：src/games/ghost-link-action.ts',
        ),
      ]),
    );
  });
});
