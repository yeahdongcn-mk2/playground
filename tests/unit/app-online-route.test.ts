// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, type AppOptions } from '../../src/app/app';
import {
  OnlineRoomLoadError,
  openOnlineRoute,
  type OnlineRoomClientModule,
  type OnlineRoomMountOptions,
} from '../../src/app/online-route';

interface FakeMount {
  readonly root: HTMLElement;
  readonly options: OnlineRoomMountOptions | undefined;
  readonly destroy: ReturnType<typeof vi.fn>;
}

/**
 * A deterministic stand-in for the lazily imported room client.
 *
 * The fake renders one marker so the shell test can count real mounts instead
 * of only trusting the loader call count. Its `destroy` deliberately leaves
 * the marker in place: only the shell is allowed to clear the mount point, so
 * the "root is empty after leaving" assertions can fail when the shell stops
 * clearing it.
 */
function createFakeClient(): {
  module: OnlineRoomClientModule;
  mounts: FakeMount[];
} {
  const mounts: FakeMount[] = [];
  const module: OnlineRoomClientModule = {
    mountOnlineRoom(root, options) {
      root.innerHTML = '<div data-testid="fake-online-room">room</div>';
      const destroy = vi.fn();
      mounts.push({ root, options, destroy });
      return { destroy };
    },
  };
  return { module, mounts };
}

const apps: App[] = [];

function startApp(options: AppOptions = {}): {
  root: HTMLElement;
  app: App;
} {
  window.history.replaceState({}, '', '#/');
  const root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  const app = new App(root, options);
  apps.push(app);
  app.start();
  return { root, app };
}

/** Drive one hash change exactly the way the browser shell observes it. */
function navigate(hash: string): void {
  window.history.replaceState({}, '', hash);
  window.dispatchEvent(new Event('hashchange'));
}

