// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportCard } from '../share/report-card';
import { encodeReportLink } from '../share/report-link';
import { App } from './app';

// App imports the report page dynamically, so the lazy-import failure and
// pending-import race tests install a per-test `vi.doMock` and reset the module
// registry around it instead of changing the shared module graph.
const reportModuleGate = vi.hoisted(() => ({
  pending: null as Promise<void> | null,
}));

const TIME_LABEL = '2026-12-03 21:25';
const REPORT_CARD: ReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: TIME_LABEL,
  accent: '#a3e635',
};
const REPORT_HASH = `#/report/snake/${encodeReportLink(REPORT_CARD)}`;

/**
 * The shell reads `window.location.hash` on start, so each case pins the hash
 * before constructing the App and lets the first render settle.
 */
async function startAt(hash: string): Promise<{ root: HTMLElement }> {
  window.history.replaceState({}, '', hash);
  const root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  const app = new App(root);
  app.start();
  await vi.waitFor(() => {
    expect(root.querySelector('#view')).not.toBeNull();
  });
  return { root };
}

function routeTitle(root: HTMLElement): string | null {
  return root.querySelector<HTMLElement>('#view h1')?.textContent ?? null;
}

/** Let the lazily imported report page finish its first render. */
async function waitForReportTitle(
  root: HTMLElement,
  title: string,
): Promise<void> {
  await vi.waitFor(() => {
    expect(routeTitle(root)).toBe(title);
  });
}

interface FakeCanvas {
  readonly calls: string[];
  restore(): void;
}

/**
 * jsdom has no Canvas implementation. Record the 2D primitives so the real
 * shared renderer can paint the report card without throwing.
 *
 * Keep in sync with the fake canvas in src/app/report-page.test.ts.
 */
function installFakeCanvas(): FakeCanvas {
  const calls: string[] = [];
  const original = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    'getContext',
  );
  const context: Record<string, unknown> = {
    fillRect: () => calls.push('fillRect'),
    fillText: (...args: unknown[]) => calls.push(`fillText:${String(args[0])}`),
    beginPath: () => calls.push('beginPath'),
    arc: () => calls.push('arc'),
    stroke: () => calls.push('stroke'),
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    clearRect: () => calls.push('clearRect'),
    scale: () => calls.push('scale'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
  };

  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement, kind: string) {
      return kind === '2d'
        ? (context as unknown as CanvasRenderingContext2D)
        : null;
    },
  });

  return {
    calls,
    restore() {
      if (original === undefined) {
        return;
      }
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', original);
    },
  };
}

let canvas: FakeCanvas;

beforeEach(() => {
  document.body.replaceChildren();
  window.localStorage.clear();
  canvas = installFakeCanvas();
  // jsdom does not implement scrolling; the shell calls it on every route render.
  Object.defineProperty(window, 'scrollTo', { value: vi.fn(), configurable: true });
});

