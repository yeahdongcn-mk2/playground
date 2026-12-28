import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  resetLocalData,
  type LocalDataResetResult,
  type LocalDataResetStorage,
} from '../../src/share/local-data-reset';
import { SAVE_FILE_KEY_PREFIX } from '../../src/share/save-file';

const PREFIX = SAVE_FILE_KEY_PREFIX;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODULE_PATH = join(ROOT, 'src', 'share', 'local-data-reset.ts');
const MODULE_SOURCE = readFileSync(MODULE_PATH, 'utf8');

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

const MODULE_CODE = stripComments(MODULE_SOURCE);

class RecordingStorage implements LocalDataResetStorage {
  private readonly entries = new Map<string, string>();
  readonly calls: string[] = [];

  constructor(entries: ReadonlyArray<readonly [string, string]> = []) {
    for (const [key, value] of entries) {
      this.entries.set(key, value);
    }
  }

  snapshot(): ReadonlyMap<string, string> {
    return new Map(this.entries);
  }

  get length(): number {
    this.calls.push('length');
    return this.entries.size;
  }

  key(index: number): string | null {
    this.calls.push(`key:${index}`);
    return Array.from(this.entries.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.calls.push(`removeItem:${key}`);
    this.entries.delete(key);
  }

  getItem(key: string): string | null {
    this.calls.push(`getItem:${key}`);
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.calls.push(`setItem:${key}`);
    this.entries.set(key, value);
  }

  clear(): void {
    this.calls.push('clear');
    this.entries.clear();
  }
}

/**
 * A storage that fails loudly if the reset contract tries to touch values or
 * clear the whole store instead of deleting only the prefixed keys.
 */
class ForbiddenValueAccessStorage extends RecordingStorage {
  override getItem(key: string): string | null {
    this.calls.push(`getItem:${key}`);
    throw new Error('the reset contract must not read stored values');
  }

  override setItem(key: string, _value: string): void {
    this.calls.push(`setItem:${key}`);
    throw new Error('the reset contract must not write stored values');
  }

  override clear(): void {
    this.calls.push('clear');
    throw new Error('the reset contract must not clear the whole storage');
  }
}

class ThrowingLengthStorage implements LocalDataResetStorage {
  readonly calls: string[] = [];
  private readonly entries: ReadonlyArray<readonly [string, string]>;

  constructor(entries: ReadonlyArray<readonly [string, string]>) {
    this.entries = entries;
  }

  get length(): number {
    throw new Error('storage length denied');
  }

  key(index: number): string | null {
    this.calls.push(`key:${index}`);
    return this.entries[index]?.[0] ?? null;
  }

  removeItem(key: string): void {
    this.calls.push(`removeItem:${key}`);
  }
}

class ThrowingKeyStorage implements LocalDataResetStorage {
  readonly calls: string[] = [];
  private readonly entries: Map<string, string>;
  private readonly failIndex: number;

  constructor(
    entries: ReadonlyArray<readonly [string, string]>,
    failIndex: number,
  ) {
    this.entries = new Map(entries);
    this.failIndex = failIndex;
  }

  snapshot(): ReadonlyMap<string, string> {
    return new Map(this.entries);
  }

  get length(): number {
    return this.entries.size;
  }

  key(index: number): string | null {
    this.calls.push(`key:${index}`);
    if (index === this.failIndex) {
      throw new Error('storage key denied');
    }
    return Array.from(this.entries.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.calls.push(`removeItem:${key}`);
    this.entries.delete(key);
  }
}

class ThrowingRemoveStorage extends RecordingStorage {
  private removals = 0;
  private readonly failAt: number;

  constructor(
    entries: ReadonlyArray<readonly [string, string]>,
    failAt: number,
  ) {
    super(entries);
    this.failAt = failAt;
  }

