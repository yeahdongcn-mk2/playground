import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runtimeImportsFrom } from '../../tests/unit/import-helpers';
import { StorageService, type KeyValueStore } from '../core/storage';
import {
  RUN_SAVE_GAME_IDS,
  RUN_SAVE_MAX_BYTES,
  RUN_SAVE_VERSION,
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  runSaveStorageKey,
  writeRunSave,
  type RunSaveEntry,
  type RunSaveGameId,
  type RunSaveStorage,
  type RunSaveWriteInput,
} from './run-save';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_MAX_BYTES,
  SAVE_FILE_MAX_KEYS,
  SAVE_FILE_VERSION,
  applySaveFile,
  exportSaveFile,
  type SaveFileStorage,
} from './save-file';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'run-save.ts');
const NAMESPACE = 'playground:v1';
const NOW = Date.UTC(2026, 11, 19, 6, 30, 0);
const DAILY = '2026-12-19';
const SNAKE_RUN_KEY = `${NAMESPACE}:snake.run`;
const TETRIS_RUN_KEY = `${NAMESPACE}:tetris.run`;

const OTHER_KEYS: readonly (readonly [string, string])[] = [
  ['settings.sound', 'on'],
  ['snake.best.normal', '1234'],
  ['report.history', '{"version":1,"entries":[]}'],
  ['daily.history', '{"version":1,"entries":[]}'],
  ['achievement.progress', '{"version":1,"plays":{},"dailyDays":0}'],
  ['ghost.history', '{"version":1,"entries":[]}'],
  ['tetris.run', '{"version":1,"gameId":"tetris","mode":"normal","savedAt":1,"state":{}}'],
];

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

  seed(entries: readonly (readonly [string, string])[]): void {
    for (const [key, value] of entries) {
      this.values.set(`${NAMESPACE}:${key}`, value);
    }
  }

  setRaw(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class ThrowingStorage {
  getString(): string {
    throw new Error('storage unavailable');
  }

  set(): void {
    throw new Error('quota exceeded');
  }

  remove(): void {
    throw new Error('storage unavailable');
  }
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function newStorage(): { store: MemoryStore; storage: StorageService } {
  const store = new MemoryStore();
  return { store, storage: new StorageService(store) };
}

function snapshot(store: MemoryStore): Map<string, string> {
  return new Map(store.values);
}

function expectOtherKeysUnchanged(
  store: MemoryStore,
  before: ReadonlyMap<string, string>,
  allowedChanges: readonly string[],
): void {
  for (const [key, value] of before) {
    if (allowedChanges.includes(key)) {
      continue;
    }
    expect(store.values.has(key), key).toBe(true);
    expect(
      Buffer.from(store.values.get(key) ?? '', 'utf8').equals(
        Buffer.from(value, 'utf8'),
      ),
      key,
    ).toBe(true);
  }
}

function storedEnvelope(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    version: RUN_SAVE_VERSION,
    gameId: 'snake',
    mode: 'normal',
    savedAt: NOW,
    state: { score: 7 },
    ...overrides,
  });
}

function writeRaw(
  storage: RunSaveStorage,
  gameId: string,
  entry: unknown,
): boolean {
  return writeRunSave(
    storage,
    gameId as RunSaveGameId,
    entry as RunSaveWriteInput,
  );
}

function readAny(
  storage: RunSaveStorage,
  gameId: string,
  validator: (state: unknown) => boolean | null = isRecordObject,
): RunSaveEntry<Record<string, unknown>> | null {
  return readRunSave(
    storage,
    gameId as RunSaveGameId,
    validator as (state: unknown) => state is Record<string, unknown>,
  );
}

/** Source with comments removed, so prose cannot satisfy a guard check. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

const RUN_SAVE_DATE_KEY_DUPLICATE_TOKENS = [
  'DATE_KEY_PATTERN',
  '146_097',
  '146097',
  'Date.UTC',
  '\\d{4}',
] as const;

/**
 * Date-key reuse issues for the run-save module source; an empty list means
 * the source imports and calls the shared helper without keeping a second copy.
 */
