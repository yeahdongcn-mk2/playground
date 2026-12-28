import {
  createPwaUpdateController,
  type PwaUpdateController,
} from './pwa-update';
import type { PwaUpdatePromptEnvironment } from './pwa-update-prompt';

/**
 * Shell service-worker registration (Issue #871) and update wiring (#2110).
 *
 * The shell is installable only when the browser can use a service worker, so
 * registration is deliberately conservative: it runs in production builds on
 * a secure context with service-worker support, never in development, and
 * never blocks the first screen. A failed registration is only logged — an
 * offline cache is an enhancement, not a startup requirement.
 *
 * The registered worker is handed to the update controller, which observes
 * waiting versions and never applies one on its own. In production a waiting
 * version makes the shell show the 「新版本已就绪」 prompt; only the user's
 * 「刷新升级」 choice calls `apply()` to send the `PWA_SKIP_WAITING` message to
 * the waiting worker, which calls `skipWaiting()`, and reloads only the
 * current tab once. 「稍后」 (`dismiss()`) hides the prompt for this page
 * session only, and another tab that applies the shared worker does not reload
 * this page. A `cacheName` change remains the version signal; after upgrading,
 * the six games keep resumable saves, offline cold start does not regress, and
 * the update path adds no storage key or page request.
 */

/** Inputs of the side-effect-free registration decision. */
export interface PwaRegistrationEnvironment {
  /** `import.meta.env.PROD` for the current build. */
  readonly isProd: boolean;
  /** Whether `'serviceWorker' in navigator` holds in this browser. */
  readonly hasServiceWorker: boolean;
  /** `window.isSecureContext` for the current document. */
  readonly isSecureContext: boolean;
}

/**
 * Decide whether the shell may register `/sw.js`.
 *
 * Pure by contract: the caller assembles the three booleans, so tests never
 * need a browser and the module never reads `navigator` or `window` here.
 */
export function shouldRegisterPwa(environment: PwaRegistrationEnvironment): boolean {
  return environment.isProd && environment.hasServiceWorker && environment.isSecureContext;
}

/**
 * Assemble the registration decision from the real build and browser.
 *
 * Each probe is guarded so the shell still starts where an older browser or a
 * test environment lacks `navigator` / `window`; a missing API reads as
 * "cannot register" instead of throwing during import.
 */
function readEnvironment(): PwaRegistrationEnvironment {
  return {
    isProd: import.meta.env.PROD,
    hasServiceWorker: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    isSecureContext: typeof window !== 'undefined' && window.isSecureContext === true,
  };
}

/**
 * Read the build / browser facts that gate the shell update prompt.
 *
 * Kept beside the registration decision so production and tests share the
 * same `import.meta.env.PROD` / secure-context probes; a missing `window`
 * reads as "not secure", which keeps the prompt hidden instead of throwing.
 */
export function readPwaUpdatePromptEnvironment(): PwaUpdatePromptEnvironment {
  return {
    isProd: import.meta.env.PROD,
    isSecureContext: typeof window !== 'undefined' && window.isSecureContext === true,
  };
}

/**
 * Register the generated service worker next to the current document.
 *
 * The path is deliberately relative: the site runs from `/` locally and from
 * `/playground/` on GitHub Pages, the router is hash-based so the document
 * pathname never moves, and a root-absolute `/sw.js` would escape the deployed
 * base. `./sw.js` resolves to `<base>sw.js` in both cases and keeps the worker
 * scope at the deployment base.
 *
 * The returned promise always resolves: a rejected or synchronously throwing
 * `register` is caught and logged, and a non-matching environment returns
 * before touching the service-worker API. On success it resolves to the update
 * controller wired to that registration, or `null` when registration did not
 * run. `main.ts` intentionally does not await this, so a slow registration
 * cannot delay the first paint.
 */
export async function registerPwa(): Promise<PwaUpdateController | null> {
  const enabled = shouldRegisterPwa(readEnvironment());
  if (!enabled) {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('./sw.js');
    return createPwaUpdateController({
      enabled,
      registration,
      container: navigator.serviceWorker,
      reload: () => window.location.reload(),
    });
  } catch (error) {
    console.warn('[pwa] service worker registration failed; continuing without it.', error);
    return null;
  }
}
