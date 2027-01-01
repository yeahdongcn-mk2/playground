import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SETTINGS_DEFAULTS,
  SETTINGS_STORAGE_KEYS,
  type Settings,
} from '../share/settings';
import { SettingsService } from './settings';
import { StorageService, type KeyValueStore } from './storage';

const PREFIX = 'playground:v1:';

interface StoreOptions {
  failReads?: boolean;
  failWrites?: boolean;
  failRemoves?: boolean;
}

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();
  readCalls = 0;
  setCalls = 0;
  removeCalls = 0;
  private readonly options: StoreOptions;

  constructor(options: StoreOptions = {}) {
    this.options = options;
  }

  getItem(key: string): string | null {
    this.readCalls += 1;
    if (this.options.failReads === true) {
      throw new Error('read denied');
    }
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.setCalls += 1;
    if (this.options.failWrites === true) {
      throw new Error('quota exceeded');
    }
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.removeCalls += 1;
    if (this.options.failRemoves === true) {
      throw new Error('remove denied');
    }
    this.values.delete(key);
  }
}

function createService(
  store: MemoryStore | null = new MemoryStore(),
): { store: MemoryStore; service: SettingsService } {
  const active = store ?? new MemoryStore();
  return {
    store: active,
    service: new SettingsService(new StorageService(store)),
  };
}

function storageKey(name: keyof typeof SETTINGS_STORAGE_KEYS): string {
  return `${PREFIX}${SETTINGS_STORAGE_KEYS[name]}`;
}

const network = {
  fetch: vi.fn(),
  xhr: vi.fn(),
  ws: vi.fn(),
};

beforeEach(() => {
  network.fetch.mockClear();
  network.xhr.mockClear();
  network.ws.mockClear();
  vi.stubGlobal('fetch', network.fetch);
  vi.stubGlobal('XMLHttpRequest', network.xhr);
  vi.stubGlobal('WebSocket', network.ws);
});

afterEach(() => {
  expect(network.fetch).not.toHaveBeenCalled();
  expect(network.xhr).not.toHaveBeenCalled();
  expect(network.ws).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'core', 'settings.ts'),
  'utf8',
);

describe('SettingsService module boundary', () => {
  it('only imports the storage service and the shared settings contract', () => {
    const specifiers = Array.from(
      SOURCE.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
      (match) => match[1],
    ).sort();
    expect(specifiers).toEqual(['../share/settings', './storage']);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
  });
});