  override removeItem(key: string): void {
    this.removals += 1;
    if (this.removals === this.failAt) {
      this.calls.push(`removeItem-threw:${key}`);
      throw new Error('storage remove denied');
    }
    super.removeItem(key);
  }
}

function expectFailure(result: LocalDataResetResult) {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error('expected a failure result');
  }
  return result;
}

function sortedEntries(
  storage: RecordingStorage,
): Array<readonly [string, string]> {
  return [...storage.snapshot().entries()].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

describe('resetLocalData', () => {
  it('removes every playground:v1: key and reports the count', () => {
    const prefixKeys = [
      `${PREFIX}snake.best.easy`,
      `${PREFIX}settings.sound`,
      `${PREFIX}`,
      `${PREFIX}daily.2026-12-28`,
    ] as const;
    const otherKeys: ReadonlyArray<readonly [string, string]> = [
      ['other-app:x', 'keep-other'],
      ['playground:v10:x', 'keep-v10'],
      ['playground:v1', 'keep-no-colon'],
    ];
    const initial: ReadonlyArray<readonly [string, string]> = [
      [prefixKeys[0], '12'],
      otherKeys[0]!,
      [prefixKeys[1], 'off'],
      [prefixKeys[2], 'edge'],
      otherKeys[1]!,
      [prefixKeys[3], ''],
      otherKeys[2]!,
    ];
    const storage = new RecordingStorage(initial);

    const result = resetLocalData(storage);

    expect(result).toEqual({ ok: true, removed: prefixKeys.length });
    expect(sortedEntries(storage)).toEqual(
      [...otherKeys].sort(([left], [right]) => (left < right ? -1 : 1)),
    );
    expect(
      storage.calls.filter((call) => call.startsWith('removeItem:')),
    ).toEqual(prefixKeys.map((key) => `removeItem:${key}`));
  });

  it('succeeds with zero removed on an empty storage', () => {
    const storage = new RecordingStorage();

    expect(resetLocalData(storage)).toEqual({ ok: true, removed: 0 });
    expect(
      storage.calls.some((call) => call.startsWith('removeItem:')),
    ).toBe(false);
    expect(storage.snapshot().size).toBe(0);
  });

  it('preserves keys that only resemble the playground:v1: namespace', () => {
    expect(SAVE_FILE_KEY_PREFIX).toBe('playground:v1:');
    const preserved: ReadonlyArray<readonly [string, string]> = [
      ['playground:v10:x', 'v10'],
      ['other-app:x', 'other'],
      ['playground:v1', 'no-colon'],
      ['playground:v1x', 'extra-char'],
      ['playground:v2:x', 'v2'],
      ['Playground:v1:x', 'case-sensitive'],
      [' playground:v1:x', 'leading-space'],
      ['xplayground:v1:y', 'infix'],
    ];
    const removed: ReadonlyArray<readonly [string, string]> = [
      [`${PREFIX}report.history`, 'history'],
      [`${PREFIX}`, 'bare-prefix'],
    ];
    const initial: ReadonlyArray<readonly [string, string]> = [
      preserved[0]!,
      removed[0]!,
      preserved[1]!,
      preserved[2]!,
      removed[1]!,
      preserved[3]!,
      preserved[4]!,
      preserved[5]!,
      preserved[6]!,
      preserved[7]!,
    ];
    const storage = new RecordingStorage(initial);

    const result = resetLocalData(storage);

    expect(result).toEqual({ ok: true, removed: removed.length });
    expect(sortedEntries(storage)).toEqual(
      [...preserved].sort(([left], [right]) => (left < right ? -1 : 1)),
    );
    expect(storage.snapshot().get('playground:v10:x')).toBe('v10');
    expect(storage.snapshot().get('other-app:x')).toBe('other');
    expect(storage.snapshot().get('playground:v1')).toBe('no-colon');
  });

  it('returns a failure without throwing when length throws', () => {
    const storage = new ThrowingLengthStorage([
      [`${PREFIX}snake.best.easy`, '12'],
    ]);

    const result = expectFailure(resetLocalData(storage));

    expect(result.code).toBe('storage-read-failed');
    expect(result.removed).toBe(0);
    expect(result.reason.length).toBeGreaterThan(0);
    expect(
      storage.calls.some((call) => call.startsWith('removeItem:')),
    ).toBe(false);
  });

  it('returns a failure and leaves storage untouched when key throws', () => {
    const entries: ReadonlyArray<readonly [string, string]> = [
      [`${PREFIX}snake.best.easy`, '12'],
      ['other-app:x', 'keep'],
      [`${PREFIX}settings.sound`, 'off'],
    ];
    const storage = new ThrowingKeyStorage(entries, 2);

    const result = expectFailure(resetLocalData(storage));

    expect(result.code).toBe('storage-read-failed');
    expect(result.removed).toBe(0);
    expect(result.reason.length).toBeGreaterThan(0);
    expect(
      storage.calls.some((call) => call.startsWith('removeItem:')),
    ).toBe(false);
    expect([...storage.snapshot().keys()]).toEqual(
      entries.map(([key]) => key),
    );
  });

  it('returns a failure with the partial count when removeItem throws', () => {
    const entries: ReadonlyArray<readonly [string, string]> = [
      [`${PREFIX}snake.best.easy`, '12'],
      ['other-app:x', 'keep'],
      [`${PREFIX}settings.sound`, 'off'],
      [`${PREFIX}report.history`, '[]'],
    ];
    const storage = new ThrowingRemoveStorage(entries, 2);

    const result = expectFailure(resetLocalData(storage));

    expect(result.code).toBe('storage-remove-failed');
    expect(result.removed).toBe(1);
    expect(result.reason.length).toBeGreaterThan(0);
    expect(storage.snapshot().has(`${PREFIX}snake.best.easy`)).toBe(false);
    expect(storage.snapshot().get(`${PREFIX}settings.sound`)).toBe('off');
    expect(storage.snapshot().get(`${PREFIX}report.history`)).toBe('[]');
    expect(storage.snapshot().get('other-app:x')).toBe('keep');

    const firstFailure = new ThrowingRemoveStorage(entries, 1);
    const firstResult = expectFailure(resetLocalData(firstFailure));
    expect(firstResult.code).toBe('storage-remove-failed');
    expect(firstResult.removed).toBe(0);
    expect(sortedEntries(firstFailure)).toEqual(
      [...entries].sort(([left], [right]) => (left < right ? -1 : 1)),
    );
  });

  it('returns a failure for unavailable null storage', () => {
    const result = expectFailure(resetLocalData(null));

    expect(result.code).toBe('storage-unavailable');
    expect(result.removed).toBe(0);
    expect(result.reason.length).toBeGreaterThan(0);
  });

  it('removes only prefixed keys without reading or writing any values', () => {
    const initial: ReadonlyArray<readonly [string, string]> = [
      [`${PREFIX}snake.best.easy`, '12'],
      ['other-app:x', 'keep-me'],
      [`${PREFIX}settings.volume`, '80'],
    ];
    const storage = new ForbiddenValueAccessStorage(initial);

    const result = resetLocalData(storage);

    expect(result).toEqual({ ok: true, removed: 2 });
    for (const call of storage.calls) {
      expect(call).not.toMatch(/^(?:getItem|setItem|clear)\b/);
      expect(call).toMatch(/^(?:length|key:\d+|removeItem:playground:v1:)/);
    }
    expect(
      storage.calls.filter((call) => call.startsWith('removeItem:')),
    ).toEqual([
      `removeItem:${PREFIX}snake.best.easy`,
      `removeItem:${PREFIX}settings.volume`,
    ]);
    expect(sortedEntries(storage)).toEqual([['other-app:x', 'keep-me']]);
  });

  it('does not touch an ambient global localStorage that throws when read', () => {
    const storage = new RecordingStorage([[`${PREFIX}snake.best.easy`, '12']]);
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    if (descriptor !== undefined && !descriptor.configurable) {
      return;
    }
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('ambient localStorage must not be read');
      },
    });
    try {
      expect(resetLocalData(storage)).toEqual({ ok: true, removed: 1 });
    } finally {
      if (descriptor === undefined) {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', descriptor);
      }
    }
  });
});

describe('local-data-reset module contract', () => {
  it('reuses the shared save-file prefix and imports only the local contract', () => {
    expect(SAVE_FILE_KEY_PREFIX).toBe('playground:v1:');
    const specifiers = [...MODULE_CODE.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers).toEqual(['./save-file']);
    expect(MODULE_CODE).not.toMatch(/\bimport\s*\(/);
    expect(MODULE_CODE).not.toMatch(/\brequire\s*\(/);
    expect(MODULE_CODE).not.toContain("'playground:v1:'");
    expect(MODULE_CODE).not.toContain('"playground:v1:"');
  });

  it('does not read global storage, the DOM, a clock or the network', () => {
    expect(MODULE_CODE).not.toMatch(
      /\b(?:localStorage|sessionStorage|indexedDB|window|document|navigator|fetch|XMLHttpRequest|WebSocket|Date|performance|setTimeout|setInterval|requestAnimationFrame|globalThis)\b|Math\.random/,
    );
  });
});
