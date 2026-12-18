/**
 * Types for the pinned-archive contract of the Issue #1472 t1 evidence
 * (`scripts/lib/plan-1472-evidence.mjs`).
 */

/** Pinned Before baseline commit (`main` before PR #1471). */
export const BASELINE_COMMIT: string;
/** Pinned After archive commit (rebased PR #1471 product tree). */
export const AFTER_COMMIT: string;
/** Product-tree digest of the Before baseline. */
export const BEFORE_PRODUCT_TREE_SHA256: string;
/** Product-tree file count of the Before baseline. */
export const BEFORE_PRODUCT_FILE_COUNT: number;
/** Product-tree digest of the pinned After archive. */
export const AFTER_PRODUCT_TREE_SHA256: string;
/** Product-tree file count of the pinned After archive. */
export const AFTER_PRODUCT_FILE_COUNT: number;
/** Option name the capture script accepts for the pinned After archive. */
export const AFTER_COMMIT_FLAG: string;
/** Before and After archive phases, in evidence order. */
export const ARCHIVE_PHASES: readonly ['before', 'after'];

/** Before / After archive phase name. */
export type ArchivePhase = 'before' | 'after';

/** Pinned provenance for one fixed archive tree. */
export interface ArchivePin {
  readonly commit: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

/** Product-tree digest returned by `computeProductTreeDigest`. */
export interface ArchiveTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

/** Return the pinned commit, archive root, digest and file count for one phase. */
export function archivePinForPhase(phase: ArchivePhase): ArchivePin;

/**
 * Validate one prepared archive tree against its phase pin and return the
 * provenance record for `capture-report.json`. Throws when either the
 * aggregate sha256 or the file count differs from the pin.
 */
export function assertPinnedArchiveTree(
  phase: ArchivePhase,
  digest: ArchiveTreeDigest,
  options?: { readonly root?: string },
): ArchivePin;

/**
 * Parse `--after-commit` and require it to equal the pinned After archive
 * commit, returning that fixed commit.
 */
export function resolveAfterCommitFlag(argv: readonly string[]): string;
