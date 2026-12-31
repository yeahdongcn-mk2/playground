import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import {
  GHOST_MAX_ELAPSED_MS,
  GHOST_MAX_INPUTS,
  GHOST_RUN_VERSION,
  validateGhostRun,
  type GhostRun,
} from '../../src/share/ghost-contract';
import {
  GHOST_LEDGER_GAME_ID,
  GHOST_LEDGER_LIMIT,
  GHOST_LEDGER_MAX_BYTES,
  GHOST_LEDGER_STORAGE_KEY,
  GHOST_LEDGER_VERSION,
  GhostLedger,
  createGhostLedger,
  ghostRunFingerprint,
  type GhostLedgerEntry,
} from '../../src/share/ghost-ledger';
import { GHOST_LINK_GAME_ID } from '../../src/share/ghost-link';
import {
  applySaveFile,
  exportSaveFile,
  type SaveFileStorage,
} from '../../src/share/save-file';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = resolve(ROOT, 'src', 'share', 'ghost-ledger.ts');

const NAMESPACE = 'playground:v1';
const LEDGER_KEY = `${NAMESPACE}:${GHOST_LEDGER_STORAGE_KEY}`;
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);

/**
 * In-memory storage that also records every key read, written or removed.
 *
 * It implements both the `KeyValueStore` surface `StorageService` needs and
 * the enumerable `SaveFileStorage` surface the export/apply round trip needs,
 * so one fixture covers both sides of the contract.
 */
class MemoryStore implements KeyValueStore, SaveFileStorage {
  readonly values = new Map<string, string>();
  readonly reads: string[] = [];
  readonly writes: string[] = [];
  readonly removes: string[] = [];

  get length(): number {
    return this.values.size;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    this.reads.push(key);
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writes.push(key);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.removes.push(key);
    this.values.delete(key);
  }
}

/** Every operation throws, as a blocked or private-mode store would. */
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

/** Reads still succeed, but every write exceeds the quota. */
class FullStore extends MemoryStore {
  override setItem(): void {
    throw new Error('quota exceeded');
  }
}

/** A fresh mutable valid recording every rejection case starts from. */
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

/** A run past the ghost contract's input ceiling, used as oversized data. */
function oversizedInputsRun(): Record<string, unknown> {
  return rawRun({
    inputs: Array.from({ length: GHOST_MAX_INPUTS + 1 }, () => ({
      action: 'block',
      tick: 0,
    })),
    result: { status: 'lost', elapsedMs: 0, perfects: 0 },
  });
}

function createLedger(
  store: MemoryStore = new MemoryStore(),
): { store: MemoryStore; ledger: GhostLedger } {
  return {
    store,
    ledger: new GhostLedger(new StorageService(store, NAMESPACE)),
  };
}

function seed(store: MemoryStore, payload: unknown): void {
  store.setItem(LEDGER_KEY, JSON.stringify(payload));
}

/** UTF-8 byte length of a string, matching what storage and export count. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Parse the raw stored ledger without asserting its shape. */
function storedLedger(store: MemoryStore): {
  version?: unknown;
  entries?: readonly GhostLedgerEntry[];
} {
  return JSON.parse(store.getItem(LEDGER_KEY) ?? '{}') as {
    version?: unknown;
    entries?: readonly GhostLedgerEntry[];
  };
}

/** Serialized byte size of one entry living alone in a ledger payload. */
function singleEntryBytes(entry: GhostLedgerEntry): number {
  return utf8Length(
    JSON.stringify({
      version: GHOST_LEDGER_VERSION,
      entries: [entry],
    }),
  );
}

/**
 * A valid run large enough that twenty copies cannot fit the byte budget.
 *
 * 200 inputs keep every field legal and deterministic while making each entry
 * roughly 6 KiB; the exact retained count is not pinned because JSON grows
 * with tick digits.
 */
function makeLargeRun(seed: number): GhostRun {
  return makeRun({
    seed,
    inputs: Array.from({ length: 200 }, (_unused, index) => ({
      action: 'block',
      tick: index,
    })),
    result: { status: 'lost', elapsedMs: 0, perfects: 0 },
  });
}

