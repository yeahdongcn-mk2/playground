// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { parseDifficulty } from '../../src/share/difficulty';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_MAX_BYTES,
  SAVE_FILE_MAX_KEYS,
  SAVE_FILE_VERSION,
  applySaveFile,
  exportSaveFile,
  parseSaveFile,
  type SaveFileApplyOptions,
  type SaveFileApplyResult,
  type SaveFileExportResult,
  type SaveFileExportSuccess,
  type SaveFileFailure,
  type SaveFileStorage,
} from '../../src/share/save-file';

const NOW = Date.UTC(2026, 0, 2, 3, 4, 5);
const PREFIX = SAVE_FILE_KEY_PREFIX;

const DIFFICULTY_GAMES = ['snake', 'tetris', '2048', 'breakout'] as const;
type DifficultyGame = (typeof DIFFICULTY_GAMES)[number];

const DIFFICULTY_VALUES: Readonly<Record<DifficultyGame, string>> = {
  snake: 'easy',
  tetris: 'hard',
  '2048': 'normal',
  breakout: 'easy',
};

const SORTED_DIFFICULTY_ENTRIES = [
  [`${PREFIX}2048.difficulty`, 'normal'],
  [`${PREFIX}breakout.difficulty`, 'easy'],
  [`${PREFIX}snake.difficulty`, 'easy'],
  [`${PREFIX}tetris.difficulty`, 'hard'],
] as const;

function difficultyKey(gameId: DifficultyGame): string {
  return `${PREFIX}${gameId}.difficulty`;
}

function difficultyEntries(): Array<readonly [string, string]> {
  return DIFFICULTY_GAMES.map(
    (gameId) => [difficultyKey(gameId), DIFFICULTY_VALUES[gameId]] as const,
  );
}

class MemoryStorage implements SaveFileStorage {
  readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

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

class ThrowingStorage implements SaveFileStorage {
  get length(): number {
    throw new Error('storage unavailable');
  }

  key(): string | null {
    throw new Error('storage unavailable');
  }

  getItem(): string | null {
    throw new Error('storage unavailable');
  }

  setItem(): void {
    throw new Error('storage unavailable');
  }

  removeItem(): void {
    throw new Error('storage unavailable');
  }
}

/**
 * Writes each `setItem` for real, then fails the `failAtWrite`-th call and
 * recovers, so a rollback can be observed after some new keys already landed.
 */
class FailingWriteStorage extends MemoryStorage {
  failAtWrite = Number.POSITIVE_INFINITY;
  readonly written: string[] = [];
  private writes = 0;

  override setItem(key: string, value: string): void {
    this.writes += 1;
    if (this.writes === this.failAtWrite) {
      throw new Error('quota exceeded');
    }
    super.setItem(key, value);
    this.written.push(key);
  }
}

function seed(
  storage: MemoryStorage,
  entries: ReadonlyArray<readonly [string, string]>,
): void {
  for (const [key, value] of entries) {
    storage.values.set(key, value);
  }
}

function snapshot(storage: MemoryStorage): Map<string, string> {
  return new Map(storage.values);
}

function expectFailure<T extends { readonly ok: boolean }>(
  result: T,
): Extract<T, { readonly ok: false }> {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error('expected a failure result');
  }
  return result as Extract<T, { readonly ok: false }>;
}

function expectExportOk(result: SaveFileExportResult): SaveFileExportSuccess {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result;
}

function exportText(storage: MemoryStorage, exportedAt = NOW): string {
  return expectExportOk(exportSaveFile(storage, { exportedAt })).text;
}

function header(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    format: SAVE_FILE_FORMAT,
    version: SAVE_FILE_VERSION,
    app: SAVE_FILE_APP,
    exportedAt: NOW,
    ...overrides,
  };
}

function saveText(
  keys: Readonly<Record<string, string>> = {},
  overrides: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({ ...header(overrides), keys });
}

function saveTextWithRawKeys(keysJson: string): string {
  return JSON.stringify({ ...header(), keys: {} }).replace(
    '"keys":{}',
    `"keys":${keysJson}`,
  );
}

function parsedKeys(text: string): ReadonlyMap<string, string> {
  const result = parseSaveFile(text);
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.save.keys;
}

