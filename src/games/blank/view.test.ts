// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioService } from '../../core/audio';
import type { Canvas2DConfig, Canvas2DImage } from '../../engine/canvas2d';
import type { GameHandle, GameServices } from '../../core/game';
import { mountBlankGame } from './view';

/**
 * The view test runs the real blank scene against a fake Canvas 2D runtime
 * (jsdom has no renderer), so the dynamic import seam, the callback wiring,
 * the ready handshake, the DOM contract and the teardown are all exercised
 * together without a browser.
 */

type Mock = ReturnType<typeof vi.fn>;

interface FakeRuntime {
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  readonly ready: Promise<void>;
  readonly loadImage: Mock;
  readonly clear: Mock;
  readonly drawText: Mock;
  readonly drawRect: Mock;
  readonly drawCircle: Mock;
  readonly drawLine: Mock;
  readonly drawImage: Mock;
  readonly destroy: Mock;
  readonly pause: Mock;
  readonly resume: Mock;
}

const runtimeState = vi.hoisted(() => ({
  config: null as Canvas2DConfig | null,
  runtime: null as FakeRuntime | null,
  imageOk: true,
}));

vi.mock('../../engine/canvas2d', () => ({
  createCanvas2D: (config: Canvas2DConfig): FakeRuntime => {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-testid', 'game-canvas');
    config.parent.appendChild(canvas);
    const runtime: FakeRuntime = {
      canvas,
      width: 480,
      height: 320,
      ready: Promise.resolve(),
      loadImage: vi.fn(
        async (): Promise<Canvas2DImage> => ({
          ok: runtimeState.imageOk,
          width: runtimeState.imageOk ? 128 : 0,
          height: runtimeState.imageOk ? 128 : 0,
          element: runtimeState.imageOk
            ? ({} as NonNullable<Canvas2DImage['element']>)
            : null,
        }),
      ),
      clear: vi.fn(),
      drawText: vi.fn(),
      drawRect: vi.fn(),
      drawCircle: vi.fn(),
      drawLine: vi.fn(),
      drawImage: vi.fn(),
      destroy: vi.fn(() => {
        canvas.remove();
      }),
      pause: vi.fn(),
      resume: vi.fn(),
    };
    runtimeState.config = config;
    runtimeState.runtime = runtime;
    // The real runtime sizes and reports once synchronously in its constructor.
    config.onResize?.({ width: runtime.width, height: runtime.height });
    return runtime;
  },
}));

/**
 * Runtime calls through the shared page-template helpers. Wrapping the real
 * helpers records each mount's wiring without changing the rendered markup.
 */
const sharedTemplateCalls = vi.hoisted(() => ({
  shell: [] as unknown[],
  heading: [] as unknown[],
  panel: [] as unknown[],
  overlay: [] as unknown[],
  announcer: 0,
}));

vi.mock('../game-view-templates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../game-view-templates')>();
  return {
    ...actual,
    announcerHtml: () => {
      sharedTemplateCalls.announcer += 1;
      return actual.announcerHtml();
    },
    gameHeadingHtml: (options: Parameters<typeof actual.gameHeadingHtml>[0]) => {
      sharedTemplateCalls.heading.push(options);
      return actual.gameHeadingHtml(options);
    },
    gameOverlayHtml: (options: Parameters<typeof actual.gameOverlayHtml>[0]) => {
      sharedTemplateCalls.overlay.push(options);
      return actual.gameOverlayHtml(options);
    },
    gamePageShellHtml: (
      options: Parameters<typeof actual.gamePageShellHtml>[0],
    ) => {
      sharedTemplateCalls.shell.push(options);
      return actual.gamePageShellHtml(options);
    },
    panelCardHtml: (options: Parameters<typeof actual.panelCardHtml>[0]) => {
      sharedTemplateCalls.panel.push(options);
      return actual.panelCardHtml(options);
    },
  };
});

interface StartedMount {
  readonly root: HTMLElement;
  readonly controller: AbortController;
  readonly audio: { play: Mock; unlock: Mock };
  readonly promise: Promise<GameHandle>;
}

interface Mounted extends StartedMount {
  readonly handle: GameHandle;
  readonly config: Canvas2DConfig;
}

const activeHandles: GameHandle[] = [];