/** A legal run at the ghost contract's input ceiling, ~74 KiB once serialized. */
function makeMaxRun(seed: number): GhostRun {
  return makeRun({
    seed,
    inputs: Array.from({ length: GHOST_MAX_INPUTS }, (_unused, index) => ({
      action: 'block',
      tick: index,
    })),
    result: { status: 'lost', elapsedMs: 0, perfects: 0 },
  });
}

describe('ghost ledger contract', () => {
  it('pins the key, version, limit, byte budget and the single supported game', () => {
    expect(GHOST_LEDGER_STORAGE_KEY).toBe('ghost.history');
    expect(GHOST_LEDGER_VERSION).toBe(1);
    expect(GHOST_LEDGER_LIMIT).toBe(20);
    expect(GHOST_LEDGER_MAX_BYTES).toBe(32_768);
    expect(GHOST_LEDGER_GAME_ID).toBe('zhen-sha');
    // The ledger must accept exactly the game the ghost codec opens.
    expect(GHOST_LEDGER_GAME_ID).toBe(GHOST_LINK_GAME_ID);
  });

  it('reads an empty ledger without writing anything', () => {
    const { store, ledger } = createLedger();

    expect(ledger.list()).toEqual([]);
    expect(ledger.latest()).toBeNull();
    expect(store.writes).toEqual([]);
  });

  it('creates a ledger over browser-less storage without throwing', () => {
    const ledger = createGhostLedger();

    expect(ledger.list()).toEqual([]);
    expect(ledger.latest()).toBeNull();
  });
});

describe('ghost ledger append and list', () => {
  it('writes one entry to playground:v1:ghost.history and reads it back', () => {
    const { store, ledger } = createLedger();
    const run = makeRun();

    expect(ledger.append(run, NOW)).toBe(true);

    expect(ledger.list()).toEqual([{ game: 'zhen-sha', at: NOW, run }]);
    expect(ledger.latest()).toEqual({ game: 'zhen-sha', at: NOW, run });

    const raw = store.getItem(LEDGER_KEY);
    expect(raw).not.toBeNull();
    const payload = JSON.parse(raw ?? '{}') as {
      version?: unknown;
      entries?: readonly unknown[];
    };
    expect(payload.version).toBe(GHOST_LEDGER_VERSION);
    expect(payload.entries).toEqual([{ game: 'zhen-sha', at: NOW, run }]);
  });

  it('returns entries in descending injected time', () => {
    const { ledger } = createLedger();

    ledger.append(makeRun({ seed: 1 }), NOW + 2_000);
    ledger.append(makeRun({ seed: 2 }), NOW + 3_000);
    ledger.append(makeRun({ seed: 3 }), NOW + 1_000);

    expect(ledger.list().map((entry) => entry.at)).toEqual([
      NOW + 3_000,
      NOW + 2_000,
      NOW + 1_000,
    ]);
    expect(ledger.list().map((entry) => entry.run.seed)).toEqual([2, 1, 3]);
    expect(ledger.latest()?.run.seed).toBe(2);
  });

  it('keeps a later save above an earlier save at the same injected time', () => {
    const { ledger } = createLedger();

    ledger.append(makeRun({ seed: 1 }), NOW);
    ledger.append(makeRun({ seed: 2 }), NOW);

    expect(ledger.list().map((entry) => entry.run.seed)).toEqual([2, 1]);
  });

  it('keeps only the newest GHOST_LEDGER_LIMIT entries', () => {
    const { store, ledger } = createLedger();

    for (let index = 0; index < GHOST_LEDGER_LIMIT + 1; index += 1) {
      expect(ledger.append(makeRun({ seed: index + 1 }), NOW + index)).toBe(
        true,
      );
    }

    const entries = ledger.list();
    expect(entries).toHaveLength(GHOST_LEDGER_LIMIT);
    expect(entries[0]?.at).toBe(NOW + GHOST_LEDGER_LIMIT);
    expect(entries.at(-1)?.at).toBe(NOW + 1);
    expect(entries.some((entry) => entry.at === NOW)).toBe(false);

    // The write itself must trim: `list()` also slices on read, so only the
    // raw payload proves append did not persist a 21st entry.
    const stored = JSON.parse(store.getItem(LEDGER_KEY) ?? '{}') as {
      entries?: readonly unknown[];
    };
    expect(stored.entries).toHaveLength(GHOST_LEDGER_LIMIT);
  });

  it('keeps the newest save and drops the first one at a tied 20-entry boundary', () => {
    const { store, ledger } = createLedger();

    for (let index = 0; index < GHOST_LEDGER_LIMIT; index += 1) {
      expect(ledger.append(makeRun({ seed: index + 1 }), NOW)).toBe(true);
    }
    expect(
      ledger.append(makeRun({ seed: GHOST_LEDGER_LIMIT + 1 }), NOW),
    ).toBe(true);

    const entries = ledger.list();
    expect(entries).toHaveLength(GHOST_LEDGER_LIMIT);
    expect(entries.map((entry) => entry.run.seed)).toEqual(
      Array.from(
        { length: GHOST_LEDGER_LIMIT },
        (_unused, index) => GHOST_LEDGER_LIMIT + 1 - index,
      ),
    );
    const stored = JSON.parse(store.getItem(LEDGER_KEY) ?? '{}') as {
      entries?: readonly unknown[];
    };
    expect(stored.entries).toHaveLength(GHOST_LEDGER_LIMIT);
  });

  it('rejects a backdated run that a full ledger would immediately drop', () => {
    const { store, ledger } = createLedger();
    for (let index = 0; index < GHOST_LEDGER_LIMIT; index += 1) {
      expect(
        ledger.append(makeRun({ seed: index + 1 }), NOW + index * 1_000),
      ).toBe(true);
    }
    const writesBefore = store.writes.length;

    expect(ledger.append(makeRun({ seed: 99 }), NOW - 1_000)).toBe(false);
    expect(store.writes).toHaveLength(writesBefore);
    expect(ledger.list().map((entry) => entry.run.seed)).toEqual(
      Array.from(
        { length: GHOST_LEDGER_LIMIT },
        (_unused, index) => GHOST_LEDGER_LIMIT - index,
      ),
    );
  });
});

