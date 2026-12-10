/**
 * Shared flag parsing for the evidence capture scripts (Issue #997).
 *
 * The capture scripts used to carry a local `flagValue(name)` helper that only
 * understood the space-separated `--after-commit <sha>` form. An explicit
 * equals form such as `--after-commit=<sha>` was silently ignored, so a wrong
 * After commit fell back to the pinned default instead of failing before the
 * build. This module is the single implementation those scripts share:
 *
 * - {@link parseFlagValue} reads one option in either `--name value` or
 *   `--name=value` form and returns `null` when the option is absent.
 * - {@link parseCommitFlagValue} adds the full 40-character lower-case sha
 *   check the `--after-commit` copies need.
 *
 * A missing, empty or option-shaped value throws a usage error instead of
 * returning a partial value, so an invalid invocation cannot be mistaken for
 * "the option was not passed". Unknown options are ignored: a capture script
 * keeps its existing `--before` / `--webkit` flags and still resolves the
 * commit option. The first occurrence wins when a flag is repeated.
 */

/** Default option {@link parseCommitFlagValue} reads. */
export const DEFAULT_COMMIT_FLAG = '--after-commit';

/** A full product commit as the repository records it: 40 lower-case hex. */
export const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/;

/** Quote an arbitrary argv value for a readable error message. */
function describeValue(value) {
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

/**
 * Normalize a caller-supplied flag name to its `--name` spelling.
 *
 * Call sites name the option the way they pass it (`--after-commit`), while a
 * bare `after-commit` reads more naturally in a generic helper. Both spellings
 * describe the same option; anything that cannot name an option unambiguously
 * is rejected before argv is scanned.
 */
function normalizeFlagName(name) {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new Error('Capture flag name must be a non-empty string.');
  }
  const bare = name.replace(/^-+/, '');
  if (bare === '' || bare.includes('=') || /\s/.test(bare)) {
    throw new Error(
      `Invalid capture flag name ${describeValue(name)}: expected a name such as ` +
        `${DEFAULT_COMMIT_FLAG}.`,
    );
  }
  return `--${bare}`;
}

/** Both accepted ways to give one option a value. */
function usageHint(flag) {
  return `Usage: ${flag} <value> or ${flag}=<value>.`;
}

/** Reject an empty (or whitespace-only) value in either form. */
function assertNonEmptyValue(value, flag) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${flag} must not be empty. ${usageHint(flag)}`);
  }
}

/**
 * Read one option from an argv array.
 *
 * Both `--name value` and `--name=value` are accepted, and the returned value
 * is the raw token after the option (no trimming). Returns `null` when the
 * option does not appear at all, which is how the capture scripts keep their
 * existing fallbacks.
 *
 * Throws a usage error when the space-separated form has no value, when that
 * next token is another `--` option, or when the value is empty (`--name` at
 * the end of argv, `--name=` or `--name ""`). A value that merely starts with a
 * single `-` is still a value; only a following `--` option is treated as a
 * forgotten value.
 *
 * @param {readonly string[]} argv Arguments after the script name, normally
 *   `process.argv.slice(2)`.
 * @param {string} name Option name with or without the leading `--`.
 * @returns {string | null} The option value, or `null` when it is absent.
 */
export function parseFlagValue(argv, name) {
  if (!Array.isArray(argv)) {
    throw new Error(
      'parseFlagValue needs the argv array; pass process.argv.slice(2).',
    );
  }
  const flag = normalizeFlagName(name);
  const equalsPrefix = `${flag}=`;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (typeof argument !== 'string') {
      continue;
    }

    if (argument === flag) {
      const value = argv[index + 1];
      if (value === undefined || typeof value !== 'string') {
        throw new Error(`${flag} needs a value. ${usageHint(flag)}`);
      }
      if (value.startsWith('--')) {
        throw new Error(
          `${flag} needs a value, but was followed by the option ` +
            `${describeValue(value)}. ${usageHint(flag)}`,
        );
      }
      assertNonEmptyValue(value, flag);
      return value;
    }

    if (argument.startsWith(equalsPrefix)) {
      const value = argument.slice(equalsPrefix.length);
      assertNonEmptyValue(value, flag);
      return value;
    }
  }

  return null;
}

/**
 * Read a full 40-character lower-case commit sha option.
 *
 * Uses {@link parseFlagValue}, so both value forms behave the same way, then
 * validates the sha. An absent option still returns `null` so a capture script
 * can fall back to its own marker / pinned commit; a non-empty value that is
 * not exactly 40 lower-case hex characters throws before any build starts.
 *
 * @param {readonly string[]} argv Arguments after the script name.
 * @param {string} [name] Option name; defaults to `--after-commit`.
 * @returns {string | null} The validated sha, or `null` when the option is absent.
 */
export function parseCommitFlagValue(argv, name = DEFAULT_COMMIT_FLAG) {
  const flag = normalizeFlagName(name);
  const value = parseFlagValue(argv, flag);
  if (value === null) {
    return null;
  }
  if (!COMMIT_SHA_PATTERN.test(value)) {
    throw new Error(
      `${flag} must be a 40-character lowercase sha, got ${describeValue(value)}.`,
    );
  }
  return value;
}
