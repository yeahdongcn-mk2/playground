// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  abortError,
  blurActiveElement,
  createMountSignal,
  debugEnabled,
  debugParams,
  debugQuery,
  debugWindow,
  installDebugApi,
  nextSeed,
  queryAll,
  resolveDebugInt,
  resolveDebugSeed,
  resolveDebugSeedOrDefault,
  resolveDebugTicks,
  resolveOpeningSeed,
  waitForReady,
} from './view-runtime';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  document.body.innerHTML = '';
  delete (window as unknown as { __playground?: unknown }).__playground;
  window.history.replaceState(null, '', '/');
});

describe('static dependency boundary', () => {
  it('does not pull the shared view skeleton in through a side-effect import', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'games', 'view-runtime.ts'),
      'utf8',
    );
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    expect(code).not.toMatch(/game-view-shared/);
    const specifiers = [
      ...code.matchAll(
        /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
      ),
    ].map((match) => match[1]);
    expect(specifiers).toEqual(['../core/game']);
    expect(code).toMatch(
      /^import type \{ GameStart \} from '\.\.\/core\/game';$/m,
    );
  });
});

describe('abortError', () => {
  it('builds the AbortError every game view throws on a cancelled mount', () => {
    const error = abortError();
    expect(error).toBeInstanceOf(DOMException);
    expect(error.name).toBe('AbortError');
    expect(error.message).toBe('Game mount aborted');
  });
});

describe('waitForReady', () => {
  it('rejects immediately when the mount signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');

    await expect(waitForReady(Promise.resolve(), controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(addSpy).not.toHaveBeenCalled();
  });

  it('resolves with the ready promise and removes the abort listener', async () => {
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');

    await expect(waitForReady(Promise.resolve(), controller.signal)).resolves.toBeUndefined();

    expect(addSpy).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });
    const [, listener] = addSpy.mock.calls[0] ?? [];
    expect(removeSpy).toHaveBeenCalledWith('abort', listener);
  });

  it('keeps the ready rejection and removes the abort listener', async () => {
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const failure = new Error('scene failed to start');

    await expect(waitForReady(Promise.reject(failure), controller.signal)).rejects.toBe(failure);

    const [, listener] = addSpy.mock.calls[0] ?? [];
    expect(removeSpy).toHaveBeenCalledWith('abort', listener);
  });

  it('rejects when the mount signal aborts while the game is starting', async () => {
    const controller = new AbortController();
    const ready = waitForReady(new Promise<void>(() => {}), controller.signal);

    controller.abort();

    await expect(ready).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('createMountSignal', () => {
  it('forwards a mount abort to the listener signal', () => {
    const mount = new AbortController();
    const [signal, dispose] = createMountSignal(mount.signal);

    expect(signal.aborted).toBe(false);
    mount.abort();
    expect(signal.aborted).toBe(true);
    dispose();
  });

  it('detaches and aborts the listener signal on idempotent dispose', () => {
    const mount = new AbortController();
    const addSpy = vi.spyOn(mount.signal, 'addEventListener');
    const removeSpy = vi.spyOn(mount.signal, 'removeEventListener');
    const [signal, dispose] = createMountSignal(mount.signal);
    const [, listener] = addSpy.mock.calls[0] ?? [];

    expect(addSpy).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });
    expect(signal.aborted).toBe(false);

    dispose();
    expect(signal.aborted).toBe(true);
    expect(removeSpy).toHaveBeenCalledWith('abort', listener);

    dispose();
    expect(removeSpy).toHaveBeenCalledTimes(1);
    mount.abort();
    expect(signal.aborted).toBe(true);
  });

  it('starts already aborted without attaching a listener to an aborted mount signal', () => {
    const mount = new AbortController();
    mount.abort();
    const addSpy = vi.spyOn(mount.signal, 'addEventListener');
    const [signal, dispose] = createMountSignal(mount.signal);

    expect(signal.aborted).toBe(true);
    expect(addSpy).not.toHaveBeenCalled();
    dispose();
    expect(signal.aborted).toBe(true);
  });
});

