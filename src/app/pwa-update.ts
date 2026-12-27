/**
 * Shell PWA update controller (Issue #2110 / #2112).
 *
 * The controller only observes the registration it is given: it never applies
 * an update on its own, never opens a request, never writes storage and never
 * schedules a timer. `apply()` sends the agreed #2109 message to the waiting
 * worker and reloads once after `controllerchange`; `dismiss()` hides the
 * prompt for this page session only. When another tab applies the shared
 * waiting worker, this page exits the waiting state on `controllerchange` or
 * when the waiting worker stops waiting, hides the prompt and notifies
 * subscribers without reloading. Discovery failures stay silent so the first
 * screen is never blocked.
 */

/** The exact message the generated worker accepts to activate early. */
export const PWA_SKIP_WAITING_MESSAGE = { type: 'PWA_SKIP_WAITING' } as const;

/** Minimal worker surface the controller reads and posts to. */
export interface PwaUpdateWorker {
  readonly state?: string;
  postMessage(message: { readonly type: 'PWA_SKIP_WAITING' }): void;
  addEventListener?(type: 'statechange', listener: () => void): void;
}

/** Minimal registration surface: waiting, installing and `updatefound`. */
export interface PwaUpdateRegistration {
  readonly waiting: PwaUpdateWorker | null;
  readonly installing: PwaUpdateWorker | null;
  addEventListener?(type: 'updatefound', listener: () => void): void;
}

/** Minimal service-worker container surface: controller and `controllerchange`. */
export interface PwaUpdateContainer {
  readonly controller: unknown | null;
  addEventListener?(type: 'controllerchange', listener: () => void): void;
}

/** Injected dependencies of the controller. */
export interface PwaUpdateOptions {
  /** `shouldRegisterPwa(...)` for the current build and browser. */
  readonly enabled: boolean;
  readonly registration: PwaUpdateRegistration;
  readonly container: PwaUpdateContainer;
  readonly reload: () => void;
}

/** Stable state and the only two actions the shell may expose. */
export interface PwaUpdateController {
  /** Whether a waiting worker exists and this version is not dismissed. */
  readonly updateReady: boolean;
  /** Ask the waiting worker to activate; reload once after `controllerchange`. */
  apply(): void;
  /** Hide the current prompt for this page session only. */
  dismiss(): void;
  /**
   * Observe read-only `updateReady` changes; returns an unsubscribe function.
   * Optional so existing controller-shaped fakes stay valid; the controller
   * built here always provides it.
   */
  subscribe?(listener: () => void): () => void;
}

/** Run an update-discovery step without letting it escape or block the page. */
function attempt(action: () => void): void {
  try {
    action();
  } catch {
    // Update discovery is an enhancement; failures stay silent.
  }
}

/** States in which a worker can no longer be applied as the waiting version. */
function hasStoppedWaiting(state: string | undefined): boolean {
  return state === 'activating' || state === 'activated' || state === 'redundant';
}

/**
 * Build a controller over injected registration, container and reload seams.
 *
 * When `enabled` is false (or `shouldRegisterPwa` is false at the caller), the
 * returned controller stays inert: it reads no registration, attaches no
 * listener and ignores `apply()` / `dismiss()`.
 */
export function createPwaUpdateController(options: PwaUpdateOptions): PwaUpdateController {
  let waitingWorker: PwaUpdateWorker | null = null;
  let dismissed = false;
  let applied = false;
  let listening = false;
  let reloaded = false;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of Array.from(listeners)) attempt(listener);
  };

  const clearWaiting = () => {
    const wasReady = waitingWorker !== null && !dismissed;
    waitingWorker = null;
    dismissed = false;
    if (wasReady) notify();
  };

  const onControllerChange = () => {
    // The shared waiting worker activated — either through this tab's
    // `apply()` or through another tab. The waiting state is over in both
    // cases, but only the tab that called `apply()` reloads.
    clearWaiting();
    if (!applied || reloaded) return;
    reloaded = true;
    attempt(() => options.reload());
  };

  const listenForControllerChange = () => {
    if (listening) return;
    listening = true;
    attempt(() =>
      options.container.addEventListener?.('controllerchange', onControllerChange),
    );
  };

  const onInstalled = (worker: PwaUpdateWorker) => {
    attempt(() => {
      // First install: there is no controller yet, so this is not an update.
      if (options.container.controller === null || options.container.controller === undefined) {
        return;
      }
      if (waitingWorker === worker) return;
      waitingWorker = worker;
      dismissed = false;
      listenForControllerChange();
      notify();
    });
  };

  const onWorkerStateChange = (worker: PwaUpdateWorker) => {
    if (worker.state === 'installed') {
      onInstalled(worker);
      return;
    }
    if (worker === waitingWorker && hasStoppedWaiting(worker.state)) clearWaiting();
  };

  const attachStateListener = (worker: PwaUpdateWorker) => {
    attempt(() =>
      worker.addEventListener?.('statechange', () => {
        attempt(() => onWorkerStateChange(worker));
      }),
    );
  };

  const observeWorker = (worker: PwaUpdateWorker) => {
    attachStateListener(worker);
    if (worker.state === 'installed') onInstalled(worker);
  };

  const controller: PwaUpdateController = {
    get updateReady() {
      return waitingWorker !== null && !dismissed;
    },
    apply() {
      const worker = waitingWorker;
      if (!options.enabled || worker === null || applied) return;
      applied = true;
      attempt(() => {
        listenForControllerChange();
        worker.postMessage(PWA_SKIP_WAITING_MESSAGE);
      });
    },
    dismiss() {
      if (!options.enabled || waitingWorker === null || dismissed) return;
      dismissed = true;
      notify();
    },
    subscribe(listener) {
      if (!options.enabled) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  if (!options.enabled) return controller;

  attempt(() => {
    const waiting = options.registration.waiting;
    if (waiting !== null && waiting !== undefined) {
      waitingWorker = waiting;
      listenForControllerChange();
      attachStateListener(waiting);
    }
  });
  attempt(() =>
    options.registration.addEventListener?.('updatefound', () => {
      attempt(() => {
        const installing = options.registration.installing;
        if (installing !== null && installing !== undefined) observeWorker(installing);
      });
    }),
  );

  return controller;
}
