// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GHOSTS_PAGE_TITLE,
  renderGhostsPage,
  type RenderedGhostsPage,
} from '../../src/app/ghosts-page';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import {
  GHOST_RUN_VERSION,
  validateGhostRun,
  type GhostRun,
} from '../../src/share/ghost-contract';
import {
  GHOST_LEDGER_STORAGE_KEY,
  GHOST_LEDGER_VERSION,
  type GhostLedgerEntry,
} from '../../src/share/ghost-ledger';
import { ghostReplayHref } from '../../src/share/ghost-link';
import { formatReportTimeLabel } from '../../src/share/report-time';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');
const PAGE_SOURCE = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'ghosts-page.ts'),
  'utf8',
);

const PAGE_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'ghosts-page.css'),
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

const NAMESPACE = 'playground:v1';
const LEDGER_KEY = `${NAMESPACE}:${GHOST_LEDGER_STORAGE_KEY}`;
const UNRELATED_KEY = `${NAMESPACE}:snake.best`;
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const DAY = 86_400_000;

/**
 * Controllers whose pages must be torn down after each test.
 *
 * A page that is rendered without a signal keeps its document keydown listener
 * for its whole lifetime, so every test page gets a tracked signal. Aborting in
 * `afterEach` also keeps one test's Escape handling from seeing another test's
 * confirmation.
 */
const controllers: AbortController[] = [];

function testSignal(): AbortSignal {
  const controller = new AbortController();
  controllers.push(controller);
  return controller.signal;
}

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

/** A fresh mutable valid recording every test starts from. */
function rawRun(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    version: GHOST_RUN_VERSION,
    seed: 7,
    firstTelegraphTicks: 180,
    inputs: [
      { action: 'block', tick: 180 },
      { action: 'block', tick: 180 },
      { action: 'charge', tick: 560 },
      { action: 'strike', tick: 570 },
    ],
    result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 },
    ...overrides,
  };
}

/** Build a validated run from the shared fixture. */
function makeRun(
  overrides: Readonly<Record<string, unknown>> = {},
): GhostRun {
  const validation = validateGhostRun(rawRun(overrides));
  if (!validation.ok) {
    throw new Error(`fixture run was rejected: ${validation.code}`);
  }
  return validation.run;
}

function makeEntry(
  at: number,
  run: GhostRun,
): GhostLedgerEntry {
  return { game: 'zhen-sha', at, run };
}

function seedLedger(
  store: MemoryStore,
  entries: readonly GhostLedgerEntry[],
): void {
  store.setItem(
    LEDGER_KEY,
    JSON.stringify({ version: GHOST_LEDGER_VERSION, entries }),
  );
}

function renderFromStore(
  store: MemoryStore,
  options: { readonly signal?: AbortSignal } = {},
): RenderedGhostsPage {
  return renderGhostsPage({
    document,
    storage: new StorageService(store, NAMESPACE),
    signal: options.signal ?? testSignal(),
  });
}

function mount(page: RenderedGhostsPage): HTMLElement {
  document.body.append(page.element);
  return page.element;
}

function byTestId<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  testId: string,
): T {
  const element = root.querySelector<T>(`[data-testid="${testId}"]`);
  if (element === null) {
    throw new Error(`missing [data-testid="${testId}"]`);
  }
  return element;
}

function queryTestId<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  testId: string,
): T | null {
  return root.querySelector<T>(`[data-testid="${testId}"]`);
}

function rowsOf(page: HTMLElement): HTMLElement[] {
  return Array.from(
    page.querySelectorAll<HTMLElement>('[data-testid="ghosts-entry"]'),
  );
}

function atValues(page: HTMLElement): number[] {
  return rowsOf(page).map((row) => Number(row.getAttribute('data-at')));
}