describe('ghost ledger byte budget', () => {
  it('evicts the oldest entries until the payload fits the byte budget', () => {
    const { store, ledger } = createLedger();

    for (let index = 0; index < GHOST_LEDGER_LIMIT; index += 1) {
      expect(ledger.append(makeLargeRun(index + 1), NOW + index)).toBe(true);
    }

    const entries = ledger.list();
    // Twenty ~6 KiB runs cannot fit 32 KiB, so the budget must bite before
    // the 20-entry cap does.
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThan(GHOST_LEDGER_LIMIT);
    // Eviction starts at the oldest injected time: the retained entries are
    // exactly the newest suffix, still newest-first.
    expect(entries.map((entry) => entry.at)).toEqual(
      Array.from(
        { length: entries.length },
        (_unused, index) => NOW + GHOST_LEDGER_LIMIT - 1 - index,
      ),
    );
    expect(entries.map((entry) => entry.run.seed)).toEqual(
      Array.from(
        { length: entries.length },
        (_unused, index) => GHOST_LEDGER_LIMIT - index,
      ),
    );

    const stored = storedLedger(store);
    expect(stored.version).toBe(GHOST_LEDGER_VERSION);
    expect(stored.entries).toEqual(entries);
    const raw = store.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(raw)).toBeLessThanOrEqual(GHOST_LEDGER_MAX_BYTES);
    const newest = entries[0];
    expect(newest).toBeDefined();
    if (newest === undefined) {
      throw new Error('expected a retained newest entry');
    }
    // The acceptance bound: max(budget, newest run alone).
    expect(utf8Length(raw)).toBeLessThanOrEqual(
      Math.max(GHOST_LEDGER_MAX_BYTES, singleEntryBytes(newest)),
    );
  });

  it('keeps the newest run even when it alone exceeds the byte budget', () => {
    const { store, ledger } = createLedger();

    expect(ledger.append(makeMaxRun(1), NOW)).toBe(true);

    const first = ledger.list();
    expect(first.map((entry) => entry.run.seed)).toEqual([1]);
    const firstRaw = store.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(firstRaw)).toBeGreaterThan(GHOST_LEDGER_MAX_BYTES);
    // The oversized single entry is still exactly what is stored, never
    // dropped and never reordered.
    const firstEntry = first[0];
    expect(firstEntry).toBeDefined();
    if (firstEntry === undefined) {
      throw new Error('expected the oversized newest entry');
    }
    expect(utf8Length(firstRaw)).toBe(singleEntryBytes(firstEntry));

    // A newer oversized run evicts the older one instead of evicting itself.
    expect(ledger.append(makeMaxRun(2), NOW + 1_000)).toBe(true);
    expect(ledger.list().map((entry) => entry.run.seed)).toEqual([2]);
    const secondRaw = store.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(secondRaw)).toBeGreaterThan(GHOST_LEDGER_MAX_BYTES);
  });

  it('trims and rewrites an oversized stored ledger when reading', () => {
    const { store, ledger } = createLedger();
    const seededEntries: GhostLedgerEntry[] = Array.from(
      { length: GHOST_LEDGER_LIMIT },
      (_unused, index) => ({
        game: 'zhen-sha',
        at: NOW + index,
        run: makeLargeRun(index + 1),
      }),
    );
    seed(store, { version: GHOST_LEDGER_VERSION, entries: seededEntries });
    const before = store.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(before)).toBeGreaterThan(GHOST_LEDGER_MAX_BYTES);
    store.writes.length = 0;

    const entries = ledger.list();

    expect(entries.length).toBeLessThan(GHOST_LEDGER_LIMIT);
    expect(entries.map((entry) => entry.at)).toEqual(
      Array.from(
        { length: entries.length },
        (_unused, index) => NOW + GHOST_LEDGER_LIMIT - 1 - index,
      ),
    );
    // The trimmed payload is written back to the same key.
    expect(store.writes).toEqual([LEDGER_KEY]);
    const after = store.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(after)).toBeLessThanOrEqual(GHOST_LEDGER_MAX_BYTES);
    expect(storedLedger(store).entries).toEqual(entries);

    // A second read sees a payload that already fits, so it does not write.
    store.writes.length = 0;
    expect(ledger.list()).toEqual(entries);
    expect(store.writes).toEqual([]);
  });
});

