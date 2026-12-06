// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  RECORDS_PAGE_TITLE,
  renderRecordsPage,
  type RecordsHistory,
  type RenderedRecordsPage,
} from '../../src/app/records-page';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import type { ReportCard } from '../../src/share/report-card';
import {
  ReportHistory,
  type ReportHistoryEntry,
} from '../../src/share/report-history';
import { encodeReportLink, reportHref } from '../../src/share/report-link';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');
const NAMESPACE = 'test:v1';
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);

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

function card(overrides: Partial<ReportCard> = {}): ReportCard {
  return {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'ended',
    primaryNumber: 12,
    secondaryNumbers: [1, 2],
    timeLabel: '2026-12-05 12:00',
    accent: '#a3e635',
    ...overrides,
  };
}

function entry(
  at: number,
  overrides: Partial<ReportCard> = {},
): ReportHistoryEntry {
  return { at, card: card(overrides) };
}

/** Deterministic history seam; the page must not depend on real storage. */
class FakeHistory implements RecordsHistory {
  entries: ReportHistoryEntry[];
  clearCalls = 0;

  constructor(entries: readonly ReportHistoryEntry[]) {
    this.entries = [...entries];
  }

  list(): ReportHistoryEntry[] {
    return [...this.entries];
  }

  clear(): void {
    this.clearCalls += 1;
    this.entries = [];
  }
}

function repositoryFile(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf8');
}

function rows(element: HTMLElement): Element[] {
  return [...element.querySelectorAll('[data-testid="records-entry"]')];
}

function mount(page: RenderedRecordsPage): HTMLElement {
  document.body.append(page.element);
  return page.element;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('renderRecordsPage empty state', () => {
  it('renders one heading, an empty state and a hub entry with no records', () => {
    const doc = document.implementation.createHTMLDocument('records');
    const page = renderRecordsPage({
      document: doc,
      history: new FakeHistory([]),
    });

    expect(page.title).toBe(RECORDS_PAGE_TITLE);
    expect(page.title).toBe('战绩册');
    // The injected document, not the global jsdom document, owns the page.
    expect(page.element.ownerDocument).toBe(doc);
    expect(page.element.querySelectorAll('h1')).toHaveLength(1);
    expect(page.element.querySelector('h1')?.textContent).toBe('战绩册');

    const empty = page.element.querySelector('[data-testid="records-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.getAttribute('tabindex')).toBe('-1');
    expect(page.element.querySelector('[data-testid="records-list"]')).toBeNull();
    expect(page.element.querySelector('[data-testid="records-clear"]')).toBeNull();

    const home = page.element.querySelector('[data-testid="records-home"]');
    expect(home).not.toBeNull();
    expect(home?.tagName).toBe('A');
    expect(home?.getAttribute('href')).toBe('#/');
  });
});

describe('renderRecordsPage list', () => {
  it('renders saved cards newest first with result, numbers, time and report links', () => {
    const older = entry(NOW - 2_000, {
      gameId: 'tetris',
      gameTitle: '最早',
      result: 'lost',
      primaryNumber: 3,
      secondaryNumbers: [1, 2],
      timeLabel: '2026-12-05 11:59',
    });
    const newest = entry(NOW + 2_000, {
      gameId: 'snake',
      gameTitle: '最新',
      result: 'won',
      primaryNumber: 120.5,
      secondaryNumbers: [4, 132],
      timeLabel: '2026-12-05 12:01',
    });
    const middle = entry(NOW, {
      gameId: 'zhen-sha',
      gameTitle: '中间',
      result: 'ended',
      primaryNumber: 7,
      secondaryNumbers: [],
      timeLabel: '2026-12-05 12:00',
    });

    // The seam deliberately returns the wrong order: the page owns the sort.
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([older, newest, middle]),
      }),
    );

    const visible = rows(page);
    expect(
      visible.map(
        (row) => row.querySelector('.records-page__title')?.textContent,
      ),
    ).toEqual(['最新', '中间', '最早']);

    const first = visible[0];
    expect(first?.tagName).toBe('A');
    expect(first?.getAttribute('href')).toBe(
      reportHref('snake', encodeReportLink(newest.card)),
    );
    expect(first?.getAttribute('href')).toMatch(
      /^#\/report\/snake\/[A-Za-z0-9_-]+$/,
    );
    expect(first?.getAttribute('data-game-id')).toBe('snake');
    expect(first?.textContent).toContain('胜利');
    expect(first?.textContent).toContain('主数字');
    expect(first?.textContent).toContain('120.5');
    expect(first?.textContent).toContain('附加数字');
    expect(first?.textContent).toContain('4、132');
    expect(first?.textContent).toContain('2026-12-05 12:01');

    const lost = visible[2];
    expect(lost?.textContent).toContain('失败');
    expect(lost?.textContent).toContain('1、2');

    expect(page.querySelector('[data-testid="records-clear"]')).not.toBeNull();
    expect(
      page.querySelector('[data-testid="records-home"]')?.getAttribute('href'),
    ).toBe('#/');
    expect(page.querySelector('[data-testid="records-empty"]')).toBeNull();
  });

  it('escapes stored text instead of interpreting it as markup', () => {
    const hostile = entry(NOW, {
      gameTitle: '<img src=x onerror="alert(1)">贪食蛇',
      timeLabel: '<script>alert(2)</script>',
      primaryNumber: 1,
      secondaryNumbers: [2],
    });
    const page = mount(
      renderRecordsPage({ document, history: new FakeHistory([hostile]) }),
    );

    const row = rows(page)[0];
    expect(row).toBeDefined();
    expect(row?.querySelector('img')).toBeNull();
    expect(row?.querySelector('script')).toBeNull();
    expect(row?.textContent).toContain(
      '<img src=x onerror="alert(1)">贪食蛇',
    );
    expect(row?.textContent).toContain('<script>alert(2)</script>');
    expect(page.innerHTML).not.toContain('<img');
    expect(page.innerHTML).not.toContain('<script>alert(2)');
    // Text escaping must not disable the (safe, encoded) report deep link.
    expect(row?.getAttribute('href')).toMatch(
      /^#\/report\/snake\/[A-Za-z0-9_-]+$/,
    );
  });
});