function runSaveDateKeyGuardIssues(source: string): string[] {
  const code = stripComments(source);
  const issues: string[] = [];
  if (!runtimeImportsFrom(source, './date-key').includes('isCalendarDateKey')) {
    issues.push('must import isCalendarDateKey from ./date-key');
  }
  if (!/\bisCalendarDateKey\s*\(/.test(code)) {
    issues.push('must call isCalendarDateKey()');
  }
  if (/\b(?:function|const|let|var)\s+isCalendarDateKey\b/.test(code)) {
    issues.push('must not define a local isCalendarDateKey');
  }
  if (/year\s*<\s*100/.test(code)) {
    issues.push('must not repeat the low-year shift');
  }
  if (/year\s*\+\s*400/.test(code)) {
    issues.push('must not repeat the low-year shift');
  }
  for (const token of RUN_SAVE_DATE_KEY_DUPLICATE_TOKENS) {
    if (code.includes(token)) {
      issues.push(`must not duplicate ${token}`);
    }
  }
  return issues;
}

describe('run-save contract constants and keys', () => {
  it('publishes version 1, the 64 KiB byte ceiling and the six resumable games', () => {
    expect(RUN_SAVE_VERSION).toBe(1);
    expect(RUN_SAVE_MAX_BYTES).toBe(65_536);
    expect(RUN_SAVE_GAME_IDS).toEqual([
      'snake',
      'tetris',
      '2048',
      'breakout',
      'minesweeper',
      'zhen-sha',
    ]);
    expect(RUN_SAVE_GAME_IDS).not.toContain('blank');
    expect(Object.isFrozen(RUN_SAVE_GAME_IDS)).toBe(true);
  });

  it('maps each game to <gameId>.run and StorageService to the full localStorage key', () => {
    const { store, storage } = newStorage();
    for (const gameId of RUN_SAVE_GAME_IDS) {
      expect(runSaveStorageKey(gameId)).toBe(`${gameId}.run`);
      expect(writeRunSave(storage, gameId, {
        mode: 'normal',
        savedAt: NOW,
        state: {},
      })).toBe(true);
      expect(store.values.has(`${NAMESPACE}:${gameId}.run`)).toBe(true);
    }
  });

  it('keeps the save-file namespace, format, version and ceilings unchanged', () => {
    expect(SAVE_FILE_KEY_PREFIX).toBe('playground:v1:');
    expect(SAVE_FILE_FORMAT).toBe('playground-arcade-save');
    expect(SAVE_FILE_APP).toBe('playground-arcade');
    expect(SAVE_FILE_VERSION).toBe(1);
    expect(SAVE_FILE_MAX_BYTES).toBe(524_288);
    expect(SAVE_FILE_MAX_KEYS).toBe(200);
  });

  it('imports only the shared validation, date-key, stored-envelope and UTF-8 helpers and keeps no duplicate date-key logic', () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');
    const code = stripComments(source);
    const allImports = [
      ...source.matchAll(
        /^\s*import\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm,
      ),
    ].map((match) => match[1]);
    expect(allImports).toEqual([
      '../core/validation',
      './date-key',
      './stored-entries',
      './utf8',
    ]);
    expect(code).toContain('utf8ByteLength(');
    expect(code).not.toMatch(/\bfunction\s+isPlainObject\b/);
    expect(code).not.toContain('new TextEncoder()');
    expect(runSaveDateKeyGuardIssues(source)).toEqual([]);
  });

  it.each([
    {
      name: 'accepts a multi-symbol import from ./date-key',
      candidate: [
        "import { isCalendarDateKey, parseDateKey } from './date-key';",
        "export const ok = isCalendarDateKey('2026-12-07') && parseDateKey('2026-12-07') !== null;",
      ].join('\n'),
      expected: [],
    },
    {
      name: 'fails when isCalendarDateKey is not imported from ./date-key',
      candidate: [
        "import { parseDateKey } from './date-key';",
        "export const ok = isCalendarDateKey('2026-12-07');",
      ].join('\n'),
      expected: ['must import isCalendarDateKey from ./date-key'],
    },
    {
      name: 'fails when isCalendarDateKey is imported but never called',
      candidate: [
        "import { isCalendarDateKey } from './date-key';",
        "export const ok = '2026-12-07';",
      ].join('\n'),
      expected: ['must call isCalendarDateKey()'],
    },
  ])('$name', ({ candidate, expected }) => {
    expect(runSaveDateKeyGuardIssues(candidate)).toEqual(expected);
  });
});