function startMount(
  options: { imageOk?: boolean; reduceMotion?: boolean } = {},
): StartedMount {
  runtimeState.config = null;
  runtimeState.runtime = null;
  runtimeState.imageOk = options.imageOk ?? true;

  const root = document.createElement('div');
  document.body.appendChild(root);
  const audio = { play: vi.fn(), unlock: vi.fn() };
  const controller = new AbortController();
  const services = {
    storage: {} as unknown as GameServices['storage'],
    audio: audio as unknown as AudioService,
    reduceMotion: options.reduceMotion ?? false,
  };
  return {
    root,
    controller,
    audio,
    promise: mountBlankGame(root, services, controller.signal),
  };
}

async function waitForConfig(): Promise<Canvas2DConfig> {
  await vi.waitFor(() => {
    expect(runtimeState.config).not.toBeNull();
  });
  // Let the fake loadImage promise hand the orb asset to the scene.
  await Promise.resolve();
  await Promise.resolve();
  return runtimeState.config as Canvas2DConfig;
}

/** Simulate the runtime's first painted frame and resolve the mount. */
async function mountReady(
  options: { imageOk?: boolean; reduceMotion?: boolean } = {},
): Promise<Mounted> {
  const started = startMount(options);
  const config = await waitForConfig();
  config.onUpdate?.(16, 16);
  config.onReady?.();
  const handle = await started.promise;
  activeHandles.push(handle);
  return { ...started, handle, config };
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

function listenerCount(
  add: { mock: { calls: unknown[][] } },
  remove: { mock: { calls: unknown[][] } },
  type: string,
): number {
  return (
    add.mock.calls.filter((call) => call[0] === type).length -
    remove.mock.calls.filter((call) => call[0] === type).length
  );
}

afterEach(() => {
  for (const handle of activeHandles) {
    handle.destroy();
  }
  activeHandles.length = 0;
  sharedTemplateCalls.shell.length = 0;
  sharedTemplateCalls.heading.length = 0;
  sharedTemplateCalls.panel.length = 0;
  sharedTemplateCalls.overlay.length = 0;
  sharedTemplateCalls.announcer = 0;
  vi.restoreAllMocks();
  document.body.replaceChildren();
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => false,
  });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
});

describe('mount and DOM contract', () => {
  it('mounts the blank shell and exposes the ready state', async () => {
    const mounted = await mountReady();

    expect(mounted.root.querySelector('[data-testid="blank-game"]')).not.toBeNull();
    expect(mounted.root.querySelector('canvas')).not.toBeNull();
    expect(mounted.root.querySelector('[data-testid="blank-loading"]')?.hasAttribute('hidden')).toBe(
      true,
    );
    const stage = mounted.root.querySelector('[data-testid="blank-stage"]');
    expect(stage?.getAttribute('data-state')).toBe('ready');

    const status = mounted.root.querySelector('[data-testid="game-status"]');
    expect(status?.textContent).toBe('资源就绪 · 画布可交互');

    const readout = mounted.root.querySelector('[data-testid="readout"]') as HTMLElement;
    expect(readout.dataset.x).toBe('240');
    expect(readout.dataset.y).toBe('160');
    expect(readout.dataset.trail).toBe('0');
    expect(readout.textContent).toBe('x 240 · y 160');

    expect(mounted.root.querySelector('[data-testid="input-mode"]')?.textContent).toBe('待机');
    expect(mounted.root.querySelector('[data-testid="viewport"]')?.textContent).toBe('480 × 320');
    expect(mounted.audio.play).not.toHaveBeenCalled();
  });

  it('wires movement, HUD state, input mode and first-input audio', async () => {
    const mounted = await mountReady();
    const readout = mounted.root.querySelector('[data-testid="readout"]') as HTMLElement;
    const inputMode = mounted.root.querySelector('[data-testid="input-mode"]');

    mounted.config.onKeyDown?.(
      new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight' }),
    );
    mounted.config.onUpdate?.(116, 100);
    mounted.config.onUpdate?.(232, 100);

    expect(inputMode?.textContent).toBe('键盘');
    expect(Number(readout.dataset.x)).toBeGreaterThan(240);
    expect(mounted.audio.unlock).toHaveBeenCalledTimes(1);
    expect(mounted.audio.play).toHaveBeenCalledWith('start');

    mounted.config.onKeyUp?.(
      new KeyboardEvent('keyup', { code: 'ArrowRight', key: 'ArrowRight' }),
    );
    mounted.config.onPointerDown?.({ x: 100, y: 80 }, new PointerEvent('pointerdown'));
    mounted.config.onUpdate?.(332, 100);
    expect(inputMode?.textContent).toBe('指针 / 触屏');
    expect(mounted.audio.unlock).toHaveBeenCalledTimes(1);
    // The first input unlocks and plays the start cue exactly once.
    expect(mounted.audio.play).toHaveBeenCalledTimes(1);
  });

  it('renders the programmatic fallback when the orb SVG fails', async () => {
    const mounted = await mountReady({ imageOk: false });
    mounted.config.onUpdate?.(116, 100);

    expect(runtimeState.runtime?.drawImage).not.toHaveBeenCalled();
    // The backdrop and glow circles also use drawCircle, so pin the fallback
    // orb itself: a ~38px-radius circle (half of ORB_SIZE) at the centred orb.
    const fallback = (runtimeState.runtime?.drawCircle.mock.calls ?? []).find((call) => {
      const point = call[0] as { x?: number; y?: number; radius?: number } | undefined;
      const radius = point?.radius ?? 0;
      return point?.x === 240 && point?.y === 160 && radius > 37 && radius < 39.5;
    });
    expect(fallback).toBeDefined();
  });
});

