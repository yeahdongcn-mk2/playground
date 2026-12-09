/**
 * Save-file export for the `#/records` page ("导出存档").
 *
 * This module turns the pure save-file contract in `src/share/save-file.ts`
 * into a browser download. It does not duplicate any validation or
 * serialization: {@link exportSaveFile} produces the exact JSON text, and this
 * module only names the file and wraps the text in a JSON `Blob` before handing
 * it to the shared `downloadBlob` helper. That helper owns the synthetic
 * `<a download>`, the deferred object-URL release and the cleanup, so Firefox
 * and WebKit still get the bytes after the click returns and nothing is left
 * behind.
 *
 * Everything external is injected: the storage object, the clock (or the
 * exported timestamp), the document and the two `URL` methods. That keeps the
 * module unit-testable without a real browser and lets the page pass
 * `localStorage` and the browser seams explicitly. Omitting a seam falls back
 * to the browser global inside `downloadBlob`, so a plain call works in a real
 * page.
 *
 * The module never writes a storage key, never reads `localStorage` on its own
 * for an export, and never touches the network (`fetch`, XHR or WebSocket).
 * {@link probeSaveStorage} is the only helper that touches the ambient
 * `localStorage`, and it performs reads only, for the page to decide whether
 * the export button can be enabled.
 */

import { downloadBlob } from '../share/download-blob';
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
 * and serializes storage into one `application/json` blob, which
 * {@link downloadBlob} downloads through a synthetic `<a download>`; that
 * helper also removes the anchor and defers the object-URL release to the next
 * task, so a browser that begins reading the blob only after the click returns
 * is not cut off.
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

  try {
    downloadBlob(
      new Blob([save.text], { type: SAVE_EXPORT_MIME }),
      filename,
      {
        document: options.document,
        createObjectURL: options.createObjectURL,
        revokeObjectURL: options.revokeObjectURL,
      },
    );
  } catch {
    // `downloadBlob` rejects a missing DOM/URL seam and rethrows a failed
    // click after cleaning up; both are reported the same way here.
    return failure('download-unavailable', '无法开始下载存档文件，导出失败。');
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
