/**
 * Shared "save report card" action ("保存战报").
 *
 * One {@link ReportCard} summary becomes a downloadable 1080 x 1440 PNG. The
 * action reuses the shared renderer (`exportReportCardPng`) and the shared
 * file-name rule (`reportCardPngFilename`), then hands the blob to the browser
 * through a temporary object URL and a synthetic `<a download>`. The URL is
 * released on the next macrotask, after WebKit/Firefox have had a chance to
 * start reading the blob, and exactly once.
 *
 * The action never reaches the network: it creates no fetch, XHR or WebSocket,
 * and it has no animation or `prefers-reduced-motion` dependency. Success and
 * failure are written as plain text into the caller's existing polite
 * announcer; when no announcer is supplied the action creates one hidden live
 * region of its own so the result is still announced.
 *
 * This is the only place a game obtains the action: the game hands in its
 * report summary and appends the returned element to its existing result action
 * group. The caller owns the summary's time label, produced once per finished
 * round with {@link formatReportTimeLabel}, so all five games share one format.
 */

import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_PLACEHOLDER,
  REPORT_CARD_WIDTH,
  reportCardPngFilename,
  type ReportCard,
  type ReportCardCanvasFactory,
} from '../share/report-card';
import { exportReportCardPng } from '../share/report-card-renderer';
import './report-save-action.css';

/** Visible text on the save button. */
const SAVE_ACTION_LABEL = '保存战报';

/** Accessible name explaining the downloaded file, so it is not just "save". */
const SAVE_ACTION_ARIA_LABEL = `保存战报：下载本局战报，生成 ${REPORT_CARD_WIDTH}×${REPORT_CARD_HEIGHT} PNG 图片`;

/** Live-region text after the PNG download has been triggered. */
const SAVE_SUCCESS_MESSAGE = '战报已保存';

/** Live-region text when the export or the download cannot start. */
const SAVE_FAILURE_MESSAGE = '战报保存失败，请重试';

/**
 * A local-time label format shared by every game.
 *
 * The label is exactly `YYYY-MM-DD HH:mm` in the browser's local time zone; it
 * reads only the supplied {@link Date}, so the same instant always produces the
 * same string on the same machine. An invalid date falls back to the report
 * card's own "unknown time" label instead of throwing.
 */
export function formatReportTimeLabel(date: Date): string {
  if (!Number.isFinite(date.getTime())) {
    return REPORT_CARD_PLACEHOLDER.timeLabel;
  }

  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

/** Injectable dependencies that keep the action deterministic in tests. */
export interface ReportSaveActionDependencies {
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /**
   * The caller's existing polite announcer. Success and failure text is
   * written there. When omitted, the action creates its own hidden live
   * region so the result is still announced.
   */
  readonly announcer?: HTMLElement | null;
  /** Clock used only in the PNG file name. Defaults to `Date.now`. */
  readonly now?: () => number;
  /** Offscreen canvas factory forwarded to the shared PNG renderer. */
  readonly createCanvas?: ReportCardCanvasFactory;
  /** Creates the temporary object URL. Defaults to `URL.createObjectURL`. */
  readonly createObjectURL?: (blob: Blob) => string;
  /** Releases the temporary object URL. Defaults to `URL.revokeObjectURL`. */
  readonly revokeObjectURL?: (url: string) => void;
}

/** The created action, ready to append to a result action group. */
export interface ReportSaveAction {
  /** Wrapper holding the button (and the fallback live region, if any). */
  readonly element: HTMLElement;
  /** Keyboard-focusable save button reusing the global `.button` style. */
  readonly button: HTMLButtonElement;
  /**
   * Export the card and trigger the download. Never rejects: failures are
   * announced through the live region and the button is restored.
   */
  save(): Promise<void>;
}

/** The document the action uses when no explicit one is injected. */
function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('保存战报需要在浏览器文档中创建');
  }
  return document;
}

/** Default offscreen-canvas factory, bound to the action's document. */
function documentCanvasFactory(
  document: Document,
): ReportCardCanvasFactory {
  return (width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };
}

function defaultCreateObjectURL(blob: Blob): string {
  return URL.createObjectURL(blob);
}

