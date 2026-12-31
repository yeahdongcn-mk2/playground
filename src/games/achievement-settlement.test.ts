// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_VERSION,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  type AchievementProgress,
  type AchievementGameId,
} from '../share/achievements';
import {
  achievementUnit,
  newlyUnlockedAchievements,
  nextAchievement,
  type NextAchievement,
} from '../share/achievement-feedback';
import { achievementUnitLabel } from '../share/achievement-copy';
import {
  ALL_ACHIEVEMENTS_UNLOCKED_TEXT,
  createAchievementSettlement,
  formatNextAchievement,
} from './achievement-settlement';

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'games', 'achievement-settlement.ts'),
  'utf8',
);

const CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'achievement-settlement.css'),
  'utf8',
);

const CSS_CODE = stripSourceComments(CSS);

/** Strip comments so prose in a source file cannot satisfy or break a check. */
function stripSourceComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const SOURCE_CODE = stripSourceComments(SOURCE);

/** Capture the error a call throws, failing the test when it does not throw. */
function captureThrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw');
}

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

function everyGame(count: number): Partial<Record<AchievementGameId, number>> {
  const plays: Partial<Record<AchievementGameId, number>> = {};
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    plays[gameId] = count;
  }
  return plays;
}

function freezeProgress(progress: AchievementProgress): AchievementProgress {
  Object.freeze(progress.plays);
  Object.freeze(progress);
  return progress;
}

function definitionOf(id: string) {
  const definition = ACHIEVEMENT_CATALOG.find((badge) => badge.id === id);
  if (definition === undefined) throw new Error(`missing achievement: ${id}`);
  return definition;
}

function mount(
  before: AchievementProgress,
  after: AchievementProgress,
  compact = false,
): HTMLElement {
  const element = createAchievementSettlement(
    before,
    after,
    compact ? { compact: true } : {},
  );
  document.body.append(element);
  return element;
}

function required<T extends Element = HTMLElement>(
  root: ParentNode,
  testId: string,
): T {
  const element = root.querySelector<T>(`[data-testid="${testId}"]`);
  if (element === null) {
    throw new Error(`missing [data-testid="${testId}"]`);
  }
  return element;
}

function unlockedItems(root: ParentNode): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      '[data-testid^="achievement-unlocked-"]',
    ),
  ];
}

