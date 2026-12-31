// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { setFlagsFromString } from 'node:v8';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GamepadEvent,
  GamepadListener,
  GamepadRuntime,
  GamepadSubscriptionOptions,
} from '../core/gamepad';
import { StorageService, type KeyValueStore } from '../core/storage';
import {
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_STORAGE_KEY,
  ACHIEVEMENT_PROGRESS_VERSION,
  type AchievementProgress,
} from '../share/achievements';
import { bestScoreStorageKey } from '../share/best-scores';
import { resetBestScoreLockStatus } from '../share/best-score-lock';
import { createDailyRecords } from '../share/daily-record';
import {
  gamepadHintFor,
  type GamepadAction,
} from '../share/gamepad-controls';
import { createReportHistory } from '../share/report-history';
import {
  runSaveStorageKey,
  type RunSaveGameId,
} from '../share/run-save';
import * as templateHelpers from './game-view-templates';
import {
  announcerHtml,
  connectGamepadView,
  createBestScoreTracker,
  createGamepadView,
  createResumeController,
  createSettlementActions,
  difficultyButtonsHtml,
  gameHeadingHtml,
  gameOverlayHtml,
  gamePageShellHtml,
  panelCardHtml,
  syncDifficultySelector,
  syncResumePrompt,
  type GamepadViewOptions,
} from './game-view-shared';

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function service(store: KeyValueStore = new MemoryStore()): StorageService {
  return new StorageService(store);
}

const NAMESPACE = 'playground:v1';

function namespaced(key: string): string {
  return `${NAMESPACE}:${key}`;
}

function seedAchievements(store: MemoryStore): void {
  const plays = {} as Record<string, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    plays[gameId] = 0;
  }
  const progress: AchievementProgress = {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays: plays as AchievementProgress['plays'],
    dailyDays: 0,
  };
  store.setItem(
    namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
    JSON.stringify(progress),
  );
}

class ManualLocks {
  private readonly jobs: Array<() => void> = [];

  readonly requests: string[] = [];

