// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GhostRun } from '../../src/share/ghost-contract';
import {
  GHOST_LINK_MAX_CODE_LENGTH,
  decodeGhostLink,
  ghostReplayHref,
  type GhostLinkDecodeResult,
} from '../../src/share/ghost-link';
import {
  GHOST_ACTION_ARIA_LABEL,
  GHOST_ACTION_LABEL,
  GHOST_COPIED_MESSAGE,
  GHOST_FALLBACK_MESSAGE,
  GHOST_LINK_INVALID_RUN_MESSAGE,
  GHOST_LINK_INPUT_ARIA_LABEL,
  GHOST_LINK_TOO_LONG_MESSAGE,
  GHOST_REPLAY_ARIA_LABEL,
  GHOST_REPLAY_LABEL,
  createGhostLinkAction,
  type GhostLinkAction,
  type GhostLinkClipboard,
} from '../../src/games/ghost-link-action';

const CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'ghost-link-action.css'),
  'utf8',
);

const RUN: GhostRun = {
  version: 1,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'block', tick: 180 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 2 },
};

const PAGE_URL =
  'https://arcade.test/playground/index.html?debug=1#/games/zhen-sha';

/** Capture the error a call throws, failing the test when it does not throw. */
function captureThrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw');
}

/** Decode the ghost code the action's copied URL carries. */
function decodeFromLink(link: string): GhostLinkDecodeResult {
  const hash = new URL(link).hash;
  const query = hash.slice(hash.indexOf('?') + 1);
  return decodeGhostLink(new URLSearchParams(query).get('ghost') ?? '');
}

/** Decode the ghost code one in-app replay href (`#/games/zhen-sha?ghost=`) carries. */
function decodeFromReplayHref(href: string): GhostLinkDecodeResult {
  const hash = new URL(href, PAGE_URL).hash;
  const query = hash.slice(hash.indexOf('?') + 1);
  return decodeGhostLink(new URLSearchParams(query).get('ghost') ?? '');
}

let fetchSpy: ReturnType<typeof vi.fn>;
let xhrOpenSpy: ReturnType<typeof vi.spyOn>;
let webSocketSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  document.body.replaceChildren();
  window.history.replaceState({}, '', '/index.html');
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
  webSocketSpy = vi.fn();
  vi.stubGlobal('WebSocket', webSocketSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  window.history.replaceState({}, '', '/index.html');
});

function mountRun(
  run: GhostRun,
  clipboard: GhostLinkClipboard | null,
): GhostLinkAction {
  const action = createGhostLinkAction(run, {
    clipboard,
    document,
    baseUrl: PAGE_URL,
  });
  document.body.append(action.element);
  return action;
}

function mount(clipboard: GhostLinkClipboard | null): GhostLinkAction {
  return mountRun(RUN, clipboard);
}

/** Let the microtask that resolves or rejects `writeText` settle. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

interface DeferredWrite {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/** A `writeText` result the test settles by hand, in any order. */
function deferredWrite(): DeferredWrite {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function expectNoNetwork(): void {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrOpenSpy).not.toHaveBeenCalled();
  expect(webSocketSpy).not.toHaveBeenCalled();
}

/**
 * Encoded bytes whose base64url code is two characters past the ceiling.
 *
 * A legal run cannot reach the ceiling, so the too-long tests stub
 * `TextEncoder.prototype.encode` with these bytes to exercise the capacity
 * branch. base64url is four characters per three bytes, so one byte past
 * three quarters of the ceiling encodes to the smallest overflow past it.
 */
function oversizedEncodedBytes(): Uint8Array<ArrayBuffer> {
  const length = Math.floor((GHOST_LINK_MAX_CODE_LENGTH * 3) / 4) + 1;
  return new Uint8Array(new ArrayBuffer(length));
}

function expectFallbackShown(action: GhostLinkAction): void {
  expect(action.linkInput.hidden).toBe(false);
  expect(action.linkInput.readOnly).toBe(true);
  expect(action.linkInput.value).toBe(action.link);
  expect(action.linkInput.selectionStart).toBe(0);
  expect(action.linkInput.selectionEnd).toBe(action.link.length);
  expect(document.activeElement).toBe(action.linkInput);
}