function allUnlocked(): AchievementProgress {
  return progressWith(everyGame(10), 30);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('resettlement achievement feedback', () => {
  it('renders the container and always shows the next badge row', () => {
    const progress = progressWith({ snake: 2, tetris: 1 }, 1);
    const element = mount(progress, progress);

    expect(element.dataset.testid).toBe('achievement-feedback');
    expect(element.className).toBe('achievement-settlement');
    expect(element.getAttribute('aria-label')).toBe('成就反馈');
    expect(unlockedItems(element)).toHaveLength(0);

    const next = required(element, 'achievement-next');
    expect(next.dataset.state).toBeUndefined();
    expect(next.textContent).toBe('下一枚：2048·首局，还差 1 局');
    expect(next.textContent).toContain('下一枚');
    expect(next.textContent).toContain('还差 1 局');
  });

  it('still shows the next row when nothing unlocks because before equals after', () => {
    const element = mount(progressWith(), progressWith());

    expect(unlockedItems(element)).toHaveLength(0);
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：贪食蛇·首局，还差 1 局',
    );
  });

  it('lists one newly unlocked badge with its title and an explicit text label', () => {
    const element = mount(progressWith(), progressWith({ snake: 1 }));
    const items = unlockedItems(element);

    expect(items).toHaveLength(1);
    const item = items[0];
    if (item === undefined) throw new Error('expected one unlocked badge');
    expect(item.dataset.testid).toBe('achievement-unlocked-snake.first');
    expect(item.tagName).toBe('LI');
    expect(item.textContent).toBe('新解锁：贪食蛇·首局');
    expect(item.textContent).toContain('贪食蛇·首局');
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：俄罗斯方块·首局，还差 1 局',
    );
  });

  it('lists every badge unlocked at once in catalogue order', () => {
    const before = progressWith({ snake: 9 });
    const after = progressWith({
      snake: 10,
      tetris: 1,
      '2048': 1,
      breakout: 1,
      minesweeper: 1,
      'zhen-sha': 1,
    });
    const expectedIds = newlyUnlockedAchievements(before, after).map(
      (highlight) => highlight.definition.id,
    );
    expect(expectedIds).toEqual([
      'snake.ten',
      'tetris.first',
      '2048.first',
      'breakout.first',
      'minesweeper.first',
      'zhen-sha.first',
      'all-games',
      'plays-10',
    ]);

    const element = mount(before, after);
    const items = unlockedItems(element);

    expect(items.map((item) => item.dataset.testid)).toEqual(
      expectedIds.map((id) => `achievement-unlocked-${id}`),
    );
    for (const [index, item] of items.entries()) {
      const id = expectedIds[index];
      if (id === undefined) throw new Error(`missing expected id at ${index}`);
      expect(item.textContent).toContain(definitionOf(id).title);
      expect(item.textContent).toContain('新解锁');
    }
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：三日打卡，还差 3 天',
    );
  });

  it('does not repeat badges that were already unlocked before the settlement', () => {
    const before = progressWith({ snake: 9 });
    const after = progressWith({ snake: 10 });

    const element = mount(before, after);
    const items = unlockedItems(element);

    expect(items.map((item) => item.dataset.testid)).toEqual([
      'achievement-unlocked-snake.ten',
      'achievement-unlocked-plays-10',
    ]);
    expect(
      element.querySelector('[data-testid="achievement-unlocked-snake.first"]'),
    ).toBeNull();
  });

  it('lists every one of the 18 badges when an empty progress jumps to complete', () => {
    const element = mount(progressWith(), allUnlocked());
    const items = unlockedItems(element);

    expect(items).toHaveLength(ACHIEVEMENT_TOTAL);
    for (const definition of ACHIEVEMENT_CATALOG) {
      const item = required(element, `achievement-unlocked-${definition.id}`);
      expect(item.textContent).toContain(definition.title);
    }
    const next = required(element, 'achievement-next');
    expect(next.dataset.state).toBe('complete');
    expect(next.textContent).toBe(ALL_ACHIEVEMENTS_UNLOCKED_TEXT);
  });

  it('does not unlock anything when progress decreases', () => {
    const before = progressWith({ snake: 5, tetris: 5, '2048': 5 }, 5);
    const after = progressWith({ snake: 4, tetris: 5, '2048': 5 }, 4);

    const element = mount(before, after);

    expect(unlockedItems(element)).toHaveLength(0);
    expect(required(element, 'achievement-next').dataset.state).toBeUndefined();
  });
});

describe('next achievement units', () => {
  it('renders remaining rounds as 局', () => {
    const element = mount(progressWith(), progressWith());

    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：贪食蛇·首局，还差 1 局',
    );
  });

  it('renders remaining daily check-ins as 天', () => {
    const progress = progressWith(everyGame(1), 0);
    const next = nextAchievement(progress);
    if (next === null) throw new Error('expected a next daily badge');

    const element = mount(progress, progress);

    expect(next.definition.id).toBe('daily-3');
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：三日打卡，还差 3 天',
    );
  });

  it('renders a one-day daily boundary as 天', () => {
    const before = progressWith(everyGame(10), 29);
    const after = progressWith(everyGame(10), 30);

    const element = mount(before, after);

    expect(unlockedItems(element).map((item) => item.dataset.testid)).toEqual([
      'achievement-unlocked-daily-30',
    ]);
    expect(required(element, 'achievement-unlocked-daily-30').textContent).toBe(
      '新解锁：三十日打卡',
    );
    const next = required(element, 'achievement-next');
    expect(next.dataset.state).toBe('complete');
    expect(next.textContent).toBe('18 枚徽章已全部解锁');
  });

  it('renders remaining games as 款 through the shared formatter', () => {
    const definition = definitionOf('all-games');
    const next: NextAchievement = {
      definition,
      evaluation: {
        id: definition.id,
        unlocked: false,
        progress: 5,
        target: definition.target,
      },
      remaining: 1,
      unit: achievementUnit(definition),
    };

    expect(achievementUnit(definition)).toBe('games');
    expect(achievementUnitLabel(next.unit)).toBe('款');
    expect(formatNextAchievement(next)).toBe('下一枚：六款全能，还差 1 款');
  });
});