describe('run-save mode mapping', () => {
  it('maps no start and plain starts to normal', () => {
    expect(runSaveModeForStart()).toBe('normal');
    expect(runSaveModeForStart(undefined)).toBe('normal');
    expect(runSaveModeForStart(null)).toBe('normal');
    expect(runSaveModeForStart({})).toBe('normal');
    expect(runSaveModeForStart({ daily: undefined })).toBe('normal');
  });

  it('maps a daily start without challenge or ghost to daily', () => {
    expect(runSaveModeForStart({ daily: DAILY })).toBe('daily');
    expect(
      runSaveModeForStart({ daily: DAILY, challenge: undefined, ghost: undefined }),
    ).toBe('daily');
  });

  it('returns null whenever challenge or ghost is present, even with daily', () => {
    expect(runSaveModeForStart({ challenge: {} })).toBeNull();
    expect(runSaveModeForStart({ ghost: {} })).toBeNull();
    expect(runSaveModeForStart({ daily: DAILY, challenge: {} })).toBeNull();
    expect(runSaveModeForStart({ daily: DAILY, ghost: {} })).toBeNull();
    expect(runSaveModeForStart({ challenge: {}, ghost: {} })).toBeNull();
  });
});

describe('writeRunSave', () => {
  it('writes the canonical envelope to only <gameId>.run', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    const before = snapshot(store);

    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 7, board: [1, 2, 3] },
      }),
    ).toBe(true);

    expect(store.writes).toEqual([SNAKE_RUN_KEY]);
    expect(JSON.parse(store.values.get(SNAKE_RUN_KEY) ?? '')).toEqual({
      version: 1,
      gameId: 'snake',
      mode: 'normal',
      savedAt: NOW,
      state: { score: 7, board: [1, 2, 3] },
    });
    expect(JSON.parse(store.values.get(SNAKE_RUN_KEY) ?? '')).not.toHaveProperty(
      'daily',
    );
    expectOtherKeysUnchanged(store, before, [SNAKE_RUN_KEY]);
    expect(store.removes).toEqual([]);
  });

  it('writes daily envelopes and accepts a full envelope input with matching fields', () => {
    const { store, storage } = newStorage();
    expect(
      writeRunSave(storage, 'snake', {
        version: 1,
        gameId: 'snake',
        mode: 'daily',
        daily: DAILY,
        savedAt: NOW,
        state: { score: 9 },
      }),
    ).toBe(true);
    expect(JSON.parse(store.values.get(SNAKE_RUN_KEY) ?? '')).toEqual({
      version: 1,
      gameId: 'snake',
      mode: 'daily',
      daily: DAILY,
      savedAt: NOW,
      state: { score: 9 },
    });
  });

  it('rejects an envelope whose version or gameId contradicts the write request', () => {
    const { store, storage } = newStorage();
    expect(
      writeRaw(storage, 'snake', {
        version: 2,
        mode: 'normal',
        savedAt: NOW,
        state: {},
      }),
    ).toBe(false);
    expect(
      writeRaw(storage, 'snake', {
        gameId: 'tetris',
        mode: 'normal',
        savedAt: NOW,
        state: {},
      }),
    ).toBe(false);
    expect(store.writes).toEqual([]);
    expect(store.values.size).toBe(0);
  });

  it('rejects every invalid field without touching existing data', () => {
    class Snapshot {
      score = 1;
    }
    const invalidEntries: readonly unknown[] = [
      null,
      undefined,
      'not-an-object',
      { mode: 'challenge', savedAt: NOW, state: {} },
      { mode: 'daily', savedAt: NOW, state: {} },
      { mode: 'daily', daily: '2026-02-30', savedAt: NOW, state: {} },
      { mode: 'daily', daily: '2025-02-29', savedAt: NOW, state: {} },
      { mode: 'daily', daily: '2026-02-29', savedAt: NOW, state: {} },
      { mode: 'daily', daily: '2026-13-01', savedAt: NOW, state: {} },
      { mode: 'daily', daily: '2026-1-1', savedAt: NOW, state: {} },
      { mode: 'daily', daily: '', savedAt: NOW, state: {} },
      { mode: 'normal', daily: 'not-a-day', savedAt: NOW, state: {} },
      { mode: 'normal', savedAt: Number.NaN, state: {} },
      { mode: 'normal', savedAt: Number.POSITIVE_INFINITY, state: {} },
      { mode: 'normal', savedAt: Number.NEGATIVE_INFINITY, state: {} },
      { mode: 'normal', savedAt: '123', state: {} },
      { mode: 'normal', savedAt: NOW, state: null },
      { mode: 'normal', savedAt: NOW, state: [] },
      { mode: 'normal', savedAt: NOW, state: new Date(0) },
      { mode: 'normal', savedAt: NOW, state: new Map([['score', 7]]) },
      { mode: 'normal', savedAt: NOW, state: new Snapshot() },
      {
        mode: 'normal',
        savedAt: NOW,
        state: new Proxy(
          {},
          {
            getPrototypeOf(): never {
              throw new Error('prototype trap');
            },
          },
        ),
      },
      { mode: 'normal', savedAt: NOW, state: 'state' },
      { mode: 'normal', savedAt: NOW, state: 1 },
    ];

    for (const entry of invalidEntries) {
      const { store, storage } = newStorage();
      store.seed(OTHER_KEYS);
      store.setRaw(SNAKE_RUN_KEY, storedEnvelope());
      const before = snapshot(store);
      expect(writeRaw(storage, 'snake', entry)).toBe(false);
      expect(snapshot(store)).toEqual(before);
      expect(store.writes).toEqual([]);
    }
  });

  it('accepts strict calendar day boundaries on write and read', () => {
    for (const daily of ['0099-12-31', '0000-01-01', '2024-02-29']) {
      const { store, storage } = newStorage();
      expect(
        writeRunSave(storage, 'snake', {
          mode: 'daily',
          daily,
          savedAt: NOW,
          state: { score: 1 },
        }),
      ).toBe(true);
      expect(
        readRunSave(storage, 'snake', isRecordObject, {
          mode: 'daily',
          daily,
        }),
      ).toEqual({
        version: 1,
        gameId: 'snake',
        mode: 'daily',
        daily,
        savedAt: NOW,
        state: { score: 1 },
      });
      expect(store.values.has(SNAKE_RUN_KEY)).toBe(true);
      expect(store.removes).toEqual([]);
    }
  });

  it('accepts a null-prototype plain state object', () => {
    const { storage } = newStorage();
    const state: Record<string, unknown> = Object.assign(
      Object.create(null) as Record<string, unknown>,
      { score: 7 },
    );
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state,
      }),
    ).toBe(true);
    expect(readAny(storage, 'snake')?.state).toEqual({ score: 7 });
  });

  it('rejects an unknown game id without touching storage', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    const before = snapshot(store);
    expect(
      writeRaw(storage, 'blank', {
        mode: 'normal',
        savedAt: NOW,
        state: {},
      }),
    ).toBe(false);
    expect(snapshot(store)).toEqual(before);
    expect(store.writes).toEqual([]);
  });

  it('enforces RUN_SAVE_MAX_BYTES on the serialized state UTF-8 bytes', () => {
    const { store, storage } = newStorage();
    const padding =
      RUN_SAVE_MAX_BYTES - JSON.stringify({ pad: '' }).length;
    const exactState = { pad: 'a'.repeat(padding) };
    expect(JSON.stringify(exactState).length).toBe(RUN_SAVE_MAX_BYTES);

    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: exactState,
      }),
    ).toBe(true);
    // The stored envelope includes its own fields on top of the state.
    expect((store.values.get(SNAKE_RUN_KEY) ?? '').length).toBeGreaterThan(
      RUN_SAVE_MAX_BYTES,
    );
    expect(readAny(storage, 'snake')?.state).toEqual(exactState);

    const overByOne = snapshot(store);
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { pad: 'a'.repeat(padding + 1) },
      }),
    ).toBe(false);
    expect(snapshot(store)).toEqual(overByOne);

    // 32770 two-byte characters are fewer than 65536 UTF-16 code units but
    // more than 65536 UTF-8 bytes once the state JSON is included.
    const multibyte = { pad: 'é'.repeat(32_770) };
    expect(JSON.stringify(multibyte).length).toBeLessThan(RUN_SAVE_MAX_BYTES);
    expect(Buffer.byteLength(JSON.stringify(multibyte), 'utf8')).toBeGreaterThan(
      RUN_SAVE_MAX_BYTES,
    );
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: multibyte,
      }),
    ).toBe(false);
    expect(snapshot(store)).toEqual(overByOne);
  });

  it('returns false when the state is not serializable and keeps existing data', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    store.setRaw(SNAKE_RUN_KEY, storedEnvelope());
    const before = snapshot(store);

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: circular,
      }),
    ).toBe(false);
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { big: 1n },
      }),
    ).toBe(false);
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { toJSON: () => undefined },
      }),
    ).toBe(false);
    expect(snapshot(store)).toEqual(before);
    expect(store.writes).toEqual([]);
  });

  it('returns false instead of throwing when storage throws', () => {
    const storage = new ThrowingStorage();
    expect(() =>
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 1 },
      }),
    ).not.toThrow();
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 1 },
      }),
    ).toBe(false);
    expect(
      writeRunSave(null as unknown as RunSaveStorage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 1 },
      }),
    ).toBe(false);
  });
});

