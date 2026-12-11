import { describe, expect, it } from 'vitest';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import {
  GHOST_MAX_ELAPSED_MS,
  GHOST_MAX_INPUTS,
  GHOST_MAX_TICK,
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
  type GhostLedgerEntry,
} from '../../src/share/ghost-ledger';
import {
  SAVE_FILE_MAX_BYTES,
  applySaveFile,
  exportSaveFile,
  type SaveFileStorage,
} from '../../src/share/save-file';

/**
 * Export/import round trip for the ghost ledger at its retention limits (#1106).
 *
 * This file is deliberately self-contained instead of importing the fixtures in
 * `tests/unit/ghost-ledger.test.ts`: importing that file would register its
 * whole suite twice. It covers the two worst legal ledgers the byte budget has
 * to keep exportable:
 *
 * - scenario A: `GhostLedger.append` receives {@link GHOST_LEDGER_LIMIT} unique
 *   runs, each at the ghost contract's 2048-input ceiling with byte-maximal
 *   field values, so the byte budget must evict entries before the 20-entry cap;
 * - scenario B: an older client already stored {@link GHOST_LEDGER_LIMIT}
 *   maximal runs without the byte budget, so the payload is over the 512 KiB
 *   save-file ceiling until `read()` writes the trimmed ledger back.
 *
 * Both scenarios then export the save, apply it to a fresh store and compare the
 * `playground:v1:ghost.history` bytes with `Buffer.equals`. If the byte budget
 * ever regressed to the old "slice to 20 entries" rule, the append in scenario
 * A and the pre-trim export in scenario B would exceed `SAVE_FILE_MAX_BYTES`,
 * so the export assertions below would fail.
 */

const NAMESPACE = 'playground:v1';
const LEDGER_KEY = `${NAMESPACE}:${GHOST_LEDGER_STORAGE_KEY}`;
const REPORT_KEY = `${NAMESPACE}:report.history`;
const DAILY_KEY = `${NAMESPACE}:daily.history`;

/** Caller-injected export/save time; nothing in these tests reads a clock. */
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);

const REPORT_VALUE = '{"version":1,"entries":[{"game":"snake","score":42}]}';
const DAILY_VALUE = '{"version":1,"entries":[{"day":"2026-01-01","value":7}]}';

/**
 * In-memory storage that satisfies both the `KeyValueStore` surface
 * `StorageService` wraps and the enumerable `SaveFileStorage` surface the
 * save export/apply functions need.
 */
