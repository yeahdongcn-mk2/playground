/**
 * Save-file export for the `#/records` page ("导出存档").
 *
 * This module turns the pure save-file contract in `src/share/save-file.ts`
 * into a browser download. It does not duplicate any validation or
 * serialization: {@link exportSaveFile} produces the exact JSON text, and this
 * module only names the file, wraps the text in a JSON `Blob` and clicks a
 * synthetic `<a download>`. The temporary object URL is released on the next
 * task after the click, so a browser that only starts reading the blob once
 * the click returns still gets the bytes; nothing is left behind.
 *
 * Everything external is injected: the storage object, the clock (or the
 * exported timestamp), the document and the two `URL` methods. That keeps the
 * module unit-testable without a real browser and lets the page pass
 * `localStorage` and the browser globals explicitly. Defaults still fall back
 * to the browser globals so a plain call works in a real page.
 *
 * The module never writes a storage key, never reads `localStorage` on its own
 * for an export, and never touches the network (`fetch`, XHR or WebSocket).
 * {@link probeSaveStorage} is the only helper that touches the ambient
 * `localStorage`, and it performs reads only, for the page to decide whether
 * the export button can be enabled.
 */

import {
  SAVE_FILE_FORMAT,
  exportSaveFile,
  type SaveFileErrorCode,
  type SaveFileStorage,
} from '../share/save-file';

/** MIME type of the downloaded save file. */
export const SAVE_EXPORT_MIME = 'application/json';

/**
 * Why an export could not be prepared.
 *
 * Save-contract failures keep their original {@link SaveFileErrorCode};
 * `download-unavailable` covers a missing DOM/URL seam or a browser that
 * refused to start the download.
 */
export type SaveExportErrorCode = SaveFileErrorCode | 'download-unavailable';

/** A failed export; `reason` is always non-empty and user-presentable. */
export interface SaveExportFailure {
  readonly ok: false;
  readonly code: SaveExportErrorCode;
  readonly reason: string;
}

/** A successfully triggered download. */
export interface SaveExportSuccess {
  readonly ok: true;
  /** Exact `download` attribute written to the synthetic anchor. */
  readonly filename: string;
  /** Number of `playground:v1:` keys carried by the file. */
  readonly keyCount: number;
  /** Timestamp serialized into the save file. */
  readonly exportedAt: number;
}

/** Discriminated outcome of {@link exportCurrentSave}. */
export type SaveExportResult = SaveExportSuccess | SaveExportFailure;

/**
 * Read-only storage availability, for disabling the export button.
 *
 * `reason` is non-empty exactly when `available` is false.
 */
export type SaveStorageProbe =
  | { readonly available: true; readonly storage: SaveFileStorage }
  | {
      readonly available: false;
      readonly storage: null;
      readonly reason: string;
    };

/** Optional seams for {@link exportCurrentSave}. */
export interface SaveExportOptions {
  /** Explicit export timestamp; takes precedence over {@link now}. */
  readonly exportedAt?: number;
  /** Injected clock, used when {@link exportedAt} is omitted. */
  readonly now?: () => number;
  /** Document that receives the synthetic anchor; defaults to the global. */
  readonly document?: Document | null;
  /** Object-URL factory; defaults to the browser global. */
  readonly createObjectURL?: ((blob: Blob) => string) | null;
  /** Object-URL release; defaults to the browser global. */
  readonly revokeObjectURL?: ((url: string) => void) | null;
}

function failure(
  code: SaveExportErrorCode,
  reason: string,
): SaveExportFailure {
  return { ok: false, code, reason };
}

/** Two-digit decimal, so month/day/hour/minute/second always pad. */
function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Build the local-time download name for one export timestamp.
 *
 * The name is `playground-arcade-save-YYYYMMDD-HHMMSS.json`, where every
 * component comes from the local clock and month, day, hour, minute and second
 * are zero-padded. The prefix is the shared {@link SAVE_FILE_FORMAT} marker, so
 * the file name and the JSON header cannot drift apart.
 *
 * A non-finite or out-of-range timestamp throws, because it cannot name a real
 * local instant; {@link exportCurrentSave} validates first and reports that as
 * a failure instead of letting it escape.
 */
export function saveFileName(exportedAt: number): string {
  if (!Number.isFinite(exportedAt)) {
    throw new TypeError('exportedAt must be a finite timestamp.');
  }
  const date = new Date(exportedAt);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('exportedAt is outside the representable date range.');
  }

  const year = String(date.getFullYear()).padStart(4, '0');
  const stamp =
    `${year}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
    `-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
  return `${SAVE_FILE_FORMAT}-${stamp}.json`;
}

/** The document to receive the anchor, or `null` when there is no DOM. */
function resolveDocument(options: SaveExportOptions): Document | null {
  if (options.document !== undefined) {
    return options.document;
  }
  return typeof globalThis.document === 'undefined'
    ? null
    : globalThis.document;
}