describe('reset', () => {
  it('centres the orb and announces the reset', async () => {
    const mounted = await mountReady();
    const readout = mounted.root.querySelector('[data-testid="readout"]') as HTMLElement;
    const status = mounted.root.querySelector('[data-testid="game-status"]');
    const announcer = mounted.root.querySelector('[data-testid="announcer"]');
    const button = mounted.root.querySelector('[data-action="reset"]') as HTMLButtonElement;

    mounted.config.onPointerDown?.({ x: 350, y: 250 }, new PointerEvent('pointerdown'));
    mounted.config.onUpdate?.(116, 100);
    mounted.config.onUpdate?.(232, 100);
    expect(Number(readout.dataset.x)).toBe(350);

    button.click();

    expect(status?.textContent).toBe('位置已重置');
    expect(announcer?.textContent).toBe('光标已回到画布中心');
    expect(readout.textContent).toBe('x 240 · y 160');
    expect(readout.dataset.trail).toBe('0');
    expect(mounted.audio.play).toHaveBeenCalledWith('reset');
    expect(document.activeElement).toBe(button);
  });
});

describe('visibility', () => {
  it('switches the status copy while the document is hidden', async () => {
    const mounted = await mountReady();
    const status = mounted.root.querySelector('[data-testid="game-status"]');

    setHidden(true);
    expect(status?.textContent).toBe('已暂停 · 页面不可见');
    setHidden(false);
    expect(status?.textContent).toBe('运行中 · 画布可交互');
  });
});

describe('ready failures and abort', () => {
  it('rejects when the runtime does not become ready within 12s', async () => {
    const originalSetTimeout = window.setTimeout.bind(window);
    let readyTimeout: (() => void) | null = null;
    vi.spyOn(window, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (delay === 12_000 && typeof handler === 'function') {
        readyTimeout = handler as () => void;
        return 1;
      }
      return originalSetTimeout(handler, delay, ...args);
    }) as typeof window.setTimeout);

    const started = startMount();
    await waitForConfig();
    const fireReadyTimeout = readyTimeout as (() => void) | null;
    expect(fireReadyTimeout).not.toBeNull();
    fireReadyTimeout?.();

    await expect(started.promise).rejects.toThrow('did not become ready in time');
    expect(runtimeState.runtime?.destroy).toHaveBeenCalledTimes(1);
    expect(started.root.querySelector('canvas')).toBeNull();
  });

  it('rejects a mount aborted while waiting for the runtime', async () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const blurBaseline = listenerCount(windowAdd, windowRemove, 'blur');

    const started = startMount();
    await waitForConfig();
    started.controller.abort();

    await expect(started.promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(runtimeState.runtime?.destroy).toHaveBeenCalledTimes(1);
    expect(listenerCount(windowAdd, windowRemove, 'blur')).toBe(blurBaseline);
  });

  it('rejects before touching the DOM when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const root = document.createElement('div');
    document.body.appendChild(root);

    await expect(
      mountBlankGame(
        root,
        {
          storage: {} as unknown as GameServices['storage'],
          audio: { play: vi.fn(), unlock: vi.fn() } as unknown as AudioService,
          reduceMotion: false,
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(root.innerHTML).toBe('');
  });
});