  request(name: string, callback: () => unknown): Promise<unknown> {
    this.requests.push(name);
    return new Promise((resolve, reject) => {
      this.jobs.push(() => {
        try {
          resolve(callback());
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  runNext(): void {
    this.jobs.shift()?.();
  }
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function forceGarbageCollection(): (() => void) | null {
  const exposed = (globalThis as { readonly gc?: () => void }).gc;
  if (typeof exposed === 'function') {
    return exposed;
  }
  setFlagsFromString('--expose_gc');
  const gc: unknown = runInNewContext('gc');
  return typeof gc === 'function' ? (gc as () => void) : null;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetBestScoreLockStatus();
  document.body.innerHTML = '';
});

describe('syncDifficultySelector', () => {
  it('syncs only buttons inside the shared selector', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-testid="difficulty-selector">
        <button data-difficulty="easy">易</button>
        <button data-difficulty="normal">中</button>
        <button data-difficulty="hard">难</button>
      </div>
      <button data-difficulty="easy">outside</button>
    `;
    const outside = root.querySelector<HTMLButtonElement>(
      'button[data-difficulty="easy"]:not([data-testid] button)',
    );

    syncDifficultySelector(root, 'hard');
    expect(
      Array.from(
        root.querySelectorAll('[data-testid="difficulty-selector"] button'),
      ).map((button) => button.getAttribute('aria-pressed')),
    ).toEqual(['false', 'false', 'true']);
    expect(outside?.getAttribute('aria-pressed')).toBeNull();

    syncDifficultySelector(root, 'normal');
    expect(
      Array.from(
        root.querySelectorAll('[data-testid="difficulty-selector"] button'),
      ).map((button) => button.getAttribute('aria-pressed')),
    ).toEqual(['false', 'true', 'false']);
  });

  it('clears every button for a null difficulty and accepts a caller selector', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-testid="difficulty-selector">
        <button data-difficulty="easy">易</button>
        <button data-difficulty="normal">中</button>
      </div>
      <div data-testid="difficulty-presets">
        <button data-difficulty="beginner">初级</button>
        <button data-difficulty="intermediate">中级</button>
        <button data-difficulty="expert">高级</button>
      </div>
      <button data-difficulty="beginner">outside</button>
    `;
    const pressed = (selector: string): Array<string | null> =>
      Array.from(
        root.querySelectorAll<HTMLButtonElement>(`${selector} button`),
      ).map((button) => button.getAttribute('aria-pressed'));
    const outside = root.querySelector<HTMLButtonElement>(
      'button[data-difficulty="beginner"]:not([data-testid] button)',
    );

    syncDifficultySelector(root, 'expert', '[data-testid="difficulty-presets"]');
    expect(pressed('[data-testid="difficulty-presets"]')).toEqual([
      'false',
      'false',
      'true',
    ]);
    // The default selector is untouched when the caller names another group.
    expect(pressed('[data-testid="difficulty-selector"]')).toEqual([
      null,
      null,
    ]);
    expect(outside?.getAttribute('aria-pressed')).toBeNull();

    // A custom board has no active preset, so every preset clears.
    syncDifficultySelector(root, null, '[data-testid="difficulty-presets"]');
    expect(pressed('[data-testid="difficulty-presets"]')).toEqual([
      'false',
      'false',
      'false',
    ]);

    syncDifficultySelector(root, 'normal');
    expect(pressed('[data-testid="difficulty-selector"]')).toEqual([
      'false',
      'true',
    ]);
    syncDifficultySelector(root, null);
    expect(pressed('[data-testid="difficulty-selector"]')).toEqual([
      'false',
      'false',
    ]);
  });
});

describe('difficultyButtonsHtml', () => {
  it('renders the shared tiers in order with the active tier pressed', () => {
    const root = document.createElement('div');
    root.innerHTML = difficultyButtonsHtml(
      'normal',
      'button button--ghost custom-difficulty',
    );
    const buttons = Array.from(
      root.querySelectorAll<HTMLButtonElement>('button[data-difficulty]'),
    );

    expect(buttons.map((button) => button.dataset.difficulty)).toEqual([
      'easy',
      'normal',
      'hard',
    ]);
    expect(buttons.map((button) => button.textContent)).toEqual([
      '简单',
      '普通',
      '困难',
    ]);
    expect(buttons.map((button) => button.dataset.testid)).toEqual([
      'difficulty-easy',
      'difficulty-normal',
      'difficulty-hard',
    ]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    for (const button of buttons) {
      expect(button.type).toBe('button');
      expect(button.className).toBe('button button--ghost custom-difficulty');
    }
  });

  it('presses no tier for null or an unknown value and uses the shared default class', () => {
    for (const active of [null, 'expert'] as const) {
      const root = document.createElement('div');
      root.innerHTML = difficultyButtonsHtml(active);
      const buttons = Array.from(
        root.querySelectorAll<HTMLButtonElement>('button[data-difficulty]'),
      );
      expect(buttons).toHaveLength(3);
      expect(buttons.every((button) => button.ariaPressed === 'false')).toBe(
        true,
      );
      expect(
        buttons.every((button) => button.className === 'button button--ghost'),
      ).toBe(true);
    }
  });

  it('keeps the rendered buttons compatible with syncDifficultySelector', () => {
    const root = document.createElement('div');
    const selector = document.createElement('div');
    selector.dataset.testid = 'difficulty-selector';
    selector.innerHTML = difficultyButtonsHtml('easy');
    root.append(selector);

    syncDifficultySelector(root, 'hard');
    expect(
      Array.from(selector.querySelectorAll('button')).map(
        (button) => button.getAttribute('aria-pressed'),
      ),
    ).toEqual(['false', 'false', 'true']);
  });

  it('omits test ids for selectors that only query data-difficulty', () => {
    const root = document.createElement('div');
    const selector = document.createElement('div');
    selector.dataset.testid = 'difficulty-selector';
    selector.innerHTML = difficultyButtonsHtml(
      null,
      'button button--ghost game-2048-difficulty-button',
      { testIds: false },
    );
    root.append(selector);
    const buttons = Array.from(
      selector.querySelectorAll<HTMLButtonElement>('button[data-difficulty]'),
    );

    expect(buttons).toHaveLength(3);
    expect(buttons.map((button) => button.dataset.difficulty)).toEqual([
      'easy',
      'normal',
      'hard',
    ]);
    expect(buttons.map((button) => button.textContent)).toEqual([
      '简单',
      '普通',
      '困难',
    ]);
    expect(
      buttons.every((button) => button.className ===
        'button button--ghost game-2048-difficulty-button'),
    ).toBe(true);
    expect(
      buttons.every((button) => !button.hasAttribute('data-testid')),
    ).toBe(true);
    expect(
      buttons.every((button) => button.getAttribute('aria-pressed') === 'false'),
    ).toBe(true);
    expect(buttons.every((button) => button.disabled === false)).toBe(true);

    syncDifficultySelector(root, 'normal');
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ]);
  });

  it('can render disabled buttons with an explicit active tier', () => {
    const root = document.createElement('div');
    root.innerHTML = difficultyButtonsHtml(
      'hard',
      'button button--ghost tetris-difficulty-button',
      { testIds: false, disabled: true },
    );
    const buttons = Array.from(
      root.querySelectorAll<HTMLButtonElement>('button[data-difficulty]'),
    );

    expect(buttons).toHaveLength(3);
    expect(
      buttons.every((button) => button.className ===
        'button button--ghost tetris-difficulty-button'),
    ).toBe(true);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    expect(buttons.every((button) => !button.hasAttribute('data-testid'))).toBe(
      true,
    );
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'true',
    ]);
  });
});

describe('gamePageShellHtml', () => {
  it('renders the section class, test id, optional status and child order', () => {
    const root = document.createElement('div');
    root.innerHTML = gamePageShellHtml({
      className: 'breakout-game',
      testId: 'breakout-game',
      status: 'loading',
      headingHtml: '<div class="game-heading"></div>',
      contentHtml: '<div class="breakout-layout"></div>',
    });
    const section = root.querySelector('section');
    expect(section?.className).toBe('breakout-game');
    expect(section?.dataset.testid).toBe('breakout-game');
    expect(section?.dataset.status).toBe('loading');
    expect(
      Array.from(section?.children ?? []).map((child) => child.className),
    ).toEqual(['game-heading', 'breakout-layout']);

    root.innerHTML = gamePageShellHtml({
      className: 'blank-game',
      testId: 'blank-game',
      headingHtml: '<div class="game-heading"></div>',
      contentHtml: '<div class="blank-layout"></div>',
    });
    expect(root.querySelector('section')?.hasAttribute('data-status')).toBe(false);
    expect(root.querySelector('section')?.dataset.testid).toBe('blank-game');
  });
});

describe('gameHeadingHtml', () => {
  it('renders the back link, title block and HUD stats in order', () => {
    const root = document.createElement('div');
    root.innerHTML = gameHeadingHtml({
      prefix: 'breakout',
      eyebrow: '2D · 街机 · Canvas 2D',
      title: '打砖块',
      englishTitle: 'Breakout',
      stats: [
        { label: '得分', value: '0', testId: 'score' },
        { label: '生命', value: '3', testId: 'lives' },
        { label: '关卡', value: '1', testId: 'level' },
        { label: '最高分', value: '0', testId: 'best' },
      ],
    });
    const heading = root.querySelector<HTMLElement>('.game-heading');
    expect(heading).not.toBeNull();
    expect(
      Array.from(heading?.children ?? []).map((child) => child.tagName),
    ).toEqual(['A', 'DIV', 'DL']);

    const back = heading?.children[0] as HTMLAnchorElement;
    expect(back.className).toBe('back-link');
    expect(back.getAttribute('href')).toBe('#/');
    expect(back.querySelector('span')?.getAttribute('aria-hidden')).toBe('true');
    expect(back.textContent?.trim()).toBe('← 返回大厅');

    const copy = heading?.children[1] as HTMLElement;
    expect(copy.className).toBe('game-heading-copy');
    const eyebrow = copy.children[0] as HTMLElement;
    expect(eyebrow.className).toBe('eyebrow');
    expect(eyebrow.querySelector('.status-dot')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    expect(eyebrow.textContent?.trim()).toBe('2D · 街机 · Canvas 2D');
    const title = copy.children[1] as HTMLElement;
    expect(title.textContent).toBe('打砖块 Breakout');
    expect(title.querySelector('span')?.textContent).toBe('Breakout');

    const hud = heading?.children[2] as HTMLElement;
    expect(hud.className).toBe('breakout-hud');
    expect(hud.getAttribute('aria-label')).toBe('游戏数据');
    expect(
      Array.from(hud.children).map((stat) => stat.className),
    ).toEqual([
      'breakout-stat',
      'breakout-stat',
      'breakout-stat',
      'breakout-stat',
    ]);
    expect(Array.from(hud.querySelectorAll('dt')).map((dt) => dt.textContent)).toEqual(
      ['得分', '生命', '关卡', '最高分'],
    );
    expect(
      Array.from(hud.querySelectorAll('dd')).map((dd) => [
        dd.dataset.testid,
        dd.textContent,
      ]),
    ).toEqual([
      ['score', '0'],
      ['lives', '3'],
      ['level', '1'],
      ['best', '0'],
    ]);
  });

  it('omits the HUD without stats and appends trailing markup after the title block', () => {
    const root = document.createElement('div');
    root.innerHTML = gameHeadingHtml({
      prefix: 'blank',
      eyebrow: '2D · 框架演示',
      title: '空白画布',
      englishTitle: 'Blank Canvas',
      trailingHtml:
        '<p class="route-pill" aria-label="当前路由">#/games/blank</p>',
    });
    const heading = root.querySelector<HTMLElement>('.game-heading');
    expect(heading?.querySelector('dl')).toBeNull();
    expect(
      Array.from(heading?.children ?? []).map((child) => child.className),
    ).toEqual(['back-link', 'game-heading-copy', 'route-pill']);
    expect(heading?.querySelector('.route-pill')?.textContent).toBe(
      '#/games/blank',
    );
  });
});

describe('panelCardHtml', () => {
  it('renders kicker, title and body in order with optional panel attributes', () => {
    const root = document.createElement('div');
    root.innerHTML = panelCardHtml({
      kicker: 'DIFFICULTY',
      title: '难度',
      body: '<div data-testid="difficulty-selector"></div>',
      className: 'breakout-difficulty',
      titleId: 'breakout-difficulty-title',
    });
    const card = root.querySelector<HTMLElement>('.panel-card');
    expect(card?.className).toBe('panel-card breakout-difficulty');
    expect(card?.getAttribute('aria-labelledby')).toBe(
      'breakout-difficulty-title',
    );
    expect(card?.dataset.testid).toBeUndefined();
    expect(card?.getAttribute('role')).toBeNull();
    expect(
      Array.from(card?.children ?? []).map((child) => child.tagName),
    ).toEqual(['P', 'H2', 'DIV']);
    expect(card?.children[0]?.className).toBe('panel-kicker');
    expect(card?.children[0]?.textContent).toBe('DIFFICULTY');
    const title = card?.children[1] as HTMLElement;
    expect(title.id).toBe('breakout-difficulty-title');
    expect(title.textContent).toBe('难度');
    expect(
      card?.querySelector('[data-testid="difficulty-selector"]'),
    ).not.toBeNull();
  });

  it('supports a plain card and a titled test-id/role card', () => {
    const plain = document.createElement('div');
    plain.innerHTML = panelCardHtml({
      kicker: 'CONTROLS',
      title: '操作',
      body: '<dl class="control-list"></dl>',
    });
    const plainCard = plain.querySelector<HTMLElement>('.panel-card');
    expect(plainCard?.className).toBe('panel-card');
    expect(plainCard?.hasAttribute('aria-labelledby')).toBe(false);
    expect(plainCard?.querySelector('h2')?.hasAttribute('id')).toBe(false);

    const grouped = document.createElement('div');
    grouped.innerHTML = panelCardHtml({
      kicker: 'DIFFICULTY',
      title: '难度',
      body: '',
      className: 'game-2048-difficulty',
      titleId: 'game-2048-difficulty-title',
      testId: 'difficulty-selector',
      role: 'group',
    });
    const groupedCard = grouped.querySelector<HTMLElement>('.panel-card');
    expect(groupedCard?.dataset.testid).toBe('difficulty-selector');
    expect(groupedCard?.getAttribute('role')).toBe('group');
    expect(groupedCard?.getAttribute('aria-labelledby')).toBe(
      'game-2048-difficulty-title',
    );
    expect(groupedCard?.querySelector('h2')?.id).toBe(
      'game-2048-difficulty-title',
    );
  });

  it('can keep the heading id without labelling the card itself', () => {
    const root = document.createElement('div');
    root.innerHTML = `<aside class="blank-panel" aria-labelledby="blank-controls-title">${panelCardHtml(
      {
        kicker: 'CONTROLS',
        title: '操作',
        titleId: 'blank-controls-title',
        titleLabelsCard: false,
        body: '<dl class="control-list"></dl>',
      },
    )}</aside>`;
    const card = root.querySelector<HTMLElement>('.panel-card');
    const title = card?.querySelector('h2');

    expect(title?.id).toBe('blank-controls-title');
    expect(title?.textContent).toBe('操作');
    expect(card?.hasAttribute('aria-labelledby')).toBe(false);
    expect(
      Array.from(card?.children ?? []).map((child) => child.tagName),
    ).toEqual(['P', 'H2', 'DL']);
  });
});

describe('gameOverlayHtml', () => {
  it('renders the shared overlay skeleton in order with the score line', () => {
    const root = document.createElement('div');
    root.innerHTML = gameOverlayHtml({
      prefix: 'breakout',
      kicker: 'LOADING',
      title: '正在准备球场',
      body: '引擎加载中，马上开始。',
      actionsHtml:
        '<button class="button button--primary" type="button" data-action="primary" disabled>开始游戏</button>',
    });
    const overlay = root.querySelector<HTMLElement>('.breakout-overlay');
    expect(overlay?.dataset.testid).toBe('overlay');
    expect(overlay?.getAttribute('role')).toBe('group');
    expect(overlay?.getAttribute('aria-labelledby')).toBe(
      'breakout-overlay-title',
    );
    expect(overlay?.hasAttribute('hidden')).toBe(false);
    const card = overlay?.querySelector<HTMLElement>('.breakout-overlay-card');
    expect(
      Array.from(card?.children ?? []).map((child) => child.tagName),
    ).toEqual(['P', 'H2', 'P', 'P', 'DIV']);
    const kicker = card?.children[0] as HTMLElement;
    expect(kicker.className).toBe('panel-kicker');
    expect(kicker.dataset.testid).toBe('overlay-kicker');
    expect(kicker.textContent).toBe('LOADING');
    const title = card?.children[1] as HTMLElement;
    expect(title.id).toBe('breakout-overlay-title');
    expect(title.dataset.testid).toBe('overlay-title');
    expect(title.textContent).toBe('正在准备球场');
    const body = card?.children[2] as HTMLElement;
    expect(body.className).toBe('breakout-overlay-body');
    expect(body.dataset.testid).toBe('overlay-body');
    expect(body.textContent).toBe('引擎加载中，马上开始。');
    const score = card?.children[3] as HTMLElement;
    expect(score.className).toBe('breakout-overlay-score');
    expect(score.dataset.testid).toBe('overlay-score');
    expect(score.hidden).toBe(true);
    const actions = card?.children[4] as HTMLElement;
    expect(actions.className).toBe('breakout-overlay-actions');
    expect(actions.dataset.testid).toBe('overlay-actions');
    expect(actions.querySelector('[data-action="primary"]')?.textContent).toBe(
      '开始游戏',
    );
  });

  it('starts hidden without a score line for the Minesweeper result overlay', () => {
    const root = document.createElement('div');
    root.innerHTML = gameOverlayHtml({
      prefix: 'minesweeper',
      kicker: 'RESULT',
      title: '棋局结束',
      body: '点击「再来一局」重新开始。',
      actionsHtml:
        '<button class="button button--primary" type="button" data-action="restart" data-testid="overlay-primary">再来一局</button>',
      hidden: true,
      showScore: false,
    });
    const overlay = root.querySelector<HTMLElement>('.minesweeper-overlay');
    expect(overlay?.hidden).toBe(true);
    expect(overlay?.getAttribute('aria-labelledby')).toBe(
      'minesweeper-overlay-title',
    );
    expect(overlay?.querySelector('[data-testid="overlay-score"]')).toBeNull();
    expect(
      overlay?.querySelector('[data-testid="overlay-primary"]')?.textContent,
    ).toBe('再来一局');
    const card = overlay?.querySelector<HTMLElement>('.minesweeper-overlay-card');
    expect(
      Array.from(card?.children ?? []).map(
        (child) => (child as HTMLElement).dataset.testid,
      ),
    ).toEqual([
      'overlay-kicker',
      'overlay-title',
      'overlay-body',
      'overlay-actions',
    ]);
  });

  it('appends static markup after the actions slot when requested', () => {
    const root = document.createElement('div');
    root.innerHTML = gameOverlayHtml({
      prefix: 'snake',
      kicker: 'LOADING',
      title: '正在准备棋盘',
      body: '引擎加载中，马上开始。',
      actionsHtml:
        '<button class="button button--primary" type="button" data-action="primary" disabled>开始游戏</button>',
      afterActionsHtml:
        '<div class="duel-entry"><button class="duel-start" type="button" data-testid="duel-start">双人对战</button></div>',
    });
    const card = root.querySelector<HTMLElement>('.snake-overlay-card');
    expect(Array.from(card?.children ?? []).map((child) => child.tagName)).toEqual(
      ['P', 'H2', 'P', 'P', 'DIV', 'DIV'],
    );
    const actions = card?.children[4] as HTMLElement;
    const extra = card?.children[5] as HTMLElement;
    expect(actions.dataset.testid).toBe('overlay-actions');
    expect(extra.className).toBe('duel-entry');
    expect(extra.previousElementSibling).toBe(actions);
    expect(
      extra.querySelector('[data-testid="duel-start"]')?.textContent,
    ).toBe('双人对战');
  });
});

describe('announcerHtml', () => {
  it('renders the shared empty polite live region', () => {
    const root = document.createElement('div');
    root.innerHTML = announcerHtml();
    const announcer = root.querySelector<HTMLElement>(
      '[data-testid="announcer"]',
    );
    expect(announcer?.tagName).toBe('P');
    expect(announcer?.className).toBe('sr-only');
    expect(announcer?.getAttribute('aria-live')).toBe('polite');
    expect(announcer?.textContent).toBe('');
  });
});

import type { Game2048Snapshot } from './2048/engine';

const SETTLED_STATE: Game2048Snapshot = {
  size: 4,
  board: [
    [2, 4, 8, 16],
    [32, 64, 128, 256],
    [512, 1024, 2048, 4096],
    [2, 4, 8, 16],
  ],
  score: 4,
  status: 'gameover',
};

describe('settlement actions', () => {

  function setup(store: KeyValueStore = new MemoryStore()) {
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      null,
      null,
    );
    return { store, storage, overlayActions, announcer, settlement: { ensure, clear } };
  }

  function settlementWith(options: {
    readonly store?: KeyValueStore;
    readonly dailyDate?: string | null;
  } = {}) {
    const store = options.store ?? new MemoryStore();
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      options.dailyDate ?? null,
      null,
    );
    return { store, storage, overlayActions, announcer, settlement: { ensure, clear } };
  }

  it('builds one save, achievement and challenge action and clears them together', () => {
    const context = setup();
    seedAchievements(context.store as MemoryStore);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));

    context.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });

