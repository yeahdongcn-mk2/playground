import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import { recordDaily, recordReportCard } from '../../src/games/report-record';
import { readAchievementProgress } from '../../src/share/achievements';
import type { DailyGameId } from '../../src/share/daily';
import {
  DAILY_RECORD_STORAGE_KEY,
  createDailyRecords,
} from '../../src/share/daily-record';
import type { ReportCard } from '../../src/share/report-card';
import {
  createReportHistory,
  REPORT_HISTORY_STORAGE_KEY,
} from '../../src/share/report-history';

const NAMESPACE = 'test:v1';
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const DAILY_DATE = '2026-12-07';
const DAILY_KEY = `${NAMESPACE}:${DAILY_RECORD_STORAGE_KEY}`;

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
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [1, 2],
    timeLabel: '2026-01-01 12:00',
    accent: '#a3e635',
    ...overrides,
  };
}

function createStorage(store: MemoryStore = new MemoryStore()): StorageService {
  return new StorageService(store, NAMESPACE);
}

/** Read the history through a fresh instance, as the `#/records` page will. */
function read(store: MemoryStore) {
  return createReportHistory(createStorage(store)).list();
}

/** Read the daily records through a fresh instance, as `#/daily` will. */
function readDaily(store: MemoryStore) {
  return createDailyRecords(createStorage(store)).list();
}

afterEach(() => {
  vi.useRealTimers();
});

describe('recordReportCard', () => {
  it('appends exactly one card at the caller-injected time', () => {
    const store = new MemoryStore();
    const storage = createStorage(store);

    recordReportCard(card(), storage, NOW);

    expect(read(store)).toEqual([{ card: card(), at: NOW }]);
  });

  it('keeps a repeated card out of the history even at a different time', () => {
    const store = new MemoryStore();
    const storage = createStorage(store);

    recordReportCard(card(), storage, NOW);
    recordReportCard(card(), storage, NOW + 60_000);

    expect(read(store)).toEqual([{ card: card(), at: NOW }]);
  });

  it('counts the play but keeps a card that fails the shared contract out of the history', () => {
    const store = new MemoryStore();
    const storage = createStorage(store);

    recordReportCard(
      { ...card(), primaryNumber: Number.NaN } as ReportCard,
      storage,
      NOW,
    );

    expect(read(store)).toEqual([]);
    expect(readAchievementProgress(storage).plays.snake).toBe(1);
  });

  it('does not throw when the storage reads and writes fail', () => {
    const storage = new StorageService(new ThrowingStore(), NAMESPACE);

    expect(() => recordReportCard(card(), storage, NOW)).not.toThrow();
  });

  it('uses the current clock when the caller omits the time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const store = new MemoryStore();
    const storage = createStorage(store);

    recordReportCard(card(), storage);

    expect(read(store)).toEqual([{ card: card(), at: NOW }]);
  });

  it('lets a fresh history instance read the saved record back', () => {
    const store = new MemoryStore();

    recordReportCard(card(), createStorage(store), NOW);

    const reloaded = createReportHistory(createStorage(store));
    expect(reloaded.list()).toEqual([{ card: card(), at: NOW }]);
    expect(store.values.has(`${NAMESPACE}:${REPORT_HISTORY_STORAGE_KEY}`)).toBe(
      true,
    );
  });

  it('stays silent when storage is missing', () => {
    expect(() => recordReportCard(card(), null)).not.toThrow();
    expect(() => recordReportCard(card(), undefined)).not.toThrow();
  });
});

