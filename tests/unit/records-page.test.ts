// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RECORDS_PAGE_TITLE,
  renderRecordsPage,
  type RecordsHistory,
  type RecordsSaveImporter,
  type RenderedRecordsPage,
} from '../../src/app/records-page';
import { downloadSaveFile } from '../../src/app/save-export';
import { saveExportFailureMessage } from '../../src/app/save-export-messages';
import type {
  SaveImportFile,
  SaveImportResult,
} from '../../src/app/save-import';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import { BEST_SCORE_GAME_IDS } from '../../src/share/best-scores';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
} from '../../src/share/difficulty';
import type { ReportCard } from '../../src/share/report-card';
import {
  ReportHistory,
  type ReportHistoryEntry,
} from '../../src/share/report-history';
import { encodeReportLink, reportHref } from '../../src/share/report-link';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_MAX_BYTES,
  SAVE_FILE_MAX_KEYS,
  SAVE_FILE_VERSION,
  type SaveFileStorage,
} from '../../src/share/save-file';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');
const NAMESPACE = 'test:v1';
const PLAYGROUND = 'playground:v1:';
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

/** Raw `SaveFileStorage` seam that also records every mutation. */
class SaveStore implements SaveFileStorage {
  readonly values = new Map<string, string>();
  readonly writes: string[] = [];

  get length(): number {
    return this.values.size;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writes.push(`set:${key}`);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.writes.push(`remove:${key}`);
    this.values.delete(key);
  }

  snapshot(): ReadonlyArray<readonly [string, string]> {
    return [...this.values.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => [key, value] as const);
  }
}

/**
 * Storage that serves `successfulReads` reads and then throws.
 *
 * The page probes storage once before enabling the button, so a wrapper with
 * `successfulReads: 1` passes the probe and fails only during the export. A
 * wrapper with `successfulReads: 0` fails the very first read, which is the
 * export-stage failure a direct `downloadSaveFile` call reports.
 */
function failingStorage(
  store: SaveStore,
  successfulReads: number,
): SaveFileStorage {
  let reads = 0;
  return {
    get length(): number {
      return store.length;
    },
    key(index: number): string | null {
      return store.key(index);
    },
    getItem(key: string): string | null {
      if (reads >= successfulReads) {
        throw new Error('storage read failed during export');
      }
      reads += 1;
      return store.getItem(key);
    },
    setItem(key: string, value: string): void {
      store.setItem(key, value);
    },
    removeItem(key: string): void {
      store.removeItem(key);
    },
  };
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

function bestValue(
  page: HTMLElement,
  gameId: string,
  difficulty: string,
): string {
  return (
    page.querySelector(`[data-testid="records-best-${gameId}-${difficulty}"]`)
      ?.textContent ?? ''
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
    expect(home?.className).toBe('button button--primary');
    expect(home?.getAttribute('href')).toBe('#/');
    expect(home?.textContent).toBe('返回大厅');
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
    const home = page.querySelector('[data-testid="records-home"]');
    expect(home?.tagName).toBe('A');
    expect(home?.className).toBe('button button--ghost');
    expect(home?.getAttribute('href')).toBe('#/');
    expect(home?.textContent).toBe('返回大厅');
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
    expect(clear?.className).toBe('button button--ghost');
    expect(clear?.getAttribute('type')).toBe('button');
    expect(clear?.textContent).toBe('清空战绩');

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

describe('renderRecordsPage achievements entry', () => {
  function achievementsEntries(page: HTMLElement): HTMLAnchorElement[] {
    return [
      ...page.querySelectorAll<HTMLAnchorElement>(
        '[data-testid="enter-achievements"]',
      ),
    ];
  }

  it('renders exactly one entry in both the empty and the list action areas', () => {
    const saveStorage = new SaveStore();
    const empty = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage,
      }),
    );
    expect(achievementsEntries(empty)).toHaveLength(1);
    const emptyActions = empty.querySelector('.records-page__actions');
    expect(emptyActions?.contains(achievementsEntries(empty)[0] ?? null)).toBe(
      true,
    );
    // Same action area as export, import and the hub link.
    expect(
      emptyActions?.querySelector('[data-testid="save-export"]'),
    ).not.toBeNull();
    expect(
      emptyActions?.querySelector('[data-testid="save-import"]'),
    ).not.toBeNull();
    expect(
      emptyActions?.querySelector('[data-testid="records-home"]'),
    ).not.toBeNull();

    document.body.innerHTML = '';

    const list = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage,
      }),
    );
    expect(achievementsEntries(list)).toHaveLength(1);
    const listActions = list.querySelector('.records-page__actions');
    expect(listActions?.contains(achievementsEntries(list)[0] ?? null)).toBe(
      true,
    );
    expect(
      listActions?.querySelector('[data-testid="save-export"]'),
    ).not.toBeNull();
    expect(
      listActions?.querySelector('[data-testid="save-import"]'),
    ).not.toBeNull();
    expect(
      listActions?.querySelector('[data-testid="records-clear"]'),
    ).not.toBeNull();
    expect(
      listActions?.querySelector('[data-testid="records-home"]'),
    ).not.toBeNull();
  });

  it('links to the canonical achievements route in both states', () => {
    const empty = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: new SaveStore(),
      }),
    );
    const emptyEntry = achievementsEntries(empty)[0];
    expect(emptyEntry?.getAttribute('href')).toBe('#/achievements');

    document.body.innerHTML = '';

    const list = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: new SaveStore(),
      }),
    );
    const listEntry = achievementsEntries(list)[0];
    expect(listEntry?.getAttribute('href')).toBe('#/achievements');
  });

  it('names the entry exactly 成就墙 in both states', () => {
    const empty = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: new SaveStore(),
      }),
    );
    const emptyEntry = achievementsEntries(empty)[0];
    expect(emptyEntry?.tagName).toBe('A');
    expect(emptyEntry?.className).toBe('button button--ghost');
    expect(emptyEntry?.getAttribute('data-testid')).toBe('enter-achievements');
    expect(emptyEntry?.getAttribute('type')).toBeNull();
    expect(emptyEntry?.classList.contains('button')).toBe(true);
    expect(emptyEntry?.classList.contains('button--ghost')).toBe(true);
    // The accessible name is the text content, not a separate label.
    expect(emptyEntry?.textContent).toBe('成就墙');
    expect(emptyEntry?.getAttribute('aria-label')).toBeNull();

    document.body.innerHTML = '';

    const list = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: new SaveStore(),
      }),
    );
    const listEntry = achievementsEntries(list)[0];
    expect(listEntry?.tagName).toBe('A');
    expect(listEntry?.className).toBe('button button--ghost');
    expect(listEntry?.getAttribute('data-testid')).toBe('enter-achievements');
    expect(listEntry?.getAttribute('type')).toBeNull();
    expect(listEntry?.classList.contains('button')).toBe(true);
    expect(listEntry?.classList.contains('button--ghost')).toBe(true);
    expect(listEntry?.textContent).toBe('成就墙');
    expect(listEntry?.getAttribute('aria-label')).toBeNull();
  });

  it('keeps clear limited to the report history while the entry is present', () => {
    const store = new MemoryStore();
    const history = new ReportHistory(
      new StorageService(store, NAMESPACE),
      () => NOW,
    );
    history.append(card({ gameTitle: '第一局', primaryNumber: 1 }), NOW);
    // Unrelated stored state that clearing must preserve.
    store.setItem(`${NAMESPACE}:minesweeper.bestTime`, '42');
    store.setItem(`${NAMESPACE}:snake.lastPlayed`, `${NOW}`);

    const page = mount(
      renderRecordsPage({
        document,
        history,
        saveStorage: new SaveStore(),
      }),
    );
    expect(achievementsEntries(page)).toHaveLength(1);
    expect(rows(page)).toHaveLength(1);

    page
      .querySelector<HTMLButtonElement>('[data-testid="records-clear"]')
      ?.click();

    expect(rows(page)).toHaveLength(0);
    expect(store.getItem(`${NAMESPACE}:report.history`)).toBeNull();
    expect(store.getItem(`${NAMESPACE}:minesweeper.bestTime`)).toBe('42');
    expect(store.getItem(`${NAMESPACE}:snake.lastPlayed`)).toBe(`${NOW}`);
    // The repainted empty state still offers the exact same entry.
    const emptied = achievementsEntries(page);
    expect(emptied).toHaveLength(1);
    expect(emptied[0]?.getAttribute('href')).toBe('#/achievements');
    expect(emptied[0]?.textContent).toBe('成就墙');
    expect(document.body.contains(page)).toBe(true);
  });

  it('keeps export and the import confirmation layer intact when the entry is present', async () => {
    const store = new SaveStore();
    store.setItem('playground:v1:snake.highscore', '42');
    const history = new ReportHistory(new StorageService(store), () => NOW);
    history.append(card(), NOW);
    store.writes.length = 0;
    const exportSave = vi.fn(() => ({
      ok: true as const,
      filename: 'playground-save.json',
      keyCount: 2,
      exportedAt: NOW,
    }));

    const page = mount(
      renderRecordsPage({
        document,
        history,
        saveStorage: store,
        exportSave,
      }),
    );
    expect(achievementsEntries(page)).toHaveLength(1);

    // Export still runs through the injected seam and announces its outcome.
    page.querySelector<HTMLButtonElement>('[data-testid="save-export"]')?.click();
    expect(exportSave).toHaveBeenCalledTimes(1);
    expect(
      page.querySelector('[data-testid="save-export-status"]')?.textContent,
    ).toBe('已导出 2 个键');

    // The import picker still opens the confirmation layer; cancelling it
    // leaves every stored key untouched.
    const text = JSON.stringify({
      format: SAVE_FILE_FORMAT,
      version: SAVE_FILE_VERSION,
      app: SAVE_FILE_APP,
      exportedAt: NOW,
      keys: { 'playground:v1:snake.highscore': '7' },
    });
    const input = page.querySelector<HTMLInputElement>(
      '[data-testid="save-import-input"]',
    );
    if (input === null) {
      throw new Error('missing save-import-input');
    }
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [
        {
          size: new TextEncoder().encode(text).length,
          text: () => Promise.resolve(text),
        },
      ],
    });
    input?.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="save-import-overlay"]'),
      ).not.toBeNull();
    });
    document
      .querySelector<HTMLButtonElement>('[data-testid="save-import-cancel"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已取消导入，本机数据未改变。');
    });

    expect(store.writes).toEqual([]);
    expect(store.getItem('playground:v1:snake.highscore')).toBe('42');
    expect(achievementsEntries(page)).toHaveLength(1);
  });
});

