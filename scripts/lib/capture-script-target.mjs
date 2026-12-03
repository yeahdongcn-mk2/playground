import { existsSync as defaultExistsSync } from 'node:fs';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';
import { CAPTURE_REPO_ROOT } from './capture-env.mjs';

/**
 * Shared contract for task-specific evidence capture scripts (Issue #647).
 *
 * `npm run screenshots:container -- <target>` historically only accepts a
 * `screenshots:*` npm target from `package.json`. A one-off Before / After
 * evidence script cannot be added there without growing the shared contract, so
 * the container entry will also accept a repository-relative `.mjs` script path.
 *
 * This module owns the pure parsing / validation half of that contract:
 *
 * - {@link isCaptureScriptTarget} is the cheap shape check,
 * - {@link resolveCaptureScriptTarget} turns an accepted value into the
 *   normalized POSIX repository-relative path and its absolute location,
 * - {@link captureTargetLogSlug} turns either an npm target or a script path
 *   into a stable log file name,
 * - {@link assertCaptureDeclarationScript} checks that a script's
 *   `--print-capture-targets` declaration names the same path the entry runs.
 *
 * The container entry and its tests consume this module; nothing here reads
 * `package.json` or changes an existing `screenshots:*` target. Errors stay
 * readable because the entry prints them verbatim to the caller.
 */

/** Accepted capture script extension. Evidence scripts are plain node ESM. */
export const CAPTURE_SCRIPT_EXTENSION = '.mjs';

/** Repository-relative example used by every validation message. */
export const CAPTURE_SCRIPT_TARGET_EXAMPLE =
  'evidence/plan-579-series-ui/capture-series.mjs';

/**
 * A declaration-less value is still a useful log name, but it is never an
 * accepted target. `capture` keeps the log path non-empty for weird inputs.
 */
const FALLBACK_LOG_SLUG = 'capture';

/**
 * Describe a value inside an error message without hiding a non-string.
 *
 * `JSON.stringify` quotes strings (so an empty or whitespace-only value is
 * visible) and returns `undefined` for `undefined`; that reads fine in the
 * surrounding template.
 */
function describeValue(value) {
  return JSON.stringify(value);
}

/**
 * Why a value is not a repository-relative `.mjs` capture script path.
 *
 * Returns `null` when the value is acceptable. The checks are intentionally
 * syntactic only: whether the path exists and stays inside the repository is
 * decided by {@link resolveCaptureScriptTarget}, which receives the filesystem
 * probe.
 *
 * A clean POSIX relative path is required instead of normalizing arbitrary
 * input: backslashes, drive letters, URL schemes, absolute paths and `..`
 * segments all come from another path model and are rejected with a specific
 * reason rather than silently rewritten. `./` and repeated `/` are safe and are
 * normalized by the resolver.
 */
function captureScriptTargetProblem(value) {
  if (typeof value !== 'string') {
    return 'it must be a string';
  }
  if (value.trim() === '') {
    return 'it is empty';
  }
  if (value !== value.trim()) {
    return 'it has leading or trailing whitespace';
  }
  if (value.includes('\0')) {
    return 'it contains a NUL byte';
  }
  if (/^[A-Za-z]:/.test(value)) {
    return 'it is a Windows drive path; use a repository-relative POSIX path';
  }
  if (value.includes('\\')) {
    return 'it uses backslashes; use forward slashes';
  }
  if (value.includes(':')) {
    return 'it contains a ":" (URL scheme); use a repository-relative POSIX path';
  }
  if (isAbsolute(value)) {
    return 'it is an absolute path; use a repository-relative path';
  }
  if (!value.endsWith(CAPTURE_SCRIPT_EXTENSION)) {
    return `it does not end with "${CAPTURE_SCRIPT_EXTENSION}"`;
  }

  const segments = value.split('/');
  if (segments.includes('..')) {
    return 'it contains a ".." segment that can escape the repository';
  }

  const normalized = posix.normalize(value);
  if (
    normalized === '' ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    isAbsolute(normalized)
  ) {
    return 'it does not resolve to a file inside the repository';
  }
  return null;
}