describe('teardown', () => {
  it('removes the blur / visibility listeners and the canvas', async () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const documentAdd = vi.spyOn(document, 'addEventListener');
    const documentRemove = vi.spyOn(document, 'removeEventListener');
    const blurBaseline = listenerCount(windowAdd, windowRemove, 'blur');
    const visibilityBaseline = listenerCount(documentAdd, documentRemove, 'visibilitychange');

    const mounted = await mountReady();
    const status = mounted.root.querySelector('[data-testid="game-status"]');
    const button = mounted.root.querySelector('[data-action="reset"]') as HTMLButtonElement;

    expect(listenerCount(windowAdd, windowRemove, 'blur') - blurBaseline).toBe(1);
    expect(
      listenerCount(documentAdd, documentRemove, 'visibilitychange') - visibilityBaseline,
    ).toBe(1);

    mounted.handle.destroy();

    expect(listenerCount(windowAdd, windowRemove, 'blur')).toBe(blurBaseline);
    expect(listenerCount(documentAdd, documentRemove, 'visibilitychange')).toBe(
      visibilityBaseline,
    );
    expect(runtimeState.runtime?.destroy).toHaveBeenCalledTimes(1);
    expect(mounted.root.querySelector('canvas')).toBeNull();

    // The reset handler is removed with the mount signal.
    status!.textContent = 'untouched';
    button.click();
    expect(status?.textContent).toBe('untouched');
  });
});