function defaultRevokeObjectURL(url: string): void {
  URL.revokeObjectURL(url);
}

/** Create the hidden polite live region used when the caller has none. */
function createStatusRegion(document: Document): HTMLElement {
  const status = document.createElement('p');
  status.className = 'report-save-action__status sr-only';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.dataset.testid = 'report-save-status';
  return status;
}

/**
 * Resolve the caller's announcer, creating a fallback live region when none was
 * supplied. `ownStatus` is the created region (or null when the caller's
 * element is used) so the caller only appends what it owns.
 */
function resolveAnnouncer(
  document: Document,
  provided: HTMLElement | null | undefined,
): { readonly announcer: HTMLElement; readonly ownStatus: HTMLElement | null } {
  if (provided !== undefined && provided !== null) {
    return { announcer: provided, ownStatus: null };
  }
  const ownStatus = createStatusRegion(document);
  return { announcer: ownStatus, ownStatus };
}

/**
 * Create the save action for one report summary.
 *
 * Clicking exports the card through the shared renderer, triggers a download
 * named by {@link reportCardPngFilename} and announces the result. While one
 * export is in flight the button is marked `aria-busy` and `aria-disabled`, and
 * a second click is ignored even when it is dispatched programmatically.
 */
export function createReportSaveAction(
  card: ReportCard,
  dependencies: ReportSaveActionDependencies = {},
): ReportSaveAction {
  const document = requireDocument(dependencies.document);
  const now = dependencies.now ?? Date.now;
  const createCanvas =
    dependencies.createCanvas ?? documentCanvasFactory(document);
  const createObjectURL =
    dependencies.createObjectURL ?? defaultCreateObjectURL;
  const revokeObjectURL =
    dependencies.revokeObjectURL ?? defaultRevokeObjectURL;

  const { announcer, ownStatus } = resolveAnnouncer(
    document,
    dependencies.announcer,
  );

  const element = document.createElement('div');
  element.className = 'report-save-action';
  element.dataset.testid = 'report-save-action';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button button--ghost report-save-action__button';
  button.textContent = SAVE_ACTION_LABEL;
  button.setAttribute('aria-label', SAVE_ACTION_ARIA_LABEL);
  button.dataset.testid = 'report-save-button';

  element.append(button);
  if (ownStatus !== null) {
    element.append(ownStatus);
  }

  /** True from the click until the export and download attempt settle. */
  let saving = false;

  function announce(message: string): void {
    try {
      announcer.textContent = message;
    } catch {
      // A caller-owned announcer must not turn a completed download into a
      // rejected `save()`; the file is already downloaded and the button is
      // restored by the outer finally.
    }
  }

  async function save(): Promise<void> {
    if (saving) {
      return;
    }

    saving = true;
    // `aria-disabled` (rather than the native `disabled`) keeps focus on the
    // button during the short PNG render; the `saving` guard is what actually
    // prevents a second export, including a synthetic second click.
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-disabled', 'true');

    try {
      const blob = await exportReportCardPng(card, { createCanvas });
      const filename = reportCardPngFilename(card, now());

      const anchor = document.createElement('a');
      anchor.download = filename;
      anchor.style.display = 'none';

      let url: string | null = null;
      try {
        url = createObjectURL(blob);
        anchor.href = url;
        (document.body ?? document.documentElement).append(anchor);
        anchor.click();
      } finally {
        if (url !== null) {
          // Defer until the current task ends: the browser may begin reading
          // the blob only after the synthetic click returns. Schedule the
          // release before removing the anchor so even a pathological
          // `remove()` failure cannot leak the object URL.
          const created = url;
          setTimeout(() => {
            try {
              revokeObjectURL(created);
            } catch {
              // Releasing is best effort and must not throw from a timer;
              // the URL is never reused after this point.
            }
          }, 0);
        }
        anchor.remove();
      }

      announce(SAVE_SUCCESS_MESSAGE);
    } catch {
      announce(SAVE_FAILURE_MESSAGE);
    } finally {
      saving = false;
      button.removeAttribute('aria-busy');
      button.removeAttribute('aria-disabled');
    }
  }

  button.addEventListener('click', () => {
    void save();
  });

  return { element, button, save };
}