describe('blurActiveElement', () => {
  it('blurs the active element when it is an HTMLElement', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    const blurSpy = vi.spyOn(button, 'blur');

    blurActiveElement();

    expect(blurSpy).toHaveBeenCalledTimes(1);
  });

  it('leaves an active element that is not an HTMLElement alone', () => {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    const blurSpy = vi.fn();
    Object.defineProperty(circle, 'blur', { configurable: true, value: blurSpy });
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(circle);

    blurActiveElement();

    expect(blurSpy).not.toHaveBeenCalled();
  });
});

describe('queryAll', () => {
  it('returns the matches as a real array', () => {
    const root = document.createElement('div');
    root.innerHTML = '<span class="item"></span><span class="item"></span><span></span>';

    const matches = queryAll<HTMLSpanElement>(root, '.item');

    expect(Array.isArray(matches)).toBe(true);
    expect(matches).toHaveLength(2);
    expect(matches.every((element) => element instanceof HTMLSpanElement)).toBe(true);
  });
});

describe('debugParams', () => {
  it('reads the hash query first and falls back to the page search query', () => {
    window.history.replaceState(
      null,
      '',
      '/?seed=page&ticks=9#/games/2048?seed=hash&steps=4',
    );
    const params = debugParams();
    expect(params.get('seed')).toBe('hash');
    expect(params.get('steps')).toBe('4');
    expect(params.get('ticks')).toBeNull();

    window.history.replaceState(null, '', '/?debug=1&seed=page#/games/2048');
    const fallback = debugParams();
    expect(fallback.has('debug')).toBe(true);
    expect(fallback.get('seed')).toBe('page');
  });
});

describe('debugEnabled', () => {
  it('is always true on the Vite dev server', () => {
    vi.stubEnv('DEV', true);
    window.history.replaceState(null, '', '/#/games/2048');
    expect(debugEnabled()).toBe(true);
  });

  it('reads the hash debug flag in a build and ignores other query keys', () => {
    vi.stubEnv('DEV', false);
    for (const [url, expected] of [
      ['/#/games/2048?debug=1', true],
      ['/#/games/2048?debug', true],
      ['/#/games/2048?seed=7', false],
      ['/#/games/2048', false],
      ['/', false],
    ] as const) {
      window.history.replaceState(null, '', url);
      expect(debugEnabled(), url).toBe(expected);
    }
  });

  it('only enables debug for an exact debug key in the hash query', () => {
    vi.stubEnv('DEV', false);
    for (const [url, expected] of [
      ['/#/games/2048?seed=1?debug', false],
      ['/#/games/2048?seed=debug', false],
      ['/#/games/2048?debugger=1', false],
      ['/?debug=1#/games/2048', false],
      ['/#/games/2048?seed=7&debug', true],
      ['/#/games/2048?debug=0&seed=7', true],
    ] as const) {
      window.history.replaceState(null, '', url);
      expect(debugEnabled(), url).toBe(expected);
    }
  });
});

describe('debugQuery', () => {
  it('returns null while debug mode is off and the parsed query while on', () => {
    vi.stubEnv('DEV', false);
    window.history.replaceState(null, '', '/?seed=page#/games/2048');
    expect(debugQuery()).toBeNull();

    window.history.replaceState(
      null,
      '',
      '/?seed=page#/games/2048?debug=1&seed=hash',
    );
    expect(debugQuery()?.get('seed')).toBe('hash');
    expect(debugQuery()?.has('debug')).toBe(true);

    vi.stubEnv('DEV', true);
    window.history.replaceState(null, '', '/#/games/2048');
    expect(debugQuery()).toEqual(new URLSearchParams());
    window.history.replaceState(null, '', '/#/games/2048?seed=dev');
    expect(debugQuery()?.get('seed')).toBe('dev');
  });

  it('keeps the page-search fallback while debug mode is on', () => {
    vi.stubEnv('DEV', true);
    window.history.replaceState(null, '', '/?seed=page#/games/2048');
    expect(debugQuery()?.get('seed')).toBe('page');
  });
});

