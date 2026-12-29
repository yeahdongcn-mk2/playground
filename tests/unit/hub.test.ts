// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderHub } from '../../src/app/hub';
import type { PlayHistoryReader } from '../../src/app/play-history';
import { games } from '../../src/games/registry';
import {
  ACHIEVEMENT_PROGRESS_VERSION,
  type AchievementGameId,
  type AchievementProgress,
} from '../../src/share/achievements';

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const NO_HISTORY: PlayHistoryReader = { lastPlayed: () => null };

/** The six games the achievement catalogue tracks, in catalogue order. */
const TRACKED_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const satisfies readonly AchievementGameId[];

/** The five tracked games that stay in the grid; zhen-sha is the hero card. */
const GRID_IDS = ['snake', 'tetris', '2048', 'breakout', 'minesweeper'] as const;

/**
 * Build a complete progress value with the same shape `recordAchievementPlay`
 * writes: every tracked game is present and every count defaults to 0.
 */
function progress(
  plays: Partial<Record<AchievementGameId, number>> = {},
): AchievementProgress {
  return {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays: {
      snake: plays.snake ?? 0,
      tetris: plays.tetris ?? 0,
      '2048': plays['2048'] ?? 0,
      breakout: plays.breakout ?? 0,
      minesweeper: plays.minesweeper ?? 0,
      'zhen-sha': plays['zhen-sha'] ?? 0,
    },
    dailyDays: 0,
  };
}

