// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportCard } from '../../src/share/report-card';
import {
  encodeReportLink,
  reportHref,
} from '../../src/share/report-link';
import {
  REPORT_LINK_ACTION_ARIA_LABEL,
  REPORT_LINK_ACTION_COPIED_MESSAGE,
  REPORT_LINK_ACTION_FALLBACK_MESSAGE,
  createReportLinkAction,
  createReportLinkActionFactory,
  reportLinkUrl,
  type ReportLinkAction,
  type ReportLinkClipboard,
} from '../../src/games/report-link-action';

const CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'report-link-action.css'),
  'utf8',
);

const CARD: ReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 12,
  secondaryNumbers: [3, 140],
  timeLabel: '2026-12-03 21:25',
  accent: '#a3e635',
};

const CODE = encodeReportLink(CARD);
const HREF = reportHref(CARD.gameId, CODE);

/** A page URL carrying the kind of transient debug state a clicked game has. */
const PAGE_URL = 'https://arcade.test/playground/index.html?debug=1#/games/snake';
const PAGE_PATH = 'https://arcade.test/playground/index.html';
/** Full absolute report URL the action must copy. */
const EXPECTED_LINK = `${PAGE_PATH}${HREF}`;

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

/** Capture the error a call throws, failing the test when it does not throw. */
function captureThrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw');
}