describe('nextSeed', () => {
  it('mixes the clock and random value into a uint32', () => {
    vi.spyOn(Date, 'now').mockReturnValue(0x1234_5678);
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    expect(nextSeed()).toBe(
      ((0x1234_5678 ^ Math.floor(0.25 * 0xffff_ffff)) >>> 0),
    );
    expect(nextSeed()).toBeGreaterThanOrEqual(0);
    expect(nextSeed()).toBeLessThanOrEqual(0xffff_ffff);
  });
});

describe('resolveDebugInt', () => {
  it('parses trimmed integers within inclusive bounds', () => {
    expect(resolveDebugInt('42', 0, 100)).toBe(42);
    expect(resolveDebugInt(' 42 ', 0, 100)).toBe(42);
    expect(resolveDebugInt('0', 0, 0)).toBe(0);
    expect(resolveDebugInt('100', 0, 100)).toBe(100);
    expect(resolveDebugInt('-3', -5, 5)).toBe(-3);
  });

  it('rejects absent, blank, non-integer and out-of-range tokens', () => {
    for (const raw of [
      null,
      undefined,
      '',
      '   ',
      'abc',
      '1.5',
      'Infinity',
      'NaN',
      '12px',
      '-1',
      '101',
    ]) {
      expect(resolveDebugInt(raw, 0, 100), String(raw)).toBeUndefined();
    }
    expect(resolveDebugInt('6', 0, 5)).toBeUndefined();
    // An inverted range accepts nothing instead of throwing.
    expect(resolveDebugInt('1', 5, 0)).toBeUndefined();
  });
});

describe('resolveDebugSeed', () => {
  it('accepts the full uint32 range and rejects anything outside it', () => {
    expect(resolveDebugSeed('0')).toBe(0);
    expect(resolveDebugSeed(' 7 ')).toBe(7);
    expect(resolveDebugSeed('4294967295')).toBe(0xffff_ffff);
    expect(resolveDebugSeed('4294967296')).toBeUndefined();
    expect(resolveDebugSeed('-1')).toBeUndefined();
    expect(resolveDebugSeed('1.5')).toBeUndefined();
    expect(resolveDebugSeed(null)).toBeUndefined();
    expect(resolveDebugSeed(undefined)).toBeUndefined();
    expect(resolveDebugSeed('')).toBeUndefined();
  });
});

describe('resolveDebugTicks', () => {
  it('accepts 0 through 100000 and rejects anything outside it', () => {
    expect(resolveDebugTicks('0')).toBe(0);
    expect(resolveDebugTicks(' 120 ')).toBe(120);
    expect(resolveDebugTicks('100000')).toBe(100_000);
    expect(resolveDebugTicks('100001')).toBeUndefined();
    expect(resolveDebugTicks('-1')).toBeUndefined();
    expect(resolveDebugTicks('1.5')).toBeUndefined();
    expect(resolveDebugTicks(null)).toBeUndefined();
    expect(resolveDebugTicks(undefined)).toBeUndefined();
    expect(resolveDebugTicks('')).toBeUndefined();
  });
});

describe('resolveDebugSeedOrDefault', () => {
  it('keeps any explicit finite number, including 0, negative and fractional values', () => {
    expect(resolveDebugSeedOrDefault('0', 1)).toBe(0);
    expect(resolveDebugSeedOrDefault('7', 1)).toBe(7);
    expect(resolveDebugSeedOrDefault(' 7 ', 1)).toBe(7);
    expect(resolveDebugSeedOrDefault('-3', 1)).toBe(-3);
    expect(resolveDebugSeedOrDefault('1.5', 1)).toBe(1.5);
  });

  it('falls back for absent, blank and non-finite values', () => {
    for (const raw of [
      null,
      undefined,
      '',
      '   ',
      'abc',
      'Infinity',
      '-Infinity',
      'NaN',
    ]) {
      expect(resolveDebugSeedOrDefault(raw, 1), String(raw)).toBe(1);
    }
    expect(resolveDebugSeedOrDefault('Infinity', 42)).toBe(42);
  });
});

