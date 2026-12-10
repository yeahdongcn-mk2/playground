/**
 * Types for the shared capture flag parser (`scripts/lib/capture-flags.mjs`,
 * Issue #997).
 */

/** Default option `parseCommitFlagValue` reads. */
export const DEFAULT_COMMIT_FLAG: string;

/** A full product commit as the repository records it: 40 lower-case hex. */
export const COMMIT_SHA_PATTERN: RegExp;

/**
 * Read one option in `--name value` or `--name=value` form.
 *
 * `name` may include the leading `--` or not. Returns `null` when the option is
 * absent. Throws a usage error for a missing or empty value, including a
 * space-separated option immediately followed by another `--` option.
 */
export function parseFlagValue(
  argv: readonly string[],
  name: string,
): string | null;

/**
 * Read a 40-character lower-case commit sha in either value form.
 *
 * Returns `null` when the option is absent. Throws a usage error for a missing
 * or empty value, or when the value is not exactly 40 lower-case hex
 * characters.
 */
export function parseCommitFlagValue(
  argv: readonly string[],
  name?: string,
): string | null;