/** Let a resolved loader promise and its `await` continuations settle. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

beforeEach(() => {
  document.body.replaceChildren();
  // jsdom does not implement scrolling; the shell calls it on every render.
  Object.defineProperty(window, 'scrollTo', { value: vi.fn(), configurable: true });
});

afterEach(() => {
  for (const app of apps.splice(0)) {
    app.stop();
  }
  document.body.replaceChildren();
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('openOnlineRoute', () => {
  it('passes a null room id to the create/join screen', async () => {
    const { module, mounts } = createFakeClient();
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const root = document.createElement('div');

    const route = openOnlineRoute(root, null, { load });
    await route.ready;

    expect(route.roomId).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    expect(mounts).toHaveLength(1);
    expect(mounts[0]?.options).toEqual({ roomId: null });

    route.destroy();
    expect(root.childNodes).toHaveLength(0);
  });

  it('passes the decoded room query through to the room view', async () => {
    const { module, mounts } = createFakeClient();
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const root = document.createElement('div');

    const route = openOnlineRoute(root, 'room_42', { load });
    await route.ready;

    expect(mounts).toHaveLength(1);
    expect(mounts[0]?.options).toEqual({ roomId: 'room_42' });
  });

  it('rejects with a typed load error that keeps the loader error as cause', async () => {
    const cause = new Error('chunk request failed');
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => {
      throw cause;
    });
    const root = document.createElement('div');

    const route = openOnlineRoute(root, 'room_offline', { load });

    const error: unknown = await route.ready.then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(OnlineRoomLoadError);
    expect((error as Error).message).toBe('Failed to load the online room client');
    expect((error as Error).cause).toBe(cause);
    expect((error as Error).name).toBe('OnlineRoomLoadError');
    expect(load).toHaveBeenCalledTimes(1);
    expect(root.childNodes).toHaveLength(0);
  });

  it('keeps an already typed load error instead of wrapping it again', async () => {
    const cause = new Error('chunk request failed');
    const typed = new OnlineRoomLoadError(cause);
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => {
      throw typed;
    });
    const root = document.createElement('div');

    const route = openOnlineRoute(root, 'room_typed', { load });

    const error: unknown = await route.ready.then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBe(typed);
    expect((error as Error).cause).toBe(cause);
  });

  it('ignores a load that settles after destroy', async () => {
    const { module, mounts } = createFakeClient();
    let resolveClient: (client: OnlineRoomClientModule) => void = () => {
      throw new Error('the loader was not called');
    };
    const load = vi.fn(
      () =>
        new Promise<OnlineRoomClientModule>((resolve) => {
          resolveClient = resolve;
        }),
    );
    const root = document.createElement('div');

    const route = openOnlineRoute(root, 'room_slow', { load });
    expect(load).toHaveBeenCalledTimes(1);
    route.destroy();
    route.destroy();
    expect(root.childNodes).toHaveLength(0);

    resolveClient(module);
    await route.ready;

    expect(mounts).toHaveLength(0);
    expect(root.childNodes).toHaveLength(0);
  });

  it('resolves when the loader rejects after destroy', async () => {
    let rejectClient: (error: unknown) => void = () => {
      throw new Error('the loader was not called');
    };
    const load = vi.fn(
      () =>
        new Promise<OnlineRoomClientModule>((_resolve, reject) => {
          rejectClient = reject;
        }),
    );
    const root = document.createElement('div');

    const route = openOnlineRoute(root, 'room_late_failure', { load });
    expect(load).toHaveBeenCalledTimes(1);
    route.destroy();
    rejectClient(new Error('late chunk failure'));

    // Leaving the route must not surface a rejected `ready` for a page the
    // user already left, even when the in-flight load fails afterwards.
    await expect(route.ready).resolves.toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
    expect(root.childNodes).toHaveLength(0);
  });

  it('destroys a mounted room once even when destroy is called again', async () => {
    const { module, mounts } = createFakeClient();
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const root = document.createElement('div');

    const route = openOnlineRoute(root, 'room_mounted', { load });
    await route.ready;
    expect(mounts).toHaveLength(1);
    expect(root.childNodes).toHaveLength(1);

    route.destroy();
    route.destroy();

    expect(mounts[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(root.childNodes).toHaveLength(0);
  });

  it('rejects with the original mount error and clears the mount point on destroy', async () => {
    const mountError = new Error('mount failed');
    const module: OnlineRoomClientModule = {
      mountOnlineRoom(mountRoot) {
        // Leave a partial render behind so destroy() has to clear it.
        mountRoot.innerHTML = '<div data-testid="partial-online-room">partial</div>';
        throw mountError;
      },
    };
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const root = document.createElement('div');

    const route = openOnlineRoute(root, 'room_broken', { load });

    // A mount failure is not a chunk failure: the shell must keep the original
    // error (and therefore its in-place retry) instead of the typed wrapper.
    const error: unknown = await route.ready.then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBe(mountError);
    expect(load).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[data-testid="partial-online-room"]')).not.toBeNull();

    route.destroy();
    expect(root.childNodes).toHaveLength(0);
  });

  it('cancels when the shell aborts the route signal', async () => {
    const { module, mounts } = createFakeClient();
    let resolveClient: ((client: OnlineRoomClientModule) => void) | undefined;
    const load = vi.fn(
      () =>
        new Promise<OnlineRoomClientModule>((resolve) => {
          resolveClient = resolve;
        }),
    );
    const controller = new AbortController();
    const root = document.createElement('div');
    const route = openOnlineRoute(root, 'room_abort', {
      load,
      signal: controller.signal,
    });

    controller.abort();
    resolveClient?.(module);
    await route.ready;

    expect(mounts).toHaveLength(0);
    expect(root.childNodes).toHaveLength(0);
  });
});

describe('App online route wiring', () => {
  it('shows the route loading status until the lazy room replaces it', async () => {
    const { module, mounts } = createFakeClient();
    let resolveClient: ((client: OnlineRoomClientModule) => void) | undefined;
    const load = vi.fn(
      () =>
        new Promise<OnlineRoomClientModule>((resolve) => {
          resolveClient = resolve;
        }),
    );
    const { root } = startApp({ loadOnlineRoom: load });

    navigate('#/online/minesweeper?room=room_loading');

    // The shell renders this synchronously, before the lazy import settles.
    const status = root.querySelector<HTMLElement>('#view [role="status"]');
    expect(status).not.toBeNull();
    expect(status?.textContent).toContain('正在加载「联机扫雷」…');
    expect(root.querySelector('#view [data-testid="fake-online-room"]')).toBeNull();

    resolveClient?.(module);
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(1);
    });

    expect(root.querySelector('#view [role="status"]')).toBeNull();
    expect(root.querySelectorAll('#view [data-testid="fake-online-room"]')).toHaveLength(1);
    expect(mounts[0]?.options).toEqual({ roomId: 'room_loading' });
  });

  it('loads the online client only while the online route is active', async () => {
    const { module, mounts } = createFakeClient();
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const { root } = startApp({ loadOnlineRoom: load });

    expect(load).not.toHaveBeenCalled();

    navigate('#/nope');
    await vi.waitFor(() => {
      expect(root.dataset.route).toBe('unknown');
    });
    expect(load).not.toHaveBeenCalled();

    navigate('#/online/minesweeper');
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(1);
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(mounts[0]?.options).toEqual({ roomId: null });
  });

  it('destroys the previous room when switching online routes', async () => {
    const { module, mounts } = createFakeClient();
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const { root } = startApp({ loadOnlineRoom: load });

    navigate('#/online/minesweeper?room=room_a');
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(1);
    });

    navigate('#/online/minesweeper?room=room_b');
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(2);
    });

    expect(mounts[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(mounts[1]?.options).toEqual({ roomId: 'room_b' });
    expect(root.querySelectorAll('[data-testid="fake-online-room"]')).toHaveLength(1);
  });

  it('destroys the room and restores the hub when leaving the route', async () => {
    const { module, mounts } = createFakeClient();
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const { root } = startApp({ loadOnlineRoom: load });

    navigate('#/online/minesweeper?room=room_leave');
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(1);
    });

    navigate('#/');
    await vi.waitFor(() => {
      expect(root.querySelector('#view #hero-title')).not.toBeNull();
    });

    expect(mounts[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[data-testid="fake-online-room"]')).toBeNull();
    expect(root.dataset.route).toBe('home');
  });

  it('destroys the room on beforeunload', async () => {
    const { module, mounts } = createFakeClient();
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const { root } = startApp({ loadOnlineRoom: load });

    navigate('#/online/minesweeper');
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(1);
    });

    window.dispatchEvent(new Event('beforeunload'));

    expect(mounts[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[data-testid="fake-online-room"]')).toBeNull();
  });

  it('reloads the document on a chunk failure instead of rerunning the failed load', async () => {
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => {
      throw new Error('network down');
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    const { root } = startApp({
      loadOnlineRoom: load,
      reload: () => {
        reloads += 1;
      },
    });

    navigate('#/online/minesweeper?room=room_retry');
    await vi.waitFor(() => {
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
    });

    expect(root.querySelector('#view h1')?.textContent).toBe('联机房间加载失败');
    expect(document.title).toBe('联机房间加载失败 · Playground Arcade');
    expect(load).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to load the online room client',
      expect.any(Error),
    );

    root.querySelector<HTMLButtonElement>('#view [data-action="retry"]')?.click();
    // Retrying the route in place would hit the cached chunk failure again, so
    // the shell must reload the document and never call the loader again.
    expect(reloads).toBe(1);
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(root.querySelector('#view h1')?.textContent).toBe('联机房间加载失败');
  });

  it('retries a mount failure in place without reloading the document', async () => {
    const { module: fake, mounts } = createFakeClient();
    let mountAttempts = 0;
    const module: OnlineRoomClientModule = {
      mountOnlineRoom(root, options) {
        mountAttempts += 1;
        if (mountAttempts === 1) {
          throw new Error('mount failed');
        }
        return fake.mountOnlineRoom(root, options);
      },
    };
    const load = vi.fn(async (): Promise<OnlineRoomClientModule> => module);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reloads = 0;
    const { root } = startApp({
      loadOnlineRoom: load,
      reload: () => {
        reloads += 1;
      },
    });

    navigate('#/online/minesweeper?room=room_mount_retry');
    await vi.waitFor(() => {
      expect(root.querySelector('#view [data-action="retry"]')).not.toBeNull();
    });

    expect(root.querySelector('#view h1')?.textContent).toBe('联机房间加载失败');
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to mount the online room',
      expect.any(Error),
    );

    root.querySelector<HTMLButtonElement>('#view [data-action="retry"]')?.click();
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(1);
    });

    // A mount bug is not a cached chunk failure: the retry reruns the route in
    // place (loader called again) and must not turn into a reload loop.
    expect(reloads).toBe(0);
    expect(load).toHaveBeenCalledTimes(2);
    expect(mounts[0]?.options).toEqual({ roomId: 'room_mount_retry' });
    expect(root.querySelectorAll('#view [data-testid="fake-online-room"]')).toHaveLength(1);
  });

  it('does not let a slow old route overwrite the current room', async () => {
    const { module, mounts } = createFakeClient();
    const pending: Array<(client: OnlineRoomClientModule) => void> = [];
    const load = vi.fn(
      () =>
        new Promise<OnlineRoomClientModule>((resolve) => {
          pending.push(resolve);
        }),
    );
    const { root } = startApp({ loadOnlineRoom: load });

    navigate('#/online/minesweeper?room=room_a');
    await vi.waitFor(() => {
      expect(pending).toHaveLength(1);
    });

    navigate('#/online/minesweeper?room=room_b');
    await vi.waitFor(() => {
      expect(pending).toHaveLength(2);
    });

    // The newer route resolves first: its room mounts.
    pending[1]?.(module);
    await vi.waitFor(() => {
      expect(mounts).toHaveLength(1);
    });
    expect(mounts[0]?.options).toEqual({ roomId: 'room_b' });

    // The abandoned route resolves last and must not mount over it.
    pending[0]?.(module);
    await flush();

    expect(mounts).toHaveLength(1);
    expect(root.querySelectorAll('[data-testid="fake-online-room"]')).toHaveLength(1);
  });
});