describe('ghost link action constants', () => {
  it('pins the fixed labels, messages and aria names', () => {
    expect(GHOST_ACTION_LABEL).toBe('复制幽灵链接');
    expect(GHOST_ACTION_ARIA_LABEL).toBe(
      '复制本局幽灵链接，让朋友在同一局里和你比',
    );
    expect(GHOST_REPLAY_LABEL).toBe('再打这个影子');
    expect(GHOST_REPLAY_ARIA_LABEL).toBe('打开本局幽灵回放，再打这个影子');
    expect(GHOST_LINK_INPUT_ARIA_LABEL).toBe('幽灵链接，可全选后复制');
    expect(GHOST_COPIED_MESSAGE).toBe('幽灵链接已复制');
    expect(GHOST_FALLBACK_MESSAGE).toBe(
      '剪贴板不可用，已为你选中幽灵链接，请手动复制',
    );
    expect(GHOST_LINK_INVALID_RUN_MESSAGE).toBe('本局录制无效，无法生成链接');
    expect(GHOST_LINK_TOO_LONG_MESSAGE).toBe('本局录制过长，无法生成链接');
  });
});

describe('createGhostLinkAction', () => {
  it('复制按钮与再打链接同属一个结算动作元素，且都可键盘聚焦', () => {
    const action = mount({ writeText: vi.fn(() => Promise.resolve()) });

    expect(action.failure).toBeNull();
    expect(action.button.classList.contains('button')).toBe(true);
    expect(action.button.type).toBe('button');
    expect(action.button.tabIndex).toBe(0);
    expect(action.button.textContent).toBe('复制幽灵链接');
    expect(action.button.getAttribute('aria-label')).toBe(
      '复制本局幽灵链接，让朋友在同一局里和你比',
    );
    expect(action.element.dataset.testid).toBe('ghost-action');
    expect(action.button.dataset.testid).toBe('ghost-button');
    expect(action.linkInput.dataset.testid).toBe('ghost-link-input');
    expect(action.status.dataset.testid).toBe('ghost-link-status');

    expect(action.replay.tagName).toBe('A');
    expect(action.replay.classList.contains('button')).toBe(true);
    expect(action.replay.classList.contains('ghost-link-action__replay')).toBe(true);
    expect(action.replay.textContent).toBe('再打这个影子');
    expect(action.replay.getAttribute('aria-label')).toBe(
      '打开本局幽灵回放，再打这个影子',
    );
    expect(action.replay.dataset.testid).toBe('ghost-replay');
    expect(action.element.contains(action.replay)).toBe(true);
    expect(action.element.contains(action.button)).toBe(true);
    // A real anchor with an href, not a scripted button: it stays focusable
    // and keyboard/middle-click follow the in-app route.
    action.replay.focus();
    expect(document.activeElement).toBe(action.replay);

    expect(action.linkInput.hidden).toBe(true);
    expect(action.linkInput.readOnly).toBe(true);
    expect(action.linkInput.getAttribute('aria-label')).toBe(
      '幽灵链接，可全选后复制',
    );
    expect(action.status.getAttribute('role')).toBe('status');
    expect(action.status.getAttribute('aria-live')).toBe('polite');
    expect(action.status.getAttribute('aria-atomic')).toBe('true');
  });

  it('再打这个影子复用 ghostReplayHref，与复制链接指向同一局回放', () => {
    const action = mount(null);

    const replayHref = action.replay.getAttribute('href');
    expect(replayHref).toBe(ghostReplayHref(RUN));
    expect(replayHref).toMatch(/^#\/games\/zhen-sha\?ghost=[A-Za-z0-9_-]+$/);

    const decoded = decodeFromReplayHref(replayHref ?? '');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    expect(decoded.run).toEqual(RUN);

    // The absolute copy URL and the in-app replay href carry the same code,
    // so a replayed duel is exactly the one this settlement recorded.
    const replayCode = new URLSearchParams(
      new URL(replayHref ?? '', PAGE_URL).hash.split('?').at(1) ?? '',
    ).get('ghost');
    const copyCode = new URLSearchParams(
      new URL(action.link).hash.split('?').at(1) ?? '',
    ).get('ghost');
    expect(replayCode).not.toBeNull();
    expect(copyCode).toBe(replayCode);
    expectNoNetwork();
  });

  it('CSS 给按钮 44px 触控目标并隐藏降级字段', () => {
    expect(CSS).toMatch(
      /\.ghost-link-action__button\s*\{[^}]*min-height:\s*44px/,
    );
    expect(CSS).toMatch(
      /\.ghost-link-action__button\s*\{[^}]*min-width:\s*44px/,
    );
    // The replay link is a second tap target on the same row and keeps the
    // same 44px minimum at 320px.
    expect(CSS).toMatch(
      /\.ghost-link-action__replay\s*\{[^}]*min-height:\s*44px/,
    );
    expect(CSS).toMatch(
      /\.ghost-link-action__replay\s*\{[^}]*min-width:\s*44px/,
    );
    expect(CSS).toMatch(/\.ghost-link-action__fallback\[hidden\]\s*\{\s*display:\s*none;/);
    // `.button` sets `display: inline-flex`, which beats the UA `[hidden]`
    // rule; only these author rules actually hide a failed action's controls
    // in a real browser. jsdom force-applies `[hidden]`, so pin the source
    // rules here instead of relying on a computed-style assertion.
    const withoutComments = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const selector of [
      '.ghost-link-action__button[hidden]',
      '.ghost-link-action__replay[hidden]',
    ]) {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // The two selectors share one rule, so allow the other selector (and
      // its comma) between this selector and the rule's opening brace.
      expect(withoutComments).toMatch(
        new RegExp(`${escaped}[^{}]*\\{[^}]*display:\\s*none`),
      );
    }
    expect(CSS).toContain('max-width: 100%');
    expect(CSS).toContain('var(--bg-deep)');
    // No hard-coded colour literals: the block inherits the shell palette.
    expect(CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('clipboard 成功时写入可解码回同一 run 的完整链接并播报', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const action = mount({ writeText });

    action.button.click();
    await flush();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(action.link);
    expect(action.link.startsWith('https://arcade.test/playground/index.html#/games/zhen-sha?ghost=')).toBe(
      true,
    );
    expect(new URL(action.link).hash.startsWith('#/games/zhen-sha?ghost=')).toBe(
      true,
    );

    const decoded = decodeFromLink(action.link);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    expect(decoded.run).toEqual(RUN);

    expect(action.linkInput.hidden).toBe(true);
    expect(action.status.textContent).toBe('幽灵链接已复制');
    expectNoNetwork();
  });

  it('clipboard 缺失时展示可全选的只读 input 且不抛错', () => {
    const action = mount(null);

    expect(() => {
      action.button.click();
    }).not.toThrow();

    expectFallbackShown(action);
    expect(action.status.textContent).toBe(
      '剪贴板不可用，已为你选中幽灵链接，请手动复制',
    );
    expectNoNetwork();
  });

  it('未注入 clipboard 时按 navigator.clipboard 探测并走降级', () => {
    expect(document.defaultView?.navigator.clipboard).toBeUndefined();
    const action = createGhostLinkAction(RUN, { document, baseUrl: PAGE_URL });
    document.body.append(action.element);

    action.button.click();

    expectFallbackShown(action);
    expect(action.status.textContent).toBe(
      '剪贴板不可用，已为你选中幽灵链接，请手动复制',
    );
    expectNoNetwork();
  });

  it('未注入 clipboard 时使用探测到的 navigator.clipboard 写入并播报成功', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const navigatorWithClipboard = window.navigator as unknown as {
      clipboard?: unknown;
    };
    Object.defineProperty(navigatorWithClipboard, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    try {
      const action = createGhostLinkAction(RUN, {
        document,
        baseUrl: PAGE_URL,
      });
      document.body.append(action.element);

      action.button.click();
      await flush();

      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(action.link);
      expect(action.linkInput.hidden).toBe(true);
      expect(action.status.textContent).toBe('幽灵链接已复制');
      expectNoNetwork();
    } finally {
      delete navigatorWithClipboard.clipboard;
    }
  });

  it('writeText reject 时降级为可全选 input，且不产生未处理拒绝', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    const action = mount({ writeText });

    action.button.click();
    await flush();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(action.link);
    expectFallbackShown(action);
    expect(action.status.textContent).toBe(
      '剪贴板不可用，已为你选中幽灵链接，请手动复制',
    );
    expectNoNetwork();
  });

  it('失败后再次成功会隐藏降级字段并播报已复制', async () => {
    let attempt = 0;
    const writeText = vi.fn(() => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error('denied'))
        : Promise.resolve();
    });
    const action = mount({ writeText });

    action.button.click();
    await flush();
    expect(action.linkInput.hidden).toBe(false);

    action.button.click();
    await flush();
    expect(action.linkInput.hidden).toBe(true);
    expect(action.status.textContent).toBe('幽灵链接已复制');
    expectNoNetwork();
  });

  it('第一次写入晚到 reject 不覆盖第二次点击的已复制播报', async () => {
    const first = deferredWrite();
    const second = deferredWrite();
    const writeText = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const action = mount({ writeText });

    action.button.click();
    action.button.click();

    // The second click finishes first and announces the copy.
    second.resolve();
    await flush();
    expect(action.linkInput.hidden).toBe(true);
    expect(action.status.textContent).toBe('幽灵链接已复制');

    // The first click's slow write then rejects; it must not re-show the
    // fallback or overwrite the newer click's announcement.
    first.reject(new Error('stale'));
    await flush();

    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenNthCalledWith(1, action.link);
    expect(writeText).toHaveBeenNthCalledWith(2, action.link);
    expect(action.linkInput.hidden).toBe(true);
    expect(action.status.textContent).toBe('幽灵链接已复制');
    expectNoNetwork();
  });

  it('honours an injected document and throws the shared missing-document Error', () => {
    const customDocument = document.implementation.createHTMLDocument('custom');
    const action = createGhostLinkAction(RUN, {
      document: customDocument,
      baseUrl: PAGE_URL,
    });

    expect(action.element.ownerDocument).toBe(customDocument);
    expect(action.button.ownerDocument).toBe(customDocument);
    expect(action.replay.ownerDocument).toBe(customDocument);

    vi.stubGlobal('document', undefined);
    const error = captureThrown(() =>
      createGhostLinkAction(RUN, { baseUrl: PAGE_URL }),
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).constructor).toBe(Error);
    expect((error as Error).message).toBe(
      '复制幽灵链接需要在浏览器文档中创建',
    );
  });

  it('rejects a non-Document injected document with the shared TypeError', () => {
    const error = captureThrown(() =>
      createGhostLinkAction(RUN, {
        document: {} as unknown as Document,
        baseUrl: PAGE_URL,
      }),
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).constructor).toBe(TypeError);
    expect((error as TypeError).message).toBe('Expected a Document.');
  });

  it('非法 run 不抛异常，而是返回可 append 的失败状态', () => {
    const invalidRun = { ...RUN, seed: 1.5 } as unknown as GhostRun;

    expect(() =>
      createGhostLinkAction(invalidRun, {
        clipboard: null,
        document,
        baseUrl: PAGE_URL,
      }),
    ).not.toThrow();

    const action = mountRun(invalidRun, null);
    // The element is already appended by the helper: an existing settlement
    // view can append it without a try/catch and keep rendering.
    expect(action.element.isConnected).toBe(true);
    expect(action.element.contains(action.status)).toBe(true);
    expect(action.failure).toEqual({
      code: 'invalid-run',
      message: '无法编码幽灵链接：幽灵记录的 seed 必须是安全整数',
    });
    expect(action.link).toBe('');
    expect(action.button.hidden).toBe(true);
    // Degraded action: the replay link is hidden and has no href, so it is
    // neither a dead link nor a focus target.
    expect(action.replay.hidden).toBe(true);
    expect(action.replay.hasAttribute('href')).toBe(false);
    expect(() => action.replay.click()).not.toThrow();
    expect(action.linkInput.hidden).toBe(true);
    expect(action.linkInput.value).toBe('');
    expect(action.status.textContent).toBe(GHOST_LINK_INVALID_RUN_MESSAGE);
    // The failure notice is player-facing, so it must not stay screen-reader
    // only like the success and manual-copy announcements.
    expect(action.status.classList.contains('sr-only')).toBe(false);
    expect(action.status.getAttribute('role')).toBe('status');
    expectNoNetwork();
  });

  it('失败时隐藏的复制按钮点击也不会写入剪贴板或抛异常', () => {
    const writeText = vi.fn(() => Promise.resolve());
    const action = mountRun(
      {
        ...RUN,
        inputs: [
          { action: 'block', tick: 200 },
          { action: 'block', tick: 100 },
        ],
      },
      { writeText },
    );

    expect(action.failure).not.toBeNull();
    expect(() => action.button.click()).not.toThrow();
    expect(writeText).not.toHaveBeenCalled();
    expect(action.linkInput.hidden).toBe(true);
    expectNoNetwork();
  });

  it('too-long 编码失败返回可判别的失败态并显示超长文案', () => {
    // The worst legal run encodes below the ceiling, so force the codec's
    // encoded bytes past it; this keeps the capacity branch load-bearing.
    const encodeSpy = vi
      .spyOn(TextEncoder.prototype, 'encode')
      .mockReturnValue(oversizedEncodedBytes());
    try {
      const action = mount(null);

      expect(action.failure).toEqual({
        code: 'too-long',
        message: `无法编码幽灵链接：编码后超过 ${GHOST_LINK_MAX_CODE_LENGTH} 个字符`,
      });
      expect(action.link).toBe('');
      expect(action.button.hidden).toBe(true);
      expect(action.replay.hidden).toBe(true);
      expect(action.replay.hasAttribute('href')).toBe(false);
      expect(action.linkInput.hidden).toBe(true);
      expect(action.linkInput.value).toBe('');
      expect(action.status.textContent).toBe(GHOST_LINK_TOO_LONG_MESSAGE);
      expect(action.status.classList.contains('sr-only')).toBe(false);
      expectNoNetwork();
    } finally {
      encodeSpy.mockRestore();
    }
  });
});