describe('ghost ledger deduplication', () => {
  it('does not append the same run twice and keeps the first save time', () => {
    const { store, ledger } = createLedger();
    const first = makeRun({ seed: 1 });

    expect(ledger.append(first, NOW)).toBe(true);
    expect(ledger.append(makeRun({ seed: 2 }), NOW + 2_000)).toBe(true);
    // The duplicate is not the newest entry, so this also pins that append
    // scans the whole retained list instead of only the head.
    expect(ledger.append(makeRun({ seed: 1 }), NOW + 5_000)).toBe(false);

    expect(ledger.list().map((entry) => [entry.run.seed, entry.at])).toEqual([
      [2, NOW + 2_000],
      [1, NOW],
    ]);
    const stored = JSON.parse(store.getItem(LEDGER_KEY) ?? '{}') as {
      entries?: readonly unknown[];
    };
    expect(stored.entries).toHaveLength(2);
  });

  it('fingerprints only the validated run, ignoring identity and extra keys', () => {
    const { ledger } = createLedger();
    const run = makeRun();

    expect(ghostRunFingerprint(run)).toBe(
      ghostRunFingerprint(JSON.parse(JSON.stringify(run)) as GhostRun),
    );
    expect(ghostRunFingerprint(run)).not.toBe(
      ghostRunFingerprint(makeRun({ seed: 8 })),
    );

    expect(ledger.append(run, NOW)).toBe(true);
    const withExtra = { ...run, extra: 'stripped' } as unknown as GhostRun;
    expect(ledger.append(withExtra, NOW + 1)).toBe(false);
    expect(ledger.list()).toHaveLength(1);
  });

  it('fingerprints every replay field and ignores JSON key order', () => {
    const base = makeRun();
    const baseFingerprint = ghostRunFingerprint(base);

    const variants: readonly (readonly [string, GhostRun])[] = [
      ['seed', makeRun({ seed: 8 })],
      ['opening', makeRun({ firstTelegraphTicks: 270 })],
      [
        'inputs',
        makeRun({
          inputs: [
            { action: 'block', tick: 180 },
            { action: 'charge', tick: 560 },
            { action: 'strike', tick: 570 },
          ],
        }),
      ],
      [
        'result status',
        makeRun({
          result: {
            status: 'lost',
            elapsedMs: base.result.elapsedMs,
            perfects: base.result.perfects,
          },
        }),
      ],
      [
        'elapsed',
        makeRun({
          result: {
            status: base.result.status,
            elapsedMs: base.result.elapsedMs + 1,
            perfects: base.result.perfects,
          },
        }),
      ],
      [
        'perfects',
        makeRun({
          result: {
            status: base.result.status,
            elapsedMs: base.result.elapsedMs,
            perfects: 0,
          },
        }),
      ],
      ['version', { ...base, version: 2 } as unknown as GhostRun],
    ];

    for (const [label, variant] of variants) {
      expect(ghostRunFingerprint(variant), label).not.toBe(baseFingerprint);
    }

    const reordered = {
      result: base.result,
      inputs: base.inputs,
      firstTelegraphTicks: base.firstTelegraphTicks,
      seed: base.seed,
      version: base.version,
    } as GhostRun;
    expect(ghostRunFingerprint(reordered)).toBe(baseFingerprint);
  });

  it('deduplicates one run across two ledger instances over the same store', () => {
    const { store, ledger } = createLedger();
    const run = makeRun();
    expect(ledger.append(run, NOW)).toBe(true);

    const other = new GhostLedger(new StorageService(store, NAMESPACE));
    expect(other.append(makeRun(), NOW + 5_000)).toBe(false);
    expect(other.list()).toEqual([{ game: 'zhen-sha', at: NOW, run }]);
  });
});