describe('readRunSave', () => {
  it('reads back a normal envelope and applies the validator', () => {
    const { store, storage } = newStorage();
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 7 },
      }),
    ).toBe(true);

    const read = readRunSave(
      storage,
      'snake',
      (state): state is { score: number } =>
        isRecordObject(state) && typeof state.score === 'number',
    );
    expect(read).toEqual({
      version: 1,
      gameId: 'snake',
      mode: 'normal',
      savedAt: NOW,
      state: { score: 7 },
    });
    expect(read?.state.score).toBe(7);
    expect(store.removes).toEqual([]);
  });

  it('accepts validators that return a normalised state or a type guard', () => {
    const { storage } = newStorage();
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 7 },
      }),
    ).toBe(true);

    const transformed = readRunSave(storage, 'snake', (state) =>
      isRecordObject(state) && typeof state.score === 'number'
        ? { score: state.score * 2 }
        : null,
    );
    expect(transformed?.state).toEqual({ score: 14 });

    const guard = readRunSave(
      storage,
      'snake',
      (state): state is { score: number } =>
        isRecordObject(state) && typeof state.score === 'number',
    );
    expect(guard?.state).toEqual({ score: 7 });
  });

  it('returns null for a missing key without writing or removing anything', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    const before = snapshot(store);
    expect(readAny(storage, 'snake')).toBeNull();
    expect(snapshot(store)).toEqual(before);
    expect(store.writes).toEqual([]);
    expect(store.removes).toEqual([]);
  });

  it('returns a daily envelope when mode and day match the expectation', () => {
    const { storage } = newStorage();
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'daily',
        daily: DAILY,
        savedAt: NOW,
        state: { score: 3 },
      }),
    ).toBe(true);

    expect(
      readRunSave(
        storage,
        'snake',
        (state): state is { score: number } =>
          isRecordObject(state) && typeof state.score === 'number',
        { mode: 'daily', daily: DAILY },
      ),
    ).toEqual({
      version: 1,
      gameId: 'snake',
      mode: 'daily',
      daily: DAILY,
      savedAt: NOW,
      state: { score: 3 },
    });
  });

  it('returns a normal envelope when the normal mode expectation matches', () => {
    const { store, storage } = newStorage();
    expect(
      writeRunSave(storage, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 7 },
      }),
    ).toBe(true);

    expect(
      readRunSave(storage, 'snake', isRecordObject, { mode: 'normal' }),
    ).toEqual({
      version: 1,
      gameId: 'snake',
      mode: 'normal',
      savedAt: NOW,
      state: { score: 7 },
    });
    expect(store.values.has(SNAKE_RUN_KEY)).toBe(true);
    expect(store.removes).toEqual([]);

    // A normal expectation without `daily` imposes no day constraint, even
    // when the stored normal envelope carries an optional daily key.
    const withDaily = newStorage();
    withDaily.store.seed(OTHER_KEYS);
    withDaily.store.setRaw(SNAKE_RUN_KEY, storedEnvelope({ daily: DAILY }));
    const withDailyBefore = snapshot(withDaily.store);
    expect(
      readRunSave(withDaily.storage, 'snake', isRecordObject, {
        mode: 'normal',
      }),
    ).toEqual({
      version: 1,
      gameId: 'snake',
      mode: 'normal',
      daily: DAILY,
      savedAt: NOW,
      state: { score: 7 },
    });
    expect(snapshot(withDaily.store)).toEqual(withDailyBefore);
    expect(withDaily.store.removes).toEqual([]);
  });

  it('matches a normal envelope optional daily only when it equals the expected day', () => {
    const hit = newStorage();
    hit.store.seed(OTHER_KEYS);
    hit.store.setRaw(SNAKE_RUN_KEY, storedEnvelope({ daily: DAILY }));
    const hitBefore = snapshot(hit.store);

    expect(
      readRunSave(hit.storage, 'snake', isRecordObject, {
        mode: 'normal',
        daily: DAILY,
      }),
    ).toEqual({
      version: 1,
      gameId: 'snake',
      mode: 'normal',
      daily: DAILY,
      savedAt: NOW,
      state: { score: 7 },
    });
    expect(snapshot(hit.store)).toEqual(hitBefore);
    expect(hit.store.removes).toEqual([]);

    for (const raw of [
      storedEnvelope(),
      storedEnvelope({ daily: '2026-12-20' }),
    ]) {
      const { store, storage } = newStorage();
      store.seed(OTHER_KEYS);
      store.setRaw(SNAKE_RUN_KEY, raw);
      const before = snapshot(store);
      expect(
        readRunSave(storage, 'snake', isRecordObject, {
          mode: 'normal',
          daily: DAILY,
        }),
      ).toBeNull();
      expect(snapshot(store)).toEqual(before);
      expect(store.removes).toEqual([]);
    }
  });

  it('returns null without deleting when expected mode or day mismatches', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    store.setRaw(
      SNAKE_RUN_KEY,
      storedEnvelope({ mode: 'daily', daily: DAILY, state: { score: 5 } }),
    );
    const before = snapshot(store);

    expect(
      readRunSave(storage, 'snake', isRecordObject, { mode: 'normal' }),
    ).toBeNull();
    expect(
      readRunSave(storage, 'snake', isRecordObject, {
        mode: 'daily',
        daily: '2026-12-20',
      }),
    ).toBeNull();
    // The mode/day guard runs before state validation, so a validator that
    // would reject the state still must not clear a daily save opened normally.
    expect(
      readRunSave(storage, 'snake', () => false, { mode: 'normal' }),
    ).toBeNull();
    expect(
      readRunSave(storage, 'snake', () => null, { mode: 'normal' }),
    ).toBeNull();
    expect(snapshot(store)).toEqual(before);
    expect(store.removes).toEqual([]);

    // A normal save is likewise preserved when the daily entry asks for it.
    const normal = newStorage();
    normal.store.seed(OTHER_KEYS);
    normal.store.setRaw(SNAKE_RUN_KEY, storedEnvelope());
    const normalBefore = snapshot(normal.store);
    expect(
      readRunSave(normal.storage, 'snake', isRecordObject, {
        mode: 'daily',
        daily: DAILY,
      }),
    ).toBeNull();
    expect(snapshot(normal.store)).toEqual(normalBefore);
    expect(normal.store.removes).toEqual([]);
  });

  it('self-heals every corrupt envelope by deleting only the target key', () => {
    const corruptValues: readonly string[] = [
      '{not json',
      '"just a string"',
      '[]',
      'null',
      storedEnvelope({ version: 2 }),
      storedEnvelope({ gameId: 'tetris' }),
      storedEnvelope({ mode: 'challenge' }),
      storedEnvelope({ mode: 'daily' }),
      storedEnvelope({ mode: 'daily', daily: '2026-02-30' }),
      storedEnvelope({ mode: 'daily', daily: '2025-02-29' }),
      storedEnvelope({ mode: 'daily', daily: '2026-02-29' }),
      storedEnvelope({ mode: 'daily', daily: '2026-13-01' }),
      storedEnvelope({ mode: 'daily', daily: '2026-1-1' }),
      storedEnvelope({ mode: 'normal', daily: 'bad' }),
      storedEnvelope({ mode: 'normal', daily: null }),
      storedEnvelope({ savedAt: '123' }),
      storedEnvelope({ savedAt: null }),
      '{"version":1,"gameId":"snake","mode":"normal","savedAt":1e999,"state":{}}',
      storedEnvelope({ state: null }),
      storedEnvelope({ state: [] }),
      storedEnvelope({ state: 'text' }),
      storedEnvelope({ state: 1 }),
      storedEnvelope({ state: { pad: 'a'.repeat(RUN_SAVE_MAX_BYTES) } }),
      storedEnvelope({ state: { pad: 'é'.repeat(32_770) } }),
      storedEnvelope(), // structurally valid; the validator rejects it below
    ];

    for (const raw of corruptValues) {
      const { store, storage } = newStorage();
      store.seed(OTHER_KEYS);
      store.setRaw(SNAKE_RUN_KEY, raw);
      const before = snapshot(store);
      const validator = raw === storedEnvelope() ? () => false : isRecordObject;

      expect(readAny(storage, 'snake', validator)).toBeNull();
      expect(store.values.has(SNAKE_RUN_KEY)).toBe(false);
      expect(store.values.has(TETRIS_RUN_KEY)).toBe(true);
      expectOtherKeysUnchanged(store, before, [SNAKE_RUN_KEY]);
      expect(store.removes).toEqual([SNAKE_RUN_KEY]);
      expect(store.reads.every((key) => key === SNAKE_RUN_KEY)).toBe(true);
    }
  });

  it('self-heals when the validator returns null and never throws', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    store.setRaw(SNAKE_RUN_KEY, storedEnvelope());
    const before = snapshot(store);

    expect(() => readRunSave(storage, 'snake', () => null)).not.toThrow();
    expect(store.values.has(SNAKE_RUN_KEY)).toBe(false);
    expectOtherKeysUnchanged(store, before, [SNAKE_RUN_KEY]);
  });

  it('self-heals when the validator throws, without propagating', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    store.setRaw(SNAKE_RUN_KEY, storedEnvelope());
    const before = snapshot(store);

    expect(
      readRunSave(storage, 'snake', () => {
        throw new Error('validator bug');
      }),
    ).toBeNull();
    expect(store.values.has(SNAKE_RUN_KEY)).toBe(false);
    expectOtherKeysUnchanged(store, before, [SNAKE_RUN_KEY]);
  });

  it('does not throw when storage reads, removes or returns unusable values', () => {
    expect(readAny(new ThrowingStorage(), 'snake')).toBeNull();
    expect(
      readAny(
        { getString: () => '' } as unknown as RunSaveStorage,
        'snake',
      ),
    ).toBeNull();

    const failingRemove: RunSaveStorage = {
      getString: () => '{broken',
      set: () => undefined,
      remove: () => {
        throw new Error('remove failed');
      },
    };
    expect(() => readAny(failingRemove, 'snake')).not.toThrow();
    expect(readAny(failingRemove, 'snake')).toBeNull();
  });

  it('rejects unknown and non-string game ids without touching storage', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    const before = snapshot(store);
    for (const gameId of [
      'blank',
      0,
      1,
      null,
      undefined,
      true,
      {},
      [],
      Symbol('snake'),
    ]) {
      const invalid = gameId as unknown as RunSaveGameId;
      expect(readRunSave(storage, invalid, isRecordObject)).toBeNull();
      expect(
        writeRunSave(storage, invalid, {
          mode: 'normal',
          savedAt: NOW,
          state: {},
        }),
      ).toBe(false);
      expect(() => clearRunSave(storage, invalid)).not.toThrow();
    }
    expect(snapshot(store)).toEqual(before);
    expect(store.removes).toEqual([]);
    expect(store.reads).toEqual([]);
    expect(store.writes).toEqual([]);
  });
});

