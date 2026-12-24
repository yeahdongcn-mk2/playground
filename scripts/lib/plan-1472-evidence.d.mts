/**
 * Types for the pinned-archive contract of the Issue #1472 t1 evidence
 * (`scripts/lib/plan-1472-evidence.mjs`).
 */

/** Pinned Before baseline commit (`main` before PR #1471). */
export const BASELINE_COMMIT: string;
/**
 * Pinned After archive commit (main squash merge of PR #1471; same product tree
 * as `955d01c7`).
 */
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

/** Before / After archive phase name. */
export type Plan1472ArchivePhase = 'before' | 'after';

/** Pinned provenance for one fixed archive tree. */
export interface Plan1472ArchivePin {
  readonly commit: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

/** Product-tree digest returned by `computeProductTreeDigest`. */
export interface Plan1472ArchiveTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export class Plan1472EvidenceError extends Error {}

/** Return the pinned commit, archive root, digest and file count for one phase. */
export function archivePinForPhase(
  phase: Plan1472ArchivePhase,
): Plan1472ArchivePin;

/**
 * Validate one prepared archive tree against its phase pin and return the
 * provenance record for `capture-report.json`. Throws when either the
 * aggregate sha256 or the file count differs from the pin.
 */
export function assertPinnedArchiveTree(
  phase: Plan1472ArchivePhase,
  digest: unknown,
  options?: { readonly root?: string },
): Plan1472ArchivePin;

/** Options for preparing and validating one fixed archive tree. */
export interface Plan1472PreparePinnedArchiveTreeOptions {
  readonly phase: Plan1472ArchivePhase;
  /** Host path of the extracted fixed archive tree. */
  readonly root: string;
  /** Repository-relative label recorded in provenance and error messages. */
  readonly displayRoot: (root: string) => string;
  /** Probe for the tree's `package.json`; normally `existsSync`. */
  readonly exists: (path: string) => boolean;
  /** Product-tree digest; normally `computeProductTreeDigest`. */
  readonly computeDigest: (
    root: string,
    options: { readonly prepareCommand: string },
  ) => Plan1472ArchiveTreeDigest;
}

/**
 * Prepare and validate one fixed archive tree through the production flow,
 * returning its pinned provenance record.
 */
export function preparePinnedArchiveTree(
  options: Plan1472PreparePinnedArchiveTreeOptions,
): Plan1472ArchivePin;

/**
 * Parse `--after-commit` and require it to equal the pinned After archive
 * commit, returning that fixed commit.
 */
export function resolveAfterCommitFlag(argv: readonly string[]): string;
