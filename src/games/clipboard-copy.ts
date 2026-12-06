/**
 * Shared clipboard copy handler ("复制到剪贴板").
 *
 * The report-link and challenge-settlement actions both announce a copy
 * attempt through a polite live region: a successful `writeText` says the link
 * was copied, while a missing Clipboard API, a synchronous throw or a rejected
 * promise reveals a manual-copy fallback. Both also need the same stale-result
 * guard, so a slow write from an earlier click cannot announce over a later
 * one (a late rejection re-showing the fallback after a newer success, or a
 * late success hiding it after a newer failure).
 *
 * This module owns only that flow. It never creates DOM nodes, never reads or
 * writes labels, classes or test ids, never reaches the network and never
 * throws to the caller: both callers keep their own markup, wording and
 * fallback UI and pass the callbacks that update it.
 */

/** Minimal Clipboard seam so unit tests need no real browser permission. */
export interface ClipboardTextWriter {
  writeText(text: string): Promise<void>;
}

/**
 * Resolve the clipboard for the current click, or `null` when it is
 * unavailable. Looking it up per click keeps a late-appearing
 * `navigator.clipboard` usable, exactly like reading it at click time.
 */
export type ClipboardLookup = () => ClipboardTextWriter | null;

/** Options for {@link createClipboardCopyHandler}. */
export interface ClipboardCopyHandlerOptions {
  /** Resolved once per click; `null` means the click must degrade. */
  readonly clipboard: ClipboardLookup;
  /** Exact text this handler writes, fixed when the handler is created. */
  readonly text: string;
  /** Called when the newest click wrote the text successfully. */
  readonly onCopied: () => void;
  /** Called when the newest click cannot write; callers show their fallback. */
  readonly onFallback: () => void;
}

/** A button click handler returned by {@link createClipboardCopyHandler}. */
export type ClipboardCopyHandler = () => void;

/**
 * Create the click handler shared by every copy-link action.
 *
 * Every call starts a new generation, so only the newest click may announce:
 * an older write that settles late is ignored instead of overwriting the
 * newer click's result. A `null` clipboard, a `writeText` that throws
 * synchronously (for example a permission error instead of a rejected promise)
 * and a rejecting `writeText` all report through `onFallback`; a resolving
 * write reports through `onCopied`. Rejections are always handled, so the
 * returned handler never leaves an unhandled rejection behind.
 */
export function createClipboardCopyHandler(
  options: ClipboardCopyHandlerOptions,
): ClipboardCopyHandler {
  const { clipboard, text, onCopied, onFallback } = options;

  /**
   * Click generation, so a slow write from an earlier click cannot announce
   * over a later one.
   */
  let generation = 0;

  return function copyToClipboard(): void {
    generation += 1;
    const attempt = generation;

    let writer: ClipboardTextWriter | null;
    try {
      writer = clipboard();
    } catch {
      // A clipboard lookup that throws means "unavailable", not a caller
      // error; degrade exactly like a missing clipboard.
      writer = null;
    }

    if (writer === null) {
      // Still the newest click unless the lookup itself re-entered the
      // handler; the guard keeps every announcement on the same rule.
      if (attempt === generation) {
        onFallback();
      }
      return;
    }

    let written: Promise<void>;
    try {
      written = Promise.resolve(writer.writeText(text));
    } catch {
      // A clipboard implementation may throw synchronously (for example a
      // permission error instead of a rejected promise); degrade the same way.
      if (attempt === generation) {
        onFallback();
      }
      return;
    }

    written.then(
      () => {
        if (attempt === generation) {
          onCopied();
        }
      },
      () => {
        if (attempt === generation) {
          onFallback();
        }
      },
    );
  };
}
