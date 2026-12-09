/** A capture record that owns one unpublished `.tmp` file. */
export interface TempFileRecord {
  /** Intermediary path the capture wrote; removed when the run fails. */
  tempPath: string;
}

/** A capture record that can be published after every assertion passed. */
export interface PublishableTempFileRecord extends TempFileRecord {
  /** Final evidence path the `.tmp` is renamed to. */
  path: string;
}

/**
 * Register `record` in `records` and then assert it. The push happens first so
 * a throwing assertion leaves the record visible to the caller's cleanup.
 */
export function trackAndAssert<T extends TempFileRecord>(
  records: T[],
  record: T,
  assertRecord: (record: T) => void,
): T;

/**
 * Remove every registered `.tmp`, ignoring only `ENOENT` so repeated cleanup
 * and already renamed files stay quiet while other errors surface.
 */
export function removeTempFiles(records: readonly TempFileRecord[]): void;

/**
 * Rename every registered `.tmp` to its final path, after all assertions passed.
 */
export function publishTempFiles(
  records: readonly PublishableTempFileRecord[],
): void;