describe('complete state', () => {
  it('shows the all-unlocked copy with data-state complete and no remaining text', () => {
    const progress = allUnlocked();
    expect(
      evaluateAchievements(progress).filter((item) => item.unlocked),
    ).toHaveLength(ACHIEVEMENT_TOTAL);

    const element = mount(progress, progress);
    const next = required(element, 'achievement-next');

    expect(unlockedItems(element)).toHaveLength(0);
    expect(next.dataset.state).toBe('complete');
    expect(next.textContent).toBe('18 枚徽章已全部解锁');
    expect(next.textContent).not.toContain('还差');
  });

  it('does not mark a non-complete settlement as complete', () => {
    const element = mount(progressWith(), progressWith());

    expect(required(element, 'achievement-next').dataset.state).toBeUndefined();
  });
});

describe('malformed and boundary progress', () => {
  const malformed: readonly unknown[] = [
    undefined,
    null,
    {},
    { plays: null, dailyDays: null },
    { plays: [], dailyDays: '3' },
    { plays: 'snake', dailyDays: '3' },
    42,
    'snake',
    true,
    {
      plays: {
        snake: -1,
        tetris: 1.5,
        '2048': Number.NaN,
        breakout: Number.POSITIVE_INFINITY,
        minesweeper: '9',
        'zhen-sha': null,
      },
      dailyDays: -4,
    },
  ];

  it('treats malformed progress as zero without throwing', () => {
    for (const raw of malformed) {
      const input = raw as AchievementProgress;
      const render = () => createAchievementSettlement(input, input);
      expect(render).not.toThrow();

      const element = render();
      document.body.append(element);
      expect(unlockedItems(element)).toHaveLength(0);
      const next = required(element, 'achievement-next');
      expect(next.dataset.state).toBeUndefined();
      expect(next.textContent).toBe('下一枚：贪食蛇·首局，还差 1 局');
      element.remove();
    }
  });

  it('accepts a malformed before progress when the after progress unlocks a badge', () => {
    const element = mount(
      null as unknown as AchievementProgress,
      progressWith({ snake: 1 }),
    );

    expect(unlockedItems(element).map((item) => item.dataset.testid)).toEqual([
      'achievement-unlocked-snake.first',
    ]);
    expect(required(element, 'achievement-next').dataset.state).toBeUndefined();
  });

  it('reads partially valid progress per game', () => {
    const partial = {
      plays: { snake: 1 },
    } as unknown as AchievementProgress;

    const element = mount(partial, partial);

    expect(unlockedItems(element)).toHaveLength(0);
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：俄罗斯方块·首局，还差 1 局',
    );
  });

  it('clamps progress beyond the targets and keeps remaining a positive integer', () => {
    const before = progressWith();
    const after = progressWith({ snake: 100 }, 100);
    const next = nextAchievement(after);
    if (next === null) throw new Error('expected a next badge');

    const element = mount(before, after);
    const items = unlockedItems(element);

    expect(next.definition.id).toBe('tetris.first');
    expect(Number.isInteger(next.remaining)).toBe(true);
    expect(next.remaining).toBeGreaterThan(0);
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：俄罗斯方块·首局，还差 1 局',
    );
    expect(items.map((item) => item.dataset.testid)).toContain(
      'achievement-unlocked-snake.ten',
    );
    expect(new Set(items.map((item) => item.dataset.testid)).size).toBe(
      items.length,
    );
  });

  it('tolerates an invalid after progress without unlocking anything', () => {
    const before = progressWith({ snake: 1 });
    const after = {
      plays: { snake: -1 },
    } as unknown as AchievementProgress;

    const element = mount(before, after);

    expect(unlockedItems(element)).toHaveLength(0);
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：贪食蛇·首局，还差 1 局',
    );
  });
});