/**
 * Whether a value is syntactically a repository-relative `.mjs` script path.
 *
 * This is the cheap gate the container entry can use before touching the
 * filesystem. It accepts `./` prefixes and repeated `/`, and rejects absolute
 * paths, Windows drive letters, backslashes, URLs, empty values, non-`.mjs`
 * files and `..` segments. Existence and containment are checked by
 * {@link resolveCaptureScriptTarget}.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isCaptureScriptTarget(value) {
  return captureScriptTargetProblem(value) === null;
}

/**
 * Validate and resolve one repository-relative capture script path.
 *
 * Accepted values are normalized to a POSIX repository-relative path (so
 * `./evidence//plan/./capture.mjs` becomes
 * `evidence/plan/capture.mjs`). The normalized path is what a declaration must
 * name, and the returned `absolutePath` is what the entry can hand to node.
 *
 * Absolute paths, drive letters, backslashes, empty values, non-`.mjs` files,
 * `..` traversal, and paths outside the repository are rejected with an error
 * that names the offending value and the expected shape. A path that does not
 * exist on disk is rejected with the resolved absolute path, so a typo in an
 * evidence directory is easy to spot.
 *
 * Both `repoRoot` and `existsSync` are injectable so unit tests and callers can
 * resolve against a temporary repository or a fake filesystem.
 *
 * @param {unknown} value
 * @param {{
 *   repoRoot?: string,
 *   existsSync?: (path: string) => boolean,
 * }} [options]
 * @returns {{ script: string, absolutePath: string }}
 */
export function resolveCaptureScriptTarget(
  value,
  { repoRoot = CAPTURE_REPO_ROOT, existsSync = defaultExistsSync } = {},
) {
  const problem = captureScriptTargetProblem(value);
  if (problem !== null) {
    throw new Error(
      `Invalid capture script target ${describeValue(value)}: ${problem}. ` +
        `Expected a repository-relative .mjs path such as ` +
        `${CAPTURE_SCRIPT_TARGET_EXAMPLE}.`,
    );
  }
  if (typeof repoRoot !== 'string' || !isAbsolute(repoRoot)) {
    throw new Error(
      'resolveCaptureScriptTarget needs an absolute repoRoot to resolve the ' +
        'repository-relative script path.',
    );
  }

  const script = posix.normalize(value);
  const root = resolve(repoRoot);
  const absolutePath = resolve(root, script);
  const repositoryRelative = relative(root, absolutePath);
  if (
    repositoryRelative === '' ||
    repositoryRelative === '..' ||
    repositoryRelative.startsWith(`..${sep}`) ||
    isAbsolute(repositoryRelative)
  ) {
    throw new Error(
      `Invalid capture script target ${describeValue(value)}: it resolves ` +
        `outside the repository ${JSON.stringify(root)}.`,
    );
  }

  if (!existsSync(absolutePath)) {
    throw new Error(
      `Capture script not found: "${script}" (resolved to ${absolutePath}).`,
    );
  }

  return { script, absolutePath };
}

/**
 * Stable log-file slug for an npm target or a capture script path.
 *
 * The container entry writes one log per run to
 * `test-results/capture-container/<slug>-<timestamp>.log`. An npm target such
 * as `screenshots:minesweeper:scores:clear` becomes
 * `screenshots-minesweeper-scores-clear`; a script path such as
 * `evidence/plan-579-series-ui/capture-series.mjs` becomes
 * `evidence-plan-579-series-ui-capture-series.mjs`.
 *
 * Every run of invalid characters collapses to one `-`, so a path can never
 * create a subdirectory. The result only contains `[a-zA-Z0-9._-]`, and an
 * input that reduces to nothing (or to dots / dashes) falls back to
 * `capture`, keeping the log name usable and non-empty.
 *
 * @param {string} target
 * @returns {string}
 */
export function captureTargetLogSlug(target) {
  const text = typeof target === 'string' ? target : String(target ?? '');
  const slug = text
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return slug === '' ? FALLBACK_LOG_SLUG : slug;
}

/**
 * Assert that a capture-target declaration names the script the entry runs.
 *
 * A task-specific evidence script prints `{ script, targets, previewPort }`.
 * The container entry resolves the input path and must reject a declaration
 * whose `script` is a different spelling (or missing), otherwise the logged
 * targets could describe another script. Both the expected normalized path and
 * the actual declared value are included in the error for a readable failure.
 *
 * @param {unknown} declaration Parsed JSON object printed by the script.
 * @param {string} script Normalized repository-relative script path.
 * @returns {void}
 */
export function assertCaptureDeclarationScript(declaration, script) {
  const actual =
    declaration !== null && typeof declaration === 'object'
      ? declaration.script
      : undefined;
  if (actual !== script) {
    throw new Error(
      `Capture target declaration script mismatch: expected ` +
        `${describeValue(script)}, got ${describeValue(actual)}.`,
    );
  }
}