describe('ghost ledger rejects bad input silently', () => {
  it('rejects invalid runs and never writes them', () => {
    const { store, ledger } = createLedger();
    const invalidRuns: readonly unknown[] = [
      null,
      'not-a-run',
      rawRun({ version: 2 }),
      rawRun({ inputs: 'nope' }),
      rawRun({ result: { status: 'won', elapsedMs: 0, perfects: 5 } }),
      rawRun({
        result: {
          status: 'won',
          elapsedMs: GHOST_MAX_ELAPSED_MS + 1,
          perfects: 0,
        },
      }),
      oversizedInputsRun(),
    ];

    for (const invalid of invalidRuns) {
      let accepted = true;
      expect(() => {
        accepted = ledger.append(invalid as GhostRun, NOW);
      }).not.toThrow();
      expect(accepted).toBe(false);
    }

    expect(ledger.list()).toEqual([]);
    expect(store.writes).toEqual([]);
  });

  it('rejects an unusable injected time', () => {
    const { store, ledger } = createLedger();

    for (const at of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(ledger.append(makeRun(), at)).toBe(false);
    }
    expect(ledger.append(makeRun(), 'later' as unknown as number)).toBe(false);
    expect(ledger.list()).toEqual([]);
    expect(store.writes).toEqual([]);
  });

  it('clears only its own key when the payload is corrupt JSON', () => {
    const { store, ledger } = createLedger();
    const otherKey = `${NAMESPACE}:report.history`;
    store.setItem(otherKey, '{"version":1,"entries":[]}');
    store.setItem(LEDGER_KEY, '{not-json');
    store.removes.length = 0;

    expect(() => ledger.list()).not.toThrow();
    expect(ledger.list()).toEqual([]);
    expect(ledger.latest()).toBeNull();
    expect(store.removes).toEqual([LEDGER_KEY]);
    expect(store.getItem(otherKey)).toBe('{"version":1,"entries":[]}');
    expect(store.getItem(LEDGER_KEY)).toBeNull();
  });

  it('treats a stored empty string as corrupt rather than absent', () => {
    const { store, ledger } = createLedger();
    store.setItem(LEDGER_KEY, '');
    store.removes.length = 0;

    expect(ledger.list()).toEqual([]);
    expect(store.removes).toEqual([LEDGER_KEY]);
    expect(store.getItem(LEDGER_KEY)).toBeNull();
  });

  it.each([
    ['an old version', { version: 0, entries: [] }],
    ['a future version', { version: 2, entries: [] }],
    ['a non-object payload', []],
    ['a null payload', null],
    ['non-array entries', { version: 1, entries: {} }],
  ])('returns an empty ledger for %s', (_label, payload) => {
    const { store, ledger } = createLedger();
    seed(store, payload);

    expect(() => ledger.list()).not.toThrow();
    expect(ledger.list()).toEqual([]);
    expect(store.getItem(LEDGER_KEY)).toBeNull();
  });
});