describe('SettingsService reads', () => {
  it('returns the shared defaults when storage is empty', () => {
    const { service } = createService();

    expect(service.read()).toEqual(SETTINGS_DEFAULTS);
    expect(service.settings).toEqual(SETTINGS_DEFAULTS);
    expect(service.sound).toBe('on');
    expect(service.volume).toBe(100);
    expect(service.motion).toBe('system');
    expect(service.textScale).toBe('normal');
  });

  it('reads valid stored values from the namespaced keys', () => {
    const store = new MemoryStore();
    store.values.set(storageKey('sound'), 'off');
    store.values.set(storageKey('volume'), '42');
    store.values.set(storageKey('motion'), 'reduce');
    store.values.set(storageKey('textScale'), 'xlarge');
    const { service } = createService(store);

    expect(service.read()).toEqual({
      sound: 'off',
      volume: 42,
      motion: 'reduce',
      textScale: 'xlarge',
    });
    expect(service.sound).toBe('off');
    expect(service.volume).toBe(42);
    expect(service.motion).toBe('reduce');
    expect(service.textScale).toBe('xlarge');
    expect(store.setCalls).toBe(0);
    expect(store.removeCalls).toBe(0);
  });

  it('falls back to defaults without writing back or deleting invalid keys', () => {
    const invalidCases: Array<{
      readonly sound: string;
      readonly volume: string;
      readonly motion: string;
      readonly textScale: string;
    }> = [
      { sound: '', volume: '', motion: '', textScale: '' },
      { sound: 'maybe', volume: 'abc', motion: 'auto', textScale: 'huge' },
      { sound: 'ON', volume: '-1', motion: 'SYSTEM', textScale: 'LARGE' },
      { sound: 'true', volume: '101', motion: 'REDUCE', textScale: 'XLARGE' },
      { sound: '0', volume: '12.5', motion: 'reduced', textScale: '2' },
      { sound: 'offf', volume: '1e2', motion: '0', textScale: ' giant ' },
      { sound: ' off', volume: '050', motion: ' reduce ', textScale: 'normalish' },
    ];

    for (const raw of invalidCases) {
      const store = new MemoryStore();
      store.values.set(storageKey('sound'), raw.sound);
      store.values.set(storageKey('volume'), raw.volume);
      store.values.set(storageKey('motion'), raw.motion);
      store.values.set(storageKey('textScale'), raw.textScale);
      store.values.set(`${PREFIX}snake.highscore`, '17');
      const { service } = createService(store);

      expect(service.read()).toEqual(SETTINGS_DEFAULTS);
      expect(store.values.get(storageKey('sound'))).toBe(raw.sound);
      expect(store.values.get(storageKey('volume'))).toBe(raw.volume);
      expect(store.values.get(storageKey('motion'))).toBe(raw.motion);
      expect(store.values.get(storageKey('textScale'))).toBe(raw.textScale);
      expect(store.values.get(`${PREFIX}snake.highscore`)).toBe('17');
      expect(store.setCalls).toBe(0);
      expect(store.removeCalls).toBe(0);
    }
  });

  it('leaves unrelated keys alone when settings keys are missing', () => {
    const store = new MemoryStore();
    store.values.set(`${PREFIX}snake.highscore`, '99');
    store.values.set('other:settings.volume', '12');
    const { service } = createService(store);

    expect(service.read()).toEqual(SETTINGS_DEFAULTS);
    expect(store.values.size).toBe(2);
    expect(store.values.get(`${PREFIX}snake.highscore`)).toBe('99');
    expect(store.values.get('other:settings.volume')).toBe('12');
    expect(store.setCalls).toBe(0);
    expect(store.removeCalls).toBe(0);
  });

  it('silently falls back to defaults when reads throw', () => {
    const store = new MemoryStore({ failReads: true });
    const { service } = createService(store);

    expect(() => service.read()).not.toThrow();
    expect(service.read()).toEqual(SETTINGS_DEFAULTS);
    expect(service.sound).toBe('on');
    expect(service.volume).toBe(100);
    expect(service.motion).toBe('system');
    expect(service.textScale).toBe('normal');
    expect(store.setCalls).toBe(0);
    expect(store.removeCalls).toBe(0);
  });

  it('works without any backing store', () => {
    const service = new SettingsService(new StorageService(null));

    expect(service.read()).toEqual(SETTINGS_DEFAULTS);
    expect(service.sound).toBe('on');
    expect(service.volume).toBe(100);
    expect(service.motion).toBe('system');
    expect(service.textScale).toBe('normal');
  });
});

