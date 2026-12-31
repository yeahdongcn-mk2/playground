import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import type { ReportCard } from '../../src/share/report-card';
import {
  REPORT_HISTORY_LIMIT,
  REPORT_HISTORY_STORAGE_KEY,
  REPORT_HISTORY_VERSION,
  ReportHistory,
  createReportHistory,
  type ReportHistoryClock,
} from '../../src/share/report-history';

const NAMESPACE = 'test:v1';
const KEY = `${NAMESPACE}:${REPORT_HISTORY_STORAGE_KEY}`;
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);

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

class ThrowingStore implements KeyValueStore {
  getItem(): string | null {
    throw new Error('storage unavailable');
  }

  setItem(): void {
    throw new Error('quota exceeded');
  }

  removeItem(): void {
    throw new Error('storage unavailable');
  }
}

function card(overrides: Partial<ReportCard> = {}): ReportCard {
  return {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'ended',
    primaryNumber: 12,
    secondaryNumbers: [1, 2],
    timeLabel: '2026-01-01 12:00',
    accent: '#a3e635',
    ...overrides,
  };
}

function createHistory(
  store: MemoryStore = new MemoryStore(),
  clock: ReportHistoryClock | null = null,
): { store: MemoryStore; history: ReportHistory } {
  return {
    store,
    history: new ReportHistory(new StorageService(store, NAMESPACE), clock),
  };
}

function seed(store: MemoryStore, payload: unknown): void {
  store.setItem(KEY, JSON.stringify(payload) ?? 'null');
}

function storedEntry(at: number, overrides: Partial<ReportCard> = {}) {
  return { at, card: card(overrides) };
}