describe('ghost ledger skips individually bad stored entries', () => {
  it('keeps readable runs while skipping bad games, fields and oversized runs', () => {
    const { store, ledger } = createLedger();
    const first = makeRun({ seed: 1 });
    const second = makeRun({ seed: 2 });
    const duplicateFirst = JSON.parse(JSON.stringify(first)) as GhostRun;

    seed(store, {
      version: 1,
      entries: [
        'not-an-object',
        null,
        { game: 'snake', at: NOW + 5, run: second },
        { game: 'zhen-sha', at: 'soon', run: second },
        { game: 'zhen-sha', at: NOW + 4, run: null },
        { game: 'zhen-sha', at: NOW + 3, run: rawRun({ version: 2 }) },
        { game: 'zhen-sha', at: NOW + 2, run: oversizedInputsRun() },
        { game: 'zhen-sha', at: NOW + 1, run: first },
        { game: 'zhen-sha', at: NOW + 6, run: duplicateFirst },
        { game: 'zhen-sha', at: NOW + 7, run: second },
      ],
    });

    const entries = ledger.list();
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.at)).toEqual([NOW + 7, NOW + 1]);
    expect(entries.map((entry) => entry.run.seed)).toEqual([2, 1]);
    expect(entries.every((entry) => entry.game === 'zhen-sha')).toBe(true);
  });

  it('drops stored entries past the ledger limit when reading', () => {
    const { store, ledger } = createLedger();
    const entries = Array.from(
      { length: GHOST_LEDGER_LIMIT + 5 },
      (_unused, index) => ({
        game: 'zhen-sha',
        at: NOW + index,
        run: makeRun({ seed: index + 1 }),
      }),
    );
    seed(store, { version: 1, entries });

    const readBack = ledger.list();
    expect(readBack).toHaveLength(GHOST_LEDGER_LIMIT);
    expect(readBack[0]?.at).toBe(NOW + GHOST_LEDGER_LIMIT + 4);
    expect(readBack.at(-1)?.at).toBe(NOW + 5);
  });

  it('rebuilds a seeded entry without stray entry or run keys', () => {
    const { store, ledger } = createLedger();
    const run = makeRun();
    seed(store, {
      version: 1,
      entries: [
        {
          game: 'zhen-sha',
          at: NOW,
          extra: 'entry',
          run: { ...(JSON.parse(JSON.stringify(run)) as GhostRun), extra: 'run' },
        },
      ],
    });

    const entries = ledger.list();
    expect(entries).toEqual([{ game: 'zhen-sha', at: NOW, run }]);
    expect(entries[0]).not.toHaveProperty('extra');
    expect(entries[0]?.run).not.toHaveProperty('extra');
  });
});