describe('SettingsService writes', () => {
  it('writes canonical values to the exact namespaced keys', () => {
    const store = new MemoryStore();
    store.values.set(`${PREFIX}snake.highscore`, '5');
    const { service } = createService(store);

    expect(service.setSound('off')).toBe('off');
    expect(store.values.get(storageKey('sound'))).toBe('off');

    expect(service.setVolume(42)).toBe(42);
    expect(store.values.get(storageKey('volume'))).toBe('42');

    expect(service.setVolume('7')).toBe(7);
    expect(store.values.get(storageKey('volume'))).toBe('7');

    expect(service.setMotion('reduce')).toBe('reduce');
    expect(store.values.get(storageKey('motion'))).toBe('reduce');

    expect(service.setTextScale('xlarge')).toBe('xlarge');
    expect(store.values.get(storageKey('textScale'))).toBe('xlarge');

    expect(store.values.get(`${PREFIX}snake.highscore`)).toBe('5');
    expect(store.removeCalls).toBe(0);
    expect(service.read()).toEqual({
      sound: 'off',
      volume: 7,
      motion: 'reduce',
      textScale: 'xlarge',
    });
  });

  it('normalizes invalid input before writing and never persists a dirty value', () => {
    const store = new MemoryStore();
    const { service } = createService(store);

    expect(service.setSound('maybe')).toBe('on');
    expect(store.values.get(storageKey('sound'))).toBe('on');

    for (const dirty of ['', 'abc', '12.5', '-1', '101', '1e2', '050', 101, 50.5]) {
      expect(service.setVolume(dirty)).toBe(100);
      expect(store.values.get(storageKey('volume'))).toBe('100');
    }

    expect(service.setMotion('auto')).toBe('system');
    expect(store.values.get(storageKey('motion'))).toBe('system');

    for (const dirty of ['', 'huge', 'LARGE', ' large ', '2', 2, null]) {
      expect(service.setTextScale(dirty)).toBe('normal');
      expect(store.values.get(storageKey('textScale'))).toBe('normal');
    }
    expect(service.setTextScale('large')).toBe('large');
    expect(store.values.get(storageKey('textScale'))).toBe('large');
    expect(store.removeCalls).toBe(0);
  });

  it('replaces an invalid stored value with the canonical value on write', () => {
    const store = new MemoryStore();
    store.values.set(storageKey('volume'), '999');
    store.values.set(storageKey('motion'), 'auto');
    store.values.set(storageKey('textScale'), 'huge');
    const { service } = createService(store);

    expect(service.setVolume('50')).toBe(50);
    expect(store.values.get(storageKey('volume'))).toBe('50');
    expect(service.setMotion('reduce')).toBe('reduce');
    expect(store.values.get(storageKey('motion'))).toBe('reduce');
    expect(service.setTextScale('large')).toBe('large');
    expect(store.values.get(storageKey('textScale'))).toBe('large');
    expect(service.read()).toEqual({
      sound: 'on',
      volume: 50,
      motion: 'reduce',
      textScale: 'large',
    });
  });

  it('silently swallows write failures and keeps the effective values', () => {
    const store = new MemoryStore({ failWrites: true });
    const { service } = createService(store);
    const changes: Settings[] = [];
    service.subscribe((settings) => changes.push(settings));

    expect(() => service.setSound('off')).not.toThrow();
    expect(() => service.setVolume(50)).not.toThrow();
    expect(() => service.setMotion('reduce')).not.toThrow();
    expect(() => service.setTextScale('xlarge')).not.toThrow();

    expect(service.setSound('off')).toBe('on');
    expect(service.setVolume(50)).toBe(100);
    expect(service.setMotion('reduce')).toBe('system');
    expect(service.setTextScale('xlarge')).toBe('normal');
    expect(service.read()).toEqual(SETTINGS_DEFAULTS);
    expect(store.values.size).toBe(0);
    expect(changes).toEqual([]);
  });

  it('silently ignores writes without any backing store', () => {
    const service = new SettingsService(new StorageService(null));

    expect(() => service.setSound('off')).not.toThrow();
    expect(service.setSound('off')).toBe('on');
    expect(service.setVolume(50)).toBe(100);
    expect(service.setMotion('reduce')).toBe('system');
    expect(service.setTextScale('xlarge')).toBe('normal');
    expect(service.read()).toEqual(SETTINGS_DEFAULTS);
  });
});