describe('blank shared page template wiring', () => {
  const viewSource = readFileSync(
    join(process.cwd(), 'src', 'games', 'blank', 'view.ts'),
    'utf8',
  );

  it('composes the page shell, heading, cards and announcer through the shared helpers', async () => {
    await mountReady();

    expect(sharedTemplateCalls.shell).toHaveLength(1);
    expect(sharedTemplateCalls.shell[0]).toEqual(
      expect.objectContaining({
        className: 'blank-game',
        testId: 'blank-game',
        headingHtml: expect.stringContaining('空白画布'),
        contentHtml: expect.stringContaining('data-testid="blank-stage"'),
      }),
    );
    expect(
      (sharedTemplateCalls.shell[0] as { status?: string }).status,
    ).toBeUndefined();
    expect(sharedTemplateCalls.heading).toEqual([
      {
        prefix: 'blank',
        eyebrow: '2D · 框架演示',
        title: '空白画布',
        englishTitle: 'Blank Canvas',
        trailingHtml:
          '<p class="route-pill" aria-label="当前路由">#/games/blank</p>',
      },
    ]);
    expect(sharedTemplateCalls.panel).toEqual([
      expect.objectContaining({
        kicker: 'CONTROLS',
        title: '操作',
        titleId: 'blank-controls-title',
        titleLabelsCard: false,
      }),
      expect.objectContaining({ kicker: 'IN THIS DEMO', title: '本次演示' }),
    ]);
    // The loading overlay is a spinner status panel, not the shared
    // settlement overlay skeleton, so it intentionally stays custom.
    expect(sharedTemplateCalls.overlay).toEqual([]);
    expect(sharedTemplateCalls.announcer).toBe(1);
  });

  it('keeps the rendered shell, heading, cards, custom loading overlay and announcer DOM contract', async () => {
    const mounted = await mountReady();
    const { root } = mounted;

    const shell = root.querySelector<HTMLElement>('[data-testid="blank-game"]');
    expect(shell?.tagName).toBe('SECTION');
    expect(shell?.className).toBe('blank-game');
    expect(shell?.hasAttribute('data-status')).toBe(false);
    expect(
      [...(shell?.children ?? [])].map((child) => child.className),
    ).toEqual(['game-heading', 'blank-layout']);

    const heading = root.querySelector<HTMLElement>('.game-heading');
    expect(
      [...(heading?.children ?? [])].map((child) => child.className),
    ).toEqual(['back-link', 'game-heading-copy', 'route-pill']);
    expect(
      heading?.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe('空白画布 Blank Canvas');
    expect(
      heading
        ?.querySelector('.eyebrow')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
    ).toBe('2D · 框架演示');
    const route = heading?.querySelector<HTMLElement>('.route-pill');
    expect(route?.getAttribute('aria-label')).toBe('当前路由');
    expect(route?.textContent).toBe('#/games/blank');

    const aside = root.querySelector<HTMLElement>('aside.blank-panel');
    expect(aside?.getAttribute('aria-labelledby')).toBe(
      'blank-controls-title',
    );
    const cards = [...(aside?.children ?? [])].filter((child) =>
      child.classList.contains('panel-card'),
    );
    expect(cards).toHaveLength(2);
    expect(cards[0]?.className).toBe('panel-card');
    expect(cards[0]?.hasAttribute('aria-labelledby')).toBe(false);
    expect(cards[0]?.querySelector('h2')?.id).toBe(
      'blank-controls-title',
    );
    expect(
      [...(cards[0]?.children ?? [])].map((child) => child.tagName),
    ).toEqual(['P', 'H2', 'DL']);
    expect(
      [...(cards[1]?.children ?? [])].map((child) => child.tagName),
    ).toEqual(['P', 'H2', 'UL', 'DIV']);

    const loading = root.querySelector<HTMLElement>(
      '[data-testid="blank-loading"]',
    );
    expect(loading?.className).toBe('blank-overlay');
    expect(loading?.getAttribute('role')).toBe('status');
    expect(
      loading?.querySelector('.spinner')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(loading?.textContent?.trim()).toBe('正在准备画布…');

    const announcer = root.querySelector<HTMLElement>(
      '[data-testid="announcer"]',
    );
    expect(announcer?.tagName).toBe('P');
    expect(announcer?.className).toBe('sr-only');
    expect(announcer?.getAttribute('aria-live')).toBe('polite');
    expect(announcer?.parentElement).toBe(aside);
    expect(announcer?.previousElementSibling?.getAttribute('data-testid')).toBe(
      'game-status',
    );
    expect(announcer?.nextElementSibling?.className).toBe('panel-footnote');
  });

  it('drops the local duplicate markup already owned by the shared module', () => {
    for (const name of [
      'announcerHtml',
      'gameHeadingHtml',
      'gamePageShellHtml',
      'panelCardHtml',
    ]) {
      expect(viewSource).toMatch(
        new RegExp(
          `import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./game-view-templates';`,
        ),
      );
    }
    expect(viewSource).not.toContain('gameOverlayHtml');
    for (const removed of [
      'const VIEW_HTML',
      '<section class="blank-game"',
      '<div class="game-heading">',
      '<div class="game-heading-copy">',
      '<div class="panel-card">',
      '<p class="panel-kicker">',
      '<p class="sr-only" data-testid="announcer"',
    ]) {
      expect(viewSource).not.toContain(removed);
    }
  });

  it('keeps the settlement and report modules out of the blank static closure', () => {
    const root = process.cwd();
    const runtimeImport =
      /\b(?:import|export)\s+(?!type\b)(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
    const stripComments = (source: string): string =>
      source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const entry = join(root, 'src', 'games', 'blank', 'view.ts');
    const pending = [entry];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const file = pending.pop();
      if (file === undefined || visited.has(file)) {
        continue;
      }
      visited.add(file);
      const source = stripComments(readFileSync(file, 'utf8'));
      for (const match of source.matchAll(runtimeImport)) {
        const specifier = match[1];
        if (specifier === undefined || !specifier.startsWith('.')) {
          continue;
        }
        const resolved = join(dirname(file), `${specifier}.ts`);
        if (existsSync(resolved)) {
          pending.push(resolved);
        }
      }
    }
    const reached = [...visited]
      .map((file) => relative(root, file).split(sep).join('/'))
      .sort();
    expect(reached).toEqual(
      expect.arrayContaining([
        'src/games/blank/view.ts',
        'src/games/game-view-templates.ts',
        'src/games/view-runtime.ts',
      ]),
    );
    expect(reached).not.toContain('src/games/game-view-shared.ts');
    for (const forbidden of [
      'src/games/achievement-settlement.ts',
      'src/games/challenge-settlement.ts',
      'src/games/report-record.ts',
      'src/games/report-save-action.ts',
      'src/games/report-summary.ts',
      'src/share/achievements.ts',
      'src/share/best-scores.ts',
      'src/share/report-card.ts',
      'src/share/run-save.ts',
    ]) {
      expect(reached, forbidden).not.toContain(forbidden);
    }
  });
});
