import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createClipboardCopyHandler,
  type ClipboardCopyHandler,
  type ClipboardTextWriter,
} from '../../src/games/clipboard-copy';

const TEXT = 'https://arcade.test/playground/index.html#/report/snake/abc123';

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'games', 'clipboard-copy.ts'),
  'utf8',
);

/** Source with comments removed, so prose cannot satisfy a code check either. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(
  /(^|[^:])\/\/[^\n]*/g,
  '$1',
);

interface RecordedCalls {
  copied: number;
  fallback: number;
}

interface Recorder {
  readonly calls: RecordedCalls;
  readonly onCopied: () => void;
  readonly onFallback: () => void;
}

function recorder(): Recorder {
  const calls: RecordedCalls = { copied: 0, fallback: 0 };
  return {
    calls,
    onCopied: () => {
      calls.copied += 1;
    },
    onFallback: () => {
      calls.fallback += 1;
    },
  };
}

function handlerFor(
  clipboard: () => ClipboardTextWriter | null,
  recorded: Recorder = recorder(),
): { handler: ClipboardCopyHandler; calls: RecordedCalls } {
  const handler = createClipboardCopyHandler({
    clipboard,
    text: TEXT,
    onCopied: recorded.onCopied,
    onFallback: recorded.onFallback,
  });
  return { handler, calls: recorded.calls };
}

interface DeferredWrite {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

function deferredWrite(): DeferredWrite {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Let a write's settled promise run its callbacks before asserting. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createClipboardCopyHandler', () => {
  it('writes the fixed text once and reports the newest success', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const { handler, calls } = handlerFor(() => ({ writeText }));

    expect(() => {
      handler();
    }).not.toThrow();

    await flush();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(TEXT);
    expect(calls).toEqual({ copied: 1, fallback: 0 });
  });

  it('resolves the clipboard on every click, so a late one is used', async () => {
    let current: ClipboardTextWriter | null = null;
    const clipboard = vi.fn(() => current);
    const writeText = vi.fn(() => Promise.resolve());
    const { handler, calls } = handlerFor(clipboard);

    handler();
    expect(clipboard).toHaveBeenCalledTimes(1);
    expect(calls).toEqual({ copied: 0, fallback: 1 });

    current = { writeText };
    handler();
    await flush();

    expect(clipboard).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenCalledWith(TEXT);
    expect(calls).toEqual({ copied: 1, fallback: 1 });
  });

  it('falls back without writing when the clipboard is null', () => {
    const clipboard = vi.fn((): ClipboardTextWriter | null => null);
    const { handler, calls } = handlerFor(clipboard);

    handler();

    expect(clipboard).toHaveBeenCalledTimes(1);
    expect(calls).toEqual({ copied: 0, fallback: 1 });
  });

  it('falls back when the clipboard lookup throws', () => {
    const { handler, calls } = handlerFor(() => {
      throw new Error('clipboard getter is blocked');
    });

    expect(() => {
      handler();
    }).not.toThrow();
    expect(calls).toEqual({ copied: 0, fallback: 1 });
  });

  it('falls back when writeText rejects', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    const { handler, calls } = handlerFor(() => ({ writeText }));

    handler();
    await flush();

    expect(writeText).toHaveBeenCalledWith(TEXT);
    expect(calls).toEqual({ copied: 0, fallback: 1 });
  });

  it('falls back without throwing when writeText throws synchronously', () => {
    const writeText = vi.fn((): Promise<void> => {
      throw new Error('blocked by policy');
    });
    const { handler, calls } = handlerFor(() => ({ writeText }));

    expect(() => {
      handler();
    }).not.toThrow();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(calls).toEqual({ copied: 0, fallback: 1 });
  });

  it('ignores a stale rejection that arrives after a newer success', async () => {
    const first = deferredWrite();
    const second = deferredWrite();
    const writeText = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { handler, calls } = handlerFor(() => ({ writeText }));

    handler();
    handler();

    // The second click wins first; the first click's rejection arrives late.
    second.resolve();
    await flush();
    expect(calls).toEqual({ copied: 1, fallback: 0 });

    first.reject(new Error('stale'));
    await flush();
    expect(calls).toEqual({ copied: 1, fallback: 0 });
  });

  it('ignores a stale success that arrives after a newer failure', async () => {
    const first = deferredWrite();
    const second = deferredWrite();
    const writeText = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { handler, calls } = handlerFor(() => ({ writeText }));

    handler();
    handler();

    // The second click fails first; the first click's success arrives late.
    second.reject(new Error('denied'));
    await flush();
    expect(calls).toEqual({ copied: 0, fallback: 1 });

    first.resolve();
    await flush();
    expect(calls).toEqual({ copied: 0, fallback: 1 });
  });

  it('does not let an older click announce while a newer one is pending', async () => {
    const first = deferredWrite();
    const second = deferredWrite();
    const writeText = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { handler, calls } = handlerFor(() => ({ writeText }));

    handler();
    handler();

    first.resolve();
    await flush();
    expect(calls).toEqual({ copied: 0, fallback: 0 });

    second.resolve();
    await flush();
    expect(calls).toEqual({ copied: 1, fallback: 0 });
  });

  it('never leaves an unhandled rejection behind', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      const stale = deferredWrite();
      const latest = deferredWrite();
      let call = 0;
      const writeText = vi.fn(() =>
        call++ === 0 ? stale.promise : latest.promise,
      );
      const { handler } = handlerFor(() => ({ writeText }));

      handler();
      handler();
      latest.reject(new Error('denied'));
      stale.reject(new Error('stale'));

      await flush();
      await flush();

      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('clipboard-copy module contract', () => {
  it('carries only the copy flow: no DOM, labels, classes or network', () => {
    expect(CODE).not.toMatch(/\bdocument\b/);
    expect(CODE).not.toMatch(
      /\b(?:querySelector|createElement|classList|className|textContent|innerHTML|dataset)\b/,
    );
    expect(CODE).not.toMatch(
      /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/,
    );
  });
});