afterEach(() => {
  canvas.restore();
  document.body.replaceChildren();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('App online route', () => {
  it('renders a recoverable placeholder for the online entry', async () => {
    const { root } = await startAt('#/online/minesweeper');

    expect(root.dataset.route).toBe('online');
    expect(routeTitle(root)).toBe('联机房间入口尚未接入');
    expect(document.title).toBe('联机房间入口尚未接入 · Playground Arcade');

    const back = root.querySelector<HTMLAnchorElement>('#view .route-error-actions a');
    expect(back?.getAttribute('href')).toBe('#/');
    expect(back?.textContent).toBe('返回大厅');
    // The placeholder is not retryable: it is not a load failure.
    expect(root.querySelector('#view [data-action="retry"]')).toBeNull();
  });

  it('renders the same placeholder when the room query is present', async () => {
    const { root } = await startAt('#/online/minesweeper?room=room_1');

    expect(root.dataset.route).toBe('online');
    expect(routeTitle(root)).toBe('联机房间入口尚未接入');
    expect(root.querySelector('#view .route-error-hint')).not.toBeNull();
  });

  it('keeps other unknown routes on the not-found page', async () => {
    const { root } = await startAt('#/nope');

    expect(root.dataset.route).toBe('unknown');
    expect(routeTitle(root)).toBe('没有找到这个页面');
    expect(document.title).toBe('没有找到这个页面 · Playground Arcade');
  });
});

describe('App report route', () => {
  it('dispatches a valid report deep link without mounting a game', async () => {
    // jsdom implements Storage through a Proxy, so a spy on the instance never
    // sees `window.localStorage.getItem(...)`; spy on the shared prototype
    // instead or the read-only probe below is vacuously true.
    const readItem = vi.spyOn(Storage.prototype, 'getItem');
    const writeItem = vi.spyOn(Storage.prototype, 'setItem');

    const { root } = await startAt(REPORT_HASH);
    await waitForReportTitle(root, '贪食蛇');

    expect(root.dataset.route).toBe('report');
    expect(document.title).toBe('贪食蛇 战报 · Playground Arcade');
    // A report link must render the report page, not a game mount.
    expect(root.querySelector('#view .game-mount')).toBeNull();
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(root.querySelectorAll('#view canvas')).toHaveLength(1);

    expect(
      root
        .querySelector('[data-testid="report-play-again"]')
        ?.getAttribute('href'),
    ).toBe('#/games/snake');
    expect(
      root.querySelector('[data-testid="report-home"]')?.getAttribute('href'),
    ).toBe('#/');

    // The page reads only the URL: no high-score or last-played key is read
    // and nothing is written (the shell itself only reads settings.sound).
    const readKeys = readItem.mock.calls.map(([key]) => String(key));
    // The shell always reads its sound setting while mounting, which proves
    // this spy observes the App's real storage reads instead of a no-op.
    expect(readKeys).toContain('playground:v1:settings.sound');
    expect(readKeys.some((key) => /lastPlayed|score/i.test(key))).toBe(false);
    const writtenKeys = writeItem.mock.calls.map(([key]) => String(key));
    expect(writtenKeys.some((key) => /lastPlayed|score/i.test(key))).toBe(false);
  });

  it('proves the storage probe observes a real read', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');

    window.localStorage.getItem('playground:v1:snake.highscore');

    expect(getItem).toHaveBeenCalledWith('playground:v1:snake.highscore');
  });

  it('dispatches the bare #/report path to the report error state', async () => {
    const { root } = await startAt('#/report');
    await waitForReportTitle(root, '战报链接不可用');

    expect(root.dataset.route).toBe('report');
    expect(root.querySelector('#view canvas')).toBeNull();
  });

  it('leaves a lookalike path to the generic not-found page', async () => {
    const { root } = await startAt('#/reports/snake/abc');

    expect(root.dataset.route).toBe('unknown');
    expect(routeTitle(root)).toBe('没有找到这个页面');
  });

  it.each([
    [
      'without the leading slash',
      `#report/snake/${encodeReportLink(REPORT_CARD)}`,
      '贪食蛇',
    ],
    ['with a query-only bare path', '#/report?from=share', '战报链接不可用'],
    [
      'with a trailing slash before the query',
      '#/report/?from=share',
      '战报链接不可用',
    ],
    [
      'with a duplicated leading slash',
      `#//report/snake/${encodeReportLink(REPORT_CARD)}`,
      '贪食蛇',
    ],
    [
      'with a trailing slash after the code',
      `#/report/snake/${encodeReportLink(REPORT_CARD)}/`,
      '贪食蛇',
    ],
    ['for a reporting lookalike', '#/reporting', '没有找到这个页面'],
  ])('dispatches a report hash %s', async (_name, hash, title) => {
    const { root } = await startAt(hash);
    await waitForReportTitle(root, title);

    expect(root.dataset.route).toBe(
      title === '没有找到这个页面' ? 'unknown' : 'report',
    );
  });

  it('renders a recoverable Chinese error when the report card cannot paint', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => null,
    });

    const { root } = await startAt(REPORT_HASH);
    await waitForReportTitle(root, '战报页面加载失败');

    expect(root.dataset.route).toBe('report');
    expect(root.querySelector('#view .route-error')).not.toBeNull();
    expect(root.querySelector('#view .game-mount')).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to render the report page',
      expect.any(Error),
    );

    // Restore a working canvas and retry: the retry action re-renders and
    // recovers instead of leaving the error page stuck.
    canvas.restore();
    canvas = installFakeCanvas();
    root
      .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
      ?.click();
    await waitForReportTitle(root, '贪食蛇');
    expect(root.dataset.route).toBe('report');
  });

  it('shows a retryable error when the lazy report chunk fails to load', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.resetModules();
    vi.doMock('./report-page', () => {
      throw new Error('report page chunk failed to load');
    });

    try {
      const { root } = await startAt(REPORT_HASH);
      await waitForReportTitle(root, '战报页面加载失败');

      expect(root.dataset.route).toBe('report');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the report page',
        expect.any(Error),
      );
    } finally {
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('does not let a late report import overwrite a newer route', async () => {
    let release!: () => void;
    let finishImport!: () => void;
    const importFinished = new Promise<void>((resolve) => {
      finishImport = resolve;
    });
    reportModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./report-page', async (importOriginal) => {
      await reportModuleGate.pending;
      const module = await importOriginal();
      finishImport();
      return module;
    });

    try {
      const { root } = await startAt(REPORT_HASH);

      window.history.replaceState({}, '', '#/');
      window.dispatchEvent(new Event('hashchange'));
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      // Wait for the mocked import to resolve, then cross one macrotask so the
      // abandoned render's `await import` continuation has checked the token.
      await importFinished;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.dataset.route).toBe('home');
      expect(routeTitle(root)).toContain('一块画布');
      expect(root.querySelector('#view .route-error')).toBeNull();
    } finally {
      reportModuleGate.pending = null;
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('routes malformed #/report/ paths to the Chinese report error state', async () => {
    const { root } = await startAt('#/report/');
    await waitForReportTitle(root, '战报链接不可用');

    expect(root.dataset.route).toBe('report');
    expect(document.title).toBe('战报链接不可用 · Playground Arcade');
    expect(root.querySelectorAll('#view h1')).toHaveLength(1);
    expect(root.querySelector('#view canvas')).toBeNull();
    expect(root.querySelector('#view .game-mount')).toBeNull();
    expect(root.querySelector('#view .route-error')).toBeNull();
    expect(canvas.calls).toEqual([]);
  });

  it('keeps a decoded-but-mismatched game off the page', async () => {
    const tetris = encodeReportLink({ ...REPORT_CARD, gameId: 'tetris' });
    const { root } = await startAt(`#/report/snake/${tetris}`);
    await waitForReportTitle(root, '战报链接不可用');

    expect(root.dataset.route).toBe('report');
    expect(root.querySelector('#view canvas')).toBeNull();
    expect(root.querySelector('#view')?.textContent).toContain(
      '战报链接与页面中的游戏不一致',
    );
  });
});
