// @vitest-environment jsdom
/**
 * Contract tests for the shell "new version ready" prompt (Issue #2111).
 *
 * The prompt is driven by an injected update controller and environment, so
 * every state, action and accessibility rule is deterministic. The final case
 * pins that it adds no network call, storage write or timer.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPwaUpdatePrompt,
  PWA_UPDATE_READY_MESSAGE,
  shouldShowPwaUpdatePrompt,
  type PwaUpdatePromptEnvironment,
} from '../../src/app/pwa-update-prompt';
import {
  createPwaUpdateController,
  type PwaUpdateContainer,
  type PwaUpdateController,
  type PwaUpdateRegistration,
  type PwaUpdateWorker,
} from '../../src/app/pwa-update';

const PROD: PwaUpdatePromptEnvironment = { isProd: true, isSecureContext: true };
const DEV: PwaUpdatePromptEnvironment = { isProd: false, isSecureContext: true };
const INSECURE: PwaUpdatePromptEnvironment = { isProd: true, isSecureContext: false };

interface FakePromptController {
  readonly controller: PwaUpdateController;
  readonly apply: ReturnType<typeof vi.fn>;
  readonly dismiss: ReturnType<typeof vi.fn>;
  readonly subscribe: ReturnType<typeof vi.fn>;
  setReady(ready: boolean): void;
  subscriberCount(): number;
}

function createFakeController(initialReady = false): FakePromptController {
  let ready = initialReady;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of Array.from(listeners)) listener();
  };
  const apply = vi.fn(() => undefined);
  const subscribe = vi.fn((listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  });
  const dismiss = vi.fn(() => {
    ready = false;
    notify();
  });
  const controller: PwaUpdateController = {
    get updateReady() {
      return ready;
    },
    apply,
    dismiss,
    subscribe,
  };
  return {
    controller,
    apply,
    dismiss,
    subscribe,
    setReady(next) {
      ready = next;
      notify();
    },
    subscriberCount: () => listeners.size,
  };
}

function mount(element: HTMLElement): void {
  document.body.append(element);
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('environment gate', () => {
  it('allows only production secure contexts', () => {
    expect(shouldShowPwaUpdatePrompt(PROD)).toBe(true);
    expect(shouldShowPwaUpdatePrompt(DEV)).toBe(false);
    expect(shouldShowPwaUpdatePrompt(INSECURE)).toBe(false);
    expect(shouldShowPwaUpdatePrompt({ isProd: false, isSecureContext: false })).toBe(false);
  });

  it('stays hidden and never subscribes in development or an insecure context', () => {
    for (const environment of [DEV, INSECURE]) {
      const fake = createFakeController(true);
      const prompt = createPwaUpdatePrompt(fake.controller, { environment });
      mount(prompt.element);

      expect(prompt.element.hidden).toBe(true);
      expect(fake.controller.subscribe).not.toHaveBeenCalled();
      expect(prompt.element.querySelector('[data-testid="pwa-update-message"]')?.textContent).toBe('');
      prompt.destroy();
    }
  });
});

describe('structure and accessibility', () => {
  it('renders the labelled non-modal region, polite live region and native buttons', () => {
    const fake = createFakeController(false);
    const prompt = createPwaUpdatePrompt(fake.controller, { environment: PROD });
    mount(prompt.element);

    const region = prompt.element;
    expect(region.tagName).toBe('SECTION');
    expect(region.dataset.testid).toBe('pwa-update');
    expect(region.getAttribute('role')).toBe('region');
    expect(region.getAttribute('aria-label')).not.toBeNull();
    expect(region.getAttribute('role')).not.toBe('dialog');
    expect(region.hasAttribute('aria-modal')).toBe(false);
    expect(region.hasAttribute('inert')).toBe(false);
    expect(region.hidden).toBe(true);

    const message = region.querySelector<HTMLElement>('[data-testid="pwa-update-message"]');
    expect(message?.getAttribute('role')).toBe('status');
    expect(message?.getAttribute('aria-live')).toBe('polite');

    const applyButton = region.querySelector<HTMLButtonElement>('[data-testid="pwa-update-apply"]');
    const dismissButton = region.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-dismiss"]',
    );
    expect(applyButton?.tagName).toBe('BUTTON');
    expect(dismissButton?.tagName).toBe('BUTTON');
    expect(applyButton?.type).toBe('button');
    expect(dismissButton?.type).toBe('button');
    expect(applyButton?.textContent).toBe('刷新升级');
    expect(dismissButton?.textContent).toBe('稍后');
    expect(applyButton?.disabled).toBe(false);
    expect(dismissButton?.disabled).toBe(false);
    expect(applyButton?.tabIndex).toBe(0);
    expect(dismissButton?.tabIndex).toBe(0);
    expect(applyButton?.hasAttribute('autofocus')).toBe(false);
    expect(dismissButton?.hasAttribute('autofocus')).toBe(false);
  });

  it('shows the ready copy only when a waiting update exists', () => {
    const fake = createFakeController(false);
    const prompt = createPwaUpdatePrompt(fake.controller, { environment: PROD });
    mount(prompt.element);

    expect(prompt.element.hidden).toBe(true);
    fake.setReady(true);
    expect(prompt.element.hidden).toBe(false);
    expect(prompt.element.textContent).toContain('新版本已就绪');
    expect(
      prompt.element.querySelector('[data-testid="pwa-update-message"]')?.textContent,
    ).toBe(PWA_UPDATE_READY_MESSAGE);

    fake.setReady(false);
    expect(prompt.element.hidden).toBe(true);
    expect(
      prompt.element.querySelector('[data-testid="pwa-update-message"]')?.textContent,
    ).toBe('');
    prompt.destroy();
  });

  it('appears without stealing the current focus or trapping Tab', () => {
    const before = document.createElement('button');
    before.textContent = 'existing focus';
    mount(before);
    before.focus();
    expect(document.activeElement).toBe(before);

    const fake = createFakeController(false);
    const prompt = createPwaUpdatePrompt(fake.controller, { environment: PROD });
    mount(prompt.element);
    fake.setReady(true);

    expect(document.activeElement).toBe(before);
    // Both native buttons remain in the ordinary document tab order and no
    // keydown handler intercepts Tab.
    const buttons = [...prompt.element.querySelectorAll('button')];
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button.disabled).toBe(false);
      expect(button.tabIndex).toBe(0);
    }
    const keydown = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    prompt.element.dispatchEvent(keydown);
    expect(keydown.defaultPrevented).toBe(false);
    prompt.destroy();
  });
});

describe('actions', () => {
  it('hides after Dismiss when an older controller exposes no subscribe seam', () => {
    let ready = true;
    const controller = {
      get updateReady() {
        return ready;
      },
      apply: vi.fn(),
      dismiss: vi.fn(() => {
        ready = false;
      }),
    };
    const prompt = createPwaUpdatePrompt(controller, { environment: PROD });
    mount(prompt.element);

    expect(prompt.element.hidden).toBe(false);
    expect(prompt.element.textContent).toContain('新版本已就绪');

    prompt.element
      .querySelector<HTMLButtonElement>('[data-testid="pwa-update-dismiss"]')
      ?.click();
    expect(controller.dismiss).toHaveBeenCalledTimes(1);
    expect(prompt.element.hidden).toBe(true);
    expect(
      prompt.element.querySelector('[data-testid="pwa-update-message"]')?.textContent,
    ).toBe('');
    prompt.destroy();
  });

  it('disables Apply immediately, calls apply once and keeps Dismiss as controller dismiss', () => {
    const fake = createFakeController(true);
    const prompt = createPwaUpdatePrompt(fake.controller, { environment: PROD });
    mount(prompt.element);
    const applyButton = prompt.element.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-apply"]',
    );
    const dismissButton = prompt.element.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-dismiss"]',
    );
    expect(applyButton?.disabled).toBe(false);

    applyButton?.click();
    expect(applyButton?.disabled).toBe(true);
    expect(fake.controller.apply).toHaveBeenCalledTimes(1);
    expect(fake.controller.dismiss).not.toHaveBeenCalled();

    applyButton?.click();
    expect(fake.controller.apply).toHaveBeenCalledTimes(1);

    dismissButton?.click();
    expect(fake.controller.dismiss).toHaveBeenCalledTimes(1);
    expect(prompt.element.hidden).toBe(true);
    prompt.destroy();
  });

  it('hides on Dismiss and shows again when a later waiting version arrives', () => {
    const fake = createFakeController(true);
    const prompt = createPwaUpdatePrompt(fake.controller, { environment: PROD });
    mount(prompt.element);
    const dismissButton = prompt.element.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-dismiss"]',
    );

    dismissButton?.click();
    expect(prompt.element.hidden).toBe(true);
    expect(fake.controller.apply).not.toHaveBeenCalled();

    fake.setReady(true);
    expect(prompt.element.hidden).toBe(false);
    expect(prompt.element.textContent).toContain('新版本已就绪');
    const applyButton = prompt.element.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-apply"]',
    );
    expect(applyButton?.disabled).toBe(false);
    prompt.destroy();
  });

  it('keeps the apply button enabled for a fresh controller after a page reload', () => {
    const first = createFakeController(true);
    const firstPrompt = createPwaUpdatePrompt(first.controller, { environment: PROD });
    mount(firstPrompt.element);
    firstPrompt.element
      .querySelector<HTMLButtonElement>('[data-testid="pwa-update-apply"]')
      ?.click();
    expect(
      firstPrompt.element.querySelector<HTMLButtonElement>('[data-testid="pwa-update-apply"]')
        ?.disabled,
    ).toBe(true);
    firstPrompt.destroy();

    // A reload builds a new controller with the same waiting version and no
    // in-memory dismissal; the prompt must appear again with a live button.
    const second = createFakeController(true);
    const secondPrompt = createPwaUpdatePrompt(second.controller, { environment: PROD });
    mount(secondPrompt.element);
    expect(secondPrompt.element.hidden).toBe(false);
    expect(
      secondPrompt.element.querySelector<HTMLButtonElement>('[data-testid="pwa-update-apply"]')
        ?.disabled,
    ).toBe(false);
    secondPrompt.destroy();
  });

  it('unsubscribes and removes the prompt on destroy', () => {
    const fake = createFakeController(false);
    const prompt = createPwaUpdatePrompt(fake.controller, { environment: PROD });
    mount(prompt.element);
    expect(fake.subscriberCount()).toBe(1);

    prompt.destroy();
    expect(fake.subscriberCount()).toBe(0);
    expect(prompt.element.isConnected).toBe(false);
  });
});

class FakeWorker implements PwaUpdateWorker {
  state = 'installing';
  readonly postMessage = vi.fn();
  private listener: (() => void) | null = null;
  addEventListener(_type: 'statechange', listener: () => void): void {
    this.listener = listener;
  }
  setState(state: string): void {
    this.state = state;
    this.listener?.();
  }
}

class FakeRegistration implements PwaUpdateRegistration {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  private listener: (() => void) | null = null;
  addEventListener(_type: 'updatefound', listener: () => void): void {
    this.listener = listener;
  }
  discover(worker: FakeWorker): void {
    this.installing = worker;
    this.listener?.();
  }
}

class FakeContainer implements PwaUpdateContainer {
  controller: unknown = {};
  private listener: (() => void) | null = null;
  addEventListener(_type: 'controllerchange', listener: () => void): void {
    this.listener = listener;
  }
  emit(): void {
    this.listener?.();
  }
}

function createRealController(waiting: FakeWorker | null) {
  const registration = new FakeRegistration();
  registration.waiting = waiting;
  const container = new FakeContainer();
  const reload = vi.fn();
  const update = createPwaUpdateController({
    enabled: true,
    registration,
    container,
    reload,
  });
  return { registration, container, reload, update };
}

describe('real controller integration', () => {
  it('shows for an already waiting version and applies once through controllerchange', () => {
    const waiting = new FakeWorker();
    const { container, reload, update } = createRealController(waiting);
    const prompt = createPwaUpdatePrompt(update, { environment: PROD });
    mount(prompt.element);
    expect(prompt.element.hidden).toBe(false);

    const applyButton = prompt.element.querySelector<HTMLButtonElement>(
      '[data-testid="pwa-update-apply"]',
    );
    applyButton?.click();
    expect(applyButton?.disabled).toBe(true);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'PWA_SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();

    container.emit();
    container.emit();
    expect(reload).toHaveBeenCalledTimes(1);
    prompt.destroy();
  });

  it('dismisses without applying, re-prompts for a new waiting version and after reload', () => {
    const first = new FakeWorker();
    first.state = 'installed';
    const { registration, reload, update } = createRealController(first);
    const prompt = createPwaUpdatePrompt(update, { environment: PROD });
    mount(prompt.element);
    prompt.element
      .querySelector<HTMLButtonElement>('[data-testid="pwa-update-dismiss"]')
      ?.click();
    expect(prompt.element.hidden).toBe(true);
    expect(first.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    const next = new FakeWorker();
    registration.discover(next);
    next.setState('installed');
    expect(update.updateReady).toBe(true);
    expect(prompt.element.hidden).toBe(false);

    const second = new FakeWorker();
    const fresh = createRealController(second);
    const reloadedPrompt = createPwaUpdatePrompt(fresh.update, { environment: PROD });
    expect(reloadedPrompt.element.hidden).toBe(false);
    prompt.destroy();
    reloadedPrompt.destroy();
  });
});

describe('side-effect restrictions', () => {
  it('adds no fetch, XHR, WebSocket, storage or timer', () => {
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

    const fake = createFakeController(true);
    const prompt = createPwaUpdatePrompt(fake.controller, { environment: PROD });
    mount(prompt.element);
    prompt.element
      .querySelector<HTMLButtonElement>('[data-testid="pwa-update-apply"]')
      ?.click();
    prompt.element
      .querySelector<HTMLButtonElement>('[data-testid="pwa-update-dismiss"]')
      ?.click();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
    expect(webSocketSpy).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.clear).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    prompt.destroy();
  });
});
