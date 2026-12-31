/**
 * Shared keyboard and focus helpers for in-page confirmation surfaces.
 *
 * Page confirmations come in two shapes: a full-screen layer mounted into the
 * body (`save-import`) and an inline panel inside the page (`ghosts` and
 * `settings`). Both share the same accessibility contract, kept here so no
 * page grows its own copy:
 *
 * - focusable controls are collected in DOM order with one selector;
 * - a full-screen layer snapshots every other top-level body node's `inert`
 *   value and restores it byte-for-byte when it closes;
 * - Tab / Shift+Tab cycle inside the layer, pulling focus back if it escaped;
 * - a document-level Escape listener closes only while the surface is open;
 * - focus returns to a still-connected element, best-effort and without
 *   scrolling the page.
 *
 * Every helper takes the injected `Document` explicitly, so tests can drive a
 * separate document. Element types are resolved from the injected document's
 * realm first; when it has no `defaultView` (such as a document created with
 * `document.implementation.createHTMLDocument()`), `asHtmlElement` falls back
 * to the host global `HTMLElement` rather than reaching for it by default.
 */

/**
 * One background node's original `inert` state, restored when a layer closes.
 *
 * `value` is `null` when the node had no `inert` attribute, so closing can tell
 * "never inert" apart from `inert=""` and restore either exactly.
 */
export interface InertSnapshot {
  readonly node: Element;
  readonly value: string | null;
}

/** Controls that can take keyboard focus, in DOM order. */
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Every focusable control inside `root`, in DOM order. */
export function focusableControls(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/**
 * Make every top-level child of `host` except `overlay` inert.
 *
 * The screen behind a modal must not stay keyboard- or screen-reader-reachable,
 * so the app root (`#app` in production) is removed from the accessibility tree
 * while the confirmation is open. Each node's previous `inert` value is kept so
 * {@link restoreBackground} can put it back byte-for-byte.
 */
export function inertBackground(
  host: Element,
  overlay: Element,
): InertSnapshot[] {
  const snapshots: InertSnapshot[] = [];
  for (const node of Array.from(host.children)) {
    if (node === overlay) {
      continue;
    }
    snapshots.push({ node, value: node.getAttribute('inert') });
    node.setAttribute('inert', '');
  }
  return snapshots;
}

/** Restore each recorded background node's exact previous `inert` state. */
export function restoreBackground(snapshots: readonly InertSnapshot[]): void {
  for (const { node, value } of snapshots) {
    if (value === null) {
      node.removeAttribute('inert');
    } else {
      node.setAttribute('inert', value);
    }
  }
}

/** The HTML element behind a retrieved `Element`, using the injected realm. */
function asHtmlElement(doc: Document, value: Element | null): HTMLElement | null {
  if (value === null) {
    return null;
  }
  const HtmlElementCtor = doc.defaultView?.HTMLElement ?? HTMLElement;
  return value instanceof HtmlElementCtor ? value : null;
}

/**
 * Handle one Tab keydown by moving focus to the next control in `container`.
 *
 * Focus wraps in both directions. When focus is outside the container the
 * next Tab pulls it to the first (or last, for Shift+Tab) control, so a page
 * behind an overlay can never keep it. With no controls at all the key is
 * still consumed so focus cannot escape to the page behind.
 */
export function cycleFocus(
  doc: Document,
  container: HTMLElement,
  event: KeyboardEvent,
): void {
  const controls = focusableControls(container);
  if (controls.length === 0) {
    event.preventDefault();
    return;
  }
  const active = asHtmlElement(doc, doc.activeElement);
  const current = active === null ? -1 : controls.indexOf(active);
  const next =
    current === -1
      ? event.shiftKey
        ? controls.length - 1
        : 0
      : (current + (event.shiftKey ? -1 : 1) + controls.length) %
        controls.length;
  event.preventDefault();
  controls[next]?.focus();
}

/**
 * Focus `target` when it is still in the document, best-effort.
 *
 * Returns whether focus was attempted successfully. A focus call that throws
 * (for example a hostile element in a test seam) is swallowed so closing a
 * destructive confirmation can never fail because of focus restoration.
 */
export function focusIfConnected(
  target: Element | null | undefined,
  preventScroll = true,
): boolean {
  if (target === null || target === undefined || !target.isConnected) {
    return false;
  }
  try {
    (target as HTMLElement).focus({ preventScroll });
    return true;
  } catch {
    return false;
  }
}

/** Options for {@link bindModalKeyboard}. */
export interface ModalKeyboardOptions {
  /** Document that receives the single `keydown` listener. */
  readonly document: Document;
  /**
   * Optional open-state predicate. While it returns `false` every key is
   * ignored and Escape's default is not prevented.
   */
  readonly isOpen?: () => boolean;
  /** Called on Escape after its default is prevented. */
  readonly onEscape?: () => void;
  /**
   * Container whose controls Tab / Shift+Tab cycle through. When omitted, Tab
   * is left to the browser (in-page panels keep their natural order).
   */
  readonly trapFocusIn?: () => HTMLElement | null;
}

/**
 * Bind one document-level `keydown` listener for Escape and optional Tab
 * focus trapping. Returns an idempotent unbind function.
 */
export function bindModalKeyboard(options: ModalKeyboardOptions): () => void {
  const { document: doc, isOpen, onEscape, trapFocusIn } = options;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isOpen !== undefined && !isOpen()) {
      return;
    }
    if (event.key === 'Escape') {
      if (onEscape === undefined) {
        return;
      }
      event.preventDefault();
      onEscape();
      return;
    }
    if (event.key !== 'Tab' || trapFocusIn === undefined) {
      return;
    }
    const container = trapFocusIn();
    if (container === null) {
      return;
    }
    cycleFocus(doc, container, event);
  };
  doc.addEventListener('keydown', onKeyDown);
  let bound = true;
  return () => {
    if (!bound) {
      return;
    }
    bound = false;
    doc.removeEventListener('keydown', onKeyDown);
  };
}

/** Options for {@link bindEscapeClose}. */
export interface EscapeCloseOptions {
  /** Document that receives the `keydown` listener. */
  readonly document: Document;
  /** Whether the confirmation is currently open. */
  readonly isOpen: () => boolean;
  /** Closes the confirmation after Escape's default is prevented. */
  readonly onClose: () => void;
}

/**
 * Bind only the Escape-to-close half of {@link bindModalKeyboard}, for inline
 * confirmation panels that do not trap Tab.
 */
export function bindEscapeClose(options: EscapeCloseOptions): () => void {
  return bindModalKeyboard({
    document: options.document,
    isOpen: options.isOpen,
    onEscape: options.onClose,
  });
}
