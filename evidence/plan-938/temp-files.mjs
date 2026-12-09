/**
 * Temporary-file bookkeeping and evidence publication for the #938 capture.
 *
 * Every capture writes its PNG to `<final>.png.tmp` and registers that path
 * before any assertion runs. One phase's assertion failure therefore still
 * leaves every earlier temporary file in the caller's set, where the run-level
 * cleanup can remove it without touching the committed evidence.
 *
 * Publication is all-or-nothing: the previous files are backed up first, the
 * report is moved last, and a rename failure restores every already published
 * file (or deletes the ones that had no previous version) before rethrowing.
 * Registration, cleanup and the rollback live here so the capture and
 * `tests/unit/evidence-plan-938-temp-files.test.ts` share one contract.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';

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
 * Register `tempPath` and return it.
 *
 * Callers register the path before their first assertion, so a throwing
 * assertion still leaves it cleanable. Registering after the assertion would
 * leak the failed capture.
 *
 * @param {Set<string>} tempFiles
 * @param {string} tempPath
 * @returns {string} the registered path
 */
export function trackTempFile(tempFiles, tempPath) {
  tempFiles.add(tempPath);
  return tempPath;
}

/**
 * Remove every registered temporary file.
 *
 * Only `ENOENT` is swallowed: repeated cleanup and a file that was already
 * renamed must stay quiet, but any other `unlink` failure still surfaces.
 *
 * @param {Set<string>} tempFiles
 */
export function removeTempFiles(tempFiles) {
  for (const tempPath of tempFiles) {
    try {
      unlinkSync(tempPath);
    } catch (error) {
      if (!isEnoent(error)) {
        throw error;
      }
    }
  }
  tempFiles.clear();
}

/**
 * Publish the staged PNGs and report, rolling back on failure.
 *
 * Only runs after every assertion passed. The previous evidence files are
 * backed up under `rollbackDir` first, the report is renamed last, and a failed
 * rename restores the already published files so a partial publish never
 * replaces committed evidence.
 *
 * @param {object} options
 * @param {readonly { name: string, path: string, tempPath: string }[]} options.records
 * @param {string} options.reportTempPath
 * @param {string} options.reportPath
 * @param {string} options.rollbackDir
 * @param {Set<string>} options.tempFiles run-level set whose renamed entries are dropped
 */
export function publishEvidence({
  records,
  reportTempPath,
  reportPath,
  rollbackDir,
  tempFiles,
}) {
  mkdirSync(rollbackDir, { recursive: true });
  const published = [];
  try {
    for (const record of records) {
      if (existsSync(record.path)) {
        copyFileSync(record.path, join(rollbackDir, record.name));
      }
      renameSync(record.tempPath, record.path);
      tempFiles.delete(record.tempPath);
      published.push(record);
    }
    if (existsSync(reportPath)) {
      copyFileSync(reportPath, join(rollbackDir, 'capture-report.json'));
    }
    renameSync(reportTempPath, reportPath);
    tempFiles.delete(reportTempPath);
  } catch (error) {
    for (const record of published) {
      try {
        const backup = join(rollbackDir, record.name);
        if (existsSync(backup)) {
          copyFileSync(backup, record.path);
        } else {
          unlinkSync(record.path);
        }
      } catch {
        // Best-effort rollback; the original error is what matters.
      }
    }
    try {
      const reportBackup = join(rollbackDir, 'capture-report.json');
      if (existsSync(reportBackup)) {
        copyFileSync(reportBackup, reportPath);
      }
    } catch {
      // Best-effort rollback.
    }
    throw error;
  } finally {
    rmSync(rollbackDir, { recursive: true, force: true });
  }
}