describe('clearRunSave', () => {
  it('removes only the requested game key and leaves every other key byte-identical', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    store.setRaw(SNAKE_RUN_KEY, storedEnvelope());
    const before = snapshot(store);

    expect(() => clearRunSave(storage, 'snake')).not.toThrow();
    expect(store.values.has(SNAKE_RUN_KEY)).toBe(false);
    expect(store.values.has(TETRIS_RUN_KEY)).toBe(true);
    expectOtherKeysUnchanged(store, before, [SNAKE_RUN_KEY]);
    expect(store.removes).toEqual([SNAKE_RUN_KEY]);
    expect(store.writes).toEqual([]);
  });

  it('ignores unknown game ids and swallows storage failures', () => {
    const { store, storage } = newStorage();
    store.seed(OTHER_KEYS);
    const before = snapshot(store);
    expect(() => clearRunSave(storage, 'blank' as unknown as RunSaveGameId)).not.toThrow();
    expect(snapshot(store)).toEqual(before);
    expect(store.removes).toEqual([]);

    expect(() => clearRunSave(new ThrowingStorage(), 'snake')).not.toThrow();
    expect(() =>
      clearRunSave(null as unknown as RunSaveStorage, 'snake'),
    ).not.toThrow();
  });
});

describe('raw localStorage-like storage surface', () => {
  it('reads, writes and clears the full playground:v1:<gameId>.run key directly', () => {
    const store = new MemoryStore();
    store.seed(OTHER_KEYS);
    store.setRaw(SNAKE_RUN_KEY, storedEnvelope({ state: { score: 2 } }));
    const before = snapshot(store);

    expect(store.removes).toEqual([]);
    expect(readAny(store, 'snake')?.state).toEqual({ score: 2 });
    expect(store.removes).toEqual([]);

    expect(
      writeRunSave(store, 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 3 },
      }),
    ).toBe(true);
    expect(store.writes).toEqual([SNAKE_RUN_KEY]);
    expect(JSON.parse(store.values.get(SNAKE_RUN_KEY) ?? '').state).toEqual({
      score: 3,
    });

    clearRunSave(store, 'snake');
    expect(store.values.has(SNAKE_RUN_KEY)).toBe(false);
    expect(store.values.has(TETRIS_RUN_KEY)).toBe(true);
    expectOtherKeysUnchanged(store, before, [SNAKE_RUN_KEY]);
  });

  it('self-heals bad raw data by removing only the target key', () => {
    const store = new MemoryStore();
    store.seed(OTHER_KEYS);
    store.setRaw(SNAKE_RUN_KEY, '{bad json');
    const before = snapshot(store);

    expect(readAny(store, 'snake')).toBeNull();
    expect(store.values.has(SNAKE_RUN_KEY)).toBe(false);
    expect(store.removes).toEqual([SNAKE_RUN_KEY]);
    expectOtherKeysUnchanged(store, before, [SNAKE_RUN_KEY]);
  });
});

