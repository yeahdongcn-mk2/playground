// @vitest-environment jsdom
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