describe('compact layout', () => {
  it('opts into the fixed compact class and data attribute only when compact is true', () => {
    const progress = progressWith({ snake: 1 });
    const regular = mount(progress, progress);
    const compact = mount(progress, progress, true);

    expect(regular.className).toBe('achievement-settlement');
    expect(regular.dataset.compact).toBeUndefined();
    expect(compact.className).toBe(
      'achievement-settlement achievement-settlement--compact',
    );
    expect(compact.dataset.compact).toBe('true');
    expect(compact.dataset.testid).toBe('achievement-feedback');
    expect(compact.getAttribute('aria-label')).toBe('成就反馈');
    expect(
      compact.querySelector('[data-testid="achievement-feedback"]'),
    ).toBeNull();
  });

  it('keeps newly unlocked badges and the next-badge row in compact mode', () => {
    const element = mount(progressWith(), progressWith({ snake: 1 }), true);
    const items = unlockedItems(element);

    expect(items).toHaveLength(1);
    const item = items[0];
    if (item === undefined) throw new Error('expected one unlocked badge');
    expect(item.dataset.testid).toBe('achievement-unlocked-snake.first');
    expect(item.textContent).toBe('新解锁：贪食蛇·首局');
    expect(required(element, 'achievement-next').textContent).toBe(
      '下一枚：俄罗斯方块·首局，还差 1 局',
    );
  });

  it('still shows the next-badge row in compact mode when nothing unlocks', () => {
    const element = mount(progressWith(), progressWith(), true);

    expect(unlockedItems(element)).toHaveLength(0);
    const next = required(element, 'achievement-next');
    expect(next.dataset.state).toBeUndefined();
    expect(next.textContent).toBe('下一枚：贪食蛇·首局，还差 1 局');
  });

  it('keeps the full unlocked list and all-unlocked copy in compact mode', () => {
    const transition = mount(progressWith(), allUnlocked(), true);
    expect(unlockedItems(transition)).toHaveLength(ACHIEVEMENT_TOTAL);
    for (const definition of ACHIEVEMENT_CATALOG) {
      expect(
        required(transition, `achievement-unlocked-${definition.id}`)
          .textContent,
      ).toContain(definition.title);
    }
    const complete = required(transition, 'achievement-next');
    expect(complete.dataset.state).toBe('complete');
    expect(complete.textContent).toBe(ALL_ACHIEVEMENTS_UNLOCKED_TEXT);

    const alreadyComplete = mount(allUnlocked(), allUnlocked(), true);
    expect(unlockedItems(alreadyComplete)).toHaveLength(0);
    const completedNext = required(alreadyComplete, 'achievement-next');
    expect(completedNext.dataset.state).toBe('complete');
    expect(completedNext.textContent).toBe(ALL_ACHIEVEMENTS_UNLOCKED_TEXT);
    expect(completedNext.textContent).not.toContain('还差');
  });

  it('does not drop or rewrite any information compared with the default layout', () => {
    const scenarios: readonly [AchievementProgress, AchievementProgress][] = [
      [progressWith(), progressWith({ snake: 1 })],
      [progressWith(), progressWith()],
      [progressWith({ snake: 9 }), progressWith({ snake: 10 })],
      [progressWith(), allUnlocked()],
      [allUnlocked(), allUnlocked()],
    ];

    for (const [before, after] of scenarios) {
      const regular = mount(before, after);
      const compact = mount(before, after, true);
      expect(compact.textContent).toBe(regular.textContent);
      expect(
        compact.querySelectorAll('[data-testid^="achievement-unlocked-"]')
          .length,
      ).toBe(
        regular.querySelectorAll('[data-testid^="achievement-unlocked-"]')
          .length,
      );
      expect(required(compact, 'achievement-next').textContent).toBe(
        required(regular, 'achievement-next').textContent,
      );
    }
  });
});