describe('renderRecordsPage unknown game fallback', () => {
  it('renders a non-clickable row and a hub link when gameId is unknown', () => {
    const unknown = entry(NOW, {
      gameId: 'unknown',
      gameTitle: '未知游戏',
      result: 'ended',
    });
    // The shared codec throws for an unknown game id; the page must not.
    expect(() => encodeReportLink(unknown.card)).toThrow(TypeError);

    const page = mount(
      renderRecordsPage({ document, history: new FakeHistory([unknown]) }),
    );
    const row = rows(page)[0];

    expect(row).toBeDefined();
    expect(row?.tagName).not.toBe('A');
    expect(row?.hasAttribute('href')).toBe(false);
    expect(row?.querySelector('a[href^="#/report/"]')).toBeNull();
    expect(row?.querySelector('a[href="#/"]')).not.toBeNull();
    expect(row?.getAttribute('aria-disabled')).toBe('true');
    expect(row?.textContent).toContain('未知游戏');
    expect(row?.textContent).toContain('无法生成战报链接');
    expect(page.querySelector('[data-testid="records-list"]')).not.toBeNull();
  });

  it('does not link the blank example, which has no report summary', () => {
    const blank = entry(NOW, {
      gameId: 'blank',
      gameTitle: '空白画布',
      result: 'ended',
      secondaryNumbers: [],
    });
    const page = mount(
      renderRecordsPage({ document, history: new FakeHistory([blank]) }),
    );
    const row = rows(page)[0];

    expect(row?.tagName).not.toBe('A');
    expect(row?.querySelector('a[href^="#/report/"]')).toBeNull();
    expect(row?.querySelector('a[href="#/"]')).not.toBeNull();
  });

  it('falls back instead of throwing when a saved card cannot be encoded', () => {
    const broken = entry(NOW, { gameTitle: '' });
    expect(() => encodeReportLink(broken.card)).toThrow(TypeError);

    let page: HTMLElement | undefined;
    expect(() => {
      page = mount(
        renderRecordsPage({ document, history: new FakeHistory([broken]) }),
      );
    }).not.toThrow();

    const row = page === undefined ? undefined : rows(page)[0];
    expect(row).toBeDefined();
    expect(row?.tagName).not.toBe('A');
    expect(row?.querySelector('a[href="#/"]')).not.toBeNull();
  });
});