    expect(
      Array.from(context.overlayActions.children).map((child) => child.className),
    ).toEqual([
      'report-save-action',
      'achievement-settlement',
      'challenge-settlement',
    ]);
    expect(
      context.overlayActions.querySelector('[data-testid="achievement-feedback"]'),
    ).not.toBeNull();
    expect(
      context.overlayActions.querySelector('[data-testid="challenge-action"]'),
    ).not.toBeNull();
    expect(createReportHistory(context.storage).list()).toHaveLength(1);

    context.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    expect(context.overlayActions.children).toHaveLength(3);
    expect(createReportHistory(context.storage).list()).toHaveLength(1);

    context.settlement.clear();
    expect(context.overlayActions.children).toHaveLength(0);
  });

  it('pins the first settlement time and rebuilds a fresh one after clear', () => {
    const context = setup();
    seedAchievements(context.store as MemoryStore);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));

    context.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    context.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    expect(
      createReportHistory(context.storage).list().map((entry) => entry.card.timeLabel),
    ).toEqual(['2026-12-04 08:05']);

    context.settlement.clear();
    context.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    expect(
      createReportHistory(context.storage)
        .list()
        .map((entry) => entry.card.timeLabel)
        .sort(),
    ).toEqual(['2026-12-04 08:05', '2026-12-04 09:30']);
  });

  it('tolerates clear before a settlement and keeps custom save factories reusable', () => {
    const store = new MemoryStore();
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const createSaveAction = vi.fn(() => {
      const save = document.createElement('button');
      save.className = 'custom-save';
      return save;
    });
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      null,
      null,
      { createSaveAction },
    );

    clear();
    ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    clear();
    ensure(SETTLED_STATE, 42, { difficulty: 'normal' });

    expect(createSaveAction).toHaveBeenCalledTimes(2);
    expect(overlayActions.querySelectorAll('.custom-save')).toHaveLength(1);
  });

  it('writes the daily check-in only for a daily settlement', () => {
    const dailyContext = settlementWith({ dailyDate: '1970-01-03' });
    dailyContext.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    expect(createDailyRecords(dailyContext.storage).list()).toHaveLength(1);

    const ordinaryContext = settlementWith();
    ordinaryContext.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    expect(createDailyRecords(ordinaryContext.storage).list()).toHaveLength(0);
  });

  it('keeps the save and challenge actions when the achievement store fails', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const failing: KeyValueStore = {
      getItem(key) {
        if (key === namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY)) {
          throw new Error('achievement read failed');
        }
        return store.getItem(key);
      },
      setItem(key, value) {
        store.setItem(key, value);
      },
      removeItem(key) {
        store.removeItem(key);
      },
    };
    const context = settlementWith({ store: failing });

    context.settlement.ensure(SETTLED_STATE, 42, { difficulty: 'normal' });

    expect(context.overlayActions.children).toHaveLength(2);
    expect(
      context.overlayActions.querySelector('[data-testid="achievement-feedback"]'),
    ).toBeNull();
    expect(
      context.overlayActions.querySelector('[data-testid="report-save-action"]'),
    ).not.toBeNull();
    expect(
      context.overlayActions.querySelector('[data-testid="challenge-action"]'),
    ).not.toBeNull();
  });

  it('builds custom save and extra actions with the shared settlement instant', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
    const calls: Array<{
      readonly summaryTime: string;
      readonly at: number;
      readonly seed: number;
      readonly stateScore: number;
    }> = [];
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      '1970-01-03',
      null,
      {
        compactAchievement: true,
        createSaveAction: ({ summary, settledAt, seed, state }) => {
          calls.push({
            summaryTime: summary.timeLabel,
            at: settledAt.getTime(),
            seed,
            stateScore: state.score,
          });
          const save = document.createElement('button');
          save.className = 'custom-save';
          return save;
        },
        createExtraActions: ({ summary, settledAt, seed, state }) => {
          // Extra actions run after the report and daily writes have landed.
          expect(createReportHistory(storage).list()).toHaveLength(1);
          expect(createDailyRecords(storage).list()).toHaveLength(1);
          calls.push({
            summaryTime: summary.timeLabel,
            at: settledAt.getTime(),
            seed,
            stateScore: state.score,
          });
          const extra = document.createElement('div');
          extra.className = 'custom-extra';
          return [extra, null];
        },
      },
    );

    ensure(SETTLED_STATE, 42, { difficulty: 'normal' });

    expect(calls).toEqual([
      {
        summaryTime: '2026-12-04 08:05',
        at: new Date(2026, 11, 4, 8, 5, 30).getTime(),
        seed: 42,
        stateScore: 4,
      },
      {
        summaryTime: '2026-12-04 08:05',
        at: new Date(2026, 11, 4, 8, 5, 30).getTime(),
        seed: 42,
        stateScore: 4,
      },
    ]);
    expect(
      Array.from(overlayActions.children).map((child) => child.className),
    ).toEqual([
      'custom-save',
      'custom-extra',
      'achievement-settlement achievement-settlement--compact',
      'challenge-settlement',
    ]);
    expect(
      overlayActions.querySelector('[data-testid="report-save-action"]'),
    ).toBeNull();
    expect(
      overlayActions.querySelector<HTMLElement>(
        '[data-testid="achievement-feedback"]',
      )?.dataset.compact,
    ).toBe('true');
    expect(createReportHistory(storage).list()[0]?.at).toBe(
      new Date(2026, 11, 4, 8, 5, 30).getTime(),
    );
    expect(createDailyRecords(storage).list()).toHaveLength(1);

    ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    expect(calls).toHaveLength(2);

    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('omits the shared save action for a view with its own save control', () => {
    const storage = service(new MemoryStore());
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      null,
      null,
      { createSaveAction: () => null },
    );

    ensure(SETTLED_STATE, 1, { difficulty: 'normal' });

    expect(
      overlayActions.querySelector('[data-testid="report-save-action"]'),
    ).toBeNull();
    expect(
      overlayActions.querySelector('[data-testid="challenge-action"]'),
    ).not.toBeNull();
    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('keeps the shared save fallback and drops only recoverable extra-action errors', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const classified: unknown[] = [];
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      '1970-01-03',
      null,
      {
        createSaveAction: () => {
          throw new Error('save action failed');
        },
        createExtraActions: () => {
          throw new RangeError('recording limit');
        },
        isRecoverableExtraActionError: (error) => {
          classified.push(error);
          return error instanceof RangeError;
        },
      },
    );

    expect(() =>
      ensure(SETTLED_STATE, 1, { difficulty: 'normal' }),
    ).not.toThrow();

    expect(classified).toHaveLength(1);
    expect(classified[0]).toBeInstanceOf(RangeError);
    expect(
      overlayActions.querySelector('[data-testid="report-save-action"]'),
    ).not.toBeNull();
    expect(
      overlayActions.querySelector('[data-testid="achievement-feedback"]'),
    ).not.toBeNull();
    expect(
      overlayActions.querySelector('[data-testid="challenge-action"]'),
    ).not.toBeNull();
    expect(overlayActions.querySelector('.custom-extra')).toBeNull();
    expect(createReportHistory(storage).list()).toHaveLength(1);
    expect(createDailyRecords(storage).list()).toHaveLength(1);

    ensure(SETTLED_STATE, 1, { difficulty: 'normal' });
    expect(createReportHistory(storage).list()).toHaveLength(1);

    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('propagates unexpected extra-action errors after preserving report and daily writes', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      '1970-01-03',
      null,
      {
        createExtraActions: () => {
          throw new Error('extra action failed');
        },
        isRecoverableExtraActionError: (error) => error instanceof RangeError,
      },
    );

    expect(() =>
      ensure(SETTLED_STATE, 1, { difficulty: 'normal' }),
    ).toThrow('extra action failed');

    expect(createReportHistory(storage).list()).toHaveLength(1);
    expect(createDailyRecords(storage).list()).toHaveLength(1);

    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('mounts actions on a later ensure after an unexpected extra-action error', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    let attempts = 0;
    const [ensure] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      '1970-01-03',
      null,
      {
        createExtraActions: () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('extra action failed');
          }
          return null;
        },
        isRecoverableExtraActionError: () => false,
      },
    );

    expect(() =>
      ensure(SETTLED_STATE, 1, { difficulty: 'normal' }),
    ).toThrow('extra action failed');
    expect(overlayActions.children).toHaveLength(0);

    ensure(SETTLED_STATE, 1, { difficulty: 'normal' });

    expect(attempts).toBe(2);
    expect(overlayActions.children).toHaveLength(3);
    expect(
      overlayActions.querySelector('[data-testid="report-save-action"]'),
    ).not.toBeNull();
    expect(
      overlayActions.querySelector('[data-testid="achievement-feedback"]'),
    ).not.toBeNull();
    expect(
      overlayActions.querySelector('[data-testid="challenge-action"]'),
    ).not.toBeNull();
  });

  it('propagates extra-action errors when the view declares no recoverable policy', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      null,
      null,
      {
        createExtraActions: () => {
          throw new RangeError('no policy declared');
        },
      },
    );

    expect(() =>
      ensure(SETTLED_STATE, 1, { difficulty: 'normal' }),
    ).toThrow('no policy declared');
    expect(createReportHistory(storage).list()).toHaveLength(1);

    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('orders action slots explicitly so a view can preserve its layout', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      null,
      null,
      {
        createSaveAction: () => null,
        createExtraActions: () => {
          expect(createReportHistory(storage).list()).toHaveLength(1);
          const extra = document.createElement('div');
          extra.className = 'custom-extra';
          return extra;
        },
        compactAchievement: true,
        actionOrder: ['save', 'challenge', 'extra', 'achievement'],
      },
    );

    ensure(SETTLED_STATE, 1, { difficulty: 'normal' });

    expect(
      Array.from(overlayActions.children).map((child) => child.className),
    ).toEqual([
      'challenge-settlement',
      'custom-extra',
      'achievement-settlement achievement-settlement--compact',
    ]);
    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('dedupes repeated action-order slots and appends omitted defaults once', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const storage = service(store);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      null,
      null,
      {
        createExtraActions: () => {
          const extra = document.createElement('div');
          extra.className = 'custom-extra';
          return extra;
        },
        actionOrder: ['challenge', 'challenge', 'save'],
      },
    );

    ensure(SETTLED_STATE, 1, { difficulty: 'normal' });

    expect(
      Array.from(overlayActions.children).map((child) => child.className),
    ).toEqual([
      'challenge-settlement',
      'report-save-action',
      'custom-extra',
      'achievement-settlement',
    ]);
    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('renders only save and challenge for a non-terminal settlement and writes nothing', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const seededRaw = store.values.get(
      namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY),
    );
    const originalGet = store.getItem.bind(store);
    let achievementReads = 0;
    const counting: KeyValueStore = {
      getItem(key) {
        if (key === namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY)) {
          achievementReads += 1;
        }
        return originalGet(key);
      },
      setItem(key, value) {
        store.setItem(key, value);
      },
      removeItem(key) {
        store.removeItem(key);
      },
    };
    const storage = service(counting);
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const extra = vi.fn(() => null);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      storage,
      overlayActions,
      announcer,
      '1970-01-03',
      null,
      {
        actionOrder: ['save', 'challenge', 'achievement'],
        createExtraActions: extra,
      },
    );

    ensure(SETTLED_STATE, 42, { difficulty: 'normal' }, false);

    expect(
      Array.from(overlayActions.children).map((child) => child.className),
    ).toEqual(['report-save-action', 'challenge-settlement']);
    expect(
      overlayActions.querySelector('[data-testid="report-save-action"]'),
    ).not.toBeNull();
    expect(
      overlayActions.querySelector('[data-testid="challenge-action"]'),
    ).not.toBeNull();
    expect(
      overlayActions.querySelector('[data-testid="achievement-feedback"]'),
    ).toBeNull();
    expect(achievementReads).toBe(0);
    expect(store.values.get(namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY))).toBe(
      seededRaw,
    );
    expect(createReportHistory(storage).list()).toHaveLength(0);
    expect(createDailyRecords(storage).list()).toHaveLength(0);
    expect(extra).not.toHaveBeenCalled();

    const save = overlayActions.children[0];
    const challenge = overlayActions.children[1];
    ensure(SETTLED_STATE, 42, { difficulty: 'normal' }, false);
    expect(overlayActions.children).toHaveLength(2);
    expect(overlayActions.children[0]).toBe(save);
    expect(overlayActions.children[1]).toBe(challenge);

    clear();
    expect(overlayActions.children).toHaveLength(0);

    // A later terminal settlement after clear writes and keeps the caller's
    // save -> challenge -> achievement DOM order.
    ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
    expect(
      Array.from(overlayActions.children).map((child) => child.className),
    ).toEqual([
      'report-save-action',
      'challenge-settlement',
      'achievement-settlement',
    ]);
    expect(createReportHistory(storage).list()).toHaveLength(1);
    expect(createDailyRecords(storage).list()).toHaveLength(1);
    expect(achievementReads).toBeGreaterThan(0);
    expect(extra).toHaveBeenCalledTimes(1);
    clear();
    expect(overlayActions.children).toHaveLength(0);
  });

  it('skips the after achievement read after a failed before read on request', () => {
    function achievementReads(skipAfterFailedRead: boolean): number {
      const store = new MemoryStore();
      seedAchievements(store);
      const originalGet = store.getItem.bind(store);
      let reads = 0;
      const counting: KeyValueStore = {
        getItem(key) {
          if (key === namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY)) {
            reads += 1;
            if (reads === 1) {
              throw new Error('before achievement read failed');
            }
          }
          return originalGet(key);
        },
        setItem(key, value) {
          store.setItem(key, value);
        },
        removeItem(key) {
          store.removeItem(key);
        },
      };
      const overlayActions = document.createElement('div');
      const announcer = document.createElement('div');
      document.body.append(overlayActions, announcer);
      const [ensure] = createSettlementActions<Game2048Snapshot>(
        '2048',
        service(counting),
        overlayActions,
        announcer,
        null,
        null,
        { skipAfterFailedRead },
      );

      ensure(SETTLED_STATE, 42, { difficulty: 'normal' });
      expect(
        overlayActions.querySelector('[data-testid="achievement-feedback"]'),
      ).toBeNull();
      expect(createReportHistory(service(store)).list()).toHaveLength(1);
      return reads;
    }

    expect(achievementReads(false)).toBe(3);
    expect(achievementReads(true)).toBe(2);
  });

  it('keeps the after achievement read when the before read succeeds with skipAfterFailedRead', () => {
    const store = new MemoryStore();
    seedAchievements(store);
    const originalGet = store.getItem.bind(store);
    let achievementReads = 0;
    const counting: KeyValueStore = {
      getItem(key) {
        if (key === namespaced(ACHIEVEMENT_PROGRESS_STORAGE_KEY)) {
          achievementReads += 1;
        }
        return originalGet(key);
      },
      setItem(key, value) {
        store.setItem(key, value);
      },
      removeItem(key) {
        store.removeItem(key);
      },
    };
    const overlayActions = document.createElement('div');
    const announcer = document.createElement('div');
    document.body.append(overlayActions, announcer);
    const [ensure, clear] = createSettlementActions<Game2048Snapshot>(
      '2048',
      service(counting),
      overlayActions,
      announcer,
      null,
      null,
      { skipAfterFailedRead: true },
    );

    ensure(SETTLED_STATE, 42, { difficulty: 'normal' });

    // before snapshot + recordReportCard's achievement play record + after
    // snapshot: a successful before read never skips the after read.
    expect(achievementReads).toBe(3);
    expect(
      overlayActions.querySelector('[data-testid="achievement-feedback"]'),
    ).not.toBeNull();
    expect(createReportHistory(service(store)).list()).toHaveLength(1);

    clear();
    expect(overlayActions.children).toHaveLength(0);
  });
});