describe('run-save save-file round trip', () => {
  it('exports and re-imports <gameId>.run byte-for-byte and stays readable', () => {
    const source = new MemoryStore();
    source.seed(OTHER_KEYS);
    expect(
      writeRunSave(source, 'snake', {
        mode: 'daily',
        daily: DAILY,
        savedAt: NOW,
        state: { score: 42, title: '贪食蛇', pad: 'é' },
      }),
    ).toBe(true);
    const original = source.values.get(SNAKE_RUN_KEY) ?? '';
    expect(original.length).toBeGreaterThan(0);

    const exported = exportSaveFile(source, { exportedAt: NOW });
    expect(exported.ok).toBe(true);
    if (!exported.ok) {
      return;
    }
    expect(exported.keyCount).toBe(OTHER_KEYS.length + 1);

    const target = new MemoryStore();
    const applied = applySaveFile(target, exported.text, { mode: 'replace' });
    expect(applied.ok).toBe(true);
    if (!applied.ok) {
      return;
    }

    const restored = target.values.get(SNAKE_RUN_KEY) ?? '';
    expect(
      Buffer.from(restored, 'utf8').equals(Buffer.from(original, 'utf8')),
    ).toBe(true);
    expect(restored).toBe(original);

    const reread = readRunSave(
      target,
      'snake',
      (state): state is { score: number; title: string; pad: string } =>
        isRecordObject(state) &&
        typeof state.score === 'number' &&
        typeof state.title === 'string' &&
        typeof state.pad === 'string',
      { mode: 'daily', daily: DAILY },
    );
    expect(reread?.state).toEqual({ score: 42, title: '贪食蛇', pad: 'é' });
  });

  it('fits the unchanged 200-key save-file ceiling together with the run key', () => {
    const source = new MemoryStore();
    for (let index = 0; index < SAVE_FILE_MAX_KEYS - 1; index += 1) {
      source.setItem(
        `${NAMESPACE}:key-${String(index).padStart(3, '0')}`,
        `value-${index}`,
      );
    }
    expect(
      writeRunSave(new StorageService(source), 'snake', {
        mode: 'normal',
        savedAt: NOW,
        state: { score: 1 },
      }),
    ).toBe(true);
    expect(source.length).toBe(SAVE_FILE_MAX_KEYS);

    const exported = exportSaveFile(source, { exportedAt: NOW });
    expect(exported.ok).toBe(true);
    if (!exported.ok) {
      return;
    }
    expect(exported.keyCount).toBe(SAVE_FILE_MAX_KEYS);

    source.setItem(`${NAMESPACE}:one-more`, 'x');
    const over = exportSaveFile(source, { exportedAt: NOW });
    expect(over.ok).toBe(false);
    if (over.ok) {
      return;
    }
    expect(over.code).toBe('too-many-keys');
  });
});
