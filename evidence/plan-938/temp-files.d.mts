/** A capture record that owns one unpublished `.tmp` file. */
export interface TempFileRecord {
  /** Intermediary path the capture wrote; removed when the run fails. */
  readonly tempPath: string;
}

/** A capture record that can be published after every assertion passed. */
export interface PublishableTempFileRecord extends TempFileRecord {
  /** File name used for the rollback backup. */
  readonly name: string;
  /** Final evidence path the `.tmp` is renamed to. */
  readonly path: string;
}

/**
 * Register `tempPath` before asserting, so a failed assertion stays cleanable.
 */
export function trackTempFile(tempFiles: Set<string>, tempPath: string): string;

/**
 * Remove every registered `.tmp`, ignoring only `ENOENT` so repeated cleanup
 * and already renamed files stay quiet while other errors surface.
 */
export function removeTempFiles(tempFiles: Set<string>): void;

/**
 * Rename every staged `.tmp` to its final path and move the report last,
 * restoring the previous evidence files when any rename fails.
 */
export function publishEvidence(options: {
  readonly records: readonly PublishableTempFileRecord[];
  readonly reportTempPath: string;
  readonly reportPath: string;
  readonly rollbackDir: string;
  readonly tempFiles: Set<string>;
}): void;
