/**
 * Shell service-worker registration (Issue #871).
 *
 * The shell is installable only when the browser can use a service worker, so
 * registration is deliberately conservative: it runs in production builds on
 * a secure context with service-worker support, never in development, and
 * never blocks the first screen. A failed registration is only logged — an
 * offline cache is an enhancement, not a startup requirement.
 *
 * Update semantics stay with the generated worker: this module never calls
 * `skipWaiting`, never reloads the page and never shows a refresh prompt. A new
 * version activates after every old page has been closed, as the service
 * worker template documents.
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
 * before touching the service-worker API. `main.ts` intentionally does not
 * await this, so a slow registration cannot delay the first paint.
 */
export async function registerPwa(): Promise<void> {
  if (!shouldRegisterPwa(readEnvironment())) {
    return;
  }

  try {
    await navigator.serviceWorker.register('./sw.js');
  } catch (error) {
    console.warn('[pwa] service worker registration failed; continuing without it.', error);
  }
}