describe('ReportHistory append and list', () => {
  it('appends at the caller-injected time and reads the record back', () => {
    const { history } = createHistory();
    const first = card();

    history.append(first, NOW);

    expect(history.list()).toEqual([{ card: first, at: NOW }]);
  });

  it('returns records in descending injected time', () => {
    const { history } = createHistory();

    history.append(card({ primaryNumber: 2 }), NOW + 2_000);
    history.append(card({ primaryNumber: 3 }), NOW + 3_000);
    history.append(card({ primaryNumber: 1 }), NOW + 1_000);

    expect(history.list().map((entry) => entry.at)).toEqual([
      NOW + 3_000,
      NOW + 2_000,
      NOW + 1_000,
    ]);
    expect(history.list().map((entry) => entry.card.primaryNumber)).toEqual([
      3, 2, 1,
    ]);
  });

  it('orders later saves above earlier saves at the same injected time', () => {
    const { history } = createHistory();

    history.append(card({ primaryNumber: 1 }), NOW);
    history.append(card({ primaryNumber: 2 }), NOW);

    expect(history.list().map((entry) => entry.card.primaryNumber)).toEqual([
      2, 1,
    ]);
  });

  it('keeps only the newest REPORT_HISTORY_LIMIT records', () => {
    const { store, history } = createHistory();

    for (let index = 0; index < REPORT_HISTORY_LIMIT + 1; index += 1) {
      history.append(card({ primaryNumber: index }), NOW + index * 1_000);
    }

    const entries = history.list();
    expect(entries).toHaveLength(REPORT_HISTORY_LIMIT);
    expect(entries[0]?.at).toBe(NOW + REPORT_HISTORY_LIMIT * 1_000);
    expect(entries[0]?.card.primaryNumber).toBe(REPORT_HISTORY_LIMIT);
    expect(entries.at(-1)?.at).toBe(NOW + 1_000);
    // The first (oldest) record was pushed out by the 31st append.
    expect(entries.some((entry) => entry.card.primaryNumber === 0)).toBe(false);

    const parsed = JSON.parse(store.values.get(KEY) ?? '{}') as {
      entries?: unknown[];
    };
    expect(parsed.entries).toHaveLength(REPORT_HISTORY_LIMIT);
  });

  it('keeps the newest save when equal times fill the cap', () => {
    const { store, history } = createHistory();

    for (let index = 0; index < REPORT_HISTORY_LIMIT + 1; index += 1) {
      history.append(card({ primaryNumber: index }), NOW);
    }

    const entries = history.list();
    expect(entries).toHaveLength(REPORT_HISTORY_LIMIT);
    // The later save wins the tie and the oldest equal-time save is dropped.
    expect(entries[0]?.card.primaryNumber).toBe(REPORT_HISTORY_LIMIT);
    expect(entries.at(-1)?.card.primaryNumber).toBe(1);
    expect(entries.some((entry) => entry.card.primaryNumber === 0)).toBe(false);

    const parsed = JSON.parse(store.values.get(KEY) ?? '{}') as {
      entries?: unknown[];
    };
    expect(parsed.entries).toHaveLength(REPORT_HISTORY_LIMIT);
  });

  it('treats the same card content as one record even at a different time', () => {
    const { history } = createHistory();
    const first = card();

    history.append(first, NOW);
    // The same object again and a freshly built equal object are both no-ops.
    history.append(first, NOW + 1_000);
    history.append(card(), NOW + 2_000);

    expect(history.list()).toEqual([{ card: first, at: NOW }]);

    history.append(card({ primaryNumber: 13 }), NOW + 3_000);
    expect(history.list()).toHaveLength(2);
  });

  it('reads a clock injected at construction when append omits the time', () => {
    let now = NOW;
    const { history } = createHistory(new MemoryStore(), () => now);

    history.append(card());
    now += 5_000;
    history.append(card({ primaryNumber: 14 }));

    expect(history.list().map((entry) => entry.at)).toEqual([
      NOW + 5_000,
      NOW,
    ]);
  });

  it('does not fall back to a global clock when neither time source exists', () => {
    const { store, history } = createHistory();

    expect(() => history.append(card())).not.toThrow();
    expect(history.list()).toEqual([]);
    expect(store.values.size).toBe(0);
  });

  it('ignores non-finite injected times', () => {
    const { history } = createHistory();

    for (const at of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      history.append(card(), at);
    }

    expect(history.list()).toEqual([]);
  });

  it('ignores an invalid card instead of poisoning the whole table', () => {
    const { history } = createHistory();
    const unknownGame = { ...card(), gameId: 'poker' } as unknown as ReportCard;
    const missingFields = { gameId: 'snake' } as unknown as ReportCard;

    expect(() => history.append(unknownGame, NOW)).not.toThrow();
    expect(() => history.append(missingFields, NOW + 1_000)).not.toThrow();
    expect(history.list()).toEqual([]);

    history.append(card(), NOW + 2_000);
    expect(history.list()).toHaveLength(1);
  });

  it('rejects a card with a sparse number array instead of poisoning the table', () => {
    const { store, history } = createHistory();
    history.append(card(), NOW);

    const sparse: number[] = [];
    sparse.length = 3;
    sparse[0] = 1;
    sparse[2] = 2;
    expect(() =>
      history.append(card({ secondaryNumbers: sparse }), NOW + 1_000),
    ).not.toThrow();

    // The odd card is ignored and the existing record still decodes; without
    // the dense-array guard the write would persist `[1,null,2]` and the next
    // read would clear the whole key.
    expect(history.list()).toEqual([{ card: card(), at: NOW }]);
    const reloaded = new ReportHistory(new StorageService(store, NAMESPACE));
    expect(reloaded.list()).toEqual([{ card: card(), at: NOW }]);
  });

  it('returns copies so a caller cannot rewrite stored history', () => {
    const { history } = createHistory();
    history.append(card(), NOW);

    const first = history.list();
    const mutable = first[0] as unknown as {
      at: number;
      card: { primaryNumber: number };
    };
    mutable.at = 0;
    mutable.card.primaryNumber = 99;
    first.length = 0;

    const second = history.list();
    expect(second).toHaveLength(1);
    expect(second[0]?.at).toBe(NOW);
    expect(second[0]?.card.primaryNumber).toBe(12);
  });

  it('stores one versioned key and survives a new instance', () => {
    const { store, history } = createHistory();

    history.append(card(), NOW);
    history.append(card({ primaryNumber: 13 }), NOW + 1_000);

    expect(store.values.size).toBe(1);
    const parsed = JSON.parse(store.values.get(KEY) ?? '{}') as {
      version?: unknown;
      entries?: unknown;
    };
    expect(parsed.version).toBe(REPORT_HISTORY_VERSION);
    expect(parsed.entries).toHaveLength(2);

    const reloaded = new ReportHistory(new StorageService(store, NAMESPACE));
    expect(reloaded.list()).toEqual(history.list());
  });

  it('returns an empty list for a missing key without writing one', () => {
    const { store, history } = createHistory();

    expect(history.list()).toEqual([]);
    expect(store.values.size).toBe(0);
  });

  it('orders stored records on read even when the payload is unsorted', () => {
    const store = new MemoryStore();
    seed(store, {
      version: REPORT_HISTORY_VERSION,
      entries: [
        storedEntry(NOW, { primaryNumber: 1 }),
        storedEntry(NOW + 2_000, { primaryNumber: 3 }),
        storedEntry(NOW + 1_000, { primaryNumber: 2 }),
      ],
    });
    const history = new ReportHistory(new StorageService(store, NAMESPACE));

    expect(history.list().map((entry) => entry.card.primaryNumber)).toEqual([
      3, 2, 1,
    ]);
  });
});

