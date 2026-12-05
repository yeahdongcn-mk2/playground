// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportCard } from '../share/report-card';
import { encodeReportLink } from '../share/report-link';
import { App, type AppOptions } from './app';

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

const apps: App[] = [];

/**
 * The shell reads `window.location.hash` on start, so each case pins the hash
 * before constructing the App and lets the first render settle.
 */
async function startAt(
  hash: string,
  options: AppOptions = {},
): Promise<{ root: HTMLElement; app: App }> {
  window.history.replaceState({}, '', hash);
  const root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  const app = new App(root, options);
  apps.push(app);
  app.start();
  await vi.waitFor(() => {
    expect(root.querySelector('#view')).not.toBeNull();
  });
  return { root, app };
}

/** Drive one hash change exactly the way the browser shell observes it. */
function navigate(hash: string): void {
  window.history.replaceState({}, '', hash);
  window.dispatchEvent(new Event('hashchange'));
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
  for (const app of apps.splice(0)) {
    app.stop();
  }
  canvas.restore();
  document.body.replaceChildren();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('App online route', () => {
  it('mounts the real online room lazily and destroys it on leave', async () => {
    const { root } = await startAt('#/online/minesweeper');

    await vi.waitFor(
      () => {
        expect(root.querySelector('#view [data-testid="online-room"]')).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    expect(root.dataset.route).toBe('online');
    expect(document.title).toBe('联机扫雷 · Playground Arcade');
    expect(root.querySelector('#view [data-testid="landing"]')).not.toBeNull();
    expect(root.querySelector('#view [data-testid="create-form"]')).not.toBeNull();

    navigate('#/');
    await vi.waitFor(() => {
      expect(root.querySelector('#view [data-testid="online-room"]')).toBeNull();
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });

    // Re-entering mounts one fresh room, never a leftover second copy.
    navigate('#/online/minesweeper?room=room_1');
    await vi.waitFor(
      () => {
        expect(root.querySelectorAll('#view [data-testid="online-room"]')).toHaveLength(1);
      },
      { timeout: 10_000 },
    );

    const roomInput = root.querySelector<HTMLInputElement>('#view [data-testid="join-room-id"]');
    expect(roomInput?.value).toBe('room_1');
    const share = root.querySelector<HTMLAnchorElement>('#view [data-testid="share-link"]');
    expect(share?.getAttribute('href')).toBe('#/online/minesweeper?room=room_1');
  });

  it('destroys a mounted online room on beforeunload', async () => {
    const { root } = await startAt('#/online/minesweeper');
    await vi.waitFor(
      () => {
        expect(root.querySelector('#view [data-testid="online-room"]')).not.toBeNull();
      },
      { timeout: 10_000 },
    );

    window.dispatchEvent(new Event('beforeunload'));

    expect(root.querySelector('#view [data-testid="online-room"]')).toBeNull();
  });

  it('detaches its shell listeners on stop', async () => {
    const { root, app } = await startAt('#/');
    expect(root.dataset.route).toBe('home');

    app.stop();
    navigate('#/online/minesweeper');
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    // A hash change after stop must neither re-render nor start a room load:
    // the hub stays mounted and no room/loading state appears.
    expect(root.dataset.route).toBe('home');
    expect(root.querySelector('#view #hero-title')).not.toBeNull();
    expect(root.querySelector('#view [data-testid="online-room"]')).toBeNull();
    expect(root.querySelector('#view .route-loading')).toBeNull();
  });

  it('keeps other unknown routes on the not-found page', async () => {
    const { root } = await startAt('#/nope');

    expect(root.dataset.route).toBe('unknown');
    expect(routeTitle(root)).toBe('没有找到这个页面');
    expect(document.title).toBe('没有找到这个页面 · Playground Arcade');
  });
});

describe('App records route', () => {
  it('dispatches #/records to the placeholder until the page is wired', async () => {
    const { root } = await startAt('#/records');

    // The records page is a follow-up subtask. Pin the temporary shell
    // dispatch so adding the Route member is not an untested behavior change:
    // without the app.ts branch the shell would run the game branch or the
    // route would fall back to `unknown`.
    expect(root.dataset.route).toBe('records');
    expect(routeTitle(root)).toBe('没有找到这个页面');
    expect(document.title).toBe('没有找到这个页面 · Playground Arcade');
    expect(root.querySelector('#view .game-mount')).toBeNull();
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

  it('shows a Chinese status placeholder while the report chunk loads', async () => {
    let release!: () => void;
    reportModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./report-page', async (importOriginal) => {
      await reportModuleGate.pending;
      return importOriginal();
    });

    try {
      const { root } = await startAt(REPORT_HASH);
      const loading = root.querySelector<HTMLElement>('#view .route-loading');

      expect(loading).not.toBeNull();
      expect(loading?.getAttribute('role')).toBe('status');
      expect(loading?.textContent).toContain('正在加载战报');
      expect(root.dataset.route).toBe('report');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('#view canvas')).toBeNull();

      release();
      await waitForReportTitle(root, '贪食蛇');
      expect(root.querySelector('#view .route-loading')).toBeNull();
      expect(root.querySelector('#view')?.hasAttribute('aria-busy')).toBe(false);
    } finally {
      reportModuleGate.pending = null;
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('clears the previous game DOM and handle before the report chunk arrives', async () => {
    const { root } = await startAt('#/games/minesweeper');
    const debugWindow = window as unknown as {
      __playground?: { gameId?: string };
    };
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="minesweeper-game"]')).not.toBeNull();
      expect(debugWindow.__playground?.gameId).toBe('minesweeper');
    });
    expect(root.dataset.route).toBe('game');

    let release!: () => void;
    reportModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./report-page', async (importOriginal) => {
      await reportModuleGate.pending;
      return importOriginal();
    });

    try {
      window.history.replaceState({}, '', REPORT_HASH);
      window.dispatchEvent(new Event('hashchange'));

      await vi.waitFor(() => {
        expect(root.querySelector('#view .route-loading')).not.toBeNull();
      });
      // Switching from a mounted game must clear the old game DOM while the
      // lazy report chunk is still pending.
      expect(
        root.querySelectorAll('[data-testid="minesweeper-game"]'),
      ).toHaveLength(0);
      // destroyCurrentGame() must also tear down the mounted game, not only
      // clear the view: destroying the handle removes the debug seam.
      expect(debugWindow.__playground).toBeUndefined();
      expect(routeTitle(root)).toBeNull();
      expect(root.dataset.route).toBe('report');
      expect(root.querySelector('#view')?.getAttribute('aria-busy')).toBe('true');

      release();
      await waitForReportTitle(root, '贪食蛇');
      expect(root.querySelector('[data-testid="minesweeper-game"]')).toBeNull();
      expect(root.dataset.route).toBe('report');
    } finally {
      reportModuleGate.pending = null;
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('shows the text summary instead of a network error when the canvas cannot paint', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => null,
    });

    const { root } = await startAt(REPORT_HASH);
    await waitForReportTitle(root, '贪食蛇');
    await vi.waitFor(() => {
      expect(
        root.querySelector('#view [data-testid="report-text-summary"]'),
      ).not.toBeNull();
    });

    const summary = root.querySelector('#view [data-testid="report-text-summary"]');
    expect(summary?.textContent).toContain('主数字 120');
    expect(summary?.textContent).toContain('附加数字 4、132');
    expect(summary?.textContent).toContain('时间 2026-12-03 21:25');
    expect(root.dataset.route).toBe('report');
    expect(root.querySelector('#view .route-error')).toBeNull();
    expect(root.querySelector('#view')?.textContent).not.toContain(
      '请检查网络后重试',
    );
    expect(consoleWarn).toHaveBeenCalled();
  });

  it('reloads the page on chunk failure and recovers once the chunk is available', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./report-page', () => {
      throw new Error('report page chunk failed to load');
    });

    try {
      const { root } = await startAt(REPORT_HASH, {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForReportTitle(root, '战报页面加载失败');

      expect(root.dataset.route).toBe('report');
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
      expect(root.querySelector('#view .game-mount')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load the report page',
        expect.any(Error),
      );

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A failed dynamic import stays cached, so retrying in place cannot
      // recover: the action must reload the document instead.
      expect(reloads).toBe(1);
      expect(routeTitle(root)).toBe('战报页面加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./report-page');
      vi.resetModules();
    }

    // Simulate the reloaded document: the same deep link now loads the chunk.
    const recovered = await startAt(REPORT_HASH);
    await waitForReportTitle(recovered.root, '贪食蛇');
    expect(recovered.root.dataset.route).toBe('report');
    expect(recovered.root.querySelector('#view canvas')).not.toBeNull();
  });

  it('keeps an in-place retry for a render failure instead of reloading', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let reloads = 0;
    vi.resetModules();
    vi.doMock('./report-page', () => ({
      renderReportPage: () => {
        attempts += 1;
        throw new Error('report render failed');
      },
    }));

    try {
      const { root } = await startAt(REPORT_HASH, {
        reload: () => {
          reloads += 1;
        },
      });
      await waitForReportTitle(root, '战报页面加载失败');

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to render the report page',
        expect.any(Error),
      );
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();

      root
        .querySelector<HTMLButtonElement>('#view [data-action="retry"]')
        ?.click();
      // A render bug is not a cached chunk failure: retry must re-render in
      // place, so a deterministic exception cannot turn into a reload loop.
      await vi.waitFor(() => {
        expect(attempts).toBe(2);
      });
      expect(reloads).toBe(0);
      expect(routeTitle(root)).toBe('战报页面加载失败');
      root.remove();
    } finally {
      vi.doUnmock('./report-page');
      vi.resetModules();
    }
  });

  it('does not let a late report import overwrite a newer route', async () => {
    let release!: () => void;
    reportModuleGate.pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.resetModules();
    vi.doMock('./report-page', async (importOriginal) => {
      await reportModuleGate.pending;
      return importOriginal();
    });

    try {
      const { root } = await startAt(REPORT_HASH);

      window.history.replaceState({}, '', '#/');
      window.dispatchEvent(new Event('hashchange'));
      await vi.waitFor(() => {
        expect(root.dataset.route).toBe('home');
      });

      release();
      // Flush the late import resolution and the aborted first render.
      await new Promise((resolve) => setTimeout(resolve, 25));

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