afterEach(() => {
  for (const controller of controllers.splice(0)) {
    controller.abort();
  }
  document.body.innerHTML = '';
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('ghost wall shell', () => {
  it('exports the heading and renders one section with exactly one h1', () => {
    const page = renderFromStore(new MemoryStore());

    expect(page.title).toBe('幽灵墙');
    expect(page.title).toBe(GHOSTS_PAGE_TITLE);
    expect(page.element.tagName).toBe('SECTION');
    expect(page.element.classList.contains('ghosts-page')).toBe(true);
    expect(page.element.getAttribute('data-testid')).toBe('ghosts-page');
    expect(page.element.getAttribute('aria-labelledby')).toBe('ghosts-title');

    const headings = page.element.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('幽灵墙');
  });

  it('renders into the injected document and stays detached until mounted', () => {
    const other = document.implementation.createHTMLDocument('other');

    const page = renderGhostsPage({
      document: other,
      storage: new StorageService(new MemoryStore(), NAMESPACE),
      signal: testSignal(),
    });

    expect(page.element.ownerDocument).toBe(other);
    expect(page.element.isConnected).toBe(false);
    expect(other.querySelector('[data-testid="ghosts-page"]')).toBeNull();
    expect(renderFromStore(new MemoryStore()).element.ownerDocument).toBe(
      document,
    );
  });
});

describe('ghost wall empty state', () => {
  it('shows the empty state and how to leave a first ghost instead of a list', () => {
    const page = renderFromStore(new MemoryStore());

    expect(rowsOf(page.element)).toHaveLength(0);
    const empty = byTestId(page.element, 'ghosts-empty');
    expect(empty.getAttribute('tabindex')).toBe('-1');
    expect(empty.textContent).toContain('还没有幽灵');
    expect(empty.textContent).toContain('镇煞');
    expect(empty.textContent).toContain('结算');
    expect(empty.textContent).toContain('本机幽灵');

    expect(byTestId(page.element, 'ghosts-start').getAttribute('href')).toBe(
      '#/games/zhen-sha',
    );
    expect(byTestId(page.element, 'ghosts-home').getAttribute('href')).toBe(
      '#/',
    );
    expect(queryTestId(page.element, 'ghosts-clear')).toBeNull();
    expect(queryTestId(page.element, 'ghosts-clear-confirm')).toBeNull();
  });

  it('announces nothing before an action and mounts one aria-live status region', () => {
    const page = renderFromStore(new MemoryStore());

    const status = byTestId(page.element, 'ghosts-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');
  });
});

describe('ghost wall list', () => {
  it('renders N entries sorted by at descending even when the seam is unsorted', () => {
    const first = makeRun({ seed: 2 });
    const second = makeRun({ seed: 3 });
    const third = makeRun({ seed: 4 });
    const entries = [
      makeEntry(NOW, first),
      makeEntry(NOW + 2 * DAY, third),
      makeEntry(NOW + DAY, second),
    ];

    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: {
        list: () => entries,
        clear: vi.fn(),
      },
    });

    expect(rowsOf(page.element)).toHaveLength(3);
    expect(atValues(page.element)).toEqual([NOW + 2 * DAY, NOW + DAY, NOW]);
    const labels = rowsOf(page.element).map(
      (row) => byTestId(row, 'ghosts-entry-time').textContent,
    );
    expect(labels).toEqual([
      formatReportTimeLabel(new Date(NOW + 2 * DAY)),
      formatReportTimeLabel(new Date(NOW + DAY)),
      formatReportTimeLabel(new Date(NOW)),
    ]);
  });

  it('shows the date, result and duration of every entry', () => {
    const won = makeEntry(
      NOW + DAY,
      makeRun({ result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 } }),
    );
    const lost = makeEntry(
      NOW,
      makeRun({ result: { status: 'lost', elapsedMs: 12_500, perfects: 0 } }),
    );
    const store = new MemoryStore();
    seedLedger(store, [lost, won]);

    const page = renderFromStore(store);
    const rows = rowsOf(page.element);
    expect(rows).toHaveLength(2);

    const first = rows[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect(first.textContent).toContain('胜利');
    expect(first.textContent).toContain('用时 4.76 秒');
    expect(byTestId(first, 'ghosts-entry-time').textContent).toBe(
      formatReportTimeLabel(new Date(NOW + DAY)),
    );

    const second = rows[1];
    expect(second).toBeDefined();
    if (second === undefined) return;
    expect(second.textContent).toContain('失败');
    expect(second.textContent).toContain('用时 12.5 秒');
    expect(byTestId(second, 'ghosts-entry-duration').getAttribute('data-elapsed-ms')).toBe(
      '12500',
    );
  });

  it('builds every replay href from the run through ghostReplayHref', () => {
    const runs = [
      makeRun({ seed: 11 }),
      makeRun({
        seed: 12,
        inputs: [
          { action: 'block', tick: 180 },
          { action: 'strike', tick: 900 },
        ],
        result: { status: 'lost', elapsedMs: 900, perfects: 0 },
      }),
      makeRun({
        seed: 13,
        firstTelegraphTicks: 270,
        inputs: [
          { action: 'block', tick: 270 },
          { action: 'charge', tick: 700 },
          { action: 'strike', tick: 710 },
        ],
        result: { status: 'won', elapsedMs: 7300, perfects: 1 },
      }),
    ];
    const store = new MemoryStore();
    seedLedger(
      store,
      runs.map((run, index) => makeEntry(NOW + index * DAY, run)),
    );

    const page = renderFromStore(store);
    const rows = rowsOf(page.element);
    expect(rows).toHaveLength(3);

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const run = runs[2 - index];
      if (row === undefined || run === undefined) {
        throw new Error('fixture row/run mismatch');
      }
      const href = ghostReplayHref(run);
      expect(href).not.toBeNull();
      if (href === null) continue;
      expect(row.tagName).toBe('A');
      expect(row.getAttribute('href')).toBe(href);
      expect(row.getAttribute('href')).toMatch(/^#\/games\/zhen-sha\?ghost=/);
      expect(row.textContent).toContain('再打一局');
      expect(queryTestId(row, 'ghosts-replay')).not.toBeNull();
    }

    // The page must not re-compose the codec or the route itself: the row href
    // comes from the one shared replay-link entry point.
    expect(PAGE_SOURCE).toMatch(
      /import\s*\{[^}]*\bghostReplayHref\b[^}]*\}\s*from\s*'\.\.\/share\/ghost-link'/,
    );
    expect(PAGE_SOURCE).toMatch(/href:\s*ghostReplayHref\(entry\.run\),/);
    expect(PAGE_SOURCE).not.toContain('tryEncodeGhostLink');
    expect(PAGE_SOURCE).not.toMatch(/\bghostHref\b/);
  });

  it('skips corrupt entries at the ledger layer and still lists readable runs', () => {
    const first = makeRun({ seed: 21 });
    const second = makeRun({ seed: 22 });
    const store = new MemoryStore();
    store.setItem(
      LEDGER_KEY,
      JSON.stringify({
        version: GHOST_LEDGER_VERSION,
        entries: [
          makeEntry(NOW, first),
          {
            game: 'zhen-sha',
            at: NOW + DAY,
            run: { version: GHOST_RUN_VERSION, seed: 'not-a-number' },
          },
          makeEntry(NOW + 2 * DAY, second),
          {
            game: 'snake',
            at: NOW + 3 * DAY,
            run: makeRun({ seed: 23 }),
          },
          { game: 'zhen-sha', at: 'not-a-time', run: makeRun({ seed: 24 }) },
        ],
      }),
    );

    const page = renderFromStore(store);
    expect(rowsOf(page.element)).toHaveLength(2);
    expect(atValues(page.element)).toEqual([NOW + 2 * DAY, NOW]);
  });

  it('reads the ledger from browser storage by default', () => {
    window.localStorage.setItem(
      LEDGER_KEY,
      JSON.stringify({
        version: GHOST_LEDGER_VERSION,
        entries: [makeEntry(NOW, makeRun({ seed: 121 }))],
      }),
    );

    const page = renderGhostsPage({ document, signal: testSignal() });

    expect(rowsOf(page.element)).toHaveLength(1);
    expect(atValues(page.element)).toEqual([NOW]);
  });

  it('skips a foreign-game injected entry instead of building a zhen-sha link', () => {
    const foreign = {
      game: 'snake',
      at: NOW,
      run: makeRun({ seed: 122 }),
    } as unknown as GhostLedgerEntry;
    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: { list: () => [foreign], clear: vi.fn() },
    });

    expect(rowsOf(page.element)).toHaveLength(0);
    expect(queryTestId(page.element, 'ghosts-empty')).not.toBeNull();
  });

  it('skips malformed injected entries and survives a throwing list seam', () => {
    const valid = makeEntry(NOW, makeRun({ seed: 123 }));
    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: {
        list: () =>
          [null, 7, {}, { at: Number.NaN, run: {} }, valid] as unknown as GhostLedgerEntry[],
        clear: vi.fn(),
      },
    });

    expect(rowsOf(page.element)).toHaveLength(1);
    expect(atValues(page.element)).toEqual([NOW]);

    const broken = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: {
        list: () => {
          throw new Error('read blocked');
        },
        clear: vi.fn(),
      },
    });
    expect(rowsOf(broken.element)).toHaveLength(0);
    expect(queryTestId(broken.element, 'ghosts-empty')).not.toBeNull();
  });

  it('treats a corrupt whole payload as an empty ledger instead of throwing', () => {
    const store = new MemoryStore();
    store.setItem(LEDGER_KEY, '{not json');

    const page = renderFromStore(store);

    expect(rowsOf(page.element)).toHaveLength(0);
    expect(queryTestId(page.element, 'ghosts-empty')).not.toBeNull();
  });

  it('renders an unencodable injected run as a non-clickable row', () => {
    const hostileRun = {
      ...makeRun({ seed: 31 }),
      result: {
        status: '<img src=x onerror="alert(1)">',
        elapsedMs: '<script>alert(2)</script>',
        perfects: 0,
      },
    } as unknown as GhostRun;
    const hostile = {
      game: 'zhen-sha',
      at: NOW,
      run: hostileRun,
    } as unknown as GhostLedgerEntry;
    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: { list: () => [hostile], clear: vi.fn() },
    });

    // The shared replay-link helper reports null instead of throwing, so the
    // page can keep the row visible without a dead replay anchor.
    expect(() => ghostReplayHref(hostileRun)).not.toThrow();
    expect(ghostReplayHref(hostileRun)).toBeNull();

    const row = rowsOf(page.element)[0];
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(queryTestId<HTMLAnchorElement>(row, 'ghosts-replay')).toBeNull();
    expect(row.textContent).toContain('结果未知');
    expect(row.textContent).toContain('用时未知');
    expect(page.element.innerHTML).not.toContain('<img');
    expect(page.element.innerHTML).not.toContain('<script');
  });
});