describe('best score tracker', () => {
  const KEY = namespaced(bestScoreStorageKey('2048', 'normal'));
  const EASY_KEY = namespaced(bestScoreStorageKey('2048', 'easy'));

  function setup(store: KeyValueStore = new MemoryStore(), locks?: ManualLocks) {
    vi.stubGlobal('navigator', locks === undefined ? {} : { locks });
    const storage = service(store);
    let score = 0;
    const onChange = vi.fn();
    const [getBest, beginRound, syncScore, isNewRecord, destroy] =
      createBestScoreTracker(
        storage,
        '2048',
        'normal',
        () => score,
        onChange,
      );
    const tracker = {
      get best() {
        return getBest();
      },
      beginRound,
      syncScore,
      isNewRecord,
      destroy,
    };
    return {
      store,
      tracker,
      onChange,
      setScore(next: number): void {
        score = next;
      },
    };
  }

  it('reads the starting record and marks only a strictly higher score as new', async () => {
    const store = new MemoryStore();
    store.setItem(KEY, '12');
    const context = setup(store);
    expect(context.tracker.best).toBe(12);

    context.tracker.beginRound('normal');
    context.setScore(12);
    context.tracker.syncScore(12, 'normal');
    expect(context.tracker.isNewRecord(12)).toBe(false);

    context.setScore(20);
    context.tracker.syncScore(20, 'normal');
    expect(context.tracker.best).toBe(20);
    expect(context.tracker.isNewRecord(20)).toBe(true);
    await flushPromises();
    expect(store.getItem(KEY)).toBe('20');
    expect(context.onChange).toHaveBeenCalled();
  });

  it('does not schedule duplicate writes while the score is unchanged', async () => {
    const locks = new ManualLocks();
    const context = setup(new MemoryStore(), locks);
    context.tracker.beginRound('normal');
    context.setScore(40);

    context.tracker.syncScore(40, 'normal');
    context.tracker.syncScore(40, 'normal');
    expect(locks.requests).toHaveLength(1);

    locks.runNext();
    await flushPromises();
    expect(context.tracker.best).toBe(40);
    expect(context.tracker.isNewRecord(40)).toBe(true);
  });

  it('clears the new-record flag when another tab holds an equal or higher record', async () => {
    const store = new MemoryStore();
    store.setItem(KEY, '30');
    const context = setup(store);
    context.tracker.beginRound('normal');
    context.setScore(40);
    context.tracker.syncScore(40, 'normal');
    expect(context.tracker.isNewRecord(40)).toBe(true);

    store.setItem(KEY, '50');
    context.tracker.syncScore(40, 'normal');
    expect(context.tracker.best).toBe(50);
    expect(context.tracker.isNewRecord(40)).toBe(false);

    // If this run's write failed and another tab later holds the same score,
    // the equal stored value is another tab's tie rather than this run's own
    // write, so the new-record flag drops.
    const tieStore = new MemoryStore();
    let failWrite = true;
    const flaky: KeyValueStore = {
      getItem: (key) => tieStore.getItem(key),
      setItem: (key, value) => {
        if (failWrite) {
          throw new Error('quota exceeded');
        }
        tieStore.setItem(key, value);
      },
      removeItem: (key) => tieStore.removeItem(key),
    };
    const tie = setup(flaky);
    tie.tracker.beginRound('normal');
    tie.setScore(40);
    tie.tracker.syncScore(40, 'normal');
    expect(tie.tracker.isNewRecord(40)).toBe(true);

    failWrite = false;
    tieStore.setItem(KEY, '40');
    tie.tracker.syncScore(40, 'normal');
    await flushPromises();
    expect(tie.tracker.isNewRecord(40)).toBe(false);
  });

  it('rereads the stored tier record on restart or tier switch and ignores stale writes', async () => {
    const locks = new ManualLocks();
    const store = new MemoryStore();
    store.setItem(KEY, '3');
    store.setItem(EASY_KEY, '7');
    const context = setup(store, locks);
    context.tracker.beginRound('normal');
    context.setScore(10);
    context.tracker.syncScore(10, 'normal');
    expect(locks.requests).toHaveLength(1);

    context.tracker.beginRound('easy', true);
    expect(context.tracker.best).toBe(7);

    // The old normal-tier write settles after the tier switch: it must not
    // touch the easy tier's HUD or new-record state.
    locks.runNext();
    await flushPromises();
    expect(context.tracker.best).toBe(7);
    expect(context.tracker.isNewRecord(0)).toBe(false);
  });

  it('queues a same-score write for another difficulty while a write is in flight', async () => {
    const locks = new ManualLocks();
    const store = new MemoryStore();
    const context = setup(store, locks);
    context.tracker.beginRound('normal');
    context.setScore(10);
    context.tracker.syncScore(10, 'normal');
    expect(locks.requests).toHaveLength(1);
    expect(context.tracker.isNewRecord(10)).toBe(true);

    // Reaching the same score on easy while normal's write is in flight must
    // queue easy's own write instead of coalescing into normal's entry.
    context.tracker.beginRound('easy', true);
    context.setScore(10);
    context.tracker.syncScore(10, 'easy');
    expect(locks.requests).toHaveLength(2);
    expect(context.tracker.best).toBe(10);
    expect(context.tracker.isNewRecord(10)).toBe(true);

    // Settling the old normal-tier write persists only normal's key and leaves
    // easy's HUD and new-record state untouched.
    locks.runNext();
    await flushPromises();
    expect(store.getItem(KEY)).toBe('10');
    expect(store.getItem(EASY_KEY)).toBeNull();
    expect(context.tracker.best).toBe(10);
    expect(context.tracker.isNewRecord(10)).toBe(true);
    expect(context.onChange).not.toHaveBeenCalled();

    // Settling easy's write persists easy's record and updates the HUD.
    locks.runNext();
    await flushPromises();
    expect(store.getItem(EASY_KEY)).toBe('10');
    expect(context.tracker.best).toBe(10);
    expect(context.tracker.isNewRecord(10)).toBe(true);
    expect(context.onChange).toHaveBeenCalledTimes(1);
  });

  it('ignores write completions after destroy but still persists the write', async () => {
    const locks = new ManualLocks();
    const store = new MemoryStore();
    const context = setup(store, locks);
    context.tracker.beginRound('normal');
    context.setScore(60);
    context.tracker.syncScore(60, 'normal');

    context.tracker.destroy();
    locks.runNext();
    await flushPromises();

    expect(store.getItem(KEY)).toBe('60');
    expect(context.onChange).not.toHaveBeenCalled();
  });

  it('coalesces the same tier and score write across rounds and shares ownership', async () => {
    const locks = new ManualLocks();
    const store = new MemoryStore();
    store.setItem(KEY, '5');
    const context = setup(store, locks);
    context.tracker.beginRound('normal');
    context.setScore(10);
    context.tracker.syncScore(10, 'normal');
    expect(locks.requests).toHaveLength(1);
    expect(context.tracker.isNewRecord(10)).toBe(true);

    // A new round restarts at the stored record; reaching the same score
    // reuses the in-flight write instead of queueing a second one.
    context.tracker.beginRound('normal', true);
    expect(context.tracker.best).toBe(5);
    context.setScore(10);
    context.tracker.syncScore(10, 'normal');
    expect(locks.requests).toHaveLength(1);
    expect(context.tracker.best).toBe(10);
    expect(context.tracker.isNewRecord(10)).toBe(true);

    locks.runNext();
    await flushPromises();
    expect(store.getItem(KEY)).toBe('10');
    expect(context.tracker.best).toBe(10);
    expect(context.tracker.isNewRecord(10)).toBe(true);

    // The reused write must remain owned by the round that reused it: a later
    // sync of the same score (every render calls syncScore) must not mistake
    // the settled write for another tab's equal record and clear the flag.
    context.tracker.syncScore(10, 'normal');
    expect(context.tracker.isNewRecord(10)).toBe(true);
  });

  it("keeps the current round's new-record flag when a stale round's write settles late", async () => {
    const locks = new ManualLocks();
    const store = new MemoryStore();
    const context = setup(store, locks);
    context.tracker.beginRound('normal');
    context.setScore(10);
    context.tracker.syncScore(10, 'normal');
    expect(locks.requests).toHaveLength(1);

    // A later round raises the score before the first write settles.
    context.tracker.beginRound('normal');
    context.setScore(20);
    context.tracker.syncScore(20, 'normal');
    expect(locks.requests).toHaveLength(2);
    expect(context.tracker.best).toBe(20);
    expect(context.tracker.isNewRecord(20)).toBe(true);

    // The stale 10 write settles first: it raises storage and the record but
    // must not clear the current round's optimistic new-record flag.
    locks.runNext();
    await flushPromises();
    expect(store.getItem(KEY)).toBe('10');
    expect(context.tracker.best).toBe(20);
    expect(context.tracker.isNewRecord(20)).toBe(true);

    locks.runNext();
    await flushPromises();
    expect(store.getItem(KEY)).toBe('20');
    expect(context.tracker.best).toBe(20);
    expect(context.tracker.isNewRecord(20)).toBe(true);
  });
});

