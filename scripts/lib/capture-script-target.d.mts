/** Accepted capture script extension (plain node ESM evidence scripts). */
export const CAPTURE_SCRIPT_EXTENSION: string;

/** Repository-relative example quoted by validation error messages. */
export const CAPTURE_SCRIPT_TARGET_EXAMPLE: string;

export interface ResolveCaptureScriptTargetOptions {
  /** Absolute repository root; defaults to the checkout containing this module. */
  repoRoot?: string;
  /** Filesystem probe; defaults to `node:fs` `existsSync`. */
  existsSync?: (path: string) => boolean;
}

export interface ResolvedCaptureScriptTarget {
  /** Normalized POSIX repository-relative path, declared by the script. */
  script: string;
  /** Absolute host path the container entry can execute. */
  absolutePath: string;
}

/**
 * Whether the value is syntactically a repository-relative `.mjs` path.
 *
 * Accepts `./` prefixes and repeated `/`; rejects absolute paths, Windows drive
 * letters, backslashes, URLs, empty values, non-`.mjs` files and `..` segments.
 * Existence is checked by {@link resolveCaptureScriptTarget}; rejecting
 * absolute paths and `..` segments keeps a resolved path inside the
 * repository.
 */
export function isCaptureScriptTarget(value: unknown): boolean;

/**
 * Normalize and validate one repository-relative capture script path.
 *
 * Throws a readable error for unsupported path shapes (including `..`
 * traversal), and for paths that do not exist.
 */
export function resolveCaptureScriptTarget(
  value: unknown,
  options?: ResolveCaptureScriptTargetOptions,
): ResolvedCaptureScriptTarget;

/**
 * Stable `[a-zA-Z0-9._-]` log-file slug for an npm target or script path.
 * Never contains a path separator; falls back to `capture` when empty.
 */
export function captureTargetLogSlug(target: string): string;

/**
 * Assert a `--print-capture-targets` declaration names the normalized script
 * path. The thrown error includes both the expected and declared values.
 */
export function assertCaptureDeclarationScript(
  declaration: unknown,
  script: string,
): void;