describe('purity and module contract', () => {
  it('imports only the shared DOM helper, feedback contract, unit copy table, progress type and CSS', () => {
    const specifiers = [...SOURCE_CODE.matchAll(
      /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    )]
      .map((match) => match[1])
      .filter((specifier): specifier is string => specifier !== undefined)
      .sort();

    expect(specifiers).toEqual([
      '../core/dom',
      '../share/achievement-copy',
      '../share/achievement-feedback',
      '../share/achievements',
      './achievement-settlement.css',
    ]);
    expect(SOURCE_CODE).toMatch(
      /import\s+type\s+\{[^}]*AchievementProgress[^}]*\}\s+from\s+'\.\.\/share\/achievements'/s,
    );
    expect(SOURCE_CODE).toMatch(
      /import\s+'\.\/achievement-settlement\.css'/,
    );
  });

  it('derives rules from the feedback contract and renders labels through the shared copy table', () => {
    for (const helper of ['newlyUnlockedAchievements', 'nextAchievement']) {
      expect(SOURCE_CODE).toMatch(new RegExp(`\\b${helper}\\s*\\(`));
    }
    expect(SOURCE_CODE).toMatch(
      /import\s+\{\s*achievementUnitLabel\s*\}\s+from\s+'\.\.\/share\/achievement-copy'/,
    );
    expect(SOURCE_CODE).toMatch(/achievementUnitLabel\(next\.unit\)/);
    expect(SOURCE_CODE).not.toMatch(/\bachievementUnit\s*\(/);
  });

  it('has no storage, clock, randomness or network access in its source', () => {
    for (const pattern of [
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bStorageService\b/,
      /\bDate\b/,
      /\bperformance\b/,
      /\bMath\s*\.\s*random\b/,
      /\bcrypto\b/,
      /\bfetch\b/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
      /\bEventSource\b/,
      /\bsendBeacon\b/,
      /\bsetTimeout\b/,
      /\bsetInterval\b/,
      /\bnavigator\b/,
      /\bwindow\b/,
    ]) {
      expect(SOURCE_CODE).not.toMatch(pattern);
    }
  });

  it('does not read or write storage or touch the network at runtime', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const key = vi.spyOn(Storage.prototype, 'key');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const webSocketSpy = vi.fn();
    vi.stubGlobal('WebSocket', webSocketSpy);
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const storageLength = localStorage.length;
    const sessionLength = sessionStorage.length;

    const element = mount(progressWith(), allUnlocked());
    element.remove();

    for (const spy of [getItem, setItem, removeItem, clear, key]) {
      expect(spy).not.toHaveBeenCalled();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(webSocketSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(xhrSend).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(storageLength);
    expect(sessionStorage.length).toBe(sessionLength);
  });

  it('does not read a clock at runtime', () => {
    const dateNow = vi.spyOn(Date, 'now');
    const performanceNow = vi.spyOn(performance, 'now');

    const element = createAchievementSettlement(
      progressWith(),
      allUnlocked(),
    );
    const dateCalls = dateNow.mock.calls.length;
    const performanceCalls = performanceNow.mock.calls.length;
    document.body.append(element);
    element.remove();

    expect(dateCalls).toBe(0);
    expect(performanceCalls).toBe(0);
  });

  it('does not mutate the before or after progress inputs', () => {
    const before = freezeProgress(progressWith({ snake: 9 }, 2));
    const after = freezeProgress(
      progressWith({ snake: 10, tetris: 1 }, 3),
    );
    const beforeSnapshot = JSON.stringify(before);
    const afterSnapshot = JSON.stringify(after);

    const element = mount(before, after);

    expect(unlockedItems(element).length).toBeGreaterThan(0);
    expect(JSON.stringify(before)).toBe(beforeSnapshot);
    expect(JSON.stringify(after)).toBe(afterSnapshot);
  });

  it('creates an independent element for each call and honours an injected document', () => {
    const customDocument = document.implementation.createHTMLDocument('custom');
    const before = progressWith();
    const after = progressWith({ snake: 1 });

    const first = createAchievementSettlement(before, after);
    const second = createAchievementSettlement(before, after);
    const injected = createAchievementSettlement(before, after, {
      document: customDocument,
    });

    expect(first).not.toBe(second);
    expect(first.isConnected).toBe(false);
    expect(injected.ownerDocument).toBe(customDocument);
    expect(
      required(injected, 'achievement-next').ownerDocument,
    ).toBe(customDocument);
    expect(required(first, 'achievement-next').textContent).toBe(
      required(second, 'achievement-next').textContent,
    );
  });

  it('throws the shared missing-document Error when no browser document exists', () => {
    const progress = progressWith();
    vi.stubGlobal('document', undefined);

    const error = captureThrown(() =>
      createAchievementSettlement(progress, progress),
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).constructor).toBe(Error);
    expect((error as Error).message).toBe('成就反馈需要在浏览器文档中创建');
  });

  it('rejects a non-Document injected document with the shared TypeError', () => {
    const progress = progressWith();
    const error = captureThrown(() =>
      createAchievementSettlement(progress, progress, {
        document: {} as unknown as Document,
      }),
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).constructor).toBe(TypeError);
    expect((error as TypeError).message).toBe('Expected a Document.');
  });
});

