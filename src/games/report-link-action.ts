/**
 * Shared, degradable "copy report link" action ("复制战报链接").
 *
 * One {@link ReportCard} summary becomes the canonical
 * `#/report/<game>/<code>` deep link (see `src/share/report-link.ts`), made
 * absolute against the current page path. Clicking prefers the Clipboard API;
 * when `navigator.clipboard.writeText` is missing or rejects, the action
 * reveals a read-only input holding the whole link and selects it, so the
 * player can copy manually. Neither path throws and neither reaches the
 * network.
 *
 * This is the only place a game obtains the action: the game hands in its
 * report summary and appends the returned element to its existing result
 * action group. The URL encoding itself is never copied into a game module.
 */

import type { ReportCard } from '../share/report-card';
import { encodeReportLink, reportHref } from '../share/report-link';
import './report-link-action.css';

/** Visible text on the copy button. */
export const REPORT_LINK_ACTION_LABEL = '复制战报链接';

/** Accessible name explaining what the button does. */
export const REPORT_LINK_ACTION_ARIA_LABEL = '复制本局战报链接，可粘贴分享';

/** Accessible name for the manual-copy fallback field. */
export const REPORT_LINK_ACTION_FALLBACK_ARIA_LABEL = '战报链接，可全选后复制';

/** Live-region text after a successful clipboard write. */
export const REPORT_LINK_ACTION_COPIED_MESSAGE = '战报链接已复制';

/** Live-region text after the clipboard is unavailable or rejects. */
export const REPORT_LINK_ACTION_FALLBACK_MESSAGE =
  '剪贴板不可用，已为你选中链接，请手动复制';

/** Minimal Clipboard seam so unit tests need no real browser permission. */
export interface ReportLinkClipboard {
  writeText(text: string): Promise<void>;
}

/** Options for {@link reportLinkUrl}. */
export interface ReportLinkUrlOptions {
  /** Document whose page path is used. Defaults to the global document. */
  readonly document?: Document;
  /**
   * Absolute page URL used instead of `document.baseURI`. The current query
   * and hash are dropped, just like the document-derived path.
   */
  readonly baseUrl?: string;
}

/** Injectable dependencies for the action factory. */
export interface ReportLinkActionDependencies {
  /**
   * Clipboard to write to. Omit to use the document's
   * `navigator.clipboard`; pass `null` to exercise the fallback path.
   */
  readonly clipboard?: ReportLinkClipboard | null;
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /** Absolute page URL override, mainly for deterministic tests. */
  readonly baseUrl?: string;
}

/** The created action, ready to append to a result action group. */
export interface ReportLinkAction {
  /** Wrapper holding the button, the fallback field and the live region. */
  readonly element: HTMLElement;
  /** Keyboard-focusable copy button reusing the global `.button` style. */
  readonly button: HTMLButtonElement;
  /** Read-only link field, hidden until the clipboard is unavailable. */
  readonly fallbackInput: HTMLInputElement;
  /** Polite live region that announces success and fallback. */
  readonly status: HTMLElement;
  /** The absolute report URL this action copies. */
  readonly link: string;
}

/** The document the action uses when no explicit one is injected. */
function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('复制战报链接需要在浏览器文档中创建');
  }
  return document;
}

/**
 * Build the absolute report URL for one summary.
 *
 * The link keeps the current page path (origin + pathname, honouring
 * `document.baseURI`) and appends the canonical `#/report/<game>/<code>`
 * hash. The current query and hash are dropped so a copied link never carries
 * a game's transient `?debug=` state or its old route.
 */
export function reportLinkUrl(
  card: ReportCard,
  options: ReportLinkUrlOptions = {},
): string {
  const document = requireDocument(options.document);
  const base = new URL(options.baseUrl ?? document.baseURI);
  base.search = '';
  base.hash = '';
  const href = reportHref(card.gameId, encodeReportLink(card));
  return `${base.href}${href}`;
}

/** Read the document's Clipboard implementation, or `null` when absent. */
function documentClipboard(document: Document): ReportLinkClipboard | null {
  const navigator = document.defaultView?.navigator ?? globalThis.navigator;
  const clipboard = navigator?.clipboard;
  if (
    clipboard === undefined ||
    typeof clipboard.writeText !== 'function'
  ) {
    return null;
  }
  return clipboard;
}

/**
 * Create the copy action for one report summary.
 *
 * The summary is encoded immediately, so an invalid card fails fast at the
 * call site instead of producing a link that the report page would reject.
 * Clipboard failures never throw: they reveal and select the fallback field
 * and announce the reason through the polite live region.
 */
export function createReportLinkAction(
  card: ReportCard,
  dependencies: ReportLinkActionDependencies = {},
): ReportLinkAction {
  const document = requireDocument(dependencies.document);
  const link = reportLinkUrl(card, {
    document,
    baseUrl: dependencies.baseUrl,
  });

  const element = document.createElement('div');
  element.className = 'report-link-action';
  element.dataset.testid = 'report-link-action';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button button--ghost report-link-action__button';
  button.textContent = REPORT_LINK_ACTION_LABEL;
  button.setAttribute('aria-label', REPORT_LINK_ACTION_ARIA_LABEL);
  button.dataset.testid = 'report-link-copy';

  const fallbackInput = document.createElement('input');
  fallbackInput.type = 'text';
  fallbackInput.readOnly = true;
  fallbackInput.className = 'report-link-action__fallback';
  fallbackInput.value = link;
  fallbackInput.hidden = true;
  fallbackInput.setAttribute('aria-label', REPORT_LINK_ACTION_FALLBACK_ARIA_LABEL);
  fallbackInput.dataset.testid = 'report-link-fallback';

  const status = document.createElement('p');
  status.className = 'report-link-action__status sr-only';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.dataset.testid = 'report-link-status';

  function announce(message: string): void {
    status.textContent = message;
  }

  function showFallback(): void {
    fallbackInput.hidden = false;
    fallbackInput.value = link;
    fallbackInput.focus();
    fallbackInput.select();
    announce(REPORT_LINK_ACTION_FALLBACK_MESSAGE);
  }

  function announceCopied(): void {
    fallbackInput.hidden = true;
    announce(REPORT_LINK_ACTION_COPIED_MESSAGE);
  }

  function clipboardForClick(): ReportLinkClipboard | null {
    if (dependencies.clipboard !== undefined) {
      return dependencies.clipboard;
    }
    return documentClipboard(document);
  }

  function attemptCopy(): void {
    const clipboard = clipboardForClick();
    if (clipboard === null) {
      showFallback();
      return;
    }

    let written: Promise<void>;
    try {
      written = Promise.resolve(clipboard.writeText(link));
    } catch {
      // A clipboard implementation may throw synchronously (for example a
      // permission error instead of a rejected promise); degrade the same way.
      showFallback();
      return;
    }

    written.then(announceCopied, showFallback);
  }

  button.addEventListener('click', attemptCopy);

  element.append(button, fallbackInput, status);

  return { element, button, fallbackInput, status, link };
}

/**
 * Bind the injectable dependencies once and return a per-summary factory.
 *
 * Game views can hold one factory and call it on each finished round without
 * threading clipboard or document through every call; tests pass a fake
 * clipboard and document here once.
 */
export function createReportLinkActionFactory(
  dependencies: ReportLinkActionDependencies = {},
): (card: ReportCard) => ReportLinkAction {
  return (card) => createReportLinkAction(card, dependencies);
}