describe('renderRecordsPage save export', () => {
  it('renders an enabled export button in the empty state and in the list state', () => {
    const store = new SaveStore();
    const empty = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    const emptyButton = empty.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(emptyButton).not.toBeNull();
    expect(emptyButton?.tagName).toBe('BUTTON');
    expect(emptyButton?.className).toBe(
      'button button--ghost records-page__export',
    );
    expect(emptyButton?.getAttribute('type')).toBe('button');
    expect(emptyButton?.textContent).toBe('导出存档');
    expect(emptyButton?.disabled).toBe(false);
    expect(emptyButton?.getAttribute('aria-describedby')).toBeNull();
    expect(empty.querySelector('[data-testid="records-home"]')).not.toBeNull();

    document.body.innerHTML = '';

    const list = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: store,
      }),
    );
    const listButton = list.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(listButton).not.toBeNull();
    expect(listButton?.className).toBe(
      'button button--ghost records-page__export',
    );
    expect(listButton?.getAttribute('type')).toBe('button');
    expect(listButton?.disabled).toBe(false);
    // Same action area as clear and home.
    const actions = list.querySelector('.records-page__actions');
    expect(actions?.contains(listButton ?? null)).toBe(true);
    expect(actions?.querySelector('[data-testid="records-clear"]')).not.toBeNull();
    expect(actions?.querySelector('[data-testid="records-home"]')).not.toBeNull();
  });

  it('disables export and explains why when storage is unavailable', () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: null,
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(button?.className).toBe(
      'button button--ghost records-page__export',
    );
    expect(button?.getAttribute('type')).toBe('button');
    expect(button?.disabled).toBe(true);
    expect(button?.getAttribute('aria-describedby')).toBe('records-export-reason');

    const reason = page.querySelector<HTMLElement>('#records-export-reason');
    expect(reason?.textContent).toBe('浏览器本地存储不可用，无法导出存档。');
    expect(page.querySelector('[data-testid="save-export-reason"]')).toBe(reason);
  });

  it('disables export and explains why when reading storage throws', () => {
    const throwing: SaveFileStorage = {
      get length(): number {
        throw new Error('storage is blocked');
      },
      key(): string | null {
        throw new Error('storage is blocked');
      },
      getItem(): string | null {
        throw new Error('storage is blocked');
      },
      setItem(): void {
        throw new Error('storage is blocked');
      },
      removeItem(): void {
        throw new Error('storage is blocked');
      },
    };

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: throwing,
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(button?.disabled).toBe(true);

    const reason = page.querySelector<HTMLElement>('#records-export-reason');
    expect(reason?.textContent).toBe('无法读取浏览器本地存储，无法导出存档。');
  });

  it('exports through the injected seams, announces the key count and writes nothing', () => {
    const store = new SaveStore();
    const history = new ReportHistory(new StorageService(store), () => NOW);
    history.append(card({ gameTitle: '第一局', primaryNumber: 1 }), NOW);
    history.append(
      card({ gameTitle: '第二局', primaryNumber: 2 }),
      NOW + 1_000,
    );
    // Two `playground:v1:` keys (history + an unrelated game key) are exported;
    // the non-namespaced key stays out of the file.
    store.setItem('playground:v1:minesweeper.bestTime', '42');
    store.setItem('settings:theme', 'dark');
    const before = store.snapshot();
    const hashBefore = window.location.hash;
    store.writes.length = 0;

    const createObjectURL = vi.fn<(blob: Blob) => string>(
      () => 'blob:records-export',
    );
    const revokeObjectURL = vi.fn<(url: string) => void>();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const page = mount(
      renderRecordsPage({
        document,
        history,
        saveStorage: store,
        exportDocument: document,
        createObjectURL,
        revokeObjectURL,
      }),
    );
    expect(rows(page)).toHaveLength(2);
    // Rendering only probes storage: it must not add, rewrite or remove keys.
    expect(store.writes).toEqual([]);
    expect(store.snapshot()).toEqual(before);

    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(button?.disabled).toBe(false);
    expect(() => button?.click()).not.toThrow();

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.type).toBe('application/json');
    expect(
      page.querySelector('[role="status"][data-testid="save-export-status"]')
        ?.textContent,
    ).toBe('已导出 2 个键');
    expect(
      page.querySelector('[data-testid="save-export-alert"]')?.textContent,
    ).toBe('');

    // The export is read-only and leaves the list, route and clear action alone.
    expect(store.writes).toEqual([]);
    expect(store.snapshot()).toEqual(before);
    expect(rows(page)).toHaveLength(2);
    expect(page.querySelector('[data-testid="records-list"]')).not.toBeNull();
    expect(page.querySelector('[data-testid="records-clear"]')).not.toBeNull();
    expect(window.location.hash).toBe(hashBefore);
  });

  it('maps an injected failure code to Chinese and never paints its reason', () => {
    const rawReason = 'Browser storage is unavailable.';
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: new SaveStore(),
        exportSave: () => ({
          ok: false,
          code: 'storage-unavailable',
          reason: rawReason,
        }),
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(button?.disabled).toBe(false);
    expect(() => button?.click()).not.toThrow();

    const alert = page.querySelector<HTMLElement>(
      '[role="alert"][data-testid="save-export-alert"]',
    );
    expect(alert?.textContent).toBe(
      saveExportFailureMessage('storage-unavailable'),
    );
    expect(alert?.textContent).toBe('浏览器本地存储不可用，无法导出存档。');
    // The failure object's reason is developer-facing and must stay unpainted.
    expect(alert?.textContent).not.toContain(rawReason);
    expect(
      page.querySelector('[data-testid="save-export-status"]')?.textContent,
    ).toBe('');
    expect(rows(page)).toHaveLength(1);
  });

  it('maps a real too-many-keys export failure to Chinese copy', () => {
    // One key over the save contract's ceiling trips the real
    // downloadSaveFile (the page's default exporter), so the alert gets the
    // mapped Chinese copy and the click never throws.
    const store = new SaveStore();
    for (let index = 0; index < SAVE_FILE_MAX_KEYS + 1; index += 1) {
      store.setItem(`playground:v1:fixture-${index}`, '0');
    }
    const expected = downloadSaveFile(store);
    expect(expected.ok).toBe(false);
    if (expected.ok) {
      throw new Error('expected a real export failure');
    }
    expect(expected.code).toBe('too-many-keys');
    expect(expected.reason).toContain(String(SAVE_FILE_MAX_KEYS));

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(button?.disabled).toBe(false);
    expect(() => button?.click()).not.toThrow();
    const alert = page.querySelector<HTMLElement>(
      '[data-testid="save-export-alert"]',
    );
    expect(alert?.textContent).toBe(
      saveExportFailureMessage('too-many-keys'),
    );
    expect(alert?.textContent).toBe(
      `保存的键超过 ${SAVE_FILE_MAX_KEYS} 个，无法导出存档。`,
    );
    expect(alert?.textContent).not.toContain(expected.reason);
    expect(alert?.textContent).not.toContain('more than');
  });

  it('maps a real too-large export failure to Chinese copy', () => {
    // One value larger than the whole-file byte ceiling makes the serialized
    // save exceed SAVE_FILE_MAX_BYTES, which the real exporter rejects.
    const store = new SaveStore();
    store.setItem('playground:v1:huge', 'x'.repeat(SAVE_FILE_MAX_BYTES));
    const expected = downloadSaveFile(store);
    expect(expected.ok).toBe(false);
    if (expected.ok) {
      throw new Error('expected a real export failure');
    }
    expect(expected.code).toBe('too-large');
    expect(expected.reason).toContain(String(SAVE_FILE_MAX_BYTES));

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(button?.disabled).toBe(false);
    expect(() => button?.click()).not.toThrow();
    const alert = page.querySelector<HTMLElement>(
      '[data-testid="save-export-alert"]',
    );
    expect(alert?.textContent).toBe(saveExportFailureMessage('too-large'));
    expect(alert?.textContent).toBe(
      `存档文件超过 ${SAVE_FILE_MAX_BYTES} 字节，无法导出。`,
    );
    expect(alert?.textContent).not.toContain(expected.reason);
    expect(alert?.textContent).not.toContain('The save file');
  });

  it('maps a storage-unavailable failure that starts during the export', () => {
    // The page's probe reads one value successfully, so the button is enabled;
    // the export's own read then throws and must become the mapped Chinese copy.
    const store = new SaveStore();
    store.setItem('playground:v1:slot-a', '1');
    store.setItem('playground:v1:slot-b', '2');
    store.writes.length = 0;
    const expected = downloadSaveFile(failingStorage(store, 0));
    expect(expected.ok).toBe(false);
    if (expected.ok) {
      throw new Error('expected a real export failure');
    }
    expect(expected.code).toBe('storage-unavailable');

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: failingStorage(store, 1),
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(button?.disabled).toBe(false);
    expect(() => button?.click()).not.toThrow();
    const alert = page.querySelector<HTMLElement>(
      '[data-testid="save-export-alert"]',
    );
    expect(alert?.textContent).toBe(
      saveExportFailureMessage('storage-unavailable'),
    );
    expect(alert?.textContent).not.toContain(expected.reason);
    expect(store.writes).toEqual([]);
  });

  it('clears the old alert when a later export succeeds', () => {
    let attempts = 0;
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: new SaveStore(),
        exportSave: () => {
          attempts += 1;
          return attempts === 1
            ? {
                ok: false,
                code: 'storage-unavailable',
                reason: '第一次导出失败。',
              }
            : {
                ok: true,
                filename: 'playground-save.json',
                keyCount: 2,
                exportedAt: NOW,
              };
        },
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    const status = page.querySelector<HTMLElement>(
      '[data-testid="save-export-status"]',
    );
    const alert = page.querySelector<HTMLElement>(
      '[data-testid="save-export-alert"]',
    );

    expect(() => button?.click()).not.toThrow();
    expect(alert?.textContent).toBe(
      saveExportFailureMessage('storage-unavailable'),
    );
    expect(alert?.textContent).not.toBe('第一次导出失败。');
    expect(status?.textContent).toBe('');

    expect(() => button?.click()).not.toThrow();
    expect(status?.textContent).toBe('已导出 2 个键');
    expect(alert?.textContent).toBe('');
  });

  it('contains a throwing export seam and still shows the alert', () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: new SaveStore(),
        exportSave: () => {
          throw new Error('unexpected export failure');
        },
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-export"]',
    );
    expect(() => button?.click()).not.toThrow();

    const alert = page.querySelector<HTMLElement>(
      '[data-testid="save-export-alert"]',
    );
    expect(alert?.textContent).toBe('导出存档时发生意外错误，请重试。');
  });
});