describe('ghost ledger touches only its own key', () => {
  it('reads and writes playground:v1:ghost.history and leaves other keys intact', () => {
    const { store, ledger } = createLedger();
    const otherKeys = new Map<string, string>([
      [`${NAMESPACE}:report.history`, '{"version":1,"entries":[]}'],
      [`${NAMESPACE}:daily.history`, '{"version":1,"entries":[]}'],
      [
        `${NAMESPACE}:achievement.progress`,
        '{"version":1,"plays":{},"dailyDays":0}',
      ],
      [`${NAMESPACE}:snake.best`, '12'],
      ['other:volume', '0.5'],
    ]);
    for (const [key, value] of otherKeys) {
      store.setItem(key, value);
    }
    store.reads.length = 0;
    store.writes.length = 0;
    store.removes.length = 0;

    ledger.append(makeRun(), NOW);
    expect(store.reads).toEqual([LEDGER_KEY]);
    expect(store.writes).toEqual([LEDGER_KEY]);
    expect(store.removes).toEqual([]);

    store.reads.length = 0;
    ledger.list();
    expect(store.reads).toEqual([LEDGER_KEY]);

    store.removes.length = 0;
    ledger.clear();
    expect(store.removes).toEqual([LEDGER_KEY]);

    for (const [key, value] of otherKeys) {
      expect(store.getItem(key), key).toBe(value);
    }
    expect(store.getItem(LEDGER_KEY)).toBeNull();
  });
});

describe('ghost ledger stays silent when storage fails', () => {
  it('does not throw for a missing store', () => {
    const ledger = new GhostLedger(new StorageService(null, NAMESPACE));

    expect(() => ledger.list()).not.toThrow();
    expect(ledger.list()).toEqual([]);
    let accepted = false;
    expect(() => {
      accepted = ledger.append(makeRun(), NOW);
    }).not.toThrow();
    // Accepted into the computed ledger; a missing store only means the write
    // is silently skipped, never that append changes its return contract.
    expect(accepted).toBe(true);
    expect(ledger.latest()).toBeNull();
    expect(() => ledger.clear()).not.toThrow();
  });

  it('does not throw when every storage call throws', () => {
    const ledger = new GhostLedger(
      new StorageService(new ThrowingStore(), NAMESPACE),
    );

    expect(() => ledger.list()).not.toThrow();
    expect(ledger.list()).toEqual([]);
    let accepted = false;
    expect(() => {
      accepted = ledger.append(makeRun(), NOW);
    }).not.toThrow();
    expect(accepted).toBe(true);
    expect(ledger.latest()).toBeNull();
    expect(() => ledger.clear()).not.toThrow();
  });

  it('does not throw when the store is full', () => {
    const store = new FullStore();
    const ledger = new GhostLedger(new StorageService(store, NAMESPACE));

    let accepted = false;
    expect(() => {
      accepted = ledger.append(makeRun(), NOW);
    }).not.toThrow();
    expect(accepted).toBe(true);
    expect(ledger.list()).toEqual([]);
  });
});

