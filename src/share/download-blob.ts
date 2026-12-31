/**
 * Shared Blob download wiring.
 *
 * Three call sites used to carry the same sequence by hand: turn a `Blob` into
 * an object URL, put that URL on a hidden `<a download>`, append the anchor,
 * click it, remove the anchor and release the URL. Every copy also had to
 * remember that the release must wait for the next macrotask: Firefox and
 * WebKit may begin reading the blob only after the synthetic click returns, so
 * revoking inline can cancel the download or leave an empty file.
 *
 * This module owns that sequence once. Everything external is injectable:
 * {@link DownloadBlobOptions} accepts the document and both `URL` methods, and
 * each explicit value (including `null`) wins over the browser global. Passing
 * `null` makes the corresponding seam unavailable, so a caller that has
 * already resolved `URL.createObjectURL` from a test double can still test the
 * failure path deterministically.
 *
 * The helper is synchronous. It throws when a seam is missing or when creating,
 * mounting or clicking the anchor fails; callers catch that error and keep
 * their own user-facing failure wording. Cleanup is unconditional in
 * `finally`: the anchor is removed best-effort and the object URL is released
 * exactly once on the next task, with a throwing release swallowed because it
 * happens after the download has already been reported as started.
 */

import { resolveAmbientDocument } from '../core/dom';

/** Options for {@link downloadBlob}. */
export interface DownloadBlobOptions {
  /** Document that owns the synthetic anchor; defaults to the global one. */
  readonly document?: Document | null;
  /** Object-URL factory; defaults to `URL.createObjectURL`. */
  readonly createObjectURL?: ((blob: Blob) => string) | null;
  /** Object-URL release; defaults to `URL.revokeObjectURL`. */
  readonly revokeObjectURL?: ((url: string) => void) | null;
}

/** The document to receive the anchor, or `null` when there is no DOM. */
function resolveDownloadDocument(
  options: DownloadBlobOptions,
): Document | null {
  if (options.document !== undefined) {
    return options.document;
  }
  return resolveAmbientDocument();
}

/** The object-URL factory to use, or `null` when the browser lacks one. */
function resolveCreateObjectURL(
  options: DownloadBlobOptions,
): ((blob: Blob) => string) | null {
  if (options.createObjectURL !== undefined) {
    return options.createObjectURL;
  }
  const url = globalThis.URL;
  if (typeof url?.createObjectURL !== 'function') {
    return null;
  }
  return (blob) => url.createObjectURL(blob);
}

/** The object-URL release to use, or `null` when the browser lacks one. */
function resolveRevokeObjectURL(
  options: DownloadBlobOptions,
): ((url: string) => void) | null {
  if (options.revokeObjectURL !== undefined) {
    return options.revokeObjectURL;
  }
  const url = globalThis.URL;
  if (typeof url?.revokeObjectURL !== 'function') {
    return null;
  }
  return (objectUrl) => url.revokeObjectURL(objectUrl);
}

/**
 * Release an object URL on the next task.
 *
 * The timer callback swallows a failed release: the download has already been
 * triggered and the URL is never reused, so a throwing teardown must not turn
 * a successful click into an unhandled error.
 */
function scheduleObjectUrlRelease(
  revokeObjectURL: (url: string) => void,
  objectUrl: string,
): void {
  setTimeout(() => {
    try {
      revokeObjectURL(objectUrl);
    } catch {
      // Releasing is best effort and must not surface after a download.
    }
  }, 0);
}

/** The element that receives the anchor, or `null` for a detached document. */
function resolveMountTarget(documentSeam: Document): HTMLElement | null {
  const body: HTMLElement | null = documentSeam.body;
  if (body !== null) {
    return body;
  }
  const root: HTMLElement | null = documentSeam.documentElement;
  return root ?? null;
}

/**
 * Download `blob` as `filename` through a synthetic `<a download>`.
 *
 * The document, object-URL factory and release are taken from `options` when
 * present, otherwise from the browser globals. Every seam is validated before
 * anything is created, so a missing or explicitly `null` document / URL method
 * throws without leaving an anchor or an object URL behind.
 *
 * On success the object URL is written to a hidden anchor, the anchor is
 * appended and clicked, and the object URL is released on the next macrotask.
 * In every outcome after URL creation, `finally` schedules that release and
 * removes the anchor best-effort; a throwing `click()` is rethrown unchanged
 * after cleanup so callers can report their own failure message.
 */
export function downloadBlob(
  blob: Blob,
  filename: string,
  options: DownloadBlobOptions = {},
): void {
  const documentSeam = resolveDownloadDocument(options);
  const createObjectURL = resolveCreateObjectURL(options);
  const revokeObjectURL = resolveRevokeObjectURL(options);

  if (documentSeam === null) {
    throw new Error('downloadBlob: a document is required.');
  }
  if (createObjectURL === null) {
    throw new Error('downloadBlob: URL.createObjectURL is unavailable.');
  }
  if (revokeObjectURL === null) {
    throw new Error('downloadBlob: URL.revokeObjectURL is unavailable.');
  }

  const objectUrl = createObjectURL(blob);
  let anchor: HTMLAnchorElement | null = null;

  try {
    const mountTarget = resolveMountTarget(documentSeam);
    if (mountTarget === null) {
      throw new Error(
        'downloadBlob: the document has no body or documentElement.',
      );
    }

    anchor = documentSeam.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    mountTarget.append(anchor);
    anchor.click();
  } finally {
    // Schedule the release before dropping the anchor: even a pathological
    // `remove()` failure must not leak the object URL. Deferring it to the next
    // macrotask matches the browser behaviour the callers depend on.
    scheduleObjectUrlRelease(revokeObjectURL, objectUrl);
    try {
      anchor?.remove();
    } catch {
      // Best effort: a detached anchor does not change the download outcome.
    }
  }
}
