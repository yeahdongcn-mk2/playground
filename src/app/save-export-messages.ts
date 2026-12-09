/**
 * User-facing Chinese copy for save-export failures.
 *
 * {@link SaveExportErrorCode} is a machine code: `reason` on the failure object
 * keeps the developer-facing detail, while the `#/records` page shows this
 * module's message in its `role="alert"` so a Chinese UI never surfaces an
 * English sentence. The table is exhaustive at compile time: adding a code to
 * `SaveExportErrorCode` without adding a message here fails type checking.
 *
 * The module is a pure code-to-copy lookup. It never reads the DOM or storage,
 * never touches the network and has no side effects. The only runtime import is
 * the two save-file ceilings, so the user-visible numbers (200 keys, 524288
 * bytes) cannot drift from the validation in `src/share/save-file.ts`. The
 * export contracts are imported as types only, which keeps this lookup free of
 * a runtime cycle with `src/app/save-export.ts`.
 */

import type { SaveExportErrorCode } from './save-export';
import { SAVE_FILE_MAX_BYTES, SAVE_FILE_MAX_KEYS } from '../share/save-file';

/** Generic Chinese message shown if an unknown code reaches the UI. */
const FALLBACK_MESSAGE = '导出存档失败，请重试。';

/**
 * One Chinese message per export failure code.
 *
 * `too-many-keys` and `too-large` interpolate the shared ceilings so the copy
 * always states the number the save-file contract actually enforces.
 */
const SAVE_EXPORT_FAILURE_MESSAGES: Record<SaveExportErrorCode, string> = {
  'storage-unavailable': '浏览器本地存储不可用，无法导出存档。',
  'invalid-input': '导出所需的输入无效，无法导出存档。',
  'invalid-json': '存档文件内容无法解析，请检查文件后重试。',
  'invalid-format': '存档文件格式不正确，请检查文件后重试。',
  'unsupported-version': '存档文件版本不受支持，请更新应用后重试。',
  'invalid-app': '存档文件不属于本应用，无法使用。',
  'invalid-exported-at': '存档文件的导出时间无效。',
  'invalid-keys': '存档文件的数据结构无效。',
  'invalid-key': '存档文件包含不允许的键名。',
  'prototype-key': '存档文件包含不安全的键名。',
  'invalid-value': '存档文件包含无效的值。',
  'too-many-keys': `保存的键超过 ${SAVE_FILE_MAX_KEYS} 个，无法导出存档。`,
  'too-large': `存档文件超过 ${SAVE_FILE_MAX_BYTES} 字节，无法导出。`,
  'unsupported-mode': '不支持该存档操作模式。',
  'download-unavailable': '当前浏览器无法下载文件，导出失败。',
};

/**
 * Return the user-facing Chinese message for one export failure code.
 *
 * Known codes always map to a non-empty message. An unknown code (for example
 * a newer code persisted by another build, or an object key such as
 * `constructor`) falls back to {@link FALLBACK_MESSAGE}; the `hasOwnProperty`
 * guard makes sure inherited properties are never treated as messages.
 */
export function saveExportFailureMessage(code: SaveExportErrorCode): string {
  if (Object.prototype.hasOwnProperty.call(SAVE_EXPORT_FAILURE_MESSAGES, code)) {
    return SAVE_EXPORT_FAILURE_MESSAGES[code];
  }
  return FALLBACK_MESSAGE;
}