describe('renderRecordsPage save import', () => {
  /** One real save document, using the #902/#937 contract field names. */
  function saveText(keys: Readonly<Record<string, unknown>>): string {
    return JSON.stringify({
      format: SAVE_FILE_FORMAT,
      version: SAVE_FILE_VERSION,
      app: SAVE_FILE_APP,
      exportedAt: NOW,
      keys,
    });
  }

  /** A `File`-shaped seam for jsdom; `size` matches the UTF-8 byte length. */
  function testFile(text: string): SaveImportFile {
    return {
      size: new TextEncoder().encode(text).length,
      text: () => Promise.resolve(text),
    };
  }

  /** Deliver one file through the hidden input and its `change` event. */
  function selectFile(input: HTMLInputElement, file: SaveImportFile): void {
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [file],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function importInput(page: HTMLElement): HTMLInputElement {
    const input = page.querySelector<HTMLInputElement>(
      '[data-testid="save-import-input"]',
    );
    if (input === null) {
      throw new Error('missing save-import-input');
    }
    return input;
  }

  function overlay(): HTMLElement | null {
    return document.querySelector<HTMLElement>(
      '[data-testid="save-import-overlay"]',
    );
  }

  async function waitForOverlay(): Promise<HTMLElement> {
    await vi.waitFor(() => {
      expect(overlay()).not.toBeNull();
    });
    const element = overlay();
    if (element === null) {
      throw new Error('the confirmation layer never appeared');
    }
    return element;
  }

  async function waitForImportAlert(text: string): Promise<string> {
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="save-import-alert"]')?.textContent,
      ).toBe(text);
    });
    return text;
  }

  it('renders the import button and hidden file input in both states', () => {
    const store = new SaveStore();
    const empty = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    const emptyButton = empty.querySelector<HTMLButtonElement>(
      '[data-testid="save-import"]',
    );
    const emptyInput = importInput(empty);
    expect(emptyButton).not.toBeNull();
    expect(emptyButton?.tagName).toBe('BUTTON');
    expect(emptyButton?.className).toBe(
      'button button--ghost records-page__import',
    );
    expect(emptyButton?.getAttribute('type')).toBe('button');
    expect(emptyButton?.textContent).toBe('导入存档');
    expect(emptyButton?.disabled).toBe(false);
    expect(emptyButton?.getAttribute('aria-describedby')).toBeNull();
    expect(emptyInput.className).toBe('records-page__import-input');
    expect(emptyInput.type).toBe('file');
    expect(emptyInput.getAttribute('accept')).toBe('.json,application/json');
    expect(emptyInput.getAttribute('data-testid')).toBe('save-import-input');
    expect(emptyInput.hasAttribute('hidden')).toBe(true);
    const emptyActions = empty.querySelector('.records-page__actions');
    expect(emptyActions?.contains(emptyButton ?? null)).toBe(true);
    expect(emptyActions?.contains(emptyInput)).toBe(true);
    expect(emptyActions?.querySelector('[data-testid="save-export"]')).not.toBeNull();

    document.body.innerHTML = '';
    const list = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: store,
      }),
    );
    const listButton = list.querySelector<HTMLButtonElement>(
      '[data-testid="save-import"]',
    );
    const listInput = importInput(list);
    expect(listButton).not.toBeNull();
    expect(listButton?.tagName).toBe('BUTTON');
    expect(listButton?.className).toBe(
      'button button--ghost records-page__import',
    );
    expect(listButton?.getAttribute('type')).toBe('button');
    expect(listButton?.textContent).toBe('导入存档');
    expect(listButton?.disabled).toBe(false);
    expect(listInput.className).toBe('records-page__import-input');
    expect(listInput.getAttribute('accept')).toBe('.json,application/json');
    expect(listInput.hasAttribute('hidden')).toBe(true);
    // Same action area as export, clear and home.
    const listActions = list.querySelector('.records-page__actions');
    expect(listActions?.contains(listButton ?? null)).toBe(true);
    expect(listActions?.contains(listInput)).toBe(true);
    expect(listActions?.querySelector('[data-testid="save-export"]')).not.toBeNull();
    expect(listActions?.querySelector('[data-testid="records-clear"]')).not.toBeNull();
    expect(listActions?.querySelector('[data-testid="records-home"]')).not.toBeNull();
  });

  it('opens the file picker from the import button click', () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: new SaveStore(),
      }),
    );
    const input = importInput(page);
    const click = vi.spyOn(input, 'click');
    page
      .querySelector<HTMLButtonElement>('[data-testid="save-import"]')
      ?.click();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('does not open the picker when storage disables the import button', () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: null,
      }),
    );
    const input = importInput(page);
    const click = vi.spyOn(input, 'click');
    page
      .querySelector<HTMLButtonElement>('[data-testid="save-import"]')
      ?.click();
    expect(click).not.toHaveBeenCalled();
  });

  it('disables import and explains why when storage is unavailable', () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: null,
      }),
    );
    const button = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-import"]',
    );
    expect(button?.className).toBe(
      'button button--ghost records-page__import',
    );
    expect(button?.getAttribute('type')).toBe('button');
    expect(button?.disabled).toBe(true);
    expect(button?.getAttribute('aria-describedby')).toBe(
      'records-import-reason',
    );
    const reason = page.querySelector<HTMLElement>('#records-import-reason');
    expect(reason?.textContent).toBe('浏览器本地存储不可用，无法导入存档。');
    expect(page.querySelector('[data-testid="save-import-reason"]')).toBe(reason);
    // The export button keeps its own probe reason; import did not overwrite it.
    expect(
      page.querySelector<HTMLElement>('#records-export-reason')?.textContent,
    ).toBe('浏览器本地存储不可用，无法导出存档。');
  });

  it('disables import and explains an unreadable storage', () => {
    const throwing: SaveFileStorage = {
      get length(): number {
        throw new Error('storage is blocked');
      },
      key(): string | null {
        throw new Error('storage is blocked');
      },
      getItem(): string | null {
        throw new Error('storage is blocked');
      },
      setItem(): void {
        throw new Error('storage is blocked');
      },
      removeItem(): void {
        throw new Error('storage is blocked');
      },
    };

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: throwing,
      }),
    );
    expect(
      page.querySelector<HTMLButtonElement>('[data-testid="save-import"]')
        ?.disabled,
    ).toBe(true);
    expect(
      page.querySelector<HTMLElement>('#records-import-reason')?.textContent,
    ).toBe('无法读取浏览器本地存储，无法导入存档。');
  });

  it('passes the file, probed storage, document, clock and signal to the import seam', async () => {
    const store = new SaveStore();
    const importNow = () => 4_242;
    const controller = new AbortController();
    const importSave = vi.fn<RecordsSaveImporter>(async () => ({
      ok: true,
      keyCount: 2,
      removed: 0,
      importedAt: 4_242,
    }));
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
        importSave,
        importNow,
        signal: controller.signal,
      }),
    );
    const file = testFile('{"format":"playground-arcade-save"}');
    selectFile(importInput(page), file);

    await vi.waitFor(() => {
      expect(importSave).toHaveBeenCalledTimes(1);
    });
    const call = importSave.mock.calls[0];
    expect(call?.[0]).toBe(file);
    expect(call?.[1].storage).toBe(store);
    expect(call?.[1].document).toBe(document);
    expect(call?.[1].now).toBe(importNow);
    expect(call?.[1].signal).toBe(controller.signal);
    // The injected seam replaces the browser half, so no layer is created.
    expect(overlay()).toBeNull();
    expect(
      page.querySelector('[data-testid="save-import-status"]')?.textContent,
    ).toBe('已导入 2 个键');
  });

  it('replaces the whole save and shows the imported records after confirm', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.highscore`, '1');
    store.setItem('settings:theme', 'dark');
    const history = new ReportHistory(new StorageService(store), () => NOW);
    const page = mount(
      renderRecordsPage({ document, history, saveStorage: store }),
    );
    expect(rows(page)).toHaveLength(0);
    const before = store.snapshot();

    const importedHistory = JSON.stringify({
      version: 1,
      entries: [entry(NOW + 1_000, { gameTitle: '导入的战绩' })],
    });
    const importedDaily = JSON.stringify({ version: 1, entries: [] });
    const text = saveText({
      [`${PLAYGROUND}report.history`]: importedHistory,
      [`${PLAYGROUND}daily.history`]: importedDaily,
      [`${PLAYGROUND}snake.highscore`]: '42',
    });
    const input = importInput(page);
    const valueSetter = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');
    selectFile(input, testFile(text));
    const layer = await waitForOverlay();

    const dialog = layer.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain(
      '将用存档里的 3 个键整份覆盖本机数据。',
    );
    expect(document.activeElement).toBe(
      layer.querySelector('[data-testid="save-import-cancel"]'),
    );

    layer
      .querySelector<HTMLButtonElement>('[data-testid="save-import-confirm"]')
      ?.click();
    await vi.waitFor(() => {
      expect(overlay()).toBeNull();
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已导入 3 个键');
    });

    // The imported report history rendered through the same history seam.
    const visible = rows(page);
    expect(visible).toHaveLength(1);
    expect(visible[0]?.textContent).toContain('导入的战绩');
    expect(visible[0]?.getAttribute('href')).toMatch(
      /^#\/report\/snake\/[A-Za-z0-9_-]+$/,
    );

    // A whole replacement: the old high score was removed and only the three
    // imported `playground:v1:` keys remain; a non-namespaced key is untouched.
    expect(store.getItem(`${PLAYGROUND}snake.highscore`)).toBe('42');
    expect(store.getItem(`${PLAYGROUND}daily.history`)).toBe(importedDaily);
    expect(store.getItem(`${PLAYGROUND}report.history`)).toBe(importedHistory);
    expect(store.getItem('settings:theme')).toBe('dark');
    const prefixed = [...store.values.keys()]
      .filter((key) => key.startsWith(PLAYGROUND))
      .sort();
    expect(prefixed).toEqual(
      [
        `${PLAYGROUND}daily.history`,
        `${PLAYGROUND}report.history`,
        `${PLAYGROUND}snake.highscore`,
      ].sort(),
    );
    expect(store.values.size).toBe(4);
    expect(before).not.toEqual(store.snapshot());
    // The input is reset so the same file can be selected again.
    expect(input.value).toBe('');
    expect(valueSetter).toHaveBeenCalledWith('');
  });

  it('refreshes the best-scores section after a confirmed import repaint', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.best.easy`, '3');
    const storage = new StorageService(store, PLAYGROUND.slice(0, -1));
    const history = new ReportHistory(storage, () => NOW);
    const page = mount(
      renderRecordsPage({ document, history, storage, saveStorage: store }),
    );
    expect(bestValue(page, 'snake', 'easy')).toBe('3');
    expect(bestValue(page, 'tetris', 'normal')).toBe('0');

    const imported = saveText({
      [`${PLAYGROUND}snake.best.easy`]: '15',
      [`${PLAYGROUND}snake.best.normal`]: '8',
      [`${PLAYGROUND}snake.highscore`]: '20',
      [`${PLAYGROUND}2048.best`]: '44',
      [`${PLAYGROUND}breakout.best.hard`]: '99',
    });
    selectFile(importInput(page), testFile(imported));
    const layer = await waitForOverlay();
    layer
      .querySelector<HTMLButtonElement>('[data-testid="save-import-confirm"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已导入 5 个键');
    });

    expect(bestValue(page, 'snake', 'easy')).toBe('15');
    // Normal takes the larger of the imported new key and legacy key.
    expect(bestValue(page, 'snake', 'normal')).toBe('20');
    expect(bestValue(page, 'snake', 'hard')).toBe('0');
    // 2048 normal falls back to the imported legacy key.
    expect(bestValue(page, '2048', 'normal')).toBe('44');
    expect(bestValue(page, 'breakout', 'hard')).toBe('99');
    expect(bestValue(page, 'tetris', 'normal')).toBe('0');
    expect(page.querySelector('[data-testid="records-best"]')).not.toBeNull();
  });

  it('keeps the success live region mounted and focuses the repainted import button', async () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: new SaveStore(),
      }),
    );
    const status = page.querySelector<HTMLElement>(
      '[data-testid="save-import-status"]',
    );
    if (status === null) {
      throw new Error('missing save-import-status');
    }
    const previousButton = page.querySelector<HTMLElement>(
      '[data-testid="save-import"]',
    );
    expect(status.isConnected).toBe(true);
    // The success announcement must be written into a region outside the
    // container the confirmed import repaints.
    expect(
      page.querySelector('[data-testid="records-content"]')?.contains(status),
    ).toBe(false);

    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => {
      mutations.push(...records);
    });
    observer.observe(page, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );
    const layer = await waitForOverlay();
    layer
      .querySelector<HTMLButtonElement>('[data-testid="save-import-confirm"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已导入 1 个键');
    });
    observer.disconnect();

    const latestStatus = page.querySelector<HTMLElement>(
      '[data-testid="save-import-status"]',
    );
    expect(latestStatus).toBe(status);
    expect(latestStatus?.isConnected).toBe(true);
    // The repaint never replaced the mounted live region.
    expect(
      mutations.some((record) => [...record.removedNodes].includes(status)),
    ).toBe(false);
    // The text arrived as a mutation of the already-mounted region, not as part
    // of a freshly re-created region.
    expect(
      mutations.some(
        (record) =>
          record.type === 'childList' &&
          record.target === status &&
          [...record.addedNodes].some(
            (node) => node.textContent === '已导入 1 个键',
          ),
      ),
    ).toBe(true);

    const importButton = page.querySelector<HTMLButtonElement>(
      '[data-testid="save-import"]',
    );
    expect(importButton).not.toBeNull();
    // Focus belongs to the button created by the success repaint, not the one
    // that opened the picker.
    expect(importButton).not.toBe(previousButton);
    expect(document.activeElement).toBe(importButton);
    expect(document.activeElement).not.toBe(document.body);

    // A later history repaint keeps the same live region and clears its stale
    // success text.
    page
      .querySelector<HTMLButtonElement>('[data-testid="records-clear"]')
      ?.click();
    expect(page.querySelector('[data-testid="save-import-status"]')).toBe(
      status,
    );
    expect(status.textContent).toBe('');
  });

  it('cancels the open confirmation when the signal aborts', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.highscore`, '9');
    const before = store.snapshot();
    store.writes.length = 0;
    const controller = new AbortController();
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
        signal: controller.signal,
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );
    await waitForOverlay();

    controller.abort();
    await vi.waitFor(() => {
      expect(overlay()).toBeNull();
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已取消导入，本机数据未改变。');
    });
    expect(store.snapshot()).toEqual(before);
    expect(store.writes).toEqual([]);
    expect(
      page.querySelector('[data-testid="save-import-alert"]')?.textContent,
    ).toBe('');
  });

  it('opens exactly one fresh confirmation after a successful import repaint', async () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: new SaveStore(),
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );
    const first = await waitForOverlay();
    first
      .querySelector<HTMLButtonElement>('[data-testid="save-import-confirm"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已导入 1 个键');
    });

    // The repaint replaced the input and button; the page-scoped guard must be
    // released and the fresh input rebound, so a new selection opens exactly
    // one layer.
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '7' })),
    );
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    });
    await Promise.resolve();
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await vi.waitFor(() => {
      expect(overlay()).toBeNull();
    });
  });

  it('keeps one confirmation layer when a repaint happens while pending', async () => {
    const store = new SaveStore();
    const history = new FakeHistory([entry(NOW, { gameTitle: '原有战绩' })]);
    const page = mount(
      renderRecordsPage({ document, history, saveStorage: store }),
    );
    expect(rows(page)).toHaveLength(1);

    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '7' })),
    );
    const layer = await waitForOverlay();
    expect(layer.textContent).toContain(
      '将用存档里的 1 个键整份覆盖本机数据。',
    );

    // Repaint the body behind the open confirmation: the in-flight guard is
    // page-scoped, so it must survive the rebind instead of opening a second
    // confirmation layer over the first.
    page
      .querySelector<HTMLButtonElement>('[data-testid="records-clear"]')
      ?.click();
    expect(rows(page)).toHaveLength(0);

    selectFile(
      importInput(page),
      testFile(
        saveText({
          [`${PLAYGROUND}snake.highscore`]: '7',
          [`${PLAYGROUND}daily.history`]: JSON.stringify({
            version: 1,
            entries: [],
          }),
        }),
      ),
    );
    await Promise.resolve();

    const dialogs = document.querySelectorAll('[role="alertdialog"]');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]?.textContent).toContain(
      '将用存档里的 1 个键整份覆盖本机数据。',
    );

    // Settle the still-open first flow so its document listener is removed.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await vi.waitFor(() => {
      expect(overlay()).toBeNull();
    });
  });

  it('defaults the confirmation focus to cancel', async () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: new SaveStore(),
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '7' })),
    );
    const layer = await waitForOverlay();

    const cancel = layer.querySelector('[data-testid="save-import-cancel"]');
    const confirm = layer.querySelector('[data-testid="save-import-confirm"]');
    expect(cancel?.tagName).toBe('BUTTON');
    expect(confirm?.tagName).toBe('BUTTON');
    expect(cancel?.textContent).toBe('取消');
    expect(confirm?.textContent).toBe('确认导入');
    expect(document.activeElement).toBe(cancel);
  });

  it('leaves storage byte-identical when the confirmation is cancelled', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.highscore`, '9');
    store.setItem('settings:theme', 'dark');
    const history = new ReportHistory(new StorageService(store), () => NOW);
    history.append(card({ gameTitle: '原有战绩' }), NOW);
    const before = store.snapshot();
    store.writes.length = 0;

    const page = mount(
      renderRecordsPage({ document, history, saveStorage: store }),
    );
    const input = importInput(page);
    const valueSetter = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');
    selectFile(
      input,
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );
    const layer = await waitForOverlay();
    layer
      .querySelector<HTMLButtonElement>('[data-testid="save-import-cancel"]')
      ?.click();

    await vi.waitFor(() => {
      expect(overlay()).toBeNull();
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已取消导入，本机数据未改变。');
    });
    expect(store.snapshot()).toEqual(before);
    expect(store.writes).toEqual([]);
    expect(rows(page)).toHaveLength(1);
    expect(rows(page)[0]?.textContent).toContain('原有战绩');
    expect(
      page.querySelector('[data-testid="save-import-alert"]')?.textContent,
    ).toBe('');
    expect(input.value).toBe('');
    expect(valueSetter).toHaveBeenCalledWith('');
  });

  it('leaves storage byte-identical when Escape cancels the confirmation', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}report.history`, 'not-json');
    const before = store.snapshot();
    store.writes.length = 0;

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );
    await waitForOverlay();

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await vi.waitFor(() => {
      expect(overlay()).toBeNull();
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已取消导入，本机数据未改变。');
    });
    expect(
      page.querySelector('[data-testid="save-import-alert"]')?.textContent,
    ).toBe('');
    expect(store.snapshot()).toEqual(before);
    expect(store.writes).toEqual([]);
  });

  it('shows the specific reason for invalid JSON and changes no key', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.highscore`, '9');
    const before = store.snapshot();
    store.writes.length = 0;

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    selectFile(importInput(page), testFile('{'));

    await waitForImportAlert('存档文件不是有效的 JSON，无法解析，请重新选择。');
    expect(overlay()).toBeNull();
    expect(store.snapshot()).toEqual(before);
    expect(store.writes).toEqual([]);
    expect(
      page.querySelector('[data-testid="save-import-status"]')?.textContent,
    ).toBe('');
  });

  it('rejects a key outside the save namespace with its specific reason', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.highscore`, '9');
    const before = store.snapshot();
    store.writes.length = 0;

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ 'other:key': 'x' })),
    );

    await waitForImportAlert(
      '存档文件包含本应用之外的键（必须以 "playground:v1:" 开头），无法导入。',
    );
    expect(overlay()).toBeNull();
    expect(store.snapshot()).toEqual(before);
    expect(store.writes).toEqual([]);
  });

  it('rejects a non-string value with its specific reason', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.highscore`, '9');
    const before = store.snapshot();
    store.writes.length = 0;

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: 42 })),
    );

    await waitForImportAlert(
      '存档文件的每个键值都必须是字符串，文件中有值类型不正确。',
    );
    expect(overlay()).toBeNull();
    expect(store.snapshot()).toEqual(before);
    expect(store.writes).toEqual([]);
  });

  it('rejects a file over 512 KiB without reading it', async () => {
    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.highscore`, '9');
    const before = store.snapshot();
    store.writes.length = 0;

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
      }),
    );
    const text = vi.fn(() => Promise.resolve('{}'));
    selectFile(importInput(page), { size: SAVE_FILE_MAX_BYTES + 1, text });

    await waitForImportAlert(
      '存档文件超过 524288 字节（512 KiB），无法导入。',
    );
    // The size guard runs before any read, so a huge file is never text()'d.
    expect(text).not.toHaveBeenCalled();
    expect(overlay()).toBeNull();
    expect(store.snapshot()).toEqual(before);
    expect(store.writes).toEqual([]);
  });

  it('does not overwrite the export feedback on an import failure', async () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: new SaveStore(),
        exportSave: () => ({
          ok: true,
          filename: 'playground-arcade-save-20261205-120000.json',
          keyCount: 2,
          exportedAt: NOW,
        }),
      }),
    );
    page.querySelector<HTMLButtonElement>('[data-testid="save-export"]')?.click();
    expect(
      page.querySelector('[data-testid="save-export-status"]')?.textContent,
    ).toBe('已导出 2 个键');

    selectFile(importInput(page), testFile('{'));
    await waitForImportAlert('存档文件不是有效的 JSON，无法解析，请重新选择。');

    // Import owns its own alert; the export status is not cleared or overwritten.
    expect(
      page.querySelector('[data-testid="save-export-status"]')?.textContent,
    ).toBe('已导出 2 个键');
    expect(
      page.querySelector('[data-testid="save-export-alert"]')?.textContent,
    ).toBe('');
  });

  it('contains a throwing import seam and shows the import alert', async () => {
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: new SaveStore(),
        importSave: async () => {
          throw new Error('unexpected import failure');
        },
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );

    await waitForImportAlert('导入存档时发生意外错误，请重试。');
    expect(
      page.querySelector('[data-testid="save-import-status"]')?.textContent,
    ).toBe('');
  });

  it('contains a malformed import seam result and shows the import alert', async () => {
    const store = new SaveStore();
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        saveStorage: store,
        // A seam is injectable; at runtime it may hand back an outcome that
        // breaks the discriminated union. The page must not paint `undefined`.
        importSave: async () => ({}) as unknown as SaveImportResult,
      }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );

    await waitForImportAlert('导入存档失败，请重试。');
    expect(
      page.querySelector('[data-testid="save-import-status"]')?.textContent,
    ).toBe('');
    expect(store.writes).toEqual([]);
  });

  it('treats a success import seam result without a usable keyCount as malformed', async () => {
    const store = new SaveStore();
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        saveStorage: store,
        // The success branch interpolates `keyCount` into the status copy; a
        // seam that omits it must fail like any other malformed outcome
        // instead of announcing 「已导入 undefined 个键」.
        importSave: async () => ({ ok: true }) as unknown as SaveImportResult,
      }),
    );
    const previousList = page.querySelector('[data-testid="records-list"]');
    const previousButton = page.querySelector('[data-testid="save-import"]');
    // Guard the identity assertions below against a vacuous `null === null`.
    expect(previousList).not.toBeNull();
    expect(previousButton).not.toBeNull();

    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );

    await waitForImportAlert('导入存档失败，请重试。');
    const alert = page.querySelector('[data-testid="save-import-alert"]');
    const status = page.querySelector('[data-testid="save-import-status"]');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.textContent).toBe('');
    expect(page.textContent).not.toContain('undefined');
    expect(page.textContent).not.toContain('已导入');
    // No storage write and no repaint: the list and the import button are the
    // very same nodes that were mounted before the malformed outcome.
    expect(store.writes).toEqual([]);
    expect(page.querySelector('[data-testid="records-list"]')).toBe(
      previousList,
    );
    expect(page.querySelector('[data-testid="save-import"]')).toBe(
      previousButton,
    );
  });

  it('never calls fetch, XHR or WebSocket while importing', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls.push('fetch');
        return Promise.reject(new Error('network blocked'));
      }),
    );
    vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => {
      calls.push('xhr');
    });
    vi.stubGlobal(
      'WebSocket',
      class LockedWebSocket {
        constructor() {
          calls.push('websocket');
        }
      },
    );

    const store = new SaveStore();
    const history = new ReportHistory(new StorageService(store), () => NOW);
    const page = mount(
      renderRecordsPage({ document, history, saveStorage: store }),
    );
    selectFile(
      importInput(page),
      testFile(saveText({ [`${PLAYGROUND}snake.highscore`]: '42' })),
    );
    const layer = await waitForOverlay();
    layer
      .querySelector<HTMLButtonElement>('[data-testid="save-import-confirm"]')
      ?.click();
    await vi.waitFor(() => {
      expect(
        page.querySelector('[data-testid="save-import-status"]')?.textContent,
      ).toBe('已导入 1 个键');
    });

    expect(calls).toEqual([]);
  });
});

describe('renderRecordsPage local best scores', () => {
  const GAME_TITLES: Readonly<Record<string, string>> = {
    snake: '贪食蛇',
    tetris: '俄罗斯方块',
    '2048': '2048',
    breakout: '打砖块',
  };

  it('always renders the local best-scores section with 12 test ids and Chinese labels', () => {
    for (const history of [
      new FakeHistory([]),
      new FakeHistory([entry(NOW)]),
    ]) {
      const page = mount(
        renderRecordsPage({
          document,
          history,
          storage: new StorageService(new MemoryStore(), PLAYGROUND.slice(0, -1)),
        }),
      );

      const section = page.querySelector('[data-testid="records-best"]');
      expect(section).not.toBeNull();
      expect(section?.tagName).toBe('SECTION');
      expect(section?.className).toBe('records-page__best');
      expect(section?.getAttribute('aria-labelledby')).toBe(
        'records-best-title',
      );
      expect(
        section?.querySelector('.records-page__best-header h2')?.textContent,
      ).toBe('本机最高分');
      const list = section?.querySelector('ul.records-page__best-list');
      expect(list).not.toBeNull();
      expect(list?.children).toHaveLength(BEST_SCORE_GAME_IDS.length);
      expect(section?.textContent).toContain('本机最高分');
      expect(
        section?.querySelectorAll('.records-page__best-tier'),
      ).toHaveLength(12);
      for (const gameId of BEST_SCORE_GAME_IDS) {
        const game = section?.querySelector(
          `li.records-page__best-game[data-testid="records-best-game-${gameId}"]`,
        );
        expect(game).not.toBeNull();
        expect(game?.parentElement).toBe(list);
        expect(
          game?.querySelector('h3.records-page__best-game-title')?.textContent,
        ).toBe(GAME_TITLES[gameId]);
        const scores = game?.querySelector('dl.records-page__best-scores');
        expect(scores?.children).toHaveLength(DIFFICULTY_TIERS.length);
        for (const row of Array.from(scores?.children ?? [])) {
          expect(row.tagName).toBe('DIV');
          expect(row.className).toBe('records-page__best-row');
          expect(row.children).toHaveLength(2);
          expect(row.children[0]?.tagName).toBe('DT');
          expect(row.children[0]?.className).toBe(
            'records-page__best-tier',
          );
          expect(row.children[1]?.tagName).toBe('DD');
          expect(row.children[1]?.className).toBe(
            'records-page__best-value',
          );
        }
        expect(section?.textContent).toContain(GAME_TITLES[gameId]);
        for (const difficulty of DIFFICULTY_TIERS) {
          const cell = section?.querySelector(
            `[data-testid="records-best-${gameId}-${difficulty}"]`,
          );
          expect(cell).not.toBeNull();
          expect(cell?.textContent).toBe('0');
          // Each tier cell sits beside its readable Chinese tier label.
          expect(cell?.parentElement?.textContent).toContain(
            DIFFICULTY_LABELS[difficulty],
          );
        }
      }
      expect(
        section?.querySelectorAll('.records-page__best-value'),
      ).toHaveLength(12);
      document.body.innerHTML = '';
    }
  });

  it('reads tiered scores with normal legacy fallback, max and 0 fallback', () => {
    const store = new MemoryStore();
    const storage = new StorageService(store, PLAYGROUND.slice(0, -1));
    // snake normal: legacy 12 beats new 7; hard: valid 9; easy: 5.
    store.setItem(`${PLAYGROUND}snake.best.easy`, '5');
    store.setItem(`${PLAYGROUND}snake.best.normal`, '7');
    store.setItem(`${PLAYGROUND}snake.best.hard`, '9');
    store.setItem(`${PLAYGROUND}snake.highscore`, '12');
    // 2048 normal: new 80 beats legacy 77; easy: valid zero; hard: negative.
    store.setItem(`${PLAYGROUND}2048.best`, '77');
    store.setItem(`${PLAYGROUND}2048.best.easy`, '0');
    store.setItem(`${PLAYGROUND}2048.best.normal`, '80');
    store.setItem(`${PLAYGROUND}2048.best.hard`, '-1');
    // tetris: missing, non-numeric and negative all paint as 0.
    store.setItem(`${PLAYGROUND}tetris.best.normal`, 'abc');
    store.setItem(`${PLAYGROUND}tetris.best.hard`, '-5');
    // breakout: exponent notation, whitespace and negative are invalid.
    store.setItem(`${PLAYGROUND}breakout.best.easy`, '-3');
    store.setItem(`${PLAYGROUND}breakout.best.normal`, '1e3');
    store.setItem(`${PLAYGROUND}breakout.best.hard`, '12 ');

    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        storage,
      }),
    );

    expect(bestValue(page, 'snake', 'easy')).toBe('5');
    expect(bestValue(page, 'snake', 'normal')).toBe('12');
    expect(bestValue(page, 'snake', 'hard')).toBe('9');
    expect(bestValue(page, 'tetris', 'easy')).toBe('0');
    expect(bestValue(page, 'tetris', 'normal')).toBe('0');
    expect(bestValue(page, 'tetris', 'hard')).toBe('0');
    expect(bestValue(page, '2048', 'easy')).toBe('0');
    expect(bestValue(page, '2048', 'normal')).toBe('80');
    expect(bestValue(page, '2048', 'hard')).toBe('0');
    expect(bestValue(page, 'breakout', 'easy')).toBe('0');
    expect(bestValue(page, 'breakout', 'normal')).toBe('0');
    expect(bestValue(page, 'breakout', 'hard')).toBe('0');

    // With no new normal key, the legacy key supplies the normal score.
    document.body.innerHTML = '';
    const legacyOnly = new MemoryStore();
    legacyOnly.setItem(`${PLAYGROUND}snake.highscore`, '31');
    legacyOnly.setItem(`${PLAYGROUND}2048.best`, '44');
    const fallback = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([]),
        storage: new StorageService(legacyOnly, PLAYGROUND.slice(0, -1)),
      }),
    );
    expect(bestValue(fallback, 'snake', 'normal')).toBe('31');
    expect(bestValue(fallback, '2048', 'normal')).toBe('44');
    expect(bestValue(fallback, 'snake', 'easy')).toBe('0');
    expect(bestValue(fallback, 'snake', 'hard')).toBe('0');
  });

  it('keeps the best-scores section and best-score keys across clearing history', () => {
    const store = new SaveStore();
    const storage = new StorageService(store, PLAYGROUND.slice(0, -1));
    store.setItem(`${PLAYGROUND}snake.best.easy`, '11');
    store.setItem(`${PLAYGROUND}snake.best.normal`, '7');
    store.setItem(`${PLAYGROUND}snake.highscore`, '12');
    store.setItem(`${PLAYGROUND}2048.best`, '21');
    const history = new ReportHistory(storage, () => NOW);
    history.append(card({ gameTitle: '要清掉的战绩' }), NOW);
    store.writes.length = 0;

    const page = mount(
      renderRecordsPage({
        document,
        history,
        storage,
        saveStorage: store,
      }),
    );
    expect(rows(page)).toHaveLength(1);
    expect(bestValue(page, 'snake', 'easy')).toBe('11');
    expect(bestValue(page, 'snake', 'normal')).toBe('12');
    expect(bestValue(page, '2048', 'normal')).toBe('21');
    // Rendering only reads the injected storage, including the best scores.
    expect(store.writes).toEqual([]);

    page
      .querySelector<HTMLButtonElement>('[data-testid="records-clear"]')
      ?.click();

    expect(rows(page)).toHaveLength(0);
    expect(page.querySelector('[data-testid="records-empty"]')).not.toBeNull();
    expect(page.querySelector('[data-testid="records-best"]')).not.toBeNull();
    expect(bestValue(page, 'snake', 'easy')).toBe('11');
    expect(bestValue(page, 'snake', 'normal')).toBe('12');
    expect(bestValue(page, '2048', 'normal')).toBe('21');
    expect(store.getItem(`${PLAYGROUND}report.history`)).toBeNull();
    expect(store.getItem(`${PLAYGROUND}snake.best.easy`)).toBe('11');
    expect(store.getItem(`${PLAYGROUND}snake.best.normal`)).toBe('7');
    expect(store.getItem(`${PLAYGROUND}snake.highscore`)).toBe('12');
    expect(store.getItem(`${PLAYGROUND}2048.best`)).toBe('21');
    expect(store.writes).toEqual([
      `remove:${PLAYGROUND}report.history`,
    ]);
    expect(
      store.writes.filter((write) => /\.best(\.|$)|highscore/.test(write)),
    ).toEqual([]);
  });

  it('renders best scores without writing keys, reading the clock or using the network', () => {
    const calls: string[] = [];
    const fetchSpy = vi.fn(() => {
      calls.push('fetch');
      return Promise.reject(new Error('network blocked'));
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => {
      calls.push('xhr');
    });
    vi.stubGlobal(
      'WebSocket',
      class LockedWebSocket {
        constructor() {
          calls.push('websocket');
        }
      },
    );
    const dateNow = vi.spyOn(Date, 'now');

    const store = new SaveStore();
    store.setItem(`${PLAYGROUND}snake.best.easy`, '8');
    store.writes.length = 0;
    const page = mount(
      renderRecordsPage({
        document,
        history: new FakeHistory([entry(NOW)]),
        storage: new StorageService(store, PLAYGROUND.slice(0, -1)),
        saveStorage: store,
      }),
    );

    expect(bestValue(page, 'snake', 'easy')).toBe('8');
    expect(store.writes).toEqual([]);
    expect(dateNow).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('paints the action area before the best-scores board and the list or empty state', () => {
    for (const scenario of [
      { history: new FakeHistory([]), tail: 'records-empty' },
      { history: new FakeHistory([entry(NOW)]), tail: 'records-list' },
    ]) {
      const page = mount(
        renderRecordsPage({
          document,
          history: scenario.history,
          saveStorage: new SaveStore(),
        }),
      );
      const actions = page.querySelector('.records-page__actions');
      const best = page.querySelector('[data-testid="records-best"]');
      const tail = page.querySelector(`[data-testid="${scenario.tail}"]`);
      expect(actions).not.toBeNull();
      expect(best).not.toBeNull();
      expect(tail).not.toBeNull();
      const ordered = [
        ...page.querySelectorAll(
          '.records-page__actions, [data-testid="records-best"], [data-testid="records-empty"], [data-testid="records-list"]',
        ),
      ];
      expect(ordered).toEqual([actions, best, tail]);
      document.body.innerHTML = '';
    }
  });

  it('declares the best-scores CSS contracts and keeps CTA touch targets at least 44px', () => {
    const css = repositoryFile('src/app/records-page.css');
    expect(css).toContain('.records-page__best');
    expect(css).toContain('.records-page__best-list');
    expect(css).toContain('.records-page__best-game');
    expect(css).toContain('.records-page__best-scores');
    expect(css).toContain('.records-page__best-row');
    expect(css).toContain('.records-page__best-tier');
    expect(css).toContain('.records-page__best-value');

    const bestRule = /\.records-page__best \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(bestRule).toContain('min-width: 0');
    const scoresRule =
      /\.records-page__best-scores \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(scoresRule).toContain(
      'grid-template-columns: repeat(3, minmax(0, 1fr))',
    );
    expect(scoresRule).toContain('min-width: 0');
    const rowRule = /\.records-page__best-row \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(rowRule).toContain('min-width: 0');
    const valueRule =
      /\.records-page__best-value \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(valueRule).toContain('min-width: 0');
    expect(valueRule).toContain('overflow-wrap: anywhere');
    // The narrow media block compacts the board to four game columns so the
    // 12 values stay readable below the CTA area at 320 x 640.
    const narrowRecordsCss = css.slice(
      css.indexOf('@media (max-width: 560px) {\n  .records-page__entry'),
      css.indexOf('/* ---------- save import confirmation layer'),
    );
    expect(narrowRecordsCss).toContain('.records-page__best-list');
    expect(narrowRecordsCss).toContain(
      'grid-template-columns: repeat(4, minmax(0, 1fr))',
    );
    const narrowScoresRule =
      /\.records-page__best-scores \{[^}]*grid-template-columns: minmax\(0, 1fr\);[^}]*\}/.exec(
        narrowRecordsCss,
      )?.[0] ?? '';
    expect(narrowScoresRule).toContain('min-width: 0');
    // Existing CTA touch targets stay at least 44px tall.
    const actionButtonRule =
      /\.records-page__actions \.button \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(actionButtonRule).toContain('min-height: 44px');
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
    expect(css).toContain('.records-page__export-status');
    expect(css).toContain('.records-page__export-alert');
    expect(css).toContain('.records-page__import-status');
    expect(css).toContain('.records-page__import-alert');
    expect(css).toContain('.records-page__import-reason');
    expect(css).toContain('.records-page__import-input');
    expect(css).toContain('min-height: 44px');
    expect(css).toContain('.records-page__actions .button:disabled');
    const actionsRule =
      /\.records-page__actions \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(actionsRule).toContain('align-items: center');
    expect(actionsRule).toContain('width: 100%');
    // The three feedback nodes share one rule: a full-width item in the desktop
    // row + wrap layout and a stretched column item in the narrow column
    // layout. `flex-basis: 100%` would size the cross axis (height) on the
    // narrow layout and push the feedback into a second flex column (#915).
    const exportFeedbackRule =
      /\.records-page__export-reason,\s*\.records-page__export-status,\s*\.records-page__export-alert \{[^}]*\}/.exec(
        css,
      )?.[0] ?? '';
    expect(exportFeedbackRule).toContain('flex: 0 0 auto');
    expect(exportFeedbackRule).toContain('width: 100%');
    expect(exportFeedbackRule).toContain('margin: 0');
    expect(exportFeedbackRule).toContain('min-width: 0');
    expect(exportFeedbackRule).toContain('overflow-wrap: anywhere');
    expect(exportFeedbackRule).not.toContain('flex-basis: 100%');
    expect(css).not.toContain('flex-basis: 100%');
    expect(css).toMatch(
      /\.records-page__export-status:empty,\s*\.records-page__export-alert:empty \{\s*display: none;/,
    );
    expect(css).toMatch(/@media \(max-width: 560px\)/);
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)');

    // The import confirmation layer is created in `document.body`, outside
    // `.records-page`, so its global classes are styled here. The overlay must
    // cover the viewport above the sticky header, and both confirmation
    // actions keep the 44px touch target with an internal scroll fallback.
    expect(css).toContain('.save-import-overlay');
    expect(css).toContain('.save-import-dialog');
    expect(css).toContain('.save-import-actions');
    expect(css).toContain('.save-import-cancel');
    expect(css).toContain('.save-import-confirm');
    const overlayRule =
      /\.save-import-overlay \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(overlayRule).toContain('position: fixed');
    expect(overlayRule).toContain('inset: 0');
    expect(overlayRule).toContain('z-index: 200');
    expect(overlayRule).toContain('place-items: center');
    const dialogRule = /\.save-import-dialog \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(dialogRule).toContain('max-height: calc(100vh - 24px)');
    expect(dialogRule).toContain('overflow-y: auto');
    expect(dialogRule).toContain('width: min(100%, 460px)');
    const confirmActionsRule =
      /\.save-import-actions \.button,\s*\.save-import-cancel,\s*\.save-import-confirm \{[^}]*\}/.exec(
        css,
      )?.[0] ?? '';
    expect(confirmActionsRule).toContain('min-height: 44px');
    expect(confirmActionsRule).toContain('flex: 1 1 128px');
  });
});

describe('records page and save modules reuse page-shared helpers', () => {
  /** The named bindings one source imports from its sibling shared module. */
  function sharedImports(source: string, file: string): string {
    const match =
      /^import\s*\{([^}]*)\}\s*from '\.\/page-shared';/m.exec(source);
    expect(match, `${file} must import from ./page-shared`).not.toBeNull();
    return match?.[1] ?? '';
  }

  it('renders the records page through the shared helpers without local copies', () => {
    const source = repositoryFile('src/app/records-page.ts');
    const shared = sharedImports(source, 'records-page.ts');

    for (const helper of [
      'actionsMarkup',
      'announceStatus',
      'buttonMarkup',
      'cardMarkup',
      'emptyMarkup',
      'entryMarkup',
      'feedbackRegionsMarkup',
      'homeButtonMarkup',
      'isRenderableEntry',
      'listMarkup',
      'pageElement',
      'reportNumberParts',
      'requireDocument',
      'resultLabel',
      'sortedEntries',
    ]) {
      expect(shared, `records-page.ts must import ${helper}`).toMatch(
        new RegExp(`\\b${helper}\\b`),
      );
      expect(
        source,
        `records-page.ts must call the shared ${helper}`,
      ).toMatch(new RegExp(`\\b${helper}(?:<[^>]*>)?\\(`));
    }

    for (const duplicate of [
      'function requireDocument',
      'function isRenderableEntry',
      'function sortedEntries',
      'function entryMarkup',
      'function actionsMarkup',
      'function emptyMarkup',
      'function listMarkup',
      'function liveRegionMarkup',
      'function announceStatus',
      'function formatNumber',
      'function resultLabel',
      'function buttonMarkup',
      'function cardMarkup',
      'const RESULT_LABELS',
    ]) {
      expect(
        source,
        `records-page.ts must not keep the local ${duplicate}`,
      ).not.toContain(duplicate);
    }

    // The shared helpers own every button, list and block template on the
    // page; restoring a hand-written copy would bypass them.
    expect(source).not.toContain('<button');
    expect(source).not.toContain('class="button');
    expect(source).not.toContain('<a class="button');
    expect(source).not.toContain('<section');
    expect(source).not.toContain('<ul');
    expect(source).not.toContain('<div class="records-page__best');
    // The hidden file input has no shared equivalent, so it stays inline with
    // its picker attributes.
    expect(source).toContain(
      '<input class="records-page__import-input" type="file" accept=".json,application/json" data-testid="save-import-input" hidden>',
    );
  });

  it('builds import and export failures with the shared constructor', () => {
    for (const file of ['src/app/save-import.ts', 'src/app/save-export.ts']) {
      const source = repositoryFile(file);
      expect(
        sharedImports(source, file),
        `${file} must reuse page-shared failure`,
      ).toMatch(/\bfailure\b/);
      expect(source, `${file} must call the shared failure`).toMatch(
        /\bfailure\(/,
      );
      expect(
        source,
        `${file} must not keep a local failure helper`,
      ).not.toMatch(/\bfunction\s+failure\s*\(/);
    }
  });
});
