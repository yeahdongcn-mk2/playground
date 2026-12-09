// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RECORDS_PAGE_TITLE,
  renderRecordsPage,
  type RecordsHistory,
  type RenderedRecordsPage,
} from '../../src/app/records-page';
import { downloadSaveFile } from '../../src/app/save-export';
import { saveExportFailureMessage } from '../../src/app/save-export-messages';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import type { ReportCard } from '../../src/share/report-card';
import {
  ReportHistory,
  type ReportHistoryEntry,
} from '../../src/share/report-history';
import { encodeReportLink, reportHref } from '../../src/share/report-link';
import {
  SAVE_FILE_MAX_BYTES,
  SAVE_FILE_MAX_KEYS,
  type SaveFileStorage,
} from '../../src/share/save-file';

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

afterEach(() => {
  vi.restoreAllMocks();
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
  });
});
