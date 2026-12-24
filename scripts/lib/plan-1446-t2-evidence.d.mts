/**
 * Types for the pinned-archive contract of the Issue #1446 t2 evidence
 * (`scripts/lib/plan-1446-t2-evidence.mjs`).
 */

/** Pinned Before baseline commit (`main` before PR #1446). */
export const BASELINE_COMMIT: string;
/** Pinned After archive commit: the main-reachable baseline plus AFTER_PATCH. */
export const AFTER_COMMIT: string;
/** Repository patch reconstructing the historical PR branch After product tree. */
export const AFTER_PATCH: string;
export const AFTER_PATCH_SHA256: string;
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
export type Plan1446T2ArchivePhase = 'before' | 'after';

/** Pinned provenance for one fixed archive tree. */
export interface Plan1446T2ArchivePin {
  readonly commit: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

/** Product-tree digest returned by `computeProductTreeDigest`. */
export interface Plan1446T2ArchiveTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export class Plan1446T2EvidenceError extends Error {}

/** Return the pinned commit, archive root, digest and file count for one phase. */
export function archivePinForPhase(
  phase: Plan1446T2ArchivePhase,
): Plan1446T2ArchivePin;

/**
 * Validate one prepared archive tree against its phase pin and return the
 * provenance record for `capture-report.json`. Throws when either the
 * aggregate sha256 or the file count differs from the pin.
 */
export function assertPinnedArchiveTree(
  phase: Plan1446T2ArchivePhase,
  digest: unknown,
  options?: { readonly root?: string },
): Plan1446T2ArchivePin;

/** Options for preparing and validating one fixed archive tree. */
export interface Plan1446T2PreparePinnedArchiveTreeOptions {
  readonly phase: Plan1446T2ArchivePhase;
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
  ) => Plan1446T2ArchiveTreeDigest;
}

/**
 * Prepare and validate one fixed archive tree through the production flow,
 * returning its pinned provenance record.
 */
export function preparePinnedArchiveTree(
  options: Plan1446T2PreparePinnedArchiveTreeOptions,
): Plan1446T2ArchivePin;

/**
 * Parse `--after-commit` and require it to equal the pinned After archive
 * commit, returning that fixed commit.
 */
export function resolveAfterCommitFlag(argv: readonly string[]): string;