describe('exportSaveFile', () => {
  it('exports only keys from the playground:v1: namespace', () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}snake.highscore`, '12'],
      [`${PREFIX}report.history`, '{"version":1,"entries":[]}'],
      ['other:key', 'keep me'],
      ['playground:v2:future', 'not mine'],
      ['playground:v1', 'missing colon'],
    ]);

    expect([...parsedKeys(exportText(storage)).keys()]).toEqual([
      `${PREFIX}report.history`,
      `${PREFIX}snake.highscore`,
    ]);
  });

  it('writes the fixed header and the caller-injected timestamp', () => {
    const storage = new MemoryStorage();
    seed(storage, [[`${PREFIX}snake.highscore`, '12']]);

    const text = exportText(storage, NOW);
    const payload = JSON.parse(text) as Record<string, unknown>;

    expect(payload.format).toBe(SAVE_FILE_FORMAT);
    expect(payload.version).toBe(SAVE_FILE_VERSION);
    expect(payload.app).toBe(SAVE_FILE_APP);
    expect(payload.exportedAt).toBe(NOW);
    expect(payload.keys).toEqual({ [`${PREFIX}snake.highscore`]: '12' });
  });

  it('writes keys lexicographically into the raw export text', () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}zeta`, '3'],
      [`${PREFIX}alpha`, '1'],
      [`${PREFIX}beta`, '2'],
    ]);

    const text = exportText(storage);
    const payload = JSON.parse(text) as {
      keys: Record<string, unknown>;
    };

    // Assert the serialized text itself, not `parseSaveFile`'s re-sorted
    // `Map`; parsing would hide a missing sort in `serializeSave`.
    expect(Object.keys(payload.keys)).toEqual([
      `${PREFIX}alpha`,
      `${PREFIX}beta`,
      `${PREFIX}zeta`,
    ]);
    expect(text).toContain(
      `"keys":{"${PREFIX}alpha":"1","${PREFIX}beta":"2","${PREFIX}zeta":"3"}`,
    );
  });

  it('exports byte-identical text regardless of storage insertion order', () => {
    const first = new MemoryStorage();
    seed(first, [
      [`${PREFIX}z`, 'last'],
      [`${PREFIX}a`, 'first'],
    ]);
    const second = new MemoryStorage();
    // Same data, opposite insertion order: identical bytes mean the
    // serialization is independent of how storage enumerated the keys.
    seed(second, [
      [`${PREFIX}a`, 'first'],
      [`${PREFIX}z`, 'last'],
    ]);

    expect(exportText(first)).toBe(exportText(second));
  });

  it('collects and stably sorts all four game difficulty keys', () => {
    const storage = new MemoryStorage();
    seed(storage, difficultyEntries());

    const text = exportText(storage);
    const payload = JSON.parse(text) as { keys: Record<string, string> };

    expect(Object.keys(payload.keys)).toEqual(
      SORTED_DIFFICULTY_ENTRIES.map(([key]) => key),
    );
    expect(payload.keys).toEqual(
      Object.fromEntries(SORTED_DIFFICULTY_ENTRIES),
    );
    expect(text).toContain(
      `"keys":{"${PREFIX}2048.difficulty":"normal","${PREFIX}breakout.difficulty":"easy","${PREFIX}snake.difficulty":"easy","${PREFIX}tetris.difficulty":"hard"}`,
    );

    const reversed = new MemoryStorage();
    seed(reversed, [...difficultyEntries()].reverse());
    expect(exportText(reversed)).toBe(text);
  });

  it('exports an empty store as a legal empty save', () => {
    const storage = new MemoryStorage();
    const result = expectExportOk(exportSaveFile(storage, { exportedAt: NOW }));

    expect(result.keyCount).toBe(0);
    const parsed = parseSaveFile(result.text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.save.keys.size).toBe(0);
    }
  });

  it('never reads the clock', () => {
    const storage = new MemoryStorage();
    seed(storage, [[`${PREFIX}snake.highscore`, '12']]);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('the save contract must not read the clock');
    });

    try {
      expect(exportText(storage)).toContain(`"exportedAt":${NOW}`);
    } finally {
      clock.mockRestore();
    }
  });

  it('rejects prototype-polluting stored keys instead of writing them', () => {
    const storage = new MemoryStorage();
    seed(storage, [[`${PREFIX}__proto__`, 'polluted']]);

    const failed = expectFailure(exportSaveFile(storage, { exportedAt: NOW }));
    expect(failed.code).toBe('prototype-key');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects more stored keys than the save-file ceiling', () => {
    const storage = new MemoryStorage();
    for (let index = 0; index <= SAVE_FILE_MAX_KEYS; index += 1) {
      storage.values.set(`${PREFIX}key-${index}`, 'value');
    }

    const failed = expectFailure(exportSaveFile(storage, { exportedAt: NOW }));
    expect(failed.code).toBe('too-many-keys');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects a serialized save over the byte ceiling', () => {
    const storage = new MemoryStorage();
    storage.values.set(`${PREFIX}huge`, 'x'.repeat(SAVE_FILE_MAX_BYTES));

    const failed = expectFailure(exportSaveFile(storage, { exportedAt: NOW }));
    expect(failed.code).toBe('too-large');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('reports unavailable storage without throwing', () => {
    const failed = expectFailure(
      exportSaveFile(new ThrowingStorage(), { exportedAt: NOW }),
    );
    expect(failed.code).toBe('storage-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('reports unavailable storage for a null storage', () => {
    const failed = expectFailure(exportSaveFile(null, { exportedAt: NOW }));
    expect(failed.code).toBe('storage-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects a non-integer exportedAt', () => {
    const storage = new MemoryStorage();
    const failed = expectFailure(
      exportSaveFile(storage, { exportedAt: 1.5 }),
    );
    expect(failed.code).toBe('invalid-exported-at');
    expect(failed.reason.length).toBeGreaterThan(0);
  });
});

describe('parseSaveFile', () => {
  it('rejects a non-string save text', () => {
    const failed = expectFailure(parseSaveFile(42 as unknown as string));
    expect(failed.code).toBe('invalid-input');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('accepts an empty save', () => {
    const result = parseSaveFile(saveText());

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.save).toMatchObject({
        format: SAVE_FILE_FORMAT,
        version: SAVE_FILE_VERSION,
        app: SAVE_FILE_APP,
        exportedAt: NOW,
      });
      expect(result.save.keys.size).toBe(0);
    }
  });

  it('preserves Chinese values shot through UTF-8 JSON', () => {
    const text = saveText({
      [`${PREFIX}report.history`]: '{"title":"贪食蛇·战绩"}',
    });

    expect(parsedKeys(text).get(`${PREFIX}report.history`)).toBe(
      '{"title":"贪食蛇·战绩"}',
    );
  });

  it('round-trips an exported save', () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}snake.highscore`, '12'],
      [`${PREFIX}daily.history`, '{"version":1,"entries":[]}'],
    ]);

    expect([...parsedKeys(exportText(storage)).entries()]).toEqual([
      [`${PREFIX}daily.history`, '{"version":1,"entries":[]}'],
      [`${PREFIX}snake.highscore`, '12'],
    ]);
  });

  it('restores every game difficulty key verbatim', () => {
    const parsed = parsedKeys(
      saveText(Object.fromEntries(difficultyEntries())),
    );

    expect([...parsed.entries()]).toEqual(
      SORTED_DIFFICULTY_ENTRIES.map(([key, value]) => [key, value]),
    );
  });

  it('rejects malformed JSON', () => {
    const failed = expectFailure(parseSaveFile('{not json'));
    expect(failed.code).toBe('invalid-json');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects a non-object root', () => {
    const failed = expectFailure(parseSaveFile('[]'));
    expect(failed.code).toBe('invalid-format');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects an unknown format', () => {
    const failed = expectFailure(
      parseSaveFile(saveText({}, { format: 'other-save' })),
    );
    expect(failed.code).toBe('invalid-format');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects version 0', () => {
    const failed = expectFailure(parseSaveFile(saveText({}, { version: 0 })));
    expect(failed.code).toBe('unsupported-version');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects version 2', () => {
    const failed = expectFailure(parseSaveFile(saveText({}, { version: 2 })));
    expect(failed.code).toBe('unsupported-version');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects an app marker from another product', () => {
    const failed = expectFailure(
      parseSaveFile(saveText({}, { app: 'another-arcade' })),
    );
    expect(failed.code).toBe('invalid-app');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects an invalid exportedAt', () => {
    const failed = expectFailure(
      parseSaveFile(saveText({}, { exportedAt: 'yesterday' })),
    );
    expect(failed.code).toBe('invalid-exported-at');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects a non-object keys field', () => {
    const failed = expectFailure(parseSaveFile(saveTextWithRawKeys('[]')));
    expect(failed.code).toBe('invalid-keys');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects a save without a keys field', () => {
    const failed = expectFailure(parseSaveFile(JSON.stringify(header())));
    expect(failed.code).toBe('invalid-keys');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects a non-string value', () => {
    const failed = expectFailure(
      parseSaveFile(saveTextWithRawKeys(`{"${PREFIX}snake.highscore":12}`)),
    );
    expect(failed.code).toBe('invalid-value');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects a key outside the playground:v1: namespace', () => {
    const failed = expectFailure(
      parseSaveFile(saveText({ 'other:key': 'value' })),
    );
    expect(failed.code).toBe('invalid-key');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  const prototypeKeys = [
    {
      name: '__proto__',
      keysJson: JSON.stringify({ [`${PREFIX}__proto__`]: 'value' }),
    },
    {
      name: 'constructor',
      keysJson: JSON.stringify({ [`${PREFIX}constructor`]: 'value' }),
    },
    {
      name: 'prototype',
      keysJson: JSON.stringify({ [`${PREFIX}prototype`]: 'value' }),
    },
  ] as const;

  it.each(prototypeKeys)(
    'rejects the prototype-polluting key $name',
    ({ keysJson }) => {
      const failed = expectFailure(
        parseSaveFile(saveTextWithRawKeys(keysJson)),
      );
      expect(failed.code).toBe('prototype-key');
      expect(failed.reason.length).toBeGreaterThan(0);
    },
  );

  it('rejects a save over the byte ceiling', () => {
    const failed = expectFailure(
      parseSaveFile(
        saveText({ [`${PREFIX}huge`]: 'x'.repeat(SAVE_FILE_MAX_BYTES) }),
      ),
    );
    expect(failed.code).toBe('too-large');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects more than the key ceiling', () => {
    const keys: Record<string, string> = Object.create(
      null,
    ) as Record<string, string>;
    for (let index = 0; index <= SAVE_FILE_MAX_KEYS; index += 1) {
      keys[`${PREFIX}key-${index}`] = 'value';
    }

    const failed = expectFailure(parseSaveFile(saveText(keys)));
    expect(failed.code).toBe('too-many-keys');
    expect(failed.reason.length).toBeGreaterThan(0);
  });
});

describe('applySaveFile replace', () => {
  it('removes every playground:v1: key and writes the save', () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}snake.highscore`, '99'],
      [`${PREFIX}report.history`, '{"version":1,"entries":[]}'],
      ['other:key', 'keep me'],
      ['playground:v2:future', 'leave me'],
    ]);
    const text = saveText({
      [`${PREFIX}daily.history`]: '{"version":1,"entries":[]}',
      [`${PREFIX}snake.highscore`]: '7',
    });

    const result = applySaveFile(storage, text, { mode: 'replace' });

    expect(result.ok).toBe(true);
    expect([...storage.values.entries()]).toEqual([
      ['other:key', 'keep me'],
      ['playground:v2:future', 'leave me'],
      [`${PREFIX}daily.history`, '{"version":1,"entries":[]}'],
      [`${PREFIX}snake.highscore`, '7'],
    ]);
  });

  it('returns written and removed counts that match the real key counts', () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}a`, '1'],
      [`${PREFIX}b`, '2'],
      [`${PREFIX}c`, '3'],
      ['other:key', 'keep me'],
    ]);
    const text = saveText({
      [`${PREFIX}b`]: 'two',
      [`${PREFIX}d`]: '4',
    });

    const result = applySaveFile(storage, text, { mode: 'replace' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.written).toBe(2);
      expect(result.removed).toBe(3);
    }

    const remaining = [...storage.values.keys()].filter((key) =>
      key.startsWith(PREFIX),
    );
    expect(remaining.sort()).toEqual([`${PREFIX}b`, `${PREFIX}d`]);
    expect(storage.values.get('other:key')).toBe('keep me');
  });

  it('leaves every stored key unchanged when the save is invalid', () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}snake.highscore`, '99'],
      ['other:key', 'keep me'],
    ]);
    const before = snapshot(storage);

    const failed = expectFailure(
      applySaveFile(storage, saveText({}, { format: 'wrong' }), {
        mode: 'replace',
      }),
    );

    expect(failed.code).toBe('invalid-format');
    expect(failed.reason.length).toBeGreaterThan(0);
    expect(snapshot(storage)).toEqual(before);
  });

  it('leaves every stored key unchanged for an out-of-namespace key', () => {
    const storage = new MemoryStorage();
    seed(storage, [[`${PREFIX}snake.highscore`, '99']]);
    const before = snapshot(storage);

    const failed = expectFailure(
      applySaveFile(storage, saveText({ 'other.key': 'nope' }), {
        mode: 'replace',
      }),
    );

    expect(failed.code).toBe('invalid-key');
    expect(failed.reason.length).toBeGreaterThan(0);
    expect(snapshot(storage)).toEqual(before);
  });

  it('leaves storage unchanged when a prototype-polluting key is present', () => {
    const storage = new MemoryStorage();
    seed(storage, [[`${PREFIX}snake.highscore`, '99']]);
    const before = snapshot(storage);

    const failed = expectFailure(
      applySaveFile(
        storage,
        saveTextWithRawKeys(`{"${PREFIX}__proto__":"value"}`),
        { mode: 'replace' },
      ),
    );

    expect(failed.code).toBe('prototype-key');
    expect(failed.reason.length).toBeGreaterThan(0);
    expect(snapshot(storage)).toEqual(before);
  });

  it('clears only the namespace when the save is empty', () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}a`, '1'],
      [`${PREFIX}b`, '2'],
      ['other:key', 'keep me'],
    ]);

    const result = applySaveFile(storage, saveText(), { mode: 'replace' });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.written).toBe(0);
      expect(result.removed).toBe(2);
    }
    expect([...storage.values.entries()]).toEqual([['other:key', 'keep me']]);
  });

  it('restores the previous keys when a write fails halfway', () => {
    const storage = new FailingWriteStorage();
    seed(storage, [
      [`${PREFIX}a`, '1'],
      ['other:key', 'keep me'],
    ]);
    const before = snapshot(storage);
    // Keys are written in dictionary order, so `d` lands before `e`. Failing
    // the second write leaves one new key in storage for the rollback to undo.
    storage.failAtWrite = 2;

    const result: SaveFileApplyResult = applySaveFile(
      storage,
      saveText({ [`${PREFIX}d`]: '4', [`${PREFIX}e`]: '5' }),
      { mode: 'replace' },
    );
    const failed: SaveFileFailure = expectFailure(result);

    expect(failed.code).toBe('storage-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
    // The first write really happened, so the rollback had to remove it.
    expect(storage.written).toContain(`${PREFIX}d`);
    expect(storage.written).not.toContain(`${PREFIX}e`);
    expect(storage.values.has(`${PREFIX}d`)).toBe(false);
    expect(storage.values.has(`${PREFIX}e`)).toBe(false);
    expect(snapshot(storage)).toEqual(before);
  });

  it('round-trips an exported save into a clean storage', () => {
    const source = new MemoryStorage();
    seed(source, [
      [`${PREFIX}snake.highscore`, '12'],
      [`${PREFIX}daily.history`, '{"version":1,"entries":[]}'],
    ]);
    const target = new MemoryStorage();
    seed(target, [['other:key', 'keep me']]);

    const text = exportText(source);
    const result = applySaveFile(target, text, { mode: 'replace' });

    expect(result.ok).toBe(true);
    expect([...target.values.entries()]).toEqual([
      ['other:key', 'keep me'],
      [`${PREFIX}daily.history`, '{"version":1,"entries":[]}'],
      [`${PREFIX}snake.highscore`, '12'],
    ]);
  });

  it('restores all four game difficulty keys verbatim into an empty storage', () => {
    const storage = new MemoryStorage();

    const result = applySaveFile(
      storage,
      saveText(Object.fromEntries(difficultyEntries())),
      { mode: 'replace' },
    );

    expect(result).toEqual({ ok: true, written: 4, removed: 0 });
    expect(storage.values.size).toBe(4);
    expect([...storage.values.entries()]).toEqual(
      SORTED_DIFFICULTY_ENTRIES.map(([key, value]) => [key, value]),
    );
    for (const [key, value] of SORTED_DIFFICULTY_ENTRIES) {
      expect(storage.getItem(key)).toBe(value);
    }
  });

  it('keeps invalid stored difficulty strings verbatim and leaves fallback to parseDifficulty', () => {
    const invalid: ReadonlyArray<readonly [DifficultyGame, string]> = [
      ['snake', 'insane'],
      ['tetris', 'HARD'],
      ['2048', ''],
      ['breakout', ' easy'],
    ];
    const storage = new MemoryStorage();
    seed(
      storage,
      invalid.map(([gameId, value]) => [difficultyKey(gameId), value]),
    );

    const exported = exportText(storage);
    const parsed = parsedKeys(exported);
    for (const [gameId, value] of invalid) {
      const key = difficultyKey(gameId);
      expect(parsed.get(key)).toBe(value);
      expect(parseDifficulty(parsed.get(key))).toBe('normal');
      expect(parseDifficulty(storage.getItem(key))).toBe('normal');
      expect(storage.getItem(key)).toBe(value);
    }

    const target = new MemoryStorage();
    const applied = applySaveFile(target, exported, { mode: 'replace' });
    expect(applied).toEqual({ ok: true, written: 4, removed: 0 });
    for (const [gameId, value] of invalid) {
      const key = difficultyKey(gameId);
      expect(target.getItem(key)).toBe(value);
      expect(parseDifficulty(target.getItem(key))).toBe('normal');
    }
  });

  it('exports, parses and applies difficulty keys without touching the network', () => {
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch')
        : null;
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const webSocketSendSpy = vi.spyOn(WebSocket.prototype, 'send');
    try {
      const source = new MemoryStorage();
      seed(source, difficultyEntries());
      const text = exportText(source);
      const parsed = parseSaveFile(text);
      expect(parsed.ok).toBe(true);
      const target = new MemoryStorage();
      const applied = applySaveFile(target, text, { mode: 'replace' });
      expect(applied.ok).toBe(true);
      for (const [key, value] of SORTED_DIFFICULTY_ENTRIES) {
        expect(target.getItem(key)).toBe(value);
      }

      if (fetchSpy !== null) {
        expect(fetchSpy).not.toHaveBeenCalled();
      }
      expect(xhrOpenSpy).not.toHaveBeenCalled();
      expect(xhrSendSpy).not.toHaveBeenCalled();
      expect(webSocketSendSpy).not.toHaveBeenCalled();
    } finally {
      if (fetchSpy !== null) {
        fetchSpy.mockRestore();
      }
      xhrOpenSpy.mockRestore();
      xhrSendSpy.mockRestore();
      webSocketSendSpy.mockRestore();
    }
  });

  it('reports unavailable storage without throwing', () => {
    const failed = expectFailure(
      applySaveFile(new ThrowingStorage(), saveText(), { mode: 'replace' }),
    );
    expect(failed.code).toBe('storage-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('reports unavailable storage for a null storage', () => {
    const failed = expectFailure(
      applySaveFile(null, saveText(), { mode: 'replace' }),
    );
    expect(failed.code).toBe('storage-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('rejects an unsupported mode without touching storage', () => {
    const storage = new MemoryStorage();
    seed(storage, [[`${PREFIX}a`, '1']]);
    const before = snapshot(storage);

    const failed = expectFailure(
      applySaveFile(storage, saveText({ [`${PREFIX}b`]: '2' }), {
        mode: 'merge',
      } as unknown as SaveFileApplyOptions),
    );

    expect(failed.code).toBe('unsupported-mode');
    expect(failed.reason.length).toBeGreaterThan(0);
    expect(snapshot(storage)).toEqual(before);
  });
});
