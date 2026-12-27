// @vitest-environment jsdom
/**
 * Contract tests for the shell PWA update controller (Issue #2110 / #2112).
 *
 * Everything the controller touches is injected: a fake registration, fake
 * workers, a fake service-worker container and a reload spy, so every state
 * transition and action is deterministic without a browser. Multi-tab cases
 * simulate that every client of the shared registration receives
 * `controllerchange` (or observes the waiting worker's state change). The last
 * case probes network APIs, storage and timers to pin that the controller only
 * observes the registration and never fetches, stores or polls.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPwaUpdateController,
  type PwaUpdateContainer,
  type PwaUpdateController,
  type PwaUpdateRegistration,
  type PwaUpdateWorker,
} from '../../src/app/pwa-update';
import { createPwaUpdatePrompt } from '../../src/app/pwa-update-prompt';

const PROD = { isProd: true, isSecureContext: true } as const;

interface Message {
  readonly type: 'PWA_SKIP_WAITING';
}

class FakeWorker implements PwaUpdateWorker {
  state: string;
  readonly messages: unknown[] = [];
  readonly postMessage = vi.fn((message: Message) => {
    this.messages.push(message);
  });
  readonly addEventListenerCalls: string[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(state = 'installing') {
    this.state = state;
  }

  addEventListener(type: string, listener: () => void): void {
    this.addEventListenerCalls.push(type);
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  setState(state: string): void {
    this.state = state;
    for (const listener of this.listeners.get('statechange') ?? []) {
      listener();
    }
  }
}

class FakeRegistration implements PwaUpdateRegistration {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  readonly addEventListenerCalls: string[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    this.addEventListenerCalls.push(type);
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener();
    }
  }

  discover(worker: FakeWorker): void {
    this.installing = worker;
    this.emit('updatefound');
  }
}

class FakeContainer implements PwaUpdateContainer {
  controller: unknown | null = null;
  readonly addEventListenerCalls: string[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    this.addEventListenerCalls.push(type);
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener();
    }
  }
}

interface Harness {
  registration: FakeRegistration;
  container: FakeContainer;
  reload: ReturnType<typeof vi.fn>;
  update: PwaUpdateController;
}

function createHarness(options: {
  readonly enabled?: boolean;
  readonly waiting?: FakeWorker | null;
  readonly controller?: unknown | null;
} = {}): Harness {
  const registration = new FakeRegistration();
  registration.waiting = options.waiting ?? null;
  const container = new FakeContainer();
  container.controller = options.controller ?? null;
  const reload = vi.fn();
  const update = createPwaUpdateController({
    enabled: options.enabled !== false,
    registration,
    container,
    reload,
  });
  return { registration, container, reload, update };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('startup state', () => {
  it('is ready immediately when the registration already has a waiting worker', () => {
    const waiting = new FakeWorker('installed');
    const { update, reload } = createHarness({ waiting });

    expect(update.updateReady).toBe(true);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('stays idle when the registration has no waiting worker', () => {
    const { update, reload } = createHarness();

    expect(update.updateReady).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reads no update state when registration is not enabled', () => {
    const touched = vi.fn(() => {
      throw new Error('must not read registration or container');
    });
    const registration = {
      get waiting() {
        touched();
        return null;
      },
      get installing() {
        touched();
        return null;
      },
      addEventListener() {
        touched();
      },
    } as unknown as PwaUpdateRegistration;
    const container = {
      get controller() {
        touched();
        return null;
      },
      addEventListener() {
        touched();
      },
    } as unknown as PwaUpdateContainer;
    const reload = vi.fn();
    const listener = vi.fn();

    expect(() => {
      const update = createPwaUpdateController({
        enabled: false,
        registration,
        container,
        reload,
      });
      expect(update.updateReady).toBe(false);
      const unsubscribe = update.subscribe?.(listener);
      unsubscribe?.();
      expect(() => update.apply()).not.toThrow();
      expect(() => update.dismiss()).not.toThrow();
    }).not.toThrow();
    expect(touched).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('runtime discovery', () => {
  it('marks a newly installed worker as waiting when a controller exists', () => {
    const { registration, update, reload } = createHarness({ controller: {} });
    const worker = new FakeWorker();

    registration.discover(worker);
    expect(update.updateReady).toBe(false);
    expect(worker.messages).toEqual([]);

    worker.setState('installed');
    expect(update.updateReady).toBe(true);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not prompt for a first installation without a controller', () => {
    const { registration, container, update, reload } = createHarness({
      controller: null,
    });
    const worker = new FakeWorker();

    registration.discover(worker);
    worker.setState('installed');

    expect(update.updateReady).toBe(false);
    container.emit('controllerchange');
    expect(reload).not.toHaveBeenCalled();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('accepts an installing worker that is already installed', () => {
    const { registration, update } = createHarness({ controller: {} });
    const worker = new FakeWorker('installed');

    registration.discover(worker);

    expect(update.updateReady).toBe(true);
  });

  it('ignores a redundant worker', () => {
    const { registration, update } = createHarness({ controller: {} });
    const worker = new FakeWorker();

    registration.discover(worker);
    worker.setState('redundant');

    expect(update.updateReady).toBe(false);
  });
});

describe('apply', () => {
  it('sends the agreed message and reloads once after controllerchange', () => {
    const waiting = new FakeWorker('installed');
    const { container, update, reload } = createHarness({ waiting, controller: {} });

    update.apply();

    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'PWA_SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();

    container.emit('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);

    container.emit('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload before controllerchange', () => {
    const waiting = new FakeWorker('installed');
    const { update, reload } = createHarness({ waiting, controller: {} });

    update.apply();

    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps repeated apply and double clicks to one message and one reload', () => {
    const waiting = new FakeWorker('installed');
    const { container, update, reload } = createHarness({ waiting, controller: {} });

    update.apply();
    update.apply();
    update.apply();
    container.emit('controllerchange');
    container.emit('controllerchange');
    update.apply();

    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does nothing when no waiting worker exists', () => {
    const { container, update, reload } = createHarness({ controller: {} });

    update.apply();

    expect(container.addEventListenerCalls).not.toContain('controllerchange');
    expect(reload).not.toHaveBeenCalled();

    container.emit('controllerchange');
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload when controllerchange happens without apply', () => {
    const { container, update, reload } = createHarness({
      waiting: new FakeWorker('installed'),
      controller: {},
    });

    container.emit('controllerchange');

    expect(update.updateReady).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('multi-tab handover', () => {
  it('hides the prompt of a tab that did not apply when another tab applies', () => {
    const waiting = new FakeWorker('installed');
    const applyingTab = createHarness({ waiting, controller: {} });
    const otherTab = createHarness({ waiting, controller: {} });
    const prompt = createPwaUpdatePrompt(otherTab.update, { environment: PROD });
    document.body.append(prompt.element);
    const listener = vi.fn();
    otherTab.update.subscribe?.(listener);
    expect(otherTab.update.updateReady).toBe(true);
    expect(prompt.element.hidden).toBe(false);

    applyingTab.update.apply();
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);

    // The browser dispatches controllerchange to every client of the shared
    // registration when the waiting worker takes over.
    applyingTab.container.emit('controllerchange');
    otherTab.container.emit('controllerchange');

    expect(applyingTab.reload).toHaveBeenCalledTimes(1);
    expect(otherTab.reload).not.toHaveBeenCalled();
    expect(otherTab.update.updateReady).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(prompt.element.hidden).toBe(true);
    expect(prompt.element.querySelector('[data-testid="pwa-update-message"]')?.textContent).toBe(
      '',
    );

    // A later click on the now-stale tab cannot message or reload anything.
    otherTab.update.apply();
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(otherTab.reload).not.toHaveBeenCalled();
  });

  it('clears a late-discovered waiting version when another tab fires controllerchange', () => {
    const { registration, container, update, reload } = createHarness({ controller: {} });
    const prompt = createPwaUpdatePrompt(update, { environment: PROD });
    document.body.append(prompt.element);
    const waiting = new FakeWorker();

    // This tab was already open when the update was discovered through
    // updatefound, so the waiting state and its controllerchange listener are
    // installed by the onInstalled path rather than the startup path.
    registration.discover(waiting);
    waiting.setState('installed');
    expect(update.updateReady).toBe(true);
    expect(prompt.element.hidden).toBe(false);

    const listener = vi.fn();
    update.subscribe?.(listener);

    // The other tab applied the shared waiting worker, so this tab learns of
    // the handover only from controllerchange.
    container.emit('controllerchange');

    expect(update.updateReady).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(prompt.element.hidden).toBe(true);
    expect(prompt.element.querySelector('[data-testid="pwa-update-message"]')?.textContent).toBe(
      '',
    );

    // Repeated handover signals and a click on the stale prompt change nothing.
    container.emit('controllerchange');
    update.apply();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(['activating', 'activated', 'redundant'] as const)(
    'clears a late-discovered waiting version when its worker becomes %s',
    (state) => {
      const { registration, container, update, reload } = createHarness({ controller: {} });
      const prompt = createPwaUpdatePrompt(update, { environment: PROD });
      document.body.append(prompt.element);
      const waiting = new FakeWorker();

      registration.discover(waiting);
      waiting.setState('installed');
      expect(update.updateReady).toBe(true);
      expect(prompt.element.hidden).toBe(false);

      const listener = vi.fn();
      update.subscribe?.(listener);

      waiting.setState(state);

      expect(update.updateReady).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
      expect(prompt.element.hidden).toBe(true);

      // Both handover signals are idempotent once the wait has ended.
      container.emit('controllerchange');
      update.apply();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(waiting.postMessage).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    },
  );

  it.each(['activating', 'activated', 'redundant'] as const)(
    'hides the prompt when the shared waiting worker becomes %s',
    (state) => {
      const waiting = new FakeWorker('installed');
      const otherTab = createHarness({ waiting, controller: {} });
      const prompt = createPwaUpdatePrompt(otherTab.update, { environment: PROD });
      document.body.append(prompt.element);
      const listener = vi.fn();
      otherTab.update.subscribe?.(listener);

      waiting.setState(state);

      expect(otherTab.update.updateReady).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(otherTab.reload).not.toHaveBeenCalled();
      expect(prompt.element.hidden).toBe(true);

      // A later controllerchange is idempotent: no duplicate notification,
      // no reload and no navigation for a tab that never applied.
      otherTab.container.emit('controllerchange');
      expect(listener).toHaveBeenCalledTimes(1);
      expect(otherTab.reload).not.toHaveBeenCalled();
      expect(prompt.element.hidden).toBe(true);
    },
  );

  it('keeps the applying tab to one message and one reload across both signals', () => {
    const waiting = new FakeWorker('installed');
    const applyingTab = createHarness({ waiting, controller: {} });
    const listener = vi.fn();
    applyingTab.update.subscribe?.(listener);

    applyingTab.update.apply();
    applyingTab.update.apply();
    waiting.setState('activated');
    applyingTab.container.emit('controllerchange');
    applyingTab.container.emit('controllerchange');

    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'PWA_SKIP_WAITING' });
    expect(applyingTab.reload).toHaveBeenCalledTimes(1);
    expect(applyingTab.update.updateReady).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('prompts again for a later waiting version after another tab ended the wait', () => {
    const first = new FakeWorker('installed');
    const otherTab = createHarness({ waiting: first, controller: {} });
    const listener = vi.fn();
    otherTab.update.subscribe?.(listener);

    otherTab.container.emit('controllerchange');
    expect(otherTab.update.updateReady).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    const second = new FakeWorker();
    otherTab.registration.discover(second);
    second.setState('installed');

    expect(otherTab.update.updateReady).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(otherTab.reload).not.toHaveBeenCalled();
  });
});

describe('dismiss', () => {
  it('hides only the current prompt and keeps the waiting worker', () => {
    const waiting = new FakeWorker('installed');
    const { update, reload } = createHarness({ waiting, controller: {} });

    expect(update.updateReady).toBe(true);
    update.dismiss();

    expect(update.updateReady).toBe(false);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('prompts again when a new waiting version appears in the same session', () => {
    const first = new FakeWorker('installed');
    const { registration, update } = createHarness({ waiting: first, controller: {} });

    update.dismiss();
    expect(update.updateReady).toBe(false);

    const second = new FakeWorker();
    registration.discover(second);
    second.setState('installed');
    expect(update.updateReady).toBe(true);

    const third = new FakeWorker('installed');
    registration.discover(third);
    expect(update.updateReady).toBe(true);
  });

  it('prompts again after a page reload with the same waiting worker', () => {
    const waiting = new FakeWorker('installed');
    const first = createHarness({ waiting, controller: {} });

    first.update.dismiss();
    expect(first.update.updateReady).toBe(false);

    // A reload creates a fresh controller and no storage carries the dismissal.
    const second = createHarness({ waiting, controller: {} });
    expect(second.update.updateReady).toBe(true);
  });
});

describe('subscribe', () => {
  it('notifies on discovery, dismissal and a later waiting version', () => {
    const updateHarness = createHarness({ controller: {} });
    const listener = vi.fn();
    const unsubscribe = updateHarness.update.subscribe?.(listener);
    expect(unsubscribe).toBeTypeOf('function');
    expect(listener).not.toHaveBeenCalled();

    const first = new FakeWorker();
    updateHarness.registration.discover(first);
    first.setState('installed');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(updateHarness.update.updateReady).toBe(true);

    updateHarness.update.dismiss();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(updateHarness.update.updateReady).toBe(false);
    updateHarness.update.dismiss();
    expect(listener).toHaveBeenCalledTimes(2);

    const second = new FakeWorker('installed');
    updateHarness.registration.discover(second);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(updateHarness.update.updateReady).toBe(true);

    unsubscribe?.();
    updateHarness.update.dismiss();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('does not notify for startup state, redundant workers or apply', () => {
    const waiting = new FakeWorker('installed');
    const waitingHarness = createHarness({ waiting, controller: {} });
    const startupListener = vi.fn();
    waitingHarness.update.subscribe?.(startupListener);
    expect(startupListener).not.toHaveBeenCalled();

    waitingHarness.registration.discover(waiting);
    expect(startupListener).not.toHaveBeenCalled();

    waitingHarness.update.apply();
    expect(startupListener).not.toHaveBeenCalled();
  });

  it('isolates failing listeners from the controller and other listeners', () => {
    const updateHarness = createHarness({ controller: {} });
    const broken = vi.fn(() => {
      throw new Error('listener failed');
    });
    const healthy = vi.fn();
    updateHarness.update.subscribe?.(broken);
    updateHarness.update.subscribe?.(healthy);

    const worker = new FakeWorker();
    expect(() => {
      updateHarness.registration.discover(worker);
      worker.setState('installed');
    }).not.toThrow();
    expect(broken).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(updateHarness.update.updateReady).toBe(true);
  });
});

describe('error handling', () => {
  it('swallows failing registration probes and listeners', () => {
    const registration = {
      get waiting(): PwaUpdateWorker | null {
        throw new Error('waiting unavailable');
      },
      get installing(): PwaUpdateWorker | null {
        throw new Error('installing unavailable');
      },
      addEventListener(): void {
        throw new Error('listener unsupported');
      },
    } as unknown as PwaUpdateRegistration;
    const reload = vi.fn();

    expect(() => {
      const update = createPwaUpdateController({
        enabled: true,
        registration,
        container: new FakeContainer(),
        reload,
      });
      expect(update.updateReady).toBe(false);
      expect(() => update.apply()).not.toThrow();
      expect(() => update.dismiss()).not.toThrow();
    }).not.toThrow();
    expect(reload).not.toHaveBeenCalled();
  });

  it('swallows a failing updatefound probe and worker listener', () => {
    const registration = new FakeRegistration();
    let installing: PwaUpdateWorker | null | 'throw' = 'throw';
    Object.defineProperty(registration, 'installing', {
      configurable: true,
      get() {
        if (installing === 'throw') throw new Error('installing unavailable');
        return installing;
      },
    });
    const reload = vi.fn();
    const update = createPwaUpdateController({
      enabled: true,
      registration,
      container: new FakeContainer(),
      reload,
    });

    expect(() => registration.emit('updatefound')).not.toThrow();

    installing = {
      state: 'installing',
      postMessage: vi.fn(),
      addEventListener() {
        throw new Error('statechange unsupported');
      },
    };
    expect(() => registration.emit('updatefound')).not.toThrow();
    expect(update.updateReady).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('swallows a failing reload after sending the message', () => {
    const waiting = new FakeWorker('installed');
    const registration = new FakeRegistration();
    registration.waiting = waiting;
    const container = new FakeContainer();
    container.controller = {};
    const reload = vi.fn(() => {
      throw new Error('reload blocked');
    });
    const update = createPwaUpdateController({
      enabled: true,
      registration,
      container,
      reload,
    });

    expect(() => {
      update.apply();
      container.emit('controllerchange');
    }).not.toThrow();
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('side-effect restrictions', () => {
  it('never fetches, writes storage, or schedules timers', () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn();
    const xhrSpy = vi.fn();
    const webSocketSpy = vi.fn();
    const storage = {
      clear: vi.fn(),
      getItem: vi.fn(),
      key: vi.fn(),
      length: 0,
      removeItem: vi.fn(),
      setItem: vi.fn(),
    };
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', xhrSpy);
    vi.stubGlobal('WebSocket', webSocketSpy);
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);

    const waiting = new FakeWorker('installed');
    const { registration, container, update, reload } = createHarness({
      waiting,
      controller: {},
    });

    // Exercise startup state, dismissal, discovery and apply through reload.
    expect(update.updateReady).toBe(true);
    update.dismiss();
    expect(update.updateReady).toBe(false);
    const next = new FakeWorker();
    registration.discover(next);
    next.setState('installed');
    expect(update.updateReady).toBe(true);
    update.apply();
    update.apply();
    container.emit('controllerchange');

    expect(reload).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
    expect(webSocketSpy).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.clear).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