class MemoryStore implements KeyValueStore, SaveFileStorage {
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
    this.writes.push(key);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

/** UTF-8 byte length of one string, matching what storage and export count. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** One worst-case legal run: 2048 inputs and byte-maximal legal field values. */
function worstCaseRun(seed: number): GhostRun {
  const validation = validateGhostRun({
    version: GHOST_RUN_VERSION,
    // Both the widest seed and the widest opening are still legal.
    seed,
    firstTelegraphTicks: GHOST_MAX_TICK,
    inputs: Array.from({ length: GHOST_MAX_INPUTS }, (_unused, index) => ({
      // `charge` is one of the two longest action names.
      action: 'charge',
      // ceil keeps the schedule non-decreasing and ends at GHOST_MAX_TICK
      // exactly, so most ticks serialize with five digits.
      tick: Math.ceil((index * GHOST_MAX_TICK) / (GHOST_MAX_INPUTS - 1)),
    })),
    result: {
      // `lost` is the longest legal status; the other fields are their maxima.
      status: 'lost',
      elapsedMs: GHOST_MAX_ELAPSED_MS,
      perfects: GHOST_MAX_INPUTS,
    },
  });
  if (!validation.ok) {
    throw new Error(`worst-case fixture was rejected: ${validation.code}`);
  }
  return validation.run;
}

/** `GHOST_LEDGER_LIMIT` unique worst-case entries, oldest first. */
function worstCaseEntries(): GhostLedgerEntry[] {
  return Array.from({ length: GHOST_LEDGER_LIMIT }, (_unused, index) => ({
    game: GHOST_LEDGER_GAME_ID,
    at: NOW + index,
    // Distinct 16-digit safe integers maximize every entry's seed width.
    run: worstCaseRun(Number.MAX_SAFE_INTEGER - index),
  }));
}

/** Serialize a ledger exactly the way the module writes it. */
function ledgerText(entries: readonly GhostLedgerEntry[]): string {
  return JSON.stringify({ version: GHOST_LEDGER_VERSION, entries });
}

/** Serialized byte size of one entry living alone in the ledger payload. */
function singleEntryBytes(entry: GhostLedgerEntry): number {
  return utf8Length(ledgerText([entry]));
}

/** The first retained entry, asserting the ledger is not empty. */
function newestEntry(entries: readonly GhostLedgerEntry[]): GhostLedgerEntry {
  const [newest] = entries;
  if (newest === undefined) {
    throw new Error('expected at least one retained ledger entry');
  }
  return newest;
}

/** Assert two storage values are the same UTF-8 bytes, not merely equal text. */
function expectSameUtf8(
  actual: string | null,
  expected: string | null,
): void {
  expect(actual).not.toBeNull();
  expect(expected).not.toBeNull();
  expect(
    Buffer.from(actual ?? '', 'utf8').equals(
      Buffer.from(expected ?? '', 'utf8'),
    ),
  ).toBe(true);
}

/** Export one store's save file, failing the test when the exporter refuses. */
function exportSave(source: MemoryStore): string {
  const exported = exportSaveFile(source, { exportedAt: NOW });
  expect(exported.ok).toBe(true);
  if (!exported.ok) {
    throw new Error(`export failed: ${exported.code}`);
  }
  return exported.text;
}

/** Apply one exported save to a fresh store, failing on rejection. */
function applySave(target: MemoryStore, text: string): void {
  const applied = applySaveFile(target, text, { mode: 'replace' });
  expect(applied.ok).toBe(true);
  if (!applied.ok) {
    throw new Error(`apply failed: ${applied.code}`);
  }
}

describe('ghost ledger worst-case legal save round trip', () => {
  it('bounds twenty maximal appended runs and round-trips the export', () => {
    const source = new MemoryStore();
    const ledger = new GhostLedger(new StorageService(source, NAMESPACE));
    const appended = worstCaseEntries();

    for (const entry of appended) {
      expect(ledger.append(entry.run, entry.at)).toBe(true);
    }

    const entries = ledger.list();
    const newest = newestEntry(entries);
    const stored = source.getItem(LEDGER_KEY) ?? '';
    // The acceptance bound: max(byte budget, newest run alone). A single
    // worst-case run is larger than the whole budget, so only the newest one
    // can be retained and the stored bytes equal that single-entry payload.
    expect(utf8Length(stored)).toBeLessThanOrEqual(
      Math.max(GHOST_LEDGER_MAX_BYTES, singleEntryBytes(newest)),
    );
    expect(entries.length).toBe(1);
    expect(newest.run.seed).toBe(
      Number.MAX_SAFE_INTEGER - (GHOST_LEDGER_LIMIT - 1),
    );
    expect(newest.at).toBe(NOW + GHOST_LEDGER_LIMIT - 1);

    // Falsification guard: the same 20 entries without byte trimming exceed
    // the save ceiling, so the old "slice to 20 entries" rule would make the
    // export below return `too-large` instead of `ok`.
    expect(utf8Length(ledgerText(appended))).toBeGreaterThan(
      SAVE_FILE_MAX_BYTES,
    );

    const exportedText = exportSave(source);
    const target = new MemoryStore();
    applySave(target, exportedText);

    expectSameUtf8(target.getItem(LEDGER_KEY), stored);
    expect(
      new GhostLedger(new StorageService(target, NAMESPACE)).list(),
    ).toEqual(entries);
  });

  it('trims and rewrites a legacy over-budget ledger, then round-trips it', () => {
    const source = new MemoryStore();
    const seeded = worstCaseEntries();
    source.setItem(LEDGER_KEY, ledgerText(seeded));
    source.setItem(REPORT_KEY, REPORT_VALUE);
    source.setItem(DAILY_KEY, DAILY_VALUE);

    const oversized = source.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(oversized)).toBeGreaterThan(SAVE_FILE_MAX_BYTES);

    // The pre-budget client's ledger is unexportable as-is. Showing the
    // failure here pins the regression the byte budget fixes: reverting the
    // trim would leave `list()` unchanged and this export `too-large`.
    const rejected = exportSaveFile(source, { exportedAt: NOW });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) {
      throw new Error('an over-budget legacy ledger must not export');
    }
    expect(rejected.code).toBe('too-large');

    source.writes.length = 0;
    const ledger = new GhostLedger(new StorageService(source, NAMESPACE));
    const entries = ledger.list();
    const newest = newestEntry(entries);

    // Reading persisted the trimmed payload back to the same key.
    expect(source.writes).toEqual([LEDGER_KEY]);
    const trimmed = source.getItem(LEDGER_KEY) ?? '';
    expect(utf8Length(trimmed)).toBeLessThanOrEqual(
      Math.max(GHOST_LEDGER_MAX_BYTES, singleEntryBytes(newest)),
    );
    expect(entries.length).toBe(1);
    expect(newest.at).toBe(NOW + GHOST_LEDGER_LIMIT - 1);
    // Trimming the ledger never touches the other stored keys.
    expect(source.getItem(REPORT_KEY)).toBe(REPORT_VALUE);
    expect(source.getItem(DAILY_KEY)).toBe(DAILY_VALUE);

    const exportedText = exportSave(source);
    const target = new MemoryStore();
    applySave(target, exportedText);

    expectSameUtf8(target.getItem(LEDGER_KEY), trimmed);
    expect(
      new GhostLedger(new StorageService(target, NAMESPACE)).list(),
    ).toEqual(entries);
    expectSameUtf8(target.getItem(REPORT_KEY), source.getItem(REPORT_KEY));
    expectSameUtf8(target.getItem(DAILY_KEY), source.getItem(DAILY_KEY));
  });
});
