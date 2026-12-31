/**
 * Shell-wide "new version ready" prompt (Issue #2111).
 *
 * The prompt is a normal, non-modal region in the shell flow: it never moves
 * focus, never traps the keyboard and only shows while the update controller
 * reports a waiting version in a production secure context. Its only actions
 * are the controller's `apply()` and `dismiss()`; it adds no request, storage
 * write or timer.
 */
import { query } from '../core/dom';
import type { PwaUpdateController } from './pwa-update';
import {
  actionsMarkup,
  buttonMarkup,
  liveRegionMarkup,
} from './page-shared';

/** Runtime build / browser facts that gate the prompt. */
export interface PwaUpdatePromptEnvironment {
  /** `import.meta.env.PROD` for the current build. */
  readonly isProd: boolean;
  /** `window.isSecureContext` for the current document. */
  readonly isSecureContext: boolean;
}

/** Text shown and announced while a new version waits. */
export const PWA_UPDATE_READY_MESSAGE = '新版本已就绪，刷新即可升级。';

/** Whether the prompt may appear in this environment. */
export function shouldShowPwaUpdatePrompt(environment: PwaUpdatePromptEnvironment): boolean {
  return environment.isProd && environment.isSecureContext;
}

/** Options of {@link createPwaUpdatePrompt}. */
export interface PwaUpdatePromptOptions {
  readonly environment: PwaUpdatePromptEnvironment;
}

/** Mounted prompt handle. */
export interface PwaUpdatePrompt {
  readonly element: HTMLElement;
  /** Unsubscribe from the controller and remove the prompt from the DOM. */
  destroy(): void;
}

/**
 * Build the prompt for one update controller.
 *
 * The element starts hidden and follows `controller.updateReady` through the
 * optional `subscribe` seam. Buttons are native `<button>` elements with
 * visible accessible names; the message is a polite live region. The element
 * carries a labelled `region` role, never `dialog` / `aria-modal`.
 */
export function createPwaUpdatePrompt(
  controller: PwaUpdateController,
  options: PwaUpdatePromptOptions,
): PwaUpdatePrompt {
  const allowed = shouldShowPwaUpdatePrompt(options.environment);
  const element = document.createElement('section');
  element.className = 'pwa-update';
  element.dataset.testid = 'pwa-update';
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', '应用更新');
  element.hidden = true;
  element.innerHTML = `
    ${liveRegionMarkup({
      role: 'status',
      className: 'pwa-update__text',
      testId: 'pwa-update-message',
      live: 'polite',
    })}
    ${actionsMarkup({
      className: 'pwa-update__actions',
      items: [
        buttonMarkup({
          content: '刷新升级',
          variant: 'primary',
          className: 'pwa-update__apply',
          testId: 'pwa-update-apply',
        }),
        buttonMarkup({
          content: '稍后',
          variant: 'ghost',
          className: 'pwa-update__dismiss',
          testId: 'pwa-update-dismiss',
        }),
      ],
    })}
  `;
  const message = query<HTMLElement>(element, '[data-testid="pwa-update-message"]');
  const applyButton = query<HTMLButtonElement>(element, '[data-testid="pwa-update-apply"]');
  const dismissButton = query<HTMLButtonElement>(element, '[data-testid="pwa-update-dismiss"]');

  const sync = (): void => {
    const ready = allowed && controller.updateReady;
    if (!ready) {
      element.hidden = true;
      message.textContent = '';
      return;
    }
    element.hidden = false;
    if (message.textContent !== PWA_UPDATE_READY_MESSAGE) {
      message.textContent = PWA_UPDATE_READY_MESSAGE;
    }
  };

  let unsubscribe: () => void = () => undefined;
  if (allowed) {
    applyButton.addEventListener('click', () => {
      if (applyButton.disabled) return;
      applyButton.disabled = true;
      controller.apply();
    });
    dismissButton.addEventListener('click', () => {
      controller.dismiss();
      // A controller without the optional subscribe seam never notifies, so
      // refresh the prompt state here; the subscribed path is idempotent.
      sync();
    });
    if (typeof controller.subscribe === 'function') {
      unsubscribe = controller.subscribe(sync);
    }
    sync();
  }

  return {
    element,
    destroy() {
      unsubscribe();
      element.remove();
    },
  };
}