describe('SettingsService subscriptions', () => {
  it('notifies subscribers after a value changes and the write is visible', () => {
    const store = new MemoryStore();
    const { service } = createService(store);
    const changes: Array<{ settings: Settings; stored: string | null }> = [];
    service.subscribe((settings) => {
      changes.push({
        settings,
        stored: store.values.get(storageKey('sound')) ?? null,
      });
    });

    service.setSound('off');
    service.setVolume(40);
    service.setMotion('reduce');
    service.setTextScale('large');

    expect(changes).toEqual([
      {
        settings: {
          sound: 'off',
          volume: 100,
          motion: 'system',
          textScale: 'normal',
        },
        stored: 'off',
      },
      {
        settings: {
          sound: 'off',
          volume: 40,
          motion: 'system',
          textScale: 'normal',
        },
        stored: 'off',
      },
      {
        settings: {
          sound: 'off',
          volume: 40,
          motion: 'reduce',
          textScale: 'normal',
        },
        stored: 'off',
      },
      {
        settings: {
          sound: 'off',
          volume: 40,
          motion: 'reduce',
          textScale: 'large',
        },
        stored: 'off',
      },
    ]);
  });

  it('does not notify when the effective value is unchanged', () => {
    const { service } = createService();
    const listener = vi.fn();
    service.subscribe(listener);

    expect(service.setSound('on')).toBe('on');
    expect(service.setVolume(100)).toBe(100);
    expect(service.setMotion('system')).toBe('system');
    expect(service.setTextScale('normal')).toBe('normal');
    expect(service.setSound('bogus')).toBe('on');
    expect(service.setVolume('bogus')).toBe(100);
    expect(service.setMotion('bogus')).toBe('system');
    expect(service.setTextScale('bogus')).toBe('normal');
    expect(listener).not.toHaveBeenCalled();

    service.setSound('off');
    expect(listener).toHaveBeenCalledTimes(1);
    service.setSound('off');
    expect(listener).toHaveBeenCalledTimes(1);
    service.setTextScale('large');
    expect(listener).toHaveBeenCalledTimes(2);
    service.setTextScale('large');
    expect(listener).toHaveBeenCalledTimes(2);
    service.setTextScale('xlarge');
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('stops notifying after unsubscribe while other subscribers keep receiving', () => {
    const { service } = createService();
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = service.subscribe(first);
    service.subscribe(second);

    service.setVolume(50);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubscribeFirst();
    unsubscribeFirst();
    service.setVolume(25);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenLastCalledWith({
      sound: 'on',
      volume: 25,
      motion: 'system',
      textScale: 'normal',
    });
  });

  it('isolates listener failures from the setter and other subscribers', () => {
    const { service } = createService();
    const healthy = vi.fn();
    service.subscribe(() => {
      throw new Error('listener failed');
    });
    service.subscribe(healthy);

    expect(() => service.setMotion('reduce')).not.toThrow();
    expect(healthy).toHaveBeenCalledWith({
      sound: 'on',
      volume: 100,
      motion: 'reduce',
      textScale: 'normal',
    });
  });
});

describe('SettingsService refresh', () => {
  it('re-reads externally written values and publishes the fresh snapshot', () => {
    const store = new MemoryStore();
    const { service } = createService(store);
    const listener = vi.fn();
    service.subscribe(listener);

    store.values.set(storageKey('sound'), 'off');
    store.values.set(storageKey('volume'), '37');
    store.values.set(storageKey('motion'), 'reduce');
    store.values.set(storageKey('textScale'), 'xlarge');

    expect(service.refresh()).toEqual({
      sound: 'off',
      volume: 37,
      motion: 'reduce',
      textScale: 'xlarge',
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({
      sound: 'off',
      volume: 37,
      motion: 'reduce',
      textScale: 'xlarge',
    });
    // Refresh is read-only: it never writes or removes a stored key.
    expect(store.setCalls).toBe(0);
    expect(store.removeCalls).toBe(0);
    expect(store.values.get(storageKey('sound'))).toBe('off');
    expect(store.values.get(storageKey('volume'))).toBe('37');
    expect(store.values.get(storageKey('motion'))).toBe('reduce');
    expect(store.values.get(storageKey('textScale'))).toBe('xlarge');
  });

  it('falls back to normal for an invalid stored text scale without rewriting or deleting it', () => {
    const store = new MemoryStore();
    const { service } = createService(store);
    const listener = vi.fn();
    service.subscribe(listener);
    store.values.set(storageKey('textScale'), 'giant');

    expect(service.refresh()).toEqual(SETTINGS_DEFAULTS);
    expect(service.textScale).toBe('normal');
    expect(listener).toHaveBeenCalledWith(SETTINGS_DEFAULTS);
    expect(store.setCalls).toBe(0);
    expect(store.removeCalls).toBe(0);
    expect(store.values.get(storageKey('textScale'))).toBe('giant');
  });

  it('publishes the unchanged snapshot so subscribers can re-sync after an external write', () => {
    const { service } = createService();
    const listener = vi.fn();
    service.subscribe(listener);

    expect(service.refresh()).toEqual(SETTINGS_DEFAULTS);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(SETTINGS_DEFAULTS);
  });

  it('keeps read failures silent and isolates listener failures during refresh', () => {
    const store = new MemoryStore({ failReads: true });
    const { service } = createService(store);
    const healthy = vi.fn();
    service.subscribe(() => {
      throw new Error('listener failed');
    });
    service.subscribe(healthy);

    expect(() => service.refresh()).not.toThrow();
    expect(service.refresh()).toEqual(SETTINGS_DEFAULTS);
    expect(healthy).toHaveBeenCalledWith(SETTINGS_DEFAULTS);
    expect(store.setCalls).toBe(0);
    expect(store.removeCalls).toBe(0);
  });
});