describe('recordDaily', () => {
  it('saves the first card for a date and exposes it to a fresh reader', () => {
    const store = new MemoryStore();

    recordDaily(DAILY_DATE, 'snake', card(), createStorage(store));

    expect(store.values.has(DAILY_KEY)).toBe(true);
    expect(readDaily(store)).toEqual([
      { date: DAILY_DATE, game: 'snake', card: card() },
    ]);
  });

  it('leaves the stored payload byte-identical on a second same-day write', () => {
    const store = new MemoryStore();
    const storage = createStorage(store);

    recordDaily(DAILY_DATE, 'snake', card(), storage);
    const firstPayload = store.values.get(DAILY_KEY);
    expect(firstPayload).toBeTypeOf('string');

    recordDaily(DAILY_DATE, 'snake', card({ primaryNumber: 99 }), storage);

    expect(store.values.get(DAILY_KEY)).toBe(firstPayload);
    expect(readDaily(store)).toEqual([
      { date: DAILY_DATE, game: 'snake', card: card() },
    ]);
  });

  it('stays silent when storage is missing', () => {
    expect(() => recordDaily(DAILY_DATE, 'snake', card(), null)).not.toThrow();
    expect(() =>
      recordDaily(DAILY_DATE, 'snake', card(), undefined),
    ).not.toThrow();
  });

  it('does not throw when the storage reads and writes fail', () => {
    const storage = new StorageService(new ThrowingStore(), NAMESPACE);

    expect(() => recordDaily(DAILY_DATE, 'snake', card(), storage)).not.toThrow();
  });

  it('silently ignores an invalid card, date or game', () => {
    const store = new MemoryStore();
    const storage = createStorage(store);

    recordDaily(
      DAILY_DATE,
      'snake',
      { ...card(), primaryNumber: Number.NaN } as ReportCard,
      storage,
    );
    recordDaily('2026-02-30', 'snake', card(), storage);
    recordDaily(
      DAILY_DATE,
      'blank' as unknown as DailyGameId,
      card(),
      storage,
    );

    expect(store.values.has(DAILY_KEY)).toBe(false);
  });

  it('keeps the daily and report histories in separate keys', () => {
    const store = new MemoryStore();
    const storage = createStorage(store);

    recordDaily(DAILY_DATE, 'snake', card(), storage);
    recordReportCard(card(), storage, NOW);

    expect(readDaily(store)).toEqual([
      { date: DAILY_DATE, game: 'snake', card: card() },
    ]);
    expect(read(store)).toEqual([{ card: card(), at: NOW }]);
  });
});

describe('report-record module source', () => {
  const SOURCE = readFileSync(
    new URL('../../src/games/report-record.ts', import.meta.url),
    'utf8',
  );

  /** Drop block and line comments so explanatory text cannot trip the guards. */
  function stripComments(source: string): string {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/[^\n]*/g, '$1');
  }

  it('imports only the shared achievement, report and daily modules and core/storage', () => {
    const code = stripComments(SOURCE);
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)]
      .map((match) => match[1] ?? '')
      .sort();

    expect(specifiers).toEqual([
      '../core/storage',
      '../share/achievements',
      '../share/daily',
      '../share/daily-record',
      '../share/report-card',
      '../share/report-history',
    ]);
  });

  it('keeps share/daily type-only and imports the daily and achievement writers as values', () => {
    const code = stripComments(SOURCE);

    expect(code).toMatch(
      /import\s+type\s+\{[^}]*\bDailyGameId\b[^}]*\}\s+from\s+'\.\.\/share\/daily'/,
    );
    expect(code).toMatch(
      /import\s+\{[^}]*\bcreateDailyRecords\b[^}]*\}\s+from\s+'\.\.\/share\/daily-record'/,
    );
    expect(code).toMatch(
      /import\s+\{[^}]*\brecordAchievementPlay\b[^}]*\}\s+from\s+'\.\.\/share\/achievements'/,
    );
    expect(code).not.toMatch(
      /import\s+\{[^}]*\}\s+from\s+'\.\.\/share\/daily'/,
    );
  });

  it('never imports a game view or scene', () => {
    const code = stripComments(SOURCE);
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1] ?? '',
    );

    for (const specifier of specifiers) {
      expect(specifier).not.toMatch(/(?:^|\/)(?:view|scene)(?:\.ts)?$/);
      expect(specifier).not.toMatch(/\/games\//);
    }
  });

  it('is a thin write wrapper without DOM, network or canvas access', () => {
    const code = stripComments(SOURCE);

    expect(code).toContain('createReportHistory(storage)');
    expect(code).toContain('.append(card, at)');
    expect(code).toContain('createDailyRecords(storage)');
    expect(code).toContain('.add(date, gameId, card)');
    expect(code).not.toMatch(/\bdocument\b/);
    expect(code).not.toMatch(/\bwindow\b/);
    expect(code).not.toMatch(/\bfetch\b/);
    expect(code).not.toMatch(/\bXMLHttpRequest\b/);
    expect(code).not.toMatch(/\bWebSocket\b/);
    expect(code).not.toMatch(/\blocalStorage\b/);
    expect(code).not.toMatch(/\bsessionStorage\b/);
    expect(code).not.toMatch(/\bcanvas\b/);
  });
});