describe('ghost wall escaping', () => {
  it('keeps every interpolated label and href behind escapeHtml', () => {
    expect(PAGE_SOURCE).toMatch(/import\s*\{\s*escapeHtml\s*\}/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(formatReportTimeLabel\(/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(formatDuration\(/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(result\.label\)/);
    expect(PAGE_SOURCE).toMatch(/href:\s*view\.href,/);
    expect(PAGE_SOURCE).toMatch(/escapeHtml\(String\(view\.at\)\)/);
  });

  it('never paints a hostile injected status as markup', () => {
    const valid = makeRun({ seed: 32 });
    const hostile = {
      game: 'zhen-sha',
      at: NOW,
      run: {
        ...valid,
        result: {
          status: '<img src=x onerror="alert(1)">',
          elapsedMs: 1_000,
          perfects: 0,
        },
      },
    } as unknown as GhostLedgerEntry;

    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: { list: () => [hostile], clear: vi.fn() },
    });

    expect(page.element.querySelector('img')).toBeNull();
    expect(page.element.querySelector('script')).toBeNull();
    expect(page.element.innerHTML).not.toContain('onerror');
  });
});

describe('ghost wall clearing', () => {
  it('opens an in-page confirmation, keeps the ledger until confirmed, then returns to empty', () => {
    const store = new MemoryStore();
    store.setItem(UNRELATED_KEY, '42');
    seedLedger(store, [
      makeEntry(NOW, makeRun({ seed: 41 })),
      makeEntry(NOW + DAY, makeRun({ seed: 42 })),
    ]);

    const page = renderFromStore(store);
    mount(page);
    expect(rowsOf(page.element)).toHaveLength(2);

    const clearBefore = byTestId<HTMLButtonElement>(
      page.element,
      'ghosts-clear',
    );
    expect(clearBefore.getAttribute('aria-expanded')).toBe('false');
    clearBefore.click();

    const confirm = byTestId<HTMLDivElement>(
      page.element,
      'ghosts-clear-confirm',
    );
    expect(confirm.getAttribute('role')).toBe('group');
    expect(confirm.getAttribute('aria-labelledby')).toBe(
      'ghosts-clear-confirm-title',
    );
    expect(confirm.getAttribute('aria-describedby')).toBe(
      'ghosts-clear-confirm-text',
    );
    expect(confirm.textContent).toContain('确定清空这 2 条幽灵');
    expect(document.activeElement).toBe(confirm);
    expect(
      byTestId<HTMLButtonElement>(page.element, 'ghosts-clear').getAttribute(
        'aria-expanded',
      ),
    ).toBe('true');
    expect(rowsOf(page.element)).toHaveLength(2);
    expect(store.getItem(LEDGER_KEY)).not.toBeNull();

    byTestId<HTMLButtonElement>(
      page.element,
      'ghosts-clear-confirm-yes',
    ).click();

    expect(store.getItem(LEDGER_KEY)).toBeNull();
    expect(store.getItem(UNRELATED_KEY)).toBe('42');
    expect(rowsOf(page.element)).toHaveLength(0);
    expect(queryTestId(page.element, 'ghosts-empty')).not.toBeNull();
    expect(byTestId(page.element, 'ghosts-status').textContent).toContain(
      '已清空 2 条幽灵',
    );
    expect(document.activeElement).toBe(
      byTestId(page.element, 'ghosts-empty'),
    );
  });

  it('calls only the ledger clear method and only after the confirmation', () => {
    let entries = [makeEntry(NOW, makeRun({ seed: 52 }))];
    const clear = vi.fn(() => {
      entries = [];
    });
    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: { list: () => entries, clear },
    });
    mount(page);

    byTestId<HTMLButtonElement>(page.element, 'ghosts-clear').click();
    expect(clear).not.toHaveBeenCalled();

    byTestId<HTMLButtonElement>(
      page.element,
      'ghosts-clear-confirm-yes',
    ).click();

    expect(clear).toHaveBeenCalledTimes(1);
    expect(queryTestId(page.element, 'ghosts-empty')).not.toBeNull();
    expect(rowsOf(page.element)).toHaveLength(0);
  });

  it('keeps the list and reports failure when the ledger clear did not remove the runs', () => {
    const entries = [makeEntry(NOW, makeRun({ seed: 53 }))];
    const clear = vi.fn(() => {
      throw new Error('storage blocked');
    });
    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: { list: () => entries, clear },
    });
    mount(page);

    byTestId<HTMLButtonElement>(page.element, 'ghosts-clear').click();
    byTestId<HTMLButtonElement>(
      page.element,
      'ghosts-clear-confirm-yes',
    ).click();

    expect(clear).toHaveBeenCalledTimes(1);
    expect(rowsOf(page.element)).toHaveLength(1);
    expect(queryTestId(page.element, 'ghosts-clear-confirm')).toBeNull();
    expect(byTestId(page.element, 'ghosts-status').textContent).toBe(
      '清空失败，请重试',
    );
    expect(document.activeElement).toBe(
      byTestId(page.element, 'ghosts-clear'),
    );
  });

  it('cancel keeps both the ledger and the list and returns focus to the clear button', () => {
    const store = new MemoryStore();
    seedLedger(store, [makeEntry(NOW, makeRun({ seed: 51 }))]);

    const page = renderFromStore(store);
    mount(page);
    byTestId<HTMLButtonElement>(page.element, 'ghosts-clear').click();
    byTestId<HTMLButtonElement>(
      page.element,
      'ghosts-clear-cancel',
    ).click();

    expect(queryTestId(page.element, 'ghosts-clear-confirm')).toBeNull();
    expect(rowsOf(page.element)).toHaveLength(1);
    expect(store.getItem(LEDGER_KEY)).not.toBeNull();
    expect(
      byTestId<HTMLButtonElement>(page.element, 'ghosts-clear').getAttribute(
        'aria-expanded',
      ),
    ).toBe('false');
    expect(document.activeElement).toBe(
      byTestId(page.element, 'ghosts-clear'),
    );
  });

  it('Escape closes the confirmation without clearing the ledger', () => {
    const store = new MemoryStore();
    seedLedger(store, [makeEntry(NOW, makeRun({ seed: 61 }))]);

    const page = renderFromStore(store);
    mount(page);
    byTestId<HTMLButtonElement>(page.element, 'ghosts-clear').click();
    expect(queryTestId(page.element, 'ghosts-clear-confirm')).not.toBeNull();

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );

    expect(queryTestId(page.element, 'ghosts-clear-confirm')).toBeNull();
    expect(rowsOf(page.element)).toHaveLength(1);
    expect(store.getItem(LEDGER_KEY)).not.toBeNull();
  });
});