describe('resolveOpeningSeed', () => {
  it('prefers a start seed over the debug seed and normalizes it to uint32', () => {
    const random = vi.spyOn(Math, 'random');
    expect(resolveOpeningSeed({ seed: 7 }, 99)).toBe(7);
    expect(resolveOpeningSeed({ seed: -1 }, 99)).toBe(0xffff_ffff);
    expect(resolveOpeningSeed({ seed: 0 }, 99)).toBe(0);
    expect(resolveOpeningSeed({ seed: 0x1_0000_0005 }, 99)).toBe(5);
    expect(random).not.toHaveBeenCalled();
  });

  it('uses an explicit debug seed, including zero, when no start exists', () => {
    const random = vi.spyOn(Math, 'random');
    expect(resolveOpeningSeed(undefined, 0)).toBe(0);
    expect(resolveOpeningSeed(undefined, 42)).toBe(42);
    expect(resolveOpeningSeed(undefined, -1)).toBe(0xffff_ffff);
    expect(random).not.toHaveBeenCalled();
  });

  it('draws a fresh seed only when neither a start nor a debug seed exists', () => {
    vi.spyOn(Date, 'now').mockReturnValue(0);
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    expect(resolveOpeningSeed(undefined, undefined)).toBe(
      Math.floor(0.25 * 0xffff_ffff) >>> 0,
    );
  });
});

describe('debugWindow', () => {
  it('returns the live window and exposes, reads and removes the shared seam', () => {
    interface TestDebugApi {
      readonly gameId: 'test';
      readonly getState: () => number;
    }
    const api = debugWindow<TestDebugApi>();
    expect(api as unknown).toBe(window);
    expect(api.__playground).toBeUndefined();

    const seam: TestDebugApi = { gameId: 'test', getState: () => 1 };
    api.__playground = seam;
    expect(
      (window as unknown as { __playground?: TestDebugApi }).__playground,
    ).toBe(seam);

    delete api.__playground;
    expect(api.__playground).toBeUndefined();
    expect(
      (window as unknown as { __playground?: TestDebugApi }).__playground,
    ).toBeUndefined();
  });
});

describe('installDebugApi', () => {
  interface TestDebugApi {
    readonly gameId: 'test';
    readonly destroy: () => void;
  }

  function currentSeam(): TestDebugApi | undefined {
    return (window as unknown as { __playground?: TestDebugApi }).__playground;
  }

  it('installs the api and removes only its own instance', () => {
    const first: TestDebugApi = { gameId: 'test', destroy: vi.fn() };
    const second: TestDebugApi = { gameId: 'test', destroy: vi.fn() };

    const uninstallFirst = installDebugApi(first);
    expect(currentSeam()).toBe(first);

    const uninstallSecond = installDebugApi(second);
    expect(currentSeam()).toBe(second);

    uninstallFirst();
    expect(currentSeam()).toBe(second);
    uninstallFirst();
    expect(currentSeam()).toBe(second);

    uninstallSecond();
    expect(currentSeam()).toBeUndefined();
    uninstallSecond();
    expect(currentSeam()).toBeUndefined();
  });

  it('keeps a reinstall of the same api alive when an older cleanup runs again', () => {
    const api: TestDebugApi = { gameId: 'test', destroy: vi.fn() };

    const uninstallFirst = installDebugApi(api);
    uninstallFirst();
    expect(currentSeam()).toBeUndefined();

    const uninstallSecond = installDebugApi(api);
    expect(currentSeam()).toBe(api);
    uninstallFirst();
    expect(currentSeam()).toBe(api);

    uninstallSecond();
    expect(currentSeam()).toBeUndefined();
  });
});
