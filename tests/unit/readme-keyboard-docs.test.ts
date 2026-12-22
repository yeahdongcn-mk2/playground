import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the README keyboard and screen-reader documentation
 * (Issue #1687 / t2).
 *
 * README.md owns the user-facing side of the shared keyboard contract in
 * `src/share/keyboard-controls.ts`: six complete games, press / release
 * semantics, the focus and announcer rules, and the wired game views that
 * consume the shared keyboard listeners. Each required fact is a literal
 * fragment checked inside its own section (not the whole README), and the
 * mutation tests prove deleting any required fragment makes the guard fail.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');

const OVERVIEW_HEADING = '## 游戏与框架总览';
const LIMITS_HEADING = '## 已知限制';
const CONTRACT_REFERENCE =
  '[docs/framework.md](docs/framework.md) 的「键盘与读屏契约」小节';
const FOCUS_RULE =
  '焦点位于 `a[href]`、`button`、`input`、`select`、`textarea` 或 `[role="button"]` 等交互控件上时，`Enter` / `Space` 保留原生激活、不触发游戏快捷键';
const ANNOUNCER_RULE =
  '`[data-testid="announcer"]` 的 `aria-live="polite"` 播报';
const NO_SIDE_EFFECTS = '不新增网络请求与存储键';
const WIRING_IMPLEMENTED = '各游戏视图已接入共享键盘监听';
const BROWSER_COVERAGE_HEADING = '### 浏览器覆盖范围';
const KEYBOARD_E2E_OVERVIEW_FACT =
  '在桌面 Chromium、Pixel 7 与 mobile-webkit 三端接线验证，均不新增 skip';
const KEYBOARD_E2E_COVERAGE_FACTS = [
  '`tests/e2e/classic-keyboard-cases.ts`',
  '`tests/e2e/minesweeper-keyboard-cases.ts`',
  '`tests/e2e/zhen-sha-keyboard-cases.ts`',
  '`defineClassicKeyboardCases(gameId)`',
  '`defineMinesweeperKeyboardCases()`',
  '`defineZhenShaKeyboardCases()`',
  'Pixel 7 `minesweeper.mobile.spec.ts` / `zhen-sha.mobile.spec.ts`',
  '六款完整游戏的仅键盘闭环在三端均不新增 skip',
] as const;

interface DocFact {
  readonly label: string;
  readonly fragments: readonly string[];
}

interface GameDoc {
  readonly id: string;
  readonly title: string;
  readonly heading: string;
  readonly facts: readonly DocFact[];
}

const GAMES: readonly GameDoc[] = [
  {
    id: 'snake',
    title: '贪食蛇',
    heading: '## 贪食蛇玩法',
    facts: [
      {
        label: '方向键转向',
        fragments: ['`ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight`'],
      },
      {
        label: 'WASD 转向',
        fragments: ['`KeyW` / `KeyA` / `KeyS` / `KeyD`'],
      },
      {
        label: 'Space / Enter 开始、暂停与继续',
        fragments: ['`Space` / `Enter` 开始、暂停与继续（结束后重开）'],
      },
      {
        label: 'KeyP / Escape 暂停 / 继续',
        fragments: ['`KeyP` / `Escape` 暂停 / 继续'],
      },
      {
        label: 'KeyR 重开',
        fragments: ['`KeyR` 重开'],
      },
      {
        label: '经典键位为一次性动作',
        fragments: ['一次性动作（`tap`）'],
      },
      {
        label: '链接到键盘与读屏契约小节',
        fragments: [CONTRACT_REFERENCE],
      },
    ],
  },
  {
    id: 'tetris',
    title: '俄罗斯方块',
    heading: '## 俄罗斯方块玩法',
    facts: [
      {
        label: '左右移动键位',
        fragments: ['`ArrowLeft` / `ArrowRight` / `KeyA` / `KeyD` 左右移动方块'],
      },
      {
        label: '旋转键位',
        fragments: ['`ArrowUp` / `KeyW` 旋转方块'],
      },
      {
        label: '加速下落为按下 / 松开成对语义',
        fragments: ['`ArrowDown` / `KeyS` 是成对的按下 / 松开语义'],
      },
      {
        label: '按下开始加速下落',
        fragments: ['按下开始加速下落（`press`）'],
      },
      {
        label: '松开停止加速下落',
        fragments: ['松开停止加速下落（`release`）'],
      },
      {
        label: 'Space 开始 / 继续 / 硬降',
        fragments: ['`Space` 开始 / 继续 / 硬降'],
      },
      {
        label: 'Enter 开始 / 继续',
        fragments: ['`Enter` 开始 / 继续'],
      },
      {
        label: 'KeyP / Escape 暂停 / 继续',
        fragments: ['`KeyP` / `Escape` 暂停 / 继续'],
      },
      {
        label: 'KeyR 重开',
        fragments: ['`KeyR` 重开'],
      },
      {
        label: '链接到键盘与读屏契约小节',
        fragments: [CONTRACT_REFERENCE],
      },
    ],
  },
  {
    id: '2048',
    title: '2048',
    heading: '## 2048 玩法',
    facts: [
      {
        label: '方向键滑动',
        fragments: ['`ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight`'],
      },
      {
        label: 'WASD 滑动',
        fragments: ['`KeyW` / `KeyS` / `KeyA` / `KeyD`'],
      },
      {
        label: 'Space / Enter 开始与继续',
        fragments: ['`Space` / `Enter` 开始与继续'],
      },
      {
        label: 'KeyP / Escape 暂停 / 继续',
        fragments: ['`KeyP` / `Escape` 暂停 / 继续'],
      },
      {
        label: 'KeyR 开始 / 重新开始',
        fragments: ['`KeyR` 开始 / 重新开始'],
      },
      {
        label: '经典键位按下时生效',
        fragments: ['按下时生效（`tap`）'],
      },
      {
        label: '链接到键盘与读屏契约小节',
        fragments: [CONTRACT_REFERENCE],
      },
    ],
  },
  {
    id: 'breakout',
    title: '打砖块',
    heading: '## 打砖块玩法',
    facts: [
      {
        label: '挡板左右移动为按下 / 松开成对语义',
        fragments: [
          '`ArrowLeft` / `ArrowRight` 与 `KeyA` / `KeyD` 是成对的按下 / 松开语义',
        ],
      },
      {
        label: '按下开始移动挡板',
        fragments: ['按下开始左右移动挡板（`press`）'],
      },
      {
        label: '松开停止移动挡板',
        fragments: ['松开停止移动（`release`）'],
      },
      {
        label: '上下键位保留但不移动挡板',
        fragments: ['`ArrowUp` / `ArrowDown` / `KeyW` / `KeyS` 保留键位但不移动挡板'],
      },
      {
        label: 'Space / Enter 开始、发球与继续',
        fragments: ['`Space` / `Enter` 开始、发球与继续'],
      },
      {
        label: 'KeyP / Escape 暂停 / 继续',
        fragments: ['`KeyP` / `Escape` 暂停 / 继续'],
      },
      {
        label: 'KeyR 重开',
        fragments: ['`KeyR` 重开'],
      },
      {
        label: '链接到键盘与读屏契约小节',
        fragments: [CONTRACT_REFERENCE],
      },
    ],
  },
  {
    id: 'minesweeper',
    title: '扫雷',
    heading: '## 扫雷玩法',
    facts: [
      {
        label: '方向键移动棋盘焦点',
        fragments: [
          '方向键 `ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` 移动棋盘焦点',
        ],
      },
      {
        label: 'Enter / Space 翻开当前格',
        fragments: ['`Enter` / `Space` 翻开当前格'],
      },
      {
        label: 'KeyF 切换插旗',
        fragments: ['`KeyF` 切换插旗'],
      },
      {
        label: '链接到键盘与读屏契约小节',
        fragments: [CONTRACT_REFERENCE],
      },
    ],
  },
  {
    id: 'zhen-sha',
    title: '镇煞',
    heading: '## 镇煞玩法',
    facts: [
      {
        label: 'Space 与 Enter 都有按下 / 松开两项',
        fragments: [
          '`Space` 与 `Enter` 各自都有按下（`press`）与松开（`release`）两项',
        ],
      },
      {
        label: '按下格挡并开始蓄势',
        fragments: ['按下格挡并开始蓄势'],
      },
      {
        label: '松开蓄势后棍击、短按只格挡',
        fragments: ['松开时蓄势后棍击、短按只格挡'],
      },
      {
        label: '镇煞没有单独的 tap 动作',
        fragments: ['不定义单独的 `tap` 动作'],
      },
      {
        label: '链接到键盘与读屏契约小节',
        fragments: [CONTRACT_REFERENCE],
      },
    ],
  },
];

const OVERVIEW_FACTS: readonly DocFact[] = [
  {
    label: '四款经典游戏共用键位',
    fragments: [
      '方向键 / WASD、`Space` / `Enter` 开始与继续、`KeyR` 重开、`KeyP` / `Escape` 暂停',
    ],
  },
  {
    label: '扫雷焦点、翻开与插旗键位',
    fragments: [
      '扫雷方向键移动棋盘焦点、`Enter` / `Space` 翻开当前格、`KeyF` 切换插旗',
    ],
  },
  {
    label: '镇煞按下 / 松开语义',
    fragments: [
      '镇煞 `Space` / `Enter` 按下格挡并开始蓄势、松开蓄势后棍击、短按只格挡',
    ],
  },
  {
    label: '交互控件焦点保留原生激活',
    fragments: [FOCUS_RULE],
  },
  {
    label: 'announcer 播报口径',
    fragments: [ANNOUNCER_RULE],
  },
  {
    label: '播报事件覆盖开始、暂停、继续、结束、插旗、踩雷与胜利',
    fragments: ['开始 / 暂停 / 继续 / 结束 / 插旗 / 踩雷 / 胜利'],
  },
  {
    label: '各游戏视图已接入共享键盘监听',
    fragments: [WIRING_IMPLEMENTED],
  },
  {
    label: '不新增网络请求与存储键',
    fragments: [NO_SIDE_EFFECTS],
  },
  {
    label: '六款游戏仅键盘闭环三端接线',
    fragments: [
      '六款完整游戏的仅键盘闭环分别由共享',
      KEYBOARD_E2E_OVERVIEW_FACT,
      '`tests/e2e/minesweeper-keyboard-cases.ts`',
      '`tests/e2e/zhen-sha-keyboard-cases.ts`',
      '`defineMinesweeperKeyboardCases()`',
      '`defineZhenShaKeyboardCases()`',
    ],
  },
  {
    label: '链接到键盘与读屏契约小节',
    fragments: [CONTRACT_REFERENCE],
  },
];

const LIMITS_FACTS: readonly DocFact[] = [
  {
    label: '共享键位 / 焦点 / 播报口径保持不变',
    fragments: ['共享键位 / 焦点 / 播报口径'],
  },
  {
    label: '各游戏视图已接入共享键盘监听',
    fragments: [WIRING_IMPLEMENTED],
  },
  {
    label: '不新增网络请求与存储键',
    fragments: [NO_SIDE_EFFECTS],
  },
];

/** Heading level of one Markdown heading line, or `null` when not a heading. */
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
  return [...lines.slice(0, start + 1), replace(body), ...lines.slice(end)].join(
    '\n',
  );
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

/** Lines that are exactly the given heading (duplicates are errors). */
function headingLines(text: string, heading: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() === heading);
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

function sectionFactsProblems(
  readme: string,
  heading: string,
  title: string,
  facts: readonly DocFact[],
  requireFrameworkLink: boolean,
): string[] {
  const problems: string[] = [];
  const headingCount = headingLines(readme, heading).length;
  if (headingCount !== 1) {
    problems.push(
      `README.md「${title}」应恰好有一个「${heading}」标题，实际 ${headingCount} 个`,
    );
  }
  if (headingCount === 0) {
    problems.push(`README.md 缺少「${heading}」小节`);
    return problems;
  }
  const section = sectionBody(readme, heading);
  if (section === null || section.length === 0) {
    problems.push(`README.md 缺少「${heading}」小节正文`);
    return problems;
  }
  for (const fact of facts) {
    for (const fragment of fact.fragments) {
      if (!section.includes(fragment)) {
        problems.push(
          `README.md「${title}」缺少必需键盘口径（${fact.label}）：${fragment}`,
        );
      }
    }
  }
  if (
    requireFrameworkLink &&
    !localLinkTargets(section).includes('docs/framework.md')
  ) {
    problems.push(
      `README.md「${title}」缺少 docs/framework.md「键盘与读屏契约」链接`,
    );
  }
  return problems;
}

/**
 * Collect every problem in README.md.
 *
 * Shared by the mutation tests so the same checker must fail when a section,
 * required fact, focus / announcer rule, known limitation or contract link
 * disappears.
 */
function collectProblems(readme: string): string[] {
  const problems: string[] = [];

  const overviewCount = headingLines(readme, OVERVIEW_HEADING).length;
  if (overviewCount !== 1) {
    problems.push(
      `README.md 应恰好有一个「${OVERVIEW_HEADING}」标题，实际 ${overviewCount} 个`,
    );
  }
  const overview = sectionBody(readme, OVERVIEW_HEADING);
  if (overview === null || overview.length === 0) {
    problems.push(`README.md 缺少「${OVERVIEW_HEADING}」小节`);
  } else {
    if (!overview.includes(CONTRACT_REFERENCE)) {
      problems.push(
        `README.md「游戏与框架总览」缺少必需键盘与读屏口径（链接到键盘与读屏契约小节）：${CONTRACT_REFERENCE}`,
      );
    }
    for (const game of GAMES) {
      if (!overview.includes(game.title)) {
        problems.push(
          `README.md「游戏与框架总览」缺少六款游戏之一：${game.title}`,
        );
      }
    }
    for (const fact of OVERVIEW_FACTS) {
      for (const fragment of fact.fragments) {
        if (!overview.includes(fragment)) {
          problems.push(
            `README.md「游戏与框架总览」缺少必需键盘与读屏口径（${fact.label}）：${fragment}`,
          );
        }
      }
    }
  }

  for (const game of GAMES) {
    problems.push(
      ...sectionFactsProblems(
        readme,
        game.heading,
        game.title,
        game.facts,
        true,
      ),
    );
  }

  const limitsCount = headingLines(readme, LIMITS_HEADING).length;
  if (limitsCount !== 1) {
    problems.push(
      `README.md 应恰好有一个「${LIMITS_HEADING}」标题，实际 ${limitsCount} 个`,
    );
  }
  const limits = sectionBody(readme, LIMITS_HEADING);
  if (limits === null || limits.length === 0) {
    problems.push(`README.md 缺少「${LIMITS_HEADING}」小节`);
  } else {
    for (const fact of LIMITS_FACTS) {
      for (const fragment of fact.fragments) {
        if (!limits.includes(fragment)) {
          problems.push(
            `README.md「已知限制」缺少键盘与读屏说明（${fact.label}）：${fragment}`,
          );
        }
      }
    }
  }

  const coverageCount = headingLines(readme, BROWSER_COVERAGE_HEADING).length;
  if (coverageCount !== 1) {
    problems.push(
      `README.md 应恰好有一个「${BROWSER_COVERAGE_HEADING}」标题，实际 ${coverageCount} 个`,
    );
  }
  const coverage = sectionBody(readme, BROWSER_COVERAGE_HEADING);
  if (coverage === null || coverage.length === 0) {
    problems.push(`README.md 缺少「${BROWSER_COVERAGE_HEADING}」小节`);
  } else {
    for (const fragment of KEYBOARD_E2E_COVERAGE_FACTS) {
      if (!coverage.includes(fragment)) {
        problems.push(
          `README.md「浏览器覆盖范围」缺少三端键盘闭环说明：${fragment}`,
        );
      }
    }
  }

  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');

describe('README 键盘与读屏文档守卫', () => {
  it('六款游戏玩法段都写明键位、按下 / 松开语义并链接到键盘与读屏契约', () => {
    expect(collectProblems(README_TEXT)).toEqual([]);
  });

  it('每款完整游戏都有独立的玩法小节与键盘说明', () => {
    for (const game of GAMES) {
      expect(headingLines(README_TEXT, game.heading), game.title).toHaveLength(1);
      const section = sectionBody(README_TEXT, game.heading) ?? '';
      expect(section, game.title).not.toBe('');
      for (const fact of game.facts) {
        for (const fragment of fact.fragments) {
          expect(section, `${game.title} 缺少 ${fragment}`).toContain(fragment);
        }
      }
    }
  });

  it('总览与浏览器覆盖范围写明六款游戏、焦点规则、announcer 播报、三端键盘闭环与零新增副作用', () => {
    const overview = sectionBody(README_TEXT, OVERVIEW_HEADING) ?? '';
    for (const game of GAMES) {
      expect(overview, `总览缺少 ${game.title}`).toContain(game.title);
    }
    expect(overview).toContain(FOCUS_RULE);
    expect(overview).toContain(ANNOUNCER_RULE);
    expect(overview).toContain(CONTRACT_REFERENCE);
    expect(overview).toContain(WIRING_IMPLEMENTED);
    expect(overview).toContain(NO_SIDE_EFFECTS);
    expect(overview).toContain(KEYBOARD_E2E_OVERVIEW_FACT);
    expect(overview).not.toContain('键盘监听接入由后续子单完成');

    const coverage = sectionBody(README_TEXT, BROWSER_COVERAGE_HEADING) ?? '';
    for (const fragment of KEYBOARD_E2E_COVERAGE_FACTS) {
      expect(coverage, `浏览器覆盖范围缺少 ${fragment}`).toContain(fragment);
    }
  });

  it('已知限制注明已接入共享键盘监听、共享口径保持不变且不新增网络请求与存储键', () => {
    const limits = sectionBody(README_TEXT, LIMITS_HEADING) ?? '';
    expect(limits).toContain('共享键位 / 焦点 / 播报口径');
    expect(limits).toContain(WIRING_IMPLEMENTED);
    expect(limits).toContain(NO_SIDE_EFFECTS);
    expect(limits).not.toContain('后续子单完成');
  });

  it('删掉任一款游戏的玩法小节后守卫失败', () => {
    for (const game of GAMES) {
      const problems = collectProblems(removeSection(README_TEXT, game.heading));
      expect(
        problems,
        `删除「${game.heading}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`README.md 缺少「${game.heading}」小节`),
        ]),
      );
    }
  });

  it('逐项删除每款游戏的必需键盘片段后守卫都会失败', () => {
    for (const game of GAMES) {
      for (const fact of game.facts) {
        for (const fragment of fact.fragments) {
          const mutated = replaceSectionBody(
            README_TEXT,
            game.heading,
            (body) => {
              const next = body.split(fragment).join('');
              expect(
                next,
                `从「${game.heading}」删除片段「${fragment}」没有产生改动`,
              ).not.toBe(body);
              return next;
            },
          );
          const problems = collectProblems(mutated);
          expect(
            problems,
            `从「${game.heading}」删除片段「${fragment}」后守卫没有失败`,
          ).toEqual(
            expect.arrayContaining([
              expect.stringContaining(
                `README.md「${game.title}」缺少必需键盘口径`,
              ),
            ]),
          );
        }
      }
    }
  });

  it('删掉任一款游戏的键盘与读屏契约链接后守卫失败', () => {
    for (const game of GAMES) {
      const mutated = replaceSectionBody(README_TEXT, game.heading, (body) =>
        body.split('[docs/framework.md](docs/framework.md)').join('docs/framework.md'),
      );
      const problems = collectProblems(mutated);
      expect(
        problems,
        `删除「${game.heading}」的契约链接后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `README.md「${game.title}」缺少 docs/framework.md「键盘与读屏契约」链接`,
          ),
        ]),
      );
    }
  });

  it('删掉镇煞的按下 / 松开任一片段后守卫失败', () => {
    for (const fragment of [
      '按下格挡并开始蓄势',
      '松开时蓄势后棍击、短按只格挡',
      '`Space` 与 `Enter` 各自都有按下（`press`）与松开（`release`）两项',
    ]) {
      const mutated = replaceSectionBody(
        README_TEXT,
        '## 镇煞玩法',
        (body) => body.split(fragment).join(''),
      );
      expect(
        collectProblems(mutated),
        `删除镇煞片段「${fragment}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([
          expect.stringContaining('README.md「镇煞」缺少必需键盘口径'),
        ]),
      );
    }
  });

  it('删掉总览的焦点规则、announcer 播报或契约链接后守卫失败', () => {
    const mutations: readonly {
      readonly label: string;
      readonly fragment: string;
      readonly message: string;
    }[] = [
      {
        label: '焦点规则',
        fragment: FOCUS_RULE,
        message: 'README.md「游戏与框架总览」缺少必需键盘与读屏口径',
      },
      {
        label: 'announcer 播报口径',
        fragment: ANNOUNCER_RULE,
        message: 'README.md「游戏与框架总览」缺少必需键盘与读屏口径',
      },
      {
        label: '键盘与读屏契约链接',
        fragment: CONTRACT_REFERENCE,
        message: 'README.md「游戏与框架总览」缺少必需键盘与读屏口径',
      },
      {
        label: '零新增副作用',
        fragment: NO_SIDE_EFFECTS,
        message: 'README.md「游戏与框架总览」缺少必需键盘与读屏口径',
      },
      {
        label: '六款游戏仅键盘闭环三端接线',
        fragment: KEYBOARD_E2E_OVERVIEW_FACT,
        message: 'README.md「游戏与框架总览」缺少必需键盘与读屏口径',
      },
    ];
    for (const mutation of mutations) {
      const mutated = replaceSectionBody(
        README_TEXT,
        OVERVIEW_HEADING,
        (body) => {
          const next = body.split(mutation.fragment).join('');
          expect(
            next,
            `从总览删除「${mutation.label}」没有产生改动`,
          ).not.toBe(body);
          return next;
        },
      );
      expect(
        collectProblems(mutated),
        `从总览删除「${mutation.label}」后守卫没有失败`,
      ).toEqual(
        expect.arrayContaining([expect.stringContaining(mutation.message)]),
      );
    }

    const coverageMutated = replaceSectionBody(
      README_TEXT,
      BROWSER_COVERAGE_HEADING,
      (body) => body.split('`tests/e2e/minesweeper-keyboard-cases.ts`').join(''),
    );
    expect(coverageMutated).not.toBe(README_TEXT);
    expect(collectProblems(coverageMutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('README.md「浏览器覆盖范围」缺少三端键盘闭环说明'),
      ]),
    );
  });

  it('弱化焦点原生激活规则后守卫失败', () => {
    const mutated = replaceSectionBody(README_TEXT, OVERVIEW_HEADING, (body) =>
      body
        .split('保留原生激活、不触发游戏快捷键')
        .join('仍然会触发游戏快捷键'),
    );
    expect(mutated).not.toBe(README_TEXT);
    expect(collectProblems(mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'README.md「游戏与框架总览」缺少必需键盘与读屏口径（交互控件焦点保留原生激活）',
        ),
      ]),
    );
  });

  it('逐项删除已知限制的键盘与读屏说明后守卫都会失败', () => {
    for (const fact of LIMITS_FACTS) {
      for (const fragment of fact.fragments) {
        const mutated = replaceSectionBody(
          README_TEXT,
          LIMITS_HEADING,
          (body) => {
            const next = body.split(fragment).join('');
            expect(
              next,
              `从已知限制删除片段「${fragment}」没有产生改动`,
            ).not.toBe(body);
            return next;
          },
        );
        expect(
          collectProblems(mutated),
          `从已知限制删除片段「${fragment}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining('README.md「已知限制」缺少键盘与读屏说明'),
          ]),
        );
      }
    }
  });
});