describe('ghost wall route lifetime', () => {
  it('removes the document keydown listener and aria-live region when aborted', () => {
    const store = new MemoryStore();
    seedLedger(store, [makeEntry(NOW, makeRun({ seed: 71 }))]);
    const controller = new AbortController();
    const page = renderFromStore(store, { signal: controller.signal });
    mount(page);

    expect(page.element.querySelector('[aria-live]')).not.toBeNull();
    const status = byTestId(page.element, 'ghosts-status');
    const removeListener = vi.spyOn(document, 'removeEventListener');

    byTestId<HTMLButtonElement>(page.element, 'ghosts-clear').click();
    expect(queryTestId(page.element, 'ghosts-clear-confirm')).not.toBeNull();

    controller.abort();

    expect(removeListener).toHaveBeenCalledWith(
      'keydown',
      expect.any(Function),
    );
    expect(status.hasAttribute('aria-live')).toBe(false);
    expect(status.hasAttribute('role')).toBe(false);
    expect(page.element.querySelector('[aria-live]')).toBeNull();
    expect(queryTestId(page.element, 'ghosts-status')).toBeNull();

    // The Escape shortcut must be gone too; the confirmation stays open until
    // an explicit cancel or confirm action.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(queryTestId(page.element, 'ghosts-clear-confirm')).not.toBeNull();
  });

  it('leaves an already-aborted page without listeners or a live region', () => {
    const controller = new AbortController();
    controller.abort();
    const addListener = vi.spyOn(document, 'addEventListener');
    const removeListener = vi.spyOn(document, 'removeEventListener');

    const page = renderFromStore(new MemoryStore(), {
      signal: controller.signal,
    });

    expect(page.element.querySelector('[aria-live]')).toBeNull();
    expect(
      addListener.mock.calls.some(([type]) => type === 'keydown'),
    ).toBe(true);
    expect(
      removeListener.mock.calls.some(([type]) => type === 'keydown'),
    ).toBe(true);
  });
});