/** The object-URL factory to use, or `null` when the browser lacks one. */
function resolveCreateObjectURL(
  options: SaveExportOptions,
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
  options: SaveExportOptions,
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
 * Release a download object URL on the next task.
 *
 * A synthetic click only starts the download: Firefox and WebKit may begin
 * reading the blob after it returns, so revoking inline can cancel the
 * download or produce an empty file. This mirrors the deferred release in
 * `src/games/zhen-sha/settlement.ts` and `src/games/report-save-action.ts`.
 * The timer callback swallows a failed release, because the export has already
 * been reported as started and the URL is never reused.
 */
function scheduleObjectUrlRelease(
  revokeObjectURL: (url: string) => void,
  objectUrl: string,
): void {
  setTimeout(() => {
    try {
      revokeObjectURL(objectUrl);
    } catch {
      // A failed release must not surface after a successful export.
    }
  }, 0);
}

/**
 * Resolve the storage to probe.
 *
 * An explicit argument wins, including `null`. Without one, the ambient
 * `localStorage` is used when it exists; accessing it can itself throw (for
 * example in a blocked third-party frame), which is reported as unavailable.
 */
function resolveStorage(
  storage: SaveFileStorage | null | undefined,
): SaveFileStorage | null {
  if (storage !== undefined) {
    return storage;
  }
  try {
    return typeof globalThis.localStorage === 'undefined'
      ? null
      : globalThis.localStorage;
  } catch {
    return null;
  }
}

/**
 * Probe whether saved data can be read, without writing anything.
 *
 * Pass the browser `localStorage` (or an equivalent object) to check it.
 * Omitted, the ambient `localStorage` is used. A missing storage, a throwing
 * getter and a throwing read all produce `{ available: false, reason }` so the
 * page can disable the export button and explain why.
 */
export function probeSaveStorage(
  storage?: SaveFileStorage | null,
): SaveStorageProbe {
  const source = resolveStorage(storage);
  if (source === null) {
    return {
      available: false,
      storage: null,
      reason: '浏览器本地存储不可用，无法导出存档。',
    };
  }

  try {
    const count = source.length;
    if (count > 0) {
      const firstKey = source.key(0);
      if (firstKey !== null) {
        source.getItem(firstKey);
      }
    }
  } catch {
    return {
      available: false,
      storage: null,
      reason: '无法读取浏览器本地存储，无法导出存档。',
    };
  }

  return { available: true, storage: source };
}

/**
 * Export the current `playground:v1:` data as a downloaded JSON file.
 *
 * The timestamp comes from `options.exportedAt` when given, otherwise from
 * `options.now()` (default `Date.now`). {@link exportSaveFile} then validates
 * and serializes storage into one `application/json` blob; the blob's object
 * URL is written to a hidden `<a download>` and clicked. The anchor is removed
 * immediately, while the object URL is released on the next task (never
 * inline), so a browser that begins reading the blob only after the synthetic
 * click returns is not cut off. Both happen in `finally`, including when the
 * click throws, and the URL is released exactly once.
 *
 * Never throws for a recoverable problem: unavailable or unreadable storage,
 * an invalid timestamp, a missing DOM/`URL` seam or a download that cannot be
 * started all return a {@link SaveExportFailure}. Storage is only read.
 */
export function exportCurrentSave(
  storage: SaveFileStorage | null,
  options: SaveExportOptions = {},
): SaveExportResult {
  let exportedAt: number;
  if (options.exportedAt !== undefined) {
    exportedAt = options.exportedAt;
  } else {
    try {
      exportedAt = (options.now ?? Date.now)();
    } catch {
      return failure('invalid-input', '无法读取当前时间，导出失败。');
    }
  }

  const save = exportSaveFile(storage, { exportedAt });
  if (!save.ok) {
    return save;
  }

  let filename: string;
  try {
    filename = saveFileName(save.exportedAt);
  } catch {
    return failure('invalid-input', '导出时间不是有效的本地时间，导出失败。');
  }

  let documentSeam: Document | null;
  let createObjectURL: ((blob: Blob) => string) | null;
  let revokeObjectURL: ((url: string) => void) | null;
  try {
    documentSeam = resolveDocument(options);
    createObjectURL = resolveCreateObjectURL(options);
    revokeObjectURL = resolveRevokeObjectURL(options);
  } catch {
    return failure(
      'download-unavailable',
      '当前浏览器无法下载文件，导出失败。',
    );
  }
  if (
    documentSeam === null ||
    createObjectURL === null ||
    revokeObjectURL === null
  ) {
    return failure(
      'download-unavailable',
      '当前浏览器无法下载文件，导出失败。',
    );
  }

  let objectUrl: string | null = null;
  let anchor: HTMLAnchorElement | null = null;
  try {
    const blob = new Blob([save.text], { type: SAVE_EXPORT_MIME });
    objectUrl = createObjectURL(blob);
    anchor = documentSeam.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    documentSeam.body.append(anchor);
    anchor.click();
  } catch {
    return failure('download-unavailable', '无法开始下载存档文件，导出失败。');
  } finally {
    if (objectUrl !== null) {
      // Schedule the release before dropping the anchor, so even a pathological
      // `remove()` failure cannot leak the object URL. Deferring it to the next
      // task matches the repository's other download wiring: Firefox and
      // WebKit may start reading the blob only after the click returns.
      scheduleObjectUrlRelease(revokeObjectURL, objectUrl);
    }
    try {
      anchor?.remove();
    } catch {
      // Best effort: a detached anchor does not change the export outcome.
    }
  }

  return {
    ok: true,
    filename,
    keyCount: save.keyCount,
    exportedAt: save.exportedAt,
  };
}

/** Alias for {@link exportCurrentSave}, matching the page action's wording. */
export const downloadSaveFile = exportCurrentSave;
