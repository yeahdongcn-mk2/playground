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
  const ambient = globalThis.document as Document | null | undefined;
  if (ambient === undefined || ambient === null) {
    throw new Error(message);
  }
  return ambient;
}
