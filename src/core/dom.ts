/** Small DOM helpers used by the app shell and game views. */


export function query<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Expected element not found: ${selector}`);
  }
  return element;
}

export function setText(element: Element, text: string): void {
  element.textContent = text;
}

/** Escape trusted-but-not-injected strings before building HTML templates. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Return the ambient browser document, or `null` when this runtime has none.
 *
 * This is the single ambient lookup used by {@link resolveDocument} and the
 * download helper, so neither keeps its own `globalThis.document` probe.
 */
export function resolveAmbientDocument(): Document | null {
  const ambient = globalThis.document as Document | null | undefined;
  return ambient ?? null;
}

/**
 * Resolve an explicitly injected document, or fall back to the ambient one.
 * `message` is thrown when no browser document exists. Callers that validate
 * the candidate themselves can reuse this for the ambient lookup.
 */
export function resolveDocument(
  candidate: Document | undefined,
  message: string,
): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  const ambient = resolveAmbientDocument();
  if (ambient === null) {
    throw new Error(message);
  }
  return ambient;
}

/** True for an object exposing the small Document surface the app relies on. */
export function isDocumentCandidate(value: unknown): value is Document {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { createElement?: unknown }).createElement === 'function' &&
    typeof (value as { querySelector?: unknown }).querySelector === 'function'
  );
}

/**
 * Return an explicitly injected document, validating its surface, or the
 * ambient browser document.
 */
export function requireDocument(
  candidate: Document | undefined,
  missingMessage: string,
  invalidMessage = 'Expected a Document.',
): Document {
  if (candidate === undefined) {
    return resolveDocument(undefined, missingMessage);
  }
  if (!isDocumentCandidate(candidate)) {
    throw new TypeError(invalidMessage);
  }
  return candidate;
}
