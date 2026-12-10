export interface ProductTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface ProductTree {
  readonly sha256: string;
  readonly files?: Readonly<Record<string, string>> | null;
}

export interface ProductTreeDiff {
  readonly added: string[];
  readonly removed: string[];
  readonly modified: string[];
}

export interface AssertProductTreeOptions {
  /** Already-computed digest, so the caller does not hash the tree twice. */
  actual?: ProductTreeDigest;
  /** Human-readable name of the pinned tree used in the drift error. */
  label?: string;
  /** Pinned commit, used to build the default restore command. */
  commit?: string;
  /** Explicit restore instruction appended to the drift error. */
  recovery?: string;
  /** Command appended to the missing-tree error. */
  prepareCommand?: string;
}

export interface RunProvenanceCliOptions {
  /** Error prefix, usually the CLI file name. */
  name?: string;
}

export const PRODUCT_TREE_ROOTS: readonly string[];
export const BEFORE_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_COMMIT: string;
export const BEFORE_PRODUCT_TREE_SHA256: string;
export const AFTER_PRODUCT_TREE_SHA256: string;
export const AFTER_PRODUCT_TREE_MANIFEST_PATH: string;
export const AFTER_PRODUCT_TREE_FILES: Readonly<Record<string, string>>;
export const AFTER_PRODUCT_TREE: ProductTree;

export function digestProductTreeFiles(
  files: Readonly<Record<string, string>>,
): string;
export function computeProductTreeDigest(
  root: string,
): ProductTreeDigest;
export function diffProductTree(
  expected: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
): ProductTreeDiff;
export function assertProductTree(
  root: string,
  expected?: ProductTree,
  options?: AssertProductTreeOptions,
): string;
export function assertBeforeProductTree(
  root: string,
  options?: AssertProductTreeOptions,
): string;
export function assertRecordedAfterCommit(
  value: string | null | undefined,
): string;
export function runProvenanceCli(
  argv: readonly string[],
  options?: RunProvenanceCliOptions,
): number;
