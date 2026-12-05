// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  abortError,
  blurActiveElement,
  queryAll,
  waitForReady,
} from './view-runtime';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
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
