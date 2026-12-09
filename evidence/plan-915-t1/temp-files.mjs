/**
 * Temporary-file bookkeeping for the #915 t1 evidence capture.
 *
 * Every capture writes its PNG to `<final>.png.tmp`; the run only renames the
 * temporary files after all four captures and their assertions passed. A failed
 * assertion must not leave a `.tmp` behind, and cleanup after a partial publish
 * must not let an already renamed (therefore missing) file mask the original
 * error. Registration and cleanup live here so the capture and
 * `tests/unit/evidence-plan-915-t1-temp-files.test.ts` share one contract.
 */
import { renameSync, unlinkSync } from 'node:fs';

/** Whether `error` is a missing-file failure, the only cleanup error to ignore. */
function isEnoent(error) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}

/**
 * Register `record` and then assert it.
 *
 * The record is pushed before `assertRecord` runs so a throwing assertion still
 * leaves it in the caller's list, where the outer `finally` can remove its
 * `.tmp`. Pushing after the assertion would leak the failed capture instead.
 *
 * @template {{ tempPath: string }} T
 * @param {T[]} records
 * @param {T} record
 * @param {(record: T) => void} assertRecord
 * @returns {T} the registered record, after its assertion passed
 */
export function trackAndAssert(records, record, assertRecord) {
  records.push(record);
  assertRecord(record);
  return record;
}

/**
 * Remove every registered temporary file.
 *
 * Only `ENOENT` is swallowed: repeated cleanup and a missing file must stay
 * quiet, but any other `unlink` failure still surfaces instead of being hidden.
 *
 * @param {readonly { tempPath: string }[]} records
 */
export function removeTempFiles(records) {
  for (const record of records) {
    try {
      unlinkSync(record.tempPath);
    } catch (error) {
      if (!isEnoent(error)) {
        throw error;
      }
    }
  }
}

/**
 * Rename every registered temporary file to its final published path.
 *
 * Callers run this only after every assertion passed, which keeps the capture's
 * all-or-nothing publish semantics: a failed run never replaces committed
 * evidence, and a partial publish is cleaned up with `removeTempFiles`.
 *
 * @param {readonly { tempPath: string, path: string }[]} records
 */
export function publishTempFiles(records) {
  for (const record of records) {
    renameSync(record.tempPath, record.path);
  }
}
