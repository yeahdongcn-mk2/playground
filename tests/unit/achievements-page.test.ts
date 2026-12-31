// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACHIEVEMENTS_PAGE_TITLE,
  renderAchievementsPage,
  type RenderedAchievementsPage,
} from '../../src/app/achievements-page';
import { achievementUnitLabel } from '../../src/share/achievement-copy';
import { nextAchievement } from '../../src/share/achievement-feedback';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_VERSION,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  unlockedAchievementCount,
  type AchievementEvaluation,
  type AchievementGameId,
  type AchievementProgress,
} from '../../src/share/achievements';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');
const PAGE_SOURCE = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'achievements-page.ts'),
  'utf8',
);
const PAGE_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'achievements-page.css'),
  'utf8',
);

/** Named bindings imported from `./page-shared`, ignoring `type` and aliases. */
function sharedPageImports(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(
    /import\s*\{([^}]*)\}\s*from\s*'\.\/page-shared'/g,
  )) {
    for (const entry of match[1]?.split(',') ?? []) {
      const name = entry
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (name !== undefined && name.length > 0) {
        names.push(name);
      }
    }
  }
  return names;
}

/** Build a complete progress value with every unspecified count at 0. */
function progressWith(
  plays: Readonly<Partial<Record<AchievementGameId, number>>> = {},
  dailyDays = 0,
): AchievementProgress {
  const counts = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    counts[gameId] = plays[gameId] ?? 0;
  }
  return {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays: counts,
    dailyDays,
  };
}

/** Ten rounds in every game plus thirty check-ins unlocks all 18 badges. */
function fullyUnlockedProgress(): AchievementProgress {
  const plays = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    plays[gameId] = 10;
  }
  return progressWith(plays, 30);
}

function render(
  progress: AchievementProgress = progressWith(),
): RenderedAchievementsPage {
  return renderAchievementsPage({ progress, document });
}

function byTestId(root: ParentNode, testId: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (element === null) {
    throw new Error(`missing [data-testid="${testId}"]`);
  }
  return element;
}

/** Every badge node, in document order (the next callout is not a badge). */
function badgesOf(page: HTMLElement): HTMLElement[] {
  return Array.from(
    page.querySelectorAll<HTMLElement>('li[data-testid^="achievement-"]'),
  );
}

function nextBlockOf(page: HTMLElement): HTMLElement {
  return byTestId(page, 'achievement-next');
}

function allGames(count: number): Partial<Record<AchievementGameId, number>> {
  const plays: Partial<Record<AchievementGameId, number>> = {};
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    plays[gameId] = count;
  }
  return plays;
}

function badgeFor(page: HTMLElement, definitionId: string): HTMLElement {
  return byTestId(page, `achievement-${definitionId}`);
}

/** The catalogue entry behind one rendered badge. */
function definitionFor(badge: HTMLElement): (typeof ACHIEVEMENT_CATALOG)[number] {
  const testId = badge.getAttribute('data-testid') ?? '';
  const id = testId.slice('achievement-'.length);
  const definition = ACHIEVEMENT_CATALOG.find((entry) => entry.id === id);
  if (definition === undefined) {
    throw new Error(`badge ${testId} does not match the catalogue`);
  }
  return definition;
}