function renderRoot(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

function achievementLine(
  root: ParentNode,
  gameId: string,
): HTMLElement | null {
  return root.querySelector<HTMLElement>(
    `[data-testid="game-card-achievements-${gameId}"]`,
  );
}

describe('hub achievement progress', () => {
  it('draws one line on the hero and all five tracked grid cards', () => {
    const root = renderRoot(renderHub(games, NO_HISTORY, NOW, progress()));
    const hero = root.querySelector('.hero');
    const grid = root.querySelector('.game-grid');
    expect(hero).not.toBeNull();
    expect(grid).not.toBeNull();

    for (const id of TRACKED_IDS) {
      const card = root.querySelector(`[data-testid="game-card-${id}"]`);
      expect(card, `${id} card`).not.toBeNull();
      expect(achievementLine(card as ParentNode, id)?.textContent).toBe(
        '成就 0/2',
      );
    }
    // zhen-sha stays the hero card; the other five stay in the grid.
    expect(achievementLine(hero as ParentNode, 'zhen-sha')).not.toBeNull();
    for (const id of GRID_IDS) {
      expect(achievementLine(grid as ParentNode, id)).not.toBeNull();
    }
    expect(
      root.querySelectorAll('[data-testid^="game-card-achievements-"]'),
    ).toHaveLength(6);
  });

  it('shows 1/2 exactly when one round of that game has finished', () => {
    const root = renderRoot(
      renderHub(games, NO_HISTORY, NOW, progress({ snake: 1 })),
    );

    expect(achievementLine(root, 'snake')?.textContent).toBe('成就 1/2');
    for (const id of TRACKED_IDS) {
      if (id === 'snake') {
        continue;
      }
      expect(achievementLine(root, id)?.textContent).toBe('成就 0/2');
    }
  });

  it('shows 2/2 at ten rounds, keeps nine at 1/2 and clamps larger counts', () => {
    const root = renderRoot(
      renderHub(
        games,
        NO_HISTORY,
        NOW,
        progress({ snake: 10, tetris: 11, '2048': 9 }),
      ),
    );

    expect(achievementLine(root, 'snake')?.textContent).toBe('成就 2/2');
    expect(achievementLine(root, 'tetris')?.textContent).toBe('成就 2/2');
    expect(achievementLine(root, '2048')?.textContent).toBe('成就 1/2');
    expect(achievementLine(root, 'breakout')?.textContent).toBe('成就 0/2');
  });

  it('omits the line for the blank canvas', () => {
    const root = renderRoot(renderHub(games, NO_HISTORY, NOW, progress()));

    const blankCard = root.querySelector('[data-testid="game-card-blank"]');
    expect(blankCard).not.toBeNull();
    expect(achievementLine(blankCard as ParentNode, 'blank')).toBeNull();
    expect(
      root.querySelector('[data-testid="game-card-achievements-blank"]'),
    ).toBeNull();
  });

  it('keeps the description, last-played line and open CTA on every card', () => {
    const history: PlayHistoryReader = {
      lastPlayed: (gameId) => (gameId === 'snake' ? NOW - 3 * 60_000 : null),
    };
    const root = renderRoot(
      renderHub(games, history, NOW, progress({ tetris: 1 })),
    );

    for (const id of TRACKED_IDS) {
      const card = root.querySelector<HTMLElement>(
        `[data-testid="game-card-${id}"]`,
      );
      expect(card, `${id} card`).not.toBeNull();
      const game = games.find((candidate) => candidate.meta.id === id);
      expect(game, `${id} registry entry`).toBeDefined();
      expect(card?.textContent).toContain(game?.meta.description);
      expect(
        card?.querySelector(`[data-testid="game-card-last-played-${id}"]`),
      ).not.toBeNull();
      expect(card?.querySelector('.game-card-cta')?.textContent).toContain(
        '打开',
      );
      expect(achievementLine(card as ParentNode, id)).not.toBeNull();
    }

    expect(
      root
        .querySelector('[data-testid="game-card-last-played-snake"]')
        ?.textContent,
    ).toContain('3 分钟前');
    expect(
      root.querySelector('[data-testid="game-card-last-played-tetris"]')
        ?.textContent,
    ).toContain('还没玩过');
  });

  it('keeps the existing two- and three-argument calls rendering', () => {
    // The progress argument is optional: the older call shapes must keep
    // producing a complete hub. With no injected progress they render the
    // empty progress (0/2) for the six tracked cards.
    const twoArguments = renderHub(games, NO_HISTORY);
    const threeArguments = renderHub(games, NO_HISTORY, NOW);

    for (const html of [twoArguments, threeArguments]) {
      const root = renderRoot(html);
      expect(root.querySelector('#hero-title')).not.toBeNull();
      // One featured link plus the six grid entries (five tracked + blank).
      expect(root.querySelectorAll('a.game-card')).toHaveLength(7);
      expect(achievementLine(root, 'snake')?.textContent).toBe('成就 0/2');
      expect(achievementLine(root, 'zhen-sha')?.textContent).toBe('成就 0/2');
      expect(achievementLine(root, 'blank')).toBeNull();
      expect(html).not.toContain('undefined');

      // The lobby keeps one entry into the about page and no longer carries
      // the developer-facing framework blocks it used to own.
      const aboutLinks = root.querySelectorAll('a[href="#/about"]');
      expect(aboutLinks).toHaveLength(1);
      expect(aboutLinks[0]?.textContent).toContain('这个街机厅是怎么造的');
      expect(aboutLinks[0]?.getAttribute('data-testid')).toBe('enter-about');
      expect(root.querySelector('#features')).toBeNull();
      expect(root.querySelector('#start')).toBeNull();
      expect(root.querySelector('.game-card--placeholder')).toBeNull();
      expect(html).not.toContain('共享框架做了什么');
      expect(html).not.toContain('三步跑起来');
    }
  });
});

describe('hub shared page helpers', () => {
  const HUB_SOURCE = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'app', 'hub.ts'),
    'utf8',
  );

  it('reuses page-shared buttons, cards, formatting and templates', () => {
    expect(HUB_SOURCE).toMatch(
      /import\s*\{[^}]*\bbuttonMarkup\b[^}]*\}\s*from\s*'\.\/page-shared'/,
    );
    // Assert call/tag syntax so an import left behind after reverting every
    // call site cannot satisfy the check.
    for (const [helper, callSite] of [
      ['buttonMarkup', /\bbuttonMarkup\s*\(/],
      ['cardMarkup', /\bcardMarkup\s*\(/],
      ['formatCount', /\bformatCount\s*\(/],
      ['formatDuration', /\bformatDuration\s*\(/],
      ['html', /\bhtml`/],
      ['rawHtml', /\brawHtml\s*\(/],
    ] as const) {
      expect(
        HUB_SOURCE,
        `${helper} must be used at a call site, not only imported`,
      ).toMatch(callSite);
    }
    expect(HUB_SOURCE).not.toContain('function formatCount');
    expect(HUB_SOURCE).not.toContain('function formatGhostDuration');
    expect(HUB_SOURCE).not.toContain('Math.round(elapsedMs / 10)');
    expect(HUB_SOURCE).not.toContain('<a class="button');
    expect(HUB_SOURCE).not.toContain('<a class="game-card');
    expect(HUB_SOURCE).not.toContain('<section class="hub-ghost"');
  });

  it('keeps the hero feature card and grid cards on one shared card renderer', () => {
    const root = renderRoot(renderHub(games, NO_HISTORY, NOW, progress()));

    const heroCard = root.querySelector<HTMLAnchorElement>(
      '.hero [data-testid="game-card-zhen-sha"]',
    );
    expect(heroCard).not.toBeNull();
    expect(heroCard?.classList.contains('game-card')).toBe(true);
    expect(heroCard?.classList.contains('game-card--feature')).toBe(true);
    expect(heroCard?.getAttribute('href')).toBe('#/games/zhen-sha');

    for (const id of GRID_IDS) {
      const card = root.querySelector(`.game-grid [data-testid="game-card-${id}"]`);
      expect(card, `${id} card`).not.toBeNull();
      expect(card?.classList.contains('game-card')).toBe(true);
      expect(card?.classList.contains('game-card--feature')).toBe(false);
    }
  });
});