describe('achievement settlement styles', () => {
  it('is imported by the component module', () => {
    expect(SOURCE_CODE).toMatch(/import\s+'\.\/achievement-settlement\.css'/);
  });

  it('shrinks, wraps and breaks long text instead of overflowing at 320px', () => {
    expect(CSS).toMatch(
      /\.achievement-settlement\s*\{[^}]*display:\s*grid[^}]*width:\s*100%[^}]*max-width:\s*100%[^}]*min-width:\s*0/s,
    );
    expect(CSS).toMatch(
      /\.achievement-settlement__unlocked\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap[^}]*min-width:\s*0[^}]*max-width:\s*100%/s,
    );
    expect(CSS).toMatch(
      /\.achievement-settlement__unlocked-item\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/s,
    );
    expect(CSS).toMatch(
      /\.achievement-settlement__next\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/s,
    );
  });

  it('stays in normal flow so it cannot cover action buttons', () => {
    expect(CSS).not.toMatch(/position:\s*(?:absolute|fixed|sticky)/i);
    expect(CSS).not.toMatch(/\b(?:top|right|bottom|left|inset|z-index)\s*:/i);
    expect(CSS).not.toMatch(/white-space:\s*nowrap/i);
    expect(CSS).not.toMatch(/(?:^|[;{\s])width:\s*\d+(?:\.\d+)?px/);
    expect(CSS).not.toMatch(/(?:^|[;{\s])height:\s*/);
  });

  it('uses the shared shell palette instead of colour literals', () => {
    expect(CSS).toContain('var(--text)');
    expect(CSS).toContain('var(--muted)');
    expect(CSS).toContain('var(--surface-2)');
    expect(CSS).toContain('var(--border-strong)');
    expect(CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(CSS).not.toMatch(/\b(?:rgb|hsl)a?\(/i);
  });

  it('tightens only spacing and type sizes in compact mode', () => {
    const compactRules = [...CSS_CODE.matchAll(
      /([^{}]*\.achievement-settlement--compact[^{}]*)\{([^}]*)\}/g,
    )].map((match) => ({
      selector: match[1]?.trim() ?? '',
      declarations: (match[2] ?? '')
        .split(';')
        .map((declaration) => declaration.trim())
        .filter((declaration) => declaration.length > 0),
    }));

    expect(compactRules.map((rule) => rule.selector)).toEqual([
      '.achievement-settlement--compact',
      '.achievement-settlement--compact .achievement-settlement__unlocked',
      '.achievement-settlement--compact .achievement-settlement__unlocked-item',
      '.achievement-settlement--compact .achievement-settlement__next',
    ]);
    const allowedProperties = new Set([
      'gap',
      'padding',
      'border-radius',
      'font-size',
      'line-height',
    ]);
    for (const rule of compactRules) {
      for (const declaration of rule.declarations) {
        const property = declaration.split(':')[0]?.trim();
        expect(property).toBeDefined();
        expect(allowedProperties.has(property ?? '')).toBe(true);
      }
    }
    expect(CSS_CODE).toMatch(
      /\.achievement-settlement--compact\s*\{[^}]*gap:\s*4px/s,
    );
    expect(CSS_CODE).toMatch(
      /\.achievement-settlement--compact\s+\.achievement-settlement__unlocked-item\s*\{[^}]*font-size:\s*0\.7rem/s,
    );
    expect(CSS_CODE).toMatch(
      /\.achievement-settlement--compact\s+\.achievement-settlement__next\s*\{[^}]*font-size:\s*0\.74rem/s,
    );
  });

  it('keeps the base wrap and shrink rules in force for compact content', () => {
    expect(CSS_CODE).not.toMatch(
      /\.achievement-settlement--compact[^{}]*\{[^}]*(?:^|[;{])\s*(?:white-space|overflow|width|height|display|visibility)\s*:/s,
    );
    expect(CSS_CODE.split('.achievement-settlement--compact')[0]).toMatch(
      /\.achievement-settlement__unlocked-item\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/s,
    );
    expect(CSS_CODE.split('.achievement-settlement--compact')[0]).toMatch(
      /\.achievement-settlement__next\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/s,
    );
  });
});