describe('renderRecordsPage clear interaction', () => {
  it('clears only the report history and repaints the same page in place', () => {
    const store = new MemoryStore();
    const history = new ReportHistory(
      new StorageService(store, NAMESPACE),
      () => NOW,
    );
    history.append(card({ gameTitle: '第一局', primaryNumber: 1 }), NOW);
    history.append(
      card({ gameTitle: '第二局', primaryNumber: 2 }),
      NOW + 1_000,
    );
    // Unrelated stored state that clearing must preserve.
    store.setItem(`${NAMESPACE}:minesweeper.bestTime`, '42');
    store.setItem(`${NAMESPACE}:snake.lastPlayed`, `${NOW}`);

    const page = renderRecordsPage({ document, history });
    document.body.append(page.element);

    expect(rows(page.element)).toHaveLength(2);
    const clear = page.element.querySelector<HTMLButtonElement>(
      '[data-testid="records-clear"]',
    );
    expect(clear).not.toBeNull();
    expect(clear?.tagName).toBe('BUTTON');

    clear?.click();

    expect(rows(page.element)).toHaveLength(0);
    expect(page.element.querySelector('[data-testid="records-list"]')).toBeNull();
    expect(page.element.querySelector('[data-testid="records-clear"]')).toBeNull();
    expect(
      page.element.querySelector('[data-testid="records-empty"]'),
    ).not.toBeNull();

    // Only the report-history key disappeared; the page was not re-mounted.
    expect(store.getItem(`${NAMESPACE}:report.history`)).toBeNull();
    expect(store.getItem(`${NAMESPACE}:minesweeper.bestTime`)).toBe('42');
    expect(store.getItem(`${NAMESPACE}:snake.lastPlayed`)).toBe(`${NOW}`);
    expect(document.body.contains(page.element)).toBe(true);
    // A keyboard user lands on the empty state instead of a removed button.
    expect(document.activeElement).toBe(
      page.element.querySelector('[data-testid="records-empty"]'),
    );
  });

  it('builds its history from the injected storage and clock', () => {
    const store = new MemoryStore();
    const storage = new StorageService(store, NAMESPACE);
    new ReportHistory(storage, () => NOW).append(
      card({ gameId: 'tetris', gameTitle: '从存储读取' }),
      NOW,
    );

    const page = mount(
      renderRecordsPage({ document, storage, now: () => NOW }),
    );

    const row = rows(page)[0];
    expect(row).toBeDefined();
    expect(row?.textContent).toContain('从存储读取');
    expect(row?.getAttribute('href')).toMatch(/^#\/report\/tetris\//);
  });
});

describe('records page lazy styles', () => {
  it('imports its own stylesheet with list, empty, action and narrow rules', () => {
    const source = repositoryFile('src/app/records-page.ts');
    const css = repositoryFile('src/app/records-page.css');

    expect(source).toContain("import './records-page.css'");
    expect(css).toContain('.records-page__list');
    expect(css).toContain('.records-page__empty');
    expect(css).toContain('.records-page__actions');
    expect(css).toMatch(/@media \(max-width: 560px\)/);
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(css).toContain('overflow-wrap: anywhere');
  });
});
