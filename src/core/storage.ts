/** Minimal storage abstraction with namespacing and safe fallbacks. */

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Outcome of one storage read.
 *
 * A successful read distinguishes an existing value (`ok`) from an absent key
 * (`missing`), while a backing store that throws produces `failed` without an
 * exception escaping. A missing store reads as `missing`, because there is no
 * backing value to read; callers that must not lose data still skip writes when
 * a read fails.
 */
export type StorageReadResult =
  | { readonly status: 'ok'; readonly value: string }
  | { readonly status: 'missing' }
  | { readonly status: 'failed' };

export class StorageService {
  private readonly store: KeyValueStore | null;
  private readonly namespace: string;

  constructor(store: KeyValueStore | null, namespace = 'playground:v1') {
    this.store = store;
    this.namespace = namespace;
  }

  /**
   * Read one namespaced key and report whether it was stored, missing or
   * unreadable instead of folding every outcome into a fallback value.
   */
  readStringResult(key: string): StorageReadResult {
    if (this.store === null) {
      return { status: 'missing' };
    }
    try {
      const value = this.store.getItem(this.key(key));
      return value === null ? { status: 'missing' } : { status: 'ok', value };
    } catch {
      return { status: 'failed' };
    }
  }

  getString(key: string, fallback: string): string {
    const result = this.readStringResult(key);
    return result.status === 'ok' ? result.value : fallback;
  }

  getNumber(key: string, fallback: number): number {
    const result = this.readStringResult(key);
    if (result.status !== 'ok') {
      return fallback;
    }
    const parsed = Number(result.value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  getBoolean(key: string, fallback: boolean): boolean {
    const result = this.readStringResult(key);
    if (result.status !== 'ok') {
      return fallback;
    }
    return result.value === 'true' || result.value === 'on' || result.value === '1';
  }

  set(key: string, value: string | number | boolean): void {
    try {
      this.store?.setItem(this.key(key), String(value));
    } catch {
      // Storage can be unavailable (private mode, quota). Games must keep working.
    }
  }

  remove(key: string): void {
    try {
      this.store?.removeItem(this.key(key));
    } catch {
      // Ignore unavailable storage.
    }
  }

  private key(key: string): string {
    return `${this.namespace}:${key}`;
  }
}

/** Resolve browser localStorage without assuming it exists or is writable. */
export function createBrowserStorage(namespace = 'playground:v1'): StorageService {
  return new StorageService(resolveLocalStorage(), namespace);
}

function resolveLocalStorage(): KeyValueStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