describe('gamepad view helper', () => {
  function setup(
    hintText: string | null = gamepadHintFor('2048'),
    options: GamepadViewOptions = {},
  ) {
    const root = document.createElement('div');
    const anchor = document.createElement('div');
    anchor.className = 'anchor';
    root.append(anchor);
    document.body.append(root);
    const actions: Array<readonly [GamepadAction, number]> = [];
    const [syncHint, handleEvent, dispose] = createGamepadView(
      anchor,
      'game-2048-hint',
      hintText,
      (action, index) => {
        actions.push([action, index]);
      },
      options,
    );
    return {
      root,
      anchor,
      actions,
      view: { syncHint, handleEvent, dispose },
    };
  }

  function actionEvent(
    action: GamepadAction,
    phase: 'press' | 'tap' | 'release',
    index = 0,
  ): GamepadEvent {
    return {
      type: 'action',
      index,
      action,
      phase,
      pressed: phase !== 'release',
    };
  }

  function hints(root: ParentNode): NodeListOf<HTMLElement> {
    return root.querySelectorAll<HTMLElement>('[data-testid="gamepad-hint"]');
  }

  it('renders one hint only while a controller is connected', () => {
    const context = setup();
    const hintText = gamepadHintFor('2048');
    expect(hintText).not.toBeNull();

    expect(hints(context.root)).toHaveLength(0);
    context.view.syncHint(true);
    expect(hints(context.root)).toHaveLength(1);
    expect(hints(context.root)[0]?.tagName).toBe('P');
    expect(hints(context.root)[0]?.className).toBe('game-2048-hint');
    expect(hints(context.root)[0]?.textContent?.trim()).toBe(hintText);
    expect(hints(context.root)[0]?.previousElementSibling).toBeNull();
    expect(hints(context.root)[0]?.nextElementSibling).toBe(context.anchor);

    context.view.syncHint(true);
    expect(hints(context.root)).toHaveLength(1);

    context.view.syncHint(false);
    expect(hints(context.root)).toHaveLength(0);

    context.view.syncHint(true);
    expect(hints(context.root)).toHaveLength(1);
  });

  it('reinserts a removed hint while the controller stays connected', () => {
    const context = setup();
    context.view.syncHint(true);
    hints(context.root)[0]?.remove();
    expect(hints(context.root)).toHaveLength(0);

    context.view.syncHint(true);

    expect(hints(context.root)).toHaveLength(1);
    expect(hints(context.root)[0]?.nextElementSibling).toBe(context.anchor);
  });

  it('routes only the press edge once and syncs the hint on connection events', () => {
    const context = setup();
    const connection: GamepadEvent = {
      type: 'connection',
      index: 0,
      connected: true,
      connectedIndices: [0],
    };
    context.view.handleEvent(connection);
    expect(hints(context.root)).toHaveLength(1);

    const action = (phase: 'press' | 'tap' | 'release'): GamepadEvent => ({
      type: 'action',
      index: 2,
      action: 'left',
      phase,
      pressed: phase !== 'release',
    });
    context.view.handleEvent(action('press'));
    context.view.handleEvent(action('tap'));
    context.view.handleEvent(action('release'));
    context.view.handleEvent({
      type: 'action',
      index: 0,
      action: 'primary',
      phase: 'press',
      pressed: true,
    });

    expect(context.actions).toEqual([
      ['left', 2],
      ['primary', 0],
    ]);
  });

  it('removes the hint and ignores late events after dispose', () => {
    const context = setup();
    context.view.syncHint(true);
    expect(hints(context.root)).toHaveLength(1);

    context.view.dispose();
    expect(hints(context.root)).toHaveLength(0);

    context.view.handleEvent({
      type: 'action',
      index: 0,
      action: 'left',
      phase: 'press',
      pressed: true,
    });
    expect(context.actions).toEqual([]);
    expect(hints(context.root)).toHaveLength(0);
  });

  it('keeps the hint absent when the game has no hint copy', () => {
    const context = setup(null);
    context.view.syncHint(true);
    expect(hints(context.root)).toHaveLength(0);
  });

  it('appends a configurable hint element to the passed host', () => {
    const host = document.createElement('ul');
    const existing = document.createElement('li');
    existing.className = 'existing';
    host.append(existing);
    document.body.append(host);
    const actions: Array<readonly [GamepadAction, number, string]> = [];
    const [syncHint, handleEvent, dispose] = createGamepadView(
      host,
      'custom-gamepad-hint',
      'Custom gamepad hint',
      (action, index, phase) => {
        actions.push([action, index, phase]);
      },
      { hintTag: 'li', hintPlacement: 'append' },
    );
    syncHint(true);
    const hint = host.querySelector<HTMLElement>(
      'li[data-testid="gamepad-hint"]',
    );
    expect(hint).not.toBeNull();
    expect(host.children).toHaveLength(2);
    expect(host.lastElementChild).toBe(hint);
    expect(hint?.textContent).toBe('Custom gamepad hint');
    expect(hint?.className).toBe('custom-gamepad-hint');
    syncHint(true);
    expect(
      host.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(1);
    hint?.remove();
    syncHint(true);
    expect(
      host.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(1);
    syncHint(false);
    expect(
      host.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(0);
    expect(host.children).toHaveLength(1);
    handleEvent({
      type: 'action',
      index: 0,
      action: 'primary',
      phase: 'press',
      pressed: true,
    });
    handleEvent({
      type: 'action',
      index: 0,
      action: 'primary',
      phase: 'release',
      pressed: false,
    });
    expect(actions).toEqual([['primary', 0, 'press']]);
    dispose();
  });

  it('routes press and release phases when enabled and still ignores tap', () => {
    const anchor = document.createElement('div');
    document.body.append(anchor);
    const events: Array<readonly [GamepadAction, number, string]> = [];
    const [, handleEvent] = createGamepadView(
      anchor,
      'game-hint',
      null,
      (action, index, phase) => {
        events.push([action, index, phase]);
      },
      { phases: ['press', 'release'] },
    );
    const actionEvent = (
      phase: 'press' | 'tap' | 'release',
    ): GamepadEvent => ({
      type: 'action',
      index: 3,
      action: 'primary',
      phase,
      pressed: phase !== 'release',
    });
    handleEvent(actionEvent('press'));
    handleEvent(actionEvent('tap'));
    handleEvent(actionEvent('release'));
    expect(events).toEqual([
      ['primary', 3, 'press'],
      ['primary', 3, 'release'],
    ]);
  });

  it('inserts the hint after the passed anchor when requested', () => {
    const root = document.createElement('div');
    const before = document.createElement('div');
    const anchor = document.createElement('div');
    const after = document.createElement('div');
    root.append(before, anchor, after);
    document.body.append(root);
    const [syncHint, , dispose] = createGamepadView(
      anchor,
      'after-hint',
      'Hint after anchor',
      () => undefined,
      { hintPlacement: 'after' },
    );

    syncHint(true);
    const hint = root.querySelector<HTMLElement>(
      '[data-testid="gamepad-hint"]',
    );
    expect(hint).not.toBeNull();
    expect(hint?.previousElementSibling).toBe(anchor);
    expect(hint?.nextElementSibling).toBe(after);
    syncHint(true);
    expect(hints(root)).toHaveLength(1);

    syncHint(false);
    expect(hints(root)).toHaveLength(0);
    expect(Array.from(root.children)).toEqual([before, anchor, after]);

    syncHint(true);
    expect(
      root.querySelector<HTMLElement>('[data-testid="gamepad-hint"]')
        ?.previousElementSibling,
    ).toBe(anchor);
    dispose();
  });

  it('filters actions to the first connected controller', () => {
    let first: number | null = 0;
    const context = setup(null, { first: () => first });

    context.view.handleEvent(actionEvent('primary', 'press', 1));
    expect(context.actions).toEqual([]);

    context.view.handleEvent(actionEvent('primary', 'press', 0));
    context.view.handleEvent(actionEvent('left', 'press', 0));

    first = 1;
    context.view.handleEvent(actionEvent('primary', 'press', 0));
    context.view.handleEvent(actionEvent('primary', 'press', 1));

    first = null;
    context.view.handleEvent(actionEvent('primary', 'press', 1));

    expect(context.actions).toEqual([
      ['primary', 0],
      ['left', 0],
      ['primary', 1],
    ]);
  });

  it('routes direction press and release to the controller that owns the press', () => {
    let first: number | null = 0;
    const anchor = document.createElement('div');
    document.body.append(anchor);
    const events: Array<readonly [GamepadAction, number, string]> = [];
    const [, handleEvent, dispose] = createGamepadView(
      anchor,
      'game-2048-hint',
      null,
      (action, index, phase) => {
        events.push([action, index, phase]);
      },
      {
        first: () => first,
        phases: ['press', 'release'],
      },
    );

    handleEvent(actionEvent('left', 'press', 1));
    handleEvent(actionEvent('left', 'press', 0));
    handleEvent(actionEvent('left', 'tap', 0));
    expect(events).toEqual([['left', 0, 'press']]);

    // The first connected controller changes before the release; the
    // controller that actually pressed still releases its own direction.
    first = 1;
    handleEvent(actionEvent('left', 'release', 0));
    handleEvent(actionEvent('left', 'release', 0));
    handleEvent(actionEvent('right', 'press', 0));
    handleEvent(actionEvent('right', 'press', 1));
    handleEvent(actionEvent('right', 'release', 1));
    handleEvent(actionEvent('primary', 'press', 1));

    expect(events).toEqual([
      ['left', 0, 'press'],
      ['left', 0, 'release'],
      ['right', 1, 'press'],
      ['right', 1, 'release'],
      ['primary', 1, 'press'],
    ]);
    dispose();
  });

  it('keeps the owner when a press is rejected and updates it only for accepted presses', () => {
    const anchor = document.createElement('div');
    document.body.append(anchor);
    const events: Array<readonly [GamepadAction, number, string]> = [];
    let reject = 1;
    const [, handleEvent, dispose] = createGamepadView(
      anchor,
      'game-hint',
      null,
      (action, index, phase) => {
        events.push([action, index, phase]);
        if (phase === 'press' && index === reject) {
          return false;
        }
        return undefined;
      },
      { phases: ['press', 'release'] },
    );

    // Controller 1's press is rejected, so controller 0 keeps ownership and
    // its release is still delivered even after controller 1 released.
    handleEvent(actionEvent('primary', 'press', 0));
    handleEvent(actionEvent('primary', 'press', 1));
    handleEvent(actionEvent('primary', 'release', 1));
    handleEvent(actionEvent('primary', 'release', 0));

    // An accepted press updates ownership; the old owner's release is ignored.
    reject = -1;
    handleEvent(actionEvent('primary', 'press', 1));
    handleEvent(actionEvent('primary', 'release', 0));
    handleEvent(actionEvent('primary', 'release', 1));

    expect(events).toEqual([
      ['primary', 0, 'press'],
      ['primary', 1, 'press'],
      ['primary', 0, 'release'],
      ['primary', 1, 'press'],
      ['primary', 1, 'release'],
    ]);
    dispose();
  });

  it('offers the paired tap only when the press was rejected', () => {
    const anchor = document.createElement('div');
    document.body.append(anchor);
    const events: Array<readonly [GamepadAction, number, string]> = [];
    let reject = true;
    const [, handleEvent, dispose] = createGamepadView(
      anchor,
      'game-hint',
      null,
      (action, index, phase) => {
        events.push([action, index, phase]);
        if (phase === 'press' && reject) {
          return false;
        }
        return undefined;
      },
      { tap: true },
    );

    // A rejected press does not claim ownership, so its paired tap is still
    // offered as the press fallback.
    handleEvent(actionEvent('left', 'press'));
    handleEvent(actionEvent('left', 'tap'));
    expect(events).toEqual([
      ['left', 0, 'press'],
      ['left', 0, 'press'],
    ]);

    // An accepted press claims ownership, so the paired tap is suppressed.
    reject = false;
    events.length = 0;
    handleEvent(actionEvent('left', 'press'));
    handleEvent(actionEvent('left', 'tap'));
    handleEvent(actionEvent('left', 'release'));
    expect(events).toEqual([['left', 0, 'press']]);
    dispose();
  });

  it('routes a tap-only fallback repeatably and dedupes paired press and tap edges', () => {
    const context = setup(null, { tap: true });

    context.view.handleEvent(actionEvent('left', 'press'));
    context.view.handleEvent(actionEvent('left', 'tap'));
    context.view.handleEvent(actionEvent('left', 'release'));
    // Press, release, press fires again.
    context.view.handleEvent(actionEvent('left', 'press'));
    context.view.handleEvent(actionEvent('left', 'release'));
    // A duplicate press without a release is ignored as already handled.
    context.view.handleEvent(actionEvent('down', 'press'));
    context.view.handleEvent(actionEvent('down', 'press'));
    context.view.handleEvent(actionEvent('down', 'tap'));
    context.view.handleEvent(actionEvent('down', 'release'));
    // Consecutive tap-only edges have no press/release pair, so each fires.
    context.view.handleEvent(actionEvent('up', 'tap'));
    context.view.handleEvent(actionEvent('up', 'tap'));
    // A press after a tap-only edge still fires without an intervening release.
    context.view.handleEvent(actionEvent('right', 'tap'));
    context.view.handleEvent(actionEvent('right', 'press'));
    context.view.handleEvent(actionEvent('right', 'release'));
    // The tap-only fallback is still filtered to the first controller.
    context.view.handleEvent(actionEvent('primary', 'tap', 2));

    expect(context.actions).toEqual([
      ['left', 0],
      ['left', 0],
      ['down', 0],
      ['up', 0],
      ['up', 0],
      ['right', 0],
      ['right', 0],
      ['primary', 2],
    ]);
  });
});

describe('connectGamepadView', () => {
  class FakeGamepadRuntime implements GamepadRuntime {
    readonly subscriptions = new Map<
      GamepadListener,
      GamepadSubscriptionOptions | undefined
    >();
    readonly unsubscribed: GamepadListener[] = [];
    connected: readonly number[] = [0];
    connectedReads = 0;
    throwOnConnected = false;

    subscribe(
      listener: GamepadListener,
      options?: GamepadSubscriptionOptions,
    ): () => void {
      this.subscriptions.set(listener, options);
      return () => {
        this.unsubscribed.push(listener);
        this.subscriptions.delete(listener);
      };
    }

    isPressed(): boolean {
      return false;
    }

    pressedActions(): readonly GamepadAction[] {
      return [];
    }

    connectedIndices(): readonly number[] {
      this.connectedReads += 1;
      if (this.throwOnConnected) {
        throw new Error('connected list unavailable');
      }
      return this.connected;
    }

    destroy(): void {
      this.subscriptions.clear();
    }

    emit(event: GamepadEvent): void {
      for (const listener of this.subscriptions.keys()) {
        listener(event);
      }
    }
  }

  function setup(hintText: string | null = gamepadHintFor('breakout')) {
    const root = document.createElement('div');
    const anchor = document.createElement('div');
    anchor.className = 'anchor';
    root.append(anchor);
    document.body.append(root);
    const actions: Array<readonly [GamepadAction, number]> = [];
    const view = createGamepadView(
      anchor,
      'breakout-hint',
      hintText,
      (action, index) => {
        actions.push([action, index]);
      },
      { hintPlacement: 'after' },
    );
    return { root, anchor, actions, view };
  }

  function hints(root: ParentNode): NodeListOf<HTMLElement> {
    return root.querySelectorAll<HTMLElement>('[data-testid="gamepad-hint"]');
  }

  it('subscribes with the game id, seeds the hint and detaches on abort', () => {
    const context = setup();
    const runtime = new FakeGamepadRuntime();
    const controller = new AbortController();
    const detach = connectGamepadView(
      context.view,
      runtime,
      'breakout',
      controller.signal,
    );

    expect(runtime.subscriptions.size).toBe(1);
    const [listener, options] = [...runtime.subscriptions.entries()][0] ?? [];
    expect(listener).toBeTypeOf('function');
    expect(options).toEqual({ gameId: 'breakout' });
    expect(runtime.connectedReads).toBe(1);
    expect(hints(context.root)).toHaveLength(1);
    expect(hints(context.root)[0]?.previousElementSibling).toBe(context.anchor);

    runtime.emit({
      type: 'action',
      index: 0,
      action: 'left',
      phase: 'press',
      pressed: true,
    });
    expect(context.actions).toEqual([['left', 0]]);

    controller.abort();
    expect(runtime.unsubscribed).toEqual([listener]);
    expect(runtime.subscriptions.size).toBe(0);
    expect(hints(context.root)).toHaveLength(0);
    runtime.emit({
      type: 'action',
      index: 0,
      action: 'right',
      phase: 'press',
      pressed: true,
    });
    expect(context.actions).toEqual([['left', 0]]);

    detach();
    detach();
    expect(runtime.unsubscribed).toEqual([listener]);
  });

  it('treats an unreadable connected list as disconnected and still follows later connections', () => {
    const context = setup();
    const runtime = new FakeGamepadRuntime();
    runtime.throwOnConnected = true;
    const controller = new AbortController();
    const detach = connectGamepadView(
      context.view,
      runtime,
      'breakout',
      controller.signal,
    );

    expect(hints(context.root)).toHaveLength(0);
    expect(runtime.subscriptions.size).toBe(1);

    runtime.throwOnConnected = false;
    runtime.emit({
      type: 'connection',
      index: 0,
      connected: true,
      connectedIndices: [0],
    });
    expect(hints(context.root)).toHaveLength(1);
    detach();
    expect(hints(context.root)).toHaveLength(0);
    expect(runtime.unsubscribed).toHaveLength(1);
    expect(runtime.subscriptions.size).toBe(0);
    runtime.emit({
      type: 'action',
      index: 0,
      action: 'left',
      phase: 'press',
      pressed: true,
    });
    expect(context.actions).toEqual([]);
  });

  it('does not subscribe and disposes the view when the mount signal is already aborted', () => {
    const context = setup();
    const runtime = new FakeGamepadRuntime();
    const controller = new AbortController();
    controller.abort();
    const detach = connectGamepadView(
      context.view,
      runtime,
      'breakout',
      controller.signal,
    );

    expect(runtime.subscriptions.size).toBe(0);
    expect(runtime.connectedReads).toBe(0);
    expect(hints(context.root)).toHaveLength(0);
    context.view[1]({
      type: 'action',
      index: 0,
      action: 'left',
      phase: 'press',
      pressed: true,
    });
    expect(context.actions).toEqual([]);
    detach();
  });

  it('unsubscribes and skips the hint when a synchronous subscribe event aborts the signal', () => {
    const context = setup();
    const runtime = new FakeGamepadRuntime();
    const controller = new AbortController();
    const subscribe = runtime.subscribe.bind(runtime);
    let listener: GamepadListener | undefined;
    runtime.subscribe = (nextListener, options) => {
      listener = nextListener;
      const subscription = subscribe(nextListener, options);
      runtime.emit({
        type: 'connection',
        index: 0,
        connected: true,
        connectedIndices: [0],
      });
      controller.abort();
      return subscription;
    };
    const detach = connectGamepadView(
      context.view,
      runtime,
      'breakout',
      controller.signal,
    );

    expect(runtime.unsubscribed).toEqual([listener]);
    expect(runtime.unsubscribed).toHaveLength(1);
    expect(runtime.subscriptions.size).toBe(0);
    expect(runtime.connectedReads).toBe(0);
    expect(hints(context.root)).toHaveLength(0);

    detach();
    detach();
    expect(runtime.unsubscribed).toHaveLength(1);
  });

  it('releases the subscription closure reference when cleanup runs', async () => {
    const context = setup();
    let subscriptionRef: WeakRef<object> | undefined;
    const runtime: GamepadRuntime = {
      subscribe: () => {
        const held = {};
        subscriptionRef = new WeakRef(held);
        return () => {
          // The returned unsubscribe closure is the only reference that keeps
          // this token alive.
          void held;
        };
      },
      isPressed: () => false,
      pressedActions: () => [],
      connectedIndices: () => [],
      destroy: () => {},
    };
    const detach = connectGamepadView(context.view, runtime, 'breakout');
    expect(subscriptionRef?.deref()).toBeDefined();

    detach();

    const gc = forceGarbageCollection();
    expect(gc).toBeTypeOf('function');
    for (
      let attempt = 0;
      attempt < 10 && subscriptionRef?.deref();
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      gc?.();
    }
    expect(subscriptionRef?.deref()).toBeUndefined();
  });

  it('still owns hint cleanup when no gamepad runtime is available', () => {
    const context = setup();
    const controller = new AbortController();
    const detach = connectGamepadView(
      context.view,
      undefined,
      'breakout',
      controller.signal,
    );
    context.view[0](true);
    expect(hints(context.root)).toHaveLength(1);

    controller.abort();
    expect(hints(context.root)).toHaveLength(0);
    context.view[1]({
      type: 'action',
      index: 0,
      action: 'left',
      phase: 'press',
      pressed: true,
    });
    expect(context.actions).toEqual([]);
    detach();
    detach();
  });
});

describe('resume controller', () => {
  const GAME_ID: RunSaveGameId = '2048';
  const RUN_KEY = namespaced(runSaveStorageKey(GAME_ID));

  function validState(value: unknown): { readonly score: number } | null {
    if (
      typeof value === 'object' &&
      value !== null &&
      'score' in value &&
      typeof (value as { readonly score?: unknown }).score === 'number'
    ) {
      return { score: (value as { readonly score: number }).score };
    }
    return null;
  }

  function envelope(
    state: { readonly score: number },
    extra: Record<string, unknown> = {},
  ): string {
    return JSON.stringify({
      version: 1,
      gameId: GAME_ID,
      mode: 'normal',
      savedAt: 123,
      state,
      ...extra,
    });
  }

  function controller(
    storage: StorageService,
    start?: Parameters<typeof createResumeController>[2],
    validate = validState,
  ): {
    readonly mode: 'normal' | 'daily' | null;
    readonly dailyDate: string | null;
    pending: { readonly score: number } | null;
    write(state: { readonly score: number }, force?: boolean): boolean;
    clear(): void;
  } {
    const [mode, dailyDate, pending, write, clear] = createResumeController(
      storage,
      GAME_ID,
      start,
      validate,
    );
    return { mode, dailyDate, pending, write, clear };
  }

  it('reads a matching normal save and exposes its pending state', () => {
    const store = new MemoryStore();
    store.setItem(RUN_KEY, envelope({ score: 7 }));
    const resume = controller(service(store));

    expect(resume.mode).toBe('normal');
    expect(resume.dailyDate).toBeNull();
    expect(resume.pending).toEqual({ score: 7 });
    resume.pending = null;
    expect(resume.pending).toBeNull();
  });

  it('matches a daily save only on the same calendar day without deleting other days', () => {
    const store = new MemoryStore();
    store.setItem(
      RUN_KEY,
      envelope({ score: 5 }, { mode: 'daily', daily: '2026-01-02' }),
    );
    const wrongDay = controller(service(store), {
      seed: 1,
      config: { difficulty: 'normal' },
      daily: '2026-01-03',
    });
    expect(wrongDay.pending).toBeNull();
    expect(store.getItem(RUN_KEY)).not.toBeNull();

    const matching = controller(service(store), {
      seed: 1,
      config: { difficulty: 'normal' },
      daily: '2026-01-02',
    });
    expect(matching.dailyDate).toBe('2026-01-02');
    expect(matching.pending).toEqual({ score: 5 });
  });

  it('never reads, writes or clears the run key for challenge starts', () => {
    const store = new MemoryStore();
    store.setItem(RUN_KEY, envelope({ score: 9 }));
    let reads = 0;
    const counting: KeyValueStore = {
      getItem(key) {
        reads += 1;
        return store.getItem(key);
      },
      setItem(key, value) {
        store.setItem(key, value);
      },
      removeItem(key) {
        store.removeItem(key);
      },
    };
    const resume = controller(service(counting), {
      seed: 2,
      config: { difficulty: 'normal' },
      challenge: {
        card: {
          gameId: '2048',
          gameTitle: '2048',
          result: 'won',
          primaryNumber: 2,
          secondaryNumbers: [8, 4],
          timeLabel: '2026-12-05 20:00',
          accent: '#fbbf24',
        },
      },
    });

    expect(resume.mode).toBeNull();
    expect(resume.pending).toBeNull();
    expect(resume.write({ score: 3 })).toBe(false);
    resume.clear();
    expect(reads).toBe(0);
    expect(store.getItem(RUN_KEY)).not.toBeNull();
  });

  it('self-heals corrupt data by removing only its own key', () => {
    const store = new MemoryStore();
    store.setItem(RUN_KEY, '{not json');
    store.setItem(`${NAMESPACE}:other.run`, 'keep');
    const resume = controller(service(store));

    expect(resume.pending).toBeNull();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(store.getItem(`${NAMESPACE}:other.run`)).toBe('keep');
  });

  it('dedupes unchanged snapshots, forces savedAt refreshes and clears the fingerprint', () => {
    const store = new MemoryStore();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000);
    const resume = controller(service(store));

    expect(resume.write({ score: 1 })).toBe(true);
    expect(JSON.parse(store.getItem(RUN_KEY) ?? '')).toMatchObject({
      savedAt: 1_000,
      state: { score: 1 },
    });

    now.mockReturnValue(2_000);
    expect(resume.write({ score: 1 })).toBe(false);
    expect(JSON.parse(store.getItem(RUN_KEY) ?? '').savedAt).toBe(1_000);

    expect(resume.write({ score: 1 }, true)).toBe(true);
    expect(JSON.parse(store.getItem(RUN_KEY) ?? '').savedAt).toBe(2_000);

    resume.clear();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(resume.write({ score: 1 })).toBe(true);
  });

  it('writes the daily key and savedAt for daily starts', () => {
    const store = new MemoryStore();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(500);
    const daily = controller(service(store), {
      seed: 1,
      config: { difficulty: 'normal' },
      daily: '1970-01-03',
    });

    expect(daily.write({ score: 4 })).toBe(true);
    expect(JSON.parse(store.getItem(RUN_KEY) ?? '')).toMatchObject({
      mode: 'daily',
      daily: '1970-01-03',
      savedAt: 500,
      state: { score: 4 },
    });
  });

  it('reuses the read, write and clear interface for another game id', () => {
    const store = new MemoryStore();
    const zhenShaKey = namespaced(runSaveStorageKey('zhen-sha'));
    const otherKey = namespaced(runSaveStorageKey('2048'));
    store.setItem(otherKey, envelope({ score: 9 }));
    store.setItem(
      zhenShaKey,
      JSON.stringify({
        version: 1,
        gameId: 'zhen-sha',
        mode: 'normal',
        savedAt: 321,
        state: { score: 3 },
      }),
    );
    const [mode, dailyDate, pending, write, clear] = createResumeController(
      service(store),
      'zhen-sha',
      undefined,
      validState,
    );

    expect(mode).toBe('normal');
    expect(dailyDate).toBeNull();
    expect(pending).toEqual({ score: 3 });
    expect(write({ score: 5 })).toBe(true);
    expect(JSON.parse(store.getItem(zhenShaKey) ?? '')).toMatchObject({
      gameId: 'zhen-sha',
      state: { score: 5 },
    });
    clear();
    expect(store.getItem(zhenShaKey)).toBeNull();
    expect(store.getItem(otherKey)).not.toBeNull();
  });

  it('covers breakout and minesweeper ids with force writes and clears', () => {
    const store = new MemoryStore();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(100);
    const breakoutKey = namespaced(runSaveStorageKey('breakout'));
    const [mode, dailyDate, pending, write, clear] =
      createResumeController<{ readonly score: number }>(
        service(store),
        'breakout',
        undefined,
        validState,
      );

    expect(mode).toBe('normal');
    expect(dailyDate).toBeNull();
    expect(pending).toBeNull();
    expect(write({ score: 3 })).toBe(true);
    expect(JSON.parse(store.getItem(breakoutKey) ?? '')).toMatchObject({
      gameId: 'breakout',
      savedAt: 100,
      state: { score: 3 },
    });
    now.mockReturnValue(200);
    expect(write({ score: 3 })).toBe(false);
    expect(JSON.parse(store.getItem(breakoutKey) ?? '').savedAt).toBe(100);
    expect(write({ score: 3 }, true)).toBe(true);
    expect(JSON.parse(store.getItem(breakoutKey) ?? '').savedAt).toBe(200);
    clear();
    expect(store.getItem(breakoutKey)).toBeNull();
    expect(write({ score: 3 })).toBe(true);
    clear();

    const validateMinesweeper = (
      value: unknown,
    ): { readonly elapsedMs: number } | null => {
      if (
        typeof value === 'object' &&
        value !== null &&
        'elapsedMs' in value &&
        typeof (value as { readonly elapsedMs?: unknown }).elapsedMs ===
          'number'
      ) {
        return {
          elapsedMs: (value as { readonly elapsedMs: number }).elapsedMs,
        };
      }
      return null;
    };
    const minesweeperKey = namespaced(runSaveStorageKey('minesweeper'));
    const [msMode, msDate, msPending, msWrite, msClear] =
      createResumeController<{ readonly elapsedMs: number }>(
        service(store),
        'minesweeper',
        { seed: 1, config: { difficulty: 'normal' }, daily: '1970-01-03' },
        validateMinesweeper,
      );

    expect(msMode).toBe('daily');
    expect(msDate).toBe('1970-01-03');
    expect(msPending).toBeNull();
    expect(msWrite({ elapsedMs: 200 })).toBe(true);
    expect(JSON.parse(store.getItem(minesweeperKey) ?? '')).toMatchObject({
      gameId: 'minesweeper',
      mode: 'daily',
      daily: '1970-01-03',
      state: { elapsedMs: 200 },
    });
    now.mockReturnValue(300);
    expect(msWrite({ elapsedMs: 200 })).toBe(false);
    expect(msWrite({ elapsedMs: 200 }, true)).toBe(true);
    expect(JSON.parse(store.getItem(minesweeperKey) ?? '').savedAt).toBe(300);
    const [, , pendingAfterRemount] = createResumeController<
      { readonly elapsedMs: number }
    >(
      service(store),
      'minesweeper',
      { seed: 1, config: { difficulty: 'normal' }, daily: '1970-01-03' },
      validateMinesweeper,
    );
    expect(pendingAfterRemount).toEqual({ elapsedMs: 200 });
    msClear();
    expect(store.getItem(minesweeperKey)).toBeNull();
  });
});

describe('syncResumePrompt', () => {
  it('toggles the resume test ids, discard button and root marker', () => {
    const gameRoot = document.createElement('div');
    const primaryButton = document.createElement('button');
    const discardButton = document.createElement('button');
    discardButton.hidden = true;
    gameRoot.append(primaryButton, discardButton);

    syncResumePrompt(true, primaryButton, discardButton, gameRoot);
    expect(primaryButton.dataset.testid).toBe('run-resume');
    expect(discardButton.hidden).toBe(false);
    expect(gameRoot.dataset.runSave).toBe('resume');

    syncResumePrompt(false, primaryButton, discardButton, gameRoot);
    expect(primaryButton.dataset.testid).toBeUndefined();
    expect(discardButton.hidden).toBe(true);
    expect(gameRoot.dataset.runSave).toBeUndefined();
  });
});

describe('lightweight template module boundary', () => {
  it('re-exports every template helper straight from game-view-templates', () => {
    const pairs: ReadonlyArray<readonly [string, unknown, unknown]> = [
      ['announcerHtml', announcerHtml, templateHelpers.announcerHtml],
      [
        'difficultyButtonsHtml',
        difficultyButtonsHtml,
        templateHelpers.difficultyButtonsHtml,
      ],
      ['gameHeadingHtml', gameHeadingHtml, templateHelpers.gameHeadingHtml],
      ['gameOverlayHtml', gameOverlayHtml, templateHelpers.gameOverlayHtml],
      [
        'gamePageShellHtml',
        gamePageShellHtml,
        templateHelpers.gamePageShellHtml,
      ],
      ['panelCardHtml', panelCardHtml, templateHelpers.panelCardHtml],
      [
        'syncDifficultySelector',
        syncDifficultySelector,
        templateHelpers.syncDifficultySelector,
      ],
    ];
    for (const [name, fromShared, fromTemplates] of pairs) {
      expect(fromShared, name).toBe(fromTemplates);
    }
  });

  it('keeps game-view-templates dependent only on the shared difficulty contract', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'games', 'game-view-templates.ts'),
      'utf8',
    );
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    const specifiers = [
      ...code.matchAll(
        /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
      ),
    ].map((match) => match[1]);
    expect(specifiers).toEqual(['../share/difficulty']);
    expect(code).not.toMatch(/\bimport\s*\(/);
  });
});
