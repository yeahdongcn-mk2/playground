import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the four difficulty-enabled games in README.md
 * (Issue #1271, docs subtask).
 *
 * The four gameplay sections own the user-facing difficulty contract: three
 * shared tiers, the 44px selector, the per-game local preference key, the
 * challenge-link round tier, and the daily normal tier that leaves the local
 * preference alone. Every required statement is represented by literal
 * fragments. The checker parses each section body (not the whole README) and
 * the mutation tests at the bottom prove that deleting any one required fact
 * makes it fail.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README_PATH = join(ROOT, 'README.md');
const FRAMEWORK_PATH = join(ROOT, 'docs', 'framework.md');

/** Section 9 and the difficulty contract subsection that README links to. */
const SERVICES_HEADING = '## 9. 共享服务';
const DIFFICULTY_SUBSECTION_HEADING =
  '### 共享难度契约（`src/share/difficulty.ts` 与各游戏 `difficulty.ts`）';

interface GameDoc {
  readonly id: 'snake' | 'tetris' | '2048' | 'breakout';
  readonly heading: string;
  readonly title: string;
  readonly storageKey: string;
}

const GAMES: readonly GameDoc[] = [
  {
    id: 'snake',
    heading: '## 贪食蛇玩法',
    title: '贪食蛇',
    storageKey: 'playground:v1:snake.difficulty',
  },
  {
    id: 'tetris',
    heading: '## 俄罗斯方块玩法',
    title: '俄罗斯方块',
    storageKey: 'playground:v1:tetris.difficulty',
  },
  {
    id: '2048',
    heading: '## 2048 玩法',
    title: '2048',
    storageKey: 'playground:v1:2048.difficulty',
  },
  {
    id: 'breakout',
    heading: '## 打砖块玩法',
    title: '打砖块',
    storageKey: 'playground:v1:breakout.difficulty',
  },
];

/**
 * Required fragments every one of the four gameplay sections must keep.
 *
 * `fragments` all have to appear in the same section; `label` names the fact
 * in failure messages. The mutation test removes each fragment one at a time,
 * so each fragment must be independently necessary.
 */
const SHARED_FACTS: readonly {
  readonly label: string;
  readonly fragments: readonly string[];
}[] = [
  {
    label: '三档名称与英文标识（简单 / 普通 / 困难，easy / normal / hard）',
    fragments: ['简单（`easy`）/ 普通（`normal`）/ 困难（`hard`）三档'],
  },
  {
    label: '默认普通',
    fragments: ['默认普通'],
  },
  {
    label: '选中态用 aria-pressed 标记',
    fragments: ['选中态用 `aria-pressed` 标记'],
  },
  {
    label: '选择器按钮触控高度 44px',
    fragments: ['按钮触控高度 44px'],
  },
  {
    label: '只有显式切档才写入本地偏好',
    fragments: ['只有显式切档才写入本地偏好'],
  },
  {
    label: '进入、重开或结束一局都不会改写本地偏好',
    fragments: ['进入、重开或结束一局都不会改写本地偏好'],
  },
  {
    label: '缺失或非法值回退普通',
    fragments: ['缺失或非法值回退普通'],
  },
  {
    label: '挑战链接携带并固定该局难度（三档均可）',
    fragments: ['挑战链接携带并固定该局难度（三档均可）'],
  },
  {
    label: '挑战链接打开后按链接档位开局与重开且不覆盖本地偏好',
    fragments: ['打开后按链接档位开局与重开且不覆盖本地偏好'],
  },
  {
    label: '每日一局固定以普通（normal）开局且不读取也不改写本地偏好',
    fragments: [
      '每日一局固定以普通（`normal`）开局，不读取也不改写本地偏好',
    ],
  },
  {
    label: '挑战与每日对局中显式切档仍按共享规则写入本地偏好',
    fragments: ['玩家在这两类对局中显式切档仍按共享规则写入本地偏好'],
  },
  {
    label: '规则表数值为普通档默认值',
    fragments: ['上方规则表数值为普通（`normal`）档默认值'],
  },
  {
    label: '三档差异链接到共享难度契约小节',
    fragments: [
      '三档差异见 [docs/framework.md](docs/framework.md) 的「共享难度契约」小节',
    ],
  },
];

/** Required local-preference clause, whose storage key is per game. */
function localPreferenceFragment(game: GameDoc): string {
  return `本地偏好按游戏键 \`${game.storageKey}\` 记忆`;
}

/** Every required fact for one game, including its own preference key clause. */
function requiredFacts(game: GameDoc): readonly {
  readonly label: string;
  readonly fragments: readonly string[];
}[] {
  return [
    {
      label: '本地偏好按游戏键记忆',
      fragments: [localPreferenceFragment(game)],
    },
    ...SHARED_FACTS,
  ];
}

/** Every literal clause whose deletion must fail the guard for one game. */
function gameFactFragments(game: GameDoc): string[] {
  return requiredFacts(game).flatMap((fact) => [...fact.fragments]);
}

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

/**
 * Collect every problem in README.md.
 *
 * Shared by the mutation tests so the same checker must fail when a section,
 * fact, storage key or link disappears.
 */
function frameworkProblems(framework: string | null): string[] {
  if (framework === null) {
    return ['共享难度契约链接目标不存在：docs/framework.md'];
  }
  const problems: string[] = [];
  const headingCount = headingLines(framework, DIFFICULTY_SUBSECTION_HEADING).length;
  if (headingCount !== 1) {
    problems.push(
      `docs/framework.md 应恰好有一个「共享难度契约」小节标题，实际 ${headingCount} 个：${DIFFICULTY_SUBSECTION_HEADING}`,
    );
  }
  const services = sectionBody(framework, SERVICES_HEADING);
  if (services === null) {
    problems.push('docs/framework.md 缺少第 9 节「共享服务」');
  } else if (headingLines(services, DIFFICULTY_SUBSECTION_HEADING).length === 0) {
    problems.push(
      `docs/framework.md 第 9 节「共享服务」缺少小节标题：${DIFFICULTY_SUBSECTION_HEADING}`,
    );
  }
  return problems;
}

function collectProblems(
  readme: string,
  framework: string | null = FRAMEWORK_TEXT,
): string[] {
  const problems: string[] = [];
  let previousStart = -1;

  for (const game of GAMES) {
    const headingCount = headingLines(readme, game.heading).length;
    if (headingCount !== 1) {
      problems.push(
        `README.md「${game.title}」应恰好有一个「${game.heading}」标题，实际 ${headingCount} 个`,
      );
    }
    const start = readme.indexOf(game.heading);
    if (start < 0) {
      problems.push(`README.md 缺少「${game.heading}」小节`);
      continue;
    }
    if (start < previousStart) {
      problems.push(
        `README.md「${game.heading}」必须排在上一款玩法小节之后`,
      );
    }
    previousStart = start;

    const section = sectionBody(readme, game.heading);
    if (section === null) {
      problems.push(`README.md 缺少「${game.heading}」小节正文`);
      continue;
    }
    if (section.length === 0) {
      problems.push(`README.md「${game.title}」玩法小节正文为空`);
      continue;
    }

    for (const fact of requiredFacts(game)) {
      for (const fragment of fact.fragments) {
        if (!section.includes(fragment)) {
          problems.push(
            `README.md「${game.title}」玩法段缺少必需事实（${fact.label}）：${fragment}`,
          );
        }
      }
    }

    if (!section.includes(game.storageKey)) {
      problems.push(
        `README.md「${game.title}」玩法段缺少本地偏好键：${game.storageKey}`,
      );
    }
    for (const other of GAMES) {
      if (other.id !== game.id && section.includes(other.storageKey)) {
        problems.push(
          `README.md「${game.title}」玩法段不应出现其它游戏的本地偏好键：${other.storageKey}`,
        );
      }
    }

    const targets = localLinkTargets(section);
    if (!targets.includes('docs/framework.md')) {
      problems.push(
        `README.md「${game.title}」玩法段缺少共享难度契约链接：docs/framework.md`,
      );
    }
  }

  problems.push(...frameworkProblems(framework));
  if (readme.includes('难度只来自砖块行数与球速')) {
    problems.push(
      'README.md 仍保留过时表述：打砖块难度只来自砖块行数与球速',
    );
  }
  return problems;
}

const README_TEXT = readFileSync(README_PATH, 'utf8');
const FRAMEWORK_TEXT = existsSync(FRAMEWORK_PATH)
  ? readFileSync(FRAMEWORK_PATH, 'utf8')
  : null;

describe('README 四款游戏难度文档守卫', () => {
  it('四款玩法段都写明难度选择器、本地偏好、挑战链接与每日固定普通', () => {
    expect(collectProblems(README_TEXT)).toEqual([]);
  });

  it('每款游戏都有独立的玩法小节标题', () => {
    for (const game of GAMES) {
      expect(headingLines(README_TEXT, game.heading)).toHaveLength(1);
      expect(sectionBody(README_TEXT, game.heading) ?? '').not.toBe('');
    }
  });

  it('每款游戏只写自己的本地偏好键', () => {
    for (const game of GAMES) {
      const section = sectionBody(README_TEXT, game.heading) ?? '';
      expect(section).toContain(game.storageKey);
      for (const other of GAMES) {
        if (other.id !== game.id) {
          expect(section).not.toContain(other.storageKey);
        }
      }
    }
  });

  it('链接目标 docs/framework.md 存在', () => {
    expect(existsSync(FRAMEWORK_PATH)).toBe(true);
  });

  it('docs/framework.md 第 9 节有唯一的共享难度契约小节标题', () => {
    const framework = FRAMEWORK_TEXT;
    expect(framework).not.toBeNull();
    const text = framework ?? '';
    const services = sectionBody(text, SERVICES_HEADING);
    expect(services).not.toBeNull();
    expect(headingLines(services ?? '', DIFFICULTY_SUBSECTION_HEADING)).toHaveLength(1);
    expect(headingLines(text, DIFFICULTY_SUBSECTION_HEADING)).toHaveLength(1);
  });

  it('删掉 docs/framework.md 的共享难度契约小节标题后守卫失败', () => {
    const framework = FRAMEWORK_TEXT ?? '';
    const mutated = framework.replace(DIFFICULTY_SUBSECTION_HEADING, '');
    expect(mutated).not.toBe(framework);
    const problems = collectProblems(README_TEXT, mutated);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md 应恰好有一个「共享难度契约」小节标题，实际 0 个',
        ),
      ]),
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md 第 9 节「共享服务」缺少小节标题',
        ),
      ]),
    );
  });

  it('改名 docs/framework.md 的共享难度契约小节标题后守卫失败', () => {
    const framework = FRAMEWORK_TEXT ?? '';
    const renamed = '### 共享难度契约（`docs/framework.md`）';
    const mutated = framework.replace(DIFFICULTY_SUBSECTION_HEADING, renamed);
    expect(mutated).not.toBe(framework);
    const problems = collectProblems(README_TEXT, mutated);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md 应恰好有一个「共享难度契约」小节标题，实际 0 个',
        ),
      ]),
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md 第 9 节「共享服务」缺少小节标题',
        ),
      ]),
    );
  });

  it('重复 docs/framework.md 的共享难度契约小节标题后守卫失败', () => {
    const framework = FRAMEWORK_TEXT ?? '';
    const mutated = framework.replace(
      DIFFICULTY_SUBSECTION_HEADING,
      `${DIFFICULTY_SUBSECTION_HEADING}\n\n${DIFFICULTY_SUBSECTION_HEADING}`,
    );
    expect(mutated).not.toBe(framework);
    expect(collectProblems(README_TEXT, mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md 应恰好有一个「共享难度契约」小节标题，实际 2 个',
        ),
      ]),
    );
  });

  it('把共享难度契约小节标题移出第 9 节后守卫失败', () => {
    const framework = FRAMEWORK_TEXT ?? '';
    const mutated = `${framework.replace(
      DIFFICULTY_SUBSECTION_HEADING,
      '',
    )}\n${DIFFICULTY_SUBSECTION_HEADING}\n`;
    expect(mutated).not.toBe(framework);
    expect(collectProblems(README_TEXT, mutated)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'docs/framework.md 第 9 节「共享服务」缺少小节标题',
        ),
      ]),
    );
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

  it('逐项删除每款游戏的必需事实片段后守卫都会失败', () => {
    for (const game of GAMES) {
      for (const fragment of gameFactFragments(game)) {
        const mutated = replaceSectionBody(
          README_TEXT,
          game.heading,
          (body) => body.split(fragment).join(''),
        );
        const problems = collectProblems(mutated);
        expect(
          problems,
          `从「${game.heading}」删除片段「${fragment}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(
              `README.md「${game.title}」玩法段缺少必需事实`,
            ),
          ]),
        );
      }
    }
  });

  it('删除或弱化必需事实的局部片段后守卫也会失败', () => {
    const mutations: readonly {
      readonly label: string;
      readonly apply: (body: string) => string;
    }[] = [
      {
        label: '删掉挑战链接的「（三档均可）」',
        apply: (body) => body.split('（三档均可）').join(''),
      },
      {
        label: '把「不读取也不改写本地偏好」弱化为「不改写本地偏好」',
        apply: (body) =>
          body.split('不读取也不改写本地偏好').join('不改写本地偏好'),
      },
      {
        label: '把「只有显式切档才写入本地偏好」弱化为写入缓存',
        apply: (body) =>
          body
            .split('只有显式切档才写入本地偏好')
            .join('只有显式切档才写入缓存'),
      },
      {
        label: '把「进入、重开或结束一局都不会改写本地偏好」弱化为不会改写棋盘',
        apply: (body) =>
          body
            .split('进入、重开或结束一局都不会改写本地偏好')
            .join('进入、重开或结束一局都不会改写棋盘'),
      },
    ];

    for (const game of GAMES) {
      for (const mutation of mutations) {
        const mutated = replaceSectionBody(README_TEXT, game.heading, (body) => {
          const next = mutation.apply(body);
          expect(
            next,
            `从「${game.heading}」做变异「${mutation.label}」没有产生改动`,
          ).not.toBe(body);
          return next;
        });
        const problems = collectProblems(mutated);
        expect(
          problems,
          `从「${game.heading}」做变异「${mutation.label}」后守卫没有失败`,
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(
              `README.md「${game.title}」玩法段缺少必需事实`,
            ),
          ]),
        );
      }
    }
  });

  it('把本地偏好键删掉或换成另一款游戏的键后守卫失败', () => {
    for (const game of GAMES) {
      const removed = replaceSectionBody(README_TEXT, game.heading, (body) =>
        body.split(game.storageKey).join(''),
      );
      expect(collectProblems(removed)).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `README.md「${game.title}」玩法段缺少本地偏好键：${game.storageKey}`,
          ),
        ]),
      );

      const foreign = GAMES.find((other) => other.id !== game.id);
      if (foreign === undefined) {
        throw new Error('测试夹具至少需要另一款游戏');
      }
      const swapped = replaceSectionBody(README_TEXT, game.heading, (body) =>
        body.split(game.storageKey).join(foreign.storageKey),
      );
      expect(collectProblems(swapped)).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `README.md「${game.title}」玩法段缺少本地偏好键：${game.storageKey}`,
          ),
          expect.stringContaining(
            `README.md「${game.title}」玩法段不应出现其它游戏的本地偏好键：${foreign.storageKey}`,
          ),
        ]),
      );
    }
  });

  it('删掉 docs/framework.md 共享难度契约链接后守卫失败', () => {
    for (const game of GAMES) {
      const mutated = replaceSectionBody(README_TEXT, game.heading, (body) =>
        body.split('[docs/framework.md](docs/framework.md)').join(''),
      );
      expect(collectProblems(mutated)).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            `README.md「${game.title}」玩法段缺少共享难度契约链接：docs/framework.md`,
          ),
        ]),
      );
    }
  });
});
