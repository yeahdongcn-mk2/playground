// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  abortError,
  blurActiveElement,
  cssColor,
  queryAll,
  waitForReady,
} from './view-runtime';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('cssColor', () => {
  it('converts opaque numeric palette entries to six-digit hex', () => {
    expect(cssColor(0x112233)).toBe('#112233');
    expect(cssColor(0x112233, 1)).toBe('#112233');
    expect(cssColor(0xffffff)).toBe('#ffffff');
    expect(cssColor(0x000000)).toBe('#000000');
  });

  it('keeps a translucent alpha as an rgba() colour', () => {
    expect(cssColor(0x112233, 0.5)).toBe('rgba(17, 34, 51, 0.5)');
    expect(cssColor(0xffffff, 0.12)).toBe('rgba(255, 255, 255, 0.12)');
    expect(cssColor(0x000000, 0)).toBe('rgba(0, 0, 0, 0)');
    // Alpha is preserved apart from the [0, 1] clamp, so a near-opaque value
    // stays translucent instead of silently becoming #rrggbb.
    expect(cssColor(0x112233, 0.9999)).toBe('rgba(17, 34, 51, 0.9999)');
    expect(cssColor(0x112233, 0.30004)).toBe('rgba(17, 34, 51, 0.30004)');
  });

  it('clamps out-of-range and non-finite alpha instead of emitting it', () => {
    expect(cssColor(0x112233, 2)).toBe('#112233');
    expect(cssColor(0x112233, -1)).toBe('rgba(17, 34, 51, 0)');
    expect(cssColor(0x112233, Number.NaN)).toBe('#112233');
    expect(cssColor(0x112233, Number.POSITIVE_INFINITY)).toBe('#112233');
  });

  it('falls back to black for a non-finite rgb value', () => {
    expect(cssColor(Number.NaN)).toBe('#000000');
    expect(cssColor(Number.POSITIVE_INFINITY, 0.5)).toBe('rgba(0, 0, 0, 0.5)');
  });

  it('uses only the low 24 bits and floors fractional rgb input', () => {
    expect(cssColor(0xff112233, 0.25)).toBe('rgba(17, 34, 51, 0.25)');
    expect(cssColor(0x1000000)).toBe('#000000');
    expect(cssColor(0x112233 + 0.9)).toBe('#112233');
    // floor(-0.5) is -1, so masking yields #ffffff; truncating to 0 instead
    // would yield #000000, which pins the floor-before-mask contract.
    expect(cssColor(-0.5)).toBe('#ffffff');
    // A negative value is masked into the same 24 colour bits, exactly like
    // the bitwise channels of a numeric palette entry.
    expect(cssColor(-1)).toBe('#ffffff');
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

    await expect(waitForReady(Promise.resolve(), controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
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