describe('ghost ledger source boundaries', () => {
  const SOURCE = readFileSync(SOURCE_PATH, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(
    /(^|[^:])\/\/[^\n]*/g,
    '$1',
  );

  it('imports only the shared storage, validation, contract, envelope and UTF-8 helpers', () => {
    const specifiers = [...CODE.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)]
      .map((match) => match[1])
      .filter((value): value is string => value !== undefined)
      .sort();

    expect(specifiers).toEqual([
      '../core/storage',
      '../core/validation',
      './ghost-contract',
      './stored-entries',
      './utf8',
    ]);
    expect(CODE).not.toMatch(/\bimport\s*\(/);
    expect(CODE).not.toMatch(/\brequire\s*\(/);
  });

  it('reuses the shared envelope, dedup and UTF-8 helpers', () => {
    expect(CODE).toContain('decodeStoredEntries(');
    expect(CODE).toContain('GHOST_LEDGER_VERSION');
    expect(CODE).toContain('uniqueBy(');
    expect(CODE).toContain('utf8ByteLength(');
    expect(CODE).not.toMatch(
      /\bfunction\s+(?:isPlainObject|sortNewestFirst|utf8ByteLength)\b/,
    );
    expect(CODE).not.toContain('new TextEncoder()');
  });

  it('does not touch the DOM, browser storage directly, a clock or the network', () => {
    const forbidden: readonly (readonly [string, RegExp])[] = [
      ['fetch', /\bfetch\b/],
      ['XMLHttpRequest', /\bXMLHttpRequest\b/],
      ['WebSocket', /\bWebSocket\b/],
      ['direct localStorage', /\blocalStorage\b/],
      ['sessionStorage', /\bsessionStorage\b/],
      ['indexedDB', /\bindexedDB\b/],
      ['document', /\bdocument\b/],
      ['window', /\bwindow\b/],
      ['navigator', /\bnavigator\b/],
      ['Date clock', /\bDate\b/],
      ['performance clock', /\bperformance\b/],
      ['Math.random', /\bMath\s*\.\s*random\b/],
    ];

    for (const [label, pattern] of forbidden) {
      expect(CODE, label).not.toMatch(pattern);
    }
  });

  it('declares exactly the ghost.history key', () => {
    expect(CODE).toContain("'ghost.history'");
    expect(CODE).not.toContain("'report.history'");
    expect(CODE).not.toContain("'daily.history'");
    expect(CODE).not.toContain("'achievement.progress'");
  });
});

/**
 * Export one store's save file and apply it to a fresh store.
 *
 * Returns the restored store after asserting the ledger key's bytes survived
 * unchanged; callers compare the reread ledger when they need the shape too.
 */
function applySaveRoundTrip(source: MemoryStore): MemoryStore {
  const exported = exportSaveFile(source, { exportedAt: NOW });
  if (!exported.ok) {
    throw new Error(`export failed: ${exported.code}`);
  }
  expect(exported.text).toContain(LEDGER_KEY);

  const target = new MemoryStore();
  const applied = applySaveFile(target, exported.text, { mode: 'replace' });
  if (!applied.ok) {
    throw new Error(`apply failed: ${applied.code}`);
  }

  const original = source.getItem(LEDGER_KEY);
  const restored = target.getItem(LEDGER_KEY);
  expect(original).not.toBeNull();
  expect(restored).toBe(original);
  expect(
    Buffer.from(restored ?? '', 'utf8').equals(
      Buffer.from(original ?? '', 'utf8'),
    ),
  ).toBe(true);
  return target;
}

describe('ghost ledger save-file round trip', () => {
  it('restores playground:v1:ghost.history byte for byte after export and apply', () => {
    const source = new MemoryStore();
    const ledger = new GhostLedger(new StorageService(source, NAMESPACE));
    expect(ledger.append(makeRun({ seed: 1 }), NOW)).toBe(true);
    expect(ledger.append(makeRun({ seed: 2 }), NOW + 1_000)).toBe(true);
    source.setItem(`${NAMESPACE}:report.history`, '{"version":1,"entries":[]}');
    source.setItem(`${NAMESPACE}:daily.history`, '{"version":1,"entries":[]}');

    const target = applySaveRoundTrip(source);

    const reread = new GhostLedger(new StorageService(target, NAMESPACE));
    expect(reread.list()).toEqual(ledger.list());
  });

  it('exports and restores a ledger bounded by the byte budget', () => {
    const source = new MemoryStore();
    const ledger = new GhostLedger(new StorageService(source, NAMESPACE));
    for (let index = 0; index < GHOST_LEDGER_LIMIT; index += 1) {
      expect(ledger.append(makeLargeRun(index + 1), NOW + index)).toBe(true);
    }
    source.setItem(`${NAMESPACE}:report.history`, '{"version":1,"entries":[]}');

    const trimmed = source.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(trimmed)).toBeLessThanOrEqual(GHOST_LEDGER_MAX_BYTES);
    const trimmedEntries = ledger.list();
    expect(storedLedger(source).entries).toEqual(trimmedEntries);
    expect(trimmedEntries.length).toBeLessThan(GHOST_LEDGER_LIMIT);

    // Even an allowed oversized single run stays far below the save ceiling,
    // so it must not make the whole save file unexportable.
    expect(ledger.append(makeMaxRun(99), NOW + GHOST_LEDGER_LIMIT)).toBe(true);
    const oversizedSingle = source.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(oversizedSingle)).toBeGreaterThan(GHOST_LEDGER_MAX_BYTES);

    const target = applySaveRoundTrip(source);

    const reread = new GhostLedger(new StorageService(target, NAMESPACE));
    expect(reread.list()).toEqual(ledger.list());
  });
});