function mount(clipboard: ReportLinkClipboard | null): ReportLinkAction {
  const action = createReportLinkAction(CARD, {
    clipboard,
    document,
    baseUrl: PAGE_URL,
  });
  document.body.append(action.element);
  return action;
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

function expectFallbackShown(action: ReportLinkAction): void {
  expect(action.fallbackInput.hidden).toBe(false);
  expect(action.fallbackInput.readOnly).toBe(true);
  expect(action.fallbackInput.value).toBe(EXPECTED_LINK);
  expect(action.fallbackInput.selectionStart).toBe(0);
  expect(action.fallbackInput.selectionEnd).toBe(EXPECTED_LINK.length);
  expect(document.activeElement).toBe(action.fallbackInput);
}

describe('reportLinkUrl', () => {
  it('基于当前页面路径生成完整 URL，并丢弃 query 与 hash', () => {
    window.history.replaceState(
      {},
      '',
      '/playground/index.html?debug=1#/games/snake',
    );

    const link = reportLinkUrl(CARD, { document });

    expect(link).toBe(
      `${window.location.origin}/playground/index.html${HREF}`,
    );
    expect(link).not.toContain('debug=1');
    expect(link.startsWith('http')).toBe(true);
    expect(new URL(link).hash).toBe(HREF);
  });
});

describe('createReportLinkAction', () => {
  it('按钮复用 .button、可键盘聚焦并用 aria-label 说明复制链接', () => {
    const action = mount({ writeText: vi.fn(() => Promise.resolve()) });

    expect(action.button.classList.contains('button')).toBe(true);
    expect(action.button.type).toBe('button');
    expect(action.button.tabIndex).toBe(0);
    expect(action.button.getAttribute('aria-label')).toBe(
      REPORT_LINK_ACTION_ARIA_LABEL,
    );
    expect(action.button.getAttribute('aria-label')).toContain('复制');
    expect(action.button.getAttribute('aria-label')).toContain('链接');
    expect(action.fallbackInput.hidden).toBe(true);
    expect(action.fallbackInput.readOnly).toBe(true);
    expect(action.status.getAttribute('role')).toBe('status');
    expect(action.status.getAttribute('aria-live')).toBe('polite');
  });

  it('honours an injected document and throws the shared missing-document Error', () => {
    const customDocument = document.implementation.createHTMLDocument('custom');
    const action = createReportLinkAction(CARD, {
      document: customDocument,
      clipboard: null,
      baseUrl: PAGE_URL,
    });

    expect(action.element.ownerDocument).toBe(customDocument);
    expect(action.button.ownerDocument).toBe(customDocument);
    expect(action.link).toBe(EXPECTED_LINK);

    vi.stubGlobal('document', undefined);
    for (const run of [
      () => createReportLinkAction(CARD, { baseUrl: PAGE_URL }),
      () => reportLinkUrl(CARD),
    ]) {
      const error = captureThrown(run);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).constructor).toBe(Error);
      expect((error as Error).message).toBe(
        '复制战报链接需要在浏览器文档中创建',
      );
    }
  });

  it('rejects a non-Document injected document with the shared TypeError', () => {
    const invalid = { document: {} as unknown as Document };
    for (const run of [
      () => createReportLinkAction(CARD, invalid),
      () => reportLinkUrl(CARD, invalid),
    ]) {
      const error = captureThrown(run);
      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).constructor).toBe(TypeError);
      expect((error as TypeError).message).toBe('Expected a Document.');
    }
  });

  it('CSS 给按钮 44px 触控目标并隐藏降级字段', () => {
    expect(CSS).toMatch(
      /\.report-link-action__button\s*\{[^}]*min-height:\s*44px/,
    );
    expect(CSS).toMatch(
      /\.report-link-action__button\s*\{[^}]*min-width:\s*44px/,
    );
    expect(CSS).toMatch(/\.report-link-action__fallback\[hidden\]/);
  });

  it('clipboard 成功时写入完整战报 URL 并通过 aria-live 播报', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const action = mount({ writeText });

    action.button.click();
    await flush();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(EXPECTED_LINK);
    expect(action.link).toBe(EXPECTED_LINK);
    expect(action.link.startsWith('https://arcade.test/playground/index.html#/report/snake/')).toBe(
      true,
    );
    expect(new URL(action.link).hash).toBe(HREF);
    expect(action.fallbackInput.hidden).toBe(true);
    expect(action.status.textContent).toBe(REPORT_LINK_ACTION_COPIED_MESSAGE);
    expectNoNetwork();
  });

  it('navigator.clipboard 缺失时展示可全选的只读 input 且不抛错', () => {
    const action = mount(null);

    expect(() => {
      action.button.click();
    }).not.toThrow();

    expectFallbackShown(action);
    expect(action.status.textContent).toBe(REPORT_LINK_ACTION_FALLBACK_MESSAGE);
    expect(action.button.nextElementSibling).toBe(action.fallbackInput);
    expectNoNetwork();
  });

  it('未注入 clipboard 时按 navigator.clipboard 探测并走降级', () => {
    expect(document.defaultView?.navigator.clipboard).toBeUndefined();
    const action = createReportLinkAction(CARD, { document, baseUrl: PAGE_URL });
    document.body.append(action.element);

    action.button.click();

    expectFallbackShown(action);
    expect(action.status.textContent).toBe(REPORT_LINK_ACTION_FALLBACK_MESSAGE);
    expectNoNetwork();
  });

  it('writeText reject 时降级为可全选 input，且不产生未处理拒绝', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    const action = mount({ writeText });

    action.button.click();
    await flush();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(EXPECTED_LINK);
    expectFallbackShown(action);
    expect(action.status.textContent).toBe(REPORT_LINK_ACTION_FALLBACK_MESSAGE);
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
    expect(action.fallbackInput.hidden).toBe(false);

    action.button.click();
    await flush();
    expect(action.fallbackInput.hidden).toBe(true);
    expect(action.status.textContent).toBe(REPORT_LINK_ACTION_COPIED_MESSAGE);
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
    expect(action.fallbackInput.hidden).toBe(true);
    expect(action.status.textContent).toBe(REPORT_LINK_ACTION_COPIED_MESSAGE);

    // The first click's slow write then rejects; it must not re-show the
    // fallback or overwrite the newer click's announcement.
    first.reject(new Error('stale'));
    await flush();

    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenNthCalledWith(1, EXPECTED_LINK);
    expect(writeText).toHaveBeenNthCalledWith(2, EXPECTED_LINK);
    expect(action.fallbackInput.hidden).toBe(true);
    expect(action.status.textContent).toBe(REPORT_LINK_ACTION_COPIED_MESSAGE);
    expectNoNetwork();
  });
});

describe('createReportLinkActionFactory', () => {
  it('把注入的 clipboard 与 document 绑定到每一次创建', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const factory = createReportLinkActionFactory({
      clipboard: { writeText },
      document,
      baseUrl: PAGE_URL,
    });

    const action = factory(CARD);
    expect(action.link).toBe(EXPECTED_LINK);

    action.button.click();
    await flush();

    expect(writeText).toHaveBeenCalledWith(EXPECTED_LINK);
    expectNoNetwork();
  });
});