describe('ghost wall shared page helpers', () => {
  it('imports the shared page helpers instead of keeping local copies', () => {
    const imports = sharedPageImports(PAGE_SOURCE);
    for (const helper of [
      'requireDocument',
      'sortedEntries',
      'formatDuration',
      'resultLabel',
      'entryMarkup',
      'listMarkup',
      'emptyMarkup',
      'actionsMarkup',
      'buttonMarkup',
      'cardMarkup',
      'homeButtonMarkup',
      'liveRegionMarkup',
      'pageElement',
      'announceStatus',
    ]) {
      expect(imports, `ghosts-page should import shared ${helper}`).toContain(
        helper,
      );
      expect(
        PAGE_SOURCE,
        `ghosts-page should call shared ${helper}`,
      ).toMatch(new RegExp(`\\b${helper}\\s*(?:<[^>]*>\\s*)?\\(`));
      expect(
        PAGE_SOURCE,
        `ghosts-page should not keep a local ${helper}`,
      ).not.toMatch(
        new RegExp(`\\b(?:function|const|let|var)\\s+${helper}\\b`),
      );
    }
    expect(PAGE_SOURCE).not.toMatch(
      /\b(?:function|const|let|var)\s+isRenderableEntry\b/,
    );
  });

  it('keeps no hand-written button, action-group or confirmation templates', () => {
    expect(PAGE_SOURCE).not.toContain('class="button');
    expect(PAGE_SOURCE).not.toContain('<button');
    expect(PAGE_SOURCE).not.toContain('<div class="ghosts-page__confirm');
    expect(PAGE_SOURCE).not.toContain(
      '<div class="ghosts-page__confirm-actions"',
    );
  });

  it('renders every ghost wall control with its shared markup and attributes', () => {
    const empty = renderFromStore(new MemoryStore());
    const start = byTestId<HTMLAnchorElement>(empty.element, 'ghosts-start');
    expect(start.className).toBe('button button--primary');
    expect(start.getAttribute('href')).toBe('#/games/zhen-sha');
    expect(start.textContent).toBe('去镇煞打一局');
    const emptyHome = byTestId<HTMLAnchorElement>(empty.element, 'ghosts-home');
    expect(emptyHome.className).toBe('button button--ghost');
    expect(emptyHome.getAttribute('href')).toBe('#/');
    expect(emptyHome.textContent).toBe('返回大厅');

    const store = new MemoryStore();
    seedLedger(store, [makeEntry(NOW, makeRun({ seed: 91 }))]);
    const page = renderFromStore(store);
    mount(page);
    const clear = byTestId<HTMLButtonElement>(page.element, 'ghosts-clear');
    expect(clear.className).toBe('button button--ghost');
    expect(clear.type).toBe('button');
    expect(clear.textContent).toBe('清空幽灵墙');
    expect(clear.getAttribute('aria-expanded')).toBe('false');
    const listHome = byTestId<HTMLAnchorElement>(page.element, 'ghosts-home');
    expect(listHome.className).toBe('button button--ghost');
    expect(listHome.getAttribute('href')).toBe('#/');

    clear.click();
    const confirm = byTestId<HTMLDivElement>(
      page.element,
      'ghosts-clear-confirm',
    );
    expect(confirm.className).toBe('ghosts-page__confirm');
    expect(confirm.id).toBe('ghosts-clear-confirm');
    expect(confirm.tabIndex).toBe(-1);
    expect(confirm.getAttribute('role')).toBe('group');
    expect(confirm.getAttribute('aria-labelledby')).toBe(
      'ghosts-clear-confirm-title',
    );
    expect(confirm.getAttribute('aria-describedby')).toBe(
      'ghosts-clear-confirm-text',
    );
    const yes = byTestId<HTMLButtonElement>(
      page.element,
      'ghosts-clear-confirm-yes',
    );
    expect(yes.className).toBe('button button--primary');
    expect(yes.type).toBe('button');
    expect(yes.textContent).toBe('确认清空');
    const cancel = byTestId<HTMLButtonElement>(
      page.element,
      'ghosts-clear-cancel',
    );
    expect(cancel.className).toBe('button button--ghost');
    expect(cancel.type).toBe('button');
    expect(cancel.textContent).toBe('取消');
    const confirmActions = confirm.querySelector(
      '.ghosts-page__confirm-actions',
    );
    expect(confirmActions?.children).toHaveLength(2);
    expect(confirmActions?.children[0]).toBe(yes);
    expect(confirmActions?.children[1]).toBe(cancel);
  });

  it('keeps report-only statuses unknown while delegating labels to the shared helper', () => {
    const ended = {
      game: 'zhen-sha',
      at: NOW,
      run: {
        ...makeRun({ seed: 81 }),
        result: { status: 'ended', elapsedMs: 1000, perfects: 0 },
      },
    } as unknown as GhostLedgerEntry;
    const page = renderGhostsPage({
      document,
      signal: testSignal(),
      ledger: { list: () => [ended], clear: vi.fn() },
    });

    const result = byTestId(page.element, 'ghosts-entry-result');
    expect(result.textContent).toBe('结果未知');
    expect(result.className).toContain('ghosts-page__result--unknown');
  });
});

describe('ghost wall styling', () => {
  it('imports lazy CSS and guards the 320x640, touch-target and motion rules', () => {
    expect(PAGE_SOURCE).toContain("import './ghosts-page.css'");

    const block = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(
        PAGE_CSS,
      );
      return match?.[1] ?? '';
    };

    expect(block('.ghosts-page__entry')).toContain('min-height: 44px');
    expect(
      block('.ghosts-page__empty-actions .button,\n.ghosts-page__actions .button'),
    ).toContain('min-height: 44px');
    expect(block('.ghosts-page__confirm-actions .button')).toContain(
      'min-height: 44px',
    );

    expect(PAGE_CSS).toContain('@media (max-width: 560px)');
    expect(PAGE_CSS).toContain('@media (prefers-reduced-motion: reduce)');
    expect(PAGE_CSS).toContain('overflow-wrap: anywhere');
    expect(PAGE_CSS).toContain('min-width: 0');
    expect(PAGE_CSS).not.toMatch(/^\s*width:\s*\d{3,}px/m);
  });
});