function evaluationFor(
  progress: AchievementProgress,
  definitionId: string,
): AchievementEvaluation {
  const evaluation = evaluateAchievements(progress).find(
    (entry) => entry.id === definitionId,
  );
  if (evaluation === undefined) {
    throw new Error(`evaluations are missing ${definitionId}`);
  }
  return evaluation;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('achievements page shell', () => {
  it('exports the heading and renders one section with exactly one h1', () => {
    const page = render();

    expect(page.title).toBe('成就墙');
    expect(page.title).toBe(ACHIEVEMENTS_PAGE_TITLE);
    expect(page.element.getAttribute('data-testid')).toBe('achievements-page');
    expect(page.element.tagName).toBe('SECTION');
    expect(page.element.classList.contains('achievements-page')).toBe(true);

    const headings = page.element.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('成就墙');
    expect(page.element.getAttribute('aria-labelledby')).toBe(
      'achievements-title',
    );
  });

  it('renders into the injected document and stays detached until mounted', () => {
    const other = document.implementation.createHTMLDocument('other');

    const page = renderAchievementsPage({
      progress: progressWith(),
      document: other,
    });

    expect(page.element.ownerDocument).toBe(other);
    expect(page.element.isConnected).toBe(false);
    expect(other.querySelector('[data-testid="achievements-page"]')).toBeNull();
    expect(render().element.ownerDocument).toBe(document);
  });

  it('renders the same markup for the same progress without mutating it', () => {
    const progress = progressWith({ snake: 1, '2048': 4 }, 2);
    const snapshot = structuredClone(progress);

    const first = render(progress).element.innerHTML;
    const second = render(progress).element.innerHTML;

    expect(first).toBe(second);
    expect(progress).toEqual(snapshot);
  });
});

describe('achievements page summary', () => {
  it('shows the exact zero-progress summary', () => {
    const page = render(progressWith());

    expect(byTestId(page.element, 'achievements-summary').textContent).toBe(
      '已解锁 0 / 18',
    );
  });

  it('shows the exact fully-unlocked summary', () => {
    const progress = fullyUnlockedProgress();
    const page = render(progress);

    expect(unlockedAchievementCount(progress)).toBe(ACHIEVEMENT_TOTAL);
    expect(byTestId(page.element, 'achievements-summary').textContent).toBe(
      '已解锁 18 / 18',
    );
  });

  it('counts only the badges an evaluation reports as unlocked', () => {
    const progress = progressWith({ snake: 1 }, 2);
    const page = render(progress);

    expect(byTestId(page.element, 'achievements-summary').textContent).toBe(
      `已解锁 ${unlockedAchievementCount(progress)} / ${ACHIEVEMENT_TOTAL}`,
    );
    expect(byTestId(page.element, 'achievements-summary').textContent).toBe(
      '已解锁 1 / 18',
    );
  });
});

describe('achievements page next badge', () => {
  it('renders the next badge under the summary and before the groups', () => {
    const page = render(progressWith());
    const next = nextBlockOf(page.element);
    const summary = byTestId(page.element, 'achievements-summary');
    const groups = page.element.querySelector('.achievements-page__groups');

    expect(next.tagName).toBe('SECTION');
    expect(groups).not.toBeNull();
    expect(
      summary.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      next.compareDocumentPosition(groups as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(next.getAttribute('data-state')).toBe('in-progress');
  });

  it('shows 贪食蛇·首局 and 还差 1 局 for empty progress', () => {
    const progress = progressWith();
    const page = render(progress);
    const next = nextBlockOf(page.element);
    const shared = nextAchievement(progress);
    const label = next.getAttribute('aria-label') ?? '';

    expect(shared?.definition.id).toBe('snake.first');
    expect(next.textContent).toContain('下一枚徽章');
    expect(next.textContent).toContain('贪食蛇·首局');
    expect(next.textContent).toContain('在「贪食蛇」完成 1 局');
    expect(next.textContent).toContain('还差 1 局');
    expect(next.querySelector('.achievements-page__next-title')?.textContent).toBe(
      '贪食蛇·首局',
    );
    expect(
      next.querySelector('.achievements-page__next-condition')?.textContent,
    ).toBe('在「贪食蛇」完成 1 局');
    expect(
      next.querySelector('.achievements-page__next-remaining')?.textContent,
    ).toBe('还差 1 局');
    expect(label).toContain('贪食蛇·首局');
    expect(label).toContain('在「贪食蛇」完成 1 局');
    expect(label).toContain('还差 1 局');
  });

  it('breaks a remaining-progress tie by catalogue order', () => {
    const progress = progressWith(allGames(7));
    const shared = nextAchievement(progress);
    const page = render(progress);
    const next = nextBlockOf(page.element);

    expect(shared?.definition.id).toBe('snake.ten');
    expect(shared?.remaining).toBe(3);
    expect(shared?.unit).toBe('rounds');
    expect(achievementUnitLabel(shared?.unit ?? 'rounds')).toBe('局');
    expect(next.querySelector('.achievements-page__next-title')?.textContent).toBe(
      '贪食蛇·十局',
    );
    expect(next.textContent).toContain('在「贪食蛇」完成 10 局');
    expect(next.textContent).toContain(
      `还差 3 ${achievementUnitLabel(shared?.unit ?? 'rounds')}`,
    );
  });

  it('uses the shared unit for daily badges', () => {
    const progress = progressWith(allGames(1), 2);
    const shared = nextAchievement(progress);
    const page = render(progress);
    const next = nextBlockOf(page.element);

    expect(shared?.definition.id).toBe('daily-3');
    expect(shared?.remaining).toBe(1);
    expect(shared?.unit).toBe('days');
    expect(achievementUnitLabel(shared?.unit ?? 'rounds')).toBe('天');
    expect(next.querySelector('.achievements-page__next-title')?.textContent).toBe(
      '三日打卡',
    );
    expect(next.textContent).toContain('每日一局累计打卡 3 天');
    expect(next.textContent).toContain(
      `还差 1 ${achievementUnitLabel(shared?.unit ?? 'rounds')}`,
    );
  });

  it('shows the complete state when all 18 badges are unlocked', () => {
    const page = render(fullyUnlockedProgress());
    const next = nextBlockOf(page.element);
    const label = next.getAttribute('aria-label') ?? '';

    expect(nextAchievement(fullyUnlockedProgress())).toBeNull();
    expect(next.className).toBe(
      'achievements-page__next achievements-page__next--complete',
    );
    expect(next.getAttribute('data-state')).toBe('complete');
    expect(next.textContent).toContain('18 枚徽章已全部解锁');
    expect(label).toContain('18 枚徽章已全部解锁');
    expect(next.querySelector('.achievements-page__next-title')).toBeNull();
    expect(
      next.querySelector('.achievements-page__next-condition'),
    ).toBeNull();
    expect(next.textContent).not.toContain('还差');
    expect(badgesOf(page.element)).toHaveLength(ACHIEVEMENT_TOTAL);
  });

  it('does not write to storage while rendering either state', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');

    render(progressWith());
    render(fullyUnlockedProgress());

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});

describe('achievements page badges', () => {
  it('renders all 18 badges locked for empty progress, conditions included', () => {
    const page = render(progressWith());
    const badges = badgesOf(page.element);

    expect(badges).toHaveLength(ACHIEVEMENT_TOTAL);
    expect(ACHIEVEMENT_TOTAL).toBe(18);

    for (const badge of badges) {
      const definition = definitionFor(badge);
      expect(badge.getAttribute('data-state')).toBe('locked');
      expect(badge.querySelector('.achievements-page__badge-state')?.textContent).toBe(
        '未解锁',
      );
      // The condition stays visible even when nothing is unlocked.
      expect(badge.textContent).toContain(definition.condition);
      expect(badge.textContent).toContain(`进度 0/${definition.target}`);
    }
  });

  it('renders a partial progress mix with per-badge values', () => {
    const page = render(progressWith({ snake: 1 }, 2));

    const snakeFirst = badgeFor(page.element, 'snake.first');
    expect(snakeFirst.getAttribute('data-state')).toBe('unlocked');
    expect(snakeFirst.getAttribute('data-progress')).toBe('1');
    expect(snakeFirst.getAttribute('data-target')).toBe('1');

    const snakeTen = badgeFor(page.element, 'snake.ten');
    expect(snakeTen.getAttribute('data-state')).toBe('locked');
    expect(snakeTen.getAttribute('data-progress')).toBe('1');
    expect(snakeTen.getAttribute('data-target')).toBe('10');
    expect(snakeTen.textContent).toContain('进度 1/10');

    const allGames = badgeFor(page.element, 'all-games');
    expect(allGames.getAttribute('data-progress')).toBe('1');
    expect(allGames.getAttribute('data-target')).toBe('6');

    const dailyThree = badgeFor(page.element, 'daily-3');
    expect(dailyThree.getAttribute('data-progress')).toBe('2');
    expect(dailyThree.getAttribute('data-target')).toBe('3');
    expect(dailyThree.getAttribute('data-state')).toBe('locked');
  });

  it('renders every badge unlocked when the whole catalogue is earned', () => {
    const page = render(fullyUnlockedProgress());
    const badges = badgesOf(page.element);

    expect(badges).toHaveLength(ACHIEVEMENT_TOTAL);
    for (const badge of badges) {
      expect(badge.getAttribute('data-state')).toBe('unlocked');
      expect(badge.getAttribute('data-progress')).toBe(
        badge.getAttribute('data-target'),
      );
      expect(badge.querySelector('.achievements-page__badge-state')?.textContent).toBe(
        '已解锁',
      );
    }
  });

  it('matches the shared evaluation for every data attribute', () => {
    const progress = progressWith(
      {
        snake: 3,
        tetris: 0,
        '2048': 7,
        breakout: 1,
        minesweeper: 12,
        'zhen-sha': 0,
      },
      5,
    );
    const page = render(progress);
    const badges = badgesOf(page.element);

    expect(badges).toHaveLength(ACHIEVEMENT_CATALOG.length);
    for (const badge of badges) {
      const definition = definitionFor(badge);
      const evaluation = evaluationFor(progress, definition.id);

      expect(badge.getAttribute('data-testid')).toBe(
        `achievement-${definition.id}`,
      );
      expect(badge.getAttribute('data-state')).toBe(
        evaluation.unlocked ? 'unlocked' : 'locked',
      );
      expect(badge.getAttribute('data-progress')).toBe(
        String(evaluation.progress),
      );
      expect(badge.getAttribute('data-target')).toBe(String(evaluation.target));
    }
  });
});

describe('achievements page groups and order', () => {
  it('lists badges in catalogue order', () => {
    const page = render(progressWith());

    expect(badgesOf(page.element).map((badge) => badge.getAttribute('data-testid'))).toEqual(
      ACHIEVEMENT_CATALOG.map(
        (definition) => `achievement-${definition.id}`,
      ),
    );
  });

  it('renders six game groups plus a final global group', () => {
    const page = render(fullyUnlockedProgress());
    const groups = Array.from(
      page.element.querySelectorAll<HTMLElement>(
        '[data-testid^="achievements-group-"]',
      ),
    );

    expect(ACHIEVEMENT_GAME_IDS).toHaveLength(6);
    expect(groups).toHaveLength(7);
    expect(groups.map((group) => group.querySelector('h2')?.textContent)).toEqual(
      ['贪食蛇', '俄罗斯方块', '2048', '打砖块', '扫雷', '镇煞', '全局'],
    );
    expect(
      groups.map((group) => group.querySelectorAll('li').length),
    ).toEqual([2, 2, 2, 2, 2, 2, 6]);

    expect(
      groups.map((group) => group.getAttribute('data-testid')),
    ).toEqual([
      'achievements-group-snake',
      'achievements-group-tetris',
      'achievements-group-2048',
      'achievements-group-breakout',
      'achievements-group-minesweeper',
      'achievements-group-zhen-sha',
      'achievements-group-global',
    ]);
  });
});

describe('achievements page shared page helpers', () => {
  it('imports the shared page helpers instead of keeping local templates', () => {
    const imports = sharedPageImports(PAGE_SOURCE);
    for (const helper of [
      'requireDocument',
      'cardMarkup',
      'listMarkup',
      'homeButtonMarkup',
      'pageElement',
    ]) {
      expect(imports, `achievements-page should import shared ${helper}`).toContain(
        helper,
      );
      expect(
        PAGE_SOURCE,
        `achievements-page should call shared ${helper}`,
      ).toMatch(new RegExp(`\\b${helper}\\s*(?:<[^>]*>\\s*)?\\(`));
      expect(
        PAGE_SOURCE,
        `achievements-page should not keep a local ${helper}`,
      ).not.toMatch(
        new RegExp(`\\b(?:function|const|let|var)\\s+${helper}\\b`),
      );
    }

    // Hand-written copies of the section, badge-list and home-button templates
    // would be behavior-equivalent duplicates the shared helpers already own.
    expect(PAGE_SOURCE).not.toContain('<ul class="achievements-page__badges"');
    expect(PAGE_SOURCE).not.toContain(
      '<section class="achievements-page__group"',
    );
    expect(PAGE_SOURCE).not.toContain('<section class="achievements-page__next');
    expect(PAGE_SOURCE).not.toContain('<a class="button button--ghost');
    expect(PAGE_SOURCE).not.toContain("doc.createElement('section')");
  });

  it('keeps the shared markup output for the sections, badge list and home link', () => {
    const page = render();
    const root = page.element;

    expect(root.className).toBe('achievements-page');
    expect(root.getAttribute('aria-labelledby')).toBe('achievements-title');

    const groups = Array.from(
      root.querySelectorAll<HTMLElement>('.achievements-page__group'),
    );
    expect(groups).toHaveLength(ACHIEVEMENT_GAME_IDS.length + 1);
    for (const group of groups) {
      expect(group.tagName).toBe('SECTION');
      expect(group.getAttribute('data-testid')).toMatch(
        /^achievements-group-/,
      );
      expect(group.getAttribute('aria-labelledby')).toBe(
        group.querySelector('h2')?.getAttribute('id'),
      );
      expect(group.querySelector('ul.achievements-page__badges')).not.toBeNull();
    }

    const next = nextBlockOf(root);
    expect(next.tagName).toBe('SECTION');
    expect(next.className).toBe('achievements-page__next');
    expect(next.getAttribute('data-testid')).toBe('achievement-next');

    const home = byTestId(root, 'achievements-home');
    expect(home.tagName).toBe('A');
    expect(home.className).toBe(
      'button button--ghost achievements-page__home',
    );
    expect(home.getAttribute('href')).toBe('#/');
  });
});

describe('achievements page accessibility text', () => {
  it('names every badge with its title, condition, progress and state', () => {
    const progress = progressWith({ snake: 1, minesweeper: 12 }, 5);
    const page = render(progress);

    for (const badge of badgesOf(page.element)) {
      const definition = definitionFor(badge);
      const evaluation = evaluationFor(progress, definition.id);
      const label = badge.getAttribute('aria-label') ?? '';

      expect(label).toContain(definition.title);
      expect(label).toContain(definition.condition);
      expect(label).toContain(
        `${evaluation.progress}/${evaluation.target}`,
      );
      expect(label).toContain(evaluation.unlocked ? '已解锁' : '未解锁');
    }
  });

  it('shows the title, condition and n/m in the visible badge text', () => {
    const page = render(progressWith({ snake: 3 }, 1));

    for (const badge of badgesOf(page.element)) {
      const definition = definitionFor(badge);
      const evaluation = evaluationFor(
        progressWith({ snake: 3 }, 1),
        definition.id,
      );
      const text = badge.textContent ?? '';

      expect(text).toContain(definition.title);
      expect(text).toContain(definition.condition);
      expect(text).toContain(
        `${evaluation.progress}/${evaluation.target}`,
      );
    }
  });

  it('labels the only group heading and the hub link', () => {
    const page = render();
    const home = byTestId(page.element, 'achievements-home');

    expect(home.tagName).toBe('A');
    expect(home.getAttribute('href')).toBe('#/');
    expect(home.textContent).toBe('返回大厅');
    expect(home.classList.contains('button')).toBe(true);

    const groups = page.element.querySelectorAll('.achievements-page__group');
    for (const group of groups) {
      const heading = group.querySelector('h2');
      const labelledBy = group.getAttribute('aria-labelledby');
      expect(heading).not.toBeNull();
      expect(labelledBy).toBe(heading?.getAttribute('id'));
    }
  });
});

describe('achievements page escaping', () => {
  it('escapes catalogue titles and conditions instead of injecting markup', async () => {
    const title = '<img src=x onerror="alert(1)">·首局';
    const condition = '<script>alert(2)</script>';
    const definition = {
      id: 'snake.first',
      gameId: 'snake' as AchievementGameId,
      title,
      condition,
      target: 1,
    };

    vi.resetModules();
    vi.doMock('../../src/share/achievements', () => ({
      ACHIEVEMENT_CATALOG: [definition],
      ACHIEVEMENT_GAME_IDS: ['snake'],
      ACHIEVEMENT_TOTAL: 1,
      evaluateAchievements: () => [
        { id: 'snake.first', unlocked: false, progress: 0, target: 1 },
      ],
      unlockedAchievementCount: () => 0,
    }));

    try {
      const module = await import('../../src/app/achievements-page');
      const page = module.renderAchievementsPage({
        progress: progressWith(),
        document,
      });
      const badge = byTestId(page.element, 'achievement-snake.first');
      const next = nextBlockOf(page.element);

      expect(page.element.querySelector('img')).toBeNull();
      expect(page.element.querySelector('script')).toBeNull();
      expect(
        badge.querySelector('.achievements-page__badge-title')?.textContent,
      ).toBe(title);
      expect(
        badge.querySelector('.achievements-page__badge-condition')
          ?.textContent,
      ).toBe(condition);
      expect(badge.textContent).toContain(condition);
      expect(badge.getAttribute('aria-label')).toContain(title);
      expect(
        next.querySelector('.achievements-page__next-title')?.textContent,
      ).toBe(title);
      expect(
        next.querySelector('.achievements-page__next-condition')?.textContent,
      ).toBe(condition);
      expect(next.textContent).toContain('还差 1 局');
      expect(next.getAttribute('aria-label')).toContain(title);
      expect(next.getAttribute('aria-label')).toContain(condition);
    } finally {
      vi.doUnmock('../../src/share/achievements');
      vi.resetModules();
    }
  });

  it('keeps every catalogue and progress interpolation behind escapeHtml', () => {
    expect(PAGE_SOURCE).toMatch(/import\s*{\s*escapeHtml\s*}/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(definition\.title\)/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(definition\.condition\)/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(group\.title\)/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(progressText\)/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(title\)/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(condition\)/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(remainingText\)/);
  });
});

describe('achievements page purity and styles', () => {
  it('never reads storage, the clock or the network', () => {
    expect(PAGE_SOURCE).not.toMatch(/core\/storage/);
    expect(PAGE_SOURCE).not.toMatch(/localStorage|sessionStorage/);
    expect(PAGE_SOURCE).not.toMatch(/Date\.now|new Date\(/);
    expect(PAGE_SOURCE).not.toMatch(/\bfetch\s*\(/);
    expect(PAGE_SOURCE).not.toMatch(/XMLHttpRequest|WebSocket/);
    expect(PAGE_SOURCE).not.toMatch(/__playground\s*=/);
    expect(PAGE_SOURCE).toMatch(/evaluateAchievements\(/);
    expect(PAGE_SOURCE).toMatch(/unlockedAchievementCount\(/);
    // The next badge and its unit key come from the shared contract, and the
    // visible unit label comes only from the shared copy table, never a local
    // ordering or unit table.
    expect(PAGE_SOURCE).toMatch(/nextAchievement\(/);
    expect(PAGE_SOURCE).toMatch(
      /import\s+\{\s*achievementUnitLabel\s*\}\s+from\s+'\.\.\/share\/achievement-copy'/,
    );
    expect(PAGE_SOURCE).toMatch(/achievementUnitLabel\(next\.unit\)/);
    expect(PAGE_SOURCE).not.toMatch(/\bachievementUnit\s*\(/);
    expect(PAGE_SOURCE).not.toMatch(
      /Record<\s*AchievementUnit|rounds\s*:|['"](?:局|天|款)['"]/,
    );
  });

  it('keeps the 44px touch target and the reduced-motion opt-out in CSS', () => {
    expect(PAGE_CSS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(PAGE_CSS).toMatch(/animation:\s*none\s*!important/);
    expect(PAGE_CSS).toMatch(/transition:\s*none\s*!important/);
    expect(PAGE_CSS).toMatch(
      /\.achievements-page__home\s*{[^}]*min-height:\s*44px/s,
    );
    expect(PAGE_CSS).toMatch(/overflow-wrap:\s*anywhere/);
    expect(PAGE_CSS).toMatch(/min-width:\s*0/);
    expect(PAGE_CSS).toMatch(
      /\.achievements-page__next\s*{[^}]*min-width:\s*0/s,
    );
    expect(PAGE_CSS).toMatch(
      /\.achievements-page__next\s*{[^}]*overflow-wrap:\s*anywhere/s,
    );
  });
});