describe('ReportHistory recovery', () => {
  it('falls back to an empty list for corrupt JSON and removes the key', () => {
    const { store, history } = createHistory();
    store.setItem(KEY, '{not json');

    expect(history.list()).toEqual([]);
    expect(store.values.has(KEY)).toBe(false);
  });

  it('falls back to an empty list for an empty stored string', () => {
    const { store, history } = createHistory();
    store.setItem(KEY, '');

    expect(history.list()).toEqual([]);
    expect(store.values.has(KEY)).toBe(false);
  });

  it('falls back to an empty list for old or unknown schema versions', () => {
    const { store, history } = createHistory();

    for (const version of [0, 2, '1']) {
      seed(store, { version, entries: [storedEntry(NOW)] });

      expect(history.list()).toEqual([]);
      expect(store.values.has(KEY)).toBe(false);
    }
  });

  it('falls back to an empty list for a malformed payload structure', () => {
    const { store, history } = createHistory();
    const payloads: unknown[] = [
      null,
      [],
      { version: REPORT_HISTORY_VERSION },
      { version: REPORT_HISTORY_VERSION, entries: {} },
      { version: REPORT_HISTORY_VERSION, entries: [null] },
    ];

    for (const payload of payloads) {
      seed(store, payload);

      expect(history.list()).toEqual([]);
      expect(store.values.has(KEY)).toBe(false);
    }
  });

  it('falls back to an empty list for invalid stored fields', () => {
    const { store, history } = createHistory();
    const payloads: unknown[] = [
      { version: REPORT_HISTORY_VERSION, entries: [{ at: 'now', card: card() }] },
      {
        version: REPORT_HISTORY_VERSION,
        entries: [{ at: Number.POSITIVE_INFINITY, card: card() }],
      },
      {
        version: REPORT_HISTORY_VERSION,
        entries: [{ at: NOW, card: { ...card(), accent: 'red' } }],
      },
      {
        version: REPORT_HISTORY_VERSION,
        entries: [{ at: NOW, card: { ...card(), gameId: 'poker' } }],
      },
      {
        version: REPORT_HISTORY_VERSION,
        entries: [
          { at: NOW, card: { ...card(), secondaryNumbers: [1, 'two'] } },
        ],
      },
    ];

    for (const payload of payloads) {
      seed(store, payload);

      expect(history.list()).toEqual([]);
      expect(store.values.has(KEY)).toBe(false);
    }
  });

  it('falls back for a stored time that JSON parses to Infinity', () => {
    const { store, history } = createHistory();
    // JSON has no Infinity literal, but a huge exponent parses to `Infinity`,
    // which exercises the finite-number branch that a JSON.stringify fixture
    // would silently turn into `null`.
    const payload = JSON.stringify({
      version: REPORT_HISTORY_VERSION,
      entries: [{ at: 0, card: card() }],
    }).replace('"at":0', '"at":1e400');
    store.setItem(KEY, payload);

    expect(history.list()).toEqual([]);
    expect(store.values.has(KEY)).toBe(false);
  });

  it('clear removes only its own key', () => {
    const { store, history } = createHistory();
    store.setItem(`${NAMESPACE}:snake.lastPlayed`, '123');
    history.append(card(), NOW);

    history.clear();

    expect(history.list()).toEqual([]);
    expect(store.values.has(KEY)).toBe(false);
    expect(store.values.get(`${NAMESPACE}:snake.lastPlayed`)).toBe('123');
  });

  it('never throws when storage is unavailable', () => {
    const history = new ReportHistory(new StorageService(null));

    expect(history.list()).toEqual([]);
    expect(() => history.append(card(), NOW)).not.toThrow();
    expect(() => history.clear()).not.toThrow();
  });

  it('never throws when getItem, setItem and removeItem all throw', () => {
    const history = new ReportHistory(new StorageService(new ThrowingStore()));

    expect(history.list()).toEqual([]);
    expect(() => history.append(card(), NOW)).not.toThrow();
    expect(() => history.clear()).not.toThrow();
  });

  it('keeps reads working when only writes throw', () => {
    const store = new MemoryStore();
    store.setItem(
      KEY,
      JSON.stringify({
        version: REPORT_HISTORY_VERSION,
        entries: [storedEntry(NOW)],
      }),
    );
    const readOnly: KeyValueStore = {
      getItem: (key) => store.getItem(key),
      setItem: () => {
        throw new Error('quota exceeded');
      },
      removeItem: (key) => store.removeItem(key),
    };
    const history = new ReportHistory(new StorageService(readOnly, NAMESPACE));

    expect(history.list()).toHaveLength(1);
    expect(() =>
      history.append(card({ primaryNumber: 13 }), NOW + 1_000),
    ).not.toThrow();
    expect(history.list()).toHaveLength(1);
  });

  it('never throws when corrupt-data cleanup cannot remove the key', () => {
    const store: KeyValueStore = {
      getItem: () => '{not json',
      setItem: () => {},
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const history = new ReportHistory(new StorageService(store, NAMESPACE));

    expect(history.list()).toEqual([]);
  });
});

describe('ReportHistory factory API', () => {
  it('exports the versioned storage contract', () => {
    expect(REPORT_HISTORY_VERSION).toBe(1);
    expect(REPORT_HISTORY_LIMIT).toBe(30);
    expect(REPORT_HISTORY_STORAGE_KEY).toBe('report.history');
  });

  it('creates a history that accepts an injected clock', () => {
    const store = new MemoryStore();
    const history = createReportHistory(
      new StorageService(store, NAMESPACE),
      () => NOW,
    );

    history.append(card());

    expect(history.list()[0]?.at).toBe(NOW);
  });
});

describe('ReportHistory module source', () => {
  const SOURCE = readFileSync(
    new URL('../../src/share/report-history.ts', import.meta.url),
    'utf8',
  );

  /** Drop block and line comments so explanatory text cannot trip the guards. */
  function stripComments(source: string): string {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/[^\n]*/g, '$1');
  }

  it('does not reach the DOM, the network or a global clock', () => {
    const code = stripComments(SOURCE);

    expect(code).not.toMatch(/\bdocument\b/);
    expect(code).not.toMatch(/\bwindow\b/);
    expect(code).not.toMatch(/\bfetch\b/);
    expect(code).not.toMatch(/\blocalStorage\b/);
    expect(code).not.toMatch(/\bsessionStorage\b/);
    expect(code).not.toMatch(/\bDate\.now\b/);
    expect(code).not.toMatch(/\bnew\s+Date\b/);
    expect(code).not.toMatch(/\bperformance\.now\b/);
  });

  it('receives browser storage through core/storage', () => {
    const code = stripComments(SOURCE);

    expect(code).toMatch(/from\s+['"]\.\.\/core\/storage['"]/);
    expect(code).toContain('createBrowserStorage');
  });

  it('reuses the shared validation and stored-envelope helpers', () => {
    const code = stripComments(SOURCE);

    expect(code).toMatch(/from\s+['"]\.\.\/core\/validation['"]/);
    expect(code).toMatch(/from\s+['"]\.\/stored-entries['"]/);
    expect(code).toContain('decodeStoredEnvelope(');
    expect(code).toContain('encodeStoredEnvelope(');
    expect(code).toContain('sortNewestFirst(');
    expect(code).not.toMatch(
      /\bfunction\s+(?:isRecord|isUsableTime|hasDenseNumbers|sortNewestFirst)\b/,
    );
  });
});
